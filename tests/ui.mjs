// Drives the real screen in Chrome at phone and desktop size. npm run test:ui
import { chromium } from 'playwright-core';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
import { startServer } from '../src/server.js'; import { photograph } from './samples.js'; import { toJpeg, openDocument } from '../src/input.js';
const out = process.env.SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'mash-ui-')), s = await startServer({ port: 0 }), errors = [];
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const p = photograph('licence', { seed: 7, desk: 'dark', tilt: 0.25, spin: 12, W: 1500, H: 1900 }), file = { name: 'licence.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(toJpeg(p.image, 90)) };
for (const [name, viewport, touch] of [['phone', { width: 390, height: 844 }, true], ['desktop', { width: 1280, height: 800 }, false]]) {
  const c = await b.newContext({ viewport, hasTouch: touch, isMobile: touch, acceptDownloads: true }), t = await c.newPage(); t.on('console', (m) => m.type() === 'error' && errors.push(m.text())); t.on('pageerror', (e) => errors.push(e.message));
  await t.goto(s.url); await t.screenshot({ path: `${out}/${name}-1-start.png` });
  assert.ok(await t.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await t.setInputFiles('#files', file); await t.waitForFunction(() => /Page found|check the corners/.test(document.querySelector('#advice').textContent) && !document.querySelector('#status').textContent, null, { timeout: 60000 });
  await t.screenshot({ path: `${out}/${name}-2-align.png` });
  // Drag the first corner away: the outline and the preview must follow it, then the arrow keys must move it too.
  const h = t.locator('.handle').first(), a = await h.boundingBox(), x = a.x + 22, y = a.y + 22, before = await t.evaluate(() => document.querySelector('#preview').toDataURL().length);
  await t.mouse.move(x, y); await t.mouse.down(); await t.mouse.move(x + 45, y + 40, { steps: 5 }); assert.ok(await t.locator('#loupe').isVisible(), 'magnifier shows'); await t.screenshot({ path: `${out}/${name}-3-drag.png` }); await t.mouse.up();
  const m = await h.boundingBox(); assert.ok(Math.abs(m.x - a.x - 45) < 2 && Math.abs(m.y - a.y - 40) < 2, `corner followed the finger ${m.x - a.x} ${m.y - a.y}`); assert.ok(!(await t.locator('#loupe').isVisible()));
  await t.waitForTimeout(100); assert.notEqual(await t.evaluate(() => document.querySelector('#preview').toDataURL().length), before, 'preview followed');
  await h.press('ArrowLeft'); assert.ok((await h.boundingBox()).x < m.x, 'arrow keys move the corner');
  await t.click('#auto'); await t.waitForFunction(() => !document.querySelector('#status').textContent, null, { timeout: 60000 }); const back = await h.boundingBox(); assert.ok(Math.abs(back.x - a.x) < 1.5, 'automatic corners come back');
  await t.click('#apply'); await t.waitForFunction(() => document.querySelector('#tab-look').getAttribute('aria-selected') === 'true' && !document.querySelector('#status').textContent, null, { timeout: 60000 }); await t.screenshot({ path: `${out}/${name}-4-look.png` });
  for (const f of ['bw', 'grey', 'original', 'magic']) { await t.check(`[name=f][value=${f}]`); await t.waitForFunction(() => !document.querySelector('#status').textContent); }
  const t0 = Date.now(); await t.click('#read'); await t.waitForFunction(() => document.querySelector('#text').value.length > 20, null, { timeout: 120000 }); console.log(`${name}: read in the browser in ${((Date.now() - t0) / 1000).toFixed(1)} s`); await t.screenshot({ path: `${out}/${name}-5-text.png`, fullPage: true });
  const text = await t.inputValue('#text'); assert.match(text, /HARRI806144DP9CK/); assert.match(await t.locator('#fields').innerText(), /UK driving licence/);
  await t.click('#export'); const [d] = await Promise.all([t.waitForEvent('download'), t.click('[data-save=pdf]')]); const pdf = fs.readFileSync(await d.path()), pg = await openDocument(pdf); assert.match(pg[0].text, /HARRISON/, 'saved PDF is searchable');
  if (!touch) { await t.selectOption('#lang', 'ben+eng'); await t.waitForFunction(() => !document.querySelector('#status').textContent, null, { timeout: 60000 }); assert.match(await t.inputValue('#text'), /HARRI/); }
  if (touch) { const q = await c.newPage(); await q.goto(s.url); await q.click('#live'); await q.waitForFunction(() => document.querySelector('#camera video').videoWidth > 0); await q.waitForTimeout(1500); await q.click('#snap'); await q.waitForFunction(() => !document.querySelector('#work').hidden && document.querySelector('#advice').textContent, null, { timeout: 60000 }); await q.close(); }
  await c.close();
}
await b.close(); await s.close(); assert.deepEqual(errors, []); console.log(`Screen test passed. Pictures: ${out}`);
