/* Opens prod_presentation/index.html via file:// in a real browser (Edge/Chrome) with the network blocked, clicks through the presentation path and
   fails on: any request that is not file:/data:/blob:, any console error / page error, `undefined` / `NaN` / `[object Object]` in the visible text.
     node tools/demo/check_offline.mjs [path/to/index.html] [--shots dir]                                                                         */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const file = resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '../prod_presentation/index.html');
const shots = arg('--shots', null);
if (shots) mkdirSync(shots, { recursive: true });

let browser;
for (const channel of ['msedge', 'chrome', undefined]) {
  try { browser = await chromium.launch({ channel, headless: true }); console.log('browser:', channel || 'chromium'); break; } catch { /* next */ }
}
if (!browser) { console.error('No Chromium-based browser could be launched.'); process.exit(2); }

const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, offline: true });
const page = await ctx.newPage();
const requests = [], problems = [];
page.on('request', r => { const u = r.url(); if (!/^(file:|data:|blob:|about:)/.test(u)) requests.push(u); });
page.on('console', m => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
page.on('pageerror', e => problems.push('pageerror: ' + e.message));

const text = async () => (await page.locator('body').innerText());
const shot = async n => { if (shots) await page.screenshot({ path: `${shots}/${n}.png`, fullPage: false }); };
const bad = async where => { const t = await text(); const m = t.match(/undefined|NaN|\[object Object\]/); if (m) problems.push(`${where}: "${m[0]}" in the page text`); };
const step = async (name, fn) => { try { await fn(); await bad(name); console.log('ok  ', name); } catch (e) { problems.push(`${name}: ${e.message.split('\n')[0]}`); console.log('FAIL', name, '-', e.message.split('\n')[0]); } };

await page.goto(pathToFileURL(file).href);
await step('opens on the Production page with the hero', async () => {
  await page.waitForSelector('.prod-hero, #page-production .prod-big', { timeout: 20000 });
  const t = await text();
  const badge = await page.evaluate(() => getComputedStyle(document.querySelector('.refresh-stamp'), '::before').content);
  if (!/DEMO DATA|CONFIDENTIAL/.test(badge)) throw new Error('no DEMO DATA badge: ' + badge);
  for (const hidden of ['#page-production input[type=date]', '#signOutBtn', '#page-production input[placeholder^="e.g."]']) if (await page.locator(hidden).first().isVisible().catch(() => false)) throw new Error('should be hidden in the demo: ' + hidden);
  for (const must of ['Production', 'Data through', 'Year to date', 'Planned production']) if (!t.includes(must) && !t.toUpperCase().includes(must.toUpperCase())) throw new Error('missing ' + must);
  await shot('01-hero');
});
const num = async () => (await page.locator('.prod-big').first().innerText()).replace(/\s+/g, ' ');
const before = await num();
await step('period button This month recalculates', async () => { await page.getByRole('button', { name: 'This month', exact: true }).click(); await page.waitForFunction(b => document.querySelector('.prod-big').innerText.replace(/\s+/g, ' ') !== b, before, { timeout: 10000 }); await shot('02-this-month'); });
await step('Year to date again', async () => { await page.getByRole('button', { name: 'Year to date', exact: true }).click(); await page.waitForFunction(b => document.querySelector('.prod-big').innerText.replace(/\s+/g, ' ') === b, before, { timeout: 10000 }); });
await step('FROM / TO pickers', async () => { await page.selectOption('#fromSel', '2026-08'); await page.waitForTimeout(500); await page.selectOption('#toSel', '2026-10'); await page.waitForTimeout(500); const t = await text(); if (!/1 Aug 2026 – 31 Oct 2026/.test(t)) throw new Error('range not applied'); await shot('03-aug-oct'); });
await step('Year / Month selects', async () => {
  const sels = page.locator('.prod-filters select');
  await sels.nth(0).selectOption('2025'); await page.waitForTimeout(600);
  if (!/Full year 2025|2025/.test(await text())) throw new Error('year not applied');
  await sels.nth(1).selectOption('10'); await page.waitForTimeout(600);               // November 2025
  await sels.nth(0).selectOption('2026'); await sels.nth(1).selectOption('all'); await page.waitForTimeout(600); await shot('03b-year-month');
});
await step('B2B / B2C', async () => { await page.getByRole('button', { name: 'B2C', exact: true }).first().click(); await page.waitForTimeout(500); await page.getByRole('button', { name: 'B2B + B2C' }).click(); await page.waitForTimeout(500); });
await step('MT / KG toggle', async () => { await page.getByRole('button', { name: 'KG', exact: true }).click(); await page.waitForTimeout(300); const t = await text(); if (!/\bKG\b/.test(t)) throw new Error('no KG'); await page.getByRole('button', { name: 'MT', exact: true }).click(); });
await step('trend granularity Month', async () => { await page.getByRole('button', { name: 'Month', exact: true }).first().click(); await page.waitForTimeout(500); await shot('04-trend'); });
await step('Reset filters', async () => { await page.getByRole('button', { name: 'Reset filters' }).click(); await page.waitForFunction(b => document.querySelector('.prod-big').innerText.replace(/\s+/g, ' ') === b, before, { timeout: 10000 }); });
await step('big number: the orders behind it', async () => {
  await page.locator('.prod-big').first().click();
  await page.waitForSelector('.drill.show', { timeout: 10000 });
  await page.waitForSelector('#dBody [data-act="order"]', { timeout: 10000 }); await shot('05-orders-drawer');
  await page.locator('#dBody [data-act="order"]').first().click();
  await page.waitForFunction(() => /Process order \d+/.test(document.querySelector('#dTitle')?.textContent || ''), null, { timeout: 10000 });
  if (!(await page.locator('#reconDot').count())) throw new Error('no reconciliation dot in the order modal');
  await shot('06-order-modal');
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
});
await step('month-by-month: a row opens the month drill, a row opens the order, breadcrumb back', async () => {
  await page.locator('.prod-trend tbody tr, #page-production tbody tr[tabindex="0"]').first().click();
  await page.waitForSelector('.drill.show .pkv', { timeout: 10000 }); await shot('07-month-drill');
  const t = await page.locator('#drill').innerText(); for (const must of ['PLANNED · THESE ORDERS', 'Delivered batches']) if (!t.toUpperCase().includes(must.toUpperCase())) throw new Error('missing ' + must);
  await page.locator('#dBody tr[data-o]').first().click();
  await page.waitForFunction(() => /Process order \d+/.test(document.querySelector('#dTitle')?.textContent || ''), null, { timeout: 10000 });
  await page.locator('.crumbs button').first().click(); await page.waitForSelector('.drill.show .pkv', { timeout: 10000 });
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
});
await step('hero sub-card drill', async () => { await page.locator('.prod-tile').first().click(); await page.waitForSelector('.drill.show', { timeout: 10000 }); await page.keyboard.press('Escape'); await page.waitForTimeout(300); });
await step('register order opens', async () => { const row = page.locator('#page-production table [data-act="order"], #page-production tr[data-o]').first(); if (await row.count()) { await row.click(); await page.waitForSelector('.drill.show', { timeout: 10000 }); await page.keyboard.press('Escape'); } });
await step('compliance dot hover', async () => { await page.hover('#complianceDot'); await page.waitForTimeout(400); await shot('08-dot'); });
await step('phone width', async () => { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); await shot('09-phone'); await page.setViewportSize({ width: 1440, height: 1000 }); });

await browser.close();
const outside = requests.filter(u => !u.startsWith('file:'));
console.log(`network requests outside file:/data:/blob: -> ${outside.length}${outside.length ? '\n  ' + outside.slice(0, 5).join('\n  ') : ''}`);
for (const p of [...new Set(problems)]) console.log('PROBLEM', p);
if (outside.length || problems.length) process.exit(1);
console.log('OFFLINE CHECK: zero network requests, no console errors, no undefined / NaN / [object Object]');
