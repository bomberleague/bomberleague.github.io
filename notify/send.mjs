// BOMBER LEAGUE — invio notifiche push (eseguito da GitHub Actions ogni 10 minuti)
// 1) notifiche automatiche: apertura prenotazioni, chiusura prenotazioni, promemoria PayPal
// 2) notifiche in coda create dagli admin (formazioni, aggiornamenti, prove)
import admin from 'firebase-admin';
import { mergeSettings, kickoffOf, opensOf, closesOf } from '../js/stats.js';
import { compose, matchVars, render } from '../js/notify.js';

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
        return db.doc('subscribers/' + tokens[i + j]).delete().catch(() => {});
    }));
  }
  return ok;
}

// notifica registrata con id fisso = inviata una sola volta
async function once(id, data, tokens) {
  const ref = db.doc('notifications/' + id);
  if ((await ref.get()).exists) return;
  await ref.set({ ...data, status: 'sending', createdAt: now });
  const sent = await push(tokens, data);
  await ref.update({ status: 'sent', sentAt: Date.now(), delivered: sent });
  console.log(`✔ ${id}: ${sent}/${tokens.length}`);
}

// un controllo completo: notifiche automatiche + coda manuale
async function tick() {
  now = Date.now();
  const settings = mergeSettings((await db.doc('config/settings').get()).data() || {});
  const [players, matches, bookingDocs, subscribers] = await Promise.all([all('players'), all('matches'), all('bookings'), all('subscribers')]);
  const bookings = Object.fromEntries(bookingDocs.map(b => [b.id, b.list || []]));
  const ctx = { players, bookings, settings };
  const allTokens = subscribers.map(s => s.token).filter(Boolean);

  const N = settings.notify;
  for (const m of matches.filter(x => x.status === 'da_disputare')) {
    const k = kickoffOf(m).getTime();
    const opens = opensOf(m, settings.booking.openTime).getTime();
    const closes = closesOf(m, settings.booking.closeHours).getTime();
    const list = bookings[m.id] || [];
    const full = list.length >= 2 * (+settings.booking.maxPerTeam || 9);

    if (N.apertura.on && now >= opens && now < closes && now - opens < 12 * H)
      await once(`apertura_${m.id}`, { type: 'apertura', matchId: m.id, audience: 'all', ...compose('apertura', m, ctx) }, allTokens);

    if (N.chiusura.on && now >= opens && now < k + 2 * H && (full || (now >= closes && now - closes < 6 * H)))
      await once(`chiusura_${m.id}`, { type: 'chiusura', matchId: m.id, audience: 'all', ...compose('chiusura', m, ctx) }, allTokens);

    // promemoria PayPal personale, il giorno della partita all'orario scelto
    const [h, mi] = String(settings.paypal.time || '12:00').split(':').map(Number);
    const at = new Date(kickoffOf(m)); at.setHours(h || 0, mi || 0, 0, 0);
    if (N.paypal.on && settings.paypal.link && now >= at.getTime() && now - at.getTime() < 6 * H) {
      const ref = db.doc(`notifications/paypal_${m.id}`);
      if (!(await ref.get()).exists) {
        const links = (await db.collection('bookingTokens').where('matchId', '==', m.id).get()).docs.map(d => d.data());
        const payers = list.filter(e => e.pay === 'paypal');
        let n = 0;
        for (const p of payers) {
          const toks = links.filter(l => l.pay === 'paypal' && l.name.trim().toLowerCase() === p.name.trim().toLowerCase()).map(l => l.token);
          if (!toks.length) continue;
          n += await push(toks, compose('paypal', m, { ...ctx, nome: p.name }));
        }
        const v = matchVars(m, { ...ctx, nome: '…' });
        await ref.set({ type: 'paypal', matchId: m.id, audience: 'paypal', title: render(N.paypal.title, v),
          body: `Promemoria inviato a ${n} dispositivi di chi paga con PayPal`, status: 'sent', createdAt: now, url: `./#/partita/${m.id}` });
        console.log(`✔ paypal_${m.id}: ${n}`);
      }
    }
  }

  // coda manuale (formazioni, aggiornamenti, prove)
  const queued = await db.collection('notifications').where('status', '==', 'pending').get();
  for (const d of queued.docs) {
    const n = d.data();
    const tokens = n.audience === 'token' ? [n.token] : allTokens;
    await d.ref.update({ status: 'sending' });
    const sent = await push(tokens, n);
    await d.ref.update({ status: 'sent', sentAt: Date.now(), delivered: sent });
    console.log(`✔ ${n.type} ${d.id}: ${sent}/${tokens.length}`);
  }
}

// L'automazione parte ogni 5 minuti (minimo consentito da GitHub);
// mentre è accesa controlla ogni minuto, così le notifiche arrivano entro 1-2 minuti.
const ROUNDS = +(process.env.ROUNDS || 4);
for (let r = 0; r < ROUNDS; r++) {
  try { await tick(); } catch (e) { console.error('Errore nel controllo:', e.message); }
  if (r < ROUNDS - 1) await new Promise(res => setTimeout(res, 60e3));
}
console.log('Fatto.');
process.exit(0);
