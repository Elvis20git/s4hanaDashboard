# AIF Analytics — Production dashboard · offline presentation

**{{BADGE}}** · mode `{{MODE}}` · data {{FROM}} → {{ASOF}} · {{ORDERS}} process orders · `index.html` {{SIZE_MB}} MB · seed `{{SHA}}`

An interactive copy of the real Production dashboard that runs on any laptop with **no SAP access, no backend, no login and no internet**.
It is the real React application built in a demo mode; only the data layer is replaced, so layout, formatting and rules are the real ones.

## 1. How to open it
1. Copy the whole `prod_presentation/` folder (or just `index.html`) to the laptop.
2. **Double-click `index.html`** in **Chrome or Edge** (current versions). Nothing is installed and nothing is downloaded; the page makes no network request.
3. If the page opens on a sign-in screen or stays blank, you are not using Chrome/Edge — the page needs a current Chromium browser.

## 2. How to present it (suggested click path, about 5 minutes)
1. **Header** — the *{{BADGE}}* badge, the period buttons (Year to date is the default), the FROM → TO month pickers, B2B / B2C, MT / KG. Change one and watch every number recalculate.
2. **Hero card** — the headline is the whole selected range; the four sub-cards are the newest month of it, each with its comparison. Mention the open current month (November) that is deliberately left out.
3. **Production by period** — the month-by-month comparison; click a bar or a row to open the month drill (tiles, order table, delivered batches).
4. **Products by SKU** (collapsed: open B2B / B2C) and **Orders by status** (collapsed).
5. **Orange dot / "!" marks** — orders to follow up (not technically complete, not fully delivered); hover for the status and the accounting impact.
6. **Break down a number** — click the big number or a sub-card ›: year to date → month → one order. Show the green dot at the top of a drawer (hover: every reconciliation check) and the breadcrumb path back.
7. **Order modal** — plan vs actual consumption for one order; open a rework order (see §4) to show it flagged.

## 3. What is demo data and what is real
- **Everything you see is generated** ({{MODE}}). In `synthetic` mode no real customer, cost, product or order figure exists in the file; product names are generic.
- The generated records are **SAP-shaped** (order headers, items, statuses, confirmations, material documents, journal lines, delivered batches) and are processed by the **same production code as the live dashboard** (`backend/analytics/production`). Totals tie exactly: headline = Level 1 = Level 2 = Level 3, and each order's cost equals its Cost details debit subtotal.
- Edge cases are present on purpose: an **open current month**, orders in closed months that were never technically completed or fully delivered (orange dot), closed-empty orders, partial deliveries, returns and a cancelled + re-posted goods issue, finished goods issued for rework, one account SAP's report does not name.
- If this file says **CONFIDENTIAL — real data snapshot**, it contains frozen real SAP data: internal use only, never share it.

## 4. What is in the folder
```
prod_presentation/
├── index.html      the whole dashboard in ONE file (code, styles, fonts, icons and the seed are inlined)
├── seed/
│   ├── raw/        SAP-shaped input records the seed was built from (orders, items, statuses, confirmations, components, material documents, journal, batches, products)
│   ├── payloads/   the exact API responses the dashboard reads (data_<scope>.json, trend, ytd, months, orders, periods, status, me)
│   └── manifest.json
└── README.md
```
`seed/` is a reference copy for audits and regeneration; the page does not load it (browsers block reading local files, so the same data is embedded in `index.html`).

## 5. How to regenerate
From the repository root (needs the project's Python and Node):
```bash
# 1. the seed (synthetic: deterministic for a given --seed, no network)
python backend/manage.py export_presentation_seed --mode synthetic --out prod_presentation/seed [--seed 20261125]
# or a frozen copy of the real API data (GET only through sap.py, CONFIDENTIAL)
python backend/manage.py export_presentation_seed --mode snapshot --out prod_presentation/seed

# 2. the single-file dashboard + this README
cd frontend && npm run build:demo
```

## 6. Known limits
- **Pre-computed, not live.** A browser has no server, so the real engine ran once at build time for every request the demo can make: the six period buttons, **every FROM → TO month pair**, the Year / Month selects, the three channel toggles (B2B + B2C / B2B / B2C) and the four chart granularities ({{WINDOWS}} windows). MT / KG is instant. Any other date range is not in the demo.
- **Hidden controls:** the Product, Category, Status and Process-order filters and the free From / To date inputs (their combinations cannot be pre-computed), the Excel report download (built by the server) and refresh ("Demo data — refresh disabled").
- **Other modules** (Sales, Data Management, Administration) are not part of the demo.
- **CSV exports** still work (generated in the page). The Cost details tree is not shown in the order modal, as in the live dashboard today.
- Needs a current Chrome or Edge (uses the built-in `DecompressionStream`).
- The data is a snapshot of "25 Nov 2026": dates and the open month do not move with the real calendar.
