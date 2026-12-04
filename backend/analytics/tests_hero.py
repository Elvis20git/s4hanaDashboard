"""The Production hero card, with the logic of the Sales hero: the headline covers the whole selected range, the four sub-cards show the newest
month of that range. Both blocks are built by the same function. No network. python backend/manage.py test analytics"""
import os

os.environ.setdefault('AIF_NO_WARMUP', '1')

from datetime import datetime, timezone  # noqa: E402

from django.test import SimpleTestCase  # noqa: E402

from .periods import effective_cfg  # noqa: E402
from .production import metrics, targets  # noqa: E402
from .tests_production import order  # noqa: E402

NOW = datetime(2026, 11, 19, 8, 0, tzinfo=timezone.utc)       # Kigali 19 Nov 2026: October is the latest closed month, November is open
CFG = effective_cfg({})


def data():
    o = [
        order('1', bf='2025-09-10', pq=10000, aq=10000, ac=5000.0),                         # 2025, closed
        order('2', bf='2025-12-05', pq=4000, aq=3000, ac=2000.0),
        order('3', bf='2026-01-20', pq=1000, aq=1000, ac=1000.0),
        order('4', bf='2026-05-10', pq=2000, aq=2000, ac=2000.0),
        order('5', bf='2026-08-12', pq=3000, aq=2500, ac=2500.0),
        order('6', bf='2026-09-10', pq=5000, aq=5000, ac=4000.0),
        order('7', bf='2026-10-05', pq=6000, aq=6000, ac=6000.0),
        order('8', m='11000001', d='Commercial Infant 1kg - Nootri Toto', bf='2026-10-15', pq=1000, aq=800, ac=900.0),
        order('9', bf='2026-11-10', pq=7000, aq=7000, ac=7000.0),                           # November is open: in neither block
    ]
    return {'from': '2025-07-01', 'asOf': '2026-11-19', 'builtAt': 'x', 'orders': o, 'counts': {}, 'targetCost': targets.NOT_AVAILABLE}


def payload(frm, to, kind='custom', **extra):
    return metrics.build_payload(data(), {'from': frm, 'to': to, 'period': kind, **extra}, now=NOW, cfg=CFG)


def hero(frm, to, kind='custom', **extra):
    return payload(frm, to, kind, **extra)['hero']


class HeroBlocksTests(SimpleTestCase):
    def test_headline_covers_the_whole_selected_range(self):
        ytd = hero('2026-01-01', '2026-10-31', 'ytd')['selection']
        aug = hero('2026-08-01', '2026-10-31')['selection']
        self.assertEqual((ytd['from'], ytd['to']), ('2026-01-01', '2026-10-31'))
        self.assertEqual(ytd['figures']['act'], 1000 + 2000 + 2500 + 5000 + 6000 + 800)
        self.assertEqual((aug['from'], aug['to']), ('2026-08-01', '2026-10-31'))                   # it follows FROM as well as TO, like the Sales headline
        self.assertEqual(aug['figures']['act'], 2500 + 5000 + 6000 + 800)
        self.assertEqual(hero('2026-01-01', '2026-09-30')['selection']['figures']['act'], 1000 + 2000 + 2500 + 5000)

    def test_sub_cards_show_the_latest_month_of_the_range(self):
        for frm, to, kind in (('2026-01-01', '2026-10-31', 'ytd'), ('2026-08-01', '2026-10-31', 'custom'), ('2025-07-01', '2026-10-31', 'all')):
            m = hero(frm, to, kind)['latestMonth']
            self.assertEqual((m['from'], m['to'], m['label']), ('2026-10-01', '2026-10-31', 'OCT 2026'), (frm, kind))
            self.assertEqual((m['figures']['plan'], m['figures']['act']), (7000, 6800))
        sep = hero('2026-07-01', '2026-09-30')['latestMonth']                                       # a range ending in September: September
        self.assertEqual((sep['from'], sep['to'], sep['figures']['act']), ('2026-09-01', '2026-09-30', 5000))

    def test_a_range_inside_one_month_has_identical_blocks(self):
        one = hero('2026-10-01', '2026-10-31', 'ym')
        self.assertTrue(one['sameRange'])
        self.assertEqual(one['selection'], one['latestMonth'])
        part = hero('2026-10-01', '2026-10-20')                                                     # a part of a month: the sub-cards show that part
        self.assertEqual((part['latestMonth']['from'], part['latestMonth']['to'], part['sameRange']), ('2026-10-01', '2026-10-20', True))
        day = hero('2026-10-31', '2026-10-31', 'today')
        self.assertEqual((day['latestMonth']['from'], day['latestMonth']['to'], day['sameRange']), ('2026-10-31', '2026-10-31', True))
        cross = hero('2026-09-20', '2026-10-20')                                                    # a range crossing months: the part of the last month inside it
        self.assertEqual((cross['latestMonth']['from'], cross['latestMonth']['to'], cross['sameRange']), ('2026-10-01', '2026-10-20', False))
        self.assertEqual(cross['selection']['from'], '2026-09-20')

    def test_open_month_is_in_neither_block(self):
        h = hero('2026-10-01', '2026-11-30')                                                        # selection reaches into open November
        self.assertEqual((h['selection']['to'], h['latestMonth']['to']), ('2026-10-31', '2026-10-31'))
        for blk in (h['selection'], h['latestMonth']):
            self.assertNotIn('9', blk['figures']['ids']['orders'])
            self.assertNotIn('9', blk['figures']['ids']['act'])
        self.assertEqual(hero('2026-01-01', '2026-11-30')['selection']['figures']['act'], 17300)   # November's 7,000 kg is not counted

    def test_labels(self):
        L = metrics.range_label
        self.assertEqual(L('2026-10-01', '2026-10-31'), ('OCT 2026', 'Oct 2026'))                    # one month
        self.assertEqual(L('2026-08-01', '2026-10-31'), ('AUG–OCT 2026', 'Aug–Oct 2026'))            # a range
        self.assertEqual(L('2025-07-01', '2026-10-31'), ('JUL 2025–OCT 2026', 'Jul 2025–Oct 2026'))   # across years
        self.assertEqual(L('2026-10-01', '2026-10-15'), ('1–15 OCT 2026', '1–15 Oct 2026'))          # partial
        self.assertEqual(L('2026-10-31', '2026-10-31'), ('31 OCT 2026', '31 Oct 2026'))
        self.assertEqual(L('2026-09-28', '2026-10-04'), ('28 SEP–4 OCT 2026', '28 Sep–4 Oct 2026'))
        self.assertEqual(L('2025-12-20', '2026-01-10')[1], '20 Dec 2025–10 Jan 2026')
        self.assertEqual(L('2024-02-01', '2024-02-29')[0], 'FEB 2024')                              # leap year
        h = hero('2026-01-01', '2026-10-31', 'ytd')
        self.assertEqual((h['latestMonth']['label'], h['selection']['label']), ('OCT 2026', 'JAN–OCT 2026'))

    def test_comparison_periods(self):
        h = hero('2026-08-01', '2026-10-31')
        m = h['latestMonth']['comparison']                                                          # the sub-cards: the month before the latest month
        self.assertEqual((m['from'], m['to'], m['label'], m['available']), ('2026-09-01', '2026-09-30', 'previous month', True))
        self.assertEqual(m['figures']['act'], 5000)
        s = h['selection']['comparison']                                                            # the headline: the same-length period before the range
        self.assertEqual((s['from'], s['to'], s['label']), ('2026-05-01', '2026-07-31', 'previous 3 months'))
        self.assertEqual(s['figures']['act'], 2000)
        ytd = hero('2026-01-01', '2026-10-31', 'ytd')                                               # year to date: the headline vs the same period last year
        self.assertEqual((ytd['selection']['comparison']['label'], ytd['selection']['comparison']['available']), ('same period last year', False))
        self.assertEqual(ytd['latestMonth']['comparison']['label'], 'previous month')               # while the sub-cards still compare the month with the month before
        part = hero('2026-09-20', '2026-10-20')['latestMonth']['comparison']                        # a part of a month: the same number of days before it
        self.assertEqual((part['from'], part['to'], part['label']), ('2026-09-11', '2026-09-30', 'preceding 20 days'))

    def test_comparison_is_hidden_before_the_data_start(self):
        h = hero('2025-07-01', '2025-12-31', 'ytd')                                                 # year to date 2025 starts at the data start: no earlier year
        self.assertFalse(h['selection']['comparison']['available'])
        self.assertIsNone(h['selection']['comparison']['figures'])
        self.assertEqual(h['selection']['comparison']['label'], 'same period last year')             # the UI says "No same period last year in the data"
        jul = hero('2025-07-01', '2025-07-31', 'ym')
        for blk in (jul['selection'], jul['latestMonth']):                                          # July 2025: the month before is before the data start
            self.assertFalse(blk['comparison']['available'])
            self.assertIsNone(blk['comparison']['figures'])
        self.assertTrue(hero('2025-09-01', '2025-09-30', 'ym')['latestMonth']['comparison']['available'])
        first = hero('2025-07-01', '2025-09-30')['latestMonth']['comparison']                      # latest month Sep 2025: previous month (Aug) is in the data
        self.assertTrue(first['available'])

    def test_channel_split_sums_to_the_headline(self):
        h = hero('2026-01-01', '2026-10-31', 'ytd')
        for blk in (h['selection'], h['latestMonth']):
            ch = blk['figures']['byChannel']
            self.assertEqual(ch['B2B']['act'] + ch['B2C']['act'], blk['figures']['act'])
        self.assertEqual(h['latestMonth']['figures']['byChannel']['B2C']['act'], 800)
        self.assertEqual(hero('2026-01-01', '2026-10-31', 'ytd', scope='B2C')['selection']['figures']['act'], 800)   # the scope filter applies to both blocks

    def test_payload_shape(self):
        p = payload('2026-10-01', '2026-10-31')
        self.assertIn('hero', p)
        for gone in ('kpi',):
            self.assertNotIn(gone, p)
        self.assertEqual(set(p['hero']), {'selection', 'latestMonth', 'sameRange'})
        for blk in (p['hero']['selection'], p['hero']['latestMonth']):
            self.assertEqual(set(blk), {'from', 'to', 'label', 'text', 'figures', 'comparison'})    # explicit names, no short keys
        self.assertIsNone(payload('2026-11-01', '2026-11-30')['hero'])                               # nothing closed in the selection

    def test_products_by_sku_total_ties_to_the_headline(self):
        p = payload('2026-08-01', '2026-10-31')
        self.assertEqual(p['sku']['total']['tot']['q'], p['hero']['selection']['figures']['act'])
        self.assertAlmostEqual(p['sku']['total']['tot']['v'], p['hero']['selection']['figures']['value'])
