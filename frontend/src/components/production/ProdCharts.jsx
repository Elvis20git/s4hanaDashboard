import { useProd, setProdView } from '../../state/prodStore.js';
import { openProduct } from '../../state/prodDrill.js';
import { useWidth } from '../../hooks/useWidth.js';
import { CH_COLOR, achTone, fMoney, fPct, fPer, fQty, fQtyU } from '../../lib/productionView.js';

const short = t => (t.length > 26 ? t.slice(0, 25) + '…' : t);
const TONE = { final: 'var(--color-green)', provisional: 'var(--color-amber)', bad: 'var(--color-clay)', none: 'var(--color-tx-3)' };

function Row({ r, y, rowH, onPick, children, label }) {
  return (
    <g className="hrow" tabIndex={0} role="button" aria-label={label} onClick={() => onPick(r.m)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(r.m); } }} transform={`translate(0 ${y})`}>
      <rect className="hov" x="0" y="0" width="100%" height={rowH} rx="6" fill="transparent" />
      {children}
    </g>);
}

/** Section 3a – production by product (share of output or cost). */
export function ProdByProduct() {
  const s = useProd(), d = s.data, u = s.unit, val = s.prodM === 'value', [ref, W] = useWidth(460);
  const rows = ((d && d.products) || []).filter(r => (val ? r.value > 0 : r.act > 0)).sort((a, b) => (val ? b.value - a.value : b.act - a.act));
  const tot = rows.reduce((x, r) => x + (val ? r.value : r.act), 0), mx = Math.max(1, ...rows.map(r => (val ? r.value : r.act)));
  const rowH = 34, labW = Math.min(170, W * 0.38), rw = Math.min(118, W * 0.26), bw = W - labW - rw - 8;
  return (
    <div className="cbox rise">
      <div className="hd prod-hd"><div><div className="t">Production by product</div><div className="d">Share of output or actual cost. Select a product for its orders.</div></div>
        <div className="seg sm" role="group" aria-label="Measure">{[['qty', 'Quantity'], ['value', 'Cost']].map(([v, l]) => <button key={v} type="button" className={s.prodM === v ? 'on' : ''} aria-pressed={s.prodM === v} onClick={() => setProdView({ prodM: v })}>{l}</button>)}</div></div>
      <div className="hbar" ref={ref}>
        {!rows.length ? <div className="empty-state">{val ? 'No actual cost for this selection' : 'No output for this selection'}</div> : (
          <svg width={W} height={rows.length * rowH} role="img" aria-label="Production by product">
            {rows.map((r, i) => {
              const v = val ? r.value : r.act, w = Math.max(2, v / mx * bw);
              return (
                <Row key={r.m} r={r} y={i * rowH} rowH={rowH} onPick={openProduct} label={`${r.d}: ${val ? fMoney(v) : fQtyU(v, u)}, ${fPct(v / tot * 100)} – open its orders`}>
                  <title>{`${r.d} – actual ${fQtyU(r.act, u)} · cost ${r.value ? fMoney(r.value) : 'none'} · ${fPer(r.value, r.costedQty, u)} per ${u}`}</title>
                  <text x={labW - 10} y={rowH / 2 + 4} textAnchor="end" fontSize="11.5" fill="var(--color-tx)">{short(r.d)}</text>
                  <rect className="bx" x={labW} y="9" width={w} height={rowH - 18} rx="3" fill={CH_COLOR[r.ch]} />
                  <text x={W - 2} y={rowH / 2 + 4} textAnchor="end" fontSize="11.5" fontWeight="600" fill="var(--color-tx)">{val ? fMoney(v) : fQty(v, u)}<tspan fill="var(--color-tx-3)" fontWeight="400" dx="6">{fPct(v / tot * 100)}</tspan></text>
                </Row>);
            })}
          </svg>)}
      </div>
    </div>
  );
}

/** Section 3b – planned vs actual by product, with the achievement %. */
export function ProdPlanVsActual() {
  const s = useProd(), d = s.data, u = s.unit, [ref, W] = useWidth(460);
  const rows = ((d && d.products) || []).filter(r => r.plan > 0 || r.act > 0).sort((a, b) => b.plan - a.plan);
  const mx = Math.max(1, ...rows.map(r => Math.max(r.plan, r.act))), rowH = 40, labW = Math.min(170, W * 0.38), pw = 58, bw = W - labW - pw - 8;
  return (
    <div className="cbox rise">
      <div className="hd"><div className="t">Planned vs actual by product</div><div className="d">Order quantity against delivered quantity.</div></div>
      <div className="lg prod-lg" style={{ padding: '8px 17px 0' }}><span><i style={{ background: 'var(--color-green-soft)', border: '1px solid var(--color-mint)' }} />Planned</span><span><i style={{ background: 'var(--color-green)' }} />Actual</span><span><span className="statepill final">%</span> Achievement</span></div>
      <div className="hbar" ref={ref}>
        {!rows.length ? <div className="empty-state">No orders for this selection</div> : (
          <svg width={W} height={rows.length * rowH} role="img" aria-label="Planned versus actual by product">
            {rows.map((r, i) => {
              const a = r.plan ? r.act / r.plan * 100 : null;
              return (
                <Row key={r.m} r={r} y={i * rowH} rowH={rowH} onPick={openProduct} label={`${r.d}: planned ${fQtyU(r.plan, u)}, actual ${fQtyU(r.act, u)}, achievement ${fPct(a, 0)} – open its orders`}>
                  <title>{`${r.d} – planned ${fQtyU(r.plan, u)} · actual ${fQtyU(r.act, u)} · variance ${fQtyU(r.act - r.plan, u)} · achievement ${fPct(a)}`}</title>
                  <text x={labW - 10} y={rowH / 2 + 4} textAnchor="end" fontSize="11.5" fill="var(--color-tx)">{short(r.d)}</text>
                  <rect className="bx" x={labW} y="7" width={Math.max(1, r.plan / mx * bw)} height="12" rx="2" fill="var(--color-green-soft)" stroke="var(--color-mint)" strokeWidth=".8" />
                  <rect className="bx" x={labW} y="21" width={Math.max(r.act > 0 ? 1 : 0, r.act / mx * bw)} height="12" rx="2" fill={r.ch === 'B2C' ? CH_COLOR.B2C : CH_COLOR.B2B} />
                  <text x={W - 2} y={rowH / 2 + 4} textAnchor="end" fontSize="11.5" fontWeight="700" fill={TONE[achTone(a)]}>{a == null ? '–' : a.toFixed(0) + '%'}</text>
                </Row>);
            })}
          </svg>)}
      </div>
    </div>
  );
}
