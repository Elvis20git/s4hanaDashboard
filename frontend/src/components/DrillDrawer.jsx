import { Fragment, useEffect, useRef } from 'react';
import { useDrill, closeDrill } from '../state/drill.js';
import { gotoCrumb, drillCardHtml } from '../state/drillViews.js';
import { useAnimCard } from '../hooks/useAnimCard.js';
import { usePermissions } from '../auth/auth.js';
import { isActivation } from '../lib/treeTable.js';

/** The drill-down drawer (levels 1–6): header with stats and the shared margin card, breadcrumb, filter, CSV export and the body.
    The levels themselves are the source's functions (state/drillViews.js); they fill a view object that this component renders. */
export function DrillDrawer() {
  const dr = useDrill();
  const { canExport } = usePermissions();
  const v = dr.view || { title: '', eyebrow: 'Underlying detail', grain: '', stats: [], card: null, crumb: [], body: '', count: '', on: [], exportRows: [], exportName: 'export' };
  const drillRef = useRef(null), cardRef = useRef(null), bodyRef = useRef(null), searchRef = useRef(null);

  // on open, move focus into the panel itself (the source's showPanel)
  useEffect(() => { if (dr.open && drillRef.current) drillRef.current.focus(); }, [dr.open, dr.token]);
  // Escape closes the drawer
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') closeDrill(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const cardHtml = v.card ? drillCardHtml(v.card) : '';
  useAnimCard(cardRef, [cardHtml, dr.token]);

  // the per-row click wiring the source attached to elements, applied by delegation
  const onBodyClick = e => {
    for (const { sel, fn } of v.on) {
      const el = e.target.closest(sel);
      if (el && bodyRef.current.contains(el)) { fn(el); return; }
    }
  };
  const onSearch = e => {
    const t = e.target.value.toLowerCase();
    [...bodyRef.current.querySelectorAll('.doc, .monthrow, tbody tr')].forEach(el => {
      if (el.hasAttribute('data-keep')) return;           // total rows of the Production levels stay visible while filtering
      el.style.display = el.textContent.toLowerCase().includes(t) ? '' : 'none';
    });
  };
  // a view can ask for a fresh filter box (Production levels); Sales views never set it, so Sales is unchanged
  useEffect(() => { if (v.resetFilter && searchRef.current) searchRef.current.value = ''; }, [dr.token]);   // eslint-disable-line react-hooks/exhaustive-deps
  // keyboard: Enter / Space on a row or toggle marked as a button does what a click does
  const onBodyKey = e => {
    if (e.target instanceof HTMLElement && isActivation(e.key, e.target.matches('[role="button"][data-act], [role="button"][data-tt-toggle]'))) {
      e.preventDefault();
      e.target.click();
    }
  };
  const onCrumb = v.onCrumb || gotoCrumb;
  const onExport = () => {
    const rows = v.exportRows || [];
    if (!rows.length) return;
    const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const hdr = k => ({ cogm: 'vc', cogmUsd: 'vcUsd' }[k] || k);
    const csv = keys.map(hdr).join(',') + '\n' + rows.map(r => keys.map(k => {
      const x = r[k]; if (x == null) return 'N/A';
      return typeof x === 'string' && /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
    }).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (v.exportName || 'export').replace(/[^a-z0-9]/gi, '_') + '.csv';
    a.click(); URL.revokeObjectURL(a.href);
  };

  const label = c => (c.mono ? <span className="mono">{c.label}</span> : c.label);
  return (
    <>
      <div className={'scrim' + (dr.open ? ' show' : '')} id="scrim" onClick={closeDrill} />
      <aside className={['drill', dr.open && 'show', dr.wide && 'wide'].filter(Boolean).join(' ')} id="drill" ref={drillRef}
        aria-hidden={dr.open ? 'false' : 'true'} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Underlying detail">
        {v.refHeader ? (
          /* the Production dashboard's drawer title (reference: aif-production-dashboard_version_3.html): the drill path above, then the title with a
             small subtitle on the left and a rounded close button on the right; the figures stay below the title */
          <div className="drill-h ref">
            <nav className="crumbs" id="dCrumbs" aria-label="Drill-down path">
              {v.crumb.length > 1 ? v.crumb.map((c, i) => (
                <Fragment key={i}>
                  {i < v.crumb.length - 1 ? <><button type="button" className="crumb-step" data-i={i} onClick={() => onCrumb(i)}>{label(c)}</button> ›</> : <span>{label(c)}</span>}
                </Fragment>
              )) : null}
            </nav>
            <div className="dtop">
              <div className="dtitle"><h3 id="dTitle">{v.title}</h3><p id="dSub" dangerouslySetInnerHTML={{ __html: v.grain || '' }} /></div>
              <div className="dact">
                {v.checks && v.checks.length ? (() => {
                  const bad = v.checks.filter(c => !c.ok).length;
                  return (
                    <div className={'dotwrap ' + (bad ? 'warn' : 'ok')} id="reconDot" tabIndex={0} role="img"
                      aria-label={bad ? `${bad} reconciliation check${bad === 1 ? '' : 's'} failed` : 'All figures reconcile'}>
                      <i className="sdot" />
                      <div className="tip">{v.checks.map((c, i) => <Fragment key={i}>{i ? <div className="tipsep" /> : null}<div className={'rc' + (c.ok ? '' : ' fail')} dangerouslySetInnerHTML={{ __html: (c.ok ? '✓ ' : '✕ ') + c.html }} /></Fragment>)}</div>
                    </div>
                  );
                })() : null}
                <button type="button" className="iconbtn" id="dClose" aria-label="Close" onClick={closeDrill}>×</button>
              </div>
            </div>
            {v.stats.length ? (
              <div className="drill-stats" id="dStats">
                {v.stats.map((c, i) => <div className="s" key={i}><div className="l">{c[0]}</div><div className="v num">{c[1]}</div></div>)}
              </div>
            ) : null}
          </div>
        ) : (<>
        <div className="drill-h">
          <div className="top"><div className="eyebrow" id="dEyebrow">{v.eyebrow}</div><button className="close" id="dClose" aria-label="Close" onClick={closeDrill}>✕</button></div>
          <div className="hd-cols">
            <div className="hd-left">
              <h3 id="dTitle">{v.title}</h3>
              <div className="drill-stats" id="dStats">
                {v.stats.map((c, i) => <div className="s" key={i}><div className="l">{c[0]}</div><div className="v num">{c[1]}</div></div>)}
              </div>
              <div className="grain" id="dGrain" style={{ display: v.grain ? 'inline-flex' : 'none' }} dangerouslySetInnerHTML={{ __html: v.grain }} />
            </div>
            <div className="drill-card" id="dCard" ref={cardRef} hidden={!v.card} dangerouslySetInnerHTML={{ __html: cardHtml }} />
          </div>
        </div>
        <div className="crumb" id="dCrumb">
          {v.crumb.map((c, i) => (
            <Fragment key={i}>
              {i > 0 ? ' › ' : null}
              {i === v.crumb.length - 1 ? <b>{label(c)}</b> : <span className="step" data-i={i} role="button" tabIndex={0} onClick={() => onCrumb(i)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCrumb(i); } }}>{label(c)}</span>}
            </Fragment>
          ))}
        </div>
        </>)}
        <div className="drill-tools" id="dTools">
          <div className="search">🔎<input id="dSearch" placeholder="Filter…" ref={searchRef} onChange={onSearch} /></div>
          {canExport ? <button className="btn" id="dExport" onClick={onExport}>Export CSV</button> : null}
        </div>
        <div className="drill-count" id="dCount">{v.count}</div>
        <div className="drill-body" id="dBody" ref={bodyRef} onClick={onBodyClick} onKeyDown={onBodyKey} dangerouslySetInnerHTML={{ __html: v.body }} />
      </aside>
    </>
  );
}
