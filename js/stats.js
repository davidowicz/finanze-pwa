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

// ---------- Mese di competenza degli stipendi ----------
// Molti datori pagano il mese dopo ("competenze mese di giugno" accreditate il 10 luglio): lo stipendio
// va contato nel mese in cui è stato guadagnato, altrimenti il primo e l'ultimo mese di ogni lavoro risultano falsati.
const MESI = ['GENNAIO', 'FEBBRAIO', 'MARZO', 'APRILE', 'MAGGIO', 'GIUGNO', 'LUGLIO', 'AGOSTO', 'SETTEMBRE', 'OTTOBRE', 'NOVEMBRE', 'DICEMBRE'];
const MESE_RE = new RegExp(`\\b(${MESI.join('|')})\\b\\s*(\\d{4})?`);

export function competenceMonth(t) {
  if (t.category !== 'Stipendio') return null;
  const text = normText(`${t.op} ${t.details}`);
  let m = text.match(/STIPENDI DEL (\d{2})\/(\d{4})/);
  if (m) return `${m[2]}-${m[1]}`;
  m = text.match(MESE_RE);
  if (m) {
    const mm = MESI.indexOf(m[1]) + 1;
    let yy = m[2] ? Number(m[2]) : Number(t.date.slice(0, 4));
    if (!m[2] && mm > Number(t.date.slice(5, 7))) yy -= 1;
    return `${yy}-${String(mm).padStart(2, '0')}`;
  }
  return null;
}

// Data usata per mesi e fasi: per gli stipendi il mese di competenza, per tutto il resto la data contabile.
export function effDate(t) {
  const cm = competenceMonth(t);
  return cm ? `${cm}-15` : t.date;
}

export function inPeriod(t, from, to) {
  const d = effDate(t);
  return (!from || d >= from) && (!to || d <= to);
}

export const incomeType = (name) => (CATEGORIES.find((c) => c.name === name) || {}).incomeType || 'straordinaria';

// Contributo di un movimento: spesa positiva = soldi usciti, entrata positiva = soldi entrati.
export function contribution(t) {
  const kind = categoryKind(t.category, t.amount);
  if (kind === 'spesa') return { kind, value: -t.amount };
  if (kind === 'entrata') return { kind, value: t.amount, incomeType: incomeType(t.category) };
  if (kind === 'investimento') return { kind, value: -t.amount };
  return { kind, value: 0 };
}

// Ultimo mese "completo": dopo l'ultimo stipendio arrivato i mesi in fondo ai dati non hanno ancora
// lo stipendio (arriva il mese dopo) e falserebbero medie e grafici, quindi restano fuori.
export function completeUntil(txs) {
  let lastSalary = null, lastData = null;
  for (const t of txs) {
    const m = monthKey(effDate(t));
    if (!lastData || m > lastData) lastData = m;
    if (t.category === 'Stipendio' && t.amount > 0 && (!lastSalary || m > lastSalary)) lastSalary = m;
  }
  if (!lastSalary || !lastData || lastSalary >= lastData) return { until: null, excluded: [] };
  return { until: lastSalary, excluded: monthRange(lastSalary, lastData).slice(1) };
}

// Piani di accumulo: versamenti "PAC e fondi" con la stessa causale (numeri e date tolti) ripetuti almeno 3 volte.
// Le cifre isolate (date, numeri di deposito) cambiano da una rata all'altra; le sigle come "AB12" no
// e distinguono i fondi.
export const planKey = (t) => normText(`${t.op} ${t.details}`)
  .replace(/\b\d+\b/g, ' ')
  .replace(/\b(DEL|AL|ORE|N|NR|RIF|CRO|TRN|DATA|VALUTA|RATA|MESE)\b/g, ' ')
  .replace(/[^A-Z0-9 ]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 120);

export function recurringPlanKeys(txs) {
  const n = new Map();
  for (const t of txs) if (t.category === 'PAC e fondi' && t.amount < 0) n.set(planKey(t), (n.get(planKey(t)) || 0) + 1);
  return new Set([...n].filter(([, c]) => c >= 3).map(([k]) => k));
}
export const isRecurringInvestment = (t, keys) => t.category === 'PAC e fondi' && t.amount < 0 && keys.has(planKey(t));

export function summarize(txs, from, to, opts = {}) {
  const { until } = opts.ignoreIncomplete ? { until: null } : completeUntil(txs);
  const keys = opts.planKeys || recurringPlanKeys(txs);
  const sel = txs.filter((t) => inPeriod(t, from, to) && (!until || monthKey(effDate(t)) <= until));
  let work = 0, extra = 0, salary = 0, spending = 0, invested = 0, investedRecurring = 0, uncategorized = 0;
  const byCat = new Map();
  const salaryMonths = new Set();
  for (const t of sel) {
    const c = contribution(t);
    if (!t.category) uncategorized++;
    if (c.kind === 'spesa') {
      spending += c.value;
      const k = t.category || UNCATEGORIZED;
      byCat.set(k, (byCat.get(k) || 0) + c.value);
    } else if (c.kind === 'entrata') {
      if (c.incomeType === 'lavoro') work += c.value; else extra += c.value;
      if (t.category === 'Stipendio' && t.amount > 0) { salary += t.amount; salaryMonths.add(monthKey(effDate(t))); }
    } else if (c.kind === 'investimento') {
      invested += c.value;
      if (isRecurringInvestment(t, keys)) investedRecurring += c.value;
    }
  }
  // Le medie dividono per i mesi che hanno movimenti: un estratto conto mancante o una fase
  // ancora in corso non abbassano le medie con mesi vuoti.
  const months = new Set(sel.map((t) => monthKey(effDate(t)))).size;
  const income = work + extra;
  return {
    count: sel.length, months, uncategorized,
    work, extra, income, salary, salaryMonths: salaryMonths.size,
    salaryPerMonth: salaryMonths.size ? salary / salaryMonths.size : 0,
    // Retribuzione: stipendi con tredicesime e quattordicesime, compensi e rimborsi 730, spalmati sui mesi con stipendio.
    retributionPerMonth: salaryMonths.size ? work / salaryMonths.size : 0,
    spending,
    // Risparmio dal lavoro: quello che resta dello stipendio dopo le spese. Il tasso si calcola su questo,
    // così regali e aiuti di famiglia non gonfiano la percentuale.
    workSavings: work - spending,
    rate: work > 0 ? (work - spending) / work : null,
    savings: income - spending,
    invested, investedRecurring, investedOneOff: invested - investedRecurring,
    liquid: income - spending - invested,
    byCategory: [...byCat.entries()].map(([name, total]) => ({ name, total, perMonth: months ? total / months : 0 }))
      .sort((a, b) => b.total - a.total),
  };
}

export function monthlySeries(txs, from, to, opts = {}) {
  const { until } = opts.ignoreIncomplete ? { until: null } : completeUntil(txs);
  const sel = txs.filter((t) => inPeriod(t, from, to) && (!until || monthKey(effDate(t)) <= until));
  if (!sel.length) return [];
  const ms = sel.map((t) => monthKey(effDate(t))).sort();
  const months = monthRange(ms[0], ms.at(-1));
  const map = new Map(months.map((m) => [m, { month: m, work: 0, extra: 0, income: 0, spending: 0, invested: 0 }]));
  for (const t of sel) {
    const row = map.get(monthKey(effDate(t)));
    if (!row) continue;
    const c = contribution(t);
    if (c.kind === 'spesa') row.spending += c.value;
    else if (c.kind === 'entrata') { row.income += c.value; if (c.incomeType === 'lavoro') row.work += c.value; else row.extra += c.value; }
    else if (c.kind === 'investimento') row.invested += c.value;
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

// ---------- Stipendio e scatti ----------
// Gli atenei compaiono sul conto con il nome intero o con la sigla (POLITO, POLIBA…): stesso datore.
const POLYTECHNICS = { MI: 'Milano', TO: 'Torino', BA: 'Bari' };
function employerOf(t) {
  const text = normText(`${t.op} ${t.details}`);
  const poly = text.match(/\bPOLI(?:TECNICO (?:DI )?)?(MI|TO|BA)/);
  if (poly) return `Politecnico di ${POLYTECHNICS[poly[1]]}`;
  const m = text.match(/MITT\.:\s*(.+?)\s+COD/);
  let name = m ? m[1] : (t.op || 'Datore di lavoro');
  name = name.replace(/\(.*$/, '').replace(/\bSOCIETA\b.*$/, '').trim();
  for (let i = 0; i < 3; i++) name = name.replace(/\s+(S\.?P\.?A\.?|S\.?R\.?L\.?|SRLS|SNC|SAS)$/, '').trim();
  return name.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

/**
 * Stipendi per mese di competenza e per datore, con gli scatti (variazioni che durano) separati
 * dagli importi una tantum (tredicesima, arretrati, conguagli).
 */
export function salaryStats(txs, threshold = 0.008) {
  const map = new Map();
  for (const t of txs) {
    if (t.category !== 'Stipendio' || t.amount <= 0) continue;
    const month = monthKey(effDate(t));
    const emp = employerOf(t);
    const k = `${emp}|${month}`;
    const r = map.get(k) || { employer: emp, month, total: 0, extra: '', txIds: [] };
    r.total += t.amount;
    r.txIds.push(t.id);
    const txt = normText(`${t.op} ${t.details}`);
    if (/TREDICESIMA|13MA|13\^/.test(txt)) r.extra = 'tredicesima';
    if (/QUATTORDICESIMA|14MA|14\^/.test(txt)) r.extra = 'quattordicesima';
    map.set(k, r);
  }
  const rows = [...map.values()].sort((a, b) => (a.month < b.month ? -1 : 1));
  const byEmp = new Map();
  for (const r of rows) { if (!byEmp.has(r.employer)) byEmp.set(r.employer, []); byEmp.get(r.employer).push(r); }
  const events = [];
  const jobs = [];
  const rel = (a, b) => Math.abs(a - b) / b;
  for (const [employer, list] of byEmp) {
    const vals = list.map((r) => r.total);
    let i0 = 0;
    if (vals.length > 1 && vals[0] < 0.6 * vals[1]) {
      events.push({ month: list[0].month, employer, type: 'primo mese parziale', to: vals[0] });
      i0 = 1;
    }
    events.push({ month: list[i0].month, employer, type: 'inizio', to: vals[i0] });
    let level = vals[i0];
    for (let i = i0 + 1; i < vals.length; i++) {
      if (rel(vals[i], level) <= threshold) continue;
      const next = vals[i + 1];
      if (list[i].extra) {
        events.push({ month: list[i].month, employer, type: `mese con ${list[i].extra}`, from: level, to: vals[i] });
      } else if (next != null && rel(next, level) <= threshold) {
        events.push({ month: list[i].month, employer, type: 'una tantum', from: level, to: vals[i] });
      } else if (next != null && rel(next, vals[i]) <= threshold) {
        events.push({ month: list[i].month, employer, type: vals[i] > level ? 'aumento' : 'riduzione', from: level, to: vals[i] });
        level = vals[i];
      } else if (next == null) {
        events.push({ month: list[i].month, employer, type: 'ultimo mese, diverso', from: level, to: vals[i] });
      } else {
        events.push({ month: list[i].month, employer, type: 'una tantum', from: level, to: vals[i] });
      }
    }
    const sorted = vals.slice(i0).sort((a, b) => a - b);
    jobs.push({ employer, first: list[0].month, last: list.at(-1).month, months: list.length, typical: sorted[Math.floor(sorted.length / 2)], current: level });
  }
  return { rows, events: events.sort((a, b) => (a.month < b.month ? -1 : 1)), jobs: jobs.sort((a, b) => (a.first < b.first ? -1 : 1)) };
}

export const GROUPS = ['Casa', 'Essenziali', 'Discrezionali', 'Viaggi', 'Altro'];
const groupOf = (name) => (CATEGORIES.find((c) => c.name === name) || { group: 'Altro' }).group;

export function phaseStats(txs, phases) {
  const planKeys = recurringPlanKeys(txs);
  return phases
    .slice()
    .sort((a, b) => (a.start < b.start ? -1 : 1))
    .map((p) => {
      const s = summarize(txs, p.start, p.end || null, { planKeys });
      const byGroup = Object.fromEntries(GROUPS.map((g) => [g, 0]));
      for (const c of s.byCategory) byGroup[groupOf(c.name)] += c.perMonth;
      const pm = (v) => (s.months ? v / s.months : 0);
      return {
        ...p,
        ...s,
        workPerMonth: pm(s.work),
        spendingPerMonth: pm(s.spending),
        workSavingsPerMonth: pm(s.workSavings),
        recurringPerMonth: pm(s.investedRecurring),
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
// Nome leggibile di un piano: le parole che restano togliendo quelle generiche, i numeri e i trattini.
// Es. "FONDO SOTTOSCRITTO - AB12 - DEPOSITO 12345/000000000000" -> "AB12".
const GENERIC_PLAN_WORDS = /^(INVESTIMENTO|INVESTIMENTI|IN|FONDI|FONDO|COMUNI|COMUNE|SOTTOSCRITTO|SOTTOSCRIZIONE|DEPOSITO|DOSSIER|VERSAMENTO|VERSAMENTI|PIANO|PIANI|DI|ACCUMULO|PAC|ADDEBITO|AGGIUNTIVO|RATA|DEL|AL|N\.?)$/;
export function planName(t) {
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
  // Un piano si riconosce su tutto lo storico: poche rate nel periodo scelto non lo trasformano in versamenti una tantum.
  const keys = recurringPlanKeys(txs);
  const groups = new Map();
  for (const t of sel) {
    if (t.amount >= 0 || t.category !== 'PAC e fondi') continue;
    const k = planKey(t);
    const g = groups.get(k) || { key: k, items: [] };
    g.items.push(t);
    groups.set(k, g);
  }
  const plans = [...groups.values()].filter((g) => keys.has(g.key)).map((g) => {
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
  const oneOff = sel.filter((t) => t.amount < 0 && !isRecurringInvestment(t, keys))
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
    && !['manual', 'rule', 'history'].includes(t.categorySource)
    && t.category !== 'Affitto'
    && /BONIFIC|GIROCONTO|GIROFONDI|DISPOSIZIONE/.test(normText(`${t.op} ${t.details}`)))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}
