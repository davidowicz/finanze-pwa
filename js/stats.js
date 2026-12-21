import { categoryKind, CATEGORIES, UNCATEGORIZED } from './categories.js';

export const monthKey = (date) => date.slice(0, 7);

export function monthRange(fromMonth, toMonth) {
  const out = [];
  let [y, m] = fromMonth.split('-').map(Number);
  const [ty, tm] = toMonth.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function inPeriod(t, from, to) {
  return (!from || t.date >= from) && (!to || t.date <= to);
}

// Contributo di un movimento: spesa positiva = soldi usciti, entrata positiva = soldi entrati.
export function contribution(t) {
  const kind = categoryKind(t.category, t.amount);
  if (kind === 'spesa') return { kind, value: -t.amount };
  if (kind === 'entrata') return { kind, value: t.amount };
  return { kind, value: 0 };
}

export function summarize(txs, from, to) {
  const sel = txs.filter((t) => inPeriod(t, from, to));
  let income = 0, spending = 0, uncategorized = 0;
  const byCat = new Map();
  for (const t of sel) {
    const { kind, value } = contribution(t);
    if (!t.category) uncategorized++;
    if (kind === 'spesa') {
      spending += value;
      const k = t.category || UNCATEGORIZED;
      byCat.set(k, (byCat.get(k) || 0) + value);
    } else if (kind === 'entrata') income += value;
  }
  const dates = sel.map((t) => t.date).sort();
  const first = from || dates[0];
  const last = to || dates.at(-1);
  const months = first && last ? monthRange(monthKey(first), monthKey(last)).length : 0;
  return {
    count: sel.length, income, spending, savings: income - spending,
    rate: income > 0 ? (income - spending) / income : null,
    months, uncategorized,
    byCategory: [...byCat.entries()].map(([name, total]) => ({ name, total, perMonth: months ? total / months : 0 }))
      .sort((a, b) => b.total - a.total),
  };
}

export function monthlySeries(txs, from, to) {
  const sel = txs.filter((t) => inPeriod(t, from, to));
  if (!sel.length) return [];
  const dates = sel.map((t) => t.date).sort();
  const months = monthRange(monthKey(from || dates[0]), monthKey(to || dates.at(-1)));
  const map = new Map(months.map((m) => [m, { month: m, income: 0, spending: 0 }]));
  for (const t of sel) {
    const row = map.get(monthKey(t.date));
    if (!row) continue;
    const { kind, value } = contribution(t);
    if (kind === 'spesa') row.spending += value;
    else if (kind === 'entrata') row.income += value;
  }
  let cum = 0;
  return months.map((m) => {
    const r = map.get(m);
    r.net = r.income - r.spending;
    cum += r.net;
    r.cumulative = cum;
    return r;
  });
}

export const GROUPS = ['Casa', 'Essenziali', 'Discrezionali', 'Viaggi', 'Altro'];
const groupOf = (name) => (CATEGORIES.find((c) => c.name === name) || { group: 'Altro' }).group;

export function phaseStats(txs, phases) {
  return phases
    .slice()
    .sort((a, b) => (a.start < b.start ? -1 : 1))
    .map((p) => {
      const s = summarize(txs, p.start, p.end);
      const byGroup = Object.fromEntries(GROUPS.map((g) => [g, 0]));
      for (const c of s.byCategory) byGroup[groupOf(c.name)] += c.perMonth;
      return {
        ...p,
        ...s,
        incomePerMonth: s.months ? s.income / s.months : 0,
        spendingPerMonth: s.months ? s.spending / s.months : 0,
        savingsPerMonth: s.months ? s.savings / s.months : 0,
        byGroup,
      };
    });
}

export function dataBounds(txs) {
  if (!txs.length) return null;
  let min = txs[0].date, max = txs[0].date;
  for (const t of txs) { if (t.date < min) min = t.date; if (t.date > max) max = t.date; }
  return { min, max };
}
