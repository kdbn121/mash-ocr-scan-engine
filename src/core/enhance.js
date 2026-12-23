// Page clean-up after straightening: small-angle levelling, shadow removal and the scan "looks".
import { toGrey, fitWithin, resize, rotateSmall, integral, makeImage, boxBlur } from './image.js';

export const FILTERS = ['original', 'magic', 'grey', 'bw'];

/** Leftover tilt of the text lines in degrees (positive = lines run downhill to the right). */
export function textSkew(img, limit = 12) {
  const { w, h, g } = toGrey(fitWithin(img, 900));
  const ii = integral(g, w, h), W = w + 1, r = 12, pts = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    const m = (ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
    if (g[y * w + x] < m * 0.82 && x > w * 0.03 && x < w * 0.97 && y > h * 0.03 && y < h * 0.97) pts.push(x - w / 2, y);
  }
  if (pts.length < 600) return 0;
  const step = Math.max(2, 2 * Math.ceil(pts.length / 120000));
  const sharp = (deg) => { // rows are crispest (empty gaps, full lines) at the right angle
    const t = Math.tan(deg * Math.PI / 180), bins = new Float32Array(h * 2);
    for (let i = 0; i < pts.length; i += step) { const b = Math.round(pts[i + 1] - pts[i] * t + h / 2); if (b >= 0 && b < bins.length) bins[b]++; }
    let s = 0; for (let i = 1; i < bins.length; i++) s += (bins[i] - bins[i - 1]) ** 2;
    return s;
  };
  let best = 0, bs = -1;
  const scan = (from, to, d) => { for (let a = from; a <= to + 1e-9; a += d) { const s = sharp(a); if (s > bs) { bs = s; best = a; } } };
  const flat = sharp(0);
  scan(-limit, limit, 0.5); const c = best; scan(c - 0.5, c + 0.5, 0.1);
  return bs > flat * 1.08 ? Math.round(best * 100) / 100 : 0;
}

export function level(img) { const deg = textSkew(img); return deg ? { ...rotateSmall(img, -deg), skew: deg } : { ...img, skew: 0 }; }

// Paper brightness everywhere on the page (text removed), per colour channel, at small size.
function paperMap(img) {
  const s = Math.min(1, 160 / Math.max(img.w, img.h)), w = Math.max(8, Math.round(img.w * s)), h = Math.max(8, Math.round(img.h * s));
  let p = resize(img, w, h);
  for (let pass = 0; pass < 2; pass++) { // local 85th percentile: ignores ink, keeps shadows
    const r = 4, out = makeImage(w, h), buf = new Uint8Array((2 * r + 1) ** 2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) {
      let n = 0;
      for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) buf[n++] = p.data[(yy * w + xx) * 4 + k];
      const v = buf.subarray(0, n).sort(); out.data[(y * w + x) * 4 + k] = pass ? v[n >> 1] : v[Math.floor(n * 0.85)];
      out.data[(y * w + x) * 4 + 3] = 255;
    }
    p = out;
  }
  // Fill in dark blocks that are pictures (a portrait on a licence), not shadows: grow the light
  // areas over them, then shrink back. Wide soft shadows survive this, so they still get removed.
  // The map is extended past the page edge first, so a shadow lying along an edge is kept too.
  const R = 20, P = 2 * R, W = w + 2 * P, H = h + 2 * P;
  for (let k = 0; k < 3; k++) {
    let m = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m[y * W + x] = p.data[(Math.min(h - 1, Math.max(0, y - P)) * w + Math.min(w - 1, Math.max(0, x - P))) * 4 + k];
    for (const light of [true, false]) for (const across of [true, false]) {
      const o = new Uint8Array(W * H), step = across ? 1 : W, n = across ? W : H;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, at = across ? x : y; let v = m[i]; for (let q = -Math.min(R, at), e = Math.min(R, n - 1 - at); q <= e; q++) { const t = m[i + q * step]; if (light ? t > v : t < v) v = t; } o[i] = v; }
      m = o;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.data[(y * w + x) * 4 + k] = m[(y + P) * W + x + P];
  }
  for (let k = 0; k < 3; k++) { const c = new Uint8ClampedArray(w * h); for (let i = 0; i < c.length; i++) c[i] = p.data[i * 4 + k]; const b = boxBlur(c, w, h, 3); for (let i = 0; i < c.length; i++) p.data[i * 4 + k] = b[i]; }
  // Coloured paper (a pink licence) keeps its colour: only brightness is evened out.
  const mid = [0, 1, 2].map((k) => { const v = []; for (let i = 0; i < w * h; i++) v.push(p.data[i * 4 + k]); return v.sort((x, y) => x - y)[v.length >> 1]; }), top = Math.max(...mid);
  if (top && 1 - Math.min(...mid) / top > 0.13) for (let i = 0; i < w * h; i++) { const l = Math.max(p.data[i * 4], p.data[i * 4 + 1], p.data[i * 4 + 2]); p.data[i * 4] = p.data[i * 4 + 1] = p.data[i * 4 + 2] = l; }
  return p;
}

// Divides the page by its paper brightness, so shadows and yellow light turn into clean white.
function flatten(img, strength = 1) {
  const m = paperMap(img), out = makeImage(img.w, img.h), fx = (m.w - 1) / Math.max(1, img.w - 1), fy = (m.h - 1) / Math.max(1, img.h - 1);
  for (let y = 0; y < img.h; y++) {
    const v = y * fy, y0 = Math.min(m.h - 2, v | 0), dy = v - y0;
    for (let x = 0; x < img.w; x++) {
      const u = x * fx, x0 = Math.min(m.w - 2, u | 0), dx = u - x0, i = (y0 * m.w + x0) * 4, j = i + m.w * 4, o = (y * img.w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const bg = (m.data[i + k] * (1 - dx) + m.data[i + 4 + k] * dx) * (1 - dy) + (m.data[j + k] * (1 - dx) + m.data[j + 4 + k] * dx) * dy;
        const gain = Math.min(6, 245 / Math.max(24, bg));
        out.data[o + k] = img.data[o + k] * (1 + (gain - 1) * strength);
      }
      out.data[o + 3] = 255;
    }
  }
  return out;
}

// Black and white with a local threshold (Sauvola): copes with uneven light and faint print.
function sauvola(img, k = 0.22) {
  const { w, h, g } = toGrey(img), sq = new Float64Array(w * h); for (let i = 0; i < sq.length; i++) sq[i] = g[i] * g[i];
  const A = integral(g, w, h), B = integral(sq, w, h), W = w + 1, r = Math.max(9, Math.round(Math.max(w, h) / 90)), out = makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1), n = (x1 - x0) * (y1 - y0);
    const m = (A[y1 * W + x1] - A[y0 * W + x1] - A[y1 * W + x0] + A[y0 * W + x0]) / n, v = (B[y1 * W + x1] - B[y0 * W + x1] - B[y1 * W + x0] + B[y0 * W + x0]) / n - m * m;
    const c = g[y * w + x] > m * (1 + k * (Math.sqrt(Math.max(0, v)) / 128 - 1)) ? 255 : 0, o = (y * w + x) * 4;
    out.data[o] = out.data[o + 1] = out.data[o + 2] = c; out.data[o + 3] = 255;
  }
  return out;
}

/** original | magic (white paper, vivid ink, no shadows) | grey | bw */
export function applyFilter(img, name = 'magic') {
  if (name === 'original') return img;
  if (!FILTERS.includes(name)) throw new Error(`Unknown filter: ${name}`);
  const f = flatten(img);
  if (name === 'bw') return sauvola(f);
  for (let o = 0; o < f.data.length; o += 4) {
    let r = f.data[o], g = f.data[o + 1], b = f.data[o + 2];
    const l = (r * 77 + g * 150 + b * 29) >> 8;
    if (name === 'grey') { const v = (l - 24) * 1.13; f.data[o] = f.data[o + 1] = f.data[o + 2] = v; continue; }
    const sat = 1.18, c = (v) => (l + (v - l) * sat - 26) * 1.145;
    f.data[o] = c(r); f.data[o + 1] = c(g); f.data[o + 2] = c(b);
  }
  return f;
}

/** Gentle version for the text reader: evens out light, keeps every grey level of the strokes. */
export const forReading = (img) => flatten(img, 0.85);

/** How usable the photo is: { sharpness, brightness, glare, advice[] }. */
export function photoQuality(img) {
  const { w, h, g } = toGrey(fitWithin(img, 1000));
  let sum = 0, hot = 0; for (const v of g) { sum += v; if (v > 252) hot++; }
  const tiles = [];
  for (let ty = 0; ty < 8; ty++) for (let tx = 0; tx < 8; tx++) { // sharpest quarter of the tiles: blank paper is not blur
    let s = 0, s2 = 0, n = 0;
    for (let y = Math.max(1, Math.floor(ty * h / 8)); y < Math.min(h - 1, Math.floor((ty + 1) * h / 8)); y++) for (let x = Math.max(1, Math.floor(tx * w / 8)); x < Math.min(w - 1, Math.floor((tx + 1) * w / 8)); x++) { const i = y * w + x, l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; s += l; s2 += l * l; n++; }
    if (n) tiles.push(s2 / n - (s / n) ** 2);
  }
  tiles.sort((a, b) => b - a);
  const sharpness = Math.round(tiles.slice(0, 16).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(16, tiles.length))), brightness = Math.round(sum / g.length), glare = Math.round(hot / g.length * 1000) / 10;
  const advice = [];
  if (sharpness < 60) advice.push('The photo looks blurred. Hold the phone still and tap the page to focus.');
  if (brightness < 60) advice.push('The photo is dark. Move to better light.');
  if (Math.max(img.w, img.h) < 900) advice.push('The photo is small. Move closer or use a higher camera setting.');
  return { sharpness, brightness, glare, advice };
}
