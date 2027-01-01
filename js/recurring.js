// Ricorrenze e saldo previsto, ricavati solo dai movimenti e dai saldi degli estratti conto.
// Nessun elenco di abbonamenti, nessuna cadenza o data scritta nel codice: per ogni controparte si prova il ritmo
// suggerito dalle sue stesse date, e vale se spiega quasi tutti i suoi movimenti.
// Solo logica, niente schermate: la sezione "Ricorrenti" di app.js la disegna.
import { normText, suggestKeyword } from './intesa.js';
import { planKey, contribution, monthKey, effDate } from './stats.js';
import { categoryKind } from './categories.js';
import './banks.js'; // definisce globalThis.FinanzeBanks
import './expected.js'; // definisce globalThis.FinanzeExpected

const { accountKey } = globalThis.FinanzeBanks;
const { addDays, addMonths, days } = globalThis.FinanzeExpected;
const round = (v) => Math.round(v * 100) / 100;
const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
const sorted = (list) => list.slice().sort((a, b) => a - b);
function quantile(list, q) {
  const s = sorted(list), i = (s.length - 1) * q, lo = Math.floor(i);
  return s.length ? s[lo] + ((s[lo + 1] ?? s[lo]) - s[lo]) * (i - lo) : 0;
}
const median = (list) => quantile(list, 0.5);
const near = (a, b, share) => Math.abs(a - b) <= Math.max(0.05, Math.abs(b) * share);

// ---------- Chi c'è dall'altra parte ----------
// Un addebito diretto ha un numero di mandato, che non cambia mai; un fondo ha la sua sigla; per il resto vale il nome.
export function who(t) {
  const text = normText(`${t.op} ${t.details}`), mandate = text.match(/ MANDATO:?\s+([A-Z0-9]{6,})/);
  if (mandate) return `M ${mandate[1]}`;
  if (categoryKind(t.category, t.amount) === 'investimento') return planKey(t);
  return suggestKeyword(t);
}

function groups(txs) {
  const map = new Map();
  for (const t of txs) {
    const name = who(t);
    if (!name || !t.amount) continue;
    const side = `${accountKey(t)}|${t.amount < 0 ? '-' : '+'}`, k = `${side}|${name}`;
    if (!map.has(k)) map.set(k, { id: k, side, words: name.split(' '), items: [] });
    map.get(k).items.push(t);
  }
  // La banca a volte scrive un nome in più ("Mario Rossi" e "Mario Luigi Rossi"): stessa persona.
  const list = [...map.values()].sort((a, b) => a.words.length - b.words.length);
  for (const g of list) {
    if (g.words.length < 2 || g.words[0] === 'M') continue;
    const twin = list.find((x) => x !== g && !x.gone && x.side === g.side && x.words.length > g.words.length && x.words[0] !== 'M'
      && g.words.every((w) => x.words.includes(w)) && x.items.some((a) => g.items.some((b) => a.category === b.category && near(a.amount, b.amount, 0.05))));
    if (twin) { twin.items.push(...g.items); g.gone = true; }
  }
  return list.filter((g) => !g.gone).map((g) => ({ ...g, items: g.items.sort(byDate) }));
}

// ---------- Ritmo ----------
const MIN_SCORE = 0.8;
const step = (date, c, k) => (c.unit === 'm' ? addMonths(date, c.n * k) : addDays(date, c.n * k));
const length = (c) => (c.unit === 'm' ? c.n * 30.44 : c.n); // in giorni
const slack = (c) => Math.min(6, Math.floor(length(c) * 0.2)); // fine settimana e festivi spostano l'addebito

/**
 * Il ritmo che spiega meglio le date: si prova ogni distanza vista tra due movimenti vicini, partendo da ciascuno di loro.
 * score = media armonica tra uscite previste che ci sono state e movimenti spiegati (1 = tutto torna).
 */
function rhythm(items) {
  const dates = items.map((t) => t.date), cands = new Map();
  for (let i = 1; i < dates.length; i++) for (const j of [i - 1, i - 2]) {
    const gap = j < 0 ? 0 : days(dates[j], dates[i]), m = Math.round(gap / 30.44);
    if (gap >= 26 && m) cands.set(`m${m}`, { unit: 'm', n: m });
    if (gap >= 6 && gap <= 45) cands.set(`d${gap}`, { unit: 'd', n: gap });
  }
  let best = null;
  for (const c of [...cands.values()].sort((a, b) => (a.unit === b.unit ? b.n - a.n : a.unit === 'm' ? -1 : 1))) {
    // Troppo fitto o troppo rado per il numero di movimenti: non può arrivare a MIN_SCORE.
    const turns = days(dates[0], dates.at(-1)) / length(c);
    if (turns + 2 < items.length * MIN_SCORE / (2 - MIN_SCORE) || turns - 1 > items.length * (2 / MIN_SCORE - 1)) continue;
    for (const anchor of new Set(dates.slice(-12))) {
      const tol = slack(c), hits = [], used = new Set();
      const from = -Math.ceil((days(dates[0], anchor) + tol) / length(c)) - 1, to = Math.ceil((days(anchor, dates.at(-1)) + tol) / length(c)) + 1;
      let off = 0;
      for (let k = from; k <= to; k++) {
        const due = step(anchor, c, k);
        let pick = -1;
        dates.forEach((d, i) => { if (!used.has(i) && Math.abs(days(due, d)) <= tol && (pick < 0 || Math.abs(days(due, d)) < Math.abs(days(due, dates[pick])))) pick = i; });
        if (pick >= 0) { used.add(pick); hits.push({ k, i: pick }); off += Math.abs(days(due, dates[pick])); }
      }
      if (hits.length < 2) continue;
      const slots = hits.at(-1).k - hits[0].k + 1, score = (2 * hits.length) / (slots + items.length);
      const rank = score + (c.unit === 'm' ? 0.01 : 0) - off / hits.length / 1000; // a parità, prima i mesi e poi le date più puntuali
      if (!best || rank > best.rank + 1e-9) best = { ...c, score, rank, items: hits.map((x) => items[x.i]) };
    }
  }
  return best;
}

const isStable = (items) => { const a = items.map((t) => t.amount), m = median(a); return a.filter((v) => near(v, m, 0.05)).length / a.length >= 0.6; };
export function regular(items) {
  if (items.length < 2) return null;
  const r = rhythm(items);
  if (!r || r.score < MIN_SCORE) return null;
  const stable = isStable(r.items), n = r.items.length;
  // Con due soli movimenti conta soltanto l'anniversario, e solo se da quella controparte non è arrivato altro.
  if (n === 2) return r.unit === 'm' && r.n === 12 && items.length === 2 && near(items[0].amount, items[1].amount, 0.05) ? { ...r, stable } : null;
  // Tre caffè allo stesso prezzo cadono spesso a distanze simili per caso: con tre movimenti deve tornare tutto.
  const few = n === 3 && stable && r.unit === 'm' && r.score === 1;
  return few || n >= 4 ? { ...r, stable } : null;
}

// Una serie interrotta a lungo e poi ripresa (una palestra, un vecchio contratto) vale da quando è ripresa.
export function lastStretch(items) {
  const gaps = items.slice(1).map((t, i) => days(items[i].date, t.date)), usual = median(gaps.filter((g) => g > 5));
  for (let i = gaps.length - 1; i >= 0; i--) if (usual && gaps[i] > Math.max(usual * 3, 45)) return items.slice(i + 1);
  return items;
}

// Dallo stesso negozio possono arrivare un abbonamento e acquisti sparsi: si separano gli importi simili.
function byAmount(items) {
  const out = [];
  for (const t of items.slice().sort((a, b) => a.amount - b.amount)) {
    const last = out.at(-1);
    if (last && near(t.amount, last.at(-1).amount, 0.02)) last.push(t); else out.push([t]);
  }
  return out.filter((g) => g.length >= 4).map((g) => g.sort(byDate));
}

// Un prezzo che cambia e resta cambiato. Conta solo se prima era fermo, altrimenti è una bolletta che va su e giù.
function priceChange(r) {
  if (!r.stable && r.items.length > 2) return null;
  const a = r.items.map((t) => Math.abs(t.amount)), same = (x, y) => Math.abs(x - y) < 0.005;
  let i = a.length - 1;
  while (i > 0 && same(a[i - 1], a[i])) i--;
  if (!i) return null;
  const before = a[i - 1], held = a.slice(0, i).reverse().findIndex((v) => !same(v, before));
  if ((held < 0 ? i : held) < (r.unit === 'm' && r.n >= 12 ? 1 : 2)) return null;
  // Uno scarto di pochi centesimi è un arrotondamento.
  return near(a[i], before, 0.01) ? null : { from: before, to: a[i], date: r.items[i].date };
}

/**
 * @param txs    movimenti del conto (non le quote di Splitwise: qui contano i soldi che si muovono davvero)
 * @param ends   { [conto]: ultimo giorno coperto dai dati }
 * @param choices { [id]: 'no' | 'si' | 'altro' }: quello che la persona ha corretto ("non è ricorrente", "conta ancora", "la paga un'altra persona")
 * @param turns  spese pagate a turno con un'altra persona (turnSeries in couple.js): part è la quota che pesa sul mio conto
 * @returns [{ id, kind, unit, n, items, stable, amount, perYear, last, active, change }]
 */
export function recurring(txs, ends, choices = {}, turns = []) {
  const out = [], shared = new Set(turns.flatMap((r) => r.items.map((t) => t.id)));
  for (const r of turns) {
    const mine = r.items.filter((t) => !t.theirs), t = r.items.at(-1), change = priceChange(r), amount = round(r.stable ? t.amount : median(r.items.slice(-6).map((x) => x.amount)));
    const next = step(t.date, r, 1), seen = addDays(next, slack(r)) >= r.end;
    out.push({ id: r.id, account: mine.length ? accountKey(mine.at(-1)) : null, kind: 'spesa', category: t.category, unit: r.unit, n: r.n, items: r.items, stable: r.stable, part: r.part,
      amount, perYear: round(amount * 365.25 / length(r)), last: t, next, seen, active: seen || choices[r.id] === 'si', change });
  }
  for (const g of groups(txs.filter((t) => !shared.has(t.id)))) {
    const items = lastStretch(g.items), whole = regular(items);
    const found = whole ? [{ ...whole, id: g.id }] : byAmount(items).map((x) => { const r = regular(x); return r && { ...r, id: `${g.id}|${x[0].date}` }; }).filter(Boolean);
    for (let r of found) {
      if (choices[r.id] === 'no') continue;
      // Ritmo cambiato da poco (es. una spesa che si comincia a pagare a mesi alterni): valgono gli ultimi movimenti.
      const all = r.items, recent = all.length > 4 ? regular(all.slice(-4)) : null;
      if (recent && recent.score === 1 && recent.stable && (recent.unit !== r.unit || recent.n !== r.n) && recent.unit === 'm') r = { ...r, unit: recent.unit, n: recent.n };
      const t = all.at(-1), change = priceChange(r);
      const amount = r.stable && near(t.amount, median(all.slice(-3).map((x) => x.amount)), 0.05) ? t.amount : median(all.slice(change ? -1 : -6).map((x) => x.amount));
      const next = step(t.date, r, 1), seen = addDays(next, slack(r)) >= (ends[accountKey(t)] || t.date);
      out.push({ id: r.id, account: accountKey(t), kind: categoryKind(t.category, t.amount), category: t.category, unit: r.unit, n: r.n, items: all, stable: r.stable,
        amount: round(amount), perYear: round(amount * 365.25 / length(r)), last: t, next, seen, active: choices[r.id] !== 'altro' && (seen || choices[r.id] === 'si'), other: choices[r.id] === 'altro', change });
    }
  }
  return out.sort((a, b) => a.perYear - b.perYear);
}

// Prossime volte dopo l'ultimo giorno coperto dai dati.
function nextDates(s, after, until) {
  const out = [], tol = slack(s);
  for (let k = 1; k < 800; k++) {
    const d = step(s.last.date, s, k);
    if (d > until) break;
    // Atteso da poco e non ancora visto: può arrivare nei giorni subito dopo l'ultimo dato.
    if (d > after) out.push(d); else if (s.seen && addDays(d, tol) >= after) out.push(addDays(after, 1));
  }
  return out;
}

// ---------- Saldo ----------
/**
 * Ultimo saldo certo di ogni conto: l'estratto più recente, più i movimenti scaricati dopo se non c'è un buco in mezzo.
 * @returns {{ [conto]: { date, balance, statement, extended, hole, since } }} since: da quando i saldi sono continui
 */
export function knownBalances(statements, txs) {
  const out = {};
  for (const s of Object.values(statements || {}).sort((a, b) => (a.endDate < b.endDate ? -1 : 1))) {
    const k = accountKey(s), p = out[k];
    const joined = p && s.startDate <= p.date && Math.abs(s.start - p.balance) < 0.005;
    out[k] = { date: s.endDate, balance: s.end, statement: s.endDate, start: s.start, startDate: s.startDate, since: joined ? p.since : s.startDate };
  }
  for (const [k, b] of Object.entries(out)) {
    const mine = txs.filter((t) => accountKey(t) === k).sort(byDate), later = mine.filter((t) => t.date > b.date);
    if (!later.length) continue;
    // La pausa più lunga mai vista tra due movimenti: oltre quella, tra l'estratto e i movimenti nuovi manca qualcosa.
    const old = mine.filter((t) => t.date > b.since && t.date <= b.date);
    const pause = Math.max(0, ...old.slice(1).map((t, i) => days(old[i].date, t.date)));
    if (days(b.date, later[0].date) > pause) { b.hole = later[0].date; continue; }
    // Dal saldo iniziale dell'estratto: un acquisto dell'ultimo giorno, scaricato dopo, entra comunque nel conto.
    b.balance = round(b.start + mine.filter((t) => t.date > b.startDate).reduce((a, t) => a + t.amount, 0));
    b.date = later.at(-1).date; b.extended = true;
  }
  return out;
}

const endOfMonth = (date) => addDays(addMonths(`${date.slice(0, 7)}-01`, 1), -1);
// Fine del mese in corso; l'ultimo giorno del mese si guarda già al prossimo.
export const horizon = (today) => { const e = endOfMonth(today); return e > today ? e : endOfMonth(addDays(e, 1)); };

// Spese non ricorrenti in un periodo lungo `len` giorni: come sono andati, nell'ultimo anno, i periodi della stessa durata.
// Se la storia è corta si guardano periodi più brevi e si riporta in proporzione.
function everyday(txs, skip, since, until, len) {
  const from = [since, addDays(until, -365)].sort().at(-1), span = days(from, until), w = Math.min(len, Math.floor(span / 3));
  if (w < 7 || len > span) return null;
  const perDay = new Array(span).fill(0);
  for (const t of txs) {
    const i = days(from, t.date) - 1, c = contribution(t);
    if (i >= 0 && i < span && !skip.has(t.id) && c.kind === 'spesa') perDay[i] += c.value;
  }
  const sums = [];
  for (let i = 0; i + w <= span; i++) sums.push(perDay.slice(i, i + w).reduce((a, v) => a + v, 0) * len / w);
  return { low: quantile(sums, 0.1), mid: median(sums), high: quantile(sums, 0.9) };
}

// Stipendi già noti dalle buste paga ma non ancora visti sul conto: al posto della stima si usa il netto vero.
function fromPayslips(s, slips, dates) {
  if (s.category !== 'Stipendio' || s.unit !== 'm' || s.n !== 1) return { at: {}, extra: [] };
  const ids = new Map(s.items.map((t) => [t.id, t])), mine = slips.filter((p) => p.tx && ids.has(p.tx.id)), known = mine.at(-1);
  const at = {}, extra = [];
  if (!known) return { at, extra };
  const idx = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  const lag = idx(known.tx.date) - idx(known.month);
  for (const p of slips) {
    if (p.tx || p.employer !== known.employer || p.net == null) continue;
    const date = dates.find((d) => idx(d) - idx(p.month) === lag);
    if (date && p.kind === 'mensile') at[date] = p.net; else if (date) extra.push({ date, amount: p.net, what: p.kind });
  }
  return { at, extra };
}

/**
 * Saldo previsto a fine mese, sommando i conti. Ogni conto parte dal suo ultimo saldo certo.
 * @param slips righe di payslipRows (buste paga abbinate ai movimenti), facoltative
 * @returns null se manca un saldo; { short: true } se i dati sono troppo pochi o troppo vecchi per una stima
 */
export function forecast({ txs, series, balances, slips = [], today, until = horizon(today) }) {
  const all = Object.keys(balances);
  if (!all.length) return null;
  // Un conto fermo da più tempo di quanto è lunga la sua storia (magari chiuso) resta fuori, e si dice.
  const old = (k) => days(balances[k].date, until) > days([balances[k].since, addDays(balances[k].date, -365)].sort().at(-1), balances[k].date);
  const fresh = all.filter((k) => !old(k)), keys = fresh.length ? fresh : all;
  const out = { until, from: keys.map((k) => balances[k].date).sort()[0], start: 0, income: 0, fixed: 0, invested: 0, other: 0, low: 0, high: 0, end: 0, accounts: keys, left: all.length - keys.length, events: [], months: [], hole: keys.map((k) => balances[k].hole).find(Boolean) };
  out.age = days(out.from, today);
  const paths = [];
  let spread = [0, 0];
  for (const k of keys) {
    const b = balances[k], mine = txs.filter((t) => accountKey(t) === k).sort(byDate), len = Math.max(0, days(b.date, until));
    const own = series.filter((s) => s.account === k), skip = new Set(own.flatMap((s) => s.items.map((t) => t.id)));
    const usual = len ? everyday(mine, skip, b.since, b.date, len) : { low: 0, mid: 0, high: 0 };
    out.start += b.balance;
    if (!usual) { out.short = true; continue; }
    const events = [];
    for (const s of own.filter((x) => x.active && x.part !== 0)) {
      const dates = nextDates(s, b.date, until), slip = fromPayslips(s, slips, dates);
      for (const d of dates) events.push({ date: d, amount: slip.at[d] ?? s.amount * (s.part ?? 1), sure: d in slip.at, series: s });
      for (const e of slip.extra) events.push({ ...e, sure: true, series: s });
    }
    for (const e of events) out[{ entrata: 'income', investimento: 'invested' }[e.series.kind] || 'fixed'] += e.amount;
    out.events.push(...events);
    out.other -= usual.mid;
    // Una spesa pagata a turno può toccare tutta a me o per niente.
    for (const e of events) if (e.series.part > 0 && e.series.part < 1) { usual.high += Math.abs(e.series.amount) * (1 - e.series.part); usual.low -= Math.abs(e.series.amount) * e.series.part; }
    spread = [spread[0] + usual.high - usual.mid, spread[1] + usual.mid - usual.low];
    // Saldo in una data: quello vero finché ci sono i dati, poi la stima.
    paths.push({ since: b.since, at: (d) => (d <= b.date ? b.balance - mine.filter((t) => t.date > d && t.date <= b.date).reduce((a, t) => a + t.amount, 0)
      : b.balance + events.filter((e) => e.date <= d).reduce((a, e) => a + e.amount, 0) - usual.mid * days(b.date, d) / len) });
  }
  if (out.short) return out;
  out.events.sort(byDate);
  out.end = out.start + out.income + out.fixed + out.invested + out.other;
  out.low = out.end - spread[0]; out.high = out.end + spread[1];
  const first = [addMonths(out.from, -6), ...paths.map((p) => p.since)].sort().at(-1);
  for (let d = endOfMonth(first); d <= until; d = endOfMonth(addDays(d, 1))) out.months.push({ month: monthKey(d), value: round(paths.reduce((a, p) => a + p.at(d), 0)), sure: d <= out.from });
  return out;
}

// ---------- Previsioni fatte e com'è andata ----------
// Ogni previsione vale per una data e per i dati che c'erano: chiave `data prevista|ultimo dato`. Con un documento nuovo
// cambia l'ultimo dato, quindi nasce una previsione nuova e quella di prima resta com'era.
export const forecastKey = (f) => `${f.until}|${f.from}`;
export function freeze(f, accounts) {
  return { until: f.until, from: f.from, end: round(f.end), low: round(f.low), high: round(f.high), accounts,
    months: Object.fromEntries(f.months.filter((m) => !m.sure).map((m) => [m.month, m.value])) };
}

// Saldo vero a una data, se i documenti di tutti quei conti la coprono.
export function trueBalance(date, balances, txs, accounts = Object.keys(balances)) {
  let sum = 0;
  for (const k of accounts) {
    const b = balances[k];
    if (!b || date > b.date || date < b.since) return null;
    sum += b.balance - txs.filter((t) => accountKey(t) === k && t.date > date && t.date <= b.date).reduce((a, t) => a + t.amount, 0);
  }
  return accounts.length ? round(sum) : null;
}

/**
 * Previsioni rifatte oggi fingendo di essere alla fine di ogni estratto conto, con i soli dati arrivati fino ad allora.
 * Servono finché non ce ne sono abbastanza di salvate. `max`: quante, partendo dalle più recenti.
 */
export function replay({ txs, statements, balances, choices = {}, max = 6 }) {
  const ends = [...new Set(Object.values(statements || {}).map((s) => s.endDate))].sort(), out = [];
  // "Conta ancora" è una correzione di oggi: allora non c'era.
  const then = Object.fromEntries(Object.entries(choices).filter(([, v]) => v === 'no'));
  for (let i = ends.length - 2; i >= 0 && out.length < max; i--) {
    const from = ends[i], until = ends[i + 1], known = txs.filter((t) => t.date <= from);
    const b = knownBalances(Object.fromEntries(Object.entries(statements).filter(([, s]) => s.endDate <= from)), known), keys = Object.keys(b);
    if (trueBalance(until, balances, txs, keys) == null) continue;
    const f = forecast({ txs: known, series: recurring(known, Object.fromEntries(keys.map((k) => [k, b[k].date])), then), balances: b, today: from, until });
    if (f && !f.short && !f.left) out.push({ ...freeze(f, keys), rebuilt: true });
  }
  return out;
}

/**
 * Mette ogni previsione accanto al saldo vero.
 * @returns [{ ...previsione, actual, diff, inside, surprise, versions }] dalla più recente; una per data prevista
 *   surprise: il movimento non ricorrente che da solo spiega almeno metà dello scarto; versions: tutte quelle fatte per la stessa data
 */
export function review(list, balances, txs, series = []) {
  const usual = new Set(series.flatMap((s) => s.items.map((t) => t.id)));
  const byDay = new Map();
  for (const f of list) byDay.set(f.until, [...(byDay.get(f.until) || []), f]);
  const out = [];
  for (const [until, all] of byDay) {
    const versions = all.sort((a, b) => (a.from < b.from ? -1 : 1)), month = `${until.slice(0, 7)}-01`;
    // Si giudica quella fatta prima che il mese cominciasse: negli ultimi giorni è troppo facile.
    const f = versions.filter((x) => x.from < month).at(-1) || versions[0], actual = trueBalance(until, balances, txs, f.accounts);
    if (actual == null) continue;
    const diff = round(actual - f.end), inside = actual >= f.low && actual <= f.high;
    const big = inside ? null : txs.filter((t) => !usual.has(t.id) && f.accounts.includes(accountKey(t)) && t.date > f.from && t.date <= until && t.amount * diff > 0).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0];
    out.push({ ...f, actual, diff, inside, versions, surprise: big && Math.abs(big.amount) >= Math.abs(diff) / 2 && categoryKind(big.category, big.amount) !== 'escluso' ? big : null });
  }
  return out.sort((a, b) => (a.until < b.until ? 1 : -1));
}

// Per ogni mese, l'ultima previsione fatta prima di conoscere il saldo.
export function pastLine(list, months) {
  return months.map((m) => {
    const made = list.filter((f) => f.months[m] != null).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : !!b.rebuilt - !!a.rebuilt));
    return made.at(-1)?.months[m] ?? null;
  });
}
