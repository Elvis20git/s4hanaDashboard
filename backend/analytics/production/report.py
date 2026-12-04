"""The "AIF Production Report" workbook (product x month, Quantity in MT + Amt-$), same layout as the reference file
`AIF Production Report.xlsx`: an "Order detail" sheet (source of every figure) and one sheet per year with SUMIFS formulas.
Built from the API dataset, closed periods only (the reporting window)."""
import datetime
import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter as L

from . import rules

MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
GROUPS = [('B2B', 'B2B — Institutional, government & tenders'), ('B2C', 'B2C — Commercial infant & mother')]
F, GREEN, LIGHT, BAND = 'Arial', '1E4A35', 'EEF7F1', 'DDEFE4'
QTY, AMT = '#,##0.0;(#,##0.0);"-"', '#,##0;(#,##0);"-"'


def producing_orders(data, window_end):
    """Orders with delivered quantity whose output date is in a closed period (the report shows production only)."""
    return [o for o in data['orders'] if o['aq'] > 0 and window_end and o['qd'] <= window_end]


def build_workbook(data, window_end, extracted=None):
    orders = producing_orders(data, window_end)
    orders.sort(key=lambda o: (o['qd'], o['o']))
    products = {}
    for o in data['orders']:
        products[o['m']] = (o['d'], o['ch'], o['c'])
    extracted = extracted or data.get('asOf', '')
    f_title, f_sub = Font(name=F, size=14, bold=True, color=GREEN), Font(name=F, size=9, italic=True, color='5F6B65')
    f_head, f_bold, f_norm = Font(name=F, size=10, bold=True, color='FFFFFF'), Font(name=F, size=10, bold=True), Font(name=F, size=10)
    f_input = Font(name=F, size=10, color='0000FF')
    fill_head, fill_grp, fill_tot = PatternFill('solid', fgColor=GREEN), PatternFill('solid', fgColor=LIGHT), PatternFill('solid', fgColor=BAND)
    thin, dot = Side(style='thin', color='C9D3CE'), Side(style='dotted', color='9AA8A1')
    center = Alignment(horizontal='center', vertical='center')

    wb = Workbook()
    det = wb.active
    det.title = 'Order detail'
    dh = ['Process order', 'Material', 'Description', 'Channel', 'Category', 'Status', 'Delivery date', 'Month', 'Delivered qty (MT)',
          'Actual cost (USD)', 'Cost in SAP']
    det.append(dh)
    for c in range(1, len(dh) + 1):
        x = det.cell(1, c)
        x.font, x.fill, x.alignment = f_head, fill_head, Alignment(horizontal='center', vertical='center', wrap_text=True)
    for o in orders:
        det.append([o['o'], o['m'], o['d'], o['ch'], o['c'], o['st'], datetime.datetime.strptime(o['qd'], '%Y-%m-%d'), o['qd'][:7],
                    round(o['aq'] / rules.KG_PER_MT, 3), round(o['ac'] or 0, 2), 'Yes' if o['ac'] else 'No'])
    N = len(orders) + 1
    for r in range(2, N + 1):
        for c in range(1, 12):
            det.cell(r, c).font = f_input
        for c in (1, 2, 8):
            det.cell(r, c).number_format = '@'
        det.cell(r, 7).number_format = 'dd-mmm-yyyy'
        det.cell(r, 9).number_format, det.cell(r, 10).number_format = '#,##0.000', '#,##0.00'
    det.cell(N + 2, 1, f"Source: SAP S/4HANA Public Cloud API (process orders, order items, order journal); built {extracted}. Closed periods only (to {window_end}). "
                       f"Finished goods only ({data['counts']['excluded']} Plant 2002 grain orders excluded). Orders with delivered quantity only. "
                       'Amt-$ is the actual production COST posted on the order (USD), not sales value.').font = f_sub
    for c, w in zip('ABCDEFGHIJK', [13, 11, 34, 9, 22, 9, 13, 10, 15, 16, 12]):
        det.column_dimensions[c].width = w
    det.freeze_panes = 'A2'
    det.auto_filter.ref = f'A1:K{N}'
    DQ, DA, DM, DMON = (f"'Order detail'!${c}$2:${c}${N}" for c in 'IJBH')

    years = sorted({o['qd'][:4] for o in orders}, reverse=True)
    for y in years:
        ws = wb.create_sheet(y, index=len(wb.sheetnames) - 1)
        yy = y[2:]
        ws['A1'], ws['A1'].font = 'PRODUCTION REPORT', f_title
        ws['A2'] = (f'Finished goods produced, {y}. Quantity = delivered quantity in MT, counted in the month of actual delivery. '
                    f'Amt-$ = actual production cost debited to the process orders (USD). Source: SAP S/4HANA API {extracted}.')
        ws['A2'].font = f_sub
        nocost = [o for o in orders if o['qd'][:4] == y and not o['ac']]
        if nocost:
            ws['A3'] = (f"{len(nocost)} order(s) in {y} delivered {sum(o['aq'] for o in nocost) / rules.KG_PER_MT:,.1f} MT with no actual cost in SAP; "
                        'their quantity is included and their Amt-$ shows as zero.')
            ws['A3'].font = Font(name=F, size=9, italic=True, color='B9852C')
        H1, H2, KEY = 5, 6, 7
        ws.cell(H1, 1, 'Item No.'), ws.cell(H1, 2, 'Item Description'), ws.cell(H1, 3, 'Channel')
        for c in (1, 2, 3):
            ws.merge_cells(start_row=H1, start_column=c, end_row=H2, end_column=c)
        blocks = [('YTD', None)] + [(f'{MON[i]}-{yy}', f'{y}-{i + 1:02d}') for i in range(12)]
        for b, (lab, key) in enumerate(blocks):
            c0 = 4 + b * 2
            ws.cell(H1, c0, lab)
            ws.merge_cells(start_row=H1, start_column=c0, end_row=H1, end_column=c0 + 1)
            ws.cell(H2, c0, 'Quantity'), ws.cell(H2, c0 + 1, 'Amt-$')
            if key:
                ws.cell(KEY, c0, key), ws.cell(KEY, c0 + 1, key)
        last = 4 + len(blocks) * 2 - 1
        for r in (H1, H2):
            for c in range(1, last + 1):
                x = ws.cell(r, c)
                x.font, x.fill, x.alignment = f_head, fill_head, center
                x.border = Border(left=thin if c >= 4 and c % 2 == 0 else None, bottom=thin)
        ws.row_dimensions[KEY].hidden = True
        row, sub_rows = KEY + 1, []
        for ch, lab in GROUPS:
            mats = sorted([m for m, v in products.items() if v[1] == ch], key=lambda m: products[m][0].lower())
            if not mats:
                continue
            ws.cell(row, 1, lab).font = f_bold
            for c in range(1, last + 1):
                ws.cell(row, c).fill = fill_grp
            row += 1
            first = row
            for m in mats:
                ws.cell(row, 1, m).number_format = '@'
                ws.cell(row, 2, products[m][0]), ws.cell(row, 3, ch)
                for b in range(1, len(blocks)):
                    c0 = 4 + b * 2
                    ws.cell(row, c0, f'=SUMIFS({DQ},{DM},$A{row},{DMON},{L(c0)}${KEY})')
                    ws.cell(row, c0 + 1, f'=SUMIFS({DA},{DM},$A{row},{DMON},{L(c0 + 1)}${KEY})')
                ws.cell(row, 4, '=' + '+'.join(f'{L(4 + b * 2)}{row}' for b in range(1, len(blocks))))
                ws.cell(row, 5, '=' + '+'.join(f'{L(5 + b * 2)}{row}' for b in range(1, len(blocks))))
                for c in range(1, last + 1):
                    ws.cell(row, c).font = f_norm
                row += 1
            ws.cell(row, 2, f'Total {ch}')
            for c in range(4, last + 1):
                ws.cell(row, c, f'=SUM({L(c)}{first}:{L(c)}{row - 1})')
            for c in range(1, last + 1):
                x = ws.cell(row, c)
                x.font, x.fill, x.border = f_bold, fill_grp, Border(top=thin)
            sub_rows.append(row)
            row += 2
        ws.cell(row, 2, 'TOTAL FINISHED GOODS')
        for c in range(4, last + 1):
            ws.cell(row, c, '=' + '+'.join(f'{L(c)}{r}' for r in sub_rows))
        for c in range(1, last + 1):
            x = ws.cell(row, c)
            x.font, x.fill, x.border = f_bold, fill_tot, Border(top=thin, bottom=thin)
        tot = row
        row += 1
        ws.cell(row, 2, 'Amt-$ per MT')
        for b in range(len(blocks)):
            c0 = 4 + b * 2
            ws.cell(row, c0 + 1, f'=IF({L(c0)}{tot}=0,0,{L(c0 + 1)}{tot}/{L(c0)}{tot})')
        for c in range(1, last + 1):
            ws.cell(row, c).font = Font(name=F, size=9, italic=True, color='5F6B65')
        for r in range(KEY + 1, row + 1):
            for c in range(4, last + 1):
                x = ws.cell(r, c)
                x.number_format = QTY if c % 2 == 0 else AMT
                x.border = Border(left=dot if c % 2 == 0 else None, top=x.border.top, bottom=x.border.bottom)
        ws.column_dimensions['A'].width, ws.column_dimensions['B'].width, ws.column_dimensions['C'].width = 11, 34, 8
        for c in range(4, last + 1):
            ws.column_dimensions[L(c)].width = 10.5 if c % 2 == 0 else 12
        ws.freeze_panes = ws.cell(KEY + 1, 4)
        ws.sheet_view.showGridLines = False
        ws.page_setup.orientation, ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 'landscape', 1, 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.print_title_cols = 'A:C'
    wb.active = 0
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
