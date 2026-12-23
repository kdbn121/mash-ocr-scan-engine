// Works out what kind of document a text came from, then reads its fields.
import * as P from './parsers.js';
import { crossCheck, FLAG_TEXT } from './crosscheck.js';
import { findEntities, parseInvoice } from './entities.js';
import { READER_NAMES } from './names.js';

export const READERS = {
  uk_licence: P.parseUkLicenceFront, phd: P.parsePhdLicence, mrz: P.parseMrz, insurance: P.parseInsurance, plate: P.parsePlateLicence,
  mot: P.parseMot, v5c: P.parseV5c, dvla_summary: P.parseDvlaSummary, bank: P.parseBankStatement, vat: P.parseVat, ni: P.parseNi, invoice: parseInvoice,
};

const SIGNS = {
  mrz: [[/^[PIAC][A-Z<][A-Z<]{3}[A-Z<0-9]{20,}/m, 6], [/<{3,}/, 3], [/\bpassport\b/i, 2]],
  dvla_summary: [[/licence\s*summary/i, 5], [/check\s*code/i, 4], [/endorsements/i, 2]],
  uk_licence: [[/driving\s*licen[cs]e/i, 4], [/\b4[ab]\s*\./i, 3], [/\bDVLA\b/, 1], [/licence\s*summary|check\s*code/i, -8]],
  v5c: [[/\bV5C?\b/i, 4], [/registered\s*keeper/i, 4], [/registration\s*certificate|log\s*book/i, 3]],
  mot: [[/\bMOT\b/, 5], [/test\s*certificate/i, 3], [/odometer|mileage/i, 2]],
  insurance: [[/certificate\s*of\s*motor\s*insurance/i, 6], [/polic(y|yholder)/i, 2], [/hire\s*(and|&)\s*reward/i, 2], [/insur/i, 2]],
  plate: [[/(private\s*hire|hackney)\s*vehicle/i, 6], [/plate\s*(no|number)/i, 4]],
  phd: [[/private\s*hire\s*driver/i, 6], [/\bcouncil\b/i, 2], [/badge/i, 2]],
  bank: [[/sort\s*code/i, 4], [/account\s*(no|number)/i, 2], [/statement/i, 3], [/(opening|closing)\s*balance|paid\s*(in|out)/i, 3]],
  vat: [[/certificate\s*of\s*registration\s*for\s*(vat|value)|value\s*added\s*tax/i, 6], [/effective\s*date\s*of\s*registration/i, 4]],
  ni: [[/national\s*insurance/i, 5], [/\bHMRC\b|HM\s*Revenue/i, 2]],
  invoice: [[/\b(tax\s*)?invoice\b/i, 4], [/\breceipt\b/i, 4], [/\b(sub\s*-?\s*total|amount\s*due|grand\s*total)\b/i, 3], [/\btotal\b/i, 2], [/\bVAT\b/, 1]],
};

/** { type, name, confidence } for a page of text; type 'text' when nothing fits. */
export function classify(text) {
  const s = Object.entries(SIGNS).map(([k, list]) => [k, list.reduce((n, [re, w]) => n + (re.test(text) ? w : 0), 0)]).sort((a, b) => b[1] - a[1]);
  const [type, score] = s[0]; if (score < 5) return { type: 'text', name: READER_NAMES.text, confidence: 0 };
  return { type, name: READER_NAMES[type], confidence: Math.round(Math.min(1, (score - s[1][1] * 0.5) / 8) * 100) / 100 };
}

/** Fields, warnings and facts for a page. type: a reader name, or 'auto'. */
export function readFields(texts, { type = 'auto', now = new Date(), context = {}, confidence = null } = {}) {
  const list = (Array.isArray(texts) ? texts : [texts]).filter(Boolean), main = list[0] || '';
  const kind = type === 'auto' ? classify(list.join('\n')) : { type, name: READER_NAMES[type], confidence: 1 };
  if (!kind.name) throw new Error(`Unknown document type: ${type}. Use one of: auto, ${Object.keys(READERS).join(', ')}, text`);
  const entities = findEntities(main, now);
  if (kind.type === 'text') return { document: kind, fields: {}, warnings: [], entities };
  const parsed = list.map((t) => READERS[kind.type](t, now)).filter(Boolean);
  const fields = kind.type === 'invoice' ? parsed[0] || {} : P.mergeFields(kind.type, parsed);
  const flags = kind.type === 'invoice' ? [] : crossCheck(kind.type, fields, { ...context, now, confidence: confidence == null ? null : confidence * 100 });
  return { document: kind, fields, warnings: flags.map((f) => ({ code: f, message: FLAG_TEXT[f] || f })), entities };
}
export { READER_NAMES, classify as classifyDocument, findEntities, parseInvoice, crossCheck };
