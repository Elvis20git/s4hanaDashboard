// The offline-presentation data layer (src/lib/demo): it answers every request the demo UI can make from the pre-computed seed, rejects what it cannot
// answer cleanly, and NEVER touches the network (fetch and XMLHttpRequest are replaced by functions that throw).
// Needs the seed folder written by `python backend/manage.py export_presentation_seed --out prod_presentation/seed`; skipped (and said so) without it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { packSeed } from '../tools/seedPack.mjs';
import { demoRequest, setSeed, dataKey } from '../src/lib/demo/dataLayer.js';
import { buildQuery, presetWindow, pickMonth, monthOptions } from '../src/lib/productionView.js';

const dir = resolve(process.env.DEMO_SEED_DIR || '../prod_presentation/seed');
if (!existsSync(resolve(dir, 'manifest.json'))) { console.log(`demo data layer tests SKIPPED (no seed in ${dir}; run export_presentation_seed first)`); process.exit(0); }

globalThis.fetch = () => { throw new Error('the demo data layer called fetch'); };
globalThis.XMLHttpRequest = function () { throw new Error('the demo data layer used XMLHttpRequest'); };
const seed = packSeed(dir);
setSeed(seed);
const man = seed.manifest, get = (path, opts) => demoRequest(path, opts);
const fails = async (p, status) => assert.rejects(get(p), e => e.status === status, `${p} -> ${status}`);

// ---- session and status
const me = await get('/api/auth/me');
assert.deepEqual(me.user.allowed_dashboards, ['production']);
assert.equal(me.user.role, 'ANALYST');
const status = await get('/api/status');
assert.ok(status.sources.production.available && status.sources.production.lastRefresh);
assert.ok((await get('/api/production/periods')).rows.length >= 12);

// ---- every request the UI can generate (presets, FROM/TO month pairs, scope, granularity) has a payload
const probe = await get('/api/production/data?' + buildQuery({ kind: 'ytd', scope: 'fg', trendG: 'auto' }));         // the very first request: no window yet
assert.ok(probe.hero && probe.window.windowEnd);
const end = probe.window.windowEnd, start = probe.meta.from;
const windows = [];
for (const kind of ['ytd', 'month', 'week', 'today', 'l12', 'all']) windows.push({ kind, ...presetWindow(kind, end, start) });
const months = monthOptions(probe.window.firstMonth, probe.window.currentMonth);
for (let i = 0; i < months.length; i++) for (let j = i; j < months.length; j++) windows.push({ kind: 'custom', ...pickMonth({ from: months[i] + '-01', to: months[i] + '-28' }, 'to', months[j]), from: months[i] + '-01' });
let n = 0;
for (const scope of ['fg', 'B2B', 'B2C']) {
  for (const w of windows) {
    const d = await get('/api/production/data?' + buildQuery({ ...w, scope, trendG: 'auto' }));
    assert.ok(d.window && d.meta && d.rules, JSON.stringify(w));
    assert.equal(d.window.sel.from, w.from, 'the window answered is the window asked');
    n++;
  }
}
assert.equal(n, 3 * (6 + months.length * (months.length + 1) / 2));
for (const g of ['day', 'week', 'month']) {                                                                          // a granularity swaps only the trend
  const base = await get('/api/production/data?' + buildQuery({ kind: 'ytd', ...presetWindow('ytd', end, start), scope: 'fg', trendG: 'auto' }));
  const alt = await get('/api/production/data?' + buildQuery({ kind: 'ytd', ...presetWindow('ytd', end, start), scope: 'fg', trendG: g }));
  assert.deepEqual({ ...alt, trend: 0 }, { ...base, trend: 0 });
  assert.ok(alt.trend && alt.trend.buckets.length >= 1);
}
const dayTrend = (await get('/api/production/data?' + buildQuery({ kind: 'month', ...presetWindow('month', end, start), scope: 'fg', trendG: 'day' }))).trend;
assert.equal(dayTrend.granularity, 'day');

// ---- drills
for (const scope of ['fg', 'B2B', 'B2C']) assert.ok((await get(`/api/production/breakdown/ytd?scope=${scope}`)).total);
for (const ym of months) assert.ok((await get(`/api/production/breakdown/month/${ym}?scope=fg`)).rows);
const order = probe.orders.find(o => o.reported && o.aq > 0), detail = await get('/api/production/breakdown/order/' + order.o);
assert.equal(detail.order.o, order.o);
assert.ok(detail.consumption.length && detail.costDetails.accounts.length);
assert.equal(detail.checks.noOrphans, true);

// ---- what it must refuse, cleanly
await fails('/api/production/data?period=ytd&scope=fg&product=11000011', 400);                                     // filters that cannot be pre-computed
await fails('/api/production/data?period=ytd&scope=fg&order=1000', 400);
await fails('/api/production/data?period=custom&from=2026-02-03&to=2026-02-09&scope=fg', 404);                    // a date range that is not in the grid
await fails('/api/production/breakdown/order/9999999', 404);
await fails('/api/data?source=api', 404);                                                                          // Sales is not in the demo
await assert.rejects(get('/api/auth/logout', { method: 'POST' }), e => e.status === 403);
assert.equal(dataKey('ytd', '', '', 'fg', 'auto'), 'data|ytd|||fg|auto');                                         // the key the backend export writes

// ---- the answer is a copy: a caller that mutates it cannot corrupt the seed
const a = await get('/api/production/data?' + buildQuery({ kind: 'ytd', ...presetWindow('ytd', end, start), scope: 'fg', trendG: 'auto' }));
a.hero = null; a.orders.length = 0;
const b = await get('/api/production/data?' + buildQuery({ kind: 'ytd', ...presetWindow('ytd', end, start), scope: 'fg', trendG: 'auto' }));
assert.ok(b.hero && b.orders.length > 0);
assert.equal(readFileSync(resolve(dir, 'manifest.json'), 'utf8').includes(man.sha256), true);
console.log(`demo data layer tests passed (${n} windows x scopes, ${months.length} months, no network)`);
