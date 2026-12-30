// Entry bundled by tests/render-components.mjs (server-side render of the REAL components with a REAL payload â€” no browser, no jsdom).
// The API is replaced by a fetch stub that answers from the dumped payloads, so the real drill-down functions (state/prodDrill.js) run end to end:
//   card -> Level 1 (year to date) -> Level 2 (month) -> Level 3 (order, Cost details) -> breadcrumb back up, then the drawer is rendered each time.
import { renderToString } from 'react-dom/server';
import { setProd } from '../src/state/prodStore.js';
import { DrillDrawer } from '../src/components/DrillDrawer.jsx';
import { ProdHeader } from '../src/components/production/ProdHeader.jsx';
import { ProdRegister } from '../src/components/production/ProdRegister.jsx';
import { ProdSku, ProdStatus } from '../src/components/production/ProdTables.jsx';
import { Hero } from '../src/components/production/Production.jsx';
import { openYtd, openMonth, openOrder, openFlagged, openOrders } from '../src/state/prodDrill.js';
import { getDrill, closeDrill, commitDrill } from '../src/state/drill.js';
import { refreshMe } from '../src/auth/auth.js';
import { FilterBar } from '../src/components/FilterBar.jsx';
import { loadStatus } from '../src/state/store.js';

const BAD = /undefined|NaN|\[object Object\]|>null<|"null"|Infinity/;
const CHANNELS = { B2B: 'Institutional, government & tenders', B2C: 'Commercial infant & mother' };

export async function run(data, log) {
  globalThis.HTMLElement = class {};
  globalThis.document = { activeElement: null, body: { style: {} } };
  globalThis.fetch = async url => {
    const u = new URL(url, 'http://x'), p = u.pathname;
    let body;
    if (p === '/api/status') body = { user: { id: '1', username: 'rendercheck', role: 'ANALYST', allowed_dashboards: ['sales', 'production'] }, scope: {}, connection: { ok: true }, cache: {}, sapCalls: 0,
      sources: { api: { available: true, refreshing: false, warming: false, lastRefresh: '2026-11-25T08:07:05.000Z', progress: null }, production: { available: true }, spreadsheet: { available: false, lastRefresh: null } } };
    else if (p === '/api/auth/me') body = { success: true, user: { id: '1', username: 'rendercheck', role: 'ANALYST', can_export: true, can_modify_data: false, allowed_dashboards: ['production'], status: 'ACTIVE' } };
    else if (p.endsWith('/breakdown/ytd')) body = data.ytd[u.searchParams.get('scope') || 'fg'];
    else if (p.includes('/breakdown/month/')) body = data.months[decodeURIComponent(p.split('/').pop())];
    else if (p.includes('/breakdown/order/')) body = data.orders[decodeURIComponent(p.split('/').pop())];
    return { ok: !!body, status: body ? 200 : 404, json: async () => body || { error: 'not in the dump' } };
  };
  await refreshMe();
  await loadStatus();
  let problems = 0, renders = 0;
  // Sales title card: "Last refresh <date, time>" in its top right corner (the page defaults to Sales)
  const bar = renderToString(<FilterBar />);
  if (!/class="refresh-stamp"[^>]*>Last refresh <b>\d{1,2} [A-Z][a-z]{2} 2026, \d{2}:\d{2}<\/b>/.test(bar) || !bar.includes('has-stamp')) { problems++; log('Sales title card has no last refresh stamp'); }
  renders++;
  const seen = [];
  const check = (name, html, mustHave = []) => {
    renders++;
    const m = html.match(BAD);
    if (!html || m) { problems++; const i = m ? html.indexOf(m[0]) : 0; log(`BAD ${name}: ${m && m[0]} â€¦ ${html.slice(Math.max(0, i - 140), i + 90).replace(/\s+/g, ' ')}`); }
    for (const t of mustHave) if (!html.includes(t)) { problems++; log(`MISSING in ${name}: ${t}`); }
  };
  const drawer = () => renderToString(<DrillDrawer />);
  // Sales keeps its own drawer header (no refHeader); Production uses the reference-style title
  commitDrill({ title: 'WFP Infant 15kg', eyebrow: 'Product Â· summarized-YTD', grain: 'Level 1', stats: [['Volume', '1']], card: null, crumb: [{ label: 'a' }, { label: 'b' }], count: '', body: '', on: [], exportRows: [], exportName: 'x' }, false);
  const salesHtml = renderToString(<DrillDrawer />);
  if (!salesHtml.includes('id="dEyebrow"') || !salesHtml.includes('class="crumb"') || salesHtml.includes('drill-h ref') || salesHtml.includes('class="iconbtn"')) { problems++; log('the Sales drawer header changed'); }
  closeDrill();
  const rid = Object.keys(data.orders);
  // ---- the header dot and the "!" marks, with the real page payload
  for (const unit of ['MT', 'KG']) {
    const base = { rules: { channels: CHANNELS }, load: { lastRefresh: '2026-11-25T08:07:05.000Z', fromCache: true, error: null }, ...data.page };
    setProd({ data: base, unit, scope: 'fg', kind: 'all', from: '2025-07-01', to: '2026-12-31', year: '2026', month: 'all', product: 'all', category: 'all', status: 'all', order: '' });
    const head = renderToString(<ProdHeader />);
    if (!/Last refresh <b>\d{1,2} [A-Z][a-z]{2} 2026, \d{2}:\d{2}<\/b>/.test(head)) { problems++; log('the last refresh stamp is missing from the title card'); }
    if (head.indexOf('class="refresh-stamp"') > head.indexOf('prod-top-row')) { problems++; log('the stamp is not at the top of the card'); }
    check(`header orange ${unit}`, head, ['id="complianceDot"', 'dotwrap warn', 'Orders to follow up', 'data-help-links', 'prod:flagged']);
    // FROM / TO month pickers: between the range buttons and the Data through pill, with every month of the data and the open one marked
    const iSeg = head.indexOf('aria-label="Reporting period"'), iFrom = head.indexOf('id="fromSel"'), iTo = head.indexOf('id="toSel"'), iPill = head.indexOf('id="dataThroughPill"');
    if (!(iSeg > 0 && iSeg < iFrom && iFrom < iTo && iTo < iPill)) { problems++; log(`FROM/TO pickers are not between the range buttons and the Data through pill (${iSeg} ${iFrom} ${iTo} ${iPill})`); }
    if (!head.includes('>Jul 2025<') || !head.includes('>Oct 2026<')) { problems++; log('month options are missing'); }
    if (head.indexOf('id="complianceDot"') > head.indexOf('id="warnDot"') || head.indexOf('id="dataThroughPill"') > head.indexOf('id="complianceDot"')) { problems++; log('the compliance dot is not right after the Data through pill'); }
    // the register lists 60 rows, newest first, and the flagged orders are old: render it with them on screen (and 10 compliant orders around them)
    // Orders by status loads collapsed: the statuses are listed, their B2B / B2C rows only appear when the user expands one
    const stHtml = renderToString(<ProdStatus />);
    check(`status ${unit}`, stHtml, ['Orders by status', 'Technically complete', 'aria-expanded="false"']);
    if (stHtml.includes('aria-expanded="true"') || stHtml.includes('Institutional, government') || stHtml.includes('Commercial infant')) { problems++; log('Orders by status is not collapsed by default'); }
    // Products by SKU: the total first, then the months from the latest backwards
    const skuHtml = renderToString(<ProdSku />);
    const heads = (skuHtml.match(/<th colSpan="2">([^<]+)<\/th>/g) || []).map(h => h.replace(/<[^>]+>/g, ''));
    const labels = base.sku.labels;
    if (JSON.stringify(heads.slice(1)) !== JSON.stringify([...labels].reverse())) { problems++; log(`SKU month columns are not newest first: ${heads.join(', ')}`); }
    if (skuHtml.includes('aria-expanded="true"') || skuHtml.includes('class="pn"')) { problems++; log('Products by SKU is not collapsed by default'); }
    check(`sku ${unit}`, skuHtml, ['Products by SKU', 'Cost per', '<th>Qty</th>']);
    if (skuHtml.includes('<th>Quantity</th>')) { problems++; log('the SKU table still says Quantity'); }
    if ((skuHtml.match(/<th>Qty<\/th><th>Cost<\/th>/g) || []).length !== base.sku.labels.length + 1) { problems++; log('QTY / COST headers are not one pair per period'); }
    if (unit === 'MT') log(`SKU header: ${heads.join(' | ')}`);
    setProd({ data: { ...base, orders: [...base.orders.filter(o => o.flags.length), ...base.orders.filter(o => !o.flags.length).slice(0, 10)] } });
    const reg = renderToString(<ProdRegister />);
    setProd({ data: base });
    const marks = (reg.match(/class="oflag"/g) || []).length, shown = Math.min(60, base.orders.length);
    if (marks !== base.orders.filter(o => o.flags.length).length) { problems++; log(`register: ${marks} marks for ${base.orders.filter(o => o.flags.length).length} flagged orders`); }
    check(`register ${unit}`, reg, ['class="oflag"', 'Not technically complete: status Released (REL)']);
    log(`register ${unit}: ${marks} "!" marks among the first ${shown} rows (flagged orders in the whole list: ${base.orders.filter(o => o.flags.length).length})`);
    setProd({ data: { rules: { channels: CHANNELS }, ...data.pageOk }, kind: 'ym', from: '2026-09-01', to: '2026-09-30' });
    const green = renderToString(<ProdHeader />);
    check(`header green ${unit}`, green, ['id="complianceDot"', 'dotwrap ok', 'Orders comply']);
    if (green.includes('prod:flagged')) { problems++; log('the green dot offers a flagged-orders link'); }
    const regOk = renderToString(<ProdRegister />);
    if (regOk.includes('class="oflag"')) { problems++; log('a complying selection shows a "!"'); }
    // the month-by-month drill: every bucket of the trend, with the reference-style title, the three tiles and the order table
    setProd({ data: base, kind: 'all', from: '2025-07-01', to: '2026-12-31' });
    let buckets = 0;
    for (const b of (base.trend ? base.trend.buckets : []).filter(x => x.ids.length)) {
      const title = base.trend.granularity === 'month' ? `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+b.k.slice(5, 7) - 1]} ${b.k.slice(0, 4)}` : b.k;
      openOrders({ title, ids: b.ids, variant: 'period', noun: base.trend.granularity });
      const h = drawer();
      check(`month drill ${b.k} ${unit}`, h, ['drill-h ref', `<h3 id="dTitle">${title}</h3>`, 'Orders planned or delivered in this month', 'Planned Â· these orders', 'Actual Â· these orders', '>Cost<', 'class="pkv"', 'prod-ord', 'Reconciles']);
      if (!/id="reconDot"/.test(h) || !h.includes('dotwrap ok') || h.includes('class="prod-recon')) { problems++; log(`month drill ${b.k}: reconciliation is not a green dot at the top`); }
      if (!/id="dSub">Orders planned or delivered in this month Â· \d+ orders?</.test(h)) { problems++; log(`month drill ${b.k}: subtitle`); }
      if (!/<th class="l">Order<\/th><th class="l">Product<\/th><th class="l">Delivered batches<\/th><th class="l">Status<\/th><th>Planned \((?:MT|KG)\)<\/th><th>Actual \((?:MT|KG)\)<\/th><th>Cost<\/th>/.test(h)) { problems++; log(`month drill ${b.k}: columns`); }
      buckets++;
    }
    if (unit === 'MT') log(`month drills rendered: ${buckets}`);
    await openFlagged();
    check(`flagged list ${unit}`, drawer(), ['Orders to follow up', 'Reconciles', 'class="oflag"']);
  }
  for (const unit of ['MT', 'KG']) {
    setProd({ data: { rules: { channels: CHANNELS }, kpi: {} }, unit, scope: 'fg', product: 'all', category: 'all', status: 'all', order: '' });
    for (const scope of ['fg', 'B2B', 'B2C']) {
      await openYtd(scope, data.ytd[scope].year);
      check(`level 1 ${scope} ${unit}`, drawer(), ['Year to date', 'data-act="month"', 'Level 1 of 3', 'Export CSV']);
      const y = data.ytd[scope];
      const months = scope === 'fg' ? [...y.months, ...y.openMonths].map(m => m.ym) : [y.months[y.months.length - 1].ym];
      for (const ym of months) {
        await openMonth(ym, scope, y.year);
        check(`level 2 ${scope} ${ym} ${unit}`, drawer(), ['Level 2 of 3', 'Counted by', 'Production report']);       // breadcrumb keeps the report as step 1
        if (scope === 'fg' && ym === months[months.length - 2]) {
          for (const id of rid.slice(0, 12)) {
            await openOrder(id, true);
            const h = drawer();
            check(`level 3 ${id} ${unit}`, h, ['Process order']);
            if (h.includes('>Cost details') || h.includes('tt-table') || h.includes('<th>Actual cost</th>')) { problems++; log(`level 3 ${id}: the Cost details tree or a cost column is still in the order modal`); }
            if (!/<span>Order \d+<\/span>/.test(h)) { problems++; log(`level 3 ${id}: the drill path does not end with the order`); }
            if (!h.includes('class="drill-h ref"') || !h.includes('id="dSub"') || !h.includes('class="iconbtn"') || h.includes('id="dEyebrow"')) { problems++; log(`level 3 ${id}: not the reference-style title`); }
            if (!/id="reconDot"/.test(h) || !h.includes('Reconciles') || h.includes('class="prod-recon')) { problems++; log(`level 3 ${id}: reconciliation dot missing or still in the body`); }
            if (!/<h3 id="dTitle">Process order \d+<\/h3>/.test(h)) { problems++; log(`level 3 ${id}: title text`); }
            if (!/<nav class="crumbs"[^>]*>.+â€º/.test(h)) { problems++; log(`level 3 ${id}: no drill path above the title`); }
            const secs = (h.match(/<div class="osec">/g) || []).length;
            if (secs < 1) { problems++; log(`level 3 ${id}: only ${secs} separated sections`); }
            seen.push(id);
            await openMonth(ym, scope, y.year);                                                                           // back to the list the order came from
          }
        }
      }
    }
    // every dumped order opened on its own (fresh trail) too
    for (const id of rid) { await openOrder(id); check(`level 3 standalone ${id} ${unit}`, drawer(), ['Process order']); }
    closeDrill();
  }
  log(`${renders} component renders checked (level 1 x3 scopes, level 2, level 3, MT and KG); ${new Set(seen).size} orders opened from a month list, ${rid.length} standalone; drawer open state: ${getDrill().open}`);
  return problems;
}

/** The hero card with real payloads (default = year to date, Oct 2026, Augâ€“Oct 2026, Janâ€“Oct 2026). The headline is the whole selected range, the four
    sub-cards show the newest month of it (the Sales logic). Returns the problem count; logs the visible text of each. */
export async function runHero(cases, log) {
  globalThis.HTMLElement = class {};
  globalThis.document = { activeElement: null, body: { style: {} } };
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true, user: { id: '1', username: 'x', role: 'ANALYST', can_export: true, allowed_dashboards: ['production'], status: 'ACTIVE' } }) });
  await refreshMe();
  let problems = 0;
  const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const heads = {};
  for (const unit of ['MT', 'KG']) {
    for (const [name, c] of Object.entries(cases)) {
      const d = { rules: { channels: CHANNELS }, ...c.payload };
      setProd({ data: d, unit, scope: 'fg', kind: c.kind, from: c.from, to: c.to, year: '2026', month: 'all' });
      const html = renderToString(<Hero d={d} />), t = text(html);
      const bad = html.match(BAD);
      if (bad) { problems++; log(`BAD ${name} ${unit}: ${bad[0]}`); }
      const tag = d.hero.latestMonth.label;                                                   // the sub-cards are the newest month of the range: OCT 2026 in every case
      for (const must of [`Planned production (${tag})`, `Production achievement (${tag})`, `Actual production cost (${tag})`, `Process orders (${tag})`])
        if (!t.includes(must)) { problems++; log(`MISSING ${name} ${unit}: ${must}`); }
      if (tag !== 'OCT 2026') { problems++; log(`${name}: sub-cards are not the latest month (${tag})`); }
      if (unit === 'MT') heads[name] = d.hero.selection.figures.act;
      if (unit === 'MT') log(`[${name}] ${t.slice(0, 560)}`);
    }
  }
  // the headline responds to the range (Sales logic): Oct < Augâ€“Oct < Janâ€“Oct, and the default (year to date) equals Janâ€“Oct
  if (!(heads.oct < heads.augoct && heads.augoct < heads.janoct)) { problems++; log(`headline does not follow the range: ${JSON.stringify(heads)}`); }
  if (heads.default !== heads.janoct) { problems++; log('default (year to date) differs from Janâ€“Oct'); }
  return problems;
}
