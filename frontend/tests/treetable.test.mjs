// The generic tree table: visibility from the expanded set, single toggle, expand all, collapse all, default (collapsed below the group level),
// keyboard, aria-expanded, and the DOM helpers (run against a tiny fake DOM, so toggling is exercised without a browser).
import assert from 'node:assert/strict';
import { isActivation, levels, visibleIds, toggleId, expandAll, collapseAll, defaultExpanded, treeTableHtml, applyTree, toggleRow, setAll, treeHandlers } from '../src/lib/treeTable.js';

const rows = [
  { id: 'g1', parent: null, toggle: true, cells: ['Materials', '1'] },
  { id: 'a1', parent: 'g1', toggle: true, cells: ['51100000', '2'] },
  { id: 'o1', parent: 'a1', toggle: true, cells: ['Maize', '3'] },
  { id: 'd1', parent: 'o1', toggle: false, cells: ['doc 10', '4'] },
  { id: 'o2', parent: 'a1', toggle: false, cells: ['Sugar', '5'] },
  { id: 'g2', parent: null, toggle: true, cells: ['Utilities', '6'] },
  { id: 'a2', parent: 'g2', toggle: false, cells: ['94301000', '7'] },
  { id: 'tot', parent: null, toggle: false, keep: true, cells: ['Total', '8'] },
];
const ids = s => [...s].sort();

// depth and visibility
assert.equal(levels(rows).get('d1'), 3);
assert.deepEqual(ids(visibleIds(rows, new Set())), ['g1', 'g2', 'tot']);                       // everything collapsed: only the roots
assert.deepEqual(ids(visibleIds(rows, new Set(['g1']))), ['a1', 'g1', 'g2', 'tot']);           // a group opened shows its accounts
assert.deepEqual(ids(visibleIds(rows, new Set(['a1']))), ['g1', 'g2', 'tot']);                 // an expanded child under a collapsed parent stays hidden
assert.deepEqual(ids(visibleIds(rows, expandAll(rows))), ['a1', 'a2', 'd1', 'g1', 'g2', 'o1', 'o2', 'tot']);

// single row, expand all, collapse all, default
let ex = defaultExpanded(rows);
assert.deepEqual(ids(ex), ['g1', 'g2']);                                                      // collapsed by default at the G/L level
ex = toggleId(ex, 'a1');
assert.ok(ex.has('a1') && visibleIds(rows, ex).has('o1'));
ex = toggleId(ex, 'a1');
assert.ok(!ex.has('a1') && !visibleIds(rows, ex).has('o1'));
assert.deepEqual(ids(expandAll(rows)), ['a1', 'g1', 'g2', 'o1']);                              // only rows that can toggle
assert.equal(collapseAll().size, 0);
assert.equal(toggleId(new Set(), 'x').size, 1);                                                // pure: the input is never mutated
const before = new Set(['g1']); toggleId(before, 'g1'); assert.ok(before.has('g1'));

// markup: aria, roles, keyboard reachability, hidden rows, tools, nothing broken
const cols = [{ label: 'Origin' }, { label: 'Value', num: true }];
const html = treeTableHtml({ id: 't', columns: cols, rows, caption: 'Test tree' });
assert.match(html, /data-tt-all="expand"/); assert.match(html, /data-tt-all="collapse"/);
assert.match(html, /aria-label="Test tree"/);
const row = id => html.match(new RegExp(`<tr [^>]*data-tt-id="${id}"[^>]*>`))[0];
assert.match(row('g1'), /role="button"/); assert.match(row('g1'), /tabindex="0"/); assert.match(row('g1'), /aria-expanded="true"/);
assert.match(row('a1'), /aria-expanded="false"/); assert.match(row('o1'), /hidden/); assert.doesNotMatch(row('a1'), /\shidden/);
assert.doesNotMatch(row('d1'), /role="button"/); assert.doesNotMatch(row('d1'), /aria-expanded/);   // a leaf is not a toggle
assert.doesNotMatch(row('tot'), /hidden/); assert.match(row('tot'), /data-keep="1"/);              // totals never collapse
assert.doesNotMatch(html, /undefined|NaN|\[object Object\]/);
assert.match(html, /class="tt-first" style="--tt-depth:2"/);                                       // indentation comes from the depth

// ---- DOM helpers on a tiny fake DOM ---------------------------------------------------------------------------------------------------
class El {
  constructor(a) { this.attrs = { ...a }; this.dataset = {}; this.hidden = false; this.chev = { textContent: '' }; for (const [k, v] of Object.entries(a)) if (k.startsWith('data-tt-')) this.dataset['tt' + k.slice(8).replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase())] = v; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  hasAttribute(k) { return k in this.attrs; }
  querySelector(sel) { return sel === '.tt-chev' ? this.chev : null; }
  closest() { return this.root; }
}
const dom = ex0 => {
  const els = rows.map(r => new El({ 'data-tt-id': r.id, ...(r.parent ? { 'data-tt-parent': r.parent } : {}), ...(r.toggle ? { 'data-tt-toggle': '1', 'aria-expanded': String(ex0.has(r.id)) } : {}) }));
  const root = { querySelectorAll: () => els };
  els.forEach(e => { e.root = root; });
  return { root, els, byId: id => els.find(e => e.dataset.ttId === id) };
};
let d = dom(defaultExpanded(rows));
applyTree(d.root);
assert.deepEqual(d.els.filter(e => !e.hidden).map(e => e.dataset.ttId), ['g1', 'a1', 'g2', 'a2', 'tot']);
toggleRow(d.byId('a1'));                                                                         // single row: open G/L account a1
assert.equal(d.byId('a1').getAttribute('aria-expanded'), 'true');
assert.deepEqual(d.els.filter(e => !e.hidden).map(e => e.dataset.ttId), ['g1', 'a1', 'o1', 'o2', 'g2', 'a2', 'tot']);
assert.equal(d.byId('a1').chev.textContent, 'â–¾');
toggleRow(d.byId('a1')); assert.equal(d.byId('a1').chev.textContent, 'â–¸');
toggleRow(d.byId('tot'));                                                                        // a non-toggle row ignores the call
assert.equal(d.byId('tot').getAttribute('aria-expanded'), null);
setAll(d.root, true);                                                                            // expand all
assert.equal(d.els.filter(e => !e.hidden).length, rows.length);
assert.ok(d.els.filter(e => e.hasAttribute('data-tt-toggle')).every(e => e.getAttribute('aria-expanded') === 'true'));
setAll(d.root, false);                                                                           // collapse all
assert.deepEqual(d.els.filter(e => !e.hidden).map(e => e.dataset.ttId), ['g1', 'g2', 'tot']);

// the drawer's handlers: a toggle row and the two buttons
const hs = treeHandlers();
assert.deepEqual(hs.map(h => h.sel), ['[data-tt-all]', 'tr[data-tt-toggle]', '[data-tt-ccy]']);
d = dom(defaultExpanded(rows));
const btn = { dataset: { ttAll: 'expand' }, closest: () => d.root };
hs[0].fn(btn); assert.equal(d.els.filter(e => !e.hidden).length, rows.length);
btn.dataset.ttAll = 'collapse'; hs[0].fn(btn); assert.equal(d.els.filter(e => !e.hidden).length, 3);
applyTree(d.root);
hs[1].fn(d.byId('g1')); assert.equal(d.byId('a1').hidden, false);                                // Enter / Space on a toggle row is a click on it (DrillDrawer's onBodyKey)

// the currency switch: a class on the table root, the button names the other currency
const cls = new Set(); const root2 = { classList: { toggle: c => (cls.has(c) ? (cls.delete(c), false) : (cls.add(c), true)) } };
const cb = { textContent: 'Showing USD Â· switch to RWF', dataset: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, closest: () => root2 };
hs[2].fn(cb);
assert.ok(cls.has('ccy-lcl')); assert.equal(cb.textContent, 'Showing RWF Â· switch to USD'); assert.equal(cb.attrs['aria-pressed'], 'true');
hs[2].fn(cb);
assert.ok(!cls.has('ccy-lcl')); assert.equal(cb.textContent, 'Showing USD Â· switch to RWF'); assert.equal(cb.attrs['aria-pressed'], 'false');
assert.match(treeTableHtml({ id: 'x', columns: [{ label: 'Origin' }], rows: [], expanded: new Set(), tools: '<button data-tt-ccy="1">c</button>' }), /data-tt-ccy="1">c<\/button><\/div>/);   // extra tools sit with Expand all / Collapse all

// keyboard: Enter and Space activate a button-like row; other keys and non-buttons do not
assert.ok(isActivation('Enter', true)); assert.ok(isActivation(' ', true));
assert.ok(!isActivation('a', true)); assert.ok(!isActivation('Enter', false)); assert.ok(!isActivation('Tab', true));

console.log('treetable tests passed');

