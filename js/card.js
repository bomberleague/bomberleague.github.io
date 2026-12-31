// BOMBER LEAGUE — card immagine del risultato (disegnata sul telefono, nessun servizio esterno)
import { matchScore } from './stats.js';

const W = 1080, H = 1350, LIME = '#c7f03a', NAVY = '#0b1a3b', MUTED = '#9fb0d6';
const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const SANS = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

let fontReady = null;
const loadFont = () => fontReady ??= (async () => {
  try { const f = new FontFace('BLDisplay', 'url(fonts/bebas-neue.woff2)'); await f.load(); document.fonts.add(f); return 'BLDisplay'; }
  catch { return 'Impact, "Arial Narrow", sans-serif'; }
})();
const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

function rr(x, c, y, w, h, r) { x.beginPath(); x.roundRect(c, y, w, h, r); }
function fit(x, text, max) { // accorcia il testo con … se non entra
  if (x.measureText(text).width <= max) return text;
  while (text.length > 1 && x.measureText(text + '…').width > max) text = text.slice(0, -1);
  return text + '…';
}
function wrap(x, text, max, lines) {
  const words = text.split(/\s+/), out = [];
  let cur = '', i = 0;
  for (; i < words.length; i++) {
    const t = cur ? cur + ' ' + words[i] : words[i];
    if (x.measureText(t).width > max && cur) { out.push(cur); cur = words[i]; if (out.length === lines) break; } else cur = t;
  }
  if (out.length < lines) { if (cur) out.push(cur); return out; }
  out[lines - 1] = fit(x, out[lines - 1] + ' ' + words.slice(i).join(' '), max); // testo troppo lungo: chiude con …
  return out;
}

/** Disegna la card e restituisce un Blob PNG. pl(id) -> {name, number} */
export async function makeResultCard(m, pl) {
  const DISP = await loadFont();
  const shield = await loadImg('icons/shield.png');
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');

  // sfondo
  let g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0f2350'); g.addColorStop(.55, NAVY); g.addColorStop(1, '#081430');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  for (let i = 0; i < W; i += 180) { x.fillStyle = 'rgba(255,255,255,.025)'; x.fillRect(i, 0, 90, H); }
  g = x.createRadialGradient(W / 2, -130, 0, W / 2, -130, 760); g.addColorStop(0, 'rgba(199,240,58,.17)'); g.addColorStop(1, 'rgba(199,240,58,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, 700);
  x.strokeStyle = 'rgba(255,255,255,.05)'; x.lineWidth = 3; x.beginPath(); x.arc(W / 2, 730, 260, 0, Math.PI * 2); x.stroke();

  // intestazione
  if (shield) x.drawImage(shield, 80, 70, 118, 118 * shield.height / shield.width);
  x.textBaseline = 'alphabetic';
  x.font = `74px ${DISP}`; x.fillStyle = '#fff'; x.fillText('BOMBER', 224, 142);
  const bw = x.measureText('BOMBER ').width; x.fillStyle = LIME; x.fillText('LEAGUE', 224 + bw, 142);
  x.font = `600 25px ${SANS}`; x.fillStyle = MUTED; x.fillText(`Calciotto del giovedì · Stagione ${m.season || ''}`.trim(), 226, 186);

  // etichetta data
  const d = new Date(`${m.date}T12:00:00`);
  const tag = `RISULTATO FINALE · ${GIORNI[d.getDay()]} ${d.getDate()} ${MESI[d.getMonth()]}`.toUpperCase();
  x.font = `34px ${DISP}`; x.letterSpacing = '3px';
  const tw = x.measureText(tag).width + 40;
  x.fillStyle = LIME; rr(x, 80, 270, tw, 48, 8); x.fill();
  x.fillStyle = NAVY; x.fillText(tag, 100, 306); x.letterSpacing = '0px';

  // punteggio
  const { w, b } = matchScore(m);
  x.textAlign = 'center';
  x.font = `64px ${DISP}`; x.fillStyle = '#fff'; x.letterSpacing = '3px';
  x.fillText('BIANCHI', 220, 462); x.fillText('BLU', 860, 462); x.letterSpacing = '0px';
  x.fillStyle = '#f3f5fa'; rr(x, 145, 488, 150, 10, 6); x.fill();
  x.fillStyle = '#3d7bff'; rr(x, 785, 488, 150, 10, 6); x.fill();
  x.font = `230px ${DISP}`;
  const win = w > b ? 'w' : b > w ? 'b' : '';
  x.fillStyle = win === 'b' ? 'rgba(255,255,255,.55)' : '#fff'; x.fillText(String(w), 432, 518);
  x.fillStyle = LIME; x.fillText('–', 540, 505);
  x.fillStyle = win === 'w' ? 'rgba(255,255,255,.55)' : '#fff'; x.fillText(String(b), 648, 518);
  x.textAlign = 'left';

  // marcatori (gli autogol contano per la squadra avversaria)
  const rows = side => {
    const t = m[side] || {}, opp = m[side === 'white' ? 'blue' : 'white'] || {};
    const r = Object.entries(t.goals || {}).filter(([, n]) => +n > 0).sort((a, c) => c[1] - a[1]).map(([id, n]) => ({ id, n: +n }));
    const og = Object.entries(opp.own || {}).filter(([, n]) => +n > 0).map(([id, n]) => ({ id, n: +n, og: true }));
    return [...r, ...og];
  };
  const L = rows('white'), R = rows('blue');
  const nRows = Math.max(L.length, R.length, 1), shown = Math.min(nRows, 6);
  const boxY = 608, boxH = 96 + shown * 59;
  const col = (cx, title, list) => {
    x.fillStyle = 'rgba(255,255,255,.05)'; rr(x, cx, boxY, 440, boxH, 26); x.fill();
    x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 2; x.stroke();
    x.font = `34px ${DISP}`; x.fillStyle = MUTED; x.letterSpacing = '2px'; x.fillText('⚽ ' + title, cx + 34, boxY + 60); x.letterSpacing = '0px';
    let y = boxY + 118;
    if (!list.length) { x.font = `600 27px ${SANS}`; x.fillStyle = 'rgba(255,255,255,.45)'; x.fillText('Nessun gol', cx + 34, y); }
    for (const it of list.slice(0, 6)) {
      const p = pl(it.id), balls = '⚽'.repeat(Math.min(it.n, 4)) + (it.n > 4 ? '+' : '');
      x.font = `28px ${SANS}`; const ballsW = x.measureText(balls).width;
      x.textAlign = 'right'; x.fillText(balls, cx + 406, y); x.textAlign = 'left';
      let nx = cx + 34;
      if (it.og) { x.font = `600 27px ${SANS}`; x.fillStyle = '#ff8a8a'; x.fillText(fit(x, `Autogol di ${p.name}`, 372 - ballsW - 10), nx, y); x.fillStyle = '#fff'; }
      else {
        if (p.number !== '' && p.number != null) {
          x.font = `30px ${DISP}`; const nw = Math.max(46, x.measureText(String(p.number)).width + 18);
          x.strokeStyle = LIME; x.lineWidth = 2; rr(x, nx, y - 31, nw, 40, 9); x.stroke();
          x.fillStyle = LIME; x.textAlign = 'center'; x.fillText(String(p.number), nx + nw / 2, y - 1); x.textAlign = 'left';
          nx += nw + 14;
        }
        x.font = `700 31px ${SANS}`; x.fillStyle = '#fff'; x.fillText(fit(x, p.name, cx + 406 - ballsW - 12 - nx), nx, y);
      }
      y += 59;
    }
  };
  col(80, 'MARCATORI BIANCHI', L); col(560, 'MARCATORI BLU', R);

  // MVP
  let y = boxY + boxH + 40;
  const mvps = [['white', 'MVP BIANCHI'], ['blue', 'MVP BLU']].filter(([s]) => m[s]?.mvp);
  if (mvps.length) {
    const bwid = mvps.length === 2 ? 446 : 920;
    mvps.forEach(([s, label], i) => {
      const bx = 80 + i * (bwid + 28);
      g = x.createLinearGradient(bx, 0, bx + bwid, 0); g.addColorStop(0, 'rgba(245,197,24,.22)'); g.addColorStop(1, 'rgba(245,197,24,.05)');
      x.fillStyle = g; rr(x, bx, y, bwid, 118, 24); x.fill();
      x.strokeStyle = 'rgba(245,197,24,.55)'; x.lineWidth = 2; x.stroke();
      x.font = `52px ${SANS}`; x.fillText('⭐', bx + 26, y + 78);
      x.font = `26px ${DISP}`; x.fillStyle = '#f5c518'; x.letterSpacing = '2px'; x.fillText(label, bx + 112, y + 48); x.letterSpacing = '0px';
      x.font = `700 33px ${SANS}`; x.fillStyle = '#fff'; x.fillText(fit(x, pl(m[s].mvp).name, bwid - 136), bx + 112, y + 90);
    });
    y += 118 + 40;
  }

  // commento (se c'è spazio)
  const txt = String(m.commento || '').replace(/^📰\s*/, '').trim();
  const room = Math.floor((H - 110 - y) / 40);
  if (txt && room >= 2) {
    x.font = `italic 28px ${SANS}`; x.fillStyle = '#d7def0';
    const ls = wrap(x, `“${txt}”`, 880, Math.min(3, room));
    x.fillStyle = LIME; x.fillRect(80, y, 6, ls.length * 40 + 6);
    x.fillStyle = '#d7def0'; ls.forEach((l, i) => x.fillText(l, 112, y + 32 + i * 40));
  }

  // piede
  x.font = `600 24px ${SANS}`; x.fillStyle = '#7f8fb5'; x.fillText('Classifiche e statistiche sull\'app', 80, H - 58);
  x.font = `32px ${DISP}`; x.fillStyle = LIME; x.letterSpacing = '2px'; x.textAlign = 'right';
  x.fillText(location.hostname.endsWith('github.io') ? location.hostname.toUpperCase() : 'BOMBER LEAGUE', W - 80, H - 56);
  x.textAlign = 'left'; x.letterSpacing = '0px';

  return new Promise(res => cv.toBlob(res, 'image/png'));
}
