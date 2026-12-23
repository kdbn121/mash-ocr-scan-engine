// MASH OCR Scan Engine for Node.
//
//   import { createScanner } from 'mash-ocr-scan-engine';
//   const scanner = await createScanner();
//   const r = await scanner.scan(fs.readFileSync('photo.jpg'));
//   r.pages[0].text, r.document, r.fields, r.warnings, r.pages[0].needsReview ...
//
// Everything runs on this machine. No document is sent anywhere.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Nets, cropLine } from './core/nets.js';
import { findPage } from './core/pagefind.js';
import { straighten, rotate90 } from './core/image.js';
import { level, applyFilter, photoQuality, forReading, FILTERS } from './core/enhance.js';
import { orderQuad, isConvex, polyArea } from './core/geometry.js';
import { readPage } from './core/reader.js';
import { makePdf } from './core/pdfout.js';
import { readFields } from './fields/index.js';
import { openDocument, toJpeg, toPng } from './input.js';

export const MODELS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'models');
export { readFields, classifyDocument, findEntities, READER_NAMES } from './fields/index.js';
export { FILTERS, makePdf, toJpeg, toPng, openDocument };

// The fast native runtime when it is installed, else the WebAssembly one (works on shared hosting).
async function runtime(prefer) {
  if (prefer !== 'wasm') try { const m = await import('onnxruntime-node'); return { ort: m.default || m, name: 'native' }; } catch (e) { if (prefer === 'native') throw e; }
  const m = await import('onnxruntime-web'), ort = m.default?.InferenceSession ? m.default : m; ort.env.wasm.numThreads = Math.min(4, os.availableParallelism()); ort.env.logLevel = 'error';
  return { ort, name: 'wasm' };
}

/** Checks corners that came from a person or an app before they are used. */
export function checkQuad(q, w, h) {
  if (!Array.isArray(q) || q.length !== 4 || q.some((p) => !Array.isArray(p) || p.length !== 2 || p.some((v) => !Number.isFinite(v)))) throw new Error('Corners must be 4 points: [[x, y], [x, y], [x, y], [x, y]]');
  const c = orderQuad(q.map(([x, y]) => [Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, y))]));
  if (!isConvex(c) || polyArea(c) < 100) throw new Error('These corners cross over or are too close together');
  return c;
}

/** model: 'small' (included) or 'medium' (npm run models:medium). prefer: 'auto' | 'native' | 'wasm'. */
export async function createScanner({ models = MODELS_DIR, model = 'small', prefer = 'auto', threads = 0, idleMs = 5 * 60_000 } = {}) {
  const { ort, name } = await runtime(prefer);
  const nets = new Nets(ort, async (f) => new Uint8Array(await fs.readFile(path.join(models, model === 'medium' && /^(det|rec)\./.test(f) ? 'medium' : '', f))), { executionProviders: [name === 'native' ? 'cpu' : 'wasm'], logSeverityLevel: 3, ...(threads ? { intraOpNumThreads: threads } : {}) });
  const has = async (f) => fs.access(path.join(models, f)).then(() => true, () => false);
  const tess = new Map(); let idle = null, zxing = null, chain = Promise.resolve();

  async function tesseract(lang) {
    if (!tess.has(lang)) tess.set(lang, (async () => {
      const { createWorker } = await import('tesseract.js'), cache = path.join(os.tmpdir(), 'mash-ocr-tessdata'); await fs.mkdir(cache, { recursive: true });
      for (const l of lang.split('+')) { const d = (await import(`@tesseract.js-data/${l}`).catch(() => { throw new Error(`Language pack missing. Run: npm install @tesseract.js-data/${l}`); })).default; await fs.copyFile(path.join(d.langPath, `${l}.traineddata.gz`), path.join(cache, `${l}.traineddata.gz`)); }
      const w = await createWorker(lang.split('+'), 1, { langPath: cache, gzip: true, cachePath: cache }); await w.setParameters({ tessedit_pageseg_mode: '7', user_defined_dpi: '300' }); return w;
    })());
    return tess.get(lang);
  }
  const second = (lang) => async (crops) => { const w = await tesseract(lang), out = []; for (const c of crops) { const r = await w.recognize(toPng(c)); out.push({ text: (r.data.text || '').replace(/\s+/g, ' ').trim(), confidence: (r.data.confidence || 0) / 100 }); } return out; };

  // Which way up: the orientation network, then proof by reading a few lines.
  async function upright(img) {
    const o = await nets.orientation(img);
    if (o.confidence > 0.97 && o.turn === 0) return { img, turn: 0 };
    const probe = async (t) => { const r = rotate90(img, t), c = forReading(r), b = (await nets.detect(c, { maxSide: 960 })).sort((a, z) => z.score - a.score).slice(0, 6); if (!b.length) return { t, r, s: 0 }; const x = await nets.read(b.map((q) => cropLine(c, q.quad))); return { t, r, s: x.reduce((n, l) => n + l.confidence * Math.min(12, l.text.length), 0) / x.reduce((n, l) => n + Math.max(1, Math.min(12, l.text.length)), 0) }; };
    const order = [o.turn, (o.turn + 180) % 360, (o.turn + 90) % 360, (o.turn + 270) % 360]; let best = null;
    for (const t of order) { const p = await probe(t); if (!best || p.s > best.s + 0.03) best = p; if (best.s > 0.93) break; }
    return { img: best.r, turn: best.t };
  }

  async function detectCorners(img) { return findPage(img, (i) => nets.corners(i), (i) => nets.detect(i, { maxSide: 960, minSide: 480 })); }

  /**
   * One photo to one straight page. corners: 'auto', 'none', or 4 points a person placed.
   * turn: 'auto' or 0 / 90 / 180 / 270 (clockwise, after straightening). flatten: remove curl and folds.
   */
  async function align(img, { corners = 'auto', turn = 'auto', paper = 'auto', flatten = false, autoLevel = true } = {}) {
    let found = { quad: [[0, 0], [img.w, 0], [img.w, img.h], [0, img.h]], confidence: 1, method: 'none', needsReview: false };
    if (Array.isArray(corners)) found = { quad: checkQuad(corners, img.w, img.h), confidence: 1, method: 'manual', needsReview: false };
    else if (corners === 'auto') found = await detectCorners(img);
    let page = found.method === 'none' || found.method === 'whole photo' ? img : straighten(img, found.quad, { paper });
    if (flatten === true) { if (!(await has('uvdoc.onnx'))) throw new Error('The flattening model is not installed. Run: npm run models:flatten'); page = { ...(await nets.dewarp(page)), paper: page.paper }; }
    const paperName = page.paper || null; let used = 0;
    if (turn === 'auto') { const u = await upright(page); page = u.img; used = u.turn; } else { used = ((Number(turn) || 0) % 360 + 360) % 360; page = rotate90(page, used); }
    let skew = 0; if (autoLevel) { const l = level(page); skew = l.skew; page = l; }
    return { image: { w: page.w, h: page.h, data: page.data }, corners: found.quad.map((p) => p.map((v) => Math.round(v * 10) / 10)), cornerConfidence: Math.round(found.confidence * 100) / 100, method: found.method, needsReview: found.needsReview, turn: used, tilt: skew, paper: paperName };
  }

  async function barcodes(img) {
    const { readBarcodes, prepareZXingModule } = await import('zxing-wasm/reader'), { createRequire } = await import('node:module');
    zxing ??= prepareZXingModule({ overrides: { wasmBinary: (await fs.readFile(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'))).buffer }, fireImmediately: true });
    await zxing; return (await readBarcodes(new Uint8Array(toPng(img)), { tryHarder: true, maxNumberOfSymbols: 20 })).map((b) => ({ format: b.format, text: b.text }));
  }

  /**
   * Scans a file (Buffer) or an opened image. Options:
   *   type 'auto' or a reader name, lang 'eng' | 'ben' | 'eng+ben' ..., quality 'fast' | 'best',
   *   flatten true | false | 'auto' (default: only when the page reads badly),
   *   corners / turn / paper as in align() (corners may be a list, one entry per page),
   *   codes true to read QR and barcodes, now, context (see crosscheck.js), onProgress.
   */
  async function scanNow(input, opts = {}) {
    const { type = 'auto', lang = 'eng', quality = 'best', codes = false, now, context, onProgress = () => {}, tesseract: useTess = quality === 'best' } = opts;
    if (!/^[a-z_]{3,12}(\+[a-z_]{3,12})*$/i.test(lang)) throw new Error(`Bad language: ${lang}`);
    const docs = input?.data && input.w ? [{ image: input, text: '' }] : await openDocument(input, opts), pages = [];
    const other = lang.split('+').some((l) => ['ben', 'asm', 'hin', 'mar', 'nep', 'guj', 'pan', 'tam', 'tel', 'kan', 'mal', 'sin', 'ara', 'fas', 'urd', 'heb', 'tha', 'rus', 'ukr', 'ell', 'kor'].includes(l));
    for (const [i, d] of docs.entries()) {
      onProgress(`page ${i + 1} of ${docs.length}: aligning`);
      const c = Array.isArray(opts.corners) && Array.isArray(opts.corners[0]?.[0]) ? opts.corners[i] ?? 'auto' : opts.corners ?? (d.pdf ? 'none' : 'auto');
      const a = await align(d.image, { ...opts, corners: c, ...(d.pdf && d.text.length > 40 ? { turn: opts.turn ?? 0, autoLevel: false } : {}) });
      const reading = { quality, second: useTess || other ? second(lang) : null, script: other ? 'other' : 'latin', detect: opts.detect, onProgress: (m) => onProgress(`page ${i + 1} of ${docs.length}: ${m}`) };
      let r = await readPage(nets, a.image, reading), flattened = opts.flatten === true;
      // Badly read page: it may be curled or folded. Flatten it, read again, keep the better reading.
      if ((opts.flatten ?? 'auto') === 'auto' && !d.pdf && r.lines.length > 2 && r.confidence < 0.9 && await has('uvdoc.onnx')) {
        onProgress(`page ${i + 1} of ${docs.length}: flattening`);
        const flat = await nets.dewarp(a.image), f = await readPage(nets, flat, reading), worth = (x) => x.text.length * x.confidence ** 3;
        if (worth(f) > worth(r) * 1.03) { r = f; a.image = flat; flattened = true; }
      }
      pages.push({ page: i + 1, ...r, ...(d.text ? { pdfText: d.text } : {}), photo: photoQuality(d.image), corners: a.corners, cornerConfidence: a.cornerConfidence, method: a.method, needsReview: a.needsReview || r.confidence < 0.75, turn: a.turn, tilt: a.tilt, flattened, paper: a.paper, codes: codes ? await barcodes(a.image) : undefined, image: a.image });
    }
    const joined = pages.map((p) => p.text).join('\n\n'), conf = pages.reduce((s, p) => s + p.confidence, 0) / Math.max(1, pages.length);
    // A digital PDF's own text is exact, so it leads. Fields missing there are filled from the scan.
    const own = pages.map((p) => p.pdfText || '').join('\n').trim(), info = readFields(own.length > 40 ? [own, joined] : [joined], { type, now, context, confidence: conf });
    return { ...info, text: joined, markdown: pages.map((p) => p.markdown).join('\n\n---\n\n'), confidence: Math.round(conf * 1000) / 1000, needsReview: pages.some((p) => p.needsReview) || info.warnings.length > 0, pages };
  }

  // One scan at a time keeps memory low; idle networks are closed so a small server gets it back.
  function queued(fn) {
    clearTimeout(idle);
    const job = chain.then(fn); chain = job.catch(() => {}).then(() => { clearTimeout(idle); if (idleMs) { idle = setTimeout(() => { chain = chain.then(release); }, idleMs); idle.unref?.(); } });
    return job;
  }
  async function release() { clearTimeout(idle); await nets.close(); for (const w of tess.values()) { try { await (await w).terminate(); } catch { /* already gone */ } } tess.clear(); }

  return {
    runtime: name, nets,
    scan: (input, opts) => queued(() => scanNow(input, opts)),
    align: (img, opts) => queued(() => align(img, opts)),
    findCorners: (img) => queued(() => detectCorners(img)),
    filter: applyFilter,
    /** Searchable PDF of a scan result. filter: original | magic | grey | bw. */
    toPdf: (result, { filter = 'magic', quality = 80, title = 'Scan' } = {}) => Buffer.from(makePdf(result.pages.map((p) => ({ jpeg: new Uint8Array(toJpeg(applyFilter(p.image, filter), quality)), width: p.width, height: p.height, lines: p.lines })), { title })),
    close: () => queued(release).finally(() => clearTimeout(idle)),
  };
}
