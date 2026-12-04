/* Production drill-down: the same drawer as Sales (state/drill.js commitDrill), filled with order lists, a product list and the order
   detail. Every list carries a reconciliation line: the figure that was clicked must equal the sum of the lines below it. */
import { api, flashError } from './store.js';
import { commitDrill } from './drill.js';
import { getProd } from './prodStore.js';
import { byIds, flagMarkHtml, fDate, fMoney, fMoneyFull, fPct, fPer, fQty, fQtyU, achTone, STATUS_CHIP, toCsv, esc } from '../lib/productionView.js';
import { ytdStats, ytdBody, ytdCsv, monthStats, monthBody, monthCsv, orderStats, orderBody, orderCsv, periodOrdersHtml, SCOPE_NAME } from '../lib/breakdownView.js';
import { treeHandlers } from '../lib/treeTable.js';

/* The breadcrumb trail: every level sets its full path, a click on step i re-opens that level (same behaviour as Sales' drillViews). */
let trail = [];
const onCrumb = i => { const t = trail[i]; if (!t) return; trail = trail.slice(0, i); t.go(); };
const commit = view => { const checks = pending; pending = []; commitDrill({ resetFilter: true, refHeader: true, onCrumb, crumb: trail.map(t => ({ label: t.label })), checks, ...view }, true); };
const loading = (title, eyebrow) => commit({ title, eyebrow, grain: '', stats: [], card: null, count: '', on: [], exportRows: [], exportName: 'export', body: '<div class="qnote" role="status">Loading…</div>' });
const unit = () => getProd().unit;
const rows = () => (getProd().data && getProd().data.orders) || [];
const chip = (tone, t) => `<span class="statepill ${tone}">${esc(t)}</span>`;

/* The reconciliation checks of the view being built: they are not drawn in the body but handed to the drawer, which shows them in the green / orange dot
   at the top of the modal (green = everything reconciles, orange = something does not; the detail is on hover). */
let pending = [];
function recon(expect, actual, parts, fmt) {
  if (!expect) return '';
  const ok = expect.kind === 'count' ? expect.v === actual : Math.abs(expect.v - actual) < 0.5;
  const shown = parts.slice(0, 6).map(fmt).join(' + ') + (parts.length > 6 ? ` + … ${parts.length - 6} more` : '');
  pending.push({ ok, html: `<b>${ok ? 'Reconciles' : 'Does not reconcile'}</b> – ${esc(expect.label)} (${fmt(expect.v)}) `
    + `${ok ? 'equals' : 'differs from'} the sum of the ${parts.length} line${parts.length === 1 ? '' : 's'} below.<div class="eq">${fmt(actual)} = ${shown}</div>` });
  return '';
}

function orderTable(list) {
  const u = unit();
  const body = [...list].sort((a, b) => b.qd.localeCompare(a.qd)).map(o => `<tr data-o="${o.o}" data-act="order" role="button" tabindex="0"><td><b>${o.o}</b>${flagMarkHtml(o)}<div class="sub">${fDate(o.aq > 0 ? o.qd : o.bf)}${o.reported === false ? ' · open period' : ''}</div></td>`
    + `<td>${esc(o.d)}</td><td>${chip(STATUS_CHIP[o.st] || 'none', o.st)}${o.closedEmpty ? ' <span class="sub">no output</span>' : ''}</td><td>${fQty(o.pq, u)}</td><td><b>${fQty(o.aq, u)}</b></td><td>${o.ac ? fMoney(o.ac) : '–'}</td></tr>`).join('');
  return `<table class="tbl"><thead><tr><th>Order</th><th>Product</th><th>Status</th><th>Planned ${u}</th><th>Actual ${u}</th><th>Cost</th></tr></thead><tbody>${body}</tbody></table>`;
}

/** A list of process orders. `kind` picks which sum the reconciliation line checks: plan | act | value | count. */
export function openOrders({ title, sub, ids, kind, expect, eyebrow = 'Process orders', variant, noun }) {
  const list = byIds(rows(), ids), u = unit();
  if (variant === 'period') return openPeriodOrders({ title, ids, noun, list, u });
  const plan = list.filter(o => o.inPlan).reduce((s, o) => s + o.pq, 0), act = list.reduce((s, o) => s + o.aq, 0);
  const costed = list.filter(o => o.ac), val = costed.reduce((s, o) => s + o.ac, 0);
  let rc = '';
  if (expect) {
    if (kind === 'plan') rc = recon(expect, list.reduce((s, o) => s + o.pq, 0), list.map(o => o.pq), x => fQtyU(x, u));
    else if (kind === 'act') rc = recon(expect, act, list.map(o => o.aq), x => fQtyU(x, u));
    else if (kind === 'value') rc = recon(expect, val, costed.map(o => o.ac), fMoneyFull);
    else rc = recon(expect, list.length, list.map(() => 1), x => String(x));
  }
  trail = [{ label: title, go: () => openOrders({ title, sub, ids, kind, expect, eyebrow }) }];
  commit({
    title, eyebrow, grain: esc(sub || ''),
    stats: [['Planned', fQtyU(plan, u)], ['Actual', fQtyU(act, u)], ['Actual cost', costed.length ? fMoney(val) : '–']],
    card: null, count: `${list.length} order${list.length === 1 ? '' : 's'}`,
    body: rc + (list.some(o => !o.ac && o.aq > 0) ? `<div class="qnote">${list.filter(o => !o.ac && o.aq > 0).length} producing order(s) have no actual cost posted in SAP and are not in the cost figure.</div>` : '') + orderTable(list),
    on: [{ sel: 'tr[data-o]', fn: el => openOrder(el.dataset.o, true) }],
    exportRows: list.map(o => ({ order: o.o, material: o.m, product: o.d, delivered_batches: (o.bt || []).map(x => x[0]).join(' '), channel: o.ch, status: o.st, plan_finish: o.bf, delivered: o.aq > 0 ? o.qd : '', planned_kg: o.pq, actual_kg: o.aq, actual_cost_usd: o.ac })),
    exportName: title,
  });
}

/** Products table (achievement tile, cost tile). */
export function openProducts({ title, sub, focus }) {
  const d = getProd().data, u = unit();
  const list = [...d.products].sort((a, b) => (focus === 'ach' ? (a.achievement ?? 0) - (b.achievement ?? 0) : (b.value || 0) - (a.value || 0)));
  const k = d.hero.selection.figures;
  const body = `<table class="tbl"><thead><tr><th>Product</th><th>Planned ${u}</th><th>Actual ${u}</th><th>Ach.</th><th>Cost</th><th>Per ${u}</th></tr></thead><tbody>${list.map(r =>
    `<tr data-m="${r.m}" data-act="product" role="button" tabindex="0"><td>${esc(r.d)}<div class="sub">${r.ch} · ${esc(r.c)}</div></td><td>${fQty(r.plan, u)}</td><td><b>${fQty(r.act, u)}</b></td><td>${chip(achTone(r.achievement), fPct(r.achievement, 0))}</td>`
    + `<td>${r.value ? fMoney(r.value) : '–'}</td><td>${fPer(r.value, r.costedQty, u)}</td></tr>`).join('')}</tbody></table>`;
  trail = [{ label: title, go: () => openProducts({ title, sub, focus }) }];
  commit({
    title, eyebrow: 'Products', grain: esc(sub || ''), stats: [['Achievement', fPct(k.achievement)], ['Actual cost', fMoney(k.value)], ['Products', String(list.length)]],
    card: null, count: `${list.length} products`,
    body: recon({ kind: 'value', v: k.value, label: 'Actual production cost' }, list.reduce((s, r) => s + (r.value || 0), 0), list.filter(r => r.value).map(r => r.value), fMoneyFull) + body,
    on: [{ sel: 'tr[data-m]', fn: el => openProduct(el.dataset.m) }],
    exportRows: list.map(r => ({ material: r.m, product: r.d, channel: r.ch, planned_kg: r.plan, actual_kg: r.act, achievement_pct: r.achievement, actual_cost_usd: r.value })),
    exportName: title,
  });
}

export function openProduct(m) {
  const d = getProd().data, p = d.products.find(x => x.m === m), name = p ? p.d : m;
  const ids = rows().filter(o => o.m === m && ((o.bf >= d.window.rep.from && o.bf <= d.window.rep.to) || (o.aq > 0 && o.qd >= d.window.rep.from && o.qd <= d.window.rep.to))).map(o => o.o);
  openOrders({ title: name, sub: `${p ? p.ch + ' · ' + p.c + ' · ' : ''}orders planned or delivered in the reported period`, ids, eyebrow: 'Product' });
}

/* ---- the three breakdown levels: year to date -> month -> process order (backend: production/breakdown.py) ---- */
const qs = (extra = {}) => {
  const s = getProd(), p = new URLSearchParams(extra);
  for (const k of ['product', 'category', 'status', 'order']) if (s[k] && s[k] !== 'all') p.set(k, s[k]);
  return p.toString();
};
const sum = (a, f) => a.reduce((t, x) => t + (f(x) || 0), 0);

/** Level 1 – one report, year to date, one row per month. */
export async function openYtd(scope = 'fg', year) {
  const s = getProd(), u = unit(), yr = year || ((s.data && s.data.window.rep && s.data.window.rep.to) || '').slice(0, 4) || undefined;
  const name = `Production report · ${SCOPE_NAME[scope] || scope}`;
  trail = [{ label: name, go: () => openYtd(scope, yr) }];
  loading(name, 'Production report · year to date');
  let y;
  try { y = await api('/api/production/breakdown/ytd?' + qs({ scope, ...(yr ? { year: yr } : {}) })); } catch (e) { flashError(`Could not open the production report. ${e.message}`); return; }
  trail = [{ label: name, go: () => openYtd(scope, y.year) }];
  const t = y.total, m = y.months;
  const rc = t ? recon({ kind: 'act', v: t.act, label: 'Year-to-date actual production' }, sum(m, r => r.act), m.map(r => r.act), x => fQtyU(x, u))
    + recon({ kind: 'plan', v: t.plan, label: 'Year-to-date planned production' }, sum(m, r => r.plan), m.map(r => r.plan), x => fQtyU(x, u))
    + recon({ kind: 'value', v: t.value, label: 'Year-to-date actual cost' }, sum(m, r => r.value), m.map(r => r.value), fMoneyFull) : '';
  commit({
    title: name, eyebrow: `Year to date ${y.year}`, grain: 'ðŸ" Level 1 of 3 – pick a month to see its process orders. Closed months only; an open month is flagged and not in the totals.',
    stats: t ? ytdStats(y, u) : [], card: null, count: t ? `${m.length} closed month${m.length === 1 ? '' : 's'}${y.openMonths.length ? ` · ${y.openMonths.length} open` : ''}` : '',
    body: rc + ytdBody(y, u), on: [{ sel: 'tr[data-act="month"]', fn: el => openMonth(el.dataset.ym, scope, y.year) }],
    exportRows: t ? ytdCsv(y, u) : [], exportName: `production_ytd_${y.year}_${scope}`,
  });
}

/** Level 2 – the process orders of one month. */
export async function openMonth(ym, scope = 'fg', year) {
  const u = unit();
  const ytdEntry = trail[0] || { label: `Production report · ${SCOPE_NAME[scope] || scope}`, go: () => openYtd(scope, year) };
  trail = [ytdEntry, { label: ym, go: () => openMonth(ym, scope, year) }];
  loading(ym, 'Month · process orders');
  let m;
  try { m = await api(`/api/production/breakdown/month/${encodeURIComponent(ym)}?` + qs({ scope })); } catch (e) { flashError(`Could not open ${ym}. ${e.message}`); return; }
  trail = [ytdEntry, { label: m.label, go: () => openMonth(ym, scope, year) }];
  const mr = m.month, rows = m.rows;
  const rc = m.open ? '' : recon({ kind: 'act', v: mr.act, label: `${m.label} actual production in the year-to-date report` }, sum(rows, r => r.act), rows.map(r => r.act), x => fQtyU(x, u))
    + recon({ kind: 'value', v: mr.value, label: `${m.label} actual cost in the year-to-date report` }, sum(rows, r => r.value), rows.filter(r => r.value).map(r => r.value), fMoneyFull);
  commit({
    title: m.label, eyebrow: 'Month · process orders', grain: 'ðŸ" Level 2 of 3 – pick an order for its plan vs actual. Planned by basic finish date, actual by delivery date.',
    stats: monthStats(m, u), card: null, count: `${rows.length} order${rows.length === 1 ? '' : 's'}`, body: rc + monthBody(m, u),
    on: [{ sel: 'tr[data-act="order"]', fn: el => openOrder(el.dataset.o, true) }], exportRows: monthCsv(m, u), exportName: `production_${ym}_orders`,
  });
}

/** Level 3 – one order: plan vs actual output, consumption, activities, G/L table and the Cost details tree. `keep` = continue the current trail. */
export async function openOrder(id, keep = false) {
  const u = unit();
  if (!keep) trail = [];
  const path = trail.slice();
  trail = [...path, { label: `Order ${id}`, go: () => openOrder(id, true) }];
  loading(`Process order ${id}`, 'Process order');
  let r;
  try { r = await api('/api/production/breakdown/order/' + encodeURIComponent(id)); } catch (e) { flashError(`Could not open order ${id}. ${e.message}`); trail = path; return; }
  const o = r.order, cd = r.costDetails, t = r.totals;
  const rc = recon({ kind: 'value', v: o.ac || 0, label: 'Order actual cost (reported figure)' }, t.cost, [t.materials, t.activities], fMoneyFull)
    + (cd ? recon({ kind: 'value', v: o.ac || 0, label: 'Cost details debit subtotal' }, cd.debitSubtotal, cd.accounts.filter(a => !a.credit).map(a => a.subtotal.actualCost), fMoneyFull) : '');
  if (cd) {                                                                                                // no orphan line: the tree plus the other postings is every journal line
    const ok = r.checks.noOrphans !== false, n = cd.other.accounts.length;
    pending.push({ ok, html: `<b>${ok ? 'Reconciles' : 'Does not reconcile'}</b> – the Cost details tree plus ${n} other-posting account${n === 1 ? '' : 's'} ${ok ? 'is' : 'is not'} every journal line of the order.`
      + `<div class="eq">${fMoneyFull(cd.grandTotal)} + ${fMoneyFull(cd.variancePostings)} = ${fMoneyFull(cd.orderBalance)}</div>` });
  }
  commit({
    title: `Process order ${o.o}`, eyebrow: 'Process order · plan vs actual', grain: esc(`${o.d} · ${o.m} · ${o.ch}`),
    stats: orderStats(r, u), card: null, count: '', body: rc + orderBody(r, u),
    on: [...treeHandlers()], exportRows: orderCsv(r), exportName: `order_${o.o}_breakdown`,
  });
}

/** CSV of the product × month table (the Excel report's layout lives in /api/production/report.xlsx). */
export function skuCsv(sku, unitName) {
  const head = ['SKU', 'Product', 'Channel', `Total quantity (${unitName})`, 'Total cost (USD)', ...sku.labels.flatMap(l => [`${l} quantity (${unitName})`, `${l} cost (USD)`])];
  const q = kg => (unitName === 'MT' ? kg / 1000 : kg).toFixed(3);
  const line = (a, b, c, x) => [a, b, c, q(x.tot.q), x.tot.v.toFixed(2), ...x.months.flatMap(m => [q(m.q), m.v.toFixed(2)])];
  return toCsv(head, [...sku.rows.map(r => line(r.m, r.d, r.ch, r)), line('', 'Total finished goods', '', sku.total)]);
}

/** The orders behind the orange dot: not technically complete / not fully delivered in a reported period (the same rows that carry the "!"). */
export function openFlagged() {
  const d = getProd().data, c = d && d.compliance;
  if (!c || !c.flagged) return;
  openOrders({ title: 'Orders to follow up', sub: 'Orders in the reported periods that are not technically complete or not fully delivered', ids: c.ids, kind: 'count',
    expect: { kind: 'count', v: c.flagged, label: 'Flagged orders' }, eyebrow: 'Follow-up' });
}

/** The drill of the month-by-month comparison (a bar or a row): the reference design – title "Sep 2026", subtitle "Orders planned or delivered in this month
    · 25 orders", three tiles and the order table. Every row opens the order; the reconciliation line closes the list. */
function openPeriodOrders({ title, ids, noun, list, u }) {
  const p = periodOrdersHtml(list, u, noun);
  const costed = list.filter(o => o.ac);
  trail = [{ label: title, go: () => openOrders({ title, ids, variant: 'period', noun }) }];
  const rc = recon({ kind: 'act', v: p.act, label: `Actual in ${title}` }, list.reduce((s, o) => s + o.aq, 0), list.map(o => o.aq), x => fQtyU(x, u))
    + recon({ kind: 'value', v: p.value, label: `Cost in ${title}` }, costed.reduce((s, o) => s + o.ac, 0), costed.map(o => o.ac), fMoneyFull);
  commit({
    title, eyebrow: 'Month', grain: p.sub, stats: [], card: null, count: '', body: p.body + rc,
    on: [{ sel: 'tr[data-o]', fn: el => openOrder(el.dataset.o, true) }],
    exportRows: list.map(o => ({ order: o.o, material: o.m, product: o.d, channel: o.ch, status: o.st, plan_finish: o.bf, delivered: o.aq > 0 ? o.qd : '', planned_kg: o.pq, actual_kg: o.aq, actual_cost_usd: o.ac })),
    exportName: title,
  });
}
