"""Take the daily inventory snapshot: one live read of the S/4HANA stock, stored for today's Kigali date (idempotent — running it again the same day
replaces that day's row). SAP gives stock "now" only, so these daily reads are the history.

Schedule it every day at 23:50 Kigali time (Windows Task Scheduler, server clock = Kigali, UTC+2):

  schtasks /Create /TN "AIF Inventory Snapshot" /SC DAILY /ST 23:50 /RU <service-account> /RP * ^
      /TR "cmd /c cd /d <repo>\\AIF-VITE && python backend\\manage.py snapshot_inventory"

Exit code 0 = stored, 1 = SAP could not be read after all retries (the task shows as failed). The month-end read is retried; a missed one is flagged on the
Inventory page until it exists.
"""
import time

from django.core.management.base import BaseCommand, CommandError

from analytics.inventory import snapshots
from analytics.periods import kigali_today, last_day


class Command(BaseCommand):
    help = 'Read the live SAP stock and store it as the snapshot of today (Kigali date).'

    def add_arguments(self, p):
        p.add_argument('--retries', type=int, default=3, help='attempts when SAP cannot be read (default 3; month-end days get at least 5)')
        p.add_argument('--wait', type=int, default=300, help='seconds between attempts (default 300)')

    def handle(self, *a, retries=3, wait=300, **o):
        today = kigali_today()
        if today == last_day(today[:7]):
            retries = max(retries, 5)                    # month-end: never give up early
        err = None
        for n in range(1, retries + 1):
            err = snapshots.refresh(force=True, today=today)
            if not err:
                self.stdout.write(f'inventory snapshot {today} stored (attempt {n})')
                herr = snapshots.refresh_history(force=True)        # movements + ledger postings: lets the page rebuild any past day
                self.stdout.write('inventory history refreshed' if not herr else f'inventory history NOT refreshed: {herr}')
                return
            self.stderr.write(f'attempt {n}/{retries} failed: {err}')
            if n < retries:
                time.sleep(wait)
        raise CommandError(f'inventory snapshot {today} FAILED after {retries} attempt(s): {err}')
