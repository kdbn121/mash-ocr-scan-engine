// The whole reading process for one straightened page: find lines, read them, read weak lines
// again in other ways, vote, then rebuild the layout.
import { cropLine } from './nets.js';
import { forReading } from './enhance.js';
import { resize, makeImage } from './image.js';
import { buildPage } from './layout.js';
import { dist } from './geometry.js';

const plain = (s) => s.replace(/\s+/g, '').toLowerCase();

export function editDistance(a, b) {
  const p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let d = p[0]; p[0] = i; for (let j = 1; j <= b.length; j++) { const t = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, d + (a[i - 1] === b[j - 1] ? 0 : 1)); d = t; } }
  return p[b.length];
}

/** Picks between several readings of one line: agreement with the others plus own certainty. */
export function vote(readings) {
  const c = readings.filter((r) => r?.text);
  if (c.length < 2) return c[0] || readings[0];
  let best = null, bs = -1;
  for (const r of c) {
    let agree = 0; for (const o of c) if (o !== r) agree += 1 - editDistance(plain(r.text), plain(o.text)) / Math.max(1, plain(r.text).length, plain(o.text).length);
    const s = r.confidence * 0.6 + agree / (c.length - 1) * 0.4; if (s > bs) { bs = s; best = r; }
  }
  return best;
}

function contrast(img) {
  const v = []; for (let o = 0; o < img.data.length; o += 16) v.push(img.data[o + 1]); v.sort((a, b) => a - b);
  const lo = v[Math.floor(v.length * 0.02)], hi = v[Math.floor(v.length * 0.98)], k = 255 / Math.max(20, hi - lo), out = makeImage(img.w, img.h);
  for (let o = 0; o < img.data.length; o += 4) { const l = img.data[o] * 0.3 + img.data[o + 1] * 0.59 + img.data[o + 2] * 0.11; out.data[o] = out.data[o + 1] = out.data[o + 2] = (l - lo) * k; out.data[o + 3] = 255; }
  return out;
}

// Word positions along the line, from where the reader saw each letter.
function wordsOf(r, quad) {
  if (!r.chars?.length) return undefined;
  const at = (t) => [0, 1].map((k) => quad[0][k] + (quad[1][k] - quad[0][k]) * t), out = []; let cur = null;
  const n = r.chars.length, step = 0.5 / Math.max(1, n);
  for (const ch of r.chars) { if (ch.c === ' ') { cur = null; continue; } if (!cur) out.push(cur = { text: '', a: Math.max(0, ch.x - step), b: ch.x, p: [] }); cur.text += ch.c; cur.b = Math.min(1, ch.x + step); cur.p.push(ch.p); }
  return out.map((w) => ({ text: w.text, x: Math.round(at(w.a)[0]), width: Math.round(at(w.b)[0] - at(w.a)[0]), confidence: Math.round(w.p.reduce((a, b) => a + b, 0) / w.p.length * 1000) / 1000 }));
}

/**
 * Reads one page image. Options:
 *   quality  'fast' (one pass) or 'best' (weak lines are read again in other ways). Default 'best'.
 *   second   optional second reader: async (crops) => [{ text, confidence }]. Used on weak lines,
 *            or on every line when `script` says the main reader does not know the alphabet.
 *   script   'latin' (default: English, European languages, Chinese, Japanese) or 'other' (Bangla ...).
 */
export async function readPage(nets, img, { quality = 'best', second = null, script = 'latin', onProgress = () => {}, detect = {} } = {}) {
  const clean = forReading(img);
  onProgress('finding text');
  let boxes = (await nets.detect(clean, detect)).filter((b) => Math.min(dist(b.quad[0], b.quad[3]), dist(b.quad[0], b.quad[1])) > 4);
  onProgress('reading text');
  const crops = boxes.map((b) => cropLine(clean, b.quad));
  let res;
  if (script === 'other') {
    if (!second) throw new Error('This language needs the second reader (Tesseract)');
    const [a, b] = [await second(crops), await nets.read(crops)];
    const native = (s) => (s.match(/[\u0900-\u0dff\u0600-\u06ff\u0e00-\u0e7f]/g) || []).length;
    // Lines of the native script come from the second reader; pure Latin or number lines from the main one.
    res = a.map((r, i) => (native(r.text) >= 2 || b[i].confidence < 0.9 || !b[i].text ? { ...r, source: 'tesseract' } : { ...b[i], source: 'paddle' }));
  } else {
    res = (await nets.read(crops)).map((r) => ({ ...r, source: 'paddle' }));
    if (quality === 'best') {
      const weak = res.map((r, i) => i).filter((i) => res[i].confidence < 0.93 || Math.min(...(res[i].chars || []).map((c) => c.p), 1) < 0.5);
      if (weak.length) {
        onProgress('checking difficult lines');
        const alt = weak.map((i) => cropLine(img, boxes[i].quad, 0.12)), hi = weak.map((i) => contrast(cropLine(img, boxes[i].quad, 0.05)));
        const [r2, r3] = [await nets.read(alt), await nets.read(hi)], r4 = second ? await second(alt) : [];
        weak.forEach((i, k) => { res[i] = vote([res[i], { ...r2[k], source: 'paddle-2' }, { ...r3[k], source: 'paddle-3' }, ...(r4[k] ? [{ ...r4[k], confidence: r4[k].confidence * 0.9, source: 'tesseract' }] : [])]); });
      }
    }
  }
  const lines = res.map((r, i) => ({ text: r.text.replace(/\s+/g, ' ').trim(), confidence: r.confidence, quad: boxes[i].quad, source: r.source, words: wordsOf(r, boxes[i].quad) })).filter((l) => l.text && l.confidence >= 0.45);
  return { ...buildPage(lines), width: img.w, height: img.h };
}
