// Banche che l'app conosce e conti distinti tra loro. Chi ha conto e carta prepagata ha due saldi e due serie di
// estratti: tenerli separati evita che un pagamento della carta passi per doppione di uno del conto.
// Script classico (non modulo), come expected.js: lo usano sia la PWA sia il service worker. Espone globalThis.FinanzeBanks.
(function (g) {
  // where: dove si cercano i documenti, per completare "cercalo …".
  // steps: come scaricare gli estratti conto, mostrato a chi comincia; una banca compare lì solo quando l'app sa leggerla.
  const BANKS = {
    intesa: { name: 'Intesa Sanpaolo', where: 'nell\'Archivio dell\'app Intesa',
      steps: ['Nell\'app Intesa tocca Altro, poi Archivio, scheda Documenti.', 'Cerca “estratto conto”, aprine uno e tocca Condividi PDF, poi salvalo sul telefono. Ripeti per ogni trimestre che vuoi vedere.'] },
    poste: { name: 'Poste Italiane', where: 'su poste.it, in Documenti e contratti' },
  };
  // Un dato senza banca è di Intesa: l'app all'inizio leggeva solo quella.
  const bankOf = (x) => BANKS[x?.bank] || BANKS.intesa;
  // Conto a cui appartiene un movimento o un estratto. Intesa resta un conto solo: PDF ed Excel lo chiamano in modi diversi.
  const accountKey = (x) => (!x?.bank || x.bank === 'intesa' ? 'intesa' : `${x.bank}|${x.account || ''}`);
  // " Poste Italiane, Carta" da aggiungere ai nomi dei documenti; vuoto per Intesa, che resta com'era.
  const accountLabel = (x) => (accountKey(x) === 'intesa' ? '' : ` ${[bankOf(x).name, x.account].filter(Boolean).join(', ')}`);
  g.FinanzeBanks = { BANKS, bankOf, accountKey, accountLabel };
})(typeof self !== 'undefined' ? self : globalThis);
