// Firebase-Konfiguration aus der Firebase-Konsole (Projekteinstellungen > Deine Apps > Web-App).
// Leer = Demo-Modus: Daten bleiben nur auf diesem Gerät.
export const firebaseConfig = {
  apiKey: 'AIzaSyCEH05j2i9KmtBf1TFnuDQgG69PdMTqa2k',
  authDomain: 'skatscoring.firebaseapp.com',
  projectId: 'skatscoring',
  storageBucket: 'skatscoring.firebasestorage.app',
  messagingSenderId: '1084029018514',
  appId: '1:1084029018514:web:a76c0b1852591a7673214b',
};

// SHA-256 des Passworts zum Abbrechen einer Runde. Platzhalter-Passwort: "skat"
export const abortPasswordHash = '6638a4f7f7597a6853d7e1dae2b69476d9f201676ca4bc7e789a28b9c4adc11a';

// SHA-256 des Kassen-Passworts (nur wer es kennt, kann Zahlungen eintragen). Platzhalter-Passwort: "kasse"
export const kassePasswordHash = '390a9e80badf6c640e97991581bd26fba1074ddfe8ff64346e45cf99d2663507';

// SHA-256 des Passworts für „Shot bezahlt“. Passwort: "shot"
export const shotPasswordHash = '8dccea5217902053b636f0e105c590eb30db4280b8a7a51806110f7ff7b5177e';
