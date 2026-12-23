// Local web server: the scanner screen plus a small API. No framework, nothing leaves this machine.
//   npm start                      http://localhost:4141
//   HOST=0.0.0.0 PORT=8080 npm start   (open to the network: put it behind your own login)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createScanner, MODELS_DIR, openDocument, toJpeg } from './index.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(import.meta.url), LIMIT = 40 * 1024 * 1024;
const ORT = path.dirname(need.resolve('onnxruntime-web')), PDF = path.dirname(need.resolve('pdfjs-dist/package.json'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };
/** Address on the site to folder on disk. Anything else is refused. Also used by the static build. */
export const PLACES = [['vendor/cmaps/', path.join(PDF, 'cmaps')], ['vendor/standard_fonts/', path.join(PDF, 'standard_fonts')], ['vendor/pdfwasm/', path.join(PDF, 'wasm')], ['vendor/pdf', path.join(PDF, 'build'), /^pdf(\.worker)?\.min\.mjs$/], ['vendor/ort', ORT, /^ort(\.wasm\.min\.mjs|-wasm-simd-threaded\.(mjs|wasm))$/], ['models/', MODELS_DIR, /^[\w.]+\.(onnx|txt)$/], ['', path.join(root, 'web'), /^(index\.html|app\.css|icon\.svg|(app|worker)\.bundle\.js)$/]];
const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };

export function locate(url) {
  const p = url === '/' ? 'index.html' : url.slice(1);
  for (const [prefix, dir, ok] of PLACES) { if (!p.startsWith(prefix)) continue; const f = prefix.endsWith('/') || !prefix ? p.slice(prefix.length) : p.slice('vendor/'.length); if (!/^[\w.-]+$/.test(f) || f.startsWith('.') || (ok && !ok.test(f))) return null; return path.join(dir, f); }
  return null;
}
const body = (req) => new Promise((ok, no) => { const parts = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > LIMIT) { no(Object.assign(new Error('The file is larger than 40 MB'), { status: 413 })); req.destroy(); } else parts.push(c); }); req.on('end', () => ok(new Uint8Array(Buffer.concat(parts)))); req.on('error', no); });
/** Options from a web address, checked one by one. */
export function options(q) {
  const o = {}, one = (k, list) => { const v = q.get(k); if (v == null) return; if (!list.includes(v)) throw new Error(`Bad ${k}`); o[k] = v; };
  one('quality', ['fast', 'best']); for (const k of ['type', 'lang', 'paper', 'password']) if (q.get(k)) o[k] = String(q.get(k)).slice(0, 60);
  if (q.get('turn')) { const t = q.get('turn'); if (!['auto', '0', '90', '180', '270'].includes(t)) throw new Error('Bad turn'); o.turn = t === 'auto' ? t : Number(t); }
  if (q.get('corners')) { const c = q.get('corners'); try { o.corners = c === 'auto' || c === 'none' ? c : JSON.parse(c); } catch { throw new Error('Bad corners'); } }
  if (q.get('flatten')) o.flatten = { true: true, false: false }[q.get('flatten')] ?? 'auto'; if (q.get('codes') === 'true') o.codes = true; if (q.get('level') === '0') o.autoLevel = false;
  return o;
}
const clean = (r) => ({ ...r, pages: r.pages.map(({ image, ...p }) => p) });

export async function startServer({ port = Number(process.env.PORT) || 4141, host = process.env.HOST || '127.0.0.1', scanner } = {}) {
  scanner ??= await createScanner();
  const server = http.createServer(async (req, res) => {
    const send = (code, data, type = 'application/json', extra = {}) => { res.writeHead(code, { ...HEAD, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
    try {
      const u = new URL(req.url, 'http://x');
      if (u.pathname.startsWith('/api/')) {
        const from = req.headers.origin; if (from && new URL(from).host !== req.headers.host) return send(403, { error: 'Not allowed from another site' });
        if (u.pathname === '/api/health') return send(200, { ok: true, runtime: scanner.runtime });
        if (req.method !== 'POST') return send(405, { error: 'Use POST with the file as the request body' });
        const o = options(u.searchParams), file = await body(req);
        if (u.pathname === '/api/image') return send(200, toJpeg((await openDocument(file, { maxPages: 1 }))[0].image, 90), 'image/jpeg');
        if (u.pathname === '/api/scan') return send(200, clean(await scanner.scan(file, o)));
        if (u.pathname === '/api/corners') { const im = (await openDocument(file, { maxPages: 1 }))[0].image; return send(200, { width: im.w, height: im.h, ...(await scanner.findCorners(im)) }); }
        if (u.pathname === '/api/pdf') { const f = u.searchParams.get('filter') || 'magic'; return send(200, scanner.toPdf(await scanner.scan(file, o), { filter: f }), 'application/pdf', { 'Content-Disposition': 'attachment; filename="scan.pdf"' }); }
        return send(404, { error: 'No such address' });
      }
      const f = locate(decodeURIComponent(u.pathname)), st = f && fs.statSync(f, { throwIfNoEntry: false }); if (!st?.isFile()) return send(404, 'Not found', 'text/plain');
      res.writeHead(200, { ...HEAD, 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' }); if (req.method === 'HEAD') return res.end(); fs.createReadStream(f).pipe(res);
    } catch (e) { if (!res.headersSent) send(e.status || 400, { error: e.message }); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, host, ok); });
  return { server, scanner, url: `http://${host === '0.0.0.0' ? 'localhost' : host}:${server.address().port}`, close: async () => { await new Promise((ok) => server.close(ok)); await scanner.close(); } };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) startServer().then(({ url }) => console.log(`MASH Scan is ready: ${url}`)).catch((e) => { console.error(e.message); process.exit(1); });
