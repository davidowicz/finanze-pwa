# Finanze – dashboard personale (step 1: Intesa Sanpaolo)

PWA che legge la "Lista movimenti" esportata da Intesa Sanpaolo e mostra entrate, uscite e risparmi per fase di vita.
Gira tutta nel browser: nessun server, nessuna build, nessuna dipendenza da installare.
I movimenti restano nel dispositivo (IndexedDB); il repository contiene solo il codice.

## Struttura

| File | Cosa fa |
| --- | --- |
| `index.html`, `css/app.css` | Interfaccia, tema chiaro e scuro |
| `js/app.js` | Viste (Panoramica, Fasi, Movimenti, Importa, Regole), import ed export |
| `js/intesa.js` | Parser dell'Excel Intesa, chiavi anti-doppione, suggerimento parola chiave |
| `js/categories.js` | Categorie, regole predefinite, logica di categorizzazione |
| `js/stats.js` | Totali, serie mensili, statistiche per fase, investimenti e piani di accumulo |
| `js/charts.js` | Grafici SVG scritti a mano |
| `js/db.js` | Archivio IndexedDB |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installazione come app e funzionamento offline |
| `vendor/xlsx.full.min.js` | SheetJS 0.18.5 per leggere i file Excel |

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

## Uso

- **Storico, una volta sola:** Importa → "Importa storico o backup" → il file `.json` preparato da Claude.
- **Ogni mese:** app Intesa → Conti → Vai alla sezione → conto → Visualizza tutti → imbuto (dal 1° del mese scorso a oggi) → Scarica PDF / Excel → Excel. Poi nella PWA: Importa → "Importa Excel Intesa". I doppioni vengono scartati, i movimenti non ancora contabilizzati vengono ignorati e arrivano col prossimo import.
- **Categorie:** i movimenti nuovi vengono classificati da regole. Quelli sconosciuti finiscono in "Da categorizzare": li assegni con un tocco e puoi creare una regola che vale anche per il futuro.
- **Investimenti:** la scheda Investimenti mostra quanto hai versato, ricavandolo solo dai movimenti del conto. Due categorie contano come risparmio investito, non come spesa: "PAC e fondi" (sottoscrizioni, piani di accumulo, titoli dentro Intesa, riconosciuti dalla causale) e "Bonifici per investire" (bonifici verso broker o verso un tuo conto da cui poi investi). I bonifici in uscita da 1.000 € in su non ancora classificati compaiono in "Bonifici grandi da verificare": confermali con un tocco e crea una regola sul beneficiario o sull'IBAN, così i prossimi vengono riconosciuti da soli. Un importo positivo in queste categorie (rimborso quote, vendita, bonifico di ritorno) riduce il versato netto. Il valore di mercato degli investimenti non è ricavabile dall'estratto conto.
- **Fasi:** inserisci nome, inizio e fine di ogni fase nella scheda Fasi. Tutti i confronti partono da lì.
- **Backup:** Importa → "Esporta backup", poi salva il file su Drive. I dati vivono solo nel browser che li ha importati: senza backup, cancellare i dati di Chrome li cancella. Per vedere gli stessi dati sul PC, importa lì lo stesso backup.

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
- nuovi grafici o schede → `js/app.js` (funzioni `renderOverview`, `renderPhases`) e `js/charts.js`;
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
  "phases": [{ "id": "...", "name": "Stage a Milano", "start": "2021-01-01", "end": "2021-08-31" }],
  "meta": { "historyCutoff": "2025-11-30" }
}
```

Gli importi sono negativi per le uscite. `investReviewed: true` marca un bonifico grande che hai indicato come non investimento. `historyCategory` è la categoria decisa durante l'import storico: vince sulle regole predefinite, ma non sulle tue regole né sulle scelte manuali.

## Note

- SheetJS 0.18.5 è l'ultima versione su npm; le versioni più recenti (con alcune correzioni di sicurezza per file Excel costruiti ad arte) si scaricano da https://cdn.sheetjs.com e basta sostituire `vendor/xlsx.full.min.js`. Qui l'app legge solo file scaricati dalla tua banca, quindi il rischio è basso.
- Non fare commit di file con i tuoi dati: `.gitignore` esclude già backup, storico ed Excel.
