/* Pack a seed folder (backend export_presentation_seed output) into the object the demo data layer reads: every payload file gzipped and base64'd.
   Used by tools/build_demo.mjs (-> src/lib/demo/seed.generated.js) and by the data-layer test. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

export function packSeed(dir) {
  const pdir = join(dir, 'payloads'), blobs = {};
  const names = { 'ytd.json': 'ytd', 'months.json': 'months', 'orders.json': 'orders', 'periods.json': 'periods', 'status.json': 'status', 'me.json': 'me', 'trend.json': 'trend' };
  for (const f of readdirSync(pdir)) {
    const key = f.startsWith('data_') ? f.replace('.json', '') : names[f];
    if (key) blobs[key] = gzipSync(readFileSync(join(pdir, f)), { level: 9 }).toString('base64');
  }
  return { manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')), blobs };
}
