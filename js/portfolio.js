// Dossier titoli Intesa Sanpaolo: lettura del "Rendiconto titoli" trimestrale (PDF) e collegamento
// dei suoi movimenti con quelli dell'estratto conto.
//
// Il rendiconto ha tre parti utili:
//  - intestazione: numero, periodo rendicontato, controvalore totale alla fine del periodo;
//  - "Dettaglio deposito amministrato": per ogni strumento codice interno, nome, quote/quantità,
//    prezzo e controvalore, con l'ISIN nella riga sotto;
//  - "Movimenti": sottoscrizioni e rimborsi del trimestre (data, quote, prezzo, importo netto).
import { openPdf, pdfLines, parseItAmount } from './intesa-pdf.js';

const DAY = 86400000;
const toIso = (d) => { const [dd, mm, yy] = d.split(/[.\s]/); return `${yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`; };

// "+12 345, 67" (con caratteri di separazione) → 12345.67 ; "- 1, 234" → -1.234
export function num(s) {
  const t = String(s).replace(/[^0-9,+-]/g, '');
  const n = Number(t.replace(',', '.'));
  if (!t || Number.isNaN(n)) throw new Error(`Numero non leggibile: "${s}"`);
  return n;
}
const r2 = (n) => Math.round(n * 100) / 100;

// Testo della riga con i numeri ricomposti: "+12\u0019 345, 67" → "+12345,67", "- 1, 234" → "-1,234".
// Il separatore delle migliaia è il carattere \u0019 seguito da uno spazio.
const clean = (s) => s.replace(/\u0019\s*/g, '').replace(/(\d), (\d)/g, '$1,$2').replace(/(^|\s)([+-]) (?=\d+,\d)/g, '$1$2');

const NUM = '[+-]?\\d+(?:,\\d+)?';
const HOLDING = new RegExp(`^(\\d{7}) (.+?) (${NUM}) (${NUM}) EUR (${NUM})$`);
const NAME_ONLY = /^(\d{7}) (.+)$/;
const MOVE = new RegExp(`^(\\d{7}) (.+) (\\d{2}\\.\\d{2}\\.\\d{4}) (${NUM}) (${NUM}) EUR (${NUM}) EUR$`);
const ISIN = /^([A-Z]{2}[A-Z0-9]{9}\d)$/;
const OPS = /^(.*?) (Sottoscrizione|Rimborso|Acquisto|Vendita|Conferimento|Prelievo|Switch(?: \S+)*|Trasferimento(?: \S+)*|Scarico(?: \S+)*|Carico(?: \S+)*)$/i;

export async function parseRendicontoTitoli(data, pdfjsLib) {
  const doc = data && data.numPages ? data : await openPdf(data, pdfjsLib);
  const lines = (await pdfLines(doc)).map((l) => l.text);
  const report = { holdings: [], movements: [] };
  let section = '', kind = 'fondo';
  let pending = null; // ultima riga in attesa dell'ISIN
  for (const raw of lines) {
    const line = clean(raw).trim();
    let m;
    // Data del controvalore scritta con lo stesso separatore delle migliaia: "al 31\u0019 12\u0019 2025".
    if ((m = raw.replace(/\u0019/g, ' ').match(/^Controvalore titoli e fondi al (\d{1,2})\s+(\d{1,2})\s+(\d{4})\s+([+-][\d\s]*,\s*\d+) €/))) {
      report.total = num(m[4]); report.valueDate = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; continue;
    }
    if ((m = line.match(/^RENDICONTO TITOLI N\. (\d+\/\d{4})/))) { report.number = m[1]; continue; }
    if ((m = line.match(/^PERIODO RENDICONTATO: (\d{1,2}\.\d{1,2}\.\d{4}) - (\d{1,2}\.\d{1,2}\.\d{4})/))) {
      report.periodStart = toIso(m[1]); report.periodEnd = toIso(m[2]); continue;
    }
    if ((m = line.match(/DEPOSITO AMMINISTRATO N\.?\s*([\d/]+)/i))) { report.deposit = report.deposit || m[1]; }
    if ((m = line.match(new RegExp(`^Controvalore operazioni di investimento (${NUM}) €`)))) { report.investedDeclared = num(m[1]); continue; }
    if ((m = line.match(new RegExp(`^Controvalore operazioni di disinvestimento (${NUM}) €`)))) { report.divestedDeclared = num(m[1]); continue; }
    if (/^Dettaglio deposito amministrato\./.test(line)) { section = 'holdings'; continue; }
    if (/^Movimenti\.$/.test(line)) { section = 'moves'; pending = null; continue; }
    if (/^(Avvertenze|Informazioni)\.$/.test(line)) { section = ''; pending = null; continue; }
    if (section === 'holdings') {
      if (/^Fondi Comuni\.$/.test(line)) kind = 'fondo';
      else if (/^Azioni, certificates/.test(line)) kind = 'certificato';
      else if (/^Obbligazioni|^Titoli di Stato/.test(line)) kind = 'obbligazione';
    }
    if ((m = line.match(ISIN))) { if (pending) { pending.isin = m[1]; pending = null; } continue; }
    if (section === 'holdings') {
      if ((m = line.match(HOLDING))) {
        pending = { code: m[1], name: m[2].trim(), kind, qty: num(m[3]), price: num(m[4]), value: num(m[5]) };
        report.holdings.push(pending);
      } else if ((m = line.match(NAME_ONLY)) && !/\d,\d/.test(line)) {
        pending = { code: m[1], name: m[2].trim(), kind, qty: 0, price: null, value: 0 }; // strumento azzerato nel trimestre
        report.holdings.push(pending);
      }
    } else if (section === 'moves' && (m = line.match(MOVE))) {
      const head = m[2].match(OPS);
      const name = head ? head[1].trim() : m[2].split(' ').slice(0, -1).join(' ');
      const op = head ? head[2] : m[2].split(' ').at(-1);
      const qty = num(m[4]);
      pending = { code: m[1], name, op, date: toIso(m[3]), qty, price: num(m[5]), amount: num(m[6]), dir: qty < 0 ? 'out' : 'in' };
      report.movements.push(pending);
    }
  }
  if (!report.periodEnd || report.total == null) throw new Error('Non sembra un rendiconto titoli Intesa: mancano periodo o controvalore.');
  report.holdings = report.holdings.filter((x) => x.qty !== 0 || x.value !== 0);
  report.sumHoldings = r2(report.holdings.reduce((a, x) => a + x.value, 0));
  report.balanced = Math.abs(report.sumHoldings - report.total) < 0.05;
  const inv = r2(report.movements.filter((x) => x.dir === 'in').reduce((a, x) => a + x.amount, 0));
  report.movementsOk = report.investedDeclared == null || Math.abs(inv - report.investedDeclared) < 0.05;
  return report;
}

// "Cedole, dividendi, proventi e/o capitale": cosa è stato accreditato sul conto, strumento per strumento.
// Il totale stampato fa da controllo.
export async function parseEventiTitoli(doc) {
  const items = [], totals = [];
  let cur = null, m;
  for (const { text } of await pdfLines(doc)) {
    if ((m = text.match(/Codice interno: (\d+) Titolo: (.+?) ISIN: ([A-Z]{2}[A-Z0-9]{9}\d)/))) cur = { code: m[1], name: m[2].trim(), isin: m[3] };
    else if (cur && (m = text.match(/Data Pagamento: (\d{2}\.\d{2}\.\d{4})/))) cur.date = toIso(m[1]);
    else if (cur && (m = text.match(/^(\S+).* da regolare in conto ([\d.]+,\d{2}) EUR/))) { items.push({ ...cur, what: m[1].toLowerCase(), amount: parseItAmount([m[2]]) }); }
    else if ((m = text.match(/Totale .+? con valuta (\d{2}\.\d{2}\.\d{4}) ([\d.]+,\d{2}) EUR/))) totals.push({ date: toIso(m[1]), amount: parseItAmount([m[2]]) });
  }
  if (!items.length || !totals.length) throw new Error('non trovo gli importi accreditati.');
  const total = r2(totals.reduce((a, x) => a + x.amount, 0));
  for (const x of items) x.date = x.date || totals[0].date;
  return { date: totals[0].date, total, items, balanced: Math.abs(items.reduce((a, x) => a + x.amount, 0) - total) < 0.005 };
}
export const eventKey = (e) => `${e.date}|${e.items.map((x) => `${x.isin}:${x.amount}`).sort().join('|')}`;

/**
 * Cedole e plusvalenze incassate: dai documenti di Intesa e dai movimenti del conto, contate una volta sola.
 * Un documento vale anche prima che arrivi l'estratto conto con il suo accredito. Il capitale rimborsato non è un guadagno.
 */
export function investIncome(events, txs) {
  const last = txs.reduce((a, t) => (t.date > a ? t.date : a), '');
  const credits = txs.filter((t) => t.amount > 0 && t.category === 'Cedole e dividendi');
  const used = new Set();
  const docs = Object.values(events || {}).sort((a, b) => (a.date < b.date ? -1 : 1)).map((e) => {
    const near = (t) => t.amount > 0 && !used.has(t.id) && Math.abs(Date.parse(t.date) - Date.parse(e.date)) <= 7 * DAY;
    const pick = (amount, not = []) => txs.find((t) => near(t) && !not.includes(t) && Math.abs(t.amount - amount) < 0.005);
    // Un accredito unico, uno per strumento, oppure (se la banca ha trattenuto le tasse) quelli già nella categoria giusta.
    let found = [pick(e.total)].filter(Boolean);
    if (!found.length) { for (const x of e.items) { const t = pick(x.amount, found); if (t) found.push(t); } if (found.length < e.items.length) found = []; }
    if (!found.length) { found = credits.filter(near); if (found.reduce((a, t) => a + t.amount, 0) > e.total) found = []; }
    found.forEach((t) => used.add(t.id));
    const gains = e.items.filter((x) => !/^(capitale|rimborso)/.test(x.what));
    const gross = r2(gains.reduce((a, x) => a + x.amount, 0));
    const onAccount = found.length ? r2(found.reduce((a, t) => a + t.amount, 0)) : null;
    return { ...e, gains, onAccount, amount: gross && onAccount != null && gains.length === e.items.length ? onAccount : gross,
      status: found.length ? 'bank' : last >= e.date ? 'missing' : 'waiting' };
  }).filter((e) => e.gains.length);
  const others = credits.filter((t) => !used.has(t.id));
  return { docs, others, last, total: r2(docs.reduce((a, e) => a + e.amount, 0) + others.reduce((a, t) => a + t.amount, 0)) };
}

// Chiave di un movimento: lo stesso movimento può comparire in due rendiconti scaricati due volte.
const moveKey = (x) => `${x.date}|${x.code}|${Math.round(x.amount * 100)}|${x.qty}`;
const instrKey = (x) => x.isin || x.code;
const bankCode = (t) => (`${t.details || ''}`.match(/FONDO SOTTOSCRITTO - (\w+) -/) || [])[1] || null;
const isInvestmentTx = (t) => /FONDI COMUNI|FONDO SOTTOSCRITTO|SOTTOSCRIZIONE|TITOLI|DEPOSITO \d+\/\d+/i.test(`${t.op} ${t.details}`);

/**
 * Mette insieme i rendiconti e li collega ai movimenti del conto.
 * @param {object} reports  { [periodEnd]: report }
 * @param {Array} txs       movimenti del conto
 * @param {object} income   cedole e plusvalenze da investIncome: entrano nel guadagno
 */
export function portfolioStats(reports, txs, income = null) {
  const list = Object.values(reports || {}).sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1));
  if (!list.length) return null;
  const latest = list.at(-1);

  // Anagrafica strumenti (nome, ISIN, tipo) da tutti i rendiconti.
  const instr = new Map();
  const byCode = new Map();
  for (const r of list) for (const x of r.holdings) {
    const k = instrKey(x);
    instr.set(k, { key: k, code: x.code, isin: x.isin || null, name: x.name, kind: x.kind });
    byCode.set(x.code, k);
  }

  // Movimenti unici, in ordine di data.
  const seen = new Set();
  const moves = [];
  for (const r of list) for (const x of r.movements) {
    const k = moveKey(x);
    if (seen.has(k)) continue;
    seen.add(k);
    const key = x.isin || byCode.get(x.code) || x.code;
    if (!instr.has(key)) instr.set(key, { key, code: x.code, isin: x.isin || null, name: x.name, kind: 'fondo' });
    moves.push({ ...x, key, report: r.periodEnd });
  }
  moves.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // 1. Switch: un rimborso e una sottoscrizione dello stesso importo entro 3 giorni non passano dal conto.
  for (const out of moves.filter((x) => x.dir === 'out')) {
    const inn = moves.find((x) => x.dir === 'in' && !x.link && x.key !== out.key && Math.abs(x.amount - out.amount) < 0.01
      && Math.abs(Date.parse(x.date) - Date.parse(out.date)) <= 3 * DAY);
    if (inn) { out.link = { type: 'switch', with: inn }; inn.link = { type: 'switch', with: out }; }
  }

  // 2. Le altre sottoscrizioni corrispondono a un addebito sul conto dello stesso importo, entro 7 giorni.
  //    A parità di importo e data vince il movimento che cita il codice interno dello strumento o
  //    la stessa sigla (es. "AB12") già abbinata a quello strumento.
  const bank = txs.filter((t) => isInvestmentTx(t));
  const used = new Set();
  const codeOf = new Map(); // strumento → sigla nel conto
  const covered = (d) => txs.length && d >= txs.reduce((a, t) => (t.date < a ? t.date : a), '9999') && d <= txs.reduce((a, t) => (t.date > a ? t.date : a), '0000');
  for (const mv of moves) {
    if (mv.link) continue;
    const sign = mv.dir === 'in' ? -1 : 1;
    let best = null, bestScore = Infinity;
    for (const t of bank) {
      if (used.has(t.id) || Math.abs(t.amount - sign * mv.amount) > 0.005) continue;
      const dd = Math.abs(Date.parse(t.date) - Date.parse(mv.date)) / DAY;
      if (dd > 7) continue;
      const c = bankCode(t);
      let score = dd;
      if (`${t.details}`.includes(mv.code)) score -= 20;
      if (c && codeOf.get(mv.key) === c) score -= 10;
      else if (c && codeOf.has(mv.key)) score += 10;
      if (score < bestScore) { bestScore = score; best = t; }
    }
    if (best) {
      used.add(best.id);
      mv.link = { type: 'bank', tx: best };
      const c = bankCode(best);
      if (c && !codeOf.has(mv.key)) codeOf.set(mv.key, c);
    } else {
      mv.link = { type: covered(mv.date) ? 'missing' : 'uncovered' };
    }
  }

  // Investimenti del conto, dal primo giorno del dossier, che non sono nel dossier (altri conti, broker, conti deposito).
  const start = list[0].periodStart;
  const outside = txs.filter((t) => t.date >= start && t.amount < 0 && !used.has(t.id)
    && (t.category === 'PAC e fondi' || t.category === 'Bonifici per investire'))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  // Sottoscrizioni nel conto successive all'ultimo rendiconto: arriveranno nel prossimo.
  const after = bank.filter((t) => t.date > latest.periodEnd && t.amount < 0 && !used.has(t.id));

  // Cedole e plusvalenze incassate, per strumento. Se sul conto è arrivato meno del lordo (tasse) la differenza si divide
  // in proporzione. Gli accrediti senza documento non dicono da quale strumento vengono: restano a parte.
  const paidOut = new Map(), loose = (income?.others || []).map((t) => ({ date: t.date, what: 'accredito', amount: t.amount }));
  for (const e of income?.docs || []) {
    const gross = e.gains.reduce((a, x) => a + x.amount, 0);
    for (const x of e.gains) {
      const key = instr.has(x.isin) ? x.isin : byCode.get(x.code), c = { date: x.date, what: x.what, name: x.name, amount: gross ? x.amount * e.amount / gross : 0 };
      if (key) paidOut.set(key, [...(paidOut.get(key) || []), c]); else loose.push(c);
    }
  }
  const sumOf = (list) => list.reduce((a, x) => a + x.amount, 0);
  const incomeOf = (key) => { const coupons = (paidOut.get(key) || []).sort((a, b) => (a.date < b.date ? 1 : -1)); return { coupons, income: r2(sumOf(coupons)) }; };
  const allIncome = [...[...paidOut.values()].flat(), ...loose], incomeTotal = r2(sumOf(allIncome));

  // Versato netto per strumento e totale; valore attuale dall'ultimo rendiconto.
  const net = (key, until = '9999') => moves.filter((x) => (!key || x.key === key) && x.date <= until)
    .reduce((a, x) => a + (x.dir === 'in' ? x.amount : -x.amount), 0);
  const holdings = latest.holdings.map((x) => {
    const k = instrKey(x);
    const paid = r2(net(k)), got = incomeOf(k);
    return { ...instr.get(k), ...got, qty: x.qty, price: x.price, value: x.value, paid, gain: r2(x.value - paid + got.income) };
  });
  // Strumenti chiusi: versato netto diverso da zero ma non più in portafoglio (es. switch completati).
  const closed = [...instr.values()].filter((i) => !holdings.some((x) => x.key === i.key))
    .map((i) => ({ ...i, ...incomeOf(i.key), paid: r2(net(i.key)) }));
  const paid = r2(net());
  const value = latest.total;
  const series = list.map((r) => ({ date: r.periodEnd, value: r.total, paid: r2(net(null, r.periodEnd)), income: r2(sumOf(allIncome.filter((x) => x.date <= r.periodEnd))) }));

  // Rendiconti mancanti tra il primo e l'ultimo.
  const gaps = [];
  for (let i = 1; i < list.length; i++) {
    const expected = new Date(Date.parse(list[i - 1].periodEnd) + DAY).toISOString().slice(0, 10);
    if (list[i].periodStart > expected) gaps.push({ from: expected, to: list[i].periodStart });
  }

  const subs = moves.filter((x) => x.dir === 'in');
  // Sigla usata nel conto (es. "AB12") → nome dello strumento, per dare un nome ai piani di accumulo.
  const bankCodes = Object.fromEntries([...codeOf].map(([k, c]) => [c, instr.get(k)?.name || k]));
  return {
    reports: list, latest, value, paid, income: incomeTotal, loose: r2(sumOf(loose)), lateIncome: r2(sumOf(allIncome.filter((x) => x.date > latest.periodEnd))),
    gain: r2(value - paid + incomeTotal), gainPct: paid ? (value - paid + incomeTotal) / paid : 0,
    bankCodes, holdings, closed: closed.filter((c) => Math.abs(c.paid) > 0.005 || c.income), series, moves, gaps, outside, after,
    linked: moves.filter((x) => x.link?.type === 'bank').length,
    switches: moves.filter((x) => x.link?.type === 'switch' && x.dir === 'out').length,
    missing: moves.filter((x) => x.link?.type === 'missing'),
    uncovered: moves.filter((x) => x.link?.type === 'uncovered').length,
    subscriptions: subs.length,
    stampDuty: r2(-txs.filter((t) => /IMPOSTA DI BOLLO SU D\.A\./i.test(t.details || '')).reduce((a, t) => a + t.amount, 0)),
  };
}
