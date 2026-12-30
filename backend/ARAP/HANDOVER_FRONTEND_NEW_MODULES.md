# Front-end handover — AR & AP aging, Inventory, Goods in transit

**Date:** 29 Dec 2026
**For:** the developer whose latest version covers **Sales and Production** only.
**Companion:** [`HANDOVER_BACKEND_NEW_MODULES.md`](HANDOVER_BACKEND_NEW_MODULES.md) (baseline, endpoints, rules)

## 0. Apply

```bash
git apply --whitespace=nowarn docs/handover/new_modules_frontend.patch
cd frontend && npm install && npm run dev        # API on :5180, Vite on :5174
```

Stack is unchanged: Vite, React 19, hash routes, external stores with `useSyncExternalStore`.

The patch holds more than the three modules. It also brings a **dark theme** and a **phone layout** that touch Sales and Production screens (§5, §6). Sales and Production figures and logic are unchanged.

## 1. New files

| Area | Files (under `src/`) |
|---|---|
| AR & AP | `components/aging/{Aging.jsx, agingEngine.js, agingTemplate.js}` · `state/agingStore.js` · `lib/agingView.js` · `styles/aging.css` |
| Inventory | `components/inventory/{Inventory.jsx, InventoryValidation.jsx}` · `state/{invStore, invDrill}.js` · `lib/inventoryView.js` · `styles/inventory.css` |
| Goods in transit | `components/transit/Transit.jsx` · `state/{gitStore, gitDrill}.js` · `lib/transitView.js` · `styles/transit.css` |
| Theme and phone | `state/theme.js` · `hooks/usePhone.js` · `components/{FilterSheet, Collapsible, BackToTop}.jsx` · `lib/motion.js` |
| Tests | `tests/{aging, inventory, transit, demo}.test.mjs` · `tests/render-aging-browser.mjs` |
| Offline demo (optional) | `lib/demo/*` · `tools/build_demo.mjs` · `tools/demo/*` · `tools/seedPack.mjs` · `vite.demo.config.js` |

## 2. Wiring

| File | Change |
|---|---|
| `lib/modules.js` | three modules go from `soon` to `live`, with no period filters |
| `state/store.js` | adds `ar-ap-aging`, `inventory`, `goods-in-transit` to `PAGES` |
| `App.jsx` | renders the pages by permission, hides the Sales filter bar on them, mounts `DrillDrawer` and `BackToTop`, calls `startMotion()` |
| `main.jsx` | imports `state/theme.js` |
| `index.html` | sets the theme before first paint |
| `lib/icons.js` | new icons |

| Route | Permission key |
|---|---|
| `#ar-ap-aging` | `ar_ap_aging` |
| `#inventory` | `inventory` |
| `#goods-in-transit` | `goods_in_transit` |

## 3. The three pages

### 3.1 AR & AP aging — built differently from the rest

This page is a port of a reference HTML dashboard. Read this before changing it.

- It renders inside a **shadow root**, so its class names (`.tile`, `.chart`, `.hero`) do not clash with the app's.
- `agingEngine.js` draws the DOM from the markup in `agingTemplate.js`. React only mounts it and passes data with `engine.load(data)`.
- Styles come from `styles/aging.css`, imported with `?inline`. **App CSS does not reach this page**; add rules there with the `.agr` prefix.
- It uses **its own drawer**, not the app's `DrillDrawer`.
- The theme is mirrored onto a wrapper inside the shadow root; charts are recoloured on change.
- Controls: key date (today, month-ends, any date), USD / RWF, filters, Refresh from SAP, Export Excel (permission-gated).
- `agingStore.js` drops late answers from older requests.

`PROMPT_AGING.md` describes the template, engine and stylesheet as generated from the reference file. I found no generator script in `frontend/tools`, so treat them as hand-maintained. One rule was added by hand on 28 Dec: the **AR overdue exposure** and **AP overdue exposure** card titles under Working Capital Indicators are bold (`.agr .kpi[data-k="arx"]`, `[data-k="apx"]`).

### 3.2 Inventory

1. Inventory overview (hero and category tiles)
2. Value distribution (chart and comparison)
3. Quantity and value by category and material
4. Goods in transit
5. Stock value by GL account

- Header: USD / RWF, Previous / Latest, Year, Month and Day pickers, "Stock as at".
- Drill: category → material → stock lines → batch.
- When the server answers `refreshing: true`, the page reloads itself after 10 s.
- CSV export for materials and GL accounts (permission-gated).

**Changed 28 Dec:** the ledger-difference note and the source note were moved off this page to **Data Management › Validation**, under an "Inventory" heading (`InventoryValidation.jsx`). They show only to users who also have `inventory`, and always cover the whole stock. On the Inventory page, a short hint remains when the GL table is filtered.

### 3.3 Goods in transit

1. Overview
2. Ageing
3. Movements into transit over time
4. Purchases, sales and transfers in transit
5. Supplier deliveries on the way
6. Goods on order (open purchase orders)
7. Routes and checks

- Filters: direction, date range, status, ageing, plant, search, USD / RWF. They run in the browser.
- "Checks against SAP" shows the tie-out to the stock view.
- CSV export, not for VIEWER.

## 4. Drill-downs

Inventory and Goods in transit use the existing `DrillDrawer` through `invDrill.js` and `gitDrill.js`. AR & AP does not.

## 5. Dark theme

- `state/theme.js` stores `light`, `dark` or `system` in `localStorage` (`aif-theme`) and sets `data-theme` on `<html>`. The switch is in the sidebar footer.
- Colours are tokens in `styles/index.css`; the dark palette is `:root[data-theme="dark"]`.
- Hard-coded light colours in the existing stylesheets were converted to tokens.
- **Rule for new CSS: use a token, never a literal light colour.**

## 6. Phone layout (`max-width: 760px`)

- Filters open in a bottom sheet (`FilterSheet`, `usePhone`).
- Long tables are clipped with "Show all / Show less" (`Cx` in `Collapsible.jsx`).
- No nested vertical scrolling; wide tables scroll sideways.
- One control size scale at the end of `components.css`.
- `lib/motion.js`: scroll reveal and count-up, off for "reduce motion".
- Back-to-top button.

Existing components touched for this: `FilterBar`, `Sidebar`, `Breakdown`, `MarginAndMix`, `SalesByPeriod`, `Pages`, `PeriodsPanel`, the `Prod*` components, `lib/views.js`, `state/drillViews.js` and the admin, components, index and production stylesheets. If you have changed any of these, merge them by hand.

## 7. Offline demo pack (optional)

`npm run build:demo` builds a single-file Production demo with synthetic or snapshot data. It adds three `@fontsource` dev dependencies and does not change the normal build.

## 8. Check your installation

```bash
cd frontend && npx eslint src tests && node tests/run-all.mjs && npx vite build
```

All three passed on a clean copy of your baseline with both patches applied.

In a browser, confirm:

- [ ] A user with each new permission sees the menu entry; a user without it does not.
- [ ] A VIEWER has no export buttons.
- [ ] AR & AP: every tab, one full drill chain, a past key date, a currency switch.
- [ ] Inventory: a past date, the batch drill, the notes under Data Management › Validation.
- [ ] Goods in transit: direction filter, month click on the chart, drill to documents.
- [ ] Light and dark theme on every page.
- [ ] A real phone.

The 28 Dec changes (bold titles, moved notes) pass lint, tests and build but have **not** been checked in a running browser.
