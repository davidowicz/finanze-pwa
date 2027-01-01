// Banche che l'app conosce e conti distinti tra loro. Chi ha conto e carta prepagata ha due saldi e due serie di
// estratti: tenerli separati evita che un pagamento della carta passi per doppione di uno del conto.
// Script classico (non modulo), come expected.js: lo usano sia la PWA sia il service worker. Espone globalThis.FinanzeBanks.
(function (g) {
  // where: dove si cercano i documenti, per completare "cercalo …".
  // reads: l'app sa leggere i suoi file. Se no, chi la sceglie vede un avviso e i suoi Excel vengono rifiutati.
  // guides: come scaricare ogni tipo di documento: { name, use (a cosa serve), steps, note }. Il primo è quello da cui partire.
  const BANKS = {
    intesa: { name: 'Intesa Sanpaolo', where: 'nell\'Archivio dell\'app Intesa', reads: true, guides: [
      { name: 'Estratto conto', use: 'Entrate, spese e risparmi',
        steps: ['Nell\'app Intesa tocca Altro, poi Archivio, scheda Documenti.', 'Cerca “estratto conto” e apri quello che ti serve.', 'Tocca Condividi PDF e salvalo sul telefono.'],
        note: 'Di solito ne esce uno ogni tre mesi. Dal computer: Archivio nel menu in alto, poi Documenti.' },
      { name: 'Movimenti recenti', use: 'I mesi non ancora in un estratto conto',
        steps: ['Nell\'app Intesa apri Conti, poi Vai alla sezione e scegli il conto.', 'Tocca Visualizza tutti, poi l\'imbuto dei filtri.', 'Scegli Scarica PDF / Excel, poi Excel.'],
        note: 'Facoltativo. Quando arriva l\'estratto conto, l\'app riconosce i movimenti già presenti.' },
      { name: 'Rendiconto titoli', use: 'Quanto valgono i tuoi investimenti',
        steps: ['Nell\'app Intesa tocca Altro, poi Archivio, scheda Documenti.', 'Cerca “rendiconto titoli” e apri quello che ti serve.', 'Tocca Condividi PDF e salvalo sul telefono.'],
        note: 'Solo se hai fondi o titoli. Di solito ne esce uno ogni tre mesi.' },
      { name: 'Cedole e dividendi', use: 'Quanto ti hanno versato gli investimenti',
        steps: ['Nello stesso Archivio cerca “cedole”.', 'Apri il documento, tocca Condividi PDF e salvalo sul telefono.'],
        note: 'Solo se hai titoli che pagano cedole o dividendi.' },
    ] },
    poste: { name: 'Poste Italiane', where: 'su poste.it, in Documenti e contratti', reads: false, guides: [
      { name: 'Estratto conto BancoPosta', use: 'Entrate, spese e risparmi',
        steps: ['Apri poste.it dal browser ed entra in Area personale: dall\'app può non esserci.', 'Scegli Documenti e contratti, poi Documenti.', 'Scegli il conto, apri Rendicontazioni e scarica i PDF.'],
        note: 'Di solito ne esce uno ogni tre mesi e restano online gli ultimi 36 mesi. Se l\'elenco è vuoto, attiva l\'estratto conto online da Modifica impostazioni, sempre lì: è gratuito.' },
      { name: 'Postepay Evolution', use: 'Le spese fatte con la carta',
        steps: ['Su poste.it, in Area personale, apri la carta e la lista dei movimenti.', 'Scorri fino in fondo e scegli Excel o PDF.', 'Per l\'anno intero: Documenti e contratti, Documenti, la carta, Rendicontazioni.'],
        note: 'Il rendiconto della carta esce una volta l\'anno e resta online 13 mesi. I nomi dei menu possono essere un po\' diversi.' },
      { name: 'Libretto postale', use: 'I risparmi sul libretto',
        steps: ['Su poste.it, in Area personale, apri Risparmio Postale.', 'Scorri fino a Elenco movimenti e scegli Scarica PDF o Scarica Excel.'],
        note: 'I nomi dei menu possono essere un po\' diversi.' },
      { name: 'Fondi, polizze e titoli', use: 'Quanto valgono i tuoi investimenti',
        steps: ['Cerca il rendiconto in Area personale, Documenti e contratti, Documenti.', 'Se non c\'è, chiedi al tuo consulente in ufficio postale dove lo ricevi.'],
        note: 'Non abbiamo ancora un percorso sicuro per questi documenti.' },
      { name: 'Fondo pensione', use: 'Quanto hai messo da parte per la pensione',
        steps: ['Entra nell\'Area Riservata assicurativa di Poste Vita, dal sito o dall\'app Poste Italiane.', 'Cerca la comunicazione annuale sulla tua posizione e scarica il PDF.'],
        note: 'Non abbiamo ancora un percorso sicuro per questo documento.' },
    ] },
  };
  // Documenti che non dipendono dalla banca.
  const OTHERS = [
    { name: 'Busta paga', use: 'Stipendio, trattenute, TFR e fondo pensione',
      steps: ['Scarica il PDF dal portale o dalla mail del tuo datore di lavoro.', 'Caricalo così com\'è: l\'app riconosce mese e datore.'], note: 'Serve il PDF originale, non una foto.' },
    { name: 'Gruppo Splitwise', use: 'Spese di casa e viaggi divise con altri',
      steps: ['Dal sito splitwise.com: apri il gruppo, tocca l\'ingranaggio, poi “Export as spreadsheet”.', 'Dall\'app: apri il gruppo, scorri il menu in alto verso destra e tocca “Export”.'] },
  ];
  // Un dato senza banca è di Intesa: l'app all'inizio leggeva solo quella.
  const bankOf = (x) => BANKS[x?.bank] || BANKS.intesa;
  // Conto a cui appartiene un movimento o un estratto. Intesa resta un conto solo: PDF ed Excel lo chiamano in modi diversi.
  const accountKey = (x) => (!x?.bank || x.bank === 'intesa' ? 'intesa' : `${x.bank}|${x.account || ''}`);
  // " Poste Italiane, Carta" da aggiungere ai nomi dei documenti; vuoto per Intesa, che resta com'era.
  const accountLabel = (x) => (accountKey(x) === 'intesa' ? '' : ` ${[bankOf(x).name, x.account].filter(Boolean).join(', ')}`);
  g.FinanzeBanks = { BANKS, OTHERS, bankOf, accountKey, accountLabel };
})(typeof self !== 'undefined' ? self : globalThis);
