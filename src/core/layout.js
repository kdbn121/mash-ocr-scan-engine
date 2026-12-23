// From loose text boxes to a page a person can read: lines in reading order, columns,
// paragraphs, tables, plain text and Markdown.
import { dist } from './geometry.js';

const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

function boxOf(b) {
  const xs = b.quad.map((p) => p[0]), ys = b.quad.map((p) => p[1]);
  return { ...b, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), cy: (ys[0] + ys[1] + ys[2] + ys[3]) / 4, h: (dist(b.quad[0], b.quad[3]) + dist(b.quad[1], b.quad[2])) / 2 };
}

// Boxes that sit on the same printed row.
function rowsOf(boxes) {
  const rows = [];
  for (const b of [...boxes].sort((a, c) => a.cy - c.cy)) {
    let hit = null, hv = 0;
    for (const r of rows.slice(-6)) { const o = Math.min(r.y1, b.y1) - Math.max(r.y0, b.y0), v = o / Math.min(r.y1 - r.y0, b.y1 - b.y0); if (v > 0.5 && v > hv && Math.abs(r.cy - b.cy) < 0.6 * Math.min(r.h, b.h)) { hit = r; hv = v; } }
    if (hit) { hit.items.push(b); const n = hit.items.length; hit.cy += (b.cy - hit.cy) / n; hit.h = med(hit.items.map((i) => i.h)); hit.y0 = Math.min(hit.y0, b.y0); hit.y1 = Math.max(hit.y1, b.y1); }
    else rows.push({ items: [b], cy: b.cy, y0: b.y0, y1: b.y1, h: b.h });
  }
  for (const r of rows) r.items.sort((a, b) => a.x0 - b.x0);
  return rows.sort((a, b) => a.cy - b.cy);
}

// Splits the page at clear white gutters (columns) and wide gaps (bands), top level first.
function cut(boxes, H, depth = 0) {
  if (boxes.length < 4 || depth > 6) return [boxes];
  const gap = (lo, hi, min) => { const s = [...boxes].sort((a, b) => a[lo] - b[lo]); let end = s[0][hi], best = null; for (let i = 1; i < s.length; i++) { const g = s[i][lo] - end; if (g > min && (!best || g > best.g)) best = { g, at: end + g / 2 }; end = Math.max(end, s[i][hi]); } return best; };
  const v = gap('x0', 'x1', H * 1.2);
  if (v) {
    const L = boxes.filter((b) => b.x1 <= v.at), R = boxes.filter((b) => b.x0 >= v.at);
    // Text columns, not a table: both sides are long lines whose rows do not line up one to one.
    const long = (s) => med(s.map((b) => b.x1 - b.x0)) > H * 9;
    if (L.length > 2 && R.length > 2 && long(L) && long(R)) return [...cut(L, H, depth + 1), ...cut(R, H, depth + 1)];
  }
  const ys = [...boxes].sort((a, b) => a.y0 - b.y0); let end = ys[0].y1, bands = [[ys[0]]];
  for (const b of ys.slice(1)) { if (b.y0 - end > H * 0.15) bands.push([]); bands.at(-1).push(b); end = Math.max(end, b.y1); }
  if (bands.length > 1 && !v) {
    // A full-width heading can hide a gutter below it: take it off and look again.
    for (let i = 1; i < bands.length - 1; i++) { const rest = bands.slice(i).flat(), t = cut(rest, H, 7 - 1); if (t.length > 1) return [bands.slice(0, i).flat(), ...t]; if (i > 5) break; }
  }
  return [boxes];
}

// Neighbouring rows whose cells line up in columns become a table.
function tables(rows, H) {
  const out = []; let run = [];
  const cells = (r) => { const c = []; for (const b of r.items) { const l = c.at(-1); if (l && b.x0 - l.x1 < H * 0.9) { l.text += ` ${b.text}`; l.x1 = b.x1; } else c.push({ text: b.text, x0: b.x0, x1: b.x1 }); } return c; };
  const flush = () => {
    if (run.length >= 3) {
      const cols = [];
      for (const { c } of run) for (const k of c) { const hit = cols.find((q) => Math.min(q.x1, k.x1) - Math.max(q.x0, k.x0) > 0.3 * Math.min(q.x1 - q.x0, k.x1 - k.x0)); if (hit) { hit.x0 = Math.min(hit.x0, k.x0); hit.x1 = Math.max(hit.x1, k.x1); hit.n++; } else cols.push({ x0: k.x0, x1: k.x1, n: 1 }); }
      cols.sort((a, b) => a.x0 - b.x0);
      if (cols.length >= 2 && cols.length <= 14 && cols.filter((q) => q.n >= run.length * 0.4).length >= 2) {
        const grid = run.map(({ c }) => { const g = Array(cols.length).fill(''); for (const k of c) { let b = 0, bv = -Infinity; cols.forEach((q, i) => { const v = Math.min(q.x1, k.x1) - Math.max(q.x0, k.x0); if (v > bv) { bv = v; b = i; } }); g[b] = g[b] ? `${g[b]} ${k.text}` : k.text; } return g; });
        out.push({ type: 'table', rows: grid, y0: run[0].r.y0, y1: run.at(-1).r.y1 }); run = []; return;
      }
    }
    for (const { r } of run) out.push({ type: 'row', r });
    run = [];
  };
  let prev = null;
  for (const r of rows) {
    const c = cells(r);
    if (prev && r.y0 - prev.y1 > H * 3) flush();
    if (c.length >= 2 && !(c.length === 2 && c.some((k) => k.x1 - k.x0 > H * 32))) run.push({ r, c }); else { flush(); out.push({ type: 'row', r }); }
    prev = r;
  }
  flush();
  return out;
}

const cell = (s) => s.replace(/\|/g, '\\|');

/** lines: [{ text, quad, confidence }] -> { lines (reading order), text, markdown, tables, confidence } */
export function buildPage(lines) {
  const boxes = lines.filter((l) => l.text.trim()).map(boxOf);
  if (!boxes.length) return { lines: [], text: '', markdown: '', tables: [], confidence: 0 };
  const H = med(boxes.map((b) => b.h)), text = [], md = [], found = [], ordered = [];
  for (const block of cut(boxes, H)) {
    let para = [], prev = null;
    const flush = () => { if (para.length) md.push(para.join(' ')); para = []; };
    for (const part of tables(rowsOf(block), H)) {
      if (part.type === 'table') { flush(); found.push(part.rows); md.push([`| ${part.rows[0].map(cell).join(' | ')} |`, `|${' --- |'.repeat(part.rows[0].length)}`, ...part.rows.slice(1).map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n')); prev = null; continue; }
      const { r } = part, t = r.items.map((i) => i.text).join(' ');
      if (r.h > H * 1.45 && t.length < 90) { flush(); md.push(`${r.h > H * 2 ? '#' : '##'} ${t}`); prev = null; continue; }
      if (prev && (r.y0 - prev.y1 > H * 0.75 || /^([-•*]|\(?\d{1,2}[.)])\s/.test(t) || prev.items.at(-1).x1 < Math.max(...block.map((b) => b.x1)) - H * 7)) flush();
      para.push(t); prev = r;
    }
    flush();
    for (const r of rowsOf(block)) { // plain text keeps wide gaps, so columns of figures stay readable
      let s = ''; r.items.forEach((b, i) => { s += i ? (b.x0 - r.items[i - 1].x1 > H * 1.5 ? '   ' : ' ') + b.text : b.text; }); text.push(s); ordered.push(...r.items);
    }
  }
  const n = ordered.reduce((s, l) => s + l.text.length, 0);
  return { lines: ordered.map(({ text: t, quad, confidence, source, words }) => ({ text: t, quad: quad.map((p) => p.map((v) => Math.round(v * 10) / 10)), confidence: Math.round(confidence * 1000) / 1000, source, words })), text: text.join('\n'), markdown: md.join('\n\n'), tables: found, confidence: Math.round(ordered.reduce((s, l) => s + l.confidence * l.text.length, 0) / n * 1000) / 1000 };
}
