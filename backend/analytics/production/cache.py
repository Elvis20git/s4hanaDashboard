"""On-disk cache of the last production dataset (same idea and atomic write as analytics/datacache.py). Ignored when the scope or the
production rules changed. The data is every order, closed or not, so a month closing later does not make it stale."""
import json
import os
from datetime import datetime, timezone

from ..config import CACHE_DIR, CFG
from . import rules

FILE = CACHE_DIR / 'production-cache.json'
VERSION = 1


def scope():
    return {'from': CFG.get('PERIOD_FROM'), 'companyCode': CFG.get('COMPANY_CODE'), 'ledger': CFG.get('LEDGER'),
            'ruleVersion': rules.RULE_VERSION, 'version': VERSION}


def save(data, meta, path=None):
    p = path or FILE
    p.parent.mkdir(parents=True, exist_ok=True)
    doc = {'meta': {**meta, 'scope': scope(), 'savedAt': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}, 'data': data}
    tmp = p.with_suffix('.tmp')
    tmp.write_text(json.dumps(doc), encoding='utf-8')
    os.replace(tmp, p)


def load(path=None):
    """-> (data, meta) or None."""
    try:
        doc = json.loads((path or FILE).read_text(encoding='utf-8'))
        if doc['meta'].get('scope') != scope() or 'orders' not in doc['data']:
            return None
        return doc['data'], doc['meta']
    except Exception:
        return None
