"""The offline-presentation seed: deterministic, SAP-shaped, run through the REAL production pipeline, every request key present, totals tie. No network.
python backend/manage.py test analytics"""
import json
import os

os.environ.setdefault('AIF_NO_WARMUP', '1')

from django.test import SimpleTestCase  # noqa: E402

from . import sap  # noqa: E402
from .production import metrics, rules  # noqa: E402
from .production.demo import export, synthetic  # noqa: E402

FROM, TODAY = '2026-07-01', '2026-11-25'           # a short window keeps the test fast (5 months); the shipped seed uses 15


def _digest(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':'), default=str)


class SyntheticRecordsTests(SimpleTestCase):
    def test_deterministic_for_a_fixed_seed_and_different_for_another(self):
        a, b = synthetic.generate(7, TODAY, FROM), synthetic.generate(7, TODAY, FROM)
        self.assertEqual(_digest(a), _digest(b))
        self.assertNotEqual(_digest(a), _digest(synthetic.generate(8, TODAY, FROM)))

    def test_records_are_sap_shaped(self):
        raw = synthetic.generate(7, TODAY, FROM)
        self.assertEqual(set(raw), set(export.ENDPOINTS))
        self.assertTrue({'ManufacturingOrder', 'Material', 'ProductionPlant', 'TotalQuantity', 'MfgOrderPlannedEndDate'} <= set(raw['orders'][1]))
        self.assertTrue({'AmountInGlobalCurrency', 'AmountInCompanyCodeCurrency', 'GLAccount', 'OrderID', 'ReferenceDocumentType'} <= set(raw['journal'][0]))
        self.assertTrue({'MaterialDocument', 'GoodsMovementType', 'QuantityInBaseUnit', 'to_MaterialDocumentHeader'} <= set(raw['matdocs'][0]))
        self.assertTrue(raw['orders'][0]['ProductionPlant'] == '2002')                  # a grain order the module excludes

    def test_every_edge_case_is_present_in_the_shipped_scale_data(self):
        raw = synthetic.generate()
        mt = {m['GoodsMovementType'] for m in raw['matdocs']}
        self.assertTrue({'261', '262', '101', '531', '321'} <= mt)                       # issues, returns / reversals, receipts, by-products, a transfer
        self.assertTrue(any(m['GoodsMovementIsCancelled'] for m in raw['matdocs']))      # a cancelled issue (and its reversal)
        gls = {j['GLAccount'] for j in raw['journal']}
        self.assertTrue({'51100000', '51500000', '94301000', '55100000', '52070000', '52570000', '54400000'} <= gls)   # rework, receipt, settlement offsets
        self.assertTrue(gls - {'51100000', '51500000', '94301000', '55100000'} & {'54053000', '54093000', '54400000', '52070000'})
        data = export.build_dataset(raw, synthetic.PERIOD_FROM, synthetic.TODAY)
        orders = data['orders']
        self.assertTrue(any(o['bf'] >= '2026-11-01' or o['qd'] >= '2026-11-01' for o in orders))         # an open current month
        self.assertTrue(any(o['st'] == 'REL' and o['bf'] < '2026-11-01' for o in orders))                 # not technically complete in a closed month
        self.assertTrue(any(o['closedEmpty'] for o in orders))
        self.assertTrue(any(o['st'] == 'CRTD' for o in orders))
        self.assertTrue({'B2B', 'B2C'} == {o['ch'] for o in orders})
        self.assertEqual({o['c'] for o in orders}, set(rules.CATEGORIES))                                  # every category
        self.assertGreaterEqual(len(orders), 250)
        self.assertTrue(all(o['bt'] for o in orders if o['aq'] > 0))                                       # delivered batches for every delivered order


class SeedExportTests(SimpleTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        orig = (sap.get_all, sap.get_by_keys)
        sap.get_all = sap.get_by_keys = lambda *a, **k: (_ for _ in ()).throw(AssertionError('the seed export must never call SAP in synthetic mode'))
        try:
            cls.raw = synthetic.generate(7, TODAY, FROM)
            cls.data, cls.p = export.build_payloads(cls.raw, frm=FROM, today=TODAY, log=lambda m: None)      # runs the tie-out checks (raises if they fail)
        finally:
            sap.get_all, sap.get_by_keys = orig

    def test_every_request_the_demo_ui_can_make_has_a_payload(self):
        cfg = export.cfg_for(FROM)
        end = metrics.window_end(FROM, now=export.NOW, cfg=cfg)
        specs = export.window_specs(FROM, TODAY, end)
        self.assertIn(('ytd', '', ''), specs)                                          # the very first request
        for period, f, t in specs:
            for sc in export.SCOPES:
                self.assertIn(export.key(period, f, t, sc, 'auto'), self.p['data'], (period, f, t, sc))
        months = export.month_list(FROM, TODAY)
        self.assertEqual(len([s for s in specs if s[0] == 'custom']), len(months) * (len(months) + 1) // 2)      # every FROM -> TO month pair
        for sc in export.SCOPES:
            self.assertIn(f'ytd|{sc}', self.p['ytd'])
            for ym in months:
                self.assertIn(f'month|{ym}|{sc}', self.p['month'])
        for o in self.data['orders']:
            self.assertIn(f"order|{o['o']}", self.p['order'])

    def test_presets_follow_the_front_end_windows(self):
        self.assertEqual(export.preset_window('ytd', '2026-10-31', '2025-09-01'), ('2026-01-01', '2026-10-31'))
        self.assertEqual(export.preset_window('month', '2026-10-31', '2025-09-01'), ('2026-10-01', '2026-10-31'))
        self.assertEqual(export.preset_window('week', '2026-10-31', '2025-09-01'), ('2026-10-26', '2026-10-31'))     # Saturday: the week began Monday the 26th
        self.assertEqual(export.preset_window('today', '2026-10-31', '2025-09-01'), ('2026-10-31', '2026-10-31'))
        self.assertEqual(export.preset_window('l12', '2026-10-31', '2025-09-01'), ('2025-11-01', '2026-10-31'))
        self.assertEqual(export.preset_window('all', '2026-10-31', '2025-09-01'), ('2025-09-01', '2026-10-31'))

    def test_the_payloads_come_from_the_real_engine_and_tie_level_to_level(self):
        k = export.key('ytd', '2026-01-01', '2026-10-31', 'fg', 'auto')
        page, ytd = self.p['data'][k], self.p['ytd']['ytd|fg']
        fig = page['hero']['selection']['figures']
        self.assertEqual(round(fig['act']), round(ytd['total']['act']))                # headline = Level 1
        self.assertEqual(round(fig['value'], 2), round(ytd['total']['value'], 2))
        self.assertTrue(ytd['checks']['ok'])                                           # Level 1 months add up to its total
        for m in self.p['month'].values():
            self.assertTrue(m['checks']['ok'])                                         # Level 2 = the engine's KPIs of that month
        for oid, r in self.p['order'].items():                                         # Level 3: cost = Cost details debit subtotal, no orphan journal line
            c = r['checks']
            self.assertFalse(c['costTies'] is False or c['debitTies'] is False or c['glTies'] is False or c['noOrphans'] is False, oid)
        again = metrics.build_payload(self.data, {'from': '2026-01-01', 'to': '2026-10-31', 'period': 'ytd', 'scope': 'fg'}, now=export.NOW, cfg=export.cfg_for(FROM))
        again['load'] = page['load']
        self.assertEqual(_digest(again), _digest(page))                                # a re-run of the real function gives the very same payload

    def test_granularity_only_replaces_the_trend(self):
        for k, trend in self.p['trend'].items():
            base = self.p['data'][k.rsplit('|', 1)[0] + '|auto']
            self.assertNotEqual(trend, base['trend'])                                  # only stored when it differs
        self.assertTrue(self.p['trend'])

    def test_the_whole_export_is_deterministic(self):
        raw2 = synthetic.generate(7, TODAY, FROM)
        _, p2 = export.build_payloads(raw2, frm=FROM, today=TODAY, log=lambda m: None)
        self.assertEqual(_digest(self.p['data']), _digest(p2['data']))
        self.assertEqual(_digest(self.p['order']), _digest(p2['order']))

    def test_status_me_and_periods_for_the_demo_user(self):
        self.assertEqual(self.p['me']['user']['allowed_dashboards'], ['production'])
        self.assertEqual(self.p['status']['sources']['production']['asOf'], TODAY)
        rows = {r['period']: r for r in self.p['periods']['rows']}
        self.assertEqual(rows['2026-11']['closeStatus'], 'Open')                       # the current month is open
        self.assertEqual(rows['2026-10']['closeStatus'], 'Closed')
