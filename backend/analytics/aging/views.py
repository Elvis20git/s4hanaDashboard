"""AR / AP aging HTTP API (JSON; EVERY route is guarded by the `ar_ap_aging` dashboard permission — the menu hiding is only cosmetic).

  GET  /api/aging/data?key=YYYY-MM-DD&cur=usd|rwf&view=&customer=&supplier=&bucket=&due=&type=&year=   the page for one key date (default: today, Kigali)
  GET  /api/aging/entry?doc=&fy=&key=&cur=                                                              every line of one journal entry
  GET  /api/aging/gl-reconciliation?key=                                                                open items per account vs the G/L balance
  GET  /api/aging/export.xlsx   (same query as /data; not for VIEWERs)                                  the workbook
  POST /api/aging/refresh                                                                               read SAP again now
Nothing here writes to SAP. No party name and no amount is logged."""
import re
from datetime import date

from django.http import HttpResponse

from ..auth import permissions as perm
from ..auth.decorators import guard
from ..http import jres
from ..periods import kigali_today
from .. import sap
from . import engine, glcheck, live, report, rules

_DAY = re.compile(r'\d{4}-\d{2}-\d{2}')
NOT_AVAILABLE = {'error': 'Not available from SAP yet', 'code': 'NOT_AVAILABLE',
                 'detail': 'The open-items view (YY1_AIF_OPEN_ITEMS_CDS) is not answering. The page shows data as soon as SAP exposes it.'}


def _key(request, first):
    today = date.fromisoformat(kigali_today())
    raw = request.GET.get('key') or ''
    if not raw:
        return today, today
    if not _DAY.fullmatch(raw):
        raise engine.BadRequest('key must be YYYY-MM-DD.')
    try:
        k = date.fromisoformat(raw)
    except ValueError:
        raise engine.BadRequest('key is not a real date.') from None
    if k > today:
        raise engine.BadRequest('The key date can not be in the future.')
    if first and k < first:
        raise engine.BadRequest(f'No postings exist before {first.isoformat()}; pick that day or later.')
    return k, today


def _cur(request):
    c = (request.GET.get('cur') or 'usd').lower()
    if c not in engine.CURRENCIES:
        raise engine.BadRequest('cur must be usd or rwf.')
    return c


def _snap():
    s = live.snapshot()
    return s, (min(it['post'] for it in s['items']) if s['items'] else None)


def _page(request):
    snap, first = _snap()
    key, today = _key(request, first)
    cur = _cur(request)
    f = engine.parse_filters(request.GET)
    meta = {'readAt': snap['readAt'], 'readError': snap['error'], 'refreshing': snap['refreshing'], 'readSecs': snap['secs'], 'rows': snap['rows'], 'pages': snap['pages']}
    return engine.build(snap['items'], key, today, f, cur, meta), snap, key, cur


def _fail(e):
    if isinstance(e, live.NotAvailable):
        return jres(NOT_AVAILABLE, 503)
    if isinstance(e, engine.BadRequest):
        return jres({'error': str(e)}, 400)
    return jres({'error': f'The open items could not be read from SAP. {e}'}, 502)


@guard(dashboard=perm.AR_AP_AGING)
def data(request):
    try:
        return jres(_page(request)[0])
    except (live.NotAvailable, engine.BadRequest, sap.SapError) as e:
        return _fail(e)


@guard(dashboard=perm.AR_AP_AGING)
def entry(request):
    doc = request.GET.get('doc', '')
    if not re.fullmatch(r'[0-9A-Za-z]{1,20}', doc):
        return jres({'error': 'doc is required.'}, 400)
    fy = request.GET.get('fy', '')
    if fy and not re.fullmatch(r'\d{4}', fy):
        return jres({'error': 'fy must be four digits.'}, 400)
    try:
        snap, first = _snap()
        key, _ = _key(request, first)
        lines = engine.entry(snap['items'], key, doc, fy, _cur(request))
    except (live.NotAvailable, engine.BadRequest, sap.SapError) as e:
        return _fail(e)
    return jres({'doc': doc, 'fy': fy, 'keyDate': key.isoformat(), 'lines': lines})


@guard(dashboard=perm.AR_AP_AGING)
def gl_reconciliation(request):
    try:
        snap, first = _snap()
        key, _ = _key(request, first)
        rows = glcheck.reconcile(rules.open_at(snap['items'], key), key)
    except (live.NotAvailable, engine.BadRequest, sap.SapError) as e:
        return _fail(e)
    return jres({'keyDate': key.isoformat(), 'rows': rows, 'ok': all(abs(r['diffRwf']) < 1 for r in rows)})


@guard(dashboard=perm.AR_AP_AGING, export=True)
def export_xlsx(request):
    try:
        p, snap, key, cur = _page(request)
    except (live.NotAvailable, engine.BadRequest, sap.SapError) as e:
        return _fail(e)
    res = HttpResponse(report.build_workbook(p), content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res['Content-Disposition'] = f'attachment; filename="AIF AR-AP aging {key.isoformat()} {cur.upper()}.xlsx"'
    return res


@guard(dashboard=perm.AR_AP_AGING)
def refresh(request):
    if request.method != 'POST':
        return jres({'error': 'POST required.'}, 405)
    try:
        err = live.refresh(force=True)
    except live.NotAvailable as e:
        return _fail(e)
    return jres({'ok': err is None, 'error': err})
