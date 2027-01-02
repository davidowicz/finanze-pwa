// Registro degli accessi: dice a chi gestisce l'app a che punto è arrivata una persona e quali errori ha incontrato.
// Partono solo parole di un elenco chiuso, scritte qui: il passo, il codice dell'errore, la versione, telefono o computer, l'ora.
// Mai il testo di un errore (può contenere nomi di file, causali o importi), mai che banca è, mai quanti documenti.
// Un passo si scrive la prima volta, un errore una volta al giorno: non si vede quanto o quando una persona usa l'app.
// Le stesse parole stanno in approvazioni/Codice.gs, che rifiuta le altre.
import { APP_VERSION, APPROVAL_URL } from './config.js';
import { LOG_KEY as KEY, approval, call } from './approval.js';

const DAYS = 90, MAX = 60;
export const STEPS = { entra: 'Accesso approvato', drive: 'Google Drive collegato', cartella: 'Cartella dei documenti creata', banca: 'Banca scelta', documenti: 'Primo documento letto' };
export const CODES = { prima: 'già fatto prima del registro', chiusa: 'finestra di Google chiusa prima della fine', bloccata: 'il browser ha bloccato la finestra di Google', rifiutato: 'permesso non dato', caselle: 'caselle dei permessi non spuntate', 'altro-account': 'scelto un account diverso da quello approvato',
  rete: 'connessione caduta', servizio: 'il servizio delle richieste non rispondeva', pieno: 'troppe richieste in un giorno', accesso: 'Google non ha confermato l\'accesso', password: 'PDF protetto da password', sconosciuto: 'tipo di documento non riconosciuto', totali: 'i totali del documento non tornano', InvalidPDFException: 'file rovinato o che non è un PDF',
  'http-401': 'permesso di Google scaduto', 'http-403': 'Google ha negato il permesso (403)', 'http-404': 'file non trovato su Drive (404)', 'http-429': 'troppe richieste a Google (429)' };
export const AREAS = { accesso: 'Richiesta di accesso', collega: 'Collegamento a Drive', lettura: 'Lettura di un documento', salva: 'Salvataggio su Drive', coppia: 'Spese in coppia', app: 'Errore dell\'app' };

// on: true = si manda, false = non si scrive niente, assente = non ha ancora letto l'avviso (si scrive ma resta qui).
const read = () => { try { return { list: [], ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { list: [] }; } };
const write = (x) => { try { localStorage.setItem(KEY, JSON.stringify(x)); } catch { /* memoria piena: il registro non è indispensabile */ } };

export const logChoice = () => read().on;
export const logList = () => read().list;
export const canLog = () => !!APPROVAL_URL && !!approval();
export function allowLog(on) { write(on ? { ...read(), on } : { on, seen: read().seen, list: [] }); if (on) flush(); }

const device = () => (/Mobi|Android|iPhone|iPad/.test(navigator.userAgent) ? 'telefono' : 'computer');
const day = (t) => new Date(t).toDateString();
function add(e) {
  const x = read(), now = Date.now();
  if (!APPROVAL_URL || x.on === false || (!approval() && e.s !== 'accesso')) return; // i problemi della richiesta vengono prima della richiesta
  const list = x.list.filter((i) => now - i.t < DAYS * 86400000);
  if (list.some((i) => i.s === e.s && (i.c || '') === (e.c || '') && (!AREAS[e.s] || day(i.t) === day(now)))) return;
  write({ ...x, list: [...list, { t: now, v: APP_VERSION, d: device(), ...e }].slice(-MAX) });
  flush();
}

// done = { passo: fatto o no }, ricavato ogni volta dai dati dell'app. I passi già scritti si ricordano a parte: dopo 90 giorni non si ripetono.
export function logSteps(done) {
  if (!canLog()) return;
  const x = read(), seen = x.seen || [], first = !x.seen;
  const fresh = Object.keys(STEPS).filter((s) => done[s] && !seen.includes(s));
  if (x.on === false || (!fresh.length && !first)) return;
  write({ ...x, seen: [...seen, ...fresh] });
  // Chi usava già l'app quando il registro è nato: i passi ci sono, ma non si sa di quando sono.
  for (const s of fresh) add(first && x.on === undefined ? { s, c: 'prima' } : { s });
}

/** Il codice di un errore: mai il suo testo. */
export function errorCode(err) {
  if (/^[a-z-]{3,20}$/.test(err?.code || '')) return err.code; // dati da noi: chiusa, bloccata, caselle…
  if (Number(err?.status)) return `http-${Number(err.status)}`;
  if (err?.name === 'TypeError' && /fetch|network|load failed/i.test(err.message)) return 'rete';
  const name = /^[A-Za-z]{1,30}$/.test(err?.name || '') ? err.name : 'Error';
  const at = String(err?.stack || '').replace(String(err?.message || ''), '').match(/\/([\w.-]{1,24}\.m?js)(?:\?[^\s:]*)?:(\d{1,6})/);
  return at ? `${name}:${at[1]}:${at[2]}` : name;
}
export function logError(area, err) {
  const c = typeof err === 'string' ? err : errorCode(err);
  if (c === 'rete' && !navigator.onLine) return; // senza connessione non è un guasto
  add({ s: area, c });
}

let timer, sending = false;
function flush(ms = 1500) { clearTimeout(timer); timer = setTimeout(send, ms); }
async function send() {
  const x = read(), todo = x.list.filter((e) => !e.sent);
  if (sending || !x.on || !canLog() || !todo.length || !navigator.onLine) return;
  sending = true;
  try {
    const r = await call({ pass: approval().pass, log: todo.map(({ sent, ...e }) => e) });
    if (r.saved) { const now = read(), key = (e) => `${e.t}${e.s}${e.c || ''}`, ok = new Set(todo.map(key)); write({ ...now, list: now.list.map((e) => (ok.has(key(e)) ? { ...e, sent: true } : e)) }); }
  } catch { /* resta da mandare: si riprova alla prossima apertura */ } finally { sending = false; }
}
export function startLog() {
  // Errori che nessuno ha gestito. Quelli delle estensioni del browser non hanno un nostro file e non interessano.
  const ours = (err) => { const c = errorCode(err); if (/\.m?js:/.test(c)) logError('app', c); };
  window.addEventListener('error', (e) => { if (e.error) ours(e.error); });
  window.addEventListener('unhandledrejection', (e) => ours(e.reason));
  window.addEventListener('online', () => flush());
  flush();
}
