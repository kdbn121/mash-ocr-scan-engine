// Opens photos and documents in Node: JPG, PNG, WEBP, HEIC and every page of a PDF.
// The file type is taken from the file's own first bytes, never from its name.
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { fitWithin, rotate90, resize } from './core/image.js';

const MAX_SIDE = 4000, MAX_MP = 80;

export function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e) return 'image/png';
  const s = Buffer.from(b.subarray(0, 1024)).toString('latin1');
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'image/webp';
  if (s.includes('%PDF-')) return 'application/pdf';
  if (s.slice(4, 8) === 'ftyp' && /hei[cxfm]|hev[cx]|mif1|msf1/.test(s.slice(8, 32))) return 'image/heic';
  return null;
}

/** Camera orientation tag of a JPEG as clockwise degrees. */
export function exifTurn(buf) {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength); let i = 2;
  while (i + 10 < b.length && b[i] === 0xff) {
    const m = b[i + 1], len = b.readUInt16BE(i + 2); if (m === 0xda) break;
    if (m === 0xe1 && b.toString('latin1', i + 4, i + 8) === 'Exif') {
      try {
        const t = i + 10, le = b.toString('latin1', t, t + 2) === 'II', u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), ifd = t + (le ? b.readUInt32LE(t + 4) : b.readUInt32BE(t + 4)), n = u16(ifd);
        for (let k = 0; k < n; k++) if (u16(ifd + 2 + k * 12) === 0x0112) return { 3: 180, 6: 90, 8: 270 }[u16(ifd + 2 + k * 12 + 8)] || 0;
      } catch { /* damaged tag: treat as upright */ }
      return 0;
    }
    i += 2 + len;
  }
  return 0;
}

const wrap = (w, h, d) => ({ w, h, data: d instanceof Uint8ClampedArray ? d : new Uint8ClampedArray(d.buffer, d.byteOffset, w * h * 4) });
function checkSize(w, h) { if (!w || !h || w * h > MAX_MP * 1e6) throw new Error(`Picture too large (${w} x ${h})`); }
const onWhite = (img) => { const d = img.data; for (let o = 3; o < d.length; o += 4) if (d[o] < 255) { const a = d[o] / 255; for (let k = 1; k < 4; k++) d[o - k] = d[o - k] * a + 255 * (1 - a); d[o] = 255; } return img; };

/** Returns [{ image, text }] : one entry per page. `text` is a digital PDF's own text, if any. */
export async function openDocument(buf, { maxPages = 50, password } = {}) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf), type = sniff(b);
  if (type === 'image/jpeg') { const j = jpeg.decode(b, { useTArray: true, maxMemoryUsageInMB: 1024, maxResolutionInMP: MAX_MP }); return [{ image: rotate90(fitWithin(wrap(j.width, j.height, j.data), MAX_SIDE), exifTurn(b)), text: '' }]; }
  if (type === 'image/png') { const v = new DataView(b.buffer, b.byteOffset); checkSize(v.getUint32(16), v.getUint32(20)); const p = PNG.sync.read(Buffer.from(b)); return [{ image: fitWithin(onWhite(wrap(p.width, p.height, p.data)), MAX_SIDE), text: '' }]; }
  if (type === 'image/webp') { const { loadImage, createCanvas } = await import('@napi-rs/canvas'); const i = await loadImage(Buffer.from(b)); checkSize(i.width, i.height); const c = createCanvas(i.width, i.height), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, i.width, i.height); x.drawImage(i, 0, 0); return [{ image: fitWithin(wrap(i.width, i.height, x.getImageData(0, 0, i.width, i.height).data), MAX_SIDE), text: '' }]; }
  if (type === 'image/heic') { const { default: decode } = await import('heic-decode'); const r = await decode({ buffer: b }); checkSize(r.width, r.height); return [{ image: fitWithin(wrap(r.width, r.height, r.data), MAX_SIDE), text: '' }]; }
  if (type === 'application/pdf') return openPdf(b, maxPages, password);
  throw new Error('This file type cannot be scanned. Use JPG, PNG, WEBP, HEIC or PDF.');
}

async function openPdf(bytes, maxPages, password) {
  const [pdfjs, { createCanvas }] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('@napi-rs/canvas')]);
  const { dirname, join } = await import('node:path'), { createRequire } = await import('node:module');
  const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')) ;
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), password, isEvalSupported: false, verbosity: 0, standardFontDataUrl: join(root, 'standard_fonts/'), cMapUrl: join(root, 'cmaps/'), cMapPacked: true, wasmUrl: join(root, 'wasm/') });
  let doc; try { doc = await task.promise; } catch (e) { throw new Error(e.name === 'PasswordException' ? 'This PDF is locked with a password.' : `This PDF could not be opened: ${e.message}`); }
  const out = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 }), v = page.getViewport({ scale: Math.min(6, 2400 / Math.max(v1.width, v1.height)) });
      const c = createCanvas(Math.ceil(v.width), Math.ceil(v.height)), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      await page.render({ canvas: c, canvasContext: x, viewport: v }).promise;
      const items = (await page.getTextContent()).items; let text = '';
      for (const i of items) text += i.str + (i.hasEOL ? '\n' : '');
      out.push({ image: wrap(c.width, c.height, x.getImageData(0, 0, c.width, c.height).data), text: text.trim(), pdf: true });
    }
  } finally { await task.destroy(); }
  return out;
}

export const toJpeg = (img, quality = 85) => jpeg.encode({ width: img.w, height: img.h, data: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength) }, quality).data;
export function toPng(img) { const p = new PNG({ width: img.w, height: img.h }); p.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength); return PNG.sync.write(p); }
export const thumbnail = (img, side) => { const k = Math.min(1, side / Math.max(img.w, img.h)); return resize(img, Math.round(img.w * k), Math.round(img.h * k)); };
