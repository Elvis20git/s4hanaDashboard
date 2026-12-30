/* Goods in transit drill-down: the same drawer as Sales / Production / Inventory (state/drill.js commitDrill). Every list carries a reconciliation
   line (the figure clicked equals the sum of the rows below), and a shipment shows how its quantity was attributed. */
import { commitDrill } from './drill.js';
import { getGit } from './gitStore.js';
import { esc, big, full, qn, fDay } from '../lib/inventoryView.js';
import { flowName, statusLabel, fromOf, toOf, filterLots, filterOrders, isOpen, sumVal, val, NO_DOC } from '../lib/transitView.js';

let trail = [];
let pending = [];
const onCrumb = i => { const t = trail[i]; if (!t) return; trail = trail.slice(0, i); t.go(); };
const commit = view => { const checks = pending; pending = []; commitDrill({ resetFilter: true, refHeader: true, onCrumb, crumb: trail.map(t => ({ label: t.label })), checks, ...view }, true); };
const cur = () => getGit().cur;
const pill = l => `<span class="statepill ${l.status === 'Cancelled' ? 'none' : isOpen(l) ? (l.age != null && l.age > 30 ? 'bad' : l.age != null && l.age > 7 ? 'provisional' : 'final') : 'none'}">${esc(statusLabel(l))}</span>`;
const route = l => `${esc(fromOf(l))}${l.fromLoc ? '·' + esc(l.fromLoc) : ''} → ${esc(toOf(l))}`;

function recon(label, expected, parts) {
  const c = cur(), actual = parts.reduce((s, x) => s + x, 0), ok = Math.abs(expected - actual) < (c === 'usd' ? 0.05 : 0.5) * Math.max(1, parts.length);
  const shown = parts.slice(0, 6).map(x => full(x, c)).join(' + ') + (parts.length > 6 ? ` + … ${parts.length - 6} more` : '');
  pending.push({ ok, html: `<b>${ok ? 'Reconciles' : 'Does not reconcile'}</b> — ${esc(label)} (${full(expected, c)}) ${ok ? 'equals' : 'differs from'} the sum of the ${parts.length} shipment${parts.length === 1 ? '' : 's'} below.<div class="eq">${full(actual, c)} = ${shown}</div>` });
}
/** The stock view is the authority for what is in transit: the open shipments must add up to it (only when no filter narrows the list). */
function stockCheck(d, all, c) {
  const v = c === 'usd' ? d.totals.stockUsd : d.totals.stockRwf, got = sumVal(all.filter(isOpen), c), ok = Math.abs(v - got) < (c === 'usd' ? 0.1 : 1);
  pending.push({ ok, html: `<b>${ok ? 'Agrees with the stock view' : 'Differs from the stock view'}</b> — open consignments ${full(got, c)} vs the transit stock in the stock view ${full(v, c)}.` });
  if (d.quality.undocumented) pending.push({ ok: false, html: `<b>${d.quality.undocumented} stock line${d.quality.undocumented === 1 ? '' : 's'} with no dispatch document</b> — the stock in transit is larger than the dispatches on record explain; it is listed as “${NO_DOC}”, not hidden.` });
}
const lotRows = (ls, c) => ls.map(l => `<tr data-id="${esc(l.id)}" role="button" tabindex="0"><td>${fDay(l.date)}</td><td><b>${esc(l.mat)}</b><div class="sub">${esc(l.desc)}</div></td><td>${route(l)}<div class="sub">${esc(flowName(l.flow))}</div></td>
  <td>${qn(l.open || l.qty)} ${esc(l.uom)}</td><td>${isOpen(l) ? full(val(l, c), c) : '—'}</td><td>${l.age == null ? '—' : l.age}</td><td>${pill(l)}</td></tr>`).join('');
const lotTable = (ls, c) => `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Dispatched</th><th>Material</th><th>Route</th><th>Quantity</th><th>Value</th><th>Days</th><th>Status</th></tr></thead><tbody>${lotRows(ls, c)}</tbody></table></div>`;
const lotOn = d => [{ sel: 'tr[data-id]', fn: el => { const l = d.lots.find(x => x.id === el.dataset.id); if (l) openLot(l); } }];
const lotExport = ls => ls.map(l => ({ direction: flowName(l.flow), from: fromOf(l), to: toOf(l), delivery: l.delivery, dispatched: l.date, document: l.doc, item: l.item, material: l.mat, description: l.desc, from_plant: l.fromPlant, to_plant: l.plant, po: l.po, quantity: l.qty, open_quantity: l.open, unit: l.uom, value_usd: l.usd, value_rwf: l.rwf, days_in_transit: l.age, ageing: l.bucket, status: statusLabel(l) }));

/** A list of shipments (the hero, an ageing bucket, a route): `ls` is exactly what the page shows for it. */
export function openLots(title, ls, { eyebrow = 'Goods in transit', expected = null, grain = '' } = {}) {
  const s = getGit(), d = s.data, c = s.cur, open = ls.filter(isOpen), v = sumVal(open, c);
  const narrowed = s.from || s.to || s.flow !== 'all' || s.plant !== 'all' || s.q || s.bucket !== 'all' || s.status !== 'open';
  if (expected != null) recon(title, expected, ls.map(l => val(l, c)));
  if (!narrowed && title === 'Open shipments') stockCheck(d, d.lots, c);
  trail = [{ label: title, go: () => openLots(title, ls, { eyebrow, expected, grain }) }];
  const aged = open.filter(l => l.age != null);
  commit({ title, eyebrow, grain: esc(grain || `Stock as at ${d.meta.asOf} · days counted to ${d.today}`),
    stats: [['In transit', big(v, c)], ['Shipments', qn(ls.length)], ['Oldest', aged.length ? Math.max(...aged.map(l => l.age)) + ' days' : '—']], card: null,
    count: `${ls.length} shipment${ls.length === 1 ? '' : 's'}`, body: lotTable(ls, c), on: lotOn(d), exportRows: lotExport(ls), exportName: title });
}

/** One shipment: where it left from, where it is, how the stock was attributed to it, the sibling shipments of the same material and plant. */
export function openLot(l, back) {
  const s = getGit(), d = s.data, c = s.cur, sib = d.lots.filter(x => x.flow === l.flow && x.mat === l.mat && x.plant === l.plant && x.id !== l.id && x.date).slice(0, 12);
  trail = (back || trail.slice(0, 1)).concat([{ label: l.doc ? `${l.doc}/${l.item}` : 'Undocumented', go: () => openLot(l, back) }]);
  const undo = { in: 108, out: 688, transfer: 352 }[l.flow];
  const why = l.status === 'Cancelled' ? `This posting was reversed by a ${undo} document, so it is not counted.`
    : !l.doc ? `There is stock in transit for this material and plant that no dispatch document on record explains (${qn(l.open)} ${esc(l.uom)}).`
      : l.status === 'Received' ? { in: 'The goods have arrived and been released from transit.', out: 'The delivery to the customer has been completed.', transfer: 'The stock in transit for this material and plant is explained by newer dispatches, so this one has been booked in.' }[l.flow]
        : l.status === 'Part received' ? `Only ${qn(l.open)} of the ${qn(l.qty)} ${esc(l.uom)} dispatched is still in transit; the rest has arrived.`
          : 'All of it is still in transit.';
  pending.push({ ok: l.status !== 'Cancelled' && l.bucket !== NO_DOC, html: `<b>How it is counted</b> — ${why} ${{ in: 'A purchase received into transit (movement 107); 109 releases it on arrival.', out: 'A sale sent into stock in transit to the customer (movement 687).', transfer: 'A transfer between plants (movement 351); stock is attributed to the newest dispatches first.' }[l.flow]} Days run from the posting date to ${fDay(d.today)}.` });
  const fld = (k, v) => `<tr><th scope="row">${k}</th><td>${v || '—'}</td></tr>`;
  commit({ title: l.desc || l.mat, eyebrow: `${flowName(l.flow)} · ${l.doc ? l.doc + '/' + l.item : 'no dispatch document'}`, grain: esc(`${l.mat} · ${l.plantName || 'plant ' + l.plant}`),
    stats: [['Quantity', `${qn(l.open)} of ${qn(l.qty)} ${l.uom}`], ['Value', isOpen(l) ? full(val(l, c), c) : '—'], ['Days in transit', l.age == null ? '—' : String(l.age)]], card: null, count: `${sib.length} other shipment${sib.length === 1 ? '' : 's'}`,
    body: `<div class="inv-dscroll"><table class="tbl"><tbody>${fld('Status', pill(l))}${fld('Dispatched', fDay(l.date))}${fld('From', l.flow === 'in' ? esc(fromOf(l)) : l.flow === 'out' ? `plant ${esc(l.plant)}` : l.fromPlant ? `plant ${esc(l.fromPlant)}${l.fromLoc ? ' · location ' + esc(l.fromLoc) : ''}` : '')}${fld('To', l.flow === 'out' ? esc(toOf(l)) : `plant ${esc(l.plant)}${l.plantName ? ' · ' + esc(l.plantName) : ''}`)}${l.delivery ? fld('Outbound delivery', esc(l.delivery)) : ''}${fld('Purchase order', l.po ? `${esc(l.po)}/${esc(l.poItem)}` : '')}${fld('Batch', esc(l.batch))}${fld('Ageing', esc(l.bucket))}</tbody></table></div>`
      + (sib.length ? `<div class="qnote"><b>Other ${esc(flowName(l.flow).toLowerCase())} consignments of ${esc(l.mat)}, plant ${esc(l.plant)}</b></div>${lotTable(sib, c)}` : ''),
    on: lotOn(d), exportRows: lotExport([l, ...sib]), exportName: 'Shipment ' + (l.doc || l.mat) });
}

/** One inbound delivery: header, expected arrival, its items. */
export function openInbound(h) {
  trail = [{ label: 'Delivery ' + h.doc, go: () => openInbound(h) }];
  const late = h.status === 'Overdue';
  pending.push({ ok: !late, html: late ? `<b>Overdue</b> — the delivery was expected on ${fDay(h.expected)}, ${h.overdue} day${h.overdue === 1 ? '' : 's'} ago, and goods receipt has not been posted. Check with the supplier or close the delivery in SAP.`
    : h.status === 'Received' ? `<b>Received</b> — goods receipt posted${h.received ? ' on ' + fDay(h.received) : ''}.` : `<b>On the way</b> — expected ${fDay(h.expected)} (in ${-h.overdue} day${h.overdue === -1 ? '' : 's'}).` });
  commit({ title: `Delivery ${h.doc}`, eyebrow: 'Inbound delivery', grain: esc(`${h.supplierName || 'Supplier ' + h.supplier} · ${h.incoterm}${h.place ? ' ' + h.place : ''}`),
    stats: [['Expected', fDay(h.expected)], [late ? 'Days overdue' : h.status === 'Received' ? 'Status' : 'Due in', h.status === 'Received' ? 'Received' : String(Math.abs(h.overdue))], ['Weight', `${qn(h.weight)} ${h.weightUnit}`]], card: null,
    count: `${h.items.length} item${h.items.length === 1 ? '' : 's'}`,
    body: `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Item</th><th>Material</th><th>Quantity</th><th>Batch</th><th>Plant</th><th>PO</th></tr></thead><tbody>${h.items.map(i => `<tr><td>${esc(i.item)}</td><td><b>${esc(i.mat)}</b><div class="sub">${esc(i.desc)}</div></td><td>${qn(i.qty)} ${esc(i.uom)}</td><td>${esc(i.batch) || '—'}</td><td>${esc(i.plant)}${i.loc ? ' · ' + esc(i.loc) : ''}</td><td>${esc(i.po) || '—'}</td></tr>`).join('')}</tbody></table></div>`
      + `<div class="qnote">Created ${fDay(h.created)} · planned goods issue ${fDay(h.planned)}. The delivery carries no price, so it has no value here.</div>`,
    on: [], exportRows: h.items.map(i => ({ delivery: h.doc, supplier: h.supplier, supplier_name: h.supplierName, expected: h.expected, status: h.status, material: i.mat, description: i.desc, quantity: i.qty, unit: i.uom, batch: i.batch, plant: i.plant, po: i.po })),
    exportName: 'Delivery ' + h.doc });
}

const orderRows = (os, c) => os.map(o => `<tr data-id="${esc(o.po + '/' + o.item)}" role="button" tabindex="0"><td><b>${esc(o.po)}</b>/${esc(o.item)}</td><td>${esc(o.supplierName || o.supplier || 'Stock transfer')}</td>
  <td><b>${esc(o.mat)}</b><div class="sub">${esc(o.desc)}</div></td><td>${qn(o.open)} ${esc(o.uom)}</td><td>${full(val(o, c), c)}</td><td>${fDay(o.expected)}</td><td>${o.overdue == null ? '—' : o.overdue > 0 ? '+' + o.overdue : o.overdue}</td><td>${esc(o.stage)}</td></tr>`).join('');
const orderTable = (os, c) => `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>PO</th><th>Supplier</th><th>Material</th><th>Open</th><th>Value</th><th>Expected</th><th>Days</th><th>Stage</th></tr></thead><tbody>${orderRows(os, c)}</tbody></table></div>`;
const orderOn = d => [{ sel: 'tr[data-id]', fn: el => { const o = d.orders.find(x => x.po + '/' + x.item === el.dataset.id); if (o) openOrder(o); } }];
const orderExport = os => os.map(o => ({ po: o.po, item: o.item, type: o.kind, supplier: o.supplier, supplier_name: o.supplierName, material: o.mat, description: o.desc, plant: o.plant, open_quantity: o.open, unit: o.uom, currency: o.cur, open_amount: o.amount, value_usd: o.usd, value_rwf: o.rwf, expected: o.expected, days_overdue: o.overdue, stage: o.stage }));

/** A list of open purchase-order lines (a supplier, an ageing bucket, the hero tile): exactly what the page shows for it. */
export function openOrders(title, os, { expected = null, grain = '' } = {}) {
  const s = getGit(), d = s.data, c = s.cur, v = sumVal(os, c), late = os.filter(x => x.status === 'Overdue');
  if (expected != null) recon(title, expected, os.map(o => val(o, c)));
  pending.push({ ok: true, html: '<b>Goods on order</b> — purchase-order lines whose goods have not arrived. They are <b>not</b> part of the stock in transit or of Inventory; the value is the open share of the order, converted with the order\'s exchange rate.' });
  trail = [{ label: title, go: () => openOrders(title, os, { expected, grain }) }];
  commit({ title, eyebrow: 'Open purchase orders', grain: esc(grain || `Days counted to ${d.today}`), stats: [['On order', big(v, c)], ['Lines', qn(os.length)], ['Overdue', `${late.length} · ${late.length ? Math.max(...late.map(o => o.overdue)) + ' days max' : '—'}`]], card: null,
    count: `${os.length} line${os.length === 1 ? '' : 's'}`, body: orderTable(os, c), on: orderOn(d), exportRows: orderExport(os), exportName: title });
}

/** One purchase-order line: supplier, schedule, the open share and its value, and whether a delivery has been created. */
export function openOrder(o) {
  const s = getGit(), d = s.data, c = s.cur, same = d.orders.filter(x => x.po === o.po && x.item !== o.item);
  trail = [{ label: `PO ${o.po}/${o.item}`, go: () => openOrder(o) }];
  const late = o.status === 'Overdue';
  pending.push({ ok: !late, html: late ? `<b>Overdue</b> — the delivery date was ${fDay(o.expected)}, ${o.overdue} day${o.overdue === 1 ? '' : 's'} ago, and ${qn(o.open)} ${esc(o.uom)} has not been received. Confirm the date with the supplier or close the line in SAP.`
    : o.overdue == null ? '<b>No delivery date</b> on the open schedule lines.' : `<b>${o.delivery ? 'Delivery created' : 'On order'}</b> — expected ${fDay(o.expected)}${o.overdue <= 0 ? ` (in ${-o.overdue} day${o.overdue === -1 ? '' : 's'})` : ''}.` });
  const fld = (k, v) => `<tr><th scope="row">${k}</th><td>${v || '—'}</td></tr>`;
  commit({ title: o.desc || o.mat, eyebrow: `Purchase order ${o.po}/${o.item} · ${o.kind}`, grain: esc(`${o.supplierName || (o.supplier ? 'Supplier ' + o.supplier : 'Stock transfer')} · ${o.mat}`),
    stats: [['Open', `${qn(o.open)} of ${qn(o.qty)} ${o.uom}`], ['Value', full(val(o, c), c)], [late ? 'Days overdue' : 'Expected', late ? String(o.overdue) : fDay(o.expected)]], card: null, count: `${same.length} other line${same.length === 1 ? '' : 's'} on this order`,
    body: `<div class="inv-dscroll"><table class="tbl"><tbody>${fld('Stage', esc(o.stage) + (o.delivery ? ` · inbound delivery ${esc(o.delivery)}` : ''))}${fld('Ordered', fDay(o.date))}${fld('Deliver to', `plant ${esc(o.plant)}${o.loc ? ' · location ' + esc(o.loc) : ''}`)}${fld('Open amount', `${esc(o.cur)} ${qn(o.amount)}`)}${fld('Terms', esc(o.incoterm) + (o.place ? ' ' + esc(o.place) : ''))}${fld('Schedule lines open', String(o.lines))}${fld('Last delivery date', fDay(o.lastDate))}</tbody></table></div>`
      + (same.length ? `<div class="qnote"><b>Other open lines of PO ${esc(o.po)}</b></div>${orderTable(same, c)}` : ''),
    on: orderOn(d), exportRows: orderExport([o, ...same]), exportName: 'PO ' + o.po + '-' + o.item });
}

export const openOrdersSelection = () => { const s = getGit(), os = filterOrders(s.data.orders, s); openOrders('Open purchase orders', os, { expected: sumVal(os, s.cur) }); };
export const openOpenShipments = () => { const s = getGit(), ls = filterLots(s.data.lots, s), c = s.cur; openLots('Open shipments', ls.filter(isOpen), { expected: sumVal(ls.filter(isOpen), c) }); };
export const openBucketLots = (b, ls) => openLots(b, ls, { grain: `Open shipments · ageing ${b}` });
export const openRoute = r => openLots(`${r.from} → ${r.to}`, r.lots, { grain: 'All consignments on this route within the filters' });
