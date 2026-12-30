"""Goods in transit module: shipments from the 351 / 352 documents, the newest-first attribution of the stock in transit, inbound deliveries, the
API guard and the read-only guarantee. No network: SAP rows are plain dicts. Run: python backend/manage.py test analytics.tests_transit"""
import os
from pathlib import Path
from unittest import mock

os.environ.setdefault('AIF_NO_WARMUP', '1')

from django.test import TestCase  # noqa: E402

from . import sap  # noqa: E402
from .inventory import live as ilive, snapshots  # noqa: E402
from .jsutil import odata_date  # noqa: E402
from .models import InventorySnapshot  # noqa: E402
from .tests_auth import Base, login, make  # noqa: E402
from .transit import build, live, views  # noqa: E402
from .tests_inventory import row, DESC  # noqa: E402


def d(day):
    import datetime
    t = datetime.datetime.fromisoformat(day).replace(tzinfo=datetime.timezone.utc).timestamp()
    return f'/Date({int(t * 1000)})/'


def ship(doc, day, qty, mat='21000041', to='2002', frm='2001', item='2', po='4500000010', year='2026'):
    """The two items of a 351: issue from the sending plant (H, unrestricted) and receipt into transit (S, stock type 06)."""
    base = {'MaterialDocumentYear': year, 'MaterialDocument': doc, 'Material': mat, 'GoodsMovementType': '351', 'QuantityInBaseUnit': str(qty), 'MaterialBaseUnit': 'KG',
            'PurchaseOrder': po, 'PurchaseOrderItem': '10', 'to_MaterialDocumentHeader': {'PostingDate': d(day)}, 'Batch': '', 'StorageLocation': '', 'ReversedMaterialDocument': '0',
            'ReversedMaterialDocumentYear': '0000', 'ReversedMaterialDocumentItem': '0'}
    return [dict(base, MaterialDocumentItem='1', MaterialDocumentLine='1', MaterialDocumentParentLine='0', Plant=frm, StorageLocation='2001', Batch='B1', InventoryStockType='01', DebitCreditCode='H'),
            dict(base, MaterialDocumentItem=item, MaterialDocumentLine='2', MaterialDocumentParentLine='1', Plant=to, InventoryStockType='06', DebitCreditCode='S')]


def reverse(doc, orig, day, qty, mat='21000041', to='2002', year='2026'):
    return [{'MaterialDocumentYear': year, 'MaterialDocument': doc, 'MaterialDocumentItem': '2', 'MaterialDocumentLine': '2', 'MaterialDocumentParentLine': '1', 'Material': mat, 'Plant': to,
             'GoodsMovementType': '352', 'InventoryStockType': '06', 'DebitCreditCode': 'H', 'QuantityInBaseUnit': str(qty), 'MaterialBaseUnit': 'KG', 'ReversedMaterialDocumentYear': year,
             'ReversedMaterialDocument': orig, 'ReversedMaterialDocumentItem': '2', 'to_MaterialDocumentHeader': {'PostingDate': d(day)}}]


def stock(qty, usd, rwf, mat='21000041', plant='2002'):
    return [{'mat': mat, 'desc': 'Whey', 'mt': 'ROH', 'type': 'Raw material', 'uom': 'KG', 'plant': plant, 'plantName': '', 'qty': qty, 'usd': usd, 'rwf': rwf}]


TODAY = '2026-12-14'
DOCS = ship('4900000001', '2026-10-01', 100) + ship('4900000002', '2026-12-04', 40) + ship('4900000003', '2026-12-12', 30) + ship('4900000004', '2026-11-01', 10) + reverse('4900000009', '4900000004', '2026-11-02', 10)


class ShipmentTests(TestCase):
    def go(self, st=None, docs=None):
        return build.build(docs or DOCS, st if st is not None else stock(50, 500.0, 750000), [], {}, TODAY, odata_date)

    def test_a_reversed_dispatch_is_cancelled_and_never_counted(self):
        by = {l['doc']: l for l in self.go()['lots']}
        self.assertEqual(by['4900000004']['status'], 'Cancelled'); self.assertEqual(by['4900000004']['age'], None)
        self.assertEqual((by['4900000002']['fromPlant'], by['4900000002']['fromLoc'], by['4900000002']['batch']), ('2001', '2001', 'B1'))      # where it left from

    def test_the_stock_is_attributed_to_the_newest_dispatches_first(self):
        p = self.go(); by = {l['doc']: l for l in p['lots']}
        self.assertEqual([(by[k]['status'], by[k]['open']) for k in ('4900000003', '4900000002', '4900000001')], [('In transit', 30), ('Part received', 20), ('Received', 0)])
        self.assertEqual((by['4900000003']['age'], by['4900000003']['bucket'], by['4900000002']['age'], by['4900000002']['bucket']), (2, '0–7 days', 10, '8–30 days'))
        self.assertEqual(by['4900000001']['age'], None)                      # received: no days in transit

    def test_open_value_adds_up_to_the_stock_view(self):
        p = self.go()
        self.assertEqual((p['totals']['open'], p['totals']['usd'], p['totals']['rwf']), (2, 500.0, 750000))
        self.assertEqual(p['totals']['stockUsd'], 500.0)

    def test_stock_without_a_document_is_shown_not_hidden(self):
        p = self.go(stock(200, 2000.0, 3000000))        # the shipments on record explain 170 (30 + 40 + 100) -> 30 left over
        un = [l for l in p['lots'] if l['bucket'] == build.NO_DOC]
        self.assertEqual((len(un), un[0]['open'], un[0]['status'], p['quality']['undocumented']), (1, 30, 'In transit', 1))
        self.assertAlmostEqual(sum(l['usd'] for l in p['lots'] if l['status'] in build.OPEN_STATUSES), 2000.0, 1)
        self.assertEqual(len([l for l in self.go(stock(0, 0, 0))['lots'] if l['status'] in build.OPEN_STATUSES]), 0)


class InboundTests(TestCase):
    H = {'DeliveryDocument': '180000001', 'Supplier': '2000003', 'DeliveryDate': d('2025-09-03'), 'OverallGoodsMovementStatus': 'A', 'IncotermsClassification': 'CIF', 'IncotermsTransferLocation': 'Kenya',
         'HeaderGrossWeight': '350000.000', 'CreationDate': d('2025-09-03'), 'items': [{'DeliveryDocumentItem': '000010', 'Material': '21000002', 'ActualDeliveryQuantity': '350000.000', 'DeliveryQuantityUnit': 'KG',
                                                                                    'ReferenceSDDocument': '4500000002', 'ReferenceSDDocumentCategory': 'V', 'Plant': '2001'}]}

    def test_open_deliveries_are_overdue_or_on_the_way_and_received_ones_are_not_aged(self):
        late = build.build([], [], [self.H], {'21000002': 'SMP'}, TODAY, odata_date, {'S2000003': 'Interfood'})['inbound'][0]
        self.assertEqual((late['status'], late['overdue'], late['bucket'], late['supplierName'], late['items'][0]['desc'], late['items'][0]['po']), ('Overdue', 467, 'Over 60 days', 'Interfood', 'SMP', '4500000002'))
        soon = build.build([], [], [dict(self.H, DeliveryDate=d('2026-12-20'))], {}, TODAY, odata_date)['inbound'][0]
        self.assertEqual((soon['status'], soon['overdue'], soon['bucket']), ('On the way', -6, build.NOT_DUE))
        done = build.build([], [], [dict(self.H, OverallGoodsMovementStatus='C', ActualGoodsMovementDate=d('2025-09-10'))], {}, TODAY, odata_date)['inbound'][0]
        self.assertEqual((done['status'], done['overdue'], done['bucket'], done['received']), ('Received', None, '', '2025-09-10'))


class ApiTests(Base):
    def setUp(self):
        super().setUp()
        InventorySnapshot.objects.all().delete()
        snapshots._state.update(at=0.0, error=None)
        snapshots.save(ilive.assemble([dict(row('a', product='21000041', st='06', loc='', plant='2002', qty='50', usd='500', rwf='750000'),
                                            ValuationClass='3000'), ], DESC, '2026-12-01'))
        live._cache.update(at=0.0, val=None)
        self.ps = [mock.patch.object(snapshots, 'refresh_async', lambda: None),
                   mock.patch.object(live, 'fetch', return_value=(DOCS, [], {}, ([], [], []), {})), mock.patch.object(live, 'texts_for', return_value={})]
        [p.start() for p in self.ps]

    def tearDown(self):
        [p.stop() for p in self.ps]
        super().tearDown()

    def test_needs_the_goods_in_transit_dashboard(self):
        make('sam', dashboards=('inventory',)); c, _ = login('sam')
        self.assertEqual(c.get('/api/transit/data').status_code, 403)
        make('gil', dashboards=('goods_in_transit',)); c, _ = login('gil')
        r = c.get('/api/transit/data'); self.assertEqual(r.status_code, 200)
        j = r.json(); self.assertEqual((j['totals']['open'], j['meta']['asOf']), (2, '2026-12-01'))
        self.assertEqual(len(j['lots']), 4)        # four dispatches on record (one of them cancelled)

    def test_a_sap_failure_is_reported_not_hidden(self):
        make('gil', dashboards=('goods_in_transit',)); c, _ = login('gil')
        with mock.patch.object(live, 'fetch', side_effect=sap.SapError('HTTP 503')):
            self.assertEqual(c.get('/api/transit/data').status_code, 502)

    def test_the_source_is_read_only_and_never_a_file(self):
        base = Path(__file__).parent / 'transit'
        src = ''.join((base / n).read_text(encoding='utf-8') for n in ('build.py', 'live.py', 'views.py'))
        for bad in ('xlsx', 'openpyxl', 'read_excel', 'csv.reader', '"POST"', "'POST'", 'PATCH', 'DELETE', 'method='):
            self.assertNotIn(bad, src)


class OrderTests(TestCase):
    HEAD = [{'PurchaseOrder': '45', 'PurchaseOrderType': 'NB', 'PurchaseOrderDate': '2026-10-01', 'Supplier': '2000003', 'DocumentCurrency': 'USD', 'ExchangeRate': 1400.0, 'IncotermsClassification': 'CIF', 'IncotermsTransferLocation': 'Mombasa'},
            {'PurchaseOrder': '46', 'PurchaseOrderType': 'NB', 'PurchaseOrderDate': '2026-10-01', 'Supplier': '2000004', 'DocumentCurrency': 'RWF', 'ExchangeRate': 1.0},
            {'PurchaseOrder': '47', 'PurchaseOrderType': 'UB', 'PurchaseOrderDate': '2026-11-01', 'Supplier': '', 'DocumentCurrency': 'EUR', 'ExchangeRate': 1650.0}]

    def item(po, n, mat='21000002', amount=1000.0, qty=100.0, **kw):
        return dict({'PurchaseOrder': po, 'PurchaseOrderItem': n, 'Material': mat, 'PurchaseOrderItemText': 'SMP', 'Plant': '2001', 'OrderQuantity': qty, 'PurchaseOrderQuantityUnit': 'KG', 'NetAmount': amount,
                     'IsCompletelyDelivered': False, 'GoodsReceiptIsExpected': True, 'IsStatisticalItem': False, 'PurchasingDocumentDeletionCode': ''}, **kw)

    def line(po, n, day, open_q):
        return {'PurchaseOrder': po, 'PurchaseOrderItem': n, 'ScheduleLine': '1', 'ScheduleLineDeliveryDate': day, 'OpenPurchaseOrderQuantity': open_q}

    def calc(self, items, lines, inbound=()):
        return build.orders(self.HEAD, items, lines, list(inbound), {'S2000003': 'Interfood'}, TODAY, 1414.0)

    def test_open_lines_are_valued_on_the_open_share_in_both_currencies(self):
        o, nr, sv = self.calc([OrderTests.item('45', '10'), OrderTests.item('46', '10', amount=300000.0), OrderTests.item('47', '10', amount=200.0)],
                             [OrderTests.line('45', '10', '2026-12-10', 25.0), OrderTests.line('46', '10', '2026-12-20', 100.0), OrderTests.line('47', '10', '2026-12-01', 50.0)])
        by = {x['po']: x for x in o}
        self.assertEqual((by['45']['usd'], by['45']['rwf'], by['45']['status'], by['45']['overdue'], by['45']['supplierName']), (250.0, 350000, 'Overdue', 4, 'Interfood'))   # 25 of 100 open: USD 250 x 1400
        self.assertEqual((by['46']['rwf'], by['46']['usd'], by['46']['status'], by['46']['bucket']), (300000, round(300000 / 1414.0, 2), 'On order', build.NOT_DUE))
        self.assertEqual((by['47']['rwf'], by['47']['kind'], by['47']['bucket'], nr), (round(100.0 * 1650.0), 'Stock transfer', '8–30 days', 0))

    def test_closed_services_and_unexpected_receipts_are_not_goods_on_order(self):
        items = [OrderTests.item('45', '10'), OrderTests.item('45', '20', IsCompletelyDelivered=True), OrderTests.item('45', '30', GoodsReceiptIsExpected=False),
                 OrderTests.item('45', '40', mat=''), OrderTests.item('45', '50', IsStatisticalItem=True), OrderTests.item('45', '60', PurchasingDocumentDeletionCode='L')]
        lines = [OrderTests.line('45', n, '2026-12-20', 10.0) for n in ('10', '20', '30', '40', '50', '60')]
        o, _, services = self.calc(items, lines)
        self.assertEqual(([x['item'] for x in o], services), (['10'], 1))
        self.assertEqual(self.calc([OrderTests.item('45', '10')], [OrderTests.line('45', '10', '2026-12-20', 0.0)])[0], [])     # nothing open on any schedule line

    def test_an_open_inbound_delivery_makes_the_order_line_shipped_and_the_earliest_line_sets_the_date(self):
        inb = [{'DeliveryDocument': '180', 'OverallGoodsMovementStatus': 'A', 'items': [{'ReferenceSDDocument': '45', 'ReferenceSDDocumentItem': '000010', 'ReferenceSDDocumentCategory': 'V'}]}]
        o, _, _ = self.calc([OrderTests.item('45', '10')], [OrderTests.line('45', '10', '2026-12-30', 10.0), OrderTests.line('45', '10', '2026-12-20', 10.0)], inb)
        self.assertEqual((o[0]['stage'], o[0]['delivery'], o[0]['status'], o[0]['expected'], o[0]['lines'], o[0]['open']), ('Delivery created', '180', 'On the way', '2026-12-20', 2, 20.0))
        done = [dict(inb[0], OverallGoodsMovementStatus='C')]
        self.assertEqual(self.calc([OrderTests.item('45', '10')], [OrderTests.line('45', '10', '2026-12-20', 10.0)], done)[0][0]['stage'], 'On order')


def item(mvt, doc, qty, day, mat='31000001', plant='2001', st='01', sign='S', **kw):
    """One material-document item of a purchase or sales movement."""
    return dict({'InventorySpecialStockType': 'T' if mvt in ('687', '688', '601', '602') else '', 'MaterialDocumentYear': '2026', 'MaterialDocument': doc, 'MaterialDocumentItem': '1', 'Material': mat, 'Plant': plant, 'GoodsMovementType': mvt, 'InventoryStockType': st,
                 'DebitCreditCode': sign, 'QuantityInBaseUnit': str(qty), 'MaterialBaseUnit': 'KG', 'to_MaterialDocumentHeader': {'PostingDate': globals()['d'](day)}}, **kw)


def held(st, qty, usd, rwf, mat='31000001', plant='2001'):
    return [dict(stock(qty, usd, rwf, mat=mat, plant=plant)[0], st=st)]


def released(mvt, doc, of, qty, day):
    return item(mvt, doc, qty, day, st='02', sign='S' if mvt == '109' else 'H', ReferenceDocumentFiscalYear='2026', InvtryMgmtReferenceDocument=of, InvtryMgmtRefDocumentItem='1')


class PurchaseTests(TestCase):
    DOCS = [item('107', '50', 100, '2026-12-01', st='10', Supplier='2000003', PurchaseOrder='45'), released('109', '51', '50', 60, '2026-12-05'),
            item('107', '52', 30, '2026-12-10', st='10'), released('109', '53', '52', 30, '2026-12-11'), released('110', '54', '52', 5, '2026-12-12'),
            item('107', '55', 20, '2026-12-02', st='10'),
            item('108', '56', 20, '2026-12-03', st='10', sign='H', ReversedMaterialDocumentYear='2026', ReversedMaterialDocument='55', ReversedMaterialDocumentItem='1')]

    def test_what_is_left_of_each_receipt_comes_from_the_documents_that_name_it(self):
        p = build.build(self.DOCS, held('10', 45, 450.0, 600000), [], {}, TODAY, odata_date, {'S2000003': 'Interfood'})
        by = {l['doc']: l for l in p['lots']}
        self.assertEqual([(by[k]['status'], by[k]['open']) for k in ('50', '52', '55')], [('Part received', 40), ('Part received', 5), ('Cancelled', 0)])
        self.assertEqual((by['50']['flow'], by['50']['from'], by['50']['to'], by['50']['age'], by['50']['usd']), ('in', 'Interfood', '2001', 13, 400.0))
        self.assertEqual((len(p['lots']), p['totals']['usd'], p['totals']['stockUsd']), (3, 450.0, 450.0))      # nothing undocumented


class SalesTests(TestCase):
    OUT = dict(Delivery='80000100', DeliveryItem='10', Customer='1000014')

    def go(self, docs, st=(), **kw):
        return build.build(docs, list(st), [], {}, TODAY, odata_date, {'S1000014': 'Kigali Dairy'}, **kw)

    def test_a_consignment_is_open_until_the_delivery_is_issued_from_transit(self):
        docs = [item('687', '60', 100, '2026-12-10', **self.OUT), item('601', '61', 40, '2026-12-12', sign='H', **self.OUT)]
        p = self.go(docs, held('T', 60, 600.0, 900000))
        x = p['lots'][0]
        self.assertEqual((x['flow'], x['status'], x['open'], x['usd'], x['from'], x['to'], x['age'], x['delivery']), ('out', 'Part received', 60, 600.0, '2001', 'Kigali Dairy', 4, '80000100'))
        self.assertEqual((len(p['lots']), p['totals']['usd'], p['totals']['stockUsd'], p['quality']['salesPostings'], p['quality']['salesNoValue']), (1, 600.0, 600.0, 1, 0))
        done = self.go(docs + [item('601', '62', 60, '2026-12-13', sign='H', **self.OUT)])
        self.assertEqual((done['lots'][0]['status'], done['lots'][0]['open'], done['totals']['open']), ('Received', 0.0, 0))

    def test_a_reversal_cancels_and_a_direct_goods_issue_is_never_in_transit(self):
        docs = [item('687', '60', 100, '2026-12-10', **self.OUT), item('688', '63', 100, '2026-12-11', sign='H', **self.OUT)]
        self.assertEqual(self.go(docs)['lots'][0]['status'], 'Cancelled')
        self.assertEqual(self.go([item('601', '64', 10, '2026-12-11', sign='H', **self.OUT)])['lots'], [])

    def test_a_consignment_without_a_stock_line_is_listed_without_a_value_and_counted(self):
        p = self.go([item('687', '60', 100, '2026-12-10', **self.OUT)])
        self.assertEqual((p['lots'][0]['open'], p['lots'][0]['usd'], p['quality']['salesNoValue']), (100, 0.0, 1))

    def test_a_sale_and_a_plant_transfer_of_the_same_material_are_not_counted_twice(self):
        docs = [item('687', '60', 30, '2026-12-10', mat='21000041', plant='2002', **self.OUT)] + ship('4900000003', '2026-12-12', 50)
        p = self.go(docs, stock(50, 500.0, 750000) + [dict(stock(30, 300.0, 450000)[0], st='T')])
        self.assertEqual({(l['flow'], l['open'], l['usd']) for l in p['lots']}, {('out', 30, 300.0), ('transfer', 50, 500.0)})
        self.assertEqual((p['totals']['usd'], p['totals']['stockUsd']), (800.0, 800.0))

    def test_the_customer_comes_from_the_outbound_delivery_when_the_document_has_none(self):
        p = self.go([item('687', '60', 10, '2026-12-10', Delivery='80000100', DeliveryItem='10')], outbound={'80000100': {'SoldToParty': '1000014'}})
        self.assertEqual(p['lots'][0]['to'], 'Kigali Dairy')

    def test_stock_t_that_no_consignment_explains_is_shown_not_hidden(self):
        p = self.go([], held('T', 10, 100.0, 150000))
        self.assertEqual([(l['flow'], l['open'], l['bucket']) for l in p['lots']], [('out', 10, build.NO_DOC)])

    def test_the_inventory_snapshot_hands_special_stock_t_to_the_page_as_sales(self):
        raw = ilive.assemble([dict(row('s', product='21000041', st='01', loc='', plant='2002', qty='5', usd='50', rwf='75000'), InventorySpecialStockType='T'),
                              row('u', product='21000041', st='01', plant='2002', qty='9', usd='90', rwf='135000')], DESC, '2026-12-14')
        lines = live.stock_lines({'mats': snapshots._expand(raw)})
        self.assertEqual([(l['st'], l['qty']) for l in lines], [('T', 5.0)])                  # the unrestricted stock stays out
        self.assertEqual(sorted(m[0] for m in raw['mats']), ['GIT', 'RM'])
