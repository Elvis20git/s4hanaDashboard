# AR / AP aging module — data sources, rules, open SAP work

All SAP calls are read-only GETs through `backend/analytics/sap.py`. No spreadsheet and no reference file is ever read at runtime (a test enforces it).
Page: `frontend/src/components/aging/`; API: `backend/analytics/aging/` (`rules.py` rules, `live.py` read + cache, `engine.py` figures, `glcheck.py`, `report.py`, `views.py`).

## Data sources — one line per figure
| Figure | Service → entity → field |
|---|---|
| Every item (side, party, document, dates, amounts) | `YY1_AIF_OPEN_ITEMS_CDS` → `YY1_AIF_OPEN_ITEMS` → `FinancialAccountType`, `Customer`/`Supplier`, `AccountingDocument`, `FiscalYear`, `LedgerGLLineItem`, `AccountingDocumentType`, `AssignmentReference`, `SpecialGLCode`, `GLAccount`, `PostingDate`, `DocumentDate`, `NetDueDate`, `ClearingDate`, `ClearingJournalEntry` |
| Amount USD / RWF | same → `AmountInFunctionalCurrency` (USD, posting-date rate) / `AmountInCompanyCodeCurrency` (RWF) |
| Supplier name | same → `SupplierName` |
| Customer name | `API_BUSINESS_PARTNER` → `A_BusinessPartner` → `BusinessPartnerFullName` (the view's `CustomerName` is empty on every row) |
| G/L balance (second reconciliation) | `YY1_AIF_JOURNAL_REV_CDS` → `YY1_AIF_JOURNAL_REV` → `AmountInCompanyCodeCurrency` by `GLAccount`, postings up to the key date, on demand |
| Cross-check of due dates | `API_OPLACCTGDOCITEMCUBE_SRV` — **not used**: HTTP 403 (no SAP_COM_0303 authorization) |

The read sends `FinancialAccountType in (D,K)`, `Ledger`, `CompanyCode` (`.env` `LEDGER`, `COMPANY_CODE`) as `$filter`: ~10k lines, 3 pages, ~12 s. It is checked against `$inlinecount` and for unique IDs; a partial or repeating read is an error, 403/404 shows "Not available from SAP yet". Kept in memory and in `backend/cache/aging-open-items.json`; refreshed in the background after 15 min (`AGING_TTL`), or by *Refresh from SAP*.

## Rules (`aging/rules.py`)
- Side from `FinancialAccountType` only (D receivable, K payable). Party key = side + party.
- Open at K: `PostingDate ≤ K` and (`ClearingDate` empty or `> K`). Days overdue = K − `NetDueDate`; due on K is not overdue.
- Categories: not yet due (≤ 0) · 1–30 · 31–60 · 61–90 · above 90 · **No due date** (empty or outside 1990–2100: SAP currently has 4 such dates, e.g. year 3036; shown there and flagged, never guessed).
- Payables × −1. Net, never floored: credits stay in the category of their own due date, categories can be negative.
- **Overdue** = every item with days > 0 (as in the baseline's "Total overdue"). **Overdue exposure** = more than 60 days. **Overdue %** = overdue ÷ total, "—" when total ≤ 0. **Net position** = AR − AP.
- **Special G/L items (down payments) are included** in every total and flagged (decision of 24 Dec 2026).
- History: past key dates and the month-end trend are rebuilt from the posting and clearing dates (data from 1 Jul 2025, the first S/4 period); no snapshots. Limit: a clearing that is later reset leaves no trace, so a past figure can drift. Add persisted month-end snapshots (as Inventory) if that matters.
- The key date is not bound by the closed-period rule (`periods.py`): aging is a balance at a date, not a flow. The trend marks a point whose month is not over.
- Permission: one, `ar_ap_aging`, on every endpoint (`data`, `entry`, `gl-reconciliation`, `refresh`, `export.xlsx`); the export also refuses a VIEWER. No name or amount is logged.

## Deviations from the reference file
The page is now the reference dashboard itself: its stylesheet (scoped, inside a shadow root so it cannot clash with the app's own `.tile`/`.chart` classes), its markup and its render code (tabs, charts, tables, drawer, CSV exports) are carried over unchanged (`frontend/src/components/aging/agingTemplate.js`, `agingEngine.js`, `styles/aging.css` are generated from it). Differences, all deliberate:
- Data comes from `/api/aging/data` (open items at the key date), not from the embedded extract; filtering, sorting and drill-down run in the page as in the reference.
- Added controls in the reference's own style: currency (USD/RWF), key date (Today / Last month-end / date / month-end list), Refresh from SAP, Export Excel (permission-gated). The reference's own dark-mode button is dropped; the app's theme switch drives it.
- "1–30 days" instead of "0–30 days" (the rule is days overdue > 0; the reference's own basis note says 1–30).
- Items with no valid due date sit in "Not yet due" and are flagged by the "Open item without a net due date" check (the reference had no such case). The SAP due-status symbol does not exist in the view, so that check and its status chip are replaced by the due-date logic.
- Source-file checks use the server's tie-out totals; the trend is the month-end series rebuilt from posting and clearing dates (unfiltered).
- The page background is the app's, not the reference's grey. The page does not use the app's DrillDrawer; it uses the reference's drawer.

## Open SAP-side points
1. The view has no filter of its own (all company codes, 4 ledgers, G/L lines: 656,804 rows). Restrict it to ledger 0L, company 2000 and types D/K; the code keeps sending the same `$filter`, so nothing changes when it is fixed.
2. `CustomerName` is empty on every row — fill it in the view (the page then stops calling the business-partner API).
3. Expose `AccountingDocumentCreationDate` (or the entry date) to explain items posted late with an earlier posting date (85 live-only items in the baseline reconciliation).
4. `$orderby` is refused, so paging has no guaranteed order; the read guards with count and uniqueness. A key-ordered view would remove the risk.
5. Fix the 4 impossible dates (net due year 3036 on 100002044, 100002045, 5100000534; year 0026 on 5100001447; two document dates).
6. SAP_COM_0303 (cube) is not authorised — only needed if the optional due-date cross-check is wanted.

## Checks
`python backend/manage.py test analytics` · `cd frontend && npx eslint src tests && node tests/run-all.mjs && npx vite build` · real-browser render with a payload dump: `node tests/render-aging-browser.mjs <dump.json>` (desktop 1366 and phone 390 widths, every tab, a full drill chain, key-date and currency change, and a user without the permission).
Not covered here, needs you in a browser: a real sign-in, a real user **without** `ar_ap_aging` (the check above uses a mocked session), Excel opening on your machine, the Windows layout on a physical phone.
