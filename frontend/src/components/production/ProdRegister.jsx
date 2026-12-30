import { useMemo, useState } from 'react';
import { useProd } from '../../state/prodStore.js';
import { openOrder } from '../../state/prodDrill.js';
import { usePermissions } from '../../auth/auth.js';
import { flagTip } from '../../lib/productionView.js';
import { CAT_COLOR, STATUS_CHIP, achTone, fDate, fMoney, fPct, fQty, searchOrders, sortRows, toCsv } from '../../lib/productionView.js';

const COLS = [
  { k: 'o', l: 'Order', left: true }, { k: 'd', l: 'Product', left: true }, { k: 'ch', l: 'Channel', left: true }, { k: 'st', l: 'Status', left: true },
  { k: 'bf', l: 'Plan finish', left: true }, { k: 'qd', l: 'Delivered', left: true }, { k: 'pq', l: 'Planned', unit: true }, { k: 'aq', l: 'Actual', unit: true },
  { k: 'ach', l: 'Ach.', get: o => (o.pq ? o.aq / o.pq : -1) }, { k: 'ac', l: 'Cost', get: o => o.ac || -1 },
];

/** Section 4 – the process-order register: every order in the selection (open periods included, flagged), sortable and searchable. */
export function ProdRegister() {
  const s = useProd(), d = s.data, u = s.unit, { canExport } = usePermissions();
  const [q, setQ] = useState(''), [sort, setSort] = useState({ k: 'qd', dir: -1 }), [limit, setLimit] = useState(() => (window.matchMedia('(max-width:760px)').matches ? 10 : 60));
  const orders = d ? d.orders : null;
  const rows = useMemo(() => {
    const col = COLS.find(c => c.k === sort.k) || {};
    return sortRows(searchOrders(orders || [], q), sort.k, sort.dir, col.get);
  }, [orders, q, sort]);
  const shown = rows.slice(0, limit);
  const kg = rows.filter(o => o.reported).reduce((x, o) => x + o.aq, 0);
  const csv = () => {
    const head = ['Order', 'Plant', 'Material', 'Description', 'Channel', 'Category', 'Order type', 'Status', 'System status', 'Basic start', 'Basic finish', 'Actual start', 'Actual delivery',
      'Planned qty (KG)', 'Delivered qty (KG)', 'Actual cost (USD)', 'In reported period'];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([toCsv(head, rows.map(o => [o.o, o.pl, o.m, o.d, o.ch, o.c, o.ty, o.st, o.ss, o.bs, o.bf, o.as, o.af, o.pq, o.aq, o.ac, o.reported ? 'yes' : 'no']))], { type: 'text/csv' }));
    a.download = 'aif-process-orders.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const th = c => (
    <th key={c.k} className={(sort.k === c.k ? 'on ' : '') + (c.left ? 'l' : '')} aria-sort={sort.k === c.k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-btn" onClick={() => setSort(x => (x.k === c.k ? { k: c.k, dir: -x.dir } : { k: c.k, dir: c.left ? 1 : -1 }))}>
        {c.l}{c.unit ? ' ' + u : ''}{sort.k === c.k ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>);
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Process order register</div><div className="d">Every order in the selection. Orders in an open period are listed but not counted in the figures. Select an order for its detail and cost.</div></div>
      <div className="per-tools">
        <label className="prod-search"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="7" cy="7" r="5" /><path d="m11 11 3.5 3.5" /></svg>
          <input type="search" placeholder="Search order, material or product" aria-label="Search orders" value={q} onChange={e => { setQ(e.target.value); setLimit(60); }} /></label>
        <span className="per-count" aria-live="polite">{rows.length} order{rows.length === 1 ? '' : 's'} · {fQty(kg, u)} {u} delivered (reported)</span>
        {canExport ? <button type="button" className="btn per-clear" onClick={csv}>Export CSV</button> : null}
      </div>
      <div className="scroll prod-scroll" style={{ maxHeight: 560 }}>
        <table className="tbl prod-reg" aria-label="Process orders">
          <thead><tr>{COLS.map(th)}</tr></thead>
          <tbody>
            {shown.map(o => (
              <tr key={o.o} tabIndex={0} className={o.reported ? '' : 'prod-open'} onClick={() => openOrder(o.o)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openOrder(o.o); } }}>
                <td className="l"><b>{o.o}</b>{o.flags && o.flags.length ? <span className="oflag" role="img" tabIndex={0} title={flagTip(o)} aria-label={flagTip(o)}>!</span> : null}</td>
                <td className="l"><div className="pn"><i style={{ background: CAT_COLOR[o.c] || '#999' }} /><div>{o.d}<div className="sub">{o.m} · {o.c}</div></div></div></td>
                <td className="l"><span className={'statepill ' + (o.ch === 'B2C' ? 'provisional' : 'final')}>{o.ch}</span></td>
                <td className="l"><span className={'statepill ' + (STATUS_CHIP[o.st] || 'none')}>{o.st}</span>{o.closedEmpty ? <div className="sub">no output</div> : null}{o.reported ? null : <div className="sub">open period</div>}</td>
                <td className="l">{fDate(o.bf)}</td><td className="l">{o.aq > 0 ? fDate(o.qd) : <span className="mut">–</span>}</td>
                <td>{fQty(o.pq, u)}</td><td>{o.aq ? <b>{fQty(o.aq, u)}</b> : <span className="mut">0</span>}</td>
                <td>{o.pq && o.inPlan ? <span className={'statepill ' + achTone(o.aq / o.pq * 100)}>{fPct(o.aq / o.pq * 100, 0)}</span> : <span className="mut">–</span>}</td>
                <td>{o.ac ? fMoney(o.ac) : <span className="mut">–</span>}</td>
              </tr>))}
            {!rows.length ? <tr><td colSpan={COLS.length} className="empty-state">No orders match</td></tr> : null}
          </tbody>
        </table>
      </div>
      {rows.length > limit ? <div className="more"><button type="button" className="btn" onClick={() => setLimit(1e9)}>Show all {rows.length} orders</button></div> : null}
    </div>
  );
}
