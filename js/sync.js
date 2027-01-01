// Dati dell'app uguali su tutti i dispositivi. Qui c'è solo la logica (niente rete, niente schermate):
// da com'erano i dati all'ultima sincronizzazione (base), da questo dispositivo (L) e da Google Drive (R) ricava
// l'unione. Quello che è cambiato da una parte sola passa di là, cancellazioni comprese. Senza una base
// (prima volta su un dispositivo) non si cancella niente: si sommano le due parti.
import { sameGroup, mergeGroups } from './splitwise.js';
import './banks.js'; // definisce globalThis.FinanzeBanks (condiviso col service worker)

export const STATE_VERSION = 1;
const HISTORY = 300; // salvataggi precedenti ricordati nel file

// Testo uguale per contenuti uguali, qualunque sia l'ordine dei campi.
export function canon(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canon(x) ?? 'null').join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
const same = (a, b) => a === b || (a !== undefined && b !== undefined && canon(a) === canon(b));
const time = (x) => x?.updatedAt || x?.createdAt || '';
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------- Dall'archivio del dispositivo al file e ritorno ----------
const MAPS = ['portfolio', 'events', 'issued', 'payslips', 'statements', 'contracts', 'reminders', 'values', 'forecasts', 'couple'];
const MARKS = ['files', 'sorted', 'slips', 'events', 'dates', 'split']; // documenti di Drive già letti, per ID del file
export const META_KEYS = ['customCategories', ...MAPS, 'splitwise', 'ui', 'historyCutoff', 'drive'];
const byKey = (list, key) => Object.fromEntries((list || []).map((x) => [x[key], x]));

// Una categoria assegnata da una regola si ricalcola su ogni dispositivo: nel file vanno solo quelle scelte a mano.
function packTx(t) {
  const { category, categorySource, ...rest } = t;
  return categorySource === 'manual' ? { ...rest, category, categorySource } : rest;
}

export function pack({ tx, rules, phases, meta }) {
  const d = meta.drive || {}, sw = meta.splitwise || {};
  const data = {
    tx: Object.fromEntries(tx.map((t) => [t.id, packTx(t)])),
    rules: byKey(rules, 'id'), phases: byKey(phases, 'id'), categories: byKey(meta.customCategories, 'name'),
    groups: byKey(sw.groups, 'id'), marks: {}, settings: {},
  };
  for (const k of MAPS) data[k] = meta[k] || {};
  for (const m of MARKS) for (const [id, v] of Object.entries(d[m] || {})) data.marks[`${m}/${id}`] = v;
  const set = { ui: Object.keys(meta.ui || {}).length ? meta.ui : undefined, historyCutoff: meta.historyCutoff || undefined, folder: d.folder || undefined, access: d.access, sort: d.sort, lastSync: d.lastSync || undefined,
    me: sw.me || undefined, count: sw.groups?.length ? sw.count !== false : undefined };
  for (const [k, v] of Object.entries(set)) if (v !== undefined) data.settings[k] = v;
  return JSON.parse(JSON.stringify(data)); // copia, senza campi undefined
}

// Dati uniti → archivio. `local` è l'archivio attuale: servono le categorie automatiche e ciò che resta del dispositivo.
export function unpack(data, local) {
  const old = new Map(local.tx.map((t) => [t.id, t])), s = data.settings;
  const tx = Object.values(data.tx).map((t) => {
    if (t.categorySource === 'manual') return t;
    const o = old.get(t.id);
    return o && o.categorySource !== 'manual' ? { ...t, category: o.category ?? null, categorySource: o.categorySource || 'none' } : { ...t, category: null, categorySource: 'none' };
  });
  const drive = { clientId: '', ...(local.meta.drive || {}), folder: s.folder || '', lastSync: s.lastSync || null };
  for (const k of ['sort', 'access']) if (s[k] === undefined) delete drive[k]; else drive[k] = s[k];
  for (const m of MARKS) drive[m] = {};
  for (const [k, v] of Object.entries(data.marks)) { const i = k.indexOf('/'); if (drive[k.slice(0, i)]) drive[k.slice(0, i)][k.slice(i + 1)] = v; }
  const meta = { customCategories: Object.values(data.categories), splitwise: { me: s.me || '', count: s.count !== false, groups: Object.values(data.groups) }, ui: s.ui || {}, historyCutoff: s.historyCutoff || null, drive };
  for (const k of MAPS) meta[k] = data[k];
  return { tx, rules: Object.values(data.rules), phases: Object.values(data.phases), meta };
}

// ---------- Unione ----------
// Chiave per chiave. Con la stessa voce cambiata da entrambe le parti decide `both`; una modifica vince su una cancellazione.
function merge3(b, l, r, both) {
  const out = {};
  for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) {
    const B = b?.[k], L = l[k], R = r[k];
    let v;
    if (same(L, R)) v = L;
    else if (B !== undefined && same(L, B)) v = R;
    else if (B !== undefined && same(R, B)) v = L;
    else if (L === undefined || R === undefined) v = L ?? R;
    else v = both(L, R, B, k);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// Stessa voce modificata su due dispositivi: si tengono entrambe le modifiche se toccano campi diversi, altrimenti la più recente.
function newest(L, R, B) {
  const win = time(L) > time(R) ? L : R;
  if (!isMap(B)) return win;
  return merge3(B, L, R, (x, y, z, k) => win[k]);
}

// Una scelta fatta a mano non cede mai a una automatica; tra due scelte a mano vale l'ultima.
const CHOICE = ['category', 'categorySource', 'categorizedAt', 'note'];
function bestChoice(L, R) {
  const ml = L.categorySource === 'manual', mr = R.categorySource === 'manual';
  if (ml !== mr) return ml ? L : R;
  return (L.categorizedAt || '') > (R.categorizedAt || '') ? L : R;
}
function joinTx(keep, other) {
  const out = { ...other, ...keep }, from = bestChoice(other, keep);
  for (const k of CHOICE) { delete out[k]; if (from[k] !== undefined) out[k] = from[k]; }
  if (keep.investReviewed || other.investReviewed) out.investReviewed = true;
  return out;
}

// Lo stesso movimento arrivato da un PDF su un dispositivo e dall'Excel sull'altro ha due ID: resta quello già su Drive
// (stessa regola degli import: stesso conto, stesso importo, fonte diversa, date entro 4 giorni, un abbinamento solo).
function dropTwins(out, l, r) {
  const pool = new Map(), near = (a, b) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 86400000;
  const cents = (t) => `${globalThis.FinanzeBanks.accountKey(t)}|${Math.round(t.amount * 100)}`;
  for (const [id, t] of Object.entries(out)) if (!l[id] && r[id]) pool.set(cents(t), [...(pool.get(cents(t)) || []), t]);
  for (const [id, t] of Object.entries(out)) {
    if (!l[id] || r[id]) continue;
    const list = pool.get(cents(t)) || [];
    const twin = list.filter((x) => x.source !== t.source && near(x, t) <= 4).sort((a, b) => near(a, t) - near(b, t) || (a.id < b.id ? -1 : 1))[0];
    if (!twin) continue;
    list.splice(list.indexOf(twin), 1);
    const { id: _i, date: _d, source: _s, op: _o, details: _t, ...extra } = t;
    out[twin.id] = { ...joinTx(twin, extra), id: twin.id };
    delete out[id];
  }
  return out;
}

// Regole o fasi identiche create su due dispositivi: ne resta una.
function dropCopies(map, fields) {
  const seen = new Map();
  for (const id of Object.keys(map).sort()) {
    const k = canon(fields.map((f) => map[id][f] ?? null));
    if (seen.has(k)) delete map[id]; else seen.set(k, id);
  }
  return map;
}

// Ogni dispositivo dà un suo ID ai gruppi Splitwise: si usa quello già su Drive.
function alignGroups(l, r, b) {
  const ids = new Map(), groups = {};
  for (const [id, g] of Object.entries(l.groups)) {
    const twin = r.groups[id] || b?.groups[id] ? null : Object.values(r.groups).find((x) => !l.groups[x.id] && ![...ids.values()].includes(x.id) && sameGroup(g, x));
    if (twin) ids.set(id, twin.id);
    groups[twin ? twin.id : id] = twin ? { ...g, id: twin.id } : g;
  }
  if (!ids.size) return l;
  const marks = Object.fromEntries(Object.entries(l.marks).map(([k, v]) => [k, v?.group && ids.has(v.group) ? { ...v, group: ids.get(v.group) } : v]));
  return { ...l, groups, marks };
}
function joinGroup(L, R, B) {
  const win = mergeGroups([R], [L])[0];
  if (!B) return win;
  const out = merge3(B, L, R, (x, y, z, k) => win[k]);
  const trips = [L, R, B].map((g) => (g.trips || []).every((t) => t.id) ? byKey(g.trips, 'id') : null);
  if (out.trips && trips.every(Boolean)) out.trips = Object.values(merge3(trips[2], trips[0], trips[1], (x, y, z) => merge3(z, x, y, (m, n, o, k) => (time(L) > time(R) ? x : y)[k])));
  return out;
}

const isOn = (x) => x === true || !!x?.on;
const SETTINGS = { ui: newest, historyCutoff: (l, r) => (l > r ? l : r), lastSync: (l, r) => (l > r ? l : r) };
// Dati letti dai documenti, senza data di modifica: vale la lettura più ricca.
const richer = (l, r) => (canon(l).length > canon(r).length ? l : r);
const BOTH = {
  tx: (l, r) => joinTx(r, l), rules: newest, phases: newest, contracts: newest, values: newest, couple: newest, forecasts: (l, r) => (time(l) > time(r) ? l : r), groups: joinGroup, categories: (l, r) => r,
  reminders: (l, r) => (isOn(r) || !isOn(l) ? r : l), marks: () => undefined, // letture diverse dello stesso file: si rilegge
  settings: (l, r, b, k) => (SETTINGS[k] ? SETTINGS[k](l, r, b) : r),
};

/** @returns dati uniti. base = null se è la prima volta o se la base non è affidabile (vedi trustedBase). */
export function merge(base, local, remote) {
  const empty = pack({ tx: [], rules: [], phases: [], meta: {} });
  const r = { ...empty, ...remote }, b = base ? { ...empty, ...base } : null, l = alignGroups(local, r, b);
  const out = {};
  // Parti che questa versione non conosce (scritte da una più nuova) restano com'erano.
  for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) out[k] = l[k] === undefined ? r[k] : merge3(b?.[k], l[k], r[k], BOTH[k] || richer);
  // I movimenti non si cancellano dall'app: se mancano da una parte sola, tornano.
  for (const side of [r.tx, l.tx]) for (const [id, t] of Object.entries(side)) if (!out.tx[id]) out.tx[id] = t;
  dropTwins(out.tx, l.tx, r.tx);
  dropCopies(out.rules, ['pattern', 'category']);
  dropCopies(out.phases, ['name', 'start', 'end']);
  // Una categoria tolta di qua ma appena usata di là resta.
  for (const x of [...Object.values(out.tx), ...Object.values(out.rules)]) {
    const c = x.category;
    if (c && !out.categories[c]) { const known = l.categories[c] || r.categories[c] || b?.categories[c]; if (known) out.categories[c] = known; }
  }
  return out;
}

// La base vale solo se il file su Drive discende da quello che questo dispositivo ha salvato per ultimo. Se due
// dispositivi hanno salvato nello stesso istante, o il file è stato cancellato, si torna a sommare senza cancellare.
export const trustedBase = (base, remote) => (base && remote && (remote.rev === base.rev || (remote.history || []).includes(base.rev)) ? base.data : null);

export const wrap = (data, prev, rev, now) => ({ app: 'finanze-pwa', version: STATE_VERSION, rev, history: [].concat(...[prev || []].flat().map((p) => [...(p.history || []), p.rev])).slice(-HISTORY), savedAt: now, data });
