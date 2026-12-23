// The neural networks, behind one small wrapper. `ort` is ONNX Runtime (Node or Web build):
// the caller passes it in, so this file is identical on a server and inside a phone browser.
import { resize, warpQuad, rotate90, fitWithin, makeImage } from './image.js';
import { convexHull, minAreaRect, rectCorners, orderQuad, dist } from './geometry.js';

export class Nets {
  /** load(name) returns the bytes of models/<name>. Networks open on first use only. */
  constructor(ort, load, sessionOptions = {}, { batch = 6, maxSide = 1600 } = {}) { this.batch = batch; this.maxSide = maxSide; this.ort = ort; this.load = load; this.opts = sessionOptions; this.open = new Map(); }

  async session(name) {
    if (!this.open.has(name)) {
      const p = (async () => this.ort.InferenceSession.create(await this.load(name), this.opts))();
      p.catch(() => this.open.delete(name));
      this.open.set(name, p);
    }
    return this.open.get(name);
  }

  async run(name, type, data, dims) {
    const s = await this.session(name);
    const out = await s.run({ [s.inputNames[0]]: new this.ort.Tensor(type, data, dims) });
    return out[s.outputNames[0]];
  }

  async close() { for (const p of this.open.values()) { try { await (await p).release(); } catch { /* already closed */ } } this.open.clear(); }

  // Page corners (DocAligner heatmaps): four 128 x 128 maps, one per corner.
  async corners(img) {
    // A margin lets it see pages that touch or run past the photo's edge.
    const small = resize(img, 232, 232), S = 256, P = 12, x = new Float32Array(3 * S * S);
    for (let y = 0; y < 232; y++) for (let c = 0; c < 232; c++) { const o = (y * 232 + c) * 4, i = (y + P) * S + c + P; x[i] = small.data[o + 2] / 255; x[S * S + i] = small.data[o + 1] / 255; x[2 * S * S + i] = small.data[o] / 255; }
    const t = await this.run('corners.onnx', 'float32', x, [1, 3, S, S]), d = t.data, N = 128, quad = [];
    let conf = 1;
    for (let k = 0; k < 4; k++) {
      let b = -1, bi = 0; for (let i = 0; i < N * N; i++) { const v = d[k * N * N + i]; if (v > b) { b = v; bi = i; } }
      const px = bi % N, py = Math.floor(bi / N); let sx = 0, sy = 0, sw = 0;
      for (let yy = Math.max(0, py - 4); yy <= Math.min(N - 1, py + 4); yy++) for (let xx = Math.max(0, px - 4); xx <= Math.min(N - 1, px + 4); xx++) { const v = d[k * N * N + yy * N + xx]; if (v > b * 0.4) { sx += v * xx; sy += v * yy; sw += v; } }
      if (b < 0.12) return null;
      conf = Math.min(conf, b);
      quad.push([Math.min(img.w, Math.max(0, ((sx / sw + 0.5) * 2 - P) / 232 * img.w)), Math.min(img.h, Math.max(0, ((sy / sw + 0.5) * 2 - P) / 232 * img.h))]);
    }
    return { quad: orderQuad(quad), confidence: Math.min(1, conf) };
  }

  /** Which way up is the page: { turn: degrees clockwise needed to make it upright, confidence }. */
  async orientation(img) {
    const k = 256 / Math.min(img.w, img.h), r = resize(img, Math.max(224, Math.round(img.w * k)), Math.max(224, Math.round(img.h * k)));
    const S = 224, ox = (r.w - S) >> 1, oy = (r.h - S) >> 1, x = new Float32Array(3 * S * S), mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
    for (let y = 0; y < S; y++) for (let c = 0; c < S; c++) for (let q = 0; q < 3; q++) x[q * S * S + y * S + c] = (r.data[((y + oy) * r.w + c + ox) * 4 + q] / 255 - mean[q]) / std[q];
    const p = [...(await this.run('orientation.onnx', 'float32', x, [1, 3, S, S])).data], i = p.indexOf(Math.max(...p));
    return { turn: [0, 270, 180, 90][i], confidence: p[i] };
  }

  /** Flattens curled or folded paper (UVDoc). Optional model: see scripts/get-models.js. */
  async dewarp(img) {
    const W = 488, H = 712, s = resize(img, W, H), x = new Uint16Array(3 * W * H), lut = new Uint16Array(256);
    for (let i = 0; i < 256; i++) lut[i] = half(i / 255);
    for (let i = 0; i < W * H; i++) for (let k = 0; k < 3; k++) x[k * W * H + i] = lut[s.data[i * 4 + k]];
    const t = await this.run('uvdoc.onnx', 'float16', wrapHalf(x), [1, 3, H, W]);
    const raw = t.data, g = raw instanceof Uint16Array ? Float32Array.from(raw, unhalf) : Float32Array.from(raw);
    const gh = 45, gw = 31, out = makeImage(img.w, img.h), n = gh * gw;
    for (let y = 0; y < img.h; y++) {
      const v = y / Math.max(1, img.h - 1) * (gh - 1), y0 = Math.min(gh - 2, v | 0), fy = v - y0;
      for (let c = 0; c < img.w; c++) {
        const u = c / Math.max(1, img.w - 1) * (gw - 1), x0 = Math.min(gw - 2, u | 0), fx = u - x0, i = y0 * gw + x0;
        const mix = (o) => (g[o + i] * (1 - fx) + g[o + i + 1] * fx) * (1 - fy) + (g[o + i + gw] * (1 - fx) + g[o + i + gw + 1] * fx) * fy;
        const px = Math.min(img.w - 1.001, Math.max(0, (mix(0) + 1) / 2 * (img.w - 1))), py = Math.min(img.h - 1.001, Math.max(0, (mix(n) + 1) / 2 * (img.h - 1)));
        const a = px | 0, b = py | 0, dx = px - a, dy = py - b, p = (b * img.w + a) * 4, q = p + img.w * 4, o = (y * img.w + c) * 4;
        for (let k = 0; k < 3; k++) out.data[o + k] = (img.data[p + k] * (1 - dx) + img.data[p + 4 + k] * dx) * (1 - dy) + (img.data[q + k] * (1 - dx) + img.data[q + 4 + k] * dx) * dy;
        out.data[o + 3] = 255;
      }
    }
    return out;
  }

  /** Every line of text on the page (PP-OCRv6 detector): [{ quad, score }]. */
  async detect(img, { maxSide = this.maxSide, minSide = 736, thresh = 0.3, boxThresh = 0.5, unclip = 1.6 } = {}) {
    let k = Math.min(1, maxSide / Math.max(img.w, img.h));
    if (Math.min(img.w, img.h) * k < minSide) k = Math.min(minSide / Math.min(img.w, img.h), maxSide / Math.max(img.w, img.h), 3);
    const w = Math.max(32, Math.round(img.w * k / 32) * 32), h = Math.max(32, Math.round(img.h * k / 32) * 32), r = resize(img, w, h);
    const x = new Float32Array(3 * w * h), mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
    for (let i = 0; i < w * h; i++) for (let q = 0; q < 3; q++) x[q * w * h + i] = (r.data[i * 4 + 2 - q] / 255 - mean[q]) / std[q];
    const m = (await this.run('det.onnx', 'float32', x, [1, 3, h, w])).data;
    return textBoxes(m, w, h, { thresh, boxThresh, unclip }).map((b) => ({ score: b.score, quad: b.quad.map(([a, c]) => [Math.min(img.w, Math.max(0, a * img.w / w)), Math.min(img.h, Math.max(0, c * img.h / h))]) }));
  }

  /** Reads cropped lines (PP-OCRv6 recogniser): [{ text, confidence, chars: [{ c, p, x }] }], x = 0..1 along the line. */
  async read(crops, { batch = this.batch } = {}) {
    const dict = await this.dictionary(), order = crops.map((c, i) => i).sort((a, b) => crops[a].w / crops[a].h - crops[b].w / crops[b].h), res = new Array(crops.length);
    for (let s = 0; s < order.length; s += batch) {
      const ids = order.slice(s, s + batch), H = 48;
      const ws = ids.map((i) => Math.max(16, Math.min(3200, Math.round(H * crops[i].w / crops[i].h)))), W = Math.max(320, Math.ceil(Math.max(...ws) / 8) * 8);
      const x = new Float32Array(ids.length * 3 * H * W);
      ids.forEach((id, n) => { const r = resize(crops[id], ws[n], H); for (let y = 0; y < H; y++) for (let c = 0; c < ws[n]; c++) for (let q = 0; q < 3; q++) x[n * 3 * H * W + q * H * W + y * W + c] = r.data[(y * ws[n] + c) * 4 + 2 - q] / 127.5 - 1; });
      const t = await this.run('rec.onnx', 'float32', x, [ids.length, 3, H, W]), [, T, C] = t.dims, d = t.data;
      ids.forEach((id, n) => {
        const chars = []; let last = 0;
        for (let i = 0; i < T; i++) {
          let b = -1, bi = 0; const o = (n * T + i) * C; for (let c = 0; c < C; c++) if (d[o + c] > b) { b = d[o + c]; bi = c; }
          if (bi && bi !== last) chars.push({ c: dict[bi], p: b, x: Math.min(1, (i + 0.5) / T * W / ws[n]) });
          last = bi;
        }
        while (chars[0]?.c === ' ') chars.shift(); while (chars.at(-1)?.c === ' ') chars.pop();
        res[id] = { text: chars.map((c) => c.c).join(''), confidence: chars.length ? chars.reduce((a, c) => a + c.p, 0) / chars.length : 0, chars };
      });
    }
    return res;
  }

  async dictionary() {
    this.dict ??= ['', ...new TextDecoder().decode(await this.load('dict.txt')).split('\n'), ' '];
    return this.dict;
  }
}

// Text map to rotated boxes: connected areas, tightest rectangle, then grown back to full letter height.
export function textBoxes(m, w, h, { thresh, boxThresh, unclip }) {
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), out = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || m[s] <= thresh) continue;
    let n = 0, cnt = 0; stack[n++] = s; seen[s] = 1; const rows = new Map();
    while (n) {
      const i = stack[--n], x = i % w, y = (i / w) | 0; cnt++;
      const r = rows.get(y); if (!r) rows.set(y, [x, x]); else { if (x < r[0]) r[0] = x; if (x > r[1]) r[1] = x; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && !seen[j] && m[j] > thresh) { seen[j] = 1; stack[n++] = j; } }
    }
    if (cnt < 8) continue;
    const pts = []; for (const [y, [a, b]] of rows) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
    const r = minAreaRect(convexHull(pts)); if (!r || Math.min(r.w, r.h) < 2.5) continue;
    // Average certainty inside the rectangle.
    const c = rectCorners(r), x0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p[0])))), x1 = Math.min(w - 1, Math.ceil(Math.max(...c.map((p) => p[0])))), y0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p[1])))), y1 = Math.min(h - 1, Math.ceil(Math.max(...c.map((p) => p[1]))));
    let sum = 0, k = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const dx = x + 0.5 - r.cx, dy = y + 0.5 - r.cy; if (Math.abs(dx * r.ux + dy * r.uy) <= r.w / 2 && Math.abs(-dx * r.uy + dy * r.ux) <= r.h / 2) { sum += m[y * w + x]; k++; } }
    const score = k ? sum / k : 0; if (score < boxThresh) continue;
    const grow = (r.w * r.h * unclip) / (2 * (r.w + r.h));
    out.push({ score, quad: orderBox(rectCorners({ ...r, w: r.w + 2 * grow, h: r.h + 2 * grow })) });
  }
  return out;
}

// Same corner order for text boxes: left pair and right pair, which suits long thin shapes.
function orderBox(p) {
  const s = [...p].sort((a, b) => a[0] - b[0]), [tl, bl] = s.slice(0, 2).sort((a, b) => a[1] - b[1]), [tr, br] = s.slice(2).sort((a, b) => a[1] - b[1]);
  return [tl, tr, br, bl];
}

/** Cuts one line of text out, level and left to right. Tall narrow boxes are turned. */
export function cropLine(img, q, pad = 0) {
  if (pad) { const c = [0, 1].map((k) => q.reduce((s, p) => s + p[k], 0) / 4), hgt = Math.max(1, dist(q[0], q[3])), wid = Math.max(1, dist(q[0], q[1])); const fx = 1 + 2 * pad * hgt / wid, fy = 1 + 2 * pad; const ux = [(q[1][0] - q[0][0]) / wid, (q[1][1] - q[0][1]) / wid]; q = q.map((p) => { const dx = p[0] - c[0], dy = p[1] - c[1], a = dx * ux[0] + dy * ux[1], b = -dx * ux[1] + dy * ux[0]; return [c[0] + a * fx * ux[0] - b * fy * ux[1], c[1] + a * fx * ux[1] + b * fy * ux[0]]; }); }
  const w = Math.max(4, Math.round(Math.max(dist(q[0], q[1]), dist(q[3], q[2])))), h = Math.max(4, Math.round(Math.max(dist(q[0], q[3]), dist(q[1], q[2]))));
  // Warp straight to a sensible size: big photos do not need a 200 pixel tall line.
  const k = Math.min(1, 96 / Math.min(w, h));
  const c = warpQuad(k < 1 ? img : img, q, Math.max(4, Math.round(w * k)), Math.max(4, Math.round(h * k)));
  return c.h >= c.w * 1.5 ? rotate90(c, 270) : c;
}

// float16 helpers (the flattening network uses half precision).
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function half(v) { f32[0] = v; const x = u32[0], s = (x >> 16) & 0x8000, e = ((x >> 23) & 255) - 112, m = (x >> 13) & 1023; return e <= 0 ? s : e >= 31 ? s | 0x7c00 : s | (e << 10) | m; }
export function unhalf(h) { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15); }
const wrapHalf = (u16) => (typeof Float16Array !== 'undefined' ? new Float16Array(u16.buffer) : u16);
