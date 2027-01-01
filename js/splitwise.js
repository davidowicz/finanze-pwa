// Spese divise: legge gli export CSV dei gruppi Splitwise e li concilia con i movimenti del conto.
// Il conto dice quanto è uscito, Splitwise dice quanto era davvero tuo. Per ogni spesa divisa il "saldo" è
// pagato - quota: se hai anticipato è positivo e la tua spesa cala, se ha pagato un altro è negativo e cresce.
// I pareggi (chi restituisce i soldi) non sono spese: il movimento corrispondente sul conto non conta.
// Così ogni spesa entra una volta sola, con la tua quota.
import { normText } from './intesa.js';
import { categoryKind, UNCATEGORIZED } from './categories.js';

const DAY = 86400000;
const r2 = (v) => Math.round(v * 100) / 100;
const cents = (v) => Math.round(v * 100);
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;

function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const HEAD = /^(data|date),(descrizione|description),(categori[ae]|category),(costo|cost),(valuta|currency)$/i;
export const isSplitwiseCsv = (text) => HEAD.test((text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '').split(',').slice(0, 5).map((x) => x.trim()).join(','));

// Un pareggio scritto a mano come spesa: "Saldo", tutto a carico di una persona sola.
const isBalance = (desc, cost, net) => /^\s*(saldo|pareggio)\b/i.test(desc) && net.some((n) => Math.abs(n) === cost);

/**
 * Export di un gruppo: una riga per spesa, una colonna per persona con il suo saldo in quella spesa.
 * @returns {{members: string[], rows: object[], exportedAt: string|null, currencies: string[]}}
 */
export function parseSplitwise(text) {
  if (!isSplitwiseCsv(text)) throw new Error('Non è un export di Splitwise.');
  const [head, ...body] = csvRows(text);
  const members = head.slice(5).map((m) => m.trim());
  const rows = [], totals = {};
  let exportedAt = null;
  for (const r of body) {
    if (r.length < 6 || !/^\d{4}-\d{2}-\d{2}/.test(r[0])) continue;
    const net = members.map((_, i) => Number(r[5 + i]) || 0);
    if (!r[3].trim()) { exportedAt = r[0].slice(0, 10); totals[r[4].trim()] = net; continue; } // riga "Bilancio totale"
    const category = r[2].trim();
    rows.push({ date: r[0].slice(0, 10), desc: r[1].trim(), category, cost: Number(r[3]), currency: r[4].trim(), net, payment: /^(pagamento|payment)$/i.test(category) || isBalance(r[1], Number(r[3]), net) });
  }
  if (!rows.length) throw new Error('Il gruppo non ha spese.');
  if (rows.some((r) => !Number.isFinite(r.cost))) throw new Error('Ci sono importi che non riesco a leggere.');
  // Controllo: i saldi delle righe devono dare il bilancio finale scritto da Splitwise.
  for (const [cur, tot] of Object.entries(totals)) {
    members.forEach((m, i) => {
      const sum = rows.filter((r) => r.currency === cur).reduce((a, r) => a + r.net[i], 0);
      if (Math.abs(sum - tot[i]) > 0.05) throw new Error(`Il bilancio di ${m} non torna: ${r2(sum)} invece di ${tot[i]}.`);
    });
  }
  return { members, rows, exportedAt, currencies: [...new Set(rows.map((r) => r.currency))] };
}

const rowKey = (r) => `${r.date}|${r.desc}|${r.cost}`;
const expenses = (g) => g.rows.filter((r) => !r.payment);

// Stesso gruppo esportato di nuovo: la maggior parte delle spese già note c'è ancora.
export function sameGroup(a, b) {
  const kb = new Set(expenses(b).map(rowKey));
  const ea = expenses(a);
  const common = ea.filter((r) => kb.has(rowKey(r))).length;
  return common > 0 && common >= Math.min(ea.length, kb.size) * 0.5;
}

const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const my = (d) => `${MESI[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

export function span(g) {
  const ds = expenses(g).map((r) => r.date).sort();
  return ds.length ? { from: ds[0], to: ds.at(-1) } : { from: g.rows[0].date, to: g.rows.at(-1).date };
}

// Date del viaggio vero e proprio: il blocco più lungo di spese senza pause oltre 4 giorni (fuori restano
// le cose comprate settimane prima).
export function tripDates(g) {
  const ds = expenses(g).map((r) => r.date).sort();
  let best = [], cur = [];
  for (const d of ds) { if (cur.length && days(cur.at(-1), d) > 4) cur = []; cur.push(d); if (cur.length > best.length) best = cur.slice(); }
  return best.length ? { from: best[0], to: best.at(-1) } : span(g);
}

// ---------- Categorie delle spese di viaggio ----------
// Le icone di Splitwise, raccolte in poche voci. "Generali" (e le categorie che in viaggio non dicono niente,
// come le bollette) si leggono dalla descrizione.
export const TRIP_CATEGORIES = [
  { name: 'Alloggio', icon: '🏨' }, { name: 'Voli', icon: '✈️' }, { name: 'Trasporti', icon: '🚆' }, { name: 'Auto e carburante', icon: '🚗' },
  { name: 'Ristoranti e bar', icon: '🍽️' }, { name: 'Spesa alimentare', icon: '🛒' }, { name: 'Attività', icon: '🎟️' }, { name: 'Acquisti e regali', icon: '🎁' }, { name: 'Altro', icon: '🧾' },
];
const BY_ICON = [
  ['Voli', /AEREO|PLANE/], ['Alloggio', /HOTEL|AFFITTO|RENT/], ['Auto e carburante', /\bAUTO\b|\bCAR\b|CARBURANTE|\bFUEL\b|PARCHEGGIO|PARKING/],
  ['Trasporti', /TRENO|TRAIN|TAXI|TRASPORTI|TRANSPORT|BICICLETTA|BICYCLE/], ['Spesa alimentare', /ALIMENTARI|GROCERIES/],
  ['Ristoranti e bar', /RISTORANTE|DINING|ALCOLICI|LIQUOR|CIBO|FOOD/], ['Attività', /INTRATTENIMENTO|ENTERTAINMENT|CINEMA|MOVIES|SPORT|GIOCHI|GAMES|MUSICA|MUSIC/],
  ['Acquisti e regali', /REGALI|GIFTS|ABBIGLIAMENTO|CLOTHING|ELETTRONICA|ELECTRONICS/],
];
const BY_WORDS = [
  ['Alloggio', /\b(HOTEL|OSTELLO|HOSTEL|ALLOGGIO|APPARTAMENTO|CAMERA|AIRBNB|BOOKING|TASS[AE]( DI)? SOGGIORNO|BAGAGLI)\b/],
  ['Voli', /\b(VOL[OI]|FLIGHTS?|RYANAIR|EASYJET|WIZZ)\b/],
  ['Auto e carburante', /\b(BENZINA|GASOLIO|GPL|METANO|PEDAGGI?O?|AUTOSTRADA|PARCHEGGIO|NOLEGGIO|MACCHINA|CENTAURO|TELEPASS)\b/],
  ['Trasporti', /\b(TREN[OI]?|REGIONALE|BUS|AUTOBUS|METRO|TRAM|TAXI|UBER|BOLT|NAVETTA|FUNIVIA|SEGGIOVIA|TRAGHETT[OI]|TERRAVISION|ATM|TRENITALIA|ITALO|TRENORD)\b/],
  ['Ristoranti e bar', /\b(PRANZO|CENA|CENETTA|COLAZIONE|APERITIVO|GELAT[OIS]+|GELATO|SPRITZ|BIRR[AE]|CAFF?E|CAPPUCCIN[IO]|BURGER|HESBURGER|BURRITO|POKE|PIZZ[AE]|PANIN[IO]|GYROS|PITA|TAVERNA|TRATTORIA|RISTORANTE|SIDRERIA|WAFFLE|PASTEIS|STROOPWAFEL|PREZZEL|CORNETT[IO]|SALAD|KEBAB)\b/],
  ['Spesa alimentare', /\b(SPES[AE]|SPESINA|SUPERMERCATO|ACQUA|ACQUE|LIDL|CARREFOUR|ESSELUNGA|COOP|CONAD)\b/],
  ['Attività', /\b(TERME|MUSEO|MUSEUM|CASTELLO|CATTEDRALE|CHIESA|TORRE|TOUR|GITA|ESCURSIONE|INGRESSO|OMBRELLON[EI]|LETTIN[OI]|MBRELLONE|LIDO|CROCIERA|CRUISE|ZOO|PARCO|BELVEDERE|CASCATE|AURORA|SPA)\b/],
  ['Acquisti e regali', /\b(SOUVENIR\w*|REGAL[OI]|MAGNET[EI]|CALAMITA|CARTOLIN[AE]|MONUMENTINO)\b/],
];
const pick = (list, text) => list.find(([, re]) => re.test(text))?.[0];
// Spese in coppia (couple.js): la categoria è già quella dell'app, in row.app.
const FROM_APP = { 'Svago e sport': 'Attività', Shopping: 'Acquisti e regali', Regali: 'Acquisti e regali', Delivery: 'Ristoranti e bar' };
const fromApp = (app) => FROM_APP[app] || TRIP_CATEGORIES.find((c) => c.name === app && app !== 'Altro')?.name;
export const tripCategory = (row) => (row.app && fromApp(row.app)) || pick(BY_ICON, normText(row.category)) || pick(BY_WORDS, normText(row.desc)) || 'Altro';

// Categoria dell'app per le spese di tutti i giorni divise in un gruppo misto.
const DAILY = { Alloggio: 'Viaggi', Voli: 'Viaggi', Attività: 'Svago e sport', 'Acquisti e regali': 'Shopping', Altro: 'Altre spese' };
function dailyCategory(row) {
  if (/REGALI|GIFTS/.test(normText(row.category))) return 'Regali';
  const c = tripCategory(row);
  return DAILY[c] || c;
}

// ---------- Più viaggi in un gruppo solo ----------
// Un gruppo "misto" contiene viaggi e spese di tutti i giorni. Ogni viaggio è un intervallo di date, più le spese
// aggiunte a mano o prenotate prima (plus) e meno quelle tolte (minus).
const shift = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
export const longDate = (d) => `${Number(d.slice(8))} ${my(d)}`;

/** Viaggi riconosciuti in un gruppo misto: spese ravvicinate con un volo, un alloggio o almeno un trasporto. */
export function proposeTrips(g) {
  const blocks = [];
  for (const row of expenses(g).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const cur = blocks.at(-1);
    if (cur && days(cur.at(-1).date, row.date) <= 3) cur.push(row); else blocks.push([row]);
  }
  const trips = [];
  let booked = [];
  for (const b of blocks) {
    const cats = b.map(tripCategory), has = (...c) => cats.some((x) => c.includes(x));
    const from = b[0].date, to = b.at(-1).date;
    if (cats.every((c) => ['Voli', 'Alloggio', 'Trasporti', 'Auto e carburante', 'Attività'].includes(c)) && has('Voli', 'Alloggio')) { booked.push(...b); continue; }
    booked = booked.filter((r) => days(r.date, from) <= 90);
    const enough = b.length >= 3 && days(from, to) <= 35;
    if (!enough || !(has('Voli', 'Alloggio') || booked.length || (has('Trasporti', 'Auto e carburante') && has('Ristoranti e bar', 'Attività')))) continue;
    trips.push({ id: `t-${from}`, name: `Viaggio del ${longDate(from)}`, from, to, plus: booked.map(rowKey), minus: [] });
    booked = [];
  }
  return trips;
}

const inTrip = (t, row) => t.plus?.includes(rowKey(row)) || (row.date >= t.from && row.date <= t.to && !t.minus?.includes(rowKey(row)));
export const rowTrip = (g, row) => { const k = rowKey(row), ts = g.trips || []; return ts.find((t) => t.plus?.includes(k)) || ts.find((t) => inTrip(t, row)) || null; };

/** I viaggi di un gruppo: il gruppo intero, o quelli separati dentro un gruppo misto. */
export function tripsOf(g) {
  if (g.shared) return g.type !== 'viaggio' ? [] : [g.trip || { id: g.id, name: g.name, album: '', from: g.from, to: g.to, group: g, source: g }];
  if (g.type === 'viaggio') return [{ id: g.id, name: g.name, album: g.album || '', ...tripDates(g), group: g, source: g }];
  if (g.type === 'misto') return (g.trips || []).map((t) => ({ id: `${g.id}|${t.id}`, name: t.name, album: t.album || '', from: t.from, to: t.to, group: g, source: t }));
  return [];
}

/** Spese che possono appartenere a un viaggio: da 5 mesi prima a 2 settimane dopo, se non sono già in un altro. */
export function tripCandidates(g, t, from = t.from, to = t.to) {
  return expenses(g).filter((r) => { const o = rowTrip(g, r); return inTrip(t, r) || (r.date >= shift(from, -150) && r.date <= shift(to, 14) && (!o || o === t)); })
    .map((row) => ({ row, key: rowKey(row), inside: row.date >= from && row.date <= to, on: rowTrip(g, row) === t }));
}

// Album condiviso o personale di Google Foto: si accettano solo i suoi indirizzi.
export const albumUrl = (text) => { try { const u = new URL(text.trim()); return u.protocol === 'https:' && ['photos.app.goo.gl', 'photos.google.com'].includes(u.hostname) ? u.href : null; } catch { return null; } };

const BILLS = /ENERGIA|ELECTRIC|RISCALDAMENTO|HEAT|\bGAS\b|INTERNET|TELEFONO|ACQUA|WATER|RIFIUTI|TRASH|WIFI|ENEL|A2A/;
// Nome che Splitwise dà a tutti gli export: "export.csv", "export (3).csv".
export const isGenericName = (fileName) => /^export([ _(-].*)?(\.csv)?$/i.test(fileName.trim());

// Nome da dare al file su Drive, o null se va lasciato com'è: si rinominano solo gli export generici dei gruppi
// a cui hai dato un nome. Se il nome è già preso (export più vecchio dello stesso gruppo) si aggiunge la data.
export function driveName(g, fileName, taken) {
  if (!isGenericName(fileName) || g.name === describeGroup(g).name) return null;
  const base = g.name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!base || isGenericName(base)) return null;
  const used = new Set(taken.map((n) => n.toLowerCase()));
  return [`${base}.csv`, `${base} ${g.exportedAt || ''}.csv`].find((n) => !used.has(n.toLowerCase())) || null;
}

// Proposta iniziale, correggibile: spese su più di 45 giorni = casa, o misto se dentro ci sono almeno tre viaggi e
// l'affitto non c'è; altrimenti viaggio. Splitwise non scrive
// il nome del gruppo nel file: si usa quello del file, se non è un generico "export (3).csv".
export function describeGroup(g, fileName = '') {
  const { from, to } = span(g);
  const bills = expenses(g).filter((r) => BILLS.test(normText(`${r.desc} ${r.category}`))).length;
  const type = days(from, to) <= 45 ? 'viaggio' : bills < g.rows.length * 0.05 && proposeTrips(g).length >= 3 ? 'misto' : 'casa';
  const base = fileName.replace(/\.csv$/i, '').replace(/\s*\(\d+\)$/, '').replace(/ 20\d\d-\d\d-\d\d$/, '').trim();
  const generic = !base || isGenericName(fileName);
  return { type, name: !generic ? base : type !== 'viaggio' ? `${type === 'casa' ? 'Casa' : 'Spese e viaggi'}, ${my(from)} – ${my(to)}` : `Viaggio di ${my(tripDates(g).from)}` };
}

// Chi sei tu: l'unico nome presente in tutti i gruppi. Null se non è univoco.
export function guessMe(groups) {
  if (groups.length < 2) return null;
  const common = groups[0].members.filter((m) => groups.every((g) => g.members.filter((x) => x === m).length === 1));
  return common.length === 1 ? common[0] : null;
}

// La tua parte in una spesa. Il file riporta solo i saldi: con un solo pagante quota e anticipo sono esatti;
// se hanno pagato in più persone la quota si stima da quella di chi non ha pagato.
export function share(row, i) {
  const n = row.net[i];
  const payers = row.net.filter((x) => x > 0).length;
  if (n === 0) return { net: 0, quota: 0, paid: 0 };
  if (n < 0) return { net: n, quota: -n, paid: 0 };
  if (payers === 1) return { net: n, quota: r2(row.cost - n), paid: row.cost };
  const neg = row.net.filter((x) => x < 0).map((x) => -x).sort((a, b) => a - b);
  const quota = neg.length ? neg[Math.floor(neg.length / 2)] : 0;
  return { net: n, quota, paid: r2(quota + n) };
}

/**
 * Aggiunge un export ai gruppi già presenti. Un gruppo già noto si aggiorna (nome e tipo scelti da te restano);
 * un export più vecchio di quello presente non cambia niente.
 * @returns {'nuovo'|'aggiornato'|'invariato'}
 */
export function addGroup(groups, parsed, fileName, id, now) {
  const cur = groups.find((g) => sameGroup(g, parsed));
  const auto = describeGroup(parsed, fileName);
  if (!cur) { groups.push({ id, ...auto, ...parsed, ...(auto.type === 'misto' ? { trips: proposeTrips(parsed) } : {}), updatedAt: now }); return 'nuovo'; }
  if ((parsed.exportedAt || '') < (cur.exportedAt || '')) return 'invariato';
  const same = JSON.stringify([cur.members, cur.rows]) === JSON.stringify([parsed.members, parsed.rows]);
  const rename = !cur.edited && auto.name !== cur.name && !isGenericName(fileName);
  if (same && !rename) { cur.exportedAt = parsed.exportedAt; return 'invariato'; }
  if (cur.type === 'misto') addNewTrips(cur, parsed);
  Object.assign(cur, parsed, rename ? { name: auto.name } : {}, { updatedAt: now });
  return 'aggiornato';
}

// Export aggiornato di un gruppo misto: i viaggi già presenti restano come li hai sistemati, si aggiungono solo
// quelli successivi all'ultima spesa nota (o si allunga quello che era ancora in corso).
function addNewTrips(cur, parsed) {
  const known = span(cur).to;
  cur.trips = cur.trips || [];
  for (const t of proposeTrips(parsed).filter((x) => x.to > known)) {
    const same = cur.trips.find((x) => t.from <= shift(x.to, 3) && t.to >= x.from);
    if (same) { if (t.to > same.to) same.to = t.to; } else cur.trips.push(t);
  }
}

// Gruppi importati con una versione che non conosceva i gruppi misti: erano finiti tra le spese di casa.
// Un tipo scelto da te non si tocca. Restituisce true se qualcosa è cambiato.
export function upgradeGroups(groups) {
  let changed = false;
  for (const g of groups) {
    if (!g.edited && g.type === 'casa' && describeGroup(g).type === 'misto') { g.type = 'misto'; changed = true; }
    if (g.type === 'misto' && !g.trips) { g.trips = proposeTrips(g); changed = true; }
    for (const r of g.rows) if (!r.payment && isBalance(r.desc, r.cost, r.net)) { r.payment = true; changed = true; }
  }
  return changed;
}

// Unisce i gruppi di un backup: vince la versione modificata per ultima. L'id resta quello di questo dispositivo.
export function mergeGroups(mine, incoming) {
  const out = mine.slice();
  for (const g of incoming || []) {
    const i = out.findIndex((x) => x.id === g.id || sameGroup(x, g));
    if (i < 0) { out.push(g); continue; }
    const cur = out[i], newer = (g.updatedAt || '') > (cur.updatedAt || '');
    // Un nome scelto da te vale più di uno proposto dall'app, anche se è stato scritto prima.
    const sorted = g.type === 'misto' && g.trips && cur.type === 'casa' && !cur.trips; // il backup ha già i viaggi separati
    const named = sorted ? g : !!g.edited === !!cur.edited ? (newer ? g : cur) : g.edited ? g : cur;
    out[i] = { ...(newer ? g : cur), id: cur.id, name: named.name, type: named.type, edited: named.edited, trips: named.trips || (g.trips || cur.trips), album: named.album || g.album || cur.album };
  }
  return out;
}

// Categoria dell'app per una spesa di casa. La descrizione vince: su Splitwise la categoria è spesso "Generali".
export function homeCategory(row) {
  if (row.app) return ['Affitto', 'Spesa alimentare', 'Ristoranti e bar', 'Delivery', 'Salute'].includes(row.app) ? row.app : 'Casa e utenze';
  const d = normText(row.desc), c = normText(row.category);
  if (/AFFITTO|CAPARRA|CONDOMINI| TARI |\bRENT\b/.test(d)) return 'Affitto';
  if (/ALIMENTARI|GROCERIES/.test(c)) return 'Spesa alimentare';
  if (/RISTORANTE|ALCOLICI|DINING|LIQUOR/.test(c)) return 'Ristoranti e bar';
  if (/MEDICHE|MEDICAL/.test(c)) return 'Salute';
  if (/^ (AFFITTO|RENT|MUTUO|MORTGAGE) /.test(c)) return 'Affitto';
  return 'Casa e utenze';
}

// Il giorno dell'acquisto scritto nella causale: la carta viene contabilizzata anche una settimana dopo.
export function purchaseDate(t) {
  const m = `${t.op} ${t.details}`.match(/EFFETTUATO IL (\d{2})\/(\d{2})\/(\d{4})/i);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : t.date;
}

const DEPOSIT = /CAPARRA|DEPOSITO CAUZ|CAUZIONE/;
const TRANSFER = /BONIFIC|PAYPAL|BANCOMAT|SPLITWISE|SATISPAY|TRASFERIMENTO|GIROCONTO/;

/**
 * Concilia i gruppi con i movimenti. Non modifica i movimenti salvati: restituisce quelli da usare nei calcoli.
 * @returns {{txs, links: Map, items: object[], open: object[]}}
 *   txs    movimenti con categoria corretta, più una riga di rettifica (virtual) per ogni spesa divisa
 *   links  id movimento → { role: 'spesa'|'pareggio', group, row }
 *   items  ogni spesa divisa con la tua quota (anche fuori dal periodo coperto dal conto)
 *   open   pareggi di cui non si trova il movimento sul conto
 * Un gruppo con shared viene da couple.js: le sue righe dicono già quale movimento le ha pagate (txId).
 */
export function reconcile(txs, groups, me) {
  const links = new Map(), items = [], open = [], adjust = [];
  const covered = new Set(txs.map((t) => t.date.slice(0, 7))); // mesi con movimenti: fuori di lì non c'è niente da rettificare
  const byAmount = new Map();
  for (const t of txs) { const k = cents(t.amount); if (!byAmount.has(k)) byAmount.set(k, []); byAmount.get(k).push(t); }
  const when = new Map(txs.map((t) => [t.id, purchaseDate(t)]));
  const near = (t, date, before, after) => { const d = days(date, when.get(t.id)); return d >= -before && d <= after; };
  const find = (amount, date, before, after, ok) => (byAmount.get(cents(amount)) || [])
    .filter((t) => !links.has(t.id) && near(t, date, before, after) && ok(t))
    .sort((a, b) => Math.abs(days(date, when.get(a.id))) - Math.abs(days(date, when.get(b.id))))[0];
  const isTransfer = (x) => x.category === 'Rimborsi tra noi' || TRANSFER.test(normText(`${x.op} ${x.details}`));
  const byId = new Map(txs.map((t) => [t.id, t]));
  const active = groups.map((g) => ({ g, i: g.mine ?? g.members.indexOf(me) })).filter(({ g, i }) => i >= 0 && g.type !== 'ignora');
  const each = (fn) => active.forEach(({ g, i }) => g.rows.forEach((row) => { if (row.currency === 'EUR' && row.net[i]) fn(g, row, share(row, i), row.net[i]); }));

  const trips = new Map(active.map(({ g }) => [g, tripsOf(g)]));

  const settle = [];
  each((g, row, _s, net) => { if (row.payment && covered.has(row.date.slice(0, 7))) settle.push({ group: g, row, net }); });
  const left = settle.filter(({ group, row, net }) => {
    if (group.shared) { const mine = byId.get(row.txId); if (mine && !links.has(mine.id)) links.set(mine.id, { role: 'pareggio', group, row }); return false; }
    const t = find(-net, row.date, 7, 15, isTransfer);
    if (t) links.set(t.id, { role: 'pareggio', group, row });
    return !t;
  });
  // Un pareggio pagato in due volte: due rimborsi vicini che insieme fanno l'importo.
  for (const s of left) {
    const pool = txs.filter((t) => t.category === 'Rimborsi tra noi' && !links.has(t.id) && Math.sign(t.amount) === -Math.sign(s.net) && near(t, s.row.date, 3, 7));
    const pair = pool.flatMap((a, x) => pool.slice(x + 1).map((b) => [a, b])).find(([a, b]) => cents(a.amount + b.amount) === cents(-s.net));
    if (pair) pair.forEach((t) => links.set(t.id, { role: 'pareggio', group: s.group, row: s.row })); else open.push(s);
  }
  each((g, row, s, net) => {
    if (row.payment) return;
    const inBank = covered.has(row.date.slice(0, 7));
    const spent = (x) => categoryKind(x.category, x.amount) === 'spesa' && x.category !== 'Rimborsi tra noi';
    const own = row.txId ? byId.get(row.txId) : null;
    if (own && links.has(own.id)) return; // già divisa su Splitwise
    let t = own || (!g.shared && inBank && s.paid > 0 ? find(-s.paid, row.date, 7, 10, spent) : null);
    let date = row.date;
    // Voli e alloggi si pagano mesi prima, ma su Splitwise spesso si scrivono durante il viaggio.
    let early = false;
    if (!t && !g.shared && inBank && s.paid >= 40 && g.type !== 'casa' && ['Voli', 'Alloggio'].includes(tripCategory(row))) { t = find(-s.paid, row.date, 150, 10, spent); early = !!t; }
    // La caparra persa si scrive alla fine, ma i soldi sono usciti all'inizio: la rettifica va sul mese del deposito.
    if (!t && !g.shared && s.paid > 0 && g.type === 'casa' && DEPOSIT.test(normText(row.desc))) {
      t = txs.find((x) => !links.has(x.id) && x.amount <= -s.paid && x.date <= row.date && DEPOSIT.test(normText(`${x.op} ${x.details}`)));
      if (t) date = t.date;
    }
    const trip = (g.shared ? trips.get(g)[0] : trips.get(g).find((x) => x.source === (g.type === 'viaggio' ? g : rowTrip(g, row)))) || null;
    const known = t && t.category !== UNCATEGORIZED && t.category; // nei gruppi misti la categoria del conto è più precisa
    const category = g.shared ? (trip ? 'Viaggi' : homeCategory(row)) : t?.categorySource === 'manual' ? t.category : trip ? 'Viaggi' : g.type === 'misto' ? known || dailyCategory(row) : homeCategory(row);
    if (t) links.set(t.id, { role: 'spesa', group: g, row, category });
    items.push({ group: g, trip, row, date, category, inBank, tx: t || null, rest: t ? r2(-t.amount - s.paid) : 0, ...s });
    if (inBank) adjust.push({ id: `sw|${g.id}|${items.length}`, virtual: true, shared: g.shared, date: early ? t.date : date, amount: net, op: row.desc, details: g.name, category, categorySource: 'splitwise' });
  });
  const out = txs.map((t) => {
    const l = links.get(t.id);
    if (!l) return t;
    if (l.role === 'spesa') return t.category === l.category ? t : { ...t, category: l.category };
    return t.categorySource === 'manual' && t.category !== 'Rimborsi tra noi' ? t : { ...t, category: 'Trasferimenti interni' };
  });
  return { txs: [...out, ...adjust], links, items, open, trips: [...trips.values()].flat() };
}

export const HOUSE_LINES = ['Affitto, condominio e Tari', 'Bollette, internet e telefono', 'Arredo e altro per la casa'];
export const lineOf = (category, row) => (category === 'Affitto' ? HOUSE_LINES[0] : row?.app ? HOUSE_LINES[row.app === 'Casa e utenze' ? 1 : 2] : !row || BILLS.test(normText(`${row.desc} ${row.category}`)) ? HOUSE_LINES[1] : HOUSE_LINES[2]);

// Dettaglio delle spese di casa: la prima voce che riconosce la spesa. Per le bollette la categoria di Splitwise vale
// più della descrizione, perché lo stesso fornitore può vendere luce e gas.
const HOUSE_DETAIL = {
  [HOUSE_LINES[0]]: { desc: [['Caparra', '🔑', /CAPARRA|DEPOSITO CAUZ|CAUZIONE/], ['Condominio', '🏢', /CONDOMIN/], ['Tari', '🗑️', /\bTARI\b|RIFIUTI/]], rest: ['Affitto', '🏠'] },
  [HOUSE_LINES[1]]: {
    cat: [['Luce', '💡', /ENERGIA|ELECTRIC/], ['Gas e riscaldamento', '🔥', /RISCALDAMENTO|HEAT|\bGAS\b/], ['Acqua', '💧', /ACQUA|WATER/], ['Internet e TV', '📶', /INTERNET/], ['Rifiuti', '🗑️', /RIFIUTI|TRASH/]],
    desc: [['Internet e TV', '📶', /WIFI|WI FI|INTERNET|FIBRA/], ['Luce', '💡', /ENEL|\bLUCE\b/], ['Gas e riscaldamento', '🔥', /\bGAS\b|A2A|RISCALDAMENTO/], ['Acqua', '💧', /ACQUA/], ['Telefono', '📱', /ILIAD|VODAFONE|\bHO MOBILE|HO\. MOBILE|\bTIM\b|WIND ?TRE|FASTWEB|POSTEMOBILE|TELEFON/]],
    rest: ['Altre bollette', '🧾'],
  },
  [HOUSE_LINES[2]]: { cat: [['Arredamento', '🛋️', /ARREDAMENTO|FURNITURE/], ['Pulizia e casalinghi', '🧹', /CASALINGHI|HOUSEHOLD|PULIZI|CLEANING/]], desc: [['Arredamento', '🛋️', /IKEA|MOBIL[EI]|LETTO|ARMADIO/], ['Pulizia e casalinghi', '🧹', /PULIZI|SCOTTEX|SAPONE|DETERSIV|ASPIRAPOLVERE/]], rest: ['Altro', '📦'] },
};
export function houseDetail(line, desc, category = '') {
  if (/\bSTORNO\b/.test(normText(desc))) return { name: 'Storni', icon: '↩️' };
  const d = HOUSE_DETAIL[line], hit = (list, text) => list?.find(([, , re]) => re.test(normText(text)));
  const [name, icon] = hit(d.cat, category) || hit(d.desc, desc) || d.rest;
  return { name, icon };
}
const sumBy = (list, key) => {
  const m = new Map();
  for (const e of list) { const k = key(e), x = m.get(k) || { name: k, icon: e.icon, value: 0 }; x.value += e.value; m.set(k, x); }
  return [...m.values()].filter((x) => Math.abs(x.value) > 0.005).sort((a, b) => b.value - a.value);
};
// Dal conto: il negozio scritto dopo "PRESSO", o la causale.
const bankLabel = (t) => {
  const d = `${t.details || ''}`.replace(/\s+/g, ' ').trim();
  const shop = d.match(/PRESSO (.+)$/i)?.[1], to = d.match(/^(\D{3,}?) \d{6,}/)?.[1], by = d.match(/MITT\.: ?(.+?) COD\. ?DISP/i)?.[1];
  const text = shop || (by ? `Bonifico da ${by}` : /favore di/i.test(t.op) && to ? `Bonifico a ${to}` : t.op || 'Movimento del conto');
  return text.replace(/\s+/g, ' ').trim().slice(0, 60);
};

/**
 * Quanto hai speso davvero per casa e viaggi nel periodo: la tua quota delle spese divise più quello che hai
 * pagato solo tu (movimenti del conto non collegati a Splitwise).
 */
export function houseAndTrips(rec, from, to) {
  const inRange = (d) => (!from || d >= from) && (!to || d <= to);
  const items = rec.items.filter((x) => inRange(x.date));
  const bank = rec.txs.filter((t) => !t.virtual && !rec.links.has(t.id) && inRange(t.date));
  const lines = new Map(HOUSE_LINES.map((l) => [l, { name: l, split: 0, own: 0, entries: [] }]));
  const months = new Set();
  let food = 0;
  const foodMonths = new Map();
  const addFood = (d, v) => { food += v; foodMonths.set(d.slice(0, 7), (foodMonths.get(d.slice(0, 7)) || 0) + v); };
  const trips = new Map();
  const tripOf = (g) => { if (!trips.has(g.id)) trips.set(g.id, { ...g, split: 0, own: 0, cost: 0, cats: new Map() }); return trips.get(g.id); };
  const addCat = (t, name, v) => t.cats.set(name, (t.cats.get(name) || 0) + v);
  let other = 0;
  const otherMonths = new Map();
  const addOther = (d, v) => { other += v; otherMonths.set(d.slice(0, 7), (otherMonths.get(d.slice(0, 7)) || 0) + v); };
  const isHome = (c) => c === 'Affitto' || c === 'Casa e utenze';
  for (const x of items) {
    if (x.trip) { const t = tripOf(x.trip); t.split += x.quota; t.own += x.rest; t.cost += x.row.cost; addCat(t, tripCategory(x.row), x.quota + x.rest); continue; }
    if (x.category === 'Viaggi') { addOther(x.date, x.quota + x.rest); continue; }
    if (isHome(x.category)) { const l = lines.get(lineOf(x.category, x.row)); l.split += x.quota; l.own += x.rest; l.entries.push({ date: x.date, desc: x.row.desc, value: x.quota + x.rest, from: x.group.name, by: x.group.shared ? (x.row.mine ? 'tu' : x.group.members[1]) : '', ...houseDetail(l.name, x.row.desc, x.row.category) }); months.add(x.date.slice(0, 7)); }
    else if (x.category === 'Spesa alimentare' && !x.inBank) addFood(x.date, x.quota);
  }
  for (const t of bank) {
    if (isHome(t.category)) { const l = lines.get(lineOf(t.category)); l.own -= t.amount; l.entries.push({ date: t.date, desc: bankLabel(t), value: -t.amount, from: '', ...houseDetail(l.name, `${t.op} ${t.details}`) }); months.add(t.date.slice(0, 7)); }
    if (t.category === 'Viaggi') {
      const d = purchaseDate(t);
      const hit = (rec.trips || []).find((x) => days(x.from, d) >= -1 && days(x.to, d) <= 1);
      if (hit) { const trip = tripOf(hit); trip.own -= t.amount; addCat(trip, tripCategory({ category: '', desc: `${t.op} ${t.details}` }), -t.amount); }
      else addOther(d, -t.amount);
    }
  }
  for (const t of rec.txs) if (t.category === 'Spesa alimentare' && inRange(t.date)) addFood(t.date, -t.amount);
  const house = [...lines.values()].map((l) => ({ ...l, total: l.split + l.own, parts: sumBy(l.entries, (e) => e.name) }));
  const homes = sumBy(house.flatMap((l) => l.entries), (e) => e.from);
  const cats = (t) => TRIP_CATEGORIES.map((c) => ({ ...c, value: t.cats.get(c.name) || 0 })).filter((c) => Math.abs(c.value) > 0.005).sort((a, b) => b.value - a.value);
  const list = [...trips.values()].map((t) => ({ ...t, cats: cats(t), total: t.split + t.own })).sort((a, b) => (a.from < b.from ? 1 : -1));
  return {
    house: { lines: house, total: house.reduce((a, l) => a + l.total, 0), months: months.size, food, foodMonths, homes },
    trips: { list, other, otherMonths: [...otherMonths].sort((a, b) => (a[0] < b[0] ? 1 : -1)), total: list.reduce((a, t) => a + t.total, 0) + other },
  };
}
