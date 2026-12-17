// Regelwerk der Skatrunde (aus „Skat-regelwerk.pdf“). Shot-Wert auf 12 € angepasst (Joel, 16.12.2026).
export const RULES_INTRO = 'Dieses Regelwerk dient dazu, Missverständnisse und Diskussionen während des Spiels zu vermeiden. Es ist in vier Phasen unterteilt (Geben, Reizen, Spiel, Spielwert-Ermittlung) und regelt allgemeine Spielprinzipien und Strafen für Unachtsamkeiten. Grundsätzlich gilt die demokratische Abstimmung, aber nur in Fällen, die nicht ausdrücklich im Regelwerk stehen.';

export const RULES = [
  { h: 'Geben', lead: 'Beginnt mit dem Zusammenlegen der gezählten Stiche der vorherigen Runde und endet mit der letzten ausgeteilten Karte.', parts: [
    { h: 'Allgemeine Regeln', items: [
      { t: 'Der Geber ist dafür verantwortlich, dass alle Karten korrekt gemischt und verteilt werden.' },
    ] },
    { h: 'Unachtsamkeiten', items: [
      { t: 'Gibt der Geber eine falsche Anzahl Karten aus, führt das zu einer Shotrunde.' },
      { t: 'Gibt jemand, der nicht an der Reihe ist, bekommen der falsche Geber, der eigentliche Geber und der Spieler, der unachtsam abgehoben hat, je eine Shotrunde (siehe #1 Unachtsamkeit).' },
      { t: 'Vergeben oder Herunterfallen einer Karte:', c: [
        { t: 'Fällt eine Karte auf den Boden oder wird aus Versehen umgedreht, muss neu gegeben werden. Shotrunde für den Verursacher.' },
        { t: 'Ausnahme: Alle Karten bleiben ungesehen und liegen korrekt.' },
        { t: 'Bei Unachtsamkeit eines Spielers wird immer neu gegeben und der betroffene Spieler bekommt eine Shotrunde. Beispiele:', c: [
          { t: 'Es wird versehentlich der Skat aufgehoben.' },
          { t: 'Es wird versehentlich in die falschen Karten geguckt.' },
          { t: 'Eine Karte wird umgedreht und eine andere Person hat sie gesehen.' },
          { t: 'Die abgehobenen Karten werden vom Geber falsch aufgenommen, wieder dahin gelegt, wo sie waren, oder es muss neu abgehoben werden.' },
          { t: 'Es werden nicht mindestens 4 Karten abgehoben.' },
          { t: 'Die Liste kann jederzeit um neue Fälle erweitert werden.' },
        ] },
      ] },
    ] },
  ] },
  { h: 'Reizen', lead: 'Beginnt mit dem ersten Reizwunsch und endet mit der Ansage des Spiels.', parts: [
    { h: 'Allgemeine Regeln', items: [
      { t: 'Ein überreiztes Spiel gilt immer als verloren.' },
      { t: 'Es dürfen nur mögliche Spiele angesagt werden. Sonst wird der Spielwert verdoppelt und es gibt eine Shotrunde wegen Unachtsamkeit.' },
      { t: 'Beispiel: Es wurde bis 27 gereizt. Dann muss ein Spiel mit 27 oder höher gespielt werden.' },
    ] },
    { h: 'Unachtsamkeiten', items: [
      { t: 'Falsches Drücken: Die erste Karte ist schon gespielt, aber der Spieler hat vergessen zu drücken oder zu viele oder zu wenige Karten gedrückt. Dann wird neu gegeben und es gibt eine Shotrunde wegen Unachtsamkeit.' },
      { t: 'In den Skat darf geguckt und getauscht werden, bis die erste Karte gespielt wurde.' },
    ] },
  ] },
  { h: 'Spiel', lead: 'Beginnt mit der ersten und endet mit der letzten gespielten Karte.', parts: [
    { h: 'Allgemeine Regeln', items: [
      { t: 'Mit 31 Augen ist man schneiderfrei. Das gilt für Spieler und Gegenspieler gleichermaßen.' },
      { t: 'Ein verlorenes eigenes Spiel kostet 0,50 € Abreizgebühr (Verlustspiel). Sie wird getrennt vom Ranking ausgewiesen und muss gezahlt werden.' },
      { t: 'Kontra:', c: [
        { t: 'Darf jeder sagen, solange er selbst noch 10 Karten auf der Hand hat.' },
        { t: 'Kontra darf nur sagen, wer mitgereizt hat, also mindestens bei 18 dabei war.' },
        { t: 'Re muss sofort gesagt werden, bevor die nächste Karte gespielt wird.' },
        { t: 'Bei Null-Spielen (23, 35, 46, 59) darf kein Kontra oder Re gesagt werden.' },
      ] },
      { t: 'Bock und Ramsch:', c: [
        { t: 'Nach einem verlorenen Kontra-Spiel oder einem Grand Hand (egal wie er ausgeht) wird erst eine Runde Bock (doppelter Spielwert) und dann eine Runde Ramsch gespielt.' },
        { t: 'Ramsch: Ein Durchmarsch zählt 120 Punkte für die beiden ohne Stich.' },
      ] },
    ] },
    { h: 'Unachtsamkeiten', items: [
      { t: 'Eine Karte landet während des Spiels auf dem Boden: eine Shotrunde für den betroffenen Spieler.' },
      { t: 'Verworfen: Shotrunde für den, der sich verworfen hat.', c: [
        { t: 'Das Spiel wird sofort abgebrochen. Hat keine Partei zu diesem Zeitpunkt genug Punkte, wird es zulasten der Partei gewertet, die sich verworfen hat.' },
        { t: 'Verworfen ist, wer falsch bedient, also eine Karte spielt, die nicht hätte gespielt werden dürfen. Wird versehentlich eine erlaubte Karte gespielt, bleibt sie liegen und darf nicht getauscht werden: Was liegt, liegt!' },
        { t: 'Die Liste kann jederzeit um neue Fälle erweitert werden.' },
      ] },
      { t: 'Ein Spieler spielt auf, obwohl er nicht dran ist: Shotrunde! Die Karte darf zurückgenommen werden.', c: [
        { t: 'Ausnahme: Es ist die letzte Karte.' },
        { t: 'Ausnahme: Kein Spieler hat die Karte gesehen.' },
      ] },
    ] },
  ] },
  { h: 'Spielwert-Ermittlung', lead: 'Beginnt mit dem Zählen der Augen und endet mit dem Eintragen des Spielwerts.', parts: [
    { h: 'Allgemeine Regeln', items: [
      { t: 'Der Spielwert muss nachvollziehbar dokumentiert werden.' },
      { t: 'Eine Runde endet beim Überschreiten von 501 + Tag des Monats. Beispiel: Am 16. geht die Runde bis 517. Sobald ein Spieler 518 oder mehr hat, ist sie beendet.' },
      { t: 'Beendet ein Spieler die Runde mit 0 Punkten (Jungfrau), bekommt er eine Shotrunde und die Punkte der anderen werden verdoppelt.' },
    ] },
    { h: 'Unachtsamkeiten', items: [
      { t: 'Eine Partei legt die Karten auf den Tisch und signalisiert, die restlichen Stiche zu machen, macht aber nachweislich nicht alle: Spielabbruch. Gezählt werden nur die bisherigen Stiche. Hat keine Partei genug Punkte, verliert die aufdeckende Partei (wird wie Schenken gewertet).', c: [
        { t: 'Aufdecken darf man also nur, wenn man alle Stiche macht oder keinen mehr.' },
        { t: 'Vergessen, dass eine bestimmte Karte noch draußen ist: Shotrunde wegen Unachtsamkeit.' },
      ] },
      { t: 'Wer vorschnell abkürzt, geht ein Risiko ein. Geht es nicht auf: Shot und Spielverlust.' },
      { t: 'Abkürzen ist erlaubt, aber auf eigene Gefahr.' },
      { t: '„Den Rest könnt ihr haben“ ist erlaubt, weil zu dem Zeitpunkt schon genug Punkte gesammelt wurden.' },
    ] },
  ] },
  { h: 'Allgemeine Bestimmungen', parts: [
    { h: 'Shotrunden', items: [
      { t: 'Eine Shotrunde kostet 12 €.' },
      { t: 'Der Bestrafte darf wählen, ob er die Shots bestellt oder den Betrag in die Kasse zahlt.' },
      { t: 'Alle offenen Shotrunden müssen bis zum Ende der Skatsaison bezahlt sein. Eine Saison endet am letzten Tag der Skatreise.' },
      { t: 'Offene Shotrunden werden dann mit 12 € pro Runde in die Skatkasse gezahlt. Für jedes weitere Treffen ohne Zahlung kommt eine Shotrunde wegen Unachtsamkeit dazu.' },
      { t: '#1 Unachtsamkeit: Für dieselbe Unachtsamkeit bekommt ein Spieler höchstens eine Shotrunde.' },
      { t: 'Karte auf dem Boden = Shotrunde gilt nur in den ersten drei Phasen (Geben, Reizen, Spiel). Fällt danach eine Karte runter, etwa beim Zusammenlegen vor dem Mischen, zählt das nicht.' },
    ] },
    { h: 'Dokumentation der Shotrunden', items: [
      { t: 'Alle Shotrunden werden in der App eingetragen und von den Anwesenden bestätigt (Mehrheit der Anwesenden; die Stimme des Betroffenen zählt nur 80 %, bei 2:2 zahlt er also).' },
    ] },
    { h: 'Verspätungen', items: [
      { t: 'Zu spät kommen kostet bis 5 Minuten 1 €, danach jede weitere Minute 1 € extra.', c: [
        { t: '1 bis 5 Minuten Verspätung: 1 €.' },
        { t: '6 Minuten Verspätung: 2 €, 7 Minuten: 3 €, 10 Minuten: 6 €.' },
      ] },
    ] },
  ] },
];
