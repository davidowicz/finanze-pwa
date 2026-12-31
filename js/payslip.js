// Buste paga: riconoscimento e mese di riferimento, per archiviarle su Drive.
// Ogni datore di lavoro usa un programma diverso, quindi non c'è un layout fisso: il documento si riconosce
// dalle parole tipiche di un cedolino. Se il mese non è chiaro (sure: false) la PWA lo chiede.
export const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const PAYSLIP_KINDS = { mensile: 'Mensile', tredicesima: 'Tredicesima', quattordicesima: 'Quattordicesima' };
const MONTH_RE = MONTHS.join('|');
const p2 = (n) => String(n).padStart(2, '0');

const TITLE = /busta\s+paga|cedolino|libro\s+unico\s+del\s+lavoro|prospetto\s+(?:di\s+)?paga|prospetto\s+(?:della\s+)?retribuzione/i;
const NET = /netto\s+(?:a\s+pagare|da\s+pagare|in\s+busta|busta|del\s+mese|mese|corrisposto|spettante)|totale\s+netto|netto\s*€/i;
const SIGNALS = [
  /\bT\.?F\.?R\b/i, /\bI\.?R\.?P\.?E\.?F\b/i, /\bI\.?N\.?P\.?S\b|contribut[oi]/i, /imponibile/i,
  /\bferie\b|\bpermessi\b|\bROL\b/i, /competenze/i, /trattenute|ritenute/i, /\blivello\b|\bqualifica\b|inquadramento/i, /retribuzion/i,
];

export function isPayslip(text) {
  if (/certificazione\s+unica/i.test(text)) return false; // la CU ha quasi le stesse parole, ma è annuale
  const title = TITLE.test(text), net = NET.test(text);
  if (!title && !net) return false;
  const n = SIGNALS.filter((re) => re.test(text)).length;
  return n >= (title && net ? 2 : 4);
}

// Mesi scritti in una riga: "Ottobre 2026", "10/2026", oppure un periodo "dal 01/10/2026 al 31/10/2026".
// Le date con il giorno (assunzione, nascita, pagamento) non contano.
function monthsIn(line, numeric) {
  const out = [];
  for (const m of line.matchAll(new RegExp(`(\\d{1,2}[°\\s]+)?\\b(${MONTH_RE})\\b[\\s\\-/']*(20\\d\\d)\\b`, 'gi'))) {
    if (!m[1]) out.push(`${m[3]}-${p2(MONTHS.indexOf(m[2].toLowerCase()) + 1)}`);
  }
  if (numeric) {
    for (const m of line.matchAll(/(?<![\d/.-])(0?[1-9]|1[0-2])\s*[/-]\s*(20\d\d)(?![\d/.-])/g)) out.push(`${m[2]}-${p2(m[1])}`);
    const range = line.match(/\bdal?\s+\d{2}[/.-](\d{2})[/.-](20\d\d)\s+al?\s+\d{2}[/.-](\d{2})[/.-](20\d\d)/i);
    if (range && range[1] === range[3] && range[2] === range[4]) out.push(`${range[4]}-${range[3]}`);
  }
  return out;
}

const LABEL = /(?:mese|periodo)(?:\s+(?:di|della))?\s*(?:retribu|paga|riferimento|competenza|elabora)|\bmese\b|\bperiodo\b|competenze\s+(?:del\s+)?mese|cedolino|busta\s+paga/i;
const extraKind = (s) => (/quattordicesima|\b14\s*(?:a|ª|\^|°|ma)(?![a-z])/i.test(s) ? 'quattordicesima' : /tredicesima|\b13\s*(?:a|ª|\^|°|ma)(?![a-z])/i.test(s) ? 'tredicesima' : null);

/**
 * @param {string[]} lines righe di testo del PDF, dall'alto in basso
 * @returns {{ month: string|null, kind: string, sure: boolean }} month: 'AAAA-MM'
 */
export function payslipPeriod(lines) {
  const labelled = [], loose = [];
  lines.forEach((line, i) => {
    // Nei cedolini a caselle l'etichetta sta spesso sopra il valore: si guarda anche la riga prima.
    if (LABEL.test(line)) monthsIn(line, true).forEach((month) => labelled.push({ month, line }));
    else if (i && LABEL.test(lines[i - 1])) monthsIn(line, true).forEach((month) => labelled.push({ month, line }));
    monthsIn(line, false).forEach((month) => loose.push({ month, line }));
  });
  // Cedolino separato della mensilità aggiuntiva: "Tredicesima 2026" al posto del mese. Una voce di paga ha un importo.
  for (const line of lines) {
    const kind = extraKind(line);
    const y = line.match(/\b(20\d\d)\b/);
    if (kind && y && !/\d,\d{2}\b/.test(line) && !monthsIn(line, true).length) {
      return { month: kind === 'tredicesima' ? `${y[1]}-12` : null, kind, sure: kind === 'tredicesima' };
    }
  }
  const found = labelled.length ? labelled : loose;
  if (!found.length) return { month: null, kind: 'mensile', sure: false };
  const same = found.every((f) => f.month === found[0].month);
  const kind = found.map((f) => (/\d,\d{2}\b/.test(f.line) ? null : extraKind(f.line))).find(Boolean) || 'mensile';
  return { month: found[0].month, kind, sure: same };
}

export const monthName = (month) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
export const validMonth = (s) => /^20\d\d-(0[1-9]|1[0-2])$/.test(s || '');

// buste paga/2026-10 Busta paga.pdf, buste paga/2026-12 Busta paga tredicesima.pdf
export const payslipTarget = ({ month, kind }) => ({
  folder: ['buste paga'], label: 'busta paga',
  name: `${month || 'senza mese'} Busta paga${kind && kind !== 'mensile' ? ` ${kind}` : ''}.pdf`,
});
// Nome dato dalla PWA: rileggendo la cartella Drive basta quello, anche per scansioni e PDF con password.
export const isArchivedPayslip = (name) => /^20\d\d-(0[1-9]|1[0-2]) Busta paga\b/i.test(name);
export function periodFromName(name) {
  const m = String(name).match(/^(20\d\d-\d\d) Busta paga(?: (tredicesima|quattordicesima))?/i);
  return { month: m[1], kind: (m[2] || 'mensile').toLowerCase(), sure: true };
}
