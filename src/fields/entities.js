// Useful facts found in any text, whatever the document: e-mail, phone, links, dates, money,
// postcodes, plates, National Insurance, VAT, IBAN and card numbers (checked, card shown masked).
import { findDates, findPostcode } from './parsers.js';

const uniq = (a) => [...new Set(a)];
const all = (t, re, fn = (m) => m[0]) => uniq([...t.matchAll(re)].map(fn).filter(Boolean));

export function luhn(s) { let sum = 0, alt = false; for (let i = s.length - 1; i >= 0; i--) { let n = Number(s[i]); if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; } return sum % 10 === 0; }
export function ibanOk(s) {
  const v = s.replace(/\s/g, '').toUpperCase(); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return false;
  let r = 0; for (const c of v.slice(4) + v.slice(0, 4)) for (const d of (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c)) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}
const bn = (s) => s.replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6)); // Bangla digits

export function findEntities(input, now = new Date()) {
  const t = bn(String(input || ''));
  return {
    emails: all(t, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g),
    phones: all(t, /(?<![\d.])(?:\+?44\s?\(?0?\)?\s?|0)(?:\d[\s-]?){9,10}(?!\d)|(?<!\d)(?:\+?88)?01[3-9]\d{2}[\s-]?\d{6}(?!\d)|\+\d{1,3}[\s-]?(?:\d[\s-]?){7,12}(?!\d)/g, (m) => m[0].trim().replace(/[\s-]+/g, ' ')),
    links: all(t, /\b(?:https?:\/\/|www\.)[^\s<>"')]+/gi, (m) => m[0].replace(/[.,;:]+$/, '')),
    dates: uniq(findDates(t, now)),
    money: all(t, /(?:[£$€৳]|\b(?:GBP|USD|EUR|BDT|Tk\.?)\s?)\s?-?\d{1,3}(?:,\d{2,3})*(?:\.\d{2})?(?!\d)|(?:[£$€৳])\s?\d+(?:\.\d{2})?/g, (m) => m[0].replace(/\s+/g, '')),
    postcodes: uniq(t.split('\n').map((l) => findPostcode(l)).filter(Boolean)),
    nationalInsurance: all(t.toUpperCase(), /\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/g, (m) => m[0].replace(/\s/g, '')),
    vat: all(t.toUpperCase(), /\bGB\s?\d{3}\s?\d{4}\s?\d{2}\b/g, (m) => m[0].replace(/\s/g, '')),
    ibans: all(t.toUpperCase(), /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g, (m) => (ibanOk(m[0]) ? m[0].replace(/\s/g, '') : null)),
    cards: all(t, /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g, (m) => { const d = m[0].replace(/\D/g, ''); return /^(4|5[1-5]|2[2-7]|3[47]|6)/.test(d) && luhn(d) ? `**** **** **** ${d.slice(-4)}` : null; }),
  };
}

/** Receipt or invoice: seller, number, date, totals. */
export function parseInvoice(text, now = new Date()) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const amount = (s) => { const m = [...String(s).matchAll(/-?\d{1,3}(?:,\d{3})+(?:\.\d{2})?|-?\d+\.\d{2}/g)].at(-1); return m ? Number(m[0].replace(/,/g, '')).toFixed(2) : ''; };
  const near = (re, not) => { for (let i = lines.length - 1; i >= 0; i--) if (re.test(lines[i]) && !(not && not.test(lines[i]))) { const v = amount(lines[i].slice(lines[i].search(re))) || (/\d/.test(lines[i]) ? '' : amount(lines[i + 1] || '')); if (v) return v; } return ''; };
  const total = near(/\b(grand\s*total|total\s*due|amount\s*due|balance\s*due|total\s*to\s*pay|total)\b/i, /sub\s*-?\s*total|total\s*(vat|tax|items|qty|discount|savings)/i);
  const no = lines.map((l) => l.match(/\b(?:invoice|receipt|inv|order|bill)\s*(?:no\.?|number|num|#|id|ref\w*)?\s*[:#.]?\s*([A-Z0-9][A-Z0-9\-\/]*\d[A-Z0-9\-\/]*)/i)?.[1]).find((v) => v && v.length >= 3) || '';
  const sym = (text.match(/[£$€৳]/) || [''])[0];
  return {
    seller: lines.find((l) => /[A-Za-z]{3}/.test(l) && !/^(tax\s*)?(invoice|receipt|bill|date|page)\b/i.test(l))?.slice(0, 80) || '', invoiceNumber: no,
    date: lines.filter((l) => /date/i.test(l) && !/due/i.test(l)).flatMap((l) => findDates(l, now))[0] || findDates(text, now)[0] || null,
    subtotal: near(/\bsub\s*-?\s*total\b/i), tax: near(/\b(vat|tax|gst)\b/i, /reg|number|no\b|invoice/i), total, currency: { '£': 'GBP', $: 'USD', '€': 'EUR', '৳': 'BDT' }[sym] || (text.match(/\b(GBP|USD|EUR|BDT)\b/) || [''])[0],
  };
}
