// Service worker: tiene in cache i file dell'app così funziona anche offline.
// I dati non passano di qui: stanno in IndexedDB.
const VERSION = 'finanze-v46'; // insieme ad APP_VERSION in js/config.js
importScripts('./js/expected.js', './js/banks.js'); // globalThis.FinanzeExpected e FinanzeBanks
const FILES = [
  './', './index.html', './privacy.html', './manifest.webmanifest', './css/app.css', './fonts/geist.woff2',
  './js/app.js', './js/ui.js', './js/hidden.js', './js/db.js', './js/sync.js', './js/config.js', './js/banks.js', './js/intesa.js', './js/intesa-pdf.js', './js/drive.js', './js/categories.js', './js/stats.js', './js/charts.js', './js/portfolio.js', './js/networth.js', './js/docnames.js', './js/payslip.js', './js/sorting.js', './js/tax.js', './js/compare.js', './js/splitwise.js', './js/couple.js', './js/approval.js', './js/log.js', './js/md5.js', './js/expected.js', './js/periodic.js', './js/recurring.js',
  './vendor/xlsx.full.min.js', './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== SHARED).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Tasto "Condividi" di un'altra app (share_target nel manifest): i file aspettano qui finché la pagina li legge (takeShared in app.js).
const SHARED = 'finanze-condivisi';
async function keepShared(request) {
  const box = await caches.open(SHARED);
  let i = 0;
  for (const f of (await request.formData()).getAll('documenti')) await box.put(`./condiviso/${Date.now()}-${i++}`, new Response(f, { headers: { 'X-Nome': encodeURIComponent(f.name) } }));
  return Response.redirect('./#documenti', 303);
}

// Rete prima, cache come ripiego: un aggiornamento pubblicato arriva subito quando sei online. "no-cache" chiede
// conferma al server: altrimenti il browser riusa per 10 minuti i file già scaricati da GitHub Pages.
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'POST' && new URL(e.request.url).pathname.endsWith('/condividi')) { e.respondWith(keepShared(e.request)); return; }
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        // Anche la pagina deve richiederli ogni volta, senza la sua cache in memoria.
        const headers = new Headers(res.headers);
        headers.set('Cache-Control', 'no-cache');
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))),
  );
});

// Controllo in background (Chrome su Android, app installata): circa una volta al giorno guarda quali documenti
// dovrebbero essere usciti, tra quelli per cui l'avviso è acceso, e avvisa nel giorno scelto (una volta, o più se hai chiesto di ripetere).
function readMeta(keys) {
  return new Promise((resolve) => {
    const req = indexedDB.open('finanze');
    req.onupgradeneeded = () => req.transaction.abort(); // nessun archivio ancora: non crearne uno vuoto
    req.onerror = () => resolve({});
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) { resolve({}); return; }
      const store = db.transaction('meta').objectStore('meta');
      const out = {};
      let left = keys.length;
      for (const k of keys) {
        const g = store.get(k);
        g.onsuccess = () => { out[k] = g.result; if (--left === 0) resolve(out); };
        g.onerror = () => { if (--left === 0) resolve(out); };
      }
    };
  });
}
function writeMeta(key, value) {
  return new Promise((resolve) => {
    const req = indexedDB.open('finanze');
    req.onupgradeneeded = () => req.transaction.abort();
    req.onerror = () => resolve();
    req.onsuccess = () => { const tx = req.result.transaction('meta', 'readwrite'); tx.objectStore('meta').put(value, key); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); };
  });
}
async function checkDocuments() {
  const meta = await readMeta(['issued', 'reminders', 'notified']);
  const today = new Date().toISOString().slice(0, 10);
  const { due, sent } = self.FinanzeExpected.toNotify(meta.issued, meta.reminders, meta.notified, today);
  const it = (iso) => iso.split('-').reverse().join('/');
  for (const d of due) {
    const early = d.status === 'prossimo';
    await self.registration.showNotification(early ? 'Finanze: documento in arrivo' : 'Finanze: documento da scaricare', {
      body: early ? `${d.label} al ${it(d.periodEnd)}: uscita presunta ${it(d.expectedOn)}.`
        : `${d.label} al ${it(d.periodEnd)}: dovrebbe essere uscito (data stimata ${it(d.expectedOn)}). Cercalo ${self.FinanzeBanks.bankOf(d).where} e caricalo qui.`, tag: d.key, icon: './icons/icon-192.png', badge: './icons/icon-192.png', data: { url: './#documenti' },
    });
    sent[d.key] = today;
  }
  if (due.length) await writeMeta('notified', sent);
}
self.addEventListener('periodicsync', (e) => { if (e.tag === 'documenti') e.waitUntil(checkDocuments()); });
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    const open = list.find((c) => c.url.includes(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow(e.notification.data?.url || './');
  }));
});
