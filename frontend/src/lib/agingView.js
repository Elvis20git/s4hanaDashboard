// AR / AP aging presentation helpers. The BACKEND owns every figure, status and category (backend/analytics/aging/rules.py); this file only
// formats, filters what is already on the page, sorts, and builds the key-date presets and the CSV of a drill-down.
import { formatMoneyCompact } from './format.js';
import { fDay, fStamp, ymName } from './inventoryView.js';

export { fDay, fStamp, ymName };

export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The six categories, in order, with the colour token each one is drawn in (not-yet-due is calm, the oldest is the warmest). */
export const BUCKETS = [
  { k: 'notdue', label: 'Not yet due', c: 'var(--color-green)' },
  { k: 'd1_30', label: '1–30 days', c: 'var(--color-mint)' },
  { k: 'd31_60', label: '31–60 days', c: 'var(--color-gold)' },
  { k: 'd61_90', label: '61–90 days', c: 'var(--color-amber)' },
  { k: 'd90p', label: 'Above 90 days', c: 'var(--color-clay)' },
  { k: 'nodue', label: 'No due date', c: 'var(--color-tx-3)' },
];
export const BUCKET_LABEL = Object.fromEntries(BUCKETS.map(b => [b.k, b.label]));
export const SIDE = {
  AR: { p: 'Customer', pp: 'Customers', t: 'Receivables', ab: 'AR', col: 'var(--color-green)' },
  AP: { p: 'Supplier', pp: 'Suppliers', t: 'Payables', ab: 'AP', col: 'var(--color-gold)' },
};

const nf = (v, d = 0) => Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const neg = v => (v < 0 && Math.round(Math.abs(v) * 100) !== 0 ? '−' : '');

/** Compact money, signed: $2.34M · −$1.76M · RWF 1.31B. */
export function mc(v, cur) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (cur === 'usd') return formatMoneyCompact(v).replace('-', '−');
  const a = Math.abs(v);
  const t = a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : nf(a);
  return neg(v) + 'RWF ' + t;
}
/** Full precision money for tables and drill-downs. */
export function mf(v, cur) {
  if (v == null || !Number.isFinite(v)) return '—';
  return neg(v) + (cur === 'usd' ? '$' + nf(v, 2) : 'RWF ' + nf(v));
}
/** Table cell money without the symbol (the column heading says the currency). */
export const mn = (v, cur) => (v == null || !Number.isFinite(v) ? '—' : neg(v) + nf(v, cur === 'usd' ? 2 : 0));
export const pc = p => (p == null || !Number.isFinite(p) ? '—' : p.toFixed(1) + '%');
export const qn = n => (n == null || !Number.isFinite(n) ? '—' : Math.round(n).toLocaleString('en-US'));
export const tone = v => (v < 0 ? 'neg' : '');

/** "12 days overdue" · "Due today" · "Due in 5 days" · "No due date". */
export function dueText(dy) {
  if (dy == null) return 'No due date';
  if (dy === 0) return 'Due today';
  return dy > 0 ? `${dy} day${dy === 1 ? '' : 's'} overdue` : `Due in ${-dy} day${dy === -1 ? '' : 's'}`;
}

export const FILTERS0 = { view: 'all', customer: '', supplier: '', bucket: '', due: '', type: '', year: '' };
export const isNarrowed = f => Object.keys(FILTERS0).some(k => (f[k] || '') !== FILTERS0[k]);
export const queryOf = ({ key, cur, filters }) => {
  const q = new URLSearchParams();
  if (key) q.set('key', key);
  q.set('cur', cur);
  Object.entries(filters).forEach(([k, v]) => { if (v && v !== 'all') q.set(k, v); });
  return q.toString();
};
export const DUE_LABEL = { overdue: 'Overdue', notdue: 'Not yet due', nodue: 'No due date' };
/** The chips that say which filters are on: [[key, "Customer: 1000001 NCDA"]…]. */
export function chips(f, opts) {
  const nm = (list, id) => { const x = (list || []).find(o => o.id === id); return x ? `${id} · ${x.name}` : id; };
  const out = [];
  if (f.view !== 'all') out.push(['view', 'View: ' + SIDE[f.view].t]);
  if (f.customer) out.push(['customer', 'Customer: ' + nm(opts.customers, f.customer)]);
  if (f.supplier) out.push(['supplier', 'Supplier: ' + nm(opts.suppliers, f.supplier)]);
  if (f.bucket) out.push(['bucket', 'Category: ' + BUCKET_LABEL[f.bucket]]);
  if (f.due) out.push(['due', 'Status: ' + DUE_LABEL[f.due]]);
  if (f.type) out.push(['type', 'Entry type: ' + f.type]);
  if (f.year) out.push(['year', 'Posted in ' + f.year]);
  return out;
}

// ---- dates (plain strings, never a timezone) ------------------------------------------------------------------------------------------
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const monthEnd = (y, m) => iso(new Date(Date.UTC(y, m, 0)));
export const addDays = (s, n) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

/** Key-date presets: Today, Last month-end, and the month-ends before it (down to the first posting). `today` = Kigali today from the server. */
export function presets(today, first, n = 6) {
  const out = [{ k: 'today', label: 'Today', date: today }];
  let [y, m] = today.split('-').map(Number);
  m -= 1; if (m === 0) { m = 12; y -= 1; }
  for (let i = 0; i < n + 1; i++) {
    const e = monthEnd(y, m);
    if (e >= first && e < today) out.push({ k: 'me' + e, label: i === 0 ? 'Last month-end' : ymName(e.slice(0, 7)) + ' month-end', date: e });
    m -= 1; if (m === 0) { m = 12; y -= 1; }
  }
  return out;
}
export const clampKey = (d, first, today) => (!d ? today : d < first ? first : d > today ? today : d);

// ---- lists ---------------------------------------------------------------------------------------------------------------------------
const lc = s => String(s ?? '').toLowerCase();
export const filterParties = (list, q) => {
  const t = lc(q).trim();
  return t ? list.filter(p => lc(p.id).includes(t) || lc(p.name).includes(t)) : list;
};
export const sortParties = (list, k, dir) => {
  const get = { id: p => p.id, name: p => lc(p.name), total: p => p.total, overdue: p => p.overdue, n: p => p.n, maxDays: p => (p.maxDays == null ? -1 : p.maxDays) };
  const f = get[k] || (p => (p.b[k] ? p.b[k][0] : 0));
  return [...list].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.id < b.id ? -1 : 1); });
};
export const filterItems = (items, q) => {
  const t = lc(q).trim();
  return t ? items.filter(i => [i.doc, i.p, i.pn, i.a, i.t, i.gl].some(x => lc(x).includes(t))) : items;
};
export const sortItems = (items, k, dir, cur) => {
  const get = { usd: i => i.usd, rwf: i => i.rwf, amt: i => i[cur], dy: i => (i.dy == null ? -1e9 : i.dy), po: i => i.po || '', du: i => i.du || '', pn: i => lc(i.pn), doc: i => i.doc, t: i => i.t, s: i => i.s, b: i => i.b };
  const f = get[k] || (i => i.doc);
  return [...items].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.i - b.i); });
};

/** CSV text from rows of objects (drill-down exports and the small tables). */
export function csv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\n');
}

/** Share of the largest absolute value, for the width of a bar (0–100). */
export const barPct = (v, max) => (max > 0 ? Math.min(100, Math.abs(v) / max * 100) : 0);

/** Items of the payload that carry a data-quality flag `id`. */
export const flagged = (items, id) => items.filter(i => i.q.includes(id));
export const sumBy = (items, cur) => items.reduce((s, i) => s + i[cur], 0);
