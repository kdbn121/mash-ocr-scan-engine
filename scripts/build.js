// npm run build          bundles the scanner screen into web/*.bundle.js
// npm run build:static   also writes dist/: a complete website for any static host
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(import.meta.dirname, '..');
await build({ absWorkingDir: root, entryPoints: { app: 'web/app.js', worker: 'web/worker.js' }, bundle: true, format: 'esm', target: 'es2022', minify: true, outdir: 'web', entryNames: '[name].bundle', legalComments: 'none' });
if (process.argv.includes('--static')) {
  const { PLACES } = await import('../src/server.js'), out = path.join(root, 'dist'); fs.rmSync(out, { recursive: true, force: true });
  for (const [prefix, dir, ok] of PLACES) for (const f of fs.readdirSync(dir)) { if (!fs.statSync(path.join(dir, f)).isFile() || (ok && !ok.test(f)) || f === 'uvdoc.onnx') continue; const to = path.join(out, prefix.endsWith('/') || !prefix ? prefix : 'vendor', f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(dir, f), to); }
  console.log('dist/ is ready to upload');
}
