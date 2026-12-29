import { categoryKind, CATEGORIES, UNCATEGORIZED, INVEST_CATEGORIES } from './categories.js';
import { normText } from './intesa.js';

export const monthKey = (date) => date.slice(0, 7);

export function monthRange(fromMonth, toMonth) {
  const out = [];
  let [y, m] = fromMonth.split('-').map(Number);
  const [ty, tm] = toMonth.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function inPeriod(t, from, to) {
  return (!from || t.date >= from) && (!to || t.date <= to);
}

// Contributo di un movimento: spesa positiva = soldi usciti, entrata positiva = soldi entrati.
export function contribution(t) {
  const kind = categoryKind(t.category, t.amount);
  if (kind === 'spesa') return { kind, value: -t.amount };
  if (kind === 'entrata') return { kind, value: t.amount };
  if (kind === 'investimento') return { kind, value: -t.amount };
  return { kind, value: 0 };
}

export function summarize(txs, from, to) {
  const sel = txs.filter((t) => inPeriod(t, from, to));
  let income = 0, spending = 0, invested = 0, uncategorized = 0;
  const byCat = new Map();
  for (const t of sel) {
    const { kind, value } = contribution(t);
    if (!t.category) uncategorized++;
    if (kind === 'spesa') {
      spending += value;
      const k = t.category || UNCATEGORIZED;
      byCat.set(k, (byCat.get(k) || 0) + value);
    } else if (kind === 'entrata') income += value;
    else if (kind === 'investimento') invested += value;
  }
  const dates = sel.map((t) => t.date).sort();
  // Le medie dividono per i mesi che hanno movimenti: un estratto conto mancante o una fase
  // ancora in corso non abbassano le medie con mesi vuoti.
  const months = new Set(dates.map(monthKey)).size;
  return {
    count: sel.length, income, spending, savings: income - spending,
    // Il risparmio comprende ciò che è stato investito: la liquidità è la parte rimasta sul conto.
    invested, liquid: income - spending - invested,
    rate: income > 0 ? (income - spending) / income : null,
    months, uncategorized,
    byCategory: [...byCat.entries()].map(([name, total]) => ({ name, total, perMonth: months ? total / months : 0 }))
      .sort((a, b) => b.total - a.total),
  };
}

export function monthlySeries(txs, from, to) {
  const sel = txs.filter((t) => inPeriod(t, from, to));
  if (!sel.length) return [];
  const dates = sel.map((t) => t.date).sort();
  const last = to && to < dates.at(-1) ? to : dates.at(-1);
  const months = monthRange(monthKey(from && from > dates[0] ? from : dates[0]), monthKey(last));
  const map = new Map(months.map((m) => [m, { month: m, income: 0, spending: 0, invested: 0 }]));
  for (const t of sel) {
    const row = map.get(monthKey(t.date));
    if (!row) continue;
    const { kind, value } = contribution(t);
    if (kind === 'spesa') row.spending += value;
    else if (kind === 'entrata') row.income += value;
    else if (kind === 'investimento') row.invested += value;
  }
  let cum = 0, cumInv = 0;
  return months.map((m) => {
    const r = map.get(m);
    r.net = r.income - r.spending;
    cum += r.net;
    cumInv += r.invested;
    r.cumulative = cum;
    r.cumInvested = cumInv;
    r.cumLiquid = cum - cumInv;
    return r;
  });
}

export const GROUPS = ['Casa', 'Essenziali', 'Discrezionali', 'Viaggi', 'Altro'];
const groupOf = (name) => (CATEGORIES.find((c) => c.name === name) || { group: 'Altro' }).group;

export function phaseStats(txs, phases) {
  return phases
    .slice()
    .sort((a, b) => (a.start < b.start ? -1 : 1))
    .map((p) => {
      const s = summarize(txs, p.start, p.end || null);
      const byGroup = Object.fromEntries(GROUPS.map((g) => [g, 0]));
      for (const c of s.byCategory) byGroup[groupOf(c.name)] += c.perMonth;
      return {
        ...p,
        ...s,
        incomePerMonth: s.months ? s.income / s.months : 0,
        spendingPerMonth: s.months ? s.spending / s.months : 0,
        savingsPerMonth: s.months ? s.savings / s.months : 0,
        investedPerMonth: s.months ? s.invested / s.months : 0,
        byGroup,
      };
    });
}

export function dataBounds(txs) {
  if (!txs.length) return null;
  let min = txs[0].date, max = txs[0].date;
  for (const t of txs) { if (t.date < min) min = t.date; if (t.date > max) max = t.date; }
  return { min, max };
}

// ---------- Investimenti (solo dai movimenti del conto: importi versati, non il valore di mercato) ----------
const planKey = (t) => normText(`${t.op} ${t.details}`)
  .replace(/\d+/g, ' ')
  .replace(/\b(DEL|AL|ORE|N|NR|RIF|CRO|TRN|DATA|VALUTA|RATA|MESE)\b/g, ' ')
  .replace(/[^A-Z ]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 120);

// Nome leggibile di un piano: le parole che restano togliendo quelle generiche, i numeri e i trattini.
// Es. "FONDO SOTTOSCRITTO - LE23 - DEPOSITO 12345/000000000000" -> "LE23".
const GENERIC_PLAN_WORDS = /^(INVESTIMENTO|INVESTIMENTI|IN|FONDI|FONDO|COMUNI|COMUNE|SOTTOSCRITTO|SOTTOSCRIZIONE|DEPOSITO|DOSSIER|VERSAMENTO|VERSAMENTI|PIANO|PIANI|DI|ACCUMULO|PAC|ADDEBITO|AGGIUNTIVO|RATA|DEL|AL|N\.?)$/;
function planName(t) {
  const words = normText(`${t.op} ${t.details}`).trim().split(' ')
    .filter((w) => w.length > 1 && !GENERIC_PLAN_WORDS.test(w) && !/^[\d/.,-]+$/.test(w) && !/^\d{6,}/.test(w));
  return words.slice(0, 4).join(' ');
}

export function investStats(txs, from, to) {
  const sel = txs.filter((t) => inPeriod(t, from, to) && categoryKind(t.category, t.amount) === 'investimento');
  const byCat = {};
  for (const c of INVEST_CATEGORIES) byCat[c] = { out: 0, back: 0 };
  const byYear = new Map();
  for (const t of sel) {
    const c = byCat[t.category] || (byCat[t.category] = { out: 0, back: 0 });
    if (t.amount < 0) c.out += -t.amount; else c.back += t.amount;
    const y = t.date.slice(0, 4);
    const row = byYear.get(y) || { year: y, net: 0, byCat: {} };
    row.net += -t.amount;
    row.byCat[t.category] = (row.byCat[t.category] || 0) - t.amount;
    byYear.set(y, row);
  }
  // Piani di accumulo: versamenti con la stessa causale (numeri e date tolti) ripetuti almeno 3 volte.
  const groups = new Map();
  for (const t of sel) {
    if (t.amount >= 0 || t.category !== 'PAC e fondi') continue;
    const k = planKey(t);
    const g = groups.get(k) || { key: k, items: [] };
    g.items.push(t);
    groups.set(k, g);
  }
  const plans = [...groups.values()].filter((g) => g.items.length >= 3).map((g) => {
    const items = g.items.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    const amounts = items.map((t) => -t.amount).sort((a, b) => a - b);
    return {
      name: planName(items.at(-1)) || g.key,
      key: g.key,
      count: items.length,
      first: items[0].date,
      last: items.at(-1).date,
      typical: amounts[Math.floor(amounts.length / 2)],
      total: amounts.reduce((s, v) => s + v, 0),
    };
  }).sort((a, b) => b.total - a.total);
  const oneOff = sel.filter((t) => t.amount < 0 && !plans.some((p) => p.key === planKey(t)))
    .sort((a, b) => a.amount - b.amount);
  const totalOut = sel.filter((t) => t.amount < 0).reduce((s, t) => s - t.amount, 0);
  const totalBack = sel.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  return {
    count: sel.length, totalOut, totalBack, net: totalOut - totalBack,
    byCat, byYear: [...byYear.values()].sort((a, b) => (a.year < b.year ? 1 : -1)), plans, oneOff,
  };
}

// Bonifici in uscita grandi non ancora classificati come investimento: possibili soldi spostati per investire.
export function investCandidates(txs, threshold = 1000) {
  return txs.filter((t) => t.amount <= -threshold
    && !t.investReviewed
    && categoryKind(t.category, t.amount) !== 'investimento'
    && t.category !== 'Affitto'
    && /BONIFIC|GIROCONTO|GIROFONDI|DISPOSIZIONE/.test(normText(`${t.op} ${t.details}`)))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}
