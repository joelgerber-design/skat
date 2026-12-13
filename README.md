# Skat-Scoreboard

Web-App für unsere Skatrunde (inho, Piede, JoJo, Joël). Läuft auf GitHub Pages, Spielstände liegen live in Firebase Firestore (Projekt `skatscoring`).

- Öffnen in Safari, dann Teilen > „Zum Home-Bildschirm“.
- Rechenlogik: `logic.js`, Tests: `node test/logic.test.mjs`.
- Firestore-Regeln: `firestore.rules` (in der Firebase-Konsole unter Firestore > Regeln eingetragen).
- Passwort zum Abbrechen einer Runde: SHA-256 in `config.js`.
