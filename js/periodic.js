// Dal testo di un documento della banca: a che serie appartiene, a che periodo si riferisce e quando è stato emesso.
// Non conosce i singoli calendari: la cadenza la ricava expected.js confrontando i documenti letti.
import { pdfLines, INVEST_DOC_LABELS } from './intesa-pdf.js';
import { MONTHS } from './payslip.js';
import './banks.js'; // definisce globalThis.FinanzeBanks (condiviso col service worker)

export const DATES_READER = 1; // da alzare se cambia la lettura: alla sincronizzazione i PDF si rileggono
const LABELS = { 'estratto-conto': 'Estratto conto', 'rendiconto-titoli': 'Rendiconto titoli', 'eventi-titoli': 'Cedole e plusvalenze', 'conferma-fondi': 'Riepilogo PAC',
  'rendiconto-costi': 'Rendiconto costi e oneri', 'valutazione-portafoglio': 'Valutazione di coerenza' };
export const hasDates = (type) => !!(LABELS[type] || INVEST_DOC_LABELS[type]);

const D = `(\\d{1,2})[./ ](\\d{1,2}|${MONTHS.join('|')})[./ ](20\\d\\d)`;
const PLACE = new RegExp(`\\p{Lu}\\p{L}+, ?${D}(?!\\d)`, 'giu'); // "Torino, 1 ottobre 2026", "Milano, 10.07.2026"
const RANGE = new RegExp(`\\bperiodo\\b[^\\d]{0,20}${D} ?\\S ?${D}`, 'i');
const AS_OF = new RegExp(`^al ${D}$`, 'im');
const ISIN = /\b(?:LU|IT|IE|XS|FR|DE|NL)[A-Z0-9]{9}\d\b/;
function iso(d, m, y) {
  const mm = /^\d+$/.test(m) ? Number(m) : MONTHS.indexOf(m.toLowerCase()) + 1;
  return mm >= 1 && mm <= 12 && d >= 1 && d <= 31 ? `${y}-${String(mm).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
}
const monthsIn = (a, b) => Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 86400000 / 30.44));

/**
 * @param {string} type    tipo da detectPdfType
 * @param {object} parsed  { startDate, endDate } o { periodStart, periodEnd } se il documento è già stato letto; bank e account se non è di Intesa
 * @returns {{series, label, isin, periodEnd, months, issued}|null}  periodEnd è null se il documento non è periodico
 */
export function docDates(lines, type, parsed) {
  const text = lines.map((l) => l.text).join('\n');
  const first = lines.filter((l) => l.page === 1).map((l) => l.text).join('\n');
  let start = parsed?.startDate || parsed?.periodStart || null, periodEnd = parsed?.endDate || parsed?.periodEnd || null, months = null, m;
  if (!periodEnd && (m = first.match(RANGE))) { start = iso(m[1], m[2], m[3]); periodEnd = iso(m[4], m[5], m[6]); }
  if (!periodEnd && (m = first.match(AS_OF))) periodEnd = iso(m[1], m[2], m[3]);
  if (start && periodEnd) months = monthsIn(start, periodEnd);
  else if (periodEnd && new RegExp(`riferit[aeio] al ${periodEnd.slice(0, 4)}\\b`).test(text.replace(/\n/g, ' '))) months = 12;
  const dates = [...text.matchAll(PLACE)].map((x) => iso(x[1], x[2], x[3])).filter((d) => d && (!periodEnd || d >= periodEnd)).sort();
  const issued = dates[0] || null;
  if (!periodEnd && !issued) return null;
  const isin = type === 'conferma-fondi' ? (text.match(ISIN) || [])[0] || null : null;
  const { accountKey, accountLabel } = globalThis.FinanzeBanks, other = accountKey(parsed) !== 'intesa';
  return { series: `${other ? `${accountKey(parsed)}|` : ''}${type}${isin ? `|${isin}` : ''}`, label: `${LABELS[type] || INVEST_DOC_LABELS[type]}${accountLabel(parsed)}`, ...(other ? { bank: parsed.bank } : {}), isin, periodEnd, months, issued };
}

export const readDates = async (doc, type, parsed) => (hasDates(type) ? docDates(await pdfLines(doc), type, parsed) : null);
// Lo stesso documento riletto, anche con un altro nome, resta uno solo.
export const dateKey = (d) => `${d.series}|${d.periodEnd || d.issued}`;
