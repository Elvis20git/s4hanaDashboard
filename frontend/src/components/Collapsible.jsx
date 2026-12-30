import { useLayoutEffect, useRef, useState } from 'react';
import { usePhone } from '../hooks/usePhone.js';

/** A table (or list) container that, on phones only, opens collapsed — the first rows, faded out at the bottom — with a button to
 *  show everything and another to fold it back. It replaces the container <div> itself, so it takes the same className / style /
 *  props; on larger screens, or when the content is short enough to show in full, it renders that plain <div> and no button.
 *  The clip is overflow:hidden (not a scroll box), so a swipe on it always scrolls the page. */
export function Cx({ max = 320, label = 'rows', children, className = '', style, ...rest }) {
  const phone = usePhone();
  const ref = useRef(null);
  const [open, setOpen] = useState(false), [over, setOver] = useState(false), [rows, setRows] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!phone || !el) return undefined;
    const measure = () => {
      setOver(el.scrollHeight > max + 56);
      setRows(el.querySelectorAll('tbody tr:not(.grp-row), .ml-row, .dlg').length);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el); [...el.children].forEach(c => ro.observe(c));
    const mo = new MutationObserver(measure); mo.observe(el, { childList: true, subtree: true });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [phone, max, children, rest.dangerouslySetInnerHTML]);

  const clipped = phone && over && !open;
  const toggle = () => {
    setOpen(o => !o);
    if (open) requestAnimationFrame(() => el_scroll(ref.current));
  };
  return (
    <>
      <div ref={ref} className={className + (clipped ? ' cx-clip' : '')} style={clipped ? { ...style, '--cx-max': max + 'px' } : style} {...rest}>{children}</div>
      {phone && over ? (
        <button type="button" className="cx-btn" aria-expanded={open} onClick={toggle}>
          {open ? 'Show less' : `Show all${rows > 1 ? ` ${rows} ${label}` : ''}`}<span aria-hidden="true">{open ? ' ▴' : ' ▾'}</span>
        </button>
      ) : null}
    </>
  );
}

/** After folding a long table, bring its top back into view (otherwise the page jumps to whatever followed it). */
function el_scroll(el) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.top < 0) window.scrollBy({ top: r.top - 80, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
