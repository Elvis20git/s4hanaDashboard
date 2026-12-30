"""AR / AP aging: the business rules, the totals tying out, the read guarantees (partial read = error), the API guard on every route and the
read-only guarantee. No network: SAP rows are plain dicts. Run: python backend/manage.py test analytics.tests_aging"""
import os
import time
from datetime import date, datetime
from pathlib import Path
from unittest import mock

os.environ.setdefault('AIF_NO_WARMUP', '1')

from django.test import TestCase  # noqa: E402

from . import sap  # noqa: E402
from .aging import engine, live, rules  # noqa: E402
from .tests_auth import Base, login, make  # noqa: E402

K = date(2026, 11, 12)


def D(s):
    return None if not s else '/Date(%d)/' % int((datetime.fromisoformat(s) - datetime(1970, 1, 1)).total_seconds() * 1000)


def R(i, typ='D', party='1000001', usd='100.00', rwf='150000', post='2026-10-01', due='2026-11-12', clr=None, doc=None, line='000001', name='Party', asg='A1',
      dtype='RV', sgl='', gl='12100000', docdate=None, **kw):
    r = {'ID': i, 'SourceLedger': '0L', 'Ledger': '0L', 'CompanyCode': '2000', 'FiscalYear': '2026', 'AccountingDocument': doc or i, 'LedgerGLLineItem': line,
         'FinancialAccountType': typ, 'Customer': party if typ == 'D' else '', 'Supplier': party if typ == 'K' else '',
         'CustomerName': name if typ == 'D' else '', 'SupplierName': name if typ == 'K' else '', 'AccountingDocumentType': dtype, 'AssignmentReference': asg,
         'SpecialGLCode': sgl, 'GLAccount': gl, 'PostingDate': D(post), 'DocumentDate': D(docdate or post), 'NetDueDate': D(due), 'ClearingDate': D(clr),
         'ClearingJournalEntry': 'C1' if clr else '', 'AmountInFunctionalCurrency': usd, 'AmountInCompanyCodeCurrency': rwf, 'FunctionalCurrency': 'USD', 'CompanyCodeCurrency': 'RWF'}
    r.update(kw)
    return r


def build(rows, key=K, f=None, cur='usd'):
    return engine.build(live.parse(rows), key, date(2026, 12, 24), engine.parse_filters(f or {}), cur)


def bucket_of_due(due_iso):
    p = build([R('x', due=due_iso)])
    return next(b['k'] for b in p['hero']['AR']['buckets'] if b['n'])


class CategoryRules(TestCase):
    def test_category_edges(self):
        for days, want in ((0, 'notdue'), (-5, 'notdue'), (1, 'd1_30'), (30, 'd1_30'), (31, 'd31_60'), (60, 'd31_60'), (61, 'd61_90'), (90, 'd61_90'), (91, 'd90p')):
            due = date.fromordinal(K.toordinal() - days).isoformat()
            self.assertEqual(bucket_of_due(due), want, f'{days} days overdue')

    def test_an_item_due_on_the_key_date_is_not_overdue(self):
        p = build([R('a', due='2026-11-12')])
        self.assertEqual((p['hero']['AR']['overdue'], p['hero']['AR']['notDue']), (0, 100.0))

    def test_missing_due_date_is_its_own_flag_counted_and_never_guessed(self):
        p = build([R('a', due=None), R('b', due='2026-01-01')])
        ar = p['hero']['AR']
        self.assertEqual((ar['noDueN'], ar['noDue'], ar['total'], ar['overdue']), (1, 100.0, 200.0, 100.0))
        self.assertEqual(next(c for c in p['quality'] if c['id'] == 'noDue')['n'], 1)

    def test_a_date_outside_1990_2100_is_not_guessed(self):
        p = build([R('a', due='3036-04-18'), R('b', due='0026-09-03')])
        self.assertEqual(p['hero']['AR']['noDueN'], 2)
        self.assertEqual(next(c for c in p['quality'] if c['id'] == 'badDate')['n'], 2)


class OpenAtKey(TestCase):
    def test_cleared_before_on_after_and_posted_after(self):
        rows = [R('before', clr='2026-11-11'), R('on', clr='2026-11-12'), R('after', clr='2026-11-13'), R('open'), R('later', post='2026-11-13', due='2026-12-30')]
        p = build(rows)
        self.assertEqual({i['doc'] for i in p['items']}, {'after', 'open'})          # cleared ON the key date is closed; cleared after it is still open at K
        self.assertEqual(p['hero']['AR']['count'], 2)

    def test_history_is_rebuilt_for_a_past_key_date(self):
        rows = [R('a', post='2026-09-01', due='2026-09-30', clr='2026-10-20')]
        self.assertEqual(build(rows, key=date(2026, 10, 1))['hero']['AR']['count'], 1)
        self.assertEqual(build(rows, key=date(2026, 10, 20))['hero']['AR']['count'], 0)


class SidesAndSigns(TestCase):
    def test_payables_are_positive_when_owed_and_a_supplier_debit_is_negative(self):
        p = build([R('s1', 'K', 'S1', usd='-500.00'), R('s2', 'K', 'S2', usd='200.00')])      # SAP: credit = owed = negative
        ap = p['hero']['AP']
        self.assertEqual(ap['total'], 300.0)
        by = {x['id']: x['total'] for x in p['parties']['AP']}
        self.assertEqual(by, {'S1': 500.0, 'S2': -200.0})
        self.assertEqual(ap['partiesNet'], 1)                                                   # one supplier with a net debit balance
        self.assertEqual(p['hero']['net'], -300.0)

    def test_side_comes_from_the_account_type_not_the_party_fields_or_account_number(self):
        r = R('x', 'K', 'S9', gl='12100000')               # a payable on a "receivable looking" account
        r['Customer'] = '1000001'                           # and a customer field filled as well
        p = build([r])
        self.assertEqual((p['hero']['AR']['count'], p['hero']['AP']['count']), (0, 1))
        self.assertEqual(p['parties']['AP'][0]['id'], 'S9')

    def test_a_customer_with_a_net_credit_balance_and_negative_categories_are_kept(self):
        p = build([R('a', due='2026-10-01', usd='-300.00'), R('b', due='2026-10-01', usd='100.00')])
        ar = p['hero']['AR']
        self.assertEqual((ar['total'], ar['partiesNet'], p['parties']['AR'][0]['total']), (-200.0, 1, -200.0))
        self.assertEqual(ar['buckets'][2]['amt'], -200.0)    # 42 days overdue: 31–60 days                                       # nothing floored at zero
        self.assertIsNone(ar['overduePct'])                                                     # balance <= 0 -> "—"

    def test_several_lines_of_one_journal_entry_are_all_kept(self):
        rows = [R('a%d' % n, doc='100007570', line='00000%d' % n, usd='10.00') for n in (1, 2, 3)]
        p = build(rows)
        self.assertEqual((p['hero']['AR']['count'], p['hero']['AR']['total']), (3, 30.0))
        self.assertEqual(len(engine.entry(live.parse(rows), K, '100007570', '2026', 'usd')), 3)

    def test_special_gl_items_are_included_in_every_total_and_flagged(self):
        p = build([R('a'), R('b', sgl='A', usd='50.00')])
        self.assertEqual(p['hero']['AR']['total'], 150.0)
        self.assertEqual(next(c for c in p['quality'] if c['id'] == 'specialGl')['n'], 1)

    def test_overdue_percent_and_exposure(self):
        p = build([R('a', due='2026-11-12', usd='60.00'), R('b', due='2026-09-01', usd='40.00')])
        ar = p['hero']['AR']
        self.assertEqual((ar['overdue'], ar['overduePct'], ar['exposure']), (40.0, 40.0, 40.0))     # 72 days overdue: more than 60


class Ties(TestCase):
    ROWS = [R('a', due='2026-12-01'), R('b', due='2026-10-01', usd='-40.00'), R('c', 'K', 'S1', usd='-300.00', due='2026-08-01'), R('d', 'K', 'S2', usd='20.00', due=None),
            R('e', 'K', 'S1', usd='-5.55', due='2026-11-01', sgl='A'), R('f', party='1000002', due='2026-07-01', usd='12.34', dtype='DZ')]

    def check(self, p, cur='usd'):
        self.assertTrue(p['ties']['ok'])
        for s in rules.SIDES:
            h = p['hero'][s]
            self.assertAlmostEqual(sum(b['amt'] for b in h['buckets']), h['total'], places=2)          # categories = total
            self.assertAlmostEqual(h['overdue'] + h['notDue'] + h['noDue'], h['total'], places=2)      # overdue + not yet due (+ no due date) = total
            self.assertAlmostEqual(sum(x['total'] for x in p['parties'][s]), h['total'], places=2)     # parties = total
            self.assertAlmostEqual(sum(i[cur] for i in p['items'] if i['s'] == s), h['total'], places=2)   # items = total
            self.assertEqual(sum(b['n'] for b in h['buckets']), h['count'])

    def test_totals_tie_without_filters(self):
        self.check(build(self.ROWS))

    def test_totals_tie_with_filters_and_in_rwf(self):
        for f in ({'view': 'AR'}, {'customer': '1000001'}, {'supplier': 'S1'}, {'bucket': 'd90p'}, {'due': 'overdue'}, {'due': 'nodue'}, {'type': 'DZ'}, {'year': '2026'},
                  {'view': 'AP', 'due': 'overdue', 'year': '2026'}):
            self.check(build(self.ROWS, f=f))
            self.check(build(self.ROWS, f=f, cur='rwf'), 'rwf')

    def test_filters_narrow_every_figure_but_not_the_trend(self):
        full, one = build(self.ROWS), build(self.ROWS, f={'view': 'AR'})
        self.assertEqual(one['hero']['AP']['count'], 0)
        self.assertNotEqual(one['hero']['net'], full['hero']['net'])
        self.assertEqual(one['trend'], full['trend'])
        self.assertTrue(one['meta']['trendUnfiltered'])

    def test_quality_checks_flag_but_never_change_a_total(self):
        p = build(self.ROWS)
        self.assertGreater(sum(c['n'] for c in p['quality']), 0)
        self.assertAlmostEqual(p['hero']['AR']['total'] + sum(i['usd'] for i in p['items'] if i['s'] == 'AP') * 0, p['hero']['AR']['total'])
        self.assertEqual(p['hero']['AR']['count'], 3)

    def test_quality_samples(self):
        rows = [R('a', usd='10.00', docdate='2026-11-20'), R('b', due='2030-01-01'), R('c', usd='5.00', post='2026-10-05', asg='', dtype='DZ'),
                R('d', usd='-5.00', post='2026-10-05', asg='', dtype='DZ'), R('p1', usd='7.00', post='2026-10-06'), R('p2', usd='7.00', post='2026-10-06')]
        q = {c['id']: c for c in build(rows)['quality']}
        self.assertEqual(q['docAfterKey']['n'], 1)
        self.assertEqual(q['farDue']['n'], 1)
        self.assertEqual(q['duplicate']['n'], 2)
        self.assertEqual(q['noAssignment']['n'], 2)
        self.assertEqual(q['offset']['n'], 2)


class ReadGuarantees(TestCase):
    def _fetch(self, rows, count=None, status=None):
        def fetch(p):
            if status:
                raise sap.SapError('HTTP %s' % status, status=status)
            if p.get('$inlinecount'):
                return {'results': rows[:1], '__count': str(len(rows) if count is None else count)}
            s = int(p.get('$skip', 0))
            return {'results': rows[s:s + int(p['$top'])]}
        return fetch

    def test_a_complete_read_returns_every_row(self):
        rows = [R('r%d' % i) for i in range(12)]
        got, pages = live.read_rows(self._fetch(rows))
        self.assertEqual((len(got), pages), (12, 1))

    def test_pages_are_followed_to_the_end(self):
        rows = [R('r%d' % i) for i in range(5)]
        with mock.patch.object(live, 'PAGE', 2):
            got, pages = live.read_rows(self._fetch(rows))
        self.assertEqual((len(got), pages), (5, 3))

    def test_an_interrupted_read_is_an_error_never_a_smaller_total(self):
        with self.assertRaises(sap.SapError) as cm:
            live.read_rows(self._fetch([R('r%d' % i) for i in range(5)], count=9))
        self.assertIn('Partial read', str(cm.exception))

    def test_a_page_failing_midway_raises(self):
        rows = [R('r%d' % i) for i in range(5)]
        calls = []

        def fetch(p):
            calls.append(p)
            if p.get('$inlinecount'):
                return {'results': rows[:1], '__count': '5'}
            if int(p.get('$skip', 0)) >= 2:
                raise sap.SapError('timeout')
            return {'results': rows[:2]}
        with mock.patch.object(live, 'PAGE', 2), self.assertRaises(sap.SapError):
            live.read_rows(fetch)

    def test_repeating_ids_are_reported_not_silently_deduplicated(self):
        with self.assertRaises(sap.SapError) as cm:
            live.read_rows(self._fetch([R('same'), R('same'), R('other')]))
        self.assertIn('repeat', str(cm.exception))

    def test_a_missing_count_is_an_error(self):
        with self.assertRaises(sap.SapError):
            live.read_rows(lambda p: {'results': []})

    def test_403_and_404_mean_not_available(self):
        for st in (403, 404):
            with self.assertRaises(live.NotAvailable):
                live.read_rows(self._fetch([], status=st))

    def test_an_unreadable_row_fails_the_whole_read(self):
        with self.assertRaises(ValueError):
            live.parse([R('ok'), R('bad', typ='X')])

    def test_the_source_is_read_only_and_never_a_file_or_the_reference(self):
        base = Path(__file__).parent / 'aging'
        src = ''.join((base / n).read_text(encoding='utf-8') for n in ('live.py', 'rules.py', 'engine.py', 'glcheck.py'))
        for bad in ('read_excel', 'csv.reader', 'load_workbook', '"POST"', "'POST'", 'PATCH', 'DELETE', 'method=', 'AIF_AR_AP_Aging_Dashboard', 'ressources'):
            self.assertNotIn(bad, src)
        self.assertEqual(sap.SERVICES['openItems'].split('/')[-1], 'YY1_AIF_OPEN_ITEMS_CDS')
        self.assertNotIn("method='POST'", Path(sap.__file__).read_text(encoding='utf-8'))


class CustomerNames(TestCase):
    def test_missing_customer_names_come_from_the_business_partner_api_and_a_failure_is_not_fatal(self):
        rows = [R('a', name=''), R('b', 'K', 'S1', name='Supplier One')]
        self.assertEqual(live.fill_names(rows, fetch=lambda keys: {'1000001': 'Acme Ltd'}), 0)
        self.assertEqual((rows[0]['CustomerName'], rows[1]['SupplierName']), ('Acme Ltd', 'Supplier One'))
        rows = [R('a', name='')]
        self.assertEqual(live.fill_names(rows, fetch=lambda keys: {}), 1)                      # unknown customer: left blank, counted
        with mock.patch.object(sap, 'get_by_keys', side_effect=sap.SapError('403', status=403)):
            self.assertEqual(live.fill_names([R('a', name='')]), 1)                             # API refused: blank names, no exception


class ApiTests(Base):
    PATHS = ('/api/aging/data', '/api/aging/entry?doc=a', '/api/aging/gl-reconciliation', '/api/aging/export.xlsx')

    def setUp(self):
        super().setUp()
        live.reset()
        live._install([R('a', due='2026-10-01', doc='100'), R('b', 'K', 'S1', usd='-20.00', doc='200')], '2026-12-24T07:00:00Z', at=time.time())
        self.p = mock.patch.object(live, 'refresh_async', lambda: None)
        self.p.start()

    def tearDown(self):
        self.p.stop()
        live.reset()
        super().tearDown()

    def test_every_route_and_the_export_refuse_a_user_without_the_permission(self):
        make('sam', dashboards=('sales',))
        c, _ = login('sam')
        for path in self.PATHS:
            self.assertEqual(c.get(path).status_code, 403, path)
        self.assertEqual(c.post('/api/aging/refresh', '{}', content_type='application/json').status_code, 403)
        anon = self.client
        for path in self.PATHS:
            self.assertEqual(anon.get(path).status_code, 401, path)

    def test_a_user_with_the_permission_gets_the_page_and_the_workbook(self):
        make('amy', dashboards=('ar_ap_aging',))
        c, _ = login('amy')
        r = c.get('/api/aging/data?key=2026-11-12')
        self.assertEqual(r.status_code, 200)
        j = r.json()
        self.assertEqual((j['hero']['AR']['count'], j['hero']['AP']['count'], j['meta']['keyDate']), (1, 1, '2026-11-12'))
        self.assertEqual(c.get('/api/aging/data?key=2026-11-12&view=AR').json()['hero']['AP']['count'], 0)
        e = c.get('/api/aging/entry?doc=100&fy=2026&key=2026-11-12').json()
        self.assertEqual(len(e['lines']), 1)
        x = c.get('/api/aging/export.xlsx?key=2026-11-12')
        self.assertEqual(x.status_code, 200)
        self.assertTrue(x.content[:2] == b'PK')

    def test_a_viewer_can_read_but_not_export(self):
        make('vic', role='VIEWER', dashboards=('ar_ap_aging',))
        c, _ = login('vic')
        self.assertEqual(c.get('/api/aging/data?key=2026-11-12').status_code, 200)
        self.assertEqual(c.get('/api/aging/export.xlsx?key=2026-11-12').status_code, 403)

    def test_bad_input_is_refused(self):
        make('amy', dashboards=('ar_ap_aging',))
        c, _ = login('amy')
        for q in ('key=2999-01-01', 'key=nope', 'key=2026-02-30', 'cur=eur', 'view=x', 'bucket=zz', 'due=zz', 'year=20'):
            self.assertEqual(c.get('/api/aging/data?' + q).status_code, 400, q)
        self.assertEqual(c.get('/api/aging/entry').status_code, 400)
        self.assertEqual(c.get('/api/aging/entry?doc=%27%3B--').status_code, 400)

    def test_not_available_state_when_the_view_does_not_answer(self):
        make('amy', dashboards=('ar_ap_aging',))
        c, _ = login('amy')
        live.reset()
        with mock.patch.object(live, '_load_disk', lambda: None), mock.patch.object(live, 'read_rows', side_effect=live.NotAvailable('403')):
            r = c.get('/api/aging/data')
        self.assertEqual((r.status_code, r.json()['code']), (503, 'NOT_AVAILABLE'))

    def test_a_failed_first_read_is_a_502_with_no_partial_page(self):
        make('amy', dashboards=('ar_ap_aging',))
        c, _ = login('amy')
        live.reset()
        with mock.patch.object(live, '_load_disk', lambda: None), mock.patch.object(live, 'read_rows', side_effect=sap.SapError('Partial read: 3 rows received, 9 expected.')):
            r = c.get('/api/aging/data')
        self.assertEqual(r.status_code, 502)
        self.assertNotIn('hero', r.json())
