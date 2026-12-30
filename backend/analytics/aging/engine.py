"""AR / AP aging — everything the page shows, computed for one key date and one set of filters. The UI only formats these numbers: every
status, category, sign and share is decided here (rules.py). Amounts are integer cents inside, floats rounded to 2 decimals on the way out.

Filters (all optional): view all|AR|AP · customer (limits the receivable side) · supplier (limits the payable side) · bucket · due
overdue|notdue|nodue · type (journal entry type) · year (posting year). Every figure follows them, EXCEPT the trend, which is unfiltered
and labelled so. Data-quality checks FLAG items; they never change a total."""
from collections import defaultdict
from datetime import timedelta

from . import rules
from .rules import BUCKET_KEYS, DOC_TYPES, EXPOSURE_KEYS, OVERDUE_KEYS, SIDES

CURRENCIES = ('usd', 'rwf')
VIEWS = ('all', 'AR', 'AP')
DUE = ('', 'overdue', 'notdue', 'nodue')


class BadRequest(ValueError):
    pass


def parse_filters(g):
    f = {'view': g.get('view') or 'all', 'customer': g.get('customer') or '', 'supplier': g.get('supplier') or '', 'bucket': g.get('bucket') or '',
         'due': g.get('due') or '', 'type': g.get('type') or '', 'year': g.get('year') or ''}
    if f['view'] not in VIEWS:
        raise BadRequest('view must be all, AR or AP.')
    if f['bucket'] and f['bucket'] not in BUCKET_KEYS:
        raise BadRequest('Unknown category.')
    if f['due'] not in DUE:
        raise BadRequest('due must be overdue, notdue or nodue.')
    if f['year'] and not (f['year'].isdigit() and len(f['year']) == 4):
        raise BadRequest('year must be four digits.')
    return f


def narrowed(f):
    return any(v and v != 'all' for v in f.values())


def apply_filters(its, f):
    out = []
    for it in its:
        if f['view'] in ('AR', 'AP') and it['side'] != f['view']:
            continue
        if f['customer'] and it['side'] == 'AR' and it['party'] != f['customer']:
            continue
        if f['supplier'] and it['side'] == 'AP' and it['party'] != f['supplier']:
            continue
        if f['bucket'] and it['b'] != f['bucket']:
            continue
        if f['due']:
            d = it['days']
            if (f['due'] == 'overdue' and not (d is not None and d > 0)) or (f['due'] == 'notdue' and not (d is not None and d <= 0)) or (f['due'] == 'nodue' and d is not None):
                continue
        if f['type'] and it['type'] != f['type']:
            continue
        if f['year'] and str(it['post'].year) != f['year']:
            continue
        out.append(it)
    return out


def _m(c):
    return round(c / 100, 2)


def _iso(d):
    return d.isoformat() if d else None


def _amt(it, cur):
    return it[cur]


def _bucket_table(its, cur):
    t = {k: [0, 0] for k in BUCKET_KEYS}
    for it in its:
        t[it['b']][0] += _amt(it, cur)
        t[it['b']][1] += 1
    return t


def side_summary(its, cur):
    """Totals of one side's items: categories, overdue, exposure, parties."""
    bt = _bucket_table(its, cur)
    total = sum(v[0] for v in bt.values())
    overdue = sum(bt[k][0] for k in OVERDUE_KEYS)
    overdue_n = sum(bt[k][1] for k in OVERDUE_KEYS)
    exposure = sum(bt[k][0] for k in EXPOSURE_KEYS)
    parties = party_table(its, cur)
    nonzero = sum(1 for p in parties if p['total'] != 0)
    pos_overdue = sorted((p['overdue'] for p in parties if p['overdue'] > 0), reverse=True)
    pos_total = sum(pos_overdue)

    def top(n):
        s = sum(pos_overdue[:n])
        return {'amt': _m(s), 'pct': rules.pct(s, pos_total) if pos_total > 0 else None}
    return {
        'total': _m(total), 'count': len(its), 'buckets': [{'k': k, 'label': l, 'amt': _m(bt[k][0]), 'n': bt[k][1]} for k, l in rules.BUCKETS],
        'overdue': _m(overdue), 'overdueN': overdue_n, 'notDue': _m(bt['notdue'][0]), 'notDueN': bt['notdue'][1],
        'noDue': _m(bt['nodue'][0]), 'noDueN': bt['nodue'][1], 'overduePct': rules.pct(overdue, total),
        'exposure': _m(exposure), 'exposureN': sum(bt[k][1] for k in EXPOSURE_KEYS), 'exposurePct': rules.pct(exposure, total),
        'above90': _m(bt['d90p'][0]), 'above90N': bt['d90p'][1],
        'partiesOpen': len(parties), 'parties': nonzero, 'partiesNet': sum(1 for p in parties if p['total'] < 0),
        'concentration': {'top1': top(1), 'top5': top(5), 'top10': top(10), 'overdue': _m(pos_total)},
        '_total_c': total,
    }


def party_table(its, cur):
    by = {}
    for it in its:
        p = by.get(it['party'])
        if p is None:
            p = by[it['party']] = {'id': it['party'], 'name': '', 'total': 0, 'n': 0, 'overdue': 0, 'maxDays': None, 'b': {k: [0, 0] for k in BUCKET_KEYS}}
        if not p['name'] and it['name']:
            p['name'] = it['name']
        a = _amt(it, cur)
        p['total'] += a
        p['n'] += 1
        p['b'][it['b']][0] += a
        p['b'][it['b']][1] += 1
        if it['days'] is not None and it['days'] > 0:
            p['overdue'] += a
            p['maxDays'] = it['days'] if p['maxDays'] is None else max(p['maxDays'], it['days'])
    return sorted(by.values(), key=lambda p: (-p['total'], p['id']))


def _party_out(p):
    return {'id': p['id'], 'name': p['name'] or '(no name)', 'total': _m(p['total']), 'n': p['n'], 'overdue': _m(p['overdue']), 'maxDays': p['maxDays'],
            'b': {k: [_m(v[0]), v[1]] for k, v in p['b'].items()}}


def upcoming(its, cur):
    """Items falling due from the key date on (days <= 0): due today, within 7 days, within 30 days — cumulative."""
    out = {'today': [0, 0], 'd7': [0, 0], 'd30': [0, 0]}
    for it in its:
        d = it['days']
        if d is None or d > 0:
            continue
        for k, lim in (('today', 0), ('d7', 7), ('d30', 30)):
            if -d <= lim:
                out[k][0] += _amt(it, cur)
                out[k][1] += 1
    return {k: {'amt': _m(v[0]), 'n': v[1]} for k, v in out.items()}


def by_type(its, cur):
    t = defaultdict(lambda: {s: [0, 0, 0, 0] for s in SIDES})        # total, n, overdue, overdue n
    for it in its:
        r = t[it['type']][it['side']]
        a = _amt(it, cur)
        r[0] += a
        r[1] += 1
        if it['days'] is not None and it['days'] > 0:
            r[2] += a
            r[3] += 1
    rows = [{'k': k, 'name': DOC_TYPES.get(k, 'Journal entry type ' + k) if k else '(no type)', **{s: {'amt': _m(v[s][0]), 'n': v[s][1], 'overdue': _m(v[s][2]), 'overdueN': v[s][3]} for s in SIDES}} for k, v in t.items()]
    return sorted(rows, key=lambda r: -(abs(r['AR']['amt']) + abs(r['AP']['amt'])))


def by_month(its, cur):
    t = defaultdict(lambda: {s: [0, 0] for s in SIDES})
    for it in its:
        r = t[it['post'].strftime('%Y-%m')][it['side']]
        r[0] += _amt(it, cur)
        r[1] += 1
    return [{'ym': k, **{s: {'amt': _m(t[k][s][0]), 'n': t[k][s][1]} for s in SIDES}} for k in sorted(t)]


def trend(all_items, key, first, cur):
    """Month-end balances, rebuilt from PostingDate and ClearingDate (no snapshots needed): outstanding, overdue (days > 0) and more than 60
    days, AR and AP. Unfiltered. The last point is the key date itself."""
    points = rules.month_ends(first, key)
    if not points or points[-1] != key:
        points.append(key)
    out = []
    for e in points:
        row = {'date': _iso(e), 'ym': e.strftime('%Y-%m'), 'closed': (e + timedelta(days=1)).day == 1}
        acc = {s: [0, 0, 0] for s in SIDES}
        for it in all_items:
            if rules.is_open(it, e):
                a = it[cur]
                r = acc[it['side']]
                r[0] += a
                d = rules.days_overdue(it, e)
                if d is not None and d > 0:
                    r[1] += a
                if d is not None and d > 60:
                    r[2] += a
        for s in SIDES:
            row[s] = {'total': _m(acc[s][0]), 'overdue': _m(acc[s][1]), 'over60': _m(acc[s][2])}
        out.append(row)
    return out


# ---- data-quality checks: they flag items, they never change a total ---------------------------------------------------------------------
CHECKS = [
    ('docAfterKey', 'Document date after the key date', 'The document is dated after the key date although it was posted on or before it.'),
    ('farDue', 'Net due date more than a year after posting', 'Usually a data-entry or terms error; the item is shown under its own due date.'),
    ('duplicate', 'Possible duplicate postings', 'Same side, party, posting date, journal entry type and amount on more than one document.'),
    ('multiCredit', 'Several credits on the same day against one reference', 'More than one credit for the same party, posting date and assignment.'),
    ('netCredit', 'Customers with a net credit balance, suppliers with a net debit balance', 'The party balance runs the opposite way to the side.'),
    ('unappliedCredit', 'Unapplied customer credits and supplier debits', 'Open credit lines (negative amounts) that no invoice has absorbed yet.'),
    ('offset', 'Offsetting items not cleared', 'Same party, equal and opposite amounts, both still open.'),
    ('creditSameRef', 'Credits open against an item with the same reference', 'A credit and a debit of one party share an assignment and are both open.'),
    ('older365', 'Items older than 365 days', 'Posted more than a year before the key date.'),
    ('noAssignment', 'Missing assignment', 'No assignment reference on the line.'),
    ('histRate', 'USD at historical rates', 'USD is the posting-date rate, not revalued to the key date: items posted before the key date’s month.'),
    ('noDue', 'No net due date', 'No valid net due date (empty, or outside 1990–2100): shown under “No due date”, counted in the total, never guessed.'),
    ('badDate', 'Date outside a valid range', 'SAP returned a date in a year before 1990 or after 2100 (data-entry error).'),
    ('specialGl', 'Special G/L items (down payments)', 'Items carrying a special G/L indicator. Included in every total.'),
]


def quality(its, key, cur):
    ids = {c: set() for c, _, _ in CHECKS}
    party_total = defaultdict(int)
    for it in its:
        party_total[(it['side'], it['party'])] += _amt(it, cur)
    groups = defaultdict(list)
    cred_groups = defaultdict(list)
    ref_groups = defaultdict(lambda: {'cr': [], 'dr': []})
    pair_pool = defaultdict(list)
    for i, it in enumerate(its):
        a = _amt(it, cur)
        if it['docdate'] and it['docdate'] > key:
            ids['docAfterKey'].add(i)
        if it['due'] and (it['due'] - it['post']).days > 365:
            ids['farDue'].add(i)
        groups[(it['side'], it['party'], it['post'], it['type'], a)].append(i)
        if a < 0:
            ids['unappliedCredit'].add(i)
            if it['asg']:
                cred_groups[(it['side'], it['party'], it['post'], it['asg'])].append(i)
        if it['asg']:
            ref_groups[(it['side'], it['party'], it['asg'])]['cr' if a < 0 else 'dr'].append(i)
        if a != 0:
            pair_pool[(it['side'], it['party'], abs(a))].append((a, i))
        if (key - it['post']).days > 365:
            ids['older365'].add(i)
        if not it['asg']:
            ids['noAssignment'].add(i)
        if (it['post'].year, it['post'].month) < (key.year, key.month):
            ids['histRate'].add(i)
        if it['due'] is None:
            ids['noDue'].add(i)
        if it['badDue'] or it['badDoc']:
            ids['badDate'].add(i)
        if it['sgl']:
            ids['specialGl'].add(i)
    for g in groups.values():
        if len(g) > 1:
            ids['duplicate'].update(g)
    for g in cred_groups.values():
        if len(g) > 1:
            ids['multiCredit'].update(g)
    for g in ref_groups.values():
        if g['cr'] and g['dr']:
            ids['creditSameRef'].update(g['cr'] + g['dr'])
    for g in pair_pool.values():
        pos = [i for a, i in g if a > 0]
        neg = [i for a, i in g if a < 0]
        for i, j in zip(pos, neg):
            ids['offset'].update((i, j))
    for i, it in enumerate(its):
        if party_total[(it['side'], it['party'])] < 0:
            ids['netCredit'].add(i)
    out = []
    for cid, label, note in CHECKS:
        sel = sorted(ids[cid])
        out.append({'id': cid, 'label': label, 'note': note, 'n': len(sel), 'amt': _m(sum(_amt(its[i], cur) for i in sel)), 'items': sel,
                    'info': cid in ('histRate', 'specialGl')})
    return out


def _item_out(i, it, flags):
    return {'i': i, 's': it['side'], 'p': it['party'], 'pn': it['name'] or '(no name)', 'doc': it['doc'], 'fy': it['fy'], 'ln': it['line'], 't': it['type'],
            'a': it['asg'], 'g': it['sgl'], 'gl': it['gl'], 'po': _iso(it['post']), 'dd': _iso(it['docdate']), 'du': _iso(it['due']), 'dy': it['days'], 'b': it['b'],
            'usd': _m(it['usd']), 'rwf': _m(it['rwf']), 'q': flags}


def options(open_all):
    cust, supp, types, years = {}, {}, {}, set()
    for it in open_all:
        d = cust if it['side'] == 'AR' else supp
        if it['party'] not in d:
            d[it['party']] = it['name'] or '(no name)'
        types[it['type']] = DOC_TYPES.get(it['type'], 'Journal entry type ' + it['type'])
        years.add(str(it['post'].year))
    pl = lambda d: [{'id': k, 'name': v} for k, v in sorted(d.items(), key=lambda kv: (kv[1].lower(), kv[0]))]
    return {'customers': pl(cust), 'suppliers': pl(supp), 'types': [{'k': k, 'name': v} for k, v in sorted(types.items())], 'years': sorted(years, reverse=True),
            'buckets': [{'k': k, 'label': l} for k, l in rules.BUCKETS]}


def build(all_items, key, today, f, cur, read_meta=None):
    """The whole page for one key date. `all_items`: every item (cleared and open); `key`/`today`: dates."""
    first = min(it['post'] for it in all_items) if all_items else key
    open_all = rules.open_at(all_items, key)
    its = apply_filters(open_all, f)
    its.sort(key=lambda it: (it['side'], it['party'], it['due'] or key, it['doc'], it['line']))
    sides = {s: side_summary([it for it in its if it['side'] == s], cur) for s in SIDES}
    parties = {s: [_party_out(p) for p in party_table([it for it in its if it['side'] == s], cur)] for s in SIDES}
    checks = quality(its, key, cur)
    flags = defaultdict(list)
    for c in checks:
        for i in c['items']:
            flags[i].append(c['id'])
    items = [_item_out(i, it, flags.get(i, [])) for i, it in enumerate(its)]
    ar, ap = sides['AR'], sides['AP']
    total_c = ar['_total_c'] - ap['_total_c']
    ties = {                                         # the same total, four ways — they must be equal, with and without filters
        'items': {s: sum(it[cur] for it in its if it['side'] == s) for s in SIDES},
        'buckets': {s: sides[s]['_total_c'] for s in SIDES},
        'parties': {s: sum(round(p['total'] * 100) for p in parties[s]) for s in SIDES},
    }
    ties_ok = all(ties['items'][s] == ties['buckets'][s] == ties['parties'][s] for s in SIDES)
    for s in SIDES:
        sides[s].pop('_total_c')
    gl = defaultdict(lambda: [0, 0, 0])
    for it in open_all:                              # the open items per G/L account, SAP sign (for the reconciliation with the ledger)
        g = gl[(it['side'], it['gl'])]
        g[0] += it['rwf'] * rules.SIGN[it['side']]
        g[1] += it['usd'] * rules.SIGN[it['side']]
        g[2] += 1
    meta = {'keyDate': _iso(key), 'today': _iso(today), 'first': _iso(first), 'cur': cur, 'filtered': narrowed(f), 'filters': f,
            'items': len(its), 'openItems': len(open_all), 'trendUnfiltered': True, 'company': 'AIF Rwanda Ltd',
            'currencyNote': 'USD is the functional currency at the posting-date rate, not revalued to the key date; RWF is the company-code currency. '
                            'Payables are shown positive when owed; credit memos, payments and G/L credits stay in every balance, so a category can be negative.',
            'src': 'S/4HANA · YY1_AIF_OPEN_ITEMS_CDS · ledger 0L, company code 2000', **(read_meta or {})}
    return {
        'meta': meta, 'options': options(open_all),
        'hero': {'net': _m(total_c), 'netOverdue': _m(round(ar['overdue'] * 100) - round(ap['overdue'] * 100)), 'AR': ar, 'AP': ap},
        'parties': parties, 'items': items, 'byType': by_type(its, cur), 'byMonth': by_month(its, cur),
        'upcoming': {s: upcoming([it for it in its if it['side'] == s], cur) for s in SIDES},
        'trend': trend(all_items, key, first, cur), 'quality': checks, 'ties': {'ok': bool(ties_ok), **{k: {s: _m(v[s]) for s in SIDES} for k, v in ties.items()}},
        'glOpen': [{'side': k[0], 'gl': k[1], 'rwf': _m(v[0]), 'usd': _m(v[1]), 'n': v[2]} for k, v in sorted(gl.items())],
    }


def entry(all_items, key, doc, fy, cur):
    """Every line of one journal entry (cleared and open) for the drill-down's last level."""
    lines = []
    for it in all_items:
        if it['doc'] == doc and (not fy or it['fy'] == fy):
            op = rules.is_open(it, key)
            d = rules.days_overdue(it, key) if op else None
            lines.append({'side': it['side'], 'party': it['party'], 'name': it['name'] or '(no name)', 'ln': it['line'], 'fy': it['fy'], 't': it['type'], 'a': it['asg'],
                          'g': it['sgl'], 'gl': it['gl'], 'po': _iso(it['post']), 'dd': _iso(it['docdate']), 'du': _iso(it['due']), 'cl': _iso(it['clr']),
                          'cj': it['clrje'], 'open': op, 'dy': d, 'b': rules.bucket_of(d) if op else None, 'usd': _m(it['usd']), 'rwf': _m(it['rwf'])})
    return sorted(lines, key=lambda x: (x['fy'], x['ln']))
