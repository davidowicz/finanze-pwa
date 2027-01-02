# Finanze – dashboard personale (step 1: Intesa Sanpaolo)

PWA che legge gli estratti conto PDF di Intesa Sanpaolo (e, facoltativo, la "Lista movimenti" in Excel) e mostra entrate, uscite, risparmi e investimenti per fase di vita.
Gira tutta nel browser: nessun server, nessuna build, nessuna dipendenza da installare.
I dati stanno sui tuoi dispositivi (IndexedDB) e nel tuo Google Drive, che li tiene uguali ovunque; il repository contiene solo il codice.

## Struttura

| File | Cosa fa |
| --- | --- |
| `index.html`, `css/app.css` | Struttura e aspetto: menu in basso sul telefono, a sinistra sul computer; tema chiaro e scuro |
| `js/app.js` | Schermate (Home, Movimenti, Documenti, sezioni, Impostazioni), import ed export |
| `js/ui.js` | Pezzi dell'interfaccia: icone, riquadri, righe, barre, illustrazioni dei viaggi |
| `fonts/` | Carattere Geist (Vercel, licenza OFL), salvato qui per funzionare offline |
| `js/banks.js` | Banche conosciute e conti distinti: dove cercare i documenti, quali movimenti ed estratti stanno nello stesso conto se l'app ne legge i file (`reads`) e come scaricare ogni documento (`guides`) |
| `js/intesa-pdf.js` | Parser degli estratti conto PDF, con verifica di saldo iniziale e finale |
| `js/intesa.js` | Parser dell'Excel Intesa, chiavi anti-doppione, suggerimento parola chiave |
| `js/categories.js` | Categorie, regole predefinite, logica di categorizzazione |
| `js/portfolio.js` | Rendiconto titoli Intesa (PDF): valore del dossier, versato per strumento, collegamento con i movimenti del conto |
| `js/networth.js` | Patrimonio mese per mese: saldo dei conti, investimenti, TFR e fondo pensione, senza contare due volte lo stesso euro |
| `js/stats.js` | Totali, serie mensili, statistiche per fase, investimenti e piani di accumulo |
| `js/recurring.js` | Ricorrenze, rincari e saldo previsto a fine mese, ricavati da movimenti ed estratti conto |
| `js/charts.js` | Grafici SVG scritti a mano, `euro()` per scrivere gli importi |
| `js/hidden.js` | Importi nascosti con l'occhio |
| `js/db.js` | Archivio IndexedDB |
| `js/sync.js` | Unione dei dati tra dispositivi (solo logica: niente rete né schermate) |
| `privacy.html` | Informativa privacy e condizioni: Google la chiede per pubblicare l'accesso |
| `js/config.js` | ID client Google dell'app, uguale per tutti gli utenti |
| `js/payslip.js` | Buste paga: riconoscimento, mese e nome del file, importi (cedolini Zucchetti, Cineca e a caselle), certificazioni uniche, confronto con il conto |
| `js/sorting.js` | Decide quali PDF su Drive spostare o rinominare quando sincronizzi |
| `js/compare.js`, `js/tax.js` | Confronto annuo tra lavori; IRPEF e detrazioni per anno |
| `js/splitwise.js` | Export CSV dei gruppi Splitwise: lettura, abbinamento ai movimenti del conto, quota tua per casa e viaggi |
| `js/couple.js` | Spese in coppia: cosa si divide, cosa finisce nel file in comune, saldo e pareggi, spese pagate a turno |
| `js/approval.js`, `approvazioni/` | Richiesta di accesso di chi entra per la prima volta; script (Google Apps Script) che avvisa chi gestisce l'app |
| `js/log.js` | Registro degli accessi: passi ed errori, in codice, mandati a chi gestisce l'app |
| `js/drive.js` | Google Drive: accesso, file dei dati dell'app, lettura e riordino della cartella dei documenti |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installazione come app e funzionamento offline |
| `vendor/xlsx.full.min.js` | SheetJS 0.18.5 per leggere i file Excel |
| `vendor/pdfjs/` | pdf.js 6.5 (Mozilla, licenza Apache 2.0) per leggere i PDF |

## Prima volta su Windows

1. Clona il pacchetto ricevuto (o il repository GitHub, se esiste già):
   ```
   git clone finanze-pwa.bundle finanze-pwa
   cd finanze-pwa
   ```
2. Provala sul PC:
   ```
   python -m http.server 8000
   ```
   poi apri http://localhost:8000 nel browser. Il file `index.html` aperto con doppio clic non funziona: serve un server, anche questo minimo.

## Pubblicarla per il telefono (GitHub Pages, gratis)

1. Su github.com crea un repository vuoto, per esempio `finanze-pwa`, senza README. Pubblico va bene: dentro c'è solo codice. GitHub Pages su repository privati richiede un piano a pagamento.
2. Collega e carica:
   ```
   git remote set-url origin https://github.com/<tuo-utente>/finanze-pwa.git
   git push -u origin main
   ```
3. Su GitHub: Settings → Pages → Build and deployment → Source "Deploy from a branch", branch `main`, cartella `/ (root)` → Save.
4. Dopo un minuto l'app è su `https://<tuo-utente>.github.io/finanze-pwa/`.

## Installarla sul Galaxy

Apri l'indirizzo in Chrome → menu ⋮ → "Aggiungi a schermata Home" (o "Installa app"). Si apre a schermo intero e funziona anche offline.

Sul telefono (sotto i 600 px di larghezza, provato a 360×780 come il Galaxy S26):

- le spiegazioni lunghe stanno dietro "Come funziona" / "Come si legge";
- le finestre di modifica salgono dal basso con Annulla e Salva sempre visibili;
- toccando un grafico i valori del mese restano visibili finché non tocchi altrove;
- il tasto Indietro riporta alla schermata da cui sei arrivato e, dalla Home, chiude l'app.

Il foglio di stile parte dal telefono; da 960 px in su valgono le regole in fondo a `css/app.css` ("Struttura: computer").

## Com'è fatta

- **Core, sempre presente:** Home (come sta andando e cosa sistemare), Movimenti, Documenti. Il periodo in alto si sceglie una volta e vale in tutta l'app: anno, fase, ultimi 12 mesi o tutto lo storico.
- **Sezioni, da accendere, spegnere e riordinare:** Patrimonio, Risparmi (con le fasi), Casa, Viaggi, Lavoro, Investimenti, Ricorrenti, Coppia (facoltativa: `optional` in `SECTIONS`, compare quando serve). Stesso schema per tutte: un numero grande, un grafico, un elenco che si apre, la fonte. L'ordine è salvato nel dispositivo e nel backup; spegnere una sezione non cancella i dati.
- **Fonti:** Intesa, buste paga, rendiconti titoli, Splitwise. Alimentano core e sezioni, non hanno una pagina loro.
- **Impostazioni:** Drive, Splitwise, notifiche, categorie, regole, dati presenti, versione.

Per aggiungere una sezione: una riga in `SECTIONS` (`js/app.js`) con nome, domanda, `brief()` per la Home e `draw(main)` per la pagina; icona in `js/ui.js`, colori `--t-<id>` e `--k-<id>` in `css/app.css`.

**Importi nascosti:** l'occhio in testa alle pagine con importi (non a Documenti, Impostazioni e Log) li copre in tutta l'app. Al posto delle cifre, anche nei grafici, ci sono percentuali di un totale detto in alto ("100% = quanto hai guadagnato nel 2026"); i pallini restano solo dove un totale non c'è, per esempio dentro le causali della banca. Vale per il dispositivo (`localStorage`, non sincronizzato) e resta così finché non lo ritocchi. È una copertura per chi guarda lo schermo, non un blocco: i dati sul dispositivo non sono cifrati. Una sezione nuova è coperta da sola se scrive gli importi con `euro()` e costruisce la pagina con `h()`; con `whole()` in `SECTIONS` dichiara il totale a cui riferire le percentuali, e `share(importo, totale)` ne usa un altro per una singola cifra; un campo da compilare con una cifra prende la classe `money`, e un numero che non è un importo ma lo fa capire (le quote di un fondo) va coperto con `isHidden()`.

## Uso

- **Estratti conto:** Documenti → "Carica documenti" → scegli uno o più file, anche tutti quelli della cartella su Google Drive (il selettore di file di Android mostra Drive); sul computer puoi trascinarli. Lo stesso pulsante accetta PDF, Excel di Intesa, CSV di Splitwise e backup. Quelli già importati vengono saltati. Ogni estratto viene controllato: saldo iniziale + movimenti deve dare il saldo finale, altrimenti non viene importato. In "Da controllare" l'app segnala gli estratti mancanti tra uno e l'altro.
- **Condividi verso Finanze:** su Android, con l'app installata, dal PDF aperto nell'app della banca o in Files tocchi Condividi e scegli Finanze: lo legge subito (`share_target` nel manifest, `keepShared` in `sw.js`).
- **Regole e fasi iniziali:** Documenti → "Carica documenti" → `regole-e-fasi.json`. Una volta sola: poi arrivano da Drive su ogni dispositivo.
- **Mesi non ancora in un estratto conto (facoltativo):** app Intesa → Conti → Vai alla sezione → conto → Visualizza tutti → imbuto → Scarica PDF / Excel → Excel, poi "Carica documenti". Quando arriva l'estratto conto dello stesso periodo, i movimenti già presenti dall'Excel vengono riconosciuti (stesso importo, date entro 4 giorni) e non raddoppiano.
- **Categorie:** i movimenti nuovi vengono classificati da regole. Quelli sconosciuti finiscono in "Da sistemare": l'app propone la categoria che hai dato a movimenti con le stesse parole, la confermi con un tocco e, se vuoi, vale anche la prossima volta.
- **Investimenti:** la sezione Investimenti mostra quanto hai versato, ricavandolo solo dai movimenti del conto. Due categorie contano come risparmio investito, non come spesa: "PAC e fondi" (sottoscrizioni, piani di accumulo, titoli dentro Intesa, riconosciuti dalla causale) e "Bonifici per investire" (bonifici verso broker o verso un tuo conto da cui poi investi). I bonifici in uscita da 1.000 € in su non ancora classificati compaiono in "Bonifici grandi da controllare": confermali con un tocco e crea una regola sul beneficiario o sull'IBAN, così i prossimi vengono riconosciuti da soli. Un importo positivo in queste categorie (rimborso quote, vendita, bonifico di ritorno) riduce il versato netto. Il valore di mercato non è ricavabile dall'estratto conto: per quello servono i rendiconti titoli (punto sotto).
- **Dossier titoli:** importa insieme agli estratti conto i PDF "Rendiconto titoli" trimestrali (Archivio di Intesa, documenti del deposito amministrato). In cima alla sezione Investimenti compaiono valore del dossier a fine trimestre, versato netto, guadagno per strumento e un grafico valore/versato. Ogni sottoscrizione del rendiconto viene collegata al movimento del conto con lo stesso importo entro 7 giorni; gli switch tra fondi (rimborso e sottoscrizione dello stesso importo) non passano dal conto e vengono riconosciuti. Gli investimenti usciti dal conto che non sono nel dossier (bonifici verso conti deposito, broker) sono elencati a parte. Le sigle del conto (es. "AB12") prendono il nome del fondo nell'elenco dei piani di accumulo. I versamenti una tantum seguono il periodo scelto in alto, quelli fuori periodo sono elencati sotto; il confronto con il dossier guarda sempre tutto lo storico. Le conferme dei PAC, le valutazioni di coerenza, il rendiconto costi e gli altri documenti degli investimenti vengono riconosciuti e saltati: i loro dati sono già nei rendiconti titoli.
- **Patrimonio:** quanto hai in tutto, mese per mese. Ogni voce usa l'ultimo documento che la riguarda e dice a quando risale; i mesi con un estratto o un rendiconto mancante sono più chiari, e "Cosa manca" elenca i periodi scoperti.
  - *Conto:* i saldi degli estratti conto in PDF; in mezzo, e dopo l'ultimo, si ricavano dai movimenti. L'Excel da solo non basta: non riporta il saldo.
  - *Investimenti:* il valore dei rendiconti titoli, più i versamenti usciti dal conto dopo. Senza rendiconti conta quanto hai versato. Un acquisto già nel rendiconto ma non ancora negli estratti caricati viene tolto, così non conta due volte.
  - *TFR in azienda:* il progressivo stampato sui cedolini Zucchetti (fondo al 31/12, rivalutazione e quota dell'anno, meno quanto è andato al fondo pensione e gli anticipi); con gli altri cedolini la somma delle quote lette. Quando comincia un lavoro nuovo, il TFR di quello finito non conta più.
  - *Fondo pensione:* le buste paga riportano solo i versamenti. Il valore vero si scrive a mano ("Scrivi quanto vale") con la sua data; i versamenti successivi si aggiungono da soli. Lo stesso vale per "Altri conti e broker".
  - I "Trasferimenti interni" verso conti che l'app non vede non sono contati, ma segnalati. Case, debiti e mutui non ci sono. TFR e fondo sono al lordo delle tasse.
- **Cedole e plusvalenze:** il PDF "Cedole, dividendi, proventi e/o capitale" di Intesa viene letto: in Investimenti compaiono gli importi incassati per strumento, anche prima che arrivi l'estratto conto con l'accredito. Quando arriva, l'accredito viene abbinato (entro 7 giorni) e non conta due volte. Nelle entrate della Home entra solo il movimento del conto. Il capitale rimborsato non conta come guadagno. Cedole e plusvalenze entrano nel guadagno totale e in quello del loro strumento, e in "Cosa hai" si vedono gli accrediti di ognuno.
- **Ricorrenti:** la sezione riconosce da sola abbonamenti, spese fisse, stipendi e piani di accumulo: per ogni controparte prova il ritmo suggerito dalle date dei suoi movimenti e lo accetta se ne spiega almeno l'80% circa. Nessun elenco di nomi o cadenze nel codice. Un prezzo fermo che cambia e resta cambiato compare in "Rincari"; una serie che non si vede più esce dalla previsione e va in "Non si vedono più". Toccando una voce puoi toglierla o farla contare ancora (`meta.ui.recurring`, sincronizzato).
- **Previsioni passate:** ogni previsione mostrata resta salvata (`meta.forecasts`, chiave `data prevista|ultimo dato`, sincronizzata): con un documento nuovo ne nasce un'altra e quella di prima non cambia più. Quando un estratto conto copre la data prevista, la sezione mostra previsto e vero. Per i trimestri precedenti la previsione si rifà usando solo i dati di allora (`replay` in `js/recurring.js`).
- **Saldo previsto:** parte dall'ultimo saldo scritto in un estratto conto, più i movimenti Excel successivi se non c'è un buco, e arriva a fine mese con le ricorrenze attese (il netto vero per le buste paga già caricate) e le altre spese, stimate da periodi della stessa durata nell'ultimo anno. È una stima, con un intervallo: spese e spostamenti straordinari restano fuori. Con più conti, ognuno parte dal suo ultimo saldo.
- **Buste paga:** si importano con lo stesso "Carica documenti" e finiscono su Drive in `buste paga/<datore>/`, con nome `2026-10 Busta paga.pdf` (o `2026-12 Busta paga tredicesima.pdf`). Il riconoscimento usa le parole tipiche di un cedolino, non il layout di un datore preciso. In "Mese delle buste paga" puoi correggere mese e tipo prima di salvare; scansioni e PDF con password non si possono leggere, ma li archivi spuntando "È una busta paga" e indicando il mese. Dai cedolini Zucchetti, da quelli degli atenei (Cineca) e da un formato a caselle con "Importo da pagare" legge anche gli importi, e li salva solo se competenze, trattenute e netto tornano: in Lavoro "Dal lordo al netto" con l'accredito trovato sul conto, in Investimenti i versamenti al fondo pensione Fon.Te. (TFR, quota dell'azienda, quota tua). Entrate e tasso di risparmio restano calcolati sui movimenti del conto. Per un altro formato va esteso `payslipAmounts` in `js/payslip.js`, alzando `READER`: le buste paga già archiviate vengono rilette alla sincronizzazione successiva. Se dello stesso cedolino ci sono due versioni, gli importi contano una volta sola e la seconda viene archiviata con "(2)". Le Certificazioni Uniche vanno nella stessa cartella del datore, con l'anno dei redditi nel nome (`2025 Certificazione unica.pdf`): sono solo archiviate.
- **Confronto tra lavori:** in Lavoro, "Quanto vale un anno di lavoro" riporta ogni lavoro a dodici mesi pieni: tutte le mensilità, detrazioni e bonus che spettano, addizionali, TFR e fondo pensione. I dati (lordo, mensilità, contributi, fondo) arrivano dall'ultima busta paga piena (senza paga base in busta, dal mese tipico dell'ultimo anno); un tirocinio, tassato ma senza contributi, non ha tredicesima né TFR; dove c'è solo il conto si usa la media degli accrediti. "Correggi i dati" corregge un valore, "Aggiungi un'offerta" confronta un lavoro ipotetico. È una stima: non considera altri redditi, familiari a carico o detrazioni per spese. Le regole fiscali stanno in `js/tax.js`, una riga per anno; le mensilità per contratto nazionale (codice CNEL) in `js/compare.js`.
- **Entrate:** gli stipendi contano nel mese di competenza ("competenze mese di giugno" accreditate a luglio vanno a giugno). Il tasso di risparmio è calcolato sul reddito da lavoro (stipendi e compensi); aiuti di famiglia, rimborsi e altre entrate sono "entrate straordinarie" e restano fuori dal tasso. I mesi in fondo ai dati senza stipendio ancora arrivato sono esclusi da medie e grafici. In Lavoro, "Stipendio e scatti" separa gli aumenti che durano dagli importi una tantum.
- **Investimenti ricorrenti e una tantum:** i PAC (stessa causale ripetuta almeno tre volte) sono "PAC al mese"; sottoscrizioni singole e bonifici per investire sono "una tantum".
- **Fasi:** inserisci nome, inizio e fine di ogni fase in Risparmi; la fase in corso può restare senza fine. Le medie dividono per i mesi che hanno movimenti, quindi un estratto mancante non le abbassa.
- **Più dispositivi:** accedi con Google e ritrovi tutto (vedi "Stessi dati su ogni dispositivo"). `localhost` e GitHub Pages contano come due dispositivi.
- **Prossimi documenti:** la PWA legge nel testo di ogni PDF della banca il periodo e la data di emissione, ne ricava ogni quanto esce quel tipo di documento e quanti giorni ci mette, e in Documenti propone un avviso per l'uscita presunta del prossimo. Non ci sono date scritte nel codice: una serie nuova compare da sola e una che si interrompe sparisce (`js/periodic.js` legge, `js/expected.js` prevede). Con gli avvisi accesi e l'app installata, Chrome su Android controlla circa una volta al giorno anche ad app chiusa (dipende da Chrome e da quanto usi l'app: non è garantito). In Impostazioni → Notifiche c'è l'elenco degli avvisi attivi: toccandone uno scegli quando arriva (da una settimana prima a due dopo l'uscita presunta) e se si ripete finché non carichi il documento.
- **Casa e viaggi, spese divise (Splitwise):** su Splitwise apri un gruppo, ingranaggio, "Export as spreadsheet". Il CSV si carica da Documenti, come gli altri, oppure si mette su Drive nella sottocartella `splitwise`, che Sincronizza legge da sola. Le API di Splitwise non si possono chiamare dal browser (niente CORS). Il file non contiene il nome del gruppo: si usa quello del file se non è un generico `export (3).csv`, altrimenti lo proponiamo noi e si corregge con "Modifica", come il tipo (casa, viaggio, spese miste e più viaggi, non contare). Un gruppo esportato di nuovo si aggiorna, non raddoppia. Se il riordino è attivo, Sincronizza rinomina su Drive gli `export (3).csv` dei gruppi a cui hai dato un nome.
- **Più viaggi in un gruppo solo:** un gruppo di spese miste viene diviso in viaggi, riconosciuti da date ravvicinate con voli, alloggi o trasporti, comprese le prenotazioni dei 3 mesi prima. In Impostazioni → Splitwise, sotto il gruppo, si correggono nome, date e spese di ogni viaggio, se ne aggiungono o se ne tolgono. Il resto conta nelle categorie di tutti i giorni. Riesportando il gruppo si aggiungono solo i viaggi nuovi. I gruppi importati con versioni precedenti si aggiornano da soli all'apertura.
- **Dentro ogni viaggio:** in Viaggi ogni viaggio si apre e mostra la tua quota per categoria, dalle icone di Splitwise. Le spese "Generali" si leggono dalla descrizione, e se non dice niente vanno in "Altro".
- **Dentro le spese di casa:** in Casa ogni voce si apre: sotto-voci (affitto, condominio, Tari, luce, gas, internet…), media al mese, andamento mese per mese e singole spese. La spesa alimentare mostra l'andamento e porta ai movimenti.
- **Coppia:** in Casa o in un viaggio, "Aggiungi una persona". L'app cerca tra i movimenti le spese da dividere e chiede conferma: in una casa la risposta vale per quella controparte, anche per i pagamenti futuri; in un viaggio vale per la singola spesa. Il saldo somma quanto ha pagato ognuno, la quota (metà, o quella scelta per ogni luogo) e i pareggi.
  - *Bonifici tra i due:* si riconoscono dal nome e diventano pareggi, non spese. Se hanno già una categoria precisa (es. Affitto) restano come sono, perché possono essere la tua parte di una spesa che l'app non vede: si cambia dalla scheda del movimento. Lo stesso bonifico visto dai due conti conta una volta.
  - *Splitwise:* le spese già conciliate con un gruppo non vengono proposte, e quelle dell'altra persona che sono già su Splitwise non contano due volte. La data di partenza proposta è il giorno dopo l'ultima spesa nei gruppi. Un viaggio di Splitwise può continuare qui: resta una scheda sola.
  - *Se l'altra persona non ha dati:* si possono scrivere a mano le spese che ha pagato, anche ripetute ogni mese. Quando arriva il movimento vero (stesso importo, entro 10 giorni) prende il suo posto.
  - *Ricorrenti:* l'affitto pagato a turno è una serie sola, e nel saldo previsto pesa per la parte che paghi tu (le ultime tre tutte dell'altra persona: zero). Una serie che si è fermata si può segnare "La paga un'altra persona".
- **Google Foto:** Google non permette più alle app di leggere la libreria, quindi le foto non si caricano da sole. A ogni viaggio si collega il link di un album; senza album il pulsante "Cerca le foto" apre Google Foto sul mese del viaggio.
  - Casa e Viaggi seguono il periodo scelto: la tua quota delle spese divise, chiunque le abbia pagate, più quello che hai pagato solo tu dal conto. I pagamenti fatti nei giorni di un viaggio e categorizzati "Viaggi" finiscono in quel viaggio.
  - Nei totali ogni spesa divisa conta per la tua quota: al movimento del conto si aggiunge una rettifica pari al tuo saldo in quella spesa (pagato meno quota), e i pareggi trovati sul conto non contano. Le rettifiche valgono solo nei mesi con movimenti e si vedono in Movimenti filtrando per categoria. La spunta "Nei totali conta la mia quota" le spegne.
  - Una caparra persa e divisa rettifica il mese in cui il deposito è uscito dal conto. Il file riporta solo i saldi: se una spesa l'hanno pagata in più persone, tu compreso, la tua quota è stimata da quella degli altri (i totali restano esatti). Le spese in valuta diversa dall'euro non sono contate.
- **Copia dei dati:** facoltativa, perché i dati sono già su Drive. Impostazioni → Dati presenti → "Scarica una copia" crea un file da tenere dove vuoi; per rimetterlo si usa "Carica documenti", che lo unisce a quello che c'è: vince la modifica più recente, e una copia vecchia non annulla le correzioni fatte dopo.

## Stessi dati su ogni dispositivo

Google Drive fa da archivio comune: nessun server. Ogni dispositivo ha la sua copia, che funziona anche offline, e la unisce a un file nello spazio nascosto dell'app nel Drive della persona (`appDataFolder`, file `finanze-dati.json.gz`).

- **Cosa c'è dentro:** movimenti con le categorie scelte a mano, categorie nuove, regole, fasi, gruppi Splitwise e viaggi, dati letti da rendiconti, cedole e buste paga, correzioni ai lavori, avvisi scelti, ordine delle sezioni, cartella dei documenti e quali PDF sono già stati letti. Restano sul singolo dispositivo il permesso di Google, quello per le notifiche e l'elenco degli ultimi caricamenti.
- **Quando:** a ogni Sincronizza della Home (sul computer nel menu a sinistra), che controlla anche se c'è una versione nuova dell'app e la apre. Google dà al browser un permesso di un'ora, e rinnovarlo richiede un tocco: in quell'ora le modifiche partono da sole dopo pochi secondi e quelle degli altri dispositivi arrivano quando apri l'app. Scaduta l'ora, l'app scrive "Modifiche da sincronizzare" finché non tocchi Sincronizza.
- **Come si uniscono:** l'app confronta ogni voce con l'ultima versione sincronizzata. Quello che è cambiato da una parte sola passa dall'altra, cancellazioni comprese; se la stessa voce è cambiata in due posti vale la modifica più recente, e una categoria scelta a mano vince sempre su una automatica. I movimenti non vengono mai cancellati. La prima volta su un dispositivo i dati si sommano, senza togliere niente, e l'app mette da parte una copia di com'era prima (Impostazioni → Dati presenti).
- **Due dispositivi che salvano insieme:** il file ricorda i salvataggi precedenti. Se uno è stato sovrascritto, l'app se ne accorge e torna a sommare invece di cancellare. Lo stesso se il file su Drive sparisce: lo ricrea dai dati del dispositivo.
- **Un account per dispositivo:** con dati già presenti l'app rifiuta un altro account Google, per non mescolare due persone. Prima si cancellano i dati dal dispositivo (Impostazioni → Dati presenti).
- **Per togliere i dati da Drive:** drive.google.com → Impostazioni → Gestisci app → Finanze PWA → elimina i dati nascosti dell'app. Scollegare l'app da Drive li elimina allo stesso modo.

Un dato nuovo da sincronizzare si aggiunge in `pack` e `unpack` (`js/sync.js`). Se cambia il significato di quelli esistenti va alzato `STATE_VERSION`: le versioni vecchie dell'app smettono di scrivere finché non si aggiornano.

**Utenti nuovi.** Chi apre l'app vuota vede una schermata con il solo "Accedi con Google"; poi l'app crea la cartella `finanze` nel suo Drive, chiede la banca, mostra dove scaricare ogni tipo di documento (la stessa guida resta in Documenti → "Dove trovo i documenti") e, quando li carica, li salva da sola su Drive.

**Approvazione.** Se `APPROVAL_URL` in `js/config.js` è compilato, prima di tutto questo la persona fa la richiesta di accesso (vedi "Approvare chi entra").

**Due livelli di permesso** (`wholeDrive` in `js/app.js`, `authorize` in `js/drive.js`):

- *Solo i file dell'app* (`drive.file` + `drive.appdata`), per chi comincia. Google non li considera sensibili: con il progetto pubblicato non servono verifica né utenti di test, e non compare l'avviso "app non verificata". L'app non vede i PDF messi a mano su Drive.
- *Tutto Drive* (`drive` o `drive.readonly`), per chi aveva già una cartella prima della v31 o lo accende in Impostazioni → Google Drive → "Metto i PDF su Drive a mano". Google mostra l'avviso, e finché l'app non è verificata possono darlo al massimo 100 persone.

La scelta è nei dati sincronizzati (`access`), quindi vale su tutti i dispositivi.

## Approvare chi entra

La prima volta l'app chiede a Google solo chi è la persona (un ID token: email e nome, nessun accesso a Drive) e lo manda allo script in `approvazioni/`, che gira nell'account Google di chi gestisce l'app. Arriva una mail con un link: la pagina ha i pulsanti Approva e Rifiuta, e lo stesso link serve dopo per cambiare idea o cancellare i dati di quella persona. Chi aspetta riapre l'app e continua. L'account che ha installato lo script è approvato da solo.

- **Cosa non fa:** il controllo sta nel browser, perché l'app non ha un server. Chi sa modificare il codice lo salta, ma trova un'app vuota che lavora sul suo Drive. Chi ha già collegato un account su un dispositivo non viene fermato, neanche se poi gli togli l'approvazione.
- **Dove sono gli indirizzi:** nelle proprietà dello script (Impostazioni progetto → Proprietà script), mai nel repository. Lo script risponde solo alle firme di Google date a questa app e accetta al massimo 20 richieste nuove al giorno.

**Log dell'app.** Il pannello sta in `#pannello` (da Impostazioni, dopo il primo accesso): mostra a che punto è ogni persona e tutti i log, dal più recente, con i filtri per persona e per errori. Si apre con l'accesso Google dell'account che ha installato lo script: a ogni altro account lo script risponde di no. L'app manda solo parole di un elenco chiuso (`STEPS` e `AREAS` in `js/log.js`, le stesse in `Codice.gs`, che scarta il resto): mai il testo di un errore, che può contenere nomi di file o causali. Un errore non previsto arriva come `TypeError:app.js:2391`, cioè tipo, file e riga della versione indicata. Ogni passo parte una volta per dispositivo, ogni errore al massimo una volta al giorno. Chi è stato approvato prima della versione 42 deve prima accettare un avviso; tutti possono spegnerlo in Impostazioni. I dispositivi già collegati prima dell'approvazione (versione 41) non hanno una richiesta e non mandano niente. Le righe stanno nelle proprietà `l:…` dello script e quelle con più di 90 giorni si cancellano quando si apre il pannello. Una parola nuova va aggiunta in tutti e due i file.

Per installarlo: su https://script.google.com crea un progetto, incolla `approvazioni/Codice.gs` e `approvazioni/appsscript.json` (in Impostazioni progetto attiva "Mostra il file manifest"), poi Esegui il deployment → Nuovo deployment → App web, eseguita come te e aperta a chiunque. Autorizza i permessi e copia l'indirizzo che finisce con `/exec` in `APPROVAL_URL`. Dopo una modifica allo script usa Gestisci deployment → Modifica → Nuova versione: così l'indirizzo non cambia. Con `APPROVAL_URL` vuoto entra chiunque abbia il link.

## Spese in coppia tra due account

Ognuno resta nel suo account. Chi invita crea nel suo Drive un solo file, `Finanze, spese in coppia.json`, condiviso in scrittura con l'indirizzo dell'altra persona e con nessun altro. Ognuno riscrive soltanto la sua parte, ricavata dai suoi movimenti (`myPart` in `js/couple.js`): quindi non ci sono conflitti da risolvere. Le scelte private (cosa dividere) stanno nei dati sincronizzati, in `meta.couple`.

- **Cosa c'è nel file:** data, descrizione breve senza IBAN e numeri lunghi, categoria e importo delle spese dei luoghi in comune, i bonifici tra i due, i nomi e la data dell'ultimo movimento. Nient'altro.
- **L'invito** è un link dell'app con l'ID del file: lo manda la persona. Da solo non apre niente, serve l'account invitato.
- **Prima apertura:** con il permesso `drive.file` l'app non vede un file creato da un altro account, anche se è condiviso, finché la persona non lo sceglie nella finestra di Google (Google Picker). Succede una volta. Nella console va abilitata la "Google Picker API": Libreria → Google Picker API → Abilita. La chiave API è facoltativa (`PICKER_KEY` in `js/config.js`). Chi ha dato l'accesso a tutto Drive non vede questo passaggio.

## Google Drive

La PWA legge da sola la cartella Drive degli estratti conto: un tocco su Sincronizza Drive, in Documenti, importa i PDF nuovi o cambiati. Una PWA non può guardare la cartella da chiusa: il controllo avviene quando la apri e tocchi Sincronizza Drive; dopo 7 giorni dall'ultimo controllo la Home te lo ricorda.

1. Vai su https://console.cloud.google.com e crea un progetto, per esempio "Finanze PWA".
2. API e servizi → Libreria → cerca "Google Drive API" → Abilita.
3. Google Auth Platform: in Branding metti come home page `https://davidowicz.github.io/finanze-pwa/`, come privacy policy `https://davidowicz.github.io/finanze-pwa/privacy.html` e come termini `https://davidowicz.github.io/finanze-pwa/privacy.html#condizioni`. In Pubblico scegli "Esterno" e poi "Pubblica app": in "Testing" entrano solo gli utenti di test, tutti vedono un avviso e il permesso scade ogni 7 giorni. In Accesso ai dati aggiungi gli scope `https://www.googleapis.com/auth/drive.file`, `https://www.googleapis.com/auth/drive`, `https://www.googleapis.com/auth/drive.readonly` e `https://www.googleapis.com/auth/drive.appdata` (lo spazio nascosto con i dati dell'app).
4. Credenziali → Crea credenziali → ID client OAuth → tipo "Applicazione web". In "Origini JavaScript autorizzate" metti `https://davidowicz.github.io` e, per le prove sul PC, `http://localhost:8000`.
5. Copia l'ID client (finisce con `.apps.googleusercontent.com`) in `js/config.js`. Identifica l'app, non una persona: è uno solo per tutti gli utenti, è pubblico e non può stare su Drive, perché serve proprio per accedere a Drive.
6. Apri l'app e tocca "Accedi con Google".

La cartella può avere sottocartelle (es. `finanze/estratti conto`, `finanze/investimenti/rendiconti titoli`): la PWA le legge fino a tre livelli, tranne quelle il cui nome inizia con `_` (es. `_da_eliminare`).

**File messi a mano.** Puoi trascinare i PDF ovunque dentro la cartella (anche nella radice): a ogni "Sincronizza Drive" quelli fuori posto vengono spostati nella cartella giusta e rinominati.

- Un file già nella cartella giusta non si sposta, nemmeno se sta in una sottocartella creata da te; viene rinominato solo se il nome non comincia con una data (le buste paga solo se non hanno il formato `2026-10 Busta paga.pdf`).
- Se il mese di una busta paga non è chiaro, la PWA lo chiede. Ogni datore ha la sua sottocartella: se manca viene creata con la prima parola del nome (per gli atenei `polito`, `unibo`…), se ne hai già fatta una, anche abbreviata, viene usata quella. Scansioni e PDF con password vanno messi in `buste paga` o già nella sottocartella del datore: lì la PWA sa già cosa sono e chiede solo il mese.
- I doppioni e i PDF non riconosciuti restano dove sono. Niente viene cancellato.
- Il riordino chiede a Google il permesso di scrittura (scope `https://www.googleapis.com/auth/drive`). Per tornare alla sola lettura togli la spunta "Riordina i file quando sincronizzo".

Cose da sapere: con l'accesso a tutto Drive Google mostra l'avviso "app non verificata" (Avanzate → Vai a Finanze PWA). L'accesso dura un'ora per volta, vale anche se chiudi e riapri l'app e resta solo nel browser (non nel backup). Dopo la prima volta l'app ricorda l'account e Google non chiede più quale usare.

## Modificare il codice

Non c'è nessuna build: modifichi i file, ricarichi la pagina, fai commit e push.

```
python -m http.server 8000     # prova in locale
git add -A
git commit -m "descrizione della modifica"
git push
```

GitHub Pages pubblica in circa un minuto. Il telefono prende la nuova versione la prossima volta che apre l'app con la connessione attiva (il service worker scarica prima dalla rete e usa la cache solo offline). Se aggiungi un nuovo file `.js` o `.css`, aggiungilo anche alla lista `FILES` in `sw.js`, così funziona offline.

Dove mettere le mani per le modifiche più probabili:

- nuove regole predefinite o categorie → `js/categories.js` (`DEFAULT_RULES`, `CATEGORIES`);
- nuove sezioni → `SECTIONS` in `js/app.js`; nuovi grafici → `js/charts.js`; colori → le variabili in cima a `css/app.css`;
- formato dell'Excel cambiato da Intesa → `js/intesa.js` (`HEADER_SYNONYMS`).

Prima di cambiare `baseKey` o `assignIds` in `js/intesa.js`, attenzione: le chiavi già salvate non corrisponderebbero più e i prossimi import creerebbero doppioni.

## Formato del file storico e del backup

```json
{
  "app": "finanze-pwa",
  "version": 1,
  "transactions": [
    { "id": "2024-03-12|-2350|...#1", "date": "2024-03-12", "amount": -23.5, "op": "Esselunga",
      "details": "Pagamento effettuato su POS ...", "account": "Conto XME", "bankCategory": "",
      "source": "pdf", "historyCategory": "Spesa alimentare", "category": "Spesa alimentare", "categorySource": "history" }
  ],
  "rules": [{ "id": "...", "pattern": "ESSELUNGA", "category": "Spesa alimentare" }],
  "phases": [{ "id": "...", "name": "Primo lavoro", "start": "2021-01-01", "end": "2021-08-31" }],
  "meta": { "historyCutoff": "2025-11-30" }
}
```

Gli importi sono negativi per le uscite. `investReviewed: true` marca un bonifico grande che hai indicato come non investimento. `historyCategory` è la categoria decisa durante l'import storico: vince sulle regole predefinite, ma non sulle tue regole né sulle scelte manuali.

## Note

- SheetJS 0.18.5 è l'ultima versione su npm; le versioni più recenti (con alcune correzioni di sicurezza per file Excel costruiti ad arte) si scaricano da https://cdn.sheetjs.com e basta sostituire `vendor/xlsx.full.min.js`. Qui l'app legge solo file scaricati dalla tua banca, quindi il rischio è basso.
- Non fare commit di file con i tuoi dati: `.gitignore` esclude già backup, storico ed Excel.
