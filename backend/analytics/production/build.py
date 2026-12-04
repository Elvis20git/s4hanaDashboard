"""Production dataset: every process order from the migration date to today, from the SAP API only (read-only GETs through sap.py).

  order header   API_PROCESS_ORDER_2_SRV  A_ProcessOrder_2        material, plant, type, order qty, basic start/finish, version
  order item     API_PROCESS_ORDER_2_SRV  A_ProcessOrderItem_2    delivered qty, actual delivery date
  status         API_PROCESS_ORDER_2_SRV  A_ProcessOrderStatus_2  system status codes (TECO, REL, DLV, CNF …)
  actual start   API_PROC_ORDER_CONFIRMATION_2_SRV ProcOrdConf2   earliest non-reversed confirmation start
  actual cost    YY1_AIF_JOURNAL_REV (by OrderID)                 cost accounts, USD (rules.COST_GL_PREFIXES, filtered in the SAP request)
  description    API_PRODUCT_SRV A_ProductDescription

All orders are loaded (open ones and future finish dates too). Which MONTHS are reported is decided later, by periods.py (closed only)."""
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from .. import sap
from ..config import CFG
from ..jsutil import num, odata_date, round2
from ..periods import kigali_today
from . import rules, targets

_CONF_FIELDS = 'OrderID,ConfirmedExecutionStartDate,PostingDate,IsReversed,IsReversal'
_COMP_FIELDS = 'ManufacturingOrder,Material,GoodsMovementType,BaseUnit,RequiredQuantity,WithdrawnQuantity,QuantityIsFixed'


def _iso_now():
    n = datetime.now(timezone.utc)
    return n.strftime('%Y-%m-%dT%H:%M:%S.') + f'{n.microsecond // 1000:03d}Z'


def _extract(chunk, mode, workers, log, progress):
    """Reads. Headers first (they define the order keys), then the five dependent reads concurrently or one by one."""
    progress('phase', 'production', 'running')
    hdr = sap.get_all('processOrder', 'A_ProcessOrder_2', {}, page=1000)
    keys = [h['ManufacturingOrder'] for h in hdr]
    log(f'production: {len(hdr)} process orders')

    def items():
        return sap.get_all('processOrder', 'A_ProcessOrderItem_2', {}, page=1000)

    def statuses():
        return sap.get_by_keys('processOrder', 'A_ProcessOrderStatus_2', 'ManufacturingOrder', keys, chunk=40)

    def confirmations():
        return sap.get_by_keys('procConfirmation', 'ProcOrdConf2', 'OrderID', keys, chunk=40, params={'$select': _CONF_FIELDS})

    def journal():
        return sap.get_by_keys('journal', 'YY1_AIF_JOURNAL_REV', 'OrderID', keys, chunk=chunk,
                               params={'$filter': f"Ledger eq '{CFG['LEDGER']}' and CompanyCode eq '{CFG['COMPANY_CODE']}' and {rules.cost_gl_odata_filter()}"})

    def descriptions():
        mats = list(dict.fromkeys(h['Material'] for h in hdr if h.get('Material')))
        try:
            return sap.get_by_keys('product', 'A_ProductDescription', 'Product', mats, chunk=chunk,
                                   params={'$filter': "Language eq 'EN'", '$select': 'Product,ProductDescription'})
        except Exception:            # names are display only, never a source of figures
            return []

    def components():
        # planned / withdrawn component quantities of every order: the basis of the calculated target cost (targets.py)
        try:
            return sap.get_all('processOrder', 'A_ProcessOrderComponent_2', {'$select': _COMP_FIELDS}, page=1000)
        except Exception as e:            # without it target cost is simply not calculated (the UI says so)
            log(f'production: components not read, target cost not calculated ({e})')
            return []

    def receipts():
        # goods receipts of the finished product (movement 101, with the cancelled flag): the batches each order delivered. The same view Sales reads.
        try:
            return sap.get_all('orderBatch', 'YY1_AIF_ORDER_BATCH', {}, page=5000)
        except Exception as e:            # without it the register simply shows no batches
            log(f'production: delivered batches not read ({e})')
            return []

    tasks = [items, statuses, confirmations, journal, descriptions, components, receipts]
    if mode == 'sequential':
        res = [t() for t in tasks]
    else:
        with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
            res = [f.result() for f in [ex.submit(t) for t in tasks]]
    return hdr, res


def assemble(hdr, items, status_rows, conf_rows, journal_rows, desc_rows, frm, today, target_provider=None, comp_rows=None, batch_rows=None):
    """Pure: raw SAP rows -> order rows. Every figure is explained by a rule in rules.py."""
    item_by = {i['ManufacturingOrder']: i for i in items}
    names = {r['Product']: r.get('ProductDescription') for r in desc_rows}
    st_by, start_by, cost_by = {}, {}, {}
    for s in status_rows:
        if not s.get('IsUserStatus'):
            st_by.setdefault(s['ManufacturingOrder'], set()).add(s['StatusShortName'])
    for c in conf_rows:
        d = odata_date(c.get('ConfirmedExecutionStartDate'))
        if d and not c.get('IsReversed') and not c.get('IsReversal'):
            o = c['OrderID']
            start_by[o] = min(d, start_by.get(o, d))
    cmat, cact, comps_by = {}, {}, {}
    for j in journal_rows:
        if rules.is_cost_account(j.get('GLAccount')):
            gl, amt = str(j['GLAccount']), num(j.get('AmountInGlobalCurrency'))
            b = cost_by.setdefault(j['OrderID'], {})
            b[j['GLAccount']] = b.get(j['GLAccount'], 0) + amt
            if gl.startswith('51'):          # material cost and quantity per component (prices the calculated target)
                m = cmat.setdefault(j['OrderID'], {}).setdefault(j.get('Product') or '', [0.0, 0.0])
                m[0] += amt
                m[1] += num(j.get('Quantity'))
            else:
                cact[j['OrderID']] = cact.get(j['OrderID'], 0.0) + amt
    for c in comp_rows or []:
        if str(c.get('GoodsMovementType') or '') == '261':            # consumption; 531 is a by-product receipt
            comps_by.setdefault(c['ManufacturingOrder'], []).append(
                {'m': c.get('Material') or '', 'u': c.get('BaseUnit') or '', 'rq': num(c.get('RequiredQuantity')), 'wd': num(c.get('WithdrawnQuantity')),
                 'fx': bool(c.get('QuantityIsFixed'))})

    # delivered batches per order: live (not cancelled) receipts, quantity summed per batch (kg), oldest receipt first
    bt_by = {}
    for r in sorted(batch_rows or [], key=lambda r: (odata_date(r.get('PostingDate')) or '', r.get('Batch') or '')):
        o_id, b = r.get('ManufacturingOrder') or r.get('OrderID'), (r.get('Batch') or '').strip()
        if not o_id or not b or r.get('GoodsMovementIsCancelled') or str(r.get('GoodsMovementType') or '101') != '101':
            continue
        d = bt_by.setdefault(o_id, {})
        d[b] = d.get(b, 0.0) + num(r.get('QuantityInBaseUnit'))

    orders, excluded = [], 0
    for h in hdr:
        o, m, plant = h['ManufacturingOrder'], h.get('Material') or '', h.get('ProductionPlant') or h.get('Plant') or ''
        if not rules.is_finished_good(m, plant):
            excluded += 1
            continue
        it = item_by.get(o) or {}
        desc = (names.get(m) or '').strip()
        codes = st_by.get(o, set())
        bf, bs = odata_date(h.get('MfgOrderPlannedEndDate')), odata_date(h.get('MfgOrderPlannedStartDate'))
        aq, pq = num(it.get('MfgOrderItemGoodsReceiptQty')), num(h.get('TotalQuantity'))
        af = odata_date(it.get('MfgOrderItemActualDeliveryDate'))
        if not bf:
            continue
        qd = af if (aq > 0 and af) else bf        # actual output is dated by delivery date, basic finish date as the fallback
        if bf < frm and qd < frm:
            continue                              # before the migration date
        st = rules.first_status(codes)
        cost = cost_by.get(o)
        ac = round2(sum(cost.values())) if cost else None
        orders.append({
            'o': o, 'm': m, 'd': desc or m, 'c': rules.category(desc), 'ch': rules.channel(m, desc), 'pl': plant,
            'ty': h.get('ManufacturingOrderType') or '', 'st': st, 'ss': ' '.join(sorted(codes)), 'pv': h.get('ProductionVersion') or '',
            'bs': bs, 'bf': bf, 'as': start_by.get(o), 'af': af, 'qd': qd,
            'pq': pq, 'aq': aq,
            'ac': ac if ac else None,                                     # no cost posted (or zero) -> None: "without cost"
            'cost': {k: round2(v) for k, v in sorted(cost.items())} if cost else {},
            'tc': None,                                                   # target cost: filled by the provider below
            'closedEmpty': st == 'TECO' and aq <= 0,
            # private (never sent to the browser: metrics.ROW_FIELDS): what the calculated target cost is built from
            'bt': [[b, round2(q)] for b, q in (bt_by.get(o) or {}).items() if q > 0],               # delivered batches [batch, kg]
            'comps': comps_by.get(o) or [], 'cmat': cmat.get(o) or {}, 'cact': round2(cact.get(o, 0.0)),
        })
        orders[-1]['inPlan'] = not (rules.EXCLUDE_CLOSED_EMPTY_FROM_PLAN and orders[-1]['closedEmpty'])
    tinfo = (target_provider or targets.provide)(orders)
    return orders, excluded, tinfo


def build(log=None, mode=None, workers=None, progress=None, today=None):
    log = log or (lambda m: None)
    progress = progress or (lambda kind, key, status: None)
    started = time.time()
    frm = CFG['PERIOD_FROM']
    mode = mode or CFG.get('LOAD_MODE') or 'concurrent'
    workers = workers or int(CFG.get('LOAD_WORKERS') or 4)
    chunk = int(CFG.get('BATCH_CHUNK') or 50)
    today = today or kigali_today()
    hdr, (items, statuses, confs, journal, descs, comps, receipts) = _extract(chunk, mode, workers, log, progress)
    orders, excluded, tinfo = assemble(hdr, items, statuses, confs, journal, descs, frm, today, comp_rows=comps, batch_rows=receipts)
    orders.sort(key=lambda x: (x['qd'], x['o']))
    log(f'production: {len(orders)} finished-goods orders ({excluded} grain orders excluded), '
        f"{sum(1 for o in orders if o['ac'])} with actual cost, target cost: {tinfo['source'] or 'not available'}")
    return {
        'from': frm, 'asOf': today, 'builtAt': _iso_now(), 'buildMs': round((time.time() - started) * 1000), 'source': 'api',
        'ruleVersion': rules.RULE_VERSION, 'orders': orders, 'targetCost': tinfo,
        'counts': {'orders': len(orders), 'excluded': excluded, 'costed': sum(1 for o in orders if o['ac']),
                   'closedEmpty': sum(1 for o in orders if o['closedEmpty']), 'sapOrders': len(hdr)},
    }
