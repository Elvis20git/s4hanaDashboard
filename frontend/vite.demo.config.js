/* Build of the OFFLINE PRESENTATION (prod_presentation/index.html): the same React app, `VITE_DEMO=1`, everything inlined into ONE html file
   (JS, CSS, fonts, icons and the gzip-embedded seed). Run through `npm run build:demo` (tools/build_demo.mjs). The normal build (vite.config.js)
   is not affected: it never sees VITE_DEMO, so every demo branch is dropped at compile time. */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const slash = p => p.split('\\').join('/');
const src = f => slash(fileURLToPath(new URL('./src/' + f, import.meta.url)));

/** The demo build swaps ONLY the data layer, with no demo code in the normal source: every import of lib/http.js resolves to
    lib/demo/http.demo.js (same exports, answers from the seed, no fetch), and the entry also loads the bundled typefaces. */
function demoSwap() {
  return {
    name: 'aif-demo-swap',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !/http(\.js)?$/.test(source)) return null;
      const r = await this.resolve(source, importer, { ...options, skipSelf: true });
      return r && slash(r.id) === src('lib/http.js') ? src('lib/demo/http.demo.js') : null;
    },
    transformIndexHtml: html => html.replace('</head>', () => '<style>:root{--demo-badge:' + JSON.stringify(process.env.VITE_DEMO_BADGE || 'DEMO DATA') + '}</style>\n</head>'),
    transform(code, id) {
      return slash(id) === src('main.jsx') ? { code: "import './lib/demo/fonts.js';\n" + code, map: null } : null;
    },
  };
}

/** Inline the bundle into index.html: <script> and <link rel=stylesheet> become inline tags; the Google Fonts links (unreachable offline) are removed.
    Runs after the bundle is written (closeBundle) so Vite's own post-processing is already in the code. */
function inlineSingleFile() {
  let outDir = 'dist-demo';
  return {
    name: 'aif-inline-single-file',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    transformIndexHtml: { order: 'pre', handler: html => html.replace(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>\s*/g, '') },
    closeBundle() {
      const pagePath = join(outDir, 'index.html');
      let html = readFileSync(pagePath, 'utf8'), scripts = '';
      const dir = join(outDir, 'assets');
      for (const name of existsSync(dir) ? readdirSync(dir) : []) {
        const file = escapeRe(name), body = readFileSync(join(dir, name), 'utf8');
        if (name.endsWith('.js')) {
          html = html.replace(new RegExp('<script[^>]*src="[^"]*' + file + '"[^>]*></script>\\s*'), '');
          scripts += '<script type="module">' + body.replace(/<\/script/gi, '<\\/script') + '</script>\n';
        } else if (name.endsWith('.css')) {
          html = html.replace(new RegExp('<link[^>]*href="[^"]*' + file + '"[^>]*>\\s*'), () => '<style>' + body.replace(/<\/style/gi, '<\\/style') + '</style>\n');
        }
      }
      rmSync(dir, { recursive: true, force: true });
      writeFileSync(pagePath, html.replace('</body>', () => scripts + '</body>'));
    },
  };
}

export default defineConfig({
  plugins: [demoSwap(), react(), tailwindcss(), inlineSingleFile()],
  base: './',
  publicDir: false,
  build: {
    outDir: 'dist-demo', emptyOutDir: true, assetsInlineLimit: 1e9, cssCodeSplit: false, modulePreload: false, chunkSizeWarningLimit: 1e6,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
