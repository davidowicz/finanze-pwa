// Approvazione di chi entra per la prima volta: l'app chiede, chi la gestisce decide (script in approvazioni/, istruzioni nel README).
// Allo script arriva solo la firma di Google con email e nome (ID token), mai il permesso su Drive.
// Il controllo sta nel browser: chi modifica il codice lo salta, ma trova un'app vuota che lavora sul suo Drive.
import { APPROVAL_URL, CLIENT_ID } from './config.js';
import { loadGis } from './drive.js';

const KEY = 'finanze-approvazione'; // { email, pass, status }: resta su questo dispositivo
export const LOG_KEY = 'finanze-registro'; // vedi log.js: vale per l'account della richiesta, quindi si cancella con lei
const ERRORS = { pieno: 'Oggi sono arrivate troppe richieste. Riprova domani.', accesso: 'Google non ha confermato l\'accesso. Riprova.', riservato: 'Questo account non gestisce l\'app: il pannello non si apre.' };

export function approval() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } }
const keep = (a) => { if (a) localStorage.setItem(KEY, JSON.stringify(a)); else localStorage.removeItem(KEY); return a; };
export const forgetApproval = () => { localStorage.removeItem(LOG_KEY); return keep(null); };
export const needsApproval = () => !!APPROVAL_URL && approval()?.status !== 'ok';

export async function call(body) {
  let r;
  // Testo semplice e niente cookie: Apps Script non risponde alle richieste preliminari (CORS) del browser.
  try { r = await (await fetch(APPROVAL_URL, { method: 'POST', body: JSON.stringify(body), credentials: 'omit' })).json(); }
  catch { throw Object.assign(new Error('Non riesco a contattare il servizio delle richieste. Riprova tra poco.'), { code: 'servizio' }); }
  if (r.error) throw Object.assign(new Error(ERRORS[r.error] || 'Il servizio delle richieste ha un problema. Riprova tra poco.'), { code: ERRORS[r.error] ? r.error : 'servizio' });
  return r;
}

const send = async (credential) => { const r = await call({ credential }); return keep({ email: r.email, pass: r.pass, status: r.status }); };

// Com'è andata la richiesta. Se chi gestisce l'app l'ha cancellata si ricomincia.
export async function refreshApproval() {
  const a = approval();
  if (!a) return null;
  const { status } = await call({ pass: a.pass });
  return keep(status === 'sconosciuto' ? null : { ...a, status });
}

// ---------- Pannello di chi gestisce l'app ----------
// Il codice per aprirlo lo dà lo script, e solo all'account che lo ha installato: il controllo vero sta lì, non nell'app.
const PANEL_KEY = 'finanze-pannello';
export const panelPass = () => localStorage.getItem(PANEL_KEY);
export const closePanel = () => localStorage.removeItem(PANEL_KEY);
// account = email con cui questo dispositivo usa l'app: se è la stessa, da qui in poi anche lui ha un registro.
export const openPanel = (account) => async (credential) => {
  const r = await call({ credential, panel: true });
  localStorage.setItem(PANEL_KEY, r.pass);
  if (!approval() && account && account.toLowerCase() === r.email.toLowerCase()) keep({ email: r.email, pass: r.pass, status: r.status });
};
export async function panelData() {
  const r = await call({ pass: panelPass(), panel: true });
  if (!r.people) throw new Error('Lo script delle approvazioni non è aggiornato.');
  return r.people;
}

// Il pulsante "Accedi con Google" dentro box. onDone riceve la risposta, onError l'errore.
export async function accessButton(box, onDone, onError, deliver = send) {
  try {
    await loadGis();
    window.google.accounts.id.initialize({ client_id: CLIENT_ID, callback: ({ credential }) => deliver(credential).then(onDone, onError) });
    window.google.accounts.id.renderButton(box, { type: 'standard', theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', locale: 'it', width: Math.min(box.clientWidth || 300, 400) });
  } catch (err) { onError(err); }
}
