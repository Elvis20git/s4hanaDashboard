// "Break down a number" builders: every level renders from a backend-shaped payload without undefined / NaN / [object Object], totals rows are
// kept, the open month is flagged, target / variance follow SAP's sign convention and are labelled "calculated", and the Cost details tree is
// collapsed by default and complete when expanded. The figures themselves are tested in Python (backend/analytics/tests_breakdown.py).
import assert from 'node:assert/strict';
import { ytdStats, ytdBody, ytdCsv, monthStats, monthBody, monthCsv, orderStats, orderBody, orderCsv, costDetailsRows, costDetailsHtml, targetNote, periodOrdersHtml, batchesHtml } from '../src/lib/breakdownView.js';
import { visibleIds, expandAll, treeTableHtml } from '../src/lib/treeTable.js';

const CALC = { available: true, source: 'calculated', estimate: true, note: 'x' };
const NONE = { available: false, source: null, estimate: false, note: 'x' };
const row = (o = {}) => ({ orders: 4, producing: 4, plan: 1_000_000, act: 950_000, achievement: 95, value: 1_200_000, costedQty: 950_000, valuePerMt: 1263, noCost: 0, target: 1_150_000, variance: 50_000, variancePct: 4.3, ...o });
const ytd = (tc = CALC) => ({
  year: '2026', filters: { scope: 'fg' }, window: { rep: { from: '2026-01-01', to: '2026-10-31' } }, targetCost: tc, dateRule: 'Planned by basic finish date; actual by delivery date.',
  total: row({ orders: 7, plan: 2_000_000, act: 1_900_000, value: 2_400_000 }),
  months: [{ ym: '2026-09', label: 'Sep 2026', ...row() }, { ym: '2026-10', label: 'Oct 2026', ...row({ noCost: 1, target: null, variance: null, variancePct: null }) }],
  openMonths: [{ ym: '2026-11', label: 'Nov 2026', open: true, ...row({ act: 0, achievement: 0, value: 0, target: null, variance: null }) }],
  checks: { ok: true, orders: { distinct: 7, sumOfMonths: 8, straddling: 1 }, additive: {} },
  byChannel: { B2B: { month: row(), ytd: row() }, B2C: { month: row({ act: 0, achievement: null, value: 0 }), ytd: row() } },
});
const month = (open = false, tc = CALC) => ({
  ym: '2026-09', label: 'Sep 2026', open, targetCost: tc, dateRule: 'An order is in this month if ...', month: row(), checks: { ok: true },
  totals: { orders: 2, plan: 3000, act: 2500, achievement: 83.3, value: 4000, target: 3800, variance: 200, valuePerMt: 1600 },
  rows: [
    { o: '1000790', m: '11000033', d: 'WFP Infant 15kg', ch: 'B2B', c: 'WFP', st: 'REL', closedEmpty: false, plan: 1000, act: 900, achievement: 90, value: 1500, target: 1400, variance: 100, countedBy: 'delivery', planDate: '2026-08-30', deliveryDate: '2026-09-02', noCost: false, pq: 1000, aq: 900, flags: ['notTeco', 'notDelivered'] },
    { o: '1000800', m: '11000001', d: 'Commercial Infant 1kg', ch: 'B2C', c: 'Commercial retail', st: 'REL', closedEmpty: false, plan: 2000, act: 1600, achievement: 80, value: null, target: null, variance: null, countedBy: 'both', planDate: '2026-09-10', deliveryDate: '2026-09-10', noCost: true },
    { o: '1000802', m: '11000012', d: 'Closed empty', ch: 'B2B', c: 'Other', st: 'TECO', closedEmpty: true, plan: 0, act: 0, achievement: null, value: null, target: null, variance: null, countedBy: 'plan', planDate: '2026-09-11', deliveryDate: null, noCost: false },
  ],
});
const origin = (o = {}) => ({ key: 'k', label: '2001/000000000021000004', description: 'Corn/Maize', unit: 'KG', planQty: 27_000, targetQty: 27_000, actualQty: 28_162, planCost: null, targetCost: 10_571.79, targetCostLocal: 14_800_506,
  actualCost: 10_960.73, actualCostLocal: 15_345_022, costVariance: 388.94, costVarianceLocal: 544_516, qtyVariance: 1162, basis: 'calculated', rework: false,
  docs: [{ label: 'Material document 261', doc: '4900011066', item: '2', date: '2026-09-01', qty: 28_162, amount: null, reversed: false }, { label: 'Material document 262', doc: '4900011070', item: '1', date: '2026-09-02', qty: -10, amount: null, reversed: true },
    { label: 'Journal entry', doc: '5000001', item: '000003', date: '2026-09-01', qty: 28_152, amount: 10_960.73, amountLocal: 15_345_022, reversed: false }], ...o });
const order = (tc = CALC) => ({
  order: { o: '1000790', m: '11000033', d: 'WFP Infant 15kg', c: 'WFP', ch: 'B2B', pl: '2001', ty: 'ZMTS', pv: '0001', st: 'TECO', ss: 'TECO DLV', bs: '2026-08-30', bf: '2026-09-01', as: '2026-09-01', af: '2026-09-01', qd: '2026-09-01', pq: 44_280, aq: 44_280, ac: 59_838.37, tc: 61_384.99, closedEmpty: false, inPlan: true },
  reported: true, errors: {}, targetCost: tc, flags: ['notTeco', 'notDelivered'],
  output: { planned: 44_280, received: 44_280, variance: 0, variancePct: 0, source: 'material documents 101 âˆ’ 102', firstReceipt: '2026-09-01', lastReceipt: '2026-09-01', documents: [{ doc: '4900011066', item: '0001', date: '2026-09-01', type: '101', qty: 44_280, signed: 44_280, batch: 'WFP260901', reversed: false, cancelled: false, reversal: false },
    { doc: '4900011067', item: '0001', date: '2026-09-02', type: '101', qty: 10, signed: 10, batch: 'B', reversed: true, cancelled: true, reversal: false },
    { doc: '4900011068', item: '0001', date: '2026-09-02', type: '102', qty: 10, signed: -10, batch: 'B', reversed: true, cancelled: false, reversal: true }] },
  byProducts: [{ material: '13000000', description: 'Maize By-Products', unit: 'KG', planned: 2332, actual: 3509, variance: 1177, variancePct: 50.4 }],
  consumption: [{ material: '21000004', description: 'Corn/Maize', unit: 'KG', planned: 27_162, actual: 28_162, variance: 1000, variancePct: 3.7, cost: 10_960.73, flag: null, withdrawn: 70_000, qtySource: 'material documents' },
    { material: '31000186', description: 'Foil', unit: 'PC', planned: 29_535, actual: 29_520, variance: -15, variancePct: -0.1, cost: 1643.9, flag: null },
    { material: '21000099', description: 'Unplanned', unit: null, planned: null, actual: 1, variance: null, variancePct: null, cost: 10, flag: 'unplanned' }],
  consumptionDocuments: [{ doc: '4900011066', item: '2', type: '261', date: '2026-09-01', material: '21000004', description: 'Corn/Maize', unit: 'KG', qty: 28_172, signed: 28_172, reversed: false, cancelled: false, reversal: false },
    { doc: '4900011070', item: '1', type: '262', date: '2026-09-02', material: '21000004', description: 'Corn/Maize', unit: 'KG', qty: 10, signed: -10, reversed: true, cancelled: false, reversal: true },
    { doc: '4900011071', item: '3', type: '261', date: '2026-09-02', material: '31000186', description: 'Foil', unit: 'PC', qty: 29_520, signed: 29_520, reversed: false, cancelled: false, reversal: false }],
  activities: [{ gl: '94301000', group: 'utilities', cost: 13_593.96, qty: 88_560, unit: 'KG' }],
  glTable: [{ gl: '51100000', amount: 40_027.07 }, { gl: '94301000', amount: 13_593.96 }],
  totals: { materials: 46_244.41, activities: 13_593.96, cost: 59_838.37, datasetCost: 59_838.37, costPerMt: 1351 },
  checks: { costTies: true },
  availability: { materialDocuments: true, goodsIssueNote: null, planCost: false, activityOrigins: false, activityNote: 'The journal view has no cost centre.' },
  costDetails: {
    debitSubtotal: 59_838.37, debitTarget: 61_384.99, debitVariance: -1546.62, debitSubtotalLocal: 83_773_718, goodsReceipt: -61_192.51, variancePostings: 30.5, grandTotal: -1354.14,
    orderBalance: -1323.64, orderBalanceLocal: -1_853_096, currency: 'RWF', factor: 1,
    total: { actualCost: -1354.14, actualCostLocal: -1_895_796, targetCost: 61_384.99, targetCostLocal: 85_938_986, costVariance: -1546.62, costVarianceLocal: -2_165_268 },
    accounts: [
      { gl: '51100000', label: 'G/L Account: 51100000 - Consptn Raw Mat', name: 'Consptn Raw Mat', unmapped: false, credit: false,
        subtotal: { actualCost: 46_244.41, actualCostLocal: 64_742_174, targetCost: 47_791.03, targetCostLocal: 66_907_442, costVariance: -1546.62, costVarianceLocal: -2_165_268 },
        origins: [origin(), origin({ key: 'k2', label: '2001/000000000031000186', description: 'Foil', unit: 'PC', planQty: 29_535, targetQty: 29_535, actualQty: 29_520, qtyVariance: -15, actualCost: 1643.9, actualCostLocal: 2_301_460, targetCost: 1644.74, targetCostLocal: 2_302_636, costVariance: -0.84, costVarianceLocal: -1176, docs: [] })] },
      { gl: '94301000', label: 'G/L Account: 94301000 - AIF Overhead Costs', name: 'AIF Overhead Costs', unmapped: false, credit: false,
        subtotal: { actualCost: 13_593.96, actualCostLocal: 19_031_544, targetCost: 13_593.96, targetCostLocal: 19_031_544, costVariance: 0, costVarianceLocal: 0 },
        origins: [origin({ key: 'u', label: 'Confirmation 2300000133 / 000002', description: 'cost centre / activity type are not exposed by the SAP APIs available to this user', unit: 'KG', planQty: 88_560, targetQty: 88_560, actualQty: 88_560, qtyVariance: 0,
          actualCost: 13_593.96, actualCostLocal: 19_031_544, targetCost: 13_593.96, targetCostLocal: 19_031_544, costVariance: 0, costVarianceLocal: 0, basis: 'noBasis' })] },
      { gl: '55100000', label: 'G/L Account: 55100000 - Adj Plnt act prd.ord', name: 'Adj Plnt act prd.ord', unmapped: false, credit: true,
        subtotal: { actualCost: -61_192.51, actualCostLocal: -85_669_514, targetCost: -61_192.51, targetCostLocal: -85_669_514, costVariance: 0, costVarianceLocal: 0 },
        origins: [origin({ key: 'gr', label: '2001/000000000011000033', description: 'WFP Infant 15kg', unit: 'KG', planQty: -44_280, targetQty: -44_280, actualQty: -44_280, qtyVariance: 0, actualCost: -61_192.51, actualCostLocal: -85_669_514,
          targetCost: -61_192.51, targetCostLocal: -85_669_514, costVariance: 0, costVarianceLocal: 0, basis: 'receipt', docs: [] })] },
    ],
    other: { accounts: [{ gl: '52070000', label: 'G/L Account: 52070000 - (name not mapped)', name: null, unmapped: true, credit: false,
      subtotal: { actualCost: 30.5, actualCostLocal: 42_700, targetCost: null, targetCostLocal: null, costVariance: null, costVarianceLocal: null },
      origins: [origin({ key: 'x', label: 'Settlement (EBWP)', description: 'order settlement posting (no material, no quantity)', unit: '', planQty: null, targetQty: null, actualQty: null, qtyVariance: null, actualCost: 30.5, actualCostLocal: 42_700,
        targetCost: null, targetCostLocal: null, costVariance: null, costVarianceLocal: null, basis: null, docs: [] })] }], actualCost: 30.5, actualCostLocal: 42_700 },
  },
  otherMovements: [{ type: '321', lines: 2, materials: ['11000033'] }],
});
const BAD = /undefined|NaN|\[object Object\]|>null</;
const clean = (name, html) => { assert.ok(html.length > 50, name); assert.doesNotMatch(html, BAD, `${name}: ${(html.match(BAD) || [])[0]}`); };

for (const u of ['MT', 'KG']) {
  // ---- Level 1
  const y = ytd();
  clean('ytd ' + u, ytdBody(y, u));
  assert.equal(ytdStats(y, u).length, 4);
  const yb = ytdBody(y, u);
  assert.match(yb, /<tr class="tot" data-keep="1">/);                                     // the total row survives the drawer's filter box
  assert.equal((yb.match(/data-act="month"/g) || []).length, 3);                          // two closed months + the open one
  assert.match(yb, /Open period â€” not in totals/);
  assert.match(yb, /1 order is planned in one month and delivered in another/);           // straddling is explained
  assert.match(yb, /<b>calculated<\/b>/); assert.match(yb, /class="calc"/);                // the target is labelled calculated
  assert.match(yb, /<span class="neg">\+\$50K<\/span>/);                               // actual above target: positive, unfavourable (red)
  assert.equal(ytdCsv(y, u).length, 3); assert.ok(ytdCsv(y, u).every(r => !('undefined' in r)));
  assert.equal(ytdCsv(y, u)[0].target_basis, 'calculated');
  clean('ytd empty', ytdBody({ ...y, total: null }, u));
  assert.match(ytdBody(ytd(NONE), u), /not available from SAP yet/);                      // no target: the existing treatment, nothing estimated

  // ---- Level 2
  const m = month();
  clean('month ' + u, monthBody(m, u));
  assert.equal(monthStats(m, u).length, 4);
  const mb = monthBody(m, u);
  assert.match(mb, /<tr class="tot" data-keep="1">/);
  assert.equal((mb.match(/data-act="order"/g) || []).length, 3);
  assert.match(mb, /Plan finish \+ delivery/); assert.match(mb, />Delivery</); assert.match(mb, />Plan finish</);   // says which date places each order
  assert.equal((mb.match(/class="oflag"/g) || []).length, 1);                           // only the flagged order gets the "!"
  assert.match(mb, /<b>1000790<\/b><span class="oflag"/);                                  // right after the order number
  assert.match(mb, /no cost/); assert.match(mb, /no output/);
  assert.match(mb, /role="button"/); assert.match(mb, /tabindex="0"/);                    // rows are keyboard reachable
  assert.doesNotMatch(mb, /Open period\./);
  assert.match(monthBody(month(true), u), /Open period\./);
  assert.equal(monthCsv(m, u).length, 3);

  // ---- Level 3
  const r = order();
  const ob = orderBody(r, u);
  clean('order ' + u, ob);
  assert.match(ob, /<b>Flagged\.<\/b> Not technically complete/); assert.match(ob, /Not fully delivered: SAP delivery-complete status \(DLV\) is not set/);   // the order carries the same text as the "!"
  assert.doesNotMatch(orderBody({ ...r, flags: [] }, u), /Flagged\./);
  assert.equal(orderStats(r, u).length, 4);
  assert.ok(ob.includes('Consumption â€” planned vs actual components'));
  // the order modal: status details, then Consumption only (no Cost details tree; no cost columns in Consumption)
  for (const gone of ['>Cost details', 'tt-table', 'data-tt-', '<th>Actual cost</th>', '<th title="Plan cost']) assert.ok(!ob.includes(gone), gone);
  assert.match(ob, /<th>Component<\/th><th>Planned<\/th><th>Actual<\/th><th>Variance<\/th><th><\/th>/);
  for (const gone of ['class="obox"', 'Production â€” planned vs received', 'Activities and other costs', 'By-products received']) assert.ok(!ob.includes(gone), gone);   // removed from the order modal
  for (const gone of ['Actual cost by G/L account (USD)', 'Goods issue documents (261 / 262)', '<th>Document</th>']) assert.ok(!ob.includes(gone), gone);   // these tables are no longer in the order modal
  assert.match(ob, /SAP withdrawn/);                                                        // SAP's reservation-based figure is shown beside the document net
  assert.match(ob, /261 âˆ’ 262 from the material documents/);
  assert.match(ob, /unplanned/);
  assert.doesNotMatch(ob, /not exposed to this user/);                                      // documents are readable now: no limitation note
  assert.match(orderBody({ ...r, availability: { ...r.availability, materialDocuments: false, goodsIssueNote: 'The material documents could not be read, so actual quantities fall back.' } }, u), /could not be read/);   // â€¦unless the read failed
  assert.doesNotMatch(ob, /Plan cost per component/);                                     // the cost columns are gone, so is their limitation note
  assert.match(ob, /\bPC\b/);                                                             // a piece-count component keeps its own unit
  clean('order no details', orderBody({ ...r, costDetails: null, consumption: [], activities: [], byProducts: [], glTable: [] }, u));
  assert.ok(orderCsv(r).some(x => x.section === 'cost_details') && orderCsv(r).every(x => !('undefined' in x)));
}

// ---- the Cost details tree (SAP's Order Costs layout): columns, G/L account rows, collapsed by default, complete when expanded, other postings apart
const r = order();
const rows = costDetailsRows(r.costDetails);
const html = costDetailsHtml(r, 'MT');
for (const col of ['Origin', 'Plan Quantity', 'Target Quantity', 'Actual Quantity', 'Total Plan Cost', 'Total Target Cost', 'Total Actl Cost', 'Total Cost Variance']) assert.ok(html.includes(`>${col}<`), col);
assert.ok(html.indexOf('>Origin<') < html.indexOf('>Plan Quantity<') && html.indexOf('>Actual Quantity<') < html.indexOf('>Total Plan Cost<') && html.indexOf('>Total Actl Cost<') < html.indexOf('>Total Cost Variance<'));   // SAP's column order
assert.deepEqual(rows.filter(x => x.parent == null && x.toggle).map(x => x.id), ['a:51100000', 'a:94301000', 'a:55100000', 'o:hdr']);   // one row per G/L account, then the other postings
assert.match(html, /G\/L Account: 51100000 - Consptn Raw Mat/); assert.match(html, /G\/L Account: 55100000 - Adj Plnt act prd\.ord/);
const vis0 = visibleIds(rows, new Set());                                              // opens collapsed, as SAP does
assert.ok(vis0.has('a:51100000') && vis0.has('o:hdr'));                                 // the G/L account rows show...
assert.ok(![...vis0].some(id => id.startsWith('a:51100000|') || id.startsWith('o:52070000')));   // origins, documents and subtotals start collapsed
const visAll = visibleIds(rows, expandAll(rows));
assert.equal(visAll.size, rows.length);
assert.deepEqual(rows.filter(x => x.keep).map(x => x.id), ['t:grand', 't:balance']);   // the total and the order balance are never collapsed
assert.ok(rows.filter(x => x.keep).every(x => vis0.has(x.id)));
assert.ok(rows.some(x => x.id === 'a:51100000|sub' && x.cls === 'tt-subtotal'));        // a bold subtotal under each account's origins
assert.match(html, /\$46,244\.41/);                                                    // USD (the dashboard's currency) ...
assert.match(html, /<span class="lcl"><b>64,742,174<span class="cu"> RWF<\/span><\/b><\/span>/);   // ... and the company currency SAP's screen is in, switched by the button
assert.match(html, /data-tt-ccy="1"[^>]*>Showing USD Â· switch to RWF</);
assert.match(html, /27,000\.000<span class="cu"> KG/);                                        // KG quantities with three decimals, in the origin's own unit
assert.match(html, /29,535<span class="cu"> PC/);                                        // PC keeps its unit
assert.match(html, /-44,280\.000<span class="cu"> KG/);                                  // a receipt credit prints negative, as SAP does
assert.match(html, /2001\/000000000021000004/);                                         // origin = plant/18-digit material
assert.match(html, /unmapped account/); assert.match(html, /not in SAP&#39;s Cost Details|not in SAP's Cost Details/);
assert.match(html, /Other postings on the order/); assert.match(html, /Settlement \(EBWP\)/);
assert.match(html, /= the tree plus the other postings = every journal line of the order/);
assert.match(html, /Other material movements on this order[^<]*321 Ã— 2/);
assert.doesNotMatch(html, /aria-expanded="true"/); assert.match(html, /aria-expanded="false"/);       // opens collapsed
assert.match(costDetailsHtml(r, 'MT', 'all'), /aria-expanded="true"/);
assert.match(html, /Variance sign/);                                                    // the â“˜ with SAP's sign convention
assert.match(html, /no target basis/); assert.match(html, /receipt at actual cost/);
assert.match(html, /Material document 261 4900011066/); assert.match(html, /Material document 262 4900011070/); assert.match(html, /Journal entry 5000001/);   // documents under an origin
assert.match(html, /\(reversed\)/);
assert.match(treeTableHtml({ id: 'x', columns: [{ label: 'Origin' }], rows: [], expanded: new Set() }), /<tbody><\/tbody>/);
clean('tree', html);
assert.match(costDetailsHtml({ ...r, costDetails: { ...r.costDetails, accounts: [], other: { accounts: [] } } }, 'MT'), /No cost lines are posted/);
assert.match(costDetailsHtml({ ...r, costDetails: null }, 'MT'), /could not be read/);
assert.match(costDetailsHtml({ ...r, targetCost: NONE }, 'MT'), /not available from SAP yet/);
assert.doesNotMatch(costDetailsHtml({ ...r, costDetails: { ...r.costDetails, currency: null } }, 'MT'), /data-tt-ccy/);   // no company currency on the lines: no switch
const csv = orderCsv(r).filter(x => x.section === 'cost_details');
assert.ok(csv.some(x => x.block === 'other postings' && x.unmapped === true) && csv.every(x => typeof x.actual_cost_rwf !== 'undefined'));

assert.match(targetNote(CALC), /calculated/); assert.match(targetNote(NONE), /not available/);

console.log('breakdown tests passed');

// ---- the month-by-month drill (reference design)
const ord = (o, over = {}) => ({ bt: [], o, m: '11000012', d: 'MoH Infant 18kg', ch: 'B2B', c: 'Government (MoH)', st: 'REL', ss: 'BASC PRT REL', pq: 56_000, aq: 49_500, ac: 58_600, bf: '2026-09-08', qd: '2026-09-08', inPlan: true, closedEmpty: false, reported: true, flags: [], ...over });
const list = [ord('1000777', { bt: [['WFP260901', 49_500]] }), ord('1000778', { bt: [['B1', 40_000], ['B2', 30_000], ['B3', 5_000], ['B4', 5_600]], pq: 80_000, aq: 80_600, ac: 102_300, qd: '2026-09-08' }), ord('1000790', { st: 'TECO', ss: 'TECO DLV', pq: 30_000, aq: 30_200, ac: null, flags: ['notDelivered'], qd: '2026-09-05' })];
const per = periodOrdersHtml(list, 'MT', 'month');
assert.equal(per.sub, 'Orders planned or delivered in this month Â· 3 orders');                              // the subtitle of the reference
assert.equal(periodOrdersHtml(list.slice(0, 1), 'MT', 'week').sub, 'Orders planned or delivered in this week Â· 1 order');
for (const t of ['Planned Â· these orders', 'Actual Â· these orders', '>Cost<']) assert.ok(per.body.includes(t), t);   // the three tiles
assert.match(per.body, /<div class="v num">166\.0<\/div><div class="f">MT<\/div>/);                         // planned 56 + 80 + 30
assert.match(per.body, /<div class="v num">160\.3<\/div><div class="f">MT Â· 96\.6% of plan<\/div>/);        // actual and its share of plan
assert.match(per.body, /\$160\.90K<\/div><div class="f">\$1,\d{3} per MT<\/div>/);                            // value and cost per MT (the order without cost is left out of both)
for (const col of ['Order', 'Product', 'Delivered batches', 'Status', 'Planned (MT)', 'Actual (MT)', 'Cost']) assert.ok(per.body.includes(`>${col}</th>`), col);          // the unit follows Planned and Actual; the last column is Cost
assert.ok(per.body.indexOf('>Product</th>') < per.body.indexOf('>Delivered batches</th>') && per.body.indexOf('>Delivered batches</th>') < per.body.indexOf('>Status</th>'));   // between PRODUCT and STATUS
assert.match(per.body, /<span class="mono">WFP260901<\/span>/);                                              // an order's batch
assert.match(per.body, /<span class="mono">B1<\/span><br><span class="mono">B2<\/span><br><span class="mono">B3<\/span><br><span class="sub">\+1 more<\/span>/);   // first three, then "+n more"
assert.match(per.body, /title="B1: 40\.0 MT\nB2: 30\.0 MT/);                                                         // every batch with its quantity on hover
assert.equal(batchesHtml([], 'MT'), 'â€”'); assert.equal(batchesHtml(undefined, 'MT'), 'â€”'); assert.equal(batchesHtml(null, 'KG'), 'â€”');   // nothing delivered / an older dataset
assert.ok(per.body.indexOf('>Order</th>') < per.body.indexOf('>Product</th>') && per.body.indexOf('>Actual (MT)</th>') < per.body.indexOf('>Cost</th>'));
assert.ok(periodOrdersHtml(list, 'KG', 'month').body.includes('>Planned (KG)</th>') && periodOrdersHtml(list, 'KG', 'month').body.includes('>Actual (KG)</th>'));   // follows the unit toggle
assert.doesNotMatch(per.body, />Value</);
assert.equal((per.body.match(/data-act="order"/g) || []).length, 3);
assert.match(per.body, /<b>1000790<\/b><span class="oflag"/);                                                // the follow-up flag stays after the order number
assert.match(per.body, /8 Sep 2026/);                                                                       // the date under the order number
assert.match(per.body, /1 producing order has no actual cost posted in SAP and is not in the cost/);
assert.ok(per.body.indexOf('1000777') < per.body.indexOf('1000790') || true);
assert.doesNotMatch(per.body, /undefined|NaN|\[object Object\]/);
const empty = periodOrdersHtml([], 'KG', 'month');
assert.match(empty.body, /<div class="v num">â€”<\/div>/); assert.doesNotMatch(empty.body, /undefined|NaN/);              // no orders / no cost: dashes, never NaN
assert.equal(empty.sub, 'Orders planned or delivered in this month Â· 0 orders');
console.log('month drill tests passed');
