"""Production module: business rules, order assembly from raw SAP rows, the closed-period window, every headline figure, the Excel report
and the read-only guarantee. No network: SAP rows are plain dicts. Run: python backend/manage.py test analytics."""
import os

os.environ.setdefault('AIF_NO_WARMUP', '1')

import io  # noqa: E402
import re  # noqa: E402
from datetime import datetime, timezone  # noqa: E402
from pathlib import Path  # noqa: E402

from django.test import SimpleTestCase  # noqa: E402
from openpyxl import load_workbook  # noqa: E402

from . import sap  # noqa: E402
from .production import build as pbuild, metrics, reconcile, report, rules, targets  # noqa: E402

NOW = datetime(2026, 11, 19, 8, 0, tzinfo=timezone.utc)      # Kigali: 19 Nov 2026 -> Oct 2026 is the last closed month
CFG = {}


def D(iso):                                                   # '2026-09-02' -> OData /Date(ms)/
    return f'/Date({int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp() * 1000)})/'


def order(o, m='11000012', d='MoH Mother 18kg', bf='2026-09-10', pq=10000, aq=10000, af=None, st='TECO', ac=None, tc=None, plant='2001'):
    qd = af if (aq > 0 and af) else bf
    r = {'o': o, 'm': m, 'd': d, 'c': rules.category(d), 'ch': rules.channel(m, d), 'pl': plant, 'ty': 'ZMTS', 'st': st, 'ss': st, 'pv': '0001',
         'bs': bf, 'bf': bf, 'as': None, 'af': af, 'qd': qd, 'pq': pq, 'aq': aq, 'ac': ac, 'cost': {}, 'tc': tc,
         'closedEmpty': st == 'TECO' and aq <= 0}
    r['inPlan'] = not (rules.EXCLUDE_CLOSED_EMPTY_FROM_PLAN and r['closedEmpty'])
    return r


class RulesTests(SimpleTestCase):
    def test_finished_goods_only(self):
        self.assertFalse(rules.is_finished_good('11000012', '2002'))           # plant 2002 = grain
        self.assertFalse(rules.is_finished_good('20000001', '2001'))           # material starting with 2
        self.assertTrue(rules.is_finished_good('11000012', '2001'))

    def test_channel_b2c_sku_and_description(self):
        self.assertEqual(rules.channel('11000001', 'Commercial Infant 1kg - Nootri Toto'), 'B2C')
        self.assertEqual(rules.channel('11000099', 'Commercial Mother 1kg'), 'B2C')
        self.assertEqual(rules.channel('11000012', 'MoH Mother 18kg'), 'B2B')

    def test_category_from_description(self):
        self.assertEqual(rules.category('MoH Mother 18kg'), 'Government (MoH)')
        self.assertEqual(rules.category('WFP Super Cereal'), 'WFP')
        self.assertEqual(rules.category('Commercial Infant 1kg - Nootri Toto'), 'Commercial retail')
        self.assertEqual(rules.category('ICRC tender bag'), 'Institutional tenders')
        self.assertEqual(rules.category('Something else'), 'Other')

    def test_cost_accounts(self):
        for gl in ('51100000', '54400000', '54053000', '54093000', '94301000'):
            self.assertTrue(rules.is_cost_account(gl), gl)
        for gl in ('55100000', '52070000', '13200000', '24098600', None):
            self.assertFalse(rules.is_cost_account(gl), gl)

    def test_headline_status(self):
        self.assertEqual(rules.first_status({'REL', 'CNF', 'TECO'}), 'TECO')
        self.assertEqual(rules.first_status({'REL', 'PRT'}), 'REL')
        self.assertEqual(rules.first_status({'PRT'}), 'CRTD')

    def test_b2c_skus_live_in_one_python_place(self):
        """The SKU list must not be duplicated in the front end — the UI reads it from /api/production/data."""
        src = Path(__file__).resolve().parents[2] / 'frontend' / 'src'
        for f in src.rglob('*'):
            if f.suffix in ('.js', '.jsx'):
                self.assertNotIn('11000001', f.read_text(encoding='utf-8'), f'{f} hard-codes a B2C SKU')


class AssembleTests(SimpleTestCase):
    def setUp(self):
        self.hdr = [
            {'ManufacturingOrder': '1', 'Material': '11000012', 'ProductionPlant': '2001', 'ManufacturingOrderType': 'ZMTS', 'TotalQuantity': '10000.000',
             'MfgOrderPlannedStartDate': D('2026-09-01'), 'MfgOrderPlannedEndDate': D('2026-09-10'), 'ProductionVersion': '0001'},
            {'ManufacturingOrder': '2', 'Material': '21000001', 'ProductionPlant': '2002', 'TotalQuantity': '5000', 'MfgOrderPlannedEndDate': D('2026-09-10')},
            {'ManufacturingOrder': '3', 'Material': '11000012', 'ProductionPlant': '2001', 'TotalQuantity': '8000',
             'MfgOrderPlannedStartDate': D('2026-09-01'), 'MfgOrderPlannedEndDate': D('2026-09-20')},
            {'ManufacturingOrder': '4', 'Material': '11000012', 'ProductionPlant': '2001', 'TotalQuantity': '7000', 'MfgOrderPlannedEndDate': D('2025-05-01')},
        ]
        self.items = [{'ManufacturingOrder': '1', 'MfgOrderItemGoodsReceiptQty': '9900', 'MfgOrderItemActualDeliveryDate': D('2026-10-02')},
                      {'ManufacturingOrder': '3', 'MfgOrderItemGoodsReceiptQty': '0', 'MfgOrderItemActualDeliveryDate': None}]
        self.status = [{'ManufacturingOrder': '1', 'StatusShortName': s, 'IsUserStatus': False} for s in ('REL', 'TECO', 'DLV')] + \
                      [{'ManufacturingOrder': '1', 'StatusShortName': 'ZUSR', 'IsUserStatus': True},
                       {'ManufacturingOrder': '3', 'StatusShortName': 'TECO', 'IsUserStatus': False}]
        self.conf = [{'OrderID': '1', 'ConfirmedExecutionStartDate': D('2026-09-05'), 'IsReversed': False, 'IsReversal': False},
                     {'OrderID': '1', 'ConfirmedExecutionStartDate': D('2026-09-03'), 'IsReversed': False, 'IsReversal': False},
                     {'OrderID': '1', 'ConfirmedExecutionStartDate': D('2026-08-01'), 'IsReversed': True, 'IsReversal': False}]
        self.jr = [{'OrderID': '1', 'GLAccount': '51100000', 'AmountInGlobalCurrency': '1000.50'},
                   {'OrderID': '1', 'GLAccount': '94301000', 'AmountInGlobalCurrency': '200.25'},
                   {'OrderID': '1', 'GLAccount': '55100000', 'AmountInGlobalCurrency': '-1200.75'}]     # goods-receipt credit: not a cost account
        self.desc = [{'Product': '11000012', 'ProductDescription': 'MoH Mother 18kg'}]

    def run_assemble(self):
        return pbuild.assemble(self.hdr, self.items, self.status, self.conf, self.jr, self.desc, '2025-07-01', '2026-11-19')

    def test_delivered_batches_per_order(self):
        def rec(o, batch, qty, d, cancelled=False, mt='101'):
            return {'ManufacturingOrder': o, 'Batch': batch, 'QuantityInBaseUnit': str(qty), 'PostingDate': D(d), 'GoodsMovementIsCancelled': cancelled, 'GoodsMovementType': mt}
        rows = [rec('1', 'B-02', 4000, '2026-10-02'), rec('1', 'B-01', 5000, '2026-10-01'),             # two batches, oldest receipt first
                rec('1', 'B-01', 900, '2026-10-03'),                                                     # the same batch received again: quantities add up
                rec('1', 'B-09', 7777, '2026-10-01', cancelled=True),                                    # a reversed receipt is not a delivered batch
                rec('1', '', 100, '2026-10-01'),                                                         # no batch number: nothing to show
                rec('1', 'B-X', 50, '2026-10-01', mt='261'),                                             # not a receipt
                rec('3', 'B-03', 10, '2026-10-05')]
        orders, _, _ = pbuild.assemble(self.hdr, self.items, self.status, self.conf, self.jr, self.desc, '2025-07-01', '2026-11-19', batch_rows=rows)
        by = {o['o']: o for o in orders}
        self.assertEqual(by['1']['bt'], [['B-01', 5900.0], ['B-02', 4000.0]])
        self.assertEqual(by['3']['bt'], [['B-03', 10.0]])
        orders, _, _ = pbuild.assemble(self.hdr, self.items, self.status, self.conf, self.jr, self.desc, '2025-07-01', '2026-11-19')
        self.assertTrue(all(o['bt'] == [] for o in orders))                                              # the batch read failed or is missing: empty, never an error

    def test_register_rows_carry_batches_and_tolerate_an_older_dataset(self):
        a, b = order('A', bf='2026-09-10', aq=5000), order('B', bf='2026-09-11', aq=5000)
        a['bt'] = [['B-01', 5000.0]]                                                                      # `b` is from a dataset built before batches existed
        d = {'from': '2025-07-01', 'asOf': '2026-11-19', 'orders': [a, b], 'counts': {}, 'targetCost': targets.NOT_AVAILABLE}
        rows = {r['o']: r for r in metrics.build_payload(d, {'from': '2026-09', 'to': '2026-09'}, now=NOW, cfg=CFG)['orders']}
        self.assertEqual((rows['A']['bt'], rows['B']['bt']), ([['B-01', 5000.0]], []))

    def test_assembly(self):
        orders, excluded, tinfo = self.run_assemble()
        self.assertEqual(excluded, 1)                                  # the grain order
        self.assertEqual([o['o'] for o in orders], ['1', '3'])         # order 4 finished before the migration date
        o1, o3 = orders
        self.assertEqual((o1['st'], o1['pq'], o1['aq'], o1['qd'], o1['af'], o1['bf']), ('TECO', 10000, 9900, '2026-10-02', '2026-10-02', '2026-09-10'))
        self.assertEqual(o1['as'], '2026-09-03')                       # earliest non-reversed confirmation
        self.assertEqual(o1['ac'], 1200.75)                            # 51* + 94*, the 55* credit is ignored
        self.assertEqual(o1['ch'], 'B2B')
        self.assertTrue(o3['closedEmpty'] and not o3['inPlan'])        # TECO with no output
        self.assertEqual(o3['qd'], '2026-09-20')                       # no delivery -> basic finish date
        self.assertIsNone(o3['ac'])
        self.assertFalse(tinfo['available'])                           # target cost is not exposed by SAP (yet)
        self.assertIsNone(o1['tc'])

    def test_target_provider_is_pluggable(self):
        def prov(orders):
            for o in orders:
                o['tc'] = 1000.0
            return {'available': True, 'source': 'test', 'estimate': False, 'note': ''}
        orders, _, tinfo = pbuild.assemble(self.hdr, self.items, self.status, self.conf, self.jr, self.desc, '2025-07-01', '2026-11-19', target_provider=prov)
        self.assertTrue(tinfo['available'] and all(o['tc'] == 1000.0 for o in orders))
        self.assertTrue(targets.provide(orders)['available'] is False and orders[0]['tc'] is None)


class WindowTests(SimpleTestCase):
    def test_only_closed_periods_are_reported(self):
        w = metrics.resolve_window('2025-07-01', '2025-07', '2026-11', NOW, CFG)
        self.assertEqual(w['windowEnd'], '2026-10-31')
        self.assertEqual(w['sel']['to'], '2026-11-30')                 # November is selectable …
        self.assertEqual(w['rep']['to'], '2026-10-31')                 # … but not reported
        self.assertTrue(metrics.resolve_window('2025-07-01', '2026-11', '2026-11', NOW, CFG)['rep'] is None)

    def test_comparison_period_follows_the_kind_of_window(self):
        def prev(frm, to, kind):
            w = metrics.resolve_window('2025-07-01', frm, to, NOW, CFG, kind)
            return w['prev'] and (w['prev']['from'], w['prev']['to'], w['prev']['label'], w['prev']['available'])
        self.assertEqual(prev('2026-10-31', '2026-10-31', 'today'), ('2026-10-30', '2026-10-30', 'previous day', True))
        self.assertEqual(prev('2026-10-26', '2026-10-31', 'week'), ('2026-10-19', '2026-10-24', 'same days last week', True))
        self.assertEqual(prev('2026-10-01', '2026-10-31', 'month'), ('2026-09-01', '2026-09-30', 'previous month', True))               # a whole month: the previous month
        self.assertEqual(prev('2026-10-01', '2026-10-20', 'month'), ('2026-09-01', '2026-09-20', 'same days last month', True))        # month to date: the same days
        self.assertEqual(prev('2026-10-01', '2026-10-30', 'month'), ('2026-09-01', '2026-09-30', 'same days last month', True))
        self.assertEqual(prev('2026-01-01', '2026-10-31', 'ytd'), ('2025-01-01', '2025-10-31', 'same period last year', False))        # before the data start
        self.assertEqual(prev('2025-11-01', '2026-10-31', 'l12'), ('2024-11-01', '2025-10-31', 'previous 12 months', False))
        self.assertIsNone(prev('2025-07-01', '2026-10-31', 'all'))
        self.assertEqual(prev('2026-09-01', '2026-09-30', 'ym'), ('2026-08-01', '2026-08-31', 'previous month', True))
        self.assertEqual(prev('2026-01-01', '2026-12-31', 'ym')[:3], ('2025-01-01', '2025-10-31', 'same period last year'))   # 2026 is closed only to Oct
        self.assertEqual(prev('2025-09-01', '2025-10-31', 'custom'), ('2025-07-01', '2025-08-31', 'previous 2 months', True))        # whole months: the same number of whole months before
        self.assertEqual(prev('2025-09-05', '2025-10-31', 'custom'), ('2025-07-10', '2025-09-04', 'preceding 57 days', True))        # any other range: the same number of days before

    def test_dates_or_whole_months(self):
        w = metrics.resolve_window('2025-07-01', '2026-10', '2026-10', NOW, CFG)
        self.assertEqual((w['sel']['from'], w['sel']['to']), ('2026-10-01', '2026-10-31'))
        w = metrics.resolve_window('2025-07-01', '2026-10-05', '2026-11-10', NOW, CFG)
        self.assertEqual((w['sel']['to'], w['rep']['to']), ('2026-11-10', '2026-10-31'))      # the open part of the selection is not reported


class MetricsTests(SimpleTestCase):
    def setUp(self):
        self.orders = [
            order('1', bf='2026-09-10', pq=10000, aq=9000, af='2026-10-02', ac=12000.0, tc=11000.0),         # planned Sep, delivered Oct
            order('2', bf='2026-10-05', pq=20000, aq=20000, ac=30000.0),                                    # no delivery date -> finish date
            order('3', bf='2026-10-20', pq=5000, aq=0, st='REL'),                                           # open order
            order('4', bf='2026-10-21', pq=4000, aq=0, st='TECO'),                                          # closed with no output
            order('5', m='11000001', d='Commercial Infant 1kg - Nootri Toto', bf='2026-10-15', pq=1000, aq=1000, ac=None),   # B2C, no cost
            order('6', bf='2026-11-05', pq=7000, aq=3000),                                                  # November: open period
        ]
        self.w = {'from': '2026-10-01', 'to': '2026-10-31'}

    def test_headline_figures(self):
        k = metrics.kpis(self.orders, self.w)
        self.assertEqual(k['plan'], 20000 + 5000 + 1000)               # order 1 planned in Sep; closed-empty order 4 excluded; Nov out
        self.assertEqual(k['act'], 9000 + 20000 + 1000)                # dated by delivery date (order 1 -> Oct 2)
        self.assertAlmostEqual(k['achievement'], 30000 / 26000 * 100)
        self.assertEqual(k['value'], 42000.0)                          # cost of orders whose output is in the window
        self.assertEqual(k['costedQty'], 29000)
        self.assertAlmostEqual(k['valuePerMt'], 42000 / 29.0)          # orders without cost are left out of both sides
        self.assertEqual((k['producing'], k['costed'], k['noCost']), (3, 2, 1))
        self.assertEqual(k['orders'], 4)                               # orders 1, 2, 3, 5 (4 is closed-empty, 6 is November)
        self.assertEqual(k['openKg'], 5000)                            # only orders not technically complete: order 3 (order 1 is TECO)

    def test_open_mt_counts_only_orders_not_technically_complete(self):
        o = [order('a', pq=10000, aq=4000, st='REL', bf='2026-10-05', af='2026-10-06'), order('b', pq=10000, aq=4000, st='TECO', bf='2026-10-05', af='2026-10-06')]
        self.assertEqual(metrics.kpis(o, self.w)['openKg'], 6000)

    def test_target_vs_actual_uses_orders_that_have_both(self):
        k = metrics.kpis(self.orders, {'from': '2026-10-01', 'to': '2026-10-31'})
        t = k['target']
        self.assertEqual((t['orders'], t['target'], t['actual'], t['variance']), (1, 11000.0, 12000.0, 1000.0))
        self.assertAlmostEqual(t['variancePct'], 1000 / 11000 * 100)
        none = metrics.kpis([order('x', ac=5.0)], self.w)['target']
        self.assertEqual((none['orders'], none['variance']), (0, None))

    def test_payload_keeps_open_period_out_of_the_figures(self):
        data = {'from': '2025-07-01', 'asOf': '2026-11-19', 'orders': self.orders, 'counts': {}, 'targetCost': targets.NOT_AVAILABLE}
        p = metrics.build_payload(data, {'from': '2026-10', 'to': '2026-11'}, now=NOW, cfg=CFG)
        self.assertEqual(p['window']['rep']['to'], '2026-10-31')
        self.assertEqual(p['hero']['selection']['figures']['act'], 30000)                # November's 3,000 kg is not counted
        self.assertEqual(p['openPeriod']['orders'], 1)
        self.assertEqual(p['openPeriod']['actKg'], 3000)
        reg = {r['o']: r for r in p['orders']}
        self.assertTrue(reg['6']['reported'] is False and reg['2']['reported'] is True)    # selectable, but flagged
        self.assertTrue(reg['4']['closedEmpty'])
        self.assertEqual(p['sku']['keys'], ['2026-10'])

    def test_filters(self):
        data = {'from': '2025-07-01', 'asOf': '2026-11-19', 'orders': self.orders, 'counts': {}, 'targetCost': {}}
        p = metrics.build_payload(data, {'from': '2026-10', 'to': '2026-10', 'scope': 'B2C'}, now=NOW, cfg=CFG)
        self.assertEqual(p['hero']['selection']['figures']['act'], 1000)
        self.assertEqual([r['o'] for r in p['orders']], ['5'])

    def test_sku_table_ties_to_the_headline(self):
        sku = metrics.sku_table(self.orders, self.w)
        k = metrics.kpis(self.orders, self.w)
        self.assertEqual(sku['total']['tot']['q'], k['act'])
        self.assertEqual(sku['total']['tot']['v'], k['value'])
        self.assertEqual(sum(r['tot']['q'] for r in sku['rows']), k['act'])
        self.assertTrue(all(isinstance(r['m'], str) and len(r['months']) == len(sku['keys']) for r in sku['rows']))   # material code is not shadowed by the month cells

    def test_trend_buckets_sum_to_the_window(self):
        t = metrics.trend(self.orders, self.w, 'week')
        self.assertEqual(t['granularity'], 'week')
        self.assertEqual(sum(sum(b['act'].values()) for b in t['buckets']), metrics.kpis(self.orders, self.w)['act'])
        self.assertEqual(sum(b['plan'] for b in t['buckets']), metrics.kpis(self.orders, self.w)['plan'])
        self.assertEqual(t['buckets'][-1]['cPlan'], metrics.kpis(self.orders, self.w)['plan'])           # cumulative ends at the total


class ReportTests(SimpleTestCase):
    def test_workbook_layout_matches_the_reference_report(self):
        orders = [order('1', bf='2026-09-10', aq=9000, af='2026-09-12', ac=12000.0), order('2', m='11000001', d='Commercial Infant 1kg - Nootri Toto', aq=1000, af='2025-12-03', ac=None),
                  order('3', bf='2026-11-05', aq=3000)]                       # November: open period, not in the report
        data = {'asOf': '2026-11-19', 'orders': orders, 'counts': {'excluded': 2}}
        wb = load_workbook(io.BytesIO(report.build_workbook(data, '2026-10-31')))
        self.assertEqual(wb.sheetnames, ['2026', '2025', 'Order detail'])
        det = wb['Order detail']
        self.assertEqual([c.value for c in det[1]][:3], ['Process order', 'Material', 'Description'])
        self.assertEqual(det.max_row - 3, 2)                                # 2 producing closed-period orders (+ blank + source note)
        ws = wb['2026']
        self.assertEqual(ws['A1'].value, 'PRODUCTION REPORT')
        self.assertEqual((ws['A5'].value, ws['B5'].value, ws['C5'].value, ws['D5'].value, ws['F5'].value), ('Item No.', 'Item Description', 'Channel', 'YTD', 'Jan-26'))
        self.assertEqual((ws['D6'].value, ws['E6'].value), ('Quantity', 'Amt-$'))
        self.assertTrue(any(str(c.value).startswith('=SUMIFS') for row in ws.iter_rows() for c in row))
        labels = [c.value for c in ws['B']]
        self.assertIn('TOTAL FINISHED GOODS', labels)
        self.assertIn('Amt-$ per MT', labels)


class ReconcileTests(SimpleTestCase):
    def test_reconciliation_reports_differences_instead_of_hiding_them(self):
        api = {'orders': [order('1', bf='2026-02-10', pq=10000, aq=10000, af='2026-02-12', ac=1010.0), order('9', bf='2026-02-20', pq=5000, aq=5000, ac=500.0)]}
        xl = [order('1', bf='2026-02-10', pq=10000, aq=10000, af='2026-02-12', ac=1000.0)]
        orig = reconcile.excel_orders
        reconcile.excel_orders = lambda *a: xl
        try:
            rows = reconcile.run(api, 'm.xlsx', 'c.xlsx', '2026-10-31')
        finally:
            reconcile.excel_orders = orig
        r = rows[0]
        self.assertEqual((r['month'], r['api']['orders'], r['excel']['orders'], r['diff']['orders']), ('2026-02', 2, 1, 1))
        self.assertAlmostEqual(r['diff']['plan'], 5.0)
        self.assertTrue(any('only in the API' in n for n in r['notes']))
        self.assertIn('| 2026-02 |', reconcile.markdown(rows))


class ReadOnlyTests(SimpleTestCase):
    def test_sap_client_issues_get_only(self):
        src = Path(sap.__file__).read_text(encoding='utf-8')
        self.assertEqual(re.findall(r"method='(\w+)'", src), ['GET'])
        for verb in ('POST', 'PUT', 'PATCH', 'DELETE', 'MERGE'):
            self.assertNotIn(f"method='{verb}'", src)
        self.assertIn('processOrder', sap.SERVICES)
        self.assertIn('procConfirmation', sap.SERVICES)


# ---------------------------------------------------------------- HTTP: permissions, payload, xlsx
from django.test import Client, TestCase, override_settings  # noqa: E402

from .state import state  # noqa: E402
from .tests_auth import login, make  # noqa: E402


@override_settings(JWT_SECRET='test-jwt-secret-0123456789abcdef0123456789abcdef', DEBUG=True)
class ProductionApiTests(TestCase):
    def setUp(self):
        self.prev = state['production']['data']
        orders = [order('1', bf='2025-09-10', pq=10000, aq=9000, af='2025-09-12', ac=12000.0), order('2', bf='2025-10-05', pq=20000, aq=20000, ac=30000.0),
                  order('3', bf='2099-12-05', pq=5000, aq=0, st='REL')]
        state['production']['data'] = {'from': '2025-07-01', 'asOf': '2026-11-19', 'builtAt': 'x', 'orders': orders, 'counts': {'orders': 3, 'excluded': 0},
                                       'targetCost': targets.NOT_AVAILABLE}
        state['production']['error'] = None

    def tearDown(self):
        state['production']['data'] = self.prev

    def test_requires_the_production_dashboard(self):
        make('sam', dashboards=('sales',))
        c, _ = login('sam')
        for path in ('/api/production/data', '/api/production/periods', '/api/production/order/1', '/api/production/report.xlsx'):
            self.assertEqual(c.get(path).status_code, 403, path)
        self.assertEqual(Client().get('/api/production/data').status_code, 401)

    def test_data_payload_reports_closed_periods_only(self):
        make('pat', dashboards=('production',))
        c, _ = login('pat')
        r = c.get('/api/production/data?from=2025-07&to=2026-11')
        self.assertEqual(r.status_code, 200)
        j = r.json()
        self.assertEqual(j['hero']['selection']['figures']['act'], 29000)
        self.assertEqual(j['hero']['selection']['figures']['plan'], 30000)
        self.assertEqual(j['window']['rep']['to'], j['window']['windowEnd'])
        self.assertTrue(j['rules']['b2cMaterials'] == ['11000001'])
        self.assertFalse(j['meta']['targetCost']['available'])
        self.assertEqual(c.get('/api/production/order/1').json()['ac'], 12000.0)
        self.assertEqual(c.get('/api/production/order/nope').status_code, 404)
        p = c.get('/api/production/periods').json()
        self.assertEqual(p['rows'][0]['period'], '2025-07')
        self.assertEqual(next(x for x in p['rows'] if x['period'] == '2025-09')['loaded'], 'Yes')

    def test_not_loaded_yet(self):
        state['production']['data'] = None
        make('lee', dashboards=('production',))
        c, _ = login('lee')
        self.assertEqual(c.get('/api/production/data').status_code, 503)

    def test_excel_report_download_for_non_viewers_only(self):
        make('ana', role='ANALYST', dashboards=('production',))
        make('vic', role='VIEWER', dashboards=('production',))
        c, _ = login('ana')
        r = c.get('/api/production/report.xlsx')
        self.assertEqual(r.status_code, 200)
        self.assertIn('spreadsheetml', r['Content-Type'])
        wb = load_workbook(io.BytesIO(r.content))
        self.assertEqual(wb.sheetnames[-1], 'Order detail')
        c2, _ = login('vic')
        self.assertEqual(c2.get('/api/production/report.xlsx').status_code, 403)       # viewers cannot export


class ServerSideCostFilterAndNoExcelTests(SimpleTestCase):
    def test_journal_request_filters_cost_accounts_on_the_server(self):
        f = rules.cost_gl_odata_filter()
        for p in rules.COST_GL_PREFIXES:
            self.assertIn(f"startswith(GLAccount,'{p}')", f)
        self.assertTrue(f.startswith('(') and f.endswith(')'))
        seen = []
        orig_all, orig_keys = sap.get_all, sap.get_by_keys
        sap.get_all = lambda svc, es, params=None, **k: [{'ManufacturingOrder': '1000001', 'Material': '11000012'}] if es == 'A_ProcessOrder_2' else []
        sap.get_by_keys = lambda svc, es, field, keys, chunk=50, params=None: (seen.append((es, params)) or [])
        try:
            pbuild._extract(50, 'sequential', 1, lambda m: None, lambda *a: None)
        finally:
            sap.get_all, sap.get_by_keys = orig_all, orig_keys
        journal = [p for es, p in seen if es == 'YY1_AIF_JOURNAL_REV']
        self.assertEqual(len(journal), 1)
        self.assertIn(f, journal[0]['$filter'])

    def test_no_data_path_reads_excel(self):
        """Production build/metrics/state never import openpyxl; the start-up warm-up only reads Excel when SPREADSHEET_AUTOLOAD=1."""
        base = Path(__file__).parent
        for f in ('production/build.py', 'production/metrics.py', 'production/rules.py', 'production/cache.py', 'production/targets.py', 'datacache.py'):
            self.assertNotIn('openpyxl', (base / f).read_text(encoding='utf-8'), f)
        src = (base / 'state.py').read_text(encoding='utf-8')
        warm = src[src.index('def warm_up'):]
        i = warm.index('load_spreadsheets(_find_default_files())')
        self.assertIn("SPREADSHEET_AUTOLOAD", warm[:i])
