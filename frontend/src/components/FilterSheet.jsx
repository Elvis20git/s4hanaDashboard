import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.jsx';

/** Phone filters. The page opens on the analytics; this renders one compact row — what is selected, and a Filters button — and the
 *  real filter controls (passed as children) live in a bottom sheet that opens on tap. The controls are the same ones the desktop
 *  header shows and they apply as you change them (the analytics behind the sheet update), so "Apply" simply closes the sheet.
 *  Only used when usePhone() is true; on larger screens the header renders the controls inline as before. */
export function FilterSheet({ children, summary, count = 0, onReset, title = 'Filters' }) {
  const [open, setOpen] = useState(false);
  const btn = useRef(null), closeBtn = useRef(null);
  const close = () => { setOpen(false); btn.current && btn.current.focus(); };

  useEffect(() => {
    if (!open) return undefined;
    document.documentElement.classList.add('mf-locked');
    const onKey = e => { if (e.key === 'Escape') close(); };    
    document.addEventListener('keydown', onKey);
    closeBtn.current && closeBtn.current.focus();
    return () => { document.documentElement.classList.remove('mf-locked'); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <>
      <div className="mf-row">
        <span className="mf-sum" aria-live="polite">{summary}</span>
        <button ref={btn} type="button" className={'mf-btn' + (count ? ' has' : '')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4" /></svg>Filters{count ? <span className="mf-n" aria-label={`${count} active`}>{count}</span> : null}
        </button>
      </div>
      {open ? createPortal(
        <>
          <div className="mf-scrim" onClick={close} aria-hidden="true" />
          <div className="mf-sheet" role="dialog" aria-modal="true" aria-label={title}>
            <div className="mf-grab" aria-hidden="true" />
            <div className="mf-head"><h3>{title}</h3><button ref={closeBtn} type="button" className="mf-x" aria-label="Close filters" onClick={close}><Icon name="x" /></button></div>
            <div className="mf-body">{children}</div>
            <div className="mf-foot">
              {onReset ? <button type="button" className="mf-reset" onClick={onReset}>Reset</button> : null}
              <button type="button" className="mf-apply" onClick={close}>Apply</button>
            </div>
          </div>
        </>, document.body) : null}
    </>
  );
}
