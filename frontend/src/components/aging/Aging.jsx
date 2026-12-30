import { useEffect, useRef } from 'react';
import { MenuButton } from '../MenuButton.jsx';
import { usePhone } from '../../hooks/usePhone.js';
import { useAppState, isLoading } from '../../state/store.js';
import { usePermissions } from '../../auth/auth.js';
import { useAging, loadAging, setKey, setCur, refreshAging, downloadXlsx } from '../../state/agingStore.js';
import { APP_NAME } from '../../lib/modules.js';
import { fStamp, presets } from '../../lib/agingView.js';
import { TEMPLATE } from './agingTemplate.js';
import { createAging } from './agingEngine.js';
import css from '../../styles/aging.css?inline';

/** The AR & AP aging page is drawn inside a shadow root, so the reference stylesheet (whose class names, such as .tile, .chart and .hero, are also used by the rest of
 *  the app) neither leaks into the other pages nor receives their styles. The light/dark theme of the app is mirrored on the wrapper inside it. */
const themeOf = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

/** The AR & AP aging page. The look, the tabs, the charts and the tables are those of the reference dashboard (agingEngine.js, agingTemplate.js and
 *  aging.css come from it). The server computes the open items for one key date and one currency; filtering, sorting and the drill-down happen in the page. */
export function Aging() {
  const st = useAppState(), s = useAging(), d = s.data, on = st.page === 'ar-ap-aging', busy = isLoading(st), phone = usePhone();
  const { canExport } = usePermissions();
  const host = useRef(null), eng = useRef(null);

  useEffect(() => { document.title = on ? `AR & AP aging · ${APP_NAME}` : document.title; }, [on]);
  useEffect(() => { if (on && !busy && !d && !s.loading && !s.error && !s.notAvailable) loadAging(); }, [on, busy]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the server may be reading SAP in the background: pick the new figures up when it is done
  const refreshing = !!(d && d.meta.refreshing);
  useEffect(() => { if (!on || !refreshing) return undefined; const t = setTimeout(() => loadAging(), 8000); return () => clearTimeout(t); }, [on, refreshing, d]);

  // the reference markup is mounted once; the engine then draws everything inside it
  useEffect(() => {
    const sr = host.current.shadowRoot || host.current.attachShadow({ mode: 'open' });
    sr.innerHTML = `<style>${css}</style><div class="agr-theme" data-theme="${themeOf()}"><div class="agr">${TEMPLATE}</div></div>`;
    const hooks = { monthEnds: [], onKey: k => setKey(k), onCur: c => setCur(c), onRefresh: () => refreshAging(), onExport: () => downloadXlsx().catch(e => window.alert('Export failed. ' + e.message)) };
    const e = createAging(sr.querySelector('.agr'), hooks);
    e.hooks = hooks; eng.current = e;
    // the colours of the charts are read from the stylesheet, so they are read again when the light/dark theme changes
    const wrap = sr.querySelector('.agr-theme');
    const mo = new MutationObserver(() => { wrap.dataset.theme = themeOf(); e.recolor(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { mo.disconnect(); e.destroy(); eng.current = null; };
  }, []);
  useEffect(() => {
    const e = eng.current; if (!e || !d) return;
    e.hooks.monthEnds = presets(d.meta.today, d.meta.first).filter(p => p.k !== 'today').map(p => p.date);
    e.load(d);
  }, [d]);
  useEffect(() => { const e = eng.current; if (e) e.canExport(canExport); }, [canExport]);
  useEffect(() => { const e = eng.current; if (e) e.setBusy(s.loading); }, [s.loading]);

  return (
    <section className={'page' + (on ? ' on' : '')} id="page-ar-ap-aging" aria-label="AR and AP aging">
      {phone ? <div className="agr-menu"><MenuButton /></div> : null}
      {s.notAvailable ? (
        <div className="cbox empty-state ag-na" role="status"><b>Not available from SAP yet</b><br />The open-items view (YY1_AIF_OPEN_ITEMS_CDS) is not answering. This page shows its figures as soon as SAP exposes it.</div>
      ) : null}
      {!d && s.error ? <div className="cbox error-state" role="alert">AR &amp; AP aging data unavailable. {s.error}</div> : null}
      {!d && !s.error && !s.notAvailable ? <div className="cbox empty-state" role="status">{s.loading || busy ? 'Reading the open items from SAP…' : 'AR & AP aging data has not been loaded yet.'}</div> : null}
      {d && d.meta.readError ? <div className="cbox error-state" role="alert">The live SAP read failed, so the last read ({fStamp(d.meta.readAt)}) is shown. {d.meta.readError}</div> : null}
      {s.dateError ? <div className="cbox error-state" role="alert">{s.dateError}</div> : null}
      <div ref={host} className="agr-host" style={d ? undefined : { display: 'none' }} aria-busy={s.loading} />
    </section>
  );
}
