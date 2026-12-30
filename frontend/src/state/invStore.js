/* Inventory module state — a small external store (same pattern as prodStore.js). The server computes every figure for one reporting
   date; this holds the user's selection (date, currency, table filters) and the last payload. Filtering is presentation only. */
import { useSyncExternalStore } from 'react';
import { api } from './store.js';

const FILT = { cat: 'all', grp: 'all', loc: 'all', plant: 'all', q: '' };
let state = { data: null, error: null, dateError: null, loading: false, transit: null, transitError: null, want: null, asof: null, cur: 'usd', ...FILT, open: [], lim: {} };
const subs = new Set();
export const getInv = () => state;
export const setInv = patch => { state = { ...state, ...patch }; subs.forEach(f => f()); };
export const useInv = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, getInv);

/** `want` = the day asked for (YYYY-MM-DD) or null for the latest. The server answers with the newest saved read on or before it; a day before
    the first read is refused and the page keeps showing what it has, with the reason in `dateError`. */
export async function loadInventory(want = state.want) {
  setInv({ loading: true });
  try {
    const data = await api('/api/inventory/data' + (want ? '?asof=' + encodeURIComponent(want) : ''));
    setInv({ data, want, asof: data.meta.asOf, error: null, dateError: null, loading: false });
  } catch (e) {
    setInv(state.data ? { dateError: e.message, loading: false } : { error: e.message, loading: false });
  }
}
/** Goods in transit: the documents behind the stock-type-06 lines (a separate, slower SAP read). */
export async function loadTransit(asof = state.asof) {
  try { setInv({ transit: await api('/api/inventory/transit' + (asof ? '?asof=' + encodeURIComponent(asof) : '')), transitError: null }); }
  catch (e) { setInv({ transitError: e.message }); }
}
/** Pick the reporting day: drop the other selections that belong to the old snapshot's options, then reload. */
export const setInvDate = want => { setInv({ ...FILT, open: [], lim: {} }); return loadInventory(want); };
export const setInvFilter = patch => setInv({ ...patch, lim: {} });
export const pickInvCat = k => setInv({ cat: k, open: k === 'all' ? [] : [k], lim: {} });
export const toggleInvOpen = k => setInv({ open: state.open.includes(k) ? state.open.filter(x => x !== k) : [...state.open, k] });
export const resetInv = () => setInv({ ...FILT, open: [], lim: {} });
