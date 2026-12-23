// Makes realistic "phone photos" of invented documents, with the exact text and page corners
// known, so accuracy can be measured. Everybody and everything on them is fictional.
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import { homography } from '../src/core/geometry.js';

try { const r = createRequire(import.meta.url); GlobalFonts.registerFromPath(r.resolve('@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-400-normal.woff2'), 'Bangla'); } catch { /* Bangla sample is skipped */ }

const L = (t, s = 26, o = {}) => ({ t, s, ...o });
export const DOCS = {
  letter: { w: 1240, h: 1754, lines: [L('Greenfield Property Services', 44, { b: 1 }), L('14 Orchard Lane, Stockport, SK4 1RR'), L('Telephone: 0161 496 0123   Email: hello@greenfield.example'), L(''), L('12 November 2026'), L('Dear Mr Harrison,'), L('Thank you for your letter about the repairs at 27 Maple Avenue. Our engineer'), L('visited on Tuesday and found that the kitchen pipe had been leaking for several'), L('weeks. The damaged section was replaced and the pressure was tested twice.'), L(''), L('The total cost of the work was £1,284.50, which is covered by your agreement.'), L('You do not need to pay anything. If the problem returns within 90 days, please'), L('call us and quote reference GPS-20417.'), L(''), L('We will also inspect the boiler on 3 December 2026 between 09:00 and 11:30.'), L('Please make sure that someone over 18 is at home to let the engineer in.'), L(''), L('Yours sincerely,'), L('Margaret Whitfield', 28, { b: 1 }), L('Customer Care Manager')] },
  licence: { w: 1284, h: 810, bg: '#f3d9dd', type: 'uk_licence', lines: [L('DRIVING LICENCE   UK', 44, { b: 1 }), L('1. HARRISON', 38, { x: 420 }), L('2. MR DANIEL PETER', 34, { x: 420 }), L('3. 14.06.1984 UNITED KINGDOM', 34, { x: 420 }), L('4a. 02.05.2022 4c. DVLA', 34, { x: 420 }), L('4b. 01.05.2032', 34, { x: 420 }), L('5. HARRI806144DP9CK 27', 38, { x: 420, b: 1 }), L('8. 27 MAPLE AVENUE, STOCKPORT, SK4 1RR', 28, { x: 420 })],
    fields: { surname: 'HARRISON', forenames: 'DANIEL PETER', dateOfBirth: '1984-06-14', issueDate: '2022-05-02', expiryDate: '2032-05-01', licenceNumber: 'HARRI806144DP9CK', postcode: 'SK4 1RR' } },
  passport: { w: 1250, h: 880, bg: '#e9e4d2', type: 'mrz', lines: [L('PASSPORT', 46, { b: 1 }), L('Type P   Code UTO   Passport No. L898902C3', 28, { x: 430 }), L('Surname ERIKSSON', 32, { x: 430 }), L('Given names ANNA MARIA', 32, { x: 430 }), L('Nationality UTOPIAN', 28, { x: 430 }), L('Date of birth 12 AUG 1974', 28, { x: 430 }), L('Date of expiry 15 APR 2032', 28, { x: 430 }), L(''), L(''), L('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<', 43, { mono: 1, x: 50 }), L('L898902C36UTO7408122F3204153ZE184226B<<<<<16', 43, { mono: 1, x: 50 })],
    fields: { documentNumber: 'L898902C3', surname: 'ERIKSSON', givenNames: 'ANNA MARIA', dateOfBirth: '1974-08-12', expiryDate: '2032-04-15', checksValid: true } },
  insurance: { w: 1240, h: 1754, type: 'insurance', lines: [L('CERTIFICATE OF MOTOR INSURANCE', 42, { b: 1 }), L(''), L('Certificate Number: ZEGO-7734182', 28), L('Registration mark of vehicle: AB12 CDE', 28), L('Name of policyholder: DANIEL HARRISON', 28), L('Effective date of commencement: 01/09/2026', 28), L('Date of expiry of insurance: 31/08/2027', 28), L(''), L('Persons or classes of persons entitled to drive: the policyholder only,'), L('provided that the person driving holds a licence to drive the vehicle.'), L(''), L('Limitations as to use: social, domestic and pleasure purposes and use for'), L('hire and reward (private hire). Racing and speed testing are excluded.'), L(''), L('Underwritten by Zego Insurance. I hereby certify that the policy satisfies'), L('the requirements of the relevant law applicable in Great Britain.')],
    fields: { policyNumber: 'ZEGO-7734182', insurer: 'Zego', policyHolder: 'DANIEL HARRISON', vehicleReg: 'AB12 CDE', startDate: '2026-09-01', expiryDate: '2027-08-31', hireReward: 'Yes' } },
  mot: { w: 1240, h: 1754, type: 'mot', lines: [L('MOT test certificate', 46, { b: 1 }), L(''), L('Vehicle registration AB12 CDE', 32), L('MOT test number 4821 7730 1956', 32), L('Make TOYOTA', 32), L('Date of the test 02/10/2026', 32), L('Expiry date 01/10/2027', 32), L('Odometer reading 45,210 miles', 32), L(''), L('Monitor and repair if necessary (advisories):', 28, { b: 1 }), L('Nearside front tyre worn close to the legal limit (5.2.3 (e))'), L('Offside rear brake disc slightly pitted (1.1.14 (a) (ii))')],
    fields: { testNumber: '482177301956', vehicleReg: 'AB12 CDE', make: 'TOYOTA', testDate: '2026-10-02', expiryDate: '2027-10-01', mileage: '45210' } },
  badge: { w: 1284, h: 810, bg: '#d9ecf5', type: 'phd', lines: [L('STOCKPORT COUNCIL', 48, { b: 1 }), L('PRIVATE HIRE DRIVER', 44, { b: 1 }), L(''), L('Badge No: PD5017', 44), L('Date of Issue: 04 March 2026', 34), L('Expiry Date: 03 March 2029', 34)],
    fields: { licenceNumber: 'PD5017', issueDate: '2026-03-04', expiryDate: '2029-03-03', council: 'Stockport Council' } },
  receipt: { w: 720, h: 1500, type: 'invoice', lines: [L('MAPLE STREET CAFE', 40, { b: 1 }), L('Receipt No: 0048213', 28), L('Date: 18/12/2026 13:42', 28), L(''), L('Flat white', 28, { r: '3.40' }), L('Toasted sandwich', 28, { r: '6.95' }), L('Carrot cake', 28, { r: '4.25' }), L('Sparkling water', 28, { r: '2.10' }), L(''), L('Subtotal', 28, { r: '16.70' }), L('VAT 20%', 28, { r: '3.34' }), L('TOTAL £', 34, { r: '20.04', b: 1 }), L(''), L('Paid by card. Thank you for visiting!')],
    fields: { seller: 'MAPLE STREET CAFE', invoiceNumber: '0048213', date: '2026-12-18', subtotal: '16.70', tax: '3.34', total: '20.04' } },
  bangla: { w: 1240, h: 1100, lang: 'ben+eng', lines: [L('আমার সোনার বাংলা', 52, { bn: 1 }), L('ঢাকা বাংলাদেশের রাজধানী এবং সবচেয়ে বড় শহর।', 38, { bn: 1 }), L('এই নথিটি পরীক্ষার জন্য তৈরি করা হয়েছে।', 38, { bn: 1 }), L('তারিখ ১৬ ডিসেম্বর ২০২৬', 38, { bn: 1 }), L('সবাইকে বিজয় দিবসের শুভেচ্ছা জানাই।', 38, { bn: 1 })] },
};

export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function drawDoc(name) {
  if (typeof name === 'object') return name; // a ready-made page picture { w, h, data, text }
  const d = DOCS[name], c = createCanvas(d.w, d.h), x = c.getContext('2d'); x.fillStyle = d.bg || '#fbfaf6'; x.fillRect(0, 0, d.w, d.h);
  if (d.type === 'uk_licence' || d.type === 'mrz') { x.fillStyle = '#9aa3ad'; x.fillRect(60, 150, 300, 390); x.fillStyle = '#6d7680'; x.beginPath(); x.arc(210, 300, 80, 0, 7); x.fill(); x.fillRect(110, 400, 200, 140); }
  let y = d.h > 1000 ? 150 : 90; const text = []; x.fillStyle = '#1b1b1f';
  for (const l of d.lines) { x.font = `${l.b ? 'bold ' : ''}${l.s}px ${l.bn ? 'Bangla' : l.mono ? '"Liberation Mono"' : '"Liberation Sans"'}`; const X = l.x ?? 100; if (l.t) { x.fillText(l.t, X, y); if (l.r) x.fillText(l.r, d.w - 100 - x.measureText(l.r).width, y); text.push(l.r ? `${l.t} ${l.r}` : l.t); } y += l.s * (l.t ? 1.75 : 1.2); }
  return { w: d.w, h: d.h, data: x.getImageData(0, 0, d.w, d.h).data, text: text.join('\n') };
}

/** A photo of the document: desk, angle, soft shadow, uneven light, slight blur and sensor noise. */
export function photograph(name, { seed = 1, desk = 'wood', tilt = 0.12, spin = 8, shadow = 0.45, noise = 7, blur = 0, turn = 0, W = 2000, H = 2600, bend = 0, fixed = false } = {}) {
  const doc = drawDoc(name), R = rng(seed), land = doc.w > doc.h; if (!fixed && land !== (turn % 180 !== 0)) [W, H] = [Math.max(W, H), Math.min(W, H)];
  const rw = turn % 180 ? doc.h : doc.w, rh = turn % 180 ? doc.w : doc.h, s = 0.78 * Math.min(W / rw, H / rh), a = (R() * 2 - 1) * spin * Math.PI / 180, j = () => (R() * 2 - 1) * tilt * Math.min(rw, rh) * s * 0.5;
  const base = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const X = u * rw * s / 2, Y = v * rh * s / 2; return [W / 2 + X * Math.cos(a) - Y * Math.sin(a) + j(), H / 2 + X * Math.sin(a) + Y * Math.cos(a) + j()]; });
  const k = turn / 90, src = [0, 1, 2, 3].map((i) => [[0, 0], [doc.w, 0], [doc.w, doc.h], [0, doc.h]][(i - k + 4) % 4]); // turned page: which paper corner is at each photo corner
  const I = homography(base, src), data = new Uint8ClampedArray(W * H * 4), desks = { wood: [126, 88, 58], dark: [42, 44, 50], pale: [214, 211, 205], blue: [70, 98, 132], cloth: [150, 60, 64] }, D = desks[desk];
  const sx = R() * W, sd = 0.4 + R() * 0.5, g = () => (R() + R() + R() - 1.5) * noise * 1.15;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = I[6] * x + I[7] * y + 1; let u = (I[0] * x + I[1] * y + I[2]) / q, v = (I[3] * x + I[4] * y + I[5]) / q; if (bend) v += Math.sin(u / doc.w * Math.PI) * bend;
    const o = (y * W + x) * 4; let r, gg, b;
    if (u >= 0 && v >= 0 && u < doc.w - 1 && v < doc.h - 1) { const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, i = (y0 * doc.w + x0) * 4, n = i + doc.w * 4, m = (c) => (doc.data[i + c] * (1 - fx) + doc.data[i + 4 + c] * fx) * (1 - fy) + (doc.data[n + c] * (1 - fx) + doc.data[n + 4 + c] * fx) * fy; r = m(0); gg = m(1); b = m(2); }
    else { const t = desk === 'wood' ? Math.sin(y * 0.035 + Math.sin(x * 0.004) * 5) * 11 + Math.sin(y * 0.4 + x * 0.01) * 4 : desk === 'cloth' ? ((x >> 3) + (y >> 3)) % 2 * 9 : 0, near = u > -14 && v > -14 && u < doc.w + 26 && v < doc.h + 26 ? 0.72 : 1; r = (D[0] + t) * near; gg = (D[1] + t) * near; b = (D[2] + t) * near; }
    const e = (x - sx) * sd + (y - H * 0.4) * (1 - sd), lit = (1 - shadow / (1 + Math.exp(-e / 160))) * (1.04 - 0.16 * ((x / W - 0.4) ** 2 + (y / H - 0.4) ** 2)), nn = g();
    data[o] = r * lit * 1.0 + nn; data[o + 1] = gg * lit * 0.975 + nn; data[o + 2] = b * lit * 0.9 + nn; data[o + 3] = 255;
  }
  let img = { w: W, h: H, data };
  if (blur) { const c = createCanvas(W, H), x = c.getContext('2d'), d = x.createImageData(W, H); d.data.set(data); x.putImageData(d, 0, 0); const c2 = createCanvas(W, H), x2 = c2.getContext('2d'); x2.filter = `blur(${blur}px)`; x2.drawImage(c, 0, 0); img = { w: W, h: H, data: x2.getImageData(0, 0, W, H).data }; }
  return { image: img, corners: base, text: doc.text, fields: DOCS[name]?.fields, type: DOCS[name]?.type || 'text', lang: DOCS[name]?.lang || 'eng' };
}

export const CASES = [
  ['letter', { seed: 1, desk: 'wood' }], ['letter', { seed: 2, desk: 'pale', tilt: 0.2 }], ['letter', { seed: 3, desk: 'dark', turn: 180 }], ['letter', { seed: 4, desk: 'cloth', tilt: 0.3, spin: 14 }], ['letter', { seed: 5, desk: 'blue', blur: 1.6, noise: 12 }],
  ['licence', { seed: 6, desk: 'wood' }], ['licence', { seed: 7, desk: 'dark', tilt: 0.25, spin: 12 }], ['licence', { seed: 8, desk: 'pale', turn: 90 }], ['licence', { seed: 9, desk: 'cloth', turn: 180, W: 1500, H: 1900 }],
  ['passport', { seed: 10, desk: 'blue' }], ['passport', { seed: 11, desk: 'wood', tilt: 0.22, turn: 270 }],
  ['insurance', { seed: 12, desk: 'dark' }], ['insurance', { seed: 13, desk: 'pale', shadow: 0.6 }], ['mot', { seed: 14, desk: 'wood', tilt: 0.25 }], ['mot', { seed: 15, desk: 'cloth', turn: 90 }],
  ['badge', { seed: 16, desk: 'dark' }], ['badge', { seed: 17, desk: 'pale', tilt: 0.25 }], ['receipt', { seed: 18, desk: 'wood' }], ['receipt', { seed: 19, desk: 'blue', tilt: 0.25, spin: 14 }], ['bangla', { seed: 20, desk: 'wood' }],
];
