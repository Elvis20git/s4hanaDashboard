/* A generic, expandable/collapsible tree table (used by the Production "Cost details" table; nothing in here knows about production).

   The drill-down drawer renders its body as an HTML string, so the tree is also an HTML string: every row carries data-tt-id and
   data-tt-parent, a toggle row has role="button" tabindex="0" aria-expanded and data-tt-toggle. Visibility is a pure function of the set of
   expanded ids (`visibleIds`), and the DOM helpers below apply it without re-rendering – so toggling never resets the drawer's scroll or focus.

   Row model:  { id, parent: id | null, cells: [html, …], toggle: boolean, cls?: string, keep?: boolean, label?: string }
   The first cell is the Origin column: it receives the chevron and the indentation (level = depth in the tree). */
import { esc } from './format.js';

/** Depth of every row (0 for roots). */
export function levels(rows) {
  const by = new Map(rows.map(r => [r.id, r]));
  const depth = id => { const r = by.get(id); return r && r.parent != null && by.has(r.parent) ? 1 + depth(r.parent) : 0; };
  return new Map(rows.map(r => [r.id, depth(r.id)]));
}

/** Ids of the rows that are visible: a row shows when every ancestor is expanded. */
export function visibleIds(rows, expanded) {
  const by = new Map(rows.map(r => [r.id, r]));
  const shown = id => { const r = by.get(id); return !r || r.parent == null || !by.has(r.parent) || (expanded.has(r.parent) && shown(r.parent)); };
  return new Set(rows.filter(r => shown(r.id)).map(r => r.id));
}

export const toggleId = (expanded, id) => { const n = new Set(expanded); n.has(id) ? n.delete(id) : n.add(id); return n; };
export const expandAll = rows => new Set(rows.filter(r => r.toggle).map(r => r.id));
export const collapseAll = () => new Set();
/** The ids expanded at the start: the roots' children are visible (collapsed from the second level down). */
export const defaultExpanded = rows => new Set(rows.filter(r => r.toggle && r.parent == null).map(r => r.id));

const attr = s => esc(String(s));

/** The table markup. `columns` = [{ label, num?: boolean, title?: string }]; `expanded` = the initial expanded ids. */
export function treeTableHtml({ id, columns, rows, expanded, caption, tools: extra = '' }) {
  const exp = expanded || defaultExpanded(rows), vis = visibleIds(rows, exp), lv = levels(rows);
  const head = `<thead><tr>${columns.map((c, i) => `<th${c.num ? ' class="num"' : ''}${c.title ? ` title="${attr(c.title)}"` : ''}${i === 0 ? ' scope="col"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead>`;
  const body = rows.map(r => {
    const d = lv.get(r.id) || 0, open = exp.has(r.id);
    const first = `<td class="tt-first" style="--tt-depth:${d}"><span class="tt-ind">${r.toggle ? `<i class="tt-chev" aria-hidden="true">${open ? '▾' : '▸'}</i>` : '<i class="tt-chev none" aria-hidden="true"></i>'}${r.cells[0]}</span></td>`;
    const rest = r.cells.slice(1).map((c, i) => `<td${columns[i + 1] && columns[i + 1].num ? ' class="num"' : ''}>${c}</td>`).join('');
    const a = [`class="tt-row${r.cls ? ' ' + r.cls : ''}"`, `data-tt-id="${attr(r.id)}"`, r.parent == null ? '' : `data-tt-parent="${attr(r.parent)}"`, `data-tt-level="${d}"`,
      r.keep ? 'data-keep="1"' : '', vis.has(r.id) ? '' : 'hidden',
      r.toggle ? `role="button" tabindex="0" data-tt-toggle="1" aria-expanded="${open}"${r.label ? ` aria-label="${attr(r.label)}"` : ''}` : ''].filter(Boolean).join(' ');
    return `<tr ${a}>${first}${rest}</tr>`;
  }).join('');
  const tools = `<div class="tt-tools"><button type="button" class="btn" data-tt-all="expand">Expand all</button><button type="button" class="btn" data-tt-all="collapse">Collapse all</button>${extra}</div>`;
  return `<div class="tt" id="${attr(id)}">${tools}<div class="scroll-soft tt-scroll"><table class="tbl tt-table"${caption ? ` aria-label="${attr(caption)}"` : ''}>${head}<tbody>${body}</tbody></table></div></div>`;
}

// ---------------------------------------------------------------------------------------------------- DOM helpers (no re-render)
const rowsOf = root => [...root.querySelectorAll('tr[data-tt-id]')];
function modelOf(root) { return rowsOf(root).map(tr => ({ id: tr.dataset.ttId, parent: tr.dataset.ttParent || null, toggle: tr.hasAttribute('data-tt-toggle') })); }
const expandedOf = root => new Set(rowsOf(root).filter(tr => tr.getAttribute('aria-expanded') === 'true').map(tr => tr.dataset.ttId));

/** Show/hide rows and sync the chevrons from the aria-expanded state. */
export function applyTree(root) {
  const vis = visibleIds(modelOf(root), expandedOf(root));
  for (const tr of rowsOf(root)) {
    tr.hidden = !vis.has(tr.dataset.ttId);
    const chev = tr.querySelector('.tt-chev');
    if (chev && tr.hasAttribute('data-tt-toggle')) chev.textContent = tr.getAttribute('aria-expanded') === 'true' ? '▾' : '▸';
  }
}
export function toggleRow(el) {
  const root = el.closest('.tt');
  if (!root || !el.hasAttribute('data-tt-toggle')) return;
  el.setAttribute('aria-expanded', el.getAttribute('aria-expanded') === 'true' ? 'false' : 'true');
  applyTree(root);
}
export function setAll(root, expand) {
  for (const tr of rowsOf(root)) if (tr.hasAttribute('data-tt-toggle')) tr.setAttribute('aria-expanded', expand ? 'true' : 'false');
  applyTree(root);
}
/** The drawer's `on` handlers for any tree table: a toggle row and the Expand all / Collapse all buttons. */
export const treeHandlers = () => [
  { sel: '[data-tt-all]', fn: el => { const root = el.closest('.tt'); if (root) setAll(root, el.dataset.ttAll === 'expand'); } },
  { sel: 'tr[data-tt-toggle]', fn: el => toggleRow(el) },
  { sel: '[data-tt-ccy]', fn: el => { const root = el.closest('.tt'); if (root) setCurrency(root, el); } },
];

/** Does this key event activate a button-like row (Enter or Space on a [role=button] row or toggle)? The drawer calls .click() when it does. */
export const isActivation = (key, matchesButton) => (key === 'Enter' || key === ' ') && !!matchesButton;

/** Switch the amounts of a tree between its two currencies (a class on the table root; nothing is re-rendered). The button names the other currency. */
export function setCurrency(root, btn) {
  const local = root.classList.toggle('ccy-lcl');
  btn.setAttribute('aria-pressed', local ? 'true' : 'false');
  const label = btn.textContent || '';
  const m = label.match(/switch to (\w+)$/);
  const loc = btn.dataset.ttLocal || (m && m[1]) || '';
  btn.dataset.ttLocal = loc;
  btn.textContent = local ? 'Showing ' + loc + ' · switch to USD' : 'Showing USD · switch to ' + loc;
}
