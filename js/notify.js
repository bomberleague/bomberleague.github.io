// Testi delle notifiche: segnaposto e composizione dei messaggi (usato da app e da notify/send.mjs)
import { kickoffOf, matchScore } from './stats.js';

const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

export const NOTIFY_TYPES = {
  apertura: { label: 'Apertura prenotazioni', icon: '🟢', when: 'Automatica, il sabato prima della partita all\'orario di apertura.', vars: ['giorno', 'data', 'ora', 'posti', 'prenotati'] },
  chiusura: { label: 'Chiusura prenotazioni', icon: '🔒', when: 'Automatica, quando la lista è completa o alla chiusura delle prenotazioni.', vars: ['giorno', 'data', 'ora', 'prenotati', 'posti'] },
  promemoria: { label: 'Promemoria partita', icon: '⏰', when: 'Automatica, nel giorno e all\'orario scelti, a chi è in squadra (non in lista d\'attesa).', vars: ['nome', 'giorno', 'data', 'ora', 'quota'] },
  squadre: { label: 'Squadre consigliate (solo admin)', icon: '⚖️', admin: true, when: 'Automatica, nel giorno e all\'orario scelti, solo ai telefoni degli admin: squadre equilibrate calcolate sui prenotati e sulle statistiche di ogni giocatore.', vars: ['giorno', 'data', 'ora', 'bianchi', 'blu', 'equilibrio'] },
  mancano: { label: 'Allarme lista corta (solo admin)', icon: '⚠️', admin: true, when: 'Automatica, nel giorno e all\'orario scelti, solo ai telefoni degli admin, se in quel momento le squadre non sono ancora complete.', vars: ['giorno', 'data', 'ora', 'mancano', 'prenotati', 'totale'] },
  promosso: { label: 'Posto liberato (lista d\'attesa)', icon: '🎉', when: 'Automatica, a chi passa dalla lista d\'attesa alla squadra perché qualcuno ha annullato.', vars: ['nome', 'giorno', 'data', 'ora'] },
  votoAperto: { label: 'Votazioni aperte', icon: '🗳️', when: 'Automatica, quando gli admin salvano il risultato: a chi ha giocato, dal telefono con cui si è prenotato.', vars: ['nome', 'giorno', 'data', 'chiusura', 'risultato'] },
  pagelle: { label: 'Pagelle pubblicate', icon: '⭐', when: 'Automatica, a tutti, quando si chiude la votazione (24 ore dopo la partita) ed escono i voti.', vars: ['giorno', 'data', 'risultato'] },
  mese: { label: 'Giocatore del mese', icon: '🏅', when: 'Automatica, il 1° del mese alle 10, a tutti: il giocatore con la media migliore del mese precedente (almeno 2 partite nel mese e metà delle presenze).', vars: ['nome', 'mese', 'media', 'pg'] },
  formazioni: { label: 'Formazione squadre', icon: '👕', when: 'Manuale: dagli admin, salvando la partita con "Invia formazioni".', vars: ['giorno', 'data', 'ora', 'bianchi', 'blu'] },
  paypal: { label: 'Promemoria quota PayPal', icon: '💶', when: 'Automatica, il giorno della partita all\'orario scelto, solo a chi si è prenotato scegliendo PayPal.', vars: ['nome', 'quota', 'link', 'giorno', 'data', 'ora'] },
  aggiornamento: { label: 'Aggiornamento partite', icon: '📣', when: 'Manuale: dagli admin, salvando la partita con "Invia aggiornamento".', vars: ['giorno', 'data', 'ora', 'risultato', 'commento', 'note'] }
};

export function paypalLink(settings) {
  const l = String(settings.paypal?.link || '').trim().replace(/\/+$/, '');
  if (!l) return '';
  const url = /^https?:\/\//i.test(l) ? l : 'https://' + l;
  const amt = String(settings.paypal?.amount || '').replace(',', '.').trim();
  return /paypal\.me\//i.test(url) && +amt > 0 ? `${url}/${amt}EUR` : url;
}

// vars per una partita; ctx = { players, bookings, settings, nome }
export function matchVars(m, ctx) {
  const d = kickoffOf(m);
  const pn = id => {
    const p = (ctx.players || []).find(x => x.id === id);
    if (!p) return '?';
    return (p.number !== '' && p.number != null ? p.number + ' ' : '') + p.name;
  };
  const team = t => {
    const ids = [...new Set([...(t?.goalkeeper ? [t.goalkeeper] : []), ...(t?.players || [])])];
    return ids.length ? ids.map(id => pn(id) + (id === t.goalkeeper ? ' 🧤' : '')).join(', ') : 'da definire';
  };
  const list = (ctx.bookings || {})[m.id] || [];
  const max = 2 * (+ctx.settings.booking?.maxPerTeam || 9);
  const { w, b } = matchScore(m);
  const c = new Date(d.getTime() + 25 * 3600e3); // fine votazione: fine partita + 24 ore
  const chiusura = `${GIORNI[c.getDay()]} alle ${String(c.getHours()).padStart(2, '0')}:${String(c.getMinutes()).padStart(2, '0')}`;
  return {
    giorno: GIORNI[d.getDay()], data: `${d.getDate()} ${MESI[d.getMonth()]}`, ora: m.time || '21:00',
    posti: Math.max(0, max - list.length), prenotati: list.length, mancano: Math.max(0, max - list.length), totale: max,
    bianchi: ctx.bianchi ?? team(m.white), blu: ctx.blu ?? team(m.blue), equilibrio: ctx.equilibrio || '50% – 50%',
    risultato: m.status === 'disputata' ? `Risultato: BIANCHI ${w} – ${b} BLU` : 'Partita da disputare',
    chiusura, note: m.notes || '', commento: m.commento || '', quota: ctx.settings.fieldFee || (+String(ctx.settings.paypal?.amount || '').replace(',', '.') > 0 ? `€ ${ctx.settings.paypal.amount}` : 'campo'), link: paypalLink(ctx.settings), nome: ctx.nome || '',
    // giocatore del mese (valori d'esempio per l'anteprima; lo script mette quelli veri)
    mese: ctx.mese || 'dicembre', media: ctx.media || '2,40', pg: ctx.pg || '4'
  };
}

export function render(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (all, k) => (k in vars ? String(vars[k]) : all));
}

export function compose(type, m, ctx) {
  const t = ctx.settings.notify?.[type] || {};
  const v = matchVars(m, ctx);
  return { title: render(t.title, v), body: render(t.body, v), url: `./#/partita/${m.id}` };
}
