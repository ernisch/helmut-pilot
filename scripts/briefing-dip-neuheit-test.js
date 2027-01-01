"use strict";
// DIP nennt nur Kalendertage und liefert frühestens am Folgetag. Neu fürs Briefing ist ein
// Dokument deshalb nach seiner Erfassung im Fenster, begrenzt durch seinen belegten Tag.
const A = require("node:assert/strict");
const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler"), D = require("../lib/helmut/dedup");
const Q = require("../lib/helmut/dip-quellfelder"), B = require("../lib/helmut/dip-bezug"), F = require("../lib/helmut/briefing-frische");
const V = require("../lib/helmut/briefing-bereichsvertrag"), C = require("../lib/helmut/briefingContract");
const P = require("../lib/helmut/briefing-speicher"), K = require("../lib/helmut/briefing-kandidatenzeit");
const AUS = "Ausschuss für Arbeit und Soziales";
const profil = { id: "mandat-synthetisch", parliamentType: "Bundestag", committee: AUS, committees: [AUS], focusTopics: ["Tarifbindung"], topics: ["Tarifbindung"] };
const TEXT = "Der Bundestag soll die Tarifbindung stärken. Die Bundesregierung wird aufgefordert, öffentliche Aufträge an Tariftreue zu knüpfen.";

// Zeile wie nach DIP-Abruf und Rohablage. `datum` = Dokumentdatum, `erfasst` = Abrufzeit.
function dokument({ nummer = "21/7601", datum = "2026-09-10", erfasst = "2026-09-11T00:00:20+00:00", ueberwiesen = null, ausschuss = AUS } = {}) {
  const url = `https://dserver.bundestag.de/btd/21/0${nummer.slice(3, 5)}/210${nummer.slice(3)}.pdf`;
  const doc = { ...DIP.normalizeDrucksache({ id: "70" + nummer.slice(3), typ: "Dokument", titel: "Tarifbindung stärken und Tariftreue sichern", datum,
    drucksachetyp: "Antrag", dokumentart: "Drucksache", dokumentnummer: nummer, herausgeber: "BT", wahlperiode: 21, urheber: [{ titel: "Fraktion Beispiel", bezeichnung: "BSP" }],
    vorgangsbezug: [], vorgangsbezug_anzahl: 0, fundstelle: { id: "1", dokumentart: "Drucksache", herausgeber: "BT", datum, dokumentnummer: nummer, pdf_url: url } }),
    volltext: { auszug: TEXT, zeichen: TEXT.length, hash: "abcdabcdabcdabcd" },
    ...(ueberwiesen ? { ueberweisung: B.ueberweisungstext([{ ausschuss, federfuehrung: true, datum: ueberwiesen }]) } : {}) };
  const row = D.toRawDocumentRow(S.dipDocToRawItem(doc));
  return { ...row, source_id: "dip", published_at: datum + "T00:00:00+00:00", retrieved_at: erfasst, dip_quellfelder: row.raw.helmutDipQuellfelder };
}
const morgen = tag => new Date(tag + "T06:10:00Z");
const fenster = tag => F.frischeFenster({ jetzt: morgen(tag), letzterErfolgAt: F.berlinTagVerschieben(tag, -1) + "T05:45:00Z" });
const neu = (doc, tag) => {
  const a = V.tagesAnlass([doc], morgen(tag), fenster(tag));
  return a?.art === "neue-quelle" ? [/Quellenstand: (\d{4}-\d{2}-\d{2})/.exec(a.text)[1]] : [];
};

let anzahl = 0;
const test = (name, fn) => { fn(); anzahl++; console.log("PASS " + name); };

test("Im täglichen Ablauf zählt ein DIP-Dokument genau in einem Briefing als neu", () => {
  const d = dokument();
  A(Date.parse(d.published_at) < Date.parse(fenster("2026-09-11").start), "Der Kalendertag allein liegt immer vor dem Fenster");
  A.deepEqual(neu(d, "2026-09-11"), ["2026-09-10"]);
  A.deepEqual(neu(d, "2026-09-12"), [], "Am Folgetag ist es kein neuer Anlass mehr");
  const verzug = dokument({ erfasst: "2026-09-14T00:00:20+00:00" });
  A.deepEqual(neu(verzug, "2026-09-11"), []); A.equal(neu(verzug, "2026-09-14").length, 1, "Späte Lieferung zählt am Tag der Ankunft");
});
test("Der Abruf allein macht kein altes Dokument neu", () => {
  A.deepEqual(neu(dokument({ datum: "2026-07-01" }), "2026-09-11"), []);
  A.equal(neu(dokument({ datum: "2026-09-04" }), "2026-09-11").length, 1, "Sieben Tage");
  A.deepEqual(neu(dokument({ datum: "2026-09-03" }), "2026-09-11"), [], "Acht Tage");
  A.deepEqual(neu(dokument({ datum: "2026-07-01", ueberwiesen: "2026-08-20" }), "2026-09-11"), [], "Alte Überweisung");
  for (const erfasst of [null, "2026-09-11", "unklar", "2026-09-12T00:00:00Z", "2026-09-09T12:00:00Z"])
    A.deepEqual(neu(dokument({ erfasst }), "2026-09-11"), [], String(erfasst));
  const d = dokument();
  A.deepEqual(neu({ ...d, retrievedAt: "2026-09-10T20:00:00Z" }, "2026-09-11"), [], "Widersprüchliche Abrufzeit");
  A.deepEqual(neu({ ...d, source_id: "andere" }, "2026-09-11"), [], "Nur DIP");
  A.deepEqual(neu({ ...d, dip_quellfelder: null, raw: null }, "2026-09-11"), [], "Nur mit bestätigten DIP-Angaben");
  A.equal(Q.neuErfasst(d, NaN, NaN), null);
});
test("Sommer- und Winterzeit verschieben keinen Tag", () => {
  for (const [datum, ankunft] of [["2026-10-24", "2026-10-25"], ["2026-10-25", "2026-10-26"], ["2027-03-27", "2027-03-28"], ["2027-03-28", "2027-03-29"]])
    A.equal(neu(dokument({ datum, erfasst: ankunft + "T00:00:20+00:00" }), ankunft).length, 1, datum);
});

const ko = { id: "ko-vg-1", vorgang_id: "vg-1", ko_version: 1, status: "neu", understanding_status: "complete", source_document_count: 1, confidence_score: 90,
  headline: "Tarifbindung stärken", display_title: "Tarifbindung stärken", display_summary: TEXT, was_ist_passiert: TEXT, warum_wichtig: "", recommendation: "",
  created_at: "2026-09-11T02:00:00Z", updated_at: "2026-09-11T02:00:00Z" };
const briefing = (doc, tag) => C.toBriefingContractV3({ profile: profil, now: morgen(tag), frischeFenster: fenster(tag), originalbelege: true,
  decisions: [{ knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, score: 70, decision: "Beobachten", matched_features: [{ type: "ausschuss", value: AUS }] }],
  kosById: { [ko.id]: ko }, knowledgeObjects: [ko], sourcesByVorgang: { "vg-1": [doc] } });

test("Das Briefing zeigt die überwiesene ältere Vorlage als neue Information, mit ihrem echten Datum", () => {
  const doc = dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-10" }), b = briefing(doc, "2026-09-11"), karte = b.items[0];
  A.equal(karte.aktuellerInformationsbeleg, true);
  A.equal(b.currentHelmutState.emptyState.kind, "information");
  A(karte.whyItMatters.endsWith("Laut Bundestag wurde die Vorlage am 10.09.2026 an den Ausschuss für Arbeit und Soziales überwiesen."), karte.whyItMatters);
  A.equal(karte.primarySource.publishedAt.slice(0, 10), "2026-07-01", "Das Dokumentdatum bleibt stehen");
  A.equal(karte.informationsQuelltag, undefined, "Kein Überweisungstag als Veröffentlichungsdatum");
  A.equal(karte.recommendedAction, "", "Neu heißt nicht Handlungsauftrag");
  A.equal(P.istInformationsbriefing(b), true, "Der Speicher erkennt das Informationsbriefing an");
  A.equal(P.istInformationsbriefing({ ...b, items: b.items.map(i => ({ ...i, informationsEreignisTag: "2026-07-01" })) }), false, "Alter Tag");
  A.equal(P.istInformationsbriefing({ ...b, items: b.items.map(i => ({ ...i, informationsErfasstAm: "2026-09-09T00:00:00Z" })) }), false, "Vor dem Fenster erfasst");
  const spaeter = briefing(doc, "2026-09-12");
  A(!spaeter.items.some(i => i.aktuellerInformationsbeleg)); A.notEqual(spaeter.currentHelmutState.emptyState?.kind, "information");
});
test("Nur die Überweisung an den eigenen Ausschuss wird dem Mandat genannt", () => {
  const b = briefing(dokument({ ueberwiesen: "2026-09-10", ausschuss: "Ausschuss für Gesundheit" }), "2026-09-11");
  A(!/überwiesen/.test(b.items[0]?.whyItMatters || ""));
});
test("Meldungsklasse folgt Erfassung oder Überweisung, die Zeitangabe nennt den Grund", () => {
  const ordne = item => F.ordneMeldungen([item], fenster("2026-09-20"), morgen("2026-09-20")).items[0];
  const alt = { meldungAt: "2026-07-01" };
  A.equal(ordne(alt).frischeKlasse, F.KLASSE_HINTERGRUND);
  const ueberwiesen = ordne({ ...alt, ueberwiesenAm: "2026-09-10" });
  A.equal(ueberwiesen.frischeKlasse, F.KLASSE_WEITERHIN); A.equal(ueberwiesen.zeitLabel, "Überwiesen: 10.09.2026"); A.equal(ueberwiesen.meldungAt, "2026-07-01");
  A.equal(ordne({ ...alt, ueberwiesenAm: "2026-08-01" }).frischeKlasse, F.KLASSE_HINTERGRUND, "Auch eine Überweisung veraltet");
  A.equal(ordne({ meldungAt: "2026-09-18", ueberwiesenAm: "2026-09-10" }).zeitLabel, F.berlinZeitLabel("2026-09-18", morgen("2026-09-20")));
  A.equal(ordne({ ...alt, informationsErfasstAm: "2026-09-20T00:00:20Z" }).frischeKlasse, F.KLASSE_NEU);
});
test("Eine frisch überwiesene Vorlage kommt auch mit altem Vorgang in die Auswahl", () => {
  const d = { knowledge_object_id: ko.id, vorgang_id: "vg-1" }, alt = { ...ko, created_at: "2026-07-02T00:00:00Z" };
  const waehle = doc => K.begrenzeErgaenzungen({ vorher: [], vorlaeufig: [d], kosById: { [ko.id]: alt }, sourcesByVorgang: { "vg-1": [doc] }, now: morgen("2026-09-11") });
  A.equal(waehle(dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-10" })).length, 1);
  A.equal(waehle(dokument({ datum: "2026-07-01" })).length, 0);
});
console.log(`${anzahl}/${anzahl} Gruppen bestanden; kein Abruf, kein Modell.`);
