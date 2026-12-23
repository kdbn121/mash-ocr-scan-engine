// Accuracy test: npm run bench            (all photos, best quality)
//                npm run bench -- fast    (one pass)      npm run bench -- letter   (one document)
// Reports character accuracy, field accuracy and how far each found corner is from the true one.
import { createScanner } from '../src/index.js';
import { editDistance } from '../src/core/reader.js';
import { CASES, photograph } from './samples.js';

const args = process.argv.slice(2), quality = args.includes('fast') ? 'fast' : 'best', pick = args.find((a) => !['fast', 'wasm', 'medium', 'strict', 'low'].includes(a));
const norm = (s) => s.normalize('NFC').replace(/\s+/g, '').replace(/[–—]/g, '-');
const s = await createScanner({ prefer: args.includes('wasm') ? 'wasm' : 'auto', lowMemory: args.includes('low'), model: args.includes('medium') ? 'medium' : 'small' }), NOW = new Date('2026-12-20T12:00:00Z');
let ce = 0, cn = 0, fo = 0, fn = 0, ms = 0, n = 0, cOk = 0, fail = 0; const eng = [0, 0];
for (const [name, o] of CASES) {
  if (pick && name !== pick) continue;
  const p = photograph(name, o), t = Date.now(), r = await s.scan(p.image, { lang: p.lang, quality, now: NOW }), dt = Date.now() - t;
  const lines = p.text.split('\n').map(norm), got = norm(r.text); // whole page compare, reading order included
  const e = editDistance(norm(p.text), got); ce += e; cn += norm(p.text).length; if (p.lang === 'eng') { eng[0] += e; eng[1] += norm(p.text).length; }
  const q = r.pages[0].corners, off = Math.max(...q.map((c, i) => Math.hypot(c[0] - p.corners[i][0], c[1] - p.corners[i][1]))) / Math.max(p.image.w, p.image.h) * 100;
  const bad = Object.entries(p.fields || {}).filter(([k, v]) => r.fields[k] !== v); fo += Object.keys(p.fields || {}).length - bad.length; fn += Object.keys(p.fields || {}).length;
  const typeOk = r.document.type === p.type; if (off < 1) cOk++; if (!typeOk || bad.length || e / lines.join('').length > 0.02) fail++;
  n++; ms += dt;
  console.log(`${name.padEnd(10)} ${String(o.desk).padEnd(6)} text ${(100 - e / lines.join('').length * 100).toFixed(2).padStart(6)}%  corners ${off.toFixed(2)}% off (${r.pages[0].method}, ${r.pages[0].cornerConfidence})  turn ${r.pages[0].turn}  ${typeOk ? '' : `TYPE ${r.document.type}  `}${bad.length ? `FIELDS ${bad.map(([k, v]) => `${k}: "${r.fields[k]}" not "${v}"`).join('; ')}` : ''}  ${(dt / 1000).toFixed(1)}s`);
  if (process.env.SHOW) console.log(r.text);
}
console.log(`\n${n} photos, ${quality}, ${s.runtime} runtime\nText: ${(100 - ce / cn * 100).toFixed(2)}% of characters right (English only ${(100 - eng[0] / Math.max(1, eng[1]) * 100).toFixed(2)}%)\nFields: ${fo} of ${fn} exactly right\nCorners: ${cOk} of ${n} within 1% of the photo size\nAverage time: ${(ms / n / 1000).toFixed(1)} s`);
await s.close(); process.exitCode = fail && args.includes('strict') ? 1 : 0;
