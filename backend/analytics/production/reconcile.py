"""Reconciliation: the API-built production figures against the two SAP Excel exports (COOISPI order headers + F1780 production cost),
month by month. The exports are a validation BASELINE only — nothing is adjusted to make them match; every difference is listed with
the orders that cause it.

    python backend/manage.py shell -c "from analytics.production import reconcile; reconcile.main()"
    (or call reconcile.run(data, monitor_xlsx, cost_xlsx, window_end) from a script / test)
"""
import datetime
import re

from . import metrics, rules


def _rows(path):
    from openpyxl import load_workbook
    ws = load_workbook(path, read_only=True, data_only=True).active
    it = ws.iter_rows(values_only=True)
    head = [str(h).strip() if h is not None else '' for h in next(it)]
    for r in it:
        if r and r[0] not in (None, ''):
            yield dict(zip(head, r))


def _d(v):
    return v.strftime('%Y-%m-%d') if isinstance(v, (datetime.datetime, datetime.date)) else None


def _n(v):
    return float(v) if v not in (None, '') else 0.0


def excel_orders(monitor_xlsx, cost_xlsx):
    """The guide's own calculation on the exports (build_dashboard.py rules), as order rows shaped like the API's."""
    cost = {str(r['Order']).strip(): r for r in _rows(cost_xlsx)}
    out = []
    for r in _rows(monitor_xlsx):
        o, m, plant = str(r['Order']).strip(), str(r['Material']).strip(), str(r['Plant']).strip()
        if not rules.is_finished_good(m, plant):
            continue
        c = cost.get(o)
        aq, bf = _n(r.get('Delivered quantity (GMEIN)')), _d(r.get('Basic finish date'))
        af = _d(c.get('Actual Delivery Date')) if c else None
        ac = _n(c.get('Actl Cost Debit')) if c else 0.0
        out.append({'o': o, 'm': m, 'd': str(r.get('Material description') or ''), 'ch': rules.channel(m, str(r.get('Material description') or '')),
                    'st': ' '.join(str(r.get('System Status') or '').split()).split(' ')[0], 'bf': bf, 'qd': af if (aq > 0 and af) else bf,
                    'pq': _n(r.get('Order quantity (GMEIN)')), 'aq': aq, 'ac': ac or None, 'tc': None, 'inPlan': True})
    return out


def _month(orders, ym):
    w = {'from': ym + '-01', 'to': metrics.last_day(ym)}
    k = metrics.kpis(orders, w, with_ids=True)
    return {'plan': k['plan'] / 1000, 'act': k['act'] / 1000, 'value': k['value'], 'orders': k['orders'], 'ach': k['achievement'], 'ids': k['ids']}


def run(data, monitor_xlsx, cost_xlsx, window_end, up_to=None):
    """-> list of month rows {month, api{...}, excel{...}, diff{...}, notes[]}. `up_to` limits to months both sources cover."""
    api, xl = data['orders'], excel_orders(monitor_xlsx, cost_xlsx)
    xl_ids = {o['o'] for o in xl}
    api_by = {o['o']: o for o in api}
    months = sorted({o['bf'][:7] for o in xl} | {o['qd'][:7] for o in xl if o['aq'] > 0})
    if up_to:
        months = [m for m in months if m <= up_to]
    rows = []
    for ym in months:
        a, x = _month(api, ym), _month(xl, ym)
        closed = bool(window_end) and metrics.last_day(ym) <= window_end
        notes = []
        only_api = [i for i in a['ids']['orders'] if i not in xl_ids]
        if only_api:
            notes.append(f'{len(only_api)} order(s) only in the API (created after the export): {", ".join(only_api[:6])}{" …" if len(only_api) > 6 else ""}')
        empty = [o['o'] for o in api if o['closedEmpty'] and o['bf'][:7] == ym]
        if empty:
            notes.append(f'{len(empty)} TECO order(s) with no output excluded from plan: {", ".join(empty)}')
        drift = [i for i in x['ids']['orders'] if i in api_by and api_by[i]['st'] != next(e['st'] for e in xl if e['o'] == i)]
        if drift:
            notes.append(f'{len(drift)} order(s) changed status since the export (e.g. REL → TECO): {", ".join(drift[:6])}{" …" if len(drift) > 6 else ""}')
        moved = [i for i in x['ids']['act'] if i in api_by and api_by[i]['qd'][:7] != next(e['qd'] for e in xl if e['o'] == i)[:7]]
        if moved:
            notes.append(f'{len(moved)} order(s) dated in another month: SAP now gives an actual delivery date (the export fell back to the finish date)')
        if a['value'] and not x['value']:
            notes.append('Excel F1780 has $0 cost (event-based costing before 29 Jan 2026); the API order journal holds the cost')
        elif a['value'] and x['value']:
            common = [i for i in x['ids']['costed'] if i in api_by and api_by[i]['ac']]       # same orders on both sides
            av, xv = sum(api_by[i]['ac'] for i in common), sum(e['ac'] for e in xl if e['o'] in set(common))
            if xv:
                notes.append(f'cost on the {len(common)} orders both sources cost: order journal vs F1780 {(av / xv - 1) * 100:+.2f} %')
        rows.append({'month': ym, 'closed': closed, 'api': {k: v for k, v in a.items() if k != 'ids'}, 'excel': {k: v for k, v in x.items() if k != 'ids'},
                     'diff': {k: (a[k] - x[k]) if a[k] is not None and x[k] is not None else None for k in ('plan', 'act', 'value', 'orders', 'ach')}, 'notes': notes})
    return rows


def markdown(rows, title='Production — API vs Excel reconciliation'):
    f = lambda v, d=1: '—' if v is None else f'{v:,.{d}f}'  # noqa: E731
    out = [f'# {title}', '', 'Planned / Actual in MT, Value in USD (actual production cost). Δ = API − Excel. Nothing is adjusted to match.', '',
           '| Month | Closed | Plan MT API | Excel | Δ | Actual MT API | Excel | Δ | Value $ API | Excel | Δ | Orders API | Excel | Δ | Ach % API | Excel | Δ |',
           '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|']
    for r in rows:
        a, x, d = r['api'], r['excel'], r['diff']
        out.append(f"| {r['month']} | {'yes' if r['closed'] else 'open'} | {f(a['plan'])} | {f(x['plan'])} | {f(d['plan'])} | {f(a['act'])} | {f(x['act'])} | {f(d['act'])} | "
                   f"{f(a['value'], 0)} | {f(x['value'], 0)} | {f(d['value'], 0)} | {a['orders']} | {x['orders']} | {d['orders']:+d} | {f(a['ach'])} | {f(x['ach'])} | {f(d['ach'])} |")
    out += ['', '## Why the figures differ', '']
    for r in rows:
        if r['notes']:
            out += [f"**{r['month']}**"] + [f'- {n}' for n in r['notes']] + ['']
    return '\n'.join(out)


def main(dataset_path=None, monitor=None, cost=None, out=None):
    import json
    from pathlib import Path
    from ..config import CFG
    from ..periods import effective_cfg, window_end
    from ..state import state
    data = json.loads(Path(dataset_path).read_text(encoding='utf-8')) if dataset_path else state['production']['data']
    base = Path(monitor).parent if monitor else Path(__file__).resolve().parents[3] / 'Production Dashboard ressources' / '1. SAP exports'
    rows = run(data, monitor or base / 'Monitor - Planned_v1.xlsx', cost or base / 'Analyze production cost.xlsx', window_end(CFG['PERIOD_FROM'], cfg=effective_cfg(CFG)),
               up_to=None)
    md = markdown(rows)
    if out:
        Path(out).write_text(md, encoding='utf-8')
    print(re.sub(r'\n+$', '', md))
    return rows
