// Service worker: tiene in cache i file dell'app così funziona anche offline.
// I dati non passano di qui: stanno in IndexedDB.
const VERSION = 'finanze-v24';
importScripts('./js/expected.js'); // globalThis.FinanzeExpected
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css', './fonts/geist.woff2',
  './js/app.js', './js/ui.js', './js/db.js', './js/intesa.js', './js/intesa-pdf.js', './js/drive.js', './js/categories.js', './js/stats.js', './js/charts.js', './js/portfolio.js', './js/docnames.js', './js/payslip.js', './js/sorting.js', './js/tax.js', './js/compare.js', './js/splitwise.js', './js/md5.js', './js/expected.js', './js/periodic.js',
  './vendor/xlsx.full.min.js', './vendor/pdfjs/pdf.min.mjs', './vendor/pdfjs/pdf.worker.min.mjs', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Rete prima, cache come ripiego: un aggiornamento pubblicato arriva subito quando sei online. "no-cache" chiede
// conferma al server: altrimenti il browser riusa per 10 minuti i file già scaricati da GitHub Pages.
self.addEventListener('fetch', (e) => {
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
// dovrebbero essere usciti, tra quelli per cui l'avviso è acceso, e avvisa una volta per documento.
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
  const notified = new Set(meta.notified || []);
  const due = self.FinanzeExpected.expectedDocs(meta.issued).filter((d) => d.status !== 'prossimo' && meta.reminders?.[d.series] && !notified.has(d.key));
  const it = (iso) => iso.split('-').reverse().join('/');
  for (const d of due) {
    await self.registration.showNotification('Finanze: documento da scaricare', {
      body: `${d.label} al ${it(d.periodEnd)}: dovrebbe essere uscito (data stimata ${it(d.expectedOn)}). Cercalo nell'Archivio dell'app Intesa e caricalo qui.`, tag: d.key, icon: './icons/icon-192.png', badge: './icons/icon-192.png', data: { url: './#documenti' },
    });
    notified.add(d.key);
  }
  if (due.length) await writeMeta('notified', [...notified]);
}
self.addEventListener('periodicsync', (e) => { if (e.tag === 'documenti') e.waitUntil(checkDocuments()); });
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    const open = list.find((c) => c.url.includes(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow(e.notification.data?.url || './');
  }));
});
