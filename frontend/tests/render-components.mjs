// Server-side render of the real React components with a real payload (see render-components.entry.jsx).
//   node tests/render-components.mjs <payloads.json>      (the dump is made by the backend; not part of run-all)
//   node tests/render-components.mjs <hero.json> --hero   (the hero card for several selections)
// React's useSyncExternalStore needs a server snapshot for renderToString: a tiny shim supplies it, nothing else is changed.
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '..');
const out = mkdtempSync(join(tmpdir(), 'aif-ssr-'));
const reactIndex = resolve(root, 'node_modules/react/index.js').replace(/\\/g, '/');
const shim = join(out, 'react-shim.mjs');
const names = Object.keys(createRequire(import.meta.url)('react')).filter(k => k !== 'useSyncExternalStore' && k !== 'default' && /^[A-Za-z_$][\w$]*$/.test(k));
writeFileSync(shim, `import R from '${reactIndex}';
export default R;
export const { ${names.join(', ')} } = R;
export const useSyncExternalStore = (subscribe, getSnapshot, getServerSnapshot) => R.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot || getSnapshot);
`);
await build({
  root, configFile: false, logLevel: 'error', plugins: [react()],
  resolve: { alias: [{ find: /^react$/, replacement: shim }] },
  ssr: { noExternal: true },
  build: { ssr: resolve(here, 'render-components.entry.jsx'), outDir: out, emptyOutDir: false, minify: false, target: 'node20', rollupOptions: { output: { format: 'esm', entryFileNames: 'entry.mjs' } } },
});
const mod = await import(pathToFileURL(join(out, 'entry.mjs')).href);
const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const problems = process.argv[3] === '--hero' ? await mod.runHero(data, m => console.log(m)) : await mod.run(data, m => console.log(m));
if (problems) { console.error(`${problems} problem(s)`); process.exit(1); }
console.log('COMPONENT RENDER: no undefined / NaN / [object Object] / null, every level present');
process.exit(0);
