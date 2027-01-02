"use strict";

// Abbauplan Schritt B: Google News steht nicht mehr im Katalog. In der Datenbank bleiben die Wege bis Schritt H als
// ausgeschaltete Zeilen. Der Code darf sie weder abrufen noch als Abweichung melden. Ohne Netz, Modell, Production.
const A = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, ".."), ARCH = "../lib/helmut/quellenarchitektur/";
const { v1Sources } = require("../lib/helmut/sources");
const { buildFullModel } = require(ARCH + "index");
const { buildLandesmodulSeed, dbMethod } = require(ARCH + "seeds/landesmodule-quellen");
const { buildRelationalCrawlPlan } = require(ARCH + "source-mode");
const { buildBetriebsabdeckung } = require(ARCH + "betriebsabdeckung");
const Rechte = require("../lib/helmut/quellenrechte"), Frist = require("../lib/helmut/quellen-medienfrist");
const { altwege, altzeilen, mitAltbestand } = require("./fixtures/google-altbestand");

const GOOGLE = /news\.google\.|googlenews/i;
const tests = [], test = (name, lauf) => tests.push([name, lauf]);
const eindeutig = (liste, schluessel) => [...new Map(liste.map(x => [schluessel(x), x])).values()];

// Datenbankabbild aus dem heutigen Code: Bund und Landesmodul, wie beide Seeds sie anlegen.
function datenbank() {
  const bund = buildFullModel(), land = buildLandesmodulSeed();
  return { geographies: bund.geographies, packages: bund.packages,
    entities: eindeutig([...bund.entities, ...land.entities], e => e.id),
    publishers: eindeutig([...bund.publishers, ...land.publishers], p => p.id),
    retrievalPaths: eindeutig([...bund.retrievalPaths, ...land.retrievalPaths.map(p => ({ ...p, method: dbMethod(p.method) }))], p => p.id),
    packagePaths: eindeutig([...bund.packagePaths, ...land.packagePaths], p => p.package_id + "|" + p.retrieval_path_id) };
}
const PROFILE = [
  { id: "mandat-a", active: true, politische_ebene: "bundestag", parliament: "Bundestag", bundesland: "Niedersachsen", wahlkreis: "Salzgitter",
    party: "Die Linke", committees: ["Ausschuss für Arbeit und Soziales"], topics: ["Rente"] },
  { id: "mandat-b", active: true, politische_ebene: "landtag", parliament: "Landtag Brandenburg", bundesland: "Brandenburg", party: "SPD", topics: ["Bildung"] }
];
const JETZT = Date.parse("2027-01-01T09:00:00Z");
const plan = db => buildRelationalCrawlPlan({ ...db, profiles: PROFILE, env: {} });
const aktiveIds = db => plan(db).aktiv.map(x => x.id).sort();
const abdeckung = db => buildBetriebsabdeckung({ catalog: db, profiles: PROFILE, telemetrie: [], documents: [], now: JETZT });

test("Kein Google-News-Weg in Quellenliste, Katalog, Landesmodul und erzeugten Seeds", () => {
  A(v1Sources.length >= 30 && !v1Sources.some(q => GOOGLE.test(JSON.stringify(q))));
  const db = datenbank();
  A(db.retrievalPaths.length >= 38);
  for (const teil of ["retrievalPaths", "publishers"]) A(!db[teil].some(z => GOOGLE.test(JSON.stringify(z))), teil);
  for (const datei of ["20260713_source_architecture_seed.sql", "20260717_landesmodul_be_bb_seed.sql", "20260717_landesmodul_be_bb_seed_rollback.sql"])
    A(!GOOGLE.test(fs.readFileSync(path.join(ROOT, "supabase/seeds", datei), "utf8")), datei);
});

test("Keine Altkennung kehrt zurück, und jede alte Katalogkennung behält ihre kurze Frist", () => {
  const heute = new Set([...v1Sources.map(q => q.id), ...datenbank().retrievalPaths.map(p => p.legacy_source_id)]);
  A.equal(altwege.length, 164);
  A.deepEqual(altwege.filter(w => heute.has(w.id)).map(w => w.id), []);
  A.equal(altwege.filter(w => Frist.GESPERRTE_MEDIENQUELLEN.has(w.id)).length, 155);
});

test("Ausgeschaltete Altzeilen in der Datenbank ändern den Abrufplan nicht", () => {
  const ohne = datenbank(), mit = mitAltbestand(ohne);
  A.equal(mit.retrievalPaths.length, ohne.retrievalPaths.length + 164);
  A(aktiveIds(ohne).length > 0);
  A.deepEqual(aktiveIds(mit), aktiveIds(ohne));
  A(!GOOGLE.test(JSON.stringify(plan(mit).aktiv)));
  A.equal(plan(mit).defekt.length, plan(ohne).defekt.length, "keine Altzeile gilt als defekt");
});

test("Altzeilen sind kein Drift, kein unbekannter Weg und keine Flut neuer Lücken", () => {
  const ohne = abdeckung(datenbank()), mit = abdeckung(mitAltbestand(datenbank()));
  A.deepEqual(mit.configurationDrift, []);
  A.equal(typeof mit.summary.unknownPaths, "number");
  A.equal(mit.summary.unknownPaths, ohne.summary.unknownPaths);
  A.equal(mit.status, ohne.status);
  const alarme = r => r.summary.errors + r.summary.warnings;
  A(alarme(ohne) > 0, "Vorbedingung: Lücken bleiben sichtbar");
  A(alarme(mit) <= alarme(ohne), `Befunde ${alarme(ohne)} -> ${alarme(mit)}`);
  console.log(`  Fehler/Warnungen ohne Altzeilen ${ohne.summary.errors}/${ohne.summary.warnings}, mit ${mit.summary.errors}/${mit.summary.warnings}`);
});

test("Gegenprobe: Selbst eingeschaltete Altzeilen bleiben durch die Rechteliste gesperrt", () => {
  const ohne = datenbank(), an = mitAltbestand(ohne, { status: "healthy", activation_mode: "always_on" });
  A.deepEqual(aktiveIds(an), aktiveIds(ohne));
  const gruende = plan(an).ausgeschlossen.filter(x => altwege.some(w => "rp-" + w.id === x.id || w.id === x.legacy_source_id));
  A.equal(gruende.length, 164);
  for (const z of altzeilen().retrievalPaths.slice(0, 5)) A.throws(() => Rechte.pruefeAbruf(z.url));
});

test("Personen- und Mandatssuche bleibt: Sie entsteht aus dem Profil und läuft über GDELT", async () => {
  const S = require("../lib/helmut/scheduler");
  const profil = S.mergeProfileDefaults({ id: "mandat-c", fullName: "Probe Beispiel", party: "SPD", parliamentType: "Landtag",
    state: "Brandenburg", committees: ["Bildung"], focusTopics: ["Schule"] });
  const eigene = (await S.getSourcesForProfile(profil)).filter(q => q.id.startsWith("mandat-c-"));
  A(eigene.length > 0, "keine eigene Suche");
  A(eigene.every(q => !v1Sources.some(k => k.id === q.id)));
  const personen = [].concat(S.personNewsSource(profil) || []);
  A(personen.length > 0, "keine Personensuche");
  for (const q of [...eigene, ...personen]) A.match(q.rssUrl || q.url, /^https:\/\/(?:api|data)\.gdeltproject\.org\//, q.id);
});

(async () => {
  let fehler = 0;
  for (const [name, lauf] of tests) {
    try { await lauf(); console.log("ok - " + name); } catch (error) { fehler++; console.error("NICHT OK - " + name + "\n", error); }
  }
  console.log(`${tests.length - fehler}/${tests.length} bestanden`);
  process.exitCode = fehler ? 1 : 0;
})();
