# APEX 2026 – biztonságos adatbázis-újraépítés és későbbi fiók-összekapcsolás

Ez a csomag a legfrissebb `f1-tipp-2027-teszt-main (5)(2).zip` projektstruktúrához készült. Csak az alábbi fájlokat kell bemásolni a repó gyökerébe, az útvonalakat megtartva.

## Mit csinál?

- A jelenlegi hamis személyes és csoportos tippeket mentés után eltávolítja.
- A 2026-os pontozási rekordokat cseréli; más szezonhoz tartozó pontrekordokat megtart.
- A felhasználói Auth-fiókokat, profilokat és meglévő csoportokat nem törli; a 2026-os hamis tippeket a meglévő csoportokból is eltávolítja.
- Létrehoz egy közös `APEX 2026 – Baráti Tippverseny` csoportot Geri, Nándi és Áron számára. Áron lesz az admin, Geri és Nándi tagok. A csoport meghívókódot is kap.
- A munkafüzetből betölti a három játékos 2026-os tippjeit és az Excelben már pontozott futamok pontjait.
- Katar és Abu-Dzabi tippjeit betölti, de eredmény és pont nélkül hagyja, mert a forrásmunkafüzetben ezek hivatalos eredménye hiányzik.
- Geri és Nándi, ha még nem rendelkeznek Firebase Auth-fiókkal, `pending-geri` / `pending-nandi` ideiglenes játékosazonosítót kapnak. A pontjaik láthatók a szezonranglistán, de nincsenek hamis Auth-fiókokhoz kötve.
- Amikor később ellenőrzött e-mail-címmel belépnek, a Cloud Function az e-mail alapján a saját UID-jukhoz másolja a tippeket és pontokat, átvezeti a közös csoporttagságukat és csoportos tippjeiket, szükség esetén átadja a csoport adminisztrátori szerepét, frissíti a ranglistát, majd eltávolítja az ideiglenes rekordokat. A meglévő profilmezőket (csapat, avatar, beállítások) megőrzi.

## Excel-összesítő

A munkafüzet összesítője 28 / 31 / 48 pontot mutat, de ez csak a már pontozott futamok és a szezonkérdések részösszege. Katar és Abu-Dzabi még nincs benne, ezért ez nem végleges szezonvégeredmény. A hiányzó futamok tippei bekerülnek, pontjuk később pótolható.

## Fájlok bemásolása

Másold be a ZIP-ben található fájlokat a GitHub-repó gyökerébe. Az `app.js` módosított fájl; a többi új fájl. Ne cseréld le a teljes projektet.

## Egyszeri előfeltétel

A GitHub repó **Settings → Secrets and variables → Actions** részében legyen `FIREBASE_SERVICE_ACCOUNT_JSON` secret, amely a Firebase projekthez jogosult szolgáltatásfiók teljes JSON-kulcsát tartalmazza. Ugyanezt használja a migráció és a Cloud Function telepítése. A Functions telepítéséhez a Firebase-projektben a Cloud Functions használatának és a szükséges számlázási csomagnak engedélyezve kell lennie.

## Futtatási sorrend – telefonról is

1. Először futtasd az **Deploy APEX 2026 import-claim function** workflow-t az Actions fülről. Ez telepíti a biztonságos, ellenőrzött e-mailhez kötött import-összekapcsolást.
2. Futtasd az **APEX 2026 database rebuild** workflow-t `dry-run` módban. Ez nem ír és nem töröl Firestore-adatot, csak mentést és jelentést készít.
3. Töltsd le az Actions artifactot, és ellenőrizd a `migration-report.json` és `firestore-backup-before-rebuild.json` fájlokat. A jelentésben ellenőrizd az esemény-illesztéseket és a `pendingRegistration` jelölést.
4. Ha a dry-run jelentés helyes, indítsd újra a workflow-t `apply` módban, a confirmation mezőbe pontosan ezt írd: `REBUILD-2026`. Ez a lépés töröl és újraépít, ezért csak az ellenőrzött mentés birtokában futtasd.
5. A GitHub Pages-en az új `app.js` már a belépés után automatikusan meghívja a claim funkciót. Geri és Nándi e-mail-címének Firebase-ben ellenőrzöttnek kell lennie.

## Csoport és törlési hatókör

- A közös csoport azonosítója: `apex-2026-barati-tippverseny`; a név: `APEX 2026 – Baráti Tippverseny`.
- A migráció csak a 2026-os eseményazonosítókkal egyező vagy kifejezetten `season/year=2026` jelölésű tippeket törli. A más szezonhoz tartozó tippeket megtartja.
- A 2026-os pontrekordokat és a három érintett játékos ranglistarekordjait cseréli. A többi felhasználó profilját és Auth-fiókját nem törli.
- A dry-run jelentésben a `commonGroup` mező mutatja a létrehozandó csoportot és a három tagot.

## Biztonsági részletek

- A claim funkció csak bejelentkezett, `email_verified=true` felhasználónak fut.
- A pending rekord kulcsa az e-mail SHA-256 hash-e; a funkció az ellenőrzött token e-mailjét hasonlítja össze a rekordban tárolttal.
- A kliens nem írhat pontot saját maga: a pontok átvitelét Admin jogosultságú Cloud Function végzi.
- A pending import ismételt hívása idempotens; már más UID-hoz kapcsolt rekordot nem ad át újra.
- A dry-run nem módosít Firestore-adatot. Az apply külön, pontos megerősítést igényel.

## Fontos korlát

A csomag nem tudja helyetted futtatni a GitHub workflow-t vagy elérni a Firebase hitelesítő adatokat. A forrásfájlokat elkészíti, de az éles migráció csak a GitHub Actions futtatásával és a sikeres dry-run ellenőrzésével történhet meg.
