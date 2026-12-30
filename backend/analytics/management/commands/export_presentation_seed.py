"""Export the seed of the offline Production presentation (prod_presentation/).

    python backend/manage.py export_presentation_seed --mode synthetic --out prod_presentation/seed
    python backend/manage.py export_presentation_seed --mode snapshot  --out prod_presentation/seed      (real data, CONFIDENTIAL, GET only)

`synthetic` (default) invents SAP-shaped records (no real figure, deterministic for a given --seed). `snapshot` reads the real raw records through
sap.py (read-only GETs, the same reads as production/build.py and the order detail) and runs them through the same pipeline.
Either way the payloads come from the real analytics/production functions: nothing is hand-written."""
from pathlib import Path

from django.core.management.base import BaseCommand

from analytics.production.demo import export, snapshot, synthetic


class Command(BaseCommand):
    help = 'Export the offline Production presentation seed (raw SAP-shaped records + the payloads the dashboard reads).'

    def add_arguments(self, parser):
        parser.add_argument('--mode', choices=('synthetic', 'snapshot'), default='synthetic')
        parser.add_argument('--out', default='prod_presentation/seed')
        parser.add_argument('--seed', type=int, default=synthetic.DEFAULT_SEED, help='random seed of the synthetic generator')

    def handle(self, *args, **opts):
        out, log = Path(opts['out']), self.stdout.write
        if opts['mode'] == 'snapshot':
            log('snapshot: reading the real records from SAP (GET only) …')
            raw, frm, today, built_at = snapshot.read(log=log)
            export.BUILT_AT = built_at
            data, payloads = export.build_payloads(raw, frm=frm, today=today, now=snapshot.now_for(today), built_at=built_at, log=log)
        else:
            log(f"synthetic: seed {opts['seed']}")
            raw = synthetic.generate(opts['seed'])
            frm, today = synthetic.PERIOD_FROM, synthetic.TODAY
            data, payloads = export.build_payloads(raw, frm=frm, today=today, log=log)
        m = export.write_seed(out, raw, payloads, opts['mode'], frm, today, log=log)
        log(f"orders {data['counts']['orders']} ({data['counts']['costed']} with cost), windows {m['counts']['windows']}, months {m['counts']['months']}")
