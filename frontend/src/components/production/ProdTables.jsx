import { Fragment, useState } from 'react';
import { useProd } from '../../state/prodStore.js';
import { openOrders, skuCsv } from '../../state/prodDrill.js';
import { usePermissions } from '../../auth/auth.js';
import { CAT_COLOR, CH_COLOR, fMoney, fPer, fQty, monthsNewestFirst } from '../../lib/productionView.js';
import { HelpIcon } from '../HelpIcon.jsx';
import { Cx } from '../Collapsible.jsx';

const dash = '-';

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Section 2 – Products by SKU, product x month (Quantity + cost), in the layout of "AIF Production Report.xlsx". */
export function ProdSku() {
  const s = useProd(), d = s.data, u = s.unit, { canExport } = usePermissions();
  const [opened, setOpened] = useState(() => new Set());                 // collapsed by default: the user expands B2B / B2C
  const [busy, setBusy] = useState(false);
  const sku = d && d.sku;
  const chSub = d ? d.rules.channels : {};
  const totLabel = s.kind === 'ytd' ? 'YTD ' + (s.to || '').slice(0, 4) : s.kind === 'ym' && s.month === 'all' ? 'Year ' + s.year : 'Total';
  if (!sku) return <div className="cbox"><div className="empty-state">No closed period in the selected range yet.</div></div>;
  const q = x => (x.q ? fQty(x.q, u) : dash), v = x => (x.v ? fMoney(x.v) : dash);
  const newestFirst = monthsNewestFirst(sku.labels.length);           // right after the total: the latest month, then backwards
  const open = (x, title, per) => { if (x.ids.length) openOrders({ title: `${title} · ${per}`, sub: `Orders delivered in ${per}`, ids: x.ids, kind: 'act', expect: { kind: 'act', v: x.q, label: 'Quantity' } }); };
  const cells = (x, title) => (
    <>
      <td className="num q ytd c" onClick={() => open(x.tot, title, 'selected period')}><b>{q(x.tot)}</b></td>
      <td className="num ytd c" onClick={() => open(x.tot, title, 'selected period')}><b>{v(x.tot)}</b></td>
      {newestFirst.map(i => { const c = x.months[i]; return (
        <Fragment key={sku.keys[i]}>
          <td className={'num q' + (c.ids.length ? ' c' : '')} onClick={() => open(c, title, sku.labels[i])}>{q(c)}</td>
          <td className={'num' + (c.ids.length ? ' c' : '')} onClick={() => open(c, title, sku.labels[i])}>{v(c)}{c.noCost ? <sup title={`${c.noCost} order(s) without cost in SAP`} style={{ color: 'var(--color-gold)' }}>*</sup> : null}</td>
        </Fragment>
      ); })}
    </>);
  const toggle = ch => setOpened(c => { const n = new Set(c); n.has(ch) ? n.delete(ch) : n.add(ch); return n; });
  const onXlsx = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/production/report.xlsx', { credentials: 'same-origin', headers: { 'X-AIF-Client': 'web' } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      download('AIF Production Report.xlsx', await res.blob());
    } catch (e) { window.alert('Export failed. ' + e.message); } finally { setBusy(false); }
  };
  const perMt = x => (x.tot.q && x.tot.v ? fPer(x.tot.v, x.tot.q, u) : dash);
  return (
    <div className="cbox rise prod-sku">
      <div className="hd prod-hd">
        <div><div className="t">Products by SKU <HelpIcon title="Products by SKU" body="Quantity = delivered quantity, counted in the month of actual delivery. Cost = actual production cost posted on the orders (USD), not sales value. Select any figure to see its orders. Closed periods only." label="ⓘ" ariaLabel="About products by SKU" /></div>
          <div className="d">Quantity ({u}) and actual cost per product for each closed month in the selection.</div></div>
        <div className="prod-tools">
          {canExport ? <button type="button" className="btn" onClick={() => download(`aif-products-by-sku.csv`, new Blob([skuCsv(sku, u)], { type: 'text/csv' }))}>Export CSV</button> : null}
          {canExport ? <button type="button" className="btn" disabled={busy} onClick={onXlsx}>{busy ? 'Preparing…' : 'Download Excel report'}</button> : null}
        </div>
      </div>
      <Cx max={340} className="scroll prod-scroll" style={{ maxHeight: 'none' }}>
        <table className="tbl prod-sku-tbl" aria-label="Products by SKU and month">
          <thead>
            <tr className="gh"><th className="blank" /><th colSpan="2">{totLabel}</th>{newestFirst.map(i => <th key={sku.keys[i]} colSpan="2">{sku.labels[i]}</th>)}</tr>
            <tr><th>Product</th><th>Qty</th><th>Cost</th>{newestFirst.map(i => <Fragment key={sku.keys[i]}><th>Qty</th><th>Cost</th></Fragment>)}</tr>
          </thead>
          <tbody>
            {['B2B', 'B2C'].map(ch => {
              const rs = sku.rows.filter(r => r.ch === ch); if (!rs.length) return null;
              const g = sku.groups[ch], isClosed = !opened.has(ch);
              return (<Fragment key={ch}>{[
                <tr key={ch} className="grp"><td onClick={() => toggle(ch)} role="button" tabIndex={0} aria-expanded={!isClosed} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(ch); } }}><span className="car">{isClosed ? '▸' : '▾'}</span> <b>{ch}</b> <span className="cnt">{rs.length}</span><div className="sub grp-sub">{chSub[ch]}</div></td>{cells(g, `Total ${ch}`)}</tr>,
                ...(isClosed ? [] : rs.map(r => (
                  <tr key={r.m}><td><div className="pn"><i style={{ background: CAT_COLOR[r.c] || '#999' }} /><div>{r.d}<div className="sub">SKU {r.m} · {r.c}</div></div></div></td>{cells(r, r.d)}</tr>))),
              ]}</Fragment>);
            })}
            <tr className="tot"><td>Total finished goods</td>{cells(sku.total, 'Total finished goods')}</tr>
            <tr className="pu"><td>Cost per {u}</td><td /><td className="num">{perMt(sku.total)}</td>{newestFirst.map(i => { const c = sku.total.months[i]; return <Fragment key={sku.keys[i]}><td /><td className="num">{c.q && c.v ? fPer(c.v, c.q, u) : dash}</td></Fragment>; })}</tr>
          </tbody>
        </table>
      </Cx>
    </div>
  );
}

/** Orders by status: count, planned, delivered and open (planned − delivered on orders not technically complete). */
export function ProdStatus() {
  const s = useProd(), d = s.data, u = s.unit;
  const [opened, setOpened] = useState(() => new Set());                 // collapsed by default: the user chooses which statuses to expand
  const rows = d && d.status;
  const chSub = d ? d.rules.channels : {};
  const line = (x, st) => (
    <>
      <td className="num">{x.n}</td><td className="num">{x.plan ? fQty(x.plan, u) : '–'}</td><td className="num"><b>{x.del ? fQty(x.del, u) : '–'}</b></td>
      <td className="num">{st === 'TECO' ? <span className="mut">–</span> : x.open > 0 ? <b>{fQty(x.open, u)}</b> : '–'}</td>
    </>);
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Orders by status <HelpIcon title="Orders by status" body="Process orders by system status. Open = planned minus delivered on orders that are not technically complete." label="ⓘ" ariaLabel="About orders by status" /></div>
        <div className="d">Orders planned or delivered in the reported period</div></div>
      <Cx max={300} className="scroll" style={{ maxHeight: 'none' }}>
        <table className="tbl" aria-label="Orders by status">
          <thead><tr className="gh"><th /><th>Orders</th><th colSpan="3">Quantity ({u})</th></tr><tr><th>Status</th><th>Count</th><th>Planned</th><th>Delivered</th><th>Open</th></tr></thead>
          <tbody>
            {(rows || []).map(r => {
              const isClosed = !opened.has(r.st);
              return (<Fragment key={r.st}>{[
                <tr key={r.st} className="grp" tabIndex={0} role="button" aria-expanded={!isClosed} onClick={() => setOpened(c => { const n = new Set(c); n.has(r.st) ? n.delete(r.st) : n.add(r.st); return n; })}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}>
                  <td><span className="car">{isClosed ? '▸' : '▾'}</span> <b>{r.name}</b> <span className="cnt">{r.n}</span></td>{line(r, r.st)}</tr>,
                ...(isClosed ? [] : Object.entries(r.byChannel).map(([c, x]) => (
                  <tr key={r.st + c} onClick={() => openOrders({ title: `${r.name} · ${c}`, sub: 'Orders planned or delivered in the reported period', ids: x.ids, kind: 'count', expect: { kind: 'count', v: x.n, label: 'Order count' } })}>
                    <td><div className="pn"><i style={{ background: CH_COLOR[c] }} /><div>{c}<span className="sub"> {chSub[c]}</span></div></div></td>{line(x, r.st)}</tr>))),
              ]}</Fragment>);
            })}
            {rows && !rows.length ? <tr><td colSpan="5" className="empty-state">No orders for this selection</td></tr> : null}
          </tbody>
        </table>
      </Cx>
    </div>
  );
}
