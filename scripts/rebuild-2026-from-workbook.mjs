import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, '../data/apex-2026-workbook-import.json');
const OUT_DIR = path.join(process.cwd(), 'apex-2026-migration-artifacts');
const MODE = String(process.env.MIGRATION_MODE || 'dry-run').toLowerCase();
const CONFIRM = process.env.MIGRATION_CONFIRM || '';
const SEASON = 2026;
const PROJECT_ID = 'f1-tipp-2027-teszt';
const COMMON_GROUP_ID = 'apex-2026-barati-tippverseny';
const COMMON_GROUP_NAME = 'APEX 2026 – Baráti Tippverseny';
const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
let db, auth, FieldValue;

const aliases = {
  'ausztralia':['australian grand prix'],'kina':['chinese grand prix'],'japan':['japanese grand prix'],
  'miami':['miami grand prix'],'kanada':['canadian grand prix'],'monaco':['monaco grand prix'],
  'barcelona':['barcelona','catalunya'],'ausztria':['austrian grand prix'],'silverstone':['british grand prix','silverstone'],
  'belgium':['belgian grand prix'],'hungaroring':['hungarian grand prix','hungaroring'],'hollandia':['dutch grand prix','netherlands grand prix'],
  'olaszorszag':['italian grand prix'],'madrid':['madrid','madring'],'baku':['azerbaijan grand prix','baku'],
  'malaj bahrein':['bahrain grand prix in malaysia','bahrain malaysia'],'szingapur':['singapore grand prix'],
  'austin':['united states grand prix','austin'],'mexiko':['mexico city grand prix'],'brazilia':['sao paulo grand prix','são paulo grand prix'],
  'katar':['qatar grand prix'],'abu dhabi':['abu dhabi grand prix']
};
const driverAliases = {
  'max':'verstappen','max verstappen':'verstappen','verstappen':'verstappen','verstappan':'verstappen',
  'kimi':'antonelli','kimi antonelli':'antonelli','andrea kimi antonelli':'antonelli','antonelli':'antonelli',
  'lewis':'hamilton','lewis hamilton':'hamilton','hamilton':'hamilton','charles':'leclerc','charles leclerc':'leclerc','lexlerc':'leclerc','leclerc':'leclerc',
  'george':'russell','george russell':'russell','russel':'russell','russell':'russell','lando':'norris','lando norris':'norris','norris':'norris',
  'oscar':'piastri','oscar piastri':'piastri','piastri':'piastri','fernando':'alonso','fernando alonso':'alonso','alonso':'alonso',
  'carlos':'sainz','carlos sainz':'sainz','sainz':'sainz','pierre':'gasly','pierre gasly':'gasly','gasly':'gasly',
  'lance':'stroll','lance stroll':'stroll','stroll':'stroll','valtteri':'bottas','valtteri bottas':'bottas','bottas':'bottas',
  'alex':'albon','alex albon':'albon','albon':'albon','nico':'hulkenberg','nico hulkenberg':'hulkenberg','hulkenberg':'hulkenberg',
  'esteban':'ocon','esteban ocon':'ocon','ocon':'ocon','oliver':'bearman','ollie':'bearman','oliver bearman':'bearman','bearman':'bearman',
  'liam lawson':'lawson','lawson':'lawson','isack hadjar':'hadjar','hadjar':'hadjar'
};
const norm = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  .replace(/\b(grand prix|nagydij|sprint|gp|f1)\b/g,' ').replace(/[^a-z0-9]+/g,' ').trim().replace(/\s+/g,' ');
const emailKey = email => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
function driverId(value) { if (value == null || !String(value).trim()) return ''; const key=norm(value); if(!driverAliases[key]) throw new Error(`Ismeretlen pilótanév az Excelben: "${value}".`); return driverAliases[key]; }
function normalizeTime(value) {
  if(value==null || !String(value).trim() || /^nem\s*tippelt/i.test(String(value).trim()) || /^na$/i.test(String(value).trim())) return '';
  let s=String(value).trim().replace(/,/g,'.').replace(/;+/g,':').replace(/\.$/,'').replace(/\s/g,'');
  let m=s.match(/^(\d{1,2})[:.]([0-5]?\d)[:.]([0-9]{3})$/);
  if(m) return `${Number(m[1])}:${String(Number(m[2])).padStart(2,'0')}.${m[3]}`;
  m=s.match(/^(\d{1,2}):(\d{2})\.(\d{3})$/); if(m) return `${Number(m[1])}:${m[2]}.${m[3]}`;
  throw new Error(`Nem értelmezhető pole-idő az Excelben: "${value}".`);
}
function serial(value) { if(value==null)return value; if(typeof value.toDate==='function')return value.toDate().toISOString(); if(Array.isArray(value))return value.map(serial); if(typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,serial(v)])); return value; }
async function readCollection(ref) { const snap=await ref.get(); return snap.docs.map(d=>({id:d.id,data:serial(d.data())})); }
async function commitWrites(items) { for(let i=0;i<items.length;i+=400){const batch=db.batch(); for(const item of items.slice(i,i+400)){ if(item.delete) batch.delete(item.ref); else batch.set(item.ref,item.data,{merge:item.merge === true}); } await batch.commit();} }
function pickScheduleEvent(events, source) {
  const label=norm(source.label).replace(/\s+\d{1,2}\s+\d{1,2}$/,'').trim(); const hints=aliases[label];
  if(!hints) throw new Error(`Nincs eseménynév-illesztési szabály: ${source.label}`);
  const candidates=events.filter(e=>Boolean(e.sprint)===(source.eventType==='sprint'));
  const hits=candidates.filter(e=>{const fields=[e.raceName,e.name,e.circuitName,e.country].map(norm); return hints.some(h=>{const nh=norm(h);return fields.some(f=>f.includes(nh)) || (nh==='bahrain malaysia' && fields.join(' ').includes('malaysia'));});});
  if(hits.length!==1) throw new Error(`${source.label}: ${hits.length?'több lehetséges':'nem található'} naptáresemény (${hits.map(x=>x.key).join(', ')})`);
  return hits[0];
}
function is2026Tip(doc, eventKeys) {
  const d = doc.data() || {};
  if (Number(d.season ?? d.year) === SEASON) return true;
  if (eventKeys.has(String(d.raceId ?? ''))) return true;
  if (eventKeys.has(String(doc.id))) return true;
  const suffix = String(doc.id).split('_').slice(1).join('_');
  return eventKeys.has(suffix);
}
function validateSource(){
  if(data.season!==SEASON || data.players.length!==3 || data.seasonQuestions.length!==7) throw new Error('A 2026-os forrás szerkezete nem megfelelő.');
  const totals=Object.fromEntries(data.players.map(p=>[p.key,0]));
  for(const event of data.events){const label=norm(event.label).replace(/\s+\d{1,2}\s+\d{1,2}$/,'').trim(); if(!aliases[label])throw new Error(`Nincs esemény-hozzárendelési szabály: ${event.label}`); for(const player of data.players){const entry=event.players[player.key];if(!entry)continue;if(entry.tip.poleTime)normalizeTime(entry.tip.poleTime);if(entry.tip.poleDriver)driverId(entry.tip.poleDriver);if(entry.tip.winnerDriver)driverId(entry.tip.winnerDriver);if(event.hasCompleteActual)totals[player.key]+=Object.values(entry.workbookPoints||{}).reduce((a,b)=>a+Number(b||0),0);}}
  for(const player of data.players){const season=data.seasonQuestions.reduce((s,q)=>s+Number(q.players[player.key]?.workbookPoints||0),0);const expected=data.workbookSummary[player.key];if(Math.abs(totals[player.key]-Number(expected.eventPoints))>.001||Math.abs(season-Number(expected.seasonBonusPoints))>.001)throw new Error(`${player.name}: az Excel részösszege nem egyezik az importforrással.`);}
  return {season:SEASON,players:data.players.length,events:data.events.length,seasonQuestions:data.seasonQuestions.length,workbookSummary:data.workbookSummary,eventsMissingActuals:data.events.filter(e=>!e.hasCompleteActual).map(e=>e.label)};
}
async function main(){
  if(!['validate','dry-run','apply'].includes(MODE))throw new Error('MIGRATION_MODE: validate, dry-run vagy apply lehet.');
  const validation=validateSource(); if(MODE==='validate'){console.log(JSON.stringify(validation,null,2));return;}
  if(MODE==='apply'&&CONFIRM!=='REBUILD-2026')throw new Error('Éles futtatáshoz MIGRATION_CONFIRM=REBUILD-2026 szükséges.');
  const appSdk=await import('firebase-admin/app'), authSdk=await import('firebase-admin/auth'), fsdk=await import('firebase-admin/firestore');
  const {initializeApp,cert}=appSdk; const {getAuth}=authSdk; const {getFirestore,FieldValue}=fsdk;
  if(!process.env.FIREBASE_SERVICE_ACCOUNT_JSON)throw new Error('Hiányzik a FIREBASE_SERVICE_ACCOUNT_JSON GitHub Secret.');
  initializeApp({credential:cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)),projectId:PROJECT_ID}); db=getFirestore(); auth=getAuth();
  fs.mkdirSync(OUT_DIR,{recursive:true});
  const scheduleSnap=await db.doc(`officialSchedule/${SEASON}`).get(); if(!scheduleSnap.exists)throw new Error('Hiányzik az officialSchedule/2026.');
  const schedule=scheduleSnap.data()?.events||[]; if(!schedule.length)throw new Error('Az officialSchedule/2026 üres.');
  const resolvedPlayers=[];
  for(const p of data.players){let user=null;try{user=await auth.getUserByEmail(p.email);}catch(e){if(e.code!=='auth/user-not-found')throw e;}
    const uid=user?.uid||p.placeholderUid; const profile=user?(await db.doc(`users/${uid}`).get()).data()||{}:{};
    resolvedPlayers.push({...p,uid,isPending:!user,displayName:profile.username||profile.displayName||p.name,team:profile.team||'ferrari',emailVerified:Boolean(user?.emailVerified)});
  }
  if(new Set(resolvedPlayers.map(p=>p.uid)).size!==3)throw new Error('A játékosazonosítók nem egyediek.');
  const resolvedEvents=data.events.map(source=>({source,target:pickScheduleEvent(schedule,source)}));
  const eventKeys=new Set(resolvedEvents.map(x=>String(x.target.key)));
  const usersSnap=await db.collection('users').get(); const groupSnap=await db.collection('groups').get();
  const backup={createdAt:new Date().toISOString(),projectId:PROJECT_ID,season:SEASON,users:[],groups:[],leaderboard:await readCollection(db.collection('leaderboard')),eventScores:await readCollection(db.collection('eventScores')),bonusScores:await readCollection(db.collection('bonusScores')),pendingImports:await readCollection(db.collection('pending2026Imports'))};
  const deletes=[];
  for(const userDoc of usersSnap.docs){const tips=await userDoc.ref.collection('tips').get();const scores=await userDoc.ref.collection('scores').get();const seasonPred=await userDoc.ref.collection('seasonPredictions').get();backup.users.push({uid:userDoc.id,profile:serial(userDoc.data()),tips:tips.docs.map(d=>({id:d.id,data:serial(d.data())})),scores:scores.docs.map(d=>({id:d.id,data:serial(d.data())})),seasonPredictions:seasonPred.docs.map(d=>({id:d.id,data:serial(d.data())}))});
    deletes.push(...tips.docs.filter(d=>is2026Tip(d,eventKeys)).map(d=>({ref:d.ref,delete:true}))); deletes.push(...scores.docs.filter(d=>Number(d.data()?.year??d.data()?.season)===2026 || String(d.id)==='season-bonus-2026').map(d=>({ref:d.ref,delete:true}))); deletes.push(...seasonPred.docs.filter(d=>String(d.id)==='2026'||Number(d.data()?.season)===2026).map(d=>({ref:d.ref,delete:true})));}
  const groupMemberships=[];
  for(const groupDoc of groupSnap.docs){const tips=await groupDoc.ref.collection('tips').get();const members=await groupDoc.ref.collection('members').get();backup.groups.push({groupId:groupDoc.id,tips:tips.docs.map(d=>({id:d.id,data:serial(d.data())})),members:members.docs.map(d=>({id:d.id,data:serial(d.data())}))});deletes.push(...tips.docs.filter(d=>is2026Tip(d,eventKeys)).map(d=>({ref:d.ref,delete:true})));groupMemberships.push({groupId:groupDoc.id,memberUids:new Set(members.docs.map(d=>d.id))});}
  const playerUids=new Set(resolvedPlayers.map(p=>p.uid));
  const oldEvent=await db.collection('eventScores').get(); deletes.push(...oldEvent.docs.filter(d=>Number(d.data()?.year??d.data()?.season)===2026 || eventKeys.has(String(d.data()?.raceId ?? '')) || [...playerUids].some(uid=>d.id.startsWith(`${uid}_`))).map(d=>({ref:d.ref,delete:true})));
  const oldBonus=await db.collection('bonusScores').get(); deletes.push(...oldBonus.docs.filter(d=>Number(d.data()?.season)===2026 || [...playerUids].some(uid=>d.id===`${uid}_2026`)).map(d=>({ref:d.ref,delete:true})));
  const oldRoster=await db.collection('leaderboard').get(); deletes.push(...oldRoster.docs.filter(d=>Number(d.data()?.season)===2026 || playerUids.has(d.id)).map(d=>({ref:d.ref,delete:true})));
  for(const p of resolvedPlayers){const old=await db.doc(`pending2026Imports/${emailKey(p.email)}`).get();if(old.exists)deletes.push({ref:old.ref,delete:true});}
  const prepared=[];
  for(const {source,target} of resolvedEvents){for(const player of resolvedPlayers){const entry=source.players[player.key];if(!entry)continue;const tip={raceId:String(target.key),raceName:source.label,eventType:source.eventType,poleTime:normalizeTime(entry.tip.poleTime),poleDriver:driverId(entry.tip.poleDriver),winnerDriver:driverId(entry.tip.winnerDriver),importedFrom:data.sourceWorkbook,season:SEASON,updatedAt:FieldValue.serverTimestamp()};if(!tip.poleTime&&!tip.poleDriver&&!tip.winnerDriver)continue;let score=null;if(source.hasCompleteActual){const raw=entry.workbookPoints||{};const timePoints=Number(raw.timePoints||0),polePoints=Number(raw.polePoints||0),rawWinner=Number(raw.winnerPoints||0);const bonus=rawWinner>=3&&timePoints===1&&polePoints===1?1:0;const winnerPoints=rawWinner-bonus;const total=timePoints+polePoints+winnerPoints+bonus;score={uid:player.uid,username:player.displayName,season:SEASON,year:SEASON,raceId:String(target.key),raceName:source.label,eventType:source.eventType,polePoints,timePoints,winnerPoints,bonus,total,points:total,source:'workbook-2026'};}prepared.push({player,target,source,tip,score});}}
  const seasonPrepared=resolvedPlayers.map(player=>{const answers={};let points=0;for(const q of data.seasonQuestions){const a=q.players[player.key];const earned=Number(a.workbookPoints||0);answers[q.key]={question:q.label,prediction:a.prediction??'',actual:q.actual??'',points:earned};points+=earned;}return {player,answers,points};});
  const importCounts={tips:prepared.length,scoredEvents:prepared.filter(x=>x.score).length,missingActualEvents:resolvedEvents.filter(x=>!x.source.hasCompleteActual).map(x=>x.source.label),seasonBonusRecords:seasonPrepared.length,pendingPlayers:resolvedPlayers.filter(p=>p.isPending).map(p=>p.name),registeredPlayers:resolvedPlayers.filter(p=>!p.isPending).map(p=>p.name)};
  const report={mode:MODE,projectId:PROJECT_ID,validation,players:resolvedPlayers.map(p=>({name:p.name,email:p.email,uid:p.uid,pendingRegistration:p.isPending})),currentCounts:{users:backup.users.length,personalTips:backup.users.reduce((n,u)=>n+u.tips.length,0),groupTips:backup.groups.reduce((n,g)=>n+g.tips.length,0),eventScores:deletes.filter(x=>x.ref.parent.id==='eventScores').length,bonusScores:deletes.filter(x=>x.ref.parent.id==='bonusScores').length,leaderboard2026:deletes.filter(x=>x.ref.parent.id==='leaderboard').length},importCounts,commonGroup:{id:COMMON_GROUP_ID,name:COMMON_GROUP_NAME,members:resolvedPlayers.map(p=>({name:p.name,uid:p.uid,pendingRegistration:p.isPending}))},workbookSummaryIsProvisional:true,workbookSummary:data.workbookSummary,mappedEvents:resolvedEvents.map(x=>({excel:x.source.label,raceId:x.target.key,officialName:x.target.raceName,eventType:x.source.eventType,actualAvailable:x.source.hasCompleteActual}))};
  fs.writeFileSync(path.join(OUT_DIR,'firestore-backup-before-rebuild.json'),JSON.stringify(backup,null,2));fs.writeFileSync(path.join(OUT_DIR,'migration-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
  if(MODE==='dry-run'){console.log('DRY-RUN: nem történt Firestore-módosítás.');return;}
  // Wipe only the falsified tip copies and 2026 scoring surfaces; retain profiles, Auth users, groups and memberships.
  await commitWrites(deletes);
  const writes=[];
  for(const {player,target,source,tip,score} of prepared){writes.push({ref:db.doc(`users/${player.uid}/tips/${target.key}`),data:tip});if(score){writes.push({ref:db.doc(`users/${player.uid}/scores/${target.key}`),data:score});writes.push({ref:db.doc(`eventScores/${player.uid}_${target.key}`),data:score});}
    for(const group of groupMemberships.filter(g=>g.memberUids.has(player.uid))){writes.push({ref:db.doc(`groups/${group.groupId}/tips/${player.uid}_${target.key}`),data:{...tip,uid:player.uid,username:player.displayName,groupId:group.groupId}});}}
  for(const {player,answers,points} of seasonPrepared){const score={uid:player.uid,username:player.displayName,season:SEASON,year:SEASON,points,total:points,bonus:points,eventType:'bonus',raceId:'season-bonus',raceName:'Év eleji tippverseny',answers,source:'workbook-2026'};writes.push({ref:db.doc(`users/${player.uid}/scores/season-bonus-2026`),data:score});writes.push({ref:db.doc(`users/${player.uid}/seasonPredictions/2026`),data:{uid:player.uid,season:SEASON,answers,points,source:'workbook-2026'}});writes.push({ref:db.doc(`bonusScores/${player.uid}_2026`),data:{uid:player.uid,username:player.displayName,season:SEASON,points,type:'season-predictions',source:'workbook-2026'}});}
  for(const p of resolvedPlayers){writes.push({ref:db.doc(`leaderboard/${p.uid}`),data:{username:p.displayName,displayName:p.displayName,team:p.team,season:SEASON,pendingRegistration:p.isPending,importSource:'workbook-2026',updatedAt:FieldValue.serverTimestamp()}});if(p.isPending){writes.push({ref:db.doc(`users/${p.uid}`),data:{username:p.displayName,displayName:p.displayName,team:p.team,legacyImport:true,season:SEASON}});writes.push({ref:db.doc(`pending2026Imports/${emailKey(p.email)}`),data:{email:p.email.toLowerCase(),playerName:p.name,playerKey:p.key,placeholderUid:p.uid,season:SEASON,status:'pending',createdAt:FieldValue.serverTimestamp()}});}else{writes.push({ref:db.doc(`users/${p.uid}`),data:{email:p.email,username:p.displayName,updatedAt:FieldValue.serverTimestamp()}});}}
  // Egyetlen közös, 2026-os baráti csoport mindhárom játékossal; a pending UID-ket a claim function később átvezeti.
  const existingCommonGroup = await db.doc(`groups/${COMMON_GROUP_ID}`).get();
  const inviteCode = existingCommonGroup.exists ? existingCommonGroup.data().inviteCode : crypto.randomBytes(4).toString('hex').toUpperCase();
  const adminPlayer = resolvedPlayers.find(p=>p.key==='aron') || resolvedPlayers[0];
  writes.push({ref:db.doc(`groups/${COMMON_GROUP_ID}`),data:{name:COMMON_GROUP_NAME,season:SEASON,status:'active',createdBy:adminPlayer.uid,createdByName:adminPlayer.displayName,inviteCode,createdAt:existingCommonGroup.exists?(existingCommonGroup.data().createdAt || FieldValue.serverTimestamp()):FieldValue.serverTimestamp()},merge:true});
  for(const p of resolvedPlayers){writes.push({ref:db.doc(`groups/${COMMON_GROUP_ID}/members/${p.uid}`),data:{uid:p.uid,username:p.displayName,email:p.email,role:p.key==='aron'?'admin':'member',joinedAt:FieldValue.serverTimestamp()}});}
  for(const {player,target,tip} of prepared){writes.push({ref:db.doc(`groups/${COMMON_GROUP_ID}/tips/${player.uid}_${target.key}`),data:{...tip,uid:player.uid,username:player.displayName,groupId:COMMON_GROUP_ID}});}
  await commitWrites(writes);
  console.log(`IMPORT KÉSZ: ${writes.length} dokumentumírás. A függőben lévő regisztrációk később biztonságosan összekapcsolhatók.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
