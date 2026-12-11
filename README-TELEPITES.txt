APEX központi admin – javított csomag

A csomag kizárólag a módosított/új fájlokat tartalmazza.

GitHub repository gyökérmappájába:
- admin.html (új)
- admin.js (új)
- app.js (meglévő felülírása)
- scoring.js (meglévő felülírása)

A GitHub gyökér az a mappa, ahol az index.html található. Más fájlt ne törölj.

Firebase:
- NINCS szükség Firebase Storage-ra.
- NINCS szükség Blaze csomagra vagy számlázási fiókra.
- A bannerképek automatikusan tömörített WebP adatként, külön Firestore dokumentumba kerülnek (bannerSettings/{bannerKey}).
- A Firestore Rules fájl ebben a csomagban a szükséges admin hozzáféréseket tartalmazza, de publikálás előtt össze kell vetni a Firebase Console-ban látható jelenlegi éles szabályokkal. A szabályok teljes cseréje az egész app hozzáférését érinti.

Admin belépés: kizárólag a vargaaron1994@gmail.com ellenőrzött Firebase Auth fiókja. A Firestore Rules is ellenőrzi az emailt és az email_verified claimet.

Funkciók és korlátok:
- Játékoslista: meglévő Firebase UID-hoz hoz létre/módosít leaderboard- és profilrekordot. Nem hoz létre Firebase Authentication fiókot; a játékosnak előbb regisztrálnia kell az appban.
- Csoportok: csoport létrehozása/szerkesztése, tag hozzáadása és eltávolítása.
- Tömeges import: játékos CSV, hivatalos eredmény JSON és szezonális esemény JSON, előnézettel.
- Eredménypontozás: a személyes users/{uid}/scores és a nyilvános eventScores rekordokat is frissíti, mert az app a ranglistát az eventScores kollekcióból számolja.
- Banner: külön Firestore dokumentumonként ment, a képet WebP-re tömöríti; a Firestore dokumentum méretkorlátja miatt a tömörített kép legfeljebb kb. 470 KB lehet.
- A ranglista pontösszesítő a szezonmezővel rendelkező új rekordokat a kiválasztott szezon szerint szűri; a régi szezon nélküli rekordokat kompatibilitásból a 2026-os számításban hagyja.

Telepítési URL:
https://vargaaronboldizsar.github.io/f1-tipp-2027-teszt/admin.html

Ellenőrzés: JavaScript szintaktikai ellenőrzés lefutott. Firebase éles mentést, jogosultságot és GitHub Pages deployt ebből a környezetből nem lehetett végrehajtani; ezeket a telepítés után kell kipróbálni.
