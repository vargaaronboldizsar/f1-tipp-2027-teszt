import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, query, where } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
const ADMIN_EMAIL='vargaaron1994@gmail.com';
const firebaseConfig={apiKey:'AIzaSyC-QBlvnLLWjajTbu02zINRYT-b-mnKH-I',authDomain:'f1-tipp-2027-teszt.firebaseapp.com',projectId:'f1-tipp-2027-teszt',storageBucket:'f1-tipp-2027-teszt.firebasestorage.app',messagingSenderId:'933738803255',appId:'1:933738803255:web:2435d9402387acee300fb2'};
const app=initializeApp(firebaseConfig),auth=getAuth(app),db=getFirestore(app),provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
const $=id=>document.getElementById(id);let user=null,players=[],groups=[],selectedGroup=null,events=[],selectedEvent=null,importData=null;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let toastTimer=null;
function toast(s,kind=''){
  let el=$('adminToast');
  if(!el){el=document.createElement('div');el.id='adminToast';el.className='admin-toast';el.setAttribute('role','status');el.setAttribute('aria-live','polite');document.body.appendChild(el);}
  el.textContent=s;el.className='admin-toast '+(kind||'');el.classList.add('visible');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('visible'),6500);
}
function msg(id,s,kind=''){const el=$(id);if(el){el.textContent=s;el.className='status '+kind;}if(s)toast(s,kind);} 
// Minden gombnyomás azonnali visszajelzést kap; a végleges eredményt a művelet saját msg() hívása írja ki.
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled||b.dataset.tab)return;const label=(b.textContent||'Művelet').trim();toast(`${label} – feldolgozás folyamatban…`,'pending');},true);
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
onAuthStateChanged(auth,async u=>{
  user=u;
  if(!u){show(false);msg('loginStatus','Bejelentkezés szükséges.');return;}
  if(!admin(u)){show(false);msg('loginStatus',`Hozzáférés megtagadva. Csak ${ADMIN_EMAIL} használhatja.`,'warn');return;}
  show(true);$('accountEmail').textContent=u.email;
  // A javító saját betöltése nem függhet az áttekintés vagy a bannerek sikerétől.
  const core=await Promise.allSettled([loadPlayers(),loadGroups()]);
  const playerResult=core[0],groupResult=core[1];
  if(playerResult.status==='fulfilled'&&groupResult.status==='fulfilled'){
    fillSingleTipOptions();
  }else{
    const errors=[];
    if(playerResult.status==='rejected')errors.push('Játékosok: '+playerResult.reason.message);
    if(groupResult.status==='rejected')errors.push('Csoportok: '+groupResult.reason.message);
    msg('singleTipStatus','A játékos/csoport lista betöltése nem sikerült. '+errors.join(' | '),'warn');
  }
  loadSingleTipEvents().catch(e=>msg('singleTipStatus','Az eseménylista nem tölthető be: '+e.message,'warn'));
  const other=await Promise.allSettled([loadOverview(),loadEvents(),loadBanners()]);
  const failed=other.filter(x=>x.status==='rejected');
  if(failed.length){console.error('Admin részbetöltési hiba:',failed.map(x=>x.reason));msg('overviewStatus','Egyes admin adatok nem töltődtek be: '+failed.map(x=>x.reason?.message||x.reason).join(' | '),'warn');}
});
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
$('clearPlayer').onclick=()=>{['playerUid','playerName','playerEmail'].forEach(id=>$(id).value='');msg('playerStatus','Az űrlap kiürítve.','ok');};
$('savePlayer').onclick=async()=>{const btn=$('savePlayer');try{btn.disabled=true;msg('playerStatus','Játékos mentése folyamatban…','pending');const uid=$('playerUid').value.trim(),name=$('playerName').value.trim(),email=$('playerEmail').value.trim(),team=$('playerTeam').value;if(!uid||!name)throw Error('UID és megjelenített név kötelező.');if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Érvénytelen e-mail-cím.');await setDoc(doc(db,'leaderboard',uid),{username:name,displayName:name,team,updatedAt:serverTimestamp()},{merge:true});const profileData={username:name,displayName:name,team,updatedAt:serverTimestamp()};if(email)profileData.email=email;await setDoc(doc(db,'users',uid),profileData,{merge:true});await loadPlayers();await loadOverview();msg('playerStatus',`Sikeres mentés: ${name} ranglistarekordja és privát profilja frissült.`,'ok');}catch(e){msg('playerStatus','Játékos mentése sikertelen: '+e.message,'warn');}finally{btn.disabled=false;}};
async function loadGroups(){const snap=await getDocs(collection(db,'groups'));groups=snap.docs.map(d=>({id:d.id,...d.data()}));$('groupsBody').innerHTML=groups.map(g=>`<tr><td>${esc(g.name||g.id)}</td><td>${esc(g.season||'—')}</td><td><div class="actions"><button class="secondary" data-group="${esc(g.id)}">Kezelés</button><button class="danger" data-delete-group="${esc(g.id)}">Törlés</button></div></td></tr>`).join('')||'<tr><td colspan="3">Nincs csoport.</td></tr>';}
$('groupsBody').onclick=async e=>{const b=e.target.closest('[data-group]'),del=e.target.closest('[data-delete-group]');if(b){selectGroup(b.dataset.group);return;}if(del){const g=groups.find(x=>x.id===del.dataset.deleteGroup);if(!g)return;if(!confirm(`Biztosan törlöd a(z) „${g.name||g.id}” csoportot és az összes tag-/csoporttipp-rekordját? Ez nem vonható vissza.`))return;try{del.disabled=true;await deleteGroupCascade(g.id);if(selectedGroup?.id===g.id){selectedGroup=null;$('groupId').value='';$('membersBody').innerHTML='';}await Promise.all([loadGroups(),loadOverview()]);msg('groupMessage','A Firestore visszaellenőrizte: a csoport, tagjai és csoporttippjei törölve.','ok');}catch(err){msg('groupMessage','Csoport törlése sikertelen: '+err.message,'warn');}finally{del.disabled=false;}}};
async function selectGroup(id){selectedGroup=groups.find(g=>g.id===id);if(!selectedGroup)return;$('groupId').value=id;$('groupName').value=selectedGroup.name||'';$('groupSeason').value=String(selectedGroup.season||2027);$('groupState').value=selectedGroup.status==='closed'?'closed':'active';await loadMembers();}
async function loadMembers(){if(!selectedGroup)return;const snap=await getDocs(collection(db,'groups',selectedGroup.id,'members'));$('membersBody').innerHTML=snap.docs.map(d=>{const m=d.data();return`<tr><td>${esc(m.username||m.displayName||'—')}</td><td><span class="hint">${esc(d.id)}</span></td><td>${esc(m.role||'member')}</td><td><button class="danger" data-remove-member="${esc(d.id)}">Eltávolítás</button></td></tr>`;}).join('')||'<tr><td colspan="4">Nincs tag.</td></tr>';}
$('membersBody').onclick=async e=>{const b=e.target.closest('[data-remove-member]');if(!b||!selectedGroup)return;if(!confirm('Biztosan eltávolítod a tagot ebből a csoportból?'))return;try{await deleteDoc(doc(db,'groups',selectedGroup.id,'members',b.dataset.removeMember));await loadMembers();msg('groupMessage','A tag eltávolítása sikerült.','ok');}catch(err){msg('groupMessage','Tag eltávolítása sikertelen: '+err.message,'warn');}};
$('newGroup').onclick=()=>{selectedGroup=null;['groupId','groupName'].forEach(id=>$(id).value='');$('groupSeason').value='2027';$('groupState').value='active';$('membersBody').innerHTML='';msg('groupMessage','Új csoport űrlap előkészítve.','ok');};
$('saveGroup').onclick=async()=>{try{const id=$('groupId').value.trim(),name=$('groupName').value.trim(),season=Number($('groupSeason').value),status=$('groupState').value||'active';if(!name)throw Error('A csoportnév kötelező.');if(!id){const groupRef=doc(collection(db,'groups')),inviteCode=Math.random().toString(36).slice(2,8).toUpperCase(),batch=writeBatch(db);batch.set(groupRef,{name,season,status,createdBy:user.uid,createdByName:user.displayName||user.email,inviteCode,createdAt:serverTimestamp()});batch.set(doc(db,'groups',groupRef.id,'members',user.uid),{uid:user.uid,username:user.displayName||user.email,role:'admin',joinedAt:serverTimestamp()});await batch.commit();await loadGroups();await selectGroup(groupRef.id);msg('groupMessage','Új csoport létrehozva.','ok');}else{await updateDoc(doc(db,'groups',id),{name,season,status,adminUpdatedAt:serverTimestamp()});await loadGroups();selectedGroup=groups.find(g=>g.id===id);msg('groupMessage','Csoport mentve.','ok');}}catch(e){msg('groupMessage','Mentési hiba: '+e.message,'warn');}};
$('addMember').onclick=async()=>{try{if(!selectedGroup)throw Error('Előbb válassz csoportot.');const uid=$('memberUid').value.trim(),name=$('memberName').value.trim();if(!uid||!name)throw Error('UID és név kötelező.');await setDoc(doc(db,'groups',selectedGroup.id,'members',uid),{uid,username:name,role:'member',joinedAt:serverTimestamp(),adminAdded:true},{merge:true});$('memberUid').value='';$('memberName').value='';await loadMembers();msg('groupMessage','A játékos sikeresen hozzáadva a csoporthoz.','ok');}catch(e){msg('groupMessage','Tag hozzáadása sikertelen: '+e.message,'warn');}};

// Egyetlen tipp javítása vagy áthelyezése: csak a kiválasztott játékos egy eseményét érinti.
let singleTipLoaded=null;
function fillSingleTipOptions(){
  $('tipEditPlayer').innerHTML='<option value="">Válassz játékost</option>'+players.map(p=>`<option value="${esc(p.uid)}">${esc(p.username||p.displayName||p.uid)}</option>`).join('');
  $('tipEditGroup').innerHTML='<option value="">Válassz csoportot</option>'+groups.map(g=>`<option value="${esc(g.id)}">${esc(g.name||g.id)}</option>`).join('');
}
async function loadSingleTipEvents(){
  const season=$('tipEditSeason').value;
  const snap=await getDoc(doc(db,'officialSchedule',String(season)));
  if(!snap.exists())throw Error(`Hiányzik az officialSchedule/${season}.`);
  const list=snap.data().events||[];
  const options='<option value="">Válassz eseményt</option>'+list.map(ev=>`<option value="${esc(ev.key)}">${esc(ev.name||ev.raceName||ev.key)}${ev.sprint?' · Sprint':' · GP'}</option>`).join('');
  $('tipEditSourceEvent').innerHTML=options;$('tipEditTargetEvent').innerHTML=options;
  singleTipLoaded=null;
  ['tipEditPoleDriver','tipEditPoleTime','tipEditWinner'].forEach(id=>$(id).value='');
  msg('singleTipStatus',`${list.length} esemény betöltve a ${season}-os szezonból. Válaszd ki a jelenlegi eseményt és töltsd be a tippet.`,'ok');
}
$('refreshSingleTipLists').onclick=async()=>{
  const btn=$('refreshSingleTipLists');
  try{
    btn.disabled=true;msg('singleTipStatus','Játékosok, csoportok és események frissítése…','pending');
    await Promise.all([loadPlayers(),loadGroups()]);
    fillSingleTipOptions();
    await loadSingleTipEvents();
    msg('singleTipStatus',`${players.length} játékos és ${groups.length} csoport betöltve. Válaszd ki a javítandó tippet.`,'ok');
  }catch(e){msg('singleTipStatus','Lista frissítése sikertelen: '+e.message,'warn');}
  finally{btn.disabled=false;}
};
$('tipEditSeason').onchange=()=>loadSingleTipEvents().catch(e=>msg('singleTipStatus','Eseménylista betöltése sikertelen: '+e.message,'warn'));
$('loadSingleTip').onclick=async()=>{
  const btn=$('loadSingleTip');
  try{
    btn.disabled=true;
    const uid=$('tipEditPlayer').value,sourceKey=$('tipEditSourceEvent').value,groupId=$('tipEditGroup').value;
    if(!uid||!sourceKey||!groupId)throw Error('Válassz játékost, jelenlegi eseményt és célcsoportot.');
    const member=await getDoc(doc(db,'groups',groupId,'members',uid));
    if(!member.exists())throw Error('A kiválasztott játékos nem tagja a célcsoportnak.');
    const snap=await getDoc(doc(db,'users',uid,'tips',sourceKey));
    if(!snap.exists())throw Error('Ehhez a játékoshoz ezen az eseményen nem található személyes tipp.');
    const tip=snap.data()||{};
    const groupTipSnap=await getDoc(doc(db,'groups',groupId,'tips',`${uid}_${sourceKey}`));
    const groupTip=groupTipSnap.exists()?groupTipSnap.data():null;
    const mismatch=groupTip&&(['poleDriver','poleTime','winnerDriver'].some(k=>String(groupTip[k]||'')!==String(tip[k]||'')));
    $('tipEditPoleDriver').value=tip.poleDriver||'';$('tipEditPoleTime').value=tip.poleTime||'';$('tipEditWinner').value=tip.winnerDriver||'';
    $('tipEditTargetEvent').value=sourceKey;
    singleTipLoaded={uid,sourceKey,groupId,tip,member:member.data()||{}};
    const p=players.find(x=>x.uid===uid);
    msg('singleTipStatus',`Tipp betöltve: ${p?.username||p?.displayName||uid} · ${$('tipEditSourceEvent').selectedOptions[0]?.textContent}.${mismatch?' FIGYELEM: a személyes és csoportmásolat eltér; mentéskor mindkettőt egységesítem.':''}`,'ok');
  }catch(e){singleTipLoaded=null;msg('singleTipStatus','Betöltési hiba: '+e.message,'warn');}
  finally{btn.disabled=false;}
};
$('saveSingleTip').onclick=async()=>{
  const btn=$('saveSingleTip');
  try{
    btn.disabled=true;
    if(!singleTipLoaded)throw Error('Előbb töltsd be a javítandó tippet.');
    const {uid,sourceKey,groupId,tip}=singleTipLoaded;
    if($('tipEditPlayer').value!==uid||$('tipEditSourceEvent').value!==sourceKey||$('tipEditGroup').value!==groupId)throw Error('A játékos, az eredeti esemény vagy a csoport megváltozott. Töltsd be újra a tippet.');
    const targetKey=$('tipEditTargetEvent').value;
    if(!targetKey)throw Error('Válaszd ki a helyes eseményt.');
    const season=Number($('tipEditSeason').value);
    const scheduleSnap=await getDoc(doc(db,'officialSchedule',String(season)));
    if(!scheduleSnap.exists())throw Error(`Hiányzik az officialSchedule/${season}.`);
    const targetEvents=scheduleSnap.data().events||[];
    const targetEvent=targetEvents.find(e=>String(e.key)===targetKey),sourceEvent=targetEvents.find(e=>String(e.key)===sourceKey);
    if(!targetEvent||!sourceEvent)throw Error('Az eredeti vagy a cél esemény nem található a szezon naptárában.');
    const poleDriver=$('tipEditPoleDriver').value.trim().toLowerCase();
    const poleTime=$('tipEditPoleTime').value.trim();
    const winnerDriver=$('tipEditWinner').value.trim().toLowerCase();
    if(poleTime&&parseTime(poleTime)===null)throw Error('A pole-idő formátuma legyen m:ss.SSS, például 1:32.456.');
    if(!poleDriver&&!poleTime&&!winnerDriver)throw Error('Legalább egy tippmező legyen kitöltve.');
    const memberCheck=await getDoc(doc(db,'groups',groupId,'members',uid));
    if(!memberCheck.exists())throw Error('A játékos már nem tagja a kiválasztott csoportnak.');
    const p=players.find(x=>x.uid===uid),g=groups.find(x=>x.id===groupId);
    const playerName=p?.username||p?.displayName||memberCheck.data()?.username||'Játékos';
    const groupUsername=memberCheck.data()?.username||memberCheck.data()?.displayName||playerName;
    const targetTip={
      ...tip,uid,raceId:targetKey,eventKey:targetKey,
      raceName:targetEvent.name||targetEvent.raceName||targetKey,
      eventType:targetEvent.sprint?'sprint':'gp',season,year:season,
      poleDriver,poleTime,winnerDriver,updatedAt:serverTimestamp(),
      manuallyCorrected:true,manuallyCorrectedAt:serverTimestamp()
    };
    const sourcePersonalRef=doc(db,'users',uid,'tips',sourceKey);
    const targetPersonalRef=doc(db,'users',uid,'tips',targetKey);
    const targetGroupRef=doc(db,'groups',groupId,'tips',`${uid}_${targetKey}`);
    const move=sourceKey!==targetKey;
    // A nyilvános statisztika a csoport teljes tips kollekcióját olvassa.
    // Régi importokból maradhatott azonos uid/raceId párosú, eltérő dokumentumazonosítójú másolat.
    // Ezek miatt a kliens a régi rekordot választhatja ki deduplikáláskor. Mentés előtt feltérképezzük.
    const allGroupTips=await getDocs(collection(db,'groups',groupId,'tips'));
    const duplicates=allGroupTips.docs.filter(d=>{
      const data=d.data()||{};
      const docId=d.id;
      const samePlayer=(data.uid===uid)||docId.startsWith(`${uid}_`);
      const sameEvent=String(data.raceId||data.eventKey||docId.slice(uid.length+1))===targetKey;
      return samePlayer&&sameEvent&&docId!==`${uid}_${targetKey}`;
    });
    const description=`Játékos: ${playerName}\nCsoport: ${g?.name||groupId}\n${sourceEvent.name||sourceKey} → ${targetEvent.name||targetKey}\nPole: ${poleDriver||'—'}\nPole-idő: ${poleTime||'—'}\nGyőztes: ${winnerDriver||'—'}\n${move?'A régi esemény személyes és csoporttippje törlődik.':''}\nAz esetleges régi, duplikált csoportmásolatokat is eltávolítjuk: ${duplicates.length}.`;
    if(!confirm(`Biztosan mented ezt az egyetlen tippet?\n\n${description}\n\nMás eseményhez tartozó tippek nem módosulnak.`))return;
    const batch=writeBatch(db);
    batch.set(targetPersonalRef,targetTip,{merge:true});
    batch.set(targetGroupRef,{...targetTip,uid,username:groupUsername,groupId},{merge:true});
    for(const d of duplicates)batch.delete(d.ref);
    if(move){
      batch.delete(sourcePersonalRef);
      // A forrás esemény összes régi, az adott játékoshoz tartozó csoportmásolatát eltávolítjuk.
      const sourceDuplicates=allGroupTips.docs.filter(d=>{
        const data=d.data()||{},docId=d.id;
        return ((data.uid===uid)||docId.startsWith(`${uid}_`)) &&
          String(data.raceId||data.eventKey||docId.slice(uid.length+1))===sourceKey;
      });
      for(const d of sourceDuplicates)batch.delete(d.ref);
      batch.delete(doc(db,'users',uid,'scores',sourceKey));
      batch.delete(doc(db,'eventScores',`${uid}_${sourceKey}`));
    }
    await batch.commit();
    const [personalCheck,groupCheck,afterGroupTips]=await Promise.all([
      getDoc(targetPersonalRef),getDoc(targetGroupRef),getDocs(collection(db,'groups',groupId,'tips'))
    ]);
    const matches=s=>s.exists()&&s.data().poleDriver===poleDriver&&s.data().poleTime===poleTime&&s.data().winnerDriver===winnerDriver&&String(s.data().raceId||s.data().eventKey)===targetKey;
    const matchingGroupRecords=afterGroupTips.docs.filter(d=>{
      const data=d.data()||{};
      return data.uid===uid&&String(data.raceId||data.eventKey)===targetKey;
    });
    if(!matches(personalCheck)||!matches(groupCheck)||matchingGroupRecords.length!==1||!matches({exists:()=>true,data:()=>matchingGroupRecords[0]?.data()||{}})){
      throw Error(`Mentés után eltérés maradt. Személyes rekord: ${personalCheck.exists()?'megvan':'hiányzik'}; célcsoport rekord: ${groupCheck.exists()?'megvan':'hiányzik'}; azonos eseményű csoportmásolatok: ${matchingGroupRecords.length}. Nem jelölöm sikeresnek.`);
    }
    if(move){
      const [oldPersonal,oldGroupTips]=await Promise.all([
        getDoc(sourcePersonalRef),getDocs(collection(db,'groups',groupId,'tips'))
      ]);
      const oldGroupRecords=oldGroupTips.docs.filter(d=>{
        const data=d.data()||{};
        return data.uid===uid&&String(data.raceId||data.eventKey)===sourceKey;
      });
      if(oldPersonal.exists()||oldGroupRecords.length)throw Error('Az új tipp mentése sikerült, de a régi eseményhez még maradt rekord.');
    }
    singleTipLoaded={...singleTipLoaded,sourceKey:targetKey,tip:targetTip};
    $('tipEditSourceEvent').value=targetKey;$('tipEditTargetEvent').value=targetKey;
    msg('singleTipStatus',`Sikeres javítás: ${playerName} tippje frissült. Személyes rekord és pontosan 1 csoportmásolat visszaellenőrizve. ${duplicates.length?'Régi duplikált csoportmásolat törölve. ':''}${season===2026?'Most futtasd újra a 2026-os pontozást.':''}`,'ok');
  }catch(e){msg('singleTipStatus','Tippjavítási hiba: '+e.message,'warn');}
  finally{btn.disabled=false;}
};

async function loadEvents(){const season=Number($('season').value),snap=await getDoc(doc(db,'officialSchedule',String(season)));if(!snap.exists())throw Error('Hiányzik officialSchedule/'+season);events=snap.data().events||[];$('event').innerHTML='<option value="">Válassz eseményt</option>'+events.map(ev=>`<option value="${esc(ev.key)}">${esc(ev.name||ev.raceName||ev.key)}</option>`).join('');$('eventMeta').textContent=`${events.length} esemény · ${snap.data().source||'Firestore'}`;selectedEvent=null;clearResult();}
function clearResult(){['poleDriverId','poleDriverName','poleTime','winnerDriverId','winnerDriverName'].forEach(id=>$(id).value='');}
$('season').onchange=()=>loadEvents().catch(e=>msg('adminStatus',e.message,'warn'));$('event').onchange=async()=>{const key=$('event').value;selectedEvent=events.find(x=>String(x.key)===key)||null;if(!selectedEvent){clearResult();return;}const s=await getDoc(doc(db,'officialResults',key)),d=s.exists()?s.data():{},q=(d.qualifying||[]).find(x=>+x.position===1),r=(d.results||[]).find(x=>+x.position===1),pd=q?.Driver||{},wd=r?.Driver||{};$('poleDriverId').value=pd.driverId||'';$('poleDriverName').value=`${pd.givenName||''} ${pd.familyName||''}`.trim();$('poleTime').value=q?.Q3||q?.SQ3||q?.Q2||q?.SQ2||'';$('winnerDriverId').value=wd.driverId||'';$('winnerDriverName').value=`${wd.givenName||''} ${wd.familyName||''}`.trim();$('eventMeta').textContent=`${selectedEvent.name||key} · ${selectedEvent.date||''}`;};$('deleteResultButton').onclick=async()=>{if(!selectedEvent) return msg('adminStatus','Előbb válassz eseményt.','warn');const key=String(selectedEvent.key);if(!confirm(`Törlöd a(z) ${selectedEvent.name||key} hivatalos eredményét és az ehhez az eseményhez tárolt pontszámokat? A leadott tippek megmaradnak.`))return;try{await deleteDoc(doc(db,'officialResults',key));await deleteEventScores(key);clearResult();msg('adminStatus','Hivatalos eredmény és kapcsolódó pontszámok törölve. A tippek megmaradtak.','ok');}catch(e){msg('adminStatus','Törlés sikertelen: '+e.message,'warn');}};$('reloadButton').onclick=()=>loadEvents().then(()=>loadOverview()).catch(e=>msg('adminStatus',e.message,'warn'));
async function recalculate(ev,official,seasonOverride){
  const season=Number(seasonOverride ?? $('season').value),eventKey=String(ev.key);
  const roster=(await getDocs(collection(db,'leaderboard'))).docs.map(d=>({uid:d.id,...d.data()}));
  if(!roster.length)throw Error('A leaderboard üres.');
  const tips=await Promise.all(roster.map(async p=>{const s=await getDoc(doc(db,'users',p.uid,'tips',eventKey));return{p,t:s.exists()?s.data():null};}));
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
// 2026: külön, visszafogott újrapontozás. Csak olyan játékoshoz ír, akinek van tippje;
// a hiányzó tippekhez tartozó meglévő pontokat nem törli. A 2027-es logikát nem érinti.
let prepared2026Recalc=null;
function firstDriverId(rows){const row=(rows||[]).find(x=>Number(x.position)===1);return String(row?.Driver?.driverId||'').trim();}
function firstPoleTime(rows){const row=(rows||[]).find(x=>Number(x.position)===1);return String(row?.Q3||row?.SQ3||row?.Q2||row?.SQ2||'').trim();}
async function prepare2026Recalc(){
  if(Number($('season').value)!==2026)throw Error('A szezonválasztóban előbb állítsd be a 2026-os szezont.');
  const scheduleSnap=await getDoc(doc(db,'officialSchedule','2026'));
  if(!scheduleSnap.exists())throw Error('Hiányzik az officialSchedule/2026.');
  const seasonEvents=scheduleSnap.data().events||[];
  if(!seasonEvents.length)throw Error('Az officialSchedule/2026 üres.');
  const rosterSnap=await getDocs(collection(db,'leaderboard'));
  if(rosterSnap.empty)throw Error('A leaderboard üres.');
  const roster=rosterSnap.docs.map(d=>({uid:d.id,...d.data()}));
  const ready=[],skipped=[];let tipCount=0;
  for(const ev of seasonEvents){
    const key=String(ev.key||'');if(!key){skipped.push('Ismeretlen eseményazonosító');continue;}
    const resultSnap=await getDoc(doc(db,'officialResults',key));
    if(!resultSnap.exists()){skipped.push(`${ev.name||key}: nincs hivatalos eredmény`);continue;}
    const raw=resultSnap.data()||{};
    const official={
      poleDriverId:firstDriverId(raw.qualifying),
      poleTime:firstPoleTime(raw.qualifying),
      winnerDriverId:firstDriverId(raw.results)
    };
    // Részleges hivatalos eredménynél csak a ténylegesen ismert kategóriákat pontozzuk.
    // Például sprintnél, ha a futamgyőztes ismert, de nincs hivatalos pole-idő, a győztesért járó 2 pont akkor is kiosztható.
    official.validPoleTime=parseTime(official.poleTime)!==null;
    official.available={
      poleDriver:!!official.poleDriverId,
      poleTime:official.validPoleTime,
      winner:!!official.winnerDriverId
    };
    if(!official.available.poleDriver&&!official.available.poleTime&&!official.available.winner){
      skipped.push(`${ev.name||key}: nincs pontozható hivatalos eredménykategória`);continue;
    }
    const tipped=[];
    for(const player of roster){
      const tipSnap=await getDoc(doc(db,'users',player.uid,'tips',key));
      if(tipSnap.exists())tipped.push({player,tip:tipSnap.data()||{}});
    }
    if(!tipped.length){skipped.push(`${ev.name||key}: nincs személyes tipp`);continue;}
    ready.push({ev,key,official,tipped});tipCount+=tipped.length;
  }
  return {ready,skipped,tipCount,rosterCount:roster.length,eventCount:seasonEvents.length};
}
$('preview2026RecalcButton').onclick=async()=>{
  const btn=$('preview2026RecalcButton');btn.disabled=true;$('run2026RecalcButton').disabled=true;
  try{
    prepared2026Recalc=await prepare2026Recalc();
    const p=prepared2026Recalc;
    const lines=p.ready.map(x=>{
      const a=x.official.available;
      const missing=[!a.poleDriver?'pole-versenyző':null,!a.poleTime?'pole-idő':null,!a.winner?'futamgyőztes':null].filter(Boolean);
      return `✓ ${x.ev.name||x.key}: ${x.tipped.length} játékos${missing.length?` (részleges eredmény; kihagyva: ${missing.join(', ')})`:''}`;
    }).concat(p.skipped.map(x=>`– ${x}`));
    msg('recalc2026Status',`2026-es előnézet kész.\n${p.ready.length}/${p.eventCount} eseményen van pontozható hivatalos eredmény · ${p.tipCount} tipp · ${p.rosterCount} ranglistás játékos.\nA részleges eredményű eseményeknél csak az ismert kategóriák kapnak pontot.\n\n${lines.join('\n')}\n\nA művelet csak a meglévő 2026-os tippekhez készít pontrekordokat; 2027-et és a tippeket nem módosítja.`,'ok');
    $('run2026RecalcButton').disabled=!p.tipCount;
  }catch(e){prepared2026Recalc=null;msg('recalc2026Status','Előnézeti hiba: '+e.message,'warn');}
  finally{btn.disabled=false;}
};
$('run2026RecalcButton').onclick=async()=>{
  if(!prepared2026Recalc) return msg('recalc2026Status','Előbb készíts előnézetet.','warn');
  const p=prepared2026Recalc;
  if(!confirm(`2026-os újrapontozás indítása?\n\n${p.ready.length} esemény, ${p.tipCount} személyes tipp.\nA 2026-os szabály: pole-találat 1 pont, legközelebbi pole-idő 1 pont, futamgyőztes 2 pont, mindhárom együtt +1 pont.\nHiányzó hivatalos kategória esetén a többi ismert kategória ettől még pontozódik.\n\nA tippek nem változnak. A 2027-es szezonhoz nem nyúl. Folytatod?`))return;
  const btn=$('run2026RecalcButton');btn.disabled=true;$('preview2026RecalcButton').disabled=true;
  try{
    const writes=[];let scored=0;
    for(const item of p.ready){
      const {ev,key,official,tipped}=item;
      const actual=official.validPoleTime?parseTime(official.poleTime):null;
      const valid=actual===null?[]:tipped.map(x=>parseTime(x.tip.poleTime)).filter(x=>x!==null);
      const closest=valid.length?Math.min(...valid.map(x=>Math.abs(x-actual))):null;
      for(const {player,tip} of tipped){
        const polePoints=official.available.poleDriver&&tip.poleDriver===official.poleDriverId?1:0;
        const guessed=parseTime(tip.poleTime);
        const timePoints=official.available.poleTime&&guessed!==null&&closest!==null&&Math.abs(guessed-actual)===closest?1:0;
        const winnerPoints=official.available.winner&&tip.winnerDriver===official.winnerDriverId?2:0;
        // A +1 bónusz csak akkor járhat, ha mindhárom hivatalos kategória ismert és mindhárom találat.
        const bonus=official.available.poleDriver&&official.available.poleTime&&official.available.winner&&polePoints===1&&timePoints===1&&winnerPoints===2?1:0;
        const points=polePoints+timePoints+winnerPoints+bonus;
        const common={uid:player.uid,username:player.username||player.displayName||'Játékos',raceId:key,eventKey:key,raceName:ev.name||ev.raceName||key,eventType:ev.sprint?'sprint':'gp',season:2026,year:2026,polePoints,timePoints,winnerPoints,bonus,total:points,totalPoints:points,points,availableComponents:official.available,partialResult:!(official.available.poleDriver&&official.available.poleTime&&official.available.winner),scoringVersion:'2026-legacy-v2-partial-results',scoredAt:serverTimestamp(),source:'admin-2026-season-recalculation'};
        writes.push({ref:doc(db,'users',player.uid,'scores',key),data:common});
        writes.push({ref:doc(db,'eventScores',`${player.uid}_${key}`),data:common});scored++;
      }
    }
    for(let i=0;i<writes.length;i+=400){const batch=writeBatch(db);for(const w of writes.slice(i,i+400))batch.set(w.ref,w.data,{merge:true});await batch.commit();}
    // Visszaolvasás: csak akkor jelezzünk sikert, ha a publikus ranglistarekordok is olvashatók.
    let verified=0;for(const item of p.ready){for(const {player} of item.tipped){const snap=await getDoc(doc(db,'eventScores',`${player.uid}_${item.key}`));if(snap.exists()&&Number(snap.data().season)===2026)verified++;}}
    if(verified!==scored)throw Error(`A visszaellenőrzés eltérést talált: ${verified}/${scored} publikus pontrekord olvasható.`);
    msg('recalc2026Status',`2026-os újrapontozás sikeres. ${scored} játékos–esemény pontozva, ${verified} publikus rekord visszaellenőrizve. A tippek és a 2027-es adatok változatlanok.`,'ok');
    prepared2026Recalc=null;$('run2026RecalcButton').disabled=true;
  }catch(e){msg('recalc2026Status','Újrapontozási hiba: '+e.message,'warn');}
  finally{$('preview2026RecalcButton').disabled=false;}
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
function renderAronPreview(){
 const rows=importData.rows,evs=importData.events,memberGroups=importData.memberGroups||[];
 const opts=evs.map(e=>`<option value="${esc(e.key)}">${esc((e.name||e.raceName||e.key)+(e.sprint?' · Sprint':' · GP'))}</option>`).join('');
 const groupOpts=memberGroups.map(g=>`<option value="${esc(g.id)}">${esc(g.name||g.id)}</option>`).join('');
 $('importPreview').innerHTML=`<div class="hint">Beolvasott tipprekordok: ${rows.length}. A biztonság kedvéért minden eseményt kézzel kell hozzárendelni; automatikus, bizonytalan párosítás nincs.</div><div class="field"><label for="aronTargetGroup">Célcsoport – kizárólag ide kerülnek a csoporttippek</label><select id="aronTargetGroup"><option value="">— válassz csoportot —</option>${groupOpts}</select></div><div class="tablewrap"><table style="min-width:850px"><thead><tr><th>Excel esemény</th><th>APEX esemény</th><th>Pole idő</th><th>Pole versenyző</th><th>Futamgyőztes</th><th>Megjegyzés</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${esc(r.label)}</td><td><select data-import-event="${i}"><option value="">— válassz —</option>${opts}</select></td><td>${esc(r.poleTime||'—')}</td><td>${esc(r.poleDriver||'—')}</td><td>${esc(r.winnerDriver||'—')}</td><td>${esc(r.note||'')}</td></tr>`).join('')}</tbody></table></div><p class="hint">A személyes tippek Áron bejelentkezett UID-jához kerülnek. A csoportmásolat kizárólag a fent kiválasztott csoportba kerül. A meglévő tippek azonos eseményazonosítón felülíródhatnak.</p>`;
}
$('previewImport').onclick=async()=>{
 try{
  const f=$('importFile').files[0];if(!f)throw Error('Válassz fájlt.');
  const type=$('importType').value;
  if(type==='aron2026xlsx'){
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
    const rawTime=line[16],rawPole=line[18],rawWinner=line[20];
    const poleTime=importPoleTime(rawTime),poleDriver=importDriverId(rawPole),winnerDriver=importDriverId(rawWinner);
    if(!poleTime&&!poleDriver&&!winnerDriver)continue;
    rows.push({sourceRow:ri+1,label,poleTime,poleDriver,winnerDriver,eventKey:'',note:label.toLowerCase().includes('maláj')?'★ Maláj pótfutam – külön eseményként kezelendő':'Esemény kézi hozzárendelése szükséges'});
   }
   if(!rows.length)throw Error('Nem találtam Áronhoz tartozó tippeket a Q/S/U oszlopokban.');
   const groupsSnap=await getDocs(collection(db,'groups')),memberGroups=[];
   for(const g of groupsSnap.docs){const m=await getDoc(doc(db,'groups',g.id,'members',user.uid));if(m.exists())memberGroups.push({id:g.id,name:g.data().name||g.id,username:m.data().username||m.data().displayName||user.displayName||'Áron'});}
   if(!memberGroups.length)throw Error('A bejelentkezett fiók egyik csoportban sem tag.');
   importData={mode:'aron2026xlsx',rows,events:evs,memberGroups};
   renderAronPreview();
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
  if(importData?.mode==='aron2026xlsx'){
   const rows=importData.rows.map((r,i)=>({...r,eventKey:$('importPreview').querySelector(`[data-import-event="${i}"]`)?.value||''}));
   const missing=rows.filter(r=>!r.eventKey);if(missing.length)throw Error(`Nincs esemény hozzárendelve: ${missing.map(x=>x.label).join(', ')}`);
   const unique=new Set(rows.map(r=>r.eventKey));if(unique.size!==rows.length)throw Error('Két Excel-sor ugyanahhoz az APEX-eseményhez lett rendelve. Javítsd a párosítást.');
   if(user.email?.toLowerCase()!=='vargaaron1994@gmail.com')throw Error('A bejelentkezett e-mail nem Áron engedélyezett fiókja.');
   const profileSnap=await getDoc(doc(db,'users',user.uid));
   if(profileSnap.exists()&&profileSnap.data().email&&String(profileSnap.data().email).toLowerCase()!==user.email.toLowerCase())throw Error('A users profil e-mailje nem egyezik a bejelentkezett fiókkal; import leállítva.');
   const targetGroupId=$('aronTargetGroup')?.value||'';if(!targetGroupId)throw Error('Válassz ki pontosan egy célcsoportot.');
   const targetGroup=importData.memberGroups.find(g=>g.id===targetGroupId);if(!targetGroup)throw Error('A kiválasztott csoportban a bejelentkezett fiók nem tag.');
   const memberCheck=await getDoc(doc(db,'groups',targetGroupId,'members',user.uid));if(!memberCheck.exists())throw Error('A csoporttagság időközben megváltozott; import leállítva.');
   const summary=rows.map(r=>`${r.label} → ${importData.events.find(e=>String(e.key)===r.eventKey)?.name||r.eventKey}: ${[r.poleTime&&'pole idő',r.poleDriver&&'pole versenyző',r.winnerDriver&&'győztes'].filter(Boolean).join(', ')}`).join('\n');
   if(!confirm(`Áron 2026-os tippjeinek importja.\n\nBejelentkezett fiók: ${user.email}\nCélcsoport: ${targetGroup.name}\n${rows.length} esemény.\nA meglévő személyes és a kiválasztott csoport tippjei az érintett eseményeken FELÜLÍRÓDNAK.\n\n${summary}\n\nFolytatod?`))return;
   const writes=[];
   for(const r of rows){
    const ev=importData.events.find(e=>String(e.key)===r.eventKey);if(!ev)throw Error('Ismeretlen eseményazonosító: '+r.eventKey);
    const tip={raceId:r.eventKey,raceName:r.label.toLowerCase().includes('maláj')?'★ Maláj (Bahrein) – pótfutam':(ev.name||ev.raceName||r.label),eventType:ev.sprint?'sprint':'gp',poleDriver:r.poleDriver||'',poleTime:r.poleTime||'',winnerDriver:r.winnerDriver||'',updatedAt:serverTimestamp(),importSource:'F1 barátok tippverseny',importSeason:2026,...(r.label.toLowerCase().includes('maláj')?{historicalNote:'A 2026-os Bahrein helyett Malajziában rendezett pótfutam; nem azonos a jövőbeni Bahreini Nagydíjjal.'}:{})};
    writes.push({ref:doc(db,'users',user.uid,'tips',r.eventKey),data:tip});
    writes.push({ref:doc(db,'groups',targetGroupId,'tips',`${user.uid}_${r.eventKey}`),data:{...tip,uid:user.uid,username:targetGroup.username,groupId:targetGroupId}});
   }
   for(let i=0;i<writes.length;i+=450){const batch=writeBatch(db);for(const w of writes.slice(i,i+450))batch.set(w.ref,w.data,{merge:true});await batch.commit();}
   const checks=await Promise.all(rows.map(async r=>{const p=await getDoc(doc(db,'users',user.uid,'tips',r.eventKey));return p.exists()&&p.data().importSource==='F1 barátok tippverseny';}));
   const groupChecks=await Promise.all(rows.map(r=>getDoc(doc(db,'groups',targetGroupId,'tips',`${user.uid}_${r.eventKey}`))));
   if(checks.some(x=>!x)||groupChecks.some(x=>!x.exists()||x.data().importSource!=='F1 barátok tippverseny'))throw Error('Az import lefutott, de az utóellenőrzés legalább egy személyes vagy célcsoportos rekordnál hibát talált. Ellenőrizd a jogosultságokat és az adatokat.');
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
