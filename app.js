import {
  PLAYERS, SUITS, limitFor, baseValue, normalizeSpiel, computeRound, settle, euro, describe, activePlayers,
  lossGamesOf, standings, seasonStart, seasonHasOpening, SCHOTT_CENTS, jungfrauenOf, blockReport, schottVotes, schottDecision, playerStats, teamStats, heatLevel, displayText, lateCents, LOSS_GAME_CENTS, BLOCK_ORDER, num,
} from './logic.js?v=85';
import { createStore, RoundActiveError } from './store.js?v=85';
import { RULES, RULES_INTRO } from './rules.js?v=85';
import { abortPasswordHash, kassePasswordHash, shotPasswordHash } from './config.js?v=85';
const APP_VERSION = 85; // mit ./bump.sh hochzählen

// ------------------------------------------------------------------ Hilfen
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const fmtDate = (ts) => new Date(ts).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
const names = (arr) => arr.length <= 1 ? (arr[0] || '') : `${arr.slice(0, -1).join(', ')} & ${arr.at(-1)}`;

// Anzeige-Namen (Inho, Jojo) in allen sichtbaren Texten, Daten-Schlüssel bleiben unverändert
function fixNames(root) {
  if (!root || !root.nodeType) return;
  if (root.nodeType === 3) { const t = displayText(root.data); if (t !== root.data) root.data = t; return; }
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const t = displayText(n.data); if (t !== n.data) n.data = t; }
}
new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') fixNames(m.target); else m.addedNodes.forEach((n) => fixNames(n)); } })
  .observe(document.documentElement, { childList: true, subtree: true, characterData: true });

// Listen: standardmäßig nur die letzten 3, Rest aufklappbar (gilt app-weit)
const cap = (key, items) => (S.exp?.[key] ? items : items.slice(0, 3));
const moreBtn = (key, n, what = 'Einträge') => n > 3 ? `<button class="row" data-action="exp" data-arg="${key}"><span class="main t" style="color:var(--tint)">${S.exp?.[key] ? 'Weniger anzeigen' : `Alle ${n} ${what} anzeigen`}</span></button>` : '';

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2200);
}
function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua))) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Gerät';
}
function identity() {
  let id = localStorage.getItem('skat-device-id');
  if (!id) { id = crypto.randomUUID?.() || String(Math.random()).slice(2); localStorage.setItem('skat-device-id', id); }
  return { name: localStorage.getItem('skat-me') || '', deviceId: id, device: deviceLabel() };
}
const who = () => { const i = identity(); return { by: i.name || 'Unbekannt', deviceId: i.deviceId, device: i.device }; };
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const ROLES = [
  ['geben', '🃏', 'Mischen', 'r-geben'], ['hoeren', '👂', 'Hören', 'r-hoeren'],
  ['sagen', '🗣️', 'Sagen', 'r-sagen'], ['weitersagen', '💬', 'Weitersagen', 'r-weiter'],
];
function rolePills(R, p, short = false) {
  return ROLES.filter(([k]) => R[k] === p).map(([, e, l, c]) => `<span class="rp ${c}">${e}${short ? '' : ` ${l}`}</span>`).join(' ');
}

// ------------------------------------------------------------------ Zustand
const S = { page: 'runde', state: null, round: null, games: [], rounds: [], log: [], calc: null, detail: null, unsub: [],
  schott: [], season: null, evening: null, rank: 'gesamt', incLoss: false, incSchott: false, incLegacy: false, incLate: false, player: null, kasse: {} };
let store;
const liveGames = (games) => games.filter((g) => !g.deleted);

function recalc() {
  S.calc = S.round ? computeRound(S.round, liveGames(S.games)) : null;
  maybeFinishRound();
  render();
}
let finishing = false;
async function maybeFinishRound() {
  const r = S.round; const c = S.calc;
  if (!r || r.status !== 'active' || !c?.over || finishing) return;
  finishing = true;
  try {
    const payments = settle(r, c.totals, c.over.losers);
    const jungfrauen = jungfrauenOf(r, c.totals);
    const ok = await store.endRound(r.id, { status: 'finished', endedAt: Date.now(), losers: c.over.losers, totals: c.totals, payments, jungfrauen, endedBy: who(), lossGames: lossGamesOf(S.games) });
    if (ok) for (const p of jungfrauen) {
      await store.addSchott({ player: p, reason: 'Jungfrau', createdAt: Date.now(), createdBy: who(), roundId: r.id, required: [], confirmations: {}, status: 'confirmed', auto: true });
    }
    await store.log({ ts: Date.now(), roundId: r.id, action: 'round-finished', ...who(), detail: { losers: c.over.losers } });
  } catch (e) { console.error(e); } finally { finishing = false; }
}
function subscribeRound(id) {
  S.unsub.forEach((u) => u()); S.unsub = [];
  S.round = null; S.games = []; S.log = [];
  if (!id) { recalc(); return; }
  S.unsub.push(store.onRound(id, (r) => { S.round = r; recalc(); }));
  S.unsub.push(store.onGames(id, (g) => { S.games = g; recalc(); }));
  S.unsub.push(store.onLog(id, (l) => { S.log = l; }));
}

async function main() {
  try { store = await createStore(); } catch (e) {
    $('#view').innerHTML = `<p class="empty">Keine Verbindung: ${esc(e.message)}</p>`; return;
  }
  let currentId;
  let evId = null; let evUnsub = null;
  // Zurücksetzen: alles vor resetAt wird ausgeblendet (Daten bleiben gespeichert).
  let allRounds = []; let allSchott = [];
  const applyReset = () => {
    const t = S.state?.resetAt || 0;
    S.rounds = allRounds.filter((r) => r.historic || (r.startedAt || 0) >= t);
    S.schott = allSchott.filter((x) => x.historic || (x.createdAt || 0) >= t);
  };
  // Reset-Zeitpunkt liegt zusätzlich in meta/reset, damit ältere App-Versionen ihn nicht überschreiben.
  let resetDocAt = 0; let lastState = null;
  store.onReset((at) => { resetDocAt = at || 0; if (lastState) onStateChange(lastState); });
  store.onState((raw) => { lastState = raw; onStateChange(raw); });
  function onStateChange(raw) {
    const st = { ...raw, resetAt: Math.max(raw.resetAt || 0, resetDocAt) };
    S.state = st; applyReset();
    if (S.round && (S.round.startedAt || 0) < (st.resetAt || 0) && !st.activeRoundId) { currentId = null; subscribeRound(null); }
    if ((st.eveningId || null) !== evId) {
      evId = st.eveningId || null; evUnsub?.(); S.evening = null;
      if (evId) evUnsub = store.onEvening(evId, (e) => { S.evening = e; render(); });
    }
    const keep = S.round && (S.round.startedAt || 0) >= (st.resetAt || 0) ? S.round.id : null;
    const id = st.activeRoundId || keep || null;
    if (id !== currentId) { currentId = id; subscribeRound(id); } else render();
  }
  store.onRounds((rs) => {
    allRounds = rs; applyReset();
    if (!S.state?.activeRoundId && !currentId && S.rounds[0]) { currentId = S.rounds[0].id; subscribeRound(currentId); }
    render();
  });
  store.onSchott((x) => { allSchott = x; applyReset(); render(); });
  store.onSeason((x) => { S.season = x; render(); });
  store.onKasse((x, u) => { S.kasse = x || {}; S.kasseUpdated = u || 0; render(); });
  document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => {
    detailUnsub.forEach((u) => u()); S.page = b.dataset.tab; render(); scrollTo(0, 0);
  }));
  $('#sheet').addEventListener('click', (e) => { if (e.target.dataset.close !== undefined) closeSheet(); });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'rulesSearch') { rulesQuery = e.target.value; $('#rulesBody').innerHTML = rulesBody(rulesQuery); $('#rulesIntro').style.display = rulesQuery ? 'none' : ''; }
  });
  document.addEventListener('change', async (e) => {
    const t = e.target.closest('[data-inc]'); if (t) { S[t.dataset.inc] = t.checked; render(); }
    if (e.target.id === 'seasonEnd') {
      const v = e.target.value; const endsAt = v ? new Date(v + 'T00:00:00').getTime() : null;
      await store.setSeason({ ...(S.season || {}), startedAt: seasonStart(S.season), endsAt, setBy: who() });
      toast(v ? 'Season-Ende gespeichert' : 'Season-Ende entfernt');
    }
  });
  $('#shotBtn').addEventListener('click', openSchottSheet);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]'); if (!a || (!$('#view').contains(a) && !$('#dock').contains(a))) return;
    actions[a.dataset.action]?.(a.dataset.arg);
  });
  checkUpdate(); document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
  if (!identity().name) askIdentity();
  render();
}

// ------------------------------------------------------------------ Seiten
function render() {
  if (!store) return;
  const v = $('#view'); const dock = $('#dock');
  let html = ''; let dockHtml = '';
  const tab = S.page === 'kasse' ? 'kasse' : ['rangliste', 'detail', 'player', 'shotplayer'].includes(S.page) || (S.page === 'spieltag' && S.spieltagFrom === 'rangliste') ? 'rangliste' : ['statistik', 'regeln'].includes(S.page) ? S.page : 'runde';
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  if (S.page === 'rangliste') html = renderRanking();
  else if (S.page === 'statistik') html = renderStats();
  else if (S.page === 'regeln') html = renderRules();
  else if (S.page === 'kasse') html = renderKasse();
  else if (S.page === 'spieltag') html = renderSpieltag();
  else if (S.page === 'detail') html = renderDetail();
  else if (S.page === 'player') html = renderPlayer();
  else if (S.page === 'shotplayer') html = renderShotPlayer();
  else {
    const r = S.round;
    if (r?.status === 'active') { html = renderActive(); dockHtml = `<button class="btn" data-action="add">${S.calc.next.mode === 'ramsch' ? 'Ramsch eintragen' : 'Spiel eintragen'}</button>`; }
    else { html = renderIdle(); dockHtml = `<button class="btn" data-action="start">${S.state?.eveningId ? 'Nächste Runde' : 'Neuer Spieltag'}</button>`; }
  }
  v.innerHTML = renderPendingSchott() + html;
  dock.innerHTML = dockHtml; dock.classList.toggle('hidden', !dockHtml);
}

function demoNote() {
  return store.mode === 'local' ? '<p class="section-f">Demo-Modus: Daten bleiben auf diesem Gerät.</p>' : '';
}

function renderActive() {
  const r = S.round; const c = S.calc; const R = c.next.roles;
  const active = activePlayers(r);
  const roleOf = (p) => rolePills(R, p);
  const order = localStorage.getItem('skat-order') || 'rolle';
  const roleIdx = (p) => { const i = ['geben', 'hoeren', 'sagen', 'weitersagen'].findIndex((k) => R[k] === p); return i < 0 ? 9 : i; };
  const sorted = [...active].sort(order === 'punkte' ? (a, b) => (c.totals[b] || 0) - (c.totals[a] || 0) : (a, b) => roleIdx(a) - roleIdx(b));
  const rows = sorted.map((p) => {
    const score = c.totals[p] || 0; const left = r.limit - score;
    const role = roleOf(p);
    return `<div class="row score compact heat${heatLevel(score, r.limit)}${p === R.geben ? ' dealer' : ''}">
      <div class="main"><span class="t">${esc(p)}</span> ${role}</div>
      <div class="r"><span class="big">${score}</span><span class="left">noch ${left}</span></div>
      <i class="bar" style="width:${Math.min(100, (score / r.limit) * 100)}%"></i>
    </div>`;
  }).join('');
  const absent = r.absent ? `<div class="row score out"><div class="main"><div class="t">${esc(r.absent)}</div><div class="s">fehlt</div></div></div>` : '';
  const phase = c.next.mode !== 'normal'
    ? `<span class="capsule ${c.next.mode}">${r.ramschOnly ? 'Ramsch-Runde' : `${c.next.mode === 'bock' ? 'Bock' : 'Ramsch'} · noch ${c.next.remaining}`}</span>` : '';
  return `
    <div class="head">
      <h1 class="large">Runde${r.roundNo ? ` ${r.roundNo}` : ''}</h1>
      <div class="head-r">
        <div class="sub">bis ${r.limit} · seit ${fmtTime(r.startedAt)}</div>
        <div>${phase}<button class="mini-toggle" data-action="order" data-arg="${order === 'rolle' ? 'punkte' : 'rolle'}">↕ ${order === 'rolle' ? 'Rolle' : 'Punkte'}</button></div>
      </div>
    </div>
    <div class="group">${rows}${absent}</div>
    ${demoNote()}
    ${renderGameList(c, true)}
    ${renderEvening(r.eveningId, true)}
    <div class="section-h">&nbsp;</div>
    <div class="group">
      <button class="row chev" data-action="log"><span class="main t">Änderungen</span></button>
      <button class="row danger" data-action="abort"><span class="main t">Runde abbrechen</span></button>
    </div>`;
}

function renderGameList(c, editable, round = S.round) {
  if (!c.rows.length && !editable) return '';
  const cols = activePlayers(round);
  const head = `<tr><th class="s">S</th>${cols.map((p) => `<th>${esc(p)}</th>`).join('')}<th class="sp">Spiele</th><th class="b">B</th></tr>`;
  const body = c.rows.map((row, i) => {
    const g = row.game;
    let label = '';
    let cls = '';
    if (g.kind === 'spiel') {
      const pts = Object.values(row.deltas)[0] || 0;
      label = `<span class="sym ${g.type}">${SUITS[g.type].symbol}</span> ${pts}`;
      cls = g.won ? '' : 'lost';
    } else if (g.kind === 'ramsch') {
      label = g.durchmarsch ? 'DM 120' : `R ${Object.values(row.deltas)[0] || 0}`;
    } else label = '–';
    const b = row.mode === 'bock' ? 'B' : row.mode === 'ramsch' || g.eingepasst ? 'R' : '';
    const cells = cols.map((p) => {
      const changed = p in row.deltas;
      const dealer = p === row.dealer;
      const isDecl = g.kind === 'spiel' && p === g.declarer;
      return `<td class="${dealer ? 'deal' : ''}${changed ? ' ch' : ''}${isDecl ? ' decl' : ''}">${changed || isDecl || i === 0 ? row.totals[p] : ''}</td>`;
    }).join('');
    const attrs = editable ? ` data-action="edit" data-arg="${esc(g.id)}"` : '';
    return `<tr${attrs}><td class="s">${i + 1}</td>${cells}<td class="sp ${cls}">${label}</td><td class="b">${b}</td></tr>`;
  }).join('');
  // Vorschau auf das nächste Spiel: wer gibt, hört, sagt (ohne Wert)
  let preview = '';
  if (editable && round.status === 'active') {
    const R = c.next.roles;
    const lab = (p) => rolePills(R, p, true);
    const b = c.next.mode === 'bock' ? 'B' : c.next.mode === 'ramsch' ? 'R' : '';
    preview = `<tr class="next" data-action="add"><td class="s">${c.rows.length + 1}</td>${cols.map((p) => `<td class="${p === R.geben ? 'deal' : ''}">${lab(p)}</td>`).join('')}<td class="sp">nächstes</td><td class="b">${b}</td></tr>`;
  }
  return `<div class="section-h">Block</div><div class="block-wrap"><table class="block">${head}${body}${preview}</table></div>
    <p class="section-f">Grau = Geber. Unterstrichen = Alleinspieler. Rot = verloren. ${editable ? 'Zeile antippen zum Ändern.' : ''}</p>`;
}

function renderEvening(eveningId, compact = false) {
  if (!eveningId) return '';
  const rounds = S.rounds.filter((r) => r.eveningId === eveningId && r.status === 'finished').sort((a, b) => a.startedAt - b.startedAt);
  if (!rounds.length) return '';
  const tot = {};
  for (const r of rounds) for (const [p, v] of Object.entries(r.payments || {})) tot[p] = (tot[p] || 0) + v;
  const sum = Object.values(tot).reduce((a, b) => a + b, 0);
  const players = Object.keys(tot).sort((a, b) => tot[a] - tot[b]);
  const perRound = compact ? '' : rounds.map((r) => `<button class="row chev" data-action="detail" data-arg="${esc(r.id)}"><div class="main">
      <div class="t">Runde ${r.roundNo || ''}</div><div class="s">${esc(names(r.losers || []))} verliert${r.jungfrauen?.length ? ` · Jungfrau ${esc(names(r.jungfrauen))}` : ''}</div></div>
      <div class="r">${euro(Object.values(r.payments || {}).reduce((a, b) => a + b, 0))}</div></button>`).join('');
  return `<div class="section-h">Spieltag</div>
    <div class="group"><button class="row chev" data-action="spieltag" data-arg="${esc(eveningId)}"><div class="main"><div class="t"><b>Spieltag ${dayLabel(rounds[0].startedAt)}</b></div><div class="s">${rounds.length} ${rounds.length === 1 ? 'Runde' : 'Runden'} · Tabelle ansehen</div></div></button>${players.map((p) => `<div class="row${compact ? ' tight' : ''}"><span class="main t">${esc(p)}</span><span class="r"><b style="color:var(--label)">${euro(tot[p])}</b></span></div>`).join('')}
      <div class="row${compact ? ' tight' : ''}"><span class="main t">Kasse</span><span class="r"><b style="color:var(--tint)">${euro(sum)}</b></span></div></div>
    ${perRound ? `<div class="section-h">Runden</div><div class="group">${perRound}</div>` : ''}`;
}

function renderIdle() {
  const ev = S.state?.eveningId ? S.evening : null;
  const hdr = ev
    ? `<div class="head"><h1 class="large">Spieltag</h1><div class="head-r"><div class="sub">seit ${fmtTime(ev.startedAt)} · bis ${limitFor(Date.now())}</div></div></div>`
    : `<div class="head"><h1 class="large">Skat</h1><div class="head-r"><div class="sub">Heute bis ${limitFor(Date.now())}</div></div></div>`;
  const days = spieltage();
  const moreR = days.length > 3 ? `<button class="row" data-action="allDaysR"><span class="main t" style="color:var(--tint)">${S.allDaysR ? 'Weniger anzeigen' : `Alle ${days.length} Spieltage anzeigen`}</span></button>` : '';
  const list = (S.allDaysR ? days : days.slice(0, 3)).map((d) => `<button class="row chev${d.rounds[0].historic ? ' hist' : ''}" data-action="spieltag" data-arg="${esc(d.id)}"><div class="main">
      <div class="t">Spieltag ${dayLabel(d.rounds[0].startedAt)}${d.rounds[0].place ? ` · ${esc(d.rounds[0].place)}` : ''}${ev && d.id === ev.id ? ' <span class="tag">läuft</span>' : ''}</div>
      <div class="s">${d.rounds[0].historic ? 'vom Block' : `${d.rounds.length} ${d.rounds.length === 1 ? 'Runde' : 'Runden'}`} · ${euro(d.rounds.reduce((a, r) => a + Object.values(r.payments || {}).reduce((x, y) => x + y, 0), 0))}</div>
    </div></button>`).join('');
  return hdr + demoNote()
    + (list ? `<div class="section-h">Spieltage</div><div class="group">${list}${moreR}</div>` : '<div class="empty"><div class="icon">♣</div><p>Noch kein Spieltag.<br>Gut Blatt!</p></div>')
    + (ev ? `<div class="group" style="margin-top:22px"><button class="row center" data-action="endEvening"><span class="t" style="color:var(--red)">Spieltag beenden</span></button></div>
      <p class="section-f">Danach startet die nächste Runde einen neuen Spieltag.</p>` : '');
}

function renderResult(r) {
  if (r.status === 'aborted') return `<div class="section-h">Letzte Runde</div><div class="group"><div class="row"><div class="main"><div class="t">Abgebrochen</div><div class="s">${fmtDate(r.endedAt)} · ${esc(r.endedBy?.by)}</div></div></div></div>`;
  const pay = r.payments || {}; const losers = r.losers || [];
  const sum = Object.values(pay).reduce((a, b) => a + b, 0);
  return `<div class="section-h">${r.roundNo ? `Runde ${r.roundNo}` : 'Letzte Runde'} · ${fmtDate(r.endedAt)}</div>
    <div class="group">
      <div class="row"><div class="main"><div class="result-h">${esc(names(losers))} verliert</div><div class="s">Grenze ${r.limit}${r.jungfrauen?.length ? ` · Jungfrau: ${esc(names(r.jungfrauen))}, alle anderen zählen doppelt` : ''}</div></div></div>
      ${r.seats.map((p) => `<div class="row${losers.includes(p) ? ' danger' : ''}">
        <div class="main"><div class="t">${esc(p)}</div><div class="s">${p === r.absent ? 'fehlte · Durchschnitt' : (r.jungfrauen || []).includes(p) ? 'Jungfrau · 0 Punkte · 1 Shot' : (r.jungfrauen?.length ? `(${r.totals?.[p] ?? 0}${losers.includes(p) ? ' + 300' : ''}) × 2` : `${r.totals?.[p] ?? 0}${losers.includes(p) ? ' + 300' : ''}`)}</div></div>
        <div class="r"><b style="color:var(--label)">${euro(pay[p] || 0)}</b></div></div>`).join('')}
      <div class="row"><div class="main t">Kasse</div><div class="r"><b style="color:var(--tint)">${euro(sum)}</b></div></div>
    </div>
    <div class="group" style="margin-top:12px"><a class="row center" href="${waLink(r)}"><span class="t" style="color:var(--tint)">An WhatsApp-Gruppe senden</span></a></div>`;
}
function waLink(r) {
  const text = blockReport({ round: r, rounds: S.rounds.some((x) => x.id === r.id) ? S.rounds : [...S.rounds, r], schott: S.schott, season: S.season });
  return 'https://wa.me/?text=' + encodeURIComponent(text);
}

function seasonLabel() {
  // since = echter Season-Beginn (Übernahme vom Papier); startedAt = ab wann die App zählt.
  const st = seasonHasOpening(S.season) && S.season?.since ? S.season.since : seasonStart(S.season); const end = S.season?.endsAt;
  const from = st ? `seit ${new Date(st).toLocaleDateString('de-DE')}` : 'läuft';
  const to = end && Date.now() < end ? ` · endet ${new Date(end).toLocaleDateString('de-DE')}` : '';
  return `Season ${from}${to}`;
}
function currentStandings() {
  const live = S.round?.status === 'active' ? lossGamesOf(S.games) : {};
  return standings({ rounds: S.rounds, schott: S.schott, season: S.season, liveLoss: live });
}
function amountFor(s, mode) {
  if (mode === 'spiele') return s.points;
  if (mode === 'verlust') return s.lossCents;
  if (mode === 'schott') return s.schottCents;
  if (mode === 'spaet') return s.lateCents;
  return s.points + (S.incLoss ? s.lossCents : 0) + (S.incSchott ? s.schottCents : 0) + (S.incLegacy ? legacyOf(s.player) : 0) + (S.incLate ? s.lateCents : 0);
}
function legacy() { return seasonHasOpening(S.season) ? (S.season?.legacy || {}) : {}; }
function legacyOf(p) { return legacy()[p] || 0; }
function renderRanking() {
  const st = currentStandings(); const mode = S.rank;
  const list = Object.values(st).sort((a, b) => amountFor(a, mode) - amountFor(b, mode));
  const detail = (s) => mode === 'verlust' ? `${s.lossCount} ${s.lossCount === 1 ? 'Spiel' : 'Spiele'} verloren`
    : mode === 'schott' ? `${s.schottCount} ${s.schottCount === 1 ? 'Shot' : 'Shots'} · ${shotsPaidOf(s.player)} bezahlt · ${Math.max(0, s.schottCount - shotsPaidOf(s.player))} offen`
    : mode === 'spaet' ? `${s.lateCount || 0}× zu spät`
    : mode === 'spiele' ? ''
    : '';
  const rows = list.map((s, i) => mode === 'spaet' ? `<div class="row"><span class="rank">${i + 1}</span>
      <div class="main"><div class="t">${esc(s.player)}</div><div class="s">${detail(s)}</div></div>
      <div class="r"><b style="color:var(--label)">${euro(amountFor(s, mode))}</b></div></div>` : `<button class="row chev" data-action="${mode === 'schott' ? 'shotPlayer' : 'player'}" data-arg="${esc(s.player)}">
      <span class="rank">${i + 1}</span>
      <div class="main"><div class="t">${esc(s.player)}</div>${detail(s) ? `<div class="s">${detail(s)}</div>` : ''}</div>
      <div class="r"><b style="color:var(--label)">${euro(amountFor(s, mode))}</b></div></button>`).join('');
  const unassigned = 0;
  const sum = list.reduce((a, s) => a + amountFor(s, mode), 0) + unassigned;
  const toggles = mode === 'gesamt' ? `<div class="group" style="margin-top:12px">
      <label class="row"><span class="main t">Verlustspiele einrechnen</span><span class="switch"><input type="checkbox" data-inc="incLoss" ${S.incLoss ? 'checked' : ''}><i></i></span></label>
      <label class="row"><span class="main t">Shots einrechnen</span><span class="switch"><input type="checkbox" data-inc="incSchott" ${S.incSchott ? 'checked' : ''}><i></i></span></label>
      <label class="row"><span class="main t">Verspätungen einrechnen</span><span class="switch"><input type="checkbox" data-inc="incLate" ${S.incLate ? 'checked' : ''}><i></i></span></label>
      ${Object.keys(legacy()).length ? `<label class="row"><span class="main t">Altlasten einrechnen</span><span class="switch"><input type="checkbox" data-inc="incLegacy" ${S.incLegacy ? 'checked' : ''}><i></i></span></label>` : ''}
    </div>` : '';
  const paidShots = kasseEntries().filter((e) => e.type === 'shot');
  const days = spieltage();
  const more = days.length > 3 ? `<button class="row" data-action="allDays"><span class="main t" style="color:var(--tint)">${S.allDays ? 'Weniger anzeigen' : `Alle ${days.length} Spieltage anzeigen`}</span></button>` : '';
  const rounds = (S.allDays ? days : days.slice(0, 3)).map((d) => `
    <button class="row chev${d.rounds[0].historic ? ' hist' : ''}" data-action="spieltag" data-arg="${esc(d.id)}"><div class="main">
      <div class="t">Spieltag ${dayLabel(d.rounds[0].startedAt)}${d.rounds[0].place ? ` · ${esc(d.rounds[0].place)}` : ''}</div>
      <div class="s">${d.rounds[0].historic ? 'vom Block' : `${d.rounds.length} ${d.rounds.length === 1 ? 'Runde' : 'Runden'}`} · ${euro(d.rounds.reduce((a, r) => a + Object.values(r.payments || {}).reduce((x, y) => x + y, 0), 0))}</div>
    </div></button>`).join('');
  return `<div class="navbar"></div>
    <h1 class="large">Rangliste</h1><p class="sub">${seasonLabel()} · wenig zahlen ist gut</p>
    ${seg('rank', [['gesamt', 'Gesamt'], ['spiele', 'Spiele'], ['verlust', 'Verlust'], ['schott', 'Shots'], ['spaet', 'Zu spät']], mode).replaceAll('type="button"', 'type="button" data-action="rank"').replace(/data-v="(\w+)"/g, 'data-v="$1" data-arg="$1"')}
    ${toggles}
    <div class="section-h">&nbsp;</div>
    <div class="group">${rows}${unassigned ? `<div class="row"><span class="main t">Übernahme</span><span class="r">${euro(unassigned)}</span></div>` : ''}<div class="row"><span class="main t">Summe</span><span class="r"><b style="color:var(--tint)">${euro(sum)}</b></span></div></div>
    ${mode === 'spaet' ? lateHtml() : ''}
    ${rounds && (mode === 'spiele' || mode === 'verlust') ? `<div class="section-h">Spieltage</div><div class="group">${rounds}${more}</div>` : ''}
    ${mode === 'schott' ? `<div class="group" style="margin-top:22px"><button class="row center" data-action="shotPay"><span class="t">🥃 Shot bezahlt</span></button><button class="row center" data-action="shotConv"><span class="t">📒 Offene Shots in Altlasten umwandeln</span></button></div>
      <p class="section-f">Eintragen nur mit Shot-Passwort.</p>
      <div class="section-h">Bezahlte Shots</div><div class="group">${paidShots.slice(0, S.allPaid ? undefined : 3).map((e) => `<div class="row${e.storno ? ' struck' : ''}"><div class="main">
        <div class="t">${esc(e.player)} · ${e.count} ${e.count === 1 ? 'Shot' : 'Shots'}${e.how === 'altlast' ? ' · in Altlasten' : ''}</div><div class="s">${fmtDate(e.ts)} ${fmtTime(e.ts)} · eingetragen von ${esc(e.by?.by || '?')}${e.storno ? ' · storniert' : ''}</div></div>
        <div class="r">${euro(e.cents || 0)}</div></div>`).join('') || '<div class="row"><span class="main s">Noch keine</span></div>'}${paidShots.length > 3 ? `<button class="row" data-action="allPaid"><span class="main t" style="color:var(--tint)">${S.allPaid ? 'Weniger anzeigen' : `Alle ${paidShots.length} anzeigen`}</span></button>` : ''}</div>` : ''}
    ${mode !== 'gesamt' ? '' : `<div class="section-h">Season</div>
    <div class="group"><label class="row setting"><span class="t">Season endet am</span>
      <input class="field date" type="date" id="seasonEnd" value="${S.season?.endsAt && Date.now() < S.season.endsAt ? new Date(S.season.endsAt).toISOString().slice(0, 10) : ''}"></label></div>
    <p class="section-f">Bis ihr ein Datum wählt, zählt alles weiter. Ab dem Datum beginnt automatisch eine neue Season bei 0.</p>`}
    ${mode !== 'schott' ? '' : `<div class="section-h">Dieses Gerät</div>
    <div class="group"><button class="row chev" data-action="me"><span class="main t">Ich bin</span><span class="r">${esc(identity().name || 'nicht gewählt')}</span></button></div>`}`;
}

function renderPlayer() {
  const p = S.player; const s = currentStandings()[p]; const start = seasonStart(S.season);
  const rounds = S.rounds.filter((r) => r.startedAt >= start && r.status === 'finished' && r.seats.includes(p));
  const rows = cap('pr', rounds).map((r) => {
    const lost = (r.losers || []).includes(p); const lg = r.lossGames?.[p] || 0;
    return `<button class="row chev" ${r.historic ? `data-action="spieltag" data-arg="${esc(r.eveningId)}"` : `data-action="detail" data-arg="${esc(r.id)}"`}><div class="main">
      <div class="t">${fmtDate(r.startedAt)}${lost ? ' <span class="tag lost">verloren</span>' : ''}</div>
      <div class="s">${r.historic ? `Spieltag vom Block${r.place ? ` · ${esc(r.place)}` : ''}` : p === r.absent ? 'fehlte · Durchschnitt' : `Stand ${r.totals?.[p] ?? 0} von ${r.limit}`}${lg ? ` · ${lg} Verlustspiel${lg === 1 ? '' : 'e'}` : ''}</div>
    </div><div class="r"><b style="color:${lost ? 'var(--red)' : 'var(--label)'}">${euro(r.payments?.[p] || 0)}</b></div></button>`;
  }).join('');
  const schAll = S.schott.filter((x) => x.player === p && x.createdAt >= start && x.status !== 'rejected').sort((a, b) => b.createdAt - a.createdAt);
  const sch = cap('ps', schAll).map((x) => `<div class="row"><div class="main">
      <div class="t">${x.kind === 'late' ? `Verspätung ${x.minutes} Min.` : esc(x.reason || 'Shot')}</div><div class="s">${fmtDate(x.createdAt)} · ${x.status === 'confirmed' ? 'bestätigt' : 'wartet auf Bestätigung'}</div></div>
      <div class="r">${euro(x.kind === 'late' ? x.cents || 0 : SCHOTT_CENTS)}</div></div>`).join('');
  const op = S.season?.opening?.[p];
  return `<div class="navbar"><button class="navbtn" data-action="history">‹ Rangliste</button></div>
    <h1 class="large">${esc(p)}</h1><p class="sub">${seasonLabel()}</p>
    <div class="group">
      <div class="row"><span class="main t">Spiele</span><span class="r">${euro(s.points)}</span></div>
      <div class="row"><span class="main t">Verlustspiele</span><span class="r">${s.lossCount} · ${euro(s.lossCents)}</span></div>
      <div class="row"><span class="main t">Shots</span><span class="r">${s.schottCount} · ${euro(s.schottCents)}</span></div>
      ${s.lateCount ? `<div class="row"><span class="main t">Verspätungen</span><span class="r">${s.lateCount} · ${euro(s.lateCents)}</span></div>` : ''}
      <div class="row"><span class="main t"><b>Gesamt</b></span><span class="r"><b style="color:var(--label)">${euro(s.points + s.lossCents + s.schottCents + s.lateCents)}</b></span></div>
    </div>
    ${op ? `<p class="section-f">Enthält Startstand der Season: ${euro(op.points || 0)}, ${op.lossCount || 0} Verlustspiele, ${op.schott || 0} Shots.</p>` : ''}
    <div class="section-h">Spielverlauf</div>
    <div class="group">${rows || '<div class="row"><span class="main s">Noch keine Runde in dieser Season</span></div>'}${moreBtn('pr', rounds.length)}</div>
    ${sch ? `<div class="section-h">Shots & Verspätungen</div><div class="group">${sch}${moreBtn('ps', schAll.length)}</div>` : ''}`;
}

/** Liste aller Verspätungen der Season, neueste zuerst. */
function lateHtml() {
  const start = seasonStart(S.season);
  const xs = S.schott.filter((x) => x.kind === 'late' && (x.createdAt || 0) >= start && x.status !== 'rejected').sort((a, b) => b.createdAt - a.createdAt);
  return `<div class="section-h">Verspätungen</div><div class="group">${cap('late', xs).map((x) => `<div class="row"><div class="main">
      <div class="t">${esc(x.player)} · ${x.minutes} Min.</div><div class="s">${fmtDate(x.createdAt)} ${new Date(x.createdAt).getFullYear()}</div></div>
      <div class="r">${euro(x.cents || 0)}</div></div>`).join('') || '<div class="row"><span class="main s">Noch keine</span></div>'}${moreBtn('late', xs.length)}</div>`;
}

/** Shot-Verlauf eines Spielers: neue Shots und bezahlte Shots mit Datum. */
function renderShotPlayer() {
  const p = S.player; const s = currentStandings()[p]; const start = seasonStart(S.season);
  const paid = shotsPaidOf(p); const op = S.season?.opening?.[p]?.schott || 0;
  const ev = [
    ...S.schott.filter((x) => x.player === p && x.kind !== 'late' && (x.createdAt || 0) >= start && x.status !== 'rejected')
      .map((x) => ({ ts: x.createdAt, html: `<div class="t">🥃 Shot${x.reason ? ` · ${esc(x.reason)}` : ''}</div><div class="s">${fmtDate(x.createdAt)} ${new Date(x.createdAt).getFullYear()} · ${x.status === 'confirmed' ? 'bestätigt' : 'wartet auf Bestätigung'}</div>`, r: `+${euro(SCHOTT_CENTS)}`, cls: '' })),
    ...kasseEntries().filter((e) => e.type === 'shot' && e.player === p)
      .map((e) => ({ ts: e.ts, html: `<div class="t">${e.how === 'altlast' ? '📒' : '✓'} ${e.count} ${e.count === 1 ? 'Shot' : 'Shots'} ${e.how === 'altlast' ? 'in Altlasten umgewandelt' : 'bezahlt'}</div><div class="s">${fmtDate(e.ts)} ${new Date(e.ts).getFullYear()}${e.storno ? ' · storniert' : ''}</div>`, r: `−${euro(e.cents || 0)}`, cls: e.storno ? ' struck' : ' paid' })),
  ].sort((a, b) => b.ts - a.ts);
  const rows = cap('sh', ev).map((x) => `<div class="row${x.cls}"><div class="main">${x.html}</div><div class="r">${x.r}</div></div>`).join('')
    + (op && (S.exp?.sh || ev.length < 3) ? `<div class="row"><div class="main"><div class="t">🥃 ${op} ${op === 1 ? 'Shot' : 'Shots'} ohne Datum</div><div class="s">aus dem Chat, vor dem 24.01.2026</div></div><div class="r">+${euro(op * SCHOTT_CENTS)}</div></div>` : '');
  return `<div class="navbar"><button class="navbtn" data-action="history">‹ Rangliste</button></div>
    <h1 class="large">${esc(p)}</h1><p class="sub">Shots · ${seasonLabel()}</p>
    <div class="group">
      <div class="row"><span class="main t">Shots</span><span class="r">${s.schottCount} · ${euro(s.schottCents)}</span></div>
      <div class="row"><span class="main t">Bezahlt / umgewandelt</span><span class="r">${paid}</span></div>
      <div class="row"><span class="main t"><b>Offen</b></span><span class="r"><b style="color:var(--label)">${Math.max(0, s.schottCount - paid)}</b></span></div>
    </div>
    <div class="section-h">Verlauf</div>
    <div class="group">${rows || '<div class="row"><span class="main s">Noch keine Shots</span></div>'}${moreBtn('sh', ev.length + (op ? 1 : 0))}</div>`;
}

/** Anwesende: laufende Runde, sonst letzte Runde des offenen Abends, sonst alle vier. */
function presentPlayers() {
  if (S.round?.status === 'active') return activePlayers(S.round);
  const evId = S.state?.eveningId;
  const last = evId && S.rounds.filter((r) => r.eveningId === evId && r.seats).sort((a, b) => b.startedAt - a.startedAt)[0];
  return last ? activePlayers(last) : PLAYERS;
}

function renderPendingSchott() {
  const me = identity().name;
  const pend = S.schott.filter((x) => x.status === 'pending');
  if (!pend.length) return '';
  return pend.map((x, i) => {
    const v = schottVotes(x);
    const open = x.required.filter((p) => !(p in v));
    const mine = open.includes(me);
    const yes = x.required.filter((p) => v[p] === true).length; const no = x.required.filter((p) => v[p] === false).length;
    return `<div class="group alert" style="margin-top:${i ? 8 : 40}px"><div class="row"><div class="main">
        <div class="t"><b>${x.kind === 'late' ? 'Verspätung' : 'Shot'} für ${esc(x.player)}</b></div>
        <div class="s">${x.kind === 'late' ? `${x.minutes} Min. · ${euro(x.cents || 0)}` : esc(x.reason || 'ohne Grund')} · von ${esc(x.createdBy?.by || '?')}</div>
        <div class="s">${yes} dafür · ${no} dagegen · ${mine ? 'Deine Stimme fehlt' : `wartet auf ${esc(names(open))}`}</div>
      </div></div>
      ${mine ? `<div class="row vote"><button class="navbtn" style="color:var(--red)" data-action="vote" data-arg="${esc(x.id)}|0">Dagegen</button>
        <button class="navbtn bold" data-action="vote" data-arg="${esc(x.id)}|1">Dafür</button></div>` : ''}
    </div>`;
  }).join('');
}

function openSchottSheet() {
  const me = identity().name;
  if (!PLAYERS.includes(me)) { toast('Wähle zuerst unter „Ich bin“ deinen Namen'); return; }
  const f = { player: '', reason: '', kind: 'shot', minutes: '' };
  f.onSeg = (k, v) => { f[k] = v; };
  const draw = () => {
    const required = presentPlayers();
    const late = f.kind === 'late';
    const ok = f.player && (!late || Number(f.minutes) > 0);
    const head = `${nav(late ? 'Verspätung' : 'Shot', `<button class="navbtn bold" id="go" ${ok ? '' : 'disabled'}>Eintragen</button>`)}
      ${seg('kind', [['shot', '🥃 Shot'], ['late', '⏰ Verspätung']], f.kind)}
      <div class="lbl">${late ? 'Wer kam zu spät?' : 'Für wen?'}</div>${seg('player', PLAYERS.map((p) => [p, esc(p)]), f.player, 'big')}`;
    if (late) {
      openSheet(`${head}
        <div class="group" style="margin-top:16px"><label class="row"><span class="main t">Minuten</span><input class="field" id="minutes" type="number" inputmode="numeric" placeholder="0" value="${esc(f.minutes)}"></label>
        <div class="row"><span class="main t">Betrag</span><span class="r" id="lateAmt">${euro(lateCents(f.minutes))}</span></div></div>
        <p class="section-f">Bis 5 Minuten 1 €, danach jede weitere Minute 1 € extra. Zählt sofort, ohne Abstimmung.</p>`, (root) => {
        bindCommon(root, f, draw);
        const mi = $('#minutes', root);
        mi.addEventListener('input', () => { f.minutes = mi.value; $('#lateAmt', root).textContent = euro(lateCents(f.minutes)); $('#go', root).disabled = !(f.player && Number(f.minutes) > 0); });
        $('#go', root).addEventListener('click', async () => {
          const minutes = Math.round(Number(f.minutes));
          await store.addSchott({ kind: 'late', player: f.player, minutes, cents: lateCents(minutes), reason: `Verspätung ${minutes} Min.`, createdAt: Date.now(), createdBy: who(),
            roundId: S.round?.id || null, required: [], votes: {}, confirmations: {}, status: 'confirmed' });
          closeSheet(); toast('Verspätung eingetragen');
        });
      });
      return;
    }
    openSheet(`${head}
      <div class="lbl">Grund</div>
      ${seg('reason', [['Karte auf dem Boden', 'Karte am Boden'], ['Verworfen', 'Verworfen'], ['Vergeben', 'Vergeben']], f.reason)}
      <div class="group" style="margin-top:8px"><label class="row"><input class="field" style="text-align:left" id="reason" placeholder="oder anderer Grund" value="${['Karte auf dem Boden', 'Verworfen', 'Vergeben'].includes(f.reason) ? '' : esc(f.reason)}"></label></div>
      <p class="section-f">Abstimmen dürfen alle Anwesenden (${esc(names(required))}). Die Mehrheit entscheidet, die Stimme des Betroffenen zählt nur 80 %. Bei 2:2 zahlt er also. Deine Stimme zählt automatisch als „dafür“. Ein Shot kostet ${euro(SCHOTT_CENTS)}.</p>`, (root) => {
      bindCommon(root, f, draw);
      $('#reason', root).addEventListener('input', (e) => { f.reason = e.target.value; root.querySelectorAll('[data-seg=reason] button').forEach((b) => b.classList.remove('on')); });
      $('#go', root).addEventListener('click', async () => {
        f.reason = (f.reason || '').trim();
        const votes = required.includes(me) ? { [me]: true } : {};
        const status = schottDecision(required, votes, f.player);
        await store.addSchott({ player: f.player, reason: f.reason, createdAt: Date.now(), createdBy: who(), roundId: S.round?.id || null,
          required, votes, confirmations: {}, status });
        closeSheet(); toast('Shot eingetragen, wartet auf Bestätigung');
      });
    });
  };
  draw();
}

function renderDetail() {
  const d = S.detail;
  if (!d?.round) return '<div class="navbar"><button class="navbtn" data-action="history">‹ Rangliste</button></div>';
  const c = computeRound(d.round, liveGames(d.games));
  return `<div class="navbar"><button class="navbtn" data-action="history">‹ Rangliste</button></div>
    <h1 class="large">${fmtDate(d.round.startedAt)}</h1><p class="sub">bis ${d.round.limit} · ${fmtTime(d.round.startedAt)}–${d.round.endedAt ? fmtTime(d.round.endedAt) : ''}</p>
    ${renderResult(d.round)}${renderGameList(c, false, d.round)}`;
}

let detailUnsub = [];
// --- Spieltage: Runden gruppiert nach Spieltag
const dayLabel = (ts) => new Date(ts).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
function spieltage() {
  const start = seasonStart(S.season); const by = {};
  for (const r of S.rounds) {
    if (r.status !== 'finished' || r.startedAt < start) continue;
    const id = r.eveningId || 'd' + dayLabel(r.startedAt);
    (by[id] ||= { id, rounds: [] }).rounds.push(r);
  }
  return Object.values(by).map((d) => ({ ...d, rounds: d.rounds.sort((a, b) => a.startedAt - b.startedAt) })).sort((a, b) => b.rounds[0].startedAt - a.rounds[0].startedAt);
}
function renderSpieltag() {
  const d = spieltage().find((x) => x.id === S.spieltag);
  const back = `<div class="navbar"><button class="navbtn" data-action="spieltagBack">‹ Zurück</button></div>`;
  if (!d) return back + '<p class="sub">Spieltag nicht gefunden.</p>';
  const ids = new Set(d.rounds.map((r) => r.id));
  const from = d.rounds[0].startedAt - 6 * 3600e3; const to = (d.rounds.at(-1).endedAt || Date.now()) + 6 * 3600e3;
  const inDay = (x) => x.status === 'confirmed' && (ids.has(x.roundId) || (!x.roundId && x.createdAt >= from && x.createdAt <= to));
  const players = BLOCK_ORDER;
  const cum = Object.fromEntries(players.map((p) => [p, []]));
  for (const p of players) { let t = 0; for (const r of d.rounds) { t += r.payments?.[p] || 0; cum[p].push(t); } }
  const vl = (p) => d.rounds.reduce((a, r) => a + (r.lossGames?.[p] || 0), 0) * LOSS_GAME_CENTS;
  const late = (p) => S.schott.filter((x) => x.kind === 'late' && x.player === p && inDay(x)).reduce((a, x) => a + (x.cents || 0), 0);
  const shots = (p) => S.schott.filter((x) => x.kind !== 'late' && x.player === p && inDay(x)).length * SCHOTT_CENTS;
  const total = (p) => (cum[p].at(-1) || 0) + vl(p) + late(p) + shots(p);
  const n = (c) => (c ? num(c) : '–');
  const col = (f) => players.reduce((a, p) => a + f(p), 0);
  const head = `<tr><th></th><th>Runden</th><th>VL</th><th>Versp.</th><th>Shots</th><th><b>Gesamt</b></th></tr>`;
  const rows = players.map((p) => `<tr><td class="nm">${esc(p)}</td><td>${n(cum[p].at(-1) || 0)}</td><td>${n(vl(p))}</td><td>${n(late(p))}</td><td>${n(shots(p))}</td><td><b>${num(total(p))}</b></td></tr>`).join('');
  const sum = `<tr class="sum"><td class="nm">Summe</td><td>${num(col((p) => cum[p].at(-1) || 0))}</td><td>${n(col(vl))}</td><td>${n(col(late))}</td><td>${n(col(shots))}</td><td><b>${num(col(total))}</b></td></tr>`;
  const hist = d.rounds.every((r) => r.historic);
  const list = hist ? '' : cap('sr', [...d.rounds].reverse()).map((r) => `<button class="row chev" data-action="detail" data-arg="${esc(r.id)}"><div class="main">
      <div class="t">Runde ${r.roundNo || ''}</div><div class="s">${esc(names(r.losers || []))} verliert</div></div>
      <div class="r">${euro(Object.values(r.payments || {}).reduce((a, b) => a + b, 0))}</div></button>`).join('');
  return `${back}<h1 class="large">Spieltag</h1><p class="sub">${dayLabel(d.rounds[0].startedAt)}${d.rounds[0].place ? ` · ${esc(d.rounds[0].place)}` : ''} · ${hist ? 'vom Papier-Block übernommen' : `${d.rounds.length} ${d.rounds.length === 1 ? 'Runde' : 'Runden'}`}</p>
    <div class="block-wrap"><table class="block day">${head}${rows}${sum}</table></div>
    <p class="section-f">Runden = Summe aller Runden des Tages in €. VL = Verlustspiele, Versp. = Verspätungen, Shots = bestätigte Shots des Tages.</p>
    ${list ? `<div class="section-h">Runden</div><div class="group">${list}${moreBtn('sr', d.rounds.length, 'Runden')}</div>` : ''}`;
}
// --- Kasse (Piede): Zahlungen, bezahlte Shots. Eintragen nur mit Kassen-Passwort.
// Entsperrung gilt nur bis zum nächsten App-Start (nur im Speicher, nicht gespeichert).
const UNLOCK = {}; localStorage.removeItem('skat-kasse'); localStorage.removeItem('skat-shot');
const kasseOk = () => UNLOCK['skat-kasse'] === kassePasswordHash;
function kasseEntries() {
  const start = seasonStart(S.season);
  return Object.entries(S.kasse || {}).map(([id, e]) => ({ id, ...e })).filter((e) => (e.ts || 0) >= start).sort((a, b) => b.ts - a.ts);
}
function kasseSummary() {
  // Offen = Gesamtbetrag der Season (Spiele + Verlustspiele + Verspätungen + Altlasten, ohne Shots – die laufen über „Shot bezahlt“) minus Zahlungen.
  const st = currentStandings(); const es = kasseEntries().filter((e) => !e.storno && e.type === 'zahlung');
  return Object.fromEntries(PLAYERS.map((p) => {
    const s = st[p]; const conv = kasseEntries().filter((e) => !e.storno && e.type === 'shot' && e.how === 'altlast' && e.player === p).reduce((a, e) => a + (e.cents || 0), 0);
    const total = s.points + s.lossCents + s.lateCents + legacyOf(p) + conv;
    const paid = es.filter((e) => e.player === p).reduce((a, e) => a + (e.cents || 0), 0);
    return [p, { total, paid, open: total - paid }];
  }));
}
function renderKasse() {
  const sum = kasseSummary(); const ok = kasseOk();
  // Verlauf: Zahlungen, bar bezahlte Shots und gesetzte Kassenstände
  const es = kasseEntries().filter((e) => e.type === 'zahlung' || e.type === 'stand' || (e.type === 'shot' && e.how === 'kasse'));
  const base = kasseEntries().find((e) => e.type === 'stand' && !e.storno);
  const inflow = es.filter((e) => !e.storno && e.type !== 'stand' && (!base || e.ts > base.ts)).reduce((a, e) => a + (e.cents || 0), 0);
  const stand = { cents: (base?.cents || 0) + inflow, ts: base?.ts, by: base?.by, set: !!base || inflow > 0 };
  const totalPaid = Object.values(sum).reduce((a, s) => a + s.paid, 0);
  const totalAll = Object.values(sum).reduce((a, s) => a + s.total, 0); const totalOpen = Object.values(sum).reduce((a, s) => a + Math.max(0, s.open), 0);
  const rows = [...PLAYERS].sort((a, b) => sum[b].open - sum[a].open).map((p) => { const s = sum[p]; return `<div class="row"><div class="main"><div class="t">${esc(p)}</div>
      <div class="s">Gesamt ${euro(s.total)} · bezahlt ${euro(s.paid)}</div></div>
      <div class="r"><b style="color:${s.open > 0 ? 'var(--red)' : 'var(--tint)'}">${euro(s.open)}</b></div></div>`; }).join('');
  const list = cap('kasse', es).map((e) => `<div class="row${e.storno ? ' struck' : ''}"><div class="main">
      <div class="t">${e.type === 'stand' ? '🧾 Kassenstand gesetzt' : `${esc(e.player)}${e.type === 'shot' ? ` · ${e.count} ${e.count === 1 ? 'Shot' : 'Shots'}` : ''}`}</div>
      <div class="s">${fmtDate(e.ts)} ${fmtTime(e.ts)} · ${esc(e.by?.by || '?')}${e.note ? ` · ${esc(e.note)}` : ''}${e.storno ? ' · storniert' : ''}</div></div>
      <div class="r">${e.type === 'stand' ? '= ' : '+'}${euro(e.cents || 0)}</div>
      ${ok && !e.storno ? `<button class="navbtn" style="color:var(--red);margin-left:10px" data-action="kasseStorno" data-arg="${esc(e.id)}">Storno</button>` : ''}</div>`).join('');
  return `<div class="navbar"></div>
    <h1 class="large">Kasse</h1><p class="sub">${seasonLabel()}</p>
    <div class="group">
      <button class="row chev" data-action="kasseStand"><div class="main"><div class="t">Kassenstand</div>${S.kasseUpdated ? `<div class="s">Letzte Aktualisierung ${new Date(S.kasseUpdated).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${fmtTime(S.kasseUpdated)}</div>` : ''}</div><span class="r">${euro(stand?.cents || 0)}</span></button>
      <div class="row"><span class="main t">Offen <span class="s">ohne Shots</span></span><span class="r">${euro(totalOpen)}</span></div>
      <div class="row"><span class="main t"><b>Summe</b> <span class="s">Kasse + offen</span></span><span class="r"><b style="color:var(--label)">${euro((stand?.cents || 0) + totalOpen)}</b></span></div>
      <div class="row"><span class="main t">Gesamtbetrag <span class="s">ohne Shots</span></span><span class="r">${euro(totalAll)}</span></div>
      ${(() => { const d = (stand?.cents || 0) + totalOpen - totalAll; return `<div class="row"><div class="main"><div class="t">Differenz</div></div><span class="r"><b style="color:${d < 0 ? 'var(--red)' : 'var(--label2)'}">${d > 0 ? '+' : ''}${euro(d)}</b></span></div>`; })()}
    </div>
    <div class="section-h">Offen</div><div class="group">${rows}</div>
    <div class="group" style="margin-top:16px"><button class="row center" data-action="kassePay"><span class="t">💶 Zahlung eintragen</span></button></div>
    ${ok ? '' : '<p class="section-f">Fragt nach dem Kassen-Passwort.</p>'}
    <div class="section-h">Verlauf</div><div class="group">${list || '<div class="row"><span class="main s">Noch keine Einträge</span></div>'}${moreBtn('kasse', es.length)}</div>`;
}
function shotsPaidOf(p) { return kasseEntries().filter((e) => !e.storno && e.player === p && e.type === 'shot').reduce((a, e) => a + (e.count || 0), 0); }
function openShotPay(conv = false) {
  const st = currentStandings();
  const f = { player: '', count: 1 };
  f.onSeg = (k, v) => { f[k] = v; };
  const unlocked = () => UNLOCK['skat-shot'] === shotPasswordHash || kasseOk();
  const draw = () => {
    const open = (p) => Math.max(0, st[p].schottCount - shotsPaidOf(p));
    openSheet(`${nav(conv ? 'Zu Altlasten' : 'Shot bezahlt', `<button class="navbtn bold" id="go" ${f.player ? '' : 'disabled'}>Speichern</button>`)}
      <div class="lbl">Wer?</div>${seg('player', PLAYERS.map((p) => [p, `${esc(p)} (${open(p)})`]), f.player, 'big')}
      <div class="group" style="margin-top:16px"><div class="row"><span class="main t">Anzahl Shots</span>
        <div class="stepper"><button data-cnt="-1">−</button><b>${f.count}</b><button data-cnt="1">+</button></div></div>
        <div class="row"><span class="main t">Betrag</span><span class="r">${euro(f.count * SCHOTT_CENTS)}</span></div></div>
      <p class="section-f">In Klammern: offene Shots. ${conv ? 'Die Shots gelten dann als erledigt, der Betrag kommt in der Kasse zu den Altlasten.' : 'Der Betrag wird in der Kasse als bezahlt verbucht.'}</p>`, (root) => {
      bindCommon(root, f, draw);
      root.querySelectorAll('[data-cnt]').forEach((b) => b.addEventListener('click', () => { f.count = Math.max(1, f.count + Number(b.dataset.cnt)); draw(); }));
      $('#go', root).addEventListener('click', async () => {
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await store.addKasse(id, { type: 'shot', player: f.player, count: f.count, how: conv ? 'altlast' : 'kasse', cents: f.count * SCHOTT_CENTS, ts: Date.now(), by: who() });
        closeSheet(); toast(`${f.count} ${f.count === 1 ? 'Shot' : 'Shots'} ${conv ? 'in Altlasten umgewandelt' : 'bezahlt'}`);
      });
    });
  };
  draw();
}
function shotOk() { return UNLOCK['skat-shot'] === shotPasswordHash || kasseOk(); }
/** Passwort direkt beim Antippen abfragen, danach gleich weiter zum Formular. */
function openUnlock(kind, then) {
  const shot = kind === 'shot';
  openSheet(`${nav(shot ? 'Shot-Passwort' : 'Kassen-Passwort', '<button class="navbtn bold" id="go">Weiter</button>')}
    <div class="group"><label class="row"><input class="field" style="text-align:left" type="password" id="pw" placeholder="Passwort" autocomplete="off"></label></div>
    <p class="section-f">Gilt bis die App neu gestartet wird.</p>`, (root) => {
    root.querySelector('[data-close]').addEventListener('click', closeSheet);
    const go = async () => {
      const h = await sha256($('#pw', root).value.trim());
      if (h !== (shot ? shotPasswordHash : kassePasswordHash)) { toast('Falsches Passwort'); return; }
      UNLOCK[shot ? 'skat-shot' : 'skat-kasse'] = h; then();
    };
    $('#go', root).addEventListener('click', go);
    $('#pw', root).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    setTimeout(() => $('#pw', root)?.focus(), 50);
  });
}
function openKasseUnlock() {
  openSheet(`${nav('Kasse entsperren')}
    <div class="group"><label class="row"><input class="field" style="text-align:left" type="password" id="pw" placeholder="Kassen-Passwort" autocomplete="off"></label></div>
    <p class="section-f">Gilt bis die App neu gestartet wird.</p>
    <button class="btn" id="go" style="margin-top:22px">Entsperren</button>`, (root) => {
    root.querySelector('[data-close]').addEventListener('click', closeSheet);
    $('#go', root).addEventListener('click', async () => {
      const h = await sha256($('#pw', root).value.trim());
      if (h !== kassePasswordHash) { toast('Falsches Passwort'); return; }
      UNLOCK['skat-kasse'] = h; closeSheet(); render(); toast('Kasse entsperrt');
    });
  });
}
function openKasseStand() {
  let amount = ''; let note = '';
  const cents = () => Math.round(Number(String(amount).replace(/\./g, '').replace(',', '.')) * 100);
  openSheet(`${nav('Kassenstand', '<button class="navbtn bold" id="go" disabled>Speichern</button>')}
    <div class="group"><label class="row"><span class="main t">Betrag in der Kasse</span><input class="field" id="amount" inputmode="decimal" placeholder="0,00 €"></label></div>
    <div class="lbl">Notiz (Pflicht)</div><div class="group"><label class="row"><input class="field" style="text-align:left" id="note" placeholder="z. B. nachgezählt, Ausgabe Getränke"></label></div>
    <p class="section-f">Wie viel Geld gerade tatsächlich in der Kasse ist. Der alte Stand bleibt im Verlauf.</p>`, (root) => {
    root.querySelector('[data-close]').addEventListener('click', closeSheet);
    const upd = () => { $('#go', root).disabled = !(String(amount).trim() && cents() >= 0 && note.trim()); };
    $('#amount', root).addEventListener('input', (e) => { amount = e.target.value; upd(); });
    $('#note', root).addEventListener('input', (e) => { note = e.target.value; upd(); });
    $('#go', root).addEventListener('click', async () => {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      if (!note.trim()) { toast('Bitte eine Notiz eingeben'); return; }
      await store.addKasse(id, { type: 'stand', cents: cents(), note: note.trim(), ts: Date.now(), by: who() });
      closeSheet(); toast('Kassenstand gespeichert');
    });
    setTimeout(() => $('#amount', root)?.focus(), 50);
  });
}
function openKassePay() {
  const sum = kasseSummary();
  const f = { player: '', amount: '' };
  const cents = () => Math.round(Number(String(f.amount).replace(',', '.')) * 100) || 0;
  f.onSeg = (k, v) => { f[k] = v; };
  const draw = () => {
    openSheet(`${nav('Zahlung', `<button class="navbtn bold" id="go" ${f.player && cents() > 0 ? '' : 'disabled'}>Speichern</button>`)}
      <div class="lbl">Wer zahlt?</div>${seg('player', PLAYERS.map((p) => [p, esc(p)]), f.player, 'big')}
      ${f.player ? `<p class="section-f">Offen: ${euro(sum[f.player].open)}</p>` : ''}
      <div class="group" style="margin-top:16px"><label class="row"><span class="main t">Betrag</span><input class="field" id="amount" inputmode="decimal" placeholder="0,00 €" value="${esc(f.amount)}"></label></div>`, (root) => {
      bindCommon(root, f, draw);
      $('#amount', root).addEventListener('input', (e) => { f.amount = e.target.value; $('#go', root).disabled = !(f.player && cents() > 0); });
      $('#go', root).addEventListener('click', async () => {
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await store.addKasse(id, { type: 'zahlung', player: f.player, cents: cents(), ts: Date.now(), by: who() });
        closeSheet(); toast('Gespeichert');
      });
    });
  };
  draw();
}
// --- Regelwerk mit Suche
let rulesQuery = '';
function rulesBody(q) {
  const norm = (x) => x.toLowerCase();
  const nq = norm(q.trim());
  const mark = (t) => { const e = esc(t); if (!nq) return e; const re = new RegExp(nq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'); return e.replace(re, (m) => `<mark>${m}</mark>`); };
  const hit = (n) => !nq || norm(n.t).includes(nq) || (n.c || []).some(hit);
  const item = (n) => `<li>${mark(n.t)}${n.c ? `<ul>${(nq && !norm(n.t).includes(nq) ? n.c.filter(hit) : n.c).map(item).join('')}</ul>` : ''}</li>`;
  let out = ''; let count = 0;
  for (const sec of RULES) {
    const secHit = nq && norm(sec.h).includes(nq);
    const parts = sec.parts.map((p) => {
      const items = secHit || (nq && norm(p.h).includes(nq)) ? p.items : p.items.filter(hit);
      count += items.length;
      return items.length ? `<div class="rule-sub">${mark(p.h)}</div><ul class="rules">${items.map(item).join('')}</ul>` : '';
    }).join('');
    if (parts) out += `<div class="section-h">${mark(sec.h)}</div><div class="group rules-g">${sec.lead && !nq ? `<p class="rule-lead">${esc(sec.lead)}</p>` : ''}${parts}</div>`;
  }
  return nq && !count ? `<p class="section-f">Nichts gefunden zu „${esc(q)}“.</p>` : out;
}
function renderRules() {
  return `<div class="navbar"></div><h1 class="large">Regelwerk</h1>
    <div class="search"><input id="rulesSearch" type="search" placeholder="Suchen, z. B. Kontra, Boden, Verspätung" value="${esc(rulesQuery)}" autocomplete="off"></div>
    <p class="section-f" id="rulesIntro" style="margin-top:12px${rulesQuery ? ';display:none' : ''}">${esc(RULES_INTRO)}</p>
    <div id="rulesBody">${rulesBody(rulesQuery)}</div>`;
}
// --- Statistik: lädt die Spiele aller Runden der Season
const statGames = {}; const statSubs = {}; let lastStats = {};
function renderStats() {
  const start = seasonStart(S.season);
  const rounds = S.rounds.filter((r) => r.status !== 'aborted' && !r.historic && r.startedAt >= start);
  for (const r of rounds) if (!statSubs[r.id]) statSubs[r.id] = store.onGames(r.id, (g) => { statGames[r.id] = g; if (S.page === 'statistik') render(); });
  const loading = rounds.some((r) => !statGames[r.id] && r.id !== S.round?.id);
  const withGames = rounds.map((r) => ({ ...r, games: r.id === S.round?.id ? S.games : statGames[r.id] || [] }));
  const st = playerStats(withGames); lastStats = st;
  const list = Object.values(st).sort((a, b) => b.declared - a.declared);
  const pct = (x) => `${Math.round(x * 100)} %`;
  const total = list.reduce((a, s) => a + s.declared, 0);
  const xy = (label, x, y) => `<div class="row"><span class="main t">${label}</span><span class="r">${x}× <span class="s">von ${y}${y ? ` (${pct(x / y)})` : ''}</span></span></div>`;
  const avg = (x, n) => (n ? Math.round(x / n) : '–');
  const card = (s) => `<div class="section-h">${esc(s.player)}</div>
    <div class="group">
      <button class="row chev" data-action="favs" data-arg="${esc(s.player)}"><span class="main t"><b>Eigene Spiele</b></span><span class="r">${s.declared}× <span class="s">von ${s.played}${s.played ? ` (${pct(s.declareRate)})` : ''}</span></span></button>
      <div class="row"><span class="main t">Gewinnt</span><span class="r">${s.won}× <span class="s">${s.declared ? pct(s.winRate) : '–'}</span></span></div>
      <div class="row"><span class="main t">Ø Spielwert</span><span class="r">${s.declared ? Math.round(s.avgValue) : '–'}</span></div>
      <div class="row"><span class="main t">Ø Punkte kassiert</span><span class="r">${avg(s.ownPts, s.declared)}</span></div>
      <div class="row"><span class="main t">Bestes Spiel</span><span class="r">${s.bestGame ? `${s.best} <span class="s">${esc(describe(s.bestGame))}</span>` : '–'}</span></div>
      ${s.favType ? `<div class="row"><span class="main t">Lieblingsspiel</span><span class="r">${SUITS[s.favType].symbol} ${SUITS[s.favType].label} <span class="s">${s.types[s.favType]}× (${pct(s.types[s.favType] / s.declared)})</span></span></div>` : ''}
    </div>
    <div class="group" style="margin-top:12px">
      <button class="row chev" data-action="opps" data-arg="${esc(s.player)}"><span class="main t"><b>Gegenspiele</b></span><span class="r">${s.oppPlayed}× <span class="s">von ${s.played}${s.played ? ` (${pct(s.oppPlayed / s.played)})` : ''}</span></span></button>
      ${xy('Gewinnt', s.oppWon, s.oppPlayed)}
      <div class="row"><span class="main t">Ø Spielwert</span><span class="r">${avg(s.oppValueSum, s.oppPlayed)}</span></div>
      <div class="row"><span class="main t">Ø Punkte kassiert</span><span class="r">${avg(s.oppPts, s.oppPlayed)}</span></div>
    </div>
    <div class="group" style="margin-top:12px">
      <div class="row"><span class="main t"><b>Allgemein</b></span></div>
      ${xy('Spieltage gewonnen', dayWon[s.player] || 0, dayPlayed[s.player] || 0)}
      ${xy('Spieltage verloren', dayLost[s.player] || 0, dayPlayed[s.player] || 0)}
      ${xy('Runden gewonnen', s.roundsWon, s.rounds)}
      ${xy('Runden verloren', s.roundsLost, s.rounds)}
      ${xy('Ramsch verloren', s.ramschLost, s.ramschPlayed)}
    </div>`;
  // Spieltag gewonnen = niedrigster, verloren = höchster Betrag; wer den ganzen Tag fehlte (Durchschnitt), zählt nicht
  const dayWon = {}; const dayLost = {}; const dayPlayed = {}; const days = spieltage();
  for (const d of days) {
    const t = {}; const here = new Set();
    for (const r of d.rounds) {
      for (const [p, v] of Object.entries(r.payments || {})) t[p] = (t[p] || 0) + v;
      for (const p of Object.keys(r.payments || {})) if (p !== r.absent) here.add(p);
    }
    const vals = [...here].map((p) => t[p] || 0); if (!vals.length) continue;
    const max = Math.max(...vals); const min = Math.min(...vals);
    for (const p of here) { dayPlayed[p] = (dayPlayed[p] || 0) + 1; if (t[p] === max) dayLost[p] = (dayLost[p] || 0) + 1; if (t[p] === min) dayWon[p] = (dayWon[p] || 0) + 1; }
  }
  return `<div class="navbar"></div><h1 class="large">Statistik</h1><p class="sub">${seasonLabel()} · Spiele in der App seit 16.12.2026${loading ? ' · lädt…' : ''}</p>
    ${seg('stat', [['spieler', 'Spieler'], ['teams', 'Teams']], S.statTab || 'spieler').replaceAll('type="button"', 'type="button" data-action="statTab"').replace(/data-v="(\w+)"/g, 'data-v="$1" data-arg="$1"')}
    ${(S.statTab || 'spieler') === 'teams' ? teamsHtml(withGames) : list.map(card).join('')}`;
}
const actions = {
  start: openStartSheet,
  favs: (p) => openFavSheet(p),
  opps: (p) => openOppSheet(p),
  exp: (k) => { S.exp = { ...(S.exp || {}), [k]: !S.exp?.[k] }; render(); },
  allPaid: () => { S.allPaid = !S.allPaid; render(); },
  shotPlayer: (p) => { S.player = p; S.page = 'shotplayer'; render(); scrollTo(0, 0); },
  allDaysR: () => { S.allDaysR = !S.allDaysR; render(); },
  allDays: () => { S.allDays = !S.allDays; render(); },
  statTab: (t) => { S.statTab = t; render(); },
  add: () => openGameSheet(null),
  edit: (id) => openGameSheet(id),
  abort: openAbortSheet,
  log: openLogSheet,
  me: askIdentity,
  history: () => { detailUnsub.forEach((u) => u()); S.page = 'rangliste'; render(); scrollTo(0, 0); },
  player: (p) => { S.player = p; S.page = 'player'; render(); scrollTo(0, 0); },
  rank: (m) => { S.rank = m; render(); },
  endEvening: async (_, ) => {
    const b = document.querySelector('[data-action=endEvening]');
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.querySelector('.t').textContent = 'Wirklich Spieltag beenden?'; return; }
    try { await store.endEvening(S.state.eveningId, who()); toast('Spieltag beendet. Gute Nacht!'); }
    catch (e) { toast(e instanceof RoundActiveError ? 'Erst die laufende Runde beenden' : 'Fehler: ' + e.message); }
  },
  spieltag: (id) => { S.spieltagFrom = S.page; S.spieltag = id; S.page = 'spieltag'; render(); scrollTo(0, 0); },
  spieltagBack: () => { S.page = S.spieltagFrom === 'rangliste' ? 'rangliste' : 'runde'; render(); scrollTo(0, 0); },
  kasse: () => { S.page = 'kasse'; render(); scrollTo(0, 0); },
  kasseUnlock: () => openKasseUnlock(),
  shotPay: () => (shotOk() ? openShotPay() : openUnlock('shot', () => openShotPay())),
  shotConv: () => (shotOk() ? openShotPay(true) : openUnlock('shot', () => openShotPay(true))),
  kasseStand: () => (kasseOk() ? openKasseStand() : openUnlock('kasse', openKasseStand)),
  kassePay: () => (kasseOk() ? openKassePay() : openUnlock('kasse', openKassePay)),
  kasseStorno: async (id) => {
    const b = document.querySelector(`[data-action=kasseStorno][data-arg="${id}"]`);
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Sicher?'; return; }
    await store.addKasse(id, { storno: Date.now(), stornoBy: who() }); toast('Storniert');
  },
  order: (v) => { localStorage.setItem('skat-order', v); render(); },
  schott: openSchottSheet,
  vote: async (arg) => { const [id, yes] = arg.split('|'); const me = identity().name; await store.voteSchott(id, me, yes === '1'); toast(yes === '1' ? 'Dafür gestimmt' : 'Dagegen gestimmt'); },
  back: () => { S.page = 'runde'; render(); scrollTo(0, 0); },
  detail: (id) => {
    detailUnsub.forEach((u) => u());
    S.page = 'detail'; S.detail = { round: null, games: [] };
    detailUnsub = [
      store.onRound(id, (r) => { S.detail.round = r; render(); }),
      store.onGames(id, (g) => { S.detail.games = g; render(); }),
    ];
    render(); scrollTo(0, 0);
  },
};

// ------------------------------------------------------------------ Sheets
function openSheet(html, bind) {
  const body = $('#sheetBody'); const keep = !$('#sheet').classList.contains('hidden') ? body.scrollTop : 0;
  body.innerHTML = html;
  $('#sheet').classList.remove('hidden'); document.body.classList.add('noscroll');
  body.scrollTop = keep;
  bind?.(body);
}
function closeSheet() { $('#sheet').classList.add('hidden'); document.body.classList.remove('noscroll'); }
function nav(title, right = '') {
  return `<div class="navbar"><button class="navbtn" data-close>Abbrechen</button><h3>${title}</h3>${right || '<span></span>'}</div>`;
}
function seg(name, options, value, cls = '') {
  return `<div class="seg ${cls}" data-seg="${name}">${options.map(([v, l]) =>
    `<button type="button" class="${String(v) === String(value) ? 'on' : ''}" data-v="${esc(v)}">${l}</button>`).join('')}</div>`;
}
function toggle(key, label, on, disabled = false) {
  return `<label class="row"><span class="main t">${label}</span><span class="switch"><input type="checkbox" data-tg="${key}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}><i></i></span></label>`;
}
function bindCommon(root, f, draw) {
  root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
  root.querySelectorAll('.seg').forEach((s) => s.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; f.onSeg(s.dataset.seg, b.dataset.v); draw();
  }));
  root.querySelectorAll('[data-tg]').forEach((i) => i.addEventListener('change', () => { f[i.dataset.tg] = i.checked; draw(); }));
}

function askIdentity() {
  const cur = identity().name;
  openSheet(`${nav('Wer bist du?')}
    <div class="lbl">Dieses iPhone gehört</div>
    <div class="group">${[...PLAYERS, 'Gast'].map((p) => `<button class="row" data-me="${esc(p)}"><span class="main t">${esc(p)}</span>${p === cur ? '<span style="color:var(--tint)">✓</span>' : ''}</button>`).join('')}</div>
    <p class="section-f">Wird bei jedem Spiel gespeichert, damit man sieht, wer es eingetragen hat.</p>`, (root) => {
    root.querySelector('[data-close]').addEventListener('click', closeSheet);
    root.querySelectorAll('[data-me]').forEach((b) => b.addEventListener('click', () => {
      localStorage.setItem('skat-me', b.dataset.me); closeSheet(); render(); toast(`Hallo ${b.dataset.me}`);
    }));
  });
}

// --- Neue Runde
function openStartSheet() {
  if (S.round?.status === 'active') { toast('Es läuft schon eine Runde'); return; }
  const last = S.rounds[0];
  const f = { seats: [...(last?.seats || PLAYERS)], absent: '', firstDealer: '', showSeats: false, picked: false, ramschOnly: false };
  f.order = [...f.seats]; // feste Reihenfolge der Auswahlknöpfe
  // Gleicher Spieltag: Sitzordnung bleibt, es gibt der, der in der letzten Runde als Nächstes dran gewesen wäre.
  const sameDay = last && S.state?.eveningId && last.eveningId === S.state.eveningId;
  const suggested = sameDay && S.round?.id === last.id ? S.calc?.next?.dealer : '';
  if (sameDay && last.absent && last.absent !== '') f.absent = last.absent;
  f.onSeg = (k, v) => { if (k === 'absent') f.absent = f.absent === v ? '' : v; else if (k === 'modus') f.ramschOnly = v === 'ramsch'; else { f.firstDealer = v; f.picked = true; } };
  const draw = () => {
    const active = f.seats.filter((p) => p !== f.absent);
    if (!f.picked && suggested) {
      // Fehlt der vorgesehene Geber, gibt der Nächste im Uhrzeigersinn.
      const i = f.seats.indexOf(suggested);
      f.firstDealer = i < 0 ? '' : [0, 1, 2, 3].map((k) => f.seats[(i + k) % f.seats.length]).find((p) => active.includes(p)) || '';
    }
    if (!active.includes(f.firstDealer)) f.firstDealer = '';
    // Wer gibt, steht in der Sitzordnung oben; die Reihenfolge im Uhrzeigersinn bleibt (Liste wird nur gedreht).
    if (f.firstDealer) { const i = f.seats.indexOf(f.firstDealer); if (i > 0) f.seats = [...f.seats.slice(i), ...f.seats.slice(0, i)]; }
    openSheet(`${nav('Neue Runde', `<button class="navbtn bold" id="go" ${f.firstDealer ? '' : 'disabled'}>Starten</button>`)}
      <div class="lbl">Modus</div>${seg('modus', [['normal', 'Normal'], ['ramsch', 'Nur Ramsch']], f.ramschOnly ? 'ramsch' : 'normal')}
      <div class="lbl">Fehlt jemand?</div>
      ${seg('absent', f.order.map((p) => [p, esc(p)]), f.absent, 'big absent')}
      <div class="lbl">Wer gibt?</div>
      ${seg('dealer', f.order.filter((p) => p !== f.absent).map((p) => [p, esc(p)]), f.firstDealer, 'big')}
      <p class="section-f">${suggested && !f.picked && f.firstDealer ? `${esc(f.firstDealer)} wäre als Nächstes dran gewesen. ` : ''}Grenze ${limitFor(Date.now())} (501 + ${new Date().getDate()}.)</p>
      <div class="lbl">Sitzordnung</div>
      <div class="group seats">${f.seats.map((p, i) => `<div class="row seat" data-i="${i}"><span class="main t">${esc(p)}${p === f.firstDealer ? ' <span class="s">gibt</span>' : ''}${p === f.absent ? ' <span class="s">fehlt</span>' : ''}</span><span class="grip" data-grip="${i}" aria-label="Ziehen">≡</span></div>`).join('')}</div>
      <p class="section-f">Im Uhrzeigersinn, wer gibt steht oben. Zum Umsortieren am ≡ ziehen.</p>`, (root) => {
      bindCommon(root, f, draw);
      root.querySelectorAll('[data-grip]').forEach((g) => g.addEventListener('pointerdown', (e) => {
        e.preventDefault(); g.setPointerCapture(e.pointerId);
        const from = +g.dataset.grip; const row = g.closest('.seat'); const h = row.offsetHeight; const y0 = e.clientY;
        const rows = [...root.querySelectorAll('.seat')]; let to = from;
        row.classList.add('dragging');
        const move = (ev) => {
          const dy = ev.clientY - y0; row.style.transform = `translateY(${dy}px)`;
          to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / h)));
          rows.forEach((r, k) => { if (r === row) return; const sh = from < to && k > from && k <= to ? -h : from > to && k < from && k >= to ? h : 0; r.style.transform = sh ? `translateY(${sh}px)` : ''; });
        };
        const up = () => {
          g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
          if (to !== from) { const [x] = f.seats.splice(from, 1); f.seats.splice(to, 0, x); if (to === 0) { f.firstDealer = x; f.picked = true; } }
          draw();
        };
        g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
      }));
      $('#go', root).addEventListener('click', async () => {
        const now = Date.now();
        try {
          const id = await store.startRound({ startedAt: now, limit: limitFor(now), seats: f.seats, absent: f.absent || null,
            firstDealer: f.firstDealer, status: 'active', gameCount: 0, startedBy: who(), ...(f.ramschOnly ? { ramschOnly: true } : {}) });
          await store.log({ ts: now, roundId: id, action: 'round-started', ...who() });
          closeSheet(); S.page = 'runde'; toast('Gut Blatt!');
        } catch (e) {
          closeSheet(); toast(e instanceof RoundActiveError ? 'Jemand hat gerade schon gestartet' : 'Fehler: ' + e.message);
        }
      });
    });
  };
  draw();
}

// --- Spiel eintragen / bearbeiten
function openGameSheet(gameId) {
  const r = S.round; const c = S.calc;
  if (!r || r.status !== 'active') return;
  const existing = gameId ? S.games.find((g) => g.id === gameId) : null;
  const row = existing ? c.rows.find((x) => x.game.id === gameId) : null;
  const ctx = row ? { mode: row.mode, playing: row.playing } : { mode: c.next.mode, playing: c.next.playing };
  const f = existing ? { ...existing, kontraSel: existing.hirsch ? 'hirsch' : existing.re ? 're' : existing.kontra ? 'kontra' : '' } : (ctx.mode === 'ramsch'
    ? { kind: 'ramsch', loser: '', augen: '', jungfrau: false, durchmarsch: '', schieben: 0 }
    : { kind: 'spiel', declarer: '', type: '', spitzen: 1, mitOhne: 'mit', hand: false, schneider: false, schneiderAngesagt: false,
      schwarz: false, schwarzAngesagt: false, ouvert: false, kontraSel: '', manualValue: '', showMore: false });
  f.onSeg = (k, v) => {
    if (k === 'kind' && v === 'grandhand') { Object.assign(f, { kind: 'spiel', eingepasst: false, type: 'grand', hand: true, declarer: f.declarer || '', spitzen: f.spitzen || 1, mitOhne: f.mitOhne || 'mit', kontraSel: f.kontraSel || '' }); }
    else if (k === 'kind') { f.kind = v === 'eingepasst' ? 'ramsch' : v; f.eingepasst = v === 'eingepasst'; }
    else if (k === 'kontra') f.kontraSel = v;
    else if (k === 'durchmarsch') { f.durchmarsch = f.durchmarsch === v ? '' : v; if (f.durchmarsch) f.loser = ''; }
    else if (k === 'loser') { f.loser = v; f.durchmarsch = ''; }
    else f[k] = v;
  };
  const title = existing ? 'Spiel ändern' : ctx.mode === 'bock' ? 'Bock-Spiel' : ctx.mode === 'ramsch' ? 'Ramsch' : 'Neues Spiel';

  const draw = () => {
    if (f.type === 'null' && f.ouvert) f.kontraSel = '';
    f.kontra = !!f.kontraSel; f.re = f.kontraSel === 're' || f.kontraSel === 'hirsch'; f.hirsch = f.kontraSel === 'hirsch';
    let body = '';
    const kindVal = f.eingepasst ? 'eingepasst' : f.kind;
    if (ctx.mode === 'ramsch' && !existing) body += `<div class="lbl">Art</div>${seg('kind', [['ramsch', 'Ramsch'], ['grandhand', 'Stattdessen Grand Hand']], f.kind === 'spiel' ? 'grandhand' : 'ramsch')}`;
    else body += `<div class="lbl">Art</div>${seg('kind', [['spiel', 'Spiel'], ['eingepasst', 'Eingepasst'], ...(ctx.mode === 'ramsch' ? [['ramsch', 'Ramsch']] : [])], kindVal)}`;
    if (f.kind === 'spiel') {
      const g = normalizeSpiel({ ...f, type: f.type || 'kreuz' });
      body += `<div class="lbl">Wer spielt?</div>${seg('declarer', ctx.playing.map((p) => [p, esc(p)]), f.declarer, 'big')}
        <div class="lbl">Spiel</div>
        <div class="suits">${Object.entries(SUITS).map(([k, s]) => `<button class="${k}${f.type === k ? ' on' : ''}" data-type="${k}"><span class="sym">${s.symbol}</span><small>${s.label}</small></button>`).join('')}</div>`;
      if (f.type) {
        const isNull = f.type === 'null';
        body += `<div class="group" style="margin-top:16px">
          ${isNull ? '' : `<div class="row"><span class="main t">Buben</span>${seg('mitOhne', [['mit', 'mit'], ['ohne', 'ohne']], f.mitOhne)}
            <div class="stepper"><button data-step="-1">−</button><b>${g.spitzen}</b><button data-step="1">+</button></div></div>`}
          ${toggle('hand', 'Hand', g.hand, !isNull && (f.schneiderAngesagt || f.schwarzAngesagt || f.ouvert))}
          ${isNull ? '' : toggle('schneider', 'Schneider', g.schneider, f.schwarz || f.schneiderAngesagt || f.schwarzAngesagt)}
          ${isNull ? '' : toggle('schwarz', 'Schwarz', g.schwarz, f.schwarzAngesagt)}
          ${toggle('ouvert', 'Ouvert', g.ouvert)}
          ${!isNull && g.hand ? toggle('schneiderAngesagt', 'Schneider angesagt', g.schneiderAngesagt, f.schwarzAngesagt || f.ouvert) : ''}
          ${!isNull && g.hand ? toggle('schwarzAngesagt', 'Schwarz angesagt', g.schwarzAngesagt, f.ouvert) : ''}
          ${isNull && g.ouvert ? '' : `<div class="row"><span class="main t">Kontra</span>${seg('kontra', [['', '–'], ['kontra', 'Kontra'], ['re', 'Re'], ['hirsch', 'Hirsch']], f.kontraSel)}</div>`}
        </div>`;
      }
      body += outcomeButtons(f, ctx);
    } else if (f.kind === 'ramsch') {
      if (f.eingepasst) body += '<p class="section-f">Alle haben gepasst: es wird ein Ramsch gespielt, derselbe Geber gibt danach nochmal.</p>';
      body += `<div class="lbl">Wer hat die meisten Augen?</div>${seg('loser', ctx.playing.map((p) => [p, esc(p)]), f.loser, 'big')}
        <div class="group" style="margin-top:16px">
          <label class="row"><span class="main t">Augen</span><input class="field" id="augen" type="number" inputmode="numeric" placeholder="0" value="${esc(f.augen)}"></label>
          ${toggle('jungfrau', 'Jungfrau (doppelt)', f.jungfrau)}
          <div class="row"><span class="main t">Geschoben</span><span class="s" style="margin-right:8px">${(f.schieben || 0) ? `×${2 ** f.schieben}` : ''}</span>
            <div class="stepper"><button data-schieben="-1">−</button><b>${f.schieben || 0}</b><button data-schieben="1">+</button></div></div>
        </div>
        <div class="lbl">Durchmarsch</div>${seg('durchmarsch', ctx.playing.map((p) => [p, esc(p)]), f.durchmarsch)}
        <p class="section-f">Nur antippen, wenn jemand alle Stiche gemacht hat.</p>
        <button class="btn" id="save" style="margin-top:22px" ${isValid(f) ? '' : 'disabled'}>Eintragen</button>
        <p class="note" id="prev">${previewRamsch(f, ctx)}</p>`;
    } else {
      body += '<p class="note" style="margin-top:22px">Alle haben gepasst.</p><button class="btn" id="save" style="margin-top:14px">Eingepasst eintragen</button>';
    }
    if (existing) {
      body += `<p class="note">Eingetragen von ${esc(existing.createdBy?.by || '?')} (${esc(existing.createdBy?.device || '')}) um ${fmtTime(existing.createdAt)}</p>
        <div class="group" style="margin-top:14px"><button class="row center danger" id="del"><span class="t" style="color:var(--red)">Spiel löschen</span></button></div>`;
    }
    openSheet(nav(title) + body, (root) => {
      bindCommon(root, f, draw);
      root.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => {
        f.type = b.dataset.type; f.spitzen = Math.min(f.spitzen, SUITS[f.type].maxSpitzen || 1); draw();
      }));
      root.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
        f.spitzen = Math.max(1, Math.min((Number(f.spitzen) || 1) + Number(b.dataset.step), SUITS[f.type].maxSpitzen)); draw();
      }));
      root.querySelectorAll('[data-schieben]').forEach((b) => b.addEventListener('click', () => {
        f.schieben = Math.max(0, Math.min(3, (f.schieben || 0) + Number(b.dataset.schieben))); draw();
      }));
      const augen = $('#augen', root);
      augen?.addEventListener('input', () => { f.augen = augen.value; $('#save', root).disabled = !isValid(f); $('#prev', root).innerHTML = previewRamsch(f, ctx); });
      root.querySelectorAll('[data-won]').forEach((b) => b.addEventListener('click', () => { f.won = b.dataset.won === '1'; saveGame(existing, f); }));
      $('#save', root)?.addEventListener('click', () => saveGame(existing, f));
      $('#del', root)?.addEventListener('click', (e) => deleteGame(existing, e.currentTarget));
    });
  };
  draw();
}

function outcomeButtons(f, ctx) {
  const ready = f.declarer && f.type;
  let w = '', l = '';
  if (ready) {
    const n = normalizeSpiel(f);
    let mult = 1; if (n.kontra) mult *= 2; if (n.re) mult *= 2; if (n.hirsch) mult *= 2; if (ctx.mode === 'bock') mult *= 2;
    const pts = baseValue(f) * mult;
    const opp = ctx.playing.filter((p) => p !== f.declarer);
    w = `${esc(opp.join(' & '))} +${pts}`; l = `${esc(f.declarer)} +${pts * 2}`;
  }
  const bock = ready && f.type === 'grand' && normalizeSpiel(f).hand ? '<p class="note">Grand Hand löst Bock aus.</p>' : '';
  return `<div class="outcome">
      <button class="w" data-won="1" ${ready ? '' : 'disabled'}>Gewonnen<small>${w || '&nbsp;'}</small></button>
      <button class="l" data-won="0" ${ready ? '' : 'disabled'}>Verloren<small>${l || '&nbsp;'}</small></button>
    </div>${bock}${ready ? '' : '<p class="note">Spieler und Spiel wählen</p>'}`;
}
function previewRamsch(f, ctx) {
  const m = 2 ** (f.schieben || 0);
  if (f.durchmarsch) return ctx.playing.filter((p) => p !== f.durchmarsch).map((p) => `${esc(p)} +${120 * m}`).join(' · ');
  if (f.loser && Number(f.augen) > 0) return `${esc(f.loser)} +${Number(f.augen) * (f.jungfrau ? 2 : 1) * m}`;
  return '&nbsp;';
}
function isValid(f) {
  if (f.kind === 'eingepasst') return true;
  if (f.kind === 'ramsch') return !!f.durchmarsch || (!!f.loser && Number(f.augen) > 0 && Number(f.augen) <= 120);
  return !!f.declarer && !!f.type && typeof f.won === 'boolean';
}
function cleanGame(f) {
  if (f.kind === 'eingepasst') return { kind: 'eingepasst' };
  if (f.kind === 'ramsch') {
    const base = f.durchmarsch ? { kind: 'ramsch', durchmarsch: f.durchmarsch, loser: '', augen: 0, jungfrau: false }
      : { kind: 'ramsch', loser: f.loser, augen: Number(f.augen), jungfrau: !!f.jungfrau, durchmarsch: '' };
    return { ...base, schieben: Number(f.schieben) || 0, eingepasst: !!f.eingepasst };
  }
  const g = normalizeSpiel(f);
  return {
    kind: 'spiel', declarer: g.declarer, type: g.type, spitzen: g.type === 'null' ? 0 : g.spitzen, mitOhne: g.mitOhne || 'mit',
    hand: !!g.hand, schneider: !!g.schneider, schneiderAngesagt: !!g.schneiderAngesagt, schwarz: !!g.schwarz,
    schwarzAngesagt: !!g.schwarzAngesagt, ouvert: !!g.ouvert, kontra: !!g.kontra, re: !!g.re, hirsch: !!g.hirsch, won: !!g.won,
    manualValue: null,
  };
}
async function saveGame(existing, f) {
  if (!isValid(f)) return;
  const r = S.round; const data = cleanGame(f);
  try {
    if (existing) {
      await store.updateGame(r.id, existing.id, { ...data, editedAt: Date.now(), editedBy: who() });
      await store.log({ ts: Date.now(), roundId: r.id, gameId: existing.id, action: 'game-edited', ...who(), before: cleanGame(existing), after: data });
    } else {
      const now = Date.now();
      const id = await store.addGame(r.id, { ...data, createdAt: now, createdBy: who() });
      await store.log({ ts: now, roundId: r.id, gameId: id, action: 'game-added', ...who(), after: data });
    }
    closeSheet(); toast(existing ? 'Geändert' : 'Eingetragen');
  } catch (e) { toast('Fehler: ' + e.message); }
}
async function deleteGame(existing, btn) {
  if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.querySelector('.t').textContent = 'Wirklich löschen?'; return; }
  const r = S.round;
  await store.updateGame(r.id, existing.id, { deleted: true, editedAt: Date.now(), editedBy: who() });
  await store.log({ ts: Date.now(), roundId: r.id, gameId: existing.id, action: 'game-deleted', ...who(), before: cleanGame(existing) });
  closeSheet(); toast('Gelöscht');
}

function openAbortSheet() {
  const ok = UNLOCK['skat-abort'] === abortPasswordHash;
  openSheet(`${nav('Runde abbrechen')}
    ${ok ? '' : `<div class="lbl">Passwort</div>
    <div class="group"><label class="row"><input class="field" style="text-align:left" type="password" id="pw" placeholder="Passwort" autocomplete="off"></label></div>`}
    <p class="section-f">Die Runde endet ohne Abrechnung und bleibt im Verlauf.</p>
    <button class="btn red" id="doAbort" style="margin-top:22px">Runde abbrechen</button>`, (root) => {
    root.querySelector('[data-close]').addEventListener('click', closeSheet);
    $('#doAbort', root).addEventListener('click', async () => {
      if (!ok) {
        const h = await sha256($('#pw', root).value.trim());
        if (h !== abortPasswordHash) { toast('Falsches Passwort'); return; }
        UNLOCK['skat-abort'] = h;
      }
      const r = S.round;
      await store.endRound(r.id, { status: 'aborted', endedAt: Date.now(), endedBy: who(), totals: S.calc.totals, lossGames: lossGamesOf(S.games) });
      await store.log({ ts: Date.now(), roundId: r.id, action: 'round-aborted', ...who() });
      closeSheet(); toast('Runde abgebrochen');
    });
  });
}

const ACTION_LABEL = {
  'round-started': 'Runde gestartet', 'round-finished': 'Runde beendet', 'round-aborted': 'Runde abgebrochen',
  'game-added': 'Spiel eingetragen', 'game-edited': 'Spiel geändert', 'game-deleted': 'Spiel gelöscht',
};
const short = (g) => g ? `${describe(g)}${g.kind === 'spiel' ? `, ${g.declarer} ${g.won ? 'gewonnen' : 'verloren'}` : ''}` : '';
function teamsHtml(withGames) {
  const teams = teamStats(withGames);
  if (!teams.length) return '<p class="section-f" style="margin-top:16px">Noch keine Gegenspiele eingetragen.</p>';
  const rows = teams.map((x, i) => `<div class="row"><span class="main t">${i + 1}. ${esc(x.pair.join(' + '))}</span><span class="r">${x.won}× <span class="s">von ${x.played} (${Math.round(x.rate * 100)} %)</span></span></div>`).join('');
  return `<div class="section-h">Bestes Gegenspieler-Team</div><div class="group">${rows}</div>
    <p class="section-f">Wie oft das Paar gemeinsam gegen den Alleinspieler gewonnen hat. Ramsch zählt nicht mit.</p>`;
}

// Lieblingsspiel antippen: alle Spielarten + Buben-Auswertung mit Vergleich
function openFavSheet(p) {
  const st = lastStats; const s = st[p]; if (!s) return;
  const pct = (x) => `${Math.round(x * 100)} %`;
  const d1 = (x) => x.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const types = ['kreuz', 'pik', 'herz', 'karo', 'grand', 'null'].map((t) => { const n = s.types[t] || 0;
    return `<div class="row"><span class="main t">${SUITS[t].symbol} ${SUITS[t].label}</span><span class="r">${n}× <span class="s">${s.declared ? pct(n / s.declared) : '–'}${n ? ` · Ø ${Math.round((s.typeValue[t] || 0) / n)}` : ''}</span></span></div>`; }).join('');
  const bub = s.mit + s.ohne;
  const avg = (sum, n) => n ? d1(sum / n) : '–';
  const row = (l, n, sum) => `<div class="row"><span class="main t">${l}</span><span class="r">${n}× <span class="s">${bub ? pct(n / bub) : '–'} · Ø ${avg(sum, n)} Buben</span></span></div>`;
  const cmp = Object.values(st).filter((x) => x.mit + x.ohne > 0).sort((a, b) => (b.mitSum - b.ohneSum) / (b.mit + b.ohne) - (a.mitSum - a.ohneSum) / (a.mit + a.ohne));
  const net = (x) => { const v = (x.mitSum - x.ohneSum) / (x.mit + x.ohne); return `${v > 0 ? 'mit' : v < 0 ? 'ohne' : ''} ${d1(Math.abs(v))}`; };
  const table = cmp.length ? `<div class="lbl">Vergleich</div><div class="block-wrap"><table class="block day"><tr><th></th><th>mit</th><th>Ø mit</th><th>ohne</th><th>Ø ohne</th><th>Ø gesamt</th></tr>
    ${cmp.map((x) => `<tr${x.player === p ? ' class="me"' : ''}><td class="nm">${esc(x.player)}</td><td>${pct(x.mit / (x.mit + x.ohne))}</td><td>${avg(x.mitSum, x.mit)}</td><td>${pct(x.ohne / (x.mit + x.ohne))}</td><td>${avg(x.ohneSum, x.ohne)}</td><td><b>${net(x)}</b></td></tr>`).join('')}</table></div>
    <p class="section-f">Ø gesamt: „mit 2“ heißt im Schnitt mit 2 Buben gespielt, „ohne“ zählt dagegen. Oben steht, wer am meisten Buben hatte.</p>` : '';
  openSheet(`<div class="navbar"><span></span><h3>${esc(p)}</h3><button class="navbtn bold" data-close>Fertig</button></div>
    <div class="lbl">Spielarten · ${s.declared} eigene Spiele</div><div class="group">${types}</div>
    <div class="lbl">Hand · Schneider · Schwarz</div><div class="group">${[['hand', 'Hand'], ['schneider', 'Schneider'], ['schwarz', 'Schwarz']].map(([k, l]) => { const [n, w] = s.flags[k];
      return `<div class="row"><span class="main t">${l}</span><span class="r">${n}× <span class="s">${s.declared ? pct(n / s.declared) : '–'}</span></span></div>
        <div class="row subrow"><span class="main t sublbl">davon gewonnen</span><span class="r">${w}× <span class="s">von ${n}${n ? ` (${pct(w / n)})` : ''}</span></span></div>`; }).join('')}</div>
    <div class="lbl">Buben <span style="text-transform:none">(ohne Null)</span></div><div class="group">${row('Mit', s.mit, s.mitSum)}${row('Ohne', s.ohne, s.ohneSum)}</div>
    ${table}`, (root) => root.querySelector('[data-close]').addEventListener('click', closeSheet));
}

// Gegenspiele antippen: gegen welche Spielarten, gegen wen, mit welchem Partner
function openOppSheet(p) {
  const s = lastStats[p]; if (!s) return;
  const pct = (x) => `${Math.round(x * 100)} %`;
  const line = (label, v) => { const [n, w] = v || [0, 0]; return `<div class="row"><span class="main t">${label}</span><span class="r">${n}× <span class="s">${n ? `gewonnen ${w} (${pct(w / n)})` : '–'}</span></span></div>`; };
  const types = ['kreuz', 'pik', 'herz', 'karo', 'grand', 'null'].map((t) => line(`${SUITS[t].symbol} ${SUITS[t].label}`, s.oppTypes[t])).join('');
  const others = PLAYERS.filter((x) => x !== p);
  openSheet(`<div class="navbar"><span></span><h3>${esc(p)}</h3><button class="navbtn bold" data-close>Fertig</button></div>
    <div class="lbl">Gegen Spielarten · ${s.oppPlayed} Gegenspiele</div><div class="group">${types}</div>
    <div class="lbl">Gegen wen</div><div class="group">${others.map((x) => line(esc(x), s.oppVs[x])).join('')}</div>
    <div class="lbl">Mit wem zusammen</div><div class="group">${others.map((x) => line(esc(x), s.oppPartner[x])).join('')}</div>
    <p class="section-f">„Gewonnen“ heißt: Der Alleinspieler hat verloren. Ramsch zählt nicht mit.</p>`, (root) => root.querySelector('[data-close]').addEventListener('click', closeSheet));
}

function openLogSheet() {
  const items = S.log.map((l) => `<div class="row"><div class="main">
      <div class="t">${ACTION_LABEL[l.action] || esc(l.action)}</div>
      <div class="s">${esc(l.by)} · ${esc(l.device)} · ${fmtTime(l.ts)}</div>
      ${l.before ? `<div class="s">vorher: ${esc(short(l.before))}</div>` : ''}
      ${l.after && l.before ? `<div class="s">nachher: ${esc(short(l.after))}</div>` : ''}
    </div></div>`).join('');
  openSheet(`${nav('Änderungen')}<div class="lbl">Diese Runde</div><div class="group">${items || '<div class="row"><span class="main s">Noch nichts</span></div>'}</div>`,
    (root) => root.querySelector('[data-close]').addEventListener('click', closeSheet));
}

main();

// Auto-Update: Die Home-Bildschirm-App lädt sich neu, sobald eine neue Version online ist.
async function checkUpdate() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const { v } = await r.json();
    if (!v || v === APP_VERSION || sessionStorage.getItem('skat-upd') === String(v)) return;
    if (document.querySelector('#sheet:not(.hidden)')) return; // nicht mitten in einer Eingabe
    sessionStorage.setItem('skat-upd', String(v));
    const u = new URL(location.href); u.searchParams.set('u', v); location.replace(u.toString());
  } catch { /* offline: egal */ }
}
