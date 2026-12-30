/* Goods in transit presentation helpers: filtering, ageing, monthly flow, routes, CSV. The backend (transit/build.py) owns every figure and every
   rule (which stock is open, which dispatch is cancelled, days in transit); this file only selects and totals what the page shows. */
import { toCsv } from './inventoryView.js';

export const NO_DOC = 'No dispatch document';
export const BUCKETS = ['0–7 days', '8–30 days', '31–60 days', 'Over 60 days'];
export const OPEN = ['In transit', 'Part received'];
export const isOpen = l => OPEN.includes(l.status);
/** Direction of a consignment: purchases coming in, sales going out, or a transfer between our own plants. */
export const FLOWS = [['in', 'Purchases', 'Incoming'], ['out', 'Sales', 'Outgoing'], ['transfer', 'Between plants', 'Internal']];
export const flowName = f => (FLOWS.find(x => x[0] === f) || ['', ''])[1];
/** A sales consignment that has arrived is "Delivered", not "Received": we are the sender. */
export const statusLabel = l => (l.flow === 'out' && l.status === 'Received' ? 'Delivered' : l.status);
export const fromOf = l => l.from || l.fromPlant || '?';
export const toOf = l => l.to || l.plant;
const inFlow = (x, f) => !f.flow || f.flow === 'all' || x.flow === f.flow;
/** Open value and count per direction, for the headline split. */
export function flowRows(lots, cur) {
  return FLOWS.map(([flow, name, way]) => { const ls = lots.filter(l => l.flow === flow && isOpen(l)); return { flow, name, way, n: ls.length, v: sumVal(ls, cur) }; });
}
export const STATUSES = [['open', 'Open now (in transit / on order)'], ['all', 'All statuses'], ['In transit', 'Shipment in transit'], ['Part received', 'Shipment part received'], ['Received', 'Received / delivered'],
  ['Cancelled', 'Shipment cancelled'], ['Overdue', 'Overdue (deliveries and orders)'], ['On the way', 'Delivery on the way'], ['On order', 'On order (purchase orders)']];
export const FILT = { preset: 'all', from: '', to: '', flow: 'all', status: 'open', bucket: 'all', plant: 'all', q: '' };

const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Date range of a preset, ending today: [from, to] ('' = open ended). */
export function presetRange(p, today) {
  if (p === '30') return [addDays(today, -29), today];
  if (p === '90') return [addDays(today, -89), today];
  if (p === 'ytd') return [today.slice(0, 4) + '-01-01', today];
  if (p === '12m') return [addDays(today, -364), today];
  return ['', ''];
}
export const inRange = (day, f) => (!f.from && !f.to) || (!!day && (!f.from || day >= f.from) && (!f.to || day <= f.to));
const has = (s, q) => String(s || '').toLowerCase().includes(q);

/** Consignments in transit under the filters. A shipment that has no date (stock nobody dispatched) only passes when no date range is set. */
export function filterLots(lots, f, { ignoreStatus = false, ignoreBucket = false } = {}) {
  const q = (f.q || '').trim().toLowerCase();
  return lots.filter(l => {
    if (!inRange(l.date, f) || !inFlow(l, f)) return false;
    if (!ignoreStatus && f.status !== 'all' && !(f.status === 'open' ? isOpen(l) : l.status === f.status)) return false;
    if (!ignoreBucket && f.bucket !== 'all' && l.bucket !== f.bucket) return false;
    if (f.plant !== 'all' && l.plant !== f.plant && l.fromPlant !== f.plant) return false;
    return !q || [l.mat, l.desc, l.doc, l.po, l.batch, l.id, l.delivery, l.partner, l.partnerName].some(x => has(x, q));
  });
}
/** Inbound deliveries under the same filters (date = expected arrival; ageing = days overdue). */
export function filterInbound(inb, f) {
  const q = (f.q || '').trim().toLowerCase();
  return inb.filter(h => {
    if (!inRange(h.expected, f) || !inFlow(h, f)) return false;
    if (f.status !== 'all' && !(f.status === 'open' ? h.status !== 'Received' : h.status === f.status)) return false;
    if (f.bucket !== 'all' && h.bucket !== f.bucket) return false;
    if (f.plant !== 'all' && h.shipTo !== f.plant && !h.items.some(i => i.plant === f.plant)) return false;
    return !q || [h.doc, h.supplier, h.supplierName, ...h.items.flatMap(i => [i.mat, i.desc, i.po, i.batch])].some(x => has(x, q));
  });
}
/** Open purchase-order lines under the same filters (date = expected delivery; ageing = days overdue; plant = receiving plant). */
export function filterOrders(orders, f) {
  const q = (f.q || '').trim().toLowerCase();
  return orders.filter(o => {
    if (!inRange(o.expected, f) || !inFlow(o, f)) return false;
    if (f.status !== 'all' && f.status !== 'open' && o.status !== f.status) return false;
    if (f.bucket !== 'all' && o.bucket !== f.bucket) return false;
    if (f.plant !== 'all' && o.plant !== f.plant) return false;
    return !q || [o.po, o.supplier, o.supplierName, o.mat, o.desc, o.delivery].some(x => has(x, q));
  });
}
export function orderSummary(orders, cur) {
  const late = orders.filter(o => o.status === 'Overdue');
  return { n: orders.length, value: sumVal(orders, cur), late: late.length, lateValue: sumVal(late, cur), suppliers: new Set(orders.map(o => o.supplier || 'stock transfer')).size,
    oldest: late.length ? Math.max(...late.map(o => o.overdue)) : null };
}
export function orderAgeing(orders, cur) {
  return ['Not yet due', ...BUCKETS].map(b => { const ls = orders.filter(o => o.bucket === b); return { bucket: b, n: ls.length, v: sumVal(ls, cur), ls }; });
}
/** Open order lines grouped by supplier (a stock transfer has none), largest value first. */
export function supplierRows(orders, cur) {
  const m = new Map();
  orders.forEach(o => {
    const k = o.supplier || '—', r = m.get(k) || { key: k, name: o.supplierName || (o.supplier ? 'Supplier ' + o.supplier : 'Stock transfer orders'), n: 0, late: 0, v: 0, oldest: null, ls: [] };
    r.n += 1; r.v += val(o, cur); r.ls.push(o);
    if (o.status === 'Overdue') { r.late += 1; r.oldest = Math.max(r.oldest || 0, o.overdue); }
    m.set(k, r);
  });
  return [...m.values()].sort((a, b) => b.v - a.v);
}
export function sortOrders(orders, k, dir, cur) {
  const key = { po: o => o.po + o.item.padStart(6, '0'), supplier: o => o.supplierName || o.supplier, mat: o => o.mat, qty: o => o.open, val: o => val(o, cur), expected: o => o.expected || '', days: o => (o.overdue == null ? -1e9 : o.overdue), stage: o => o.stage }[k] || (o => o.expected || '');
  return [...orders].sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.po + a.item < b.po + b.item ? -1 : 1); });
}
export const ordersCsv = orders => toCsv(['PO', 'Item', 'Type', 'Supplier', 'Supplier name', 'PO date', 'Material', 'Description', 'Plant', 'Ordered', 'Open', 'Unit', 'Currency', 'Open amount', 'Value USD', 'Value RWF', 'Expected', 'Days overdue', 'Stage', 'Delivery', 'Incoterm', 'Place'],
  orders.map(o => [o.po, o.item, o.kind, o.supplier, o.supplierName, o.date || '', o.mat, o.desc, o.plant, o.qty, o.open, o.uom, o.cur, o.amount, o.usd.toFixed(2), o.rwf, o.expected || '', o.overdue == null ? '' : o.overdue, o.stage, o.delivery, o.incoterm, o.place]));
/** Page numbers to show around the current page: first, last, and two either side, with null for a gap ("…"). */
export function pageWindow(page, pages) {
  const keep = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter(p => p >= 1 && p <= pages));
  const out = []; let prev = 0;
  [...keep].sort((a, b) => a - b).forEach(p => { if (p - prev === 2) out.push(prev + 1); else if (p - prev > 2) out.push(null); out.push(p); prev = p; });
  return out;
}
export const clampPage = (page, total, size) => Math.min(Math.max(1, page), Math.max(1, Math.ceil(total / size)));
export const val = (l, cur) => (cur === 'usd' ? l.usd : l.rwf);
export const sumVal = (ls, cur) => ls.reduce((s, l) => s + val(l, cur), 0);

/** Headline figures of the open shipments. */
export function summary(lots, inb, cur) {
  const open = lots.filter(isOpen), aged = open.filter(l => l.age != null), v = sumVal(open, cur);
  const old = open.filter(l => l.age != null && l.age > 30);
  const waiting = inb.filter(h => h.status !== 'Received'), late = waiting.filter(h => h.status === 'Overdue');
  return { open: open.length, value: v, avg: aged.length ? aged.reduce((s, l) => s + l.age, 0) / aged.length : null, oldest: aged.length ? Math.max(...aged.map(l => l.age)) : null,
    over30: sumVal(old, cur), over30Share: v ? sumVal(old, cur) / v * 100 : 0, undocumented: open.filter(l => l.bucket === NO_DOC).length,
    waiting: waiting.length, late: late.length, lateMax: late.length ? Math.max(...late.map(h => h.overdue)) : null, waitingWeight: waiting.reduce((s, h) => s + h.weight, 0) };
}
/** Open shipments by ageing bucket (all buckets listed, also the empty ones, so the picture does not jump around). */
export function ageingRows(lots, cur) {
  const open = lots.filter(isOpen), all = [...BUCKETS, NO_DOC];
  return all.map(b => { const ls = open.filter(l => l.bucket === b); return { bucket: b, n: ls.length, v: sumVal(ls, cur), qty: ls.reduce((s, l) => s + l.open, 0), lots: ls }; })
    .filter(r => r.n || BUCKETS.includes(r.bucket));
}
export function inboundAgeing(inb) {
  const waiting = inb.filter(h => h.status !== 'Received'), all = ['Not yet due', ...BUCKETS];
  return all.map(b => ({ bucket: b, n: waiting.filter(h => h.bucket === b).length, kg: waiting.filter(h => h.bucket === b).reduce((s, h) => s + h.weight, 0) }));
}
/** Dispatches per month by outcome: still open, received, cancelled. */
export function monthlyFlow(lots) {
  const m = new Map();
  lots.filter(l => l.date).forEach(l => {
    const k = l.date.slice(0, 7), r = m.get(k) || { ym: k, open: 0, received: 0, cancelled: 0, n: 0 };
    r[isOpen(l) ? 'open' : l.status === 'Cancelled' ? 'cancelled' : 'received'] += 1; r.n += 1; m.set(k, r);
  });
  const keys = [...m.keys()].sort();
  if (!keys.length) return [];
  const out = [];                                       // every month between the first and the last dispatch, also the empty ones: a time axis must not skip
  let [y, mo] = keys[0].split('-').map(Number);
  const end = keys[keys.length - 1];
  for (;;) {
    const k = `${y}-${String(mo).padStart(2, '0')}`;
    out.push(m.get(k) || { ym: k, open: 0, received: 0, cancelled: 0, n: 0 });
    if (k >= end) break;
    mo += 1; if (mo > 12) { mo = 1; y += 1; }
  }
  return out;
}
/** From → to: supplier → plant, plant → customer, or plant → plant. */
export function routeRows(lots, cur) {
  const m = new Map();
  lots.forEach(l => {
    const k = `${fromOf(l)}→${toOf(l)}`, r = m.get(k) || { key: k, flow: l.flow, from: fromOf(l), to: toOf(l), n: 0, open: 0, v: 0, qty: 0, ages: [], lots: [] };
    r.n += 1; r.lots.push(l);
    if (isOpen(l)) { r.open += 1; r.v += val(l, cur); r.qty += l.open; if (l.age != null) r.ages.push(l.age); }
    m.set(k, r);
  });
  return [...m.values()].map(r => ({ ...r, avg: r.ages.length ? r.ages.reduce((a, b) => a + b, 0) / r.ages.length : null })).sort((a, b) => b.v - a.v || b.n - a.n);
}
export function sortLots(lots, k, dir, cur) {
  const key = { date: l => l.date || '', doc: l => l.doc, mat: l => l.mat, route: l => fromOf(l) + toOf(l), po: l => l.po || l.delivery || '', qty: l => l.open, val: l => val(l, cur), age: l => (l.age == null ? -1 : l.age), status: l => l.status }[k] || (l => l.date || '');
  return [...lots].sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.id < b.id ? -1 : 1); });
}
export const lotsCsv = lots => toCsv(['Dispatched', 'Document', 'Item', 'Material', 'Description', 'From plant', 'From location', 'To plant', 'PO', 'PO item', 'Batch', 'Quantity dispatched', 'Open quantity', 'Unit', 'Value USD', 'Value RWF', 'Days in transit', 'Ageing', 'Status', 'Direction', 'From', 'To', 'Delivery'],
  lots.map(l => [l.date || '', l.doc, l.item, l.mat, l.desc, l.fromPlant, l.fromLoc, l.plant, l.po, l.poItem, l.batch, l.qty, l.open, l.uom, l.usd.toFixed(2), l.rwf, l.age == null ? '' : l.age, l.bucket, statusLabel(l), flowName(l.flow), fromOf(l), toOf(l), l.delivery || '']));
export const inboundCsv = inb => toCsv(['Delivery', 'Supplier', 'Supplier name', 'Expected', 'Days overdue', 'Status', 'Incoterm', 'Place', 'Material', 'Description', 'Quantity', 'Unit', 'PO', 'Plant'],
  inb.flatMap(h => (h.items.length ? h.items : [{}]).map(i => [h.doc, h.supplier, h.supplierName, h.expected || '', h.overdue == null ? '' : h.overdue, h.status, h.incoterm, h.place, i.mat || '', i.desc || '', i.qty ?? '', i.uom || '', i.po || '', i.plant || ''])));
