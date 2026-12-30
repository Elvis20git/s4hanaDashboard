// Inventory presentation helpers: money formats, filtering, search, sorting, change vs previous snapshot, CSV. The backend owns every figure.
import assert from 'node:assert/strict';
import { big, full, qn, qtyBy, fp, share, sumQty, sumVal, filterMats, isNarrowed, sortMats, change, matCsv, locOf, matId, fDay, fStamp, ymName, groupLines, ageTone, plantOf, monthEnd, prevMonthEnd, clampDate, yearsBetween, monthEnabled, pickMonthDate, pickYearDate, glRows, selection, glLabel, glCsv, NO_GL } from '../src/lib/inventoryView.js';

assert.equal(big(7069624.82, 'usd'), '$7.07M'); assert.equal(big(5400, 'usd'), '$5.4K'); assert.equal(big(12, 'usd'), '$12');
assert.equal(big(10449965797, 'rwf'), 'RWF 10.45B'); assert.equal(big(2500000, 'rwf'), 'RWF 2.5M');
assert.equal(full(1234.5, 'usd'), '$1,234.50'); assert.equal(full(1234567, 'rwf'), 'RWF 1,234,567');
assert.equal(qn(2071), '2,071'); assert.equal(qn(1.5), '1.50'); assert.equal(qn(150.5), '151');
assert.equal(qtyBy([{ uom: 'KG', qty: 1000 }, { uom: 'PC', qty: 5 }]), '1,000 KG + 5 PC');
assert.equal(fp(0.04), '<0.1%'); assert.equal(fp(12.345), '12.3%'); assert.equal(fp(0), '0.0%'); assert.equal(share(5, 0), 0);
assert.equal(fDay('2026-11-30'), '30 Nov 2026');

const L = (plant, sloc, batch, usd) => ({ plant, sloc, slocd: sloc ? 'Whs' : '', batch, st: 'Unrestricted', qty: 1, rwf: usd * 1500, usd });
const mats = [
  { cat: 'RM', mat: '21000001', desc: 'Maize', grp: 'Grains', mt: 'ROH', uom: 'KG', qty: 100, usd: 50, rwf: 75000, lines: [L('2001', '4001', 'B1', 30), L('2002', '4002', 'B2', 20)] },
  { cat: 'SPR', mat: '41002595', desc: 'Motor 0.37kW', grp: 'Maintenance parts', mt: 'ERSA', uom: 'PC', qty: 2, usd: 900, rwf: 1350000, lines: [L('2001', '4001', '', 900)] },
  { cat: 'SPR', mat: '41002596', desc: 'O-ring', grp: 'Maintenance parts', mt: 'ERSA', uom: 'PC', qty: 12, usd: 10, rwf: 15000, lines: [L('2001', '', '', 10)] },
];
assert.deepEqual(sumQty(mats), [{ uom: 'KG', qty: 100 }, { uom: 'PC', qty: 14 }]);   // never summed across units
assert.equal(sumVal(mats, 'usd'), 960);
assert.equal(filterMats(mats, { cat: 'SPR' }).length, 2);
assert.equal(filterMats(mats, { q: 'motor' }).length, 1); assert.equal(filterMats(mats, { q: '4100259' }).length, 2);   // code or description
assert.equal(filterMats(mats, { q: 'b2' }).length, 1);                                                                  // batch
assert.equal(filterMats(mats, { plant: '2002' }).length, 1); assert.equal(filterMats(mats, { loc: '4001 Whs' }).length, 2);
assert.equal(filterMats(mats, { loc: '(no storage location)' }).length, 1);
assert.equal(filterMats(mats, { cat: 'all', grp: 'Grains', loc: 'all', plant: 'all', q: '  ' }).length, 1);
assert.equal(isNarrowed({ cat: 'RM', grp: 'all', q: '' }), false); assert.equal(isNarrowed({ q: 'x' }), true); assert.equal(isNarrowed({ plant: '2001' }), true);
assert.deepEqual(sortMats(mats, 'val', -1, 'usd').map(m => m.mat), ['41002595', '21000001', '41002596']);
assert.deepEqual(sortMats(mats, 'desc', 1, 'usd').map(m => m.mat), ['41002595', '21000001', '41002596'].sort((a, b) => mats.find(m => m.mat === a).desc.localeCompare(mats.find(m => m.mat === b).desc)));
assert.deepEqual(sortMats(mats, 'cat', 1, 'rwf').map(m => m.cat), ['RM', 'SPR', 'SPR']);
assert.equal(matId(mats[0]), 'RM|21000001|KG'); assert.equal(locOf(mats[2].lines[0]), '(no storage location)');

assert.equal(change(110, 100).text, '▲ +10.0%'); assert.equal(change(90, 100).text, '▼ -10.0%'); assert.equal(change(100, 100).tone, 'flat');
assert.equal(change(5, 0), null); assert.equal(change(5, null), null);

const csv = matCsv([mats[0]], 960).split('\n');
assert.equal(csv.length, 2); assert.ok(csv[0].startsWith('Category,GL account,Material,Description')); assert.ok(csv[1].startsWith('Raw materials,,21000001,Maize,Grains,ROH,100,KG,75000,50.00,'));
// drill tree: plant -> storage location -> lines, every level with its own subtotal that adds up to the material
const g = groupLines([L('2001', '4001', 'B1', 30), L('2001', '4001', 'B2', 20), L('2002', '', '', 5), L('2001', '4002', 'B3', 10)], 'usd');
assert.deepEqual(g.map(p => [p.plant, p.val]), [['2001', 60], ['2002', 5]]);
assert.deepEqual(g[0].locs.map(x => [x.loc, x.val, x.lines.length]), [['4001 Whs', 50, 2], ['4002 Whs', 10, 1]]);
assert.equal(g.reduce((s, p) => s + p.locs.reduce((t, x) => t + x.val, 0), 0), 65); assert.equal(g[1].locs[0].loc, '(no storage location)');
assert.equal(locOf({ sloc: '2006', slocd: '', plant: '2001' }), '2006'); assert.equal(plantOf({ plant: '2001', plantName: 'Kigali' }), 'Plant 2001 · Kigali'); assert.equal(plantOf({ plant: '2001' }), 'Plant 2001');
// Kigali is UTC+2: a read at 22:30 UTC is already the next day in Kigali
assert.equal(fStamp('2026-12-14T07:12:00Z'), '14 Dec 2026, 09:12 (Kigali)'); assert.equal(fStamp('2026-12-13T22:30:00Z'), '14 Dec 2026, 00:30 (Kigali)'); assert.equal(fStamp(null), '—');
assert.equal(ymName('2026-11'), 'Nov 2026');
assert.equal(ageTone(3), 'final'); assert.equal(ageTone(20), 'provisional'); assert.equal(ageTone(90), 'bad'); assert.equal(ageTone(null), 'none');
// GL accounts: the same filters as the table, totals always equal the selection, ledger balance only for the whole stock
const gm = [{ ...mats[0], gl: '13100000', vc: '3000' }, { ...mats[1], gl: '13601010', vc: '3040' }, { ...mats[2], gl: '13601010', vc: '3040' }, { cat: 'OTH', mat: '71000005', desc: 'Foil', grp: 'Tolling', mt: 'UNBW', uom: 'PC', qty: 5, usd: 0, rwf: 0, gl: '', vc: '', lines: [] }];
const bal = { 13100000: 75000, 13601010: 1365000 };
let r = glRows(gm, 'usd', bal);
assert.deepEqual(r.map(x => [x.acct, x.n, x.val]), [['13100000', 1, 50], ['13601010', 2, 910], ['', 1, 0]].sort((a, b) => (a[0] === '') - (b[0] === '') || b[2] - a[2]));   // no-account row always last
assert.equal(r.reduce((s, x) => s + x.val, 0), sumVal(gm, 'usd'));
assert.deepEqual(r.map(x => x.diff), [0, 0, null]); assert.equal(glRows(gm, 'usd', null)[0].balance, null);          // filtered: no balance, no difference
assert.deepEqual(r[0].cats.map(x => x.k), ['SPR']); assert.deepEqual(r[0].classes, ['3040']); assert.equal(r[0].acct, '13601010');
const sel = selection(gm, { cat: 'SPR', grp: 'all', loc: 'all', plant: 'all', q: '' });
assert.deepEqual(glRows(sel, 'usd').map(x => x.acct), ['13601010']); assert.equal(glRows(selection(gm, { cat: 'all', q: 'motor' }), 'rwf')[0].val, 1350000);
assert.equal(glLabel('13100000', { 13100000: 'Raw materials' }), '13100000 · Raw materials'); assert.equal(glLabel('', {}), NO_GL);
assert.ok(glCsv(r).split('\n')[1].startsWith('13601010,3040,2,910.00,1365000,1365000,0'));
assert.ok(matCsv([gm[0]], 960).split('\n')[1].startsWith('Raw materials,13100000,21000001'));
// reporting date pickers: Year / Month jump to a month-end kept inside the saved range
assert.equal(monthEnd('2026', 2), '2026-02-28'); assert.equal(monthEnd('2028', 2), '2028-02-29'); assert.equal(monthEnd('2026', 12), '2026-12-31'); assert.equal(monthEnd('2026', 4), '2026-04-30');
assert.equal(clampDate('2026-01-01', '2026-10-31', '2026-12-14'), '2026-10-31'); assert.equal(clampDate('2027-01-01', '2026-10-31', '2026-12-14'), '2026-12-14'); assert.equal(clampDate('2026-11-05', '2026-10-31', '2026-12-14'), '2026-11-05');
assert.deepEqual(yearsBetween('2025-11-30', '2026-12-14'), ['2025', '2026']); assert.deepEqual(yearsBetween('2026-12-14', '2026-12-14'), ['2026']);
assert.equal(monthEnabled('2026', 11, '2026-10-31', '2026-12-14'), true); assert.equal(monthEnabled('2026', 9, '2026-10-31', '2026-12-14'), false); assert.equal(monthEnabled('2026', 12, '2026-10-31', '2026-12-14'), true); assert.equal(monthEnabled('2027', 1, '2026-10-31', '2026-12-14'), false);
assert.equal(pickMonthDate('2026', 11, '2026-10-31', '2026-12-14'), '2026-11-30'); assert.equal(pickMonthDate('2026', 12, '2026-10-31', '2026-12-14'), '2026-12-14');   // current month: the latest read, not a future day
assert.equal(pickYearDate('2025', 12, '2025-11-30', '2026-12-14'), '2025-12-31'); assert.equal(pickYearDate('2025', 3, '2025-11-30', '2026-12-14'), '2025-11-30');       // year has no March: nearest covered month
assert.equal(pickYearDate('2026', 12, '2025-11-30', '2026-12-14'), '2026-12-14');
assert.equal(prevMonthEnd('2026-12-14', '2025-07-01'), '2026-11-30'); assert.equal(prevMonthEnd('2026-01-10', '2025-07-01'), '2025-12-31'); assert.equal(prevMonthEnd('2025-07-31', '2025-07-01'), null); assert.equal(prevMonthEnd('2025-08-01', '2025-07-01'), '2025-07-31');
console.log('inventory helpers: ALL CHECKS PASSED');
