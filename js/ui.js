// Pezzi dell'interfaccia senza dati: icone, riquadri, righe, barre, illustrazioni dei viaggi.
// Il testo passa sempre da textContent: i dati della banca non sono HTML.
import { euro } from './charts.js';
import { hush, isHidden, textNode } from './hidden.js';

export function h(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'value') { n.value = v; if (isHidden() && hush(v) !== String(v)) n.classList.add('money'); } // una nota con un importo dentro
    else if (v === true) n.setAttribute(k, '');
    else n.setAttribute(k, k === 'aria-label' || k === 'title' ? hush(v) : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === '') continue;
    n.appendChild(c instanceof Node ? c : textNode(c));
  }
  return n;
}

// ---------- Icone (tratti su una griglia 24×24) ----------
const PATHS = {
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z',
  'eye-off': 'M10 5.200A10 10 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-3 3.700M6.500 6.600A17 17 0 0 0 2 12s4 7 10 7a10 10 0 0 0 5.400-1.600M9.900 9.900a3 3 0 0 0 4.200 4.200M3 3l18 18',
  home: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6', list: 'M4 7h16M4 12h16M4 17h10', grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6', casa: 'M4 11l8-6 8 6v9H4zM10 20v-5h4v5', viaggi: 'M3 13l18-8-6 16-3-7zM12 14l9-9',
  lavoro: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16', investimenti: 'M4 19V5M4 19h16M8 15l4-4 3 3 5-6', risparmi: 'M12 3a9 9 0 1 0 9 9h-9zM16 3.5A9 9 0 0 1 20.5 8H16z',
  patrimonio: 'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
  coppia: 'M9 11a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM3 20c0-4 3-6 6-6s6 2 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .6 3 2.500 3 6',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM16 16l4 4', up: 'M12 16V5M7 10l5-5 5 5M5 20h14', right: 'M9 5l7 7-7 7', left: 'M15 5l-7 7 7 7', down: 'M5 9l7 7 7-7', upward: 'M5 15l7-7 7 7',
  bank: 'M4 10l8-6 8 6zM6 10v8M10 10v8M14 10v8M18 10v8M4 20h16', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', check: 'M5 12l5 5 9-11',
  sync: 'M4 12a8 8 0 0 1 14-5l2 2M20 5v4h-4M20 12a8 8 0 0 1-14 5l-2-2M4 19v-4h4', folder: 'M3 6h7l2 3h9v10H3z', photo: 'M4 6h16v13H4zM4 16l5-5 4 4 2-2 5 4M15 10h.01',
  food: 'M5 5h2l2 10h9l2-7H8M10 19h.01M17 19h.01', rest: 'M7 4v16M4 4v5a3 3 0 0 0 6 0V4M17 20v-7M17 13c-2 0-3-2-3-5s1-4 3-4z', train: 'M5 5h14v11H5zM5 11h14M8 20l1-4M16 20l-1-4',
  shop: 'M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0', income: 'M12 5v14M6 13l6 6 6-6', bed: 'M4 18V7M4 14h16v4M20 14v-2a3 3 0 0 0-3-3h-7v5', bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  car: 'M4 16v-4l2-6h12l2 6v4zM4 12h16M7 16v3M17 16v3M8 14h.01M16 14h.01', heart: 'M12 20s-8-5-8-11a4.500 4.500 0 0 1 8-2.500A4.500 4.500 0 0 1 20 9c0 6-8 11-8 11z', bank: 'M4 9l8-5 8 5zM6 9v8M10 9v8M14 9v8M18 9v8M4 20h16',
  bike: 'M9 17a3 3 0 1 1-6 0a3 3 0 0 1 6 0zM21 17a3 3 0 1 1-6 0a3 3 0 0 1 6 0zM6 17l4-9h5l3 9M8 12h8M14 5h3', ticket: 'M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM14 7v10',
  tech: 'M7 3h10v18H7zM11 18h2', repeat: 'M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3', ricorrenti: 'M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3', gift: 'M4 9h16v4H4zM6 13v7h12v-7M12 9v11M12 9C8 9 7 4 9.500 4S12 9 12 9s0-5 2.500-5S16 9 12 9',
  book: 'M5 4h6l1 1 1-1h6v15h-6l-1 1-1-1H5zM12 5v14', cash: 'M3 7h18v10H3zM12 10a2 2 0 1 0 0 4a2 2 0 0 0 0-4zM6 12h.01M18 12h.01', swap: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4', dots: 'M5 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M17 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  question: 'M9 9a3 3 0 1 1 4 2.800c-.7.4-1 1-1 2.200M12 18h.01', bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', shield: 'M12 3l7 3v6c0 5-7 9-7 9s-7-4-7-9V6z', tag: 'M4 4h8l8 8-8 8-8-8zM8 8h.01', users: 'M9 11a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM3 20c0-4 3-6 6-6s6 2 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .6 3 2.500 3 6', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', rule: 'M4 6h10M4 12h6M4 18h4M14 14l3 3 4-6', wifi: 'M4 10a12 12 0 0 1 16 0M7 14a7 7 0 0 1 10 0M12 18h.01', drop: 'M12 4s6 6 6 10a6 6 0 0 1-12 0c0-4 6-10 6-10z', flame: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4c0 2 1 3 2 3c1-3-1-5 1-9z', sofa: 'M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M3 12a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v6H3zM6 18v2M18 18v2',
};
export function icon(name, size = 22) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) s.setAttribute(k, v);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name] || PATHS.dots);
  s.append(p);
  return s;
}
// Tessera colorata con l'icona. color = nome di una variabile --t-… in css/app.css.
export const tile = (name, color = 'grey', size = '') => h('span', { class: `tile-icon ${size}`, style: `background:var(--t-${color})`, 'aria-hidden': 'true' }, icon(name, size === 'sm' ? 15 : size === 'lg' ? 23 : 21));

// Icona e colore di ogni categoria. Quelle create da te prendono l'etichetta grigia.
const CATEGORY_LOOK = {
  Affitto: ['casa', 'casa'], 'Casa e utenze': ['bolt', 'casa'], 'Spesa alimentare': ['food', 'food'], Trasporti: ['train', 'transport'], 'Auto e carburante': ['car', 'transport'], Salute: ['heart', 'rest'],
  'Tasse e commissioni': ['bank', 'grey'], 'Ristoranti e bar': ['rest', 'rest'], Delivery: ['bike', 'rest'], 'Svago e sport': ['ticket', 'fun'], Shopping: ['shop', 'shop'], Tecnologia: ['tech', 'shop'], Abbonamenti: ['repeat', 'fun'],
  Regali: ['gift', 'rest'], Istruzione: ['book', 'fun'], Viaggi: ['viaggi', 'viaggi'], Contanti: ['cash', 'grey'], 'Rimborsi tra noi': ['swap', 'grey'], 'Altre spese': ['dots', 'grey'],
  'PAC e fondi': ['investimenti', 'investimenti'], 'Bonifici per investire': ['investimenti', 'investimenti'], 'Trasferimenti interni': ['swap', 'grey'],
};
export const categoryLook = (name, kind) => CATEGORY_LOOK[name] || (!name ? ['question', 'warn'] : kind === 'entrata' ? ['income', 'income'] : ['tag', 'grey']);

// ---------- Riquadri e righe ----------
export const title = (text, right) => h('div', { class: 'card-head' }, h('h2', {}, text), right || null);
export const card = (cls, ...children) => h('section', { class: `card ${cls || ''}` }, ...children);
export const big = (value, sub, cls = '') => h('div', { class: `big ${cls}` }, h('span', { class: 'big-value' }, value), sub ? h('span', { class: 'big-sub' }, sub) : null);
export const field = (label, value, cls = '') => h('div', { class: 'field' }, h('span', { class: 'muted' }, label), h('strong', { class: cls }, value));
export const link = (text, onclick) => h('button', { class: 'link', onclick }, text);
export const source = (text) => h('p', { class: 'source' }, text);
export const legend = (items) => h('div', { class: 'legend' }, ...items.map((i) => h('span', { class: 'legend-item' }, h('span', { class: 'legend-key', style: `background:${i.color}` }), i.name)));
export const bar = (share, color, cls = '') => h('span', { class: `bar-track ${cls}`, 'aria-hidden': 'true' }, h('i', { style: `width:${Math.max(0, Math.min(100, share * 100)).toFixed(1)}%;background:${color}` }));
/** Barra divisa in parti: parts = [{value, color}], max = valore a tutta larghezza (se manca, la somma). */
export function splitBar(parts, max) {
  const list = parts.filter((p) => p.value > 0), tot = max || list.reduce((a, p) => a + p.value, 0) || 1;
  return h('span', { class: `split ${max ? 'on-track' : ''}`, 'aria-hidden': 'true' }, ...list.map((p) => h('i', { style: `width:${(p.value / tot * 100).toFixed(2)}%;background:${p.color}` })));
}
export function notice(text, onclick) {
  return h('button', { class: 'notice', onclick }, h('span', {}, text), icon('right', 16));
}

/** Riga con tessera, nome, sotto-testo, importo e, se serve, la barra. onclick la rende un pulsante. */
export function row({ look, name, sub, value, valueSub, valueClass = '', share, color, onclick }) {
  return h(onclick ? 'button' : 'div', { class: 'row', onclick },
    look ? tile(...look) : null,
    h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, name), sub ? h('span', { class: 'row-sub' }, sub) : null, share != null ? bar(share, color) : null),
    h('span', { class: 'row-end' }, h('span', { class: `row-value ${valueClass}` }, value), valueSub ? h('span', { class: 'row-sub' }, valueSub) : null));
}

export function toggle(checked, label, onchange) {
  return h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked, 'aria-label': label, onchange });
}

export const signed = (v, d = 0) => `${v > 0 ? '+' : ''}${euro(v, d)}`;
export const sPct = (v) => `${v > 0 ? '+' : ''}${(v * 100).toLocaleString('it-IT', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;

// ---------- Illustrazioni dei viaggi ----------
// Le foto di Google non si possono leggere: ogni viaggio ha un paesaggio, scelto dal nome o, se il nome non dice niente, a rotazione.
const SCENES = {
  mare: ['#F3C27A', [['circle', '#FFF1D0', 'M219 34a17 17 0 1 0 34 0a17 17 0 1 0-34 0z'], ['', '#C98253', 'M0 62L70 40L130 60L200 46L328 64V120H0z'], ['', '#1F7FA6', 'M0 74H328V120H0z'], ['', '#17658A', 'M0 92Q82 80 164 92T328 92V120H0z']]],
  monti: ['#BFD6E6', [['', '#7C8FA3', 'M0 90L60 30L84 56L124 14L176 74L214 40L270 88L328 60V120H0z'], ['', '#FFFFFF', 'M124 14L146 40L128 36L112 44L104 34z'], ['', '#FFFFFF', 'M60 30L74 46L58 44L44 46z'], ['', '#F4F7F9', 'M0 100Q90 78 180 98T328 92V120H0z']]],
  borgo: ['#F7D9C4', [['', '#D9774A', 'M0 120V70H44V52H92V74H128V44H180V66H226V56H274V78H328V120z'], ['', '#FBEFE2', 'M20 120V84H66V120zM150 120V80H204V120zM250 120V90H300V120z'], ['', '#8E4526', 'M0 108H328V120H0z']]],
  colline: ['#DCE7C8', [['', '#FFF4C9', 'M54 32a15 15 0 1 0 30 0a15 15 0 1 0-30 0z'], ['', '#9DB878', 'M0 78Q70 36 150 72T328 58V120H0z'], ['', '#6F9455', 'M0 98Q100 66 196 94T328 86V120H0z'], ['', '#3F6B3E', 'M226 88l9-34 9 34zM248 90l8-28 8 28zM270 90l7-24 7 24z']]],
  nord: ['#1E3550', [['', '#57B79A', 'M0 34Q80 8 160 36T328 22V38Q246 56 160 50T0 54z'], ['', '#8FD8BE', 'M0 60Q90 38 180 58T328 46V52Q250 70 170 66T0 68z'], ['', '#122437', 'M0 92L20 70L34 92L52 64L70 92L300 92L312 72L328 92V120H0z'], ['', '#E6EEF4', 'M0 100Q110 86 210 100T328 96V120H0z']]],
};
const WORDS = [
  ['mare', /\b(mare|spiaggia|costa|isol[ae]|puglia|salento|calabria|sardegna|sicilia|liguria|abruzzo|grecia|creta|corfu|baleari|maiorca|ibiza|canarie|tenerife|croazia|amalfi|cinque terre|azzurra)\b/i],
  ['monti', /\b(mont[aei]\w*|trentino|dolomiti|alpi|alto adige|sudtirol|valle d.aosta|cortina|livigno|rifugio|neve|sci|austria|svizzera)\b/i],
  ['nord', /\b(finlandia|lapponia|helsinki|norvegia|oslo|svezia|stoccolma|islanda|reykjavik|danimarca|copenaghen|tallinn|estonia)\b/i],
  ['colline', /\b(toscana|umbria|langhe|chianti|irlanda|dublino|scozia|santiago|galizia|cammino|campagna|lago)\b/i],
  ['borgo', /\b(roma|milano|napoli|firenze|venezia|bologna|emilia|romagna|torino|lisbona|porto|madrid|barcellona|siviglia|parigi|londra|praga|budapest|vienna|berlino|amsterdam|citt[aà])\b/i],
];
export function scene(name, seed = name) {
  let k = WORDS.find(([, re]) => re.test(name))?.[0];
  if (!k) { let n = 0; for (const c of seed) n = (n * 31 + c.charCodeAt(0)) >>> 0; k = Object.keys(SCENES)[n % 4]; }
  const [sky, shapes] = SCENES[k];
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [a, v] of Object.entries({ viewBox: '0 0 328 120', preserveAspectRatio: 'xMidYMid slice', class: 'scene', 'aria-hidden': 'true', style: `background:${sky}` })) s.setAttribute(a, v);
  for (const [, fill, d] of shapes) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); p.setAttribute('fill', fill); s.append(p); }
  return s;
}
