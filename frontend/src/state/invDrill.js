/* Inventory drill-down: the same drawer as Sales / Production (state/drill.js commitDrill). Three levels —
   all categories → one category's materials → one material's stock lines (plant · storage location · batch · stock type) — each with a
   reconciliation line: the figure that was clicked equals the sum of the lines below it. The drawer's own box filters the rows. */
import { commitDrill } from './drill.js';
import { api } from './store.js';
import { getInv } from './invStore.js';
import { CATS, esc, big, full, qn, qtyBy, fp, share, val, locOf, matId, plantOf, groupLines, fDay, selection, glRows, glLabel, NO_GL, isNarrowed } from '../lib/inventoryView.js';

let trail = [];
let pending = [];
const onCrumb = i => { const t = trail[i]; if (!t) return; trail = trail.slice(0, i); t.go(); };
const commit = view => { const checks = pending; pending = []; commitDrill({ resetFilter: true, refHeader: true, onCrumb, crumb: trail.map(t => ({ label: t.label })), checks, ...view }, true); };
const cur = () => getInv().cur;
const rows = () => (getInv().data && getInv().data.mats) || [];
const total = () => { const d = getInv().data; return cur() === 'usd' ? d.total.usd : d.total.rwf; };
const asOfText = () => 'Stock at ' + getInv().data.meta.asOf;

function recon(label, expected, parts) {
  const c = cur(), actual = parts.reduce((s, x) => s + x, 0);
  const ok = Math.abs(expected - actual) < (c === 'usd' ? 0.05 * Math.max(1, parts.length) : 0.5 * Math.max(1, parts.length));
  const shown = parts.slice(0, 6).map(x => full(x, c)).join(' + ') + (parts.length > 6 ? ` + … ${parts.length - 6} more` : '');
  pending.push({ ok, html: `<b>${ok ? 'Reconciles' : 'Does not reconcile'}</b> — ${esc(label)} (${full(expected, c)}) ${ok ? 'equals' : 'differs from'} the sum of the ${parts.length} line${parts.length === 1 ? '' : 's'} below.<div class="eq">${full(actual, c)} = ${shown}</div>` });
}
/** The duplicate-row defect of the SAP view, as one more line of the reconciliation dot (orange until the view is fixed and it triggers 0 times). */
function qualityCheck(d) {
  const q = d.meta.quality || {};
  if (q.keys == null) return;
  const ok = !q.droppedRows && !q.severalValued;
  pending.push({ ok, html: ok ? '<b>Data quality</b> — the SAP stock view returned every stock line once.'
    : `<b>Data quality</b> — the SAP stock view returned ${qn(q.droppedRows)} duplicate row${q.droppedRows === 1 ? '' : 's'} (each stock line twice, one copy at zero value); one copy per line is used and quantities are counted once. ${qn(q.zeroValueLines)} line${q.zeroValueLines === 1 ? ' has' : 's have'} a genuine zero value and ${q.zeroValueLines === 1 ? 'is' : 'are'} kept.${q.severalValued ? ` <b>${q.severalValued} line(s) had more than one valued copy — check the view.</b>` : ''}` });
}
const dot = k => `<i class="sw" style="background:${CATS[k].c}"></i>`;

/** Level 1 — every category (hero total). */
export function openCategories() {
  const d = getInv().data, c = cur(), tot = total();
  const list = d.cats.map(x => ({ ...x, v: c === 'usd' ? x.usd : x.rwf })).sort((a, b) => b.v - a.v);
  recon('Total inventory value', tot, list.map(x => x.v));
  qualityCheck(d);
  trail = [{ label: 'Inventory', go: openCategories }];
  commit({
    title: 'Inventory by category', eyebrow: 'Inventory', grain: esc(asOfText()),
    stats: [['Total value', full(tot, c)], ['Materials', qn(d.total.materials)], ['Stock lines', qn(d.total.lines)]],
    card: null, count: `${list.length} categories`,
    body: `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Category</th><th>Materials</th><th>Value</th><th>Share</th></tr></thead><tbody>${list.map(x =>
      `<tr data-k="${x.k}" role="button" tabindex="0"><td>${dot(x.k)} ${esc(x.name)}<div class="sub">${esc(qtyBy(x.qty))}${x.k === 'GIT' ? ' · counted once, not in raw materials' : ''}</div></td><td>${x.n}</td><td><b>${big(x.v, c)}</b></td><td>${fp(share(x.v, tot))}</td></tr>`).join('')}</tbody></table></div>`,
    on: [{ sel: 'tr[data-k]', fn: el => openCategory(el.dataset.k, true) }],
    exportRows: list.map(x => ({ category: x.name, materials: x.n, value_usd: x.usd, value_rwf: x.rwf, share_pct: +share(x.v, tot).toFixed(3) })),
    exportName: 'Inventory by category',
  });
}

/** Level 2 — the materials of one category. */
export function openCategory(k, deeper) {
  const d = getInv().data, c = cur(), tot = total(), cs = d.cats.find(x => x.k === k);
  const list = rows().filter(m => m.cat === k).sort((a, b) => val(b, c) - val(a, c)), v = c === 'usd' ? cs.usd : cs.rwf;
  recon(`${CATS[k].n} value`, v, list.map(m => val(m, c)));
  qualityCheck(d);
  const head = { label: 'Inventory', go: openCategories };
  trail = deeper ? [head, { label: CATS[k].n, go: () => openCategory(k, true) }] : [{ label: CATS[k].n, go: () => openCategory(k) }];
  commit({
    title: CATS[k].n, eyebrow: 'Category', grain: esc(asOfText()),
    stats: [['Value', full(v, c)], ['Share of total', fp(share(v, tot))], ['Quantity', qtyBy(cs.qty) || '—']],
    card: null, count: `${list.length} material${list.length === 1 ? '' : 's'}`,
    body: `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Material</th><th>Group</th><th>GL account</th><th>Quantity</th><th>Value</th><th>Share</th></tr></thead><tbody>${list.map(m =>
      `<tr data-id="${esc(matId(m))}" role="button" tabindex="0"><td><b>${esc(m.mat)}</b><div class="sub">${esc(m.desc)}</div></td><td>${esc(m.grp)}</td><td>${m.gl ? esc(m.gl) : '—'}</td><td>${qn(m.qty)} ${esc(m.uom)}</td><td><b>${full(val(m, c), c)}</b></td><td>${fp(share(val(m, c), tot))}</td></tr>`).join('')}</tbody></table></div>`,
    on: [{ sel: 'tr[data-id]', fn: el => { const m = rows().find(x => matId(x) === el.dataset.id); if (m) openMaterial(m, true, deeper); } }],
    exportRows: list.map(m => ({ material: m.mat, description: m.desc, group: m.grp, type: m.mt, quantity: m.qty, unit: m.uom, value_usd: m.usd, value_rwf: m.rwf })),
    exportName: CATS[k].n,
  });
}

/** Level 3 — one material: plant -> storage location -> batch lines, each level with its subtotal. A batch line opens the batch level. */
export function openMaterial(m, deeper, viaAll) {
  const c = cur(), tot = total(), v = val(m, c), lv = l => (c === 'usd' ? l.usd : l.rwf), lines = m.lines;
  recon(`${m.mat} value`, v, lines.map(lv));
  const cat = { label: CATS[m.cat].n, go: () => openCategory(m.cat, viaAll) };
  const here = () => openMaterial(m, deeper, viaAll);
  trail = deeper ? [...(viaAll ? [{ label: 'Inventory', go: openCategories }] : []), cat, { label: m.mat, go: here }] : [{ label: m.mat, go: here }];
  const base = trail.slice(), groups = groupLines(lines, c);
  const row = (l, i) => `<tr ${l.batch ? `data-b="${i}" role="button" tabindex="0"` : ''}><td>${l.batch ? esc(l.batch) + ' <span class="sub">batch details ›</span>' : '<span class="sub">no batch</span>'}</td><td>${esc(l.st)}</td><td>${qn(l.qty)} ${esc(m.uom)}</td><td><b>${full(lv(l), c)}</b></td><td>${fp(share(lv(l), v))}</td></tr>`;
  let n = 0;
  const body = groups.map(p => `<tr class="grp" data-keep><td colspan="2">${esc(plantOf({ plant: p.plant, plantName: p.name }))}</td><td>${qn(p.qty)} ${esc(m.uom)}</td><td><b>${full(p.val, c)}</b></td><td>${fp(share(p.val, v))}</td></tr>`
    + p.locs.map(x => `<tr class="inv-loc" data-keep><td colspan="2">${x.loc.startsWith('(') ? esc(x.loc) : 'Storage location ' + esc(x.loc)}</td><td>${qn(x.qty)} ${esc(m.uom)}</td><td>${full(x.val, c)}</td><td>${fp(share(x.val, v))}</td></tr>`
      + x.lines.map(l => { const i = n++; return row(l, i); }).join('')).join('')).join('');
  const flat = groups.flatMap(p => p.locs.flatMap(x => x.lines));
  commit({
    title: m.desc || m.mat, eyebrow: `Material ${m.mat}`, grain: esc(`${CATS[m.cat].n} · ${m.grp} · ${m.type} · GL ${m.gl || '—'}${m.vc ? ' (class ' + m.vc + ')' : ''} · ${asOfText()}`),
    stats: [['Quantity', `${qn(m.qty)} ${m.uom}`], ['Value', full(v, c)], ['Share of total', fp(share(v, tot))]],
    card: null, count: `${lines.length} stock line${lines.length === 1 ? '' : 's'} · ${groups.length} plant${groups.length === 1 ? '' : 's'}`,
    body: `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Batch</th><th>Stock type</th><th>Quantity</th><th>Value</th><th>Share</th></tr></thead><tbody>${body}</tbody></table></div>`,
    on: [{ sel: 'tr[data-b]', fn: el => { const l = flat[+el.dataset.b]; if (l) openBatch(m, l, base); } }],
    exportRows: flat.map(l => ({ material: m.mat, plant: l.plant, plant_name: l.plantName, storage_location: locOf(l), batch: l.batch, stock_type: l.st, quantity: l.qty, unit: m.uom, value_usd: l.usd, value_rwf: l.rwf })),
    exportName: 'Material ' + m.mat,
  });
}

const yn = b => (b ? 'Yes' : 'No');
/** Level 4 — one batch: SAP batch master data (API_BATCH_SRV) and its movement history (material documents). Fetched when opened. */
export async function openBatch(m, l, base) {
  const c = cur(), lv = c === 'usd' ? l.usd : l.rwf, label = `Batch ${l.batch}`;
  trail = [...base, { label, go: () => openBatch(m, l, base) }];
  const keep = trail.slice(), head = { title: `${m.desc || m.mat} · ${l.batch}`, eyebrow: label, grain: esc(`${plantOf(l)} · ${locOf(l)} · ${l.st}`), card: null, on: [], exportRows: [], exportName: 'Batch ' + l.batch };
  const stats = [['Quantity', `${qn(l.qty)} ${m.uom}`], ['Value', full(lv, c)], ['Stock type', l.st]];
  commit({ ...head, stats, count: '', body: '<div class="qnote" role="status">Loading the batch from SAP…</div>' });
  try {
    const r = await api(`/api/inventory/batch?material=${encodeURIComponent(m.mat)}&plant=${encodeURIComponent(l.plant)}&batch=${encodeURIComponent(l.batch)}`);
    const d = r.detail, exp = d && d.daysToExpiry;
    const tile = (k, v, f) => `<div class="pk"><div class="l">${k}</div><div class="v">${v}</div>${f ? `<div class="f">${f}</div>` : ''}</div>`;
    const tiles = d ? `<div class="pkv">${tile('Manufactured', fDay(d.manufactureDate))}${tile('Shelf-life expiry', fDay(d.shelfLifeExpiry), exp == null ? '' : exp < 0 ? `expired ${-exp} days ago` : `${exp} days left`)}${tile('Restricted use', yn(d.restricted), d.markedForDeletion ? 'marked for deletion' : '')}</div>`
      : '<div class="qnote">SAP has no batch master record for this batch.</div>';
    const hist = r.history.length ? `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Posted</th><th>Movement</th><th>Quantity</th><th>Document</th><th>Stock type</th></tr></thead><tbody>${r.history.map(h =>
      `<tr><td>${fDay(h.postingDate)}</td><td>${esc(h.mvt)}${h.cancelled ? ' <span class="sub">cancelled</span>' : ''}</td><td>${h.sign === 'S' ? '+' : '−'}${qn(h.qty)} ${esc(h.uom)}</td><td>${esc(h.doc)}${h.po ? `<div class="sub">PO ${esc(h.po)}${h.supplier ? ' · ' + esc(h.supplier) : ''}</div>` : ''}</td><td>${esc(h.stockType)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="qnote">No movements found for this batch.</div>';
    commit({ ...head, stats: [...stats, ['Last receipt', fDay(r.lastReceipt || (d && d.lastGoodsReceipt))]], count: `${r.historyCount} movement${r.historyCount === 1 ? '' : 's'}${r.historyCount > r.history.length ? ` · latest ${r.history.length} shown` : ''}`,
      body: tiles + hist, exportRows: r.history.map(h => ({ material: m.mat, plant: l.plant, batch: l.batch, posting_date: h.postingDate, movement: h.mvt, sign: h.sign, quantity: h.qty, unit: h.uom, document: h.doc, po: h.po, supplier: h.supplier, stock_type: h.stockType, cancelled: h.cancelled })) });
  } catch (e) {
    trail = keep;
    commit({ ...head, stats, count: '', body: `<div class="qnote" role="alert">The batch could not be read from SAP. ${esc(e.message)}</div>` });
  }
}

/** Goods in transit: one material + plant — the documents behind the stock, the days in transit and the three-way cross-check. */
export function openTransitRow(t, r) {
  const c = cur(), u = r.uom;
  trail = [{ label: 'Goods in transit', go: () => openTransitRow(t, r) }];
  const ok = Math.abs(r.diffLedger) < 0.0005, ok107 = Math.abs(r.diff107) < 0.0005;
  pending.push({ ok, html: `<b>${ok ? 'Reconciles' : 'Does not reconcile'}</b> — stock in transit (${qn(r.qty)} ${esc(u)}) ${ok ? 'equals' : 'differs from'} the net of the documents on the transit stock type (${qn(r.ledger)} ${esc(u)}).` });
  if (r.mvt107 != null) pending.push({ ok: ok107, html: `<b>${ok107 ? 'Reconciles' : 'Does not reconcile'}</b> — stock in transit (${qn(r.qty)} ${esc(u)}) ${ok107 ? 'equals' : 'differs from'} (107 − 108) − (109 − 110) = ${qn(r.mvt107)} ${esc(u)}.` });
  commit({
    title: r.desc || r.mat, eyebrow: `Goods in transit · ${r.mat}`, grain: esc(`Plant ${r.plant} · ${t.today}`),
    stats: [['In transit', `${qn(r.qty)} ${u}`], ['Value', full(c === 'usd' ? r.usd : r.rwf, c)], ['Days in transit', r.ageDays == null ? '—' : String(r.ageDays)]],
    card: null, count: `${r.receipts.length} document${r.receipts.length === 1 ? '' : 's'}${r.receipts.length >= 60 ? ' · latest 60' : ''}`,
    body: `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Posted</th><th>Movement</th><th>Quantity</th><th>Document</th><th>Batch</th></tr></thead><tbody>${r.receipts.map(d =>
      `<tr><td>${fDay(d.postingDate)}</td><td>${esc(d.mvt)}${d.cancelled ? ' <span class="sub">cancelled</span>' : ''}</td><td>${d.sign === 'S' ? '+' : '−'}${qn(d.qty)} ${esc(u)}</td><td>${esc(d.doc)}${d.po ? `<div class="sub">PO ${esc(d.po)}${d.poItem ? '/' + esc(d.poItem) : ''}${d.supplier ? ' · supplier ' + esc(d.supplier) : ''}</div>` : ''}</td><td>${d.batch ? esc(d.batch) : '—'}</td></tr>`).join('')}</tbody></table></div>`
      + (r.sinceMvt ? `<div class="qnote">Days in transit count from the newest goods-in posting (movement ${esc(r.sinceMvt)}, ${fDay(r.since)}).</div>` : ''),
    on: [], exportRows: r.receipts.map(d => ({ material: r.mat, plant: r.plant, posting_date: d.postingDate, movement: d.mvt, sign: d.sign, quantity: d.qty, document: d.doc, po: d.po, supplier: d.supplier, batch: d.batch, cancelled: d.cancelled })),
    exportName: 'Transit ' + r.mat,
  });
}

/** One stock G/L account: its materials within the CURRENT table filters, so the drill adds up to the row that was clicked. */
export function openGl(acct) {
  const s = getInv(), d = s.data, c = s.cur, f = { cat: s.cat, grp: s.grp, loc: s.loc, plant: s.plant, q: s.q }, all = !isNarrowed(f) && s.cat === 'all';
  const sel = selection(rows(), s), row = glRows(sel, c, all ? d.gl.balances : null).find(r => r.acct === acct);
  if (!row) return;
  const list = [...row.mats].sort((a, b) => val(b, c) - val(a, c)), tot = sel.reduce((x, m) => x + val(m, c), 0);
  recon(`${glLabel(acct, d.gl.names)} (current selection)`, row.val, list.map(m => val(m, c)));
  qualityCheck(d);
  if (row.diff != null) pending.push({ ok: Math.abs(row.diff) < 1000, html: `<b>Ledger</b> — RWF stock ${full(row.rwf, 'rwf')} vs G/L balance ${full(row.balance, 'rwf')}: difference ${full(row.diff, 'rwf')}${Math.abs(row.diff) < 1000 ? ' (rounding)' : ' — see INVENTORY_RECONCILIATION.md'}.` });
  trail = [{ label: acct ? 'GL ' + acct : NO_GL, go: () => openGl(acct) }];
  commit({
    title: acct ? `GL account ${acct}` : NO_GL, eyebrow: 'Stock G/L account', grain: esc(`${row.classes.length ? 'Valuation class ' + row.classes.join(', ') + ' · ' : ''}${asOfText()}${list.length < rows().length ? ' · current filters applied' : ''}`),
    stats: [['Value', full(row.val, c)], ['Share of selection', fp(share(row.val, tot))], ['Materials', qn(row.n)]],
    card: null, count: `${list.length} material${list.length === 1 ? '' : 's'}`,
    body: `<div class="inv-dscroll"><table class="tbl"><thead><tr><th>Material</th><th>Category</th><th>Quantity</th><th>Value</th><th>Share</th></tr></thead><tbody>${list.map(m =>
      `<tr data-id="${esc(matId(m))}" role="button" tabindex="0"><td><b>${esc(m.mat)}</b><div class="sub">${esc(m.desc)}</div></td><td>${dot(m.cat)} ${esc(CATS[m.cat].n)}</td><td>${qn(m.qty)} ${esc(m.uom)}</td><td><b>${full(val(m, c), c)}</b></td><td>${fp(share(val(m, c), row.val))}</td></tr>`).join('')}</tbody></table></div>`,
    on: [{ sel: 'tr[data-id]', fn: el => { const m = rows().find(x => matId(x) === el.dataset.id); if (m) openMaterial(m); } }],
    exportRows: list.map(m => ({ gl_account: acct, valuation_class: m.vc, material: m.mat, description: m.desc, category: CATS[m.cat].n, quantity: m.qty, unit: m.uom, value_usd: m.usd, value_rwf: m.rwf })),
    exportName: acct ? 'GL ' + acct : NO_GL,
  });
}
