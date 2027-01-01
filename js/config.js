// Configurazione di chi pubblica l'app, uguale per tutti i suoi utenti.
// ID client OAuth del progetto Google Cloud (README, "Google Drive"). Non è una password: Google lo accetta solo
// dagli indirizzi autorizzati nella console. Chi pubblica una sua copia
// dell'app mette qui il proprio; se è vuoto, l'app lo chiede in Impostazioni.
export const CLIENT_ID = '343378686098-h6pm5qoujhgm9s6t1j61a62748vvnp9p.apps.googleusercontent.com';

// Numero del progetto: serve alla finestra di Google con cui chi è invitato in coppia apre il file in comune (Google Picker
// API, da abilitare nella console). La chiave API è facoltativa: se la metti, limitala al sito dell'app.
export const PROJECT_NUMBER = CLIENT_ID.split('-')[0];
export const PICKER_KEY = '';

// Indirizzo dello script che chiede l'ok a chi gestisce l'app quando entra una persona nuova (cartella approvazioni/).
// Vuoto: entra chiunque abbia il link.
export const APPROVAL_URL = 'https://script.google.com/macros/s/AKfycbzifvuJRCGWbHcBpNPVpfsEUEgOm61IAGjxAXmo5by8JEhuJQ23_L0op2BSeCGO4mgt/exec';

// Versione mostrata in fondo a Impostazioni: va alzata insieme a VERSION in sw.js.
export const APP_VERSION = 41;
