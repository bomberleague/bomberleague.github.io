// Calcolo statistiche e classifiche — Bomber League
// I criteri sono PROVVISORI e configurabili da Admin → Impostazioni.

export const DEFAULT_SETTINGS = {
  currentSeason: String(new Date().getFullYear()),
  defaultTime: '21:00',
  defaultPlace: '',
  fieldFee: '',
  minPresence: 60, // sbarramento % presenze per marcatori, giocatori, portieri
  booking: { openTime: '09:00', maxPerTeam: 9, closeHours: 0, maxReserves: 6 },
  paypal: { link: '', amount: '', time: '12:00' },
  notify: {
    apertura: { on: true, title: 'Prenotazioni aperte! ⚽', body: 'Si gioca {giorno} {data} alle {ora}. Prenota il tuo posto: ancora {posti} posti liberi.' },
    mese: { on: true, title: '🏅 Giocatore del mese', body: '{nome} è il giocatore di {mese}: media {media} in {pg} partite. Complimenti!' },
    promemoria: { on: true, daysBefore: 0, time: '18:00', title: 'Oggi si gioca! ⚽', body: 'Ciao {nome}, ci vediamo {giorno} alle {ora}. Non mancare!' },
    promosso: { on: true, title: 'Sei dentro! 🎉', body: 'Ciao {nome}, si è liberato un posto per {giorno} {data} alle {ora}: dalla lista d\'attesa passi in squadra!' },
    votoAperto: { on: true, title: 'Dai i voti ai compagni ⭐', body: 'Ciao {nome}, com\'è andata {giorno}? Dai un voto da 1 a 5 a chi ha giocato, in forma anonima. Hai tempo fino a {chiusura}.' },
    pagelle: { on: true, title: 'Pagelle pubblicate ⭐', body: 'Sono uscite le pagelle di {giorno} {data}. {risultato}. Scopri chi ha preso il voto più alto!' },
    chiusura: { on: true, title: 'Prenotazioni chiuse 🔒', body: 'Lista chiusa per {giorno} {data}: {prenotati} prenotati. Ci vediamo in campo alle {ora}!' },
    formazioni: { on: true, title: 'Formazioni di {giorno} {data}', body: '⚪ BIANCHI: {bianchi}\n🔵 BLU: {blu}' },
    paypal: { on: true, title: 'Quota campo 💶', body: 'Ciao {nome}, ricordati la quota di {quota} per {giorno} {data}. Paga qui: {link}' },
    aggiornamento: { on: true, title: 'Aggiornamento partita', body: '{giorno} {data} ore {ora} · {risultato}' }
  },
  points: {
    marcatori: { goal: 1 },
    giocatori: { win: 3, draw: 1, loss: 0, goal: 0, mvp: 0 },
    portieri: { win: 3, draw: 1, loss: 0, conceded: 1 },
    mvp: { mvp: 1 }
  }
};

// ---- orari partita (condivisi da app e invio notifiche) ----
export function kickoffOf(m) { return new Date(`${m.date}T${m.time || '21:00'}:00`); }
export function opensOf(m, openTime = '09:00') {
  const k = kickoffOf(m), d = new Date(k);
  let diff = (k.getDay() - 6 + 7) % 7; if (diff === 0) diff = 7; // sabato precedente
  d.setDate(d.getDate() - diff);
  const [h, mi] = String(openTime).split(':').map(Number);
  d.setHours(h || 0, mi || 0, 0, 0);
  return d;
}
export function closesOf(m, closeHours = 0) { return new Date(kickoffOf(m).getTime() - (+closeHours || 0) * 3600e3); }

export const RANK_INFO = {
  giocatori: { title: 'Giocatori', unit: 'pt', icon: '👟', headers: ['PG', '% Pres', 'Manc', 'V', 'N', 'P', 'Media'], gate: true, valInCols: true, needIdx: 2, valIdx: 6, trend: true },
  marcatori: { title: 'Marcatori', unit: 'gol', icon: '⚽', headers: ['PG', '% Pres', 'Manc', 'GOL', 'Media'], gate: true, valInCols: true, needIdx: 2, valIdx: 3, trend: true },
  portieri: { title: 'Portieri', unit: 'pt', icon: '🧤', headers: ['PG', '% Pres', 'Manc', 'V', 'N', 'P', 'GS', 'Media'], gate: true, valInCols: true, needIdx: 2, valIdx: 7, trend: true },
  mvp: { title: 'MVP', unit: 'MVP', icon: '⭐', headers: ['PG', 'MVP'], valInCols: true, valIdx: 1, trend: true }
};

export function mergeSettings(s) {
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  const merge = (a, b) => {
    for (const k in b) {
      const v = b[k];
      if (v === undefined || v === null) continue;
      if (typeof v === 'object' && !Array.isArray(v)) a[k] = merge(a[k] && typeof a[k] === 'object' ? a[k] : {}, v);
      else a[k] = v;
    }
    return a;
  };
  return merge(out, s || {});
}

const num = v => (Number.isFinite(+v) ? +v : 0);

const sum = o => Object.values(o || {}).reduce((a, b) => a + num(b), 0);

// Gol di squadra = gol dei propri giocatori + autogol degli avversari (+ eventuali "extra" vecchio formato)
export function teamScore(t, opp) {
  if (!t) return 0;
  return sum(t.goals) + sum(opp?.own) + num(t.extra);
}

export function matchScore(m) {
  return { w: teamScore(m.white, m.blue), b: teamScore(m.blue, m.white) };
}

export function computePlayerStats(state, season) {
  const st = {};
  const get = id => st[id] || (st[id] = {
    id, pres: 0, presW: 0, presB: 0, gol: 0, mvp: 0, v: 0, n: 0, p: 0,
    gk: { pres: 0, subiti: 0, v: 0, n: 0, p: 0, cs: 0 }, history: []
  });
  const played = (state.matches || []).filter(m => m.status === 'disputata' && (!season || m.season === season));
  for (const m of played) {
    const { w, b } = matchScore(m);
    for (const side of ['white', 'blue']) {
      const t = m[side] || {};
      const mine = side === 'white' ? w : b;
      const opp = side === 'white' ? b : w;
      const res = mine > opp ? 'v' : mine < opp ? 'p' : 'n';
      const ids = new Set(t.players || []);
      if (t.goalkeeper) ids.add(t.goalkeeper);
      for (const id of ids) {
        const s = get(id);
        const g = num(t.goals?.[id]);
        s.pres++; side === 'white' ? s.presW++ : s.presB++;
        s[res]++; s.gol += g;
        if (t.mvp === id) s.mvp++;
        s.history.push({ match: m, side, res, gol: g, own: num(t.own?.[id]), mvp: t.mvp === id, gk: t.goalkeeper === id, score: `${w}-${b}` });
      }
      if (t.goalkeeper) {
        const k = get(t.goalkeeper).gk;
        k.pres++; k.subiti += opp; k[res]++; if (opp === 0) k.cs++;
      }
    }
  }
  return st;
}

// spareggio a parità di valore: % presenze, poi vittorie, poi pareggi, poi meno sconfitte (più alto = davanti)
const tieCmp = (x, y) => { for (let i = 0; i < x.tie.length; i++) { const d = y.tie[i] - x.tie[i]; if (d) return d; } return 0; };
const tieOf = (pres, v, n, p) => [pres, v, n, -p];

function rankRows(rows) {
  // stessa posizione solo a parità completa (valore e criterio di spareggio)
  rows.forEach((r, i) => { const q = rows[i - 1]; r.pos = q && q.val === r.val && tieCmp(q, r) === 0 ? q.pos : i + 1; });
  return rows;
}

export function computeRankings(state, season, settings) {
  const P = settings.points;
  const st = computePlayerStats(state, season);
  const adj = (state.adjustments || []).filter(a => a.season === season);
  const adjFor = (rk, id) => adj.filter(a => a.ranking === rk && a.playerId === id).reduce((s, a) => s + num(a.points), 0);
  const ids = new Set([...Object.keys(st), ...adj.map(a => a.playerId)]);
  const name = id => (state.players || []).find(p => p.id === id)?.name || 'Giocatore eliminato';
  const blank = { pres: 0, gol: 0, mvp: 0, v: 0, n: 0, p: 0, gk: { pres: 0, subiti: 0, v: 0, n: 0, p: 0, cs: 0 } };
  const out = { marcatori: [], giocatori: [], portieri: [], mvp: [] };
  const total = (state.matches || []).filter(m => m.status === 'disputata' && (!season || m.season === season)).length;
  const pct = n => (total ? Math.round(n / total * 100) : 0) + '%';

  for (const id of ids) {
    const s = st[id] || blank;
    const base = { id, name: name(id), pres: s.pres };

    let a = adjFor('marcatori', id);
    if (s.gol || a) out.marcatori.push({ ...base, adj: a, val: s.gol * num(P.marcatori.goal) + a, tie: tieOf(s.pres, s.v, s.n, s.p),
      cols: [s.pres, pct(s.pres)], media: s.pres ? (s.gol / s.pres).toFixed(2) : '0.00' });

    a = adjFor('giocatori', id);
    const g = P.giocatori;
    // Media punti = (vittorie × 3 + pareggi × 1 [+ bonus]) ÷ partite giocate
    const pts = s.v * num(g.win) + s.n * num(g.draw) + s.p * num(g.loss) + s.gol * num(g.goal) + s.mvp * num(g.mvp) + a;
    const media = s.pres ? Math.round(pts / s.pres * 100) / 100 : 0;
    const ruoloPortiere = (state.players || []).find(p => p.id === id)?.role === 'portiere';
    if ((s.pres || a) && !ruoloPortiere) out.giocatori.push({ ...base, adj: a, val: media, pts,
      tie: tieOf(s.pres, s.v, s.n, s.p), cols: [s.pres, pct(s.pres)], after: [s.v, s.n, s.p, media.toFixed(2)] });

    a = adjFor('portieri', id);
    const k = s.gk, q = P.portieri;
    // Media punti = ((vittorie × 3 + pareggi × 1) − gol subiti [+ bonus]) ÷ partite giocate in porta
    const gpts = k.v * num(q.win) + k.n * num(q.draw) + k.p * num(q.loss) - k.subiti * num(q.conceded) + a;
    const gmedia = k.pres ? Math.round(gpts / k.pres * 100) / 100 : 0;
    if (k.pres || a) out.portieri.push({ ...base, pres: k.pres, adj: a, val: gmedia, pts: gpts,
      tie: tieOf(k.pres, k.v, k.n, k.p), cols: [k.pres, pct(k.pres)], after: [k.v, k.n, k.p, k.subiti, gmedia.toFixed(2)] });

    a = adjFor('mvp', id);
    const mv = s.mvp * num(P.mvp.mvp) + a;
    if (s.mvp || a) out.mvp.push({ ...base, adj: a, val: mv, tie: tieOf(s.pres, s.v, s.n, s.p), cols: [s.pres], after: [mv] });
  }
  // Sbarramento: in classifica solo chi ha almeno minPresence% delle partite disputate.
  // "Manc" = partite ancora da giocare (tutte di fila) per entrare, sapendo che ogni giovedì le disputate aumentano di 1:
  // (pres + x) / (total + x) >= t  →  x >= (t·total − 100·pres) / (100 − t)
  const t = Math.min(100, Math.max(0, num(settings.minPresence)));
  const needed = pres => {
    if (t >= 100) return pres >= total ? 0 : Infinity;
    return Math.max(0, Math.ceil((t * total - 100 * pres) / (100 - t)));
  };
  for (const k in out) {
    const gate = RANK_INFO[k].gate && t > 0;
    out[k].forEach(r => {
      r.need = gate ? needed(r.pres) : 0;
      r.ok = r.need === 0;
      if (RANK_INFO[k].gate) r.cols.push(!gate || r.ok ? '✓' : (r.need === Infinity ? '—' : r.need));
      if (r.after) r.cols.push(...r.after); // giocatori: PG, %Pres, Manc, V, N, P, Media
      else if (RANK_INFO[k].valInCols) r.cols.push(r.val, r.media); // marcatori: PG, %Pres, Manc, GOL, Media
    });
    const sorter = (x, y) => y.val - x.val || tieCmp(x, y) || x.name.localeCompare(y.name);
    const inR = out[k].filter(r => r.ok).sort(sorter);
    const outR = out[k].filter(r => !r.ok).sort((x, y) => x.need - y.need || sorter(x, y));
    rankRows(inR);
    outR.forEach(r => { r.pos = null; });
    out[k] = [...inR, ...outR];
  }
  return out;
}

export function criteriaText(rank, P) {
  switch (rank) {
    case 'marcatori': return `${P.marcatori.goal} punto per gol · a parità, meno presenze`;
    case 'giocatori': return `Vittoria ${P.giocatori.win} · Pareggio ${P.giocatori.draw} · Sconfitta ${P.giocatori.loss}` +
      (+P.giocatori.goal ? ` · Gol +${P.giocatori.goal}` : '') + (+P.giocatori.mvp ? ` · MVP +${P.giocatori.mvp}` : '');
    case 'portieri': return `Vittoria ${P.portieri.win} · Pareggio ${P.portieri.draw} · Sconfitta ${P.portieri.loss}` +
      (+P.portieri.conceded ? ` · Gol subito −${P.portieri.conceded}` : '');
    case 'mvp': return `${P.mvp.mvp} punto per ogni MVP (uno per squadra a partita)`;
  }
  return '';
}

// ---- giocatore del mese: media punti migliore (classifica Giocatori) nelle partite del mese "AAAA-MM".
// Servono almeno 2 partite nel mese e almeno metà delle presenze. A pari merito (stessi spareggi) vincono in più.
export function monthlyBest(state, settings, ym) {
  const matches = (state.matches || []).filter(m => m.status === 'disputata' && String(m.date || '').startsWith(ym));
  if (matches.length < 2) return null;
  const R = computeRankings({ ...state, matches, adjustments: [] }, null, { ...settings, minPresence: 50 });
  const ok = R.giocatori.filter(x => x.ok && x.cols[0] >= 2);
  if (!ok.length) return null;
  const top = ok.filter(x => x.pos === ok[0].pos);
  return { ym, matches: matches.length, winners: top.map(x => ({ id: x.id, name: x.name, media: +x.val, pg: +x.cols[0] })) };
}
export const MESI_IT = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const ymLabel = ym => { const [y, mo] = ym.split('-').map(Number); return `${MESI_IT[mo - 1]} ${y}`; };
export const prevYm = (d = new Date()) => { const p = new Date(d.getFullYear(), d.getMonth() - 1, 1); return `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, '0')}`; };
export const curYm = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
