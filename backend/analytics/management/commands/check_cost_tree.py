"""Read-only dataset-wide check of the Production "Cost details" tree (GET only, SAP API only).

    python backend/manage.py check_cost_tree

For every order: the tree plus the "Other postings" block must be every journal line of the order (no orphan line), the Cost details debit
subtotal must equal the order's actual cost, and the G/L table must tie. Reports the accounts found (with totals and order counts), the
unmapped accounts, the rework lines (finished goods issued to an order) and the material movement types other than the production flows."""
import collections

from django.core.management.base import BaseCommand

from analytics import sap
from analytics.config import CFG
from analytics.production import breakdown, build as pbuild, cost_tree, rules, targets


class Command(BaseCommand):
    help = 'Dataset-wide check of the Cost details tree: no orphan journal line, debit subtotal = order actual cost.'

    def handle(self, *args, **opts):
        data = pbuild.build(log=lambda m: None, mode='concurrent', workers=4)
        ids = [o['o'] for o in data['orders']]
        flt = {'$filter': f"Ledger eq '{CFG['LEDGER']}' and CompanyCode eq '{CFG['COMPANY_CODE']}'"}
        journal = sap.get_by_keys('journal', 'YY1_AIF_JOURNAL_REV', 'OrderID', ids, chunk=40, params=flt)
        comps = sap.get_by_keys('processOrder', 'A_ProcessOrderComponent_2', 'ManufacturingOrder', ids, chunk=40)
        mdocs = sap.get_by_keys('matdoc', 'A_MaterialDocumentItem', 'ManufacturingOrder', ids, chunk=40,
                                params={'$select': breakdown.MATDOC_SELECT, '$expand': 'to_MaterialDocumentHeader'})
        by = lambda rows, k: collections.defaultdict(list, {i: [r for r in rows if r.get(k) == i] for i in set(r.get(k) for r in rows)})  # noqa: E731
        j_by, c_by, m_by = by(journal, 'OrderID'), by(comps, 'ManufacturingOrder'), by(mdocs, 'ManufacturingOrder')
        orphans = debit_bad = gl_bad = rework = 0
        accounts = collections.defaultdict(lambda: {'lines': 0, 'orders': set(), 'usd': 0.0, 'unmapped': False, 'in_tree': False})
        other_types = collections.Counter()
        for o in data['orders']:
            r = breakdown.assemble_order(o, c_by[o['o']], j_by[o['o']], m_by[o['o']], {}, None, data.get('targetCost') or targets.NOT_AVAILABLE)
            cd, ck = r['costDetails'], r['checks']
            orphans += not ck['noOrphans']
            debit_bad += not ck['debitTies']
            gl_bad += not ck['glTies']
            for blk, in_tree in ((cd['accounts'], True), (cd['other']['accounts'], False)):
                for a in blk:
                    e = accounts[a['gl']]
                    e['lines'] += sum(len(x['docs']) for x in a['origins'])
                    e['orders'].add(o['o'])
                    e['usd'] += a['subtotal']['actualCost']
                    e['unmapped'] = a['unmapped']
                    e['in_tree'] = in_tree
                    rework += sum(1 for x in a['origins'] if x.get('rework'))
            for m in r['otherMovements']:
                other_types[m['type']] += m['lines']
        self.stdout.write(f'orders checked: {len(ids)}   journal lines (all accounts): {len(journal)}   material-document lines: {len(mdocs)}')
        self.stdout.write(f'orphan lines (tree + other postings != every journal line): {orphans} orders')
        self.stdout.write(f'debit subtotal != order actual cost: {debit_bad} orders   G/L table does not tie: {gl_bad} orders')
        self.stdout.write('G/L account | orders | total USD | where | name')
        for gl, e in sorted(accounts.items()):
            self.stdout.write(f"{gl} | {len(e['orders'])} | {round(e['usd'], 2)} | {'tree' if e['in_tree'] else 'other postings'} | "
                              f"{'(name not mapped)' if e['unmapped'] else cost_tree.ACCOUNT_NAMES[gl]}{' | in the actual-cost rule' if rules.is_cost_account(gl) else ''}")
        self.stdout.write(f"unmapped accounts: {sum(1 for e in accounts.values() if e['unmapped'])}   rework origins (finished goods issued): {rework}")
        self.stdout.write(f'other material movement types: {dict(other_types)}')
