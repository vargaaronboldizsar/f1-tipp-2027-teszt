APEX – JAVÍTOTT ADMIN ÉS CSOPORTTÖRLÉS v4

A JAVÍTÁS LÉNYEGE
- A csoporttörlés már nem böngészőoldali, részleges Firestore-törlés: védett Cloud Function végzi Firebase Admin SDK-val, recursiveDelete-tel. Ez a csoport összes alkollekcióját is törli, majd visszaellenőrzi a parent dokumentum eltűnését.
- A játékoslista most a leaderboard + users + valódi Firebase Authentication felhasználólistát egyesíti. E-mail, Auth állapot, emailVerified, utolsó belépés és provider látható.
- A játékostörlés szerveroldali, a felhasználó összes Firestore alkollekcióját rekurzívan törli, a csoporttagságokat és csoporttippeket is eltávolítja. Külön megerősítést kér, ha az Authentication-fiókot is törölni akarod.
- A főoldali csoportlista onSnapshot figyelést használ, így a már nyitva lévő játékosoldalról is eltűnik a szerver által törölt csoport.
- Nincs Storage-függőség és nincs új Firestore Rules módosítási igény a callable admin műveletekhez. A callable függvények szerveroldali Admin SDK-val dolgoznak.

GITHUB – a repository gyökerébe másold a következőket, az azonos nevű fájlokat felülírva:
  admin.html
  admin.js
  app.js
  index.html
  sw.js
  functions/index.js
  .github/workflows/deploy-apex-admin-functions.yml

A functions/package.json és firebase.json nem változott, ezeket nem kell cserélni.
Ne tölts fel új firestore.rules fájlt ehhez a javításhoz.

DEPLOY SORREND
1. Commitold a fenti fájlokat a GitHub repository-ba.
2. GitHub → Actions → „Deploy APEX admin functions” → Run workflow.
   A workflow a meglévő FIREBASE_SERVICE_ACCOUNT_JSON GitHub Secretet használja.
   Három callable functiont telepít: apexAdminListAuthUsers, apexAdminDeleteGroup, apexAdminDeletePlayer.
3. Várd meg, hogy a workflow zöld (Success) legyen. Ha piros, NE próbálj törölni; küldd el a workflow hibáját.
4. Nyisd meg az admin oldalt Ctrl+F5-tel. A Játékosok táblában az Auth állapot és az utolsó belépés is megjelenik.
5. Először csak tesztcsoporttal próbáld ki a törlést. A törlés után a Cloud Function ellenőrzi, hogy a csoport dokumentuma valóban eltűnt-e. A főoldali csoportlista élő frissítéssel követi a törlést.

FONTOS
- A Cloud Functions telepítéséhez a Firebase projektben engedélyezett Cloud Functions/Google Cloud környezet és a szükséges jogosultságok kellenek. A projekt már tartalmaz claim2026Import callable functiont és Functions workflow-t; ezt a meglévő infrastruktúrát használjuk.
- A játékos törlésekor az Auth-fiók törlése külön, második megerősítés. A saját adminfiók törlése tiltott.
- A forrásfájlok JavaScript szintaktikai ellenőrzésen átmentek. Éles adatbázison végzett törlési tesztet nem állítunk addig, amíg a workflow-t nem futtattad le és a tesztcsoport törlését nem igazoltuk.
