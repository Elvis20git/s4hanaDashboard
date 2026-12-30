"""Goods in transit — the SAP reads (GET only) and the cache. Stock comes from the Inventory snapshots (the same stock view), documents and
deliveries are read here and cached for the inventory TTL. Outbound deliveries (communication scenario SAP_COM_0106) name the customer of an
outgoing consignment."""
import time

from .. import sap
from ..jsutil import odata_date
from ..periods import kigali_today
from ..inventory import live as inventory_live, snapshots
from . import build

DOC_SELECT = ('MaterialDocumentYear,MaterialDocument,MaterialDocumentItem,MaterialDocumentLine,MaterialDocumentParentLine,Material,Plant,StorageLocation,Batch,InventoryStockType,'
              'GoodsMovementType,DebitCreditCode,QuantityInBaseUnit,MaterialBaseUnit,PurchaseOrder,PurchaseOrderItem,ReversedMaterialDocumentYear,ReversedMaterialDocument,'
              'ReversedMaterialDocumentItem,Supplier,Customer,Delivery,DeliveryItem,InvtryMgmtReferenceDocument,InvtryMgmtRefDocumentItem,ReferenceDocumentFiscalYear,'
              'to_MaterialDocumentHeader/PostingDate')
MOVEMENTS = ('107', '108', '109', '110', '351', '352', '687', '688')
OUT_HEAD = 'DeliveryDocument,SoldToParty,ShipToParty'
HEAD_SELECT = ('DeliveryDocument,OverallGoodsMovementStatus,ActualGoodsMovementDate,PlannedGoodsIssueDate,DeliveryDate,CreationDate,Supplier,ShippingPoint,HeaderGrossWeight,'
               'HeaderWeightUnit,IncotermsClassification,IncotermsTransferLocation')
PO_HEAD = ('PurchaseOrder,PurchaseOrderType,PurchaseOrderDate,Supplier,DocumentCurrency,ExchangeRate,IncotermsClassification,IncotermsTransferLocation')
PO_ITEM = ('PurchaseOrder,PurchaseOrderItem,Material,PurchaseOrderItemText,MaterialType,Plant,StorageLocation,OrderQuantity,PurchaseOrderQuantityUnit,BaseUnit,NetAmount,DocumentCurrency,'
           'IsCompletelyDelivered,GoodsReceiptIsExpected,IsStatisticalItem,PurchasingDocumentDeletionCode')
PO_LINE = 'PurchaseOrder,PurchaseOrderItem,ScheduleLine,ScheduleLineDeliveryDate,OpenPurchaseOrderQuantity'
ITEM_SELECT = ('DeliveryDocument,DeliveryDocumentItem,Material,DeliveryDocumentItemText,ActualDeliveryQuantity,DeliveryQuantityUnit,BaseUnit,Batch,Plant,StorageLocation,'
               'GoodsMovementStatus,ReferenceSDDocument,ReferenceSDDocumentItem,ReferenceSDDocumentCategory')
_cache = {'at': 0.0, 'val': None}


def fetch():
    """(document items, inbound deliveries with items, partner names, purchase orders, outbound headers). Raises sap.SapError. Cached for the TTL."""
    if _cache['val'] is not None and time.time() - _cache['at'] < snapshots._ttl():
        return _cache['val']
    query = {'$expand': 'to_MaterialDocumentHeader', '$select': DOC_SELECT}
    docs = sap.get_all('matdoc', 'A_MaterialDocumentItem', {**query, '$filter': ' or '.join(f"GoodsMovementType eq '{m}'" for m in MOVEMENTS)})
    sent = sorted({r['Delivery'] for r in docs if r['GoodsMovementType'] == '687' and r.get('Delivery')})
    outbound = {}
    if sent:                                        # what has since been delivered, and who the customer is
        docs += sap.get_by_keys('matdoc', 'A_MaterialDocumentItem', 'Delivery', sent, params={**query, '$filter': "GoodsMovementType eq '601' or GoodsMovementType eq '602'"})
        try:
            outbound = {h['DeliveryDocument']: h for h in sap.get_by_keys('outbound', 'A_OutbDeliveryHeader', 'DeliveryDocument', sent, params={'$select': OUT_HEAD})}
        except sap.SapError:
            pass                                    # the consignment is still listed; only the customer may be missing
    heads = sap.get_all('delivery', 'A_InbDeliveryHeader', {'$select': HEAD_SELECT})
    items = sap.get_by_keys('delivery', 'A_InbDeliveryItem', 'DeliveryDocument', [h['DeliveryDocument'] for h in heads], params={'$select': ITEM_SELECT}) if heads else []
    for h in heads:
        h['items'] = [i for i in items if i['DeliveryDocument'] == h['DeliveryDocument']]
    po = sap.get_all('purchaseOrder', 'PurchaseOrder', {'$select': PO_HEAD})
    po_items = sap.get_all('purchaseOrder', 'PurchaseOrderItem', {'$select': PO_ITEM, '$filter': 'IsCompletelyDelivered eq false'})
    po_lines = [s for s in sap.get_all('purchaseOrder', 'PurchaseOrderScheduleLine', {'$select': PO_LINE}) if (s.get('OpenPurchaseOrderQuantity') or 0) > 0]
    open_po = {i['PurchaseOrder'] for i in po_items}
    sup = sorted({h['Supplier'] for h in heads if h.get('Supplier')} | {p['Supplier'] for p in po if p['PurchaseOrder'] in open_po and p.get('Supplier')}
                 | {r[f] for r in docs for f in ('Supplier', 'Customer') if r.get(f)} | {h['SoldToParty'] for h in outbound.values() if h.get('SoldToParty')})
    names = {}
    if sup:
        try:
            for b in sap.get_by_keys('bp', 'A_BusinessPartner', 'BusinessPartner', sup, params={'$select': 'BusinessPartner,BusinessPartnerFullName'}):
                names['S' + b['BusinessPartner']] = (b.get('BusinessPartnerFullName') or '').strip()
        except sap.SapError:
            pass                                    # names are a nicety: the supplier number is still shown
    val = (docs, heads, names, (po, po_items, po_lines), outbound)
    _cache.update(at=time.time(), val=val)
    return val


def stock_lines(p):
    """The lines of an inventory payload that are in transit, each with st = '06', '10' or 'T' (sales: special stock T)."""
    code = {'transfer': '06', 'in': '10', 'out': 'T'}
    out = []
    for m in p['mats']:
        for l in m['lines']:
            flow = inventory_live.line_flow(l['st'])
            if not flow:
                continue
            out.append({'st': code[flow], 'mat': m['mat'], 'desc': m['desc'], 'mt': m['mt'], 'type': m['type'], 'uom': m['uom'], 'plant': l['plant'], 'plantName': l.get('plantName', ''),
                        'qty': l['qty'], 'usd': l['usd'], 'rwf': l['rwf']})
    return out


def texts_for(materials):
    """Descriptions for materials the stock view no longer lists (a shipment that has been received)."""
    mats = sorted(set(materials))
    out = {}
    if mats:
        try:
            for n in sap.get_by_keys('product', 'A_ProductDescription', 'Product', mats, params={'$filter': "Language eq 'EN'", '$select': 'Product,ProductDescription'}):
                out[n['Product']] = (n.get('ProductDescription') or '').strip()
        except sap.SapError:
            pass
    return out


_texts = {}


def payload(today=None):
    """The page. Raises sap.SapError when the documents cannot be read; None when there is no stock snapshot at all."""
    p = snapshots.build_payload()
    if p is None:
        return None
    docs, heads, names, (po, po_items, po_lines), outbound = fetch()
    need = {r['Material'] for r in docs} | {i.get('Material') for h in heads for i in h['items'] if i.get('Material')}
    rate = (p['total']['rwf'] / p['total']['usd']) if p['total']['usd'] else 0.0
    missing = [m for m in need if m not in _texts and m not in {x['mat'] for x in p['mats']}]
    if missing:
        _texts.update(texts_for(missing))
    texts = {**_texts, **{m['mat']: m['desc'] for m in p['mats']}}
    pn = {l['plant']: l['plantName'] for m in p['mats'] for l in m['lines'] if l.get('plantName')}
    out = build.build(docs, stock_lines(p), heads, texts, today or kigali_today(), odata_date, {**names, **pn}, po, po_items, po_lines, rate, outbound)
    out['meta'] = {'asOf': p['meta']['asOf'], 'takenAt': p['meta']['takenAt'], 'company': p['meta']['company'], 'rate': p['meta']['rate'], 'refreshing': p['meta']['refreshing'],
                   'readError': p['meta']['readError'], 'plants': sorted({l['plant'] for l in out['lots']} | {l['fromPlant'] for l in out['lots'] if l['fromPlant']} | {o['plant'] for o in out['orders'] if o['plant']}), 'plantNames': pn,
                   'first': min([l['date'] for l in out['lots'] if l['date']] + [i['expected'] for i in out['inbound'] if i['expected']] + [o['expected'] for o in out['orders'] if o['expected']], default=''),
                   'src': 'S/4HANA Public Cloud · stock view (types 06 and 10, special stock T), material documents 107–110, 351/352 and 687/688, inbound and outbound deliveries, purchase orders'}
    return out
