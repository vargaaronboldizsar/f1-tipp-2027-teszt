# APEX – Pályakatalógus és versenyhétvége-kalauz (2026–2027)

## Alapelv

A pályák nem egyetlen, minden évre közös műszaki rekordként tárolódnak. Minden szezon saját pillanatképet kap, mert a nyomvonal, a kanyarkialakítás, a DRS-zónák és más jellemzők változhatnak.

- 2026-os rekord: `circuitVersions/2026_{circuitId}`
- 2027-es rekord: `circuitVersions/2027_{circuitId}`
- Kalauz: `circuitGuides/{season}_{eventKey}`
- Szezon naptára: `officialSchedule/{season}`; a kiválasztott eseményhez a `circuitId` és `circuitVersionId` mező kapcsolható.

A 2027-es átemelés kizárólag új dokumentumokat hoz létre. A már létező 2027-es rekordokat kihagyja, a 2026-os dokumentumokat nem írja át. Az átemelt rekord `copyStatus: needs_2027_verification` státuszt kap, és az eseménykapcsolatot külön kell kiválasztani.

## Pályaverzió mezői

| Mező | Jelentés |
|---|---|
| `season` | 2026 vagy 2027 |
| `circuitId` | Stabil azonosító, pl. `monza` |
| `name` | Pálya neve |
| `country`, `location` | Ország és helyszín |
| `lengthKm`, `corners`, `laps`, `drsZones` | Szezonhoz kötött műszaki adatok |
| `flagAssetPath` | Saját projektben tárolt zászló asset útvonala |
| `mapAssetPath` | Saját projektben tárolt SVG pályarajz útvonala |
| `mapVersion` | A rajz verziója / változás megjegyzése |
| `sourceUrls` | Ellenőrzéshez használt források |
| `customFields` | Opcionális, nem rendszerkritikus extra mezők |
| `eventKey` | Kapcsolódó `officialSchedule` esemény kulcsa |
| `copyStatus` | Másolt, de az adott évre még ellenőrizendő állapot |

## Kalauz mezői

A kalauz nem a pályaverzió része, hanem külön dokumentum az adott szezon és versenyhétvége szerint. Mezői: `character`, `tyreStress`, `overtaking`, `strategy`, `facts`, `sourceUrls`, `updatedBy`, `updatedAt`.

## Adminisztrátori munkafolyamat

1. Válaszd a 2026-os szezont, és vidd fel az adott évi pályaadatokat.
2. A pályarajzok és zászlók fájljait a projekt `assets/flags/` és `assets/circuits/` mappáiban tartsd. A Firestore-ba csak az útvonal kerüljön. A pályarajz legyen SVG.
3. Kapcsold a szezonverziót a megfelelő `officialSchedule` eseményhez.
4. 2027 kiválasztása után futtasd az „2026-os pályák átemelése 2027-be” műveletet. Ez csak a hiányzó 2027-es rekordokat hozza létre.
5. Minden átemelt pályán ellenőrizd a nyomvonalat és a műszaki adatokat, majd szükség esetén cseréld a 2027-es SVG-t és értékeket.
6. Az új, csak 2027-ben szereplő pályát a „Teljesen új pálya” gombbal vedd fel.
7. A kalauzt az adott szezon és versenynaptári esemény kiválasztása után külön töltsd fel és mentsd.

## Fontos korlátok / telepítés

- Ez a csomag nem tölt fel automatikusan pályaadatokat, képeket vagy kalauzszövegeket; ezek adminisztrátori adatfeltöltést igényelnek.
- A projekt ZIP-ben nem volt külön Firestore Security Rules fájl, ezért a szabályokat nem módosítottuk. A `circuitVersions` és `circuitGuides` írását/olvasását a meglévő Rules-nak engedélyeznie kell, kizárólag az admin jogosultságának megfelelően. A szabályok élesítése előtt a jelenlegi teljes Rules-fájlt kell ellenőrizni; ne másold be vakon egy meglévő szabályfájl helyére.
- A pályarajz útvonal SVG-re vonatkozik. A kliens a Firestore `mapAssetPath` mezőjéből tölti be a fájlt, és ellenőrzi az SVG szerkezetét.
- A régi `circuits` kollekció továbbra is visszafelé kompatibilis tartalék forrás marad.
- A 2026/2027-es naptárak eltérő dokumentumok (`officialSchedule` és az alkalmazásban használt `raceCalendars`); a naptárak teljes migrációját ez a csomag nem végzi el.
