// Render check on REAL payloads (not part of run-all: it needs a dump made by the backend).
//   node tests/render-real.mjs <payloads.json>
// Renders the three levels and the Cost details tree (collapsed and expanded) for every month, every scope and every dumped order, in MT and KG,
// and fails on undefined / NaN / [object Object] / null in the markup.
import { readFileSync } from 'node:fs';
import { ytdBody, ytdStats, monthBody, monthStats, orderBody, orderStats, costDetailsHtml, ytdCsv, monthCsv, orderCsv } from '../src/lib/breakdownView.js';

const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const BAD = /undefined|NaN|\[object Object\]|>null<|"null"|Infinity/;
let n = 0, problems = 0;
const check = (name, html) => {
  n++;
  const m = html.match(BAD);
  if (!html || m) { problems++; const i = m ? html.indexOf(m[0]) : 0; console.error(`BAD ${name}: ${m && m[0]} â€¦ ${html.slice(Math.max(0, i - 120), i + 80).replace(/\s+/g, ' ')}`); }
};
for (const u of ['MT', 'KG']) {
  for (const [sc, y] of Object.entries(data.ytd)) { check(`ytd ${sc} ${u}`, ytdBody(y, u)); if (y.total) ytdStats(y, u).forEach(c => check(`ytd stat ${sc}`, String(c[1]))); check(`ytd csv ${sc}`, JSON.stringify(ytdCsv(y, u))); }
  for (const [ym, m] of Object.entries(data.months)) { check(`month ${ym} ${u}`, monthBody(m, u)); monthStats(m, u).forEach(c => check(`month stat ${ym}`, String(c[1]))); check(`month csv ${ym}`, JSON.stringify(monthCsv(m, u))); }
  for (const [id, r] of Object.entries(data.orders)) {
    check(`order ${id} ${u}`, orderBody(r, u));
    check(`tree collapsed ${id} ${u}`, costDetailsHtml(r, u));
    check(`tree expanded ${id} ${u}`, costDetailsHtml(r, u, 'all'));
    orderStats(r, u).forEach(c => check(`order stat ${id}`, String(c[1])));
    check(`order csv ${id}`, JSON.stringify(orderCsv(r)));
  }
}
const sample = Object.values(data.orders)[0];
console.log(`${n} renders checked: ${Object.keys(data.ytd).length} scopes, ${Object.keys(data.months).length} months, ${Object.keys(data.orders).length} orders (collapsed + expanded tree), MT and KG`);
console.log(`sample tree: ${costDetailsHtml(sample, 'MT', 'all').match(/data-tt-id/g).length} rows expanded, ${costDetailsHtml(sample, 'MT').match(/ hidden /g).length} hidden when collapsed`);
if (problems) { console.error(`${problems} problem(s)`); process.exit(1); }
console.log('REAL PAYLOAD RENDER: no undefined / NaN / [object Object] / null');
