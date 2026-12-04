"""Every production figure is computed here (the UI only formats). Rules: see rules.py and docs/PRODUCTION (guide section 5).

  Planned production   sum of order qty of orders whose BASIC FINISH date is in the window        (closed-empty orders excluded)
  Actual production    sum of delivered qty of orders whose ACTUAL DELIVERY date is in the window (basic finish date if none)
  Achievement          actual / planned
  Production cost      sum of actual cost (USD) of the orders whose output is counted in the window — COST, not sales value
  Cost per MT          cost / MT of the orders that HAVE a cost (orders without cost are left out of both sides)
  Open MT              planned − delivered on orders in the window that are not technically complete
  Process orders       orders planned or delivered in the window
  Target vs actual     target and actual cost on the orders that have BOTH (target cost may be unavailable: see targets.py)

Reporting window: only CLOSED periods are reported (periods.window_end). Everything later is loaded and selectable but marked
`reported: False` and kept out of every figure."""
import calendar
from datetime import date, timedelta

from ..periods import MONTHS, _ym, effective_cfg, kigali_today, label, last_day, month_range, window_end
from . import rules

SCOPES = ('fg', 'B2B', 'B2C')


# ------------------------------------------------------------------------------------------------ windows
def _add_months(ym, n):
    y, m = int(ym[:4]), int(ym[5:7]) - 1 + n
    return f'{y + m // 12:04d}-{m % 12 + 1:02d}'


def _d(iso):
    return date.fromisoformat(iso)


def _clamp(y, m, d):
    """The day d of month m (0-based, may overflow), clamped to that month's last day."""
    y, m = y + m // 12, m % 12
    return date(y, m + 1, min(d, calendar.monthrange(y, m + 1)[1]))


def _whole_months(a, b):
    """True when a..b starts on the 1st and ends on the last day of a month (whole calendar months)."""
    return a.day == 1 and b.day == calendar.monthrange(b.year, b.month)[1]


def _span(frm, to, kind):
    """The equivalent earlier period of [frm, to], by the kind of window the user picked (the prototype's rules).
    -> (from, to, label) or None when there is no comparison (All data)."""
    a, b = _d(frm), _d(to)
    n = (b - a).days + 1
    if kind == 'today':
        return a - timedelta(days=1), b - timedelta(days=1), 'previous day'
    if kind == 'week':
        return a - timedelta(days=7), b - timedelta(days=7), 'same days last week'
    if kind == 'month' and not _whole_months(a, b):                  # month to date: the same days of the month before (a whole month is handled below)
        return _clamp(a.year, a.month - 2, 1), _clamp(b.year, b.month - 2, b.day), 'same days last month'
    if kind == 'ytd':
        return date(a.year - 1, 1, 1), _clamp(b.year - 1, b.month - 1, b.day), 'same period last year'
    if kind == 'l12':
        return _clamp(a.year, a.month - 13, 1), a - timedelta(days=1), 'previous 12 months'
    if kind == 'all':
        return None
    if kind == 'ym':                                              # Year / Month selectors
        if a.month == 1 and a.day == 1:                          # a whole year (or its closed part): the same span a year earlier
            return date(a.year - 1, 1, 1), _clamp(b.year - 1, b.month - 1, b.day), 'previous year' if (b.month, b.day) == (12, 31) else 'same period last year'
        return _clamp(a.year, a.month - 2, 1), a - timedelta(days=1), 'previous month'
    if _whole_months(a, b):                                          # one month -> the previous month; N whole months -> the N whole months before
        k = (b.year * 12 + b.month) - (a.year * 12 + a.month) + 1
        first = a.year * 12 + a.month - 1 - k
        return date(first // 12, first % 12 + 1, 1), a - timedelta(days=1), 'previous month' if k == 1 else f'previous {k} months'
    return a - timedelta(days=n), a - timedelta(days=1), f'preceding {n} days'          # any other range: the same number of days before it


def resolve_window(data_from, frm=None, to=None, now=None, cfg=None, kind='custom'):
    """-> dict(sel{from,to}, rep{from,to}|None, prev{from,to,label,available}|None, windowEnd, firstMonth, currentMonth).
    from/to are 'YYYY-MM-DD' (or 'YYYY-MM': the whole month). Only CLOSED periods are reported: rep = sel clipped to the last closed day."""
    first, cur = _ym(data_from), kigali_today(now)[:7]
    lo, hi = first + '-01', last_day(cur)

    def day(v, end):
        if not v:
            return hi if end else lo
        return (last_day(v[:7]) if end else v[:7] + '-01') if len(v) == 7 else v[:10]
    f, t = day(frm, False), day(to, True)
    f, t = (min(f, t), max(f, t))
    f, t = max(f, lo), min(max(t, lo), hi)
    end = window_end(data_from, now=now, cfg=cfg)                 # last day of the latest CLOSED period
    sel = {'from': f, 'to': t}
    rep_end = min(t, end) if end else None
    rep = {'from': f, 'to': rep_end} if rep_end and rep_end >= f else None
    prev = None
    if rep:
        sp = _span(rep['from'], rep['to'], kind)
        if sp:
            prev = {'from': sp[0].isoformat(), 'to': sp[1].isoformat(), 'label': sp[2], 'available': sp[0].isoformat() >= lo, 'kind': kind}
    return {'sel': sel, 'rep': rep, 'prev': prev, 'windowEnd': end, 'firstMonth': first, 'currentMonth': cur}


def month_keys(start, end):
    return month_range(start[:7], end[:7])


# ------------------------------------------------------------------------------------------------ filters
def base_filter(o, f):
    if f.get('scope', 'fg') != 'fg' and o['ch'] != f['scope']:
        return False
    if f.get('product') not in (None, '', 'all') and o['m'] != f['product']:
        return False
    if f.get('category') not in (None, '', 'all') and o['c'] != f['category']:
        return False
    if f.get('status') not in (None, '', 'all') and o['st'] != f['status']:
        return False
    if f.get('order') and str(f['order']).strip() not in o['o']:
        return False
    return True


def _in(d, w):
    return bool(d) and w[0] <= d <= w[1]


def _planned(o, w):
    return o['inPlan'] and _in(o['bf'], w)


def _delivered(o, w):
    return o['aq'] > 0 and _in(o['qd'], w)


def in_window(o, w):
    return _planned(o, w) or _delivered(o, w)


def _sum(rows, key):
    return sum(r[key] or 0 for r in rows)


# ------------------------------------------------------------------------------------------------ the hero card: year to date + selected period
def range_label(frm, to):
    """-> (label, text) of a range. `label` is the upper-case tag for brackets ("OCT 2026", "AUG–OCT 2026", "JUL 2025–OCT 2026", "1–15 OCT 2026");
    `text` is the readable version ("Oct 2026", "Aug–Oct 2026"). Whole months read as months, anything else as days."""
    a, b = date.fromisoformat(frm), date.fromisoformat(to)
    mon = lambda d: MONTHS[d.month - 1]  # noqa: E731
    if _whole_months(a, b):
        if (a.year, a.month) == (b.year, b.month):
            t = f'{mon(a)} {a.year}'
        elif a.year == b.year:
            t = f'{mon(a)}–{mon(b)} {a.year}'
        else:
            t = f'{mon(a)} {a.year}–{mon(b)} {b.year}'
        return t.upper(), t
    if (a.year, a.month) == (b.year, b.month):
        t = f'{a.day} {mon(a)} {a.year}' if a.day == b.day else f'{a.day}–{b.day} {mon(a)} {a.year}'
    elif a.year == b.year:
        t = f'{a.day} {mon(a)}–{b.day} {mon(b)} {a.year}'
    else:
        t = f'{a.day} {mon(a)} {a.year}–{b.day} {mon(b)} {b.year}'
    return t.upper(), t


def _hero_block(base, w, prev):
    """One block of the hero card. Both blocks go through here, so they can never use different rules."""
    lab, text = range_label(w['from'], w['to'])
    block = {'from': w['from'], 'to': w['to'], 'label': lab, 'text': text, 'figures': kpis(base, w, with_ids=True), 'comparison': None}
    if prev:
        block['comparison'] = {'from': prev['from'], 'to': prev['to'], 'label': prev['label'], 'kind': prev.get('kind'), 'available': bool(prev['available']),
                               'figures': kpis(base, {'from': prev['from'], 'to': prev['to']}) if prev['available'] else None}
    return block


def hero_blocks(base, win, data_from):
    """{'selection': …, 'latestMonth': …, 'sameRange': bool} for the green hero card — the logic of the Sales hero:
    selection    the whole selected range (FROM/TO or preset) clipped to closed days: the headline (big number, channel split, date line); compared
                 with the equivalent earlier period of the kind of range picked (win['prev'], hidden before the data start).
    latestMonth  the newest month of that range (the part of it inside the range): the four sub-cards; compared with the month before it (a whole
                 month) or the same number of days before it (a part of a month), hidden before the data start.
    A range inside one month has both blocks identical. The open month is in neither block (both derive from the closed window)."""
    rep = win['rep']
    if not rep:
        return None
    lo = _ym(data_from) + '-01'
    selection = {'from': rep['from'], 'to': rep['to']}
    latest = {'from': max(rep['from'], rep['to'][:7] + '-01'), 'to': rep['to']}
    same = selection == latest
    if same:
        latest_prev = win['prev']
    else:
        sp = _span(latest['from'], latest['to'], 'custom')
        latest_prev = {'from': sp[0].isoformat(), 'to': sp[1].isoformat(), 'label': sp[2], 'kind': 'custom', 'available': sp[0].isoformat() >= lo}
    return {'selection': _hero_block(base, selection, win['prev']), 'latestMonth': _hero_block(base, latest, latest_prev), 'sameRange': same}


# ------------------------------------------------------------------------------------------------ the headline figures
def kpis(orders, w, with_ids=False):
    w = (w['from'], w['to'])
    inwin = [o for o in orders if in_window(o, w)]
    plan = [o for o in orders if _planned(o, w)]
    act = [o for o in orders if _delivered(o, w)]
    costed = [o for o in act if o['ac']]
    both = [o for o in costed if o['tc']]
    open_orders = [o for o in inwin if o['st'] != 'TECO']
    k = {
        'plan': _sum(plan, 'pq'), 'act': _sum(act, 'aq'), 'value': _sum(costed, 'ac'), 'costedQty': _sum(costed, 'aq'),
        'orders': len(inwin), 'producing': len(act), 'costed': len(costed), 'noCost': len(act) - len(costed),
        'openKg': sum(max(0, o['pq'] - o['aq']) for o in open_orders),
        'target': {'orders': len(both), 'target': _sum(both, 'tc'), 'actual': _sum(both, 'ac'), 'qty': _sum(both, 'aq')},
        'byChannel': {c: {'act': _sum([o for o in act if o['ch'] == c], 'aq'), 'value': _sum([o for o in costed if o['ch'] == c], 'ac')}
                      for c in rules.CHANNELS},
    }
    k['achievement'] = k['act'] / k['plan'] * 100 if k['plan'] else None
    k['valuePerMt'] = k['value'] / (k['costedQty'] / rules.KG_PER_MT) if k['costedQty'] else None
    t = k['target']
    t['variance'] = t['actual'] - t['target'] if t['orders'] else None
    t['variancePct'] = t['variance'] / t['target'] * 100 if t['orders'] and t['target'] else None
    if with_ids:
        k['ids'] = {'plan': [o['o'] for o in plan], 'act': [o['o'] for o in act], 'costed': [o['o'] for o in costed],
                    'orders': [o['o'] for o in inwin]}
    return k


# ------------------------------------------------------------------------------------------------ buckets for the trend chart
def _monday(d):
    x = date.fromisoformat(d)
    return (x - timedelta(days=x.weekday())).isoformat()


def granularity(g, w):
    if g in ('day', 'week', 'month'):
        return g
    days = (date.fromisoformat(w['to']) - date.fromisoformat(w['from'])).days + 1
    return 'day' if days <= 31 else 'week' if days <= 120 else 'month'


def _bucket_key(d, g):
    return d if g == 'day' else _monday(d) if g == 'week' else d[:7]


def trend(orders, w, g):
    g = granularity(g, w)
    keys, a, b = [], date.fromisoformat(w['from']), date.fromisoformat(w['to'])
    if g == 'day':
        keys = [(a + timedelta(days=i)).isoformat() for i in range((b - a).days + 1)]
    elif g == 'week':
        d = date.fromisoformat(_monday(w['from']))
        while d <= b:
            keys.append(d.isoformat())
            d += timedelta(days=7)
    else:
        keys = month_keys(w['from'], w['to'])
    zero = lambda: {c: 0 for c in rules.CHANNELS}  # noqa: E731
    B = {k: {'k': k, 'act': zero(), 'val': zero(), 'plan': 0, 'target': 0, 'ids': set()} for k in keys}
    ww = (w['from'], w['to'])
    for o in orders:
        if _delivered(o, ww):
            x = B.get(_bucket_key(o['qd'], g))
            if x:
                x['act'][o['ch']] += o['aq']
                if o['ac']:
                    x['val'][o['ch']] += o['ac']
                x['ids'].add(o['o'])
        if _planned(o, ww):
            x = B.get(_bucket_key(o['bf'], g))
            if x:
                x['plan'] += o['pq']
                if o['tc']:
                    x['target'] += o['tc']
                x['ids'].add(o['o'])
    out, ca, cv, cp, ct = [], zero(), zero(), 0, 0
    for k in keys:
        x = B[k]
        for c in rules.CHANNELS:
            ca[c] += x['act'][c]
            cv[c] += x['val'][c]
        cp += x['plan']
        ct += x['target']
        out.append({**x, 'ids': sorted(x['ids']), 'cAct': dict(ca), 'cVal': dict(cv), 'cPlan': cp, 'cTarget': ct})
    return {'granularity': g, 'buckets': out}


# ------------------------------------------------------------------------------------------------ products x months (the Excel report's layout)
def _cell(rows):
    return {'q': _sum(rows, 'aq'), 'v': _sum([r for r in rows if r['ac']], 'ac'), 'noCost': sum(1 for r in rows if not r['ac']),
            'ids': [r['o'] for r in rows]}


def sku_table(orders, w):
    ww = (w['from'], w['to'])
    keys = month_keys(w['from'], w['to'])
    produced = [o for o in orders if _delivered(o, ww)]

    def row(rows):
        return {'tot': _cell(rows), 'months': [_cell([o for o in rows if o['qd'][:7] == k]) for k in keys]}
    prods = {}
    for o in orders:
        prods.setdefault(o['m'], {'m': o['m'], 'd': o['d'], 'c': o['c'], 'ch': o['ch']})
    rows = []
    for m, p in prods.items():
        r = row([o for o in produced if o['m'] == m])
        if r['tot']['ids'] or any(in_window(o, ww) for o in orders if o['m'] == m):
            rows.append({**p, **r})
    rows.sort(key=lambda r: (r['ch'], -r['tot']['q'], r['d'].lower()))
    groups = {c: row([o for o in produced if o['ch'] == c]) for c in rules.CHANNELS}
    return {'keys': keys, 'labels': [label(k) for k in keys], 'rows': rows, 'groups': groups, 'total': row(produced)}


# ------------------------------------------------------------------------------------------------ orders by status, by product
def status_table(orders, w):
    ww = (w['from'], w['to'])
    inwin = [o for o in orders if in_window(o, ww)]

    def sm(rows):
        return {'n': len(rows), 'plan': _sum([o for o in rows if _planned(o, ww)], 'pq'), 'del': _sum([o for o in rows if _delivered(o, ww)], 'aq'),
                'open': sum(max(0, o['pq'] - o['aq']) for o in rows if o['st'] != 'TECO'), 'ids': [o['o'] for o in rows]}
    out = []
    for st, name in rules.STATUS_NAMES.items():
        rows = [o for o in inwin if o['st'] == st]
        if rows:
            out.append({'st': st, 'name': name, **sm(rows), 'byChannel': {c: sm([o for o in rows if o['ch'] == c]) for c in rules.CHANNELS if any(o['ch'] == c for o in rows)}})
    return out


def by_product(orders, w):
    ww = (w['from'], w['to'])
    out = {}
    for o in orders:
        if in_window(o, ww):
            out.setdefault(o['m'], []).append(o)
    rows = []
    for m, rs in out.items():
        k = kpis(rs, {'from': ww[0], 'to': ww[1]})
        rows.append({'m': m, 'd': rs[0]['d'], 'c': rs[0]['c'], 'ch': rs[0]['ch'], 'plan': k['plan'], 'act': k['act'], 'value': k['value'],
                     'costedQty': k['costedQty'], 'noCost': k['noCost'], 'nCost': k['costed'], 'achievement': k['achievement'],
                     'valuePerMt': k['valuePerMt'], 'target': k['target']})
    rows.sort(key=lambda r: -r['act'])
    return rows


# ------------------------------------------------------------------------------------------------ orders to follow up
def compliance(rows):
    """`rows` = the register rows of the selection (build_payload). Only rows of CLOSED periods (`reported`) are checked; they are the same rows
    that carry the "!" flag in the tables, so the header dot and the tables can never disagree. Orange when `flagged` > 0, green when none."""
    checked = [r for r in rows if r['reported']]
    flagged = [r for r in checked if r['flags']]
    by_status = {}
    for r in flagged:
        by_status[r['st']] = by_status.get(r['st'], 0) + 1
    return {'checked': len(checked), 'flagged': len(flagged), 'ids': [r['o'] for r in flagged],
            'notTeco': sum(1 for r in flagged if rules.FLAG_NOT_TECO in r['flags']), 'notDelivered': sum(1 for r in flagged if rules.FLAG_NOT_DELIVERED in r['flags']),
            'byStatus': by_status, 'cost': sum(r['ac'] or 0 for r in flagged), 'withCost': sum(1 for r in flagged if r['ac']),
            'plannedKg': sum(r['pq'] for r in flagged), 'deliveredKg': sum(r['aq'] for r in flagged)}


# ------------------------------------------------------------------------------------------------ the one payload
ROW_FIELDS = ('o', 'm', 'd', 'c', 'ch', 'pl', 'ty', 'st', 'ss', 'pv', 'bs', 'bf', 'as', 'af', 'qd', 'pq', 'aq', 'ac', 'tc', 'closedEmpty', 'inPlan', 'cost', 'bt')


def build_payload(data, query, now=None, cfg=None, g='auto'):
    cfg = cfg if cfg is not None else effective_cfg({})
    win = resolve_window(data['from'], query.get('from'), query.get('to'), now, cfg, query.get('period') or 'custom')
    f = {'scope': query.get('scope') if query.get('scope') in SCOPES else 'fg', **{k: query.get(k) for k in ('product', 'category', 'status', 'order')}}
    allo = data['orders']
    base = [o for o in allo if base_filter(o, f)]
    rep, sel = win['rep'], win['sel']
    out = {'window': win, 'filters': f}
    if rep:
        out['hero'] = hero_blocks(base, win, data['from'])
        out['trend'] = trend(base, rep, g)
        out['sku'] = sku_table(base, rep)
        out['status'] = status_table(base, rep)
        out['products'] = by_product(base, rep)
    else:
        out.update(hero=None, trend=None, sku=None, status=[], products=[])
    # open (not yet closed) months inside the selection: visible, never counted
    opened = None
    if rep is None or sel['to'] > rep['to']:
        start = (date.fromisoformat(rep['to']) + timedelta(days=1)).isoformat() if rep else sel['from']
        ow = (start, sel['to'])
        rows = [o for o in base if in_window(o, ow)]
        opened = {'from': ow[0], 'to': ow[1], 'orders': len(rows), 'planKg': _sum([o for o in rows if _planned(o, ow)], 'pq'),
                  'actKg': _sum([o for o in rows if _delivered(o, ow)], 'aq'), 'months': [label(k) for k in month_keys(*ow)]}
    out['openPeriod'] = opened
    end = rep['to'] if rep else None
    reg = []
    for o in base:
        if (o['bf'] and sel['from'] <= o['bf'] <= sel['to']) or (o['aq'] > 0 and sel['from'] <= o['qd'] <= sel['to']):
            r = {k: o.get(k, [] if k == 'bt' else None) for k in ROW_FIELDS}          # `bt` (delivered batches) is [] for a dataset built before it existed
            r['reported'] = bool(end) and (o['bf'] <= end or (o['aq'] > 0 and o['qd'] <= end))
            r['flags'] = rules.order_flags(o) if r['reported'] else []
            reg.append(r)
    out['orders'] = reg
    out['compliance'] = compliance(reg) if rep else None
    out['meta'] = {'asOf': data['asOf'], 'from': data['from'], 'builtAt': data.get('builtAt'), 'counts': data.get('counts'), 'targetCost': data.get('targetCost'),
                   'products': sorted(({'m': o['m'], 'd': o['d'], 'ch': o['ch'], 'c': o['c']} for o in {x['m']: x for x in allo}.values()), key=lambda p: p['d'].lower()),
                   'categories': rules.CATEGORIES}
    out['rules'] = rules.public_rules()
    return out
