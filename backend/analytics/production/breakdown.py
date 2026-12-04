"""Production "Break down a number": year to date -> month -> process orders -> one order (plan vs actual + SAP-style Cost details).

Every figure reuses metrics.py (the module's own windows and rules); nothing is re-derived here. Tie-outs, level to level:
  Level 1 total        == the module's headline KPIs for the same range (kpis() over the same window)
  Level 2 totals       == the Level 1 row of that month (a row carries only what the month counts: planned quantity if its basic finish date
                          is in the month, actual quantity / cost / target if its delivery date is, basic finish date if there is none)
  Level 3 cost         == the order's dataset actual cost; Cost details debit subtotal == that cost; G/L subtotals == the G/L table

Data (probed read-only against SAP; see docs/handover/SAP_REQUEST_PRODUCTION_DATA.md):
  planned / withdrawn component qty   API_PROCESS_ORDER_2_SRV A_ProcessOrderComponent_2 (WithdrawnQuantity is SAP's own 261 - 262)
  material documents 261/262/101/102/531/532   API_MATERIAL_DOCUMENT_SRV A_MaterialDocumentItem (+ header posting date); granted 24 Nov 2026
  cost lines (all G/L of the order)   YY1_AIF_JOURNAL_REV   (ReferenceDocumentType: MKPF material document, AFRU confirmation, EBWP settlement)
  NOT available to this user          planned activity quantities, plan cost, cost centre / activity type on the journal view (so activity
                                      origins stop at the G/L account).
Actual material quantity is the NET OF THE MATERIAL DOCUMENTS (261 - 262), not the component's WithdrawnQuantity: SAP's field only counts
movements made against the reservation, so it misses returns and issues posted without one (verified on live orders 1000010 and 1000122)."""
import threading
import time
from datetime import date, timedelta

from .. import sap
from ..config import CFG, redact
from ..jsutil import num, odata_date, round2
from ..periods import effective_cfg, label, last_day, month_range
from . import cost_tree, metrics, rules, targets

KG_PER_MT = rules.KG_PER_MT
_TTL_S = 60
_cache, _lock = {}, threading.Lock()


# ------------------------------------------------------------------------------------------------ helpers
def _filters(q):
    return {'scope': q.get('scope') if q.get('scope') in metrics.SCOPES else 'fg', **{k: q.get(k) for k in ('product', 'category', 'status', 'order')}}


def _month_window(ym):
    return {'from': ym + '-01', 'to': last_day(ym)}


def _row(k):
    t = k['target']
    return {'orders': k['orders'], 'producing': k['producing'], 'plan': k['plan'], 'act': k['act'], 'achievement': k['achievement'],
            'value': k['value'], 'costedQty': k['costedQty'], 'valuePerMt': k['valuePerMt'], 'noCost': k['noCost'],
            'target': t['target'] if t['orders'] else None, 'variance': t['variance'], 'variancePct': t['variancePct']}


def _ytd_window(data, q, now, cfg):
    end = metrics.window_end(data['from'], now=now, cfg=cfg)
    year = str(q.get('year') or (end[:4] if end else metrics.kigali_today(now)[:4]))
    return year, metrics.resolve_window(data['from'], f'{year}-01-01', f'{year}-12-31', now, cfg, 'ytd')


# ------------------------------------------------------------------------------------------------ Level 1
def ytd(data, q, now=None, cfg=None):
    cfg = cfg if cfg is not None else effective_cfg({})
    f = _filters(q)
    allo = data['orders']
    base = [o for o in allo if metrics.base_filter(o, f)]
    year, win = _ytd_window(data, q, now, cfg)
    rep, sel = win['rep'], win['sel']
    out = {'year': year, 'filters': f, 'window': {'sel': sel, 'rep': rep, 'windowEnd': win['windowEnd']}, 'months': [], 'total': None,
           'openMonths': [], 'checks': None, 'byChannel': {}, 'targetCost': data.get('targetCost'),
           'dateRule': 'Planned by basic finish date; actual by actual delivery date (basic finish date if none).'}
    if not rep:
        return out
    yw = {'from': rep['from'], 'to': rep['to']}
    months = metrics.month_keys(yw['from'], yw['to'])
    rows = [{'ym': ym, 'label': label(ym), **_row(metrics.kpis(base, _month_window(ym)))} for ym in months]
    out['months'], out['total'] = rows, _row(metrics.kpis(base, yw))
    if sel['to'] > rep['to']:                       # open months inside the selected year: listed and flagged, never in the totals
        start = (date.fromisoformat(rep['to']) + timedelta(days=1)).isoformat()
        for ym in month_range(start[:7], sel['to'][:7]):
            out['openMonths'].append({'ym': ym, 'label': label(ym), 'open': True, **_row(metrics.kpis(base, _month_window(ym)))})
    for ch in rules.CHANNELS:                       # the card's B2B / B2C rows: last reported month and year to date
        bc = [o for o in allo if metrics.base_filter(o, {**f, 'scope': ch})]
        out['byChannel'][ch] = {'month': _row(metrics.kpis(bc, _month_window(months[-1]))), 'ytd': _row(metrics.kpis(bc, yw))}
    mw = [_month_window(ym) for ym in months]
    straddle = [o['o'] for o in base if sum(1 for w in mw if metrics.in_window(o, (w['from'], w['to']))) > 1]
    sums = {k: sum(r[k] or 0 for r in rows) for k in ('plan', 'act', 'value', 'costedQty')}
    out['checks'] = {'additive': {k: {'months': round2(v), 'total': round2(out['total'][k] or 0), 'ok': abs(v - (out['total'][k] or 0)) < 0.5} for k, v in sums.items()},
                     'orders': {'distinct': out['total']['orders'], 'sumOfMonths': sum(r['orders'] for r in rows), 'straddling': len(straddle)}}
    out['checks']['ok'] = all(c['ok'] for c in out['checks']['additive'].values())
    return out


# ------------------------------------------------------------------------------------------------ Level 2
def month(data, ym, q, now=None, cfg=None):
    cfg = cfg if cfg is not None else effective_cfg({})
    f = _filters(q)
    base = [o for o in data['orders'] if metrics.base_filter(o, f)]
    mw = _month_window(ym)
    win = metrics.resolve_window(data['from'], mw['from'], mw['to'], now, cfg, 'ym')
    closed = bool(win['rep']) and win['rep']['to'] >= mw['to']
    w = (mw['from'], mw['to'])
    rows = []
    for o in base:
        pl, de = metrics._planned(o, w), metrics._delivered(o, w)
        if not (pl or de):
            continue
        plan, act = (o['pq'] if pl else 0), (o['aq'] if de else 0)
        cost = o['ac'] if (de and o['ac']) else None
        tgt = o['tc'] if (de and o['ac'] and o['tc']) else None
        rows.append({'o': o['o'], 'm': o['m'], 'd': o['d'], 'ch': o['ch'], 'c': o['c'], 'st': o['st'], 'closedEmpty': o['closedEmpty'],
                     'plan': plan, 'act': act, 'achievement': (act / plan * 100) if plan else None, 'value': cost, 'target': tgt,
                     'variance': (cost - tgt) if (cost is not None and tgt is not None) else None,
                     'countedBy': 'both' if (pl and de) else 'plan' if pl else 'delivery', 'planDate': o['bf'],
                     'deliveryDate': o['qd'] if o['aq'] > 0 else None, 'noCost': bool(de and not o['ac']),
                     'ss': o['ss'], 'pq': o['pq'], 'aq': o['aq'], 'flags': rules.order_flags(o) if closed else []})
    rows.sort(key=lambda r: (r['deliveryDate'] or r['planDate'], r['o']), reverse=True)
    k = metrics.kpis(base, mw)
    both = [r for r in rows if r['target'] is not None]
    totals = {'orders': len(rows), 'plan': sum(r['plan'] for r in rows), 'act': sum(r['act'] for r in rows), 'value': sum(r['value'] or 0 for r in rows),
              'target': sum(r['target'] for r in both) if both else None}
    totals['variance'] = (sum(r['value'] for r in both) - totals['target']) if both else None
    totals['achievement'] = totals['act'] / totals['plan'] * 100 if totals['plan'] else None
    cq = sum(r['act'] for r in rows if r['value'])
    totals['valuePerMt'] = totals['value'] / (cq / KG_PER_MT) if cq else None
    checks = {'plan': abs(totals['plan'] - k['plan']) < 0.5, 'act': abs(totals['act'] - k['act']) < 0.5, 'value': abs(totals['value'] - k['value']) < 0.5,
              'orders': totals['orders'] == k['orders']}
    checks['ok'] = all(checks.values())
    return {'ym': ym, 'label': label(ym), 'open': not closed, 'filters': f, 'rows': rows, 'totals': totals, 'month': _row(k), 'checks': checks,
            'targetCost': data.get('targetCost'),
            'dateRule': 'An order is in this month if its basic finish date is in the month (planned quantity) or its actual delivery date is in the '
                        'month (actual quantity, cost and target); with no delivery date the basic finish date is used.'}


# ------------------------------------------------------------------------------------------------ Level 3 (pure assembly)
# Material documents (API_MATERIAL_DOCUMENT_SRV A_MaterialDocumentItem, one read per order). A cancelled original (GoodsMovementIsCancelled) and its
# reversal document (262 / 102 / 532, ReversedMaterialDocument set) are BOTH in the data and are equal and opposite, so the SIGNED sum
# (261 - 262, 101 - 102, 531 - 532) nets them exactly once; the flags are only used to label the lines.
SIGN = {'261': 1, '262': -1, '101': 1, '102': -1, '531': 1, '532': -1}
KIND = {'261': 'consumption', '262': 'consumption', '101': 'output', '102': 'output', '531': 'byproduct', '532': 'byproduct'}
MATDOC_SELECT = ('ManufacturingOrder,Material,GoodsMovementType,QuantityInBaseUnit,GoodsMovementIsCancelled,ReversedMaterialDocument,MaterialDocument,'
                 'MaterialDocumentItem,MaterialDocumentYear,Batch,MaterialBaseUnit,GLAccount,to_MaterialDocumentHeader/PostingDate')


def _pct(v, base):
    return (v / base * 100) if base else None


def movements(rows):
    """Material document item rows -> the production movements (261/262 consumption, 101/102 output, 531/532 by-products) with a signed quantity."""
    out = []
    for r in rows:
        t = str(r.get('GoodsMovementType') or '')
        if t not in SIGN:
            continue                                 # 321 / 350 / 553 … are transfer and stock postings, not production flows
        q = num(r.get('QuantityInBaseUnit'))
        out.append({'doc': r.get('MaterialDocument'), 'item': r.get('MaterialDocumentItem'), 'year': r.get('MaterialDocumentYear'), 'type': t, 'kind': KIND[t],
                    'material': r.get('Material') or '', 'unit': r.get('MaterialBaseUnit') or '', 'qty': q, 'signed': SIGN[t] * q, 'gl': r.get('GLAccount') or '',
                    'date': odata_date((r.get('to_MaterialDocumentHeader') or {}).get('PostingDate')), 'batch': r.get('Batch') or '',
                    'reversed': bool(r.get('GoodsMovementIsCancelled')), 'reversal': bool(r.get('ReversedMaterialDocument'))})
    out.sort(key=lambda m: (m['date'] or '', m['doc'] or '', int(m['item'] or 0)))
    return out


def _net(mov, kind, material=None):
    return sum(m['signed'] for m in mov if m['kind'] == kind and (material is None or m['material'] == material))


def _planned_by_material(comps):
    """Component lines -> per material {planned, withdrawn (SAP's reservation-based field), unit}. A material can sit on several reservation lines."""
    cons, by = {}, {}
    for c in comps:
        mat, gm = c.get('Material') or '', str(c.get('GoodsMovementType') or '')
        tgt = cons if gm == '261' else by if gm == '531' else None
        if tgt is None:
            continue
        e = tgt.setdefault(mat, {'planned': 0.0, 'withdrawn': 0.0, 'unit': c.get('BaseUnit') or ''})
        e['planned'] += num(c.get('RequiredQuantity'))
        e['withdrawn'] += num(c.get('WithdrawnQuantity'))
    return cons, by


def _split_journal(journal):
    lines = []
    for j in journal:
        lines.append({'gl': str(j.get('GLAccount') or ''), 'ref': str(j.get('ReferenceDocumentType') or ''), 'product': j.get('Product') or '', 'unit': j.get('BaseUnit') or '',
                      'plant': j.get('Plant') or '', 'amt': num(j.get('AmountInGlobalCurrency')), 'loc': num(j.get('AmountInCompanyCodeCurrency')),
                      'ccy': j.get('CompanyCodeCurrency') or '', 'qty': num(j.get('Quantity')), 'doc': j.get('AccountingDocument'), 'item': j.get('LedgerGLLineItem'),
                      'date': odata_date(j.get('PostingDate')), 'dc': j.get('DebitCreditCode')})
    return lines


def _mov_docs(mov, kinds, material):
    return [{'label': f"Material document {m['type']}", 'doc': m['doc'], 'item': m['item'], 'date': m['date'], 'qty': m['signed'], 'amount': None,
             'reversed': m['reversed'] or m['reversal'], 'cancelled': m['reversed'], 'reversal': m['reversal']} for m in mov if m['kind'] in kinds and m['material'] == material]


def _origin_net(mov, kind, material, gl, material_gls):
    """Quantity of a material on one G/L account: the net of its material documents. With a single G/L account the whole net belongs to it;
    with several, the document's own G/L account decides (documents without one are left out rather than guessed)."""
    rows = [m for m in mov if m['kind'] == kind and m['material'] == material]
    if len(material_gls.get(material, {gl})) <= 1:
        return sum(m['signed'] for m in rows)
    return sum(m['signed'] for m in rows if m['gl'] == gl)


def _other_movements(rows):
    """Material-document lines on the order that are NOT production flows (321 / 350 / 553 / 551 …): listed in the payload so no movement type is hidden."""
    seen = {}
    for r in rows:
        t = str(r.get('GoodsMovementType') or '')
        if t in SIGN:
            continue
        e = seen.setdefault(t, {'type': t, 'lines': 0, 'materials': set()})
        e['lines'] += 1
        e['materials'].add(r.get('Material') or '')
    return [{'type': e['type'], 'lines': e['lines'], 'materials': sorted(m for m in e['materials'] if m)} for e in sorted(seen.values(), key=lambda x: x['type'])]


def _rate(usd, loc):
    """RWF per USD of a node (None when there is no USD amount to derive it from)."""
    return (loc / usd) if usd else None


def build_cost_details(o, comps, lines, mt, names, factor, mov=None):
    """The tree of SAP's Cost Details (cost_tree.py): G/L account -> origin -> documents, then the "Other postings" SAP's report does not list.
    Variance = actual - target (positive = above target); an account's variance is the SUM of its rows' variances and the grand total the sum of the
    accounts' (as SAP prints it). `mov` = the order's production movements (None when the material documents could not be read: quantities then fall
    back to SAP's withdrawn quantity for materials and to the journal quantity elsewhere). Amounts carry both currencies (USD = the dashboard's,
    `…Local` = the company-code currency SAP's screen is in; targets are converted at each origin's own actual rate)."""
    cons_plan, _by_plan = _planned_by_material(comps)
    material_gls = {}
    cost_gl = {}
    for ln in lines:
        if rules.is_cost_account(ln['gl']) and ln['product']:
            material_gls.setdefault(ln['product'], set()).add(ln['gl'])
            cost_gl.setdefault(ln['product'], {})
            cost_gl[ln['product']][ln['gl']] = cost_gl[ln['product']].get(ln['gl'], 0.0) + ln['amt']
    plant0 = o.get('pl') or ''

    def origin_key(ln):
        if ln['ref'] == 'MKPF' and ln['product']:
            return ('mat', ln['product'])
        if ln['ref'] == 'AFRU':
            return ('conf', ln['doc'], ln['item'])
        if ln['ref'] in cost_tree.SETTLEMENT_REFS and not ln['product']:
            return ('settle', ln['ref'])
        if ln['product']:
            return ('mat', ln['product'])
        return ('ref', ln['ref'])

    def build_account(gl, al, with_targets, credit_target=None):
        receipt = cost_tree.is_receipt_account(gl)
        origins = []
        for key in dict.fromkeys(origin_key(ln) for ln in al):
            ol = [ln for ln in al if origin_key(ln) == key]
            usd, loc = round2(sum(x['amt'] for x in ol)), round2(sum(x['loc'] for x in ol))
            qty = sum(x['qty'] for x in ol)
            kind, rate = key[0], _rate(usd, loc)
            unit = next((x['unit'] for x in ol if x['unit']), '')
            plant = next((x['plant'] for x in ol if x['plant']), '') or plant0
            journal_docs = [{'label': 'Journal entry', 'doc': x['doc'], 'item': x['item'], 'date': x['date'], 'qty': x['qty'], 'amount': round2(x['amt']), 'amountLocal': round2(x['loc']),
                             'reversed': False} for x in sorted(ol, key=lambda r: (r['date'] or '', r['doc'] or '', r['item'] or ''))]
            node = {'key': f'{gl}|{"|".join(str(k) for k in key)}', 'label': '', 'description': None, 'unit': unit, 'planQty': None, 'targetQty': None, 'actualQty': qty,
                    'planCost': None, 'targetCost': None, 'actualCost': usd, 'actualCostLocal': loc, 'targetCostLocal': None, 'qtyVariance': None, 'costVariance': None,
                    'costVarianceLocal': None, 'basis': None, 'qtySource': 'journal', 'docs': journal_docs, 'rework': False}
            if kind == 'mat':
                product = key[1]
                node['label'], node['description'] = cost_tree.origin_code(plant, product), names.get(product) or product
                node['product'] = product
                if receipt:
                    is_out = product == o['m']
                    mkind = 'output' if is_out else 'byproduct'
                    if mov is not None:
                        net, node['qtySource'] = _net(mov, mkind, product), 'material documents'
                        node['actualQty'] = -net                                     # a credit: SAP prints the received quantity negative
                        node['docs'] = _mov_docs(mov, (mkind,), product) + journal_docs
                    if is_out:
                        node['planQty'] = node['targetQty'] = -(o['pq'] or 0.0)
                        node['basis'] = 'receipt'
                        if credit_target is not None:                              # as SAP: the output is credited at the TARGET cost of what the order consumed,
                            node['targetCost'], node['targetCostLocal'] = credit_target     # so the targets of the whole order add up to 0
                    else:
                        node['planQty'] = node['targetQty'] = 0.0                  # SAP's report plans no by-product quantity or cost (the reservation's is in the Consumption view)
                        node['basis'] = 'byproduct'
                        node['targetCost'] = 0.0
                else:
                    p = cons_plan.get(product)
                    rework = with_targets and product[:1] == '1'                                    # a finished / semi-finished good issued to the order (rework), not a raw or packaging material
                    node['rework'] = rework
                    if mov is not None:
                        node['actualQty'], node['qtySource'] = _origin_net(mov, 'consumption', product, gl, material_gls), 'material documents'
                        node['docs'] = _mov_docs(mov, ('consumption',), product) + journal_docs
                    elif p and len(material_gls.get(product, ())) <= 1:
                        node['actualQty'], node['qtySource'] = p['withdrawn'], 'component withdrawn quantity'
                    node['planQty'] = p['planned'] if p else None
                    if with_targets:
                        t = mt.get(product)
                        if t and (len(material_gls.get(product, ())) <= 1 or gl == max(cost_gl[product], key=lambda g: abs(cost_gl[product][g]))):
                            node['targetQty'], node['targetCost'], node['basis'] = t['tq'], (round2(t['tc']) if t['tc'] is not None else None), 'calculated'
                        elif p is None:
                            node['basis'] = 'rework' if rework else 'unplanned'        # cost posted for a component that is not on the reservation list
                            node['targetQty'], node['targetCost'] = 0.0, 0.0
                            node['planQty'] = 0.0
            elif kind == 'conf':
                node['label'] = f"Confirmation {key[1]} / {key[2]}"
                node['description'] = 'cost centre / activity type are not exposed by the SAP APIs available to this user'
                if with_targets:
                    node['planQty'] = node['targetQty'] = o['pq'] or None
                    node['targetCost'], node['basis'] = usd, 'noBasis'                  # SAP exposes no planned activity quantity: target = actual
            elif kind == 'settle':
                node['label'] = f"Settlement ({key[1]})"
                node['description'] = 'order settlement posting (no material, no quantity)'
                node['actualQty'] = None
                if with_targets:
                    node['targetCost'], node['costVariance'], node['basis'] = 0.0, 0.0, 'settlement'   # SAP prints the settled difference as variance ~0
            else:
                node['label'] = key[1] or '(no reference)'
            if node['targetCost'] is not None:
                if node['targetCostLocal'] is None and rate is not None:
                    node['targetCostLocal'] = round2(node['targetCost'] * rate)
                elif node['targetCostLocal'] is None and node['targetCost'] == 0:
                    node['targetCostLocal'] = 0.0
                forced = node['costVariance'] is not None                                  # the settlement row carries no variance (SAP prints ~0)
                if not forced:
                    node['costVariance'] = round2(usd - node['targetCost'])
                if node['targetCostLocal'] is not None:
                    node['costVarianceLocal'] = 0.0 if forced else round2(loc - node['targetCostLocal'])
            if node['targetQty'] is not None and node['actualQty'] is not None:
                node['qtyVariance'] = node['actualQty'] - node['targetQty']
            origins.append(node)
        origins.sort(key=lambda x: (x['key'].split('|')[1] == 'mat', x['label']))      # SAP's order: the settlement row (blank origin) first, then by origin code
        has_t = any(x['targetCost'] is not None for x in origins)
        sub = {'actualCost': round2(sum(x['actualCost'] for x in origins)), 'actualCostLocal': round2(sum(x['actualCostLocal'] for x in origins)),
               'targetCost': round2(sum(x['targetCost'] or 0 for x in origins)) if has_t else None,
               'targetCostLocal': round2(sum(x['targetCostLocal'] or 0 for x in origins)) if has_t else None,
               'costVariance': round2(sum(x['costVariance'] or 0 for x in origins)) if has_t else None,
               'costVarianceLocal': round2(sum(x['costVarianceLocal'] or 0 for x in origins)) if has_t else None}
        return {'gl': gl, 'label': cost_tree.account_label(gl), 'name': cost_tree.ACCOUNT_NAMES.get(gl), 'unmapped': gl not in cost_tree.ACCOUNT_NAMES,
                'credit': receipt, 'origins': origins, 'subtotal': sub}

    in_report = [ln for ln in lines if cost_tree.in_sap_report(ln['gl'])]
    apart = [ln for ln in lines if not cost_tree.in_sap_report(ln['gl'])]
    gls = sorted({ln['gl'] for ln in in_report})
    built = {gl: build_account(gl, [ln for ln in in_report if ln['gl'] == gl], True) for gl in gls if not cost_tree.is_receipt_account(gl)}
    # SAP credits the output at the target cost of the order's debits (cost accounts): Σ targets = 0 and the settlement posts the rest (see PRODUCTION_RECONCILIATION.md)
    dnodes = [x for a in built.values() for x in a['origins']]
    calc = any(x['basis'] == 'calculated' for x in dnodes)
    credit = (-round2(sum(x['targetCost'] or 0 for x in dnodes)), -round2(sum(x['targetCostLocal'] or 0 for x in dnodes))) if calc else None
    for gl in gls:
        if cost_tree.is_receipt_account(gl):
            built[gl] = build_account(gl, [ln for ln in in_report if ln['gl'] == gl], True, credit)
    accounts = [built[gl] for gl in gls]
    other_accounts = [build_account(gl, [ln for ln in apart if ln['gl'] == gl], False) for gl in sorted({ln['gl'] for ln in apart})]

    def total(accs):
        has_t = any(a['subtotal']['targetCost'] is not None for a in accs)
        return {'actualCost': round2(sum(a['subtotal']['actualCost'] for a in accs)), 'actualCostLocal': round2(sum(a['subtotal']['actualCostLocal'] for a in accs)),
                'targetCost': round2(sum(a['subtotal']['targetCost'] or 0 for a in accs)) if has_t else None,
                'targetCostLocal': round2(sum(a['subtotal']['targetCostLocal'] or 0 for a in accs)) if has_t else None,
                'costVariance': round2(sum(a['subtotal']['costVariance'] or 0 for a in accs)) if has_t else None,
                'costVarianceLocal': round2(sum(a['subtotal']['costVarianceLocal'] or 0 for a in accs)) if has_t else None}

    cost_accs = [a for a in accounts if not a['credit']]
    debit = round2(sum(a['subtotal']['actualCost'] for a in cost_accs))
    tdebit = [a['subtotal']['targetCost'] for a in cost_accs if a['subtotal']['targetCost'] is not None]
    gr = round2(sum(a['subtotal']['actualCost'] for a in accounts if a['credit']))
    tot, oth = total(accounts), total(other_accounts)
    return {'accounts': accounts, 'total': tot, 'other': {'accounts': other_accounts, **oth, 'note': 'Postings to this order on accounts SAP\'s Cost Details report does not list (settlement offsets, inventory clearing). Shown so no posting is dropped.'},
            'debitSubtotal': debit, 'debitTarget': round2(sum(tdebit)) if tdebit else None, 'debitVariance': round2(debit - sum(tdebit)) if tdebit else None,
            'debitSubtotalLocal': round2(sum(a['subtotal']['actualCostLocal'] for a in cost_accs)),
            'goodsReceipt': gr, 'variancePostings': oth['actualCost'], 'grandTotal': round2(debit + gr), 'orderBalance': round2(debit + gr + oth['actualCost']),
            'orderBalanceLocal': round2(tot['actualCostLocal'] + oth['actualCostLocal']),
            'currency': next((ln['ccy'] for ln in lines if ln['ccy']), None), 'factor': factor}


def assemble_order(o, comps, journal, matdocs, names=None, avail=None, target_info=None):
    """o: dataset order row. comps: A_ProcessOrderComponent_2 rows. journal: ALL journal lines of the order (ledger/company filtered).
    matdocs: A_MaterialDocumentItem rows of the order (with to_MaterialDocumentHeader/PostingDate). -> the Level 3 payload."""
    names = names or {}
    avail = {'components': True, 'matdocs': True, 'journal': True, **(avail or {})}
    lines = _split_journal(journal)
    cost_lines = [ln for ln in lines if rules.is_cost_account(ln['gl'])]
    all_amt = round2(sum(ln['amt'] for ln in lines))
    cost_by_mat, act_by_gl = {}, {}
    for ln in cost_lines:
        ln['group'] = rules.cost_group(ln['gl'])
        if ln['group'] == 'materials':
            e = cost_by_mat.setdefault(ln['product'], [0.0, 0.0])
            e[0] += ln['amt']
            e[1] += ln['qty']
        else:
            e = act_by_gl.setdefault(ln['gl'], {'cost': 0.0, 'qty': 0.0, 'unit': ln['unit'], 'group': ln['group']})
            e['cost'] += ln['amt']
            e['qty'] += ln['qty']
    mov = movements(matdocs) if avail['matdocs'] else None
    comps261 = [{'m': c.get('Material') or '', 'u': c.get('BaseUnit') or '', 'rq': num(c.get('RequiredQuantity')), 'wd': num(c.get('WithdrawnQuantity')),
                 'fx': bool(c.get('QuantityIsFixed'))} for c in comps if str(c.get('GoodsMovementType') or '') == '261']
    factor = (o['aq'] / o['pq']) if (o['aq'] > 0 and o['pq'] > 0) else None
    calculated = bool(target_info and target_info.get('source') == 'calculated')
    mt = targets.material_targets(comps261, cost_by_mat, factor) if (factor and avail['components'] and calculated) else {}
    plan_c, plan_b = _planned_by_material(comps)
    # ---- consumption: planned (reservation lines, summed per material) vs actual (261 - 262 from the material documents) vs journal
    cons = []
    for mat in dict.fromkeys(list(plan_c) + [m['material'] for m in (mov or []) if m['kind'] == 'consumption'] + list(cost_by_mat)):
        p = plan_c.get(mat)
        j = cost_by_mat.get(mat)
        if mov is not None:
            actual, src = _net(mov, 'consumption', mat), 'material documents'
        elif p:
            actual, src = p['withdrawn'], 'component withdrawn quantity'
        else:
            actual, src = (j[1] if j else 0.0), 'journal'
        planned = p['planned'] if p else None
        t = mt.get(mat)
        unit = (p or {}).get('unit') or next((m['unit'] for m in (mov or []) if m['material'] == mat and m['unit']), None)
        flag = None if (j or not actual) else 'no cost posted'
        if p is None:
            flag = 'unplanned'
        elif not actual and not j:
            flag = 'not issued'
        cons.append({'material': mat or '(unspecified)', 'description': names.get(mat) or mat or '(unspecified)', 'unit': unit, 'planned': planned, 'actual': actual,
                     'variance': (actual - planned) if planned is not None else None, 'variancePct': _pct(actual - planned, planned) if planned else None,
                     'withdrawn': p['withdrawn'] if p else None, 'qtySource': src, 'journalQty': round2(j[1]) if j else None,
                     'cost': round2(j[0]) if j else None, 'targetQty': t['tq'] if t else None, 'targetCost': round2(t['tc']) if (t and t['tc'] is not None) else None,
                     'flag': flag, 'docs': _mov_docs(mov, ('consumption',), mat) if mov is not None else []})
    cons = [c for c in cons if c['actual'] or c['planned'] or c['cost']]
    cons.sort(key=lambda r: -(r['cost'] or 0))
    byprod = []
    for mat in dict.fromkeys(list(plan_b) + [m['material'] for m in (mov or []) if m['kind'] == 'byproduct']):
        p = plan_b.get(mat)
        actual = _net(mov, 'byproduct', mat) if mov is not None else (p['withdrawn'] if p else 0.0)
        planned = p['planned'] if p else None
        byprod.append({'material': mat, 'description': names.get(mat) or mat, 'unit': (p or {}).get('unit') or next((m['unit'] for m in (mov or []) if m['material'] == mat), ''),
                       'planned': planned, 'actual': actual, 'variance': (actual - planned) if planned is not None else None,
                       'variancePct': _pct(actual - planned, planned) if planned else None})
    acts = [{'gl': gl, 'group': v['group'], 'cost': round2(v['cost']), 'qty': round2(v['qty']), 'unit': v['unit']} for gl, v in sorted(act_by_gl.items())]
    gl_all = {}
    for ln in cost_lines:
        gl_all[ln['gl']] = gl_all.get(ln['gl'], 0.0) + ln['amt']
    gl_table = [{'gl': gl, 'amount': round2(v)} for gl, v in sorted(gl_all.items())]
    mat_total = round2(sum(r['cost'] or 0 for r in cons))
    act_total = round2(sum(a['cost'] for a in acts if a['group'] != 'materials'))
    # ---- output: planned vs received = 101 - 102 (signed, so a reversed receipt and its 102 net to zero once)
    docs = [{'doc': m['doc'], 'item': m['item'], 'year': m['year'], 'type': m['type'], 'date': m['date'], 'qty': m['qty'], 'signed': m['signed'], 'batch': m['batch'],
             'reversed': m['reversed'] or m['reversal'], 'cancelled': m['reversed'], 'reversal': m['reversal'], 'material': m['material']} for m in (mov or []) if m['kind'] == 'output']
    from_docs = mov is not None
    received = _net(mov, 'output') if from_docs else o['aq']
    live = [d for d in docs if d['type'] == '101' and not d['reversed']]
    out = {'planned': o['pq'], 'received': received, 'variance': received - o['pq'], 'variancePct': _pct(received - o['pq'], o['pq']),
           'source': 'material documents 101 − 102' if from_docs else 'order item (delivered quantity)', 'firstReceipt': live[0]['date'] if live else None,
           'lastReceipt': live[-1]['date'] if live else None, 'itemQty': o['aq'], 'tiesToItem': abs(received - o['aq']) < 0.5, 'documents': docs}
    total = round2(mat_total + act_total)
    cd = build_cost_details(o, comps, lines, mt, names, factor, mov) if avail['journal'] else None
    ac = o['ac'] or 0
    consumption_docs = [{'doc': m['doc'], 'item': m['item'], 'type': m['type'], 'date': m['date'], 'material': m['material'], 'description': names.get(m['material']) or m['material'],
                         'unit': m['unit'], 'qty': m['qty'], 'signed': m['signed'], 'reversed': m['reversed'] or m['reversal'], 'cancelled': m['reversed'], 'reversal': m['reversal']} for m in (mov or []) if m['kind'] == 'consumption']
    return {
        'order': {k: o[k] for k in ('o', 'm', 'd', 'c', 'ch', 'pl', 'ty', 'pv', 'st', 'ss', 'bs', 'bf', 'as', 'af', 'qd', 'pq', 'aq', 'ac', 'tc', 'closedEmpty', 'inPlan')},
        'output': out, 'byProducts': byprod, 'consumption': cons, 'consumptionDocuments': consumption_docs, 'activities': acts, 'glTable': gl_table, 'costDetails': cd, 'otherMovements': _other_movements(matdocs) if avail['matdocs'] else [],
        'totals': {'materials': mat_total, 'activities': act_total, 'cost': total, 'datasetCost': o['ac'],
                   'costPerMt': (total / (received / KG_PER_MT)) if (total and received) else None},
        'checks': {'costTies': (abs(total - ac) < 0.01) if avail['journal'] else None, 'costDiff': round2(total - ac) if avail['journal'] else None,
                   'outputTies': out['tiesToItem'],
                   'debitTies': (abs(cd['debitSubtotal'] - ac) < 0.01) if cd else None,
                   'glTies': (abs(sum(g['amount'] for g in gl_table) - (cd['debitSubtotal'] if cd else 0)) < 0.01) if cd else None,
                   # no orphan lines: the tree plus the "Other postings" block is every journal line of the order
                   'noOrphans': (abs(cd['orderBalance'] - all_amt) < 0.01) if cd else None,
                   # the document net of a material equals the quantity on its journal lines (both are postings): reported, not forced
                   'qtyTiesJournal': (all(abs(c['actual'] - c['journalQty']) < 0.01 for c in cons if c['journalQty'] is not None) if mov is not None else None)},
        'availability': {'components': avail['components'], 'journal': avail['journal'], 'materialDocuments': avail['matdocs'], 'planCost': False, 'activityOrigins': False,
                         'goodsIssueNote': None if avail['matdocs'] else 'The material documents could not be read, so actual quantities fall back to SAP\'s withdrawn quantity from the order components.',
                         'activityNote': 'The journal view has no cost centre or activity type, so activities stop at the G/L account and posting type.'},
        'targetCost': target_info,
    }


# ------------------------------------------------------------------------------------------------ Level 3 (SAP reads, per order, GET only)
def _read(fn):
    try:
        return fn(), True, None
    except Exception as e:                      # a missing source degrades the view; it never invents numbers
        return [], False, redact(str(e))


def order_detail(data, order_id):
    o = next((x for x in data['orders'] if x['o'] == order_id), None)
    if o is None:
        return None
    now = time.time()
    with _lock:
        hit = _cache.get(order_id)
        if hit and now - hit[0] < _TTL_S:
            return hit[1]
    comps, ok_c, err_c = _read(lambda: sap.get_by_keys('processOrder', 'A_ProcessOrderComponent_2', 'ManufacturingOrder', [order_id], chunk=1))
    jrn, ok_j, err_j = _read(lambda: sap.get_by_keys('journal', 'YY1_AIF_JOURNAL_REV', 'OrderID', [order_id], params={
        '$filter': f"Ledger eq '{CFG['LEDGER']}' and CompanyCode eq '{CFG['COMPANY_CODE']}'"}))
    mdoc, ok_m, err_m = _read(lambda: sap.get_by_keys('matdoc', 'A_MaterialDocumentItem', 'ManufacturingOrder', [order_id], chunk=1,
                                                      params={'$select': MATDOC_SELECT, '$expand': 'to_MaterialDocumentHeader'}))
    mats = list(dict.fromkeys([c.get('Material') for c in comps if c.get('Material')] + [j.get('Product') for j in jrn if j.get('Product')]
                              + [m.get('Material') for m in mdoc if m.get('Material')]))
    desc = _read(lambda: sap.get_by_keys('product', 'A_ProductDescription', 'Product', mats, params={'$filter': "Language eq 'EN'", '$select': 'Product,ProductDescription'}))[0] if mats else []
    names = {r['Product']: (r.get('ProductDescription') or '').strip() for r in desc}
    out = assemble_order(o, comps, jrn, mdoc, names, {'components': ok_c, 'journal': ok_j, 'matdocs': ok_m}, data.get('targetCost'))
    out['errors'] = {k: v for k, v in (('components', err_c), ('journal', err_j), ('materialDocuments', err_m)) if v}
    end = metrics.window_end(CFG['PERIOD_FROM'], cfg=effective_cfg(CFG))
    out['reported'] = bool(end) and (o['bf'] <= end or (o['aq'] > 0 and o['qd'] <= end))
    out['flags'] = rules.order_flags(o) if out['reported'] else []
    with _lock:
        _cache[order_id] = (now, out)
    return out
