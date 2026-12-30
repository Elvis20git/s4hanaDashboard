import { useState } from 'react';
import { useProd, setProdView } from '../../state/prodStore.js';
import { openOrders } from '../../state/prodDrill.js';
import { useWidth } from '../../hooks/useWidth.js';
import { CHANNELS, CH_COLOR, bucketLabel, fMoney, fPct, fQty, fQtyCompact, fQtyU, change } from '../../lib/productionView.js';
import { HelpIcon } from '../HelpIcon.jsx';
import { Cx } from '../Collapsible.jsx';

const Seg = ({ value, opts, onPick, label }) => (
  <div className="seg sm" role="group" aria-label={label}>
    {opts.map(([v, l]) => <button key={v} type="button" className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onPick(v)}>{l}</button>)}
  </div>
);
const yr2 = (b, g) => (g === 'month' ? b.k.slice(2, 4) : g === 'week' ? '' : '');

/** Section 1 – Planned vs actual production, laid out as in the reference dashboard: toolbar and legend under the title, gradient
    B2B/B2C columns with a smooth planned curve and the achievement pills; "Month-by-month comparison" beside it. Buckets, cumulative
    values and totals come from the server. */
export function ProdTrend() {
  const s = useProd(), d = s.data, [ref, W] = useWidth(640);
  const [tip, setTip] = useState(null);
  const t = d && d.trend;
  if (!d || !t) return <div className="cbox"><div className="empty-state">No closed period in the selected range yet.</div></div>;
  const g = t.granularity, B = t.buckets, val = s.trendM === 'value', cum = s.trendC === 'cum', u = s.unit;
  const act = b => (val ? (cum ? b.cVal : b.val) : (cum ? b.cAct : b.act));
  const pl = b => (val ? (cum ? b.cTarget : b.target) : (cum ? b.cPlan : b.plan));
  const tot = b => act(b).B2B + act(b).B2C;
  const fmt = v => (val ? fMoney(v).replace('$', '') : fQtyCompact(v, u));
  const H = 270, padL = 6, padR = 6, top = 20, bot = 58, base = H - bot;
  const mx = Math.max(1, ...B.map(b => Math.max(tot(b), pl(b)))) * 1.12, cw = (W - padL - padR) / Math.max(1, B.length);
  const bw = Math.max(2, Math.min(48, cw * 0.7)), y = v => top + (base - top) * (1 - v / mx);
  const every = Math.ceil(B.length / Math.max(4, Math.floor(W / 56)));
  const pts = B.map((b, i) => [padL + cw * i + cw / 2, y(pl(b))]);
  const path = pts.length > 1 ? pts.map((p, i) => { if (!i) return `M${p[0]} ${p[1]}`; const q = pts[i - 1], m = (q[0] + p[0]) / 2; return `C${m} ${q[1]} ${m} ${p[1]} ${p[0]} ${p[1]}`; }).join(' ') : '';
  const noTarget = val && !B.some(b => pl(b) > 0);
  const drill = b => openOrders({ title: bucketLabel(b, g, true), ids: b.ids, variant: 'period', noun: g });
  const rows = [...B].reverse(), cols = s.scope === 'fg' ? CHANNELS : [s.scope];
  const mxTot = Math.max(1, ...B.map(tot));
  const bar = (x0, h, top0) => (h > 4 && top0 ? `M${x0} ${base} V${y(top0) + 3} Q${x0} ${y(top0)} ${x0 + 3} ${y(top0)} H${x0 + bw - 3} Q${x0 + bw} ${y(top0)} ${x0 + bw} ${y(top0) + 3} V${base} Z` : null);
  return (
    <div className="period rise prod-period">
      <div className="period-grid">
        <div className="prod-left">
          <div className="prod-ph">
            <div className="t">Planned vs actual production <span className="hint">{B.length} {g}{B.length === 1 ? '' : 's'} in view</span>
              <HelpIcon title="Planned vs actual" body="Actual output is dated by actual delivery date (basic finish date if none); planned quantity by basic finish date. In Cost mode the line is the target cost of the planned orders: it only appears once SAP exposes target cost. Select a column to see its orders." label="ⓘ" ariaLabel="About planned versus actual" /></div>
            <div className="prod-tools">
              <Seg label="Measure" value={s.trendM} opts={[['qty', 'Quantity'], ['value', 'Cost']]} onPick={v => setProdView({ trendM: v })} />
              <Seg label="View" value={s.trendC} opts={[['per', 'Per period'], ['cum', 'Cumulative']]} onPick={v => setProdView({ trendC: v })} />
              <Seg label="Granularity" value={s.trendG} opts={[['auto', 'Auto'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month']]} onPick={v => setProdView({ trendG: v })} />
            </div>
            <div className="prod-lg">
              {CHANNELS.map(c => <span key={c}><i style={{ background: CH_COLOR[c] }} />{c} {val ? 'cost' : 'actual'}</span>)}
              <span><svg width="18" height="9" viewBox="0 0 18 9" aria-hidden="true"><path d="M0 4.5H18" stroke="var(--color-amber)" strokeWidth="2.5" /><circle cx="9" cy="4.5" r="3.2" fill="var(--color-amber)" stroke="#fff" strokeWidth="1.2" /></svg>{val ? 'Target cost' : 'Planned quantity'}</span>
              <span><i className="pill-sw" />{val ? 'Actual vs target cost' : 'Plan achievement'}</span>
            </div>
          </div>
          <div className="prod-chart" ref={ref}>
            {noTarget ? <p className="qnote">Target cost is not available from SAP yet, so only actual cost is drawn.</p> : null}
            <svg className="prod-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Planned versus actual ${val ? 'cost' : 'quantity'} by ${g}`}>
              <defs><linearGradient id="prodBarG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3FA378" /><stop offset="1" stopColor="#1B7A54" /></linearGradient></defs>
              <line x1={padL} x2={W - padR} y1={base} y2={base} stroke="var(--color-line)" />
              {B.map((b, i) => {
                const cx = padL + cw * i + cw / 2, x0 = cx - bw / 2, a = act(b), t0 = tot(b), pv = pl(b), r = pv ? t0 / pv * 100 : null;
                const hB2B = base - y(a.B2B), hB2C = y(a.B2B) - y(a.B2B + a.B2C);
                const showVal = cw > 34, showPill = cw > 30 && pv > 0, lbl = i % every === 0 || B.length <= 14;
                const topPath = a.B2C > 0 ? null : bar(x0, hB2B, a.B2B);
                return (
                  <g key={b.k} className="bk" tabIndex={0} role="button" aria-label={`${bucketLabel(b, g, true)}: ${val ? fMoney(t0) : fQtyU(t0, u)}`}
                     onClick={() => drill(b)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drill(b); } }}
                     onMouseMove={e => setTip({ b, x: e.clientX, y: e.clientY })} onMouseLeave={() => setTip(null)} onFocus={() => setTip(null)}>
                    <rect className="hov" x={padL + cw * i} y={top - 8} width={cw} height={H - top} rx="6" fill="transparent" />
                    {a.B2B > 0 ? (topPath ? <path className="by" d={topPath} fill="url(#prodBarG)" /> : <rect className="by" x={x0} y={y(a.B2B)} width={bw} height={Math.max(0, hB2B)} fill="url(#prodBarG)" />) : null}
                    {a.B2C > 0 ? <rect className="by" x={x0} y={y(a.B2B + a.B2C)} width={bw} height={Math.max(0, hB2C)} fill={CH_COLOR.B2C} rx="2" /> : null}
                    {showVal && t0 > 0 ? <text x={cx} y={y(t0) - 6} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--color-tx-2)">{fmt(t0)}</text> : null}
                    {lbl ? <><text x={cx} y={base + 14} textAnchor="middle" fontSize="9" fontWeight="600" fill="var(--color-tx-3)">{bucketLabel(b, g).toUpperCase()}</text>
                      <text x={cx} y={base + 24} textAnchor="middle" fontSize="8" fill="var(--color-tx-3)">{yr2(b, g)}</text></> : null}
                    {showPill && r != null ? <><rect x={cx - Math.min(cw - 4, 50) / 2} y={base + 31} width={Math.min(cw - 4, 50)} height="17" rx="4" fill="var(--color-gold-soft)" /><text x={cx} y={base + 43} textAnchor="middle" fontSize="9" fontWeight="600" fill="var(--color-gold-ink)">{r.toFixed(0)}%</text></> : null}
                  </g>
                );
              })}
              {path && !noTarget ? <path className="ln-draw" pathLength="1" d={path} fill="none" stroke="var(--color-amber)" strokeWidth="2" pointerEvents="none" /> : null}
              {!noTarget && B.length <= 40 ? pts.map((p, i) => <circle className="ln-dot" key={i} cx={p[0]} cy={p[1]} r="3.5" fill="#fff" stroke="var(--color-amber)" strokeWidth="2" pointerEvents="none" />) : null}
            </svg>
            {tip ? (
              <div className="prod-tip" style={{ position: 'fixed', left: Math.min(tip.x + 14, window.innerWidth - 240), top: tip.y + 14 }} role="tooltip">
                <b>{bucketLabel(tip.b, g, true)}{cum ? ' · cumulative' : ''}</b>
                <div className="r"><span>{val ? 'Actual cost' : 'Actual'}</span><span>{val ? fMoney(tot(tip.b)) : fQtyU(tot(tip.b), u)}</span></div>
                {CHANNELS.filter(c => act(tip.b)[c] > 0).map(c => <div className="r" key={c}><span>&nbsp;&nbsp;{c}</span><span>{val ? fMoney(act(tip.b)[c]) : fQtyU(act(tip.b)[c], u)}</span></div>)}
                <div className="r"><span>{val ? 'Target cost' : 'Planned'}</span><span>{pl(tip.b) ? (val ? fMoney(pl(tip.b)) : fQtyU(pl(tip.b), u)) : '–'}</span></div>
                <div className="r"><span>{val ? 'Actual ÷ target' : 'Achievement'}</span><span>{fPct(pl(tip.b) ? tot(tip.b) / pl(tip.b) * 100 : null)}</span></div>
                <div className="h">Select to see the orders</div>
              </div>
            ) : null}
          </div>
        </div>
        <div className="prod-cmp" aria-label="Period-by-period comparison">
          <div className="prod-cmp-h">{g === 'month' ? 'Month' : g === 'week' ? 'Week' : 'Day'}-by-{g === 'month' ? 'month' : g} comparison
            <HelpIcon title="Comparison" body={`${val ? 'Actual production cost' : 'Actual output'} per ${g} and the change versus the previous ${g}.`} label="ⓘ" ariaLabel="About the comparison" /></div>
          <Cx max={300} className="prod-cmp-scroll">
            <table className="tbl">
              <thead><tr><th /><th />{cols.map(c => <th key={c}>{c}{val ? '' : ' ' + u}</th>)}<th>{val ? u : 'Cost'}</th><th>Change</th></tr></thead>
              <tbody>{rows.map((b, i) => {
                const prev = rows[i + 1], ch = prev && tot(prev) > 0 ? change(tot(b), tot(prev)) : null;
                let x = 0;
                return (
                  <tr key={b.k} onClick={() => drill(b)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') drill(b); }}>
                    <td><span className="mn">{bucketLabel(b, g)}</span><span className="yr">{g === 'month' ? b.k.slice(5) + '/' + b.k.slice(0, 4) : g === 'week' ? b.k.slice(0, 4) : ''}</span></td>
                    <td style={{ width: '24%' }}><div className="trk" aria-hidden="true">{cols.map(c => { const w = act(b)[c] / mxTot * 100, el = <i key={c} style={{ left: x + '%', width: w + '%', background: CH_COLOR[c] }} />; x += w; return el; })}</div></td>
                    {cols.map((c, ci) => <td key={c} className={'num' + (ci ? ' mut' : ' first')}>{act(b)[c] ? (val ? fMoney(act(b)[c]) : fQty(act(b)[c], u)) : '–'}</td>)}
                    <td className="num mut">{val ? (b.act.B2B + b.act.B2C ? fQty(b.act.B2B + b.act.B2C, u) : '–') : (b.val.B2B + b.val.B2C ? fMoney(b.val.B2B + b.val.B2C) : '–')}</td>
                    <td className={'num ' + (ch == null ? 'mut' : ch >= 0 ? 'pos' : 'neg')}>{ch == null ? '–' : (ch >= 0 ? '▲ ' : '▼ ') + Math.abs(ch).toFixed(1) + '%'}</td>
                  </tr>);
              })}</tbody></table>
          </Cx>
        </div>
      </div>
    </div>
  );
}
