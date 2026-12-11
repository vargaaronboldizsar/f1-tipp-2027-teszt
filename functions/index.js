const crypto = require('node:crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
initializeApp();
const db = getFirestore();
const hashEmail = email => crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
async function commitInChunks(writes) {
  for (let i=0; i<writes.length; i+=400) {
    const batch = db.batch();
    for (const w of writes.slice(i,i+400)) {
      if (w.delete) batch.delete(w.ref); else batch.set(w.ref,w.data,{merge:w.merge === true});
    }
    await batch.commit();
  }
}
exports.claim2026Import = onCall({ region: 'us-central1', maxInstances: 10 }, async request => {
  const auth = request.auth;
  if (!auth?.uid || !auth.token?.email) throw new HttpsError('unauthenticated','Jelentkezz be az APEX-fiókodba.');
  if (auth.token.email_verified !== true) throw new HttpsError('failed-precondition','A 2026-os tippek átvételéhez igazold az e-mail-címedet.');
  const email = String(auth.token.email).trim().toLowerCase();
  const pendingRef = db.doc(`pending2026Imports/${hashEmail(email)}`);
  const pendingSnap = await pendingRef.get();
  if (!pendingSnap.exists) return { claimed:false, reason:'no-pending-import' };
  const pending = pendingSnap.data();
  if (pending.email !== email || Number(pending.season) !== 2026) throw new HttpsError('permission-denied','Az import nem ehhez az ellenőrzött e-mail-címhez tartozik.');
  if (pending.status === 'claimed') {
    if (pending.claimedUid !== auth.uid) throw new HttpsError('already-exists','Ezt a 2026-os importot már egy másik fiókhoz kapcsolták.');
    // Ha egy korábbi futás az átvitel után, de a takarítás előtt szakadt meg,
    // az ismételt hívás befejezi az ideiglenes rekordok eltávolítását.
    const claimedPlaceholder = pending.placeholderUid;
    if (claimedPlaceholder && String(claimedPlaceholder).startsWith('pending-')) {
      const claimedRef = db.doc(`users/${claimedPlaceholder}`);
      const [oldTips,oldScores,oldSeason] = await Promise.all([
        claimedRef.collection('tips').get(), claimedRef.collection('scores').get(), claimedRef.collection('seasonPredictions').get()
      ]);
      const cleanup = [...oldTips.docs,...oldScores.docs,...oldSeason.docs].map(d=>({ref:d.ref,delete:true}));
      cleanup.push({ref:claimedRef,delete:true},{ref:db.doc(`leaderboard/${claimedPlaceholder}`),delete:true});
      await commitInChunks(cleanup);
    }
    return { claimed:false, alreadyClaimed:true };
  }
  const placeholderUid = pending.placeholderUid;
  if (!placeholderUid || !String(placeholderUid).startsWith('pending-')) throw new HttpsError('failed-precondition','Érvénytelen import-azonosító.');
  const placeholderRef = db.doc(`users/${placeholderUid}`);
  const realUserRef = db.doc(`users/${auth.uid}`);
  const [tipsSnap,scoresSnap,seasonSnap,profileSnap] = await Promise.all([
    placeholderRef.collection('tips').get(), placeholderRef.collection('scores').get(),
    placeholderRef.collection('seasonPredictions').get(), realUserRef.get()
  ]);
  const profile = profileSnap.exists ? profileSnap.data() : {};
  const displayName = profile.username || profile.displayName || pending.playerName;
  const writes = [];
  // A meglévő profil mezőit (team, avatar, beállítások stb.) megőrizzük.
  writes.push({ref:realUserRef,data:{email,username:profile.username || displayName,displayName:profile.displayName || displayName,updatedAt:FieldValue.serverTimestamp()},merge:true});
  for (const d of tipsSnap.docs) writes.push({ref:realUserRef.collection('tips').doc(d.id),data:{...d.data(),uid:auth.uid,updatedAt:FieldValue.serverTimestamp()}});
  for (const d of scoresSnap.docs) {
    const score={...d.data(),uid:auth.uid,username:displayName};
    writes.push({ref:realUserRef.collection('scores').doc(d.id),data:score});
    if (d.id.startsWith('season-bonus-')) writes.push({ref:db.doc(`bonusScores/${auth.uid}_2026`),data:{uid:auth.uid,username:displayName,season:2026,points:Number(score.points||0),type:'season-predictions',source:'workbook-2026'}});
    else writes.push({ref:db.doc(`eventScores/${auth.uid}_${d.id}`),data:score});
  }
  for (const d of seasonSnap.docs) writes.push({ref:realUserRef.collection('seasonPredictions').doc(d.id),data:{...d.data(),uid:auth.uid}});
  const placeholderRoster = await db.doc(`leaderboard/${placeholderUid}`).get();
  const roster = placeholderRoster.exists ? placeholderRoster.data() : {};
  writes.push({ref:db.doc(`leaderboard/${auth.uid}`),data:{...roster,username:displayName,displayName,season:2026,pendingRegistration:false,updatedAt:FieldValue.serverTimestamp()}});
  // A közös 2026-os baráti csoportban a placeholder tagságot átvisszük a valódi UID-ra.
  // Ez idempotens: ha a valódi tagság már létezik, nem írjuk felül a szerepkörét.
  const groups = await db.collection('groups').get();
  for (const group of groups.docs) {
    const oldMemberRef = group.ref.collection('members').doc(placeholderUid);
    const newMemberRef = group.ref.collection('members').doc(auth.uid);
    const [oldMemberSnap,newMemberSnap] = await Promise.all([oldMemberRef.get(),newMemberRef.get()]);
    if (!oldMemberSnap.exists && !newMemberSnap.exists) continue;
    const oldMember = oldMemberSnap.exists ? oldMemberSnap.data() : {};
    if (!newMemberSnap.exists) writes.push({ref:newMemberRef,data:{...oldMember,uid:auth.uid,username:displayName,email,joinedAt:oldMember.joinedAt || FieldValue.serverTimestamp()}});
    if (oldMemberSnap.exists) writes.push({ref:oldMemberRef,delete:true});
    const oldGroupTips = await group.ref.collection('tips').where('uid','==',placeholderUid).get();
    for (const d of oldGroupTips.docs) {
      const nextId = `${auth.uid}_${d.data().raceId || d.id.split('_').slice(1).join('_')}`;
      writes.push({ref:group.ref.collection('tips').doc(nextId),data:{...d.data(),uid:auth.uid,username:displayName,groupId:group.id}});
      writes.push({ref:d.ref,delete:true});
    }
    if (group.data().createdBy === placeholderUid) writes.push({ref:group.ref,data:{createdBy:auth.uid,createdByName:displayName},merge:true});
  }
  await commitInChunks(writes);
  // Mark the claim complete before cleaning placeholders; retries after this point are safe and idempotent.
  await pendingRef.set({status:'claimed',claimedUid:auth.uid,claimedAt:FieldValue.serverTimestamp()},{merge:true});
  const cleanup=[];
  for (const d of tipsSnap.docs) cleanup.push({ref:d.ref,delete:true});
  for (const d of scoresSnap.docs) cleanup.push({ref:d.ref,delete:true});
  for (const d of seasonSnap.docs) cleanup.push({ref:d.ref,delete:true});
  cleanup.push({ref:placeholderRef,delete:true},{ref:db.doc(`leaderboard/${placeholderUid}`),delete:true});
  await commitInChunks(cleanup);
  return {claimed:true,playerName:displayName,tipCount:tipsSnap.size,scoreCount:scoresSnap.size};
});


// APEX admin operations: every destructive operation is performed by Admin SDK,
// after checking the verified owner identity on the server.
const { getAuth } = require('firebase-admin/auth');
function assertApexAdmin(request) {
  const a = request.auth;
  if (!a?.uid) throw new HttpsError('unauthenticated', 'Jelentkezz be.');
  if (String(a.token?.email || '').toLowerCase() !== 'vargaaron1994@gmail.com' || a.token?.email_verified !== true) {
    throw new HttpsError('permission-denied', 'Ehhez a művelethez nincs admin jogosultság.');
  }
}
async function deleteQuery(q) {
  const snap = await q.get();
  if (!snap.empty) await Promise.all(snap.docs.map(d => db.recursiveDelete(d.ref)));
  return snap.size;
}

exports.apexAdminListAuthUsers = onCall({ region: 'us-central1', maxInstances: 2 }, async request => {
  assertApexAdmin(request);
  const out = [];
  let pageToken;
  do {
    const page = await getAuth().listUsers(1000, pageToken);
    for (const u of page.users) {
      out.push({
        uid: u.uid,
        email: u.email || '',
        displayName: u.displayName || '',
        photoURL: u.photoURL || '',
        emailVerified: !!u.emailVerified,
        disabled: !!u.disabled,
        creationTime: u.metadata?.creationTime || '',
        lastSignInTime: u.metadata?.lastSignInTime || '',
        providers: (u.providerData || []).map(p => p.providerId)
      });
    }
    pageToken = page.pageToken;
  } while (pageToken && out.length < 10000);
  return { users: out, truncated: !!pageToken };
});

exports.apexAdminDeleteGroup = onCall({ region: 'us-central1', maxInstances: 2 }, async request => {
  assertApexAdmin(request);
  const groupId = String(request.data?.groupId || '').trim();
  if (!groupId || groupId.length > 1500) throw new HttpsError('invalid-argument', 'Érvénytelen csoportazonosító.');
  const ref = db.doc(`groups/${groupId}`);
  const before = await ref.get();
  if (!before.exists) return { deleted: false, alreadyMissing: true, groupId };
  // recursiveDelete removes the parent document and every nested subcollection,
  // including subcollections that the browser client did not know to enumerate.
  await db.recursiveDelete(ref);
  const after = await ref.get();
  if (after.exists) throw new HttpsError('internal', 'A csoport dokumentuma a törlés után is létezik.');
  return { deleted: true, groupId };
});

exports.apexAdminDeletePlayer = onCall({ region: 'us-central1', maxInstances: 2 }, async request => {
  assertApexAdmin(request);
  const uid = String(request.data?.uid || '').trim();
  const deleteAuthAccount = request.data?.deleteAuthAccount === true;
  if (!uid || uid.length > 128) throw new HttpsError('invalid-argument', 'Érvénytelen UID.');
  if (uid === request.auth.uid) throw new HttpsError('failed-precondition', 'A saját adminfiókodat innen nem törölheted.');

  const groupSnap = await db.collection('groups').get();
  let removedMemberships = 0;
  let removedGroupTips = 0;
  for (const group of groupSnap.docs) {
    const memberRef = group.ref.collection('members').doc(uid);
    const member = await memberRef.get();
    if (member.exists) { await memberRef.delete(); removedMemberships++; }
    removedGroupTips += await deleteQuery(group.ref.collection('tips').where('uid', '==', uid));
  }

  const userRef = db.doc(`users/${uid}`);
  const userSnap = await userRef.get();
  if (userSnap.exists) await db.recursiveDelete(userRef);
  const leaderboardRef = db.doc(`leaderboard/${uid}`);
  const leaderboardSnap = await leaderboardRef.get();
  if (leaderboardSnap.exists) await leaderboardRef.delete();
  const eventScores = await deleteQuery(db.collection('eventScores').where('uid', '==', uid));
  const bonusScores = await deleteQuery(db.collection('bonusScores').where('uid', '==', uid));

  let authDeleted = false;
  if (deleteAuthAccount) {
    try { await getAuth().deleteUser(uid); authDeleted = true; }
    catch (e) { if (e.code !== 'auth/user-not-found') throw new HttpsError('internal', `Auth-fiók törlése sikertelen: ${e.message}`); }
  }
  const [userAfter, rosterAfter] = await Promise.all([userRef.get(), leaderboardRef.get()]);
  if (userAfter.exists || rosterAfter.exists) throw new HttpsError('internal', 'A játékos Firestore-adatainak törlése nem teljesült.');
  return { deleted: true, uid, authDeleted, removedMemberships, removedGroupTips, eventScores, bonusScores };
});
