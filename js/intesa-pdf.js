// Parser degli estratti conto PDF di Intesa Sanpaolo (XME Conto), sezione "Dettaglio movimenti del conto corrente".
// Funziona nel browser e in Node: riceve la libreria pdf.js come argomento.
//
// Layout atteso, riga per movimento:
//   Data Operazione | Data Valuta | Descrizione (prima riga) | Addebiti | Accrediti
// con le righe successive della descrizione rientrate sotto "Descrizione".
// Ogni estratto ha saldo iniziale e finale: il parser li legge e verifica che la somma dei movimenti torni.
import { assignIds, POSTE_RE } from './intesa.js';
import { isPayslip, certificateYear } from './payslip.js';

const DATE = /^\d{2}\.\d{2}\.\d{4}$/;
const toIso = (d) => { const [dd, mm, yy] = d.split('.'); return `${yy}-${mm}-${dd}`; };

export function parseItAmount(tokens) {
  let s = tokens.join('').replace(/[^0-9,.+-]/g, '');
  s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  if (!s || Number.isNaN(n)) throw new Error(`Importo non leggibile: "${tokens.join(' ')}"`);
  return Math.round(n * 100) / 100;
}

// Spezza ogni frammento di testo di pdf.js in parole, stimando la posizione orizzontale di ciascuna.
export function wordsOf(items, pageHeight) {
  const out = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const top = pageHeight - it.transform[5];
    const cw = it.str.length ? it.width / it.str.length : 0;
    const re = /\S+/g;
    let m;
    while ((m = re.exec(it.str))) {
      out.push({ text: m[0], x0: x + m.index * cw, x1: x + (m.index + m[0].length) * cw, top });
    }
  }
  return out;
}

export function groupLines(words, tol = 2.5) {
  words.sort((a, b) => a.top - b.top || a.x0 - b.x0);
  const lines = [];
  for (const w of words) {
    const last = lines.at(-1);
    if (last && Math.abs(last.top - w.top) <= tol) last.words.push(w);
    else lines.push({ top: w.top, words: [w] });
  }
  for (const l of lines) {
    l.words.sort((a, b) => a.x0 - b.x0);
    l.text = l.words.map((w) => w.text).join(' ');
  }
  return lines;
}

/**
 * @param {ArrayBuffer|Uint8Array} data
 * @param {object} pdfjsLib  il modulo pdf.js (getDocument)
 */
export const openPdf = (data, pdfjsLib) => pdfjsLib.getDocument({ data: data instanceof Uint8Array ? data : new Uint8Array(data), isEvalSupported: false }).promise;

// Righe di testo di tutte le pagine (o delle prime maxPages), già ordinate dall'alto in basso.
export async function pdfLines(doc, maxPages = Infinity) {
  const out = [];
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    const page = await doc.getPage(p);
    const { height } = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    for (const l of groupLines(wordsOf(content.items, height))) out.push({ ...l, page: p });
  }
  return out;
}

// Riconosce il tipo di documento (Intesa o busta paga) dalle prime pagine.
export async function detectPdfType(doc) {
  const text = (await pdfLines(doc, 2)).map((l) => l.text).join('\n');
  if (/Dettaglio movimenti del conto corrente|ESTRATTO CONTO N\./.test(text)) return 'estratto-conto';
  if (/RENDICONTO TITOLI N\./.test(text)) return 'rendiconto-titoli';
  if (/RENDICONTO COSTI, ONERI E INCENTIVI/.test(text)) return 'rendiconto-costi';
  if (/VALUTAZIONE PERIODICA DELLA/.test(text)) return 'valutazione-portafoglio';
  if (/CONFERMA OPERAZIONI IN TITOLI/.test(text)) return 'conferma-titoli';
  if (/CEDOLE, DIVIDENDI, PROVENTI/.test(text)) return 'eventi-titoli';
  if (/presa in carico della Disposizione di investimento/i.test(text)) return 'disposizione-investimento';
  if (/State Street Bank|Eurizon Capital SGR|Gentile Sottoscrittore/.test(text)) return 'conferma-fondi';
  if (/Indice dei Fondi|IN QUESTO NUMERO/.test(text)) return 'newsletter';
  if (certificateYear(text)) return 'certificazione-unica';
  if (isPayslip(text)) return 'busta-paga';
  if (/FON\.?TE\b|fondofonte/i.test(text) && /modulo di adesione/i.test(text)) return 'adesione-fondo-pensione';
  if (POSTE_RE.test(text)) return 'poste'; // riconosciuto ma non ancora letto
  return 'altro';
}

// Documenti degli investimenti che la PWA riconosce ma non usa: tutto ciò che serve è già nel rendiconto titoli.
export const INVEST_DOC_LABELS = {
  'rendiconto-costi': 'rendiconto costi e oneri',
  'valutazione-portafoglio': 'valutazione di coerenza del portafoglio',
  'conferma-titoli': 'conferma di acquisto titoli',
  'disposizione-investimento': 'disposizione di investimento',
  'conferma-fondi': 'conferma di un fondo o PAC',
  newsletter: 'newsletter',
};

export async function parseIntesaPdf(data, pdfjsLib) {
  const doc = data && data.numPages ? data : await openPdf(data, pdfjsLib);
  const txs = [];
  let start = null, end = null, startDate = null, endDate = null, statementNo = null;
  let inDetail = false, done = false;
  let splitX = 464, amountX = 380;
  let cur = null;
  for (let p = 1; p <= doc.numPages && !done; p++) {
    const page = await doc.getPage(p);
    const { height } = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const lines = groupLines(wordsOf(content.items, height));
    for (const l of lines) {
      const t = l.text;
      const ws = l.words;
      if (!statementNo) {
        const m = t.match(/ESTRATTO CONTO N\.\s*(\d+\/\d{4})/);
        if (m) statementNo = m[1];
      }
      if (t.startsWith('Dettaglio movimenti del conto corrente')) { inDetail = true; continue; }
      if (!inDetail) continue;
      if (t.startsWith('Data Operazione')) {
        const deb = ws.find((w) => w.text.startsWith('Addebi'));
        const cre = ws.find((w) => w.text.startsWith('Accrediti'));
        if (deb && cre) { splitX = (deb.x1 + 6 + cre.x0) / 2; amountX = deb.x0 - 20; }
        continue;
      }
      if (l.top < 80 || t.startsWith('Pagina ') || /^(ESTRATTO CONTO|AL \d|C\/C N\.)/.test(t)) continue;
      if (t.startsWith('Saldo iniziale al')) {
        startDate = toIso(ws[3].text);
        start = parseItAmount(ws.filter((w) => w.x0 > amountX && !/[A-Za-z]/.test(w.text)).map((w) => w.text));
        continue;
      }
      if (t.startsWith('Saldo finale al')) {
        endDate = toIso(ws[3].text);
        end = parseItAmount(ws.filter((w) => w.x0 > amountX && !/[A-Za-z]/.test(w.text)).map((w) => w.text));
        if (cur) { txs.push(cur); cur = null; }
        done = true;
        break;
      }
      if (ws.length >= 2 && DATE.test(ws[0].text) && ws[0].x0 < 70 && DATE.test(ws[1].text)) {
        if (cur) txs.push(cur);
        const desc = ws.slice(2).filter((w) => w.x1 < amountX).map((w) => w.text);
        const amt = ws.slice(2).filter((w) => w.x0 >= amountX);
        if (!amt.length) throw new Error(`Importo mancante nella riga "${t}"`);
        const value = parseItAmount(amt.map((w) => w.text));
        const credit = amt.at(-1).x1 > splitX;
        cur = { date: toIso(ws[0].text), valueDate: toIso(ws[1].text), amount: credit ? value : -value, op: desc.join(' '), lines: [] };
        continue;
      }
      if (cur && ws[0].x0 >= 150) cur.lines.push(t);
    }
  }
  if (!inDetail) throw new Error('Non trovo la sezione "Dettaglio movimenti del conto corrente": è un estratto conto Intesa?');
  if (start == null || end == null) throw new Error('Saldo iniziale o finale non trovato.');
  const transactions = txs.map((t) => ({
    date: t.date, valueDate: t.valueDate, amount: t.amount, op: t.op,
    details: t.lines.join(' ').replace(/\s+/g, ' ').trim(),
    account: 'Conto corrente', bankCategory: '', source: 'pdf',
  }));
  transactions.forEach((t, i) => { t._i = i; });
  transactions.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a._i - b._i));
  transactions.forEach((t) => { delete t._i; });
  assignIds(transactions);
  const sum = Math.round(transactions.reduce((s, t) => s + t.amount, 0) * 100) / 100;
  const balanced = Math.abs(Math.round((start + sum) * 100) / 100 - end) < 0.005;
  return { transactions, start, end, startDate, endDate, statementNo, sum, balanced };
}
