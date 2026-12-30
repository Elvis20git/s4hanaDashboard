// AR / AP aging presentation helpers: money formats, key-date presets, filters, search, sort, chips, CSV. The backend owns every figure.
import assert from 'node:assert/strict';
import { mc, mf, mn, pc, qn, dueText, presets, clampKey, addDays, monthEnd, filterParties, sortParties, filterItems, sortItems, chips, isNarrowed, queryOf, FILTERS0, csv, barPct, flagged, sumBy, BUCKETS, esc } from '../src/lib/agingView.js';

// money: signed, never "-$0", never NaN
assert.equal(mc(2337253.01, 'usd'), '$2.34M'); assert.equal(mc(-1755007.65, 'usd'), '−$1.76M'); assert.equal(mc(0, 'usd'), '$0'); assert.equal(mc(-0.001, 'usd'), '$0');
assert.equal(mc(1310000000, 'rwf'), 'RWF 1.31B'); assert.equal(mc(-2500000, 'rwf'), '−RWF 2.5M'); assert.equal(mc(null, 'usd'), '—'); assert.equal(mc(NaN, 'rwf'), '—');
assert.equal(mf(-1234.5, 'usd'), '−$1,234.50'); assert.equal(mf(1234567, 'rwf'), 'RWF 1,234,567'); assert.equal(mf(undefined, 'usd'), '—');
assert.equal(mn(-76854.71, 'usd'), '−76,854.71'); assert.equal(mn(1500, 'rwf'), '1,500'); assert.equal(mn(0, 'usd'), '0.00');
assert.equal(pc(null), '—'); assert.equal(pc(25.04), '25.0%'); assert.equal(qn(1234.6), '1,235'); assert.equal(qn(null), '—');
assert.equal(esc('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;');

// due text
assert.equal(dueText(null), 'No due date'); assert.equal(dueText(0), 'Due today'); assert.equal(dueText(1), '1 day overdue'); assert.equal(dueText(91), '91 days overdue');
assert.equal(dueText(-1), 'Due in 1 day'); assert.equal(dueText(-30), 'Due in 30 days');

// six categories, in the backend's order, "1–30 days" (not "0–30")
assert.deepEqual(BUCKETS.map(b => b.k), ['notdue', 'd1_30', 'd31_60', 'd61_90', 'd90p', 'nodue']);
assert.equal(BUCKETS[1].label, '1–30 days');

// key-date presets: Today first, then the month-ends before it, none before the first posting, none in the future
assert.equal(monthEnd(2026, 2), '2026-02-28'); assert.equal(monthEnd(2028, 2), '2028-02-29'); assert.equal(monthEnd(2026, 12), '2026-12-31');
assert.equal(addDays('2026-11-12', 30), '2026-12-12'); assert.equal(addDays('2026-12-31', 1), '2027-01-01'); assert.equal(addDays('2026-03-01', -1), '2026-02-28');
const ps = presets('2026-12-24', '2025-07-01');
assert.equal(ps[0].k, 'today'); assert.equal(ps[0].date, '2026-12-24');
assert.equal(ps[1].label, 'Last month-end'); assert.equal(ps[1].date, '2026-11-30'); assert.equal(ps[2].date, '2026-10-31');
assert.ok(ps.every(p => p.date >= '2025-07-01' && p.date <= '2026-12-24'));
assert.equal(presets('2026-01-10', '2025-07-01')[1].date, '2025-12-31');                                  // across the year boundary
assert.equal(presets('2025-07-15', '2025-07-01').length, 1);                                              // nothing before the first posting
assert.equal(presets('2026-12-24', '2026-12-01').length, 1);
assert.equal(clampKey('2027-01-01', '2025-07-01', '2026-12-24'), '2026-12-24'); assert.equal(clampKey('2020-01-01', '2025-07-01', '2026-12-24'), '2025-07-01'); assert.equal(clampKey('', 'a', 'b'), 'b');

// filters
assert.equal(isNarrowed(FILTERS0), false); assert.equal(isNarrowed({ ...FILTERS0, view: 'AR' }), true); assert.equal(isNarrowed({ ...FILTERS0, year: '2026' }), true);
assert.equal(queryOf({ key: '2026-11-12', cur: 'usd', filters: FILTERS0 }), 'key=2026-11-12&cur=usd');
assert.equal(queryOf({ key: null, cur: 'rwf', filters: { ...FILTERS0, view: 'AP', bucket: 'd90p' } }), 'cur=rwf&view=AP&bucket=d90p');
const opts = { customers: [{ id: '1000001', name: 'NCDA' }], suppliers: [] };
assert.deepEqual(chips({ ...FILTERS0, view: 'AR', customer: '1000001', due: 'overdue' }, opts), [['view', 'View: Receivables'], ['customer', 'Customer: 1000001 · NCDA'], ['due', 'Status: Overdue']]);
assert.deepEqual(chips(FILTERS0, opts), []);

// parties: search by number or name, sort by any column, ties broken by id
const P = (id, name, total, overdue, n, maxDays, d90 = 0) => ({ id, name, total, overdue, n, maxDays, b: { d90p: [d90, d90 ? 1 : 0] } });
const ps2 = [P('2', 'Beta Ltd', 50, 10, 2, 40), P('1', 'Alpha', -20, 0, 1, null), P('3', 'gamma', 50, 5, 3, 91, 30)];
assert.deepEqual(filterParties(ps2, 'alp').map(p => p.id), ['1']); assert.deepEqual(filterParties(ps2, '3').map(p => p.id), ['3']); assert.equal(filterParties(ps2, '  ').length, 3);
assert.deepEqual(sortParties(ps2, 'total', -1).map(p => p.id), ['2', '3', '1']); assert.deepEqual(sortParties(ps2, 'name', 1).map(p => p.id), ['1', '2', '3']);
assert.deepEqual(sortParties(ps2, 'maxDays', -1).map(p => p.id), ['3', '2', '1']);
assert.equal(sortParties(ps2, 'd90p', -1)[0].id, '3');

// items
const I = (i, doc, p, pn, a, t, dy, usd, po = '2026-10-01', du = null) => ({ i, doc, p, pn, a, t, dy, usd, rwf: usd * 1500, po, du, gl: '12100000', b: 'notdue', q: dy > 60 ? ['older365'] : [] });
const its = [I(0, '100', '1000001', 'NCDA', 'ref-A', 'RV', 12, 500), I(1, '200', '1000002', 'Other', '', 'DZ', null, -40), I(2, '300', '1000001', 'NCDA', 'ref-B', 'RV', 95, 10)];
assert.deepEqual(filterItems(its, 'ncda').map(i => i.i), [0, 2]); assert.deepEqual(filterItems(its, 'ref-b').map(i => i.i), [2]); assert.deepEqual(filterItems(its, 'dz').map(i => i.i), [1]);
assert.deepEqual(sortItems(its, 'amt', -1, 'usd').map(i => i.i), [0, 2, 1]); assert.deepEqual(sortItems(its, 'dy', -1, 'usd').map(i => i.i), [2, 0, 1]);   // no due date sorts last when descending
assert.deepEqual(sortItems(its, 'amt', 1, 'rwf').map(i => i.i), [1, 2, 0]);
assert.deepEqual(flagged(its, 'older365').map(i => i.i), [2]); assert.equal(sumBy(its, 'usd'), 470);

// CSV: quoted commas, quotes and line breaks; empty -> ''
assert.equal(csv([]), '');
assert.equal(csv([{ a: 'x,y', b: 'say "hi"', c: 'l1\nl2', d: null, e: 5 }]), 'a,b,c,d,e\n"x,y","say ""hi""","l1\nl2",,5');
assert.equal(barPct(50, 100), 50); assert.equal(barPct(-150, 100), 100); assert.equal(barPct(5, 0), 0);
console.log('aging.test.mjs: ok');
