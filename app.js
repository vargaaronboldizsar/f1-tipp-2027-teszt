// -----------------------------------------------------------------------------
// 1. Firebase inicializálása és közös segédfüggvények
// -----------------------------------------------------------------------------
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, linkWithCredential, EmailAuthProvider } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  getDocs,
  collection,
  setDoc,
  serverTimestamp,
  writeBatch,
  query,
  where,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js';
import { getStorage, ref as storageRef, getDownloadURL } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js';
import { buildLeaderboard, getPlayerSeasonStats } from './scoring.js';
import { CIRCUIT_SEED } from './circuit-seed-data.js';

const firebaseConfig = {
  apiKey: "AIzaSyC-QBlvnLLWjajTbu02zINRYT-b-mnKH-I",
  authDomain: "f1-tipp-2027-teszt.firebaseapp.com",
  projectId: "f1-tipp-2027-teszt",
  storageBucket: "f1-tipp-2027-teszt.firebasestorage.app",
  messagingSenderId: "933738803255",
  appId: "1:933738803255:web:2435d9402387acee300fb2"
};

const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app), provider = new GoogleAuthProvider();
const storage = getStorage(app);
const functions = getFunctions(app, 'us-central1');
const claim2026Import = httpsCallable(functions, 'claim2026Import');
const claim2026Attempts = new Set();
let currentUser = null;
let myGroupsUnsubscribe = null;
let myGroupsRenderVersion = 0;
let pendingGoogleCredential = null;
// A ranglista/statisztika állapotváltozói a navigációs események előtt inicializálódjanak.
let statsSnapshotData = { users: [], scores: [], leaderboard: [], events: [], components: [], officialEvents: null, tipsByEvent: {} };
let statsGroupMode = 'personal';
let statsSelectedGroupId = '';
let statsGroups = [];
let statsGroupMemberUids = null;
let statsSelectedMembers = [];
let officialStatsPromise = null; // A hivatalos statisztikák promise-a minden függvényhívás előtt inicializálódik.
const $ = id => document.getElementById(id);
function statsEsc(value) { return safeText(String(value ?? '—')); }
const teamColors = {
  ferrari:     '#e8002d',
  mclaren:     '#ff8000',
  mercedes:    '#00d7b8',
  redbull:     '#3671c6',
  williams:    '#1868db',
  astonmartin: '#229971',
  alpine:      '#0093cc',
  racingbulls: '#6692ff',
  audi:        '#e0002b',
  haas:        '#ffffff'
};

function applyTeamTheme() {
  const team = $('teamSelect').value;
  const standard = $('standardTheme').checked;
  const color = standard ? '#e10600' : (teamColors[team] || '#e10600');

  // A csapatválasztás csak az akcentusszínt állítja; az APEX fő CTA-színe állandó marad.
  document.documentElement.style.setProperty('--team-color', color);
  document.documentElement.style.setProperty('--team-color-soft', `color-mix(in srgb, ${color} 10%, transparent)`);
  document.documentElement.style.setProperty('--team-color-border', `color-mix(in srgb, ${color} 38%, var(--line))`);
  document.documentElement.style.setProperty('--focus-ring', `color-mix(in srgb, ${color} 65%, white)`);
}

$('teamSelect')?.addEventListener('change', applyTeamTheme);
$('standardTheme')?.addEventListener('change', applyTeamTheme);

applyTeamTheme();

// A világos/sötét megjelenés külön beállítás a meglévő csapatszín-témától.
const APPEARANCE_STORAGE_KEY = 'apex-appearance-mode';
let appearanceMode = 'system';
function resolvedAppearance(mode = appearanceMode) {
  if (mode === 'light' || mode === 'dark') return mode;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function renderAppearance() {
  const resolved = resolvedAppearance();
  document.documentElement.dataset.appearance = resolved;
  document.documentElement.dataset.appearanceMode = appearanceMode;
  const icon = $('appearanceToggleIcon');
  const label = $('appearanceToggleLabel');
  const modeSelect = $('appearanceModeSelect');
  if (icon) icon.textContent = resolved === 'dark' ? '☾' : '☀';
  if (label) label.textContent = appearanceMode === 'system' ? 'Rendszer' : (resolved === 'dark' ? 'Sötét' : 'Világos');
  if (modeSelect && modeSelect.value !== appearanceMode) modeSelect.value = appearanceMode;
  const themeColor = resolved === 'dark' ? '#050a0e' : '#f3f6f8';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor);
}
function setAppearanceMode(mode, {persist = false} = {}) {
  appearanceMode = ['system','light','dark'].includes(mode) ? mode : 'system';
  renderAppearance();
  if (currentUser && persist) {
    setDoc(doc(db, 'users', currentUser.uid), { appearanceMode, updatedAt: serverTimestamp() }, { merge: true })
      .then(() => toast('Megjelenési beállítás mentve a profilodba.'))
      .catch(error => toast('A megjelenés nem menthető: ' + error.message));
  } else if (!currentUser && persist) {
    try { localStorage.setItem(APPEARANCE_STORAGE_KEY, appearanceMode); } catch (_) {}
  }
}
try {
  const localAppearance = localStorage.getItem(APPEARANCE_STORAGE_KEY);
  setAppearanceMode(['light','dark'].includes(localAppearance) ? localAppearance : 'system');
} catch (_) { setAppearanceMode('system'); }
$('appearanceToggle')?.addEventListener('click', () => {
  const next = resolvedAppearance() === 'dark' ? 'light' : 'dark';
  setAppearanceMode(next, {persist:true});
});
$('appearanceModeSelect')?.addEventListener('change', event => setAppearanceMode(event.target.value, {persist:true}));
const systemAppearanceQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
systemAppearanceQuery?.addEventListener?.('change', () => { if (appearanceMode === 'system') renderAppearance(); });

function toast(message) { const t = $('toast'); t.textContent = message; t.classList.remove('hidden'); clearTimeout(window.__toastTimer); window.__toastTimer = setTimeout(() => t.classList.add('hidden'), 4200); }

async function tryClaim2026Import(user) {
  if (!user?.email || !user.emailVerified) return;
  const attemptKey = `${user.uid}:${user.email.toLowerCase()}`;
  if (claim2026Attempts.has(attemptKey)) return;
  claim2026Attempts.add(attemptKey);
  try {
    const result = await claim2026Import({});
    if (result?.data?.claimed) {
      toast('A 2026-os korábbi tippjeid és pontjaid hozzákapcsolódtak a fiókodhoz.');
      await loadScoreboard();
    }
  } catch (error) {
    // A hiányzó vagy még nem telepített claim funkció nem akadályozhatja a belépést.
    console.info('2026-os import-hozzárendelés most nem futott le:', error?.message || error);
    claim2026Attempts.delete(attemptKey);
  }
}
// -----------------------------------------------------------------------------
// 2. Profilbeállítások mentése, Google-bejelentkezés és munkamenet kezelése
// -----------------------------------------------------------------------------


$('saveProfileButton')?.addEventListener('click', async () => {
  if (!currentUser) {
    toast('Előbb jelentkezz be.');
    return;
  }

  const username = $('username').value.trim();

  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    $('profileStatus').textContent =
      'A felhasználónév 3–24 karakter legyen: betűk, számok vagy aláhúzás.';
    $('username').focus();
    return;
  }

  const data = {
    username,
    team: $('teamSelect').value,
    themeMode: $('standardTheme').checked ? 'standard' : 'team',
    favoriteDriver: $('driverSelect').value,
    helmetId: selectedHelmetId,
    displayName: username,
    email: currentUser.email || '',
    photoURL: currentUser.photoURL || '',
    notificationPrefs: {
      emailEnabled: $('emailNotificationsEnabled').checked,
      emailNewsTeam: $('emailNewsTeam').checked,
      emailNewsDriver: $('emailNewsDriver').checked,
      emailRaceReminders: $('emailRaceReminders').checked,
      pushEnabled: $('pushNotificationsEnabled').checked,
      pushNewsTeam: $('pushNewsTeam').checked,
      pushNewsDriver: $('pushNewsDriver').checked,
      pushRaceReminders: $('pushRaceReminders').checked
    },
    updatedAt: serverTimestamp()
  };

  try {
    await setDoc(doc(db, 'users', currentUser.uid), data, { merge: true });

    $('headerName').textContent = username;
    $('headerTeam').textContent = data.team.toUpperCase() + ' SZURKOLÓ';
    updateProfileIdentity(data);
    syncNotificationPreferenceUI();
    toast('Profil és értesítési beállítások elmentve.');
  } catch (e) {
    $('profileStatus').textContent = 'Mentési hiba: ' + e.message;
  }
});


function syncNotificationPreferenceUI(){
  const emailOn=$('emailNotificationsEnabled')?.checked, pushOn=$('pushNotificationsEnabled')?.checked;
  $('emailNotificationOptions')?.classList.toggle('is-disabled',!emailOn);
  $('pushNotificationOptions')?.classList.toggle('is-disabled',!pushOn);
  ['emailNewsTeam','emailNewsDriver','emailRaceReminders'].forEach(id=>{const el=$(id);if(el)el.disabled=!emailOn;});
  ['pushNewsTeam','pushNewsDriver','pushRaceReminders'].forEach(id=>{const el=$(id);if(el)el.disabled=!pushOn;});
}
['emailNotificationsEnabled','pushNotificationsEnabled'].forEach(id=>$(id)?.addEventListener('change',syncNotificationPreferenceUI));
syncNotificationPreferenceUI();

// Mobilos Google-átirányítás eredményének feldolgozása az oldal visszatérésekor.
getRedirectResult(auth).then((result) => {
  if (result?.user) {
    currentUser = result.user;
    $('loginOverlay')?.classList.add('hidden');
    $('loginOpen')?.classList.add('hidden');
    $('logoutButton')?.classList.remove('hidden');
  }
}).catch((error) => {
  console.error('Google redirect belépési hiba:', error);
  if ($('loginStatus')) showAuthStatus(authMessage(error), true);
});

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  // A kijelentkezett állapot ne nyissa meg automatikusan a belépési modalt.
  // A modal csak a fejléc Belépés gombjára kattintva jelenjen meg.
  if (user) $('loginOverlay')?.classList.add('hidden');

  $('loginOpen').classList.toggle('hidden', !!user);
  $('logoutButton').classList.toggle('hidden', !user);
  $('profileNavButton')?.classList.remove('hidden');

  $('headerName').textContent = user?.displayName || 'Vendég';
  $('headerTeam').textContent = user ? 'F1 Tipp 2026' : 'Jelentkezz be';

  const av = $('headerAvatar');

  if (user?.photoURL) {
    av.src = user.photoURL;
    av.classList.remove('hidden');
  } else {
    av.removeAttribute('src');
    av.classList.add('hidden');
  }

  if (!user) {
    let guestMode = 'system';
    try { const saved = localStorage.getItem(APPEARANCE_STORAGE_KEY); if (['light','dark'].includes(saved)) guestMode = saved; } catch (_) {}
    setAppearanceMode(guestMode);
    $('accountProvidersStatus').textContent = 'A belépési módok megtekintéséhez jelentkezz be.';
    $('linkedAccountEmail').value = '';
    return;
  }

  try {
    const snap = await getDoc(doc(db, 'users', user.uid));

    if (snap.exists()) {
      const d = snap.data();
      setAppearanceMode(['light','dark'].includes(d.appearanceMode) ? d.appearanceMode : 'system');
      $('linkedAccountEmail').value = user.email || '';
      updateAccountProviderStatus(user);

      $('username').value = d.username || '';
      const np = d.notificationPrefs || {};
      $('emailNotificationsEnabled').checked = !!np.emailEnabled;
      $('emailNewsTeam').checked = np.emailNewsTeam !== false;
      $('emailNewsDriver').checked = np.emailNewsDriver !== false;
      $('emailRaceReminders').checked = np.emailRaceReminders !== false;
      $('pushNotificationsEnabled').checked = !!np.pushEnabled;
      $('pushNewsTeam').checked = np.pushNewsTeam !== false;
      $('pushNewsDriver').checked = np.pushNewsDriver !== false;
      $('pushRaceReminders').checked = np.pushRaceReminders !== false;
      syncNotificationPreferenceUI();
      $('headerName').textContent = d.username || user.displayName || 'Versenyző';
      $('headerTeam').textContent = d.team
        ? d.team.toUpperCase() + ' SZURKOLÓ'
        : 'F1 Tipp 2026';

      $('teamSelect').value = d.team || 'ferrari';
      $('driverSelect').value = d.favoriteDriver || 'leclerc';
      $('standardTheme').checked = d.themeMode !== 'team';
      selectedHelmetId = d.helmetId || 'schumacher-2000';
      applyTeamTheme();
      updateProfileIdentity(d);
    } else {
      await setDoc(doc(db, 'users', user.uid), {
        username: '',
        email: user.email || '',
        photoURL: user.photoURL || '',
        team: 'ferrari',
        themeMode: 'standard',
        appearanceMode: 'system',
        favoriteDriver: 'leclerc',
        helmetId: 'schumacher-2000',
        notificationPrefs: {emailEnabled:false,emailNewsTeam:true,emailNewsDriver:true,emailRaceReminders:true,pushEnabled:false,pushNewsTeam:true,pushNewsDriver:true,pushRaceReminders:true},
        updatedAt: serverTimestamp()
      }, { merge: true });

      setAppearanceMode('system');
      $('linkedAccountEmail').value = user.email || '';
      updateAccountProviderStatus(user);
      $('teamSelect').value = 'ferrari';
      $('driverSelect').value = 'leclerc';
      $('standardTheme').checked = true;
      selectedHelmetId = 'schumacher-2000';
      applyTeamTheme();
      updateProfileIdentity({username:'',team:'ferrari',favoriteDriver:'leclerc',helmetId:selectedHelmetId});
    }
    await tryClaim2026Import(user);
  } catch (e) {
    console.warn('Profilbetöltési hiba', e);
    toast('A bejelentkezés sikerült, de a profiladatok most nem tölthetők be.');
  }
});

$('loginOpen')?.addEventListener('click', () => { $('loginOverlay').classList.remove('hidden'); $('loginStatus').textContent = ''; });
$('headerAvatar')?.addEventListener('click', () => openSection('profile'));
$('headerAvatar')?.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSection('profile'); } });
$('loginCancel')?.addEventListener('click', () => $('loginOverlay').classList.add('hidden'));

function updateAccountProviderStatus(user) {
  const providers = (user?.providerData || []).map(item => item.providerId);
  const hasPassword = providers.includes('password');
  const hasGoogle = providers.includes('google.com');
  const status = $('accountProvidersStatus');
  const button = $('linkEmailPasswordButton');
  const email = $('linkedAccountEmail');
  if (status) status.textContent = `Kapcsolt belépési módok: ${[hasGoogle ? 'Google' : '', hasPassword ? 'E-mail/jelszó' : ''].filter(Boolean).join(' · ') || 'nincs megjeleníthető szolgáltató'}.`;
  if (button) button.disabled = hasPassword;
  if (button) button.textContent = hasPassword ? 'E-mail/jelszó már hozzá van kapcsolva' : 'E-mail/jelszó hozzákapcsolása';
  if (email && user?.email) email.value = user.email;
}
$('linkEmailPasswordButton')?.addEventListener('click', async () => {
  const status = $('accountLinkStatus');
  const button = $('linkEmailPasswordButton');
  if (!currentUser) { if (status) status.textContent = 'A művelethez előbb jelentkezz be.'; return; }
  if (currentUser.providerData.some(item => item.providerId === 'password')) { if (status) status.textContent = 'Ehhez a fiókhoz már tartozik e-mail/jelszavas belépés.'; return; }
  const email = currentUser.email || '';
  const password = $('linkedAccountPassword').value;
  if (!email) { if (status) status.textContent = 'Ehhez a Google-fiókhoz nem érhető el e-mail-cím.'; return; }
  if (password.length < 8) { if (status) status.textContent = 'A jelszó legalább 8 karakter legyen.'; $('linkedAccountPassword').focus(); return; }
  button.disabled = true;
  if (status) status.textContent = 'Belépési mód hozzákapcsolása…';
  try {
    const credential = EmailAuthProvider.credential(email, password);
    const result = await linkWithCredential(currentUser, credential);
    currentUser = result.user;
    $('linkedAccountPassword').value = '';
    updateAccountProviderStatus(result.user);
    if (status) status.textContent = 'Sikeresen hozzákapcsoltuk az e-mail/jelszó belépést ehhez az APEX-fiókhoz. A profilod és a korábbi pontjaid ugyanazon a fiókon maradnak.';
  } catch (error) {
    const messages = {
      'auth/email-already-in-use': 'Ez az e-mail-cím már egy másik Firebase-fiókhoz tartozik. Nem vontuk össze automatikusan a fiókokat.',
      'auth/credential-already-in-use': 'Ez a belépési adat már egy másik fiókhoz van kapcsolva.',
      'auth/weak-password': 'A jelszó túl gyenge. Legalább 8 karakteres jelszót adj meg.',
      'auth/requires-recent-login': 'Biztonsági okból jelentkezz ki, majd vissza, és próbáld újra.'
    };
    if (status) status.textContent = messages[error.code] || authMessage(error);
  } finally { button.disabled = false; updateAccountProviderStatus(currentUser); }
});

function setAuthMode(mode) {
  const registering = mode === 'register';
  $('authModeTitle').textContent = registering ? 'Fiók létrehozása' : 'Belépés a tippjátékba';
  $('authModeDescription').textContent = registering
    ? 'Regisztrálj e-mail-címmel. A címedre megerősítő levelet küldünk.'
    : 'Lépj be Google-fiókkal vagy e-mail-címmel.';
  $('emailAuthSubmit').textContent = registering ? 'Regisztráció' : 'Bejelentkezés';
  $('authModeToggle').textContent = registering ? 'Már van fiókod? Bejelentkezés' : 'Még nincs fiókod? Regisztráció';
  $('passwordHint').textContent = registering ? 'Legalább 8 karakter' : '';
  $('authMode').value = mode;
  $('loginStatus').textContent = '';
  $('loginStatus').classList.remove('error');
}
function authMessage(error) {
  const messages = {
    'auth/invalid-email': 'Érvénytelen e-mail-cím.',
    'auth/missing-password': 'Add meg a jelszavad.',
    'auth/weak-password': 'A jelszó legalább 8 karakter legyen.',
    'auth/email-already-in-use': 'Ezzel az e-mail-címmel már létezik fiók. Próbálj belépni vagy használd a Google-belépést.',
    'auth/invalid-credential': 'Hibás e-mail-cím vagy jelszó.',
    'auth/user-not-found': 'Nem található ilyen fiók.',
    'auth/wrong-password': 'Hibás jelszó.',
    'auth/popup-closed-by-user': 'A Google-belépési ablak bezárult.',
    'auth/popup-blocked': 'A böngésző blokkolta a felugró ablakot. Engedélyezd a felugró ablakokat, vagy próbáld újra.',
    'auth/unauthorized-domain': 'Ez a webcím nincs engedélyezve a Firebase Authenticationben.',
    'auth/account-exists-with-different-credential': 'Ehhez az e-mail-címhez már másik belépési mód tartozik. Lépj be azzal, majd kapcsold össze a fiókokat.',
    'auth/too-many-requests': 'Túl sok próbálkozás történt. Kérjük, várj néhány percet.',
    'auth/network-request-failed': 'Hálózati hiba. Ellenőrizd az internetkapcsolatot, majd próbáld újra.'
  };
  return messages[error.code] || ('Sikertelen művelet: ' + (error.code || error.message));
}
function showAuthStatus(message, isError = false) {
  $('loginStatus').textContent = message;
  $('loginStatus').classList.toggle('error', isError);
}

$('authModeToggle')?.addEventListener('click', () => setAuthMode($('authMode').value === 'register' ? 'login' : 'register'));
$('loginButton')?.addEventListener('click', async () => {
  const b = $('loginButton');
  b.disabled = true;
  showAuthStatus('Kapcsolódás a Google-fiókhoz…');
  try {
    // A Firebase böngészős alapértelmezett local persistence beállítását használjuk.
    // Fontos: a popupot közvetlenül a kattintási eseményből indítjuk, előtte nincs await,
    // mert iOS Safariban az előzetes aszinkron művelet elveszítheti a popup user-gesture jogosultságát.
    let result;
    try {
      result = await signInWithPopup(auth, provider);
    } catch (popupError) {
      // Csak ha a böngésző ténylegesen blokkolja a popupot, térünk át teljes oldalas OAuth-ra.
      if (popupError.code === 'auth/popup-blocked') {
        showAuthStatus('A böngésző blokkolta a felugró ablakot, átirányítás a Google-belépéshez…');
        await signInWithRedirect(auth, provider);
        return;
      }
      throw popupError;
    }
    if (!result?.user) throw new Error('A Google-belépés nem adott vissza felhasználót.');
    currentUser = result.user;
    await result.user.getIdToken(true);
    $('loginOverlay').classList.add('hidden');
    $('loginOpen').classList.add('hidden');
    $('logoutButton').classList.remove('hidden');
    $('headerName').textContent = result.user.displayName || result.user.email || 'Versenyző';
    $('headerTeam').textContent = 'Bejelentkezve';
  } catch (e) {
    if (e.code === 'auth/account-exists-with-different-credential') {
      pendingGoogleCredential = GoogleAuthProvider.credentialFromError(e);
      showAuthStatus('Ehhez az e-mail-címhez már tartozik fiók. Jelentkezz be azzal az e-mail/jelszó párossal, és a Google-belépést hozzákapcsoljuk.', true);
      setAuthMode('login');
    } else {
      showAuthStatus(authMessage(e), true);
    }
  } finally { b.disabled = false; }
});
$('emailAuthForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('emailAuthSubmit');
  const email = $('authEmail').value.trim();
  const password = $('authPassword').value;
  const registering = $('authMode').value === 'register';
  button.disabled = true;
  showAuthStatus(registering ? 'Fiók létrehozása…' : 'Bejelentkezés…');
  try {
    if (registering) {
      const result = await createUserWithEmailAndPassword(auth, email, password);
      await sendEmailVerification(result.user);
      showAuthStatus('A regisztráció sikerült. Küldtünk egy megerősítő e-mailt: ' + email);
    } else {
      const result = await signInWithEmailAndPassword(auth, email, password);
      if (pendingGoogleCredential) {
        await linkWithCredential(result.user, pendingGoogleCredential);
        pendingGoogleCredential = null;
        showAuthStatus('A Google-belépést sikeresen hozzákapcsoltuk a meglévő fiókodhoz.');
      } else {
        $('loginOverlay').classList.add('hidden');
      }
    }
  } catch (e) {
    showAuthStatus(authMessage(e), true);
  } finally { button.disabled = false; }
});
$('passwordResetButton')?.addEventListener('click', async () => {
  const email = $('authEmail').value.trim();
  if (!email) { showAuthStatus('Előbb add meg az e-mail-címedet.'); $('authEmail').focus(); return; }
  try {
    await sendPasswordResetEmail(auth, email);
    showAuthStatus('Ha létezik fiók ezzel a címmel, elküldtük a jelszó-visszaállító levelet.');
  } catch (e) { showAuthStatus(authMessage(e), true); }
});
setAuthMode('login');
$('logoutButton')?.addEventListener('click', async () => {
  try {
    await signOut(auth);
    toast('Sikeresen kijelentkeztél.');
  }
  catch (e) {
    toast('Kijelentkezési hiba: ' + e.message);
  }
});

// 2026-os versenynaptár: Jolpica F1 API. A felhasználói banner/gumi adatok Firestore-ból felülírhatók.
// -----------------------------------------------------------------------------
// 3. Versenyadatok, pályaprofilok, időjárás és visszaszámláló
// -----------------------------------------------------------------------------
const API_BASE = 'https://api.jolpi.ca/ergast/f1';
const trackProfiles = {
  // A pályaadatok közül csak a menetrend/API által szolgáltatott alapadatokat tartjuk meg.
  // A négy mérnöki jellemzőhöz nincs hiteles, egységes 1–4-es forrásérték, ezért nem pontozzuk őket.
  'americas': { length: 5.513, corners: 20, laps: 56, lat: 30.1328, lon: -97.6411, timezone: 'America/Chicago' },
  'rodriguez': { length: 4.304, corners: 17, laps: 71, lat: 19.4042, lon: -99.0907, timezone: 'America/Mexico_City' },
  'interlagos': { length: 4.309, corners: 15, laps: 71, lat: -23.7036, lon: -46.6997, timezone: 'America/Sao_Paulo' },
  'vegas': { length: 6.201, corners: 17, laps: 50, lat: 36.1147, lon: -115.1728, timezone: 'America/Los_Angeles' },
  'losail': { length: 5.419, corners: 16, laps: 57, lat: 25.49, lon: 51.4542, timezone: 'Asia/Qatar' },
  'yas_marina': { length: 5.281, corners: 16, laps: 58, lat: 24.4672, lon: 54.6031, timezone: 'Asia/Dubai' }
};
function profileFor(race) {
  const id = (race.Circuit?.circuitId || '').toLowerCase();
  return trackProfiles[id] || {
    length: null, corners: null, laps: null,
    lat: Number(race.Circuit?.Location?.lat) || 0,
    lon: Number(race.Circuit?.Location?.long) || 0,
    timezone: 'auto'
  };
}
// Forrásolt pályaprofilok a Firestore circuitProfiles kollekcióból.
// A jellemzők minőségi leírások, nem pontszámok; a forráslink minden profilon megjelenik.
async function setTraitRows(profile) {
  const rows = [...document.querySelectorAll('.bars .bar-row')];
  if (!document.getElementById('apex-trait-score-style')) {
    const style = document.createElement('style');
    style.id = 'apex-trait-score-style';
    style.textContent = `
      .bars .bar-row { grid-template-columns: minmax(105px, .95fr) minmax(70px, 1fr) 44px; gap: 8px; align-items: center; }
      .bars .bar-row > span { color: #d9e2eb; font-size: 11px; line-height: 1.3; }
      .bars .bar-row .bar { display: flex !important; height: 9px; gap: 3px; min-width: 0; }
      .bars .bar-row .bar i { flex: 1; min-width: 0; height: 100%; border-radius: 2px; background: #263540; opacity: 1; }
      .bars .bar-row .bar i.on { background: var(--red, #e10600); }
      .bars .bar-row em { font-size: 10px; color: #c0ccd8; white-space: nowrap; text-align: right; font-style: normal; }
      .apex-profile-source-note { margin-top: 10px; font-size: 10px; line-height: 1.45; opacity: .82; }
      .apex-profile-source-note a { text-decoration: underline; }
      .apex-profile-method-note { margin-top: 4px; font-size: 10px; line-height: 1.4; color: #9aabba; }
      @media (max-width: 760px) { .bars .bar-row { grid-template-columns: minmax(88px, .9fr) minmax(54px, 1fr) 40px; gap: 6px; } .bars .bar-row > span { font-size: 10px; } }
    `;
    document.head.appendChild(style);
  }
  const rawCircuitId = String(profile.circuitId || profile.Circuit?.circuitId || '').trim().toLowerCase();
  const normalizeCircuitId = value => String(value || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const aliases = {
    albert_park: 'albert_park', melbourne: 'albert_park', australian: 'albert_park', australia: 'albert_park',
    shanghai: 'shanghai', china: 'shanghai', chinese: 'shanghai', suzuka: 'suzuka', japan: 'suzuka', japanese: 'suzuka',
    villeneuve: 'villeneuve', canada: 'villeneuve', canadian: 'villeneuve', montreal: 'villeneuve',
    spain: 'catalunya', spanish: 'catalunya', barcelona: 'catalunya',
    austria: 'red_bull_ring', austrian: 'red_bull_ring', spielberg: 'red_bull_ring',
    spa: 'spa', belgium: 'spa', belgian: 'spa', spa_francorchamps: 'spa',
    monza: 'monza', italy: 'monza', italian: 'monza', zandvoort: 'zandvoort', netherlands: 'zandvoort', dutch: 'zandvoort',
    madrid: 'madring', united_states: 'americas', us: 'americas', usa: 'americas', austin: 'americas', cota: 'americas',
    mexico: 'rodriguez', mexico_city: 'rodriguez', mexican: 'rodriguez',
    singapore: 'marina_bay', singaporean: 'marina_bay',
    las_vegas: 'vegas', vegas_strip: 'vegas', qatar: 'losail', lusail: 'losail',
    abu_dhabi: 'yas_marina', yas_island: 'yas_marina', brazil: 'interlagos', sao_paulo: 'interlagos',
    azerbaijan: 'baku', baku_city: 'baku', hungaroring: 'hungaroring', hungary: 'hungaroring', hungarian: 'hungaroring',
    miami_gardens: 'miami'
  };
  const nameCandidates = [profile.circuit, profile.Circuit?.circuitName, profile.name, profile.raceName, profile.grandPrixNameHu];
  const candidateIds = [...new Set([
    rawCircuitId,
    aliases[normalizeCircuitId(rawCircuitId)],
    ...nameCandidates.map(normalizeCircuitId),
    ...nameCandidates.map(value => aliases[normalizeCircuitId(value)])
  ].filter(Boolean))];
  let data = null;
  try {
    for (const id of candidateIds) {
      const snap = await getDoc(doc(db, 'circuitProfiles', id));
      if (snap.exists()) { data = snap.data(); break; }
    }
    // Fallback: a naptár pályaazonosítója eltérhet a profil dokumentumazonosítójától.
    if (!data) {
      const allProfiles = await getDocs(collection(db, 'circuitProfiles'));
      const wantedNames = nameCandidates.map(normalizeCircuitId).filter(name => name.length >= 5);
      allProfiles.forEach(item => {
        if (data) return;
        const candidate = item.data() || {};
        const storedNames = [candidate.trackName, candidate.grandPrixNameHu, candidate.circuitName, candidate.raceName]
          .map(normalizeCircuitId).filter(name => name.length >= 5);
        if (storedNames.some(stored => wantedNames.some(wanted => stored === wanted || stored.includes(wanted) || wanted.includes(stored)))) data = candidate;
      });
    }
  } catch (e) { console.error('APEX circuitProfiles olvasási hiba:', e); }
  const highlights = Array.isArray(data?.highlights) ? data.highlights.slice(0, 4) : [];
  rows.forEach((row, i) => {
    const trait = highlights[i];
    const label = row.querySelector('span') || document.createElement('span');
    const bar = row.querySelector('.bar') || document.createElement('div');
    const value = row.querySelector('em') || document.createElement('em');
    row.classList.toggle('data-unavailable', !trait || !Number.isFinite(Number(trait.score)));
    label.textContent = trait?.label || 'Nincs adat';
    bar.className = 'bar';
    bar.replaceChildren();
    const score = Number(trait?.score);
    for (let n = 1; n <= 5; n++) {
      const segment = document.createElement('i');
      if (Number.isFinite(score) && n <= score) segment.classList.add('on');
      segment.setAttribute('aria-hidden', 'true');
      bar.appendChild(segment);
    }
    value.textContent = Number.isFinite(score) ? `${score}/5` : '—';
    const evidence = trait?.evidence || trait?.descriptor || '';
    row.title = evidence;
    row.setAttribute('aria-label', `${label.textContent}: ${value.textContent}${evidence ? '. ' + evidence : ''}`);
    row.replaceChildren(label, bar, value);
  });
  const panelBody = document.querySelector('.bars')?.parentElement;
  if (panelBody) {
    const summary = panelBody.querySelector('.apex-profile-summary');
    if (summary) summary.remove();
    let source = panelBody.querySelector('.apex-profile-source-note');
    if (!source) { source = document.createElement('p'); source.className = 'apex-profile-source-note'; panelBody.appendChild(source); }
    source.replaceChildren();
    if (data?.source?.url || data?.sourceUrl) {
      source.append(document.createTextNode('Forrás: '));
      const link = document.createElement('a'); link.href = data.source?.url || data.sourceUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.textContent = 'Pirelli – 2026-os pályaleírás'; source.append(link);
    } else {
      source.remove();
    }
    const method = panelBody.querySelector('.apex-profile-method-note');
    if (method) method.remove();
  }
}
function formatRaceDate(race) { const d = new Date(`${race.date}T${race.time || '12:00:00Z'}`); return d.toLocaleDateString('hu-HU', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }); }
// A kezdőlapi esemény kiválasztása automatikusan a Jolpica versenynaptárából történik.
// A Firestore továbbra is használható helyi kiegészítésekhez és API-hiba esetén tartaléknak.
const BANNER_ASSET_ROOT = './assets/race-banners/';
const FALLBACK_BANNERS = {
  winter: 'winter.png',
  testing: 'testing-bahrain.webp',
  preseason: 'preseason.webp',
  offseason: 'offseason.webp',
  seasonEnd: 'season-end.webp'
};
function setHeroBannerKey(key) {
  const hero = document.querySelector('.hero');
  if (!hero) return;
  hero.dataset.bannerKey = key || 'default';
  if (!key) return;

  // Minden bannerhez ugyanaz a fájlnév-konvenció: a kiterjesztést
  // automatikusan próbáljuk, ezért WebP, PNG, JPG és JPEG is használható.
  const configuredFile = FALLBACK_BANNERS[key] || `${key}.webp`;
  const baseName = configuredFile.replace(/\.(webp|png|jpe?g)$/i, '');
  const extensions = ['png', 'webp', 'jpg', 'jpeg'];
  let extensionIndex = 0;

  const tryNextFormat = () => {
    if (extensionIndex >= extensions.length) {
      // Ha egyik változat sincs feltöltve, marad a CSS alap háttere.
      return;
    }
    const file = `${baseName}.${extensions[extensionIndex++]}`;
    const image = new Image();
    image.onload = () => {
      hero.style.backgroundImage = `url("${BANNER_ASSET_ROOT}${file}?v=20261209-winter-clean01")`;
      hero.style.backgroundSize = 'cover';
      hero.style.backgroundPosition = '50% 50%';
      hero.style.backgroundRepeat = 'no-repeat';
    };
    image.onerror = tryNextFormat;
    image.src = `${BANNER_ASSET_ROOT}${file}`;
  };

  tryNextFormat();
}
function setCountdownUnavailable() {
  ['days', 'hours', 'minutes', 'seconds'].forEach(id => { if ($(id)) $(id).textContent = '—'; });
}
function setRaceDetailsUnavailable(message) {
  ['trackLength', 'trackCorners', 'trackLaps', 'raceDistance'].forEach(id => { if ($(id)) $(id).textContent = '—'; });
  if ($('trackCaption')) $('trackCaption').textContent = 'A következő verseny pályarajza később jelenik meg.';
  if ($('weatherTemp')) $('weatherTemp').textContent = '—°C';
  if ($('weatherSummary')) $('weatherSummary').textContent = message || 'A következő verseny időjárása még nem érhető el.';
  if ($('weatherRain')) $('weatherRain').textContent = '—';
  if ($('weatherWind')) $('weatherWind').textContent = '—';
  if ($('interestingFact')) $('interestingFact').textContent = 'ⓘ A szezon eseményei automatikusan frissülnek a versenynaptár alapján.';
}
// A kliens kizárólag a heti szinkronizáláskor Firestore-ba mentett naptárat olvassa.
// A Jolpica API-t a GitHub Actions ütemezett workflow-ja hívja, nem a látogatók böngészője.
async function getRaceCalendarForYear(year) {
  try {
    const snap = await getDoc(doc(db, 'raceCalendars', String(year)));
    const events = snap.exists() ? snap.data()?.events : null;
    if (Array.isArray(events) && events.length) {
      return events.map(race => ({ ...race, _seasonYear: year, _calendarSource: 'Firestore · heti Jolpica-szinkron' }));
    }
  } catch (error) {
    console.warn(`Firestore ${year} naptár nem érhető el:`, error);
  }
  return [];
}
function startOfRaceWeek(dateValue) {
  const date = new Date(`${dateValue}T12:00:00Z`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((day + 6) % 7));
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}
async function getSeasonalEvents(year) {
  let events = [];
  try {
    const snap = await getDoc(doc(db, 'seasonalEvents', String(year)));
    const stored = snap.exists() ? snap.data()?.events : null;
    if (Array.isArray(stored)) events = stored;
  } catch (error) {
    console.info(`A(z) ${year}-es külön eseménynaptár nem érhető el:`, error);
  }
  // Alapértelmezett 2027-es bahreini teszthét: a tesztbanner csak a tényleges tesztnapok kezdetétől jelenik meg.
  if (year === 2027 && !events.some(event => event?.id === 'bahrain-preseason-test-2027')) {
    events.push({ id: 'bahrain-preseason-test-2027', name: 'Bahreini előszezoni teszt', startDate: '2027-02-24', endDate: '2027-02-27', bannerKey: 'testing' });
  }
  return events;
}
async function chooseHomepageBanner(upcoming, chosenYear, currentYear, now) {
  const seasonal = await getSeasonalEvents(chosenYear);
  const active = seasonal
    .filter(event => event?.startDate && event?.endDate && now >= Date.parse(`${event.startDate}T00:00:00Z`) && now < Date.parse(`${event.endDate}T23:59:59Z`) + 1000)
    .sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate))[0];
  if (active?.bannerKey) return active.bannerKey;

  const raceWeekStart = startOfRaceWeek(upcoming.date);
  if (now >= raceWeekStart) return bannerKeyForCircuit(upcoming);

  // Ha a két futam között több mint 20 nap van, általános téli/szezonközi kép jön.
  // Rövidebb szünetnél megtartjuk az előző futam képét a következő versenyhét hétfőjéig.
  const daysUntil = (raceStartTimestamp(upcoming) - now) / 86400000;
  if (daysUntil > 20 || chosenYear > currentYear) return chosenYear > currentYear ? 'winter' : 'offseason';

  const previousSeasonRaces = await getRaceCalendarForYear(chosenYear);
  const previous = previousSeasonRaces
    .filter(race => Number.isFinite(raceStartTimestamp(race)) && raceStartTimestamp(race) <= now)
    .sort((a, b) => raceStartTimestamp(b) - raceStartTimestamp(a))[0];
  return previous ? bannerKeyForCircuit(previous) : 'winter';
}
function raceStartTimestamp(race) {
  const date = race.date;
  if (!date) return NaN;
  return new Date(`${date}T${race.time || '14:00:00Z'}`).getTime();
}
function bannerKeyForCircuit(race) {
  const id = String(race.Circuit?.circuitId || '').toLowerCase();
  const aliases = {
    albert_park: 'australia', shanghai: 'china', suzuka: 'japan', bahrain: 'bahrain',
    jeddah: 'saudi-arabia', yas_marina: 'abu-dhabi', monaco: 'monaco', villeneuve: 'canada',
    catalunya: 'spain', red_bull_ring: 'austria', silverstone: 'great-britain', spa: 'belgium',
    hungaroring: 'hungary', zandvoort: 'netherlands', monza: 'italy', baku: 'azerbaijan',
    marina_bay: 'singapore', americas: 'united-states', rodriguez: 'mexico', interlagos: 'brazil',
    vegas: 'las-vegas', losail: 'qatar', miami: 'miami', madring: 'spain-madrid'
  };
  return aliases[id] || id.replace(/[^a-z0-9-]+/g, '-');
}
function updateSeasonLabels(year) {
  const label = `${year} SZEZON`;
  if ($('seasonLabel')) $('seasonLabel').firstChild.textContent = label + ' ';
  if ($('brandSeasonLabel')) $('brandSeasonLabel').textContent = `F1 TIPP ${year}`;
  if ($('heroSeasonTag')) $('heroSeasonTag').textContent = String(year);
  document.title = `APEX — F1 Tipp ${year}`;
  const description = document.querySelector('meta[name="description"]');
  if (description) description.content = `APEX F1 Tipp ${year} – versenyadatok, időjárás és profil.`;
}

async function loadRace() {
  const currentYear = new Date().getFullYear();
  const now = Date.now();
  let upcoming = null;
  let chosenYear = currentYear;
  let source = 'Jolpica API';
  // A jelenlegi és a következő két szezon vizsgálata: így az év végi átmenet is kezelhető.
  for (let year = currentYear; year <= currentYear + 2 && !upcoming; year++) {
    const seasonRaces = await getRaceCalendarForYear(year);
    const candidate = seasonRaces
      .filter(race => Number.isFinite(raceStartTimestamp(race)) && new Date(raceStartTimestamp(race)).getUTCFullYear() === year && raceStartTimestamp(race) > now)
      .sort((a, b) => raceStartTimestamp(a) - raceStartTimestamp(b))[0];
    if (candidate) {
      upcoming = candidate;
      chosenYear = year;
      source = candidate._calendarSource || source;
    }
  }

  if (!upcoming) {
    const lastSeason = currentYear;
    updateSeasonLabels(lastSeason + 1);
    $('heroTitle').textContent = `${lastSeason}-OS SZEZON LEZÁRULT`;
    $('heroCircuit').textContent = 'Hamarosan érkezik a következő szezon';
    $('heroDate').textContent = 'A tesztek és az új szezon hírei hamarosan';
    $('heroStatus').textContent = 'Szezonközi szünet · A versenynaptár automatikusan frissül';
    if ($('heroTipButton')) { $('heroTipButton').disabled = true; $('heroTipButton').textContent = 'A tippelés jelenleg szünetel'; }
    setHeroBannerKey('winter');
    // A szezonközi szünetben is mutassuk a visszaszámlálást a szezonnyitóig.
    // A dátum ugyanaz, mint az átmeneti naptárban szereplő 2027-es Bahreini GP vasárnapi időpontja.
    updateCountdown('2027-03-14T14:00:00Z');
    setRaceDetailsUnavailable('A következő verseny időjárása a versenyhétvége közeledtével válik elérhetővé.');
    return;
  }

  updateSeasonLabels(chosenYear);
  if ($('heroTipButton')) { $('heroTipButton').disabled = false; $('heroTipButton').textContent = '⚑ Tippjeim megadása　 →'; }
  const circuitId = upcoming.Circuit?.circuitId || 'unknown';
  let race = {
    name: upcoming.raceName,
    circuit: upcoming.Circuit?.circuitName || 'F1 pálya',
    date: `${upcoming.date}T${upcoming.time || '14:00:00Z'}`,
    lat: Number(upcoming.Circuit?.Location?.lat) || 0,
    lon: Number(upcoming.Circuit?.Location?.long) || 0,
    circuitId
  };
  race = { ...race, ...profileFor(upcoming) };
  // A kezdőlap is a szezonverziós Firestore-pályaadatokat használja.
  const homeCircuitAliases = {
    albert_park:'australia',shanghai:'china',suzuka:'japan',jeddah:'saudi-arabia',
    villeneuve:'canada',catalunya:'barcelona',red_bull_ring:'austria',
    silverstone:'great-britain',spa:'belgium',hungaroring:'hungary',zandvoort:'netherlands',
    monza:'italy',madring:'madrid',baku:'azerbaijan',marina_bay:'singapore',
    americas:'united-states',rodriguez:'mexico',interlagos:'brazil',vegas:'las-vegas',
    losail:'qatar',yas_marina:'abu-dhabi'
  };
  const normHomeCircuit = value => String(value||'').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
  const catalogCircuitId = homeCircuitAliases[circuitId] || circuitId;
  const seedCircuit = CIRCUIT_SEED.circuits.find(item =>
    Number(item.season)===Number(chosenYear) &&
    (normHomeCircuit(item.circuitId)===normHomeCircuit(catalogCircuitId) ||
     normHomeCircuit(item.circuitId)===normHomeCircuit(circuitId))
  );
  if (seedCircuit) race = {
    ...race,
    length: race.length ?? seedCircuit.lengthKm,
    corners: race.corners ?? seedCircuit.corners,
    laps: race.laps ?? seedCircuit.laps,
    drsZones: race.drsZones ?? seedCircuit.drsZones,
    circuitType: race.circuitType ?? seedCircuit.customFields?.circuitType
  };
  try {
    const versions = await getDocs(collection(db, 'circuitVersions'));
    let version = null;
    versions.forEach(item => {
      if (version) return;
      const data = item.data() || {};
      if (Number(data.season) !== Number(chosenYear)) return;
      const ids = [item.id,data.circuitId,data.slug,data.id].map(normHomeCircuit);
      const names = [data.name,data.circuitName,data.trackName,data.title].map(normHomeCircuit);
      const wantedIds = [circuitId,catalogCircuitId].map(normHomeCircuit);
      const wantedName = normHomeCircuit(upcoming.Circuit?.circuitName);
      if (ids.some(id => wantedIds.some(wanted => id===wanted || id.endsWith(wanted))) ||
          (wantedName && names.some(name => name && (name===wantedName || name.includes(wantedName) || wantedName.includes(name))))) version=data;
    });
    if (version) race = {
      ...race, ...version,
      length: version.lengthKm ?? version.trackLengthKm ?? version.length ?? race.length,
      corners: version.corners ?? version.cornerCount ?? version.turns ?? race.corners,
      laps: version.laps ?? version.lapCount ?? version.raceLaps ?? race.laps,
      drsZones: version.drsZones ?? version.drs_zones ?? race.drsZones
    };
  } catch (e) { console.info('Firestore circuitVersions nem érhető el; helyi pályaadatok használata.', e); }
  try {
    const snap = await getDoc(doc(db, 'races', `${chosenYear}-${circuitId}`));
    if (snap.exists()) {
      const storedRace = snap.data() || {};
      race = {
        ...race, ...storedRace,
        length: storedRace.lengthKm ?? storedRace.trackLengthKm ?? storedRace.length ?? race.length,
        corners: storedRace.corners ?? storedRace.cornerCount ?? storedRace.turns ?? race.corners,
        laps: storedRace.laps ?? storedRace.lapCount ?? storedRace.raceLaps ?? race.laps,
        drsZones: storedRace.drsZones ?? storedRace.drs_zones ?? race.drsZones
      };
    }
  } catch (e) { console.info('Race override nem érhető el; korábbi pályaadatok használata.', e); }

  const hero = document.querySelector('.hero');
  if (hero) hero.dataset.seasonYear = String(chosenYear);
  const daysUntilNextRace = (raceStartTimestamp(upcoming) - now) / 86400000;
  const isWinterBreak = chosenYear > currentYear && daysUntilNextRace > 20;
  const seasonalDetails = $('heroSeasonalDetails');
  if (isWinterBreak) {
    $('heroEyebrow').textContent = 'KÖVETKEZŐ ESEMÉNY';
    $('heroTitle').textContent = 'TÉLI SZÜNET';
    $('heroCircuit').textContent = `A ${chosenYear}-es szezon kezdetéig`;
    $('heroDate').textContent = 'Bahreini teszt: 2027. február 24–27.';
    if (seasonalDetails) {
      seasonalDetails.hidden = false;
      seasonalDetails.innerHTML = '<span>🏁 <strong>Szezonnyitó:</strong> Bahreini Nagydíj – 2027. március 12–14.</span>';
    }
    $('heroStatus').textContent = `${chosenYear}-es szezon · Előszezoni várakozás · ${source}`;
  } else {
    $('heroEyebrow').textContent = 'KÖVETKEZŐ VERSENY';
    $('heroTitle').textContent = (race.heroTitle || race.name).toUpperCase();
    $('heroCircuit').textContent = race.circuit;
    $('heroDate').textContent = race.dateLabel || formatRaceDate(upcoming);
    if (seasonalDetails) { seasonalDetails.hidden = true; seasonalDetails.textContent = ''; }
    $('heroStatus').textContent = `${chosenYear}-es szezon · ${upcoming.round ? 'Forduló ' + upcoming.round : 'Következő futam'} · ${source}`;
  }
  setHeroBannerKey(await chooseHomepageBanner(upcoming, chosenYear, currentYear, now));
  $('trackLength').textContent = race.length ? Number(race.length).toLocaleString('hu-HU', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' km' : '—';
  $('trackCorners').textContent = race.corners ?? '—';
  $('trackLaps').textContent = race.laps ?? '—';
  $('raceDistance').textContent = (race.length && race.laps) ? (race.length * race.laps).toLocaleString('hu-HU', { maximumFractionDigits: 3 }) + ' km' : '—';
  loadCircuitSvg(circuitId, race.circuit, race.date).catch(error => {
    console.warn('Firestore pályarajz nem tölthető be:', error);
    const caption = document.querySelector('.track-panel .track-caption');
    if (caption) caption.textContent = race.circuit || 'Pályarajz nem érhető el';
  });
  setTraitRows(race);
  updateHomepageCircuitBlock(race, upcoming);
  renderTyreShowcase(race, circuitId);
  loadWeather(race, upcoming).catch(e => { console.warn('Weather error', e); $('weatherSummary').textContent = 'Az előrejelzés jelenleg nem érhető el.'; $('weatherSource').textContent = 'Forrás: Open-Meteo · később próbáld újra.'; });
  updateCountdown(race.date);
  document.querySelectorAll('[data-category]').forEach(button => {
    const small = button.querySelector('small');
    if (small && button.dataset.category === 'winner') small.textContent = 'Ki nyeri a ' + race.name + '-t?';
  });
}

function updateHomepageCircuitBlock(race, calendarRace) {
  const set = (id, value) => { const el = $(id); if (el) el.textContent = value; };
  const number = value => Number.isFinite(Number(value)) && value !== null && value !== ''
    ? Number(value).toLocaleString('hu-HU', { maximumFractionDigits: 3 }) : 'Nincs adat';
  set('homeCircuitStatsTitle', `Pályastatisztikák · ${calendarRace?._seasonYear || new Date().getFullYear()}`);
  set('homeCircuitLength', race.length ? `${number(race.length)} km` : 'Nincs adat');
  set('homeCircuitCorners', race.corners ?? 'Nincs adat');
  set('homeCircuitLaps', race.laps ?? 'Nincs adat');
  set('homeCircuitDrs', race.drsZones ?? race.drs_zones ?? 'Nincs adat');
  const tyreCodes = ['hard', 'medium', 'soft'].map(key => {
    const match = String(race.tyres?.[key] || '').toUpperCase().match(/C\s*([1-6])/);
    return match ? `C${match[1]}` : '';
  }).filter(Boolean);
  set('statsTyres', tyreCodes.length ? tyreCodes.join(' / ') : 'Nincs adat');

  // Csak sprintes hétvégén mutatunk sprintkategóriákat.
  const hasSprint = Boolean(calendarRace?.Sprint?.date || calendarRace?.SprintQualifying?.date || calendarRace?.Sprint);
  document.querySelectorAll('.sprint-category').forEach(card => { card.hidden = !hasSprint; });

  // A rekordokat kizárólag akkor jelenítjük meg, ha a Firestore pályaprofilban
  // már szerepel ellenőrzött adat. A hiányzó értéket nem pótoljuk becsléssel.
  const records = race.records || race.trackRecords || {};
  const recordFields = [
    ['recordLap', 'recordLapDetail', records.lap || records.lapRecord, records.lapHolder || records.lapRecordHolder],
    ['recordWinner', 'recordWinnerDetail', records.mostWins || records.winsRecord, records.mostWinsHolder || records.winsRecordHolder],
    ['recordPole', 'recordPoleDetail', records.mostPoles || records.polesRecord, records.mostPolesHolder || records.polesRecordHolder]
  ];
  recordFields.forEach(([valueId, detailId, value, holder]) => {
    set(valueId, value || 'Nincs adat');
    set(detailId, holder || (value ? 'Pályaprofilban tárolt rekordadat' : 'Ellenőrzött rekordadat még nincs betöltve.'));
  });
  set('interestingFact', race.fact ? `ⓘ ${race.fact}` : 'ⓘ Az aktuális pályához még nincs forrással alátámasztott érdekesség feltöltve.');
}

function renderTyreShowcase(race, circuitId) {
  const entries = [
    ['hard', race.tyres?.hard],
    ['medium', race.tyres?.medium],
    ['soft', race.tyres?.soft]
  ];
  const codes = [];
  const compoundCode = value => {
    const match = String(value || '').toUpperCase().match(/C\s*([1-6])/);
    return match ? `C${match[1]}` : '';
  };
  for (const [type, value] of entries) {
    const code = compoundCode(value);
    const label = $(type + 'Compound');
    if (label) label.textContent = code || '—';
    if (code) codes.push(code);
  }
  document.querySelectorAll('.compound-codes [data-compound]').forEach(el => {
    el.classList.toggle('is-selected', codes.includes(el.dataset.compound));
    el.classList.toggle('is-hard', compoundCode(race.tyres?.hard) === el.dataset.compound);
    el.classList.toggle('is-medium', compoundCode(race.tyres?.medium) === el.dataset.compound);
    el.classList.toggle('is-soft', compoundCode(race.tyres?.soft) === el.dataset.compound);
  });
  const source = $('tyreSource');
  if (source) source.textContent = race.tyres
    ? (race.tyreSource || 'Hivatalos hétvégi gumiválasztás · Firestore')
    : 'A hivatalos hétvégi gumiválasztás még nem érhető el.';
}

async function loadCircuitSvg(circuitId, circuitName, raceDate, hostOverride = null) {
  const host = hostOverride ? document.getElementById(hostOverride) : document.querySelector('.track-panel .track-layout > div:first-child');
  if (!host) return;
  const norm = value => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const wantedId = norm(circuitId), wantedName = norm(circuitName);
  const circuitAliases = {
    albertpark: 'australia', shanghai: 'china', suzuka: 'japan',
    bahrain: 'bahrain', jeddah: 'saudi-arabia', miami: 'miami',
    villeneuve: 'canada', monaco: 'monaco', catalunya: 'barcelona',
    redbullring: 'austria', silverstone: 'great-britain', spa: 'belgium',
    hungaroring: 'hungary', zandvoort: 'netherlands', monza: 'italy',
    madring: 'madrid', baku: 'azerbaijan', marinabay: 'singapore',
    americas: 'united-states', rodriguez: 'mexico', interlagos: 'brazil',
    vegas: 'las-vegas', losail: 'qatar', yasmarina: 'abu-dhabi'
  };
  const wantedCatalogId = norm(circuitAliases[wantedId] || '');
  const season = Number(String(raceDate || '').slice(0, 4)) || new Date().getUTCFullYear();
  let match = null;
  // Elsődlegesen az adott év saját pályaállapotát használjuk.
  const versions = await getDocs(collection(db, 'circuitVersions'));
  versions.forEach(item => {
    if (match || Number(item.data()?.season) !== season) return;
    const d = item.data() || {};
    const ids = [item.id, d.circuitId, d.slug, d.id].map(norm);
    const names = [d.name, d.circuitName, d.trackName, d.title, d.location].map(norm);
    if ((wantedId && (ids.includes(wantedId) || ids.some(id => id.endsWith(wantedId)))) || (wantedCatalogId && ids.some(id => id.endsWith(wantedCatalogId))) || (wantedName && names.some(n => n && (n === wantedName || n.includes(wantedName) || wantedName.includes(n))))) match = d;
  });
  // Visszafelé kompatibilitás a korábbi circuits kollekcióval.
  if (!match) {
    const legacy = await getDocs(collection(db, 'circuits'));
    legacy.forEach(item => {
      if (match) return;
      const d = item.data() || {};
      const ids = [item.id, d.circuitId, d.slug, d.id, d.circuit_id].map(norm);
      const names = [d.name, d.circuitName, d.trackName, d.title, d.locality].map(norm);
      if ((wantedId && (ids.includes(wantedId) || ids.some(id => id.endsWith(wantedId)))) || (wantedCatalogId && ids.some(id => id.endsWith(wantedCatalogId))) || (wantedName && names.some(n => n && (n === wantedName || n.includes(wantedName) || wantedName.includes(n))))) match = d;
    });
  }
  if (!match) throw new Error(`Nem található ${season}-es pályarajz: ${circuitId} / ${circuitName}`);
  // A szezonverziós Firestore-rekordból töltjük a négy alap pályaadatot is,
  // akkor is, ha a helyi SVG hiányzik vagy még nem ellenőrzött.
  const seedId = circuitAliases[wantedId] || wantedId;
  const seedProfile = CIRCUIT_SEED.circuits.find(x => Number(x.season) === season && norm(x.circuitId) === norm(seedId)) || null;
  const circuitLength = Number(match.lengthKm ?? match.trackLengthKm ?? match.length ?? seedProfile?.lengthKm);
  const rawLaps = match.laps ?? match.lapCount ?? match.raceLaps ?? seedProfile?.laps;
  const circuitLaps = rawLaps == null || rawLaps === '' ? NaN : Number(rawLaps);
  const circuitCorners = match.corners ?? match.cornerCount ?? match.turns ?? match.numberOfCorners ?? seedProfile?.corners;
  const statEls = host.parentElement?.querySelectorAll('.track-stats .track-stat strong') || [];
  if (Number.isFinite(circuitLength) && circuitLength > 0 && statEls[0]) statEls[0].textContent = circuitLength.toLocaleString('hu-HU', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' km';
  if (Number.isFinite(circuitLaps) && circuitLaps > 0 && statEls[1]) statEls[1].textContent = String(circuitLaps) + ' kör';
  if (circuitCorners != null && statEls[2]) statEls[2].textContent = String(circuitCorners);
  if (Number.isFinite(circuitLength) && circuitLength > 0 && Number.isFinite(circuitLaps) && circuitLaps > 0 && statEls[3]) statEls[3].textContent = (circuitLength * circuitLaps).toLocaleString('hu-HU', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' km';
  const assetPath = match.mapAssetPath || '';
  if (!assetPath) throw new Error('Ehhez a szezonverzióhoz nincs ellenőrzött, helyi SVG-asset.');
  const response = await fetch(assetPath);
  if (!response.ok) throw new Error(`A helyi pályarajz asset nem tölthető be (${response.status}): ${assetPath}`);
  const svgText = await response.text();
  if (!svgText || typeof svgText !== 'string') throw new Error('A helyi SVG-asset üres vagy nem olvasható.');
  const parsed = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const svg = parsed.documentElement;
  if (svg.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error('A Firestore pályarajz nem érvényes SVG.');
  svg.querySelectorAll('script,foreignObject,iframe,object,embed').forEach(el => el.remove());
  svg.querySelectorAll('*').forEach(el => [...el.attributes].forEach(attr => {
    if (/^on/i.test(attr.name) || ((attr.name === 'href' || attr.name.endsWith(':href')) && !attr.value.startsWith('#'))) el.removeAttribute(attr.name);
  }));
  svg.setAttribute('class', 'track-svg');
  if (!svg.getAttribute('viewBox')) { const w = Number.parseFloat(svg.getAttribute('width')) || 500; const h = Number.parseFloat(svg.getAttribute('height')) || 500; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); }
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${circuitName || circuitId} pályarajza (${season})`);
  svg.style.width = '100%'; svg.style.height = 'auto'; svg.style.maxHeight = '190px'; svg.style.objectFit = 'contain'; svg.style.display = 'block';
  const importedSvg = document.importNode(svg, true);
  const caption = document.createElement('div'); caption.className = 'track-caption'; if (!hostOverride) caption.id = 'trackCaption';
  caption.textContent = `${String(match.name || match.circuitName || match.trackName || circuitName || circuitId)} · ${season}`;
  host.replaceChildren(importedSvg, caption);
  const cornerCount = match.corners ?? match.cornerCount ?? match.turns ?? match.numberOfCorners;
  if (cornerCount != null && $('trackCorners')) $('trackCorners').textContent = cornerCount;
  const lapCount = match.laps ?? match.lapCount ?? match.raceLaps;
  if (lapCount != null && $('trackLaps')) {
    $('trackLaps').textContent = String(lapCount) + ' kör';
    const lengthText = $('trackLength')?.textContent || '';
    const length = Number(lengthText.replace(/\s*km/i, '').replace(/\./g, '').replace(',', '.').trim());
    if (Number.isFinite(length) && length > 0) $('raceDistance').textContent = (length * Number(lapCount)).toLocaleString('hu-HU', { maximumFractionDigits: 3 }) + ' km';
  }
}

async function loadWeather(race, apiRace) {
  const start = new Date(race.date), daysAway = (start - Date.now()) / 86400000; if (daysAway < 0) {
    $('weatherTemp').textContent = '—°C';
    $('weatherSummary').textContent = 'A futam már lezajlott';
    $('weatherSource').textContent = 'A futamhoz tartozó archív időjárás külön adatforrást igényel.';
    return;
  } if (daysAway > 15) {
    $('weatherTemp').textContent = '—°C';
    $('weatherSummary').textContent = 'Pontos előrejelzés a futam előtt kb. 1–2 héttel';
    $('weatherSource').textContent = 'Forrás: Open-Meteo · 16 napos előrejelzési ablak';
    return;
  } if (!race.lat || !race.lon)
    throw Error('A pálya koordinátái hiányoznak'); const u = `https://api.open-meteo.com/v1/forecast?latitude=${race.lat}&longitude=${race.lon}&daily=temperature_2m_max,precipitation_probability_max,wind_speed_10m_max,weather_code,relative_humidity_2m_mean&timezone=${encodeURIComponent(race.timezone || 'auto')}&forecast_days=16`; const res = await fetch(u); if (!res.ok)
    throw Error('Open-Meteo HTTP ' + res.status); const data = await res.json(); const target = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`; const i = data.daily.time.indexOf(target); if (i < 0)
    throw Error('A futam napjára még nincs előrejelzés'); $('weatherTemp').textContent = Math.round(data.daily.temperature_2m_max[i]) + '°C'; $('weatherRain').textContent = (data.daily.precipitation_probability_max?.[i] ?? '—') + '%'; $('weatherWind').textContent = Math.round(data.daily.wind_speed_10m_max?.[i] ?? 0) + ' km/h'; $('weatherHumidity').textContent = (data.daily.relative_humidity_2m_mean?.[i] ?? '—') + '%'; const code = data.daily.weather_code?.[i]; let icon = '⛅'; if (code === 0)
    icon = '☀️';
  else if ([1, 2, 3].includes(code))
    icon = '🌤️';
  else if ([45, 48].includes(code))
    icon = '🌫️';
  else if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code))
    icon = '🌧️'; $('weatherIcon').textContent = icon; $('weatherSummary').textContent = 'A futam napjára szóló napi előrejelzés'; $('weatherSource').textContent = 'Forrás: Open-Meteo · az előrejelzés változhat';
}
let countdownInterval = null;
function updateCountdown(dateString) {
  const target = new Date(dateString).getTime();
  if (!Number.isFinite(target)) { setCountdownUnavailable(); return; }
  const tick = () => {
    const diff = Math.max(0, target - Date.now());
    const values = {
      days: Math.floor(diff / 86400000),
      hours: Math.floor(diff % 86400000 / 3600000),
      minutes: Math.floor(diff % 3600000 / 60000),
      seconds: Math.floor(diff % 60000 / 1000)
    };
    Object.entries(values).forEach(([id, value]) => {
      const node = $(id);
      if (node) node.textContent = String(value).padStart(2, '0');
    });
    if (diff === 0 && countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  };
  if (countdownInterval) clearInterval(countdownInterval);
  tick();
  countdownInterval = setInterval(tick, 1000);
}
loadRace().catch(error => {
  console.error('A kezdőlapi versenyadatok nem tölthetők be:', error);
  updateSeasonLabels(2027);
  if ($('heroEyebrow')) $('heroEyebrow').textContent = 'KÖVETKEZŐ ESEMÉNY';
  if ($('heroTitle')) $('heroTitle').textContent = 'TÉLI SZÜNET';
  if ($('heroCircuit')) $('heroCircuit').textContent = 'A 2027-es szezon kezdetéig';
  if ($('heroDate')) $('heroDate').textContent = 'Bahreini teszt: 2027. február 24–27.';
  if ($('heroSeasonalDetails')) { $('heroSeasonalDetails').hidden = false; $('heroSeasonalDetails').innerHTML = '<span>🏁 <strong>Szezonnyitó:</strong> Bahreini Nagydíj – 2027. március 12–14.</span>'; }
  setHeroBannerKey('winter');
  updateCountdown('2027-03-14T14:00:00Z');
});
// -----------------------------------------------------------------------------
// 4. Navigáció és jelenleg még külön fejlesztési lépést igénylő nézetek
// -----------------------------------------------------------------------------

let tipRacesLoaded = false;
let tipDriverCatalog = [];
let tipReferenceRequest = 0;

function normalizeDriverText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function resolveTipDriver(value) {
  const key = normalizeDriverText(value);
  if (!key) return null;
  const aliases = {
    max: 'verstappen', 'max verstappen': 'verstappen', 'mad max': 'verstappen',
    lewis: 'hamilton', 'sir lewis': 'hamilton', 'lewis hamilton': 'hamilton',
    charles: 'leclerc', 'charles leclerc': 'leclerc', 'lando': 'norris',
    'lando norris': 'norris', 'oscar': 'piastri', 'oscar piastri': 'piastri',
    'checo': 'perez', 'sergio perez': 'perez', 'fernando': 'alonso',
    'george': 'russell', 'carlos': 'sainz', 'carlos sainz': 'sainz',
    'kimi': 'antonelli', 'kimi antonelli': 'antonelli', 'pierre': 'gasly',
    'alex': 'albon', 'alex albon': 'albon', 'nico': 'hulkenberg',
    'hulkenberg': 'hulkenberg', 'ollie': 'bearman', 'oliver': 'bearman'
  };
  const aliasTarget = aliases[key];
  const candidates = tipDriverCatalog.map(d => ({...d, full: normalizeDriverText(`${d.givenName} ${d.familyName}`), first: normalizeDriverText(d.givenName), last: normalizeDriverText(d.familyName), code: normalizeDriverText(d.code || '')}));
  return candidates.find(d => d.full === key || d.last === key || d.first === key || d.code === key || d.driverId === key || (aliasTarget && d.driverId === aliasTarget)) || null;
}
function tipDriverName(id) {
  const d = tipDriverCatalog.find(x => x.driverId === id);
  return d ? `${d.givenName} ${d.familyName}` : (id || '');
}
function normalizePoleTimeInput(raw) {
  let v = String(raw || '').trim().replace(/,/g, '.').replace(/\s/g, '');
  if (!v) return '';
  if (/^\d{5,6}$/.test(v)) {
    const digits = v.padStart(6, '0');
    v = `${Number(digits.slice(0, -5))}:${digits.slice(-5, -3)}.${digits.slice(-3)}`;
  } else if (/^\d{1,2}\.\d{2}\.\d{3}$/.test(v)) {
    v = v.replace('.', ':').replace('.', '.');
  } else if (/^\d{1,2}:?\d{2}\.\d{3}$/.test(v) && !v.includes(':')) {
    v = v.replace(/^(\d{1,2})(\d{2}\.\d{3})$/, '$1:$2');
  }
  return v;
}
function tipTimeToMs(value) { const m = String(value || '').trim().match(/^(?:(\d+):)?(\d{1,2})\.(\d{3})$/); return m ? ((Number(m[1] || 0) * 60 + Number(m[2])) * 1000 + Number(m[3])) : null; }
function updateTipPredictionWarning() {
  const target = $('tipPredictionWarning');
  if (!target) return;
  const entered = normalizePoleTimeInput($('tipPoleTime')?.value || '');
  const reference = Number(target.dataset.referenceMs || 0);
  if (!entered || !reference) { target.textContent = ''; return; }
  const ms = tipTimeToMs(entered);
  if (ms === null) { target.textContent = 'Ellenőrizd az idő formátumát; példa: 1:32.456.'; target.style.color = '#ffbd69'; return; }
  const delta = ms - reference;
  const pct = Math.abs(delta) / reference * 100;
  if (pct > 5) {
    target.textContent = `Figyelem: a tipped ${Math.abs(delta / 1000).toFixed(3)} mp-cel (${pct.toFixed(1)}%-kal) ${delta < 0 ? 'gyorsabb' : 'lassabb'} a tavalyi pole-időnél. Ellenőrizd, hogy reális-e.`;
    target.style.color = '#ffbd69';
  } else {
    target.textContent = `A tipped ${Math.abs(delta / 1000).toFixed(3)} mp-re (${pct.toFixed(2)}%-ra) van a tavalyi pole-időtől.`;
    target.style.color = 'var(--muted)';
  }
}
async function loadTipReferenceData() {
  const option = $('tipRaceSelect')?.selectedOptions?.[0];
  const status = $('tipReferenceStatus'); const data = $('tipReferenceData'); const warning = $('tipPredictionWarning');
  if (!option?.value || !status || !data) return;
  const requestId = ++tipReferenceRequest;
  status.textContent = 'Tavalyi időmérő- és szabadedzésadatok betöltése…'; data.innerHTML = '';
  if (warning) { warning.textContent = ''; delete warning.dataset.referenceMs; }
  loadTipWeekendWeather(option, requestId).catch(err => { console.warn('Hétvégi időjárás betöltése sikertelen:', err); const status = $('tipWeekendWeatherStatus'); if (status) status.textContent = 'Az előrejelzés most nem tölthető be. Próbáld újra később.'; });
  const circuitId = option.dataset.circuitId || '';
  // A 2025-ös történeti eredmények lezártak: böngészőben tartósan cache-eljük őket,
  // így ugyanazt a versenyt nem kérjük le újra minden oldalnyitáskor.
  const referenceCacheKey = `apex-tip-reference-v5-2025-${circuitId || normalizeDriverText(option.dataset.raceName || option.textContent)}`;
  try {
    const cachedRaw = localStorage.getItem(referenceCacheKey);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (cached?.status && cached?.html) {
        if (requestId !== tipReferenceRequest) return;
        status.textContent = `${cached.status} · gyorsítótárból`;
        data.innerHTML = cached.html;
        if (warning && cached.referenceMs) warning.dataset.referenceMs = String(cached.referenceMs);
        updateTipPredictionWarning();
        return;
      }
    }
  } catch (cacheError) { console.info('A DATA CHECK cache nem olvasható, friss API-lekérés következik.', cacheError); }
  try {
    const scheduleRes = await fetch(`${API_BASE}/2025/races/?limit=100`);
    if (!scheduleRes.ok) throw new Error(`2025-ös versenynaptár HTTP ${scheduleRes.status}`);
    const scheduleJson = await scheduleRes.json();
    const previousRaces = scheduleJson.MRData?.RaceTable?.Races || [];
    let previousRace = circuitId ? previousRaces.find(r => r.Circuit?.circuitId === circuitId) : null;
    if (!previousRace) {
      const currentName = normalizeDriverText(option.dataset.raceName || option.textContent).replace(/\b(gp|sprint|grand prix)\b/g, '').trim();
      previousRace = previousRaces.find(r => normalizeDriverText(r.raceName).replace(/\b(grand prix)\b/g, '').trim().includes(currentName) || currentName.includes(normalizeDriverText(r.raceName).replace(/\b(grand prix)\b/g, '').trim()));
    }
    if (!previousRace) throw new Error(`Nem találtam megfelelő 2025-ös futamot a(z) ${option.textContent} eseményhez.`);
    const round = previousRace.round;
    const [qualRes, p3Res, p2Res, p1Res] = await Promise.all([
      fetch(`${API_BASE}/2025/${round}/qualifying/?limit=100`),
      fetch(`${API_BASE}/2025/${round}/practice/3/?limit=100`),
      fetch(`${API_BASE}/2025/${round}/practice/2/?limit=100`),
      fetch(`${API_BASE}/2025/${round}/practice/1/?limit=100`)
    ]);
    if (!qualRes.ok) throw new Error(`Időmérő API HTTP ${qualRes.status}`);
    const qualJson = await qualRes.json();
    if (requestId !== tipReferenceRequest) return;
    const qualRows = qualJson.MRData?.RaceTable?.Races?.[0]?.QualifyingResults || [];
    const pole = qualRows.find(x => Number(x.position) === 1);
    const poleTime = pole?.Q3 || pole?.Q2 || pole?.Q1 || '';
    const poleName = pole?.Driver ? `${pole.Driver.givenName || ''} ${pole.Driver.familyName || ''}`.trim() : '—';
    // A Jolpica/Ergast-kompatibilis API nem szolgáltat megbízható szabadedzés-eredményeket.
    // A szabadedzés legjobb körét ezért az OpenF1 történeti session + laps + drivers adataiból számoljuk.
    let practiceRows = [], practiceLabel = '', practiceSource = 'OpenF1';
    try {
      const openBase = 'https://api.openf1.org/v1';
      const [meetingsRes, sessionsRes] = await Promise.all([
        fetch(`${openBase}/meetings?year=2025&limit=1000`),
        fetch(`${openBase}/sessions?year=2025&limit=1000`)
      ]);
      if (!meetingsRes.ok || !sessionsRes.ok) throw new Error('OpenF1 session/meeting API nem elérhető');
      const meetings = await meetingsRes.json();
      const sessions = await sessionsRes.json();
      const location = normalizeDriverText(previousRace.Circuit?.Location?.locality || '');
      const country = normalizeDriverText(previousRace.Circuit?.Location?.country || '');
      const circuitName = normalizeDriverText(previousRace.Circuit?.circuitName || '');
      const norm = v => normalizeDriverText(v).replace(/\b(circuit|international|grand prix|formula 1|f1)\b/g, '').trim();
      let meeting = meetings.find(m => {
        const ml = norm(m.location || ''); const ms = norm(m.circuit_short_name || '');
        const mn = norm(m.meeting_name || ''); const mc = norm(m.meeting_official_name || '');
        const race = norm(previousRace.raceName).replace(/\bgrand prix\b/g, '').trim();
        return (location && (ml === norm(location) || (ml && norm(location).includes(ml)) || (ml && ml.includes(norm(location)))))
          || (ms && norm(circuitName).includes(ms))
          || (race && (mn.includes(race) || race.includes(mn) || mc.includes(race)));
      });
      if (!meeting && country) meeting = meetings.find(m => norm(m.country_name) === country && norm(m.meeting_name).includes(norm(previousRace.raceName).replace(/\bgrand prix\b/g,'')));
      if (!meeting && country) {
        const candidates = meetings.filter(m => norm(m.country_name) === country);
        if (candidates.length === 1) meeting = candidates[0];
      }
      if (meeting) {
        const practiceSessions = sessions.filter(x => Number(x.meeting_key) === Number(meeting.meeting_key) && /^Practice [123]$/.test(x.session_name || '')).sort((a,b) => Number((b.session_name||'').slice(-1)) - Number((a.session_name||'').slice(-1)));
        for (const session of practiceSessions) {
          // Elsőként az OpenF1 session_result végpontját használjuk: practice esetén
          // a duration a pilóta legjobb körét adja meg, nem kell a teljes körlistát letölteni.
          // Ez kisebb, gyorsabb és kevésbé érzékeny a laps-végpont lapozására.
          const [resultRes, driversRes] = await Promise.all([
            fetch(`${openBase}/session_result?session_key=${session.session_key}&limit=1000`),
            fetch(`${openBase}/drivers?session_key=${session.session_key}&limit=1000`)
          ]);
          let bestSessionLap = null;
          if (resultRes.ok && driversRes.ok) {
            const [results, sessionDrivers] = await Promise.all([resultRes.json(), driversRes.json()]);
            const driverMap = new Map(sessionDrivers.map(d => [Number(d.driver_number), `${d.first_name || ''} ${d.last_name || ''}`.trim()]));
            const ranked = results.map(r => {
              const raw = Array.isArray(r.duration) ? r.duration.filter(Number.isFinite).sort((a,b)=>a-b)[0] : Number(r.duration);
              return { _seconds: raw, _name: driverMap.get(Number(r.driver_number)) || `#${r.driver_number}` };
            }).filter(r => Number.isFinite(r._seconds) && r._seconds > 0).sort((a,b)=>a._seconds-b._seconds);
            if (ranked.length) {
              const r = ranked[0];
              bestSessionLap = { ...r, _time: `${Math.floor(r._seconds/60)}:${(r._seconds%60).toFixed(3).padStart(6,'0')}` };
            }
          }
          // Tartalék: ha a session_result az adott hétvégére nem tartalmaz adatot,
          // a körlistából számoljuk ki a leggyorsabb érvényes kört.
          if (!bestSessionLap) {
            const lapsRes = await fetch(`${openBase}/laps?session_key=${session.session_key}&limit=1000`);
            if (lapsRes.ok) {
              const laps = await lapsRes.json();
              const bestByDriver = new Map();
              for (const lap of laps) {
                const duration = Number(lap.lap_duration);
                if (!Number.isFinite(duration) || duration <= 0 || lap.is_pit_out_lap) continue;
                const no = Number(lap.driver_number);
                if (!bestByDriver.has(no) || duration < bestByDriver.get(no)._seconds) bestByDriver.set(no, { _seconds: duration, _time: `${Math.floor(duration/60)}:${(duration%60).toFixed(3).padStart(6,'0')}`, _name: `#${no}` });
              }
              bestSessionLap = Array.from(bestByDriver.values()).sort((a,b)=>a._seconds-b._seconds)[0] || null;
              if (bestSessionLap) {
                const d = await fetch(`${openBase}/drivers?session_key=${session.session_key}&driver_number=${encodeURIComponent(String(bestSessionLap._name).replace('#',''))}`);
                if (d.ok) { const ds = await d.json(); if (ds[0]) bestSessionLap._name = `${ds[0].first_name || ''} ${ds[0].last_name || ''}`.trim() || bestSessionLap._name; }
              }
            }
          }
          if (bestSessionLap) { practiceRows = [bestSessionLap]; practiceLabel = session.session_name.replace('Practice','FP'); break; }
        }
      }
    } catch (practiceError) {
      console.warn('OpenF1 szabadedzésadat nem tölthető be:', practiceError);
    }
    let best = practiceRows[0];
    let bestTime = best?._time || '';
    let bestName = best?._name || '—';
    // Tartalék adatforrás: az előzőleg importált 2025-ös sessionök a Firestore-ban.
    // Ezt akkor is megpróbáljuk, ha a böngészőből az OpenF1 laps/session_result API nem elérhető.
    let firestorePracticeUsed = false;
    if (!bestTime) {
      try {
        const historicalSnap = await getDocs(query(collection(db, 'historicalF1Sessions'), where('season', '==', 2025)));
        const normalizePlace = value => normalizeDriverText(value).replace(/\b(circuit|international|grand prix|formula 1|f1|street circuit)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
        const raceLocation = normalizePlace(previousRace.Circuit?.Location?.locality || '');
        const raceCircuit = normalizePlace(previousRace.Circuit?.circuitName || '');
        const raceCountry = normalizePlace(previousRace.Circuit?.Location?.country || '');
        const historical = historicalSnap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() }))
          .filter(row => ['FP1', 'FP2', 'FP3'].includes(row.sessionType) && Array.isArray(row.results) && row.results.length)
          .map(row => {
            const rowLocation = normalizePlace(row.location || '');
            const rowCircuit = normalizePlace(row.circuitShortName || '');
            const rowCountry = normalizePlace(row.countryName || '');
            let matchScore = 0;
            if (raceLocation && rowLocation && raceLocation === rowLocation) matchScore = 100;
            else if (raceLocation && rowLocation && (raceLocation.includes(rowLocation) || rowLocation.includes(raceLocation))) matchScore = 80;
            else if (raceCircuit && rowCircuit && (raceCircuit.includes(rowCircuit) || rowCircuit.includes(raceCircuit))) matchScore = 70;
            else if (raceCountry && rowCountry && raceCountry === rowCountry && raceLocation && rowLocation && (raceLocation.includes(rowLocation) || rowLocation.includes(raceLocation))) matchScore = 60;
            return { ...row, _matchScore: matchScore };
          })
          .filter(row => row._matchScore > 0)
          .sort((a, b) => b._matchScore - a._matchScore || ({ FP3: 3, FP2: 2, FP1: 1 }[b.sessionType] - { FP3: 3, FP2: 2, FP1: 1 }[a.sessionType]));
        const selectedSession = historical.find(row => row.results.some(result => Number(result.bestLapSeconds) > 0));
        if (selectedSession) {
          const fastest = selectedSession.results
            .filter(result => Number.isFinite(Number(result.bestLapSeconds)) && Number(result.bestLapSeconds) > 0)
            .sort((a, b) => Number(a.bestLapSeconds) - Number(b.bestLapSeconds))[0];
          if (fastest) {
            const seconds = Number(fastest.bestLapSeconds);
            best = { _seconds: seconds, _time: `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, '0')}`, _name: fastest.driverName || fastest.driverAcronym || (fastest.driverNumber ? `#${fastest.driverNumber}` : 'Ismeretlen pilóta') };
            bestTime = best._time;
            bestName = best._name;
            practiceLabel = selectedSession.sessionType;
            practiceSource = 'Firestore';
            firestorePracticeUsed = true;
          }
        }
      } catch (firestoreError) {
        console.warn('A Firestore-ba importált történeti szabadedzésadat nem olvasható:', firestoreError);
      }
    }
    const practiceDiagnostic = bestTime ? '' : 'Nem érkezett használható szabadedzés-köridő sem az OpenF1 API-ból, sem a historicalF1Sessions Firestore-gyűjteményből.';
    const poleMs = tipTimeToMs(poleTime), practiceMs = tipTimeToMs(bestTime);
    let deltaHtml = '<strong style="display:block;margin-top:6px">Nincs összehasonlítható adat</strong>';
    if (poleMs !== null && practiceMs !== null) {
      const deltaMs = poleMs - practiceMs;
      const pct = Math.abs(deltaMs) / poleMs * 100;
      const relation = deltaMs > 0 ? 'A szabadedzés volt gyorsabb' : deltaMs < 0 ? 'A pole-idő volt gyorsabb' : 'Azonos idő';
      deltaHtml = `<strong style="display:block;margin-top:6px">${deltaMs > 0 ? '−' : deltaMs < 0 ? '+' : '±'}${(Math.abs(deltaMs)/1000).toFixed(3)} mp</strong><small>${(Math.abs(deltaMs)/100).toFixed(1)} tized · ${pct.toFixed(2)}%</small><small style="display:block;margin-top:5px">${relation}</small>`;
    }
    status.textContent = `2025 · ${previousRace.raceName || option.textContent} · időmérő: Jolpica · szabadedzés: ${firestorePracticeUsed ? 'Firestore' : practiceSource}`; 
    data.innerHTML = `<div class="panel" style="padding:12px"><small style="color:var(--muted)">Tavalyi pole-pilóta</small><strong style="display:block;margin-top:6px">${safeText(poleName)}</strong></div><div class="panel" style="padding:12px"><small style="color:var(--muted)">Hivatalos pole-idő</small><strong style="display:block;margin-top:6px">${safeText(poleTime || 'Nincs adat')}</strong></div><div class="panel" style="padding:12px"><small style="color:var(--muted)">Legjobb szabadedzés (${practiceLabel || 'FP'})</small><strong style="display:block;margin-top:6px">${safeText(bestTime || 'Nincs adat')}</strong><small>${safeText(bestName)}</small>${practiceDiagnostic ? `<small style="display:block;margin-top:6px;color:var(--muted)">${safeText(practiceDiagnostic)}</small>` : ''}</div><div class="panel" style="padding:12px"><small style="color:var(--muted)">Pole és szabadedzés különbsége</small>${deltaHtml}</div>`;
    if (warning && poleTime) warning.dataset.referenceMs = String(poleMs || '');
    // Csak akkor cache-eljük a teljes blokkot, ha a szabadedzés valóban betöltődött.
    // A korábbi verzió a hibás/üres FP-eredményt is eltárolta, ezért az örökre Nincs adatként jelent meg.
    if (bestTime && bestName !== '—') {
      try {
        localStorage.setItem(referenceCacheKey, JSON.stringify({ status: status.textContent, html: data.innerHTML, referenceMs: poleMs || null, savedAt: new Date().toISOString() }));
      } catch (cacheError) { console.info('A DATA CHECK eredmény nem menthető cache-be.', cacheError); }
    }
    updateTipPredictionWarning();
  } catch (error) {
    if (requestId !== tipReferenceRequest) return;
    status.textContent = `A tavalyi adatok nem tölthetők be: ${error.message || 'ismeretlen hiba'}. A tipp ettől még menthető.`;
    data.innerHTML = '';
    console.warn('Tavalyi időmérő/szabadedzés-adat betöltése sikertelen:', error);
  }
}

function weatherIcon(code) {
  if (code === 0) return '☀️';
  if ([1,2,3].includes(code)) return '🌤️';
  if ([45,48].includes(code)) return '🌫️';
  if ([51,53,55,56,57,61,63,65,66,67,80,81,82].includes(code)) return '🌧️';
  if ([71,73,75,77,85,86].includes(code)) return '❄️';
  if ([95,96,99].includes(code)) return '⛈️';
  return '⛅';
}
function ensureTipWeekendWeatherPanel() {
  let panel = $('tipWeekendWeatherPanel');
  if (panel) return panel;
  const page = $('tipsPage');
  if (!page) return null;
  panel = document.createElement('section');
  panel.id = 'tipWeekendWeatherPanel';
  panel.className = 'panel';
  panel.style.cssText = 'padding:18px;margin:0 0 18px';
  panel.innerHTML = '<h3 style="margin-top:0">Várható időjárás · péntek–szombat–vasárnap</h3><p id="tipWeekendWeatherStatus" role="status" style="color:var(--muted)">Válassz futamot az előrejelzéshez.</p><div id="tipWeekendWeatherData" class="cards" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px"></div><p id="tipWeekendWeatherSource" style="color:var(--muted);font-size:12px;margin-bottom:0">Forrás: Open-Meteo</p>';
  const racePanel = $('tipRaceInfo')?.closest('.panel');
  if (racePanel?.parentNode) racePanel.insertAdjacentElement('afterend', panel);
  else page.prepend(panel);
  return panel;
}

async function loadTipWeekendWeather(option, requestId) {
  ensureTipWeekendWeatherPanel();
  const status = $('tipWeekendWeatherStatus'), dataEl = $('tipWeekendWeatherData'), source = $('tipWeekendWeatherSource');
  if (!status || !dataEl || !source) return;
  status.textContent = 'Péntek–vasárnapi előrejelzés betöltése…'; dataEl.innerHTML = '';
  const lat = Number(option.dataset.lat), lon = Number(option.dataset.lon);
  const raceDate = option.dataset.raceDate || option.dataset.sprintDate;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !lat || !lon || !raceDate) {
    status.textContent = 'Ehhez az eseményhez hiányzik a pálya koordinátája vagy dátuma.'; return;
  }
  const raceDay = new Date(`${raceDate}T12:00:00Z`);
  const friday = new Date(raceDay); friday.setUTCDate(friday.getUTCDate() - (raceDay.getUTCDay() === 0 ? 2 : raceDay.getUTCDay() === 6 ? 1 : raceDay.getUTCDay() === 5 ? 0 : (raceDay.getUTCDay()+2)%7));
  const dates = [0,1,2].map(offset => { const d=new Date(friday); d.setUTCDate(d.getUTCDate()+offset); return d.toISOString().slice(0,10); });
  const now = new Date(); const max = new Date(); max.setDate(max.getDate()+15);
  if (new Date(`${dates[0]}T00:00:00Z`) > max || new Date(`${dates[2]}T23:59:59Z`) < now) {
    status.textContent = new Date(`${dates[2]}T23:59:59Z`) < now ? 'A kiválasztott versenyhétvége már elmúlt; ehhez archív időjárási adat kell.' : 'A péntek–vasárnapi előrejelzés még nem érhető el. Általában a hétvége előtti 1–2 hétben jelenik meg.';
    source.textContent = 'Forrás: Open-Meteo. A távoli időpontokra nem készül megbízható előrejelzés.'; return;
  }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,weather_code&timezone=auto&forecast_days=16`;
  const res = await fetch(url); if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  const json = await res.json();
  if (requestId !== tipReferenceRequest) return;
  const daily = json.daily || {};
  dataEl.innerHTML = dates.map((date,i) => {
    const idx = (daily.time || []).indexOf(date);
    const day = ['Vasárnap','Hétfő','Kedd','Szerda','Csütörtök','Péntek','Szombat'][new Date(`${date}T12:00:00Z`).getUTCDay()];
    if (idx < 0) return `<article class="tips-weather-day"><small>${day} · ${date.slice(5)}</small><strong>—</strong><p>Előrejelzés még nincs</p></article>`;
    const eventDay = ['Péntek','Szombat','Vasárnap'][i];
    const code = daily.weather_code?.[idx];
    const desc = ({0:'Derült',1:'Többnyire derült',2:'Részben felhős',3:'Borult',45:'Ködös',48:'Zúzmarás köd',51:'Szitálás',53:'Szitálás',55:'Erős szitálás',61:'Enyhe eső',63:'Eső',65:'Erős eső',71:'Havazás',80:'Zápor',81:'Zápor',82:'Erős zápor',95:'Zivatar'})[code] || 'Változó idő';
    return `<article class="tips-weather-day"><small>${eventDay}</small><div class="tips-weather-icon">${weatherIcon(code)}</div><p class="tips-weather-condition">${desc}</p><strong>${Math.round(daily.temperature_2m_max[idx])}°C</strong><p>Minimum: ${Math.round(daily.temperature_2m_min[idx])}°C</p><p>Eső: ${daily.precipitation_probability_max?.[idx] ?? '—'}% · Szél: ${Math.round(daily.wind_speed_10m_max?.[idx] ?? 0)} km/h</p></article>`;
  }).join('');
  status.textContent = `${option.textContent} · ${raceDate} · péntek–vasárnap`; 
  source.textContent = 'Forrás: Open-Meteo · az előrejelzés változhat.';
}

async function loadSavedTip() {
  if (!currentUser) return;

  const raceId = $('tipRaceSelect').value;
  if (!raceId) return;

  $('tipsStatus').textContent = 'Korábbi tippek betöltése…';

  try {
    const tipRef = doc(db, 'users', currentUser.uid, 'tips', raceId);
    const snap = await getDoc(tipRef);

    if (snap.exists()) {
      const tip = snap.data();
      $('tipPoleDriver').value = tipDriverName(tip.poleDriver) || tip.poleDriver || '';
      $('tipPoleTime').value = tip.poleTime || '';
      $('tipWinnerDriver').value = tipDriverName(tip.winnerDriver) || tip.winnerDriver || '';
      $('tipsStatus').textContent = 'A korábban mentett tipped betöltve.';
    } else {
      $('tipPoleDriver').value = '';
      $('tipPoleTime').value = '';
      $('tipWinnerDriver').value = '';
      $('tipsStatus').textContent = 'Ehhez a futamhoz még nincs mentett tipped.';
    }
    updateTipLocks();
  } catch (error) {
    console.error(error);
    $('tipsStatus').textContent = 'Nem sikerült betölteni a tippeket.';
  }
}



async function saveTips() {
  if (!currentUser) {
    toast('Előbb jelentkezz be.');
    return;
  }

  const raceSelect = $('tipRaceSelect');
  const option = raceSelect.options[raceSelect.selectedIndex];

  if (!option || !option.value) {
    $('tipsStatus').textContent = 'Válassz futamot.';
    return;
  }

  const raceId = option.value;
  const isSprint = option.dataset.eventType === 'sprint';

  const poleField = $('tipPoleDriver');
  const timeField = $('tipPoleTime');
  const winnerField = $('tipWinnerDriver');

  const tipRef = doc(db, 'users', currentUser.uid, 'tips', raceId);

  $('saveTipsButton').disabled = true;
  $('tipsStatus').textContent = 'Tippek mentése…';

  try {
    const snap = await getDoc(tipRef);
    const oldTip = snap.exists() ? snap.data() : {};

    const poleDriver = poleField.disabled
      ? (oldTip.poleDriver || '')
      : (resolveTipDriver(poleField.value)?.driverId || '');

    const poleTime = timeField.disabled
      ? (oldTip.poleTime || '')
      : normalizePoleTimeInput(timeField.value);

    const winnerDriver = winnerField.disabled
      ? (oldTip.winnerDriver || '')
      : (resolveTipDriver(winnerField.value)?.driverId || '');

    if ((!poleField.disabled && poleField.value.trim() && !poleDriver) || (!winnerField.disabled && winnerField.value.trim() && !winnerDriver)) {
      $('tipsStatus').textContent = 'Nem ismertem fel az egyik pilótanevet. Válassz a felajánlott nevek közül, vagy írd be a hivatalos vezetéknevet.';
      return;
    }
    if (
      (!poleField.disabled && !poleDriver) ||
      (!timeField.disabled && !poleTime) ||
      (!winnerField.disabled && !winnerDriver)
    ) {
      $('tipsStatus').textContent =
        'Tölts ki minden még nyitott tippmezőt.';
      return;
    }

    if (
      !timeField.disabled &&
      !/^\d+:\d{2}\.\d{3}$/.test(poleTime)
    ) {
      $('tipsStatus').textContent =
        'A pole idő formátuma például: 1:32.456';
      return;
    }

    const tipSeason = Number(option.dataset.season || 2026);
    const tipData = {
      raceId,
      raceName: option.dataset.raceName || option.textContent,
      eventType: isSprint ? 'sprint' : 'gp',
      season: tipSeason,
      year: tipSeason,
      poleDriver,
      poleTime,
      winnerDriver,
      updatedAt: serverTimestamp()
    };

    // A személyes tipp az elsődleges rekord.
    await setDoc(tipRef, tipData, { merge: true });

    // Csak azonos szezonú, nem lezárt csoportokba osztjuk meg.
    const groupsSnap = await getDocs(collection(db, 'groups'));
    const eligibleGroups = [];
    for (const groupDoc of groupsSnap.docs) {
      const groupData = groupDoc.data() || {};
      if (Number(groupData.season || 2026) !== tipSeason || groupData.status === 'closed') continue;
      const memberSnap = await getDoc(doc(db, 'groups', groupDoc.id, 'members', currentUser.uid));
      if (memberSnap.exists()) eligibleGroups.push({ id: groupDoc.id, member: memberSnap.data() || {} });
    }

    for (const group of eligibleGroups) {
      await setDoc(
        doc(db, 'groups', group.id, 'tips', `${currentUser.uid}_${raceId}`),
        {
          ...tipData,
          uid: currentUser.uid,
          username: group.member.username || group.member.displayName || currentUser.displayName || 'Versenyző',
          groupId: group.id
        },
        { merge: true }
      );
    }

$('tipsStatus').textContent = isSprint
  ? 'Sprinttippek sikeresen elmentve!'
  : 'GP-tippek sikeresen elmentve!';

    $('tipsStatus').textContent = isSprint
      ? 'Sprinttippek sikeresen elmentve!'
      : 'GP-tippek sikeresen elmentve!';
  } catch (error) {
    console.error('Tippmentési hiba:', error);
    $('tipsStatus').textContent =
      'Mentési hiba: ' + error.message;
  } finally {
    $('saveTipsButton').disabled = false;
  }
}

function updateTipFormLabels() {
  const option = $('tipRaceSelect')?.selectedOptions?.[0];
  const isSprint = option?.dataset.eventType === 'sprint';
  const poleTitle = $('tipPoleDriverTitle');
  const poleDescription = $('tipPoleDriverDescription');
  const timeTitle = $('tipPoleTimeTitle');
  const timeDescription = $('tipPoleTimeDescription');
  const winnerTitle = $('tipWinnerTitle');
  const winnerDescription = $('tipWinnerDescription');
  const referencePanel = $('tipReferencePanel');

  if (poleTitle) poleTitle.textContent = isSprint ? '01 – Sprint pole pozíció' : '01 – Nagydíj pole pozíció';
  if (poleDescription) poleDescription.textContent = isSprint
    ? 'Ki szerzi meg a sprint időmérőjén az első rajthelyet?'
    : 'Ki szerzi meg a nagydíj időmérőjén a pole pozíciót?';
  if (timeTitle) timeTitle.textContent = isSprint ? '02 – Sprint pole idő' : '02 – Nagydíj pole idő';
  if (timeDescription) timeDescription.textContent = isSprint
    ? 'Milyen köridővel szerzi meg a sprint pole pozícióját?'
    : 'Milyen köridővel szerzi meg a nagydíj pole pozícióját?';
  if (winnerTitle) winnerTitle.textContent = isSprint ? '03 – Sprint győztese' : '03 – Nagydíj győztese';
  if (winnerDescription) winnerDescription.textContent = isSprint
    ? 'Ki nyeri a sprintversenyt?'
    : 'Ki nyeri a vasárnapi nagydíjat?';

  // A jelenlegi referencia-betöltő a hagyományos GP-időmérő adatait olvassa.
  // Sprintnél nem mutatjuk ezt sprint-adatként, amíg a Sprint Shootout külön nincs bekötve.
  if (referencePanel) referencePanel.hidden = isSprint;
}

function showRaceSchedule() {
  const select = $('tipRaceSelect');
  const option = select.options[select.selectedIndex];

  if (!option || !option.value) {
    $('tipRaceInfo').textContent = 'Válassz egy futamot.';
    return;
  }

  function formatSession(name, date, time) {
    if (!date) return '';

    const dateTime = time
      ? new Date(`${date}T${time}`)
      : new Date(`${date}T00:00:00Z`);

    if (Number.isNaN(dateTime.getTime())) return '';

    const formatted = new Intl.DateTimeFormat('hu-HU', {
      timeZone: 'Europe/Budapest',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    }).format(dateTime);

    return `${name}: ${formatted}`;
  }

  const sessions = [
    formatSession(
      'Sprint időmérő',
      option.dataset.sprintQualifyingDate,
      option.dataset.sprintQualifyingTime
    ),
    formatSession(
      'Sprint',
      option.dataset.sprintDate,
      option.dataset.sprintTime
    ),
    formatSession(
      'Normál időmérő',
      option.dataset.qualifyingDate,
      option.dataset.qualifyingTime
    ),
    formatSession(
      'Nagydíj',
      option.dataset.raceDate,
      option.dataset.raceTime
    )
  ].filter(Boolean);

  $('tipRaceInfo').textContent = sessions.length
    ? sessions.join(' | ')
    : 'Ehhez a futamhoz nem érkezett minden eseményhez időpont az API-ból.';
}



function updateTipLocks() {
  const select = $('tipRaceSelect');
  const option = select.options[select.selectedIndex];

  const poleField = $('tipPoleDriver');
  const timeField = $('tipPoleTime');
  const winnerField = $('tipWinnerDriver');

  if (!option || !option.value) {
    poleField.disabled = false;
    timeField.disabled = false;
    winnerField.disabled = false;
    return;
  }

  const isSprint = option.dataset.eventType === 'sprint';

  function deadlinePassed(date, time) {
    if (!date) return false;

    const utcTime = time
      ? (time.endsWith('Z') ? time : `${time}Z`)
      : '00:00:00Z';

    const deadline = new Date(`${date}T${utcTime}`);

    return !Number.isNaN(deadline.getTime()) &&
      Date.now() >= deadline.getTime();
  }

  const poleLocked = isSprint
    ? deadlinePassed(
        option.dataset.sprintQualifyingDate,
        option.dataset.sprintQualifyingTime
      )
    : deadlinePassed(
        option.dataset.qualifyingDate,
        option.dataset.qualifyingTime
      );

  const winnerLocked = isSprint
    ? deadlinePassed(
        option.dataset.sprintDate,
        option.dataset.sprintTime
      )
    : deadlinePassed(
        option.dataset.raceDate,
        option.dataset.raceTime
      );

  poleField.disabled = poleLocked;

  // A sprint event does not use the normal GP pole-time field.
  timeField.disabled = poleLocked;

  winnerField.disabled = winnerLocked;
}



$('tipRaceSelect')?.addEventListener('change', updateTipFormLabels);
$('tipRaceSelect')?.addEventListener('change', showRaceSchedule);
$('tipRaceSelect')?.addEventListener('change', loadSavedTip);
$('tipRaceSelect')?.addEventListener('change', updateTipLocks);
$('tipRaceSelect')?.addEventListener('change', loadTipReferenceData);
function formatPoleTimeAsTyped(raw) {
  const original = String(raw || '').trim();
  if (!original) return '';
  // Ha a felhasználó már teljesen formázott időt ír be, a számjegyekből újraépítjük.
  // A beírás közben automatikusan megjelenik a kettőspont és a tizedespont.
  const digits = original.replace(/\D/g, '').slice(0, 6);
  if (!digits) return '';
  if (digits.length === 1) return digits;
  if (digits.length === 2) return `${digits[0]}:${digits.slice(1)}`;
  if (digits.length === 3) return `${digits[0]}:${digits.slice(1, 3)}`;
  return `${digits[0]}:${digits.slice(1, 3)}.${digits.slice(3)}`;
}
$('tipPoleTime')?.addEventListener('input', event => {
  const field = event.currentTarget;
  const formatted = formatPoleTimeAsTyped(field.value);
  if (field.value !== formatted) {
    field.value = formatted;
    try { field.setSelectionRange(field.value.length, field.value.length); } catch (_) {}
  }
  updateTipPredictionWarning();
});
$('tipPoleTime')?.addEventListener('blur', () => { $('tipPoleTime').value = normalizePoleTimeInput($('tipPoleTime').value); updateTipPredictionWarning(); });
$('saveTipsButton')?.addEventListener('click', saveTips);
updateTipFormLabels();
setInterval(() => {
  updateTipLocks();
}, 30000);

// APEX profil és sisakavatárok: teljes világbajnoki katalógus (1950–2025) + saját avatárok.
const helmetCatalog = [{"id":"farina-1950","name":"Giuseppe Farina","year":"1950","team":"Alfa Romeo","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1950-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/farina-1950.svg","imageUrl":"assets/helmets/world-champions/1950-1989/farina-1950.svg","championshipYear":1950,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"fangio-1951","name":"Juan Manuel Fangio","year":"1951","team":"Alfa Romeo","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1951-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/fangio-1951.svg","imageUrl":"assets/helmets/world-champions/1950-1989/fangio-1951.svg","championshipYear":1951,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"ascari-1952","name":"Alberto Ascari","year":"1952","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1952-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/ascari-1952.svg","imageUrl":"assets/helmets/world-champions/1950-1989/ascari-1952.svg","championshipYear":1952,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"ascari-1953","name":"Alberto Ascari","year":"1953","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1953-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/ascari-1953.svg","imageUrl":"assets/helmets/world-champions/1950-1989/ascari-1953.svg","championshipYear":1953,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"fangio-1954","name":"Juan Manuel Fangio","year":"1954","team":"Maserati / Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1954-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/fangio-1954.svg","imageUrl":"assets/helmets/world-champions/1950-1989/fangio-1954.svg","championshipYear":1954,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"fangio-1955","name":"Juan Manuel Fangio","year":"1955","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1955-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/fangio-1955.svg","imageUrl":"assets/helmets/world-champions/1950-1989/fangio-1955.svg","championshipYear":1955,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"fangio-1956","name":"Juan Manuel Fangio","year":"1956","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1956-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/fangio-1956.svg","imageUrl":"assets/helmets/world-champions/1950-1989/fangio-1956.svg","championshipYear":1956,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"fangio-1957","name":"Juan Manuel Fangio","year":"1957","team":"Maserati","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1957-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/fangio-1957.svg","imageUrl":"assets/helmets/world-champions/1950-1989/fangio-1957.svg","championshipYear":1957,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hawthorn-1958","name":"Mike Hawthorn","year":"1958","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1958-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/hawthorn-1958.svg","imageUrl":"assets/helmets/world-champions/1950-1989/hawthorn-1958.svg","championshipYear":1958,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"brabham-1959","name":"Jack Brabham","year":"1959","team":"Cooper","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1959-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/brabham-1959.svg","imageUrl":"assets/helmets/world-champions/1950-1989/brabham-1959.svg","championshipYear":1959,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"brabham-1960","name":"Jack Brabham","year":"1960","team":"Cooper","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1960-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/brabham-1960.svg","imageUrl":"assets/helmets/world-champions/1950-1989/brabham-1960.svg","championshipYear":1960,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"phil-hill-1961","name":"Phil Hill","year":"1961","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1961-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/phil-hill-1961.svg","imageUrl":"assets/helmets/world-champions/1950-1989/phil-hill-1961.svg","championshipYear":1961,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"graham-hill-1962","name":"Graham Hill","year":"1962","team":"BRM","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1962-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/graham-hill-1962.svg","imageUrl":"assets/helmets/world-champions/1950-1989/graham-hill-1962.svg","championshipYear":1962,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"jim-clark-1963","name":"Jim Clark","year":"1963","team":"Lotus","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1963-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/jim-clark-1963.svg","imageUrl":"assets/helmets/world-champions/1950-1989/jim-clark-1963.svg","championshipYear":1963,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"surtees-1964","name":"John Surtees","year":"1964","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1964-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/surtees-1964.svg","imageUrl":"assets/helmets/world-champions/1950-1989/surtees-1964.svg","championshipYear":1964,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"jim-clark-1965","name":"Jim Clark","year":"1965","team":"Lotus","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1965-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/jim-clark-1965.svg","imageUrl":"assets/helmets/world-champions/1950-1989/jim-clark-1965.svg","championshipYear":1965,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"brabham-1966","name":"Jack Brabham","year":"1966","team":"Brabham","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1966-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/brabham-1966.svg","imageUrl":"assets/helmets/world-champions/1950-1989/brabham-1966.svg","championshipYear":1966,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hulme-1967","name":"Denny Hulme","year":"1967","team":"Brabham","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1967-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/hulme-1967.svg","imageUrl":"assets/helmets/world-champions/1950-1989/hulme-1967.svg","championshipYear":1967,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"graham-hill-1968","name":"Graham Hill","year":"1968","team":"Lotus","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1968-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/graham-hill-1968.svg","imageUrl":"assets/helmets/world-champions/1950-1989/graham-hill-1968.svg","championshipYear":1968,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"stewart-1969","name":"Jackie Stewart","year":"1969","team":"Matra","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1969-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/stewart-1969.svg","imageUrl":"assets/helmets/world-champions/1950-1989/stewart-1969.svg","championshipYear":1969,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"rindt-1970","name":"Jochen Rindt","year":"1970","team":"Lotus","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1970-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/rindt-1970.svg","imageUrl":"assets/helmets/world-champions/1950-1989/rindt-1970.svg","championshipYear":1970,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"stewart-1971","name":"Jackie Stewart","year":"1971","team":"Tyrrell","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1971-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/stewart-1971.svg","imageUrl":"assets/helmets/world-champions/1950-1989/stewart-1971.svg","championshipYear":1971,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"fittipaldi-1972","name":"Emerson Fittipaldi","year":"1972","team":"Lotus","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1972-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/fittipaldi-1972.svg","imageUrl":"assets/helmets/world-champions/1950-1989/fittipaldi-1972.svg","championshipYear":1972,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"stewart-1973","name":"Jackie Stewart","year":"1973","team":"Tyrrell","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1973-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/stewart-1973.svg","imageUrl":"assets/helmets/world-champions/1950-1989/stewart-1973.svg","championshipYear":1973,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"fittipaldi-1974","name":"Emerson Fittipaldi","year":"1974","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1974-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/fittipaldi-1974.svg","imageUrl":"assets/helmets/world-champions/1950-1989/fittipaldi-1974.svg","championshipYear":1974,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"lauda-1975","name":"Niki Lauda","year":"1975","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1975-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/lauda-1975.svg","imageUrl":"assets/helmets/world-champions/1950-1989/lauda-1975.svg","championshipYear":1975,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hunt-1976","name":"James Hunt","year":"1976","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1976-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/hunt-1976.svg","imageUrl":"assets/helmets/world-champions/1950-1989/hunt-1976.svg","championshipYear":1976,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"lauda-1977","name":"Niki Lauda","year":"1977","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1977-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/lauda-1977.svg","imageUrl":"assets/helmets/world-champions/1950-1989/lauda-1977.svg","championshipYear":1977,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"andretti-1978","name":"Mario Andretti","year":"1978","team":"Lotus","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1978-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/andretti-1978.svg","imageUrl":"assets/helmets/world-champions/1950-1989/andretti-1978.svg","championshipYear":1978,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"scheckter-1979","name":"Jody Scheckter","year":"1979","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1979-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/scheckter-1979.svg","imageUrl":"assets/helmets/world-champions/1950-1989/scheckter-1979.svg","championshipYear":1979,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"jones-1980","name":"Alan Jones","year":"1980","team":"Williams","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1980-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/jones-1980.svg","imageUrl":"assets/helmets/world-champions/1950-1989/jones-1980.svg","championshipYear":1980,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"piquet-1981","name":"Nelson Piquet","year":"1981","team":"Brabham","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1981-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/piquet-1981.svg","imageUrl":"assets/helmets/world-champions/1950-1989/piquet-1981.svg","championshipYear":1981,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"rosberg-1982","name":"Keke Rosberg","year":"1982","team":"Williams","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1982-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/rosberg-1982.svg","imageUrl":"assets/helmets/world-champions/1950-1989/rosberg-1982.svg","championshipYear":1982,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"piquet-1983","name":"Nelson Piquet","year":"1983","team":"Brabham","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1983-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/piquet-1983.svg","imageUrl":"assets/helmets/world-champions/1950-1989/piquet-1983.svg","championshipYear":1983,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"lauda-1984","name":"Niki Lauda","year":"1984","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1984-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/lauda-1984.svg","imageUrl":"assets/helmets/world-champions/1950-1989/lauda-1984.svg","championshipYear":1984,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"prost-1985","name":"Alain Prost","year":"1985","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1985-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/prost-1985.svg","imageUrl":"assets/helmets/world-champions/1950-1989/prost-1985.svg","championshipYear":1985,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"prost-1986","name":"Alain Prost","year":"1986","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1986-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/prost-1986.svg","imageUrl":"assets/helmets/world-champions/1950-1989/prost-1986.svg","championshipYear":1986,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"piquet-1987","name":"Nelson Piquet","year":"1987","team":"Williams","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1987-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/piquet-1987.svg","imageUrl":"assets/helmets/world-champions/1950-1989/piquet-1987.svg","championshipYear":1987,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"senna-1988","name":"Ayrton Senna","year":"1988","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1988-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/senna-1988.svg","imageUrl":"assets/helmets/world-champions/1950-1989/senna-1988.svg","championshipYear":1988,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"prost-1989","name":"Alain Prost","year":"1989","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1989-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1950-1989/prost-1989.svg","imageUrl":"assets/helmets/world-champions/1950-1989/prost-1989.svg","championshipYear":1989,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"senna-1990","name":"Ayrton Senna","year":"1990","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1990-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/senna-1990.svg","imageUrl":"assets/helmets/world-champions/1990-2009/senna-1990.svg","championshipYear":1990,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"senna-1991","name":"Ayrton Senna","year":"1991","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1991-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/senna-1991.svg","imageUrl":"assets/helmets/world-champions/1990-2009/senna-1991.svg","championshipYear":1991,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"mansell-1992","name":"Nigel Mansell","year":"1992","team":"Williams","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1992-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/mansell-1992.svg","imageUrl":"assets/helmets/world-champions/1990-2009/mansell-1992.svg","championshipYear":1992,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"prost-1993","name":"Alain Prost","year":"1993","team":"Williams","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1993-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/prost-1993.svg","imageUrl":"assets/helmets/world-champions/1990-2009/prost-1993.svg","championshipYear":1993,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"schumacher-1994","name":"Michael Schumacher","year":"1994","team":"Benetton","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1994-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/schumacher-1994.svg","imageUrl":"assets/helmets/world-champions/1990-2009/schumacher-1994.svg","championshipYear":1994,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"schumacher-1995","name":"Michael Schumacher","year":"1995","team":"Benetton","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1995-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/schumacher-1995.svg","imageUrl":"assets/helmets/world-champions/1990-2009/schumacher-1995.svg","championshipYear":1995,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"damon-hill-1996","name":"Damon Hill","year":"1996","team":"Williams","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1996-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/damon-hill-1996.svg","imageUrl":"assets/helmets/world-champions/1990-2009/damon-hill-1996.svg","championshipYear":1996,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"villeneuve-1997","name":"Jacques Villeneuve","year":"1997","team":"Williams","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1997-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/villeneuve-1997.svg","imageUrl":"assets/helmets/world-champions/1990-2009/villeneuve-1997.svg","championshipYear":1997,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hakkinen-1998","name":"Mika Häkkinen","year":"1998","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1998-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/hakkinen-1998.svg","imageUrl":"assets/helmets/world-champions/1990-2009/hakkinen-1998.svg","championshipYear":1998,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hakkinen-1999","name":"Mika Häkkinen","year":"1999","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"1999-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/hakkinen-1999.svg","imageUrl":"assets/helmets/world-champions/1990-2009/hakkinen-1999.svg","championshipYear":1999,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"schumacher-2000","name":"Michael Schumacher","year":"2000","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2000-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/schumacher-2000.svg","imageUrl":"assets/helmets/world-champions/1990-2009/schumacher-2000.svg","championshipYear":2000,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"schumacher-2001","name":"Michael Schumacher","year":"2001","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2001-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/schumacher-2001.svg","imageUrl":"assets/helmets/world-champions/1990-2009/schumacher-2001.svg","championshipYear":2001,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"schumacher-2002","name":"Michael Schumacher","year":"2002","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2002-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/schumacher-2002.svg","imageUrl":"assets/helmets/world-champions/1990-2009/schumacher-2002.svg","championshipYear":2002,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"schumacher-2003","name":"Michael Schumacher","year":"2003","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2003-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/schumacher-2003.svg","imageUrl":"assets/helmets/world-champions/1990-2009/schumacher-2003.svg","championshipYear":2003,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"schumacher-2004","name":"Michael Schumacher","year":"2004","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2004-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/schumacher-2004.svg","imageUrl":"assets/helmets/world-champions/1990-2009/schumacher-2004.svg","championshipYear":2004,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"alonso-2005","name":"Fernando Alonso","year":"2005","team":"Renault","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2005-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/alonso-2005.svg","imageUrl":"assets/helmets/world-champions/1990-2009/alonso-2005.svg","championshipYear":2005,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"alonso-2006","name":"Fernando Alonso","year":"2006","team":"Renault","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2006-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/alonso-2006.svg","imageUrl":"assets/helmets/world-champions/1990-2009/alonso-2006.svg","championshipYear":2006,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"raikkonen-2007","name":"Kimi Räikkönen","year":"2007","team":"Ferrari","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2007-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/raikkonen-2007.svg","imageUrl":"assets/helmets/world-champions/1990-2009/raikkonen-2007.svg","championshipYear":2007,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hamilton-2008","name":"Lewis Hamilton","year":"2008","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2008-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/hamilton-2008.svg","imageUrl":"assets/helmets/world-champions/1990-2009/hamilton-2008.svg","championshipYear":2008,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"button-2009","name":"Jenson Button","year":"2009","team":"Brawn GP","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2009-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/1990-2009/button-2009.svg","imageUrl":"assets/helmets/world-champions/1990-2009/button-2009.svg","championshipYear":2009,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"vettel-2010","name":"Sebastian Vettel","year":"2010","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2010-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/vettel-2010.svg","imageUrl":"assets/helmets/world-champions/2010-2025/vettel-2010.svg","championshipYear":2010,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"vettel-2011","name":"Sebastian Vettel","year":"2011","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2011-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/vettel-2011.svg","imageUrl":"assets/helmets/world-champions/2010-2025/vettel-2011.svg","championshipYear":2011,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"vettel-2012","name":"Sebastian Vettel","year":"2012","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2012-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/vettel-2012.svg","imageUrl":"assets/helmets/world-champions/2010-2025/vettel-2012.svg","championshipYear":2012,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"vettel-2013","name":"Sebastian Vettel","year":"2013","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2013-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/vettel-2013.svg","imageUrl":"assets/helmets/world-champions/2010-2025/vettel-2013.svg","championshipYear":2013,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hamilton-2014","name":"Lewis Hamilton","year":"2014","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2014-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/hamilton-2014.svg","imageUrl":"assets/helmets/world-champions/2010-2025/hamilton-2014.svg","championshipYear":2014,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hamilton-2015","name":"Lewis Hamilton","year":"2015","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2015-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/hamilton-2015.svg","imageUrl":"assets/helmets/world-champions/2010-2025/hamilton-2015.svg","championshipYear":2015,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"rosberg-2016","name":"Nico Rosberg","year":"2016","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2016-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/rosberg-2016.svg","imageUrl":"assets/helmets/world-champions/2010-2025/rosberg-2016.svg","championshipYear":2016,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hamilton-2017","name":"Lewis Hamilton","year":"2017","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2017-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/hamilton-2017.svg","imageUrl":"assets/helmets/world-champions/2010-2025/hamilton-2017.svg","championshipYear":2017,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hamilton-2018","name":"Lewis Hamilton","year":"2018","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2018-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/hamilton-2018.svg","imageUrl":"assets/helmets/world-champions/2010-2025/hamilton-2018.svg","championshipYear":2018,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hamilton-2019","name":"Lewis Hamilton","year":"2019","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2019-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/hamilton-2019.svg","imageUrl":"assets/helmets/world-champions/2010-2025/hamilton-2019.svg","championshipYear":2019,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"hamilton-2020","name":"Lewis Hamilton","year":"2020","team":"Mercedes","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2020-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/hamilton-2020.svg","imageUrl":"assets/helmets/world-champions/2010-2025/hamilton-2020.svg","championshipYear":2020,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"verstappen-2021","name":"Max Verstappen","year":"2021","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2021-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/verstappen-2021.svg","imageUrl":"assets/helmets/world-champions/2010-2025/verstappen-2021.svg","championshipYear":2021,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"verstappen-2022","name":"Max Verstappen","year":"2022","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2022-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/verstappen-2022.svg","imageUrl":"assets/helmets/world-champions/2010-2025/verstappen-2022.svg","championshipYear":2022,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"verstappen-2023","name":"Max Verstappen","year":"2023","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2023-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/verstappen-2023.svg","imageUrl":"assets/helmets/world-champions/2010-2025/verstappen-2023.svg","championshipYear":2023,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"verstappen-2024","name":"Max Verstappen","year":"2024","team":"Red Bull","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2024-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/verstappen-2024.svg","imageUrl":"assets/helmets/world-champions/2010-2025/verstappen-2024.svg","championshipYear":2024,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."},{"id":"norris-2025","name":"Lando Norris","year":"2025","team":"McLaren","era":"champion","tag":"VILÁGBAJNOK","style":"helmet-generated","desc":"2025-es világbajnoki szezonhoz rendelt, stilizált sisakavatár. A pontos festéshez további év-specifikus referenciaellenőrzés szükséges.","imagePath":"assets/helmets/world-champions/2010-2025/norris-2025.svg","imageUrl":"assets/helmets/world-champions/2010-2025/norris-2025.svg","championshipYear":2025,"source":"Champion list: Motorsport Magazine; artwork is original stylized interpretation."}];

// 2026 current grid — original helmet photos loaded from their source host.
helmetCatalog.push(...[{"id":"colapinto-2026","name":"Franco Colapinto","year":"2026","team":"Alpine","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/colapinto.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/colapinto.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"gasly-2026","name":"Pierre Gasly","year":"2026","team":"Alpine","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/gasly.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/gasly.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"alonso-2026","name":"Fernando Alonso","year":"2026","team":"Aston Martin","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/alonso.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/alonso.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"stroll-2026","name":"Lance Stroll","year":"2026","team":"Aston Martin","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/stroll.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/stroll.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"bortoleto-2026","name":"Gabriel Bortoleto","year":"2026","team":"Audi","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/bortoleto.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/bortoleto.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"hulkenberg-2026","name":"Nico Hülkenberg","year":"2026","team":"Audi","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/hulkenberg.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/hulkenberg.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"perez-2026","name":"Sergio Pérez","year":"2026","team":"Cadillac","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/perez.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/perez.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"bottas-2026","name":"Valtteri Bottas","year":"2026","team":"Cadillac","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/bottas.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/bottas.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"leclerc-2026","name":"Charles Leclerc","year":"2026","team":"Ferrari","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/leclerc.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/leclerc.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"hamilton-2026","name":"Lewis Hamilton","year":"2026","team":"Ferrari","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/hamilton.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/hamilton.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"ocon-2026","name":"Esteban Ocon","year":"2026","team":"Haas","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/ocon.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/ocon.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"bearman-2026","name":"Oliver Bearman","year":"2026","team":"Haas","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/bearman.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/bearman.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"norris-2026","name":"Lando Norris","year":"2026","team":"McLaren","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/norris.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/norris.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"piastri-2026","name":"Oscar Piastri","year":"2026","team":"McLaren","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/piastri.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/piastri.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"russell-2026","name":"George Russell","year":"2026","team":"Mercedes","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/russell.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/russell.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"antonelli-2026","name":"Kimi Antonelli","year":"2026","team":"Mercedes","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/antonelli.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/antonelli.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"lindblad-2026","name":"Arvid Lindblad","year":"2026","team":"Racing Bulls","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/lindblad.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/lindblad.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"lawson-2026","name":"Liam Lawson","year":"2026","team":"Racing Bulls","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/lawson.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/lawson.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"hadjar-2026","name":"Isack Hadjar","year":"2026","team":"Red Bull","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/hadjar.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/hadjar.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"verstappen-2026","name":"Max Verstappen","year":"2026","team":"Red Bull","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/verstappen.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/verstappen.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"albon-2026","name":"Alexander Albon","year":"2026","team":"Williams","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/albon.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/albon.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."},{"id":"sainz-2026","name":"Carlos Sainz","year":"2026","team":"Williams","era":"current","tag":"2026 · AKTUÁLIS MEZŐNY","style":"external-photo","desc":"A 2026-os szezon alap sisakfestése. Eredeti sisakfotó, külső forrásból betöltve.","imagePath":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/sainz.png","imageUrl":"https://turn1visuals.com/f1-2026-assets/assets/driverhelmets/sainz.png","source":"Turn1Visuals — F1 2026 Assets; Formula 1 assets are property of Formula 1."}]);
let selectedHelmetId='schumacher-2000', previewHelmetId='schumacher-2000', helmetFilter='all';
const teamNames={ferrari:'Ferrari',mclaren:'McLaren',mercedes:'Mercedes',redbull:'Red Bull',williams:'Williams',astonmartin:'Aston Martin',alpine:'Alpine',racingbulls:'Racing Bulls',audi:'Audi',haas:'Haas'};
const driverNames={leclerc:'Charles Leclerc',hamilton:'Lewis Hamilton',verstappen:'Max Verstappen',norris:'Lando Norris',piastri:'Oscar Piastri',russell:'George Russell',alonso:'Fernando Alonso',sainz:'Carlos Sainz'};
function helmetFor(id){return helmetCatalog.find(h=>h.id===id)||helmetCatalog.find(h=>h.id==='schumacher-2000')||helmetCatalog[0];}
let helmetCatalogLoadStarted = false;
async function loadHelmetCatalogFromFirestore(){
  if(helmetCatalogLoadStarted)return;
  helmetCatalogLoadStarted=true;
  try{
    const snapshot=await getDocs(collection(db,'helmetCatalog'));
    if(snapshot.empty)return;
    const remoteEntries=await Promise.all(snapshot.docs.map(async docSnap=>{
      const data=docSnap.data()||{};
      if(String(data.year||'')!=='2026')return null;
      const id=data.id||docSnap.id;
      const existing=helmetCatalog.find(h=>h.id===id)||{};
      const entry={...existing,...data,id,year:String(data.year||existing.year||'2026')};
      const storagePath=data.storagePath||'';
      if(storagePath){
        try{entry.imageUrl=await getDownloadURL(storageRef(storage,storagePath));}
        catch(error){console.info('Sisakkép Storage-képe még nem érhető el:',id,error?.message||error);}
      }
      if(!entry.imageUrl)entry.imageUrl=existing.imageUrl||'';
      return entry;
    }));
    remoteEntries.filter(Boolean).forEach(entry=>{
      const index=helmetCatalog.findIndex(h=>h.id===entry.id);
      if(index>=0)helmetCatalog[index]={...helmetCatalog[index],...entry};
      else helmetCatalog.push(entry);
    });
    if($('helmetGallery'))renderHelmetGallery();
  }catch(error){
    // A Firestore-katalógus hiánya vagy jogosultsági hibája nem akadályozhatja a statikus galéria használatát.
    console.info('Firestore sisakkatalógus nem érhető el; a beépített katalógus marad aktív:',error?.message||error);
  }
}
function updateProfileIdentity(d={}){const h=helmetFor(d.helmetId||selectedHelmetId);selectedHelmetId=d.helmetId||selectedHelmetId;const name=d.username||d.displayName||currentUser?.displayName||'Versenyző';$('profileDisplayName').textContent=name;$('profileMeta').textContent=`${teamNames[d.team]||'Ferrari'}-szurkoló · APEX F1 Tipp 2026`;$('profileUsername').textContent=d.username||'Nincs megadva';$('profileTeam').textContent=teamNames[d.team]||'Ferrari';$('profileDriver').textContent=driverNames[d.favoriteDriver]||'Charles Leclerc';$('profileAvatarLarge').className='helmet-avatar helmet-avatar-image';$('profileAvatarLarge').innerHTML=`<img src="${h.imageUrl}" alt="${h.name} ${h.year} sisak">`;const headerAvatar=$('headerAvatar');if(headerAvatar){headerAvatar.src=h.imageUrl;headerAvatar.classList.remove('hidden');headerAvatar.alt=`${h.name} sisak avatár`;}$('profileBadgeRow').innerHTML='<span class="profile-badge">🏁 APEX GRID MEMBER</span>';renderHelmetGallery();}
function renderHelmetGallery(){const q=($('helmetSearch')?.value||'').toLocaleLowerCase('hu'),f=$('helmetYearFilter')?.value||helmetFilter;const list=helmetCatalog.filter(h=>{const y=Number(h.year);const inEra=f==='all'||f==='champion'||(f==='classic'&&y>=1950&&y<=1989)||(f==='modern'&&y>=1990&&y<=2023)||(f==='current'&&y>=2024);return inEra&&(`${h.name} ${h.year} ${h.team}`.toLocaleLowerCase('hu').includes(q));});$('helmetGallery').innerHTML=list.map(h=>`<button class="helmet-card ${h.id===previewHelmetId?'selected':''}" data-helmet-id="${h.id}"><span class="helmet-art"><img class="helmet-image" src="${h.imageUrl}" alt="${h.name} ${h.year} sisak" loading="lazy"></span><span class="helmet-card-copy"><strong>${h.name}</strong><small>${h.year} · ${h.team}</small><span class="helmet-tag">${h.tag}</span></span></button>`).join('')||'<p class="subtle">Nincs találat a keresésre.</p>';document.querySelectorAll('[data-helmet-id]').forEach(b=>b.addEventListener('click',()=>selectHelmet(b.dataset.helmetId)));const h=helmetFor(previewHelmetId);$('helmetPreviewArt').className='helmet-preview-art';$('helmetPreviewArt').innerHTML=`<img class="helmet-image helmet-image-large" src="${h.imageUrl}" alt="${h.name} ${h.year} sisak">`;$('helmetPreviewTag').textContent=h.tag;$('helmetPreviewName').textContent=`${h.name} · ${h.year}`;$('helmetPreviewMeta').textContent=`${h.team} · ${h.era==='champion'?'Világbajnoki szezon':h.era==='classic'?'Classic Legends':h.era==='current'?'Aktuális mezőny':'Modern Icons'}`;$('helmetPreviewDescription').textContent=h.desc;$('saveHelmetButton').textContent=h.id===selectedHelmetId?'✓ Ez a jelenlegi avatárod':'✓ Ezt az avatárt választom';}
function selectHelmet(id){previewHelmetId=id;renderHelmetGallery();}
document.querySelectorAll('[data-helmet-filter]').forEach(b=>b.addEventListener('click',()=>{helmetFilter=b.dataset.helmetFilter;document.querySelectorAll('[data-helmet-filter]').forEach(x=>x.classList.toggle('active',x===b));$('helmetYearFilter').value=helmetFilter;renderHelmetGallery();}));$('helmetSearch')?.addEventListener('input',renderHelmetGallery);$('helmetYearFilter')?.addEventListener('change',e=>{helmetFilter=e.target.value;document.querySelectorAll('[data-helmet-filter]').forEach(x=>x.classList.toggle('active',x.dataset.helmetFilter===helmetFilter));renderHelmetGallery();});
$('saveHelmetButton')?.addEventListener('click',async()=>{if(!currentUser){$('helmetSaveStatus').textContent='A mentéshez jelentkezz be.';return;}selectedHelmetId=previewHelmetId;const b=$('saveHelmetButton');b.disabled=true;$('helmetSaveStatus').textContent='Mentés…';try{await setDoc(doc(db,'users',currentUser.uid),{helmetId:selectedHelmetId,updatedAt:serverTimestamp()},{merge:true});const h=helmetFor(selectedHelmetId);$('profileAvatarLarge').className='helmet-avatar helmet-avatar-image';$('profileAvatarLarge').innerHTML=`<img src="${h.imageUrl}" alt="${h.name} ${h.year} sisak">`;const av=$('headerAvatar');if(av){av.src=h.imageUrl;av.classList.remove('hidden');av.alt=`${h.name} sisak avatár`;} $('helmetSaveStatus').textContent='Az avatár elmentve a profilodba és a fejlécbe.';renderHelmetGallery();toast('Sisakavatár mentve.');}catch(e){$('helmetSaveStatus').textContent='Mentési hiba: '+e.message;}finally{b.disabled=false;}});
$('profileEditButton')?.addEventListener('click',()=>{ $('accountSettingsPanel')?.scrollIntoView({behavior:'smooth',block:'start'}); });
loadHelmetCatalogFromFirestore();
async function loadProfileStats(){if(!currentUser)return;try{const snap=await getDoc(doc(db,'users',currentUser.uid));const d=snap.exists()?snap.data():{};updateProfileIdentity(d);const scoresSnap=await getDocs(collection(db,'users',currentUser.uid,'scores'));let total=0,hits=0,best=0; scoresSnap.forEach(x=>{const v=x.data();total+=Number(v.points||v.totalPoints||0);hits+=Number(v.hits||v.correctCount||0);best=Math.max(best,Number(v.points||v.totalPoints||0));});$('profilePoints').textContent=total||'—';$('profileHits').textContent=hits||'—';$('profileBest').textContent=best||'—';$('profileRank').textContent='—';}catch(e){console.info('Profilstatisztika nem elérhető',e);$('profilePoints').textContent='—';$('profileHits').textContent='—';$('profileBest').textContent='—';$('profileRank').textContent='—';}}

function showOnlyPage(pageId) {
  const content = document.querySelector('.content');
  if (!content) return;
  [...content.children].forEach(el => {
    const isFooter = el.classList.contains('footer');
    const isPage = ['tipsPage', 'groupsPage', 'rankingPage', 'statsPage', 'calendarPage', 'profilePage', 'newsPage'].includes(el.id);
    if (isPage) el.classList.toggle('hidden', el.id !== pageId);
    else el.classList.toggle('hidden', pageId !== 'home' && !isFooter);
  });
  if (pageId === 'home') {
    [...content.children].forEach(el => {
      if (!['tipsPage', 'groupsPage', 'rankingPage', 'statsPage', 'calendarPage', 'profilePage', 'newsPage'].includes(el.id)) el.classList.remove('hidden');
    });
  }
}
function showTipsPage() {
  if (!$('tipsPage')) return toast('A tippoldal HTML-része hiányzik.');
  showOnlyPage('tipsPage');
}
function showHomePage() {
  showOnlyPage('home');
}

function showNewsPage() {
  const content=document.querySelector('.content'); if(!content)return;
  let page=$('newsPage'); if(!page){page=document.createElement('section');page.id='newsPage';page.className='news-page';content.appendChild(page);}
  const tk=$('teamSelect')?.value||'ferrari', dk=$('driverSelect')?.value||'leclerc';
  const teams={ferrari:'Ferrari',mclaren:'McLaren',mercedes:'Mercedes',redbull:'Red Bull',williams:'Williams',astonmartin:'Aston Martin',alpine:'Alpine',racingbulls:'Racing Bulls',audi:'Audi',haas:'Haas'};
  const drivers={leclerc:'Charles Leclerc',hamilton:'Lewis Hamilton',verstappen:'Max Verstappen',norris:'Lando Norris',piastri:'Oscar Piastri',russell:'George Russell',antonelli:'Andrea Kimi Antonelli',alonso:'Fernando Alonso',stroll:'Lance Stroll',sainz:'Carlos Sainz',albon:'Alex Albon',gasly:'Pierre Gasly',ocon:'Esteban Ocon',bearman:'Oliver Bearman',lawson:'Liam Lawson',hadjar:'Isack Hadjar',hulkenberg:'Nico Hülkenberg',bortoleto:'Gabriel Bortoleto'};
  const team=teams[tk]||tk,driver=drivers[dk]||dk;
  const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const card=(name,type,title,desc,i)=>`<article class="news-demo-card"><div class="news-demo-art news-demo-art-${i}"><span>${esc(type)}</span></div><div class="news-demo-copy"><small>${esc(name)} · MINTA</small><h3>${esc(title)}</h3><p>${esc(desc)}</p><span class="news-demo-badge">DEMO – NINCS ÉLŐ FORRÁS</span></div></article>`;
  page.innerHTML=`<div class="news-page-hero"><span class="eyebrow">APEX · SZEMÉLYRE SZABOTT PADDOCK</span><h1>Hírek</h1><p>Az F1 világa a kedvenc csapatodra és pilótádra szűrve.</p><div class="news-chip-row"><span>🏁 ${esc(team)}</span><span>🏎 ${esc(driver)}</span><span>Magyar hírfolyam</span></div></div><div class="news-feed-toolbar"><div><h2>Személyes hírfolyam</h2><p>A profilbeállításaidból veszi a kedvenceidet.</p></div><div class="news-tabs"><button class="active" data-feed-tab="both">Mindkettő</button><button data-feed-tab="team">Csapatom</button><button data-feed-tab="driver">Pilótám</button></div></div><div class="news-feed-grid" id="newsFeedGrid"><section class="news-feed-column" data-news-kind="team"><header><h2>${esc(team)} hírei</h2><span>CSAPAT</span></header>${card(team,'FEJLESZTÉS','Technikai fejlesztések és hétvégi felkészülés','Itt jelennek majd meg a kiválasztott csapat ellenőrzött, magyar összefoglalói.',1)}${card(team,'PADDOCK','Csapatnyilatkozatok és háttér','A hírkártyák a forráshoz vezető hivatkozást is tartalmazzák majd.',2)}</section><section class="news-feed-column" data-news-kind="driver"><header><h2>${esc(driver)} hírei</h2><span>PILÓTA</span></header>${card(driver,'INTERJÚ','Nyilatkozatok és versenyhírek','Itt jelennek majd meg a kedvenc pilótádhoz kapcsolódó hírek.',3)}${card(driver,'ELEMZÉS','Teljesítmény és versenyhétvége','A végleges rendszerben a forrás, a dátum és az eredeti cikk linkje is látszik majd.',4)}</section></div><div class="account-setting-note news-demo-note"><strong>Állapot:</strong> a személyre szabott felület helyreállítva; élő hírek, automatikus fordítás és értesítések bekötése következő fejlesztési lépés.</div>`;
  showOnlyPage('newsPage');
  page.querySelectorAll('[data-feed-tab]').forEach(b=>b.addEventListener('click',()=>{page.querySelectorAll('[data-feed-tab]').forEach(x=>x.classList.toggle('active',x===b));const grid=$('newsFeedGrid');grid.classList.toggle('feed-only-team',b.dataset.feedTab==='team');grid.classList.toggle('feed-only-driver',b.dataset.feedTab==='driver');}));
}

function openSection(key) {
  if (key === 'profile') { if (!currentUser) { $('loginOverlay').classList.remove('hidden'); $('loginStatus').textContent = 'A fiókod megtekintéséhez jelentkezz be.'; return; } showOnlyPage('profilePage'); loadProfileStats(); return; }
  if (key === 'settings') { if (!currentUser) { $('loginOverlay').classList.remove('hidden'); $('loginStatus').textContent = 'A fiókbeállításokhoz jelentkezz be.'; return; } showOnlyPage('profilePage'); $('accountSettingsPanel')?.scrollIntoView({behavior:'smooth',block:'start'}); return; }
  if (key === 'tips') { goTips(); return; }
  if (key === 'home') { showHomePage(); return; }
  if (key === 'teams') { showGroupsPage(); return; }
  if (key === 'ranking') { showOnlyPage('rankingPage'); loadScoreboard(); return; }
  if (key === 'stats') { showOnlyPage('statsPage'); loadScoreboard(); return; }
  if (key === 'calendar') { showOnlyPage('calendarPage'); initCalendar(); return; }
  if (key === 'news') { showNewsPage(); return; }
  showHomePage();
  const messages = {
    drivers: 'A pilótalista bekötése következik.',
    rules: 'A játékszabályok bekötése következik.'
  };
  toast(messages[key] || 'Ez a nézet később készül el.');
}


// APEX naptár: lista, havi nézet és pályafelfedező
let calRaces=[],calFilter='all',calView='list',calMonth=new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),1)),calSelected=null,calLoaded=false,calSeasonYear=new Date().getUTCFullYear();
const calFlags={Australia:'🇦🇺',China:'🇨🇳',Japan:'🇯🇵',Bahrain:'🇧🇭','Saudi Arabia':'🇸🇦','United States':'🇺🇸',Canada:'🇨🇦',Monaco:'🇲🇨',Spain:'🇪🇸',Austria:'🇦🇹','United Kingdom':'🇬🇧',Hungary:'🇭🇺',Belgium:'🇧🇪',Netherlands:'🇳🇱',Italy:'🇮🇹',Azerbaijan:'🇦🇿',Singapore:'🇸🇬',Mexico:'🇲🇽',Brazil:'🇧🇷',Qatar:'🇶🇦','United Arab Emirates':'🇦🇪'};
function ce(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function cf(r){const circuitId=String(r.Circuit?.circuitId||'').toLowerCase();const isLasVegas=['vegas','las_vegas','las-vegas'].includes(circuitId)||/las vegas/i.test(r.Circuit?.circuitName||'');const country=isLasVegas?'United States':(r.Circuit?.Location?.country||'');const flag=isLasVegas?'us':countryIso(country);const url=isLasVegas?'':r._openf1?.country_flag;return url?`<img class="flag-img" src="${ce(url)}" alt="${ce(country||'Ország zászlaja')}" loading="lazy" onerror="this.style.display='none'">`:`<img class="flag-img" src="https://flagcdn.com/w40/${flag}.png" alt="${ce(country||'Ország zászlaja')}" loading="lazy" onerror="this.outerHTML='🏁'">`; }
function countryIso(country){const m={'Australia':'au','China':'cn','Japan':'jp','Bahrain':'bh','Saudi Arabia':'sa','United States':'us','Canada':'ca','Monaco':'mc','Spain':'es','Austria':'at','United Kingdom':'gb','Hungary':'hu','Belgium':'be','Netherlands':'nl','Italy':'it','Azerbaijan':'az','Singapore':'sg','Mexico':'mx','Brazil':'br','Qatar':'qa','United Arab Emirates':'ae','Portugal':'pt','France':'fr','Germany':'de','Russia':'ru','Turkey':'tr','South Korea':'kr'};return m[country]||'un';}
const OPENF1='https://api.openf1.org/v1';
function openF1For(r){return r._openf1||{};}
function circuitTypeHu(value){const type=String(value||'').trim().toLowerCase();const labels={'permanent':'Állandó versenypálya','temporary - street':'Ideiglenes utcai pálya','temporary - road':'Ideiglenes közúti pálya'};return labels[type]|| (value ? String(value) : '–');}
function cd(r,o={day:'numeric',month:'long',year:'numeric'}){return new Date(`${r.date}T${r.time||'12:00:00Z'}`).toLocaleDateString('hu-HU',{...o,timeZone:'UTC'});}
function cs(r){return r._eventType==='sprint';}
function cv(){return calRaces.filter(r=>calFilter==='all'||(calFilter==='sprint'?cs(r):!cs(r)));}
function cn(r){return String(r.raceName||'Formula 1 futam').replace(/\s*Grand Prix\s*/i,' Nagydíj').replace(/\s+/g,' ').trim();}
function cmeta(r){const p=profileFor(r);return `<span class="meta-chip">▦ ${ce(cd(r))}</span><span class="meta-chip">⌁ ${p.length?p.length.toFixed(3).replace('.',',')+' km':'–'}</span><span class="meta-chip">◉ ${p.laps||'–'} kör</span>`;}
function cnext(){const r=calRaces.filter(x=>new Date(`${x.date}T${x.time||'12:00:00Z'}`).getTime()>Date.now()).sort((a,b)=>a.date.localeCompare(b.date))[0]||calRaces.at(-1);if(!r)return;const sprint=cs(r),country=r.Circuit?.Location?.country||'',locality=r.Circuit?.Location?.locality||'';const date=cd(r,{weekday:'long',day:'numeric',month:'long',year:'numeric'});$('calendarPageTitle').textContent=`${calSeasonYear}-os szezon naptár`;$('calendarNext').innerHTML=`<div class="calendar-next-copy"><span class="status-pill">KÖVETKEZŐ ESEMÉNY</span><div class="calendar-next-title-row"><span class="calendar-next-flag">${cf(r)}</span><div><h2>${ce(cn(r))}${sprint?' – Sprint':''}</h2><p>${ce(r.Circuit?.circuitName||'')} <span>·</span> ${ce(locality)}${locality?', ':''}${ce(country)}</p></div></div><div class="next-meta"><span class="meta-chip">▦ ${ce(date)}</span><span class="meta-chip">⌁ ${ce(profileFor(r).length?profileFor(r).length.toFixed(3).replace('.',',')+' km':'Pályaadat betöltés alatt')}</span><span class="meta-chip">${sprint?'SPRINT HÉTVÉGE':'FŐFUTAM'}</span></div></div><div class="calendar-next-art"><span class="calendar-next-round">${String(r.round).padStart(2,'0')}</span><span class="calendar-next-art-label">APEX <b>RACE WEEKEND</b></span></div>`;}
function clist(){const rs=cv();$('calendarCount').textContent=`${calRaces.length} futamhétvége · ${calSeasonYear}`;$('calendarListCount').textContent=`${rs.length} esemény`;$('calendarRaceList').innerHTML=rs.map(r=>{let sp=cs(r),key=`${r.round}-${r._eventType||'gp'}`,opened=String(calSelected)===key;return `<div class="calendar-race-wrap"><button class="calendar-race ${sp?'sprint':''} ${opened?'expanded':''}" data-cr="${ce(r.round)}" data-event="${ce(r._eventType||'gp') }" aria-expanded="${opened}"><span class="race-number">${String(r.round).padStart(2,'0')}</span><span class="race-flag">${cf(r)}</span><span class="race-main"><strong>${ce(cn(r))}${sp?' – Sprint':''}</strong><small>${ce(r.Circuit?.circuitName||'')} · ${ce(r.Circuit?.Location?.locality||'')}, ${ce(r.Circuit?.Location?.country||'')}</small></span><span class="race-date"><small>${ce(cd(r,{weekday:'short',day:'numeric',month:'short'}))}</small></span><span class="race-type ${sp?'sprint':''}">${sp?'SPRINT':'NAGYDÍJ'}</span><span class="race-open">${opened?'Bezárás ↑':'Részletek ↓'}</span></button><div class="calendar-inline-detail ${opened?'':'hidden'}" id="inline-detail-${key}"></div></div>`}).join('')||'<div class="loading-state">Nincs esemény ebben a szűrésben.</div>';$('calendarRaceList').querySelectorAll('[data-cr]').forEach(b=>b.onclick=()=>ctoggleInline(b.dataset.cr,b.dataset.event));if(calSelected){const r=rs.find(x=>`${x.round}-${x._eventType||'gp'}`===String(calSelected));if(r)renderCircuitDetail(r,`inline-detail-${calSelected}`);}}
function ctoggleInline(round,eventType){
  const key=String(round)+'-'+(eventType||'gp');
  const list=$('calendarRaceList');
  const button=list?.querySelector('[data-cr="'+round+'"][data-event="'+(eventType||'gp')+'"]');
  if(!button)return;
  const close=(selectedKey)=>{
    if(!selectedKey)return;
    const parts=String(selectedKey).split('-');
    const oldButton=list?.querySelector('[data-cr="'+parts[0]+'"][data-event="'+(parts[1]||'gp')+'"]');
    const oldDetail=$('inline-detail-'+selectedKey);
    oldButton?.classList.remove('expanded');
    oldButton?.setAttribute('aria-expanded','false');
    const oldLabel=oldButton?.querySelector('.race-open');
    if(oldLabel)oldLabel.textContent='Részletek ↓';
    oldDetail?.classList.add('hidden');
  };
  if(String(calSelected)===key){
    close(key);
    calSelected=null;
    return;
  }
  close(calSelected);
  calSelected=key;
  const detail=$('inline-detail-'+key);
  if(!detail)return;
  button.classList.add('expanded');
  button.setAttribute('aria-expanded','true');
  const label=button.querySelector('.race-open');
  if(label)label.textContent='Bezárás ↑';
  const race=cv().find(x=>String(x.round)+'-'+(x._eventType||'gp')===key);
  if(race)renderCircuitDetail(race,'inline-detail-'+key);
  detail.classList.remove('hidden');

  // Align the opened event header below the sticky top bar.
  const topbar=document.querySelector('.topbar');
  const visibleTop=topbar ? topbar.getBoundingClientRect().bottom : 0;
  const eventTop=button.getBoundingClientRect().top;
  const offset=eventTop-visibleTop-8;
  if(Math.abs(offset)>2){const reduceMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;window.scrollBy({top:offset,behavior:reduceMotion?'auto':'smooth'});}
}
function cmonth(){let y=calMonth.getUTCFullYear(),m=calMonth.getUTCMonth(),off=(new Date(Date.UTC(y,m,1)).getUTCDay()+6)%7,days=new Date(Date.UTC(y,m+1,0)).getUTCDate(),prev=new Date(Date.UTC(y,m,0)).getUTCDate();$('calendarMonthTitle').textContent=calMonth.toLocaleDateString('hu-HU',{month:'long',year:'numeric',timeZone:'UTC'});let out=['H','K','SZE','CS','P','SZO','V'].map(n=>`<div class="month-day-name">${n}</div>`).join('');for(let i=0;i<42;i++){let d=i-off+1,inside=d>0&&d<=days,num=d<1?prev+d:d>days?d-days:d,key=`${y}-${String(m+1).padStart(2,'0')}-${String(num).padStart(2,'0')}`,ev=inside?cv().filter(r=>r.date===key):[];out+=`<div class="month-cell ${inside?'':'muted'}"><span class="day-num">${num}</span>${ev.map(r=>`<button class="month-event ${cs(r)?'sprint':''}" data-cm="${ce(r.round)}" data-event="${cs(r)?'sprint':'gp'}"><span>${cf(r)} ${ce(cn(r))}</span><span>${cs(r)?'Sprint':'Nagydíj'}</span></button>`).join('')}</div>`;}$('calendarMonthGrid').innerHTML=out;$('calendarMonthGrid').querySelectorAll('[data-cm]').forEach(b=>b.onclick=()=>cselect(b.dataset.cm,b.dataset.event));let ev=cv().filter(r=>{let d=new Date(r.date+'T12:00:00Z');return d.getUTCFullYear()===y&&d.getUTCMonth()===m});$('calendarMonthEvents').innerHTML=ev.map(r=>`<button class="calendar-race ${cs(r)?'sprint':''}" data-cr="${ce(r.round)}"><span class="race-number">${r.round}.</span><span class="race-flag">${cf(r)}</span><span class="race-main"><strong>${ce(cn(r))}${cs(r)?' – Sprint':''}</strong><small>${ce(r.Circuit?.circuitName||'')}</small></span><span class="race-date">${ce(cd(r))}</span><span class="race-type ${cs(r)?'sprint':''}">${cs(r)?'SPRINT':'NAGYDÍJ'}</span></button>`).join('')||'<div class="loading-state">Ebben a hónapban nincs futam.</div>';$('calendarMonthEvents').querySelectorAll('[data-cr]').forEach(b=>b.onclick=()=>cselect(b.dataset.cr));}
function ctrack(){let rs=cv();$('calendarTrackPicker').innerHTML=rs.map(r=>`<button class="track-pick ${String(r.round)===String(calSelected)?'active':''}" data-ct="${ce(r.round)}"><span class="race-flag">${cf(r)}</span><span><strong>${ce(cn(r))}</strong><small>${ce(r.Circuit?.Location?.locality||'')} · ${ce(cd(r,{day:'numeric',month:'short'}))}</small></span></button>`).join('');$('calendarTrackPicker').querySelectorAll('[data-ct]').forEach(b=>b.onclick=()=>{calSelected=b.dataset.ct;ctrack();});let r=rs.find(x=>String(x.round)===String(calSelected))||rs[0];if(!r){$('calendarTrackDetail').innerHTML='<div class="loading-state">Nincs pályaadat.</div>';return;}renderCircuitDetail(r,'calendarTrackDetail');}
function renderCircuitDetail(r,targetId){const sessionId=`openf1SessionData-${targetId}`,mapHostId=`track-map-host-${targetId}`;let p=profileFor(r),o=openF1For(r);const circuitIdAliases={albert_park:'australia',shanghai:'china',suzuka:'japan',jeddah:'saudi-arabia',miami:'miami',villeneuve:'canada',monaco:'monaco',portimao:'portugal',silverstone:'great-britain',red_bull_ring:'austria',spa:'belgium',hungaroring:'hungary',monza:'italy',madring:'madrid',baku:'azerbaijan',istanbul:'turkiye',marina_bay:'singapore',americas:'united-states',rodriguez:'mexico',interlagos:'brazil',vegas:'las-vegas',losail:'qatar',yas_marina:'abu-dhabi'};const rawCircuitId=r.Circuit?.circuitId||'';const seedCircuit=CIRCUIT_SEED.circuits.find(x=>Number(x.season)===Number(String(r.date||'').slice(0,4)||calSeasonYear)&&(x.circuitId===rawCircuitId||x.circuitId===circuitIdAliases[rawCircuitId]));$(targetId).innerHTML=`<div class="track-detail-head"><div><h2>${cf(r)} ${ce(cn(r))}</h2><p>${ce(r.Circuit?.circuitName||'')} · ${ce(r.Circuit?.Location?.locality||'')}, ${ce(r.Circuit?.Location?.country||'')}</p></div><span class="track-number">${ce(r.round)}. futam</span></div><div class="track-map-wrap"><div id="${mapHostId}" class="track-map-host"><div class="loading-state">Eredeti pályarajz betöltése…</div></div><div class="track-stats"><div class="track-stat"><small>PÁLYAHOSSZ</small><strong>${p.length?p.length.toFixed(3).replace('.',',')+' km':'–'}</strong></div><div class="track-stat"><small>KÖRÖK</small><strong>${p.laps||'–'}</strong></div><div class="track-stat"><small>KANYAROK</small><strong>${p.corners||'–'}</strong></div><div class="track-stat"><small>VERSENYTÁV</small><strong>${p.length&&p.laps?(p.length*p.laps).toFixed(3).replace('.',',')+' km':'–'}</strong></div></div></div><div class="track-facts"><strong>Helyszín:</strong> ${ce(r.Circuit?.Location?.locality||'–')}, ${ce(r.Circuit?.Location?.country||'–')}<br><strong>Dátum:</strong> ${ce(cd(r))}<br><strong>Pályatípus:</strong> ${ce(circuitTypeHu(o.circuit_type))}<br><strong>Hivatalos eseménynév:</strong> ${ce(o.meeting_official_name||'–')}<br><strong>Pályainformáció:</strong> ${ce(p.fact||'A pályaprofil részletes adatai később bővíthetők.')}<section class="race-guide"><div class="race-guide-heading"><span class="race-guide-kicker">APEX RACE GUIDE</span><h3>Versenyhétvége-kalauz</h3><p>A futam előtti hétfői összefoglaló legfontosabb tudnivalói.</p></div>${(()=>{const g=r.raceGuide||seedCircuit?.raceGuide||{};const items=[['Pálya karaktere',g.trackCharacter],['Gumikopás',g.tireWear],['Előzési lehetőségek',g.overtaking],['Stratégiai érdekesség',g.strategy],['Érdekességek',Array.isArray(g.facts)?g.facts.join(' · '):g.facts]];const ready=items.filter(x=>x[1]&&String(x[1]).trim());return ready.length?`<div class="race-guide-grid">${ready.map(x=>`<article class="race-guide-item"><small>${ce(x[0])}</small><p>${ce(x[1])}</p></article>`).join('')}</div>`:'<div class="race-guide-empty">A futamhoz tartozó hétfői pályakalauz még nincs feltöltve. Itt jelennek majd meg a pálya karakterére, a gumikezelésre, az előzési lehetőségekre és az érdekességekre vonatkozó információk.</div>';})()}</section>${(()=>{const h=seedCircuit?.raceHistoryStats;if(!h)return '';const rows=[h.safetyCar,h.virtualSafetyCar,h.redFlag];return `<section class="race-history"><div class="race-history-heading"><span class="race-guide-kicker">APEX RACE HISTORY</span><h3>${ce(h.title||'Történeti versenyadatok')}</h3><p>${ce(h.scope||'')}</p></div><div class="race-history-grid">${rows.map(x=>`<article class="race-history-card"><small>${ce(x.label)}</small><strong>${x.percent}%</strong><span>${x.count} / ${x.total} futam · ${ce(x.coverage||'')}</span><div class="race-history-bar"><i style="width:${Math.max(0,Math.min(100,x.percent))}%"></i></div><em>${Number.isFinite(x.lastTenPercent)?`${ce(x.recentLabel||"Utolsó 10 GP")}: ${x.lastTenPercent}%`:""}</em></article>`).join('')}</div><p class="race-history-note">${ce(h.note||'')}</p></section>`;})()}</div>`;loadCircuitSvg(r.Circuit?.circuitId||"",r.Circuit?.circuitName||cn(r),r.date||r._seasonYear||"2026",mapHostId).catch(e=>{console.info("Helyi F1DB SVG nem érhető el ehhez a pályához",e);const mapHost=$(mapHostId);if(mapHost)mapHost.textContent="Ehhez a pályához még nincs ellenőrzött, helyi SVG.";});}
async function loadOpenF1Session(r,sessionId='openf1SessionData'){const el=$(sessionId);if(!el)return;const meeting=openF1For(r);if(!meeting?.meeting_key){el.innerHTML='<p>Ehhez az eseményhez jelenleg nincs OpenF1-adat.</p>';return;}const cacheKey='openf1-'+meeting.meeting_key;if(window.__apexOpenF1Cache?.[cacheKey]){renderOpenF1Session(window.__apexOpenF1Cache[cacheKey],sessionId);return;}const sessionsRes=await fetch(`${OPENF1}/sessions?meeting_key=${meeting.meeting_key}`);if(!sessionsRes.ok)throw Error('sessions HTTP '+sessionsRes.status);const sessions=await sessionsRes.json();const completed=sessions.filter(x=>x.session_key&&new Date(x.date_end||x.date_start).getTime()<Date.now()).sort((a,b)=>new Date(b.date_end||b.date_start)-new Date(a.date_end||a.date_start));const chosen=completed.find(x=>/Race/i.test(x.session_name||''))||completed.find(x=>/Qualifying/i.test(x.session_name||''))||completed[0];let payload={session:chosen||null,weather:null,compounds:[]};if(chosen){const jobs=await Promise.allSettled([fetch(`${OPENF1}/weather?session_key=${chosen.session_key}`).then(x=>x.ok?x.json():[]),fetch(`${OPENF1}/stints?session_key=${chosen.session_key}`).then(x=>x.ok?x.json():[])]);if(jobs[0].status==='fulfilled')payload.weather=jobs[0].value; if(jobs[1].status==='fulfilled')payload.compounds=[...new Set(jobs[1].value.map(x=>x.compound).filter(Boolean))];}window.__apexOpenF1Cache=window.__apexOpenF1Cache||{};window.__apexOpenF1Cache[cacheKey]=payload;renderOpenF1Session(payload,sessionId);}
function renderOpenF1Session(d,sessionId='openf1SessionData'){const el=$(sessionId);if(!el)return;if(!d.session){el.innerHTML='<h3>OpenF1 hétvége-adatok</h3><p>A hétvége még nem rendelkezik befejezett OpenF1-mérésekkel. A pálya és a zászló adatai ettől még megjelenhetnek.</p>';return;}const w=d.weather?.length?d.weather[d.weather.length-1]:null;el.innerHTML=`<h3>OpenF1 · ${ce(d.session.session_name||'Legutóbbi elérhető szekció')}</h3><div class="openf1-data-grid"><div><small>GUMIKEVERÉKEK (HASZNÁLT)</small><strong>${d.compounds.length?d.compounds.map(ce).join(' · '):'Nincs adat'}</strong></div><div><small>LEVEGŐ / PÁLYA</small><strong>${w?`${w.air_temperature??'–'}°C / ${w.track_temperature??'–'}°C`:'Nincs időjárásadat'}</strong></div><div><small>PÁRATARTALOM</small><strong>${w&&w.humidity!=null?w.humidity+'%':'–'}</strong></div><div><small>ESŐ</small><strong>${w?(w.rainfall?'Igen':'Nem'):'–'}</strong></div></div><p class="openf1-note">A gumikeverékek a kiválasztott korábbi szekcióban ténylegesen használt keverékek, nem a Pirelli előzetes hétvégi kiosztása. Az időjárás az utolsó elérhető mérés.</p>`;}
function cselect(round,eventType='gp'){calSelected=`${round}-${eventType}`;cset('list');clist();cmonth();}
function cset(v){calView=v==='track'?'list':v;document.querySelectorAll('[data-cal-view]').forEach(b=>b.classList.toggle('active',b.dataset.calView===calView));$('calendarListView').classList.toggle('hidden',calView!=='list');$('calendarMonthView').classList.toggle('hidden',calView!=='month');if(calView==='list')clist();if(calView==='month')cmonth();}
async function initCalendar(){if(!calLoaded){try{const currentYear=new Date().getUTCFullYear();let chosenYear=currentYear,scheduleSnap=null,scheduleData=null;for(let year=currentYear;year<=currentYear+2;year++){const candidate=await getDoc(doc(db,'raceCalendars',String(year)));const data=candidate.exists()?candidate.data()||{}:null;const events=Array.isArray(data?.events)?data.events:[];if(events.length){const hasFuture=events.some(r=>new Date(`${r.date}T${r.time||'14:00:00Z'}`).getTime()>Date.now());if(hasFuture||!scheduleSnap){chosenYear=year;scheduleSnap=candidate;scheduleData=data;}if(hasFuture)break;}}if(!scheduleSnap||!scheduleData)throw Error('Nem található elérhető Firestore versenynaptár az aktuális vagy a következő szezonhoz.');calSeasonYear=chosenYear;const sourceRaces=Array.isArray(scheduleData.events)?scheduleData.events:[];if(!sourceRaces.length)throw Error(`Üres Firestore versenynaptár: raceCalendars/${chosenYear}`);let meetings=[];try{const openRes=await fetch(`${OPENF1}/meetings?year=${chosenYear}`);if(openRes.ok)meetings=await openRes.json();}catch(e){console.info('OpenF1 meeting adatok most nem érhetők el',e);}const enrich=r=>{const country=r.Circuit?.Location?.country||'';const raceName=String(r.raceName||'').toLowerCase();const circuit=String(r.Circuit?.circuitName||'').toLowerCase();const norm=v=>String(v||'').toLowerCase().replace(/grand prix|formula 1|airlines|crypto.com|aramco|pirelli|qatar airways|lenovo|aws|heineken|singapore airlines|las vegas strip|round|\s+/g,' ').trim();const rn=norm(raceName),cnm=norm(circuit);const m=meetings.find(x=>{const mn=norm(x.meeting_name),sn=norm(x.circuit_short_name);return mn&&((rn&&(rn.includes(mn)||mn.includes(rn)))||(cnm&&sn&&(cnm.includes(sn)||sn.includes(cnm))));})||meetings.find(x=>String(x.country_name||'').toLowerCase()===country.toLowerCase()&&!['United States'].includes(country));return {...r,_openf1:m||null};};calRaces=sourceRaces.flatMap(raw=>{const r=enrich(raw);const out=[];if(r.Sprint?.date)out.push({...r,date:r.Sprint.date,time:r.Sprint.time||'12:00:00Z',_eventType:'sprint'});out.push({...r,_eventType:'gp'});return out;});const firstUpcoming=calRaces.filter(r=>new Date(`${r.date}T${r.time||'14:00:00Z'}`).getTime()>Date.now()).sort((a,b)=>a.date.localeCompare(b.date))[0];const monthSource=firstUpcoming||calRaces[0];calMonth=new Date(Date.UTC(Number(monthSource.date.slice(0,4)),Number(monthSource.date.slice(5,7))-1,1));calLoaded=true;calSelected=String(firstUpcoming?.round||calRaces[0].round);cnext();clist();cmonth();}catch(e){console.error(e);$('calendarRaceList').innerHTML='<div class="loading-state">A Firestore versenynaptár most nem tölthető be. Ellenőrizd az aktuális és a következő szezon raceCalendars dokumentumait.</div>';return;}}cset(calView);}
document.querySelectorAll('[data-cal-view]').forEach(b=>b.addEventListener('click',()=>cset(b.dataset.calView)));
document.querySelectorAll('[data-cal-filter]').forEach(b=>b.addEventListener('click',()=>{calFilter=b.dataset.calFilter;document.querySelectorAll('[data-cal-filter]').forEach(x=>x.classList.toggle('active',x===b));clist();cmonth();ctrack();}));
$('calendarPrevMonth')?.addEventListener('click',()=>{calMonth=new Date(Date.UTC(calMonth.getUTCFullYear(),calMonth.getUTCMonth()-1,1));cmonth();});
$('calendarNextMonth')?.addEventListener('click',()=>{calMonth=new Date(Date.UTC(calMonth.getUTCFullYear(),calMonth.getUTCMonth()+1,1));cmonth();});


document.querySelectorAll('[data-nav]').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('[data-nav]').forEach(item => {
      item.classList.toggle('active', item === button);
    });

    openSection(button.dataset.nav);
  });
});


// -----------------------------------------------------------------------------
// Csoportok: létrehozás, meghívókódos csatlakozás, saját csoportok listázása
// Kizárólag a teszt Firebase projektet használja.
// -----------------------------------------------------------------------------
function showGroupsPage() {
  const content = document.querySelector('.content');
  const page = $('groupsPage');
  if (!content || !page) return toast('A csoportoldal HTML-része hiányzik.');
  [...content.children].forEach(el => {
    el.classList.toggle('hidden', el !== page && !el.classList.contains('footer'));
  });
  page.classList.remove('hidden');
  loadMyGroups();
}

function makeInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function escapeGroupText(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}


async function loadMyGroups() {
  const status = $('groupsStatus');
  const list = $('myGroupsList');
  if (!status || !list) return;

  if (!currentUser) {
    if (myGroupsUnsubscribe) { myGroupsUnsubscribe(); myGroupsUnsubscribe = null; }
    status.textContent = 'A csoportok megtekintéséhez jelentkezz be Google-fiókkal.';
    list.innerHTML = '';
    return;
  }

  // Explicit újratöltéskor újraindítjuk a figyelőt; a csoportdokumentumok
  // változását (különösen törlését) ezután élőben követjük.
  if (myGroupsUnsubscribe) { myGroupsUnsubscribe(); myGroupsUnsubscribe = null; }
  myGroupsRenderVersion++;
  status.textContent = 'Csoportok betöltése…';
  list.innerHTML = '';

  myGroupsUnsubscribe = onSnapshot(collection(db, 'groups'), async groupsSnap => {
    const renderVersion = ++myGroupsRenderVersion;
    try {
      const groups = [];
      for (const groupDoc of groupsSnap.docs) {
        const memberRef = doc(db, 'groups', groupDoc.id, 'members', currentUser.uid);
        const memberSnap = await getDoc(memberRef);
        if (memberSnap.exists()) groups.push({ id: groupDoc.id, ...groupDoc.data(), member: memberSnap.data() });
        if (renderVersion !== myGroupsRenderVersion) return;
      }

      if (!groups.length) {
        status.textContent = 'Még nem vagy tagja egyetlen csoportnak sem.';
        list.innerHTML = '';
        return;
      }

      status.textContent = `Csoportjaid: ${groups.length}`;
      list.innerHTML = groups.map(g => `
        <div class="panel" style="padding:20px;margin-bottom:16px">
          <div class="panel-head">${escapeGroupText(g.name || 'Névtelen csoport')}</div>
          <p style="color:var(--muted)">Szezon: ${escapeGroupText(g.season || 2026)} · Szerepkör: ${g.member.role === 'admin' ? 'Adminisztrátor' : 'Tag'}</p>
          <p>Meghívókód</p>
          <div style="font-size:24px;font-weight:800;letter-spacing:3px;margin:8px 0 14px">${escapeGroupText(g.inviteCode || 'Nincs kód')}</div>
          <button class="secondary" data-copy-invite="${escapeGroupText(g.inviteCode || '')}">Kód másolása</button>
          <h3 style="margin-top:24px">Csoporttagok</h3>
          <div data-members="${g.id}">Tagok betöltése…</div>
        </div>`).join('');

      list.querySelectorAll('[data-copy-invite]').forEach(button => {
        button.addEventListener('click', async () => {
          const code = button.dataset.copyInvite;
          try { await navigator.clipboard.writeText(code); toast('Meghívókód másolva: ' + code); }
          catch { toast('Meghívókód: ' + code); }
        });
      });

      for (const g of groups) {
        if (renderVersion !== myGroupsRenderVersion) return;
        const memberList = list.querySelector(`[data-members="${g.id}"]`);
        if (!memberList) continue;
        try {
          const membersSnap = await getDocs(collection(db, 'groups', g.id, 'members'));
          const members = membersSnap.docs.map(d => ({ uid: d.id, ...d.data() }));
          members.sort((a, b) => a.role === 'admin' && b.role !== 'admin' ? -1 : b.role === 'admin' && a.role !== 'admin' ? 1 : (a.username || '').localeCompare(b.username || '', 'hu'));
          if (renderVersion !== myGroupsRenderVersion) return;
          memberList.innerHTML = members.length ? members.map(m => `
            <div style="display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--border,#26313b)">
              <span>${escapeGroupText(m.username || 'Versenyző')}</span>
              <span style="color:var(--muted)">${m.role === 'admin' ? 'Admin' : 'Tag'}</span>
            </div>`).join('') : 'Még nincs tag a csoportban.';
        } catch (error) {
          console.error('Taglista betöltési hiba:', error);
          memberList.textContent = 'A taglista nem tölthető be. Ellenőrizd a Firestore Rules szabályokat.';
        }
      }
    } catch (error) {
      console.error('Csoportbetöltési hiba:', error);
      status.textContent = 'Nem sikerült betölteni a csoportokat. Ellenőrizd a Firestore biztonsági szabályokat.';
    }
  }, error => {
    console.error('Élő csoportfrissítés hibája:', error);
    status.textContent = 'A csoportlista élő frissítése nem sikerült. Frissítsd az oldalt.';
  });
}


async function loadTipData() {
  const raceSelect = $('tipRaceSelect');
  const poleSelect = $('tipPoleDriver');
  const winnerSelect = $('tipWinnerDriver');

  if (!raceSelect || !poleSelect || !winnerSelect) {
    console.error('Hiányzó tippjáték mező az index.html fájlban.');
    return;
  }

  raceSelect.innerHTML = '<option value="">Futam kiválasztása...</option>';
  poleSelect.value = '';
  winnerSelect.value = '';

  $('tipRaceInfo').textContent = 'Futamok és pilóták betöltése…';

  try {
    const [scheduleSnap, driversResponse] = await Promise.all([
      getDoc(doc(db, 'raceCalendars', '2026')),
      fetch(`${API_BASE}/2026/drivers/?limit=100`)
    ]);

    if (!scheduleSnap.exists()) throw new Error('A Firestore versenynaptár nem található: raceCalendars/2026.');
    if (!driversResponse.ok) throw new Error('A pilóták API-ja nem adott vissza sikeres választ.');

    const scheduleData = scheduleSnap.data() || {};
    const driversData = await driversResponse.json();

    const races = Array.isArray(scheduleData.events) ? scheduleData.events : [];
    const drivers = driversData.MRData?.DriverTable?.Drivers || [];
    if (!races.length) throw new Error('A Firestore versenynaptára üres.');

    

races.forEach(race => {
  const hasSprint = Boolean(race.Sprint || race.SprintQualifying);
  const baseName = (race.raceName || '').replace(/ Grand Prix$/i, '');

  function addRaceOption(eventType, label, eventId) {
    const option = document.createElement('option');
    option.value = eventId;
    option.textContent = label;

    option.dataset.raceName = label;
    option.dataset.circuitId = race.Circuit?.circuitId || '';
    option.dataset.lat = race.Circuit?.Location?.lat || '';
    option.dataset.lon = race.Circuit?.Location?.long || '';
    option.dataset.raceDate = race.date || '';
    option.dataset.raceTime = race.time || '';
    option.dataset.qualifyingDate = race.Qualifying?.date || '';
    option.dataset.qualifyingTime = race.Qualifying?.time || '';
    option.dataset.sprintQualifyingDate = race.SprintQualifying?.date || '';
    option.dataset.sprintQualifyingTime = race.SprintQualifying?.time || '';
    option.dataset.sprintDate = race.Sprint?.date || '';
    option.dataset.sprintTime = race.Sprint?.time || '';
    option.dataset.eventType = eventType;
    option.dataset.season = '2026';

    raceSelect.appendChild(option);
  }

  if (hasSprint) {
    addRaceOption(
      'sprint',
      `${baseName} Sprint`,
      `${race.round}-sprint`
    );
  }

  addRaceOption(
    'gp',
    `${baseName} GP`,
    String(race.round)
  );
});



    tipDriverCatalog = drivers;
    const driverOptions = $('tipDriverOptions');
    if (driverOptions) driverOptions.innerHTML = drivers.map(driver => {
      const fullName = `${driver.givenName} ${driver.familyName}`.trim();
      const aliases = [driver.code, driver.familyName, driver.givenName].filter(Boolean);
      return `<option value="${safeText(fullName)}"></option>` + aliases.filter(a => normalizeDriverText(a) !== normalizeDriverText(fullName)).map(a => `<option value="${safeText(a)}"></option>`).join('');
    }).join('');

    // Automatikusan a legközelebbi, még el nem kezdődött esemény legyen kiválasztva.
    // Sprint és GP külön eseményként kezelendő, ezért a saját dátumukat használjuk.
    const now = new Date();
    const futureOptions = Array.from(raceSelect.options)
      .filter(option => option.value)
      .map(option => {
        const date = option.dataset.eventType === 'sprint'
          ? (option.dataset.sprintDate || option.dataset.raceDate)
          : (option.dataset.raceDate || option.dataset.sprintDate);
        const time = option.dataset.eventType === 'sprint'
          ? (option.dataset.sprintTime || '23:59:00Z')
          : (option.dataset.raceTime || '23:59:00Z');
        const dateTime = date ? new Date(`${date}T${time.includes('Z') ? time : time || '23:59:00Z'}`) : null;
        return { option, dateTime };
      })
      .filter(item => item.dateTime && !Number.isNaN(item.dateTime.getTime()) && item.dateTime >= now)
      .sort((a, b) => a.dateTime - b.dateTime);
    if (futureOptions.length) {
      raceSelect.value = futureOptions[0].option.value;
    } else {
      // Ha a szezon összes eseménye elmúlt, maradjon kiválasztás nélkül, ne mutassunk régi futamot következőként.
      raceSelect.value = '';
    }
    $('tipRaceInfo').textContent = futureOptions.length
      ? `Következő esemény automatikusan kiválasztva · ${races.length} futam és ${drivers.length} pilóta betöltve.`
      : `${races.length} futam és ${drivers.length} pilóta betöltve. Nincs hátralévő esemény a betöltött naptárban.`;
    updateTipLocks();
    updateTipFormLabels();
    if (raceSelect.value) {
      showRaceSchedule();
      loadSavedTip();
      loadTipReferenceData();
    }
  } catch (error) {
    console.error('Tippadatok betöltési hiba:', error);
    $('tipRaceInfo').textContent =
      'Nem sikerült betölteni az adatokat. Részletek a Console-ban.';
  }
}


function goTips() {
  if (!currentUser) {
    $('loginOverlay').classList.remove('hidden');
    $('loginStatus').textContent =
      'A tippekhez először jelentkezz be.';
    return;
  }

  showTipsPage();
  loadTipData();
}


['heroTipButton', 'categoryTipButton'].forEach(id => {
  $(id).addEventListener('click', goTips);
});

$('raceDetailsButton')?.addEventListener('click', () => {
  toast('A versenyhétvége részleteinek bekötése később következik.');
});



function safeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}
function scoreNum(score, key) {
  const aliases = key === 'total' ? ['total','totalPoints','points'] : key === 'bonus' ? ['bonus','bonusPoints'] : key === 'polePoints' ? ['polePoints','polePositionPoints','pole'] : key === 'timePoints' ? ['timePoints','poleTimePoints','time'] : key === 'winnerPoints' ? ['winnerPoints','raceWinnerPoints','winner'] : [key];
  const raw = aliases.map(k => score?.[k]).find(v => v !== undefined && v !== null && v !== '');
  const n = Number(raw ?? 0);
  return Number.isFinite(n) ? n : 0;
}
function eventSortValue(score) {
  const m = String(score.raceId || '').match(/^(\d+)/);
  return (m ? Number(m[1]) : 999) * 10 + (score.eventType === 'sprint' ? 0 : 1);
}

async function loadStatsGroups() {
  const select = $('statsGroupSelect');
  const hint = $('statsGroupHint');

  if (!select || !currentUser) return;

  const previousValue = select.value;

  try {
    const groupsSnap = await getDocs(collection(db, 'groups'));
    const groups = [];

    for (const groupDoc of groupsSnap.docs) {
      const memberRef = doc(
        db, 'groups', groupDoc.id, 'members', currentUser.uid
      );
      const memberSnap = await getDoc(memberRef);

      if (memberSnap.exists()) {
        groups.push({
          id: groupDoc.id,
          ...groupDoc.data(),
          name: groupDoc.data().name || 'Névtelen csoport'
        });
      }
    }

    statsGroups = groups;
    select.innerHTML = `
      <option value="personal">Saját statisztikám</option>
      <option value="all">Összes csoportom</option>
      ${groups.map(group => `
        <option value="${safeText(group.id)}">${safeText(group.name)}</option>
      `).join('')}
    `;
    select.value = [...select.options].some(option => option.value === previousValue)
      ? previousValue
      : 'personal';

    if (hint) {
      hint.textContent = groups.length
        ? `${groups.length} csoport elérhető.`
        : 'Még nem vagy tagja egyetlen csoportnak sem.';
    }
  } catch (error) {
    console.error('Statisztikai csoportok betöltése sikertelen:', error);
    if (hint) {
      hint.textContent = 'A csoportok betöltése nem sikerült. Ellenőrizd a Firestore Rules jogosultságait.';
    }
  }
}

// A régebbi tippek eredetileg csak a saját users/{uid}/tips alatt voltak.
// A csoporttagok privát tippjeit a Firestore Rules helyesen nem engedi másnak olvasni,
// ezért minden játékos a saját korábbi tippjeit másolja át a saját csoportjai tipptárolójába.
// Így a csoport többi tagja a groups/{groupId}/tips alatt olvashatja azokat.
async function syncMyHistoricalTipsToGroups() {
  if (!currentUser || !statsGroups.length) return;

  try {
    // A tippfelület jelenleg a raceCalendars/2026 naptárból épül fel.
    // Csak ugyanahhoz a szezonhoz tartozó, nem lezárt csoportba szinkronizálunk.
    const tipSeason = 2026;
    const personalTipsSnap = await getDocs(
      collection(db, 'users', currentUser.uid, 'tips')
    );
    if (personalTipsSnap.empty) return;

    for (const group of statsGroups) {
      const groupSeason = Number(group.season || 2026);
      if (groupSeason !== tipSeason || group.status === 'closed') continue;
      const memberSnap = await getDoc(
        doc(db, 'groups', group.id, 'members', currentUser.uid)
      );
      if (!memberSnap.exists()) continue;
      const memberData = memberSnap.data() || {};

      for (const tipDoc of personalTipsSnap.docs) {
        const groupTipRef = doc(
          db, 'groups', group.id, 'tips', `${currentUser.uid}_${tipDoc.id}`
        );
        const groupTipSnap = await getDoc(groupTipRef);
        // A már meglévő csoporttippet nem írjuk felül automatikusan.
        if (groupTipSnap.exists()) continue;

        await setDoc(groupTipRef, {
          ...(tipDoc.data() || {}),
          uid: currentUser.uid,
          username: memberData.username || memberData.displayName || currentUser.displayName || 'Versenyző',
          groupId: group.id,
          season: tipSeason
        });
      }
    }
  } catch (error) {
    console.warn('A régi tippek csoportos megosztása nem teljes:', error.message);
  }
}

async function applyStatsGroupSelection() {
  const select = $('statsGroupSelect');
  const selected = select?.value || 'personal';

  statsSelectedMembers = [];

  if (!currentUser) {
    statsGroupMode = 'all';
    statsSelectedGroupId = '';
    statsGroupMemberUids = null;
    return;
  }

  if (selected === 'personal') {
    statsGroupMode = 'personal';
    statsSelectedGroupId = '';
    statsGroupMemberUids = new Set([currentUser.uid]);

    let profile = {};
    try {
      const profileSnap = await getDoc(doc(db, 'users', currentUser.uid));
      if (profileSnap.exists()) profile = profileSnap.data() || {};
    } catch (error) {
      console.warn('A saját profiladatok nem tölthetők be a statisztikához:', error.message);
    }

    statsSelectedMembers = [{
      ...profile,
      uid: currentUser.uid,
      username: profile.username || profile.displayName || currentUser.displayName || 'Saját profil',
      team: profile.team || 'ferrari'
    }];
    return;
  }

  const selectedGroups = selected === 'all'
    ? statsGroups
    : statsGroups.filter(group => group.id === selected);

  statsGroupMode = selected === 'all' ? 'all' : 'group';
  statsSelectedGroupId = selected === 'all' ? '' : selected;

  const membersByUid = new Map();
  for (const group of selectedGroups) {
    const membersSnap = await getDocs(collection(db, 'groups', group.id, 'members'));
    membersSnap.forEach(memberDoc => {
      const memberData = memberDoc.data() || {};
      const uid = memberData.uid || memberDoc.id;
      if (!uid) return;
      const previous = membersByUid.get(uid) || {};
      membersByUid.set(uid, {
        ...previous,
        ...memberData,
        uid,
        username: memberData.username || memberData.displayName || previous.username || 'Versenyző',
        team: memberData.team || previous.team || 'ferrari'
      });
    });
  }

  statsSelectedMembers = [...membersByUid.values()];
  statsGroupMemberUids = new Set(statsSelectedMembers.map(member => member.uid));
}

$('statsGroupSelect')?.addEventListener('change', async () => {
  try {
    const select = $('statsGroupSelect');
    if (select) select.disabled = true;
    if ($('statsStatus')) $('statsStatus').textContent = 'A kiválasztott nézet adatainak betöltése…';
    await loadScoreboard();
  } catch (error) {
    console.error('A csoportnézet frissítése sikertelen:', error);
    toast('Nem sikerült betölteni a csoport statisztikáit.');
  } finally {
    const select = $('statsGroupSelect');
    if (select) select.disabled = false;
  }
});

const officialDriverName = d => d ? `${d.givenName || ''} ${d.familyName || ''}`.trim() : '—';
async function loadOfficialStatsData() {
  if (officialStatsPromise) return officialStatsPromise;
  officialStatsPromise = (async () => {
    const season = 2026;
    // A hivatalos eredményeket a GitHub Actions szinkronizálja a Firestore-ba.
    // A kliens nem hívja közvetlenül a Jolpica API-t statisztikamegnyitáskor.
    const scheduleSnap = await getDoc(doc(db, 'officialSchedule', String(season)));
    if (!scheduleSnap.exists()) {
      throw new Error('A hivatalos versenynaptár még nincs eltárolva. Futtasd a GitHub Actions „Sync F1 official results” workflow-t.');
    }
    const scheduleData = scheduleSnap.data() || {};
    const schedule = Array.isArray(scheduleData.events) ? scheduleData.events : [];
    const officialEvents = [];
    for (const item of schedule) {
      const resultSnap = await getDoc(doc(db, 'officialResults', String(item.key)));
      const saved = resultSnap.exists() ? (resultSnap.data() || {}) : {};
      const qualifying = Array.isArray(saved.qualifying) ? saved.qualifying : [];
      const results = Array.isArray(saved.results) ? saved.results : [];
      const q1 = qualifying.find(x => Number(x.position) === 1) || null;
      const win = results.find(x => Number(x.position) === 1) || null;
      const event = {
        ...item,
        qualifying,
        results,
        poleDriver: q1 ? officialDriverName(q1.Driver) : '',
        poleDriverId: q1?.Driver?.driverId || '',
        poleCode: q1?.Driver?.code || '',
        poleTime: q1?.Q3 || q1?.SQ3 || q1?.Q2 || q1?.SQ2 || q1?.Q1 || q1?.SQ1 || '',
        winner: win ? officialDriverName(win.Driver) : '',
        winnerDriverId: win?.Driver?.driverId || '',
        winnerCode: win?.Driver?.code || '',
        driverNames: Object.fromEntries([...qualifying, ...results].filter(x => x.Driver?.driverId).map(x => [x.Driver.driverId, officialDriverName(x.Driver)])),
        apiError: saved.lastError || ''
      };
      officialEvents.push(event);
    }
       const tipsByEvent = {};
    const selected = $('statsGroupSelect')?.value || 'personal';

    function addTip(tip, docId, fallbackUid = '') {
      const uid = tip.uid || fallbackUid;
      if (!uid) return;

      const eventId = String(tip.raceId || docId || '');
      if (!eventId) return;

      const user = statsSnapshotData.users.find(u => u.uid === uid);

      const entry = {
        ...tip,
        uid,
        name: tip.username || user?.username ||
          user?.displayName || user?.name || 'Játékos',
        _tipDocId: docId
      };

      if (!tipsByEvent[eventId]) tipsByEvent[eventId] = [];

      const alreadyAdded = tipsByEvent[eventId].some(
        existing => existing.uid === uid &&
          String(existing.raceId || existing._tipDocId) ===
          String(entry.raceId || entry._tipDocId)
      );

      if (!alreadyAdded) {
        tipsByEvent[eventId].push(entry);
      }
    }

    if (selected === 'personal') {
      if (currentUser) {
        const snap = await getDocs(
          collection(db, 'users', currentUser.uid, 'tips')
        );

        snap.forEach(d => addTip(d.data() || {}, d.id, currentUser.uid));
      }
    } else {
      const selectedGroups = selected === 'all'
        ? statsGroups
        : statsGroups.filter(group => group.id === selected);

      for (const group of selectedGroups) {
        const tipsSnap = await getDocs(
          collection(db, 'groups', group.id, 'tips')
        );

        tipsSnap.forEach(d => addTip(d.data() || {}, d.id));
      }
    }
    return { officialEvents, tipsByEvent };
  })().catch(error => { officialStatsPromise = null; throw error; });
  return officialStatsPromise;
}
let activeStatsTab = 'overview';

function statsTimeToMs(value) {
  const match = String(value || '').trim().match(/^(?:(\d+):)?(\d{1,2})\.(\d{3})$/);
  return match ? ((Number(match[1] || 0) * 60 + Number(match[2])) * 1000 + Number(match[3])) : null;
}

function statsNormalizeText(value) {
  return String(value || '').trim().toLocaleLowerCase('hu')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function statsGetEventTips(ev, tipsByEvent) {
  const allTips = Object.values(tipsByEvent || {}).flat();
  const normalizeKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const aliases = new Set([
    normalizeKey(ev.key), normalizeKey(String(ev.round)),
    normalizeKey(`${ev.round}${ev.sprint ? '-sprint' : ''}`),
    normalizeKey(ev.raceName), normalizeKey(`${ev.raceName}${ev.sprint ? ' sprint' : ''}`)
  ]);
  const raceName = normalizeKey(ev.raceName || '');
  return allTips.filter(tip => {
    if (statsGroupMemberUids && !statsGroupMemberUids.has(tip.uid)) return false;
    const keys = [tip.raceId, tip._tipDocId, tip.eventId, tip.raceName].map(normalizeKey).filter(Boolean);
    if (keys.some(key => aliases.has(key))) return true;
    const tipName = normalizeKey(tip.raceName || '');
    const tipSprint = String(tip.eventType || '').toLowerCase() === 'sprint' ||
      keys.some(key => key.includes('sprint')) || tipName.includes('sprint');
    const sameType = tip.eventType
      ? (String(tip.eventType).toLowerCase() === 'sprint') === Boolean(ev.sprint)
      : tipSprint === Boolean(ev.sprint);
    if (tipName && raceName && sameType && (tipName.includes(raceName) || raceName.includes(tipName))) return true;
    const numericId = keys.find(key => /^\d+$/.test(key));
    return Boolean(numericId && Number(numericId) === Number(ev.round) && sameType);
  });
}

function buildStatsPerformanceData(officialEvents, tipsByEvent) {
  const members = statsSnapshotData.users || [];
  const byUid = new Map(members.map(member => [member.uid, {
    uid: member.uid,
    name: member.username || member.displayName || member.name || 'Játékos',
    poleAttempts: 0, poleHits: 0,
    winnerAttempts: 0, winnerHits: 0,
    timeAttempts: 0, timeDeltaTotal: 0,
    fasterTimeAttempts: 0, fasterTimeDeltaTotal: 0,
    slowerTimeAttempts: 0, slowerTimeDeltaTotal: 0,
    bestTimeDelta: null, bestTimeEvent: '',
    eventPoints: []
  }]));
  let bestOverall = null;
  const eventRows = [];

  const driverMatches = (guess, officialId, officialName, officialCode) => {
    if (!guess || (!officialId && !officialName)) return false;
    const key = statsNormalizeText(guess);
    return [officialId, officialName, officialCode, String(officialName || '').split(' ').slice(-1)[0]].filter(Boolean).some(value => statsNormalizeText(value) === key);
  };

  for (const event of officialEvents || []) {
    const hasPole = Boolean(event.poleDriverId || event.poleDriver);
    const hasWinner = Boolean(event.winnerDriverId || event.winner);
    const officialMs = statsTimeToMs(event.poleTime);
    const eventTips = statsGetEventTips(event, tipsByEvent);
    const uniqueTips = new Map();
    for (const tip of eventTips) {
      if (!tip.uid || !byUid.has(tip.uid)) continue;
      const previous = uniqueTips.get(tip.uid);
      const rank = item => {
        let value = 0;
        if (String(item._tipDocId || '') === `${item.uid}_${event.key}`) value += 1000;
        if (String(item.raceId || '') === String(event.key)) value += 500;
        if (String(item.eventType || '').toLowerCase() === (event.sprint ? 'sprint' : 'gp')) value += 100;
        if (item.manuallyCorrected === true) value += 50;
        const updated = item.updatedAt?.toMillis?.() || (item.updatedAt?.seconds ? item.updatedAt.seconds * 1000 : 0);
        return [value, updated];
      };
      if (!previous || rank(tip)[0] > rank(previous)[0] ||
          (rank(tip)[0] === rank(previous)[0] && rank(tip)[1] > rank(previous)[1])) uniqueTips.set(tip.uid, tip);
    }

    const eventTimes = [];
    for (const [uid, tip] of uniqueTips) {
      const row = byUid.get(uid);
      const poleGuess = tip.poleDriver || '';
      const winnerGuess = tip.winnerDriver || '';
      const timeGuess = statsTimeToMs(tip.poleTime);

      if (hasPole && poleGuess) {
        row.poleAttempts++;
        if (driverMatches(poleGuess, event.poleDriverId, event.poleDriver, event.poleCode)) row.poleHits++;
      }
      if (hasWinner && winnerGuess) {
        row.winnerAttempts++;
        if (driverMatches(winnerGuess, event.winnerDriverId, event.winner, event.winnerCode)) row.winnerHits++;
      }
      if (officialMs !== null && timeGuess !== null) {
        const signedDelta = timeGuess - officialMs;
        const delta = Math.abs(signedDelta);
        row.timeAttempts++;
        row.timeDeltaTotal += delta;
        if (signedDelta < 0) {
          row.fasterTimeAttempts++;
          row.fasterTimeDeltaTotal += signedDelta;
        } else if (signedDelta > 0) {
          row.slowerTimeAttempts++;
          row.slowerTimeDeltaTotal += signedDelta;
        }
        eventTimes.push({ uid, name: row.name, delta, signedDelta, guess: tip.poleTime, event: event.raceName, sprint: Boolean(event.sprint) });
        if (row.bestTimeDelta === null || delta < row.bestTimeDelta) {
          row.bestTimeDelta = delta;
          row.bestTimeEvent = `${event.raceName}${event.sprint ? ' – Sprint' : ''}`;
        }
      }
    }
    if (eventTimes.length) {
      eventTimes.sort((a, b) => a.delta - b.delta);
      const best = eventTimes[0];
      eventRows.push({ event: `${event.raceName}${event.sprint ? ' – Sprint' : ''}`, best });
      if (!bestOverall || best.delta < bestOverall.delta) bestOverall = best;
    }
  }

  const scoresByUid = new Map();
  for (const score of statsSnapshotData.scores || []) {
    if (!byUid.has(score.uid)) continue;
    if (!scoresByUid.has(score.uid)) scoresByUid.set(score.uid, []);
    scoresByUid.get(score.uid).push(scoreNum(score, 'total'));
  }
  for (const [uid, row] of byUid) {
    const values = scoresByUid.get(uid) || [];
    row.scoreEvents = values.length;
    row.averagePoints = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    row.scoreStdDev = values.length > 1
      ? Math.sqrt(values.reduce((sum, value) => sum + Math.pow(value - row.averagePoints, 2), 0) / values.length)
      : null;
    row.scoreMin = values.length ? Math.min(...values) : null;
    row.scoreMax = values.length ? Math.max(...values) : null;
    row.discreteAttempts = row.poleAttempts + row.winnerAttempts;
    row.discreteHits = row.poleHits + row.winnerHits;
    row.accuracy = row.discreteAttempts ? row.discreteHits / row.discreteAttempts * 100 : null;
    row.poleAccuracy = row.poleAttempts ? row.poleHits / row.poleAttempts * 100 : null;
    row.winnerAccuracy = row.winnerAttempts ? row.winnerHits / row.winnerAttempts * 100 : null;
    row.averageTimeDelta = row.timeAttempts ? row.timeDeltaTotal / row.timeAttempts : null;
    row.averageFasterTimeDelta = row.fasterTimeAttempts ? row.fasterTimeDeltaTotal / row.fasterTimeAttempts : null;
    row.averageSlowerTimeDelta = row.slowerTimeAttempts ? row.slowerTimeDeltaTotal / row.slowerTimeAttempts : null;
  }
  return { players: [...byUid.values()], bestOverall, eventRows };
}

function renderStatsDetail() {
  const root = $('statsDetailView'); if (!root) return;
  const base = statsSnapshotData;

const filteredUsers = statsGroupMemberUids
  ? base.users.filter(u => statsGroupMemberUids.has(u.uid))
  : base.users;

const filteredScores = statsGroupMemberUids
  ? base.scores.filter(s => statsGroupMemberUids.has(s.uid))
  : base.scores;

const filteredTotals = new Map(
  filteredUsers.map(u => [u.uid, {
    uid: u.uid,
    name: u.username || u.displayName || u.name || 'Versenyző',
    gp: 0,
    sprint: 0,
    total: 0,
    events: 0,
    pole: 0,
    time: 0,
    winner: 0,
    bonus: 0
  }])
);

filteredScores.forEach(s => {
  const row = filteredTotals.get(s.uid);
  if (!row) return;

  const pts = scoreNum(s, 'total');
  row.total += pts;

  if (s.eventType === 'sprint' ||
      String(s.raceId || '').endsWith('-sprint')) {
    row.sprint += pts;
  } else {
    row.gp += pts;
  }

  row.events++;
  row.pole += scoreNum(s, 'polePoints');
  row.time += scoreNum(s, 'timePoints');
  row.winner += scoreNum(s, 'winnerPoints');
  row.bonus += scoreNum(s, 'bonus');
});

const users = filteredUsers;
const scores = filteredScores;

const leaderboard = [...filteredTotals.values()].sort(
  (a, b) =>
    b.total - a.total ||
    b.gp - a.gp ||
    a.name.localeCompare(b.name, 'hu')
);

const eventsMap = new Map();

scores.forEach(s => {
  const id = String(s.raceId || s.scoreId);

  if (!eventsMap.has(id)) {
    eventsMap.set(id, {
      id,
      name: s.raceName || `Futam ${id}`,
      points: 0,
      sprint: s.eventType === 'sprint' || id.endsWith('-sprint'),
      scores: []
    });
  }

  const item = eventsMap.get(id);
  item.points += scoreNum(s, 'total');
  item.scores.push(s);
});

const events = [...eventsMap.values()].sort(
  (a, b) =>
    eventSortValue({
      raceId: a.id,
      eventType: a.sprint ? 'sprint' : 'gp'
    }) -
    eventSortValue({
      raceId: b.id,
      eventType: b.sprint ? 'sprint' : 'gp'
    })
);

const components = [
  {
    label: 'Pole pozíció',
    color: 'red',
    points: scores.reduce((n, s) => n + scoreNum(s, 'polePoints'), 0)
  },
  {
    label: 'Időtipp',
    color: 'blue',
    points: scores.reduce((n, s) => n + scoreNum(s, 'timePoints'), 0)
  },
  {
    label: 'Futamgyőztes',
    color: 'gold',
    points: scores.reduce((n, s) => n + scoreNum(s, 'winnerPoints'), 0)
  },
  {
    label: 'Bónuszpontok',
    color: 'green',
    points: scores.reduce((n, s) => n + scoreNum(s, 'bonus'), 0)
  }
];
  const points = s => scoreNum(s,'total');
  const fmt = n => Number(n||0).toLocaleString('hu-HU',{maximumFractionDigits:1});
  const playerTotals = leaderboard;
  const head = (title,desc='Az adatok a jelenleg betöltött Firestore-pontrekordokból származnak.') => `<h2>${title}</h2><p>${desc}</p>`;
  const table = (headers, rows) => `<div style="overflow-x:auto"><table class="stats-data-table"><thead><tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.join(''):`<tr><td colspan="${headers.length}">Ehhez a nézethez még nincs elegendő adat.</td></tr>`}</tbody></table></div>`;
  root.classList.remove('hidden');
  if(activeStatsTab==='overview'){root.classList.add('hidden');return;}
  if(activeStatsTab==='events'){
    root.innerHTML = head('Futamonkénti eredmények','Hivatalos időmérő- és futameredmények, a játékosok mentett tippjei és a Firestore-ban tárolt pontok.') + '<div class="stats-events-toolbar"><label>Szezon <select id="statsEventSeason" class="stats-control"><option value="2026" selected>2026</option></select></label><label>Típus <select id="statsEventType" class="stats-control"><option value="all">Összes esemény</option><option value="gp">Nagydíj</option><option value="sprint">Sprint</option></select></label><span id="statsOfficialStatus" role="status">Hivatalos eredmények betöltése…</span></div><div id="statsOfficialEvents" class="stats-official-events"><p class="stats-empty">Eseményadatok betöltése…</p></div>';
    loadOfficialStatsData().then(({officialEvents,tipsByEvent})=>{
      if(!document.getElementById('statsOfficialEvents') || activeStatsTab!=='events') return;
      statsSnapshotData.officialEvents=officialEvents; statsSnapshotData.tipsByEvent=tipsByEvent;
      const status=$('statsOfficialStatus'); if(status) { const tipCount=Object.values(tipsByEvent).reduce((n,a)=>n+a.length,0); const failed=officialEvents.filter(e=>!e.poleDriver&&!e.winner).length; status.textContent=`Hivatalos F1-adatok: Firestore${failed?` · ${failed} esemény eredménye még nem érhető el`:''} · Betöltött tipprekordok: ${tipCount}${tipCount?'':' · más játékosok tippjeihez ellenőrizd a Firestore Rules jogosultságait'}`; }
      const renderEvents=()=>{
        const target=$('statsOfficialEvents'); if(!target)return;
        const type=$('statsEventType')?.value||'all';
        const filtered=officialEvents.filter(ev=>type==='all'||(type==='sprint'?ev.sprint:!ev.sprint));
        target.innerHTML=filtered.map((ev,index)=>{
          const tipKey=ev.key; const tips=Object.values(tipsByEvent).flat();
          // APEX-eseménynév és hivatalos API-név egyeztetése. A korábbi
          // „Maláj (Bahrein)” név ugyanazt az eseményt jelöli, mint a hivatalos
          // „Bahrain Grand Prix in Malaysia”; az ID-eltérés miatt a pontrekord
          // korábban kimaradt a részletekből.
          const normalizeEventName = value => String(value || '')
            .toLocaleLowerCase('hu')
            .normalize('NFD').replace(/[\\u0300-\\u036f]/g, '')
            .replace(/\\b(grand prix|grand prix|nagydij|gp|f1|sprint)\\b/g, ' ')
            .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\\s+/g, ' ');
          const eventNameAliases = {
            'malaj bahrein': 'bahrain malaysia',
            'bahrain grand prix in malaysia': 'bahrain malaysia',
            'malaj bahreini nagydij': 'bahrain malaysia'
          };
          const canonicalEventName = value => {
            const normalized = normalizeEventName(value);
            return eventNameAliases[normalized] || normalized;
          };
          const officialEventName = canonicalEventName(ev.raceName || ev.name || '');
          const eventScores=scores.filter(s => {
            const id = String(s.raceId || s.scoreId || '');
            if (id === tipKey ||
                (ev.sprint && id.endsWith('-sprint') && Number.parseInt(id,10) === ev.round) ||
                (!ev.sprint && id === String(ev.round))) return true;
            const storedName = canonicalEventName(s.raceName || s.eventName || '');
            const sameName = storedName && officialEventName && storedName === officialEventName;
            const storedSprint = s.eventType === 'sprint' || id.endsWith('-sprint');
            return Boolean(sameName && Boolean(storedSprint) === Boolean(ev.sprint));
          });
          const scoreFor=(uid,key)=>{const rec=eventScores.find(s=>s.uid===uid);if(!rec)return null;const aliases={pole:['polePoints','polePositionPoints','pole'],time:['timePoints','poleTimePoints','time'],winner:['winnerPoints','raceWinnerPoints','winner']};for(const f of aliases[key])if(rec[f]!==undefined&&rec[f]!==null)return Number(rec[f])||0;return null;};
          const totalFor=uid=>{const rec=eventScores.find(s=>s.uid===uid);return rec?scoreNum(rec,'total'):null;};
          const esc=statsEsc;
          // Ugyanaz a játékos több forrásból is megjelenhet (fallback + publikus roster).
          // UID szerint egy sor marad; a tippekhez a dokumentumazonosító és raceId is egyezhet.
          const normalizedEventKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
          const eventAliases = new Set([normalizedEventKey(ev.key), normalizedEventKey(String(ev.round)), normalizedEventKey(`${ev.round}${ev.sprint?'-sprint':''}`), normalizedEventKey(ev.raceName), normalizedEventKey(`${ev.raceName}${ev.sprint?' sprint':''}`)]);
          const eventTips = tips.filter(t => {
            const keys = [t.raceId, t._tipDocId, t.eventId, t.raceName].map(normalizedEventKey).filter(Boolean);
            // Elsődlegesen pontos eseményazonosítóval egyeztetünk.
            if (keys.some(k => eventAliases.has(k))) return true;

            // Régebbi tippekben a dokumentumazonosító/raceId eltérhet az API
            // fordulóazonosítójától. Ilyenkor a mentett futamnév és az eseménytípus
            // alapján is egyeztetünk, ékezetek és írásjelek nélkül.
            const tipName = normalizedEventKey(t.raceName || '');
            const raceName = normalizedEventKey(ev.raceName || '');
            const tipLooksSprint = String(t.eventType || '').toLowerCase() === 'sprint' ||
              keys.some(k => k.includes('sprint')) || tipName.includes('sprint');
            const sameType = Boolean(t.eventType)
              ? (String(t.eventType).toLowerCase() === 'sprint') === Boolean(ev.sprint)
              : tipLooksSprint === Boolean(ev.sprint);
            if (tipName && raceName && sameType &&
                (tipName.includes(raceName) || raceName.includes(tipName))) return true;

            // Végső kompatibilitás: az azonos fordulószámú régi numerikus ID-k.
            const numericId = keys.find(k => /^\d+$/.test(k));
            return Boolean(numericId && Number(numericId) === Number(ev.round) && sameType);
          });
          const canonicalByName = new Map();
          const playerNameKey = p => String(p.name || p.username || p.displayName || '').trim().toLocaleLowerCase('hu').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
          for (const p of playerTotals) {
            const key = playerNameKey(p) || p.uid;
            const existing = canonicalByName.get(key);
            const hasTip = candidate => tips.some(t => t.uid === candidate.uid && [t.raceId,t._tipDocId,t.eventId,t.raceName].some(v => [ev.key,String(ev.round),`${ev.round}-sprint`,ev.raceName,`${ev.raceName} sprint`].some(k => normalizedEventKey(v) === normalizedEventKey(k))));
            const hasScore = candidate => eventScores.some(score => score.uid === candidate.uid);
            if (!existing || (hasTip(p) && !hasTip(existing)) || (hasTip(p) === hasTip(existing) && hasScore(p) && !hasScore(existing))) canonicalByName.set(key,p);
          }
          const canonicalPlayers = [...canonicalByName.values()];
          // Több, ugyanarra az eseményre illeszkedő régi tipp esetén
          // a kanonikus, UID + eseménykulcs dokumentumot részesítjük előnyben.
          // Ez biztosítja, hogy az admin javító által frissített rekord jelenjen meg,
          // ne egy korábbi, alias alapján illeszkedő importmásolat.
          const tipFor = player => {
            const candidates = eventTips.filter(t =>
              t.uid === player.uid ||
              (!t.uid && String(t.name||'').trim().toLocaleLowerCase('hu') === String(player.name||'').trim().toLocaleLowerCase('hu'))
            );
            const rank = t => {
              const docId = String(t._tipDocId || '');
              const raceId = String(t.raceId || '');
              const eventKey = String(ev.key || '');
              let score = 0;
              if (docId === `${player.uid}_${eventKey}`) score += 1000;
              if (raceId === eventKey) score += 500;
              if (String(t.eventType || '').toLowerCase() === (ev.sprint ? 'sprint' : 'gp')) score += 100;
              if (t.manuallyCorrected === true) score += 50;
              const updated = t.updatedAt?.toMillis?.() || (t.updatedAt?.seconds ? t.updatedAt.seconds * 1000 : 0);
              return { score, updated };
            };
            candidates.sort((a,b) => {
              const ra=rank(a), rb=rank(b);
              return rb.score-ra.score || rb.updated-ra.updated;
            });
            return candidates[0] || null;
          };
          const timeToMs = value => { const m=String(value||'').trim().match(/^(?:(\d+):)?(\d{1,2})\.(\d{3})$/); return m ? ((Number(m[1]||0)*60+Number(m[2]))*1000+Number(m[3])) : null; };
          const deltaLabel = (guess, official) => { const a=timeToMs(guess), b=timeToMs(official); if(a===null||b===null)return ''; const diff=a-b; if(diff===0)return 'Pontos idő'; const seconds=(Math.abs(diff)/1000).toFixed(3); return `${diff>0?'+':'−'}${seconds} mp eltérés`; };
          const detailRows=canonicalPlayers.map(player=>{
            const tip=tipFor(player);
            const tipPole=tip?.poleDriver||''; const tipTime=tip?.poleTime||''; const tipWinner=tip?.winnerDriver||'';
            const driverLabel=id=>id?(ev.driverNames?.[id]||id):'';
            const closestTimeUid = (() => { if(!ev.poleTime) return null; const candidates=canonicalPlayers.map(p=>({uid:p.uid,ms:timeToMs(tipFor(p)?.poleTime)})).filter(p=>p.ms!==null); if(!candidates.length) return null; const officialMs=timeToMs(ev.poleTime); if(officialMs===null) return null; candidates.sort((a,b)=>Math.abs(a.ms-officialMs)-Math.abs(b.ms-officialMs)); return candidates[0].uid; })();
            const resultMark=(kind,guess,official,player)=>{if(!guess)return '<span class="stats-result-pill muted">Nincs tipp</span>';if(!official)return '<span class="stats-result-pill muted">Eredményre vár</span>';if(kind==='time'){const guessMs=timeToMs(guess),officialMs=timeToMs(official);if(guessMs===null||officialMs===null)return '<span class="stats-result-pill wrong">× Érvénytelen idő</span>';const closest=player&&player.uid===closestTimeUid;return `<span class="stats-result-pill ${closest?'correct':'wrong'}">${closest?'✓':'×'} ${closest?'Legközelebb':'Nem talált'}</span>`;}const correct=String(guess).toLowerCase()===String(official).toLowerCase();return `<span class="stats-result-pill ${correct?'correct':'wrong'}">${correct?'✓':'×'} ${correct?'Talált':'Nem talált'}</span>`;};
            const score=eventScores.find(s=>s.uid===player.uid) || null;
            const storedTotal=score?scoreNum(score,'total'):null;
            const polePoints=scoreFor(player.uid,'pole'),timePoints=scoreFor(player.uid,'time'),winnerPoints=scoreFor(player.uid,'winner');
            const shownTip=value=>value?esc(value):'<span class="stats-muted">—</span>';
            const poleOfficial=ev.poleDriver ? `${esc(ev.poleDriver)}` : 'Eredményre vár';
            const isClosestTime=Boolean(tipTime&&closestTimeUid===player.uid);
            const timeDelta=tipTime&&ev.poleTime?`<small class="stats-time-delta ${isClosestTime?'correct':'wrong'}">${esc(deltaLabel(tipTime,ev.poleTime))}</small>`:'';
            return `<tr><td><strong>${esc(player.name)}</strong></td><td>${shownTip(driverLabel(tipPole))}<small class="stats-cell-status">${resultMark('driver',tipPole,ev.poleDriverId)}</small></td><td>${shownTip(tipTime)}${timeDelta}<small class="stats-cell-status">${resultMark('time',tipTime,ev.poleTime,player)}</small></td><td>${shownTip(driverLabel(tipWinner))}<small class="stats-cell-status">${resultMark('driver',tipWinner,ev.winnerDriverId)}</small></td><td class="stats-total-cell">${storedTotal===null?'—':fmt(storedTotal)}<small class="stats-cell-points">${polePoints===null&&timePoints===null&&winnerPoints===null?'Pontbontás nem elérhető':`Pole ${polePoints===null?'—':fmt(polePoints)} · Idő ${timePoints===null?'—':fmt(timePoints)} · Győztes ${winnerPoints===null?'—':fmt(winnerPoints)}`}</small></td></tr>`;
          }).join('');
          const eventId=`stats-official-${String(ev.key).replace(/[^a-z0-9-]/gi,'-')}`;
          const formatDate=ev.date?new Date(`${ev.date}T12:00:00`).toLocaleDateString('hu-HU',{year:'numeric',month:'short',day:'numeric'}):'Dátum nincs';
          const summaryPole=ev.poleDriver?`${esc(ev.poleDriver)}${ev.poleTime?' · '+esc(ev.poleTime):''}`:'Még nincs hivatalos időmérőeredmény';
          const summaryWinner=ev.winner?esc(ev.winner):'Még nincs hivatalos futameredmény';
          const avg=eventScores.length?(eventScores.reduce((n,s)=>n+scoreNum(s,'total'),0)/eventScores.length).toLocaleString('hu-HU',{maximumFractionDigits:1}):'—';
          const max=eventScores.length?Math.max(...eventScores.map(s=>scoreNum(s,'total'))):'—';
          return `<article class="stats-official-event"><button type="button" class="stats-official-summary" data-official-event="${eventId}" aria-expanded="false"><span class="stats-official-round">${ev.round}${ev.sprint?'S':''}</span><span class="stats-official-name"><strong>${esc(ev.raceName)}${ev.sprint?' – Sprint':''}</strong><small>${esc(ev.circuitName||ev.race?.Circuit?.circuitName||'')} · ${formatDate}</small></span><span class="stats-official-type ${ev.sprint?'sprint':''}">${ev.sprint?'Sprint':'Nagydíj'}</span><span class="stats-official-fact"><small>Pole</small><strong>${summaryPole}</strong></span><span class="stats-official-fact"><small>Győztes</small><strong>${summaryWinner}</strong></span><span class="stats-official-fact stats-event-kpi"><small>Mezőnyátlag</small><strong>${avg}</strong></span><span class="stats-official-fact stats-event-kpi"><small>Max. pont</small><strong>${max}</strong></span><span class="stats-official-chevron" aria-hidden="true">⌄</span></button><div id="${eventId}" class="stats-official-detail hidden"><div class="stats-official-result-cards"><div><small>Hivatalos pole-idő</small><strong>${ev.poleTime?esc(ev.poleTime):'Még nincs hivatalos idő'}</strong></div><div><small>Hivatalos pole</small><strong>${ev.poleDriver?esc(ev.poleDriver):'Még nincs hivatalos időmérőeredmény'}</strong></div><div><small>Futamgyőztes</small><strong>${ev.winner?esc(ev.winner):'Még nincs hivatalos futameredmény'}</strong></div></div><div class="stats-official-table-wrap"><table class="stats-data-table stats-prediction-table"><thead><tr><th>Játékos</th><th>Pole tipp</th><th>Pole-idő tipp</th><th>Futamgyőztes tipp</th><th>Összes pont</th></tr></thead><tbody>${detailRows||'<tr><td colspan="5">Nincs elérhető játékosadat.</td></tr>'}</tbody></table></div><p class="stats-scoring-note">A hivatalos F1-eredményeket a Firestore-ban tároljuk. A pontokat a meglévő Firestore-rekordokból olvassuk; a hiányzó pontokat nem becsüljük meg.</p></div></article>`;
        }).join('')||'<p class="stats-empty">Nincs esemény ehhez a szűréshez.</p>';
        target.querySelectorAll('[data-official-event]').forEach(button=>button.addEventListener('click',()=>{const panel=document.getElementById(button.dataset.officialEvent);if(!panel)return;const opening=panel.classList.contains('hidden');panel.classList.toggle('hidden',!opening);button.classList.toggle('expanded',opening);button.setAttribute('aria-expanded',String(opening));}));
      };
      $('statsEventType')?.addEventListener('change',renderEvents);renderEvents();
    }).catch(error=>{const target=$('statsOfficialEvents');if(target)target.innerHTML=`<p class="stats-empty">A hivatalos F1-adatok most nem tölthetők be. ${statsEsc(error.message)}</p>`;const status=$('statsOfficialStatus');if(status)status.textContent='Adatbetöltési hiba';console.error('Hivatalos futameredmények:',error);});
  } else if(['accuracy','poleTime','performance','stability'].includes(activeStatsTab)) {
    loadOfficialStatsData().then(({officialEvents,tipsByEvent}) => {
      if (activeStatsTab !== document.querySelector('#statsSectionTabs [aria-selected="true"]')?.dataset.statsTab) return;
      const data = buildStatsPerformanceData(officialEvents, tipsByEvent);
      const players = data.players;
      const pct = value => value === null ? '—' : `${value.toLocaleString('hu-HU',{maximumFractionDigits:1})}%`;
      const ms = value => value === null ? '—' : `${(value / 1000).toLocaleString('hu-HU',{minimumFractionDigits:3,maximumFractionDigits:3})} mp`;
      const count = (hits, attempts) => `${hits}/${attempts}`;
      if (activeStatsTab === 'accuracy') {
        const attempts = players.reduce((sum,p)=>sum+p.discreteAttempts,0);
        const hits = players.reduce((sum,p)=>sum+p.discreteHits,0);
        const overall = attempts ? hits/attempts*100 : null;
        root.innerHTML = head('Találati arány','A helyes pole- és futamgyőztes-tippek aránya. Csak olyan esemény és kategória számít, ahol van hivatalos eredmény és leadott tipp; a hiányzó tippek kimaradnak.') +
          `<div class="stats-metric-grid"><article class="stats-metric-card"><small>Összesített találati arány</small><strong>${pct(overall)}</strong><span>${count(hits,attempts)} helyes tipp</span></article><article class="stats-metric-card"><small>Pole találati arány</small><strong>${pct(players.reduce((n,p)=>n+p.poleAttempts,0)?players.reduce((n,p)=>n+p.poleHits,0)/players.reduce((n,p)=>n+p.poleAttempts,0)*100:null)}</strong><span>${players.reduce((n,p)=>n+p.poleHits,0)}/${players.reduce((n,p)=>n+p.poleAttempts,0)} helyes</span></article><article class="stats-metric-card"><small>Futamgyőztes találati arány</small><strong>${pct(players.reduce((n,p)=>n+p.winnerAttempts,0)?players.reduce((n,p)=>n+p.winnerHits,0)/players.reduce((n,p)=>n+p.winnerAttempts,0)*100:null)}</strong><span>${players.reduce((n,p)=>n+p.winnerHits,0)}/${players.reduce((n,p)=>n+p.winnerAttempts,0)} helyes</span></article></div>` +
          table(['Játékos','Pole','Pole %','Győztes','Győztes %','Összesített %'],players.slice().sort((a,b)=>(b.accuracy??-1)-(a.accuracy??-1)).map(p=>`<tr><td>${statsEsc(p.name)}</td><td>${count(p.poleHits,p.poleAttempts)}</td><td>${pct(p.poleAccuracy)}</td><td>${count(p.winnerHits,p.winnerAttempts)}</td><td>${pct(p.winnerAccuracy)}</td><td><b>${pct(p.accuracy)}</b></td></tr>`));
      } else if (activeStatsTab === 'poleTime') {
        const fasterAttempts = players.reduce((n,p)=>n+p.fasterTimeAttempts,0);
        const slowerAttempts = players.reduce((n,p)=>n+p.slowerTimeAttempts,0);
        const fasterDeltaTotal = players.reduce((n,p)=>n+(p.fasterTimeDeltaTotal||0),0);
        const slowerDeltaTotal = players.reduce((n,p)=>n+(p.slowerTimeDeltaTotal||0),0);
        const averageFasterDelta = fasterAttempts ? fasterDeltaTotal/fasterAttempts : null;
        const averageSlowerDelta = slowerAttempts ? slowerDeltaTotal/slowerAttempts : null;
        root.innerHTML = head('Pole-idő pontosság','A tippek előjeles eltérése a hivatalos pole-időhöz képest: a mínusz gyorsabb, a plusz lassabb tippet jelent. A legjobb eredmény a legkisebb abszolút eltérés. Csak érvényes időformátumú, hivatalos eredménnyel összevethető tippek szerepelnek.') +
          `<div class="stats-metric-grid"><article class="stats-metric-card"><small>Gyorsabb tippek (−)</small><strong>${fasterAttempts}</strong><span>Átlagos eltérés: ${ms(averageFasterDelta)}</span></article><article class="stats-metric-card"><small>Lassabb tippek (+)</small><strong>${slowerAttempts}</strong><span>Átlagos eltérés: +${averageSlowerDelta===null?'—':ms(averageSlowerDelta)}</span></article><article class="stats-metric-card"><small>Legjobb időtipp</small><strong>${data.bestOverall ? ms(data.bestOverall.delta) : '—'}</strong><span>${data.bestOverall ? `${statsEsc(data.bestOverall.name)} · ${statsEsc(data.bestOverall.event)} · ${statsEsc(data.bestOverall.guess)}` : 'Nincs összehasonlítható időtipp'}</span></article><article class="stats-metric-card"><small>Értékelt időtippek</small><strong>${players.reduce((n,p)=>n+p.timeAttempts,0)}</strong><span>${players.filter(p=>p.timeAttempts).length} játékos · hivatalos pole-idővel összevetve</span></article></div>` +
          table(['Játékos','Értékelt tippek','Gyorsabb (−)','Átlagos eltérés','Lassabb (+)','Átlagos eltérés','Legjobb eredmény','Legjobb futam'],players.slice().filter(p=>p.timeAttempts).sort((a,b)=>(a.bestTimeDelta??Infinity)-(b.bestTimeDelta??Infinity)).map(p=>`<tr><td>${statsEsc(p.name)}</td><td>${p.timeAttempts}</td><td>${p.fasterTimeAttempts}</td><td><b>${ms(p.averageFasterTimeDelta)}</b></td><td>${p.slowerTimeAttempts}</td><td><b>${p.averageSlowerTimeDelta===null?'—':'+'+ms(p.averageSlowerTimeDelta)}</b></td><td>${ms(p.bestTimeDelta)}</td><td>${statsEsc(p.bestTimeEvent)}</td></tr>`));
      } else if (activeStatsTab === 'performance') {
        root.innerHTML = head('Kategóriánkénti teljesítmény','A találati arányt a tényleges tippek és hivatalos eredmények alapján számoljuk. A pontok külön, a Firestore-ban tárolt pontrekordokból származnak.') +
          `<div class="stats-category-list">${components.map(c=>`<div><div class="stats-category-label"><span>${statsEsc(c.label)}</span><b>${fmt(c.points)} pont</b></div><div class="stats-category-track"><i class="tone-${c.color}" style="width:${Math.min(100,c.points/Math.max(1,components.reduce((n,x)=>n+x.points,0))*100)}%"></i></div></div>`).join('')}</div>` +
          table(['Játékos','Pole találat','Időtipp átlagos eltérés','Győztes találat','Összpont'],players.map(p=>`<tr><td>${statsEsc(p.name)}</td><td>${count(p.poleHits,p.poleAttempts)} <small>(${pct(p.poleAccuracy)})</small></td><td>${ms(p.averageTimeDelta)}</td><td>${count(p.winnerHits,p.winnerAttempts)} <small>(${pct(p.winnerAccuracy)})</small></td><td><b>${fmt((filteredTotals.get(p.uid)||{}).total||0)}</b></td></tr>`));
      } else {
        const stable = players.filter(p=>p.scoreEvents>1).slice().sort((a,b)=>a.scoreStdDev-b.scoreStdDev);
        root.innerHTML = head('Teljesítmény stabilitása','A stabilitást az eseményenkénti pontszámok szórása mutatja. Kisebb szórás kiegyensúlyozottabb teljesítményt jelent; legalább két pontozott esemény szükséges.') +
          `<div class="stats-metric-grid"><article class="stats-metric-card"><small>Legkiegyensúlyozottabb játékos</small><strong>${stable.length?statsEsc(stable[0].name):'—'}</strong><span>${stable.length?`Szórás: ${fmt(stable[0].scoreStdDev)} pont`:'Még nincs elég adat'}</span></article><article class="stats-metric-card"><small>Értékelhető játékosok</small><strong>${stable.length}</strong><span>Legalább két pontozott eseménnyel</span></article><article class="stats-metric-card"><small>Vizsgált pontrekordok</small><strong>${players.reduce((n,p)=>n+p.scoreEvents,0)}</strong><span>Csak meglévő Firestore-pontrekordok</span></article></div>` +
          table(['Játékos','Pontozott esemény','Átlagpont','Szórás','Minimum – maximum'],players.slice().sort((a,b)=>(a.scoreStdDev??Infinity)-(b.scoreStdDev??Infinity)).map(p=>`<tr><td>${statsEsc(p.name)}</td><td>${p.scoreEvents}</td><td>${p.averagePoints===null?'—':fmt(p.averagePoints)}</td><td><b>${p.scoreStdDev===null?'—':fmt(p.scoreStdDev)}</b></td><td>${p.scoreMin===null?'—':`${fmt(p.scoreMin)} – ${fmt(p.scoreMax)}`}</td></tr>`));
      }
    }).catch(error => {
      if (activeStatsTab === document.querySelector('#statsSectionTabs [aria-selected="true"]')?.dataset.statsTab) {
        root.innerHTML = `<p class="stats-empty">A teljesítménystatisztikák nem tölthetők be: ${statsEsc(error.message)}</p>`;
      }
    });
  }
}
document.addEventListener('click', event=>{const button=event.target.closest('#statsSectionTabs [data-stats-tab]');if(!button)return;event.preventDefault();activeStatsTab=button.dataset.statsTab;document.querySelectorAll('#statsSectionTabs [data-stats-tab]').forEach(b=>{const active=b===button;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));});renderStatsDetail();});

async function loadScoreboard() {
  const rankingStatus = $('rankingStatus');
  const statsStatus = $('statsStatus');
  if (rankingStatus) rankingStatus.textContent = 'Pontok betöltése a Firestore-ból…';
  if (statsStatus) statsStatus.textContent = 'Statisztikák betöltése a Firestore-ból…';
  try {
        if (currentUser) {
      await loadStatsGroups();
      await syncMyHistoricalTipsToGroups();
      await applyStatsGroupSelection();
    } else {
      statsGroupMemberUids = null;
    }
    officialStatsPromise = null;
    // Tesztprojekt: ne olvassuk le a teljes /users gyűjteményt,
    // mert az privát profiladatokat tartalmaz. A tesztfelhasználók UID-jeit
    // explicit listából használjuk, és csak a scores alkollekciót kérjük le.
    const fallbackUsers = []; // A 2026-as játékoslistát a Firestore leaderboard kollekciója adja; nincs beégetett UID.
    // A nyilvános ranglista-gyűjteményből dinamikusan felvesszük az új játékosokat.
    // A teljes /users gyűjteményt szándékosan nem olvassuk, mert privát profiladatokat tartalmaz.
    // A nyilvános roster bővíti az ismert listát; nem írhatja felül a fallback játékosokat.
    // A teljes /users gyűjteményt továbbra sem olvassuk, mert privát profiladatokat tartalmaz.
    const userMap = new Map(fallbackUsers.map(u => [u.uid, {...u}]));
    try {
      const publicPlayers = await getDocs(collection(db, 'leaderboard'));
      publicPlayers.docs.forEach(d => {
        const data = d.data() || {};
        const prior = userMap.get(d.id) || {};
        userMap.set(d.id, { ...prior, ...data, uid: d.id,
          username: data.username || data.displayName || data.name || prior.username || 'Versenyző' });
      });
    } catch (publicRosterError) {
      console.info('A publikus játékoslista nem olvasható; az engedélyezett ismert játékoslista használata.', publicRosterError.message);
    }
    const users = [...userMap.values()].map(u => ({...u, username:u.username || u.displayName || u.name || 'Versenyző'}));
    const scoreResults = await Promise.all(users.map(async user => {
      const snap = await getDocs(collection(db, 'users', user.uid, 'scores'));
      return snap.docs.map(d => ({ uid: user.uid, scoreId: d.id, ...d.data() }));
    }));
    const scores = scoreResults.flat().filter(s => Number(s.year ?? s.season ?? 2026) === 2026).map(s => ({...s, total:scoreNum(s,'total'), name: users.find(u=>u.uid===s.uid)?.username || 'Versenyző'}));
    // A globális ranglista és a statisztikai nézet külön adatforrást kap.
    // Így a ranglista megmarad, a statisztika viszont kizárólag a kiválasztott
    // személy vagy csoport(ok) tagjait mutatja, a publikus roster meglététől függetlenül.
    const statsUsers = currentUser
      ? statsSelectedMembers.map(member => {
          const known = userMap.get(member.uid) || {};
          return {
            ...known,
            ...member,
            uid: member.uid,
            username: member.username || member.displayName || known.username || known.displayName || 'Versenyző',
            team: member.team || known.team || 'ferrari'
          };
        })
      : users;
    const globalUidSet = new Set(users.map(user => user.uid));
    const statsScoreResults = await Promise.all(statsUsers.map(async user => {
      if (globalUidSet.has(user.uid)) {
        return scores.filter(score => score.uid === user.uid);
      }
      const snap = await getDocs(collection(db, 'users', user.uid, 'scores'));
      return snap.docs
        .map(d => ({ uid: user.uid, scoreId: d.id, ...d.data() }))
        .filter(score => Number(score.year ?? score.season ?? 2026) === 2026)
        .map(score => ({
          ...score,
          total: scoreNum(score, 'total'),
          name: user.username || user.displayName || user.name || 'Versenyző'
        }));
    }));
    const statsScores = statsScoreResults.flat().map(score => ({
      ...score,
      name: statsUsers.find(user => user.uid === score.uid)?.username || score.name || 'Versenyző'
    }));
    const nameByUid = new Map(users.map(u => [
      u.uid, u.username || u.displayName || u.name || 'Versenyző'
    ]));
    const totals = new Map(users.map(u => [u.uid, {
      uid: u.uid, name: nameByUid.get(u.uid), gp: 0, sprint: 0, total: 0, events: 0,
      pole: 0, time: 0, winner: 0, bonus: 0
    }]));
    scores.forEach(s => {
      const row = totals.get(s.uid);
      if (!row) return;
      const pts = scoreNum(s, 'total');
      row.total += pts;
      if (s.eventType === 'sprint' || String(s.raceId || '').endsWith('-sprint')) row.sprint += pts;
      else row.gp += pts;
      row.events++;
      row.pole += scoreNum(s, 'polePoints');
      row.time += scoreNum(s, 'timePoints');
      row.winner += scoreNum(s, 'winnerPoints');
      row.bonus += scoreNum(s, 'bonus');
    });
    const leaderboard = [...totals.values()].sort((x, y) => y.total - x.total || y.gp - x.gp || x.name.localeCompare(y.name, 'hu'));
    if (rankingStatus) rankingStatus.textContent = scores.length
      ? `${users.length} játékos · ${scores.length} pontozott esemény · 2026-os szezon`
      : 'Még nincsenek pontdokumentumok, vagy nincs hozzájuk olvasási jogosultság.';
    if ($('rankingCards')) {
      $('rankingCards').innerHTML = leaderboard.map((p, i) => `
        <article class="rank-card team-card team-${safeText(p.team || 'ferrari')} ${i === 0 ? 'rank-first' : ''}">
          <div class="team-card-glow" aria-hidden="true"></div><div class="rank-position">${i + 1}.</div>
          <div class="rank-name">${safeText(p.name)}</div>
          <div class="rank-total">${p.total} <small>pont</small></div>
          <div class="rank-split"><span>Nagydíj <b>${p.gp}</b></span><span>Sprint <b>${p.sprint}</b></span></div>
        </article>`).join('');
    }
    const sortedScores = [...scores].sort((x, y) => eventSortValue(x) - eventSortValue(y) || nameByUid.get(x.uid).localeCompare(nameByUid.get(y.uid), 'hu'));
    // Alapnézetben eseményenként csak egy sor látszik; a részletes játékos-pontozás lenyitható.
    const eventGroups = new Map();
    sortedScores.forEach(s => {
      const id = String(s.raceId || s.scoreId);
      if (!eventGroups.has(id)) eventGroups.set(id, { id, name: s.raceName || ('Futam ' + id), sprint: s.eventType === 'sprint' || id.endsWith('-sprint'), scores: [] });
      eventGroups.get(id).scores.push(s);
    });
    const players = [...users].sort((a, b) => a.username.localeCompare(b.username, 'hu'));
    const eventFlag = name => { const n=String(name).toLowerCase(); const flags=[['australian','au'],['chinese','cn'],['japanese','jp'],['bahrain','bh'],['saudi','sa'],['miami','us'],['canadian','ca'],['monaco','mc'],['spanish','es'],['barcelona','es'],['austrian','at'],['british','gb'],['belgian','be'],['hungarian','hu'],['dutch','nl'],['italian','it'],['azerbaijan','az'],['singapore','sg'],['united states','us'],['mexico','mx'],['brazil','br'],['las vegas','us'],['qatar','qa'],['abu dhabi','ae'],['portuguese','pt'],['french','fr'],['german','de']];const code=(flags.find(([key])=>n.includes(key))||[])[1]||'un';return `<img class="flag-img" src="https://flagcdn.com/w40/${code}.png" alt="${code.toUpperCase()} zászló" loading="lazy" onerror="this.outerHTML='🏁'">`; };
    if ($('eventScoresBody')) {
      $('eventScoresBody').innerHTML = eventGroups.size ? [...eventGroups.values()].map((event, index) => {
        const eventTotal = uid => event.scores.filter(s => s.uid === uid).reduce((sum, s) => sum + scoreNum(s, 'total'), 0);
        const details = [...event.scores].sort((a, b) => nameByUid.get(a.uid).localeCompare(nameByUid.get(b.uid), 'hu')).map(s => `
          <tr><td>${safeText(nameByUid.get(s.uid))}</td><td>${scoreNum(s, 'polePoints')}</td><td>${scoreNum(s, 'timePoints')}</td><td>${scoreNum(s, 'winnerPoints')}</td><td>${scoreNum(s, 'bonus')}</td><td><b>${scoreNum(s, 'total')}</b></td></tr>`).join('');
        return `<tr class="event-summary-row"><td class="event-number">${index + 1}</td><td class="event-name-cell"><span class="event-flag">${eventFlag(event.name)}</span><span>${safeText(event.name.replace(/^\d+\s*[|–-]?\s*/, '').replace(/\s*[–-]\s*Sprint$/i, ''))}</span></td><td><span class="event-type ${event.sprint ? 'is-sprint' : 'is-gp'}"><i></i>${event.sprint ? 'Sprint' : 'Nagydíj'}</span></td>
          ${players.map(p => `<td class="event-player-points"><b>${eventTotal(p.uid)}</b></td>`).join('')}
          <td class="event-details-cell"><button type="button" class="score-detail-toggle" data-score-detail="${safeText(event.id)}" aria-expanded="false" aria-label="${safeText(event.name)} részleteinek megnyitása" title="Részletek"><span class="detail-chevron">⌄</span></button></td></tr>
          <tr class="event-detail-row hidden" id="score-detail-${safeText(event.id)}"><td colspan="${players.length + 4}"><div class="event-detail-layout"><div class="event-detail-score"><h3>${safeText(event.name)}</h3><p>Részletes pontozás</p><table class="score-detail-table"><thead><tr><th>Játékos</th><th>Pole</th><th>Idő</th><th>Győztes</th><th>Bónusz</th><th>Összesen</th></tr></thead><tbody>${details || '<tr><td colspan="6">Nincs pontadat.</td></tr>'}</tbody></table></div><div class="event-detail-note"><div class="track-map-wrap"><svg class="track-map" viewBox="0 0 240 150" role="img" aria-label="Stilizált pályarajz"><path d="M24 88 L38 44 Q43 31 59 38 L88 52 Q103 59 117 39 L139 19 Q153 9 165 25 L184 48 Q197 64 183 77 L166 91 Q155 101 172 111 L201 120 Q217 126 204 138 L168 137 Q149 136 140 119 L126 97 Q119 82 102 91 L80 109 Q63 124 48 110 Z" fill="none" stroke="#2e8cff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" opacity=".22"/><path d="M24 88 L38 44 Q43 31 59 38 L88 52 Q103 59 117 39 L139 19 Q153 9 165 25 L184 48 Q197 64 183 77 L166 91 Q155 101 172 111 L201 120 Q217 126 204 138 L168 137 Q149 136 140 119 L126 97 Q119 82 102 91 L80 109 Q63 124 48 110 Z" fill="none" stroke="#72b7ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24" cy="88" r="5" fill="#ff253a"/><path d="M17 88h14" stroke="white" stroke-width="2"/></svg></div><span class="event-flag large">${eventFlag(event.name)}</span><strong>${event.sprint ? 'Sprint' : 'Nagydíj'} · ${safeText(event.name.replace(/\s*[–-]\s*Sprint$/i, '').replace(/ Grand Prix$/i, ''))}</strong><span>${event.sprint ? 'Sprint időmérő és sprintfutam' : 'Időmérő és nagydíj'}</span></div></div></td></tr>`;
      }).join('') : '<tr><td colspan="5">Nincs megjeleníthető pontozás.</td></tr>';
      $('eventScoresBody').querySelectorAll('[data-score-detail]').forEach(button => button.addEventListener('click', () => {
        const row = document.getElementById('score-detail-' + button.dataset.scoreDetail);
        if (!row) return;
        const opening = row.classList.contains('hidden');
        row.classList.toggle('hidden', !opening);
        button.setAttribute('aria-expanded', String(opening));
        button.setAttribute('aria-label', `${button.closest('tr')?.querySelector('.event-name-cell')?.innerText || 'Futam'} részleteinek ${opening ? 'bezárása' : 'megnyitása'}`);
        button.title = opening ? 'Részletek bezárása' : 'Részletek megnyitása';
      }));
    }
    const totalPoints = scores.reduce((n, s) => n + scoreNum(s, 'total'), 0);
    const eventMap = new Map();
    scores.forEach(s => {
      const id = String(s.raceId || s.scoreId);
      if (!eventMap.has(id)) eventMap.set(id, { id, name: s.raceName || `Futam ${id}`, points: 0, sprint: s.eventType === 'sprint' || id.endsWith('-sprint'), scores: [] });
      const ev = eventMap.get(id); ev.points += scoreNum(s, 'total'); ev.scores.push(s);
    });
    const events = [...eventMap.values()].sort((a,b) => eventSortValue({raceId:a.id,eventType:a.sprint?'sprint':'gp'}) - eventSortValue({raceId:b.id,eventType:b.sprint?'sprint':'gp'}));
    const maxEvent = Math.max(1, ...events.map(e => e.points));
    const componentTotals = [
      { key:'polePoints', label:'Pole pozíció', color:'red' },
      { key:'timePoints', label:'Időtipp', color:'blue' },
      { key:'winnerPoints', label:'Futamgyőztes', color:'gold' },
      { key:'bonus', label:'Bónuszpontok', color:'green' }
    ].map(c => ({...c, points:scores.reduce((n,s)=>n+scoreNum(s,c.key),0)}));
    const bestEventRows = scores.map(s=>({name:s.raceName||`Futam ${s.raceId||s.scoreId}`, points:scoreNum(s,'total'), player:nameByUid.get(s.uid)||'Versenyző', sprint:s.eventType==='sprint'||String(s.raceId||'').endsWith('-sprint')})).sort((a,b)=>b.points-a.points).slice(0,5);
    const statsNameByUid = new Map(statsUsers.map(user => [
      user.uid, user.username || user.displayName || user.name || 'Versenyző'
    ]));
    const statsTotals = new Map(statsUsers.map(user => [user.uid, {
      uid: user.uid,
      name: statsNameByUid.get(user.uid),
      team: user.team || 'ferrari',
      gp: 0, sprint: 0, total: 0, events: 0, pole: 0, time: 0, winner: 0, bonus: 0
    }]));
    statsScores.forEach(score => {
      const row = statsTotals.get(score.uid);
      if (!row) return;
      const points = scoreNum(score, 'total');
      row.total += points;
      if (score.eventType === 'sprint' || String(score.raceId || '').endsWith('-sprint')) row.sprint += points;
      else row.gp += points;
      row.events += 1;
      row.pole += scoreNum(score, 'polePoints');
      row.time += scoreNum(score, 'timePoints');
      row.winner += scoreNum(score, 'winnerPoints');
      row.bonus += scoreNum(score, 'bonus');
    });
    const statsLeaderboard = [...statsTotals.values()].sort((a, b) =>
      b.total - a.total || b.gp - a.gp || a.name.localeCompare(b.name, 'hu')
    );
    const statsEventMap = new Map();
    statsScores.forEach(score => {
      const id = String(score.raceId || score.scoreId);
      if (!statsEventMap.has(id)) statsEventMap.set(id, {
        id,
        name: score.raceName || `Futam ${id}`,
        points: 0,
        sprint: score.eventType === 'sprint' || id.endsWith('-sprint'),
        scores: []
      });
      const event = statsEventMap.get(id);
      event.points += scoreNum(score, 'total');
      event.scores.push(score);
    });
    const statsEvents = [...statsEventMap.values()].sort((a, b) =>
      eventSortValue({ raceId: a.id, eventType: a.sprint ? 'sprint' : 'gp' }) -
      eventSortValue({ raceId: b.id, eventType: b.sprint ? 'sprint' : 'gp' })
    );
    const statsComponentTotals = [
      { key: 'polePoints', label: 'Pole pozíció', color: 'red' },
      { key: 'timePoints', label: 'Időtipp', color: 'blue' },
      { key: 'winnerPoints', label: 'Futamgyőztes', color: 'gold' },
      { key: 'bonus', label: 'Bónuszpontok', color: 'green' }
    ].map(component => ({
      ...component,
      points: statsScores.reduce((sum, score) => sum + scoreNum(score, component.key), 0)
    }));
    const statsBestEventRows = statsScores.map(score => ({
      name: score.raceName || `Futam ${score.raceId || score.scoreId}`,
      points: scoreNum(score, 'total'),
      player: statsNameByUid.get(score.uid) || 'Versenyző',
      sprint: score.eventType === 'sprint' || String(score.raceId || '').endsWith('-sprint')
    })).sort((a, b) => b.points - a.points).slice(0, 5);
    const statsTotalPoints = statsScores.reduce((sum, score) => sum + scoreNum(score, 'total'), 0);

    statsSnapshotData = {
      users: statsUsers,
      scores: statsScores,
      leaderboard: statsLeaderboard,
      events: statsEvents,
      components: statsComponentTotals,
      officialEvents: null,
      tipsByEvent: {}
    };
    // Pontadatok frissítésénél a megnyitott résznézet is azonnal újrarenderelődik.
    renderStatsDetail();
    if ($('statsGroupSelect')) $('statsGroupSelect').disabled = false;
    if (statsStatus) {
      const scopeLabel = statsGroupMode === 'personal' ? 'Saját statisztika' : statsGroupMode === 'all' ? 'Összes csoportom' : (statsGroups.find(group => group.id === statsSelectedGroupId)?.name || 'Kiválasztott csoport');
      statsStatus.textContent = statsScores.length
        ? `${statsUsers.length} játékos · ${statsScores.length} Firestore-pontrekord · ${scopeLabel} · 2026`
        : `${scopeLabel}: még nincs megjeleníthető pontadat, vagy a tagokhoz nem tartozik 2026-os pontrekord.`;
    }
    if ($('statsOverviewCards')) {
      const top = statsLeaderboard[0];
      const avg = statsScores.length ? (statsTotalPoints / statsScores.length) : 0;
      const best = statsBestEventRows[0];
      const kpis = [
        {label:'Összes kiosztott pont',info:'Az összes, a kiválasztott szezonban betöltött pontrekord pontértékének összege.',value:statsTotalPoints,sub:`${statsScores.length} pontozott rekord`,icon:'✦',tone:'red'},
        {label:'Élen álló játékos',info:'Az a játékos, akinek a betöltött pontrekordok alapján a legmagasabb az összpontszáma.',value:top?.name||'—',sub:top?`${top.total} ponttal`:'Nincs adat',icon:'♛',tone:'gold'},
        {label:'Pontozott események',info:'Az adatbázisban talált különálló sprint- és nagydíj-események száma.',value:statsEvents.length,sub:`${statsEvents.filter(e=>!e.sprint).length} nagydíj · ${statsEvents.filter(e=>e.sprint).length} sprint`,icon:'▦',tone:'blue'},
        {label:'Átlagos pont / rekord',info:'Az összes pont osztva a betöltött pontrekordok számával; nem futamonkénti játékosátlag.',value:avg.toLocaleString('hu-HU',{maximumFractionDigits:1}),sub:best?`Legjobb egyéni eredmény: ${best.points} pont`:'A pontok alapján számítva',icon:'↗',tone:'green'}
      ];
      $('statsOverviewCards').innerHTML=kpis.map(k=>`<article class="stats-kpi stats-tone-${k.tone}"><span class="stats-kpi-icon">${k.icon}</span><div><small>${safeText(k.label)} <button class="stats-info" type="button" aria-label="${safeText(k.label)} magyarázata" title="${safeText(k.info||'A mutató a betöltött Firestore-adatokból számolódik.')}" data-tooltip="${safeText(k.info||'A mutató a betöltött Firestore-adatokból számolódik.')}">i</button></small><strong>${safeText(k.value)}</strong><span>${safeText(k.sub)}</span></div></article>`).join('');
    }
    if ($('statsCards')) {
      const max = Math.max(1, ...statsLeaderboard.map(p => p.total));
      $('statsCards').innerHTML = statsLeaderboard.map((p, i) => `
        <article class="stats-player-row"><span class="stats-player-rank">${i+1}</span><div class="stats-player-info"><strong>${safeText(p.name)}</strong><div class="stats-player-bar"><i style="width:${Math.round(p.total/max*100)}%"></i></div><small>${p.events} pontrekord · átlag ${p.events ? (p.total/p.events).toLocaleString('hu-HU',{maximumFractionDigits:1}) : '0'} pont/rekord</small></div><b>${p.total}<small> pont</small></b></article>`).join('') || '<p class="stats-empty">Nincs elérhető játékosadat.</p>';
    }
    if ($('statsCategories')) {
      const maxComp=Math.max(1,...statsComponentTotals.map(c=>c.points));
      const totalComponents=statsComponentTotals.reduce((n,c)=>n+c.points,0);
      const palette={red:'#ff3157',blue:'#328cff',gold:'#ffc247',green:'#24d6a0'};
      let angle=0;
      const stops=statsComponentTotals.map(c=>{const share=totalComponents?c.points/totalComponents*360:0;const start=angle;angle+=share;return `${palette[c.color]} ${start}deg ${angle}deg`;}).join(', ');
      $('statsCategories').innerHTML=`<div class="stats-donut-wrap"><div class="stats-donut" style="background:conic-gradient(${stops || '#24313d 0deg 360deg'})"><div class="stats-donut-center"><strong>${totalComponents}</strong><span>pont</span></div></div><div class="stats-donut-legend">${statsComponentTotals.map(c=>`<div><i class="tone-${c.color}"></i><span>${safeText(c.label)} <button class="stats-info" type="button" aria-label="${safeText(c.label)} magyarázata" data-tooltip="${safeText(({ 'Pole pozíció':'A pole pozícióhoz kapcsolódó pontok összege.','Időtipp':'A pole-időre adott tippért kapott pontok összege.','Futamgyőztes':'A futamgyőztesre adott tipp pontjai.','Bónuszpontok':'A külön bónuszként tárolt pontok összege.'})[c.label]||'Az adott kategóriához rendelt pontok összege.')}">i</button></span><b>${c.points}</b></div>`).join('')}</div></div><div class="stats-category-list">${statsComponentTotals.map(c=>`<div class="stats-category"><div class="stats-category-label"><span>${safeText(c.label)}</span><b>${c.points} <small>pont</small></b></div><div class="stats-category-track"><i class="tone-${c.color}" style="width:${Math.min(100,c.points/maxComp*100)}%"></i></div></div>`).join('')}</div>`;
    }
    if ($('pointsChart')) {
      const chartEvents=statsEvents.slice(-24);
      const width=760,height=190,pad=24;
      const maxChart=Math.max(1,...chartEvents.map(e=>e.points));
      const pts=chartEvents.map((e,i)=>({x:pad+(chartEvents.length<=1?0:i*(width-pad*2)/(chartEvents.length-1)),y:height-pad-(e.points/maxChart)*(height-pad*2),e}));
      const poly=pts.map(p=>`${p.x},${p.y}`).join(' ');
      const area=`${pad},${height-pad} ${poly} ${width-pad},${height-pad}`;
      $('pointsChart').innerHTML=chartEvents.length ? `<div class="stats-line-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Pontok eseményenkénti alakulása"><defs><linearGradient id="statsLineFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#ff3157" stop-opacity=".38"/><stop offset="100%" stop-color="#ff3157" stop-opacity="0"/></linearGradient><linearGradient id="statsLineStroke"><stop offset="0%" stop-color="#ff3157"/><stop offset="100%" stop-color="#ff8b43"/></linearGradient></defs>${[0,1,2,3].map(i=>`<line x1="${pad}" y1="${pad+i*(height-pad*2)/3}" x2="${width-pad}" y2="${pad+i*(height-pad*2)/3}" stroke="#263643" stroke-dasharray="3 5"/>`).join('')}<polygon points="${area}" fill="url(#statsLineFill)"/><polyline points="${poly}" fill="none" stroke="url(#statsLineStroke)" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>${pts.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="4" fill="${p.e.sprint?'#3f9bff':'#ff3157'}" stroke="#08121b" stroke-width="2"><title>${safeText(p.e.name)}: ${p.e.points} pont</title></circle>`).join('')}</svg></div><div class="stats-event-labels">${chartEvents.map(e=>`<span title="${safeText(e.name)}">${safeText((e.name||'').replace(/\s*(Grand Prix|Nagydíj)$/i,'').replace(/\s*[-–]\s*Sprint$/i,'').slice(0,8))}<small>${e.sprint?'SPR':'GP'}</small></span>`).join('')}</div>` : '<p class="stats-empty">A pontozott események megjelennek, amint a Firestore tartalmaz ilyen adatokat.</p>';
    }
    if ($('statsBestEvents')) {
      $('statsBestEvents').innerHTML=statsBestEventRows.length?statsBestEventRows.map((e,i)=>`<div class="stats-best-row"><span class="stats-best-index">${String(i+1).padStart(2,'0')}</span><div><strong>${safeText(e.name)}</strong><small>${safeText(e.player)} · ${e.sprint?'Sprint':'Nagydíj'}</small></div><b>${e.points}<small> pont</small></b></div>`).join(''):'<p class="stats-empty">Még nincs pontozott esemény.</p>';
    }
  } catch (error) {
    if ($('statsGroupSelect')) $('statsGroupSelect').disabled = false;
    console.error('Ponttábla betöltési hiba:', error);
    const message = 'Nem sikerült beolvasni a pontokat. Ellenőrizd a Firestore Rules olvasási jogosultságait.';
    if (rankingStatus) rankingStatus.textContent = message + ' (' + error.message + ')';
    if (statsStatus) statsStatus.textContent = message + ' (' + error.message + ')';
  }
}
$('refreshScoresButton')?.addEventListener('click', loadScoreboard);
$('refreshStatsButton')?.addEventListener('click', loadScoreboard);
let scoreLiveUnsubs = [];
let scoreLiveStarted = false;
function startScoreLiveUpdates() {
  if(scoreLiveStarted) return; scoreLiveStarted=true;
  const ids=new Set(['A0c1CfsPutPLAoNSaiTStBFTFvs1','3ZzPzpz5cOdpc61eAvTVax2zvQz2','LadIkNLT9mdEo9d09mg2LWLcemf1']);
  const subscribeUid = uid => {
    if (!uid || ids.has('subscribed:'+uid)) return;
    ids.add('subscribed:'+uid);
    scoreLiveUnsubs.push(onSnapshot(collection(db,'users',uid,'scores'),()=>{loadScoreboard();},error=>{console.warn('Élő pontfrissítés nem érhető el:',error.message);if($('statsStatus'))$('statsStatus').textContent='Az élő frissítéshez Firestore olvasási jogosultság szükséges.';}));
  };
  [...ids].filter(x=>!x.startsWith('subscribed:')).forEach(subscribeUid);
  scoreLiveUnsubs.push(onSnapshot(collection(db,'leaderboard'),snap=>{
    snap.docs.forEach(d=>subscribeUid(d.id));
    loadScoreboard();
  },error=>console.info('Publikus ranglista élő frissítése nem érhető el:',error.message)));
}
startScoreLiveUpdates();

async function loadLeaderboardData() {
  const status = document.getElementById('leaderboardStatus');

  if (status) {
    status.textContent = 'A ranglista adatainak betöltése…';
  }

  try {
    const [playersSnap, scoresSnap, bonusesSnap] = await Promise.all([
      getDocs(collection(db, 'leaderboard')),
      getDocs(collection(db, 'eventScores')),
      getDocs(collection(db, 'bonusScores'))
    ]);

    const users = playersSnap.docs.map(d => ({
      uid: d.id,
      ...d.data()
    }));

    const eventScores = scoresSnap.docs.map(d => d.data());
    const bonusScores = bonusesSnap.docs.map(d => d.data());

    const leaderboard = buildLeaderboard(
      users,
      eventScores,
      bonusScores,
      2026
    );

    console.table(leaderboard);

    if (status) {
      status.textContent = leaderboard.length
        ? `Ranglista betöltve: ${leaderboard.length} játékos.`
        : 'Még nincsenek ranglistaadatok.';
    }

    return leaderboard;
  } catch (error) {
    console.error('Ranglista betöltési hiba:', error);

    if (status) {
      status.textContent =
        'A ranglista nem tölthető be. Ellenőrizd a Firestore-jogosultságokat.';
    }

    return [];
  }
}

// Statisztikai súgók: kattintásra megjelenő, mobilon is használható buborék.
document.addEventListener('click', event => {
  const button = event.target.closest('.stats-info');
  document.querySelectorAll('.stats-info-popover').forEach(node => {
    if (!button || !button.parentElement?.contains(node)) node.remove();
  });
  document.querySelectorAll('.stats-info[aria-expanded="true"]').forEach(node => {
    if (node !== button) node.setAttribute('aria-expanded', 'false');
  });
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  const existing = button.parentElement.querySelector('.stats-info-popover');
  if (existing) {
    existing.remove();
    button.setAttribute('aria-expanded', 'false');
    return;
  }
  const popover = document.createElement('span');
  popover.className = 'stats-info-popover';
  popover.setAttribute('role', 'tooltip');
  popover.textContent = button.dataset.tooltip || button.title || 'A mutató a betöltött adatokból számolódik.';
  button.parentElement.appendChild(popover);
  button.setAttribute('aria-expanded', 'true');
});

// -----------------------------------------------------------------------------
// Csoport létrehozása és csatlakozás meghívókóddal
// -----------------------------------------------------------------------------
$('createGroupButton')?.addEventListener('click', async () => {
  const status = $('groupsStatus');
  const button = $('createGroupButton');
  if (!currentUser) {
    if (status) status.textContent = 'Csoport létrehozásához először jelentkezz be Google-fiókkal.';
    toast('Előbb jelentkezz be.');
    return;
  }

  const name = $('newGroupName')?.value?.trim() || '';
  if (name.length < 3) {
    if (status) status.textContent = 'A csoport neve legalább 3 karakter legyen.';
    $('newGroupName')?.focus();
    return;
  }

  button.disabled = true;
  if (status) status.textContent = 'Csoport létrehozása…';
  try {
    const groupRef = doc(collection(db, 'groups'));
    const inviteCode = makeInviteCode();
    const username = $('username')?.value?.trim() || currentUser.displayName || 'Versenyző';
    const batch = writeBatch(db);
    batch.set(groupRef, {
      name,
      season: 2026,
      status: 'active',
      createdBy: currentUser.uid,
      createdByName: username,
      inviteCode,
      createdAt: serverTimestamp()
    });
    batch.set(doc(db, 'groups', groupRef.id, 'members', currentUser.uid), {
      uid: currentUser.uid,
      username,
      role: 'admin',
      joinedAt: serverTimestamp()
    });
    await batch.commit();
    $('newGroupName').value = '';
    if (status) status.textContent = `Sikeres csoportlétrehozás. Meghívókód: ${inviteCode}`;
    await loadMyGroups();
  } catch (error) {
    console.error('Csoportlétrehozási hiba:', error);
    if (status) status.textContent = `Nem sikerült létrehozni a csoportot: ${error.message || error}`;
  } finally {
    button.disabled = false;
  }
});

$('joinGroupButton')?.addEventListener('click', async () => {
  const status = $('groupsStatus');
  const button = $('joinGroupButton');
  if (!currentUser) {
    if (status) status.textContent = 'Csatlakozáshoz először jelentkezz be Google-fiókkal.';
    toast('Előbb jelentkezz be.');
    return;
  }

  const code = $('joinGroupCode')?.value?.trim()?.toUpperCase() || '';
  if (!code) {
    if (status) status.textContent = 'Írd be a meghívókódot.';
    $('joinGroupCode')?.focus();
    return;
  }

  button.disabled = true;
  if (status) status.textContent = 'Csoport keresése…';
  try {
    const found = await getDocs(query(collection(db, 'groups'), where('inviteCode', '==', code)));
    if (found.empty) {
      if (status) status.textContent = 'Nem található ilyen meghívókód. Ellenőrizd a kódot.';
      return;
    }

    const groupDoc = found.docs[0];
    const memberRef = doc(db, 'groups', groupDoc.id, 'members', currentUser.uid);
    const existing = await getDoc(memberRef);
    if (existing.exists()) {
      if (status) status.textContent = `Már tagja vagy ennek a csoportnak: ${groupDoc.data().name || 'csoport'}`;
      await loadMyGroups();
      return;
    }

    const username = $('username')?.value?.trim() || currentUser.displayName || 'Versenyző';
    await setDoc(memberRef, {
      uid: currentUser.uid,
      username,
      role: 'member',
      joinedAt: serverTimestamp()
    });

    $('joinGroupCode').value = '';
    if (status) status.textContent = `Sikeresen csatlakoztál ehhez a csoporthoz: ${groupDoc.data().name || 'csoport'}.`;
    await loadMyGroups();
  } catch (error) {
    console.error('Csoporthoz csatlakozási hiba:', error);
    if (status) status.textContent = `Nem sikerült csatlakozni: ${error.message || error}`;
  } finally {
    button.disabled = false;
  }
});


// PWA frissítéskezelés: új verzió esetén látható, biztonságos újratöltést kínálunk.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  let pendingWorker = null;
  const banner = document.getElementById('appUpdateBanner');
  const applyButton = document.getElementById('applyAppUpdate');
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    const announce = () => { if (reg.waiting && navigator.serviceWorker.controller) { pendingWorker = reg.waiting; banner?.classList.remove('hidden'); } };
    announce();
    // Ellenőrzés az alkalmazás megnyitásakor; az új verzió továbbra is csak a felhasználó jóváhagyásával aktiválódik.
    reg.update().catch(() => {});
    let updateCheckTimer = null;
    const scheduleUpdateCheck = () => {
      if (updateCheckTimer) clearInterval(updateCheckTimer);
      if (document.visibilityState === 'visible') updateCheckTimer = setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
    };
    scheduleUpdateCheck();
    document.addEventListener('visibilitychange', scheduleUpdateCheck);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing; if (!worker) return;
      worker.addEventListener('statechange', () => { if (worker.state === 'installed') announce(); });
    });
  }).catch(err => console.info('PWA frissítéskezelő nem érhető el:', err));
  applyButton?.addEventListener('click', () => { if (pendingWorker) pendingWorker.postMessage({type:'SKIP_WAITING'}); else location.reload(); });
  let reloadingForUpdate = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloadingForUpdate) { reloadingForUpdate = true; location.reload(); } });
}

// Fiókom oldali gyorsnavigáció – a meglévő profilmezők és mentési logika megtartásával.
document.querySelectorAll('[data-account-jump]').forEach(button => {
  button.addEventListener('click', () => {
    const target = document.getElementById(button.dataset.accountJump);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.querySelectorAll('.account-nav-item').forEach(item => item.classList.toggle('active', item === button));
  });
});
