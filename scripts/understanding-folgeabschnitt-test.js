"use strict";

// Lange Originale werden in Abschnitten gelesen. Ein spaeterer Abschnitt darf den Kern des
// Eintrags nicht durch einen Nebenpunkt ersetzen. Echte Fachfunktionen, isolierte Modell-
// und Speicherattrappen, erfundene Texte. Kein Netz/DB/LLM.
const assert = require("node:assert/strict");
const U = require("../lib/helmut/understanding");
const D = require("../lib/helmut/dedup");
const B = require("../lib/helmut/artikel-abschnitte");
const F = require("../lib/helmut/understanding-fachthemen");
const { leseQuellenLektuere } = require("../lib/helmut/quellen-lektuerebeleg");
const vorgangId = "vg-test-hafenordnung";
const KERNSATZ = "Der Rat hat die neue Hafenordnung mit den Stimmen der SPD beschlossen und regelt damit die Liegezeiten im Seehafen.";
const NEBENSATZ = "Ein Zusatzantrag der FDP zur Beleuchtung der Fischerboote wurde abgelehnt.";
const TEXT = `${KERNSATZ} ${"Die Beratung zu den Liegezeiten dauerte mehrere Stunden und behandelte viele Einzelheiten. ".repeat(100)}${NEBENSATZ}`;
const basis = { warum_wichtig: "Betrifft den Hafen.", wer_ist_betroffen: "Reedereien", ausschuesse: [], ministerien: [],
  risiken: [], chancen: [], zeitdruck: "mittel", handlungsempfehlung: "Keine Handlung aus den gelieferten Quellen ableitbar.",
  confidence_score: 80, why_relevant: "", recommendation: "", display_category: "Rat" };
const KERN = { ...basis, headline: "Rat beschliesst neue Hafenordnung", display_title: "Rat beschliesst neue Hafenordnung",
  was_ist_passiert: "Der Rat hat die neue Hafenordnung beschlossen.", display_summary: "Die Hafenordnung regelt Liegezeiten.",
  parteien: ["SPD"], event_type: "decision", tags: ["Hafenordnung"] };
const NEBEN = { ...basis, headline: "Rat lehnt Antrag zu Fischerbooten ab", display_title: "Rat lehnt Antrag zu Fischerbooten ab",
  was_ist_passiert: "Der Zusatzantrag wurde abgelehnt.", display_summary: "Es ging um die Beleuchtung.",
  warum_wichtig: "Betrifft Fischerboote.", confidence_score: 40, parteien: ["FDP"], tags: ["Fischerboote"] };
const mitBeleg = (antwort, id, passage) => ({ ...antwort,
  fachthemen_belege: antwort.tags.map(tag => ({ tag, quelle_id: id, feld: "auszug", passage })) });
function quelle(summary = TEXT, pfad = "hafenordnung", title = "Neue Hafenordnung im Rat") {
  return { ...D.toRawDocumentRow({ title, summary, url: `https://example.org/rat/${pfad}`, sourceName: "Testmedium",
    publishedAt: "2026-12-18T10:00:00Z" }), summary };
}
function stand(docs, antworten) {
  const p = { prompts: [], kos: [], unbekannt: 0 };
  const vertrag = { reserviere: async () => ({ erlaubt: true, fencing: 1 }), modellstart: async () => ({ erlaubt: true }),
    schreibrecht: async () => ({ erlaubt: true }), speichere: async ({ ko }) => { p.kos.push(ko); return { gespeichert: true, pruefbar: true }; },
    freigabe: async () => {}, freigabeOhneAufruf: async () => {}, ausgangUnbekannt: async () => { p.unbekannt++; },
    vormerkungLese: async () => ({ verfuegbar: true, vorhanden: false, fehlversuche: 0 }),
    vormerkungErhoehe: async () => {}, vormerkungLoese: async () => {} };
  const deps = { runId: "auftrag-hafen", canSpend: async () => ({ allowed: true }),
    requestUnderstanding: async prompt => { p.prompts.push(prompt); return structuredClone(antworten.shift()); },
    getExistingStreng: async () => p.kos.at(-1) || null, save: async () => { throw Error("Unbedingter Speicherweg unerlaubt"); },
    saveSources: async (_id, d) => ({ saved: d.length }), markFailed: async () => {}, modelName: () => "isolierte-attrappe",
    logSkip: () => {}, findVorgangCandidates: async () => [], listVorgangDocuments: async () => docs };
  return { p, deps, vertrag };
}
// Die Datenbank liefert JSON zurueck, keine Objektverweise des vorigen Laufs.
const gespeichert = s => JSON.parse(JSON.stringify(s.p.kos.at(-1)));
const lauf = (s, docs, existing, abschnitte, rest = docs.map(d => d.id)) => U.understandOneCluster({ documents: docs }, s.deps,
  { vorgangId, existing, vertrag: s.vertrag, quellenRestDokumentIds: rest, quellenAbschnitte: abschnitte });
async function ersterTeil(doc, folge) {
  const s = stand([doc], [mitBeleg(KERN, doc.id, KERNSATZ), ...folge]);
  assert.equal((await lauf(s, [doc], null, { [doc.id]: 0 })).status, "saved");
  assert.deepEqual(s.p.kos[0].tags, ["Hafenordnung"]);
  return s;
}
let pass = 0;
async function test(name, fn) { await fn(); pass++; console.log("PASS " + name); }

async function main() {
  await test("Teil 2 ergaenzt Akteure, der Kern aus Teil 1 bleibt samt belegtem Thema stehen", async () => {
    const doc = quelle(); assert.equal(B.segmentiere(doc.summary).count, 2);
    const s = await ersterTeil(doc, [mitBeleg(NEBEN, doc.id, NEBENSATZ)]), vorher = gespeichert(s);
    const r = await lauf(s, [doc], vorher, { [doc.id]: 1 });
    assert.equal(r.status, "updated", JSON.stringify(r)); assert.equal(r.promptAbschnitte[doc.id].index, 1);
    const ko = s.p.kos[1];
    assert.equal(ko.ko_version, 2);
    for (const feld of ["headline", "display_title", "was_ist_passiert", "display_summary", "warum_wichtig", "confidence_score",
      "event_type", "tags"]) assert.deepEqual(ko[feld], vorher[feld], feld);
    assert.deepEqual(ko.policy_field, vorher.policy_field);
    assert.deepEqual(ko.parteien, ["SPD", "FDP"]);
    assert.equal(leseQuellenLektuere(ko)[0].geleseneAbschnitte.length, 2);
    assert.equal(F.vollstaendigGebunden(JSON.parse(JSON.stringify(ko)), [doc]), true, "Themenbeleg gilt fuer die neue Version");
    assert.equal(F.vollstaendigGebunden({ ...ko, ko_version: 3 }, [doc]), false);
    assert(s.p.prompts[1].includes(NEBENSATZ) && !s.p.prompts[1].includes(KERNSATZ));
  });
  await test("Ein Folgeabschnitt ohne eigenes Ereignis gilt als gelesen statt die Auswertung zu verwerfen", async () => {
    const doc = quelle(), s = await ersterTeil(doc, [{ ...NEBEN, was_ist_passiert: "", headline: "", parteien: [], tags: [], fachthemen_belege: [] }]);
    const r = await lauf(s, [doc], gespeichert(s), { [doc.id]: 1 });
    assert.equal(r.status, "updated", JSON.stringify(r)); assert.equal(s.p.kos[1].headline, KERN.headline);
    assert.deepEqual(s.p.kos[1].parteien, ["SPD"]);
  });
  await test("Unbelegte Beteiligung sperrt auch den Folgeabschnitt; der Bestand bleibt unberuehrt", async () => {
    const doc = quelle(), s = await ersterTeil(doc, [{ ...NEBEN, parteien: ["SPD"] }]);
    const r = await lauf(s, [doc], gespeichert(s), { [doc.id]: 1 });
    assert.equal(r.status, "skipped-invalid"); assert.deepEqual(r.errors, ["quellenbeleg-parteien"]);
    assert.equal(s.p.kos.length, 1);
  });
  await test("Ein geaenderter Text beginnt wieder vorn und fasst den Eintrag vollstaendig neu", async () => {
    const doc = quelle(), s = await ersterTeil(doc, [NEBEN]);
    const neu = { ...doc, summary: `${NEBENSATZ} ${TEXT}` };
    const r = await lauf(s, [neu], gespeichert(s), { [doc.id]: 0 });
    assert.equal(r.status, "updated", JSON.stringify(r));
    assert.equal(s.p.kos[1].headline, NEBEN.headline); assert.deepEqual(s.p.kos[1].parteien, ["FDP"]);
  });
  await test("Kommt zugleich eine ungelesene Quelle hinzu, entsteht eine volle Neufassung", async () => {
    const doc = quelle(), zweite = quelle(NEBENSATZ, "fischerboote", "Hafenordnung: Antrag zu Fischerbooten abgelehnt");
    const s = await ersterTeil(doc, [NEBEN]);
    const r = await lauf(s, [doc, zweite], gespeichert(s), { [doc.id]: 1 });
    assert.equal(r.status, "updated", JSON.stringify(r)); assert.equal(s.p.kos[1].headline, NEBEN.headline);
  });
  await test("Ohne unversehrten Themennachweis wird kein altes Thema uebernommen", async () => {
    const doc = quelle(), s = await ersterTeil(doc, [mitBeleg(NEBEN, doc.id, NEBENSATZ)]), alt = gespeichert(s);
    alt.tags = ["Erfundenes Thema"];
    assert.equal(F.fuerNeueVersion(alt, 2), null);
    const r = await lauf(s, [doc], alt, { [doc.id]: 1 });
    assert.equal(r.status, "updated", JSON.stringify(r)); assert.deepEqual(s.p.kos[1].tags, ["Fischerboote"]);
  });
  console.log(`${pass}/${pass} Folgeabschnitte; keine Modell-, Netz- oder Datenbankaufrufe`);
}
main().catch(error => { console.error(error); process.exit(1); });
