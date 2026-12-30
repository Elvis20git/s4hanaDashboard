"""Goods in transit module — the pure part (no network). `payload()` in live.py feeds it.

Every consignment ("lot") has a direction, `flow`:  'in' purchases · 'out' sales · 'transfer' between our own plants.

  STOCK IN TRANSIT — owned by the company and not yet where it is going.
    in        movement 107 (goods receipt into valuated blocked stock, stock type 10). The 108 (reversal), 109 (release on arrival) and 110
              (reversal of a release) documents name the 107 item they act on, so what is left of each receipt is exact.
    transfer  movement 351 into stock type 06. A 352 that names it cancels it. Booking-in documents do not point back to the dispatch.
    out       movement 687 (goods issue into stock in transit to the customer, special stock T). Per delivery item: 687 − 688 reversals −
              (601 − 602) posted on the same delivery item = still on the way.
  For 'in' and 'transfer' the stock view (YY1_AIF_STOCK_VALUE_CDS) is the authority for what is in transit now: it is attributed to the NEWEST
  lots first, per material + plant, never above what the documents leave open. Stock with no document to attribute it to is shown as
  "No dispatch document" — never hidden. For 'out' the documents give the quantity; the value comes from the special stock T of the same
  material and plant in the stock view. A consignment with no such stock is shown without a value and counted; stock T that no open
  consignment explains is shown as "No dispatch document" too.
  Days in transit = Kigali today − posting date (open lots only).

Not stock, listed separately:
  INBOUND DELIVERIES NOT YET RECEIVED (API_INBOUND_DELIVERY_SRV, goods-movement status not C): supplier shipments with an expected arrival date
       (the delivery date). Days overdue = today − expected date (negative = still to arrive). No value: the delivery carries no price.
  OPEN PURCHASE ORDERS ("on order", API_PURCHASEORDER_2, OData V4): items not completely delivered whose goods receipt is expected, with open
       quantity > 0 on a schedule line and a MATERIAL (service and fee lines are left out and counted). Expected = the earliest open
       schedule-line delivery date; days overdue = today − expected. Value = net amount × open / ordered quantity, in the document currency,
       converted with the order's own exchange rate to RWF and to USD at today's stock rate. An order line that an open inbound delivery refers
       to is "Delivery created" (shipped), the others are "On order". On-order value is NEVER added to the stock in transit.
"""
from datetime import date

BUCKETS = [(7, '0–7 days'), (30, '8–30 days'), (60, '31–60 days'), (10 ** 9, 'Over 60 days')]
NO_DOC = 'No dispatch document'
NOT_DUE = 'Not yet due'
FLOW_OF_STOCK = {'10': 'in', '06': 'transfer', 'T': 'out'}      # 'T' is the special stock indicator of sales in transit, the others are stock types
OPEN_STATUSES = ('In transit', 'Part received')


def _n(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def days_between(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def bucket(days):
    return next(label for limit, label in BUCKETS if days <= limit)


def _lot(r, odate, flow, **kw):
    """The fields every lot shares, from one material-document item."""
    return {'id': f"{r['MaterialDocument']}/{r['MaterialDocumentItem']}", 'flow': flow, 'mvt': r['GoodsMovementType'], 'year': r['MaterialDocumentYear'], 'doc': r['MaterialDocument'],
            'item': r['MaterialDocumentItem'], 'date': odate((r.get('to_MaterialDocumentHeader') or {}).get('PostingDate')), 'mat': r['Material'], 'plant': r['Plant'],
            'uom': r.get('MaterialBaseUnit') or '', 'qty': _n(r['QuantityInBaseUnit']), 'fromPlant': '', 'fromLoc': '', 'batch': r.get('Batch') or '', 'po': r.get('PurchaseOrder') or '',
            'poItem': r.get('PurchaseOrderItem') or '', 'partner': '', 'delivery': '', 'cancelled': False, **kw}


def purchases(docs, odate):
    """Purchases received into transit (107). `cap` is what the 108 / 109 / 110 documents that name the item leave open."""
    reversed_q, released = {}, {}
    for r in docs:
        t = r['GoodsMovementType']
        if t == '108':
            ref = (r.get('ReversedMaterialDocumentYear'), r.get('ReversedMaterialDocument'), r.get('ReversedMaterialDocumentItem'))
            reversed_q[ref] = reversed_q.get(ref, 0.0) + _n(r['QuantityInBaseUnit'])
        elif t in ('109', '110'):
            ref = (r.get('ReferenceDocumentFiscalYear'), r.get('InvtryMgmtReferenceDocument'), r.get('InvtryMgmtRefDocumentItem'))
            released[ref] = released.get(ref, 0.0) + (_n(r['QuantityInBaseUnit']) if t == '109' else -_n(r['QuantityInBaseUnit']))
    out = []
    for r in docs:
        if r['GoodsMovementType'] != '107':
            continue
        k = (r['MaterialDocumentYear'], r['MaterialDocument'], r['MaterialDocumentItem'])
        x = _lot(r, odate, 'in', partner=r.get('Supplier') or '')
        back = reversed_q.get(k, 0.0)
        x['cancelled'] = back >= x['qty'] - 0.0005
        if not x['cancelled']:
            x['qty'] -= back
        x['cap'] = max(x['qty'] - released.get(k, 0.0), 0.0)
        out.append(x)
    return out


def sales(docs, odate, outbound):
    """Consignments on the way to customers (687), one per material-document item, netted per delivery item. outbound: {delivery: header}."""
    groups = {}
    for r in docs:
        if r['GoodsMovementType'] in ('687', '688', '601', '602'):
            key = (r.get('Delivery') or r['MaterialDocument'], (r.get('DeliveryItem') or r['MaterialDocumentItem']).lstrip('0'), r['Material'])
            groups.setdefault(key, {}).setdefault(r['GoodsMovementType'], []).append(r)
    out = []
    for g in groups.values():
        items = g.get('687')
        if not items:                                    # a direct goods issue: the goods were never in transit
            continue
        items = [r for r in items if r.get('InventorySpecialStockType') == 'T'] or [r for r in items if r['DebitCreditCode'] == 'S'] or items   # INTO transit
        lots = []
        for r in items:
            head = outbound.get(r.get('Delivery') or '') or {}
            lots.append(_lot(r, odate, 'out', partner=r.get('Customer') or head.get('SoldToParty') or head.get('ShipToParty') or '', delivery=r.get('Delivery') or ''))
        lots.sort(key=lambda x: (x['date'] or '', x['id']))
        total = lambda t: sum(_n(r['QuantityInBaseUnit']) for r in g.get(t, []))
        undo = g.get('688', [])
        back = sum(_n(r['QuantityInBaseUnit']) for r in ([r for r in undo if r['DebitCreditCode'] == 'H'] or undo))
        for x in reversed(lots):                          # a reversal takes back the newest posting
            used = min(back, x['qty']); back -= used
            x['cancelled'] = used >= x['qty'] - 0.0005
            if not x['cancelled']:
                x['qty'] -= used
        done = total('601') - total('602')
        for x in lots:                                    # completed deliveries clear the oldest first
            used = 0.0 if x['cancelled'] else min(max(done, 0.0), x['qty'])
            done -= used
            x['cap'] = x['qty'] - used
        out.extend(lots)
    return out


def shipments(docs, odate):
    """Transfers between plants: the dispatches into transit from the 351 / 352 items. `odate` turns an OData date into YYYY-MM-DD."""
    by_doc, rev = {}, set()
    for r in docs:
        by_doc.setdefault((r['MaterialDocumentYear'], r['MaterialDocument']), []).append(r)
        if r['GoodsMovementType'] == '352' and r.get('ReversedMaterialDocument') and r['ReversedMaterialDocument'] != '0':
            rev.add((r['ReversedMaterialDocumentYear'], r['ReversedMaterialDocument'], r['ReversedMaterialDocumentItem']))
    out = []
    for (yr, doc), items in by_doc.items():
        for r in items:
            if not (r['GoodsMovementType'] == '351' and r['InventoryStockType'] == '06' and r['DebitCreditCode'] == 'S'):
                continue
            src = next((x for x in items if x['GoodsMovementType'] == '351' and x['DebitCreditCode'] == 'H' and x['MaterialDocumentLine'] == r.get('MaterialDocumentParentLine')
                        and x['Material'] == r['Material']), None) or next((x for x in items if x['GoodsMovementType'] == '351' and x['DebitCreditCode'] == 'H'
                                                                          and x['Material'] == r['Material'] and x['QuantityInBaseUnit'] == r['QuantityInBaseUnit']), None)
            out.append({'id': f"{doc}/{r['MaterialDocumentItem']}", 'flow': 'transfer', 'mvt': '351', 'partner': '', 'delivery': '', 'year': yr, 'doc': doc, 'item': r['MaterialDocumentItem'], 'date': odate((r.get('to_MaterialDocumentHeader') or {}).get('PostingDate')),
                        'mat': r['Material'], 'plant': r['Plant'], 'uom': r.get('MaterialBaseUnit') or '', 'qty': _n(r['QuantityInBaseUnit']),
                        'fromPlant': src['Plant'] if src else '', 'fromLoc': src['StorageLocation'] if src else '', 'batch': (src or {}).get('Batch') or '',
                        'po': r.get('PurchaseOrder') or '', 'poItem': r.get('PurchaseOrderItem') or '',
                        'cancelled': (yr, doc, r['MaterialDocumentItem']) in rev})
    return out


def orders(po, items, lines, inbound, names, today, rate):
    """Open purchase-order lines. po: headers; items: PO items; lines: schedule lines; inbound: deliveries with items (to link a shipment); rate: RWF per USD."""
    head = {h['PurchaseOrder']: h for h in po}
    sched = {}
    for s in lines:
        if _n(s.get('OpenPurchaseOrderQuantity')) > 0:
            sched.setdefault((s['PurchaseOrder'], s['PurchaseOrderItem']), []).append(s)
    shipped = {}
    for h in inbound:
        if h.get('OverallGoodsMovementStatus') == 'C':
            continue
        for i in h.get('items') or []:
            if i.get('ReferenceSDDocumentCategory') == 'V' and i.get('ReferenceSDDocument'):
                shipped.setdefault((i['ReferenceSDDocument'], (i.get('ReferenceSDDocumentItem') or '').lstrip('0') or '0'), h['DeliveryDocument'])
    out, no_rate, services = [], 0, 0
    for it in items:
        k = (it['PurchaseOrder'], it['PurchaseOrderItem'])
        h, ss = head.get(it['PurchaseOrder']), sched.get(k)
        if not h or not ss or it.get('IsCompletelyDelivered') or not it.get('GoodsReceiptIsExpected') or it.get('IsStatisticalItem') or it.get('PurchasingDocumentDeletionCode'):
            continue
        if not it.get('Material'):                 # a service or a fee: no goods will arrive
            services += 1
            continue
        open_q = sum(_n(s['OpenPurchaseOrderQuantity']) for s in ss)
        qty = _n(it.get('OrderQuantity'))
        cur = it.get('DocumentCurrency') or h.get('DocumentCurrency') or ''
        amt = _n(it.get('NetAmount')) * (open_q / qty if qty else 0.0)
        fx = 1.0 if cur == 'RWF' else _n(h.get('ExchangeRate'))
        if cur != 'RWF' and not fx:
            no_rate += 1
        rwf = round(amt * fx)
        dates = sorted(s['ScheduleLineDeliveryDate'] for s in ss if s.get('ScheduleLineDeliveryDate'))
        exp = dates[0] if dates else None
        over = days_between(exp, today) if exp else None
        deliv = shipped.get((it['PurchaseOrder'], it['PurchaseOrderItem'].lstrip('0') or '0'))
        sup = h.get('Supplier') or ''
        out.append({'flow': 'transfer' if h.get('PurchaseOrderType') == 'UB' else 'in', 'po': it['PurchaseOrder'], 'item': it['PurchaseOrderItem'], 'type': h.get('PurchaseOrderType') or '', 'kind': 'Stock transfer' if h.get('PurchaseOrderType') == 'UB' else 'Supplier order',
                    'supplier': sup, 'supplierName': names.get('S' + sup, ''), 'date': h.get('PurchaseOrderDate'), 'mat': it.get('Material') or '', 'desc': it.get('PurchaseOrderItemText') or '',
                    'mt': it.get('MaterialType') or '', 'plant': it.get('Plant') or '', 'loc': it.get('StorageLocation') or '', 'qty': qty, 'open': open_q, 'uom': it.get('PurchaseOrderQuantityUnit') or it.get('BaseUnit') or '',
                    'cur': cur, 'amount': round(amt, 2), 'rwf': rwf, 'usd': round(amt if cur == 'USD' else (rwf / rate if rate else 0.0), 2), 'expected': exp, 'lastDate': dates[-1] if dates else None, 'lines': len(ss),
                    'incoterm': h.get('IncotermsClassification') or '', 'place': h.get('IncotermsTransferLocation') or '', 'delivery': deliv or '',
                    'stage': 'Delivery created' if deliv else 'On order', 'overdue': over,
                    'status': 'Overdue' if over is not None and over > 0 else 'On order' if not deliv else 'On the way',
                    'bucket': NOT_DUE if over is None or over <= 0 else bucket(over)})
    out.sort(key=lambda o: (o['expected'] or '9999', o['po'], o['item']))
    return out, no_rate, services


def build(docs, stock, inbound, texts, today, odate, names=None, po=None, po_items=None, po_lines=None, rate=0.0, outbound=None):
    """The whole payload. docs: material-document items of the transit movements; stock: [{mat, desc, mt, type, uom, plant, plantName, st, qty, usd, rwf}]
    (the latest read; st is '06', '10' or 'T'); inbound: [{header..., items: [...]}]; outbound: {delivery: header}; texts: {material: description}."""
    names = names or {}
    pool = {}                                             # (material, plant, stock type) -> stock in that type, with what is still unclaimed
    for s in stock:
        k = (s['mat'], s['plant'], s.get('st') or '06')
        a = pool.setdefault(k, {**s, 'qty': 0.0, 'usd': 0.0, 'rwf': 0})
        a['qty'] += s['qty']; a['usd'] += s['usd']; a['rwf'] += s['rwf']
    for a in pool.values():
        a['left'] = a['qty']
    lots, no_value = [], 0

    def lot(x, s, take):
        """Finish one lot: `s` is the stock line that describes and values it, `take` the quantity still in transit."""
        x['open'] = take
        frac = (take / s['qty']) if s and s['qty'] else 0.0
        status = 'Cancelled' if x['cancelled'] else 'Received' if take <= 0.0005 else 'In transit' if take >= x['qty'] - 0.0005 else 'Part received'
        age = days_between(x['date'], today) if status in OPEN_STATUSES and x['date'] else None
        partner = names.get('S' + x['partner'], '')
        src, dst = {'in': (partner or x['partner'] or 'Supplier', x['plant']), 'out': (x['plant'], partner or x['partner'] or 'Customer'),
                    'transfer': (x['fromPlant'] or '?', x['plant'])}[x['flow']]
        x.pop('cap', None)
        lots.append({**x, 'desc': (s or {}).get('desc') or texts.get(x['mat']) or x['mat'], 'mt': (s or {}).get('mt', ''), 'type': (s or {}).get('type', ''),
                     'plantName': (s or {}).get('plantName', '') or names.get(x['plant'], ''), 'partnerName': partner, 'from': src, 'to': dst, 'status': status,
                     'usd': round(s['usd'] * frac, 2) if s else 0.0, 'rwf': round(s['rwf'] * frac) if s else 0,
                     'age': age, 'bucket': bucket(age) if age is not None else ('' if status not in OPEN_STATUSES else NO_DOC)})

    # sales first: the documents say what is on the way, and it must not be counted again as a transfer or a purchase
    for x in sales(docs, odate, outbound or {}):
        s = pool.get((x['mat'], x['plant'], 'T'))
        take = 0.0 if x['cancelled'] else x['cap']
        valued = min(take, max(s['left'], 0.0)) if s else 0.0
        lot(x, s, take)
        if s:
            s['left'] -= valued
            frac = valued / s['qty'] if s['qty'] else 0.0
            lots[-1].update(usd=round(s['usd'] * frac, 2), rwf=round(s['rwf'] * frac))
        if take > valued + 0.0005:
            no_value += 1

    groups = {}
    for x in purchases(docs, odate) + shipments(docs, odate):
        groups.setdefault((x['mat'], x['plant'], '10' if x['flow'] == 'in' else '06'), []).append(x)      # sales stock ('T') has no lots here
    for k in sorted(set(groups) | {k for k in pool if k[2] in FLOW_OF_STOCK}):
        s = pool.get(k)
        left = max(s['left'], 0.0) if s else 0.0
        for x in sorted(groups.get(k, []), key=lambda x: (x['date'] or '', x['doc'], x['item']), reverse=True):   # newest first
            take = 0.0 if x['cancelled'] else min(x.get('cap', x['qty']), left)
            left -= take
            lot(x, s, take)
        if s and left > 0.0005:                           # stock that no document explains
            x = {'id': f"stock/{k[0]}/{k[1]}" + ('' if k[2] == '06' else f"/{k[2]}"), 'flow': FLOW_OF_STOCK[k[2]], 'mvt': '', 'year': '', 'doc': '', 'item': '', 'date': None,
                 'mat': k[0], 'plant': k[1], 'uom': s['uom'], 'qty': left, 'fromPlant': '', 'fromLoc': '', 'batch': '', 'po': '', 'poItem': '', 'partner': '', 'delivery': '',
                 'cancelled': False}
            lot(x, s, left)
            lots[-1]['bucket'] = NO_DOC
    lots.sort(key=lambda l: (l['date'] or '9999', l['id']), reverse=True)
    inb = []
    for h in inbound:
        exp = odate(h.get('DeliveryDate'))
        recvd = h.get('OverallGoodsMovementStatus') == 'C'
        over = days_between(exp, today) if exp else None
        its = h.get('items') or []
        inb.append({'flow': 'in', 'doc': h['DeliveryDocument'], 'supplier': h.get('Supplier') or '', 'supplierName': names.get('S' + (h.get('Supplier') or ''), ''), 'incoterm': h.get('IncotermsClassification') or '',
                    'place': h.get('IncotermsTransferLocation') or '', 'expected': exp, 'planned': odate(h.get('PlannedGoodsIssueDate')), 'created': odate(h.get('CreationDate')),
                    'received': odate(h.get('ActualGoodsMovementDate')) if recvd else None, 'status': 'Received' if recvd else ('Overdue' if over is not None and over > 0 else 'On the way'),
                    'overdue': over if not recvd else None, 'bucket': '' if recvd else (NOT_DUE if over is None or over <= 0 else bucket(over)),
                    'weight': _n(h.get('HeaderGrossWeight')), 'weightUnit': h.get('HeaderWeightUnit') or 'KG', 'shipTo': h.get('ShippingPoint') or '',
                    'items': [{'item': i['DeliveryDocumentItem'], 'mat': i.get('Material') or '', 'desc': i.get('DeliveryDocumentItemText') or texts.get(i.get('Material'), ''),
                               'qty': _n(i.get('ActualDeliveryQuantity')), 'uom': i.get('DeliveryQuantityUnit') or i.get('BaseUnit') or '', 'batch': i.get('Batch') or '',
                               'plant': i.get('Plant') or '', 'loc': i.get('StorageLocation') or '', 'po': (i.get('ReferenceSDDocument') or '') if i.get('ReferenceSDDocumentCategory') == 'V' else '',
                               'received': i.get('GoodsMovementStatus') == 'C'} for i in its]})
    inb.sort(key=lambda x: (x['expected'] or '9999'), reverse=True)
    held = [l for l in lots if l['status'] in OPEN_STATUSES]
    ords, no_rate, services = orders(po or [], po_items or [], po_lines or [], inbound, names, today, rate)
    return {'today': today, 'lots': lots, 'inbound': inb, 'orders': ords,
            'totals': {'usd': round(sum(l['usd'] for l in held), 2), 'rwf': sum(l['rwf'] for l in held), 'open': len(held),
                       'stockUsd': round(sum(s['usd'] for k, s in pool.items() if k[2] in FLOW_OF_STOCK), 2),
                       'stockRwf': sum(s['rwf'] for k, s in pool.items() if k[2] in FLOW_OF_STOCK),
                       'orders': len(ords), 'ordersUsd': round(sum(o['usd'] for o in ords), 2), 'ordersRwf': sum(o['rwf'] for o in ords), 'ordersLate': sum(1 for o in ords if o['status'] == 'Overdue')},
            'quality': {'undocumented': sum(1 for l in held if l['bucket'] == NO_DOC), 'cancelled': sum(1 for l in lots if l['status'] == 'Cancelled'),
                        'noDate': sum(1 for l in lots if not l['date'] and l['doc']), 'orderNoRate': no_rate, 'orderServices': services,
                        'salesPostings': sum(1 for r in docs if r['GoodsMovementType'] == '687'), 'salesNoValue': no_value},
            'buckets': [b for _, b in BUCKETS] + [NO_DOC]}
