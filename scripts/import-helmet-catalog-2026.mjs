#!/usr/bin/env node
/**
 * Importa a data/helmet-catalog-2026.json 22 sisakrekordját a Firestore
 * helmetCatalog kollekciójába. Idempotens: ugyanazokat a dokumentumazonosítókat
 * használja, és merge módban ír.
 *
 * Előfeltétel:
 *   npm install firebase-admin
 *   GOOGLE_APPLICATION_CREDENTIALS="C:/eleresi/ut/service-account.json" node scripts/import-helmet-catalog-2026.mjs
 *
 * Ellenőrző futtatás írás nélkül:
 *   node scripts/import-helmet-catalog-2026.mjs --dry-run
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const catalogPath = resolve(here, '../data/helmet-catalog-2026.json');
const projectId = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'f1-tipp-2027-teszt';
const dryRun = process.argv.includes('--dry-run');

const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));
if (!Array.isArray(catalog) || catalog.length !== 22) {
  throw new Error(`A katalógusnak pontosan 22 rekordot kell tartalmaznia. Talált: ${catalog?.length ?? 'nem tömb'}`);
}

const ids = new Set();
for (const item of catalog) {
  if (!item.id || !item.name || String(item.year) !== '2026' || !item.imageUrl) {
    throw new Error('Hiányos sisakrekord: ' + JSON.stringify(item));
  }
  if (ids.has(item.id)) throw new Error('Duplikált dokumentumazonosító: ' + item.id);
  ids.add(item.id);
}

console.log(`Projekt: ${projectId}`);
console.log(`Kollekció: helmetCatalog`);
console.log(`Rekordok: ${catalog.length}`);
console.log(dryRun ? 'DRY RUN – nem ír a Firestore-ba.' : 'Firestore import indul…');

if (dryRun) {
  for (const item of catalog) console.log(' - ' + item.id + ' | ' + item.name);
  process.exit(0);
}

if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error('Hiányzik a GOOGLE_APPLICATION_CREDENTIALS környezeti változó. Add meg a Firebase Admin service account JSON fájl elérési útját.');
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();
const writer = db.bulkWriter();
let written = 0;

for (const item of catalog) {
  const { id, ...data } = item;
  writer.set(db.collection('helmetCatalog').doc(id), { id, ...data, updatedAt: new Date() }, { merge: true });
  written++;
}

await writer.close();
console.log(`Kész: ${written} sisakdokumentum sikeresen elküldve a Firestore-ba.`);
