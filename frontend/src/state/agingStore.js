/* AR / AP aging module state — a small external store (same pattern as invStore.js). The server computes every figure for one key date, one
   currency and one set of filters; this holds that selection and the last payload. Searching and sorting inside a table is presentation only. */
import { useSyncExternalStore } from 'react';
import { api } from './store.js';
import { FILTERS0, queryOf } from '../lib/agingView.js';

let state = {
  data: null, error: null, notAvailable: false, loading: false, dateError: null,
  key: null,                         // null = today (Kigali): the server decides what "today" is
  cur: 'usd', filters: { ...FILTERS0 }, tab: 'overview',
  q: { AR: '', AP: '', tx: '' }, sort: { AR: { k: 'total', dir: -1 }, AP: { k: 'total', dir: -1 }, tx: { k: 'amt', dir: -1 } }, open: [], lim: { tx: 150 },
  glRec: null, glRecError: null, glRecLoading: false,
};
const subs = new Set();
export const getAging = () => state;
export const setAging = patch => { state = { ...state, ...patch }; subs.forEach(f => f()); };
export const useAging = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, getAging);

let seq = 0;
/** Read the page for the current selection. A stale answer (an older request finishing late) is dropped. */
export async function loadAging(patch = {}) {
  if (Object.keys(patch).length) setAging(patch);
  const my = ++seq, { key, cur, filters } = state;
  setAging({ loading: true });
  try {
    const data = await api('/api/aging/data?' + queryOf({ key, cur, filters }));
    if (my !== seq) return;
    setAging({ data, error: null, notAvailable: false, dateError: null, loading: false });
  } catch (e) {
    if (my !== seq) return;
    if (e.code === 'NOT_AVAILABLE') setAging({ notAvailable: true, error: null, loading: false });
    else if (e.status === 400 && state.data) setAging({ dateError: e.message, loading: false });
    else setAging({ error: e.message, loading: false });
  }
}
export const setKey = key => loadAging({ key: key || null, open: [] });
export const setCur = cur => loadAging({ cur });
export const setFilters = patch => loadAging({ filters: { ...state.filters, ...patch }, lim: { tx: 150 } });
export const resetFilters = () => loadAging({ filters: { ...FILTERS0 }, lim: { tx: 150 } });
export const setTab = tab => setAging({ tab });
export const setSearch = (k, v) => setAging({ q: { ...state.q, [k]: v }, ...(k === 'tx' ? { lim: { tx: 150 } } : {}) });
export const setSort = (t, k, defDir = 1) => {
  const cur = state.sort[t];
  setAging({ sort: { ...state.sort, [t]: cur.k === k ? { k, dir: -cur.dir } : { k, dir: defDir } } });
};
export const toggleOpen = id => setAging({ open: state.open.includes(id) ? state.open.filter(x => x !== id) : [...state.open, id] });
export const moreTx = () => setAging({ lim: { tx: state.lim.tx + 150 } });

/** Re-read SAP now (a POST the server guards like every other aging route), then reload the page. */
export async function refreshAging() {
  setAging({ loading: true });
  try { await api('/api/aging/refresh', { method: 'POST', body: '{}' }); } catch (e) { setAging({ dateError: e.message }); }
  return loadAging();
}
export async function loadGlRec() {
  setAging({ glRecLoading: true, glRecError: null });
  try { setAging({ glRec: await api('/api/aging/gl-reconciliation' + (state.data ? '?key=' + state.data.meta.keyDate : '')), glRecLoading: false }); }
  catch (e) { setAging({ glRecError: e.message, glRecLoading: false }); }
}
/** The workbook of the current selection (the server refuses it to a user who may not export). */
export async function downloadXlsx() {
  const { key, cur, filters, data } = state;
  const res = await fetch('/api/aging/export.xlsx?' + queryOf({ key: key || (data && data.meta.keyDate), cur, filters }), { credentials: 'same-origin', headers: { 'X-AIF-Client': 'web' } });
  if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.error || b.message || `HTTP ${res.status}`); }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await res.blob());
  a.download = `AIF AR-AP aging ${(data && data.meta.keyDate) || ''} ${cur.toUpperCase()}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
