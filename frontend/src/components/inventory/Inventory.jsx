import { flowName } from '../../lib/transitView.js';
import { useEffect, useMemo, useState } from 'react';
import { FilterSheet } from '../FilterSheet.jsx';
import { usePhone } from '../../hooks/usePhone.js';
import { useAppState, isLoading } from '../../state/store.js';
import { useInv, loadInventory, loadTransit, setInv, setInvDate, setInvFilter, pickInvCat, toggleInvOpen, resetInv } from '../../state/invStore.js';
import { openCategories, openCategory, openMaterial, openTransitRow, openGl } from '../../state/invDrill.js';
import { usePermissions } from '../../auth/auth.js';
import { MenuButton } from '../MenuButton.jsx';
import { HelpIcon } from '../HelpIcon.jsx';
import { APP_NAME } from '../../lib/modules.js';
import { useWidth } from '../../hooks/useWidth.js';
import { CATS, ORDER, big, change, filterMats, fDay, fStamp, fp, full, isNarrowed, matCsv, matId, qn, qtyBy, share, sortMats, sumQty, sumVal, val, ymName, ageTone, yearsBetween, prevMonthEnd, monthEnabled, pickMonthDate, pickYearDate, clampDate, glRows, glCsv, glLabel, selection, NO_GL } from '../../lib/inventoryView.js';
import '../../styles/production.css';
import '../../styles/inventory.css';
import { Cx } from '../Collapsible.jsx';

const Level = ({ n, children }) => <div className="level rise"><span className="n">{n}</span><span className="t">{children}</span><span className="ln" /></div>;
/** " · of which ROH $16.1K": what kind of material the transit stock is (information only — it is NOT added to the other categories). */
const ofWhich = (d, c) => {
  const t = {}; d.mats.filter(m => m.cat === 'GIT').forEach(m => { t[m.type] = (t[m.type] || 0) + val(m, c); });
  const e = Object.entries(t); return e.length ? ' · of which ' + e.map(([k, v]) => `${k} ${big(v, c)}`).join(', ') : '';
};
const cv = (c, cur) => (cur === 'usd' ? c.usd : c.rwf);
const act = fn => ({ onClick: fn, onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } } });

/** Header card: title, currency, the reporting day (Previous / Latest, Year, Month and a date picker) and the "Stock as at" pill.
    Year and Month jump to that month's last day; the date picker reads any day. SAP only gives stock "now", so a day is answered by the newest
    saved read on or before it — the note under the filters says which read it is whenever it is not the very day asked for. */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function InvHeader({ d }) {
  const s = useInv(), phone = usePhone();
  useEffect(() => { document.title = `Inventory · ${APP_NAME}`; }, []);
  const asof = d ? d.meta.asOf : '', first = d ? d.meta.first : '', last = d ? d.meta.latest : '';
  const day = d ? d.meta.requested : '', prevDay = d ? (d.meta.history ? prevMonthEnd(asof, first) : (d.meta.snapshots[d.meta.snapshots.indexOf(asof) - 1] || null)) : null, year = day.slice(0, 4), month = day ? +day.slice(5, 7) : 0;
  const years = d ? yearsBetween(first, last) : [];
  const note = !d ? '' : s.dateError ? s.dateError
    : d.meta.refreshing ? 'Reading live stock from SAP…'
      : d.meta.method === 'rebuilt' ? `Rebuilt for ${fDay(day)} from today's stock (read ${fDay(d.meta.basis)}), the material documents posted since and the ledger balances up to that day. USD at today's rate.${d.meta.quality && d.meta.quality.negativeQtyLines ? ` ${d.meta.quality.negativeQtyLines} line(s) show a negative balance: stock moved before it was booked in.` : ''}`
        : !d.meta.exact ? `No read was saved on ${fDay(day)} — showing the newest one before it, ${fDay(asof)}.`
          : `${d.meta.live ? 'Live from SAP' : 'Saved read'} · any day from ${fDay(first)} can be selected${d.meta.history ? '' : ' (earlier days appear as each day is read)'}`;
  const topR = (
        <div className="prod-top-r">
          <HelpIcon title="Currency" body={d ? d.meta.rate : 'USD is the S/4HANA display-currency value; RWF is the company-code currency value.'} label="ⓘ" ariaLabel="How the USD and RWF values are produced" />
          <div className="seg" role="group" aria-label="Currency">
            {[['usd', 'USD'], ['rwf', 'RWF']].map(([v, l]) => <button key={v} type="button" className={s.cur === v ? 'on' : ''} aria-pressed={s.cur === v} onClick={() => setInv({ cur: v })}>{l}</button>)}
          </div>
          <div className="seg" role="group" aria-label="Reporting date">
            <button type="button" disabled={!d || !prevDay} aria-pressed={false} title="The month-end before the reporting date" onClick={() => setInvDate(prevDay)}>Previous</button>
            <button type="button" className={d && !s.want ? 'on' : ''} aria-pressed={!!d && !s.want} disabled={!d} onClick={() => setInvDate(null)}>Latest</button>
          </div>
          <span className="pill" title={d ? `Read from SAP at ${fStamp(d.meta.takenAt)}` : ''}><span className="live" />Stock as at <b id="dataThroughVal">{d ? fStamp(d.meta.takenAt) : '—'}</b></span>
          {d && d.meta.monthEndsMissing.length ? (
            <button type="button" className="dotwrap warn" id="monthEndDot" aria-haspopup="dialog" aria-expanded="false" data-help-wide="1" aria-label="Month-end snapshot missing"
              data-help-title="Month-end snapshot missing" data-help-body={`No stock snapshot exists for the last day of ${d.meta.monthEndsMissing.map(ymName).join(', ')}. SAP only gives stock "now", so a missed month-end can not be rebuilt; the daily read (manage.py snapshot_inventory) must run at 23:50 Kigali time. Comparisons for that month use the nearest saved day.`}><i className="sdot" /></button>) : null}
          {d && d.meta.quality && (d.meta.quality.droppedRows || d.meta.quality.severalValued) ? (
            <button type="button" className="dotwrap warn" id="qualityDot" aria-haspopup="dialog" aria-expanded="false" data-help-wide="1" aria-label="Data quality note"
              data-help-title="Data quality" data-help-body={`The SAP stock view returned ${qn(d.meta.quality.droppedRows)} duplicate row(s): every stock line comes back twice, one copy at zero value. One copy per line is used and quantities are counted once; ${qn(d.meta.quality.zeroValueLines)} lines with a genuine zero value are kept. The view needs a fix in SAP; once done this notice disappears.`}><i className="sdot" /></button>) : null}
        </div>
  );
  const filt = (
      <div className="prod-filters" role="region" aria-label="Reporting date filters">
        <label className="prod-f"><span className="lbl">Year</span>
          <select className="sel" id="invYear" value={year} disabled={!d} onChange={e => setInvDate(pickYearDate(e.target.value, month, first, last))}>{years.map(y => <option key={y}>{y}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Month</span>
          <select className="sel" id="invMonth" value={month} disabled={!d} onChange={e => setInvDate(pickMonthDate(year, +e.target.value, first, last))}>
            {MON.map((m, k) => <option key={m} value={k + 1} disabled={!monthEnabled(year, k + 1, first, last)}>{m}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Day</span>
          <input className="sel" id="invDay" type="date" value={day} min={first} max={last} disabled={!d} aria-label="Read the inventory on this day"
            onChange={e => e.target.value && setInvDate(clampDate(e.target.value, first, last))} /></label>
        <div className={'inv-note' + (s.dateError ? ' neg' : '')} role="status">{note}</div>
      </div>
  );
  const sheetSummary = d ? `${fDay(d.meta.requested)} · ${s.cur === 'usd' ? 'USD' : 'RWF'}${s.want ? '' : ' · latest'}` : '';
  return (
    <header className="cbox prod-top inv-top" id="topBar">
      <div className="prod-top-row">
        <div className="prod-title">
          <div className="prod-title-h"><MenuButton /><h2 id="barTitle">Inventory</h2></div>
          <div className="sub">Value and quantity of stock held · {d ? d.meta.company : 'AIF Rwanda Ltd'} · live from S/4HANA{d ? ` · reporting date ${fDay(d.meta.asOf)}` : ''}</div>
        </div>
        {phone ? <FilterSheet summary={sheetSummary} count={0} title="Filters">{topR}{filt}</FilterSheet> : topR}
      </div>
      {phone ? null : filt}
    </header>
  );
}

function Hero({ d }) {
  const s = useInv(), c = s.cur, tot = cv(d.total, c), prev = d.meta.prev, ch = prev ? change(tot, cv(prev, c)) : null;
  const other = c === 'usd' ? 'RWF ' + qn(d.total.rwf) : 'USD ' + qn(d.total.usd);
  return (
    <section className="hero prod-hero inv-hero rise" aria-label="Total inventory value">
      <div className="prod-hero-in">
        <div className="eyebrow">Total inventory value, including goods in transit</div>
        <button type="button" className="prod-big num" onClick={openCategories} aria-label={`Total inventory value ${big(tot, c)} — open the categories behind it`}>{big(tot, c)}</button>
        <div className="prod-badges">
          {ch ? <span className={'prod-mom ' + (ch.tone === 'down' ? 'dn' : ch.tone)}>{ch.text} vs {fDay(prev.asOf)}</span> : null}
          <span className="asof">{full(tot, c)} = <b>{other}</b></span>
          <span className="asof"><b>{qn(d.total.materials)}</b> materials · {qn(d.total.lines)} stock lines</span>
        </div>
        <div className="inv-tiles">
          {ORDER.map(k => {
            const x = d.cats.find(q => q.k === k), v = cv(x, c), p = share(v, tot), cc = x.prevUsd != null ? change(v, c === 'usd' ? x.prevUsd : x.prevRwf) : null;
            return (
              <button key={k} type="button" className={'prod-tile inv-tile' + (k === 'GIT' ? ' git' : '') + (s.cat === k ? ' on' : '')} onClick={() => openCategory(k)} aria-label={`${CATS[k].n} ${big(v, c)} — open its materials`}>
                <div className="l"><span><i className="sw" style={{ background: CATS[k].c }} />{CATS[k].n}</span><span aria-hidden="true">›</span></div>
                <div className="v num">{big(v, c)}</div>
                <div className="s">{fp(p)} of total · {qn(x.n)} material{x.n === 1 ? '' : 's'}</div>
                {cc ? <div className={'s ' + (cc.tone === 'up' ? 'up' : cc.tone === 'down' ? 'down' : '')}>{cc.text}</div> : null}
                <div className="bar" aria-hidden="true"><i style={{ width: Math.max(p, 0.5) + '%' }} /></div>
              </button>);
          })}
        </div>
      </div>
    </section>
  );
}

/** Value by category: responsive column chart (left) and the category comparison table (right). Both open the category drill-down. */
function Distribution({ d }) {
  const s = useInv(), c = s.cur, tot = cv(d.total, c), [ref, W] = useWidth(560);
  const cs = d.cats.map(x => ({ ...x, v: cv(x, c) })).sort((a, b) => b.v - a.v);
  const small = W < 520, raw = Math.max(...cs.map(x => x.v), 1) * 1.12, p10 = 10 ** Math.floor(Math.log10(raw / 4));
  const step = [1, 2, 2.5, 5, 10].map(x => x * p10).find(x => x * 4 >= raw), mx = step * 4;
  const H = small ? 250 : 280, pl = small ? 50 : 58, pr = 10, pt = 26, pb = small ? 44 : 34, iw = W - pl - pr, ih = H - pt - pb, slot = iw / cs.length, bw = Math.min(slot * 0.58, 90);
  const y = v => pt + ih - v / mx * ih, axis = v => big(v, c).replace('RWF ', '');
  return (
    <section className="cbox prod-period rise">
      <div className="period-grid">
        <div className="prod-left">
          <div className="prod-ph"><div className="t">Inventory value by category</div>
            <div className="hint" style={{ marginLeft: 0 }}>Value held per category at {fDay(d.meta.asOf)}, with its share of the total. Select a column for its materials.</div>
            <div className="prod-lg">{cs.map(x => <span key={x.k}><i style={{ background: CATS[x.k].c }} />{CATS[x.k].n}</span>)}</div></div>
          <div className="prod-chart" ref={ref}>
            <svg className="prod-svg" width={W} height={H} role="img" aria-label="Column chart of inventory value by category">
              {[0, 1, 2, 3, 4].map(i => { const v = mx / 4 * i; return <g key={i}><line x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} stroke="var(--color-line-2)" /><text x={pl - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--color-tx-3)">{axis(v)}</text></g>; })}
              {cs.map((x, i) => {
                const bx = pl + slot * i + (slot - bw) / 2, h = Math.max(pt + ih - y(x.v), x.v > 0 ? 2 : 0), top = pt + ih - h, on = s.cat === 'all' || s.cat === x.k;
                return (
                  <g key={x.k} className="bk" tabIndex={0} role="button" opacity={on ? 1 : 0.35} aria-label={`${CATS[x.k].n}: ${big(x.v, c)}, ${fp(share(x.v, tot))} — open its materials`} {...act(() => openCategory(x.k))}>
                    <rect className="hov" x={pl + slot * i} y={pt} width={slot} height={ih} fill="transparent" />
                    <rect className="by" x={bx} y={top} width={bw} height={h} rx="3" fill={CATS[x.k].c} stroke={x.k === 'GIT' ? 'var(--color-tx-3)' : 'none'} strokeDasharray="3 2"><title>{`${CATS[x.k].n}: ${big(x.v, c)} (${fp(share(x.v, tot))})`}</title></rect>
                    <text x={bx + bw / 2} y={top - 15} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--color-tx)">{axis(x.v)}</text>
                    <text x={bx + bw / 2} y={top - 4} textAnchor="middle" fontSize="10" fill="var(--color-tx-3)">{fp(share(x.v, tot))}</text>
                    <text x={bx + bw / 2} y={H - (small ? 24 : 12)} textAnchor="middle" fontSize="10.5" fill="var(--color-tx-2)">{small ? CATS[x.k].n.split(' ')[0] : CATS[x.k].n}</text>
                  </g>);
              })}
            </svg>
          </div>
        </div>
        <div className="prod-cmp">
          <div className="prod-cmp-h">Category comparison</div>
          <Cx max={300} label="categories" className="prod-cmp-scroll" style={{ maxHeight: 'none' }}>
            <table className="tbl inv-cmp" aria-label="Category comparison">
              <thead><tr><th className="l">Category</th><th>Value</th><th>Share</th></tr></thead>
              <tbody>{cs.map(x => (
                <tr key={x.k} tabIndex={0} role="button" {...act(() => openCategory(x.k))}>
                  <td className="l"><span className="pn"><i className="sw" style={{ background: CATS[x.k].c }} /><span>{CATS[x.k].n}<span className="sub">{qtyBy(x.qty)}{x.k === 'GIT' ? ` · counted once, not in raw materials${ofWhich(d, c)}` : ''}</span></span></span></td>
                  <td>{big(x.v, c)}</td><td>{fp(share(x.v, tot))}</td></tr>))}</tbody>
              <tfoot><tr><td className="l">Total inventory</td><td>{big(tot, c)}</td><td>100%</td></tr></tfoot>
            </table>
          </Cx>
        </div>
      </div>
    </section>
  );
}

const COLS = [['cat', 'Category', 1], ['mat', 'Material code', 1], ['desc', 'Description', 1], ['grp', 'Material group', 1], ['gl', 'GL account', 1], ['qty', 'Stock quantity', 0], ['uom', 'Unit', 1], ['val', 'Value', 0], ['pct', '% of total value', 0]];

/** Section 3 — the material register: filters, search, sort, category groups that open and close, a row opens the material drill-down. */
const plantNames = d => { const o = {}; d.mats.forEach(m => m.lines.forEach(l => { if (l.plantName) o[l.plant] = l.plantName; })); return o; };

function Register({ d }) {
  const s = useInv(), c = s.cur, { canExport } = usePermissions(), tot = cv(d.total, c);
  const [sort, setSort] = useState({ k: 'val', dir: -1 });
  const f = { cat: s.cat, grp: s.grp, loc: s.loc, plant: s.plant, q: s.q }, narrowed = isNarrowed(f);
  const [qIn, setQIn] = useState(s.q);
  useEffect(() => { const t = setTimeout(() => s.q !== qIn.trim() && setInvFilter({ q: qIn.trim() }), 150); return () => clearTimeout(t); }, [qIn]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!s.q) setQIn(''); }, [s.q]);
  const F = useMemo(() => sortMats(filterMats(d.mats, f), sort.k, sort.dir, c), [d, s.cat, s.grp, s.loc, s.plant, s.q, sort, c]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = c === 'usd' ? 'USD' : 'RWF';
  const csv = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([matCsv(F, d.total.usd)], { type: 'text/csv' }));
    a.download = 'aif-inventory.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const th = ([k, l, left]) => (
    <th key={k} className={(sort.k === k ? 'on ' : '') + (left ? 'l' : '')} aria-sort={sort.k === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-btn" onClick={() => setSort(x => (x.k === k ? { k, dir: -x.dir } : { k, dir: ['val', 'pct', 'qty'].includes(k) ? -1 : 1 }))}>
        {l}{k === 'val' ? ` (${cur})` : ''}{sort.k === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>);
  const sel = (label, key, opts, all) => (
    <label className="prod-f"><span className="lbl">{label}</span>
      <select className="sel" value={s[key]} onChange={e => (key === 'cat' ? pickInvCat(e.target.value) : setInvFilter({ [key]: e.target.value }))}>
        <option value="all">{all}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>);
  const body = [];
  ORDER.forEach(k => {
    const ms = F.filter(m => m.cat === k); if (!ms.length) return;
    const open = s.open.includes(k) || narrowed, v = sumVal(ms, c), lim = s.lim[k] || 50;
    body.push(
      <tr key={'g' + k} className="grp inv-grp" tabIndex={0} role="button" aria-expanded={open} {...act(() => toggleInvOpen(k))}>
        <td className="l" colSpan={4}><span className="car">{open ? '▾' : '▸'}</span> <i className="sw" style={{ background: CATS[k].c }} /> {CATS[k].n} <span className="mut" style={{ fontWeight: 400 }}>· {qn(ms.length)} material{ms.length === 1 ? '' : 's'}</span></td>
        <td className="l inv-glc" title="Stock G/L account(s) of this category">{[...new Set(ms.map(m => m.gl || '—'))].sort().join(' · ')}</td>
        <td colSpan={2} className="inv-gq">{qtyBy(sumQty(ms))}</td><td>{full(v, c)}</td><td>{fp(share(v, tot))}</td></tr>);
    if (!open) return;
    ms.slice(0, lim).forEach(m => body.push(
      <tr key={matId(m)} tabIndex={0} role="button" className="inv-mat" {...act(() => openMaterial(m))}>
        <td className="l"><span className="statepill none">{m.type}</span></td><td className="l"><b>{m.mat}</b></td><td className="l">{m.desc}</td><td className="l">{m.grp}</td><td className="l inv-glc">{m.gl || '—'}</td>
        <td>{qn(m.qty)}</td><td className="l">{m.uom}</td><td>{full(val(m, c), c)}</td><td>{fp(share(val(m, c), tot))}</td></tr>));
    if (ms.length > lim) body.push(<tr key={'m' + k} className="more-row"><td colSpan={9} className="more"><button type="button" className="btn" onClick={() => setInv({ lim: { ...s.lim, [k]: lim + 100 } })}>Show {Math.min(100, ms.length - lim)} more of {ms.length - lim} remaining</button></td></tr>);
  });
  const fv = sumVal(F, c);
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Quantity and value by category and material</div><div className="d">Category → material → stock line (plant, storage location, batch, stock type). Quantities are totalled only within the same unit of measure. Select a material for its stock lines.</div></div>
      <div className="prod-filters inv-filters" role="region" aria-label="Filters">
        {sel('Category', 'cat', ORDER.map(k => [k, CATS[k].n]), 'All categories')}
        {sel('Material group', 'grp', d.options.groups.map(g => [g, g]), 'All material groups')}
        {sel('Storage location', 'loc', d.options.locs.map(g => [g, g]), 'All storage locations')}
        {sel('Plant', 'plant', d.options.plants.map(p => [p, 'Plant ' + p + (plantNames(d)[p] ? ' · ' + plantNames(d)[p] : '')]), 'All plants')}
        <label className="prod-f inv-searchf"><span className="lbl">Search</span>
          <span className="prod-search"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="7" cy="7" r="5" /><path d="m11 11 3.5 3.5" /></svg>
            <input type="search" placeholder="Search material code, description or batch" aria-label="Search materials" autoComplete="off" value={qIn} onChange={e => setQIn(e.target.value)} /></span></label>
        <button type="button" className="btn" onClick={() => { resetInv(); setQIn(''); }}>Reset filters</button>
      </div>
      <div className="per-tools">
        <span className="per-count" aria-live="polite">{qn(F.length)} of {qn(d.mats.length)} material lines</span>
        {canExport ? <button type="button" className="btn per-clear" onClick={csv}>Export CSV</button> : null}
      </div>
      <div className="scroll prod-scroll" style={{ maxHeight: 620 }}>
        <table className="tbl prod-reg inv-reg" aria-label="Inventory by material">
          <thead><tr>{COLS.map(th)}</tr></thead>
          <tbody>{body}{!F.length ? <tr><td colSpan={9} className="empty-state">No materials match these filters</td></tr> : null}</tbody>
          {F.length ? <tfoot><tr><td className="l" colSpan={5}>{F.length === d.mats.length ? 'Total inventory' : 'Total of selection'}</td><td colSpan={2} className="inv-gq">{qtyBy(sumQty(F))}</td><td>{full(fv, c)}</td><td>{fp(share(fv, tot))}</td></tr></tfoot> : null}
        </table>
      </div>
    </div>
  );
}

const FILTER_LABELS = [['cat', 'Category'], ['grp', 'Group'], ['loc', 'Location'], ['plant', 'Plant']];

/** Section 5 — stock value by G/L account. It follows the SAME filters as the breakdown above (category, group, location, plant, search), so
    its total always equals the breakdown's "Total of selection". Ledger balance and difference appear only for the whole stock. */
function GlAccounts({ d }) {
  const s = useInv(), c = s.cur, { canExport } = usePermissions();
  const sel = useMemo(() => selection(d.mats, s), [d, s.cat, s.grp, s.loc, s.plant, s.q]);   // eslint-disable-line react-hooks/exhaustive-deps
  const whole = sel.length === d.mats.length;
  const rows = useMemo(() => glRows(sel, c, whole ? d.gl.balances : null), [sel, c, whole, d]);
  const total = sumVal(sel, c), cur = c === 'usd' ? 'USD' : 'RWF';
  const chips = FILTER_LABELS.filter(([k]) => s[k] !== 'all').map(([k, l]) => `${l}: ${k === 'cat' ? CATS[s[k]].n : s[k]}`).concat(s.q ? [`Search: “${s.q}”`] : []);
  const csv = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([glCsv(rows)], { type: 'text/csv' }));
    a.download = 'aif-inventory-gl-accounts.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Stock value by GL account</div>
        <div className="d">The stock G/L account of each material (by valuation class) and the value held on it. The filters of the breakdown above apply here too. Select an account for its materials.</div></div>
      <div className="per-tools">
        <span className="per-count" aria-live="polite">{chips.length ? <>Filtered · {chips.join(' · ')} · </> : null}{qn(sel.length)} of {qn(d.mats.length)} material lines</span>
        {chips.length ? <button type="button" className="btn per-clear" onClick={() => resetInv()}>Reset filters</button> : null}
        {canExport && rows.length ? <button type="button" className={chips.length ? 'btn' : 'btn per-clear'} onClick={csv}>Export CSV</button> : null}
      </div>
      {!d.gl.mapped ? <div className="qnote inv-xcheck" role="status">This snapshot was saved before GL accounts were derived. The next live read (or <code>manage.py snapshot_inventory</code>) adds them.</div> : null}
      <Cx max={320} label="accounts" className="scroll prod-scroll"><table className="tbl inv-reg inv-gl" aria-label="Stock value by GL account">
        <thead><tr><th className="l">GL account</th><th className="l">Valuation class</th><th className="l">Categories</th><th>Materials</th><th>Value ({cur})</th><th>Share</th>
          <th title="Ledger 0L, company 2000, all postings up to the read">G/L balance (RWF)</th><th title="RWF stock value minus G/L balance">Difference (RWF)</th></tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.acct || 'none'} tabIndex={0} role="button" className="inv-mat" {...act(() => openGl(r.acct))}>
            <td className="l"><b>{r.acct ? glLabel(r.acct, d.gl.names) : NO_GL}</b>{r.acct ? null : <span className="sub">non-valuated stock</span>}</td>
            <td className="l">{r.classes.length ? r.classes.join(', ') : '—'}</td>
            <td className="l"><span className="inv-catchips">{r.cats.map(x => <span key={x.k} title={`${CATS[x.k].n}: ${big(x.v, c)}`}><i className="sw" style={{ background: CATS[x.k].c }} />{CATS[x.k].n}</span>)}</span></td>
            <td>{qn(r.n)}</td><td>{full(r.val, c)}</td>
            <td><span className="inv-share"><i style={{ width: Math.max(share(r.val, total), r.val ? 1 : 0) + '%' }} />{fp(share(r.val, total))}</span></td>
            <td>{r.balance == null ? <span className="mut">—</span> : qn(r.balance)}</td>
            <td className={r.diff != null && Math.abs(r.diff) >= 1000 ? 'neg' : ''}>{r.diff == null ? <span className="mut">—</span> : (r.diff > 0 ? '+' : '') + qn(r.diff)}</td></tr>))}
          {!rows.length ? <tr><td colSpan={8} className="empty-state">No materials match these filters</td></tr> : null}</tbody>
        {rows.length ? <tfoot><tr><td className="l" colSpan={3}>{whole ? 'Total inventory' : 'Total of selection'}</td><td>{qn(sel.length)}</td><td>{full(total, c)}</td><td>100%</td><td colSpan={2} /></tr></tfoot> : null}
      </table></Cx>
      {whole ? null : <p className="qnote inv-glnote">The G/L balance and difference are shown for the whole stock only; clear the filters to compare with the ledger.</p>}
    </div>
  );
}

/** Section 4 — goods in transit (stock types 06 and 10, special stock T): ageing, days in transit per material + plant, and the document cross-check. */
function Transit() {
  const s = useInv(), c = s.cur, t = s.transit;
  if (!t) return <div className="cbox empty-state" role="status">{s.transitError ? `The goods-in-transit documents could not be read. ${s.transitError}` : 'Reading the goods-in-transit documents from SAP…'}</div>;
  const held = t.rows.filter(r => r.qty), loose = t.rows.filter(r => !r.qty);
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Goods in transit</div><div className="d">Purchases in transit (stock type 10), sales in transit (special stock T) and transfers between plants (type 06), counted once and not part of raw materials or packaging. Days in transit run from the newest posting into transit (107, 687 or 351). Select a line for its documents.</div></div>
      <div className="inv-ageing">{t.ageing.length ? t.ageing.map(a => <div key={a.bucket} className="pk"><div className="l">{a.bucket}</div><div className="v num">{big(c === 'usd' ? a.usd : a.rwf, c)}</div><div className="f">{a.n} line{a.n === 1 ? '' : 's'}</div></div>) : <div className="empty-state">No stock in transit at this date</div>}</div>
      {held.length ? (
        <Cx max={320} className="scroll prod-scroll"><table className="tbl inv-reg" aria-label="Goods in transit">
          <thead><tr><th className="l">Material</th><th className="l">Direction</th><th className="l">Plant</th><th>In transit</th><th>Value</th><th>Days</th><th className="l">Ageing</th><th>Documents net</th><th>107 − 108 − 109 + 110</th></tr></thead>
          <tbody>{held.map(r => (
            <tr key={r.mat + r.plant + r.flow} tabIndex={0} role="button" className="inv-mat" {...act(() => openTransitRow(t, r))}>
              <td className="l"><b>{r.mat}</b><span className="sub">{r.desc} · {r.type}</span></td><td className="l">{flowName(r.flow)}</td><td className="l">{r.plant}</td><td>{qn(r.qty)} {r.uom}</td><td>{full(c === 'usd' ? r.usd : r.rwf, c)}</td>
              <td>{r.ageDays == null ? '—' : r.ageDays}</td><td className="l"><span className={'statepill ' + ageTone(r.ageDays)}>{r.bucket}</span></td>
              <td className={Math.abs(r.diffLedger) > 0.0005 ? 'neg' : ''}>{qn(r.ledger)}</td><td className={Math.abs(r.diff107) > 0.0005 ? 'neg' : ''}>{r.mvt107 == null ? '—' : qn(r.mvt107)}</td></tr>))}</tbody>
        </table></Cx>) : null}
      {t.mismatches.length ? (
        <div className="qnote inv-xcheck" role="status"><b>Cross-check: {t.mismatches.length} material + plant combination{t.mismatches.length === 1 ? '' : 's'} where the documents do not agree with the stock.</b> Nothing is netted away — every difference is listed.
          <Cx max={300} className="scroll"><table className="tbl"><thead><tr><th className="l">Material</th><th className="l">Plant</th><th>Stock in transit</th><th>Documents net</th><th>107/108/109/110</th></tr></thead>
            <tbody>{t.mismatches.map(m => <tr key={m.mat + m.plant + m.flow}><td className="l">{m.mat}</td><td className="l">{m.plant}</td><td>{qn(m.stock)}</td><td>{qn(m.ledger)}</td><td>{m.mvt107 == null ? '—' : qn(m.mvt107)}</td></tr>)}</tbody></table></Cx></div>
      ) : <div className="qnote">Cross-check: the documents agree with the stock in transit for every material and plant.</div>}
      {loose.length ? <div className="qnote">{loose.length} combination{loose.length === 1 ? ' has' : 's have'} transit documents but no stock in transit in the stock view.</div> : null}
    </div>
  );
}

/** The Inventory page. Everything shown is computed by /api/inventory/data for one reporting date. */
export function Inventory() {
  const st = useAppState(), s = useInv(), d = s.data, on = st.page === 'inventory', busy = isLoading(st);
  useEffect(() => { if (on && !busy && !d && !s.loading) loadInventory(); }, [on, busy]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (on && d) loadTransit(d.meta.asOf); }, [on, d && d.meta.asOf]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the server reads SAP in the background (about a minute): pick the new figures up when it is done
  const refreshing = !!(d && d.meta.refreshing);
  useEffect(() => { if (!on || !refreshing) return undefined; const t = setTimeout(() => loadInventory(), 10000); return () => clearTimeout(t); }, [on, refreshing, d]);
  return (
    <section className={'page' + (on ? ' on' : '')} id="page-inventory" aria-label="Inventory">
      <InvHeader d={d} />
      {!d && s.error ? <div className="cbox error-state" role="alert">Inventory data unavailable. {s.error}</div> : null}
      {!d && !s.error ? <div className="cbox empty-state" role="status">{s.loading || busy ? 'Loading inventory data…' : 'Inventory data has not been loaded yet.'}</div> : null}
      {d && d.meta.readError ? <div className="cbox error-state" role="alert">The live SAP read failed, so the last saved read ({fDay(d.meta.latest)}) is shown. {d.meta.readError}</div> : null}
      {d ? (
        <>
          <Level n="1">Inventory overview</Level>
          <Hero d={d} />
          <Level n="2">Inventory value distribution</Level>
          <Distribution d={d} />
          <Level n="3">Detailed inventory breakdown</Level>
          <Register d={d} />
          <Level n="4">Goods in transit</Level>
          <Transit />
          <Level n="5">Stock value by GL account</Level>
          <GlAccounts d={d} />        </>
      ) : null}
    </section>
  );
}
