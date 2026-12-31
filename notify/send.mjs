// BOMBER LEAGUE — invio notifiche push (avviato ogni 5 minuti da cron-job.org tramite GitHub Actions)
// 1) notifiche automatiche: apertura prenotazioni, chiusura prenotazioni, promemoria PayPal
// 2) notifiche in coda create dagli admin (formazioni, aggiornamenti, prove)
import admin from 'firebase-admin';
import { createHash } from 'node:crypto';
import { mergeSettings, kickoffOf, opensOf, closesOf, monthlyBest, prevYm, MESI_IT, balanceTeams } from '../js/stats.js';
import { compose, matchVars, render } from '../js/notify.js';

// di notte (00:00–06:59, ora italiana) niente controlli: zero letture del database.
// Quello che matura di notte (es. una notifica in coda) parte alle 7.
const oraItalia = +new Intl.DateTimeFormat('it-IT', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Rome' }).format(new Date());
if (oraItalia < 7 && !process.env.FORCE) { console.log(`Notte (ore ${oraItalia}): nessun controllo fino alle 7.`); process.exit(0); }

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
if (!sa.project_id) { console.error('Manca il secret FIREBASE_SERVICE_ACCOUNT'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const fcm = admin.messaging();
// indirizzo dell'app (es. https://tuonome.github.io/) per aprire la partita toccando la notifica
const SITE = (process.env.SITE_URL || '').replace(/\/?$/, '/');
const abs = u => (SITE.length > 1 ? new URL(String(u || '').replace(/^\.\//, ''), SITE).href : '');

const all = async name => (await db.collection(name).get()).docs.map(d => ({ id: d.id, ...d.data() }));
let now = Date.now(); const H = 3600e3;
async function push(tokens, { title, body, url }) {
  tokens = [...new Set(tokens)].filter(Boolean);
  let ok = 0;
  for (let i = 0; i < tokens.length; i += 500) {
    const link = abs(url);
    const res = await fcm.sendEachForMulticast({
      tokens: tokens.slice(i, i + 500),
      notification: { title, body },
      webpush: { notification: link ? { icon: abs('icons/icon-192.png'), badge: abs('icons/badge-96.png') } : {}, ...(link ? { fcmOptions: { link } } : {}) },
      data: { url: link || './' }
    });
    ok += res.successCount;
    // rimuove i dispositivi che non esistono più
    await Promise.all(res.responses.map((r, j) => {
      const code = r.error?.code || '';
      if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token'))
        return Promise.all([db.doc('subscribers/' + tokens[i + j]).delete(), db.doc('adminDevices/' + tokens[i + j]).delete()]).catch(() => {});
    }));
  }
  return ok;
}

// ---- cache per tutta la durata dell'avvio (~4 minuti): il piano gratuito di Firebase
// concede 50.000 letture al giorno, quindi si legge solo ciò che serve e una volta sola
const RUN = { players: null, tokens: null, sent: new Map(), state: new Map(), tally: new Map(), done: new Set() };
const getPlayers = async () => RUN.players ??= await all('players');
const adminTokens = async () => RUN.admins ??= (await db.collection('adminDevices').get()).docs.map(d => d.data().token).filter(Boolean);
const getTokens = async () => RUN.tokens ??= (await all('subscribers')).map(s => s.token).filter(Boolean);
async function alreadySent(id) {
  if (!RUN.sent.has(id)) RUN.sent.set(id, (await db.doc('notifications/' + id).get()).exists);
  return RUN.sent.get(id);
}

// notifica registrata con id fisso = inviata una sola volta (make() prepara il testo solo se serve)
async function once(id, make) {
  if (await alreadySent(id)) return;
  const data = await make(), tokens = await getTokens(), ref = db.doc('notifications/' + id);
  await ref.set({ ...data, status: 'sending', createdAt: now });
  RUN.sent.set(id, true);
  const sent = await push(tokens, data);
  await ref.update({ status: 'sent', sentAt: Date.now(), delivered: sent });
  console.log(`✔ ${id}: ${sent}/${tokens.length}`);
}

// ---- dati "in ascolto" per tutto l'avvio: letti una volta, poi arrivano solo le modifiche
const TS = admin.firestore.Timestamp;
const START = Date.now();
const live = { settings: {}, matches: [], bookings: {}, pending: [], inbox: [] };
const unsubs = [];
const listen = (ref, cb) => new Promise(res => {
  let first = true;
  const done = () => { if (first) { first = false; res(); } };
  unsubs.push(ref.onSnapshot(s => { cb(s); done(); }, e => { console.error('Errore ascolto:', e.message); done(); }));
});
const bookingWatch = new Map();
const watchBookings = ids => Promise.all(ids.filter(id => !bookingWatch.has(id)).map(id => {
  const p = listen(db.doc('bookings/' + id), d => { live.bookings[id] = d.exists ? (d.data().list || []) : []; });
  bookingWatch.set(id, p); return p;
}));
await Promise.all([
  listen(db.doc('config/settings'), d => { live.settings = d.data() || {}; }),
  // solo le partite tra 9 giorni fa e 9 giorni da oggi (aperture, promemoria, voti e pagelle stanno tutti lì dentro)
  listen(db.collection('matches').where('kickoff', '>=', TS.fromMillis(START - 9 * 24 * H)).where('kickoff', '<=', TS.fromMillis(START + 9 * 24 * H)),
    s => { live.matches = s.docs.map(d => ({ id: d.id, ...d.data() })); }),
  listen(db.collection('notifications').where('status', '==', 'pending'), s => { live.pending = s.docs; }),
  listen(db.collection('voteInbox'), s => { live.inbox = s.docs; })
]);

// un controllo completo: notifiche automatiche + coda manuale
async function tick() {
  now = Date.now();
  const settings = mergeSettings(live.settings);
  const matches = live.matches;
  await watchBookings(matches.map(m => m.id));
  const bookings = live.bookings;
  const ctx = { players: [], bookings, settings };
  const withPlayers = async () => { ctx.players = await getPlayers(); return ctx; };

  // coda manuale (formazioni, aggiornamenti, prove) per prima: un errore altrove non la blocca
  try {
    for (const d of [...live.pending]) {
      if (RUN.done.has(d.id)) continue;
      RUN.done.add(d.id);
      const n = d.data();
      const tokens = n.audience === 'token' ? [n.token] : await getTokens();
      await d.ref.update({ status: 'sending' });
      const sent = await push(tokens, n);
      await d.ref.update({ status: 'sent', sentAt: Date.now(), delivered: sent });
      console.log(`✔ ${n.type} ${d.id}: ${sent}/${tokens.length}`);
    }
  } catch (e) { console.error('Errore coda manuale:', e.message); }

  const N = settings.notify;
  const MAXT = 2 * (+settings.booking.maxPerTeam || 9);                 // posti in squadra
  const MAXL = MAXT + Math.max(0, +(settings.booking.maxReserves ?? 6) || 0); // + lista d'attesa
  const low = x => String(x || '').trim().toLowerCase();
  const at = (m, hhmm) => { const [h, mi] = String(hhmm || '12:00').split(':').map(Number); const d = new Date(kickoffOf(m)); d.setHours(h || 0, mi || 0, 0, 0); return d.getTime(); };

  // invio personale a ciascun nome (dispositivi collegati alla prenotazione), registrato una volta sola
  async function personal(id, type, m, names, linksFn, titleFn) {
    if (await alreadySent(id)) return;
    await withPlayers();
    const ref = db.doc('notifications/' + id), links = await linksFn(), summaryTitle = titleFn();
    let n = 0;
    for (const name of names) {
      const toks = links.filter(l => low(l.name) === low(name)).map(l => l.token);
      if (toks.length) n += await push(toks, compose(type, m, { ...ctx, nome: name }));
    }
    await ref.set({ type, matchId: m.id, audience: 'personale', title: summaryTitle,
      body: `Inviato a ${n} dispositivi`, status: 'sent', createdAt: now, url: `./#/partita/${m.id}` });
    RUN.sent.set(id, true);
    console.log(`✔ ${id}: ${n}`);
  }
  const linksOf = async mid => (await db.collection('bookingTokens').where('matchId', '==', mid).get()).docs.map(d => d.data());

  for (const m of matches.filter(x => x.status === 'da_disputare')) {
    const k = kickoffOf(m).getTime();
    const opens = opensOf(m, settings.booking.openTime).getTime();
    const closes = closesOf(m, settings.booking.closeHours).getTime();
    const list = bookings[m.id] || [];
    const titolari = list.slice(0, MAXT), riserve = list.slice(MAXT);
    const full = list.length >= MAXL; // squadre e lista d'attesa piene
    const v = () => matchVars(m, { ...ctx, nome: '…' });

    if (N.apertura.on && now >= opens && now < closes && now - opens < 12 * H)
      await once(`apertura_${m.id}`, async () => ({ type: 'apertura', matchId: m.id, audience: 'all', ...compose('apertura', m, await withPlayers()) }));

    if (N.chiusura.on && now >= opens && now < k + 2 * H && (full || (now >= closes && now - closes < 6 * H)))
      await once(`chiusura_${m.id}`, async () => ({ type: 'chiusura', matchId: m.id, audience: 'all', ...compose('chiusura', m, await withPlayers()) }));

    // promemoria partita, nel giorno (0 = giorno della partita, 1 = giorno prima, …) e all'orario scelti, a chi è in squadra
    const pd = new Date(at(m, N.promemoria?.time || '18:00')); pd.setDate(pd.getDate() - Math.max(0, Math.min(7, Math.round(+N.promemoria?.daysBefore || 0))));
    const tProm = pd.getTime();
    // il promemoria era già partito prima di questo controllo? (serve per chi entra in squadra dopo)
    const promGiaInviato = N.promemoria?.on && now >= tProm && now < k ? await alreadySent(`promemoria_${m.id}`) : false;
    if (N.promemoria?.on && now >= tProm && now - tProm < 6 * H && now < k && titolari.length)
      await personal(`promemoria_${m.id}`, 'promemoria', m, titolari.map(e => e.name), () => linksOf(m.id), () => render(N.promemoria.title, v()));

    // squadre consigliate: solo ai telefoni degli admin, la sera prima (giorno e ora scelti), registrata a parte (non pubblica)
    const sd = new Date(at(m, N.squadre?.time || '20:00')); sd.setDate(sd.getDate() - Math.max(0, Math.min(7, Math.round(+(N.squadre?.daysBefore ?? 1)))));
    const tSq = sd.getTime();
    if (N.squadre?.on && now >= tSq && now - tSq < 6 * H && now < k && titolari.length >= 4) {
      const ref = db.doc('adminSent/squadre_' + m.id);
      if (!RUN.done.has(ref.path) && !(await ref.get()).exists) {
        RUN.done.add(ref.path);
        RUN.played ??= (await db.collection('matches').where('status', '==', 'disputata').get()).docs.map(d => ({ id: d.id, ...d.data() }));
        const sq = balanceTeams({ players: await getPlayers(), matches: RUN.played }, titolari.map(e => e.name));
        const toks = await adminTokens();
        if (sq && toks.length) {
          const names = t => t.map(x => x.name + (x.gk ? ' 🧤' : '')).join(', ');
          const vars = { ...matchVars(m, ctx), bianchi: names(sq.white), blu: names(sq.blue), equilibrio: sq.equilibrio };
          const n = await push(toks, { title: render(N.squadre.title, vars), body: render(N.squadre.body, vars), url: `./#/partita/${m.id}` });
          console.log(`✔ squadre_${m.id}: ${n}/${toks.length} admin`);
        } else console.log(`squadre_${m.id}: ${toks.length ? 'pochi prenotati' : 'nessun telefono admin registrato'}`);
        await ref.set({ at: now, sent: !!(sq && toks.length) });
      }
    }

    // allarme lista corta: solo agli admin, se all'orario scelto le squadre non sono complete
    const ad = new Date(at(m, N.mancano?.time || '12:00')); ad.setDate(ad.getDate() - Math.max(0, Math.min(7, Math.round(+(N.mancano?.daysBefore ?? 1)))));
    const tAl = ad.getTime();
    if (N.mancano?.on && now >= tAl && now - tAl < 6 * H && now < k && now >= opens && titolari.length < MAXT) {
      const ref = db.doc('adminSent/mancano_' + m.id);
      if (!RUN.done.has(ref.path) && !(await ref.get()).exists) {
        RUN.done.add(ref.path);
        const toks = await adminTokens();
        let n = 0;
        if (toks.length) n = await push(toks, compose('mancano', m, await withPlayers()));
        await ref.set({ at: now, prenotati: titolari.length, sent: n });
        console.log(`✔ mancano_${m.id}: ${n}/${toks.length} admin (${titolari.length}/${MAXT})`);
      }
    }

        // promemoria PayPal personale, il giorno della partita all'orario scelto, a chi è in squadra e paga con PayPal
    const tPay = at(m, settings.paypal.time || '12:00');
    if (N.paypal.on && settings.paypal.link && now >= tPay && now - tPay < 6 * H) {
      const ids = titolari.filter(e => e.pay === 'paypal').map(e => e.name);
      await personal(`paypal_${m.id}`, 'paypal', m, ids, async () => (await linksOf(m.id)).filter(l => l.pay === 'paypal'), () => render(N.paypal.title, v()));
    }

    // lista d'attesa: chi era in attesa e ora è in squadra riceve l'avviso
    if (now < k) {
      const stRef = db.doc('matchState/' + m.id);
      if (!RUN.state.has(m.id)) RUN.state.set(m.id, ((await stRef.get()).data()?.riserve) || []);
      const prev = RUN.state.get(m.id);
      const inSquadra = new Set(titolari.map(e => low(e.name)));
      const promossi = prev.filter(n => inSquadra.has(low(n)));
      for (const name of promossi) {
        const slug = `${m.id}_${low(name).replace(/[^a-z0-9]+/g, '-')}_${list.length}`;
        if (N.promosso?.on)
          await personal(`promosso_${slug}`, 'promosso', m, [name], () => linksOf(m.id), () => `${render(N.promosso.title, v())} (${name})`);
        // chi entra in squadra dopo l'invio del promemoria lo riceve anche lui
        if (promGiaInviato)
          await personal(`promemoria_${slug}`, 'promemoria', m, [name], () => linksOf(m.id), () => `${render(N.promemoria.title, v())} (${name})`);
      }
      const now_r = riserve.map(e => e.name);
      if (JSON.stringify(now_r) !== JSON.stringify(prev)) { await stRef.set({ riserve: now_r, updatedAt: now }); RUN.state.set(m.id, now_r); }
    }
  }

  // ---- voti anonimi: spoglio delle schede e pubblicazione a votazione chiusa
  const sha = t => createHash('sha256').update(String(t), 'utf8').digest('hex');
  const VOTE_MS = 25 * H; // fine partita (~1 ora) + 24 ore

  // votazioni aperte: avviso personale a chi ha giocato, appena il risultato è salvato
  if (N.votoAperto?.on) for (const m of matches.filter(x => x.status === 'disputata')) {
    const k = kickoffOf(m).getTime();
    if (now < k || now >= k + VOTE_MS - H) continue; // non a votazione quasi chiusa
    const titolari = (bookings[m.id] || []).slice(0, MAXT).map(e => e.name);
    if (titolari.length) await personal(`votoAperto_${m.id}`, 'votoAperto', m, titolari, () => linksOf(m.id), () => render(N.votoAperto.title, matchVars(m, { ...ctx, nome: '…' })));
  }
  for (const d of [...live.inbox]) {
    if (RUN.done.has('in_' + d.id)) continue;
    RUN.done.add('in_' + d.id);
    const v = d.data(), m = matches.find(x => x.id === v.matchId);
    const sent = v.ts?.toMillis ? v.ts.toMillis() : 0;
    let esito = 'scartata';
    try {
      const list = m ? (bookings[m.id] || []) : [];
      const idx = list.findIndex(e => e.h && e.h === sha(v.key));
      const ids = m ? [...new Set(['white', 'blue'].flatMap(s => [m[s]?.goalkeeper, ...(m[s]?.players || [])]).filter(Boolean))] : [];
      if (m && m.status === 'disputata' && sent && sent < kickoffOf(m).getTime() + VOTE_MS && idx >= 0 && idx < MAXT) {
        const usedRef = db.doc('voteUsed/' + sha(m.id + '|' + v.key)), tallyRef = db.doc('voteTally/' + m.id);
        esito = await db.runTransaction(async tx => {
          if ((await tx.get(usedRef)).exists) return 'doppia';
          const t = (await tx.get(tallyRef)).data() || { sum: {}, count: {}, voters: 0, published: false };
          let n = 0;
          for (const [pid, val] of Object.entries(v.votes || {})) {
            const x = Math.round(+val);
            if (pid === v.self || !ids.includes(pid) || !(x >= 1 && x <= 5)) continue;
            t.sum[pid] = (t.sum[pid] || 0) + x; t.count[pid] = (t.count[pid] || 0) + 1; n++;
          }
          if (!n) return 'vuota';
          t.voters = (t.voters || 0) + 1;
          tx.set(tallyRef, t); tx.set(usedRef, { at: now }); // nessun legame tra votante e voti
          RUN.tally.delete(m.id);
          return 'valida';
        });
      }
    } catch (e) { console.error('voto', e.message); }
    await d.ref.delete();
    console.log(`🗳️ scheda ${esito}`);
  }
  // ---- giocatore del mese: dal 1° al 3 del mese, dalle 10, annuncio a tutti (una volta sola)
  const oggi = new Date(now);
  if (N.mese?.on && oggi.getDate() <= 3 && oggi.getHours() >= 10 && !RUN.meseDone) {
    RUN.meseDone = true;
    const ym = prevYm(oggi), id = `mese_${ym}`, stRef = db.doc('matchState/' + id);
    if (!(await alreadySent(id)) && !(await stRef.get()).exists) {
      const [y, mo] = ym.split('-').map(Number);
      const ms = (await db.collection('matches').where('kickoff', '>=', TS.fromMillis(+new Date(y, mo - 1, 1))).where('kickoff', '<', TS.fromMillis(+new Date(y, mo, 1))).get())
        .docs.map(d => ({ id: d.id, ...d.data() }));
      const best = monthlyBest({ players: await getPlayers(), matches: ms }, settings, ym);
      await stRef.set({ done: true, at: now, winners: best ? best.winners.map(w => w.id) : [] }); // non ricalcolare più
      if (best) await once(id, async () => {
        const w = best.winners;
        const vars = { nome: w.map(x => x.name).join(' e '), mese: MESI_IT[mo - 1], media: w[0].media.toFixed(2).replace('.', ','), pg: String(w[0].pg) };
        return { type: 'mese', audience: 'all', title: render(N.mese.title, vars), body: render(N.mese.body, vars), url: './#/statistiche' };
      });
    }
  }

  for (const m of matches.filter(x => x.status === 'disputata' && now >= kickoffOf(x).getTime() + VOTE_MS && now - kickoffOf(x).getTime() < VOTE_MS + 7 * 24 * H)) {
    const ref = db.doc('voteTally/' + m.id);
    if (!RUN.tally.has(m.id)) { const t = await ref.get(); RUN.tally.set(m.id, t.exists ? { published: !!t.data().published } : null); }
    const t = RUN.tally.get(m.id);
    if (t && !t.published) { await ref.update({ published: true }); t.published = true; console.log(`⭐ pagelle pubblicate: ${m.id}`); }
    if (t && N.pagelle?.on && now - kickoffOf(m).getTime() < VOTE_MS + 12 * H)
      await once(`pagelle_${m.id}`, async () => ({ type: 'pagelle', matchId: m.id, audience: 'all', ...compose('pagelle', m, await withPlayers()) }));
  }

}

// L'automazione parte ogni 5 minuti (minimo consentito da GitHub);
// mentre è accesa controlla ogni minuto, così le notifiche arrivano entro 1-2 minuti.
const ROUNDS = +(process.env.ROUNDS || 4);
for (let r = 0; r < ROUNDS; r++) {
  try { await tick(); } catch (e) { console.error('Errore nel controllo:', e.stack || e.message); }
  if (r < ROUNDS - 1) await new Promise(res => setTimeout(res, 60e3));
}
unsubs.forEach(u => { try { u(); } catch { /* */ } });
console.log('Fatto.');
process.exit(0);
