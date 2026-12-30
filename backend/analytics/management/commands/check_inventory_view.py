"""Report the health of the SAP stock view: how many keys come back more than once (the open SAP-side defect), how many have no valued copy, and
which name fields the view exposes. After the SAP fix is live, run with --expect-clean: it exits 1 if any duplicate is still found.

  python backend/manage.py check_inventory_view [--expect-clean]
"""
from django.core.management.base import BaseCommand, CommandError

from analytics import sap
from analytics.inventory import live


class Command(BaseCommand):
    help = 'Read-only check of YY1_AIF_STOCK_VALUE: duplicate keys, zero-value lines, name fields.'

    def add_arguments(self, p):
        p.add_argument('--expect-clean', action='store_true', help='exit 1 when any key is still returned more than once')

    def handle(self, *a, expect_clean=False, **o):
        rows = sap.get_all('stockValue', live.ENTITY)
        _, q = live.dedupe(rows)
        fields = live.view_fields()
        for k, v in q.items():
            self.stdout.write(f'{k:>16}: {v}')
        self.stdout.write('name fields in the view: ' + (', '.join(sorted(fields & set(live.NAME_FIELDS))) or 'none (codes / label file are used)'))
        if expect_clean and (q['droppedRows'] or q['severalValued']):
            raise CommandError(f"the view still returns {q['droppedRows']} duplicate row(s) — the SAP-side fix is not live")
