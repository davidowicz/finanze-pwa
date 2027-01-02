// Sincronizzazione con una cartella di Google Drive: elenca i PDF della cartella e scarica quelli nuovi.
// Serve un "ID client OAuth" di un tuo progetto Google Cloud (vedi README): il token resta nel browser
// (IndexedDB, mai nel backup) e dura circa un'ora.
import * as db from './db.js';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
// Tre livelli di permesso sui documenti:
// 0 (FILES) solo i file e le cartelle creati dall'app: è quello di chi comincia. Per Google non è un permesso sensibile, quindi
//   niente avviso "app non verificata" e niente verifica. L'app non vede i PDF messi a mano su Drive.
// 1 (READ) lettura di tutto Drive, 2 (ALL) anche scrittura: servono a chi mette i PDF a mano nella cartella e li fa riordinare.
export const FILES = 0, READ = 1, ALL = 2;
const SCOPES = ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/drive'];
// Cartella nascosta dell'app nel Drive della persona: ci stanno i dati comuni ai suoi dispositivi, non i suoi documenti.
const SCOPE_APP = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';

let gisPromise;
export function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = GIS_SRC; s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('Non riesco a caricare l\'accesso Google: sei online?')); };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

// Estrae l'ID da un link della cartella (https://drive.google.com/drive/folders/<id>) o accetta l'ID nudo.
export function folderIdFrom(input) {
  const s = String(input || '').trim();
  const m = s.match(/folders\/([A-Za-z0-9_-]{10,})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}

let token = null; // { access_token, expiresAt, level, app, clientId, account }
export const hasValidToken = (level = FILES) => !!token && !!token.app && Date.now() < token.expiresAt - 60000 && (token.level ?? (token.write ? ALL : READ)) >= level; // write: fino alla v30

// Errore dell'accesso, con un codice: chiusa, bloccata, rifiutato, caselle.
const authError = (code, text) => Object.assign(new Error(text), { code });
const WINDOW_ERRORS = { popup_closed: ['chiusa', 'la finestra di Google è stata chiusa prima di finire.'], popup_failed_to_open: ['bloccata', 'il browser ha bloccato la finestra di Google. Consenti i popup per questo sito e riprova.'] };

// Il permesso ancora valido, senza aprire finestre; null se va richiesto.
export async function currentToken(clientId) {
  if (!token) token = await db.getMeta('driveToken', null);
  return token?.clientId === clientId && hasValidToken() ? token.access_token : null;
}

export async function forgetToken() { token = null; await db.setMeta('driveToken', null); }

// Va chiamata da un tocco dell'utente: può aprire la finestra di Google. Il permesso già dato vale anche dopo aver
// riaperto l'app, finché non scade. hint = email dell'account già usato: Google non chiede quale scegliere.
export async function authorize(clientId, { level = FILES, hint = '' } = {}) {
  if (!token) token = await db.getMeta('driveToken', null);
  if (token?.clientId === clientId && hasValidToken(level)) return token.access_token;
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: `${SCOPES[level]} ${SCOPE_APP}`,
      ...(hint ? { login_hint: hint } : {}),
      callback: (resp) => {
        if (resp.error) { reject(resp.error === 'access_denied' ? authError('rifiutato', 'permesso non dato.') : new Error(resp.error_description || resp.error)); return; }
        // Google aggiunge i permessi già dati in passato: può essercene più di quanto chiesto. Le caselle si possono lasciare vuote.
        const granted = String(resp.scope || '').split(' ');
        const got = [ALL, READ, FILES].find((l) => granted.includes(SCOPES[l])) ?? -1;
        if (got < level || !granted.includes(SCOPE_APP)) { reject(authError('caselle', 'mancano dei permessi: riprova e spunta tutte le caselle.')); return; }
        token = { app: true, access_token: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000, level: got, clientId };
        db.setMeta('driveToken', token).catch(() => {}).then(() => resolve(token.access_token));
      },
      error_callback: (err) => reject(WINDOW_ERRORS[err?.type] ? authError(...WINDOW_ERRORS[err.type]) : new Error(err?.message || err?.type || 'Accesso Google annullato')),
    });
    client.requestAccessToken({ prompt: hint ? '' : 'select_account' });
  });
}

async function api(path, accessToken, asBuffer = false, init = {}) {
  const res = await fetch(`${path.startsWith('http') ? '' : API}${path}`, { ...init, headers: { Authorization: `Bearer ${accessToken}`, ...(init.headers || {}) } });
  if (res.status === 401) { await forgetToken(); throw Object.assign(new Error('Accesso Google scaduto: tocca di nuovo Sincronizza.'), { status: 401 }); }
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error?.message || msg; } catch { /* corpo non JSON */ }
    throw Object.assign(new Error(`Google Drive ha risposto: ${msg}`), { status: res.status });
  }
  if (asBuffer === null) return null; // risposta vuota
  return asBuffer ? new Uint8Array(await res.arrayBuffer()) : res.json();
}

// Account che ha dato il permesso: { id, email }.
export async function account(accessToken) {
  if (token?.account && token.access_token === accessToken) return token.account;
  const { user } = await api('/about?fields=user(emailAddress,permissionId,displayName)', accessToken);
  const who = { id: user?.permissionId || '', email: user?.emailAddress || '', name: user?.displayName || '' };
  if (token?.access_token === accessToken) { token.account = who; await db.setMeta('driveToken', token); }
  return who;
}

// ---------- Dati dell'app, compressi, nella cartella nascosta (appDataFolder) ----------
const STATE_FILE = 'finanze-dati.json.gz';
const pipe = (data, stream) => new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer();

// Se due dispositivi hanno creato il file nello stesso momento ce n'è più di uno: il primo è quello buono, gli altri si uniscono.
export async function readState(accessToken) {
  const r = await api(`/files?spaces=appDataFolder&q=${encodeURIComponent(`name = '${STATE_FILE}'`)}&orderBy=createdTime&fields=files(id,version)`, accessToken);
  const docs = [];
  for (const f of r.files || []) {
    const bytes = await api(`/files/${f.id}?alt=media`, accessToken, true);
    try { docs.push({ ...f, doc: JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('gzip')))) }); }
    catch { throw new Error('il file con i dati dell\'app non si legge. Non ho cambiato niente.'); }
  }
  return docs;
}

// Salva i dati. Restituisce false, senza scrivere, se nel frattempo li ha salvati un altro dispositivo.
export async function writeState(docs, doc, accessToken) {
  const body = new Blob([await pipe(JSON.stringify(doc), new CompressionStream('gzip'))], { type: 'application/gzip' });
  if (!docs.length) {
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify({ name: STATE_FILE, parents: ['appDataFolder'] })], { type: 'application/json' }));
    form.append('file', body);
    await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, accessToken, false, { method: 'POST', body: form });
    return true;
  }
  const [main, ...extra] = docs;
  if ((await api(`/files/${main.id}?fields=version`, accessToken)).version !== main.version) return false;
  await api(`${UPLOAD}/files/${main.id}?uploadType=media&fields=id`, accessToken, false, { method: 'PATCH', headers: { 'Content-Type': 'application/gzip' }, body });
  for (const f of extra) await api(`/files/${f.id}`, accessToken, null, { method: 'DELETE' });
  return true;
}

// ---------- File in comune tra due persone (couple.js) ----------
// Un solo file nel Drive di chi crea lo spazio, condiviso con l'altra persona e con nessun altro.
const COUPLE_FILE = 'Finanze, spese in coppia.json';
const asJson = (doc) => new Blob([JSON.stringify(doc)], { type: 'application/json' });
export async function createShared(folderId, doc, accessToken) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name: COUPLE_FILE, parents: [folderId], mimeType: 'application/json', writersCanShare: false })], { type: 'application/json' }));
  form.append('file', asJson(doc));
  return (await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, accessToken, false, { method: 'POST', body: form })).id;
}
// Senza mail di Google: parlerebbe di un file .json. L'invito è il link dell'app, lo manda la persona.
export const shareWith = (id, email, accessToken) => api(`/files/${encodeURIComponent(id)}/permissions?sendNotificationEmail=false&fields=id`, accessToken, false, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }) });
export async function readShared(id, accessToken) {
  const { version, trashed } = await api(`/files/${encodeURIComponent(id)}?fields=version,trashed`, accessToken);
  if (trashed) throw Object.assign(new Error('il file in comune è stato eliminato.'), { status: 404 });
  const doc = JSON.parse(new TextDecoder().decode(await api(`/files/${encodeURIComponent(id)}?alt=media`, accessToken, true)));
  if (doc?.app !== 'finanze-coppia') throw new Error('non è un file di spese in coppia.');
  return { version, doc };
}
// Restituisce false, senza scrivere, se nel frattempo ha salvato l'altra persona.
export async function writeShared(id, version, doc, accessToken) {
  if ((await api(`/files/${encodeURIComponent(id)}?fields=version`, accessToken)).version !== version) return false;
  await api(`${UPLOAD}/files/${encodeURIComponent(id)}?uploadType=media&fields=id`, accessToken, false, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: asJson(doc) });
  return true;
}
// Eliminato del tutto: nel cestino l'altra persona potrebbe ancora aprirlo, versioni precedenti comprese.
export const deleteShared = (id, accessToken) => api(`/files/${encodeURIComponent(id)}`, accessToken, null, { method: 'DELETE' });
// Chi esce toglie anche il proprio accesso al file.
export const quitShared = (id, person, accessToken) => api(`/files/${encodeURIComponent(id)}/permissions/${encodeURIComponent(person)}`, accessToken, null, { method: 'DELETE' });

// Chi dà all'app il permesso sui soli file dell'app non vede un file creato da un altro account finché non lo sceglie, una
// volta, nella finestra di Google (Picker). Chi ha dato l'accesso a tutto Drive non ne ha bisogno.
let pickerPromise;
export function loadPicker() {
  if (window.google?.picker) return Promise.resolve();
  pickerPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js'; s.async = true;
    s.onload = () => window.gapi.load('picker', { callback: resolve, onerror: () => reject(new Error('Non riesco ad aprire la finestra di Google.')) });
    s.onerror = () => { pickerPromise = null; reject(new Error('Non riesco ad aprire la finestra di Google: sei online?')); };
    document.head.appendChild(s);
  });
  return pickerPromise;
}
/** true se la persona ha scelto il file. */
export async function pickShared(id, { project, key }, accessToken) {
  await loadPicker();
  const P = window.google.picker;
  return new Promise((resolve) => {
    const view = new P.DocsView(P.ViewId.DOCS).setFileIds(id);
    const b = new P.PickerBuilder().setAppId(project).setOAuthToken(accessToken).setLocale('it').addView(view).setTitle('Tocca il file e poi Seleziona')
      .setCallback((r) => { if (r.action === P.Action.PICKED) resolve((r.docs || []).some((d) => d.id === id)); else if (r.action === P.Action.CANCEL) resolve(false); });
    if (key) b.setDeveloperKey(key);
    b.build().setVisible(true);
  });
}

// PDF della cartella e delle sue sottocartelle (fino a 3 livelli: es. finanze/estratti conto, finanze/investimenti/rendiconti titoli).
// Ogni file porta con sé la cartella in cui sta: parentId e path, relativo alla cartella principale.
export async function listPdfs(folderId, accessToken, path = []) {
  const files = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false and (mimeType = 'application/pdf' or mimeType = 'application/vnd.google-apps.folder')`);
    const r = await api(`/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,modifiedTime,size,md5Checksum)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${pageToken}` : ''}`, accessToken);
    for (const f of r.files || []) {
      if (f.mimeType === 'application/pdf') files.push({ ...f, parentId: folderId, path });
      else if (path.length < 3 && !/^_/.test(f.name)) files.push(...await listPdfs(f.id, accessToken, [...path, f.name])); // le cartelle che iniziano con _ (es. _da_eliminare) sono ignorate
    }
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return files;
}

// Export dei gruppi Splitwise: i CSV nella sottocartella "splitwise" della cartella principale.
export async function listSplitwise(rootId, accessToken) {
  const dir = (await children(rootId, accessToken, `mimeType = '${FOLDER}'`)).find((f) => f.name.trim().toLowerCase() === 'splitwise');
  return dir ? (await children(dir.id, accessToken, "name contains '.csv'")).filter((f) => /\.csv$/i.test(f.name)) : [];
}

export const downloadFile = (id, accessToken) => api(`/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, accessToken, true);

const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

async function children(parentId, accessToken, extra) {
  const query = encodeURIComponent(`${q(parentId)} in parents and trashed = false and ${extra}`);
  const r = await api(`/files?q=${query}&fields=files(id,name,size,mimeType,md5Checksum)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`, accessToken);
  return r.files || [];
}

// Restituisce l'ID della sottocartella (la crea se manca), percorrendo path: ['investimenti', 'rendiconti titoli'].
export async function ensureFolder(rootId, path, accessToken, cache = new Map()) {
  let id = rootId;
  for (let i = 0; i < path.length; i++) {
    const key = path.slice(0, i + 1).join('/');
    if (cache.has(key)) { id = cache.get(key); continue; }
    const found = (await children(id, accessToken, `mimeType = '${FOLDER}' and name = ${q(path[i])}`))[0];
    const next = found ? found.id : (await api('/files?fields=id&supportsAllDrives=true', accessToken, false, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: path[i], mimeType: FOLDER, parents: [id] }),
    })).id;
    cache.set(key, next);
    id = next;
  }
  return id;
}

// La cartella c'è ancora e l'app la vede? (può essere stata cancellata, o messa nel cestino)
export async function folderExists(id, accessToken) {
  const res = await fetch(`${API}/files/${encodeURIComponent(id)}?fields=trashed&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (res.status === 404) return false;
  return !res.ok || !(await res.json()).trashed; // con un errore diverso non si crea una cartella doppia
}

// File PDF già presenti in una cartella (nome e dimensione), per non caricare doppioni.
export const listFolderFiles = (folderId, accessToken) => children(folderId, accessToken, "mimeType = 'application/pdf'");

export const listFolders = (folderId, accessToken) => children(folderId, accessToken, `mimeType = '${FOLDER}'`);

export const folderName = async (id, accessToken) => (await api(`/files/${encodeURIComponent(id)}?fields=name&supportsAllDrives=true`, accessToken)).name;

// Sposta e/o rinomina un file già su Drive (stesso ID e stesso contenuto).
export function moveFile(id, { from, to, name }, accessToken) {
  const move = from !== to ? `&addParents=${encodeURIComponent(to)}&removeParents=${encodeURIComponent(from)}` : '';
  return api(`/files/${encodeURIComponent(id)}?fields=id,name,size,md5Checksum,modifiedTime&supportsAllDrives=true${move}`, accessToken, false, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  });
}

export async function uploadPdf(folderId, name, bytes, accessToken) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: [folderId], mimeType: 'application/pdf' })], { type: 'application/json' }));
  form.append('file', new Blob([bytes], { type: 'application/pdf' }));
  return api(`${UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,size,md5Checksum,modifiedTime`, accessToken, false, { method: 'POST', body: form });
}
