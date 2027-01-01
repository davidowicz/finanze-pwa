// Approvazione dei nuovi utenti (Google Apps Script, nell'account di chi gestisce l'app). Istruzioni nel README.
// L'app manda la firma di Google su chi sta entrando (ID token: dice chi sei, non dà accesso a niente) e riceve
// "attesa", "ok" o "no". Alla prima richiesta arriva una mail con il link per decidere.
// Gli indirizzi stanno nelle proprietà di questo script, mai nel repository.
const CLIENT_ID = '343378686098-h6pm5qoujhgm9s6t1j61a62748vvnp9p.apps.googleusercontent.com';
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
  return r ? page(r, e.parameter) : html('<p>Questo link non è più valido.</p>');
}
function decide(p) {
  const r = allowed(p);
  if (!r) return html('<p>Questo link non è più valido.</p>');
  if (p.azione === 'cancella') { store().deleteProperty('u:' + p.id); return html('<p>Ho cancellato ' + esc(r.email) + '. Se riprova, ti arriva una richiesta nuova.</p>'); }
  if (p.azione === 'ok' || p.azione === 'no') { r.status = p.azione; write(p.id, r); }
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
