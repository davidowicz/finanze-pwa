// Confronto tra lavori su un anno intero. Ogni lavoro è una scheda di dati, senza niente di specifico su un'azienda:
// - "dipendente": RAL e percentuali, tasse calcolate con js/tax.js;
// - "esente": lordo senza IRPEF (assegni di ricerca, dottorati);
// - "netto": si conosce solo quello che arriva sul conto.
// I valori arrivano dall'ultima busta paga piena o dagli accrediti; quelli corretti a mano vincono.
import { employeeTax, taxYear } from './tax.js';
import { salaryStats, monthRange } from './stats.js';
import { payslipRows } from './payslip.js';

export const REGIMES = { dipendente: 'Dipendente', esente: 'Esente IRPEF (assegno, borsa)', netto: 'Conosco solo il netto' };
// Mensilità previste dai contratti nazionali, dal codice CNEL in busta paga. Per gli altri: 13, da confermare.
const MONTHS_BY_CCNL = { H011: 14 };
const TFR_RATE = 0.0691;       // 1/13,5 meno lo 0,5% che va all'INPS
export const LOCAL_TAX = 0.022; // addizionali regionale e comunale, ordine di grandezza

const near = (a, b) => Math.abs(a - b) < 0.005;
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// Dati di un datore ricavati dalle sue buste paga.
export function contractFromSlips(slips) {
  const monthly = slips.filter((p) => p.kind === 'mensile');
  if (!monthly.length) return null;
  // Senza paga base in busta, il mese tipico è la mediana dell'ultimo anno: il primo e l'ultimo mese sono spesso parziali.
  const sorted = monthly.slice(-12).map((p) => p.gross).sort((a, b) => a - b);
  const typical = sorted[Math.floor((sorted.length - 1) / 2)];
  const full = monthly.filter((p) => (p.base ? p.gross >= 0.9 * p.base : near(p.gross, typical)));
  const ref = (full.length ? full : monthly).at(-1);
  const base = ref.base || ref.gross;
  const has = (k) => slips.some((p) => p.kind === k);
  const seen = 12 + (has('tredicesima') ? 1 : 0) + (has('quattordicesima') ? 1 : 0);
  const known = MONTHS_BY_CCNL[ref.ccnl];
  const months = Math.max(seen, known || 13);
  const taxable = ref.gross - ref.inps - ref.pension;
  const regime = ref.tax === 0 && ref.gross > 1000 ? 'esente' : 'dipendente';
  // Tassato ma senza contributi: è un tirocinio, che non ha né tredicesima né TFR.
  const trainee = regime === 'dipendente' && !slips.some((p) => p.inps);
  if (trainee) return { regime, assimilated: true, months: 12, monthsSure: true, ral: Math.round(base * 12), inps: 0, pension: 0, pensionEmployer: 0, tfr: 0, local: LOCAL_TAX, withheld: null, refMonth: ref.month };
  return {
    regime, months: regime === 'esente' ? Math.max(seen, 12) : months, monthsSure: !!known || seen === 14 || regime === 'esente',
    ral: Math.round(base * (regime === 'esente' ? Math.max(seen, 12) : months)),
    inps: r4(ref.inps / ref.gross), pension: r4(ref.pension / ref.gross), pensionEmployer: r4(ref.pensionEmployer / ref.gross),
    tfr: regime === 'esente' ? 0 : TFR_RATE, local: regime === 'esente' ? 0 : LOCAL_TAX,
    withheld: taxable > 0 ? r4(ref.tax / taxable) : null, // aliquota effettiva trattenuta oggi in busta
    refMonth: ref.month,
  };
}

// Netto e valore complessivo di un anno intero.
export function yearly(c, year) {
  if (c.regime === 'netto') return { net: c.net, tfr: 0, fund: 0, total: c.net };
  const inps = c.ral * c.inps, pension = c.ral * c.pension;
  const taxable = c.ral - inps - pension;
  const t = c.regime === 'dipendente' ? employeeTax(taxable, year, c.assimilated) : { gross: 0, credit: 0, due: 0, bonus: 0 };
  const local = taxable * (c.local || 0);
  const net = c.ral - inps - pension - t.due - local + t.bonus;
  const tfr = c.ral * (c.tfr || 0), employer = c.ral * (c.pensionEmployer || 0);
  // Se in busta si trattiene più del dovuto, la differenza torna con il conguaglio o con il 730.
  const back = c.regime === 'dipendente' && c.withheld != null ? taxable * c.withheld - t.due + t.bonus : 0;
  return { ral: c.ral, inps, pension, taxable, tax: t.due, credit: t.credit, bonus: t.bonus, local, net, tfr, employer, fund: pension + employer, total: net + tfr + employer + pension, back: back > 50 ? back : 0 };
}

/**
 * @returns {{ year:number, known:boolean, jobs: Array<{key,name,first,last,source,contract,result}> }} dal più vecchio al più recente
 */
export function compareJobs({ txs, payslips, contracts = {} }, today = new Date().toISOString().slice(0, 10)) {
  const { year, known } = taxYear(Number(today.slice(0, 4)));
  const sal = salaryStats(txs);
  const rows = payslipRows(payslips, txs);
  // Buste paga di un datore → nome con cui lo stesso datore compare sul conto.
  const groups = new Map();
  for (const p of rows) { const k = p.employer || '?'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  // Più nomi se la banca o il datore hanno cambiato la descrizione del bonifico: vale il primo.
  const bankNames = (slips) => [...new Set(slips.filter((p) => p.tx).map((p) => sal.rows.find((r) => r.txIds?.includes(p.tx.id))?.employer).filter(Boolean))];
  const jobs = [];
  const taken = new Set();
  for (const [employer, slips] of groups) {
    const base = contractFromSlips(slips);
    if (!base) continue;
    const banks = bankNames(slips), bank = banks[0];
    banks.forEach((b) => taken.add(b));
    jobs.push({ key: `job:${bank || employer}`, name: bank || employer, first: slips[0].month, last: slips.at(-1).month, source: 'busta paga', base });
  }
  for (const j of sal.jobs) {
    if (taken.has(j.employer)) continue;
    let list = sal.rows.filter((r) => r.employer === j.employer);
    if (list.length > 1 && list[0].total < 0.6 * list[1].total) list = list.slice(1); // primo mese parziale
    const last = list.slice(-12);
    // I mesi senza accredito in mezzo contano: servono a non gonfiare la media di un lavoro discontinuo.
    const span = monthRange(last[0].month, last.at(-1).month).length;
    const net = last.reduce((a, r) => a + r.total, 0) / Math.max(span, last.length) * 12;
    jobs.push({ key: `job:${j.employer}`, name: j.employer, first: j.first, last: j.last, source: 'conto', base: { regime: 'netto', net: Math.round(net), months: 12, basis: Math.max(span, last.length) } });
  }
  jobs.sort((a, b) => (a.first < b.first ? -1 : 1));
  for (const [key, c] of Object.entries(contracts)) {
    if (c.offer && !c.deleted) jobs.push({ key, name: c.name, source: 'offerta', base: {} });
  }
  for (const j of jobs) {
    const o = contracts[j.key] || {};
    const { name, offer, deleted, updatedAt, ...values } = o;
    j.edited = Object.keys(values).length > 0 && !offer;
    j.name = name || j.name;
    j.contract = { ...j.base, ...values };
    // Mensilità corrette ma RAL no: la RAL segue la paga mensile letta in busta.
    if (values.months && values.ral == null && j.base.ral) j.contract.ral = Math.round(j.base.ral / j.base.months * values.months);
    if (values.months) j.contract.monthsSure = true;
    j.result = yearly(j.contract, year);
  }
  return { year, known, jobs };
}
