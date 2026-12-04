import { useEffect } from 'react';
import { useAppState, isLoading } from '../../state/store.js';
import { useProd, loadProduction } from '../../state/prodStore.js';
import { openOrders, openProducts } from '../../state/prodDrill.js';
import { CH_COLOR, heroHeadline, heroTiles, windowLabel } from '../../lib/productionView.js';
import { HelpIcon } from '../HelpIcon.jsx';
import { ProdHeader } from './ProdHeader.jsx';
import { ProdTrend } from './ProdTrend.jsx';
import { ProdSku, ProdStatus } from './ProdTables.jsx';
import { ProdByProduct, ProdPlanVsActual } from './ProdCharts.jsx';
import { ProdRegister } from './ProdRegister.jsx';
import '../../styles/production.css';

const SCOPE_LABEL = { fg: 'Finished goods produced · B2B + B2C', B2B: 'B2B production', B2C: 'B2C production' };

export function Hero({ d }) {
  const s = useProd(), u = s.unit, per = d.hero.latestMonth, k = per.figures, head = heroHeadline(d, u);
  const tiles = heroTiles(d, u), lab = per.text, range = windowLabel(s.kind, s.from, s.to, s.year);
  const open = tile => {
    if (tile === 'plan') openOrders({ title: 'Planned production', sub: `${lab} · orders by basic finish date`, ids: k.ids.plan, kind: 'plan', expect: { kind: 'plan', v: k.plan, label: 'Planned production' } });
    else if (tile === 'val') openProducts({ title: 'Actual production cost by product', sub: lab });
    else if (tile === 'ord') openOrders({ title: 'Process orders', sub: lab, ids: k.ids.orders, kind: 'count', expect: { kind: 'count', v: k.orders, label: 'Process orders' } });
    else openProducts({ title: 'Production achievement by product', sub: lab, focus: 'ach' });
  };
  const line = (x, i) => (x.tone === 'chan'
    ? <div className={'s' + (x.small ? ' sm' : '')} key={i}>{x.parts.map(p => <span key={p.c} className="chn"><i style={{ background: CH_COLOR[p.c] }} />{p.c} <b>{p.v}</b></span>)}</div>
    : <div className={'s ' + x.tone} key={i}>{x.tone === 'up' ? '▲ ' : x.tone === 'down' ? '▼ ' : ''}{x.text}</div>);
  return (
    <section className="hero prod-hero rise" aria-label="Headline figures">
      <div className="prod-hero-in">
        <div className="prod-hero-top">
          <div>
            <div className="eyebrow">{SCOPE_LABEL[s.scope]} · {range}</div>
            <button type="button" className="prod-big num" onClick={() => head.ids.length && openOrders({ title: 'Actual production', sub: `${range} · orders with output in the reported period`, ids: head.ids, kind: 'act', expect: { kind: 'act', v: head.actKg, label: 'Actual production' } })}
              aria-label={`Actual production, ${range}: ${head.value} ${u} – open the orders behind it`}>{head.value}<small>{u}</small></button>
            <div className="prod-badges">
              {head.pill ? <span className={'prod-mom ' + head.pill.tone}>{head.pill.text}</span> : null}
              <span className="asof">{head.dateLine}{head.closedOnly ? ' (closed periods only)' : ''}</span>
            </div>
          </div>
          {s.scope === 'fg' ? (
            <div className="prod-split">{head.split.map(x => <div key={x.c}><i style={{ background: CH_COLOR[x.c] }} />{x.c}<b className="num">{x.value}<small>{u}</small></b></div>)}</div>
          ) : null}
        </div>
        <div className="prod-tiles">
          {tiles.map(t => (
            <button key={t.k} type="button" className="prod-tile" onClick={() => open(t.k)} aria-label={`${t.label} – open the figures behind it`}>
              <div className="l"><span>{t.label}</span><span aria-hidden="true">›</span></div>
              {t.side ? (
                <div className="vrow">
                  <div className="v num">{t.value}{t.unit ? <small>{t.unit}</small> : null}</div>
                  <div className="side">
                    <div className="cap">{t.side.label}</div>
                    <div className="v num">{t.side.value}<small>{t.side.unit}</small></div>
                    <div className="s sm">{t.side.parts.map(p => <span key={p.c} className="chn"><i style={{ background: CH_COLOR[p.c] }} />{p.c} <b>{p.v}</b></span>)}</div>
                  </div>
                </div>
              ) : <div className="v num">{t.value}{t.unit ? <small>{t.unit}</small> : null}</div>}
              {t.bar != null ? <div className="bar" aria-hidden="true"><i style={{ width: Math.min(t.bar, 100) + '%' }} /></div> : null}
              {t.sub.filter(Boolean).map((x, i) => (typeof x === 'string' ? <div className="s" key={i}>{x}</div> : line(x, i)))}
              {t.warn ? <div className="s warn">⚠ {t.warn}</div> : null}
            </button>))}
        </div>
      </div>
    </section>
  );
}

const Level = ({ n, children, src }) => <div className="level rise"><span className="n">{n}</span><span className="t">{children}</span>{src ? <span className="src">{src}</span> : null}<span className="ln" /></div>;

/** The Production page. Everything shown is computed by /api/production/data; closed periods only are reported. */
export function Production() {
  const st = useAppState(), s = useProd(), d = s.data;
  const on = st.page === 'production';
  const stamp = st.status && st.status.sources.production && st.status.sources.production.lastRefresh;
  const busy = isLoading(st);
  // load once the page is first opened, and again whenever the server finished a (re)load
  useEffect(() => { if (on && !busy) loadProduction(); }, [on, busy, stamp]);
  return (
    <section className={'page' + (on ? ' on' : '')} id="page-production" aria-label="Production">
      <ProdHeader />
      {!d && s.error ? <div className="cbox error-state" role="alert">Production data unavailable. {s.error} <span className="mut">Details are on the red status dot above.</span></div> : null}
      {!d && !s.error ? <div className="cbox empty-state" role="status">{s.loading || busy ? 'Loading production data…' : 'Production data has not been loaded yet.'}</div> : null}
      {d ? (
        <>
          {d.hero ? (
            <>
              <Hero d={d} />
              <Level n="1" src="SAP">Production by period</Level>
              <ProdTrend />
              <Level n="2">Break down a number</Level>
              <ProdSku />
              {/* the same separator line and spacing as between two sections (.level), without a number or title */}
              <div className="level rise" aria-hidden="true"><span className="ln" /></div>
              <ProdStatus />
              <Level n="3">Product performance</Level>
              <div className="prod-two"><ProdByProduct /><ProdPlanVsActual /></div>
            </>
          ) : d.kpi ? (
            <div className="cbox error-state" role="alert">The API server is running an older version of the Production module (it has no year-to-date headline block). Restart the API (<code>npm run dev:api</code>) and reload this page.</div>
          ) : <div className="cbox empty-state" role="status">No closed period in the selected range yet. Pick an earlier range, or wait for month-end close.</div>}
          <Level n="4">Process orders</Level>
          <ProdRegister />
          <p className="qnote prod-foot">Actual production cost is the cost posted on the process orders in SAP (USD), not sales value. Cost per MT uses only the orders that have a cost.
            <HelpIcon title="Production figures" body="Planned = order quantity by basic finish date. Actual = delivered quantity by actual delivery date (basic finish date if none). Achievement = actual ÷ planned. Open = planned − delivered on orders not technically complete. Closed periods only; orders technically complete with no output are not counted as plan." label="ⓘ" ariaLabel="How production figures are calculated" />
            {' '}{d.meta.counts ? `${d.meta.counts.orders} orders loaded (${d.meta.counts.excluded} grain orders excluded).` : ''}</p>
        </>
      ) : null}
    </section>
  );
}
