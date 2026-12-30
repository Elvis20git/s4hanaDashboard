"""Inventory source: the live S/4HANA stock read (read-only GETs, nothing else — never a spreadsheet).

  YY1_AIF_STOCK_VALUE_CDS  YY1_AIF_STOCK_VALUE(P_DisplayCurrency='USD')/Results   one row per material / plant / storage location / batch /
                           stock type, with the quantity, the value in USD (display currency) and in RWF (company-code currency)
  API_PRODUCT_SRV          A_ProductDescription (EN) and A_Product.ProductGroup — only when the view does not carry them itself

Names (decided from the view's own $metadata, so the SAP change needs no code change):
  fields the view may expose   PlantName, StorageLocationName, ProductGroup, ProductGroupName, ProductDescription
  priority per name            view field -> backend/config/inventory_labels.json -> the code
  The Plant and Product-group APIs answer 403 for this user, which is why the names have to travel through the view.

Rules (decisions, not accidents):
  * The view returns every key (ID) twice: identical in every exposed field except the two value fields (one copy 0, one the real value).
    The cause is a join inside the view that exposes no discriminator (open SAP-side change, docs/handover/PROMPT_INVENTORY.md). Until it is
    fixed one row per key is kept — the one with the larger absolute value, NEVER summed. A key whose copies are all zero is kept with value 0
    and its quantity (non-valuated, by-product and spare parts are real stock). Every trigger is counted and reported (`quality`).
  * GL account: SAP's account determination is not readable through the API, so each valuation class is tied to the stock account that
    carries its journal postings: the `13*` account (ledger 0L, company 2000) with the largest absolute amount posted on products of that class
    (YY1_AIF_JOURNAL_REV, `Product` + `GLAccount`). Overrides: backend/config/inventory_labels.json {"glAccounts": {"<class>": "<account>"}}.
    A material takes the account of its valuation class (also while in transit). A class with no postings (non-valuated) has no account.
  * Category follows the SAP material type: ROH raw materials, VERP packaging, FERT finished goods, ERSA spare parts, ZPIP / ZBYP / UNBW other.
    Stock in transit is its own category, "Goods in transit", counted once and not in raw materials: stock type 06 (between plants) and stock
    type 10 (purchases received with movement 107 that have not arrived yet: 109 releases them), and any stock type with special stock T (sold,
    on the way to the customer: movement 687).
"""
import json
import re

from .. import sap
from ..config import CONFIG_DIR

CATEGORY_OF_TYPE = {'ROH': 'RM', 'VERP': 'PKG', 'FERT': 'FG', 'ERSA': 'SPR', 'ZPIP': 'OTH', 'ZBYP': 'OTH', 'UNBW': 'OTH'}
STOCK_TYPES = {'01': 'Unrestricted', '02': 'Quality inspection', '06': 'In transit', '07': 'Blocked', '10': 'In transit (purchases)'}
TRANSIT_FLOW = {'06': 'transfer', '10': 'in'}          # transit stock type -> direction (purchases are 'in', sales 'out')
SALES_SPECIAL = 'T'                                    # special stock indicator of stock in transit to a customer, whatever the stock type


def line_flow(stock_type_name):
    """Direction of a snapshot line from its stock type text ('In transit', 'Unrestricted · special stock T', ...); None when it is not in transit."""
    name, _, special = stock_type_name.partition(' · special stock ')
    if special == SALES_SPECIAL:
        return 'out'
    return next((flow for code, flow in TRANSIT_FLOW.items() if STOCK_TYPES[code] == name), None)
ENTITY = "YY1_AIF_STOCK_VALUE(P_DisplayCurrency='USD')/Results"
NAME_FIELDS = ('PlantName', 'StorageLocationName', 'ProductGroup', 'ProductGroupName', 'ProductDescription')


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def _valued(r):
    return _num(r['StockValueInDisplayCurrency']) != 0 or _num(r['StockValueInCCCrcy']) != 0


def dedupe(rows):
    """One row per key (ID), never summed: the copy with the larger absolute value (USD, then RWF); a tie keeps the first.
    Returns (rows in first-seen order, quality counters)."""
    best, n, seen = {}, {}, []
    for r in rows:
        k = r['ID']
        n[k] = n.get(k, 0) + 1
        score = (abs(_num(r['StockValueInDisplayCurrency'])), abs(_num(r['StockValueInCCCrcy'])))
        if k not in best:
            seen.append(k)
            best[k] = (score, r)
        elif score > best[k][0]:
            best[k] = (score, r)
    kept = [best[k][1] for k in seen]
    group = {}
    for r in rows:
        group.setdefault(r['ID'], []).append(r)
    twins = [k for k in seen if n[k] > 1]
    q = {'rows': len(rows), 'keys': len(seen), 'twinKeys': len(twins), 'droppedRows': len(rows) - len(seen),
         'bothZero': sum(1 for k in twins if not any(_valued(r) for r in group[k])),                # kept, at value 0
         'severalValued': sum(1 for k in twins if sum(1 for r in group[k] if _valued(r)) > 1),      # would be a different problem: largest kept, not summed
         'zeroValueLines': sum(1 for r in kept if not _valued(r))}
    return kept, q


def labels():
    """backend/config/inventory_labels.json — {"groups": {}, "locations": {}, "plants": {}} — the fallback when the view has no names."""
    try:
        d = json.loads((CONFIG_DIR / 'inventory_labels.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        d = {}
    return d.get('groups') or {}, d.get('locations') or {}, d.get('plants') or {}


def gl_labels():
    """{"glAccounts": {class: account}, "glNames": {account: name}} from the same optional file."""
    try:
        d = json.loads((CONFIG_DIR / 'inventory_labels.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        d = {}
    return d.get('glAccounts') or {}, d.get('glNames') or {}


def read_journal(with_dates=False):
    """Stock-account postings (ledger 0L, company 2000, accounts 13*), about 8,000 lines, ~17 s. Raises sap.SapError."""
    return sap.get_all('journal', 'YY1_AIF_JOURNAL_REV', {'$filter': "Ledger eq '0L' and CompanyCode eq '2000' and startswith(GLAccount,'13')",
                                                       '$select': 'GLAccount,AmountInCompanyCodeCurrency,Product' + (',Plant,PostingDate' if with_dates else '')})


def _name(*options):
    return next((str(o).strip() for o in options if o and str(o).strip()), '')


def derive_gl(rows, journal, override=None):
    """Valuation class -> stock G/L account, and the ledger balance of each such account. Pure.
    rows: stock rows (Product, ValuationClass); journal: lines with GLAccount, Product, AmountInCompanyCodeCurrency (accounts 13*)."""
    cls = {r['Product']: r.get('ValuationClass') or '' for r in rows}
    weight, balance = {}, {}
    for j in journal:
        a, amt = j['GLAccount'], _num(j['AmountInCompanyCodeCurrency'])
        balance[a] = balance.get(a, 0.0) + amt
        c = cls.get(j.get('Product') or '')
        if c:
            w = weight.setdefault(c, {})
            w[a] = w.get(a, 0.0) + abs(amt)
    mapping = {c: max(w.items(), key=lambda kv: (kv[1], kv[0]))[0] for c, w in weight.items()}
    mapping.update({str(k): str(v) for k, v in (override or {}).items()})
    return mapping, {a: round(balance.get(a, 0.0)) for a in set(mapping.values())}


def assemble(rows, desc, asof, group_names=None, loc_names=None, plant_names=None, gl=None):
    """Raw SAP rows + product texts -> the compact snapshot (see snapshots.py). Pure: no network. A name comes from the row (the view), else the
    label file, else the code."""
    group_names, loc_names, plant_names = group_names or {}, loc_names or {}, plant_names or {}
    kept, quality = dedupe(rows)
    gl_map, gl_bal = (gl or ({}, {}))
    mats, lines, order = {}, [], []
    for r in kept:
        qty, usd, rwf = _num(r['MatlWrhsStkQtyInMatlBaseUnit']), _num(r['StockValueInDisplayCurrency']), _num(r['StockValueInCCCrcy'])
        code, st, loc, special = r['Product'].lstrip('0') or r['Product'], r['InventoryStockType'], r['StorageLocation'], r.get('InventorySpecialStockType') or ''
        cat = 'GIT' if st in TRANSIT_FLOW or special == SALES_SPECIAL else CATEGORY_OF_TYPE.get(r['ProductType'], 'OTH')
        key = (cat, r['Product'], r['MaterialBaseUnit'])
        if key not in mats:
            d = desc.get(r['Product'], {})
            g = _name(r.get('ProductGroup'), d.get('grp')) or '—'
            gname = _name(r.get('ProductGroupName'), group_names.get(g))
            mats[key] = [cat, r['Product'], _name(r.get('ProductDescription'), d.get('desc'), code), (f'{g} · {gname}' if gname else g), r['ProductType'], r['MaterialBaseUnit'], 0.0, 0, 0.0, [],
                         r.get('ValuationClass') or '', gl_map.get(r.get('ValuationClass') or '', '')]
            order.append(key)
        m = mats[key]
        m[6] += qty; m[7] += round(rwf); m[8] += usd
        m[9].append(len(lines))
        stname = STOCK_TYPES.get(st, f'Stock type {st}') + (f' · special stock {special}' if special else '')
        lines.append([r['Plant'], loc, _name(r.get('StorageLocationName'), loc_names.get(loc)) if loc else '', r['Batch'], stname, qty, round(rwf), usd,
                      _name(r.get('PlantName'), plant_names.get(r['Plant']))])
    out = sorted((mats[k] for k in order), key=lambda m: -m[8])
    return {'asOf': asof, 'src': 'S/4HANA Public Cloud · YY1_AIF_STOCK_VALUE_CDS (live read)', 'mats': out, 'lines': lines, 'quality': quality, 'glBalances': gl_bal}


def view_fields():
    """The properties the stock view exposes (read from its own $metadata)."""
    m = sap.metadata('stockValue')
    et = re.search(r'<EntityType Name="YY1_AIF_STOCK_VALUEResult[^"]*"[^>]*>(.*?)</EntityType>', m, re.S)
    return set(re.findall(r'<Property Name="([^"]+)"', et.group(1))) if et else set()


def fetch(asof, log=None):
    """Read the live stock (and, only if the view lacks them, the material texts) from SAP. Raises sap.SapError."""
    fields = view_fields()
    rows = sap.get_all('stockValue', ENTITY)
    desc = {}
    if not {'ProductDescription', 'ProductGroup'} <= fields:
        mats = sorted({r['Product'] for r in rows})
        for n in sap.get_by_keys('product', 'A_ProductDescription', 'Product', mats, params={'$filter': "Language eq 'EN'", '$select': 'Product,ProductDescription'}):
            desc.setdefault(n['Product'], {})['desc'] = (n.get('ProductDescription') or '').strip()
        for g in sap.get_by_keys('product', 'A_Product', 'Product', mats, params={'$select': 'Product,ProductGroup'}):
            desc.setdefault(g['Product'], {})['grp'] = g.get('ProductGroup')
    gn, ln, pn = labels()
    override, names = gl_labels()
    try:
        journal = read_journal()
    except sap.SapError as e:                       # no journal: the stock is still shown, only the GL account is missing
        journal = []
        if log:
            log(f'inventory GL accounts not derived: {e}')
    raw = assemble(rows, desc, asof, gn, ln, pn, gl=derive_gl(dedupe(rows)[0], journal, override))
    raw['glNames'] = names
    raw['quality']['viewFields'] = sorted(fields & set(NAME_FIELDS))
    if log:
        q = raw['quality']
        log(f"inventory read {asof}: {q['rows']} rows -> {q['keys']} lines · duplicate rows ignored {q['droppedRows']} · zero-value lines kept {q['zeroValueLines']}"
            + (f" · WARNING {q['severalValued']} key(s) with several valued copies" if q['severalValued'] else ''))
    return raw
