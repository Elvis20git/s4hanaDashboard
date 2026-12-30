// Goods in transit presentation helpers: filters, summary, ageing, monthly flow, routes. The backend owns the figures.
import assert from 'node:assert/strict';
import { pageWindow, clampPage, filterOrders, orderSummary, orderAgeing, supplierRows, sortOrders, ordersCsv, presetRange, inRange, filterLots, filterInbound, summary, ageingRows, inboundAgeing, monthlyFlow, routeRows, sortLots, lotsCsv, inboundCsv, FILT, NO_DOC, isOpen, flowRows, flowName, statusLabel } from '../src/lib/transitView.js';

const L = (id, date, o = {}) => ({ id, doc: id, item: '2', date, mat: '21000041', desc: 'Whey', plant: '2002', fromPlant: '2001', fromLoc: '2001', po: '4500000010', poItem: '10', batch: '', qty: 100, open: 0, uom: 'KG', usd: 0, rwf: 0, status: 'Received', age: null, bucket: '', ...o });
const lots = [L('A', '2026-12-12', { status: 'In transit', open: 100, usd: 100, rwf: 150000, age: 2, bucket: '0–7 days' }), L('B', '2026-11-20', { status: 'Part received', open: 40, usd: 40, rwf: 60000, age: 24, bucket: '8–30 days' }),
  L('C', '2026-09-01', { status: 'In transit', open: 20, usd: 20, rwf: 30000, age: 104, bucket: 'Over 60 days', plant: '2001', fromPlant: '2002' }), L('D', '2026-06-01'), L('E', '2026-05-01', { status: 'Cancelled' }),
  L('F', null, { status: 'In transit', open: 5, usd: 5, rwf: 7500, bucket: NO_DOC, mat: '31000186', desc: 'Sugar', fromPlant: '' })];
const inb = [{ doc: '18', supplier: '2000003', supplierName: 'Interfood', expected: '2025-09-03', status: 'Overdue', overdue: 467, bucket: 'Over 60 days', weight: 350000, shipTo: '2001', items: [{ mat: '21000002', desc: 'SMP', po: '45', plant: '2001', qty: 350000, uom: 'KG' }] },
  { doc: '19', supplier: '2000036', supplierName: 'Hexagon', expected: '2026-12-20', status: 'On the way', overdue: -6, bucket: 'Not yet due', weight: 100, shipTo: '2001', items: [] },
  { doc: '17', supplier: '1', supplierName: '', expected: '2025-08-01', status: 'Received', overdue: null, bucket: '', weight: 5, shipTo: '2001', items: [] }];

assert.deepEqual(presetRange('30', '2026-12-14'), ['2026-11-15', '2026-12-14']); assert.deepEqual(presetRange('ytd', '2026-12-14'), ['2026-01-01', '2026-12-14']);
assert.deepEqual(presetRange('12m', '2026-12-14'), ['2025-12-15', '2026-12-14']); assert.deepEqual(presetRange('all', '2026-12-14'), ['', '']); assert.deepEqual(presetRange('90', '2026-03-01'), ['2025-12-02', '2026-03-01']);
assert.ok(inRange('2026-05-01', { from: '', to: '' })); assert.ok(inRange(null, FILT)); assert.ok(!inRange(null, { from: '2026-01-01', to: '' })); assert.ok(!inRange('2025-12-31', { from: '2026-01-01', to: '' })); assert.ok(inRange('2026-01-01', { from: '2026-01-01', to: '2026-01-01' }));

const ids = (ls) => ls.map(l => l.id).join('');
assert.equal(ids(filterLots(lots, FILT)), 'ABCF');                                                  // default: open now
assert.equal(ids(filterLots(lots, { ...FILT, status: 'all' })), 'ABCDEF'); assert.equal(ids(filterLots(lots, { ...FILT, status: 'Cancelled' })), 'E'); assert.equal(ids(filterLots(lots, { ...FILT, status: 'Received' })), 'D');
assert.equal(ids(filterLots(lots, { ...FILT, status: 'all', from: '2026-11-01', to: '2026-12-31' })), 'AB');       // an undated shipment is outside any date range
assert.equal(ids(filterLots(lots, { ...FILT, bucket: 'Over 60 days' })), 'C'); assert.equal(ids(filterLots(lots, { ...FILT, bucket: NO_DOC })), 'F');
assert.equal(ids(filterLots(lots, { ...FILT, plant: '2001' })), 'ABC');                                            // matches the receiving or the sending plant
assert.equal(ids(filterLots(lots, { ...FILT, q: 'sugar' })), 'F'); assert.equal(ids(filterLots(lots, { ...FILT, status: 'all', q: '4500000010' })), 'ABCDEF');
assert.equal(ids(filterLots(lots, { ...FILT, bucket: '0–7 days' }, { ignoreBucket: true, ignoreStatus: true })), 'ABCDEF');

assert.deepEqual(filterInbound(inb, FILT).map(h => h.doc), ['18', '19']); assert.deepEqual(filterInbound(inb, { ...FILT, status: 'Overdue' }).map(h => h.doc), ['18']);
assert.deepEqual(filterInbound(inb, { ...FILT, status: 'all', from: '2026-01-01' }).map(h => h.doc), ['19']); assert.deepEqual(filterInbound(inb, { ...FILT, q: 'interfood' }).map(h => h.doc), ['18']);
assert.deepEqual(filterInbound(inb, { ...FILT, bucket: 'Not yet due' }).map(h => h.doc), ['19']); assert.deepEqual(filterInbound(inb, { ...FILT, status: 'In transit' }), []);

const s = summary(filterLots(lots, FILT), filterInbound(inb, FILT), 'usd');
assert.equal(s.open, 4); assert.equal(s.value, 165); assert.equal(s.oldest, 104); assert.equal(Math.round(s.avg * 10) / 10, 43.3); assert.equal(s.over30, 20); assert.equal(s.undocumented, 1);
assert.deepEqual([s.waiting, s.late, s.lateMax], [2, 1, 467]);
assert.equal(summary([], [], 'rwf').avg, null);

const ag = ageingRows(lots, 'usd');
assert.deepEqual(ag.map(r => [r.bucket, r.n, r.v]), [['0–7 days', 1, 100], ['8–30 days', 1, 40], ['31–60 days', 0, 0], ['Over 60 days', 1, 20], [NO_DOC, 1, 5]]);
assert.equal(ag.reduce((x, r) => x + r.v, 0), s.value);                                                      // ageing adds up to the headline
assert.deepEqual(inboundAgeing(inb).map(r => [r.bucket, r.n]), [['Not yet due', 1], ['0–7 days', 0], ['8–30 days', 0], ['31–60 days', 0], ['Over 60 days', 1]]);
assert.deepEqual(monthlyFlow(lots).map(r => [r.ym, r.open, r.received, r.cancelled]), [['2026-05', 0, 0, 1], ['2026-06', 0, 1, 0], ['2026-07', 0, 0, 0], ['2026-08', 0, 0, 0], ['2026-09', 1, 0, 0], ['2026-10', 0, 0, 0], ['2026-11', 1, 0, 0], ['2026-12', 1, 0, 0]]);
const rt = routeRows(lots, 'usd'); assert.deepEqual(rt.map(r => [r.key, r.n, r.open, r.v]), [['2001→2002', 4, 2, 140], ['2002→2001', 1, 1, 20], ['?→2002', 1, 1, 5]].sort((a, b) => b[3] - a[3]));
assert.equal(rt[0].avg, 13);
assert.equal(ids(sortLots(lots, 'val', -1, 'usd')).slice(0, 3), 'ABC'); assert.equal(sortLots(lots, 'date', 1, 'usd')[0].id, 'F');
assert.ok(isOpen(lots[1]) && !isOpen(lots[3]));
assert.ok(lotsCsv([lots[0]]).split('\n')[1].startsWith('2026-12-12,A,2,21000041,Whey,2001,2001,2002,4500000010,10,,100,100,KG,100.00,150000,2,0–7 days,In transit'));
assert.ok(inboundCsv([inb[0]]).split('\n')[1].startsWith('18,2000003,Interfood,2025-09-03,467,Overdue'));
const O = (po, o = {}) => ({ po, item: '10', kind: 'Supplier order', supplier: '2000003', supplierName: 'Interfood', mat: '21000002', desc: 'SMP', plant: '2001', qty: 100, open: 100, uom: 'KG', cur: 'USD', amount: 100, usd: 100, rwf: 140000, expected: '2026-12-10', overdue: 4, status: 'Overdue', stage: 'On order', delivery: '', bucket: '0–7 days', date: '2026-10-01', ...o });
const ords = [O('A'), O('B', { expected: '2026-12-30', overdue: -16, status: 'On order', bucket: 'Not yet due', usd: 50, rwf: 70000, supplier: '2000004', supplierName: 'Hexagon' }),
  O('C', { expected: '2026-03-01', overdue: 288, bucket: 'Over 60 days', usd: 400, rwf: 560000, plant: '2002' }), O('D', { supplier: '', supplierName: '', kind: 'Stock transfer', usd: 10, rwf: 14000, delivery: '180', stage: 'Delivery created', status: 'On the way', expected: '2026-12-20', overdue: -6, bucket: 'Not yet due' })];
const oi = x => x.map(o => o.po).join('');
assert.equal(oi(filterOrders(ords, FILT)), 'ABCD'); assert.equal(oi(filterOrders(ords, { ...FILT, status: 'Overdue' })), 'AC'); assert.equal(oi(filterOrders(ords, { ...FILT, status: 'On order' })), 'B'); assert.equal(oi(filterOrders(ords, { ...FILT, status: 'On the way' })), 'D');
assert.equal(oi(filterOrders(ords, { ...FILT, status: 'In transit' })), ''); assert.equal(oi(filterOrders(ords, { ...FILT, from: '2026-12-01', to: '2026-12-31' })), 'ABD'); assert.equal(oi(filterOrders(ords, { ...FILT, bucket: 'Over 60 days' })), 'C');
assert.equal(oi(filterOrders(ords, { ...FILT, plant: '2002' })), 'C'); assert.equal(oi(filterOrders(ords, { ...FILT, q: 'hexagon' })), 'B'); assert.equal(oi(filterOrders(ords, { ...FILT, q: '180' })), 'D');
const os = orderSummary(ords, 'usd'); assert.deepEqual([os.n, os.value, os.late, os.lateValue, os.oldest, os.suppliers], [4, 560, 2, 500, 288, 3]);
assert.deepEqual(orderAgeing(ords, 'usd').map(r => [r.bucket, r.n, r.v]), [['Not yet due', 2, 60], ['0–7 days', 1, 100], ['8–30 days', 0, 0], ['31–60 days', 0, 0], ['Over 60 days', 1, 400]]);
assert.equal(orderAgeing(ords, 'usd').reduce((x, r) => x + r.v, 0), os.value);                        // ageing adds up to the headline
const sr = supplierRows(ords, 'usd'); assert.deepEqual(sr.map(r => [r.name, r.n, r.late, r.v]), [['Interfood', 2, 2, 500], ['Hexagon', 1, 0, 50], ['Stock transfer orders', 1, 0, 10]]); assert.equal(sr[0].oldest, 288);
assert.equal(oi(sortOrders(ords, 'val', -1, 'usd')), 'CABD'); assert.equal(oi(sortOrders(ords, 'expected', 1, 'usd')), 'CADB'); assert.equal(oi(sortOrders(ords, 'days', -1, 'usd')), 'CAD' + 'B');
assert.ok(ordersCsv([ords[0]]).split('\n')[1].startsWith('A,10,Supplier order,2000003,Interfood,2026-10-01,21000002,SMP,2001,100,100,KG,USD,100,100.00,140000,2026-12-10,4,On order'));
assert.deepEqual(pageWindow(1, 1), [1]); assert.deepEqual(pageWindow(1, 5), [1, 2, 3, 4, 5]); assert.deepEqual(pageWindow(1, 20), [1, 2, 3, null, 20]); assert.deepEqual(pageWindow(10, 20), [1, null, 8, 9, 10, 11, 12, null, 20]); assert.deepEqual(pageWindow(20, 20), [1, null, 18, 19, 20]);
assert.equal(clampPage(5, 30, 10), 3); assert.equal(clampPage(0, 30, 10), 1); assert.equal(clampPage(2, 0, 10), 1); assert.equal(clampPage(3, 21, 10), 3);
// direction: purchases, sales, transfers between plants
const dl = [L('P', '2026-12-10', { flow: 'in', status: 'In transit', open: 1, usd: 10, from: 'Interfood', to: '2001' }),
  L('S', '2026-12-11', { flow: 'out', status: 'In transit', open: 1, usd: 7, from: '2001', to: 'Kigali Dairy', delivery: '80000100' }),
  L('T', '2026-12-12', { flow: 'transfer', status: 'Received', from: '2001', to: '2002' })];
assert.equal(ids(filterLots(dl, FILT)), 'PS'); assert.equal(ids(filterLots(dl, { ...FILT, flow: 'out' })), 'S'); assert.equal(ids(filterLots(dl, { ...FILT, q: '80000100' })), 'S');
assert.deepEqual(flowRows(dl, 'usd').map(r => [r.flow, r.n, r.v]), [['in', 1, 10], ['out', 1, 7], ['transfer', 0, 0]]);
assert.equal(statusLabel({ flow: 'out', status: 'Received' }), 'Delivered'); assert.equal(statusLabel(dl[2]), 'Received'); assert.equal(flowName('out'), 'Sales');
assert.deepEqual(routeRows(dl, 'usd').map(r => r.key), ['Interfood→2001', '2001→Kigali Dairy', '2001→2002']);
assert.deepEqual(filterOrders([O('A', { flow: 'in' }), O('D', { flow: 'transfer' })], { ...FILT, flow: 'out' }), []);
console.log('transit helpers: ALL CHECKS PASSED');
