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


// Átmeneti, kézzel megadott 2027-es versenynaptár. Ugyanazt az Ergast/Jolpica
// Race objektumstruktúrát használja, ezért az API később külön migráció nélkül
// felülírhatja. A dátumok a felhasználó által megadott 2027-es listából származnak.
// A futamkezdési időpontokat szándékosan nem találjuk ki: a kliens ideiglenes
// 14:00 UTC visszaszámlálási alapértéket használ, az API később pontosíthatja.
const MANUAL_2027 = [
  ['Bahrain Grand Prix','bahrain','Bahrain International Circuit','Sakhir','Bahrain','2027-03-14'],
  ['Saudi Arabian Grand Prix','jeddah','Jeddah Corniche Circuit','Jeddah','Saudi Arabia','2027-03-21'],
  ['Australian Grand Prix','albert_park','Albert Park Grand Prix Circuit','Melbourne','Australia','2027-04-04'],
  ['Japanese Grand Prix','suzuka','Suzuka International Racing Course','Suzuka','Japan','2027-04-11'],
  ['Chinese Grand Prix','shanghai','Shanghai International Circuit','Shanghai','China','2027-04-18'],
  ['Miami Grand Prix','miami','Miami International Autodrome','Miami','USA','2027-05-02'],
  ['Canadian Grand Prix','villeneuve','Circuit Gilles-Villeneuve','Montreal','Canada','2027-05-23'],
  ['Monaco Grand Prix','monaco','Circuit de Monaco','Monte-Carlo','Monaco','2027-06-06'],
  ['Portuguese Grand Prix','portimao','Autodromo Internacional do Algarve','Portimao','Portugal','2027-06-20'],
  ['British Grand Prix','silverstone','Silverstone Circuit','Silverstone','UK','2027-07-04'],
  ['Austrian Grand Prix','red_bull_ring','Red Bull Ring','Spielberg','Austria','2027-07-11'],
  ['Belgian Grand Prix','spa','Circuit de Spa-Francorchamps','Spa','Belgium','2027-07-25'],
  ['Hungarian Grand Prix','hungaroring','Hungaroring','Budapest','Hungary','2027-08-01'],
  ['Italian Grand Prix','monza','Autodromo Nazionale di Monza','Monza','Italy','2027-09-05'],
  ['Spanish Grand Prix','madring','Madring','Madrid','Spain','2027-09-12'],
  ['Azerbaijan Grand Prix','baku','Baku City Circuit','Baku','Azerbaijan','2027-09-26'],
  ['Turkish Grand Prix','istanbul','Istanbul Park','Istanbul','Turkey','2027-10-03'],
  ['Singapore Grand Prix','marina_bay','Marina Bay Street Circuit','Singapore','Singapore','2027-10-10'],
  ['United States Grand Prix','americas','Circuit of The Americas','Austin','USA','2027-10-24'],
  ['Mexico City Grand Prix','rodriguez','Autodromo Hermanos Rodriguez','Mexico City','Mexico','2027-10-31'],
  ['São Paulo Grand Prix','interlagos','Autodromo Jose Carlos Pace','Sao Paulo','Brazil','2027-11-07'],
  ['Las Vegas Grand Prix','vegas','Las Vegas Strip Circuit','Las Vegas','USA','2027-11-20'],
  ['Qatar Grand Prix','losail','Lusail International Circuit','Lusail','Qatar','2027-12-05'],
  ['Abu Dhabi Grand Prix','yas_marina','Yas Marina Circuit','Abu Dhabi','UAE','2027-12-12']
].map(([raceName, circuitId, circuitName, locality, country, date], index) => {
  // A felhasználó által megadott sprintfutam-lista. A hétvége péntek-vasárnap,
  // a sprint szombati napját és a sprintidőmérő pénteki napját jelöljük.
  // Óraidőket nem találunk ki: azokat az API később tölti fel.
  const sprintRounds = new Set([1, 3, 4, 7, 8, 10, 14, 21, 23, 24]);
  const sprint = sprintRounds.has(index + 1);
  const raceDate = new Date(`${date}T12:00:00Z`);
  const saturday = new Date(raceDate); saturday.setUTCDate(saturday.getUTCDate() - 1);
  const friday = new Date(raceDate); friday.setUTCDate(friday.getUTCDate() - 2);
  const toDate = d => d.toISOString().slice(0, 10);
  return {
    season: '2027', round: String(index + 1), raceName, date,
    ...(sprint ? {
      SprintQualifying: { date: toDate(friday) },
      Sprint: { date: toDate(saturday) }
    } : {}),
    Qualifying: { date: toDate(saturday) },
    Circuit: { circuitId, circuitName, Location: { locality, country } }
  };
});

async function seedManual2027IfNeeded(existingCount = 0) {
  const events = MANUAL_2027;
  await db.doc('raceCalendars/2027').set({
    season: 2027, events, source: 'Manual provisional schedule (Jolpica fallback)',
    eventCount: events.length, provisional: true, updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  const officialEvents = [];
  for (const race of events) {
    const round = Number(race.round);
    if (race.Sprint?.date || race.SprintQualifying?.date) officialEvents.push({
      key: `${round}-sprint`, round, sprint: true,
      name: `${race.raceName} – Sprint`, raceName: race.raceName,
      circuitName: race.Circuit.circuitName, country: race.Circuit.Location.country,
      date: race.Sprint?.date || race.date,
      qualifyingSession: sessionInfo(race.SprintQualifying),
      resultSession: sessionInfo(race.Sprint),
      qualifyingPath: 'sprintqualifying', resultsPath: 'sprint', provisional: true
    });
    officialEvents.push({
      key: String(round), round, sprint: false, name: race.raceName, raceName: race.raceName,
      circuitName: race.Circuit.circuitName, country: race.Circuit.Location.country,
      date: race.date, qualifyingSession: sessionInfo(race.Qualifying), resultSession: sessionInfo(race),
      qualifyingPath: 'qualifying', resultsPath: 'results', provisional: true
    });
  }
  await db.doc('officialSchedule/2027').set({
    season: 2027, events: officialEvents,
    source: 'Manual provisional schedule (Jolpica fallback)', provisional: true,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  console.log(`2027: a Jolpica még nem adott teljes naptárat (${existingCount} futam); a 24 futamos átmeneti naptár és a 10 sprintfutam elmentve.`);
  return { year: 2027, status: 'seeded', races: events.length };
}

async function syncSeason(year) {
  const json = await fetchJson(`${API_BASE}/${year}/races/?limit=100&format=json`);
  const races = json?.MRData?.RaceTable?.Races;
  // 2027-nél a hiányos API-válasz sem írhatja felül a teljes, kézi átmeneti naptárat.
  if (year === 2027 && (!Array.isArray(races) || races.length < 20)) {
    const existing = await db.doc('raceCalendars/2027').get();
    const existingCount = existing.exists && Array.isArray(existing.data()?.events) ? existing.data().events.length : 0;
    return seedManual2027IfNeeded(existingCount);
  }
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
    season: year, events: officialEvents, source: 'Jolpica F1 API', provisional: false, updatedAt: FieldValue.serverTimestamp()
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
if (results.every(item => !['updated', 'seeded'].includes(item.status))) process.exitCode = 1;
