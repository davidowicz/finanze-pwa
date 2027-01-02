// Grafici SVG scritti a mano: nessuna libreria, funzionano offline e seguono il tema chiaro/scuro.
import { isHidden, hush, getWhole, within, percent, DOTS } from './hidden.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

function el(name, attrs = {}, parent) {
  const n = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

function text(parent, x, y, str, attrs = {}) {
  const t = el('text', { x, y, ...attrs }, parent);
  t.textContent = hush(str);
  return t;
}

// Accorcia il testo finché non sta in maxW pixel; se resta troppo poco per capirlo lo toglie.
function fitText(node, maxW, minChars = 0) {
  const full = node.textContent;
  let k = full.length;
  while (node.getComputedTextLength() > maxW && k > 1) node.textContent = `${full.slice(0, --k).trimEnd()}…`;
  if (k < full.length && k < minChars) node.remove();
}

export function niceTicks(min, max, count = 4) {
  if (min === max) { max = min + 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

// Solo per gli assi: con gli importi nascosti e nessun totale di riferimento restano le linee, senza cifre.
export const euroCompact = (v) => {
  if (isHidden()) return '';
  const a = Math.abs(v);
  const s = a >= 10000 ? `${Math.round(a / 1000)}K` : a >= 1000 ? `${(a / 1000).toFixed(1).replace('.', ',')}K` : `${Math.round(a)}`;
  return `${v < 0 ? '−' : ''}${s} €`;
};

// Ogni importo sullo schermo passa da euro(): è qui che l'occhio lo nasconde. plainEuro() serve solo ai testi che
// restano tra un disegno e l'altro e che h() nasconde e rimostra da sé (resoconto di un caricamento).
export const euro = (v, digits = 0) => (!isHidden() ? plainEuro(v, digits) : getWhole() ? percent(v / getWhole()) : `${DOTS} €`);
export const plainEuro = (v, digits = 0) => new Intl.NumberFormat('it-IT', {
  style: 'currency', currency: 'EUR', maximumFractionDigits: digits, minimumFractionDigits: digits, useGrouping: 'always',
}).format(v);

// Con gli importi nascosti il grafico si disegna in percentuale del totale della pagina: così anche l'asse ha numeri tondi.
function inPercent(opts) {
  const all = getWhole(), k = (v) => (v == null ? v : v / all * 100);
  if (!isHidden() || !all || opts.format) return { ...opts, tick: euroCompact, tip: (fn) => fn() };
  return { ...opts, series: opts.series.map((s) => ({ ...s, values: s.values.map(k) })), format: (v) => percent(v / 100), tick: (v) => `${String(v).replace('.', ',')}%`, tip: (fn) => within(all, fn) };
}

export const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

function makeTooltip(container) {
  let tip = container.querySelector('.chart-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.setAttribute('role', 'status');
    container.appendChild(tip);
  }
  return tip;
}

function fillTip(tip, title, rows) {
  tip.replaceChildren();
  const h = document.createElement('div');
  h.className = 'chart-tip-title';
  h.textContent = hush(title);
  tip.appendChild(h);
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'chart-tip-row';
    if (r.color) {
      const key = document.createElement('span');
      key.className = 'chart-tip-key';
      key.style.background = r.color;
      row.appendChild(key);
    }
    const v = document.createElement('strong');
    v.textContent = hush(r.value);
    const n = document.createElement('span');
    n.textContent = hush(r.name);
    row.append(v, n);
    tip.appendChild(row);
  }
}

function placeTip(tip, container, x, y) {
  const cw = container.clientWidth;
  tip.style.display = 'block';
  const tw = tip.offsetWidth;
  let left = x + 12;
  if (left + tw > cw) left = x - tw - 12;
  tip.style.left = `${Math.max(0, left)}px`;
  tip.style.top = `${Math.max(0, y - 10)}px`;
}

/**
 * Grafico a linee per mese, con fasce di sfondo per le fasi di vita.
 * opts: { months: ['2021-01', ...], series: [{name, color, values, area?, dash?}], bands: [{start, end, label}],
 *         height?, zero?, stack?: le serie si sommano una sull'altra, faded?: [bool] mesi con dati incompleti }
 */
export function lineChart(container, opts) {
  container.querySelectorAll('svg, .chart-tip').forEach((n) => n.remove());
  opts = inPercent(opts);
  const { months, series, bands = [] } = opts;
  if (!months.length) return;
  const W = Math.max(280, container.clientWidth);
  const H = opts.height || 230;
  const m = { l: 46, r: 8, t: bands.length ? 26 : 12, b: 26 };
  // In pila ogni serie parte da dove finisce quella sotto; i valori nel riquadro restano i suoi.
  const base = months.map(() => 0);
  const shown = opts.stack ? series.map((s) => { const from = base.slice(); s.values.forEach((v, i) => { base[i] += v || 0; }); return { from, to: base.slice() }; }) : series.map((s) => ({ to: s.values }));
  const all = shown.flatMap((s) => s.to).filter((v) => v != null);
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const ticks = niceTicks(lo, hi, 4);
  lo = ticks[0]; hi = ticks.at(-1);
  const n = months.length;
  const X = (i) => m.l + (n === 1 ? (W - m.l - m.r) / 2 : (i / (n - 1)) * (W - m.l - m.r));
  const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': opts.label || 'grafico' });
  container.appendChild(svg);

  // Fasce delle fasi
  const idx = (mk) => months.indexOf(mk);
  bands.forEach((b, i) => {
    let a = idx(b.start.slice(0, 7)), z = idx(b.end.slice(0, 7));
    if (a < 0 && b.start.slice(0, 7) < months[0]) a = 0;
    if (z < 0 && b.end.slice(0, 7) > months.at(-1)) z = n - 1;
    if (a < 0 || z < 0 || z < a) return;
    const half = n > 1 ? (X(1) - X(0)) / 2 : 0;
    const x0 = Math.max(m.l, X(a) - half), x1 = Math.min(W - m.r, X(z) + half);
    el('rect', { x: x0, y: m.t, width: x1 - x0, height: H - m.t - m.b, class: i % 2 ? 'band band-b' : 'band band-a' }, svg);
    const label = b.label || '';
    // Fasce strette: niente etichetta, il nome della fase compare toccando il grafico.
    fitText(text(svg, x0 + 4, m.t - 8, label, { class: 'band-label' }), x1 - x0 - 8 - 2 * half, 7);
  });

  // Griglia e asse Y
  for (const t of ticks) {
    el('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), class: t === 0 ? 'axis' : 'grid' }, svg);
    text(svg, m.l - 6, Y(t) + 4, opts.tick(t), { class: 'tick', 'text-anchor': 'end' });
  }
  // Asse X: un'etichetta per anno (o per trimestre se il periodo è breve)
  // Con pochi punti non consecutivi (es. fine trimestre) si etichetta ogni punto, o uno sì e uno no se lo spazio è poco.
  const short = n <= 18;
  const quarters = short && n > 8 && !months.some((mk) => (Number(mk.slice(5, 7)) - 1) % 3 === 0); // fine trimestre: marzo, giugno…
  const each = n <= 8 ? ((W - m.l - m.r) / n < 64 ? 2 : 1) : quarters ? Math.ceil(n * 72 / (W - m.l - m.r)) : 0;
  const endLabel = n > 1 && (each || (short && (Number(months[n - 1].slice(5, 7)) - 1) % 3 === 0));
  months.forEach((mk, i) => {
    const mm = Number(mk.slice(5, 7));
    if (endLabel && i < n - 1 && X(n - 1) - X(i) < 90) return; // l'ultima etichetta sta a sinistra del suo punto e toccherebbe questa
    if (each ? (n - 1 - i) % each === 0 : (short && (mm - 1) % 3 === 0) || (!short && mm === 1)) {
      text(svg, X(i), H - 8, short ? monthLabel(mk) : mk.slice(0, 4), { class: 'tick', 'text-anchor': endLabel && i === n - 1 ? 'end' : 'middle' });
    }
  });

  // Serie
  if (opts.stack) shown.forEach((s, k) => {
    const line = (v) => v.map((y, i) => `${X(i)},${Y(y)}`), attrs = { fill: series[k].color, class: 'layer' };
    if (n === 1) el('rect', { x: X(0) - 20, width: 40, y: Y(Math.max(s.to[0], s.from[0])), height: Math.abs(Y(s.to[0]) - Y(s.from[0])), ...attrs }, svg);
    else el('path', { d: `M${line(s.to).join('L')}L${line(s.from).reverse().join('L')}Z`, ...attrs }, svg);
  });
  // Un velo sui mesi incompleti.
  const halfStep = n > 1 ? (X(1) - X(0)) / 2 : 20;
  (opts.faded || []).forEach((f, i) => { if (f) { const x0 = Math.max(m.l, X(i) - halfStep); el('rect', { x: x0, y: m.t, width: Math.min(W - m.r, X(i) + halfStep) - x0, height: H - m.t - m.b, class: 'veil' }, svg); } });
  for (const s of opts.stack ? [] : series) {
    // Un valore null interrompe la linea (mese senza dati): niente segmenti inventati.
    const runs = [];
    let cur = [];
    s.values.forEach((v, i) => { if (v == null) { if (cur.length) runs.push(cur); cur = []; } else cur.push(i); });
    if (cur.length) runs.push(cur);
    for (const run of runs) {
      const pts = run.map((i) => `${X(i)},${Y(s.values[i])}`);
      if (s.area) {
        el('path', { d: `M${X(run[0])},${Y(0)}L${pts.join('L')}L${X(run.at(-1))},${Y(0)}Z`, fill: s.color, 'fill-opacity': 0.1, stroke: 'none' }, svg);
      }
      if (run.length === 1) el('circle', { cx: X(run[0]), cy: Y(s.values[run[0]]), r: 2.5, fill: s.color }, svg);
      else el('path', { d: `M${pts.join('L')}`, fill: 'none', stroke: s.color, 'stroke-width': s.dash ? 2 : 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...(s.dash ? { 'stroke-dasharray': '5 5' } : {}) }, svg);
    }
  }

  // Interazione: mirino che si aggancia al mese più vicino
  const cross = el('line', { y1: m.t, y2: H - m.b, class: 'crosshair', visibility: 'hidden' }, svg);
  const dots = series.map((s) => el('circle', { r: 4, fill: s.color, class: 'dot', visibility: 'hidden' }, svg));
  const tip = makeTooltip(container);
  const hit = el('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: 'transparent', tabindex: 0 }, svg);
  let cur = n - 1;
  const show = (i) => {
    cur = i;
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i));
    cross.setAttribute('visibility', 'visible');
    series.forEach((s, k) => {
      dots[k].setAttribute('cx', X(i)); dots[k].setAttribute('cy', Y(shown[k].to[i] ?? 0));
      dots[k].setAttribute('visibility', s.values[i] == null || (opts.stack && !s.values[i]) ? 'hidden' : 'visible');
    });
    const fmt = opts.format || ((v) => euro(v));
    const band = bands.find((b) => months[i] >= b.start.slice(0, 7) && months[i] <= b.end.slice(0, 7));
    const rows = series.map((s) => ({ name: s.name, value: s.values[i] == null ? 'nessun dato' : fmt(s.values[i]), color: s.color }));
    if (opts.extraTip) rows.push(...opts.tip(() => opts.extraTip(i)));
    fillTip(tip, band ? `${monthLabel(months[i])} · ${band.label}` : monthLabel(months[i]), rows);
    const rect = svg.getBoundingClientRect();
    const scale = rect.width / W;
    placeTip(tip, container, X(i) * scale, m.t * scale);
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
    tip.style.display = 'none';
  };
  const fromEvent = (e) => {
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    return Math.max(0, Math.min(n - 1, Math.round(((x - m.l) / (W - m.l - m.r)) * (n - 1))));
  };
  hit.addEventListener('pointermove', (e) => show(fromEvent(e)));
  hit.addEventListener('pointerdown', (e) => { show(fromEvent(e)); hit.focus({ preventScroll: true }); });
  // Col dito il riquadro resta visibile dopo aver alzato il dito: si chiude toccando altrove.
  hit.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); });
  hit.addEventListener('focus', () => show(cur));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(Math.max(0, cur - 1));
    if (e.key === 'ArrowRight') show(Math.min(n - 1, cur + 1));
  });
}

/**
 * Barre verticali affiancate: un gruppo per mese (o per anno), una barra per serie.
 * opts: { labels: ['G', ...] sotto le barre, titles: ['gennaio 2026', ...] nel riquadro, series: [{name, color, values}],
 *         height?, label?, format?, extraTip? }
 */
export function barChart(container, opts) {
  container.querySelectorAll('svg, .chart-tip').forEach((n) => n.remove());
  opts = inPercent(opts);
  const { labels, titles, series } = opts;
  const n = labels.length;
  if (!n) return;
  const W = Math.max(240, container.clientWidth), H = opts.height || 170;
  const m = { l: 46, r: 2, t: 8, b: 24 };
  const all = series.flatMap((s) => s.values);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(1, ...all), 3);
  const lo = ticks[0], hi = ticks.at(-1);
  const Y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
  const slot = (W - m.l - m.r) / n, k = series.length, gap = k > 1 ? 2 : 0;
  const bw = Math.max(2, Math.min(k > 1 ? 18 : 26, (slot * 0.72 - gap * (k - 1)) / k));
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': opts.label || 'grafico a barre' });
  container.appendChild(svg);
  for (const t of ticks) {
    el('line', { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t), class: t === 0 ? 'axis' : 'grid' }, svg);
    text(svg, m.l - 8, Y(t) + 4, opts.tick(t), { class: 'tick', 'text-anchor': 'end' });
  }
  const tip = makeTooltip(container);
  const fmt = opts.format || ((v) => euro(v));
  const groups = labels.map((lab, i) => {
    const g = el('g', { class: 'col' }, svg);
    const cx = m.l + slot * (i + 0.5), w = bw * k + gap * (k - 1);
    el('rect', { x: m.l + slot * i, y: 0, width: slot, height: H, rx: 6, class: 'col-bg' }, g);
    series.forEach((s, j) => {
      const v = s.values[i];
      if (!v) return;
      const x = cx - w / 2 + j * (bw + gap), y0 = Y(0), y1 = Y(v), r = Math.min(4, bw / 2, Math.abs(y1 - y0)), dir = v > 0 ? 1 : -1;
      el('path', { d: `M${x},${y0}V${y1 + dir * r}Q${x},${y1} ${x + r},${y1}H${x + bw - r}Q${x + bw},${y1} ${x + bw},${y1 + dir * r}V${y0}Z`, fill: s.color }, g);
    });
    text(g, cx, H - 6, lab, { class: 'tick', 'text-anchor': 'middle' });
    return g;
  });
  const hit = el('rect', { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: 'transparent', tabindex: 0 }, svg);
  let cur = n - 1;
  const show = (i) => {
    cur = i;
    groups.forEach((g, j) => g.classList.toggle('hover', j === i));
    const rows = series.map((s) => ({ name: s.name, value: fmt(s.values[i]), color: s.color }));
    if (opts.extraTip) rows.push(...opts.tip(() => opts.extraTip(i)));
    fillTip(tip, titles[i], rows);
    const scale = svg.getBoundingClientRect().width / W;
    placeTip(tip, container, (m.l + slot * (i + 0.5)) * scale, 0);
  };
  const hide = () => { groups.forEach((g) => g.classList.remove('hover')); tip.style.display = 'none'; };
  const at = (e) => { const r = svg.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width * W - m.l) / slot))); };
  hit.addEventListener('pointermove', (e) => show(at(e)));
  hit.addEventListener('pointerdown', (e) => { show(at(e)); hit.focus({ preventScroll: true }); });
  hit.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); });
  hit.addEventListener('focus', () => show(cur));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') show(Math.max(0, cur - 1));
    if (e.key === 'ArrowRight') show(Math.min(n - 1, cur + 1));
  });
}

/**
 * Barre orizzontali, una serie, anche con valori negativi (asse dello zero).
 * items: [{label, value, detail?, color?}]
 */
export function hBarChart(container, opts) {
  container.querySelectorAll('svg, .chart-tip').forEach((n) => n.remove());
  const { items } = opts;
  if (!items.length) return;
  const W = Math.max(280, container.clientWidth);
  const rowH = opts.onClick ? 36 : 28, barH = 16, r = 4;
  const labelW = Math.min(150, Math.round(W * 0.4));
  const valueW = 60;
  const H = items.length * rowH + 8;
  const minV = Math.min(0, opts.min ?? 0, ...items.map((i) => i.value));
  const maxV = Math.max(0, opts.max ?? 0, ...items.map((i) => i.value));
  const hasNeg = minV < 0;
  const x0 = labelW + (hasNeg ? valueW : 0);
  const x1 = W - valueW;
  const S = (v) => x0 + ((v - minV) / ((maxV - minV) || 1)) * (x1 - x0);
  const zero = S(0);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': opts.label || 'grafico a barre' });
  container.appendChild(svg);
  if (hasNeg) el('line', { x1: zero, x2: zero, y1: 0, y2: H, class: 'axis' }, svg);
  const tip = makeTooltip(container);
  const fmt = opts.format || ((v) => euro(v));
  items.forEach((it, i) => {
    const y = i * rowH + 4;
    const g = el('g', { class: 'bar-row', tabindex: 0 }, svg);
    el('rect', { x: 0, y, width: W, height: rowH, fill: 'transparent' }, g);
    fitText(text(g, labelW - 8, y + rowH / 2 + 4, it.label, { class: 'bar-label', 'text-anchor': 'end' }), labelW - 8);
    const end = S(it.value);
    const w = Math.max(2, Math.abs(end - zero));
    const by = y + (rowH - barH) / 2;
    const rr = Math.min(r, w);
    const fill = it.color || opts.color || 'var(--k-risparmi)';
    let d;
    if (it.value >= 0) {
      const xa = zero, xb = zero + w;
      d = `M${xa},${by}H${xb - rr}Q${xb},${by} ${xb},${by + rr}V${by + barH - rr}Q${xb},${by + barH} ${xb - rr},${by + barH}H${xa}Z`;
    } else {
      const xa = zero, xb = zero - w;
      d = `M${xa},${by}H${xb + rr}Q${xb},${by} ${xb},${by + rr}V${by + barH - rr}Q${xb},${by + barH} ${xb + rr},${by + barH}H${xa}Z`;
    }
    el('path', { d, fill, class: 'bar' }, g);
    if (it.value >= 0) text(g, zero + w + 6, y + rowH / 2 + 4, fmt(it.value), { class: 'bar-value' });
    else text(g, zero - w - 6, y + rowH / 2 + 4, fmt(it.value), { class: 'bar-value', 'text-anchor': 'end' });
    const show = () => {
      fillTip(tip, it.label, [{ name: it.detail || '', value: fmt(it.value) }]);
      const rect = svg.getBoundingClientRect();
      const scale = rect.width / W;
      placeTip(tip, container, Math.max(zero, end) * scale, y * scale);
      g.classList.add('hover');
    };
    const hide = () => { tip.style.display = 'none'; g.classList.remove('hover'); };
    g.addEventListener('pointerenter', show);
    g.addEventListener('pointerleave', hide);
    g.addEventListener('focus', show);
    g.addEventListener('blur', hide);
    if (opts.onClick) g.addEventListener('click', () => opts.onClick(it));
  });
}
