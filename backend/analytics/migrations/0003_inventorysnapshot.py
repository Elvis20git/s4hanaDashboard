import json
import zlib
from datetime import datetime, timezone
from pathlib import Path

from django.db import migrations, models


def import_cached(apps, schema_editor):
    """Move the snapshots a first build left in backend/cache/inventory/ into the database (skipped when there are none)."""
    from analytics.config import CACHE_DIR
    Snap = apps.get_model('analytics', 'InventorySnapshot')
    for p in sorted((Path(CACHE_DIR) / 'inventory').glob('stock_*.json')):
        raw = json.loads(p.read_text(encoding='utf-8'))
        as_of = raw.get('asOf') or p.stem[6:]
        Snap.objects.update_or_create(as_of=as_of, defaults={
            'taken_at': datetime.fromtimestamp(p.stat().st_mtime, timezone.utc), 'source': (raw.get('src') or '')[:200],
            'quality': raw.get('quality') or {}, 'payload': zlib.compress(json.dumps(raw, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))})


class Migration(migrations.Migration):

    dependencies = [('analytics', '0002_auditlog_batchunitcost_billingline_customer_and_more')]

    operations = [
        migrations.CreateModel(
            name='InventorySnapshot',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('as_of', models.DateField(unique=True)),
                ('taken_at', models.DateTimeField()),
                ('source', models.CharField(blank=True, default='', max_length=200)),
                ('quality', models.JSONField(blank=True, default=dict)),
                ('payload', models.BinaryField()),
            ],
            options={'ordering': ['as_of']},
        ),
        migrations.RunPython(import_cached, migrations.RunPython.noop),
    ]
