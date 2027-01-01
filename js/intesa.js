// Parser della "Lista movimenti" esportata da Intesa Sanpaolo (app o internet banking).
// Funzioni pure: girano sia nel browser (XLSX globale) sia in Node (XLSX passato come argomento).
//
// Formato atteso (export attuale): alcune righe di intestazione, poi una tabella con colonne
//   Data | Operazione | Dettagli | Conto o carta | Contabilizzazione | Categoria | Valuta | Importo
// Il parser riconosce la riga di intestazione da solo e tollera anche il formato vecchio
// (Data contabile | Data valuta | Descrizione | Accrediti | Addebiti).

import './banks.js'; // definisce globalThis.FinanzeBanks (condiviso col service worker)

const HEADER_SYNONYMS = {
  date: ['data', 'data contabile', 'data operazione', 'data registrazione'],
  valueDate: ['data valuta'],
  op: ['operazione', 'causale', 'descrizione', 'tipo operazione'],
  details: ['dettagli', 'descrizione estesa', 'descrizione operazione', 'dettaglio'],
  account: ['conto o carta', 'rapporto', 'conto'],
  status: ['contabilizzazione', 'stato'],
  bankCategory: ['categoria', 'categoria di spesa'],
  currency: ['valuta', 'divisa'],
  amount: ['importo', 'importo (eur)', 'importo eur'],
  debit: ['addebiti', 'dare', 'uscite', 'addebito'],
  credit: ['accrediti', 'avere', 'entrate', 'accredito'],
};

export const POSTE_RE = /\b(banco ?posta|postepay|poste italiane|poste vita)\b/i;
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const cells = (rows[i] || []).map(norm);
    const hasDate = cells.some((c) => HEADER_SYNONYMS.date.includes(c));
    const hasAmount = cells.some((c) => HEADER_SYNONYMS.amount.includes(c))
      || cells.some((c) => HEADER_SYNONYMS.debit.includes(c) || HEADER_SYNONYMS.credit.includes(c));
    if (hasDate && hasAmount) return i;
  }
  return -1;
}

function mapColumns(headerRow) {
  const cells = headerRow.map(norm);
  const map = {};
  // L'ordine conta: "data valuta" va riconosciuta prima di "valuta" (che nel formato nuovo è la divisa).
  for (const key of ['valueDate', 'date', 'op', 'details', 'account', 'status', 'bankCategory', 'amount', 'debit', 'credit', 'currency']) {
    const idx = cells.findIndex((c, i) => HEADER_SYNONYMS[key].includes(c) && !Object.values(map).includes(i));
    if (idx >= 0) map[key] = idx;
  }
  return map;
}

const pad = (n) => String(n).padStart(2, '0');

export function parseDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !isNaN(v)) {
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // Numero seriale Excel (giorni dal 1899-12-30), calcolato in UTC per evitare scarti di fuso.
    const ms = Math.round((v - 25569) * 86400000);
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    return `${y}-${pad(m[2])}-${pad(m[1])}`;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

export function parseAmount(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  let s = String(v).replace(/[€\s]/g, '').replace(/EUR/i, '');
  if (!s) return null;
  // Formato italiano 1.234,56 -> 1234.56
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return isNaN(n) ? null : Math.round(n * 100) / 100;
}

export function normText(s) {
  return ' ' + String(s ?? '')
    .toUpperCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim() + ' ';
}

// Chiave stabile per riconoscere lo stesso movimento in file diversi.
// I movimenti identici nello stesso giorno (due caffè da 1,20 €) si distinguono con un contatore
// di occorrenza: scaricando di nuovo lo stesso periodo i contatori tornano uguali.
export function baseKey(t) {
  const text = normText(`${t.op} ${t.details}`).replace(/[^A-Z0-9]/g, '');
  const key = `${t.date}|${Math.round(t.amount * 100)}|${text}`, account = globalThis.FinanzeBanks.accountKey(t);
  return account === 'intesa' ? key : `${account}|${key}`;
}

export function assignIds(txs) {
  const seen = new Map();
  for (const t of txs) {
    const k = baseKey(t);
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    t.id = `${k}#${n}`;
  }
  return txs;
}

/**
 * @param {ArrayBuffer|Uint8Array} data contenuto del file
 * @param {object} XLSX libreria SheetJS
 * @returns {{transactions: object[], skippedPending: number, skippedInvalid: number, header: string[], format: string}}
 */
export function parseIntesaWorkbook(data, XLSX) {
  const wb = XLSX.read(data, { type: 'array', cellDates: false });
  let lastError = 'Nessun foglio trovato.';
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
    const h = findHeader(rows);
    if (h < 0) { lastError = 'Non trovo la riga con le intestazioni (Data, Importo...).'; continue; }
    // Le righe sopra la tabella dicono di chi è il file: uno di Poste non va preso per un conto Intesa.
    if (rows.slice(0, h).some((r) => (r || []).some((c) => POSTE_RE.test(String(c ?? ''))))) throw new Error('Sembra un file di Poste Italiane: l\'app non lo sa ancora leggere.');
    const col = mapColumns(rows[h]);
    if (col.date == null || (col.amount == null && col.debit == null && col.credit == null)) {
      lastError = 'Colonne Data o Importo non riconosciute.';
      continue;
    }
    const out = [];
    let skippedPending = 0;
    let skippedInvalid = 0;
    for (const r of rows.slice(h + 1)) {
      if (!r || r.every((c) => c == null || c === '')) continue;
      const date = parseDate(r[col.date]);
      let amount = col.amount != null ? parseAmount(r[col.amount]) : null;
      if (amount == null && (col.debit != null || col.credit != null)) {
        const d = parseAmount(r[col.debit]);
        const c = parseAmount(r[col.credit]);
        if (d != null || c != null) amount = (c || 0) - Math.abs(d || 0);
      }
      if (!date || amount == null) { skippedInvalid++; continue; }
      const status = col.status != null ? norm(r[col.status]) : '';
      if (status.includes('non contabilizzat')) { skippedPending++; continue; }
      out.push({
        date,
        amount,
        op: String(r[col.op] ?? '').trim(),
        details: String(r[col.details] ?? '').trim(),
        account: String(r[col.account] ?? '').trim(),
        bankCategory: String(r[col.bankCategory] ?? '').trim(),
        currency: col.currency != null ? String(r[col.currency] ?? '').trim() : '',
        source: 'excel',
      });
    }
    // Ordine stabile (data, poi ordine nel file) prima di assegnare i contatori di occorrenza.
    out.forEach((t, i) => { t._i = i; });
    out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a._i - b._i));
    out.forEach((t) => { delete t._i; });
    assignIds(out);
    return {
      transactions: out,
      skippedPending,
      skippedInvalid,
      header: rows[h].map((c) => String(c ?? '')),
      format: col.amount != null ? 'importo unico' : 'accrediti/addebiti',
    };
  }
  throw new Error(lastError);
}

// Suggerisce una parola chiave per creare una regola dal movimento: il nome dell'esercente o della controparte.
const GENERIC_OPS = /^(PAGAMENTO|PAGAMENTI|BONIFICO|ADDEBITO|ACCREDITO|PRELIEVO|POS|GIROCONTO|DISPOSIZIONE|ACQUISTO|OPERAZIONE|SDD|RID|COMMISSIONI|CANONE|INVESTIMENTO|SOTTOSCRIZIONE|STORNO|TRASFERIMENTO)\b/;
const STOP = new Set(['PAGAMENTO', 'EFFETTUATO', 'TRAMITE', 'SU', 'POS', 'PRESSO', 'ACQUISTO', 'DEL', 'ALLE', 'ORE', 'MEDIANTE', 'LA', 'CARTA', 'XXXX', 'COD', 'CONTACTLESS', 'DI', 'IL', 'A', 'IN', 'DA', 'N', 'ADDEBITO', 'SDD', 'FAVORE', 'BONIFICO', 'ISTANTANEO', 'DISPOSTO', 'RICEVUTO', 'VS', 'ORDINE', 'MITT', 'NOME', 'MANDATO', 'VIA', 'VIALE', 'PIAZZA', 'SRL', 'SPA', 'SNC', 'SAS', 'DATA', 'VERSO', 'IDENTIFIC.UNIVOCO', 'IDENTIFIC', 'UNIVOCO', 'TRANSAZIONE']);

function words(s) {
  return normText(s).replace(/[^A-Z0-9&'.*_ -]/g, ' ').split(/\s+/)
    .map((w) => w.replace(/^[.*_-]+|[.*_:-]+$/g, ''))
    .filter((w) => w.length > 1 && !STOP.has(w) && !/\d{3,}/.test(w) && !/^[\d.,:/-]+$/.test(w) && !/X{3,}/.test(w));
}

export function suggestKeyword(t) {
  const d = normText(t.details);
  const pick = (s, n = 2) => words(s).slice(0, n).join(' ');
  let m = normText(t.op).match(/PAGAMENTO SU POS (.+)/);
  if (m && pick(m[1])) return pick(m[1]);
  m = d.match(/ PRESSO (.+?)(?:\s{2,}| - |$)/);
  if (m && pick(m[1])) return pick(m[1]);
  m = d.match(/ MITT\.?:?\s*(.+?) COD/);
  if (m && pick(m[1])) return pick(m[1]);
  m = d.match(/ NOME:?\s*(.+?) MANDATO/);
  if (m && pick(m[1])) return pick(m[1]);
  m = d.match(/^\s*(.+?)\d{2}\/\d{2}-/);
  if (m && pick(m[1])) return pick(m[1]);
  const op = normText(t.op).trim();
  if (op && !GENERIC_OPS.test(op) && pick(t.op)) return pick(t.op);
  m = d.match(/^\s*([A-Z' .]+?)\s+\d/);
  if (m && pick(m[1], 3)) return pick(m[1], 3);
  return pick(t.details);
}
