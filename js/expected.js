// Prossimi documenti periodici, ricavati solo da quelli già letti: nessun calendario scritto nel codice.
// Ogni documento letto lascia in meta.issued { series, label, periodEnd, months, issued } (vedi periodic.js). Da qui:
//  - la cadenza è la distanza in mesi che spiega meglio i documenti arrivati e quelli che non ci sono;
//  - la data d'uscita presunta viene dai giorni passati, le altre volte, tra fine periodo ed emissione.
// Script classico (non modulo): lo usano sia la PWA (import) sia il service worker (importScripts)
// per le notifiche in background. Espone globalThis.FinanzeExpected.
(function (g) {
  const DAY = 86400000;
  const LATE_MARGIN = 14; // giorni oltre il ritardo più lungo già visto, prima di dire che manca
  const time = (iso) => Date.parse(iso + 'T12:00:00Z');
  const addDays = (iso, n) => new Date(time(iso) + n * DAY).toISOString().slice(0, 10);
  const days = (from, to) => Math.round((time(to) - time(from)) / DAY);
  const monthIndex = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
  const lastDay = (i) => new Date(Date.UTC(Math.floor(i / 12), (i % 12) + 1, 0)).getUTCDate();

  // Stesso giorno n mesi dopo; la fine del mese resta fine del mese.
  function addMonths(iso, n) {
    const from = monthIndex(iso), to = from + n, d = Number(iso.slice(8, 10));
    const day = d === lastDay(from) ? lastDay(to) : Math.min(d, lastDay(to));
    return `${Math.floor(to / 12)}-${String((to % 12) + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  // Mesi tra un documento e il successivo. Si prova ogni distanza vista tra i documenti, contando all'indietro
  // dall'ultimo, e vince quella che spiega meglio la storia: pochi documenti fuori dal ritmo e poche uscite a vuoto.
  // Così un documento straordinario tra due semestrali non li fa passare per trimestrali, e un PDF mai caricato
  // non allunga il ritmo di una serie regolare. Con un documento solo vale la durata del periodo che dichiara.
  function cadence(docs, newest) {
    const at = [...new Set(docs.map((d) => monthIndex(d.periodEnd)))], last = docs.at(-1);
    if (at.length < 2) return last.months || null;
    const slowest = Math.max(0, ...docs.filter((d) => d.issued).map((d) => days(d.periodEnd, d.issued)));
    const gaps = new Set(at.flatMap((a) => at.map((b) => a - b)).filter((n) => n > 0));
    let best = null;
    for (const n of [...gaps].sort((a, b) => a - b)) {
      const hits = at.filter((a) => (at.at(-1) - a) % n === 0).length;
      let slots = Math.floor((at.at(-1) - at[0]) / n) + 1;
      // Uscite già passate dopo l'ultimo documento, al massimo due: oltre, la serie è finita e non dice più nulla del ritmo.
      for (let i = 1; i <= 2 && addDays(addMonths(last.periodEnd, n * i), slowest) < newest; i++) slots++;
      const score = (2 * hits) / (slots + at.length); // media armonica tra uscite riuscite e documenti spiegati
      if (!best || score > best.score + 1e-9) best = { n, score };
    }
    return best.n;
  }

  // Giorni tra fine periodo ed emissione. Se lo stesso mese dell'anno c'è già almeno due volte conta quello
  // (a gennaio, per esempio, la banca può essere più lenta), altrimenti contano tutti.
  function delay(docs, periodEnd) {
    const known = docs.filter((d) => d.issued);
    const same = known.filter((d) => d.periodEnd.slice(5, 7) === periodEnd.slice(5, 7));
    const list = (same.length >= 2 ? same : known).map((d) => days(d.periodEnd, d.issued)).sort((a, b) => a - b);
    if (!list.length) return null;
    // Tre volte su quattro il documento era già uscito: prima sarebbe un avviso a vuoto.
    return { usual: list[Math.ceil(list.length * 0.75) - 1], min: list[0], max: list.at(-1), n: list.length, sameMonth: same.length >= 2 };
  }

  /**
   * @param {object} issued     meta.issued
   * @param {string} today      data ISO
   * @returns {Array<{key,series,label,periodEnd,months,expectedOn,min,max,n,sameMonth,status}>}
   *   status: 'prossimo' (non ancora uscito), 'disponibile' (dovrebbe esserci), 'manca' (in ritardo)
   */
  function expectedDocs(issued, today = new Date().toISOString().slice(0, 10)) {
    const all = Object.values(issued || {});
    const newest = all.map((d) => d.issued).filter(Boolean).sort().at(-1) || '';
    const bySeries = new Map();
    for (const d of all) if (d.periodEnd) bySeries.set(d.series, [...(bySeries.get(d.series) || []), d]);
    const out = [];
    for (const [series, list] of bySeries) {
      const docs = list.sort((a, b) => (a.periodEnd < b.periodEnd ? -1 : 1));
      const months = cadence(docs, newest), last = docs.at(-1), found = [];
      if (!months) continue;
      for (let i = 1; i <= 24; i++) {
        const periodEnd = addMonths(last.periodEnd, months * i), d = delay(docs, periodEnd);
        if (!d) break;
        const expectedOn = addDays(periodEnd, d.usual);
        const status = today < expectedOn ? 'prossimo' : today > addDays(periodEnd, d.max + LATE_MARGIN) ? 'manca' : 'disponibile';
        found.push({ key: `${series}|${periodEnd}`, series, label: last.label, bank: last.bank, periodEnd, months, expectedOn, min: d.min, max: d.max, n: d.n, sameMonth: d.sameMonth, status });
        if (status === 'prossimo') break;
      }
      // Serie finita (es. un piano chiuso): due documenti di fila mai arrivati, mentre altri più recenti sì.
      if (found.filter((x) => x.expectedOn < newest).length >= 2) continue;
      out.push(...found);
    }
    return out.sort((a, b) => (a.expectedOn < b.expectedOn ? -1 : a.expectedOn > b.expectedOn ? 1 : a.label < b.label ? -1 : 1));
  }

  // Preferenza per una serie in meta.reminders: true/false oppure { on, days, again }. on assente = l'app lo propone.
  //   days: giorni dall'uscita presunta (negativi = prima); again: ogni quanti giorni ripetere finché il documento manca (0 = mai).
  function reminderPref(reminders, series) {
    const v = reminders?.[series];
    return { on: undefined, days: 0, again: 0, ...(typeof v === 'object' && v ? v : { on: v }) };
  }
  const reminderDate = (doc, pref) => addDays(doc.expectedOn, pref.days);

  // Documenti da notificare oggi. notified: { [key]: data dell'ultimo avviso } (fino alla v24 un elenco di chiavi).
  function toNotify(issued, reminders, notified, today = new Date().toISOString().slice(0, 10)) {
    const sent = Array.isArray(notified) ? Object.fromEntries(notified.map((k) => [k, ''])) : notified || {};
    const due = expectedDocs(issued, today).filter((d) => {
      const p = reminderPref(reminders, d.series);
      if (p.on !== true || today < reminderDate(d, p)) return false;
      return !(d.key in sent) || (p.again > 0 && (!sent[d.key] || days(sent[d.key], today) >= p.again));
    });
    return { due, sent };
  }

  g.FinanzeExpected = { expectedDocs, reminderPref, reminderDate, toNotify, addDays, addMonths, days };
})(typeof self !== 'undefined' ? self : globalThis);
