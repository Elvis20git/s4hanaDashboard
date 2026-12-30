"""Stock on any past day, rebuilt from S/4HANA data (the stock view itself has no key date).

For a day D that has no saved read, the stock is rebuilt from the newest saved read (today's stock):
  * QUANTITY per material / plant / location / batch / stock type = today's quantity minus every signed material-document movement posted AFTER D
    (A_MaterialDocumentItem: S = receipt +, H = issue -; cancelled documents and their reversals are both counted, so they net out). Verified on the live
    data: today's quantity is reproduced from the documents for 5,464 of 5,513 lines; the rest are in-transit / no-location lines, where the
    movements after D are still the real movements.
  * VALUE per material and plant = the ledger balance of the stock accounts on D (YY1_AIF_JOURNAL_REV, ledger 0L, company 2000, the 13* accounts that
    carry stock) summed from the first posting up to D, shared over that material's lines pro rata to quantity. The ledger balance per account on D is
    kept too, so the GL section compares with the ledger of that day.
  * USD = RWF / today's RWF-per-USD (the view does not give a rate for past days) — said so on the page.
The documents, ledger postings and material texts are stored in the database (model InventoryHistory) and refreshed with the daily read. First period =
the first posting in S/4HANA. All reads are GET only.
"""
import json
import re
import threading
import time
import zlib
from datetime import datetime, timezone

from .. import sap
from . import live

_cache = {'at': None, 'hist': None}
_lock = threading.Lock()


def _day(v):
    m = re.search(r'-?\d+', v or '')
    return datetime.fromtimestamp(int(m.group()) / 1000, timezone.utc).strftime('%Y-%m-%d') if m else ''


def read_movements():
    """[[day, material, plant, location, batch, stockType, signedQty]] for every stock-managed posting. Raises sap.SapError."""
    rows = sap.get_all('matdoc', 'A_MaterialDocumentItem', {'$expand': 'to_MaterialDocumentHeader', '$select': (
        'Material,Plant,StorageLocation,Batch,InventoryStockType,InventorySpecialStockType,IssuingOrReceivingStockType,DebitCreditCode,QuantityInBaseUnit,to_MaterialDocumentHeader/PostingDate')})
    out = []
    for r in rows:
        if not r.get('StorageLocation') and not r.get('InventoryStockType'):      # direct consumption: no stock
            continue
        q = live._num(r['QuantityInBaseUnit'])
        st = r.get('InventoryStockType') or ''
        if r.get('InventorySpecialStockType') == live.SALES_SPECIAL:       # stock in transit to customers is its own stock, not the plant's
            st += '|' + live.SALES_SPECIAL
        out.append([_day(r['to_MaterialDocumentHeader']['PostingDate']), r['Material'], r['Plant'], r.get('StorageLocation') or '', r.get('Batch') or '',
                    st, q if r['DebitCreditCode'] == 'S' else -q])
        if r.get('IssuingOrReceivingStockType') == '10' and r.get('InventoryStockType') != '10':
            # 109 / 110 post one line, on the receiving stock type: the purchase-transit side (stock type 10, no storage location) is added here
            out.append([out[-1][0], r['Material'], r['Plant'], '', r.get('Batch') or '', '10', -out[-1][6]])
    return out


def read_ledger():
    """[[day, material, plant, account, amountRWF]] aggregated per day: the stock-account postings (accounts 13*, ledger 0L, company 2000)."""
    agg = {}
    for j in live.read_journal(with_dates=True):
        k = (_day(j['PostingDate']), j.get('Product') or '', j.get('Plant') or '', j['GLAccount'])
        agg[k] = agg.get(k, 0.0) + live._num(j['AmountInCompanyCodeCurrency'])
    return [[*k, round(v, 2)] for k, v in agg.items() if v]


def read_texts(materials):
    """{material: [description, group, materialType, unit]} for every material that has a movement (so one that left stock can still be shown)."""
    mats, out = sorted(set(materials)), {}
    for n in sap.get_by_keys('product', 'A_ProductDescription', 'Product', mats, params={'$filter': "Language eq 'EN'", '$select': 'Product,ProductDescription'}):
        out.setdefault(n['Product'], ['', '', '', ''])[0] = (n.get('ProductDescription') or '').strip()
    for g in sap.get_by_keys('product', 'A_Product', 'Product', mats, params={'$select': 'Product,ProductGroup,ProductType,BaseUnit'}):
        t = out.setdefault(g['Product'], ['', '', '', ''])
        t[1], t[2], t[3] = g.get('ProductGroup') or '', g.get('ProductType') or '', g.get('BaseUnit') or ''
    return out


def fetch(log=None):
    mv, led = read_movements(), read_ledger()
    hist = {'movs': mv, 'led': led, 'mats': read_texts(m[1] for m in mv), 'first': min([m[0] for m in mv] + [l[0] for l in led if l[0]], default='')}
    if log:
        log(f"inventory history read: {len(mv)} movements, {len(led)} ledger lines, first posting {hist['first']}")
    return hist


def save(hist):
    from ..models import InventoryHistory
    InventoryHistory.objects.update_or_create(pk=1, defaults={
        'first': hist['first'] or None, 'payload': zlib.compress(json.dumps(hist, separators=(',', ':')).encode('utf-8'))})
    _cache.update(at=None, hist=None)


def load():
    """The stored history (cached in memory until it is refreshed), or None."""
    from ..models import InventoryHistory
    with _lock:
        row = InventoryHistory.objects.filter(pk=1).only('refreshed_at').first()
        if row is None:
            return None
        if _cache['at'] != row.refreshed_at:
            full = InventoryHistory.objects.get(pk=1)
            _cache.update(at=row.refreshed_at, hist=json.loads(zlib.decompress(bytes(full.payload))))
        return _cache['hist']


def age_seconds():
    from ..models import InventoryHistory
    row = InventoryHistory.objects.filter(pk=1).only('refreshed_at').first()
    return None if row is None else (datetime.now(timezone.utc) - row.refreshed_at).total_seconds()


def refresh(log=None):
    """Read and store the history. Returns the error text or None; on failure the stored history stays."""
    try:
        save(fetch(log))
        return None
    except sap.SapError as e:
        if log:
            log(f'inventory history read failed: {e}')
        return str(e)


def _inverse_types():
    return {v: k for k, v in live.STOCK_TYPES.items()}


def rebuild(raw, asof, hist, group_names=None, loc_names=None, plant_names=None):
    """The compact snapshot (same shape as a live read) for `asof`, from the newest read `raw` and the stored history. Pure."""
    inv = _inverse_types()
    rate = (raw_total(raw, 7) / raw_total(raw, 8)) if raw_total(raw, 8) else 0.0
    after = {}
    for d, mat, plant, sloc, batch, st, q in hist['movs']:
        if d > asof:
            k = (mat.lstrip('0'), plant, sloc, batch, st)
            after[k] = after.get(k, 0.0) + q
    info, vcmap, plantn, slocn = {}, {}, {}, {}
    cur = {}                                            # key -> [qty, special-stock label suffix, stock type name]
    for a in raw['mats']:
        info[a[1].lstrip('0')] = {'product': a[1], 'desc': a[2], 'group': a[3], 'ptype': a[4], 'uom': a[5], 'vc': a[10] if len(a) > 10 else '', 'gl': a[11] if len(a) > 11 else ''}
        if len(a) > 11 and a[10] and a[11]:
            vcmap[a[10]] = a[11]
        for i in a[9]:
            l = raw['lines'][i]
            plantn[l[0]] = l[8] if len(l) > 8 else ''
            if l[1]:
                slocn[l[1]] = l[2]
            stname, _, special = l[4].partition(' · special stock ')
            st = inv.get(stname) or stname.replace('Stock type ', '')
            if special == live.SALES_SPECIAL:
                st += '|' + special
            k = (a[1].lstrip('0'), l[0], l[1], l[3], st)
            c = cur.setdefault(k, [0.0, special, ''])
            c[0] += l[5]
    qty = {k: v[0] for k, v in cur.items()}
    for k, v in after.items():
        qty[k] = qty.get(k, 0.0) - v
    # ledger on the day: per (material, plant) and per account
    stock_accts = set(raw.get('glBalances') or {})
    led, bal, dominant = {}, {}, {}
    for d, mat, plant, acct, amt in hist['led']:
        if d > asof or acct not in stock_accts:
            continue
        bal[acct] = bal.get(acct, 0.0) + amt
        led[(mat.lstrip('0'), plant)] = led.get((mat.lstrip('0'), plant), 0.0) + amt
        dominant.setdefault(mat.lstrip('0'), {})[acct] = dominant.setdefault(mat.lstrip('0'), {}).get(acct, 0.0) + abs(amt)
    live_keys = [k for k, q in qty.items() if abs(q) > 0.0005]
    pos = {}
    for k in live_keys:
        pos.setdefault((k[0], k[1]), []).append(k)
    rows, seq, unallocated = [], 0, 0.0
    for mp, v in led.items():
        if mp not in pos and round(v):
            unallocated += v
    for mp, ks in pos.items():
        total_pos = sum(qty[k] for k in ks if qty[k] > 0)
        v = led.get(mp, 0.0)
        for k in ks:
            share = (v * qty[k] / total_pos) if total_pos > 0 and qty[k] > 0 else 0.0
            mat = k[0]
            i = info.get(mat)
            if i is None:                                # left stock since: texts from the stored history
                t = hist['mats'].get(mat) or hist['mats'].get(mat.zfill(18)) or ['', '', '', '']
                top = max(dominant.get(mat, {}).items(), key=lambda kv: kv[1])[0] if dominant.get(mat) else ''
                i = info[mat] = {'product': mat, 'desc': t[0] or mat, 'group': (t[1] or '—'), 'ptype': t[2], 'uom': t[3], 'vc': 'gl:' + top if top else '', 'gl': top}
                if top:
                    vcmap['gl:' + top] = top
            seq += 1
            st, _, marked = k[4].partition('|')
            special = marked or (cur.get(k) or [0, '', ''])[1]
            rows.append({'ID': f'H{seq}', 'Product': i['product'], 'Plant': k[1], 'StorageLocation': k[2], 'Batch': k[3], 'InventoryStockType': st,
                         'InventorySpecialStockType': special, 'MaterialBaseUnit': i['uom'], 'ValuationClass': i['vc'], 'ProductType': i['ptype'],
                         'MatlWrhsStkQtyInMatlBaseUnit': str(qty[k]), 'StockValueInCCCrcy': str(round(share)), 'StockValueInDisplayCurrency': str(round(share / rate, 2) if rate else 0),
                         'ProductDescription': i['desc'], 'ProductGroup': i['group'], 'PlantName': plantn.get(k[1], ''), 'StorageLocationName': slocn.get(k[2], '')})
    out = live.assemble(rows, {}, asof, group_names, loc_names, plant_names, gl=(vcmap, {a: round(b) for a, b in bal.items()}))
    out['src'] = 'S/4HANA Public Cloud · rebuilt for this day from material documents and ledger postings'
    out['quality'] = {**out['quality'], 'reconstructed': True, 'ledgerUnallocatedRwf': round(unallocated), 'negativeQtyLines': sum(1 for l in out['lines'] if l[5] < 0)}
    return out


def raw_total(raw, col):
    return sum(a[col] for a in raw['mats'])
