// =====================================================================
//  BOMBER LEAGUE — CONFIGURAZIONE
//  1) Incolla qui la configurazione del tuo progetto Firebase
//     (Console Firebase → Impostazioni progetto → Le tue app → Web).
//  2) Inserisci le email Google dei 2 amministratori.
//  Finché apiKey è vuota l'app gira in MODALITÀ DEMO (dati di prova locali).
// =====================================================================

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCIomggtFkccXzzbo_aqgtYph6gP49XLB0",
  authDomain: "bomber-league-901d9.firebaseapp.com",
  projectId: "bomber-league-901d9",
  storageBucket: "bomber-league-901d9.firebasestorage.app",
  messagingSenderId: "987528038822",
  appId: "1:987528038822:web:ebbea739f095a1ab8da767"
};

// Chiave "Web Push certificates" (Firebase → Cloud Messaging). Facoltativa:
// serve solo per le notifiche push.
export const VAPID_KEY = "BHsgD2VO2sSs5uyb4Khifq6un58PUaYjYbq7bRb0yr-8dfHSP__SWutY5Sa3NtAPn2H7niC9Qty6jZlJlUWnR_A";

// Le stesse email vanno messe anche nel file firestore.rules
export const ADMIN_EMAILS = [
  "fabrizio.sini82@gmail.com",
  "francescotarsia1981@gmail.com"
];
