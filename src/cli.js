#!/usr/bin/env node
// Command line scanner.  node src/cli.js photo.jpg [more files] [options]
import fs from 'node:fs'; import path from 'node:path'; import { parseArgs } from 'node:util';
import { createScanner, toJpeg, READER_NAMES } from './index.js';
const HELP = `Usage: node src/cli.js <files...> [options]

  --out <folder>     save the results here (default: next to each file)
  --format <list>    txt, md, json, pdf, jpg (default: txt,json)    print = show the text only
  --type <name>      auto, ${Object.keys(READER_NAMES).join(', ')}
  --lang <code>      eng (default: English, European, Chinese, Japanese), ben, ben+eng, hin, ara ...
  --corners <json>   corners placed by hand: [[x,y],[x,y],[x,y],[x,y]], or none
  --turn <deg>       auto, 0, 90, 180, 270       --paper  auto, free, A4, "ID card", Passport, Letter
  --filter <name>    magic, original, grey, bw   --flatten  auto, true, false
  --quality <q>      best, fast                  --model  small, medium
  --codes            also read QR codes and barcodes`;
const { values: v, positionals: files } = parseArgs({ allowPositionals: true, options: { ...Object.fromEntries(['out', 'format', 'type', 'lang', 'corners', 'turn', 'paper', 'filter', 'flatten', 'quality', 'model'].map((k) => [k, { type: 'string' }])), codes: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
if (v.help || !files.length) { console.log(HELP); process.exit(v.help ? 0 : 1); }
const formats = (v.format || 'txt,json').split(','), s = await createScanner({ model: v.model });
for (const f of files) {
  try {
    const r = await s.scan(fs.readFileSync(f), { type: v.type, lang: v.lang, quality: v.quality, paper: v.paper, codes: v.codes, turn: v.turn && v.turn !== 'auto' ? Number(v.turn) : undefined, corners: v.corners ? (/^(none|auto)$/.test(v.corners) ? v.corners : JSON.parse(v.corners)) : undefined, flatten: { true: true, false: false }[v.flatten] ?? 'auto', onProgress: (m) => process.stderr.isTTY && process.stderr.write(`\r\x1b[K${path.basename(f)}: ${m}`) });
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    if (formats.includes('print')) { console.log(r.text); continue; }
    const dir = v.out || path.dirname(f), base = path.join(dir, `${path.basename(f, path.extname(f))}.scan`); fs.mkdirSync(dir, { recursive: true });
    if (formats.includes('txt')) fs.writeFileSync(`${base}.txt`, r.text); if (formats.includes('md')) fs.writeFileSync(`${base}.md`, r.markdown);
    if (formats.includes('json')) fs.writeFileSync(`${base}.json`, JSON.stringify({ ...r, pages: r.pages.map(({ image, ...p }) => p) }, null, 2));
    if (formats.includes('pdf')) fs.writeFileSync(`${base}.pdf`, s.toPdf(r, { filter: v.filter || 'magic', title: path.basename(f) }));
    if (formats.includes('jpg')) r.pages.forEach((p, i) => fs.writeFileSync(`${base}${r.pages.length > 1 ? `-${i + 1}` : ''}.jpg`, toJpeg(s.filter(p.image, v.filter || 'magic'), 88)));
    console.log(`${f}: ${r.document.name}, ${r.pages.length} page(s), ${(r.confidence * 100).toFixed(1)}% sure${r.needsReview ? ', CHECK THIS ONE' : ''}`); for (const w of r.warnings) console.log(`  ${w.message}`); r.pages.filter((p) => p.needsReview).forEach((p) => console.log(`  Page ${p.page}: check the corners (${p.method}, ${p.cornerConfidence}). ${p.photo.advice.join(' ')}`));
  } catch (e) { console.error(`${f}: ${e.message}`); process.exitCode = 1; }
}
await s.close();
