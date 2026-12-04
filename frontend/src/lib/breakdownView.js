/* Production "Break down a number" – presentation only. Pure functions that turn the backend payloads
   (/api/production/breakdown/ytd | month/<ym> | order/<id>) into the drawer's stat cells, body HTML and CSV rows.
   No business rule lives here and nothing touches the DOM, so every level can be rendered and checked in node. */
import { esc } from './format.js';
import { STATUS_CHIP, achTone, fDate, flagMarkHtml, flagTip, fMoney, fMoneyFull, fPct, fPer, fQty, fQtyU } from './productionView.js';
import { helpIconDynamic } from './views.js';
import { treeTableHtml, expandAll } from './treeTable.js';

const dash = '–';
const chip = (tone, t) => `<span class="statepill ${tone}">${esc(t)}</span>`;
const signed = (v, fmt) => (v == null ? dash : (v > 0 ? '+' : '') + fmt(v));
const num = (v, u, d) => (v == null || v === 0 ? dash : fQty(v, u, d));
const money = v => (v == null || v === 0 ? dash : fMoney(v));
const pctChip = v => (v == null ? dash : chip(achTone(v), fPct(v, 1)));
const NA_TIP = 'Not available from SAP yet';
export const SCOPE_NAME = { fg: 'All finished goods', B2B: 'B2B', B2C: 'B2C' };
export const COUNTED_BY = { plan: 'Plan finish', delivery: 'Delivery', both: 'Plan finish + delivery' };
export const VARIANCE_HELP = ['Variance sign', 'Variance = actual − target. A positive figure means actual is above target (unfavourable); a negative figure means actual is below target (favourable). This is SAP\'s sign convention.'];
export const CALC_HELP = ['Calculated target', 'SAP does not expose target values to this user, so the target is calculated: planned component quantity (scaled to the delivered output, unless SAP marks the component lot-size fixed) × the component\'s actual unit cost. Activities and utilities have no planned quantity in SAP, so their target equals the actual. Material variances are therefore usage variances at actual price. Not an SAP figure.'];
const varHelp = () => helpIconDynamic(VARIANCE_HELP[0], VARIANCE_HELP[1], { label: 'ⓘ' });
const calcHelp = () => helpIconDynamic(CALC_HELP[0], CALC_HELP[1], { label: 'ⓘ' });

const isCalc = t => !!(t && t.source === 'calculated');
/** The note above a table that has target / variance columns. */
export function targetNote(t) {
  if (isCalc(t)) return `<div class="qnote">Target cost is <b>calculated</b>, not an SAP figure ${calcHelp()} Variance = actual − target, positive means above target ${varHelp()}</div>`;
  return '<div class="qnote">Target cost is not available from SAP yet, so Target and Variance stay empty until the plan-cost view is delivered. Nothing is estimated.</div>';
}
const tgtCell = (v, t) => (v == null ? `<span title="${NA_TIP}">${dash}</span>` : money(v) + (isCalc(t) ? '<sup class="calc" title="calculated">c</sup>' : ''));
const varCell0 = v => (v == null ? `<span title="${NA_TIP}">${dash}</span>` : `<span class="${v > 0 ? 'neg' : v < 0 ? 'pos' : ''}">${signed(v, fMoney)}</span>`);

/* ---------------------------------------------------------------------------------------------- Level 1 */
export function ytdStats(y, u) {
  const t = y.total;
  return [['Planned', fQtyU(t.plan, u)], ['Actual', fQtyU(t.act, u)], ['Achievement', fPct(t.achievement)], ['Actual cost', t.value ? fMoney(t.value) : dash]];
}
function ytdRow(r, u, cls, tag, tc) {
  return `<tr class="${cls}"${tag}><td>${esc(r.label || 'Year to date')}${r.open ? ` ${chip('provisional', 'Open period – not in totals')}` : ''}</td>`
    + `<td class="num">${r.orders}</td><td class="num">${num(r.plan, u)}</td><td class="num"><b>${num(r.act, u)}</b></td><td class="num">${pctChip(r.achievement)}</td>`
    + `<td class="num">${money(r.value)}${r.noCost ? `<sup title="${r.noCost} delivered order(s) without cost in SAP" style="color:var(--color-gold)">${r.noCost}</sup>` : ''}</td>`
    + `<td class="num">${fPer(r.value, r.costedQty, u)}</td><td class="num">${tgtCell(r.target, tc)}</td><td class="num">${varCell0(r.variance)}</td></tr>`;
}
export function ytdBody(y, u) {
  const t = y.total;
  if (!t) return '<div class="qnote">No closed period in this year yet.</div>';
  const c = y.checks.orders, extra = c.sumOfMonths - c.distinct, tc = y.targetCost;
  const head = `<thead><tr><th>Month</th><th>Orders</th><th>Planned ${u}</th><th>Actual ${u}</th><th>Ach.</th><th>Actual cost</th><th>Cost per ${u}</th><th title="${isCalc(tc) ? 'Calculated' : NA_TIP}">Target cost</th><th>Variance</th></tr></thead>`;
  const tag = m => ` data-act="month" data-ym="${esc(m.ym)}" tabindex="0" role="button"`;
  const body = ytdRow({ ...t, label: `Year to date ${y.year}` }, u, 'tot', ' data-keep="1"', tc)
    + y.months.map(m => ytdRow(m, u, '', tag(m), tc)).join('') + (y.openMonths || []).map(m => ytdRow(m, u, 'open', tag(m), tc)).join('');
  return `<div class="qnote">${esc(y.dateRule)} Closed months only: the year-to-date total is the sum of the month rows below.</div>`
    + (extra > 0 ? `<div class="qnote">${extra} order${extra === 1 ? ' is' : 's are'} planned in one month and delivered in another, so ${extra === 1 ? 'it appears' : 'they appear'} in both months. The total counts each order once.</div>` : '')
    + targetNote(tc) + `<div class="scroll-soft"><table class="tbl prod-bd" aria-label="Production by month">${head}<tbody>${body}</tbody></table></div>`;
}
export const ytdCsv = (y, u) => [...y.months, ...(y.openMonths || [])].map(m => ({
  month: m.ym, open_period: m.open ? 'yes' : '', orders: m.orders, [`planned_${u}`]: m.plan, [`actual_${u}`]: m.act, achievement_pct: m.achievement,
  actual_cost_usd: m.value, target_cost_usd: m.target, target_basis: m.target == null ? '' : (isCalc(y.targetCost) ? 'calculated' : 'SAP'), variance_usd: m.variance,
}));

/* ---------------------------------------------------------------------------------------------- Level 2 */
export function monthStats(m, u) {
  const t = m.totals;
  return [['Planned', fQtyU(t.plan, u)], ['Actual', fQtyU(t.act, u)], ['Achievement', fPct(t.achievement)], ['Actual cost', t.value ? fMoney(t.value) : dash]];
}
function orderRow(r, u, tc) {
  return `<tr data-act="order" data-o="${esc(r.o)}" tabindex="0" role="button"><td><b>${esc(r.o)}</b>${flagMarkHtml(r)}<div class="sub">${fDate(r.deliveryDate || r.planDate)}</div></td>`
    + `<td>${esc(r.m)}</td><td>${esc(r.d)}</td><td>${esc(r.ch)}</td><td>${esc(r.c)}</td>`
    + `<td>${chip(STATUS_CHIP[r.st] || 'none', r.st)}${r.closedEmpty ? ' <span class="sub">no output</span>' : ''}</td><td>${esc(COUNTED_BY[r.countedBy] || r.countedBy)}</td>`
    + `<td class="num">${num(r.plan, u)}</td><td class="num"><b>${num(r.act, u)}</b></td><td class="num">${pctChip(r.achievement)}</td>`
    + `<td class="num">${r.noCost ? '<span title="No actual cost is posted on this order in SAP" style="color:var(--color-gold)">no cost</span>' : money(r.value)}</td>`
    + `<td class="num">${tgtCell(r.target, tc)}</td><td class="num">${varCell0(r.variance)}</td></tr>`;
}
export function monthBody(m, u) {
  const t = m.totals, tc = m.targetCost;
  const head = `<thead><tr><th>Order</th><th>Material</th><th>Description</th><th>Channel</th><th>Category</th><th>Status</th><th>Counted by</th><th>Planned ${u}</th><th>Actual ${u}</th><th>Ach.</th><th>Actual cost</th><th title="${isCalc(tc) ? 'Calculated' : NA_TIP}">Target cost</th><th>Variance</th></tr></thead>`;
  const tot = `<tr class="tot" data-keep="1"><td><b>Total</b></td><td colspan="6">${t.orders} order${t.orders === 1 ? '' : 's'}</td><td class="num">${num(t.plan, u)}</td><td class="num"><b>${num(t.act, u)}</b></td>`
    + `<td class="num">${pctChip(t.achievement)}</td><td class="num">${money(t.value)}</td><td class="num">${tgtCell(t.target, tc)}</td><td class="num">${varCell0(t.variance)}</td></tr>`;
  return (m.open ? `<div class="qnote"><b>Open period.</b> ${esc(m.label)} is not closed yet: these orders are listed for reference and are not in the reported figures.</div>` : '')
    + `<div class="qnote">${esc(m.dateRule)}</div>${targetNote(tc)}`
    + `<div class="scroll-soft"><table class="tbl prod-bd" aria-label="Process orders in ${esc(m.label)}">${head}<tbody>${tot}${m.rows.map(r => orderRow(r, u, tc)).join('')}</tbody></table></div>`;
}
export const monthCsv = (m, u) => m.rows.map(r => ({
  order: r.o, material: r.m, description: r.d, channel: r.ch, category: r.c, status: r.st, counted_by: COUNTED_BY[r.countedBy],
  [`planned_${u}`]: r.plan, [`actual_${u}`]: r.act, achievement_pct: r.achievement, actual_cost_usd: r.value, target_cost_usd: r.target, variance_usd: r.variance,
}));

/* ---------------------------------------------------------------------------------------------- Level 3 */
export function orderStats(r, u) {
  const o = r.order, ach = o.pq ? r.output.received / o.pq * 100 : null;
  return [['Planned', fQtyU(o.pq, u)], ['Received', fQtyU(r.output.received, u)], ['Achievement', fPct(ach, 0)], ['Actual cost', o.ac ? fMoney(o.ac) : dash]];
}
/** A component quantity in its own unit: KG follows the module toggle, anything else (PC, H …) keeps its unit. */
const qUnit = (v, unit, u, label = false) => {
  if (v == null) return dash;
  if (unit === 'KG') return label ? fQtyU(v, u) : fQty(v, u);
  return Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + esc(unit || '');
};
const varQ = (v, p, unit, u) => (v == null ? dash : `<span class="${v > 0 ? 'neg' : v < 0 ? 'pos' : ''}">${v > 0 ? '+' : ''}${qUnit(v, unit, u)}${p == null ? '' : ` · ${p > 0 ? '+' : ''}${p.toFixed(1)}%`}</span>`);
const FLAG = { 'no cost posted': 'no cost', 'not issued': 'not issued', unplanned: 'unplanned' };

/* ---- the Cost details tree (SAP's Order Costs > Cost Details layout: G/L account -> origin -> documents) ---- */
const CD_COLUMNS = [{ label: 'Origin' }, { label: 'Plan Quantity', num: true }, { label: 'Target Quantity', num: true }, { label: 'Actual Quantity', num: true },
  { label: 'Total Plan Cost', num: true, title: 'SAP does not expose plan cost to this user: nothing is estimated.' }, { label: 'Total Target Cost', num: true },
  { label: 'Total Actl Cost', num: true }, { label: 'Total Cost Variance', num: true }];
/** A quantity in the origin's own unit with SAP's three decimals (KG, PC, H …): this table is read against SAP's screen, so it ignores the MT / KG toggle. */
const cdQty = (v, unit) => (v == null ? dash : `${Number(v).toLocaleString('en-US', { minimumFractionDigits: unit === 'KG' ? 3 : 0, maximumFractionDigits: 3 })}<span class="cu"> ${esc(unit || '')}</span>`);
const sgn = v => (v > 0 ? 'neg' : v < 0 ? 'pos' : '');
const cdLocal = (v, ccy) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}<span class="cu"> ${esc(ccy || '')}</span>`;
/** A money cell in both currencies: USD (the dashboard's) and the company-code currency SAP's screen shows; the switch above the table picks one. */
const cdMoney = (usd, lcl, ccy, { variance = false, bold = false } = {}) => {
  if (usd == null) return dash;
  const wrap = (txt, v) => (variance ? `<span class="${sgn(v)}">${v > 0 ? '+' : ''}${txt}</span>` : txt);
  const b = t => (bold ? `<b>${t}</b>` : t);
  return `<span class="usd">${b(wrap(fMoneyFull(usd), usd))}</span>`
    + (lcl == null ? '' : `<span class="lcl">${b(wrap(cdLocal(lcl, ccy), lcl))}</span>`);
};
const BASIS = { calculated: 'calculated target', noBasis: 'no target basis', unplanned: 'unplanned', rework: 'rework', receipt: 'receipt at actual cost', byproduct: 'by-product', settlement: 'settlement' };
const BASIS_TONE = { unplanned: 'provisional', rework: 'provisional' };

/** Rows of the tree: G/L account -> origin -> documents, a subtotal per account and the total (never collapsed); then the "Other postings" block. */
export function costDetailsRows(cd) {
  const rows = [], ccy = cd.currency;
  const money = (n, k, o) => cdMoney(n[k], n[k + 'Local'], ccy, o);
  const addAccount = (a, parent, prefix, full) => {
    const aid = `${prefix}${a.gl}`, st = a.subtotal;
    rows.push({ id: aid, parent, toggle: true, cls: 'tt-account', label: `${a.label}, expand or collapse`,
      cells: [`<b>${esc(a.label)}</b>${a.unmapped ? ' <span class="statepill provisional" title="SAP\'s report has no name mapped for this account here">unmapped account</span>' : ''}`,
        '', '', '', '', full ? money(st, 'targetCost') : dash, money(st, 'actualCost', { bold: true }), full ? money(st, 'costVariance', { variance: true }) : dash] });
    for (const o of a.origins) {
      const oid = `${aid}|${o.key}`;
      rows.push({ id: oid, parent: aid, toggle: o.docs.length > 0, cls: 'tt-origin', label: `${o.label}, show documents`,
        cells: [`${esc(o.label)}${o.basis ? ` <span class="statepill ${BASIS_TONE[o.basis] || 'none'}">${esc(BASIS[o.basis] || o.basis)}</span>` : ''}${o.description && o.description !== o.label ? `<div class="sub">${esc(o.description)}</div>` : ''}`,
          cdQty(o.planQty, o.unit), cdQty(o.targetQty, o.unit), `<b>${cdQty(o.actualQty, o.unit)}</b>`, dash,
          full ? cdMoney(o.targetCost, o.targetCostLocal, ccy) : dash, cdMoney(o.actualCost, o.actualCostLocal, ccy), full ? cdMoney(o.costVariance, o.costVarianceLocal, ccy, { variance: true }) : dash] });
      o.docs.forEach((d, i) => rows.push({ id: `${oid}|${i}`, parent: oid, toggle: false, cls: 'tt-doc',
        cells: [`<span class="sub">${esc(d.label || 'Journal entry')} ${esc(d.doc)} · ${fDate(d.date)}</span>${d.reversed ? ' <span class="sub">(reversed)</span>' : ''}`, '', '', d.qty == null ? '' : cdQty(d.qty, o.unit), '', '', d.amount == null ? '' : cdMoney(d.amount, d.amountLocal, ccy), ''] }));
    }
    rows.push({ id: `${aid}|sub`, parent: aid, toggle: false, cls: 'tt-subtotal',
      cells: ['', '', '', '', '', full ? money(st, 'targetCost', { bold: true }) : '', money(st, 'actualCost', { bold: true }), full ? money(st, 'costVariance', { variance: true, bold: true }) : ''] });
  };
  for (const a of cd.accounts) addAccount(a, null, 'a:', true);
  const tot = (id, label, cells, cls = '') => rows.push({ id, parent: null, toggle: false, keep: true, cls: 'tt-total ' + cls, cells: [label, '', '', '', '', ...cells] });
  const t = cd.total;
  tot('t:grand', '<b>Total</b> <span class="sub">Total Cost Variance = the sum of the accounts\' variances, as SAP prints it</span>',
    [money(t, 'targetCost', { bold: true }), money(t, 'actualCost', { bold: true }), money(t, 'costVariance', { variance: true, bold: true })], 'grand');
  const oth = cd.other;
  if (oth && oth.accounts.length) {
    rows.push({ id: 'o:hdr', parent: null, toggle: true, cls: 'tt-other', label: 'Other postings on the order, expand or collapse',
      cells: ['<b>Other postings on the order</b> <span class="statepill provisional">not in SAP\'s Cost Details</span>', '', '', '', '', dash, money(oth, 'actualCost', { bold: true }), dash] });
    for (const a of oth.accounts) addAccount(a, 'o:hdr', 'o:', false);
  }
  tot('t:balance', '<b>Order balance</b> <span class="sub">= the tree plus the other postings = every journal line of the order</span>',
    ['', cdMoney(cd.orderBalance, cd.orderBalanceLocal, ccy, { bold: true }), '']);
  return rows;
}
/** `expanded` = 'all' renders every row open (used by the render checks); the default shows the G/L account rows and collapses everything below (as SAP opens it). */
export function costDetailsHtml(r, u, expanded) {
  const cd = r.costDetails;
  if (!cd) return `<div class="mixhdr"><span>Cost details</span></div><div class="qnote">The order's cost lines could not be read, so the Cost details are not shown.</div>`;
  const tc = r.targetCost;
  const rows = costDetailsRows(cd);
  const sw = cd.currency ? `<button type="button" class="btn" data-tt-ccy="1" aria-pressed="false" title="Show the amounts in USD (the dashboard's currency) or in ${esc(cd.currency)} (SAP's screen)">Showing USD · switch to ${esc(cd.currency)}</button>` : '';
  const om = (r.otherMovements || []).length ? `<div class="qnote">Other material movements on this order, with no cost posted by them: ${r.otherMovements.map(m => `${esc(m.type)} × ${m.lines}`).join(', ')}.</div>` : '';
  return `<div class="mixhdr"><span>Cost details ${varHelp()}${isCalc(tc) ? ' ' + calcHelp() : ''}</span><span>${cd.accounts.length ? 'expand a G/L account to see its origins' : ''}</span></div>`
    + (isCalc(tc) ? '' : '<div class="qnote">Target Quantity, Target Cost and the variances are not available from SAP yet. Nothing is estimated.</div>')
    + (cd.accounts.length || (cd.other && cd.other.accounts.length)
      ? treeTableHtml({ id: 'costDetails', columns: CD_COLUMNS, rows, expanded: expanded === 'all' ? expandAll(rows) : new Set(), caption: 'Cost details of the process order', tools: sw })
      : '<div class="qnote">No cost lines are posted on this order.</div>')
    + om + (r.availability.activityOrigins ? '' : `<div class="qnote">${esc(r.availability.activityNote)}</div>`);
}

export function orderBody(r, u) {
  const o = r.order, out = r.output, av = r.availability, tc = r.targetCost;
  const hdr = `<dl class="prod-dl"><dt>Status</dt><dd>${chip(STATUS_CHIP[o.st] || 'none', o.st)} <span class="mono">${esc(o.ss)}</span></dd>`
    + `<dt>Material · channel · category</dt><dd>${esc(o.m)} · ${esc(o.ch)} · ${esc(o.c)}</dd>`
    + `<dt>Plant · order type · version</dt><dd>${esc(o.pl)} · ${esc(o.ty)} · ${esc(o.pv)}</dd>`
    + `<dt>Basic start → finish</dt><dd>${fDate(o.bs)} → ${fDate(o.bf)}</dd><dt>Actual start → delivery</dt><dd>${fDate(o.as)} → ${fDate(o.af)}</dd>`
    + `<dt>Planned vs delivered</dt><dd>${fQtyU(o.pq, u)} → ${fQtyU(out.received, u)}</dd>`
    + `<dt>Actual cost</dt><dd>${o.ac ? `${fMoney(o.ac)} · ${fPer(o.ac, out.received, u)} per ${u}` : 'No actual cost is posted on this order in SAP.'}</dd>`
    + `<dt>Target cost</dt><dd>${o.tc ? `${fMoney(o.tc)}${isCalc(tc) ? ' <span class="statepill none">calculated</span>' : ''}` : NA_TIP}</dd></dl>`;
  const tip = flagTip({ flags: r.flags, st: o.st, pq: o.pq, aq: o.aq });
  const notes = (tip ? `<div class="qnote"><span class="oflag" aria-hidden="true">!</span> <b>Flagged.</b> ${esc(tip)}</div>` : '')
    + (!r.reported ? '<div class="qnote">This order falls in an open period. It is listed for reference and is not in the reported figures.</div>' : '')
    + (o.closedEmpty ? '<div class="qnote">Technically complete with no output: treated as closed without output and not counted in planned production.</div>' : '')
    + (Object.keys(r.errors || {}).length ? `<div class="qnote">Some SAP reads failed: ${esc(Object.keys(r.errors).join(', '))}. Figures that depend on them are left out.</div>` : '');
  const consRows = r.consumption.map(c => `<tr><td><b>${esc(c.material)}</b><div class="sub">${esc(c.description)}</div></td><td class="num">${qUnit(c.planned, c.unit, u)}</td><td class="num"><b>${qUnit(c.actual, c.unit, u)}</b>${c.withdrawn != null && Math.abs(c.withdrawn - c.actual) > 0.005 ? `<div class="sub" title="SAP's WithdrawnQuantity only counts movements made against the reservation">SAP withdrawn ${qUnit(c.withdrawn, c.unit, u)}</div>` : ''}${c.qtySource && c.qtySource !== 'material documents' ? `<div class="sub">${esc(c.qtySource)}</div>` : ''}</td>`
    + `<td class="num">${varQ(c.variance, c.variancePct, c.unit, u)}</td>`
    + `<td>${c.flag ? chip(c.flag === 'unplanned' ? 'provisional' : 'bad', FLAG[c.flag] || c.flag) : ''}</td></tr>`).join('');
  const consumption = `<div class="mixhdr"><span>Consumption – planned vs actual components</span><span>actual = 261 − 262 from the material documents</span></div>`
    + (r.consumption.length
      ? `<table class="tbl"><thead><tr><th>Component</th><th>Planned</th><th>Actual</th><th>Variance</th><th></th></tr></thead><tbody>${consRows}</tbody></table>`
      : '<div class="qnote">No components were found for this order.</div>');
  const avail = av.goodsIssueNote ? `<div class="qnote">${esc(av.goodsIssueNote)}</div>` : '';
  const sec = html => (html ? `<div class="osec">${html}</div>` : '');                 // every section ends with a separating line, as the main tables of the dashboard do
  return hdr + notes + sec(consumption) + avail;
}
export const orderCsv = r => [
  ...r.consumption.map(c => ({ section: 'consumption', item: c.material, description: c.description, unit: c.unit, planned_qty: c.planned, actual_qty: c.actual, variance_qty: c.variance, actual_cost_usd: c.cost, target_cost_usd: c.targetCost, flag: c.flag })),
  ...r.activities.filter(a => a.group !== 'materials').map(a => ({ section: 'activity', item: a.gl, unit: a.unit, actual_qty: a.qty, actual_cost_usd: a.cost })),
  ...r.output.documents.map(d => ({ section: 'receipt', item: `${d.doc}/${d.item}`, description: `${d.type} ${d.date || ''}`.trim(), actual_qty: d.signed, flag: d.cancelled ? 'cancelled' : d.reversal ? 'reversal' : '' })),
  ...(r.consumptionDocuments || []).map(d => ({ section: 'goods_issue', item: `${d.doc}/${d.item}`, description: `${d.type} ${d.material} ${d.date || ''}`.trim(), unit: d.unit, actual_qty: d.signed, flag: d.cancelled ? 'cancelled' : d.reversal ? 'reversal' : '' })),
  ...(r.costDetails ? [...r.costDetails.accounts.map(a => [a, '']), ...r.costDetails.other.accounts.map(a => [a, 'other postings'])].flatMap(([a, blk]) => a.origins.map(o => ({
    section: 'cost_details', block: blk, gl: a.gl, account: a.label, unmapped: a.unmapped, origin: o.label, description: o.description, unit: o.unit, plan_qty: o.planQty, target_qty: o.targetQty,
    actual_qty: o.actualQty, target_cost_usd: o.targetCost, actual_cost_usd: o.actualCost, cost_variance_usd: o.costVariance, [`actual_cost_${(r.costDetails.currency || 'local').toLowerCase()}`]: o.actualCostLocal,
    target_basis: o.basis, rework: o.rework ? 'yes' : '' }))) : []),
];

/* ---------------------------------------------------------------------------------------------- the month-by-month drill */
/** The body of the drill opened from a bar or a row of the month-by-month comparison (reference: aif-production-dashboard_version_3.html): three tiles
    (planned and actual quantity of THESE orders, their cost) and the order table (Order with its date, Product, Delivered batches, Status, Planned (MT), Actual (MT), Cost).
    `list` = the register rows of the bucket. -> { sub, body, plan, act, value } */
/** The delivered batches of an order, one per line (first three, then "+n more"); a dash when nothing was delivered. `bt` = [[batch, kg], …]. */
export function batchesHtml(bt, u) {
  const l = Array.isArray(bt) ? bt : [];
  if (!l.length) return dash;
  const full = l.map(([b, kg]) => `${b}: ${fQtyU(kg, u)}`).join('\n');
  return `<span class="bt" title="${esc(full)}">${l.slice(0, 3).map(([b]) => `<span class="mono">${esc(b)}</span>`).join('<br>')}${l.length > 3 ? `<br><span class="sub">+${l.length - 3} more</span>` : ''}</span>`;
}

export function periodOrdersHtml(list, u, noun) {
  const plan = list.filter(o => o.inPlan).reduce((s, o) => s + o.pq, 0), act = list.reduce((s, o) => s + o.aq, 0);
  const costed = list.filter(o => o.ac), value = costed.reduce((s, o) => s + o.ac, 0), costedQty = costed.reduce((s, o) => s + o.aq, 0);
  const ach = plan ? act / plan * 100 : null;
  const tile = (label, big, foot) => `<div class="pk"><div class="l">${esc(label)}</div><div class="v num">${big}</div><div class="f">${foot}</div></div>`;
  const tiles = `<div class="pkv">`
    + tile('Planned · these orders', fQty(plan, u), esc(u))
    + tile('Actual · these orders', fQty(act, u), `${esc(u)}${ach == null ? '' : ` · ${fPct(ach)} of plan`}`)
    + tile('Cost', costed.length ? fMoney(value) : dash, costed.length && costedQty ? `${fPer(value, costedQty, u)} per ${esc(u)}` : '&nbsp;')
    + `</div>`;
  const rows = [...list].sort((a, b) => b.qd.localeCompare(a.qd) || b.o.localeCompare(a.o)).map(o => `<tr data-o="${esc(o.o)}" data-act="order" role="button" tabindex="0">`
    + `<td class="l"><b>${esc(o.o)}</b>${flagMarkHtml(o)}<div class="sub">${fDate(o.aq > 0 ? o.qd : o.bf)}${o.reported === false ? ' · open period' : ''}</div></td>`
    + `<td class="l">${esc(o.d)}</td><td class="l">${batchesHtml(o.bt, u)}</td><td class="l">${chip(STATUS_CHIP[o.st] || 'none', o.st)}${o.closedEmpty ? ' <span class="sub">no output</span>' : ''}</td>`
    + `<td class="num">${fQty(o.pq, u)}</td><td class="num"><b>${fQty(o.aq, u)}</b></td><td class="num">${o.ac ? fMoney(o.ac) : dash}</td></tr>`).join('');
  const table = `<div class="scroll-soft"><table class="tbl prod-ord" aria-label="Orders of ${esc(noun)}"><thead><tr><th class="l">Order</th><th class="l">Product</th><th class="l">Delivered batches</th><th class="l">Status</th><th>Planned (${esc(u)})</th><th>Actual (${esc(u)})</th><th>Cost</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const noCost = list.filter(o => !o.ac && o.aq > 0).length;
  return { sub: `Orders planned or delivered in this ${esc(noun)} · ${list.length} order${list.length === 1 ? '' : 's'}`, plan, act, value,
    body: tiles + table + (noCost ? `<div class="qnote">${noCost} producing order${noCost === 1 ? ' has' : 's have'} no actual cost posted in SAP and ${noCost === 1 ? 'is' : 'are'} not in the cost.</div>` : '') };
}
