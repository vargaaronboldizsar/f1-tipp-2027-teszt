# f1-tipp-2027-teszt

## Sisakavatár-gyűjtemény (világbajnokok, 1950–2025)

- A `assets/helmets/world-champions/` könyvtárban 76 külön SVG sisakavatár található, három korszak szerinti almappában.
- A `data/helmet-avatars-world-champions.json` a kliensoldali katalógus; a profilgaléria ebből a beépített katalógusból dolgozik.
- A `data/firestore-helmetAvatars-seed.json` Firestore seed-adatként szolgál, `helmetAvatars` kollekcióhoz. Ez egy JSON exportformátum, nem automatikus feltöltés.
- **Fontos:** ezek egységes, eredeti stilizált sisakillusztrációk a bajnoki év és a versenyző alapján; nem hitelesen ellenőrzött, hivatalos sisakmásolatok, és nem tartalmaznak csapatlogókat/szponzorlogókat. A történeti bajnoklista 1950–2025 között a Motorsport Magazine listája alapján készült.
- Jelenleg a képek a GitHub Pages projekt `assets/` mappájából töltődnek be. Firebase Storage-ra történő feltöltéshez külön feltöltési lépés és Storage-szabályok szükségesek.


## Belépés és regisztráció (2026-12-08)

- A belépőablak Google-belépést, e-mail/jelszó regisztrációt és belépést, valamint jelszó-visszaállítást kínál.
- Regisztráció után a Firebase e-mail-megerősítő levelet küld.
- A Firebase Authentication konzolban a Google és az Email/Password szolgáltatónak is engedélyezve kell lennie.
- A User account linking beállításnál a „Link accounts that use the same email” opciót kell választani.
- Azonos e-mail-című, eltérő szolgáltatós fiók esetén a kliens kezeli a `auth/account-exists-with-different-credential` esetet: a felhasználó előbb a meglévő e-mail/jelszó fiókjába lép be, majd a Google-hitelesítést hozzákapcsolja.
- A Google popup technikai elérhetőségi hibáját ez a felületmódosítás önmagában nem javítja. A `f1-tipp-2027-teszt.firebaseapp.com/__/auth/handler` végpont korábban `ERR_CONNECTION_TIMED_OUT` hibával nem volt elérhető; ezt a Firebase Hosting/Auth domain hálózati és projektkonfigurációs oldalán külön kell kivizsgálni.
- A módosítás nem változtat Firebase-konfigurációt, Firestore-adatot vagy meglévő felhasználói rekordot.


## Google Authentication domain update (2026-12-08)

The web app Firebase config now uses `f1-tipp-2027-teszt.web.app` as `authDomain` instead of `f1-tipp-2027-teszt.firebaseapp.com`. Before deploying, verify the following in Google Cloud Console > APIs & Services > Credentials > the OAuth 2.0 Web client used by Firebase Authentication:

- Authorized JavaScript origin: `https://f1-tipp-2027-teszt.web.app`
- Authorized redirect URI: `https://f1-tipp-2027-teszt.web.app/__/auth/handler`

Keep the existing Firebase authorized domain `f1-tipp-2027-teszt.web.app` (already shown in the project's Authentication > Settings > Authorized domains). Do not remove the old `firebaseapp.com` domain or change the Firebase project. After deployment, test Google sign-in on desktop and mobile. This source change alone does not prove that the alternate handler is reachable; verify the endpoint and OAuth redirect configuration before treating sign-in as fixed.


## Megjelenés, fiókbiztonság és PWA frissítés (2026-12-09)

- A világos/sötét megjelenés külön `appearanceMode` mezőben tárolódik; a meglévő `themeMode` továbbra is kizárólag a csapatszín/standard piros választásé.
- Első használatkor a rendszer megjelenési beállítása érvényesül. A fejléc kapcsolójával választott világos vagy sötét mód bejelentkezve a Firestore-profilba, vendégként a böngésző helyi tárhelyére mentődik.
- Google-belépés után a Fiókom oldalon e-mail/jelszó belépési mód kapcsolható ugyanahhoz a Firebase Auth-fiókhoz. Ha az e-mail-cím már másik fiókhoz tartozik, az alkalmazás nem végez automatikus fiókösszevonást.
- A PWA a megnyitáskor és látható állapotban óránként ellenőrzi a frissítést. Az új verzió továbbra is felhasználói jóváhagyás után aktiválódik, majd az alkalmazás újratöltődik.
- A frissítés nem módosít Firestore-adatot, korábbi tippeket vagy pontszámokat.
