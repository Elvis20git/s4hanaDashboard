"""Production "Break down a number": levels tie to each other and to the module's KPIs; month assignment; reversals; the calculated target cost
and its sign convention; the SAP-style Cost details tree; orders with no cost / components; permissions. No network: SAP rows are plain dicts.
python backend/manage.py test analytics"""
import os

os.environ.setdefault('AIF_NO_WARMUP', '1')

from datetime import datetime, timezone  # noqa: E402

from django.test import Client, SimpleTestCase, TestCase, override_settings  # noqa: E402

from . import sap  # noqa: E402
from .periods import effective_cfg  # noqa: E402
from .production import breakdown, metrics, rules, targets  # noqa: E402
from .state import state  # noqa: E402
from .tests_auth import login, make  # noqa: E402
from .tests_production import order  # noqa: E402

NOW = datetime(2026, 11, 19, 8, 0, tzinfo=timezone.utc)      # Kigali 19 Nov 2026: October is the last closed month, November is open
CFG = effective_cfg({})


def dataset(target=None):
    orders = [
        order('A', bf='2026-01-20', pq=1000, aq=900, af='2026-02-03', ac=1500.0, tc=1400.0),            # planned in Jan, delivered in Feb (straddles)
        order('B', bf='2026-02-10', pq=2000, aq=2000, ac=3000.0, tc=3100.0),                              # no delivery date: counted on the finish date
        order('C', bf='2026-03-01', pq=800, aq=0, st='TECO'),                                             # closed without output: not in plan
        order('D', bf='2026-03-05', pq=500, aq=500),                                                      # delivered, no cost posted
        order('E', bf='2026-11-10', pq=700, aq=0, st='REL'),                                              # November is open
        order('F', m='11000001', d='Commercial Infant 1kg - Nootri Toto', bf='2026-02-15', pq=100, aq=100, ac=200.0),
    ]
    return {'from': '2025-07-01', 'asOf': '2026-11-19', 'builtAt': 'x', 'orders': orders, 'counts': {'orders': len(orders), 'excluded': 0},
            'targetCost': target or targets.CALCULATED}


def ytd(**q):
    return breakdown.ytd(dataset(), q, now=NOW, cfg=CFG)


class LevelOneTests(SimpleTestCase):
    def test_total_equals_the_module_kpis_for_the_same_range(self):
        y = ytd()
        k = metrics.kpis(dataset()['orders'], {'from': '2026-01-01', 'to': '2026-10-31'})
        for f in ('plan', 'act', 'value', 'orders', 'costedQty'):
            self.assertEqual(y['total'][f], k[f], f)
        self.assertEqual(y['total']['target'], k['target']['target'])
        self.assertEqual(y['window']['rep'], {'from': '2026-01-01', 'to': '2026-10-31'})

    def test_months_add_up_and_the_open_month_is_flagged_not_counted(self):
        y = ytd()
        self.assertEqual([m['ym'] for m in y['months']][:3], ['2026-01', '2026-02', '2026-03'])
        self.assertEqual(y['months'][-1]['ym'], '2026-10')
        self.assertTrue(y['checks']['ok'])
        for f in ('plan', 'act', 'value'):
            self.assertAlmostEqual(sum(m[f] for m in y['months']), y['total'][f])
        self.assertEqual([m['ym'] for m in y['openMonths']], ['2026-11'])
        self.assertTrue(y['openMonths'][0]['open'])
        self.assertEqual(y['openMonths'][0]['plan'], 700)
        self.assertNotEqual(y['total']['plan'], y['total']['plan'] + 700)
        self.assertNotIn('2026-11', [m['ym'] for m in y['months']])

    def test_straddling_orders_are_explained_not_hidden(self):
        y = ytd()
        self.assertEqual(y['checks']['orders']['straddling'], 1)
        self.assertEqual(y['checks']['orders']['sumOfMonths'] - y['checks']['orders']['distinct'], 1)
        self.assertEqual((y['months'][0]['plan'], y['months'][0]['act']), (1000, 0))
        self.assertEqual(y['months'][1]['act'], 900 + 2000 + 100)

    def test_closed_empty_order_not_in_plan_and_no_cost_left_out_of_cost_per_mt(self):
        mar = next(m for m in ytd()['months'] if m['ym'] == '2026-03')
        self.assertEqual((mar['plan'], mar['noCost']), (500, 1))             # C (800 kg, closed without output) is excluded from plan
        self.assertIsNone(mar['valuePerMt'])

    def test_channel_rows_for_the_card_and_scope_filter(self):
        y = ytd()
        self.assertEqual(y['byChannel']['B2C']['ytd']['act'], 100)
        self.assertEqual(y['byChannel']['B2B']['ytd']['act'] + 100, y['total']['act'])
        self.assertEqual(ytd(scope='B2C')['total']['act'], 100)

    def test_nothing_closed_in_the_year(self):
        y = breakdown.ytd(dataset(), {'year': '2027'}, now=NOW, cfg=CFG)
        self.assertIsNone(y['total'])
        self.assertEqual(y['months'], [])


class LevelTwoTests(SimpleTestCase):
    def month(self, ym, **q):
        return breakdown.month(dataset(), ym, q, now=NOW, cfg=CFG)

    def test_totals_equal_the_level_one_row(self):
        for m in ytd()['months']:
            r = self.month(m['ym'])
            self.assertTrue(r['checks']['ok'], m['ym'])
            for f in ('plan', 'act', 'orders'):
                self.assertEqual(r['totals'][f], m[f], (m['ym'], f))
            self.assertAlmostEqual(r['totals']['value'], m['value'], msg=m['ym'])
            self.assertEqual(r['totals']['target'], m['target'], m['ym'])
            self.assertEqual(r['totals']['variance'], m['variance'], m['ym'])

    def test_month_assignment_by_plan_and_delivery_date(self):
        jan, feb = self.month('2026-01'), self.month('2026-02')
        a_jan = next(r for r in jan['rows'] if r['o'] == 'A')
        a_feb = next(r for r in feb['rows'] if r['o'] == 'A')
        self.assertEqual((a_jan['countedBy'], a_jan['plan'], a_jan['act'], a_jan['value'], a_jan['target']), ('plan', 1000, 0, None, None))
        self.assertEqual((a_feb['countedBy'], a_feb['plan'], a_feb['act'], a_feb['value'], a_feb['target']), ('delivery', 0, 900, 1500.0, 1400.0))
        b = next(r for r in feb['rows'] if r['o'] == 'B')
        self.assertEqual((b['countedBy'], b['deliveryDate']), ('both', '2026-02-10'))     # no delivery date: the finish date places both

    def test_variance_sign_positive_means_actual_above_target(self):
        feb = self.month('2026-02')
        a = next(r for r in feb['rows'] if r['o'] == 'A')       # actual 1500 > target 1400
        b = next(r for r in feb['rows'] if r['o'] == 'B')       # actual 3000 < target 3100
        self.assertEqual(a['variance'], 100.0)
        self.assertEqual(b['variance'], -100.0)
        self.assertEqual(feb['totals']['variance'], 0.0)

    def test_order_without_cost_is_flagged_and_open_month_listed(self):
        d = next(r for r in self.month('2026-03')['rows'] if r['o'] == 'D')
        self.assertTrue(d['noCost'])
        self.assertIsNone(d['value'])
        r = self.month('2026-11')
        self.assertTrue(r['open'])
        self.assertEqual([x['o'] for x in r['rows']], ['E'])


class CalculatedTargetTests(SimpleTestCase):
    COMPS = [{'m': 'M1', 'u': 'KG', 'rq': 100.0, 'wd': 0, 'fx': False}, {'m': 'M2', 'u': 'KG', 'rq': 10.0, 'wd': 0, 'fx': True},
             {'m': 'M3', 'u': 'KG', 'rq': 5.0, 'wd': 0, 'fx': False}]

    def o(self, **kw):
        base = order('T', pq=1000, aq=500, ac=380.0, bf='2026-02-10')
        base.update(comps=self.COMPS, cmat={'M1': [200.0, 55.0], 'M2': [80.0, 10.0]}, cact=100.0)       # M3: no cost posted
        base.update(kw)
        return base

    def test_target_scales_with_output_unless_lot_size_fixed(self):
        mt = targets.material_targets(self.COMPS, {'M1': [200.0, 55.0], 'M2': [80.0, 10.0]}, 0.5)
        self.assertEqual(mt['M1']['tq'], 50.0)                      # 100 x 0.5
        self.assertAlmostEqual(mt['M1']['tc'], 50.0 * 200 / 55)     # at the component's actual unit cost
        self.assertEqual(mt['M2']['tq'], 10.0)                      # fixed: not scaled
        self.assertIsNone(mt['M3']['tc'])                           # no cost posted, no price to value it at

    def test_total_is_materials_plus_activities_at_actual(self):
        self.assertAlmostEqual(targets.order_target(self.o()), round(50.0 * 200 / 55 + 80.0 + 100.0, 2))

    def test_no_delivery_no_plan_no_components_or_no_cost_gives_none_not_zero(self):
        for kw in ({'aq': 0}, {'pq': 0}, {'comps': []}, {'ac': None}):
            self.assertIsNone(targets.order_target(self.o(**kw)), kw)

    def test_provider_labels_the_result_calculated(self):
        rows = [self.o(), self.o(comps=[])]
        info = targets.provide(rows)
        self.assertTrue(info['available'] and info['estimate'])
        self.assertEqual(info['source'], 'calculated')
        self.assertIsNotNone(rows[0]['tc'])
        self.assertIsNone(rows[1]['tc'])
        self.assertFalse(targets.provide([self.o(comps=[])])['available'])


def mdoc(t, mat, qty, doc, item='1', gl='51100000', date='/Date(1770681600000)/', cancelled=False, reversal=False, unit='KG', batch=''):
    """One A_MaterialDocumentItem row as the API returns it (header posting date expanded)."""
    return {'MaterialDocument': doc, 'MaterialDocumentItem': item, 'MaterialDocumentYear': '2026', 'GoodsMovementType': t, 'Material': mat, 'QuantityInBaseUnit': str(qty),
            'MaterialBaseUnit': unit, 'GLAccount': gl, 'Batch': batch, 'GoodsMovementIsCancelled': cancelled, 'ReversedMaterialDocument': '4900000001' if reversal else '',
            'ManufacturingOrder': 'X', 'to_MaterialDocumentHeader': {'PostingDate': date}}


JOURNAL = [
    {'GLAccount': '51100000', 'Product': 'M1', 'AmountInGlobalCurrency': '700.00', 'Quantity': '70', 'ReferenceDocumentType': 'MKPF', 'DebitCreditCode': 'S', 'AccountingDocument': '10'},
    {'GLAccount': '51100000', 'Product': 'M1', 'AmountInGlobalCurrency': '-100.00', 'Quantity': '-10', 'ReferenceDocumentType': 'MKPF', 'DebitCreditCode': 'H', 'AccountingDocument': '11'},
    {'GLAccount': '51500000', 'Product': 'P1', 'AmountInGlobalCurrency': '50.00', 'Quantity': '5', 'ReferenceDocumentType': 'MKPF', 'DebitCreditCode': 'S', 'AccountingDocument': '12'},
    {'GLAccount': '94301000', 'Product': '', 'AmountInGlobalCurrency': '40.00', 'Quantity': '900', 'BaseUnit': 'KG', 'ReferenceDocumentType': 'AFRU', 'DebitCreditCode': 'S', 'AccountingDocument': '13'},
    {'GLAccount': '55100000', 'Product': 'FG', 'AmountInGlobalCurrency': '-720.00', 'Quantity': '-900', 'BaseUnit': 'KG', 'ReferenceDocumentType': 'MKPF', 'DebitCreditCode': 'H', 'AccountingDocument': '14'},
    {'GLAccount': '52070000', 'Product': '', 'AmountInGlobalCurrency': '30.00', 'Quantity': '0', 'ReferenceDocumentType': 'EBWP', 'DebitCreditCode': 'S', 'AccountingDocument': '15'},
]
COMPS = [
    {'Material': 'M1', 'GoodsMovementType': '261', 'BaseUnit': 'KG', 'RequiredQuantity': '50', 'WithdrawnQuantity': '70', 'QuantityIsFixed': False},      # SAP's field misses the unreserved return
    {'Material': 'P1', 'GoodsMovementType': '261', 'BaseUnit': 'PC', 'RequiredQuantity': '5', 'WithdrawnQuantity': '5', 'QuantityIsFixed': True},
    {'Material': 'M9', 'GoodsMovementType': '261', 'BaseUnit': 'KG', 'RequiredQuantity': '10', 'WithdrawnQuantity': '0', 'QuantityIsFixed': False},   # planned, never issued
    {'Material': 'BP', 'GoodsMovementType': '531', 'BaseUnit': 'KG', 'RequiredQuantity': '20', 'WithdrawnQuantity': '25', 'QuantityIsFixed': False},  # by-product
]
DOCS = [
    mdoc('101', 'FG', 900, '1', gl='55100000', batch='B1'),
    mdoc('261', 'M1', 70, '10'), mdoc('262', 'M1', 10, '11', reversal=True),          # 10 returned WITHOUT a reservation: SAP's WithdrawnQuantity (70) does not see it
    mdoc('261', 'P1', 5, '12', gl='51500000', unit='PC'),
    mdoc('531', 'BP', 25, '13', gl='55100000'),
    mdoc('321', 'FG', 123, '14'),                                                       # a transfer posting: not a production flow
]


class LevelThreeTests(SimpleTestCase):
    def detail(self, comps=COMPS, journal=JOURNAL, docs=None, ac=690.0, aq=900, info=None, avail=None):
        o = order('X', m='FG', pq=1000, aq=aq, ac=ac, bf='2026-02-10')
        return breakdown.assemble_order(o, comps, journal, DOCS if docs is None else docs, {'M1': 'Maize', 'FG': 'Finished'}, avail,
                                        targets.CALCULATED if info is None else info)

    def test_cost_equals_the_dataset_cost_and_components_split_correctly(self):
        r = self.detail()
        self.assertEqual(r['totals']['cost'], 690.0)             # 600 + 50 + 40; the 52* and 55* lines are not order cost
        self.assertTrue(r['checks']['costTies'])
        m1 = next(c for c in r['consumption'] if c['material'] == 'M1')
        self.assertEqual((m1['planned'], m1['actual'], m1['variance'], m1['cost']), (50, 60, 10, 600.0))
        self.assertEqual((m1['variancePct'], m1['description']), (20.0, 'Maize'))
        self.assertEqual({g['gl'] for g in r['glTable']}, {'51100000', '51500000', '94301000'})

    def test_actual_quantity_is_the_net_of_the_material_documents_not_sap_withdrawn_quantity(self):
        m1 = next(c for c in self.detail()['consumption'] if c['material'] == 'M1')
        self.assertEqual(m1['actual'], 60)                       # 261 70 - 262 10
        self.assertEqual(m1['withdrawn'], 70)                    # what SAP's reservation-based field says: shown, not used
        self.assertEqual(m1['qtySource'], 'material documents')
        self.assertEqual(m1['journalQty'], 60)
        self.assertTrue(self.detail()['checks']['qtyTiesJournal'])           # documents and journal agree
        self.assertEqual([(d['label'], d['qty']) for d in m1['docs']], [('Material document 261', 70), ('Material document 262', -10)])
        self.assertTrue(m1['docs'][1]['reversed'])               # the return is labelled as a reversal

    def test_issue_without_a_reservation_is_counted(self):
        docs = DOCS + [mdoc('261', 'M1', 30, '15')]                          # no reservation line covers it, SAP's withdrawn quantity ignores it
        journal = JOURNAL + [{'GLAccount': '51100000', 'Product': 'M1', 'AmountInGlobalCurrency': '300', 'Quantity': '30', 'ReferenceDocumentType': 'MKPF'}]
        r = self.detail(docs=docs, journal=journal, ac=990.0)
        self.assertEqual(next(c for c in r['consumption'] if c['material'] == 'M1')['actual'], 90)
        self.assertTrue(r['checks']['qtyTiesJournal'])

    def test_planned_not_issued_unplanned_and_by_products(self):
        r = self.detail(journal=JOURNAL + [{'GLAccount': '51100000', 'Product': 'Z7', 'AmountInGlobalCurrency': '10', 'Quantity': '1', 'ReferenceDocumentType': 'MKPF'}],
                        docs=DOCS + [mdoc('261', 'Z7', 1, '16')], ac=700.0)
        flags = {c['material']: c['flag'] for c in r['consumption']}
        self.assertEqual((flags['M9'], flags['Z7'], flags['M1']), ('not issued', 'unplanned', None))
        self.assertNotIn('BP', flags)                                        # by-product receipts are not consumption
        self.assertEqual([(b['material'], b['planned'], b['actual'], b['variance']) for b in r['byProducts']], [('BP', 20.0, 25, 5.0)])

    def test_a_component_on_several_reservation_lines_is_one_row_with_summed_plan(self):
        comps = COMPS + [dict(COMPS[0], RequiredQuantity='30', WithdrawnQuantity='0')]
        r = self.detail(comps=comps)
        rows = [c for c in r['consumption'] if c['material'] == 'M1']
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]['planned'], rows[0]['actual']), (80, 60))
        mt = targets.material_targets([{'m': 'M1', 'rq': 50.0, 'fx': False}, {'m': 'M1', 'rq': 30.0, 'fx': True}], {'M1': [600.0, 60.0]}, 0.9)
        self.assertAlmostEqual(mt['M1']['tq'], 50 * 0.9 + 30)                # scaled line + fixed line, summed
        self.assertAlmostEqual(mt['M1']['tc'], (50 * 0.9 + 30) * 10)

    def test_a_cancelled_original_and_its_reversal_net_to_zero_once(self):
        docs = [mdoc('101', 'FG', 900, '1', gl='55100000', cancelled=True),                              # the original receipt, now cancelled
                mdoc('102', 'FG', 900, '2', gl='55100000', reversal=True, date='/Date(1770768000000)/'),   # its reversal document
                mdoc('101', 'FG', 900, '3', gl='55100000', date='/Date(1770854400000)/')]                  # the receipt posted again
        out = self.detail(docs=docs)['output']
        self.assertEqual(out['received'], 900)                   # +900 - 900 + 900: nothing is subtracted twice, nothing is dropped twice
        self.assertEqual([(d['type'], d['reversed']) for d in out['documents']], [('101', True), ('102', True), ('101', False)])
        self.assertEqual((out['variance'], out['variancePct']), (-100, -10.0))
        self.assertEqual(out['lastReceipt'], '2026-02-12')       # the latest live 101
        self.assertEqual(out['source'], 'material documents 101 − 102')
        # the same pair on the consumption side (261 cancelled + 262 reversal)
        cons = self.detail(docs=[mdoc('261', 'M1', 28, '5', cancelled=True), mdoc('262', 'M1', 28, '6', reversal=True), mdoc('261', 'M1', 60, '7')])
        self.assertEqual(next(c for c in cons['consumption'] if c['material'] == 'M1')['actual'], 60)

    def test_documents_unavailable_falls_back_and_says_so(self):
        r = self.detail(avail={'matdocs': False}, docs=[])
        self.assertEqual(r['output']['received'], 900)
        self.assertIn('order item', r['output']['source'])
        m1 = next(c for c in r['consumption'] if c['material'] == 'M1')
        self.assertEqual((m1['actual'], m1['qtySource']), (70, 'component withdrawn quantity'))
        self.assertFalse(r['availability']['materialDocuments'])
        self.assertIn('could not be read', r['availability']['goodsIssueNote'])
        self.assertIsNone(r['checks']['qtyTiesJournal'])

    def test_order_with_no_cost_no_components_no_documents(self):
        o = order('Y', pq=500, aq=500, ac=None, bf='2026-03-05')
        r = breakdown.assemble_order(o, [], [], [], {}, {'components': False}, targets.CALCULATED)
        self.assertEqual((r['consumption'], r['totals']['cost'], r['consumptionDocuments']), ([], 0.0, []))
        self.assertIsNone(r['totals']['costPerMt'])
        self.assertTrue(r['checks']['costTies'])
        self.assertEqual(r['costDetails']['accounts'], [])
        self.assertEqual(r['output']['received'], 0)                         # no receipt documents: nothing invented (the item quantity is only the check)
        self.assertFalse(r['output']['tiesToItem'])

    def test_goods_issue_documents_listed_signed(self):
        d = self.detail()['consumptionDocuments']
        self.assertEqual([(x['doc'], x['type'], x['signed']) for x in d if x['material'] == 'M1'], [('10', '261', 70), ('11', '262', -10)])
        self.assertTrue(all(x['type'] in ('261', '262') for x in d))


class CostDetailsTests(SimpleTestCase):
    """The Cost details tree in SAP's layout (cost_tree.py): G/L account -> origin -> documents, plus the "Other postings" block."""
    def cd(self, **kw):
        return LevelThreeTests().detail(**kw)['costDetails']

    def acct(self, cd, gl, other=False):
        return next(a for a in (cd['other']['accounts'] if other else cd['accounts']) if a['gl'] == gl)

    def origin(self, cd, gl, product):
        return next(o for o in self.acct(cd, gl)['origins'] if o.get('product') == product)

    def test_level_one_is_one_row_per_gl_account_with_sap_names_and_the_unlisted_accounts_apart(self):
        cd = self.cd()
        self.assertEqual([a['gl'] for a in cd['accounts']], ['51100000', '51500000', '55100000', '94301000'])
        self.assertEqual(self.acct(cd, '51100000')['label'], 'G/L Account: 51100000 - Consptn Raw Mat')
        self.assertTrue(self.acct(cd, '55100000')['credit'])
        self.assertEqual([a['gl'] for a in cd['other']['accounts']], ['52070000'])                 # not in SAP's report: apart, never dropped
        a = self.acct(cd, '52070000', other=True)
        self.assertTrue(a['unmapped'])
        self.assertEqual(a['label'], 'G/L Account: 52070000 - (name not mapped)')

    def test_an_account_never_seen_still_appears_flagged_unmapped(self):
        j = JOURNAL + [{'GLAccount': '99999999', 'Product': '', 'AmountInGlobalCurrency': '5', 'AmountInCompanyCodeCurrency': '7000', 'Quantity': '0',
                        'ReferenceDocumentType': 'EBWI', 'DebitCreditCode': 'S', 'AccountingDocument': '99'}]
        r = LevelThreeTests().detail(journal=j)
        cd = r['costDetails']
        self.assertIn('99999999', [a['gl'] for a in cd['other']['accounts']])
        self.assertTrue(self.acct(cd, '99999999', other=True)['unmapped'])
        self.assertTrue(r['checks']['noOrphans'])
        self.assertEqual(cd['variancePostings'], 35.0)                                                # 30 + 5

    def test_a_cost_account_without_a_name_is_in_the_tree_and_flagged_unmapped(self):
        j = JOURNAL + [{'GLAccount': '54400000', 'Product': '11000033', 'AmountInGlobalCurrency': '10', 'Quantity': '2', 'ReferenceDocumentType': 'MKPF', 'DebitCreditCode': 'S', 'AccountingDocument': '21'}]
        cd = self.cd(journal=j, docs=DOCS + [mdoc('261', '11000033', 2, '21', gl='54400000')], ac=700.0)
        self.assertTrue(self.acct(cd, '54400000')['unmapped'])
        self.assertEqual(cd['debitSubtotal'], 700.0)

    def test_finished_goods_consumed_for_rework_are_grouped_and_labelled(self):
        j = JOURNAL + [{'GLAccount': '54400000', 'Product': '11000033', 'AmountInGlobalCurrency': '10', 'Quantity': '2', 'ReferenceDocumentType': 'MKPF', 'DebitCreditCode': 'S', 'AccountingDocument': '21'}]
        cd = self.cd(journal=j, docs=DOCS + [mdoc('261', '11000033', 2, '21', gl='54400000')], ac=700.0)
        o = self.origin(cd, '54400000', '11000033')
        self.assertTrue(o['rework'])
        self.assertEqual((o['basis'], o['targetCost'], o['costVariance'], o['actualQty']), ('rework', 0.0, 10.0, 2))      # not on the reservation list: the whole cost is variance
        self.assertFalse(self.origin(cd, '51100000', 'M1')['rework'])

    def test_debit_subtotal_equals_order_cost_and_gl_table(self):
        r = LevelThreeTests().detail()
        cd = r['costDetails']
        self.assertEqual(cd['debitSubtotal'], 690.0)
        self.assertTrue(r['checks']['debitTies'] and r['checks']['glTies'])
        for a in cd['accounts']:                                                                      # every account is the sum of its origins
            self.assertAlmostEqual(a['subtotal']['actualCost'], sum(o['actualCost'] for o in a['origins']))
        by_gl = {a['gl']: a['subtotal']['actualCost'] for a in cd['accounts'] if not a['credit']}
        for row in r['glTable']:
            self.assertAlmostEqual(by_gl[row['gl']], row['amount'])

    def test_the_tree_plus_other_postings_is_every_journal_line(self):
        r = LevelThreeTests().detail()
        cd = r['costDetails']
        self.assertEqual((cd['goodsReceipt'], cd['variancePostings'], cd['grandTotal']), (-720.0, 30.0, -30.0))     # 690 - 720 | 30 | tree = -30
        self.assertTrue(r['checks']['noOrphans'])
        self.assertAlmostEqual(cd['orderBalance'], sum(float(j['AmountInGlobalCurrency']) for j in JOURNAL))        # tree + other = every line

    def test_receipt_is_a_credit_at_the_target_cost_of_the_debits_so_the_targets_sum_to_zero(self):
        cd = self.cd()
        fg = self.origin(cd, '55100000', 'FG')
        self.assertEqual((fg['actualQty'], fg['planQty'], fg['targetQty'], fg['qtySource']), (-900, -1000, -1000, 'material documents'))   # 101 - 102, printed negative
        debit_targets = sum(a['subtotal']['targetCost'] for a in cd['accounts'] if not a['credit'])
        self.assertAlmostEqual(fg['targetCost'], -debit_targets)                                       # as SAP: the output is credited at the debits' target cost
        self.assertAlmostEqual(cd['total']['targetCost'], 0.0)                                         # so the order's targets add up to 0
        self.assertAlmostEqual(fg['costVariance'], -720.0 - fg['targetCost'])
        self.assertIsNone(self.cd(info=targets.NOT_AVAILABLE)['accounts'][2]['origins'][0]['targetCost'])   # no calculated target: nothing is estimated

    def test_actual_qty_comes_from_the_documents_and_variance_is_actual_minus_target(self):
        m1 = self.origin(self.cd(), '51100000', 'M1')
        self.assertAlmostEqual(m1['targetQty'], 45.0)               # 50 x 0.9 at the actual unit cost 600/60 = 10 -> 450
        self.assertAlmostEqual(m1['targetCost'], 450.0)
        self.assertAlmostEqual(m1['costVariance'], 150.0)
        self.assertEqual((m1['planQty'], m1['actualQty'], m1['qtySource']), (50, 60, 'material documents'))     # 261 70 - 262 10, not SAP's 70
        self.assertAlmostEqual(m1['qtyVariance'], 60.0 - 45.0)
        self.assertEqual(self.origin(self.cd(), '51500000', 'P1')['targetQty'], 5.0)                  # lot-size fixed: not scaled by 0.9

    def test_account_variance_is_the_sum_of_row_variances_and_the_total_the_sum_of_accounts(self):
        cd = self.cd()
        for a in cd['accounts']:
            if a['subtotal']['costVariance'] is not None:
                self.assertAlmostEqual(a['subtotal']['costVariance'], sum(o['costVariance'] or 0 for o in a['origins']))
        self.assertAlmostEqual(cd['total']['costVariance'], sum(a['subtotal']['costVariance'] or 0 for a in cd['accounts']))

    def test_settlement_credit_is_a_blank_origin_row_listed_first_with_no_variance(self):
        j = JOURNAL + [{'GLAccount': '55100000', 'Product': '', 'AmountInGlobalCurrency': '-30', 'AmountInCompanyCodeCurrency': '-40000', 'Quantity': '0', 'ReferenceDocumentType': 'EBWP',
                        'DebitCreditCode': 'H', 'AccountingDocument': '15'}]
        o = self.acct(self.cd(journal=j), '55100000')['origins'][0]
        self.assertTrue(o['label'].startswith('Settlement'))
        self.assertEqual((o['actualCost'], o['costVariance'], o['actualQty']), (-30.0, 0.0, None))

    def test_amounts_carry_both_currencies(self):
        j = [dict(x, AmountInCompanyCodeCurrency=str(round(float(x['AmountInGlobalCurrency']) * 1400)), CompanyCodeCurrency='RWF') for x in JOURNAL]
        cd = self.cd(journal=j)
        self.assertEqual(cd['currency'], 'RWF')
        m1 = self.origin(cd, '51100000', 'M1')
        self.assertEqual(m1['actualCostLocal'], 600 * 1400)
        self.assertAlmostEqual(m1['targetCostLocal'], 450.0 * 1400)                                    # the target is converted at the origin's own rate
        self.assertEqual(cd['debitSubtotalLocal'], 690 * 1400)

    def test_documents_behind_an_origin_line(self):
        m1 = self.origin(self.cd(), '51100000', 'M1')
        self.assertEqual([(d['label'], d['doc']) for d in m1['docs']],
                         [('Material document 261', '10'), ('Material document 262', '11'), ('Journal entry', '10'), ('Journal entry', '11')])
        self.assertEqual([d['qty'] for d in m1['docs'][:2]], [70, -10])                               # the return is signed
        self.assertTrue(m1['docs'][1]['reversed'])
        self.assertEqual(self.origin(self.cd(), '55100000', 'FG')['docs'][0]['label'], 'Material document 101')

    def test_a_material_on_two_gl_accounts_is_split_by_the_documents_own_account(self):
        journal = JOURNAL + [{'GLAccount': '51500000', 'Product': 'M1', 'AmountInGlobalCurrency': '20', 'Quantity': '2', 'ReferenceDocumentType': 'MKPF', 'AccountingDocument': '20'}]
        cd = self.cd(journal=journal, docs=DOCS + [mdoc('261', 'M1', 2, '20', gl='51500000')], ac=710.0)
        self.assertEqual((self.origin(cd, '51100000', 'M1')['actualQty'], self.origin(cd, '51500000', 'M1')['actualQty']), (60, 2))

    def test_activities_are_confirmations_with_no_target_basis(self):
        u = self.acct(self.cd(), '94301000')['origins'][0]
        self.assertEqual((u['basis'], u['costVariance'], u['actualQty']), ('noBasis', 0.0, 900.0))
        self.assertTrue(u['label'].startswith('Confirmation'))

    def test_without_a_calculated_target_variances_stay_empty(self):
        cd = self.cd(info=targets.NOT_AVAILABLE)
        m1 = self.origin(cd, '51100000', 'M1')
        self.assertEqual((m1['targetCost'], m1['costVariance'], cd['debitSubtotal']), (None, None, 690.0))

    def test_without_documents_quantities_fall_back_to_the_withdrawn_quantity(self):
        m1 = self.origin(self.cd(avail={'matdocs': False}, docs=[]), '51100000', 'M1')
        self.assertEqual((m1['actualQty'], m1['qtySource']), (70, 'component withdrawn quantity'))
        self.assertEqual([d['label'] for d in m1['docs']], ['Journal entry', 'Journal entry'])

    def test_other_material_movements_are_listed_not_hidden(self):
        self.assertEqual(LevelThreeTests().detail()['otherMovements'], [{'type': '321', 'lines': 1, 'materials': ['FG']}])


class SapOrderCostsBaselineTests(SimpleTestCase):
    """Process order 1000032 (live read, kept as analytics/fixture_order_1000032.json) against SAP's Order Costs screens, in RWF."""
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        import json
        from pathlib import Path
        fx = json.loads((Path(__file__).parent / 'fixture_order_1000032.json').read_text(encoding='utf-8'))
        cost = round(sum(float(j['AmountInGlobalCurrency']) for j in fx['journal'] if j['GLAccount'][:2] in ('51', '94')), 2)
        o = order('1000032', m=fx['order']['m'], pq=fx['order']['pq'], aq=fx['order']['aq'], ac=cost, bf='2025-07-10')
        cls.r = breakdown.assemble_order(o, fx['comps'], fx['journal'], fx['matdocs'], fx['names'], None, targets.CALCULATED)
        cls.cd = cls.r['costDetails']

    def acct(self, gl):
        return next(a for a in self.cd['accounts'] if a['gl'] == gl)

    def test_accounts_actual_cost_and_order_of_the_collapsed_screen(self):
        self.assertEqual([a['gl'] for a in self.cd['accounts']], ['51100000', '51500000', '55100000', '94301000'])
        self.assertEqual([a['subtotal']['actualCostLocal'] for a in self.cd['accounts']], [89545914, 7990961, -126918418, 29381543])      # SAP, RWF
        self.assertEqual(self.cd['total']['actualCostLocal'], 0)                                                                         # the order is settled
        self.assertEqual(self.cd['currency'], 'RWF')

    def test_raw_material_origins(self):
        o = {x['label']: x for x in self.acct('51100000')['origins']}
        self.assertEqual(len(o), 8)
        self.assertEqual(list(o)[0], '2001/000000000021000002')                                        # SAP lists them in origin order
        for code, plan, act_q, act_c in (('21000002', 5304.960, 5334.613, 23370204), ('21000004', 43942.974, 46900.0, 26826800), ('21000008', 1724.112, 1753.624, 4204080),
                                         ('21000015', 139.256, 159.377, 405774), ('21000019', 1989.360, 1991.105, 4424235), ('21000020', 15244.466, 18000.0, 19206000),
                                         ('21000022', 5968.080, 5988.315, 7257838), ('21000035', 132.624, 155.740, 3850983)):
            x = o['2001/' + code.rjust(18, '0')]
            self.assertEqual((x['unit'], round(x['planQty'], 3), round(x['actualQty'], 3), x['actualCostLocal']), ('KG', plan, act_q, act_c), code)

    def test_packaging_origins(self):
        o = {x['label'][-6:]: x for x in self.acct('51500000')['origins']}
        self.assertEqual({k: (v['unit'], v['planQty'], v['actualQty'], v['actualCostLocal']) for k, v in o.items()},
                         {'000015': ('PC', 3685, 3687, 5061158), '000136': ('PC', 44209, 44247, 2823603), '000142': ('PC', 4937, 4425, 106200)})

    def test_adjustment_account_receipt_byproducts_and_settlement(self):
        o = self.acct('55100000')['origins']
        self.assertTrue(o[0]['label'].startswith('Settlement'))
        self.assertEqual(o[0]['actualCostLocal'], -4403882)                                           # SAP: blank origin, -4,403,882
        by = {x['label'][-8:]: x for x in o[1:]}
        fg = by['11000013']
        self.assertEqual((fg['unit'], fg['actualQty'], fg['planQty'], fg['actualCostLocal']), ('KG', -66312, -66312, -121947536))
        self.assertAlmostEqual(fg['targetCostLocal'], -sum(a['subtotal']['targetCostLocal'] for a in self.cd['accounts'] if not a['credit']), 1)   # credited at the debits' target
        self.assertEqual((by['13000000']['actualQty'], by['13000000']['actualCostLocal'], by['13000000']['costVarianceLocal']), (-2000, -420000, -420000))   # SAP: -420,000
        self.assertEqual((by['13000001']['actualQty'], by['13000001']['actualCostLocal'], by['13000001']['costVarianceLocal']), (-980, -147000, -147000))     # SAP: -147,000

    def test_total_variance_is_the_settled_difference(self):
        t = self.cd['total']
        self.assertAlmostEqual(t['targetCostLocal'], 0.0, 1)                                          # the targets add up to 0
        self.assertAlmostEqual(t['costVarianceLocal'], 4403882, 1)                                    # SAP: Total Cost Variance 4,403,882 = minus the settlement posted on 55100000

    def test_overhead_origins_are_the_two_confirmation_lines(self):
        o = self.acct('94301000')['origins']
        self.assertEqual([(x['actualQty'], x['actualCostLocal']) for x in o], [(66370.168, 25387917), (66370.168, 3993626)])          # SAP Z1 / Z2
        self.assertEqual(self.acct('94301000')['subtotal']['actualCostLocal'], 29381543)

    def test_postings_sap_does_not_list_are_kept_apart_and_nothing_is_orphaned(self):
        oth = {a['gl']: a['subtotal']['actualCostLocal'] for a in self.cd['other']['accounts']}
        self.assertEqual(oth, {'52070000': 10720655, '52570000': -6316773})                           # net +4,403,882 = SAP's total variance
        self.assertTrue(self.r['checks']['noOrphans'] and self.r['checks']['debitTies'] and self.r['checks']['glTies'])


class ReadsAndRulesTests(SimpleTestCase):
    def test_reads_are_get_only_services_and_journal_is_read_for_the_whole_order(self):
        seen = []
        orig = sap.get_by_keys
        sap.get_by_keys = lambda svc, es, field, keys, chunk=50, params=None: (seen.append((svc, es, params)) or [])
        try:
            breakdown._cache.clear()
            breakdown.order_detail({'orders': [order('X', bf='2026-02-10')], 'targetCost': targets.NOT_AVAILABLE}, 'X')
        finally:
            sap.get_by_keys = orig
            breakdown._cache.clear()
        self.assertEqual({es for _, es, _ in seen}, {'A_ProcessOrderComponent_2', 'YY1_AIF_JOURNAL_REV', 'A_MaterialDocumentItem'})
        j = next(p for _, es, p in seen if es == 'YY1_AIF_JOURNAL_REV')
        self.assertNotIn('startswith', j['$filter'])             # Cost details needs the credit and settlement lines too
        m = next(p for _, es, p in seen if es == 'A_MaterialDocumentItem')
        self.assertIn('to_MaterialDocumentHeader', m['$expand'])            # the posting date lives on the document header
        self.assertIn('QuantityInBaseUnit', m['$select'])
        self.assertEqual(sap.SERVICES['matdoc'], '/sap/opu/odata/sap/API_MATERIAL_DOCUMENT_SRV')

    def test_movements_keep_only_production_flows_with_a_signed_quantity(self):
        mv = breakdown.movements(DOCS)
        self.assertEqual({m['type'] for m in mv}, {'101', '261', '262', '531'})              # 321 (transfer) is not a production flow
        self.assertEqual([m['signed'] for m in mv if m['type'] in ('261', '262') and m['material'] == 'M1'], [70, -10])
        self.assertEqual({m['kind'] for m in mv}, {'output', 'consumption', 'byproduct'})

    def test_cost_group_rule(self):
        self.assertEqual([rules.cost_group(g) for g in ('51100000', '54400000', '54053000', '54093000', '94301000', '55100000', '52070000')],
                         ['materials', 'activities', 'activities', 'activities', 'utilities', None, None])
        self.assertTrue(set(rules.COST_GL_PREFIXES) == {p for _, pre in rules.COST_GROUPS for p in pre})

    def test_no_data_path_reads_excel(self):
        from pathlib import Path
        base = Path(__file__).parent
        for f in ('production/breakdown.py', 'production/targets.py', 'production/build.py'):
            self.assertNotIn('openpyxl', (base / f).read_text(encoding='utf-8'), f)


@override_settings(JWT_SECRET='test-jwt-secret-0123456789abcdef0123456789abcdef', DEBUG=True)
class BreakdownApiTests(TestCase):
    def setUp(self):
        self.prev = state['production']['data']
        state['production']['data'] = dataset()
        state['production']['error'] = None

    def tearDown(self):
        state['production']['data'] = self.prev

    def test_requires_the_production_dashboard(self):
        make('sam', dashboards=('sales',))
        c, _ = login('sam')
        for p in ('/api/production/breakdown/ytd', '/api/production/breakdown/month/2026-02', '/api/production/breakdown/order/A',
                  '/api/production/breakdown/order/A/cost-details'):
            self.assertEqual(c.get(p).status_code, 403, p)
            self.assertEqual(Client().get(p).status_code, 401, p)

    def test_endpoints_answer_for_a_production_user(self):
        make('pat', dashboards=('production',))
        c, _ = login('pat')
        j = c.get('/api/production/breakdown/ytd?year=2026').json()
        self.assertEqual((j['year'], bool(j['months'])), ('2026', True))
        m = c.get('/api/production/breakdown/month/2026-02')
        self.assertEqual((m.status_code, m.json()['label']), (200, 'Feb 2026'))
        self.assertEqual(c.get('/api/production/breakdown/month/2026-13').status_code, 400)
        self.assertEqual(c.get('/api/production/breakdown/order/nope').status_code, 404)
        self.assertEqual(c.get('/api/production/breakdown/order/nope/cost-details').status_code, 404)

    def test_private_build_inputs_are_not_sent_to_the_browser(self):
        state['production']['data']['orders'][0].update(comps=[{'m': 'M1'}], cmat={'M1': [1, 1]}, cact=1.0)
        make('pat', dashboards=('production',))
        c, _ = login('pat')
        j = c.get('/api/production/order/A').json()
        for k in ('comps', 'cmat', 'cact'):
            self.assertNotIn(k, j)
        self.assertNotIn('comps', c.get('/api/production/data?from=2026-01&to=2026-10').json()['orders'][0])

    def test_not_loaded_yet(self):
        state['production']['data'] = None
        make('lee', dashboards=('production',))
        c, _ = login('lee')
        self.assertEqual(c.get('/api/production/breakdown/ytd').status_code, 503)


# ---------------------------------------------------------------- orders to follow up (the "!" and the second header dot)
FULL = 'BASC BCRQ CNF DLV GMPS ILAS MSPT PRC PRT RESA TECO VCAL'


class FollowUpFlagsTests(SimpleTestCase):
    def o(self, st='TECO', ss=FULL, **kw):
        r = order('F', st=st, **kw)
        r['ss'] = ss
        return r

    def test_rule(self):
        self.assertEqual(rules.order_flags(self.o()), [])                                           # technically complete and delivery complete
        self.assertEqual(rules.order_flags(self.o('REL', 'BASC REL DLV')), ['notTeco'])              # released, even with DLV
        self.assertEqual(rules.order_flags(self.o('REL', 'BASC PRT REL')), ['notTeco', 'notDelivered'])
        self.assertEqual(rules.order_flags(self.o('CRTD', 'CRTD')), ['notTeco', 'notDelivered'])
        self.assertEqual(rules.order_flags(self.o('TECO', 'BASC TECO')), ['notDelivered'])           # closed with nothing delivered
        # a technically complete order that delivered LESS than planned is not flagged when SAP set DLV: a shortfall is plan achievement, not an open order
        self.assertEqual(rules.order_flags(self.o('TECO', FULL, pq=1000, aq=500)), [])

    def payload(self, orders, frm='2026-01', to='2026-11', period='custom'):
        d = dataset()
        d['orders'] = orders
        return metrics.build_payload(d, {'from': frm, 'to': to, 'period': period}, now=NOW, cfg=CFG)

    def test_only_closed_period_orders_are_flagged_and_dot_matches_the_tables(self):
        closed_open = self.o('REL', 'BASC PRT REL', bf='2026-02-10', pq=1000, aq=0)
        closed_ok = self.o('TECO', FULL, bf='2026-02-11', pq=1000, aq=1000)
        in_open_month = self.o('REL', 'BASC PRT REL', bf='2026-11-10', pq=500, aq=0)                  # November is still open: in progress is normal
        for i, o in enumerate((closed_open, closed_ok, in_open_month)):
            o['o'] = f'F{i}'
        p = self.payload([closed_open, closed_ok, in_open_month])
        rows = {r['o']: r for r in p['orders']}
        self.assertEqual(rows['F0']['flags'], ['notTeco', 'notDelivered'])
        self.assertEqual(rows['F1']['flags'], [])
        self.assertEqual(rows['F2']['flags'], [])
        c = p['compliance']
        self.assertEqual((c['checked'], c['flagged'], c['ids'], c['notTeco'], c['notDelivered'], c['byStatus']), (2, 1, ['F0'], 1, 1, {'REL': 1}))
        # the dot and the tables are built from the same rows: they cannot disagree
        self.assertEqual(c['flagged'], sum(1 for r in p['orders'] if r['flags']))

    def test_closed_empty_order_is_flagged_and_cost_is_summed(self):
        a = self.o('TECO', 'BASC TECO', bf='2026-03-01', pq=800, aq=0)
        b = self.o('REL', 'BASC PRT REL', bf='2026-03-02', pq=1000, aq=400, ac=500.0)
        a['o'], b['o'] = 'A1', 'B1'
        c = self.payload([a, b])['compliance']
        self.assertEqual((c['flagged'], c['byStatus'], c['cost'], c['withCost']), (2, {'TECO': 1, 'REL': 1}, 500.0, 1))
        self.assertEqual((c['plannedKg'], c['deliveredKg']), (1800.0, 400.0))

    def test_everything_complies_gives_zero_flagged_and_no_period_gives_none(self):
        ok = self.o('TECO', FULL, bf='2026-02-11', pq=1000, aq=1000)
        c = self.payload([ok])['compliance']
        self.assertEqual((c['checked'], c['flagged'], c['ids']), (1, 0, []))
        self.assertIsNone(self.payload([ok], frm='2026-11', to='2026-11')['compliance'])            # only an open month selected: nothing is reported

    def test_month_rows_and_order_carry_the_flags(self):
        d = dataset()
        d['orders'][0]['ss'], d['orders'][0]['st'] = 'BASC PRT REL', 'REL'                           # order A: planned Jan, delivered Feb
        feb = breakdown.month(d, '2026-02', {}, now=NOW, cfg=CFG)
        a = next(r for r in feb['rows'] if r['o'] == 'A')
        self.assertEqual(a['flags'], ['notTeco', 'notDelivered'])
        self.assertEqual((a['pq'], a['aq'], a['st']), (1000, 900, 'REL'))
        nov = breakdown.month(d, '2026-11', {}, now=NOW, cfg=CFG)
        self.assertTrue(all(r['flags'] == [] for r in nov['rows']))                                   # an open month is never flagged


class SettledOrder1000948Tests(SimpleTestCase):
    """Process order 1000948 (live read) against SAP's collapsed Order Costs: actual cost per account, total actual 0 after settlement, targets 0, variance 340.37
    = the difference between the total actual and the total target cost, posted as the settlement (-340.37) on 55100000."""
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        import json
        from pathlib import Path
        fx = json.loads((Path(__file__).parent / 'fixture_order_1000948.json').read_text(encoding='utf-8'))
        cost = round(sum(float(j['AmountInGlobalCurrency']) for j in fx['journal'] if j['GLAccount'][:2] in ('51', '94')), 2)
        o = order('1000948', m=fx['order']['m'], pq=fx['order']['pq'], aq=fx['order']['aq'], ac=cost, bf='2026-10-30')
        cls.r = breakdown.assemble_order(o, fx['comps'], fx['journal'], fx['matdocs'], fx['names'], None, targets.CALCULATED)
        cls.cd = cls.r['costDetails']

    def acct(self, gl):
        return next(a for a in self.cd['accounts'] if a['gl'] == gl)

    def test_actual_cost_per_account_and_total_zero_after_settlement(self):
        self.assertEqual([a['subtotal']['actualCost'] for a in self.cd['accounts']], [6239.34, 1025.21, -10334.55, 3070.0])     # SAP, USD
        self.assertEqual(self.cd['total']['actualCost'], 0.0)

    def test_the_settlement_is_its_own_row_on_55100000_and_equals_the_variance(self):
        s = self.acct('55100000')['origins'][0]
        self.assertTrue(s['label'].startswith('Settlement'))
        self.assertEqual(s['actualCost'], -340.37)                                                     # the difference posted by the settlement
        self.assertEqual(s['costVariance'], 0.0)                                                       # carries no variance of its own
        fg = next(x for x in self.acct('55100000')['origins'] if x['label'].endswith('11000033'))
        self.assertEqual(fg['actualCost'], -8699.58)                                                   # the receipt is NOT merged with the settlement
        self.assertEqual(fg['actualQty'], -6390.0)

    def test_targets_sum_to_zero_and_total_variance_is_340_37(self):
        t = self.cd['total']
        self.assertAlmostEqual(t['targetCost'], 0.0, 2)
        self.assertAlmostEqual(t['costVariance'], 340.37, 2)                                           # SAP: 340.37 = total actual (excl. settlement) - total target
        self.assertAlmostEqual(sum(a['subtotal']['costVariance'] for a in self.cd['accounts']), 340.37, 2)

    def test_the_two_postings_sap_omits_are_apart_and_nothing_is_orphaned(self):
        self.assertEqual({a['gl'] for a in self.cd['other']['accounts']}, {'52070000', '52570000'})
        self.assertTrue(self.r['checks']['noOrphans'] and self.r['checks']['debitTies'])
