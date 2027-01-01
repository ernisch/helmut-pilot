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
function dokument({ nummer = "21/7601", datum = "2026-09-10", erfasst = "2026-09-11T00:00:20+00:00", ueberwiesen = null, ausschuss = AUS, ziele = null, text = TEXT } = {}) {
  const url = `https://dserver.bundestag.de/btd/21/0${nummer.slice(3, 5)}/210${nummer.slice(3)}.pdf`;
  const doc = { ...DIP.normalizeDrucksache({ id: "70" + nummer.slice(3), typ: "Dokument", titel: "Tarifbindung stärken und Tariftreue sichern", datum,
    drucksachetyp: "Antrag", dokumentart: "Drucksache", dokumentnummer: nummer, herausgeber: "BT", wahlperiode: 21, urheber: [{ titel: "Fraktion Beispiel", bezeichnung: "BSP" }],
    vorgangsbezug: [], vorgangsbezug_anzahl: 0, fundstelle: { id: "1", dokumentart: "Drucksache", herausgeber: "BT", datum, dokumentnummer: nummer, pdf_url: url } }),
    ...(text ? { volltext: { auszug: text, zeichen: text.length, hash: "abcdabcdabcdabcd" } } : {}),
    ...(ueberwiesen || ziele ? { ueberweisung: B.ueberweisungstext(ziele || [{ ausschuss, federfuehrung: true, datum: ueberwiesen }]) } : {}) };
  const row = D.toRawDocumentRow(S.dipDocToRawItem(doc));
  return { ...row, source_id: "dip", published_at: datum + "T00:00:00+00:00", retrieved_at: erfasst, dip_quellfelder: row.raw.helmutDipQuellfelder };
}
const morgen = tag => new Date(tag + "T06:10:00Z");
const fenster = tag => F.frischeFenster({ jetzt: morgen(tag), letzterErfolgAt: F.berlinTagVerschieben(tag, -1) + "T05:45:00Z" });
const neu = (doc, tag, profile = profil) => {
  const a = V.tagesAnlass([doc], morgen(tag), fenster(tag), {}, profile);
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
const briefing = (doc, tag, { profile = profil, decision = "Beobachten", versorgung, vorgang = {} } = {}) => C.toBriefingContractV3({ profile, versorgung, now: morgen(tag), frischeFenster: fenster(tag), originalbelege: true,
  decisions: [{ knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, score: 70, decision, matched_features: decision === "Ignorieren" ? [] : [{ type: "ausschuss", value: AUS }] }],
  kosById: { [ko.id]: { ...ko, ...vorgang } }, knowledgeObjects: [{ ...ko, ...vorgang }], sourcesByVorgang: { "vg-1": [doc] } });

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
  A.equal(ordne({ ...alt, ueberwiesenAm: "2026-09-25" }).frischeKlasse, F.KLASSE_HINTERGRUND, "Ein künftiger Tag macht nichts neu");
  A.equal(ordne({ ...alt, informationsErfasstAm: "2026-09-20T00:00:20Z" }).frischeKlasse, F.KLASSE_NEU);
});
test("Eine frisch überwiesene Vorlage kommt auch mit altem Vorgang in die Auswahl", () => {
  const d = { knowledge_object_id: ko.id, vorgang_id: "vg-1" }, alt = { ...ko, created_at: "2026-07-02T00:00:00Z" };
  const waehle = doc => K.begrenzeErgaenzungen({ vorher: [], vorlaeufig: [d], kosById: { [ko.id]: alt }, sourcesByVorgang: { "vg-1": [doc] }, now: morgen("2026-09-11"), fenster: fenster("2026-09-11"), profile: profil });
  A.equal(waehle(dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-10" })).length, 1);
  A.equal(waehle(dokument({ datum: "2026-07-01" })).length, 0);
  A.equal(waehle(dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-09", erfasst: "2026-09-10T09:00:00+00:00" })).length, 1, "Das echte Fenster seit dem letzten Briefing zählt, nicht der Vorabend");
});

const GES = "Ausschuss für Gesundheit", LESER = morgen("2026-09-11");
test("Jeder Ausschuss behält seinen eigenen Überweisungstag", () => {
  const ziele = [{ ausschuss: AUS, federfuehrung: true, datum: "2026-09-03" }, { ausschuss: GES, federfuehrung: false, datum: "2026-09-10" }];
  A.equal(B.ueberweisungstext(ziele), `Ausschussüberweisung laut DIP am 2026-09-10: ${AUS} (federführend) am 2026-09-03; ${GES}.`);
  const doc = dokument({ datum: "2026-07-01", ziele, erfasst: "2026-09-11T00:00:20+00:00" });
  A.deepEqual(neu(doc, "2026-09-11"), [], "Ein später hinzugekommener Ausschuss macht die eigene Überweisung nicht neu");
  A(!briefing(doc, "2026-09-11").items.some(i => i.aktuellerInformationsbeleg || /10\.09\.2026 an den Ausschuss für Arbeit/.test(i.whyItMatters || "")));
  const gesundheit = { ...profil, committee: GES, committees: [GES] };
  A.deepEqual(neu(doc, "2026-09-11", gesundheit), ["2026-09-10"]);
  A.equal(Q.eigeneUeberweisung(doc, gesundheit, LESER).satz, "Laut Bundestag wurde die Vorlage am 10.09.2026 an den Ausschuss für Gesundheit überwiesen.");
  A.equal(Q.eigeneUeberweisung(doc, profil, LESER).datum, "2026-09-03");
  const ohneTag = B.ueberweisungstext([{ ausschuss: AUS, federfuehrung: true, datum: "" }, ziele[1]]);
  A(ohneTag.includes(AUS + " (federführend) ohne Tagesangabe; ")); A.equal(B.eigeneUeberweisung(ohneTag, profil, LESER), null, "Kein fremder Tag für eine undatierte Überweisung");
  A.equal(B.ueberweisungstext([ziele[0], { ...ziele[0], datum: "2026-09-08" }]), `Ausschussüberweisung laut DIP am 2026-09-08: ${AUS} (federführend).`);
});
test("Nur Ausschüsse eines Bundestagsmandats zählen, Stellvertretung ist kein ordentlicher Sitz", () => {
  const text = B.ueberweisungstext([{ ausschuss: AUS, federfuehrung: true, datum: "2026-09-10" }]);
  A.equal(B.eigeneUeberweisung(text, { ...profil, parliamentType: "Landtag", state: "Brandenburg" }, LESER), null, "Gleichnamiger Landtagsausschuss");
  A.equal(B.eigeneUeberweisung(text, profil, LESER).ordentlich, true);
  A.equal(B.eigeneUeberweisung(text, { parliamentType: "Bundestag", deputyCommittees: [AUS] }, LESER).ordentlich, false);
});

const geprueft = { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] };
const FREMD = "Der Bundestag berät die Änderung des Gesetzes über die Statistik der Binnenfischerei. Die Erhebung soll künftig alle fünf Jahre erfolgen.";
const fremd = { headline: "Statistik der Binnenfischerei", display_title: "Statistik der Binnenfischerei", display_summary: FREMD, was_ist_passiert: FREMD };
test("Ein neues Dokument ohne Bezug zum Mandat lässt die Ruhelage stehen", () => {
  const stand = (doc, opts) => briefing(doc, "2026-09-11", { versorgung: geprueft, vorgang: fremd, ...opts }).currentHelmutState.emptyState;
  for (const decision of ["Ignorieren", "Beobachten"]) {
    A.equal(stand(dokument({ text: FREMD }), { decision }).kind, "quiet", decision);
    A.equal(stand(dokument({ text: FREMD, ueberwiesen: "2026-09-10", ausschuss: GES }), { decision }).kind, "quiet", decision + ", fremder Ausschuss");
  }
  const andereQuelle = { ...dokument({ text: FREMD }), source_id: "andere", dip_quellfelder: null, raw: null, published_at: "2026-09-10T18:00:00+00:00" };
  A.equal(stand(andereQuelle, { decision: "Ignorieren" }).headline, "Fachliche Einordnung noch offen", "Für andere Quellen bleibt die Regel gleich");
});
test("Die Überweisung an den eigenen Ausschuss ist auch ohne Themenwort eine Information", () => {
  for (const decision of ["Beobachten", "Ignorieren"]) {
    const b = briefing(dokument({ text: FREMD, datum: "2026-07-01", ueberwiesen: "2026-09-10" }), "2026-09-11", { versorgung: geprueft, vorgang: fremd, decision });
    A.equal(b.currentHelmutState.emptyState.kind, "information", decision);
    A.equal(b.items[0].aktuellerInformationsbeleg, true, decision);
    A(b.items[0].whyItMatters.endsWith("am 10.09.2026 an den Ausschuss für Arbeit und Soziales überwiesen."), b.items[0].whyItMatters);
    A.equal(b.items[0].recommendedAction, ""); A.equal(P.istInformationsbriefing(b), true);
  }
});
test("Auch ohne Volltext erscheint neue Ausschussarbeit als Information", () => {
  const ohneText = { display_summary: "", was_ist_passiert: "" };
  for (const decision of ["Beobachten", "Ignorieren"]) {
    const b = briefing(dokument({ text: null, datum: "2026-07-01", ueberwiesen: "2026-09-10" }), "2026-09-11", { versorgung: geprueft, vorgang: ohneText, decision });
    A.equal(b.currentHelmutState.emptyState.kind, "information", decision);
  }
});
test("Offen bleibt nur neue Arbeit eines ordentlichen Ausschusses, die niemand beurteilt hat", () => {
  const { aktuellerFachstandOffen } = require("../lib/helmut/fachliche-einordnung");
  const ueberwiesen = dokument({ text: FREMD, datum: "2026-07-01", ueberwiesen: "2026-09-10" });
  const offen = ({ docs = [ueberwiesen], profile = profil, decisions = [] } = {}) => aktuellerFachstandOffen({ vorgaenge: [{ ko: { ...ko, ...fremd }, docs }],
    decisions, profilId: profil.id, jetzt: morgen("2026-09-11"), fenster: fenster("2026-09-11"), profile });
  const ignoriert = { knowledge_object_id: ko.id, user_id: profil.id, decision: "Ignorieren", matched_features: [] };
  const stellvertretung = { ...profil, committee: "", committees: [], deputyCommittees: [AUS] };
  A.equal(offen(), true, "Vorgang ohne Entscheidung");
  A.equal(offen({ decisions: [ignoriert] }), true);
  A.equal(offen({ decisions: [{ ...ignoriert, redaktionellerRang: 2 }] }), false, "Redaktionell beurteilt");
  A.equal(offen({ profile: stellvertretung }), false, "Nur Stellvertretung");
  A.equal(offen({ docs: [dokument({ text: FREMD, datum: "2026-07-01", ueberwiesen: "2026-09-10", ausschuss: GES })] }), false, "Fremder Ausschuss");
  const presse = { id: "rd-presse", source_id: "andere", title: "Meldung", url: "https://example.org/a/meldung-1", summary: FREMD, published_at: "2026-09-10T18:00:00+00:00", retrieved_at: "2026-09-10T18:05:00+00:00" };
  A.equal(offen({ docs: [dokument({ text: FREMD }), presse] }), true, "Eine andere neue Quelle bleibt offen, auch neben DIP");
  const b = briefing(ueberwiesen, "2026-09-11", { versorgung: geprueft, vorgang: fremd, decision: "Ignorieren", profile: { ...stellvertretung, focusTopics: [], topics: [] } });
  A.equal(b.currentHelmutState.emptyState.kind, "quiet", "Stellvertretung kippt die Ruhelage nicht");
});
test("Nur eine Überweisung ab dem Dokumentdatum zählt", () => {
  A.equal(Q.eigeneUeberweisung(dokument({ datum: "2026-09-10", ueberwiesen: "2026-09-09" }), profil, LESER), null);
  const doc = dokument({ ueberwiesen: "2026-09-10" }), anlass = profile => V.tagesAnlass([doc], morgen("2026-09-11"), fenster("2026-09-11"), {}, profile);
  A.equal(anlass(profil).nurErfasst, undefined, "Eigene Ausschussarbeit ist mehr als eine Erfassung");
  A.equal(anlass({ ...profil, committee: GES, committees: [GES] }).nurErfasst, true);
  A.equal(anlass({ ...profil, committee: "", committees: [], deputyCommittees: [AUS] }).nurErfasst, true, "Stellvertretung allein ist nur erfasst");
});

const SATZ = "Laut Bundestag wurde die Vorlage am 10.09.2026 an den Ausschuss für Arbeit und Soziales überwiesen.";
const L = require("../lib/helmut/lage"), T = require("../lib/helmut/tagespaket-auslieferung"), E = require("../lib/helmut/lage-quellenbeleg");
const FACH = "Der Sachstand zur Tarifbindung fällt in das Fachgebiet des Ausschusses für Arbeit und Soziales.";
// Der Kundenleser mit der gespeicherten Karte. `mitText` = zum Tag gibt es einen geprüften Lagetext mit Quellen.
const gelesen = (doc, { profile = profil, mitText = true, karte = {}, jetzt = LESER } = {}) => {
  const gespeichert = JSON.parse(JSON.stringify({ vorgangId: "vg-1", displayTitle: ko.headline, displaySummary: TEXT, sources: [L.mapSource(doc)], ...karte }));
  const lage = { paragraphs: [], vorgaenge: [gespeichert] };
  T.bindeLageMandatsbezug(lage, mitText ? { quellen: E.baueEingabe([ko], { "vg-1": [doc] }, morgen("2026-09-11")) } : null, profile, mitText, jetzt);
  return lage.vorgaenge[0];
};
test("Die Lage nennt die Überweisung mit demselben Satz wie das Briefing, das Dokumentdatum bleibt", () => {
  const doc = dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-10" }), karte = gelesen(doc);
  A.equal(karte.relevanz.satz, `${FACH} ${SATZ}`);
  A(briefing(doc, "2026-09-11").items[0].whyItMatters.endsWith(SATZ));
  A.equal(karte.sources[0].publishedAt, "2026-07-01"); A.equal(karte.sources[0].dateLabel, "1. Juli 2026");
  A(karte.relevanz.belege.some(b => b.art === "haupt"), "Der Fachbezug bleibt belegt");
  A.equal(gelesen(dokument()).relevanz.satz, FACH, "Ohne Überweisung bleibt alles wie bisher");
  A.equal(gelesen(dokument({ datum: "2026-09-10", ueberwiesen: "2026-09-09" })).relevanz.satz, FACH, "Nicht vor dem Dokumentdatum");
});
test("An einem ruhigen Tag ohne Lagetext bleibt der Überweisungssatz der Grund, am Folgetag ist er keine Neuigkeit", () => {
  const doc = dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-10" });
  A.deepEqual(gelesen(doc, { mitText: false }).relevanz, { belege: [], satz: SATZ });
  A.equal(gelesen(dokument({ datum: "2026-07-01" }), { mitText: false }).relevanz, undefined);
  A.equal(briefing(doc, "2026-09-11").items[0].aktuellerInformationsbeleg, true);
  A(!briefing(doc, "2026-09-12").items.some(i => i.aktuellerInformationsbeleg));
});
test("Der Lagesatz entsteht nur aus dem lesenden Bundestagsmandat, nie aus einem gespeicherten Grund", () => {
  const doc = dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-10" }), fremd = { satz: `${FACH} ${SATZ}`, belege: [] };
  const gesundheit = { ...profil, committee: GES, committees: [GES], focusTopics: [], topics: [] };
  for (const profile of [gesundheit, { ...profil, parliamentType: "Landtag", state: "Brandenburg" }]) for (const mitText of [true, false])
    A(!/überwiesen/.test(gelesen(doc, { profile, mitText, karte: { relevanz: fremd } })?.relevanz?.satz || ""), `${profile.parliamentType} ${mitText}`);
  const neutral = L.mapSource(dokument({ datum: "2026-07-01", ziele: [{ ausschuss: AUS, federfuehrung: true, datum: "2026-09-03" }, { ausschuss: GES, federfuehrung: false, datum: "2026-09-10" }] }));
  A.deepEqual(neutral.ueberweisungLautDIP, { datum: "2026-09-10", dokumentdatum: "2026-07-01", ausschuesse: [`${AUS} (federführend) am 2026-09-03`, GES] }, "Die Quelle nennt alle Ausschüsse und kein Profil");
  A.equal(Q.eigeneUeberweisungAusQuellen([neutral], profil, LESER).datum, "2026-09-03"); A.equal(Q.eigeneUeberweisungAusQuellen([neutral], gesundheit, LESER).datum, "2026-09-10");
  A.equal(Q.eigeneUeberweisungAusQuellen([neutral], null, LESER), null);
});
test("Ein wiederholter alter Grund verschwindet auch mit angehängtem Überweisungssatz", () => {
  const doc = dokument({ datum: "2026-07-01", ueberwiesen: "2026-09-10" }), relevanz = { satz: `${FACH} ${SATZ}`, belege: [] };
  for (const whyRelevant of [FACH, relevanz.satz]) A.equal(gelesen(doc, { karte: { relevanz, whyRelevant } }).whyRelevant, undefined);
  for (const whyRelevant of ["Eigene Einordnung.", "", "Der Sachstand", FACH.slice(0, -1), `${FACH} Laut Bundestag`]) A.equal(gelesen(doc, { karte: { relevanz, whyRelevant } }).whyRelevant, whyRelevant);
});
test("Eine Überweisung nach dem Berliner Tag des Lesers ist noch nicht geschehen", () => {
  const am = tag => dokument({ datum: "2026-09-10", ueberwiesen: tag });
  A.equal(gelesen(am("2026-12-20")).relevanz.satz, FACH); A.equal(gelesen(am("2026-12-20"), { mitText: false }).relevanz, undefined);
  A(gelesen(am("2026-09-11")).relevanz.satz.includes("am 11.09.2026"), "Der heutige Tag ist erlaubt"); A.equal(gelesen(am("2026-09-12")).relevanz.satz, FACH);
  // 22:30 UTC ist in Berlin schon der nächste Tag.
  const lies = (zeit, doc = am("2026-09-12")) => Q.eigeneUeberweisung(doc, profil, zeit)?.datum || null;
  A.equal(lies(new Date("2026-09-11T21:59:00Z")), null); A.equal(lies(new Date("2026-09-11T22:30:00Z")), "2026-09-12");
  for (const zeit of [undefined, null, new Date(NaN)]) A.equal(lies(zeit, am("2026-09-10")), null, "Ohne Uhr keine Aussage und keine Systemzeit");
  // Dieselbe Regel im Briefing: kein Satz und keine Zeitangabe aus der Zukunft.
  const zukunft = briefing(dokument({ ueberwiesen: "2026-12-20" }), "2026-09-11");
  A(zukunft.items.length > 0); A(!JSON.stringify(zukunft).includes("20.12.2026"));
  // Die Tagespriorität trägt den Tag als Zeitangabe. Der Auftrag selbst ist hier gesetzt.
  const original = V.tagesAnlass;
  const prioritaet = doc => { V.tagesAnlass = () => ({ art: "bevorstehender-schritt", text: "Schritt.", recommendation: "Prüfen.", documentIds: [doc.id],
      beleg: { documentId: doc.id }, profilbezug: { satz: FACH, belege: [{ art: "haupt", wert: AUS }] } });
    try { return briefing(doc, "2026-09-11", { versorgung: geprueft }).currentHelmutState.primaryItem; } finally { V.tagesAnlass = original; } };
  A.equal(prioritaet(am("2026-09-10")).ueberwiesenAm, "2026-09-10"); A.equal(prioritaet(am("2026-12-20")).ueberwiesenAm, undefined);
});
test("Verschiedene Überweisungen mehrerer Vorlagen ergeben keinen Satz über „die Vorlage“", () => {
  const quelle = (nummer, ueberwiesen, ausschuss = AUS) => L.mapSource(dokument({ nummer, datum: "2026-07-01", ueberwiesen, ausschuss }));
  const liest = (quellen, profile = profil) => [quellen, [...quellen].reverse()].map(q => Q.eigeneUeberweisungAusQuellen(q, profile, LESER)?.datum || null);
  A.deepEqual(liest([quelle("21/7601", "2026-09-10"), quelle("21/7602", "2026-09-03")]), [null, null], "Zwei Vorlagen, zwei Tage");
  A.deepEqual(liest([quelle("21/7601", "2026-09-10"), quelle("21/7602", "2026-09-10", GES)], { ...profil, committees: [AUS, GES] }), [null, null], "Zwei Vorlagen, zwei Ausschüsse");
  A.deepEqual(liest([quelle("21/7601", "2026-09-10"), quelle("21/7602", "2026-09-10", GES)]), [null, null], "Die zweite Vorlage ging an einen fremden Ausschuss");
  A.deepEqual(liest([quelle("21/7601", "2026-09-10"), quelle("21/7602", "2026-09-10")]), ["2026-09-10", "2026-09-10"], "Gleicher Ausschuss und Tag");
  A.deepEqual(liest([quelle("21/7601", "2026-09-03"), quelle("21/7601", "2026-09-10")]), ["2026-09-10", "2026-09-10"], "Dasselbe Dokument: der jüngste Tag");
  A.deepEqual(liest([quelle("21/7601", "2026-09-10"), L.mapSource(dokument({ nummer: "21/7602", datum: "2026-07-01" }))]), ["2026-09-10", "2026-09-10"], "Nur eine Vorlage ist überwiesen");
});

// Die Tagesansicht am Nachmittag nimmt die Karten direkt aus dem Neuaufbau, ohne den Paketleser.
async function neuaufbau() {
  const storage = require("../lib/helmut/storage"), ai = require("../lib/helmut/ai");
  const tag = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const jetzt = new Date(Date.now() - 3600000).toISOString();
  const kos = ["21/7601", "21/7602"].map((nummer, i) => ({ nummer, ...ko, id: "ko-vg-" + i, vorgang_id: "vg-" + i, created_at: jetzt, updated_at: jetzt }));
  const docs = () => Object.fromEntries(kos.map((k, i) => [k.vorgang_id, [dokument({ nummer: k.nummer, datum: tag(100),
    ueberwiesen: tag(3), ausschuss: i ? GES : AUS, erfasst: jetzt })]]));
  const lies = async profile => {
    const quellen = docs();
    Object.assign(storage, { v3StoreReady: () => true, listKnowledgeObjects: async () => kos, listMatchingResults: async () => [],
      getSourcesForVorgang: async id => quellen[id], getRenderedBriefingV3: async () => null });
    storage.listAktuelleLageQuellen = require("./fixtures/lage-quellenmetadaten")(kos, id => storage.getSourcesForVorgang(id));
    ai.generateLageBriefing = () => A.fail("Kein Modellaufruf für den Überweisungssatz");
    return (await L.buildLageBriefing(profile, { cacheOnly: true })).vorgaenge;
  };
  const [karten, fremde] = [await lies(profil), await lies({ ...profil, parliamentType: "Landtag", state: "Brandenburg" })];
  const satz = id => karten.find(k => k.vorgangId === id)?.relevanz.satz;
  A.equal(satz("vg-0"), `${FACH} ${SATZ.replace("10.09.2026", tag(3).split("-").reverse().join("."))}`);
  A.equal(satz("vg-1"), FACH, "Überweisung an einen fremden Ausschuss");
  A(!JSON.stringify(fremde.map(k => k.relevanz)).includes("überwiesen"));
  anzahl++; console.log("PASS Der Neuaufbau der Lage trägt denselben Satz ohne Modellaufruf");
}
neuaufbau().then(() => console.log(`${anzahl}/${anzahl} Gruppen bestanden; kein Abruf, kein Modell.`),
  fehler => { console.error(fehler); process.exitCode = 1; });
