# APEX pályakatalógus – 2026/2027 induló adatok

## Mit tartalmaz az import?

- 2026: 25 esemény-adatlap, ebből 23 megrendezett és 2 törölt (Bahrein, Szaúd-Arábia).
- 2026: 25 szezonverzió. A Bahreini Nagydíj Malajziában/Sepangban külön `sepang` pályaverzió, nem a szahíri Bahrain-verzió.
- 2027: 24 esemény-adatlap és 24 szezonverzió.
- Összesen 49 `circuitVersions` rekord és 49 külön `circuitGuides` adatlap.
- Helyi SVG zászló-jelölők az `assets/flags/` mappában.
- Forrás-URL-ek, eseménydátumok, eseményállapotok és adminisztrátori ellenőrzési státuszok.

## Importálás

1. Másold a ZIP-ben található fájlokat a projekt megfelelő helyére, a mappastruktúrát megtartva.
2. Nyisd meg az adminfelületet, és válaszd a **Pályák és kalauz** menüpontot.
3. Válaszd a **2026** szezont, majd kattints az **2026/2027 alapadatok importálása** gombra.
4. Várd meg a sikeres visszajelzést, majd ellenőrizd a 2026-os listát.
5. Válaszd a **2027** szezont, és ugyanígy futtasd le az importot.

Az import csak a hiányzó dokumentumokat hozza létre. Meglévő `circuitVersions` és `circuitGuides` dokumentumokat nem ír felül. Az import külön futtatható mindkét évre.

## 2026-os események

A Bahrain és a Szaúd-arábiai Nagydíj 2026-os áprilisi eseménye törölt státusszal marad meg az archívumban. A 2026-os naptárban szereplő Bahrain Grand Prix in Malaysia helyszíne Sepang, ezért `sepang` azonosítót kapott.

A 2026-os aktív futamok hivatalos F1 naptári fordulószáma 1–23. A két törölt hétvége nem kap bajnoki fordulószámot.

## Pályarajzok és zászlók

A zászló-assetek egyszerűsített, helyi SVG-jelölők; nem hivatalos F1 grafikai assetek.

A pályarajzok nincsenek hamisított vagy sematikus SVG-vel helyettesítve. A `mapAssetPath` mező egyelőre üres, a `customFields.mapAssetStatus` értéke `pending_local_svg`. A megfelelő, szezonhoz tartozó nyomvonalat külön kell letölteni és ellenőrizni. Javasolt forrás: https://github.com/f1db/f1-circuits-svg (CC BY 4.0). Az assetek használatakor tartsd meg a forrásmegjelölést és licencet.

## Adatminőség

- A pályahossz és kanyarszám induló adat, nem helyettesíti a szezonlayout FIA/F1 ellenőrzését.
- A körszám és DRS-zónák száma szándékosan üres, ha nem volt megbízhatóan megerősítve.
- 2027-es pályaverziók `needs_2027_verification` státuszt kapnak.
- A kalauz-adatlapok külön jönnek létre, de szakmai szövegeik szándékosan üresek. Ezeket adminisztrátor tölti fel ellenőrzött gumiszállítói, FIA/F1 és pályaforrások alapján.

## Firestore

Az import a következő kollekciókba ír:

- `circuitVersions/{season}_{circuitId}`
- `circuitGuides/{season}_{eventKey}`

A meglévő `officialSchedule` dokumentumokat az import nem írja át. Az admin eseményválasztó a beépített induló eseménylistát is felkínálja, így a kalauzok az `officialSchedule` előzetes migrációja nélkül is létrehozhatók.
