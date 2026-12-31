// Spese divise: legge gli export CSV dei gruppi Splitwise e li concilia con i movimenti del conto.
// Il conto dice quanto è uscito, Splitwise dice quanto era davvero tuo. Per ogni spesa divisa il "saldo" è
// pagato - quota: se hai anticipato è positivo e la tua spesa cala, se ha pagato un altro è negativo e cresce.
// I pareggi (chi restituisce i soldi) non sono spese: il movimento corrispondente sul conto non conta.
// Così ogni spesa entra una volta sola, con la tua quota.
import { normText } from './intesa.js';
import { categoryKind } from './categories.js';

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
    rows.push({ date: r[0].slice(0, 10), desc: r[1].trim(), category, cost: Number(r[3]), currency: r[4].trim(), net, payment: /^(pagamento|payment)$/i.test(category) });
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

// Proposta iniziale, correggibile: spese su più di 45 giorni = casa, altrimenti viaggio. Splitwise non scrive
// il nome del gruppo nel file: si usa quello del file, se non è un generico "export (3).csv".
export function describeGroup(g, fileName = '') {
  const { from, to } = span(g);
  const type = days(from, to) > 45 ? 'casa' : 'viaggio';
  const base = fileName.replace(/\.csv$/i, '').replace(/\s*\(\d+\)$/, '').replace(/ 20\d\d-\d\d-\d\d$/, '').trim();
  const generic = !base || isGenericName(fileName);
  return { type, name: !generic ? base : type === 'casa' ? `Casa, ${my(from)} – ${my(to)}` : `Viaggio di ${my(tripDates(g).from)}` };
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
  if (!cur) { groups.push({ id, ...auto, ...parsed, updatedAt: now }); return 'nuovo'; }
  if ((parsed.exportedAt || '') < (cur.exportedAt || '')) return 'invariato';
  const same = JSON.stringify([cur.members, cur.rows]) === JSON.stringify([parsed.members, parsed.rows]);
  const rename = !cur.edited && auto.name !== cur.name && !isGenericName(fileName);
  if (same && !rename) { cur.exportedAt = parsed.exportedAt; return 'invariato'; }
  Object.assign(cur, parsed, rename ? { name: auto.name } : {}, { updatedAt: now });
  return 'aggiornato';
}

// Unisce i gruppi di un backup: vince la versione modificata per ultima. L'id resta quello di questo dispositivo.
export function mergeGroups(mine, incoming) {
  const out = mine.slice();
  for (const g of incoming || []) {
    const i = out.findIndex((x) => x.id === g.id || sameGroup(x, g));
    if (i < 0) { out.push(g); continue; }
    const cur = out[i], newer = (g.updatedAt || '') > (cur.updatedAt || '');
    // Un nome scelto da te vale più di uno proposto dall'app, anche se è stato scritto prima.
    const named = !!g.edited === !!cur.edited ? (newer ? g : cur) : g.edited ? g : cur;
    out[i] = { ...(newer ? g : cur), id: cur.id, name: named.name, type: named.type, edited: named.edited };
  }
  return out;
}

// Categoria dell'app per una spesa di casa. La descrizione vince: su Splitwise la categoria è spesso "Generali".
export function homeCategory(row) {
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
  const active = groups.map((g) => ({ g, i: g.members.indexOf(me) })).filter(({ g, i }) => i >= 0 && g.type !== 'ignora');
  const each = (fn) => active.forEach(({ g, i }) => g.rows.forEach((row) => { if (row.currency === 'EUR' && row.net[i]) fn(g, row, share(row, i), row.net[i]); }));

  const settle = [];
  each((g, row, _s, net) => { if (row.payment && covered.has(row.date.slice(0, 7))) settle.push({ group: g, row, net }); });
  const left = settle.filter(({ group, row, net }) => {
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
    let t = inBank && s.paid > 0 ? find(-s.paid, row.date, 7, 10, spent) : null;
    let date = row.date;
    // La caparra persa si scrive alla fine, ma i soldi sono usciti all'inizio: la rettifica va sul mese del deposito.
    if (!t && s.paid > 0 && g.type === 'casa' && DEPOSIT.test(normText(row.desc))) {
      t = txs.find((x) => !links.has(x.id) && x.amount <= -s.paid && x.date <= row.date && DEPOSIT.test(normText(`${x.op} ${x.details}`)));
      if (t) date = t.date;
    }
    const category = t?.categorySource === 'manual' ? t.category : g.type === 'viaggio' ? 'Viaggi' : homeCategory(row);
    if (t) links.set(t.id, { role: 'spesa', group: g, row, category });
    items.push({ group: g, row, date, category, inBank, tx: t || null, rest: t ? r2(-t.amount - s.paid) : 0, ...s });
    if (inBank) adjust.push({ id: `sw|${g.id}|${items.length}`, virtual: true, date, amount: net, op: row.desc, details: g.name, category, categorySource: 'splitwise' });
  });
  const out = txs.map((t) => {
    const l = links.get(t.id);
    if (!l) return t;
    if (l.role === 'spesa') return t.category === l.category ? t : { ...t, category: l.category };
    return t.categorySource === 'manual' && t.category !== 'Rimborsi tra noi' ? t : { ...t, category: 'Trasferimenti interni' };
  });
  return { txs: [...out, ...adjust], links, items, open };
}

const BILLS = /ENERGIA|ELECTRIC|RISCALDAMENTO|HEAT|\bGAS\b|INTERNET|TELEFONO|ACQUA|WATER|RIFIUTI|TRASH|WIFI|ENEL|A2A/;
export const HOUSE_LINES = ['Affitto, condominio e Tari', 'Bollette, internet e telefono', 'Arredo e altro per la casa'];
const lineOf = (category, row) => (category === 'Affitto' ? HOUSE_LINES[0] : !row || BILLS.test(normText(`${row.desc} ${row.category}`)) ? HOUSE_LINES[1] : HOUSE_LINES[2]);

/**
 * Quanto hai speso davvero per casa e viaggi nel periodo: la tua quota delle spese divise più quello che hai
 * pagato solo tu (movimenti del conto non collegati a Splitwise).
 */
export function houseAndTrips(rec, from, to) {
  const inRange = (d) => (!from || d >= from) && (!to || d <= to);
  const items = rec.items.filter((x) => inRange(x.date));
  const bank = rec.txs.filter((t) => !t.virtual && !rec.links.has(t.id) && inRange(t.date));
  const lines = new Map(HOUSE_LINES.map((l) => [l, { name: l, split: 0, own: 0 }]));
  const months = new Set();
  let food = 0;
  const trips = new Map();
  const tripOf = (g) => { if (!trips.has(g.id)) trips.set(g.id, { group: g, ...tripDates(g), split: 0, own: 0, cost: 0 }); return trips.get(g.id); };
  const isHome = (c) => c === 'Affitto' || c === 'Casa e utenze';
  for (const x of items) {
    if (x.group.type === 'viaggio') { const t = tripOf(x.group); t.split += x.quota; t.own += x.rest; t.cost += x.row.cost; continue; }
    if (isHome(x.category)) { const l = lines.get(lineOf(x.category, x.row)); l.split += x.quota; l.own += x.rest; months.add(x.date.slice(0, 7)); }
    else if (x.category === 'Spesa alimentare' && !x.inBank) food += x.quota;
  }
  const groups = [...new Set(rec.items.map((x) => x.group))].filter((g) => g.type === 'viaggio').map((g) => ({ g, d: tripDates(g) }));
  let other = 0;
  const otherMonths = new Map();
  for (const t of bank) {
    if (isHome(t.category)) { lines.get(lineOf(t.category)).own -= t.amount; months.add(t.date.slice(0, 7)); }
    if (t.category === 'Viaggi') {
      const d = purchaseDate(t);
      const hit = groups.find((x) => days(x.d.from, d) >= -1 && days(x.d.to, d) <= 1);
      if (hit) tripOf(hit.g).own -= t.amount;
      else { other -= t.amount; otherMonths.set(d.slice(0, 7), (otherMonths.get(d.slice(0, 7)) || 0) - t.amount); }
    }
  }
  for (const t of rec.txs) if (t.category === 'Spesa alimentare' && inRange(t.date)) food -= t.amount;
  const house = [...lines.values()].map((l) => ({ ...l, total: l.split + l.own }));
  const list = [...trips.values()].map((t) => ({ ...t, total: t.split + t.own })).sort((a, b) => (a.from < b.from ? 1 : -1));
  return {
    house: { lines: house, total: house.reduce((a, l) => a + l.total, 0), months: months.size, food },
    trips: { list, other, otherMonths: [...otherMonths].sort((a, b) => (a[0] < b[0] ? 1 : -1)), total: list.reduce((a, t) => a + t.total, 0) + other },
  };
}
