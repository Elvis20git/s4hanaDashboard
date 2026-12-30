import { useEffect, useState } from 'react';
import { Icon } from './Icon.jsx';

/** Phones only (CSS hides it elsewhere): after a long scroll, one tap returns to the top of the page instead of dozens of swipes.
 *  The scroll listener is passive and only flips state when the threshold is crossed, so scrolling itself is never slowed. */
export function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => { const s = window.scrollY > 900; setShow(p => (p === s ? p : s)); };
    window.addEventListener('scroll', on, { passive: true });
    on();
    return () => window.removeEventListener('scroll', on);
  }, []);
  const up = () => window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  return <button type="button" className={'to-top' + (show ? ' show' : '')} aria-label="Back to top" tabIndex={show ? 0 : -1} onClick={up}><Icon name="arrowUp" /></button>;
}
