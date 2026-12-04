/* Production module state — a small external store (same pattern as store.js / drill.js). The server computes every figure; this holds
   the user's selection (period, channel, filters, unit, chart switches) and the last payload. */
import { useSyncExternalStore } from 'react';
import { api } from './store.js';
import { buildQuery, pickMonth, presetWindow, ymWindow } from '../lib/productionView.js';

const DEF = { scope: 'fg', product: 'all', category: 'all', status: 'all', order: '' };
let state = {
  data: null, periods: null, error: null, loading: false,
  kind: 'ytd', from: null, to: null, year: null, month: 'all', ...DEF,
  unit: 'MT', trendM: 'qty', trendC: 'per', trendG: 'auto', prodM: 'qty',
};
const subs = new Set();
export const getProd = () => state;
export const setProd = patch => { state = { ...state, ...patch }; subs.forEach(f => f()); };
export const useProd = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, getProd);

/** "Today" for the presets is the last REPORTED day: the last day of the latest closed period (the prototype uses its "data through" date). */
export const reportedThrough = (d = state.data) =>
  (d && ((d.window && d.window.windowEnd) || (d.meta && d.meta.asOf))) || null;
export const dataStart = (d = state.data) => (d && d.meta ? d.meta.from : null);

export async function loadProduction() {
  setProd({ loading: true });
  try {
    let data = await api('/api/production/data?' + buildQuery(state));
    // Validate the response has the expected production payload shape; surface a helpful message if not.
    if (!data || !data.meta) {
      const keys = data && typeof data === 'object' ? Object.keys(data).join(', ') : String(data);
      throw new Error((data && data.error) || `Production data not available yet — response: {${keys}}. The backend may still be loading; try again in a moment.`);
    }
    // first load: nothing selected yet — default to "Year to date" (as the prototype does), then fetch that window
    if (!state.from || !state.to) {
      const rt = reportedThrough(data), ds = dataStart(data);
      if (rt) {
        const w = presetWindow(state.kind, rt, ds || rt);
        state = { ...state, ...w, year: w.to.slice(0, 4) };
        data = await api('/api/production/data?' + buildQuery(state));
      }
    }
    const periods = await api('/api/production/periods').catch(() => null);
    setProd({ data, periods, error: null, loading: false });
  } catch (e) {
    setProd({ error: e.message, loading: false });
  }
}

const reload = patch => { setProd(patch); return loadProduction(); };
/** A preset button (Today … All data). */
export const setProdKind = kind => {
  const rt = reportedThrough(), ds = dataStart();
  if (!rt) return;
  reload({ kind, ...presetWindow(kind, rt, ds || rt), year: rt.slice(0, 4), month: 'all' });
};
/** Year / Month selectors. */
export const setProdYM = (year, month) => reload({ kind: 'ym', year, month, ...ymWindow(year, month) });
/** The FROM / TO month pickers (as in Sales). */
export const setProdMonth = (which, ym) => reload({ kind: 'custom', ...pickMonth(state, which, ym) });
export const setProdRange = (from, to) => reload({ kind: 'custom', from: from <= to ? from : to, to: from <= to ? to : from });
export const setProdFilter = patch => reload(patch);
export const resetProdFilters = () => {
  const rt = reportedThrough(), ds = dataStart();
  if (!rt) return reload({ ...DEF, kind: 'ytd' });
  reload({ ...DEF, kind: 'ytd', ...presetWindow('ytd', rt, ds || rt), year: rt.slice(0, 4), month: 'all' });
};
/** Display-only switches: no new request except the chart granularity (the server buckets). */
export const setProdView = patch => (patch.trendG ? reload(patch) : setProd(patch));
