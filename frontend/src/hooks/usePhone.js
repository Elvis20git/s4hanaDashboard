import { useSyncExternalStore } from 'react';

/** True on phone-width screens (the same breakpoint the stylesheets use for the phone layout). */
const MQ = '(max-width:760px)';
const sub = cb => { const m = window.matchMedia(MQ); m.addEventListener ? m.addEventListener('change', cb) : m.addListener(cb); return () => (m.removeEventListener ? m.removeEventListener('change', cb) : m.removeListener(cb)); };
export const usePhone = () => useSyncExternalStore(sub, () => window.matchMedia(MQ).matches, () => false);
