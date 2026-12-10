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
      if (w.delete) batch.delete(w.ref); else batch.set(w.ref,w.data,{merge:false});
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
  writes.push({ref:realUserRef,data:{email,username:displayName,displayName,updatedAt:FieldValue.serverTimestamp()}});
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
  // Recreate group copies only in groups where the newly registered account is already a member.
  const groups = await db.collection('groups').get();
  for (const group of groups.docs) {
    const member = await group.ref.collection('members').doc(auth.uid).get();
    if (!member.exists) continue;
    for (const d of tipsSnap.docs) writes.push({ref:group.ref.collection('tips').doc(`${auth.uid}_${d.id}`),data:{...d.data(),uid:auth.uid,username:displayName,groupId:group.id}});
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
