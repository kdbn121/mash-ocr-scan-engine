// Makes the two big README pictures from the captures.   node demo/pictures.mjs <work folder> <output folder>
import { chromium } from 'playwright-core'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const [dir, out] = process.argv.slice(2), page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'pictures.html'));
const web = http.createServer((q, r) => { const n = path.basename(new URL(q.url, 'http://x').pathname); if (!n) return r.setHeader('content-type', 'text/html'), r.end(page); fs.readFile(path.join(dir, n), (e, d) => { if (e) r.statusCode = 404; r.end(d); }); }).listen(0, '127.0.0.1'); await new Promise((k) => web.once('listening', k));
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' }), p = await b.newPage({ viewport: { width: 2400, height: 1350 } }); p.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
await p.goto(`http://127.0.0.1:${web.address().port}/`); await p.evaluate(() => window.ready);
for (const n of ['layers', 'papers']) await p.locator(`#${n}`).screenshot({ path: path.join(out, `${n}.jpg`), type: 'jpeg', quality: 90 });
await b.close(); web.close();
