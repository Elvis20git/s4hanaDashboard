"""Take the daily inventory snapshot: one live read of the S/4HANA stock, stored for today's Kigali date (idempotent — running it again the same day
replaces that day's row). SAP gives stock "now" only, so these daily reads are the history.

Schedule it every day at 23:50 Kigali time:

  50 23 * * * cd /srv/Dashboards/s4hanaDashboard && /usr/bin/docker compose exec -T backend python manage.py snapshot_inventory >> /var/log/aif-snapshot.log 2>&1

Exit code 0 = stored, 1 = SAP could not be read after all retries (the task shows as failed). The month-end read is retried; a missed one is flagged on the
Inventory page until it exists.
"""
import logging
import time

from django.core.management.base import BaseCommand, CommandError

from analytics.inventory import live as inv_live
from analytics.inventory import snapshots
from analytics.periods import kigali_today, last_day

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = 'Read the live SAP stock and store it as the snapshot of today (Kigali date).'

    def add_arguments(self, p):
        p.add_argument('--retries', type=int, default=3, help='attempts when SAP cannot be read (default 3; month-end days get at least 5)')
        p.add_argument('--wait', type=int, default=300, help='seconds between attempts (default 300)')

    def handle(self, *a, retries=3, wait=300, **o):
        t0 = time.monotonic()
        today = kigali_today()
        is_month_end = today == last_day(today[:7])
        if is_month_end:
            retries = max(retries, 5)
        logger.info('run starting date=%s retries=%d month_end=%s', today, retries, is_month_end)

        try:
            self._run(today=today, retries=retries, wait=wait)
        except CommandError:
            raise
        except Exception as exc:
            logger.exception('unexpected error: %s', exc)
            raise CommandError(str(exc)) from exc
        finally:
            logger.info('run finished date=%s elapsed=%.1fs', today, time.monotonic() - t0)

    def _run(self, today, retries, wait):
        err = None
        for n in range(1, retries + 1):
            fetch_stats = {}

            def timed_fetch(asof, _stats=fetch_stats):
                t = time.monotonic()
                raw = inv_live.fetch(asof, log=lambda m: logger.debug('sap: %s', m))
                _stats['elapsed'] = time.monotonic() - t
                _stats['quality'] = raw.get('quality') or {}
                return raw

            t_refresh = time.monotonic()
            err = snapshots.refresh(force=True, today=today, fetch=timed_fetch)
            refresh_elapsed = time.monotonic() - t_refresh

            if not err:
                q = fetch_stats.get('quality', {})
                fetch_elapsed = fetch_stats.get('elapsed', refresh_elapsed)
                save_elapsed = max(0.0, refresh_elapsed - fetch_elapsed)
                logger.info(
                    'sap fetch complete elapsed=%.1fs rows=%s keys=%s dropped=%s',
                    fetch_elapsed, q.get('rows', '?'), q.get('keys', '?'), q.get('droppedRows', '?'),
                )
                if q.get('severalValued'):
                    logger.warning('sap quality warning: %d key(s) with several valued copies', q['severalValued'])
                logger.info('snapshot stored date=%s attempt=%d/%d elapsed=%.1fs', today, n, retries, save_elapsed)

                hist_t0 = time.monotonic()
                herr = snapshots.refresh_history(force=True)
                hist_elapsed = time.monotonic() - hist_t0
                if herr:
                    logger.warning('history refresh failed elapsed=%.1fs error=%s', hist_elapsed, herr)
                else:
                    logger.info('history refreshed elapsed=%.1fs', hist_elapsed)
                return

            logger.warning('attempt %d/%d failed error=%s', n, retries, err)
            if n < retries:
                logger.info('waiting %ds before next attempt', wait)
                time.sleep(wait)

        raise CommandError(f'inventory snapshot {today} FAILED after {retries} attempt(s): {err}')
