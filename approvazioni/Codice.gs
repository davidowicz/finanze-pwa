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
    if (body.panel && body.credential) return json(ask(String(body.credential), true));
    if (body.panel) return json(panel(String(body.pass)));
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
const PASSI = ['entra', 'drive', 'cartella', 'banca', 'documenti'];
const AREE = ['accesso', 'collega', 'lettura', 'salva', 'coppia', 'app'];
const readLog = (id) => JSON.parse(store().getProperty('l:' + id) || '[]');
const recent = (list) => list.filter((e) => Date.now() - e.t < GIORNI_REGISTRO * 86400000);

function valid(e) {
  if (!e || typeof e !== 'object' || typeof e.s !== 'string' || typeof e.t !== 'number' || e.t > Date.now() + 600000) return null;
  const c = typeof e.c === 'string' ? e.c : '';
  if (PASSI.includes(e.s) ? c && c !== 'prima' : !AREE.includes(e.s) || !/^[\w.:-]{1,70}$/.test(c)) return null;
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
    const keep = recent(all).sort((a, b) => a.t - b.t), steps = keep.filter((e) => PASSI.includes(e.s)).slice(-20), errors = keep.filter((e) => AREE.includes(e.s)).slice(-40);
    store().setProperty('l:' + id, JSON.stringify(steps.concat(errors)));
  } finally { lock.releaseLock(); }
  return { saved: true };
}

// Toglie a tutti le righe scadute: gira quando si apre il pannello.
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

// Il pannello dell'app: le persone e i loro registri, solo per l'account che ha installato lo script. I codici delle altre persone non escono.
const isOwner = (email) => String(email).toLowerCase() === Session.getEffectiveUser().getEmail().toLowerCase();
function panel(pass) {
  const r = read(pass.split('.')[0]);
  if (!r || r.pass !== pass || !isOwner(r.email)) return { error: 'riservato' };
  tidy();
  const all = store().getProperties();
  return { people: Object.keys(all).filter((k) => k.indexOf('u:') === 0).map((k) => {
    const p = JSON.parse(all[k]);
    return { email: p.email, status: p.status, at: p.at, decided: p.decided, log: JSON.parse(all['l:' + k.slice(2)] || '[]') };
  }) };
}

function ask(credential, ownerOnly) {
  const who = verify(credential);
  if (!who) return { error: 'accesso' };
  if (ownerOnly && !isOwner(who.email)) return { error: 'riservato' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const old = read(who.sub);
    if (old) return { status: old.status, pass: old.pass, email: who.email };
    const r = { email: who.email, status: 'attesa', pass: who.sub + '.' + secret(), key: secret(), at: new Date().toISOString() };
    const owner = Session.getEffectiveUser().getEmail();
    if (isOwner(who.email)) r.status = 'ok';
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
    (r.status === 'ok' ? '' : button('ok', 'Approva', 'background:#1c6b4f;color:#fff')) + (r.status === 'no' ? '' : button('no', r.status === 'ok' ? 'Togli l\'approvazione' : 'Rifiuta', '')) + button('cancella', 'Cancella i suoi dati', '') + '</form>');
}
function html(body) {
  return HtmlService.createHtmlOutput('<style>body{font:17px/1.5 system-ui,sans-serif;max-width:480px;margin:32px auto;padding:0 20px}button{display:block;width:100%;font:inherit;padding:14px;margin:12px 0;border:1px solid #bbb;border-radius:12px;background:#fff}</style>' + body)
    .setTitle('Finanze, richieste di accesso').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
