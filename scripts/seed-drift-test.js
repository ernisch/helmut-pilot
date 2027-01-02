"use strict";

// Helmut — Quellenarchitektur · CI-Gate gegen Seed-Drift (P0-1, Architektur-Audit 29).
//
// URSACHE DES BEHOBENEN P0-1-BEFUNDS: die committeten Seed-SQL-Dateien sind laut eigenem
// Dateikopf GENERIERTE Artefakte ("NICHT von Hand editieren"), wurden aber wiederholt nicht
// neu generiert, nachdem der Code (seeds/packages.js, sources.js), aus dem sie entstehen,
// sich geaendert hatte — u. a. dadurch lieferte "die-linke-bund" im committeten Seed 0
// funktionierende Abrufwege, obwohl der Code laengst eine Regel dafuer hatte.
//
// Dieser Test schliesst die Luecke strukturell: er ruft dieselben build()-Funktionen wie die
// beiden Generatoren rein in-memory auf (KEIN Datei-Schreiben) und vergleicht das Ergebnis
// BYTE-GENAU gegen die tatsaechlich committeten Dateien. Jede kuenftige Aenderung an Code, die
// den Seed beeinflusst, OHNE dass `node scripts/generate-*.js` erneut ausgefuehrt + committet
// wurde, macht diesen Test rot -> der Build (run-offline-tests.js, CI) schlaegt fehl.
//
// Reiner Offline-Test (kein Netz, keine KI, kein DB-Zugriff, kein Datei-Schreiben).

const fs = require("fs");
const path = require("path");
const bund = require("./generate-source-architecture-seed");
const landesmodul = require("./generate-landesmodul-seed");

let fail = 0;
function check(name, cond) { console.log(`${cond ? "PASS" : "FAIL"}  ${name}`); if (!cond) fail += 1; }

function readCommitted(relPath) {
  return fs.readFileSync(path.join(__dirname, "..", relPath), "utf8");
}

// --- 1) Bund-Seed (20260713_source_architecture_seed.sql) -------------------
const committedBund = readCommitted("supabase/seeds/20260713_source_architecture_seed.sql");
const generatedBund = bund.build();
check(
  "Bund-Seed: committete Datei == generate() (kein Drift)",
  committedBund === generatedBund
);
if (committedBund !== generatedBund) {
  console.log("  -> Datei ist veraltet. Beheben: node scripts/generate-source-architecture-seed.js && git add supabase/seeds/20260713_source_architecture_seed.sql");
}

// --- 2) Landesmodul-Seed BE/BB (20260717_..._seed.sql + Rollback) -----------
const committedLand = readCommitted("supabase/seeds/20260717_landesmodul_be_bb_seed.sql");
const committedLandRollback = readCommitted("supabase/seeds/20260717_landesmodul_be_bb_seed_rollback.sql");
const { sql: generatedLand, seed: generatedSeed } = landesmodul.build();
const generatedLandRollback = landesmodul.buildRollback(generatedSeed);
check(
  "Landesmodul-Seed (BE/BB): committete Datei == generate() (kein Drift)",
  committedLand === generatedLand
);
check(
  "Landesmodul-Rollback (BE/BB): committete Datei == generate() (kein Drift)",
  committedLandRollback === generatedLandRollback
);
if (committedLand !== generatedLand || committedLandRollback !== generatedLandRollback) {
  console.log("  -> Datei(en) veraltet. Beheben: node scripts/generate-landesmodul-seed.js && git add supabase/seeds/20260717_landesmodul_be_bb_seed*.sql");
}

// --- 2b) Berlin-Aktivierungs-SQL (20260726_berlin_aktivierung*.sql) ---------
// Kein Drift-Check mehr: Der Aktivierungsplan ist mit Abbauplan Schritt E entfallen. Die Dateien sind
// unveraenderte historische Belege des Eingriffs vom 26.07.2026 und werden nicht mehr erzeugt.

// --- 2c) Abnahmeprofil-SQL (20260726_berlin_abnahmeprofil*.sql) -------------
// Punkt 14B: Schritt 5 der Aktivierungsreihenfolge ist jetzt ebenfalls generiertes,
// freigabepflichtiges Production-SQL — und unterliegt damit demselben Drift-Gate.
const profil = require("./generate-berlin-abnahmeprofil-sql");
const profilErzeugt = profil.dateien();
const profilPlan = require("../lib/helmut/quellenarchitektur/seeds/berlin-profilplan");
let profilDrift = false;
for (const [name, erzeugt] of Object.entries(profilErzeugt)) {
  const ok = readCommitted("supabase/seeds/" + name) === erzeugt;
  if (!ok) profilDrift = true;
  check(`Abnahmeprofil: ${name} == generate() (kein Drift)`, ok);
}
if (profilDrift) {
  console.log("  -> Datei(en) veraltet. Beheben: node scripts/generate-berlin-abnahmeprofil-sql.js && git add supabase/seeds/20260726_berlin_abnahmeprofil*.sql");
}
check("Abnahmeprofil: jeder deklarierte Schritt hat eine committete Datei",
  profilPlan.profilschritte().every((s) => Object.prototype.hasOwnProperty.call(profilErzeugt, s.datei))
  && Object.keys(profilErzeugt).length === profilPlan.profilschritte().length,
  Object.keys(profilErzeugt).join(","));
check("Abnahmeprofil-Generator ist deterministisch (2. Lauf byte-identisch)",
  JSON.stringify(profil.dateien()) === JSON.stringify(profilErzeugt));

// --- 3) Determinismus: zweiter In-Memory-Lauf liefert byte-identisches Ergebnis -----
// (ergaenzt den Drift-Check: nicht nur "stimmt mit der Datei ueberein", sondern
// "der Generator selbst ist stabil" — schuetzt vor nicht-deterministischen Quellen
// wie Objekt-Iterationsreihenfolge ueber Map/Set-Umwege oder versteckten Zeitstempeln.)
check("Bund-Seed-Generator ist deterministisch (2. Lauf byte-identisch)", bund.build() === generatedBund);
const secondLand = landesmodul.build();
check("Landesmodul-Seed-Generator ist deterministisch (2. Lauf byte-identisch)", secondLand.sql === generatedLand);

console.log(`\n== Ergebnis: ${fail === 0 ? "ALLE TESTS GRÜN — Seeds sind der Source of Truth (Code) treu" : fail + " FEHLGESCHLAGEN — committeter Seed driftet vom Code"} ==`);
process.exit(fail > 0 ? 1 : 0);
