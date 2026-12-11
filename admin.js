import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore, doc, getDoc, getDocs, collection, setDoc, writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

const ADMIN_EMAIL = 'vargaaron1994@gmail.com';
const firebaseConfig = {
  apiKey: "AIzaSyC-QBlvnLLWjajTbu02zINRYT-b-mnKH-I",
  authDomain: "f1-tipp-2027-teszt.firebaseapp.com",
  projectId: "f1-tipp-2027-teszt",
  storageBucket: "f1-tipp-2027-teszt.firebasestorage.app",
  messagingSenderId: "933738803255",
  appId: "1:933738803255:web:2435d9402387acee300fb2"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });
const $ = id => document.getElementById(id);
let currentUser = null;
let events = [];
let selectedEvent = null;

function status(message, kind='') {
  const el = $('adminStatus');
  el.textContent = message;
  el.className = `status ${kind}`;
}
function loginStatus(message, kind='') {
  const el = $('loginStatus');
  el.textContent = message;
  el.className = `status ${kind}`;
}
function isAdmin(user) {
  return !!user && user.emailVerified === true &&
    String(user.email || '').toLowerCase() === ADMIN_EMAIL;
}
function parseTime(value) {
  const m = String(value || '').trim().match(/^(\d+):(\d{2})\.(\d{3})$/);
  if (!m || Number(m[2]) >= 60) return null;
  return (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3]);
}
function safeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
function driverObject(id, name) {
  const parts = name.trim().split(/\s+/);
  const familyName = parts.length > 1 ? parts.pop() : parts[0];
  const givenName = parts.length > 1 ? parts.join(' ') : '';
  return { driverId: id.trim(), code: id.trim().slice(0,3).toUpperCase(), givenName, familyName };
}
function setAdminVisible(allowed) {
  $('loginPanel').classList.toggle('hidden', allowed);
  $('adminPanel').classList.toggle('hidden', !allowed);
}
async function loadEvents() {
  const season = Number($('season').value);
  status(`${season} szezon eseményeinek betöltése…`);
  const snap = await getDoc(doc(db, 'officialSchedule', String(season)));
  if (!snap.exists()) throw new Error(`Nem található officialSchedule/${season}. Előbb futtasd a naptárszinkronizálást.`);
  const data = snap.data() || {};
  events = Array.isArray(data.events) ? data.events : [];
  const select = $('event');
  select.innerHTML = '<option value="">Válassz eseményt</option>' +
    events.map(ev => `<option value="${safeText(ev.key)}">${safeText(ev.name || ev.raceName || ev.key)}</option>`).join('');
  $('eventMeta').textContent = `${events.length} esemény · ${data.source || 'Firestore'}`;
  selectedEvent = null;
  clearFields();
  status(`${events.length} esemény betöltve. Válassz egyet.`);
}
function clearFields() {
  ['poleDriverId','poleDriverName','poleTime','winnerDriverId','winnerDriverName'].forEach(id => $(id).value = '');
}
async function loadSelectedResult() {
  const key = $('event').value;
  selectedEvent = events.find(ev => String(ev.key) === key) || null;
  if (!selectedEvent) { clearFields(); return; }
  const snap = await getDoc(doc(db, 'officialResults', key));
  const saved = snap.exists() ? snap.data() : {};
  const q1 = (saved.qualifying || []).find(x => Number(x.position) === 1);
  const win = (saved.results || []).find(x => Number(x.position) === 1);
  const pole = q1?.Driver || {};
  const winner = win?.Driver || {};
  $('poleDriverId').value = pole.driverId || '';
  $('poleDriverName').value = `${pole.givenName || ''} ${pole.familyName || ''}`.trim();
  $('poleTime').value = q1?.Q3 || q1?.SQ3 || q1?.Q2 || q1?.SQ2 || q1?.Q1 || q1?.SQ1 || '';
  $('winnerDriverId').value = winner.driverId || '';
  $('winnerDriverName').value = `${winner.givenName || ''} ${winner.familyName || ''}`.trim();
  $('eventMeta').textContent = `${selectedEvent.name || selectedEvent.raceName} · ${selectedEvent.date || ''} · ${selectedEvent.sprint ? 'Sprint' : 'Nagydíj'}` +
    (saved.manualOverride ? ' · korábban kézzel módosítva' : '');
  status('Az esemény jelenlegi eredménye betöltve. Mentéskor az esemény pontjai újraszámolódnak.');
}
async function recalculateEvent(event, official) {
  const rosterSnap = await getDocs(collection(db, 'leaderboard'));
  const players = rosterSnap.docs.map(d => ({ uid: d.id, ...(d.data() || {}) }));
  if (!players.length) throw new Error('A leaderboard gyűjtemény üres; nincs játékoslista az újrapontozáshoz.');
  const tipsByPlayer = await Promise.all(players.map(async player => {
    const tipSnap = await getDoc(doc(db, 'users', player.uid, 'tips', String(event.key)));
    return { player, tip: tipSnap.exists() ? tipSnap.data() : null };
  }));
  const validTimes = tipsByPlayer
    .map(x => ({ uid: x.player.uid, time: parseTime(x.tip?.poleTime) }))
    .filter(x => x.time !== null);
  const actualTime = parseTime(official.poleTime);
  if (actualTime === null) throw new Error('A pole idő formátuma érvénytelen.');
  const closest = validTimes.length
    ? Math.min(...validTimes.map(x => Math.abs(x.time - actualTime)))
    : null;

  let batch = writeBatch(db), writes = 0, scored = 0;
  const flushIfNeeded = async () => {
    if (writes >= 450) { await batch.commit(); batch = writeBatch(db); writes = 0; }
  };
  for (const { player, tip } of tipsByPlayer) {
    const scoreRef = doc(db, 'users', player.uid, 'scores', String(event.key));
    if (!tip) {
      const old = await getDoc(scoreRef);
      if (old.exists()) { batch.delete(scoreRef); writes++; await flushIfNeeded(); }
      continue;
    }
    const polePoints = tip.poleDriver === official.poleDriverId ? 1 : 0;
    const time = parseTime(tip.poleTime);
    const timePoints = time !== null && closest !== null &&
      Math.abs(time - actualTime) === closest ? 1 : 0;
    const winnerPoints = tip.winnerDriver === official.winnerDriverId ? 2 : 0;
    const bonus = polePoints === 1 && timePoints === 1 && winnerPoints === 2 ? 1 : 0;
    const total = polePoints + timePoints + winnerPoints + bonus;
    batch.set(scoreRef, {
      uid: player.uid,
      raceId: String(event.key),
      raceName: event.name || event.raceName || String(event.key),
      eventType: event.sprint ? 'sprint' : 'gp',
      polePoints, timePoints, winnerPoints, bonus, total,
      year: Number($('season').value),
      scoredAt: serverTimestamp(),
      source: 'admin-manual'
    }, { merge: true });
    writes++; scored++; await flushIfNeeded();
  }
  if (writes) await batch.commit();
  return { players: players.length, scored };
}
async function saveAndScore() {
  if (!isAdmin(currentUser)) throw new Error('Nincs admin jogosultság.');
  if (!selectedEvent) throw new Error('Válassz eseményt.');
  const poleDriverId = $('poleDriverId').value.trim();
  const poleDriverName = $('poleDriverName').value.trim();
  const poleTime = $('poleTime').value.trim();
  const winnerDriverId = $('winnerDriverId').value.trim();
  const winnerDriverName = $('winnerDriverName').value.trim();
  if (!poleDriverId || !poleDriverName || !winnerDriverId || !winnerDriverName || parseTime(poleTime) === null) {
    throw new Error('Töltsd ki a két versenyző azonosítóját és nevét, valamint a pole időt (pl. 1:32.456).');
  }
  $('saveButton').disabled = true;
  status('Hivatalos eredmény mentése…');
  const key = String(selectedEvent.key);
  const resultRef = doc(db, 'officialResults', key);
  const oldSnap = await getDoc(resultRef);
  const old = oldSnap.exists() ? oldSnap.data() : {};
  const qualifying = Array.isArray(old.qualifying) ? old.qualifying.filter(x => Number(x.position) !== 1) : [];
  const results = Array.isArray(old.results) ? old.results.filter(x => Number(x.position) !== 1) : [];
  const poleDriver = driverObject(poleDriverId, poleDriverName);
  const winnerDriver = driverObject(winnerDriverId, winnerDriverName);
  qualifying.push({ position: '1', Driver: poleDriver, Q3: poleTime });
  results.push({ position: '1', Driver: winnerDriver });
  await setDoc(resultRef, {
    season: Number($('season').value), eventKey: key,
    round: Number(selectedEvent.round), sprint: !!selectedEvent.sprint,
    name: selectedEvent.name || selectedEvent.raceName || key,
    qualifying, results,
    manualOverride: true, manualUpdatedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  }, { merge: true });
  status('Eredmény mentve. Pontok újraszámítása…');
  const result = await recalculateEvent(selectedEvent, {
    poleDriverId, poleTime, winnerDriverId
  });
  status(`Kész. ${result.scored} játékos tippje újrapontozva (${result.players} játékos a ranglistában).`, 'ok');
  await loadSelectedResult();
}
$('loginButton').addEventListener('click', async () => {
  $('loginButton').disabled = true;
  try {
    const result = await signInWithPopup(auth, provider);
    if (!isAdmin(result.user)) {
      loginStatus(`Hozzáférés megtagadva. Csak a ${ADMIN_EMAIL} fiók használhatja az adminoldalt.`, 'warning');
    }
  } catch (error) {
    loginStatus(`Belépési hiba: ${error.message}`, 'warning');
  } finally { $('loginButton').disabled = false; }
});
$('logoutButton').addEventListener('click', () => signOut(auth));
$('season').addEventListener('change', () => loadEvents().catch(e => status(e.message, 'warning')));
$('event').addEventListener('change', () => loadSelectedResult().catch(e => status(e.message, 'warning')));
$('reloadButton').addEventListener('click', () => loadEvents().then(loadSelectedResult).catch(e => status(e.message, 'warning')));
$('saveButton').addEventListener('click', async () => {
  try { await saveAndScore(); }
  catch (error) { console.error(error); status(`Hiba: ${error.message}`, 'warning'); }
  finally { $('saveButton').disabled = false; }
});
onAuthStateChanged(auth, async user => {
  currentUser = user;
  if (!user) { setAdminVisible(false); loginStatus('Bejelentkezés szükséges.'); return; }
  if (!isAdmin(user)) {
    setAdminVisible(false);
    loginStatus(`Hozzáférés megtagadva. Csak a ${ADMIN_EMAIL} fiók használhatja az adminoldalt.`, 'warning');
    return;
  }
  setAdminVisible(true);
  $('accountEmail').textContent = user.email;
  try { await loadEvents(); }
  catch (error) { status(`Betöltési hiba: ${error.message}`, 'warning'); }
});
