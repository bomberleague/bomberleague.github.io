// =====================================================================
//  BOMBER LEAGUE — CONFIGURAZIONE
//  1) Incolla qui la configurazione del tuo progetto Firebase
//     (Console Firebase → Impostazioni progetto → Le tue app → Web).
//  2) Inserisci le email Google dei 2 amministratori.
//  Finché apiKey è vuota l'app gira in MODALITÀ DEMO (dati di prova locali).
// =====================================================================

export const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

// Chiave "Web Push certificates" (Firebase → Cloud Messaging). Facoltativa:
// serve solo per le notifiche push.
export const VAPID_KEY = "";

// Le stesse email vanno messe anche nel file firestore.rules
export const ADMIN_EMAILS = [
  "fabrizio.sini82@gmail.com",
  "francescotarsia1982@gmail.com"
];
