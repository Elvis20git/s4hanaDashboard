"""Inventory snapshots. The data always comes from the live S/4HANA API (inventory/live.py) — there is no spreadsheet or bundled file.

SAP's stock view is "stock now" (it has no key date), so every API read is stored as the snapshot of that Kigali day, in the DATABASE
(model InventorySnapshot, zlib-compressed JSON): it is business history that cannot be rebuilt, so it never lives in backend/cache/ and
clearing the cache can not delete it. "Latest" is a fresh API read (re-read in the background when older than INVENTORY_TTL_MIN, default 15
minutes); earlier dates are the reads saved on those days, which is what the Year / Month / Previous pickers and the comparison use.
A daily scheduled read (manage.py snapshot_inventory) makes sure every day — above all every month-end — is kept even if nobody opens the page.
If SAP cannot be reached the newest saved read is served and the payload says so.

Snapshot shape (compact):
  {"asOf": "2026-11-30", "src": "...", "quality": {...}, "mats": [[cat, material, description, group, materialType, uom, qty, valueRWF, valueUSD, [lineIdx...]]],
   "lines": [[plant, sloc, slocDescription, batch, stockType, qty, valueRWF, valueUSD, plantName]],
   "glBalances": {account: RWF ledger balance}, "glNames": {account: name}}
  (a material row may carry two more elements: valuation class, stock G/L account — older snapshots do not)
cat is one of RM PKG FG SPR GIT OTH. Every figure is computed here; the browser only formats and arranges.
"""
import json
import os
import threading
import time
import zlib
from datetime import datetime, timezone

from .. import sap
from ..config import CFG
from ..periods import kigali_today, last_day

CATS = [('RM', 'Raw materials'), ('PKG', 'Packaging'), ('FG', 'Finished goods'), ('SPR', 'Spare parts'),
        ('GIT', 'Goods in transit'), ('OTH', 'Other')]
TYPES = {'ROH': 'Raw material', 'VERP': 'Packaging', 'FERT': 'Finished good', 'ERSA': 'Spare part', 'ZPIP': 'Utility',
         'ZBYP': 'By-product', 'UNBW': 'Non-valuated'}

_lock = threading.Lock()
_state = {'at': 0.0, 'error': None}
_running = threading.Event()


def _model():
    from ..models import InventorySnapshot
    return InventorySnapshot


def _ttl():
    try:
        return float(CFG.get('INVENTORY_TTL_MIN') or os.environ.get('INVENTORY_TTL_MIN') or 15) * 60
    except (TypeError, ValueError):
        return 900.0


def _log(msg):
    """The existing status log (Data Management shows it)."""
    try:
        from ..state import state
        state['api']['log'].append(msg)
        del state['api']['log'][:-300]
    except Exception:       # a log line must never break a read
        pass


def save(raw, taken_at=None):
    """Store (or replace) the snapshot of raw['asOf']. One row per date: running twice the same day updates it."""
    body = zlib.compress(json.dumps(raw, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    _model().objects.update_or_create(as_of=raw['asOf'], defaults={
        'taken_at': taken_at or datetime.now(timezone.utc), 'source': (raw.get('src') or '')[:200], 'quality': raw.get('quality') or {}, 'payload': body})


def available():
    """Reporting dates that have a snapshot, oldest first."""
    return [d.isoformat() for d in _model().objects.order_by('as_of').values_list('as_of', flat=True)]


def _load(asof):
    row = _model().objects.get(as_of=asof)
    return json.loads(zlib.decompress(bytes(row.payload)).decode('utf-8')), row.taken_at


def is_stale():
    return not _state['at'] or time.time() - _state['at'] >= _ttl()


def history_stale(max_age=20 * 3600):
    """The movements / ledger history (history.py) is read about once a day."""
    from . import history
    try:
        a = history.age_seconds()
    except Exception:
        return False
    return a is None or a > max_age


def refresh_history(force=False):
    """Read the history from SAP unless a recent one is stored. Returns the error text or None."""
    from . import history
    with _lock:
        if not force and not history_stale():
            return None
        return history.refresh(_log)


def refresh_async():
    """Start the live read in the background (one at a time); the page keeps showing the newest saved read meanwhile."""
    if _running.is_set() or not (is_stale() or history_stale()):
        return
    _running.set()

    def run():
        try:
            refresh()
            refresh_history()
        finally:
            _running.clear()
            from django.db import connection
            connection.close()
    threading.Thread(target=run, daemon=True, name='inventory-refresh').start()


def refresh(force=False, fetch=None, today=None):
    """Read the live stock from SAP and store it as today's snapshot, unless a read younger than the TTL exists. Returns the error text or
    None; on failure the saved snapshots keep being served."""
    from . import live
    fetch = fetch or (lambda d: live.fetch(d, log=_log))
    with _lock:
        if not force and not is_stale():
            return _state['error']
        try:
            save(fetch(today or kigali_today()))
            _state.update(at=time.time(), error=None)
        except sap.SapError as e:
            _log(f'inventory read failed: {e}')
            _state.update(at=time.time() - _ttl() + 60, error=str(e))      # retry in a minute, not on every request
        return _state['error']


def month_ends_missing(dates, today=None):
    """Completed months, from the first snapshot's month on, whose LAST DAY has no snapshot (the month-end read was missed). A late read is
    labelled with the day it was really taken: it is never back-dated, so the month stays flagged."""
    if not dates:
        return []
    t = today or kigali_today()
    ym, out, have = dates[0][:7], [], set(dates)
    while ym < t[:7]:
        if last_day(ym) not in have:
            out.append(ym)
        y, m = int(ym[:4]), int(ym[5:])
        ym = f'{y + (m == 12)}-{(m % 12) + 1:02d}'
    return out


def _expand(raw):
    lines = [{'plant': l[0], 'sloc': l[1], 'slocd': l[2], 'batch': l[3], 'st': l[4], 'qty': l[5], 'rwf': l[6], 'usd': l[7], 'plantName': l[8] if len(l) > 8 else ''}
             for l in raw['lines']]
    mats = []
    for a in raw['mats']:
        mats.append({'cat': a[0], 'mat': a[1], 'desc': (a[2] or '').strip(), 'grp': a[3], 'mt': a[4], 'type': TYPES.get(a[4], a[4]), 'uom': a[5],
                     'qty': a[6], 'rwf': a[7], 'usd': round(a[8], 2), 'lines': [lines[i] for i in a[9]],
                     'vc': a[10] if len(a) > 10 else '', 'gl': a[11] if len(a) > 11 else ''})
    return mats


def _qty_by_uom(ms):
    u = {}
    for m in ms:
        u[m['uom']] = u.get(m['uom'], 0) + m['qty']
    return [{'uom': k, 'qty': v} for k, v in sorted(u.items(), key=lambda x: -x[1])]


def _cat_summary(mats):
    out = []
    for k, name in CATS:
        ms = [m for m in mats if m['cat'] == k]
        out.append({'k': k, 'name': name, 'n': len(ms), 'usd': round(sum(m['usd'] for m in ms), 2), 'rwf': sum(m['rwf'] for m in ms), 'qty': _qty_by_uom(ms)})
    return out


def resolve(asked, dates):
    """The snapshot that answers "stock on day D": the newest read taken on or before D (SAP only gives stock now, so a day without its own
    read is answered by the last read before it, and the page says so). No date -> the latest. None when D is before the first read."""
    if not dates:
        return None
    if not asked:
        return dates[-1]
    older = [d for d in dates if d <= asked]
    return older[-1] if older else None


def _history():
    from . import history
    try:
        return history.load()
    except Exception:           # the history is an extra: without it the saved reads still answer
        return None


def _prev_month_end(day, first):
    """Last day of the month before `day`'s month, or None when that is before the first period."""
    y, m = int(day[:4]), int(day[5:7])
    y, m = (y - 1, 12) if m == 1 else (y, m - 1)
    d = last_day(f'{y}-{m:02d}')
    return d if d >= first else None


def _raw_for(day, dates, hist, basis):
    """(raw snapshot, kind) for a day: the read saved on that day, else rebuilt from the newest read and the stored history."""
    from . import history, live
    if day in dates:
        return _load(day)[0], 'saved'
    gn, ln, pn = live.labels()
    return history.rebuild(basis, day, hist, gn, ln, pn), 'rebuilt'


def build_payload(asof=None, error=None, today=None):
    """The whole Inventory page for one reporting date. A day with its own saved read is answered by it; any other day from the first S/4HANA period
    to the latest read is rebuilt from the stored history (history.py); without history the newest read on or before the day answers (resolve()).
    The comparison is the previous month-end (previous saved read when there is no history). None when the day is before the first period."""
    dates = available()
    if not dates:
        return None
    hist = _history()
    asked = asof
    first = min(dates[0], hist['first']) if hist and hist.get('first') else dates[0]
    if asked and hist and first <= asked < dates[-1] and asked not in dates:
        asof, kind = asked, 'rebuilt'
    else:
        asof = resolve(asked, dates)
        if asof is None or (asked and asked < first):
            return None
        kind = 'saved'
    latest_raw, latest_taken = _load(dates[-1])
    if kind == 'saved':
        raw, taken = _load(asof)
    else:
        raw, _ = _raw_for(asof, dates, hist, latest_raw)
        taken = latest_taken
    mats = _expand(raw)
    cats = _cat_summary(mats)
    prev = None
    pday = _prev_month_end(asof, first) if hist else (dates[dates.index(asof) - 1] if dates.index(asof) > 0 else None)
    if pday and pday != asof:
        praw, _ = _raw_for(pday, dates, hist, latest_raw) if hist else (_load(pday)[0], 'saved')
        pm = _expand(praw)
        pc = {c['k']: c for c in _cat_summary(pm)}
        for c in cats:
            c['prevUsd'], c['prevRwf'] = pc[c['k']]['usd'], pc[c['k']]['rwf']
        prev = {'asOf': pday, 'usd': round(sum(m['usd'] for m in pm), 2), 'rwf': sum(m['rwf'] for m in pm)}
    return {
        'meta': {'asOf': asof, 'takenAt': taken.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z'), 'src': raw.get('src'), 'snapshots': dates, 'latest': dates[-1], 'history': bool(hist),
                 'prev': prev, 'types': TYPES, 'company': 'AIF Rwanda Ltd', 'requested': asked or asof, 'exact': (asked or asof) == asof, 'first': first, 'method': kind, 'basis': dates[-1], 'live': asof == dates[-1], 'readError': error, 'refreshing': _running.is_set(),
                 'quality': raw.get('quality') or {}, 'monthEndsMissing': [] if hist else month_ends_missing(dates, today),
                 'rate': 'USD is the S/4HANA display-currency value (P_DisplayCurrency = USD); RWF is the company-code currency value. The exchange-rate type and date are applied inside the view and are not exposed by it.'},
        'total': {'usd': round(sum(m['usd'] for m in mats), 2), 'rwf': sum(m['rwf'] for m in mats), 'materials': len({m['mat'] for m in mats}),
                  'lines': sum(len(m['lines']) for m in mats), 'rows': len(mats), 'qty': _qty_by_uom(mats)},
        'cats': cats,
        'gl': {'balances': raw.get('glBalances') or {}, 'names': raw.get('glNames') or {}, 'mapped': any(m['gl'] for m in mats)},
        'options': {'groups': sorted({m['grp'] for m in mats}),
                    'locs': sorted({(l['sloc'] + (' ' + l['slocd'] if l['slocd'] else '')) if l['sloc'] else '(no storage location)' for m in mats for l in m['lines']}),
                    'plants': sorted({l['plant'] for m in mats for l in m['lines']})},
        'mats': mats,
    }
