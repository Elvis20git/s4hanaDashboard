/* The demo data layer: the ONLY thing that differs in the offline presentation. `request()` (lib/http.js) hands every /api path here instead of
   calling fetch; the answer is a pre-computed payload that the REAL production engine produced at build time (backend export_presentation_seed).
   Nothing here touches the network (no fetch, no XHR) and nothing is calculated: a request is mapped to a key and looked up.

   Key of a data request:  data|<period>|<from>|<to>|<scope>|<gran>   (same as backend analytics/production/demo/export.py `key`)
   The trend of a non-"auto" granularity is stored apart (only `trend` depends on it; absent = identical to the auto one) and composed here.
   Filters that cannot be pre-computed (product, category, status, order search) answer a clean "not available in the demo" error — the UI hides
   those controls. */

let seed = null;                                        // the generated seed (inlined into the single file by the demo build) or a test's own
const decoded = new Map();
/** Tests inject their own packed seed. */
export const setSeed = s => { seed = s; decoded.clear(); };
export const manifest = async () => { if (!seed) seed = (await import('./seed.generated.js')).SEED; return seed.manifest; };

const httpError = (status, message) => Object.assign(new Error(message), { status, body: { error: message } });
const clone = o => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

async function gunzipJson(b64) {
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}
async function blob(name) {
  if (!seed) seed = (await import('./seed.generated.js')).SEED;
  if (!decoded.has(name)) {
    if (!seed.blobs[name]) throw httpError(404, `The demo seed has no "${name}".`);
    decoded.set(name, gunzipJson(seed.blobs[name]));
  }
  return decoded.get(name);
}

export const dataKey = (period, from, to, scope, gran) => `data|${period}|${from || ''}|${to || ''}|${scope}|${gran}`;

/** `path` is what the app would have fetched ('/api/production/data?...'). Resolves to the payload, or rejects with an Error that has `.status`. */
export async function demoRequest(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const u = new URL(path, 'http://demo.invalid'), p = u.searchParams, route = u.pathname;
  if (method !== 'GET') throw httpError(403, 'Disabled in the demo (read-only presentation).');
  if (route === '/api/auth/me') return clone(await blob('me'));
  if (route === '/api/status') return clone(await blob('status'));
  if (route === '/api/production/periods') return clone(await blob('periods'));
  if (route === '/api/production/data') {
    for (const k of ['product', 'category', 'status', 'order']) if (p.get(k) && p.get(k) !== 'all') throw httpError(400, 'This filter is not available in the demo.');
    const scope = p.get('scope') || 'fg', gran = p.get('gran') || 'auto', period = p.get('period') || 'custom';
    const page = (await blob('data_' + scope))[dataKey(period, p.get('from'), p.get('to'), scope, 'auto')];
    if (!page) throw httpError(404, 'This period is not in the demo data.');
    const out = clone(page);
    if (gran !== 'auto') {
      const t = (await blob('trend'))[dataKey(period, p.get('from'), p.get('to'), scope, gran)];
      if (t) out.trend = clone(t);
    }
    return out;
  }
  if (route === '/api/production/breakdown/ytd') {
    const r = (await blob('ytd'))[`ytd|${p.get('scope') || 'fg'}`];
    if (!r) throw httpError(404, 'Not in the demo data.');
    return clone(r);
  }
  let m = route.match(/^\/api\/production\/breakdown\/month\/(\d{4}-\d{2})$/);
  if (m) {
    const r = (await blob('months'))[`month|${m[1]}|${p.get('scope') || 'fg'}`];
    if (!r) throw httpError(404, 'This month is not in the demo data.');
    return clone(r);
  }
  m = route.match(/^\/api\/production\/breakdown\/order\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]), r = (await blob('orders'))[`order|${id}`];
    if (!r) throw httpError(404, `Process order ${id} is not in the demo data.`);
    return clone(r);
  }
  throw httpError(404, 'Not included in this demo.');
}
