// Sincronizzazione con una cartella di Google Drive: elenca i PDF della cartella e scarica quelli nuovi.
// Serve un "ID client OAuth" di un tuo progetto Google Cloud (vedi README): il token resta nel browser
// (IndexedDB, mai nel backup) e dura circa un'ora; i file vengono letti solo in lettura (scope drive.readonly).
import * as db from './db.js';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
// Lettura: solo lettura. Scrittura (salvare i PDF nelle cartelle giuste): accesso completo a Drive, chiesto
// quando tocchi "Salva su Drive" o quando Sincronizza deve riordinare i file. Con drive.file non si può scrivere nelle cartelle create da te.
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const SCOPE_WRITE = 'https://www.googleapis.com/auth/drive';
// Cartella nascosta dell'app nel Drive della persona: ci stanno i dati comuni ai suoi dispositivi, non i suoi documenti.
const SCOPE_APP = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';

let gisPromise;
function loadGis() {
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

let token = null; // { access_token, expiresAt, write, app, clientId, account }
export const hasValidToken = (write = false) => !!token && !!token.app && Date.now() < token.expiresAt - 60000 && (!write || token.write);

// Il permesso ancora valido, senza aprire finestre; null se va richiesto.
export async function currentToken(clientId) {
  if (!token) token = await db.getMeta('driveToken', null);
  return token?.clientId === clientId && hasValidToken() ? token.access_token : null;
}

export async function forgetToken() { token = null; await db.setMeta('driveToken', null); }

// Va chiamata da un tocco dell'utente: può aprire la finestra di Google. Il permesso già dato vale anche dopo aver
// riaperto l'app, finché non scade. hint = email dell'account già usato: Google non chiede quale scegliere.
export async function authorize(clientId, { write = false, hint = '' } = {}) {
  if (!token) token = await db.getMeta('driveToken', null);
  if (token?.clientId === clientId && hasValidToken(write)) return token.access_token;
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: `${write ? SCOPE_WRITE : SCOPE} ${SCOPE_APP}`,
      ...(hint ? { login_hint: hint } : {}),
      callback: (resp) => {
        if (resp.error) { reject(new Error(resp.error_description || resp.error)); return; }
        const granted = String(resp.scope || '').split(' ');
        if (write && !granted.includes(SCOPE_WRITE)) { reject(new Error('Serve il permesso di scrittura su Drive: riprova e spunta l\'accesso a Drive.')); return; }
        if (!granted.includes(SCOPE_APP)) { reject(new Error('Serve anche il permesso sui dati dell\'app in Drive: riprova e spunta tutte le voci.')); return; }
        token = { app: true, access_token: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000, write: granted.includes(SCOPE_WRITE), clientId };
        db.setMeta('driveToken', token).catch(() => {}).then(() => resolve(token.access_token));
      },
      error_callback: (err) => reject(new Error(err?.message || err?.type || 'Accesso Google annullato')),
    });
    client.requestAccessToken({ prompt: hint ? '' : 'select_account' });
  });
}

async function api(path, accessToken, asBuffer = false, init = {}) {
  const res = await fetch(`${path.startsWith('http') ? '' : API}${path}`, { ...init, headers: { Authorization: `Bearer ${accessToken}`, ...(init.headers || {}) } });
  if (res.status === 401) { await forgetToken(); throw new Error('Accesso Google scaduto: tocca di nuovo Sincronizza.'); }
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error?.message || msg; } catch { /* corpo non JSON */ }
    throw new Error(`Google Drive ha risposto: ${msg}`);
  }
  if (asBuffer === null) return null; // risposta vuota
  return asBuffer ? new Uint8Array(await res.arrayBuffer()) : res.json();
}

// Account che ha dato il permesso: { id, email }.
export async function account(accessToken) {
  if (token?.account && token.access_token === accessToken) return token.account;
  const { user } = await api('/about?fields=user(emailAddress,permissionId)', accessToken);
  const who = { id: user?.permissionId || '', email: user?.emailAddress || '' };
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
