// Documenti periodici attesi: dopo l'ultimo estratto conto e l'ultimo rendiconto titoli importati, quali
// trimestri mancano e da quando dovrebbero essere disponibili nell'Archivio di Intesa.
// Script classico (non modulo): lo usano sia la PWA (import) sia il service worker (importScripts)
// per le notifiche in background. Espone globalThis.FinanzeExpected.
(function (g) {
  const DAY = 86400000;
  // Intesa pubblica estratti e rendiconti entro pochi giorni dalla fine del trimestre (finora tra l'1 e il 9).
  const AVAILABLE_AFTER = 10; // giorni
  const LATE_AFTER = 30;
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
  const fmt = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

  // Fine del trimestre successivo a quello che contiene la data.
  function nextQuarterEnd(iso) {
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    const qEndMonth = Math.ceil(m / 3) * 3;
    const ny = qEndMonth === 12 ? y + 1 : y;
    const nm = qEndMonth === 12 ? 3 : qEndMonth + 3;
    const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    return `${ny}-${String(nm).padStart(2, '0')}-${last}`;
  }

  /**
   * @param {object} meta   { statements, portfolio } come salvati dalla PWA
   * @param {string} today  data ISO
   * @returns {Array<{key,label,periodEnd,availableFrom,status,text}>}
   *   status: 'prossimo' (non ancora uscito), 'disponibile' (dovrebbe esserci), 'manca' (in ritardo da settimane)
   */
  function expectedDocs(meta, today = new Date().toISOString().slice(0, 10)) {
    const series = [];
    const st = Object.values((meta && meta.statements) || {}).map((s) => s.endDate).filter(Boolean).sort();
    if (st.length) series.push({ kind: 'estratto', label: 'Estratto conto', last: st.at(-1) });
    const pf = Object.values((meta && meta.portfolio) || {}).map((r) => r.periodEnd).filter(Boolean).sort();
    if (pf.length) series.push({ kind: 'rendiconto', label: 'Rendiconto titoli', last: pf.at(-1) });
    const out = [];
    for (const s of series) {
      let d = nextQuarterEnd(s.last);
      for (let guard = 0; guard < 12; guard++) {
        const availableFrom = addDays(d, AVAILABLE_AFTER);
        const status = today < availableFrom ? 'prossimo' : today > addDays(d, LATE_AFTER) ? 'manca' : 'disponibile';
        const text = status === 'prossimo'
          ? `${s.label} al ${fmt(d)}: di solito esce entro il ${fmt(availableFrom)}.`
          : status === 'manca'
            ? `${s.label} al ${fmt(d)}: non l'hai ancora importato. Scaricalo dall'Archivio dell'app Intesa e importalo.`
            : `${s.label} al ${fmt(d)}: dovrebbe essere uscito. Scaricalo dall'Archivio dell'app Intesa e importalo.`;
        out.push({ key: `${s.kind}|${d}`, kind: s.kind, label: s.label, periodEnd: d, availableFrom, status, text });
        if (status === 'prossimo') break;
        d = nextQuarterEnd(d);
      }
    }
    return out;
  }

  g.FinanzeExpected = { expectedDocs, nextQuarterEnd };
})(typeof self !== 'undefined' ? self : globalThis);
