// The scan engine inside the browser. Runs in its own thread so the screen never freezes.
// Photos stay on this device: the only downloads are the program and its reading models.
import { Nets, cropLine } from '../src/core/nets.js';
import { findPage } from '../src/core/pagefind.js';
import { straighten, rotate90 } from '../src/core/image.js';
import { level, applyFilter, forReading, photoQuality } from '../src/core/enhance.js';
import { readPage } from '../src/core/reader.js';
import { readFields } from '../src/fields/index.js';

let nets = null;
const base = new URL('./', self.location.href);
async function cached(name) { // models are kept in the browser, so the second visit works offline
  const url = new URL(`models/${name}`, base).href; let c = null;
  try { c = await caches.open('mash-ocr-models-1'); const hit = await c.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch { /* private window: no cache */ }
  const r = await fetch(url); if (!r.ok) throw new Error(`Could not load ${name}. Check your connection and try again.`);
  const b = await r.arrayBuffer(); try { await c?.put(url, new Response(b.slice(0))); } catch { /* storage full */ } return new Uint8Array(b);
}
async function engine() {
  if (nets) return nets;
  const ort = await import(new URL('vendor/ort.wasm.min.mjs', base).href);
  ort.env.wasm.wasmPaths = new URL('vendor/', base).href; ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1; ort.env.logLevel = 'error';
  return (nets = new Nets(ort, cached, { executionProviders: ['wasm'], logSeverityLevel: 3 }));
}
const ship = (i) => ({ msg: { w: i.w, h: i.h, buf: i.data.buffer }, move: [i.data.buffer] });
const open = (m) => ({ w: m.w, h: m.h, data: new Uint8ClampedArray(m.buf) });

async function turnOf(n, img) {
  const o = await n.orientation(img); if (o.turn === 0 && o.confidence > 0.97) return 0;
  let best = { t: 0, s: -1 };
  for (const t of [o.turn, (o.turn + 180) % 360, (o.turn + 90) % 360, (o.turn + 270) % 360]) {
    const c = forReading(rotate90(img, t)), b = (await n.detect(c, { maxSide: 960 })).sort((a, z) => z.score - a.score).slice(0, 5); if (!b.length) continue;
    const r = await n.read(b.map((q) => cropLine(c, q.quad))), s = r.reduce((a, l) => a + l.confidence, 0) / r.length; if (s > best.s + 0.03) best = { t, s }; if (s > 0.93) break;
  }
  return best.t;
}

const JOBS = {
  async live({ image }) { return { result: await (await engine()).corners(open(image)) }; },
  async find({ image }) { const n = await engine(), img = open(image); return { result: { ...(await findPage(img, (i) => n.corners(i), (i) => n.detect(i, { maxSide: 960, minSide: 480 }))), photo: photoQuality(img) } }; },
  async straighten({ image, corners, turn, paper }) {
    let p = straighten(open(image), corners, { paper, maxSide: 2600 }); const name = p.paper;
    const t = turn === 'auto' ? await turnOf(await engine(), p) : turn; p = level(rotate90(p, t));
    const s = ship(p); return { result: { image: s.msg, turn: t, tilt: p.skew, paper: name }, move: s.move };
  },
  async filter({ image, name }) { const s = ship(applyFilter(open(image), name)); return { result: { image: s.msg }, move: s.move }; },
  async read({ image, type }) { const r = await readPage(await engine(), open(image), { onProgress: (m) => self.postMessage({ progress: m }) }); return { result: { ...r, ...readFields(r.text, { type, confidence: r.confidence }) } }; },
  async fields({ text, type }) { return { result: readFields(text, { type }) }; },
};
let queue = Promise.resolve();
self.onmessage = ({ data: { id, job, args } }) => { queue = queue.then(async () => { try { const { result, move } = await JOBS[job](args); self.postMessage({ id, result }, move || []); } catch (e) { self.postMessage({ id, error: e.message || String(e) }); } }); };
