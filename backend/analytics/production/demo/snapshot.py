"""`--mode snapshot`: a frozen copy of the REAL raw records (GET only, through sap.py) for INTERNAL use only — the README and the badge say
"CONFIDENTIAL — real data snapshot". The reads are the same as production/build.py (headers, items, statuses, confirmations, components, journal,
descriptions, delivered batches) plus the order-detail reads (the journal of ALL accounts and the material documents of every order), so the
payloads built from them are identical to what the live app serves."""
from datetime import datetime, timezone

from ... import sap
from ...config import CFG
from ...periods import kigali_today
from .. import breakdown, build


def now_for(today):
    return datetime(int(today[:4]), int(today[5:7]), int(today[8:10]), 8, 0, tzinfo=timezone.utc)


def read(log=print):
    frm = CFG['PERIOD_FROM']
    today = kigali_today()
    hdr = sap.get_all('processOrder', 'A_ProcessOrder_2', {}, page=1000)
    ids = [h['ManufacturingOrder'] for h in hdr]
    log(f'  {len(ids)} process orders')
    chunk = int(CFG.get('BATCH_CHUNK') or 50)
    scope = {'$filter': f"Ledger eq '{CFG['LEDGER']}' and CompanyCode eq '{CFG['COMPANY_CODE']}'"}
    items = sap.get_all('processOrder', 'A_ProcessOrderItem_2', {}, page=1000)
    statuses = sap.get_by_keys('processOrder', 'A_ProcessOrderStatus_2', 'ManufacturingOrder', ids, chunk=40)
    confs = sap.get_by_keys('procConfirmation', 'ProcOrdConf2', 'OrderID', ids, chunk=40, params={'$select': build._CONF_FIELDS})
    journal = sap.get_by_keys('journal', 'YY1_AIF_JOURNAL_REV', 'OrderID', ids, chunk=chunk, params=scope)
    comps = sap.get_by_keys('processOrder', 'A_ProcessOrderComponent_2', 'ManufacturingOrder', ids, chunk=40)
    matdocs = sap.get_by_keys('matdoc', 'A_MaterialDocumentItem', 'ManufacturingOrder', ids, chunk=40,
                              params={'$select': breakdown.MATDOC_SELECT, '$expand': 'to_MaterialDocumentHeader'})
    mats = list(dict.fromkeys([h['Material'] for h in hdr if h.get('Material')] + [c['Material'] for c in comps if c.get('Material')]
                              + [j['Product'] for j in journal if j.get('Product')] + [m['Material'] for m in matdocs if m.get('Material')]))
    descs = sap.get_by_keys('product', 'A_ProductDescription', 'Product', mats, chunk=chunk, params={'$filter': "Language eq 'EN'", '$select': 'Product,ProductDescription'})
    try:
        batches = sap.get_all('orderBatch', 'YY1_AIF_ORDER_BATCH', {}, page=5000)
    except Exception as e:                        # without it the register simply shows no batches
        log(f'  delivered batches not read ({e})')
        batches = []
    raw = {'orders': hdr, 'items': items, 'statuses': statuses, 'confirmations': confs, 'components': comps, 'matdocs': matdocs, 'journal': journal, 'batches': batches,
           'products': descs}
    built_at = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
    return raw, frm, today, built_at
