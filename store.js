import { schottVotes, schottDecision } from './logic.js?v=85';
// Datenspeicher: Firebase Firestore (geteilt, live) oder localStorage (Demo ohne Konfiguration).
// Beide liefern dieselbe Schnittstelle.
import { firebaseConfig } from './config.js?v=85';

const FB = 'https://www.gstatic.com/firebasejs/13.5.0/';

export class RoundActiveError extends Error {}

export async function createStore() {
  const demo = new URLSearchParams(location.search).has('demo');
  if (!demo && firebaseConfig && firebaseConfig.projectId) return createFirebaseStore();
  return createLocalStore();
}

// ---------------------------------------------------------------- Firebase
async function createFirebaseStore() {
  const { initializeApp } = await import(FB + 'firebase-app.js');
  const fs = await import(FB + 'firebase-firestore.js');
  const app = initializeApp(firebaseConfig);
  const db = fs.initializeFirestore(app, {
    localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
  });
  const stateRef = fs.doc(db, 'meta', 'state');
  const roundRef = (id) => fs.doc(db, 'rounds', id);
  const gamesCol = (id) => fs.collection(db, 'rounds', id, 'games');
  const snapList = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  return {
    mode: 'firebase',
    onState(cb) { return fs.onSnapshot(stateRef, (s) => cb(s.exists() ? s.data() : {})); },
    onReset(cb) { return fs.onSnapshot(fs.doc(db, 'meta', 'reset'), (s) => cb(s.exists() ? s.data().at : 0)); },
    onRound(id, cb) { return fs.onSnapshot(roundRef(id), (s) => cb(s.exists() ? { id: s.id, ...s.data() } : null)); },
    onGames(id, cb) {
      return fs.onSnapshot(fs.query(gamesCol(id), fs.orderBy('seq')), (s) => cb(snapList(s)));
    },
    onRounds(cb) {
      return fs.onSnapshot(fs.query(fs.collection(db, 'rounds'), fs.orderBy('startedAt', 'desc')), (s) => cb(snapList(s)));
    },
    onLog(roundId, cb) {
      const q = fs.query(fs.collection(db, 'log'), fs.where('roundId', '==', roundId));
      return fs.onSnapshot(q, (s) => cb(snapList(s).sort((a, b) => b.ts - a.ts)));
    },
    async startRound(round) {
      const ref = fs.doc(fs.collection(db, 'rounds'));
      await fs.runTransaction(db, async (tx) => {
        const st = await tx.get(stateRef);
        const sd = st.exists() ? st.data() : {};
        if (sd.activeRoundId) {
          const cur = await tx.get(roundRef(sd.activeRoundId));
          if (cur.exists() && cur.data().status === 'active') throw new RoundActiveError();
        }
        // Abend: neue Runde gehört zum laufenden Abend, sonst beginnt ein neuer Abend.
        let evRef = sd.eveningId ? fs.doc(db, 'evenings', sd.eveningId) : null;
        let ev = evRef ? await tx.get(evRef) : null;
        if (!ev || !ev.exists() || ev.data().endedAt) { evRef = fs.doc(fs.collection(db, 'evenings')); ev = null; }
        const roundNo = (ev ? ev.data().roundCount || 0 : 0) + 1;
        if (ev) tx.update(evRef, { roundCount: roundNo });
        else tx.set(evRef, { startedAt: round.startedAt, roundCount: 1, startedBy: round.startedBy || null });
        tx.set(ref, { ...round, eveningId: evRef.id, roundNo });
        tx.set(stateRef, { ...sd, activeRoundId: ref.id, eveningId: evRef.id });
      });
      return ref.id;
    },
    onEvening(id, cb) { return fs.onSnapshot(fs.doc(db, 'evenings', id), (s) => cb(s.exists() ? { id: s.id, ...s.data() } : null)); },
    async endEvening(id, by) {
      await fs.runTransaction(db, async (tx) => {
        const st = await tx.get(stateRef); const sd = st.exists() ? st.data() : {};
        if (sd.activeRoundId) {
          const cur = await tx.get(roundRef(sd.activeRoundId));
          if (cur.exists() && cur.data().status === 'active') throw new RoundActiveError();
        }
        tx.update(fs.doc(db, 'evenings', id), { endedAt: Date.now(), endedBy: by });
        tx.set(stateRef, { ...sd, activeRoundId: null, eveningId: null });
      });
    },
    async addGame(roundId, game) {
      // Laufende Nummer per Transaktion, damit zwei Handys gleichzeitig nicht kollidieren.
      const ref = fs.doc(gamesCol(roundId));
      await fs.runTransaction(db, async (tx) => {
        const r = await tx.get(roundRef(roundId));
        if (!r.exists() || r.data().status !== 'active') throw new Error('Runde ist nicht mehr aktiv.');
        const seq = (r.data().gameCount || 0) + 1;
        tx.update(roundRef(roundId), { gameCount: seq });
        tx.set(ref, { ...game, seq });
      });
      return ref.id;
    },
    async updateGame(roundId, gameId, patch) {
      await fs.updateDoc(fs.doc(db, 'rounds', roundId, 'games', gameId), patch);
    },
    async endRound(roundId, patch) {
      return fs.runTransaction(db, async (tx) => {
        const r = await tx.get(roundRef(roundId));
        const st = await tx.get(stateRef);
        if (!r.exists() || r.data().status !== 'active') return false;
        tx.update(roundRef(roundId), patch);
        if (st.exists() && st.data().activeRoundId === roundId) tx.set(stateRef, { ...st.data(), activeRoundId: null });
        return true;
      });
    },
    async log(entry) { await fs.addDoc(fs.collection(db, 'log'), entry); },
    onSchott(cb) { return fs.onSnapshot(fs.collection(db, 'schott'), (s) => cb(snapList(s).sort((a, b) => b.createdAt - a.createdAt))); },
    async addSchott(entry) { const ref = await fs.addDoc(fs.collection(db, 'schott'), entry); return ref.id; },
    async voteSchott(id, name, yes) {
      const ref = fs.doc(db, 'schott', id);
      await fs.runTransaction(db, async (tx) => {
        const d = await tx.get(ref); if (!d.exists()) return;
        tx.update(ref, schottVote(d.data(), name, yes));
      });
    },
    onSeason(cb) { return fs.onSnapshot(fs.doc(db, 'meta', 'season'), (s) => cb(s.exists() ? s.data() : null)); },
    async setSeason(data) { await fs.setDoc(fs.doc(db, 'meta', 'season'), data); },
    onKasse(cb) { return fs.onSnapshot(fs.doc(db, 'meta', 'kasse'), (s) => cb(s.exists() ? s.data().entries || {} : {}, s.exists() ? s.data().updated || 0 : 0)); },
    async addKasse(id, entry) { await fs.setDoc(fs.doc(db, 'meta', 'kasse'), { entries: { [id]: entry }, updated: Date.now() }, { merge: true }); },
  };
}

/** Stimme für einen Shot: gewichtete Mehrheit der Anwesenden (Betroffener 80 %). */
export function schottVote(d, name, yes) {
  if (d.status !== 'pending' || !d.required.includes(name)) return {};
  const votes = { ...schottVotes(d), [name]: yes };
  const status = schottDecision(d.required, votes, d.player);
  return status === 'pending' ? { votes } : { votes, status, decidedAt: Date.now() };
}

// ---------------------------------------------------------------- localStorage (Demo)
function createLocalStore() {
  const KEY = 'skat-demo-db';
  const load = () => JSON.parse(localStorage.getItem(KEY) || '{"state":{},"rounds":{},"games":{},"log":[]}');
  const listeners = new Set();
  const save = (db) => { localStorage.setItem(KEY, JSON.stringify(db)); listeners.forEach((l) => l()); };
  window.addEventListener('storage', (e) => { if (e.key === KEY) listeners.forEach((l) => l()); });
  const sub = (fn) => { const l = () => fn(load()); listeners.add(l); setTimeout(l); return () => listeners.delete(l); };
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

  return {
    mode: 'local',
    onState: (cb) => sub((db) => cb(db.state)),
    onReset: (cb) => sub((db) => cb(db.reset || 0)),
    onRound: (id, cb) => sub((db) => cb(db.rounds[id] ? { id, ...db.rounds[id] } : null)),
    onGames: (id, cb) => sub((db) => cb(Object.entries(db.games[id] || {}).map(([gid, g]) => ({ id: gid, ...g })).sort((a, b) => a.seq - b.seq))),
    onRounds: (cb) => sub((db) => cb(Object.entries(db.rounds).map(([id, r]) => ({ id, ...r })).sort((a, b) => b.startedAt - a.startedAt))),
    onLog: (rid, cb) => sub((db) => cb(db.log.filter((l) => l.roundId === rid).sort((a, b) => b.ts - a.ts))),
    async startRound(round) {
      const db = load();
      const a = db.state.activeRoundId;
      if (a && db.rounds[a]?.status === 'active') throw new RoundActiveError();
      const id = uid();
      db.evenings ||= {};
      let ev = db.state.eveningId && db.evenings[db.state.eveningId];
      if (!ev || ev.endedAt) { db.state.eveningId = uid(); ev = db.evenings[db.state.eveningId] = { startedAt: round.startedAt, roundCount: 0 }; }
      ev.roundCount += 1;
      db.rounds[id] = { ...round, eveningId: db.state.eveningId, roundNo: ev.roundCount }; db.state.activeRoundId = id; save(db); return id;
    },
    onEvening: (id, cb) => sub((db) => cb(db.evenings?.[id] ? { id, ...db.evenings[id] } : null)),
    async endEvening(id, by) {
      const db = load(); const a = db.state.activeRoundId;
      if (a && db.rounds[a]?.status === 'active') throw new RoundActiveError();
      Object.assign(db.evenings[id], { endedAt: Date.now(), endedBy: by }); db.state = { ...db.state, activeRoundId: null, eveningId: null }; save(db);
    },
    async addGame(rid, game) {
      const db = load(); const r = db.rounds[rid];
      if (!r || r.status !== 'active') throw new Error('Runde ist nicht mehr aktiv.');
      r.gameCount = (r.gameCount || 0) + 1;
      const id = uid(); (db.games[rid] ||= {})[id] = { ...game, seq: r.gameCount }; save(db); return id;
    },
    async updateGame(rid, gid, patch) { const db = load(); Object.assign(db.games[rid][gid], patch); save(db); },
    async endRound(rid, patch) {
      const db = load(); if (db.rounds[rid]?.status !== 'active') return false;
      Object.assign(db.rounds[rid], patch);
      if (db.state.activeRoundId === rid) db.state.activeRoundId = null; save(db); return true;
    },
    async log(entry) { const db = load(); db.log.push({ id: uid(), ...entry }); save(db); },
    onSchott: (cb) => sub((db) => cb(Object.entries(db.schott || {}).map(([id, x]) => ({ id, ...x })).sort((a, b) => b.createdAt - a.createdAt))),
    async addSchott(entry) { const db = load(); const id = uid(); (db.schott ||= {})[id] = entry; save(db); return id; },
    async voteSchott(id, name, yes) { const db = load(); Object.assign(db.schott[id], schottVote(db.schott[id], name, yes)); save(db); },
    onSeason: (cb) => sub((db) => cb(db.season || null)),
    async setSeason(data) { const db = load(); db.season = data; save(db); },
    onKasse: (cb) => sub((db) => cb(db.kasse || {}, db.kasseUpdated || 0)),
    async addKasse(id, entry) { const db = load(); db.kasse ||= {}; db.kasse[id] = { ...(db.kasse[id] || {}), ...entry }; db.kasseUpdated = Date.now(); save(db); },
  };
}
