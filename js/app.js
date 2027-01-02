import * as db from './db.js';
import { parseIntesaWorkbook, suggestKeyword, normText } from './intesa.js';
import { parseIntesaPdf, openPdf, pdfLines, detectPdfType, INVEST_DOC_LABELS } from './intesa-pdf.js';
import { parseRendicontoTitoli, portfolioStats, parseEventiTitoli, eventKey, investIncome } from './portfolio.js';
import { netWorth, PARTS } from './networth.js';
import { driveTarget, finalName, pretty as fundName } from './docnames.js';
import { payslipPeriod, payslipTarget, isArchivedPayslip, periodFromName, payslipAmounts, payslipEmployer, employerFolder, matchesEmployer, payslipKey, payslipRows, sameSlipEmployer, certificateYear, READER, monthName, validMonth, PAYSLIP_KINDS } from './payslip.js';
import { MANAGED, stamp, maybeMisplaced, sortPlan } from './sorting.js';
import { compareJobs, REGIMES, LOCAL_TAX } from './compare.js';
import { sameGroup, driveName, isSplitwiseCsv, parseSplitwise, addGroup, mergeGroups, guessMe, reconcile, houseAndTrips, tripDates, span, proposeTrips, tripCandidates, albumUrl, longDate, upgradeGroups } from './splitwise.js';
import { allPlaces, coupleView, isPartner, nextDoc, suggestions, turnSeries, COUPLE_VERSION } from './couple.js';
import { md5 } from './md5.js';
import { readDates, dateKey, hasDates, DATES_READER } from './periodic.js';
import './banks.js'; // definisce globalThis.FinanzeBanks (anche questo condiviso)
import './expected.js'; // definisce globalThis.FinanzeExpected (condiviso col service worker)
// meta.reminders[serie]: avviso acceso o spento, quando e se ripeterlo (vedi reminderPref in expected.js); assente = l'app lo propone.
const { BANKS, OTHERS, bankOf, accountKey, accountLabel } = globalThis.FinanzeBanks;
const expectedDocs = () => globalThis.FinanzeExpected.expectedDocs(state.meta.issued);
const prefOf = (series) => globalThis.FinanzeExpected.reminderPref(state.meta.reminders, series);
const remindOn = (d, pref = prefOf(d.series)) => globalThis.FinanzeExpected.reminderDate(d, pref);
const dueDocs = () => expectedDocs().filter((d) => prefOf(d.series).on !== false && new Date().toISOString().slice(0, 10) >= remindOn(d));
const proposals = () => [...new Set(expectedDocs().map((d) => d.series))].filter((s) => prefOf(s).on === undefined);
import { CATEGORIES, UNCATEGORIZED, DEFAULT_RULES, INVEST_CATEGORIES, KIND_LABELS, categorize, categoryKind, matchesRule, addCustomCategories, removeCustomCategory, customCategories } from './categories.js';
import * as drive from './drive.js';
import { accessButton, approval, closePanel, forgetApproval, needsApproval, openPanel, panelData, panelPass, refreshApproval } from './approval.js';
import { AREAS, CODES, STEPS, allowLog, canLog, errorCode, logChoice, logError, logList, logSteps, startLog } from './log.js';
import { CLIENT_ID, APP_VERSION, PROJECT_NUMBER, PICKER_KEY } from './config.js';
import { META_KEYS, STATE_VERSION, pack, unpack, merge, trustedBase, wrap, canon } from './sync.js';
import { summarize, monthlySeries, phaseStats, dataBounds, GROUPS, monthKey, monthRange, investStats, investCandidates, planName, salaryStats, completeUntil, inPeriod, effDate } from './stats.js';
import { recurring, knownBalances, forecast, forecastKey, freeze, replay, review, pastLine } from './recurring.js';
import { lineChart, barChart, hBarChart, euro, plainEuro, monthLabel } from './charts.js';
import { isHidden, setHidden, onHiddenChange, hush, refreshTexts, setWhole, getWhole, within, percent, DOTS } from './hidden.js';
import { h, icon, tile, categoryLook, title, card, big, field, link, source, legend, bar, splitBar, notice, row, toggle, signed, sPct, scene } from './ui.js';

const APP_ID = 'finanze-pwa';
const state = {
  txs: [], rules: [], phases: [], meta: {},
  view: 'home', arg: '', period: null,
  filter: { q: '', category: '', only: '' }, // only: '' | uncat | entrata | spesa | investimento
  listLimit: 150, selected: null, // movimento aperto nel pannello a destra (computer)
  docKind: '', docAll: false, sorting: false, open: new Set(),
};

const $ = (sel) => document.querySelector(sel);
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const fmtDate = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const isWide = () => window.matchMedia('(min-width: 960px)').matches; // da qui in su: menu a sinistra e più colonne
const COLORS = { income: 'var(--k-risparmi)', spend: 'var(--k-spend)', invest: 'var(--k-investimenti)', extra: 'var(--k-extra)' };

function toast(msg) {
  const t = $('#toast');
  t.textContent = hush(msg);
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- Dati ----------
async function load() {
  const own = await db.getMeta('customCategories', []);
  for (const c of customCategories()) removeCustomCategory(c.name);
  addCustomCategories(own);
  [state.txs, state.rules, state.phases] = await Promise.all([db.getAll('tx'), db.getAll('rules'), db.getAll('phases')]);
  state.rules.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  state.meta = {
    imports: await db.getMeta('imports', []),
    historyCutoff: await db.getMeta('historyCutoff', null),
    statements: await db.getMeta('statements', {}),
    drive: await db.getMeta('drive', { clientId: '', folder: '', files: {}, lastSync: null }),
    portfolio: await db.getMeta('portfolio', {}),
    events: await db.getMeta('events', {}), // cedole e plusvalenze accreditate
    payslips: await db.getMeta('payslips', {}),
    contracts: await db.getMeta('contracts', {}),
    forecasts: await db.getMeta('forecasts', {}), // previsioni già mostrate, com'erano: 'data prevista|ultimo dato'
    values: await db.getMeta('values', {}), // quanto vale una voce del patrimonio, scritto a mano: 'voce|data'
    notify: await db.getMeta('notify', {}),
    issued: await db.getMeta('issued', {}), // data di emissione e periodo di ogni documento letto
    reminders: await db.getMeta('reminders', {}),
    splitwise: await db.getMeta('splitwise', { me: '', count: true, groups: [] }),
    ui: await db.getMeta('ui', {}), // sezioni: ordine e quali sono spente
    couple: await db.getMeta('couple', {}), // spese in coppia, parte privata: vedi couple.js
    coupleDoc: await db.getMeta('coupleDoc', null), // ultima copia del file in comune, solo su questo dispositivo
    sync: await db.getMeta('syncInfo', {}), // { account, email, at, dirty }: vale solo per questo dispositivo
    beforeSync: (await db.getMeta('beforeSync', null))?.exportedAt || null,
  };
  if (upgradeGroups(state.meta.splitwise.groups)) await db.setMeta('splitwise', state.meta.splitwise);
}

// Restituisce quanti movimenti hanno davvero cambiato categoria. Gli storni passano prima dalle regole e poi prendono
// la categoria del pagamento: si confronta solo il risultato finale, altrimenti risulterebbero cambiati ogni volta.
async function recategorizeAll() {
  const before = new Map(state.txs.map((t) => [t, [t.category, t.categorySource]]));
  for (const t of state.txs) Object.assign(t, categorize(t, state.rules));
  applyRefunds();
  const changed = state.txs.filter((t) => t.category !== before.get(t)[0] || t.categorySource !== before.get(t)[1]);
  if (changed.length) await db.putMany('tx', changed);
  return changed.filter((t) => t.category !== before.get(t)[0]).length;
}

// ---------- Periodo: si sceglie una volta e vale in tutta l'app ----------
const phasesSorted = () => state.phases.slice().sort((a, b) => (a.start < b.start ? -1 : 1));
function years() {
  const b = dataBounds(state.txs), out = [];
  if (b) for (let y = Number(b.min.slice(0, 4)); y <= Number(b.max.slice(0, 4)); y++) out.push(y);
  return out;
}
// All'avvio l'anno più recente che ha almeno un mese completo.
function defaultPeriod() {
  const b = dataBounds(state.txs);
  if (!b) return 'all';
  return `y:${(completeUntil(state.txs).until || b.max).slice(0, 4)}`;
}
function periodRange(p = state.period) {
  const b = dataBounds(state.txs);
  if (!b || !p || p === 'all') return {};
  if (p === '12m') {
    const d = new Date(b.max);
    d.setMonth(d.getMonth() - 11);
    return { from: `${monthKey(d.toISOString().slice(0, 10))}-01`, to: b.max };
  }
  if (p.startsWith('y:')) { const y = p.slice(2); return { from: `${y}-01-01`, to: `${y}-12-31` }; }
  if (p.startsWith('p:')) { const ph = state.phases.find((x) => x.id === p.slice(2)); if (ph) return { from: ph.start, to: ph.end || null }; }
  return {};
}
function periodLabel(p = state.period) {
  if (p?.startsWith('y:')) return p.slice(2);
  if (p?.startsWith('p:')) return state.phases.find((x) => x.id === p.slice(2))?.name || 'Tutto';
  return p === '12m' ? '12 mesi' : 'Tutto';
}
// Da mettere in una frase: "Risparmiato nel 2026".
function inThePeriod(p = state.period) {
  if (p?.startsWith('y:')) return `nel ${p.slice(2)}`;
  if (p?.startsWith('p:')) return `in “${periodLabel(p)}”`;
  return p === '12m' ? 'negli ultimi 12 mesi' : 'da sempre';
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Periodo accanto dello stesso tipo: l'anno prima o dopo, la fase prima o dopo.
function nextTo(step, p = state.period) {
  const list = p?.startsWith('y:') ? years().map((y) => `y:${y}`) : p?.startsWith('p:') ? phasesSorted().map((x) => `p:${x.id}`) : [];
  const i = list.indexOf(p);
  return i < 0 ? null : list[i + step] || null;
}
function setPeriod(p) { state.period = p; state.listLimit = 150; render(); }

function periodPill() {
  const prev = nextTo(-1), next = nextTo(1), steps = /^[yp]:/.test(state.period || '');
  const arrow = (name, label, to) => h('button', { class: 'pill-arrow', 'aria-label': label, disabled: !to, onclick: () => setPeriod(to) }, icon(name, 18));
  return h('div', { class: 'pill period' },
    steps ? arrow('left', 'Periodo precedente', prev) : null,
    h('button', { class: `pill-label ${steps ? '' : 'alone'}`, 'aria-label': `Periodo: ${periodLabel()}. Cambia`, onclick: periodSheet }, h('span', {}, periodLabel()), steps ? null : icon('down', 16)),
    steps ? arrow('right', 'Periodo successivo', next) : null);
}

function periodSheet() {
  const opt = (value, label, sub) => h('button', { class: `choice ${state.period === value ? 'on' : ''}`, 'aria-pressed': String(state.period === value), onclick: () => { closeDialog(); setPeriod(value); } },
    h('span', {}, label, sub ? h('span', { class: 'muted small block' }, sub) : null), state.period === value ? icon('check', 20) : null);
  const phases = phasesSorted();
  openSheet('Che periodo vuoi vedere?', h('div', { class: 'choices' },
    h('div', { class: 'choice-grid' }, ...years().reverse().map((y) => opt(`y:${y}`, String(y)))),
    opt('12m', 'Ultimi 12 mesi'), opt('all', 'Tutto lo storico'),
    phases.length ? h('h3', { class: 'subhead' }, 'Le tue fasi') : null,
    ...phases.map((p) => opt(`p:${p.id}`, p.name, `${fmtDate(p.start)} – ${p.end ? fmtDate(p.end) : 'in corso'}`))));
}

function phaseBands() {
  return phasesSorted().map((p) => ({ start: p.start, end: p.end || '9999-12-31', label: p.name }));
}

// ---------- Spese divise (Splitwise) ----------
// Riconciliazione con i movimenti del conto. state.stat sono i movimenti usati nei totali: con la tua quota
// delle spese divise e senza i pareggi. I movimenti salvati non cambiano.
function refreshSplit() {
  const sw = state.meta.splitwise, groups = sw.me ? sw.groups : [];
  state.split = groups.length ? reconcile(state.txs, groups, sw.me) : null;
  state.pair = hasCouple() ? coupleView({ book: state.meta.couple, doc: state.meta.coupleDoc, txs: state.txs, groups, me: sw.me, rec: state.split, nameOf: txName }) : null;
  const shared = state.pair?.groups || [];
  state.taken = new Set(state.split?.links.keys() || []); // già divisi su Splitwise
  if (shared.length) state.split = reconcile(state.txs, [...groups, ...shared], sw.me);
  state.stat = !state.split ? state.txs : sw.count !== false || !groups.length ? state.split.txs : shared.length ? reconcile(state.txs, shared, '').txs : state.txs;
}
const splitData = () => state.split || { txs: state.txs, items: [], links: new Map() };

// Conti usati da più riquadri della stessa schermata: si fanno una volta per ogni disegno.
const memo = (key, fn) => { if (!state.cache.has(key)) state.cache.set(key, fn()); return state.cache.get(key); };
const totals = () => memo('totals', () => { const { from, to } = periodRange(); return summarize(state.stat, from, to); });
const series = () => memo('series', () => { const { from, to } = periodRange(); return monthlySeries(state.stat, from, to); });
const homeAndTrips = () => memo('places', () => { const { from, to } = periodRange(); return houseAndTrips(splitData(), from, to); });
const portfolio = () => memo('portfolio', () => portfolioStats(state.meta.portfolio, state.txs, income()));
const income = () => memo('income', () => investIncome(state.meta.events, state.txs));
const worth = () => memo('worth', () => netWorth({ txs: state.txs, statements: state.meta.statements, pf: portfolio(), events: state.meta.events, payslips: state.meta.payslips, values: state.meta.values }));
const slips = () => memo('slips', () => { const { from, to } = periodRange(); return payslipsIn(from, to); });
const uncategorized = () => memo('uncat', () => state.stat.filter((t) => !t.category && !t.virtual));
// Ricorrenze e previsione guardano tutto lo storico del conto, non il periodo scelto.
const balances = () => memo('balances', () => knownBalances(state.meta.statements, state.txs));
const repeats = () => memo('repeats', () => {
  const ends = {};
  for (const t of state.txs) { const k = accountKey(t); if (!ends[k] || t.date > ends[k]) ends[k] = t.date; }
  for (const [k, b] of Object.entries(balances())) if (!ends[k] || b.date > ends[k]) ends[k] = b.date;
  const choices = state.meta.ui.recurring;
  return recurring(state.txs, ends, choices, state.pair ? turnSeries(state.pair, state.txs, ends, choices) : []);
});
const outlook = () => memo('outlook', () => forecast({ txs: state.txs, series: repeats(), balances: balances(), slips: payslipsIn(), today: new Date().toISOString().slice(0, 10) }));
// Previsioni salvate più, per i trimestri di prima, quelle rifatte con i dati di allora (una salvata vale di più).
let replayed = {}; // rifarle costa: si riusano finché non cambiano movimenti, estratti o scelte
const allForecasts = () => memo('forecasts', () => {
  const key = [state.txs.length, Object.keys(state.meta.statements || {}).join(), JSON.stringify(state.meta.ui.recurring || {}), state.txs.reduce((a, t) => a + (t.category || '').length, 0)].join('#');
  if (replayed.key !== key) replayed = { key, list: replay({ txs: state.txs, statements: state.meta.statements, balances: balances(), choices: state.meta.ui.recurring }) };
  const saved = Object.values(state.meta.forecasts || {}), days = new Set(saved.map((f) => f.until));
  return [...saved, ...replayed.list.filter((f) => !days.has(f.until))];
});
// La previsione appena mostrata si salva. Finché i dati sono gli stessi si aggiorna (per esempio se correggi una voce);
// con un documento nuovo ha un'altra chiave e questa non si tocca più.
function keepForecast() {
  const f = state.cache.get('outlook');
  if (!f || f.short || state.busy || (state.meta.sync.account && !state.meta.sync.at)) return; // prima che arrivino i dati da Drive sarebbe falsata
  const key = forecastKey(f), next = freeze(f, f.accounts), { updatedAt, ...old } = state.meta.forecasts[key] || {};
  if (canon(old) === canon(next)) return;
  state.meta.forecasts = { ...state.meta.forecasts, [key]: { ...next, updatedAt: new Date().toISOString() } };
  db.setMeta('forecasts', state.meta.forecasts).catch(() => {});
}
const toCheck = () => memo('check', () => investCandidates(state.txs));

// ---------- Importi nascosti: percentuali ----------
// Con gli importi nascosti ogni pagina li scrive in percentuale di un totale, detto in alto: { value, text }.
// Le sezioni lo dichiarano con whole() in SECTIONS; senza, euro() scrive i pallini.
function useWhole(w) { state.whole = w || null; setWhole(w?.value || 0); }
const earnedWhole = () => { const s = totals(); return s.work > 0 ? { value: s.work, text: `quanto hai guadagnato ${inThePeriod()}`, of: 'di quello che hai guadagnato' } : { value: s.spending, text: `quanto hai speso ${inThePeriod()}`, of: 'di quello che hai speso' }; };
const monthWhole = () => { const s = totals(), w = earnedWhole(); return { value: w.value / (s.months || 1), text: `${s.work > 0 ? 'quanto guadagni' : 'quanto spendi'} in media in un mese` }; };
// Un importo rispetto a un totale diverso da quello della pagina: il testo accanto deve dire quale.
const share = (v, all, digits) => within(all, () => euro(v, digits));
const change = (v, from) => (from > 0 ? sPct(v / from) : `${DOTS} €`);

// ---------- Sezioni ----------
// Ogni sezione risponde a una domanda. Per aggiungerne una basta una riga qui: compare da sola nel menu, nella
// pagina Sezioni e, con brief(), tra i riquadri della Home. brief: { value, sub, line? }; line è il testo in Sezioni.
const SECTIONS = [
  { id: 'patrimonio', name: 'Patrimonio', about: 'Quanto hai in tutto, tra conto, investimenti, TFR e fondo pensione', draw: renderWorth, whole: () => { const { last } = worthIn(); return last && { value: last.total, text: `il tuo patrimonio a ${monthName(last.month)}` }; },
    brief: () => { const { last, first } = worthIn(); if (last && isHidden()) { const v = first === last ? `${DOTS} €` : change(last.total - first.total, first.total); return { value: v, sub: first === last ? `a ${monthLabel(last.month)}` : `da ${monthLabel(first.month)}`, line: first === last ? 'Un solo mese di dati' : `${v} da ${monthLabel(first.month)}` }; } return last ? { value: euro(last.total), sub: `a ${monthLabel(last.month)}`, line: `${euro(last.total)} a ${monthLabel(last.month)}` } : { value: '–', sub: 'nessun saldo', line: 'Serve almeno un estratto conto' }; } },
  { id: 'risparmi', name: 'Risparmi', about: 'Quanto ti resta, e in quale fase della vita hai risparmiato di più', draw: renderSavings, inHome: false, whole: earnedWhole,
    brief: () => { const s = totals(); return { value: pct(s.rate), sub: isHidden() ? 'di quello che hai guadagnato' : `${euro(s.workSavings / (s.months || 1))} al mese`, line: s.rate == null ? 'Nessuno stipendio nel periodo' : `${pct(s.rate)} ${inThePeriod()}` }; } },
  { id: 'casa', name: 'Casa', about: 'Quanto ti costa vivere qui ogni mese', draw: renderHouse, whole: () => ({ value: homeAndTrips().house.total, text: `quanto hai speso per la casa ${inThePeriod()}` }),
    brief: () => { const { house } = homeAndTrips(); if (isHidden() && house.months) return ofEarned(house.total); const pm = euro(house.total / (house.months || 1)); return { value: euro(house.total), sub: house.months ? `${pm} al mese` : 'nessuna spesa', line: house.months ? `${pm} al mese` : 'Nessuna spesa nel periodo' }; } },
  { id: 'viaggi', name: 'Viaggi', about: 'Quanto è costato ogni viaggio, e per cosa', draw: renderTrips, whole: () => ({ value: homeAndTrips().trips.total, text: `quanto hai speso in viaggi ${inThePeriod()}` }),
    brief: () => { const { trips } = homeAndTrips(); if (isHidden() && trips.total > 0.5) return ofEarned(trips.total); const n = trips.list.length ? plural(trips.list.length, 'viaggio', 'viaggi') : trips.other > 0.5 ? 'dal conto' : 'nessun viaggio'; return { value: euro(trips.total), sub: n, line: `${cap(n)} ${inThePeriod()}` }; } },
  { id: 'lavoro', name: 'Lavoro', about: 'Quanto guadagni davvero, e quanto vale un altro lavoro', draw: renderWork, whole: () => ({ value: sumOf(slips(), 'gross') || totals().work }),
    brief: () => { const n = earned(), gross = sumOf(slips(), 'gross'); if (isHidden()) return gross ? { value: share(sumOf(slips(), 'net'), gross), sub: 'del lordo arriva a te', line: 'Buste paga e confronto tra lavori' } : { ...ofEarned(n.value), line: 'Buste paga e confronto tra lavori' }; return { value: euro(n.value), sub: n.sub, line: 'Buste paga e confronto tra lavori' }; } },
  { id: 'investimenti', name: 'Investimenti', about: 'Quanto valgono, e quanto hai guadagnato', draw: renderInvest, whole: () => { const pf = portfolio(), { from, to } = periodRange(); return pf ? { value: pf.paid, text: `quanto hai versato fino al ${longDate(pf.latest.periodEnd)}` } : { value: investStats(state.txs, from, to).net, text: `quanto hai versato ${inThePeriod()}` }; },
    brief: () => { const pf = portfolio(); if (isHidden()) { if (pf) return { value: sPct(pf.gainPct), sub: 'sul versato', line: `${sPct(pf.gainPct)} sul versato` }; const { from, to } = periodRange(); return ofEarned(investStats(state.txs, from, to).net, 'versati, '); } if (pf) return { value: euro(pf.value), sub: `${sPct(pf.gainPct)} sul versato`, line: `${euro(pf.value)}, ${sPct(pf.gainPct)} sul versato` };
      const net = investStats(state.txs).net; return { value: euro(net), sub: 'versati finora', line: `${euro(net)} versati finora` }; } },
  { id: 'ricorrenti', name: 'Ricorrenti', about: 'Abbonamenti e spese fisse, e quanto ti resta a fine mese', draw: renderRecurring, period: false, whole: monthWhole,
    brief: () => { const f = outlook(), fixed = fixedCosts(), n = plural(fixed.length, 'uscita fissa', 'uscite fisse'); if (isHidden()) { const v = share(-perMonth(fixed), monthWhole().value); return { value: v, sub: `di quello che ${totals().work > 0 ? 'guadagni' : 'spendi'}, ${n}`, line: `${cap(n)}: ${v} ${earnedWhole().of}` }; }
      return f && !f.short ? { value: `≈ ${euro(tens(f.end))}`, sub: `previsti il ${shortDay(f.until)}`, line: `Circa ${euro(tens(f.end))} il ${shortDay(f.until)}` } : { value: euro(-perMonth(fixed)), sub: 'fissi al mese', line: cap(n) }; } },
  // Estensione facoltativa: compare da sola quando c'è uno spazio di coppia, altrimenti si aggiunge da Sezioni.
  { id: 'coppia', name: 'Coppia', about: 'Le case e i viaggi che dividi con un\'altra persona, e chi deve quanto', draw: renderCouple, period: false, optional: () => hasCouple(), whole: () => state.pair && { value: pairSpent(), text: 'tutte le spese divise' },
    brief: () => { if (!state.pair) return { value: '–', sub: 'da impostare', line: 'Aggiungi la persona con cui dividi le spese' }; const v = Math.abs(state.pair.balance), text = share(v, pairSpent()); return { value: text, sub: isHidden() && v >= 0.5 ? `delle spese divise, ${balanceText()}` : balanceText(), line: v < 0.5 ? 'Siete in pari' : `${balanceText(true)} ${isHidden() ? `il ${text} delle spese divise` : text}` }; } },
];
const ofEarned = (v, lead = '') => { const w = earnedWhole(), text = share(v, w.value); return { value: text, sub: `${lead}${w.of}`, line: `${text} ${w.of}` }; };
const pairSpent = () => state.pair.items.filter((x) => !x.kind).reduce((a, x) => a + x.amount, 0);
const sectionById = (id) => SECTIONS.find((s) => s.id === id);
// Ordine e sezioni spente stanno in meta.ui; una sezione nuova, che lì non c'è, va in fondo accesa.
function sectionOrder() {
  const order = state.meta.ui.order || [];
  const pos = (s) => { const i = order.indexOf(s.id); return i < 0 ? order.length + SECTIONS.indexOf(s) : i; };
  return SECTIONS.slice().sort((a, b) => pos(a) - pos(b));
}
const isOn = (s) => !(state.meta.ui.off || []).includes(s.id) && (!s.optional || s.optional() || (state.meta.ui.on || []).includes(s.id));
const activeSections = () => sectionOrder().filter(isOn);
async function saveUi(change) {
  state.meta.ui = { ...state.meta.ui, ...change, updatedAt: new Date().toISOString() };
  await db.setMeta('ui', state.meta.ui);
  render();
}
const setSection = (s, on) => saveUi({ ...(s.optional ? { on: [...(state.meta.ui.on || []).filter((x) => x !== s.id), ...(on ? [s.id] : [])] } : {}), off: on ? (state.meta.ui.off || []).filter((x) => x !== s.id) : [...(state.meta.ui.off || []), s.id] });
function moveSection(s, step) {
  const ids = sectionOrder().map((x) => x.id), i = ids.indexOf(s.id), j = i + step;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  saveUi({ order: ids });
}

// ---------- Navigazione ----------
const CORE = [{ id: 'home', name: 'Home', icon: 'home' }, { id: 'movimenti', name: 'Movimenti', icon: 'list' }, { id: 'sezioni', name: 'Sezioni', icon: 'grid' }, { id: 'documenti', name: 'Documenti', icon: 'doc' }];
const VIEWS = { home: renderHome, movimenti: renderList, sezioni: renderSections, documenti: renderDocs, impostazioni: renderSettings, pannello: renderPanel };
// Indirizzi delle versioni precedenti: scorciatoie, notifiche e start_url del manifest continuano a funzionare.
const OLD = { overview: 'home', phases: 'risparmi', invest: 'investimenti', list: 'movimenti', data: 'documenti', import: 'documenti', rules: 'impostazioni' };
const routeOf = (view, arg) => (arg ? `${view}/${encodeURIComponent(arg)}` : view);
const currentRoute = () => routeOf(state.view, state.arg);
const depth = (route) => (route === 'home' ? 0 : route.includes('/') || route === 'pannello' ? 3 : ['movimenti', 'sezioni', 'documenti'].includes(route) ? 1 : 2);
const scrolls = new Map();

function parseRoute(text) {
  const [raw, arg = ''] = text.split('/');
  const view = OLD[raw] || raw;
  if (!VIEWS[view] && !sectionById(view)) return { view: 'home', arg: '' };
  let id = '';
  try { id = decodeURIComponent(arg); } catch { /* indirizzo scritto male: si apre la pagina senza dettaglio */ }
  return { view, arg: id };
}

// Il tasto Indietro torna alla schermata da cui sei arrivato e, dalla Home, chiude l'app. Passando tra schermate dello
// stesso livello la cronologia non cresce.
function go(route) {
  const from = currentRoute();
  if (route !== from) {
    scrolls.set(from, window.scrollY);
    const trail = history.state?.trail || [from], at = trail.lastIndexOf(route, trail.length - 2);
    if (at >= 0 && trail.length > 1) history.go(at - trail.length + 1);
    else if (depth(route) > depth(from)) history.pushState({ trail: [...trail, route] }, '', `#${route}`);
    else history.replaceState({ trail: [...trail.slice(0, -1), route] }, '', `#${route}`);
  }
  show(route, 0);
}
function show(route, top) {
  const before = state.view;
  Object.assign(state, parseRoute(route));
  if (before !== state.view) {
    state.sorting = false;
    if (state.view === 'documenti') { state.docKind = ''; state.docAll = false; if (!state.pendingUploads?.length) state.report = null; }
  }
  render();
  window.scrollTo(0, top);
  $('#main').focus({ preventScroll: true });
}
function goBack(fallback) { if ((history.state?.trail || []).length > 1) history.back(); else go(fallback); }

const toList = (filter = {}) => { state.filter = { q: '', category: '', only: '', ...filter }; state.listLimit = 150; go('movimenti'); };
const toCategory = (name) => toList(name === UNCATEGORIZED ? { only: 'uncat' } : { category: name });
const toSettings = (id) => { state.open.add(id); go('impostazioni'); requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' })); };
// Due bottoni distinti. Home (e menu sul computer): i dati dell'app, salvati su Drive e uniti a quelli degli altri
// dispositivi, e la versione dell'app. Documenti: i file nella cartella di Drive.
const idle = () => { if (state.busy) toast('Sto ancora lavorando sui documenti: riprova tra poco.'); return !state.busy; };
async function syncData() {
  if (!idle()) return;
  const newer = newerVersion(), ok = await signIn(), v = await newer; // l'accesso non aspetta: la finestra di Google vuole il tocco appena fatto
  if (v && !$('#dialog').open) {
    if (state.pendingUploads?.length) { toast(`C'è la versione ${v}: finisci di salvare i documenti, poi riapri l'app.`); return; }
    toast(`Passo alla versione ${v}…`);
    await navigator.serviceWorker?.getRegistration().then((x) => x?.update()).catch(() => {});
    location.reload();
  } else if (ok && !state.justBack) toast(v === 0 ? 'Dati salvati su Drive, app già aggiornata.' : 'Dati salvati su Drive.');
}
async function syncDocs() {
  if (!idle()) return;
  if (state.meta.sync.account) {
    try { await checkAccount(await driveAccess(state.meta.drive.sort !== false || !!coupleFile())); } catch (err) { logError('collega', err); toast(`Drive: ${err.message || err}`); return; }
  } else if (!await signIn()) return;
  if (!await ready()) return;
  if (state.view !== 'documenti') go('documenti');
  await working(syncDrive); // quello che ha letto parte da solo per gli altri dispositivi (dataChanged)
}
// Numero della versione pubblicata se è più nuova di quella aperta, 0 se non lo è, null se non si riesce a saperlo.
async function newerVersion() {
  try {
    const text = await (await fetch('./js/config.js', { cache: 'no-store' })).text(), v = Number(text.match(/APP_VERSION = (\d+)/)?.[1]);
    return v > APP_VERSION ? v : v ? 0 : null;
  } catch { return null; }
}

function lastSyncText() {
  if (state.meta.sync.account && state.meta.sync.dirty) return 'Modifiche da sincronizzare';
  return whenText(state.meta.sync.at);
}
function whenText(last) {
  if (!last) return '';
  return last.slice(0, 10) === new Date().toISOString().slice(0, 10) ? `Aggiornato alle ${new Date(last).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}` : `Aggiornato il ${longDate(last.slice(0, 10)).replace(/ \d{4}$/, '')}`;
}

// Menu: a sinistra sul computer, in basso sul telefono.
function renderMenus() {
  const inSection = !!sectionById(state.view);
  const todo = uncategorized().length;
  const item = (id, name, lead, badge, act = () => go(id)) => h('button', { class: `side-item ${state.view === id ? 'on' : ''}`, 'aria-current': state.view === id ? 'page' : null, onclick: act }, h('span', { class: 'side-icon' }, lead), h('span', { class: 'side-name' }, name), badge || null);
  const when = lastSyncText() || 'Sincronizza';
  $('#side').replaceChildren(
    h('span', { class: 'logo' }, 'Finanze'),
    h('nav', { 'aria-label': 'Principale' },
      ...CORE.filter((c) => c.id !== 'sezioni').map((c) => item(c.id, c.name, icon(c.icon), c.id === 'movimenti' && todo ? h('span', { class: 'badge' }, String(todo)) : null)),
      h('span', { class: 'side-title' }, 'Sezioni'),
      ...activeSections().map((s) => item(s.id, s.name, tile(s.id, s.id, 'sm')))),
    item('sezioni', 'Gestisci sezioni', icon('plus', 20)),
    h('span', { class: 'side-space' }),
    item('', when, icon('sync', 20), null, syncData),
    item('impostazioni', 'Impostazioni', icon('settings', 20)));
  $('#tabs').replaceChildren(...CORE.map((c) => {
    const on = state.view === c.id || (c.id === 'sezioni' && inSection);
    return h('button', { class: `tab ${on ? 'on' : ''}`, 'aria-current': on ? 'page' : null, onclick: () => go(c.id) },
      h('span', { class: 'tab-icon' }, icon(c.icon), c.id === 'movimenti' && todo ? h('span', { class: 'dot', role: 'img', 'aria-label': `${todo} da sistemare` }) : null), c.name);
  }));
}

function header(name, { back, period = true, actions = [] } = {}) {
  const eye = state.txs.length && (sectionById(state.view) || ['home', 'movimenti', 'sezioni'].includes(state.view)) && !state.sorting; // le altre pagine non hanno importi da coprire
  const head = h('header', { class: 'head' },
    back ? h('button', { class: 'icon-btn back', 'aria-label': 'Indietro', onclick: () => goBack(back) }, icon('left')) : null,
    h('h1', {}, name),
    period && state.txs.length ? periodPill() : null, eye ? eyeButton() : null, ...actions);
  if (eye && isHidden() && getWhole() && state.whole?.text) { const out = new DocumentFragment(); out.append(head, h('p', { class: 'muted small whole-note' }, `100% = ${state.whole.text}`)); return out; }
  return head;
}


// L'occhio sta in testa a ogni pagina e vale per tutta l'app, su questo dispositivo (js/hidden.js).
function eyeButton() {
  const label = isHidden() ? 'Mostra gli importi' : 'Nascondi gli importi';
  return h('button', { class: 'icon-btn eye', 'aria-label': label, title: label, onclick: () => {
    setHidden(!isHidden());
    $('#toast').classList.remove('show'); // un messaggio ancora aperto può contenere un importo
    redrawAmounts();
    $('.eye')?.focus({ preventScroll: true });
  } }, icon(isHidden() ? 'eye-off' : 'eye'));
}
// Ridisegna lasciando la pagina dov'era, con le stesse voci aperte.
function redrawAmounts() {
  const y = window.scrollY, details = () => [...document.querySelectorAll('#main details')], open = details().map((d) => d.open);
  const main = $('#main'); main.style.minHeight = `${main.offsetHeight}px`; // i grafici dentro le voci riaperte arrivano un attimo dopo: intanto la pagina non si accorcia
  if (state.report) refreshTexts(state.report);
  render();
  const now = details();
  if (now.length === open.length) now.forEach((d, i) => { if (d.open !== open[i]) d.open = open[i]; });
  window.scrollTo(0, y);
  setTimeout(() => { main.style.minHeight = ''; }, 300);
}

// ---------- Disegno ----------
function render() {
  document.body.classList.toggle('hidden-amounts', isHidden());
  refreshSplit();
  state.cache = new Map();
  state.period = state.period || (state.txs.length ? defaultPeriod() : null);
  state.after = [];
  renderMenus();
  const main = $('#main');
  main.replaceChildren();
  main.className = `view-${state.view}`;
  document.body.classList.toggle('welcome', isNew() && state.view === 'home'); // solo l'accesso, senza menu
  const section = sectionById(state.view);
  useWhole(!isHidden() ? null : section ? section.whole?.() : { home: earnedWhole, sezioni: earnedWhole, movimenti: monthWhole }[state.view]?.());
  document.title = section ? `${section.name}, Finanze` : state.view === 'home' ? 'Finanze' : `${CORE.find((c) => c.id === state.view)?.name || (state.view === 'pannello' ? 'Log' : 'Impostazioni')}, Finanze`;
  if (section) {
    if (state.arg && section.id === 'viaggi') renderTrip(main);
    else if (state.arg && section.id === 'coppia') renderPlace(main);
    else { main.append(header(section.name, { back: 'sezioni', period: section.period !== false })); if (state.txs.length || ['viaggi', 'coppia'].includes(section.id)) section.draw(main); else emptyState(main); }
  } else VIEWS[state.view](main);
  logNotice(main);
  // I grafici si disegnano quando i riquadri hanno una larghezza.
  const after = state.after; state.after = null;
  after.forEach((f) => f());
  keepForecast();
  const m = state.meta;
  logSteps({ entra: approval()?.status === 'ok', drive: m.sync.account, cartella: m.sync.account && m.drive.folder, banca: m.ui.bank, documenti: state.txs.length || Object.keys(m.portfolio).length || Object.keys(m.payslips).length });
}
const onMount = (fn) => (state.after ? state.after.push(fn) : requestAnimationFrame(fn));
function chart(draw) { const box = h('div', { class: 'chart' }), all = getWhole(); onMount(() => within(all, () => draw(box))); return box; }

// ---------- Primo accesso ----------
// Chi non ha ancora né dati né account: vede solo il benvenuto.
const isNew = () => !state.txs.length && !state.meta.sync.account;
// Le app come Instagram e Facebook aprono i link in una loro finestra, dove Google rifiuta l'accesso.
const IN_APP = /; wv\)|FBAN|FBAV|Instagram/.test(navigator.userAgent);
const privacyLink = () => h('a', { class: 'link', href: 'privacy.html' }, 'Privacy e condizioni');

function emptyState(main) { if (isNew()) welcome(main); else firstSteps(main); }

function welcome(main) {
  if (navigator.onLine) drive.loadGis().catch(() => {}); // già pronto al tocco: su alcuni browser, se si aspetta, la finestra di Google viene bloccata
  const point = (ic, color, name, sub) => h('div', { class: 'row' }, tile(ic, color), h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, name), h('span', { class: 'row-sub' }, sub)));
  main.append(h('section', { class: 'card hello' }, h('h2', {}, 'Capisci dove vanno i tuoi soldi'),
    h('div', { class: 'rows' },
      point('doc', 'casa', 'Carichi gli estratti conto', 'I PDF della tua banca: niente password, niente collegamento al conto.'),
      point('list', 'risparmi', 'L\'app fa i conti', 'Entrate, spese per categoria e quanto riesci a mettere da parte.'),
      point('folder', 'investimenti', 'I dati restano tuoi', 'Nel tuo Google Drive, su ogni tuo dispositivo. L\'app vede solo i file che ci salva lei.')),
    IN_APP ? h('p', { class: 'warn small' }, 'Da questa finestra Google non lascia accedere: apri il link in Chrome o Safari, dal menu in alto.') : null,
    locked() ? gate() : [approval() ? h('p', { class: 'callout' }, 'Il tuo accesso è approvato. Ora collega il tuo Google Drive, dove resteranno i tuoi dati. ', link('Usa un altro account', () => { forgetApproval(); render(); })) : null,
      h('div', { class: 'upload' }, h('button', { class: 'btn primary large', onclick: firstAccess }, approval() ? 'Collega Google Drive' : 'Accedi con Google'))],
    locked() ? null : h('p', { class: 'muted small' }, 'Se Google mostra delle caselle, spuntale tutte. Hai già usato l\'app altrove? Con lo stesso account ritrovi tutto.'),
    privacyLink()));
}

// Chi entra per la prima volta aspetta l'ok di chi gestisce l'app (approval.js). Un dispositivo che ha già un account non lo chiede.
const locked = () => !state.meta.sync.account && needsApproval();
function gate() {
  const box = h('div', { class: 'form', 'aria-live': 'polite' });
  const text = (s, cls = '') => h('p', { class: cls }, s);
  const problem = (err) => { logError('accesso', err); draw(); box.append(text(err.message || String(err), 'warn small')); };
  const changed = () => { if (locked()) { draw(); return; } if ($('#dialog').open) closeDialog(); render(); };
  const again = () => h('button', { class: 'btn soft', type: 'button', onclick: () => { forgetApproval(); draw(); } }, 'Usa un altro account');
  const look = async () => { try { await refreshApproval(); changed(); } catch (err) { problem(err); } };
  function draw() {
    const a = approval();
    if (a?.status === 'attesa') box.replaceChildren(h('p', { class: 'callout' }, `Richiesta inviata per ${a.email}. Quando chi gestisce l'app la approva, riapri questa pagina e continui da qui.`),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'button', onclick: async () => { await look(); if (approval()?.status === 'attesa') toast('Ancora in attesa.'); } }, 'Controlla ora'), again()));
    else if (a?.status === 'no') box.replaceChildren(text(`La richiesta per ${a.email} non è stata accettata.`, 'callout'), h('div', { class: 'btn-row' }, again()));
    else {
      const place = h('div', { class: 'upload' });
      box.replaceChildren(place, text('L\'accesso è su invito: la prima volta la tua email e il tuo nome arrivano a chi gestisce l\'app, che approva la richiesta. Poi riceve a che punto arrivi e i codici degli errori, mai importi o documenti: puoi spegnerlo in Impostazioni. Già approvato? Entri subito.', 'muted small'));
      requestAnimationFrame(() => accessButton(place, () => { allowLog(true); changed(); }, problem));
    }
  }
  draw();
  if (approval()) look();
  return box;
}

// ---------- Registro degli accessi (log.js) ----------
// Chi è stato approvato prima che il registro esistesse lo scopre qui: finché non risponde non parte niente.
function logNotice(main) {
  if (!canLog() || logChoice() !== undefined || locked()) return;
  const pick = (on) => { allowLog(on); render(); };
  main.prepend(h('section', { class: 'card', id: 'log-notice' }, h('h2', {}, 'Aiutaci a capire se qualcosa non va'),
    h('p', { class: 'small' }, 'L\'app può dire a chi la gestisce a che punto sei arrivato e quali errori incontri. Mai importi, movimenti, documenti o nomi di file. Cosa è partito lo vedi sempre in Impostazioni.'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', type: 'button', onclick: () => pick(true) }, 'Va bene'), h('button', { class: 'btn soft', type: 'button', onclick: () => pick(false) }, 'No, grazie'))));
}
const logTime = (t) => { const d = new Date(t); return `${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`; };
function logSettings() {
  const on = logChoice() === true, list = logList().slice().reverse();
  return [h('div', { class: 'row' }, h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, 'Manda a chi gestisce l\'app')), toggle(on, 'Manda il registro a chi gestisce l\'app', (e) => { allowLog(e.target.checked); render(); })),
    h('p', { class: 'muted small' }, 'Dice a che punto sei arrivato e il codice degli errori, con l\'ora, la versione e se usi telefono o computer. Mai importi, movimenti, documenti o nomi di file. Vale per questo dispositivo. Spegnendolo non parte più niente; per cancellare quello già arrivato scrivi a chi ti ha invitato.'),
    list.length ? h('div', { class: 'rows' }, ...list.map((e) => h('div', { class: 'row' }, h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, STEPS[e.s] || AREAS[e.s]), h('span', { class: 'row-sub' }, [logTime(e.t), e.c ? CODES[e.c] || e.c : '', e.sent ? 'mandato' : 'non ancora mandato'].filter(Boolean).join(', ')))))) : h('p', { class: 'muted small' }, 'Ancora niente.')];
}

// Pannello di chi gestisce l'app: i log di tutte le persone, dal più recente. Chi non la gestisce trova solo il pulsante di Google.
function renderPanel(main) {
  const f = (state.panel ||= { who: '', errors: false, people: null });
  const load = async () => {
    try { f.people = await panelData(); f.at = Date.now(); f.error = ''; } catch (err) { f.error = err.message || String(err); if (err.code === 'riservato') closePanel(); }
    if (state.view === 'pannello') render();
  };
  main.append(header('Log dell\'app', { back: 'impostazioni', period: false }));
  const problem = f.error ? h('p', { class: 'warn small' }, f.error) : null;
  if (!panelPass()) {
    const place = h('div', { class: 'upload' });
    main.append(card('', h('p', {}, 'Qui chi gestisce l\'app vede a che punto sono le persone e quali errori incontrano.'), place, problem));
    onMount(() => accessButton(place, async () => {
      f.error = '';
      if (approval() && logChoice() === undefined) allowLog(true);
      await saveUi({ panel: true }); // gli altri tuoi dispositivi mostrano la voce in Impostazioni
    }, (err) => { f.error = err.message || String(err); render(); }, openPanel(state.meta.sync.email)));
    return;
  }
  if (!f.people && !f.error) { main.append(h('p', { class: 'muted' }, 'Carico i log…')); load(); return; }
  const people = f.people || [], again = h('button', { class: 'btn soft', type: 'button', onclick: (e) => { e.currentTarget.disabled = true; load(); } }, 'Aggiorna');
  const STATUS = { attesa: 'Aspetta la tua risposta alla mail', no: 'Rifiutata' };
  const stage = (p) => { const ids = Object.keys(STEPS), last = Math.max(...p.log.map((e) => ids.indexOf(e.s)), -1), miss = ids[last + 1]; return STATUS[p.status] || (last < 0 ? 'Approvata, nessun passo arrivato negli ultimi 90 giorni' : miss ? `Manca: ${STEPS[miss].toLowerCase()}` : 'Ha completato tutti i passi'); };
  const all = people.flatMap((p) => [{ t: Date.parse(p.at), name: 'Richiesta di entrare' }, ...(p.decided ? [{ t: Date.parse(p.decided), name: p.status === 'no' ? 'Richiesta rifiutata' : 'Richiesta approvata' }] : []),
    ...p.log.map((e) => ({ t: e.t, bad: !!AREAS[e.s], name: STEPS[e.s] || AREAS[e.s] || e.s, text: e.c ? CODES[e.c] || e.c : '', from: `${e.d}, versione ${e.v}` }))].map((e) => ({ ...e, who: p.email }))).sort((a, b) => b.t - a.t);
  const list = all.filter((e) => (!f.who || e.who === f.who) && (!f.errors || e.bad));
  const chip = (text, on, act) => h('button', { class: `chip ${on ? 'on' : ''}`, type: 'button', 'aria-pressed': String(on), onclick: () => { act(); render(); } }, text);
  main.append(card('', title('Persone', again), problem, h('div', { class: 'rows' }, ...people.map((p) => { const n = p.log.filter((e) => AREAS[e.s]).length; return row({ name: p.email, sub: stage(p), value: n ? plural(n, 'errore', 'errori') : '', valueClass: 'warn', onclick: () => { f.who = f.who === p.email ? '' : p.email; render(); } }); }))),
    card('', title('Log'), h('div', { class: 'chips' }, chip('Tutti', !f.errors, () => { f.errors = false; }), chip('Solo errori', f.errors, () => { f.errors = true; }), f.who ? chip(`${f.who} ✕`, true, () => { f.who = ''; }) : null),
      list.length ? h('div', { class: 'rows' }, ...list.map((e) => h('div', { class: 'row' }, h('span', { class: 'row-main' }, h('span', { class: `row-name ${e.bad ? 'warn' : ''}` }, e.text && e.bad ? `${e.name}: ${e.text}` : e.name), h('span', { class: 'row-sub' }, [logTime(e.t), e.who, e.from, e.bad ? '' : e.text].filter(Boolean).join(', ')))))) : h('p', { class: 'muted' }, f.errors ? 'Nessun errore.' : 'Ancora niente.')),
    h('p', { class: 'muted small' }, 'Passi ed errori degli ultimi 90 giorni. Manda i log chi usa la versione 42 o successive e non li ha spenti. Mai importi, documenti o nomi di file. ', link('Esci dal pannello', () => { closePanel(); state.panel = null; saveUi({ panel: false }); })));
}

// La banca scelta resta tra le impostazioni: la guida si riapre su quella, su ogni dispositivo.
const myBank = () => BANKS[state.meta.ui.bank];
function bankChoice(after) {
  return h('div', { class: 'rows banks' }, ...Object.entries(BANKS).map(([id, b]) => h('button', { class: 'row bank', onclick: async () => { await saveUi({ bank: id }); after?.(); } },
    tile('bank', id === 'intesa' ? 'investimenti' : 'viaggi'), h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, b.name), b.reads ? null : h('span', { class: 'row-sub' }, 'Solo guida: l\'app non legge ancora i suoi file')), icon('right', 18))));
}
function guideItem(g, open) {
  return h('details', { class: 'guide', open: !!open }, h('summary', {}, h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, g.name), h('span', { class: 'row-sub' }, g.use))),
    h('div', { class: 'guide-body' }, h('ol', { class: 'steps' }, ...g.steps.map((s) => h('li', {}, s))), g.note ? h('p', { class: 'muted small' }, g.note) : null));
}
// Una guida per ogni documento della banca scelta, poi quelli che valgono per tutti.
function bankGuide() {
  const b = myBank();
  return h('div', { class: 'guides' },
    b.reads ? null : h('p', { class: 'callout' }, `L'app non legge ancora i documenti di ${b.name}: ci stiamo lavorando. Intanto puoi scaricarli e tenerli da parte.`),
    h('h3', { class: 'subhead' }, `Da ${b.name}`), ...b.guides.map((g, i) => guideItem(g, !i)),
    h('h3', { class: 'subhead' }, 'Altri documenti'), ...OTHERS.map((g) => guideItem(g)));
}

function firstSteps(main) {
  const b = myBank();
  if (!b) { main.append(h('section', { class: 'card hello' }, h('h2', {}, 'Qual è la tua banca?'), h('p', { class: 'muted' }, 'Ti mostro dove trovare i documenti da caricare.'), bankChoice())); return; }
  main.append(h('section', { class: 'card hello' }, h('div', { class: 'card-head' }, h('h2', {}, 'Carica i tuoi documenti'), link('Cambia banca', () => saveUi({ bank: '' }))),
    h('p', { class: 'muted' }, b.reads ? 'Per cominciare basta un estratto conto. Scaricane quanti ne vuoi, poi selezionali tutti insieme.' : 'Buste paga e gruppi Splitwise puoi già caricarli.'),
    uploadButton(), bankGuide()));
}
// La stessa guida, da Documenti.
function guideSheet() {
  if (!myBank()) { openSheet('Qual è la tua banca?', bankChoice(guideSheet)); return; }
  openSheet('Dove trovo i documenti', h('div', { class: 'form' }, bankGuide(), link('Cambia banca', () => openSheet('Qual è la tua banca?', bankChoice(guideSheet)))));
}

// Perché l'accesso non è riuscito, e cosa fare. Il messaggio resta finché non riprova.
const ACCESS_HELP = {
  chiusa: ['Accesso non completato', 'La finestra di Google si è chiusa prima della fine. Se Google ha scritto che l\'accesso è bloccato, avvisa chi ti ha mandato il link: deve aprire l\'app al tuo account.'],
  bloccata: ['Il browser ha bloccato Google', 'Tocca Riprova. Se non si apre niente, consenti i popup per questo sito nelle impostazioni del browser.'],
  rifiutato: ['Permesso non dato', 'Senza il permesso l\'app non ha un posto dove tenere i tuoi dati. Vede solo i file che ci salva lei, non il resto del tuo Drive.'],
  caselle: ['Manca una casella', 'Nella schermata di Google vanno spuntate tutte le caselle: servono a salvare i tuoi documenti e i dati dell\'app.'],
};
function accessHelp(err) {
  const [name, text] = ACCESS_HELP[err.code] || ['Accesso non riuscito', cap(String(err.message || err))];
  openSheet(name, h('div', { class: 'form' }, h('p', {}, text), h('button', { class: 'btn primary large', type: 'button', onclick: () => { closeDialog(); firstAccess(); } }, 'Riprova')));
}

// Spiegazioni lunghe: dietro una riga da toccare.
function note(text, label = 'Come si legge') {
  if (text.length <= 100) return h('p', { class: 'muted small' }, text);
  return h('details', { class: 'note' }, h('summary', {}, label), h('p', { class: 'muted small' }, text));
}
const MONTH_LETTERS = 'GFMAMGLASOND';
/** Barre mese per mese; se i mesi sono più di 14, media al mese anno per anno. rows: [{month, values: [...]}] */
function monthBars(rows, names, { label, height = 170, extraTip, all } = {}) {
  let labels, titles, values = rows.map((r) => r.values);
  if (rows.length > 14) {
    const byYear = new Map();
    for (const r of rows) { const y = r.month.slice(0, 4); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(r.values); }
    labels = [...byYear.keys()];
    titles = labels.map((y) => `${y}, media al mese`);
    values = [...byYear.values()].map((list) => names.map((_, i) => list.reduce((a, v) => a + v[i], 0) / list.length));
  } else {
    const letters = !isWide();
    labels = rows.map((r) => (letters ? MONTH_LETTERS[Number(r.month.slice(5)) - 1] : monthLabel(r.month).slice(0, 3)));
    titles = rows.map((r) => monthLabel(r.month));
  }
  const draw = () => chart((box) => barChart(box, { labels, titles, label, height, extraTip: rows.length > 14 ? null : extraTip, series: names.map((s, i) => ({ ...s, values: values.map((v) => v[i]) })) }));
  return all ? within(all, draw) : draw();
}
const barsTitle = (rows) => (rows.length > 14 ? 'Media al mese, anno per anno' : 'Mese per mese');
// Tutti i mesi tra il primo e l'ultimo, anche quelli a zero.
function filled(byMonth) {
  const have = [...byMonth.keys()].sort();
  return have.length ? monthRange(have[0], have.at(-1)).map((m) => ({ month: m, values: [byMonth.get(m) || 0] })) : [];
}

// ---------- Home ----------
function renderHome(main) {
  main.append(header(isNew() ? 'Finanze' : 'Home', { actions: [h('button', { class: 'icon-btn only-phone', 'aria-label': 'Impostazioni', onclick: () => go('impostazioni') }, icon('settings'))] }));
  // Sul computer Sincronizza è già nel menu a sinistra, sul telefono sta qui.
  if (state.txs.length || wholeDrive()) main.append(h('div', { class: 'home-sync only-phone' }, h('span', { class: 'muted small', id: 'sync-text' }, lastSyncText() || 'Dati su Google Drive'), h('button', { class: 'btn fill round', title: 'Salva i dati su Drive e cerca aggiornamenti dell\'app', onclick: syncData }, icon('sync', 18), 'Sincronizza')));
  if (!state.txs.length) return emptyState(main);
  const s = totals();
  const max = Math.max(s.work, s.spending, 1);
  const heroBar = (name, value, cls) => h('div', { class: 'hero-row' }, h('div', { class: 'hero-line' }, h('span', { class: 'hero-sub' }, name), h('strong', {}, euro(value))), h('span', { class: `hero-bar ${cls}`, style: `width:${Math.max(1, value / max * 100).toFixed(1)}%` }));
  const hero = h('section', { class: 'hero' },
    h('div', { class: 'hero-top' }, h('span', { class: 'hero-sub' }, `Risparmiato ${inThePeriod()}`), h('span', { class: 'hero-value' }, euro(s.workSavings)),
      h('span', { class: 'hero-sub' }, s.rate == null ? 'nessuno stipendio nel periodo' : s.rate < 0 ? 'hai speso più di quello che hai guadagnato' : `${isHidden() ? '' : `${pct(s.rate)} `}di quello che hai guadagnato`)),
    h('div', { class: 'hero-bars' }, heroBar('Entrate da lavoro', s.work, 'in'), heroBar('Spese', s.spending, 'out')));

  const rows = series().map((r) => ({ month: r.month, values: [r.work, r.spending] }));
  const names = [{ name: 'Entrate da lavoro', color: COLORS.income }, { name: 'Spese', color: COLORS.spend }];
  const inc = completeUntil(state.stat).excluded.filter((m) => inPeriod({ date: `${m}-15` }, periodRange().from, periodRange().to));
  const months = card('home-months', title(barsTitle(rows), sectionById('risparmi') && isOn(sectionById('risparmi')) ? link('Risparmi', () => go('risparmi')) : null),
    rows.length ? monthBars(rows, names, { all: isHidden() && monthWhole().value, label: 'Entrate da lavoro e spese, mese per mese', height: isWide() ? 220 : 150, extraTip: (i) => [{ name: 'risparmiati', value: euro(rows[i].values[0] - rows[i].values[1]) }] }) : h('p', { class: 'muted' }, 'Nessun mese completo nel periodo.'),
    legend(names), isHidden() && rows.length ? source(`100% = ${monthWhole().text}.`) : null,
    inc.length ? source(`${cap(inc.map(monthLabel).join(', '))} non ${inc.length === 1 ? 'conta' : 'contano'} ancora: manca lo stipendio.`) : null);

  const minis = h('div', { class: 'minis' }, ...activeSections().filter((x) => x.inHome !== false).map((x) => {
    const b = x.brief();
    return h('button', { class: 'mini', onclick: () => go(x.id) }, h('span', { class: 'mini-head' }, tile(x.id, x.id, 'sm'), x.name), h('span', { class: 'mini-value' }, b.value), h('span', { class: 'row-sub' }, b.sub));
  }));

  const cats = s.byCategory.filter((c) => c.total > 0.5), top = cats[0]?.total || 1;
  const catRow = (c) => { const look = categoryLook(c.name === UNCATEGORIZED ? '' : c.name, 'spesa');
    return row({ look, name: c.name, value: euro(c.total), valueSub: !isHidden() && s.months > 1 ? `${euro(c.perMonth)} al mese` : null, share: c.total / top, color: `var(--k-${look[1]})`, onclick: () => toCategory(c.name) }); };
  const where = card('home-cats', title('Dove vanno i soldi', link('Movimenti', () => toList())), h('div', { class: 'rows' }, ...cats.slice(0, 6).map(catRow)));
  if (cats.length > 6) {
    const more = h('button', { class: 'btn soft', onclick: () => { more.previousSibling.append(...cats.slice(6).map(catRow)); more.remove(); } }, `Mostra le altre ${cats.length - 6}`);
    where.append(more);
  }

  const things = todoList();
  const todo = h('section', { class: `card home-todo ${things.length ? '' : 'none'}` }, title('Da sistemare'), things.length ? h('div', { class: 'notices' }, ...things) : h('p', { class: 'muted' }, 'Tutto a posto.'));
  const latest = state.stat.filter((t) => !t.virtual).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 4);
  const last = card('home-last', title('Ultimi movimenti', link('Tutti', () => toList())), h('div', { class: 'rows' }, ...within(isHidden() && monthWhole().value, () => latest.map((t) => txRow(t, { withDate: true })))), isHidden() ? source(`100% = ${monthWhole().text}.`) : null);
  main.append(h('div', { class: 'home' }, hero, months, minis, where, h('div', { class: 'home-side' }, todo, last)));
}

// Le cose che aspettano te, ognuna porta dove si sistema.
function todoList() {
  const out = [], n = uncategorized().length, cfg = state.meta.drive;
  if (n) out.push(notice(`${plural(n, 'movimento', 'movimenti')} da sistemare`, () => toList({ only: 'uncat' })));
  for (const d of dueDocs()) out.push(notice(d.status === 'prossimo' ? `${d.label} in arrivo, presunto ${fmtDate(d.expectedOn)}` : `${d.label} al ${fmtDate(d.periodEnd)} da caricare`, () => go('documenti')));
  const offer = proposals().length;
  if (offer) out.push(notice(offer === 1 ? 'Vuoi un avviso quando esce un documento?' : `Vuoi un avviso quando escono ${offer} documenti?`, () => { go('documenti'); document.getElementById('next-docs')?.scrollIntoView(); }));
  const ask = pairAsks().reduce((a, x) => a + x.list.filter((y) => y.on).length, 0);
  if (ask) out.push(notice(`${plural(ask, 'voce', 'voci')} da dividere con ${partner()}?`, () => go('coppia')));
  if (state.invite) out.push(notice('Hai un invito per dividere le spese', () => go('coppia')));
  if (toCheck().length && isOn(sectionById('investimenti'))) out.push(notice(toCheck().length === 1 ? 'Un bonifico grande da controllare' : `${toCheck().length} bonifici grandi da controllare`, () => { go('investimenti'); document.getElementById('invest-check')?.scrollIntoView(); }));
  if (state.meta.splitwise.groups.length && !state.meta.splitwise.me) out.push(notice('Scegli chi sei su Splitwise', () => toSettings('splitwise')));
  if (!state.meta.sync.account) out.push(notice('Salva i dati su Google Drive per ritrovarli ovunque', syncData));
  else if (wholeDrive() && (!cfg.lastSync || Date.now() - Date.parse(cfg.lastSync) > 7 * 86400000)) out.push(notice('Cerca documenti nuovi su Drive', syncDocs));
  return out;
}

// ---------- Movimenti ----------
const niceCase = (s) => s.toLowerCase().replace(/(^|[\s'.&-])\p{L}/gu, (c) => c.toUpperCase());
// Le causali della banca dicono "Pagamento effettuato su POS": al loro posto il negozio o la persona.
function txName(t) {
  const op = normText(t.op || '').trim();
  if (/^(PAGAMENT[OI]|BONIFICO|ADDEBITO|ACCREDITO|DISPOSIZIONE|SDD|STORNO)\b/.test(op)) { const k = suggestKeyword(t); if (k && /\p{L}{3}/u.test(k)) return niceCase(k); }
  return t.op || t.details || '(senza descrizione)';
}
const isTx = (t) => state.txs.find((x) => x.id === t.id) || t; // la versione nei totali può avere un'altra categoria: si lavora sul movimento salvato
const lookOf = (t) => categoryLook(t.category, categoryKind(t.category, t.amount));
const shortDay = (d) => { const s = longDate(d).split(' '); return `${s[0]} ${s[1].slice(0, 3)}`; };
function openTx(t) {
  if (t.virtual) { toast(`Rettifica ${t.shared ? `delle spese con ${partner()}` : 'calcolata da Splitwise'}: porta la spesa alla tua quota.`); return; }
  if (isWide() && state.view === 'movimenti') { state.selected = t.id; render(); } else txDialog(isTx(t));
}
function txExtra(t) {
  const l = state.split?.links.get(t.id);
  if (t.shared || l?.group.shared) return t.virtual ? `quota, ${t.details}` : l.role === 'pareggio' ? `pareggio con ${partner()}` : `divisa con ${partner()}`;
  return t.virtual ? `quota Splitwise, ${t.details}` : l ? (l.role === 'pareggio' ? 'pareggio Splitwise' : 'divisa su Splitwise') : '';
}
function txRow(t, { withDate = false } = {}) {
  const amount = `${t.amount > 0 ? '+' : ''}${euro(t.amount, 2)}`;
  return row({ look: lookOf(t), name: txName(t), sub: [withDate ? (withDate === 'year' ? fmtDate : shortDay)(t.date) : null, t.category || 'Senza categoria', txExtra(t)].filter(Boolean).join(' · '), value: amount, valueClass: t.amount > 0 ? 'good' : '', onclick: () => openTx(t) });
}

// Le rettifiche di Splitwise si vedono solo filtrando per categoria, così la somma torna con la Home.
// "Da sistemare" ignora il periodo: è una lista di cose da fare, non un riepilogo.
function filteredTxs() {
  const { q, category, only } = state.filter;
  const needle = q.trim() ? normText(q).trim() : '';
  const { from, to } = periodRange();
  return state.stat.filter((t) => {
    if (t.virtual && !category) return false;
    if (only === 'uncat') { if (t.category) return false; } else if (!inPeriod(t, from, to)) return false;
    if (only && only !== 'uncat' && categoryKind(t.category, t.amount) !== only) return false;
    if (category && t.category !== category) return false;
    return !needle || normText(`${t.op} ${t.details} ${t.category || ''} ${t.note || ''}`).includes(needle);
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function renderList(main) {
  main.append(header('Movimenti'));
  if (!state.txs.length) return emptyState(main);
  const wide = isWide(), f = state.filter, todo = uncategorized();
  const search = h('input', { type: 'search', placeholder: 'Cerca un movimento', value: f.q, 'aria-label': 'Cerca un movimento' });
  search.addEventListener('input', () => { f.q = search.value; state.listLimit = 150; draw(); });
  const chip = (text, on, act, extra) => h('button', { class: `chip ${on ? 'on' : ''}`, 'aria-pressed': String(on), onclick: act }, text, extra || null);
  const set = (only) => () => { f.only = only; state.listLimit = 150; render(); };
  const kinds = { entrata: 'Entrate', spesa: 'Spese', investimento: 'Investimenti' };
  const more = !!f.category || f.only === 'investimento' || (!wide && !!kinds[f.only]);
  const chips = h('div', { class: 'chips' },
    chip('Tutti', !f.only && !f.category, () => { f.category = ''; set('')(); }),
    todo.length || f.only === 'uncat' ? chip(`Da sistemare ${todo.length}`, f.only === 'uncat', set(f.only === 'uncat' ? '' : 'uncat')) : null,
    wide ? chip('Entrate', f.only === 'entrata', set(f.only === 'entrata' ? '' : 'entrata')) : null,
    wide ? chip('Spese', f.only === 'spesa', set(f.only === 'spesa' ? '' : 'spesa')) : null,
    chip([f.category, wide && f.only !== 'investimento' ? null : kinds[f.only]].filter(Boolean).join(', ') || 'Filtri', more, filterSheet));
  const box = h('div', { class: 'tx-list' }), summary = h('p', { class: 'muted small list-sum' });
  const list = wide ? card('tx-table', summary, box) : h('div', {}, summary, box);
  const quick = !wide && todo.length && !f.q && !f.category && (!f.only || f.only === 'uncat') ? quickCard(todo) : null;
  main.append(h('div', { class: 'list-top' }, h('label', { class: 'search' }, icon('search', 20), search), chips));
  const side = h('div', { class: 'list-side' });
  main.append(wide ? h('div', { class: 'list-cols' }, list, side) : h('div', { class: 'stack' }, quick, list));
  let current = null;
  if (wide) {
    const items = filteredTxs().filter((t) => !t.virtual);
    const pick = items.find((t) => t.id === state.selected) || (f.only !== 'uncat' && todo.find((t) => items.includes(t))) || items[0];
    current = pick?.id;
    if (pick) side.append(txPanel(isTx(pick)));
    side.append(monthSoFar() || '');
  }

  function draw() {
    const items = filteredTxs();
    const tot = items.reduce((s, t) => s + t.amount, 0);
    summary.textContent = `${plural(items.length, 'movimento', 'movimenti')}${f.only === 'uncat' ? ' in tutto lo storico' : ''} · saldo ${euro(tot, 2)}`;
    box.replaceChildren();
    if (!items.length) box.append(h('p', { class: 'muted' }, f.only === 'uncat' ? 'Niente da sistemare.' : 'Nessun movimento con questi filtri.'));
    const shown = items.slice(0, state.listLimit);
    if (wide && items.length) {
      box.append(h('div', { class: 'tx-head', 'aria-hidden': 'true' }, h('span', {}, 'Movimento'), h('span', {}, 'Data'), h('span', {}, 'Categoria'), h('span', { class: 'end' }, 'Importo')),
        ...shown.map((t) => h('button', { class: `tx-line ${t.id === current ? 'on' : ''}`, onclick: () => openTx(t) },
          h('span', { class: 'tx-name' }, tile(...lookOf(t), 'sm'), h('span', {}, txName(t))), h('span', {}, `${shortDay(t.date)}${f.only === 'uncat' || !state.period?.startsWith('y:') ? ` ${t.date.slice(0, 4)}` : ''}`),
          h('span', { class: t.category ? '' : 'warn strong' }, t.category || 'Da scegliere', txExtra(t) ? h('span', { class: 'muted small' }, ` · ${txExtra(t)}`) : null),
          h('span', { class: `end ${t.amount > 0 ? 'good strong' : ''}` }, `${t.amount > 0 ? '+' : ''}${euro(t.amount, 2)}`))));
    } else {
      let day = '', group;
      const thisYear = new Date().toISOString().slice(0, 4);
      for (const t of shown) {
        if (t.date !== day) {
          day = t.date;
          const name = new Date(`${day}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', ...(day.startsWith(thisYear) ? {} : { year: 'numeric' }) });
          group = h('div', { class: 'card rows' });
          box.append(h('h2', { class: 'day' }, cap(name)), group);
        }
        group.append(txRow(t));
      }
    }
    if (items.length > state.listLimit) box.append(h('button', { class: 'btn soft wide-btn', onclick: () => { state.listLimit += 300; draw(); } }, `Mostra altri (${items.length - state.listLimit})`));
  }
  draw();
}

function filterSheet() {
  const f = state.filter;
  const kind = h('select', { class: 'select' }, ...[['', 'Entrate e uscite'], ['entrata', 'Solo entrate'], ['spesa', 'Solo spese'], ['investimento', 'Solo investimenti']].map(([v, l]) => h('option', { value: v }, l)));
  kind.value = f.only === 'uncat' ? '' : f.only;
  const cat = h('select', { class: 'select' }, h('option', { value: '' }, 'Tutte le categorie'),
    ...Object.keys(KIND_LABELS).map((k) => h('optgroup', { label: KIND_LABELS[k] }, ...CATEGORIES.filter((c) => c.kind === k).map((c) => h('option', { value: c.name }, c.name)))));
  cat.value = f.category;
  const apply = (only, category) => { Object.assign(f, { only, category }); state.listLimit = 150; closeDialog(); render(); };
  openSheet('Filtri', h('div', { class: 'form' }, h('label', {}, 'Tipo', kind), h('label', {}, 'Categoria', cat),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => apply(kind.value, cat.value) }, 'Mostra'), h('button', { class: 'btn soft', onclick: () => apply('', '') }, 'Togli i filtri'))));
}

// Categoria probabile di un movimento nuovo: quella che hai dato ai movimenti con le stesse parole.
function likelyCategory(t) {
  const words = (x) => [...new Set(normText(`${x.op} ${x.details}`).split(/[^A-Z]+/).filter((w) => w.length > 3))];
  const index = memo('words', () => {
    const map = new Map();
    for (const x of state.txs) if (x.category) for (const w of words(x)) { if (!map.has(w)) map.set(w, new Map()); const m = map.get(w); m.set(x.category, (m.get(x.category) || 0) + 1); }
    return map;
  });
  const score = new Map(); let sum = 0;
  for (const w of words(t)) {
    const m = index.get(w), n = m ? [...m.values()].reduce((a, b) => a + b, 0) : 0;
    if (!n) continue;
    const weight = Math.log((state.txs.length + 1) / n); // le parole che stanno ovunque ("pagamento", "carta") pesano poco
    for (const [c, k] of m) if ((categoryKind(c, t.amount) === 'entrata') === (t.amount > 0)) { score.set(c, (score.get(c) || 0) + weight * k / n); sum += weight * k / n; }
  }
  const best = [...score].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= sum * 0.6 ? best[0] : null;
}
const goodKeyword = (kw) => /\p{L}{4}/u.test(kw); // due o tre lettere prenderebbero dentro movimenti che non c'entrano
const ruleCheck = (t) => {
  const kw = goodKeyword(suggestKeyword(t)) ? suggestKeyword(t) : '';
  const box = h('input', { type: 'checkbox', checked: !!kw, disabled: !kw });
  return { on: () => box.checked, el: kw ? h('label', { class: 'check' }, box, h('span', {}, 'Fai così anche la prossima volta', h('span', { class: 'muted small block' }, `per i movimenti con “${kw}”`))) : null };
};

// Un movimento alla volta, da sistemare con un tocco.
function quickCard(todo) {
  const t = isTx(todo.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0]);
  const guess = likelyCategory(t), rule = ruleCheck(t);
  return card('quick', row({ look: ['question', 'warn'], name: txName(t), sub: `${shortDay(t.date)}, senza categoria`, value: `${t.amount > 0 ? '+' : ''}${euro(t.amount, 2)}`, onclick: () => txDialog(t) }),
    h('div', { class: 'quick-btns' },
      guess ? h('button', { class: 'btn primary', onclick: () => assign(t, guess, rule.on()) }, `È ${guess}`) : null,
      h('button', { class: `btn ${guess ? 'soft' : 'primary'}`, onclick: () => txDialog(t) }, guess ? 'Altra categoria' : 'Scegli la categoria')),
    guess ? rule.el : null);
}
function txPanel(t) {
  const guess = t.category ? null : likelyCategory(t), form = txForm(t, guess);
  return card('tx-panel', h('h2', {}, txName(t)), big(`${t.amount > 0 ? '+' : ''}${euro(t.amount, 2)}`, longDate(t.date)),
    guess ? h('p', { class: 'warn small strong' }, `Senza categoria: forse è ${guess}. Controlla e salva.`) : t.category ? null : h('p', { class: 'warn small strong' }, 'Senza categoria: sceglila e salva.'),
    form.body, h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: form.save }, 'Salva')));
}
function monthSoFar() {
  const last = monthlySeries(state.stat, null, null, { ignoreIncomplete: true }).at(-1);
  if (!last) return null;
  const now = last.month === new Date().toISOString().slice(0, 7);
  return card('', h('h2', {}, `${cap(monthName(last.month).split(' ')[0])}${now ? ' finora' : ` ${last.month.slice(0, 4)}`}`),
    h('div', { class: 'fields-in' }, field('Entrate', euro(last.income, 2), 'good'), field('Spese', euro(last.spending, 2)), field('Investiti', euro(last.invested, 2))));
}

// ---------- Documenti ----------
const DOC_KINDS = [['estratto', 'Estratti conto', 'Movimenti'], ['busta', 'Buste paga', 'Lavoro'], ['rendiconto', 'Rendiconti titoli', 'Investimenti'], ['splitwise', 'Splitwise', 'Casa, Viaggi']];
function documents() {
  const out = [];
  for (const s of Object.values(state.meta.statements || {})) out.push({ kind: 'estratto', type: 'Estratto conto', name: `Estratto conto${accountLabel(s)} al ${fmtDate(s.endDate)}`, used: 'Movimenti', date: s.endDate, state: 'Letto', ok: true });
  for (const p of Object.values(state.meta.portfolio || {})) out.push({ kind: 'rendiconto', type: 'Rendiconto titoli', name: `Rendiconto titoli al ${fmtDate(p.periodEnd)}`, used: 'Investimenti', date: p.periodEnd, state: 'Letto', ok: true });
  for (const e of Object.values(state.meta.events || {})) out.push({ kind: 'eventi', type: 'Cedole e plusvalenze', name: `Cedole e plusvalenze del ${fmtDate(e.date)}`, used: 'Investimenti', date: e.date, state: 'Letto', ok: true });
  for (const p of Object.values(state.meta.payslips || {})) out.push({ kind: 'busta', type: 'Busta paga', name: `Busta paga ${p.kind === 'mensile' ? monthName(p.month) : `${p.kind} ${p.month.slice(0, 4)}`}`, sub: p.employer ? cap(employerFolder(p.employer)) : '', used: p.tfrFund || p.pension || p.pensionEmployer ? 'Lavoro, Investimenti' : 'Lavoro', date: `${p.month}-28`, state: p.gross != null ? 'Letta' : 'Solo archiviata', ok: p.gross != null });
  for (const g of state.meta.splitwise.groups) out.push({ kind: 'splitwise', type: 'Splitwise', name: g.name, used: { casa: 'Casa', viaggio: 'Viaggi', misto: 'Viaggi, Movimenti' }[g.type] || 'Non contato', date: g.exportedAt || g.updatedAt?.slice(0, 10) || span(g).to, state: 'Letto', ok: true });
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}

function uploadButton() {
  const input = h('input', { type: 'file', multiple: true, hidden: true, accept: '.pdf,.csv,.xlsx,.xls,.json,application/pdf,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel' });
  input.addEventListener('change', async () => { const fs = [...input.files]; input.value = ''; if (fs.length) await importFiles(fs); });
  return h('div', { class: 'upload' }, h('button', { class: 'btn primary large', onclick: () => input.click() }, icon('up', 20), 'Carica documenti'), input);
}
// Un solo pulsante per tutto: dal tipo di file si capisce chi lo legge.
const importFiles = (files) => working(() => readFiles(files));
async function readFiles(files) {
  if (state.view !== 'documenti') go('documenti');
  const is = (f, re) => re.test(f.name);
  // Ogni lettore riscrive il resoconto: con file misti si tengono tutti, uno sotto l'altro.
  const kept = [], keep = () => { const box = $('#import-report'); if (box) { kept.push(...box.childNodes); box.replaceChildren(); } };
  $('#import-report')?.replaceChildren();
  const splitwise = [];
  for (const f of files.filter((x) => is(x, /\.json$/i))) { await importJson(f); keep(); }
  for (const f of files.filter((x) => is(x, /\.(csv|xlsx?)$/i))) {
    if (is(f, /\.csv$/i)) { const text = await f.text(); if (isSplitwiseCsv(text)) { splitwise.push({ name: f.name, text }); continue; } }
    await importExcel(f); keep();
  }
  if (splitwise.length) { await importSplitwise(splitwise); keep(); }
  const rest = files.filter((x) => !is(x, /\.(json|csv|xlsx?)$/i));
  if (rest.length) { await importPdfs(rest); keep(); }
  $('#import-report')?.replaceChildren(...kept);
}

function renderDocs(main) {
  const cfg = state.meta.drive, folderId = drive.folderIdFrom(cfg.folder), wide = isWide();
  // Come in Home: sul telefono una riga sotto il titolo, sul computer accanto.
  const sync = h('button', { class: `btn ${wide ? 'primary' : 'fill'} round`, title: 'Cerca documenti nuovi su Drive', onclick: syncDocs }, icon('sync', 18), 'Sincronizza Drive');
  const read = h('span', { class: 'muted small' }, cfg.lastSync ? `Cartella ${whenText(cfg.lastSync).replace('Aggiornato', 'letta')}` : 'Cartella mai letta');
  main.append(header('Documenti', { period: false, actions: wide ? [read, sync] : [] }));
  if (!wide) main.append(h('div', { class: 'home-sync' }, read, sync));
  const drop = h('section', { class: 'drop' },
    h('div', { class: 'drop-text' }, h('h2', {}, 'Trascina qui i tuoi documenti'), h('p', { class: 'muted' }, `Estratti conto, buste paga, rendiconti, gruppi di Splitwise, regole e copie dei dati: l'app capisce cosa sono${folderId ? ' e può metterli nella cartella giusta su Drive' : ''}.`),
      link('Dove trovo i documenti', guideSheet)),
    uploadButton());
  const over = (on) => (e) => { e.preventDefault(); drop.classList.toggle('over', on); };
  drop.addEventListener('dragover', over(true)); drop.addEventListener('dragleave', over(false));
  drop.addEventListener('drop', (e) => { over(false)(e); const fs = [...e.dataTransfer.files]; if (fs.length) importFiles(fs); });
  // Il resoconto dell'ultimo caricamento resta visibile anche quando la schermata si ridisegna.
  state.report = state.report || h('div', { id: 'import-report' });
  main.append(drop, state.report);

  const all = documents(), st = statementsSummary(), pf = portfolio();
  const check = [...dueDocs().map((d) => [`${d.label} al ${fmtDate(d.periodEnd)}`, `Uscita presunta ${fmtDate(d.expectedOn)}: cercalo ${bankOf(d).where} e caricalo qui`, d.status === 'manca' ? 'In ritardo' : 'Da caricare']),
    ...st.gaps.map((g) => [`Estratto conto${accountLabel(g)} dal ${fmtDate(g.from)} al ${fmtDate(g.to)}`, `Il saldo passa da ${euro(g.fromBalance, 2)} a ${euro(g.toBalance, 2)}`, 'Manca']),
    ...(pf?.gaps || []).map((g) => [`Rendiconto titoli dal ${fmtDate(g.from)} al ${fmtDate(g.to)}`, `Cercalo ${BANKS.intesa.where}`, 'Manca'])];
  const docRow = (name, sub, status, cls) => h('div', { class: 'row doc-row' }, h('span', { class: 'doc-icon', 'aria-hidden': 'true' }, icon('doc', 20)), h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, name), sub ? h('span', { class: 'row-sub' }, sub) : null), h('span', { class: `doc-state ${cls}` }, status));
  if (check.length) main.append(card('', title('Da controllare'), h('div', { class: 'rows' }, ...check.map(([n, s, x]) => docRow(n, s, x, 'warn')))));

  const kinds = h('div', { class: 'folders' }, ...DOC_KINDS.map(([k, name]) => {
    const list = all.filter((d) => d.kind === k), on = state.docKind === k;
    return h('button', { class: `folder ${on ? 'on' : ''}`, 'aria-pressed': String(on), onclick: () => { state.docKind = on ? '' : k; state.docAll = false; render(); } }, icon('folder', wide ? 28 : 22),
      h('span', { class: 'row-main' }, h('span', { class: 'folder-name' }, name), h('span', { class: 'row-sub' }, list.length ? `${plural(list.length, k === 'splitwise' ? 'gruppo' : 'file', k === 'splitwise' ? 'gruppi' : 'file')}${k === 'splitwise' ? '' : `, fino a ${monthName(list[0].date.slice(0, 7))}`}` : 'nessuno')));
  }));
  main.append(kinds);

  const list = all.filter((d) => !state.docKind || d.kind === state.docKind), shown = state.docAll ? list : list.slice(0, 8);
  const heading = state.docKind ? DOC_KINDS.find(([k]) => k === state.docKind)[1] : 'Ultimi documenti';
  main.append(card('', title(heading, folderId ? h('a', { class: 'link', href: `https://drive.google.com/drive/folders/${folderId}`, target: '_blank', rel: 'noopener noreferrer' }, 'Apri su Drive') : null),
    !list.length ? h('p', { class: 'muted' }, 'Ancora nessun documento.') : wide ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ...['Documento', 'Tipo', 'Usato in', 'Stato'].map((x) => h('th', {}, x)))),
      h('tbody', {}, ...shown.map((d) => h('tr', {}, h('td', { class: 'strong' }, d.name, d.sub ? h('span', { class: 'muted' }, `, ${d.sub}`) : null), h('td', {}, d.type), h('td', {}, d.used), h('td', { class: d.ok ? 'good strong' : 'muted' }, d.state))))))
      : h('div', { class: 'rows' }, ...shown.map((d) => docRow(d.name, d.sub || d.used, d.state, d.ok ? 'good' : 'muted'))),
    list.length > shown.length ? h('button', { class: 'btn soft', onclick: () => { state.docAll = true; render(); } }, `Mostra tutti (${list.length})`) : null));
  main.append(nextDocs());
}

// Per ogni serie di documenti il prossimo che deve uscire.
function upcoming() {
  const bySeries = new Map();
  for (const d of expectedDocs()) bySeries.set(d.series, d); // l'ultimo di ogni serie
  return [...bySeries.values()].sort((a, b) => (a.expectedOn < b.expectedOn ? -1 : 1));
}

// I documenti periodici riconosciuti, con l'uscita presunta ricavata da quelli passati, e l'avviso da accendere per ognuno.
function nextDocs() {
  const list = upcoming(), offer = proposals();
  const box = card('', title('I prossimi in arrivo'));
  box.id = 'next-docs';
  if (!list.length) { box.append(h('p', { class: 'muted' }, 'Quando avrò letto almeno due documenti dello stesso tipo ti dirò quando dovrebbe uscire il prossimo. Se sono già su Drive, tocca Sincronizza Drive.')); return box; }
  const row = (d) => h('div', { class: 'row doc-row' }, h('button', { class: 'row-open', onclick: () => reminderDialog(d) }, h('span', { class: 'doc-icon', 'aria-hidden': 'true' }, icon('doc', 20)),
    h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, `${d.label} al ${fmtDate(d.periodEnd)}`), h('span', { class: 'row-sub' }, `Uscita presunta ${fmtDate(d.expectedOn)}. ${howLong(d)}`),
      prefOf(d.series).on ? h('span', { class: 'row-sub' }, `Avviso ${prefText(prefOf(d.series))}.`) : null)),
    toggle(prefOf(d.series).on === true, `Avvisami: ${d.label}`, (e) => setReminders([d.series], e.target.checked)));
  if (offer.length) box.append(h('p', { class: 'muted small' }, 'Ho ricavato queste date dai documenti che hai già caricato. Vuoi una notifica quando dovrebbero uscire?'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => setReminders(offer, true) }, offer.length === 1 ? 'Avvisami' : `Avvisami per tutti e ${offer.length}`), h('button', { class: 'btn soft', onclick: () => setReminders(offer, false) }, 'No, grazie')));
  box.append(h('div', { class: 'rows' }, ...list.map(row)), h('p', { class: 'muted small' }, notifyStatusText(state.meta.notify)));
  return box;
}
function howLong(d) {
  const range = d.min === d.max ? plural(d.max, 'giorno', 'giorni') : `${d.min}-${d.max} giorni`;
  return d.n === 1 ? `L'altra volta: ${range} dopo la fine del periodo.` : `Le altre ${d.n} volte${d.sameMonth ? ` a ${monthName(d.periodEnd.slice(0, 7)).split(' ')[0]}` : ''}: ${range} dopo la fine del periodo.`;
}
async function setReminders(series, on) {
  for (const s of series) state.meta.reminders[s] = { ...prefOf(s), on };
  await saveReminders(on);
}
async function saveReminders(on) {
  await db.setMeta('reminders', state.meta.reminders);
  render();
  if (on && 'Notification' in window) enableNotifications().then(render).catch(() => {}); // può aspettare la risposta al permesso
}

const WHEN = [[-7, 'una settimana prima'], [-3, '3 giorni prima'], [-1, 'il giorno prima'], [0, 'il giorno presunto'], [1, 'il giorno dopo'], [3, '3 giorni dopo'], [7, 'una settimana dopo'], [14, 'due settimane dopo']];
const AGAIN = [[0, 'mai'], [1, 'ogni giorno'], [3, 'ogni 3 giorni'], [7, 'ogni settimana']];
const nameIn = (list, v) => list.find(([k]) => k === v)?.[1];
const prefText = (p) => `${nameIn(WHEN, p.days)}${p.again ? `, poi ${nameIn(AGAIN, p.again)}` : ''}`;
const todayIso = () => new Date().toISOString().slice(0, 10);

// Giorno del prossimo avviso di una serie, con la preferenza data. Nullo se i documenti attesi sono tutti già da avvisare.
const nextAlert = (series, pref) => expectedDocs().filter((d) => d.series === series).map((d) => remindOn(d, pref)).find((x) => x > todayIso());

// Un avviso: acceso o spento, quando arriva e se si ripete. d = il prossimo documento della serie.
function reminderDialog(d) {
  const p = prefOf(d.series), select = (list, v) => { const s = h('select', { class: 'select' }, ...list.map(([k, l]) => h('option', { value: String(k) }, cap(l)))); s.value = String(v); return s; };
  const on = toggle(p.on === true, `Avvisami: ${d.label}`), when = select(WHEN, p.days), again = select(AGAIN, p.again), preview = h('p', { class: 'small strong' });
  const read = () => ({ on: on.checked, days: Number(when.value), again: Number(again.value) });
  const sync = () => {
    const v = read(), date = nextAlert(d.series, v);
    when.disabled = again.disabled = !v.on;
    preview.textContent = !v.on ? 'Avviso spento.' : date ? `Prossimo avviso: ${longDate(date)}.` : 'Il giorno scelto è già passato: l\'avviso arriva al prossimo controllo.';
  };
  for (const x of [on, when, again]) x.addEventListener('change', sync);
  sync();
  openDialog(d.label, h('div', { class: 'form' },
    h('p', { class: 'muted small' }, `Il prossimo è quello al ${fmtDate(d.periodEnd)}, uscita presunta ${longDate(d.expectedOn)}. ${howLong(d)}`),
    h('label', { class: 'check between' }, 'Avvisami', on), h('label', {}, 'Quando', when), h('label', {}, 'Ripeti finché non lo carico', again), preview),
  async () => { state.meta.reminders[d.series] = read(); await saveReminders(on.checked); return true; });
}

// ---------- Sezioni: accendere, spegnere, riordinare ----------
function renderSections(main) {
  const edit = state.sorting, list = edit ? sectionOrder() : activeSections(), off = SECTIONS.filter((s) => !isOn(s));
  main.append(header('Sezioni', { period: false, actions: [h('button', { class: `btn ${edit ? 'primary' : 'fill'} round`, onclick: () => { state.sorting = !edit; render(); } }, edit ? 'Fatto' : 'Riordina')] }));
  const box = h('div', { class: 'section-list' });
  main.append(box);
  list.forEach((s, i) => {
    const text = h('span', { class: 'row-main' }, h('span', { class: 'section-name' }, s.name), h('span', { class: 'row-sub' }, edit ? s.about : state.txs.length ? s.brief().line : s.about));
    if (!edit) { box.append(h('button', { class: 'section-row', onclick: () => go(s.id) }, tile(s.id, s.id, 'lg'), text, icon('right', 18))); return; }
    const move = (step, name, label) => h('button', { class: 'icon-btn', 'aria-label': `${label} ${s.name}`, disabled: i + step < 0 || i + step >= list.length, onclick: () => moveSection(s, step) }, icon(name, 18));
    box.append(h('div', { class: `section-row edit ${isOn(s) ? '' : 'off'}` }, tile(s.id, s.id, 'lg'), text, move(-1, 'upward', 'Sposta in su'), move(1, 'down', 'Sposta in giù'), toggle(isOn(s), `Mostra ${s.name}`, (e) => setSection(s, e.target.checked))));
  });
  if (!edit) box.append(h('button', { class: 'add-section', onclick: () => addSectionSheet(off) }, icon('plus', 20), 'Aggiungi una sezione'));
  main.append(source('Scegli quali vedere e in che ordine: quelle accese compaiono anche nella Home. Spegnerne una non cancella i suoi dati.'));
}
function addSectionSheet(off) {
  openSheet('Aggiungi una sezione', off.length ? h('div', { class: 'section-list' }, ...off.map((s) => h('button', { class: 'section-row plain', onclick: () => { closeDialog(); setSection(s, true); } }, tile(s.id, s.id, 'lg'),
    h('span', { class: 'row-main' }, h('span', { class: 'section-name' }, s.name), h('span', { class: 'row-sub' }, s.about)), icon('plus', 20))))
    : h('p', { class: 'muted' }, 'Le hai già accese tutte. Le sezioni nuove compariranno qui; per nasconderne una tocca Riordina.'));
}

// ---------- Pezzi comuni delle sezioni ----------
// Stesso schema per tutte: un numero grande che risponde alla domanda, un grafico, un elenco che si apre, la fonte.
const lead = (value, sub, ...fields) => h('div', { class: 'lead' }, big(value, sub, 'answer'), fields.filter(Boolean).length ? h('div', { class: 'fields' }, ...fields) : null);
const cols = (cls, ...children) => h('div', { class: `cols ${cls}` }, ...children);
const extra = (name, ...children) => h('details', { class: 'card fold' }, h('summary', {}, name), ...children);
// Dentro un <details> chiuso i grafici non hanno larghezza: si disegnano alla prima apertura.
function onOpen(box, draw) {
  let done = false;
  box.addEventListener('toggle', () => { if (!box.open || done) return; done = true; draw(); });
  return box;
}

// ---------- Risparmi e fasi ----------
function renderSavings(main) {
  const s = totals(), rows = series(), n = s.months || 1, bands = phaseBands(), ms = rows.map((r) => r.month);
  const saved = rows.at(-1)?.cumulative || 0;
  main.append(cols('c12', lead(pct(s.rate), s.rate == null ? 'nessuno stipendio nel periodo' : s.rate < 0 ? 'hai speso più di quello che hai guadagnato' : 'di quello che guadagni resta a te',
    ...(isHidden() ? [field('Spese', euro(s.spending))] : [field('Risparmiati al mese', euro(s.workSavings / n)), field(cap(inThePeriod()), euro(s.workSavings)), field('Retribuzione al mese', euro(s.retributionPerMonth)), field('Spese al mese', euro(s.spending / n))]),
    field('Spostati in investimenti', euro(s.invested)), s.extra ? field('Entrate straordinarie', euro(s.extra)) : null),
  card('main-chart', title(`Accumulato ${inThePeriod()}: ${euro(saved)}`, legend([{ name: 'Risparmio totale', color: COLORS.income }, { name: 'Di cui investito', color: COLORS.invest }])),
    rows.length ? chart((box) => lineChart(box, { months: ms, bands, height: isWide() ? 260 : 200, label: 'Risparmio accumulato e parte investita', series: [
      { name: 'Risparmio totale', color: COLORS.income, area: true, values: rows.map((r) => r.cumulative) }, { name: 'Di cui investito', color: COLORS.invest, dash: true, values: rows.map((r) => r.cumInvested) }],
      extraTip: (i) => [{ name: 'Rimasto sul conto', value: euro(rows[i].cumLiquid) }] })) : null,
    note('Tutte le entrate, anche quelle straordinarie, meno le spese. La parte investita sono gli importi versati, non il valore di mercato. La percentuale invece guarda solo stipendi e compensi: aiuti di famiglia e rimborsi non la gonfiano.'))));

  const cut = s.byCategory.filter((c) => c.total > 0.5 && ['Discrezionali', 'Viaggi'].includes(CATEGORIES.find((x) => x.name === c.name)?.group)).slice(0, 4);
  main.append(cols('c11', phasesCard(), card('', title('Dove potresti risparmiare'), h('p', { class: 'muted small' }, `Le voci non essenziali che pesano di più ${inThePeriod()}.`),
    cut.length ? h('div', { class: 'rows' }, ...cut.map((c) => row({ look: categoryLook(c.name, 'spesa'), name: c.name, sub: isHidden() ? null : `${euro(c.perMonth)} al mese`, value: euro(c.total), onclick: () => toCategory(c.name) }))) : h('p', { class: 'muted' }, 'Nessuna nel periodo.'))));

  const flows = [{ name: 'Stipendio e compensi', color: COLORS.income, key: 'work' }, { name: 'Spese', color: COLORS.spend, key: 'spending' }, { name: 'Investimenti', color: COLORS.invest, key: 'invested' }, { name: 'Entrate straordinarie', color: COLORS.extra, key: 'extra' }];
  const box = h('div', { class: 'chart' });
  main.append(onOpen(extra('Entrate, spese e investimenti mese per mese', legend(flows), box, h('p', { class: 'muted small' }, 'Gli stipendi stanno nel mese in cui li hai guadagnati.')),
    () => lineChart(box, { months: ms, bands, height: 230, label: 'Entrate, spese e investimenti per mese', series: flows.map((f) => ({ ...f, values: rows.map((r) => r[f.key]) })) })));
  if (state.phases.length > 1) main.append(phaseTables());
}

function phasesCard() {
  const stats = memo('phases', () => phaseStats(state.stat, state.phases));
  const best = stats.reduce((a, b) => (b.rate != null && (a == null || b.rate > a.rate) ? b : a), null), top = Math.max(best?.rate || 0, 0.01);
  const span2 = (p) => { const a = p.start.slice(0, 4), b = p.end ? p.end.slice(0, 4) : 'oggi'; return a === b ? a : `${a} – ${b}`; };
  return card('', title('In quale fase hai risparmiato di più'),
    stats.length ? h('div', { class: 'phases' }, ...stats.slice().reverse().map((p) => h('details', { class: `phase ${p === best ? 'best' : ''}` },
      h('summary', {}, h('span', { class: 'phase-line' }, h('span', { class: 'row-name' }, p.name, h('span', { class: 'muted small' }, ` ${span2(p)}`)), h('strong', {}, pct(p.rate))), bar((p.rate || 0) / top, p === best ? 'var(--k-risparmi)' : 'var(--k-risparmi-2)', 'thick'),
        isHidden() ? null : h('span', { class: 'row-sub' }, `${euro(p.workSavingsPerMonth)} al mese`)),
      isHidden() ? h('p', { class: 'muted small' }, 'In percentuale di quello che guadagnavi in questa fase.') : null,
      h('div', { class: 'fields-in' }, isHidden() ? null : field('Retribuzione al mese', euro(p.retributionPerMonth)), field(isHidden() ? 'Spese' : 'Spese al mese', share(p.spendingPerMonth, p.retributionPerMonth)), field(isHidden() ? 'PAC' : 'PAC al mese', share(p.recurringPerMonth, p.retributionPerMonth)), field('Investito una tantum', share(p.investedOneOff, p.retributionPerMonth * p.months)), field('Entrate straordinarie', share(p.extra, p.retributionPerMonth * p.months)), field('Mesi contati', String(p.months))),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => phaseDialog(p) }, 'Modifica'), h('button', { class: 'btn soft', onclick: () => setPeriod(`p:${p.id}`) }, 'Guarda solo questa fase')))))
      : h('p', { class: 'muted' }, 'Aggiungi le fasi della tua vita (stage, ricerca, lavoro attuale) con le date: qui le confronti, e puoi usarle come periodo in tutta l\'app.'),
    h('button', { class: 'btn soft', onclick: () => phaseDialog(null) }, 'Aggiungi una fase'));
}

// Dove cambiano le spese tra una fase e l'altra: gruppi e singole categorie.
function phaseTables() {
  const stats = memo('phases', () => phaseStats(state.stat, state.phases)), draws = [];
  // Con gli importi nascosti ogni fase si misura su quello che guadagnavi allora.
  const rel = (p, v) => (isHidden() ? (p.retributionPerMonth > 0 ? v / p.retributionPerMonth : 0) : v), format = isHidden() ? percent : undefined;
  const max = Math.max(0, ...stats.flatMap((p) => GROUPS.map((g) => rel(p, p.byGroup[g]))));
  const groups = GROUPS.flatMap((g) => {
    const box = h('div', { class: 'chart' });
    draws.push(() => hBarChart(box, { label: `Uscite al mese, ${g}, per fase`, color: COLORS.spend, max, format, items: stats.map((p) => ({ label: p.name, value: rel(p, p.byGroup[g]), detail: `${g}, al mese` })) }));
    return h('div', {}, h('h3', { class: 'subhead' }, g), box);
  });
  const val = (p, name) => (p.byCategory.find((c) => c.name === name) || { perMonth: 0 }).perMonth, sum = (name) => stats.reduce((a, p) => a + val(p, name), 0);
  const cats = [...new Set(stats.flatMap((p) => p.byCategory.map((c) => c.name)))].sort((a, b) => sum(b) - sum(a));
  return onOpen(extra('Confronta le spese tra le fasi', note((isHidden() ? 'In percentuale di quello che guadagnavi in ogni fase.' : 'Euro al mese.') + ' Casa sono affitto e utenze; essenziali spesa, trasporti, auto, salute e tasse; discrezionali ristoranti, delivery, svago, shopping, abbonamenti e regali.'),
    h('div', { class: 'group-charts' }, ...groups),
    h('details', {}, h('summary', {}, 'Categoria per categoria'), h('div', { class: 'table-wrap' }, h('table', { class: 'table sticky-col' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Categoria'), ...stats.map((p) => h('th', { class: 'num' }, p.name)))),
      h('tbody', {}, ...cats.map((c) => h('tr', {}, h('td', {}, c), ...stats.map((p) => h('td', { class: 'num' }, share(val(p, c), p.retributionPerMonth))))))))),
  ), () => draws.forEach((f) => f()));
}

// ---------- Ricorrenti e saldo previsto ----------
const tens = (v) => Math.round(v / 10) * 10; // una stima al centesimo sembrerebbe un saldo vero
const perMonth = (list) => list.reduce((a, s) => a + s.perYear * (s.part ?? 1), 0) / 12; // part: la quota che pago io di una spesa a turno
const fixedCosts = () => repeats().filter((s) => s.active && s.kind === 'spesa' && s.part !== 0);
const everyText = (s) => (s.unit === 'd' ? (s.n === 7 ? 'ogni settimana' : `ogni ${s.n} giorni`) : s.n === 1 ? 'ogni mese' : s.n === 12 ? 'ogni anno' : s.n % 12 ? `ogni ${s.n} mesi` : `ogni ${s.n / 12} anni`);
const turnText = (s) => (s.part == null ? '' : s.part === 0 ? `la paga ${partner()}` : s.part === 1 ? 'ora la paghi tu' : `a turno con ${partner()}`);
const repeatName = (s) => (s.last.theirs ? s.last.op : s.kind === 'investimento' && planName(s.last) ? planName(s.last) : txName(s.last));
// La scelta sta in meta.ui come le altre preferenze: passa da un dispositivo all'altro e vale finché la serie esiste.
const setRepeat = (s, value) => { closeDialog(); const { [s.id]: _, ...rest } = state.meta.ui.recurring || {}; saveUi({ recurring: value ? { ...rest, [s.id]: value } : rest }); };

function repeatSheet(s) {
  const c = s.change, choice = state.meta.ui.recurring?.[s.id];
  openSheet(repeatName(s), h('div', { class: 'form' },
    h('div', { class: 'fields-in' }, field('Importo', `${s.stable ? '' : 'circa '}${euro(Math.abs(s.amount), 2)}`), field('Quando', everyText(s)), isHidden() ? null : field('In un anno', `circa ${euro(Math.abs(s.perYear))}`),
      field(s.active ? 'Prossima volta' : 'Attesa e non vista', s.active && s.next <= new Date().toISOString().slice(0, 10) ? 'dopo l\'ultimo documento' : fmtDate(s.next))),
    s.part != null ? h('p', { class: 'muted small' }, `${cap(turnText(s))}. ${s.part === 0 ? 'Non conta nel saldo previsto del tuo conto.' : s.part === 1 ? 'Nel saldo previsto conta per intero.' : `Nel saldo previsto conta per il ${pct(s.part)}, come nelle ultime volte.`}`) : null,
    c ? h('p', { class: 'callout' }, `${isHidden() ? change(c.to - c.from, c.from) : `Da ${euro(c.from, 2)} a ${euro(c.to, 2)}`}, primo addebito nuovo ${longDate(c.date)}.`) : null,
    h('h3', { class: 'subhead' }, s.items.length > 12 ? `Ultimi 12 di ${s.items.length}` : 'Tutti i movimenti'),
    h('div', { class: 'fields-in' }, ...s.items.slice(-12).reverse().map((t) => field(`${fmtDate(t.date)}${s.part == null ? '' : t.theirs ? `, ${partner()}` : ', tu'}`, euro(t.amount, 2)))),
    !s.active && !s.other ? h('p', { class: 'muted small' }, 'Si è fermata: la paghi ancora, o adesso la paga qualcun altro?') : null,
    h('div', { class: 'btn-row' },
      !s.active && !s.other && s.part == null ? h('button', { class: 'btn primary', type: 'button', onclick: () => { setRepeat(s, 'altro'); toast('Fatto: non conta nel saldo previsto.'); } }, `La paga ${partner('un\'altra persona')}`) : null,
      !s.active ? h('button', { class: `btn ${s.part == null && !s.other ? 'soft' : 'primary'}`, type: 'button', onclick: () => setRepeat(s, 'si') }, 'Conta ancora') : choice === 'si' ? h('button', { class: 'btn soft', type: 'button', onclick: () => setRepeat(s) }, 'Non contarla più') : null,
      h('button', { class: 'btn soft', type: 'button', onclick: () => { setRepeat(s, 'no'); toast('Tolta dalle ricorrenti.'); } }, 'Non è ricorrente'))));
}
const repeatRow = (s, sub) => row({ look: lookOf(s.last), name: repeatName(s), sub: sub || [cap(everyText(s)), turnText(s)].filter(Boolean).join(' · '), value: `${s.stable ? '' : '≈ '}${euro(Math.abs(s.amount), 2)}`, valueClass: s.amount > 0 ? 'good' : '', onclick: () => repeatSheet(s) });

function renderRecurring(main) {
  const f = outlook(), all = repeats(), fixed = fixedCosts(), hidden = Object.values(state.meta.ui.recurring || {}).filter((v) => v === 'no').length;
  const end = Object.values(balances()).map((b) => b.date).sort()[0];
  main.append(...(f && !f.short ? within(f.start, () => outlookCards(f)) : [card('', title('Quanto ti resta a fine mese'), h('p', { class: 'muted' }, !f ? 'Per la previsione serve il saldo scritto in un estratto conto: caricane uno da Documenti.'
    : `L'ultimo saldo è di ${f.age} giorni fa e prima ci sono troppo pochi movimenti per arrivare fino a oggi con una stima. Carica un estratto conto più recente o altri più vecchi.`), h('button', { class: 'btn soft', onclick: () => go('documenti') }, 'Vai a Documenti'))]));

  const past = within(f?.start, () => pastCard(f));
  if (past) main.append(past);

  // Rincari dell'ultimo anno di dati.
  const yearAgo = end ? globalThis.FinanzeExpected.addMonths(end, -12) : '';
  const raised = fixed.filter((s) => s.change && s.change.to > s.change.from && s.change.date > yearAgo);
  if (raised.length) main.append(card('', title('Rincari'), h('div', { class: 'rows' }, ...raised.map((s) => row({ look: lookOf(s.last), name: repeatName(s), sub: `${isHidden() ? '' : `Da ${euro(s.change.from, 2)} a ${euro(s.change.to, 2)} · `}${longDate(s.change.date)}`,
    value: isHidden() ? change(s.change.to - s.change.from, s.change.from) : `+${euro((s.change.to - s.change.from) * s.perYear / s.amount, 0)}`, valueSub: isHidden() ? 'sul prezzo' : 'in un anno', valueClass: 'warn', onclick: () => repeatSheet(s) })))));

  const list = (items) => h('div', { class: 'rows' }, ...items.map((s) => repeatRow(s)));
  const left = card('', title('Uscite fisse', fixed.length ? h('span', { class: 'muted small' }, `circa ${euro(-perMonth(fixed))} al mese`) : null), fixed.length ? list(fixed) : h('p', { class: 'muted' }, 'Nessuna uscita che si ripete con regolarità. Di solito servono almeno tre pagamenti.'),
    note('Una spesa entra qui quando i suoi movimenti tornano a distanze regolari. Toccala per vedere i pagamenti o per toglierla.'));
  const inflow = all.filter((s) => s.active && s.kind === 'entrata'), plans = all.filter((s) => s.active && s.kind === 'investimento');
  // Una serie appena interrotta può essere una disdetta, oppure un pagamento passato altrove: lo sa solo la persona.
  const gone = all.filter((s) => !s.active && !s.other && s.kind !== 'escluso' && yearAgo && s.last.date > yearAgo);
  const away = all.filter((s) => s.other || (s.active && s.part === 0));
  const more = [away.length ? card('', title(`Le paga ${partner('un\'altra persona')}`), h('p', { class: 'muted small' }, 'Non contano nel saldo previsto del tuo conto.'), h('div', { class: 'rows' }, ...away.map((s) => repeatRow(s, s.other ? `Ultima tua ${longDate(s.last.date)}` : ''))),
    state.pair ? null : notice('Aggiungi la persona con cui dividi la casa', () => go('coppia'))) : null, inflow.length ? card('', title('Entrate regolari'), list(inflow)) : null, plans.length ? card('', title('Investimenti regolari'), list(plans)) : null].filter(Boolean);
  const ended = gone.length ? card('', title('Non si vedono più'), h('p', { class: 'muted small' }, 'Erano regolari e poi si sono fermate. Non contano nella previsione: se una continua, toccala.'), h('div', { class: 'rows' }, ...gone.map((s) => repeatRow(s, `Ultima volta ${longDate(s.last.date)}`)))) : null;
  const side = ended || more.length ? h('div', { class: 'stack' }, ...(ended ? [ended] : more)) : null;
  main.append(side ? cols('c11', h('div', { class: 'stack' }, left, ...(ended ? more : [])), side) : left);
  if (hidden) main.append(h('button', { class: 'btn soft', onclick: () => saveUi({ recurring: Object.fromEntries(Object.entries(state.meta.ui.recurring).filter(([, v]) => v !== 'no')) }) }, hidden === 1 ? 'Rimetti quella che hai tolto' : `Rimetti le ${hidden} che hai tolto`));
}

// Quanto ci ha preso: previsto e vero, uno accanto all'altro, e com'è cambiata la previsione in corso.
function pastCard(f) {
  const list = review(allForecasts(), balances(), state.txs, repeats()), hits = list.filter((x) => x.inside).length;
  const now = f && !f.short ? Object.values(state.meta.forecasts).filter((x) => x.until === f.until && x.from < f.from).sort((a, b) => (a.from < b.from ? 1 : -1)) : [];
  if (!list.length && !now.length) return null;
  const line = (x) => row({ name: `Al ${fmtDate(x.until)}`, sub: `Previsti ${euro(tens(x.end))}${x.inside ? '' : `, ${x.diff > 0 ? 'più' : 'meno'} del previsto`}`, value: euro(x.actual), valueSub: x.inside ? 'nell\'intervallo' : signed(tens(x.diff)), valueClass: x.inside ? 'good' : 'warn', onclick: () => forecastSheet(x) });
  return card('', title('Com\'erano andate le previsioni', list.length ? h('span', { class: 'muted small' }, `${hits} su ${list.length} nell'intervallo`) : null), isHidden() && f ? h('p', { class: 'muted small' }, `100% = il saldo al ${fmtDate(f.from)}.`) : null,
    now.length ? h('div', { class: 'fields-in' }, h('p', { class: 'muted small' }, `Per il ${longDate(f.until)} prima dicevo:`), ...now.slice(0, 4).map((x) => field(`Con i dati al ${fmtDate(x.from)}`, `≈ ${euro(tens(x.end))}`))) : null,
    list.length ? h('div', { class: 'rows' }, ...list.slice(0, 6).map(line)) : null,
    note(`Ogni previsione che vedi resta salvata com'era. Quando arriva l'estratto conto compare qui accanto al saldo vero. ${list.some((x) => x.rebuilt) ? 'Per i periodi prima che le salvassi, l\'ho rifatta oggi usando solo i movimenti arrivati fino ad allora.' : ''}`));
}
function forecastSheet(x) { within(x.actual, () => forecastBody(x)); }
function forecastBody(x) {
  const s = x.surprise;
  openSheet(`Previsione al ${fmtDate(x.until)}`, h('div', { class: 'form' },
    h('div', { class: 'fields-in' }, field('Saldo vero', euro(x.actual, 2)), field('Previsto', `≈ ${euro(tens(x.end))}`), field('Intervallo', `${euro(tens(x.low))} – ${euro(tens(x.high))}`), field('Con i dati al', fmtDate(x.from))),
    s ? h('p', { class: 'callout' }, `Pesa soprattutto un movimento fuori dal solito: ${txName(s)}, ${euro(s.amount, 2)}, ${longDate(s.date)}.`) : null,
    x.versions.length > 1 ? h('div', { class: 'fields-in' }, h('h3', { class: 'subhead' }, 'Com\'è cambiata'), ...x.versions.map((v) => field(`Con i dati al ${fmtDate(v.from)}`, `≈ ${euro(tens(v.end))}`))) : null,
    x.rebuilt ? h('p', { class: 'muted small' }, 'Rifatta oggi con i soli movimenti arrivati fino ad allora: a quel tempo l\'app non salvava le previsioni.') : null));
}

function outlookCards(f) {
  const old = f.age > 31, amount = (v) => `${v > 0 ? '+' : ''}${euro(tens(v))}`, known = f.events.filter((e) => e.sure).length;
  const line = (sure) => f.months.map((m, i) => (sure ? m.sure : !m.sure || !f.months[i + 1] || !f.months[i + 1].sure) ? m.value : null);
  const before = pastLine(allForecasts(), f.months.map((m) => (m.sure ? m.month : '')));
  const names = [{ name: 'Saldo vero', color: COLORS.income }, { name: 'Stima', color: COLORS.spend }, { name: 'Previsto allora', color: 'var(--k-neutral)' }].slice(0, before.some((v) => v != null) ? 3 : 2);
  return [cols('c12', lead(`≈ ${isHidden() ? change(tens(f.end - f.start), f.start) : euro(tens(f.end))}`, `${isHidden() ? 'sul saldo di partenza, ' : ''}previsti il ${longDate(f.until)}, partendo dal saldo ${old ? `di ${f.age} giorni fa` : `al ${fmtDate(f.from)}`}`,
    field('Di solito tra', `${euro(tens(f.low))} e ${euro(tens(f.high))}`), field(`Saldo vero al ${fmtDate(f.from)}`, euro(f.start, 2)), f.income ? field('Entrate regolari', amount(f.income), 'good') : null, f.fixed ? field('Uscite fisse', amount(f.fixed)) : null,
    f.invested ? field('Investimenti regolari', amount(f.invested)) : null, field('Altre spese, come al solito', amount(f.other))),
  card('main-chart', title('Saldo a fine mese', legend(names)), isHidden() ? h('p', { class: 'muted small' }, `100% = il saldo al ${fmtDate(f.from)}.`) : null, chart((box) => lineChart(box, { months: f.months.map((m) => m.month), height: isWide() ? 240 : 190, label: 'Saldo vero e stimato a fine mese', series: [
    { ...names[0], area: true, values: line(true) }, { ...names[1], dash: true, values: line(false) }, ...(names[2] ? [{ ...names[2], dash: true, values: before }] : [])] })),
    note(`Parto dall'ultimo saldo scritto nei documenti e aggiungo quello che torna con regolarità${known ? ', con il netto vero per le buste paga già caricate' : ''}. Le altre spese sono stimate da periodi della stessa durata nell'ultimo anno. Restano fuori le spese e gli spostamenti straordinari, come un viaggio grande o un bonifico per investire.`))),
  f.hole ? h('p', { class: 'callout' }, `Tra l'estratto conto del ${fmtDate(f.from)} e i movimenti dal ${fmtDate(f.hole)} manca un pezzo: parto dall'estratto.`) : null,
  f.left ? h('p', { class: 'callout' }, `${f.left === 1 ? 'Un conto resta' : `${f.left} conti restano`} fuori: l'ultimo saldo è troppo vecchio per una stima.`) : null,
  old ? notice(`Il saldo di partenza è di ${f.age} giorni fa: carica i movimenti recenti per una stima più precisa`, () => go('documenti')) : null].filter(Boolean);
}

// ---------- Casa ----------
const HOUSE_LOOK = { 'Affitto, condominio e Tari': 'casa', 'Bollette, internet e telefono': 'bolt', 'Arredo e altro per la casa': 'sofa' };
const byMonthOf = (entries) => { const m = new Map(); for (const e of entries) m.set(e.date.slice(0, 7), (m.get(e.date.slice(0, 7)) || 0) + e.value); return m; };

function renderHouse(main) {
  const { house } = homeAndTrips(), perMonth = house.total / (house.months || 1);
  const all = house.lines.flatMap((l) => l.entries).sort((a, b) => (a.date < b.date ? 1 : -1)), rows = filled(byMonthOf(all));
  const before = nextTo(-1), range = before && periodRange(before), prev = range && houseAndTrips(splitData(), range.from, range.to).house;
  const was = prev?.months ? prev.total / prev.months : null;
  main.append(cols('c12', lead(isHidden() ? ofEarned(house.total).value : `${euro(perMonth)} al mese`, `${isHidden() ? `${earnedWhole().of}, ` : ''}${state.split ? 'la tua quota' : 'dal conto'}`, isHidden() ? null : field(`Totale ${inThePeriod()}`, euro(house.total)),
    was != null && !isHidden() ? field(`Al mese ${inThePeriod(before)}`, euro(was)) : null, was != null && house.months ? (isHidden() ? field(`Al mese, rispetto a ${periodLabel(before)}`, change(perMonth - was, was)) : field('Differenza', `${signed(perMonth - was)} al mese`)) : null,
    house.months ? field('Mesi con spese di casa', String(house.months)) : null),
  card('main-chart', title(barsTitle(rows)), rows.length ? monthBars(rows, [{ name: 'Casa', color: 'var(--k-casa)' }], { label: 'Spese di casa, mese per mese', height: isWide() ? 240 : 150 }) : h('p', { class: 'muted' }, 'Nessuna spesa di casa nel periodo.'))));
  main.append(...placeLinks('casa'));
  if (!all.length && !house.food) { if (!state.split) main.append(splitwiseHint()); return; }
  const lines = house.lines.filter((l) => l.entries.length && Math.abs(l.total) > 0.5), top = Math.max(...lines.map((l) => l.total), 1);
  main.append(cols('c11', card('', title('Dove vanno'), h('div', { class: 'opens' }, ...lines.map((l) => houseRow(l, top)), Math.abs(house.food) > 0.5 ? foodRow(house) : null)),
    card('', title('Ultime spese'), h('div', { class: 'rows' }, ...all.slice(0, 6).map((e) => row({ name: e.desc, sub: `${shortDay(e.date)} · ${e.from || 'dal conto'}${e.by ? `, ${payer(e.by)}` : ''}`, value: euro(e.value, 2) }))),
      house.homes.length > 1 ? h('details', {}, h('summary', {}, 'Divise per gruppo'), h('div', { class: 'fields-in' }, ...house.homes.map((x) => field(x.name || 'Solo dal conto', euro(x.value))))) : null,
      source(state.split ? 'La tua quota delle spese divise, chiunque le abbia pagate, più quello che hai pagato solo tu dal conto.' : 'Per ora solo quello che è uscito dal conto.'))));
  if (!state.split) main.append(splitwiseHint());
}
const splitwiseHint = () => notice('Dividi le spese su Splitwise? Collegalo per vedere solo la tua quota', () => toSettings('splitwise'));

const openHead = (look, name, sub, value, share, color) => h('summary', { class: 'row' }, tile(...look), h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, name), sub ? h('span', { class: 'row-sub' }, sub) : null, share != null ? bar(share, color) : null), h('span', { class: 'row-end' }, h('span', { class: 'row-value' }, euro(value))));
const partRow = (c, top) => h('div', { class: 'part' }, h('span', { 'aria-hidden': 'true' }, c.icon), h('span', {}, c.name), bar(c.value / top, 'var(--k-casa)'), h('strong', {}, euro(c.value)));
function monthsIn(box, name, byMonth) {
  const rows = filled(byMonth);
  if (rows.length < 3) return box;
  const c = h('div', { class: 'chart' });
  box.append(c);
  return onOpen(box, () => lineChart(c, { months: rows.map((r) => r.month), height: 170, label: `${name}, mese per mese`, series: [{ name, color: 'var(--k-casa)', values: rows.map((r) => r.values[0]) }] }));
}
// Una voce di casa: aprendola le sotto-voci, l'andamento e le singole spese.
function houseRow(l, total) {
  const entries = l.entries.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  const first = entries.at(-1).date.slice(0, 7), last = entries[0].date.slice(0, 7), n = monthRange(first, last).length;
  const top = Math.max(...l.parts.map((c) => c.value), 1);
  const box = h('details', { class: 'open-row' }, openHead([HOUSE_LOOK[l.name], 'casa'], l.name, n > 1 && !isHidden() ? `${euro(l.total / n)} al mese` : n > 1 ? `in ${n} mesi` : monthLabel(first), l.total, l.total / total, 'var(--k-casa)'), ...l.parts.map((c) => partRow(c, top)));
  if (n > 1) box.append(h('p', { class: 'muted small' }, `${cap(monthName(first))} – ${monthName(last)}`));
  monthsIn(box, l.name, byMonthOf(entries));
  box.append(h('details', { class: 'entries' }, h('summary', {}, `Singole spese (${entries.length})`),
    h('div', { class: 'rows' }, ...entries.map((e) => row({ name: e.desc, sub: `${fmtDate(e.date)} · ${e.from || 'dal conto'}${e.by ? `, ${payer(e.by)}` : ''}`, value: euro(e.value, 2) })))));
  return box;
}
function foodRow(house) {
  const box = h('details', { class: 'open-row' }, openHead(categoryLook('Spesa alimentare'), 'Spesa alimentare', 'a parte, non è nel totale', house.food));
  monthsIn(box, 'Spesa alimentare', house.foodMonths);
  box.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => toCategory('Spesa alimentare') }, 'Vedi i movimenti')));
  return box;
}

// ---------- Viaggi ----------
const tripDatesText = (t) => (t.from === t.to ? fmtDate(t.from) : `${fmtDate(t.from).slice(0, 5)} – ${fmtDate(t.to)}`);
// "8 – 17 agosto 2026", "28 aprile – 3 maggio 2026"
function tripWhen(t) {
  const [d1, m1, y1] = longDate(t.from).split(' '), [, m2, y2] = longDate(t.to).split(' ');
  if (t.from === t.to) return longDate(t.to);
  return `${d1}${m1 === m2 && y1 === y2 ? '' : ` ${m1}${y1 === y2 ? '' : ` ${y1}`}`} – ${longDate(t.to)}`;
}
const tripDays = (t) => Math.round((Date.parse(t.to) - Date.parse(t.from)) / 86400000) + 1;
// Google Foto non fa più leggere la libreria alle app: si apre la sua ricerca sul mese del viaggio.
const photoSearch = (t) => `https://photos.google.com/search/${encodeURIComponent(longDate(t.from).replace(/^\d+ /, ''))}`;
const TRIP_LOOK = { Alloggio: 'bed', Voli: 'viaggi', Trasporti: 'train', 'Auto e carburante': 'car', 'Ristoranti e bar': 'rest', 'Spesa alimentare': 'food', Attività: 'ticket', 'Acquisti e regali': 'gift', Altro: 'dots' };

function renderTrips(main) {
  const { trips } = homeAndTrips(), n = trips.list.length, splitwise = state.meta.splitwise.groups.length > 0;
  main.append(h('div', { class: 'lead plain' }, big(isHidden() ? ofEarned(trips.total).value : euro(trips.total), `${isHidden() ? `${earnedWhole().of}, ` : ''}${n ? plural(n, 'viaggio', 'viaggi') : isHidden() ? 'nessun viaggio riconosciuto' : 'Nessun viaggio riconosciuto'} ${inThePeriod()}${state.split ? ', la tua quota' : ', dal conto'}`, 'answer')));
  if (n) main.append(h('div', { class: 'trips' }, ...trips.list.map((t) => h('button', { class: 'trip-card', onclick: () => go(routeOf('viaggi', t.id)) }, h('span', { class: 'trip-img' }, scene(t.name, t.id)),
    h('span', { class: 'trip-text' }, h('span', { class: 'row-main' }, h('span', { class: 'trip-name' }, t.name), h('span', { class: 'row-sub' }, tripWhen(t))), h('span', { class: 'row-end' }, h('span', { class: 'row-value' }, euro(t.total)), h('span', { class: 'row-sub' }, isHidden() ? 'dei viaggi' : `${euro(t.total / tripDays(t))} al giorno`)))))));
  if (Math.abs(trips.other) > 0.5) main.append(card('', title(n ? 'Altri viaggi, dal conto' : 'Mese per mese, dal conto', h('strong', {}, euro(trips.other))),
    h('div', { class: 'fields-in' }, ...trips.otherMonths.slice(0, 12).map(([m, v]) => field(cap(monthName(m)), euro(v)))), h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => toCategory('Viaggi') }, 'Vedi i movimenti'))));
  main.append(...placeLinks('viaggio'));
  if (!splitwise) { if (!state.pair) main.append(splitwiseHint()); } else {
    const mixed = state.meta.splitwise.groups.filter((g) => g.type === 'misto');
    main.append(h('div', { class: 'btn-row' }, mixed.length ? h('button', { class: 'btn fill', onclick: () => tripDialog(mixed[0], null) }, icon('plus', 18), 'Aggiungi un viaggio') : null, h('button', { class: 'btn fill', onclick: () => toSettings('splitwise') }, 'Gruppi e viaggi di Splitwise')),
      source('Un gruppo Splitwise per viaggio, oppure i viaggi riconosciuti dentro un gruppo di spese miste. Le spese pagate dal conto in quei giorni con categoria Viaggi finiscono nel viaggio giusto.'));
  }
}

// Un viaggio intero, anche se una parte delle spese cade fuori dal periodo scelto.
function renderTrip(main) {
  const t = houseAndTrips(splitData()).trips.list.find((x) => x.id === state.arg);
  if (!t) { state.arg = ''; history.replaceState({ trail: [...(history.state?.trail || ['']).slice(0, -1), 'viaggi'] }, '', '#viaggi'); main.append(header('Viaggi', { back: 'sezioni' })); renderTrips(main); return; }
  if (isHidden()) useWhole({ value: t.total, text: 'quanto hai speso in questo viaggio' });
  main.append(header(t.name, { back: 'viaggi', period: false }));
  const top = Math.max(...t.cats.map((c) => c.value), 1), album = t.album && albumUrl(t.album);
  const items = (state.split?.items || []).filter((x) => x.trip?.id === t.id).sort((a, b) => b.quota + b.rest - a.quota - a.rest);
  const here = homeAndTrips().trips.list.find((x) => x.id === t.id)?.total;
  const linkBtn = (href, text) => h('a', { class: 'btn soft', href, target: '_blank', rel: 'noopener noreferrer' }, icon('photo', 20), text);
  main.append(h('div', { class: 'trip-hero' }, scene(t.name, t.id)),
    h('div', { class: 'trip-lead' }, isHidden() ? big(share(t.total, monthWhole().value), `di ${monthWhole().text}. ${tripWhen(t)}`, 'answer') : big(euro(t.total), `${tripWhen(t)}, ${euro(t.total / tripDays(t))} al giorno`, 'answer'),
      h('div', { class: 'btn-row' }, linkBtn(album || photoSearch(t), album ? 'Apri le foto del viaggio' : 'Cerca le foto'), h('button', { class: 'btn soft', onclick: () => (t.group.shared ? placeDialog(placeOf(t.group.place)) : tripDialog(t.group, t.source)) }, album || t.group.shared ? 'Modifica' : 'Modifica o collega album'), tripPerson(t))),
    cols('c11', card('', title('Per categoria'), h('div', { class: 'rows' }, ...t.cats.map((c) => row({ look: [TRIP_LOOK[c.name] || 'dots', 'viaggi'], name: c.name, value: euro(c.value), share: c.value / top, color: 'var(--k-viaggi)' })))),
      items.length ? card('', title('Le spese più grandi'), h('div', { class: 'rows' }, ...items.slice(0, 6).map((x) => row({ name: x.row.desc, sub: `${shortDay(x.date)}${isHidden() ? '' : ` · in tutto ${euro(x.row.cost)}`}${x.group.shared ? `, ${payer(x.row.mine ? 'tu' : x.group.members[1])}` : ''}`, value: euro(x.quota + x.rest, 2) }))),
        items.length > 6 ? h('details', {}, h('summary', {}, `Tutte le altre (${items.length - 6})`), h('div', { class: 'rows' }, ...items.slice(6).map((x) => row({ name: x.row.desc, sub: `${shortDay(x.date)}${isHidden() ? '' : ` · in tutto ${euro(x.row.cost)}`}`, value: euro(x.quota + x.rest, 2) })))) : null) : null),
    source(isHidden() ? `La tua quota è il ${share(t.split, t.cost)} delle spese divise.` : `La tua quota è ${euro(t.split)} su ${euro(t.cost)} di spese divise${Math.abs(t.own) > 0.5 ? `, più ${euro(t.own)} pagati solo da te` : ''}.${here != null && Math.abs(here - t.total) > 0.5 ? ` ${cap(inThePeriod())} ne cadono ${euro(here)}.` : ''}`));
}

// ---------- Coppia ----------
// Una persona con cui dividi case e viaggi. La logica, e cosa finisce nel file in comune, è in couple.js; qui le schermate.
const hasCouple = () => !!state.meta.couple?.space;
const coupleFile = () => state.meta.couple?.space?.file;
const partner = (none = 'l\'altra persona') => state.meta.couple?.space?.name || none;
const payer = (by) => (by === 'tu' ? 'pagata da te' : `pagata da ${by}`);
function balanceText(long) {
  const v = state.pair.balance;
  if (Math.abs(v) < 0.5) return 'siete in pari';
  return v > 0 ? (long ? `${partner()} ti deve` : `te li deve ${partner()}`) : long ? `Devi a ${partner()}` : `li devi a ${partner()}`;
}
const placeOf = (id) => state.pair?.places.find((p) => p.id === id);
const placeLook = (p) => [p.type === 'casa' ? 'casa' : 'viaggi', p.type === 'casa' ? 'casa' : 'viaggi'];
const placeWhen = (p) => (p.type === 'viaggio' ? tripWhen(p) : `${p.to ? `${fmtDate(p.from)} – ${fmtDate(p.to)}` : `dal ${longDate(p.from)}`}`);
// Spese da confermare. In un viaggio le ricorrenti (abbonamenti, affitto) non c'entrano.
const pairAsks = () => memo('asks', () => (state.pair?.places.length ? suggestions(state.meta.couple, state.pair.places, state.txs, state.taken, new Set(repeats().flatMap((s) => s.items.map((t) => t.id)))) : []));

async function saveCouple(change) {
  const next = { ...state.meta.couple }, now = new Date().toISOString();
  for (const [k, v] of Object.entries(change)) if (v === null) delete next[k]; else next[k] = { ...v, updatedAt: now };
  state.meta.couple = next;
  await db.setMeta('couple', next);
  render();
}
// Da quando si contano le spese insieme: dopo l'ultima già su Splitwise, altrimenti dall'inizio dell'anno dei dati.
function coupleStart() {
  const last = state.meta.splitwise.groups.filter((g) => g.type !== 'ignora').map((g) => span(g).to).sort().at(-1);
  return last ? globalThis.FinanzeExpected.addDays(last, 1) : `${(dataBounds(state.txs)?.max || todayIso()).slice(0, 4)}-01-01`;
}

function coupleDialog(then) {
  const s = state.meta.couple.space;
  const input = (value, attrs) => h('input', { class: 'input', value: value || '', ...attrs });
  const name = input(s?.name, { required: true, placeholder: 'Nome' }), bank = input(s?.bank, { placeholder: 'Nome e cognome, come nei bonifici' });
  const me = input(s?.me || state.meta.splitwise.me, { required: true, placeholder: 'Il tuo nome' }), since = input(s?.since || coupleStart(), { type: 'date', required: true });
  openDialog(s ? 'Chi siete' : 'Con chi dividi le spese?', h('div', { class: 'form' },
    h('label', {}, 'La persona con cui dividi', name), h('label', {}, 'Come compare nei tuoi bonifici', bank),
    h('p', { class: 'muted small' }, 'Facoltativo: serve a riconoscere i soldi che vi passate. Sono pareggi, non spese.'),
    h('label', {}, 'Tu come ti chiami', me), s?.role === 'b' ? null : h('label', {}, 'Conta i bonifici tra voi dal', since)), async () => {
    if (!name.value.trim() || !me.value.trim() || !since.value) { toast('Scrivi i due nomi e la data.'); return false; }
    await saveCouple({ space: { role: 'a', ...s, name: name.value.trim(), bank: bank.value.trim(), me: me.value.trim(), since: since.value } });
    if (then) setTimeout(then); // dopo che questa finestra si è chiusa
    return true;
  });
}

// preset: un viaggio di Splitwise da continuare, o il tipo già scelto.
function placeDialog(p, preset = {}) {
  const v = p || { type: 'casa', name: '', to: '', a: 50, ...preset }, role = state.meta.couple.space.role;
  const name = h('input', { class: 'input', value: v.name, required: true, placeholder: v.type === 'casa' ? 'Casa' : 'Dove' });
  const type = h('select', { class: 'select', disabled: !!p }, h('option', { value: 'casa' }, 'Casa'), h('option', { value: 'viaggio' }, 'Viaggio'));
  type.value = v.type;
  const from = h('input', { class: 'input', type: 'date', value: v.from || (v.type === 'casa' ? coupleStart() : ''), required: true }), to = h('input', { class: 'input', type: 'date', value: v.to || '' });
  const mine = h('input', { class: 'input', type: 'number', min: 5, max: 95, step: 'any', value: role === 'a' ? v.a : 100 - v.a, inputmode: 'decimal' });
  const toText = document.createTextNode(''), draw = () => { toText.textContent = type.value === 'casa' ? 'Al (vuoto se ci abitate ancora)' : 'Al'; };
  type.addEventListener('change', () => { if (type.value === 'viaggio' && !v.from) from.value = ''; else if (!from.value) from.value = coupleStart(); draw(); });
  draw();
  openDialog(p ? v.name : 'Una casa o un viaggio insieme', h('div', { class: 'form' }, h('label', {}, 'Cos\'è', type), h('label', {}, 'Nome', name), h('label', {}, 'Dal', from), h('label', {}, toText, to),
    h('label', {}, 'La tua parte, in percentuale', mine),
    v.trip ? h('p', { class: 'muted small' }, 'Le spese già su Splitwise restano lì e non si contano due volte: qui si aggiungono quelle che mancano.') : null), async () => {
    const q = Number(mine.value);
    if (!name.value.trim() || !from.value || (type.value === 'viaggio' && !to.value) || (to.value && to.value < from.value)) { toast('Controlla il nome e le date.'); return false; }
    if (!(q >= 5 && q <= 95)) { toast('La tua parte va da 5 a 95.'); return false; }
    const id = p?.id || uid();
    await saveCouple({ [`place|${id}`]: { ...(p || {}), id, type: type.value, name: name.value.trim(), from: from.value, to: to.value, a: role === 'a' ? q : 100 - q }, ...(v.trip ? { [`trip|${id}`]: { trip: v.trip } } : {}) });
    if (!p) { go(routeOf('coppia', id)); if (pairAsks().some((x) => x.place.id === id)) setTimeout(() => askSheet(id)); }
    return true;
  }, p ? async () => {
    if (!confirm(`Togliere “${p.name}” per tutti e due? I movimenti restano, ma non saranno più divisi.`)) return false;
    await saveCouple({ [`place|${p.id}`]: { ...p, gone: true } });
    if (state.view === 'coppia' && state.arg) go('coppia');
    return true;
  } : null);
}
// "Aggiungi una persona" da Casa o da un viaggio: se è la prima volta si dice prima chi è.
const addPerson = (preset) => (hasCouple() ? placeDialog(null, preset) : coupleDialog(() => placeDialog(null, preset)));
const tripPerson = (t) => {
  const id = t.group.shared ? t.group.place : state.pair?.places.find((p) => state.pair.tripIds[p.id] === t.id)?.id;
  return id ? h('button', { class: 'btn soft', onclick: () => go(routeOf('coppia', id)) }, icon('coppia', 20), `Con ${partner()}`)
    : h('button', { class: 'btn soft', onclick: () => addPerson({ type: 'viaggio', name: t.name, from: t.from, to: t.to, trip: t.id }) }, icon('coppia', 20), 'Aggiungi una persona');
};
function placeLinks(type) {
  const list = (state.pair?.places || []).filter((p) => p.type === type);
  return [...(type === 'casa' ? list.map((p) => notice(`${p.name}, tutte le spese tue e di ${partner()}`, () => go(routeOf('coppia', p.id)))) : []),
    type === 'viaggio' || !list.length ? h('div', { class: 'btn-row' }, h('button', { class: 'btn fill', onclick: () => addPerson({ type }) }, icon('coppia', 18), type === 'casa' ? 'Aggiungi una persona' : `Aggiungi un viaggio con ${partner('un\'altra persona')}`)) : null].filter(Boolean);
}

// Una domanda sola per tutto quello che si può dividere. Nelle case la risposta vale anche per i prossimi pagamenti.
function askSheet(id) {
  const a = pairAsks().find((x) => x.place.id === id);
  if (!a) return;
  const home = a.place.type === 'casa', picks = new Map(a.list.map((x) => [x.key, x.on]));
  const sum = (items) => items.reduce((s, t) => s - t.amount, 0);
  openDialog(`Da dividere con ${partner()}?`, h('div', { class: 'form' },
    h('p', { class: 'muted small' }, home ? `${a.place.name}: quello che spunti si divide, anche le prossime volte. Il resto rimane tuo e non te lo chiedo più.` : `${a.place.name}: spese in quei giorni, o prenotate prima. Quello che non spunti rimane tuo.`),
    h('div', {}, ...a.list.map((x) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: x.on, onchange: (e) => picks.set(x.key, e.target.checked) }),
      h('span', { class: 'grow' }, txName(x.items.at(-1)), h('span', { class: 'muted small block' }, home ? `${x.items[0].category} · ${plural(x.items.length, 'pagamento', 'pagamenti')}` : `${shortDay(x.items[0].date)} · ${x.items[0].category}`)), h('strong', {}, euro(sum(x.items), 2)))))), async () => {
    await saveCouple(Object.fromEntries([...picks].map(([k, on]) => (home ? [`payee|${id}|${k}`, { on }] : [`tx|${k}`, { to: on ? id : '' }]))));
    toast('Fatto.');
    return true;
  });
}

const ITEM_CATS = ['Affitto', 'Casa e utenze', 'Spesa alimentare', 'Ristoranti e bar', 'Trasporti', 'Auto e carburante', 'Svago e sport', 'Viaggi', 'Shopping'];
// Una spesa scritta a mano: contanti, o pagata dall'altra persona finché non carica i suoi documenti.
function itemDialog(p, x) {
  const { role } = state.meta.couple.space, you = role === 'a' ? 'b' : 'a';
  const desc = h('input', { class: 'input', value: x?.desc || '', required: true, placeholder: p.type === 'casa' ? 'Affitto' : 'Cena' });
  const amount = h('input', { class: 'input money', inputmode: 'decimal', value: x ? String(x.amount).replace('.', ',') : '', placeholder: '0,00', required: true });
  const date = h('input', { class: 'input', type: 'date', value: x?.date || (p.type === 'viaggio' ? p.to : todayIso()), max: todayIso(), required: true });
  const cat = h('select', { class: 'select' }, ...ITEM_CATS.map((c) => h('option', { value: c }, c)));
  cat.value = x?.cat || (p.type === 'casa' ? 'Affitto' : 'Viaggi');
  const paid = h('select', { class: 'select' }, h('option', { value: you }, partner()), h('option', { value: role }, 'Tu'));
  paid.value = x?.paid || you;
  const again = h('input', { type: 'checkbox' });
  openDialog(x ? 'Spesa scritta a mano' : 'Aggiungi una spesa', h('div', { class: 'form' }, h('label', {}, 'Cosa', desc), h('label', {}, 'Quanto è costata in tutto', amount), h('label', {}, 'Quando', date), h('label', {}, 'Chi ha pagato', paid), h('label', {}, 'Categoria', cat),
    !x && p.type === 'casa' ? h('label', { class: 'check' }, again, 'Si è ripetuta ogni mese fino a oggi') : null,
    h('p', { class: 'muted small' }, 'Se poi arriva il movimento vero, con lo stesso importo e una data vicina, prende il posto di questa.')), async () => {
    const v = readNumber(amount.value);
    if (!desc.value.trim() || !(v > 0) || !date.value) { toast('Scrivi cosa, quanto e quando.'); return false; }
    const one = (d) => ({ place: p.id, date: d, amount: Math.round(v * 100) / 100, desc: desc.value.trim(), cat: cat.value, paid: paid.value }), change = {};
    if (x) change[`item|${x.code.slice(2)}`] = one(date.value);
    else for (let i = 0, d = date.value; i < 120 && d <= todayIso() && (!i || again.checked) && (!p.to || d <= p.to || !i); d = globalThis.FinanzeExpected.addMonths(date.value, ++i)) change[`item|${uid()}`] = one(d);
    await saveCouple(change);
    return true;
  }, x ? async () => { await saveCouple({ [`item|${x.code.slice(2)}`]: null }); return true; } : null);
}

// Nella scheda di un movimento: dove si divide.
function pairField(t) {
  if (!hasCouple() || state.taken.has(t.id) || (t.amount > 0 && !isPartner(t, state.meta.couple.space) && t.category !== 'Rimborsi tra noi')) return null;
  const now = state.meta.couple[`tx|${t.id}`]?.to ?? (state.pair.mine.moves.includes(t) ? 'pareggio' : state.pair.mine.spent.find((x) => x.t === t)?.place.id || '');
  const pick = h('select', { class: 'select' }, h('option', { value: '' }, 'No, è solo mia'), ...(t.amount < 0 ? state.pair.places.map((p) => h('option', { value: p.id }, p.name)) : []), h('option', { value: 'pareggio' }, 'È un pareggio tra noi'));
  pick.value = now;
  return { el: h('label', {}, `Da dividere con ${partner()}`, pick), save: async () => { if (pick.value !== now) await saveCouple({ [`tx|${t.id}`]: { to: pick.value } }); } };
}

const pairRow = (x, withPlace) => row({ look: x.kind ? ['swap', 'grey'] : categoryLook(x.cat, 'spesa'), name: x.kind ? (x.mine ? `Hai dato a ${partner()}` : `${partner()} ti ha dato`) : x.desc,
  sub: [fmtDate(x.date), x.kind ? 'pareggio' : x.mine ? 'tu' : partner(), withPlace && x.place?.name, x.hand && 'scritta a mano', x.covered && 'già su Splitwise'].filter(Boolean).join(' · '),
  value: euro(x.amount, 2), valueSub: x.kind ? null : `tua parte ${isHidden() ? share(x.quota, x.amount) : euro(x.quota, 2)}`, onclick: () => openPair(x) });
function openPair(x) {
  const { role } = state.meta.couple.space;
  if (x.tx) txDialog(x.tx);
  else if (x.by === role && x.hand && x.place) itemDialog(x.place, x);
  else toast(`Arriva dai dati di ${partner()}: si cambia dalla sua app.`);
}
const rowsOf = (list, n, withPlace) => [h('div', { class: 'rows' }, ...list.slice(0, n).map((x) => pairRow(x, withPlace))),
  list.length > n ? h('details', {}, h('summary', {}, `Tutte le altre (${list.length - n})`), h('div', { class: 'rows' }, ...list.slice(n).map((x) => pairRow(x, withPlace)))) : null];
const askNotices = (id) => pairAsks().filter((a) => !id || a.place.id === id).map((a) => { const n = a.list.filter((x) => x.on).length || a.list.length; return notice(`${a.place.name}: ${plural(n, 'voce', 'voci')} da dividere?`, () => askSheet(a.place.id)); });
// Il saldo è vero solo fin dove si vedono i conti di entrambi.
const halfView = () => (state.pair.until ? null : h('p', { class: 'callout' }, `Finché ${partner()} non carica i suoi documenti vedo solo quello che hai pagato tu e quello che scrivi a mano: il saldo non è ancora completo.`));

function renderCouple(main) {
  if (state.invite) main.append(card('hello', h('h2', {}, 'Ti hanno invitato a dividere le spese'),
    h('p', { class: 'muted' }, 'Vedrete insieme le spese delle case e dei viaggi che avete in comune. Conti, stipendi, investimenti e tutti gli altri movimenti restano solo tuoi.'),
    IN_APP ? h('p', { class: 'warn small' }, 'Da questa finestra Google non lascia accedere: apri il link in Chrome o Safari, dal menu in alto.') : null,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: acceptInvite }, 'Accetta'), h('button', { class: 'btn soft', onclick: () => { dropInvite(); render(); } }, 'Non ora'))));
  if (!hasCouple()) {
    if (!state.invite) main.append(card('hello', h('h2', {}, 'Dividi case e viaggi con una persona'),
      h('p', { class: 'muted' }, 'Scegli una casa o un viaggio: l\'app prende le spese dai movimenti già caricati e tiene il conto di chi deve quanto. Se anche l\'altra persona usa l\'app, ognuno vede lì le spese di tutti e due.'),
      h('p', { class: 'muted' }, 'Conti, stipendi, investimenti e gli altri movimenti restano privati.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => coupleDialog() }, 'Comincia'), h('button', { class: 'btn soft', onclick: pasteInvite }, 'Ho un invito'))));
    return;
  }
  const v = state.pair, b = Math.abs(v.balance), pays = v.items.filter((x) => x.kind), spent = v.items.filter((x) => !x.kind), sum = (list) => list.reduce((a, x) => a + x.amount, 0);
  main.append(h('div', { class: 'lead' }, big(euro(b, 2), balanceText(), 'answer'), h('div', { class: 'fields' }, field('Hai pagato tu', euro(sum(spent.filter((x) => x.mine)))), field(`Ha pagato ${partner()}`, euro(sum(spent.filter((x) => !x.mine)))),
    pays.length ? field('Bonifici tra voi', plural(pays.length, 'pareggio', 'pareggi')) : null)), ...[halfView()].filter(Boolean));
  const asks = askNotices();
  if (asks.length) main.append(card('', title('Da confermare'), h('div', { class: 'notices' }, ...asks)));
  const places = card('', title('Case e viaggi insieme'), v.places.length ? h('div', { class: 'rows' }, ...v.places.map((p) => { const list = spent.filter((x) => x.place.id === p.id);
    return row({ look: placeLook(p), name: p.name, sub: `${placeWhen(p)} · ${plural(list.length, 'spesa', 'spese')}`, value: euro(sum(list)), onclick: () => go(routeOf('coppia', p.id)) }); })) : h('p', { class: 'muted' }, 'Aggiungi la casa in cui vivete o un viaggio: le spese le cerco io tra i movimenti.'),
  h('div', { class: 'btn-row' }, h('button', { class: 'btn fill', onclick: () => placeDialog(null) }, icon('plus', 18), 'Aggiungi una casa o un viaggio')));
  const side = h('div', { class: 'stack' }, v.items.length ? card('', title('Ultime spese'), ...rowsOf(v.items, 6, true).filter(Boolean)) : null, shareCard());
  main.append(cols('c11', places, side));
}

function shareCard() {
  const s = state.meta.couple.space, link2 = h('button', { class: 'btn soft', onclick: () => sendInvite() }, 'Manda di nuovo il link');
  return card('', title('Condivisione'),
    state.coupleError ? h('p', { class: 'warn small strong' }, state.coupleError) : null,
    !s.file ? h('p', { class: 'muted' }, `Per ora lo vedi solo tu. Se ${partner()} usa l'app con il suo account, invitando ${partner()} vedrete le stesse spese.`)
      : h('p', { class: 'muted' }, state.pair.joined ? `Collegato con ${partner()}${state.pair.until ? `, movimenti fino al ${fmtDate(state.pair.until)}` : ', ancora senza movimenti'}. Si aggiorna quando sincronizzi.` : `In attesa che ${partner()} accetti l'invito.`),
    h('div', { class: 'btn-row' }, !s.file ? h('button', { class: 'btn primary', onclick: inviteDialog }, `Invita ${partner()}`) : s.role === 'a' && !state.pair.joined ? link2 : null, h('button', { class: 'btn soft', onclick: () => coupleDialog() }, 'Nomi e date')),
    note(`Nel file in comune vanno solo le spese di queste case e di questi viaggi e i bonifici tra voi: data, descrizione breve, categoria e importo, più la data del tuo ultimo movimento. Dopo l'invito si aggiornano da sole: i prossimi pagamenti a chi hai già confermato e i bonifici tra voi entrano senza un'altra domanda. Conti, saldi, stipendi, investimenti e gli altri movimenti non escono dal tuo account. Il file sta nel Drive di chi ha mandato l'invito.`, 'Cosa vede l\'altra persona'),
    h('button', { class: 'link', onclick: leaveCouple }, 'Smetti di dividere'));
}

function renderPlace(main) {
  const p = placeOf(state.arg);
  if (!p) { state.arg = ''; history.replaceState({ trail: [...(history.state?.trail || ['']).slice(0, -1), 'coppia'] }, '', '#coppia'); main.append(header('Coppia', { back: 'sezioni', period: false })); renderCouple(main); return; }
  const list = state.pair.items.filter((x) => x.place?.id === p.id), sum = (l, k = 'amount') => l.reduce((a, x) => a + x[k], 0);
  if (isHidden()) useWhole({ value: sum(list), text: 'tutte le spese di questa scheda' });
  main.append(header(p.name, { back: 'coppia', period: false }));
  const mine = list.filter((x) => x.mine);
  main.append(h('div', { class: 'lead' }, big(euro(sum(list)), `in tutto, ${placeWhen(p)}`, 'answer'), h('div', { class: 'fields' }, field('Hai pagato tu', euro(sum(mine), 2)), field(`Ha pagato ${partner()}`, euro(sum(list) - sum(mine), 2)), field('La tua parte', euro(sum(list, 'quota'), 2)))),
    ...[halfView()].filter(Boolean), ...askNotices(p.id),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn fill', onclick: () => itemDialog(p) }, icon('plus', 18), 'Aggiungi una spesa'), h('button', { class: 'btn soft', onclick: () => placeDialog(p) }, 'Modifica')));
  const split = state.pair.tripIds[p.id] ? 'Le spese di questo viaggio che stanno su Splitwise sono nella sua pagina in Viaggi.' : '';
  main.append(card('', title('Le spese di tutti e due'), ...(list.length ? rowsOf(list, 30).filter(Boolean) : [h('p', { class: 'muted' }, 'Ancora nessuna spesa. Arrivano dai movimenti che caricate, oppure le aggiungi a mano.')]), split ? source(split) : null));
}

// ---------- Invito e file in comune ----------
const inviteLink = (id) => `${location.origin}${location.pathname}#coppia/invito-${id}`;
const INVITE = 'finanze-invito';
// Un link d'invito aperto resta da parte finché la persona non risponde, anche se prima deve accedere.
function keepInvite() {
  const id = decodeURIComponent(location.hash).match(/^#coppia\/invito-([\w-]{10,})$/)?.[1];
  if (id) { localStorage.setItem(INVITE, id); Object.assign(state, { view: 'coppia', arg: '' }); history.replaceState({ trail: ['coppia'] }, '', '#coppia'); }
  state.invite = localStorage.getItem(INVITE) || '';
  if (state.invite && state.invite === coupleFile()) dropInvite();
  return !!id;
}
function dropInvite() { localStorage.removeItem(INVITE); state.invite = ''; }
function pasteInvite() {
  const box = h('input', { class: 'input', placeholder: 'Incolla il link che hai ricevuto', required: true });
  openDialog('Ho un invito', h('div', { class: 'form' }, h('label', {}, 'Link', box)), async () => {
    const id = box.value.trim().match(/invito-([\w-]{10,})/)?.[1];
    if (!id) { toast('Non è un link d\'invito.'); return false; }
    localStorage.setItem(INVITE, id); state.invite = id; render();
    return true;
  });
}

function inviteDialog() {
  const email = h('input', { class: 'input', type: 'email', required: true, placeholder: 'nome@gmail.com', value: state.meta.couple.space.email || '' });
  openDialog(`Invita ${partner()}`, h('div', { class: 'form' }, h('label', {}, `Account Google di ${partner()}`, email),
    h('p', { class: 'muted small' }, 'Vedrà le spese di queste case e di questi viaggi e i bonifici tra voi, anche quelli dei prossimi documenti, niente altro. Creo un file nel tuo Drive e lo condivido solo con questo indirizzo; poi ti do il link da mandare.')), async () => {
    const to = email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(to)) { toast('Controlla l\'indirizzo.'); return false; }
    setTimeout(() => createInvite(to));
    return true;
  });
}
async function createInvite(email) {
  if (!await signIn() || !await ready()) return;
  try {
    const tokenValue = await driveAccess(true), { account } = state.meta.sync, space = state.meta.couple.space;
    let file = space.file;
    if (!file) {
      state.meta.couple = { ...state.meta.couple, space: { ...space, id: account } };
      refreshSplit();
      file = await drive.createShared(drive.folderIdFrom(state.meta.drive.folder), nextDoc(null, state.meta.couple, state.pair, uid(), new Date().toISOString()), tokenValue);
      await saveCouple({ space: { ...space, id: account, email, file } }); // salvato subito: se la condivisione non riesce non nasce un secondo file
    }
    await drive.shareWith(file, email, tokenValue);
    await syncState();
    sendInvite();
  } catch (err) { logError('coppia', err); toast(`Invito non riuscito: ${err.message || err}`); render(); }
}
function sendInvite() {
  const s = state.meta.couple.space, url = inviteLink(s.file), text = `Dividiamo le spese su Finanze: apri il link e accedi con ${s.email}.`;
  const copy = async () => { try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Link copiato.'); } catch { toast('Non riesco a copiare: tieni premuto sul link.'); } };
  openSheet('Manda il link', h('div', { class: 'form' }, h('p', {}, `Solo ${s.email} può aprirlo. Mandalo a ${partner()} come preferisci.`), h('input', { class: 'input', readonly: true, value: url, 'aria-label': 'Link di invito' }),
    h('div', { class: 'btn-row' }, navigator.share ? h('button', { class: 'btn primary', type: 'button', onclick: () => navigator.share({ text, url }).catch(() => {}) }, 'Condividi') : null, h('button', { class: `btn ${navigator.share ? 'soft' : 'primary'}`, type: 'button', onclick: copy }, 'Copia'))));
}

async function acceptInvite() {
  const id = state.invite;
  if (hasCouple() && (coupleFile() || state.pair.places.length)) { toast('Hai già uno spazio di coppia: prima tocca “Smetti di dividere”.'); return; }
  if (!await signIn(accessHelp) || !await ready()) return;
  try {
    const tokenValue = await driveAccess(true);
    try { await joinCouple(id, tokenValue); } catch (err) {
      if (err.status !== 404 && err.status !== 403) throw err;
      // L'app non vede i file di un altro account finché la persona non li sceglie nella finestra di Google: succede una volta sola.
      drive.loadPicker().catch(() => {});
      openSheet('Ultimo passo', h('div', { class: 'form' }, h('p', {}, 'Google ti mostra il file in comune: toccalo e poi tocca Seleziona. Serve solo questa volta.'),
        h('p', { class: 'muted small' }, 'Se non vedi nessun file, hai fatto l\'accesso con un account diverso da quello invitato.'),
        h('button', { class: 'btn primary large', type: 'button', onclick: async () => {
          closeDialog();
          try { if (await drive.pickShared(id, { project: PROJECT_NUMBER, key: PICKER_KEY }, tokenValue)) await joinCouple(id, tokenValue); } catch (e) { logError('coppia', e); toast(`Invito: ${e.message || e}`); }
        } }, 'Scegli il file')));
    }
  } catch (err) { logError('coppia', err); toast(`Invito: ${err.message || err}`); }
}
async function joinCouple(id, tokenValue) {
  const { doc } = await drive.readShared(id, tokenValue), who2 = await drive.account(tokenValue), { a, b } = doc.people;
  if (doc.version > COUPLE_VERSION) throw new Error('serve una versione più nuova dell\'app: ricarica la pagina.');
  if (a?.id === who2.id) throw new Error('questo spazio l\'hai creato tu: il link va aperto dall\'altra persona.');
  if (b?.id && b.id !== who2.id) throw new Error('un\'altra persona ha già accettato questo invito.');
  dropInvite();
  state.meta.coupleDoc = doc; await db.setMeta('coupleDoc', doc);
  await saveCouple({ space: { role: 'b', id: who2.id, me: who2.name || who2.email.split('@')[0], name: a?.name || 'Altra persona', bank: '', since: a?.since || coupleStart(), file: id } });
  await syncState();
  go('coppia'); render();
  toast(`Ora dividi le spese con ${partner()}.`);
}

async function leaveCouple() {
  const s = state.meta.couple.space;
  if (!confirm(`Smettere di dividere le spese con ${partner()}? ${s.file ? (s.role === 'a' ? 'Il file in comune viene eliminato. ' : 'Le tue spese vengono tolte dal file in comune. ') : ''}I tuoi movimenti restano.`)) return;
  try {
    if (s.file) {
      const tokenValue = await driveAccess(true);
      if (s.role === 'a') await drive.deleteShared(s.file, tokenValue);
      else { const { version, doc } = await drive.readShared(s.file, tokenValue); delete doc.people.b; if (!await drive.writeShared(s.file, version, doc, tokenValue)) throw new Error('il file è in uso: riprova tra poco.'); await drive.quitShared(s.file, s.id, tokenValue).catch(() => {}); }
    }
  } catch (err) { if (err.status !== 404) { toast(`Non riuscito: ${err.message || err}`); return; } } // 404: il file non c'è già più
  state.meta.couple = {}; state.meta.coupleDoc = null; state.coupleError = '';
  await db.setMeta('coupleDoc', null); await db.setMeta('couple', {});
  go('coppia'); render();
}

// Legge la parte dell'altra persona e scrive la mia, se è cambiata. Un problema qui non ferma il resto della sincronizzazione.
async function syncCouple(tokenValue) {
  const file = coupleFile();
  if (!file) return;
  let moved = false;
  try {
    for (let i = 0; ; i++) {
      const { version, doc } = await drive.readShared(file, tokenValue);
      if (doc.version > COUPLE_VERSION) throw new Error('le spese in comune sono state salvate da una versione più nuova dell\'app: ricarica la pagina.');
      if (canon(doc) !== canon(state.meta.coupleDoc)) { state.meta.coupleDoc = doc; await db.setMeta('coupleDoc', doc); moved = true; }
      refreshSplit();
      const next = state.pair && nextDoc(doc, state.meta.couple, state.pair, uid(), new Date().toISOString());
      if (!next) break;
      if (!await drive.writeShared(file, version, next, tokenValue)) { if (i < 4) continue; throw new Error('le spese in comune sono in uso: riprova tra poco.'); }
      state.meta.coupleDoc = next; await db.setMeta('coupleDoc', next); moved = true;
      break;
    }
    if (state.coupleError) moved = true;
    state.coupleError = '';
  } catch (err) {
    logError('coppia', err);
    // Non più condiviso: la copia delle sue spese non resta nemmeno qui.
    const you = state.meta.couple.space?.role === 'a' ? 'b' : 'a';
    if (err.status === 404 && state.meta.coupleDoc?.people[you]) { const { [you]: _, ...people } = state.meta.coupleDoc.people; state.meta.coupleDoc = { ...state.meta.coupleDoc, people }; await db.setMeta('coupleDoc', state.meta.coupleDoc); }
    state.coupleError = err.status === 404 ? `Non vedo più il file in comune: ${partner()} potrebbe aver smesso di condividerlo.` : cap(String(err.message || err));
    moved = true;
  }
  if (moved && !occupied()) redraw();
}

// ---------- Lavoro ----------
// Buste paga: dal lordo al netto, mese per mese, e l'accredito corrispondente sul conto.
const payslipsIn = (from, to) => payslipRows(state.meta.payslips, state.txs).filter((p) => (!from || `${p.month}-28` >= from) && (!to || `${p.month}-01` <= to));
const slipLabel = (p) => (p.kind === 'mensile' ? monthLabel(p.month) : `${p.kind === 'tredicesima' ? '13ª' : '14ª'} ${p.month.slice(0, 4)}`);
const sumOf = (rows, k) => rows.reduce((a, p) => a + (p[k] || 0), 0);
// Quanto è arrivato di stipendio nel periodo, dal conto: c'è anche per i mesi senza busta paga.
function earned() {
  const s = totals();
  return { value: s.salary, sub: s.salaryMonths ? `netti in ${plural(s.salaryMonths, 'mese', 'mesi')}` : 'nessuno stipendio' };
}

function renderWork(main) {
  const e = earned(), { from, to } = periodRange(), rows = slips(), s = totals();
  const gross = sumOf(rows, 'gross');
  main.append(h('div', { class: 'lead plain' }, isHidden() ? big(gross ? share(sumOf(rows, 'net'), gross) : share(e.value, s.work), gross ? `del lordo arriva a te, ${inThePeriod()}` : `${earnedWhole().of}, da stipendi`, 'answer') : big(euro(e.value), `${e.sub}, stipendi arrivati ${inThePeriod()}`, 'answer')));
  const split = rows.length ? (() => {
    const parts = [['Netto a te', sumOf(rows, 'net'), 'var(--k-lavoro)'], ['Tasse', sumOf(rows, 'tax'), 'var(--k-lavoro-2)'], ['Contributi', sumOf(rows, 'inps'), 'var(--k-lavoro-3)'], ['Fondo pensione e altro', sumOf(rows, 'pension') + sumOf(rows, 'other'), 'var(--k-neutral)']].filter(([, v]) => Math.abs(v) > 0.5);
    return card('', title('Dal lordo al netto'), isHidden() ? h('p', { class: 'muted small' }, `100% = il lordo di ${plural(rows.length, 'busta paga', 'buste paga')}.`) : big(euro(sumOf(rows, 'net')), `netti su ${euro(gross)} lordi, da ${plural(rows.length, 'busta paga', 'buste paga')}`), splitBar(parts.map(([, value, color]) => ({ value, color }))),
      h('div', { class: 'fields-in' }, ...parts.map(([n, v, c]) => h('div', { class: 'field' }, h('span', { class: 'legend-item' }, h('span', { class: 'legend-key', style: `background:${c}` }), n), h('strong', {}, euro(v), isHidden() ? null : h('span', { class: 'muted small' }, ` ${pct(gross ? v / gross : null)}`))))));
  })() : card('', title('Dal lordo al netto'), h('p', { class: 'muted' }, 'Nessuna busta paga letta nel periodo. Caricale in Documenti: qui vedrai lordo, tasse e contributi mese per mese.'), h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => go('documenti') }, 'Vai a Documenti')));
  const now = isHidden() && compareJobs({ txs: state.txs, payslips: state.meta.payslips, contracts: state.meta.contracts }).jobs.filter((j) => j.source !== 'offerta').at(-1);
  main.append(cols('c32', within(now && now.result.total, compareCard), split));
  if (rows.length) main.append(payslipCard(rows));
  main.append(salaryCard(from, to, s));
}

// Confronto annuo tra lavori: stesso metro per datori, contratti e numero di mensilità diversi.
function compareCard() {
  const { year, known, jobs } = compareJobs({ txs: state.txs, payslips: state.meta.payslips, contracts: state.meta.contracts });
  const real = jobs.filter((j) => j.source !== 'offerta'), current = real.at(-1);
  const top = Math.max(...jobs.map((j) => j.result.total), 1);
  const line = (label, v, sub) => field([label, sub ? h('span', { class: 'small' }, ` ${sub}`) : null], v);
  const out = card('', title('Quanto vale un anno di lavoro', legend([{ name: 'Netto', color: 'var(--k-lavoro)' }, { name: 'TFR e fondo pensione', color: 'var(--k-lavoro-2)' }])));
  if (!jobs.length) out.append(h('p', { class: 'muted' }, 'Quando arrivano stipendi o buste paga, qui trovi ogni lavoro riportato a dodici mesi.'));
  if (isHidden() && current) out.append(h('p', { class: 'muted small' }, '100% = un anno nel lavoro di oggi, con TFR e fondo pensione.'));
  const ordered = [...jobs.filter((j) => j.source === 'offerta'), ...real.slice().reverse()];
  out.append(...[h('div', { class: 'jobs' }, ...ordered.map((j) => {
    const { contract: c, result: r } = j, saved = r.total - r.net;
    const prev = j.source === 'offerta' ? current : real[real.indexOf(j) - 1], d = prev ? r.net - prev.result.net : null;
    return h('details', { class: `job ${j === current ? 'now' : ''}` },
      h('summary', {}, h('span', { class: 'phase-line' }, h('span', { class: 'row-name' }, j.name, j === current ? ', oggi' : ''), h('strong', {}, euro(r.total))),
        splitBar([{ value: r.net, color: 'var(--k-lavoro)' }, { value: saved, color: 'var(--k-lavoro-2)' }], top),
        h('span', { class: 'row-sub' }, [isHidden() ? null : `${euro(r.net / 12)} netti al mese`, c.regime === 'netto' ? `dal conto, su ${c.basis || 12} mesi` : `${isHidden() ? '' : `${euro(c.ral)} lordi, `}${c.months} mensilità${c.monthsSure === false ? ' (da confermare)' : ''}`, j.source === 'offerta' ? 'offerta' : j.edited ? 'corretto a mano' : null].filter(Boolean).join(' · '))),
      h('div', { class: 'fields-in' }, line('Netto in un anno', euro(r.net)), d != null ? line('Rispetto a', isHidden() ? change(d, prev.result.net) : `${signed(d)} (${sPct(d / prev.result.net)})`, prev.name) : null, j.first ? line('Periodo', `${monthLabel(j.first)} – ${monthLabel(j.last)}`) : null,
        ...(c.regime === 'netto' ? [] : [line('Lordo annuo', euro(c.ral)), line('Contributi', `−${euro(r.inps)}`), r.pension ? line('Fondo pensione, quota tua', `−${euro(r.pension)}`) : null,
          r.tax ? line('IRPEF', `−${euro(r.tax)}`, `dopo ${euro(r.credit)} di detrazioni`) : null, r.local ? line('Addizionali', `−${euro(r.local)}`, 'stima') : null, r.bonus ? line('Bonus esentasse', `+${euro(r.bonus)}`) : null,
          r.tfr ? line('TFR', euro(r.tfr), 'tassato quando lo ritiri') : null, r.employer ? line('Fondo pensione, quota azienda', euro(r.employer)) : null])),
      r.back ? h('p', { class: 'small muted' }, `Oggi in busta ti trattengono il ${(c.withheld * 100).toFixed(1).replace('.', ',')}% di IRPEF. Su un anno pieno sono circa ${euro(r.back)} in più del dovuto, che tornano con il conguaglio o con il 730.`) : null,
      h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => contractDialog(j) }, 'Correggi i dati')));
  })),
  h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => contractDialog(null) }, icon('plus', 18), 'Aggiungi un\'offerta')),
  known ? null : h('p', { class: 'warn small' }, `Le regole fiscali di quest'anno non sono ancora nell'app: uso quelle del ${year}.`),
  note(`Dodici mesi pieni, con tutte le mensilità, le detrazioni che spettano (anche se oggi non sono in busta) e le addizionali. Regole fiscali ${year}, senza altri redditi né familiari a carico. Dove c'è solo l'accredito sul conto, è la media degli ultimi 12 mesi riportata all'anno.`)].filter(Boolean));
  return out;
}

function payslipCard(rows) {
  const status = (p) => (p.status === 'ok' ? shortDay(p.tx.date) : p.status === 'atteso' ? 'non ancora importato' : 'non trovato');
  // Con più datori nel periodo due buste paga possono avere lo stesso mese: si scrive anche di chi sono.
  const many = new Set(rows.map((p) => employerFolder(p.employer))).size > 1;
  const names = [['gross', 'Lordo'], ['inps', 'Contributi'], ['tax', 'Tasse'], ['pension', 'Fon.Te.'], ['other', 'Altro'], ['net', 'Netto']];
  const list = rows.slice().reverse(), body = h('tbody');
  const line = (p) => h('tr', {}, h('td', {}, cap(slipLabel(p)), many ? h('div', { class: 'muted small' }, cap(employerFolder(p.employer))) : null), ...names.map(([k]) => h('td', { class: 'num' }, share(p[k], p.gross, 2))), h('td', { class: `num ${p.status === 'manca' ? 'warn' : p.status === 'ok' ? 'good' : ''}` }, status(p)));
  body.append(...list.slice(0, 6).map(line));
  const more = list.length > 6 ? h('button', { class: 'btn soft', onclick: () => { body.append(...list.slice(6).map(line)); more.remove(); } }, `Mostra tutte (${list.length})`) : null;
  return card('', title('Le buste paga', link('Documenti', () => go('documenti'))),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table sticky-col' }, h('thead', {}, h('tr', {}, h('th', {}, 'Mese'), ...names.map(([, l]) => h('th', { class: 'num' }, l)), h('th', { class: 'num' }, 'Sul conto'))), body,
      h('tfoot', {}, h('tr', {}, h('td', {}, 'Totale'), ...names.map(([k]) => h('td', { class: 'num' }, share(sumOf(rows, k), sumOf(rows, 'gross'), 2))), h('td', {}))))),
    more, note((isHidden() ? 'Ogni riga è in percentuale del suo lordo. ' : '') + '“Fon.Te.” è solo la quota trattenuta a te; “Altro” sono fondo sanitario, iscrizioni e arrotondamenti. L\'ultima colonna è il giorno in cui lo stesso importo è arrivato sul conto.'));
}

function salaryCard(from, to, s) {
  const sal = salaryStats(state.txs);
  return within(sal.jobs.at(-1)?.current, () => salaryBody(sal, from, to, s));
}
function salaryBody(sal, from, to, s) {
  const inRange = (m) => (!from || `${m}-15` >= from) && (!to || `${m}-15` <= to);
  const rows = sal.rows.filter((r) => inRange(r.month));
  if (!rows.length) return card('', title('Stipendio e scatti'), h('p', { class: 'muted' }, 'Nessuno stipendio nel periodo. Gli stipendi sono i movimenti nella categoria “Stipendio”.'));
  const have = [...new Set(rows.map((r) => r.month))].sort(), months = monthRange(have[0], have.at(-1));
  const values = months.map((m) => { const rs = rows.filter((r) => r.month === m); return rs.length ? rs.reduce((a, r) => a + r.total, 0) : null; });
  const ev = sal.events.filter((e) => inRange(e.month) && e.type !== 'inizio').reverse();
  const evRow = (e) => row({ name: `${cap(monthLabel(e.month))}, ${e.type}`, sub: `${e.employer}${e.from != null && !isHidden() ? ` · ${euro(e.from, 2)} → ${euro(e.to, 2)}` : ''}`, value: e.from == null ? euro(e.to) : isHidden() ? change(e.to - e.from, e.from) : signed(e.to - e.from), valueSub: e.from != null && !isHidden() ? sPct((e.to - e.from) / e.from) : null, valueClass: e.type === 'aumento' ? 'good' : '' });
  const main = ev.filter((e) => ['aumento', 'riduzione'].includes(e.type)), once = ev.filter((e) => !main.includes(e));
  return card('', title('Stipendio e scatti', isHidden() ? null : h('span', { class: 'muted small' }, `${euro(s.retributionPerMonth)} al mese con 13ª, 14ª e 730`)), isHidden() ? h('p', { class: 'muted small' }, '100% = il tuo netto mensile di oggi.') : null,
    chart((box) => lineChart(box, { months, bands: phaseBands(), height: 200, label: 'Stipendio netto per mese', series: [{ name: 'Stipendio netto', color: 'var(--k-lavoro)', values }],
      extraTip: (i) => rows.filter((r) => r.month === months[i]).map((r) => ({ name: r.employer, value: euro(r.total, 2) })) })),
    h('div', { class: 'rows' }, ...sal.jobs.filter((j) => inRange(j.last) || inRange(j.first)).reverse().map((j) => row({ look: ['lavoro', 'lavoro'], name: j.employer, sub: `${monthLabel(j.first)} – ${monthLabel(j.last)}, ${plural(j.months, 'mese', 'mesi')}`, value: euro(j.current), valueSub: 'netto al mese' }))),
    main.length ? h('div', {}, h('h3', { class: 'subhead' }, 'Aumenti e riduzioni'), h('div', { class: 'rows' }, ...main.map(evRow))) : null,
    once.length ? h('details', {}, h('summary', {}, `Una tantum: 13ª, conguagli e arretrati (${once.length})`), h('div', { class: 'rows' }, ...once.map(evRow))) : null,
    note('Netto accreditato nel mese in cui lo hai guadagnato. Uno scatto è una variazione che resta anche il mese dopo.'));
}

// ---------- Investimenti ----------
// Piani di accumulo ancora attivi: ultima rata entro 45 giorni dall'ultimo movimento.
function activePlans() {
  const inv = investStats(state.txs), b = dataBounds(state.txs);
  if (!b) return { list: [], monthly: 0 };
  const limit = new Date(Date.parse(b.max) - 45 * 86400000).toISOString().slice(0, 10);
  const list = inv.plans.filter((p) => p.last >= limit);
  return { list, monthly: list.reduce((a, p) => a + p.typical, 0) };
}
// Nome di un piano: il fondo del dossier se la sigla del conto (es. "AB12") è stata collegata, altrimenti la causale.
function planLabel(p, pf) {
  const code = Object.keys(pf?.bankCodes || {}).find((c) => p.name.split(' ').includes(c));
  return code ? `${prettyName(pf.bankCodes[code])} (${code})` : p.name.split(' ').map((w) => (/\d/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
}
const prettyName = (n) => n.split(' ').map((w) => (/\d/.test(w) || w.length <= 3 ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
const SHADES = [1, 2, 3, 4, 5].map((i) => `var(--k-inv-${i})`);
const goodBad = (v) => (v > 0 ? 'good' : v < 0 ? 'bad' : '');

function renderInvest(main) {
  const { from, to } = periodRange(), pf = portfolio(), wide = isWide();
  const inv = investStats(state.txs, from, to), s = summarize(state.txs, from, to, { ignoreIncomplete: true }), rows = monthlySeries(state.txs, from, to, { ignoreIncomplete: true });
  const plans = activePlans(), cands = toCheck(), pension = pensionCard();
  const paidLegend = [{ name: 'Valore', color: COLORS.invest }, { name: 'Versato', color: 'var(--k-neutral)' }];
  if (pf) {
    main.append(cols('c12', lead(...(isHidden() ? [sPct(pf.gainPct), 'di guadagno su quanto hai versato'] : [euro(pf.value), [h('strong', { class: goodBad(pf.gain) }, `${signed(pf.gain)}, ${sPct(pf.gainPct)}`), ` su ${euro(pf.paid)} versati`]]),
      income().total ? field('Di cui cedole e plusvalenze', `+${euro(income().total)}`, 'good') : null, field('Piani di accumulo', plans.monthly ? `${euro(plans.monthly)} al mese` : 'nessuno attivo'), field('Ultimo rendiconto', longDate(pf.latest.periodEnd)), field(`Versato ${inThePeriod()}`, euro(inv.net))),
    card('main-chart', title('Valore e versato', legend(paidLegend)), chart((box) => lineChart(box, { months: pf.series.map((x) => x.date.slice(0, 7)), height: wide ? 250 : 190, label: 'Valore e versato del dossier, fine di ogni trimestre', series: [
      { name: 'Valore', color: COLORS.invest, area: true, values: pf.series.map((x) => x.value) }, { name: 'Versato', color: 'var(--k-neutral)', dash: true, values: pf.series.map((x) => x.paid) }],
      extraTip: (i) => [{ name: 'guadagno', value: signed(pf.series[i].value - pf.series[i].paid + pf.series[i].income) }] })))));
    main.append(cols('c32', holdingsCard(pf), pension || plansCard(inv, pf)));
  } else {
    main.append(cols('c12', lead(isHidden() ? ofEarned(inv.net).value : euro(inv.net), `${isHidden() ? `${earnedWhole().of}, ` : ''}versati ${inThePeriod()}, al netto dei rimborsi`, field('Piani di accumulo', plans.monthly ? `${euro(plans.monthly)} al mese` : 'nessuno attivo'), field('Usciti dal conto', euro(inv.totalOut)), field('Rientrati', euro(inv.totalBack)), field('In media al mese', euro(inv.net / (s.months || 1)))),
      card('main-chart', title('Versato nel tempo'), chart((box) => drawPaid(box, rows, wide ? 250 : 190)), source('Dal conto si vede quanto hai versato, non quanto vale. Carica i rendiconti titoli in Documenti per vedere anche il valore.'))),
    pension || '');
  }
  if (income().total) main.append(incomeCard());
  if (cands.length) main.append(checkCard(cands));
  if (!pf || pension) main.append(plansCard(inv, pf));

  if (pf) { const box = h('div', { class: 'chart' }); main.append(onOpen(extra(`Versato dal conto ${inThePeriod()}: ${euro(inv.net)}`, h('div', { class: 'fields-in' }, field('Usciti dal conto', euro(inv.totalOut)), field('Rientrati', euro(inv.totalBack)), field('In media al mese', euro(inv.net / (s.months || 1))), field('Una tantum', euro(s.investedOneOff))), box,
    h('p', { class: 'muted small' }, 'Tutti gli investimenti pagati dal conto, compresi quelli fuori dal dossier Intesa.')), () => drawPaid(box, rows, 200))); }
  // Gli altri versamenti una tantum si vedono lo stesso, a parte: "Dossier e conto a confronto" guarda tutto lo storico.
  const others = investStats(state.txs).oneOff.filter((t) => !inv.oneOff.includes(t));
  const rowsOf = (list) => h('div', { class: 'rows' }, ...list.slice(0, 25).map((t) => txRow(t, { withDate: 'year' })));
  if (inv.oneOff.length || others.length) main.append(extra(`Versamenti una tantum ${inThePeriod()} (${inv.oneOff.length})`, h('p', { class: 'muted small' }, 'Bonifici e sottoscrizioni fuori dai piani, dal più grande. Tocca per correggere.'),
    inv.oneOff.length ? rowsOf(inv.oneOff) : h('p', { class: 'muted' }, 'Nessuno nel periodo scelto.'),
    others.length ? h('div', {}, h('h3', { class: 'subhead' }, `Fuori dal periodo scelto (${others.length})`), rowsOf(others)) : null));
  if (inv.byYear.length > 1) main.append(extra('Anno per anno', h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Anno'), ...INVEST_CATEGORIES.map((c) => h('th', { class: 'num' }, c)), h('th', { class: 'num' }, 'Netto'))),
    h('tbody', {}, ...inv.byYear.map((y) => h('tr', {}, h('td', {}, y.year), ...INVEST_CATEGORIES.map((c) => h('td', { class: 'num' }, euro(y.byCat[c] || 0))), h('td', { class: 'num' }, euro(y.net)))))))));
  if (pf) main.append(portfolioCheck(pf));
}
const drawPaid = (box, rows, height) => lineChart(box, { months: rows.map((r) => r.month), bands: phaseBands(), height, label: 'Versato netto cumulato', series: [{ name: 'Versato', color: COLORS.invest, area: true, values: rows.map((r) => r.cumInvested) }], extraTip: (i) => [{ name: 'nel mese', value: euro(rows[i].invested) }] });

function holdingsCard(pf) {
  const list = pf.holdings.map((x, i) => ({ ...x, color: SHADES[Math.min(i, 4)] })).sort((a, b) => b.value - a.value).map((x, i) => ({ ...x, color: SHADES[Math.min(i, 4)] }));
  const weight = (x) => pct(pf.value ? x.value / pf.value : null);
  const dot = (x) => h('span', { class: 'legend-key', style: `background:${x.color}` });
  // Gli ultimi accrediti di ogni strumento; tutti gli altri sono nella scheda "Cedole e plusvalenze".
  const coupons = (x) => [...x.coupons.slice(0, 3).map((c) => h('span', { class: 'row-sub good' }, `${cap(c.what)} del ${fmtDate(c.date)}: +${euro(c.amount, 2)}`)),
    x.coupons.length > 3 ? h('span', { class: 'row-sub' }, `e ${x.coupons.length - 3 === 1 ? 'un altro accredito' : `altri ${x.coupons.length - 3} accrediti`}`) : null];
  const gain = (x) => (isHidden() ? change(x.gain, x.paid) : signed(x.gain));
  const got = (v) => h('td', { class: `num ${goodBad(v)}` }, v ? signed(v) : '–');
  return card('', title('Cosa hai', isHidden() && !isWide() ? h('span', { class: 'muted small' }, 'peso e guadagno') : null), splitBar(list.map((x) => ({ value: x.value, color: x.color }))),
    isWide() ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Strumento'), ...['Peso', 'Versato', 'Valore', ...(pf.income ? ['Cedole'] : []), 'Guadagno'].map((x) => h('th', { class: 'num' }, x)))),
      h('tbody', {}, ...list.map((x) => h('tr', {}, h('td', {}, h('span', { class: 'legend-item strong' }, dot(x), prettyName(x.name)), h('div', { class: 'muted small' }, `${x.kind}${x.isin ? ` · ${x.isin}` : ''}${isHidden() ? '' : ` · ${x.qty.toLocaleString('it-IT')} ${x.kind === 'fondo' ? 'quote' : 'pezzi'}`}`), coupons(x)),
        h('td', { class: 'num' }, weight(x)), h('td', { class: 'num' }, euro(x.paid)), h('td', { class: 'num' }, euro(x.value)), pf.income ? got(x.income) : null, h('td', { class: `num ${goodBad(x.gain)}` }, gain(x))))),
      h('tfoot', {}, h('tr', {}, h('td', {}, 'Totale'), h('td', { class: 'num' }, '100%'), h('td', { class: 'num' }, euro(pf.paid)), h('td', { class: 'num' }, euro(pf.value)), pf.income ? got(pf.income) : null, h('td', { class: `num ${goodBad(pf.gain)}` }, gain(pf))))))
      : h('div', { class: 'rows' }, ...list.map((x) => h('div', { class: 'row' }, h('span', { class: 'hold-dot' }, dot(x)), h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, prettyName(x.name)), h('span', { class: 'row-sub' }, isHidden() ? x.kind : `${weight(x)} del totale, ${x.kind}`), coupons(x)), h('span', { class: 'row-end' }, h('span', { class: 'row-value' }, isHidden() ? weight(x) : euro(x.value)), h('span', { class: `row-sub ${goodBad(x.gain)}` }, gain(x)))))),
    ...pf.closed.map((c) => h('p', { class: 'muted small' }, `${prettyName(c.name)}: non più in portafoglio (spostato con uno switch o rimborsato), ${c.income >= c.paid ? `guadagno realizzato ${euro(c.income - c.paid, 2)}` : `perdita realizzata ${euro(c.paid - c.income, 2)}`}${c.income ? `, cedole comprese` : ''}, già nel totale.`)),
    pf.loose ? h('p', { class: 'muted small' }, `Nel totale ci sono anche ${euro(pf.loose, 2)} di cedole o plusvalenze non collegate a uno di questi strumenti.`) : null,
    source(`Dossier titoli al ${longDate(pf.latest.periodEnd)}.${pf.income ? ` Il guadagno comprende ${euro(pf.income, 2)} di cedole e plusvalenze incassate${pf.lateIncome ? `, di cui ${euro(pf.lateIncome, 2)} dopo quella data: il valore si aggiorna col prossimo rendiconto` : ''}.` : ''}`));
}

// Cedole e plusvalenze arrivate sul conto: soldi già incassati, compresi nel guadagno.
function incomeCard() {
  const { docs, others, last, total } = income();
  const status = (e) => e.status === 'waiting' ? `Documento di Intesa con valuta ${fmtDate(e.date)}: l'accredito comparirà tra i movimenti col prossimo estratto conto (ora arrivano al ${fmtDate(last)}).`
    : e.status === 'missing' ? `L'accredito del ${fmtDate(e.date)} da ${euro(e.total, 2)} non si trova nei movimenti del conto: controlla che non manchi un estratto.`
      : e.onAccount < e.total - 0.005 ? `Il ${fmtDate(e.date)} sul conto sono arrivati ${euro(e.onAccount, 2)} su ${euro(e.total, 2)}: la differenza di solito sono le tasse.` : `Accredito del ${fmtDate(e.date)} ritrovato nel conto.`;
  return card('', title('Cedole e plusvalenze'), big(euro(total, 2), portfolio() ? 'incassati in tutto, già compresi nel guadagno' : 'incassati in tutto'),
    h('div', { class: 'rows' },
      ...docs.slice().reverse().flatMap((e) => e.gains.map((x) => row({ look: ['investimenti', 'investimenti'], name: prettyName(x.name), sub: `${fmtDate(x.date)} · ${cap(x.what)}`, value: `+${euro(x.amount, 2)}`, valueClass: 'good' }))),
      ...others.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map((t) => txRow(t, { withDate: 'year' }))),
    ...docs.slice().reverse().map((e) => h('p', { class: e.status === 'missing' ? 'warn small' : 'muted small' }, status(e))));
}

// Fondo pensione: quello che entra ogni mese dalla busta paga. Dal conto non si vede.
function pensionCard() {
  const all = slips(), rows = all.filter((p) => p.tfrFund || p.pension || p.pensionEmployer);
  if (!rows.length) return null;
  const parts = [['TFR', 'tfrFund', 'var(--k-pens-1)'], ['Azienda', 'pensionEmployer', 'var(--k-pens-2)'], ['Tu', 'pension', 'var(--k-pens-3)']].map(([n, k, color]) => ({ n, k, color, value: sumOf(rows, k) }));
  const total = parts.reduce((a, p) => a + p.value, 0), gross = sumOf(all, 'gross');
  return within(total, () => pensionBody(all, rows, parts, total, gross));
}
function pensionBody(all, rows, parts, total, gross) {
  const digits = isWide() ? 2 : 0;
  const left = sumOf(all, 'tfrCompany'), sum = (p) => parts.reduce((a, x) => a + (p[x.k] || 0), 0);
  return card('', title('Fondo pensione'), big(isHidden() ? share(total, gross) : euro(total), `${isHidden() ? 'del lordo, ' : ''}versati ${inThePeriod()}, non passano dal conto`), isHidden() ? h('p', { class: 'muted small' }, 'Qui sotto 100% = quanto è stato versato al fondo.') : null, splitBar(parts),
    h('div', { class: 'fields-in' }, ...parts.map((p) => h('div', { class: 'field' }, h('span', { class: 'legend-item' }, h('span', { class: 'legend-key', style: `background:${p.color}` }), p.n), h('strong', {}, euro(p.value))))),
    h('details', {}, h('summary', {}, 'Mese per mese'), h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Mese'), ...parts.map((p) => h('th', { class: 'num' }, p.n)), h('th', { class: 'num' }, 'Totale'))),
      h('tbody', {}, ...rows.slice().reverse().map((p) => h('tr', {}, h('td', {}, cap(slipLabel(p))), ...parts.map((x) => h('td', { class: 'num' }, euro(p[x.k] || 0, digits))), h('td', { class: 'num' }, euro(sum(p), digits)))))))),
    source(`Fon.Te., dalle buste paga: sono i versamenti, non il valore della posizione.${left ? ` Altri ${euro(left)} di TFR sono rimasti in azienda.` : ''}`));
}

function plansCard(inv, pf) {
  return card('', title('Piani di accumulo', inv.plans.length ? h('strong', {}, euro(inv.plans.reduce((a, p) => a + p.total, 0))) : null),
    inv.plans.length ? h('div', { class: 'rows' }, ...inv.plans.map((p) => row({ look: ['repeat', 'investimenti'], name: planLabel(p, pf), sub: `${euro(p.typical)} a rata, ${plural(p.count, 'rata', 'rate')} · ${fmtDate(p.first).slice(3)} – ${fmtDate(p.last).slice(3)}`, value: euro(p.total) })))
      : h('p', { class: 'muted' }, 'Nessun versamento ricorrente nel periodo. Se ne hai, controlla che i movimenti siano nella categoria “PAC e fondi”.'));
}

function checkCard(cands) {
  return h('section', { class: 'card', id: 'invest-check' }, title('Bonifici grandi da controllare'),
    h('p', { class: 'muted small' }, 'Sono soldi spostati verso un tuo conto per investire? Se sì contano come risparmio e non come spesa.'),
    h('div', { class: 'cands' }, ...cands.slice(0, 30).map((t) => h('div', { class: 'cand' }, txRow(t, { withDate: true }),
      h('div', { class: 'quick-btns' }, h('button', { class: 'btn primary', onclick: () => txDialog(t, 'Bonifici per investire') }, 'Investimento'),
        h('button', { class: 'btn soft', onclick: async () => { t.investReviewed = true; t.categorizedAt = new Date().toISOString(); await db.putMany('tx', [t]); render(); } }, 'Non lo è'))))));
}

// Dossier titoli e conto a confronto: ogni sottoscrizione dovrebbe avere il suo addebito.
function portfolioCheck(pf) {
  const lastBank = state.txs.reduce((a, t) => (t.date > a ? t.date : a), ''), subsFromBank = pf.subscriptions - pf.switches;
  const linkText = (mv) => {
    if (mv.link?.type === 'bank') return `conto ${fmtDate(mv.link.tx.date)}`;
    if (mv.link?.type === 'switch') return `switch ${mv.dir === 'out' ? 'verso' : 'da'} ${prettyName(mv.link.with.name)}`;
    if (mv.link?.type === 'missing') return 'non trovato nel conto';
    return 'fuori dagli estratti importati';
  };
  return extra(`Dossier e conto a confronto${pf.missing.length ? `: ${pf.missing.length} da controllare` : ''}`,
    h('p', {}, `${pf.linked} versamenti su ${subsFromBank} ritrovati nel conto, stesso importo ed entro una settimana.`
      + (pf.switches ? ` ${pf.switches === 1 ? 'Uno switch tra fondi' : `${pf.switches} switch tra fondi`}: passano da un fondo all'altro senza toccare il conto.` : '')),
    pf.missing.length ? h('p', { class: 'warn small' }, `${pf.missing.length} movimenti del dossier non hanno un movimento corrispondente nel conto: ${pf.missing.map((m) => `${fmtDate(m.date)} ${prettyName(m.name)} ${euro(m.amount, 2)}`).join('; ')}. Controlla che la categoria sia giusta o che non manchi un estratto conto.`) : null,
    pf.uncovered ? h('p', { class: 'muted small' }, `${pf.uncovered} movimenti cadono in periodi senza estratto conto importato.`) : null,
    lastBank > pf.latest.periodEnd ? h('p', { class: 'muted small' }, pf.after.length
      ? `Dopo il ${fmtDate(pf.latest.periodEnd)} il conto mostra ${pf.after.length} versamenti per ${euro(-pf.after.reduce((a, t) => a + t.amount, 0))}: entreranno nel prossimo rendiconto.`
      : `Il conto arriva al ${fmtDate(lastBank)}, il dossier al ${fmtDate(pf.latest.periodEnd)}: il valore aggiornato arriva col prossimo rendiconto.`) : null,
    pf.outside.length ? h('div', {}, h('h3', { class: 'subhead' }, 'Investimenti fuori dal dossier'),
      h('p', { class: 'muted small' }, `Dal ${fmtDate(pf.reports[0].periodStart)}, qualunque sia il periodo scelto, sono usciti dal conto ${euro(-pf.outside.reduce((a, t) => a + t.amount, 0))} per investire altrove (bonifici verso altri conti o broker): qui se ne vede solo l'uscita, non il valore.`),
      h('div', { class: 'rows' }, ...pf.outside.map((t) => txRow(t, { withDate: 'year' })))) : null,
    pf.stampDuty ? h('p', { class: 'muted small' }, `Imposta di bollo sul dossier pagata dal conto: ${euro(pf.stampDuty, 2)}.`) : null,
    h('details', {}, h('summary', {}, `Tutti i movimenti del dossier (${pf.moves.length})`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table compact' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Data'), h('th', {}, 'Strumento'), h('th', { class: 'num' }, 'Importo'), h('th', {}, 'Nel conto'))),
        h('tbody', {}, ...pf.moves.slice().reverse().map((m) => h('tr', {}, h('td', {}, fmtDate(m.date)), h('td', { class: 'wrap' }, `${prettyName(m.name)} · ${m.op.toLowerCase()}`),
          h('td', { class: 'num' }, `${m.dir === 'out' ? '−' : ''}${euro(m.amount, 2)}`), h('td', { class: m.link?.type === 'missing' ? 'warn' : '' }, linkText(m)))))))));
}

// ---------- Patrimonio ----------
const WORTH_COLOR = Object.fromEntries(PARTS.map((p, i) => [p.id, `var(--k-worth-${i + 1})`]));
// I mesi del periodo scelto.
function worthIn() {
  const w = worth(), { from, to } = periodRange(), all = w?.points || [];
  // Il periodo più recente arriva fino all'ultimo dato, anche se buste paga o valori scritti a mano vanno oltre i movimenti.
  const open = !to || to >= dataBounds(state.txs).max;
  const points = all.filter((p) => (!from || p.month >= from.slice(0, 7)) && (open || p.month <= to.slice(0, 7)));
  return { ...w, all, points, last: points.at(-1), first: points.length ? all[all.indexOf(points[0]) - 1] || points[0] : null }; // first: il mese da cui si misura quanto è cresciuto
}
const worthDay = (p) => { const t = new Date().toISOString().slice(0, 10); return longDate(p.date < t ? p.date : t); };

// Da dove viene la cifra di una voce e a quando risale.
function worthText(id, p) {
  const extras = (v, text) => (Math.abs(v || 0) > 0.5 ? text(euro(Math.abs(v))) : '');
  if (id === 'conto') return p.gap ? `Fermo al ${fmtDate(p.asOf)}: manca un estratto conto` : `Saldo al ${fmtDate(p.asOf)}`;
  if (id === 'investimenti') return (p.kind === 'valore' ? `Valore al ${fmtDate(p.asOf)}` : 'Quanto hai versato, non il valore')
    + (p.kind === 'valore' ? extras(p.pending, (v) => `, ${p.pending > 0 ? 'più' : 'meno'} ${v} ${p.pending > 0 ? 'versati' : 'rientrati'} dopo`) : '') + extras(p.unpaid, (v) => `. ${v} non ancora passati dal conto: tolti per non contarli due volte`);
  if (id === 'tfr') return p.list.length ? `${p.kind === 'valore' ? 'Maturato' : 'Somma delle buste paga lette'} a ${monthName(p.asOf.slice(0, 7))}, lordo` : 'Nessun lavoro in corso';
  if (p.typed) return `Valore scritto da te, al ${fmtDate(p.asOf)}${extras(p.added, (v) => `, ${p.added > 0 ? 'più' : 'meno'} ${v} ${p.added > 0 ? 'versati' : 'rientrati'} dopo`)}`;
  return id === 'fondo' ? `Versati fino a ${monthName(p.asOf.slice(0, 7))}, non il valore` : 'Quanto hai versato ad altri conti o broker, non il valore';
}

function renderWorth(main) {
  const w = worthIn(), { points, last, first } = w, wide = isWide();
  if (!last) {
    main.append(card('', title(w.all.length ? `Nessun dato ${inThePeriod()}` : 'Manca un saldo di partenza'), h('p', { class: 'muted' }, w.all.length ? 'Scegli un altro periodo.' : 'Il saldo del conto si legge dagli estratti conto in PDF: l\'Excel dei movimenti non lo riporta.'),
      w.all.length ? null : h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => go('documenti') }, 'Vai a Documenti'))));
    return;
  }
  const grown = last.total - first.total, free = last.total - last.later;
  const used = PARTS.filter((x) => points.some((p) => p.parts[x.id]?.value)), value = (p, id) => p.parts[id]?.value || 0;
  const noReport = (p) => w.missing.some((g) => g.type === 'rendiconto' && p.date >= g.from && p.date < g.to), faded = points.map((p) => p.partial || noReport(p));
  main.append(cols('c12', lead(!isHidden() ? euro(last.total) : first === last ? `${DOTS} €` : change(grown, first.total), isHidden() ? [first === last ? '' : `da ${monthLabel(first.month)}, `, `al ${worthDay(last)}`] : [`al ${worthDay(last)}`, first === last ? '' : [', ', h('strong', { class: goodBad(Math.round(grown)) }, signed(grown)), ` da ${monthLabel(first.month)}`]],
    last.later ? field('Disponibile', euro(free)) : null, last.later ? field('Per il futuro, al lordo delle tasse', euro(last.later)) : null),
  card('main-chart', title('Come è cambiato', legend(used.map((x) => ({ name: x.name, color: WORTH_COLOR[x.id] })))),
    chart((box) => lineChart(box, { months: points.map((p) => p.month), stack: true, faded, height: wide ? 280 : 220, label: 'Patrimonio a fine mese, voce per voce', series: used.map((x) => ({ name: x.name, color: WORTH_COLOR[x.id], values: points.map((p) => value(p, x.id)) })),
      extraTip: (i) => [{ name: 'in tutto', value: euro(points[i].total) }, ...(faded[i] ? [{ name: 'mancano documenti', value: 'Incompleto' }] : [])] })),
    faded.some(Boolean) ? source('Nei mesi più chiari manca un documento: vale l\'ultimo dato conosciuto.') : null)));

  const rows = PARTS.filter((x) => last.parts[x.id]).map((x) => {
    const p = last.parts[x.id], editable = x.id === 'fondo' || x.id === 'altrove';
    return h('div', { class: 'row' }, h('span', { class: 'hold-dot' }, h('span', { class: 'legend-key', style: `background:${WORTH_COLOR[x.id]}` })),
      h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, x.name), h('span', { class: `row-sub ${p.gap ? 'warn' : ''}` }, worthText(x.id, p)),
        x.id === 'conto' && p.list.length > 1 ? p.list.map((a) => h('span', { class: 'row-sub' }, `${a.name || bankOf({}).name}: ${euro(a.value)} al ${fmtDate(a.asOf)}`)) : null,
        (p.gone || []).map((j) => h('span', { class: 'row-sub' }, `${cap(employerFolder(j.name)) || 'Lavoro precedente'}: ${euro(j.value)} non contati, il lavoro è finito`)),
        editable ? link(p.typed ? 'Aggiorna il valore' : 'Scrivi quanto vale', () => valueDialog(x, p)) : null),
      h('span', { class: 'row-end' }, h('span', { class: 'row-value' }, euro(p.value)), isHidden() ? null : h('span', { class: 'row-sub' }, pct(last.total > 0 ? p.value / last.total : null))));
  });
  const absent = PARTS.filter((x) => (x.id === 'altrove' || x.id === 'fondo') && !last.parts[x.id]);
  main.append(cols('c32', card('', title('Di cosa è fatto'), splitBar(used.map((x) => ({ value: value(last, x.id), color: WORTH_COLOR[x.id] }))), h('div', { class: 'rows' }, ...rows),
    absent.length ? h('div', { class: 'btn-row' }, ...absent.map((x) => h('button', { class: 'btn soft small', onclick: () => valueDialog(x, {}) }, icon('plus', 16), x.name))) : null,
    note('Ogni voce usa l\'ultimo documento che la riguarda. Un versamento uscito dal conto passa negli investimenti e non si conta due volte; il TFR che va al fondo pensione sta solo nel fondo. TFR e fondo sono al lordo: le tasse si pagano quando li ritiri. Case, auto, debiti e mutui non ci sono.', 'Come si calcola')),
  worthGaps(w, last)));
  main.append(extra('Mese per mese', h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Mese'), ...used.map((x) => h('th', { class: 'num' }, x.name)), h('th', { class: 'num' }, 'Totale'))),
    h('tbody', {}, ...points.map((p, i) => h('tr', {}, h('td', {}, cap(monthLabel(p.month)), faded[i] ? h('div', { class: 'muted small' }, 'incompleto') : null), ...used.map((x) => h('td', { class: 'num' }, p.parts[x.id] ? euro(value(p, x.id)) : '–')), h('td', { class: 'num' }, euro(p.total)))).reverse())))));
}

// Periodi senza documento e voci ferme: cosa caricare per avere la cifra giusta.
function worthGaps(w, last) {
  const items = w.missing.filter((g) => g.from <= last.date).map((g) => (g.type === 'busta' ? [`${g.months.length === 1 ? 'Busta paga' : 'Buste paga'}${g.name ? ` di ${cap(employerFolder(g.name))}` : ''}`, g.months.map(monthLabel).join(', ')]
    : [g.type === 'estratto' ? `Estratto conto${g.name ? ` ${g.name}` : ''}` : 'Rendiconto titoli', `dal ${fmtDate(g.from)} al ${fmtDate(g.to)}`]));
  const { conto, investimenti: inv } = last.parts;
  if (last.partial && !conto.gap) items.push(['Il conto è più indietro', `Saldo al ${fmtDate(conto.asOf)}: stipendi e spese dopo quel giorno non ci sono ancora`]);
  if (inv?.kind === 'valore' && Date.parse(last.date) - Date.parse(inv.asOf) > 100 * 86400000) items.push(['Gli investimenti sono più indietro', `Ultimo rendiconto al ${fmtDate(inv.asOf)}`]);
  const docs = items.length, big = toCheck().filter((t) => t.date <= last.date).length, moved = w.moved(last.date);
  if (moved > 100 && !last.parts.altrove?.typed) items.push(['Soldi su un altro tuo conto?', `${euro(moved)} usciti come “Trasferimenti interni” non sono contati. Se ci sono ancora, scrivi il valore di quel conto`]);
  const early = w.firstReport && w.points[0].date < w.firstReport && w.points[0].parts.investimenti;
  return card('', title('Cosa manca'), items.length ? h('div', { class: 'rows' }, ...items.map(([name, sub]) => row({ look: ['doc', 'warn'], name, sub, value: '' }))) : h('p', { class: 'muted' }, 'Nessun periodo scoperto tra i documenti caricati.'),
    big ? notice(big === 1 ? 'Un bonifico grande da controllare: se era un investimento, qui manca' : `${big} bonifici grandi da controllare: se erano investimenti, qui mancano`, () => { go('investimenti'); document.getElementById('invest-check')?.scrollIntoView(); }) : null,
    early ? h('p', { class: 'muted small' }, `Prima del ${fmtDate(w.firstReport)} non c'è un rendiconto titoli: gli investimenti valgono quanto avevi versato dal conto.`) : null,
    docs ? h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => go('documenti') }, 'Vai a Documenti')) : null);
}

// Nessun documento dice quanto vale questa voce: lo scrive la persona, con la data. Ogni valore resta nello storico.
function valueDialog(part, p) {
  const amount = h('input', { class: 'input money', inputmode: 'decimal', placeholder: 'es. 1.250,00' }), day = h('input', { class: 'input', type: 'date', value: new Date().toISOString().slice(0, 10), max: new Date().toISOString().slice(0, 10) });
  const save = async (values) => { state.meta.values = values; await db.setMeta('values', values); render(); toast('Salvato.'); return true; };
  openDialog(part.name, h('div', { class: 'form' },
    h('p', { class: 'muted small' }, part.id === 'fondo' ? 'Lo trovi nell\'area riservata del tuo fondo, come “posizione individuale”. I versamenti delle buste paga successive si aggiungono da soli.' : 'Somma di quello che hai su altri conti e broker. I bonifici successivi si aggiungono da soli.'),
    h('label', {}, 'Quanto vale, €', amount), h('label', {}, 'In che data', day)),
  async () => {
    const value = readNumber(amount.value);
    if (value == null || Number.isNaN(value)) { toast('Scrivi un importo, per esempio 1.250,00.'); return false; }
    if (!day.value || day.value > day.max) { toast('Scegli una data fino a oggi.'); return false; }
    return save({ ...state.meta.values, [`${part.id}|${day.value}`]: { part: part.id, date: day.value, value, updatedAt: new Date().toISOString() } });
  }, p.typed ? async () => {
    if (!confirm(`Eliminare il valore del ${fmtDate(p.typed.date)}?`)) return false;
    const { [`${part.id}|${p.typed.date}`]: _old, ...rest } = state.meta.values;
    return save(rest);
  } : null);
}

// Numero scritto a mano, all'italiana: null se vuoto, NaN se non si capisce.
function readNumber(text, k = 1) {
  const s = text.trim().replace(/\s|€|%/g, '');
  if (!s) return null;
  const v = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/\.(?=\d{3}(\D|$))/g, ''));
  return Number.isFinite(v) && v >= 0 ? v / k : NaN;
}

// Correzione dei dati di un lavoro, o una nuova offerta. Si salvano solo i valori cambiati: gli altri
// continuano a seguire le buste paga.
function contractDialog(j) {
  const offer = !j || j.source === 'offerta';
  const c = j?.contract || { regime: 'dipendente', months: 13, inps: 0.0919, pension: 0, pensionEmployer: 0, tfr: 0.0691, local: LOCAL_TAX };
  const show = (v, k = 1) => (v == null ? '' : String(Math.round(v * k * 100) / 100).replace('.', ','));
  const read = (el, k = 1) => readNumber(el.value, k);
  const input = (v, k) => h('input', { class: 'input', inputmode: 'decimal', value: show(v, k) });
  const name = h('input', { class: 'input', value: j?.name || '', placeholder: 'es. Offerta azienda X' });
  const regime = h('select', { class: 'select' }, ...Object.entries(REGIMES).map(([k, l]) => h('option', { value: k, selected: k === c.regime }, l)));
  const f = { ral: input(c.ral), months: input(c.months), net: input(c.net), inps: input(c.inps ?? 0.0919, 100), pension: input(c.pension ?? 0, 100), pensionEmployer: input(c.pensionEmployer ?? 0, 100), tfr: input(c.tfr ?? 0.0691, 100), local: input(c.local ?? LOCAL_TAX, 100) };
  for (const el of [f.ral, f.net]) el.classList.add('money');
  const start = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
  // La RAL segue le mensilità finché non la scrivi tu.
  f.months.addEventListener('input', () => { const m = read(f.months); if (j?.base?.ral && f.ral.value === start.ral && m) { f.ral.value = show(Math.round(j.base.ral / j.base.months * m)); start.ral = f.ral.value; } });
  const gross = h('div', { class: 'form' }, h('label', {}, 'Lordo annuo (RAL), €', f.ral), h('label', {}, 'Numero di mensilità', f.months),
    h('label', {}, 'Contributi a tuo carico, %', f.inps), h('label', {}, 'Fondo pensione, quota tua, %', f.pension), h('label', {}, 'Fondo pensione, quota azienda, %', f.pensionEmployer),
    h('label', {}, 'TFR, % (0 se non previsto)', f.tfr), h('label', {}, 'Addizionali regionale e comunale, %', f.local));
  const net = h('div', { class: 'form' }, h('label', {}, 'Netto annuo, €', f.net));
  const toggle = () => { net.hidden = regime.value !== 'netto'; gross.hidden = regime.value === 'netto'; };
  regime.addEventListener('change', () => { if (regime.value === 'esente') { f.tfr.value = '0'; f.local.value = '0'; } toggle(); });
  toggle();
  const saveAll = async (key, value) => { state.meta.contracts = { ...state.meta.contracts, [key]: { ...value, updatedAt: new Date().toISOString() } }; await db.setMeta('contracts', state.meta.contracts); render(); return true; };
  openDialog(offer ? (j ? 'Modifica offerta' : 'Nuova offerta') : `Dati di ${j.name}`, h('div', {},
    h('div', { class: 'form' }, h('label', {}, 'Nome', name), h('label', {}, 'Tipo di reddito', regime)), gross, net),
  async () => {
    if (!name.value.trim()) { toast('Scrivi un nome.'); return false; }
    const old = (j && state.meta.contracts[j.key]) || {};
    const out = offer ? { offer: true, name: name.value.trim(), regime: regime.value } : { ...old };
    if (!offer) { if (name.value.trim() !== j.name) out.name = name.value.trim(); if (regime.value !== c.regime) out.regime = regime.value; }
    const pctKeys = ['inps', 'pension', 'pensionEmployer', 'tfr', 'local'];
    for (const k of regime.value === 'netto' ? ['net'] : ['ral', 'months', ...pctKeys]) {
      const v = read(f[k], pctKeys.includes(k) ? 100 : 1);
      if (Number.isNaN(v) || (v == null && ['ral', 'months', 'net'].includes(k)) || (k === 'months' && (v < 1 || v > 20)) || (pctKeys.includes(k) && v > 0.6)) { toast(`Controlla: ${f[k].closest('label').firstChild.textContent}`); return false; }
      if (offer || f[k].value !== start[k] || (out.regime && out.regime !== j.base.regime)) out[k] = v ?? 0;
    }
    return saveAll(j?.key || `offer:${uid()}`, out);
  }, j && (offer || j.edited || state.meta.contracts[j.key]) ? async () => {
    if (!confirm(offer ? `Eliminare “${j.name}”?` : 'Tornare ai dati letti da buste paga e conto?')) return false;
    return saveAll(j.key, offer ? { offer: true, deleted: true } : {});
  } : null);
}

// Salva una busta paga letta; se il mese è stato corretto toglie la versione con il mese sbagliato.
function storePayslip(p) {
  if (!validMonth(p.month)) return;
  const key = payslipKey(p);
  if (p.key && p.key !== key) delete state.meta.payslips[p.key];
  p.key = key;
  const { sure, key: _k, ...data } = p;
  state.meta.payslips[key] = data;
}

function phaseDialog(p) {
  const name = h('input', { class: 'input', value: p?.name || '', required: true, placeholder: 'es. Primo lavoro' });
  const start = h('input', { class: 'input', type: 'date', value: p?.start || '', required: true });
  const end = h('input', { class: 'input', type: 'date', value: p?.end || '' });
  openDialog(p ? 'Modifica fase' : 'Nuova fase', h('div', { class: 'form' },
    h('label', {}, 'Nome', name), h('label', {}, 'Inizio', start), h('label', {}, 'Fine (vuota se è la fase in corso)', end)),
  async () => {
    if (!name.value.trim() || !start.value) { toast('Compila nome e data di inizio.'); return false; }
    if (end.value && end.value < start.value) { toast('La fine è prima dell\'inizio.'); return false; }
    const item = { id: p?.id || uid(), name: name.value.trim(), start: start.value, end: end.value || null, updatedAt: new Date().toISOString() };
    await db.putMany('phases', [item]);
    state.phases = [...state.phases.filter((x) => x.id !== item.id), item];
    render();
    return true;
  }, p ? async () => {
    if (!confirm(`Eliminare la fase “${p.name}”?`)) return false;
    await db.remove('phases', p.id);
    state.phases = state.phases.filter((x) => x.id !== p.id);
    render();
    return true;
  } : null);
}

// ---------- Scheda di un movimento ----------
const updated = (n) => plural(n, 'movimento aggiornato', 'movimenti aggiornati');
// Salva la categoria di un movimento e, se richiesto, la regola per quelli simili.
async function assign(t, category, makeRule, pattern = suggestKeyword(t)) {
  const now = new Date().toISOString(), moved = t.category !== category ? 1 : 0;
  if (!t.category && category) state.selected = null; // nel pannello passa al prossimo da sistemare
  if (makeRule && pattern.trim() && category) {
    const rule = { id: uid(), pattern: pattern.trim(), category, createdAt: now, updatedAt: now };
    await db.putMany('rules', [rule]);
    state.rules.unshift(rule);
    // Il movimento da cui nasce la regola tiene la scelta anche se il testo della regola non lo copre.
    t.category = category; t.categorySource = 'manual'; t.categorizedAt = now;
    await db.putMany('tx', [t]);
    const n = moved + await recategorizeAll();
    toast(n > 1 ? `Regola creata: ${updated(n)}.` : 'Salvato, con una regola per la prossima volta.');
  } else {
    t.category = category; t.categorySource = category ? 'manual' : 'none'; t.categorizedAt = now;
    if (!category) { const r = categorize({ ...t, categorySource: 'none' }, state.rules); t.category = r.category; t.categorySource = r.categorySource; }
    await db.putMany('tx', [t]);
    await linkRefunds();
    toast('Salvato.');
  }
  render();
}

function txForm(t, preset) {
  const cat = categorySelect();
  cat.value = preset || t.category || '';
  const nc = newCategoryFields(t.amount > 0 ? 'entrata' : 'spesa');
  nc.box.hidden = true;
  cat.addEventListener('change', () => { nc.box.hidden = cat.value !== '__new__'; });
  const noteBox = h('input', { class: 'input', value: t.note || '', placeholder: 'Facoltativa' });
  const kw = suggestKeyword(t);
  const makeRule = h('input', { type: 'checkbox', checked: goodKeyword(kw) && !t.category });
  const pattern = h('input', { class: 'input', value: kw, placeholder: 'parola chiave, es. ESSELUNGA' });
  const patternLabel = h('label', {}, 'Vale per i movimenti che contengono', pattern);
  const preview = h('p', { class: 'muted small' });
  const updatePreview = () => {
    patternLabel.hidden = preview.hidden = !makeRule.checked;
    if (!makeRule.checked || !pattern.value.trim()) { preview.textContent = 'Cambia solo questo movimento.'; return; }
    const n = state.txs.filter((x) => x.categorySource !== 'manual' && matchesRule(normText(`${x.op} ${x.details}`), pattern.value)).length;
    preview.textContent = `Ora sono ${n}, più quelli dei prossimi estratti conto.`;
  };
  pattern.addEventListener('input', updatePreview);
  makeRule.addEventListener('change', updatePreview);
  updatePreview();
  const src = { manual: 'scelta da te', rule: 'da una tua regola', default: 'da una regola predefinita', bank: 'dalla banca', history: 'dallo storico', refund: 'dal pagamento stornato' }[t.categorySource] || '';
  const sw = state.stat !== state.txs ? state.split?.links.get(t.id) : null, pair = pairField(t);
  const body = h('div', { class: 'form' },
    h('div', { class: 'tx-detail' },
      h('div', { class: 'wrap' }, t.op),
      t.details ? h('div', { class: 'muted small wrap' }, t.details) : null,
      t.bankCategory ? h('div', { class: 'muted small' }, `Categoria della banca: ${t.bankCategory}`) : null,
      src && t.category ? h('div', { class: 'muted small' }, `Categoria ${src}`) : null,
      sw && !sw.group.shared ? h('div', { class: 'muted small' }, `Splitwise, ${sw.group.name}: “${sw.row.desc}”, ${euro(sw.row.cost, 2)}. ${sw.role === 'pareggio' ? 'È un pareggio: non conta come spesa.' : `Conta solo la tua quota, in “${sw.category}”.`}`) : null),
    h('label', {}, 'Categoria', cat), nc.box,
    h('label', { class: 'check' }, makeRule, 'Fai così anche la prossima volta'), patternLabel, preview, pair?.el,
    h('label', {}, 'Nota', noteBox));
  const save = async () => {
    let category = cat.value || null;
    if (category === '__new__') { category = await nc.create(); if (!category) return false; }
    t.note = noteBox.value.trim() || undefined;
    await pair?.save();
    await assign(t, category, makeRule.checked, pattern.value);
    return true;
  };
  return { body, save };
}

function txDialog(t, preset) {
  const form = txForm(t, preset);
  const all = isHidden() ? monthWhole() : null;
  openDialog(txName(t), h('div', {}, big(`${t.amount > 0 ? '+' : ''}${all ? share(t.amount, all.value) : euro(t.amount, 2)}`, [longDate(t.date), all?.value > 0 ? `. 100% = ${all.text}` : '']), form.body), form.save);
}

function categorySelect(withEmpty = true, withNew = true) {
  return h('select', { class: 'select' }, withEmpty ? h('option', { value: '' }, UNCATEGORIZED) : null,
    ...Object.keys(KIND_LABELS).map((k) => h('optgroup', { label: KIND_LABELS[k] },
      ...CATEGORIES.filter((c) => c.kind === k).map((c) => h('option', { value: c.name }, c.name)))),
    withNew ? h('option', { value: '__new__' }, '+ Nuova categoria…') : null);
}

// Form per una categoria nuova: nome, tipo e, per le entrate, se è reddito da lavoro.
function newCategoryFields(defaultKind = 'spesa') {
  const name = h('input', { class: 'input', placeholder: 'es. Fisioterapia' });
  const kind = h('select', { class: 'select' }, ...Object.entries(KIND_LABELS).map(([k, l]) => h('option', { value: k }, l)));
  kind.value = defaultKind;
  const work = h('input', { type: 'checkbox' });
  const workLabel = h('label', { class: 'check' }, work, 'È reddito da lavoro (conta nel tasso di risparmio)');
  const sync = () => { workLabel.hidden = kind.value !== 'entrata'; };
  kind.addEventListener('change', sync); sync();
  const box = h('div', { class: 'form subform' }, h('label', {}, 'Nome della nuova categoria', name), h('label', {}, 'Tipo', kind), workLabel);
  return {
    box,
    async create() {
      const n = name.value.trim();
      if (!n) { toast('Scrivi il nome della categoria.'); return null; }
      if (CATEGORIES.some((c) => c.name.toLowerCase() === n.toLowerCase())) return CATEGORIES.find((c) => c.name.toLowerCase() === n.toLowerCase()).name;
      addCustomCategories([{ name: n, kind: kind.value, incomeType: work.checked ? 'lavoro' : 'straordinaria' }]);
      await db.setMeta('customCategories', customCategories());
      return n;
    },
  };
}

// ---------- Impostazioni ----------
const WHERE = () => (state.meta.sync.account ? 'I dati stanno su questo dispositivo e nel tuo Google Drive.' : 'I dati sono solo su questo dispositivo.');
function renderSettings(main) {
  main.append(header('Impostazioni', { back: 'home', period: false }));
  const cfg = state.meta.drive, sw = state.meta.splitwise, nt = state.meta.notify || {};
  const b = dataBounds(state.txs), alerts = upcoming().filter((d) => prefOf(d.series).on).length;
  const group = (id, ic, name, sub, late, body) => {
    const box = h('details', { class: 'card setting', id, open: state.open.has(id) }, h('summary', { class: 'row' }, tile(ic, late ? 'warn' : 'grey'), h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, name), h('span', { class: `row-sub ${late ? 'warn' : ''}` }, sub))), h('div', { class: 'setting-body' }, ...body));
    box.addEventListener('toggle', () => { if (box.open) state.open.add(id); else state.open.delete(id); });
    return box;
  };
  const left = [
    group('drive', 'folder', 'Google Drive', state.meta.sync.account && cfg.folder ? (cfg.lastSync ? `Sincronizzato il ${fmtDate(cfg.lastSync.slice(0, 10))}` : 'Mai sincronizzato') : 'Non collegato', false, driveSettings()),
    group('splitwise', 'users', 'Splitwise', sw.groups.length ? (sw.me ? plural(sw.groups.length, 'gruppo', 'gruppi') : 'Scegli il tuo nome') : 'Nessun gruppo', sw.groups.length && !sw.me, splitwiseSettings()),
    group('notifiche', 'bell', 'Notifiche', alerts ? `${plural(alerts, 'avviso attivo', 'avvisi attivi')}${nt.enabled ? '' : ', solo nella Home'}` : 'Nessun avviso attivo', false, notifySettings()),
  ];
  const right = [
    group('sezioni-accese', 'grid', 'Sezioni', `${activeSections().length} accese su ${SECTIONS.length}`, false, [h('p', { class: 'muted small' }, 'Scegli quali vedere e in che ordine.'), h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => { go('sezioni'); state.sorting = true; render(); } }, 'Scegli e riordina'))]),
    group('categorie', 'tag', 'Categorie', `${CATEGORIES.length - customCategories().length} pronte, ${customCategories().length} tue`, false, categorySettings()),
    group('regole', 'rule', 'Regole automatiche', plural(state.rules.length, 'regola tua', 'regole tue'), false, ruleSettings()),
    group('dati', 'list', 'Dati presenti', b ? `${state.txs.length.toLocaleString('it-IT')} movimenti dal ${fmtDate(b.min)}` : 'Nessun movimento', false, dataSettings(b)),
    canLog() ? group('registro', 'shield', 'Registro degli accessi', logChoice() ? 'Acceso' : 'Spento', false, logSettings()) : null,
  ];
  if (panelPass() || state.meta.ui.panel) main.append(notice('Log dell\'app: persone ed errori', () => { state.panel = null; go('pannello'); }));
  const version = h('p', { class: 'source', id: 'app-version' }, `Versione ${APP_VERSION}. ${WHERE()}`);
  main.append(h('div', { class: 'cols c11 settings' }, h('div', { class: 'stack' }, ...left), h('div', { class: 'stack' }, ...right)), version);
}

// Con Drive i dati sono già al sicuro: la copia serve solo a chi vuole tenerne una fuori. Si ricarica da "Carica documenti".
function copySettings() {
  return [h('h3', { class: 'subhead' }, 'Copia dei dati'),
    h('p', { class: 'muted small' }, `${state.meta.sync.account ? 'Facoltativa: i dati sono già su Google Drive.' : 'I dati sono solo in questo browser: sincronizza con Google Drive, oppure scarica una copia.'} Per rimetterla nell'app usa “Carica documenti”.`),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: exportBackup, disabled: !state.txs.length }, 'Scarica una copia')),
    state.meta.beforeSync ? h('p', { class: 'muted small' }, `C'è anche quella messa da parte prima della prima sincronizzazione, il ${fmtDate(state.meta.beforeSync.slice(0, 10))}. `, link('Scaricala', async () => { await shareFile(await db.getMeta('beforeSync'), `finanze-prima-della-sincronizzazione-${state.meta.beforeSync.slice(0, 10)}.json`); })) : null];
}

function notifySettings() {
  const list = upcoming(), on = list.filter((d) => prefOf(d.series).on), off = list.filter((d) => !prefOf(d.series).on), late = dueDocs();
  const item = (d) => {
    const p = prefOf(d.series), missing = late.filter((x) => x.series === d.series && x.status !== 'prossimo'), next = nextAlert(d.series, p);
    return h('button', { class: 'row', onclick: () => reminderDialog(d) }, h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, d.label),
      p.on ? h('span', { class: 'row-sub' }, `${next ? `Prossimo avviso ${fmtDate(next)}` : `In arrivo, uscita presunta ${fmtDate(d.expectedOn)}`} (${prefText(p)})`) : h('span', { class: 'row-sub' }, `Uscita presunta ${fmtDate(d.expectedOn)}`),
      p.on && missing.length ? h('span', { class: 'row-sub warn' }, `Da caricare: ${missing.map((x) => `al ${fmtDate(x.periodEnd)}`).join(', ')}`) : null), icon('right', 18));
  };
  return [list.length ? h('p', { class: 'muted small' }, on.length ? 'Tocca un avviso per cambiare quando arriva, farlo ripetere o spegnerlo.' : 'Nessun avviso acceso: tocca un documento per accenderlo.')
    : h('p', { class: 'muted small' }, 'Quando l\'app avrà letto le date di almeno due documenti dello stesso tipo, qui potrai accendere gli avvisi.'),
  on.length ? h('div', { class: 'rows' }, ...on.map(item)) : null,
  off.length ? h('details', { open: !on.length }, h('summary', {}, `Avvisi spenti (${off.length})`), h('div', { class: 'rows' }, ...off.map(item))) : null,
  on.length && 'Notification' in window ? h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: async () => { await enableNotifications(); render(); } }, 'Ricontrolla il permesso')) : null,
  h('p', { class: 'muted small' }, notifyStatusText(state.meta.notify))];
}

function dataSettings(b) {
  const st = statementsSummary(), pl = Object.values(state.meta.portfolio || {}).sort((x, y) => (x.periodEnd < y.periodEnd ? -1 : 1)), ps = Object.values(state.meta.payslips || {}).sort((x, y) => (x.month < y.month ? -1 : 1));
  const unread = ps.filter((p) => p.gross == null).length;
  return [b ? h('p', { class: 'small' }, `${state.txs.length} movimenti dal ${fmtDate(b.min)} al ${fmtDate(b.max)}.`) : h('p', { class: 'muted small' }, 'Nessun movimento.'),
    st.list.length ? h('p', { class: 'small' }, `${st.list.length} estratti conto, dal ${fmtDate(st.list[0].startDate)} al ${fmtDate(st.list.at(-1).endDate)}.`) : null,
    pl.length ? h('p', { class: 'small' }, `${pl.length} rendiconti titoli, dal ${fmtDate(pl[0].periodStart)} al ${fmtDate(pl.at(-1).periodEnd)}.`) : null,
    ps.length ? h('p', { class: 'small' }, `${ps.length} buste paga, da ${monthName(ps[0].month)} a ${monthName(ps.at(-1).month)}${unread ? ` (${unread} senza importi: formato non ancora letto)` : ''}.`) : null,
    state.meta.imports.length ? h('details', {}, h('summary', {}, 'Ultimi caricamenti'), h('div', { class: 'table-wrap' }, h('table', { class: 'table compact' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Quando'), h('th', {}, 'File'), h('th', { class: 'num' }, 'Nuovi'), h('th', { class: 'num' }, 'Doppioni'))),
      h('tbody', {}, ...state.meta.imports.slice(-10).reverse().map((i) => h('tr', {}, h('td', {}, fmtDate(i.at.slice(0, 10))), h('td', { class: 'wrap' }, i.file), h('td', { class: 'num' }, String(i.added)), h('td', { class: 'num' }, String(i.duplicates)))))))) : null,
    ...copySettings(),
    h('h3', { class: 'subhead' }, 'Cancella tutto'), h('p', { class: 'muted small' }, state.meta.sync.account ? `Toglie i dati da questo dispositivo. ${state.meta.sync.dirty ? 'Sincronizza prima: ci sono modifiche non ancora su Drive. ' : ''}La copia su Google Drive resta: accedendo di nuovo ritrovi tutto.` : 'Toglie movimenti, regole e fasi da questo dispositivo. Scarica prima una copia.'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn danger', onclick: async () => {
      if (!confirm('Cancellare tutti i dati da questo dispositivo?')) return;
      for (const s of ['meta', 'tx', 'rules', 'phases']) await db.clear(s); // prima meta: senza base la sincronizzazione non cancella niente su Drive
      forgetApproval(); closePanel(); await drive.forgetToken(); tabs?.postMessage('tx'); state.period = null; await load(); render(); toast('Dati cancellati.');
    } }, 'Cancella tutti i dati'))];
}

function categorySettings() {
  const nc = newCategoryFields(), used = new Map();
  for (const t of state.txs) if (t.category) used.set(t.category, (used.get(t.category) || 0) + 1);
  return [customCategories().length ? h('div', { class: 'rule-list' }, ...customCategories().map((c) => h('div', { class: 'rule' },
    h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, c.name), h('span', { class: 'row-sub' }, `${KIND_LABELS[c.kind]}${c.kind === 'entrata' && c.incomeType === 'lavoro' ? ', lavoro' : ''} · ${plural(used.get(c.name) || 0, 'movimento', 'movimenti')}`)),
    h('button', { class: 'icon-btn', 'aria-label': `Elimina ${c.name}`, onclick: async () => {
      if (used.get(c.name)) { toast('Prima sposta i suoi movimenti in un\'altra categoria.'); return; }
      removeCustomCategory(c.name); await db.setMeta('customCategories', customCategories()); render();
    } }, icon('trash', 18))))) : null,
  nc.box, h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: async () => { const n = await nc.create(); if (n) { toast(`Categoria “${n}” creata.`); render(); } } }, 'Crea categoria'))];
}

function ruleSettings() {
  const pattern = h('input', { class: 'input', placeholder: 'es. ESSELUNGA' }), cat = categorySelect(false, false);
  const add = async () => {
    if (!pattern.value.trim()) { toast('Scrivi il testo da cercare.'); return; }
    const r = { id: uid(), pattern: pattern.value.trim(), category: cat.value, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await db.putMany('rules', [r]); state.rules.unshift(r);
    const n = await recategorizeAll();
    toast(`Regola aggiunta: ${updated(n)}.`); render();
  };
  const line = (from, to, act) => h('div', { class: 'rule' }, h('span', { class: 'row-main' }, h('span', { class: 'mono' }, from), h('span', { class: 'row-sub' }, to)), act || null);
  return [note('Vincono sulle regole pronte; le scelte fatte a mano su un singolo movimento vincono su tutto. Per i rimborsi con chi divide le spese con te crea una regola con il suo nome e la categoria “Rimborsi tra noi”: quello che ricevi riduce la spesa, quello che mandi la aumenta. Per i bonifici verso un tuo conto usato per investire usa l\'IBAN o il nome del beneficiario e la categoria “Bonifici per investire”.', 'Come funzionano'),
    h('div', { class: 'form' }, h('label', {}, 'Se il movimento contiene', pattern), h('label', {}, 'mettilo in', cat)), h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: add }, 'Aggiungi regola')),
    h('div', { class: 'rule-list' }, ...state.rules.map((r) => line(r.pattern, r.category, h('button', { class: 'icon-btn', 'aria-label': `Elimina regola ${r.pattern}`, onclick: async () => {
      await db.remove('rules', r.id); state.rules = state.rules.filter((x) => x.id !== r.id);
      const n = await recategorizeAll(); toast(`Regola eliminata: ${updated(n)}.`); render();
    } }, icon('trash', 18))))),
    h('details', {}, h('summary', {}, `Regole pronte (${DEFAULT_RULES.length})`), h('div', { class: 'rule-list' }, ...DEFAULT_RULES.map((r) => line(r.pattern instanceof RegExp ? String(r.pattern) : r.pattern.trim(), r.category))))];
}

function notifyStatusText(nt = {}) {
  if (!('Notification' in window)) return 'Questo browser non supporta le notifiche: gli avvisi compaiono nella Home quando apri l\'app.';
  if (Notification.permission === 'denied') return 'Notifiche bloccate: riattivale dalle impostazioni del sito nel browser.';
  if (!nt.enabled) return 'Gli avvisi compaiono comunque nella Home quando apri l\'app.';
  return nt.periodic
    ? 'Notifiche attive anche ad app chiusa. Il momento lo decide Chrome, di solito entro un giorno se usi l\'app spesso: se non la apri per molto tempo può saltarle.'
    : 'Notifiche consentite, ma il controllo in background non è disponibile: installa l\'app sulla schermata Home (Chrome) e riprova. Intanto gli avvisi compaiono quando la apri.';
}

async function enableNotifications() {
  const perm = await Notification.requestPermission();
  let periodic = false;
  if (perm === 'granted') {
    try {
      const reg = await navigator.serviceWorker.ready;
      if ('periodicSync' in reg) {
        const p = await navigator.permissions.query({ name: 'periodic-background-sync' });
        if (p.state === 'granted') { await reg.periodicSync.register('documenti', { minInterval: 24 * 3600 * 1000 }); periodic = true; }
      }
    } catch { /* il browser non lo supporta */ }
  }
  state.meta.notify = { enabled: perm === 'granted', periodic };
  await db.setMeta('notify', state.meta.notify);
}

function driveSettings() {
  const cfg = state.meta.drive, me = state.meta.sync;
  const own = h('input', { class: 'input', value: cfg.clientId || '', placeholder: '…apps.googleusercontent.com' });
  const whole = wholeDrive(), folderId = drive.folderIdFrom(cfg.folder);
  const folder = h('input', { class: 'input', value: cfg.folder, placeholder: 'Link della cartella Drive con i documenti' });
  const sort = h('input', { type: 'checkbox', checked: cfg.sort !== false });
  const save = async () => {
    if (folder.value.trim() && !drive.folderIdFrom(folder.value)) { toast('Il link della cartella non è valido.'); return false; }
    Object.assign(cfg, { sort: sort.checked, clientId: own.value.trim(), folder: folder.value.trim() });
    await db.setMeta('drive', cfg);
    return true;
  };
  const useWhole = async () => {
    try { await drive.authorize(clientId(), { level: drive.ALL, hint: cfg.account || me.email }); } catch (err) { logError('collega', err); toast(`Drive: ${err.message || err}`); return; }
    cfg.access = 'all'; await db.setMeta('drive', cfg); render(); await syncDocs();
  };
  const how = whole ? note('Ci sono due pulsanti. Sincronizza, nella Home (sul computer nel menu a sinistra), salva i dati dell\'app (categorie, regole, fasi, viaggi, impostazioni e quello che ha letto dai documenti) in uno spazio nascosto del tuo Drive, e li unisce a quelli degli altri dispositivi: se la stessa cosa è cambiata in due posti vale la modifica più recente; controlla anche se c\'è una versione nuova dell\'app. Sincronizza Drive, in Documenti, legge la cartella dei documenti e le sue sottocartelle (tranne quelle che iniziano con _) e importa i PDF nuovi. Con il riordino attivo i PDF fuori posto vengono spostati e rinominati; niente viene cancellato. Google dà il permesso per un\'ora: in quell\'ora le modifiche partono da sole, dopo basta un tocco su Sincronizza nella Home.', 'Come funziona')
    : note('I documenti che carichi finiscono nella cartella “finanze” del tuo Drive, divisi per tipo. I dati dell\'app stanno in uno spazio nascosto dello stesso Drive, così li ritrovi su ogni dispositivo. L\'app vede solo i file che ha salvato lei. Google dà il permesso per un\'ora: in quell\'ora le modifiche partono da sole, dopo basta un tocco su Sincronizza nella Home.', 'Come funziona');
  return [how,
    whole ? h('div', { class: 'form' }, h('label', {}, 'Cartella dei documenti', folder), h('label', { class: 'check' }, sort, 'Riordina i file quando sincronizzo')) : null,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', onclick: async () => { if (await save()) await syncDocs(); } }, 'Sincronizza Drive'),
      whole || !CLIENT_ID ? h('button', { class: 'btn soft', onclick: async () => { if (await save()) { toast('Impostazioni salvate.'); render(); } } }, 'Salva') : folderId ? h('a', { class: 'btn soft', href: `https://drive.google.com/drive/folders/${folderId}`, target: '_blank', rel: 'noopener noreferrer' }, 'Apri la cartella') : null),
    h('p', { class: 'muted small' }, me.at ? `Dati sincronizzati il ${fmtDate(me.at.slice(0, 10))} alle ${new Date(me.at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}${me.dirty ? ', poi modificati' : ''}. ${plural(Object.keys(cfg.files || {}).length, 'documento letto', 'documenti letti')}.` : 'Mai sincronizzato.'),
    me.email || cfg.account ? h('p', { class: 'muted small' }, `Account Google: ${me.email || cfg.account}. `, me.account ? 'Per usarne un altro cancella prima i dati da questo dispositivo, in “Dati presenti”.' : link('Cambia account', async () => { cfg.account = ''; await db.setMeta('drive', cfg); await drive.forgetToken(); toast('Alla prossima sincronizzazione scegli l\'account.'); render(); })) : null,
    !whole && me.account ? h('details', {}, h('summary', {}, 'Metto i PDF su Drive a mano'), h('p', { class: 'muted small' }, 'Oggi l\'app non vede i file che metti tu nella cartella. Se vuoi che li legga e li riordini, Google ti chiederà l\'accesso a tutto il Drive e mostrerà un avviso, perché è un permesso più ampio.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: useWhole }, 'Leggi anche quelli'))) : null,
    CLIENT_ID ? null : h('div', { class: 'form' }, h('label', {}, 'ID client OAuth', own)), privacyLink()];
}

// Gruppi Splitwise importati: nome e tipo si correggono qui.
const GROUP_TYPES = { casa: 'Casa', viaggio: 'Viaggio', misto: 'Spese miste e più viaggi', ignora: 'Non contare' };
function splitwiseSettings() {
  const sw = state.meta.splitwise;
  const file = h('input', { type: 'file', accept: '.csv,text/csv', multiple: true, hidden: true });
  file.addEventListener('change', async () => {
    const fs = [...file.files]; file.value = '';
    if (fs.length) await working(async () => importSplitwise(await Promise.all(fs.map(async (f) => ({ name: f.name, text: await f.text() })))));
  });
  const names = [...new Set(sw.groups.flatMap((g) => g.members))].sort((a, b) => a.localeCompare(b));
  const me = h('select', { class: 'select', onchange: async () => { sw.me = me.value; await db.setMeta('splitwise', sw); render(); } },
    h('option', { value: '' }, 'Scegli il tuo nome'), ...names.map((n) => h('option', { value: n }, n)));
  me.value = sw.me || '';
  const count = h('input', { type: 'checkbox', checked: sw.count !== false, onchange: async () => { sw.count = count.checked; await db.setMeta('splitwise', sw); render(); } });
  const open = (state.split?.open || []).filter((o) => !o.group.shared);
  return [note('Su Splitwise apri un gruppo, ingranaggio, “Export as spreadsheet”, e importa qui il CSV oppure mettilo su Drive nella sottocartella “splitwise”: lo legge Sincronizza. Per aggiornare un gruppo basta esportarlo di nuovo. Il file è uguale per tutti i membri: lo stesso CSV vale anche per chi divide con te, ognuno sceglie il suo nome. Il file non contiene il nome del gruppo: dagli un nome tu, per esempio “Vacanza al mare.csv”, oppure scrivilo qui con Modifica: alla sincronizzazione successiva anche il file su Drive prende quel nome.', 'Come funziona'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn soft', onclick: () => file.click() }, 'Importa CSV di Splitwise'), file),
    sw.groups.length ? h('div', { class: 'form' }, h('label', {}, 'Su Splitwise sei', me),
      h('label', { class: 'check' }, count, 'Nei totali conta la mia quota, non quanto ho anticipato')) : null,
    sw.groups.length && !sw.me ? h('p', { class: 'warn small' }, 'Scegli il tuo nome per calcolare la tua quota.') : null,
    ...sw.groups.slice().sort((a, b) => (span(a).from < span(b).from ? 1 : -1)).map((g) => {
      const d = g.type === 'viaggio' ? tripDates(g) : span(g);
      const other = g.currencies.filter((c) => c !== 'EUR');
      const row = h('div', { class: 'phase-row' },
        h('div', {}, h('strong', {}, g.name), h('div', { class: 'muted small' }, `${GROUP_TYPES[g.type]} · ${fmtDate(d.from)} – ${fmtDate(d.to)} · ${g.rows.filter((r) => !r.payment).length} spese`),
          sw.me && !g.members.includes(sw.me) ? h('div', { class: 'warn small' }, 'In questo gruppo il tuo nome non c\'è: non viene contato.') : null,
          other.length ? h('div', { class: 'warn small' }, `Le spese in ${other.join(', ')} non sono contate.`) : null),
        h('button', { class: 'btn soft small', 'aria-label': `Modifica ${g.name}`, onclick: () => groupDialog(g) }, 'Modifica'));
      if (g.type !== 'misto') return row;
      const trips = (g.trips || []).slice().sort((a, b) => (a.from < b.from ? 1 : -1));
      return h('div', {}, row, h('details', {}, h('summary', {}, `Viaggi in ${g.name} (${trips.length})`),
        note('Riconosciuti da date, voli, alloggi e trasporti: controlla nomi e date. Le spese fuori dai viaggi contano nelle categorie di tutti i giorni. Quando aggiorni il gruppo, quelli già sistemati restano come sono.', 'Come funziona'),
        ...trips.map((t) => h('div', { class: 'phase-row' }, h('div', {}, h('span', {}, t.name), h('div', { class: 'muted small' }, tripDatesText(t))),
          h('button', { class: 'btn soft small', 'aria-label': `Modifica ${t.name}`, onclick: () => tripDialog(g, t) }, 'Modifica'))),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn soft small', onclick: () => tripDialog(g, null) }, 'Aggiungi un viaggio'))));
    }),
    open.length ? h('details', {}, h('summary', {}, `Pareggi non trovati sul conto (${open.length})`),
      h('p', { class: 'muted small' }, 'Pagati in contanti o con un importo diverso. Se riconosci il movimento, mettilo in “Trasferimenti interni” per non contarlo come spesa.'),
      h('ul', { class: 'small' }, ...open.map((o) => h('li', {}, `${fmtDate(o.row.date)}, ${o.group.name}: ${o.row.desc}, ${euro(o.row.cost, 2)}`)))) : null];
}

function groupDialog(g) {
  const sw = state.meta.splitwise;
  const name = h('input', { class: 'input', value: g.name, required: true });
  const type = h('select', { class: 'select' }, ...Object.entries(GROUP_TYPES).map(([k, l]) => h('option', { value: k }, l)));
  type.value = g.type;
  openDialog('Gruppo Splitwise', h('div', { class: 'form' }, h('label', {}, 'Nome', name), h('label', {}, 'Tipo', type)), async () => {
    if (!name.value.trim()) { toast('Scrivi un nome.'); return false; }
    Object.assign(g, { name: name.value.trim(), type: type.value, edited: true, updatedAt: new Date().toISOString() });
    if (g.type === 'misto' && !g.trips) g.trips = proposeTrips(g);
    await db.setMeta('splitwise', sw); render();
    return true;
  }, async () => {
    if (!confirm(`Togliere “${g.name}” dall'app? Splitwise e Drive non cambiano.`)) return false;
    sw.groups = sw.groups.filter((x) => x !== g);
    await db.setMeta('splitwise', sw); render();
    return true;
  });
}

// Un viaggio: il gruppo intero (source === g) o uno di quelli dentro un gruppo misto. source nullo = viaggio nuovo.
function tripDialog(g, source) {
  const whole = source === g;
  const last = span(g).to;
  const t = source || { id: uid(), name: '', from: last, to: last, plus: [], minus: [] };
  const name = h('input', { class: 'input', value: t.name, required: true });
  const album = h('input', { class: 'input', type: 'url', value: t.album || '', placeholder: 'https://photos.app.goo.gl/…' });
  const from = h('input', { class: 'input', type: 'date', value: t.from || '', required: true });
  const to = h('input', { class: 'input', type: 'date', value: t.to || '', required: true });
  const picked = new Map(); // scelte fatte a mano in questa finestra
  const box = h('div', { class: 'trip-pick' });
  const candidates = () => tripCandidates(g, t, from.value, to.value);
  const isOn = (c) => picked.get(c.key) ?? (t.plus?.includes(c.key) || (c.inside && !t.minus?.includes(c.key)));
  const draw = () => box.replaceChildren(...(from.value && to.value ? candidates() : []).map((c) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: isOn(c), onchange: (e) => picked.set(c.key, e.target.checked) }), `${fmtDate(c.row.date)} · ${c.row.desc}, ${euro(c.row.cost, 2)}`)));
  if (!whole) { from.addEventListener('change', draw); to.addEventListener('change', draw); draw(); }
  openDialog(source ? 'Viaggio' : 'Nuovo viaggio', h('div', { class: 'form' }, h('label', {}, 'Nome', name),
    ...(whole ? [] : [h('label', {}, 'Dal', from), h('label', {}, 'Al', to)]),
    h('label', {}, 'Album di Google Foto', album),
    note('In Google Foto apri l\'album, Condividi, “Crea link”, e incollalo qui. Chi ha il link può vedere l\'album: nell\'app resta sui tuoi dispositivi e nel tuo Drive.', 'Dove trovo il link'),
    whole ? null : h('details', {}, h('summary', {}, 'Spese del viaggio'), h('p', { class: 'muted small' }, 'Spunta anche voli e alloggi prenotati nei mesi prima.'), box)), async () => {
    const link = album.value.trim() ? albumUrl(album.value) : '';
    if (!name.value.trim()) { toast('Scrivi un nome.'); return false; }
    if (link === null) { toast('Incolla un link di Google Foto (photos.app.goo.gl o photos.google.com).'); return false; }
    if (!whole && !(from.value && to.value && from.value <= to.value)) { toast('Controlla le date.'); return false; }
    const now = new Date().toISOString();
    if (!whole) {
      const all = candidates(), keys = (f) => [...new Set(all.filter(f).map((c) => c.key))];
      Object.assign(t, { plus: keys((c) => !c.inside && isOn(c)), minus: keys((c) => c.inside && !isOn(c)), from: from.value, to: to.value });
      if (!source) g.trips = [...(g.trips || []), t];
    }
    Object.assign(t, { name: name.value.trim(), album: link });
    Object.assign(g, { edited: true, updatedAt: now });
    await db.setMeta('splitwise', state.meta.splitwise); render();
    return true;
  }, whole || !source ? null : async () => {
    if (!confirm(`Togliere “${t.name}”? Le sue spese tornano tra quelle di tutti i giorni.`)) return false;
    g.trips = g.trips.filter((x) => x !== t);
    Object.assign(g, { edited: true, updatedAt: new Date().toISOString() });
    await db.setMeta('splitwise', state.meta.splitwise); render();
    return true;
  });
}

// Restituisce i nomi dei file letti senza errori.
async function importSplitwise(files) {
  const sw = state.meta.splitwise;
  const done = { nuovo: 0, aggiornato: 0, invariato: 0 }, errors = [], ok = [];
  for (const f of files) {
    try {
      if (!isSplitwiseCsv(f.text)) throw new Error('non è un export di Splitwise');
      done[addGroup(sw.groups, parseSplitwise(f.text), f.name, uid(), new Date().toISOString())]++;
      ok.push(f.name);
    } catch (err) { errors.push(`${f.name}: ${err.message || err}`); }
  }
  const met = !sw.me && guessMe(sw.groups);
  if (met) sw.me = met;
  await db.setMeta('splitwise', sw);
  render();
  const parts = [done.nuovo && `${done.nuovo} nuovi`, done.aggiornato && `${done.aggiornato} aggiornati`, done.invariato && `${done.invariato} già presenti`].filter(Boolean);
  const text = [parts.length ? `Gruppi Splitwise: ${parts.join(', ')}.` : '', met && `Ti ho riconosciuto come ${met}: se non sei tu, cambialo in Impostazioni, Splitwise.`, ...errors].filter(Boolean).join(' ');
  ($('#import-report') || $('#splitwise .setting-body'))?.append(h('div', { class: `report ${errors.length ? 'error' : ''}` }, text));
  toast(text);
  return ok;
}

// CSV dei gruppi nella sottocartella "splitwise": legge solo quelli nuovi, cambiati o rinominati. Se il riordino è
// attivo, gli "export (3).csv" dei gruppi a cui hai dato un nome prendono quel nome anche su Drive.
async function syncSplitwise(cfg, fid, tokenValue, rename) {
  cfg.split = cfg.split || {};
  const mark = (f) => `${f.md5Checksum || f.size}|${f.name}`;
  const all = await drive.listSplitwise(fid, tokenValue);
  const files = [];
  for (const f of all.filter((x) => cfg.split[x.id]?.mark !== mark(x))) files.push({ name: f.name, text: new TextDecoder().decode(await drive.downloadFile(f.id, tokenValue)), f });
  if (files.length) {
    const ok = await importSplitwise(files);
    for (const x of files) if (ok.includes(x.name)) {
      const parsed = parseSplitwise(x.text);
      cfg.split[x.f.id] = { mark: mark(x.f), group: state.meta.splitwise.groups.find((g) => sameGroup(g, parsed))?.id };
    }
  }
  let renamed = 0;
  if (rename) for (const f of all) {
    const g = state.meta.splitwise.groups.find((x) => x.id === cfg.split[f.id]?.group);
    const name = g && driveName(g, f.name, all.map((x) => x.name));
    if (!name) continue;
    await drive.moveFile(f.id, { name }, tokenValue);
    f.name = name; cfg.split[f.id].mark = mark(f); renamed++;
  }
  await db.setMeta('drive', cfg);
  if (renamed) toast(`Drive: ${renamed} file di Splitwise rinominati.`);
  return files.length + renamed;
}

// ---------- Stessi dati su tutti i dispositivi ----------
// La logica dell'unione è in sync.js; qui: quando sincronizzare, e cosa mostrare.
const clientId = () => CLIENT_ID || state.meta.drive.clientId;
const SHARED = new Set(['tx', 'rules', 'phases', ...META_KEYS]);
let quiet = false, changes = 0, pushTimer, queue = Promise.resolve();

// Durante un import, una finestra aperta o mentre scrivi, i dati sotto non devono cambiare.
async function working(fn) { state.busy = (state.busy || 0) + 1; try { return await fn(); } finally { state.busy--; } }
const occupied = () => state.busy > 0 || $('#dialog').open || !!document.activeElement?.matches('#main input:not([type=checkbox]), #main textarea, #main select');

// Le altre schede aperte dello stesso browser tengono i dati in memoria: quando cambiano, li rileggono.
const tabs = 'BroadcastChannel' in window ? new BroadcastChannel('finanze') : null;
let staleTimer;
function otherTabChanged() {
  clearTimeout(staleTimer);
  staleTimer = setTimeout(async () => { if (occupied()) { otherTabChanged(); return; } await reload(); redraw(); }, 400);
}

function dataChanged(key) {
  if (!SHARED.has(key)) return;
  tabs?.postMessage(key);
  if (quiet) return;
  changes++;
  if (!state.meta.sync?.account) return;
  if (!state.meta.sync.dirty) { state.meta.sync.dirty = true; db.setMeta('syncInfo', state.meta.sync); }
  pushSoon();
}
const pushSoon = (ms = 2500) => { clearTimeout(pushTimer); pushTimer = setTimeout(() => syncState().catch(() => {}), ms); }; // se non riesce, resta "da sincronizzare"

// Rilegge l'archivio tenendo gli stessi oggetti: le schermate aperte continuano a lavorare su quelli giusti.
async function reload() {
  const old = new Map(state.txs.map((t) => [t.id, t])), { drive: cfg, splitwise: sw } = state.meta;
  const into = (a, b) => { for (const k of Object.keys(a)) if (!(k in b)) delete a[k]; return Object.assign(a, b); };
  await load();
  state.txs = state.txs.map((t) => (old.has(t.id) ? into(old.get(t.id), t) : t));
  state.meta.drive = into(cfg, state.meta.drive); state.meta.splitwise = into(sw, state.meta.splitwise);
}
// Ridisegna senza perdere il resoconto dell'ultimo import.
function redraw() {
  const kept = [...($('#import-report')?.childNodes || [])], y = window.scrollY;
  render();
  if (kept.length) $('#import-report')?.replaceChildren(...kept);
  window.scrollTo(0, y);
}
function showSyncStatus() { renderMenus(); const el = $('#sync-text'); if (el) el.textContent = lastSyncText() || 'Dati su Google Drive'; }

// Una alla volta. ask = può aprire la finestra di Google (solo dopo un tocco); altrimenti parte solo se il permesso è ancora valido.
function syncState({ ask = false } = {}) {
  const run = queue.then(() => (navigator.locks ? navigator.locks.request('finanze-sync', () => syncOnce(ask)) : syncOnce(ask)));
  queue = run.catch((err) => logError('collega', err));
  return run;
}

// Un dispositivo, un account: niente dati o documenti di due persone mescolati.
async function checkAccount(tokenValue) {
  const who = await drive.account(tokenValue), info = state.meta.sync;
  if (info.account && info.account !== who.id) {
    state.meta.drive.account = info.email;
    await db.setMeta('drive', state.meta.drive); await drive.forgetToken();
    throw Object.assign(new Error(`questo dispositivo ha i dati di ${info.email}. Per usare ${who.email} cancella prima i dati da questo dispositivo.`), { code: 'altro-account' });
  }
  // L'ok vale per un account: nella finestra di Google se ne può scegliere un altro.
  const ok = info.account ? null : approval();
  if (ok && ok.email.toLowerCase() !== who.email.toLowerCase()) {
    state.meta.drive.account = '';
    await db.setMeta('drive', state.meta.drive); await drive.forgetToken();
    throw Object.assign(new Error(`l'accesso approvato è per ${ok.email}: nella finestra di Google scegli quell'account.`), { code: 'altro-account' });
  }
  return who;
}

async function syncOnce(ask) {
  if (!clientId() || (!ask && !state.meta.sync.account)) return false;
  const tokenValue = ask ? await driveAccess(state.meta.drive.sort !== false || !!coupleFile()) : await drive.currentToken(clientId());
  if (!tokenValue) return false;
  const who = await checkAccount(tokenValue);
  for (let i = 0; i < 5; i++) {
    const seen = changes, docs = await drive.readState(tokenValue);
    if (docs.some((d) => d.doc.version > STATE_VERSION)) throw new Error('i dati sono stati salvati da una versione più nuova dell\'app: ricarica la pagina per aggiornarla.');
    if (!ask && occupied()) { pushSoon(5000); return false; }
    const remote = docs[0]?.doc || null;
    let data, toLocal, toDrive;
    await db.atomic([...META_KEYS, 'syncBase', 'beforeSync'], (snap) => {
      const local = pack(snap);
      data = remote ? merge(trustedBase(snap.meta.syncBase, remote), local, remote.data) : local;
      for (const d of docs.slice(1)) data = merge(null, data, d.doc.data);
      toLocal = canon(data) !== canon(local);
      toDrive = !remote || docs.length > 1 || canon(data) !== canon(remote.data);
      const next = toLocal ? unpack(data, snap) : { meta: {} };
      if (!toDrive) next.meta.syncBase = { rev: remote.rev, data };
      // Prima volta: una copia di com'era questo dispositivo.
      if (!snap.meta.syncBase && !snap.meta.beforeSync && snap.tx.length && remote) next.meta.beforeSync = backupOf(snap);
      return next;
    });
    if (toLocal) {
      quiet = true;
      try { await reload(); await recategorizeAll(); tabs?.postMessage('tx'); } finally { quiet = false; }
      redraw();
    }
    if (toDrive) {
      const doc = wrap(data, docs.map((d) => d.doc), uid().slice(0, 12), new Date().toISOString());
      if (!await drive.writeState(docs, doc, tokenValue)) continue; // un altro dispositivo ha appena salvato: si riparte dai suoi dati
      await db.setMeta('syncBase', { rev: doc.rev, data });
    }
    state.meta.sync = { account: who.id, email: who.email, at: new Date().toISOString(), dirty: changes !== seen };
    await db.setMeta('syncInfo', state.meta.sync);
    if (state.meta.sync.dirty) pushSoon();
    await syncCouple(tokenValue);
    showSyncStatus();
    return true;
  }
  throw new Error('un altro dispositivo sta salvando: riprova tra poco.');
}

// Accesso con Google e dati allineati. Restituisce false se non è riuscito (il motivo è già sullo schermo).
async function signIn(onError = (err) => toast(`Drive: ${err.message || err}`)) {
  if (!clientId()) { toast('Manca l\'ID client di Google: incollalo qui sotto.'); toSettings('drive'); return false; }
  if (locked()) { openSheet('Accesso', gate()); return false; }
  const before = state.txs.length;
  state.justBack = false;
  toast('Sincronizzo con Google Drive…');
  try { await syncState({ ask: true }); } catch (err) { onError(err); return false; }
  state.justBack = !before && state.txs.length > 0;
  if (state.justBack) toast(`Bentornato! Ritrovati ${state.txs.length.toLocaleString('it-IT')} movimenti.`);
  return true;
}
async function firstAccess() {
  if (!await signIn(accessHelp)) return;
  render();
  if (state.txs.length) { if (wholeDrive() && await ready()) await syncDocs(); return; }
  if (!await ready()) return;
  render();
  if (await takeShared()) return;
  // Cartella già usata, ma dati dell'app spariti: si rileggono i documenti.
  try { if ((await drive.listPdfs(drive.folderIdFrom(state.meta.drive.folder), await driveAccess(false))).length) await syncDocs(); } catch { /* si riprova con Sincronizza */ }
}

// Due modi di usare Drive. Di solito l'app vede solo i file che ha salvato lei (access: 'file'). Con 'all' legge e riordina
// tutta la cartella, anche i PDF messi a mano. Chi aveva già una cartella prima della v31 non ha il campo e resta su 'all'.
const wholeDrive = () => { const d = state.meta.drive; return d.access ? d.access === 'all' : !!d.folder; };

// Cartella dei documenti pronta e permesso sufficiente. Restituisce false se serve ancora un tocco o qualcosa è andato storto.
async function ready() {
  const cfg = state.meta.drive;
  if (wholeDrive() && drive.folderIdFrom(cfg.folder)) {
    if (drive.hasValidToken(cfg.sort !== false ? drive.ALL : drive.READ)) return true;
    // Dispositivo nuovo: che serva tutto Drive si scopre solo dopo l'accesso. La seconda finestra di Google vuole un altro tocco.
    openSheet('Manca un permesso', h('div', { class: 'form' }, h('p', {}, 'Su questo account l\'app legge anche i PDF che metti tu nella cartella di Drive: Google deve chiederti il permesso.'),
      h('button', { class: 'btn primary large', type: 'button', onclick: async () => {
        closeDialog();
        try { await driveAccess(cfg.sort !== false); } catch (err) { logError('collega', err); toast(`Drive: ${err.message || err}`); return; }
        await syncDocs();
      } }, 'Continua')));
    return false;
  }
  try {
    const tokenValue = await driveAccess(true), id = drive.folderIdFrom(cfg.folder);
    if (id && await drive.folderExists(id, tokenValue)) return true;
    Object.assign(cfg, { access: cfg.access || 'file', folder: await drive.ensureFolder('root', ['finanze'], tokenValue) });
    await db.setMeta('drive', cfg);
    return true;
  } catch (err) { logError('collega', err); toast(`Drive: ${err.message || err}`); return false; }
}

// PDF arrivati dal tasto Condividi di un'altra app (Android, app installata): li mette da parte il service worker.
async function takeShared() {
  if (!('caches' in window) || isNew() || !await caches.has('finanze-condivisi')) return false;
  const box = await caches.open('finanze-condivisi'), files = [];
  for (const k of await box.keys()) { const r = await box.match(k); files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('X-Nome') || 'documento.pdf'))); }
  await caches.delete('finanze-condivisi');
  if (files.length) await importFiles(files);
  return files.length > 0;
}

// Permesso di Google. Dopo la prima volta l'app ricorda quale account hai usato, così Google non lo chiede più.
async function driveAccess(write) {
  const cfg = state.meta.drive, level = !wholeDrive() ? drive.FILES : write ? drive.ALL : drive.READ;
  if (locked()) { openSheet('Accesso', gate()); throw new Error('prima serve l\'ok di chi gestisce l\'app.'); }
  const tokenValue = await drive.authorize(clientId(), { level, hint: cfg.account || approval()?.email });
  if (!cfg.account) {
    try { cfg.account = (await drive.account(tokenValue)).email; await db.setMeta('drive', cfg); } catch { /* si riprova la prossima volta */ }
  }
  return tokenValue;
}

async function syncDrive() {
  const cfg = state.meta.drive;
  const fid = drive.folderIdFrom(cfg.folder);
  if (!fid) { toast('Inserisci il link della cartella.'); return; }
  if (wholeDrive()) toast('Cerco documenti nuovi su Drive…');
  try {
    let sorting = cfg.sort !== false;
    const tokenValue = await driveAccess(sorting);
    const groups = await syncSplitwise(cfg, fid, tokenValue, sorting);
    const files = await drive.listPdfs(fid, tokenValue);
    // Se la cartella indicata è già una di quelle per tipo (es. "estratti conto"), non si creano sottocartelle lì dentro.
    if (sorting && MANAGED.includes(await drive.folderName(fid, tokenValue))) sorting = false;
    cfg.files = cfg.files || {}; cfg.sorted = cfg.sorted || {};
    // Buste paga archiviate con una versione che non leggeva ancora gli importi: si rileggono una volta.
    cfg.slips = cfg.slips || {};
    // Cedole e plusvalenze: fino alla v21 venivano solo riconosciute, quindi si rileggono una volta.
    cfg.events = cfg.events || {};
    const maybeEvents = (f) => /plusvalenz|cedol|dividend|provent/i.test(f.name) || f.path.at(-1) === 'sottoscrizioni e certificati';
    const slipMark = (f) => `${f.md5Checksum || f.modifiedTime}|${READER}`;
    const todo = files.filter((f) => (isArchivedPayslip(f.name) && cfg.slips[f.id] !== slipMark(f)) || cfg.files[f.id] !== (f.md5Checksum || f.modifiedTime)
      || (maybeEvents(f) && cfg.events[f.id] !== (f.md5Checksum || f.modifiedTime))
      || (sorting && maybeMisplaced(f) && cfg.sorted[f.id] !== stamp(f)));
    cfg.dates = cfg.dates || {};
    const undated = files.filter((f) => !todo.includes(f) && f.path[0] !== 'buste paga' && !isArchivedPayslip(f.name) && cfg.dates[f.id] !== datesMark(f));
    if (undated.length) await backfillDates(undated, tokenValue);
    if (!todo.length) {
      $('#import-report')?.replaceChildren();
      cfg.lastSync = new Date().toISOString(); await db.setMeta('drive', cfg);
      if (!groups) toast(!wholeDrive() ? 'Tutto aggiornato.' : undated.length ? `Drive: lette le date di ${undated.length} documenti.` : `Drive: ${files.length} PDF nella cartella, niente di nuovo.`);
      render(); return;
    }
    $('#import-report')?.replaceChildren(h('div', { class: 'report' }, `Scarico ${todo.length} PDF da Drive…`));
    const items = [];
    for (const f of todo) items.push({ name: f.name, data: await drive.downloadFile(f.id, tokenValue), _id: f.id, _v: f.md5Checksum || f.modifiedTime, _file: f });
    const auto = await importPdfs(items, { fromDrive: true, sorting });
    for (const it of items) { cfg.files[it._id] = it._v; cfg.dates[it._id] = datesMark(it._file); if (it._slip) cfg.slips[it._id] = slipMark(it._file); if (maybeEvents(it._file)) cfg.events[it._id] = it._v; }
    cfg.lastSync = new Date().toISOString();
    await db.setMeta('drive', cfg);
    if (auto.length) {
      const box = h('div', {}, h('p', { class: 'muted small' }, `Riordino ${auto.length} PDF su Drive…`));
      $('#import-report')?.append(box);
      box.replaceChildren(archiveReport(await archiveItems(auto, tokenValue), true));
    }
  } catch (err) {
    logError('salva', err);
    toast(`Drive: ${err.message || err}`);
  }
}

// ISIN → nome dello strumento, dai rendiconti titoli importati (per dare un nome alle conferme dei PAC).
function isinNames() {
  const out = {};
  for (const r of Object.values(state.meta.portfolio || {})) for (const x of r.holdings || []) if (x.isin) out[x.isin] = x.name;
  return out;
}

// Riquadro sotto il resoconto dell'import: dove finirebbe ogni PDF su Drive e il pulsante per salvarli.
function uploadBox(uploads) {
  const cfg = state.meta.drive;
  const ready = clientId() && drive.folderIdFrom(cfg.folder);
  const onDrive = !!uploads[0].file; // file già su Drive da rinominare, non da caricare
  const list = h('ul', { class: 'small' });
  const btn = ready ? h('button', { class: 'btn primary', onclick: () => {
    const missing = uploads.find((u) => !u.skip && u.payslip && !validMonth(u.payslip.month));
    if (missing) { toast(`Indica il mese di ${missing.source}.`); checks.open = true; return; }
    btn.disabled = true; working(uploadPending);
  } }) : null;
  const refresh = () => {
    const active = uploads.filter((u) => !u.skip);
    list.replaceChildren(...active.map((u) => h('li', {}, [...(u.file && !u.plan.move ? u.file.path : u.folder), finalName(u)].join(' / '))));
    if (btn) { btn.textContent = `${onDrive ? 'Sistema' : 'Salva'} su Drive (${active.length})`; btn.disabled = !active.length; }
  };
  const slips = uploads.filter((u) => u.payslip);
  const checks = h('details', { open: slips.some((u) => !u.payslip.sure) },
    h('summary', {}, 'Mese delle buste paga'), ...slips.map((u) => payslipFields(u, refresh)));
  refresh();
  return h('div', { class: 'subform', id: 'upload-box' },
    h('p', {}, onDrive ? 'Di queste buste paga non è chiaro il mese: controllalo, poi le rinomino su Drive.' : ready
      ? `Vuoi archiviare ${uploads.length === 1 ? 'questo PDF' : 'questi PDF'} nella cartella Drive, già divisi per tipo e rinominati? Quelli già presenti vengono saltati.`
      : `Collega la cartella Google Drive in Impostazioni per archiviare in automatico i PDF nelle cartelle giuste.`),
    h('details', {}, h('summary', {}, 'Dove finiscono'),
      list),
    slips.length ? checks : null,
    btn,
    h('div', { id: 'upload-report' }));
}

// Mese e tipo di una busta paga, correggibili prima di archiviarla. Per i PDF non riconosciuti
// (scansioni, file con password) prima si conferma che è una busta paga.
function payslipFields(u, refresh) {
  const update = () => { Object.assign(u, payslipTarget(u.payslip)); refresh(); };
  const month = h('input', { class: 'input', type: 'month', value: u.payslip.month || '', placeholder: 'AAAA-MM', onchange: () => { u.payslip.month = validMonth(month.value) ? month.value : null; update(); } });
  const kind = h('select', { class: 'select', onchange: () => { u.payslip.kind = kind.value; update(); } },
    ...Object.entries(PAYSLIP_KINDS).map(([k, label]) => h('option', { value: k, selected: k === u.payslip.kind }, label)));
  const fields = h('div', { class: 'form' }, h('label', {}, 'Mese', month), h('label', {}, 'Tipo', kind));
  fields.hidden = !!u.skip;
  const check = u.manual ? h('input', { type: 'checkbox', onchange: () => { u.skip = !check.checked; fields.hidden = u.skip; refresh(); } }) : null;
  return h('div', { class: 'payslip' }, h('p', { class: 'small' }, u.source),
    check ? h('div', { class: 'form' }, h('label', { class: 'check' }, check, 'È una busta paga: archiviala')) : null, fields);
}

// Mette i PDF al loro posto su Drive: carica quelli importati dal dispositivo, sposta o rinomina quelli già
// su Drive (u.file). I doppioni (stesso MD5 nella cartella di arrivo) restano dove sono: non si cancella niente.
async function archiveItems(list, tokenValue, onProgress = () => {}) {
  const cfg = state.meta.drive;
  const rootId = drive.folderIdFrom(cfg.folder);
  cfg.files = cfg.files || {}; cfg.sorted = cfg.sorted || {};
  const cache = new Map(), filesIn = new Map();
  const out = { done: 0, same: 0, failed: 0, lines: [] };
  let i = 0, subs = null;
  for (const u of list) {
    onProgress(++i, list.length);
    const f = u.file;
    try {
      // Se per quel datore c'è già una cartella fatta a mano (anche abbreviata) si usa quella.
      if (u.employer && u.folder.length === 2 && !(f && !u.plan.move)) {
        subs = subs || (await drive.listFolders(await drive.ensureFolder(rootId, [u.folder[0]], tokenValue, cache), tokenValue)).map((x) => x.name);
        const own = subs.find((s) => s.toLowerCase() === u.folder[1]) || subs.find((s) => !s.startsWith('_') && matchesEmployer(s, u.employer));
        if (own) u.folder = [u.folder[0], own];
      }
      const folderId = f && !u.plan.move ? f.parentId : await drive.ensureFolder(rootId, u.folder, tokenValue, cache);
      if (!filesIn.has(folderId)) filesIn.set(folderId, await drive.listFolderFiles(folderId, tokenValue));
      const present = filesIn.get(folderId).filter((x) => x.id !== f?.id);
      // Stesso contenuto (md5) nella stessa cartella = documento già archiviato, anche con un altro nome.
      const twin = present.find((x) => x.md5Checksum && x.md5Checksum === u.md5);
      if (twin) {
        out.same++;
        if (f) { cfg.sorted[f.id] = stamp(f); out.lines.push(`${where(f)}: doppione di ${twin.name}, lasciato dov'è`); }
        continue;
      }
      const wanted = f && !u.plan.rename ? f.name : finalName(u);
      let name = wanted;
      for (let n = 2; present.some((x) => x.name === name); n++) name = `${wanted.replace(/\.pdf$/i, '')} (${n}).pdf`;
      const res = f ? await drive.moveFile(f.id, { from: f.parentId, to: folderId, name }, tokenValue) : await drive.uploadPdf(folderId, name, u.bytes, tokenValue);
      filesIn.set(folderId, [...present, res]);
      cfg.files[res.id] = res.md5Checksum || res.modifiedTime; // la prossima sincronizzazione non lo reimporta
      const dest = f && !u.plan.move ? f.path : u.folder;
      out.lines.push(f ? `${where(f)} → ${[...dest, name].join(' / ')}` : [...dest, name].join(' / '));
      if (u.payslip) { if (!u.payslip.copy) storePayslip(u.payslip); await db.setMeta('payslips', state.meta.payslips); cfg.slips = { ...cfg.slips, [res.id]: `${res.md5Checksum || res.modifiedTime}|${READER}` }; }
      out.done++;
    } catch (err) {
      if (!f || !drive.hasValidToken()) throw err;
      logError('salva', err);
      out.failed++; out.lines.push(`${where(f)}: non spostato (${err.message || err})`);
    }
  }
  await db.setMeta('drive', cfg);
  return out;
}
const where = (f) => [...f.path, f.name].join(' / ');

function archiveReport(r, onDrive) {
  const n = r.done;
  return h('div', { class: 'report' },
    h('strong', {}, (onDrive ? `${n} PDF ${n === 1 ? 'riordinato' : 'riordinati'} su Drive` : `${n} PDF salvati su Drive`)
      + (r.same ? (onDrive ? `, ${r.same} ${r.same === 1 ? 'doppione' : 'doppioni'}` : `, ${r.same} c'erano già`) : '') + (r.failed ? `, ${r.failed} non spostati` : '') + '.'),
    r.lines.length ? h('ul', { class: 'small' }, ...r.lines.map((l) => h('li', {}, l))) : null);
}

async function uploadPending() {
  const cfg = state.meta.drive;
  const list = (state.pendingUploads || []).filter((u) => !u.skip);
  const out = $('#upload-report');
  if (!list.length || !drive.folderIdFrom(cfg.folder)) return;
  try {
    const tokenValue = await driveAccess(true);
    const r = await archiveItems(list, tokenValue, (i, n) => out?.replaceChildren(h('p', { class: 'muted small' }, `Salvo ${i} di ${n}…`)));
    state.pendingUploads = [];
    out?.replaceChildren(archiveReport(r, !!list[0].file));
  } catch (err) {
    logError('salva', err);
    out?.replaceChildren(h('p', { class: 'warn small' }, `Drive: ${err.message || err}`));
    const btn = $('#upload-box button'); if (btn) btn.disabled = false;
  }
}

function statementsSummary() {
  const list = Object.values(state.meta.statements || {}).sort((a, b) => (a.endDate < b.endDate ? -1 : 1));
  const gaps = [];
  // Ogni conto ha la sua serie di saldi: si confrontano solo gli estratti dello stesso conto.
  const last = new Map();
  for (const s of list) {
    const k = accountKey(s), prev = last.get(k);
    last.set(k, s);
    if (prev && (s.startDate > prev.endDate || Math.abs(s.start - prev.end) > 0.005)) {
      gaps.push({ bank: s.bank, account: s.account, from: prev.endDate, to: s.startDate, fromBalance: prev.end, toBalance: s.start });
    }
  }
  return { list, gaps };
}

// Unisce movimenti nuovi a quelli presenti.
// 1. Stesso id = stesso movimento (stesso file o stesso periodo riscaricato).
// 2. Tra fonti diverse (Excel e PDF descrivono lo stesso movimento con testi e date leggermente diversi):
//    stesso conto, stesso importo e date entro 4 giorni = stesso movimento. Ogni movimento presente si abbina una volta sola.
async function mergeTransactions(incoming) {
  const existing = new Set(state.txs.map((t) => t.id));
  const pool = new Map();
  const poolKey = (t) => `${accountKey(t)}|${Math.round(t.amount * 100)}`;
  for (const t of state.txs) {
    const k = poolKey(t);
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(t);
  }
  const used = new Set();
  const dayMs = 86400000;
  const fresh = [];
  let dup = 0, crossDup = 0;
  const now = new Date().toISOString();
  for (const t of incoming) {
    if (existing.has(t.id)) { dup++; continue; }
    const cands = (pool.get(poolKey(t)) || []).filter((x) => x.source !== t.source && !used.has(x.id)
      && Math.abs(Date.parse(x.date) - Date.parse(t.date)) <= 4 * dayMs);
    if (cands.length) {
      cands.sort((a, b) => Math.abs(Date.parse(a.date) - Date.parse(t.date)) - Math.abs(Date.parse(b.date) - Date.parse(t.date)));
      used.add(cands[0].id);
      crossDup++;
      continue;
    }
    Object.assign(t, categorize({ ...t, categorySource: 'none' }, state.rules), { importedAt: now });
    fresh.push(t);
  }
  await db.putMany('tx', fresh);
  state.txs.push(...fresh);
  await linkRefunds();
  return { fresh, dup, crossDup };
}

// Uno storno prende la categoria del pagamento che annulla (stesso importo, nei 120 giorni prima).
async function linkRefunds() {
  const changed = applyRefunds();
  if (changed.length) await db.putMany('tx', changed);
}
function applyRefunds() {
  const changed = [];
  const byAmount = new Map();
  for (const t of state.txs) if (t.amount < 0) {
    const k = Math.round(-t.amount * 100);
    if (!byAmount.has(k)) byAmount.set(k, []);
    byAmount.get(k).push(t);
  }
  for (const t of state.txs) {
    if (t.amount <= 0 || t.categorySource === 'manual' || !/STORNO/.test(normText(t.op))) continue;
    const orig = (byAmount.get(Math.round(t.amount * 100)) || [])
      .filter((x) => x.date <= t.date && Date.parse(t.date) - Date.parse(x.date) <= 120 * 86400000 && x.category)
      .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const category = orig ? orig.category : 'Altre spese';
    if (t.category !== category) { t.category = category; t.categorySource = 'refund'; changed.push(t); }
  }
  return changed;
}

let pdfjsPromise;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdfjs/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    });
  }
  return pdfjsPromise;
}

// Periodo e data di emissione di un documento della banca: servono a prevedere quando esce il prossimo.
async function storeDates(doc, type, parsed) {
  try {
    const d = await readDates(doc, type, parsed);
    if (d) state.meta.issued[dateKey(d)] = d;
    return !!d;
  } catch { return false; } // senza date il documento si importa lo stesso
}
// I riepiloghi dei PAC hanno solo l'ISIN: il nome del fondo arriva dai rendiconti titoli.
async function saveDates() {
  const names = isinNames();
  for (const d of Object.values(state.meta.issued)) if (d.isin && names[d.isin]) d.label = `Riepilogo PAC ${fundName(names[d.isin])}`;
  await db.setMeta('issued', state.meta.issued);
}
// PDF già importati prima che l'app leggesse le date: si rileggono una volta, solo per quelle.
async function backfillDates(files, tokenValue) {
  const cfg = state.meta.drive, lib = await loadPdfjs();
  let n = 0;
  for (const f of files) {
    $('#import-report')?.replaceChildren(h('div', { class: 'report' }, `Leggo le date di uscita dei documenti: ${++n} di ${files.length}…`));
    const data = await drive.downloadFile(f.id, tokenValue);
    try {
      const doc = await openPdf(data, lib), type = await detectPdfType(doc);
      if (hasDates(type)) await storeDates(doc, type, null);
    } catch { /* protetto o illeggibile: l'import lo ha già segnalato */ }
    cfg.dates[f.id] = datesMark(f);
  }
  await saveDates();
  await db.setMeta('drive', cfg);
}
const datesMark = (f) => `${f.md5Checksum || f.modifiedTime}|${DATES_READER}`;

async function importPdfs(files, { fromDrive = false, sorting = false } = {}) {
  $('#import-report')?.replaceChildren(h('div', { class: 'report' }, `Leggo ${files.length} file…`));
  const lib = await loadPdfjs();
  state.meta.statements = state.meta.statements || {};
  const rows = [];
  const first = !state.txs.length;
  let added = 0, dupTot = 0, crossTot = 0, uncat = 0, portfolioCount = 0, eventCount = 0, dated = 0;
  const skipped = {}; // documenti degli investimenti riconosciuti ma non necessari, per tipo
  // PDF scelti dal telefono o dal PC, da salvare su Drive nella cartella giusta. Il nome si decide alla fine,
  // quando i rendiconti titoli dello stesso import hanno già dato un nome ai fondi.
  const toArchive = [];
  const unknown = []; // PDF non riconosciuti o protetti da password: si possono archiviare a mano come busta paga
  let payslips = 0;
  const nameless = []; // buste paga senza il nome del datore, da abbinare quando le altre sono lette
  const left = []; // PDF su Drive non riconosciuti: restano dove sono
  const inPayslips = (f) => sorting && f._file.path[0] === 'buste paga';
  const byHand = { month: null, kind: 'mensile', sure: false };
  const queue = async (f, bytes, doc, type, parsed) => { if (doc && await storeDates(doc, type, parsed)) dated++; if (sorting || (!fromDrive && bytes)) toArchive.push({ f, bytes, doc, type, parsed }); };
  for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
    let bytes = null;
    try {
      const raw = f.data || new Uint8Array(await f.arrayBuffer());
      bytes = fromDrive ? null : raw.slice(); // pdf.js si prende il buffer: ne teniamo una copia per Drive
      const doc = await openPdf(raw, lib);
      // Una busta paga già archiviata si riconosce dal nome, che può contenere un mese corretto a mano.
      const type = fromDrive && isArchivedPayslip(f.name) ? 'busta-paga' : await detectPdfType(doc);
      if (type === 'rendiconto-titoli') {
        const p = await parseRendicontoTitoli(doc);
        const label = `Rendiconto titoli ${p.number || ''} al ${fmtDate(p.periodEnd)}`;
        if (!p.balanced) { rows.push({ file: f.name, label, key: p.periodEnd, text: `non importato: gli strumenti sommano ${plainEuro(p.sumHoldings, 2)} invece di ${plainEuro(p.total, 2)}. Mandalo a Claude per controllare il formato.`, bad: true }); continue; }
        const was = state.meta.portfolio[p.periodEnd];
        state.meta.portfolio[p.periodEnd] = { ...p, file: f.name };
        portfolioCount++;
        await queue(f, bytes, doc, type, p);
        rows.push({ file: f.name, label, key: p.periodEnd, text: `${was ? 'aggiornato' : 'nuovo'}: valore ${plainEuro(p.total, 2)}, ${p.movements.length} movimenti` });
        continue;
      }
      if (type === 'eventi-titoli') {
        const e = await parseEventiTitoli(doc);
        if (!e.balanced) { rows.push({ file: f.name, label: '', key: e.date, text: `non importato: gli accrediti non sommano ${plainEuro(e.total, 2)}. Mandalo a Claude per controllare il formato.`, bad: true }); continue; }
        const key = eventKey(e), was = state.meta.events[key];
        const { balanced, ...data } = e;
        state.meta.events[key] = { ...data, file: f.name };
        eventCount++;
        await queue(f, bytes, doc, type, e);
        rows.push({ file: f.name, label: 'Cedole e plusvalenze', key: e.date, text: `${was ? 'aggiornato' : 'nuovo'}: ${plainEuro(e.total, 2)} accreditati con valuta ${fmtDate(e.date)}` });
        continue;
      }
      if (INVEST_DOC_LABELS[type]) { skipped[INVEST_DOC_LABELS[type]] = (skipped[INVEST_DOC_LABELS[type]] || 0) + 1; await queue(f, bytes, doc, type, null); continue; }
      if (type === 'busta-paga') {
        const lines = await pdfLines(doc, 3);
        const p = fromDrive && isArchivedPayslip(f.name) ? periodFromName(f.name) : payslipPeriod(lines.map((l) => l.text));
        const amounts = payslipAmounts(lines);
        p.employer = payslipEmployer(lines); p.file = f.name;
        if (amounts?.balanced) { const { balanced, ...a } = amounts; Object.assign(p, a); }
        if (p.sure && p.employer) storePayslip(p);
        else if (p.sure) nameless.push(p);
        f._slip = true;
        payslips++;
        await queue(f, bytes, doc, type, p);
        if (!fromDrive) rows.push({ file: f.name, label: '', key: p.month || '9997', text: p.month ? `busta paga di ${monthName(p.month)}${p.kind !== 'mensile' ? ` (${p.kind})` : ''}${p.sure ? '' : ', mese da confermare'}${p.gross != null ? `: lordo ${plainEuro(p.gross, 2)}, netto ${plainEuro(p.net, 2)}` : ''}` : 'busta paga, mese da indicare' });
        if (amounts && !amounts.balanced) rows.push({ file: f.name, label: '', key: p.month || '9997', text: 'i totali della busta paga non tornano: importi non salvati. Mandala a Claude per controllare il formato.', bad: true });
        continue;
      }
      if (type === 'certificazione-unica') {
        const lines = await pdfLines(doc, 1);
        const cu = { year: certificateYear(lines.map((l) => l.text).join('\n')), employer: payslipEmployer(lines) };
        rows.push({ file: f.name, label: '', key: '9995', text: `certificazione unica sui redditi ${cu.year}, solo da archiviare` });
        await queue(f, bytes, doc, type, cu); continue;
      }
      if (type === 'adesione-fondo-pensione') { rows.push({ file: f.name, label: '', key: '9996', text: 'adesione al fondo pensione, solo da archiviare' }); await queue(f, bytes, doc, type, null); continue; }
      if (type !== 'estratto-conto') {
        // Una scansione messa a mano in "buste paga" è una busta paga: manca solo il mese.
        if (inPayslips(f)) { payslips++; await queue(f, null, doc, 'busta-paga', { ...byHand }); continue; }
        if (sorting) left.push(f);
        if (bytes) unknown.push({ name: f.name, bytes });
        rows.push({ file: f.name, label: '', key: '9998', code: 'sconosciuto', text: type === 'poste' ? 'sembra un documento di Poste Italiane: l\'app non lo sa ancora leggere' : 'non riconosciuto: non è un estratto conto, un rendiconto titoli o una busta paga leggibile', bad: true });
        continue;
      }
      const r = await parseIntesaPdf(doc, lib);
      const label = `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`;
      if (!r.balanced) {
        rows.push({ file: f.name, label, key: r.endDate, text: `non importato: la somma dei movimenti (${plainEuro(r.sum, 2)}) non torna con i saldi. Mandalo a Claude per controllare il formato.`, bad: true });
        continue;
      }
      await queue(f, bytes, doc, type, r);
      const { fresh, dup, crossDup } = await mergeTransactions(r.transactions);
      const own = accountKey(r) !== 'intesa';
      state.meta.statements[`${own ? `${accountKey(r)}|` : ''}${r.statementNo}|${r.endDate}`] = { ...(own ? { bank: r.bank, account: r.account } : {}), statementNo: r.statementNo, startDate: r.startDate, endDate: r.endDate, start: r.start, end: r.end, n: r.transactions.length, file: f.name };
      added += fresh.length; dupTot += dup; crossTot += crossDup; uncat += fresh.filter((t) => !t.category).length;
      rows.push({ file: f.name, label, key: r.endDate, text: fresh.length ? `${fresh.length} nuovi${crossDup ? `, ${crossDup} già arrivati dall'Excel` : ''}` : 'già importato' });
      state.meta.imports.push({ at: new Date().toISOString(), file: f.name, added: fresh.length, duplicates: dup + crossDup });
    } catch (err) {
      const locked = err?.name === 'PasswordException';
      if (fromDrive && isArchivedPayslip(f.name)) { const p = periodFromName(f.name); p.file = f.name; storePayslip(p); f._slip = true; payslips++; await queue(f, null, null, 'busta-paga', p); continue; }
      if (locked && inPayslips(f)) { payslips++; await queue(f, null, null, 'busta-paga', { ...byHand }); continue; }
      if (locked && bytes) unknown.push({ name: f.name, bytes });
      rows.push({ file: f.name, label: '', key: '9999', code: locked ? 'password' : errorCode(err), text: locked ? 'protetto da password, non posso leggerlo' : `non letto: ${err.message || err}`, bad: true });
    }
  }
  for (const r of rows) if (r.bad) logError('lettura', r.code || 'totali');
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const nSkipped = Object.values(skipped).reduce((a, n) => a + n, 0);
  if (nSkipped) rows.push({ label: '', text: `${nSkipped} altri documenti degli investimenti riconosciuti (${Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(', ')}): i numeri sono già nei rendiconti titoli, li puoi comunque archiviare su Drive` });
  const names = isinNames();
  for (const p of nameless) {
    p.employer = sameSlipEmployer(p, state.meta.payslips);
    p.copy = !!p.employer; // i suoi importi ci sono già
    if (!p.copy) storePayslip(p);
  }
  toArchive.sort((a, b) => !!a.parsed?.copy - !!b.parsed?.copy); // il nome senza "(2)" va alla versione completa
  const uploads = [], auto = [];
  for (const f of left) state.meta.drive.sorted[f._file.id] = stamp(f._file);
  for (const a of toArchive) {
    try {
      const u = { ...(await driveTarget(a.doc, a.type, a.parsed, names, a.f.name)), source: a.f.name, employer: a.parsed?.employer, payslip: a.type === 'busta-paga' ? { ...a.parsed } : null, certificate: a.type === 'certificazione-unica' ? a.parsed : null };
      if (!sorting) { uploads.push({ ...u, bytes: a.bytes, md5: md5(a.bytes) }); continue; }
      const file = a.f._file;
      const plan = sortPlan(file, u);
      if (!plan) { state.meta.drive.sorted[file.id] = stamp(file); continue; }
      // Mese incerto: prima lo conferma la persona. Il resto si sistema da solo.
      (u.payslip && !u.payslip.sure ? uploads : auto).push({ ...u, file, plan, md5: file.md5Checksum });
    } catch { /* senza nome non si archivia */ }
  }
  for (const x of unknown) {
    const payslip = { month: null, kind: 'mensile', sure: false };
    uploads.push({ ...payslipTarget(payslip), bytes: x.bytes, md5: md5(x.bytes), source: x.name, payslip, manual: true, skip: true });
  }
  if (payslips && fromDrive) rows.push({ label: '', text: `${payslips} ${payslips === 1 ? 'busta paga' : 'buste paga'} nella cartella Drive` });
  state.pendingUploads = uploads;
  // Chi carica tutto dall'app non deve confermare ogni volta: quello che è chiaro va subito su Drive.
  const direct = !fromDrive && !wholeDrive() && drive.folderIdFrom(state.meta.drive.folder) && drive.hasValidToken() ? uploads.filter((u) => !u.skip && (!u.payslip || u.payslip.sure)) : [];
  await db.setMeta('statements', state.meta.statements);
  await db.setMeta('imports', state.meta.imports);
  if (portfolioCount) await db.setMeta('portfolio', state.meta.portfolio);
  if (eventCount) await db.setMeta('events', state.meta.events);
  if (dated) await saveDates();
  if (payslips) await db.setMeta('payslips', state.meta.payslips);
  render();
  const gaps = statementsSummary().gaps;
  if (!$('#import-report')) { toast(`${added} movimenti nuovi da ${files.length} PDF${portfolioCount ? `, ${portfolioCount} rendiconti titoli` : ''}${payslips ? `, ${payslips} ${payslips === 1 ? 'busta paga' : 'buste paga'}` : ''}.`); return auto; }
  const rest = uploads.filter((u) => !direct.includes(u)), saved = h('div', {});
  state.pendingUploads = rest;
  const start = first && added > 0;
  $('#import-report').replaceChildren(h('div', { class: `report ${rows.some((r) => r.bad) ? 'error' : ''}` },
    h('strong', {}, `${added} movimenti nuovi da ${files.length} file${portfolioCount ? `, ${portfolioCount} rendiconti titoli` : ''}${payslips ? `, ${payslips} ${payslips === 1 ? 'busta paga' : 'buste paga'}` : ''}`),
    h('ul', {}, ...rows.map((r) => h('li', { class: r.bad ? 'warn' : '' }, r.label || r.file ? `${r.label || r.file}: ${r.text}` : r.text))),
    gaps.length ? h('p', { class: 'warn small' }, (gaps.length === 1 ? 'Manca un estratto conto' : `Mancano ${gaps.length} estratti conto`) + ': vedi “Da controllare”.') : null,
    start || uncat ? h('div', { class: 'btn-row' }, start ? h('button', { class: 'btn primary', onclick: () => go('home') }, 'Guarda i tuoi conti') : null,
      uncat ? h('button', { class: `btn ${start ? 'fill' : 'primary'}`, onclick: () => { toList({ only: 'uncat' }); } }, `Categorizza ${uncat} movimenti`) : null) : null,
    start && state.install ? h('p', { class: 'small' }, 'Vuoi ritrovarla al volo? ', link('Metti l\'app sul telefono o sul computer', () => state.install?.prompt())) : null,
    saved, rest.length ? uploadBox(rest) : null));
  if (direct.length) {
    const say = (...x) => saved.replaceChildren(...x);
    try { say(archiveReport(await archiveItems(direct, await driveAccess(true), (i, n) => say(h('p', { class: 'muted small' }, `Salvo nel tuo Drive ${i} di ${n}…`))))); }
    catch (err) { logError('salva', err); state.pendingUploads = uploads; $('#upload-box')?.remove(); say(h('p', { class: 'warn small' }, `Drive: ${err.message || err}`), uploadBox(uploads)); }
  }
  return auto;
}

async function importExcel(file) {
  // Un Excel non dice sempre di che banca è: con una banca che l'app non legge ancora finirebbe tra i movimenti Intesa.
  if (myBank() && !myBank().reads) {
    $('#import-report')?.replaceChildren(h('div', { class: 'report error' }, h('strong', {}, `${file.name}: non caricato`), h('p', { class: 'small' }, `Hai scelto ${myBank().name}, che l'app non legge ancora. Se il file è di un'altra banca, cambiala in “Dove trovo i documenti” e ricaricalo.`)));
    return;
  }
  const report = $('#import-report');
  try {
    const buf = await file.arrayBuffer();
    if (!window.XLSX) throw new Error('Libreria Excel non caricata: riapri l\'app con la connessione attiva una volta.');
    const parsed = parseIntesaWorkbook(new Uint8Array(buf), window.XLSX);
    const { fresh, dup, crossDup } = await mergeTransactions(parsed.transactions);
    const now = new Date().toISOString();
    const range = parsed.transactions.length ? `${fmtDate(parsed.transactions[0].date)} – ${fmtDate(parsed.transactions.at(-1).date)}` : '';
    state.meta.imports.push({ at: now, file: file.name, added: fresh.length, duplicates: dup + crossDup });
    await db.setMeta('imports', state.meta.imports);
    const uncat = fresh.filter((t) => !t.category).length;
    render();
    $('#import-report').replaceChildren(h('div', { class: 'report' },
      h('strong', {}, `${fresh.length} movimenti nuovi`), range ? ` (${range})` : '',
      h('ul', {},
        h('li', {}, `${dup} già presenti${crossDup ? `, più ${crossDup} già arrivati da un estratto conto` : ''}`),
        parsed.skippedPending ? h('li', {}, `${parsed.skippedPending} non ancora contabilizzati, ignorati: arriveranno col prossimo import`) : null,
        parsed.skippedInvalid ? h('li', {}, `${parsed.skippedInvalid} righe senza data o importo ignorate`) : null,
        h('li', {}, uncat ? `${uncat} da categorizzare` : 'Tutti categorizzati')),
      uncat ? h('button', { class: 'btn primary', onclick: () => { toList({ only: 'uncat' }); } }, 'Categorizza ora') : null));
  } catch (err) {
    logError('lettura', err);
    (report || $('#main')).prepend(h('div', { class: 'report error' }, h('strong', {}, 'Import non riuscito. '), String(err.message || err)));
  }
}

async function importJson(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== APP_ID || !Array.isArray(data.transactions)) throw new Error('Non è un file storico o di backup di questa app.');
    // Unione tra dispositivi: vince sempre la modifica più recente, così importare un backup vecchio
    // non cancella le correzioni fatte dopo.
    const stamp = (x) => x?.updatedAt || x?.createdAt || '';
    const byId = new Map(state.txs.map((t) => [t.id, t]));
    const fresh = [], changedTx = [];
    for (const t of data.transactions) {
      if (!t || !t.id || !t.date || typeof t.amount !== 'number') continue;
      const cur = byId.get(t.id);
      if (!cur) { fresh.push(t); continue; }
      let changed = false;
      if (t.categorySource === 'manual' && (cur.categorySource !== 'manual' || (t.categorizedAt || '') > (cur.categorizedAt || ''))) {
        Object.assign(cur, { category: t.category, categorySource: 'manual', categorizedAt: t.categorizedAt, note: t.note });
        changed = true;
      }
      if (t.investReviewed && !cur.investReviewed) { cur.investReviewed = true; changed = true; }
      if (changed) changedTx.push(cur);
    }
    await db.putMany('tx', [...fresh, ...changedTx]);
    state.txs.push(...fresh);
    const mergeNewer = async (store, list, incoming) => {
      const cur = new Map(list.map((x) => [x.id, x]));
      const take = incoming.filter((x) => !cur.has(x.id) || stamp(x) >= stamp(cur.get(x.id)));
      await db.putMany(store, take);
      const ids = new Set(take.map((x) => x.id));
      return { merged: [...list.filter((x) => !ids.has(x.id)), ...take], taken: take.length, kept: incoming.length - take.length };
    };
    const rr = await mergeNewer('rules', state.rules, (data.rules || []).filter((r) => r.id && r.pattern && r.category));
    state.rules = rr.merged.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    const pr = await mergeNewer('phases', state.phases, (data.phases || []).filter((p) => p.id && p.name && p.start));
    state.phases = pr.merged;
    if (data.meta?.customCategories) { addCustomCategories(data.meta.customCategories); await db.setMeta('customCategories', customCategories()); }
    if (data.meta?.historyCutoff) { state.meta.historyCutoff = data.meta.historyCutoff; await db.setMeta('historyCutoff', data.meta.historyCutoff); }
    if (data.meta?.portfolio) { state.meta.portfolio = { ...data.meta.portfolio, ...state.meta.portfolio }; await db.setMeta('portfolio', state.meta.portfolio); }
    if (data.meta?.contracts) {
      const cur = { ...state.meta.contracts };
      for (const [k, c] of Object.entries(data.meta.contracts)) if (!cur[k] || (c.updatedAt || '') >= (cur[k].updatedAt || '')) cur[k] = c;
      state.meta.contracts = cur; await db.setMeta('contracts', cur);
    }
    if (data.meta?.splitwise) {
      const inc = data.meta.splitwise, cur = state.meta.splitwise;
      state.meta.splitwise = { ...cur, me: cur.me || inc.me || '', count: cur.groups.length ? cur.count : inc.count, groups: mergeGroups(cur.groups, inc.groups) };
      upgradeGroups(state.meta.splitwise.groups);
      await db.setMeta('splitwise', state.meta.splitwise);
    }
    if (data.meta?.ui && (data.meta.ui.updatedAt || '') > (state.meta.ui.updatedAt || '')) { state.meta.ui = data.meta.ui; await db.setMeta('ui', data.meta.ui); }
    if (data.meta?.events) { state.meta.events = { ...data.meta.events, ...state.meta.events }; await db.setMeta('events', state.meta.events); }
    if (data.meta?.payslips) { state.meta.payslips = { ...data.meta.payslips, ...state.meta.payslips }; await db.setMeta('payslips', state.meta.payslips); }
    if (data.meta?.forecasts) { state.meta.forecasts = { ...data.meta.forecasts, ...state.meta.forecasts }; await db.setMeta('forecasts', state.meta.forecasts); }
    if (data.meta?.values) { state.meta.values = { ...data.meta.values, ...state.meta.values }; await db.setMeta('values', state.meta.values); }
    if (data.meta?.issued) { state.meta.issued = { ...data.meta.issued, ...state.meta.issued }; await db.setMeta('issued', state.meta.issued); }
    if (data.meta?.reminders) { state.meta.reminders = { ...data.meta.reminders, ...state.meta.reminders }; await db.setMeta('reminders', state.meta.reminders); }
    if (data.meta?.couple) {
      const cur = { ...state.meta.couple };
      for (const [k, c] of Object.entries(data.meta.couple)) if (!cur[k] || stamp(c) > stamp(cur[k])) cur[k] = c;
      state.meta.couple = cur; await db.setMeta('couple', cur);
    }
    if (data.meta?.statements) { state.meta.statements = { ...data.meta.statements, ...state.meta.statements }; await db.setMeta('statements', state.meta.statements); }
    await recategorizeAll();
    state.meta.imports.push({ at: new Date().toISOString(), file: file.name, added: fresh.length, duplicates: data.transactions.length - fresh.length });
    await db.setMeta('imports', state.meta.imports);
    const kept = rr.kept + pr.kept;
    toast(`${fresh.length} movimenti nuovi, ${changedTx.length} categorie corrette, ${rr.taken} regole e ${pr.taken} fasi importate${kept ? `; ${kept} tenute nella versione più recente già presente` : ''}.${data.meta?.splitwise ? ` Gruppi Splitwise: ${data.meta.splitwise.groups.length}.` : ''}`);
    render();
  } catch (err) {
    toast(`Import non riuscito: ${err.message || err}`);
  }
}

const BACKUP_META = ['historyCutoff', 'customCategories', 'portfolio', 'events', 'issued', 'reminders', 'payslips', 'contracts', 'values', 'forecasts', 'splitwise', 'couple', 'statements', 'ui'];
const backupOf = ({ tx, rules, phases, meta }) => ({ app: APP_ID, version: 1, exportedAt: new Date().toISOString(), transactions: tx, rules, phases, meta: Object.fromEntries(BACKUP_META.map((k) => [k, meta[k]])) });

async function shareFile(data, name) {
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  let shared = false;
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); shared = true; }
  } catch (e) { if (e.name === 'AbortError') return false; }
  if (!shared) {
    const a = h('a', { href: URL.createObjectURL(file), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return true;
}

async function exportBackup() {
  const data = backupOf({ tx: state.txs, rules: state.rules, phases: state.phases, meta: { ...state.meta, customCategories: customCategories() } });
  if (!await shareFile(data, `finanze-backup-${new Date().toISOString().slice(0, 10)}.json`)) return;
  toast('Copia pronta.');
  render();
}

// ---------- Finestre ----------
function openDialog(name, body, onSave, onDelete) {
  const dlg = $('#dialog');
  dlg.replaceChildren(h('form', { method: 'dialog', class: 'dialog-inner' },
    h('h2', { tabindex: '-1', autofocus: true }, name), h('div', { class: 'dialog-body' }, body),
    h('div', { class: 'btn-row end dialog-actions' },
      onDelete ? h('button', { class: 'btn danger', type: 'button', onclick: async () => { if (await onDelete()) dlg.close(); } }, 'Elimina') : null,
      h('button', { class: 'btn ghost', value: 'cancel', formnovalidate: true }, 'Annulla'),
      h('button', { class: 'btn primary', value: 'save' }, 'Salva'))));
  const form = dlg.querySelector('form');
  form.addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'save') return;
    e.preventDefault();
    if (await onSave()) dlg.close();
  });
  dlg.showModal();
}
// Finestra di sola scelta: si chiude scegliendo, con la X o toccando fuori.
function openSheet(name, body) {
  const dlg = $('#dialog');
  if (dlg.open) dlg.close(); // una finestra può aprirne un'altra
  dlg.replaceChildren(h('div', { class: 'dialog-inner sheet' }, h('div', { class: 'sheet-head' }, h('h2', { tabindex: '-1', autofocus: true }, name), h('button', { class: 'icon-btn', 'aria-label': 'Chiudi', onclick: closeDialog }, icon('close', 20))), h('div', { class: 'dialog-body' }, body)));
  dlg.showModal();
}
const closeDialog = () => $('#dialog').close();

// ---------- Avvio ----------
async function init() {
  startLog();
  Object.assign(state, parseRoute(location.hash.slice(1)));
  history.scrollRestoration = 'manual';
  history.replaceState({ trail: history.state?.trail || [currentRoute()] }, '', `#${currentRoute()}`);
  window.addEventListener('popstate', () => {
    const { view, arg } = parseRoute(location.hash.slice(1)), route = routeOf(view, arg);
    if (keepInvite()) { render(); return; }
    if (route === currentRoute()) return;
    scrolls.set(currentRoute(), window.scrollY);
    if ($('#dialog').open) closeDialog();
    show(route, scrolls.get(route) || 0);
  });
  $('#dialog').addEventListener('click', (e) => { if (e.target === e.currentTarget && e.currentTarget.querySelector('.sheet')) closeDialog(); });
  await load();
  await keepInvite();
  db.onChange(dataChanged);
  onHiddenChange(() => { refreshTexts($('#dialog')); redrawAmounts(); });
  if (tabs) tabs.onmessage = otherTabChanged;
  db.requestPersistence();
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.install = e; }); // Chrome: l'app si può installare
  window.addEventListener('appinstalled', () => { state.install = null; });
  render();
  // Le modifiche degli altri dispositivi arrivano all'apertura e quando torni sull'app, finché il permesso di Google vale.
  const pull = () => { if (document.visibilityState === 'visible') pushSoon(100); };
  document.addEventListener('visibilitychange', pull);
  window.addEventListener('online', pull);
  pull();
  takeShared().catch((err) => toast(`Non riesco a leggere i file condivisi: ${err.message || err}`));
  // Su Android la barra degli indirizzi e la tastiera cambiano solo l'altezza: si ridisegna solo se cambia la larghezza.
  let rt, lastW = window.innerWidth;
  window.addEventListener('resize', () => { if (window.innerWidth === lastW) return; lastW = window.innerWidth; clearTimeout(rt); rt = setTimeout(render, 200); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  // Dopo l'installazione sulla schermata Home il controllo in background può diventare disponibile: riprova in silenzio.
  if (state.meta.notify?.enabled && !state.meta.notify.periodic && 'Notification' in window && Notification.permission === 'granted') enableNotifications().catch(() => {});
}

init();
