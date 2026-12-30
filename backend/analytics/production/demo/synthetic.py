"""Synthetic, deterministic, SAP-SHAPED raw records for the offline presentation (no real customer, cost or order figure).

The records have exactly the shape the real SAP reads return (A_ProcessOrder_2, A_ProcessOrderItem_2, A_ProcessOrderStatus_2, ProcOrdConf2,
A_ProcessOrderComponent_2, A_MaterialDocumentItem, YY1_AIF_JOURNAL_REV, YY1_AIF_ORDER_BATCH, A_ProductDescription); they are fed through the REAL
pipeline (production.build.assemble -> metrics -> breakdown), so every total ties exactly as in the live app.

Edge cases that are generated on purpose, so every flag and screen shows up: an open current month, REL / CRTD orders in closed months (the "!" flags,
not TECO / not delivered), closed-empty orders, partial deliveries, orders planned in one month and delivered in the next, returns (262) and a
cancelled + reversed + re-posted issue, finished goods issued for rework (G/L 544* / 5405* / 5409*, accounts without a name in SAP's report), the
goods-receipt credit at target cost with a settlement row on 55100000 and the offset postings on 52070000 / 52570000.

Everything is driven by ONE `random.Random(seed)`: the same seed gives byte-identical records."""
import random
from datetime import date, datetime, timedelta, timezone

DEFAULT_SEED = 20261125
TODAY = '2026-11-25'                 # the demo's "today" (Kigali): November is the open month
PERIOD_FROM = '2025-09-01'           # 15 months: Sep 2025 .. Nov 2026
PLANT = '2001'

# finished goods: (material, description, kg per pack, typical order kg)
PRODUCTS = [
    ('11000001', 'Commercial Infant Blend 1kg', 1, (6000, 16000)),
    ('11000002', 'Commercial Mother Blend 1kg', 1, (6000, 14000)),
    ('11000011', 'WFP Fortified blend A 15kg', 15, (20000, 70000)),
    ('11000012', 'WFP Fortified blend B 25kg', 25, (20000, 80000)),
    ('11000021', 'MoH Fortified blend A 18kg', 18, (30000, 120000)),
    ('11000022', 'MoH Fortified blend B 18kg', 18, (30000, 110000)),
    ('11000031', 'Tender Fortified blend C 10kg', 10, (12000, 50000)),
    ('11000041', 'Fortified blend D 5kg', 5, (8000, 30000)),
]
WEIGHTS = [4, 3, 14, 10, 18, 14, 8, 5]
RAW = [('21000001', 'Raw material R1', 0.31), ('21000002', 'Raw material R2', 0.44), ('21000003', 'Raw material R3', 0.62), ('21000004', 'Raw material R4', 0.98),
       ('21000005', 'Raw material R5', 1.55), ('21000006', 'Raw material R6', 3.4)]
PACK = [('31000001', 'Packaging P1 (bag)', 0.085), ('31000002', 'Packaging P2 (carton)', 0.42), ('31000003', 'Packaging P3 (film)', 0.021)]
BYPRODUCT = ('13000001', 'By-product X')
RECIPES = {   # raw-material fractions of the order quantity (sum 0.95) and packs per order kg
    'a': [('21000001', .50), ('21000002', .27), ('21000004', .10), ('21000006', .08)],
    'b': [('21000001', .44), ('21000003', .31), ('21000005', .12), ('21000006', .08)],
}
GL_RAW, GL_PACK, GL_ACT, GL_RECEIPT, GL_REWORK = '51100000', '51500000', '94301000', '55100000', '54400000'
STATUS_CODES = {'TECO': ['PRT', 'CNF', 'DLV', 'REL', 'TECO'], 'REL': ['PRT', 'CNF', 'REL'], 'RELDLV': ['PRT', 'CNF', 'DLV', 'REL'], 'CRTD': ['CRTD']}


def _odata(d):
    """ISO date -> the /Date(ms)/ string SAP's OData v2 returns."""
    y, m, dd = (int(x) for x in d.split('-'))
    return f'/Date({int(datetime(y, m, dd, tzinfo=timezone.utc).timestamp() * 1000)})/'


def _iso(d):
    return d.isoformat()


def _months(frm, today):
    y, m = int(frm[:4]), int(frm[5:7])
    ey, em = int(today[:4]), int(today[5:7])
    while (y, m) <= (ey, em):
        yield y, m
        m += 1
        if m > 12:
            y, m = y + 1, 1


def generate(seed=DEFAULT_SEED, today=TODAY, frm=PERIOD_FROM):
    """-> the raw records: {'orders', 'items', 'statuses', 'confirmations', 'components', 'matdocs', 'journal', 'batches', 'products'}."""
    rng = random.Random(seed)
    price = {m: p for m, _, p in RAW}
    price.update({m: p for m, _, p in PACK})
    raw = {k: [] for k in ('orders', 'items', 'statuses', 'confirmations', 'components', 'matdocs', 'journal', 'batches', 'products')}
    for m, d, *_ in PRODUCTS:
        raw['products'].append({'Product': m, 'ProductDescription': d})
    for m, d, _ in RAW + PACK:
        raw['products'].append({'Product': m, 'ProductDescription': d})
    raw['products'].append({'Product': BYPRODUCT[0], 'ProductDescription': BYPRODUCT[1]})
    # a few raw-material orders of the excluded grain plant, so the "excluded" count is realistic (never reported)
    raw['orders'].append({'ManufacturingOrder': '1000001', 'Material': '21000001', 'ProductionPlant': '2002', 'ManufacturingOrderType': 'ZMTS', 'TotalQuantity': '50000.000',
                          'MfgOrderPlannedStartDate': _odata('2025-09-03'), 'MfgOrderPlannedEndDate': _odata('2025-09-04'), 'ProductionVersion': '0001'})

    next_order, next_mdoc, next_acc = 1000002, 4900000100, 100000100
    today_d = date.fromisoformat(today)
    cur_ym = (today_d.year, today_d.month)
    for (y, mo) in _months(frm, today):
        is_open = (y, mo) == cur_ym
        n = rng.randint(7, 11) if is_open else rng.randint(19, 26)
        rate = 1350 + 100 * (((y - 2025) * 12 + mo - 9) / 14.0)          # RWF per USD, drifting up over the period
        last = (date(y + (mo == 12), mo % 12 + 1, 1) - timedelta(days=1)).day
        for _ in range(n):
            oid = str(next_order)
            next_order += 1
            pi = rng.choices(range(len(PRODUCTS)), weights=WEIGHTS)[0]
            mat, desc, pack_kg, (lo, hi) = PRODUCTS[pi]
            pq = float(round(rng.uniform(lo, hi) / 500) * 500)
            end = date(y, mo, rng.randint(1, min(last, today_d.day if is_open else last)))
            start = end - timedelta(days=rng.randint(1, 3))
            roll = rng.random()
            # outcome: delivered fully / partly / not at all; and the status it ends in
            if is_open:
                kind = rng.choices(['delivered', 'partial', 'none'], weights=[45, 30, 25])[0]
            else:
                kind = rng.choices(['delivered', 'partial', 'none'], weights=[93, 4, 3])[0]
            if kind == 'delivered':
                aq = float(round(pq * rng.uniform(0.92, 1.04) / 10) * 10)
            elif kind == 'partial':
                aq = float(round(pq * rng.uniform(0.35, 0.8) / 10) * 10)
            else:
                aq = 0.0
            delivery = end + timedelta(days=rng.randint(-1, 4)) if aq else None
            if delivery and delivery > today_d:
                delivery = today_d
            if is_open:
                st = 'REL' if aq else rng.choice(['CRTD', 'REL'])
            elif aq and kind == 'delivered':
                st = 'TECO' if roll > 0.035 else 'RELDLV'               # a few delivered orders were never technically completed
            elif aq:
                st = 'TECO' if roll > 0.3 else 'REL'                    # partial delivery: some left open (not fully delivered)
            else:
                st = 'TECO' if roll > 0.7 else rng.choice(['CRTD', 'REL'])      # closed-empty (cancelled) or never released
            codes = STATUS_CODES[st]
            raw['orders'].append({'ManufacturingOrder': oid, 'Material': mat, 'ProductionPlant': PLANT, 'ManufacturingOrderType': 'ZMTS', 'TotalQuantity': f'{pq:.3f}',
                                  'MfgOrderPlannedStartDate': _odata(_iso(start)), 'MfgOrderPlannedEndDate': _odata(_iso(end)), 'ProductionVersion': '0001'})
            raw['items'].append({'ManufacturingOrder': oid, 'MfgOrderItemGoodsReceiptQty': f'{aq:.3f}',
                                 'MfgOrderItemActualDeliveryDate': _odata(_iso(delivery)) if delivery else None})
            for c in codes:
                raw['statuses'].append({'ManufacturingOrder': oid, 'StatusShortName': c, 'IsUserStatus': False})
            raw['statuses'].append({'ManufacturingOrder': oid, 'StatusShortName': 'Z001', 'IsUserStatus': True})
            if aq or 'CNF' in codes:
                raw['confirmations'].append({'OrderID': oid, 'ConfirmedExecutionStartDate': _odata(_iso(start + timedelta(days=rng.randint(0, 1)))), 'PostingDate': _odata(_iso(start)),
                                             'IsReversed': False, 'IsReversal': False})
            if not aq and st in ('CRTD',):
                continue
            recipe = RECIPES['a' if pi % 2 == 0 else 'b']
            packs = [('31000001', 1.0 / pack_kg), ('31000002', 1.0 / (pack_kg * 12)), ('31000003', 0.06 / max(pack_kg, 1))]
            comps = [(m, q, 'KG') for m, q in recipe] + [(m, q, 'PC') for m, q in packs]
            f = (aq / pq) if pq else 0.0
            used = []
            for m, q, unit in comps:
                rq = round(pq * q, 3)
                fixed = m == '21000006'                                    # the premix is lot-size fixed
                base = rq if fixed else rq * f
                qty = round(base * rng.uniform(0.985, 1.06), 3) if aq else 0.0
                used.append((m, unit, rq, qty, fixed))
                raw['components'].append({'ManufacturingOrder': oid, 'Material': m, 'GoodsMovementType': '261', 'BaseUnit': unit, 'RequiredQuantity': f'{rq:.3f}',
                                          'WithdrawnQuantity': f'{qty:.3f}', 'QuantityIsFixed': fixed})
            by_q = round(pq * 0.02, 3)
            raw['components'].append({'ManufacturingOrder': oid, 'Material': BYPRODUCT[0], 'GoodsMovementType': '531', 'BaseUnit': 'KG', 'RequiredQuantity': f'{by_q:.3f}',
                                      'WithdrawnQuantity': '0.000', 'QuantityIsFixed': False})
            if not aq:
                continue

            def md(mtype, material, qty, gl, d, batch='', cancelled=False, reversal=False, unit='KG'):
                nonlocal next_mdoc
                next_mdoc += 1
                raw['matdocs'].append({'MaterialDocument': str(next_mdoc), 'MaterialDocumentItem': '1', 'MaterialDocumentYear': d[:4], 'GoodsMovementType': mtype, 'Material': material,
                                       'QuantityInBaseUnit': f'{qty:.3f}', 'MaterialBaseUnit': unit, 'GLAccount': gl, 'Batch': batch, 'GoodsMovementIsCancelled': cancelled,
                                       'ReversedMaterialDocument': str(next_mdoc - 1) if reversal else '', 'ManufacturingOrder': oid,
                                       'to_MaterialDocumentHeader': {'PostingDate': _odata(d)}})

            def jl(gl, ref, product, qty, usd, d, unit='', dc=None):
                nonlocal next_acc
                next_acc += 1
                raw['journal'].append({'OrderID': oid, 'GLAccount': gl, 'Product': product, 'Quantity': f'{qty:.3f}', 'BaseUnit': unit, 'ReferenceDocumentType': ref,
                                       'AccountingDocument': str(next_acc), 'LedgerGLLineItem': f'{len(raw["journal"]) % 999 + 1:06d}', 'PostingDate': _odata(d), 'Plant': PLANT,
                                       'DebitCreditCode': dc or ('S' if usd >= 0 else 'H'), 'AmountInGlobalCurrency': f'{usd:.2f}', 'GlobalCurrency': 'USD',
                                       'AmountInCompanyCodeCurrency': f'{round(usd * rate):d}', 'CompanyCodeCurrency': 'RWF'})
            dl = _iso(delivery)
            issue_d = _iso(max(start, delivery - timedelta(days=2)))
            debit_total, target_total = 0.0, 0.0
            reversed_comp = rng.random() < 0.10                              # a cancelled issue, its reversal and the re-posting
            return_comp = rng.random() < 0.08                                # a partial return (262) without cancelling the original
            for i, (m, unit, rq, qty, fixed) in enumerate(used):
                if not qty:
                    continue
                gl = GL_PACK if m.startswith('31') else GL_RAW
                p = price[m] * rng.uniform(0.97, 1.05)
                if reversed_comp and i == 1:
                    md('261', m, qty * 0.5, gl, issue_d, cancelled=True, unit=unit)
                    md('262', m, qty * 0.5, gl, issue_d, reversal=True, unit=unit)
                    jl(gl, 'MKPF', m, qty * 0.5, qty * 0.5 * p, issue_d, unit)
                    jl(gl, 'MKPF', m, -qty * 0.5, -qty * 0.5 * p, issue_d, unit, 'H')
                    debit_total += 0
                md('261', m, qty, gl, issue_d, unit=unit)
                jl(gl, 'MKPF', m, qty, qty * p, issue_d, unit)
                debit_total += qty * p
                target_total += (rq if fixed else rq * f) * p
                if return_comp and i == 0:
                    rq_ = round(qty * 0.04, 3)
                    md('262', m, rq_, gl, dl, reversal=True, unit=unit)
                    jl(gl, 'MKPF', m, -rq_, -rq_ * p, dl, unit, 'H')
                    debit_total -= rq_ * p
            if rng.random() < 0.07:                                          # rework: a finished good of another SKU issued to this order
                rw_m = PRODUCTS[(pi + 2) % len(PRODUCTS)][0]
                rw_q = float(round(rng.uniform(150, 1500)))
                gl = rng.choice([GL_REWORK, GL_REWORK, '54053000', '54093000'])
                md('261', rw_m, rw_q, gl, issue_d)
                jl(gl, 'MKPF', rw_m, rw_q, rw_q * 1.35, issue_d, 'KG')
                debit_total += rw_q * 1.35
            act_usd = aq * rng.uniform(0.038, 0.052)                         # activities / overhead: two confirmation lines (activity types)
            jl(GL_ACT, 'AFRU', '', aq * 1.0005, act_usd * 0.86, dl, 'KG')
            jl(GL_ACT, 'AFRU', '', aq * 1.0005, act_usd * 0.14, dl, 'KG')
            debit_total += act_usd
            target_total += act_usd
            # receipt: the finished good is credited at the target cost of the debits, the by-product at a small value
            by_q_act = round(aq * 0.02 * rng.uniform(0.5, 1.4), 3)
            fg_credit = -round(target_total * 0.97, 2)
            by_credit = -round(by_q_act * 0.3, 2)
            batch = f"FB{PRODUCTS[pi][0][-2:]}{str(y)[2:]}{mo:02d}-{rng.randint(1, 9):02d}"
            batch2 = f"{batch}B" if aq > 25000 else None
            qa = round(aq * (0.6 if batch2 else 1.0), 3)
            md('101', mat, qa, GL_RECEIPT, dl, batch=batch)
            jl(GL_RECEIPT, 'MKPF', mat, -qa, fg_credit * (qa / aq), dl, 'KG')
            raw['batches'].append({'ManufacturingOrder': oid, 'Batch': batch, 'QuantityInBaseUnit': f'{qa:.3f}', 'PostingDate': _odata(dl), 'GoodsMovementIsCancelled': False, 'GoodsMovementType': '101'})
            if batch2:
                md('101', mat, round(aq - qa, 3), GL_RECEIPT, dl, batch=batch2)
                jl(GL_RECEIPT, 'MKPF', mat, -(aq - qa), fg_credit * ((aq - qa) / aq), dl, 'KG')
                raw['batches'].append({'ManufacturingOrder': oid, 'Batch': batch2, 'QuantityInBaseUnit': f'{round(aq - qa, 3):.3f}', 'PostingDate': _odata(dl),
                                       'GoodsMovementIsCancelled': False, 'GoodsMovementType': '101'})
            md('531', BYPRODUCT[0], by_q_act, GL_RECEIPT, dl, batch='')
            jl(GL_RECEIPT, 'MKPF', BYPRODUCT[0], -by_q_act, by_credit, dl, 'KG')
            if rng.random() < 0.12:
                md('321', mat, round(aq * 0.05, 3), '', dl)                  # a stock transfer: no cost posted
            if st in ('TECO', 'RELDLV'):                                     # settled: the difference is posted on 55100000 and offset on 52070000 / 52570000
                residual = debit_total + fg_credit + by_credit
                jl(GL_RECEIPT, 'EBWP', '', 0.0, -round(residual, 2), dl, '')
                jl('52070000', 'EBWP', '', 0.0, round(debit_total, 2), dl, '')
                jl('52570000', 'EBWP', '', 0.0, -round(debit_total - residual, 2), dl, '')
    return raw
