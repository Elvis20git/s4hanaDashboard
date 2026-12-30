// Real-browser check of the AR / AP aging module on a REAL payload (not part of run-all: it needs a dump made by the backend engine and a build).
//   npx vite build && node tests/render-aging-browser.mjs <aging-dump.json>
// Serves dist/ with `vite preview`, answers /api/* from the dump (the app code, stores, drill-down and drawer are the real ones), then at desktop
// and phone width: opens every tab, a drill-down chain (figure -> party -> items -> journal entry), a key-date change and a currency change, and fails on
// undefined / NaN / [object Object] text, a horizontal page scroll, a console error, or a user without the permission seeing the module.
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const dump = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const PORT = 4399, BASE = `http://127.0.0.1:${PORT}`, BAD = /undefined|NaN|\[object Object\]|Infinity|>null</;
const vite = await preview({ configFile: false, root: process.cwd(), logLevel: 'error', preview: { port: PORT, strictPort: true, host: '127.0.0.1' }, build: { outDir: 'dist' } });
let problems = 0, checks = 0;
const bad = m => { problems++; console.error('PROBLEM:', m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const user = dashboards => ({ id: '1', username: 'rendercheck', role: 'ANALYST', can_export: true, can_modify_data: false, allowed_dashboards: dashboards, status: 'ACTIVE', display_name: 'Render Check' });
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function session(browser, width, height, dashboards) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [], hits = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/api/**', route => {
    const u = new URL(route.request().url()), p = u.pathname;
    if (p === '/api/auth/me') return json(route, { success: true, user: user(dashboards) });
    if (p === '/api/status') return json(route, { user: user(dashboards), scope: {}, connection: { ok: true }, cache: {}, sapCalls: 0, sources: { api: { available: true, refreshing: false, warming: false, lastRefresh: '2026-12-24T07:00:00Z', progress: null }, production: { available: true }, spreadsheet: { available: false, lastRefresh: null } } });
    if (p.startsWith('/api/aging/') && !dashboards.includes('ar_ap_aging')) return json(route, { success: false, message: 'You do not have access to this dashboard.' }, 403);
    if (p === '/api/aging/data') {
      hits.push(u.search);
      const q = u.search.replace(/^\?/, '');
      const body = dump.data[q] || dump.data['cur=usd'];
      return json(route, body);
    }
    if (p === '/api/aging/entry') { const e = dump.entries[u.searchParams.get('doc') + '|' + (u.searchParams.get('fy') || '')] || Object.values(dump.entries)[0]; return json(route, { doc: u.searchParams.get('doc'), fy: u.searchParams.get('fy'), keyDate: '2026-12-24', lines: e }); }
    if (p === '/api/aging/gl-reconciliation') return json(route, { keyDate: u.searchParams.get('key'), ok: true, rows: [{ gl: '12100000', sides: ['AR'], n: 3, openRwf: 100, ledgerRwf: 100, diffRwf: 0 }] });
    return json(route, { error: 'not in the dump' }, 404);
  });
  return { ctx, page, errors, hits };
}
async function scan(page, name, vw) {
  checks++;
  const txt = await page.evaluate(() => document.body.innerText);
  const m = txt.match(BAD);
  if (m) bad(`${name}: "${m[0]}" … ${txt.slice(Math.max(0, txt.indexOf(m[0]) - 80), txt.indexOf(m[0]) + 60).replace(/\s+/g, ' ')}`);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (over > 1) bad(`${name}: horizontal page scroll of ${over}px at width ${vw}`);
}
const browser = await chromium.launch();
try {
  for (const [vw, vh] of [[1366, 900], [390, 844]]) {
    const { ctx, page, errors, hits } = await session(browser, vw, vh, ['ar_ap_aging']);
    await page.goto(BASE + '/#ar-ap-aging');
    await page.waitForSelector('#page-ar-ap-aging .agr .hero .big', { timeout: 20000 });
    await sleep(300); await scan(page, `hero ${vw}`, vw);
    const shot = n => process.env.AGING_SHOT ? page.screenshot({ path: `${process.env.AGING_SHOT}-${n}-${vw}.png`, fullPage: true }).catch(() => {}) : null;
    const tabs = await page.$$eval('.agr #tabs button', els => els.map(e => e.dataset.t));
    if (tabs.length !== 6) bad(`expected 6 tabs, found ${tabs.length}`);
    for (const t of tabs) { await page.screenshot({ path: 'C:/Users/100126/AppData/Local/Temp/claude/s/102634051993/scratchpad/dbg.png' }); await page.click(`.agr #tabs button[data-t=${t}]`); await sleep(350); await scan(page, `${t} ${vw}`, vw); await shot(t); }
    // drill: overview -> a hero tile -> a party -> a journal entry, with breadcrumbs, then close
    await page.click('.agr #tabs button[data-t=ov]');
    await page.click('.agr .tile[data-k=od] >> nth=0');
    await page.waitForSelector('.agr .drawer.on tr[data-i]', { timeout: 5000 });
    await sleep(300); await scan(page, `drill list ${vw}`, vw);
    await page.click('.agr .drawer.on tr[data-i] >> nth=0'); await sleep(300); await scan(page, `drill entry ${vw}`, vw);
    if (!/Journal entry/.test(await page.innerText('.agr .drawer.on'))) bad(`drill entry did not open at ${vw}`);
    await page.click('.agr #toParty'); await sleep(300); await scan(page, `drill party ${vw}`, vw);
    await page.keyboard.press('Escape'); await sleep(300);
    // currency and key date go back to the server
    await page.click('.agr #curSeg button[data-v=rwf]'); await sleep(500);
    if (!hits.some(h => h.includes('cur=rwf'))) bad('currency change did not reload the page data');
    await scan(page, `rwf ${vw}`, vw);
    await page.fill('.agr #fKey', '2026-11-12'); await page.dispatchEvent('.agr #fKey', 'change'); await sleep(600);
    if (!hits.some(h => h.includes('key=2026-11-12'))) bad('key-date change did not reload the page data');
    await scan(page, `key date ${vw}`, vw);
    await page.click('.agr #keySeg button[data-v=today]'); await sleep(400);
    await page.click('.agr #tabs button[data-t=tx]'); await sleep(300);
    await page.click('.agr #txTable tbody tr >> nth=0'); await sleep(400); await scan(page, `register -> entry ${vw}`, vw); await page.keyboard.press('Escape');
    await page.click('.agr #tabs button[data-t=dq]'); await sleep(300); await scan(page, `quality ${vw}`, vw);
    if (await page.$('.agr .recon.fail')) bad(`a reconciliation check failed on the page at ${vw}`);
    if (errors.length) bad(`console errors at ${vw}: ${errors.slice(0, 3).join(' | ')}`);
    await page.screenshot({ path: process.env.AGING_SHOT ? `${process.env.AGING_SHOT}-${vw}.png` : undefined, fullPage: false }).catch(() => {});
    await ctx.close();
  }
  // a user WITHOUT the permission: no menu entry, the route is refused, and the API answers 403
  const s = await session(browser, 1366, 900, ['sales']);
  await s.page.goto(BASE + '/#ar-ap-aging'); await sleep(1500);
  const nav = await s.page.evaluate(() => document.body.innerText);
  if (/AR & AP aging/.test(await s.page.$$eval('.rail a, nav a, aside a', els => els.map(e => e.textContent).join('|')).catch(() => ''))) bad('the menu lists AR & AP aging for a user without the permission');
  if (await s.page.$('#page-ar-ap-aging')) bad('the aging page is mounted for a user without the permission');
  if (/Net AR \/ AP position/.test(nav)) bad('aging figures are visible to a user without the permission');
  const r = await s.page.evaluate(async () => (await fetch('/api/aging/data')).status);
  if (r !== 403) bad(`API answered ${r} (expected 403) without the permission`);
  checks += 3;
  await s.ctx.close();
} finally { await browser.close(); await new Promise(r => vite.httpServer.close(r)); }
console.log(`${checks} browser checks, ${problems} problem(s)`);
process.exit(problems ? 1 : 0);
