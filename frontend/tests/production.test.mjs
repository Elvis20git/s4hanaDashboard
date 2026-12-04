// Production presentation helpers: formatting, period codes, the query string, hero tiles. No business rule is tested here (the backend owns them).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  allPeriodCodes, ymToCode, codeToYm, fQty, fQtyU, fQtyCompact, fMoney, fPer, fPct, achTone, change, deltaView, bucketLabel, buildQuery, heroTiles,
  searchOrders, sortRows, byIds, toCsv, buildProdStatus, presetWindow, ymWindow, windowLabel, STATUS_NAME, flagTip, flagMarkHtml, buildProdCompliance, heroHeadline, PERIOD_KINDS, fDateTime, monthsNewestFirst, monthEnd, monthOptions, pickMonth,
} from '../src/lib/productionView.js';

// period codes
assert.equal(ymToCode('2026-09'), '09.2026'); assert.equal(codeToYm('09.2026'), '2026-09');
assert.deepEqual(allPeriodCodes('2025-11', '2026-02'), ['11.2025', '12.2025', '01.2026', '02.2026']);
assert.equal(allPeriodCodes('2025-07', '2026-11').length, 17);

// quantities: SAP gives KG, the UI shows MT (Ã·1000) or KG
assert.equal(fQty(1234567, 'MT'), '1,234.6'); assert.equal(fQty(1234567, 'KG'), '1,234,567');
assert.equal(fQtyU(2500, 'MT'), '2.5 MT'); assert.equal(fQty(null, 'MT'), 'â€”');
assert.equal(fQtyCompact(2_400_000, 'MT'), '2,400'); assert.equal(fQtyCompact(3_000_000_000, 'KG'), '3000.0M');
assert.equal(fMoney(2662998), '$2.66M'); assert.equal(fMoney(null), 'â€”');
assert.equal(fPer(1368080, 1000000, 'MT'), '$1,368'); assert.equal(fPer(1368080, 1000000, 'KG'), '$1.37'); assert.equal(fPer(5, 0, 'MT'), 'â€”');
assert.equal(fPct(93.766), '93.8%'); assert.equal(fPct(null), 'â€”');
assert.equal(achTone(96), 'final'); assert.equal(achTone(85), 'provisional'); assert.equal(achTone(50), 'bad'); assert.equal(achTone(null), 'none');

// comparison %: hidden (null) when there is nothing to compare, never shown as zero
assert.equal(change(110, 100), 10); assert.equal(change(5, 0), null); assert.equal(change(5, null), null);
assert.deepEqual(deltaView(110, 100, 'previous month'), { tone: 'up', text: '+10.0% vs previous month' });
assert.deepEqual(deltaView(90, 100, 'previous month'), { tone: 'down', text: '-10.0% vs previous month' });
assert.equal(deltaView(1, null, 'x'), null);

// chart labels
assert.equal(bucketLabel({ k: '2026-09' }, 'month'), 'Sep'); assert.equal(bucketLabel({ k: '2026-09' }, 'month', true), 'Sep 2026');
assert.equal(bucketLabel({ k: '2026-09-07' }, 'week'), 'Wk 7 Sep'); assert.equal(bucketLabel({ k: '2026-09-07' }, 'day', true), '7 Sep 2026');

// windows: the prototype's presets, relative to the last REPORTED day (here the last day of the latest closed period)
assert.deepEqual(presetWindow('today', '2026-10-31', '2025-07-01'), { from: '2026-10-31', to: '2026-10-31' });
assert.deepEqual(presetWindow('week', '2026-10-31', '2025-07-01'), { from: '2026-10-26', to: '2026-10-31' });   // Monday to the reported day
assert.deepEqual(presetWindow('month', '2026-10-31', '2025-07-01'), { from: '2026-10-01', to: '2026-10-31' });
assert.deepEqual(presetWindow('ytd', '2026-10-31', '2025-07-01'), { from: '2026-01-01', to: '2026-10-31' });
assert.deepEqual(presetWindow('l12', '2026-10-31', '2025-07-01'), { from: '2025-11-01', to: '2026-10-31' });
assert.deepEqual(presetWindow('all', '2026-10-31', '2025-07-01'), { from: '2025-07-01', to: '2026-10-31' });
assert.deepEqual(ymWindow('2026', 'all'), { from: '2026-01-01', to: '2026-12-31' });
assert.deepEqual(ymWindow('2026', '8'), { from: '2026-09-01', to: '2026-09-30' });                              // month selector is 0-based
assert.equal(windowLabel('ytd', '2026-01-01', '2026-10-31'), 'Year to date 2026'); assert.equal(windowLabel('ym', '2026-09-01', '2026-09-30'), 'Sep 2026');
assert.equal(windowLabel('ym', '2026-01-01', '2026-12-31', '2026'), 'Full year 2026'); assert.equal(windowLabel('today', '2026-10-31', '2026-10-31'), 'Today Â· 31 Oct 2026');

// the request the page sends
assert.equal(buildQuery({ from: '2026-01-01', to: '2026-10-31', kind: 'ytd', scope: 'B2C', product: 'all', category: 'WFP', status: 'all', order: '', trendG: 'auto' }),
  'from=2026-01-01&to=2026-10-31&period=ytd&scope=B2C&category=WFP&gran=auto');

// hero (the Sales logic): the sub-cards read hero.latestMonth, the headline reads hero.selection (both built by the backend; nothing is computed here)
const fig = (o = {}) => ({ plan: 26_000_000, act: 30_000_000, value: 42000, costed: 2, noCost: 1, orders: 4, producing: 3, achievement: 115.4,
  byChannel: { B2B: { act: 20_000_000, value: 41000 }, B2C: { act: 10_000_000, value: 1000 } }, target: { orders: 0 }, ids: { act: ['1', '2'], plan: ['1'], orders: ['1', '2'] }, ...o });
const block = (o = {}) => ({ from: '2026-10-01', to: '2026-10-31', label: 'OCT 2026', text: 'Oct 2026', figures: fig(),
  comparison: { from: '2026-09-01', to: '2026-09-30', label: 'previous month', kind: 'ym', available: true, figures: fig({ plan: 20_000_000, achievement: 100, value: 40000, act: 20_000_000 }) }, ...o });
const ytdBlock = (o = {}) => block({ from: '2026-01-01', to: '2026-10-31', label: 'JANâ€“OCT', text: 'Janâ€“Oct 2026',
  figures: fig({ act: 10_506_900_000 / 1000, byChannel: { B2B: { act: 6_000_000, value: 1 }, B2C: { act: 4_506_900, value: 1 } } }),
  comparison: { from: '2025-01-01', to: '2025-10-31', label: 'same period last year', kind: 'ytd', available: true, figures: fig({ act: 5_253_450 }) }, ...o });
const payload = (o = {}) => ({ hero: { selection: ytdBlock(), latestMonth: block(), sameRange: false }, window: { sel: { from: '2026-10-01', to: '2026-11-30' } }, meta: {}, ...o });
const tiles = heroTiles(payload(), 'MT');
assert.deepEqual(tiles.map(t => t.k), ['plan', 'ach', 'val', 'ord']);
assert.deepEqual(tiles.map(t => t.label), ['Planned production (OCT 2026)', 'Production achievement (OCT 2026)', 'Actual production cost (OCT 2026)', 'Process orders (OCT 2026)']);   // the label comes from the block
assert.equal(tiles[0].value, '26,000.0'); assert.equal(tiles[1].value, '115.4'); assert.equal(tiles[2].value, '$42K');
assert.equal(tiles[2].warn, '1 producing order without cost');
// no amount comparison on the cost and process-order cards (only Planned production and Production achievement compare with the earlier period)
assert.ok(tiles[2].sub.every(x => !x || !/ vs /.test(x.text || '')) && tiles[2].sub.filter(Boolean).length === 1);              // the channel split is the only sub-line (no target here)
assert.deepEqual(tiles[3].sub, ['3 with output in period']);
assert.ok(/ vs /.test(tiles[0].sub[0].text) && /pp vs /.test(tiles[1].sub[0].text));
assert.ok(tiles[0].sub[0].text.startsWith('+30.0%') && tiles[0].sub[0].text.endsWith('vs previous month'));
// Planned production also carries the Actual quantity (shown on its right, same size) and, below it, the B2B / B2C quantities produced
assert.deepEqual(tiles[0].side, { label: 'Actual', value: '30,000.0', unit: 'MT', parts: [{ c: 'B2B', v: '20,000.0 MT' }, { c: 'B2C', v: '10,000.0 MT' }] });
assert.equal(tiles[0].sub.length, 1);                                                                         // the comparison line stays the only sub-line
assert.ok(tiles.slice(1).every(x => x.side === undefined));                                                   // only the Planned production tile carries it
assert.equal(heroTiles(payload(), 'KG')[0].side.value, '30,000,000');
assert.match(tiles[1].sub[0].text, /pp vs previous month/);
assert.deepEqual(heroTiles({ hero: null }, 'MT'), []); assert.deepEqual(heroTiles(null, 'MT'), []);
// a range reads as a range, a different period as that period: no hard-coded "(JANâ€“OCT)"
assert.equal(heroTiles(payload({ hero: { selection: ytdBlock(), latestMonth: block({ label: 'AUGâ€“OCT 2026' }) } }), 'MT')[0].label, 'Planned production (AUGâ€“OCT 2026)');
assert.equal(heroTiles(payload({ hero: { selection: ytdBlock(), latestMonth: block({ label: 'JUL 2025â€“OCT 2026' }) } }), 'MT')[3].label, 'Process orders (JUL 2025â€“OCT 2026)');
const hidden = block({ comparison: { from: '2025-06-01', to: '2025-06-30', label: 'previous month', kind: 'ym', available: false, figures: null } });
const noPrev = heroTiles(payload({ hero: { selection: ytdBlock(), latestMonth: hidden } }), 'MT');
assert.equal(noPrev[0].sub[0], null); assert.equal(noPrev[1].sub[0], null);                                   // comparison hidden when the earlier period is before the data start
assert.equal(heroTiles(payload({ hero: { selection: ytdBlock(), latestMonth: block({ comparison: null }) } }), 'MT')[0].sub[0], null);
// the headline: the whole selected range, split, comparison pill vs the equivalent earlier period
const h = heroHeadline(payload(), 'MT');
assert.equal(h.value, '10,506.9'); assert.equal(h.dateLine, '1 Jan 2026 â€“ 31 Oct 2026');
assert.deepEqual(h.split.map(x => [x.c, x.value]), [['B2B', '6,000.0'], ['B2C', '4,506.9']]);
assert.equal(h.pill.tone, 'up'); assert.equal(h.pill.text, 'â–² +100.0% vs same period last year');
assert.equal(h.closedOnly, true);                                                                              // the TO date is in the open month: the headline says closed periods only
assert.equal(heroHeadline(payload({ window: { sel: { to: '2026-10-31' } } }), 'MT').closedOnly, false);
assert.equal(heroHeadline(payload(), 'KG').value, '10,506,900');
const noYear = heroHeadline(payload({ hero: { selection: ytdBlock({ from: '2025-07-01', to: '2025-12-31', comparison: { from: '2024-01-01', to: '2024-12-31', label: 'same period last year', kind: 'ytd', available: false, figures: null } }), latestMonth: block() } }), 'MT');
assert.deepEqual(noYear.pill, { tone: 'flat', text: 'No same period last year in the data' });            // hidden before the data start
assert.equal(heroHeadline(payload({ hero: { selection: ytdBlock({ comparison: null }), latestMonth: block() } }), 'MT').pill, null);
assert.equal(heroHeadline({ hero: null }, 'MT'), null); assert.equal(heroHeadline(null, 'MT'), null);
for (const x of [h, noYear, ...tiles]) assert.doesNotMatch(JSON.stringify(x), /undefined|NaN|\[object Object\]/);
// the selection presets, relative to the last reported day (31 Oct 2026); Year to date is the default and comes first
assert.deepEqual(PERIOD_KINDS.map(k => k[1]), ['Year to date', 'This month', 'This week', 'Today', 'Last 12 months', 'All data']);
assert.deepEqual(PERIOD_KINDS.map(k => k[0]), ['ytd', 'month', 'week', 'today', 'l12', 'all']);
assert.deepEqual(presetWindow('month', '2026-10-31', '2025-07-01'), { from: '2026-10-01', to: '2026-10-31' });
assert.deepEqual(presetWindow('ytd', '2026-10-31', '2025-07-01'), { from: '2026-01-01', to: '2026-10-31' });

// register helpers
const rows = [{ o: '1000451', m: '11000012', d: 'MoH Mother 18kg', aq: 5 }, { o: '1000452', m: '11000033', d: 'WFP Super Cereal', aq: 9 }];
assert.deepEqual(searchOrders(rows, '  wfp ').map(r => r.o), ['1000452']); assert.equal(searchOrders(rows, '').length, 2);
assert.deepEqual(sortRows(rows, 'aq', -1).map(r => r.aq), [9, 5]); assert.deepEqual(byIds(rows, ['1000451']).map(r => r.o), ['1000451']);
assert.equal(toCsv(['a', 'b'], [['x,y', 'z"q']]), 'a,b\n"x,y","z""q"');

// status dots: orange = open period left out, red = target cost unavailable / load error (same pattern as Sales)
const dd = { openPeriod: { months: ['Nov 2026'], orders: 35, planKg: 1225000, actKg: 619437 }, meta: { targetCost: { available: false, note: 'No source.' } } };
const dots = buildProdStatus(dd, null, 'MT', true);
assert.equal(dots.warn.title, 'Open period not reported'); assert.ok(dots.warn.body.includes('Nov 2026 is still open: 35 orders, 1,225.0 MT planned'));
assert.deepEqual(dots.warn.links, [{ label: 'Open the Periods panel', act: 'periods' }]); assert.equal(dots.err.title, 'Target cost not available');
assert.deepEqual(buildProdStatus(dd, null, 'MT', false).warn.links, []);                           // no link for users who cannot open Data Management
const none = buildProdStatus({ openPeriod: null, meta: { targetCost: { available: true } } }, null, 'MT', true); assert.equal(none.warn, null); assert.equal(none.err, null);
assert.equal(buildProdStatus(null, 'HTTP 502', 'MT', false).err.title, 'Production data unavailable');

// the B2C SKU list lives in ONE backend place: no hard-coded SKU in the front end
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
for (const f of walk(new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  if (/\.(js|jsx)$/.test(f)) assert.ok(!readFileSync(f, 'utf8').includes('11000001'), `${f} hard-codes a B2C SKU`);
}
console.log('production view helpers: ALL CHECKS PASSED');

// ---- orders to follow up: the "!" tooltip and the second header dot
const fl = (o = {}) => ({ st: 'REL', pq: 1000, aq: 0, flags: ['notTeco', 'notDelivered'], ...o });
assert.equal(STATUS_NAME.REL, 'Released');
assert.equal(flagTip({ st: 'TECO', flags: [] }), ''); assert.equal(flagTip(null), '');                       // not flagged: no text, no mark
assert.equal(flagMarkHtml({ st: 'TECO', flags: [] }), '');
assert.match(flagTip(fl()), /Not technically complete: status Released \(REL\)\./);                           // the particular status
assert.match(flagTip(fl()), /Not fully delivered: SAP delivery-complete status \(DLV\) is not set, nothing delivered\./);
assert.match(flagTip(fl({ aq: 400 })), /40% of the planned quantity delivered so far/);
assert.match(flagTip(fl({ st: 'CRTD' })), /status Created \(CRTD\)/);
assert.match(flagTip(fl({ st: 'TECO', flags: ['notDelivered'] })), /^Status Technically complete \(TECO\), but not fully delivered/);
assert.doesNotMatch(flagTip(fl({ st: 'TECO', flags: ['notDelivered'] })), /Not technically complete/);
const mark = flagMarkHtml(fl());
assert.match(mark, /^<span class="oflag" role="img" tabindex="0" title="Not technically complete: status Released/); assert.match(mark, />!<\/span>$/);
assert.match(flagMarkHtml(fl({ st: 'X<b>' })), /X&lt;b&gt;/);                                              // escaped
const c0 = { checked: 320, flagged: 12, ids: ['1'], notTeco: 8, notDelivered: 12, byStatus: { REL: 5, CRTD: 3, TECO: 4 }, cost: 0, withCost: 0, plannedKg: 864_421, deliveredKg: 0 };
assert.equal(buildProdCompliance(null, 'MT'), null); assert.equal(buildProdCompliance({}, 'MT'), null);          // no reported period: the dot is hidden
const warn = buildProdCompliance({ compliance: c0 }, 'MT');
assert.equal(warn.tone, 'warn'); assert.equal(warn.title, 'Orders to follow up');
assert.match(warn.body, /12 of 320 orders .* 8 not technically complete \(5 released, 3 created\) and 4 technically complete with nothing delivered/);
assert.match(warn.body, /Accounting impact today: none\./);                                                  // nothing posted on them
assert.match(warn.body, /work in process/); assert.match(warn.body, /settlement/);
assert.deepEqual(warn.links, [{ label: 'Show the flagged orders', act: 'prod:flagged' }]);
const withCost = buildProdCompliance({ compliance: { ...c0, cost: 125_000, withCost: 2, deliveredKg: 40_000 } }, 'MT');
assert.match(withCost.body, /Accounting impact: 2 of them carry \$125K of cost/); assert.match(withCost.body, /40\.0 MT of 864\.4 MT/);
const ok = buildProdCompliance({ compliance: { ...c0, flagged: 0, ids: [], notTeco: 0, notDelivered: 0, byStatus: {} } }, 'MT');
assert.equal(ok.tone, 'ok'); assert.equal(ok.title, 'Orders comply'); assert.deepEqual(ok.links, []);            // green when everything complies
assert.match(ok.body, /All 320 orders .* technically complete and fully delivered/);
assert.match(buildProdCompliance({ compliance: { ...c0, checked: 1, flagged: 0, ids: [] } }, 'MT').body, /All 1 order in the reported periods is technically complete/);
for (const o of [warn, ok, withCost]) assert.doesNotMatch(JSON.stringify(o), /undefined|NaN|\[object Object\]/);
console.log('follow-up flag tests passed');

// ---- FROM / TO month pickers (as in Sales)
assert.equal(monthEnd('2026-02'), '2026-02-28'); assert.equal(monthEnd('2024-02'), '2024-02-29'); assert.equal(monthEnd('2026-10'), '2026-10-31'); assert.equal(monthEnd('2026-04'), '2026-04-30');
assert.deepEqual(monthOptions('2025-07', '2025-09'), ['2025-07', '2025-08', '2025-09']);
assert.equal(monthOptions('2025-07', '2026-11').length, 17); assert.equal(monthOptions('2025-07', '2026-11').at(-1), '2026-11');
const sel0 = { from: '2026-01-01', to: '2026-10-31' };
assert.deepEqual(pickMonth(sel0, 'from', '2026-08'), { from: '2026-08-01', to: '2026-10-31' });          // whole months: FROM the 1st, TO the last day
assert.deepEqual(pickMonth(sel0, 'to', '2026-04'), { from: '2026-01-01', to: '2026-04-30' });
assert.deepEqual(pickMonth(sel0, 'from', '2026-11'), { from: '2026-11-01', to: '2026-11-30' });          // FROM after TO moves TO to it (as in Sales)
assert.deepEqual(pickMonth({ from: '2026-05-01', to: '2026-08-31' }, 'to', '2026-02'), { from: '2026-02-01', to: '2026-02-28' });   // TO before FROM moves FROM to it
assert.deepEqual(pickMonth({ from: '2026-10-15', to: '2026-10-20' }, 'from', '2026-10'), { from: '2026-10-01', to: '2026-10-31' }); // a day range becomes the whole month
console.log('month picker tests passed');

// ---- last refresh in the title card
assert.match(fDateTime('2026-11-25T08:07:05.000Z'), /^\d{1,2} [A-Z][a-z]{2} 2026, \d{2}:\d{2}$/);       // "25 Nov 2026, 10:07" in the viewer's local time
assert.equal(fDateTime(null), ''); assert.equal(fDateTime(undefined), ''); assert.equal(fDateTime('not a date'), '');
console.log('refresh stamp tests passed');

// ---- Products by SKU: months newest first
assert.deepEqual(monthsNewestFirst(4), [3, 2, 1, 0]); assert.deepEqual(monthsNewestFirst(1), [0]); assert.deepEqual(monthsNewestFirst(0), []);
assert.deepEqual(['Jan', 'Feb', 'Mar'].map((_, i, a) => a[monthsNewestFirst(3)[i]]), ['Mar', 'Feb', 'Jan']);
console.log('month order tests passed');
