// 🎙️ Generatore di commenti semiseri per le partite della Bomber League.
// Combina frasi a caso in base a risultato, marcatori, MVP, autogol e portieri:
// ogni clic produce un commento diverso.
import { matchScore } from './stats.js';

let used = new Set();
// sceglie una frase a caso, senza ripetere quelle già usate nello stesso commento
const pick = a => { const free = a.filter(x => !used.has(x)); const x = (free.length ? free : a)[Math.floor(Math.random() * (free.length || a.length))]; used.add(x); return x; };
const fill = (t, v) => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
const listIt = a => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a.at(-1));

const TITOLI = {
  goleada: ['GOLEADA STORICA!', 'Pioggia di gol sul giovedì!', 'Altro che calciotto: tiro a segno!', 'Chiamate la Protezione Civile!', 'Una partita da tennis, finita a favore dei {W}'],
  netta: ['Vittoria senza discussioni', 'I {W} fanno la voce grossa', 'Pratica archiviata', 'Giovedì da leoni per i {W}', 'Lezione di calcio (amatoriale)'],
  misura: ['Vittoria al fotofinish!', 'Cuore, sudore e un gol in più', 'I {W} la spuntano di un soffio', 'Ci sono volute le coronarie', 'Successo di misura e di nervi'],
  pari: ['Pareggio e tutti a casa (dopo la birra)', 'Nessun vincitore, tanti crampi', 'Pace fatta: è pari!', 'Pareggio giusto? Dipende a chi chiedi', 'Divisione della posta e delle docce'],
  zero: ['Zero a zero: i portieri ringraziano', 'Il gol è in ferie', 'Muri, saracinesche e nessun gol', 'Uno 0-0 che farà discutere (poco)']
};

const APERTURE = {
  goleada: [
    'Signore e signori, i {W} hanno trasformato il campo in un luna park: {score} e il tabellone che chiede pietà.',
    'Doveva essere una partita, è diventata una dimostrazione: {W} {score}, con i {L} che a un certo punto hanno chiesto di poter giocare in 10 contro 5.',
    'Ci sono partite che si raccontano e partite che si contano: questa la contiamo, {score} per i {W}.',
    'Il pallottoliere è andato in surriscaldamento: i {W} vincono {score} e i {L} cercano ancora la palla.',
    'Finisce {score} per i {W}. Fonti vicine allo spogliatoio dei {L} parlano di "giornata no", fonti oneste di "nottata da dimenticare".'
  ],
  netta: [
    'Partita mai in discussione: i {W} chiudono {score} e tornano a casa con il petto in fuori.',
    'I {W} giocano, segnano e salutano: {score} e tanti saluti ai {L}.',
    'I {L} ci hanno provato con il cuore, i {W} con i piedi. Indovinate chi ha vinto: {score}.',
    '{score} per i {W}, risultato che rispecchia fedelmente quanto visto in campo e soprattutto quanto si è corso (poco, da parte dei {L}).',
    'Serata di gala per i {W}, che regolano i {L} {score} senza nemmeno sudare troppo la maglietta.'
  ],
  misura: [
    'Che sofferenza! I {W} la portano a casa {score}, con i {L} che fino all\'ultimo hanno sognato il pareggio.',
    'Vittoria di corto muso per i {W}: {score} e tribuna (cioè le panchine) in delirio.',
    'Un gol di differenza, mille rimpianti: i {L} perdono {score} e già parlano di rivincita.',
    'I {W} vincono {score} in una partita tirata come un elastico: chi ha cardiopatie è pregato di non leggere i dettagli.',
    '{score} per i {W}. Una vittoria sporca, sudata, bellissima. Come le pettorine a fine serata.'
  ],
  pari: [
    'Finisce {score}: nessuno vince, nessuno perde, tutti hanno un\'opinione sull\'arbitraggio che non c\'era.',
    'Pareggio {score} tra BIANCHI e BLU: la classifica non si muove, le polemiche sì.',
    'Un {score} che accontenta tutti e nessuno, come la pizza con l\'ananas.',
    'Partita equilibrata fino al midollo: {score} e stretta di mano (forse).',
    'È pari, {score}. Il presidente medita di introdurre i rigori, i giocatori meditano di cambiare sport.'
  ],
  zero: [
    'Zero a zero. Novanta… pardon, sessanta minuti di nulla cosmico, con i portieri unici veri protagonisti.',
    'Partita bloccatissima: 0-0 e la palla che entrava ovunque tranne che in porta.',
    'Nessun gol, ma tanta intensità. Così dicono quelli che non hanno visto la partita.',
    '0-0: se cercate emozioni, ripassate giovedì prossimo.'
  ]
};

const MARCATORI = {
  tripletta: [
    'Mattatore assoluto {nome}: {n} gol e pallone portato a casa (non si sa con quale permesso).',
    '{nome} ha segnato {n} volte: a un certo punto i difensori avversari gli hanno chiesto l\'autografo.',
    'Serata da incorniciare per {nome}, {n} reti: la parola "tripletta" non basta, serve un vocabolario nuovo.',
    '{nome} è in stato di grazia: {n} gol, e almeno due li ha anche esultati sotto la curva immaginaria.'
  ],
  doppietta: [
    'Doppietta per {nome}, che alla seconda rete ha esultato come se avesse vinto la Champions.',
    '{nome} timbra il cartellino due volte: puntuale come le tasse.',
    'Due gol per {nome}: uno di classe, l\'altro… diciamo di presenza.',
    '{nome} fa doppietta e da domani chiederà di essere chiamato "bomber" anche al lavoro.'
  ],
  singoli: [
    'In gol anche {nomi}.',
    'Iscrivono il proprio nome nel tabellino anche {nomi}.',
    'Gioie personali anche per {nomi}.',
    'A segno pure {nomi}, che ringraziano compagni, famiglia e il fisioterapista.'
  ],
  unico: [
    'Decide tutto {nome}: un gol, una partita, un ego ormai fuori controllo.',
    'La firma è di {nome}, che segna il gol più importante della sua settimana (e forse del mese).'
  ]
};

const AUTOGOL = [
  'Menzione speciale per {nome}, autore di un autogol che sarà riproposto a rallentatore per anni.',
  '{nome} sbaglia porta ma non convinzione: autogol da cineteca e regalo agli avversari.',
  'Un applauso a {nome}: l\'autogol più elegante visto quest\'anno, peccato fosse nella porta sbagliata.',
  '{nome} decide di aiutare gli avversari: autogol generoso, lo spirito natalizio arriva in anticipo.'
];

const MVP = [
  'MVP dei {T}: {nome}, migliore in campo per distacco e per autostima.',
  'Per i {T} il premio di MVP va a {nome}: polmoni d\'acciaio e piedi (quasi) educati.',
  'Tra i {T} spicca {nome}, MVP meritato: ha corso anche per quelli che si sono fermati al primo quarto d\'ora.',
  'MVP dei {T} a {nome}, che stasera ha giocato come se ci fosse un osservatore della Nazionale in tribuna.',
  '{nome} è l\'MVP dei {T}: votazione unanime, tranne il suo diretto avversario.'
];
const MVP_BOMBER = [
  'E non poteva che essere {nome} l\'MVP dei {T}: gol e prestazione, il pacchetto completo.',
  'MVP dei {T} ovviamente {nome}: quando segni così tanto, il premio te lo consegnano col fiocco.'
];

const PORTIERI = {
  imbattuto: [
    'Porta inviolata per {nome}: saracinesca abbassata e chiave buttata via.',
    '{nome} non lascia passare neanche uno spiffero: clean sheet e sguardo da duro.',
    'Zero gol subiti per {nome}, che a fine partita si è fatto un selfie con i pali.'
  ],
  bucato: [
    'Serata da dimenticare per {nome}, battuto {n} volte: c\'è chi giura di averlo visto contare i gol sulle dita.',
    '{nome} incassa {n} gol: non tutte le colpe sono sue, ma qualcuna sì.',
    'Per {nome} {n} palloni raccolti in fondo al sacco: domani lo aspettano in palestra per lo stretching della schiena.'
  ]
};

const CHIUSURE = [
  'Appuntamento a giovedì prossimo, stesso campo, stesse scuse.',
  'Terzo tempo: si discute ancora di un fuorigioco che, ricordiamolo, nel calciotto non esiste.',
  'Si ringraziano le ginocchia di tutti per aver retto fino al fischio finale.',
  'Ora tutti sotto la doccia, e poi a raccontare sul gruppo una partita completamente diversa.',
  'La Bomber League non si ferma: la classifica si aggiorna, gli sfottò pure.',
  'Ricordiamo ai presenti che la quota del campo non si paga da sola.',
  'Dalla tribuna stampa (una panchina) è tutto: linea allo studio, cioè al bar.'
];

export function generaCommento(m, players) {
  used = new Set();
  const name = id => players.find(p => p.id === id)?.name || 'un giocatore misterioso';
  const { w, b } = matchScore(m);
  const W = w > b ? 'BIANCHI' : 'BLU', L = w > b ? 'BLU' : 'BIANCHI';
  const diff = Math.abs(w - b);
  const tipo = w === b ? (w === 0 ? 'zero' : 'pari') : diff >= 4 || w + b >= 14 ? 'goleada' : diff === 1 ? 'misura' : 'netta';
  const score = w === b ? `${w}-${b}` : `${Math.max(w, b)}-${Math.min(w, b)}`;
  const v = { W, L, score };
  const out = [];

  out.push('📰 ' + fill(pick(TITOLI[tipo]), v));
  out.push(fill(pick(APERTURE[tipo]), v));

  // marcatori
  const goals = [];
  for (const side of ['white', 'blue']) for (const [id, n] of Object.entries(m[side]?.goals || {})) if (+n > 0) goals.push({ id, n: +n, side });
  goals.sort((a, b2) => b2.n - a.n);
  const big = goals.filter(g => g.n >= 2);
  big.forEach(g => out.push(fill(pick(g.n >= 3 ? MARCATORI.tripletta : MARCATORI.doppietta), { nome: name(g.id), n: g.n })));
  const singles = goals.filter(g => g.n === 1).map(g => name(g.id));
  if (goals.length === 1 && goals[0].n === 1) out.push(fill(pick(MARCATORI.unico), { nome: singles[0] }));
  else if (singles.length) out.push(fill(pick(MARCATORI.singoli), { nomi: listIt(singles) }));

  // autogol
  for (const side of ['white', 'blue']) for (const [id, n] of Object.entries(m[side]?.own || {})) if (+n > 0) out.push(fill(pick(AUTOGOL), { nome: name(id) }));

  // MVP
  for (const [side, T] of [['white', 'BIANCHI'], ['blue', 'BLU']]) {
    const id = m[side]?.mvp; if (!id) continue;
    const g = +(m[side]?.goals?.[id] || 0);
    out.push(fill(pick(g >= 2 ? MVP_BOMBER : MVP), { nome: name(id), T }));
  }

  // portieri (solo i casi più divertenti)
  const gk = [['white', b], ['blue', w]].filter(([s]) => m[s]?.goalkeeper);
  const zero = gk.find(([, sub]) => sub === 0);
  const tanti = gk.filter(([, sub]) => sub >= 7).sort((a, c) => c[1] - a[1])[0];
  if (zero) out.push(fill(pick(PORTIERI.imbattuto), { nome: name(m[zero[0]].goalkeeper) }));
  else if (tanti && Math.random() < 0.8) out.push(fill(pick(PORTIERI.bucato), { nome: name(m[tanti[0]].goalkeeper), n: tanti[1] }));

  out.push(pick(CHIUSURE));
  return (out[0] + '\n' + out.slice(1).join(' ')).replace(/\.\./g, '.');
}
