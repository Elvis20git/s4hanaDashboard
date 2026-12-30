/* The AR & AP aging dashboard. This is the reference dashboard (AIF_AR_AP_Aging_Dashboard.html) carried over line for line, so the page looks and
   reads the same: its render functions, tooltips, charts, drawer and CSV exports are unchanged. What differs is the source of the data (the
   /api/aging/data payload instead of an embedded extract) and the controls for currency, key date, refresh and export.
   Generated from the reference by scripts; edit with care. */
/* eslint-disable */
export function createAging(root, hooks) {
'use strict';
const $ = s => root.querySelector(s), $$ = s => [...root.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
let KEY = '', KEYD = new Date();
let META = {keyDate: '', built: '', src: {AR: {}, AP: {}}}, HIST = [], ITEMS = [], CS = '$', CL = 'USD', CURN = 'usd';
const HAS_DUE = true;
const dfmt = s => { if (!s) return '—'; const [y,m,d] = s.split('-'); return +d + ' ' + MON[+m-1] + ' ' + y; };
const days = (a, b) => Math.round((b - a) / 864e5);
const EPS = 0.005;

const BK = [
  {n:'Not yet due', sh:'Not due', v:'--b0'},
  {n:'1–30 days', sh:'1–30', v:'--b1'},
  {n:'31–60 days', sh:'31–60', v:'--b2'},
  {n:'61–90 days', sh:'61–90', v:'--b3'},
  {n:'Above 90 days', sh:'>90', v:'--b4'}];
let BC = [], AR_C = '', AP_C = '';
const cssv = v => getComputedStyle(root).getPropertyValue(v).trim();
function colors(){ BC = BK.map(b => cssv(b.v)); AR_C = cssv('--ar'); AP_C = cssv('--ap'); }
const TYPES = {RV:'Billing document (invoice)', DR:'Customer invoice (FI)', DG:'Customer credit memo', DZ:'Customer payment / residual', SA:'G/L account posting',
  RE:'Supplier invoice (MM)', KR:'Supplier invoice (FI)', KG:'Supplier credit memo', KZ:'Supplier payment / residual', AB:'Accounting document'};
const SYM = {'1':'Not yet due', '2':'Due today', '3':'Overdue'};
const SIDE = {AR:{p:'Customer', pp:'Customers', t:'Receivables', ab:'AR', col:()=>AR_C}, AP:{p:'Supplier', pp:'Suppliers', t:'Payables', ab:'AP', col:()=>AP_C}};

const S0 = {tab:'ov', view:'all', cust:'', supp:'', bucket:'', due:'', typ:'', yr:'', fmt:'c'};
const S = Object.assign({}, S0, {txQ:'', txSort:['amt',-1], txN:150, pq:{AR:'',AP:''}, ps:{AR:['tot',-1], AP:['tot',-1]}, open:new Set()});

function fcx(v, s){ const a = Math.abs(v); if (a < EPS) return s + '0'; const m = v < 0 ? '−' : '';
  if (a >= 1e9) return m + s + (a/1e9).toFixed(2) + 'B';
  if (a >= 1e6) return m + s + (a/1e6).toFixed(2) + 'M';
  if (a >= 1e3) return m + s + (a/1e3).toFixed(1) + 'K';
  return m + s + a.toFixed(0); }
function ffx(v, s){ if (Math.abs(v) < EPS) v = 0; const r = s === CS && CURN === 'rwf';
  return (v < 0 ? '−' : '') + s + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: r ? 0 : 2, maximumFractionDigits: r ? 0 : 2}); }
const fc = v => fcx(v, CS), ff = v => ffx(v, CS);
const fm = v => S.fmt === 'c' ? fc(v) : ff(v);
const fl = v => Math.abs(v) < EPS ? '<span class="mut">–</span>' : `<span class="${v < 0 ? 'neg' : ''}">${fm(v)}</span>`;
const pct = (a, b) => b > EPS ? (a / b * 100).toFixed(1) + '%' : '—';
const rwf = v => v == null ? '—' : 'RWF ' + Math.round(v).toLocaleString('en-US');
const n0 = v => v.toLocaleString('en-US');
const ddCell = x => x.dd == null ? '—' : x.dd > 0 ? `<b>${n0(x.dd)}</b>` : x.dd === 0 ? '<span class="chip y">today</span>' : `<span class="mut">in ${n0(-x.dd)} d</span>`;
const bkChip = b => `<span class="bk"><i style="background:${BC[b]}"></i>${BK[b].sh}</span>`;
const symChip = x => x.basis === 'due' ? (x.od ? '<span class="chip r">Overdue</span>' : '<span class="chip g">Not yet due</span>') : '<span class="chip n">No due date</span>';

function pass(x, skip){
  if (S.view !== 'all' && x.side !== S.view) return false;
  if (S.cust && x.side === 'AR' && x.pid !== S.cust) return false;
  if (S.supp && x.side === 'AP' && x.pid !== S.supp) return false;
  if (S.bucket !== '' && x.b !== +S.bucket) return false;
  if (S.due === 'od' && !x.od) return false;
  if (S.due === 'nd' && x.od) return false;
  if (S.typ && x.typ !== S.typ) return false;
  if (S.yr && x.yr !== S.yr) return false;
  return true;
}
function agg(list){
  const a = {tot:0, n:0, b:[0,0,0,0,0], bn:[0,0,0,0,0], od:0, nd:0, due0:0, dr:0, cr:0, crN:0, m:new Map(), items:list};
  for (const x of list){
    a.tot += x.amt; a.n++; a.b[x.b] += x.amt; a.bn[x.b]++;
    if (x.od) a.od += x.amt; else { a.nd += x.amt; if (x.dd === 0 || (x.dd == null && x.sym === '2')) a.due0 += x.amt; }
    if (x.amt >= 0) a.dr += x.amt; else { a.cr += x.amt; a.crN++; }
    let p = a.m.get(x.key);
    if (!p){ p = {key:x.key, pid:x.pid, pn:x.pn, side:x.side, tot:0, n:0, b:[0,0,0,0,0], od:0, nd:0, cr:0, items:[]}; a.m.set(x.key, p); }
    p.tot += x.amt; p.n++; p.b[x.b] += x.amt; if (x.od) p.od += x.amt; else p.nd += x.amt; if (x.amt < 0) p.cr += x.amt; p.items.push(x);
  }
  a.parties = [...a.m.values()];
  a.bal = a.parties.filter(p => Math.abs(p.tot) >= EPS);
  a.netNeg = a.bal.filter(p => p.tot < 0);
  return a;
}
let CUR = {AR:null, AP:null, sel:[]};
function compute(){
  const sel = ITEMS.filter(x => pass(x));
  CUR = {sel, AR: agg(sel.filter(x => x.side === 'AR')), AP: agg(sel.filter(x => x.side === 'AP'))};
}
const showSide = s => S.view === 'all' || S.view === s;
/* ---------- tooltip ---------- */
const tip = $('#tip');
function tipShow(e, html){ tip.innerHTML = html; tip.classList.add('on'); tipMove(e); }
function tipMove(e){ const w = tip.offsetWidth, h = tip.offsetHeight; let x = e.clientX + 14, y = e.clientY + 14;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14; if (y + h > innerHeight - 8) y = e.clientY - h - 14; tip.style.left = x + 'px'; tip.style.top = y + 'px'; }
function tipHide(){ tip.classList.remove('on'); }
function bindTips(el, tips, click){
  el.onmousemove = e => { const t = e.target.closest('[data-k]'); if (!t){ tipHide(); return; } const k = t.dataset.k; if (tips[k]) { tip.classList.contains('on') && tip.dataset.k === k ? tipMove(e) : (tip.dataset.k = k, tipShow(e, tips[k])); } };
  el.onmouseleave = tipHide;
  el.onclick = e => { const t = e.target.closest('[data-k]'); if (t && click) { tipHide(); click(t.dataset.k); } };
}
const tr = (label, val, col) => `<div class="r"><span>${col ? `<i class="sw" style="background:${col}"></i>` : ''}${label}</span><span class="num">${val}</span></div>`;

/* ---------- charts (plain SVG) ---------- */
function nice(mn, mx, n){
  if (mx === mn) mx = mn + 1;
  const raw = (mx - mn) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  const st = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  const a = Math.floor(mn / st) * st, b = Math.ceil(mx / st) * st, t = [];
  for (let v = a; v <= b + st / 2; v += st) t.push(Math.abs(v) < st / 1e6 ? 0 : v);
  return t;
}
function rbar(x, y, w, h, up){ const r = Math.min(4, w / 2, h);
  return up ? `M${x},${y+h}V${y+r}Q${x},${y} ${x+r},${y}H${x+w-r}Q${x+w},${y} ${x+w},${y+r}V${y+h}Z`
            : `M${x},${y}V${y+h-r}Q${x},${y+h} ${x+r},${y+h}H${x+w-r}Q${x+w},${y+h} ${x+w},${y+h-r}V${y}Z`; }
function vbar(el, cats, series, o = {}){
  const W = Math.max(280, el.clientWidth - 24), H = o.h || 230, m = {t:22, r:8, b:o.rot ? 54 : 34, l:58};
  const all = series.flatMap(s => s.vals);
  const tk = nice(Math.min(0, ...all), Math.max(0, ...all, 1), 4), mn = tk[0], mx = tk[tk.length - 1];
  const y = v => m.t + (mx - v) / (mx - mn) * (H - m.t - m.b);
  const bw = (W - m.l - m.r) / cats.length, ns = series.length;
  const w = Math.max(3, Math.min(o.maxW || 44, (bw * .72 - (ns - 1) * 2) / ns));
  const tips = {};
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || '')}">`;
  tk.forEach(t => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line-2)"/><text x="${m.l - 6}" y="${y(t) + 3}" text-anchor="end" font-size="10" fill="var(--tx-3)">${fc(t)}</text>`; });
  cats.forEach((c, i) => {
    const cx = m.l + bw * i + bw / 2, gw = ns * w + (ns - 1) * 2;
    s += `<rect data-k="${i}:-1" x="${m.l + bw * i}" y="${m.t}" width="${bw}" height="${H - m.t - m.b}" fill="transparent" class="mk"/>`;
    series.forEach((se, j) => {
      const v = se.vals[i]; if (Math.abs(v) < EPS) return;
      const x = cx - gw / 2 + j * (w + 2), y0 = y(Math.max(v, 0)), y1 = y(Math.min(v, 0)), h = Math.max(1.5, y1 - y0);
      const col = typeof se.col === 'function' ? se.col(i) : se.col;
      s += `<path class="mk" data-k="${i}:${j}" d="${rbar(x, v >= 0 ? y0 : y1 - h, w, h, v >= 0)}" fill="${col}"/>`;
      if (o.labels) s += `<text x="${x + w / 2}" y="${v >= 0 ? y0 - 5 : y1 + 12}" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--tx-2)" pointer-events="none">${fc(v)}</text>`;
    });
    const lab = esc(c);
    s += o.rot ? `<text transform="translate(${cx + 3},${H - m.b + 10}) rotate(-45)" text-anchor="end" font-size="10" fill="var(--tx-3)">${lab}</text>`
               : `<text x="${cx}" y="${H - m.b + 16}" text-anchor="middle" font-size="10.5" fill="var(--tx-2)">${lab}</text>`;
    tips[i + ':-1'] = `<b>${lab}</b>` + series.map(se => tr(se.name, ff(se.vals[i]), typeof se.col === 'function' ? se.col(i) : se.col)).join('') + (o.tipExtra ? o.tipExtra(i) : '') + (o.click ? '<div class="h">Select to list the items</div>' : '');
    series.forEach((se, j) => tips[i + ':' + j] = tips[i + ':-1']);
  });
  s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--tx-3)" stroke-width="1"/></svg>`;
  el.innerHTML = s;
  bindTips(el, tips, o.click ? k => { const [i, j] = k.split(':').map(Number); o.click(i, j); } : null);
}
function hstack(el, rows, o = {}){
  if (!rows.length){ el.innerHTML = '<div class="empty">No balances in the current selection</div>'; el.onmousemove = el.onclick = null; return; }
  const W = Math.max(300, el.clientWidth - 24), rh = 28, L = Math.min(190, W * .36), R = 66, H = rows.length * rh + 4;
  const mx = Math.max(...rows.map(r => r.parts.reduce((a, v) => a + Math.max(0, v), 0)), EPS);
  const sc = v => v / mx * (W - L - R - 8);
  const tips = {};
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria || '')}">`;
  rows.forEach((r, i) => {
    const y = i * rh + 2;
    s += `<g class="hrow" data-k="${i}"><rect class="hov" x="0" y="${y}" width="${W}" height="${rh - 2}" rx="5" fill="transparent"/>`;
    const mc = Math.max(8, Math.floor((L - 10) / 6.4)); const nm = r.label.length > mc ? r.label.slice(0, mc - 1) + '…' : r.label;
    s += `<text x="4" y="${y + 17}" font-size="11" fill="var(--tx)">${esc(nm)}</text>`;
    let x = L;
    r.parts.forEach((v, j) => { if (v <= EPS) return; const w = Math.max(1.5, sc(v));
      s += `<rect x="${x}" y="${y + 7}" width="${Math.max(1, w - 2)}" height="12" rx="${w > 6 ? 3 : 1}" fill="${r.cols ? r.cols[j] : BC[j]}"/>`; x += w; });
    s += `<text x="${W - 4}" y="${y + 17}" text-anchor="end" font-size="11" font-weight="600" fill="var(--tx)">${fc(r.total)}</text></g>`;
    tips[i] = `<b>${esc(r.label)}</b>${r.sub ? `<div class="h" style="margin:-2px 0 4px">${esc(r.sub)}</div>` : ''}` +
      r.parts.map((v, j) => Math.abs(v) >= EPS ? tr(r.names ? r.names[j] : BK[j].n, ff(v), r.cols ? r.cols[j] : BC[j]) : '').join('') +
      tr('<b style="display:inline;color:#fff">' + (o.totLabel || 'Balance') + '</b>', '<b style="display:inline;margin:0">' + ff(r.total) + '</b>') + (r.extra || '') + '<div class="h">Select for detail</div>';
  });
  el.innerHTML = s + '</svg>';
  bindTips(el, tips, k => rows[+k].click && rows[+k].click());
}
function lines(el, xs, series, o = {}){
  const W = Math.max(280, el.clientWidth - 24), H = o.h || 220, m = {t:16, r:16, b:30, l:58};
  const all = series.flatMap(s => s.vals), tk = nice(Math.min(0, ...all), Math.max(...all, 1), 4), mn = tk[0], mx = tk[tk.length - 1];
  const x = i => xs.length === 1 ? (m.l + W - m.r) / 2 : m.l + i * (W - m.l - m.r) / (xs.length - 1);
  const y = v => m.t + (mx - v) / (mx - mn) * (H - m.t - m.b);
  const tips = {};
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  tk.forEach(t => { s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line-2)"/><text x="${m.l - 6}" y="${y(t) + 3}" text-anchor="end" font-size="10" fill="var(--tx-3)">${fc(t)}</text>`; });
  series.forEach(se => { if (xs.length > 1) s += `<path d="${se.vals.map((v, i) => (i ? 'L' : 'M') + x(i) + ',' + y(v)).join('')}" fill="none" stroke="${se.col}" stroke-width="2" ${se.dash ? 'stroke-dasharray="5 4"' : ''}/>`; });
  xs.forEach((lb, i) => {
    s += `<text x="${x(i)}" y="${H - 10}" text-anchor="middle" font-size="10.5" fill="var(--tx-2)">${esc(lb)}</text>`;
    series.forEach(se => { s += `<circle cx="${x(i)}" cy="${y(se.vals[i])}" r="4.5" fill="${se.col}" stroke="var(--card)" stroke-width="2"/>`; });
    s += `<rect data-k="${i}" x="${x(i) - 18}" y="${m.t}" width="36" height="${H - m.t - m.b}" fill="transparent"/>`;
    tips[i] = `<b>Key date ${esc(lb)}</b>` + series.map(se => tr(se.name, ff(se.vals[i]), se.col)).join('');
  });
  el.innerHTML = s + '</svg>';
  bindTips(el, tips, null);
}

/* ---------- drawer ---------- */
const stack = [];
function drawerOpen(entry, reset){
  if (reset) stack.length = 0;
  stack.push(entry); drawRender();
  $('#drawer').classList.add('on'); $('#scrim').classList.add('on'); $('#drawer').setAttribute('aria-hidden', 'false');
}
function drawRender(){
  const e = stack[stack.length - 1];
  $('#crumbs').innerHTML = stack.length > 1 ? stack.map((s, i) => i < stack.length - 1 ? `<button data-i="${i}">${esc(s.crumb)}</button> ›` : `<span>${esc(s.crumb)}</span>`).join(' ') : '';
  $('#dTitle').textContent = e.title; $('#dSub').innerHTML = e.sub || '';
  $('#dBody').innerHTML = ''; e.render($('#dBody')); $('#dBody').scrollTop = 0;
}
function drawerClose(){ $('#drawer').classList.remove('on'); $('#scrim').classList.remove('on'); $('#drawer').setAttribute('aria-hidden', 'true'); }
$('#crumbs').onclick = e => { const b = e.target.closest('button'); if (!b) return; stack.length = +b.dataset.i + 1; drawRender(); };
$('#dClose').onclick = drawerClose; $('#scrim').onclick = drawerClose;
const onEsc = e => { if (e.key === 'Escape') drawerClose(); }; document.addEventListener('keydown', onEsc);

function itemRows(list, withParty){
  return list.map(x => `<tr class="it" data-i="${x.i}">${withParty ? `<td class="l"><b>${esc(x.pn)}</b><div class="mut" style="font-size:10px">${x.side} · ${esc(x.pid)}</div></td>` : ''}
    <td class="l num">${esc(x.doc)}</td><td class="l"><span title="${esc(TYPES[x.typ] || '')}">${esc(x.typ)}</span></td><td class="num">${dfmt(x.dt)}</td>
    ${HAS_DUE ? `<td class="num">${dfmt(x.due)}</td><td class="num">${ddCell(x)}</td>` : `<td class="num">${x.age == null ? '—' : n0(x.age)}</td>`}<td class="l">${bkChip(x.b)}</td><td class="l">${symChip(x)}</td>
    <td class="l">${esc(x.asg) || '<span class="mut">—</span>'}</td><td class="num">${fl(x.amt)}</td></tr>`).join('');
}
function itemTable(el, list, withParty, crumb){
  const sum = list.reduce((a, x) => a + x.amt, 0);
  el.insertAdjacentHTML('beforeend', `<div class="tw" style="max-height:none"><table class="bt"><thead><tr>${withParty ? '<th class="l">Party</th>' : ''}<th class="l">Journal entry</th><th class="l">Type</th><th>Posted</th>${HAS_DUE ? '<th>Net due</th><th title="Key date minus net due date; negative = days until due">Days overdue</th>' : '<th title="Days between posting date and key date">Age (d)</th>'}<th class="l">Category</th><th class="l">SAP status</th><th class="l">Assignment</th><th>Balance ${CL}</th></tr></thead>
    <tbody>${itemRows(list, withParty)}</tbody><tfoot><tr><td class="l" colspan="${(withParty ? 8 : 7) + (HAS_DUE ? 1 : 0)}">${n0(list.length)} items</td><td class="num">${ff(sum)}</td></tr></tfoot></table></div>`);
  el.querySelector('tbody').onclick = e => { const r = e.target.closest('tr[data-i]'); if (r) openItem(ITEMS[+r.dataset.i]); };
}
function bucketBar(b, tot){ const pos = b.reduce((a, v) => a + Math.max(0, v), 0) || 1;
  return `<div class="pbar" style="height:10px;margin:2px 0 6px">${b.map((v, j) => v > EPS ? `<i style="width:${v / pos * 100}%;background:${BC[j]}" title="${BK[j].n}: ${ff(v)}"></i>` : '').join('')}</div>
  <div class="legend" style="padding:0 0 12px">${b.map((v, j) => `<span><i class="sw" style="background:${BC[j]}"></i>${BK[j].sh} <b class="num">${fm(v)}</b></span>`).join('')}</div>`; }
function openParty(key, reset = true){
  const all = ITEMS.filter(x => x.key === key), sel = all.filter(x => pass(x));
  const p = agg(sel), side = all[0].side, nm = all[0].pn;
  const fil = sel.length !== all.length;
  drawerOpen({crumb: nm, title: nm, sub: `${SIDE[side].p} ${esc(all[0].pid)} · ${SIDE[side].t} · key date ${dfmt(KEY)}${fil ? ' · <b>filtered</b>: ' + sel.length + ' of ' + all.length + ' open items' : ''}`, render: el => {
    const tot = p.tot, od = p.od;
    el.innerHTML = `<div class="kv"><div><div class="l">Balance</div><div class="v num">${fm(tot)}</div><div class="f">${n0(p.n)} open items</div></div>
      <div><div class="l">Overdue</div><div class="v num">${fm(od)}</div><div class="f">${pct(od, tot)} of balance</div></div>
      <div><div class="l">Not yet due</div><div class="v num">${fm(p.nd)}</div><div class="f">${p.due0 ? fm(p.due0) + ' due today' : '&nbsp;'}</div></div>
      <div><div class="l">Open credits</div><div class="v num">${fm(p.cr)}</div><div class="f">${p.crN} credit items netted</div></div></div>
      ${bucketBar(p.b)}
      <div class="recon"><span class="ic">✓</span><div>Balance reconciles to its items<div class="eq">Σ ${p.n} items = ${ff(p.tot)} = overdue ${ff(p.od)} + not yet due ${ff(p.nd)}</div></div></div>
      <div class="tools" style="margin-bottom:10px"><button class="btn" id="pCsv">Export these items (CSV)</button></div>`;
    itemTable(el, [...sel].sort((a, b) => (b.dd ?? b.dOver ?? -1e6) - (a.dd ?? a.dOver ?? -1e6) || b.amt - a.amt), false);
    el.querySelector('#pCsv').onclick = () => exportItems(sel, `${SIDE[side].ab}_${all[0].pid}_open_items`);
  }}, reset);
}
function openList(title, sub, list, reset = true){
  drawerOpen({crumb: title, title, sub, render: el => {
    const a = agg(list);
    el.innerHTML = `<div class="kv"><div><div class="l">Balance</div><div class="v num">${fm(a.tot)}</div><div class="f">${n0(a.n)} items</div></div>
      <div><div class="l">Parties</div><div class="v num">${a.parties.length}</div><div class="f">&nbsp;</div></div>
      <div><div class="l">Debits</div><div class="v num">${fm(a.dr)}</div><div class="f">&nbsp;</div></div>
      <div><div class="l">Credits</div><div class="v num">${fm(a.cr)}</div><div class="f">${a.crN} items</div></div></div>
      <div class="tools" style="margin-bottom:10px"><button class="btn" id="lCsv">Export these items (CSV)</button></div>`;
    itemTable(el, [...list].sort((a, b) => b.amt - a.amt), true);
    el.querySelector('#lCsv').onclick = () => exportItems(list, title.replace(/[^\w]+/g, '_'));
  }}, reset);
}
function openItem(x){
  drawerOpen({crumb: 'JE ' + x.doc, title: 'Journal entry ' + x.doc, sub: `${esc(x.pn)} · ${SIDE[x.side].t}`, render: el => {
    el.innerHTML = `<div class="kv"><div><div class="l">Balance ${CL}</div><div class="v num">${ff(x.amt)}</div><div class="f">${x.side === 'AP' ? 'SAP sign ' + ffx(x.raw, '$') : 'as in SAP'}</div></div>
      <div><div class="l">Category</div><div class="v" style="font-size:14px;margin-top:6px">${bkChip(x.b)}</div><div class="f">${BK[x.b].n}</div></div>
      <div><div class="l">SAP due status</div><div class="v" style="font-size:14px;margin-top:6px">${symChip(x)}</div><div class="f">Due Net symbol ${esc(x.sym) || '—'}</div></div>
      ${x.basis === 'due' ? `<div><div class="l">Days overdue</div><div class="v num">${x.dd > 0 ? n0(x.dd) + ' d' : '0'}</div><div class="f">${x.dd > 0 ? 'past net due date' : x.dd === 0 ? 'due today' : 'due in ' + n0(-x.dd) + ' days'}</div></div></div>` : `<div><div class="l">Age</div><div class="v num">${x.age == null ? '—' : n0(x.age) + ' d'}</div><div class="f">since posting date</div></div></div>`}
      <dl class="dl">
        <dt>${SIDE[x.side].p}</dt><dd><button class="lnk" id="toParty">${esc(x.pn)}</button></dd>
        <dt>Account number</dt><dd class="num">${esc(x.pid)}</dd>
        <dt>Company code</dt><dd>${esc(x.cc) || '—'}</dd>
        <dt>Journal entry</dt><dd class="num">${esc(x.doc)}</dd>
        <dt>Journal entry type</dt><dd>${esc(x.typ)} · ${esc(TYPES[x.typ] || 'Other')}</dd>
        <dt>Document date</dt><dd>${x.ddt ? dfmt(x.ddt) : '<span class="mut">Not in extract</span>'}</dd>
        <dt>Posting date</dt><dd>${dfmt(x.dt)}</dd>
        <dt>Net due date</dt><dd>${x.due ? dfmt(x.due) : '<span class="mut">Not in extract</span>'}</dd>
        <dt>Days overdue</dt><dd>${x.basis === 'due' ? (x.dd > 0 ? n0(x.dd) + ' days past net due date' : x.dd === 0 ? 'Due on the key date (not overdue)' : 'Not due: due in ' + n0(-x.dd) + ' days') : x.od ? (x.dOver == null ? '—' : n0(x.dOver) + ' days since posting (overdue per SAP)') : 'Not overdue'}</dd>
        <dt>Assignment / reference</dt><dd>${esc(x.asg) || '—'}</dd>
        <dt>Special G/L indicator</dt><dd>${esc(x.sgl) || '—'}</dd>
        <dt>Amount in functional currency</dt><dd class="num">${ffx(x.raw, '$')} USD</dd>
        <dt>Amount in company code currency</dt><dd class="num">${x.loc == null ? '<span class="mut">Not in extract</span>' : rwf(x.loc) + (x.raw ? ` <span class="mut">(implied rate ${(x.loc / x.raw).toFixed(2)})</span>` : '')}</dd>
        <dt>Clearing status</dt><dd>Open</dd>
      </dl>`;
    el.querySelector('#toParty').onclick = () => openParty(x.key, false);
  }});
}

/* ---------- export ---------- */
function csvDl(name, head, rows){
  const q = v => { v = v == null ? '' : String(v); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const body = '﻿' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], {type:'text/csv;charset=utf-8'}));
  a.download = name + '_' + KEY + '.csv'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function exportItems(list, name){
  csvDl(name, ['Side','Account','Name','Journal entry','Journal entry type','Type description','Document date','Posting date','Net due date','Days overdue (key date - net due date)','Age (days since posting)','Days overdue basis','Aging category','SAP due status','Assignment','Balance ' + CL,'Amount functional currency (SAP sign)','Amount company code currency (RWF)','Key date'],
    list.map(x => [x.side, x.pid, x.pn, x.doc, x.typ, TYPES[x.typ] || '', x.ddt || '', x.dt || '', x.due || '', x.dd ?? '', x.age ?? '', x.basis === 'due' ? 'net due date' : 'SAP status + days since posting', BK[x.b].n, x.basis === 'due' ? (x.od ? 'Overdue' : 'Not yet due') : (SYM[x.sym] || ''), x.asg, x.amt.toFixed(2), x.raw.toFixed(2), x.loc == null ? '' : x.loc.toFixed(2), KEY]));
}

/* ---------- filters ---------- */
function partyOpts(side){ const m = new Map(); ITEMS.filter(x => x.side === side).forEach(x => m.set(x.pid, x.pn)); return [...m].sort((a, b) => a[1].localeCompare(b[1])); }
function initFilters(){
  $('#fCust').innerHTML = '<option value="">All customers</option>' + partyOpts('AR').map(([id, n]) => `<option value="${esc(id)}">${esc(n)} (${esc(id)})</option>`).join('');
  $('#fSupp').innerHTML = '<option value="">All suppliers</option>' + partyOpts('AP').map(([id, n]) => `<option value="${esc(id)}">${esc(n)} (${esc(id)})</option>`).join('');
  $('#fBucket').innerHTML = '<option value="">All categories</option>' + BK.map((b, i) => `<option value="${i}">${b.n}</option>`).join('');
  const types = [...new Set(ITEMS.map(x => x.typ))].sort();
  $('#fType').innerHTML = '<option value="">All types</option>' + types.map(t => `<option value="${t}">${t} · ${esc(TYPES[t] || 'Other')}</option>`).join('');
  const yrs = [...new Set(ITEMS.map(x => x.yr).filter(Boolean))].sort().reverse();
  $('#fYear').innerHTML = '<option value="">All years</option>' + yrs.map(y => `<option>${y}</option>`).join('');
  const map = {fCust:'cust', fSupp:'supp', fBucket:'bucket', fDue:'due', fType:'typ', fYear:'yr'};
  Object.entries(map).forEach(([id, k]) => $('#' + id).onchange = e => { S[k] = e.target.value; S.txN = 150; render(); });
  $('#resetBtn').onclick = () => { Object.assign(S, {view:'all', cust:'', supp:'', bucket:'', due:'', typ:'', yr:'', txQ:'', pq:{AR:'',AP:''}}); $('#txQ').value = ''; render(); };
  seg('#viewSeg', v => { S.view = v; }); seg('#fmtSeg', v => { S.fmt = v; });
}
function seg(sel, fn){ $(sel).onclick = e => { const b = e.target.closest('button'); if (!b) return; fn(b.dataset.v); render(); }; }
function syncControls(){
  $$('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === S.view));
  $$('#fmtSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === S.fmt));
  $('#fCust').value = S.cust; $('#fSupp').value = S.supp; $('#fBucket').value = S.bucket; $('#fDue').value = S.due; $('#fType').value = S.typ; $('#fYear').value = S.yr;
  $('#fCust').closest('.f').hidden = S.view === 'AP'; $('#fSupp').closest('.f').hidden = S.view === 'AR';
  const chips = [];
  const nameOf = (side, id) => (ITEMS.find(x => x.side === side && x.pid === id) || {}).pn;
  if (S.view !== 'all') chips.push(['view', 'View: ' + SIDE[S.view].t]);
  if (S.cust) chips.push(['cust', 'Customer: ' + nameOf('AR', S.cust)]);
  if (S.supp) chips.push(['supp', 'Supplier: ' + nameOf('AP', S.supp)]);
  if (S.bucket !== '') chips.push(['bucket', 'Category: ' + BK[+S.bucket].n]);
  if (S.due) chips.push(['due', S.due === 'od' ? 'Overdue only' : 'Not yet due only']);
  if (S.typ) chips.push(['typ', 'Type: ' + S.typ]);
  if (S.yr) chips.push(['yr', 'Posted in ' + S.yr]);
  $('#chips').innerHTML = chips.map(([k, t]) => `<span class="flt">${esc(t)}<button data-k="${k}" aria-label="Remove filter">×</button></span>`).join('');
}
$('#chips').onclick = e => { const b = e.target.closest('button'); if (!b) return; const k = b.dataset.k; S[k] = k === 'view' ? 'all' : ''; render(); };

/* ---------- hero ---------- */
function tiles(side){
  const a = CUR[side], s = SIDE[side];
  const pos = a.b.reduce((t, v) => t + Math.max(0, v), 0) || 1;
  const bar = `<div class="bar">${a.b.map((v, j) => v > EPS ? `<i style="width:${v / pos * 100}%;background:${BC[j]}"></i>` : '').join('')}</div>`;
  const odBar = `<div class="bar"><i style="width:${Math.max(0, Math.min(100, a.tot > EPS ? a.od / a.tot * 100 : 0))}%;background:${BC[3]}"></i></div>`;
  return [
    ['tot', 'Total outstanding', fm(a.tot), `<b>${n0(a.n)}</b> open items`, bar],
    ['od', 'Overdue', fm(a.od), `<b>${pct(a.od, a.tot)}</b> of total`, ''],
    ['nd', 'Not yet due', fm(a.nd), a.due0 ? `incl. <b>${fm(a.due0)}</b> due today` : 'due after key date', ''],
    ['odp', 'Overdue %', pct(a.od, a.tot), `>90 days: <b>${fm(a.b[4])}</b>`, odBar],
    ['n', s.pp + ' with balances', n0(a.bal.length), `<b>${a.netNeg.length}</b> in net ${side === 'AR' ? 'credit' : 'debit'}`, '']
  ].map(([k, l, v, sub, extra]) => `<button class="tile" data-side="${side}" data-k="${k}"><div class="l">${l}</div><div class="v num">${v}</div><div class="s">${sub}</div>${extra}</button>`).join('');
}
function renderHero(){
  const ar = CUR.AR, ap = CUR.AP, hero = $('#hero');
  hero.classList.toggle('ar-only', S.view === 'AR'); hero.classList.toggle('ap-only', S.view === 'AP');
  if (S.view === 'all'){
    const net = ar.tot - ap.tot;
    $('#hEyebrow').textContent = 'Net AR / AP position · receivables less payables';
    $('#hBig').textContent = fm(net);
    $('#hBadges').innerHTML = `<span class="mom ${net >= 0 ? 'up' : 'dn'}">${net >= 0 ? 'Receivables exceed payables' : 'Payables exceed receivables'}</span><span>AR / AP cover ${ap.tot > EPS ? (ar.tot / ap.tot).toFixed(2) + '×' : '—'}</span><span>Key date ${dfmt(KEY)}</span>`;
    $('#hSplit').innerHTML = `<div><i style="background:#8FCDA8"></i>Receivables<b class="num">${fm(ar.tot)}</b></div><div><i style="background:#E3B866"></i>Payables<b class="num">${fm(ap.tot)}</b></div><div>Net overdue<b class="num">${fm(ar.od - ap.od)}</b></div>`;
  } else {
    const a = CUR[S.view], s = SIDE[S.view];
    $('#hEyebrow').textContent = 'Total outstanding ' + s.t.toLowerCase();
    $('#hBig').textContent = fm(a.tot);
    $('#hBadges').innerHTML = `<span class="mom ${a.od / (a.tot || 1) > .5 ? 'dn' : 'up'}">${pct(a.od, a.tot)} overdue</span><span>${n0(a.n)} open items · ${a.bal.length} ${s.pp.toLowerCase()}</span><span>Key date ${dfmt(KEY)}</span>`;
    $('#hSplit').innerHTML = `<div>Overdue<b class="num">${fm(a.od)}</b></div><div>Not yet due<b class="num">${fm(a.nd)}</b></div>`;
  }
  $('#tilesAR').innerHTML = tiles('AR'); $('#tilesAP').innerHTML = tiles('AP');
}
$('#hero').onclick = e => {
  const t = e.target.closest('.tile'); if (!t) return; const side = t.dataset.side, k = t.dataset.k, a = CUR[side];
  if (k === 'tot' || k === 'n') return goTab(side.toLowerCase());
  if (k === 'odp') return goTab('ag');
  const list = a.items.filter(x => k === 'od' ? x.od : !x.od);
  openList(`${SIDE[side].t} · ${k === 'od' ? 'overdue' : 'not yet due'}`, `${n0(list.length)} items in the current selection`, list);
};

/* ---------- overview ---------- */
function topParties(a, key, n){ return [...a.parties].filter(p => p[key] > EPS).sort((x, y) => y[key] - x[key]).slice(0, n); }
function renderOverview(){
  const ar = CUR.AR, ap = CUR.AP;
  $$('[data-tab=ov] .ar-sec').forEach(e => e.hidden = !showSide('AR'));
  $$('[data-tab=ov] .ap-sec').forEach(e => e.hidden = !showSide('AP'));
  $$('[data-tab=ov] .both-sec').forEach(e => e.hidden = S.view !== 'all');
  // working capital KPIs
  const lc = topParties(ar, 'tot', 1)[0], ls = topParties(ap, 'tot', 1)[0];
  const ex = a => a.b[3] + a.b[4];
  const k = [];
  if (S.view === 'all') k.push(['net', 'Net AR / AP position', fm(ar.tot - ap.tot), `AR ${fm(ar.tot)} − AP ${fm(ap.tot)}`]);
  if (showSide('AR')) k.push(['arx', 'AR overdue exposure (>60 d)', fm(ex(ar)), `${pct(ex(ar), ar.tot)} of AR · >90 d ${fm(ar.b[4])}`]);
  if (showSide('AP')) k.push(['apx', 'AP overdue exposure (>60 d)', fm(ex(ap)), `${pct(ex(ap), ap.tot)} of AP · >90 d ${fm(ap.b[4])}`]);
  if (showSide('AR')) k.push(['lc', 'Largest customer balance', lc ? fm(lc.tot) : '—', lc ? `${esc(lc.pn)} · ${pct(lc.tot, ar.tot)} of AR` : 'none']);
  if (showSide('AP')) k.push(['ls', 'Largest supplier balance', ls ? fm(ls.tot) : '—', ls ? `${esc(ls.pn)} · ${pct(ls.tot, ap.tot)} of AP` : 'none']);
  if (S.view !== 'all') { const a = CUR[S.view]; k.push(['cr', 'Open credit items netted', fm(a.cr), `${a.crN} credit memos, payments or G/L credits`]); k.push(['od2', 'Net overdue after credits', fm(a.od), `gross overdue debits ${fm(a.items.filter(x => x.od && x.amt > 0).reduce((t, x) => t + x.amt, 0))}`]); }
  $('#wcKpis').innerHTML = k.map(([id, l, v, s]) => `<button class="card kpi" data-k="${id}"><div class="l">${l}</div><div class="v num">${v}</div><div class="s" title="${esc(s.replace(/<[^>]+>/g, ''))}">${s}</div></button>`).join('');
  $('#wcKpis').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; const id = b.dataset.k;
    if (id === 'lc' && lc) openParty(lc.key); else if (id === 'ls' && ls) openParty(ls.key);
    else if (id === 'arx') openList('Receivables overdue more than 60 days', 'Categories 61–90 and above 90 days', ar.items.filter(x => x.b >= 3));
    else if (id === 'apx') openList('Payables overdue more than 60 days', 'Categories 61–90 and above 90 days', ap.items.filter(x => x.b >= 3));
    else if (id === 'cr') openList('Open credit items', 'Credit memos, unapplied payments and G/L credits netted into balances', CUR[S.view].items.filter(x => x.amt < 0));
    else if (id === 'od2') openList('Overdue items', '', CUR[S.view].items.filter(x => x.od)); };
  // aging charts
  const agingChart = (el, a, side) => vbar(el, BK.map(b => b.n), [{name: SIDE[side].t, col: i => BC[i], vals: a.b}], {labels: true, maxW: 54, aria: side + ' aging distribution',
    tipExtra: i => tr('Items', n0(a.bn[i])) + tr('Share of balance', pct(a.b[i], a.tot)),
    click: i => openList(`${SIDE[side].t} · ${BK[i].n}`, `${n0(a.bn[i])} items`, a.items.filter(x => x.b === i))});
  if (showSide('AR')) agingChart($('#cArAging'), ar, 'AR');
  if (showSide('AP')) agingChart($('#cApAging'), ap, 'AP');
  if (S.view === 'all'){
    vbar($('#cCompare'), ['Total outstanding', 'Overdue', 'Not yet due'], [{name:'Receivables', col:AR_C, vals:[ar.tot, ar.od, ar.nd]}, {name:'Payables', col:AP_C, vals:[ap.tot, ap.od, ap.nd]}], {labels: true, aria: 'AR versus AP',
      click: (i, j) => { const side = j === 1 ? 'AP' : 'AR'; const a = CUR[side]; const list = i === 0 ? a.items : a.items.filter(x => i === 1 ? x.od : !x.od); openList(`${SIDE[side].t} · ${['all open items', 'overdue', 'not yet due'][i]}`, '', list); }});
    vbar($('#cExposure'), BK.slice(1).map(b => b.n), [{name:'Receivables', col:AR_C, vals:ar.b.slice(1)}, {name:'Payables', col:AP_C, vals:ap.b.slice(1)}], {labels: true, aria: 'Overdue exposure',
      tipExtra: i => tr('Net (AR − AP)', ff(ar.b[i + 1] - ap.b[i + 1])),
      click: (i, j) => { const side = j === 1 ? 'AP' : 'AR'; openList(`${SIDE[side].t} · ${BK[i + 1].n}`, '', CUR[side].items.filter(x => x.b === i + 1)); }});
  }
  const topRows = a => topParties(a, 'tot', 10).map(p => ({label: p.pn, sub: `${p.side === 'AR' ? 'Customer' : 'Supplier'} ${p.pid} · ${p.n} items · ${pct(p.tot, a.tot)} of total`, parts: p.b, total: p.tot, click: () => openParty(p.key)}));
  if (showSide('AR')) hstack($('#cTopCust'), topRows(ar), {aria: 'Top customers'});
  if (showSide('AP')) hstack($('#cTopSupp'), topRows(ap), {aria: 'Top suppliers'});
  $$('.bkLegend').forEach(e => e.innerHTML = BK.map((b, j) => `<span><i class="sw" style="background:${BC[j]}"></i>${b.n}</span>`).join(''));
  // priority lists
  const plist = (el, a) => { const t = topParties(a, 'od', 8), odPos = a.parties.reduce((s, p) => s + Math.max(0, p.od), 0);
    el.innerHTML = t.length ? t.map((p, i) => `<div class="r" data-k="${esc(p.key)}"><span class="rk">${i + 1}</span><div class="nm">${esc(p.pn)}<small>${esc(p.pid)} · ${p.items.filter(x => x.od).length} overdue items${p.b[4] > EPS ? ' · >90 d ' + fm(p.b[4]) : ''}</small></div><div class="am num">${fm(p.od)}<small>${pct(p.od, odPos)} of overdue</small></div></div>`).join('') : '<div class="empty">Nothing overdue in the current selection</div>';
    el.onclick = e => { const r = e.target.closest('[data-k]'); if (r) openParty(r.dataset.k); }; };
  if (showSide('AR')) plist($('#lCollect'), ar);
  if (showSide('AP')) plist($('#lPay'), ap);
  // concentration
  const conc = [];
  ['AR', 'AP'].filter(showSide).forEach(side => { const a = CUR[side], ps = topParties(a, 'od', 1e9), den = ps.reduce((s, p) => s + p.od, 0);
    [1, 5, 10].forEach(n => { const v = ps.slice(0, n).reduce((s, p) => s + p.od, 0); conc.push(`<div class="row"><span>${side} · top ${n}</span><div class="trk"><i style="width:${den > EPS ? v / den * 100 : 0}%;background:${SIDE[side].col()}"></i></div><b class="num" style="text-align:right">${pct(v, den)}</b></div>`); }); });
  $('#lConc').innerHTML = conc.join('') + `<div class="mut" style="font-size:10.5px;margin-top:8px">Share of the overdue balance of all parties with a net overdue debit. ${n0(topParties(ar, 'od', 1e9).length)} customers and ${n0(topParties(ap, 'od', 1e9).length)} suppliers have overdue balances.</div>`;
  // > 90 days
  const p90 = [...(showSide('AR') ? ar.parties : []), ...(showSide('AP') ? ap.parties : [])].filter(p => p.b[4] > EPS).sort((x, y) => y.b[4] - x.b[4]).slice(0, 8);
  $('#l90').innerHTML = p90.length ? p90.map((p, i) => `<div class="r" data-k="${esc(p.key)}"><span class="rk">${i + 1}</span><div class="nm">${esc(p.pn)}<small><span class="chip ${p.side === 'AR' ? 'g' : 'y'}" style="font-size:9.5px">${p.side}</span> ${p.items.filter(x => x.b === 4).length} items above 90 days</small></div><div class="am num">${fm(p.b[4])}</div></div>`).join('') : '<div class="empty">No balances above 90 days</div>';
  $('#l90').onclick = e => { const r = e.target.closest('[data-k]'); if (r) openParty(r.dataset.k); };
  // upcoming obligations
  if (showSide('AP')){
    const up = ap.items.filter(x => !x.od && x.amt > EPS).sort((a, b) => HAS_DUE ? ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : b.amt - a.amt) : ((b.sym === '2') - (a.sym === '2') || b.amt - a.amt)).slice(0, 8);
    const win = n => ap.items.filter(x => !x.od && x.dd != null && -x.dd <= n).reduce((s, x) => s + x.amt, 0);
    $('#lUpcoming').innerHTML = up.length ? up.map((x, i) => `<div class="r" data-i="${x.i}"><span class="rk">${i + 1}</span><div class="nm">${esc(x.pn)}<small>${x.dd === 0 || (!HAS_DUE && x.sym === '2') ? '<span class="chip y" style="font-size:9.5px">Due today</span> ' : x.due ? `due ${dfmt(x.due)} · ` : ''}JE ${esc(x.doc)}</small></div><div class="am num">${fm(x.amt)}</div></div>`).join('') +
      `<div class="mut" style="font-size:10.5px;padding-top:8px">${HAS_DUE ? `Due today ${fm(win(0))} · within 7 days ${fm(win(7))} · within 30 days ${fm(win(30))} · all not yet due ${fm(ap.nd)}.` : `${n0(ap.items.filter(x => !x.od).length)} not-yet-due items totalling ${fm(ap.nd)}${ap.due0 ? `, of which ${fm(ap.due0)} due today` : ''}.`}</div>` : '<div class="empty">No upcoming obligations in the current selection</div>';
    $('#lUpcoming').onclick = e => { const r = e.target.closest('[data-i]'); if (r) openItem(ITEMS[+r.dataset.i]); };
  }
}

/* ---------- AR / AP pages ---------- */
const PCOLS = [['pn','Name','l'],['tot','Total'],['b0','Not due'],['b1','0–30'],['b2','31–60'],['b3','61–90'],['b4','>90'],['od','Overdue'],['odp','Overdue %'],['sh','% of total'],['n','Items']];
function pval(p, k, tot){ if (k === 'pn') return p.pn.toLowerCase(); if (k[0] === 'b') return p.b[+k[1]]; if (k === 'odp') return p.tot > EPS ? p.od / p.tot : -1e9; if (k === 'sh') return p.tot / (tot || 1); return p[k]; }
function renderPartyPage(side){
  const el = $(`[data-tab=${side.toLowerCase()}]`), s = SIDE[side], a = CUR[side];
  if (!showSide(side)){ el.innerHTML = `<div class="card empty" style="margin-top:26px">${s.t} are hidden by the current view. <button class="btn" id="showSide">Show ${s.t.toLowerCase()}</button></div>`; el.querySelector('#showSide').onclick = () => { S.view = side; render(); }; return; }
  if (!el.dataset.built){
    el.dataset.built = 1;
    el.innerHTML = `<div class="sec-h"><span class="n">1</span>${s.t} summary</div><div class="kpis" id="k${side}"></div>
      <div class="sec-h"><span class="n">2</span>Overdue and concentration</div>
      <div class="two"><section class="card"><div class="ch"><div><h2>${s.pp} with the highest overdue balances</h2><div class="st">Overdue amount split by aging category</div></div></div><div class="chart" id="cOd${side}"></div></section>
      <section class="card"><div class="ch"><div><h2>Contribution to total ${s.ab}</h2><div class="st">Share of the outstanding balance, top 10 and all others</div></div></div><div class="chart" id="cSh${side}"></div></section></div>
      <div class="sec-h"><span class="n">3</span>${s.p} aging</div>
      <section class="card"><div class="ch"><div><h2>${s.p} aging by account<span class="info" title="Select a name to open its items; use the arrow to expand items in place. Select a column heading to sort.">i</span></h2><div class="st">Balances per ${s.p.toLowerCase()}, split into aging categories, with overdue share and contribution to total</div></div></div>
      <div class="tbar"><label class="search"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="5"/><path d="m11 11 3.5 3.5"/></svg><input id="q${side}" type="search" placeholder="Search ${s.p.toLowerCase()} name or account" aria-label="Search ${s.pp}"></label>
      <span class="cnt-l" id="c${side}"></span><button class="btn" id="x${side}">Expand all</button><button class="btn" id="csv${side}">Export CSV</button></div>
      <div class="tw" style="max-height:680px"><table class="bt" id="t${side}"></table></div></section>`;
    el.querySelector('#q' + side).oninput = e => { S.pq[side] = e.target.value; renderPartyTable(side); };
    el.querySelector('#csv' + side).onclick = () => { const rows = partyRows(side);
      csvDl(`${s.ab}_aging_by_${s.p.toLowerCase()}`, [s.p + ' account', s.p + ' name', 'Total ' + CL, 'Not yet due', '0-30 days', '31-60 days', '61-90 days', 'Above 90 days', 'Overdue', 'Overdue %', '% of total', 'Open items', 'Key date'],
        rows.map(p => [p.pid, p.pn, p.tot.toFixed(2), ...p.b.map(v => v.toFixed(2)), p.od.toFixed(2), p.tot > EPS ? (p.od / p.tot * 100).toFixed(2) : '', (p.tot / (a.tot || 1) * 100).toFixed(2), p.n, KEY])); };
    el.querySelector('#x' + side).onclick = e => { const rows = partyRows(side); const allOpen = rows.every(p => S.open.has(p.key)); rows.forEach(p => allOpen ? S.open.delete(p.key) : S.open.add(p.key)); renderPartyTable(side); };
  }
  const k = $('#k' + side);
  k.innerHTML = [
    ['Total outstanding', fm(a.tot), `${n0(a.n)} open items`],
    ['Overdue', fm(a.od), `${pct(a.od, a.tot)} of total`],
    ['Not yet due', fm(a.nd), a.due0 ? `incl. ${fm(a.due0)} due today` : 'due after key date'],
    ['Above 90 days', fm(a.b[4]), `${pct(a.b[4], a.tot)} of total`],
    [s.pp + ' with balances', n0(a.bal.length), `${a.netNeg.length} in net ${side === 'AR' ? 'credit' : 'debit'} · open credits ${fm(side === 'AR' ? a.cr : -a.dr)}`]
  ].map(([l, v, sb]) => `<div class="card kpi"><div class="l">${l}</div><div class="v num">${v}</div><div class="s">${sb}</div></div>`).join('');
  hstack($('#cOd' + side), topParties(a, 'od', 10).map(p => ({label: p.pn, sub: `${p.pid} · ${pct(p.od, p.tot)} of its balance overdue`, parts: [0, ...p.b.slice(1)], total: p.od, click: () => openParty(p.key)})), {totLabel: 'Overdue'});
  const tp = topParties(a, 'tot', 10), rest = a.tot - tp.reduce((t, p) => t + p.tot, 0);
  const shRows = tp.map(p => ({label: p.pn, sub: `${pct(p.tot, a.tot)} of total ${s.ab}`, parts: [p.tot], cols: [s.col()], names: ['Balance'], total: p.tot, click: () => openParty(p.key)}));
  if (Math.abs(rest) > EPS) shRows.push({label: `All other ${s.pp.toLowerCase()} (${a.parties.length - tp.length})`, sub: `${pct(rest, a.tot)} of total ${s.ab}`, parts: [rest], cols: ['var(--tx-3)'], names: ['Balance'], total: rest, click: () => openList(`Other ${s.pp.toLowerCase()}`, '', a.items.filter(x => !tp.some(p => p.key === x.key)))});
  hstack($('#cSh' + side), shRows, {});
  // append % labels for share chart
  renderPartyTable(side);
}
function partyRows(side){
  const a = CUR[side], q = S.pq[side].trim().toLowerCase(), [sk, sd] = S.ps[side];
  return a.parties.filter(p => !q || p.pn.toLowerCase().includes(q) || p.pid.includes(q))
    .sort((x, y) => { const u = pval(x, sk, a.tot), v = pval(y, sk, a.tot); return (u < v ? -1 : u > v ? 1 : 0) * sd; });
}
function renderPartyTable(side){
  const a = CUR[side], rows = partyRows(side), t = $('#t' + side), [sk, sd] = S.ps[side];
  $('#c' + side).textContent = `${rows.length} of ${a.parties.length} ${SIDE[side].pp.toLowerCase()}`;
  const head = '<thead><tr><th></th>' + PCOLS.map(([k, l, c]) => `<th class="s ${c || ''} ${k === sk ? 'on' + (sd > 0 ? ' asc' : '') : ''}" data-s="${k}">${k === 'pn' ? SIDE[side].p : l}</th>`).join('') + '<th class="l">Profile</th></tr></thead>';
  let body = '';
  const tt = {tot:0, b:[0,0,0,0,0], od:0, n:0};
  rows.forEach(p => {
    tt.tot += p.tot; p.b.forEach((v, j) => tt.b[j] += v); tt.od += p.od; tt.n += p.n;
    const pos = p.b.reduce((s, v) => s + Math.max(0, v), 0) || 1, op = S.open.has(p.key);
    body += `<tr class="it" data-p="${esc(p.key)}"><td style="width:22px"><button class="car ${op ? 'op' : ''}" data-x="${esc(p.key)}" aria-label="Expand items">▶</button></td>
      <td class="l"><button class="lnk" data-o="${esc(p.key)}">${esc(p.pn)}</button><div class="mut" style="font-size:10px">${esc(p.pid)}</div></td>
      <td class="num"><b>${fl(p.tot)}</b></td>${p.b.map(v => `<td class="num">${fl(v)}</td>`).join('')}<td class="num">${fl(p.od)}</td>
      <td class="num">${p.tot > EPS ? `<span class="chip ${p.od / p.tot > .5 ? 'r' : p.od / p.tot > .2 ? 'y' : 'g'}">${pct(p.od, p.tot)}</span>` : '<span class="mut">—</span>'}</td>
      <td class="num">${pct(p.tot, a.tot)}</td><td class="num">${p.n}</td>
      <td><div class="pbar">${p.b.map((v, j) => v > EPS ? `<i style="width:${v / pos * 100}%;background:${BC[j]}"></i>` : '').join('')}</div></td></tr>`;
    if (op) [...p.items].sort((x, y) => (y.dd ?? y.dOver ?? -1e6) - (x.dd ?? x.dOver ?? -1e6) || y.amt - x.amt).forEach(x => {
      body += `<tr class="sub" data-i="${x.i}"><td></td><td class="l">JE ${esc(x.doc)} · ${esc(x.typ)} · ${x.due ? 'due ' + dfmt(x.due) : dfmt(x.dt)} <span class="mut">· ${x.dd != null ? (x.dd > 0 ? x.dd + ' d overdue' : 'not due') : (x.age ?? '—') + ' d'}${x.asg ? ' · ' + esc(x.asg) : ''}</span></td>
        <td class="num">${fl(x.amt)}</td>${BK.map((_, j) => `<td class="num">${j === x.b ? fl(x.amt) : ''}</td>`).join('')}<td class="num">${x.od ? fl(x.amt) : ''}</td><td class="l">${symChip(x)}</td><td></td><td></td><td></td></tr>`;
    });
  });
  const foot = `<tfoot><tr><td></td><td class="l">Total · ${rows.length} ${SIDE[side].pp.toLowerCase()}</td><td class="num">${fm(tt.tot)}</td>${tt.b.map(v => `<td class="num">${fm(v)}</td>`).join('')}<td class="num">${fm(tt.od)}</td><td class="num">${pct(tt.od, tt.tot)}</td><td class="num">${pct(tt.tot, a.tot)}</td><td class="num">${tt.n}</td><td></td></tr></tfoot>`;
  t.innerHTML = head + '<tbody>' + (body || `<tr><td colspan="14" class="empty">No ${SIDE[side].pp.toLowerCase()} match</td></tr>`) + '</tbody>' + foot;
  t.onclick = e => {
    const th = e.target.closest('th[data-s]'); if (th){ const k = th.dataset.s; S.ps[side] = [k, S.ps[side][0] === k ? -S.ps[side][1] : (k === 'pn' ? 1 : -1)]; return renderPartyTable(side); }
    const x = e.target.closest('[data-x]'); if (x){ S.open.has(x.dataset.x) ? S.open.delete(x.dataset.x) : S.open.add(x.dataset.x); return renderPartyTable(side); }
    const sub = e.target.closest('tr.sub'); if (sub) return openItem(ITEMS[+sub.dataset.i]);
    const r = e.target.closest('tr[data-p]'); if (r) openParty(r.dataset.p);
  };
}

/* ---------- aging analysis ---------- */
function renderAging(){
  const ar = CUR.AR, ap = CUR.AP;
  $$('[data-tab=ag] .ar-sec').forEach(e => e.hidden = !showSide('AR'));
  $$('[data-tab=ag] .ap-sec').forEach(e => e.hidden = !showSide('AP'));
  const cols = ['AR', 'AP'].filter(showSide);
  const row = (lab, f, cls, k) => `<tr class="${cls || 'it'}" ${k != null ? `data-b="${k}"` : ''}><td class="l">${lab}</td>${cols.map(s => { const a = CUR[s], [v, n] = f(a); return `<td class="num">${fl(v)}</td><td class="num">${n0(n)}</td><td class="num">${pct(v, a.tot)}</td>`; }).join('')}${cols.length === 2 ? `<td class="num">${fl(f(ar)[0] - f(ap)[0])}</td>` : ''}</tr>`;
  let h = `<thead><tr><th class="l">Aging category</th>${cols.map(s => `<th>${s} amount</th><th>${s} items</th><th>% of ${s}</th>`).join('')}${cols.length === 2 ? '<th>Net (AR − AP)</th>' : ''}</tr></thead><tbody>`;
  h += row(bkChip(0) + ' <span class="mut">due on or after key date</span>', a => [a.b[0], a.bn[0]], 'it', 0);
  for (let j = 1; j < 5; j++) h += row(bkChip(j), a => [a.b[j], a.bn[j]], 'it', j);
  h += row('<b>Total overdue</b>', a => [a.od, a.n - a.bn[0]], 'it', 'od');
  h += '</tbody><tfoot>' + row('Total outstanding', a => [a.tot, a.n], ' ') + '</tfoot>';
  $('#agTable').innerHTML = h;
  $('#agTable').onclick = e => { const r = e.target.closest('tr[data-b]'); if (!r) return; const k = r.dataset.b;
    const list = CUR.sel.filter(x => k === 'od' ? x.od : x.b === +k); openList(k === 'od' ? 'All overdue items' : BK[+k].n, cols.join(' + '), list); };
  $('#agCsv').onclick = () => csvDl('aging_category_summary', ['Aging category', ...cols.flatMap(s => [s + ' amount ' + CL, s + ' items', '% of ' + s])],
    [...BK.map((b, j) => [b.n, ...cols.flatMap(s => { const a = CUR[s]; return [a.b[j].toFixed(2), a.bn[j], a.tot ? (a.b[j] / a.tot * 100).toFixed(2) : '']; })]),
     ['Total overdue', ...cols.flatMap(s => { const a = CUR[s]; return [a.od.toFixed(2), a.n - a.bn[0], a.tot ? (a.od / a.tot * 100).toFixed(2) : '']; })],
     ['Total outstanding', ...cols.flatMap(s => { const a = CUR[s]; return [a.tot.toFixed(2), a.n, '100.00']; })]]);
  $('#agBasis').innerHTML = basisHtml(true);
  // by type
  cols.forEach(side => { const a = CUR[side], types = [...new Set(a.items.map(x => x.typ))].sort();
    let t = `<thead><tr><th class="l">Type</th>${BK.map(b => `<th>${b.sh}</th>`).join('')}<th>Total</th><th>Items</th></tr></thead><tbody>`;
    types.forEach(ty => { const its = a.items.filter(x => x.typ === ty), b = [0,0,0,0,0]; its.forEach(x => b[x.b] += x.amt);
      t += `<tr class="it" data-t="${ty}"><td class="l"><b>${ty}</b> <span class="mut">${esc(TYPES[ty] || '')}</span></td>${b.map(v => `<td class="num">${fl(v)}</td>`).join('')}<td class="num"><b>${fl(b.reduce((s, v) => s + v, 0))}</b></td><td class="num">${its.length}</td></tr>`; });
    t += `</tbody><tfoot><tr><td class="l">Total</td>${a.b.map(v => `<td class="num">${fm(v)}</td>`).join('')}<td class="num">${fm(a.tot)}</td><td class="num">${a.n}</td></tr></tfoot>`;
    const el = $('#agType' + side); el.innerHTML = t;
    el.onclick = e => { const r = e.target.closest('tr[data-t]'); if (r) openList(`${SIDE[side].t} · type ${r.dataset.t}`, TYPES[r.dataset.t] || '', a.items.filter(x => x.typ === r.dataset.t)); };
  });
  // posting month profile
  cols.forEach(side => { const a = CUR[side], months = [], kd = new Date(KEYD);
    for (let i = 17; i >= 0; i--){ const d = new Date(kd.getFullYear(), kd.getMonth() - i, 1); months.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); }
    const first = months[0], vals = new Array(months.length + 1).fill(0), cnt = new Array(months.length + 1).fill(0);
    a.items.forEach(x => { const m = x.dt ? x.dt.slice(0, 7) : null; let idx = m && m >= first ? months.indexOf(m) + 1 : 0; if (m && m > months[months.length - 1]) idx = months.length; vals[idx] += x.amt; cnt[idx]++; });
    const labels = ['Earlier', ...months.map(m => MON[+m.slice(5) - 1] + ' ' + m.slice(2, 4))];
    vbar($('#c' + (side === 'AR' ? 'Ar' : 'Ap') + 'Month'), labels, [{name: 'Open balance', col: SIDE[side].col(), vals}], {rot: true, h: 250, maxW: 22, aria: side + ' open balance by posting month',
      tipExtra: i => tr('Items', n0(cnt[i])),
      click: i => openList(`${SIDE[side].t} posted ${labels[i]}`, '', a.items.filter(x => { const m = x.dt ? x.dt.slice(0, 7) : null; return i === 0 ? (!m || m < first) : (i === months.length ? m >= months[i - 1] : m === months[i - 1]); }))});
  });
  // trend
  const h2 = HIST.filter(h => h.key <= KEY);
  $('#trendSub').textContent = h2.length > 1 ? `${h2.length} month-ends rebuilt from posting and clearing dates · company totals, not affected by filters` : 'One point only: the key date is in the first month of the data · not affected by filters';
  const se = [];
  if (showSide('AR')) se.push({name:'AR outstanding', col:AR_C, vals:h2.map(h => h.arTotal)}, {name:'AR overdue', col:AR_C, dash:1, vals:h2.map(h => h.arOverdue)});
  if (showSide('AP')) se.push({name:'AP outstanding', col:AP_C, vals:h2.map(h => h.apTotal)}, {name:'AP overdue', col:AP_C, dash:1, vals:h2.map(h => h.apOverdue)});
  $('#trendLegend').innerHTML = se.map(s => `<span><svg width="18" height="8"><line x1="0" x2="18" y1="4" y2="4" stroke="${s.col}" stroke-width="2" ${s.dash ? 'stroke-dasharray="4 3"' : ''}/></svg>${s.name}</span>`).join('');
  lines($('#cTrend'), h2.map(h => dfmt(h.key)), se, {h: 220});
}
function basisHtml(long){
  const due = HAS_DUE;
  const chk = ITEMS.filter(x => x.due && x.sym), agree = chk.filter(x => (x.sym === '3') === x.od).length;
  return `<div class="note" style="margin:0"><b>Aging basis.</b> ${due ? `Days overdue = key date (${dfmt(KEY)}) − net due date, from the net due date in S/4HANA. Items due on the key date are not overdue. Categories: not yet due · 1–30 · 31–60 · 61–90 · above 90 days.${ITEMS.some(x => !x.due) ? ' Items without a net due date fall back to SAP status and days since posting.' : ''}`
    : `Overdue or not yet due comes from SAP's own due status in the extract (Due Net symbol: 1 = not yet due, 2 = due today, 3 = overdue), so items due on the key date count as not yet due. The extract has no net due date, so <b>overdue items are placed in the 0–30 / 31–60 / 61–90 / >90 day bands by days since posting date</b>. That overstates days overdue by the payment term. Adding the Net Due Date column to the SAP export makes the dashboard age by due date automatically.`}
    ${long ? ' Buckets are mutually exclusive: not yet due · 1–30 · 31–60 · 61–90 · 91+ days. The line-item exports carry no bucket fields, so there is no SAP bucket boundary to reconcile here. SAP’s own aging apps (AP Aging Analysis F1733; the AR aging grid, which allows at most three net-due intervals) use configurable intervals: set them to 30 / 60 / 90 when comparing.' : ''}</div>`;
}

/* ---------- transactions ---------- */
const TXC = [['side','Side','l'],['pn','Party','l'],['doc','Journal entry','l'],['typ','Type','l'],['ddt','Doc date'],['dt','Posted'],['due','Net due'],['dd','Days overdue'],['b','Category','l'],['sym','SAP status','l'],['amt','Balance ' + CL],['asg','Assignment','l'],['loc','Amount RWF']].filter(c => !(HAS_DUE && c[0] === 'sym'));
function txRows(){
  const q = S.txQ.trim().toLowerCase(), [k, d] = S.txSort;
  return CUR.sel.filter(x => !q || (x.pn + ' ' + x.pid + ' ' + x.doc + ' ' + x.asg + ' ' + x.typ).toLowerCase().includes(q))
    .sort((a, b) => { let u = a[k], v = b[k]; if (u == null) u = -Infinity; if (v == null) v = -Infinity; if (typeof u === 'string') { u = u.toLowerCase(); v = String(v).toLowerCase(); } return (u < v ? -1 : u > v ? 1 : 0) * d; });
}
function renderTx(){
  const rows = txRows(), [sk, sd] = S.txSort, shown = rows.slice(0, S.txN), sum = rows.reduce((s, x) => s + x.amt, 0);
  $('#txCount').textContent = `${n0(rows.length)} items · ${fm(sum)}${rows.length > shown.length ? ' · showing ' + shown.length : ''}`;
  $('#txTable').innerHTML = '<thead><tr>' + TXC.map(([k, l, c]) => `<th class="s ${c || ''} ${k === sk ? 'on' + (sd > 0 ? ' asc' : '') : ''}" data-s="${k}">${l}</th>`).join('') + '</tr></thead><tbody>' +
    shown.map(x => `<tr class="it" data-i="${x.i}"><td class="l"><span class="chip ${x.side === 'AR' ? 'g' : 'y'}">${x.side}</span></td><td class="l" style="min-width:170px"><b>${esc(x.pn)}</b><div class="mut" style="font-size:10px">${esc(x.pid)}</div></td>
      <td class="l num">${esc(x.doc)}</td><td class="l" title="${esc(TYPES[x.typ] || '')}">${esc(x.typ)}</td><td class="num">${dfmt(x.ddt)}</td><td class="num">${dfmt(x.dt)}</td><td class="num">${dfmt(x.due)}</td><td class="num">${ddCell(x)}</td><td class="l">${bkChip(x.b)}</td>${HAS_DUE ? '' : `<td class="l">${symChip(x)}</td>`}
      <td class="num"><b>${fl(x.amt)}</b></td><td class="l wrap" style="max-width:130px">${esc(x.asg) || '<span class="mut">—</span>'}</td><td class="num mut">${x.loc == null ? '—' : Math.round(x.loc).toLocaleString('en-US')}</td></tr>`).join('') +
    (shown.length ? '' : `<tr><td colspan="${TXC.length}" class="empty">No items match</td></tr>`) + `</tbody><tfoot><tr><td class="l" colspan="${TXC.length - 3}">Total · ${n0(rows.length)} items</td><td class="num">${fm(sum)}</td><td></td><td></td></tr></tfoot>`;
  $('#txMore').innerHTML = rows.length > shown.length ? `<button class="btn" id="txMoreBtn">Show ${Math.min(300, rows.length - shown.length)} more</button>` : '';
  if (rows.length > shown.length) $('#txMoreBtn').onclick = () => { S.txN += 300; renderTx(); };
}
$('#txTable').onclick = e => { const th = e.target.closest('th[data-s]'); if (th){ const k = th.dataset.s; S.txSort = [k, S.txSort[0] === k ? -S.txSort[1] : (['pn','side','doc','typ','asg','sym'].includes(k) ? 1 : -1)]; return renderTx(); }
  const r = e.target.closest('tr[data-i]'); if (r) openItem(ITEMS[+r.dataset.i]); };
$('#txQ').oninput = e => { S.txQ = e.target.value; S.txN = 150; renderTx(); };
$('#txCsv').onclick = () => exportItems(txRows(), 'AR_AP_open_items');

/* ---------- data quality & reconciliation ---------- */
let DQ = [];
function buildDQ(){
  const open = ITEMS, out = [];
  const add = (id, sev, side, title, impact, list) => out.push({id, sev, side, title, impact, list});
  add('fut', 'r', 'AR/AP', 'Posting date after the key date', 'Item posted in the future relative to the key date.', open.filter(x => x.dt && x.dt > KEY));
  add('docfut', 'r', 'AR/AP', 'Document date after the key date', 'SAP uses the document date as baseline, so the net due date is pushed out and the item shows as not yet due. Likely a year typo on entry.', open.filter(x => x.ddt && x.ddt > KEY));
  if (HAS_DUE) add('fardue', 'r', 'AR/AP', 'Net due date more than a year after posting', 'Implausible due date, usually from a wrong document (baseline) date. The item is still in every total but shows as not yet due until corrected in SAP.', open.filter(x => x.due && x.dt && days(new Date(x.dt + 'T00:00:00'), new Date(x.due + 'T00:00:00')) > 365));
  add('nodt', 'r', 'AR/AP', 'No valid posting date', 'Cannot be aged by date; placed in 0–30 days if SAP marks it overdue.', open.filter(x => !x.dt));
  const g = new Map(); open.forEach(x => { const k = [x.side, x.pid, x.dt, x.amt.toFixed(2), x.asg].join('|'); (g.get(k) || g.set(k, []).get(k)).push(x); });
  add('dup', 'r', 'AR/AP', 'Possible duplicate postings', 'Same party, posting date, amount and assignment (or both blank) on different journal entries. Check before collecting or paying.', [...g.values()].filter(v => v.length > 1).flat());
  const parties = agg(open).parties;
  const g2 = new Map(); open.filter(x => x.amt < 0 && x.asg).forEach(x => { const k = [x.side, x.pid, x.dt, x.asg].join('|'); (g2.get(k) || g2.set(k, []).get(k)).push(x); });
  add('multicr', 'r', 'AR/AP', 'Several credits on the same day against one reference', 'Two or more payments or credits for the same party, posting date and invoice reference. Usually a payment posted more than once; check against the bank statement before clearing.', [...g2.values()].filter(v => v.length > 1).flat());
  add('arcr', 'y', 'AR', 'Customers with a net credit balance', 'Customer has paid or been credited more than invoiced. Refund, apply or reclassify.', parties.filter(p => p.side === 'AR' && p.tot < -EPS).flatMap(p => p.items));
  add('apdr', 'y', 'AP', 'Suppliers with a net debit balance', 'Advance or overpayment to supplier. Recover or offset against future invoices.', parties.filter(p => p.side === 'AP' && p.tot < -EPS).flatMap(p => p.items));
  add('uncr', 'y', 'AR', 'Unapplied customer credits', 'Open credit memos, payments or G/L credits that are not cleared against invoices. They reduce the net balance but not the gross invoices due.', open.filter(x => x.side === 'AR' && x.amt < 0));
  add('undr', 'y', 'AP', 'Unapplied supplier debits', 'Open supplier payments, credit memos or G/L debits that are not cleared against invoices.', open.filter(x => x.side === 'AP' && x.amt < 0));
  add('off', 'y', 'AR/AP', 'Offsetting items not cleared', 'Party has open debits and credits that net to within 2% of each other: likely ready for clearing (F-32 / F-44 or Clear Open Items).', parties.filter(p => { const dr = p.items.filter(x => x.amt > 0).reduce((s, x) => s + x.amt, 0), cr = -p.items.filter(x => x.amt < 0).reduce((s, x) => s + x.amt, 0); return dr > 100 && cr > 100 && Math.abs(dr - cr) <= .02 * Math.max(dr, cr); }).flatMap(p => p.items));
  add('old', 'y', 'AR/AP', 'Open items older than 365 days', 'Stale balances: confirm collectability or obligation, provide, or write off.', open.filter(x => x.age != null && x.age > 365));
  const openDr = new Set(open.filter(x => x.amt > 0 && x.asg).map(x => x.side + x.pid + '|' + x.asg));
  const lnk = open.filter(x => x.amt < 0 && x.asg && openDr.has(x.side + x.pid + '|' + x.asg));
  const lnkKeys = new Set(lnk.map(x => x.side + x.pid + '|' + x.asg));
  add('cmref', 'y', 'AR/AP', 'Credits open against an open item with the same reference', 'A credit memo, payment or G/L credit carries the same assignment as an open invoice of the same party but was not cleared against it. Clear them so the invoice stops showing as overdue.', open.filter(x => x.asg && lnkKeys.has(x.side + x.pid + '|' + x.asg)));
  if (HAS_DUE) add('nodue', 'r', 'AR/AP', 'Open item without a net due date', 'Aged by SAP due status and days since posting instead of by due date.', open.filter(x => !x.due));
  add('noasg', 'n', 'AR/AP', 'Missing assignment / reference', 'No invoice or reference number to match against the customer or supplier statement.', open.filter(x => !x.asg));
  const arr = open.filter(x => x.side === 'AR' && x.loc != null && Math.abs(x.raw) > 1), recent = arr.filter(x => x.age != null && x.age <= 30).map(x => x.loc / x.raw).sort((a, b) => a - b), med = recent.length ? recent[recent.length >> 1] : null;
  if (med) add('fx', 'n', 'AR', `USD translated at historical rates (more than 5% from recent ${med.toFixed(0)} RWF/USD)`, 'Functional-currency amounts are fixed at the posting-date rate and are not revalued to the key date.', arr.filter(x => Math.abs(x.loc / x.raw / med - 1) > .05));
  DQ = out;
}
function renderDQ(){
  const all = {AR: agg(ITEMS.filter(x => x.side === 'AR')), AP: agg(ITEMS.filter(x => x.side === 'AP'))};
  const chk = (ok, title, eq, warn) => `<div class="recon ${ok ? '' : warn ? 'warn' : 'fail'}"><span class="ic">${ok ? '✓' : warn ? '!' : '✕'}</span><div><b>${title}</b><div class="eq">${eq}</div></div></div>`;
  const near = (a, b) => Math.abs(a - b) < 0.01;
  let h = '';
  ['AR', 'AP'].forEach(side => { const a = all[side], m = META.src[side], s = SIDE[side], sign = side === 'AP' ? -1 : 1;
    const ps = a.parties.reduce((t, p) => t + p.tot, 0), bs = a.b.slice(1).reduce((t, v) => t + v, 0);
    h += `<div style="font:600 10px var(--body);letter-spacing:.1em;text-transform:uppercase;color:var(--tx-3);margin:6px 0 8px">${s.t} · ${m.file}</div>`;
    h += chk(a.n === m.open && near(a.tot, sign * m.openSum), `Dashboard total equals the source extract`, `${n0(a.n)} open items loaded = ${n0(m.open)} open rows in file · ${ff(a.tot)} = ${ff(sign * m.openSum)}${side === 'AP' ? ' (SAP credit sign reversed)' : ''}`);
    h += chk(near(ps, a.tot), `Total ${s.ab} equals the sum of ${s.pp.toLowerCase()} balances`, `Σ ${a.parties.length} ${s.pp.toLowerCase()} = ${ff(ps)} · total = ${ff(a.tot)}`);
    h += chk(near(a.od + a.nd, a.tot), 'Total outstanding equals overdue plus not yet due', `${ff(a.od)} + ${ff(a.nd)} = ${ff(a.od + a.nd)}`);
    h += chk(near(bs, a.od), 'Total overdue equals the sum of the overdue categories', `${a.b.slice(1).map(ff).join(' + ')} = ${ff(bs)}`);
    h += m.openOnly ? chk(true, 'Open-items export', `Every row of ${esc(m.file)} is an open item at the key date (Status = Open Items); no cleared rows to exclude`)
                    : chk(near(m.clearedSum, 0), 'Cleared items net to zero', `${n0(m.cleared)} cleared rows excluded · net ${ff(m.clearedSum)}`, true);
    h += chk(true, 'Negative balances and offsetting entries kept', `${a.crN} open credit items (${ff(a.cr)}) and ${a.netNeg.length} net-${side === 'AR' ? 'credit' : 'debit'} ${s.pp.toLowerCase()} are included in every total`);
  });
  const fa = CUR.AR, fp = CUR.AP;
  h += `<div style="font:600 10px var(--body);letter-spacing:.1em;text-transform:uppercase;color:var(--tx-3);margin:12px 0 8px">Current selection</div>`;
  h += chk(near(fa.parties.reduce((t, p) => t + p.tot, 0), fa.tot) && near(fp.parties.reduce((t, p) => t + p.tot, 0), fp.tot) && near(CUR.sel.reduce((t, x) => t + x.amt, 0), fa.tot + fp.tot),
    'Cards, tables and charts use the same filtered items', `AR ${ff(fa.tot)} (${fa.n} items) · AP ${ff(fp.tot)} (${fp.n} items) · ${CUR.sel.length} of ${ITEMS.length} open items selected`);
  $('#reconList').innerHTML = h;
  $('#dqTable').innerHTML = `<thead><tr><th class="l">Severity</th><th class="l">Issue</th><th class="l">Side</th><th>Items</th><th>Net ${CL}</th><th class="l">Why it matters / action</th></tr></thead><tbody>` +
    DQ.map((d, i) => `<tr class="it" data-d="${i}"><td class="l"><span class="chip ${d.sev}">${d.sev === 'r' ? 'High' : d.sev === 'y' ? 'Medium' : 'Info'}</span></td><td class="l"><b>${esc(d.title)}</b></td><td class="l">${d.side}</td>
      <td class="num">${d.list.length ? n0(d.list.length) : '<span class="chip g">none</span>'}</td><td class="num">${d.list.length ? fl(d.list.reduce((s, x) => s + x.amt, 0)) : ''}</td><td class="l wrap" style="min-width:260px;color:var(--tx-2)">${esc(d.impact)}</td></tr>`).join('') +
    `<tr><td class="l"><span class="chip n">Info</span></td><td class="l"><b>Fields not in the extract</b></td><td class="l">AR/AP</td><td></td><td></td><td class="l wrap" style="color:var(--tx-2)">${[HAS_DUE ? '' : 'Net due date', META.src.AR.hasPosting ? '' : 'Posting date (Journal Entry Date is used)', 'Payment terms', 'Original invoice amount', 'Document currency amount'].filter(Boolean).join(', ')} are not in the exports.${META.src.AP.hasLocal ? '' : ' The supplier export also has no company-code (RWF) amount.'} Clearing dates are in the extract, so past key dates are rebuilt from posting and clearing dates.</td></tr></tbody>`;
  $('#dqTable').onclick = e => { const r = e.target.closest('tr[data-d]'); if (!r) return; const d = DQ[+r.dataset.d]; if (d.list.length) openList(d.title, d.impact, d.list); };
  $('#srcInfo').innerHTML = ['AR', 'AP'].map(side => { const m = META.src[side]; return `<dl class="dl"><dt>${SIDE[side].t}</dt><dd><b>${esc(m.file)}</b> · saved ${esc(m.saved)} · ${n0(m.rows)} rows${m.openOnly ? ' · open-items export' : ` (${n0(m.open)} open, ${n0(m.cleared)} cleared)`}</dd><dt>Columns</dt><dd class="mut">${esc(m.columns.join(' · '))}</dd></dl>`; }).join('') +
    `<dl class="dl"><dt>Key date</dt><dd>${dfmt(KEY)} (today in Kigali by default; earlier dates are rebuilt from posting and clearing dates)</dd><dt>Dates</dt><dd>${META.src.AR.hasPosting ? 'Aging uses Net Due Date (days overdue) and Posting Date (age since posting). Journal Entry Date is the document date: shown, never used for aging.' : 'Journal Entry Date used as posting date'}</dd><dt>Dashboard built</dt><dd>${esc(META.built)}</dd><dt>Currency</dt><dd>USD = SAP functional currency (Amount in Functional Currency), translated at the posting-date rate. Company code currency is RWF.</dd><dt>Sign convention</dt><dd>Receivables as in SAP (debit positive). Payables reversed so an amount owed to a supplier is positive; a supplier debit balance shows as negative.</dd></dl>`;
}

/* ---------- tabs & render ---------- */
function goTab(t){ S.tab = t; render(); window.scrollTo({top: 0, behavior: 'smooth'}); }
$('#tabs').onclick = e => { const b = e.target.closest('button'); if (b) goTab(b.dataset.t); };
function render(){
  if (!ITEMS.length && !META.keyDate) return;
  compute(); syncControls();
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === S.tab));
  $$('[data-tab]').forEach(e => e.hidden = e.dataset.tab !== S.tab);
  $('#hero').hidden = ['tx', 'dq'].includes(S.tab); $('#basisNote').hidden = ['ag', 'tx', 'dq'].includes(S.tab);
  renderHero();
  if (S.tab === 'ov') renderOverview();
  else if (S.tab === 'ar') renderPartyPage('AR');
  else if (S.tab === 'ap') renderPartyPage('AP');
  else if (S.tab === 'ag') renderAging();
  else if (S.tab === 'tx') renderTx();
  else if (S.tab === 'dq') renderDQ();
}
let rt; const onResize = () => { clearTimeout(rt); rt = setTimeout(render, 150); }; window.addEventListener('resize', onResize);
$('.hero').insertAdjacentHTML('afterend', '<div class="basis" id="basisNote"></div>');

/* ---------- live data ---------- */
const BIDX = {notdue: 0, nodue: 0, d1_30: 1, d31_60: 2, d61_90: 3, d90p: 4};
function load(p, view){
  const m = p.meta, cur = m.cur;
  CURN = cur; CS = cur === 'rwf' ? 'RWF ' : '$'; CL = cur === 'rwf' ? 'RWF' : 'USD';
  KEY = m.keyDate; KEYD = new Date(KEY + 'T00:00:00');
  ITEMS = p.items.map((r, i) => {
    const sgn = r.s === 'AP' ? -1 : 1, due = r.du || null, dd = due ? r.dy : null, dt = r.po || null;
    const age = dt ? days(new Date(dt + 'T00:00:00'), KEYD) : null;
    const od = dd != null && dd > 0, b = BIDX[r.b] || 0;
    return {i, side: r.s, pid: r.p, pn: r.pn, doc: r.doc, typ: r.t, dt, ddt: r.dd || null, asg: r.a, sym: '', raw: sgn * r.usd, amt: cur === 'rwf' ? r.rwf : r.usd, loc: sgn * r.rwf,
      due, dd, sgl: r.g, cc: '2000', age, od, dOver: dd, b, basis: due ? 'due' : 'none', yr: dt ? dt.slice(0, 4) : '', key: r.s + r.p};
  });
  const cnt = s => p.hero[s].count;
  META = {keyDate: KEY, built: m.readAt ? new Date(m.readAt).toLocaleString('en-GB') : '',
    src: ['AR', 'AP'].reduce((o, s) => (o[s] = {file: 'YY1_AIF_OPEN_ITEMS_CDS (' + (s === 'AR' ? 'customer' : 'supplier') + ' items)', open: cnt(s), openSum: (s === 'AP' ? -1 : 1) * p.ties.items[s], rows: cnt(s),
      saved: m.readAt ? new Date(m.readAt).toLocaleString('en-GB') : '', openOnly: true, hasPosting: true, hasLocal: true, hasDueDate: true,
      columns: ['Customer / Supplier', 'AccountingDocument', 'AccountingDocumentType', 'PostingDate', 'DocumentDate', 'NetDueDate', 'ClearingDate', 'AssignmentReference', 'SpecialGLCode', 'AmountInFunctionalCurrency', 'AmountInCompanyCodeCurrency']}, o), {})};
  HIST = p.trend.map(t => ({key: t.date, arTotal: t.AR.total, arOverdue: t.AR.overdue, apTotal: t.AP.total, apOverdue: t.AP.overdue}));
  if (view) S.view = view;
  if (S.cust && !ITEMS.some(x => x.side === 'AR' && x.pid === S.cust)) S.cust = '';
  if (S.supp && !ITEMS.some(x => x.side === 'AP' && x.pid === S.supp)) S.supp = '';
  S.open = new Set();
  $('#curName').textContent = CL;
  $$('#curSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === cur));
  $$('.extDate').forEach(e => e.textContent = 'key date ' + dfmt(KEY));
  $('#keyDate').textContent = dfmt(KEY);
  $('#basisNote').innerHTML = basisHtml(false);
  const today = m.today, first = m.first, last = (p.options.monthEnds || []);
  const fk = $('#fKey'); fk.min = first; fk.max = today; fk.value = KEY;
  const mes = hooks.monthEnds || [];
  $('#fMonth').innerHTML = '<option value="">Previous month-ends…</option>' + mes.map(d => `<option value="${d}">${dfmt(d)}</option>`).join('');
  $('#fMonth').value = mes.includes(KEY) ? KEY : '';
  $$('#keySeg button').forEach(b => b.classList.toggle('on', b.dataset.v === 'today' ? KEY === today : (mes.length && b.dataset.v === 'last' && KEY === mes[0])));
  colors(); initFilters(); buildDQ(); render();
}
$('#curSeg').onclick = e => { const b = e.target.closest('button'); if (b && b.dataset.v !== CURN) hooks.onCur(b.dataset.v); };
$('#keySeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; hooks.onKey(b.dataset.v === 'today' ? null : (hooks.monthEnds || [])[0] || null); };
$('#fKey').onchange = e => { if (e.target.value) hooks.onKey(e.target.value); };
$('#fMonth').onchange = e => { if (e.target.value) hooks.onKey(e.target.value); };
$('#refreshBtn').onclick = () => hooks.onRefresh();
$('#xlsxBtn').onclick = () => hooks.onExport();
function destroy(){ document.removeEventListener('keydown', onEsc); window.removeEventListener('resize', onResize); clearTimeout(rt); }
return { load, destroy, recolor(){ colors(); render(); }, setBusy(b){ root.classList.toggle('agr-busy', b); $('#refreshBtn').disabled = b; $('#refreshBtn').textContent = b ? 'Reading…' : 'Refresh from SAP'; }, canExport(v){ $('#xlsxBtn').hidden = !v; } };
}
