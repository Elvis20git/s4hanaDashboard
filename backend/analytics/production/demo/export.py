"""Export the offline-presentation seed: SAP-shaped RAW records -> the REAL production pipeline -> every API response the dashboard can ask for.

    raw records --production.build.assemble--> dataset --metrics.build_payload / breakdown.ytd / breakdown.month / breakdown.assemble_order--> payloads

Nothing is hand-written. A browser has no server, so the offline page looks a request up in the pre-computed grid built here. The grid covers every
request the UI can generate with the controls the demo keeps: preset buttons, the FROM / TO month pickers (every month pair), the Year / Month selects,
the scope toggle (fg / B2B / B2C) and the trend granularity. MT / KG is client-side and needs no extra payload. The product / category / status /
order-search filters and the free date inputs have unbounded combinations: they are hidden in the demo.

Request key (shared with frontend/src/lib/demo/dataLayer.js):   data|<period>|<from>|<to>|<scope>|<gran>"""
import hashlib
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from ... import periods as periods_mod
from .. import breakdown, build, metrics, rules, targets
from . import synthetic

NOW = datetime(2026, 11, 25, 8, 0, tzinfo=timezone.utc)          # 10:00 in Kigali: 25 Nov 2026
BUILT_AT = '2026-11-25T08:00:00.000Z'
SCOPES = ('fg', 'B2B', 'B2C')
GRANS = ('auto', 'day', 'week', 'month')
ENDPOINTS = ('orders', 'items', 'statuses', 'confirmations', 'components', 'matdocs', 'journal', 'batches', 'products')


def cfg_for(frm):
    return periods_mod.effective_cfg({'PERIOD_FROM': frm, 'PERIOD_CLOSED': '', 'PERIOD_OPEN': ''}, overrides={})


def key(period, frm, to, scope, gran):
    return f'data|{period}|{frm or ""}|{to or ""}|{scope}|{gran}'


def _iso(d):
    return d.isoformat()


def _last(y, m):
    return date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)


def preset_window(kind, as_of, data_start):
    """The window of a preset button — the Python twin of presetWindow() in frontend/src/lib/productionView.js (a test pins both)."""
    a = date.fromisoformat(as_of)
    if kind == 'today':
        return as_of, as_of
    if kind == 'week':
        return _iso(a - timedelta(days=a.weekday())), as_of
    if kind == 'month':
        return _iso(a.replace(day=1)), as_of
    if kind == 'l12':
        y, m = a.year, a.month - 11
        while m < 1:
            y, m = y - 1, m + 12
        return _iso(date(y, m, 1)), as_of
    if kind == 'all':
        return data_start, as_of
    return _iso(date(a.year, 1, 1)), as_of                       # ytd


def month_list(frm, today):
    return [f'{y}-{m:02d}' for y, m in synthetic._months(frm, today)]


def window_specs(frm, today, window_end):
    """Every (period, from, to) the demo UI can request."""
    specs = [('ytd', '', '')]                                   # the very first request, before a window is chosen
    for k in ('ytd', 'month', 'week', 'today', 'l12', 'all'):
        specs.append((k,) + preset_window(k, window_end, frm))
    months = month_list(frm, today)
    for i, a in enumerate(months):                              # the FROM / TO month pickers: whole months
        for b in months[i:]:
            specs.append(('custom', f'{a}-01', _iso(_last(int(b[:4]), int(b[5:])))))
    years = sorted({int(m[:4]) for m in months})
    for y in years:                                             # the Year / Month selects
        specs.append(('ym', f'{y}-01-01', f'{y}-12-31'))
        for mo in range(1, 13):
            specs.append(('ym', f'{y}-{mo:02d}-01', _iso(_last(y, mo))))
    return list(dict.fromkeys(specs))


def build_dataset(raw, frm, today, built_at=BUILT_AT):
    orders, excluded, tinfo = build.assemble(raw['orders'], raw['items'], raw['statuses'], raw['confirmations'], raw['journal'], raw['products'], frm, today,
                                             comp_rows=raw['components'], batch_rows=raw['batches'])
    orders.sort(key=lambda x: (x['qd'], x['o']))
    return {'from': frm, 'asOf': today, 'builtAt': built_at, 'buildMs': 0, 'source': 'demo', 'ruleVersion': rules.RULE_VERSION, 'orders': orders, 'targetCost': tinfo,
            'counts': {'orders': len(orders), 'excluded': excluded, 'costed': sum(1 for o in orders if o['ac']), 'closedEmpty': sum(1 for o in orders if o['closedEmpty']),
                       'sapOrders': len(raw['orders'])}}


def _by(rows, field):
    out = {}
    for r in rows:
        out.setdefault(r.get(field), []).append(r)
    return out


def order_payloads(data, raw, now, cfg):
    comps_by, jr_by, md_by = _by(raw['components'], 'ManufacturingOrder'), _by(raw['journal'], 'OrderID'), _by(raw['matdocs'], 'ManufacturingOrder')
    names = {r['Product']: (r.get('ProductDescription') or '').strip() for r in raw['products']}
    end = metrics.window_end(data['from'], now=now, cfg=cfg)
    out = {}
    for o in data['orders']:
        r = breakdown.assemble_order(o, comps_by.get(o['o'], []), jr_by.get(o['o'], []), md_by.get(o['o'], []), names,
                                     {'components': True, 'journal': True, 'matdocs': True}, data.get('targetCost'))
        r['errors'] = {}
        r['reported'] = bool(end) and (o['bf'] <= end or (o['aq'] > 0 and o['qd'] <= end))
        r['flags'] = rules.order_flags(o) if r['reported'] else []
        out[o['o']] = r
    return out


def status_payload(data, built_at):
    return {'user': DEMO_USER, 'scope': {'from': data['from'], 'companyCode': 'DEMO', 'salesOrg': 'DEMO', 'ledger': '0L', 'currency': 'USD (global currency)', 'overheadGl': ''},
            'connection': {'ok': True}, 'cache': {}, 'sapCalls': None,
            'sources': {'api': {'available': True, 'error': None, 'refreshing': False, 'lastRefresh': built_at, 'warming': False, 'progress': None, 'fromCache': True,
                                'cachedAt': built_at, 'loadMode': 'concurrent', 'periodFrom': data['from'], 'periodTo': data['asOf'], 'cogmAvailable': True, 'log': []},
                        'production': {'available': True, 'error': None, 'lastRefresh': built_at, 'fromCache': True, 'periodFrom': data['from'], 'asOf': data['asOf']},
                        'spreadsheet': {'available': False, 'error': None, 'lastRefresh': None, 'periodFrom': None, 'periodTo': None, 'cogmAvailable': False, 'loaded': []}}}


DEMO_USER = {'id': 'demo', 'username': 'demo', 'email': 'demo@example.invalid', 'full_name': 'Demo presenter', 'role': 'ANALYST', 'status': 'ACTIVE', 'can_export': True,
             'allowed_dashboards': ['production'], 'must_change_password': False}


def periods_payload(data, now, cfg, built_at):
    lines = [{'period': (o['qd'] if o['aq'] > 0 else o['bf'])[5:7] + '.' + (o['qd'] if o['aq'] > 0 else o['bf'])[:4], 'revenueUsd': o['ac'] or 0, 'itemResolved': True}
             for o in data['orders']]
    loaded = {m: built_at for m in periods_mod.month_range(data['from'][:7], data['asOf'][:7])}
    out = periods_mod.get_period_statuses(lines=lines, frm=data['from'], now=now, cfg=cfg, loaded_at=loaded, errors={}, loaded_empty=set(loaded))
    for r in out['rows']:
        r['error'] = None
    return {'source': 'api', 'dashboard': 'production', **out}


def tie_out(data, pages, ytds, months, orders):
    """The totals must tie exactly as in the live app; the export fails loudly otherwise."""
    problems = []
    for sc, y in ytds.items():
        if not y['checks']['ok']:
            problems.append(f'Level 1 additive check failed ({sc})')
    for (sc, ym), m in months.items():
        if not m['checks']['ok']:
            problems.append(f'Level 2 check failed ({sc} {ym})')
    # the headline of the year-to-date window == Level 1's total (fg scope)
    ytd_key = next((k for k in pages if k.startswith('data|ytd|2026-01-01|') and k.endswith('|fg|auto')), None)
    if ytd_key and ytds['fg']['total']:
        hero = pages[ytd_key]['hero']['selection']['figures']
        t = ytds['fg']['total']
        for a, b in (('act', 'act'), ('plan', 'plan')):
            if abs(hero[a] - t[b]) > 0.5:
                problems.append(f'hero {a} {hero[a]} != Level 1 {t[b]}')
        if abs(hero['value'] - t['value']) > 0.5:
            problems.append('hero cost != Level 1 cost')
    for oid, r in orders.items():
        c = r['checks']
        if c['costTies'] is False or c['debitTies'] is False or c['glTies'] is False or c['noOrphans'] is False:
            problems.append(f'order {oid}: cost does not tie {c}')
    if problems:
        raise ValueError('seed does not tie: ' + '; '.join(problems[:8]))


def build_payloads(raw, frm=synthetic.PERIOD_FROM, today=synthetic.TODAY, now=NOW, built_at=BUILT_AT, log=print):
    """-> (dataset, payloads) where payloads = {'data': {key: payload}, 'trend': {key: trend}, 'ytd': {...}, 'month': {...}, 'order': {...}, 'periods', 'status', 'me'}."""
    data = build_dataset(raw, frm, today, built_at)
    cfg = cfg_for(frm)
    end = metrics.window_end(frm, now=now, cfg=cfg)
    specs = window_specs(frm, today, end)
    load = {'lastRefresh': built_at, 'fromCache': True, 'cachedAt': built_at, 'error': None}
    pages, trends = {}, {}
    for (period, f, t) in specs:
        for sc in SCOPES:
            base = None
            for g in GRANS:
                q = {'from': f or None, 'to': t or None, 'period': period, 'scope': sc}
                p = metrics.build_payload(data, q, now=now, cfg=cfg, g=g)
                p['load'] = load
                k = key(period, f, t, sc, g)
                if g == 'auto':
                    pages[k], base = p, p
                else:                                           # only `trend` depends on the granularity: stored apart, composed by the data layer
                    rest = {a: b for a, b in p.items() if a != 'trend'}
                    if rest != {a: b for a, b in base.items() if a != 'trend'}:
                        raise ValueError(f'granularity changes more than the trend: {k}')
                    if p['trend'] != base['trend']:
                        trends[k] = p['trend']                          # equal to the auto one: not stored (the data layer falls back)
    log(f'  {len(pages)} windows x scopes, {len(trends)} trend variants')
    ytds = {sc: breakdown.ytd(data, {'scope': sc}, now=now, cfg=cfg) for sc in SCOPES}
    months, months_by_key = {}, {}
    for ym in month_list(frm, today):
        for sc in SCOPES:
            m = breakdown.month(data, ym, {'scope': sc}, now=now, cfg=cfg)
            months[(sc, ym)] = m
    orders = order_payloads(data, raw, now, cfg)
    tie_out(data, pages, ytds, months, orders)
    for (sc, ym), m in months.items():
        months_by_key[f'month|{ym}|{sc}'] = m
    out = {'data': pages, 'trend': trends, 'ytd': {f'ytd|{sc}': v for sc, v in ytds.items()}, 'month': months_by_key,
           'order': {f'order|{oid}': r for oid, r in orders.items()}, 'periods': periods_payload(data, now, cfg, built_at),
           'status': status_payload(data, built_at), 'me': {'user': DEMO_USER}}
    return data, out


def _dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(',', ':'), sort_keys=True, ensure_ascii=False), encoding='utf-8')


def write_seed(out_dir, raw, payloads, mode, frm, today, log=print):
    """seed/raw/<endpoint>.json and seed/payloads/*.json (+ manifest.json with a checksum so a regeneration can be compared)."""
    out = Path(out_dir)
    for name in ENDPOINTS:
        _dump(out / 'raw' / f'{name}.json', raw[name])
    pdir = out / 'payloads'
    for sc in SCOPES:
        _dump(pdir / f'data_{sc}.json', {k: v for k, v in payloads['data'].items() if f'|{sc}|' in k})
    _dump(pdir / 'trend.json', payloads['trend'])
    _dump(pdir / 'ytd.json', payloads['ytd'])
    _dump(pdir / 'months.json', payloads['month'])
    _dump(pdir / 'orders.json', payloads['order'])
    _dump(pdir / 'periods.json', payloads['periods'])
    _dump(pdir / 'status.json', payloads['status'])
    _dump(pdir / 'me.json', payloads['me'])
    digest = hashlib.sha256()
    for p in sorted(pdir.glob('*.json')):
        digest.update(p.read_bytes())
    manifest = {'mode': mode, 'from': frm, 'asOf': today, 'builtAt': BUILT_AT, 'badge': 'DEMO DATA' if mode == 'synthetic' else 'CONFIDENTIAL — real data snapshot',
                'counts': {'windows': len(payloads['data']), 'trendVariants': len(payloads['trend']), 'orders': len(payloads['order']), 'months': len(payloads['month'])},
                'sha256': digest.hexdigest()}
    _dump(out / 'manifest.json', manifest)
    log(f'  wrote {out} ({manifest["sha256"][:12]}…)')
    return manifest
