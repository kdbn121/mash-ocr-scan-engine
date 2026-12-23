// Alignment, reading, PDF, inputs and the local server. Uses the included models.
import { test, after } from 'node:test'; import assert from 'node:assert/strict';
import { createScanner, checkQuad, toPng, toJpeg, openDocument, makePdf } from '../src/index.js';
import { homography, applyH, orderQuad, outputSize, trueAspect } from '../src/core/geometry.js'; import { rotate90, warpQuad } from '../src/core/image.js';
import { textSkew, applyFilter } from '../src/core/enhance.js'; import { vote } from '../src/core/reader.js'; import { half, unhalf } from '../src/core/nets.js'; import { buildPage } from '../src/core/layout.js';
import { classifyDocument, findEntities, parseInvoice } from '../src/fields/index.js'; import { exifTurn, sniff } from '../src/input.js'; import { startServer, locate, options } from '../src/server.js'; import { drawDoc, photograph } from './samples.js';

const scanner = await createScanner(), web = await startServer({ port: 0, scanner }); after(() => web.close());
const small = { seed: 6, desk: 'wood', W: 1100, H: 1430 };

test('perspective maths: corners land exactly, any corner order is sorted, crossed corners are refused', () => {
  const q = [[120, 80], [900, 140], [860, 1300], [60, 1210]], H = homography([[0, 0], [100, 0], [100, 140], [0, 140]], q); [[0, 0], [100, 0], [100, 140], [0, 140]].forEach((p, i) => applyH(H, p).forEach((v, k) => assert.ok(Math.abs(v - q[i][k]) < 1e-6)));
  assert.deepEqual(orderQuad([q[2], q[0], q[3], q[1]]), q); assert.deepEqual(checkQuad([q[2], q[0], q[3], q[1]], 1000, 1400), q);
  assert.throws(() => checkQuad([[0, 0], [1, 1]], 10, 10)); assert.throws(() => checkQuad([[0, 0], [5, 5], [10, 10], [20, 20]], 100, 100)); assert.throws(() => checkQuad([[0, 0], ['x', 5], [10, 10], [0, 20]], 100, 100));
});
test('true paper shape is recovered from an angled photo (A4 stays A4, a card stays a card)', () => {
  // A real camera model: focal length 2400, page tilted 35 degrees away.
  const shoot = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => { const a = 35 * Math.PI / 180, b = 12 * Math.PI / 180, X = x * Math.cos(b), Z0 = x * Math.sin(b), Y = y * Math.cos(a) - Z0 * Math.sin(a), Z = 900 + y * Math.sin(a) + Z0 * Math.cos(a); return [1000 + 2400 * X / Z, 1300 + 2400 * Y / Z]; });
  assert.ok(Math.abs(trueAspect(shoot(210, 297), 2000, 2600) - 210 / 297) < 0.01); assert.equal(outputSize(shoot(210, 297), 2000, 2600).paper, 'A4'); assert.equal(outputSize(shoot(171.2, 107.96), 2000, 2600).paper, 'ID card');
});
test('page finder: corners within 1% on wood, and the text is never cut off', async () => {
  const p = photograph('licence', small), r = await scanner.findCorners(p.image); r.quad.forEach((c, i) => assert.ok(Math.hypot(c[0] - p.corners[i][0], c[1] - p.corners[i][1]) < 14, `corner ${i}: ${c} ${p.corners[i]}`));
  // A page that fills the photo with a boxed title inside it: the box must not be taken for the page.
  const d = drawDoc('letter'), im = { w: d.w, h: d.h, data: d.data.slice() }; for (let x = 80; x < 1100; x++) for (const y of [90, 91, 92, 93, 94, 200, 201, 202, 203, 204]) im.data.set([0, 0, 0], (y * d.w + x) * 4); for (let y = 90; y < 205; y++) for (const x of [80, 81, 82, 83, 1096, 1097, 1098, 1099]) im.data.set([0, 0, 0], (y * d.w + x) * 4);
  assert.match((await scanner.scan(im)).text, /Customer Care Manager/);
});
test('licence photo: straightened, read, understood; corners placed by hand give the same result', async () => {
  const p = photograph('licence', { ...small, turn: 180 }), a = await scanner.scan(p.image), b = await scanner.scan(Buffer.from(toJpeg(p.image, 92)), { corners: p.corners });
  for (const r of [a, b]) { assert.equal(r.document.type, 'uk_licence'); for (const [k, v] of Object.entries(p.fields)) assert.equal(r.fields[k], v, k); assert.equal(r.pages[0].turn, 180); } assert.equal(b.pages[0].method, 'manual');
});
test('saved PDF is searchable, in Bangla too', async () => {
  const pdf = makePdf([{ jpeg: new Uint8Array(toJpeg({ w: 400, h: 200, data: new Uint8ClampedArray(320000).fill(255) })), width: 400, height: 200, lines: [{ text: 'Hello £5', quad: [[20, 20], [200, 20], [200, 50], [20, 50]] }, { text: 'ঢাকা বাংলাদেশ', quad: [[20, 80], [200, 80], [200, 110], [20, 110]] }] }], { title: 'টেস্ট (1)' });
  const [pg] = await openDocument(pdf); assert.match(pg.text, /Hello £5/); assert.match(pg.text, /ঢাকা বাংলাদেশ/);
});
test('looks: shadow is removed, a portrait is kept, black and white has two tones; tilt is measured', async () => {
  const p = photograph('licence', { ...small, shadow: 0.7 }), a = (await scanner.align(p.image, { corners: p.corners })).image, m = applyFilter(a, 'magic'), at = (i, x, y) => { const o = (Math.round(y * i.h) * i.w + Math.round(x * i.w)) * 4; return (i.data[o] + i.data[o + 1] + i.data[o + 2]) / 3; };
  const spread = (i) => { const v = [[0.4, 0.8], [0.95, 0.9], [0.1, 0.85], [0.95, 0.1], [0.7, 0.75]].map(([x, y]) => at(i, x, y)); return Math.max(...v) - Math.min(...v); }; assert.ok(spread(m) < spread(a) * 0.45, `${spread(a)} to ${spread(m)}`); assert.ok(at(m, 0.16, 0.6) < 150, 'portrait still dark');
  assert.equal(new Set(applyFilter(a, 'bw').data).size, 2);
  const d = drawDoc('letter'), t = Math.tan(3 * Math.PI / 180), W = d.w, H = d.h; const s = textSkew(warpQuad(d, [[0, -W / 2 * t + 0], [W, W / 2 * t], [W, H + W / 2 * t], [0, H - W / 2 * t]].map(([x, y]) => [x, y]), W, H)); assert.ok(Math.abs(Math.abs(s) - 3) < 0.3, String(s));
});
test('file types come from the content; camera orientation is read; bad files give a clear message', async () => {
  const e = Buffer.from('ffd8ffe1001c457869660000' + '4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000', 'hex'); assert.equal(exifTurn(e), 90); assert.equal(sniff(new Uint8Array(20)), null);
  await assert.rejects(openDocument(Buffer.from('hello, not a picture')), /cannot be scanned/); const d = drawDoc('badge'); assert.equal((await openDocument(toPng(d)))[0].image.w, d.w); const r = rotate90(rotate90(d, 90), 270); assert.deepEqual([r.w, r.h, r.data[4000]], [d.w, d.h, d.data[4000]]);
});
test('document types, invoices, facts, tables, voting and half numbers', () => {
  assert.equal(classifyDocument('Licence summary Check code: AB Endorsements DVLA driving licence').type, 'dvla_summary'); assert.equal(classifyDocument('Dear Sir, hello').type, 'text');
  assert.deepEqual(parseInvoice('ACME LTD\nInvoice No: INV-2041\nDate: 03/11/2026\nDue date: 03/12/2026\nSub total £1,200.00\nVAT £240.00\nTotal due £1,440.00'), { seller: 'ACME LTD', invoiceNumber: 'INV-2041', date: '2026-11-03', subtotal: '1200.00', tax: '240.00', total: '1440.00', currency: 'GBP' });
  const f = findEntities('Mail a.b@test.example or 0161 496 0123, bd 01712-345678. IBAN GB82 WEST 1234 5698 7654 32 card 4111 1111 1111 1111 paid £1,250.00 on ১৬/১২/২০২৬'); assert.deepEqual(f.emails, ['a.b@test.example']); assert.equal(f.phones.length, 2); assert.deepEqual(f.ibans, ['GB82WEST12345698765432']); assert.deepEqual(f.cards, ['**** **** **** 1111']); assert.deepEqual(f.dates, ['2026-12-16']); assert.deepEqual(f.money, ['£1,250.00']);
  const row = (y, ...c) => c.map((t, i) => ({ text: t, confidence: 1, quad: [[i * 200, y], [i * 200 + 90, y], [i * 200 + 90, y + 20], [i * 200, y + 20]] })), pg = buildPage([...row(0, 'Item', 'Qty', 'Price'), ...row(30, 'Tea', '2', '3.00'), ...row(60, 'Cake', '1', '4.00')]); assert.deepEqual(pg.tables[0][1], ['Tea', '2', '3.00']); assert.match(pg.markdown, /\| Tea \| 2 \| 3\.00 \|/);
  assert.equal(vote([{ text: 'PD5O17', confidence: 0.8 }, { text: 'PD5017', confidence: 0.78 }, { text: 'PD5017', confidence: 0.7 }]).text, 'PD5017'); for (const v of [0, 0.5, 1, 0.1]) assert.ok(Math.abs(unhalf(half(v)) - v) < 1e-3);
});
test('local server: scans, protects files, refuses other sites and bad options', async () => {
  const p = photograph('badge', { ...small, desk: 'dark' }), r = await fetch(`${web.url}/api/scan?type=phd`, { method: 'POST', body: toJpeg(p.image, 90) }), j = await r.json(); assert.equal(j.fields.licenceNumber, 'PD5017'); assert.ok(!('image' in j.pages[0]));
  assert.equal((await fetch(`${web.url}/`)).status, 200); for (const u of ['/../package.json', '/%2e%2e/package.json', '/models/..%2fpackage.json', '/package.json', '/vendor/package.json']) assert.equal((await fetch(web.url + u)).status, 404, u); assert.equal(locate('/models/../../x'), null);
  assert.equal((await fetch(`${web.url}/api/scan`, { method: 'POST', body: 'x', headers: { origin: 'https://evil.example' } })).status, 403); assert.equal((await fetch(`${web.url}/api/scan`, { method: 'POST', body: 'not a picture' })).status, 400); assert.throws(() => options(new URLSearchParams('turn=45'))); await assert.rejects(scanner.scan(p.image, { lang: '../x' }), /Bad language/);
});
test('barcodes are read', async () => {
  // Code 39 for "PD5017", drawn bar by bar.
  const C = { '*': 'nwnnwnwnn', P: 'nnwnwnnwn', D: 'nnnnwwnnw', 1: 'wnnwnnnnw', 7: 'nnnwnnwnw', 5: 'wnnwwnnnn', 0: 'nnnwwnwnn' }, im = { w: 900, h: 300, data: new Uint8ClampedArray(900 * 300 * 4).fill(255) }; let x = 60;
  for (const ch of '*PD5017*') { [...C[ch]].forEach((n, i) => { const w = n === 'w' ? 9 : 3; if (i % 2 === 0) for (let y = 60; y < 240; y++) for (let k = 0; k < w; k++) im.data.set([0, 0, 0], (y * 900 + x + k) * 4); x += w; }); x += 3; }
  const r = await scanner.scan(im, { corners: 'none', turn: 0, codes: true }); assert.equal(r.pages[0].codes[0]?.text, 'PD5017');
});

test('a Bangla page comes out upright whichever way it was photographed', async () => {
  for (const turn of [0, 90, 180, 270]) { const p = photograph('bangla', { ...small, seed: 20, turn }), a = await scanner.align(p.image, { lang: 'ben' }); assert.equal(a.turn, (360 - turn) % 360, `turned ${turn}`); }
});

test('threads: the scanner uses no more threads than the processor time it really gets', async () => {
  const { realCores } = await import('../src/cpu.js'), { execFileSync } = await import('node:child_process');
  const n = await realCores(4, 200); assert.ok(n >= 1 && n <= 4);
  let one; try { one = execFileSync('taskset', ['-c', '0', process.execPath, '-e', `require('os').availableParallelism=()=>4;import(${JSON.stringify(new URL('../src/cpu.js', import.meta.url).href)}).then(async m=>console.log(await m.realCores()))`]).toString().trim(); } catch { return; } // no taskset here
  assert.equal(one, '1');
});
