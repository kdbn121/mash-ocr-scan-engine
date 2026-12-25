// Automatic cross-checks on scanned (or driver-confirmed) details. Each problem becomes a flag
// that staff see before approving. Flags never block on their own: a person decides.
// Prepared by MASH.

export const FLAG_TEXT = {
  low_confidence: 'The photo was hard to read. Check every field against the document.',
  not_read: 'Nothing could be read from this photo. Ask for a clearer photo.',
  licence_number_format: 'Licence number is not in the 16-character DVLA format.',
  licence_number_surname: 'Licence number does not match the surname.',
  licence_number_dob: 'Licence number does not match the date of birth.',
  licence_number_initials: 'Licence number does not match the initials.',
  expired: 'The document has expired.',
  expiry_differs: 'The expiry date typed by the Licence-Holder differs from the one read from the document.',
  name_mismatch: 'The name differs from the name on another document or on the account.',
  dob_mismatch: 'The date of birth differs between documents.',
  under_21: 'The Licence-Holder is under 21.',
  edited_by_driver: 'The Licence-Holder changed some details that were read from the document (highlighted).',
  mrz_check_failed: 'The passport or ID code lines failed their check digits (possible misread or altered document).',
  reg_mismatch: 'The vehicle registration differs from the Licence-Holder\'s vehicle or from another vehicle document.',
  check_code_old: 'This licence summary is older than 21 days, so its check code no longer works. Ask for a new one.',
  endorsements: 'The licence summary shows offences or penalty points.',
  check_code_differs: 'The check code typed by the Licence-Holder differs from the one on the summary.',
  licence_end_differs: 'The licence number on the summary does not match the photocard licence.',
  not_hire_reward: 'The words "hire and reward" (or private hire) were not found on this insurance. Check it covers private hire.',
};

const letters = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
const ageOn = (dob, now) => { const d = new Date(dob); let a = now.getUTCFullYear() - d.getUTCFullYear(); const m = now.getUTCMonth() - d.getUTCMonth(); if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) a--; return a; };

// DVLA licence number: SURNM(5) + decade + month(+50 female) + day + year digit + initials(2) + digit + 2 check chars.
export function checkLicenceNumber(num, { surname, forenames, dateOfBirth }) {
  const out = [];
  const n = String(num || '').toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z9]{5}\d{6}[A-Z9]{2}\d[A-Z]{2}$/.test(n)) return ['licence_number_format'];
  const sn = letters(surname).replace(/^MAC/, 'MC');
  if (sn && n.slice(0, 5) !== (sn.slice(0, 5) + '99999').slice(0, 5)) out.push('licence_number_surname');
  if (dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
    const [y, m, d] = dateOfBirth.split('-');
    const mm = Number(n.slice(6, 8));
    const ok = n[5] === y[2] && n[10] === y[3] && n.slice(8, 10) === d && (mm === Number(m) || mm === Number(m) + 50);
    if (!ok) out.push('licence_number_dob');
  }
  const names = String(forenames || '').toUpperCase().split(/\s+/).map(letters).filter(Boolean);
  if (names.length && n.slice(11, 13) !== ((names[0]?.[0] || '9') + (names[1]?.[0] || '9'))) out.push('licence_number_initials');
  return out;
}

const sameName = (a, b) => { const x = letters(a), y = letters(b); return !x || !y || x === y || x.includes(y) || y.includes(x); };

// reader: uk_licence | phd | mrz. ctx: { accountName, driverExpiry, others: [{reader, fields}], confidence, now }
export function crossCheck(reader, f, ctx = {}) {
  const now = ctx.now || new Date();
  const flags = new Set();
  if (!f || !Object.values(f).some((v) => v && String(v).trim())) return ['not_read'];
  if (ctx.confidence != null && ctx.confidence < 60) flags.add('low_confidence');
  if (f.expiryDate && new Date(f.expiryDate) <= now) flags.add('expired');
  if (f.expiryDate && ctx.driverExpiry && new Date(ctx.driverExpiry).toISOString().slice(0, 10) !== f.expiryDate) flags.add('expiry_differs');
  if (reader === 'uk_licence') checkLicenceNumber(f.licenceNumber, f).forEach((x) => flags.add(x));
  if (reader === 'mrz' && f.checksValid === false) flags.add('mrz_check_failed');
  if (f.dateOfBirth && ageOn(f.dateOfBirth, now) < 21) flags.add('under_21');
  const surname = f.surname;
  for (const o of ctx.others || []) {
    if (surname && o.fields?.surname && !sameName(surname, o.fields.surname)) flags.add('name_mismatch');
    if (f.dateOfBirth && o.fields?.dateOfBirth && f.dateOfBirth !== o.fields.dateOfBirth) flags.add('dob_mismatch');
  }
  // Bank statement, National Insurance: the name must contain the surname on the licence.
  const holder = reader === 'bank' ? f.accountName : reader === 'ni' ? f.name : '';
  if (holder) { const sn = (ctx.others || []).map((o) => o.fields?.surname).find(Boolean); if (sn && !letters(holder).includes(letters(sn))) flags.add('name_mismatch'); }
  if (surname && ctx.accountName && !letters(ctx.accountName).includes(letters(surname))) flags.add('name_mismatch');
  // Vehicle documents must all be for the same car.
  const reg = (v) => String(v || '').toUpperCase().replace(/\s/g, '');
  if (f.vehicleReg) {
    if (ctx.vehicleReg && reg(ctx.vehicleReg) !== reg(f.vehicleReg)) flags.add('reg_mismatch');
    for (const o of ctx.others || []) if (o.fields?.vehicleReg && reg(o.fields.vehicleReg) !== reg(f.vehicleReg)) flags.add('reg_mismatch');
  }
  if (reader === 'insurance' && !f.hireReward) flags.add('not_hire_reward');
  if (reader === 'dvla_summary') {
    if (f.generatedAt && now - new Date(f.generatedAt) > 21 * 864e5) flags.add('check_code_old');
    if (Number(f.offences) > 0 || Number(f.points) > 0) flags.add('endorsements');
    const code = (v) => String(v || '').replace(/\s/g, '');
    if (ctx.typedCheckCode && f.checkCode && code(ctx.typedCheckCode) !== code(f.checkCode)) flags.add('check_code_differs');
    const front = (ctx.others || []).find((o) => o.reader === 'uk_licence')?.fields?.licenceNumber;
    if (front && f.licenceEnd && String(front).toUpperCase().slice(-8) !== String(f.licenceEnd).toUpperCase()) flags.add('licence_end_differs');
  }
  return [...flags];
}
