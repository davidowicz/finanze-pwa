import { normText } from './intesa.js';

// kind: 'spesa' conta nelle uscite (gli importi positivi la riducono, es. un reso o un rimborso ricevuto),
//       'entrata' conta nelle entrate,
//       'investimento' non è una spesa: è risparmio spostato in investimenti (un importo positivo è un disinvestimento),
//       'escluso' non conta (spostamenti tra conti tuoi che restano liquidità).
export const CATEGORIES = [
  { name: 'Affitto', kind: 'spesa', group: 'Casa' },
  { name: 'Casa e utenze', kind: 'spesa', group: 'Casa' },
  { name: 'Spesa alimentare', kind: 'spesa', group: 'Essenziali' },
  { name: 'Trasporti', kind: 'spesa', group: 'Essenziali' },
  { name: 'Auto e carburante', kind: 'spesa', group: 'Essenziali' },
  { name: 'Salute', kind: 'spesa', group: 'Essenziali' },
  { name: 'Tasse e commissioni', kind: 'spesa', group: 'Essenziali' },
  { name: 'Ristoranti e bar', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Delivery', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Svago e sport', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Shopping', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Tecnologia', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Abbonamenti', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Regali', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Istruzione', kind: 'spesa', group: 'Discrezionali' },
  { name: 'Viaggi', kind: 'spesa', group: 'Viaggi' },
  { name: 'Contanti', kind: 'spesa', group: 'Altro' },
  { name: 'Rimborsi tra noi', kind: 'spesa', group: 'Altro' },
  { name: 'Altre spese', kind: 'spesa', group: 'Altro' },
  { name: 'Stipendio', kind: 'entrata', group: 'Entrate', incomeType: 'lavoro' },
  { name: 'Rimborso 730', kind: 'entrata', group: 'Entrate', incomeType: 'lavoro' },
  { name: 'Rimborsi e bonus', kind: 'entrata', group: 'Entrate', incomeType: 'straordinaria' },
  { name: 'Cedole e dividendi', kind: 'entrata', group: 'Entrate', incomeType: 'straordinaria' },
  { name: 'Aiuti dalla famiglia', kind: 'entrata', group: 'Entrate', incomeType: 'straordinaria' },
  { name: 'Compensi e altre entrate da lavoro', kind: 'entrata', group: 'Entrate', incomeType: 'lavoro' },
  { name: 'Altre entrate', kind: 'entrata', group: 'Entrate', incomeType: 'straordinaria' },
  { name: 'PAC e fondi', kind: 'investimento', group: 'Investimenti' },
  { name: 'Bonifici per investire', kind: 'investimento', group: 'Investimenti' },
  { name: 'Trasferimenti interni', kind: 'escluso', group: 'Esclusi' },
];

export const UNCATEGORIZED = 'Da categorizzare';

// Categorie create da te (salvate nel dispositivo e nel backup): si aggiungono a quelle sopra.
export const KIND_LABELS = { spesa: 'Uscite', entrata: 'Entrate', investimento: 'Investimenti (risparmio)', escluso: 'Non contano' };
export function addCustomCategories(list) {
  for (const c of list || []) {
    if (!c || !c.name || CATEGORIES.some((x) => x.name === c.name)) continue;
    CATEGORIES.push({ name: c.name, kind: c.kind || 'spesa', group: c.group || (c.kind === 'entrata' ? 'Entrate' : 'Altro'),
      incomeType: c.kind === 'entrata' ? (c.incomeType || 'straordinaria') : undefined, custom: true });
  }
}
export function removeCustomCategory(name) {
  const i = CATEGORIES.findIndex((c) => c.name === name && c.custom);
  if (i >= 0) CATEGORIES.splice(i, 1);
}
export const customCategories = () => CATEGORIES.filter((c) => c.custom).map(({ name, kind, group, incomeType }) => ({ name, kind, group, incomeType }));
export const INVEST_CATEGORIES = CATEGORIES.filter((c) => c.kind === 'investimento').map((c) => c.name);

export function categoryKind(name, amount) {
  const c = CATEGORIES.find((x) => x.name === name);
  if (c) return c.kind;
  // Non categorizzato: segue il segno, così i totali restano credibili finché non lo sistemi.
  return amount < 0 ? 'spesa' : 'entrata';
}

// Regole predefinite: la prima che corrisponde vince. Le regole create da te vengono prima di queste.
// Il testo confrontato è "Operazione + Dettagli" in maiuscolo, senza accenti, con uno spazio ai bordi.
// Un pattern può essere testo semplice o una RegExp.
const D = (category, ...patterns) => patterns.map((p) => ({ pattern: p, category }));
export const DEFAULT_RULES = [
  // Investimenti: bonifici verso broker o con causale di investimento, poi PAC, fondi e titoli dentro Intesa.
  ...D('Bonifici per investire', 'DIRECTA', 'FINECO', 'SCALABLE', 'TRADE REPUBLIC', 'TRADEREPUBLIC', 'DEGIRO', 'MONEYFARM', 'INTERACTIVE BROKERS', 'XTB', 'BG SAXO', 'WEBANK', 'BINCK', 'TOROS', /BONIFIC.*INVESTIM|INVESTIM.*BONIFIC/),
  ...D('PAC e fondi', 'PIANO DI ACCUMULO', 'PIANO ACCUMULO', 'PIANI DI ACCUMULO', ' PAC ', 'SOTTOSCRIZIONE', 'VERSAMENTO AGGIUNTIVO', 'FONDI COMUNI', 'FONDO COMUNE', 'EURIZON', 'ACQUISTO TITOLI', 'COMPRAVENDITA TITOLI', 'VENDITA TITOLI', 'RIMBORSO QUOTE', 'DISINVESTIM', 'INVESTIMENT', 'INTESA SANPAOLO VITA', 'FIDEURAM', 'GESTIONE PATRIMONIAL', 'POLIZZA VITA'),
  ...D('Cedole e dividendi', 'CEDOL', 'DIVIDEND', 'PLUSVALENZ'),
  ...D('Rimborso 730', 'RIMBORSO IRPEF', 'RIMBORSI IMPOSTE', ' 730 '),
  ...D('Trasferimenti interni', 'GIROCONTO', 'GIROFONDI', 'CONTO DEPOSITO'),
  ...D('Contanti', 'PRELIEVO'),
  ...D('Stipendio', 'STIPENDIO', 'EMOLUMENT', 'RETRIBUZIONE', 'ASSEGNO DI RICERCA', 'BORSA DI STUDIO'),
  ...D('Affitto', 'AFFITTO', 'LOCAZIONE'),
  ...D('Delivery', 'GLOVO', 'DELIVEROO', 'JUST EAT', 'JUSTEAT', 'UBER EATS', 'UBEREATS'),
  ...D('Spesa alimentare', 'ESSELUNGA', 'COOP ', 'IPERCOOP', 'CONAD', 'CARREFOUR', 'LIDL', 'EUROSPIN', ' PAM ', 'PENNY', ' ALDI', ' UNES ', 'DESPAR', 'SIMPLY', 'TIGROS', 'BENNET', 'IPERMERCATO', 'SUPERMERCATO', 'MD SPA', 'TODIS', 'CRAI '),
  ...D('Trasporti', 'TRENITALIA', 'ITALO', 'TRENORD', 'ATM MILANO', ' ATM ', 'UBER', 'FREENOW', 'FREE NOW', 'TAXI', 'FLIXBUS', 'TIEMME', 'BUSITALIA'),
  ...D('Auto e carburante', ' ENI ', 'ENILIVE', ' Q8', 'TAMOIL', ' ESSO', ' IP ', ' API ', 'AUTOSTRAD', 'TELEPASS', 'PARCHEGG', 'EASYPARK', 'CARBURANT'),
  ...D('Viaggi', 'RYANAIR', 'EASYJET', 'WIZZ', 'BOOKING.COM', 'AIRBNB', 'ITA AIRWAYS', 'VUELING', 'EXPEDIA', 'HOTEL'),
  ...D('Abbonamenti', 'NETFLIX', 'SPOTIFY', 'DISNEY', 'PRIME VIDEO', 'DAZN', 'APPLE.COM', 'GOOGLE ONE', 'YOUTUBE', 'ICLOUD', 'OPENAI', 'ANTHROPIC', 'CLAUDE.AI'),
  ...D('Tecnologia', 'MEDIAWORLD', 'UNIEURO', 'EURONICS', 'SAMSUNG'),
  ...D('Shopping', 'AMAZON', 'AMZN', 'ZALANDO', 'IKEA', 'DECATHLON', ' H&M', ' ZARA', 'SHEIN', 'PRIMARK'),
  ...D('Salute', 'FARMACIA', 'PARAFARMACIA', 'OTTICA', 'DENTIST', 'MEDICO', 'POLIAMBULATORIO', 'FONDO EST'),
  ...D('Casa e utenze', 'ENEL', ' A2A', ' HERA', ' IREN', 'EDISON', ' TIM ', 'VODAFONE', 'WINDTRE', 'WIND TRE', 'ILIAD', 'FASTWEB', 'ESTRA', 'NUOVE ACQUE', 'SORGENIA', 'OCTOPUS'),
  ...D('Svago e sport', 'PADEL', 'PLAYTOMIC', 'PALESTRA', 'CINEMA', 'TICKETONE', 'TEATRO', 'STEAM', 'PLAYSTATION'),
  ...D('Ristoranti e bar', 'RISTORANTE', 'PIZZERIA', 'TRATTORIA', 'OSTERIA', ' BAR ', 'CAFFE', 'MCDONALD', 'BURGER KING', 'STARBUCKS', 'SUSHI', 'GELATERIA', 'PASTICCERIA', 'ROADHOUSE'),
  ...D('Tasse e commissioni', 'COMMISSION', 'CANONE', 'IMPOSTA DI BOLLO', 'F24', 'AGENZIA ENTRATE', 'PAGOPA'),
];

// Mappa la "Categoria" proposta da Intesa (se presente nell'Excel) sulle categorie dell'app.
const BANK_MAP = [
  [/affitt/, 'Affitto'],
  [/aliment|supermerc/, 'Spesa alimentare'],
  [/ristor|bar\b|caff/, 'Ristoranti e bar'],
  [/stipend|pension/, 'Stipendio'],
  [/prelie/, 'Contanti'],
  [/carbur|auto|pedagg/, 'Auto e carburante'],
  [/trasport|taxi|parchegg|treni|mezzi/, 'Trasporti'],
  [/viagg|vacanz|hotel|alloggi/, 'Viaggi'],
  [/abbigl|shopping|acquisti/, 'Shopping'],
  [/salute|farmac|medic|benessere/, 'Salute'],
  [/utenz|luce|gas|telefon|internet|casa/, 'Casa e utenze'],
  [/tasse|impost|commission|spese bancarie|tribut/, 'Tasse e commissioni'],
  [/giroconto|trasferiment tra|investiment|risparmi/, 'Trasferimenti interni'],
  [/tempo libero|svago|sport|spettacol/, 'Svago e sport'],
  [/abbonament|tv|streaming/, 'Abbonamenti'],
  [/regal/, 'Regali'],
  [/istruz|formazion|scuol|universit/, 'Istruzione'],
  [/tecnolog|elettronic/, 'Tecnologia'],
];

export function mapBankCategory(s) {
  const n = String(s || '').toLowerCase();
  if (!n) return null;
  for (const [re, cat] of BANK_MAP) if (re.test(n)) return cat;
  return null;
}

export function matchesRule(text, pattern) {
  const p = String(pattern || '');
  if (!p.trim()) return false;
  if (p.length > 2 && p.startsWith('/') && p.endsWith('/')) {
    try { return new RegExp(p.slice(1, -1), 'i').test(text); } catch { return false; }
  }
  const needle = p.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  return text.includes(needle);
}

/**
 * Assegna la categoria a un movimento. Le scelte manuali non vengono mai sovrascritte.
 * @returns {{category: string|null, categorySource: string}}
 */
export function categorize(t, userRules) {
  if (t.categorySource === 'manual') return { category: t.category, categorySource: 'manual' };
  const text = normText(`${t.op} ${t.details}`);
  for (const r of userRules) {
    if (r.minAmount != null && Math.abs(t.amount) < r.minAmount) continue;
    if (r.sign === 'neg' && t.amount >= 0) continue;
    if (r.sign === 'pos' && t.amount <= 0) continue;
    if (matchesRule(text, r.pattern)) return { category: r.category, categorySource: 'rule' };
  }
  if (t.historyCategory) return { category: t.historyCategory, categorySource: 'history' };
  for (const r of DEFAULT_RULES) {
    if (r.pattern instanceof RegExp ? r.pattern.test(text) : text.includes(r.pattern)) {
      // Stipendio e simili hanno senso solo come entrate.
      const kind = categoryKind(r.category, t.amount);
      if (kind === 'entrata' && t.amount < 0) continue;
      return { category: r.category, categorySource: 'default' };
    }
  }
  const bank = mapBankCategory(t.bankCategory);
  if (bank) {
    const kind = categoryKind(bank, t.amount);
    if (!(kind === 'entrata' && t.amount < 0)) return { category: bank, categorySource: 'bank' };
  }
  return { category: null, categorySource: 'none' };
}
