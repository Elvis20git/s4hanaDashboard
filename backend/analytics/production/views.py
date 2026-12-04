"""Production HTTP API (all under /api/production, JSON; guarded by the `production` dashboard permission).

  GET /api/production/data?from=YYYY-MM-DD&to=YYYY-MM-DD&period=today|week|month|ytd|l12|all|ym|custom&scope=fg|B2B|B2C&product=&category=&status=&order=&gran=auto|day|week|month
  GET /api/production/order/<id>
  GET /api/production/periods              the same period statuses as Data Management (analytics/periods.py), for production
  GET /api/production/report.xlsx          product x month report (closed periods), same layout as AIF Production Report.xlsx
"""
import re

from django.http import HttpResponse

from ..auth import permissions as perm
from ..auth.decorators import guard
from ..config import CFG
from ..http import jres
from ..periods import effective_cfg, window_end
from ..state import production_period_statuses, state
from . import breakdown, metrics, report, rules


def _not_ready():
    s = state['production']
    if s.get('error') and not s['data']:
        return jres({'error': s['error']}, 502)
    if not s['data']:
        return jres({'error': 'The production data has not been loaded yet.'}, 503)
    return None


@guard(dashboard=perm.PRODUCTION)
def data(request):
    bad = _not_ready()
    if bad:
        return bad
    g = request.GET
    q = {k: g.get(k) for k in ('from', 'to', 'period', 'scope', 'product', 'category', 'status', 'order')}
    out = metrics.build_payload(state['production']['data'], q, cfg=effective_cfg(CFG), g=g.get('gran') or 'auto')
    s = state['production']
    out['load'] = {'lastRefresh': s['lastRefresh'], 'fromCache': s['fromCache'], 'cachedAt': s['cachedAt'], 'error': s['error']}
    return jres(out)


@guard(dashboard=perm.PRODUCTION)
def order(request, order_id):
    bad = _not_ready()
    if bad:
        return bad
    o = next((x for x in state['production']['data']['orders'] if x['o'] == order_id), None)
    if not o:
        return jres({'error': f'Process order {order_id} not found.'}, 404)
    end = window_end(CFG['PERIOD_FROM'], cfg=effective_cfg(CFG))
    reported = bool(end) and (o['bf'] <= end or (o['aq'] > 0 and o['qd'] <= end))
    cpm = o['ac'] / (o['aq'] / rules.KG_PER_MT) if o['ac'] and o['aq'] else None
    tpm = o['tc'] / (o['pq'] / rules.KG_PER_MT) if o['tc'] and o['pq'] else None
    why = ('No actual cost is posted on this order.' if o['aq'] <= 0 else 'No actual cost is posted on this order in SAP.') if not o['ac'] else None
    pub = {k: v for k, v in o.items() if k not in ('comps', 'cmat', 'cact')}          # private build inputs stay on the server
    return jres({**pub, 'reported': reported, 'costPerMt': cpm, 'targetPerMt': tpm, 'noCostReason': why,
                 'costVariance': (o['ac'] - o['tc']) if o['ac'] and o['tc'] else None,
                 'targetCost': state['production']['data'].get('targetCost')})


@guard(dashboard=perm.PRODUCTION)
def periods(request):
    out = production_period_statuses()
    dm = perm.can_view(request.aif_user, perm.DATA_MANAGEMENT)
    if not dm:
        for r in out['rows']:
            r['error'] = None
    return jres({'source': 'api', 'dashboard': 'production', **out})


@guard(dashboard=perm.PRODUCTION, export=True)
def report_xlsx(request):
    bad = _not_ready()
    if bad:
        return bad
    d = state['production']['data']
    end = window_end(CFG['PERIOD_FROM'], cfg=effective_cfg(CFG))
    if not end:
        return jres({'error': 'No closed period to report yet.'}, 409)
    body = report.build_workbook(d, end, extracted=d['asOf'])
    res = HttpResponse(body, content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res['Content-Disposition'] = f'attachment; filename="AIF Production Report {end[:7]}.xlsx"'
    return res


@guard(dashboard=perm.PRODUCTION)
def breakdown_ytd(request):
    bad = _not_ready()
    if bad:
        return bad
    q = {k: request.GET.get(k) for k in ('year', 'scope', 'product', 'category', 'status', 'order')}
    return jres(breakdown.ytd(state['production']['data'], q, cfg=effective_cfg(CFG)))


@guard(dashboard=perm.PRODUCTION)
def breakdown_month(request, ym):
    bad = _not_ready()
    if bad:
        return bad
    if not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', ym or ''):
        return jres({'error': 'Month must be YYYY-MM.'}, 400)
    q = {k: request.GET.get(k) for k in ('scope', 'product', 'category', 'status', 'order')}
    return jres(breakdown.month(state['production']['data'], ym, q, cfg=effective_cfg(CFG)))


@guard(dashboard=perm.PRODUCTION)
def breakdown_order(request, order_id):
    bad = _not_ready()
    if bad:
        return bad
    out = breakdown.order_detail(state['production']['data'], order_id)
    if out is None:
        return jres({'error': f'Process order {order_id} not found.'}, 404)
    return jres(out)


@guard(dashboard=perm.PRODUCTION)
def breakdown_cost_details(request, order_id):
    """The Cost details tree alone (same read and cache as the order detail)."""
    bad = _not_ready()
    if bad:
        return bad
    out = breakdown.order_detail(state['production']['data'], order_id)
    if out is None:
        return jres({'error': f'Process order {order_id} not found.'}, 404)
    return jres({'order': out['order'], 'costDetails': out['costDetails'], 'targetCost': out['targetCost'], 'checks': out['checks'],
                 'availability': out['availability'], 'errors': out.get('errors', {})})

