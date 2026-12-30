# Back-end handover — AR & AP aging, Inventory, Goods in transit

**Date:** 29 Dec 2026
**For:** the developer whose latest version covers **Sales and Production** only.
**Companion:** [`HANDOVER_FRONTEND_NEW_MODULES.md`](HANDOVER_FRONTEND_NEW_MODULES.md)

This replaces `HANDOVER_DJANGO_DEVELOPER.md` (14 Dec), which has no AR & AP and predates the purchase and sales directions of Goods in transit.

## 0. Starting point and how to apply

**Assumed baseline:** git commit `5775a58` plus `update_backend.patch` and `update_frontend.patch` (25 Nov, Sales + Production).

```bash
git apply --check docs/handover/new_modules_backend.patch      # dry run first
git apply --whitespace=nowarn docs/handover/new_modules_backend.patch
git apply --whitespace=nowarn docs/handover/new_modules_frontend.patch
```

Verified on a clean copy of that baseline: both patches apply, **303 back-end tests pass**, ESLint is clean, front-end tests pass and `vite build` succeeds. If your code has moved on, use `git apply --reject` and resolve the shared files in §7.

Nothing described here is committed in the source repository. The patches and documents are the hand-over.

## 1. Rules that apply to every new module

- Data comes from the **live SAP API only**. No spreadsheet or reference file is read at runtime.
- **GET only** towards SAP (`analytics/sap.py`).
- The server computes every figure. The browser formats, filters and sorts.
- Figures are **never adjusted** to match the ledger. Differences are shown.
- Credentials stay in `backend/config/.env`. They are not in the patches.

## 2. What is new

```
backend/analytics/
  aging/       rules.py (business rules)  engine.py (figures)  live.py (read + cache)  glcheck.py  report.py (Excel)  views.py
  inventory/   live.py  snapshots.py  history.py  transit.py  batch.py  views.py
  transit/     build.py (pure rules)  live.py (reads + cache)  views.py
  management/commands/   snapshot_inventory.py  check_inventory_view.py  export_presentation_seed.py
  migrations/            0002_inventorysnapshot.py  0003_inventoryhistory.py
  production/demo/       offline demo-pack seed (optional, not part of the product)
  tests_aging.py  tests_inventory.py  tests_transit.py  tests_demo_seed.py
```

## 3. Endpoints

All are guarded with `@guard(dashboard=…)`. The permission keys already exist in `auth/permissions.py`; an administrator only has to grant them.

| Method and URL | Permission | Purpose |
|---|---|---|
| `GET /api/aging/data?key&cur&view&customer&supplier&bucket&due&type&year` | `ar_ap_aging` | Whole page for one key date (default today, Kigali). `cur` = usd or rwf |
| `GET /api/aging/entry?doc&fy&key&cur` | `ar_ap_aging` | All lines of one journal entry |
| `GET /api/aging/gl-reconciliation?key` | `ar_ap_aging` | Open items per account against the G/L balance |
| `GET /api/aging/export.xlsx` | `ar_ap_aging` + export | Excel workbook (not for VIEWER) |
| `POST /api/aging/refresh` | `ar_ap_aging` | Read SAP again now |
| `GET /api/inventory/data?asof=YYYY-MM-DD` | `inventory` | Page payload for the latest or a past day |
| `GET /api/inventory/transit?asof` | `inventory` | Transit documents shown inside Inventory |
| `GET /api/inventory/batch?material&plant&batch` | `inventory` | Batch details and movements, on drill only |
| `GET /api/transit/data` | `goods_in_transit` | Whole Goods in transit page |

Error codes: `400` bad parameter · `404` no data for that day (Inventory) · `502` SAP could not be read · `503` nothing loaded yet. AR & AP returns `503` with `code: NOT_AVAILABLE` if the open-items view answers 403 or 404.

## 4. SAP services and authorisations

Add these to the communication user. Keys are those of `SERVICES` in `sap.py`.

| Key | Service | Used by | New in this patch |
|---|---|---|---|
| `openItems` | custom CDS `YY1_AIF_OPEN_ITEMS_CDS` | AR & AP | yes |
| `stockValue` | custom CDS `YY1_AIF_STOCK_VALUE_CDS` | Inventory, Transit | yes |
| `batch` | `API_BATCH_SRV` | Inventory | yes |
| `outbound` | `API_OUTBOUND_DELIVERY_SRV;v=0002` (`SAP_COM_0106`) | Transit (customer of a sale) | yes |
| `purchaseOrder` | `api_purchaseorder_2` (**OData V4**) | Transit | yes |
| `delivery` | `API_INBOUND_DELIVERY_SRV;v=0002` | Transit | already listed, now needed here |
| `matdoc` | `API_MATERIAL_DOCUMENT_SRV` | Inventory, Transit | already listed |
| `journal` | `YY1_AIF_JOURNAL_REV_CDS` | AR & AP check, Inventory | already listed |
| `bp`, `product` | Business Partner, Product | names | already listed |

The two custom CDS views must **exist and be published** in the target tenant.

`get_json` now converts an OData V4 `{"value": [...]}` answer into the V2 `{"results": [...], "__count": …}` shape, so callers did not change.

## 5. Module rules

### 5.1 AR & AP aging

Full text: `PROMPT_AGING.md`. Reconciliation: `AGING_RECONCILIATION.md`.

- **Source:** one row per customer (`D`) or supplier (`K`) line, cleared and open. The view has no filter of its own (about 657k rows), so the code sends ledger, company code and account type as `$filter` (about 10k rows).
- **A partial read is an error.** The row count must equal `$inlinecount` and IDs must be unique.
- **Open at key date K:** `PostingDate ≤ K` and (`ClearingDate` empty or `> K`).
- **Days overdue** = K − `NetDueDate`. Due on K is not overdue.
- **Categories:** Not yet due · 1–30 · 31–60 · 61–90 · Above 90 · No due date (empty or outside 1990–2100).
- **Overdue** = days > 0. **Overdue exposure** = more than 60 days. **Net position** = AR − AP.
- **Sign:** payables × −1. Credits are netted in their own category; nothing is floored at zero.
- **Special G/L items (down payments) are included** and flagged.
- **Money** is held as integer cents. USD is at the posting-date rate, not revalued.
- **Past dates** are rebuilt from posting and clearing dates. A clearing that was later reset leaves no trace.
- Customer names come from the Business Partner API because the view's `CustomerName` is empty.
- **Cache:** memory and `backend/cache/aging-open-items.json`; refreshed in the background after 15 minutes.

`PROMPT_AGING.md` says in one place that items without a due date sit in "Not yet due". The code has a separate **No due date** category (`aging/rules.py`). The code is correct.

### 5.2 Inventory

Full text: `PROMPT_INVENTORY.md`. Reconciliation: `INVENTORY_RECONCILIATION.md`.

- **Category:** stock type `06` or `10`, or special stock `T`, is **Goods in transit** whatever the material type, counted once. Otherwise by `ProductType`: ROH raw materials, VERP packaging, FERT finished goods, ERSA spare parts, ZPIP / ZBYP / UNBW other. (`PROMPT_INVENTORY.md` mentions only `06`; the code is correct.)
- **Duplicate rows:** the stock view returns every key twice. Rows are grouped by `ID`, never summed; the larger absolute value is kept and each case is counted.
- **Past days:** today's stock minus later signed movements. Value comes from the ledger balance up to the day; USD uses today's rate.
- **G/L account:** by valuation class, the `13*` account with the largest postings. Optional override file `backend/config/inventory_labels.json`.

### 5.3 Goods in transit

Full text: `PROMPT_GOODS_IN_TRANSIT.md`.

| Direction | Movements | Stock | Cleared by |
|---|---|---|---|
| Purchases (in) | 107 | type `10` | 108, 109, 110 |
| Sales (out) | 687 | special stock `T` | 688, or 601 less 602 |
| Between plants | 351 | type `06` | 352; arrivals attributed newest-first |

- Open shipments always add up to the stock view. Stock with no dispatch document is shown, never hidden.
- Inbound deliveries are open while the goods-movement status is not `C`. They carry no value.
- Open purchase orders ("on order") are **never added** to stock in transit. Service lines without a material are excluded and counted.
- Ageing: 0–7, 8–30, 31–60, over 60 days.

**Not verified on real data:** as of 14 Dec, SAP held no 687 / 688 posting, so the sales direction is covered by tests only.

## 6. Database, configuration and schedule

```bash
python backend/manage.py migrate      # adds InventorySnapshot and InventoryHistory
```

SAP gives stock "now" only, so the `InventorySnapshot` rows **are the history**. Back up `db.sqlite3`.

| `.env` key | Default | Meaning |
|---|---|---|
| `INVENTORY_TTL_MIN` | 15 (minutes) | Reuse of a stock read; Goods in transit uses it too |
| `AGING_TTL` | 900 (seconds) | Reuse of the open-items read |
| `COMPANY_CODE`, `LEDGER` | `2000`, `0L` | Scope, shared with Sales |

Neither TTL key is in `.env.example`.

**Watch out:** `.env.example` has comments on the same line as `SESSION_TTL_HOURS`, `SESSION_REMEMBER_DAYS` and `APP_URL`. The loader does not strip them, so a straight copy fails at start-up. Delete those trailing comments in your `.env`.

**Schedule the daily stock read** (not yet set up on any server; server clock on Africa/Kigali):

```
schtasks /Create /TN "AIF Inventory Snapshot" /SC DAILY /ST 23:50 /RU <service-account> /RP * /TR "cmd /c cd /d <repo> && python backend\manage.py snapshot_inventory"
```

A missed month-end shows an orange dot on the page. A late read is stored under the day it was really taken.

| Command | Purpose |
|---|---|
| `snapshot_inventory [--retries N --wait S]` | Store today's stock and refresh the history; exit 1 if SAP is unreadable |
| `check_inventory_view [--expect-clean]` | Report duplicate rows in the stock view |

Python requirements did not change.

## 7. Shared back-end files changed

| File | Change |
|---|---|
| `urls.py` | 9 routes |
| `models.py` | 2 models |
| `sap.py` | 5 services, OData V4 handling |
| `apps.py` | no warm-up during tests; "Loading data…" shown from the first request |
| `manage.py` | adds its folder to `sys.path` |
| `.gitignore` (root) | new ignore entries |
| `docs/DASHBOARD_CALCULATION_SPEC.md` | Sales spec updated (average price per MT, donut caption, table title) |

## 8. Check your installation

```bash
python backend/manage.py test analytics                       # 303 tests, no SAP needed
python backend/manage.py runserver 5180 --noreload
python backend/manage.py snapshot_inventory                   # first stock read, about a minute
python backend/manage.py check_inventory_view                 # live, read-only
```

Then compare with these dated readings. Live data moves, so look at structure and tie-outs, not exact equality.

- **AR & AP (24 Dec):** 10,104 lines in about 12 s; the eight reconciliation accounts agreed with the ledger to the franc at key date 12 Nov.
- **Inventory (14 Dec):** stock view RWF 9,963,291,991 against G/L RWF 9,963,257,936; difference +34,055, almost all on account 13100000.

## 9. Open items

| Item | Owner |
|---|---|
| Stock view returns duplicate rows; add the missing key field | SAP |
| Open-items view: restrict to 0L / 2000 / D, K; fill `CustomerName`; expose the creation date | SAP |
| Four impossible due dates in open items (e.g. year 3036) | SAP / Finance |
| Name fields (plant, location, group) missing from the stock view | SAP |
| Account 13100000 differs by about RWF 33.9k | Finance |
| USD conversion rate type and date are not exposed | Finance |
| Many 2025 purchase orders are still open and show as overdue | Procurement |
| Daily snapshot task not created | Developer |

**Not tested:** a real sign-in, and a real user without each of the three new permissions.
