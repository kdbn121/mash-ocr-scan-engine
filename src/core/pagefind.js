// Finds the page in a photo. Two independent finders (a small neural network and classical
// edge lines) propose corners, each proposal is snapped to the real paper edge, and the one
// with the best measured edge support wins. Every result carries a confidence, so an app
// can open the manual corner screen by itself when the finder is not sure.
import { orderQuad, isConvex, polyArea, dist, lineIntersect } from './geometry.js';
import { resize, boxBlur, rotate90 } from './image.js';

const WORK = 640;

// Strongest colour change at every pixel, over R, G and B (paper on a similar-grey table still differs in colour).
function edges(img) {
  const { w, h, data } = img, gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  const ch = [0, 1, 2].map((k) => { const p = new Uint8ClampedArray(w * h); for (let i = 0; i < p.length; i++) p[i] = data[i * 4 + k]; return boxBlur(p, w, h, 1); });
  for (const p of ch) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const a = p[i - w + 1] + 2 * p[i + 1] + p[i + w + 1] - p[i - w - 1] - 2 * p[i - 1] - p[i + w - 1];
    const b = p[i + w - 1] + 2 * p[i + w] + p[i + w + 1] - p[i - w - 1] - 2 * p[i - w] - p[i - w + 1];
    const m = Math.hypot(a, b);
    if (m > mag[i]) { mag[i] = m; gx[i] = a; gy[i] = b; }
  }
  return { w, h, gx, gy, mag };
}

function percentile(arr, p) { const v = []; const step = Math.max(1, Math.floor(arr.length / 20000)); for (let i = 0; i < arr.length; i += step) v.push(arr[i]); v.sort((a, b) => a - b); return v[Math.floor(v.length * p)]; }

// Share of each side that lies on a real edge running in the side's direction. Returns the 4 shares.
function support(E, quad, thr) {
  return [0, 1, 2, 3].map((k) => {
    const a = quad[k], b = quad[(k + 1) % 4], L = dist(a, b), n = Math.max(8, Math.round(L / 3));
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    let hit = 0, seen = 0, power = 0;
    for (let i = 1; i < n; i++) {
      const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n;
      if (x < 2 || y < 2 || x > E.w - 3 || y > E.h - 3) continue; // side runs along the photo border
      seen++;
      let top = 0;
      for (let t = -2; t <= 2; t++) { const j = Math.round(y + ny * t) * E.w + Math.round(x + nx * t), m = E.mag[j]; if (m > thr && m > top && Math.abs(E.gx[j] * nx + E.gy[j] * ny) > 0.8 * m) top = m; }
      if (top) { hit++; power += Math.min(1, top / E.strong); }
    }
    // The paper's own edge is stronger than the edge of the shadow it throws on the table.
    return seen < n * 0.3 ? 0.55 : (0.75 * hit + 0.25 * power) / seen;
  });
}

const inside = (q, x, y) => q.every((a, i) => { const b = q[(i + 1) % 4]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) > -2 * Math.hypot(b[0] - a[0], b[1] - a[1]); });

function scoreQuad(E, q, thr) {
  if (!q || !isConvex(q)) return { score: 0, sides: [0, 0, 0, 0] };
  const area = polyArea(q) / (E.w * E.h);
  if (area < 0.04) return { score: 0, sides: [0, 0, 0, 0] };
  const sides = support(E, q, thr), mean = (sides[0] + sides[1] + sides[2] + sides[3]) / 4, min = Math.min(...sides);
  return { score: (0.55 * mean + 0.45 * min) * (0.72 + 0.28 * Math.min(1, area / 0.45)), sides };
}

// Moves each side onto the strongest nearby edge: samples across the side, then a robust line fit.
function snap(E, quad, reach, thr) {
  const lines = [];
  for (let k = 0; k < 4; k++) {
    const a = quad[k], b = quad[(k + 1) % 4], L = dist(a, b);
    if (L < 10) return quad;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L, pts = [];
    for (let i = 2; i <= 38; i++) {
      const x = a[0] + (b[0] - a[0]) * i / 40, y = a[1] + (b[1] - a[1]) * i / 40;
      let best = thr * 0.6, bt = null;
      for (let t = -reach; t <= reach; t += 0.5) {
        const px = Math.round(x + nx * t), py = Math.round(y + ny * t);
        if (px < 1 || py < 1 || px >= E.w - 1 || py >= E.h - 1) continue;
        const j = py * E.w + px, v = Math.abs(E.gx[j] * nx + E.gy[j] * ny) * (1 - 0.35 * Math.abs(t) / reach);
        if (v > best) { best = v; bt = t; }
      }
      if (bt !== null) pts.push([x + nx * bt, y + ny * bt]);
    }
    const orig = { nx, ny, d: nx * a[0] + ny * a[1] };
    let bestLine = null, bestIn = 0;
    for (let i = 0; i < pts.length; i++) for (let j = i + 6; j < pts.length; j += 3) {
      const l = dist(pts[i], pts[j]); if (l < L * 0.2) continue;
      const ax = -(pts[j][1] - pts[i][1]) / l, ay = (pts[j][0] - pts[i][0]) / l, d = ax * pts[i][0] + ay * pts[i][1];
      let n = 0; for (const p of pts) if (Math.abs(ax * p[0] + ay * p[1] - d) < 1.3) n++;
      if (n > bestIn) { bestIn = n; bestLine = { nx: ax, ny: ay, d }; }
    }
    if (!bestLine || bestIn < 12) { lines.push(orig); continue; }
    // Least squares on the points that agree.
    const good = pts.filter((p) => Math.abs(bestLine.nx * p[0] + bestLine.ny * p[1] - bestLine.d) < 1.6);
    const mx = good.reduce((s, p) => s + p[0], 0) / good.length, my = good.reduce((s, p) => s + p[1], 0) / good.length;
    let sxx = 0, syy = 0, sxy = 0; for (const p of good) { sxx += (p[0] - mx) ** 2; syy += (p[1] - my) ** 2; sxy += (p[0] - mx) * (p[1] - my); }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ax = -Math.sin(th), ay = Math.cos(th);
    lines.push({ nx: ax, ny: ay, d: ax * mx + ay * my });
  }
  const out = [0, 1, 2, 3].map((k) => lineIntersect(lines[(k + 3) % 4], lines[k]));
  if (out.some((p, k) => !p || dist(p, quad[k]) > reach * 3) || !isConvex(out)) return quad;
  return out;
}

// Classical finder: Hough lines, then every sensible pair of opposite sides.
function lineQuads(E, thr) {
  const { w, h, gx, gy, mag } = E, NT = 180, R = Math.ceil(Math.hypot(w, h)), acc = new Float32Array(NT * (2 * R + 1));
  const cs = [], sn = []; for (let t = 0; t < NT; t++) { cs.push(Math.cos(t * Math.PI / NT)); sn.push(Math.sin(t * Math.PI / NT)); }
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i]; if (m < thr) continue;
    const ux = gx[i] / m, uy = gy[i] / m, sx = Math.round(ux), sy = Math.round(uy); // thin edges: keep only the ridge
    if (mag[i + sy * w + sx] > m || mag[i - sy * w - sx] >= m) continue;
    const t0 = Math.round(Math.atan2(gy[i], gx[i]) / Math.PI * NT);
    for (let dt = -2; dt <= 2; dt++) { const t = ((t0 + dt) % NT + NT) % NT; acc[t * (2 * R + 1) + Math.round(x * cs[t] + y * sn[t]) + R] += 1; }
  }
  const peaks = [];
  const minVotes = Math.min(w, h) * 0.12;
  for (let n = 0; n < 24; n++) {
    let b = 0, bi = -1; for (let i = 0; i < acc.length; i++) if (acc[i] > b) { b = acc[i]; bi = i; }
    if (b < minVotes) break;
    const t = Math.floor(bi / (2 * R + 1)), r = bi % (2 * R + 1) - R;
    peaks.push({ nx: cs[t], ny: sn[t], d: r, t });
    for (let dt = -6; dt <= 6; dt++) { let tt = t + dt, s = 1; if (tt < 0) { tt += NT; s = -1; } else if (tt >= NT) { tt -= NT; s = -1; } for (let dr = -8; dr <= 8; dr++) { const rr = s * r + dr + R; if (rr >= 0 && rr <= 2 * R) acc[tt * (2 * R + 1) + rr] = 0; } }
  }
  const ang = (a, b) => { const d = Math.abs(a.t - b.t); return Math.min(d, NT - d); };
  const pairs = [];
  for (let i = 0; i < peaks.length; i++) for (let j = i + 1; j < peaks.length; j++) if (ang(peaks[i], peaks[j]) < 32) pairs.push([peaks[i], peaks[j]]);
  const out = [];
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const [a, b] = pairs[i], [c, d] = pairs[j];
    if (Math.min(ang(a, c), ang(a, d), ang(b, c), ang(b, d)) < 45) continue;
    const p = [lineIntersect(a, c), lineIntersect(c, b), lineIntersect(b, d), lineIntersect(d, a)];
    if (p.some((q) => !q || q[0] < -w * 0.06 || q[1] < -h * 0.06 || q[0] > w * 1.06 || q[1] > h * 1.06)) continue;
    const q = orderQuad(p.map(([x, y]) => [Math.min(w - 1, Math.max(0, x)), Math.min(h - 1, Math.max(0, y))]));
    if (isConvex(q) && polyArea(q) > w * h * 0.06) out.push(q);
  }
  return out;
}

/**
 * Finds the page. `propose` (optional) is the neural finder: async (img) => { quad, confidence } or null.
 * `findText` (optional): async (img) => [{ quad }]. Protects the words: a table, a fold or a title box
 * inside a page can look like a page, so any outline that would cut text off loses its marks.
 * Returns { quad: [tl, tr, br, bl] in photo pixels, confidence 0..1, method, needsReview }.
 */
export async function findPage(img, propose = null, findText = null) {
  const k = Math.min(1, WORK / Math.max(img.w, img.h));
  const small = resize(img, Math.max(32, Math.round(img.w * k)), Math.max(32, Math.round(img.h * k)));
  const sx = img.w / small.w, sy = img.h / small.h;
  const E = edges(small), thr = Math.max(28, percentile(E.mag, 0.86)), reach = Math.max(6, Math.max(small.w, small.h) * 0.022);
  E.strong = Math.max(thr * 1.5, percentile(E.mag, 0.985));
  const cands = [];
  const add = (q, method, prior) => {
    const s0 = scoreQuad(E, q, thr), t = snap(E, q, reach, thr), s1 = scoreQuad(E, t, thr);
    const [quad, s] = s1.score >= s0.score ? [t, s1] : [q, s0];
    cands.push({ quad, method, score: s.score, prior, sides: s.sides });
  };
  if (propose) {
    const take = (r, back) => { if (r?.quad && isConvex(r.quad)) add(orderQuad(r.quad.map(back)), 'neural', r.confidence); };
    take(await propose(small), (p) => p);
    if (!cands.length || cands[0].prior < 0.85 || cands[0].score < 0.7) { // unsure: ask again with the photo turned
      take(await propose(rotate90(small, 90)), ([x, y]) => [y, small.h - x]);
      take(await propose(rotate90(small, 270)), ([x, y]) => [small.w - y, x]);
    }
  }
  const lq = lineQuads(E, thr).map((q) => ({ q, s: scoreQuad(E, q, thr).score })).sort((a, b) => b.s - a.s).slice(0, 6);
  for (const { q } of lq) add(q, 'edges', 0);
  // The network knows what a page looks like; edges know exactly where it ends. Agreement counts most.
  const nets = cands.filter((c) => c.method === 'neural').sort((a, b) => 0.55 * b.prior + 0.45 * b.score - 0.55 * a.prior - 0.45 * a.score);
  for (const c of cands) {
    const n = nets[0];
    const near = n && c !== n ? Math.max(...c.quad.map((p, i) => dist(p, n.quad[i]))) / Math.max(small.w, small.h) : null;
    // A network guess with a side that lies on no edge at all is not trusted over real edges.
    const trust = n ? n.prior * Math.min(1, Math.min(...n.sides) / 0.5) : 0;
    c.total = c.method === 'neural' ? (0.55 * c.prior + 0.45 * c.score) * (Math.min(...c.sides) < 0.2 ? 0.7 : 1) : n ? (near < 0.04 ? 0.55 * n.prior + 0.45 * c.score : 0.8 * c.score * (1 - 0.6 * trust)) : 0.8 * c.score;
  }
  if (findText && cands.length) {
    const boxes = (await findText(img)).map(({ quad }) => ({ a: polyArea(quad), c: [0, 1].map((k) => (quad[0][k] + quad[1][k] + quad[2][k] + quad[3][k]) / 4) })).map((b) => ({ a: b.a, x: b.c[0] / sx, y: b.c[1] / sy }));
    const sum = boxes.reduce((n, b) => n + b.a, 0);
    if (boxes.length > 1) for (const c of cands) {
      c.keeps = boxes.reduce((n, b) => n + (inside(c.quad, b.x, b.y) ? b.a : 0), 0) / sum;
      if (c.keeps < 0.93) c.total *= 0.75 * c.keeps ** 2;
    }
  }
  cands.sort((a, b) => b.total - a.total);
  const best = cands[0];
  const full = [[0, 0], [img.w, 0], [img.w, img.h], [0, img.h]];
  if (!best || best.total < 0.38) return { quad: full, confidence: best ? best.total : 0, method: 'whole photo', needsReview: true };
  const quad = best.quad.map(([x, y]) => [Math.min(img.w, Math.max(0, (x + 0.5) * sx)), Math.min(img.h, Math.max(0, (y + 0.5) * sy))]);
  return { quad, confidence: Math.min(1, best.total), method: best.method, needsReview: best.keeps < 0.93 || best.total < 0.62 || Math.min(...best.sides) < 0.35 };
}
