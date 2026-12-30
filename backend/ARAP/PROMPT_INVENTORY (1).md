# Inventory module — data sources, rules, schedule, open SAP work

All SAP calls are read-only GETs through `backend/analytics/sap.py`. No spreadsheet is ever read (a test enforces it).

## Data sources — one line per figure
| Figure | Service → entity → field |
|---|---|
| Stock quantity | `YY1_AIF_STOCK_VALUE_CDS` → `YY1_AIF_STOCK_VALUE(P_DisplayCurrency='USD')/Results` → `MatlWrhsStkQtyInMatlBaseUnit` (unit `MaterialBaseUnit`) |
| Value USD | same → `StockValueInDisplayCurrency` |
| Value RWF | same → `StockValueInCCCrcy` (company-code currency) |
| Material / plant / location / batch | same → `Product`, `Plant`, `StorageLocation`, `Batch` |
| Stock type, special stock | same → `InventoryStockType` (01 unrestricted, 02 quality inspection, 06 in transit, 07 blocked), `InventorySpecialStockType` |
| Material type → category | same → `ProductType` (mapping below) |
| Description, group | `API_PRODUCT_SRV` → `A_ProductDescription.ProductDescription` (EN), `A_Product.ProductGroup` — skipped when the view carries them |
| Plant / location / group names | the view's own fields when present (below) → `backend/config/inventory_labels.json` → the code |
| Batch details | `API_BATCH_SRV` → `Batch` → `ManufactureDate`, `ShelfLifeExpirationDate`, `MatlBatchIsInRstrcdUseStock`, `LastGoodsReceiptDate`, `BatchIsMarkedForDeletion` |
| Batch movements, last receipt | `API_MATERIAL_DOCUMENT_SRV` → `A_MaterialDocumentItem` ($expand header `PostingDate`) by `Material`, `Plant`, `Batch`; last receipt = newest non-cancelled debit with movement 101 / 107 |
| Goods in transit documents | same service → items with `InventoryStockType eq '06'` (movement, `DebitCreditCode`, `PurchaseOrder`, `Supplier`, header `PostingDate`) |
| Days in transit | Kigali today − `PostingDate` of the newest non-cancelled goods-in document (107, else 351) of that material + plant |
| Stock GL account of a material | stock-view `ValuationClass` → account: for each valuation class, the `13*` account (`YY1_AIF_JOURNAL_REV`, ledger 0L, company 2000) with the largest absolute postings on products of that class. Override: `inventory_labels.json` `{"glAccounts": {"<class>": "<account>"}, "glNames": {"<account>": "<name>"}}`. Transit stock takes its class's account; non-valuated stock has none |
| G/L balance per account (section 5) | `YY1_AIF_JOURNAL_REV` → `AmountInCompanyCodeCurrency` summed per mapped account at read time, stored in the snapshot (`glBalances`); shown for the whole stock only, difference = RWF stock − balance |
| G/L cross-check | `YY1_AIF_JOURNAL_REV` → `AmountInCompanyCodeCurrency` by `GLAccount` — see INVENTORY_RECONCILIATION.md (documentation only, not on the page) |

## Stock-type and category rules
`InventoryStockType = 06` → **Goods in transit** (always, whatever the material type; counted once, never also in Raw materials or Packaging — the page shows "of which ROH …" as information only). Otherwise by `ProductType`: ROH → Raw materials · VERP → Packaging · FERT → Finished goods · ERSA → Spare parts · ZPIP, ZBYP, UNBW → Other. Quantities are totalled only inside one unit of measure.
Transit stock arises from MIGO 107 **and** from stock-transport-order transfers (351 / 352): the one line in transit today (21000041, plant 2002) has no 107 at all.

## Duplicate rows in the view (open SAP-side defect)
`YY1_AIF_STOCK_VALUE` returns **every key twice** (2,880 rows = 1,440 IDs): same `ID`, same quantity, every exposed field identical except the two value fields (one copy 0, one the real value). Both-zero pairs: 18 (UNBW 14, ZBYP 2, ERSA 2). The cause is a join inside the view whose discriminator is not exposed, so it cannot be named from the API.
**SAP request:** in the version-3 view, find the join that yields two rows per line (compare the two result rows in the CDS preview), expose its field, and either add it to the key or filter it to the wanted value. Then run `python backend/manage.py check_inventory_view --expect-clean` — it must report 0 duplicate rows.
Safety net until then (`inventory/live.py`): group by `ID`, never sum, keep the larger absolute value, keep both-zero lines at value 0, count every trigger (`quality` in the snapshot, the status log, an orange dot on the page and a line in the reconciliation dot).

## Names through the view (open SAP-side change)
Expected view fields (the code detects them in `$metadata`): `PlantName`, `StorageLocationName`, `ProductGroup`, `ProductGroupName`, `ProductDescription`. The Plant and Product-group APIs answer 403 for the communication user. When `ProductDescription` and `ProductGroup` are both present, `API_PRODUCT_SRV` is no longer called. First-read time **before: ~51–61 s**; after: to be measured once the fields exist.

## Snapshots and schedule
SAP gives stock "now" only, so the daily reads are the history. They are stored in the **database** (`InventorySnapshot`, one row per Kigali date, zlib-compressed JSON) — not in `backend/cache/`; clearing the cache never deletes them. Back up `db.sqlite3` accordingly.
Daily read, Windows Task Scheduler, 23:50 Kigali time (server clock on Africa/Kigali):
`schtasks /Create /TN "AIF Inventory Snapshot" /SC DAILY /ST 23:50 /RU <service-account> /RP * /TR "cmd /c cd /d <repo>\AIF-VITE && python backend\manage.py snapshot_inventory"`
Idempotent per date; exit code 1 when SAP could not be read (3 attempts, 5 minutes apart; 5 on a month-end day). A missed month-end shows an orange dot on the page until a snapshot of that last day exists — a late read is stored under the day it was really taken, never back-dated.

## Not done / needs a browser or SAP follow-up
Task Scheduler entry (server-side); the SAP view fix and name fields; a real sign-in and a user without the `inventory` permission; USD rate type/date; account 13100000 difference of RWF 33,912 (Finance).


## Reporting date: any day from the first S/4HANA period

The stock view has no key date, so a past day is **rebuilt** (`inventory/history.py`, table `InventoryHistory`, refreshed with every `snapshot_inventory` run and in the background about once a day):

| Figure on day D | Source |
|---|---|
| First period | earliest posting in `A_MaterialDocumentHeader` / the ledger (today: 2025-07-01) — Year, Month and the day picker start there |
| Quantity per material / plant / location / batch / stock type | today's stock minus every signed movement posted after D (`A_MaterialDocumentItem`, S = +, H = −; cancelled documents and their reversals both count, so they net out) |
| Value per material and plant | ledger balance of the stock accounts up to D (`YY1_AIF_JOURNAL_REV`, ledger 0L, company 2000), shared over the material's lines pro rata to quantity |
| G/L balance per account (section 5) | the same ledger sum up to D |
| USD | RWF ÷ today's RWF-per-USD (the view gives no rate for past days) |
| Comparison | the previous month-end (rebuilt, or the saved read when one exists) |

A day that has its own saved read is answered by that read. A day before the first period is refused (HTTP 404). Checks on the live data: today's quantity is reproduced from the documents for 5,464 of 5,513 lines (the rest are in-transit / no-location lines); rebuilding today from today's stock gives RWF 9,967,422,528 vs the view's 9,967,477,579 (0.0006 %). Lines with a negative balance on a past day (stock moved before it was booked in) are counted in `quality.negativeQtyLines` and shown on the page. Without a stored history the page falls back to the saved reads.
