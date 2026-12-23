// Geometry for page alignment: perspective maths, corner ordering, true paper shape.
// Plain JavaScript, no dependencies: the same file runs in Node and in the browser.

/** Solves the 3x3 perspective matrix (row-major, h33 = 1) that sends each src point to its dst point. */
export function homography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-10) return null; // three corners on one line
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      if (f) for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1];
}

export function applyH(H, [x, y]) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function polyArea(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}

/** Puts any 4 corners in the order top-left, top-right, bottom-right, bottom-left. */
export function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const ring = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0;
  for (let i = 1; i < 4; i++) if (ring[i][0] + ring[i][1] < ring[k][0] + ring[k][1]) k = i;
  return [0, 1, 2, 3].map((i) => ring[(k + i) % 4].slice());
}

export function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-6) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

export function lineIntersect(a, b) { // lines as {nx, ny, d}: nx*x + ny*y = d
  const det = a.nx * b.ny - b.nx * a.ny;
  if (Math.abs(det) < 1e-9) return null;
  return [(a.d * b.ny - b.d * a.ny) / det, (a.nx * b.d - b.nx * a.d) / det];
}

export function convexHull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const q of list) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return [...half(p), ...half([...p].reverse())];
}

/** Smallest rotated rectangle around a hull: {cx, cy, w, h, ux, uy} where (ux, uy) is the direction of w. */
export function minAreaRect(hull) {
  let best = null;
  const n = hull.length;
  for (let i = 0; i < n; i++) {
    const a = hull[i], b = hull[(i + 1) % n], len = dist(a, b);
    if (len < 1e-9) continue;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of hull) { const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux; if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v; }
    const w = x1 - x0, h = y1 - y0;
    if (!best || w * h < best.area) { const u = (x0 + x1) / 2, v = (y0 + y1) / 2; best = { area: w * h, w, h, ux, uy, cx: u * ux - v * uy, cy: u * uy + v * ux }; }
  }
  return best;
}

export function rectCorners({ cx, cy, w, h, ux, uy }) {
  const c = (sx, sy) => [cx + sx * w / 2 * ux - sy * h / 2 * uy, cy + sx * w / 2 * uy + sy * h / 2 * ux];
  return [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)];
}

// Known paper and card shapes (long side / short side).
export const PAPERS = { A4: 297 / 210, Letter: 11 / 8.5, Legal: 14 / 8.5, 'ID card': 85.6 / 53.98, Passport: 125 / 88, Square: 1 };

/**
 * True shape of a flat page photographed at an angle (method of Zhang and He, whiteboard
 * scanning, 2006): works out the camera's focal length from the four corners, then the real
 * width to height ratio. Falls back to side lengths when the page is almost square-on.
 */
export function trueAspect(quad, imgW, imgH) {
  const [tl, tr, br, bl] = quad;
  const simple = ((dist(tl, tr) + dist(bl, br)) / 2) / Math.max(1e-6, (dist(tl, bl) + dist(tr, br)) / 2);
  const u0 = imgW / 2, v0 = imgH / 2;
  const m = [tl, tr, bl, br].map(([x, y]) => [x - u0, y - v0, 1]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const [m1, m2, m3, m4] = m;
  const d2 = dot(cross(m2, m4), m3), d3 = dot(cross(m3, m4), m2);
  if (Math.abs(d2) < 1e-9 || Math.abs(d3) < 1e-9) return simple;
  const k2 = dot(cross(m1, m4), m3) / d2, k3 = dot(cross(m1, m4), m2) / d3;
  const n2 = m2.map((v, i) => k2 * v - m1[i]), n3 = m3.map((v, i) => k3 * v - m1[i]);
  if (Math.abs(n2[2]) < 2e-5 || Math.abs(n3[2]) < 2e-5) return simple;
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  const diag = Math.hypot(imgW, imgH);
  if (!(f2 > (0.45 * diag) ** 2 && f2 < (4 * diag) ** 2)) return simple; // no real camera has this focal length
  const len = (n) => (n[0] * n[0] + n[1] * n[1]) / f2 + n[2] * n[2];
  const r = Math.sqrt(len(n2) / len(n3));
  return r > simple / 1.8 && r < simple * 1.8 ? r : simple;
}

/** Output size for a straightened page. paper: 'auto' (snap to a known shape within 3%), a PAPERS name, or 'free'. */
export function outputSize(quad, imgW, imgH, { paper = 'auto', maxSide = 3000 } = {}) {
  const [tl, tr, br, bl] = quad;
  const w0 = Math.max(dist(tl, tr), dist(bl, br)), h0 = Math.max(dist(tl, bl), dist(tr, br));
  let r = trueAspect(quad, imgW, imgH), name = null;
  const landscape = r >= 1, long = landscape ? r : 1 / r;
  if (PAPERS[paper]) { r = landscape ? PAPERS[paper] : 1 / PAPERS[paper]; name = paper; }
  else if (paper === 'auto') {
    const hit = Object.entries(PAPERS).map(([k, v]) => [k, Math.abs(long / v - 1), v]).sort((a, b) => a[1] - b[1])[0];
    if (hit[1] < 0.03) { name = hit[0]; r = landscape ? hit[2] : 1 / hit[2]; }
  }
  let w = Math.max(w0, h0 * r), h = w / r;
  const k = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(8, Math.round(w * k)), height: Math.max(8, Math.round(h * k)), paper: name };
}
