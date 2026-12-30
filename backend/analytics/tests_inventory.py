"""Inventory module: the live-read assembly (no network: SAP rows are plain dicts), duplicate handling, persisted snapshots, month-end flags, names,
goods in transit, batches, the API guard and the read-only guarantee. Run: python backend/manage.py test analytics.tests_inventory"""
import io
import os
import shutil
import tempfile
from pathlib import Path
from unittest import mock

os.environ.setdefault('AIF_NO_WARMUP', '1')

from django.core.management import call_command  # noqa: E402
from django.core.management.base import CommandError  # noqa: E402
from django.test import TestCase  # noqa: E402

from . import sap  # noqa: E402
from .inventory import history  # noqa: E402
from .inventory import batch as batchmod, live, snapshots, transit  # noqa: E402
from .models import InventorySnapshot  # noqa: E402
from .tests_auth import Base, login, make  # noqa: E402


def row(i, product='21000001', ptype='ROH', loc='4001', batch='B1', st='01', qty='100', usd='50.00', rwf='75000', uom='KG', plant='2001', special=''):
    return {'ID': i, 'Product': product, 'Plant': plant, 'StorageLocation': loc, 'Batch': batch, 'InventoryStockType': st, 'MaterialBaseUnit': uom, 'InventorySpecialStockType': special,
            'ProductType': ptype, 'MatlWrhsStkQtyInMatlBaseUnit': qty, 'StockValueInDisplayCurrency': usd, 'StockValueInCCCrcy': rwf}


def twin(**kw):                                  # the SAP view returns every key twice: once valued, once at 0
    a = row(**kw); b = dict(a, StockValueInDisplayCurrency='0.00', StockValueInCCCrcy='0')
    return [b, a]


DESC = {'21000001': {'desc': 'Maize', 'grp': 'Z001'}, '41000001': {'desc': 'Motor', 'grp': 'Z050'}, '11000001': {'desc': 'Infant 1kg', 'grp': 'Z010'}}


class DuplicateTests(TestCase):
    def test_twin_pair_keeps_the_valued_copy_and_counts_quantity_once(self):
        raw = live.assemble(twin(i='a') + twin(i='b', batch='B2', qty='40', usd='20.00', rwf='30000'), DESC, '2026-12-01')
        self.assertEqual(len(raw['lines']), 2)
        m = raw['mats'][0]
        self.assertEqual((m[6], m[8], m[7]), (140.0, 70.0, 105000))
        q = raw['quality']
        self.assertEqual((q['rows'], q['keys'], q['twinKeys'], q['droppedRows'], q['bothZero'], q['severalValued']), (4, 2, 2, 2, 0, 0))

    def test_zero_zero_pair_is_kept_at_value_zero_with_its_quantity(self):
        raw = live.assemble(twin(i='z', product='71000005', ptype='UNBW', uom='PC', qty='237382', usd='0', rwf='0'), DESC, 'x')
        self.assertEqual(len(raw['lines']), 1)
        m = raw['mats'][0]
        self.assertEqual((m[0], m[6], m[8]), ('OTH', 237382.0, 0.0))
        self.assertEqual((raw['quality']['bothZero'], raw['quality']['zeroValueLines']), (1, 1))

    def test_a_genuine_zero_value_spare_part_with_quantity_single_row(self):
        raw = live.assemble([row('s', product='41002097', ptype='ERSA', uom='PC', qty='4', usd='0.00', rwf='0')], DESC, 'x')
        self.assertEqual((raw['mats'][0][0], raw['mats'][0][6], len(raw['lines'])), ('SPR', 4.0, 1))
        self.assertEqual((raw['quality']['twinKeys'], raw['quality']['zeroValueLines']), (0, 1))

    def test_special_stock_e_is_labelled_and_kept_separate_by_key(self):
        raw = live.assemble([row('k1', qty='10', usd='5', rwf='7000', special='E'), row('k2', qty='3', usd='2', rwf='3000')], DESC, 'x')
        sts = sorted(l[4] for l in raw['lines'])
        self.assertEqual(sts, ['Unrestricted', 'Unrestricted · special stock E'])

    def test_copies_are_never_summed_even_if_both_are_valued(self):
        a, b = row('d', usd='50', rwf='75000'), row('d', usd='30', rwf='45000')
        raw = live.assemble([a, b], DESC, 'x')
        self.assertEqual(raw['mats'][0][8], 50.0)
        self.assertEqual(raw['quality']['severalValued'], 1)

    def test_empty_line_is_not_dropped(self):
        raw = live.assemble(twin(i='e', qty='0', usd='0', rwf='0'), DESC, 'x')
        self.assertEqual(len(raw['lines']), 1)

    def test_check_command_reports_and_expect_clean_fails_while_twins_exist(self):
        rows = twin(i='a') + twin(i='b')
        with mock.patch.object(sap, 'get_all', return_value=rows), mock.patch.object(live, 'view_fields', return_value={'PlantName'}):
            out = io.StringIO()
            call_command('check_inventory_view', stdout=out)
            self.assertIn('droppedRows: 2', out.getvalue()); self.assertIn('PlantName', out.getvalue())
            with self.assertRaises(CommandError):
                call_command('check_inventory_view', '--expect-clean', stdout=io.StringIO())
        with mock.patch.object(sap, 'get_all', return_value=[row('a'), row('b')]), mock.patch.object(live, 'view_fields', return_value=set()):
            call_command('check_inventory_view', '--expect-clean', stdout=io.StringIO())      # clean view: exits normally


class GlAccountTests(TestCase):
    ROWS = [dict(row('a', product='21000001'), ValuationClass='3000'), dict(row('b', product='41000001', ptype='ERSA', uom='PC', usd='10', rwf='15000'), ValuationClass='3040'),
            dict(row('c', product='71000005', ptype='UNBW', usd='0', rwf='0'), ValuationClass='')]
    JOURNAL = [{'GLAccount': '13100000', 'Product': '21000001', 'AmountInCompanyCodeCurrency': '900'}, {'GLAccount': '13200000', 'Product': '21000001', 'AmountInCompanyCodeCurrency': '-100'},
               {'GLAccount': '13601010', 'Product': '41000001', 'AmountInCompanyCodeCurrency': '15000'}, {'GLAccount': '13601000', 'Product': '', 'AmountInCompanyCodeCurrency': '-5'}]

    def test_class_takes_the_account_with_the_largest_postings_and_balances_are_kept(self):
        m, bal = live.derive_gl(self.ROWS, self.JOURNAL)
        self.assertEqual(m, {'3000': '13100000', '3040': '13601010'})
        self.assertEqual(bal, {'13100000': 900, '13601010': 15000})        # accounts that are not a stock account are not listed

    def test_override_wins_and_nonvaluated_has_no_account(self):
        m, _ = live.derive_gl(self.ROWS, self.JOURNAL, {'3000': '13999999'})
        raw = live.assemble(self.ROWS, DESC, 'x', gl=(m, {}))
        by = {x[1]: x for x in raw['mats']}
        self.assertEqual((by['21000001'][10], by['21000001'][11], by['41000001'][11], by['71000005'][11]), ('3000', '13999999', '13601010', ''))

    def test_transit_stock_takes_the_account_of_its_valuation_class(self):
        r = dict(row('t', st='06', loc='', plant='2002'), ValuationClass='3000')
        raw = live.assemble([r], DESC, 'x', gl=({'3000': '13100000'}, {}))
        self.assertEqual((raw['mats'][0][0], raw['mats'][0][11]), ('GIT', '13100000'))

    def test_payload_gl_totals_add_up_to_the_grand_total(self):
        InventorySnapshot.objects.all().delete()
        m, bal = live.derive_gl(self.ROWS, self.JOURNAL)
        snapshots.save(live.assemble(twin(i='z') + self.ROWS, DESC, '2026-12-01', gl=(m, bal)))
        p = snapshots.build_payload('2026-12-01')
        by = {}
        for x in p['mats']:
            by[x['gl']] = by.get(x['gl'], 0) + x['usd']
        self.assertAlmostEqual(sum(by.values()), p['total']['usd'], 2)
        self.assertTrue(p['gl']['mapped']); self.assertEqual(p['gl']['balances']['13100000'], 900)

    def test_an_old_snapshot_without_accounts_still_loads(self):
        InventorySnapshot.objects.all().delete()
        raw = live.assemble(twin(i='z'), DESC, '2026-12-01')
        raw['mats'] = [m[:10] for m in raw['mats']]; raw.pop('glBalances')
        snapshots.save(raw)
        p = snapshots.build_payload('2026-12-01')
        self.assertFalse(p['gl']['mapped']); self.assertEqual(p['mats'][0]['gl'], '')


class NamesTests(TestCase):
    def test_fallback_chain_view_then_label_file_then_code(self):
        r = twin(i='a')[1]
        r.update(PlantName='Kigali plant', StorageLocationName='Beak Whs', ProductGroup='Z009', ProductGroupName='Grains', ProductDescription='Maize (view)')
        raw = live.assemble([r], DESC, 'x', {'Z001': 'From file'}, {'4001': 'File loc'}, {'2001': 'File plant'})
        self.assertEqual((raw['mats'][0][2], raw['mats'][0][3], raw['lines'][0][2], raw['lines'][0][8]), ('Maize (view)', 'Z009 · Grains', 'Beak Whs', 'Kigali plant'))
        raw = live.assemble(twin(i='b'), DESC, 'x', {'Z001': 'From file'}, {'4001': 'File loc'}, {'2001': 'File plant'})      # no view names -> label file
        self.assertEqual((raw['mats'][0][3], raw['lines'][0][2], raw['lines'][0][8]), ('Z001 · From file', 'File loc', 'File plant'))
        raw = live.assemble(twin(i='c'), DESC, 'x')                                                                          # nothing -> the codes
        self.assertEqual((raw['mats'][0][3], raw['lines'][0][2], raw['lines'][0][8]), ('Z001', '', ''))

    def test_product_api_is_skipped_when_the_view_carries_the_texts(self):
        with mock.patch.object(live, 'view_fields', return_value={'ProductDescription', 'ProductGroup'}), mock.patch.object(sap, 'get_all', return_value=twin(i='a')), mock.patch.object(live, 'read_journal', return_value=[]), \
                mock.patch.object(sap, 'get_by_keys', side_effect=AssertionError('product API must not be called')):
            live.fetch('2026-12-01')
        with mock.patch.object(live, 'view_fields', return_value=set()), mock.patch.object(sap, 'get_all', return_value=twin(i='a')), mock.patch.object(live, 'read_journal', return_value=[]), \
                mock.patch.object(sap, 'get_by_keys', return_value=[]) as g:
            live.fetch('2026-12-01')
        self.assertEqual(g.call_count, 2)


class SnapshotTests(TestCase):
    def setUp(self):
        InventorySnapshot.objects.all().delete()          # the data migration imports a real cached snapshot into the test database: start empty
        snapshots._state.update(at=0.0, error=None)
        for d, u in (('2026-10-31', 80.0), ('2026-11-30', 100.0)):
            snapshots.save(live.assemble(twin(i='a', usd=str(u)) + twin(i='t', st='06', loc='', plant='2002', batch='', usd='50.00', rwf='500', qty='5'), DESC, d))

    def test_dates_and_default_is_latest(self):
        self.assertEqual(snapshots.available(), ['2026-10-31', '2026-11-30'])
        self.assertEqual(snapshots.build_payload(None)['meta']['asOf'], '2026-11-30')
        self.assertIsNone(snapshots.build_payload('1999-01-01'))        # before the first read: no silent fallback to the latest
        self.assertTrue(snapshots.build_payload()['meta']['takenAt'].endswith('Z'))

    def test_a_day_is_answered_by_the_newest_read_on_or_before_it(self):
        d = ['2026-10-31', '2026-11-30']
        self.assertEqual([snapshots.resolve(x, d) for x in ('2026-11-30', '2026-11-15', '2026-12-25', '2026-10-31', '2026-10-30', None)],
                         ['2026-11-30', '2026-10-31', '2026-11-30', '2026-10-31', None, '2026-11-30'])
        p = snapshots.build_payload('2026-11-15')
        self.assertEqual((p['meta']['asOf'], p['meta']['requested'], p['meta']['exact'], p['meta']['first']), ('2026-10-31', '2026-11-15', False, '2026-10-31'))
        self.assertTrue(snapshots.build_payload('2026-11-30')['meta']['exact'])
        self.assertIsNone(snapshots.build_payload('2026-10-30'))            # before the first read: no answer, not a silent fallback

    def test_category_totals_sum_to_the_grand_total_and_lines_to_material(self):
        p = snapshots.build_payload('2026-11-30')
        self.assertAlmostEqual(sum(c['usd'] for c in p['cats']), p['total']['usd'], 2)
        self.assertEqual(sum(c['rwf'] for c in p['cats']), p['total']['rwf'])
        self.assertEqual(sum(c['n'] for c in p['cats']), p['total']['rows'])
        self.assertEqual(p['total']['usd'], 150.0)
        for m in p['mats']:
            self.assertAlmostEqual(sum(l['usd'] for l in m['lines']), m['usd'], 2)

    def test_transit_stock_is_only_under_goods_in_transit(self):
        p = snapshots.build_payload('2026-11-30')
        c = {x['k']: x for x in p['cats']}
        self.assertEqual((c['GIT']['usd'], c['RM']['usd']), (50.0, 100.0))

    def test_comparison_with_previous_snapshot(self):
        p = snapshots.build_payload('2026-11-30')
        self.assertEqual(p['meta']['prev']['asOf'], '2026-10-31')
        self.assertEqual(next(c for c in p['cats'] if c['k'] == 'RM')['prevUsd'], 80.0)
        self.assertIsNone(snapshots.build_payload('2026-10-31')['meta']['prev'])

    def test_saving_the_same_date_twice_keeps_one_row(self):
        snapshots.save(live.assemble(twin(i='a', usd='999'), DESC, '2026-11-30'))
        self.assertEqual(InventorySnapshot.objects.filter(as_of='2026-11-30').count(), 1)
        self.assertEqual(snapshots.build_payload('2026-11-30')['total']['usd'], 999.0)

    def test_snapshots_live_in_the_database_and_clearing_the_cache_keeps_them(self):
        cache = Path(tempfile.mkdtemp())                       # a stand-in cache folder: the real backend/cache is never touched by a test
        try:
            (cache / 'dataset-cache.json').write_text('{}')
            shutil.rmtree(cache)                               # "clear the cache"
            self.assertEqual(snapshots.available(), ['2026-10-31', '2026-11-30'])
            self.assertIsNotNone(snapshots.build_payload('2026-10-31'))
        finally:
            shutil.rmtree(cache, ignore_errors=True)
        src = Path(snapshots.__file__).read_text(encoding='utf-8')
        self.assertNotIn('CACHE_DIR', src)                     # the snapshot module has no path into the cache folder at all
        self.assertNotIn('.json', src.replace('compact', '').replace('JSON', '').split('def save')[1].split('def available')[0])

    def test_refresh_stores_todays_read_then_respects_the_ttl(self):
        calls = []
        fetch = lambda d: (calls.append(d), live.assemble(twin(i='a'), DESC, d))[1]   # noqa: E731
        self.assertIsNone(snapshots.refresh(fetch=fetch, today='2026-12-02'))
        snapshots.refresh(fetch=fetch, today='2026-12-02')
        self.assertEqual(calls, ['2026-12-02'])
        self.assertEqual(snapshots.available()[-1], '2026-12-02')

    def test_sap_failure_keeps_history_and_reports_it(self):
        def boom(d):
            raise sap.SapError('HTTP 503 — down')
        err = snapshots.refresh(fetch=boom, today='2026-12-02')
        self.assertIn('503', err)
        self.assertEqual(snapshots.available(), ['2026-10-31', '2026-11-30'])
        self.assertEqual(snapshots.build_payload(None, error=err)['meta']['readError'], err)

    def test_snapshot_command_is_idempotent_and_fails_loudly(self):
        fetch = lambda d: live.assemble(twin(i='n'), DESC, d)   # noqa: E731
        with mock.patch.object(live, 'fetch', side_effect=lambda d, log=None: fetch(d)), mock.patch.object(snapshots, 'refresh_history', return_value=None) as rh:
            call_command('snapshot_inventory', stdout=io.StringIO()); call_command('snapshot_inventory', stdout=io.StringIO())
        self.assertEqual(rh.call_count, 2)                        # the movements / ledger history is refreshed with every daily read
        self.assertEqual(InventorySnapshot.objects.count(), 3)
        with mock.patch.object(live, 'fetch', side_effect=sap.SapError('HTTP 500')):
            with self.assertRaises(CommandError):
                call_command('snapshot_inventory', '--retries', '2', '--wait', '0', stdout=io.StringIO(), stderr=io.StringIO())
        self.assertEqual(InventorySnapshot.objects.count(), 3)        # nothing lost

    def test_missing_month_end_is_flagged_and_never_back_dated(self):
        self.assertEqual(snapshots.month_ends_missing(['2026-10-31', '2026-11-30'], today='2026-12-05'), [])
        self.assertEqual(snapshots.month_ends_missing(['2026-10-31', '2026-11-29', '2026-12-01'], today='2026-12-05'), ['2026-11'])
        self.assertEqual(snapshots.month_ends_missing(['2026-10-31'], today='2026-12-05'), ['2026-11'])
        self.assertEqual(snapshots.month_ends_missing([], today='2026-12-05'), [])
        self.assertEqual(snapshots.month_ends_missing(['2026-12-13'], today='2026-12-14'), [])


def doc(mat, plant, mvt, qty, sign, post, doc='1', po='', supplier='', cancelled=False, batch=''):
    other = mvt in ('109', '110')
    return {'InventoryStockType': '02' if other else '10' if mvt in ('107', '108') else '06', 'IssuingOrReceivingStockType': '10' if other else '',
            'Material': mat, 'Plant': plant, 'GoodsMovementType': mvt, 'QuantityInBaseUnit': str(qty), 'DebitCreditCode': sign, 'MaterialDocument': doc, 'MaterialDocumentItem': '1',
            'MaterialDocumentYear': '2026', 'PurchaseOrder': po, 'Supplier': supplier, 'GoodsMovementIsCancelled': cancelled, 'Batch': batch,
            'to_MaterialDocumentHeader': {'PostingDate': f'/Date({int(__import__("datetime").datetime.fromisoformat(post).replace(tzinfo=__import__("datetime").timezone.utc).timestamp() * 1000)})/'}}


class TransitTests(TestCase):
    def mats(self):
        raw = live.assemble(twin(i='t', product='21000041', st='06', loc='', plant='2002', batch='', usd='100', rwf='150000', qty='50')
                            + twin(i='r', product='21000009', ptype='VERP', uom='PC'), DESC, '2026-12-14')
        return snapshots._expand(raw), raw

    def purchase(self):
        return snapshots._expand(live.assemble(twin(i='p', product='21000041', st='10', loc='', plant='2002', batch='', usd='100', rwf='150000', qty='50'), DESC, '2026-12-14'))

    def test_purchases_in_transit_are_stock_type_10_and_counted_as_goods_in_transit(self):
        self.assertEqual([(m['cat'], m['lines'][0]['st']) for m in self.purchase()], [('GIT', 'In transit (purchases)')])
        r = transit.build(self.purchase(), [], today='2026-12-14')['rows'][0]
        self.assertEqual((r['flow'], r['qty']), ('in', 50.0))

    def test_transit_is_only_in_goods_in_transit_and_of_which_shows_the_material_type(self):
        mats, raw = self.mats()
        self.assertEqual([m[0] for m in raw['mats'] if m[1] == '21000041'], ['GIT'])
        t = transit.build(mats, [], today='2026-12-14')
        self.assertEqual(t['ofWhich'], [{'mt': 'ROH', 'usd': 100.0, 'rwf': 150000}])
        self.assertEqual(t['totals']['usd'], 100.0)

    def test_days_in_transit_and_ageing_from_the_newest_goods_in_document(self):
        mats, _ = self.mats()
        docs = [doc('21000041', '2002', '351', 50, 'S', '2026-11-04', doc='A'), doc('21000041', '2002', '351', 10, 'S', '2026-12-04', doc='B', po='45')]
        r = transit.build(mats, docs, today='2026-12-14')['rows'][0]
        self.assertEqual((r['ageDays'], r['bucket'], r['sinceMvt'], r['since']), (10, '8–30 days', '351', '2026-12-04'))
        self.assertEqual(transit.build(mats, [], today='2026-12-14')['rows'][0]['bucket'], 'No goods-in document')

    def test_cross_check_lists_every_difference_and_hides_none(self):
        mats, _ = self.mats()
        mats = self.purchase()
        docs = [doc('21000041', '2002', '107', 80, 'S', '2026-12-01'), doc('21000041', '2002', '109', 30, 'S', '2026-12-05'),     # ledger 50 = stock 50
                doc('99999999', '2001', '107', 7, 'S', '2026-12-02')]                                                            # documents but no stock
        t = transit.build(mats, docs, today='2026-12-14')
        by = {r['mat']: r for r in t['rows']}
        self.assertEqual((by['21000041']['ledger'], by['21000041']['mvt107'], by['21000041']['diffLedger'], by['21000041']['diff107']), (50.0, 50.0, 0.0, 0.0))
        self.assertEqual([m['mat'] for m in t['mismatches']], ['99999999'])
        # 107 reversed by 108, 109 reversed by 110
        docs = [doc('21000041', '2002', '107', 100, 'S', '2026-12-01'), doc('21000041', '2002', '108', 20, 'H', '2026-12-02'), doc('21000041', '2002', '109', 40, 'S', '2026-12-03'),
                doc('21000041', '2002', '110', 10, 'H', '2026-12-04')]
        r = transit.build(mats, docs, today='2026-12-14')['rows'][0]
        self.assertEqual(r['mvt107'], 100 - 20 - 40 + 10)
        self.assertEqual(r['diff107'], 50 - 50)

    def test_cancelled_documents_do_not_set_the_age(self):
        mats = self.purchase()
        docs = [doc('21000041', '2002', '107', 50, 'S', '2026-12-10', cancelled=True), doc('21000041', '2002', '107', 50, 'S', '2026-12-01')]
        self.assertEqual(transit.build(mats, docs, today='2026-12-14')['rows'][0]['ageDays'], 13)


class BatchTests(TestCase):
    def test_details_and_history(self):
        d = batchmod.details({'Material': 'M', 'Batch': 'B', 'ManufactureDate': '/Date(1758240000000)/', 'ShelfLifeExpirationDate': '/Date(1805414400000)/', 'MatlBatchIsInRstrcdUseStock': True}, today='2026-12-14')
        self.assertEqual((d['manufactureDate'], d['shelfLifeExpiry'], d['restricted']), ('2025-09-19', '2027-03-19', True))
        self.assertEqual(d['daysToExpiry'], 95)
        items = [doc('M', 'P', '101', 5, 'S', '2026-11-01', doc='1'), doc('M', 'P', '261', 2, 'H', '2026-11-20', doc='2'), doc('M', 'P', '101', 3, 'S', '2026-10-01', doc='3', cancelled=True)]
        for i in items:
            i['MaterialBaseUnit'] = 'KG'
        with mock.patch.object(sap, 'get_all', side_effect=[[{'Material': 'M', 'Batch': 'B'}], items]):
            out = batchmod.fetch('M', 'P', 'B', today='2026-12-14')
        self.assertEqual((out['lastReceipt'], out['historyCount'], out['history'][0]['mvt']), ('2026-11-01', 3, '261'))

    def test_keys_are_validated_before_they_reach_a_filter(self):
        for bad in ("x' or 1 eq 1", '', 'a b'):
            with self.assertRaises(ValueError):
                batchmod.fetch(bad, 'P', 'B')


class GuardTests(TestCase):
    def test_the_source_is_read_only_and_never_a_file(self):
        base = Path(__file__).parent / 'inventory'
        src = ''.join((base / n).read_text(encoding='utf-8') for n in ('live.py', 'snapshots.py', 'transit.py', 'batch.py', 'views.py'))
        for bad in ('xlsx', 'openpyxl', 'read_excel', 'csv.reader', '"POST"', "'POST'", 'PATCH', 'DELETE', 'method='):
            self.assertNotIn(bad, src)
        self.assertEqual(sap.SERVICES['stockValue'].split('/')[-1], 'YY1_AIF_STOCK_VALUE_CDS')
        self.assertIn("method='GET'", Path(sap.__file__).read_text(encoding='utf-8'))
        self.assertNotIn("method='POST'", Path(sap.__file__).read_text(encoding='utf-8'))


class InventoryApiTests(Base):
    def setUp(self):
        super().setUp()
        InventorySnapshot.objects.all().delete()
        snapshots._state.update(at=0.0, error=None)
        snapshots.save(live.assemble(twin(i='a'), DESC, '2026-12-01'))
        self.p = mock.patch.object(snapshots, 'refresh_async', lambda: None)
        self.p.start()

    def tearDown(self):
        self.p.stop()
        super().tearDown()

    def test_needs_the_inventory_dashboard_on_every_endpoint(self):
        make('sam', dashboards=('sales',)); c, _ = login('sam')
        for path in ('/api/inventory/data', '/api/inventory/transit', '/api/inventory/batch?material=M&plant=P&batch=B'):
            self.assertEqual(c.get(path).status_code, 403, path)
        make('ivy', dashboards=('inventory',)); c, _ = login('ivy')
        r = c.get('/api/inventory/data'); self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['total']['usd'], 50.0)
        self.assertEqual(c.get('/api/inventory/data?asof=nope').status_code, 400)
        self.assertEqual(c.get('/api/inventory/data?asof=2026-12-05').json()['meta']['asOf'], '2026-12-01')       # later day -> the newest read before it
        r = c.get('/api/inventory/data?asof=2026-01-01'); self.assertEqual(r.status_code, 404); self.assertEqual(r.json()['first'], '2026-12-01')
        self.assertEqual(c.get('/api/inventory/batch?material=x%27&plant=P&batch=B').status_code, 400)

    def test_a_failed_sap_read_is_reported_with_the_saved_data(self):
        make('ivy', dashboards=('inventory',)); c, _ = login('ivy')
        snapshots._state['error'] = 'HTTP 503 — down'
        self.assertEqual(c.get('/api/inventory/data').json()['meta']['readError'], 'HTTP 503 — down')

    def test_transit_endpoint_reports_a_sap_outage(self):
        make('ivy', dashboards=('inventory',)); c, _ = login('ivy')
        with mock.patch.object(transit, 'fetch_documents', side_effect=sap.SapError('HTTP 500')):
            r = c.get('/api/inventory/transit')
        self.assertEqual(r.status_code, 502); self.assertIn('error', r.json())


class HistoryTests(TestCase):
    """Any past day is rebuilt from today's stock, the later movements and the ledger postings (inventory/history.py)."""
    NOW = live.assemble([dict(row('a', product='21000001', plant='2001', loc='4001', batch='B1', qty='100', usd='50', rwf='75000'), ValuationClass='3000')], DESC, '2026-12-14',
                        gl=({'3000': '13100000'}, {'13100000': 75000}))
    HIST = {'first': '2026-11-01', 'mats': {'21000009': ['Gone item', 'Z01', 'ROH', 'KG']},
            'movs': [['2026-11-02', '21000001', '2001', '4001', 'B1', '01', 40.0],       # receipt 2 Nov
                     ['2026-12-05', '21000001', '2001', '4001', 'B1', '01', -10.0],      # issue 5 Dec
                     ['2026-11-20', '21000009', '2001', '4001', '', '01', 5.0], ['2026-12-01', '21000009', '2001', '4001', '', '01', -5.0]],   # left stock since
            'led': [['2026-11-02', '21000001', '2001', '13100000', 50000.0], ['2026-12-05', '21000001', '2001', '13100000', 25000.0],
                    ['2026-11-20', '21000009', '2001', '13100000', 1000.0], ['2026-12-01', '21000009', '2001', '13100000', -1000.0]]}

    def at(self, day):
        r = history.rebuild(self.NOW, day, self.HIST)
        return {m[1]: m for m in r['mats']}, r

    def test_quantity_is_today_minus_the_movements_after_the_day(self):
        m, r = self.at('2026-12-01')
        self.assertEqual(m['21000001'][6], 110.0)                                  # 100 + the 10 issued on 5 Dec
        m, _ = self.at('2026-11-10')
        self.assertEqual(m['21000001'][6], 110.0)
        m, _ = self.at('2026-11-01')
        self.assertEqual(m['21000001'][6], 70.0)                                   # before the 2 Nov receipt of 40: 100 + 10 - 40

    def test_value_is_the_ledger_balance_up_to_the_day(self):
        m, r = self.at('2026-12-01')
        self.assertEqual((m['21000001'][7], r['glBalances']), (50000, {'13100000': 50000}))
        self.assertEqual(self.at('2026-12-14')[0]['21000001'][7], 75000)

    def test_a_material_that_has_left_stock_is_shown_on_the_days_it_was_held(self):
        m, _ = self.at('2026-11-25')
        self.assertEqual((m['21000009'][2], m['21000009'][6], m['21000009'][7]), ('Gone item', 5.0, 1000))
        self.assertNotIn('21000009', self.at('2026-12-05')[0])

    def test_the_page_answers_any_day_from_the_first_period(self):
        InventorySnapshot.objects.all().delete()
        snapshots.save(self.NOW); history.save(self.HIST)
        p = snapshots.build_payload('2026-12-01')
        m = p['meta']
        self.assertEqual((m['asOf'], m['method'], m['exact'], m['first'], m['basis'], m['history']), ('2026-12-01', 'rebuilt', True, '2026-11-01', '2026-12-14', True))
        self.assertEqual((p['mats'][0]['qty'], p['total']['rwf']), (110.0, 50000))
        self.assertEqual((m['prev']['asOf'], m['monthEndsMissing']), ('2026-11-30', []))        # compared with the previous month-end
        self.assertEqual(snapshots.build_payload('2026-12-14')['meta']['method'], 'saved')
        self.assertEqual(snapshots.build_payload()['meta']['method'], 'saved')
        self.assertIsNone(snapshots.build_payload('2026-10-31'))                               # before the first period: refused, not guessed
        self.assertEqual(snapshots.build_payload('2026-11-01')['mats'][0]['qty'], 70.0)

    def test_without_history_the_saved_reads_answer_as_before(self):
        InventorySnapshot.objects.all().delete()
        snapshots.save(self.NOW)
        self.assertEqual(snapshots.build_payload('2026-12-01'), None)
        self.assertFalse(snapshots.build_payload()['meta']['history'])


class SalesStockTests(TestCase):
    def test_a_past_day_keeps_special_stock_t_apart_from_the_plant_stock(self):
        from .inventory import history
        raw = live.assemble([dict(row('s', product='21000041', st='01', loc='', plant='2002', batch='', qty='5', usd='50', rwf='500'), InventorySpecialStockType='T'),
                             row('u', product='21000041', st='01', loc='', plant='2002', batch='', qty='9', usd='90', rwf='900')], DESC, '2026-12-14')
        hist = {'movs': [['2026-12-10', '21000041', '2002', '', '', '01|T', 5.0], ['2026-12-10', '21000041', '2002', '', '', '01', -5.0]], 'led': [], 'mats': {}, 'first': '2026-01-01'}
        before = history.rebuild(raw, '2026-12-01', hist)                      # before the goods issue: 14 on hand, nothing in transit
        self.assertEqual([(m[0], m[6]) for m in before['mats'] if m[6]], [('RM', 14.0)])
