"""The AR / AP aging workbook (.xlsx): Summary, Parties (AR and AP) and the item register — for the current key date and filters."""
import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter as L

HEAD = PatternFill('solid', fgColor='1B7A54')
MONEY = '#,##0.00;[Red]-#,##0.00'


def _sheet(ws, headers, rows, money_cols=()):
    ws.append(headers)
    for c in ws[1]:
        c.font = Font(bold=True, color='FFFFFF')
        c.fill = HEAD
        c.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
    for r in rows:
        ws.append(r)
    for i, h in enumerate(headers, 1):
        ws.column_dimensions[L(i)].width = max(12, min(40, len(str(h)) + 4))
    for col in money_cols:
        for c in ws[L(col)][1:]:
            c.number_format = MONEY
    ws.freeze_panes = 'A2'


def build_workbook(p):
    """p = engine.build(...) payload."""
    cur = p['meta']['cur'].upper()
    wb = Workbook()
    ws = wb.active
    ws.title = 'Summary'
    ws.append(['AIF Analytics — AR & AP aging'])
    ws['A1'].font = Font(bold=True, size=14)
    ws.append(['Key date', p['meta']['keyDate']])
    ws.append(['Currency', cur])
    ws.append(['Read from SAP (UTC)', p['meta'].get('readAt') or ''])
    ws.append(['Filters', ', '.join(f'{k}={v}' for k, v in p['meta']['filters'].items() if v and v != 'all') or 'none'])
    ws.append([p['meta']['currencyNote']])
    ws.append([])
    ws.append(['Category', f'Receivables ({cur})', 'Items', f'Payables ({cur})', 'Items'])
    for c in ws[ws.max_row]:
        c.font = Font(bold=True, color='FFFFFF')
        c.fill = HEAD
    ar, ap = p['hero']['AR'], p['hero']['AP']
    for a, b in zip(ar['buckets'], ap['buckets']):
        ws.append([a['label'], a['amt'], a['n'], b['amt'], b['n']])
    ws.append(['Total outstanding', ar['total'], ar['count'], ap['total'], ap['count']])
    ws.append(['of which overdue (days > 0)', ar['overdue'], ar['overdueN'], ap['overdue'], ap['overdueN']])
    ws.append(['Net position (AR − AP)', p['hero']['net']])
    for row in ws.iter_rows(min_row=9, min_col=2, max_col=5):
        for c in row:
            if isinstance(c.value, float):
                c.number_format = MONEY
    ws.column_dimensions['A'].width = 34
    for col in 'BCDE':
        ws.column_dimensions[col].width = 20
    for side, name in (('AR', 'Customers'), ('AP', 'Suppliers')):
        s = wb.create_sheet(name)
        heads = [name[:-1], 'Name', f'Total ({cur})', 'Items', f'Overdue ({cur})', 'Oldest overdue (days)'] + [f'{b["label"]} ({cur})' for b in ar['buckets']]
        rows = [[x['id'], x['name'], x['total'], x['n'], x['overdue'], x['maxDays']] + [x['b'][b['k']][0] for b in ar['buckets']] for x in p['parties'][side]]
        _sheet(s, heads, rows, money_cols=[3, 5] + list(range(7, 13)))
    s = wb.create_sheet('Items')
    heads = ['Side', 'Party', 'Name', 'Journal entry', 'Fiscal year', 'Line', 'Type', 'Assignment', 'Special G/L', 'G/L account', 'Posting date', 'Document date', 'Net due date',
             'Days overdue', 'Category', 'Amount USD', 'Amount RWF']
    labels = {b['k']: b['label'] for b in ar['buckets']}
    rows = [[i['s'], i['p'], i['pn'], i['doc'], i['fy'], i['ln'], i['t'], i['a'], i['g'], i['gl'], i['po'], i['dd'], i['du'], i['dy'], labels[i['b']], i['usd'], i['rwf']] for i in p['items']]
    _sheet(s, heads, rows, money_cols=[16, 17])
    q = wb.create_sheet('Data quality')
    _sheet(q, ['Check', 'Items', f'Net amount ({cur})', 'What it means'], [[c['label'], c['n'], c['amt'], c['note']] for c in p['quality']], money_cols=[3])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
