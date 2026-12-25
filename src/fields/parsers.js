// Turns OCR text into fields. Every result is a PROPOSAL: the driver confirms or edits it,
// then staff check it against the photo and approve. Prepared by MASH.
//
// v2.23 rebuild. Built for real phone photos, where the scanner often:
//  - misreads field numbers ("1." as "l." or "|."), letters as digits and digits as letters,
//  - splits one field over two lines (address with the postcode on the next line),
//  - joins two fields on one line.
// So each field is found in several independent ways and the answers are checked against
// each other (the DVLA licence number holds the surname, date of birth and initials).
import { parse as parseMrzLines } from 'mrz';

const clean = (s) => String(s || '').replace(/[‘’`´]/g, "'").replace(/\s+/g, ' ').trim();
const letters = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
const pad2 = (n) => String(n).padStart(2, '0');

export function toIso(d, m, y, now = new Date()) {
  let yy = String(y);
  if (yy.length === 2) { const n = Number(yy); yy = String(n + 2000 > now.getUTCFullYear() + 20 ? 1900 + n : 2000 + n); }
  const Y = Number(yy), M = Number(m), D = Number(d);
  if (!Y || !M || !D || Y < 1900 || Y > 2100) return null;
  const dt = new Date(Date.UTC(Y, M - 1, D));
  return dt.getUTCDate() === D && dt.getUTCMonth() === M - 1 ? `${Y}-${pad2(M)}-${pad2(D)}` : null;
}

// Digits the scanner often reads as letters, inside a date or number.
const DIGITISH = { O: '0', o: '0', Q: '0', D: '0', I: '1', l: '1', i: '1', '|': '1', '!': '1', L: '1', Z: '2', z: '2', S: '5', s: '5', B: '8', G: '6', b: '6', T: '7', g: '9' };
const toDigits = (s) => String(s).replace(/[OoQDIli|!LZzSsBGbTg]/g, (c) => DIGITISH[c]);
const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };

// Every date in a piece of text, in reading order: 31.08.2028, 31/08/28, 31-08-2028,
// 31 08 2028, 31 Aug 2028, 31st August 2028, 31-AUG-2028, 2028-08-31. Returns ISO dates.
export function findDates(text, now = new Date()) {
  const out = [];
  const t = String(text || '');
  const num = /(?<![\dA-Za-z])([0-3OoIl|]?[\dOoIlSsBZ|])\s?[.\/\-,: ]\s?([01OoIl|]?[\dOoIlSsBZ|])\s?[.\/\-,: ]\s?([12][\dOoIl][\dOoIlSsBZ]{2}(?=\d{1,2}:\d{2})|[12][\dOoIl][\dOoIlSsBZ]{2}(?![\dA-Za-z])|[\dOoIlSsBZ]{2}(?![\dA-Za-z]))/g;
  for (const m of t.matchAll(num)) { const iso = toIso(toDigits(m[1]), toDigits(m[2]), toDigits(m[3]), now); if (iso) out.push({ iso, at: m.index }); }
  const word = /(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s.\-\/]+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[\s.,\-\/]+((?:19|20)\d{2})/gi;
  for (const m of t.matchAll(word)) { const iso = toIso(m[1], MONTHS[m[2].slice(0, 4).toUpperCase()] || MONTHS[m[2].slice(0, 3).toUpperCase()], m[3], now); if (iso) out.push({ iso, at: m.index }); }
  const isoRe = /(?<!\d)((?:19|20)\d{2})-(\d{2})-(\d{2})(?!\d)/g;
  for (const m of t.matchAll(isoRe)) { const iso = toIso(m[3], m[2], m[1], now); if (iso) out.push({ iso, at: m.index }); }
  return out.sort((a, b) => a.at - b.at).map((x) => x.iso);
}

// UK postcode, with the usual misreads fixed (O/0, I/1 in the right places).
export function findPostcode(text) {
  const t = String(text || '').toUpperCase();
  const re = /\b([A-Z]{1,2}[0-9OIL][0-9A-Z]?)\s?([0-9OIL][A-Z]{2})\b/g;
  for (const m of t.matchAll(re)) {
    const k = m[1].search(/[0-9OIL]/);
    // After the area letters: the district is digits (O, I, L misread), except a final letter in W1A style.
    const out = m[1].slice(0, k) + m[1].slice(k).replace(/[OIL]/g, (c) => ({ O: '0', I: '1', L: '1' }[c]));
    const inw = m[2].replace(/^[OIL]/, (c) => ({ O: '0', I: '1', L: '1' }[c]));
    const pc = `${out} ${inw}`;
    if (/^(GIR 0AA|[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2})$/.test(pc) && !/^(DVLA|DATE)/.test(pc)) return pc;
  }
  return '';
}

const TITLES = /^(MR|MRS|MS|MISS|MX|DR|PROF|SIR|REV)\b\.?\s*/i;

// ---- DVLA licence number: SURNM(5) + decade + month(+50 female) + day + year digit + initials(2) + digit + 2 check ----
const LETTERISH = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G', 4: 'A', ')': 'J', ']': 'J', '}': 'J', '(': 'C', '[': 'C', '{': 'C', $: 'S', '@': 'A', '€': 'E', '|': 'I', '!': 'I', '£': 'E' };
const fixAt = (ch, wantDigit) => (wantDigit ? (DIGITISH[ch] || ch) : (ch !== '9' ? LETTERISH[ch] || ch : ch));
const NUM_SHAPE = 'LLLLLDDDDDDLLDLL'; // L letter (or 9 filler), D digit
function numberCandidates(s) {
  const out = [];
  const compact = String(s || '').toUpperCase().replace(/[^A-Z0-9|!()[\]{}$@€£]/g, '');
  for (let i = 0; i + 16 <= compact.length; i++) {
    const fixed = [...compact.slice(i, i + 16)].map((c, k) => fixAt(c, NUM_SHAPE[k] === 'D')).join('');
    if (!/^[A-Z][A-Z9]{4}\d{6}[A-Z9]{2}\d[A-Z]{2}$/.test(fixed)) continue;
    const mm = Number(fixed.slice(6, 8)), dd = Number(fixed.slice(8, 10));
    if (((mm >= 1 && mm <= 12) || (mm >= 51 && mm <= 62)) && dd >= 1 && dd <= 31) out.push(fixed);
  }
  return out;
}
// The 16-character DVLA number. Scored so a real number beats a chance match inside other text:
// its first 5 letters start a word on the card (the surname) and its date of birth is printed too.
export function findLicenceNumber(text, all = text) {
  const words = new Set((String(all).toUpperCase().match(/[A-Z]{2,}/g) || []));
  const dates = new Set(findDates(all));
  let best = '', bestScore = -1;
  const lines = String(text || '').split('\n');
  for (const line of lines) {
    for (const c of numberCandidates(line)) {
      const sn = c.slice(0, 5).replace(/9+$/, '');
      let score = 1;
      if ([...words].some((w) => w !== c.slice(0, w.length) && w.length >= sn.length && w.startsWith(sn))) score += 5;
      const dob = decodeLicenceNumber(c)?.dateOfBirth;
      if (dob && dates.has(dob)) score += 4;
      if (/(?:^|\s)[5S]\s?[.,:;]/.test(line)) score += 2;
      if (score > bestScore) { best = c; bestScore = score; }
    }
  }
  return best;
}
/** Date of birth, sex and initials held inside the licence number. */
export function decodeLicenceNumber(num, now = new Date()) {
  if (!/^[A-Z9]{5}\d{6}[A-Z9]{2}\d[A-Z]{2}$/.test(num || '')) return null;
  let mm = Number(num.slice(6, 8)); const female = mm > 50; if (female) mm -= 50;
  const yy = Number(num[5] + num[10]);
  const y = 2000 + yy <= now.getUTCFullYear() - 16 ? 2000 + yy : 1900 + yy;
  return { dateOfBirth: toIso(num.slice(8, 10), mm, y, now), sex: female ? 'F' : 'M', surnameStart: num.slice(0, 5).replace(/9+$/, ''), initials: num.slice(11, 13).replace(/9/g, '') };
}

// Text after a numbered field marker on the card ("1.", "2.", "4b." ...). Tries the start of a
// line first, then anywhere in the line. "1" is often read as l, I, | or !.
function fieldText(lines, n) {
  const mark = n === '1' ? '[1lI|!]' : n === '5' ? '[5S]' : n === '8' ? '[8B]' : n.replace(/b$/, '[b6h]').replace(/a$/, '[a@]').replace(/c$/, '[ce]');
  const starts = new RegExp(`^\\W{0,2}${mark}\\s?[.,:;]\\s*(.+)$`, 'i');
  const inside = new RegExp(`(?:^|\\s)${mark}\\s?[.,:;]\\s*(.+)$`, 'i');
  for (const re of [starts, inside]) for (let i = 0; i < lines.length; i++) { const m = lines[i].match(re); if (m && clean(m[1])) return { text: clean(m[1]), line: i }; }
  return { text: '', line: -1 };
}
const isMarkerLine = (l) => /^\W{0,2}(?:[1-9lI|!]|4[a-c@])\s?[.,:;]\s*\S/i.test(l);
const properName = (s) => clean(s).replace(/[^A-Za-z' \-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();

// UK photocard driving licence, FRONT. Card fields: 1 surname, 2 first names, 3 date and place
// of birth, 4a issue date, 4b expiry date, 4c issued by, 5 licence number, 8 address.
export function parseUkLicenceFront(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const licenceNumber = findLicenceNumber(fieldText(lines, '5').text, all) || findLicenceNumber(all, all);
  const fromNum = decodeLicenceNumber(licenceNumber, now);

  // Surname: field 1, else the word that starts with the licence number's first 5 letters.
  let surname = properName(fieldText(lines, '1').text);
  if (fromNum?.surnameStart && letters(surname).slice(0, 5) !== fromNum.surnameStart.slice(0, 5)) {
    const words = all.toUpperCase().match(/[A-Z][A-Z'\-]{1,30}/g) || [];
    const hit = words.filter((w) => letters(w).startsWith(fromNum.surnameStart) && (fromNum.surnameStart.length === 5 || letters(w) === fromNum.surnameStart))
      .sort((a, b) => b.length - a.length)[0];
    if (hit) surname = hit.replace(/['\-]+$/, '');
  }

  // First names: field 2, title (MR, MRS ...) taken off.
  let f2 = properName(fieldText(lines, '2').text);
  if (surname && f2.startsWith(surname + ' ')) f2 = f2.slice(surname.length + 1);
  const title = (f2.match(TITLES) || [''])[0].replace('.', '').trim();
  const forenames = f2.replace(TITLES, '').trim();

  // Date and place of birth (3), issue (4a), expiry (4b).
  const f3 = fieldText(lines, '3').text;
  let dateOfBirth = findDates(f3, now)[0] || null;
  const placeOfBirth = dateOfBirth ? clean(f3.replace(/^.*?\d{2,4}(?=\D*$)/, '').replace(/^[^A-Za-z]+/, '')) : '';
  let issueDate = findDates(fieldText(lines, '4a').text, now)[0] || null;
  let expiryDate = findDates(fieldText(lines, '4b').text, now)[0] || null;
  // Fallback: every date on the card. Birth is the earliest; expiry the latest in the future.
  const dates = [...new Set(findDates(all, now))];
  const today = now.toISOString().slice(0, 10);
  if (fromNum?.dateOfBirth && (!dateOfBirth || dateOfBirth !== fromNum.dateOfBirth)) {
    // The licence number is printed large and reads more reliably than field 3.
    if (!dateOfBirth || dates.includes(fromNum.dateOfBirth)) dateOfBirth = fromNum.dateOfBirth;
  }
  if (!dateOfBirth) dateOfBirth = dates.filter((d) => d < `${now.getUTCFullYear() - 16}-12-31`).sort()[0] || null;
  if (!expiryDate) expiryDate = dates.filter((d) => d > today).sort().at(-1) || null;
  if (!issueDate) issueDate = dates.filter((d) => d !== dateOfBirth && d !== expiryDate && d <= today).sort().at(-1) || null;

  // Address: field 8 and the lines after it, up to the next field, always ending with the postcode.
  const f8 = fieldText(lines, '8');
  let address = '';
  if (f8.line >= 0) {
    const parts = [f8.text];
    for (let i = f8.line + 1; i < lines.length && parts.length < 5; i++) {
      if (isMarkerLine(lines[i]) || /^\s*\d{1,2}\s*[.,]\s*[A-Z]{1,2}\d?\b/.test(lines[i])) break;
      parts.push(lines[i]);
      if (findPostcode(lines[i])) break;
    }
    address = clean(parts.map((p) => p.replace(/[,\s]+$/, '')).filter(Boolean).join(', '));
  }
  const postcode = findPostcode(address) || findPostcode(all);
  if (postcode && !address.toUpperCase().replace(/\s/g, '').includes(postcode.replace(/\s/g, ''))) address = clean(`${address.replace(/[,\s]+$/, '')}, ${postcode}`).replace(/^,\s*/, '');
  else if (postcode) address = address.replace(new RegExp(postcode.replace(' ', '\\s?'), 'i'), postcode);

  return {
    surname, forenames, title,
    dateOfBirth, placeOfBirth: placeOfBirth.slice(0, 40),
    issueDate, expiryDate,
    issuer: /DVLA|DVA/.test(all.toUpperCase()) ? (/\bDVA\b/.test(all.toUpperCase()) ? 'DVA' : 'DVLA') : '',
    licenceNumber,
    address: address.slice(0, 200),
    postcode,
  };
}

// Councils that issue Private Hire licences (Greater Manchester first), and London.
const COUNCILS = [
  ['stockport', 'Stockport Council'], ['manchester', 'Manchester City Council'], ['salford', 'Salford City Council'],
  ['trafford', 'Trafford Council'], ['tameside', 'Tameside Council'], ['oldham', 'Oldham Council'], ['rochdale', 'Rochdale Council'],
  ['bolton', 'Bolton Council'], ['bury', 'Bury Council'], ['wigan', 'Wigan Council'], ['cheshire east', 'Cheshire East Council'],
  ['rossendale', 'Rossendale Council'], ['blackburn', 'Blackburn with Darwen Council'], ['high peak', 'High Peak Council'],
  ['wolverhampton', 'City of Wolverhampton Council'], ['transport for london', 'Transport for London'], ['tfl', 'Transport for London'],
];
const NUMBER_WORDS = /(badge|licen[cs]e|lic\.?|plate|driver|phd|ref(?:erence)?|number|no\b|no\.|nº|#)/i;
const EXPIRY_WORDS = /(expir|expires|valid\s*(?:until|till|to)|end\s*date|date\s*of\s*expiry|renewal\s*date|exp\.?\b)/i;
const ISSUE_WORDS = /(issue|grant|start|from|commenc)/i;

// A number-like token: letters and digits with at least 3 digits (PD5017, PH 01234, 2019/0456, D-12345).
const tokenRe = /\b([A-Z]{0,4}[\s\-\/]?\d{3,7}(?:[\/\-]\d{1,6})?[A-Z]?)\b/g;
function numberTokens(s) {
  return [...String(s || '').toUpperCase().matchAll(tokenRe)].map((m) => m[1].replace(/\s+/g, ''))
    .filter((t) => !/^(19|20)\d{2}$/.test(t) && !/^\d{1,2}[\/\-]\d{1,2}$/.test(t) && !/^0\d{9,}$/.test(t) && t.replace(/\D/g, '').length <= 7);
}

// Private Hire Driver licence, paper or badge. Layouts differ by council, so the engine looks
// for the words next to each value (Expiry, Badge No ...) and checks dates make sense.
export function parsePhdLicence(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const today = now.toISOString().slice(0, 10);

  let expiryDate = null, issueDate = null;
  for (let i = 0; i < lines.length && !expiryDate; i++) {
    const k = lines[i].search(EXPIRY_WORDS); // the date after the word "Expires", not one before it
    if (k >= 0) expiryDate = findDates([lines[i].slice(k), lines[i + 1] || '', lines[i + 2] || ''].join(' '), now)[0] || null;
  }
  for (let i = 0; i < lines.length && !issueDate; i++) {
    const k = lines[i].search(ISSUE_WORDS);
    if (k >= 0) { const e = lines[i].search(EXPIRY_WORDS); issueDate = findDates([e > k ? lines[i].slice(k, e) : lines[i].slice(k), e > k ? '' : lines[i + 1] || ''].join(' '), now)[0] || null; }
  }
  const dates = [...new Set(findDates(all, now))];
  if (!expiryDate || (issueDate && expiryDate <= issueDate)) expiryDate = dates.filter((d) => d > today).sort().at(-1) || expiryDate;

  // Licence or badge number: next to a label first, else the clearest number-like token.
  let licenceNumber = '';
  for (let i = 0; i < lines.length && !licenceNumber; i++) {
    if (!NUMBER_WORDS.test(lines[i]) || EXPIRY_WORDS.test(lines[i]) && !/badge|licen/i.test(lines[i])) continue;
    const after = lines[i].slice(lines[i].search(NUMBER_WORDS));
    licenceNumber = numberTokens(after)[0] || numberTokens(lines[i + 1])[0] || '';
  }
  if (!licenceNumber) {
    const counts = new Map();
    for (const t of numberTokens(all)) if (!findPostcode(t) && !/^\d{5,}$/.test(t) || /^[A-Z]{1,4}\d{3,6}$/.test(t)) counts.set(t, (counts.get(t) || 0) + (/^[A-Z]{1,4}\d/.test(t) ? 3 : 1));
    licenceNumber = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }
  const low = all.toLowerCase();
  const council = (COUNCILS.find(([k]) => low.includes(k)) || ['', ''])[1];
  return { licenceNumber: licenceNumber.replace(/^[\-\/]+/, ''), expiryDate, issueDate, council };
}

/** How many useful fields a parse found, to choose the best of several scans. */
export function scoreFields(reader, f) {
  if (!f) return 0;
  const keys = { uk_licence: ['surname', 'forenames', 'dateOfBirth', 'expiryDate', 'licenceNumber', 'address', 'postcode', 'issueDate'],
    phd: ['licenceNumber', 'expiryDate', 'council'], mrz: ['documentNumber', 'surname', 'dateOfBirth', 'expiryDate'],
    insurance: ['policyNumber', 'insurer', 'vehicleReg', 'startDate', 'expiryDate', 'policyHolder'],
    plate: ['plateNumber', 'vehicleReg', 'council', 'expiryDate'], mot: ['testNumber', 'vehicleReg', 'testDate', 'expiryDate'],
    v5c: ['vehicleReg', 'documentReference', 'make', 'model', 'colour', 'keeperName', 'vin', 'fuelType', 'engineSize', 'keeperPostcode', 'firstRegistered'],
    bank: ['accountName', 'bankName', 'sortCode', 'accountEnding', 'postcode', 'statementDate'], vat: ['vatNumber', 'businessName', 'effectiveDate', 'postcode'], ni: ['niNumber', 'name'],
    dvla_summary: ['name', 'licenceEnd', 'checkCode', 'validTo', 'drivingStatus', 'offences', 'points', 'generatedAt'] }[reader] || [];
  let s = keys.filter((k) => f[k]).length;
  if (reader === 'uk_licence' && f.licenceNumber) s += 2;
  if (reader === 'mrz' && f.checksValid) s += 3;
  return s;
}

/** Field by field, keeps the first good value from the best scan and fills gaps from the others. */
export function mergeFields(reader, parsed) {
  const ranked = parsed.filter(Boolean).sort((a, b) => scoreFields(reader, b) - scoreFields(reader, a));
  if (!ranked.length) return {};
  const out = { ...ranked[0] };
  for (const f of ranked.slice(1)) for (const [k, v] of Object.entries(f)) if ((out[k] == null || out[k] === '') && v) out[k] = v;
  return out;
}

// ---- Passport (TD3, 2 x 44) and ID card (TD1, 3 x 30) machine-readable zone ----
const AMBIG = { O: '0', '0': 'O', I: '1', '1': 'I', Z: '2', '2': 'Z', S: '5', '5': 'S', B: '8', '8': 'B', G: '6', '6': 'G' };
function mrzCandidates(text) {
  return text.split('\n').map((l) => l.replace(/[\s«»]/g, '').replace(/[^A-Z0-9<]/gi, '').toUpperCase()).filter((l) => l.length >= 28 && /<</.test(l + '<<'));
}
// Tries the lines as read, then fixes for common OCR slips until the check digits pass.
export function parseMrz(text) {
  const c = mrzCandidates(String(text || ''));
  const sets = [];
  for (let i = 0; i + 1 < c.length; i++) if (c[i].length >= 42 && c[i + 1].length >= 42) sets.push([c[i].slice(0, 44).padEnd(44, '<'), c[i + 1].slice(0, 44).padEnd(44, '<')]);
  for (let i = 0; i + 2 < c.length; i++) if ([0, 1, 2].every((k) => c[i + k].length >= 28 && c[i + k].length <= 32)) sets.push([0, 1, 2].map((k) => c[i + k].slice(0, 30).padEnd(30, '<')));
  for (const lines of sets) {
    const best = tryFix(lines);
    if (best) return best;
  }
  return null;
}
function coreValid(r) { return r.details.filter((d) => /check digit/i.test(d.label) && /document number|birth|expiration/i.test(d.label)).every((d) => d.valid); }
function attempt(lines) { try { return parseMrzLines(lines, { autocorrect: true }); } catch { return null; } }
function tryFix(lines) {
  let r = attempt(lines);
  if (r && coreValid(r)) return shape(r);
  const L = lines.length - (lines.length === 3 ? 3 : 1);
  for (let li = (lines.length === 3 ? 0 : 1); li <= L; li++) {
    for (let p = 0; p < lines[li].length; p++) {
      const alt = AMBIG[lines[li][p]]; if (!alt) continue;
      const t = [...lines]; t[li] = t[li].slice(0, p) + alt + t[li].slice(p + 1);
      r = attempt(t);
      if (r && coreValid(r)) return shape(r);
    }
  }
  r = attempt(lines);
  return r && r.fields.documentNumber ? { ...shape(r), checksValid: false } : null;
}
const ymd = (s) => (s && /^\d{6}$/.test(s) ? toIso(s.slice(4, 6), s.slice(2, 4), `20${s.slice(0, 2)}`) : null);
function shape(r) {
  const f = r.fields;
  let dob = ymd(f.birthDate);
  if (dob && new Date(dob) > new Date()) dob = `19${dob.slice(2)}`; // born last century
  const exp = ymd(f.expirationDate);
  return {
    documentType: r.format === 'TD3' ? 'passport' : 'identity_card',
    documentNumber: f.documentNumber || '', surname: f.lastName || '', givenNames: f.firstName || '',
    nationality: f.nationality || '', issuingState: f.issuingState || '', sex: f.sex || '',
    dateOfBirth: dob, expiryDate: exp, checksValid: coreValid(r),
  };
}

// ---- Vehicle documents (v2.25): insurance, council vehicle licence (plate), MOT, V5C ----
// Same method as the driver documents: find each value next to its printed label, fix common
// misreads, check dates make sense, and fall back to the clearest candidate on the page.

// UK number plate: current (AB12 CDE), prefix (A123 BCD), suffix (ABC 123D), with misreads fixed.
export function findReg(text) {
  const t = String(text || '').toUpperCase();
  const cur = /\b([A-Z]{2})\s?([0-9OIZSB]{2})\s?([A-Z]{3})\b/g;
  for (const m of t.matchAll(cur)) {
    const d = toDigits(m[2]);
    if (/^\d{2}$/.test(d) && !/^(GB|UK)$/.test(m[1]) && !/^(DVLA|VAT)/.test(m[0])) return `${m[1]}${d} ${m[3]}`;
  }
  const pre = /\b([A-HJ-NP-Y])\s?([0-9]{1,3})\s?([A-Z]{3})\b/g;
  for (const m of t.matchAll(pre)) if (!findPostcode(m[0])) return `${m[1]}${m[2]} ${m[3]}`;
  const suf = /\b([A-Z]{3})\s?([0-9]{1,3})([A-HJ-NP-Y])\b/g;
  for (const m of t.matchAll(suf)) if (!/^(THE|AND|FOR|NOT|ACT|SEC|REF)$/.test(m[1])) return `${m[1]} ${m[2]}${m[3]}`;
  return '';
}

// The value printed after a label on the same line, else on the next line.
function near(lines, labelRe, pick) {
  for (let i = 0; i < lines.length; i++) {
    const k = lines[i].search(labelRe);
    if (k < 0) continue;
    const v = pick(lines[i].slice(k).replace(labelRe, ' ')) || pick(lines[i + 1] || '');
    if (v) return v;
  }
  return '';
}
const firstDate = (now) => (s) => findDates(s, now)[0] || '';
const words = (s) => clean(String(s).replace(/^[\s:.\-#]+/, '')).replace(/[^A-Za-z0-9&'.,\- ]/g, '').trim();
const futureLatest = (all, now) => findDates(all, now).filter((d) => d > now.toISOString().slice(0, 10)).sort().at(-1) || null;

const INSURERS = ['Aviva', 'Admiral', 'AXA', 'Allianz', 'Zurich', 'RSA', 'Direct Line', 'Hastings', 'LV=', 'Churchill', 'Tradex', 'Coplus', 'Zego', 'Haven', 'Inshur', 'Marshmallow', 'Ageas', 'Covea', 'Esure', 'Markerstudy', 'Acorn', 'Sabre', 'Hiscox', 'QBE', 'Wakam', 'Accelerant', 'Collingwood', 'One Call', 'Insure 2 Drive', 'Kingfisher', 'ERS', 'Mulsanne', 'Watford Insurance', 'Calpe', 'Tradewise'];

/** Hire and reward insurance certificate (or schedule). */
export function parseInsurance(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const policyNumber = near(lines, /(policy|certificate|cover\s*note)\s*(no\.?|number|ref(?:erence)?)\b[:.]?/i, (s) => (s.toUpperCase().match(/\b([A-Z0-9][A-Z0-9\/\-]{4,24})\b/) || [])[1]?.replace(/^NO$/, '') || '')
    || (all.toUpperCase().match(/\b([A-Z]{1,5}[\/\-]?\d{5,12}[A-Z0-9\/\-]{0,6})\b/) || [''])[0];
  const startDate = near(lines, /(effective|start|commence\w*|period\s*of\s*insurance|from|date\s*of\s*issue|valid\s*from)/i, firstDate(now)) || null;
  let expiryDate = near(lines, /(expir\w*|end\s*date|until|to\s*(?=\d)|valid\s*(?:to|until)|renewal\s*date)/i, firstDate(now)) || null;
  if (!expiryDate || (startDate && expiryDate <= startDate)) expiryDate = futureLatest(all, now) || expiryDate;
  const insurer = INSURERS.find((n) => all.toLowerCase().includes(n.toLowerCase()))
    || near(lines, /(insurer|underwritten\s*by|insured\s*by)\b[:.]?/i, (s) => words(s).slice(0, 60));
  const policyHolder = near(lines, /(policy\s*holder|policyholder|name\s*of\s*(?:the\s*)?insured|insured\s*name)\b[:.]?/i, (s) => words(s).replace(/\d.*$/, '').trim().slice(0, 60));
  const vehicleReg = near(lines, /(registration|reg\.?\s*(?:no|mark)|vehicle\s*reg)/i, findReg) || findReg(all);
  const hireReward = /hire\s*(?:and|&)\s*reward|private\s*hire|public\s*hire/i.test(all) ? 'Yes' : '';
  return { policyNumber, insurer, policyHolder, vehicleReg, startDate, expiryDate, hireReward };
}

/** Council private hire vehicle licence (plate). */
export function parsePlateLicence(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const phd = parsePhdLicence(text, now); // same council layout: licence number, expiry, council
  const plateNumber = near(lines, /(plate|vehicle\s*licen[cs]e|licen[cs]e)\s*(no\.?|number)?\b[:.]?/i, (s) => numberTokens(s)[0] || '') || phd.licenceNumber;
  const vehicleReg = near(lines, /(registration|reg\.?\s*(?:no|mark)|vrm|index\s*mark)/i, findReg) || findReg(all);
  const make = near(lines, /\bmake\b[:.]?/i, (s) => words(s).split(' ')[0] || '');
  const model = near(lines, /\bmodel\b[:.]?/i, (s) => words(s).split(' ').slice(0, 3).join(' '));
  return { plateNumber, vehicleReg, make, model, council: phd.council, expiryDate: phd.expiryDate };
}

/** MOT test certificate (VT20) or council compliance test. */
export function parseMot(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const testNumber = (all.match(/\b(\d{4}\s?\d{4}\s?\d{4})\b/) || [''])[0].replace(/\s/g, '');
  const vehicleReg = near(lines, /(registration|reg\.?\s*(?:no|mark)|vrm)/i, findReg) || findReg(all);
  const testDate = near(lines, /(date\s*of\s*(?:the\s*)?test|test\s*date|issued?\s*(?:on|date)?)/i, firstDate(now)) || null;
  let expiryDate = near(lines, /(expir\w*|valid\s*(?:to|until)|next\s*test\s*due)/i, firstDate(now)) || null;
  if (!expiryDate || (testDate && expiryDate <= testDate)) expiryDate = futureLatest(all, now) || expiryDate;
  const make = near(lines, /\bmake\b[:.]?/i, (s) => words(s).split(' ')[0] || '');
  const mileage = near(lines, /(odometer|mileage)/i, (s) => (s.replace(/[,.]/g, '').match(/\b(\d{3,7})\b/) || [])[1] || '');
  return { testNumber, vehicleReg, make, testDate, expiryDate, mileage };
}

/** V5C log book (or its new keeper slip V5C/2). */
export function parseV5c(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const documentReference = (all.replace(/(\d)\s(?=\d)/g, '$1').match(/\b(\d{11})\b/) || [''])[0];
  const vehicleReg = near(lines, /(registration\s*number|reg\.?\s*(?:no|mark)|^A\b\s)/i, findReg) || findReg(all);
  // Value after a V5C field code and its printed label, e.g. "D.1 Make TOYOTA" -> "TOYOTA".
  const LBL = /^(make|type|model|commercial\s*description|body\s*type|vin\s*\/?\s*chassis\s*\/?\s*frame\s*no\.?|engine\s*number|colour)\s*[:.]?\s*/i;
  const label = (re, n = 1) => near(lines, re, (x) => words(words(x).replace(LBL, '')).split(' ').slice(0, n).join(' '));
  const make = label(/\b(D\.?\s?1\b|make)\b[:.]?/i);
  const model = label(/\b(D\.?\s?3\b|model|commercial\s*description)\b[:.]?/i, 5);
  const bodyType = label(/\b(D\.?\s?5\b|body\s*type)\b[:.]?/i, 3);
  const colour = near(lines, /(\bR\b\.?\s|colour)[:.]?/i, (x) => (words(x).match(/\b(BLACK|WHITE|SILVER|GREY|GRAY|BLUE|RED|GREEN|YELLOW|ORANGE|BROWN|BEIGE|GOLD|PURPLE|BRONZE|MAROON|PINK|TURQUOISE|CREAM|MULTI)\b/i) || [])[1]?.toUpperCase() || '');
  // VIN: 17 characters, never I, O or Q.
  const vin = (all.toUpperCase().replace(/[^A-Z0-9\n ]/g, ' ').match(/\b([A-HJ-NPR-Z0-9]{17})\b/) || [])[1] || '';
  const engineSize = near(lines, /(\bP\.?\s?1\b|cylinder\s*capacity|engine\s*size)/i, (x) => (x.match(/\b(\d{3,4})\s*(?:cc|cm3)?\b/i) || [])[1] || '');
  const fuelType = near(lines, /(\bP\.?\s?3\b|type\s*of\s*fuel|fuel\s*type|propulsion)/i, (x) => (x.match(/\b(PETROL|DIESEL|HEAVY\s*OIL|ELECTRIC(?:ITY)?|HYBRID\s*ELECTRIC|PETROL\s*\/\s*ELECTRIC|GAS\s*BI-?FUEL|LPG)\b/i) || [])[1]?.toUpperCase().replace(/\s+/g, ' ') || '');
  const engineNumber = near(lines, /(\bP\.?\s?5\b|engine\s*number)/i, (x) => (x.toUpperCase().replace(/ENGINE\s*NUMBER/, '').match(/\b(?=[A-Z0-9]*\d)([A-Z0-9]{5,16})\b/) || [])[1] || '');
  const seats = near(lines, /(\bS\.?\s?1\b|number\s*of\s*seats|seating\s*capacity)/i, (x) => (x.match(/\b(\d{1,2})\b/) || [])[1] || '');
  const co2 = near(lines, /(\bV\.?\s?7\b|co2)/i, (x) => (x.match(/\b(\d{1,3})\s*(?:g\/?km)?\b/i) || [])[1] || '');
  const taxClass = near(lines, /taxation\s*class/i, (x) => words(x).split(' ').slice(0, 3).join(' '));
  const previousKeepers = near(lines, /(previous\s*(?:registered\s*)?keepers)/i, (x) => (x.match(/\b(\d{1,2})\b/) || [])[1] || '');
  const firstRegistered = near(lines, /(first\s*registration|date\s*of\s*first|^B\b\s)/i, firstDate(now)) || null;
  // Keeper: name on the line after the label, then address lines up to the postcode.
  let keeperName = '', keeperAddress = '', keeperPostcode = '';
  const ki = lines.findIndex((l) => /(registered\s*keeper|\bC\.?\s?1\b|name\s*and\s*address)/i.test(l));
  if (ki >= 0) {
    const first = words(lines[ki].replace(/^.*?(registered\s*keeper|C\.?\s?1|name\s*and\s*address)\s*:?\s*/i, ''));
    const block = [first, ...lines.slice(ki + 1, ki + 7).map(words)].filter((x) => x && !/^(the\s+registered|you\s+must|this\s+is\s+not|document|registration|date|vehicle)/i.test(x));
    keeperName = (block[0] || '').replace(/\d.*$/, '').trim().slice(0, 60);
    const addr = [];
    for (const l of block.slice(1)) { const pc = findPostcode(l); if (pc) { keeperPostcode = pc; const rest = l.toUpperCase().replace(/\s+/g, ' ').replace(pc, '').trim(); if (rest) addr.push(rest); break; } addr.push(l); }
    if (keeperPostcode) keeperAddress = addr.join(', ').slice(0, 120);
  }
  if (!keeperPostcode) keeperPostcode = findPostcode(all) || '';
  return { vehicleReg, documentReference, make, model, bodyType, colour, vin, engineSize, fuelType, engineNumber, seats, co2, taxClass, previousKeepers, firstRegistered, keeperName, keeperAddress, keeperPostcode };
}

// ---- Bank statement (for payouts: name on the account must match the Licence-Holder) ----
const BANKS = ['Barclays', 'HSBC', 'Lloyds', 'NatWest', 'Santander', 'Halifax', 'Nationwide', 'TSB', 'Monzo', 'Starling', 'Revolut', 'Metro Bank', 'Co-operative Bank', 'First Direct', 'Royal Bank of Scotland', 'Bank of Scotland', 'Virgin Money', 'Chase', 'Tide', 'Clydesdale', 'Yorkshire Bank', 'Danske', 'Ulster Bank', 'Coventry Building Society', 'Skipton'];
export function parseBankStatement(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const bankName = BANKS.find((b) => new RegExp(`\\b${b.replace(/[-.]/g, '.?')}\\b`, 'i').test(all)) || '';
  const sortCode = (all.match(/\b(\d{2})\s?[-–. ]\s?(\d{2})\s?[-–. ]\s?(\d{2})\b/) || []).slice(1, 4).join('-');
  // Only the last 4 digits of the account number are kept.
  const acc = near(lines, /account\s*(?:number|no\.?)/i, (x) => (x.replace(/\s/g, '').match(/(\d{8})/) || [])[1] || '') || (all.replace(/(\d)\s(?=\d)/g, '$1').match(/\b(\d{8})\b/) || [])[1] || '';
  const accountEnding = acc ? acc.slice(-4) : '';
  const nameLine = near(lines, /(account\s*(?:name|holder)|^name\b)/i, (x) => words(x).replace(/\d.*$/, '').trim()) ||
    (lines.find((l) => /^(MR|MRS|MS|MISS|DR|MX)\.?\s+[A-Z]/i.test(l)) || '');
  const accountName = words(nameLine).replace(/\d.*$/, '').trim().slice(0, 60);
  let address = '', postcode = '';
  const ni = lines.findIndex((l) => accountName && l.includes(accountName.split(' ').at(-1)));
  for (let k = Math.max(0, ni + 1); k < Math.min(lines.length, ni + 7); k++) { const pc = findPostcode(lines[k]); if (pc) { postcode = pc; address = lines.slice(ni + 1, k + 1).map(words).join(', ').replace(pc, '').replace(/[, ]+$/, '').slice(0, 120); break; } }
  if (!postcode) postcode = findPostcode(all) || '';
  const dates = findDates(all, now).filter((d) => d <= now.toISOString().slice(0, 10)).sort();
  const statementDate = near(lines, /(statement\s*date|date\s*of\s*statement|period\s*ending|to\b)/i, firstDate(now)) || dates.at(-1) || null;
  return { accountName, bankName, sortCode, accountEnding, address, postcode, statementDate };
}

// ---- VAT registration certificate (HMRC) ----
export function parseVat(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  const vatNumber = (all.replace(/(\d)\s(?=\d)/g, '$1').match(/\b(?:GB)?(\d{9})(?:\d{3})?\b/i) || [])[1] || '';
  const businessName = near(lines, /(business\s*name|trading\s*name|^name\b|registered\s*person)/i, (x) => words(x).slice(0, 80));
  const effectiveDate = near(lines, /(effective\s*date|date\s*of\s*registration|registered\s*from)/i, firstDate(now)) || null;
  const postcode = findPostcode(all) || '';
  const address = near(lines, /(principal\s*place(?:\s*of\s*business)?|business\s*address|^address\b)/i, (x) => words(x).replace(/^of\s+business\s*/i, '').toUpperCase().replace(postcode, '').trim().replace(/,$/, '').slice(0, 120));
  return { vatNumber, businessName, address, postcode, effectiveDate };
}

// ---- National Insurance number (letter, card or payslip) ----
export function parseNi(text) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n').toUpperCase();
  const m = all.split('\n').map((l) => l.replace(/[\s-]/g, '')).join('\n').match(/(?<![A-Z0-9])([A-Z]{2})(\d{2})(\d{2})(\d{2})([A-D])(?![A-Z0-9])/);
  const niNumber = m ? `${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]}` : '';
  const name = near(lines, /(^name\b|full\s*name|employee)/i, (x) => words(x).replace(/\d.*$/, '').trim().slice(0, 60)) ||
    (lines.find((l) => /^(MR|MRS|MS|MISS|DR|MX)\.?\s+[A-Z]/i.test(l)) || '').slice(0, 60);
  return { niNumber, name };
}

// ---- DVLA "Licence summary" (the page with the check code, from gov.uk/view-driving-licence) ----
const STATUSES = ['Current full licence', 'Current provisional licence', 'Full licence', 'Provisional licence', 'Disqualified', 'Revoked', 'Surrendered', 'Expired', 'Refused'];
const LABELS = /(licen[cs]e|summary|number|check|code|driving|status|endorse|valid|issue|generated|share|employer|agency|vehicle|offences|points|date)/i;
export function parseDvlaSummary(text, now = new Date()) {
  const lines = String(text || '').split('\n').map(clean).filter(Boolean);
  const all = lines.join('\n');
  // Name: the big lines under "Licence summary", before "Driving licence number".
  const start = Math.max(0, lines.findIndex((l) => /licen[cs]e\s+summary/i.test(l)) + 1);
  let end = lines.findIndex((l, i) => i >= start && /driving\s+licen[cs]e\s+number/i.test(l)); if (end < 0) end = Math.min(lines.length, start + 5);
  const nameParts = [];
  for (const l of lines.slice(start, end)) {
    const left = l.split(/\s{2,}|Date\s+summary|You\s+can/i)[0].trim();
    if (/^(MR|MRS|MS|MISS|DR|MX)?\.?\s*[A-Z][A-Za-z'\-]+(\s+[A-Z][A-Za-z'\-]+)*$/.test(left) && !LABELS.test(left) && /[A-Z]{2,}/.test(left)) nameParts.push(left);
  }
  const name = nameParts.join(' ').replace(/\s+/g, ' ').trim();
  // Licence number is shown masked (XXXXXXXX231JP9AB): staff need the last 8 characters.
  const masked = (all.toUpperCase().replace(/[^A-Z0-9*X\n ]/g, '').match(/[X*]{4,10}\s?([A-Z0-9]{8})\b/) || [])[1]
    || (findLicenceNumber(all, all) || '').slice(-8);
  // Check code: 4 pairs, case sensitive, e.g. "a3 Kd xw R7".
  const pairs = /(?<![A-Za-z0-9])([A-Za-z0-9]{2}) ([A-Za-z0-9]{2}) ([A-Za-z0-9]{2}) ([A-Za-z0-9]{2})(?![A-Za-z0-9])/;
  let checkCode = '';
  const ci = lines.findIndex((l) => /check\s*code/i.test(l));
  if (ci >= 0) for (const l of [lines[ci].replace(/^.*check\s*code[:\s]*/i, ''), lines[ci + 1] || '', lines[ci + 2] || '', lines[ci + 3] || '']) { const m = l.match(pairs); if (m) { checkCode = m.slice(1, 5).join(' '); break; } }
  if (!checkCode) { const m = all.match(pairs); if (m && !/^\d+ \d+ \d+ \d+$/.test(m[0])) checkCode = m.slice(1, 5).join(' '); }
  const issueNumber = near(lines, /issue\s*number/i, (s) => (s.match(/\b(\d{1,3})\b/) || [])[1] || '');
  const validFrom = near(lines, /valid\s*from/i, firstDate(now)) || null;
  const validTo = near(lines, /valid\s*(?:to|until)/i, firstDate(now)) || null;
  const generatedAt = near(lines, /summary\s*generated|generated/i, firstDate(now)) || null;
  const drivingStatus = STATUSES.find((s) => all.toLowerCase().includes(s.toLowerCase())) || '';
  // Offences and points: printed as two big numbers above (or beside) the words.
  let offences = '', points = '';
  const oi = lines.findIndex((l) => /offences/i.test(l));
  if (oi >= 0) {
    const same = lines[oi].match(/(\d+)\s*offences/i), samePts = lines[oi].match(/(\d+)\s*points/i);
    if (same) offences = same[1]; if (samePts) points = samePts[1];
    const after = lines[oi].match(/offences\D{0,12}(\d+)/i); if (!offences && after) offences = after[1];
    // Only on the same line: the next line is often a date ("6 May 2021"), and its day is not a number of points.
    const ptsAfter = lines[oi].match(/points\D{0,12}(\d+)/i); if (!points && ptsAfter) points = ptsAfter[1];
    const pair = (l) => (/^[\d\s]+$/.test(l || '') ? l : '').match(/\b\d{1,2}\b/g) || [];
    for (const nums of [oi > 0 ? lines[oi - 1].match(/\b\d{1,2}\b/g) || [] : [], pair(lines[oi + 1])]) {
      if (offences && points) break;
      if (nums.length >= 2) { offences ||= nums.at(-2); points ||= nums.at(-1); } else if (nums.length === 1 && !offences) offences = nums[0];
    }
  }
  return { name, licenceEnd: masked || '', checkCode, issueNumber, validFrom, validTo, generatedAt, drivingStatus, offences, points };
}
