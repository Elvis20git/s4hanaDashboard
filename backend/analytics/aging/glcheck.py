"""Second reconciliation: the open items per reconciliation account against the G/L balance of the same account at the same key date.

  open items   YY1_AIF_OPEN_ITEMS   AmountInCompanyCodeCurrency of the open items at K, summed per GLAccount (SAP sign)
  G/L balance  YY1_AIF_JOURNAL_REV  AmountInCompanyCodeCurrency of every posting on that account up to K (ledger, company code from .env)
Read on demand (a few seconds), never as part of the page. Every difference is listed; nothing is adjusted."""
from decimal import Decimal

from .. import sap
from ..config import CFG
from . import rules


def ledger_balances(accounts, key, fetch=None):
    """{account: cents} — the G/L balance of each account up to the key date (company code currency)."""
    led, cc = CFG.get('LEDGER') or '0L', CFG.get('COMPANY_CODE') or '2000'
    acc = ' or '.join(f"GLAccount eq '{a}'" for a in accounts)
    flt = f"Ledger eq '{led}' and CompanyCode eq '{cc}' and PostingDate le datetime'{key.isoformat()}T00:00:00' and ({acc})"
    params = {'$filter': flt, '$select': 'GLAccount,AmountInCompanyCodeCurrency'}
    rows = fetch(params) if fetch else sap.get_all('journal', 'YY1_AIF_JOURNAL_REV', params, page=5000)
    out = {a: 0 for a in accounts}
    for r in rows:
        out[r['GLAccount']] = out.get(r['GLAccount'], 0) + int((Decimal(str(r['AmountInCompanyCodeCurrency'])) * 100).to_integral_value())
    return out


def reconcile(open_items, key, fetch=None):
    """-> rows per account: open items (SAP sign), G/L balance, difference, item count. `open_items` = rules.open_at(...)."""
    per = {}
    for it in open_items:
        r = per.setdefault(it['gl'], {'side': it['side'], 'sides': set(), 'rwf': 0, 'n': 0})
        r['rwf'] += it['rwf'] * rules.SIGN[it['side']]            # back to SAP sign
        r['n'] += 1
        r['sides'].add(it['side'])
    bal = ledger_balances(sorted(per), key, fetch)
    rows = []
    for a in sorted(per):
        diff = per[a]['rwf'] - bal.get(a, 0)
        rows.append({'gl': a, 'sides': sorted(per[a]['sides']), 'n': per[a]['n'], 'openRwf': per[a]['rwf'] / 100, 'ledgerRwf': bal.get(a, 0) / 100, 'diffRwf': diff / 100})
    return rows
