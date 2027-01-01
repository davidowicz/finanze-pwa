// Buste paga: riconoscimento e mese di riferimento, per archiviarle su Drive.
// Ogni datore di lavoro usa un programma diverso, quindi non c'è un layout fisso: il documento si riconosce
// dalle parole tipiche di un cedolino. Se il mese non è chiaro (sure: false) la PWA lo chiede.
export const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const PAYSLIP_KINDS = { mensile: 'Mensile', tredicesima: 'Tredicesima', quattordicesima: 'Quattordicesima' };
const MONTH_RE = MONTHS.join('|');
const p2 = (n) => String(n).padStart(2, '0');

const TITLE = /busta\s+paga|cedolino|libro\s+unico\s+del\s+lavoro|prospetto\s+(?:di\s+)?paga|prospetto\s+(?:della\s+)?retribuzione/i;
const NET = /netto\s+(?:a\s+pagare|da\s+pagare|in\s+busta|busta|del\s+mese|mese|corrisposto|spettante)|importo\s+da\s+pagare|totale\s+netto|netto\s*€/i;
const SIGNALS = [
  /\bT\.?F\.?R\b/i, /\bI\.?R\.?P\.?E\.?F\b/i, /\bI\.?N\.?P\.?S\b|contribut[oi]/i, /imponibile/i,
  /\bferie\b|\bpermessi\b|\bROL\b/i, /competenze/i, /trattenute|ritenute/i, /\blivello\b|\bqualifica\b|inquadramento/i, /retribuzion/i,
];

// Nei cedolini Zucchetti gli spazi dei titoli in maiuscolo escono come "s" minuscole: "NETTOsDELsMESE".
export const cleanCaps = (s) => s.replace(/(?<=[A-Z'])s(?=[A-Z])/g, ' ');

// Certificazione Unica (ex CUD): riassume un anno di un datore. Si archivia accanto alle sue buste paga, con l'anno
// dei redditi nel nome (arriva a marzo dell'anno dopo). Restituisce l'anno, 'senza anno' o null se non è una CU.
export function certificateYear(text) {
  if (!/certificazione\s+unica\s*20\d\d|certificazione\s+di\s+cui\s+all.art\.?\s*4,\s*commi\s+6-ter/i.test(text)) return null;
  return (text.match(/relativa\s+all.anno\s+(20\d\d)/i) || [])[1] || 'senza anno';
}
export const certificateTarget = ({ year, employer }) => ({
  folder: ['buste paga', employerFolder(employer)].filter(Boolean), label: 'certificazione unica', name: `${year} Certificazione unica.pdf`,
});
export const isArchivedCertificate = (name) => /^20\d\d Certificazione unica\b/i.test(name);

export function isPayslip(raw) {
  const text = cleanCaps(raw);
  if (certificateYear(text)) return false; // la CU ha quasi le stesse parole, ma è annuale
  const title = TITLE.test(text), net = NET.test(text);
  if (!title && !net) return false;
  const n = SIGNALS.filter((re) => re.test(text)).length;
  return n >= (title && net ? 2 : 4);
}

// Mesi scritti in una riga: "Ottobre 2026", "10/2026", oppure un periodo "dal 01/10/2026 al 31/10/2026".
// Le date con il giorno (assunzione, nascita, pagamento) non contano.
function monthsIn(line, numeric) {
  const out = [];
  for (const m of line.matchAll(new RegExp(`((?<!\\d)\\d{1,2}[°\\s]+)?\\b(${MONTH_RE})\\b[\\s\\-/']*(20\\d\\d)\\b`, 'gi'))) {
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
export function payslipPeriod(rawLines) {
  const lines = rawLines.map(cleanCaps);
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
  let kind = found.map((f) => (/\d,\d{2}\b/.test(f.line) ? null : extraKind(f.line))).find(Boolean) || 'mensile';
  // "Dicembre 2026 AGG.": mensilità aggiuntiva. Quale delle due lo dice la voce di paga.
  if (kind === 'mensile' && found.some((f) => /\bAGG\b/.test(f.line))) kind = lines.map(extraKind).find(Boolean) || (found[0].month.endsWith('-12') ? 'tredicesima' : 'quattordicesima');
  return { month: found[0].month, kind, sure: same };
}

export const monthName = (month) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
export const validMonth = (s) => /^20\d\d-(0[1-9]|1[0-2])$/.test(s || '');

// buste paga/<datore>/2026-10 Busta paga.pdf, buste paga/<datore>/2026-12 Busta paga tredicesima.pdf
export const payslipTarget = ({ month, kind, employer }) => ({
  folder: ['buste paga', employerFolder(employer)].filter(Boolean), label: 'busta paga',
  name: `${month || 'senza mese'} Busta paga${kind && kind !== 'mensile' ? ` ${kind}` : ''}.pdf`,
});
// Nome dato dalla PWA: rileggendo la cartella Drive basta quello, anche per scansioni e PDF con password.
export const isArchivedPayslip = (name) => /^20\d\d-(0[1-9]|1[0-2]) Busta paga\b/i.test(name);
export function periodFromName(name) {
  const m = String(name).match(/^(20\d\d-\d\d) Busta paga(?: (tredicesima|quattordicesima))?/i);
  return { month: m[1], kind: (m[2] || 'mensile').toLowerCase(), sure: true };
}

// ---------- Importi ----------
// Da alzare quando il lettore impara un formato nuovo: alla sincronizzazione successiva le buste paga vengono rilette.
export const READER = 4;
const AMOUNT = /^-?\d{1,3}(?:\.\d{3})*,\d{2}-?$/;
const num = (s) => { const v = Number(s.replace(/-/g, '').replace(/\./g, '').replace(',', '.')); return s.includes('-') ? -v : v; };
const r2 = (v) => Math.round(v * 100) / 100 + 0; // + 0: niente "-0"
const TAX = /irpef|imposta\s+sost|addizional|add\.?\s*(?:reg|com)|trattamento\s+integrativo|\bL\.?\s*207|conguaglio\s+730/i;

// Importi letti dal cedolino, con il primo formato che lo riconosce (null: nessuno).
export const payslipAmounts = (lines) => zucchetti(lines) || summaryTable(lines) || dottedForm(lines);

/**
 * Importi di un cedolino Zucchetti (il formato più diffuso). Ogni voce sta nella colonna Trattenute o Competenze;
 * i contributi a carico dell'azienda sono tra parentesi. Il risultato vale solo se i totali tornano.
 * @param {Array<{page,top,text,words}>} lines righe da pdfLines
 * @returns {null | object} null se il formato non è riconosciuto; balanced: false se i conti non tornano
 */
function zucchetti(lines) {
  const ls = lines.map((l) => ({ ...l, text: cleanCaps(l.text) }));
  const head = ls.findIndex((l) => /VOCI VARIABILI DEL MESE/.test(l.text) && /TRATTENUTE/.test(l.text) && /COMPETENZE/.test(l.text));
  if (head < 0) return null;
  const { page } = ls[head];
  // Paga mensile contrattuale (con 5 decimali) e codice CNEL del contratto nazionale, sopra le voci del mese.
  const top = ls.slice(0, head).filter((l) => l.page === page);
  const totAt = top.find((l) => /\bTOTALE$/.test(l.text));
  const baseWord = totAt && top.filter((l) => l.top > totAt.top && l.top < totAt.top + 15).flatMap((l) => l.words).filter((w) => /^\d{1,3}(\.\d{3})*,\d{5}$/.test(w.text)).at(-1);
  const ccnl = (top.map((l) => l.text.match(/\bCNEL\s+([A-Z0-9]{4})\b/)).find(Boolean) || [])[1] || '';
  const col = (re) => ls[head].words.find((w) => re.test(w.text));
  const xT = col(/^TRATTENUTE/).x0 - 15, xC = col(/^COMPETENZE/).x0 - 10;
  const rest = ls.slice(head + 1).filter((l) => l.page === page);
  const end = rest.findIndex((l) => /PROGRESSIVI|TOTALE COMPETENZE/.test(l.text));
  const items = [], info = {};
  for (const l of rest.slice(0, end < 0 ? undefined : end)) {
    const amounts = l.words.filter((w) => AMOUNT.test(w.text));
    if (!amounts.length) continue;
    const last = amounts.at(-1), value = num(last.text);
    if (/^\s*Quota T\.?F\.?R\.? a Fondi/i.test(l.text)) info.tfrFund = value;
    else if (/^\s*Quota T\.?F\.?R/i.test(l.text)) info.tfrCompany = value;
    else if (last.x0 >= xT) items.push({ text: l.text, value, side: /\)\s*$/.test(l.text) ? 'azienda' : last.x0 >= xC ? 'competenza' : 'trattenuta' });
  }
  // I totali in fondo hanno l'importo sulla stessa riga o poco sotto l'etichetta.
  const box = (re, dy) => {
    const at = rest.find((l) => re.test(l.text));
    const w = at && rest.filter((l) => l.top >= at.top - 4 && l.top <= at.top + dy).flatMap((l) => l.words).find((x) => x.x0 >= xC && AMOUNT.test(x.text));
    return w ? num(w.text) : null;
  };
  const totC = box(/TOTALE COMPETENZE/, 7), totT = box(/TOTALE TRATTENUTE/, 7), net = box(/NETTO DEL MESE/, 20);
  if (totC == null || totT == null || net == null) return null;
  const sum = (f) => r2(items.filter(f).reduce((a, i) => a + i.value, 0));
  const C = (i) => i.side === 'competenza', T = (i) => i.side === 'trattenuta';
  const is = (re) => (i) => re.test(i.text);
  const absence = is(/assenza|aspettativa|sciopero/i), tax = is(TAX), refund = is(/rimbors/i);
  const inps = is(/contributo\s+(?:IVS|CIGS|INPS|FIS)|\bINPS\b/i), fund = is(/contr.*\bFON\.?TE\b/i);
  const gross = r2(totC - sum((i) => T(i) && absence(i)) - sum((i) => C(i) && (tax(i) || refund(i))));
  const out = {
    gross,
    inps: sum((i) => T(i) && inps(i)) || 0,
    tax: r2(sum((i) => T(i) && tax(i)) - sum((i) => C(i) && tax(i))),
    pension: sum((i) => T(i) && fund(i)),                      // Fon.Te., quota a mio carico
    pensionEmployer: sum((i) => i.side === 'azienda' && fund(i)), // Fon.Te., quota dell'azienda
    tfrFund: info.tfrFund || 0, tfrCompany: info.tfrCompany || 0, net,
  };
  const tfrLeft = tfrBox(rest);
  if (tfrLeft != null) out.tfrBalance = tfrLeft;
  if (baseWord) out.base = r2(num(baseWord.text));
  if (ccnl) out.ccnl = ccnl;
  out.other = r2(out.gross - out.inps - out.tax - out.pension - net); // fondo sanitario, iscrizioni, arrotondamenti
  out.balanced = Math.abs(sum(C) - totC) < 0.005 && Math.abs(sum(T) - totT) < 0.005 && Math.abs(totC - totT - net) < 1;
  return out;
}

// Riquadro "T.F.R." dei progressivi: quanto TFR è rimasto in azienda fino a questo mese, anni precedenti compresi.
// "Imp.rival." è una base di calcolo e non si somma. Gli importi sono allineati al bordo destro della loro etichetta.
// Un riquadro vuoto (primo mese, mensilità aggiuntive) non dice niente: null.
function tfrBox(lines) {
  const i = lines.findIndex((l) => /F\.do 31\/12.*Quota anno.*TFR a fondi/.test(l.text));
  if (i < 0) return null;
  const head = lines[i], right = (re) => head.words.find((w) => re.test(w.text))?.x1;
  const cols = [[right(/^31\/12$/), 1], [right(/^Rivalutaz/), 1], [right(/^anno$/), 1], [right(/^fondi$/), -1], [right(/^Anticipi$/), -1]];
  const found = lines.slice(i + 1).filter((l) => l.top < head.top + 16).flatMap((l) => l.words).filter((w) => AMOUNT.test(w.text))
    .map((w) => ({ v: num(w.text), sign: cols.find(([x]) => x != null && Math.abs(w.x1 - x) < 12)?.[1] || 0 })).filter((x) => x.sign);
  return found.length ? r2(found.reduce((a, x) => a + x.sign * x.v, 0)) : null;
}

const amountsIn = (l) => l.words.filter((w) => AMOUNT.test(w.text)).map((w) => ({ x: w.x0, end: w.x1, v: num(w.text) }));
const near = (a, b) => Math.abs(a - b) < 0.005;

// Risultato comune ai formati senza TFR né fondo pensione. rows: { text, comp, held } con competenze e trattenute.
// Rimborsi e crediti d'imposta stanno tra le competenze, ma abbassano le tasse: non sono lordo.
function settle(rows, { totC, totT, net, tax: isTax, inps: isInps }) {
  const sum = (k, re) => r2(rows.filter((r) => !re || re.test(r.text)).reduce((a, r) => a + r[k], 0));
  const gross = r2(totC - sum('comp', isTax)), tax = r2(sum('held', isTax) - sum('comp', isTax));
  const inps = r2(rows.filter((r) => isInps.test(r.text) && !isTax.test(r.text)).reduce((a, r) => a + r.held - r.comp, 0));
  return { gross, inps, tax, pension: 0, pensionEmployer: 0, tfrFund: 0, tfrCompany: 0, net, other: r2(gross - inps - tax - net),
    balanced: near(sum('comp'), totC) && near(sum('held'), totT) && near(totC - totT, net) };
}

// Cedolini degli atenei (Cineca), in due versioni: "Dati riepilogativi cedolino" con una riga per gruppo di voci, e
// quella con i codici voce. Entrambe finiscono con i totali e "Netto a pagare".
function summaryTable(lines) {
  const start = lines.findIndex((l) => /DATI RIEPILOGATIVI CEDOLINO|^\s*Voce\s+Descrizione\s+Trattenute\s+Competenze/i.test(l.text));
  if (start < 0) return null;
  const head = lines.slice(start).find((l) => /Competenze/i.test(l.text) && /Trattenute/i.test(l.text));
  if (!head) return null;
  const at = (re) => head.words.find((w) => re.test(w.text)).x1;
  const xC = at(/^Competenze/i), xT = at(/^Trattenute/i);
  const rows = [];
  let tot = null, net = null;
  for (const l of lines.slice(lines.indexOf(head) + 1)) {
    const a = amountsIn(l);
    if (/Netto a pagare/i.test(l.text)) { net = a.at(-1)?.v ?? null; break; }
    // Importi allineati a destra: ognuno va alla colonna con il bordo destro più vicino.
    const row = { text: l.text, comp: 0, held: 0 };
    for (const { end, v } of a) row[Math.abs(end - xC) < Math.abs(end - xT) ? 'comp' : 'held'] += v;
    if (/\bTOTAL[EI]\b/i.test(l.text)) tot = row; else if (a.length) rows.push(row);
  }
  if (!tot || net == null) return null;
  return settle(rows, { totC: tot.comp, totT: tot.held, net, tax: /(?<!extra)erarial|fiscal|irpef|imposta|addizional/i, inps: /previd|contribut/i });
}

// Cedolino a caselle con "IMPORTO DA PAGARE" in fondo. L'IRPEF del mese non ha una riga tra le voci: sta solo nella
// casella "Ritenute fiscali nette" e nel totale delle trattenute, quindi le due devono coincidere.
function dottedForm(lines) {
  const find = (re) => lines.findIndex((l) => re.test(l.text));
  const head = find(/^CODICE\s+DESCRIZIONE.*COMPETENZE\s+TRATTENUTE/), social = find(/^IMPONIB\. CONTRIBUTIVO MESE/);
  const fiscal = find(/^IMPONIB\. FISCALE NETTO/), total = find(/^TOTALE COMPETENZE\s+TOTALE TRATTENUTE.*IMPORTO DA PAGARE/);
  if (head < 0 || social < head || fiscal < social || total < fiscal) return null;
  const x = (i, re, n = 0) => lines[i].words.filter((w) => re.test(w.text))[n].x0;
  const between = (i, j) => lines.slice(i + 1, j).flatMap(amountsIn);
  const xC = x(head, /^COMPETENZE/) - 10, xT = x(head, /^TRATTENUTE/) - 20;
  const rows = [];
  for (const l of lines.slice(head + 1, social)) {
    const last = amountsIn(l).at(-1);
    if (last && last.x >= xC) rows.push({ text: l.text, comp: last.x < xT ? last.v : 0, held: last.x < xT ? 0 : last.v });
  }
  const totals = lines[total + 1] ? amountsIn(lines[total + 1]) : [];
  if (totals.length < 3) return null;
  const xHeld = x(total, /^TOTALE/, 1) - 10, xSaldo = x(total, /^SALDO/) - 10;
  const totC = totals.find((a) => a.x < xHeld)?.v ?? 0, totT = totals.find((a) => a.x >= xHeld && a.x < xSaldo)?.v ?? 0;
  const xTax = x(fiscal, /^RITENUTE/) - 10, xAgg = x(fiscal, /^IMPON\./) - 5;
  const tax = Math.abs(between(fiscal, total).find((a) => a.x >= xTax && a.x < xAgg)?.v ?? 0);
  const inps = between(social, fiscal).filter((a) => a.x >= x(social, /^CONTRIBUTI$/) - 10).reduce((s, a) => s + a.v, 0);
  rows.push({ text: 'IRPEF del mese', comp: 0, held: tax }, { text: 'Contributi del mese', comp: 0, held: inps });
  return settle(rows, { totC, totT, net: totals.at(-1).v, tax: /irpef|credito legge|trattamento integrativo|addizional/i, inps: /^Contributi del mese/ });
}

// Nome del datore: nei cedolini Zucchetti è sotto "Codice Azienda / Ragione Sociale"; altrimenti la prima
// riga in alto con una forma societaria o un ateneo.
export function payslipEmployer(lines) {
  const i = lines.findIndex((l) => /Codice.?Azienda\s+Ragione.?Sociale/i.test(l.text));
  const m = i >= 0 && lines[i + 1]?.text.match(/^\d+\s+(.+)$/);
  if (m) return m[1].trim();
  for (const l of lines.slice(0, 20)) {
    const f = l.text.match(/\b((?:politecnico|universit[aà]'?)\s+(?:degli\s+studi\s+)?di\s+\p{L}+)/iu)
      || l.text.match(/([\p{L}][\p{L}\p{N}&.' -]*?\s(?:s\.?\s?p\.?\s?a|s\.?\s?r\.?\s?l)\b\.?)/iu);
    if (f) return f[1].trim();
  }
  return '';
}

// Sottocartella del datore dentro "buste paga": "ROSSI AI S.P.A." → rossi, "Politecnico di Torino" → polito.
export function employerFolder(employer) {
  const s = (employer || '').toLowerCase();
  const uni = s.match(/^(politecnico|universit[aà]'?)\s+(?:degli\s+studi\s+)?di\s+(\p{L}{2})/u);
  if (uni) return (uni[1] === 'politecnico' ? 'poli' : 'uni') + uni[2];
  return (s.match(/[\p{L}\p{N}]{2,}/u) || [''])[0];
}

// Una cartella già creata a mano vale anche se è un'abbreviazione: pezzi iniziali (almeno 2 lettere) delle parole
// del nome, partendo dalla prima. Es. "polito" per "Politecnico di Torino", "ros" per "Rossi S.p.A.".
export function matchesEmployer(folder, employer) {
  const f = folder.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const words = employer.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const eat = (rest, i) => {
    if (!rest) return true;
    for (let w = i; w < (i ? words.length : 1); w++) {
      for (let n = Math.min(rest.length, words[w].length); n >= 2; n--) if (words[w].startsWith(rest.slice(0, n)) && eat(rest.slice(n), w + 1)) return true;
    }
    return false;
  };
  return f.length >= 2 && eat(f, 0);
}

// Lo stesso cedolino può esistere in due versioni, e una può non avere il nome del datore: se mese, tipo e netto sono
// gli stessi di una busta paga con il datore, è lei. Restituisce il datore, o ''.
export function sameSlipEmployer(p, store) {
  if (p.employer || p.net == null) return '';
  return Object.values(store || {}).find((q) => q.employer && q.month === p.month && q.kind === p.kind && q.net === p.net)?.employer || '';
}

export const payslipKey = (p) => `${p.month}|${p.kind}|${p.employer || ''}`;

// Buste paga in ordine, ognuna con il suo accredito sul conto (stesso importo, dal mese di paga ai due mesi dopo).
export function payslipRows(store, txs) {
  const rows = Object.values(store || {}).filter((p) => p.gross != null)
    .sort((a, b) => (a.month + (a.kind === 'mensile' ? 0 : 1) < b.month + (b.kind === 'mensile' ? 0 : 1) ? -1 : 1));
  const lastTx = txs.reduce((a, t) => (t.date > a ? t.date : a), '');
  const used = new Set();
  return rows.map((p) => {
    const [y, m] = p.month.split('-').map(Number);
    const from = `${p.month}-01`, to = new Date(Date.UTC(y, m + 1, 28)).toISOString().slice(0, 10);
    const tx = txs.find((t) => !used.has(t.id) && t.date >= from && t.date <= to && Math.abs(t.amount - p.net) < 0.005);
    if (tx) used.add(tx.id);
    const due = new Date(Date.UTC(y, m, 20)).toISOString().slice(0, 10); // di solito entro il 20 del mese dopo
    return { ...p, tx, status: tx ? 'ok' : lastTx < due ? 'atteso' : 'manca' };
  });
}
