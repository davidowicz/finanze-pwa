import * as db from './db.js';
import { parseIntesaWorkbook, suggestKeyword, normText } from './intesa.js';
import { parseIntesaPdf, openPdf, pdfLines, detectPdfType, INVEST_DOC_LABELS } from './intesa-pdf.js';
import { parseRendicontoTitoli, portfolioStats } from './portfolio.js';
import { driveTarget, finalName } from './docnames.js';
import { payslipPeriod, payslipTarget, isArchivedPayslip, periodFromName, payslipAmounts, payslipEmployer, employerFolder, matchesEmployer, payslipKey, payslipRows, sameSlipEmployer, certificateYear, READER, monthName, validMonth, PAYSLIP_KINDS } from './payslip.js';
import { MANAGED, stamp, maybeMisplaced, sortPlan } from './sorting.js';
import { compareJobs, REGIMES, LOCAL_TAX } from './compare.js';
import { sameGroup, driveName, isSplitwiseCsv, parseSplitwise, addGroup, mergeGroups, guessMe, reconcile, houseAndTrips, tripDates, span, proposeTrips, tripCandidates, albumUrl, longDate, upgradeGroups } from './splitwise.js';
import { md5 } from './md5.js';
import './expected.js'; // definisce globalThis.FinanzeExpected (condiviso col service worker)
const expectedDocs = () => globalThis.FinanzeExpected.expectedDocs(state.meta);
import { CATEGORIES, UNCATEGORIZED, DEFAULT_RULES, INVEST_CATEGORIES, KIND_LABELS, categorize, categoryKind, matchesRule, addCustomCategories, removeCustomCategory, customCategories } from './categories.js';
import * as drive from './drive.js';
import { summarize, monthlySeries, phaseStats, dataBounds, GROUPS, monthKey, monthRange, investStats, investCandidates, salaryStats, completeUntil } from './stats.js';
import { lineChart, hBarChart, euro, monthLabel } from './charts.js';

const APP_ID = 'finanze-pwa';
const state = {
  txs: [], rules: [], phases: [], meta: {},
  view: 'overview', period: 'all',
  filter: { q: '', category: '', only: '' },
  listLimit: 150,
};

// ---------- Utilità DOM (testo sempre via textContent: i dati della banca non sono HTML) ----------
function h(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'value') n.value = v;
    else if (v === true) n.setAttribute(k, '');
    else n.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}
const $ = (sel) => document.querySelector(sel);
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const fmtDate = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- Dati ----------
async function load() {
  addCustomCategories(await db.getMeta('customCategories', []));
  [state.txs, state.rules, state.phases] = await Promise.all([db.getAll('tx'), db.getAll('rules'), db.getAll('phases')]);
  state.rules.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  state.meta = {
    imports: await db.getMeta('imports', []),
    lastBackup: await db.getMeta('lastBackup', null),
    historyCutoff: await db.getMeta('historyCutoff', null),
    statements: await db.getMeta('statements', {}),
    drive: await db.getMeta('drive', { clientId: '', folder: '', files: {}, lastSync: null }),
    portfolio: await db.getMeta('portfolio', {}),
    payslips: await db.getMeta('payslips', {}),
    contracts: await db.getMeta('contracts', {}),
    notify: await db.getMeta('notify', {}),
    splitwise: await db.getMeta('splitwise', { me: '', count: true, groups: [] }),
  };
  if (upgradeGroups(state.meta.splitwise.groups)) await db.setMeta('splitwise', state.meta.splitwise);
}

async function recategorizeAll() {
  const changed = [];
  for (const t of state.txs) {
    const { category, categorySource } = categorize(t, state.rules);
    if (category !== t.category || categorySource !== t.categorySource) {
      t.category = category; t.categorySource = categorySource; changed.push(t);
    }
  }
  if (changed.length) await db.putMany('tx', changed);
  await linkRefunds();
  return changed.length;
}

function periodRange() {
  const p = state.period;
  const b = dataBounds(state.txs);
  if (!b) return {};
  if (p === 'all') return {};
  if (p === '12m') {
    const d = new Date(b.max);
    d.setMonth(d.getMonth() - 11);
    return { from: `${monthKey(d.toISOString().slice(0, 10))}-01`, to: b.max };
  }
  if (p.startsWith('y:')) { const y = p.slice(2); return { from: `${y}-01-01`, to: `${y}-12-31` }; }
  if (p.startsWith('p:')) { const ph = state.phases.find((x) => x.id === p.slice(2)); if (ph) return { from: ph.start, to: ph.end || null }; }
  return {};
}

function phaseBands() {
  return state.phases.slice().sort((a, b) => (a.start < b.start ? -1 : 1)).map((p) => ({ start: p.start, end: p.end || '9999-12-31', label: p.name }));
}

// ---------- Spese divise (Splitwise) ----------
// Riconciliazione con i movimenti del conto. state.stat sono i movimenti usati nei totali: con la tua quota
// delle spese divise e senza i pareggi. I movimenti salvati non cambiano.
function refreshSplit() {
  const sw = state.meta.splitwise;
  state.split = sw.me && sw.groups.length ? reconcile(state.txs, sw.groups, sw.me) : null;
  state.stat = state.split && sw.count !== false ? state.split.txs : state.txs;
}

// ---------- Viste ----------
function render() {
  refreshSplit();
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  const main = $('#main');
  main.replaceChildren();
  const views = { overview: renderOverview, phases: renderPhases, invest: renderInvest, list: renderList, data: (m) => { renderImport(m); renderRules(m); } };
  (views[state.view] || renderOverview)(main);
  main.focus({ preventScroll: true });
}

function emptyState(main) {
  main.append(
    h('section', { class: 'card empty' },
      h('h2', {}, 'Nessun movimento ancora'),
      h('p', {}, 'Importa il file storico preparato da Claude oppure un Excel scaricato dall\'app Intesa Sanpaolo.'),
      h('button', { class: 'btn primary', onclick: () => go('data') }, 'Vai a Importa')));
}

function periodSelect() {
  const b = dataBounds(state.txs);
  const years = [];
  if (b) for (let y = Number(b.max.slice(0, 4)); y >= Number(b.min.slice(0, 4)); y--) years.push(y);
  const sel = h('select', { class: 'select', 'aria-label': 'Periodo', onchange: (e) => { state.period = e.target.value; render(); } },
    h('option', { value: 'all' }, 'Tutto lo storico'),
    h('option', { value: '12m' }, 'Ultimi 12 mesi'),
    state.phases.length ? h('optgroup', { label: 'Fasi' }, ...state.phases.slice().sort((a, b) => (a.start < b.start ? -1 : 1)).map((p) => h('option', { value: `p:${p.id}` }, p.name))) : null,
    h('optgroup', { label: 'Anni' }, ...years.map((y) => h('option', { value: `y:${y}` }, String(y)))));
  sel.value = state.period;
  return sel;
}

function statTile(label, value, sub) {
  return h('div', { class: 'tile' }, h('div', { class: 'tile-label' }, label), h('div', { class: 'tile-value' }, value), sub ? h('div', { class: 'tile-sub' }, sub) : null);
}

// Spiegazioni lunghe: sul telefono stanno dietro una riga da toccare, sul PC si leggono subito.
function note(text, label = 'Come funziona') {
  if (text.length <= 100) return h('p', { class: 'muted' }, text);
  if (window.matchMedia('(min-width: 720px)').matches) return h('p', { class: 'muted' }, text);
  return h('details', { class: 'note' }, h('summary', {}, label), h('p', { class: 'muted' }, text));
}

function legend(items) {
  return h('div', { class: 'legend' }, ...items.map((i) => h('span', { class: 'legend-item' }, h('span', { class: 'legend-key', style: `background:${i.color}` }), i.name)));
}

function chartCard(title, subtitle, legendItems, drawFn) {
  const box = h('div', { class: 'chart' });
  const card = h('section', { class: 'card' }, h('h2', {}, title), subtitle ? note(subtitle, 'Come si legge') : null, legendItems ? legend(legendItems) : null, box);
  requestAnimationFrame(() => drawFn(box));
  card._draw = () => drawFn(box);
  return card;
}

function renderOverview(main) {
  if (!state.txs.length) return emptyState(main);
  const { from, to } = periodRange();
  const s = summarize(state.stat, from, to);
  const series = monthlySeries(state.stat, from, to);
  main.append(h('div', { class: 'filters' }, periodSelect()));
  const dcfg = state.meta.drive;
  if (dcfg.clientId && dcfg.folder && (!dcfg.lastSync || Date.now() - Date.parse(dcfg.lastSync) > 7 * 86400000)) {
    main.append(h('button', { class: 'banner', onclick: async () => { go('data'); await syncDrive(); } }, 'Controlla se ci sono estratti conto nuovi su Drive', h('span', { 'aria-hidden': 'true' }, ' ↻')));
  }
  for (const d of expectedDocs().filter((x) => x.status !== 'prossimo')) {
    main.append(h('button', { class: 'banner', onclick: () => go('data') }, d.text, h('span', { 'aria-hidden': 'true' }, ' →')));
  }
  if (s.uncategorized) {
    main.append(h('button', { class: 'banner', onclick: () => { state.filter = { q: '', category: '', only: 'uncat' }; go('list'); } },
      `${s.uncategorized} movimenti da categorizzare in questo periodo`, h('span', { 'aria-hidden': 'true' }, ' →')));
  }
  const months = s.months || 1;
  const pac = activePlans();
  const inc = completeUntil(state.stat);
  main.append(h('section', { class: 'tiles' },
    statTile('Retribuzione netta al mese', euro(s.retributionPerMonth), s.salaryMonths ? `stipendi con 13ª e 14ª, compensi e 730, sui ${s.salaryMonths} mesi con stipendio` : 'nessuno stipendio nel periodo'),
    statTile('Spese al mese', euro(s.spending / months), 'investimenti esclusi'),
    statTile('Risparmio dal lavoro al mese', euro(s.workSavings / months), 'stipendi e compensi meno spese'),
    statTile('Tasso di risparmio', pct(s.rate), 'sul reddito da lavoro'),
    statTile('PAC al mese', euro(pac.monthly), pac.list.length ? `${pac.list.length} piani attivi; una tantum: ${euro(s.investedOneOff)} nel periodo` : `una tantum: ${euro(s.investedOneOff)} nel periodo`),
    statTile('Entrate straordinarie', euro(s.extra), 'aiuti di famiglia, rimborsi, altro: fuori dal tasso')));
  if (inc.excluded.length) {
    main.append(h('p', { class: 'muted small' }, `${inc.excluded.map(monthLabel).join(', ')} non ${inc.excluded.length === 1 ? 'è' : 'sono'} nelle medie e nei grafici: lo stipendio di quel mese non è ancora arrivato.`));
  }

  main.append(houseTripsCard(from, to));

  const css = getComputedStyle(document.documentElement);
  const c1 = css.getPropertyValue('--series-1').trim();
  const c2 = css.getPropertyValue('--series-2').trim();
  const c3 = css.getPropertyValue('--series-3').trim();
  const c4 = css.getPropertyValue('--series-4').trim();
  const bands = phaseBands();
  const ms = series.map((r) => r.month);
  main.append(chartCard('Entrate, spese e investimenti per mese', 'Stipendi per mese di competenza. I picchi gialli sono soldi arrivati da fuori (famiglia, rimborsi), quelli verdi i soldi spostati in investimenti.',
    [{ name: 'Stipendio e compensi', color: c1 }, { name: 'Spese', color: c2 }, { name: 'Investimenti', color: c3 }, { name: 'Entrate straordinarie', color: c4 }],
    (box) => lineChart(box, { months: ms, bands, label: 'Entrate, spese e investimenti per mese', series: [
      { name: 'Stipendio e compensi', color: c1, values: series.map((r) => r.work) },
      { name: 'Spese', color: c2, values: series.map((r) => r.spending) },
      { name: 'Investimenti', color: c3, values: series.map((r) => r.invested) },
      { name: 'Entrate straordinarie', color: c4, values: series.map((r) => r.extra) }] })));
  main.append(salaryCard(from, to, c1));
  main.append(payslipCard(from, to) || '');
  main.append(compareCard() || '');
  main.append(chartCard('Risparmio accumulato', 'Entrate meno spese dall\'inizio del periodo, e la parte spostata in investimenti (importi versati, non il valore di mercato).',
    [{ name: 'Risparmio totale', color: c1 }, { name: 'Di cui investito', color: c3 }],
    (box) => lineChart(box, { months: ms, bands, label: 'Risparmio accumulato e parte investita', series: [
      { name: 'Risparmio totale', color: c1, values: series.map((r) => r.cumulative) },
      { name: 'Di cui investito', color: c3, area: true, values: series.map((r) => r.cumInvested) }],
      extraTip: (i) => [{ name: 'Rimasto sul conto', value: euro(series[i].cumLiquid) }] })));
  const cats = s.byCategory.filter((c) => c.total > 0.5);
  main.append(chartCard('Dove vanno i soldi', 'Spesa media al mese per categoria. Tocca una barra per vedere i movimenti.', null,
    (box) => hBarChart(box, {
      label: 'Spesa media mensile per categoria', color: c2,
      items: cats.map((c) => ({ label: c.name, value: c.perMonth, detail: `al mese · ${euro(c.total)} in totale`, color: c.name === UNCATEGORIZED ? 'var(--axis)' : undefined })),
      onClick: (it) => { state.filter = { q: '', category: it.label === UNCATEGORIZED ? '' : it.label, only: it.label === UNCATEGORIZED ? 'uncat' : '' }; go('list'); },
    })));
}

// Quanto costano casa e viaggi nel periodo scelto: la tua quota delle spese divise più quello che hai pagato solo tu.
function houseTripsCard(from, to) {
  const rec = state.split || { txs: state.txs, items: [], links: new Map() };
  const x = houseAndTrips(rec, from, to);
  const line = (label, value, sub) => h('div', { class: 'cmp-line' }, h('span', {}, label, sub ? h('span', { class: 'muted small' }, ` · ${sub}`) : null), h('strong', {}, euro(value)));
  const toList = (category) => () => { state.filter = { q: '', category, only: '' }; go('list'); };
  const { house, trips } = x;
  const block = (title, total, sub, ...rest) => h('div', { class: 'job' }, h('div', { class: 'cmp-head' }, h('span', { class: 'job-name' }, title)),
    h('div', { class: 'cmp-big' }, euro(total), sub ? h('span', { class: 'muted small' }, ` ${sub}`) : null), ...rest);
  return h('section', { class: 'card', id: 'house-trips' },
    h('h2', {}, 'Casa e viaggi'),
    note(state.split
      ? 'Nel periodo scelto: la tua quota delle spese divise su Splitwise, chiunque le abbia pagate, più quello che hai pagato solo tu dal conto. I pareggi non contano. Comprende anche i gruppi di mesi senza estratto conto.'
      : 'Per ora solo quello che è uscito dal conto. Importa i gruppi di Splitwise nella scheda Dati per vedere la tua quota.'),
    h('div', { class: 'job-list' },
      block('Casa', house.total, house.months > 1 ? `circa ${euro(house.total / house.months)} al mese, nei ${house.months} mesi con spese di casa` : house.total ? '' : 'nessuna spesa nel periodo',
        ...house.lines.filter((l) => l.entries.length && Math.abs(l.total) > 0.5).map(houseRow),
        Math.abs(house.food) > 0.5 ? foodRow(house, toList('Spesa alimentare')) : null,
        house.homes.length > 1 ? h('details', { class: 'trip' }, h('summary', {}, h('span', { class: 'trip-name' }, 'Divise per gruppo')),
          ...house.homes.map((x) => line(x.name || 'Solo dal conto', x.value))) : null),
      block('Viaggi', trips.total, trips.list.length || trips.other ? '' : 'nessun viaggio nel periodo',
        ...trips.list.map(tripRow),
        Math.abs(trips.other) > 0.5 ? h('details', {}, h('summary', {}, `Altri viaggi, dal conto: ${euro(trips.other)}`),
          ...trips.otherMonths.map(([m, v]) => line(monthLabel(m), v)),
          h('button', { class: 'btn small', onclick: toList('Viaggi') }, 'Vedi i movimenti')) : null)));
}

// Importi mese per mese, disegnati alla prima apertura: da chiuso il riquadro non ha larghezza.
function monthlyChart(box, label, byMonth) {
  const have = [...byMonth.keys()].sort();
  if (have.length < 3) return () => {};
  const months = monthRange(have[0], have.at(-1));
  const chart = h('div', { class: 'chart' });
  box.append(chart);
  let done = false;
  return () => {
    if (done || !box.open) return;
    done = true;
    const color = getComputedStyle(document.documentElement).getPropertyValue('--series-1').trim();
    requestAnimationFrame(() => lineChart(chart, { months, height: 170, label: `${label}, mese per mese`, series: [{ name: label, color, values: months.map((m) => byMonth.get(m) || 0) }] }));
  };
}
const partRow = (c, top) => h('div', { class: 'trip-cat' }, h('span', { 'aria-hidden': 'true' }, c.icon), h('span', {}, c.name),
  h('span', { class: 'trip-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.max(0, c.value / top * 100).toFixed(0)}%` })), h('strong', {}, euro(c.value)));
const zoomHead = (name, sub, total) => h('summary', {}, h('span', { class: 'trip-name' }, name, sub ? h('span', { class: 'muted small' }, sub) : null), h('strong', {}, euro(total)));

// Una voce di casa: aprendola le sotto-voci, l'andamento e le singole spese.
function houseRow(l) {
  const entries = l.entries.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  const byMonth = new Map();
  for (const e of entries) byMonth.set(e.date.slice(0, 7), (byMonth.get(e.date.slice(0, 7)) || 0) + e.value);
  const first = entries.at(-1).date.slice(0, 7), last = entries[0].date.slice(0, 7), n = monthRange(first, last).length;
  const top = Math.max(...l.parts.map((c) => c.value), 1);
  const box = h('details', { class: 'trip' },
    zoomHead(l.name, n > 1 ? `in media ${euro(l.total / n)} al mese, ${monthLabel(first)} – ${monthLabel(last)}` : monthLabel(first), l.total),
    ...l.parts.map((c) => partRow(c, top)));
  const draw = monthlyChart(box, l.name, byMonth);
  box.addEventListener('toggle', draw);
  box.append(h('details', { class: 'entries' }, h('summary', {}, `Singole spese (${entries.length})`),
    ...entries.map((e) => h('div', { class: 'cmp-line' }, h('span', {}, `${e.icon} ${e.desc}`, h('span', { class: 'muted small' }, ` · ${fmtDate(e.date)} · ${e.from || 'dal conto'}`)), h('strong', {}, euro(e.value, 2))))));
  return box;
}
function foodRow(house, open) {
  const box = h('details', { class: 'trip' }, zoomHead('Spesa alimentare', 'a parte, non è nel totale', house.food));
  box.addEventListener('toggle', monthlyChart(box, 'Spesa alimentare', house.foodMonths));
  box.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: open }, 'Vedi i movimenti')));
  return box;
}

const tripDatesText = (t) => (t.from === t.to ? fmtDate(t.from) : `${fmtDate(t.from).slice(0, 5)} – ${fmtDate(t.to)}`);
const linkTo = (href, text) => h('a', { class: 'btn small', href, target: '_blank', rel: 'noopener noreferrer' }, text);

// Un viaggio: totale, e aprendolo le spese per categoria (le icone di Splitwise) e le foto.
function tripRow(t) {
  const top = Math.max(...t.cats.map((c) => c.value), 1);
  return h('details', { class: 'trip' },
    zoomHead(t.name, tripDatesText(t), t.total),
    ...t.cats.map((c) => partRow(c, top)),
    h('div', { class: 'muted small' }, `La tua quota è ${euro(t.split)} su ${euro(t.cost)} di spese divise${Math.abs(t.own) > 0.5 ? `, più ${euro(t.own)} pagati solo da te` : ''}.`),
    h('div', { class: 'btn-row' },
      t.album && albumUrl(t.album) ? linkTo(albumUrl(t.album), 'Apri l\'album') : linkTo(photoSearch(t), 'Cerca le foto'),
      h('button', { class: 'btn small', onclick: () => tripDialog(t.group, t.source) }, t.album ? 'Modifica' : 'Modifica o collega album')));
}
// Google Foto non fa più leggere la libreria alle app: si apre la sua ricerca sul mese del viaggio.
const photoSearch = (t) => `https://photos.google.com/search/${encodeURIComponent(longDate(t.from).replace(/^\d+ /, ''))}`;

// Piani di accumulo ancora attivi: ultima rata entro 45 giorni dall'ultimo movimento.
function activePlans() {
  const inv = investStats(state.txs);
  const b = dataBounds(state.txs);
  if (!b) return { list: [], monthly: 0 };
  const limit = new Date(Date.parse(b.max) - 45 * 86400000).toISOString().slice(0, 10);
  const list = inv.plans.filter((p) => p.last >= limit);
  return { list, monthly: list.reduce((a, p) => a + p.typical, 0) };
}

function salaryCard(from, to, color) {
  const sal = salaryStats(state.txs);
  const inRange = (m) => (!from || `${m}-15` >= from) && (!to || `${m}-15` <= to);
  const rows = sal.rows.filter((r) => inRange(r.month));
  const card = h('section', { class: 'card' }, h('h2', {}, 'Stipendio e scatti'));
  if (!rows.length) { card.append(h('p', { class: 'muted' }, 'Nessuno stipendio nel periodo. Gli stipendi sono i movimenti nella categoria “Stipendio”.')); return card; }
  card.append(note('Netto accreditato per mese di competenza. Uno scatto è una variazione che resta anche il mese dopo; tredicesime, conguagli e arretrati sono una tantum.'));
  const have = [...new Set(rows.map((r) => r.month))].sort();
  const months = monthRange(have[0], have.at(-1));
  const box = h('div', { class: 'chart' });
  card.append(box);
  const totals = months.map((m) => { const rs = rows.filter((r) => r.month === m); return rs.length ? rs.reduce((a, r) => a + r.total, 0) : null; });
  requestAnimationFrame(() => lineChart(box, { months, bands: phaseBands(), label: 'Stipendio netto per mese', series: [
    { name: 'Stipendio netto', color, values: totals }],
    extraTip: (i) => rows.filter((r) => r.month === months[i]).map((r) => ({ name: r.employer, value: euro(r.total, 2) })) }));
  const jobs = sal.jobs.filter((j) => inRange(j.last) || inRange(j.first));
  card.append(h('div', { class: 'job-list' }, ...jobs.map((j) => h('div', { class: 'job' },
    h('div', { class: 'job-name' }, j.employer),
    h('div', { class: 'muted small' }, `${monthLabel(j.first)} – ${monthLabel(j.last)} · ${j.months} mesi`),
    h('div', { class: 'job-figs' }, h('span', {}, 'netto tipico ', h('strong', {}, euro(j.typical))), h('span', {}, 'ultimo livello ', h('strong', {}, euro(j.current))))))));
  const ev = sal.events.filter((e) => inRange(e.month) && e.type !== 'inizio');
  if (ev.length) {
    const delta = (e) => {
      if (e.from == null) return '';
      const d = e.to - e.from;
      return ` (${d >= 0 ? '+' : '−'}${euro(Math.abs(d), 2)}, ${d >= 0 ? '+' : '−'}${(Math.abs(d) / e.from * 100).toFixed(1).replace('.', ',')}%)`;
    };
    card.append(h('h3', { class: 'subhead' }, 'Variazioni'),
      h('ul', { class: 'events' }, ...ev.slice().reverse().map((e) => h('li', { class: e.type === 'aumento' || e.type === 'riduzione' ? 'ev-main' : '' },
        h('div', {}, h('strong', {}, `${monthLabel(e.month)} · ${e.type}`), h('span', { class: 'muted' }, ` · ${e.employer}`)),
        h('div', { class: 'small' }, e.from != null ? `${euro(e.from, 2)} → ${euro(e.to, 2)}${delta(e)}` : euro(e.to, 2))))));
  }
  return card;
}

// Buste paga: dal lordo al netto, mese per mese, e l'accredito corrispondente sul conto.
const payslipsIn = (from, to) => payslipRows(state.meta.payslips, state.txs).filter((p) => (!from || `${p.month}-28` >= from) && (!to || `${p.month}-01` <= to));
const slipLabel = (p) => (p.kind === 'mensile' ? monthLabel(p.month) : `${p.kind === 'tredicesima' ? '13ª' : '14ª'} ${p.month.slice(0, 4)}`);

function payslipCard(from, to) {
  const rows = payslipsIn(from, to);
  if (!rows.length) return null;
  const tot = (k) => rows.reduce((a, p) => a + p[k], 0);
  const gross = tot('gross'), share = (v) => pct(gross ? v / gross : null);
  const status = (p) => (p.status === 'ok' ? fmtDate(p.tx.date) : p.status === 'atteso' ? 'non ancora importato' : 'non trovato');
  // Con più datori nel periodo due buste paga possono avere lo stesso mese: si scrive anche di chi sono.
  const many = new Set(rows.map((p) => employerFolder(p.employer))).size > 1;
  const cols = [['gross', 'Lordo'], ['inps', 'Contributi'], ['tax', 'Tasse'], ['pension', 'Fon.Te.'], ['other', 'Altro'], ['net', 'Netto']];
  return h('section', { class: 'card', id: 'payslips' }, h('h2', {}, 'Dal lordo al netto'),
    note('Dalle buste paga del periodo. “Fon.Te.” è solo la quota trattenuta a te; “Altro” sono fondo sanitario, iscrizioni e arrotondamenti. L\'ultima colonna è il giorno in cui lo stesso importo è arrivato sul conto.', 'Come si legge'),
    h('div', { class: 'tiles' },
      statTile('Lordo', euro(gross), `${rows.length} ${rows.length === 1 ? 'busta paga' : 'buste paga'}`),
      statTile('Netto', euro(tot('net')), `${share(tot('net'))} del lordo`),
      statTile('Tasse', euro(tot('tax')), `${share(tot('tax'))} del lordo`),
      statTile('Contributi INPS', euro(tot('inps')), `${share(tot('inps'))} del lordo`)),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table sticky-col' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Mese'), ...cols.map(([, l]) => h('th', { class: 'num' }, l)), h('th', { class: 'num' }, 'Sul conto'))),
      h('tbody', {}, ...rows.slice().reverse().map((p) => h('tr', {}, h('td', {}, slipLabel(p), many ? h('div', { class: 'muted small' }, employerFolder(p.employer)) : null),
        ...cols.map(([k]) => h('td', { class: 'num' }, euro(p[k], 2))), h('td', { class: `num ${p.status === 'manca' ? 'warn' : ''}` }, status(p))))),
      h('tfoot', {}, h('tr', {}, h('td', {}, 'Totale'), ...cols.map(([k]) => h('td', { class: 'num' }, euro(tot(k), 2))), h('td', {}))))));
}

// Fondo pensione: quello che entra ogni mese dalla busta paga. Dal conto non si vede.
function pensionCard(from, to) {
  const all = payslipsIn(from, to);
  const rows = all.filter((p) => p.tfrFund || p.pension || p.pensionEmployer);
  if (!rows.length) return null;
  const tot = (k) => rows.reduce((a, p) => a + p[k], 0);
  const sum = (p) => p.tfrFund + p.pensionEmployer + p.pension;
  const left = all.reduce((a, p) => a + p.tfrCompany, 0);
  const cols = [['tfrFund', 'TFR'], ['pensionEmployer', 'Azienda'], ['pension', 'Tu']];
  return h('section', { class: 'card', id: 'pension' }, h('h2', {}, 'Fondo pensione Fon.Te.'),
    note('Versamenti indicati nelle buste paga, non il valore della posizione: quello è nell\'area riservata del fondo. Non passano dal conto, quindi non sono nel versato netto né nel tasso di risparmio.', 'Come si legge'),
    h('div', { class: 'tiles' },
      statTile('Versato al fondo', euro(rows.reduce((a, p) => a + sum(p), 0)), `da ${rows.length} buste paga`),
      statTile('Di cui dall\'azienda', euro(tot('pensionEmployer')), 'contributo in più, oltre al TFR'),
      statTile('Di cui TFR', euro(tot('tfrFund')), left ? `altri ${euro(left)} sono rimasti in azienda` : null),
      statTile('Di cui tuoi', euro(tot('pension')), 'trattenuti dal netto')),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Mese'), ...cols.map(([, l]) => h('th', { class: 'num' }, l)), h('th', { class: 'num' }, 'Totale'))),
      h('tbody', {}, ...rows.slice().reverse().map((p) => h('tr', {}, h('td', {}, slipLabel(p)),
        ...cols.map(([k]) => h('td', { class: 'num' }, euro(p[k], 2))), h('td', { class: 'num' }, euro(sum(p), 2))))))));
}

// Confronto annuo tra lavori: stesso metro per datori, contratti e numero di mensilità diversi.
function compareCard() {
  const { year, known, jobs } = compareJobs({ txs: state.txs, payslips: state.meta.payslips, contracts: state.meta.contracts });
  if (!jobs.length) return null;
  const line = (label, v, sub) => h('div', { class: 'cmp-line' }, h('span', {}, label, sub ? h('span', { class: 'muted small' }, ` ${sub}`) : null), h('strong', {}, v));
  const real = jobs.filter((j) => j.source !== 'offerta');
  const current = real.at(-1);
  const card = h('section', { class: 'card', id: 'compare' }, h('h2', {}, 'Un anno di lavoro a confronto'),
    note(`Netto di dodici mesi pieni, con tutte le mensilità, le detrazioni che spettano (anche se oggi non sono in busta) e le addizionali. Regole fiscali ${year}, senza altri redditi né familiari a carico. Dove c'è solo l'accredito sul conto, è la media degli ultimi 12 mesi riportata all'anno.`),
    known ? null : h('p', { class: 'warn small' }, `Le regole fiscali di quest'anno non sono ancora nell'app: uso quelle del ${year}.`));
  jobs.forEach((j) => {
    const { contract: c, result: r } = j;
    const prev = j.source === 'offerta' ? current : real[real.indexOf(j) - 1];
    const d = prev ? r.net - prev.result.net : null;
    const saved = r.total - r.net;
    card.append(h('div', { class: 'job' },
      h('div', { class: 'cmp-head' }, h('div', { class: 'job-name' }, j.name),
        h('button', { class: 'btn small', 'aria-label': `Modifica ${j.name}`, onclick: () => contractDialog(j) }, 'Modifica')),
      h('div', { class: 'muted small' }, [j.source === 'offerta' ? 'offerta' : `${monthLabel(j.first)} – ${monthLabel(j.last)}`,
        c.regime === 'netto' ? `dal conto, su ${c.basis || 12} mesi` : `lordo ${euro(c.ral)} in ${c.months} mensilità${c.monthsSure === false ? ' (da confermare)' : ''}`, j.edited ? 'corretto a mano' : null].filter(Boolean).join(' · ')),
      h('div', { class: 'cmp-big' }, euro(r.net), h('span', { class: 'muted small' }, ` netti l'anno, ${euro(r.net / 12)} al mese`)),
      d != null ? h('div', { class: 'small' }, `${signed(d)} l'anno (${sPct(d / prev.result.net)}) rispetto a ${prev.name}`) : null,
      saved > 0.5 ? h('div', { class: 'small' }, `Più ${euro(saved)} tra TFR e fondo pensione: ${euro(r.total)} in tutto`) : null,
      c.regime !== 'netto' ? h('details', {}, h('summary', {}, 'Come ci si arriva'), h('div', { class: 'cmp-lines' },
        line('Lordo annuo', euro(c.ral)), line('Contributi', `−${euro(r.inps)}`), r.pension ? line('Fondo pensione, quota tua', `−${euro(r.pension)}`) : null,
        r.tax ? line('IRPEF', `−${euro(r.tax)}`, `dopo ${euro(r.credit)} di detrazioni`) : null, r.local ? line('Addizionali', `−${euro(r.local)}`, 'stima') : null,
        r.bonus ? line('Bonus esentasse', `+${euro(r.bonus)}`) : null, line('Netto', euro(r.net)),
        r.tfr ? line('TFR', euro(r.tfr), 'tassato quando lo ritiri') : null, r.employer ? line('Fondo pensione, quota azienda', euro(r.employer)) : null)) : null,
      r.back ? h('p', { class: 'small' }, `Oggi in busta ti trattengono il ${(c.withheld * 100).toFixed(1).replace('.', ',')}% di IRPEF. Su un anno pieno sono circa ${euro(r.back)} in più del dovuto, che tornano con il conguaglio o con il 730.`) : null));
  });
  card.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => contractDialog(null) }, 'Aggiungi un\'offerta')));
  return card;
}

// Correzione dei dati di un lavoro, o una nuova offerta. Si salvano solo i valori cambiati: gli altri
// continuano a seguire le buste paga.
function contractDialog(j) {
  const offer = !j || j.source === 'offerta';
  const c = j?.contract || { regime: 'dipendente', months: 13, inps: 0.0919, pension: 0, pensionEmployer: 0, tfr: 0.0691, local: LOCAL_TAX };
  const show = (v, k = 1) => (v == null ? '' : String(Math.round(v * k * 100) / 100).replace('.', ','));
  const read = (el, k = 1) => { const s = el.value.trim().replace(/\s|€|%/g, ''); if (!s) return null; const v = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/\.(?=\d{3}(\D|$))/g, '')); return Number.isFinite(v) && v >= 0 ? v / k : NaN; };
  const input = (v, k) => h('input', { class: 'input', inputmode: 'decimal', value: show(v, k) });
  const name = h('input', { class: 'input', value: j?.name || '', placeholder: 'es. Offerta azienda X' });
  const regime = h('select', { class: 'select' }, ...Object.entries(REGIMES).map(([k, l]) => h('option', { value: k, selected: k === c.regime }, l)));
  const f = { ral: input(c.ral), months: input(c.months), net: input(c.net), inps: input(c.inps ?? 0.0919, 100), pension: input(c.pension ?? 0, 100), pensionEmployer: input(c.pensionEmployer ?? 0, 100), tfr: input(c.tfr ?? 0.0691, 100), local: input(c.local ?? LOCAL_TAX, 100) };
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

function renderPhases(main) {
  const stats = phaseStats(state.stat, state.phases);
  if (state.phases.length && state.txs.length) {
    const best = stats.reduce((a, b) => (b.rate != null && (a == null || b.rate > a.rate) ? b : a), null);
    main.append(h('section', { class: 'card' },
      h('h2', {}, 'Confronto tra fasi'),
      best ? h('p', { class: 'lead' }, `Hai risparmiato la quota più alta del tuo reddito da lavoro in “${best.name}”: ${pct(best.rate)}, cioè ${euro(best.workSavingsPerMonth)} al mese.`) : null,
      h('p', { class: 'muted small' }, 'Risparmio e tasso guardano solo stipendi e compensi meno spese: aiuti di famiglia e rimborsi sono a parte, come gli investimenti una tantum.'),
      h('div', { class: 'phase-cards' }, ...stats.map((p) => h('div', { class: `phase-card ${p === best ? 'best' : ''}` },
        h('div', { class: 'phase-card-name' }, p.name),
        h('div', { class: 'muted small' }, `${p.months} mesi${p === best ? ' · la migliore' : ''}`),
        h('div', { class: 'phase-card-big' }, euro(p.workSavingsPerMonth)),
        h('div', { class: 'muted small' }, 'risparmio dal lavoro al mese'),
        h('dl', { class: 'kv' },
          h('dt', {}, 'Tasso'), h('dd', {}, pct(p.rate)),
          h('dt', {}, 'Retribuzione/mese'), h('dd', {}, euro(p.retributionPerMonth)),
          h('dt', {}, 'Spese/mese'), h('dd', {}, euro(p.spendingPerMonth)),
          h('dt', {}, 'PAC/mese'), h('dd', {}, euro(p.recurringPerMonth)),
          h('dt', {}, 'Investito una tantum'), h('dd', {}, euro(p.investedOneOff)),
          h('dt', {}, 'Entrate straordinarie'), h('dd', {}, euro(p.extra))))))));

    const css = getComputedStyle(document.documentElement);
    main.append(chartCard('Tasso di risparmio per fase', null, null, (box) => hBarChart(box, {
      label: 'Tasso di risparmio per fase', color: css.getPropertyValue('--series-1').trim(),
      format: (v) => pct(v),
      items: stats.filter((p) => p.rate != null).map((p) => ({ label: p.name, value: p.rate, detail: `${euro(p.workSavingsPerMonth)} al mese dal lavoro` })),
    })));

    const groupCard = h('section', { class: 'card' },
      h('h2', {}, 'Uscite al mese per gruppo'),
      note('Casa = affitto e utenze. Essenziali = spesa, trasporti, auto, salute, tasse. Discrezionali = ristoranti, delivery, svago, shopping, abbonamenti, regali.'));
    const c2 = css.getPropertyValue('--series-2').trim();
    const draws = [];
    const groupMax = Math.max(0, ...stats.flatMap((p) => GROUPS.map((g) => p.byGroup[g])));
    for (const g of GROUPS) {
      const box = h('div', { class: 'chart' });
      groupCard.append(h('h3', { class: 'subhead' }, g), box);
      draws.push(() => hBarChart(box, { label: `Uscite al mese, ${g}, per fase`, color: c2, max: groupMax,
        items: stats.map((p) => ({ label: p.name, value: p.byGroup[g], detail: `${g}, al mese` })) }));
    }
    main.append(groupCard);
    requestAnimationFrame(() => draws.forEach((f) => f()));

    const allCats = [...new Set(stats.flatMap((p) => p.byCategory.map((c) => c.name)))];
    const catVal = (p, name) => (p.byCategory.find((c) => c.name === name) || { perMonth: 0 }).perMonth;
    allCats.sort((a, b) => stats.reduce((s, p) => s + catVal(p, b), 0) - stats.reduce((s, p) => s + catVal(p, a), 0));
    main.append(h('section', { class: 'card' },
      h('details', {}, h('summary', {}, 'Dettaglio per categoria (€/mese)'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'table sticky-col' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Categoria'), ...stats.map((p) => h('th', { class: 'num' }, p.name)))),
          h('tbody', {}, ...allCats.map((c) => h('tr', {}, h('td', {}, c), ...stats.map((p) => h('td', { class: 'num' }, euro(catVal(p, c))))))))))));
  }

  // Editor delle fasi
  const list = h('div', { class: 'phase-list' }, ...state.phases.slice().sort((a, b) => (a.start < b.start ? -1 : 1)).map((p) =>
    h('div', { class: 'phase-row' },
      h('div', {}, h('strong', {}, p.name), h('div', { class: 'muted' }, `${fmtDate(p.start)} – ${p.end ? fmtDate(p.end) : 'in corso'}`)),
      h('button', { class: 'btn small', 'aria-label': `Modifica ${p.name}`, onclick: () => phaseDialog(p) }, 'Modifica'))));
  main.append(h('section', { class: 'card' },
    h('h2', {}, 'Le tue fasi'),
    state.phases.length ? null : note('Aggiungi le fasi della tua vita (stage, assegno di ricerca, lavoro attuale...) con le date di inizio e fine: tutti i confronti partono da qui.'),
    list,
    h('button', { class: 'btn primary', onclick: () => phaseDialog(null) }, 'Aggiungi fase')));
}

function phaseDialog(p) {
  const name = h('input', { class: 'input', value: p?.name || '', required: true, placeholder: 'es. Stage a Milano' });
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

function filteredTxs() {
  const { q, category, only } = state.filter;
  const needle = q.trim() ? normText(q).trim() : '';
  // Le rettifiche di Splitwise si vedono solo filtrando per categoria, così il saldo torna con la Panoramica.
  return state.stat.filter((t) => {
    if (t.virtual && !category) return false;
    if (only === 'uncat' && t.category) return false;
    if (category && t.category !== category) return false;
    if (needle && !normText(`${t.op} ${t.details} ${t.category || ''} ${t.note || ''}`).includes(needle)) return false;
    return true;
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function renderInvest(main) {
  if (!state.txs.length) return emptyState(main);
  const { from, to } = periodRange();
  const inv = investStats(state.txs, from, to);
  const s = summarize(state.txs, from, to, { ignoreIncomplete: true });
  const series = monthlySeries(state.txs, from, to, { ignoreIncomplete: true });
  const cands = investCandidates(state.txs);
  main.append(h('div', { class: 'filters' }, periodSelect()));
  const pf = portfolioStats(state.meta.portfolio, state.txs);
  if (pf) main.append(portfolioCard(pf));
  main.append(pensionCard(from, to) || '');
  main.append(h('p', { class: 'muted small' }, pf
    ? 'Da qui in giù tutto è ricavato dai movimenti del conto, nel periodo scelto: quanto hai versato e ritirato, compresi gli investimenti fuori dal dossier Intesa.'
    : 'Tutto è ricavato dai movimenti del conto: vedi quanto hai versato e ritirato, non quanto valgono oggi gli investimenti. Importa i rendiconti titoli (scheda Dati) per vedere anche il valore.'));
  if (cands.length) {
    main.append(h('button', { class: 'banner', onclick: () => document.getElementById('invest-check')?.scrollIntoView({ behavior: 'smooth' }) },
      cands.length === 1 ? '1 bonifico grande da verificare: potrebbero essere soldi spostati per investire' : `${cands.length} bonifici grandi da verificare: potrebbero essere soldi spostati per investire`, h('span', { 'aria-hidden': 'true' }, ' ↓')));
  }
  const months = s.months || 1;
  const pac = inv.byCat['PAC e fondi'] || { out: 0, back: 0 };
  const bon = inv.byCat['Bonifici per investire'] || { out: 0, back: 0 };
  const ap = activePlans();
  main.append(h('section', { class: 'tiles' },
    statTile('PAC al mese', euro(ap.monthly), ap.list.length ? `${ap.list.length} piani attivi, rata tipica` : 'nessun piano attivo'),
    statTile('Una tantum', euro(s.investedOneOff), 'sottoscrizioni e bonifici per investire nel periodo'),
    statTile('Versato netto', euro(inv.net), `${euro(inv.totalOut)} versati, ${euro(inv.totalBack)} rientrati`),
    statTile('Media investita al mese', euro(inv.net / months), `PAC e una tantum insieme, su ${s.months} mesi`),
    statTile('PAC e fondi Intesa', euro(pac.out - pac.back), 'causale di investimento sul conto'),
    statTile('Bonifici per investire', euro(bon.out - bon.back), 'verso broker o altri conti')));

  const css = getComputedStyle(document.documentElement);
  const c3 = css.getPropertyValue('--series-3').trim();
  main.append(chartCard('Versato netto nel tempo', 'Somma progressiva di versamenti meno disinvestimenti. I gradini sono i bonifici da migliaia di euro, la pendenza costante sono i PAC.', null,
    (box) => lineChart(box, { months: series.map((r) => r.month), bands: phaseBands(), label: 'Versato netto cumulato', series: [
      { name: 'Versato netto', color: c3, area: true, values: series.map((r) => r.cumInvested) }],
      extraTip: (i) => [{ name: 'nel mese', value: euro(series[i].invested) }] })));

  main.append(h('section', { class: 'card' },
    h('h2', {}, 'Piani di accumulo'),
    inv.plans.length ? h('p', { class: 'muted' }, 'Versamenti con la stessa causale ripetuti almeno tre volte.') : note('Nessun versamento ricorrente riconosciuto in questo periodo. Se ne hai, controlla che i movimenti siano nella categoria “PAC e fondi”.'),
    inv.plans.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Piano'), h('th', {}, 'Periodo'), h('th', { class: 'num' }, 'Rate'), h('th', { class: 'num' }, 'Rata tipica'), h('th', { class: 'num' }, 'Totale'))),
      h('tbody', {}, ...inv.plans.map((p) => h('tr', {},
        h('td', { class: 'wrap' }, planLabel(p, pf)), h('td', {}, `${fmtDate(p.first).slice(3)} – ${fmtDate(p.last).slice(3)}`),
        h('td', { class: 'num' }, String(p.count)), h('td', { class: 'num' }, euro(p.typical)), h('td', { class: 'num' }, euro(p.total))))),
      h('tfoot', {}, h('tr', {}, h('td', {}, 'Totale PAC'), h('td', {}), h('td', { class: 'num' }, String(inv.plans.reduce((a, p) => a + p.count, 0))), h('td', {}),
        h('td', { class: 'num' }, euro(inv.plans.reduce((a, p) => a + p.total, 0))))))) : null));

  main.append(h('section', { class: 'card' },
    h('h2', {}, 'Versamenti una tantum'),
    h('p', { class: 'muted' }, 'Bonifici e sottoscrizioni che non fanno parte di un piano, dal più grande. Tocca per correggere.'),
    inv.oneOff.length ? h('div', { class: 'tx-list' }, ...inv.oneOff.slice(0, 25).map((t) => txButton(t))) : h('p', { class: 'muted' }, 'Nessuno in questo periodo.')));

  if (inv.byYear.length) {
    main.append(h('section', { class: 'card' },
      h('h2', {}, 'Per anno'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Anno'), ...INVEST_CATEGORIES.map((c) => h('th', { class: 'num' }, c)), h('th', { class: 'num' }, 'Netto'))),
        h('tbody', {}, ...inv.byYear.map((y) => h('tr', {}, h('td', {}, y.year),
          ...INVEST_CATEGORIES.map((c) => h('td', { class: 'num' }, euro(y.byCat[c] || 0))), h('td', { class: 'num' }, euro(y.net)))))))));
  }

  main.append(h('section', { class: 'card', id: 'invest-check' },
    h('h2', {}, 'Bonifici grandi da verificare'),
    note('Bonifici in uscita da 1.000 € in su non classificati come investimento. Se uno è un trasferimento verso un tuo conto per investire, segnalo: puoi anche creare una regola sul beneficiario o sull\'IBAN, così i prossimi vengono riconosciuti da soli.'),
    cands.length ? h('div', { class: 'tx-list' }, ...cands.slice(0, 30).map((t) => h('div', { class: 'cand' },
      txButton(t),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small primary', onclick: () => txDialog(t, 'Bonifici per investire') }, 'È un investimento'),
        h('button', { class: 'btn small', onclick: async () => { t.investReviewed = true; t.categorizedAt = new Date().toISOString(); await db.putMany('tx', [t]); render(); } }, 'Non lo è'))))) : h('p', { class: 'muted' }, 'Niente da verificare.')));
}

// Nome di un piano: il fondo del dossier se la sigla del conto (es. "LE23") è stata collegata, altrimenti la causale.
function planLabel(p, pf) {
  const code = Object.keys(pf?.bankCodes || {}).find((c) => p.name.split(' ').includes(c));
  return code ? `${prettyName(pf.bankCodes[code])} (${code})` : p.name.split(' ').map((w) => (/\d/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
}
const prettyName = (n) => n.split(' ').map((w) => (/\d/.test(w) || w.length <= 3 ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ');
const signed = (v, d = 0) => `${v > 0 ? '+' : ''}${euro(v, d)}`;
const sPct = (v) => `${v > 0 ? '+' : ''}${(v * 100).toLocaleString('it-IT', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;

// Dossier titoli: valore dai rendiconti trimestrali, versamenti collegati ai movimenti del conto.
function portfolioCard(pf) {
  const css = getComputedStyle(document.documentElement);
  const c1 = css.getPropertyValue('--series-1').trim();
  const c3 = css.getPropertyValue('--series-3').trim();
  const income = state.txs.filter((t) => t.date >= pf.reports[0].periodStart && t.category === 'Cedole e dividendi' && t.amount > 0)
    .reduce((a, t) => a + t.amount, 0);
  const lastBank = state.txs.reduce((a, t) => (t.date > a ? t.date : a), '');
  const subsFromBank = pf.subscriptions - pf.switches;
  const box = h('div');
  box.append(h('section', { class: 'tiles' },
    statTile(`Valore al ${fmtDate(pf.latest.periodEnd)}`, euro(pf.value), `dossier titoli, ${pf.holdings.length} strumenti`),
    statTile('Versato netto nel dossier', euro(pf.paid), 'sottoscrizioni meno rimborsi'),
    statTile('Guadagno', signed(pf.gain), `${sPct(pf.gainPct)} sul versato${income ? `, più ${euro(income)} di cedole e plusvalenze incassate sul conto` : ''}`)));

  box.append(chartCard('Valore del dossier e versato', 'Fine di ogni trimestre, dai rendiconti titoli. Lo scarto tra le due linee è il guadagno o la perdita non realizzata.',
    [{ name: 'Valore', color: c1 }, { name: 'Versato netto', color: c3 }],
    (el) => lineChart(el, { months: pf.series.map((x) => x.date.slice(0, 7)), label: 'Valore e versato del dossier', series: [
      { name: 'Valore', color: c1, values: pf.series.map((x) => x.value) },
      { name: 'Versato netto', color: c3, values: pf.series.map((x) => x.paid) }],
      extraTip: (i) => [{ name: 'guadagno', value: signed(pf.series[i].value - pf.series[i].paid) }] })));

  box.append(h('section', { class: 'card' },
    h('h2', {}, `Cosa c'è nel dossier al ${fmtDate(pf.latest.periodEnd)}`),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table stack' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Strumento'), h('th', { class: 'num' }, 'Valore'), h('th', { class: 'num' }, 'Versato'), h('th', { class: 'num' }, 'Guadagno'))),
      h('tbody', {}, ...pf.holdings.map((x) => h('tr', {},
        h('td', { class: 'wrap' }, prettyName(x.name), h('div', { class: 'muted small' }, `${x.kind}${x.isin ? ` · ${x.isin}` : ''} · ${x.qty.toLocaleString('it-IT')} ${x.kind === 'fondo' ? 'quote' : 'pezzi'}`)),
        h('td', { class: 'num' }, euro(x.value)), h('td', { class: 'num' }, euro(x.paid)),
        h('td', { class: 'num' }, signed(x.gain), h('div', { class: 'muted small' }, x.paid > 0 ? sPct(x.gain / x.paid) : ''))))),
      h('tfoot', {}, h('tr', {}, h('td', {}, 'Totale'), h('td', { class: 'num' }, euro(pf.value)), h('td', { class: 'num' }, euro(pf.paid)), h('td', { class: 'num' }, signed(pf.gain)))))),
    ...pf.closed.map((c) => h('p', { class: 'muted small' }, `${prettyName(c.name)}: non più in portafoglio (spostato con uno switch o rimborsato), ${c.paid < 0 ? `guadagno realizzato ${euro(-c.paid, 2)}` : `perdita realizzata ${euro(c.paid, 2)}`}, già compreso nel totale.`))));

  const linkText = (mv) => {
    if (mv.link?.type === 'bank') return `conto ${fmtDate(mv.link.tx.date)}`;
    if (mv.link?.type === 'switch') return `switch ${mv.dir === 'out' ? 'verso' : 'da'} ${prettyName(mv.link.with.name)}`;
    if (mv.link?.type === 'missing') return 'non trovato nel conto';
    return 'fuori dagli estratti importati';
  };
  box.append(h('section', { class: 'card' },
    h('h2', {}, 'Collegamento con l\'estratto conto'),
    h('p', {}, `${pf.linked} versamenti su ${subsFromBank} ritrovati nel conto, stesso importo ed entro una settimana.`
      + (pf.switches ? ` ${pf.switches === 1 ? 'Uno switch tra fondi' : `${pf.switches} switch tra fondi`}: passano da un fondo all'altro senza toccare il conto.` : '')),
    pf.missing.length ? h('p', { class: 'warn small' }, `${pf.missing.length} movimenti del dossier non hanno un movimento corrispondente nel conto: ${pf.missing.map((m) => `${fmtDate(m.date)} ${prettyName(m.name)} ${euro(m.amount, 2)}`).join('; ')}. Controlla che la categoria sia giusta o che non manchi un estratto conto.`) : null,
    pf.uncovered ? h('p', { class: 'muted small' }, `${pf.uncovered} movimenti cadono in periodi senza estratto conto importato.`) : null,
    ...pf.gaps.map((g) => h('p', { class: 'warn small' }, `Manca il rendiconto titoli dal ${fmtDate(g.from)} al ${fmtDate(g.to)}: scaricalo dall'Archivio di Intesa e importalo.`)),
    lastBank > pf.latest.periodEnd ? h('p', { class: 'muted small' }, pf.after.length
      ? `Dopo il ${fmtDate(pf.latest.periodEnd)} il conto mostra ${pf.after.length} versamenti per ${euro(-pf.after.reduce((a, t) => a + t.amount, 0))}: entreranno nel prossimo rendiconto.`
      : `Il conto arriva al ${fmtDate(lastBank)}, il dossier al ${fmtDate(pf.latest.periodEnd)}: il valore aggiornato arriva col prossimo rendiconto.`) : null,
    pf.outside.length ? h('div', {},
      h('h3', { class: 'subhead' }, 'Investimenti fuori dal dossier'),
      h('p', { class: 'muted small' }, `Dal ${fmtDate(pf.reports[0].periodStart)} sono usciti dal conto ${euro(-pf.outside.reduce((a, t) => a + t.amount, 0))} per investire altrove (bonifici verso altri conti o broker): qui se ne vede solo l'uscita, non il valore.`),
      h('div', { class: 'tx-list' }, ...pf.outside.map((t) => txButton(t)))) : null,
    pf.stampDuty ? h('p', { class: 'muted small' }, `Imposta di bollo sul dossier pagata dal conto: ${euro(pf.stampDuty, 2)}.`) : null,
    h('details', {},
      h('summary', {}, `Tutti i movimenti del dossier (${pf.moves.length})`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table compact moves' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Data'), h('th', {}, 'Strumento'), h('th', { class: 'num' }, 'Importo'), h('th', {}, 'Nel conto'))),
        h('tbody', {}, ...pf.moves.slice().reverse().map((m) => h('tr', {},
          h('td', {}, fmtDate(m.date)), h('td', { class: 'wrap' }, `${prettyName(m.name)} · ${m.op.toLowerCase()}`),
          h('td', { class: 'num' }, `${m.dir === 'out' ? '−' : ''}${euro(m.amount, 2)}`),
          h('td', { class: m.link?.type === 'missing' ? 'warn' : '' }, linkText(m))))))))));
  return box;
}

function txButton(t) {
  const kind = categoryKind(t.category, t.amount);
  const link = state.split?.links.get(t.id);
  // La versione nei totali può avere un'altra categoria: la scheda lavora sempre sul movimento salvato.
  const open = () => (t.virtual ? toast('Rettifica calcolata da Splitwise: porta la spesa alla tua quota.') : txDialog(state.txs.find((x) => x.id === t.id) || t));
  return h('button', { class: 'tx', onclick: open },
    h('div', { class: 'tx-main' },
      h('div', { class: 'tx-title' }, t.op || t.details || '(senza descrizione)'),
      h('div', { class: 'tx-sub' }, `${fmtDate(t.date)} · `, h('span', { class: `cat ${t.category ? '' : 'cat-none'} ${kind === 'escluso' ? 'cat-excl' : ''}` }, t.category || UNCATEGORIZED),
        t.virtual ? ` · quota Splitwise, ${t.details}` : link ? (link.role === 'pareggio' ? ' · pareggio Splitwise' : ' · divisa su Splitwise') : '')),
    h('div', { class: `tx-amount ${t.amount > 0 ? 'pos' : ''}` }, euro(t.amount, 2)));
}

function renderList(main) {
  if (!state.txs.length) return emptyState(main);
  const uncat = state.stat.filter((t) => !t.category).length;
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Cerca (esercente, causale, nota)', value: state.filter.q, 'aria-label': 'Cerca' });
  search.addEventListener('input', () => { state.filter.q = search.value; state.listLimit = 150; drawItems(); });
  const catSel = h('select', { class: 'select', 'aria-label': 'Categoria', onchange: (e) => { state.filter.category = e.target.value; state.listLimit = 150; drawItems(); } },
    h('option', { value: '' }, 'Tutte le categorie'), ...CATEGORIES.map((c) => h('option', { value: c.name }, c.name)));
  catSel.value = state.filter.category;
  const chip = h('button', { class: `chip ${state.filter.only === 'uncat' ? 'on' : ''}`, 'aria-pressed': String(state.filter.only === 'uncat'),
    onclick: () => { state.filter.only = state.filter.only === 'uncat' ? '' : 'uncat'; state.listLimit = 150; render(); } }, `Da categorizzare (${uncat})`);
  const box = h('div', { class: 'tx-list' });
  const summary = h('p', { class: 'muted' });
  main.append(h('div', { class: 'filters list-filters' }, search, catSel, chip), summary, box);

  function drawItems() {
    const items = filteredTxs();
    const tot = items.reduce((s, t) => s + t.amount, 0);
    summary.textContent = `${items.length} movimenti · saldo ${euro(tot, 2)}`;
    box.replaceChildren();
    let lastMonth = '';
    for (const t of items.slice(0, state.listLimit)) {
      const mk = monthKey(t.date);
      if (mk !== lastMonth) { box.append(h('div', { class: 'month-head' }, monthLabel(mk))); lastMonth = mk; }
      box.append(txButton(t));
    }
    if (items.length > state.listLimit) {
      box.append(h('button', { class: 'btn', onclick: () => { state.listLimit += 300; drawItems(); } }, `Mostra altri (${items.length - state.listLimit})`));
    }
  }
  drawItems();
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

function txDialog(t, preset) {
  const cat = categorySelect();
  cat.value = preset || t.category || '';
  const nc = newCategoryFields(t.amount > 0 ? 'entrata' : 'spesa');
  nc.box.hidden = true;
  cat.addEventListener('change', () => { nc.box.hidden = cat.value !== '__new__'; });
  const note = h('input', { class: 'input', value: t.note || '', placeholder: 'Nota (facoltativa)' });
  const kw = suggestKeyword(t);
  const makeRule = h('input', { type: 'checkbox', checked: !!kw });
  const pattern = h('input', { class: 'input', value: kw, placeholder: 'parola chiave, es. ESSELUNGA' });
  const preview = h('p', { class: 'muted small' });
  const updatePreview = () => {
    if (!makeRule.checked || !pattern.value.trim()) { preview.textContent = 'Cambia solo questo movimento.'; return; }
    const n = state.txs.filter((x) => x.categorySource !== 'manual' && matchesRule(normText(`${x.op} ${x.details}`), pattern.value)).length;
    preview.textContent = `La regola si applicherà a ${n} movimenti, anche a quelli dei prossimi import.`;
  };
  pattern.addEventListener('input', updatePreview);
  makeRule.addEventListener('change', updatePreview);
  updatePreview();
  const src = { manual: 'scelta manuale', rule: 'tua regola', default: 'regola predefinita', bank: 'categoria della banca', history: 'storico', refund: 'pagamento stornato', none: 'nessuna' }[t.categorySource] || '';
  const swLink = state.stat !== state.txs ? state.split?.links.get(t.id) : null;
  openDialog('Movimento', h('div', { class: 'form' },
    h('div', { class: 'tx-detail' },
      h('div', { class: `tx-amount big ${t.amount > 0 ? 'pos' : ''}` }, euro(t.amount, 2)),
      h('div', {}, fmtDate(t.date)),
      h('div', { class: 'tx-title' }, t.op),
      h('div', { class: 'muted small wrap' }, t.details),
      t.bankCategory ? h('div', { class: 'muted small' }, `Categoria Intesa: ${t.bankCategory}`) : null,
      h('div', { class: 'muted small' }, `Assegnata da: ${src}`),
      swLink ? h('div', { class: 'muted small' }, `Splitwise, ${swLink.group.name}: “${swLink.row.desc}”, ${euro(swLink.row.cost, 2)}. ${swLink.role === 'pareggio' ? 'È un pareggio: non conta come spesa.' : `Conta solo la tua quota, in “${swLink.category}”.`}`) : null),
    h('label', {}, 'Categoria', cat),
    nc.box,
    h('label', { class: 'check' }, makeRule, 'Crea una regola per i movimenti simili'),
    h('label', {}, 'Il testo contiene', pattern),
    preview,
    h('label', {}, 'Nota', note)),
  async () => {
    let newCat = cat.value || null;
    if (newCat === '__new__') { newCat = await nc.create(); if (!newCat) return false; }
    t.note = note.value.trim() || undefined;
    if (makeRule.checked && pattern.value.trim() && newCat) {
      const rule = { id: uid(), pattern: pattern.value.trim(), category: newCat, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      await db.putMany('rules', [rule]);
      state.rules.unshift(rule);
      // Il movimento da cui nasce la regola tiene la scelta anche se il testo della regola non lo copre.
      t.category = newCat; t.categorySource = 'manual'; t.categorizedAt = new Date().toISOString();
      await db.putMany('tx', [t]);
      const n = await recategorizeAll();
      toast(`Regola creata: ${n} movimenti aggiornati.`);
    } else {
      t.category = newCat; t.categorySource = newCat ? 'manual' : 'none'; t.categorizedAt = new Date().toISOString();
      if (!newCat) { const r = categorize({ ...t, categorySource: 'none' }, state.rules); t.category = r.category; t.categorySource = r.categorySource; }
      await db.putMany('tx', [t]);
    }
    render();
    return true;
  });
}

function renderImport(main) {
  const b = dataBounds(state.txs);
  const filePdf = h('input', { type: 'file', accept: '.pdf,application/pdf', multiple: true, hidden: true });
  filePdf.addEventListener('change', async () => { const fs = [...filePdf.files]; filePdf.value = ''; if (fs.length) await importPdfs(fs); });
  const fileExcel = h('input', { type: 'file', accept: '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel', hidden: true });
  fileExcel.addEventListener('change', async () => { const f = fileExcel.files[0]; fileExcel.value = ''; if (f) await importExcel(f); });
  const fileJson = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
  fileJson.addEventListener('change', async () => { const f = fileJson.files[0]; fileJson.value = ''; if (f) await importJson(f); });
  const daysSinceBackup = state.meta.lastBackup ? Math.floor((Date.now() - Date.parse(state.meta.lastBackup)) / 86400000) : null;
  const st = statementsSummary();

  main.append(
    h('section', { class: 'card' },
      h('h2', {}, 'Documenti PDF'),
      note('Scegli uno o più estratti conto e rendiconti titoli, anche tutti insieme: la PWA riconosce il tipo di documento e salta quelli già importati. Ogni estratto viene controllato con il saldo iniziale e finale, ogni rendiconto con il suo controvalore totale. Le conferme dei PAC e gli altri documenti degli investimenti vengono riconosciuti e saltati: i loro dati sono già nei rendiconti. Le buste paga vengono riconosciute e archiviate su Drive per mese: il lordo e le trattenute sono in Panoramica, il fondo pensione in Investimenti.'),
      h('button', { class: 'btn primary', onclick: () => filePdf.click() }, 'Importa PDF'), filePdf,
      h('div', { id: 'import-report' })),
    expectedCard() || '', // append(null) scriverebbe "null" nella pagina
    driveCard(),
    splitwiseCard(),
    h('section', { class: 'card' },
      h('h2', {}, 'Excel della lista movimenti (facoltativo)'),
      note('Serve solo per vedere i mesi non ancora coperti da un estratto conto. Quando poi importi l\'estratto conto dello stesso periodo, i movimenti già arrivati dall\'Excel vengono riconosciuti e non raddoppiano.'),
      h('button', { class: 'btn', onclick: () => fileExcel.click() }, 'Importa Excel Intesa'), fileExcel),
    h('section', { class: 'card' },
      h('h2', {}, 'Regole, fasi e backup'),
      h('p', { class: 'muted' }, 'Backup e file di regole hanno lo stesso formato: importarli più volte non crea doppioni.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => fileJson.click() }, 'Importa backup o regole'), fileJson,
        h('button', { class: 'btn', onclick: exportBackup, disabled: !state.txs.length }, 'Esporta backup')),
      h('p', { class: `small ${daysSinceBackup == null || daysSinceBackup > 35 ? 'warn' : 'muted'}` },
        state.meta.lastBackup ? `Ultimo backup: ${daysSinceBackup} giorni fa.` : 'Nessun backup ancora. I dati vivono solo in questo browser: esporta un backup e salvalo su Drive.')),
    h('section', { class: 'card' },
      h('h2', {}, 'Dati presenti'),
      b ? h('p', {}, `${state.txs.length} movimenti dal ${fmtDate(b.min)} al ${fmtDate(b.max)}.`) : h('p', { class: 'muted' }, 'Nessun movimento.'),
      st.list.length ? h('p', {}, `${st.list.length} estratti conto, dal ${fmtDate(st.list[0].startDate)} al ${fmtDate(st.list.at(-1).endDate)}.`) : null,
      (() => { const pl = Object.values(state.meta.portfolio || {}).sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1));
        return pl.length ? h('p', {}, `${pl.length} rendiconti titoli, dal ${fmtDate(pl[0].periodStart)} al ${fmtDate(pl.at(-1).periodEnd)}.`) : null; })(),
      (() => { const ps = Object.values(state.meta.payslips || {}).sort((a, b) => (a.month < b.month ? -1 : 1));
        const unread = ps.filter((p) => p.gross == null).length;
        return ps.length ? h('p', {}, `${ps.length} buste paga, da ${monthName(ps[0].month)} a ${monthName(ps.at(-1).month)}${unread ? ` (${unread} senza importi: formato non ancora letto)` : ''}.`) : null; })(),
      ...st.gaps.map((g) => h('p', { class: 'warn small' }, `Manca l'estratto conto tra il ${fmtDate(g.from)} e il ${fmtDate(g.to)}: il saldo passa da ${euro(g.fromBalance, 2)} a ${euro(g.toBalance, 2)}. Scaricalo dall'Archivio e importalo.`)),
      state.meta.imports.length ? h('table', { class: 'table compact' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Import'), h('th', {}, 'File'), h('th', { class: 'num' }, 'Nuovi'), h('th', { class: 'num' }, 'Doppioni'))),
        h('tbody', {}, ...state.meta.imports.slice(-10).reverse().map((i) => h('tr', {},
          h('td', {}, fmtDate(i.at.slice(0, 10))), h('td', { class: 'wrap' }, i.file), h('td', { class: 'num' }, String(i.added)), h('td', { class: 'num' }, String(i.duplicates))))))
        : null));
}

// Prossimi estratti conto e rendiconti titoli, e notifiche sul telefono quando escono.
function expectedCard() {
  const list = expectedDocs();
  if (!list.length) return null;
  const nt = state.meta.notify || {};
  const status = h('p', { class: 'muted small' }, notifyStatusText(nt));
  return h('section', { class: 'card' },
    h('h2', {}, 'Prossimi documenti'),
    h('ul', {}, ...list.map((d) => h('li', { class: d.status === 'prossimo' ? '' : 'warn' }, d.text))),
    h('p', { class: 'muted small' }, 'Il conto e il dossier hanno un documento a trimestre: la PWA sa quale aspettarsi dopo l\'ultimo che hai importato. Conferme dei PAC, valutazioni e rendiconto costi non servono ai calcoli e non vengono controllati.'),
    'Notification' in window ? h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: async () => { await enableNotifications(); status.textContent = notifyStatusText(state.meta.notify); } },
        nt.enabled ? 'Ricontrolla le notifiche' : 'Avvisami con una notifica')) : null,
    status);
}

function notifyStatusText(nt = {}) {
  if (!('Notification' in window)) return 'Questo browser non supporta le notifiche: gli avvisi compaiono nella Panoramica quando apri l\'app.';
  if (Notification.permission === 'denied') return 'Notifiche bloccate: riattivale dalle impostazioni del sito nel browser.';
  if (!nt.enabled) return 'Gli avvisi compaiono comunque nella Panoramica quando apri l\'app.';
  return nt.periodic
    ? 'Notifiche attive: il telefono controlla circa una volta al giorno, anche ad app chiusa, e ti avvisa quando un documento dovrebbe essere uscito.'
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

function driveCard() {
  const cfg = state.meta.drive;
  const clientId = h('input', { class: 'input', value: cfg.clientId, placeholder: 'ID client OAuth, …apps.googleusercontent.com' });
  const folder = h('input', { class: 'input', value: cfg.folder, placeholder: 'Link della cartella Drive (con estratti conto e investimenti, anche in sottocartelle)' });
  const status = h('p', { class: 'muted small' }, cfg.lastSync ? `Ultima sincronizzazione: ${fmtDate(cfg.lastSync.slice(0, 10))}, ${Object.keys(cfg.files || {}).length} file letti.` : 'Mai sincronizzato.');
  // La cache del service worker porta il nome della versione in uso.
  const version = h('p', { class: 'muted small', id: 'app-version' });
  globalThis.caches?.keys().then((k) => { const v = k.filter((x) => /^finanze-v\d+$/.test(x)).sort((a, b) => a.slice(9) - b.slice(9)).at(-1); if (v) version.textContent = `Versione dell'app: ${v.slice(9)}`; }).catch(() => {});
  const sort = h('input', { type: 'checkbox', checked: cfg.sort !== false });
  const save = async () => {
    cfg.sort = sort.checked;
    cfg.clientId = clientId.value.trim(); cfg.folder = folder.value.trim();
    await db.setMeta('drive', cfg);
  };
  return h('section', { class: 'card' },
    h('h2', {}, 'Cartella Google Drive'),
    note('Indica la cartella principale (es. “finanze”). Sincronizza legge la cartella e le sue sottocartelle (tranne quelle che iniziano con _) e importa solo i PDF nuovi o cambiati. Se il riordino è attivo, i PDF messi a mano fuori posto vengono spostati nella cartella giusta e rinominati: quelli già in ordine non si toccano e niente viene cancellato. Quando importi PDF dal telefono, la PWA può anche archiviarli qui, già divisi per tipo: per riordinare e archiviare Google chiede il permesso di scrittura. Configurazione nel README, sezione “Google Drive”.'),
    h('div', { class: 'form' }, h('label', {}, 'ID client OAuth', clientId), h('label', {}, 'Cartella', folder),
      h('label', { class: 'check' }, sort, 'Riordina i file quando sincronizzo')),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn primary', onclick: async () => { await save(); await syncDrive(); } }, 'Sincronizza'),
      h('button', { class: 'btn', onclick: async () => { await save(); toast('Impostazioni salvate.'); } }, 'Salva')),
    status, version);
}

// Gruppi Splitwise importati: nome e tipo si correggono qui.
const GROUP_TYPES = { casa: 'Casa', viaggio: 'Viaggio', misto: 'Spese miste e più viaggi', ignora: 'Non contare' };
function splitwiseCard() {
  const sw = state.meta.splitwise;
  const file = h('input', { type: 'file', accept: '.csv,text/csv', multiple: true, hidden: true });
  file.addEventListener('change', async () => {
    const fs = [...file.files]; file.value = '';
    if (fs.length) await importSplitwise(await Promise.all(fs.map(async (f) => ({ name: f.name, text: await f.text() }))));
  });
  const names = [...new Set(sw.groups.flatMap((g) => g.members))].sort((a, b) => a.localeCompare(b));
  const me = h('select', { class: 'select', onchange: async () => { sw.me = me.value; await db.setMeta('splitwise', sw); render(); } },
    h('option', { value: '' }, 'Scegli il tuo nome'), ...names.map((n) => h('option', { value: n }, n)));
  me.value = sw.me || '';
  const count = h('input', { type: 'checkbox', checked: sw.count !== false, onchange: async () => { sw.count = count.checked; await db.setMeta('splitwise', sw); render(); } });
  const open = state.split?.open || [];
  return h('section', { class: 'card', id: 'splitwise' },
    h('h2', {}, 'Spese divise (Splitwise)'),
    note('Su Splitwise apri un gruppo, ingranaggio, “Export as spreadsheet”, e importa qui il CSV oppure mettilo su Drive nella sottocartella “splitwise”: lo legge Sincronizza. Per aggiornare un gruppo basta esportarlo di nuovo. Il file non contiene il nome del gruppo: dagli un nome tu, per esempio “Vacanza al mare.csv”, oppure scrivilo qui con Modifica: alla sincronizzazione successiva anche il file su Drive prende quel nome.'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => file.click() }, 'Importa CSV di Splitwise'), file),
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
        h('button', { class: 'btn small', 'aria-label': `Modifica ${g.name}`, onclick: () => groupDialog(g) }, 'Modifica'));
      if (g.type !== 'misto') return row;
      const trips = (g.trips || []).slice().sort((a, b) => (a.from < b.from ? 1 : -1));
      return h('div', {}, row, h('details', {}, h('summary', {}, `Viaggi in ${g.name} (${trips.length})`),
        note('Riconosciuti da date, voli, alloggi e trasporti: controlla nomi e date. Le spese fuori dai viaggi contano nelle categorie di tutti i giorni. Quando aggiorni il gruppo, quelli già sistemati restano come sono.'),
        ...trips.map((t) => h('div', { class: 'phase-row' }, h('div', {}, h('span', {}, t.name), h('div', { class: 'muted small' }, tripDatesText(t))),
          h('button', { class: 'btn small', 'aria-label': `Modifica ${t.name}`, onclick: () => tripDialog(g, t) }, 'Modifica'))),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => tripDialog(g, null) }, 'Aggiungi un viaggio'))));
    }),
    open.length ? h('details', {}, h('summary', {}, `Pareggi non trovati sul conto (${open.length})`),
      h('p', { class: 'muted small' }, 'Pagati in contanti o con un importo diverso. Se riconosci il movimento, mettilo in “Trasferimenti interni” per non contarlo come spesa.'),
      h('ul', { class: 'small' }, ...open.map((o) => h('li', {}, `${fmtDate(o.row.date)}, ${o.group.name}: ${o.row.desc}, ${euro(o.row.cost, 2)}`)))) : null);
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
    note('In Google Foto apri l\'album, Condividi, “Crea link”, e incollalo qui. Chi ha il link può vedere l\'album: nell\'app resta solo sul tuo dispositivo e nel backup.'),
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
  if (!sw.me) sw.me = guessMe(sw.groups) || '';
  await db.setMeta('splitwise', sw);
  render();
  const parts = [done.nuovo && `${done.nuovo} nuovi`, done.aggiornato && `${done.aggiornato} aggiornati`, done.invariato && `${done.invariato} già presenti`].filter(Boolean);
  const text = [parts.length ? `Gruppi Splitwise: ${parts.join(', ')}.` : '', ...errors].filter(Boolean).join(' ');
  $('#splitwise')?.append(h('div', { class: `report ${errors.length ? 'error' : ''}` }, text));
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

async function syncDrive() {
  const cfg = state.meta.drive;
  const fid = drive.folderIdFrom(cfg.folder);
  if (!cfg.clientId || !fid) { toast('Inserisci ID client e link della cartella.'); return; }
  try {
    let sorting = cfg.sort !== false;
    const tokenValue = await drive.authorize(cfg.clientId, { write: sorting });
    const groups = await syncSplitwise(cfg, fid, tokenValue, sorting);
    const files = await drive.listPdfs(fid, tokenValue);
    // Se la cartella indicata è già una di quelle per tipo (es. "estratti conto"), non si creano sottocartelle lì dentro.
    if (sorting && MANAGED.includes(await drive.folderName(fid, tokenValue))) sorting = false;
    cfg.files = cfg.files || {}; cfg.sorted = cfg.sorted || {};
    // Buste paga archiviate con una versione che non leggeva ancora gli importi: si rileggono una volta.
    cfg.slips = cfg.slips || {};
    const slipMark = (f) => `${f.md5Checksum || f.modifiedTime}|${READER}`;
    const todo = files.filter((f) => (isArchivedPayslip(f.name) && cfg.slips[f.id] !== slipMark(f)) || cfg.files[f.id] !== (f.md5Checksum || f.modifiedTime)
      || (sorting && maybeMisplaced(f) && cfg.sorted[f.id] !== stamp(f)));
    if (!todo.length) {
      cfg.lastSync = new Date().toISOString(); await db.setMeta('drive', cfg);
      if (!groups) toast(`Drive: ${files.length} PDF nella cartella, niente di nuovo.`);
      render(); return;
    }
    $('#import-report')?.replaceChildren(h('div', { class: 'report' }, `Scarico ${todo.length} PDF da Drive…`));
    const items = [];
    for (const f of todo) items.push({ name: f.name, data: await drive.downloadFile(f.id, tokenValue), _id: f.id, _v: f.md5Checksum || f.modifiedTime, _file: f });
    const auto = await importPdfs(items, { fromDrive: true, sorting });
    for (const it of items) { cfg.files[it._id] = it._v; if (it._slip) cfg.slips[it._id] = slipMark(it._file); }
    cfg.lastSync = new Date().toISOString();
    await db.setMeta('drive', cfg);
    if (auto.length) {
      const box = h('div', {}, h('p', { class: 'muted small' }, `Riordino ${auto.length} PDF su Drive…`));
      $('#import-report')?.append(box);
      box.replaceChildren(archiveReport(await archiveItems(auto, tokenValue), true));
    }
  } catch (err) {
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
  const ready = cfg.clientId && drive.folderIdFrom(cfg.folder);
  const onDrive = !!uploads[0].file; // file già su Drive da rinominare, non da caricare
  const list = h('ul', { class: 'small' });
  const btn = ready ? h('button', { class: 'btn primary', onclick: () => {
    const missing = uploads.find((u) => !u.skip && u.payslip && !validMonth(u.payslip.month));
    if (missing) { toast(`Indica il mese di ${missing.source}.`); checks.open = true; return; }
    btn.disabled = true; uploadPending();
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
      : `Configura la cartella Google Drive (qui sotto) per archiviare in automatico i PDF nelle cartelle giuste.`),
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
    const tokenValue = await drive.authorize(cfg.clientId, { write: true });
    const r = await archiveItems(list, tokenValue, (i, n) => out?.replaceChildren(h('p', { class: 'muted small' }, `Salvo ${i} di ${n}…`)));
    state.pendingUploads = [];
    out?.replaceChildren(archiveReport(r, !!list[0].file));
  } catch (err) {
    out?.replaceChildren(h('p', { class: 'warn small' }, `Drive: ${err.message || err}`));
    const btn = $('#upload-box button'); if (btn) btn.disabled = false;
  }
}

function statementsSummary() {
  const list = Object.values(state.meta.statements || {}).sort((a, b) => (a.endDate < b.endDate ? -1 : 1));
  const gaps = [];
  for (let i = 1; i < list.length; i++) {
    if (list[i].startDate > list[i - 1].endDate || Math.abs(list[i].start - list[i - 1].end) > 0.005) {
      gaps.push({ from: list[i - 1].endDate, to: list[i].startDate, fromBalance: list[i - 1].end, toBalance: list[i].start });
    }
  }
  return { list, gaps };
}

// Unisce movimenti nuovi a quelli presenti.
// 1. Stesso id = stesso movimento (stesso file o stesso periodo riscaricato).
// 2. Tra fonti diverse (Excel e PDF descrivono lo stesso movimento con testi e date leggermente diversi):
//    stesso importo e date entro 4 giorni = stesso movimento. Ogni movimento presente si abbina una volta sola.
async function mergeTransactions(incoming) {
  const existing = new Set(state.txs.map((t) => t.id));
  const pool = new Map();
  for (const t of state.txs) {
    const k = Math.round(t.amount * 100);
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
    const cands = (pool.get(Math.round(t.amount * 100)) || []).filter((x) => x.source !== t.source && !used.has(x.id)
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
  if (changed.length) await db.putMany('tx', changed);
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

async function importPdfs(files, { fromDrive = false, sorting = false } = {}) {
  $('#import-report')?.replaceChildren(h('div', { class: 'report' }, `Leggo ${files.length} file…`));
  const lib = await loadPdfjs();
  state.meta.statements = state.meta.statements || {};
  const rows = [];
  let added = 0, dupTot = 0, crossTot = 0, uncat = 0, portfolioCount = 0;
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
  const queue = async (f, bytes, doc, type, parsed) => { if (sorting || (!fromDrive && bytes)) toArchive.push({ f, bytes, doc, type, parsed }); };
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
        if (!p.balanced) { rows.push({ file: f.name, label, key: p.periodEnd, text: `non importato: gli strumenti sommano ${euro(p.sumHoldings, 2)} invece di ${euro(p.total, 2)}. Mandalo a Claude per controllare il formato.`, bad: true }); continue; }
        const was = state.meta.portfolio[p.periodEnd];
        state.meta.portfolio[p.periodEnd] = { ...p, file: f.name };
        portfolioCount++;
        await queue(f, bytes, doc, type, p);
        rows.push({ file: f.name, label, key: p.periodEnd, text: `${was ? 'aggiornato' : 'nuovo'}: valore ${euro(p.total, 2)}, ${p.movements.length} movimenti` });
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
        if (!fromDrive) rows.push({ file: f.name, label: '', key: p.month || '9997', text: p.month ? `busta paga di ${monthName(p.month)}${p.kind !== 'mensile' ? ` (${p.kind})` : ''}${p.sure ? '' : ', mese da confermare'}${p.gross != null ? `: lordo ${euro(p.gross, 2)}, netto ${euro(p.net, 2)}` : ''}` : 'busta paga, mese da indicare' });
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
        rows.push({ file: f.name, label: '', key: '9998', text: 'non riconosciuto: non è un estratto conto, un rendiconto titoli o una busta paga leggibile', bad: true });
        continue;
      }
      const r = await parseIntesaPdf(doc, lib);
      const label = `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`;
      if (!r.balanced) {
        rows.push({ file: f.name, label, key: r.endDate, text: `non importato: la somma dei movimenti (${euro(r.sum, 2)}) non torna con i saldi. Mandalo a Claude per controllare il formato.`, bad: true });
        continue;
      }
      await queue(f, bytes, doc, type, r);
      const { fresh, dup, crossDup } = await mergeTransactions(r.transactions);
      state.meta.statements[`${r.statementNo}|${r.endDate}`] = { statementNo: r.statementNo, startDate: r.startDate, endDate: r.endDate, start: r.start, end: r.end, n: r.transactions.length, file: f.name };
      added += fresh.length; dupTot += dup; crossTot += crossDup; uncat += fresh.filter((t) => !t.category).length;
      rows.push({ file: f.name, label, key: r.endDate, text: fresh.length ? `${fresh.length} nuovi${crossDup ? `, ${crossDup} già arrivati dall'Excel` : ''}` : 'già importato' });
      state.meta.imports.push({ at: new Date().toISOString(), file: f.name, added: fresh.length, duplicates: dup + crossDup });
    } catch (err) {
      const locked = err?.name === 'PasswordException';
      if (fromDrive && isArchivedPayslip(f.name)) { const p = periodFromName(f.name); p.file = f.name; storePayslip(p); f._slip = true; payslips++; await queue(f, null, null, 'busta-paga', p); continue; }
      if (locked && inPayslips(f)) { payslips++; await queue(f, null, null, 'busta-paga', { ...byHand }); continue; }
      if (locked && bytes) unknown.push({ name: f.name, bytes });
      rows.push({ file: f.name, label: '', key: '9999', text: locked ? 'protetto da password, non posso leggerlo' : `non letto: ${err.message || err}`, bad: true });
    }
  }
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
  await db.setMeta('statements', state.meta.statements);
  await db.setMeta('imports', state.meta.imports);
  if (portfolioCount) await db.setMeta('portfolio', state.meta.portfolio);
  if (payslips) await db.setMeta('payslips', state.meta.payslips);
  render();
  const gaps = statementsSummary().gaps;
  if (!$('#import-report')) { toast(`${added} movimenti nuovi da ${files.length} PDF${portfolioCount ? `, ${portfolioCount} rendiconti titoli` : ''}${payslips ? `, ${payslips} ${payslips === 1 ? 'busta paga' : 'buste paga'}` : ''}.`); return auto; }
  $('#import-report').replaceChildren(h('div', { class: `report ${rows.some((r) => r.bad) ? 'error' : ''}` },
    h('strong', {}, `${added} movimenti nuovi da ${files.length} file${portfolioCount ? `, ${portfolioCount} rendiconti titoli` : ''}${payslips ? `, ${payslips} ${payslips === 1 ? 'busta paga' : 'buste paga'}` : ''}`),
    h('ul', {}, ...rows.map((r) => h('li', { class: r.bad ? 'warn' : '' }, r.label || r.file ? `${r.label || r.file}: ${r.text}` : r.text))),
    gaps.length ? h('p', { class: 'warn small' }, (gaps.length === 1 ? 'Manca un estratto conto' : `Mancano ${gaps.length} estratti conto`) + ': vedi "Dati presenti".') : null,
    uncat ? h('button', { class: 'btn primary', onclick: () => { state.filter = { q: '', category: '', only: 'uncat' }; go('list'); } }, `Categorizza ${uncat} movimenti`) : null,
    uploads.length ? uploadBox(uploads) : null));
  return auto;
}

async function importExcel(file) {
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
      uncat ? h('button', { class: 'btn primary', onclick: () => { state.filter = { q: '', category: '', only: 'uncat' }; go('list'); } }, 'Categorizza ora') : null));
  } catch (err) {
    (report || $('#main')).replaceChildren(h('div', { class: 'report error' }, h('strong', {}, 'Import non riuscito. '), String(err.message || err)));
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
    if (data.meta?.payslips) { state.meta.payslips = { ...data.meta.payslips, ...state.meta.payslips }; await db.setMeta('payslips', state.meta.payslips); }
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

async function exportBackup() {
  const data = {
    app: APP_ID, version: 1, exportedAt: new Date().toISOString(),
    transactions: state.txs, rules: state.rules, phases: state.phases,
    meta: { historyCutoff: state.meta.historyCutoff, customCategories: customCategories(), portfolio: state.meta.portfolio, payslips: state.meta.payslips, contracts: state.meta.contracts, splitwise: state.meta.splitwise, statements: state.meta.statements },
  };
  const name = `finanze-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  let shared = false;
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); shared = true; }
  } catch (e) { if (e.name === 'AbortError') return; }
  if (!shared) {
    const a = h('a', { href: URL.createObjectURL(file), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  state.meta.lastBackup = new Date().toISOString();
  await db.setMeta('lastBackup', state.meta.lastBackup);
  toast('Backup pronto: salvalo su Drive.');
  render();
}

function renderRules(main) {
  const pattern = h('input', { class: 'input', placeholder: 'Il testo contiene, es. ESSELUNGA o il nome di chi ti rimborsa' });
  const cat = categorySelect(false, false);
  const nc = newCategoryFields();
  const used = new Map();
  for (const t of state.txs) if (t.category) used.set(t.category, (used.get(t.category) || 0) + 1);
  main.append(h('section', { class: 'card' },
    h('h2', {}, 'Le tue categorie'),
    note('Si aggiungono a quelle predefinite. Puoi crearle anche dalla scheda di un movimento, scegliendo “+ Nuova categoria…”.'),
    customCategories().length ? h('div', { class: 'rule-list' }, ...customCategories().map((c) => h('div', { class: 'rule' },
      h('span', {}, c.name), h('span', { class: 'muted small' }, KIND_LABELS[c.kind] + (c.kind === 'entrata' && c.incomeType === 'lavoro' ? ', lavoro' : '')),
      h('span', { class: 'muted small' }, `${used.get(c.name) || 0} movimenti`),
      h('button', { class: 'btn small ghost', onclick: async () => {
        if (used.get(c.name)) return toast('Prima sposta i suoi movimenti in un\'altra categoria.');
        removeCustomCategory(c.name); await db.setMeta('customCategories', customCategories()); render();
      } }, 'Elimina')))) : h('p', { class: 'muted' }, 'Nessuna categoria personale.'),
    nc.box,
    h('button', { class: 'btn', onclick: async () => { const n = await nc.create(); if (n) { toast(`Categoria “${n}” creata.`); render(); } } }, 'Crea categoria')));
  main.append(
    h('section', { class: 'card' },
      h('h2', {}, 'Le tue regole'),
      note('Vincono sulle regole predefinite; le scelte fatte a mano su un singolo movimento vincono su tutto. Per i rimborsi con la tua ragazza crea una regola con il suo nome e la categoria “Rimborsi tra noi”: quello che ricevi riduce la spesa, quello che mandi la aumenta. Per i bonifici verso un tuo conto usato per investire, crea una regola con l\'IBAN o il nome del beneficiario e la categoria “Bonifici per investire”: diventano risparmio investito, non spesa.'),
      h('div', { class: 'form inline' }, pattern, cat,
        h('button', { class: 'btn primary', onclick: async () => {
          if (!pattern.value.trim()) return toast('Scrivi il testo da cercare.');
          const r = { id: uid(), pattern: pattern.value.trim(), category: cat.value, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
          await db.putMany('rules', [r]); state.rules.unshift(r);
          const n = await recategorizeAll();
          toast(`Regola aggiunta: ${n} movimenti aggiornati.`); render();
        } }, 'Aggiungi')),
      state.rules.length ? h('div', { class: 'rule-list' }, ...state.rules.map((r) => h('div', { class: 'rule' },
        h('span', { class: 'mono' }, r.pattern), h('span', { 'aria-hidden': 'true' }, '→'), h('span', {}, r.category),
        h('button', { class: 'btn small ghost', 'aria-label': `Elimina regola ${r.pattern}`, onclick: async () => {
          await db.remove('rules', r.id); state.rules = state.rules.filter((x) => x.id !== r.id);
          const n = await recategorizeAll(); toast(`Regola eliminata: ${n} movimenti aggiornati.`); render();
        } }, 'Elimina')))) : h('p', { class: 'muted' }, 'Nessuna regola personale.')),
    h('section', { class: 'card' },
      h('details', {}, h('summary', {}, `Regole predefinite (${DEFAULT_RULES.length})`),
        h('div', { class: 'rule-list' }, ...DEFAULT_RULES.map((r) => h('div', { class: 'rule' }, h('span', { class: 'mono' }, r.pattern instanceof RegExp ? String(r.pattern) : r.pattern.trim()), h('span', { 'aria-hidden': 'true' }, '→'), h('span', {}, r.category)))))),
    h('section', { class: 'card' },
      h('h2', {}, 'Zona pericolosa'),
      h('p', { class: 'muted' }, 'Cancella tutti i movimenti, le regole e le fasi da questo dispositivo. Esporta prima un backup.'),
      h('button', { class: 'btn danger', onclick: async () => {
        if (!confirm('Cancellare tutti i dati da questo dispositivo?')) return;
        for (const s of ['tx', 'rules', 'phases', 'meta']) await db.clear(s);
        await load(); render(); toast('Dati cancellati.');
      } }, 'Cancella tutti i dati')));
}

// ---------- Dialog generico ----------
function openDialog(title, body, onSave, onDelete) {
  const dlg = $('#dialog');
  dlg.replaceChildren(h('form', { method: 'dialog', class: 'dialog-inner' },
    h('h2', { tabindex: '-1', autofocus: true }, title), h('div', { class: 'dialog-body' }, body),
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

// ---------- Avvio ----------
function go(view) {
  // Il tasto Indietro di Android riporta alla Panoramica prima di chiudere l'app.
  if (view !== state.view) {
    if (view === 'overview' && history.state?.fromOverview) history.back();
    else if (state.view === 'overview') history.pushState({ fromOverview: true }, '', `#${view}`);
    else history.replaceState(history.state, '', `#${view}`);
  }
  state.view = view;
  render();
  window.scrollTo(0, 0);
}

function viewFromHash() {
  const v = location.hash.slice(1);
  if (['import', 'rules'].includes(v)) return 'data';
  return ['overview', 'phases', 'invest', 'list', 'data'].includes(v) ? v : 'overview';
}

async function init() {
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
  state.view = viewFromHash();
  window.addEventListener('popstate', () => {
    const v = viewFromHash();
    if (v === state.view) return;
    state.view = v; render(); window.scrollTo(0, 0);
  });
  await load();
  db.requestPersistence();
  render();
  // Su Android la barra degli indirizzi e la tastiera cambiano solo l'altezza: si ridisegna solo se cambia la larghezza.
  let rt, lastW = window.innerWidth;
  window.addEventListener('resize', () => { if (window.innerWidth === lastW) return; lastW = window.innerWidth; clearTimeout(rt); rt = setTimeout(() => { if (['overview', 'phases', 'invest'].includes(state.view)) render(); }, 200); });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', render);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  // Dopo l'installazione sulla schermata Home il controllo in background può diventare disponibile: riprova in silenzio.
  if (state.meta.notify?.enabled && !state.meta.notify.periodic && 'Notification' in window && Notification.permission === 'granted') enableNotifications().catch(() => {});
}

init();
