// MASH Scan screen: photo in, corners found, corners moved by hand, looks, text, saving.
import { orderQuad, isConvex, dist } from '../src/core/geometry.js';
import { straighten, rotate90 } from '../src/core/image.js';
import { makePdf } from '../src/core/pdfout.js';
import { READER_NAMES } from '../src/fields/names.js';

const $ = (s) => document.querySelector(s), MAX = 3200;
const say = (t) => { $('#status').textContent = t || ''; };
const pages = []; let cur = -1, tab = 'align', view = { k: 1, x: 0, y: 0 }, dragging = false;

// ---- engine thread ----
const worker = new Worker('worker.bundle.js', { type: 'module' }), waiting = new Map(); let seq = 0;
worker.onmessage = ({ data }) => { if (data.progress) return say(`${data.progress[0].toUpperCase()}${data.progress.slice(1)}...`); const w = waiting.get(data.id); waiting.delete(data.id); if (data.error) w.no(new Error(data.error)); else w.ok(data.result); };
worker.onerror = () => { for (const w of waiting.values()) w.no(new Error('The scanner could not start. Reload the page.')); waiting.clear(); };
const ask = (job, args, move = []) => new Promise((ok, no) => { waiting.set(++seq, { ok, no }); worker.postMessage({ id: seq, job, args }, move); });
const pack = (i) => { const buf = i.data.slice().buffer; return [{ w: i.w, h: i.h, buf }, [buf]]; };
const unpack = (m) => ({ w: m.w, h: m.h, data: new Uint8ClampedArray(m.buf) });
async function guard(label, fn) { say(label); try { const r = await fn(); say(''); return r; } catch (e) { say(e.message || 'Something went wrong. Please try again.'); console.error(e); return null; } }

// ---- pictures ----
function toCanvas(img) { const c = document.createElement('canvas'); c.width = img.w; c.height = img.h; c.getContext('2d').putImageData(new ImageData(img.data, img.w, img.h), 0, 0); return c; }
function fromCanvas(c) { return { w: c.width, h: c.height, data: c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data }; }
function draw(src, w, h) { const k = Math.min(1, MAX / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); return fromCanvas(c); }
async function openFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdfjs = await import(new URL('vendor/pdf.min.mjs', document.baseURI).href); pdfjs.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.mjs';
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, cMapUrl: 'vendor/cmaps/', cMapPacked: true, standardFontDataUrl: 'vendor/standard_fonts/', wasmUrl: 'vendor/pdfwasm/' }).promise, out = [];
    for (let n = 1; n <= Math.min(50, doc.numPages); n++) { const p = await doc.getPage(n), v1 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: 2200 / Math.max(v1.width, v1.height) }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height; await p.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: v }).promise; out.push({ image: fromCanvas(c), flat: true }); }
    return out;
  }
  try { const b = await createImageBitmap(file, { imageOrientation: 'from-image' }); return [{ image: draw(b, b.width, b.height) }]; }
  catch { // HEIC outside Safari: the local server converts it, when there is one
    const r = server && await fetch('api/image', { method: 'POST', body: file }).catch(() => null);
    if (r?.ok) { const b = await createImageBitmap(await r.blob()); return [{ image: draw(b, b.width, b.height) }]; }
    throw new Error(`${file.name || 'This file'} could not be opened. Use JPG, PNG, WEBP or PDF.`);
  }
}
let server = false; fetch('api/health').then((r) => { server = r.ok; }).catch(() => {}).finally(() => { if (!server) document.querySelectorAll('[data-server]').forEach((o) => { o.disabled = true; o.textContent += ' (needs the local server)'; }); });

async function add(files) {
  for (const f of files) await guard(`Opening ${f.name || 'picture'}...`, async () => { for (const p of await openFile(f)) await addPage(p); });
}
async function addPage({ image, flat }) {
  const p = { image, src: toCanvas(image), corners: whole(image), turn: 'auto', paper: 'auto', filter: 'magic', out: null, shown: null, read: null, note: '', warn: false, auto: null };
  pages.push(p); $('#start').hidden = true; $('#work').hidden = false; $('#export').hidden = false; select(pages.length - 1, 'align');
  if (flat) { p.note = 'This page came from a PDF, so it is already flat.'; await apply(p, false); return; }
  await find(p); if (!p.warn) await apply(p, false);
}
const whole = (i) => [[0, 0], [i.w, 0], [i.w, i.h], [0, i.h]];
async function find(p) {
  await guard('Finding the page...', async () => {
    const r = await ask('find', { image: pack(p.image)[0] }); p.corners = r.quad; p.auto = r.quad.map((q) => [...q]); p.warn = r.needsReview; p.out = p.read = null; p.turn = 'auto';
    p.note = [r.method === 'whole photo' ? 'No clear page edge was found. Drag the corners onto the page.' : r.needsReview ? 'Please check the corners and drag any that are off.' : 'Page found. Drag a corner if it is not quite right.', ...r.photo.advice].join(' ');
  }); refresh();
}
async function apply(p, go = true) {
  await guard('Straightening...', async () => { const [m, mv] = pack(p.image), r = await ask('straighten', { image: m, corners: p.corners, turn: p.turn, paper: p.paper }, mv); p.out = unpack(r.image); p.turn = r.turn; p.warn = false; p.read = null; await look(p); });
  if (go && p.out) { tab = 'look'; } refresh();
}
async function look(p) { const [m, mv] = pack(p.out), r = await ask('filter', { image: m, name: p.filter }, mv); p.shown = toCanvas(unpack(r.image)); }
async function turn(d) {
  const p = pages[cur]; if (!p) return;
  if (tab === 'align') { // turn the photo itself, corners with it
    const { w, h } = p.image; p.image = rotate90(p.image, d); p.src = toCanvas(p.image); const f = ([x, y]) => (d === 90 ? [h - y, x] : [y, w - x]); p.corners = orderQuad(p.corners.map(f)); if (p.auto) p.auto = orderQuad(p.auto.map(f)); p.turn = 0; p.out = p.read = null;
  } else if (p.out) { p.out = rotate90(p.out, d); p.turn = (p.turn + d) % 360; p.read = null; await guard('Turning...', () => look(p)); }
  refresh();
}
async function read(p, { type = $('#type').value, lang = $('#lang').value } = {}) {
  if (!p.out) await apply(p, false); if (!p.out) return;
  tab = 'text'; refresh();
  await guard('Reading the text...', async () => {
    if (lang === 'eng') { const [m, mv] = pack(p.out); p.read = await ask('read', { image: m, type }, mv); }
    else { const blob = await new Promise((ok) => toCanvas(p.out).toBlob(ok, 'image/jpeg', 0.93)); const r = await fetch(`api/scan?${new URLSearchParams({ lang, type, corners: 'none', turn: 0, level: 0, flatten: 'false' })}`, { method: 'POST', body: blob }), j = await r.json(); if (!r.ok) throw new Error(j.error); p.read = { ...j, ...j.pages[0], document: j.document, fields: j.fields }; }
  }); refresh();
}

// ---- screen ----
function select(i, t) { cur = i; if (t) tab = t; refresh(); }
function refresh() {
  const p = pages[cur]; if (!p) return;
  const nav = $('#pages'); nav.replaceChildren(...pages.map((q, i) => { const b = document.createElement('button'), s = q.shown || q.src, k = 60 / Math.max(s.width, s.height), c = document.createElement('canvas'); c.width = s.width * k * 2; c.height = s.height * k * 2; c.style.width = `${s.width * k * 0.8}px`; c.getContext('2d').drawImage(s, 0, 0, c.width, c.height); b.append(c); b.setAttribute('aria-label', `Page ${i + 1}${q.warn ? ', needs checking' : ''}`); b.setAttribute('aria-current', i === cur); if (q.warn) b.className = 'check'; b.onclick = () => select(i, q.warn ? 'align' : undefined); return b; }));
  const plus = document.createElement('button'); plus.className = 'add'; plus.textContent = '+'; plus.setAttribute('aria-label', 'Add pages'); plus.onclick = () => $('#files').click(); nav.append(plus);
  for (const b of document.querySelectorAll('[data-tab]')) { b.setAttribute('aria-selected', b.dataset.tab === tab); b.tabIndex = b.dataset.tab === tab ? 0 : -1; }
  for (const d of document.querySelectorAll('[data-for]')) d.hidden = d.dataset.for !== tab;
  $('#advice').textContent = p.note; $('#advice').className = p.warn ? 'warn' : ''; $('#paper').value = p.paper; document.querySelector(`[name=f][value=${p.filter}]`).checked = true;
  if (tab === 'text') showText(p); paint();
}
function paint() {
  const p = pages[cur], st = $('#stage'), c = $('#canvas'), W = st.clientWidth, H = st.clientHeight, pad = tab === 'align' ? 30 : 14; if (!p || !W) return;
  const s = tab === 'align' ? p.src : p.shown || p.src, k = Math.min((W - pad * 2) / s.width, (H - pad * 2) / s.height), r = Math.min(2, devicePixelRatio || 1);
  view = { k, x: (W - s.width * k) / 2, y: (H - s.height * k) / 2 };
  c.width = W * r; c.height = H * r; c.style.width = `${W}px`; c.style.height = `${H}px`; const x = c.getContext('2d'); x.scale(r, r); x.imageSmoothingQuality = 'high'; x.drawImage(s, view.x, view.y, s.width * k, s.height * k);
  $('#handles').hidden = tab !== 'align';
  if (tab === 'align') {
    const q = p.corners.map(([a, b]) => [view.x + a * k, view.y + b * k]), ok = isConvex(p.corners);
    x.fillStyle = 'rgb(10 20 16 / .5)'; x.beginPath(); x.rect(view.x, view.y, s.width * k, s.height * k); q.forEach((a, i) => (i ? x.lineTo(...a) : x.moveTo(...a))); x.closePath(); x.fill('evenodd');
    x.strokeStyle = ok ? '#37c58b' : '#ff5a4d'; x.lineWidth = 3; x.beginPath(); q.forEach((a, i) => (i ? x.lineTo(...a) : x.moveTo(...a))); x.closePath(); x.stroke(); placeHandles(q); $('#apply').disabled = !ok; if (ok) preview(p);
  } else if (tab === 'text' && p.read?.lines) { x.strokeStyle = 'rgb(11 107 72 / .55)'; x.lineWidth = 1; const m = p.out ? s.width / p.read.width : 1; for (const l of p.read.lines) { x.beginPath(); l.quad.forEach(([a, b], i) => x[i ? 'lineTo' : 'moveTo'](view.x + a * m * k, view.y + b * m * k)); x.closePath(); x.stroke(); } }
}
const NAMES = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner', 'Top side', 'Right side', 'Bottom side', 'Left side'];
function placeHandles(q) {
  const box = $('#handles'); if (!box.children.length) NAMES.forEach((n, i) => { const b = document.createElement('button'); b.className = i < 4 ? 'handle' : 'handle side'; b.setAttribute('aria-label', `${n}. Drag, or use the arrow keys`); b.dataset.i = i; box.append(b); wire(b, i); });
  [...box.children].forEach((b, i) => { const a = q[i % 4], c = q[(i + 1) % 4], pt = i < 4 ? a : [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2]; b.style.left = `${pt[0]}px`; b.style.top = `${pt[1]}px`; if (i > 3) b.style.setProperty('--a', `${Math.atan2(c[1] - a[1], c[0] - a[0])}rad`); });
}
function moveBy(i, dx, dy, from) {
  const p = pages[cur], { w, h } = p.image, set = (j, x, y) => { p.corners[j] = [Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, y))]; };
  if (i < 4) set(i, from[i][0] + dx, from[i][1] + dy);
  else { const a = i - 4, b = (a + 1) % 4, L = dist(from[a], from[b]) || 1, nx = -(from[b][1] - from[a][1]) / L, ny = (from[b][0] - from[a][0]) / L, t = dx * nx + dy * ny; for (const j of [a, b]) set(j, from[j][0] + nx * t, from[j][1] + ny * t); }
  p.out = p.read = null; p.shown = null; p.turn = p.turn === 'auto' ? 'auto' : p.turn; paint();
}
function wire(b, i) {
  let s = null;
  b.onpointerdown = (e) => { e.preventDefault(); b.focus({ preventScroll: true }); b.setPointerCapture(e.pointerId); dragging = true; s = { x: e.clientX, y: e.clientY, from: pages[cur].corners.map((q) => [...q]) }; loupe(i); };
  b.onpointermove = (e) => { if (!s) return; moveBy(i, (e.clientX - s.x) / view.k, (e.clientY - s.y) / view.k, s.from); loupe(i); };
  b.onpointerup = b.onpointercancel = () => { if (!s) return; s = null; dragging = false; $('#loupe').hidden = true; refresh(); };
  b.onkeydown = (e) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return; e.preventDefault(); const n = (e.shiftKey ? 20 : 2) / Math.max(view.k, 0.05) * (e.shiftKey ? 1 : 0.5); moveBy(i, d[0] * n, d[1] * n, pages[cur].corners.map((q) => [...q])); };
}
function loupe(i) { // magnifier, on the side away from the finger
  const p = pages[cur], l = $('#loupe'), x = l.getContext('2d'), a = p.corners[i % 4], b = p.corners[(i + 1) % 4], c = i < 4 ? a : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], z = Math.max(1.2, view.k * 2.6), n = 132 / z;
  l.hidden = false; const right = view.x + c[0] * view.k < $('#stage').clientWidth / 2; l.style.left = right ? 'auto' : '12px'; l.style.right = right ? '12px' : 'auto';
  x.fillStyle = '#2a332f'; x.fillRect(0, 0, 132, 132); x.drawImage(p.src, c[0] - n / 2, c[1] - n / 2, n, n, 0, 0, 132, 132); x.strokeStyle = '#37c58b'; x.lineWidth = 2; x.beginPath();
  p.corners.forEach(([u, v], k) => x[k ? 'lineTo' : 'moveTo']((u - c[0]) * z + 66, (v - c[1]) * z + 66)); x.closePath(); x.stroke(); x.strokeStyle = '#fff'; x.lineWidth = 1; x.beginPath(); x.moveTo(66, 58); x.lineTo(66, 74); x.moveTo(58, 66); x.lineTo(74, 66); x.stroke();
}
let pv = 0; function preview(p) { cancelAnimationFrame(pv); pv = requestAnimationFrame(() => {
  if (!p.mini || p.miniOf !== p.src) { const k = Math.min(1, 700 / Math.max(p.src.width, p.src.height)), c = document.createElement('canvas'); c.width = Math.round(p.src.width * k); c.height = Math.round(p.src.height * k); c.getContext('2d').drawImage(p.src, 0, 0, c.width, c.height); p.mini = fromCanvas(c); p.miniOf = p.src; }
  try { const k = p.mini.w / p.image.w; let o = straighten(p.mini, p.corners.map((q) => q.map((v) => v * k)), { paper: p.paper, maxSide: dragging ? 260 : 420 }); if (typeof p.turn === 'number' && p.turn) o = rotate90(o, p.turn); const c = $('#preview'); c.width = o.w; c.height = o.h; c.getContext('2d').putImageData(new ImageData(o.data, o.w, o.h), 0, 0); } catch { /* corners crossed: wait for the next move */ }
}); }
const human = (k) => k.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase());
function showText(p) {
  const r = p.read, box = $('#fields'); $('#text').value = r?.text || ''; box.replaceChildren(); if (!r) return;
  const h = document.createElement('h3'); h.textContent = `${r.document?.name || 'Text'}, ${Math.round(r.confidence * 100)}% sure of the letters`; box.append(h);
  for (const w of r.warnings || []) { const e = document.createElement('p'); e.className = 'warning'; e.textContent = w.message; box.append(e); }
  for (const [k, v] of Object.entries(r.fields || {})) { if (typeof v === 'boolean') continue; const l = document.createElement('label'), i = document.createElement('input'); l.className = 'field'; l.textContent = human(k); i.value = v ?? ''; i.oninput = () => { r.fields[k] = i.value; }; l.append(i); box.append(l); }
}

// ---- camera ----
let stream = null, liveOn = false;
async function camera() {
  const d = $('#camera'), v = d.querySelector('video'), o = d.querySelector('canvas');
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 3840 }, height: { ideal: 2160 } } }); } catch { say('The camera is not available here. Use "Take a photo" instead.'); return; }
  v.srcObject = stream; d.showModal(); await v.play(); liveOn = true;
  while (liveOn) {
    if (v.videoWidth) {
      const c = document.createElement('canvas'); c.width = 256; c.height = Math.round(256 * v.videoHeight / v.videoWidth); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); const i = fromCanvas(c); let r = null; try { r = await ask('live', { image: pack(i)[0] }); } catch { /* model still loading */ }
      if (!liveOn) break; o.width = v.videoWidth; o.height = v.videoHeight; const x = o.getContext('2d'), k = v.videoWidth / 256; if (r?.quad && r.confidence > 0.35) { x.strokeStyle = '#37c58b'; x.lineWidth = v.videoWidth / 160; x.beginPath(); r.quad.forEach(([a, b], n) => x[n ? 'lineTo' : 'moveTo'](a * k, b * k)); x.closePath(); x.stroke(); }
    }
    await new Promise((f) => setTimeout(f, 150));
  }
}
function endCamera() { liveOn = false; stream?.getTracks().forEach((t) => t.stop()); stream = null; if ($('#camera').open) $('#camera').close(); }
$('#camera').addEventListener('close', endCamera); $('#stop').onclick = endCamera; $('#live').onclick = camera; if (!navigator.mediaDevices?.getUserMedia) $('#live').hidden = true;
$('#snap').onclick = () => { const v = $('#camera video'), i = draw(v, v.videoWidth, v.videoHeight); endCamera(); addPage({ image: i }); };

// ---- saving ----
const save = (data, type, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); };
async function exportAs(kind) {
  const name = ($('#name').value.trim() || 'Scan').replace(/[\\/:*?"<>|]+/g, '-'); $('#save').close();
  for (const p of pages) { if (!p.out || !p.shown) await apply(p, false); if (kind !== 'jpg' && !p.read) await read(p); }
  await guard('Saving...', async () => {
    const jpeg = async (p) => new Uint8Array(await (await new Promise((ok) => p.shown.toBlob(ok, 'image/jpeg', 0.85))).arrayBuffer());
    if (kind === 'pdf') { const list = []; for (const p of pages) list.push({ jpeg: await jpeg(p), width: p.shown.width, height: p.shown.height, lines: p.read?.lines }); save(makePdf(list, { title: name }), 'application/pdf', `${name}.pdf`); }
    if (kind === 'jpg') for (const [i, p] of pages.entries()) save(await jpeg(p), 'image/jpeg', `${name}${pages.length > 1 ? `-${i + 1}` : ''}.jpg`);
    if (kind === 'txt') save(pages.map((p) => p.read?.text || '').join('\n\n'), 'text/plain;charset=utf-8', `${name}.txt`);
    if (kind === 'md') save(pages.map((p) => p.read?.markdown || '').join('\n\n---\n\n'), 'text/markdown;charset=utf-8', `${name}.md`);
    if (kind === 'json') save(JSON.stringify(pages.map((p) => ({ document: p.read?.document, fields: p.read?.fields, warnings: p.read?.warnings, facts: p.read?.entities, text: p.read?.text, corners: p.corners })), null, 2), 'application/json', `${name}.json`);
  }); refresh();
}

// ---- buttons ----
$('#type').append(...[['auto', 'Automatic'], ...Object.entries(READER_NAMES)].map(([v, t]) => new Option(t, v)));
for (const s of ['#files', '#shot']) $(s).onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; add(f); };
$('#auto').onclick = () => find(pages[cur]); $('#whole').onclick = () => { const p = pages[cur]; p.corners = whole(p.image); p.out = p.read = p.shown = null; p.warn = false; refresh(); };
$('#left').onclick = $('#left2').onclick = () => turn(270); $('#right').onclick = $('#right2').onclick = () => turn(90);
$('#paper').onchange = (e) => { const p = pages[cur]; p.paper = e.target.value; p.out = p.read = p.shown = null; refresh(); }; $('#apply').onclick = () => apply(pages[cur]);
$('#filters').onchange = async (e) => { const p = pages[cur]; p.filter = e.target.value; if (p.out) await guard('Changing the look...', () => look(p)); refresh(); };
$('#read').onclick = $('#again').onclick = () => read(pages[cur]); $('#type').onchange = $('#lang').onchange = () => { if (pages[cur]?.read) read(pages[cur]); };
$('#text').oninput = (e) => { const r = pages[cur].read; if (r) r.text = e.target.value; }; $('#copy').onclick = async () => { try { await navigator.clipboard.writeText($('#text').value); say('Text copied'); } catch { $('#text').select(); say('Press Ctrl+C to copy'); } };
$('#export').onclick = () => $('#save').showModal(); $('#save-close').onclick = () => $('#save').close(); document.querySelectorAll('[data-save]').forEach((b) => { b.onclick = () => exportAs(b.dataset.save); });
const tabs = [...document.querySelectorAll('[data-tab]')]; tabs.forEach((b, i) => { b.onclick = async () => { const p = pages[cur]; if (b.dataset.tab !== 'align' && !p.out) await apply(p, false); if (b.dataset.tab !== 'align' && !p.out) return; tab = b.dataset.tab; refresh(); if (tab === 'text' && !p.read) read(p); }; b.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const n = tabs[(i + d + 3) % 3]; n.focus(); n.click(); } }; });
addEventListener('resize', paint); addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); }); addEventListener('dragleave', () => document.body.classList.remove('drop')); addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('drop'); add([...e.dataTransfer.files]); }); addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) add(f); });
