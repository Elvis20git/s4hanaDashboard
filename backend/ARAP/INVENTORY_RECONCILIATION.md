# Inventory reconciliation — stock view vs general ledger (RWF)

Read on **14 Dec 2026** (Kigali). Nothing here was adjusted to make figures agree; differences are stated as found.

**Stock side** — `YY1_AIF_STOCK_VALUE_CDS`, `StockValueInCCCrcy` (company-code currency, RWF), one valued row per key (duplicates removed, see PROMPT_INVENTORY.md), grouped by `ValuationClass`.
**Ledger side** — `YY1_AIF_JOURNAL_REV`, ledger `0L`, company `2000`, G/L accounts `13*`, `AmountInCompanyCodeCurrency` summed over all postings up to the latest posting date (13 Dec 2026), signed as returned. Lines are tied to a valuation class through their `Product` (the class that product has in the stock view). 8,197 lines, about 17 s to read.

## Result

| Valuation class | What it holds | Stock view (RWF) | G/L account | G/L balance (RWF) | Difference (stock − G/L) |
|---|---|---:|---|---:|---:|
| 3000 | Raw materials, utilities (ROH, ZPIP) | 2,788,768,756 | 13100000 | 2,788,734,844 | **+33,912** |
| 3040 | Spare parts (ERSA) | 2,454,636,373 | 13601010 | 2,454,636,364 | +9 |
| 3050 | Packaging (VERP) | 887,238,086 | 13500000 | 887,238,076 | +10 |
| 7900 | By-products (ZBYP) | 12,817,024 | 13300000 | 12,817,020 | +4 |
| 7920 | Finished goods (FERT) | 3,819,831,752 | 13400000 | 3,819,831,632 | +120 |
| (blank) | Non-valuated (UNBW) | 0 | — | — | 0 |
| **Total** | | **9,963,291,991** | | **9,963,257,936** | **+34,055** (0.0003 %) |

Reading: every stock account agrees with the stock view to within a few hundred RWF except raw materials (13100000), where the stock view is **RWF 33,912 higher**. That is far below any rounding of a single material but is **not explained by the data available** (candidates: a posting dated after the ledger read, a revaluation not yet in the ledger, a goods-in-transit posting booked to another account). Finance should look at 13100000 line items around the read time. It is left as is.

## Other `13*` accounts (not stock; excluded above)

| G/L account | Balance (RWF) | Note |
|---|---:|---|
| 13200000 | 427,414,455 | Postings carry raw-material products (class 3000) — looks like a price/revaluation or clearing account tied to raw materials. Purpose to be confirmed by Finance. |
| 13601000 | 34,427,637 | Mostly postings without a product (−698.6M) against products not in the stock view (+671.0M) — an order / clearing account, not stock. |
| 13601020 | 713,362,010 | Same pattern (+669.1M without product) — clearing. |
| 13811100 | −554,018,556 | Not a stock account. |
| 13400900 | −3,721,494 | Finished-goods related; not part of the stock balance above. |
| 13700000 | −237,879 | Small, not stock. |

Summing **all** `13*` accounts (RWF ~10.58B) would overstate stock by ~0.6B: that is why accounts are mapped one by one.

## USD figure
USD is `StockValueInDisplayCurrency` with `P_DisplayCurrency = 'USD'`: S/4HANA converts the company-code value inside the view. The **exchange-rate type and the rate date are not exposed by the view** and could not be read from the API; they are stated on the page as "applied inside the view" (ⓘ next to the USD/RWF switch). To state them precisely, SAP must either expose the rate (type, date) in the view or Finance must confirm the conversion settings of the display-currency parameter.

## How to repeat
`python backend/manage.py shell` then run the same two reads (`inventory.live.ENTITY`, journal filter above). A command for it is not provided on purpose: the mapping of accounts to valuation classes needs Finance's review each time.
