# Developer update guide — bring the Django repository (back end + front end) to the current AIF Analytics product

**Audience:** the developer who maintains the Django + React/Vite repository.
**Goal:** after following this guide the repository behaves like the reference environment — same data (read from SAP S/4HANA through read-only OData), same screens, same numbers, same interactions.
**Reference state:** this working tree on 25 Nov 2026, on top of git commit `5775a58` ("Period drill-down: show VC between Volume and CM"). Nothing here is committed yet; the tree is the source of truth. Where this guide and the code disagree, the code wins.

---

## 0. How to apply (fastest path)

Two ready-made patches against commit `5775a58` are in `docs/handover/`:

| File | Contents |
|---|---|
| `update_backend.patch` | all back-end changes (modified + new files, tests, two small JSON test fixtures) |
| `update_frontend.patch` | all front-end changes (modified + new files, tests) |

```bash
git checkout 5775a58              # or the equivalent state of your repository
git apply --whitespace=nowarn docs/handover/update_backend.patch
git apply --whitespace=nowarn docs/handover/update_frontend.patch
```
Both were verified with `git apply --check` on a clean export of `5775a58`. If your repository has diverged, apply per file (`git apply --include='backend/analytics/production/*'` …) and resolve the modified shared files by hand using §3 and §4. Line endings: the tree uses CRLF in places; Git warns, nothing breaks.

Then:
1. Add the SAP authorisations of §1 and the settings of §2.
2. Start (§8). The **first start rebuilds the Production dataset from SAP once** (about a minute; the page shows "Loading data…"), then it is cached.
3. Run the verification of §9. Expected: **200 back-end tests pass; ESLint clean; front-end tests pass; `vite build` succeeds.**

What the patches add (counts): back end — a `production/` package (11 modules), shared period/cache modules, 5 test files, 1 management command, 8 modified shared files; front end — 24 new files (Production page and drill, tree table, period panel, loading indicator, view helpers, styles, 7 test files) and 17 modified shared files.

---

## 1. SAP prerequisites (everything is a read-only GET)

| Purpose | Service / entity | Notes |
|---|---|---|
| Order header, item, status, components | `API_PROCESS_ORDER_2_SRV` — `A_ProcessOrder_2`, `A_ProcessOrderItem_2`, `A_ProcessOrderStatus_2`, `A_ProcessOrderComponent_2` | planned qty, delivered qty, plan dates, system status (REL / TECO / DLV), reservation lines |
| Actual start date | `API_PROC_ORDER_CONFIRMATION_2_SRV` — `ProcOrdConf2` | |
| Production cost (all postings of an order) | custom CDS `YY1_AIF_JOURNAL_REV` | filtered by `Ledger` and `CompanyCode`; fields used: `OrderID, GLAccount, Product, Quantity, BaseUnit, ReferenceDocumentType (MKPF/AFRU/EBWP/EBWI), AccountingDocument, LedgerGLLineItem, PostingDate, Plant, DebitCreditCode, AmountInGlobalCurrency (USD), AmountInCompanyCodeCurrency (RWF), CompanyCodeCurrency` |
| Material documents (goods issues / receipts) | `API_MATERIAL_DOCUMENT_SRV` — `A_MaterialDocumentItem` with `$expand=to_MaterialDocumentHeader` (posting date) | movement types 261/262, 101/102, 531/532 are used; all others are listed, not used. Was 403 until the authorisation of 24 Nov 2026 |
| Delivered batches per order | custom CDS `YY1_AIF_ORDER_BATCH` | the same view Sales already reads; goods-receipt rows (movement 101, not cancelled) |
| Product names | `A_ProductDescription` (language EN) | |

Not available to the technical user and therefore **never estimated**: planned (standard) cost, planned activity quantities, cost centre / activity type, WIP. `docs/handover/SAP_REQUEST_PRODUCTION_DATA.md` is the request to SAP for them.

Hard rules: GET only; data comes only from the API (no Excel is read at start-up or by Production); credentials stay in `config/.env` (never in code, logs or patches).

---

## 2. Configuration (`backend/config/.env`, see `.env.example`)

| Key | Meaning |
|---|---|
| `PERIOD_FROM` | first day of the migration window (`2025-07-01`) |
| `PERIOD_CLOSED` / `PERIOD_OPEN` | comma-separated `YYYY-MM` overrides (`PERIOD_OPEN` wins). Otherwise a month is **closed once the current Africa/Kigali month is past it** |
| `LOAD_MODE` (`concurrent`\|`sequential`), `LOAD_WORKERS` (default 4) | how the periods are read from SAP |
| `COMPANY_CODE`, `LEDGER`, `SALES_ORG`, `OVERHEAD_GL`, `BATCH_CHUNK` | existing scope keys |
| `SPREADSHEET_AUTOLOAD` | `0` (default): Excel is never read at start-up |
| `REPORT_TO` | **removed**: the window end is derived on every build (last day of the latest closed period) |

Runtime files (git-ignored): `backend/cache/dataset-cache.json` (Sales), the Production dataset cache (`production/cache.py`, `scope()`-keyed), `config/period_overrides.json` (manual period overrides saved from the UI).

---

## 3. Back end

### 3.1 New / changed files

| File | Role |
|---|---|
| `analytics/periods.py` (new) | **one** helper decides period status (closed/open, manual override, loaded, errors, Kigali time) and the window end. Sales, Production, the Periods panel and the "Data through" pill all use it |
| `analytics/datacache.py` (new) | on-disk cache of the Sales dataset; reused at start-up until Refresh |
| `analytics/state.py` | state for `api`, `spreadsheet` and **`production`**; non-blocking loader (`start_refresh`, progress per period, `warming` flag for "Loading data…"); `load_production` runs after Sales and can never break it; `production_period_statuses` |
| `analytics/sap.py` | services `matdoc`, `processOrder`, `procConfirmation`, `orderBatch` added to `SERVICES` |
| `analytics/apps.py`, `config.py`, `pipeline/build.py`, `pipeline/controls.py`, `views.py`, `urls.py` | warm-up flag, scope keys (see §2), period-aware build, Production routes, status endpoint |
| `analytics/production/rules.py` | **all business rules** (see 3.2); `RULE_VERSION = 'prod-4:…'` — a change discards the cache once |
| `production/build.py` | reads SAP and assembles the dataset (one row per process order) incl. delivered batches `bt` |
| `production/metrics.py` | **the only place figures are computed**: windows, KPIs, trend, SKU table, status table, compliance, hero blocks, register rows |
| `production/breakdown.py` | the drill-down levels (year to date → month → order) and the order detail |
| `production/targets.py` | calculated target cost (labelled "calculated") |
| `production/cost_tree.py` | layout/config of SAP's Order Costs tree (account names, which accounts SAP lists) |
| `production/cache.py`, `report.py`, `reconcile.py`, `views.py` | cache, Excel report export, reconciliation tooling, HTTP views |
| `management/commands/check_cost_tree.py` | dataset-wide read-only check (no orphan journal line) |
| `tests_production.py`, `tests_breakdown.py`, `tests_hero.py`, `tests_periods.py`, `tests_loading.py` | 200 tests in total with the existing ones (no network) |
| `analytics/fixture_order_1000032.json`, `fixture_order_1000948.json` | reduced live reads used as acceptance baselines against SAP's own screens |

### 3.2 Business rules (`rules.py`)
- **Finished goods only**: excludes plant `2002` (corn/maize) and material numbers starting `2`.
- **Channel**: B2B / B2C by material (`B2C_MATERIALS`, rest B2B). **Category**: WFP · Government (MoH) · Institutional tenders · Commercial retail · Other, from the product description.
- **Order actual cost** = signed sum of journal lines on G/L `51*`, `544*`, `5405*`, `5409*`, `94*` (USD). One rule used everywhere: KPIs, level tables, the reconciliation.
- **Closed-empty orders** (technically complete with no output) are not counted in planned production.
- **Order flags** ("follow up") for orders in closed periods: `notTeco` (status ≠ TECO) and `notDelivered` (SAP system status DLV missing). Open-period orders are never flagged.

### 3.3 Figures (`metrics.py`)
- Only **closed** periods are reported. The window end is derived; an open month never appears in any figure (an "open month" note/dot explains it).
- An order is counted in the month of its **plan finish date** for planned quantity, and in the month of its **delivery date** (or plan date when there is none) for actual quantity, cost and target.
- KPIs: planned, actual, achievement %, actual cost, producing orders, orders, B2B/B2C split, target and variance.
- **Hero card = the Sales logic** (`hero_blocks`): `hero = { selection, latestMonth, sameRange }`. `selection` = the whole selected closed range; `latestMonth` = the newest month of it (the part of the range inside that month). Each block: `{ from, to, label, text, figures (kpis with order ids), comparison }`. Comparison of the selection = the equivalent earlier period by kind (same period last year for year to date, previous N whole months for whole-month ranges, preceding N days for partial ranges); of the latest month = the month before it (or the same number of days before). A comparison before the data start is `available: false` (UI: "No … in the data"). `sameRange` ⇒ both blocks are identical.
- Range kinds (`period` query param): `ytd, month, week, today, l12, all, ym, custom`.
- Payload also carries: `trend` (buckets with order ids, granularity auto/day/week/month), `sku` (product × month, newest labels, total = the selected range), `status` (orders by status), `window` (selection, previous, `windowEnd`), `openPeriod`, `compliance` (built from the **same** register rows as the "!" marks, so counts always agree), `orders` (register rows incl. flags and `bt` batches), `rules`, `meta`.

### 3.4 Endpoints (all `GET`, guarded by the Production dashboard permission; export needs `can_export`)
```
/api/production/data?period=&from=&to=&scope=&product=&category=&status=&order=
/api/production/order/<id>
/api/production/periods
/api/production/report.xlsx                         (Excel report built from API data)
/api/production/breakdown/ytd                       Level 1
/api/production/breakdown/month/<YYYY-MM>           Level 2
/api/production/breakdown/order/<id>                Level 3 (order detail incl. costDetails)
/api/production/breakdown/order/<id>/cost-details
```
During a load the data endpoint answers "not ready" and the UI shows the loading indicator.

### 3.5 Drill-down data (`breakdown.py`)
- **Actual material quantity = net of the material documents** (261 − 262), receipts 101 − 102, by-products 531 − 532 (signed sum: a cancelled original and its reversal offset). SAP's `WithdrawnQuantity` is **not** used: it ignores movements posted without a reservation (verified on orders 1000010 and 1000122).
- **Calculated target cost** (`targets.py`): planned component qty × (delivered ÷ planned, unless `QuantityIsFixed`) × the component's **actual** unit cost; activities/utilities target = actual ("no target basis"); orders without output/components have no target (empty, never 0). Labelled "calculated" everywhere.
- **Cost details tree** (`build_cost_details`, layout in `cost_tree.py`): level 1 one row per G/L account (names from SAP's screen; unmapped accounts still appear, flagged); level 2 origin (`plant/18-digit material`, `Confirmation <doc> / <line>`, a first blank "Settlement" row); level 3 documents. SAP rules reproduced: goods receipt (55*) is a **credit at the target cost of the order's debits** (so all targets add up to 0), the **settlement** (EBWP) is its own row with no variance, the total variance is the **sum of the accounts' variances** (= minus the settlement on a settled order), plan cost/WIP are "—". Both currencies are carried (`actualCost` USD, `actualCostLocal` RWF). Accounts SAP does not list (52070000, 52570000, 13200000, 24098600, 54200100, unseen ones) go to a separate **"Other postings"** block so that `tree + other = every journal line` (`checks.noOrphans`). Acceptance baselines: orders 1000032 and 1000948 (`docs/handover/PRODUCTION_RECONCILIATION.md`).
  *Currently the tree is built and returned by the API but the order modal does not display it (see §5.4); keep it in the back end.*
- Other material movement types on an order (321, 350, 553, 331 …) are listed in `otherMovements`, never hidden.

### 3.6 Loading & caching
First load per start (or Refresh): Sales, then Production. Each is cached on disk and re-used at start-up. Production can be loaded alone. A failed production load never touches Sales. Changing `RULE_VERSION` or the scope discards the Production cache once.

---

## 4. Front end

### 4.1 New / changed files

| Area | Files |
|---|---|
| Page | `components/production/Production.jsx` (hero + sections), `ProdHeader.jsx` (title card, filters, dots), `ProdTrend.jsx`, `ProdCharts.jsx`, `ProdTables.jsx` (Products by SKU, Orders by status), `ProdRegister.jsx` |
| Drill | `state/prodDrill.js` (levels), `components/DrillDrawer.jsx` (shared with Sales; optional reference-style header), `lib/breakdownView.js` (HTML builders), `lib/treeTable.js` (generic expandable tree) |
| State | `state/prodStore.js` (filters + data), `state/nav.js`, `state/store.js`, `state/drill.js` |
| Helpers | `lib/productionView.js` (hero tiles/headline, presets, month pickers, flags, compliance), `lib/periodsView.js`, `lib/format.js` (`fDateTime`), `lib/copy.js`, `lib/modules.js`, `lib/derive.js`, `lib/views.js`, `hooks/useWidth.js` |
| Shared UI | `components/LoadingIndicator.jsx`, `PeriodsPanel.jsx`, `FilterBar.jsx`, `Pages.jsx`, `MarginAndMix.jsx`, `App.jsx` |
| Styles | `styles/production.css` (new), `styles/components.css` |
| Tests | `tests/production.test.mjs`, `breakdown.test.mjs`, `treetable.test.mjs`, `periods.test.mjs`, `render-real.mjs`, `render-components.mjs` + `.entry.jsx` (server-side render checks), `modules.test.mjs`, `run-all.mjs` |

Route: `#production` (module registry in `lib/modules.js`). The shared drawer, scrim, popovers and header dots are the same engine as Sales.

### 4.2 Title card (`ProdHeader.jsx`)
- Title "Production"; top right: **"Last refresh <date, time>"** (local time, from `load.lastRefresh`); the same stamp is on the **Sales** title card (source-aware, hidden when the bar shrinks on scroll).
- Range buttons, in this order: **Year to Date (always the default, and what "Reset filters" returns to), This month, This week, Today, Last 12 months, All data**.
- **FROM → TO month pickers** between the range buttons and the "Data through" pill (as in Sales): every month of the data, not-closed months marked "(open)"; choosing sets whole months (FROM = 1st, TO = last day); FROM after TO moves TO, TO before FROM moves FROM; the page follows (`pickMonth`, `monthEnd`, `monthOptions`).
- "Data through <date>" pill, then **two dots**: the orange/green **compliance dot** (orange when there are orders to follow up, green when all comply; hover = summary and the accounting impact; opens the list of flagged orders) and the existing open-period/warning dots. Counts equal the "!" marks in the tables.
- Scope toggle (B2B + B2C / B2B / B2C), MT/KG unit, filters (product, category, status, order).

### 4.3 Hero card (colour/design unchanged)
- Eyebrow `Finished goods produced · <scope> · <range>`; big number = the **whole selected range** (B2B/B2C split, comparison pill, date line); clicking it opens the orders behind it.
- Four sub-cards = the **newest month of the range**, titled with it: `Planned production (OCT 2026)`, `Production achievement (OCT 2026)`, `Actual production cost (OCT 2026)`, `Process orders (OCT 2026)`.
  - *Planned production*: planned figure left with the "vs previous month" line; on the **right the Actual quantity at the same size**, with **B2B and B2C quantities stacked below it in smaller digits**.
  - *Production achievement*: % with a bar and its "vs previous month" in points.
  - *Actual production cost*: total with B2B/B2C split and `Target (calculated) … · variance …`; **no** comparison line.
  - *Process orders*: count and "N with output in period"; **no** comparison line.
- If the API is older than the front end (payload without `hero`) a "restart the API" message is shown.

### 4.4 Sections
- **Production by period**: chip reads "SAP" (not "loaded <date>"). Planned vs actual trend with the month-by-month comparison (bar/row click opens the month drill, §4.5).
- **Products by SKU**: header per period shows the period title centred over its **QTY** and **COST** pair, headers right-aligned with their figures; columns are **Total (selected range) first, then months newest → oldest**; CSV/Excel keep chronological order.
- **Orders by status**: loads **collapsed**; click (or Enter/Space) a status to show its B2B/B2C rows. A spacing + divider separates it from Products by SKU like other sections.
- **Process order register**: "!" after the order number of orders to follow up (hover = the order's status, e.g. "Not technically complete: status REL"); clicking a row opens the order modal. The "Production report" card under "Break down a number" was removed.
- Month-by-month comparison, charts, "open month" notice and dots unchanged in design.

### 4.5 Drill-down drawer (Production uses the reference-style header; Sales' header is unchanged)
Header: drill path (clickable steps) above the title, title (16 px) with a small subtitle, rounded close button; figures below. At the top right, next to ×: a **green/orange dot summarising every reconciliation check** (hover/focus card lists each check with ✓/✕ and the equation). Reconciliation sentences are **not** printed in the body any more.

1. **Level 1 — year to date**, 2. **Level 2 — month** (orders in that month with plan/actual/cost/target/variance), then the order.
3. **Month-by-month drill** (opened from a bar/row of the comparison): title `Sep 2026`, subtitle `Orders planned or delivered in this month · 25 orders`; three tiles — `PLANNED · THESE ORDERS` (qty + unit), `ACTUAL · THESE ORDERS` (qty, unit, % of plan), `COST` (amount, cost per MT; orders without cost are left out and noted); table columns **Order** (number + date), **Product**, **Delivered batches** (batch numbers, one per line, first three then "+n more", hover lists quantities; from `bt`), **Status**, **Planned (MT)**, **Actual (MT)**, **Cost** (unit follows the toggle). Each row opens the order; CSV export includes `delivered_batches`.
4. **Order modal** ("Process order <n>"): title + subtitle (description · material · channel), the four figures, the status/dates/quantities/cost/target details list, then **only** the table "Consumption — planned vs actual components" (columns Component, Planned, Actual, Variance, flag — no cost columns). Removed on request: Cost details, Production — planned vs received box, Activities and other costs, By-products received, Actual cost by G/L account, Goods issue documents, goods-receipt Document table. Each remaining section is closed by a separating line (`.osec`).

### 4.6 Behaviour contracts worth keeping
- All figures come from the API; the browser only formats. Nothing re-implements a business rule.
- The drawer renders HTML strings; tree/toggles are delegated events (no re-render on toggle, so scroll/focus stay).
- Keyboard: Enter/Space on any row-button; focus returns to the trigger when the drawer closes.
- Every render check scans for `undefined`, `NaN`, `[object Object]`.

---

## 5. Decisions and known differences (so nobody "fixes" them)
1. Actual cost rule stays the five G/L prefixes (approved). Adding 52* would add settlement noise (up to +11 % in a month).
2. Targets are **calculated** (SAP's plan-price target is not exposed): per-account variances differ from SAP's screen but totals tie on settled orders (1000948: total variance 340.37 = minus the −340.37 settlement; 1000032: 4,403,882 RWF exactly).
3. Overhead origins are `Confirmation <doc> / <line>`: cost centre / activity type (SAP's `10101303/Z1`) are not exposed by any readable view.
4. The journal's accounting-document number is not the material-document number: documents under an origin are matched by material/posting, not joined by key.
5. Rework (finished goods issued to an order, 81 origins on 544*/5405*/5409*) is already inside actual cost; the tree tags it "rework".
6. The Cost details tree is hidden in the order modal by request but fully built by the API; re-enable by adding `sec(costDetailsHtml(r, u))` back in `orderBody` (`lib/breakdownView.js`).
7. Order "actual cost" on the dashboard (10,334.55 on 1000948) is before settlement; SAP's header "Actual Cost 0.00" is after it.

## 6. Reference numbers (live SAP, 25 Nov 2026) — use to check your install
- Year to date / Jan–Oct 2026: **10,506.9 MT** (B2B 10,476.9 / B2C 30.0). Oct 2026: 616.0 MT; Aug–Oct 2026: 3,629.2 MT (+27.0 % vs the previous 3 months).
- Sub-cards (always Oct 2026): planned **637.0 MT**, achievement **96.7 %**, actual cost **$906,309** (B2B $892,131 / B2C $14,178), target (calculated) $901,347, **32** orders with output.
- Sep 2026 month drill: 25 orders; planned 1,213.1 MT, actual 1,167.2 MT (96.2 %), cost $1.58M, $1,352 per MT; batch e.g. `WFP260901` on order 1000790 (44,280 kg).
- 357 orders, 24,337 journal lines, 8,013 material-document lines; 341 orders delivered, **all with batches**, batch quantities equal the delivered quantity on every one.
- Orders to follow up: 12 of 320 checked (8 not TECO, 12 not fully delivered).
- Order 1000948: accounts 6,239.34 / 1,025.21 / −10,334.55 / 3,070.00, total actual 0.00, total target 0.00, total variance 340.37.

## 7. Documentation already in the repo
`PROMPT_PRODUCTION.md` (Production reference, drill-down, flags, hero), `PRODUCTION_RECONCILIATION.md` (live tie-outs, order 1000032/1000948 vs SAP), `SAP_REQUEST_PRODUCTION_DATA.md` (what SAP still needs to expose), `PORT_GUIDE_SALES_AND_PRODUCTION.md` (Sales + Data Management + Administration logic, older but still valid for those parts). `DASHBOARD_CALCULATION_SPEC.md` is the Sales spec.

## 8. Run
```bash
cd frontend && npm install && npm run dev        # API on :5180 (Django runserver --noreload) and Vite on :5174
```
The API runs without auto-reload: **restart it after any back-end change** (in-process state). The first start after this update rebuilds Production (`RULE_VERSION` changed).

## 9. Verification checklist
```bash
python backend/manage.py test analytics          # 200 tests, no network
python backend/manage.py check_cost_tree         # live, GET only: 0 orphan lines, debit subtotal = order cost on every order
cd frontend && npx eslint src tests && node tests/run-all.mjs && npx vite build
# real-payload render: dump the payload with the back end, then
node tests/render-real.mjs <dump.json> && node tests/render-components.mjs <dump.json>
```
Browser checks (cannot be automated): default opens on Year to Date; hero headline vs sub-cards as §4.3; FROM/TO pickers drive every section; Planned production card right-side Actual + stacked B2B/B2C; Products by SKU newest-first with QTY/COST headers aligned; Orders by status collapsed; "!" hover text and the orange/green dot; month drill (tiles, batches column); order modal (Consumption only) and the reconciliation dot hover; "Last refresh" on Production and Sales; data identical to §6.
