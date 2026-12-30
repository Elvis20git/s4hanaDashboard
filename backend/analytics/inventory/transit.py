"""Goods in transit: what is in transit, since when, and whether the documents agree with the stock. Special stock T is sales on the way to
customers (687). Two stock types: 06 between plants
(351 / 352) and 10 purchases (107, reversed by 108, released by 109, which 110 reverses; 109 / 110 post on the receiving stock type only).

Sources (read-only GETs):
  stock         the saved/live snapshot lines with stock type 06 or 10 (inventory/live.py)  -> quantity and value in transit
  documents     API_MATERIAL_DOCUMENT_SRV A_MaterialDocumentItem on stock type 06 or 10, or coming out of 10, with the header PostingDate

Rules:
  * days in transit = Kigali today − the posting date of the NEWEST goods-in document (107, else 351) of that material + plant.
  * cross-check, per material + plant, three numbers side by side — never one hidden inside another:
        stock       the 06 quantity in the stock view
        ledger      Σ debit (S) − Σ credit (H) of all documents with stock type 06
        mvt107      (107 − 108) − (109 − 110), purchases only (not applicable between plants)
    Every row where stock differs from ledger or from mvt107 is listed, including rows with documents but no stock. Nothing is netted away.
  * transit stock counts once, as "Goods in transit"; "of which ROH / VERP" shows what kind of material it is but is not added to Raw
    materials or Packaging.
"""
import time
from datetime import date

from .. import sap
from ..jsutil import odata_date
from ..periods import kigali_today
from . import live, snapshots

IN_TYPES = ('107', '351', '687')
BUCKETS = [(7, '0–7 days'), (30, '8–30 days'), (60, '31–60 days'), (10 ** 9, 'Over 60 days')]
SELECT = ('Material,Plant,StorageLocation,Batch,InventorySpecialStockType,InventoryStockType,IssuingOrReceivingStockType,GoodsMovementType,QuantityInBaseUnit,MaterialBaseUnit,DebitCreditCode,GoodsMovementIsCancelled,PurchaseOrder,'
          'PurchaseOrderItem,Supplier,MaterialDocumentYear,MaterialDocument,MaterialDocumentItem,to_MaterialDocumentHeader/PostingDate')
_cache = {'at': 0.0, 'rows': None}


def fetch_documents():
    """All posted items that touched transit stock (a few hundred rows). Raises sap.SapError. Cached for the snapshot TTL."""
    if _cache['rows'] is not None and time.time() - _cache['at'] < snapshots._ttl():
        return _cache['rows']
    rows = sap.get_all('matdoc', 'A_MaterialDocumentItem', {'$filter': "InventoryStockType eq '06' or InventoryStockType eq '10' or IssuingOrReceivingStockType eq '10' or InventorySpecialStockType eq 'T'", '$expand': 'to_MaterialDocumentHeader', '$select': SELECT})
    _cache.update(at=time.time(), rows=rows)
    return rows


def days_between(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def bucket(days):
    return next(label for limit, label in BUCKETS if days <= limit)


def build(mats, docs, today=None):
    """Pure: the transit view from payload materials (cat GIT lines) and document items."""
    today = today or kigali_today()
    stock, info = {}, {}
    for m in mats:
        if m['cat'] != 'GIT':
            continue
        for l in m['lines']:
            k = (m['mat'], l['plant'], live.line_flow(l['st']) or 'transfer')
            s = stock.setdefault(k, {'qty': 0.0, 'usd': 0.0, 'rwf': 0})
            s['qty'] += l['qty']; s['usd'] += l['usd']; s['rwf'] += l['rwf']
            info[k] = {'desc': m['desc'], 'uom': m['uom'], 'mt': m['mt'], 'type': m['type']}
    led, m107, docrows = {}, {}, {}
    for r in docs:
        t, q = r['GoodsMovementType'], float(r['QuantityInBaseUnit'])
        signed = q if r['DebitCreditCode'] == 'S' else -q
        flow = 'out' if r.get('InventorySpecialStockType') == live.SALES_SPECIAL else live.TRANSIT_FLOW.get(r.get('InventoryStockType') or '')
        if not flow:
            if r.get('IssuingOrReceivingStockType') != '10':
                continue
            flow, signed = 'in', -signed           # 109 / 110 post only the receiving side: the transit side is its mirror
        k = (r['Material'], r['Plant'], flow)
        led[k] = led.get(k, 0.0) + signed
        if flow == 'in' and t in ('107', '108', '109', '110'):
            m107[k] = m107.get(k, 0.0) + {'107': q, '108': -q, '109': -q, '110': q}[t]
        post = odata_date((r.get('to_MaterialDocumentHeader') or {}).get('PostingDate'))
        docrows.setdefault(k, []).append({'doc': f"{r['MaterialDocument']}/{r['MaterialDocumentItem']}", 'year': r['MaterialDocumentYear'], 'mvt': t, 'postingDate': post,
                                          'qty': q, 'sign': 'S' if signed >= 0 else 'H', 'batch': r.get('Batch') or '', 'po': r.get('PurchaseOrder') or '',
                                          'poItem': r.get('PurchaseOrderItem') or '', 'supplier': r.get('Supplier') or '', 'cancelled': bool(r.get('GoodsMovementIsCancelled'))})
    rows = []
    for k in sorted(set(stock) | {k for k in led if abs(led[k]) > 0.0005}):
        s = stock.get(k, {'qty': 0.0, 'usd': 0.0, 'rwf': 0})
        ds = sorted(docrows.get(k, []), key=lambda d: (d['postingDate'] or '', d['doc']), reverse=True)
        ins = [d for d in ds if d['mvt'] in IN_TYPES and d['sign'] == 'S' and not d['cancelled'] and d['postingDate']]
        newest = ins[0] if ins else None
        age = days_between(newest['postingDate'], today) if newest else None
        i = info.get(k, {})
        mvt = m107.get(k, 0.0) if k[2] == 'in' else None          # the 107 check exists for purchases only
        rows.append({'mat': k[0], 'plant': k[1], 'flow': k[2], 'desc': i.get('desc', ''), 'uom': i.get('uom', ''), 'type': i.get('type', ''), 'mt': i.get('mt', ''),
                     'qty': s['qty'], 'usd': round(s['usd'], 2), 'rwf': s['rwf'], 'ledger': led.get(k, 0.0), 'mvt107': mvt,
                     'diffLedger': round(s['qty'] - led.get(k, 0.0), 3), 'diff107': 0.0 if mvt is None else round(s['qty'] - mvt, 3),
                     'ageDays': age, 'bucket': bucket(age) if age is not None else 'No goods-in document', 'since': newest['postingDate'] if newest else None,
                     'sinceMvt': newest['mvt'] if newest else None, 'receipts': ds[:60]})
    held = [r for r in rows if r['qty']]
    ageing = {}
    for r in held:
        a = ageing.setdefault(r['bucket'], {'bucket': r['bucket'], 'n': 0, 'usd': 0.0, 'rwf': 0})
        a['n'] += 1; a['usd'] += r['usd']; a['rwf'] += r['rwf']
    order = [b for _, b in BUCKETS] + ['No goods-in document']
    of_which = {}
    for r in held:
        w = of_which.setdefault(r['mt'], {'mt': r['mt'], 'usd': 0.0, 'rwf': 0})
        w['usd'] += r['usd']; w['rwf'] += r['rwf']
    return {'today': today, 'rows': rows, 'ageing': sorted(ageing.values(), key=lambda a: order.index(a['bucket'])), 'ofWhich': list(of_which.values()),
            'totals': {'qtyRows': len(held), 'usd': round(sum(r['usd'] for r in held), 2), 'rwf': sum(r['rwf'] for r in held)},
            'mismatches': [{'mat': r['mat'], 'plant': r['plant'], 'stock': r['qty'], 'ledger': r['ledger'], 'mvt107': r['mvt107']}
                           for r in rows if abs(r['diffLedger']) > 0.0005 or abs(r['diff107']) > 0.0005]}


def payload(asof=None):
    """The transit view for a snapshot date; the document side is always the current documents (they are history, not a balance on a date)."""
    p = snapshots.build_payload(asof)
    if p is None:
        return None
    out = build(p['mats'], fetch_documents())
    out['asOf'] = p['meta']['asOf']
    return out
