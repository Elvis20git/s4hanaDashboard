"""AR / AP aging — the business rules, in ONE place. Pure functions: no network, no Django, no clock.

An item is one open-item line of a customer (FinancialAccountType D = receivable) or a supplier (K = payable).
  side        from FinancialAccountType ONLY — never from the account number, nor from which party field is filled.
  open at K   PostingDate <= K  and  (ClearingDate empty  or  ClearingDate > K)
  overdue     days = K - NetDueDate; an item due on K is NOT overdue (days = 0 -> "Not yet due")
  category    mutually exclusive: not yet due (<= 0) · 1-30 · 31-60 · 61-90 · above 90 · "No due date" (never guessed)
  sign        receivables as in SAP; payables x -1, so an amount owed is positive and a supplier debit balance is negative
  net         credit memos, payments and G/L credits stay in every balance, in the category of their own due date. Nothing is floored.
  currency    USD = functional currency at the posting-date rate (not revalued to K); RWF = company-code currency.
Amounts are held as integer cents, so every total is exact and every tie-out is an equality, not a tolerance.
"""
import re
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

SIDES = ('AR', 'AP')
SIDE_OF = {'D': 'AR', 'K': 'AP'}
SIGN = {'AR': 1, 'AP': -1}

BUCKETS = [('notdue', 'Not yet due'), ('d1_30', '1–30 days'), ('d31_60', '31–60 days'), ('d61_90', '61–90 days'), ('d90p', 'Above 90 days'), ('nodue', 'No due date')]
BUCKET_KEYS = [k for k, _ in BUCKETS]
OVERDUE_KEYS = ('d1_30', 'd31_60', 'd61_90', 'd90p')           # total overdue = every category with days > 0
EXPOSURE_KEYS = ('d61_90', 'd90p')                             # overdue exposure = more than 60 days

DOC_TYPES = {'RV': 'Billing document (invoice)', 'DR': 'Customer invoice (FI)', 'DG': 'Customer credit memo', 'DZ': 'Customer payment / residual',
             'SA': 'G/L account posting', 'RE': 'Supplier invoice (MM)', 'KR': 'Supplier invoice (FI)', 'KG': 'Supplier credit memo',
             'KZ': 'Supplier payment / residual', 'AB': 'Accounting document'}

_SENTINEL_MS = 2e14                       # SAP "no date" placeholders (year 0001 / 9999) and typos far outside any real posting
MIN_YEAR, MAX_YEAR = 1990, 2100


def parse_date(v):
    """'/Date(ms)/' -> (date | None, invalid). Empty -> (None, False). A date outside 1990-2100 is not guessed at: (None, True)."""
    if v in (None, ''):
        return None, False
    if isinstance(v, date):
        return v, False
    m = re.match(r'/Date\((-?\d+)', str(v))
    if not m or abs(int(m.group(1))) > _SENTINEL_MS:
        return None, True
    try:
        d = (datetime(1970, 1, 1) + timedelta(milliseconds=int(m.group(1)))).date()
    except (OverflowError, ValueError):
        return None, True
    return (d, False) if MIN_YEAR <= d.year <= MAX_YEAR else (None, True)


def cents(v):
    try:
        return int((Decimal(str(v)) * 100).to_integral_value())
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError(f'amount is not a number: {v!r}')


def make_item(r):
    """One SAP row -> an item. Raises ValueError for a row whose side or amount can not be read (the read then fails: never a smaller total)."""
    side = SIDE_OF.get(r.get('FinancialAccountType'))
    if side is None:
        raise ValueError(f"unexpected FinancialAccountType {r.get('FinancialAccountType')!r}")
    post, bad_post = parse_date(r.get('PostingDate'))
    if post is None:
        raise ValueError('a row has no valid PostingDate')
    docd, bad_doc = parse_date(r.get('DocumentDate'))
    due, bad_due = parse_date(r.get('NetDueDate'))
    clr, bad_clr = parse_date(r.get('ClearingDate'))
    if bad_clr:
        raise ValueError('a row has an invalid ClearingDate')
    s = SIGN[side]
    party = (r.get('Customer') if side == 'AR' else r.get('Supplier')) or ''
    return {
        'id': r.get('ID') or '', 'side': side, 'party': party, 'name': (r.get('CustomerName') if side == 'AR' else r.get('SupplierName')) or '',
        'doc': r.get('AccountingDocument') or '', 'fy': r.get('FiscalYear') or '', 'line': r.get('LedgerGLLineItem') or '',
        'type': r.get('AccountingDocumentType') or '', 'asg': (r.get('AssignmentReference') or '').strip(), 'sgl': r.get('SpecialGLCode') or '',
        'gl': r.get('GLAccount') or '', 'post': post, 'docdate': docd, 'due': due, 'clr': clr, 'clrje': r.get('ClearingJournalEntry') or '',
        'usd': s * cents(r.get('AmountInFunctionalCurrency')), 'rwf': s * cents(r.get('AmountInCompanyCodeCurrency')),
        'badDue': bad_due, 'badDoc': bad_doc,
    }


def is_open(it, key):
    return it['post'] <= key and (it['clr'] is None or it['clr'] > key)


def days_overdue(it, key):
    return None if it['due'] is None else (key - it['due']).days


def bucket_of(days):
    if days is None:
        return 'nodue'
    if days <= 0:
        return 'notdue'
    return 'd1_30' if days <= 30 else 'd31_60' if days <= 60 else 'd61_90' if days <= 90 else 'd90p'


def open_at(items, key):
    """The open items at the key date, each with its days overdue and category ('days', 'b')."""
    out = []
    for it in items:
        if is_open(it, key):
            d = days_overdue(it, key)
            out.append({**it, 'days': d, 'b': bucket_of(d)})
    return out


def month_ends(first, last):
    """Last day of every month from first's month up to (and including) the last month that ends on or before `last`."""
    out, y, m = [], first.year, first.month
    while True:
        nxt = date(y + (m == 12), 1 if m == 12 else m + 1, 1)
        end = nxt - timedelta(days=1)
        if end > last:
            return out
        out.append(end)
        y, m = nxt.year, nxt.month


def pct(part, whole):
    """Share in percent, None ('—') when the whole is zero or negative."""
    return None if whole is None or whole <= 0 else part / whole * 100
