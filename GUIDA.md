# BOMBER LEAGUE — Guida alla messa online

Un'unica app web (PWA) che funziona:
- **iPhone** → si apre da Safari e si aggiunge alla schermata Home (web app)
- **Android** → APK generato con PWABuilder (la stessa app impacchettata)

Tutti usano lo **stesso database Firebase**, quindi Android e iPhone sono sempre allineati.
Non serve installare nulla sul PC: si fa tutto dal browser.

---

## 0. Prova subito (modalità demo)
Finché `js/config.js` è vuoto l'app parte in **modalità demo**, con dati di prova salvati
solo sul dispositivo. Nella sezione Admin c'è il pulsante "Entra come admin (demo)".

## 1. Crea il database (Firebase, gratis)
1. Vai su https://console.firebase.google.com → **Aggiungi progetto** → nome `bomber-league` (Analytics non serve).
2. **Build → Firestore Database → Crea database** → modalità *produzione* → regione `europe-west8 (Milano)`.
3. Scheda **Regole**: incolla il contenuto di `firestore.rules` (contiene già le 2 email admin) → *Pubblica*.
4. **Build → Authentication → Inizia → Google → Attiva** (scegli un'email di supporto) → Salva.
5. **Impostazioni progetto (⚙️) → Le tue app → icona Web `</>`** → nome "Bomber League" → registra.
   Copia l'oggetto `firebaseConfig` mostrato.
6. Apri `js/config.js` e incolla i valori in `FIREBASE_CONFIG` (le 2 email admin sono già inserite).

## 2. Metti online l'app (GitHub Pages, gratis)
1. Crea un account su https://github.com (se non ce l'hai).
2. Crea un repository **pubblico** chiamato esattamente `TUONOME.github.io`
   (dove TUONOME è il tuo username). Serve per l'APK (vedi punto 4).
3. Nel repository: **Add file → Upload files** → trascina **tutto il contenuto** della cartella
   (index.html, css, js, icons, notify, manifest.json, sw.js, .nojekyll…) → *Commit*.
   Il file `.github/workflows/notifiche.yml` si crea a parte (vedi punto 5).
4. **Settings → Pages** → Source: *Deploy from a branch* → `main` / root → Save.
   Dopo 1-2 minuti l'app è su `https://TUONOME.github.io`.
5. Torna su Firebase → **Authentication → Impostazioni → Domini autorizzati → Aggiungi** `TUONOME.github.io`.

Per aggiornare l'app in futuro basta ricaricare i file modificati su GitHub.

## 3. iPhone
Apri `https://TUONOME.github.io` in **Safari** → Condividi ⬆️ → **Aggiungi alla schermata Home**.
Le notifiche su iPhone funzionano solo così (iOS 16.4 o successivo).
Consiglio per gli admin su iPhone: fate il login da Safari (il popup Google è più affidabile).

## 4. APK Android
1. Vai su https://www.pwabuilder.com → incolla `https://TUONOME.github.io` → *Start*.
2. **Package for stores → Android → Generate package** (opzioni di default, package id es. `it.bomberleague.app`).
3. Scarichi uno zip con: **APK** (da installare/condividere), un file `assetlinks.json` e la *signing key*
   (**conservala**: serve per ogni aggiornamento dell'APK).
4. Carica `assetlinks.json` nel repository dentro una cartella `.well-known/`
   (Add file → Create new file → nome `.well-known/assetlinks.json` → incolla il contenuto).
   Così l'APK si apre a schermo intero, senza barra del browser.
5. **Distribuzione privata via WhatsApp** (nessuna pubblicazione sul Play Store):
   - invia il file `.apk` nel gruppo **come Documento** (📎 → Documento), non come foto/file multimediale;
   - chi lo riceve lo apre dalla chat → Android chiede di consentire l'installazione da WhatsApp
     ("Installa app sconosciute" → Consenti) → Installa;
   - se compare l'avviso di Play Protect ("App non verificata"), toccare **Dettagli → Installa comunque**;
   - gli aggiornamenti dell'app arrivano da soli: l'APK va rimandato solo se cambiano nome, icona o firma.
6. Alternativa senza APK: su Android aprire il link in **Chrome → menu ⋮ → Installa app**.
   Il risultato è identico e non servono permessi; utile per chi non vuole installare file da WhatsApp.

Nota: l'APK carica sempre l'app online, quindi ogni aggiornamento su GitHub arriva anche
su Android **senza** reinstallare l'APK.

## 5. Notifiche push (Android e iPhone)
Le notifiche arrivano anche ad app chiusa a chi tocca 🔔 → **Attiva notifiche**
(su iPhone solo dopo aver aggiunto l'app alla schermata Home, iOS 16.4+).
L'invio lo fa **GitHub in automatico ogni 10 minuti**, gratis, senza installare nulla.

**A. Chiave per le notifiche (Firebase)**
1. Firebase → ⚙️ Impostazioni progetto → **Cloud Messaging** → *Certificati push web* → **Genera coppia di chiavi**.
2. Copia la chiave in `VAPID_KEY` dentro `js/config.js` e ricarica il file su GitHub.

**B. Permesso di invio (Firebase → GitHub)**
1. Firebase → ⚙️ Impostazioni progetto → **Account di servizio** → **Genera nuova chiave privata** → scarica il file .json.
2. Su GitHub, nel repository: **Settings → Secrets and variables → Actions → New repository secret**.
   Nome: `FIREBASE_SERVICE_ACCOUNT` — Valore: incolla **tutto** il contenuto del file .json → *Add secret*.
   (Il secret resta privato anche se il repository è pubblico. Poi cancella il file .json dal PC.)

**C. Attiva l'invio automatico**
1. Nel repository: **Add file → Create new file**, nome: `.github/workflows/notifiche.yml`
   → incolla il contenuto del file con lo stesso nome che trovi nello zip → *Commit*.
2. Carica anche la cartella `notify` (file `send.mjs` e `package.json`) e il file `js/package.json`.
3. Scheda **Actions** → "Notifiche Bomber League" → **Run workflow** per provarlo subito.
   Se è verde ✅ funziona; da lì in poi parte da solo ogni 10 minuti.

Nota: GitHub sospende le automazioni dei repository fermi da 60 giorni (manda una email per riattivarle con un clic).

**Cosa viene inviato** (testi e attivazione in Admin → 🔔 Notifiche, con segnaposto tipo `{data}`, `{ora}`, `{bianchi}`):
| Notifica | Quando |
|---|---|
| Apertura prenotazioni | automatica, il sabato prima all'orario di apertura |
| Chiusura prenotazioni | automatica, quando la lista è piena o all'orario di chiusura (Impostazioni → ore prima della partita) |
| Formazione squadre | dagli admin: spunta "Invia formazioni" quando salvi la partita |
| Promemoria quota PayPal | automatica, il giorno della partita all'orario scelto, **solo a chi si è prenotato scegliendo PayPal** con il link di pagamento |
| Aggiornamento partite | dagli admin: spunta "Invia aggiornamento" quando salvi la partita |

Per il promemoria PayPal inserisci in Admin → Notifiche il tuo link **paypal.me** e l'importo:
l'app genera il link già con la cifra (es. `paypal.me/tuonome/7EUR`). Il promemoria personale arriva a chi
ha attivato le notifiche **prima** di prenotarsi sullo stesso telefono.
Tutte le notifiche restano consultabili nell'app toccando 🔔.

## 6. Primo utilizzo da admin
1. Admin → Accedi con Google.
2. Impostazioni: stagione (es. 2026), orario, quota campo, punteggi → Salva.
3. Giocatori → inserisci la rosa (ruolo Portiere per i portieri).
4. Impostazioni → **Genera calendario** (giorno della settimana, data inizio, data fine, orario) per creare
   tutte le partite della stagione in un colpo, oppure Nuova partita per una singola data. Le prenotazioni si aprono automaticamente il **sabato prima**
   (orario configurabile) e si chiudono al calcio d'inizio, max 9+9.
5. Dopo la partita: Modifica → assegna BIANCHI/BLU (★ = prenotati), portiere, stato *Disputata*,
   gol con +/−, MVP per squadra → Salva.
6. Fine stagione: Impostazioni → **Archivia stagione nell'albo d'oro**. Le classifiche finiscono nell'albo d'oro e l'app si azzera
   (partite, prenotazioni, statistiche, bonus/malus). Restano rosa giocatori, impostazioni e albo d'oro.

## Struttura dei file
| File | Cosa fa |
|---|---|
| `index.html` | pagina principale |
| `css/style.css` | grafica (tema campo da calcio) |
| `js/app.js` | schermate e logica |
| `js/stats.js` | **calcolo classifiche** (qui si cambiano i criteri) |
| `js/store.js` | collegamento a Firebase / modalità demo |
| `js/config.js` | configurazione Firebase e email admin |
| `firestore.rules` | sicurezza: solo admin scrivono, prenotazioni controllate |
| `js/notify.js` | testi e segnaposto delle notifiche |
| `notify/send.mjs`, `.github/workflows/notifiche.yml` | invio automatico delle notifiche (GitHub) |
| `sw.js`, `manifest.json`, `icons/` | installazione come app e notifiche |

## Criteri classifiche (provvisori, modificabili da Impostazioni)
- **Marcatori**: 1 punto per gol.
- **Giocatori**: vittoria 3, pareggio 1, sconfitta 0 (+ bonus facoltativi per gol e MVP).
- **Portieri**: vittoria 3, pareggio 1, sconfitta 0 (malus facoltativo per gol subito).
- **MVP**: 1 punto per MVP (uno per squadra a partita).
- **Sbarramento** (Marcatori, Giocatori, Portieri): entra in classifica solo chi ha almeno il 60% di presenze sulle partite disputate (modificabile). La colonna *Manc* indica quante partite consecutive servono per entrare, tenendo conto che ogni giovedì le disputate aumentano di 1.
- In tutte le classifiche gli admin possono aggiungere o togliere punti (Admin → Bonus/malus).
