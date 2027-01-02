// Livello dati: Firebase (produzione) oppure DEMO (localStorage) se non configurato.
import * as CFG from './config.js';
const { FIREBASE_CONFIG, ADMIN_EMAILS, VAPID_KEY } = CFG;
// proprietario: l'unico che vede la dashboard (visite e accessi admin)
const ownerOf = admins => String(CFG.OWNER_EMAIL || admins[0] || '').trim().toLowerCase();
import { DEFAULT_SETTINGS, kickoffOf, opensOf, closesOf } from './stats.js';

export const isConfigured = () => !!(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);

export async function createStore(onChange) {
  return isConfigured() ? firebaseStore(onChange) : demoStore(onChange);
}

const clean = o => JSON.parse(JSON.stringify(o));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

export { kickoffOf, opensOf, closesOf };

// max = posti in squadra + lista d'attesa. h = impronta della chiave segreta che permette di annullare
function appendBooking(list, name, max, pay, h) {
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 30) throw new Error('NOME');
  if (list.length >= max) throw new Error('PIENO');
  if (list.some(e => norm(e.name) === norm(n))) throw new Error('DUP');
  return [...list, { name: n, ts: Date.now(), pay: pay === 'paypal' ? 'paypal' : 'contanti', h }];
}
// chiave segreta (resta solo su questo telefono) e la sua impronta SHA-256 (salvata nella prenotazione)
async function sha256hex(t) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function newSecret() { return [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join(''); }

// ---------------------------------------------------------------- FIREBASE
async function firebaseStore(onChange) {
  const B = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(B + 'firebase-app.js'), import(B + 'firebase-firestore.js'), import(B + 'firebase-auth.js')
  ]);
  const app = initializeApp(FIREBASE_CONFIG);
  // copia locale dei dati sul telefono: riaprendo l'app si scaricano solo le novità (meno letture, apertura più veloce)
  let db;
  try { db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) }); }
  catch { db = fs.getFirestore(app); }
  const auth = au.getAuth(app);
  const admins = ADMIN_EMAILS.map(e => e.trim().toLowerCase());

  const st = { players: [], matches: [], bookings: {}, adjustments: [], albo: [], cassa: [], votes: {}, notifications: [], settings: {}, user: null, isAdmin: false, ready: false, demo: false };
  const loaded = new Set(), need = ['players', 'matches', 'bookings', 'adjustments', 'albo', 'settings'];
  const emit = (key, patch) => {
    Object.assign(st, patch); if (key) loaded.add(key);
    st.ready = need.every(k => loaded.has(k));
    onChange({ ...st });
  };
  const onErr = key => e => { console.error(key, e); emit(key, {}); };
  const coll = name => fs.onSnapshot(fs.collection(db, name),
    s => emit(name, { [name]: s.docs.map(d => ({ id: d.id, ...d.data() })) }), onErr(name));
  ['players', 'matches', 'adjustments', 'albo', 'cassa'].forEach(coll);
  // notifiche: solo le ultime 30 (la raccolta cresce durante la stagione)
  fs.onSnapshot(fs.query(fs.collection(db, 'notifications'), fs.orderBy('createdAt', 'desc'), fs.limit(30)),
    s => emit('notifications', { notifications: s.docs.map(d => ({ id: d.id, ...d.data() })) }), onErr('notifications'));
  fs.onSnapshot(fs.collection(db, 'bookings'), s => {
    const b = {}; s.docs.forEach(d => { b[d.id] = d.data().list || []; }); emit('bookings', { bookings: b });
  }, onErr('bookings'));
  // risultati dei voti: leggibili solo quando la votazione è chiusa (published)
  fs.onSnapshot(fs.query(fs.collection(db, 'voteTally'), fs.where('published', '==', true)), s => {
    const v = {}; s.docs.forEach(d => { v[d.id] = d.data(); }); emit('votes', { votes: v });
  }, onErr('votes'));
  fs.onSnapshot(fs.doc(db, 'config', 'settings'), d => emit('settings', { settings: d.exists() ? d.data() : {} }), onErr('settings'));
  // telefono di un admin: registrato a parte, così riceve anche le notifiche riservate agli admin (squadre consigliate)
  let adminEmail = '';
  async function registerAdminDevice() {
    let token = null; try { token = localStorage.getItem('bl_token'); } catch { /* */ }
    if (adminEmail && token) await fs.setDoc(fs.doc(db, 'adminDevices', token), { token, email: adminEmail, updatedAt: Date.now() }).catch(e => console.warn(e));
  }
  au.onAuthStateChanged(auth, u => {
    const email = (u?.email || '').toLowerCase(), isAdmin = !!u && admins.includes(email);
    adminEmail = isAdmin ? email : '';
    emit(null, { user: u ? { email, name: u.displayName || email } : null, isAdmin, isOwner: isAdmin && email === ownerOf(admins), owner: ownerOf(admins) });
    registerAdminDevice();
  });
  au.getRedirectResult(auth).catch(e => console.warn(e));
  // collega il dispositivo alla prenotazione (serve per promemoria partita, PayPal e avviso posto liberato)
  async function linkDevice(matchId, name, pay) {
    let token = null; try { token = localStorage.getItem('bl_token'); } catch { /* */ }
    if (token) await fs.addDoc(fs.collection(db, 'bookingTokens'), { matchId, name: String(name).trim(), token, pay: pay === 'paypal' ? 'paypal' : 'contanti', createdAt: Date.now() }).catch(e => console.warn(e));
  }

  return {
    async login() {
      const p = new au.GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
      try { await au.signInWithPopup(auth, p); }
      catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code))
          return au.signInWithRedirect(auth, p);
        throw e;
      }
    },
    logout: () => au.signOut(auth),
    // ---- statistiche visite (un documento al giorno, contatori) e registro accessi admin
    async track(b) {
      const inc = fs.increment, map = o => Object.fromEntries(Object.entries(o).map(([k, n]) => [k, inc(n)]));
      const d = { v: inc(b.v), e: inc(b.e), a: map(b.a), p: map(b.p), h: map(b.h), plat: map({ [b.plat]: b.v }),
        d: { [b.vid]: { n: inc(b.v), e: inc(b.e), name: b.name || '', plat: b.plat, last: Date.now() } } };
      await fs.setDoc(fs.doc(db, 'analytics', b.day), d, { merge: true });
    },
    async logAdmin(x) {
      if (!adminEmail) return;
      await fs.addDoc(fs.collection(db, 'adminLog'), { email: adminEmail, at: fs.serverTimestamp(), kind: x.kind, what: String(x.what || '').slice(0, 140), plat: x.plat || '', ua: navigator.userAgent.slice(0, 160) });
    },
    async getAnalytics(fromDay) {
      const s = await fs.getDocs(fs.query(fs.collection(db, 'analytics'), fs.where(fs.documentId(), '>=', fromDay)));
      return s.docs.map(d => ({ day: d.id, ...d.data() }));
    },
    async getAdminLog(fromMs) {
      const s = await fs.getDocs(fs.query(fs.collection(db, 'adminLog'), fs.where('at', '>=', fs.Timestamp.fromMillis(fromMs)), fs.orderBy('at', 'desc'), fs.limit(500)));
      return s.docs.map(d => ({ id: d.id, ...d.data(), at: d.data().at?.toMillis?.() || Date.now() }));
    },
    async savePlayer(p) {
      const { id, ...d } = clean(p);
      if (id) { await fs.setDoc(fs.doc(db, 'players', id), d, { merge: true }); return id; }
      return (await fs.addDoc(fs.collection(db, 'players'), { ...d, createdAt: Date.now() })).id;
    },
    async deletePlayer(id) {
      await fs.deleteDoc(fs.doc(db, 'players', id));
      try { await fs.deleteDoc(fs.doc(db, 'photos', id)); } catch { /* nessuna foto */ }
    },
    // foto in una raccolta a parte: si scarica solo quando si apre la scheda del giocatore
    async getPhoto(id) { const d = await fs.getDoc(fs.doc(db, 'photos', id)); return d.exists() ? d.data().data : null; },
    async setPhoto(id, data) {
      if (data) { const v = Date.now(); await fs.setDoc(fs.doc(db, 'photos', id), { data, updatedAt: v }); await fs.setDoc(fs.doc(db, 'players', id), { photo: v }, { merge: true }); }
      else { await fs.deleteDoc(fs.doc(db, 'photos', id)); await fs.setDoc(fs.doc(db, 'players', id), { photo: fs.deleteField() }, { merge: true }); }
    },
    async saveMatch(m, { openTime, maxTotal, closeHours }) {
      const { id, ...d0 } = clean(m);
      const d = { ...d0, maxPlayers: maxTotal, updatedAt: Date.now(),
        kickoff: fs.Timestamp.fromDate(kickoffOf(m)), bookingOpens: fs.Timestamp.fromDate(opensOf(m, openTime)),
        bookingCloses: fs.Timestamp.fromDate(closesOf(m, closeHours)) };
      if (id) { await fs.setDoc(fs.doc(db, 'matches', id), d); return id; }
      return (await fs.addDoc(fs.collection(db, 'matches'), { ...d, createdAt: Date.now() })).id;
    },
    async deleteMatch(id) {
      await fs.deleteDoc(fs.doc(db, 'matches', id));
      await fs.deleteDoc(fs.doc(db, 'bookings', id)).catch(() => {});
    },
    async book(matchId, name, max, pay) {
      const secret = newSecret(), h = await sha256hex(secret);
      await fs.runTransaction(db, async tx => {
        const ref = fs.doc(db, 'bookings', matchId);
        const snap = await tx.get(ref);
        const list = snap.exists() ? (snap.data().list || []) : [];
        const nl = appendBooking(list, name, max, pay, h);
        snap.exists() ? tx.update(ref, { list: nl }) : tx.set(ref, { list: nl });
      });
      setTimeout(() => linkDevice(matchId, name, pay), 0);
      return secret;
    },
    // annulla la propria prenotazione: serve la chiave segreta salvata su questo telefono
    async cancelBooking(matchId, secret) {
      const h = await sha256hex(secret);
      await fs.runTransaction(db, async tx => {
        const ref = fs.doc(db, 'bookings', matchId);
        const snap = await tx.get(ref);
        const list = snap.exists() ? (snap.data().list || []) : [];
        const idx = list.findIndex(e => e.h === h);
        if (idx < 0) throw new Error('NONTROVATA');
        tx.update(ref, { list: list.filter((_, i) => i !== idx), cancelKey: secret, cancelIdx: idx });
      });
    },
    queueNotification: n => fs.addDoc(fs.collection(db, 'notifications'), { ...clean(n), status: 'pending', createdAt: Date.now() }),
    deleteNotification: id => fs.deleteDoc(fs.doc(db, 'notifications', id)),
    async removeBooking(matchId, idx) {
      const ref = fs.doc(db, 'bookings', matchId);
      const snap = await fs.getDoc(ref);
      const list = (snap.data()?.list || []).filter((_, i) => i !== idx);
      await fs.setDoc(ref, { list });
    },
    saveAdjustment: a => fs.addDoc(fs.collection(db, 'adjustments'), { ...clean(a), createdAt: Date.now() }),
    deleteAdjustment: id => fs.deleteDoc(fs.doc(db, 'adjustments', id)),
    // Fondo cassa: movimenti { date: 'AAAA-MM-GG', amount: +entrata / -uscita, note }
    async saveCassa(m) {
      const { id, ...d } = clean(m);
      if (id) return fs.setDoc(fs.doc(db, 'cassa', id), { ...d, updatedAt: Date.now() }, { merge: true });
      return fs.addDoc(fs.collection(db, 'cassa'), { ...d, createdAt: Date.now() });
    },
    deleteCassa: id => fs.deleteDoc(fs.doc(db, 'cassa', id)),
    // voto anonimo: la scheda va in una cassetta non leggibile; lo spoglio lo fa lo script ogni 5 minuti
    sendVote: (matchId, key, self, votes) => fs.addDoc(fs.collection(db, 'voteInbox'), { matchId, key, self, votes, ts: fs.serverTimestamp() }),
    saveSettings: s => fs.setDoc(fs.doc(db, 'config', 'settings'), clean(s)),
    // Fine stagione: salva l'albo d'oro, poi cancella partite, prenotazioni e bonus/malus.
    async archiveSeason(entry, newSeason) {
      await fs.setDoc(fs.doc(db, 'albo', String(entry.season)), clean(entry));
      for (const name of ['matches', 'bookings', 'adjustments']) {
        const snap = await fs.getDocs(fs.collection(db, name));
        for (let i = 0; i < snap.docs.length; i += 400) {
          const batch = fs.writeBatch(db);
          snap.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
          await batch.commit();
        }
      }
      await fs.setDoc(fs.doc(db, 'config', 'settings'), { currentSeason: newSeason }, { merge: true });
    },
    deleteAlbo: id => fs.deleteDoc(fs.doc(db, 'albo', id)),
    // modifica (o aggiunta a mano) di una stagione dell'albo d'oro
    saveAlbo: ({ id, ...e }) => fs.setDoc(fs.doc(db, 'albo', String(id || e.season).replace(/\//g, '-')), clean(e)),
    async subscribePush() {
      if (!VAPID_KEY) return 'no-vapid';
      const m = await import(B + 'firebase-messaging.js');
      if (!(await m.isSupported())) return 'unsupported';
      const reg = await navigator.serviceWorker.ready;
      const token = await m.getToken(m.getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
      await fs.setDoc(fs.doc(db, 'subscribers', token), { token, createdAt: Date.now(), ua: navigator.userAgent.slice(0, 120) });
      try { localStorage.setItem('bl_token', token); } catch { /* */ }
      await registerAdminDevice();
      return 'ok';
    }
  };
}

// ---------------------------------------------------------------- DEMO
function demoStore(onChange) {
  const KEY = 'bl_demo_v8';
  let mem = null;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return mem; } };
  const save = () => { mem = data; try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* memoria */ } };
  let data = load() || seed();
  let user = null;
  const emit = () => {
    save();
    const votes = Object.fromEntries(Object.entries(data.voteTally || {}).filter(([, t]) => t.published));
    onChange({ ...clean(data), votes, user, isAdmin: !!user, isOwner: !!user, owner: 'admin@demo', ready: true, demo: true });
  };
  const ok = r => { emit(); return r; };
  setTimeout(emit, 0);

  return {
    async login() { user = { email: 'admin@demo', name: 'Admin demo' }; emit(); },
    async track() { /* demo: niente statistiche reali */ },
    async logAdmin() { /* demo */ },
    async getAnalytics(fromDay) { return demoAnalytics(data, fromDay); },
    async getAdminLog(fromMs) { return demoAdminLog(fromMs); },
    async logout() { user = null; emit(); },
    async savePlayer(p) {
      const id = p.id || uid(); const i = data.players.findIndex(x => x.id === id);
      i >= 0 ? (data.players[i] = { ...data.players[i], ...clean(p) }) : data.players.push({ ...clean(p), id, createdAt: Date.now() });
      return ok(id);
    },
    async deletePlayer(id) { data.players = data.players.filter(p => p.id !== id); if (data.photos) delete data.photos[id]; ok(); },
    async getPhoto(id) { return data.photos?.[id] || null; },
    async setPhoto(id, img) {
      data.photos ??= {}; const pl = data.players.find(x => x.id === id);
      if (img) { data.photos[id] = img; if (pl) pl.photo = Date.now(); } else { delete data.photos[id]; if (pl) delete pl.photo; }
      ok();
    },
    async saveMatch(m) {
      const id = m.id || uid(); const i = data.matches.findIndex(x => x.id === id);
      const d = { ...clean(m), id };
      i >= 0 ? (data.matches[i] = d) : data.matches.push(d);
      return ok(id);
    },
    async deleteMatch(id) { data.matches = data.matches.filter(m => m.id !== id); delete data.bookings[id]; ok(); },
    async book(matchId, name, max, pay) {
      const secret = newSecret(), h = await sha256hex(secret);
      data.bookings[matchId] = appendBooking(data.bookings[matchId] || [], name, max, pay, h); ok(); return secret;
    },
    async cancelBooking(matchId, secret) {
      const h = await sha256hex(secret), list = data.bookings[matchId] || [];
      if (!list.some(e => e.h === h)) throw new Error('NONTROVATA');
      data.bookings[matchId] = list.filter(e => e.h !== h); ok();
    },
    async queueNotification(n) { // in demo la notifica risulta subito "inviata"
      data.notifications = [{ ...clean(n), id: uid(), status: 'sent', createdAt: Date.now(), sentAt: Date.now() }, ...(data.notifications || [])];
      ok();
      try { if (Notification.permission === 'granted') new Notification(n.title, { body: n.body, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png' }); } catch { /* */ }
    },
    async deleteNotification(id) { data.notifications = (data.notifications || []).filter(x => x.id !== id); ok(); },
    async removeBooking(matchId, idx) { data.bookings[matchId] = (data.bookings[matchId] || []).filter((_, i) => i !== idx); ok(); },
    async saveAdjustment(a) { data.adjustments.push({ ...clean(a), id: uid(), createdAt: Date.now() }); ok(); },
    async deleteAdjustment(id) { data.adjustments = data.adjustments.filter(a => a.id !== id); ok(); },
    async saveCassa(m) {
      data.cassa ??= []; const i = m.id ? data.cassa.findIndex(x => x.id === m.id) : -1;
      i >= 0 ? (data.cassa[i] = { ...data.cassa[i], ...clean(m), updatedAt: Date.now() }) : data.cassa.push({ ...clean(m), id: uid(), createdAt: Date.now() });
      ok();
    },
    async deleteCassa(id) { data.cassa = (data.cassa || []).filter(x => x.id !== id); ok(); },
    async sendVote(matchId, key, self, votes) {
      data.voteTally ??= {}; const t = data.voteTally[matchId] ??= { sum: {}, count: {}, voters: 0, published: false };
      for (const [pid, v] of Object.entries(votes)) if (pid !== self && v >= 1 && v <= 5) { t.sum[pid] = (t.sum[pid] || 0) + v; t.count[pid] = (t.count[pid] || 0) + 1; }
      t.voters++; ok();
    },
    async publishVotes(matchId) { const t = data.voteTally?.[matchId]; if (t) t.published = true; ok(); },
    async saveSettings(s) { data.settings = clean(s); ok(); },
    async archiveSeason(entry, newSeason) {
      data.albo = data.albo.filter(a => a.id !== String(entry.season));
      data.albo.push({ ...clean(entry), id: String(entry.season) });
      data.matches = []; data.bookings = {}; data.adjustments = [];
      data.settings = { ...data.settings, currentSeason: newSeason };
      ok();
    },
    async deleteAlbo(id) { data.albo = data.albo.filter(a => a.id !== id); ok(); },
    async saveAlbo({ id, ...e }) { id = String(id || e.season).replace(/\//g, '-'); data.albo = data.albo.filter(a => a.id !== id); data.albo.push({ ...clean(e), id }); ok(); },
    async subscribePush() { return 'demo'; },
    resetDemo() { data = seed(); ok(); }
  };
}

function seed() {
  // Dati demo pensati per mostrare ogni caso: sbarramento, autogol, pareggi, porta inviolata,
  // bonus/malus, giocatore senza numero, prenotati non in rosa, lista completa, prenotazioni da aprire.
  let r = 11;
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const shuffle = a => a.map(v => [rnd(), v]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const season = String(now.getFullYear()), prev = String(now.getFullYear() - 1);

  // [nome, numero, ruolo, presenze su 8 partite, "fiuto del gol"]
  const roster = [
    ['Marco R.', 10, 'g', 8, 3], ['Luca B.', 9, 'g', 8, 4], ['Ale "Bomber" T.', 7, 'g', 7, 3],
    ['Davide P.', 1, 'p', 7, 0], ['Simone G.', 11, 'g', 7, 3], ['Fabio C.', 4, 'g', 8, 1],
    ['Andrea M.', 8, 'g', 8, 2], ['Matteo L.', 5, 'g', 7, 1], ['Giorgio S.', 6, 'g', 5, 2],
    ['Stefano V.', 3, 'g', 7, 1], ['Paolo D.', 14, 'g', 6, 2], ['Roberto F.', 2, 'g', 7, 1],
    ['Daniele N.', 12, 'p', 6, 0], ['Francesco Z.', 17, 'g', 4, 3], ['Emanuele B.', 21, 'g', 7, 2],
    ['Cristian A.', 23, 'g', 3, 8], ['Valerio M.', 19, 'g', 7, 1], ['Gianluca P.', 16, 'g', 6, 2],
    ['Lorenzo T.', 18, 'g', 4, 2], ['Massimo R.', 20, 'g', 2, 1], ['Riccardo L.', 22, 'p', 3, 0],
    ['Tommaso', '', 'g', 1, 1]
  ];
  const players = roster.map(([name, number, role], i) => ({ id: 'p' + i, name, number, role: role === 'p' ? 'portiere' : 'giocatore', createdAt: 0 }));
  const P = Object.fromEntries(players.map(p => [p.name, p.id]));
  const weight = Object.fromEntries(roster.map((x, i) => ['p' + i, x[4]]));

  // Presenze: portieri fissi a mano (sempre 2 per partita), gli altri distribuiti
  const att = Array.from({ length: 8 }, () => new Set());
  const gkPlan = { 'Davide P.': [0, 1, 2, 4, 5, 6, 7], 'Daniele N.': [0, 2, 3, 4, 6, 7], 'Riccardo L.': [1, 3, 5] };
  for (const [n, ms] of Object.entries(gkPlan)) ms.forEach(m => att[m].add(P[n]));
  roster.forEach(([name, , role, n], i) => {
    if (role === 'p') return;
    const order = shuffle([0, 1, 2, 3, 4, 5, 6, 7]).sort((a, b) => att[a].size - att[b].size);
    order.slice(0, n).forEach(m => att[m].add('p' + i));
  });

  // Risultati voluti: [bianchi, blu, autogol] — autogol: [squadra di chi lo fa, nome]
  const plan = [
    [5, 3], [4, 4, ['blue', 'Roberto F.']], [2, 6], [3, 0], [7, 5], [3, 3], [1, 2, ['white', 'Fabio C.']], [4, 6]
  ];
  const next = new Date(now); let diff = (4 - now.getDay() + 7) % 7;
  if (diff === 0 && now.getHours() >= 21) diff = 7;
  next.setDate(now.getDate() + diff);
  const pickBy = ids => { const tot = ids.reduce((a, id) => a + weight[id] + .2, 0); let x = rnd() * tot;
    for (const id of ids) { x -= weight[id] + .2; if (x <= 0) return id; } return ids[0]; };

  const matches = plan.map(([sw, sb, og], k) => {
    const d = new Date(next); d.setDate(next.getDate() - 7 * (8 - k));
    const ids = [...att[k]];
    const gks = ids.filter(id => players.find(p => p.id === id).role === 'portiere');
    const field = shuffle(ids.filter(id => !gks.includes(id)));
    if (og) { // chi fa autogol deve stare nella squadra indicata
      const who = P[og[1]]; if (!field.includes(who)) field.push(who);
    }
    const white = { players: [gks[0]], goalkeeper: gks[0], goals: {}, own: {}, mvp: '', extra: 0 };
    const blue = { players: [gks[1]], goalkeeper: gks[1], goals: {}, own: {}, mvp: '', extra: 0 };
    const ogWho = og && P[og[1]];
    field.filter(id => id !== ogWho).forEach((id, i) => (i % 2 ? blue : white).players.push(id));
    if (og) (og[0] === 'white' ? white : blue).players.push(ogWho);
    if (og) (og[0] === 'white' ? white : blue).own[ogWho] = 1;
    while (Math.abs(white.players.length - blue.players.length) > 1) { // pareggia il numero
      const [big, small] = white.players.length > blue.players.length ? [white, blue] : [blue, white];
      const mv = big.players.find(id => id !== big.goalkeeper && id !== ogWho);
      big.players = big.players.filter(id => id !== mv); small.players.push(mv);
    }
    const fill = (t, n) => { const f = t.players.filter(id => id !== t.goalkeeper);
      if (f.includes(P['Cristian A.']) && n >= 3) { t.goals[P['Cristian A.']] = 3; n -= 3; } // bomber occasionale
      for (let g = 0; g < n; g++) { const id = pickBy(f); t.goals[id] = (t.goals[id] || 0) + 1; } };
    fill(white, sw - (og && og[0] === 'blue' ? 1 : 0));
    fill(blue, sb - (og && og[0] === 'white' ? 1 : 0));
    for (const t of [white, blue]) {
      const top = Object.entries(t.goals).sort((a, b) => b[1] - a[1])[0];
      t.mvp = rnd() < .65 && top ? top[0] : shuffle(t.players)[0];
    }
    return { id: 'm' + k, date: iso(d), time: '21:00', status: 'disputata', season, notes: '', white, blue };
  });
  // Esempi con nota
  matches[3].notes = 'Porta inviolata per i BIANCHI 🧤';
  matches[1].notes = 'Pareggio deciso da un autogol all\'ultimo minuto';

  // Partite da disputare
  const empty = () => ({ players: [], goalkeeper: '', goals: {}, own: {}, mvp: '', extra: 0 });
  let rec = new Date(next); rec.setDate(next.getDate() - 2); rec.setHours(21, 0, 0, 0);
  if (rec <= now) rec.setDate(rec.getDate() + 7);
  const n2 = new Date(next); n2.setDate(next.getDate() + 7);
  const full = shuffle(players.filter(p => p.role !== 'portiere')).slice(0, 16).map(p => p.id);
  const recWhite = { ...empty(), players: [P['Davide P.'], ...full.slice(0, 8)], goalkeeper: P['Davide P.'] };
  const recBlue = { ...empty(), players: [P['Daniele N.'], ...full.slice(8)], goalkeeper: P['Daniele N.'] };
  matches.push({ id: 'rec', date: iso(rec), time: '20:30', status: 'da_disputare', season, notes: 'Recupero: lista completa e squadre già fatte', white: recWhite, blue: recBlue });
  matches.push({ id: 'next', date: iso(next), time: '21:00', status: 'da_disputare', season, notes: '', white: empty(), blue: empty() });
  matches.push({ id: 'next2', date: iso(n2), time: '21:00', status: 'da_disputare', season, notes: '', white: empty(), blue: empty() });

  const t0 = Date.now();
  const pn = id => players.find(p => p.id === id).name;
  const bookings = {
    rec: [...recWhite.players, ...recBlue.players].map((id, i) => ({ name: pn(id), ts: t0 - (18 - i) * 1800e3 })),
    next: [...shuffle(players.filter(p => p.number !== '')).slice(0, 9).map(p => p.name), 'Tommaso', 'Mario Rossi']
      .map((name, i) => ({ name, ts: t0 - (11 - i) * 2400e3 }))
  };

  const adjustments = [
    { id: 'a1', ranking: 'marcatori', playerId: P['Luca B.'], points: 1, reason: 'Gol da centrocampo (bonus del presidente)', season, createdAt: t0 - 5e8 },
    { id: 'a2', ranking: 'giocatori', playerId: P['Fabio C.'], points: -3, reason: 'Assenza non comunicata', season, createdAt: t0 - 4e8 },
    { id: 'a3', ranking: 'portieri', playerId: P['Davide P.'], points: 2, reason: 'Rigore parato', season, createdAt: t0 - 3e8 },
    { id: 'a4', ranking: 'mvp', playerId: P['Marco R.'], points: 1, reason: 'MVP del mese', season, createdAt: t0 - 2e8 }
  ];

  const prev2 = String(now.getFullYear() - 2);
  const albo = [
    { id: prev, season: prev, archivedAt: t0 - 330 * 864e5, matches: 38, sections: {
      marcatori: ['1. 7 Ale "Bomber" T. — 41 gol', '2. 9 Luca B. — 33 gol', '3. 11 Simone G. — 29 gol', '4. 23 Cristian A. — 22 gol', '5. 10 Marco R. — 19 gol'],
      giocatori: ['1. 10 Marco R. — 72 pt', '2. 4 Fabio C. — 66 pt', '3. 9 Luca B. — 61 pt', '3. 8 Andrea M. — 61 pt', '5. 6 Giorgio S. — 55 pt'],
      portieri: ['1. 1 Davide P. — 58 pt', '2. 12 Daniele N. — 47 pt'],
      mvp: ['1. 7 Ale "Bomber" T. — 11 MVP', '2. 10 Marco R. — 8 MVP', '3. 3 Stefano V. — 6 MVP'] } },
    { id: prev2, season: prev2, archivedAt: t0 - 700 * 864e5, matches: 35, sections: {
      marcatori: ['1. 9 Luca B. — 37 gol', '2. 7 Ale "Bomber" T. — 35 gol', '3. 17 Francesco Z. — 24 gol'],
      giocatori: ['1. 4 Fabio C. — 70 pt', '2. 10 Marco R. — 64 pt', '3. 2 Roberto F. — 58 pt'],
      portieri: ['1. 12 Daniele N. — 51 pt', '2. 1 Davide P. — 49 pt'],
      mvp: ['1. 9 Luca B. — 9 MVP', '2. 4 Fabio C. — 7 MVP', '3. 7 Ale "Bomber" T. — 7 MVP'] } }
  ];

  const dd = n => { const d = new Date(t0 - n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const cassa = [
    { id: 'c1', date: dd(70), amount: 120, note: 'Quote di settembre (avanzo dopo il campo)' },
    { id: 'c2', date: dd(55), amount: -85, note: 'Palloni nuovi (5 pezzi)' },
    { id: 'c3', date: dd(40), amount: 95, note: 'Quote di ottobre' },
    { id: 'c4', date: dd(28), amount: -60, note: 'Pettorine BIANCHI e BLU' },
    { id: 'c5', date: dd(12), amount: 50, note: 'Sponsor bar del campo' },
    { id: 'c6', date: dd(5), amount: -42.5, note: 'Cena di fine girone (contributo)' }
  ].map((c, i) => ({ ...c, createdAt: t0 - (10 - i) * 864e5 }));
  const settings = { ...DEFAULT_SETTINGS, currentSeason: season, fieldFee: '€ 7 a testa', cassa: { iniziale: 150 },
    paypal: { link: 'paypal.me/bomberleague', amount: '7', time: '12:00' } };
  // metà dei prenotati di giovedì sceglie PayPal
  bookings.next.forEach((b, i) => { b.pay = i % 2 ? 'paypal' : 'contanti'; });
  bookings.rec.forEach((b, i) => { b.pay = i % 3 ? 'contanti' : 'paypal'; });
  const H = 3600e3;
  const notifications = [
    { id: 'n1', type: 'apertura', matchId: 'next', title: 'Prenotazioni aperte! ⚽', body: `Si gioca giovedì: prenota il tuo posto!`, status: 'sent', createdAt: t0 - 2 * H, url: './#/partita/next' },
    { id: 'n2', type: 'chiusura', matchId: 'rec', title: 'Prenotazioni chiuse 🔒', body: 'Lista completa per il recupero: 18 prenotati. Ci vediamo in campo!', status: 'sent', createdAt: t0 - 5 * H, url: './#/partita/rec' },
    { id: 'n3', type: 'formazioni', matchId: 'rec', title: 'Formazioni del recupero', body: 'Le squadre sono pronte: apri la partita per vederle.', status: 'sent', createdAt: t0 - 4 * H, url: './#/partita/rec' },
    { id: 'n4', type: 'aggiornamento', matchId: 'm7', title: 'Aggiornamento partita', body: 'Risultato inserito: BIANCHI 4 – 6 BLU', status: 'sent', createdAt: t0 - 40 * H, url: './#/partita/m7' }
  ];
  // voti demo: risultati pubblicati per le partite giocate tranne l'ultima (che resta aperta al voto)
  const voteTally = {};
  const playedM = matches.filter(m => m.status === 'disputata').sort((a, b) => a.date.localeCompare(b.date));
  playedM.slice(0, -1).forEach((m, k) => {
    const ids = [...new Set([m.white, m.blue].flatMap(t => [t.goalkeeper, ...(t.players || [])]).filter(Boolean))];
    const t = { sum: {}, count: {}, voters: Math.max(0, ids.length - 3 - (k % 3)), published: true };
    ids.forEach((id, i) => { const n = t.voters - (i % 4 === 0 ? 1 : 0); const avg = 2 + ((i * 7 + k * 3) % 30) / 10; t.count[id] = n; t.sum[id] = Math.round(avg * n); });
    voteTally[m.id] = t;
  });
  return { players, matches, bookings, adjustments, albo, cassa, voteTally, notifications, settings };
}

// ---- dati di esempio per la dashboard in modalità demo
function rnd(seed) { let x = seed % 2147483647 || 1; return () => (x = x * 16807 % 2147483647) / 2147483647; }
function demoAnalytics(data, fromDay) {
  const r = rnd(42), out = [], names = (data.players || []).map(p => p.name).slice(0, 16);
  const pages = ['partite', 'partita', 'classifiche', 'giocatori', 'giocatore', 'statistiche', 'albo', 'cassa', 'notifiche'];
  const acts = ['book', 'sendvote', 'cal', 'share', 'notif', 'vstar'], plats = ['Android (app)', 'iPhone (Home)', 'iPhone (Safari)', 'Computer'];
  for (let i = 89; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (day < fromDay) continue;
    const wd = d.getDay(), base = wd === 4 ? 38 : wd === 5 ? 30 : wd === 3 ? 22 : wd === 6 ? 14 : 9;
    const doc = { day, v: 0, e: 0, a: {}, p: {}, h: {}, plat: {}, d: {} };
    const who = names.filter(() => r() < base / 45);
    who.forEach((name, k) => {
      const n = 1 + Math.floor(r() * 3), e = n * (2 + Math.floor(r() * 6)), plat = plats[(name.length + k) % plats.length];
      doc.v += n; doc.e += e; doc.plat[plat] = (doc.plat[plat] || 0) + n;
      doc.d['demo_' + name] = { n, e, name: r() < 0.85 ? name : '', plat, last: +d + (18 + Math.floor(r() * 5)) * 3600e3 };
      for (let j = 0; j < e; j++) {
        const pg = pages[Math.floor(r() * r() * pages.length)]; doc.p[pg] = (doc.p[pg] || 0) + 1;
        if (r() < 0.35) { const a = acts[Math.floor(r() * acts.length)]; doc.a[a] = (doc.a[a] || 0) + 1; }
      }
      const h = String(r() < 0.7 ? 18 + Math.floor(r() * 5) : 8 + Math.floor(r() * 10)); doc.h[h] = (doc.h[h] || 0) + n;
    });
    if (doc.v) out.push(doc);
  }
  return out;
}
function demoAdminLog(fromMs) {
  const r = rnd(7), out = [], email = 'francescotarsia1981@gmail.com';
  const what = ['Partita salvata: giovedì — BIANCHI 7 – 5 BLU', 'Giocatore modificato: Luca', 'Movimento cassa: campo', 'Impostazioni salvate', 'Notifiche salvate'];
  for (let i = 0; i < 60; i++) {
    const at = Date.now() - Math.floor(r() * 60) * 86400e3 - Math.floor(r() * 12) * 3600e3;
    if (at < fromMs) continue;
    out.push({ id: 'a' + i, email, at, kind: 'accesso', what: 'Apertura app da admin', plat: r() < 0.7 ? 'Android (app)' : 'Computer' });
    if (r() < 0.5) out.push({ id: 'b' + i, email, at: at + 120e3, kind: 'azione', what: what[Math.floor(r() * what.length)], plat: 'Android (app)' });
  }
  return out.sort((a, b) => b.at - a.at);
}
