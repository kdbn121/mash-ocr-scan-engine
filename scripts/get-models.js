// Extra reading models, downloaded only when wanted. Every file is checked against its fingerprint.
//   npm run models:flatten   UVDoc, 16 MB: flattens curled and folded pages
//   npm run models:medium    PP-OCRv6 medium, 139 MB: slower, for the hardest text
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { createHash } from 'node:crypto';
const dir = path.join(import.meta.dirname, '..', 'models');
const SETS = {
  flatten: { url: 'https://files.pythonhosted.org/packages/bc/33/d8e2eb0474df899c634a04251eb36a903af07ea4869b2885731f8b4ea016/docuwarp-1.0.2-py3-none-any.whl', zip: true, files: { 'docuwarp/artifacts/uvdoc.onnx': ['uvdoc.onnx', '98f7a03bbe37640055a70221592c3d2b1c9d43559ab57e3d4e4e0796adc2bc41'] } },
  medium: { url: 'https://registry.npmjs.org/@arcships/light-ocr-model-ppocrv6-medium/-/light-ocr-model-ppocrv6-medium-0.1.0.tgz', files: { 'package/bundle/det/inference.onnx': ['medium/det.onnx', 'eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1'], 'package/bundle/rec/inference.onnx': ['medium/rec.onnx', '9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba'] } },
};
function* untar(b) { const t = zlib.gunzipSync(b); for (let o = 0; o + 512 <= t.length && t[o];) { const name = t.toString('utf8', o, o + 100).replace(/\0.*$/s, ''), size = parseInt(t.toString('ascii', o + 124, o + 136), 8) || 0; yield [name, () => t.subarray(o + 512, o + 512 + size)]; o += 512 + Math.ceil(size / 512) * 512; } }
function* unzip(b) { let e = b.length - 22; while (b.readUInt32LE(e) !== 0x06054b50) e--; let o = b.readUInt32LE(e + 16); for (let n = b.readUInt16LE(e + 10); n--;) { const m = b.readUInt16LE(o + 10), size = b.readUInt32LE(o + 20), nl = b.readUInt16LE(o + 28), at = b.readUInt32LE(o + 42), name = b.toString('utf8', o + 46, o + 46 + nl); yield [name, () => { const s = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), d = b.subarray(s, s + size); return m ? zlib.inflateRawSync(d) : d; }]; o += 46 + nl + b.readUInt16LE(o + 30) + b.readUInt16LE(o + 32); } }
const want = process.argv.slice(2); if (!want.length || want.some((w) => !SETS[w])) { console.error(`Choose: ${Object.keys(SETS).join(', ')}`); process.exit(1); }
for (const w of want) {
  const s = SETS[w], r = await fetch(s.url); if (!r.ok) throw new Error(`Download failed (${r.status}): ${s.url}`);
  let n = 0; for (const [name, get] of (s.zip ? unzip : untar)(Buffer.from(await r.arrayBuffer()))) { const f = s.files[name]; if (!f) continue; const d = get(), h = createHash('sha256').update(d).digest('hex'); if (h !== f[1]) throw new Error(`${f[0]} does not match its fingerprint, so it was not saved`); const to = path.join(dir, f[0]); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, d); console.log(`Saved models/${f[0]} (${(d.length / 1e6).toFixed(0)} MB)`); n++; }
  if (n !== Object.keys(s.files).length) throw new Error('The download did not hold the expected files');
}
