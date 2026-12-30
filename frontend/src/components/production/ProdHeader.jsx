import { useEffect } from 'react';
import { MenuButton } from '../MenuButton.jsx';
import { FilterSheet } from '../FilterSheet.jsx';
import { usePhone } from '../../hooks/usePhone.js';
import { APP_NAME } from '../../lib/modules.js';
import { canOpenDataManagement } from '../../lib/copy.js';
import { periodsPopover } from '../../lib/periodsView.js';
import { MOF } from '../../lib/format.js';
import { PERIOD_KINDS, buildProdCompliance, buildProdStatus, fDate, fDateTime, monthOptions, windowLabel, ymLabel } from '../../lib/productionView.js';
import { useAppState } from '../../state/store.js';
import { useProd, reportedThrough, dataStart, setProdKind, setProdMonth, setProdYM, setProdRange, setProdFilter, resetProdFilters, setProdView } from '../../state/prodStore.js';

const SCOPES = [['fg', 'B2B + B2C', 'All finished goods'], ['B2B', 'B2B', 'Institutional, government and tender products'], ['B2C', 'B2C', 'Commercial infant and mother']];
const STATUSES = [['all', 'All statuses'], ['TECO', 'Technically complete'], ['REL', 'Released'], ['CRTD', 'Created']];

/** The Production header – one card, as in the reference dashboard: title, channel, period presets, "Data through" pill and the two
    status dots on the first row; Year / Month / From / To / Product / Category / Status / Process order / Unit / Reset below; chips for
    the active filters. Presets are relative to the last REPORTED day (the last day of the latest closed period). */
export function ProdHeader() {
  const st = useAppState(), s = useProd(), d = s.data, phone = usePhone();
  useEffect(() => { document.title = `Production · ${APP_NAME}`; }, []);
  const through = reportedThrough(d), start = dataStart(d), today = d ? d.meta.asOf : undefined;
  const years = d ? Array.from({ length: +today.slice(0, 4) - +start.slice(0, 4) + 1 }, (_, i) => String(+start.slice(0, 4) + i)) : [];
  const prods = d ? d.meta.products.filter(p => s.scope === 'fg' || p.ch === s.scope) : [];
  const pp = periodsPopover(s.periods), canLink = canOpenDataManagement(st.status);
  const dots = buildProdStatus(d, s.error, s.unit, canLink);
  const comp = buildProdCompliance(d, s.unit);
  const refreshed = fDateTime(d && d.load && d.load.lastRefresh);
  // FROM / TO month pickers, as in Sales: every month of the data, months that are not closed yet marked "(open)"
  const months = d && d.window ? monthOptions(d.window.firstMonth, d.window.currentMonth) : [];
  const notClosed = new Set(((s.periods && s.periods.rows) || []).filter(r => r.closeStatus !== 'Closed').map(r => r.period));
  const monthOpts = months.map(m => <option key={m} value={m}>{ymLabel(m)}{notClosed.has(m) ? ' (open)' : ''}</option>);
  const dotProps = o => (o
    ? { style: { display: 'inline-flex' }, 'data-help-title': o.title, 'data-help-body': o.body, 'data-help-wide': '1', 'aria-label': o.label,
      ...(o.links.length ? { 'data-help-links': JSON.stringify(o.links) } : {}) }
    : { style: { display: 'none' } });
  const chips = [];
  if (s.scope !== 'fg') chips.push(['Channel: ' + s.scope, () => setProdFilter({ scope: 'fg', product: 'all' })]);
  if (s.product !== 'all') chips.push(['Product: ' + ((d && d.meta.products.find(p => p.m === s.product)) || {}).d, () => setProdFilter({ product: 'all' })]);
  if (s.category !== 'all') chips.push(['Category: ' + s.category, () => setProdFilter({ category: 'all' })]);
  if (s.status !== 'all') chips.push(['Status: ' + (STATUSES.find(x => x[0] === s.status) || [])[1], () => setProdFilter({ status: 'all' })]);
  if (s.order) chips.push(['Order contains ' + s.order, () => setProdFilter({ order: '' })]);
  if (d && s.kind !== 'ytd') chips.push(['Period: ' + windowLabel(s.kind, s.from, s.to, s.year), () => setProdKind('ytd')]);
  const topR = (
        <div className="prod-top-r">
          <div className="seg" role="group" aria-label="Channel">
            {SCOPES.map(([v, l, t]) => <button key={v} type="button" title={t} className={s.scope === v ? 'on' : ''} aria-pressed={s.scope === v} onClick={() => setProdFilter({ scope: v, product: 'all' })}>{l}</button>)}
          </div>
          <div className="seg" role="group" aria-label="Reporting period">
            {PERIOD_KINDS.map(([v, l]) => <button key={v} type="button" className={s.kind === v ? 'on' : ''} aria-pressed={s.kind === v} disabled={!d} onClick={() => setProdKind(v)}>{l}</button>)}
          </div>
          <div className="fromto">
            <span className="lbl">FROM</span>
            <select className="sel" id="fromSel" aria-label="From month" value={s.from ? s.from.slice(0, 7) : ''} disabled={!d} onChange={e => setProdMonth('from', e.target.value)}>{monthOpts}</select>
            <span className="arrow">→</span>
            <span className="lbl">TO</span>
            <select className="sel" id="toSel" aria-label="To month" value={s.to ? s.to.slice(0, 7) : ''} disabled={!d} onChange={e => setProdMonth('to', e.target.value)}>{monthOpts}</select>
          </div>
          <button type="button" className="pill pill-btn" id="dataThroughPill" aria-haspopup="dialog" aria-expanded="false"
            {...(pp ? { 'data-help-title': pp.title, 'data-help-body': pp.body, 'data-help-wide': '1',
              ...(canLink ? { 'data-help-links': JSON.stringify([{ label: 'Open the full Periods panel', act: 'periods' }]) } : {}) } : { disabled: true })}>
            <span className="live" />Data through <b id="dataThroughVal">{through ? fDate(through) : '–'}</b>
          </button>
          <button type="button" className={'dotwrap ' + (comp ? comp.tone : 'warn')} id="complianceDot" aria-haspopup="dialog" aria-expanded="false" {...dotProps(comp)}><i className="sdot" /></button>
          <button type="button" className="dotwrap warn" id="warnDot" aria-haspopup="dialog" aria-expanded="false" {...dotProps(dots.warn)}><i className="sdot" /></button>
          <button type="button" className="dotwrap bad" id="errDot" aria-haspopup="dialog" aria-expanded="false" {...dotProps(dots.err)}><i className="sdot" /></button>
        </div>
  );
  const filt = (
      <div className="prod-filters" role="region" aria-label="Filters">
        <label className="prod-f"><span className="lbl">Year</span>
          <select className="sel" value={s.year || ''} disabled={!d} onChange={e => setProdYM(e.target.value, s.kind === 'ym' ? s.month : 'all')}>{years.map(y => <option key={y}>{y}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Month</span>
          <select className="sel" value={s.kind === 'ym' ? s.month : 'all'} disabled={!d} onChange={e => setProdYM(s.year || years.at(-1), e.target.value)}>
            <option value="all">All months</option>{MOF.map((m, i) => <option key={m} value={String(i)}>{m}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">From</span>
          <input className="sel" type="date" value={s.from || ''} min={start} max={today} disabled={!d} onChange={e => e.target.value && setProdRange(e.target.value, s.to)} /></label>
        <label className="prod-f"><span className="lbl">To</span>
          <input className="sel" type="date" value={s.to || ''} min={start} max={today} disabled={!d} onChange={e => e.target.value && setProdRange(s.from, e.target.value)} /></label>
        <label className="prod-f"><span className="lbl">Product</span>
          <select className="sel" value={s.product} onChange={e => setProdFilter({ product: e.target.value })}><option value="all">All products</option>{prods.map(p => <option key={p.m} value={p.m}>{p.d}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Category</span>
          <select className="sel" value={s.category} onChange={e => setProdFilter({ category: e.target.value })}><option value="all">All categories</option>{(d ? d.meta.categories : []).map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Status</span>
          <select className="sel" value={s.status} onChange={e => setProdFilter({ status: e.target.value })}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="prod-f"><span className="lbl">Process order</span>
          <input className="sel" inputMode="numeric" placeholder="e.g. 1000451" autoComplete="off" value={s.order} onChange={e => setProdFilter({ order: e.target.value.trim() })} /></label>
        <div className="prod-f"><span className="lbl">Unit</span>
          <div className="seg sm" role="group" aria-label="Unit">{['MT', 'KG'].map(v => <button key={v} type="button" className={s.unit === v ? 'on' : ''} aria-pressed={s.unit === v} onClick={() => setProdView({ unit: v })}>{v}</button>)}</div></div>
        <button type="button" className="btn" onClick={resetProdFilters} disabled={!d}>Reset filters</button>
      </div>
  );
  const sheetSummary = d ? windowLabel(s.kind, s.from, s.to, s.year) : '';
  return (
    <header className="cbox prod-top" id="topBar">
      {refreshed ? <div className="refresh-stamp" title="When the production data was last read from SAP">Last refresh <b>{refreshed}</b></div> : null}
      <div className="prod-top-row">
        <div className="prod-title">
          <div className="prod-title-h"><MenuButton /><h2 id="barTitle">Production</h2></div>
          <div className="sub">Volume, plan achievement and actual production cost from S/4HANA · finished goods</div>
        </div>
        {phone ? <FilterSheet summary={sheetSummary} count={chips.length} onReset={resetProdFilters} title="Filters">{topR}{filt}</FilterSheet> : topR}
      </div>
      {phone ? null : filt}
      {chips.length ? <div className="prod-chips" aria-live="polite">{chips.map(([t, rm]) => <span key={t} className="prod-chip">{t}<button type="button" aria-label={`Remove filter ${t}`} onClick={rm}>×</button></span>)}</div> : null}
    </header>
  );
}
