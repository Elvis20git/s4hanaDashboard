/* Phone motion: cards ease in as they scroll into view, hero and tile numbers count up, and the charts of Production, Inventory and
   Goods in transit grow (bars), draw (lines) and fill (progress bars) once when their card appears. Everything is transform / opacity
   (cheap on a phone), plays once per card, and is skipped entirely for "reduce motion". Sales has its own, richer entrance (lib/anim.js);
   this only adds the scroll reveal to its cards. The CSS side lives in components.css under "Phone motion".
   Nodes React re-creates later (a filter change) are NOT hidden again if they are already on screen, so nothing flickers. */
const PHONE = '(max-width:760px)';
const CARD = '.cbox,.hero,.level,.period';
const COUNT = '.prod-big,.prod-tile .v,.inv-tile .v';
const BARS = '.by,.bx,.ln-dot,.prod-tile .bar i,.inv-tile .bar i';
const on = () => window.matchMedia(PHONE).matches && !window.matchMedia('(prefers-reduced-motion:reduce)').matches;
const easeOut = t => 1 - Math.pow(1 - t, 3);

function countUp(el) {
  const n = el.firstChild;
  if (!n || n.nodeType !== 3) return;
  const m = /^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/s.exec(n.nodeValue);
  if (!m) return;
  const to = parseFloat(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length, grouped = m[2].includes(',');
  if (!isFinite(to) || to === 0) return;
  const fmt = v => (grouped ? v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec));
  const t0 = performance.now(); let last = n.nodeValue;
  const step = now => {
    if (n.nodeValue !== last) return;                       // React wrote something else meanwhile: leave it alone
    const t = Math.min(1, (now - t0) / 800);
    last = t < 1 ? m[1] + fmt(to * easeOut(t)) + m[3] : m[0];
    n.nodeValue = last;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function play(card) {
  card.classList.add('rv-in');
  card.querySelectorAll(BARS).forEach((b, i) => b.style.setProperty('--i', Math.min(i, 24)));
  card.querySelectorAll(COUNT).forEach(countUp);
}

export function startMotion() {
  if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return () => {};
  let io = null, raf = 0, sraf = 0;
  const waiting = new Set();                                  // cards still waiting to be scrolled to
  const seen = new WeakSet();
  const reveal = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { reveal.unobserve(e.target); waiting.delete(e.target); play(e.target); } }), { threshold: 0.05 });   // no bottom margin: a card at the very end of the page must still be able to reveal
  const scan = () => {
    raf = 0;
    if (!on()) { document.querySelectorAll('.rv').forEach(e => e.classList.remove('rv', 'rv-in')); return; }
    document.querySelectorAll(CARD).forEach(el => {
      if (seen.has(el) || !el.offsetParent || el.closest('.mlist,.dlegend,table')) return;           // pages that are not showing are picked up when they show
      seen.add(el);
      const r = el.getBoundingClientRect();
      el.classList.add('rv');
      if (r.top < window.innerHeight * 0.92) requestAnimationFrame(() => play(el)); else { reveal.observe(el); waiting.add(el); }
    });
  };
  // A fast fling or a jump can carry a card past the viewport without the observer ever seeing it: reveal anything already scrolled past.
  const onScroll = () => {
    if (sraf || !waiting.size) return;
    sraf = requestAnimationFrame(() => {
      sraf = 0;
      waiting.forEach(el => { if (el.getBoundingClientRect().top < window.innerHeight * 0.92) { waiting.delete(el); reveal.unobserve(el); play(el); } });
    });
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  const queue = () => { if (!raf) raf = requestAnimationFrame(scan); };
  io = new MutationObserver(queue);
  io.observe(document.getElementById('root') || document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  window.addEventListener('hashchange', queue);
  queue();
  return () => { io.disconnect(); reveal.disconnect(); window.removeEventListener('hashchange', queue); window.removeEventListener('scroll', onScroll); if (sraf) cancelAnimationFrame(sraf); if (raf) cancelAnimationFrame(raf); };
}
