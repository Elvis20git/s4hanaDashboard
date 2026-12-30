import { Fragment, useEffect, useMemo, useState } from 'react';
import { FilterSheet } from '../FilterSheet.jsx';
import { usePhone } from '../../hooks/usePhone.js';
import { useAppState, isLoading } from '../../state/store.js';
import { useGit, loadTransitPage, setGit, setGitFilter, setGitPreset, setGitDates, setGitFlow, resetGit } from '../../state/gitStore.js';
import { openLot, openInbound, openOpenShipments, openBucketLots, openRoute, openOrder, openOrders } from '../../state/gitDrill.js';
import { usePermissions } from '../../auth/auth.js';
import { MenuButton } from '../MenuButton.jsx';
import { HelpIcon } from '../HelpIcon.jsx';
import { APP_NAME } from '../../lib/modules.js';
import { useWidth } from '../../hooks/useWidth.js';
import { big, full, qn, fp, share, fDay, fStamp, ymName } from '../../lib/inventoryView.js';
import { FLOWS, flowRows, flowName, statusLabel, fromOf, toOf, STATUSES, NO_DOC, BUCKETS, filterLots, filterInbound, filterOrders, orderSummary, orderAgeing, supplierRows, sortOrders, ordersCsv, pageWindow, clampPage, summary, ageingRows, inboundAgeing, monthlyFlow, routeRows, sortLots, lotsCsv, inboundCsv, isOpen, val, sumVal } from '../../lib/transitView.js';
import '../../styles/production.css';
import '../../styles/inventory.css';
import '../../styles/transit.css';
import { Cx } from '../Collapsible.jsx';

const Level = ({ n, children }) => <div className="level rise"><span className="n">{n}</span><span className="t">{children}</span><span className="ln" /></div>;
const act = fn => ({ onClick: fn, onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } } });
const tone = l => (l.status === 'Cancelled' || !isOpen(l) ? 'none' : l.age == null ? 'bad' : l.age > 30 ? 'bad' : l.age > 7 ? 'provisional' : 'final');
const inTone = h => (h.status === 'Received' ? 'none' : h.status === 'Overdue' ? 'bad' : 'final');
const download = (name, text) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
const PRESETS = [['all', 'All time'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['ytd', 'This year'], ['12m', 'Last 12 months']];

/** The selection every section follows: shipments and inbound deliveries under the filters of the header card. */
function useSelection(d) {
  const s = useGit();
  const lots = useMemo(() => filterLots(d.lots, s), [d, s.from, s.to, s.flow, s.status, s.bucket, s.plant, s.q]);                   // eslint-disable-line react-hooks/exhaustive-deps
  const inb = useMemo(() => filterInbound(d.inbound, s), [d, s.from, s.to, s.flow, s.status, s.bucket, s.plant, s.q]);               // eslint-disable-line react-hooks/exhaustive-deps
  const ords = useMemo(() => filterOrders(d.orders, s), [d, s.from, s.to, s.flow, s.status, s.bucket, s.plant, s.q]);                // eslint-disable-line react-hooks/exhaustive-deps
  return { s, lots, inb, ords };
}

/** Header card: title, currency, "Stock as at", and the filters — date range (presets or From / To), status, ageing, plant, search. */
function Header({ d }) {
  const s = useGit(), phone = usePhone(), [qIn, setQIn] = useState(s.q);
  useEffect(() => { document.title = `Goods in transit · ${APP_NAME}`; }, []);
  useEffect(() => { const t = setTimeout(() => s.q !== qIn.trim() && setGitFilter({ q: qIn.trim() }), 150); return () => clearTimeout(t); }, [qIn]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!s.q) setQIn(''); }, [s.q]);   // eslint-disable-line react-hooks/set-state-in-effect
  const plants = d ? d.meta.plants : [], pn = d ? d.meta.plantNames : {}, first = d ? d.meta.first : '', today = d ? d.today : '';
  const narrowed = s.preset !== 'all' || s.flow !== 'all' || s.status !== 'open' || s.bucket !== 'all' || s.plant !== 'all' || s.q;
  const topR = (
        <div className="prod-top-r">
          <HelpIcon title="Currency" body={d ? d.meta.rate : 'USD is the S/4HANA display-currency value; RWF is the company-code currency value.'} label="ⓘ" ariaLabel="How the USD and RWF values are produced" />
          <div className="seg" role="group" aria-label="Currency">
            {[['usd', 'USD'], ['rwf', 'RWF']].map(([v, l]) => <button key={v} type="button" className={s.cur === v ? 'on' : ''} aria-pressed={s.cur === v} onClick={() => setGit({ cur: v })}>{l}</button>)}
          </div>
          <span className="pill" title={d ? `Stock read from SAP at ${fStamp(d.meta.takenAt)}` : ''}><span className="live" />Stock as at <b id="dataThroughVal">{d ? fStamp(d.meta.takenAt) : '—'}</b></span>
          <HelpIcon title="How goods in transit are counted" label="ⓘ" ariaLabel="How goods in transit are counted"
            body="Purchases: goods received into transit (movement 107, stock type 10) and not yet released on arrival (109). Sales: goods issued to a customer into stock in transit (movement 687, special stock T) and not yet delivered. Between plants: stock transfers (351, stock type 06) not yet booked in. Days in transit run from the posting date to today. Inbound deliveries and purchase orders are goods on the way that are not yet stock." />
        </div>
  );
  const filt = (
      <div className="prod-filters git-filters" role="region" aria-label="Filters">
        <div className="prod-f"><span className="lbl">Direction</span>
          <div className="seg git-presets" role="group" aria-label="Direction">
            {[['all', 'All'], ...FLOWS].map(([k, l]) => <button key={k} type="button" className={s.flow === k ? 'on' : ''} aria-pressed={s.flow === k} disabled={!d} onClick={() => setGitFilter({ flow: k })}>{l}</button>)}</div></div>
        <div className="prod-f"><span className="lbl">Date range</span>
          <div className="seg git-presets" role="group" aria-label="Date range presets">
            {PRESETS.map(([k, l]) => <button key={k} type="button" className={s.preset === k ? 'on' : ''} aria-pressed={s.preset === k} disabled={!d} onClick={() => setGitPreset(k)}>{l}</button>)}</div></div>
        <label className="prod-f"><span className="lbl">From</span>
          <input className="sel" type="date" aria-label="From date" value={s.from} min={first} max={today} disabled={!d} onChange={e => setGitDates({ from: e.target.value })} /></label>
        <label className="prod-f"><span className="lbl">To</span>
          <input className="sel" type="date" aria-label="To date" value={s.to} min={first} max={today} disabled={!d} onChange={e => setGitDates({ to: e.target.value })} /></label>
        <label className="prod-f"><span className="lbl">Status</span>
          <select className="sel" aria-label="Status" value={s.status} disabled={!d} onChange={e => setGitFilter({ status: e.target.value })}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Ageing</span>
          <select className="sel" aria-label="Ageing" value={s.bucket} disabled={!d} onChange={e => setGitFilter({ bucket: e.target.value })}>
            <option value="all">All ageing</option>{[...BUCKETS, NO_DOC, 'Not yet due'].map(b => <option key={b} value={b}>{b}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Plant</span>
          <select className="sel" aria-label="Plant" value={s.plant} disabled={!d} onChange={e => setGitFilter({ plant: e.target.value })}>
            <option value="all">All plants</option>{plants.map(p => <option key={p} value={p}>Plant {p}{pn[p] ? ' · ' + pn[p] : ''}</option>)}</select></label>
        <label className="prod-f inv-searchf"><span className="lbl">Search</span>
          <span className="prod-search"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="7" cy="7" r="5" /><path d="m11 11 3.5 3.5" /></svg>
            <input type="search" placeholder="Material, document, PO, batch or supplier" aria-label="Search" autoComplete="off" value={qIn} onChange={e => setQIn(e.target.value)} /></span></label>
        <button type="button" className="btn" disabled={!narrowed && !s.from && !s.to} onClick={() => { resetGit(); setQIn(''); }}>Reset filters</button>
      </div>
  );
  const sheetSummary = (s.flow !== 'all' ? flowName(s.flow) + ' · ' : '') + (d ? (STATUSES.find(x => x[0] === s.status) || [])[1] : '') + (s.from || s.to ? ` · ${s.from || '…'} to ${s.to || '…'}` : '');
  return (
    <header className="cbox prod-top inv-top" id="topBar">
      <div className="prod-top-row">
        <div className="prod-title">
          <div className="prod-title-h"><MenuButton /><h2 id="barTitle">Goods in transit</h2></div>
          <div className="sub">Purchases coming in, sales going out and transfers between plants · {d ? d.meta.company : 'AIF Rwanda Ltd'} · live from S/4HANA{d ? ` · days counted to ${fDay(d.today)}` : ''}</div>
        </div>
        {phone ? <FilterSheet summary={sheetSummary} count={[s.flow !== 'all', s.preset !== 'all' || s.from || s.to, s.status !== 'open', s.bucket !== 'all', s.plant !== 'all', s.q].filter(Boolean).length} onReset={() => { resetGit(); setQIn(''); }} title="Filters">{topR}{filt}</FilterSheet> : topR}
      </div>
      {phone ? null : filt}
    </header>
  );
}

function Hero({ d }) {
  const { s, lots, inb, ords } = useSelection(d), c = s.cur, k = summary(lots, inb, c), narrowed = !!(s.from || s.to || s.flow !== 'all' || s.plant !== 'all' || s.q || s.bucket !== 'all' || !['open', 'all'].includes(s.status));
  const other = c === 'usd' ? 'RWF ' + qn(sumVal(lots.filter(isOpen), 'rwf')) : 'USD ' + qn(sumVal(lots.filter(isOpen), 'usd'));
  const split = flowRows(filterLots(d.lots, { ...s, flow: 'all' }), c);
  const pOrds = ords.filter(o => o.flow === 'in'), po = orderSummary(pOrds, c);        // supplier orders only: stock transfers are not purchases
  const inTransit = flow => {
    const r = split.find(x => x.flow === flow);
    const sub = flow === 'out' && !d.quality.salesPostings ? 'no movement 687 posted in SAP yet' : `${qn(r.n)} open consignment${r.n === 1 ? '' : 's'}`;
    return [flow === 'out' ? 'In transit to customers' : flow === 'in' ? 'In transit' : 'In transit between plants', big(r.v, c), sub, () => setGitFlow(flow), flow];
  };
  const purchaseCards = [
    inTransit('in'),
    ['Deliveries on the way', qn(k.waiting), k.late ? `${k.late} overdue · longest ${k.lateMax} days` : `${qn(k.waitingWeight)} kg gross · supplier deliveries`, () => document.getElementById('git-inbound').scrollIntoView({ behavior: 'smooth', block: 'start' })],
    ['On order (purchase orders)', big(po.value, c), `${qn(po.n)} open line${po.n === 1 ? '' : 's'} · not stock`, () => openOrders('Open supplier purchase orders', pOrds, { expected: po.value })],
    ['Overdue orders', qn(po.late), po.late ? `${big(po.lateValue, c)} · oldest ${po.oldest} days late` : 'none overdue', () => openOrders('Overdue purchase orders', pOrds.filter(o => o.status === 'Overdue'), { grain: 'Open order lines past their delivery date' })],
  ];
  const tiles = [
    ['Open shipments', qn(k.open), k.undocumented ? `${k.undocumented} with no dispatch document` : s.flow === 'all' ? 'purchases, sales and transfers' : `${flowName(s.flow).toLowerCase()} only`, () => openOpenShipments()],
    ['Average days in transit', k.avg == null ? '—' : k.avg.toFixed(1), k.oldest == null ? 'no dated shipment' : `oldest ${k.oldest} days`, () => openBucketLots('Oldest first', sortLots(lots.filter(isOpen), 'age', -1, c))],
    ['Over 30 days', big(k.over30, c), `${fp(k.over30Share)} of the value in transit`, () => openBucketLots('Over 30 days', lots.filter(l => isOpen(l) && l.age != null && l.age > 30))],
  ];
  const group = (title, cards, cls) => (
    <div className={'git-group ' + cls} role="group" aria-label={title}>
      <div className="git-group-h">{title}</div>
      <div className="inv-tiles">
        {cards.map(([l, v, sub, fn, flow]) => (
          <button key={l} type="button" className={'prod-tile inv-tile' + (flow && s.flow === flow ? ' on' : '')} aria-pressed={flow ? s.flow === flow : undefined} onClick={fn} aria-label={`${title}: ${l} ${v} — ${sub}`}>
            <div className="l"><span>{l}</span><span aria-hidden="true">›</span></div><div className="v num">{v}</div><div className="s">{sub}</div></button>))}
      </div>
    </div>
  );
  return (
    <section className="hero prod-hero inv-hero rise" aria-label="Goods in transit overview">
      <div className="prod-hero-in">
        <div className="eyebrow">Stock in transit{narrowed ? ' — filtered selection' : ''}</div>
        <button type="button" className="prod-big num" onClick={openOpenShipments} aria-label={`Value in transit ${big(k.value, c)} — open the shipments behind it`}>{big(k.value, c)}</button>
        <div className="prod-badges">
          <span className="asof">{full(k.value, c)} = <b>{other}</b></span>
          <span className="asof"><b>{qn(k.open)}</b> open shipment{k.open === 1 ? '' : 's'} · <b>{qn(lots.length)}</b> in the selection</span>
          {narrowed ? <span className="asof">of {big(d.totals[c === 'usd' ? 'usd' : 'rwf'], c)} in transit in total</span> : null}
        </div>
        {group('Purchases · incoming', purchaseCards, 'git-purchases')}
        <div className="git-pair">
          {group('Sales · outgoing', [inTransit('out')], 'git-sales')}
          {group('Between plants · internal', [inTransit('transfer')], 'git-internal')}
        </div>
        {group('All stock in transit', tiles, 'git-all')}
      </div>
    </section>
  );
}

/** Open shipments by ageing bucket (column chart + table) and inbound deliveries by days overdue. A bucket opens its shipments. */
function Ageing({ d }) {
  const s = useGit(), c = s.cur, [ref, W] = useWidth(520);
  const base = useMemo(() => filterLots(d.lots, s, { ignoreBucket: true }), [d, s.from, s.to, s.flow, s.status, s.plant, s.q]);        // eslint-disable-line react-hooks/exhaustive-deps
  const rows = ageingRows(base, c), tot = rows.reduce((x, r) => x + r.v, 0), inb = inboundAgeing(filterInbound(d.inbound, { ...s, bucket: 'all', status: s.status === 'open' || s.status === 'all' ? 'open' : s.status }));
  const ordAge = orderAgeing(filterOrders(d.orders, { ...s, bucket: 'all' }), c);
  const small = W < 480, mx = Math.max(...rows.map(r => r.v), 1) * 1.15, H = 230, pl = small ? 46 : 56, pt = 26, pb = 40, ih = H - pt - pb, slot = (W - pl - 10) / rows.length, bw = Math.min(slot * 0.6, 80);
  const y = v => pt + ih - v / mx * ih, tone2 = b => (b === BUCKETS[0] ? 'var(--color-green)' : b === BUCKETS[1] ? 'var(--color-gold)' : b === NO_DOC ? 'var(--color-tx-3)' : 'var(--color-clay)');
  return (
    <section className="cbox prod-period rise">
      <div className="period-grid">
        <div className="prod-left">
          <div className="prod-ph"><div className="t">Open shipments by ageing</div>
            <div className="hint" style={{ marginLeft: 0 }}>Value still in transit by days since dispatch. Select a column or a row for its shipments.</div></div>
          <div className="prod-chart" ref={ref}>
            <svg className="prod-svg" width={W} height={H} role="img" aria-label="Column chart of the value in transit by ageing">
              {[0, 1, 2, 3, 4].map(i => { const v = mx / 4 * i; return <g key={i}><line x1={pl} x2={W - 8} y1={y(v)} y2={y(v)} stroke="var(--color-line-2)" /><text x={pl - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--color-tx-3)">{big(v, c).replace('RWF ', '')}</text></g>; })}
              {rows.map((r, i) => {
                const bx = pl + slot * i + (slot - bw) / 2, h = Math.max(pt + ih - y(r.v), r.v > 0 ? 2 : 0), on = s.bucket === 'all' || s.bucket === r.bucket;
                return (
                  <g key={r.bucket} className="bk" tabIndex={0} role="button" opacity={on ? 1 : 0.35} aria-label={`${r.bucket}: ${big(r.v, c)}, ${r.n} shipments — open them`} {...act(() => openBucketLots(r.bucket, r.lots))}>
                    <rect className="hov" x={pl + slot * i} y={pt} width={slot} height={ih} fill="transparent" />
                    <rect className="by" x={bx} y={pt + ih - h} width={bw} height={h} rx="3" fill={tone2(r.bucket)}><title>{`${r.bucket}: ${big(r.v, c)} · ${r.n} shipment${r.n === 1 ? '' : 's'}`}</title></rect>
                    <text x={bx + bw / 2} y={pt + ih - h - 5} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--color-tx)">{r.n ? big(r.v, c).replace('RWF ', '') : ''}</text>
                    <text x={bx + bw / 2} y={H - 18} textAnchor="middle" fontSize="10.5" fill="var(--color-tx-2)">{small ? r.bucket.replace(' days', 'd').replace('Over ', '>') : r.bucket}</text>
                    <text x={bx + bw / 2} y={H - 5} textAnchor="middle" fontSize="10" fill="var(--color-tx-3)">{r.n} shipment{r.n === 1 ? '' : 's'}</text>
                  </g>);
              })}
            </svg>
          </div>
        </div>
        <div className="prod-cmp">
          <div className="prod-cmp-h">Ageing of open shipments</div>
          <Cx max={300} className="prod-cmp-scroll" style={{ maxHeight: 'none' }}>
            <table className="tbl inv-cmp" aria-label="Ageing of open shipments">
              <thead><tr><th className="l">Days in transit</th><th>Shipments</th><th>Value</th><th>Share</th></tr></thead>
              <tbody>{rows.map(r => (
                <tr key={r.bucket} tabIndex={0} role="button" className={s.bucket === r.bucket ? 'sel' : ''} {...act(() => (r.n ? openBucketLots(r.bucket, r.lots) : setGitFilter({ bucket: r.bucket })))}>
                  <td className="l"><span className="pn"><i className="sw" style={{ background: tone2(r.bucket) }} />{r.bucket}</span></td><td>{r.n}</td><td>{big(r.v, c)}</td><td>{fp(share(r.v, tot))}</td></tr>))}</tbody>
              <tfoot><tr><td className="l">Total in transit</td><td>{rows.reduce((x, r) => x + r.n, 0)}</td><td>{big(tot, c)}</td><td>100%</td></tr></tfoot>
            </table>
          </Cx>
          <div className="prod-cmp-h git-sub">Purchase orders on order · days overdue</div>
          <table className="tbl inv-cmp" aria-label="Open purchase orders by days overdue">
            <thead><tr><th className="l">Expected</th><th>Lines</th><th>Value</th></tr></thead>
            <tbody>{ordAge.map(r => <tr key={r.bucket} tabIndex={0} role="button" {...act(() => (r.n ? openOrders(r.bucket === 'Not yet due' ? 'Orders not yet due' : `Orders ${r.bucket} overdue`, r.ls) : setGitFilter({ bucket: r.bucket, status: 'open' })))}><td className="l">{r.bucket === 'Not yet due' ? 'Not yet due' : r.bucket + ' overdue'}</td><td>{r.n}</td><td>{big(r.v, c)}</td></tr>)}</tbody>
          </table>
          <div className="prod-cmp-h git-sub">Supplier deliveries not yet received · days overdue</div>
          <table className="tbl inv-cmp" aria-label="Inbound deliveries by days overdue">
            <thead><tr><th className="l">Expected</th><th>Deliveries</th><th>Weight (kg)</th></tr></thead>
            <tbody>{inb.map(r => <tr key={r.bucket} tabIndex={0} role="button" {...act(() => setGitFilter({ bucket: r.bucket, status: 'open' }))}><td className="l">{r.bucket === 'Not yet due' ? 'Not yet due' : r.bucket + ' overdue'}</td><td>{r.n}</td><td>{qn(r.kg)}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/** Dispatches per month by outcome. A column sets the date range to that month. */
function Flow({ d }) {
  const s = useGit(), [ref, W] = useWidth(720);
  const base = useMemo(() => filterLots(d.lots, { ...s, from: '', to: '' }, { ignoreBucket: true, ignoreStatus: true }), [d, s.flow, s.plant, s.q]);   // eslint-disable-line react-hooks/exhaustive-deps
  const months = useMemo(() => monthlyFlow(base), [base]);
  const H = 240, pl = 34, pt = 20, pb = 40, ih = H - pt - pb, mx = Math.max(...months.map(m => m.n), 4), slot = (W - pl - 8) / Math.max(months.length, 1), bw = Math.min(slot * 0.66, 38);
  const y = v => pt + ih - v / mx * ih, COL = { open: 'var(--color-clay)', received: 'var(--color-green)', cancelled: 'var(--color-line)' };
  const ymd = ym => { const [yy, mm] = ym.split('-'); const last = new Date(Date.UTC(+yy, +mm, 0)).getUTCDate(); return [`${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`]; };
  const inRangeM = ym => { const [a, b] = ymd(ym); return (!s.from || b >= s.from) && (!s.to || a <= s.to); };
  const step = Math.ceil(months.length / Math.max(Math.floor((W - pl) / 52), 1));
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Consignments entering transit per month</div>
        <div className="d">Every posting into transit, by what became of it: still open, arrived or cancelled. Select a month to set the date range to it.</div>
        <div className="prod-lg git-lg"><span><i style={{ background: COL.open }} />Still in transit</span><span><i style={{ background: COL.received }} />Arrived</span><span><i style={{ background: COL.cancelled }} />Cancelled</span></div></div>
      <div className="prod-chart" ref={ref} style={{ padding: '0 16px 14px' }}>
        {months.length ? (
          <svg className="prod-svg" width={W} height={H} role="img" aria-label="Stacked column chart of shipments dispatched per month">
            {[0, 1, 2, 3, 4].map(i => { const v = Math.round(mx / 4 * i); return <g key={i}><line x1={pl} x2={W - 8} y1={y(v)} y2={y(v)} stroke="var(--color-line-2)" /><text x={pl - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--color-tx-3)">{v}</text></g>; })}
            {months.map((m, i) => {
              const bx = pl + slot * i + (slot - bw) / 2; let top = pt + ih; const on = inRangeM(m.ym) || (!s.from && !s.to);
              const seg = [['cancelled', m.cancelled], ['received', m.received], ['open', m.open]];
              return (
                <g key={m.ym} className="bk" tabIndex={0} role="button" opacity={on ? 1 : 0.35} aria-label={`${ymName(m.ym)}: ${m.n} shipments (${m.open} open, ${m.received} received, ${m.cancelled} cancelled) — set the date range to it`}
                  {...act(() => { const [a, b] = ymd(m.ym); setGitDates({ from: a, to: b }); })}>
                  <rect className="hov" x={pl + slot * i} y={pt} width={slot} height={ih} fill="transparent" />
                  {seg.map(([k, n]) => { if (!n) return null; const h = n / mx * ih; top -= h; return <rect className="by" key={k} x={bx} y={top} width={bw} height={h} fill={COL[k]} rx={k === 'open' ? 2 : 0}><title>{`${ymName(m.ym)} · ${k}: ${n}`}</title></rect>; })}
                  <text x={bx + bw / 2} y={top - 4} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--color-tx)">{m.n}</text>
                  {i % step === 0 ? <text x={bx + bw / 2} y={H - 18} textAnchor="middle" fontSize="10" fill="var(--color-tx-2)">{ymName(m.ym).slice(0, 3)}</text> : null}
                  {i % step === 0 ? <text x={bx + bw / 2} y={H - 6} textAnchor="middle" fontSize="9.5" fill="var(--color-tx-3)">{m.ym.slice(0, 4)}</text> : null}
                </g>);
            })}
          </svg>) : <div className="empty-state">No consignment matches the direction, plant and search filters</div>}
      </div>
    </div>
  );
}

const COLS = [['date', 'In transit since', 1], ['doc', 'Document', 1], ['mat', 'Material', 1], ['route', 'From → to', 1], ['po', 'PO / delivery', 1], ['qty', 'In transit (qty)', 0], ['val', 'Value', 0], ['age', 'Days', 0], ['status', 'Status', 1]];

/** One card of the register per direction: its title, what it lists, and the name of its reference column. */
const CARDS = {
  in: ['Purchases in transit', 'Goods bought and received into transit (movement 107) that have not arrived, newest first. Select a line for its detail.', 'Purchase order'],
  out: ['Sales in transit', 'Goods sold and on the way to the customer (movement 687, special stock T), newest first. Select a line for its detail.', 'Delivery'],
  transfer: ['Transfers between plants', 'Stock sent from one plant to another (movement 351) and not yet booked in, newest first. Select a line for its detail.', 'Purchase order'],
};

function RegisterCard({ d, flow }) {
  const { s, lots } = useSelection(d), c = s.cur, { canExport } = usePermissions();
  const [sort, setSort] = useState({ k: 'date', dir: -1 });
  const F = useMemo(() => sortLots(lots.filter(l => l.flow === flow), sort.k, sort.dir, c), [lots, sort, c, flow]);
  const all = d.lots.filter(l => l.flow === flow).length, [title, about, ref] = CARDS[flow], slug = flowName(flow).toLowerCase().replace(/ /g, '-');
  const th = ([k, l, left]) => (
    <th key={k} className={(sort.k === k ? 'on ' : '') + (left ? 'l' : '')} aria-sort={sort.k === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-btn" onClick={() => setSort(x => (x.k === k ? { k, dir: -x.dir } : { k, dir: ['val', 'qty', 'age', 'date'].includes(k) ? -1 : 1 }))}>{k === 'po' ? ref : l}{k === 'val' ? ` (${c === 'usd' ? 'USD' : 'RWF'})` : ''}{sort.k === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>);
  const v = sumVal(F.filter(isOpen), c);
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">{title}</div>
        <div className="d">{about}</div></div>
      <div className="per-tools">
        <span className="per-count" aria-live="polite">{qn(F.length)} of {qn(all)} consignments · {qn(F.filter(isOpen).length)} open</span>
        {canExport && F.length ? <button type="button" className="btn per-clear" onClick={() => download(`aif-goods-in-transit-${slug}.csv`, lotsCsv(F))}>Export CSV</button> : null}
      </div>
      <div className="scroll prod-scroll" style={{ maxHeight: 620 }}>
        <table className="tbl inv-reg git-reg" aria-label={title}>
          <thead><tr>{COLS.map(th)}</tr></thead>
          <tbody>{F.slice(0, s.lim).map(l => (
            <tr key={l.id} tabIndex={0} role="button" className="inv-mat" {...act(() => openLot(l))}>
              <td className="l">{fDay(l.date)}</td><td className="l">{l.doc ? <>{l.doc}<span className="sub">item {l.item}</span></> : <span className="mut">—</span>}</td>
              <td className="l"><b>{l.mat}</b><span className="sub">{l.desc}</span></td><td className="l git-route">{fromOf(l)}{l.fromLoc ? <span className="mut"> · {l.fromLoc}</span> : null} → {toOf(l)}</td>
              <td className="l">{l.po ? `${l.po}/${l.poItem}` : l.delivery || '—'}</td><td>{isOpen(l) ? <>{qn(l.open)} {l.uom}{l.open < l.qty ? <span className="sub">of {qn(l.qty)}</span> : null}</> : <span className="mut">{qn(l.qty)} {l.uom}</span>}</td>
              <td>{isOpen(l) ? full(val(l, c), c) : <span className="mut">—</span>}</td><td>{l.age == null ? <span className="mut">—</span> : l.age}</td>
              <td className="l"><span className={'statepill ' + tone(l)}>{l.bucket === NO_DOC ? 'No document' : statusLabel(l)}</span></td></tr>))}
            {!F.length ? <tr><td colSpan={9} className="empty-state">{flow === 'out' && !d.quality.salesPostings ? 'No sales consignment yet: SAP holds no movement 687 posting.' : 'No consignments match these filters'}</td></tr> : null}
            {F.length > s.lim ? <tr className="more-row"><td colSpan={9} className="more"><button type="button" className="btn" onClick={() => setGit({ lim: s.lim + 200 })}>Show {Math.min(200, F.length - s.lim)} more of {F.length - s.lim} remaining</button></td></tr> : null}</tbody>
          {F.length ? <tfoot><tr><td className="l" colSpan={6}>{F.length === all ? `All ${flowName(flow).toLowerCase()} consignments` : 'Selection'} · value still in transit</td><td>{full(v, c)}</td><td colSpan={2} /></tr></tfoot> : null}
        </table>
      </div>
    </div>
  );
}

/** The register, split by direction. The direction filter leaves only its own card. */
function Register({ d }) {
  const flow = useGit().flow, shown = FLOWS.map(f => f[0]).filter(f => flow === 'all' || flow === f);
  return <div>{shown.map((f, i) => <Fragment key={f}>{i ? <hr className="git-sep" /> : null}<RegisterCard d={d} flow={f} /></Fragment>)}</div>;
}

/** Supplier deliveries not yet received (and, with the status filter, received ones). */
function Inbound({ d }) {
  const { s, inb } = useSelection(d), { canExport } = usePermissions();
  return (
    <div className="cbox rise" id="git-inbound">
      <div className="hd"><div className="t">Inbound supplier deliveries</div>
        <div className="d">Deliveries created in S/4HANA whose goods receipt has not been posted. “Expected” is the delivery date; a past date means the goods are overdue. They carry no price, so there is no value here.</div></div>
      <div className="per-tools"><span className="per-count" aria-live="polite">{qn(inb.length)} of {qn(d.inbound.length)} deliveries · {qn(inb.filter(h => h.status !== 'Received').length)} not received</span>
        {canExport && inb.length ? <button type="button" className="btn per-clear" onClick={() => download('aif-inbound-deliveries.csv', inboundCsv(inb))}>Export CSV</button> : null}</div>
      <Cx max={340} className="scroll prod-scroll">
        <table className="tbl inv-reg git-reg" aria-label="Inbound supplier deliveries">
          <thead><tr><th className="l">Delivery</th><th className="l">Supplier</th><th className="l">Material</th><th>Quantity</th><th className="l">Expected</th><th>Days</th><th className="l">Terms</th><th className="l">Status</th></tr></thead>
          <tbody>{inb.map(h => {
            const it = h.items[0], more = h.items.length - 1;
            return (
              <tr key={h.doc} tabIndex={0} role="button" className="inv-mat" {...act(() => openInbound(h))}>
                <td className="l"><b>{h.doc}</b></td><td className="l">{h.supplierName || h.supplier}<span className="sub">{h.supplier}</span></td>
                <td className="l">{it ? <><b>{it.mat}</b><span className="sub">{it.desc}{more > 0 ? ` + ${more} more` : ''}</span></> : '—'}</td>
                <td>{it ? `${qn(h.items.reduce((x, i) => x + i.qty, 0))} ${it.uom}` : `${qn(h.weight)} ${h.weightUnit}`}</td><td className="l">{fDay(h.expected)}</td>
                <td className={h.status === 'Overdue' ? 'neg' : ''}>{h.overdue == null ? <span className="mut">—</span> : h.overdue > 0 ? `+${h.overdue}` : h.overdue}</td>
                <td className="l">{h.incoterm}{h.place ? ' ' + h.place : ''}</td><td className="l"><span className={'statepill ' + inTone(h)}>{h.status}</span></td></tr>);
          })}
            {!inb.length ? <tr><td colSpan={8} className="empty-state">No inbound deliveries match these filters{s.status === 'open' ? ' — none is waiting for goods receipt' : ''}</td></tr> : null}</tbody>
        </table>
      </Cx>
    </div>
  );
}

const OCOLS = [['po', 'Purchase order', 1], ['supplier', 'Supplier', 1], ['mat', 'Material', 1], ['qty', 'Open (qty)', 0], ['val', 'Value', 0], ['expected', 'Expected', 1], ['days', 'Overdue (days)', 0], ['stage', 'Stage', 1]];

/** Pager: range text, page-size select, first / previous / numbered / next / last. */
function Pager({ total, page, size, label, onPage, onSize }) {
  const pages = Math.max(1, Math.ceil(total / size)), from = total ? (page - 1) * size + 1 : 0, to = Math.min(page * size, total);
  const nb = (txt, p, aria, on) => <button key={aria} type="button" className={'pg-b' + (on ? ' on' : '')} disabled={!on && (p < 1 || p > pages || p === page)} aria-label={aria} aria-current={on ? 'page' : undefined} onClick={() => onPage(p)}>{txt}</button>;
  return (
    <nav className="pager" aria-label={`Pages of ${label}`}>
      <span className="pg-range" aria-live="polite">Showing {qn(from)}–{qn(to)} of {qn(total)} {label}</span>
      <label className="pg-size"><span>Rows per page</span>
        <select className="sel" aria-label="Rows per page" value={size} onChange={e => onSize(+e.target.value)}>{[10, 25, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
      <span className="pg-nav">
        {nb('«', 1, 'First page')}{nb('‹', page - 1, 'Previous page')}
        {pageWindow(page, pages).map((p, i) => (p == null ? <span key={'g' + i} className="pg-gap" aria-hidden="true">…</span> : nb(p, p, `Page ${p}`, p === page)))}
        {nb('›', page + 1, 'Next page')}{nb('»', pages, 'Last page')}
      </span>
    </nav>
  );
}

/** Goods on order: open purchase-order lines for materials. Not stock in transit — kept apart and never added to it. */
function Orders({ d }) {
  const { s, ords } = useSelection(d), c = s.cur, { canExport } = usePermissions();
  const [sort, setSort] = useState({ k: 'days', dir: -1 });
  const F = useMemo(() => sortOrders(ords, sort.k, sort.dir, c), [ords, sort, c]);
  const sup = useMemo(() => supplierRows(ords, c).slice(0, 8), [ords, c]);
  const th = ([k, l, left]) => (
    <th key={k} className={(sort.k === k ? 'on ' : '') + (left ? 'l' : '')} aria-sort={sort.k === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-btn" onClick={() => { setSort(x => (x.k === k ? { k, dir: -x.dir } : { k, dir: ['val', 'qty', 'days'].includes(k) ? -1 : 1 })); setGit({ opage: 1 }); }}>{l}{k === 'val' ? ` (${c === 'usd' ? 'USD' : 'RWF'})` : ''}{sort.k === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>);
  const total = sumVal(F, c), size = s.osize, page = clampPage(s.opage, F.length, size), shown = F.slice((page - 1) * size, page * size);
  return (
    <div>
      <div className="cbox rise">
        <div className="hd"><div className="t">Open purchase orders by supplier</div><div className="d">Orders for materials whose goods have not arrived, largest value first. They are goods on order, not stock in transit. Select a supplier for its order lines.</div></div>
        <Cx max={320} label="suppliers" className="scroll"><table className="tbl inv-reg" aria-label="Open purchase orders by supplier">
          <thead><tr><th className="l">Supplier</th><th>Open lines</th><th>Overdue</th><th>Oldest overdue (days)</th><th>Value ({c === 'usd' ? 'USD' : 'RWF'})</th></tr></thead>
          <tbody>{sup.map(r => <tr key={r.key} tabIndex={0} role="button" className="inv-mat" {...act(() => openOrders(r.name, r.ls))}><td className="l"><b>{r.name}</b></td><td>{r.n}</td><td className={r.late ? 'neg' : ''}>{r.late || <span className="mut">—</span>}</td><td>{r.oldest || <span className="mut">—</span>}</td><td>{full(r.v, c)}</td></tr>)}
            {!sup.length ? <tr><td colSpan={5} className="empty-state">No open order lines match these filters</td></tr> : null}</tbody>
        </table></Cx>
      </div>
      <hr className="git-sep" />
      <div className="cbox rise">
        <div className="hd"><div className="t">Open purchase order lines by expected delivery</div><div className="d">Order lines for materials with a quantity still to be delivered, most overdue first. A past delivery date means the line is overdue; “Delivery created” means an inbound delivery already exists. Select a line for its detail.</div></div>
        <div className="per-tools"><span className="per-count" aria-live="polite">{qn(F.length)} of {qn(d.orders.length)} order lines</span>
          {canExport && F.length ? <button type="button" className="btn per-clear" onClick={() => download('aif-open-purchase-orders.csv', ordersCsv(F))}>Export CSV</button> : null}</div>
        <div className="scroll prod-scroll" style={{ maxHeight: 620 }}>
          <table className="tbl inv-reg git-reg" aria-label="Open purchase order lines">
            <thead><tr>{OCOLS.map(th)}</tr></thead>
            <tbody>{shown.map(o => (
              <tr key={o.po + o.item} tabIndex={0} role="button" className="inv-mat" {...act(() => openOrder(o))}>
                <td className="l"><b>{o.po}</b><span className="sub">item {o.item}{o.kind === 'Stock transfer' ? ' · stock transfer' : ''}</span></td><td className="l">{o.supplierName || o.supplier || <span className="mut">—</span>}</td>
                <td className="l"><b>{o.mat}</b><span className="sub">{o.desc}</span></td><td>{qn(o.open)} {o.uom}{o.open < o.qty ? <span className="sub">of {qn(o.qty)}</span> : null}</td><td>{full(val(o, c), c)}</td>
                <td className="l">{fDay(o.expected)}</td><td className={o.status === 'Overdue' ? 'neg' : ''}>{o.overdue == null ? <span className="mut">—</span> : o.overdue > 0 ? '+' + o.overdue : o.overdue}</td>
                <td className="l"><span className={'statepill ' + (o.status === 'Overdue' ? 'bad' : o.delivery ? 'final' : 'none')}>{o.stage}</span></td></tr>))}
              {!F.length ? <tr><td colSpan={8} className="empty-state">No open order lines match these filters</td></tr> : null}
            </tbody>
            {F.length ? <tfoot><tr><td className="l" colSpan={4}>{F.length === d.orders.length ? 'All open order lines' : 'Selection'} · on order (all {qn(F.length)} lines, not only this page)</td><td>{full(total, c)}</td><td colSpan={3} /></tr></tfoot> : null}
          </table>
        </div>
        <Pager total={F.length} page={page} size={size} label="order lines" onPage={p => setGit({ opage: p })} onSize={n => setGit({ osize: n, opage: 1 })} />
      </div>
    </div>
  );
}

/** From plant → to plant: how many shipments, how many are open, what they are worth and how old. */
function Routes({ d }) {
  const s = useGit(), c = s.cur, base = useMemo(() => filterLots(d.lots, s, { ignoreStatus: true, ignoreBucket: true }), [d, s.from, s.to, s.flow, s.plant, s.q]);   // eslint-disable-line react-hooks/exhaustive-deps
  const rows = routeRows(base, c);
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">By route</div><div className="d">Where goods are coming from and going to (supplier → plant, plant → customer, plant → plant), for the date range. Select a route for its consignments.</div></div>
      <Cx max={300} label="routes" className="scroll"><table className="tbl inv-reg" aria-label="Consignments by route">
        <thead><tr><th className="l">Route</th><th>Shipments</th><th>Open</th><th>Open quantity</th><th>Value in transit ({c === 'usd' ? 'USD' : 'RWF'})</th><th>Average days</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.key} tabIndex={0} role="button" className="inv-mat" {...act(() => openRoute(r))}><td className="l"><b>{r.from}</b> → <b>{r.to}</b></td><td>{r.n}</td><td>{r.open}</td><td>{r.qty ? qn(r.qty) : <span className="mut">—</span>}</td><td>{r.open ? full(r.v, c) : <span className="mut">—</span>}</td><td>{r.avg == null ? <span className="mut">—</span> : r.avg.toFixed(1)}</td></tr>)}
          {!rows.length ? <tr><td colSpan={6} className="empty-state">No shipments</td></tr> : null}</tbody>
      </table></Cx>
    </div>
  );
}

/** What the page checked against SAP — printed, never silent. */
function Checks({ d }) {
  const c = useGit().cur, v = c === 'usd' ? d.totals.usd : d.totals.rwf, sv = c === 'usd' ? d.totals.stockUsd : d.totals.stockRwf, ok = Math.abs(v - sv) < (c === 'usd' ? 0.1 : 1);
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Checks against SAP</div></div>
      <ul className="git-checks">
        <li className={ok ? 'ok' : 'bad'}><b>{ok ? 'Agrees' : 'Differs'}</b> — open consignments {full(v, c)} vs the transit stock in the stock view {full(sv, c)}.</li>
        <li className={d.quality.salesNoValue ? 'bad' : 'ok'}>{!d.quality.salesPostings ? <><b>No sales consignment</b> — SAP holds no movement 687 posting, so nothing is shown as outgoing.</>
          : d.quality.salesNoValue ? <><b>{d.quality.salesNoValue}</b> sales consignment(s) have no matching line in the stock view and show no value.</> : <><b>Every open sales consignment</b> is found in the stock view.</>}</li>
        <li className={d.quality.undocumented ? 'bad' : 'ok'}><b>{d.quality.undocumented ? `${d.quality.undocumented} stock line${d.quality.undocumented === 1 ? '' : 's'} without a dispatch document` : 'Every stock line is explained by a dispatch document'}</b>{d.quality.undocumented ? ` — shown as “${NO_DOC}”.` : '.'}</li>
        <li className="ok"><b>{d.quality.cancelled}</b> dispatch{d.quality.cancelled === 1 ? '' : 'es'} reversed by a 352 document are shown as cancelled and never counted.</li>
        <li className="ok"><b>{d.orders.length}</b> open purchase-order line{d.orders.length === 1 ? '' : 's'} for materials are listed as goods on order, converted with each order's exchange rate (USD at today's stock rate); {d.quality.orderServices} service or fee line{d.quality.orderServices === 1 ? ' is' : 's are'} left out because no goods will arrive. On-order value is never added to the stock in transit.</li>
        <li className={d.quality.orderNoRate ? 'bad' : 'ok'}>{d.quality.orderNoRate ? <><b>{d.quality.orderNoRate}</b> order line(s) have no exchange rate and show no value.</> : 'Every open order line has an exchange rate.'}</li>
        <li className="ok">Plant transfers: the booking-in documents do not point back to the dispatch, so the stock is attributed to the newest dispatches. Purchases are matched exactly to the documents that release them.</li>
      </ul>
    </div>
  );
}

/** The Goods in transit page. Everything shown is computed by /api/transit/data; the header card's filters drive every section. */
export function Transit() {
  const st = useAppState(), s = useGit(), d = s.data, on = st.page === 'goods-in-transit', busy = isLoading(st);
  useEffect(() => { if (on && !busy && !d && !s.loading) loadTransitPage(); }, [on, busy]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className={'page' + (on ? ' on' : '')} id="page-goods-in-transit" aria-label="Goods in transit">
      <Header d={d} />
      {!d && s.error ? <div className="cbox error-state" role="alert">Goods in transit data unavailable. {s.error}</div> : null}
      {!d && !s.error ? <div className="cbox empty-state" role="status">{s.loading || busy ? 'Loading goods in transit from SAP…' : 'Goods in transit data has not been loaded yet.'}</div> : null}
      {d && d.meta.readError ? <div className="cbox error-state" role="alert">The live SAP stock read failed, so the last saved read is used. {d.meta.readError}</div> : null}
      {d ? (
        <>
          <Level n="1">Overview</Level><Hero d={d} />
          <Level n="2">Ageing</Level><Ageing d={d} />
          <Level n="3">Movements into transit over time</Level><Flow d={d} />
          <Level n="4">Purchases, sales and transfers in transit</Level><Register d={d} />
          <Level n="5">Supplier deliveries on the way</Level><Inbound d={d} />
          <Level n="6">Goods on order — open purchase orders</Level><Orders d={d} />
          <Level n="7">Routes and checks</Level><div className="git-stack"><Routes d={d} /><Checks d={d} /></div>
          <p className="qnote prod-foot">{d.meta.src}. Stock as at {fStamp(d.meta.takenAt)}; days counted to {fDay(d.today)}. Stock in transit is counted once and is also part of Inventory (Goods in transit); goods on order are not stock.</p>
        </>
      ) : null}
    </section>
  );
}
