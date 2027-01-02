"use strict";
// Vorfall aus einer Abnahme (02.01.2027): Ab acht Karten mit langem Auszug blendete die Lage alle Karten mit kurzem Auszug aus.
// Der neue Kabinettsbeschluss, die Frist in zwei Tagen und der heutige Ausschusstermin verschwanden hinter älteren Vorlagen.
// Geprüft werden der echte Lagepfad und das Briefing, ersetzt ist nur der Speicher. Alle Inhalte sind erfunden. Kein Netz, kein Modell.
const echteRechte = require("./fixtures/quellenrechte-offen")();
const A = require("node:assert/strict"), { mock } = require("node:test");
const JETZT = Date.parse("2026-11-11T05:10:00Z"); // Mittwoch, 06:10 Uhr in Berlin
mock.timers.enable({ apis: ["Date"], now: JETZT });
const L = require("../lib/helmut/lage"), storage = require("../lib/helmut/storage"), ai = require("../lib/helmut/ai"), B = require("../lib/helmut/briefingContract");
const E = require("../lib/helmut/quellen-bundestag-termine"), T = require("../lib/helmut/parlamentsbelege-produkt"), D = require("../lib/helmut/dedup");
const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler");
const metadaten = require("./fixtures/lage-quellenmetadaten");

const vor = tage => new Date(JETZT - tage * 86400000).toISOString(), GESTERN = "2026-11-10T11:30:00.000Z";
const MANDAT = { id: "lokal-digital", fullName: "Mara Muster", parliamentType: "Bundestag", state: "Niedersachsen",
  committees: ["Digitales und Staatsmodernisierung"], deputyCommittees: [], focusTopics: [] };
const LANG = "Die Vorlage beschreibt ausführlich, welche Stellen zuständig sind, welche Kosten entstehen und wann die nächsten Schritte beginnen sollen. Der Bericht nennt außerdem offene Punkte aus den Ländern.";
const KURZ = "Das Bundeskabinett hat das Digitalgesetz beschlossen. Es gilt ab März.";
function vorgang(id, titel, text, { am = vor(4), ko = {}, docs } = {}) {
  const url = docs?.[0]?.url || docs?.[0]?.canonical_url || "https://example.org/" + id;
  return { ko: { id: "ko-vg-" + id, vorgang_id: "vg-" + id, status: "neu", understanding_status: "complete", decision_level: "unknown",
    headline: titel, was_ist_passiert: text, updated_at: am, created_at: am, best_source_url: url, ...ko },
  docs: docs || [{ id: "rd-" + id, title: titel, summary: text, url, published_at: am, source_name: "Testquelle" }] };
}
const lange = n => Array.from({ length: n }, (_, i) => vorgang("alt" + i, `Digitalisierung der Verwaltung Teil ${i + 1}`, LANG, { am: vor(3 + i / 10) }));
// Drucksache mit gespeichertem Terminstand: Ausschusstagesordnung im amtlichen Aufbau.
async function beraten(id, nummer, tag) {
  const q = E.QUELLEN.find(x => T.rolle(MANDAT, x) === "Hauptausschuss"), titel = `Datenschutz in Behörden ${id}`, am = vor(9);
  const auszug = "Der Datenschutz in Behörden soll einfacher werden.";
  const row = { ...D.toRawDocumentRow(S.dipDocToRawItem({ volltext: { auszug, zeichen: auszug.length, hash: "a".repeat(64) },
    ...DIP.normalizeDrucksache({ id: 990000 + nummer, titel, drucksachetyp: "Antrag", dokumentart: "Drucksache", datum: am.slice(0, 10), wahlperiode: 21,
      urheber: [{ titel: "Fraktion Beispiel", einbringer: true }], vorgangsbezug: [{ id: String(880000 + nummer), titel, vorgangstyp: "Antrag" }],
      fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/081/210${nummer}.pdf` } }) })), retrieved_at: am };
  const text = `Mitteilung\nBerlin, den 5. November 2026\nDie Tagesordnung der 59. Sitzung des Ausschusses\n${tag}, 10:30 Uhr\nTagesordnungspunkt 1\nSynthetischer Testgegenstand\nBT-Drucksache 21/${nummer}`;
  const ordnung = E.tagesordnung(q, { url: "https://www.bundestag.de/resource/blob/999999/fixture.pdf", listedDay: "2026-11-06", listedMeeting: "59", revision: 0, visibility: "nichtoeffentlich" },
    Buffer.from("%PDF-deklarierte-Fiktion"), [text]);
  const [doc] = await T.mitGespeichertenStaenden([row], { leseParlamentsStaende: async () => [{ q, stand: E.baueStand(q, [ordnung], vor(0.1), "a".repeat(64)) }], now: () => JETZT });
  return vorgang(id, titel, auszug, { am, docs: [doc] });
}

const ersetzt = ["v3StoreReady", "listKnowledgeObjects", "listKnowledgeObjectsByIds", "listMatchingResults", "listAktuelleLageQuellen",
  "getSourcesForVorgang", "getRenderedBriefingV3", "saveRenderedBriefingV3", "insertRenderedBriefingV3"];
const vorher = Object.fromEntries(ersetzt.map(n => [n, storage[n]])), kiVorher = ai.generateLageBriefing;
async function lage(liste) {
  const pool = liste.map(x => x.ko), docs = Object.fromEntries(liste.map(x => [x.ko.vorgang_id, x.docs]));
  const nie = () => { throw new Error("Modell oder Schreiben unzulässig"); };
  Object.assign(storage, { v3StoreReady: () => true, listKnowledgeObjects: async () => pool,
    listKnowledgeObjectsByIds: async ids => pool.filter(k => ids.includes(k.id)), listMatchingResults: async () => [],
    listAktuelleLageQuellen: metadaten(pool, id => docs[id]), getSourcesForVorgang: async id => docs[id] || [],
    getRenderedBriefingV3: async () => null, saveRenderedBriefingV3: nie, insertRenderedBriefingV3: nie });
  ai.generateLageBriefing = nie;
  return ((await L.buildLageBriefing(MANDAT, { cacheOnly: true })).vorgaenge || []).map(k => k.vorgangId.slice(3));
}
const briefing = liste => B.toBriefingContractV3({ profile: MANDAT, now: new Date(JETZT), originalbelege: true, knowledgeObjects: liste.map(x => x.ko),
  kosById: Object.fromEntries(liste.map(x => [x.ko.id, x.ko])), sourcesByVorgang: Object.fromEntries(liste.map(x => [x.ko.vorgang_id, x.docs])),
  decisions: liste.map(x => ({ knowledge_object_id: x.ko.id, vorgang_id: x.ko.vorgang_id, score: 70, decision: "Beobachten", matched_features: [] })) })
  .items.map(i => String(i.knowledgeObjectId).slice(6));

let bestanden = 0, fehler = 0;
async function test(name, fn) {
  try { await fn(); bestanden++; console.log("PASS " + name); }
  catch (e) { fehler++; console.log(`FAIL ${name}: ${String(e.message).slice(0, 400)}`); }
}
(async () => {
  const wichtig = [vorgang("neu", "Bundesregierung beschließt Digitalgesetz", KURZ, { am: GESTERN }),
    vorgang("frist", "Stellungnahmen zum Datenschutz bis Freitag", "Verbände können bis Freitag Stellung zum Datenschutz nehmen.", { ko: { deadline: "2026-11-13" } }),
    await beraten("heute", 8123, "Mittwoch, dem 11. November 2026"), await beraten("morgen", 8122, "Donnerstag, dem 12. November 2026")];
  const ids = wichtig.map(x => x.ko.vorgang_id.slice(3));
  for (const [name, lies] of [["Lage", lage], ["Briefing", briefing]])
    await test(`${name}: Die achte lange Karte verdrängt weder Neues noch Frist noch nahen Termin`, async () => {
      for (const n of [7, 8]) {
        const gezeigt = await lies([...lange(n), ...wichtig]);
        for (const id of ids) A(gezeigt.includes(id), `${id} fehlt bei ${n} langen Karten: ${gezeigt}`);
      }
    });
  await test("Ältere Karten mit kurzem Auszug ohne Frist und ohne nahen Termin bleiben ausgeblendet", async () => {
    const rest = [vorgang("kurzalt", "Datenschutz im Verein", "Der Verein hat seine Regeln zum Datenschutz erneuert."),
      vorgang("abgelaufen", "Anhörung zum Datenschutz", "Die Anhörung zum Datenschutz ist beendet.", { ko: { deadline: "2026-11-06" } }),
      await beraten("freitag", 8121, "Freitag, dem 13. November 2026")];
    for (const lies of [lage, briefing]) {
      const gezeigt = await lies([...lange(8), ...rest]);
      for (const x of rest) A(!gezeigt.includes(x.ko.vorgang_id.slice(3)), `${x.ko.vorgang_id} steht zu Unrecht: ${gezeigt}`);
      A.equal(gezeigt.length, 8);
    }
  });
  Object.assign(storage, vorher); ai.generateLageBriefing = kiVorher; mock.timers.reset();
  if (typeof echteRechte === "function") echteRechte();
  console.log(`${bestanden}/${bestanden + fehler} Gruppen bestanden.`);
  process.exitCode = fehler ? 1 : 0;
})();
