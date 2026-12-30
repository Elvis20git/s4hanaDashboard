import { useSyncExternalStore } from 'react';

/** Colour theme: 'light', 'dark' or 'system' (follows the device). The choice is remembered in this browser only and is
 *  applied as data-theme on <html>; index.html applies it before the first paint so a dark user never sees a white flash. */
const KEY = 'aif-theme';
const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const listeners = new Set();
let mode = 'system';
try { const v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark' || v === 'system') mode = v; } catch { /* storage blocked: stay on system */ }

export const resolved = () => (mode === 'system' ? (mq && mq.matches ? 'dark' : 'light') : mode);
function apply() {
  const r = resolved();
  document.documentElement.dataset.theme = r;
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = r === 'dark' ? '#0A100E' : '#F4F7F5';
  listeners.forEach(l => l());
}
export function setTheme(next) {
  mode = next;
  try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  apply();
}
if (typeof document !== 'undefined') {
  apply();
  if (mq) (mq.addEventListener ? mq.addEventListener('change', apply) : mq.addListener(apply));
}
const sub = l => { listeners.add(l); return () => listeners.delete(l); };
export const useTheme = () => useSyncExternalStore(sub, () => mode);
