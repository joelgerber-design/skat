import {
  PLAYERS, SUITS, limitFor, baseValue, normalizeSpiel, computeRound, settle, euro, describe, activePlayers,
} from './logic.js?v=5';
import { createStore, RoundActiveError } from './store.js?v=5';
import { abortPasswordHash } from './config.js?v=5';

// ------------------------------------------------------------------ Hilfen
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const fmtDate = (ts) => new Date(ts).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit' });
const fmtDateTime = (ts) => `${fmtDate(ts)} ${fmtTime(ts)}`;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2600);
}

function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad|Macintosh.*Mobile/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua))) return 'iPad';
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

// ------------------------------------------------------------------ Zustand
const S = {
  tab: 'runde', state: null, round: null, games: [], rounds: [], log: [],
  calc: null, detailRoundId: null, detail: null, unsub: [],
};
let store;

function liveGames(games) { return games.filter((g) => !g.deleted); }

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
    await store.endRound(r.id, {
      status: 'finished', endedAt: Date.now(), losers: c.over.losers, totals: c.totals, payments, endedBy: who(),
    });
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

// ------------------------------------------------------------------ Start
async function main() {
  try { store = await createStore(); } catch (e) {
    $('#view').innerHTML = `<p class="error">Verbindung fehlgeschlagen: ${esc(e.message)}</p>`; return;
  }
  let currentId;
  store.onState((st) => {
    S.state = st;
    // Nach Rundenende die beendete Runde weiter anzeigen, bis eine neue startet.
    const id = st.activeRoundId || S.round?.id || null;
    if (id !== currentId) { currentId = id; subscribeRound(id); } else render();
  });
  store.onRounds((rs) => {
    S.rounds = rs;
    if (!S.state?.activeRoundId && !currentId && rs[0]) { currentId = rs[0].id; subscribeRound(currentId); }
    render();
  });
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    S.tab = b.dataset.tab; S.detailRoundId = null;
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    render(); window.scrollTo(0, 0);
  }));
  $('#meBtn').addEventListener('click', askIdentity);
  $('#sheet').addEventListener('click', (e) => { if (e.target.dataset.close !== undefined) closeSheet(); });
  if (!identity().name) askIdentity();
  updateMe();
}

function updateMe() {
  const n = identity().name;
  $('#meBtn').textContent = n ? n : 'Wer bist du?';
}

// ------------------------------------------------------------------ Render
function render() {
  const v = $('#view');
  if (S.tab === 'verlauf') { v.innerHTML = S.detailRoundId ? renderDetail() : renderHistory(); bindView(); return; }
  v.innerHTML = renderRoundTab(); bindView();
}

function renderRoundTab() {
  const r = S.round; const c = S.calc;
  const demo = store?.mode === 'local'
    ? '<div class="banner warn">Demo-Modus: Daten bleiben nur auf diesem Gerät.</div>' : '';
  if (!r || r.status !== 'active') {
    return demo + (r ? renderResult(r) : '<div class="empty"><p>Noch keine Runde gespielt.</p></div>')
      + `<button class="btn primary big" data-action="start">Neue Runde starten</button>`
      + `<p class="hint">Grenze heute: <b>${limitFor(Date.now())}</b></p>`;
  }
  const active = activePlayers(r);
  const leader = Math.max(...active.map((p) => c.totals[p]));
  const cards = r.seats.map((p) => {
    const absent = p === r.absent;
    const score = c.totals[p] || 0;
    const left = r.limit - score;
    const pct = Math.min(100, (score / r.limit) * 100);
    const R = c.next.roles;
    const role = absent ? 'fehlt' : [
      p === R.geben ? 'Geben' : '', p === R.hoeren ? 'Hören' : '', p === R.sagen ? 'Sagen' : '',
      p === R.weitersagen ? 'Weitersagen' : '',
    ].filter(Boolean).join(' · ');
    const danger = !absent && left <= 100 ? ' danger' : '';
    const lead = !absent && score === leader && score > 0 ? ' lead' : '';
    return `<div class="pcard${absent ? ' absent' : ''}${danger}${lead}">
      <div class="pname">${esc(p)}</div>
      <div class="pscore">${absent ? '–' : score}</div>
      <div class="bar"><i style="width:${absent ? 0 : pct}%"></i></div>
      <div class="pleft">${absent ? '' : `noch ${left}`}</div>
      ${role ? `<div class="prole">${role}</div>` : ''}
    </div>`;
  }).join('');

  let phase = '';
  if (c.next.mode !== 'normal') {
    const more = c.next.queued.length > 2 ? ` · danach noch ${Math.floor((c.next.queued.length - 1) / 2)}× Bock+Ramsch` : '';
    phase = `<div class="banner ${c.next.mode}">${c.next.mode === 'bock' ? 'Bock-Runde' : 'Ramsch-Runde'}: noch ${c.next.remaining} ${c.next.remaining === 1 ? 'Spiel' : 'Spiele'}${more}</div>`;
  } else if (c.next.queued.length) {
    phase = '';
  }

  return `${demo}
    <div class="roundinfo">
      <div><span class="lbl">Grenze</span><b>${r.limit}</b></div>
      <div><span class="lbl">Start</span><b>${fmtTime(r.startedAt)}</b></div>
      <div><span class="lbl">Spiele</span><b>${c.rows.length}</b></div>
    </div>
    <div class="roles">
      <div><span class="lbl">Geben</span><b>${esc(c.next.roles.geben)}</b></div>
      <div><span class="lbl">Hören</span><b>${esc(c.next.roles.hoeren)}</b></div>
      <div><span class="lbl">Sagen</span><b>${esc(c.next.roles.sagen)}</b></div>
    </div>
    <div class="players">${cards}</div>
    ${phase}
    <button class="btn primary big" data-action="add">${c.next.mode === 'ramsch' ? 'Ramsch eintragen' : 'Spiel eintragen'}</button>
    <h2>Spiele</h2>
    ${renderGameList(r, c, true)}
    <div class="footer-actions">
      <button class="btn ghost" data-action="log">Änderungsprotokoll</button>
      <button class="btn ghost danger" data-action="abort">Runde abbrechen</button>
    </div>`;
}

function renderGameList(r, c, editable) {
  if (!c.rows.length) return '<p class="hint">Noch keine Spiele.</p>';
  const deleted = S.games.filter((g) => g.deleted).length;
  return '<ol class="games">' + c.rows.map((row, i) => {
    const g = row.game;
    const deltas = Object.entries(row.deltas).map(([p, d]) => `<span class="delta">${esc(p)} +${d}</span>`).join('');
    const tag = row.mode !== 'normal' ? `<span class="tag ${row.mode}">${row.mode === 'bock' ? 'Bock' : 'Ramsch'}</span>` : '';
    const trig = row.triggersBock ? '<span class="tag trig">löst Bock aus</span>' : '';
    const res = g.kind === 'spiel' ? `<span class="res ${g.won ? 'won' : 'lost'}">${esc(g.declarer)} ${g.won ? 'gewonnen' : 'verloren'}</span>` : '';
    const val = g.kind === 'spiel' ? `<span class="val">${row.value}${row.mult > 1 ? ` ×${row.mult}` : ''}${g.won ? '' : ' ×2'}</span>` : '';
    const edited = g.editedAt ? ' · bearbeitet' : '';
    return `<li class="game" ${editable ? `data-edit="${esc(g.id)}"` : ''}>
      <div class="gtop"><span class="gnum">${i + 1}</span><span class="gdesc">${esc(describe(g))}</span>${val}</div>
      <div class="gmid">${res}${tag}${trig}</div>
      <div class="gdeltas">${deltas || '<span class="delta zero">keine Punkte</span>'}</div>
      <div class="gmeta">Geber ${esc(row.dealer)} · ${esc(g.createdBy?.by || '?')} (${esc(g.createdBy?.device || '')}) ${fmtTime(g.createdAt)}${edited}</div>
    </li>`;
  }).reverse().join('') + '</ol>' + (deleted ? `<p class="hint">${deleted} gelöschte${deleted === 1 ? 's Spiel' : ' Spiele'} im Protokoll.</p>` : '');
}

function renderResult(r) {
  if (r.status === 'aborted') {
    return `<div class="result"><h2>Letzte Runde abgebrochen</h2><p class="hint">${fmtDateTime(r.endedAt)} von ${esc(r.endedBy?.by)}</p></div>`;
  }
  const pay = r.payments || {};
  const sum = Object.values(pay).reduce((a, b) => a + b, 0);
  return `<div class="result">
    <div class="rhead">Runde beendet · ${fmtDate(r.endedAt)}</div>
    <h2>${esc((r.losers || []).join(' & '))} hat verloren</h2>
    <table class="pay">${r.seats.map((p) => `<tr class="${(r.losers || []).includes(p) ? 'loser' : ''}">
      <td>${esc(p)}${p === r.absent ? ' <small>(fehlte, Ø)</small>' : ''}</td>
      <td class="num">${r.totals?.[p] ?? '–'}${(r.losers || []).includes(p) ? ' + 300' : ''}</td>
      <td class="num"><b>${euro(pay[p] || 0)}</b></td></tr>`).join('')}
      <tr class="sum"><td>Kasse</td><td></td><td class="num"><b>${euro(sum)}</b></td></tr>
    </table></div>`;
}

function renderHistory() {
  const done = S.rounds.filter((r) => r.status === 'finished');
  const totals = Object.fromEntries(PLAYERS.map((p) => [p, 0]));
  const losses = Object.fromEntries(PLAYERS.map((p) => [p, 0]));
  for (const r of done) {
    for (const [p, v] of Object.entries(r.payments || {})) totals[p] = (totals[p] || 0) + v;
    for (const p of r.losers || []) losses[p] = (losses[p] || 0) + 1;
  }
  const sum = Object.values(totals).reduce((a, b) => a + b, 0);
  const rows = S.rounds.filter((r) => r.status !== 'active').map((r) => `
    <li class="hround" data-round="${esc(r.id)}">
      <div><b>${fmtDate(r.startedAt)}</b> <span class="hint">bis ${r.limit}${r.absent ? ` · ohne ${esc(r.absent)}` : ''}</span></div>
      <div>${r.status === 'aborted' ? '<span class="tag">abgebrochen</span>'
        : `Verloren: <b>${esc((r.losers || []).join(' & '))}</b> · ${euro(Object.values(r.payments || {}).reduce((a, b) => a + b, 0))}`}</div>
    </li>`).join('');
  return `<h2>Gesamt (${done.length} ${done.length === 1 ? 'Runde' : 'Runden'})</h2>
    <table class="pay">${PLAYERS.map((p) => `<tr><td>${esc(p)}</td><td class="num">${losses[p]}× verloren</td><td class="num"><b>${euro(totals[p])}</b></td></tr>`).join('')}
      <tr class="sum"><td>Kasse gesamt</td><td></td><td class="num"><b>${euro(sum)}</b></td></tr></table>
    <h2>Runden</h2>${rows ? `<ul class="hlist">${rows}</ul>` : '<p class="hint">Noch keine beendeten Runden.</p>'}`;
}

function renderDetail() {
  const d = S.detail;
  if (!d?.round) return '<p class="loading">Lädt …</p>';
  const c = computeRound(d.round, liveGames(d.games));
  return `<button class="btn ghost" data-action="back">‹ Zurück</button>
    ${d.round.status === 'finished' ? renderResult(d.round) : renderResult(d.round)}
    <p class="hint">Gestartet ${fmtDateTime(d.round.startedAt)} · Grenze ${d.round.limit}</p>
    <h2>Spiele</h2>${renderGameList(d.round, c, false)}`;
}

function bindView() {
  const v = $('#view');
  v.querySelectorAll('[data-action]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.action]()));
  v.querySelectorAll('[data-edit]').forEach((el) => el.addEventListener('click', () => openGameSheet(el.dataset.edit)));
  v.querySelectorAll('[data-round]').forEach((el) => el.addEventListener('click', () => openDetail(el.dataset.round)));
}

let detailUnsub = [];
function openDetail(id) {
  detailUnsub.forEach((u) => u());
  S.detailRoundId = id; S.detail = { round: null, games: [] };
  detailUnsub = [
    store.onRound(id, (r) => { S.detail.round = r; render(); }),
    store.onGames(id, (g) => { S.detail.games = g; render(); }),
  ];
  render(); window.scrollTo(0, 0);
}

const actions = {
  start: openStartSheet,
  add: () => openGameSheet(null),
  abort: openAbortSheet,
  log: openLogSheet,
  back: () => { detailUnsub.forEach((u) => u()); S.detailRoundId = null; render(); },
};

// ------------------------------------------------------------------ Sheets
function openSheet(html, bind) {
  $('#sheetBody').innerHTML = `<div class="grip"></div>${html}`;
  $('#sheet').classList.remove('hidden');
  document.body.classList.add('noscroll');
  bind?.($('#sheetBody'));
}
function closeSheet() {
  $('#sheet').classList.add('hidden');
  document.body.classList.remove('noscroll');
}

function seg(name, options, value) {
  return `<div class="seg" data-seg="${name}">${options.map(([v, l, cls = '']) =>
    `<button type="button" class="${cls}${String(v) === String(value) ? ' on' : ''}" data-v="${esc(v)}">${l}</button>`).join('')}</div>`;
}
function bindSeg(root, onChange) {
  root.querySelectorAll('.seg').forEach((s) => s.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    onChange(s.dataset.seg, b.dataset.v);
  }));
}

function askIdentity() {
  const cur = identity().name;
  openSheet(`<h2>Wer bist du?</h2><p class="hint">Damit bei jedem Spiel steht, wer es eingetragen hat. Wird auf diesem Gerät gespeichert.</p>
    ${seg('me', [...PLAYERS.map((p) => [p, esc(p)]), ['Gast', 'Gast']], cur)}`, (root) => {
    bindSeg(root, (_, v) => { localStorage.setItem('skat-me', v); updateMe(); closeSheet(); toast(`Hallo ${v}!`); });
  });
}

// --- Neue Runde
function openStartSheet() {
  if (S.state?.activeRoundId && S.round?.status === 'active') { toast('Es läuft bereits eine Runde.'); return; }
  const last = S.rounds[0];
  const f = { seats: last?.seats || [...PLAYERS], absent: '', firstDealer: '' };
  const draw = () => {
    const active = f.seats.filter((p) => p !== f.absent);
    if (!active.includes(f.firstDealer)) f.firstDealer = '';
    openSheet(`<h2>Neue Runde</h2>
      <p class="limit">Grenze: <b>${limitFor(Date.now())}</b> <span class="hint">(501 + ${new Date().getDate()}.)</span></p>
      <label>Sitzordnung (im Uhrzeigersinn)</label>
      <ol class="seats">${f.seats.map((p, i) => `<li><span>${esc(p)}</span>${i > 0 ? `<button type="button" class="mini" data-up="${i}">↑</button>` : ''}</li>`).join('')}</ol>
      <label>Fehlt jemand?</label>
      ${seg('absent', f.seats.map((p) => [p, esc(p), 'absent']), f.absent)}
      <p class="hint">${f.absent ? `${esc(f.absent)} fehlt. Nochmal tippen, wenn doch alle da sind.` : 'Alle vier spielen. Nur antippen, wenn jemand fehlt.'}</p>
      <label>Wer gibt zuerst?</label>
      ${seg('dealer', active.map((p) => [p, esc(p)]), f.firstDealer)}
      <button class="btn primary big" id="go" ${f.firstDealer ? '' : 'disabled'}>Runde starten</button>`, (root) => {
      bindSeg(root, (k, v) => { if (k === 'absent') f.absent = f.absent === v ? '' : v; else f.firstDealer = v; draw(); });
      root.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => {
        const i = +b.dataset.up; [f.seats[i - 1], f.seats[i]] = [f.seats[i], f.seats[i - 1]]; draw();
      }));
      $('#go', root).addEventListener('click', async () => {
        const now = Date.now();
        try {
          const id = await store.startRound({
            startedAt: now, limit: limitFor(now), seats: f.seats, absent: f.absent || null,
            firstDealer: f.firstDealer, status: 'active', gameCount: 0, startedBy: who(),
          });
          await store.log({ ts: now, roundId: id, action: 'round-started', ...who() });
          closeSheet(); toast('Runde gestartet. Gut Blatt!');
        } catch (e) {
          if (e instanceof RoundActiveError) { closeSheet(); toast('Jemand anderes hat gerade eine Runde gestartet.'); } else toast('Fehler: ' + e.message);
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
  const ctx = row ? { mode: row.mode, playing: row.playing, dealer: row.dealer } : { mode: c.next.mode, playing: c.next.playing, dealer: c.next.dealer, roles: c.next.roles };
  const f = existing ? { ...existing } : (ctx.mode === 'ramsch'
    ? { kind: 'ramsch', loser: '', augen: '', jungfrau: false, durchmarsch: '' }
    : { kind: 'spiel', declarer: '', type: '', spitzen: 1, mitOhne: 'mit', hand: false, schneider: false, schneiderAngesagt: false, schwarz: false, schwarzAngesagt: false, ouvert: false, kontra: false, re: false, won: null, manualValue: '' });

  const draw = () => {
    let body = '';
    const kindSeg = seg('kind', [['spiel', 'Spiel'], ['eingepasst', 'Eingepasst'], ['ramsch', 'Ramsch']], f.kind);
    if (f.kind === 'spiel') {
      const g = normalizeSpiel({ ...f, type: f.type || 'kreuz' });
      const suit = SUITS[f.type];
      const chips = f.type === 'null'
        ? [['hand', 'Hand'], ['ouvert', 'Ouvert']]
        : [['hand', 'Hand'], ['schneider', 'Schneider'], ['schneiderAngesagt', 'Schneider angesagt'], ['schwarz', 'Schwarz'], ['schwarzAngesagt', 'Schwarz angesagt'], ['ouvert', 'Ouvert']];
      const forced = (k) => f.type && !f[k] && g[k];
      body = `
        <label>Alleinspieler</label>${seg('declarer', ctx.playing.map((p) => [p, esc(p)]), f.declarer)}
        <label>Spiel</label>${seg('type', Object.entries(SUITS).map(([k, s]) => [k, `<span class="sym ${k}">${s.symbol}</span><small>${s.label}</small>`, 'suit']), f.type)}
        ${f.type && f.type !== 'null' ? `<label>Spitzen</label>
          <div class="row">${seg('mitOhne', [['mit', 'mit'], ['ohne', 'ohne']], f.mitOhne)}
          <div class="stepper"><button type="button" data-step="-1">−</button><b>${g.spitzen}</b><button type="button" data-step="1">+</button></div></div>` : ''}
        ${f.type ? `<label>Zusätze</label><div class="chips">${chips.map(([k, l]) =>
          `<button type="button" class="chip${g[k] ? ' on' : ''}${forced(k) ? ' forced' : ''}" data-chip="${k}">${l}</button>`).join('')}</div>` : ''}
        <label>Kontra / Re</label>${seg('kontra', [['', 'Keins'], ['kontra', 'Kontra'], ['re', 'Re']], f.re ? 're' : (f.kontra ? 'kontra' : ''))}
        <label>Ergebnis</label>${seg('won', [['true', 'Gewonnen', 'won'], ['false', 'Verloren', 'lost']], f.won === null ? '' : String(f.won))}
        <details ${f.manualValue ? 'open' : ''}><summary>Wert von Hand (z. B. überreizt)</summary>
          <input type="number" inputmode="numeric" id="manual" placeholder="Spielwert ohne Kontra/Bock" value="${esc(f.manualValue)}"></details>`;
    } else if (f.kind === 'ramsch') {
      body = `<label>Verlierer (meiste Augen)</label>${seg('loser', ctx.playing.map((p) => [p, esc(p)]), f.loser)}
        <label>Augen</label><input type="number" inputmode="numeric" id="augen" value="${esc(f.augen)}" placeholder="z. B. 64">
        <div class="chips"><button type="button" class="chip${f.jungfrau ? ' on' : ''}" data-chip="jungfrau">Jungfrau (×2)</button></div>
        <label>Durchmarsch</label>${seg('durchmarsch', [['', 'Keiner'], ...ctx.playing.map((p) => [p, esc(p)])], f.durchmarsch || '')}`;
    } else {
      body = '<p class="hint">Alle haben gepasst. Keine Punkte, löst Bock aus.</p>';
    }

    // Vorschau
    const preview = previewFor(f, ctx);
    const valid = isValid(f);
    openSheet(`<h2>${existing ? 'Spiel bearbeiten' : (ctx.mode === 'bock' ? 'Spiel eintragen <span class="tag bock">Bock</span>' : ctx.mode === 'ramsch' ? 'Ramsch eintragen' : 'Spiel eintragen')}</h2>
      <p class="hint">${ctx.roles ? `Geben ${esc(ctx.roles.geben)} · Hören ${esc(ctx.roles.hoeren)} · Sagen ${esc(ctx.roles.sagen)}` : `Geber: ${esc(ctx.dealer)}`}</p>
      ${kindSeg}${body}
      <div class="preview">${preview}</div>
      <button class="btn primary big" id="save" ${valid ? '' : 'disabled'}>${existing ? 'Änderung speichern' : 'Eintragen'}</button>
      ${existing ? '<button class="btn ghost danger" id="del">Spiel löschen</button>' : ''}`, (root) => {
      bindSeg(root, (k, v) => {
        if (k === 'kind') f.kind = v;
        else if (k === 'won') f.won = v === 'true';
        else if (k === 'kontra') { f.kontra = v !== ''; f.re = v === 're'; }
        else if (k === 'type') { f.type = v; f.spitzen = Math.min(f.spitzen, SUITS[v].maxSpitzen || 1); }
        else f[k] = v;
        if (f.kind === 'ramsch' && k === 'durchmarsch' && v) f.loser = '';
        if (f.kind === 'ramsch' && k === 'loser') f.durchmarsch = '';
        draw();
      });
      root.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', () => {
        const k = b.dataset.chip;
        if (f.kind === 'spiel') {
          const g = normalizeSpiel(f);
          if (g[k] && !f[k]) { toast('Ergibt sich aus einer anderen Ansage.'); return; }
        }
        f[k] = !f[k]; draw();
      }));
      root.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
        f.spitzen = Math.max(1, Math.min((Number(f.spitzen) || 1) + Number(b.dataset.step), SUITS[f.type].maxSpitzen)); draw();
      }));
      const num = (id, key) => { const el = $('#' + id, root); if (el) el.addEventListener('input', () => { f[key] = el.value; refreshPreview(root, f, ctx); }); };
      num('manual', 'manualValue'); num('augen', 'augen');
      $('#save', root).addEventListener('click', () => saveGame(existing, f));
      $('#del', root)?.addEventListener('click', (e) => deleteGame(existing, e.currentTarget));
    });
  };
  draw();
}

function refreshPreview(root, f, ctx) {
  $('.preview', root).innerHTML = previewFor(f, ctx);
  $('#save', root).disabled = !isValid(f);
}

function isValid(f) {
  if (f.kind === 'eingepasst') return true;
  if (f.kind === 'ramsch') return !!f.durchmarsch || (!!f.loser && Number(f.augen) > 0 && Number(f.augen) <= 120);
  return !!f.declarer && !!f.type && f.won !== null && f.won !== undefined;
}

function previewFor(f, ctx) {
  if (!isValid(f)) return '<span class="hint">Bitte alles auswählen.</span>';
  if (f.kind === 'eingepasst') return 'Keine Punkte · <b>löst Bock aus</b>';
  if (f.kind === 'ramsch') {
    if (f.durchmarsch) return ctx.playing.filter((p) => p !== f.durchmarsch).map((p) => `${esc(p)} <b>+120</b>`).join(' · ');
    return `${esc(f.loser)} <b>+${Number(f.augen) * (f.jungfrau ? 2 : 1)}</b>`;
  }
  const v = baseValue(f);
  let mult = 1; const parts = [`Wert ${v}`];
  if (f.kontra) { mult *= 2; parts.push('Kontra ×2'); }
  if (f.re) { mult *= 2; parts.push('Re ×2'); }
  if (ctx.mode === 'bock') { mult *= 2; parts.push('Bock ×2'); }
  const pts = v * mult;
  const who = f.won
    ? ctx.playing.filter((p) => p !== f.declarer).map((p) => `${esc(p)} <b>+${pts}</b>`).join(' · ')
    : `${esc(f.declarer)} <b>+${pts * 2}</b> (verloren ×2)`;
  const bock = (f.type === 'grand' && normalizeSpiel(f).hand) || (f.kontra && f.won) ? '<br><b>löst Bock aus</b>' : '';
  return `<span class="hint">${parts.join(' · ')}</span><br>${who}${bock}`;
}

function cleanGame(f) {
  if (f.kind === 'eingepasst') return { kind: 'eingepasst' };
  if (f.kind === 'ramsch') {
    return f.durchmarsch ? { kind: 'ramsch', durchmarsch: f.durchmarsch, loser: '', augen: 0, jungfrau: false }
      : { kind: 'ramsch', loser: f.loser, augen: Number(f.augen), jungfrau: !!f.jungfrau, durchmarsch: '' };
  }
  const g = normalizeSpiel(f);
  return {
    kind: 'spiel', declarer: g.declarer, type: g.type, spitzen: g.type === 'null' ? 0 : g.spitzen, mitOhne: g.mitOhne || 'mit',
    hand: !!g.hand, schneider: !!g.schneider, schneiderAngesagt: !!g.schneiderAngesagt, schwarz: !!g.schwarz,
    schwarzAngesagt: !!g.schwarzAngesagt, ouvert: !!g.ouvert, kontra: !!g.kontra || !!g.re, re: !!g.re, won: !!g.won,
    manualValue: f.manualValue ? Number(f.manualValue) : null,
  };
}

async function saveGame(existing, f) {
  const r = S.round; const data = cleanGame(f);
  try {
    if (existing) {
      const before = cleanGame(existing);
      await store.updateGame(r.id, existing.id, { ...data, editedAt: Date.now(), editedBy: who() });
      await store.log({ ts: Date.now(), roundId: r.id, gameId: existing.id, action: 'game-edited', ...who(), before, after: data });
    } else {
      const now = Date.now();
      const id = await store.addGame(r.id, { ...data, createdAt: now, createdBy: who() });
      await store.log({ ts: now, roundId: r.id, gameId: id, action: 'game-added', ...who(), after: data });
    }
    closeSheet(); toast(existing ? 'Geändert.' : 'Eingetragen.');
  } catch (e) { toast('Fehler: ' + e.message); }
}

async function deleteGame(existing, btn) {
  if (!btn.dataset.armed) { btn.dataset.armed = '1'; btn.textContent = 'Nochmal tippen zum Löschen'; return; }
  const r = S.round;
  await store.updateGame(r.id, existing.id, { deleted: true, editedAt: Date.now(), editedBy: who() });
  await store.log({ ts: Date.now(), roundId: r.id, gameId: existing.id, action: 'game-deleted', ...who(), before: cleanGame(existing) });
  closeSheet(); toast('Gelöscht.');
}

function openAbortSheet() {
  openSheet(`<h2>Runde abbrechen</h2>
    <p class="hint">Die Runde wird ohne Abrechnung beendet und bleibt im Verlauf sichtbar.</p>
    <input type="password" id="pw" placeholder="Passwort" autocomplete="off">
    <button class="btn primary big danger" id="doAbort">Abbrechen bestätigen</button>`, (root) => {
    $('#doAbort', root).addEventListener('click', async () => {
      if (await sha256($('#pw', root).value.trim()) !== abortPasswordHash) { toast('Falsches Passwort.'); return; }
      const r = S.round;
      await store.endRound(r.id, { status: 'aborted', endedAt: Date.now(), endedBy: who(), totals: S.calc.totals });
      await store.log({ ts: Date.now(), roundId: r.id, action: 'round-aborted', ...who() });
      closeSheet(); toast('Runde abgebrochen.');
    });
  });
}

const ACTION_LABEL = {
  'round-started': 'Runde gestartet', 'round-finished': 'Runde beendet', 'round-aborted': 'Runde abgebrochen',
  'game-added': 'Spiel eingetragen', 'game-edited': 'Spiel geändert', 'game-deleted': 'Spiel gelöscht',
};
function openLogSheet() {
  const items = S.log.map((l) => `<li><div><b>${ACTION_LABEL[l.action] || esc(l.action)}</b> · ${esc(l.by)} (${esc(l.device)}) ${fmtTime(l.ts)}</div>
    ${l.before ? `<div class="hint">vorher: ${esc(describe(l.before))}${l.before.kind === 'spiel' ? `, ${esc(l.before.declarer)} ${l.before.won ? 'gewonnen' : 'verloren'}` : ''}</div>` : ''}
    ${l.after ? `<div class="hint">${l.before ? 'nachher' : 'Spiel'}: ${esc(describe(l.after))}${l.after.kind === 'spiel' ? `, ${esc(l.after.declarer)} ${l.after.won ? 'gewonnen' : 'verloren'}` : ''}</div>` : ''}</li>`).join('');
  openSheet(`<h2>Änderungsprotokoll</h2><ul class="log">${items || '<li class="hint">Noch nichts.</li>'}</ul>`);
}

main();
