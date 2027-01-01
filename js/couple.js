// Spese in coppia: case e viaggi con dentro le spese pagate dall'uno o dall'altra. Qui c'è solo la logica.
// Ognuno tiene i suoi movimenti nel suo account. Nel file in comune su Drive finiscono soltanto le spese di quei luoghi
// e i bonifici tra i due: data, descrizione breve, categoria e importo. Mai saldi, stipendi o altri movimenti.
//
// book (meta.couple) è la parte privata, sincronizzata tra i dispositivi di una persona. Elenco piatto, così due
// dispositivi si uniscono voce per voce:
//   space            { role: 'a'|'b', me, name, email, bank, since, file }   a = chi ha creato lo spazio
//   place|<id>       { id, type: 'casa'|'viaggio', name, from, to, a, gone }  a = quota % di chi ha creato lo spazio
//   tx|<movimento>   { to }   id del luogo, 'pareggio', oppure '' = resta mia
//   payee|<luogo>|<chi>  { on }   in una casa: tutto quello che paghi a questa controparte si divide, o no
//   item|<id>        { place, date, amount, desc, cat, paid }   spesa scritta a mano
//   trip|<luogo>     { trip }   viaggio di Splitwise che questo luogo continua
// doc è il file in comune: { version, rev, people: { a, b }, places }, e in people[x] { id, name, until, items, covered }.
// Ognuno riscrive solo la sua parte, che si ricava tutta da book e dai movimenti: non c'è niente da fondere.
import { normText } from './intesa.js';
import { md5 } from './md5.js';
import { categoryKind } from './categories.js';
import { HOUSE_LINES, tripCategory, purchaseDate, houseDetail, homeCategory, lineOf } from './splitwise.js';
import { who, regular, lastStretch } from './recurring.js';

export const COUPLE_VERSION = 1;
const DAY = 86400000;
const r2 = (v) => Math.round(v * 100) / 100;
const cents = (v) => Math.round(v * 100);
const apart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const other = (role) => (role === 'a' ? 'b' : 'a');
const textOf = (t) => normText(`${t.op} ${t.details}`);
const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);

// L'ID di un movimento contiene la causale della banca: nel file in comune va solo la sua impronta.
const codes = new Map();
const codeOf = (id) => { if (!codes.has(id)) codes.set(id, `t-${md5(new TextEncoder().encode(id)).slice(0, 16)}`); return codes.get(id); };
// Dalla descrizione restano fuori IBAN e numeri lunghi (carte, mandati, disposizioni).
export const safeText = (s) => String(s || '').replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{2,4}){4,8}\b/gi, ' ').replace(/\d{2,}(?:[ .-]\d{2,}){2,}/g, ' ').replace(/\S*\d{5,}\S*/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Spesa';

const entries = (book, kind) => Object.entries(book).filter(([k]) => k.startsWith(`${kind}|`)).map(([k, v]) => [k.slice(kind.length + 1), v]);

/** Case e viaggi in comune: se i due hanno cambiato lo stesso luogo vale la modifica più recente. */
export function allPlaces(book, doc) {
  const out = { ...(doc?.places || {}) };
  for (const [id, p] of entries(book, 'place')) if (!out[id] || (p.updatedAt || '') > (out[id].updatedAt || '')) out[id] = p;
  return out;
}
export const livePlaces = (book, doc) => Object.values(allPlaces(book, doc)).filter((p) => p?.id && !p.gone && typeof p.name === 'string' && ['casa', 'viaggio'].includes(p.type) && /^\d{4}-\d\d-\d\d$/.test(p.from) && (p.to ? p.to >= p.from : p.type === 'casa')).sort((a, b) => (a.type === b.type ? (a.from < b.from ? 1 : -1) : a.type === 'casa' ? -1 : 1));

// ---------- I miei movimenti ----------
const HOME = ['Affitto', 'Casa e utenze'];
const HOUSEHOLD = [...HOME, 'Spesa alimentare']; // la spesa si può dividere, ma non la propongo già spuntata
const TRIP = ['Viaggi', 'Ristoranti e bar', 'Delivery', 'Trasporti', 'Auto e carburante', 'Spesa alimentare', 'Svago e sport'];
// Un bonifico tra i due con una categoria precisa (es. Affitto, se l'altra persona gira i soldi al proprietario) può essere
// la mia parte di una spesa che qui non si vede ancora: diventa un pareggio solo se lo dici tu.
const NEUTRAL = new Set(['Rimborsi tra noi', 'Trasferimenti interni', 'Altre spese', 'Altre entrate', 'Rimborsi e bonus']);
const MOVES = /BONIFIC|PAYPAL|BANCOMAT PAY|SATISPAY|TRASFERIMENTO|POSTAGIRO|GIROCONTO|DISPOSIZIONE/;

export function isPartner(t, space) {
  const words = normText(space.bank || space.name || '').split(/[^A-Z]+/).filter((w) => w.length > 1), text = ` ${textOf(t).replace(/[^A-Z]+/g, ' ')} `;
  if (!words.length || !words.every((w) => text.includes(` ${w} `))) return false;
  return words.length > 1 ? MOVES.test(text) : t.category === 'Rimborsi tra noi'; // un nome solo è troppo poco
}

/**
 * I movimenti che riguardano la coppia.
 * @param taken movimenti già conciliati con Splitwise: sono già divisi lì
 * @returns {{ spent: [{t, place}], moves: movimenti che sono pareggi }}
 */
export function myShared(book, places, txs, taken) {
  const space = book.space, spent = [], moves = [], home = places.filter((p) => p.type === 'casa'), known = new Map(places.map((p) => [p.id, p]));
  const undone = new Set(txs.filter((t) => t.amount > 0 && /STORNO/.test(normText(t.op))).map((t) => cents(t.amount)));
  const reversed = (t) => undone.has(cents(-t.amount)) && txs.some((x) => x.amount > 0 && cents(x.amount) === cents(-t.amount) && x.date >= t.date && apart(x.date, t.date) <= 120 && /STORNO/.test(normText(x.op)));
  for (const t of txs) {
    if (taken.has(t.id)) continue;
    const choice = book[`tx|${t.id}`]?.to;
    if (choice === 'pareggio' || (choice === undefined && t.date >= space.since && (!t.category || NEUTRAL.has(t.category)) && isPartner(t, space))) { moves.push(t); continue; }
    if (t.amount >= 0 || choice === '') continue;
    let place = known.get(choice);
    if (!place && HOUSEHOLD.includes(t.category)) place = home.find((p) => t.date >= p.from && (!p.to || t.date <= p.to) && book[`payee|${p.id}|${who(t)}`]?.on);
    if (place && !reversed(t)) spent.push({ t, place });
  }
  return { spent, moves };
}

/**
 * Cosa chiedere: nelle case una domanda per controparte, nei viaggi una per spesa.
 * @returns [{ place, list: [{ key, items, on }] }]  on = proposta iniziale
 */
export function suggestions(book, places, txs, taken, routine = new Set()) {
  const space = book.space, out = [], given = new Set(entries(book, 'tx').map(([id]) => id));
  const free = txs.filter((t) => t.amount < 0 && !taken.has(t.id) && !given.has(t.id) && !isPartner(t, space));
  const inHome = (t, p) => p.type === 'casa' && HOUSEHOLD.includes(t.category) && t.date >= p.from && (!p.to || t.date <= p.to);
  const decided = (t) => places.some((p) => inHome(t, p) && book[`payee|${p.id}|${who(t)}`]?.on);
  for (const p of places) {
    const list = new Map();
    for (const t of free) {
      if (p.type === 'casa') {
        const key = who(t);
        if (!inHome(t, p) || !key || book[`payee|${p.id}|${key}`]) continue;
        // Il telefono di solito è personale.
        if (!list.has(key)) list.set(key, { key, items: [], on: HOME.includes(t.category) && houseDetail(lineOf(t.category), textOf(t)).name !== 'Telefono' });
        list.get(key).items.push(t);
      } else {
        const d = purchaseDate(t), inside = d >= p.from && d <= p.to, booked = t.category === 'Viaggi' && d < p.from && apart(d, p.from) <= 120;
        if (!(inside || booked) || !TRIP.includes(t.category) || routine.has(t.id) || decided(t)) continue;
        list.set(t.id, { key: t.id, items: [t], on: inside });
      }
    }
    if (list.size) out.push({ place: p, list: [...list.values()].sort((a, b) => (a.items.at(-1).date < b.items.at(-1).date ? 1 : -1)) });
  }
  return out;
}

// ---------- Il file in comune ----------
/** La mia parte del file. nameOf dà a un movimento il nome leggibile. */
export function myPart(book, places, mine, txs, nameOf, covered = []) {
  const { role, me, id, since } = book.space, items = {}, known = new Set(places.map((p) => p.id));
  for (const { t, place } of mine.spent) items[codeOf(t.id)] = { place: place.id, date: purchaseDate(t), amount: r2(-t.amount), desc: t.category === 'Affitto' ? houseDetail(HOUSE_LINES[0], textOf(t)).name : safeText(nameOf(t)), cat: t.category || '', paid: role };
  // Di un bonifico tra i due basta sapere che c'è stato.
  for (const t of mine.moves) items[codeOf(t.id)] = { kind: 'pareggio', date: t.date, amount: r2(Math.abs(t.amount)), desc: 'Bonifico tra voi', paid: t.amount < 0 ? role : other(role) };
  for (const [key, x] of entries(book, 'item')) if (known.has(x.place)) items[`m-${key}`] = { place: x.place, date: x.date, amount: x.amount, desc: safeText(x.desc), cat: x.cat, paid: x.paid, hand: true };
  return { id: id || '', name: me || '', since, until: txs.reduce((a, t) => (t.date > a ? t.date : a), ''), items, covered: covered.slice().sort() };
}

const clean = (x) => x && typeof x === 'object' && /^\d{4}-\d\d-\d\d$/.test(x.date) && Number.isFinite(x.amount) && x.amount > 0 && ['a', 'b'].includes(x.paid);

/** Le spese dei due insieme, senza doppioni: [{ id, by, place, date, amount, desc, cat, paid, kind, hand }]. */
export function together(parts) {
  const all = [];
  for (const by of ['a', 'b']) for (const [id, x] of Object.entries(parts[by]?.items || {})) if (clean(x)) all.push({ ...x, desc: String(x.desc || 'Spesa'), cat: String(x.cat || ''), id: `${by}|${id}`, code: id, by });
  all.sort(byDate);
  const gone = new Set(), used = new Set();
  const twin = (x, ok) => all.filter((y) => y !== x && !gone.has(y) && !used.has(y) && y.paid === x.paid && cents(y.amount) === cents(x.amount) && ok(y)).sort((p, q) => apart(p.date, x.date) - apart(q.date, x.date))[0];
  for (const x of all) {
    if (gone.has(x)) continue;
    // Una spesa scritta a mano lascia il posto al movimento vero, quando arriva.
    const t = x.hand ? twin(x, (y) => !y.hand && !y.kind && y.place === x.place && apart(x.date, y.date) <= 10)
      : x.kind && x.by === 'b' ? twin(x, (y) => y.kind && y.by === 'a' && apart(x.date, y.date) <= 5) : null; // lo stesso bonifico visto dai due conti
    if (t) { gone.add(x); used.add(t); }
  }
  return all.filter((x) => !gone.has(x));
}

/**
 * Spese e pareggi dell'altra persona che ho già nei miei gruppi Splitwise: lì sono già contati.
 * @param paid miei bonifici già abbinati a un pareggio di Splitwise
 */
export function onSplitwise(items, groups, name, role, paid = []) {
  const pool = [], moves = paid.map(({ date, amount }) => ({ date, amount, wait: 5 }));
  for (const g of groups) { const i = g.members.indexOf(name); if (i >= 0 && g.type !== 'ignora') for (const r of g.rows) {
    if (r.currency !== 'EUR') continue;
    if (r.payment) { if (r.net[i]) moves.push({ date: r.date, amount: -r.net[i], wait: 15 }); } else if (r.net[i] < 0) pool.push(r);
  } }
  // Voli e alloggi si pagano mesi prima, ma su Splitwise spesso si scrivono durante il viaggio.
  const fits = (y, x) => apart(y.date, x.date) <= 10 || (y.cost >= 40 && x.date < y.date && apart(y.date, x.date) <= 150 && ['Voli', 'Alloggio'].includes(tripCategory(y)));
  const used = new Set(), out = [];
  for (const x of items) {
    if (x.by === role) continue;
    const r = (x.kind ? moves.filter((y) => cents(y.amount) === cents(x.paid === role ? -x.amount : x.amount) && apart(y.date, x.date) <= y.wait)
      : pool.filter((y) => cents(y.cost) === cents(x.amount) && fits(y, x))).filter((y) => !used.has(y)).sort((a, b) => apart(a.date, x.date) - apart(b.date, x.date))[0];
    if (r) { used.add(r); out.push(x.code); }
  }
  return out;
}

/**
 * Tutto quello che serve alle schermate.
 * @param groups gruppi Splitwise, me il tuo nome lì, rec la loro conciliazione (per sapere cosa è già diviso)
 * @returns {{ places, items, balance, part, groups, mine, other }} balance > 0: l'altra persona ti deve; groups: nel formato di splitwise.js
 */
export function coupleView({ book, doc, txs, groups = [], me = '', rec, nameOf }) {
  const role = book.space.role, space = { ...book.space, since: (role === 'b' && doc?.people?.a?.since) || book.space.since }, you = other(role), links = rec?.links || new Map();
  const places = livePlaces(book, doc), mine = myShared({ ...book, space }, places, txs, links), byCode = new Map(txs.map((t) => [codeOf(t.id), t]));
  const part = myPart(book, places, mine, txs, nameOf), theirs = doc?.people?.[you] || null;
  const all = together({ [role]: part, [you]: theirs }), known = new Map(places.map((p) => [p.id, p]));
  part.covered = onSplitwise(all, groups, me, role, txs.filter((t) => links.get(t.id)?.role === 'pareggio')).sort();
  const mineCovered = new Set(part.covered), yourCovered = new Set(theirs?.covered || []);
  const share = (p, r) => (r === 'a' ? p.a ?? 50 : 100 - (p.a ?? 50)) / 100;
  let balance = 0;
  const items = [];
  for (const x of all) {
    const place = known.get(x.place);
    if (!x.kind && !place) continue;
    const covered = x.by === role ? yourCovered.has(x.code) : mineCovered.has(x.code), paidByMe = x.paid === role;
    const quota = x.kind ? 0 : r2(x.amount * share(place, role));
    const net = x.kind ? (paidByMe ? x.amount : -x.amount) : r2((paidByMe ? x.amount : 0) - quota);
    if (!covered) balance += net;
    items.push({ ...x, place: place || null, quota, net, covered, mine: paidByMe, tx: x.by === role ? byCode.get(x.code) || null : null });
  }
  // Ai conti dell'app arrivano come gruppi: due persone, una riga per spesa. Quelle già su Splitwise restano là.
  const trips = new Map((rec?.trips || []).map((t) => [t.id, t])), you2 = space.name || 'altra persona';
  // Lo stesso viaggio può stare anche nei miei gruppi Splitwise: quello scelto, o l'unico in quei giorni.
  const tripIds = {};
  for (const p of places) if (p.type === 'viaggio') {
    const same = [...trips.values()].filter((t) => t.from <= p.to && t.to >= p.from), id = book[`trip|${p.id}`]?.trip;
    if (trips.has(id)) tripIds[p.id] = id; else if (!id && same.length === 1) tripIds[p.id] = same[0].id;
  }
  const rowOf = (x) => ({ date: x.date, desc: x.desc, category: x.cat, app: x.cat || 'Casa e utenze', cost: x.amount, currency: 'EUR', net: [x.net, -x.net], payment: !!x.kind, txId: x.tx?.id, mine: x.mine, hand: !!x.hand });
  const rows = (p) => items.filter((x) => x.place?.id === p.id && !(x.by !== role && x.covered)).map(rowOf);
  const out = places.map((p) => ({ id: `coppia-${p.id}`, place: p.id, shared: true, name: p.name, type: p.type, from: p.from, to: p.to, trip: trips.get(tripIds[p.id]) || null, members: ['', you2], mine: 0, rows: rows(p), currencies: ['EUR'] }));
  const pays = items.filter((x) => x.kind);
  if (pays.length) out.push({ id: 'coppia', shared: true, name: you2, type: 'casa', members: ['', you2], mine: 0, rows: pays.map(rowOf), currencies: ['EUR'] });
  return { places, items: items.reverse(), balance: r2(balance), tripIds, part, groups: out.filter((g) => g.rows.length), mine, joined: !!theirs, until: theirs?.until || '' };
}

/** Il file da salvare: la mia parte nuova, quella dell'altra persona com'è, i luoghi uniti. */
export function nextDoc(doc, book, view, rev, now) {
  const { role } = book.space, prev = doc || { app: 'finanze-coppia', version: COUPLE_VERSION, people: {}, places: {} };
  const places = allPlaces(book, doc), people = { ...prev.people, [role]: view.part };
  if (JSON.stringify([sortKeys(prev.people?.[role]), sortKeys(prev.places)]) === JSON.stringify([sortKeys(people[role]), sortKeys(places)])) return null;
  return { ...prev, people, places, rev, savedAt: now };
}
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  return v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
}

// ---------- Spese di casa pagate a turno ----------
/**
 * Una spesa fissa che paga un po' l'uno e un po' l'altra (l'affitto) ha un ritmo solo se si guardano i due insieme.
 * @returns serie nel formato di recurring.js, con turn: { part, theirs, last }: part = quanto pesa sul mio conto, da 0 a 1
 */
export function turnSeries(view, txs, ends, choices = {}) {
  const groups = new Map(), key = (cat, desc) => { const l = lineOf(homeCategory({ app: cat, desc }), { app: cat, desc }); return `${l}|${houseDetail(l, desc).name}`; };
  for (const x of view.items) if (!x.kind && !x.mine && x.place?.type === 'casa' && HOME.includes(x.cat)) {
    const k = key(x.cat, x.desc);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ id: `coppia|${x.id}`, date: x.date, amount: -x.amount, op: x.desc, details: '', category: x.cat, theirs: true });
  }
  if (!groups.size) return [];
  const moves = new Set(view.mine.moves), out = [], mineEnd = Object.values(ends).sort().at(-1) || '';
  for (const t of txs) if (t.amount < 0 && HOME.includes(t.category) && !moves.has(t)) groups.get(key(t.category, `${t.op} ${t.details}`))?.push(t);
  // Le spese che ho pagato io e scritto a mano (contanti) contano anche loro.
  for (const x of view.items) if (x.hand && x.mine && !x.kind) groups.get(key(x.cat, x.desc))?.push({ id: `coppia|${x.id}`, date: x.date, amount: -x.amount, op: x.desc, details: '', category: x.cat });
  for (const [k, list] of groups) {
    const id = `coppia|${k}`, r = choices[id] === 'no' ? null : regular(lastStretch(list.sort(byDate)));
    if (!r || !r.items.some((t) => t.theirs)) continue;
    const last = r.items.slice(-6), three = last.slice(-3), n = last.filter((t) => !t.theirs).length;
    const part = three.every((t) => t.theirs) ? 0 : three.every((t) => !t.theirs) ? 1 : n / last.length;
    // Fin dove si vede: il primo dei due che si ferma, se l'altra persona carica i suoi documenti.
    out.push({ ...r, id, part, end: view.until && view.until < mineEnd ? view.until : mineEnd });
  }
  return out;
}
