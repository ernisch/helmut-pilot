"use strict";
// Anlass 23.12.2026: Dieselbe Kurzmeldung (hib) wurde abends voll und nachts nur als Auszug verstanden; es entstanden
// zwei Vorgänge. Ohne Netz, Datenbank und Modell; alle Inhalte sind erfunden.
const A = require("node:assert/strict");
const U = require("../lib/helmut/understanding"), P = require("../lib/helmut/scalable-pipeline"), D = require("../lib/helmut/dedup");
const L = require("../lib/helmut/quellen-lektuerebeleg"), R = require("../lib/helmut/roh-quellenstaende");
const row = url => D.toRawDocumentRow({ title: "Beispielregel im Arbeitsrecht", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
  url, publishedAt: "2026-12-22T14:36:49Z", retrievedAt: "2026-12-23T00:01:00Z", summary: "Kurzer Auszug zur Beispielregel." });
const DOC = row("https://www.bundestag.de/presse/hib/kurzmeldungen-1000001");
const vorgang = (artikelkontext, mehr = {}, doc = DOC) => {
  const ko = { id: "ko-vg-beispiel", vorgang_id: "vg-beispiel", ko_version: 1, source_document_count: 1, status: "neu", understanding_status: "complete" };
  const quellen = [{ ...L.quellenLektuereBeleg({ quelle_id: doc.id, titel: doc.title, artikelkontext }), ...mehr }];
  const beleg = { version: 2, vorgangId: ko.vorgang_id, koVersion: 1, quellen };
  ko.classification_confidence = { helmut_quellen_lektuere: { ...beleg, belegHash: L.hash([2, ko.vorgang_id, 1, quellen]) } };
  return ko;
};
const VOLL = { text: "Voller Artikeltext", textHash: "x" };
// `weiter` bedeutet: der normale Weg läuft an; er endet hier absichtlich an einer Lesestörung.
const lauf = async (ko, { doc = DOC, rest = [doc.id], deps = {}, opts = {} } = {}) => U.understandOneCluster(U.clusterRawDocuments([doc])[0], {
  runId: "lauf", findeAmtlicheDirektfassung: async () => ko && { ko_id: ko.id, vorgang_id: ko.vorgang_id, ko_version: ko.ko_version },
  getExistingStreng: async id => id === ko?.vorgang_id ? ko : null, findVorgangCandidates: async () => { throw Error("weiter"); },
  listVorgangDocuments: async () => [{ ...doc, title: doc.title + " - Deutscher Bundestag" }],
  verstehenVertrag: () => A.fail("keine Reservierung"), canSpend: () => A.fail("kein Budget"), requestUnderstanding: () => A.fail("kein Modell"),
  saveSources: () => A.fail("kein Schreiben"), ...deps }, { quellenRestDokumentIds: rest, ...opts });
const weiter = out => out.begruendung === "kandidaten-lesefehler";
let n = 0; const tests = [], test = (name, fn) => tests.push([name, fn]);

test("Der Auszug einer voll gelesenen Kurzmeldung endet ohne Modell und ohne Schreiben", async () => {
  const out = await lauf(vorgang(VOLL));
  A.deepEqual([out.status, out.vorgangId, out.begruendung, out.bereitsGeleseneId],
    ["duplicate", "vg-beispiel", "kurzmeldung-bereits-voll-gelesen", DOC.id]);
});
test("Nur als Auszug, teilweise oder gar nicht gelesen: der normale Weg läuft", async () => {
  A.ok(weiter(await lauf(vorgang(null)))); A.ok(weiter(await lauf(null)));
  const teil = index => ({ abschnitt: { index, count: 2, bundleHash: "a".repeat(64) }, geleseneAbschnitte: Array(index + 1).fill("b".repeat(64)) });
  A.ok(weiter(await lauf(vorgang(VOLL, teil(0)))));
  A.equal((await lauf(vorgang(VOLL, teil(1)))).status, "duplicate");
});
test("Andere Seiten, freie Läufe und Betreiberfreigaben bleiben unverändert", async () => {
  const nie = { findeAmtlicheDirektfassung: async () => A.fail("nicht fragen") };
  const andere = row("https://www.bundestag.de/presse/pressemitteilungen/beispiel-1000001");
  A.ok(weiter(await lauf(null, { doc: andere, deps: nie })));
  A.ok(weiter(await lauf(vorgang(VOLL), { rest: [], deps: nie })));
  A.ok(weiter(await lauf(vorgang(VOLL), { deps: nie, opts: { wiederaufnahmeFreigabe: true } })));
});
test("Eine geänderte Überschrift kann eine Berichtigung sein und läuft normal", async () => {
  A.ok(weiter(await lauf(vorgang(VOLL), { deps: { listVorgangDocuments: async () => [{ ...DOC, title: "Alte Überschrift - Deutscher Bundestag" }] } })));
});
test("Lesestörung und Versionswechsel schließen nichts ab, zwei Altvorgänge blockieren nicht", async () => {
  const stoerung = fehler => ({ deps: { findeAmtlicheDirektfassung: async () => { throw Error(fehler); } } });
  const ko = vorgang(VOLL);
  for (const out of [await lauf(ko, stoerung("Leseweg gestört")),
    await lauf(ko, { deps: { getExistingStreng: async () => ({ ...ko, ko_version: 2 }) } })])
    A.deepEqual([out.status, out.begruendung], ["skipped-bestandslesefehler", "kurzmeldung-lesefehler"]);
  A.ok(weiter(await lauf(ko, stoerung("amtliche-direktfassung-bestand-mehrdeutig"))));
});
test("Der Auftrag gilt nur mit passender Dokumentkennung als erledigt", async () => {
  const JETZT = Date.parse("2026-12-23T00:10:00Z");
  const auftrag = async (id, quellenAbschnitte = {}) => P.HANDLER.document_understanding({ id: "auftrag", priority: 40, createdAt: "2026-12-23T00:02:00Z", freshnessWindow: "2026-12-23T00Z",
    payload: { ...P.einzelArtikelAuftrag({ id: DOC.id, stand: R.standHash(DOC) }).payload, quellenAbschnitte, quellenRestDokumentIds: [DOC.id] } }, {
    now: () => JETZT, env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_VERSTEHEN_CAS: "on" },
    ladeRohdokumente: async () => [DOC], ladeRohdokumentStaende: async () => [DOC], listFullProfiles: async () => [], verstehenKonkurrenz: () => false,
    klassen: { belege: async () => ({ erlaubt: true, slot: "t" }), gebeFrei: async () => {} },
    budget: { reserviere: async () => ({ erlaubt: true }), melde: async () => {} },
    eagerUnderstanding: async () => ({ processed: 1, counts: { duplicate: 1 }, results: [{ vorgangId: "vg-beispiel", status: "duplicate",
      begruendung: "kurzmeldung-bereits-voll-gelesen", bereitsGeleseneId: id }] }) }, { auftragsDeadlineMs: JETZT + 120000 });
  const fertig = await auftrag(DOC.id); A.equal(fertig.ok, true, JSON.stringify(fertig));
  A.deepEqual(fertig.fortschrittPayload?.quellenRestDokumentIds ?? [], []);
  const mitten = await auftrag(DOC.id, { [DOC.id]: 1 }); A.equal(mitten.ok, true, JSON.stringify(mitten));
  A.deepEqual(mitten.fortschrittPayload?.quellenAbschnitte, {}, JSON.stringify(mitten));
  const offen = await auftrag("rd-" + "f".repeat(64)); A.notEqual(offen.ok, true, JSON.stringify(offen));
});
(async () => {
  for (const [name, fn] of tests) try { await fn(); n++; console.log("PASS " + name); } catch (e) { console.log("FAIL " + name + "\n" + (e.stack || e)); }
  console.log(`${n} von ${tests.length} Tests bestanden`); process.exit(n === tests.length ? 0 : 1);
})();
