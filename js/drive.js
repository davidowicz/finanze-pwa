// Sincronizzazione con una cartella di Google Drive: elenca i PDF della cartella e scarica quelli nuovi.
// Serve un "ID client OAuth" di un tuo progetto Google Cloud (vedi README): il token resta nel browser
// e dura circa un'ora; i file vengono letti solo in lettura (scope drive.readonly).
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const API = 'https://www.googleapis.com/drive/v3';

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

let token = null; // { access_token, expiresAt }
export const hasValidToken = () => !!token && Date.now() < token.expiresAt - 60000;

// Va chiamata da un tocco dell'utente: può aprire la finestra di Google.
export async function authorize(clientId, { silent = false } = {}) {
  if (hasValidToken()) return token.access_token;
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error) { reject(new Error(resp.error_description || resp.error)); return; }
        token = { access_token: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
        resolve(token.access_token);
      },
      error_callback: (err) => reject(new Error(err?.message || err?.type || 'Accesso Google annullato')),
    });
    client.requestAccessToken({ prompt: silent ? 'none' : '' });
  });
}

async function api(path, accessToken, asBuffer = false) {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (res.status === 401) { token = null; throw new Error('Accesso Google scaduto: tocca di nuovo Sincronizza.'); }
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error?.message || msg; } catch { /* corpo non JSON */ }
    throw new Error(`Google Drive ha risposto: ${msg}`);
  }
  return asBuffer ? new Uint8Array(await res.arrayBuffer()) : res.json();
}

// PDF della cartella e delle sue sottocartelle (fino a 3 livelli: es. finanze/estratti conto, finanze/investimenti/rendiconti titoli).
export async function listPdfs(folderId, accessToken, depth = 0) {
  const files = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false and (mimeType = 'application/pdf' or mimeType = 'application/vnd.google-apps.folder')`);
    const r = await api(`/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,modifiedTime,size,md5Checksum)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${pageToken}` : ''}`, accessToken);
    for (const f of r.files || []) {
      if (f.mimeType === 'application/pdf') files.push(f);
      else if (depth < 3 && !/^_/.test(f.name)) files.push(...await listPdfs(f.id, accessToken, depth + 1)); // le cartelle che iniziano con _ (es. _da_eliminare) sono ignorate
    }
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return files;
}

export const downloadFile = (id, accessToken) => api(`/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, accessToken, true);
