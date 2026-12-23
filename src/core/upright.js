// Which way up is the page? The orientation network guesses first, then the guess is proved by
// reading a few lines each way. Text lines run across an upright page, so a way that leaves them
// standing on end is ruled out. `second` reads scripts the main network does not know (Bangla).
import { rotate90 } from './image.js';
import { forReading } from './enhance.js';
import { cropLine } from './nets.js';
import { dist } from './geometry.js';

export async function upright(nets, img, { second = null, lines = 6 } = {}) {
  const o = await nets.orientation(img);
  if (!second && o.confidence > 0.97 && o.turn === 0) return { img, turn: 0 };
  let best = { turn: o.turn, img: null, score: -1 };
  for (const turn of [0, 180, 90, 270].map((d) => (o.turn + d) % 360)) {
    const page = rotate90(img, turn), clean = forReading(page), boxes = (await nets.detect(clean, { maxSide: 960 })).sort((a, z) => z.score - a.score);
    if (!boxes.length) continue;
    // Only long boxes say which way the lines run; a short word can be as tall as it is wide.
    const long = boxes.map((b) => [dist(b.quad[0], b.quad[1]), dist(b.quad[0], b.quad[3])]).filter(([w, h]) => Math.max(w, h) > 2.5 * Math.min(w, h)), across = long.filter(([w, h]) => w > h).length;
    if (long.length && across < long.length / 2) continue;
    const crops = boxes.slice(0, lines).map((b) => cropLine(clean, b.quad)), read = second ? await second(crops) : await nets.read(crops), size = (t) => Math.min(12, t.length);
    const score = read.reduce((n, l) => n + l.confidence * size(l.text), 0) / read.reduce((n, l) => n + Math.max(1, size(l.text)), 0);
    if (score > best.score + 0.03) best = { turn, img: page, score };
    if (best.score > 0.93) break;
  }
  return { img: best.img || rotate90(img, best.turn), turn: best.turn };
}
