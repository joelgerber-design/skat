// Reine Rechenlogik für das Skat-Scoreboard. Keine DOM- oder Firebase-Abhängigkeiten.
// Alle Punkte sind Cent. Punkte sind "schlecht": wer zuerst über die Grenze geht, verliert.

export const PLAYERS = ['inho', 'JoJo', 'Piede', 'Joël'];
// Interne Schlüssel bleiben (Daten in Firestore), angezeigt wird so:
export const DISPLAY_NAME = { inho: 'Inho', JoJo: 'Jojo' };
export const displayName = (p) => DISPLAY_NAME[p] ?? p;
export const displayText = (t) => String(t).replace(/\binho\b/g, 'Inho').replace(/\bJoJo\b/g, 'Jojo');

export const SUITS = {
  kreuz: { label: 'Kreuz', symbol: '♣', base: 12, maxSpitzen: 11 },
  pik:   { label: 'Pik',   symbol: '♠', base: 11, maxSpitzen: 11 },
  herz:  { label: 'Herz',  symbol: '♥', base: 10, maxSpitzen: 11 },
  karo:  { label: 'Karo',  symbol: '♦', base: 9,  maxSpitzen: 11 },
  grand: { label: 'Grand', symbol: 'G', base: 24, maxSpitzen: 4 },
  null:  { label: 'Null',  symbol: '∅', base: 23, maxSpitzen: 0 },
};

export const LOSER_PENALTY = 300; // +3 € für den Verlierer
export const DURCHMARSCH_POINTS = 120;

/** Grenze einer Runde: 501 + Tag im Monat beim Start (lokale Zeit). */
export function limitFor(date) {
  return 501 + new Date(date).getDate();
}

/** Schreibweise und Abhängigkeiten der Ansagen vereinheitlichen. */
export function normalizeSpiel(g) {
  const s = { ...g };
  s.spitzen = Math.max(1, Math.min(Number(s.spitzen) || 1, SUITS[s.type]?.maxSpitzen || 11));
  if (s.type === 'null') {
    s.schneider = s.schwarz = s.schneiderAngesagt = s.schwarzAngesagt = false;
    if (s.ouvert === undefined) s.ouvert = false;
    if (s.ouvert) s.kontra = s.re = s.hirsch = false; // Null ouvert: kein Kontra
    return s;
  }
  if (s.ouvert) { s.schwarzAngesagt = true; s.hand = true; }
  if (s.schwarzAngesagt) { s.schneiderAngesagt = true; s.hand = true; }
  if (s.schneiderAngesagt) { s.hand = true; s.schneider = true; }
  if (s.schwarzAngesagt) s.schwarz = true;
  if (s.schwarz) s.schneider = true;
  return s;
}

/** Spielwert ohne Kontra/Re/Bock und ohne Verdopplung beim Verlieren. */
export function baseValue(raw) {
  const g = normalizeSpiel(raw);
  if (g.manualValue) return Number(g.manualValue);
  if (g.type === 'null') {
    if (g.hand && g.ouvert) return 59;
    if (g.ouvert) return 46;
    if (g.hand) return 35;
    return 23;
  }
  const stufen = g.spitzen + 1
    + (g.hand ? 1 : 0)
    + (g.schneider ? 1 : 0)
    + (g.schneiderAngesagt ? 1 : 0)
    + (g.schwarz ? 1 : 0)
    + (g.schwarzAngesagt ? 1 : 0)
    + (g.ouvert ? 1 : 0);
  return SUITS[g.type].base * stufen;
}

export function activePlayers(round) {
  return round.seats.filter((p) => p !== round.absent);
}

/** Löst dieses Spiel Bock aus? (Eingepasst, verlorenes Kontra, Grand Hand) */
export function triggersBock(game) {
  if (game.kind === 'eingepasst' || game.eingepasst) return false; // Eingepasst: nur ein Ramsch, kein Bock
  if (game.kind !== 'spiel') return false;
  if (game.type === 'grand' && game.hand) return true;
  if (game.kontra && game.won) return true; // Kontra gesagt, Alleinspieler gewinnt trotzdem
  return false;
}

/**
 * Rechnet eine ganze Runde durch.
 * games: nach Reihenfolge sortiert, gelöschte bereits entfernt.
 */
export function computeRound(round, games) {
  const active = activePlayers(round);
  const n = active.length;
  const totals = Object.fromEntries(round.seats.map((p) => [p, 0]));
  let dealerIdx = Math.max(0, active.indexOf(round.firstDealer));
  const queue = []; // [{mode:'bock'|'ramsch', remaining}]
  const rows = [];
  let over = null;

  for (const game of games) {
    if (over) break;
    const dealer = active[dealerIdx % n];
    const playing = n === 4 ? active.filter((p) => p !== dealer) : [...active];
    const mode = round.ramschOnly ? 'ramsch' : queue[0]?.mode || 'normal';
    const deltas = {};
    let value = 0;
    let mult = 1;

    if (game.kind === 'spiel') {
      const g = normalizeSpiel(game);
      value = baseValue(g);
      if (g.kontra) mult *= 2;
      if (g.re) mult *= 2;
      if (g.hirsch) mult *= 2;
      if (mode === 'bock') mult *= 2;
      const pts = value * mult;
      if (g.won) {
        for (const p of playing) if (p !== g.declarer) deltas[p] = pts;
      } else {
        deltas[g.declarer] = pts * 2;
      }
    } else if (game.kind === 'ramsch') {
      const sm = 2 ** (Number(game.schieben) || 0); // jedes Schieben verdoppelt
      if (game.durchmarsch) {
        for (const p of playing) if (p !== game.durchmarsch) deltas[p] = DURCHMARSCH_POINTS * sm;
      } else if (game.loser) {
        deltas[game.loser] = (Number(game.augen) || 0) * (game.jungfrau ? 2 : 1) * sm;
      }
    }

    for (const [p, d] of Object.entries(deltas)) totals[p] = (totals[p] || 0) + d;

    // Eingepasst: es wird ein Ramsch gespielt und derselbe Geber gibt nochmal.
    const sameDealer = !!game.eingepasst;
    // Bock/Ramsch-Warteschlange fortschreiben
    if (queue[0] && !sameDealer) {
      queue[0].remaining -= 1;
      if (queue[0].remaining <= 0) queue.shift();
    }
    // Grand Hand statt Ramsch löst keinen neuen Bock aus.
    const trig = mode !== 'ramsch' && triggersBock(game);
    if (trig) queue.push({ mode: 'bock', remaining: n }, { mode: 'ramsch', remaining: n });

    rows.push({ game, dealer, playing, mode, value, mult, deltas, totals: { ...totals }, triggersBock: trig });
    if (!sameDealer) dealerIdx += 1;

    const maxScore = Math.max(...active.map((p) => totals[p]));
    if (maxScore > round.limit) {
      over = { losers: active.filter((p) => totals[p] === maxScore), gameId: game.id };
    }
  }

  const nextDealer = active[dealerIdx % n];
  const nextPlaying = n === 4 ? active.filter((p) => p !== nextDealer) : [...active];
  // Reihenfolge nach dem Geber: Hören (Vorhand), Sagen (Mittelhand), Weitersagen (Hinterhand)
  const after = [1, 2, 3].map((k) => active[(dealerIdx + k) % n]);
  const roles = { geben: nextDealer, hoeren: after[0], sagen: after[1], weitersagen: n === 4 ? after[2] : nextDealer };
  return {
    rows,
    totals,
    over,
    next: {
      dealer: nextDealer,
      playing: nextPlaying,
      roles,
      mode: round.ramschOnly ? 'ramsch' : queue[0]?.mode || 'normal',
      remaining: round.ramschOnly ? 0 : queue[0]?.remaining || 0,
      queued: queue.map((q) => ({ ...q })),
    },
  };
}

/** Abrechnung am Rundenende: alle zahlen ihren Stand, Verlierer +3 €, Fehlender den Durchschnitt. */
export function settle(round, totals, losers) {
  const active = activePlayers(round);
  // Jungfrau: wer die ganze Runde 0 Punkte hat. Dann zählen die Stände aller anderen (inkl. +300) doppelt.
  const jungfrauen = jungfrauenOf(round, totals);
  const factor = jungfrauen.length ? 2 : 1;
  const pay = {};
  for (const p of active) pay[p] = (totals[p] + (losers.includes(p) ? LOSER_PENALTY : 0)) * factor; // erst +300, dann verdoppeln
  if (round.absent) {
    const avg = active.reduce((s, p) => s + totals[p] * factor, 0) / active.length;
    pay[round.absent] = Math.round(avg);
  }
  return pay;
}

export function jungfrauenOf(round, totals) {
  return activePlayers(round).filter((p) => (totals[p] || 0) === 0);
}

export function euro(cents) {
  return (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

/** Kurzbeschreibung eines Spiels für die Liste. */
export function describe(game) {
  if (game.kind === 'eingepasst') return 'Eingepasst';
  if (game.kind === 'ramsch') {
    const pre = game.eingepasst ? 'Eingepasst, Ramsch' : 'Ramsch';
    const sch = game.schieben ? ` · ${game.schieben}× geschoben` : '';
    if (game.durchmarsch) return `${pre} · Durchmarsch ${game.durchmarsch}${sch}`;
    return `${pre} · ${game.loser} ${game.augen} Augen${game.jungfrau ? ' · Jungfrau' : ''}${sch}`;
  }
  const g = normalizeSpiel(game);
  const parts = [SUITS[g.type].label];
  if (g.type !== 'null') parts.push(`${g.mitOhne === 'ohne' ? 'ohne' : 'mit'} ${g.spitzen}`);
  if (g.hand) parts.push('Hand');
  if (g.schwarzAngesagt) parts.push('Schwarz angesagt');
  else if (g.schneiderAngesagt) parts.push(g.schwarz ? 'Schneider angesagt · Schwarz' : 'Schneider angesagt');
  else if (g.schwarz) parts.push('Schwarz');
  else if (g.schneider) parts.push('Schneider');
  if (g.ouvert) parts.push('Ouvert');
  if (g.hirsch) parts.push('Hirsch');
  else if (g.re) parts.push('Re');
  else if (g.kontra) parts.push('Kontra');
  if (g.manualValue) parts.push(`Wert ${g.manualValue}`);
  return parts.join(' · ');
}

export const LOSS_GAME_CENTS = 50;   // Verlustspiel
/** Verspätung: bis 5 Minuten 1 €, danach jede weitere Minute 1 € extra. */
export const lateCents = (min) => { const m = Math.ceil(Number(min) || 0); return m <= 0 ? 0 : (1 + Math.max(0, m - 5)) * 100; };
export const SCHOTT_CENTS = 1200;    // Shot (Strafe für Fehler)

/** Verlorene eigene Spiele je Spieler (nur Alleinspieler, kein Ramsch/Eingepasst). */
export function lossGamesOf(games) {
  const out = {};
  for (const g of games) if (!g.deleted && g.kind === 'spiel' && !g.won && g.declarer) out[g.declarer] = (out[g.declarer] || 0) + 1;
  return out;
}

/** Beginn der Season: gespeicherter Start oder 1. Januar des laufenden Jahres. */
export function seasonStart(season, now = Date.now()) {
  // Season läuft, bis ihr ein Ende festlegt. Ist das Ende erreicht, beginnt ab dort die neue Season.
  if (season?.endsAt && now >= season.endsAt) return season.endsAt;
  return season?.startedAt || 0;
}
export function seasonHasOpening(season, now = Date.now()) {
  return !(season?.endsAt && now >= season.endsAt);
}

/**
 * Season-Stände je Spieler. rounds: alle Runden; liveLoss: Verlustspiele der laufenden Runde.
 * Rückgabe je Spieler: points (Cent aus Abrechnungen), rounds, lost, lossCount, schottCount, und Beträge.
 */
export function standings({ rounds, schott, season, liveLoss = {}, players = PLAYERS, now = Date.now() }) {
  const start = seasonStart(season, now);
  const o = seasonHasOpening(season, now) ? (season?.opening || {}) : {};
  const st = Object.fromEntries(players.map((p) => [p, {
    player: p, points: o[p]?.points || 0, rounds: 0, lost: 0,
    lossCount: o[p]?.lossCount || 0, schottCount: o[p]?.schott || 0, lateCount: 0, lateCents: 0,
  }]));
  for (const r of rounds) {
    if (r.startedAt < start) continue;
    if (r.status === 'finished') {
      for (const [p, v] of Object.entries(r.payments || {})) if (st[p]) { st[p].points += v; st[p].rounds += 1; }
      for (const p of r.losers || []) if (st[p]) st[p].lost += 1;
    }
    if (r.status !== 'active') for (const [p, n] of Object.entries(r.lossGames || {})) if (st[p]) st[p].lossCount += n;
  }
  for (const [p, n] of Object.entries(liveLoss)) if (st[p]) st[p].lossCount += n;
  for (const s of schott) if (s.status === 'confirmed' && s.createdAt >= start && st[s.player]) {
    if (s.kind === 'late') { st[s.player].lateCount += 1; st[s.player].lateCents += s.cents || lateCents(s.minutes); }
    else st[s.player].schottCount += 1;
  }
  for (const s of Object.values(st)) {
    s.lossCents = s.lossCount * LOSS_GAME_CENTS;
    s.schottCents = s.schottCount * SCHOTT_CENTS;
  }
  return st;
}

/** Zahl wie auf dem Block: 1.234,56 (ohne €). */
export function num(cents) {
  return (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export const BLOCK_ORDER = ['JoJo', 'Joël', 'inho', 'Piede'];

/**
 * WhatsApp-Text nach einer Runde, Spalten wie auf dem Papier-Block.
 * Runde (nur ab Runde 2), Abend, VL des Abends, Stand (Season inkl. Übernahme, ohne VL/Shots).
 */
export function blockReport({ round, rounds, schott = [], season, now = Date.now() }) {
  const upto = rounds.filter((r) => r.status !== 'active' && r.startedAt <= round.startedAt);
  const evening = upto.filter((r) => r.status === 'finished' && round.eveningId && r.eveningId === round.eveningId);
  const st = standings({ rounds: upto, schott, season, now });
  const pay = round.payments || {};
  const vl = Object.fromEntries(Object.entries(round.lossGames || {}).map(([p, n]) => [p, n * LOSS_GAME_CENTS])); // nur diese Runde
  // Schmal halten (27 Zeichen), damit WhatsApp auf dem iPhone nicht umbricht.
  const cols = [['', 5, 'l'], ['Runde', 6], ['VL', 5], ['Stand', 8]];
  const line = (vals) => vals.map((v, i) => (cols[i][2] === 'l' ? String(v).padEnd(cols[i][1]) : String(v).padStart(cols[i][1]))).join(' ').trimEnd();
  const sum = (o) => BLOCK_ORDER.reduce((a, p) => a + (o[p] || 0), 0);
  const stand = Object.fromEntries(BLOCK_ORDER.map((p) => [p, st[p]?.points || 0]));
  const legacy = seasonHasOpening(season, now) ? (season?.legacy || {}) : {};
  const legacySum = Object.values(legacy).reduce((a, b) => a + b, 0); // Summe wie auf Peters Block inkl. Altlasten
  const d = new Date(round.endedAt || round.startedAt);
  const date = d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  const table = [
    line(cols.map((c) => c[0])),
    ...BLOCK_ORDER.map((p) => line([displayName(p), num(pay[p] || 0), vl[p] ? num(vl[p]) : '-', num(stand[p])])),
    '-'.repeat(27),
    line(['Summe', num(sum(pay)), num(sum(vl)), num(sum(stand) + legacySum)]),
  ];
  const tag = {}; for (const r of evening) for (const [p, v] of Object.entries(r.payments || {})) tag[p] = (tag[p] || 0) + v;
  const losers = (round.losers || []).join(' & ');
  return [
    `🃏 *Skat* · ${date}`,
    `*Runde ${round.roundNo || 1}:* ${losers} verliert (bis ${round.limit})${round.jungfrauen?.length ? `, Jungfrau ${round.jungfrauen.join(' & ')}` : ''}`,
    '```' + table.join('\n') + '```',
    ...(evening.length > 1 ? [`Spieltag (${evening.length} Runden): ${BLOCK_ORDER.map((p) => `${displayName(p)} ${num(tag[p] || 0)}`).join(', ')}`] : []),
  ].join('\n');
}

/** Shot-Abstimmung: alle Anwesenden stimmen ab. Der Betroffene hat nur 80 % Stimmgewicht, bei 2:2 zahlt er also. */
export const AFFECTED_WEIGHT = 0.8;
export function schottVotes(d) {
  const v = { ...(d.votes || {}) };
  for (const p of Object.keys(d.confirmations || {})) if (!(p in v)) v[p] = true; // ältere Einträge
  return v;
}
export function schottDecision(voters, votes, affected) {
  if (!voters.length) return 'confirmed';
  const w = (p) => (p === affected ? AFFECTED_WEIGHT : 1);
  const total = voters.reduce((a, p) => a + w(p), 0);
  const yes = voters.filter((p) => votes[p] === true).reduce((a, p) => a + w(p), 0);
  const no = voters.filter((p) => votes[p] === false).reduce((a, p) => a + w(p), 0);
  if (yes * 2 > total + 1e-9) return 'confirmed';
  if (no * 2 > total + 1e-9) return 'rejected';
  if (voters.every((p) => p in votes)) return 'rejected'; // echter Gleichstand (Betroffener nicht dabei): kein Shot
  return 'pending';
}

/** Statistik über Runden (mit games). Je Spieler: mitgespielt, Alleinspiele, gewonnen, Spielwerte, Ramsch, Runden. */
export function playerStats(roundsWithGames, players = PLAYERS) {
  const st = Object.fromEntries(players.map((p) => [p, { player: p, played: 0, declared: 0, won: 0, lost: 0, valueSum: 0, best: 0, bestGame: null,
    types: {}, ramschPlayed: 0, ramschLost: 0, rounds: 0, roundsLost: 0, roundsWon: 0, jungfrau: 0,
    mit: 0, mitSum: 0, ohne: 0, ohneSum: 0, oppPlayed: 0, oppWon: 0, typeValue: {}, ownPts: 0, oppPts: 0, oppValueSum: 0, oppTypes: {}, oppPartner: {}, oppVs: {},
    flags: { hand: [0, 0], schneider: [0, 0], schwarz: [0, 0] } }]));
  for (const r of roundsWithGames) {
    if (r.status === 'aborted') continue;
    const c = computeRound(r, (r.games || []).filter((g) => !g.deleted));
    for (const row of c.rows) {
      const g = row.game;
      for (const p of row.playing) if (st[p]) { st[p].played += 1; if (g.kind === 'ramsch') st[p].ramschPlayed += 1; }
      if (g.kind === 'spiel' && st[g.declarer]) {
        const s = st[g.declarer]; const v = row.value * row.mult;
        s.declared += 1; g.won ? s.won += 1 : s.lost += 1; s.valueSum += v;
        s.types[g.type] = (s.types[g.type] || 0) + 1;
        s.typeValue[g.type] = (s.typeValue[g.type] || 0) + v;
        { const n = normalizeSpiel(g); for (const k of ['hand', 'schneider', 'schwarz']) if (n[k]) { s.flags[k][0] += 1; if (g.won) s.flags[k][1] += 1; } }
        if (g.type !== 'null' && g.spitzen) { if (g.mitOhne === 'ohne') { s.ohne += 1; s.ohneSum += g.spitzen; } else { s.mit += 1; s.mitSum += g.spitzen; } }
        if (g.won && v > s.best) { s.best = v; s.bestGame = g; }
      }
      if (g.kind === 'ramsch' && g.loser && st[g.loser]) st[g.loser].ramschLost += 1;
      if (g.kind === 'spiel') {
        if (st[g.declarer]) st[g.declarer].ownPts += row.deltas[g.declarer] || 0;
        const opp = row.playing.filter((p) => p !== g.declarer);
        const inc = (o, k) => { o[k] ||= [0, 0]; o[k][0] += 1; if (!g.won) o[k][1] += 1; };
        for (const p of opp) if (st[p]) {
          const s = st[p]; s.oppPlayed += 1; if (!g.won) s.oppWon += 1;
          s.oppPts += row.deltas[p] || 0; s.oppValueSum += row.value * row.mult;
          inc(s.oppTypes, g.type); inc(s.oppVs, g.declarer); for (const q of opp) if (q !== p) inc(s.oppPartner, q);
        }
      }
    }
    if (r.status === 'finished') {
      // Runde gewonnen = niedrigster Stand am Rundenende (Fehlender zählt nicht)
      const act = activePlayers(r); const val = (p) => r.totals?.[p] ?? r.payments?.[p] ?? 0;
      const min = Math.min(...act.map(val)); for (const p of act) if (st[p] && val(p) === min) st[p].roundsWon += 1;
    }
    if (r.status === 'finished') for (const p of activePlayers(r)) if (st[p]) {
      st[p].rounds += 1; if ((r.losers || []).includes(p)) st[p].roundsLost += 1; if ((r.jungfrauen || []).includes(p)) st[p].jungfrau += 1;
    }
  }
  for (const s of Object.values(st)) {
    s.winRate = s.declared ? s.won / s.declared : 0;
    s.declareRate = s.played ? s.declared / s.played : 0;
    s.avgValue = s.declared ? s.valueSum / s.declared : 0;
    s.favType = Object.entries(s.types).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }
  return st;
}

/** Gegenspieler-Teams: je Paar, wie viele Spiele gemeinsam gegen den Alleinspieler und wie viele gewonnen (ohne Ramsch). */
export function teamStats(roundsWithGames) {
  const t = {};
  for (const r of roundsWithGames) {
    if (r.status === 'aborted') continue;
    const c = computeRound(r, (r.games || []).filter((g) => !g.deleted));
    for (const row of c.rows) {
      const g = row.game; if (g.kind !== 'spiel') continue;
      const opp = row.playing.filter((p) => p !== g.declarer); if (opp.length !== 2) continue;
      const pair = [...opp].sort((a, b) => PLAYERS.indexOf(a) - PLAYERS.indexOf(b)); const k = pair.join('|');
      t[k] ||= { pair, played: 0, won: 0 }; t[k].played += 1; if (!g.won) t[k].won += 1;
    }
  }
  return Object.values(t).map((x) => ({ ...x, rate: x.played ? x.won / x.played : 0 })).sort((a, b) => b.rate - a.rate || b.played - a.played);
}

/** Farbstufe nach Anteil an der Grenze: 0 dunkelgrün … 4 rot. */
export function heatLevel(score, limit) {
  const q = limit ? score / limit : 0;
  return q < 0.2 ? 0 : q < 0.4 ? 1 : q < 0.6 ? 2 : q < 0.8 ? 3 : 4;
}
