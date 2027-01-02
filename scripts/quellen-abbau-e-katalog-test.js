"use strict";

// Abbauplan Schritt E: Im Code-Katalog und in den erzeugten Seeds steht keine Quelle ohne Erlaubnis mehr, außer den
// unten einzeln begründeten offenen Fällen. Ohne Netz, Modell, Production.
const A = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const ROOT = path.join(__dirname, ".."), ARCH = "../lib/helmut/quellenarchitektur/";
const { v1Sources } = require("../lib/helmut/sources");
const { buildFullModel } = require(ARCH + "index");
const { buildLandesmodulSeed, dbMethod } = require(ARCH + "seeds/landesmodule-quellen");
const Rechte = require("../lib/helmut/quellenrechte");
const Fach = require(ARCH + "seeds/fach-parteiquellen");
const { fensterTageFuerDokument } = require("../lib/helmut/artikel-tagesrelevanz");
const { altquellen } = require("./fixtures/abbau-e-altbestand");

// Offene Fälle, nicht geraten (Plan Abschnitt 1). Wer einen klärt, streicht ihn hier.
const OFFEN = new Map([
  ["fach-bibb-qube-21168", "Text frei (Einzeldokument mit Lizenz), nur der Datumsbeleg ist gesperrt"],
  ["sn-regierung-medienservice", "Entfernen oder auf Titel-Feed umbauen ist offen"],
  ["bb-plenum", "Bedingungen noch nicht im Original gelesen"],
  // Wege des vorbereiteten Berliner und Brandenburger Aktivierungsplans. Ihr Entfernen ändert dessen SQL.
  ["be-landesparlament", "Aktivierungsplan"], ["be-regionale_leitmedien", "Aktivierungsplan"],
  ["rbb24-politik", "Aktivierungsplan"], ["be-partei_pilot", "Aktivierungsplan"],
  ["be-fraktion_pilot", "Aktivierungsplan"], ["bb-partei_pilot", "Aktivierungsplan"]
]);

const bund = buildFullModel(), land = buildLandesmodulSeed(), katalog = new Map(v1Sources.map(q => [q.id, q]));
const wege = [...bund.retrievalPaths, ...land.retrievalPaths.map(p => ({ ...p, method: dbMethod(p.method) }))];
const quelle = weg => katalog.get(weg.legacy_source_id)
  || { id: weg.legacy_source_id, url: weg.url, crawlMethod: weg.method };
const tests = [], test = (name, lauf) => tests.push([name, lauf]);

test("Quellenliste, Katalog und Landesmodul führen nur erlaubte Quellen und die begründeten offenen Fälle", () => {
  const gesperrt = new Set([...v1Sources.filter(q => Rechte.quelleGesperrt(q) !== null).map(q => q.id),
    ...wege.filter(w => Rechte.quelleGesperrt(quelle(w)) !== null).map(w => w.legacy_source_id)]);
  A.deepEqual([...gesperrt].sort(), [...OFFEN.keys()].sort());
});

test("Erlaubte Quellen sind geblieben", () => {
  const heute = new Set([...v1Sources.map(q => q.id), ...wege.map(w => w.legacy_source_id)]);
  for (const id of ["dip", "bundesregierung", "bundestag-abstimmungslisten", "bb-landtag-beschlossene-gesetze",
    "be-landesregierung", "be-drucksachen", "be-plenum", "bb-landtag-presse", "amt-bgbl-1-rss", "fach-irights-rss"])
    A(heute.has(id), id);
});

test("Keine entfernte Quelle kehrt in Liste, Katalog oder erzeugte Seeds zurück", () => {
  const heute = new Set([...v1Sources.map(q => q.id), ...wege.map(w => w.legacy_source_id)]);
  A.equal(altquellen.length, 60);
  A.deepEqual(altquellen.filter(q => heute.has(q.id)).map(q => q.id), []);
  const entfernt = [...altquellen.map(q => q.id), "bb-havel-amtsblatt", "be-hauptausschuss-verlauf",
    "be-landtag-termine-plenum", "be-landtag-termine-ausschuesse"];
  for (const datei of ["20260713_source_architecture_seed.sql", "20260717_landesmodul_be_bb_seed.sql"]) {
    const sql = fs.readFileSync(path.join(ROOT, "supabase/seeds", datei), "utf8");
    A.deepEqual(entfernt.filter(id => sql.includes(`'rp-${id}'`)), [], datei);
  }
});

test("Die Sperre bleibt: Jede entfernte Quelle wird ohne Katalogeintrag weiter abgewiesen", () => {
  for (const q of altquellen) A(Rechte.quelleGesperrt(q), q.id);
});

test("Gespeicherte Beiträge behalten amtliches Zeitfenster und Parteizuordnung", () => {
  for (const id of ["bundestag", "bmas", "bt-fach-gesundheit-rss", "fach-rki-rss", "fach-swp-rss"])
    A.equal(fensterTageFuerDokument({ source_id: id }), 14, id);
  A.equal(fensterTageFuerDokument({ source_id: "tagesschau-politik" }), 3);
  for (const [id, partei] of [["linksfraktion", "Die Linke"], ["partei-cdu-direkt-rss", "CDU"], ["partei-spd-direkt-rss", "SPD"],
    ["partei-fdp-direkt-rss", "FDP"], ["partei-csu-direkt-rss", "CSU"]]) A.equal(Fach.parteiAusPmDirektquelle(id), partei, id);
});

let fehler = 0;
for (const [name, lauf] of tests) {
  try { lauf(); console.log("ok - " + name); } catch (error) { fehler++; console.error("NICHT OK - " + name + "\n", error.message.slice(0, 600)); }
}
console.log(`${tests.length - fehler}/${tests.length} bestanden`);
process.exitCode = fehler ? 1 : 0;
