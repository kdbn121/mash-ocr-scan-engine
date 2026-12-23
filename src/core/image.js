// Pixel work shared by every step. An image is { w, h, data } with RGBA bytes.
// Plain JavaScript, no dependencies: runs in Node and in the browser.
import { homography, outputSize } from './geometry.js';

export const makeImage = (w, h) => ({ w, h, data: new Uint8ClampedArray(w * h * 4) });

export function toGrey({ w, h, data }) {
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, o = 0; i < g.length; i++, o += 4) g[i] = (data[o] * 77 + data[o + 1] * 150 + data[o + 2] * 29) >> 8;
  return { w, h, g };
}

/** Resize: averages source pixels when shrinking (keeps thin strokes), bilinear when growing. */
export function resize(img, nw, nh) {
  const { w, h, data } = img;
  if (nw === w && nh === h) return img;
  const axis = (n, m) => { // for each output pixel: first source index and its weights
    const s = n / m, out = [];
    for (let i = 0; i < m; i++) {
      let a, b;
      if (s > 1) { a = i * s; b = (i + 1) * s; } else { const c = (i + 0.5) * s - 0.5; a = c; b = c + 1; }
      const i0 = Math.floor(a), i1 = Math.ceil(b), ws = [], ix = [];
      let sum = 0;
      if (s > 1) for (let k = i0; k < i1; k++) { const v = Math.min(k + 1, b) - Math.max(k, a); if (v > 1e-6) { ix.push(Math.min(n - 1, Math.max(0, k))); ws.push(v); sum += v; } }
      else { const f = a - i0; ix.push(Math.max(0, i0), Math.min(n - 1, i0 + 1)); ws.push(1 - f, f); sum = 1; }
      out.push([ix, ws.map((v) => v / sum)]);
    }
    return out;
  };
  const X = axis(w, nw), Y = axis(h, nh), tmp = new Float32Array(nw * h * 3);
  for (let x = 0; x < nw; x++) {
    const [ix, ws] = X[x];
    for (let y = 0; y < h; y++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < ix.length; k++) { const o = (y * w + ix[k]) * 4, v = ws[k]; r += data[o] * v; g += data[o + 1] * v; b += data[o + 2] * v; }
      const t = (y * nw + x) * 3; tmp[t] = r; tmp[t + 1] = g; tmp[t + 2] = b;
    }
  }
  const out = makeImage(nw, nh);
  for (let y = 0; y < nh; y++) {
    const [iy, ws] = Y[y];
    for (let x = 0; x < nw; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < iy.length; k++) { const t = (iy[k] * nw + x) * 3, v = ws[k]; r += tmp[t] * v; g += tmp[t + 1] * v; b += tmp[t + 2] * v; }
      const o = (y * nw + x) * 4; out.data[o] = r; out.data[o + 1] = g; out.data[o + 2] = b; out.data[o + 3] = 255;
    }
  }
  return out;
}

export function fitWithin(img, maxSide) {
  const k = maxSide / Math.max(img.w, img.h);
  return k >= 1 ? img : resize(img, Math.max(1, Math.round(img.w * k)), Math.max(1, Math.round(img.h * k)));
}

/** Quarter turns clockwise: 0, 90, 180 or 270. */
export function rotate90(img, deg) {
  deg = ((deg % 360) + 360) % 360;
  if (!deg) return img;
  const { w, h } = img, src = new Uint32Array(img.data.buffer, img.data.byteOffset, w * h);
  const out = deg === 180 ? makeImage(w, h) : makeImage(h, w), dst = new Uint32Array(out.data.buffer);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = src[y * w + x];
    if (deg === 90) dst[x * h + (h - 1 - y)] = v;
    else if (deg === 180) dst[(h - 1 - y) * w + (w - 1 - x)] = v;
    else dst[(w - 1 - x) * h + y] = v;
  }
  return out;
}

/** Reads the area inside `quad` (tl, tr, br, bl) and lays it out flat as a w x h image. */
export function warpQuad(img, quad, w, h) {
  const H = homography([[0, 0], [w, 0], [w, h], [0, h]], quad);
  if (!H) throw new Error('These corners do not make a page shape');
  const out = makeImage(w, h), { data: s, w: sw, h: sh } = img, d = out.data;
  for (let y = 0; y < h; y++) {
    const py = y + 0.5;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5, q = H[6] * px + H[7] * py + 1;
      let u = (H[0] * px + H[1] * py + H[2]) / q - 0.5, v = (H[3] * px + H[4] * py + H[5]) / q - 0.5;
      u = u < 0 ? 0 : u > sw - 1 ? sw - 1 : u; v = v < 0 ? 0 : v > sh - 1 ? sh - 1 : v;
      const x0 = u | 0, y0 = v | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0, fx = u - x0, fy = v - y0;
      const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, e = (y1 * sw + x1) * 4;
      const wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, we = fx * fy, o = (y * w + x) * 4;
      d[o] = s[a] * wa + s[b] * wb + s[c] * wc + s[e] * we;
      d[o + 1] = s[a + 1] * wa + s[b + 1] * wb + s[c + 1] * wc + s[e + 1] * we;
      d[o + 2] = s[a + 2] * wa + s[b + 2] * wb + s[c + 2] * wc + s[e + 2] * we;
      d[o + 3] = 255;
    }
  }
  return out;
}

/** Straight front view of the page inside `quad`, in its true proportions. */
export function straighten(img, quad, opts = {}) {
  const { width, height, paper } = outputSize(quad, img.w, img.h, opts);
  return { ...warpQuad(img, quad, width, height), paper };
}

/** Turns by a small angle (degrees, positive = clockwise) and fills the edges with paper colour. */
export function rotateSmall(img, deg) {
  if (Math.abs(deg) < 0.05) return img;
  const { w, h, data: s } = img, a = -deg * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a), out = makeImage(w, h), d = out.data;
  const fill = [0, 1, 2].map((k) => { const v = []; for (let i = 0; i < 400; i++) v.push(s[Math.floor(i / 400 * w * h) * 4 + k]); return v.sort((x, y) => x - y)[300]; });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = x - w / 2, dy = y - h / 2, u = cs * dx - sn * dy + w / 2, v = sn * dx + cs * dy + h / 2, o = (y * w + x) * 4;
    d[o + 3] = 255;
    if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) { d[o] = fill[0]; d[o + 1] = fill[1]; d[o + 2] = fill[2]; continue; }
    const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, i = (y0 * w + x0) * 4, j = i + w * 4;
    for (let k = 0; k < 3; k++) d[o + k] = (s[i + k] * (1 - fx) + s[i + 4 + k] * fx) * (1 - fy) + (s[j + k] * (1 - fx) + s[j + 4 + k] * fx) * fy;
  }
  return out;
}

export function integral(g, w, h) {
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) { let row = 0; for (let x = 1; x <= w; x++) { row += g[(y - 1) * w + x - 1]; ii[y * (w + 1) + x] = ii[(y - 1) * (w + 1) + x] + row; } }
  return ii;
}

export function boxBlur(g, w, h, r) {
  const ii = integral(g, w, h), out = new Float32Array(w * h), W = w + 1;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1); out[y * w + x] = (ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0]) / ((x1 - x0) * (y1 - y0)); }
  }
  return out;
}
