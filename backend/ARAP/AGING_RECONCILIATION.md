# AR / AP aging — reconciliation

Source: `YY1_AIF_OPEN_ITEMS_CDS`, read 24 Dec 2026 (10,104 lines, 3 pages, ~12 s; ledger 0L, company 2000, account types D and K, filter sent by the code).
Nothing below was adjusted to match: every difference is listed with its cause.

## 1. Baseline of 12 Nov 2026 (USD) against live SAP at the same key date

| | Baseline AR | Live AR | Baseline AP | Live AP |
|---|---:|---:|---:|---:|
| Open items | 253 | 250 | 684 | 779 |
| Total outstanding | 3,860,089.30 | 2,860,700.36 | 3,103,340.15 | 1,681,830.71 |
| Not yet due | 2,882,432.68 (17) | 2,549,870.87 (9) | 827,287.24 (143) | 838,646.37 (184) |
| 1–30 days | −1,755,007.65 (40) | −1,757,093.68 (50) | 607,390.12 (120) | −487,750.19 (137) |
| 31–60 days | 1,901,200.75 (43) | 1,239,116.55 (29) | 280,680.65 (64) | 161,124.11 (71) |
| 61–90 days | −76,854.71 (17) | −77,610.71 (18) | 410,834.60 (51) | 345,290.41 (54) |
| Above 90 days | 908,318.23 (136) | 906,417.33 (144) | 977,147.54 (306) | 824,520.01 (333) |
| Parties with open items | 38 | 40 | 162 | 178 |
| Parties with a non-zero balance | 38 | 39 | 150 | 167 |
| Net credit (AR) / net debit (AP) | 11 | 14 | 14 | 51 |
| Largest party | 1000001: 2,337,253.01 | 1000001: 2,337,253.01 | 2000090: 440,846.68 | 2000091: 297,744.70 |

The baseline does **not** reproduce, and the cause is the baseline, not the rules. Item-by-item (side + party + document + USD amount): **839 match, 98 are baseline-only, 190 are live-only.**

| Group | Items | Cause |
|---|---:|---|
| Baseline-only | 96 | SAP shows them **cleared on 5–11 Nov** (88 of them on 10 Nov). The Excel files claim "saved 12 Nov 14:15" but still list them open: the export was taken before the 10 Nov clearing run. Treating clearings after 9 Nov as not yet done leaves only 6 baseline-only items. |
| Baseline-only | 2 | Document / amount not found live (changed or reversed after the export). |
| Live-only | 105 | **Special G/L code A (down payments)**, which the Excel exports excluded: 16 AR (net −28,024.77) and 89 AP (net 452,363.57). Included in every total (decision 1.A) and flagged in *Data Quality*. |
| Live-only | 85 | AP 78, AR 7: RE / SA / KZ / RV items posted 30 Dec 2025 – 12 Nov 2026, still open or cleared after 12 Nov. The view carries no creation date, so a late posting with an earlier posting date cannot be told apart from an item missing in the export. **Open SAP-side point: expose `AccountingDocumentCreationDate`.** |

The remaining per-category differences follow from these groups. The largest AR difference (31–60 days, −662k) and the AP total are explained by the 10 Nov clearing run and the special G/L items; they are not a rule defect.

The negative AR categories are real (unapplied credits). One journal entry with several lines for a party keeps every line (a test covers it).

## 2. Second check: open items against the G/L balance, key date 12 Nov 2026, RWF

Open items per reconciliation account (SAP sign) against the ledger balance of the same account (`YY1_AIF_JOURNAL_REV`, 0L, company 2000, postings up to the key date). Available in the app on *Data Quality & Reconciliation → Compare with the ledger*.

| Account | Side | Items | Open items | G/L balance | Difference |
|---|---|---:|---:|---:|---:|
| 12100000 | AR | 167 | 358,448,974 | 358,448,974 | 0 |
| 12110000 | AP | 89 | 664,771,382 | 664,771,382 | 0 |
| 12120000 | AR | 8 | 258,172,408 | 258,172,408 | 0 |
| 12300000 | AR | 59 | 3,593,420,529 | 3,593,420,529 | 0 |
| 21100000 | AP | 454 | −1,845,097,658 | −1,845,097,658 | 0 |
| 21190000 | AR | 16 | −41,285,982 | −41,285,982 | 0 |
| 21200000 | AP | 235 | −1,059,457,349 | −1,059,457,349 | 0 |
| 21300000 | AP | 1 | −174,193,062 | −174,193,062 | 0 |

Every account agrees to the franc. Side comes from `FinancialAccountType`, not from the account: 21190000 holds customer items and 12110000 supplier items.

## 3. Totals tie-out (in the app and in tests)
Categories = total, overdue + not yet due (+ no due date) = total, parties = total, items = total — per side, in USD and RWF, with and without every filter. Shown on *Data Quality & Reconciliation*.
