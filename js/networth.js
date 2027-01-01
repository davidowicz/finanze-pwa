// Patrimonio: conti, investimenti, TFR e fondo pensione mese per mese. Solo logica: niente schermate.
//
// Ogni voce arriva da un documento diverso, con una data sua: i saldi dagli estratti conto, il valore degli investimenti
// dai rendiconti titoli, TFR e fondo pensione dalle buste paga. A una data si usa l'ultimo dato conosciuto di ogni voce,
// e `asOf` dice a quando risale.
//
// Lo stesso euro non si conta due volte:
//  - un investimento pagato dal conto conta finché non entra in un rendiconto; un acquisto già nel rendiconto ma non ancora
//    addebitato negli estratti caricati si toglie (flussi tra conto e dossier, `flowsOf`);
//  - il TFR versato al fondo sta nel fondo, non in quello rimasto in azienda;
//  - il TFR di un lavoro finito non conta più: di solito arriva sul conto o passa a un fondo.
import './banks.js'; // definisce globalThis.FinanzeBanks (condiviso col service worker)
import { categoryKind } from './categories.js';
import { monthKey, monthRange } from './stats.js';

const { accountKey, bankOf } = globalThis.FinanzeBanks;
const DAY = 86400000;
const r2 = (v) => Math.round(v * 100) / 100 + 0;
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
export const monthEnd = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
const byDate = (k) => (a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0);

export const PARTS = [
  { id: 'conto', name: 'Conto' }, { id: 'investimenti', name: 'Investimenti' }, { id: 'altrove', name: 'Altri conti e broker' },
  { id: 'tfr', name: 'TFR in azienda' }, { id: 'fondo', name: 'Fondo pensione' },
];
export const LATER = ['tfr', 'fondo']; // non si possono spendere adesso

// ---------- Conti ----------
// Il saldo è certo agli estremi di ogni estratto; in mezzo, e dopo l'ultimo, si ricava dai movimenti.
function accountsOf(statements, txs) {
  const map = new Map();
  for (const s of Object.values(statements || {})) {
    if (s.start == null || s.end == null) continue;
    const k = accountKey(s);
    if (!map.has(k)) map.set(k, { key: k, name: k === 'intesa' ? '' : [bankOf(s).name, s.account].filter(Boolean).join(', '), list: [], txs: [] });
    map.get(k).list.push(s);
  }
  for (const t of txs) map.get(accountKey(t))?.txs.push(t);
  for (const a of map.values()) {
    a.list.sort(byDate('endDate'));
    a.txs.sort(byDate('date'));
    a.from = a.list[0].startDate;
    // Un buco tra due estratti è coperto se i movimenti presenti (per esempio dall'Excel) portano da un saldo all'altro.
    a.gaps = [];
    for (let i = 1; i < a.list.length; i++) {
      const prev = a.list[i - 1], next = a.list[i];
      if (next.startDate <= prev.endDate && Math.abs(next.start - prev.end) < 0.005) continue;
      if (Math.abs(prev.end + sum(between(a, prev.endDate, next.startDate), (t) => t.amount) - next.start) < 0.005) continue;
      a.gaps.push({ from: prev.endDate, to: next.startDate });
    }
  }
  return [...map.values()];
}
const between = (a, after, until) => a.txs.filter((t) => t.date > after && t.date <= until);
function balanceAt(a, d) {
  if (d < a.from) return null;
  const inside = a.list.find((s) => d >= s.startDate && d <= s.endDate);
  if (inside) return { value: r2(inside.end - sum(between(a, d, inside.endDate), (t) => t.amount)), asOf: d };
  const prev = a.list.filter((s) => s.endDate < d).at(-1);
  if (a.gaps.some((g) => d > g.from && d < g.to)) return { value: prev.end, asOf: prev.endDate, gap: true };
  const later = between(a, prev.endDate, d), last = later.at(-1)?.date;
  // Tra due estratti collegati dai movimenti il saldo vale fino al giorno chiesto; dopo l'ultimo, fino all'ultimo movimento.
  return { value: r2(prev.end + sum(later, (t) => t.amount)), asOf: a.list.at(-1) === prev ? last || prev.endDate : d };
}

// ---------- Investimenti ----------
// Un flusso è denaro che passa dal conto al dossier (negativo: torna indietro). bank: giorno in cui si muove il conto
// (certo se c'è il movimento, tx); dossier: giorno da cui un rendiconto lo comprende.
function flowsOf(pf, txs, events) {
  const inside = [], outside = [], used = new Set(), FAR = '9999-12-31';
  for (const mv of pf?.moves || []) {
    if (mv.link?.type === 'switch') continue;
    const tx = mv.link?.type === 'bank' ? mv.link.tx : null;
    if (tx) used.add(tx.id);
    inside.push({ amount: mv.dir === 'in' ? mv.amount : -mv.amount, bank: tx ? tx.date : mv.date, dossier: mv.date, tx: !!tx, account: tx ? accountKey(tx) : accountKey(pf.latest), isin: mv.isin });
  }
  const reports = pf?.reports || [], last = reports.at(-1);
  for (const t of txs) {
    if (used.has(t.id) || categoryKind(t.category, t.amount) !== 'investimento') continue;
    const f = { amount: -t.amount, bank: t.date, tx: true, account: accountKey(t) };
    const report = reports.find((r) => t.date >= r.periodStart && t.date <= r.periodEnd);
    // Un addebito degli ultimi giorni del trimestre può essere eseguito dopo: lo mostrerà il prossimo rendiconto.
    const late = report && report === last && t.date > addDays(last.periodEnd, -7);
    if (t.category !== 'PAC e fondi' || (report && !late)) outside.push(f);
    else inside.push({ ...f, dossier: !last ? FAR : late ? addDays(last.periodEnd, 1) : t.date });
  }
  // Capitale rimborsato (un'obbligazione scaduta): esce dal dossier ed entra nel conto.
  for (const e of Object.values(events || {})) {
    const capital = r2(sum(e.items.filter((x) => /^(capitale|rimborso)/.test(x.what)), (x) => x.amount));
    if (!capital || inside.some((f) => Math.abs(f.amount + capital) < 0.01 && Math.abs(Date.parse(f.dossier) - Date.parse(e.date)) <= 7 * DAY)) continue;
    const tx = txs.find((t) => t.amount > 0 && Math.abs(Date.parse(t.date) - Date.parse(e.date)) <= 7 * DAY && (Math.abs(t.amount - e.total) < 0.005 || Math.abs(t.amount - capital) < 0.005));
    if (tx && categoryKind(tx.category, tx.amount) === 'investimento') continue; // già tra i flussi
    inside.push({ amount: -capital, bank: tx ? tx.date : e.date, dossier: e.date, tx: !!tx, account: accountKey(tx) });
  }
  return { inside, outside };
}

// ---------- Buste paga ----------
function jobsOf(payslips) {
  const map = new Map();
  for (const p of Object.values(payslips || {})) {
    if (p.gross == null) continue;
    const k = p.employer || '';
    map.set(k, [...(map.get(k) || []), p]);
  }
  return [...map].map(([name, slips]) => {
    slips.sort(byDate('month'));
    const have = new Set(slips.filter((p) => p.kind === 'mensile').map((p) => p.month)), months = [...have].sort();
    return { name, slips, first: slips[0].month, last: slips.at(-1).month, holes: months.length ? monthRange(months[0], months.at(-1)).filter((m) => !have.has(m)) : [] };
  });
}
const toFund = (p) => (p.tfrFund || 0) + (p.pension || 0) + (p.pensionEmployer || 0);

// Valore scritto a mano (una voce di cui nessun documento dice quanto vale), con la sua data.
const typed = (values, id, d) => Object.values(values || {}).filter((v) => v.part === id && v.date <= d).sort(byDate('date')).at(-1);

/**
 * @param {object} data { txs, statements, pf (da portfolioStats), events, payslips, values (scritti a mano) }
 * @returns {null | { points, accounts, missing }} un punto per mese: { month, date, total, later, parts: { id: part } };
 *   part: { value, asOf, kind: 'saldo' | 'valore' | 'versato', … }
 */
export function netWorth({ txs = [], statements, pf, events, payslips, values }) {
  const accounts = accountsOf(statements, txs), jobs = jobsOf(payslips), reports = pf?.reports || [];
  const { inside, outside } = flowsOf(pf, txs, events);
  const tfrJobs = jobs.filter((j) => j.slips.some((p) => p.tfrCompany || p.tfrBalance)), fundSlips = jobs.flatMap((j) => j.slips).filter(toFund).sort(byDate('month'));

  const at = (d) => {
    const parts = {}, month = monthKey(d);
    const balances = accounts.map((a) => ({ ...balanceAt(a, d), name: a.name, key: a.key })).filter((b) => b.value != null);
    if (balances.length) parts.conto = { kind: 'saldo', value: r2(sum(balances, (b) => b.value)), asOf: balances.map((b) => b.asOf).sort()[0], gap: balances.some((b) => b.gap), list: balances };
    // Il conto "ha visto" un flusso se il suo saldo è a quel giorno o dopo. Senza saldo vale la data del movimento.
    const seen = (f) => { const b = balances.find((x) => x.key === f.account); return f.bank <= (b ? b.asOf : d); };
    const known = (f) => balances.some((x) => x.key === f.account);

    const report = reports.filter((r) => r.periodEnd <= d).at(-1);
    let pending = 0, unpaid = 0;
    for (const f of inside) {
      const counted = !!report && f.dossier <= report.periodEnd;
      if (!counted && f.tx && seen(f)) pending += f.amount;
      else if (counted && !seen(f) && known(f)) unpaid += f.amount;
    }
    const started = inside.some((f) => f.bank <= d && f.tx);
    if (report || started) parts.investimenti = { kind: report ? 'valore' : 'versato', value: r2((report?.total || 0) + pending - unpaid), asOf: report ? report.periodEnd : inside.filter((f) => f.tx && seen(f)).map((f) => f.bank).sort().at(-1) || d,
      pending: r2(pending), unpaid: r2(unpaid) };

    const mine = typed(values, 'altrove', d), flows = outside.filter((f) => seen(f) && (!mine || f.bank > mine.date));
    if (mine || flows.length) {
      const added = r2(sum(flows, (f) => f.amount));
      parts.altrove = { kind: mine ? 'valore' : 'versato', value: Math.max(0, r2((mine?.value || 0) + added)), asOf: mine ? mine.date : flows.map((f) => f.bank).sort().at(-1), added: mine ? added : 0, typed: mine };
    }

    // TFR: il progressivo stampato sul cedolino, se c'è, è quello vero; altrimenti si sommano le quote delle buste lette.
    const left = [], gone = [];
    for (const j of tfrJobs) {
      const slips = j.slips.filter((p) => p.month <= month);
      if (!slips.length) continue;
      const box = slips.filter((p) => p.tfrBalance != null).at(-1);
      const value = r2((box?.tfrBalance || 0) + sum(slips.filter((p) => !box || p.month > box.month), (p) => p.tfrCompany || 0));
      const next = jobs.some((x) => x !== j && x.first > j.last && x.first <= month);
      (next ? gone : left).push({ name: j.name, value, asOf: monthEnd(slips.at(-1).month), exact: !!box });
    }
    if (left.length) parts.tfr = { kind: left.every((x) => x.exact) ? 'valore' : 'versato', value: r2(sum(left, (x) => x.value)), asOf: left.map((x) => x.asOf).sort()[0], list: left };
    if (gone.some((x) => x.value > 0.5)) parts.tfr = { kind: 'valore', value: 0, asOf: d, list: [], ...parts.tfr, gone: gone.filter((x) => x.value > 0.5) };

    const fund = typed(values, 'fondo', d), paid = fundSlips.filter((p) => p.month <= month && (!fund || monthEnd(p.month) > fund.date));
    if (fund || paid.length) {
      const added = r2(sum(paid, toFund));
      parts.fondo = { kind: fund ? 'valore' : 'versato', value: r2((fund?.value || 0) + added), asOf: fund ? fund.date : monthEnd(paid.at(-1).month), lastSlip: paid.length ? paid.at(-1).month : null, added: fund ? added : 0, typed: fund };
    }
    const list = Object.entries(parts);
    return { month, date: d, parts, total: r2(sum(list, ([, p]) => p.value)), later: r2(sum(list.filter(([id]) => LATER.includes(id)), ([, p]) => p.value)),
      // Il conto si muove ogni giorno: un mese senza il suo saldo è un mese incompleto.
      partial: balances.some((b) => monthKey(b.asOf) < month) };
  };

  const notes = Object.values(values || {});
  const starts = [...accounts.map((a) => a.from), reports[0]?.periodEnd, tfrJobs.length ? monthEnd(tfrJobs.map((j) => j.first).sort()[0]) : null, fundSlips[0] && monthEnd(fundSlips[0].month)].filter(Boolean).sort();
  if (!starts.length) return null;
  const ends = [...accounts.map((a) => balanceAt(a, '9999-12-31').asOf), reports.at(-1)?.periodEnd, ...[...tfrJobs.map((j) => j.last), fundSlips.at(-1)?.month].filter(Boolean).map(monthEnd), ...notes.map((v) => v.date)].filter(Boolean).sort();
  const points = monthRange(monthKey(starts[0]), monthKey(ends.at(-1))).map((m) => at(monthEnd(m))).filter((p) => Object.keys(p.parts).length);

  // Cosa manca, con il documento che lo risolve.
  const missing = [
    ...accounts.flatMap((a) => a.gaps.map((g) => ({ type: 'estratto', name: a.name, ...g }))),
    ...(pf?.gaps || []).map((g) => ({ type: 'rendiconto', ...g })),
    ...jobs.filter((j) => j.slips.some((p) => toFund(p) || p.tfrCompany || p.tfrBalance) && j.holes.length).map((j) => ({ type: 'busta', name: j.name, months: j.holes, from: `${j.holes[0]}-01`, to: monthEnd(j.holes.at(-1)) })),
  ];
  // Spostamenti verso conti tuoi che l'app non vede: non si sa se quei soldi ci sono ancora, quindi si segnalano e basta.
  const moved = (d) => (accounts.length ? r2(-sum(txs.filter((t) => t.category === 'Trasferimenti interni' && t.date <= d), (t) => t.amount)) : 0);
  return { points, accounts, missing, moved, firstReport: reports[0]?.periodEnd || null };
}
