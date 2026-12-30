/* Goods in transit module state — a small external store (same pattern as invStore.js / prodStore.js). The server returns every shipment and
   inbound delivery once; this holds the user's filters and currency. Filtering and totals are presentation only (lib/transitView.js). */
import { useSyncExternalStore } from 'react';
import { api } from './store.js';
import { FILT, presetRange } from '../lib/transitView.js';

const PHONE = () => typeof window !== 'undefined' && window.matchMedia('(max-width:760px)').matches;
const LIM = () => (PHONE() ? 25 : 100);       // fewer rows first on a phone
let state = { data: null, error: null, loading: false, cur: 'usd', ...FILT, lim: LIM(), opage: 1, osize: PHONE() ? 10 : 25 };
const subs = new Set();
export const getGit = () => state;
export const setGit = patch => { state = { ...state, ...patch }; subs.forEach(f => f()); };
export const useGit = () => useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f); }, getGit);

export async function loadTransitPage() {
  setGit({ loading: true });
  try { setGit({ data: await api('/api/transit/data'), error: null, loading: false }); }
  catch (e) { setGit({ error: e.message, loading: false }); }
}
export const setGitFilter = patch => setGit({ ...patch, lim: LIM(), opage: 1 });
/** A preset sets both dates; typing a date makes the range custom. */
export const setGitPreset = p => setGitFilter({ preset: p, ...(() => { const [from, to] = presetRange(p, state.data ? state.data.today : ''); return { from, to }; })(), ...(p !== 'all' ? allStatuses() : {}) });
export const setGitDates = patch => setGitFilter({ ...patch, preset: 'custom', ...allStatuses() });
/** A direction narrows every section; choosing the one already chosen clears it. */
export const setGitFlow = f => setGitFilter({ flow: state.flow === f ? 'all' : f });
/** A date range asks "what was dispatched in it": the default status (open now) would hide the received and cancelled ones, so it widens to all. */
const allStatuses = () => (state.status === 'open' ? { status: 'all' } : {});
export const resetGit = () => setGit({ ...FILT, lim: LIM(), opage: 1 });
