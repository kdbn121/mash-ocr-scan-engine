// The document readers and cross-checks (from the previous MASH scanner version). No models needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUkLicenceFront, parsePhdLicence, parseMrz, findDates, findPostcode, findLicenceNumber, decodeLicenceNumber, mergeFields } from '../src/fields/parsers.js';
import { checkLicenceNumber, crossCheck } from '../src/fields/crosscheck.js';

const now = new Date('2026-12-09T12:00:00Z');


test('UK licence front: numbered fields become details', () => {
  const f = parseUkLicenceFront('DRIVING LICENCE UK\n1. SMITH\n2. JOHN DAVID\n3.25.10.1980 UNITED KINGDOM\n4a. 01.03.2019 4c. DVLA\n4b. 28.02.2029\n5. SMITH810250JD9AB 12\n8. 1 HIGH STREET, STOCKPORT, SK1 1AA\n9. AM/A/B1/B');
  assert.equal(f.surname, 'SMITH'); assert.equal(f.forenames, 'JOHN DAVID');
  assert.equal(f.dateOfBirth, '1980-10-25'); assert.equal(f.expiryDate, '2029-02-28');
  assert.equal(f.licenceNumber, 'SMITH810250JD9AB'); assert.equal(f.issuer, 'DVLA');
  assert.match(f.address, /STOCKPORT/);
});

test('DVLA licence number is cross-checked against surname, birth date (incl. female +50) and initials', () => {
  assert.deepEqual(checkLicenceNumber('SMITH810250JD9AB', { surname: 'Smith', forenames: 'John David', dateOfBirth: '1980-10-25' }), []);
  assert.deepEqual(checkLicenceNumber('SMITH860250JD9AB', { surname: 'Smith', forenames: 'Jane Diana', dateOfBirth: '1980-10-25' }), []);
  assert.deepEqual(checkLicenceNumber('LEE99810250JD9AB', { surname: 'Lee', forenames: 'John David', dateOfBirth: '1980-10-25' }), []);
  assert.deepEqual(checkLicenceNumber('JONES810250JD9AB', { surname: 'Smith', forenames: 'John David', dateOfBirth: '1981-10-25' }), ['licence_number_surname', 'licence_number_dob']);
  assert.deepEqual(checkLicenceNumber('SMITH81', {}), ['licence_number_format']);
});

test('passport code lines: check digits validate, one OCR slip is repaired', () => {
  const good = parseMrz('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10');
  assert.equal(good.documentNumber, 'L898902C3'); assert.equal(good.dateOfBirth, '1974-08-12'); assert.equal(good.checksValid, true);
  const slip = parseMrz('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO74O8122F1204159ZE184226B<<<<<10'); // O instead of 0 in birth date
  assert.equal(slip.dateOfBirth, '1974-08-12'); assert.equal(slip.checksValid, true);
  assert.equal(parseMrz('nothing useful here'), null);
});

test('PHD licence: number and latest future date are proposed', () => {
  const f = parsePhdLicence('Stockport Council\nPrivate Hire Driver Licence No: PH12345\nIssued 01/01/2026 Expires 31/12/2028', now);
  assert.deepEqual(f, { licenceNumber: 'PH12345', expiryDate: '2028-12-31', issueDate: '2026-01-01', council: 'Stockport Council' });
});

test('cross-checks flag expiry, name and date-of-birth differences, under 21, failed check digits', () => {
  const lic = { surname: 'SMITH', forenames: 'JOHN DAVID', dateOfBirth: '1980-10-25', licenceNumber: 'SMITH810250JD9AB', expiryDate: '2026-01-01' };
  const flags = crossCheck('uk_licence', lic, { now, accountName: 'Ali Khan', others: [{ reader: 'mrz', fields: { surname: 'KHAN', dateOfBirth: '1981-01-01' } }], confidence: 40 });
  for (const f of ['expired', 'name_mismatch', 'dob_mismatch', 'low_confidence']) assert.ok(flags.includes(f), f);
  assert.ok(crossCheck('mrz', { surname: 'X', dateOfBirth: '2010-01-01', checksValid: false }, { now }).includes('under_21'));
  assert.ok(crossCheck('mrz', { surname: 'X', checksValid: false }, { now }).includes('mrz_check_failed'));
  assert.deepEqual(crossCheck('phd', {}, { now }), ['not_read']);
});


const NOW = new Date('2026-12-13T12:00:00Z');

test('licence front: surname from field 1 even when "1." reads as "l."; title removed; postcode kept from the next line', () => {
  const t = `DRIVING LICENCE UK\nl. SMITHSON\n2. MR JOHN PAUL\n3. 23.09.1971 UNITED KINGDOM\n4a. 05.04.2025 4c. DVLA\n4b. 04.04.2035\n5. SMITH709231JP9AB 16\n8. FLAT 2, SAMPLE HOUSE, ELM ROAD,\nMANCHESTER, M60 1AB\n9. AM/B/f/k`;
  const f = parseUkLicenceFront(t, NOW);
  assert.equal(f.surname, 'SMITHSON');
  assert.equal(f.forenames, 'JOHN PAUL');
  assert.equal(f.title, 'MR');
  assert.equal(f.dateOfBirth, '1971-09-23');
  assert.equal(f.expiryDate, '2035-04-04');
  assert.equal(f.issueDate, '2025-04-05');
  assert.equal(f.address, 'FLAT 2, SAMPLE HOUSE, ELM ROAD, MANCHESTER, M60 1AB');
  assert.equal(f.postcode, 'M60 1AB');
  assert.equal('categories' in f, false, 'field 9 is not read any more');
});

test('licence front: missing surname line and date of birth are recovered from the licence number', () => {
  const t = `DRIVING LICENCE\nSMITHSON\n2. MR JOHN PAUL\n3 UNITED KINGDOM\n4b. 04.04.2035\n5. SMITH7O9231)P9AB\n8. FLAT 2, SAMPLE HOUSE\nMANCHESTER M6O 1AB`;
  const f = parseUkLicenceFront(t, NOW);
  assert.equal(f.licenceNumber, 'SMITH709231JP9AB');
  assert.equal(f.surname, 'SMITHSON');
  assert.equal(f.dateOfBirth, '1971-09-23');
  assert.equal(f.postcode, 'M60 1AB');
  assert.match(f.address, /M60 1AB$/);
});

test('licence number decoding: female month +50, short surname filler 9', () => {
  assert.deepEqual(decodeLicenceNumber('LI999862020AB9CD', NOW), { dateOfBirth: '1980-12-02', sex: 'F', surnameStart: 'LI', initials: 'AB' });
  assert.equal(findLicenceNumber('noise LAABI808203 then 5. SMITH709231JP9AB 16', 'SMITHSON 23.09.1971'), 'SMITH709231JP9AB');
});

test('dates in every common layout', () => {
  assert.deepEqual(findDates('03.03.2029 03/03/29 03-03-2029 3 Mar 2029 3rd March 2029 2029-03-03', NOW), Array(6).fill('2029-03-03'));
  assert.deepEqual(findDates('Expiry O3.O3.2O29', NOW), ['2029-03-03']);
  assert.equal(findPostcode('MANCHESTER M6O 1AB'), 'M60 1AB');
  assert.equal(findPostcode('Stockport SK4 1RR'), 'SK4 1RR');
});

test('private hire paper: expiry in words next to its label, licence number next to its label', () => {
  const t = `STOCKPORT COUNCIL\nPRIVATE HIRE DRIVER'S LICENCE\nLicence No: PD5017\nDate of Issue: 04 March 2026\nExpiry Date: 03 March 2029\nProvisions) Act 1976`;
  assert.deepEqual(parsePhdLicence(t, NOW), { licenceNumber: 'PD5017', expiryDate: '2029-03-03', issueDate: '2026-03-04', council: 'Stockport Council' });
});

test('private hire badge: number with no label, expiry on its own line', () => {
  const f = parsePhdLicence(`Stockport\nCouncil\nPRIVATE HIRE DRIVER\nPD5017\nExpires\n03/03/2029`, NOW);
  assert.equal(f.licenceNumber, 'PD5017');
  assert.equal(f.expiryDate, '2029-03-03');
  assert.equal(f.council, 'Stockport Council');
});

test('merge keeps the best reading and fills its gaps from the others', () => {
  const m = mergeFields('phd', [{ licenceNumber: '', expiryDate: '2029-03-03', council: '' }, { licenceNumber: 'PD5017', expiryDate: null, council: 'Stockport Council' }]);
  assert.deepEqual(m, { licenceNumber: 'PD5017', expiryDate: '2029-03-03', council: 'Stockport Council' });
});


test('vehicle documents: insurance, council plate, MOT and V5C read their values next to the labels', async () => {
  const { parseInsurance, parsePlateLicence, parseMot, parseV5c, findReg } = await import('../src/fields/parsers.js');
  assert.equal(findReg('Vehicle Registration: AB12 CDE'), 'AB12 CDE');
  assert.equal(findReg('reg BD5I XYZ'), 'BD51 XYZ');
  const ins = parseInsurance(`CERTIFICATE OF MOTOR INSURANCE\nCertificate Number: ZEGO-1234567\nRegistration mark of vehicle: AB12 CDE\nName of policyholder: JOHN SMITHSON\nEffective date of commencement: 01/09/2026\nDate of expiry of insurance: 31/08/2027\nUse for hire and reward (private hire)\nZego Insurance`, NOW);
  assert.deepEqual(ins, { policyNumber: 'ZEGO-1234567', insurer: 'Zego', policyHolder: 'JOHN SMITHSON', vehicleReg: 'AB12 CDE', startDate: '2026-09-01', expiryDate: '2027-08-31', hireReward: 'Yes' });
  const plate = parsePlateLicence(`STOCKPORT COUNCIL\nPRIVATE HIRE VEHICLE LICENCE\nPlate No: 1234\nRegistration: AB12 CDE\nMake: TOYOTA Model: PRIUS\nExpiry Date: 30 June 2027`, NOW);
  assert.equal(plate.plateNumber, '1234'); assert.equal(plate.vehicleReg, 'AB12 CDE'); assert.equal(plate.council, 'Stockport Council'); assert.equal(plate.expiryDate, '2027-06-30');
  const mot = parseMot(`MOT test certificate\nVehicle registration AB12 CDE\nMOT test number 1234 5678 9012\nDate of the test 02/10/2026\nExpiry date 01/10/2027\nOdometer reading 45,210 miles`, NOW);
  assert.deepEqual(mot, { testNumber: '123456789012', vehicleReg: 'AB12 CDE', make: '', testDate: '2026-10-02', expiryDate: '2027-10-01', mileage: '45210' });
  const v5 = parseV5c(`Vehicle registration certificate V5C\nDocument reference number 1234 5678 901\nRegistration number AB12 CDE\nMake TOYOTA\nModel PRIUS ACTIVE\nColour SILVER\nRegistered keeper JOHN SMITHSON`, NOW);
  assert.equal(v5.documentReference, '12345678901'); assert.equal(v5.vehicleReg, 'AB12 CDE'); assert.equal(v5.make, 'TOYOTA'); assert.equal(v5.colour, 'SILVER'); assert.equal(v5.keeperName, 'JOHN SMITHSON');
});

test('DVLA licence summary: name, last 8 of licence number, check code, status, offences and points', async () => {
  const { parseDvlaSummary } = await import('../src/fields/parsers.js');
  const { crossCheck } = await import('../src/fields/crosscheck.js');
  const t = `Driver & Vehicle Licensing Agency\nLicence summary   You can share this licence information summary\nMr JOHN PAUL   Date summary generated: 30 November 2026 10:20\nSMITHSON\nDriving licence number:   Check code:   Driving Status   Endorsements\nXXXXXXXX231JP9AB   a3 Kd xw R7\nLicence issue number:\n16   Current full licence   0 3\nLicence valid from:   Offences Points\n6 May 2021\nLicence valid to:\n9 June 2031`;
  const f = parseDvlaSummary(t, NOW);
  assert.equal(f.name, 'Mr JOHN PAUL SMITHSON');
  assert.equal(f.licenceEnd, '231JP9AB');
  assert.equal(f.checkCode, 'a3 Kd xw R7');
  assert.equal(f.issueNumber, '16');
  assert.equal(f.drivingStatus, 'Current full licence');
  assert.equal(f.offences, '0'); assert.equal(f.points, '3');
  assert.equal(f.validFrom, '2021-05-06'); assert.equal(f.validTo, '2031-06-09'); assert.equal(f.generatedAt, '2026-11-30');
  const flags = crossCheck('dvla_summary', f, { now: NOW, typedCheckCode: 'a3Kdxw R6', others: [{ reader: 'uk_licence', fields: { licenceNumber: 'SMITH709231JP9AB' } }] });
  assert.ok(flags.includes('endorsements') && flags.includes('check_code_differs') && !flags.includes('licence_end_differs') && !flags.includes('check_code_old'));
});

test('DVLA summary: a clean licence is never given points from the date on the next line', async () => {
  const { parseDvlaSummary } = await import('../src/fields/parsers.js');
  const f = parseDvlaSummary('Licence summary\nMr JOHN PAUL SMITHSON\nDriving licence number:\n16   Current full licence   0 0\nLicence valid from:   Offences Points\n6 May 2021', NOW);
  assert.equal(f.offences, '0'); assert.equal(f.points, '0');
});
