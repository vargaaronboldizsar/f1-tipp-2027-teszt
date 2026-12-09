import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const API_BASE = 'https://api.jolpi.ca/ergast/f1';
const currentYear = new Date().getUTCFullYear();
const seasons = [currentYear, currentYear + 1, currentYear + 2];
const credentialJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!credentialJson) throw new Error('Hiányzik a FIREBASE_SERVICE_ACCOUNT_JSON GitHub Secret.');
initializeApp({ credential: cert(JSON.parse(credentialJson)) });
const db = getFirestore();

async function fetchJson(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Apex-F1-Tipp/1.0 (weekly calendar sync)' } });
  if (!response.ok) throw new Error(`Jolpica HTTP ${response.status}: ${url}`);
  return response.json();
}
function sessionInfo(session) {
  if (!session?.date) return null;
  const time = session.time || '00:00:00Z';
  const iso = `${session.date}T${time.endsWith('Z') || /[+-]\d\d:\d\d$/.test(time) ? time : `${time}Z`}`;
  const timestamp = Date.parse(iso);
  return Number.isFinite(timestamp) ? { date: session.date, time, timestamp } : null;
}

async function syncSeason(year) {
  const json = await fetchJson(`${API_BASE}/${year}/races/?limit=100&format=json`);
  const races = json?.MRData?.RaceTable?.Races;
  if (!Array.isArray(races) || !races.length) {
    console.log(`${year}: Jolpica még nem adott naptárat; meglévő Firestore-adat változatlan marad.`);
    return { year, status: 'empty', races: 0 };
  }
  await db.doc(`raceCalendars/${year}`).set({
    season: year,
    events: races,
    source: 'Jolpica F1 API',
    eventCount: races.length,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  const officialEvents = [];
  for (const race of races) {
    const round = Number(race.round);
    const hasSprint = Boolean(race.Sprint?.date || race.SprintQualifying?.date);
    if (hasSprint) officialEvents.push({
      key: `${round}-sprint`, round, sprint: true, name: `${race.raceName} – Sprint`, raceName: race.raceName,
      circuitName: race.Circuit?.circuitName || '', country: race.Circuit?.Location?.country || '',
      date: race.Sprint?.date || race.date, qualifyingSession: sessionInfo(race.SprintQualifying),
      resultSession: sessionInfo(race.Sprint), qualifyingPath: 'sprintqualifying', resultsPath: 'sprint'
    });
    officialEvents.push({
      key: String(round), round, sprint: false, name: race.raceName, raceName: race.raceName,
      circuitName: race.Circuit?.circuitName || '', country: race.Circuit?.Location?.country || '', date: race.date,
      qualifyingSession: sessionInfo(race.Qualifying), resultSession: sessionInfo(race),
      qualifyingPath: 'qualifying', resultsPath: 'results'
    });
  }
  await db.doc(`officialSchedule/${year}`).set({
    season: year, events: officialEvents, source: 'Jolpica F1 API', updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  console.log(`${year}: ${races.length} futam eltárolva.`);
  return { year, status: 'updated', races: races.length };
}

const results = [];
for (const year of seasons) {
  try { results.push(await syncSeason(year)); }
  catch (error) { console.error(`${year}: szinkronizálási hiba: ${error.message}`); results.push({ year, status: 'error', error: error.message }); }
}
console.log(JSON.stringify(results, null, 2));
if (results.every(item => item.status !== 'updated')) process.exitCode = 1;
