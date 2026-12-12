import { initializeApp, applicationDefault, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const SEASON = Number(process.env.F1_SEASON || 2026);
const ERGAST_BASE = 'https://api.jolpi.ca/ergast/f1';
const ALPHA_BASE = 'https://api.jolpi.ca/f1/alpha';
const credentialJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

if (credentialJson) initializeApp({ credential: cert(JSON.parse(credentialJson)) });
else initializeApp({ credential: applicationDefault() });

const db = getFirestore();
const now = Date.now();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'APEX-F1-Tipp/1.1 (official results sync)' }
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return response.json();
}
const arr = (...values) => values.find(Array.isArray) || [];
const val = (...values) => values.find(v => v !== undefined && v !== null && v !== '');

function alphaItems(json) {
  return arr(json?.results, json?.data?.results, json?.data, json?.Results,
    json?.result?.results, json?.items, json?.data?.items);
}
function getDriver(row) {
  return row?.Driver || row?.driver || row?.sessionEntry?.driver ||
    row?.session_entry?.driver || row?.entry?.driver || row?.competitor?.driver || {};
}
function getPosition(row) {
  return String(val(row?.position, row?.positionNumber, row?.position_number,
    row?.classificationPosition, row?.classification_position, row?.rank, ''));
}
function getDriverId(d) {
  return String(val(d?.driverId, d?.driver_id, d?.id, d?.apiId, d?.api_id, '')).trim();
}
function getDriverName(d) {
  const given = val(d?.givenName, d?.given_name, d?.firstName, d?.first_name, '');
  const family = val(d?.familyName, d?.family_name, d?.lastName, d?.last_name, '');
  return String(val(d?.name, d?.fullName, d?.full_name, `${given} ${family}`.trim(), '')).trim();
}
function componentMap(row) {
  const out = {};
  const components = arr(row?.components, row?.resultComponents, row?.result_components,
    row?.times, row?.qualifyingTimes, row?.qualifying_times);
  for (const c of components) {
    const key = String(val(c?.type, c?.code, c?.name, c?.label, c?.sessionType, c?.session_type, '')).toUpperCase();
    const value = val(c?.value, c?.time, c?.timeString, c?.time_string, c?.result, '');
    if (key && value !== '') out[key] = String(value);
  }
  for (const key of ['Q1','Q2','Q3','SQ1','SQ2','SQ3']) {
    const direct = val(row?.[key], row?.[key.toLowerCase()]);
    if (direct !== undefined) out[key] = String(direct);
  }
  return out;
}
function normalizeAlphaQualifying(json, prefix) {
  const rows = alphaItems(json);
  return rows.map(row => {
    const d = getDriver(row);
    const times = componentMap(row);
    const mapped = {
      position: getPosition(row),
      Driver: {
        driverId: getDriverId(d),
        code: String(val(d?.code, d?.abbreviation, '')).toUpperCase(),
        givenName: String(val(d?.givenName, d?.given_name, d?.firstName, d?.first_name, '')).trim(),
        familyName: String(val(d?.familyName, d?.family_name, d?.lastName, d?.last_name, '')).trim()
      }
    };
    for (const suffix of ['1','2','3']) {
      const t = times[`${prefix}${suffix}`] || times[`${prefix}${suffix}`.toLowerCase()];
      if (t) mapped[`${prefix}${suffix}`] = t;
    }
    // A kevésbé strukturált Alpha-válaszokban a legjobb kör külön mezőként jöhet.
    const best = val(row?.bestTime, row?.best_time, row?.time, row?.resultTime, row?.result_time);
    if (best && !mapped[`${prefix}3`] && !mapped[`${prefix}2`] && !mapped[`${prefix}1`]) {
      mapped[`${prefix}3`] = String(best);
    }
    return mapped;
  }).filter(x => x.position && x.Driver.driverId);
}
let alphaRoundIdsByNumber = null;
async function loadAlphaRoundIds() {
  if (alphaRoundIdsByNumber) return alphaRoundIdsByNumber;

  // A Jolpica /core/rounds végpont NEM támogat year vagy round_number
  // szűrőparamétert. Az előző verzió ezért HTTP 400-at kapott.
  // Az összes oldalt lekérjük, majd helyben szűrünk szezonra és fordulóra.
  const matches = new Map();
  const pageSize = 100;
  for (let offset = 0; offset < 10000; offset += pageSize) {
    const json = await fetchJson(`${ALPHA_BASE}/core/rounds/?limit=${pageSize}&offset=${offset}`);
    const rows = arr(json?.results, json?.data?.results, json?.data, json?.items);
    if (!rows.length) break;

    for (const x of rows) {
      const seasonValue = val(
        x?.season?.year, x?.season?.season, x?.seasonYear, x?.season_year,
        x?.year, typeof x?.season === 'string' ? x.season : undefined
      );
      const roundNumber = Number(val(x?.roundNumber, x?.round_number, x?.round, x?.number));
      const id = val(x?.id, x?.apiId, x?.api_id, x?.roundId, x?.round_id);
      if (Number(seasonValue) === SEASON && Number.isFinite(roundNumber) && id) {
        matches.set(roundNumber, String(id));
      }
    }

    const pagination = json?.pagination || json?.meta || {};
    const total = Number(val(pagination?.count, pagination?.total, json?.count, json?.total, 0));
    if (rows.length < pageSize || (total && offset + rows.length >= total)) break;
    await delay(150);
  }
  alphaRoundIdsByNumber = matches;
  return matches;
}
async function alphaRoundId(round) {
  const ids = await loadAlphaRoundIds();
  const id = ids.get(round);
  if (!id) throw new Error(`Alpha API: nem található round_id a ${SEASON}. szezon ${round}. fordulójához az összes lekért forduló között.`);
  return id;
}
let ergastDriverByName = null;
async function loadErgastDriverMap() {
  if (ergastDriverByName) return ergastDriverByName;
  const json = await fetchJson(`${ERGAST_BASE}/${SEASON}/drivers/?limit=100`);
  const drivers = json.MRData?.DriverTable?.Drivers || [];
  ergastDriverByName = new Map();
  for (const d of drivers) {
    const key = `${d.givenName || ''} ${d.familyName || ''}`.trim().toLowerCase().replace(/\\s+/g, ' ');
    if (key) ergastDriverByName.set(key, d);
  }
  return ergastDriverByName;
}
async function fetchSprintQualifying(round) {
  const id = await alphaRoundId(round);
  const json = await fetchJson(`${ALPHA_BASE}/results/${encodeURIComponent(id)}/SQ/`);
  const rows = normalizeAlphaQualifying(json, 'SQ');
  // Az Alpha API belső driver ID-je eltérhet a tippekben használt Ergast driverId-től.
  // A pilóta teljes neve alapján visszafejtjük az alkalmazás által használt azonosítót.
  const driverMap = await loadErgastDriverMap();
  for (const row of rows) {
    const nameKey = `${row.Driver.givenName || ''} ${row.Driver.familyName || ''}`.trim().toLowerCase().replace(/\\s+/g, ' ');
    const canonical = driverMap.get(nameKey);
    if (canonical) {
      row.Driver.driverId = canonical.driverId;
      row.Driver.code = canonical.code || row.Driver.code;
      row.Driver.givenName = canonical.givenName;
      row.Driver.familyName = canonical.familyName;
    }
  }
  if (!rows.length) throw new Error(`Alpha SQ válasz üres vagy nem felismerhető (round_id=${id}).`);
  if (!rows.some(x => Number(x.position) === 1 && (x.SQ3 || x.SQ2 || x.SQ1))) {
    throw new Error(`Alpha SQ válaszban nincs első helyezett használható SQ köridővel (round_id=${id}).`);
  }
  return rows;
}
function sessionInfo(session) {
  if (!session?.date) return null;
  const time = session.time || '00:00:00Z';
  const iso = `${session.date}T${time.endsWith('Z') || /[+-]\d\d:\d\d$/.test(time) ? time : `${time}Z`}`;
  const timestamp = Date.parse(iso);
  return Number.isFinite(timestamp) ? { date: session.date, time, timestamp } : null;
}
function completeQualifying(rows, sprint) {
  const pole = (rows || []).find(x => Number(x.position) === 1);
  if (!pole?.Driver?.driverId) return false;
  return sprint
    ? Boolean(pole.SQ3 || pole.SQ2 || pole.SQ1)
    : Boolean(pole.Q3 || pole.Q2 || pole.Q1);
}
function completeResults(rows) {
  return Boolean((rows || []).some(x => Number(x.position) === 1 && x.Driver?.driverId));
}

async function main() {
  const calendarSnap = await db.doc(`raceCalendars/${SEASON}`).get();
  const races = calendarSnap.exists ? (calendarSnap.data()?.events || []) : [];
  if (!races.length) throw new Error(`A Firestore raceCalendars/${SEASON} naptár hiányzik.`);

  const events = [];
  for (const race of races) {
    const round = Number(race.round);
    const hasSprint = Boolean(race.Sprint?.date || race.SprintQualifying?.date || race.SprintShootout?.date);
    if (hasSprint) events.push({
      key: `${round}-sprint`, round, sprint: true,
      name: `${race.raceName} – Sprint`, raceName: race.raceName,
      circuitName: race.Circuit?.circuitName || '', country: race.Circuit?.Location?.country || '',
      date: race.Sprint?.date || race.date,
      qualifyingSession: sessionInfo(race.SprintQualifying || race.SprintShootout),
      resultSession: sessionInfo(race.Sprint),
      qualifyingPath: 'ALPHA_SQ', resultsPath: 'sprint'
    });
    events.push({
      key: String(round), round, sprint: false, name: race.raceName, raceName: race.raceName,
      circuitName: race.Circuit?.circuitName || '', country: race.Circuit?.Location?.country || '',
      date: race.date, qualifyingSession: sessionInfo(race.Qualifying),
      resultSession: sessionInfo(race), qualifyingPath: 'qualifying', resultsPath: 'results'
    });
  }

  await db.doc(`officialSchedule/${SEASON}`).set({
    season: SEASON, events, source: 'Jolpica API', updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  let fetched = 0, alreadyComplete = 0, pending = 0, failed = 0;
  const report = [];
  for (const event of events) {
    const ref = db.doc(`officialResults/${event.key}`);
    const snap = await ref.get();
    const saved = snap.exists ? snap.data() : {};
    const patch = {
      season: SEASON, eventKey: event.key, round: event.round, sprint: event.sprint,
      name: event.name, updatedAt: FieldValue.serverTimestamp()
    };
    let changed = false;
    for (const kind of ['qualifying', 'results']) {
      const session = kind === 'qualifying' ? event.qualifyingSession : event.resultSession;
      const complete = kind === 'qualifying'
        ? completeQualifying(saved.qualifying, event.sprint)
        : completeResults(saved.results);
      if (complete) { alreadyComplete++; continue; }
      if (!session || now < session.timestamp + 60 * 60 * 1000) {
        pending++;
        report.push(`${event.name} / ${kind}: még nem esedékes`);
        continue;
      }
      try {
        let rows;
        if (kind === 'qualifying' && event.sprint) {
          rows = await fetchSprintQualifying(event.round);
        } else {
          const endpoint = kind === 'qualifying' ? 'qualifying' : event.resultsPath;
          const json = await fetchJson(`${ERGAST_BASE}/${SEASON}/${event.round}/${endpoint}/?limit=100`);
          const raceData = json.MRData?.RaceTable?.Races?.[0] || {};
          rows = kind === 'qualifying' ? (raceData.QualifyingResults || []) : (raceData.Results || raceData.SprintResults || []);
        }
        const ok = kind === 'qualifying'
          ? completeQualifying(rows, event.sprint)
          : completeResults(rows);
        if (!ok) throw new Error('Az API válasza nem tartalmaz teljes első helyezetti eredményt.');
        patch[kind] = rows;
        patch[`${kind}FetchedAt`] = FieldValue.serverTimestamp();
        patch[`${kind}Source`] = kind === 'qualifying' && event.sprint ? 'Jolpica Alpha SQ' : 'Jolpica Ergast-compatible';
        changed = true; fetched++;
        report.push(`${event.name} / ${kind}: OK (${rows.length} sor)`);
        console.log(`OK ${event.name} / ${kind}: ${rows.length} rekord`);
      } catch (error) {
        patch[`${kind}LastAttemptAt`] = FieldValue.serverTimestamp();
        patch[`${kind}LastError`] = String(error.message || error).slice(0, 500);
        changed = true; failed++;
        report.push(`${event.name} / ${kind}: HIBA – ${error.message}`);
        console.error(`HIBA ${event.name} / ${kind}: ${error.message}`);
        if (/429|5\d\d/.test(error.message)) await delay(5000);
      }
      await delay(1200);
    }
    if (changed) await ref.set(patch, { merge: true });
  }
  const summary = { season: SEASON, events: events.length, fetched, alreadyComplete, pending, failed, report };
  console.log('APEX_SYNC_SUMMARY=' + JSON.stringify(summary));
  if (failed) process.exitCode = 2;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
