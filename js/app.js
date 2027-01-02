import { createStore, kickoffOf, opensOf, closesOf } from './store.js';
import { generaCommento } from './commento.js';
import { NOTIFY_TYPES, compose, matchVars, render as renderTpl, paypalLink } from './notify.js';
import { mergeSettings, computePlayerStats, computeRankings, matchScore, RANK_INFO, criteriaText, monthlyBest, ymLabel, prevYm, curYm, balanceTeams } from './stats.js';
import { makeResultCard } from './card.js';

const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const GIORNI = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } }
};

let S = { players: [], matches: [], bookings: {}, adjustments: [], albo: [], cassa: [], votes: {}, settings: mergeSettings({}), user: null, isAdmin: false, ready: false, demo: false };
let store = null;
const ui = { filter: 'disputate', rank: 'giocatori', ballot: {}, voteSelf: {} };
let draft = null, sdraft = null, ndraft = null, pending = false;

// ------------------------------------------------------------ helpers
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const pName = id => S.players.find(p => p.id === id)?.name || 'Giocatore eliminato';
const pNum = id => { const n = S.players.find(p => p.id === id)?.number; return n === undefined || n === null || n === '' ? '' : String(n); };
const num = id => `<span class="num">${esc(pNum(id)) || '–'}</span>`;
const pLabel = id => `${num(id)}${esc(pName(id))}`;
const pText = id => (pNum(id) ? pNum(id) + ' · ' : '') + pName(id);
const sortPlayers = list => [...list].sort((a, b) => (a.number === '' || a.number == null ? 999 : +a.number) - (b.number === '' || b.number == null ? 999 : +b.number) || a.name.localeCompare(b.name));
const numField = v => `<input name="number" type="number" min="0" max="99" inputmode="numeric" placeholder="N°" value="${esc(v ?? '')}">`;
const parseNum = v => { v = String(v ?? '').trim(); if (v === '') return ''; const n = Math.round(+v); return Number.isFinite(n) && n >= 0 && n <= 99 ? n : null; };
const season = () => S.settings.currentSeason;
const maxTotal = () => 2 * (+S.settings.booking.maxPerTeam || 9);            // posti in squadra
const maxReserves = () => Math.max(0, +(S.settings.booking.maxReserves ?? 6) || 0); // posti in lista d'attesa
const maxList = () => maxTotal() + maxReserves();
const matchOpts = (st = S.settings) => ({ openTime: st.booking.openTime, closeHours: st.booking.closeHours,
  maxTotal: 2 * (+st.booking.maxPerTeam || 9) + Math.max(0, +(st.booking.maxReserves ?? 6) || 0) });
const closes = m => closesOf(m, S.settings.booking.closeHours);
const nctx = () => ({ players: S.players, bookings: S.bookings, settings: S.settings });
const fmtDay = m => { const d = kickoffOf(m); return `${GIORNI[d.getDay()]} ${d.getDate()} ${MESI[d.getMonth()]} ${d.getFullYear()}`; };
const fmtTs = t => { const d = new Date(t); return `${GIORNI[d.getDay()].slice(0, 3)} ${d.getDate()} ${MESI[d.getMonth()].slice(0, 3)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const byAsc = (a, b) => kickoffOf(a) - kickoffOf(b);
const byDesc = (a, b) => kickoffOf(b) - kickoffOf(a);
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const emptyTeam = () => ({ players: [], goalkeeper: '', goals: {}, own: {}, mvp: '', extra: 0 });

function bookingStatus(m) {
  if (m.status !== 'da_disputare') return 'chiuse';
  const now = new Date();
  if (now < opensOf(m, S.settings.booking.openTime)) return 'presto';
  if (now >= closes(m)) return 'chiuse';
  const n = (S.bookings[m.id] || []).length;
  if (n >= maxList()) return 'complete';
  if (n >= maxTotal()) return 'attesa';
  return 'aperte';
}
function bookingBadge(m) {
  const bs = bookingStatus(m);
  if (bs === 'aperte') return '<span class="badge ok">Prenotazioni aperte</span>';
  if (bs === 'complete') return '<span class="badge full">Completo</span>';
  if (bs === 'attesa') return '<span class="badge full">Completo · lista d\'attesa aperta</span>';
  if (bs === 'presto') return `<span class="badge soon">Aprono ${fmtTs(opensOf(m, S.settings.booking.openTime))}</span>`;
  return '<span class="badge off">Prenotazioni chiuse</span>';
}
const empty = (t, icon = '⚽') => `<div class="empty"><div class="big">${icon}</div>${t}</div>`;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800);
}
function errMsg(e) {
  const m = e?.message || String(e);
  if (e?.code === 'permission-denied') return 'Operazione non consentita (prenotazioni chiuse o permessi mancanti)';
  return { PIENO: 'Posti esauriti, anche in lista d\'attesa!', DUP: 'Questo nome è già nella lista', NOME: 'Inserisci un nome valido (2–30 caratteri)', NONTROVATA: 'Prenotazione non trovata (forse già annullata)' }[m] || m;
}
function modal({ title, html = '', ok = 'OK', cancel = 'Annulla', danger = false }) {
  return new Promise(res => {
    const el = $('#modal');
    el.innerHTML = `<div class="modal-bg"><form class="modal"><h3>${title}</h3><div class="modal-body">${html}</div>
      <div class="modal-actions">${cancel ? `<button type="button" class="btn ghost" data-x>${cancel}</button>` : ''}
      <button class="btn ${danger ? 'btn-red' : 'btn-gold'}">${ok}</button></div></form></div>`;
    el.hidden = false;
    const f = el.querySelector('form');
    const close = v => { el.hidden = true; el.innerHTML = ''; res(v); };
    f.onsubmit = e => { e.preventDefault(); close(Object.fromEntries(new FormData(f))); };
    el.querySelector('[data-x]')?.addEventListener('click', () => close(null));
    el.querySelector('.modal-bg').addEventListener('click', e => { if (e.target.classList.contains('modal-bg')) close(null); });
    setTimeout(() => f.querySelector('input,select')?.focus(), 50);
  });
}
const confirmBox = (title, text, ok = 'Conferma') => modal({ title, html: `<p>${text}</p>`, ok, danger: true }).then(r => !!r);
function setPath(obj, path, v) {
  const ks = path.split('.'); let o = obj;
  ks.slice(0, -1).forEach(k => { o = o[k] ??= {}; });
  o[ks.at(-1)] = v;
}

// ------------------------------------------------------------ chrome
const LOGO = '<img src="icons/logo.png" class="logo" alt="Bomber League">';
function renderChrome() {
  $('#brand-logo').innerHTML = LOGO;
  $('#admin-chip').hidden = !S.isAdmin;
  $('#demo-bar').hidden = !S.demo;
  const pg = (location.hash.slice(2) || 'partite').split('/')[0];
  const latest = Math.max(0, ...(S.notifications || []).filter(n => n.audience === 'all' || !n.audience).map(n => n.createdAt || 0));
  if (pg === 'notifiche' && latest) LS.set('bl_nseen', latest);
  $('#ndot').hidden = !(latest > (LS.get('bl_nseen', 0) || 0));
  const page = (location.hash.slice(2) || 'partite').split('/')[0];
  const map = { partita: 'partite', giocatore: 'giocatori', admin: 'admin', notifiche: '' };
  document.querySelectorAll('nav.mainnav a').forEach(a => a.classList.toggle('on', a.dataset.p === (map[page] || page)));
}

// ------------------------------------------------------------ condivisione WhatsApp
const WA_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .1-1.3c0-.1-.2-.2-.4-.3Z"/></svg>';
function shareText(m) {
  const site = location.origin + location.pathname;
  const link = /^https?:/.test(site) && !/claude|localhost/.test(location.hostname) ? `\n👉 ${site}#/partita/${m.id}` : '';
  const head = `⚽ BOMBER LEAGUE · ${fmtDay(m)} ore ${m.time}`;
  if (m.status === 'disputata') {
    const { w, b } = matchScore(m);
    const lines = [head, '', `⚪ BIANCHI ${w} – ${b} BLU 🔵`];
    for (const [side, T] of [['white', 'BIANCHI'], ['blue', 'BLU']]) {
      const t = m[side] || {};
      const sc = Object.entries(t.goals || {}).filter(([, n]) => +n > 0).sort((a, c) => c[1] - a[1]).map(([id, n]) => pName(id) + (+n > 1 ? ` x${n}` : ''));
      const og = Object.entries(t.own || {}).filter(([, n]) => +n > 0).map(([id]) => pName(id) + ' (autogol)');
      if (sc.length) lines.push(`⚽ ${T}: ${sc.join(', ')}`);
      if (og.length) lines.push(`🙈 ${og.join(', ')}`);
    }
    const mvps = [['white', 'BIANCHI'], ['blue', 'BLU']].filter(([sd]) => m[sd]?.mvp).map(([sd, T]) => `${pName(m[sd].mvp)} (${T})`);
    if (mvps.length) lines.push(`⭐ MVP: ${mvps.join(' · ')}`);
    if (m.commento) lines.push('', '🎙️ ' + m.commento.replace(/^📰\s*/, ''));
    return lines.join('\n') + link;
  }
  const list = S.bookings[m.id] || [], max = maxTotal();
  const lines = [head, '', `📋 Prenotati ${Math.min(list.length, max)}/${max}`];
  list.slice(0, max).forEach((e, i) => lines.push(`${i + 1}. ${e.name}`));
  if (list.length > max) { lines.push('', '⏳ Lista d\'attesa'); list.slice(max).forEach((e, i) => lines.push(`${i + 1}. ${e.name}`)); }
  const team = (t, T) => { const ids = [...new Set([...(t?.goalkeeper ? [t.goalkeeper] : []), ...(t?.players || [])])]; return ids.length ? `${T}: ${ids.map(pName).join(', ')}` : ''; };
  const tw = team(m.white, '⚪ BIANCHI'), tb = team(m.blue, '🔵 BLU');
  if (tw || tb) lines.push('', tw, tb);
  const bs = bookingStatus(m);
  if (bs === 'aperte' || bs === 'attesa') lines.push('', bs === 'aperte' ? '✍️ Prenotati dall\'app!' : '✍️ Squadre complete: c\'è ancora la lista d\'attesa.');
  return lines.filter(x => x !== undefined).join('\n') + link;
}

// ------------------------------------------------------------ views
function reminderBanner() {
  const mine = LS.get('bl_mybookings', {}), now = Date.now();
  const up = S.matches.filter(m => m.status === 'da_disputare' && mine[m.id] &&
    (S.bookings[m.id] || []).some(e => norm(e.name) === norm(mine[m.id])) &&
    kickoffOf(m) - now > 0 && kickoffOf(m) - now < 4 * 864e5).sort(byAsc)[0];
  if (!up) return '';
  const k = kickoffOf(up), days = Math.round((new Date(k).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const when = days === 0 ? 'stasera' : days === 1 ? 'domani' : GIORNI[k.getDay()].toLowerCase();
  return `<a class="banner" href="#/partita/${up.id}"><span class="b-ico">⏰</span><div><b>Giochi ${when} alle ${esc(up.time)}!</b><br>
    ${S.settings.fieldFee ? `💶 Quota campo: ${esc(S.settings.fieldFee)}` : 'Non mancare, il mister conta su di te.'}</div></a>`;
}
function installHint() {
  if (!isIOS || standalone || LS.get('bl_hint_x')) return '';
  return `<div class="card hint"><b>📲 Installa l'app sull'iPhone</b><br>In Safari tocca <b>Condividi</b> ⬆️ → <b>Aggiungi alla schermata Home</b>. Così ricevi anche le notifiche.
    <button class="x" data-act="hidehint" aria-label="Chiudi">✕</button></div>`;
}

function matchCard(m) {
  const d = kickoffOf(m), played = m.status === 'disputata', { w, b } = matchScore(m);
  const n = (S.bookings[m.id] || []).length;
  return `<a class="card match-card" href="#/partita/${m.id}">
    <div class="mc-date"><span class="dd">${d.getDate()}</span><span class="mm">${MESI[d.getMonth()].slice(0, 3)}</span></div>
    <div class="mc-body">
      <div class="mc-title">${GIORNI[d.getDay()]} · ${esc(m.time)}</div>
      ${played ? `<div class="mini-score"><span class="chip w">BIANCHI</span><b>${w} – ${b}</b><span class="chip b">BLU</span></div>`
        : `<div class="mc-sub">${bookingBadge(m)} <span class="muted">${Math.min(n, maxTotal())}/${maxTotal()}${n > maxTotal() ? ` · +${n - maxTotal()} in attesa` : ''}</span></div>`}
    </div><span class="chev">›</span></a>`;
}

function viewPartite() {
  const sea = season();
  const list = S.matches.filter(m => (m.season || season()) === sea);
  const da = list.filter(m => m.status === 'da_disputare').sort(byAsc);
  const dis = list.filter(m => m.status === 'disputata').sort(byDesc);
  const show = ui.filter === 'da' ? da : ui.filter === 'disputate' ? dis : [...list].sort(byDesc);
  const seg = (v, l, n) => `<button class="${ui.filter === v ? 'on' : ''}" data-act="filter" data-v="${v}">${l} <small>${n}</small></button>`;
  return `${installHint()}${reminderBanner()}
    <div class="toolbar"><h1 class="page-title">Partite</h1><div class="tb-r">
    ${S.isAdmin ? '<a class="btn btn-gold sm" href="#/admin/partita/nuova">+ Nuova</a>' : ''}</div></div>
    <div class="seg">${seg('disputate', 'Disputate', dis.length)}${seg('da', 'Da disputare', da.length)}${seg('tutte', 'Tutte', list.length)}</div>
    <div class="list">${show.map(matchCard).join('') || empty('Nessuna partita qui.')}</div>`;
}

function teamCol(m, side) {
  const t = m[side] || emptyTeam();
  const played = m.status === 'disputata';
  const ids = [...new Set([...(t.goalkeeper ? [t.goalkeeper] : []), ...(t.players || [])])];
  ids.sort((a, b) => (b === t.goalkeeper) - (a === t.goalkeeper) || (+t.goals?.[b] || 0) - (+t.goals?.[a] || 0) || pName(a).localeCompare(pName(b)));
  const rows = ids.map(id => {
    const g = +t.goals?.[id] || 0, og = +t.own?.[id] || 0;
    return `<li><a href="#/giocatore/${id}">${pLabel(id)}</a>
      <span class="tags">${id === t.goalkeeper ? '<i title="Portiere">🧤</i>' : ''}${played && g ? `<i class="goals">⚽${g > 1 ? '×' + g : ''}</i>` : ''}${played && og ? `<i class="og" title="Autogol">AG${og > 1 ? '×' + og : ''}</i>` : ''}${played && t.mvp === id ? '<i class="mvp">MVP</i>' : ''}</span></li>`;
  }).join('');
  return `<div class="team ${side === 'white' ? 'w' : 'b'}"><h4>${side === 'white' ? 'BIANCHI' : 'BLU'} <small>${ids.length}</small></h4>
    <ul>${rows || '<li class="muted">Squadra da definire</li>'}</ul>
    ${played && +t.extra ? `<div class="muted small">+${+t.extra} altri gol</div>` : ''}</div>`;
}

// ------------------------------------------------------------ voti anonimi dei giocatori
const VOTE_HOURS = 25; // fine partita (~1 ora dopo l'inizio) + 24 ore
const latestPlayed = () => [...S.matches].filter(m => m.status === 'disputata').sort((a, b) => kickoffOf(b) - kickoffOf(a))[0];
const voteCloses = m => (S.demo && latestPlayed()?.id === m.id && !S.votes[m.id]) ? Date.now() + 20 * 3600e3 : kickoffOf(m).getTime() + VOTE_HOURS * 3600e3;
const matchPlayerIds = m => [...new Set(['white', 'blue'].flatMap(s => [m[s]?.goalkeeper, ...(m[s]?.players || [])]).filter(Boolean))];
const guessSelf = (name, ids) => {
  const n = norm(name); if (!n) return '';
  return ids.find(id => norm(pName(id)) === n) || ids.find(id => norm(pName(id)).startsWith(n + ' ') || n.startsWith(norm(pName(id)) + ' ')) || '';
};
const stars = v => '★★★★★'.slice(0, Math.round(v)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(v));
function voteSection(m, titolari) {
  const ids = matchPlayerIds(m); if (ids.length < 2) return '';
  const t = S.votes[m.id];
  if (t) {
    const rows = ids.map(id => ({ id, n: +t.count?.[id] || 0, avg: t.count?.[id] ? t.sum[id] / t.count[id] : 0 }))
      .sort((a, b) => b.avg - a.avg || b.n - a.n || pName(a.id).localeCompare(pName(b.id)));
    return `<section class="card"><h3 class="sec">⭐ Pagelle <small class="muted">· ${+t.voters || 0} votanti</small></h3>
      <ul class="pagelle">${rows.map((r, i) => `<li class="${i < 3 && r.n ? 'top' : ''}"><a href="#/giocatore/${r.id}">${pLabel(r.id)}</a>
        <span class="pv">${r.n ? `<i class="stars">${stars(r.avg)}</i><b>${r.avg.toFixed(1).replace('.', ',')}</b><small>${r.n} vot${r.n === 1 ? 'o' : 'i'}</small>` : '<small class="muted">nessun voto</small>'}</span></li>`).join('')}</ul></section>`;
  }
  const close = voteCloses(m);
  if (Date.now() >= close) return Date.now() < close + 30 * 60e3 ? `<section class="card"><h3 class="sec">⭐ Pagelle</h3><p class="muted small">Votazione chiusa: lo spoglio è in corso, i voti compaiono qui entro pochi minuti.</p></section>` : '';
  const key = LS.get('bl_mykeys', {})[m.id], mine = LS.get('bl_mybookings', {})[m.id];
  const played = mine && titolari.some(e => norm(e.name) === norm(mine));
  const voted = LS.get('bl_voted', {})[m.id];
  const head = `<h3 class="sec">⭐ Dai i voti ai compagni</h3><p class="muted small">Votazione anonima aperta fino a <b>${fmtTs(close)}</b>. I voti si vedono solo a votazione chiusa.</p>`;
  const demoBtn = S.demo && S.isAdmin ? `<button class="btn ghost sm" data-act="demopublish" data-m="${m.id}">Chiudi votazione e mostra i risultati (solo demo)</button>` : '';
  if (voted) return `<section class="card">${head}<div class="okbox"><span>✅ Hai già votato per questa partita. Grazie!</span></div>${demoBtn}</section>`;
  if (!S.demo && !(key && played)) return `<section class="card">${head}<p class="muted small">Può votare chi ha giocato, dal telefono con cui si è prenotato.</p></section>`;
  const self = ui.voteSelf[m.id] ?? guessSelf(mine, ids);
  const ballot = ui.ballot[m.id] ||= {};
  const others = ids.filter(id => id !== self);
  const done = self && others.every(id => ballot[id]);
  const opts = ids.map(id => `<option value="${id}" ${id === self ? 'selected' : ''}>${esc(pNum(id) ? pNum(id) + ' · ' : '')}${esc(pName(id))}</option>`).join('');
  return `<section class="card vote">${head}
    <label class="vself">Tu sei<select class="sel" data-change="voteself" data-m="${m.id}"><option value="">— scegli il tuo nome —</option>${opts}</select></label>
    ${self ? `<ul class="vlist">${others.map(id => `<li><span class="vname">${pLabel(id)}</span><span class="vstars">${[1, 2, 3, 4, 5].map(n =>
      `<button type="button" class="${ballot[id] >= n ? 'on' : ''}" data-act="vstar" data-m="${m.id}" data-p="${id}" data-v="${n}" aria-label="${n} stelle">★</button>`).join('')}</span></li>`).join('')}</ul>
    <p class="muted small">${Object.keys(ballot).filter(id => others.includes(id)).length}/${others.length} votati · da 1 (male) a 5 (fenomeno)</p>
    <button class="btn btn-gold block" data-act="sendvote" data-m="${m.id}" ${done ? '' : 'disabled'}>🗳️ Invia i voti</button>` : '<p class="muted small">Scegli il tuo nome: non potrai votare te stesso.</p>'}
    ${demoBtn}
  </section>`;
}

// ------------------------------------------------------------ meteo della partita (Open-Meteo, gratis e senza chiave)
const WX_CODES = [[0, '☀️', 'Sereno'], [1, '🌤️', 'Poco nuvoloso'], [2, '⛅', 'Parzialmente nuvoloso'], [3, '☁️', 'Nuvoloso'], [45, '🌫️', 'Nebbia'], [48, '🌫️', 'Nebbia'],
  [51, '🌦️', 'Pioviggine'], [53, '🌦️', 'Pioviggine'], [55, '🌧️', 'Pioviggine intensa'], [56, '🌧️', 'Pioviggine gelata'], [57, '🌧️', 'Pioviggine gelata'],
  [61, '🌧️', 'Pioggia debole'], [63, '🌧️', 'Pioggia'], [65, '🌧️', 'Pioggia forte'], [66, '🌧️', 'Pioggia gelata'], [67, '🌧️', 'Pioggia gelata'],
  [71, '🌨️', 'Neve debole'], [73, '🌨️', 'Neve'], [75, '❄️', 'Neve forte'], [77, '🌨️', 'Nevischio'], [80, '🌦️', 'Rovesci'], [81, '🌧️', 'Rovesci'], [82, '⛈️', 'Rovesci forti'],
  [85, '🌨️', 'Rovesci di neve'], [86, '🌨️', 'Rovesci di neve'], [95, '⛈️', 'Temporale'], [96, '⛈️', 'Temporale con grandine'], [99, '⛈️', 'Temporale con grandine']];
const wxInfo = c => { const r = WX_CODES.find(x => x[0] === c) || WX_CODES.filter(x => x[0] <= c).pop() || WX_CODES[0]; return { ico: r[1], txt: r[2] }; };
const wxCache = {};
function weatherFor(m) {
  const w = S.settings.weather || {}; if (w.lat == null) return null;
  const k = kickoffOf(m), dt = k - Date.now();
  if (m.status !== 'da_disputare' || dt < -2 * 3600e3 || dt > 15 * 24 * 3600e3) return null;
  const hh = String(k.getHours()).padStart(2, '0'), key = `${w.lat},${w.lon},${m.date},${hh}`;
  const c = wxCache[key];
  if (c && (c.loading || Date.now() - c.at < 30 * 60e3)) return c;
  wxCache[key] = { loading: true, at: Date.now() };
  fetch(`https://api.open-meteo.com/v1/forecast?latitude=${w.lat}&longitude=${w.lon}&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m&timezone=Europe%2FRome&start_date=${m.date}&end_date=${m.date}`)
    .then(r => r.json()).then(j => {
      const i = (j.hourly?.time || []).indexOf(`${m.date}T${hh}:00`);
      if (i < 0) throw new Error('ora non trovata');
      const h = j.hourly, v = f => h[f]?.[i];
      wxCache[key] = { at: Date.now(), temp: v('temperature_2m'), feels: v('apparent_temperature'), rain: v('precipitation_probability'), mm: v('precipitation'), code: v('weather_code'), wind: v('wind_speed_10m') };
    }).catch(e => { console.warn('meteo', e); wxCache[key] = { at: Date.now(), err: true }; })
    .finally(() => { if (location.hash.includes(m.id)) render(); });
  return wxCache[key];
}
function weatherCard(m) {
  const x = weatherFor(m); if (!x) return '';
  const place = esc(S.settings.weather.label || S.settings.weather.place);
  if (x.loading) return `<section class="card wx"><h3 class="sec">🌦️ Meteo</h3><p class="muted small">Carico la previsione…</p></section>`;
  if (x.err || x.temp == null) return '';
  const i = wxInfo(x.code), r = Math.round(x.rain ?? 0), far = kickoffOf(m) - Date.now() > 7 * 24 * 3600e3;
  const tip = r >= 60 || x.code >= 61 ? '☔ Probabile pioggia: portate un cambio.' : x.temp <= 6 ? '🧤 Fa freddo: copritevi bene.' : x.wind >= 30 ? '💨 Vento forte.' : x.temp >= 28 ? '💧 Fa caldo: portate tanta acqua.' : '';
  return `<section class="card wx"><h3 class="sec">🌦️ Meteo</h3>
    <div class="wx-row"><span class="wx-ico">${i.ico}</span><div class="wx-main"><b>${Math.round(x.temp)}°</b><span>${i.txt}</span><small class="muted">percepiti ${Math.round(x.feels ?? x.temp)}°</small></div>
      <ul class="wx-det"><li>☔ <b>${r}%</b><small>pioggia</small></li><li>💨 <b>${Math.round(x.wind ?? 0)}</b><small>km/h</small></li>${x.mm ? `<li>💧 <b>${String(+x.mm.toFixed(1)).replace('.', ',')}</b><small>mm</small></li>` : ''}</ul></div>
    ${tip ? `<p class="small wx-tip">${tip}</p>` : ''}
    <p class="muted small">Ore ${esc(m.time || '21:00')} a ${place} · previsione Open-Meteo${far ? ', ancora lontana: può cambiare' : ''}.</p></section>`;
}

// ------------------------------------------------------------ squadre equilibrate (solo admin)
const suggestFor = m => balanceTeams({ players: S.players, matches: S.matches }, (S.bookings[m.id] || []).slice(0, maxTotal()).map(e => e.name));
const sqNames = t => t.map(x => x.name + (x.gk ? ' 🧤' : '')).join(', ');
function suggestCard(m) {
  const sq = suggestFor(m);
  if (!sq) return `<section class="card sq-card"><h3 class="sec">⚖️ Squadre consigliate</h3>
    <p class="muted small">Servono almeno 4 prenotati per proporre le squadre.</p></section>`;
  const col = (t, s) => `<div class="team ${s}"><h4>${s === 'w' ? 'BIANCHI' : 'BLU'} <small>${t.length}</small></h4><ul>${t.map(x =>
    `<li><span>${x.id ? `<a href="#/giocatore/${x.id}">${esc(x.name)}</a>` : esc(x.name)}${x.gk ? ' 🧤' : ''}${x.id ? '' : ' <i class="sq-new" title="Non è in rosa">nuovo</i>'}</span>
    <small class="muted" title="Forza stimata · partite giocate">${Math.round(x.r)} · ${x.pg}pg</small></li>`).join('')}</ul></div>`;
  const nuovi = [...sq.white, ...sq.blue].filter(x => !x.id).length;
  return `<section class="card sq-card"><h3 class="sec">⚖️ Squadre consigliate</h3>
    <div class="sq-bal"><b>${sq.pw}%</b><div class="vs-bar"><span class="vw" style="width:${sq.pw}%"></span><span class="vb" style="width:${sq.pb}%"></span></div><b>${sq.pb}%</b></div>
    <div class="teams">${col(sq.white, 'w')}${col(sq.blue, 'b')}</div>
    <p class="muted small">Calcolate sui prenotati in squadra in base a vittorie, gol e MVP di tutte le partite giocate. Chi ha giocato poco, o non è in rosa, parte dalla media. Si aggiornano da sole se cambia la lista. Le vedono solo gli admin.</p>
    ${nuovi ? `<p class="muted small">⚠️ ${nuovi} prenotat${nuovi === 1 ? 'o non è' : 'i non sono'} in rosa: crealo dalla pagina di modifica per poterlo assegnare.</p>` : ''}
    <button type="button" class="btn btn-gold block" data-act="applysq" data-m="${m.id}">✅ Usa queste squadre</button></section>`;
}
function applySuggestion(d, sq) {
  for (const [k, t] of [['white', sq.white], ['blue', sq.blue]]) {
    const ids = t.filter(x => x.id).map(x => x.id);
    d[k] = { ...(d[k] || emptyTeam()), players: ids, goalkeeper: t.find(x => x.gk && x.id)?.id || '' };
  }
}

function viewPartita(id) {
  const m = S.matches.find(x => x.id === id);
  if (!m) return empty('Partita non trovata.', '🤷');
  const played = m.status === 'disputata', { w, b } = matchScore(m);
  const list = S.bookings[m.id] || [], max = maxTotal();
  const titolari = list.slice(0, max), riserve = list.slice(max);
  const mine = LS.get('bl_mybookings', {})[m.id];
  const myIdx = mine ? list.findIndex(e => norm(e.name) === norm(mine)) : -1;
  const iAmIn = myIdx >= 0, inAttesa = myIdx >= max;

  const bs = bookingStatus(m);
  const statusText = { aperte: `Prenotazioni aperte fino a ${fmtTs(closes(m))} · max ${S.settings.booking.maxPerTeam} per squadra`,
    attesa: `Squadre al completo: ci si può ancora mettere in lista d'attesa (${maxReserves()} posti) fino a ${fmtTs(closes(m))}`,
    presto: `Le prenotazioni aprono ${fmtTs(opensOf(m, S.settings.booking.openTime))}`,
    complete: 'Lista completa! 🎉', chiuse: 'Prenotazioni chiuse' }[bs];
  const li = (e, i) => `<li><span>${esc(e.name)}${S.isAdmin && e.pay === 'paypal' ? ' <i class="pp" title="Paga con PayPal">PayPal</i>' : ''}</span><small class="muted">${fmtTs(e.ts)}</small>
        ${S.isAdmin ? `<button class="x" data-act="unbook" data-m="${m.id}" data-i="${i}" aria-label="Rimuovi">✕</button>` : ''}</li>`;
  return `<a class="back" href="#/partite">‹ Partite</a>
    <div class="card match-head">
      <div class="mh-date">${fmtDay(m)} · ${esc(m.time)}</div>
      <div class="scoreboard">
        <div class="sb-team"><div class="shirt w">B</div>BIANCHI</div>
        <div class="sb-score">${played ? `${w}<i>–</i>${b}` : 'VS'}</div>
        <div class="sb-team"><div class="shirt b">B</div>BLU</div>
      </div>
      ${played ? '' : `<div class="center">${bookingBadge(m)}</div>`}
      ${m.notes ? `<p class="notes">${esc(m.notes)}</p>` : ''}
    </div>
    <div class="teams">${teamCol(m, 'white')}${teamCol(m, 'blue')}</div>
    ${played && m.commento ? `<section class="card commento"><h3 class="sec">🎙️ Il commento</h3><p>${esc(m.commento)}</p></section>` : ''}
    ${played ? voteSection(m, titolari) : ''}
    ${weatherCard(m)}
    ${m.status === 'da_disputare' && S.isAdmin && kickoffOf(m) > new Date() ? suggestCard(m) : ''}
    ${m.status === 'da_disputare' ? `<section class="card">
      <h3 class="sec">Prenotazioni <span class="count">${titolari.length}/${max}</span></h3>
      <div class="progress"><i style="width:${Math.min(100, titolari.length / max * 100)}%"></i></div>
      <p class="muted small">${statusText}</p>
      ${iAmIn ? `<div class="okbox ${inAttesa ? 'wait' : ''}"><span>${inAttesa ? `⏳ Sei in <b>lista d'attesa</b> (n° ${myIdx - max + 1}) come <b>${esc(mine)}</b>. Se si libera un posto entri in squadra e ti avvisiamo.` : `✅ Sei in lista come <b>${esc(mine)}</b>`}</span>
        <small class="muted">Non puoi più venire? Avvisa un admin: solo gli amministratori possono toglierti dalla lista.</small></div>` : ''}
      ${(bs === 'aperte' || bs === 'attesa') && !iAmIn ? `<form class="bookform" data-form="book" data-m="${m.id}">
        ${bs === 'attesa' ? '<p class="small wait-note">Le squadre sono complete: ti metti in <b>lista d\'attesa</b>.</p>' : ''}
        <input name="name" maxlength="30" autocomplete="name" placeholder="Il tuo nome" value="${esc(LS.get('bl_myname', ''))}" required>
        ${paypalLink(S.settings) ? `<div class="paychoice"><span class="muted small">Quota campo:</span>
          <label><input type="radio" name="pay" value="contanti" ${LS.get('bl_pay', 'contanti') !== 'paypal' ? 'checked' : ''}> 💵 Contanti</label>
          <label><input type="radio" name="pay" value="paypal" ${LS.get('bl_pay') === 'paypal' ? 'checked' : ''}> 🅿️ PayPal</label></div>` : ''}
        <button class="btn btn-gold">${bs === 'attesa' ? 'Mettimi in attesa' : 'Prenotati'}</button></form>` : ''}
      <ol class="booklist">${titolari.map(li).join('')}</ol>
      ${riserve.length ? `<h4 class="wait-h">⏳ Lista d'attesa <span class="muted small">${riserve.length}/${maxReserves()}</span></h4>
      <ol class="booklist riserve">${riserve.map((e, k) => li(e, k + max)).join('')}</ol>` : ''}
      ${list.length ? '' : '<p class="muted small">Ancora nessun prenotato.</p>'}
      ${S.settings.fieldFee || paypalLink(S.settings) ? `<div class="fee">💶 Quota campo${S.settings.fieldFee ? `: <b>${esc(S.settings.fieldFee)}</b>` : ''}
        ${paypalLink(S.settings) ? `<a class="btn btn-pp sm" href="${esc(paypalLink(S.settings))}" target="_blank" rel="noopener">Paga con PayPal</a>` : ''}</div>` : ''}
      <p class="muted small">Le squadre le fanno gli admin 😉</p>
    </section>` : ''}
    <div class="share-row"><button type="button" class="btn btn-wa" data-act="share" data-m="${m.id}">${WA_ICON} ${played ? 'Condividi il risultato' : 'Condividi la partita'}</button>
      ${played && S.isAdmin ? `<button type="button" class="btn ghost" data-act="card" data-m="${m.id}">📸 Card risultato</button>`
        : m.status === 'da_disputare' && kickoffOf(m) > new Date() ? `<button type="button" class="btn ghost" data-act="cal" data-m="${m.id}">📅 Aggiungi al calendario</button>` : ''}</div>
    ${S.isAdmin ? `<div class="admin-row"><a class="btn btn-gold" href="#/admin/partita/${m.id}">✏️ Modifica</a>
      <button class="btn btn-red" data-act="delmatch" data-id="${m.id}">🗑 Elimina</button></div>` : ''}`;
}

// ------------------------------------------------------------ giocatore del mese
const fmtMedia = v => (+v).toFixed(2).replace('.', ',');
const winnersText = r => r.winners.map(w => `<a href="#/giocatore/${w.id}">${pLabel(w.id)}</a>`).join(' e ');
function seasonMonths() { return [...new Set(S.matches.filter(m => m.status === 'disputata' && m.season === season()).map(m => String(m.date).slice(0, 7)))].sort(); }
function monthCard() {
  const months = seasonMonths(); if (!months.length) return '';
  const cur = curYm(), done = months.filter(ym => ym < cur), last = done.length ? monthlyBest(S, S.settings, done[done.length - 1]) : null;
  const live = months.includes(cur) ? monthlyBest(S, S.settings, cur) : null;
  if (!last && !live) return '';
  const w0 = last?.winners[0];
  return `<div class="card month-card">
    ${last ? `<div class="mc-main"><span class="mc-ico">🏅</span><div><small>Giocatore di ${ymLabel(last.ym).split(' ')[0]}</small>
      <b>${winnersText(last)}</b><span class="muted small">media ${fmtMedia(w0.media)} · ${w0.pg} partite su ${last.matches}</span></div></div>` : ''}
    ${live ? `<p class="muted small mc-live">📈 In testa a ${ymLabel(cur).split(' ')[0]}: ${winnersText(live)} (media ${fmtMedia(live.winners[0].media)})</p>` : ''}
  </div>`;
}
// ------------------------------------------------------------ statistiche e record (stagione in corso)
const topTies = (rows, key, n = 3) => { // primi n, più chi è a pari merito con l'ultimo
  const r = rows.filter(x => x[key] > 0).sort((a, b) => b[key] - a[key] || pName(a.id).localeCompare(pName(b.id)));
  if (r.length <= n) return r;
  const cut = r[n - 1][key]; return r.filter(x => x[key] >= cut);
};
function streaks(S2) { // serie più lunghe: presenze di fila (sulle partite disputate), vittorie e sconfitte di fila (sulle proprie partite)
  const played = S2.matches.filter(m => m.status === 'disputata' && m.season === season()).sort((a, b) => kickoffOf(a) - kickoffOf(b));
  const out = {};
  const bump = (id, k, v) => { const o = out[id] ||= { id, pres: 0, v: 0, p: 0 }; if (v > o[k]) o[k] = v; };
  const run = {};
  for (const m of played) {
    const { w, b } = matchScore(m), inM = new Map();
    for (const side of ['white', 'blue']) {
      const t = m[side] || {}, res = side === 'white' ? (w > b ? 'v' : w < b ? 'p' : 'n') : (b > w ? 'v' : b < w ? 'p' : 'n');
      for (const id of new Set([t.goalkeeper, ...(t.players || [])].filter(Boolean))) inM.set(id, res);
    }
    for (const id of new Set([...Object.keys(run), ...inM.keys()])) {
      const r = run[id] ||= { pres: 0, v: 0, p: 0 };
      if (!inM.has(id)) { r.pres = 0; continue; }          // assente: si interrompe solo la serie di presenze
      const res = inM.get(id);
      r.pres++; r.v = res === 'v' ? r.v + 1 : 0; r.p = res === 'p' ? r.p + 1 : 0;
      bump(id, 'pres', r.pres); bump(id, 'v', r.v); bump(id, 'p', r.p);
    }
  }
  return Object.values(out);
}
function viewStatistiche() {
  const sea = season(), st = computePlayerStats(S, sea === 'tutte' ? null : sea), all = Object.values(st).filter(x => S.players.some(p => p.id === x.id) || x.pres);
  const months = seasonMonths(), cur = curYm();
  const who = id => `<a href="#/giocatore/${id}">${pLabel(id)}</a>`;
  const list = (rows, key, unit) => rows.length ? `<ol class="rec-list">${rows.map(r => `<li>${who(r.id)}<b>${r[key]}</b><small>${unit}</small></li>`).join('')}</ol>` : '<p class="muted small">Ancora nessun dato.</p>';
  // giocatore del mese, mese per mese
  const mrows = months.slice().reverse().map(ym => ({ ym, r: monthlyBest(S, S.settings, ym) }));
  const mese = mrows.length ? `<table class="rank rec-months"><thead><tr><th class="l">Mese</th><th class="l">Giocatore</th><th>Media</th><th>PG</th></tr></thead><tbody>
      ${mrows.map(({ ym, r }) => `<tr><td class="l">${ymLabel(ym).replace(/^./, c => c.toUpperCase())}${ym === cur ? ' <span class="badge soon">in corso</span>' : ''}</td>
        <td class="l">${r ? r.winners.map(w => who(w.id)).join('<br>') : '<span class="muted small">Meno di 2 partite</span>'}</td>
        <td>${r ? fmtMedia(r.winners[0].media) : '–'}</td><td>${r ? r.winners[0].pg : '–'}</td></tr>`).join('')}</tbody></table>
      <p class="muted small">Media punti migliore del mese (come la classifica Giocatori). Servono almeno 2 partite nel mese e metà delle presenze.</p>` : '<p class="muted small">Ancora nessuna partita giocata.</p>';
  // record di gol in una partita
  const perf = Object.values(st).flatMap(s => s.history.filter(h => h.gol > 0).map(h => ({ id: s.id, gol: h.gol, m: h.match })))
    .sort((a, b) => b.gol - a.gol || kickoffOf(b.m) - kickoffOf(a.m));
  const recG = perf.length ? perf[0].gol : 0, holders = perf.filter(x => x.gol === recG);
  const golRec = perf.length ? `<div class="rec-big"><b>${recG}</b><span>gol in una partita</span></div>
      <ul class="rec-list plain">${holders.map(h => `<li>${who(h.id)}<a class="muted small" href="#/partita/${h.m.id}">${fmtDay(h.m)}</a></li>`).join('')}</ul>
      ${perf.length > holders.length ? `<p class="small muted rec-sub">Altre migliori prestazioni</p><ul class="rec-list plain">${perf.filter(x => x.gol < recG).slice(0, 4).map(h => `<li>${who(h.id)}<span><b>${h.gol}</b> gol · <a class="muted small" href="#/partita/${h.m.id}">${fmtDay(h.m)}</a></span></li>`).join('')}</ul>` : ''}`
    : '<p class="muted small">Ancora nessun gol segnato.</p>';
  // Bianchi contro Blu (solo squadre, nessun giocatore)
  const pm = S.matches.filter(m => m.status === 'disputata' && m.season === sea);
  const tb = { n: pm.length, wv: 0, bv: 0, x: 0, wg: 0, bg: 0, wBest: null, bBest: null };
  for (const m of pm) {
    const { w, b } = matchScore(m); tb.wg += w; tb.bg += b;
    if (w > b) { tb.wv++; if (!tb.wBest || w - b > tb.wBest.d || (w - b === tb.wBest.d && w > tb.wBest.w)) tb.wBest = { d: w - b, w, b, m }; }
    else if (b > w) { tb.bv++; if (!tb.bBest || b - w > tb.bBest.d || (b - w === tb.bBest.d && b > tb.bBest.b)) tb.bBest = { d: b - w, w, b, m }; }
    else tb.x++;
  }
  const pctW = tb.n ? Math.round(tb.wv / tb.n * 100) : 0, pctX = tb.n ? Math.round(tb.x / tb.n * 100) : 0, pctB = tb.n ? 100 - pctW - pctX : 0;
  const vs = tb.n ? `<div class="vs-head"><span class="vs-w">BIANCHI</span><b>${tb.wv}<i>–</i>${tb.bv}</b><span class="vs-b">BLU</span></div>
      <div class="vs-bar" title="Vittorie Bianchi · pareggi · vittorie Blu"><span class="vw" style="width:${pctW}%"></span><span class="vx" style="width:${pctX}%"></span><span class="vb" style="width:${pctB}%"></span></div>
      <table class="rank vs-tab"><thead><tr><th class="l"></th><th>Bianchi</th><th>Blu</th></tr></thead><tbody>
        <tr><td class="l">Vittorie</td><td>${tb.wv}</td><td>${tb.bv}</td></tr>
        <tr><td class="l">Pareggi</td><td>${tb.x}</td><td>${tb.x}</td></tr>
        <tr><td class="l">Sconfitte</td><td>${tb.bv}</td><td>${tb.wv}</td></tr>
        <tr><td class="l">Gol fatti</td><td>${tb.wg}</td><td>${tb.bg}</td></tr>
        <tr><td class="l">Gol subiti</td><td>${tb.bg}</td><td>${tb.wg}</td></tr>
        <tr><td class="l">Differenza reti</td><td>${tb.wg - tb.bg > 0 ? '+' : ''}${tb.wg - tb.bg}</td><td>${tb.bg - tb.wg > 0 ? '+' : ''}${tb.bg - tb.wg}</td></tr>
        <tr><td class="l">Media gol a partita</td><td>${(tb.wg / tb.n).toFixed(2).replace('.', ',')}</td><td>${(tb.bg / tb.n).toFixed(2).replace('.', ',')}</td></tr>
      </tbody></table>
      <p class="muted small">${tb.n} partite giocate · ${((tb.wg + tb.bg) / tb.n).toFixed(1).replace('.', ',')} gol a partita in media.
        ${tb.wBest ? `<br>Vittoria più larga dei Bianchi: <a href="#/partita/${tb.wBest.m.id}">${tb.wBest.w}–${tb.wBest.b}</a> (${esc(fmtDay(tb.wBest.m))}).` : ''}
        ${tb.bBest ? `<br>Vittoria più larga dei Blu: <a href="#/partita/${tb.bBest.m.id}">${tb.bBest.w}–${tb.bBest.b}</a> (${esc(fmtDay(tb.bBest.m))}).` : ''}</p>`
    : '<p class="muted small">Ancora nessuna partita giocata.</p>';
  const sk = streaks(S);
  const block = (icon, title, key, unit, skKey, skLabel) => `<section class="card rec"><h3 class="sec">${icon} ${title}</h3>${list(topTies(all, key), key, unit)}
      ${(() => { const t = topTies(sk, skKey, 1); return t.length ? `<p class="rec-streak">${skLabel}: <b>${t[0][skKey]}</b> di fila — ${t.map(x => who(x.id)).join(', ')}</p>` : ''; })()}</section>`;
  return `<div class="toolbar"><h1 class="page-title">📈 Statistiche</h1></div>
    <p class="muted small">Stagione in corso. Con l'archiviazione della stagione i record ripartono da zero.</p>
    <section class="card rec"><h3 class="sec">⚔️ Bianchi contro Blu</h3>${vs}</section>
    <section class="card rec"><h3 class="sec">🏅 Giocatore del mese</h3>${mese}</section>
    <section class="card rec"><h3 class="sec">⚽ Record di gol in una partita</h3>${golRec}</section>
    ${block('👥', 'Presenze', 'pres', 'presenze', 'pres', 'Serie di presenze più lunga')}
    ${block('✅', 'Vittorie', 'v', 'vittorie', 'v', 'Serie di vittorie più lunga')}
    ${block('❌', 'Sconfitte', 'p', 'sconfitte', 'p', 'Serie di sconfitte più lunga')}`;
}

const monthsWon = id => seasonMonths().filter(ym => ym < curYm()).filter(ym => monthlyBest(S, S.settings, ym)?.winners.some(w => w.id === id));

function viewClassifiche() {
  const sea = season();
  const R = computeRankings(S, sea, S.settings);
  const info = RANK_INFO[ui.rank], rows = R[ui.rank];
  const medal = p => p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : p;
  const played = S.matches.filter(m => m.status === 'disputata' && m.season === sea).sort(byDesc);
  // andamento rispetto alla giornata precedente (classifica senza l'ultima partita giocata)
  let prevPos = null;
  if (info.trend && played.length >= 2) {
    const prev = computeRankings({ ...S, matches: S.matches.filter(m => m.id !== played[0].id) }, sea, S.settings)[ui.rank];
    prevPos = Object.fromEntries(prev.filter(r => r.ok).map(r => [r.id, r.pos]));
  }
  const trend = r => {
    if (!prevPos || !r.ok) return '';
    const p = prevPos[r.id];
    if (p == null || r.pos < p) return `<i class="tr up" title="${p == null ? 'Entrato in classifica' : `Era ${p}°`}">▲</i>`;
    if (r.pos > p) return `<i class="tr down" title="Era ${p}°">▼</i>`;
    return '<i class="tr eq" title="Stessa posizione">=</i>';
  };
  const needIdx = info.needIdx ?? info.headers.length - 1;
  const cell = (r, c, i) => {
    const cls = [info.gate && i === needIdx ? `need${r.ok ? ' ok' : ''}` : '', info.valIdx === i ? 'val' : ''].filter(Boolean).join(' ');
    return `<td${cls ? ` class="${cls}"` : ''}>${c}</td>`;
  };
  const ncol = 2 + (info.valInCols ? 0 : 1) + info.headers.length;
  const row = r => `<tr class="${r.ok && r.pos <= 3 ? 'top p' + r.pos : ''}${r.ok ? '' : ' out'}"><td class="pos">${r.ok ? medal(r.pos) : '–'}${trend(r)}</td>
        <td class="l"><a href="#/giocatore/${r.id}">${pLabel(r.id)}</a>${r.adj ? `<sup class="adj" title="Bonus/malus admin">${r.adj > 0 ? '+' : ''}${r.adj}</sup>` : ''}</td>
        ${info.valInCols ? '' : `<td class="val">${r.val}</td>`}${r.cols.map((c, i) => cell(r, c, i)).join('')}</tr>`;
  const inR = rows.filter(r => r.ok), outR = rows.filter(r => !r.ok);
  const t = +S.settings.minPresence || 0, minPres = Math.ceil(t * played.length / 100);
  const legend = prevPos ? '<br><span class="tr up">▲</span> salito · <span class="tr eq">=</span> stabile · <span class="tr down">▼</span> sceso, rispetto alla giornata precedente.' : '';
  const gate = `<b>Sbarramento:</b> entra in classifica chi ha giocato almeno il <b>${t}%</b> delle partite disputate
      ${played.length ? `(oggi almeno <b>${minPres} su ${played.length}</b>)` : ''}. <b>Manc</b> = partite ancora da giocare, di fila, per entrare.`;
  const Pg = S.settings.points.giocatori;
  const Pk = S.settings.points.portieri;
  const extra = [+Pg.loss ? `sconfitta ${Pg.loss}` : '', +Pg.goal ? `${Pg.goal} per ogni gol` : '', +Pg.mvp ? `${Pg.mvp} per ogni MVP` : ''].filter(Boolean).join(', ');
  const note = ui.rank === 'marcatori' ? `<div class="card rank-note small">
      <b>Come si calcola</b><br>
      <b>GOL</b> = gol segnati${+S.settings.points.marcatori.goal !== 1 ? ` × ${S.settings.points.marcatori.goal}` : ''} (più eventuali bonus/malus degli admin, indicati accanto al nome) ·
      <b>Media</b> = gol fatti ÷ partite giocate (PG) · <b>% Pres</b> = partite giocate ÷ partite disputate.<br>
      A parità di gol è davanti chi ha la % di presenze più alta, poi chi ha più vittorie, più pareggi e meno sconfitte.<br>${gate}${legend}</div>`
    : ui.rank === 'giocatori' ? `<div class="card rank-note small">
      <b>Come si calcola</b><br>
      <b>Media punti</b> = (<b>${Pg.win}</b> punti per ogni vittoria + <b>${Pg.draw}</b> per ogni pareggio${extra ? ' + ' + extra : ''}) ÷ partite giocate (PG).
      Eventuali bonus/malus degli admin (indicati accanto al nome) si sommano ai punti prima della divisione.<br>
      La classifica è ordinata per media punti; a parità è davanti chi ha la % di presenze più alta, poi chi ha più vittorie, più pareggi e meno sconfitte.<br>
      <b>V</b> vinte · <b>N</b> nulle (pareggi) · <b>P</b> perse · <b>% Pres</b> = partite giocate ÷ partite disputate.<br>${gate}${legend}</div>`
    : ui.rank === 'portieri' ? `<div class="card rank-note small">
      <b>Come si calcola</b><br>
      <b>Media punti</b> = ((<b>${Pk.win}</b> punti per ogni vittoria + <b>${Pk.draw}</b> per ogni pareggio${+Pk.loss ? ` + ${Pk.loss} per ogni sconfitta` : ''})
      − <b>${+Pk.conceded === 1 ? '' : Pk.conceded + ' × '}</b>gol subiti) ÷ partite giocate in porta (PG). Può anche essere negativa.
      Eventuali bonus/malus degli admin (indicati accanto al nome) si sommano prima della divisione.<br>
      La classifica è ordinata per media punti; a parità è davanti chi ha la % di presenze in porta più alta, poi chi ha più vittorie, più pareggi e meno sconfitte.<br>
      Contano solo le partite giocate <b>in porta</b>. <b>V</b> vinte · <b>N</b> nulle · <b>P</b> perse · <b>GS</b> gol subiti · <b>% Pres</b> = partite in porta ÷ partite disputate.<br>${gate}${legend}</div>`
    : ui.rank === 'mvp' ? `<div class="card rank-note small">
      <b>MVP</b> = premi di migliore in campo ricevuti (uno per squadra a partita), più eventuali bonus/malus degli admin.
      A parità è davanti chi ha la % di presenze più alta, poi chi ha più vittorie, più pareggi e meno sconfitte. Nessuno sbarramento.${legend}</div>` : '';
  return `<div class="toolbar"><h1 class="page-title">Classifiche</h1></div>
    <div class="tabs">${Object.entries(RANK_INFO).map(([k, v]) => `<button class="${ui.rank === k ? 'on' : ''}" data-act="rank" data-v="${k}">${v.icon} ${v.title}</button>`).join('')}</div>
    <div class="card table-card">
      ${rows.length ? `<table class="rank r-${ui.rank}"><thead><tr><th>#</th><th class="l">Giocatore</th>${info.valInCols ? '' : `<th>${info.unit === 'pt' ? 'Pt' : 'MVP'}</th>`}${info.headers.map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${inR.map(row).join('')}
      ${outR.length ? `<tr class="gate-row"><td colspan="${ncol}">Sotto lo sbarramento del ${t}% di presenze · Manc = partite da giocare per entrare</td></tr>${outR.map(row).join('')}` : ''}</tbody></table>`
        : empty('Nessun dato per questa classifica.', info.icon)}
    </div>${note}`;
}

function viewGiocatori() {
  const st = computePlayerStats(S, season());
  const list = sortPlayers(S.players);
  return `<div class="toolbar"><h1 class="page-title">Giocatori</h1><div class="tb-r">
    ${S.isAdmin ? '<a class="btn btn-gold sm" href="#/admin/giocatori">Gestisci</a>' : ''}</div></div>
    <input id="q" class="search" placeholder="🔎 Cerca giocatore…" autocomplete="off">
    <p class="muted small">Stagione ${esc(season())}</p>
    <div class="list">${list.map(p => { const s = st[p.id] || {};
      return `<a class="card prow" href="#/giocatore/${p.id}" data-name="${esc(norm(p.name + ' ' + (p.number ?? '')))}">
        ${p.photo ? photoBox(p, true) : `<div class="avatar shirtnum">${esc(pNum(p.id)) || '–'}</div>`}
        <div class="pr-main"><b>${esc(p.name)}</b>${p.role === 'portiere' ? ' <span class="badge soon">🧤 Portiere</span>' : ''}</div>
        <div class="pr-stats"><span><b>${s.pres || 0}</b>pres</span><span><b>${s.gol || 0}</b>gol</span><span><b>${s.mvp || 0}</b>mvp</span></div></a>`; }).join('') || empty('Nessun giocatore inserito.', '👥')}</div>`;
}

// foto giocatore: scaricata solo quando serve (elenco giocatori e scheda), tenuta in memoria per versione
const photoCache = new Map();
function photoBox(p, sm = false) {
  const key = p.id + ':' + p.photo, src = photoCache.get(key);
  if (src === undefined) {
    photoCache.set(key, null);
    store.getPhoto(p.id).then(d => { photoCache.set(key, d || ''); const el = document.getElementById('pphoto-' + p.id); if (el && d) el.outerHTML = photoBox(p, sm); })
      .catch(() => photoCache.delete(key));
  }
  const n = esc(pNum(p.id));
  return src ? `<div class="pphoto${sm ? ' sm' : ''}" id="pphoto-${p.id}"><img src="${src}" alt="${esc(p.name)}" loading="lazy">${n ? `<span class="pnum">${n}</span>` : ''}</div>`
    : `<div class="avatar ${sm ? '' : 'xl '}shirtnum" id="pphoto-${p.id}">${n || '–'}</div>`;
}
// ritaglio quadrato al centro, 360×360, JPEG: ~20-40 KB
function resizePhoto(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const S2 = 360, c = document.createElement('canvas'); c.width = c.height = S2;
      const m = Math.min(img.naturalWidth, img.naturalHeight);
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      x.drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, 0, 0, S2, S2);
      URL.revokeObjectURL(url);
      let q = 0.82, d = c.toDataURL('image/jpeg', q);
      while (d.length > 200000 && q > 0.4) { q -= 0.12; d = c.toDataURL('image/jpeg', q); }
      res(d);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('IMG')); };
    img.src = url;
  });
}

function viewGiocatore(id) {
  const p = S.players.find(x => x.id === id);
  const sea = season();
  const st = computePlayerStats(S, sea === 'tutte' ? null : sea)[id] || computePlayerStats({ matches: [] })[id] ||
    { pres: 0, presW: 0, presB: 0, gol: 0, mvp: 0, v: 0, n: 0, p: 0, gk: { pres: 0, subiti: 0, cs: 0 }, history: [] };
  const tile = (v, l) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`;
  const hist = [...st.history].sort((a, b) => byDesc(a.match, b.match));
  return `<a class="back" href="#/giocatori">‹ Giocatori</a>
    <div class="card phead">${p?.photo ? photoBox(p) : `<div class="avatar xl shirtnum">${esc(pNum(id)) || '–'}</div>`}
      <div><h1 class="page-title nm">${esc(p?.name || 'Giocatore eliminato')}</h1>${p?.role === 'portiere' ? '<span class="badge soon">🧤 Portiere</span>' : '<span class="badge off">Giocatore svincolato</span>'}
      ${(() => { const mw = monthsWon(id); return mw.length ? `<div class="mwon">🏅 Giocatore del mese: ${mw.map(ym => ymLabel(ym).split(' ')[0]).join(', ')}</div>` : ''; })()}</div></div>
    <div class="tiles">
      ${tile(st.pres, 'Presenze')}${tile(st.gol, 'Gol')}${tile(st.pres ? (st.gol / st.pres).toFixed(2) : '0', 'Media gol')}${tile(st.mvp, 'MVP')}
      ${tile(st.v, 'Vittorie')}${tile(st.n, 'Pareggi')}${tile(st.p, 'Sconfitte')}${tile(st.pres ? Math.round(st.v / st.pres * 100) + '%' : '-', '% vittorie')}
      ${tile(st.presW, 'Con i Bianchi')}${tile(st.presB, 'Con i Blu')}${tile(st.gk.pres, 'In porta')}${tile(st.gk.pres ? st.gk.subiti : '-', 'Gol subiti')}
    </div>
    <h3 class="sec">Ultime partite</h3>
    <div class="list">${hist.map(h => `<a class="card hrow" href="#/partita/${h.match.id}">
      <span class="res ${h.res}">${h.res.toUpperCase()}</span>
      <div><b>${fmtDay(h.match)}</b><br><span class="chip ${h.side === 'white' ? 'w' : 'b'}">${h.side === 'white' ? 'BIANCHI' : 'BLU'}</span> ${h.score}</div>
      <span class="tags">${h.gk ? '🧤' : ''}${h.gol ? `⚽${h.gol > 1 ? '×' + h.gol : ''}` : ''}${h.own ? `<i class="og">AG${h.own > 1 ? '×' + h.own : ''}</i>` : ''}${h.mvp ? '<i class="mvp">MVP</i>' : ''}</span></a>`).join('') || empty('Nessuna partita giocata.', '👟')}</div>`;
}

// ------------------------------------------------------------ fondo cassa
const eur = v => (+v || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const fmtDate = d => { const [y, m, g] = String(d || '').split('-').map(Number); return y ? `${g} ${MESI[m - 1]} ${y}` : ''; };
const cassaList = () => [...(S.cassa || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.createdAt || 0) - (a.createdAt || 0));
function cassaTot() {
  const ini = +(S.settings.cassa?.iniziale) || 0, l = S.cassa || [];
  const ent = l.filter(x => x.amount > 0).reduce((a, x) => a + x.amount, 0), usc = l.filter(x => x.amount < 0).reduce((a, x) => a - x.amount, 0);
  return { ini, ent, usc, saldo: Math.round((ini + ent - usc) * 100) / 100 };
}
const movRow = (m, admin) => `<li class="mov"><span class="mov-d">${fmtDate(m.date)}</span>
  <span class="mov-n">${esc(m.note || '—')}</span>
  <b class="mov-a ${m.amount < 0 ? 'neg' : 'pos'}">${m.amount > 0 ? '+' : '−'} ${eur(Math.abs(m.amount))}</b>
  ${admin ? `<span class="mov-x"><button class="btn ghost sm" data-act="editcassa" data-id="${m.id}">✏️</button><button class="btn ghost sm" data-act="delcassa" data-id="${m.id}">🗑</button></span>` : ''}</li>`;
function viewCassa() {
  const t = cassaTot(), list = cassaList();
  return `<div class="toolbar"><h1 class="page-title">💰 Fondo cassa</h1><div class="tb-r">${S.isAdmin ? '<a class="btn btn-gold sm" href="#/admin/cassa">Gestisci</a>' : ''}</div></div>
    <div class="card cassa-top ${t.saldo < 0 ? 'neg' : ''}"><small>Saldo attuale</small><b>${eur(t.saldo)}</b>
      <div class="cassa-sum"><span>Fondo iniziale<b>${eur(t.ini)}</b></span><span>Entrate<b class="pos">+ ${eur(t.ent)}</b></span><span>Uscite<b class="neg">− ${eur(t.usc)}</b></span></div></div>
    <h3 class="sec">Movimenti</h3>
    ${list.length ? `<div class="card"><ul class="movs">${list.map(m => movRow(m, false)).join('')}</ul></div>` : empty('Nessun movimento registrato.', '💰')}`;
}
function viewAdminCassa() {
  const t = cassaTot(), list = cassaList(), today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return `<a class="back" href="#/admin">‹ Admin</a><h1 class="page-title">Fondo cassa</h1>
    <form class="card grid-form" data-form="cassaini"><h3 class="sec span2">Valore iniziale del fondo</h3>
      <label>Importo (€)<input name="iniziale" type="number" step="0.01" value="${esc(t.ini)}" required></label>
      <button class="btn btn-gold">Salva</button>
      <p class="muted small span2">Saldo attuale: <b>${eur(t.saldo)}</b></p></form>
    <form class="card grid-form" data-form="cassamov"><h3 class="sec span2">Nuovo movimento</h3>
      ${cassaFields({ date: iso, amount: '' })}
      <button class="btn btn-gold span2">Aggiungi movimento</button></form>
    <div class="card"><h3 class="sec">Movimenti</h3><ul class="movs">${list.map(m => movRow(m, true)).join('') || '<li class="muted">Nessun movimento</li>'}</ul></div>`;
}
const cassaFields = m => `<label>Tipo<select name="tipo" class="sel"><option value="in">➕ Entrata</option><option value="out" ${m.amount < 0 ? 'selected' : ''}>➖ Uscita</option></select></label>
  <label>Importo (€)<input name="amount" type="number" step="0.01" min="0.01" value="${m.amount === '' ? '' : Math.abs(m.amount)}" required></label>
  <label class="span2">Data<input name="date" type="date" value="${esc(m.date)}" required></label>
  <label class="span2">Note<input name="note" maxlength="120" value="${esc(m.note || '')}" placeholder="Es. acquisto palloni"></label>`;
function readMov(fd) {
  const a = Math.round(Math.abs(parseFloat(String(fd.amount).replace(',', '.'))) * 100) / 100;
  if (!a) { toast('Inserisci un importo valido'); return null; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fd.date || '')) { toast('Inserisci la data'); return null; }
  return { date: fd.date, amount: fd.tipo === 'out' ? -a : a, note: String(fd.note || '').trim() };
}

function viewAlbo() {
  const list = [...S.albo].sort((a, b) => String(b.season).localeCompare(String(a.season)));
  return `<div class="toolbar"><h1 class="page-title">🏆 Albo d'oro</h1><div class="tb-r">${S.isAdmin ? '<button class="btn btn-gold sm" data-act="editalbo">+ Stagione</button>' : ''}</div></div>
    ${list.map(a => `<section class="card albo"><div class="albo-h"><h2>Stagione ${esc(a.season)}</h2>
      ${S.isAdmin ? `<span class="albo-x"><button class="x" data-act="editalbo" data-id="${esc(a.id)}" aria-label="Modifica">✏️</button><button class="x" data-act="delalbo" data-id="${esc(a.id)}" aria-label="Elimina">🗑</button></span>` : ''}</div>
      ${Object.entries(RANK_INFO).map(([k, v]) => (a.sections?.[k]?.length ? `<h4>${v.icon} Classifica ${v.title}</h4>
        <pre>${a.sections[k].map(esc).join('\n')}</pre>` : '')).join('')}</section>`).join('') || empty('L\'albo d\'oro è ancora vuoto. Si riempie archiviando una stagione.', '🏆')}`;
}

// ------------------------------------------------------------ admin
function viewAdmin() {
  if (!S.isAdmin) return `<h1 class="page-title">Area admin</h1><div class="card center login">
    ${S.user ? `<p>L'account <b>${esc(S.user.email)}</b> non è tra gli amministratori.</p><button class="btn ghost" data-act="logout">Esci</button>`
      : `<p>Solo i 2 amministratori possono inserire e modificare i dati.</p>
        <button class="btn google" data-act="login"><svg viewBox="0 0 48 48" width="20"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>
        ${S.demo ? 'Entra come admin (demo)' : 'Accedi con Google'}</button>`}</div>`;
  const tile = (href, ico, t, d) => `<a class="card atile" href="${href}"><span class="ai">${ico}</span><b>${t}</b><small class="muted">${d}</small></a>`;
  return `<h1 class="page-title">Area admin</h1>
    <p class="muted small">Connesso come ${esc(S.user.email)} · <a href="#" data-act="logout">Esci</a></p>
    <div class="agrid">
      ${tile('#/admin/partita/nuova', '➕', 'Nuova partita', 'Data, luogo, squadre')}
      ${tile('#/partite', '📅', 'Partite', 'Modifica risultati e formazioni')}
      ${tile('#/admin/giocatori', '👥', 'Giocatori', 'Aggiungi, modifica, elimina')}
      ${tile('#/admin/punti', '±', 'Bonus / malus', 'Aggiungi o togli punti')}
      ${tile('#/admin/notifiche', '🔔', 'Notifiche', 'Messaggi, PayPal, prove di invio')}
      ${tile('#/admin/cassa', '💰', 'Fondo cassa', 'Valore iniziale e movimenti')}
      ${tile('#/admin/impostazioni', '⚙️', 'Impostazioni', 'Punteggi, prenotazioni, calendario, stagione')}
      ${S.isOwner ? tile('#/admin/dashboard', '📊', 'Dashboard', 'Visite, interazioni, accessi admin · solo tu') : ''}
    </div>
    ${S.demo ? '<button class="btn ghost" data-act="resetdemo">↺ Ripristina dati demo</button>' : ''}`;
}

function viewAdminGiocatori() {
  const list = sortPlayers(S.players);
  return `<a class="back" href="#/admin">‹ Admin</a><h1 class="page-title">Gestione giocatori</h1>
    <form class="card row-form" data-form="addplayer"><span class="numin">${numField('')}</span><input name="name" placeholder="Nome giocatore" maxlength="30" required>
      <select name="role" class="sel"><option value="giocatore">Giocatore</option><option value="portiere">Portiere</option></select>
      <button class="btn btn-gold">Aggiungi</button></form>
    <div class="card"><ul class="plist">${list.map(p => `<li><span>${num(p.id)}<b>${esc(p.name)}</b> ${p.role === 'portiere' ? '🧤' : ''}${p.photo ? ' 📷' : ''}</span>
      <span><button class="btn ghost sm" data-act="editplayer" data-id="${p.id}">✏️</button>
      <button class="btn ghost sm" data-act="delplayer" data-id="${p.id}">🗑</button></span></li>`).join('') || '<li class="muted">Nessun giocatore</li>'}</ul></div>`;
}

function viewAdminPunti() {
  const adj = S.adjustments.filter(a => a.season === season()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const players = sortPlayers(S.players);
  return `<a class="back" href="#/admin">‹ Admin</a><h1 class="page-title">Bonus / malus</h1>
    <p class="muted small">Aggiungi (+) o togli (−) punti in una classifica della stagione ${esc(season())}.</p>
    <form class="card grid-form" data-form="adj">
      <label>Classifica<select name="ranking" class="sel">${Object.entries(RANK_INFO).map(([k, v]) => `<option value="${k}">${v.icon} ${v.title}</option>`).join('')}</select></label>
      <label>Giocatore<select name="playerId" class="sel" required>${players.map(p => `<option value="${p.id}">${esc(pText(p.id))}</option>`).join('')}</select></label>
      <label>Punti<input name="points" type="number" step="1" value="1" required></label>
      <label class="span2">Motivo<input name="reason" maxlength="80" placeholder="Es. gol da centrocampo"></label>
      <button class="btn btn-gold span2">Applica</button></form>
    <div class="card"><ul class="plist">${adj.map(a => `<li><span><b class="${a.points > 0 ? 'pos' : 'neg'}">${a.points > 0 ? '+' : ''}${a.points}</b>
      ${pLabel(a.playerId)} · ${RANK_INFO[a.ranking]?.title || ''}<br><small class="muted">${esc(a.reason || '')}</small></span>
      <button class="btn ghost sm" data-act="deladj" data-id="${a.id}">🗑</button></li>`).join('') || '<li class="muted">Nessun bonus/malus</li>'}</ul></div>`;
}

function nextThursday() {
  const d = new Date(); let diff = (4 - d.getDay() + 7) % 7; if (diff === 0) diff = 7;
  d.setDate(d.getDate() + diff); return isoDate(d);
}
function viewAdminPartita(id) {
  if (!draft || draft._for !== id) {
    const m = S.matches.find(x => x.id === id);
    draft = m ? JSON.parse(JSON.stringify(m)) : { date: nextThursday(), time: S.settings.defaultTime,
      status: 'da_disputare', season: season(), notes: '', white: emptyTeam(), blue: emptyTeam() };
    draft.white ||= emptyTeam(); draft.blue ||= emptyTeam();
    draft._for = id;
  }
  const d = draft, played = d.status === 'disputata', maxT = +S.settings.booking.maxPerTeam || 9;
  const booked = id !== 'nuova' ? (S.bookings[id] || []) : [];
  const bookedNames = new Set(booked.map(e => norm(e.name)));
  const side = pid => d.white.players.includes(pid) ? 'white' : d.blue.players.includes(pid) ? 'blue' : '';
  const roster = [...S.players].sort((a, b) => (bookedNames.has(norm(b.name)) - bookedNames.has(norm(a.name))) || a.name.localeCompare(b.name));
  const unmatched = booked.filter(e => !S.players.some(p => norm(p.name) === norm(e.name)));
  const teamBox = s => {
    const t = d[s], opts = t.players.map(pid => `<option value="${pid}">${esc(pText(pid))}</option>`).join('');
    const sel = (field, v) => `<select class="sel" data-d="${s}.${field}"><option value="">—</option>${opts.replace(`value="${v}"`, `value="${v}" selected`)}</select>`;
    return `<div class="card tbox ${s === 'white' ? 'w' : 'b'}"><h3 class="sec">${s === 'white' ? 'BIANCHI' : 'BLU'}
      <span class="count ${t.players.length > maxT ? 'over' : ''}">${t.players.length}/${maxT}</span>${played ? `<span class="score-prev">${matchScore(d)[s === 'white' ? 'w' : 'b']}</span>` : ''}</h3>
      <label>🧤 Portiere ${sel('goalkeeper', t.goalkeeper)}</label>
      ${played ? `<label>⭐ MVP ${sel('mvp', t.mvp)}</label>
      <div class="goals">${t.players.length ? '<div class="grow ghead"><span></span><span class="gcols"><span>⚽ Gol</span><span>Autogol</span></span></div>' : ''}
        ${t.players.map(pid => `<div class="grow"><span class="gname">${pLabel(pid)}</span><span class="gcols">
        <span class="stepper"><button type="button" data-act="goal" data-f="goals" data-s="${s}" data-id="${pid}" data-v="-1">−</button><b>${+t.goals?.[pid] || 0}</b>
        <button type="button" data-act="goal" data-f="goals" data-s="${s}" data-id="${pid}" data-v="1">+</button></span>
        <span class="stepper ogs"><button type="button" data-act="goal" data-f="own" data-s="${s}" data-id="${pid}" data-v="-1">−</button><b>${+t.own?.[pid] || 0}</b>
        <button type="button" data-act="goal" data-f="own" data-s="${s}" data-id="${pid}" data-v="1">+</button></span></span></div>`).join('') || '<p class="muted small">Assegna prima i giocatori</p>'}
        ${t.players.length ? `<p class="muted small">L'autogol conta come gol per i ${s === 'white' ? 'BLU' : 'BIANCHI'}.</p>` : ''}</div>` : ''}
    </div>`;
  };
  return `<a class="back" href="${id === 'nuova' ? '#/partite' : '#/partita/' + id}">‹ Indietro</a>
    <h1 class="page-title">${id === 'nuova' ? 'Nuova partita' : 'Modifica partita'}</h1>
    <form data-form="match">
    <div class="card grid-form">
      <label>Data<input type="date" data-d="date" value="${esc(d.date)}" required></label>
      <label>Ora<input type="time" data-d="time" value="${esc(d.time)}" required></label>
      <label>Stato<select class="sel" data-d="status" data-rerender="1">
        <option value="da_disputare" ${d.status === 'da_disputare' ? 'selected' : ''}>Da disputare</option>
        <option value="disputata" ${played ? 'selected' : ''}>Disputata</option></select></label>
      <label class="span2">Note<input data-d="notes" value="${esc(d.notes || '')}" maxlength="140" placeholder="Es. portare pettorine"></label>
    </div>
    ${unmatched.length ? `<div class="card"><h3 class="sec">Prenotati non in rosa</h3>${unmatched.map(e => `<div class="grow"><span>${esc(e.name)}</span>
      <button type="button" class="btn ghost sm" data-act="newfrombook" data-name="${esc(e.name)}">+ Crea giocatore</button></div>`).join('')}</div>` : ''}
    <div class="card"><h3 class="sec">Formazioni <small class="muted">${booked.length ? '★ = prenotato' : ''}</small></h3>
      ${!played && booked.length >= 4 ? '<button type="button" class="btn ghost sm sq-auto" data-act="autosq">⚖️ Squadre equilibrate dai prenotati</button>' : ''}
      <div class="assign">${roster.map(p => { const sd = side(p.id); return `<div class="arow ${sd}"><span>${bookedNames.has(norm(p.name)) ? '★ ' : ''}${num(p.id)}${esc(p.name)}${p.role === 'portiere' ? ' 🧤' : ''}</span>
        <span class="tri"><button type="button" class="${sd === '' ? 'on' : ''}" data-act="assign" data-id="${p.id}" data-s="">–</button>
        <button type="button" class="w ${sd === 'white' ? 'on' : ''}" data-act="assign" data-id="${p.id}" data-s="white">BIA</button>
        <button type="button" class="b ${sd === 'blue' ? 'on' : ''}" data-act="assign" data-id="${p.id}" data-s="blue">BLU</button></span></div>`; }).join('') || '<p class="muted">Aggiungi prima dei giocatori.</p>'}</div></div>
    <div class="teams">${teamBox('white')}${teamBox('blue')}</div>
    ${played ? `<div class="card commento-box"><h3 class="sec">🎙️ Commento della partita</h3>
      <textarea data-d="commento" rows="6" maxlength="2000" placeholder="Premi il pulsante per far scrivere il commento al telecronista della Bomber League">${esc(d.commento || '')}</textarea>
      <div class="row-btns"><button type="button" class="btn btn-gold" data-act="gencomment">🎙️ ${d.commento ? 'Genera un altro commento' : 'Genera commento'}</button>
      ${d.commento ? '<button type="button" class="btn ghost sm" data-act="delcomment">Cancella</button>' : ''}</div>
      <p class="muted small">Puoi modificare il testo a mano prima di salvare. Ogni clic genera un commento diverso.</p></div>` : ''}
    <div class="card notify-opts"><h3 class="sec">📣 Notifiche al salvataggio</h3>
      <label class="check"><input type="checkbox" data-act="ntoggle" data-k="_nForm" ${d._nForm ? 'checked' : ''} ${S.settings.notify?.formazioni?.on === false ? 'disabled' : ''}> Invia formazioni squadre</label>
      <label class="check"><input type="checkbox" data-act="ntoggle" data-k="_nUpd" ${d._nUpd ? 'checked' : ''} ${S.settings.notify?.aggiornamento?.on === false ? 'disabled' : ''}> Invia aggiornamento partita</label>
      <p class="muted small">I testi si modificano in Admin → Notifiche.</p></div>
    <div class="admin-row sticky"><button class="btn btn-gold">💾 Salva partita</button>
      ${id !== 'nuova' ? `<button type="button" class="btn btn-red" data-act="delmatch" data-id="${id}">🗑</button>` : ''}</div>
    </form>`;
}

function viewAdminImpostazioni() {
  if (!sdraft) sdraft = JSON.parse(JSON.stringify(S.settings));
  const s = sdraft, P = s.points;
  const n = (path, label, v) => `<label>${label}<input type="number" step="1" data-s="${path}" value="${esc(v)}"></label>`;
  return `<a class="back" href="#/admin">‹ Admin</a><h1 class="page-title">Impostazioni</h1>
    <form data-form="settings">
    <div class="card grid-form"><h3 class="sec span2">Generali</h3>
      <label>Stagione corrente<input data-s="currentSeason" value="${esc(s.currentSeason)}" maxlength="12" required></label>
      <label>Ora predefinita<input type="time" data-s="defaultTime" value="${esc(s.defaultTime)}"></label>
      <label class="span2">Quota campo (promemoria)<input data-s="fieldFee" value="${esc(s.fieldFee)}" maxlength="60" placeholder="Es. € 7 a testa, da dare a Marco"></label>
      <label class="span2">🌦️ Località del campo (per il meteo)<input data-s="weather.place" value="${esc(s.weather?.place || '')}" maxlength="60" placeholder="Es. Fiumicino, Ostia, Roma"></label>
      <p class="muted small span2">Scrivi il nome del paese o del quartiere (non la via). ${s.weather?.lat != null && s.weather?.place ? `Trovato: <b>${esc(s.weather.label)}</b>.` : 'Al salvataggio l\'app lo cerca sulla mappa.'} Il meteo compare sulla pagina della partita fino a 15 giorni prima.</p></div>
    <div class="card grid-form"><h3 class="sec span2">Prenotazioni</h3>
      <label>Apertura (sabato, ore)<input type="time" data-s="booking.openTime" value="${esc(s.booking.openTime)}"></label>
      ${n('booking.maxPerTeam', 'Max per squadra', s.booking.maxPerTeam)}
      ${n('booking.maxReserves', 'Posti in lista d\'attesa', s.booking.maxReserves ?? 6)}
      <label class="span2">Chiusura prenotazioni (ore prima della partita, 0 = al calcio d'inizio)<input type="number" min="0" step="1" data-s="booking.closeHours" value="${esc(s.booking.closeHours ?? 0)}"></label></div>
    <div class="card grid-form"><h3 class="sec span2">📏 Sbarramento classifiche</h3>
      <label class="span2">% minima di presenze (Marcatori, Giocatori, Portieri)<input type="number" min="0" max="100" step="1" data-s="minPresence" value="${esc(s.minPresence)}"></label></div>
    <div class="card grid-form"><h3 class="sec span2">⚽ Marcatori · ⭐ MVP</h3>
      ${n('points.marcatori.goal', 'Punti per gol', P.marcatori.goal)}${n('points.mvp.mvp', 'Punti per MVP', P.mvp.mvp)}</div>
    <div class="card grid-form"><h3 class="sec span2">👟 Giocatori</h3>
      ${n('points.giocatori.win', 'Vittoria', P.giocatori.win)}${n('points.giocatori.draw', 'Pareggio', P.giocatori.draw)}
      ${n('points.giocatori.loss', 'Sconfitta', P.giocatori.loss)}${n('points.giocatori.goal', 'Bonus per gol', P.giocatori.goal)}
      ${n('points.giocatori.mvp', 'Bonus MVP', P.giocatori.mvp)}</div>
    <div class="card grid-form"><h3 class="sec span2">🧤 Portieri</h3>
      ${n('points.portieri.win', 'Vittoria', P.portieri.win)}${n('points.portieri.draw', 'Pareggio', P.portieri.draw)}
      ${n('points.portieri.loss', 'Sconfitta', P.portieri.loss)}
      ${n('points.portieri.conceded', 'Malus per gol subito', P.portieri.conceded)}</div>
    <div class="admin-row"><button class="btn btn-gold">💾 Salva impostazioni</button></div></form>
    <form class="card grid-form" data-form="calendar"><h3 class="sec span2">📅 Genera calendario</h3>
      <p class="muted small span2">Crea in un colpo tutte le partite della stagione. Le date che hanno già una partita vengono saltate.</p>
      <label>Giorno della settimana<select name="dow" class="sel">${[1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}" ${d === 4 ? 'selected' : ''}>${GIORNI[d]}</option>`).join('')}</select></label>
      <label>Orario<input type="time" name="time" value="${esc(S.settings.defaultTime || '21:00')}" required></label>
      <label>Data inizio<input type="date" name="from" value="${isoDate(new Date())}" required></label>
      <label>Data fine<input type="date" name="to" required></label>
      <button class="btn btn-gold span2">Genera partite</button></form>
    <div class="card danger-zone"><h3 class="sec">🏆 Chiudi stagione</h3>
      <p class="small">Salva le classifiche della stagione <b>${esc(S.settings.currentSeason)}</b> nell'albo d'oro e <b>azzera l'app</b> per la nuova stagione:
      vengono cancellate tutte le partite, prenotazioni, statistiche e bonus/malus. Restano la rosa dei giocatori, le impostazioni e l'albo d'oro.</p>
      <button class="btn btn-red" data-act="archive">Archivia stagione nell'albo d'oro</button></div>`;
}


// ------------------------------------------------------------ notifiche
async function saveSettingsAndResync(s) {
  const old = S.settings;
  await store.saveSettings(s);
  // se cambiano gli orari di apertura/chiusura, aggiorna le partite future (servono alle regole di sicurezza)
  if (old.booking.openTime !== s.booking.openTime || +old.booking.closeHours !== +s.booking.closeHours || +old.booking.maxPerTeam !== +s.booking.maxPerTeam) {
    for (const m of S.matches.filter(x => x.status === 'da_disputare')) await store.saveMatch(m, matchOpts(s));
  }
}
const nIcon = t => NOTIFY_TYPES[t]?.icon || '🔔';
function viewNotifiche() {
  const list = [...(S.notifications || [])].filter(n => S.isAdmin || n.audience === 'all' || !n.audience)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 40);
  const on = LS.get('bl_notif');
  return `<h1 class="page-title">🔔 Notifiche</h1>
    <div class="card notif-cta">${on ? '<b>✅ Notifiche attive su questo dispositivo</b>' : `<b>Ricevi gli avvisi sul telefono</b>
      <p class="small muted">Apertura e chiusura prenotazioni, formazioni, aggiornamenti e promemoria quota.</p>`}
      <button class="btn ${on ? 'ghost sm' : 'btn-gold'}" data-act="notif">${on ? 'Riattiva' : 'Attiva notifiche'}</button>
      ${S.isAdmin ? '<a class="btn ghost sm" href="#/admin/notifiche">⚙️ Messaggi</a>' : ''}</div>
    <div class="list">${list.map(n => `<a class="card nrow" href="${esc((n.url || '').replace(/^\.\//, '') || '#/notifiche')}">
      <span class="nico">${nIcon(n.type)}</span><div class="nbody"><b>${esc(n.title)}</b>
      <p>${esc(n.body)}</p><small class="muted">${n.createdAt ? fmtTs(n.createdAt) : ''}${n.status === 'pending' ? ' · in invio…' : ''}${S.isAdmin && n.audience && n.audience !== 'all' ? ` · solo ${n.audience === 'token' ? 'prova' : n.audience}` : ''}</small></div>
      ${S.isAdmin ? `<button class="x" data-act="delnotif" data-id="${esc(n.id)}" aria-label="Elimina">✕</button>` : ''}</a>`).join('') || empty('Nessuna notifica per ora.', '🔔')}</div>`;
}
function sampleMatch() {
  const up = S.matches.filter(m => m.status === 'da_disputare').sort(byAsc);
  return up.find(m => (m.white?.players || []).length) || up[0] || S.matches.slice().sort(byDesc)[0] ||
    { id: 'x', date: isoDate(new Date()), time: '21:00', status: 'da_disputare', white: emptyTeam(), blue: emptyTeam() };
}
const sqVars = m => { const sq = m.status === 'da_disputare' && suggestFor(m); return sq ? { bianchi: sqNames(sq.white), blu: sqNames(sq.blue), equilibrio: sq.equilibrio } : { bianchi: 'Marco, Luca, Paolo…', blu: 'Andrea, Gianni, Pietro…', equilibrio: '51% – 49%' }; };
function viewAdminNotifiche() {
  if (!ndraft) ndraft = JSON.parse(JSON.stringify(S.settings));
  const s = ndraft, m = sampleMatch();
  const ctx = { ...nctx(), settings: s, nome: LS.get('bl_myname', '') || 'Marco' };
  const v = matchVars(m, ctx);
  return `<a class="back" href="#/admin">‹ Admin</a><h1 class="page-title">Notifiche</h1>
    <p class="muted small">Le notifiche arrivano su Android e iPhone a chi ha toccato "Attiva notifiche". Anteprime calcolate su: ${esc(fmtDay(m))}.</p>
    <form data-form="notifsettings">
    <div class="card grid-form"><h3 class="sec span2">🅿️ PayPal</h3>
      <label class="span2">Link PayPal.me<input data-n="paypal.link" value="${esc(s.paypal.link)}" placeholder="paypal.me/tuonome" maxlength="80"></label>
      <label>Importo a testa (€)<input data-n="paypal.amount" value="${esc(s.paypal.amount)}" inputmode="decimal" placeholder="7"></label>
      <label>Promemoria il giorno della partita alle<input type="time" data-n="paypal.time" value="${esc(s.paypal.time)}"></label>
      <p class="muted small span2">Con il link impostato, chi si prenota può scegliere "Contanti" o "PayPal". Link generato: ${paypalLink(s) ? `<b>${esc(paypalLink(s))}</b>` : '—'}</p></div>
    ${Object.entries(NOTIFY_TYPES).map(([k, t]) => { const c = s.notify[k]; return `<div class="card ncard ${c.on ? '' : 'off'}">
      <div class="nhead"><h3 class="sec">${t.icon} ${t.label}</h3>
        <label class="switch"><input type="checkbox" data-n="notify.${k}.on" ${c.on ? 'checked' : ''}><span></span></label></div>
      <p class="muted small">${t.when}</p>
      ${k === 'promemoria' || t.admin ? `<div class="grid-form"><label>Quando<select class="sel" data-n="notify.${k}.daysBefore">${[['0', 'Il giorno della partita'], ['1', 'Il giorno prima'], ['2', '2 giorni prima'], ['3', '3 giorni prima']]
        .map(([v, l]) => `<option value="${v}" ${String(c.daysBefore ?? 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>Alle ore<input type="time" data-n="notify.${k}.time" value="${esc(c.time || '18:00')}"></label></div>
        <p class="muted small">Dalle 0 alle 7 le notifiche sono in pausa: scegli un orario di giorno.${k === 'promemoria' && +(c.daysBefore || 0) ? ' Ricordati di adattare il titolo (es. "Domani si gioca!").' : ''}${t.admin ? ` La ricevono i telefoni su cui un admin ha fatto l'accesso e attivato le notifiche${LS.get('bl_notif') ? ' (questo compreso ✅)' : ': su questo telefono attivale da 🔔'}.` : ''}</p>` : ''}
      <label>Titolo<input data-n="notify.${k}.title" value="${esc(c.title)}" maxlength="80"></label>
      <label>Messaggio<textarea data-n="notify.${k}.body" rows="3" maxlength="400">${esc(c.body)}</textarea></label>
      <div class="chips">${t.vars.map(x => `<button type="button" class="chipbtn" data-act="ins" data-k="${k}" data-v="{${x}}">{${x}}</button>`).join('')}</div>
      ${(() => { const vv = k === 'squadre' ? { ...v, ...sqVars(m) } : v; return `<div class="npreview"><span class="nico">${t.icon}</span><div><b>${esc(renderTpl(c.title, vv))}</b><p>${esc(renderTpl(c.body, vv))}</p></div></div>`; })()}
      <button type="button" class="btn ghost sm" data-act="ntest" data-k="${k}">📲 Invia prova a questo dispositivo</button></div>`; }).join('')}
    <div class="admin-row sticky"><button class="btn btn-gold">💾 Salva notifiche</button></div></form>`;
}


// ------------------------------------------------------------ statistiche visite (anonime, un contatore al giorno)
const platOf = () => {
  let p = LS.get('bl_plat', '');
  if (!p) {
    if (document.referrer.startsWith('android-app://')) p = 'Android (app)';
    else if (isIOS) p = standalone ? 'iPhone (Home)' : 'iPhone (Safari)';
    else if (/android/i.test(navigator.userAgent)) p = standalone ? 'Android (app)' : 'Android (browser)';
    else p = 'Computer';
    if (p !== 'Computer' && p !== 'Android (browser)' && p !== 'iPhone (Safari)') LS.set('bl_plat', p);
  }
  return p;
};
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const vid = (() => { let v = LS.get('bl_vid', ''); if (!v) { v = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); LS.set('bl_vid', v); } return v; })();
let TB = null, tbTimer = 0;
const tkey = k => String(k || '').replace(/[^a-z0-9_]/gi, '').slice(0, 30) || 'altro';
function tEvent(kind, key) {
  if (S.isOwner) LS.set('bl_notrack', '1'); // i dispositivi su cui il proprietario ha fatto l'accesso restano esclusi per sempre
  if (!store || S.demo || S.isAdmin || S.user || LS.get('bl_notrack', '')) return; // gli admin non contano come visitatori
  const now = Date.now(), last = +LS.get('bl_tlast', 0) || 0;
  TB ||= { v: 0, e: 0, a: {}, p: {}, h: {} };
  if (now - last > 30 * 60e3) { TB.v++; const h = String(new Date().getHours()); TB.h[h] = (TB.h[h] || 0) + 1; }
  LS.set('bl_tlast', now);
  TB.e++;
  if (kind === 'p') { const k = tkey(key); TB.p[k] = (TB.p[k] || 0) + 1; }
  if (kind === 'a') { const k = tkey(key); TB.a[k] = (TB.a[k] || 0) + 1; }
  clearTimeout(tbTimer); tbTimer = setTimeout(tFlush, 15000);
}
function tFlush() {
  clearTimeout(tbTimer);
  if (!TB || !store?.track) return;
  const b = { ...TB, day: dayKey(), vid, plat: platOf(), name: LS.get('bl_myname', '') }; TB = null;
  store.track(b).catch(e => console.warn('track', e));
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') tFlush(); else { alogSession(); tEvent('p', (location.hash.slice(2) || 'partite').split('/')[0]); } });

// ------------------------------------------------------------ registro accessi e azioni degli admin (lo vede solo il proprietario)
function alog(kind, what) { if (store?.logAdmin && S.isAdmin && !S.demo) store.logAdmin({ kind, what, plat: platOf() }).catch(e => console.warn('adminLog', e)); }
function alogSession() {
  if (!S.isAdmin || S.demo) return;
  const k = 'bl_alog_' + S.user.email, now = Date.now(), last = +LS.get(k, 0) || 0;
  LS.set(k, now);
  if (now - last > 30 * 60e3) alog('accesso', 'Apertura app da admin');
}
const pn = id => S.players.find(p => p.id === id)?.name || 'giocatore';
const dm = d => d ? d.split('-').reverse().slice(0, 2).join('/') : '';
const ADMIN_OPS = {
  savePlayer: p => `Giocatore ${p?.id ? 'modificato' : 'aggiunto'}: ${p?.name || ''}`,
  deletePlayer: id => `Giocatore eliminato: ${pn(id)}`,
  setPhoto: (id, d) => `Foto ${d ? 'aggiornata' : 'rimossa'}: ${pn(id)}`,
  saveMatch: m => { const sc = m?.status === 'disputata' ? matchScore(m) : null; return `Partita ${m?.id ? 'modificata' : 'creata'}: ${dm(m?.date)}${sc ? ` — BIANCHI ${sc.w} – ${sc.b} BLU` : ''}`; },
  deleteMatch: id => `Partita eliminata: ${dm(S.matches.find(m => m.id === id)?.date)}`,
  removeBooking: (mid, i) => `Prenotazione annullata: ${(S.bookings[mid] || [])[i]?.name || ''} (${dm(S.matches.find(m => m.id === mid)?.date)})`,
  saveAdjustment: a => `Bonus/malus: ${pn(a?.playerId)} ${a?.points > 0 ? '+' : ''}${a?.points ?? ''}`,
  deleteAdjustment: () => 'Bonus/malus eliminato',
  saveCassa: c => `Movimento cassa: ${c?.note || ''} ${c?.amount > 0 ? '+' : ''}${c?.amount ?? ''} €`,
  deleteCassa: () => 'Movimento cassa eliminato',
  saveSettings: () => 'Impostazioni o notifiche salvate',
  archiveSeason: (e, n) => `Stagione archiviata${n ? ` (nuova: ${n})` : ''}`,
  saveAlbo: e => `Albo d'oro modificato: ${e?.season || ''}`,
  deleteAlbo: () => "Albo d'oro: stagione eliminata",
  queueNotification: n => `Notifica inviata: ${n?.title || n?.type || ''}`,
  deleteNotification: () => 'Notifica eliminata',
  publishVotes: () => 'Voti pubblicati',
};
function wrapStore(st) {
  for (const [k, label] of Object.entries(ADMIN_OPS)) {
    const f = st[k]; if (typeof f !== 'function') continue;
    st[k] = async (...a) => { let w = k; try { w = label(...a); } catch { /* */ } const r = await f(...a); alog('azione', w); return r; };
  }
  return st;
}


// ------------------------------------------------------------ dashboard del proprietario (visite, interazioni, accessi admin)
let DASH = { days: 0, at: 0, rows: null, log: null, err: '' };
const PAGE_L = { partite: 'Partite', partita: 'Pagina partita', classifiche: 'Classifiche', giocatori: 'Giocatori', giocatore: 'Scheda giocatore', statistiche: 'Statistiche', albo: "Albo d'oro", cassa: 'Fondo cassa', notifiche: 'Notifiche', admin: 'Area admin' };
const ACT_L = { f_book: 'Prenotazioni fatte', book: 'Prenotazioni fatte', sendvote: 'Voti inviati', vstar: 'Stelle assegnate nei voti', cal: 'Aggiungi al calendario', share: 'Condivisioni', notif: 'Attivazione notifiche', ntoggle: 'Notifiche on/off', cancelbook: 'Richieste di annullo', login: 'Tentativi di accesso admin', card: 'Card risultato' };
const adminName = e => /^francesco/i.test(e) ? 'Francesco' : e.split('@')[0];
const fmtWhen = ms => { const d = new Date(ms); return `${GIORNI[d.getDay()].slice(0, 3)} ${d.getDate()} ${MESI[d.getMonth()].slice(0, 3)} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
async function loadDash(days) {
  DASH = { days, at: Date.now(), rows: null, log: null, err: '' };
  const from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - days + 1);
  try {
    const [rows, log] = await Promise.all([store.getAnalytics(dayKey(from)), store.getAdminLog(+from)]);
    if (DASH.days === days) Object.assign(DASH, { rows, log });
  } catch (e) { console.error(e); DASH.err = errMsg(e); }
  if (location.hash.startsWith('#/admin/dashboard')) render();
}
function hbars(entries, label, max = 8) {
  const list = entries.sort((a, b) => b[1] - a[1]).slice(0, max), top = list[0]?.[1] || 1;
  if (!list.length) return '<p class="muted small">Ancora nessun dato.</p>';
  return `<ul class="hbars">${list.map(([k, n]) => `<li><span class="hb-l">${esc(label(k))}</span><span class="hb-b"><i style="width:${Math.max(3, n / top * 100)}%"></i></span><b>${n}</b></li>`).join('')}</ul>`;
}
function viewDashboard(days) {
  if (![7, 30, 90].includes(days)) days = 30;
  if (store && (DASH.days !== days || Date.now() - DASH.at > 120e3) && !DASH.loadingFor) { DASH.loadingFor = days; loadDash(days).finally(() => { DASH.loadingFor = 0; }); }
  const head = `<a class="back" href="#/admin">‹ Admin</a><h1 class="page-title">📊 Dashboard</h1>
    <p class="muted small">Visibile solo a te (${esc(S.user.email)}). ${LS.get('bl_notrack', '') ? '✅ Questo dispositivo è escluso dal conteggio, anche quando non sei collegato.' : ''}</p>
    <div class="seg dash-seg">${[7, 30, 90].map(n => `<a class="${n === days ? 'on' : ''}" href="#/admin/dashboard/${n}">${n} giorni</a>`).join('')}</div>`;
  if (DASH.err) return head + `<div class="card"><p>⚠️ Non riesco a leggere i dati: ${esc(DASH.err)}</p><p class="muted small">Se dice "permessi insufficienti", vanno aggiornate le regole di Firebase.</p></div>`;
  if (!DASH.rows || DASH.days !== days) return head + '<div class="loading"><span>📊</span>Carico i dati…</div>';
  // --- visite
  const rows = DASH.rows, byDay = Object.fromEntries(rows.map(r => [r.day, r]));
  const series = []; for (let i = days - 1; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const k = dayKey(d); series.push([d, Math.max(0, (byDay[k]?.v || 0) - (byDay[k]?.d?.[vid]?.n || 0))]); }
  const sum = (o, acc = {}) => { for (const [k, n] of Object.entries(o || {})) acc[k] = (acc[k] || 0) + (+n || 0); return acc; };
  const P = {}, A = {}, Hh = {}, PL = {}, V = {};
  let tv = 0, te = 0;
  for (const r of rows) {
    tv += +r.v || 0; te += +r.e || 0; sum(r.p, P); sum(r.a, A); sum(r.h, Hh); sum(r.plat, PL);
    for (const [id, x] of Object.entries(r.d || {})) {
      if (id === vid) { tv -= +x.n || 0; te -= +x.e || 0; continue; } // il tuo dispositivo
      const v = V[id] ||= { n: 0, e: 0, last: 0, name: '', plat: '', days: 0 };
      v.n += +x.n || 0; v.e += +x.e || 0; v.days++;
      if ((x.last || 0) >= v.last) { v.last = x.last || 0; v.plat = x.plat || v.plat; }
      if (x.name) v.name = x.name;
    }
  }
  const pages = Object.values(P).reduce((a, b) => a + b, 0), acts = Object.values(A).reduce((a, b) => a + b, 0);
  const vis = Object.values(V).sort((a, b) => b.n - a.n || b.last - a.last);
  const maxD = Math.max(1, ...series.map(x => x[1])), maxH = Math.max(1, ...Object.values(Hh));
  const kpi = (n, l, sub = '') => `<div class="kpi"><b>${n}</b><span>${l}</span>${sub ? `<small class="muted">${sub}</small>` : ''}</div>`;
  const fd = d => `${d.getDate()}/${d.getMonth() + 1}`;
  const visite = `<section class="card"><h3 class="sec">👀 Visite</h3>
    <div class="kpis">${kpi(tv, 'visite', `${(tv / days).toFixed(1).replace('.', ',')} al giorno`)}${kpi(vis.length, 'visitatori', 'telefoni diversi')}${kpi(pages, 'pagine viste')}${kpi(acts, 'interazioni', 'tocchi su pulsanti')}</div>
    <div class="dbars" role="img" aria-label="Visite al giorno">${series.map(([d, n]) => `<span title="${fd(d)}: ${n} visite" class="${d.getDay() === 4 ? 'thu' : ''}"><i style="height:${n / maxD * 100}%"></i></span>`).join('')}</div>
    <div class="dbars-x muted small"><span>${fd(series[0][0])}</span><span>max ${maxD} al giorno · evidenziati i giovedì</span><span>oggi</span></div></section>`;
  const interazioni = `<section class="card"><h3 class="sec">📄 Pagine più viste</h3>${hbars(Object.entries(P), k => PAGE_L[k] || k)}</section>
    <section class="card"><h3 class="sec">👆 Interazioni</h3>${hbars(Object.entries(A), k => ACT_L[k] || k.replace(/^f_/, 'Modulo: '))}</section>
    <section class="card"><h3 class="sec">🕘 A che ora entrano</h3><div class="hours">${Array.from({ length: 24 }, (_, h) => `<span title="ore ${h}: ${Hh[h] || 0}"><i style="height:${(Hh[h] || 0) / maxH * 100}%"></i></span>`).join('')}</div>
      <div class="dbars-x muted small"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div></section>
    <section class="card"><h3 class="sec">📱 Dispositivi</h3>${hbars(Object.entries(PL), k => k)}</section>`;
  const visitatori = `<section class="card"><h3 class="sec">🧑‍🤝‍🧑 Visitatori</h3>${vis.length ? `<div class="tbl-wrap"><table class="tbl dash-tbl"><thead><tr><th>Chi</th><th>Visite</th><th>Giorni</th><th>Ultima</th></tr></thead><tbody>
    ${vis.slice(0, 60).map(v => `<tr><td>${v.name ? esc(v.name) : '<span class="muted">Anonimo</span>'}<small class="muted d-plat">${esc(v.plat)}</small></td><td>${v.n}</td><td>${v.days}</td><td class="small">${v.last ? fmtWhen(v.last) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">Ancora nessun dato.</p>'}
    <p class="muted small">Il nome compare se da quel telefono ci si è prenotati almeno una volta. Gli admin collegati non vengono contati.</p></section>`;
  // --- accessi degli altri admin
  const others = [...new Set((DASH.log || []).map(x => x.email))].filter(e => e !== S.owner);
  const adminSec = (others.length ? others : ['francescotarsia1981@gmail.com']).map(em => {
    const L = (DASH.log || []).filter(x => x.email === em), acc = L.filter(x => x.kind === 'accesso'), az = L.filter(x => x.kind === 'azione');
    const giorni = new Set(L.map(x => dayKey(new Date(x.at)))).size;
    const groups = {}; L.forEach(x => { (groups[dayKey(new Date(x.at))] ||= []).push(x); });
    return `<section class="card"><h3 class="sec">🔐 Accessi admin di ${esc(adminName(em))}</h3>
      <div class="kpis">${kpi(acc.length, 'accessi')}${kpi(az.length, 'modifiche')}${kpi(giorni, 'giorni attivi')}${kpi(L[0] ? fmtWhen(L[0].at).split(' · ')[0] : '—', 'ultima volta', L[0] ? fmtWhen(L[0].at).split(' · ')[1] : '')}</div>
      ${L.length ? (() => {
        const g = Object.entries(groups), one = ([, xs]) => `<h4>${fmtWhen(xs[0].at).split(' · ')[0]}</h4><ul>${xs.map(x =>
          `<li class="${x.kind}"><span class="al-t">${fmtWhen(x.at).split(' · ')[1]}</span><span class="al-w">${x.kind === 'accesso' ? '🔓' : '✏️'} ${esc(x.what)}</span><small class="muted">${esc(x.plat || '')}</small></li>`).join('')}</ul>`;
        return `<div class="alog">${g.slice(0, 5).map(one).join('')}${g.length > 5 ? `<details><summary>Mostra gli altri ${g.length - 5} giorni</summary>${g.slice(5).map(one).join('')}</details>` : ''}</div>`;
      })()
        : `<p class="muted small">Nessun accesso registrato in questo periodo.</p>`}
      <p class="muted small">Un "accesso" è l'apertura dell'app da collegato come admin (al massimo uno ogni 30 minuti). Le "modifiche" sono i salvataggi: partite, giocatori, cassa, impostazioni, notifiche.</p></section>`;
  }).join('');
  return head + visite + adminSec + interazioni + visitatori + `<p class="muted small center">Dati raccolti dal 2 gennaio 2027 · aggiornati all'apertura · <a href="#" data-act="dashreload">Aggiorna ora</a></p>`;
}

// ------------------------------------------------------------ router/render
function render() {
  pending = false;
  renderChrome();
  if (!S.ready) { view.innerHTML = '<div class="loading"><span>⚽</span>Caricamento…</div>'; return; }
  const [page, arg, arg2] = (location.hash.slice(2) || 'partite').split('/');
  if (!(page === 'admin' && arg === 'partita')) draft = null;
  if (!(page === 'admin' && arg === 'impostazioni')) sdraft = null;
  if (!(page === 'admin' && arg === 'notifiche')) ndraft = null;
  const adminOnly = fn => (S.isAdmin ? fn() : viewAdmin());
  const html = {
    partite: viewPartite, partita: () => viewPartita(arg), classifiche: viewClassifiche,
    giocatori: viewGiocatori, giocatore: () => viewGiocatore(arg), statistiche: viewStatistiche, albo: viewAlbo, cassa: viewCassa, notifiche: viewNotifiche,
    admin: () => !arg ? viewAdmin() : adminOnly({
      giocatori: viewAdminGiocatori, punti: viewAdminPunti, impostazioni: viewAdminImpostazioni, notifiche: viewAdminNotifiche, cassa: viewAdminCassa,
      partita: () => viewAdminPartita(arg2 || 'nuova'),
      dashboard: () => (S.isOwner ? viewDashboard(+arg2 || 30) : viewAdmin())
    }[arg] || viewAdmin)
  }[page] || viewPartite;
  // ridisegnando la stessa pagina, mantiene la posizione: pagina e liste scorrevoli interne (es. smistamento Bianchi/Blu)
  const same = view.dataset.route === location.hash, y = window.scrollY, keep = [];
  if (same) view.querySelectorAll('.assign, [data-keep-scroll]').forEach((el, i) => keep.push([el.className, i, el.scrollTop]));
  view.innerHTML = html();
  if (!same) tEvent('p', page === 'admin' ? 'admin' : page);
  view.dataset.route = location.hash;
  if (same) {
    const els = view.querySelectorAll('.assign, [data-keep-scroll]');
    for (const [cls, i, top] of keep) if (els[i] && els[i].className === cls) els[i].scrollTop = top;
    window.scrollTo(0, y);
  }
}
function scheduleRender() {
  const a = document.activeElement;
  if (a && view.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) { pending = true; renderChrome(); return; }
  render();
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
view.addEventListener('focusout', () => {
  if (!pending) return;
  setTimeout(() => { const a = document.activeElement; if (!(a && view.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) && pending) render(); }, 80);
});

// ------------------------------------------------------------ actions
const actions = {
  filter: t => { ui.filter = t.dataset.v; render(); },
  rank: t => { ui.rank = t.dataset.v; render(); },
  hidehint: () => { LS.set('bl_hint_x', 1); render(); },
  login: () => store.login(),
  dashreload: (t, e) => { e.preventDefault(); DASH.at = 0; render(); },
  logout: async (t, e) => { e.preventDefault(); await store.logout(); location.hash = '#/partite'; },
  resetdemo: async () => { if (await confirmBox('Ripristina demo', 'Tutti i dati di prova torneranno allo stato iniziale.')) { store.resetDemo(); toast('Demo ripristinata'); } },
  async unbook(t) {
    const list = S.bookings[t.dataset.m] || [], e = list[+t.dataset.i];
    if (e && await confirmBox('Rimuovi prenotazione', `Togliere <b>${esc(e.name)}</b> dalla lista?`, 'Rimuovi')) { await store.removeBooking(t.dataset.m, +t.dataset.i); toast('Prenotazione rimossa'); }
  },
  async delmatch(t) {
    if (!await confirmBox('Elimina partita', 'La partita, le formazioni e le prenotazioni verranno cancellate.', 'Elimina')) return;
    await store.deleteMatch(t.dataset.id); draft = null; location.hash = '#/partite'; toast('Partita eliminata');
  },
  async editalbo(t) {
    const a = t.dataset.id ? S.albo.find(x => x.id === t.dataset.id) : null;
    if (t.dataset.id && !a) return;
    const sec = a?.sections || {};
    const r = await modal({ title: a ? `Modifica stagione ${a.season}` : 'Aggiungi stagione all\'albo', ok: 'Salva', html: `
      <label>Stagione<input name="season" value="${esc(a?.season ?? '')}" maxlength="20" placeholder="Es. 2025/26" required></label>
      ${Object.entries(RANK_INFO).map(([k, v]) => `<label>${v.icon} Classifica ${v.title} <small class="muted">(una riga per posizione)</small>
        <textarea name="s_${k}" rows="4" placeholder="1. Nome – media 2,40 (18 PG)">${esc((sec[k] || []).join('\n'))}</textarea></label>`).join('')}
      <p class="muted small">Le righe vuote vengono ignorate. Lascia vuota una classifica per non mostrarla.</p>` });
    if (!r?.season?.trim()) return;
    const sections = Object.fromEntries(Object.keys(RANK_INFO).map(k => [k, String(r['s_' + k] || '').split('\n').map(x => x.trimEnd()).filter(x => x.trim())]));
    const season = r.season.trim();
    if (!a && S.albo.some(x => x.id === season.replace(/\//g, '-') || String(x.season) === season)) return toast('Questa stagione è già nell\'albo: usa ✏️ per modificarla');
    await store.saveAlbo({ ...(a || {}), id: a?.id || season, season, sections });
    toast(a ? 'Albo d\'oro aggiornato' : 'Stagione aggiunta all\'albo');
  },
  async delalbo(t) { if (await confirmBox('Elimina dall\'albo', `Eliminare la stagione ${esc(t.dataset.id)} dall'albo d'oro?`, 'Elimina')) await store.deleteAlbo(t.dataset.id); },
  async editplayer(t) {
    const p = S.players.find(x => x.id === t.dataset.id); if (!p) return;
    const r = await modal({ title: 'Modifica giocatore', ok: 'Salva', html: `<label>Numero di maglia${numField(p.number)}</label><label>Nome<input name="name" value="${esc(p.name)}" maxlength="30" required></label>
      <label>Ruolo<select name="role" class="sel"><option value="giocatore">Giocatore</option><option value="portiere" ${p.role === 'portiere' ? 'selected' : ''}>Portiere</option></select></label>
      <label>Foto${p.photo ? ' <small class="muted">(già presente: scegline un\'altra per sostituirla)</small>' : ''}<input type="file" name="photo" accept="image/*" class="file"></label>
      ${p.photo ? '<label class="check"><input type="checkbox" name="nophoto" value="1"> Rimuovi la foto</label>' : ''}
      <p class="muted small">La foto si vede solo nella scheda statistiche del giocatore.</p>` });
    if (!r?.name?.trim()) return;
    const n = parseNum(r.number); if (n === null) return toast('Numero di maglia non valido (0–99)');
    await store.savePlayer({ id: p.id, name: r.name.trim(), role: r.role, number: n });
    const f = r.photo instanceof File && r.photo.size ? r.photo : null;
    try {
      if (f) { toast('Carico la foto…'); await store.setPhoto(p.id, await resizePhoto(f)); toast('Giocatore e foto aggiornati'); }
      else if (r.nophoto) { await store.setPhoto(p.id, null); toast('Foto rimossa'); }
      else toast('Giocatore aggiornato');
    } catch { toast('Non riesco a leggere questa immagine: prova con un\'altra foto'); }
  },
  async delplayer(t) {
    const p = S.players.find(x => x.id === t.dataset.id);
    if (p && await confirmBox('Elimina giocatore', `Eliminare <b>${esc(p.name)}</b>? Nelle partite passate comparirà come "Giocatore eliminato".`, 'Elimina')) { await store.deletePlayer(p.id); toast('Giocatore eliminato'); }
  },
  async editcassa(t) {
    const m = (S.cassa || []).find(x => x.id === t.dataset.id); if (!m) return;
    const r = await modal({ title: 'Modifica movimento', ok: 'Salva', html: `<div class="grid-form">${cassaFields(m)}</div>` });
    const d = r && readMov(r); if (!d) return;
    await store.saveCassa({ id: m.id, ...d }); toast('Movimento aggiornato');
  },
  async delcassa(t) {
    const m = (S.cassa || []).find(x => x.id === t.dataset.id); if (!m) return;
    if (await confirmBox('Elimina movimento', `Eliminare il movimento del ${fmtDate(m.date)} (${m.amount > 0 ? '+' : '−'} ${eur(Math.abs(m.amount))})?`, 'Elimina')) { await store.deleteCassa(m.id); toast('Movimento eliminato'); }
  },
  async deladj(t) { await store.deleteAdjustment(t.dataset.id); toast('Rimosso'); },
  assign(t) {
    const id = t.dataset.id, s = t.dataset.s;
    for (const k of ['white', 'blue']) {
      const tm = draft[k]; tm.players = tm.players.filter(x => x !== id);
      if (k !== s) { delete tm.goals?.[id]; delete tm.own?.[id]; if (tm.goalkeeper === id) tm.goalkeeper = ''; if (tm.mvp === id) tm.mvp = ''; }
    }
    if (s) {
      draft[s].players.push(id);
      const p = S.players.find(x => x.id === id);
      if (p?.role === 'portiere' && !draft[s].goalkeeper) draft[s].goalkeeper = id;
    }
    render();
  },
  applysq(t) {
    const m = S.matches.find(x => x.id === t.dataset.m), sq = m && suggestFor(m); if (!sq) return;
    draft = JSON.parse(JSON.stringify(m)); draft._for = m.id; applySuggestion(draft, sq);
    location.hash = '#/admin/partita/' + m.id; toast('Squadre inserite: controlla e salva');
  },
  autosq() {
    const m = S.matches.find(x => x.id === draft._for), sq = m && suggestFor(m); if (!sq) return toast('Servono almeno 4 prenotati');
    applySuggestion(draft, sq); render(); toast(`Squadre equilibrate: ${sq.equilibrio}`);
  },
  goal(t) {
    const tm = draft[t.dataset.s], f = t.dataset.f || 'goals'; tm[f] ||= {};
    const v = Math.max(0, (+tm[f][t.dataset.id] || 0) + +t.dataset.v);
    v ? (tm[f][t.dataset.id] = v) : delete tm[f][t.dataset.id];
    render();
  },
  async newfrombook(t) { await store.savePlayer({ name: t.dataset.name, role: 'giocatore', number: '' }); toast(`${t.dataset.name} aggiunto alla rosa`); render(); },
  async archive() {
    const cur = S.settings.currentSeason;
    const r = await modal({ title: `Archivia stagione ${esc(cur)}`, ok: 'Archivia e azzera', danger: true,
      html: `<p>Il podio di ogni classifica (i primi 3, più eventuali pari merito) verrà salvato nell'albo d'oro, poi <b>partite, prenotazioni, statistiche e bonus/malus verranno cancellati</b>. Non si può annullare.</p>
        <label>Nome nuova stagione<input name="next" value="${/^\d{4}$/.test(cur) ? +cur + 1 : ''}" maxlength="12" required></label>
        <label>Scrivi AZZERA per confermare<input name="ok" autocomplete="off" required></label>` });
    if (!r) return;
    if (r.ok.trim().toUpperCase() !== 'AZZERA') return toast('Conferma non valida: nulla è stato cancellato');
    if (!r.next.trim() || r.next.trim() === cur) return toast('Scegli un nome diverso per la nuova stagione');
    const R = computeRankings(S, cur, S.settings), sections = {};
    const what = (k, x) => k === 'giocatori' || k === 'portieri' ? `media ${(+x.val).toFixed(2)} (${x.cols[0]} PG)`
      : k === 'marcatori' ? `${x.val} gol (${x.cols[0]} PG)` : `${x.val} MVP`;
    // nell'albo solo il podio: i primi 3 tra chi supera lo sbarramento, più chi è a pari merito col 3°
    for (const k of Object.keys(RANK_INFO)) {
      const q = R[k].filter(x => x.ok && (k === 'giocatori' || k === 'portieri' || +x.val > 0));
      const same = (a, b) => a.val === b.val && JSON.stringify(a.tie) === JSON.stringify(b.tie);
      q.forEach((x, i) => { x.podio = i && same(q[i - 1], x) ? q[i - 1].podio : i + 1; });
      sections[k] = q.filter(x => x.podio <= 3).map(x => `${x.podio}. ${pNum(x.id) ? pNum(x.id) + ' ' : ''}${x.name} — ${what(k, x)}`);
    }
    const matches = S.matches.filter(m => m.season === cur && m.status === 'disputata').length;
    await store.archiveSeason({ season: cur, archivedAt: Date.now(), matches, sections }, r.next.trim());
    LS.set('bl_mybookings', {}); sdraft = null; ui.filter = 'disputate';
    toast(`Stagione ${cur} nell'albo d'oro 🏆 · Benvenuta stagione ${r.next.trim()}!`); location.hash = '#/albo';
  },
  vstar(t) { const b = ui.ballot[t.dataset.m] ||= {}; b[t.dataset.p] = +t.dataset.v; render(); },
  async sendvote(t) {
    const mid = t.dataset.m, m = S.matches.find(x => x.id === mid); if (!m) return;
    const self = ui.voteSelf[mid] ?? guessSelf(LS.get('bl_mybookings', {})[mid], matchPlayerIds(m));
    const votes = Object.fromEntries(Object.entries(ui.ballot[mid] || {}).filter(([id]) => id !== self && matchPlayerIds(m).includes(id)));
    if (!await modal({ title: 'Invia i voti', html: '<p>Puoi votare <b>una sola volta</b>: dopo l\'invio non potrai cambiare i voti. Confermi?</p>', ok: 'Invia' })) return;
    try {
      await store.sendVote(mid, LS.get('bl_mykeys', {})[mid] || 'demo', self, votes);
      const v = LS.get('bl_voted', {}); v[mid] = Date.now(); LS.set('bl_voted', v); delete ui.ballot[mid];
      toast('Voti inviati in forma anonima 🗳️'); render();
    } catch { toast('Votazione chiusa o non consentita da questo telefono'); }
  },
  async demopublish(t) { await store.publishVotes(t.dataset.m); },
  async cancelbook(t) {
    const mid = t.dataset.m, keys = LS.get('bl_mykeys', {}), name = LS.get('bl_mybookings', {})[mid];
    if (!keys[mid]) return toast('Questa prenotazione non è stata fatta da questo telefono');
    if (!await confirmBox('Annulla prenotazione', `Vuoi davvero toglierti dalla lista${name ? ` (<b>${esc(name)}</b>)` : ''}?`, 'Sì, annulla')) return;
    await store.cancelBooking(mid, keys[mid]);
    delete keys[mid]; LS.set('bl_mykeys', keys);
    const mine = LS.get('bl_mybookings', {}); delete mine[mid]; LS.set('bl_mybookings', mine);
    toast('Prenotazione annullata'); render();
  },
  async card(t) {
    const m = S.matches.find(x => x.id === t.dataset.m); if (!m) return;
    toast('Preparo la card…');
    let blob;
    try { blob = await makeResultCard(m, id => { const p = S.players.find(x => x.id === id); return { name: p?.name || '?', number: p?.number ?? '' }; }); }
    catch { return toast('Non sono riuscito a creare l\'immagine'); }
    const file = new File([blob], `bomber-league-${m.date}.png`, { type: 'image/png' }), url = URL.createObjectURL(blob);
    const canShare = !!navigator.canShare?.({ files: [file] });
    const ok = await modal({ title: '📸 Card risultato', ok: canShare ? 'Condividi' : 'Scarica', html: `<img src="${url}" alt="Card risultato" class="card-preview">
      <p class="muted small">${canShare ? 'Condividila su WhatsApp, Instagram o salvala in galleria.' : 'Scaricala e condividila dove vuoi (o tieni premuto sull\'immagine per salvarla).'}</p>` });
    if (ok) {
      if (canShare) { try { await navigator.share({ files: [file], title: 'Bomber League' }); } catch (e) { if (e?.name !== 'AbortError') toast('Condivisione non riuscita'); } }
      else { const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove(); }
    }
    setTimeout(() => URL.revokeObjectURL(url), 60e3);
  },
  async cal(t) {
    const m = S.matches.find(x => x.id === t.dataset.m); if (!m) return;
    const start = kickoffOf(m), end = new Date(start.getTime() + 3600e3);
    const z = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const site = /github\.io$/.test(location.hostname) ? `${location.origin}${location.pathname}#/partita/${m.id}` : '';
    const title = '⚽ Bomber League – calciotto', desc = `Partita del ${fmtDay(m)} alle ${m.time}.${site ? '\n' + site : ''}`;
    const gcal = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${z(start)}/${z(end)}&details=${encodeURIComponent(desc)}`;
    const esc2 = v => v.replace(/[\\,;]/g, c => '\\' + c).replace(/\n/g, '\\n');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bomber League//IT', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${m.id}@bomberleague`, `DTSTAMP:${z(new Date())}`,
      `DTSTART:${z(start)}`, `DTEND:${z(end)}`, `SUMMARY:${esc2(title)}`, `DESCRIPTION:${esc2(desc)}`, ...(site ? [`URL:${site}`] : []),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Tra 2 ore si gioca!', 'TRIGGER:-PT2H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const icsUrl = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    await modal({ title: '📅 Aggiungi al calendario', ok: 'Chiudi', html: `<p class="muted small">${esc(fmtDay(m))} alle ${esc(m.time)} · promemoria 2 ore prima</p>
      <div class="cal-btns"><a class="btn btn-gold" href="${gcal}" target="_blank" rel="noopener">Google Calendar</a>
      <a class="btn ghost" href="${icsUrl}" download="bomber-league-${m.date}.ics">iPhone / altri calendari (.ics)</a></div>` });
    setTimeout(() => URL.revokeObjectURL(icsUrl), 60e3);
  },
  async share(t) {
    const m = S.matches.find(x => x.id === t.dataset.m); if (!m) return;
    const text = shareText(m);
    try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e?.name === 'AbortError') return; }
    const url = 'https://wa.me/?text=' + encodeURIComponent(text);
    const w = window.open(url, '_blank', 'noopener');
    if (!w) { try { await navigator.clipboard.writeText(text); toast('Testo copiato: incollalo su WhatsApp'); } catch { location.href = url; } }
  },
  ntoggle(t) { if (draft) draft[t.dataset.k] = t.checked; },
  gencomment() {
    if (!draft) return;
    const { w, b } = matchScore(draft);
    if (!w && !b && !Object.keys({ ...draft.white.goals, ...draft.blue.goals }).length && !draft.white.mvp && !draft.blue.mvp)
      toast('Suggerimento: inserisci prima gol e MVP per un commento più ricco');
    draft.commento = generaCommento(draft, S.players); render();
  },
  delcomment() { if (draft) { draft.commento = ''; render(); } },
  ins(t) { // inserisce un segnaposto nel messaggio
    const ta = view.querySelector(`textarea[data-n="notify.${t.dataset.k}.body"]`); if (!ta) return;
    const p = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, p) + t.dataset.v + ta.value.slice(ta.selectionEnd ?? p);
    setPath(ndraft, `notify.${t.dataset.k}.body`, ta.value); render();
  },
  async ntest(t) {
    const k = t.dataset.k, m = sampleMatch();
    const ctx = { ...nctx(), settings: ndraft || S.settings, nome: LS.get('bl_myname', '') || 'Marco', ...(k === 'squadre' ? sqVars(m) : {}) };
    const msg = compose(k, m, ctx);
    if (!S.demo && !LS.get('bl_notif')) return toast('Prima attiva le notifiche su questo dispositivo (🔔 in alto)');
    let token = null; try { token = localStorage.getItem('bl_token'); } catch { /* */ }
    await store.queueNotification({ type: k, matchId: m.id, audience: 'token', token, title: '[Prova] ' + msg.title, body: msg.body, url: msg.url });
    toast(S.demo ? 'Prova inviata (demo): la trovi in 🔔' : 'Prova in coda: arriva entro ~10 minuti');
  },
  async delnotif(t, e) { e.preventDefault(); e.stopPropagation(); await store.deleteNotification(t.dataset.id); },
  async notif() {
    const r = await modal({ title: '🔔 Notifiche', ok: 'Attiva', html: `<p>Ricevi avvisi su nuove partite, prenotazioni e promemoria.</p>
      ${isIOS && !standalone ? '<p class="small"><b>Su iPhone</b> prima aggiungi l\'app alla schermata Home (Condividi → Aggiungi a Home) e aprila da lì.</p>' : ''}` });
    if (!r) return;
    if (!('Notification' in window)) return toast(isIOS ? 'Installa prima l\'app nella Home dell\'iPhone' : 'Notifiche non supportate su questo dispositivo');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Permesso negato: puoi riattivarlo dalle impostazioni del browser');
    const res = await store.subscribePush().catch(e => { console.error(e); return 'err'; });
    LS.set('bl_notif', 1);
    toast({ ok: 'Notifiche attivate ✅', demo: 'Notifiche attivate (demo)', 'no-vapid': 'Permesso ok — push da configurare (vedi guida)', unsupported: 'Push non supportate qui', err: 'Errore attivazione notifiche' }[res] || 'Fatto');
  }
};

const forms = {
  async book(f) {
    const fd = new FormData(f), name = fd.get('name').trim(), mid = f.dataset.m, pay = fd.get('pay') || 'contanti';
    const secret = await store.book(mid, name, maxList(), pay);
    LS.set('bl_pay', pay);
    if (secret) { const k = LS.get('bl_mykeys', {}); k[mid] = secret; LS.set('bl_mykeys', k); }
    const mine = LS.get('bl_mybookings', {}); mine[mid] = name; LS.set('bl_mybookings', mine); LS.set('bl_myname', name);
    const pos = (S.bookings[mid] || []).findIndex(e => norm(e.name) === norm(name));
    toast(pos >= maxTotal() ? 'Sei in lista d\'attesa ⏳' : 'Prenotazione fatta! ⚽'); render();
  },
  async addplayer(f) {
    const fd = new FormData(f), name = fd.get('name').trim();
    if (S.players.some(p => norm(p.name) === norm(name))) return toast('Esiste già un giocatore con questo nome');
    const n = parseNum(fd.get('number')); if (n === null) return toast('Numero di maglia non valido (0–99)');
    await store.savePlayer({ name, role: fd.get('role'), number: n }); f.reset(); toast('Giocatore aggiunto');
  },
  async cassaini(f) {
    const v = Math.round(parseFloat(String(new FormData(f).get('iniziale')).replace(',', '.')) * 100) / 100;
    if (!Number.isFinite(v)) return toast('Importo non valido');
    await store.saveSettings({ ...JSON.parse(JSON.stringify(S.settings)), cassa: { iniziale: v } }); toast('Fondo iniziale salvato');
  },
  async cassamov(f) {
    const d = readMov(Object.fromEntries(new FormData(f))); if (!d) return;
    await store.saveCassa(d); toast('Movimento aggiunto'); render();
  },
  async adj(f) {
    const fd = Object.fromEntries(new FormData(f));
    if (!+fd.points) return toast('Inserisci un numero diverso da 0');
    await store.saveAdjustment({ ...fd, points: +fd.points, season: season() }); toast('Punti applicati');
  },
  async match() {
    const d = draft;
    if (!d.date || !d.time) return toast('Inserisci data e ora');
    const { _for, _nForm, _nUpd, ...m } = d;
    m.season = (m.season || season()).trim();
    const id = await store.saveMatch(m, matchOpts());
    const saved = { ...m, id };
    const sent = [];
    for (const [flag, type] of [[_nForm, 'formazioni'], [_nUpd, 'aggiornamento']]) {
      if (!flag || S.settings.notify?.[type]?.on === false) continue;
      await store.queueNotification({ type, matchId: id, audience: 'all', ...compose(type, saved, nctx()) });
      sent.push(NOTIFY_TYPES[type].label.toLowerCase());
    }
    draft = null; toast(sent.length ? `Partita salvata ✅ · notifica: ${sent.join(' e ')}` : 'Partita salvata ✅'); location.hash = '#/partita/' + id;
  },
  async calendar(f) {
    const fd = Object.fromEntries(new FormData(f));
    const parse = v => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); };
    const from = parse(fd.from), to = parse(fd.to), dow = +fd.dow;
    if (to < from) return toast('La data fine deve essere dopo la data inizio');
    const taken = new Set(S.matches.map(m => m.date));
    const dates = [], skipped = [];
    const d = new Date(from); d.setDate(d.getDate() + ((dow - d.getDay() + 7) % 7));
    for (; d <= to; d.setDate(d.getDate() + 7)) (taken.has(isoDate(d)) ? skipped : dates).push(isoDate(d));
    if (!dates.length) return toast(skipped.length ? 'Tutte le date hanno già una partita' : `Nessun ${GIORNI[dow].toLowerCase()} nel periodo scelto`);
    if (dates.length > 60) return toast(`Troppe partite (${dates.length}): massimo 60 alla volta`);
    const fmt = v => { const x = parse(v); return `${x.getDate()} ${MESI[x.getMonth()]} ${x.getFullYear()}`; };
    const ok = await modal({ title: 'Genera calendario', ok: `Crea ${dates.length} partite`,
      html: `<p>Verranno create <b>${dates.length} partite</b> di ${GIORNI[dow].toLowerCase()} alle <b>${esc(fd.time)}</b>,
        dal <b>${fmt(dates[0])}</b> al <b>${fmt(dates.at(-1))}</b>.</p>${skipped.length ? `<p class="small muted">${skipped.length} date saltate perché hanno già una partita.</p>` : ''}
        <p class="small muted">Le prenotazioni di ogni partita si apriranno da sole il sabato precedente.</p>` });
    if (!ok) return;
    let n = 0;
    for (const date of dates) {
      await store.saveMatch({ date, time: fd.time, status: 'da_disputare', season: season(), notes: '', white: emptyTeam(), blue: emptyTeam() }, matchOpts());
      n++;
    }
    toast(`Calendario creato: ${n} partite 📅`); ui.filter = 'da'; location.hash = '#/partite';
  },
  async settings() {
    { // località del campo → coordinate (Open-Meteo, gratis e senza chiave)
      const w = sdraft.weather ||= {}, q = String(w.place || '').trim();
      if (!q) Object.assign(w, { place: '', label: '', lat: null, lon: null });
      else if (w.lat == null || q !== String(S.settings.weather?.place || '').trim()) {
        const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=it&format=json&name=${encodeURIComponent(q)}`).then(x => x.json()).catch(() => null);
        const g = r?.results?.[0];
        if (!g) return toast(`Località "${q}" non trovata: prova con il nome del paese`);
        Object.assign(w, { place: q, label: [g.name, g.admin2 || g.admin1].filter(Boolean).join(', '), lat: +g.latitude.toFixed(4), lon: +g.longitude.toFixed(4) });
      }
    }
    const s = sdraft;
    const toNum = o => { for (const k in o) typeof o[k] === 'object' ? toNum(o[k]) : (o[k] = +o[k] || 0); };
    toNum(s.points); s.booking.maxReserves = Math.max(0, Math.round(+s.booking.maxReserves || 0)); s.minPresence = Math.min(100, Math.max(0, +s.minPresence || 0)); s.booking.maxPerTeam = Math.max(1, +s.booking.maxPerTeam || 9);
    s.booking.closeHours = Math.max(0, +s.booking.closeHours || 0);
    await saveSettingsAndResync(s); sdraft = null; toast('Impostazioni salvate'); render();
  },
  async notifsettings() {
    const s = ndraft;
    s.paypal.amount = String(s.paypal.amount || '').replace(',', '.').trim();
    await saveSettingsAndResync(s); ndraft = null; toast('Notifiche salvate'); render();
  }
};

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-act]'); if (!t || !actions[t.dataset.act]) return;
  if (t.tagName === 'BUTTON' && t.type === 'submit') e.preventDefault();
  tEvent('a', t.dataset.act);
  try { await actions[t.dataset.act](t, e); } catch (err) { console.error(err); toast(errMsg(err)); }
});
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  tEvent('a', 'f_' + f.dataset.form);
  const btn = f.querySelector('button:not([type=button])'); if (btn) btn.disabled = true;
  try { await forms[f.dataset.form](f); } catch (err) { console.error(err); toast(errMsg(err)); }
  finally { if (btn && btn.isConnected) btn.disabled = false; }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { const q = norm(t.value); document.querySelectorAll('.prow').forEach(r => { r.hidden = q && !r.dataset.name.includes(q); }); return; }
  if (t.dataset.d && draft) { setPath(draft, t.dataset.d, t.value); if (t.dataset.rerender) render(); }
  if (t.dataset.s && sdraft) setPath(sdraft, t.dataset.s, t.value);
  if (t.dataset.n && ndraft) {
    setPath(ndraft, t.dataset.n, t.type === 'checkbox' ? t.checked : t.value);
    const card = t.closest('.ncard'); // aggiorna solo l'anteprima, senza perdere il cursore
    if (card) {
      const k = t.dataset.n.split('.')[1], v = matchVars(sampleMatch(), { ...nctx(), settings: ndraft, nome: LS.get('bl_myname', '') || 'Marco' });
      const c = ndraft.notify[k];
      card.querySelector('.npreview div').innerHTML = `<b>${esc(renderTpl(c.title, v))}</b><p>${esc(renderTpl(c.body, v))}</p>`;
      card.classList.toggle('off', !c.on);
    }
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.change === 'voteself') { ui.voteSelf[t.dataset.m] = t.value; delete ui.ballot[t.dataset.m]?.[t.value]; render(); return; }
  if (t.dataset.d && draft && t.tagName === 'SELECT') { setPath(draft, t.dataset.d, t.value); t.blur(); if (t.dataset.rerender) render(); }
});

// Quando entra un admin, allinea le partite future ai limiti attuali (posti + lista d'attesa, orari):
// servono alle regole di sicurezza del database. Una volta per sessione.
let synced = false;
async function syncMatchLimits() {
  if (synced || !S.isAdmin || !S.ready || S.demo || !store) return;
  synced = true;
  const want = matchOpts().maxTotal;
  for (const m of S.matches.filter(x => x.status === 'da_disputare' && +x.maxPlayers !== want)) {
    try { await store.saveMatch(m, matchOpts()); } catch (e) { console.warn('sync', e); }
  }
}

// ------------------------------------------------------------ boot
render();
createStore(st => {
  const wasAdmin = S.isAdmin;
  S = { ...S, ...st, settings: mergeSettings(st.settings ?? S.settings) };
  if (S.isOwner && !S.demo) LS.set('bl_notrack', '1');
  if (S.isAdmin && !wasAdmin && store) alogSession();
  scheduleRender();
  syncMatchLimits();
}).then(s => { store = wrapStore(s); alogSession(); tEvent('p', (location.hash.slice(2) || 'partite').split('/')[0]); }).catch(e => {
  console.error(e);
  view.innerHTML = empty(`Impossibile collegarsi al database.<br><small>${esc(e.message)}</small>`, '⚠️');
});
if ('serviceWorker' in navigator && window.top === window && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(e => console.warn('SW', e));
  // quando arriva una nuova versione dell'app, ricarica una volta da solo
  let reloaded = !navigator.serviceWorker.controller; // al primo avvio non serve ricaricare
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
