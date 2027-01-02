// Approvazione dei nuovi utenti (Google Apps Script, nell'account di chi gestisce l'app). Istruzioni nel README.
// L'app manda la firma di Google su chi sta entrando (ID token: dice chi sei, non dà accesso a niente) e riceve
// "attesa", "ok" o "no". Alla prima richiesta arriva una mail con il link per decidere.
// Gli indirizzi stanno nelle proprietà di questo script, mai nel repository.
const CLIENT_ID = '343378686098-h6pm5qoujhgm9s6t1j61a62748vvnp9p.apps.googleusercontent.com';
const GIORNI_REGISTRO = 90;
const MAX_AL_GIORNO = 20; // richieste nuove: oltre, si aspetta il giorno dopo e la casella non si riempie

const store = () => PropertiesService.getScriptProperties();
const read = (id) => JSON.parse(store().getProperty('u:' + id) || 'null');
const write = (id, r) => store().setProperty('u:' + id, JSON.stringify(r));
const secret = () => (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const json = (o) => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);

function doPost(e) {
  if (e.parameter.azione) return decide(e.parameter);
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json({ error: 'richiesta' }); }
  try {
    if (body.pass && body.log) return json(record(String(body.pass), body.log));
    if (body.pass) return json(check(String(body.pass)));
    if (body.credential) return json(ask(String(body.credential)));
  } catch (err) { console.error(err); return json({ error: 'servizio' }); }
  return json({ error: 'richiesta' });
}

// Chi aspetta torna con il codice ricevuto alla richiesta, senza rifare l'accesso.
function check(pass) {
  const id = pass.split('.')[0], r = read(id);
  return r && r.pass === pass ? { status: r.status } : { status: 'sconosciuto' };
}

// ---------- Registro degli accessi ----------
// Le stesse parole di js/log.js: tutto il resto si scarta, così qui non può finire testo scritto da qualcuno.
const PASSI = { entra: 'Ha visto che l\'accesso è approvato', drive: 'Ha collegato Google Drive', cartella: 'Cartella dei documenti creata', banca: 'Ha scelto la banca', documenti: 'L\'app ha letto il primo documento' };
const AREE = { accesso: 'Richiesta di accesso', collega: 'Collegamento a Drive', lettura: 'Lettura di un documento', salva: 'Salvataggio su Drive', coppia: 'Spese in coppia', app: 'Errore dell\'app' };
const CODICI = { chiusa: 'finestra di Google chiusa prima della fine', bloccata: 'il browser ha bloccato la finestra di Google', rifiutato: 'permesso non dato', caselle: 'caselle dei permessi non spuntate', 'altro-account': 'scelto un account diverso da quello approvato',
  rete: 'connessione caduta', servizio: 'questo script non rispondeva', pieno: 'troppe richieste in un giorno', accesso: 'Google non ha confermato l\'accesso', password: 'PDF protetto da password', sconosciuto: 'tipo di documento non riconosciuto', totali: 'i totali del documento non tornano', InvalidPDFException: 'file rovinato o che non è un PDF',
  'http-401': 'permesso di Google scaduto', 'http-403': 'Google ha negato il permesso (403)', 'http-404': 'file non trovato su Drive (404)', 'http-429': 'troppe richieste a Google (429)' };
const readLog = (id) => JSON.parse(store().getProperty('l:' + id) || '[]');
const recent = (list) => list.filter((e) => Date.now() - e.t < GIORNI_REGISTRO * 86400000);

function valid(e) {
  if (!e || typeof e !== 'object' || typeof e.s !== 'string' || typeof e.t !== 'number' || e.t > Date.now() + 600000) return null;
  const known = (map, k) => Object.prototype.hasOwnProperty.call(map, k);
  const c = typeof e.c === 'string' ? e.c : '';
  if (known(PASSI, e.s) ? c && c !== 'prima' : !known(AREE, e.s) || !/^[\w.:-]{1,70}$/.test(c)) return null;
  const r = { t: Math.round(e.t), s: e.s, v: Number(e.v) || 0, d: e.d === 'telefono' ? 'telefono' : 'computer' };
  if (c) r.c = c;
  return r;
}

function record(pass, log) {
  if (check(pass).status === 'sconosciuto') return { error: 'sconosciuto' };
  const id = pass.split('.')[0], lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (!read(id)) return { error: 'sconosciuto' };
    const all = readLog(id), key = (e) => e.t + e.s + (e.c || '');
    const seen = {};
    all.forEach((e) => { seen[key(e)] = true; });
    (Array.isArray(log) ? log : []).slice(-60).map(valid).forEach((e) => { if (e && !seen[key(e)]) { seen[key(e)] = true; all.push(e); } });
    // Una proprietà tiene 9 KB: degli errori restano gli ultimi, i passi restano tutti.
    const keep = recent(all).sort((a, b) => a.t - b.t), steps = keep.filter((e) => PASSI[e.s]).slice(-20), errors = keep.filter((e) => AREE[e.s]).slice(-40);
    store().setProperty('l:' + id, JSON.stringify(steps.concat(errors)));
  } finally { lock.releaseLock(); }
  return { saved: true };
}

// Toglie a tutti le righe scadute: gira quando si apre la pagina.
function tidy() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    store().getKeys().filter((k) => k.indexOf('l:') === 0).forEach((k) => {
      const all = JSON.parse(store().getProperty(k)), keep = recent(all);
      if (!keep.length) store().deleteProperty(k); else if (keep.length < all.length) store().setProperty(k, JSON.stringify(keep));
    });
  } finally { lock.releaseLock(); }
}

const when = (t) => Utilities.formatDate(new Date(t), 'Europe/Rome', 'dd/MM/yyyy HH:mm');
function journal(r, id) {
  const all = readLog(id), line = (name, sub) => '<li><b>' + esc(name) + '</b><br><small>' + esc(sub) + '</small></li>';
  const from = (e) => when(e.t) + ', ' + e.d + ', versione ' + e.v;
  const steps = all.filter((e) => PASSI[e.s]), errors = all.filter((e) => AREE[e.s]).reverse();
  const next = Object.keys(PASSI).filter((s) => !steps.some((e) => e.s === s));
  return '<h3>A che punto è</h3><ul>' + line('Ha chiesto di entrare', when(r.at)) + (r.decided ? line(r.status === 'no' ? 'Hai rifiutato' : 'Hai approvato', when(r.decided)) : '') +
    steps.map((e) => line(PASSI[e.s], e.c === 'prima' ? 'già fatto prima del registro, visto il ' + from(e) : from(e))).join('') + '</ul>' +
    (steps.length ? (next.length ? '<p>Non risulta ancora: ' + esc(next.map((s) => PASSI[s]).join('; ')) + '.</p>' : '<p>Ha completato tutti i passi.</p>')
      : '<p>Dalla sua app non è ancora arrivato niente. Manda qualcosa dalla versione 42 in poi, dopo che ha letto l\'avviso e se non l\'ha spento.</p>') +
    '<h3>Errori</h3>' + (errors.length ? '<ul>' + errors.map((e) => line(AREE[e.s] + ': ' + (CODICI[e.c] || e.c), from(e))).join('') + '</ul>' : '<p>Nessuno.</p>');
}
// Il link di una persona lo ha solo chi gestisce l'app, quindi da lì si vedono anche le altre.
function others(id) {
  const url = ScriptApp.getService().getUrl();
  const list = store().getKeys().filter((k) => k.indexOf('u:') === 0 && k !== 'u:' + id).map((k) => ({ id: k.slice(2), r: read(k.slice(2)) })).sort((a, b) => (a.r.at < b.r.at ? 1 : -1));
  return list.length ? '<h3>Le altre persone</h3><ul>' + list.map((x) => '<li><a target="_top" href="' + esc(url + '?id=' + x.id + '&k=' + x.r.key) + '">' + esc(x.r.email) + '</a><br><small>' + esc(TEXT[x.r.status]) + '</small></li>').join('') + '</ul>' : '';
}

function ask(credential) {
  const who = verify(credential);
  if (!who) return { error: 'accesso' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const old = read(who.sub);
    if (old) return { status: old.status, pass: old.pass, email: who.email };
    const r = { email: who.email, status: 'attesa', pass: who.sub + '.' + secret(), key: secret(), at: new Date().toISOString() };
    const owner = Session.getEffectiveUser().getEmail();
    if (who.email.toLowerCase() === owner.toLowerCase()) r.status = 'ok';
    else {
      const day = Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd'), [d, n] = (store().getProperty('conto') || '').split('|');
      const count = d === day ? Number(n) : 0;
      if (count >= MAX_AL_GIORNO) return { error: 'pieno' };
      // Prima la mail: se non parte, la richiesta non resta appesa.
      const url = ScriptApp.getService().getUrl() + '?id=' + who.sub + '&k=' + r.key;
      MailApp.sendEmail({ to: owner, subject: 'Finanze: ' + who.email + ' chiede di entrare', name: 'Finanze',
        body: who.email + ' (' + who.name + ') chiede di usare l\'app. Apri il link per approvare o rifiutare: ' + url + '\n\nLo stesso link serve anche dopo, per cambiare idea.',
        htmlBody: '<p><b>' + esc(who.email) + '</b> (' + esc(who.name) + ') chiede di usare l\'app.</p><p><a href="' + esc(url) + '">Approva o rifiuta</a></p><p>Lo stesso link serve anche dopo, per cambiare idea.</p>' });
      store().setProperty('conto', day + '|' + (count + 1));
    }
    write(who.sub, r);
    return { status: r.status, pass: r.pass, email: who.email };
  } finally { lock.releaseLock(); }
}

// Google controlla la firma e la scadenza; qui si controlla che il token sia stato dato proprio a questa app.
function verify(credential) {
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo', { method: 'post', payload: { id_token: credential }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  const t = JSON.parse(res.getContentText());
  const good = t.aud === CLIENT_ID && /^(https:\/\/)?accounts\.google\.com$/.test(t.iss) && Number(t.exp) * 1000 > Date.now() && String(t.email_verified) === 'true' && /^\d+$/.test(t.sub);
  return good ? { sub: t.sub, email: t.email, name: t.name || 'senza nome' } : null;
}

// ---------- Pagina per decidere ----------
// Il link della mail mostra solo la pagina: decide il pulsante, così un programma che apre i link non approva nessuno.
const allowed = (p) => { const r = /^\d+$/.test(p.id || '') ? read(p.id) : null; return r && p.k && r.key === p.k ? r : null; };
const TEXT = { attesa: 'Aspetta la tua risposta.', ok: 'Approvato: può entrare.', no: 'Rifiutato: non può entrare.' };

function doGet(e) {
  const r = allowed(e.parameter);
  if (r) tidy();
  return r ? page(r, e.parameter) : html('<p>Questo link non è più valido.</p>');
}
function decide(p) {
  const r = allowed(p);
  if (!r) return html('<p>Questo link non è più valido.</p>');
  if (p.azione === 'cancella') { store().deleteProperty('u:' + p.id); store().deleteProperty('l:' + p.id); return html('<p>Ho cancellato ' + esc(r.email) + '. Se riprova, ti arriva una richiesta nuova.</p>'); }
  if (p.azione === 'ok' || p.azione === 'no') { r.status = p.azione; r.decided = new Date().toISOString(); write(p.id, r); }
  return page(r, p);
}
function page(r, p) {
  const button = (a, name, style) => '<button name="azione" value="' + a + '" style="' + style + '">' + name + '</button>';
  return html('<h2>' + esc(r.email) + '</h2><p>' + TEXT[r.status] + (r.status === 'ok' ? ' Avvisa tu questa persona: le basta riaprire l\'app.' : '') + '</p>' +
    '<form method="post" target="_top" action="' + esc(ScriptApp.getService().getUrl()) + '"><input type="hidden" name="id" value="' + esc(p.id) + '"><input type="hidden" name="k" value="' + esc(p.k) + '">' +
    (r.status === 'ok' ? '' : button('ok', 'Approva', 'background:#1c6b4f;color:#fff')) + (r.status === 'no' ? '' : button('no', r.status === 'ok' ? 'Togli l\'approvazione' : 'Rifiuta', '')) + button('cancella', 'Cancella i suoi dati', '') + '</form>' + journal(r, p.id) + others(p.id));
}
function html(body) {
  return HtmlService.createHtmlOutput('<style>body{font:17px/1.5 system-ui,sans-serif;max-width:480px;margin:32px auto;padding:0 20px}button{display:block;width:100%;font:inherit;padding:14px;margin:12px 0;border:1px solid #bbb;border-radius:12px;background:#fff}ul{padding:0;list-style:none}li{padding:10px 0;border-top:1px solid #ddd}small{color:#555}</style>' + body)
    .setTitle('Finanze, richieste di accesso').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
