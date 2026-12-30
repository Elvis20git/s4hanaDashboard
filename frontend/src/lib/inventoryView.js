/* Inventory view helpers — pure functions (no DOM, no network), unit-tested in tests/inventory.test.mjs. The server computes every
   figure (analytics/inventory/snapshots.py); this file only formats, filters, sorts and searches rows that are already on the page. */
import { esc } from './format.js';

export const CATS = {
  RM: { n: 'Raw materials', c: 'var(--cat-rm)' }, PKG: { n: 'Packaging', c: 'var(--cat-pkg)' }, FG: { n: 'Finished goods', c: 'var(--cat-fg)' },
  SPR: { n: 'Spare parts', c: 'var(--cat-spr)' }, GIT: { n: 'Goods in transit', c: 'var(--cat-git)' }, OTH: { n: 'Other', c: 'var(--cat-oth)' },
};
export const ORDER = ['RM', 'PKG', 'FG', 'SPR', 'GIT', 'OTH'];
export { esc };

export const nf = (x, d = 0) => Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const val = (m, cur) => (cur === 'usd' ? m.usd : m.rwf);
/** Compact money in the chosen currency. */
export const big = (v, cur) => (cur === 'usd'
  ? (v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + nf(v))
  : (v >= 1e9 ? 'RWF ' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? 'RWF ' + (v / 1e6).toFixed(1) + 'M' : 'RWF ' + nf(v)));
/** Full-precision money (tables, drill-down). */
export const full = (v, cur) => (cur === 'usd' ? '$' + nf(v, 2) : 'RWF ' + nf(v));
export const qn = q => nf(q, Math.abs(q) < 100 && q % 1 ? 2 : 0);
export const qtyBy = list => (list || []).map(u => qn(u.qty) + ' ' + u.uom).join(' + ');
export const fp = p => (p > 0 && p < 0.1 ? '<0.1%' : p.toFixed(1) + '%');
export const share = (v, tot) => (tot ? v / tot * 100 : 0);
export const fDay = s => { if (!s) return '—'; const [y, m, d] = s.split('-'); return `${+d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1]} ${y}`; };

/** Quantities are totalled only within one unit of measure (the server does the same for the category figures). */
export function sumQty(mats) {
  const u = {};
  mats.forEach(m => { u[m.uom] = (u[m.uom] || 0) + m.qty; });
  return Object.entries(u).sort((a, b) => b[1] - a[1]).map(([uom, qty]) => ({ uom, qty }));
}
export const sumVal = (mats, cur) => mats.reduce((s, m) => s + val(m, cur), 0);
export const locOf = l => (l.sloc ? l.sloc + (l.slocd ? ' ' + l.slocd : '') : '(no storage location)');
export const plantOf = l => 'Plant ' + l.plant + (l.plantName ? ' · ' + l.plantName : '');
export const matId = m => m.cat + '|' + m.mat + '|' + m.uom;

/** Change against the previous snapshot: { chg, tone }, or null when there is none to compare with. */
export function change(now, prev) {
  if (prev == null || !prev) return null;
  const chg = (now - prev) / prev * 100;
  return { chg, tone: Math.abs(chg) < 0.05 ? 'flat' : chg > 0 ? 'up' : 'down', text: `${chg >= 0 ? '▲ +' : '▼ '}${chg.toFixed(1)}%` };
}

/** The table / drill selection: category, material group, storage location, plant and a free-text search on code and description. */
export function filterMats(mats, f) {
  const q = (f.q || '').trim().toLowerCase();
  return mats.filter(m => (!f.cat || f.cat === 'all' || m.cat === f.cat) && (!f.grp || f.grp === 'all' || m.grp === f.grp)
    && (!f.loc || f.loc === 'all' || m.lines.some(l => locOf(l) === f.loc)) && (!f.plant || f.plant === 'all' || m.lines.some(l => l.plant === f.plant))
    && (!q || m.mat.toLowerCase().includes(q) || m.desc.toLowerCase().includes(q) || m.lines.some(l => l.batch && l.batch.toLowerCase().includes(q))));
}
export const isNarrowed = f => !!((f.q || '').trim() || (f.grp && f.grp !== 'all') || (f.loc && f.loc !== 'all') || (f.plant && f.plant !== 'all'));

export const SORT_KEYS = {
  cat: m => ORDER.indexOf(m.cat), gl: m => m.gl || '~', mat: m => m.mat, desc: m => m.desc.toLowerCase(), grp: m => m.grp, qty: m => m.qty, uom: m => m.uom,
  val: (m, cur) => val(m, cur), pct: (m, cur) => val(m, cur),
};
export function sortMats(mats, key, dir, cur) {
  const f = SORT_KEYS[key] || SORT_KEYS.val;
  return [...mats].sort((a, b) => { const x = f(a, cur), y = f(b, cur); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
}

export const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const toCsv = (head, lines) => [head, ...lines].map(r => r.map(csvCell).join(',')).join('\n');
export function matCsv(mats, tot) {
  const head = ['Category', 'GL account', 'Material', 'Description', 'Material group', 'Material type', 'Quantity', 'Unit', 'Value RWF', 'Value USD', '% of total value (USD)'];
  return toCsv(head, mats.map(m => [CATS[m.cat].n, m.gl || '', m.mat, m.desc, m.grp, m.mt, m.qty, m.uom, m.rwf, m.usd.toFixed(2), share(m.usd, tot).toFixed(3)]));
}

/** Kigali clock text for the "Stock as at" stamp: '14 Dec 2026, 09:12 (Kigali)'. */
export function fStamp(iso) {
  if (!iso) return '—';
  const d = new Date(new Date(iso).getTime() + 2 * 3600 * 1000);          // Africa/Kigali is UTC+2, no daylight saving
  const p = n => String(n).padStart(2, '0');
  return `${fDay(`${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`)}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} (Kigali)`;
}
export const ymName = ym => fDay(ym + '-01').replace(/^1 /, '');
/** A material's stock lines grouped plant -> storage location -> lines, each level with its own subtotal (the drill-down tree). */
export function groupLines(lines, cur) {
  const v = l => (cur === 'usd' ? l.usd : l.rwf), plants = new Map();
  lines.forEach(l => {
    if (!plants.has(l.plant)) plants.set(l.plant, { plant: l.plant, name: l.plantName, qty: 0, val: 0, locs: new Map() });
    const p = plants.get(l.plant), k = locOf(l);
    if (!p.locs.has(k)) p.locs.set(k, { loc: k, qty: 0, val: 0, lines: [] });
    const x = p.locs.get(k);
    p.qty += l.qty; x.qty += l.qty; p.val += v(l); x.val += v(l); x.lines.push(l);
  });
  return [...plants.values()].sort((a, b) => b.val - a.val).map(p => ({ ...p, locs: [...p.locs.values()].sort((a, b) => b.val - a.val).map(x => ({ ...x, lines: [...x.lines].sort((a, b) => v(b) - v(a)) })) }));
}
export const ageTone = d => (d == null ? 'none' : d <= 7 ? 'final' : d <= 30 ? 'provisional' : 'bad');

export const NO_GL = 'No GL account';
export const glLabel = (acct, names) => (acct ? acct + (names && names[acct] ? ' · ' + names[acct] : '') : NO_GL);
/** The selection grouped by stock G/L account: value, materials, valuation classes and categories per account, largest value first.
    `balances` (RWF, ledger 0L) is attached only when the selection is the whole stock — a filtered selection has no ledger balance to compare. */
export function glRows(mats, cur, balances) {
  const by = new Map();
  mats.forEach(m => {
    const k = m.gl || '';
    if (!by.has(k)) by.set(k, { acct: k, n: 0, val: 0, rwf: 0, classes: new Set(), cats: new Map(), mats: [] });
    const g = by.get(k), v = val(m, cur);
    g.n += 1; g.val += v; g.rwf += m.rwf; g.mats.push(m);
    if (m.vc) g.classes.add(m.vc);
    g.cats.set(m.cat, (g.cats.get(m.cat) || 0) + v);
  });
  return [...by.values()].sort((a, b) => (a.acct === '') - (b.acct === '') || b.val - a.val).map(g => {
    const bal = balances && g.acct && balances[g.acct] != null ? balances[g.acct] : null;
    return { ...g, classes: [...g.classes].sort(), cats: ORDER.filter(k => g.cats.has(k)).map(k => ({ k, v: g.cats.get(k) })), balance: bal, diff: bal == null ? null : g.rwf - bal };
  });
}
/** The materials of the current table filters (the same selection the breakdown shows). */
export const selection = (mats, s) => filterMats(mats, { cat: s.cat, grp: s.grp, loc: s.loc, plant: s.plant, q: s.q });
export const glCsv = rows => toCsv(['GL account', 'Valuation classes', 'Materials', 'Value USD', 'Value RWF', 'G/L balance RWF', 'Difference RWF'],
  rows.map(r => [r.acct || NO_GL, r.classes.join(' '), r.n, r.mats.reduce((x, m) => x + m.usd, 0).toFixed(2), r.rwf, r.balance == null ? '' : r.balance, r.diff == null ? '' : r.diff]));

/* ---- reporting date: Year / Month / day picker ---------------------------------------------------------------------------------------
   SAP only gives stock "now", so a day is answered by the newest saved read on or before it (the server's resolve()). These helpers only build
   the date to ask for; the server decides which read answers. */
const pad = n => String(n).padStart(2, '0');
export const monthEnd = (y, m) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(+y, +m, 0)).getUTCDate())}`;      // m = 1..12
export const clampDate = (d, min, max) => (d < min ? min : d > max ? max : d);
export const yearsBetween = (first, last) => Array.from({ length: +last.slice(0, 4) - +first.slice(0, 4) + 1 }, (_, i) => String(+first.slice(0, 4) + i));
/** Months (1..12) of a year that fall inside [first, last]: the others are shown but disabled. */
export const monthEnabled = (y, m, first, last) => { const ym = `${y}-${pad(m)}`; return ym >= first.slice(0, 7) && ym <= last.slice(0, 7); };
/** The day to ask for when a year or month is picked: that month's last day, kept inside the saved range. */
export const pickMonthDate = (y, m, first, last) => clampDate(monthEnd(y, m), first, last);
/** The year picked while a month is selected: keep the month if the year has it, else the nearest month the data covers. */
export function pickYearDate(y, m, first, last) {
  const lo = y === first.slice(0, 4) ? +first.slice(5, 7) : 1, hi = y === last.slice(0, 4) ? +last.slice(5, 7) : 12;
  return pickMonthDate(y, Math.min(Math.max(m, lo), hi), first, last);
}
/** The month-end before `day` (the last day of the previous month), or null when it is before the first period. */
export function prevMonthEnd(day, first) {
  const y = +day.slice(0, 4), m = +day.slice(5, 7), e = m === 1 ? monthEnd(y - 1, 12) : monthEnd(y, m - 1);
  return e >= first ? e : null;
}
