/* Presentation helpers for the Production module. NO business rule lives here: every figure, status, window and flag is decided by the
   backend (backend/analytics/production/*); this file only formats, labels and arranges what /api/production/data returns. */
import { MOF, formatMoneyCompact, esc, fDateTime } from './format.js';
export { fDateTime };
import { PROD_STATUS_COPY as PC } from './copy.js';

export const CHANNELS = ['B2B', 'B2C'];
export const CH_COLOR = { B2B: 'var(--color-green)', B2C: 'var(--color-gold)' };
export const CAT_COLOR = { WFP: '#1B7A54', 'Government (MoH)': '#3FA378', 'Institutional tenders': '#8FB8A3', 'Commercial retail': '#C9922E', Other: '#A3AEA8' };
export const STATUS_CHIP = { TECO: 'final', REL: 'provisional', CRTD: 'none' };
export const STATUS_NAME = { TECO: 'Technically complete', REL: 'Released', CRTD: 'Created' };

/** 'YYYY-MM' <-> the app's 'MM.YYYY' period codes (the shared FROM/TO use the latter). */
export const ymToCode = ym => ym.slice(5, 7) + '.' + ym.slice(0, 4);
export const codeToYm = c => c.slice(3) + '-' + c.slice(0, 2);
export const ymLabel = ym => MOF[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4);

/** Every month from `first` to `current` ('YYYY-MM'), as period codes, oldest first. */
export function allPeriodCodes(first, current) {
  const out = [];
  let y = +first.slice(0, 4), m = +first.slice(5, 7);
  const ey = +current.slice(0, 4), em = +current.slice(5, 7);
  while (y < ey || (y === ey && m <= em)) { out.push(String(m).padStart(2, '0') + '.' + y); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

const nf = (x, d = 0) => (x == null || Number.isNaN(x) ? '–' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const qv = (kg, unit) => (unit === 'MT' ? kg / 1000 : kg);
/** Quantity as KG or MT (SAP gives KG). */
export const fQty = (kg, unit, d) => (kg == null ? '–' : nf(qv(kg, unit), d ?? (unit === 'MT' ? 1 : 0)));
export const fQtyU = (kg, unit, d) => (kg == null ? '–' : `${fQty(kg, unit, d)} ${unit}`);
/** Compact quantity for chart labels. */
export function fQtyCompact(kg, unit) {
  const v = qv(kg, unit), a = Math.abs(v);
  return a >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : a >= 1e5 ? (v / 1e3).toFixed(0) + 'K' : nf(v, unit === 'MT' && a < 10 ? 1 : 0);
}
export const fMoney = v => (v == null ? '–' : formatMoneyCompact(v));
export const fMoneyFull = v => (v == null ? '–' : (v < 0 ? '-' : '') + '$' + nf(Math.abs(v), 2));
/** Cost per MT (whole dollars) or per kg (2 decimals). */
export const fPer = (value, kg, unit) => (value == null || !kg ? '–' : '$' + nf(value / qv(kg, unit), unit === 'MT' ? 0 : 2));
export const fPct = (v, d = 1) => (v == null ? '–' : v.toFixed(d) + '%');
export const achTone = v => (v == null ? 'none' : v >= 95 ? 'final' : v >= 80 ? 'provisional' : 'bad');
export const fDate = s => { if (!s) return '–'; const [y, m, d] = s.split('-'); return `${+d} ${MOF[+m - 1]} ${y}`; };
export const sDate = s => { const [, m, d] = s.split('-'); return `${+d} ${MOF[+m - 1]}`; };

/** Change vs the equivalent earlier period: null when there is nothing to compare (hidden, never "0"). */
export function change(now, prev) {
  if (prev == null || !prev || now == null) return null;
  return (now - prev) / prev * 100;
}
export function deltaView(now, prev, prevLabel) {
  const c = change(now, prev);
  if (c == null) return null;
  return { tone: Math.abs(c) < 0.05 ? 'flat' : c > 0 ? 'up' : 'down', text: `${c > 0 ? '+' : ''}${c.toFixed(1)}% vs ${prevLabel}` };
}

export function bucketLabel(b, g, long) {
  if (g === 'month') { const [y, m] = b.k.split('-'); return long ? `${MOF[+m - 1]} ${y}` : MOF[+m - 1]; }
  if (g === 'week') return (long ? 'Week of ' : 'Wk ') + sDate(b.k);
  return long ? fDate(b.k) : sDate(b.k);
}

/* ---- windows: the prototype's presets, relative to the last REPORTED day (the last day of the latest closed period) ---- */
// in this order; Year to date is the default selection (prodStore)
export const PERIOD_KINDS = [['ytd', 'Year to date'], ['month', 'This month'], ['week', 'This week'], ['today', 'Today'], ['l12', 'Last 12 months'], ['all', 'All data']];
export const isoOf = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
export function presetWindow(kind, asOf, dataStart) {
  const a = parse(asOf), y = a.getFullYear(), m = a.getMonth();
  switch (kind) {
    case 'today': return { from: asOf, to: asOf };
    case 'week': { const x = new Date(a); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return { from: isoOf(x), to: asOf }; }
    case 'month': return { from: isoOf(new Date(y, m, 1)), to: asOf };
    case 'l12': return { from: isoOf(new Date(y, m - 11, 1)), to: asOf };
    case 'all': return { from: dataStart, to: asOf };
    default: return { from: isoOf(new Date(y, 0, 1)), to: asOf };                  // ytd
  }
}
/** Year + month selectors -> a window ('all' = the whole year). */
export function ymWindow(year, month) {
  const y = +year;
  if (month === 'all') return { from: `${y}-01-01`, to: `${y}-12-31` };
  const m = +month;
  return { from: isoOf(new Date(y, m, 1)), to: isoOf(new Date(y, m, lastDay(y, m))) };
}
export function windowLabel(kind, from, to, year) {
  const f = fDate(from), t = fDate(to);
  switch (kind) {
    case 'today': return 'Today · ' + t;
    case 'week': return `Week to date · ${sDate(from)} – ${t}`;
    case 'month': return `Month to date · ${MOF[+to.slice(5, 7) - 1]} ${to.slice(0, 4)}`;
    case 'ytd': return `Year to date ${to.slice(0, 4)}`;
    case 'l12': return 'Last 12 months';
    case 'all': return 'All data';
    case 'ym': return from.slice(0, 4) === to.slice(0, 4) && from.slice(5) === '01-01' && to.slice(5) === '12-31' ? `Full year ${year || from.slice(0, 4)}` : `${MOF[+from.slice(5, 7) - 1]} ${from.slice(0, 4)}`;
    default: return `Custom · ${f} – ${t}`;
  }
}

/** The query string for /api/production/data. */
export function buildQuery(s) {
  const p = new URLSearchParams();
  if (s.from) p.set('from', s.from);
  if (s.to) p.set('to', s.to);
  p.set('period', s.kind || 'custom');
  p.set('scope', s.scope || 'fg');
  for (const k of ['product', 'category', 'status', 'order']) if (s[k] && s[k] !== 'all') p.set(k, s[k]);
  p.set('gran', s.trendG || 'auto');
  return p.toString();
}

/** The four sub-cards of the hero, with the logic of the Sales hero: the NEWEST MONTH of the selected range. Everything shown comes from the
    backend's `hero.latestMonth` block; the titles carry its label, e.g. "Planned production (OCT 2026)", never a hard-coded range. */
export function heroTiles(p, unit) {
  if (!p || !p.hero) return [];
  const blk = p.hero.latestMonth, k = blk.figures, cmp = blk.comparison;
  const pv = cmp && cmp.available ? cmp.figures : null, lab = cmp && cmp.label;
  const d = (a, b) => (pv && lab ? deltaView(a, b, lab) : null);
  const tc = k.target, T = t => `${t} (${blk.label})`;
  return [
    { k: 'plan', label: T('Planned production'), value: fQty(k.plan, unit), unit,
      sub: [d(k.plan, pv && pv.plan)],
      // the delivered quantity of the same period, on the right of the planned figure, with the B2B / B2C split below it in smaller digits
      side: { label: 'Actual', value: fQty(k.act, unit), unit, parts: CHANNELS.map(c => ({ c, v: fQtyU(k.byChannel[c].act, unit) })) } },
    { k: 'ach', label: T('Production achievement'), value: k.achievement == null ? '–' : k.achievement.toFixed(1), unit: '%', bar: k.achievement,
      sub: [pv && pv.achievement != null && k.achievement != null
        ? { tone: k.achievement >= pv.achievement ? 'up' : 'down', text: `${k.achievement >= pv.achievement ? '▲' : '▼'} ${Math.abs(k.achievement - pv.achievement).toFixed(1)} pp vs ${lab}` } : null] },
    { k: 'val', label: T('Actual production cost'), value: k.costed ? fMoney(k.value) : '–', unit: '',
      sub: [{ tone: 'chan', parts: CHANNELS.map(c => ({ c, v: fMoney(k.byChannel[c].value) })) },
        tc && tc.orders ? { tone: 'plain', text: `Target${p.meta && p.meta.targetCost && p.meta.targetCost.source === 'calculated' ? ' (calculated)' : ''} ${fMoney(tc.target)} · variance ${tc.variance > 0 ? '+' : ''}${fMoney(tc.variance)}` } : null],
      warn: k.noCost ? `${k.noCost} producing order${k.noCost > 1 ? 's' : ''} without cost` : '' },
    { k: 'ord', label: T('Process orders'), value: nf(k.orders), unit: '', sub: [`${k.producing} with output in period`] },
  ];
}

/** The headline of the hero, with the logic of the Sales hero: the WHOLE SELECTED RANGE (closed periods only), from the backend's `hero.selection`
    block; compared with the equivalent earlier period of the kind of range picked (hidden before the data start).
    -> { value, actKg, ids, pill, split, dateLine, closedOnly } or null. */
export function heroHeadline(p, unit) {
  if (!p || !p.hero) return null;
  const y = p.hero.selection, k = y.figures, cmp = y.comparison;
  const pv = cmp && cmp.available ? cmp.figures : null;
  const change = pv && pv.act > 0 ? (k.act - pv.act) / pv.act * 100 : null;
  let pill = null;
  if (change != null) pill = { tone: Math.abs(change) < 0.05 ? 'flat' : change > 0 ? 'up' : 'dn', text: `${change > 0 ? '▲ +' : change < 0 ? '▼ ' : '■  '}${change.toFixed(1)}% vs ${cmp.label}` };
  else if (cmp && !cmp.available) pill = { tone: 'flat', text: `No ${cmp.label} in the data` };       // hidden figure, honest message
  return {
    value: fQty(k.act, unit), actKg: k.act, ids: k.ids.act, pill,
    split: CHANNELS.map(c => ({ c, value: fQty(k.byChannel[c].act, unit) })),
    dateLine: `${fDate(y.from)} – ${fDate(y.to)}`, closedOnly: !!(p.window && p.window.sel && p.window.sel.to > y.to),
  };
}

/** Narrow the register rows (search box) – presentation only. */
export function searchOrders(rows, q) {
  const t = (q || '').trim().toLowerCase();
  return t ? rows.filter(o => o.o.includes(t) || o.m.includes(t) || o.d.toLowerCase().includes(t)) : rows;
}
export function sortRows(rows, key, dir, get) {
  const g = get || (o => o[key]);
  return [...rows].sort((a, b) => { const x = g(a), y = g(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
}
export const byIds = (rows, ids) => { const s = new Set(ids); return rows.filter(o => s.has(o.o)); };

export const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const toCsv = (head, lines) => [head, ...lines].map(r => r.map(csvCell).join(',')).join('\n');
export { esc };

/** The two status dots on the filter bar (same pattern as Sales' buildStatus): orange = open period left out of the figures, red = target
    cost unavailable or the load failed. Returns { warn, err } – each null (dot hidden) or { title, body, label, links }. */
export function buildProdStatus(d, error, unit, canLink) {
  let warn = null, err = null;
  const op = d && d.openPeriod, tc = d && d.meta && d.meta.targetCost;
  if (op) {
    warn = {
      title: PC.open.title, label: `${PC.open.title}: ${op.months.join(', ')} – view details`,
      body: [PC.open.body(op.months.join(', '), op.months.length > 1, op.orders, fQtyU(op.planKg, unit), fQtyU(op.actKg, unit)), PC.open.foot].join('\n\n'),
      links: canLink ? [{ label: PC.open.link, act: 'periods' }] : [],
    };
  }
  if (error && !d) err = { title: PC.errorTitle, label: `${PC.errorTitle} – view details`, body: error, links: [] };
  else if (tc && !tc.available) err = { title: PC.target.title, label: `${PC.target.title} – view details`, body: [tc.note, PC.target.foot].join('\n\n'), links: [] };
  return { warn, err };
}

/* ---- orders to follow up: the "!" after an order number and the second status dot (the rule lives in the backend: rules.order_flags) ---- */
/** The tooltip text of a flagged order: the particular status and what is missing. `o` needs st, flags, pq, aq. Empty when the order is not flagged. */
export function flagTip(o) {
  const f = (o && o.flags) || [];
  if (!f.length) return '';
  const name = `${STATUS_NAME[o.st] || o.st} (${o.st})`;
  const done = o.pq ? Math.round(o.aq / o.pq * 100) : null;
  const delivery = o.aq > 0 ? `${done == null ? 'partly' : done + '% of the planned quantity'} delivered so far` : 'nothing delivered';
  if (f.includes('notTeco') && f.includes('notDelivered')) return `Not technically complete: status ${name}. Not fully delivered: SAP delivery-complete status (DLV) is not set, ${delivery}.`;
  if (f.includes('notTeco')) return `Not technically complete: status ${name}.`;
  return `Status ${name}, but not fully delivered: SAP delivery-complete status (DLV) is not set, ${delivery}.`;
}
/** The small exclamation mark right after an order number (HTML for the drawer tables). */
export function flagMarkHtml(o) {
  const t = flagTip(o);
  return t ? `<span class="oflag" role="img" tabindex="0" title="${esc(t)}" aria-label="${esc(t)}">!</span>` : '';
}
/** The second dot of the Production header, right after "Data through": orange while orders need follow-up, green when everything complies.
    -> null (hidden) when there is no reported period yet. */
export function buildProdCompliance(d, unit) {
  const c = d && d.compliance, K = PC.compliance;
  if (!c) return null;
  if (!c.flagged) return { tone: 'ok', title: K.okTitle, label: `${K.okTitle}: all ${c.checked} orders comply – view details`, body: K.okBody(c.checked), links: [] };
  const open = ['REL', 'CRTD'].filter(k => c.byStatus[k]).map(k => `${c.byStatus[k]} ${STATUS_NAME[k].toLowerCase()}`);
  const empty = c.byStatus.TECO || 0;
  const parts = [];
  if (c.notTeco) parts.push(`${c.notTeco} not technically complete (${open.join(', ')})`);
  if (empty) parts.push(`${empty} technically complete with nothing delivered`);
  const head = `${c.flagged} of ${c.checked} orders in the reported periods need follow-up: ${parts.join(' and ')}. In total ${c.notDelivered} ${c.notDelivered === 1 ? 'is' : 'are'} not fully delivered (SAP delivery-complete status DLV not set).`;
  const impact = c.withCost
    ? `Accounting impact: ${c.withCost} of them carry ${fMoney(c.cost)} of cost that stays in work in process or unsettled variance until the order is completed and settled; only ${fQtyU(c.deliveredKg, unit)} of ${fQtyU(c.plannedKg, unit)} planned has been received into stock.`
    : 'Accounting impact today: none. None of these orders has cost or a goods receipt posted, so no work in process or variance sits on them. They are stale or unused orders that should be completed or closed.';
  return { tone: 'warn', title: K.title, label: `${K.title}: ${c.flagged} order${c.flagged === 1 ? '' : 's'} – view details`, body: [head, impact, K.why].join('\n\n'),
    links: [{ label: K.link, act: 'prod:flagged' }] };
}

/* ---- FROM / TO month pickers (as in Sales): choose whole months; a FROM after TO moves TO, a TO before FROM moves FROM ---- */
/** Last day of a month 'YYYY-MM' as an ISO date. */
export const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
/** Every month 'YYYY-MM' from `first` to `current`, oldest first. */
export function monthOptions(first, current) {
  const out = [];
  let y = +first.slice(0, 4), m = +first.slice(5, 7);
  const ey = +current.slice(0, 4), em = +current.slice(5, 7);
  while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
/** The range after the user picks a month in FROM (`which` = 'from') or TO ('to'): whole months, FROM the 1st, TO the last day. */
export function pickMonth(sel, which, ym) {
  let f = sel.from.slice(0, 7), t = sel.to.slice(0, 7);
  if (which === 'from') { f = ym; if (f > t) t = f; } else { t = ym; if (t < f) f = t; }
  return { from: f + '-01', to: monthEnd(t) };
}


/** Indexes of `n` month columns, newest first (the Products by SKU table shows the latest month right after the total, then going back). */
export const monthsNewestFirst = n => Array.from({ length: n }, (_, i) => n - 1 - i);
