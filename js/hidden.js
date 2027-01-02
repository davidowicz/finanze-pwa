// Importi nascosti con l'occhio. La scelta vale per questo dispositivo: sta in localStorage, non tra i dati
// sincronizzati, e si legge subito, prima che venga disegnato qualcosa.
// Due livelli: euro() in charts.js scrive al posto della cifra la percentuale rispetto al totale di riferimento della
// pagina (setWhole), o i pallini se non ce n'è uno; hush() toglie gli importi dai testi liberi
// (causali della banca, nomi dei file, note) e passa su tutto quello che si disegna con h(). Le percentuali restano.
const KEY = 'finanze-importi-nascosti';
export const DOTS = '••••';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
let hidden = read(), whole = null;
export const isHidden = () => hidden;
export function setHidden(on) {
  hidden = on;
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* senza archivio vale finché l'app è aperta */ }
}
// Il 100%: un totale che si può dire a parole, per esempio quanto hai guadagnato nel periodo. Con zero o meno non c'è.
export const setWhole = (v) => { whole = v > 0 ? v : null; };
export const getWhole = () => whole;
export function within(v, fn) { const old = whole; setWhole(v); try { return fn(); } finally { whole = old; } }
export function percent(ratio) {
  const v = Math.abs(ratio) * 100;
  if (v > 0 && v < 0.1) return '<0,1%';
  return `${ratio < 0 && v ? '-' : ''}${v.toLocaleString('it-IT', { maximumFractionDigits: v < 9.95 ? 1 : 0 })}%`;
}

// Un'altra finestra dell'app sullo stesso dispositivo ha toccato l'occhio (chiave nulla: archivio svuotato).
export const onHiddenChange = (fn) => window.addEventListener('storage', (e) => { if ((e.key === KEY || e.key === null) && read() !== hidden) { hidden = read(); fn(); } });

// Un numero con € o EUR accanto, oppure con due decimali. Non tocca date, percentuali e conteggi.
const AMOUNT = /(?:€|\bEUR(?:O)?\b)\s*[-+−]?\s*\d[\d.,]*|[-+−]?\d[\d.,]*\s*(?:€|EUR(?:O)?\b)|(?<![\d.,])[-+−]?(?:\d[\d.]*,\d{2}|\d[\d,]*\.\d{2})(?![\d.,]*\d|\s*%)/gi;
export const hush = (text) => (hidden ? String(text).replace(AMOUNT, (m) => (/€|EUR/i.test(m) ? `${DOTS} €` : DOTS)) : String(text));

// Testi che restano sullo schermo quando la pagina si ridisegna (il resoconto di un caricamento): si ricorda l'originale.
const originals = new WeakMap();
export function textNode(text) {
  const raw = String(text), n = document.createTextNode(hush(raw));
  if (n.data !== raw) originals.set(n, raw);
  return n;
}
export function refreshTexts(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const raw = originals.get(n) ?? n.data;
    n.data = hush(raw);
    if (n.data !== raw) originals.set(n, raw); else originals.delete(n);
  }
}
