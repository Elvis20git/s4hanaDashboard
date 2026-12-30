"""Batch details and movement history for one stock line (material · plant · batch). Read-only GETs, fetched when a drill-down asks (never on page load).

  API_BATCH_SRV              Batch              manufacture date, shelf-life expiry, restricted-use flag, last goods receipt date, deletion flag
  API_MATERIAL_DOCUMENT_SRV  A_MaterialDocumentItem (+ header PostingDate), Material + Plant + Batch   -> movement history, last receipt date
"""
import re

from .. import sap
from ..jsutil import odata_date
from ..periods import kigali_today
from .transit import days_between

RECEIPTS = ('101', '107')
SELECT = ('GoodsMovementType,QuantityInBaseUnit,MaterialBaseUnit,DebitCreditCode,GoodsMovementIsCancelled,StorageLocation,InventoryStockType,PurchaseOrder,Supplier,'
          'MaterialDocumentYear,MaterialDocument,MaterialDocumentItem,to_MaterialDocumentHeader/PostingDate')
_SAFE = re.compile(r"^[A-Za-z0-9._\-]{1,40}$")


def _q(v):
    if not _SAFE.match(v or ''):
        raise ValueError('invalid key')
    return v


def details(row, today=None):
    today = today or kigali_today()
    exp = odata_date(row.get('ShelfLifeExpirationDate'))
    return {'material': row['Material'], 'batch': row['Batch'], 'manufactureDate': odata_date(row.get('ManufactureDate')), 'shelfLifeExpiry': exp,
            'daysToExpiry': days_between(today, exp) if exp else None, 'restricted': bool(row.get('MatlBatchIsInRstrcdUseStock')),
            'markedForDeletion': bool(row.get('BatchIsMarkedForDeletion')), 'lastGoodsReceipt': odata_date(row.get('LastGoodsReceiptDate')),
            'availabilityDate': odata_date(row.get('MatlBatchAvailabilityDate'))}


def history(items):
    out = []
    for r in items:
        out.append({'postingDate': odata_date((r.get('to_MaterialDocumentHeader') or {}).get('PostingDate')), 'mvt': r['GoodsMovementType'], 'sign': r['DebitCreditCode'],
                    'qty': float(r['QuantityInBaseUnit']), 'uom': r.get('MaterialBaseUnit', ''), 'sloc': r.get('StorageLocation') or '', 'stockType': r.get('InventoryStockType') or '',
                    'doc': f"{r['MaterialDocument']}/{r['MaterialDocumentItem']}", 'po': r.get('PurchaseOrder') or '', 'supplier': r.get('Supplier') or '',
                    'cancelled': bool(r.get('GoodsMovementIsCancelled'))})
    out.sort(key=lambda x: (x['postingDate'] or '', x['doc']), reverse=True)
    return out


def fetch(material, plant, batch, today=None):
    """Raises sap.SapError / ValueError."""
    m, p, b = _q(material), _q(plant), _q(batch)
    rows = sap.get_all('batch', 'Batch', {'$filter': f"Material eq '{m}' and Batch eq '{b}'"})
    items = sap.get_all('matdoc', 'A_MaterialDocumentItem', {'$filter': f"Material eq '{m}' and Plant eq '{p}' and Batch eq '{b}'", '$expand': 'to_MaterialDocumentHeader', '$select': SELECT})
    hist = history(items)
    last = next((h['postingDate'] for h in hist if h['mvt'] in RECEIPTS and h['sign'] == 'S' and not h['cancelled'] and h['postingDate']), None)
    return {'plant': plant, 'detail': details(rows[0], today) if rows else None, 'history': hist[:200], 'historyCount': len(hist), 'lastReceipt': last}
