import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { CIRCUIT_SEED } from './circuit-seed-data.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, query, where } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
const ADMIN_EMAIL='vargaaron1994@gmail.com';
const firebaseConfig={apiKey:'AIzaSyC-QBlvnLLWjajTbu02zINRYT-b-mnKH-I',authDomain:'f1-tipp-2027-teszt.firebaseapp.com',projectId:'f1-tipp-2027-teszt',storageBucket:'f1-tipp-2027-teszt.firebasestorage.app',messagingSenderId:'933738803255',appId:'1:933738803255:web:2435d9402387acee300fb2'};
const app=initializeApp(firebaseConfig),auth=getAuth(app),db=getFirestore(app),provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
const $=id=>document.getElementById(id);let user=null,players=[],groups=[],selectedGroup=null,events=[],selectedEvent=null,importData=null;
const NANDI_IMPORT_UID='pre_Nd7Kp4mQx9Vt2Lc8Hs6R';
const NANDI_IMPORT_EMAIL='nandorszabo01@gmail.com';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function msg(id,s,kind=''){const el=$(id);if(el){el.textContent=s;el.className='status '+kind;}}
function admin(u){return !!u&&u.emailVerified&&String(u.email||'').toLowerCase()===ADMIN_EMAIL;}
function show(yes){$('loginPanel').classList.toggle('hidden',yes);$('adminPanel').classList.toggle('hidden',!yes);$('account').classList.toggle('hidden',!yes);}

async function deleteDocsInChunks(refs){
  const unique=[...new Map(refs.map(r=>[r.path,r])).values()];
  for(let i=0;i<unique.length;i+=400){
    const batch=writeBatch(db);
    unique.slice(i,i+400).forEach(r=>batch.delete(r));
    await batch.commit();
  }
  return unique.length;
}
async function deleteCollectionDocs(ref){
  const snap=await getDocs(ref);
  await deleteDocsInChunks(snap.docs.map(d=>d.ref));
  return snap.size;
}
async function deleteGroupCascade(groupId){
  const groupRef=doc(db,'groups',groupId);
  const before=await getDoc(groupRef);
  if(!before.exists())return {alreadyMissing:true,members:0,tips:0};
  // Az alkalmazás jelenlegi adatmodelljében a groups alkollekciói: members és tips.
  const [members,tips]=await Promise.all([
    getDocs(collection(db,'groups',groupId,'members')),
    getDocs(collection(db,'groups',groupId,'tips'))
  ]);
  await deleteDocsInChunks([...members.docs.map(d=>d.ref),...tips.docs.map(d=>d.ref)]);
  await deleteDoc(groupRef);
  const [after,memberCheck,tipCheck]=await Promise.all([
    getDoc(groupRef),
    getDocs(collection(db,'groups',groupId,'members')),
    getDocs(collection(db,'groups',groupId,'tips'))
  ]);
  if(after.exists()||!memberCheck.empty||!tipCheck.empty){
    throw Error('A törlés utáni ellenőrzés sikertelen. A csoport vagy valamelyik ismert alkollekciója még létezik.');
  }
  return {deleted:true,members:members.size,tips:tips.size};
}
async function deletePlayerData(uid){
  if(uid===user.uid)throw Error('A saját adminfiókodat nem törölheted innen.');
  const groupsSnap=await getDocs(collection(db,'groups'));
  let removedMemberships=0,removedGroupTips=0;
  const groupRefs=[];
  for(const g of groupsSnap.docs){
    const memberRef=doc(db,'groups',g.id,'members',uid);
    const [memberSnap,tipsSnap]=await Promise.all([
      getDoc(memberRef),
      getDocs(query(collection(db,'groups',g.id,'tips'),where('uid','==',uid)))
    ]);
    if(memberSnap.exists()){groupRefs.push(memberRef);removedMemberships++;}
    groupRefs.push(...tipsSnap.docs.map(d=>d.ref));
    removedGroupTips+=tipsSnap.size;
  }
  await deleteDocsInChunks(groupRefs);
  const userRef=doc(db,'users',uid);
  const [personalTips,personalScores,seasonPredictions,eventScores,bonusScores]=await Promise.all([
    getDocs(collection(db,'users',uid,'tips')),
    getDocs(collection(db,'users',uid,'scores')),
    getDocs(collection(db,'users',uid,'seasonPredictions')),
    getDocs(query(collection(db,'eventScores'),where('uid','==',uid))),
    getDocs(query(collection(db,'bonusScores'),where('uid','==',uid)))
  ]);
  const nestedRefs=[...personalTips.docs,...personalScores.docs,...seasonPredictions.docs].map(d=>d.ref);
  await deleteDocsInChunks(nestedRefs);
  const rankRef=doc(db,'leaderboard',uid);
  const profileSnap=await getDoc(userRef);
  const rankSnap=await getDoc(rankRef);
  const otherRefs=[...eventScores.docs.map(d=>d.ref),...bonusScores.docs.map(d=>d.ref)];
  if(profileSnap.exists())otherRefs.push(userRef);
  if(rankSnap.exists())otherRefs.push(rankRef);
  await deleteDocsInChunks(otherRefs);
  const [profileAfter,rankAfter,tipAfter,scoreAfter,seasonAfter]=await Promise.all([
    getDoc(userRef),getDoc(rankRef),
    getDocs(collection(db,'users',uid,'tips')),
    getDocs(collection(db,'users',uid,'scores')),
    getDocs(collection(db,'users',uid,'seasonPredictions'))
  ]);
  if(profileAfter.exists()||rankAfter.exists()||!tipAfter.empty||!scoreAfter.empty||!seasonAfter.empty){
    throw Error('A törlés utáni ellenőrzés sikertelen: maradt játékoshoz tartozó Firestore-adat.');
  }
  return {deleted:true,removedMemberships,removedGroupTips,personalTips:personalTips.size,personalScores:personalScores.size,eventScores:eventScores.size,bonusScores:bonusScores.size,authDeleted:false};
}
async function deleteEventScores(eventKey){
  // Remove public score rows for the selected event and private per-user score rows.
  const [publicByRace,publicByEvent,bonusByRace,bonusByEvent,roster]=await Promise.all([
    getDocs(query(collection(db,'eventScores'),where('raceId','==',eventKey))),
    getDocs(query(collection(db,'eventScores'),where('eventKey','==',eventKey))),
    getDocs(query(collection(db,'bonusScores'),where('raceId','==',eventKey))),
    getDocs(query(collection(db,'bonusScores'),where('eventKey','==',eventKey))),
    getDocs(collection(db,'leaderboard'))
  ]);
  const refs=new Map();[...publicByRace.docs,...publicByEvent.docs,...bonusByRace.docs,...bonusByEvent.docs].forEach(d=>refs.set(d.ref.path,d.ref));
  await deleteDocsInChunks([...refs.values()]);
  for(const p of roster.docs){const r=doc(db,'users',p.id,'scores',eventKey);const s=await getDoc(r);if(s.exists())await deleteDoc(r);}
}

function parseTime(v){const m=String(v||'').trim().match(/^(\d+):(\d{2})\.(\d{3})$/);return m&&+m[2]<60?(+m[1]*60 + +m[2])*1000 + +m[3]:null;}
function driver(id,name){const p=name.trim().split(/\s+/),familyName=p.pop(),givenName=p.join(' ');return{driverId:id.trim(),code:id.trim().slice(0,3).toUpperCase(),givenName,familyName};}
$('loginButton').onclick=async()=>{try{const r=await signInWithPopup(auth,provider);if(!admin(r.user)){msg('loginStatus',`Hozzáférés megtagadva. Csak ${ADMIN_EMAIL} használhatja.`,'warn');await signOut(auth);}}catch(e){msg('loginStatus','Belépési hiba: '+e.message,'warn');}};
$('logoutButton').onclick=()=>signOut(auth);
onAuthStateChanged(auth,async u=>{user=u;if(!u){show(false);msg('loginStatus','Bejelentkezés szükséges.');return;}if(!admin(u)){show(false);msg('loginStatus',`Hozzáférés megtagadva. Csak ${ADMIN_EMAIL} használhatja.`,'warn');return;}show(true);$('accountEmail').textContent=u.email;try{await Promise.all([loadOverview(),loadPlayers(),loadGroups(),loadEvents(),loadBanners(),loadCircuits()]);}catch(e){console.error(e);msg('overviewStatus','Betöltési hiba: '+e.message,'warn');}});
async function importHelmetCatalog(){
  const status='helmetCatalogStatus';
  if(!admin(user)){msg(status,'Hozzáférés megtagadva. Admin belépés szükséges.','warn');return;}
  const button=$('importHelmetCatalog');if(button)button.disabled=true;
  try{
    msg(status,'A 22 sisakadat betöltése…');
    const response=await fetch('./data/helmet-catalog-2026.json',{cache:'no-store'});
    if(!response.ok)throw Error('A JSON-fájl nem tölthető be (HTTP '+response.status+').');
    const entries=await response.json();
    if(!Array.isArray(entries)||entries.length!==22)throw Error('A katalógus nem pontosan 22 rekordot tartalmaz.');
    const ids=new Set();
    for(const item of entries){if(!item.id||!item.name||String(item.year)!=='2026'||!item.imageUrl)throw Error('Hiányos rekord: '+(item.id||'ismeretlen'));if(ids.has(item.id))throw Error('Duplikált dokumentumazonosító: '+item.id);ids.add(item.id);}
    const batch=writeBatch(db);
    entries.forEach(({id,...data})=>batch.set(doc(db,'helmetCatalog',id),{id,...data,updatedAt:serverTimestamp()},{merge:true}));
    await batch.commit();
    msg(status,'Sikeres import: '+entries.length+' sisakdokumentum bekerült a helmetCatalog kollekcióba.','ok');
  }catch(error){console.error('Sisakkatalógus-import hiba:',error);msg(status,'Importálási hiba: '+(error?.message||error),'warn');}
  finally{if(button)button.disabled=false;}
}
async function checkHelmetCatalog(){
  const status='helmetCatalogStatus';
  if(!admin(user)){msg(status,'Hozzáférés megtagadva. Admin belépés szükséges.','warn');return;}
  const button=$('checkHelmetCatalog');if(button)button.disabled=true;
  try{const snap=await getDocs(collection(db,'helmetCatalog'));const current=snap.docs.filter(d=>String(d.data().year)==='2026');msg(status,'Firestore ellenőrzés: '+current.length+' darab 2026-os sisakdokumentum található a helmetCatalog kollekcióban.','ok');}
  catch(error){msg(status,'Ellenőrzési hiba: '+(error?.message||error),'warn');}
  finally{if(button)button.disabled=false;}
}
$('importHelmetCatalog')?.addEventListener('click',importHelmetCatalog);
$('checkHelmetCatalog')?.addEventListener('click',checkHelmetCatalog);
$('nav').addEventListener('click',e=>{const b=e.target.closest('button[data-tab]');if(!b)return;document.querySelectorAll('#nav button').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x.id==='tab-'+b.dataset.tab));});
async function loadOverview(){const [p,g,e26,e27]=await Promise.all([getDocs(collection(db,'leaderboard')),getDocs(collection(db,'groups')),getDoc(doc(db,'officialSchedule','2026')),getDoc(doc(db,'officialSchedule','2027'))]);$('countPlayers').textContent=p.size;$('countGroups').textContent=g.size;$('countEvents').textContent=e27.exists()?(e27.data().events||[]).length:0;$('countEvents26').textContent=e26.exists()?(e26.data().events||[]).length:0;msg('overviewStatus','Az adatok sikeresen betöltődtek.');}
async function loadPlayers(){
  // Spark csomagban a böngésző nem kérdezheti le az összes Firebase Auth-fiókot.
  // Csak a tényleges Firestore-profil és ranglistarekord kerül összevonásra.
  const [rankSnap,profileSnap]=await Promise.all([
    getDocs(collection(db,'leaderboard')),
    getDocs(collection(db,'users'))
  ]);
  const profiles=new Map(profileSnap.docs.map(d=>[d.id,d.data()]));
  const allIds=new Set([...rankSnap.docs.map(d=>d.id),...profileSnap.docs.map(d=>d.id)]);
  players=[...allIds].map(uid=>{
    const rankDoc=rankSnap.docs.find(d=>d.id===uid),profile=profiles.get(uid)||null,rank=rankDoc?.data()||{};
    return {uid,...rank,...(profile||{}),profileExists:!!profile,leaderboardExists:!!rankDoc,email:profile?.email||rank.email||''};
  });
  msg('authUsersStatus','Spark-kompatibilis mód: az e-mail a Firestore privát profilból származik. Más felhasználók Authentication-fiókjának létezése és utolsó belépése innen nem ellenőrizhető.','warn');
  renderPlayers();
}
function renderPlayers(){
  const q=($('playerSearch').value||'').toLowerCase();
  $('playersBody').innerHTML=players.filter(p=>[p.username,p.displayName,p.email,p.uid,p.team].some(v=>String(v||'').toLowerCase().includes(q))).map(p=>{
    const profileStatus=p.profileExists?(p.leaderboardExists?'Profil + ranglista':'Profil, nincs ranglistán'):(p.leaderboardExists?'Csak ranglistás rekord':'Ismeretlen');
    const authStatus='Nem ellenőrizhető Spark csomagból';
    return `<tr><td>${esc(p.username||p.displayName||'Névtelen')}</td><td>${esc(p.email||'Nincs e-mail a profilban')}</td><td>${esc(p.team||'—')}</td><td><span class="pill">${esc(profileStatus)}</span></td><td><span class="pill">${esc(authStatus)}</span></td><td>—</td><td><span class="hint">${esc(p.uid)}</span></td><td><div class="actions"><button class="secondary" data-edit-player="${esc(p.uid)}">Szerkeszt</button><button class="danger" data-delete-player="${esc(p.uid)}">Törlés</button></div></td></tr>`;
  }).join('')||'<tr><td colspan="8">Nincs találat.</td></tr>';
}
$('playerSearch').oninput=renderPlayers;$('playersBody').onclick=async e=>{const edit=e.target.closest('[data-edit-player]'),del=e.target.closest('[data-delete-player]');if(edit){const p=players.find(x=>x.uid===edit.dataset.editPlayer);if(!p)return;$('playerUid').value=p.uid;$('playerName').value=p.username||p.displayName||'';$('playerEmail').value=p.email||'';$('playerTeam').value=p.team||'ferrari';return;}if(del){const p=players.find(x=>x.uid===del.dataset.deletePlayer);if(!p)return;const label=p.username||p.displayName||p.uid;if(!confirm(`Végleg törlöd ${label} összes Firestore-játékadatát, ranglistáját, tippjeit, pontjait és csoporttagságait? A Firebase Authentication-belépési fiók nem törlődik.`))return;try{del.disabled=true;const result=await deletePlayerData(p.uid);await Promise.all([loadPlayers(),loadGroups(),loadOverview()]);msg('overviewStatus',`Firestore-törlés visszaellenőrizve. Csoporttagság: ${result.removedMemberships}, csoporttippek: ${result.removedGroupTips}. A Firebase Authentication-fiók ettől még megmarad.`,'ok');}catch(err){alert('Játékos törlése nem teljesült: '+err.message+' Ellenőrizd a Firestore Rules jogosultságokat.');}finally{del.disabled=false;}}};
$('clearPlayer').onclick=()=>['playerUid','playerName','playerEmail'].forEach(id=>$(id).value='');
$('savePlayer').onclick=async()=>{try{const uid=$('playerUid').value.trim(),name=$('playerName').value.trim(),email=$('playerEmail').value.trim(),team=$('playerTeam').value;if(!uid||!name)throw Error('UID és megjelenített név kötelező.');if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Érvénytelen e-mail-cím.');await setDoc(doc(db,'leaderboard',uid),{username:name,displayName:name,team,updatedAt:serverTimestamp()},{merge:true});const profileData={username:name,displayName:name,team,updatedAt:serverTimestamp()};if(email)profileData.email=email;await setDoc(doc(db,'users',uid),profileData,{merge:true});await loadPlayers();await loadOverview();msg('overviewStatus','Játékos mentve.');}catch(e){alert('Játékos mentése sikertelen: '+e.message);}};
async function loadGroups(){const snap=await getDocs(collection(db,'groups'));groups=snap.docs.map(d=>({id:d.id,...d.data()}));$('groupsBody').innerHTML=groups.map(g=>`<tr><td>${esc(g.name||g.id)}</td><td>${esc(g.season||'—')}</td><td><div class="actions"><button class="secondary" data-group="${esc(g.id)}">Kezelés</button><button class="danger" data-delete-group="${esc(g.id)}">Törlés</button></div></td></tr>`).join('')||'<tr><td colspan="3">Nincs csoport.</td></tr>';}
$('groupsBody').onclick=async e=>{const b=e.target.closest('[data-group]'),del=e.target.closest('[data-delete-group]');if(b){selectGroup(b.dataset.group);return;}if(del){const g=groups.find(x=>x.id===del.dataset.deleteGroup);if(!g)return;if(!confirm(`Biztosan törlöd a(z) „${g.name||g.id}” csoportot és az összes tag-/csoporttipp-rekordját? Ez nem vonható vissza.`))return;try{del.disabled=true;await deleteGroupCascade(g.id);if(selectedGroup?.id===g.id){selectedGroup=null;$('groupId').value='';$('membersBody').innerHTML='';}await Promise.all([loadGroups(),loadOverview()]);msg('groupMessage','A Firestore visszaellenőrizte: a csoport, tagjai és csoporttippjei törölve.','ok');}catch(err){msg('groupMessage','Csoport törlése sikertelen: '+err.message,'warn');}finally{del.disabled=false;}}};
async function selectGroup(id){selectedGroup=groups.find(g=>g.id===id);if(!selectedGroup)return;$('groupId').value=id;$('groupName').value=selectedGroup.name||'';$('groupSeason').value=String(selectedGroup.season||2027);$('groupState').value=selectedGroup.status==='closed'?'closed':'active';await loadMembers();}
async function loadMembers(){if(!selectedGroup)return;const snap=await getDocs(collection(db,'groups',selectedGroup.id,'members'));$('membersBody').innerHTML=snap.docs.map(d=>{const m=d.data();return`<tr><td>${esc(m.username||m.displayName||'—')}</td><td><span class="hint">${esc(d.id)}</span></td><td>${esc(m.role||'member')}</td><td><button class="danger" data-remove-member="${esc(d.id)}">Eltávolítás</button></td></tr>`;}).join('')||'<tr><td colspan="4">Nincs tag.</td></tr>';}
$('membersBody').onclick=async e=>{const b=e.target.closest('[data-remove-member]');if(!b||!selectedGroup)return;if(!confirm('Biztosan eltávolítod a tagot ebből a csoportból?'))return;try{await deleteDoc(doc(db,'groups',selectedGroup.id,'members',b.dataset.removeMember));await loadMembers();}catch(err){msg('groupMessage','Tag eltávolítása sikertelen: '+err.message,'warn');}};
$('newGroup').onclick=()=>{selectedGroup=null;['groupId','groupName'].forEach(id=>$(id).value='');$('groupSeason').value='2027';$('groupState').value='active';$('membersBody').innerHTML='';};
$('saveGroup').onclick=async()=>{try{const id=$('groupId').value.trim(),name=$('groupName').value.trim(),season=Number($('groupSeason').value),status=$('groupState').value||'active';if(!name)throw Error('A csoportnév kötelező.');if(!id){const groupRef=doc(collection(db,'groups')),inviteCode=Math.random().toString(36).slice(2,8).toUpperCase(),batch=writeBatch(db);batch.set(groupRef,{name,season,status,createdBy:user.uid,createdByName:user.displayName||user.email,inviteCode,createdAt:serverTimestamp()});batch.set(doc(db,'groups',groupRef.id,'members',user.uid),{uid:user.uid,username:user.displayName||user.email,role:'admin',joinedAt:serverTimestamp()});await batch.commit();await loadGroups();await selectGroup(groupRef.id);msg('groupMessage','Új csoport létrehozva.','ok');}else{await updateDoc(doc(db,'groups',id),{name,season,status,adminUpdatedAt:serverTimestamp()});await loadGroups();selectedGroup=groups.find(g=>g.id===id);msg('groupMessage','Csoport mentve.','ok');}}catch(e){msg('groupMessage','Mentési hiba: '+e.message,'warn');}};
$('addMember').onclick=async()=>{try{if(!selectedGroup)throw Error('Előbb válassz csoportot.');const uid=$('memberUid').value.trim(),name=$('memberName').value.trim();if(!uid||!name)throw Error('UID és név kötelező.');await setDoc(doc(db,'groups',selectedGroup.id,'members',uid),{uid,username:name,role:'member',joinedAt:serverTimestamp(),adminAdded:true},{merge:true});$('memberUid').value='';$('memberName').value='';await loadMembers();}catch(e){msg('groupMessage','Tag hozzáadása sikertelen: '+e.message,'warn');}};
async function loadEvents(){const season=Number($('season').value),snap=await getDoc(doc(db,'officialSchedule',String(season)));if(!snap.exists())throw Error('Hiányzik officialSchedule/'+season);events=snap.data().events||[];$('event').innerHTML='<option value="">Válassz eseményt</option>'+events.map(ev=>`<option value="${esc(ev.key)}">${esc(ev.name||ev.raceName||ev.key)}</option>`).join('');$('eventMeta').textContent=`${events.length} esemény · ${snap.data().source||'Firestore'}`;selectedEvent=null;clearResult();}
function clearResult(){['poleDriverId','poleDriverName','poleTime','winnerDriverId','winnerDriverName'].forEach(id=>$(id).value='');}
$('season').onchange=()=>loadEvents().catch(e=>msg('adminStatus',e.message,'warn'));$('event').onchange=async()=>{const key=$('event').value;selectedEvent=events.find(x=>String(x.key)===key)||null;if(!selectedEvent){clearResult();return;}const s=await getDoc(doc(db,'officialResults',key)),d=s.exists()?s.data():{},q=(d.qualifying||[]).find(x=>+x.position===1),r=(d.results||[]).find(x=>+x.position===1),pd=q?.Driver||{},wd=r?.Driver||{};$('poleDriverId').value=pd.driverId||'';$('poleDriverName').value=`${pd.givenName||''} ${pd.familyName||''}`.trim();$('poleTime').value=q?.Q3||q?.SQ3||q?.Q2||q?.SQ2||'';$('winnerDriverId').value=wd.driverId||'';$('winnerDriverName').value=`${wd.givenName||''} ${wd.familyName||''}`.trim();$('eventMeta').textContent=`${selectedEvent.name||key} · ${selectedEvent.date||''}`;};$('deleteResultButton').onclick=async()=>{if(!selectedEvent) return msg('adminStatus','Előbb válassz eseményt.','warn');const key=String(selectedEvent.key);if(!confirm(`Törlöd a(z) ${selectedEvent.name||key} hivatalos eredményét és az ehhez az eseményhez tárolt pontszámokat? A leadott tippek megmaradnak.`))return;try{await deleteDoc(doc(db,'officialResults',key));await deleteEventScores(key);clearResult();msg('adminStatus','Hivatalos eredmény és kapcsolódó pontszámok törölve. A tippek megmaradtak.','ok');}catch(e){msg('adminStatus','Törlés sikertelen: '+e.message,'warn');}};$('reloadButton').onclick=()=>loadEvents().then(()=>loadOverview()).catch(e=>msg('adminStatus',e.message,'warn'));
async function recalculate(ev,official,seasonOverride){
  const season=Number(seasonOverride ?? $('season').value),eventKey=String(ev.key);
  // A roster a leaderboard ÉS a users gyűjtemény uniója: az előre regisztrált játékosok is bekerülnek.
  const [rankSnap,userSnap]=await Promise.all([getDocs(collection(db,'leaderboard')),getDocs(collection(db,'users'))]);
  const rosterByUid=new Map();
  rankSnap.docs.forEach(d=>rosterByUid.set(d.id,{uid:d.id,...d.data()}));
  userSnap.docs.forEach(d=>{const u=d.data()||{},old=rosterByUid.get(d.id)||{};rosterByUid.set(d.id,{...old,...u,uid:d.id,username:u.username||u.displayName||u.name||old.username||old.displayName||'Játékos'});});
  const roster=[...rosterByUid.values()];
  if(!roster.length)throw Error('Nem található játékos a users vagy leaderboard gyűjteményben.');
  const tips=await Promise.all(roster.map(async p=>{const s=await getDoc(doc(db,'users',p.uid,'tips',eventKey));return{p,t:s.exists()?s.data():null};}));
  // Régi/importált adatoknál előfordulhat, hogy a tipp csak a csoport
  // alkollekciójában van meg. Ilyenkor ezt használjuk személyes tipp helyett.
  const groupsSnap=await getDocs(collection(db,'groups'));
  const groupTipByUid=new Map();
  const normalizeKey=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const eventAliases=new Set([normalizeKey(eventKey),normalizeKey(ev.round),normalizeKey(`${ev.round}${ev.sprint?'-sprint':''}`),normalizeKey(ev.name||ev.raceName||'')]);
  for(const groupDoc of groupsSnap.docs){
    const group=groupDoc.data()||{};
    if(Number(group.season||season)!==season)continue;
    const memberSnap=await getDocs(collection(db,'groups',groupDoc.id,'members'));
    const memberUids=new Set(memberSnap.docs.map(d=>d.id));
    const groupTips=await getDocs(collection(db,'groups',groupDoc.id,'tips'));
    for(const tipDoc of groupTips.docs){
      const tip=tipDoc.data()||{},uid=tip.uid||String(tipDoc.id).split('_')[0];
      if(!uid||!memberUids.has(uid))continue;
      const keys=[tip.raceId,tip.eventId,tip.raceName,tipDoc.id].map(normalizeKey).filter(Boolean);
      const matches=keys.some(k=>eventAliases.has(k)) || (tip.raceName&&normalizeKey(tip.raceName).includes(normalizeKey(ev.name||ev.raceName||'')));
      if(matches&&!groupTipByUid.has(uid))groupTipByUid.set(uid,tip);
    }
  }
  for(const entry of tips)if(!entry.t&&groupTipByUid.has(entry.p.uid))entry.t=groupTipByUid.get(entry.p.uid);
  const actual=parseTime(official.poleTime);if(actual===null)throw Error('Hibás pole idő.');
  const valid=tips.map(x=>parseTime(x.t?.poleTime)).filter(x=>x!==null);
  const closest=valid.length?Math.min(...valid.map(x=>Math.abs(x-actual))):null;
  // Az alkalmazás publikus ranglistája az eventScores kollekcióból számol.
  // A személyes profil a users/{uid}/scores kollekciót olvassa; mindkettőt frissítjük.
  const writes=[];let scored=0;
  for(const {p,t} of tips){
    const personalRef=doc(db,'users',p.uid,'scores',eventKey);
    const publicRef=doc(db,'eventScores',`${p.uid}_${eventKey}`);
    if(!t){writes.push({ref:personalRef,delete:true},{ref:publicRef,delete:true});continue;}
    const pp=t.poleDriver===official.poleDriverId?1:0;
    const guessed=parseTime(t.poleTime);
    const tp=guessed!==null&&closest!==null&&Math.abs(guessed-actual)===closest?1:0;
    const wp=t.winnerDriver===official.winnerDriverId?2:0;
    const bonus=pp===1&&tp===1&&wp===2?1:0;
    const points=pp+tp+wp+bonus;
    const common={uid:p.uid,username:p.username||p.displayName||'Játékos',raceId:eventKey,raceName:ev.name||ev.raceName||eventKey,eventType:ev.sprint?'sprint':'gp',season,year:season,polePoints:pp,timePoints:tp,winnerPoints:wp,bonus,total:points,totalPoints:points,points,scoredAt:serverTimestamp(),source:'admin-manual'};
    writes.push({ref:personalRef,data:common},{ref:publicRef,data:common});scored++;
  }
  for(let i=0;i<writes.length;i+=400){const batch=writeBatch(db);for(const w of writes.slice(i,i+400)){if(w.delete)batch.delete(w.ref);else batch.set(w.ref,w.data,{merge:true});}await batch.commit();}
  return scored;
}
async function recalculateSeason(season){
  const scheduleSnap=await getDoc(doc(db,'officialSchedule',String(season)));
  if(!scheduleSnap.exists())throw Error('Hiányzik az officialSchedule/'+season+' dokumentum.');
  const schedule=scheduleSnap.data().events||[];
  if(!schedule.length)throw Error('A szezon naptára üres.');
  let done=0,skipped=0,totalPlayers=0;const failures=[];
  for(const ev of schedule){
    const key=String(ev.key||'');if(!key){skipped++;continue;}
    try{
      const resultSnap=await getDoc(doc(db,'officialResults',key));
      if(!resultSnap.exists()){skipped++;continue;}
      const officialDoc=resultSnap.data()||{};
      const q=(officialDoc.qualifying||[]).find(x=>Number(x.position)===1);
      const r=(officialDoc.results||[]).find(x=>Number(x.position)===1);
      const pole=q?.Driver||{},winner=r?.Driver||{};
      const poleTime=q?.Q3||q?.SQ3||q?.Q2||q?.SQ2||'';
      const official={poleDriverId:pole.driverId||'',poleTime,winnerDriverId:winner.driverId||''};
      if(!official.poleDriverId||!official.winnerDriverId||parseTime(official.poleTime)===null){skipped++;continue;}
      const count=await recalculate(ev,official,season);done++;totalPlayers+=count;
    }catch(e){failures.push((ev.name||key)+': '+e.message);}
  }
  return {done,skipped,totalPlayers,failures};
}
const recalculateSeasonButton=$('recalculateSeasonButton');
if(recalculateSeasonButton)recalculateSeasonButton.onclick=async()=>{
  const season=Number($('season').value);
  if(!confirm('Újrapontozod a teljes '+season+'-es szezont? Csak azok az események futnak le, amelyekhez már van hivatalos eredmény. A meglévő pontdokumentumok frissülnek.'))return;
  const btn=$('recalculateSeasonButton');btn.disabled=true;
  try{msg('adminStatus','Teljes szezon újrapontozása folyamatban…');const r=await recalculateSeason(season);let text=`Kész: ${r.done} esemény újrapontozva, ${r.skipped} eredmény nélküli/hiányos esemény kihagyva. ${r.totalPlayers} játékos-esemény pontszám frissítve.`;if(r.failures.length)text+=' Hibák: '+r.failures.join(' | ');msg('adminStatus',text,r.failures.length?'warn':'ok');}
  catch(e){msg('adminStatus','Szezonos újrapontozás sikertelen: '+e.message,'warn');}
  finally{btn.disabled=false;}
};
$('saveButton').onclick=async()=>{try{if(!selectedEvent)throw Error('Válassz eseményt.');const o={poleDriverId:$('poleDriverId').value.trim(),poleDriverName:$('poleDriverName').value.trim(),poleTime:$('poleTime').value.trim(),winnerDriverId:$('winnerDriverId').value.trim(),winnerDriverName:$('winnerDriverName').value.trim()};if(!o.poleDriverId||!o.poleDriverName||!o.winnerDriverId||!o.winnerDriverName||parseTime(o.poleTime)===null)throw Error('Minden mező kötelező; pole idő: 1:32.456.');const key=String(selectedEvent.key),ref=doc(db,'officialResults',key),oldSnap=await getDoc(ref),old=oldSnap.exists()?oldSnap.data():{},qualifying=(old.qualifying||[]).filter(x=>+x.position!==1),results=(old.results||[]).filter(x=>+x.position!==1);qualifying.push({position:'1',Driver:driver(o.poleDriverId,o.poleDriverName),[selectedEvent.sprint?'SQ3':'Q3']:o.poleTime});results.push({position:'1',Driver:driver(o.winnerDriverId,o.winnerDriverName)});await setDoc(ref,{season:Number($('season').value),eventKey:key,round:Number(selectedEvent.round),sprint:!!selectedEvent.sprint,name:selectedEvent.name||key,qualifying,results,manualOverride:true,manualUpdatedAt:serverTimestamp(),updatedAt:serverTimestamp()},{merge:true});const count=await recalculate(selectedEvent,o);msg('adminStatus',`Eredmény mentve, ${count} játékos pontozása frissítve.`,'ok');}catch(e){msg('adminStatus','Hiba: '+e.message,'warn');}};
function parseCsv(text){const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(x=>x.trim());const parse=line=>{const out=[];let v='',q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'&&line[i+1]==='"'&&q){v+='"';i++;}else if(c==='"')q=!q;else if(c===','&&!q){out.push(v.trim());v='';}else v+=c;}out.push(v.trim());return out;};const head=parse(lines.shift()).map(x=>x.toLowerCase());return lines.map(line=>Object.fromEntries(parse(line).map((v,i)=>[head[i],v])));}

function importNorm(v){return String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();}
function importDriverId(v){const n=importNorm(v);if(!n||n==='nem tippelt'||n==='na')return '';const words=n.split(' ');const last=words[words.length-1];const aliases={max:'verstappen',verstappan:'verstappen',russel:'russell',kimi:'antonelli','andrea kimi':'antonelli'};return aliases[n]||aliases[last]||last;}
function importPoleTime(v){if(v===null||v===undefined)return '';let s=String(v).trim().replace(/[;,]/g,':').replace(/\s/g,'').replace(/[.:]+$/,'');if(!s||importNorm(s)==='nem tippelt'||s==='na')return '';if(/^\d{1,2}:\d{2}:\d{3}$/.test(s)){const p=s.split(':');s=`${p[0]}:${p[1]}.${p[2]}`;}if(/^\d{1,2}:\d{2}\.\d{1,3}$/.test(s)){const [a,b]=s.split('.');return `${a}.${b.padEnd(3,'0')}`;}return '';}
const importAliases={
'australia':['australia','australian','ausztralia','melbourne'],'china':['china','chinese','kina','shanghai'],'japan':['japan','japanese','japan'], 'miami':['miami'],
'canada':['canada','kanada','montreal'],'monaco':['monaco'],'barcelona':['barcelona','spain','spanyol'],'austria':['austria','ausztria','spielberg'],
'great britain':['silverstone','britain','british','united kingdom','nagy britannia','egyesult kiralysag'],'belgium':['belgium','belgium','belgium','spa'],
'hungary':['hungary','hungarian','hungaroring','magyarorszag'],'netherlands':['netherlands','dutch','holland','hollandia','zandvoort'],
'italy':['italy','olaszorszag','monza'],'madrid':['madrid','spain'],'azerbaijan':['azerbaijan','azerbaijani','baku'],
'bahrain':['malaj','malaysia','bahrein','bahrain'],'singapore':['singapore','singaporean','szingapur'],'united states':['austin','united states','usa'],
'mexico':['mexico','mexiko'],'brazil':['brazil','brazilia','sao paulo'],'qatar':['qatar','katar'],'abu dhabi':['abu dhabi','abu dzabi']
};
function guessImportEvent(label,evs){
 const n=importNorm(label),sprint=n.includes('sprint');
 const aliases=Object.values(importAliases).flat().filter(a=>n.includes(importNorm(a)));
 let candidates=evs.filter(e=>!!e.sprint===sprint);
 if(n.includes('malaj')) candidates=candidates.filter(e=>/bahrain|bahrein|malay|malaj/i.test(importNorm(e.name||e.raceName||e.key)));
 else {
  const match=candidates.filter(e=>{const en=importNorm(e.name||e.raceName||e.key);return aliases.some(a=>en.includes(importNorm(a))||importNorm(a).includes(en));});
  if(match.length)candidates=match;
 }
 return candidates.length===1?candidates[0]:null;
}
function renderNandiPreview(){
 const rows=importData.rows,evs=importData.events,memberGroups=importData.memberGroups||[];
 const opts=evs.map(e=>`<option value="${esc(e.key)}">${esc((e.name||e.raceName||e.key)+(e.sprint?' · Sprint':' · GP'))}</option>`).join('');
 const groupOpts=memberGroups.map(g=>`<option value="${esc(g.id)}">${esc(g.name||g.id)}${g.isMember?'':' · Nándi még nincs hozzáadva'}</option>`).join('');
 $('importPreview').innerHTML=`<div class="hint">Beolvasott tipprekordok: ${rows.length}. A biztonság kedvéért minden eseményt kézzel kell hozzárendelni; automatikus, bizonytalan párosítás nincs.</div><div class="field"><label for="nandiTargetGroup">Célcsoport – kizárólag ide kerülnek a csoporttippek</label><select id="nandiTargetGroup"><option value="">— válassz csoportot —</option>${groupOpts}</select></div><div class="tablewrap"><table style="min-width:850px"><thead><tr><th>Excel esemény</th><th>APEX esemény</th><th>Pole idő</th><th>Pole versenyző</th><th>Futamgyőztes</th><th>Megjegyzés</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${esc(r.label)}</td><td><select data-import-event="${i}"><option value="">— válassz —</option>${opts}</select></td><td>${esc(r.poleTime||'—')}</td><td>${esc(r.poleDriver||'—')}</td><td>${esc(r.winnerDriver||'—')}</td><td>${esc(r.note||'')}</td></tr>`).join('')}</tbody></table></div><p class="hint">A személyes tippek Nándi rögzített UID-jához kerülnek. A csoportmásolat kizárólag a fent kiválasztott csoportba kerül. A meglévő tippek azonos eseményazonosítón felülíródhatnak.</p>`;
}
$('previewImport').onclick=async()=>{
 try{
  const f=$('importFile').files[0];if(!f)throw Error('Válassz fájlt.');
  const type=$('importType').value;
  if(type==='nandi2026xlsx'){
   if(!/\.xlsx$/i.test(f.name))throw Error('Ehhez az importhoz .xlsx fájl szükséges.');
   if(!window.XLSX)throw Error('Az Excel-olvasó könyvtár nem töltődött be. Ellenőrizd az internetkapcsolatot, majd frissítsd az oldalt.');
   const bytes=await f.arrayBuffer(),book=XLSX.read(bytes,{type:'array',cellDates:false}),sheet=book.Sheets['Tippverseny']||book.Sheets[book.SheetNames[0]];
   if(!sheet)throw Error('Nem található munkalap.');
   const matrix=XLSX.utils.sheet_to_json(sheet,{header:1,raw:false,defval:null});
   const sched=await getDoc(doc(db,'officialSchedule','2026'));if(!sched.exists())throw Error('Hiányzik az officialSchedule/2026 naptár.');
   const evs=sched.data().events||[];if(!evs.length)throw Error('Az officialSchedule/2026 nem tartalmaz eseményeket.');
   const rows=[];
   // A munkalap 2–32. sorai tartalmazzák a futam- és sprinttippeket.
   // A 62. sortól kezdődő szezonbónusz kérdések szándékosan kimaradnak:
   // ezeket külön importfolyamat kezeli, nem rendelhetők GP/Sprint eseményhez.
   const firstRaceRowIndex=1,lastRaceRowIndex=Math.min(31,matrix.length-1);
   for(let ri=firstRaceRowIndex;ri<=lastRaceRowIndex;ri++){
    const line=matrix[ri]||[],label=String(line[0]||'').trim();if(!label)continue;
    // Excel oszlopok: K = Nándi pole idő, M = Nándi pole pilóta, O = Nándi futamgyőztes.
    // A köztes L/N/P oszlopok pontszámok, azokat nem olvassuk be.
    const rawTime=line[10],rawPole=line[12],rawWinner=line[14];
    const poleTime=importPoleTime(rawTime),poleDriver=importDriverId(rawPole),winnerDriver=importDriverId(rawWinner);
    // A 'Nem tippelt' sor is érvényes eseményrekord: üres tippekkel kell importálni.
    // Csak a teljesen üres Excel-sorokat hagyjuk ki.
    if([rawTime,rawPole,rawWinner].every(v=>v===null||v===undefined||String(v).trim()===''))continue;
    rows.push({sourceRow:ri+1,label,poleTime,poleDriver,winnerDriver,eventKey:'',note:label.toLowerCase().includes('maláj')?'★ Maláj pótfutam – külön eseményként kezelendő':'Esemény kézi hozzárendelése szükséges'});
   }
   if(!rows.length)throw Error('Nem találtam Nándihoz tartozó tippeket a K/M/O oszlopokban.');
   const groupsSnap=await getDocs(collection(db,'groups')),memberGroups=[];
   for(const g of groupsSnap.docs){const m=await getDoc(doc(db,'groups',g.id,'members',NANDI_IMPORT_UID));memberGroups.push({id:g.id,name:g.data().name||g.id,username:m.exists()?(m.data().username||m.data().displayName||'Nándi'):'Nándi',isMember:m.exists()});}
   if(!memberGroups.length)throw Error('Nem található csoport a Firestore-ban.');
   importData={mode:'nandi2026xlsx',rows,events:evs,memberGroups};
   renderNandiPreview();
   $('runImport').disabled=false;
   msg('importStatus',`Előnézet kész: ${rows.length} futam-/sprinttipp. A szezonbónusz kérdések szándékosan kimaradtak; azokat külön kezeljük. Importálás előtt ellenőrizd az összes eseménypárosítást.`,'ok');
   return;
  }
  const raw=await f.text();importData=type==='players'?parseCsv(raw):JSON.parse(raw);
  const count=Array.isArray(importData)?importData.length:0;if(!count)throw Error('A fájl nem tartalmaz feldolgozható tömböt/sort.');
  $('importPreview').textContent=JSON.stringify(importData.slice(0,5),null,2)+`\n\nÖsszes rekord: ${count}`;$('runImport').disabled=false;msg('importStatus','Előnézet elkészült. Ellenőrizd az adatokat importálás előtt.','ok');
 }catch(e){importData=null;$('runImport').disabled=true;msg('importStatus','Előnézeti hiba: '+e.message,'warn');}
};
$('runImport').onclick=async()=>{
 try{
  if(importData?.mode==='nandi2026xlsx'){
   const rows=importData.rows.map((r,i)=>({...r,eventKey:$('importPreview').querySelector(`[data-import-event="${i}"]`)?.value||''}));
   const missing=rows.filter(r=>!r.eventKey);if(missing.length)throw Error(`Nincs esemény hozzárendelve: ${missing.map(x=>x.label).join(', ')}`);
   const unique=new Set(rows.map(r=>r.eventKey));if(unique.size!==rows.length)throw Error('Két Excel-sor ugyanahhoz az APEX-eseményhez lett rendelve. Javítsd a párosítást.');
   if(user.email?.toLowerCase()!=='vargaaron1994@gmail.com')throw Error('Az importot csak az admin fiók indíthatja.');
   const profileSnap=await getDoc(doc(db,'users',NANDI_IMPORT_UID));
   if(!profileSnap.exists())throw Error('Nándi users profilja nem található a megadott UID-val; import leállítva.');
   if(String(profileSnap.data().email||'').trim().toLowerCase()!==NANDI_IMPORT_EMAIL)throw Error('Nándi Firebase-profiljának e-mailje nem egyezik; import leállítva.');
   const targetGroupId=$('nandiTargetGroup')?.value||'';if(!targetGroupId)throw Error('Válassz ki pontosan egy célcsoportot.');
   const targetGroup=importData.memberGroups.find(g=>g.id===targetGroupId);if(!targetGroup)throw Error('A kiválasztott csoport nem található.');
   const memberCheck=await getDoc(doc(db,'groups',targetGroupId,'members',NANDI_IMPORT_UID));if(!memberCheck.exists())throw Error('A csoporttagság időközben megváltozott; import leállítva.');
   const summary=rows.map(r=>`${r.label} → ${importData.events.find(e=>String(e.key)===r.eventKey)?.name||r.eventKey}: ${[r.poleTime&&'pole idő',r.poleDriver&&'pole versenyző',r.winnerDriver&&'győztes'].filter(Boolean).join(', ')}`).join('\n');
   if(!confirm(`Nándi 2026-os tippjeinek importja.\n\nCélprofil: ${NANDI_IMPORT_EMAIL} (${NANDI_IMPORT_UID})\nCélcsoport: ${targetGroup.name}\n${rows.length} esemény.\nA meglévő személyes és a kiválasztott csoport tippjei az érintett eseményeken FELÜLÍRÓDNAK.\n\n${summary}\n\nFolytatod?`))return;
   const writes=[];
   for(const r of rows){
    const ev=importData.events.find(e=>String(e.key)===r.eventKey);if(!ev)throw Error('Ismeretlen eseményazonosító: '+r.eventKey);
    const tip={raceId:r.eventKey,raceName:r.label.toLowerCase().includes('maláj')?'★ Maláj (Bahrein) – pótfutam':(ev.name||ev.raceName||r.label),eventType:ev.sprint?'sprint':'gp',poleDriver:r.poleDriver||'',poleTime:r.poleTime||'',winnerDriver:r.winnerDriver||'',updatedAt:serverTimestamp(),importSource:'F1 barátok tippverseny – Nándi',importSeason:2026,...(r.label.toLowerCase().includes('maláj')?{historicalNote:'A 2026-os Bahrein helyett Malajziában rendezett pótfutam; nem azonos a jövőbeni Bahreini Nagydíjjal.'}:{})};
    writes.push({ref:doc(db,'users',NANDI_IMPORT_UID,'tips',r.eventKey),data:tip});
    writes.push({ref:doc(db,'groups',targetGroupId,'tips',`${NANDI_IMPORT_UID}_${r.eventKey}`),data:{...tip,uid:NANDI_IMPORT_UID,username:targetGroup.username,groupId:targetGroupId}});
   }
   for(let i=0;i<writes.length;i+=450){const batch=writeBatch(db);for(const w of writes.slice(i,i+450))batch.set(w.ref,w.data,{merge:true});await batch.commit();}
   const checks=await Promise.all(rows.map(async r=>{const p=await getDoc(doc(db,'users',NANDI_IMPORT_UID,'tips',r.eventKey));if(!p.exists())return false;const d=p.data();return d.importSource==='F1 barátok tippverseny – Nándi'&&d.poleDriver===(r.poleDriver||'')&&d.poleTime===(r.poleTime||'')&&d.winnerDriver===(r.winnerDriver||'');}));
   const groupChecks=await Promise.all(rows.map(async r=>{const p=await getDoc(doc(db,'groups',targetGroupId,'tips',`${NANDI_IMPORT_UID}_${r.eventKey}`));if(!p.exists())return false;const d=p.data();return d.importSource==='F1 barátok tippverseny – Nándi'&&d.poleDriver===(r.poleDriver||'')&&d.poleTime===(r.poleTime||'')&&d.winnerDriver===(r.winnerDriver||'');}));
   if(checks.some(x=>!x)||groupChecks.some(x=>!x))throw Error('Az import utóellenőrzése hibát talált: legalább egy mentett személyes vagy csoportos tipp értéke nem egyezik az Excelből beolvasott adattal. Az import nem tekinthető sikeresnek.');
   msg('importStatus',`Import sikeres. Személyes tippek: ${rows.length}; a kiválasztott csoportba írt másolatok: ${rows.length}; minden rekord visszaellenőrizve.`,'ok');
   $('runImport').disabled=true;
   return;
  }
  if(!Array.isArray(importData)||!importData.length)throw Error('Nincs előnézetelt adat.');
  const type=$('importType').value,season=Number($('importSeason').value);if(!confirm(`${importData.length} rekord importálása?`))return;
  if(type==='players'){let b=writeBatch(db),n=0;for(const p of importData){if(!p.uid||!p.username)throw Error('Minden játékos rekordhoz uid és username kell.');b.set(doc(db,'leaderboard',String(p.uid)),{username:p.username,displayName:p.username,team:p.team||'ferrari',season,updatedAt:serverTimestamp()},{merge:true});const privateProfile={username:p.username,displayName:p.username,team:p.team||'ferrari',season,updatedAt:serverTimestamp()};if(p.email)privateProfile.email=String(p.email).trim();b.set(doc(db,'users',String(p.uid)),privateProfile,{merge:true});n+=2;if(n>=400){await b.commit();b=writeBatch(db);n=0;}}if(n)await b.commit();await loadPlayers();}
  else if(type==='results'){let b=writeBatch(db),n=0;for(const r of importData){if(!r.eventKey||!Array.isArray(r.qualifying)||!Array.isArray(r.results))throw Error('Minden eredmény rekordhoz eventKey, qualifying és results tömb kell.');b.set(doc(db,'officialResults',String(r.eventKey)),{...r,season,manualOverride:true,manualUpdatedAt:serverTimestamp()},{merge:true});if(++n>=400){await b.commit();b=writeBatch(db);n=0;}}if(n)await b.commit();await loadEvents();}
  else if(type==='seasonal'){let b=writeBatch(db),n=0;for(const r of importData){if(!r.id||!r.title)throw Error('Minden szezonális eseményhez id és title kell.');b.set(doc(db,'seasonalEvents',String(r.id)),r,{merge:true});if(++n>=400){await b.commit();b=writeBatch(db);n=0;}}if(n)await b.commit();}
  msg('importStatus','Import sikeresen befejeződött.','ok');
 }catch(e){msg('importStatus','Importálási hiba: '+e.message+' (ellenőrizd a Firestore Rules jogosultságokat is).','warn');}
};

// Évjáratonként külön pályaállapot: circuitVersions/{season}_{circuitId}.
// A kalauz ettől független: circuitGuides/{season}_{eventKey}.
let circuitRecords=[];
const circuitVersionId=(season,id)=>`${season}_${String(id).trim().toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'')}`;
const circuitFieldIds=['circuitId','circuitName','circuitCountry','circuitLocation','circuitLength','circuitCorners','circuitLaps','circuitDrs','circuitFlag','circuitMap','circuitMapVersion','circuitSources','circuitCustom'];
function clearCircuitForm(){circuitFieldIds.forEach(id=>$(id).value='');$('circuitDocId').value='';$('guideCharacter').value='';$('guideTyres').value='';$('guideOvertaking').value='';$('guideStrategy').value='';$('guideFacts').value='';$('guideSources').value='';}
function circuitFormData(){const id=$('circuitId').value.trim().toLowerCase();if(!/^[a-z0-9][a-z0-9-]{1,60}$/.test(id))throw Error('A pályaazonosító 2–61 karakteres kisbetű/szám/kötőjel legyen.');const name=$('circuitName').value.trim();if(!name)throw Error('A pálya neve kötelező.');let custom={};try{custom=$('circuitCustom').value.trim()?JSON.parse($('circuitCustom').value):{};}catch{throw Error('Az egyedi mezők JSON formátuma hibás.');}if(!custom||Array.isArray(custom)||typeof custom!=='object')throw Error('Az egyedi mezőknek JSON objektumnak kell lenniük.');return {season:Number($('circuitSeason').value),circuitId:id,name,country:$('circuitCountry').value.trim(),location:$('circuitLocation').value.trim(),lengthKm:$('circuitLength').value===''?null:Number($('circuitLength').value),corners:$('circuitCorners').value===''?null:Number($('circuitCorners').value),laps:$('circuitLaps').value===''?null:Number($('circuitLaps').value),drsZones:$('circuitDrs').value===''?null:Number($('circuitDrs').value),flagAssetPath:$('circuitFlag').value.trim(),mapAssetPath:$('circuitMap').value.trim(),mapVersion:$('circuitMapVersion').value.trim(),sourceUrls:$('circuitSources').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),customFields:custom,updatedAt:serverTimestamp()};}
async function loadCircuitEvents(){const season=$('circuitSeason').value,snap=await getDoc(doc(db,'officialSchedule',season));const official=snap.exists()?(snap.data().events||[]):[],seed=CIRCUIT_SEED.events[season]||[],byKey=new Map();official.forEach(e=>{if(e.key)byKey.set(String(e.key),e);});seed.forEach(e=>{if(!byKey.has(String(e.key)))byKey.set(String(e.key),e);});const evs=[...byKey.values()].sort((a,b)=>String(a.startDate||a.date||'').localeCompare(String(b.startDate||b.date||'')));$('circuitEvent').innerHTML='<option value="">Válassz eseményt</option>'+evs.map(e=>`<option value="${esc(e.key)}">${esc(e.name||e.raceName||e.key)}${e.status==='cancelled'?' · törölve':''}</option>`).join('');}
async function loadCircuits(){const season=Number($('circuitSeason').value);await loadCircuitEvents();const snap=await getDocs(collection(db,'circuitVersions'));circuitRecords=snap.docs.map(d=>({id:d.id,...d.data()})).filter(x=>Number(x.season)===season).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'hu'));$('circuitsBody').innerHTML=circuitRecords.map(c=>`<tr><td>${esc(c.name||c.circuitId||c.id)}</td><td>${esc(c.country||'—')}</td><td>${esc(c.season)}</td><td>${esc(c.eventKey||'Nincs hozzárendelve')}</td><td><button class="secondary" data-edit-circuit="${esc(c.id)}">Szerkesztés</button></td></tr>`).join('')||'<tr><td colspan="5">Ehhez a szezonhoz még nincs pályaadat.</td></tr>';msg('circuitStatus',`${season}: ${circuitRecords.length} szezonverzió betöltve.`,'ok');}
function editCircuit(c){$('circuitDocId').value=c.id;$('circuitId').value=c.circuitId||'';$('circuitName').value=c.name||'';$('circuitCountry').value=c.country||'';$('circuitLocation').value=c.location||'';$('circuitLength').value=c.lengthKm??'';$('circuitCorners').value=c.corners??'';$('circuitLaps').value=c.laps??'';$('circuitDrs').value=c.drsZones??'';$('circuitFlag').value=c.flagAssetPath||'';$('circuitMap').value=c.mapAssetPath||'';$('circuitMapVersion').value=c.mapVersion||'';$('circuitSources').value=(c.sourceUrls||[]).join('\n');$('circuitCustom').value=JSON.stringify(c.customFields||{},null,2);$('circuitEvent').value=c.eventKey||'';}
$('circuitSeason').onchange=()=>{clearCircuitForm();loadCircuits().catch(e=>msg('circuitStatus',e.message,'warn'));};
$('loadCircuitData').onclick=()=>loadCircuits().catch(e=>msg('circuitStatus',e.message,'warn'));
$('seedCircuitCatalog').onclick=async()=>{try{const season=Number($('circuitSeason').value),records=CIRCUIT_SEED.circuits.filter(x=>Number(x.season)===season);if(!records.length)throw Error('Ehhez a szezonhoz nincs előkészített katalógusadat.');const existingSnap=await getDocs(collection(db,'circuitVersions')),existing=new Set(existingSnap.docs.map(d=>d.id));const pending=records.filter(x=>!existing.has(circuitVersionId(season,x.circuitId)));const skipped=records.length-pending.length;if(!pending.length){msg('circuitStatus',`${season}: minden előkészített pályarekord már létezik (${skipped} db). Semmit nem írtam felül.`,'ok');await loadCircuits();return;}if(!confirm(`${season}: ${pending.length} új pályaverzió importálása? ${skipped} már létező rekord érintetlen marad. A 2026-os és 2027-es adatok külön dokumentumok.`))return;for(let i=0;i<pending.length;i+=400){const batch=writeBatch(db);pending.slice(i,i+400).forEach(x=>{const data={...x,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),seedVersion:CIRCUIT_SEED.schemaVersion,seedImportedAt:serverTimestamp()};batch.set(doc(db,'circuitVersions',circuitVersionId(season,x.circuitId)),data,{merge:false});});await batch.commit();}const guideRows=(CIRCUIT_SEED.guides||[]).filter(x=>Number(x.season)===season);let guideCreated=0,guideSkipped=0;for(let i=0;i<guideRows.length;i+=400){const batch=writeBatch(db);const chunk=guideRows.slice(i,i+400);const checks=await Promise.all(chunk.map(g=>getDoc(doc(db,'circuitGuides',`${season}_${g.eventKey}`))));let added=0;chunk.forEach((g,j)=>{if(checks[j].exists()){guideSkipped++;return;}batch.set(doc(db,'circuitGuides',`${season}_${g.eventKey}`),{...g,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),seedVersion:CIRCUIT_SEED.schemaVersion});guideCreated++;added++;});if(added)await batch.commit();}await loadCircuits();msg('circuitStatus',`${season}: ${pending.length} új pályaverzió és ${guideCreated} kalauz-adatlap létrehozva; ${skipped} pályarekord és ${guideSkipped} kalauz már létezett, ezeket nem írtam felül. A 2026-os ellenőrzött SVG-assetek letöltve; a Firestore mapAssetPath mezőit a külön SVG-frissítő gombbal lehet szinkronizálni.`,'ok');}catch(e){msg('circuitStatus','Katalógusimport-hiba: '+e.message+' (ellenőrizd a Firestore Rules jogosultságokat).','warn');}};
$('syncCircuitMapAssets2027').addEventListener('click',async()=>{const btn=$('syncCircuitMapAssets2027'),statusId='circuitSyncStatus';const say=(s,k='')=>{msg(statusId,s,k);msg('circuitStatus',s,k);};btn.disabled=true;btn.textContent='2027 szinkronizálása…';try{say('Elindult a 2027-es pályaadatok és SVG-hivatkozások szinkronizálása…');if(Number($('circuitSeason').value)!==2027)throw Error('Válaszd ki a 2027-es szezont.');const targets=CIRCUIT_SEED.circuits.filter(x=>Number(x.season)===2027);const sources=new Map(CIRCUIT_SEED.circuits.filter(x=>Number(x.season)===2026).map(x=>[x.circuitId,x]));if(!targets.length)throw Error('A beépített 2027-es pályakatalógus nem töltődött be.');const plans=targets.map(x=>({target:x,source:sources.get(x.circuitId)}));say(plans.length+' darab 2027-es pályarekord ellenőrzése…');const refs=plans.map(p=>doc(db,'circuitVersions',circuitVersionId(2027,p.target.circuitId)));const snaps=await Promise.all(refs.map(r=>getDoc(r)));let updated=0,created=0,reused=0,pending=0;for(let i=0;i<plans.length;i+=400){const batch=writeBatch(db);plans.slice(i,i+400).forEach((p,j)=>{const index=i+j,target=p.target,source=p.source,ref=refs[index],snap=snaps[index],old=snap.exists()?snap.data():null;const hasVerifiedSource=!!(source&&source.mapAssetPath);const mapAssetPath=hasVerifiedSource?source.mapAssetPath:'';const layoutId=source&&source.customFields?source.customFields.mapLayoutId:null;const mapFields={lengthKm:target.lengthKm??null,corners:target.corners??null,laps:target.laps??null,mapAssetPath,mapVersion:hasVerifiedSource?('2026 F1DB layout '+(layoutId||target.circuitId)+' · 2027-es újrafelhasználás, 2027-es nyomvonal-ellenőrzés szükséges'):'2027-es pályarajz még nem ellenőrzött',sourceUrls:[...new Set([...(old&&old.sourceUrls||[]),...(source&&source.sourceUrls||[]),...(target.sourceUrls||[])])],customFields:{...(old&&old.customFields||{}),mapAssetStatus:hasVerifiedSource?'reused_2026_layout_needs_2027_verification':'pending_2027_layout_verification',mapSource:hasVerifiedSource?'F1DB · Jules Roy':'',mapSourceLicense:hasVerifiedSource?'CC BY 4.0':'',mapLayoutId:layoutId,mapSourceAssetUrl:source&&source.customFields?source.customFields.mapSourceAssetUrl||null:null,mapVerificationNote:hasVerifiedSource?'A 2026-os helyszín SVG-je újrafelhasználva; a 2027-es pályakonfigurációt külön ellenőrizni kell.':'Nincs azonosítható, ellenőrzött 2026-os SVG. Ne használj helyettesítő rajzot.'},updatedAt:serverTimestamp()};if(old){batch.update(ref,mapFields);updated++;}else{batch.set(ref,{...target,...mapFields,createdAt:serverTimestamp(),seedVersion:CIRCUIT_SEED.schemaVersion,seedImportedAt:serverTimestamp()});created++;}if(hasVerifiedSource)reused++;else pending++;});await batch.commit();}await loadCircuits();say('2027 SVG-hivatkozások mentve: '+updated+' meglévő rekord frissítve, '+created+' létrehozva. '+reused+' helyszín a 2026-os ellenőrzött SVG-t használja (2027-es nyomvonal-ellenőrzés szükséges); '+pending+' helyszínhez még nincs ellenőrzött SVG.','ok');}catch(e){console.error('2027 SVG sync failed:',e);say('Hiba a 2027-es szinkronizálás közben: '+(e&&e.message||String(e)),'warn');}finally{btn.disabled=false;btn.textContent='2027-es pályaadatok és SVG-k frissítése';}});
$('syncCircuitMapAssets').addEventListener('click',async()=>{const btn=$('syncCircuitMapAssets'),statusId='circuitSyncStatus';const say=(s,k='')=>{msg(statusId,s,k);msg('circuitStatus',s,k);};btn.disabled=true;btn.textContent='Szinkronizálás…';try{say('Elindult a 2026-os SVG-hivatkozások szinkronizálása…');if(Number($('circuitSeason').value)!==2026)throw Error('Válaszd ki a 2026-os szezont.');const records=CIRCUIT_SEED.circuits.filter(x=>Number(x.season)===2026);if(!records.length)throw Error('A beépített 2026-os pályakatalógus nem töltődött be.');const refs=records.map(x=>doc(db,'circuitVersions',circuitVersionId(2026,x.circuitId)));say(`${records.length} pályarekord ellenőrzése és frissítése…`);const snaps=await Promise.all(refs.map(r=>getDoc(r)));let updated=0,created=0;for(let i=0;i<records.length;i+=400){const batch=writeBatch(db);records.slice(i,i+400).forEach((x,j)=>{const index=i+j,ref=refs[index],snap=snaps[index],old=snap.exists()?snap.data():null;const mapFields={mapAssetPath:x.mapAssetPath||'',mapVersion:x.mapVersion||'',sourceUrls:[...new Set([...(old?.sourceUrls||[]),...(x.sourceUrls||[])])],customFields:{...(old?.customFields||{}),mapAssetStatus:x.customFields?.mapAssetStatus||'pending_layout_verification',mapSource:'F1DB · Jules Roy',mapSourceLicense:'CC BY 4.0',mapLayoutId:x.customFields?.mapLayoutId||null,mapSourceAssetUrl:x.customFields?.mapSourceAssetUrl||null},updatedAt:serverTimestamp()};if(old){batch.update(ref,mapFields);updated++;}else{batch.set(ref,{...x,...mapFields,createdAt:serverTimestamp(),seedVersion:CIRCUIT_SEED.schemaVersion,seedImportedAt:serverTimestamp()});created++;}});await batch.commit();}say(`${updated} meglévő rekord frissítve, ${created} hiányzó létrehozva. A 24 ellenőrzött SVG hivatkozása mentve; Sepang térképe továbbra is ellenőrzésre vár.`,'ok');await loadCircuits();}catch(e){console.error('2026 SVG sync failed:',e);say('Hiba a szinkronizálás közben: '+(e?.message||String(e)),'warn');}finally{btn.disabled=false;btn.textContent='2026-os SVG-hivatkozások frissítése';}});
$('newCircuit').onclick=()=>{clearCircuitForm();$('circuitId').focus();};
$('clearCircuit').onclick=clearCircuitForm;
$('circuitsBody').onclick=e=>{const b=e.target.closest('[data-edit-circuit]');if(b){const c=circuitRecords.find(x=>x.id===b.dataset.editCircuit);if(c)editCircuit(c);}};
$('saveCircuit').onclick=async()=>{try{const data=circuitFormData(),season=data.season,eventKey=$('circuitEvent').value||'',id=circuitVersionId(season,data.circuitId),existing=$('circuitDocId').value;if(existing&&existing!==id)throw Error('Az azonosító már mentett rekordnál nem módosítható. Hozz létre új pályarekordot.');const ref=doc(db,'circuitVersions',id),before=await getDoc(ref);if(before.exists()&&!existing&&!confirm('Már létezik ilyen pályaverzió. Felülírod a szezon adott pályájának adatait?'))return;data.eventKey=eventKey;data.createdAt=before.exists()?(before.data().createdAt||serverTimestamp()):serverTimestamp();await setDoc(ref,data,{merge:false});if(eventKey){const scheduleRef=doc(db,'officialSchedule',String(season)),ss=await getDoc(scheduleRef);if(ss.exists()){const list=ss.data().events||[],idx=list.findIndex(x=>String(x.key)===eventKey);if(idx>=0){list[idx]={...list[idx],circuitId:data.circuitId,circuitVersionId:id};await updateDoc(scheduleRef,{events:list,updatedAt:serverTimestamp()});}}}await loadCircuits();$('circuitDocId').value=id;msg('circuitStatus',`Mentve: ${id}${eventKey?' · naptári eseményhez rendelve':''}.`,'ok');}catch(e){msg('circuitStatus','Mentési hiba: '+e.message,'warn');}};
$('deleteCircuit').onclick=async()=>{const id=$('circuitDocId').value;if(!id)return msg('circuitStatus','Előbb válassz ki egy mentett pályaverziót.','warn');if(!confirm(`Törlöd a(z) ${id} szezonverziót? A másik szezon adatai nem változnak.`))return;try{const season=Number($('circuitSeason').value),scheduleRef=doc(db,'officialSchedule',String(season)),ss=await getDoc(scheduleRef);if(ss.exists()){const events=ss.data().events||[];let changed=false;const cleaned=events.map(ev=>{if(ev.circuitVersionId!==id)return ev;changed=true;const next={...ev};delete next.circuitVersionId;delete next.circuitId;return next;});if(changed)await updateDoc(scheduleRef,{events:cleaned,updatedAt:serverTimestamp()});}await deleteDoc(doc(db,'circuitVersions',id));clearCircuitForm();await loadCircuits();msg('circuitStatus',`${id} törölve; a hozzá kapcsolt naptári hivatkozás is leválasztva. A másik szezon rekordja érintetlen maradt.`,'ok');}catch(e){msg('circuitStatus','Törlési hiba: '+e.message,'warn');}};
$('copyCircuitSeason').onclick=async()=>{if($('circuitSeason').value!=='2027')return msg('circuitStatus','Az átemelés célja a 2027-es szezon. Válaszd ki a 2027-et.','warn');try{const snap=await getDocs(collection(db,'circuitVersions')),source=snap.docs.map(d=>({id:d.id,...d.data()})).filter(x=>Number(x.season)===2026);if(!source.length)throw Error('Nem található 2026-os pályakatalógus. Először a 2026-os adatokat kell feltölteni.');const target=source.map(x=>circuitVersionId(2027,x.circuitId));const existing=await Promise.all(target.map(id=>getDoc(doc(db,'circuitVersions',id))));const conflicts=existing.filter(x=>x.exists()).length;if(!confirm(`${source.length} db 2026-os pályaállapot másolása 2027-be. Már létező 2027-es rekord: ${conflicts} db. Ezeket a másolás kihagyja, nem írja felül. Folytatod?`))return;let copied=0,skipped=0;for(let i=0;i<source.length;i++){if(existing[i].exists()){skipped++;continue;}const old=source[i],newId=target[i];const data={...old,season:2027,sourceSeason:2026,sourceCircuitVersionId:old.id,copyStatus:'needs_2027_verification',createdAt:serverTimestamp(),updatedAt:serverTimestamp()};delete data.id;delete data.eventKey;await setDoc(doc(db,'circuitVersions',newId),data);copied++;}await loadCircuits();msg('circuitStatus',`Átemelés kész: ${copied} új 2027-es példány, ${skipped} meglévő rekord kihagyva. Minden átemelt rekord „2027-es ellenőrzés szükséges” státuszú; a 2026-os adat változatlan.`,'ok');}catch(e){msg('circuitStatus','Átemelési hiba: '+e.message,'warn');}};
async function loadCircuitGuide(){const season=$('circuitSeason').value,eventKey=$('circuitEvent').value;if(!eventKey)throw Error('Válassz versenynaptári eseményt.');const snap=await getDoc(doc(db,'circuitGuides',`${season}_${eventKey}`)),d=snap.exists()?snap.data():{};$('guideCharacter').value=d.character||'';$('guideTyres').value=d.tyreStress||'';$('guideOvertaking').value=d.overtaking||'';$('guideStrategy').value=d.strategy||'';$('guideFacts').value=d.facts||'';$('guideSources').value=(d.sourceUrls||[]).join('\n');msg('circuitStatus',snap.exists()?'A versenyhétvége-kalauz betöltve.':'Ehhez az eseményhez még nincs kalauz.','ok');}
$('loadGuide').onclick=()=>loadCircuitGuide().catch(e=>msg('circuitStatus',e.message,'warn'));
$('saveGuide').onclick=async()=>{try{const season=Number($('circuitSeason').value),eventKey=$('circuitEvent').value;if(!eventKey)throw Error('Válassz versenynaptári eseményt.');const guide={season,eventKey,character:$('guideCharacter').value.trim(),tyreStress:$('guideTyres').value.trim(),overtaking:$('guideOvertaking').value.trim(),strategy:$('guideStrategy').value.trim(),facts:$('guideFacts').value.trim(),sourceUrls:$('guideSources').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),updatedAt:serverTimestamp(),updatedBy:user?.email||''};await setDoc(doc(db,'circuitGuides',`${season}_${eventKey}`),guide,{merge:true});msg('circuitStatus',`A ${season} / ${eventKey} kalauz elmentve.`,'ok');}catch(e){msg('circuitStatus','Kalauz mentési hiba: '+e.message,'warn');}};
$('circuitEvent').onchange=()=>loadCircuitGuide().catch(e=>msg('circuitStatus',e.message,'warn'));
