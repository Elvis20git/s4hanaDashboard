"""AR / AP aging source: the live S/4HANA open-items read (read-only GETs — never a spreadsheet, never the reference HTML).

  YY1_AIF_OPEN_ITEMS_CDS  YY1_AIF_OPEN_ITEMS   one row per accounting-document line of a customer (D) or supplier (K) — cleared and open

The view carries NO filter of its own (it returns every company code, ledger and G/L line: ~657k rows), so the read sends the scope as a
server-side $filter: ledger, company code and account types D / K (about 10k rows, 3 pages, ~10 s). Rules of the read:
  * the row count must equal $inlinecount, and every ID must be unique: a partial or repeating read is an ERROR, never a smaller total and
    never silently de-duplicated (paging without $orderby is not guaranteed stable — the view refuses $orderby);
  * HTTP 403 / 404 on the view = NotAvailable: the page says "Not available from SAP yet"; there is no fallback;
  * no customer / supplier name and no amount is ever logged.
The last good read is kept in memory and on disk (backend/cache/aging-open-items.json), so the page opens at once; a stale read is refreshed
in the background and the old one is served meanwhile."""
import json
import logging
import os
import threading
import time
from datetime import datetime, timezone

from .. import sap
from ..config import CACHE_DIR, CFG
from . import rules

log = logging.getLogger('aif.aging')
ENTITY = 'YY1_AIF_OPEN_ITEMS'
FILE = CACHE_DIR / 'aging-open-items.json'
PAGE = 5000

_lock = threading.Lock()
_state = {'items': None, 'readAt': None, 'at': 0.0, 'error': None, 'secs': None, 'rows': 0, 'pages': 0}
_running = threading.Event()


class NotAvailable(Exception):
    """The SAP view does not answer (403 / 404): the module shows "Not available from SAP yet"."""


def scope_filter():
    """Ledger, company code and account types — values from .env (LEDGER, COMPANY_CODE), defaults 0L / 2000."""
    led, cc = CFG.get('LEDGER') or '0L', CFG.get('COMPANY_CODE') or '2000'
    return f"(FinancialAccountType eq 'D' or FinancialAccountType eq 'K') and Ledger eq '{led}' and CompanyCode eq '{cc}'"


def _ttl():
    try:
        return int(CFG.get('AGING_TTL') or 900)
    except ValueError:
        return 900


def read_rows(fetch=None):
    """-> (rows, pages). Pages through the whole scope; raises sap.SapError on a partial / repeating read, NotAvailable on 403 / 404."""
    fetch = fetch or (lambda p: sap.get_json('openItems', ENTITY, p))
    flt = scope_filter()
    try:
        head = fetch({'$filter': flt, '$top': 1, '$inlinecount': 'allpages'})
        expected = int(head['__count'])
    except sap.SapError as e:
        if e.status in (403, 404):
            raise NotAvailable(f'The open-items view answered HTTP {e.status}.') from None
        raise
    except (KeyError, TypeError, ValueError):
        raise sap.SapError('The open-items view did not return a row count, so completeness can not be checked.') from None
    rows, skip, pages = [], 0, 0
    while True:
        d = fetch({'$filter': flt, '$top': PAGE, '$skip': skip})
        batch = d.get('results') or []
        pages += 1
        rows.extend(batch)
        if len(batch) < PAGE:
            break
        skip += PAGE
    if len(rows) != expected:
        raise sap.SapError(f'Partial read: {len(rows)} rows received, {expected} expected. Nothing was used.')
    dup = len(rows) - len({r.get('ID') for r in rows})
    if dup:
        raise sap.SapError(f'{dup} open-item rows repeat (same ID). The read was not used; the view needs a fix (nothing is de-duplicated silently).')
    return rows, pages


def fill_names(rows, fetch=None):
    """The view returns CustomerName empty (open SAP-side point): take the names from API_BUSINESS_PARTNER (customer number = business partner).
    Best effort — a failure leaves the names blank, never fails the read. Returns the number of customers still without a name."""
    miss = sorted({r['Customer'] for r in rows if r.get('FinancialAccountType') == 'D' and r.get('Customer') and not r.get('CustomerName')})
    if not miss:
        return 0
    try:
        got = fetch(miss) if fetch else {b['BusinessPartner']: b.get('BusinessPartnerFullName') or '' for b in
                                         sap.get_by_keys('bp', 'A_BusinessPartner', 'BusinessPartner', miss, params={'$select': 'BusinessPartner,BusinessPartnerFullName'})}
    except sap.SapError:
        log.warning('customer names could not be read from the business-partner API')
        return len(miss)
    for r in rows:
        if r.get('FinancialAccountType') == 'D' and not r.get('CustomerName'):
            r['CustomerName'] = got.get(r.get('Customer'), '') or ''
    return sum(1 for k in miss if not got.get(k))


def parse(rows):
    return [rules.make_item(r) for r in rows]


def _save_disk(rows, read_at):
    try:
        FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = FILE.with_suffix('.tmp')
        tmp.write_text(json.dumps({'readAt': read_at, 'scope': scope_filter(), 'rows': rows}), encoding='utf-8')
        os.replace(tmp, FILE)
    except OSError:
        log.warning('aging cache could not be written')


def _load_disk():
    try:
        doc = json.loads(FILE.read_text(encoding='utf-8'))
        if doc.get('scope') != scope_filter():
            return None
        return doc['rows'], doc['readAt']
    except Exception:
        return None


def _install(rows, read_at, secs=None, pages=0, at=None):
    items = parse(rows)
    _state.update(items=items, readAt=read_at, at=time.time() if at is None else at, error=None, secs=secs, rows=len(rows), pages=pages)


def refresh(force=False, fetch=None):
    """One synchronous read. Returns None, or the error text (the previous read, if any, stays in use). Raises NotAvailable."""
    with _lock:
        if not force and _state['items'] is not None and time.time() - _state['at'] < _ttl():
            return _state['error']
        t = time.time()
        try:
            rows, pages = read_rows(fetch)
            if fetch is None:                                  # the injected test fetch has no business-partner API behind it
                fill_names(rows)
            read_at = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
            _install(rows, read_at, round(time.time() - t, 1), pages)
            _save_disk(rows, read_at)
            log.info('aging read: %d rows, %d pages, %.1fs', len(rows), pages, time.time() - t)
        except NotAvailable:
            raise
        except (sap.SapError, ValueError) as e:
            _state.update(error=str(e), at=time.time() - _ttl() + 60)         # retry in a minute, not on every request
            log.warning('aging read failed: %s', type(e).__name__)
        return _state['error']


def refresh_async():
    if _running.is_set():
        return
    _running.set()

    def run():
        try:
            refresh(force=True)
        except NotAvailable:
            pass
        finally:
            _running.clear()
    threading.Thread(target=run, daemon=True, name='aging-refresh').start()


def snapshot(force=False, fetch=None):
    """The current read: {'items', 'readAt', 'error', 'refreshing', 'secs', 'rows', 'pages'}. The first call waits for SAP (or the disk copy);
    later calls answer from memory and refresh a stale read in the background. Raises NotAvailable / sap.SapError when there is nothing to show."""
    if _state['items'] is None and not force:
        d = _load_disk()
        if d:
            try:
                _install(d[0], d[1], at=0.0)                  # at=0: stale at once -> refreshed below
            except ValueError:
                _state['items'] = None
    if force or _state['items'] is None:
        err = refresh(force=True, fetch=fetch)
        if _state['items'] is None:
            raise sap.SapError(err or 'The open items could not be read from SAP.')
    elif time.time() - _state['at'] >= _ttl():
        if fetch is not None:
            refresh(force=True, fetch=fetch)
        else:
            refresh_async()
    return {'items': _state['items'], 'readAt': _state['readAt'], 'error': _state['error'], 'refreshing': _running.is_set(),
            'secs': _state['secs'], 'rows': _state['rows'], 'pages': _state['pages']}


def reset():
    """Forget everything held (tests)."""
    _state.update(items=None, readAt=None, at=0.0, error=None, secs=None, rows=0, pages=0)
