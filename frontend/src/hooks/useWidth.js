import { useLayoutEffect, useRef, useState } from 'react';

/** The CONTENT width of an element in pixels (its clientWidth minus its own padding), kept current by a ResizeObserver. Charts are drawn
    in real pixels: measuring the padded width would make the SVG wider than its box and push the right-hand values behind the card edge. */
export function useWidth(fallback = 600) {
  const ref = useRef(null);
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const read = () => {
      const cs = getComputedStyle(el);
      const inner = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      setW(Math.max(240, Math.floor(inner)) || fallback);
    };
    read();
    if (!window.ResizeObserver) return undefined;
    let raf = 0;
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(read); });
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [fallback]);
  return [ref, w];
}
