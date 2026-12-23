// Films demo/film.html frame by frame.   node demo/render.mjs <work folder> <video.mp4>
// Stills only, to check it:              node demo/render.mjs <work folder> 3,12.5,40
import { chromium } from 'playwright-core'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const [dir, target] = process.argv.slice(2), FPS = 30, WORKERS = 4, page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'film.html'));
const web = http.createServer((q, r) => { const n = path.basename(new URL(q.url, 'http://x').pathname); if (!n) return r.setHeader('content-type', 'text/html'), r.end(page); fs.readFile(path.join(dir, n), (e, d) => { if (e) r.statusCode = 404; r.end(d); }); }).listen(0, '127.0.0.1'); await new Promise((k) => web.once('listening', k));
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' }), open = async () => { const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; }); await p.goto(`http://127.0.0.1:${web.address().port}/`); p.seconds = await p.evaluate(() => window.ready); return p; };
if (/^[\d.,]+$/.test(target)) { const p = await open(); for (const t of target.split(',')) { await p.evaluate((v) => window.seek(v), Number(t)); await p.screenshot({ path: path.join(dir, `still-${t}.jpg`), type: 'jpeg', quality: 85 }); } }
else {
  const pages = await Promise.all(Array.from({ length: WORKERS }, open)), total = Math.round(pages[0].seconds * FPS), size = Math.ceil(total / WORKERS), frames = fs.mkdtempSync(path.join(dir, 'frames-'));
  await Promise.all(pages.map(async (p, w) => { for (let i = w * size; i < Math.min(total, (w + 1) * size); i++) { await p.evaluate((v) => window.seek(v), i / FPS); fs.writeFileSync(path.join(frames, `${String(i).padStart(5, '0')}.jpg`), await p.screenshot({ type: 'jpeg', quality: 95 })); } }));
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(frames, '%05d.jpg'), '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target], { stdio: 'inherit' }); process.exitCode = await new Promise((k) => ff.on('close', k)); fs.rmSync(frames, { recursive: true });
}
await b.close(); web.close();
