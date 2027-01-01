// Dove mettere un PDF di Intesa su Drive e con che nome, a partire dal suo contenuto.
// Struttura (dentro la cartella configurata, es. "finanze"):
//   estratti conto/                         31-12-2025_Estratto conto.pdf
//   investimenti/rendiconti titoli/         2025-12-31 Rendiconto titoli 4T2025.pdf
//   investimenti/conferme PAC e switch/     2026-01-09 PAC riepilogo 4T2025 - Next2.0 Divers 70 G.pdf
//   buste paga/<datore>/                    2026-10 Busta paga.pdf, 2025 Certificazione unica.pdf
//   fondo pensione/                         adesione a Fon.Te., con il suo nome
//   investimenti/sottoscrizioni e certificati/, valutazioni portafoglio/, costi e oneri/, altro/
import { pdfLines } from './intesa-pdf.js';
import './banks.js'; // definisce globalThis.FinanzeBanks (condiviso col service worker)
import { MONTHS, payslipTarget, certificateTarget } from './payslip.js';

const MONTH_RE = MONTHS.join('|');
const p2 = (n) => String(n).padStart(2, '0');
const iso = (d, m, y) => `${y}-${p2(m)}-${p2(d)}`;
const quarter = (isoDate) => `${Math.ceil(Number(isoDate.slice(5, 7)) / 3)}T${isoDate.slice(0, 4)}`;
const INV = 'investimenti';
const ISIN_RE = /\b((?:LU|IT|IE|XS|FR|DE|NL)[A-Z0-9]{9}\d)\b/g;

// Solo lettere, cifre, spazi e . _ - : il nome resta valido su Windows, Android e Drive.
export const safeName = (s) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim();
export const pretty = (n) => n.split(' ').map((w) => (/\d/.test(w) || w.length <= 3 ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');

function firstDate(text, re) {
  const m = text.match(re);
  return m ? iso(m[1], m[2], m[3]) : null;
}

/**
 * @param {object} doc        documento pdf.js
 * @param {string} type       tipo da detectPdfType
 * @param {object} parsed     risultato del parser (estratto conto o rendiconto titoli), se c'è
 * @param {object} isinNames  { ISIN: nome strumento } dai rendiconti titoli già importati
 * @returns {{ folder: string[], name: string, label: string }}
 */
export async function driveTarget(doc, type, parsed, isinNames = {}, originalName = 'documento.pdf') {
  if (type === 'estratto-conto') {
    const [y, m, d] = parsed.endDate.split('-');
    return { folder: ['estratti conto'], name: `${d}-${m}-${y}_Estratto conto${globalThis.FinanzeBanks.accountLabel(parsed)}.pdf`, label: 'estratto conto' };
  }
  if (type === 'adesione-fondo-pensione') return { folder: ['fondo pensione'], name: originalName, label: 'adesione al fondo pensione' };
  if (type === 'busta-paga') return payslipTarget(parsed);
  if (type === 'certificazione-unica') return certificateTarget(parsed);
  if (type === 'rendiconto-titoli') {
    return { folder: [INV, 'rendiconti titoli'], name: `${parsed.periodEnd} Rendiconto titoli ${quarter(parsed.periodEnd)}.pdf`, label: 'rendiconto titoli' };
  }
  const text = (await pdfLines(doc, 1)).map((l) => l.text).join('\n');
  const longDate = (prefix) => {
    const m = text.match(new RegExp(`${prefix}\\s*(\\d{1,2}) (${MONTH_RE}) (\\d{4})`, 'i'));
    return m ? iso(m[1], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[3]) : null;
  };
  const letterDate = firstDate(text, /(?:Milano|Torino|TORINO|MILANO),\s*(\d{2})[./](\d{2})[./](\d{4})/);
  const isins = [...new Set([...text.matchAll(ISIN_RE)].map((m) => m[1]))];
  const fund = (isin) => (isinNames[isin] ? pretty(isinNames[isin]) : isin);

  if (type === 'valutazione-portafoglio') {
    const d = longDate('AL');
    return { folder: [INV, 'valutazioni portafoglio'], name: `${d || 'senza data'} Valutazione coerenza portafoglio.pdf`, label: 'valutazione di coerenza' };
  }
  if (type === 'rendiconto-costi') {
    const d = longDate('Al');
    return { folder: [INV, 'costi e oneri'], name: `${d ? d.slice(0, 4) : 'anno'} Rendiconto costi oneri e incentivi.pdf`, label: 'rendiconto costi' };
  }
  if (type === 'conferma-titoli') {
    const d = firstDate(text, /TORINO,\s*(\d{2})\/(\d{2})\/(\d{4})/i) || letterDate;
    return { folder: [INV, 'sottoscrizioni e certificati'], name: `${d} Conferma operazioni in titoli.pdf`, label: 'conferma titoli' };
  }
  if (type === 'eventi-titoli') {
    const d = firstDate(text, /eventi amministrativi del (\d{2})\.(\d{2})\.(\d{4})/i) || longDate('Torino,');
    return { folder: [INV, 'sottoscrizioni e certificati'], name: `${d} Cedole e plusvalenze.pdf`, label: 'cedole e plusvalenze' };
  }
  if (type === 'disposizione-investimento') {
    const d = firstDate(text, /^(\d{2})\.(\d{2})\.(\d{4})$/m);
    return { folder: [INV, 'sottoscrizioni e certificati'], name: `${d} Disposizione di investimento.pdf`, label: 'disposizione di investimento' };
  }
  if (type === 'newsletter') {
    const m = text.match(new RegExp(`\\b(${MONTH_RE})\\b`, 'i'));
    const years = [...text.matchAll(/\b(20\d\d)\b/g)].map((x) => Number(x[1]));
    const ym = m && years.length ? `${Math.max(...years)}-${p2(MONTHS.indexOf(m[1].toLowerCase()) + 1)}` : 'senza data';
    return { folder: [INV, 'altro'], name: `${ym} Newsletter fondi.pdf`, label: 'newsletter' };
  }
  if (type === 'conferma-fondi') {
    const d = letterDate || 'senza data';
    if (/unica soluzione/i.test(text)) {
      const name = (text.match(/Fondo ([A-Z0-9 .]+?)\s*$/m) || [])[1];
      return { folder: [INV, 'sottoscrizioni e certificati'], name: `${d} Sottoscrizione ${name ? pretty(name) : fund(isins[0])}.pdf`, label: 'sottoscrizione fondo' };
    }
    if (/SWITCH/i.test(text) && isins.length >= 2) {
      return { folder: [INV, 'conferme PAC e switch'], name: `${d} Switch da ${fund(isins[0])} a ${fund(isins[1])}.pdf`, label: 'switch' };
    }
    if (/APERTURA/i.test(text)) {
      return { folder: [INV, 'conferme PAC e switch'], name: `${d} PAC apertura - ${fund(isins[0])}.pdf`, label: 'apertura PAC' };
    }
    const per = text.match(/periodo \d{2}\/\d{2}\/\d{4}\s*\S\s*(\d{2})\/(\d{2})\/(\d{4})/);
    const q = per ? ` ${quarter(iso(per[1], per[2], per[3]))}` : '';
    return { folder: [INV, 'conferme PAC e switch'], name: `${d} PAC riepilogo${q} - ${fund(isins[0])}.pdf`, label: 'riepilogo PAC' };
  }
  return { folder: [INV, 'altro'], name: originalName, label: 'altro' };
}

// Nome pulito e sicuro per i file su Drive.
export const finalName = (t) => safeName(t.name.replace(/\.pdf$/i, '')) + '.pdf';
