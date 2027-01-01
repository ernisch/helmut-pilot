"use strict";

// Nächster Termin und Stimmverhalten der eigenen Fraktion. Alle Vorgänge und Abstimmungen sind
// frei erfunden; kein Netz, kein Modell, keine Ablage.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const N = require("../lib/helmut/briefing-naechster-schritt");
const { naechsterTermin } = require("../lib/helmut/briefing-termin");
const S = require("../lib/helmut/briefing-sachbelege");
const C = require("../lib/helmut/briefingContract");
const { bewerte } = require("./lib/bewertungsbogen");

const now = new Date("2027-01-12T06:30:00Z"), TAG = "2027-01-12";
const mandat = (faction, mehr = {}) => ({ id: "synthetik-schritt", parliamentType: "Bundestag", faction, committees: ["Arbeit und Soziales"], focusTopics: ["Rente"], ...mehr });
const PLENUM = "Der Bundestag hat den Gesetzentwurf zur Rente angenommen. Für den Gesetzentwurf stimmten die Fraktionen CDU/CSU und SPD. "
  + "Dagegen votierten die AfD und Die Linke. Die Fraktion Bündnis 90/Die Grünen enthielt sich.";
function ausgabe(text, { profile = mandat("SPD"), ko = {}, tag = "2027-01-11" } = {}) {
  const docs = [{ id: "rd-1", title: "Bundestag berät über die Beispielrente", summary: text, url: "https://www.bundestag.de/dokumente/textarchiv/2027/kw02-beispielrente-1234567",
    source_name: "Deutscher Bundestag", source_type: "parliament", link_type: "direct", published_at: `${tag}T09:00:00Z` }];
  const k = { id: "ko-1", vorgang_id: "vg-1", status: "neu", understanding_status: "complete", created_at: "2027-01-11T10:00:00Z",
    headline: "Rente", display_title: "Rente", was_ist_passiert: "Rente.", ...ko };
  const stand = C.toBriefingContractV3({ profile, now, originalbelege: true, kosById: { "ko-1": k }, sourcesByVorgang: { "vg-1": docs },
    decisions: [{ knowledge_object_id: "ko-1", vorgang_id: "vg-1", decision: "Sofort reagieren", score: 70, priority_type: "chance", chance: "Modelltext ohne Beleg" }] });
  return S.briefingsAusgabe(stand, now);
}
const warum = (...a) => ausgabe(...a).items[0].whyItMatters;

test("Die Karte nennt das belegte Stimmverhalten der eigenen Fraktion", () => {
  const satz = f => N.stimmverhalten(PLENUM, mandat(f))?.satz;
  assert.equal(satz("SPD"), "Ihre Fraktion SPD stimmte laut Quelle für den Gesetzentwurf.");
  assert.equal(satz("Die Linke"), "Ihre Fraktion Die Linke stimmte laut Quelle gegen den Gesetzentwurf.");
  assert.equal(satz("Linke"), satz("Die Linke"));
  assert.equal(satz("Bündnis 90/Die Grünen"), "Ihre Fraktion Bündnis 90/Die Grünen enthielt sich laut Quelle bei der Abstimmung über den Gesetzentwurf.");
  assert.match(satz("CDU"), /^Ihre Fraktion CDU\/CSU stimmte laut Quelle für/);
  assert.match(warum(PLENUM, { profile: mandat("Die Linke") }), /Ihre Fraktion Die Linke stimmte laut Quelle gegen den Gesetzentwurf\.$/);
});

test("Im Ausschuss gilt die Stimme der Empfehlung, nicht dem Antrag", () => {
  const text = "B. Lösung Ablehnung des Antrags mit den Stimmen der Fraktionen CDU/CSU und SPD gegen die Stimmen der Fraktion Die Linke bei Stimmenthaltung der Fraktion BÜNDNIS 90/DIE GRÜNEN. C. Alternativen Keine.";
  const satz = f => N.stimmverhalten(text, mandat(f))?.satz;
  assert.equal(satz("Die Linke"), "Der Ausschuss empfiehlt die Ablehnung. Ihre Fraktion Die Linke stimmte laut Quelle gegen diese Empfehlung.");
  assert.equal(satz("SPD"), "Der Ausschuss empfiehlt die Ablehnung. Ihre Fraktion SPD stimmte laut Quelle für diese Empfehlung.");
  assert.equal(satz("AfD"), undefined, "nicht genannt");
});

test("Unklares Stimmverhalten bleibt leer", () => {
  const leer = (text, profile = mandat("SPD")) => assert.equal(N.stimmverhalten(text, profile), null, text);
  leer("Der Bundestag hat über die Rente beraten. Die SPD fordert höhere Renten.");
  leer(`${PLENUM} Für den Entschließungsantrag stimmten die AfD und die SPD.`);
  leer("Für den Gesetzentwurf stimmten einzelne Abgeordnete der SPD. Dagegen stimmten die AfD.");
  leer("Für den Gesetzentwurf stimmten die CDU/CSU und mehrheitlich die SPD.");
  leer("Dagegen stimmte die SPD.");
  leer("Für den Gesetzentwurf stimmten die SPD. Die SPD stimmte dagegen.");
  leer("Für den Gesetzentwurf stimmten 300 Abgeordnete, 200 stimmten dagegen.");
  leer(PLENUM, mandat("FDP"));
  leer(PLENUM, mandat(""));
  leer(PLENUM, mandat("SPD", { parliamentType: "Landtag", state: "Brandenburg" }));
});

test("Ohne Beleg steht keine „Chance“ an der Karte, auch nicht bei Gegenstimme der eigenen Fraktion", () => {
  for (const faction of ["SPD", "Die Linke"]) {
    const stand = ausgabe(PLENUM, { profile: mandat(faction) });
    assert.equal(stand.items[0].priorityType, "action");
    assert.deepEqual([stand.homeSections.opportunities, stand.decisionMetrics.chances, stand.helmutAssessment.priorityStatus], [[], 0, "stable"]);
    assert.equal(stand.personalizedRecommendations[0].priorityType, "action");
  }
});

test("Der nächste Termin kommt nur aus dem Quellentext", () => {
  const T = text => naechsterTermin(text, now, "2027-01-11")?.satz ?? null;
  assert.equal(T("Der Ausschuss hat beraten. Die öffentliche Anhörung zur Rente findet am 20. Januar 2027 statt."), "Nächster Termin laut Quelle: Anhörung am 20.01.2027.");
  assert.equal(T("Die Frist für Stellungnahmen endet am 15.01.2027."), "Nächster Termin laut Quelle: Frist am 15.01.2027.");
  assert.equal(T("Die Anhörung ist am 25.01.2027. Die Abstimmung ist am 18.01.2027 geplant."), "Nächster Termin laut Quelle: Abstimmung am 18.01.2027.");
  assert.equal(T("Die Beratung vor der Abstimmung ist am 18.01.2027."), "Nächster Termin laut Quelle: 18.01.2027.", "zwei Arten im Satz");
  for (const text of ["Die Anhörung war am 11.01.2027.", "Die Anhörung am 20.01.2027 wurde abgesagt.", "Die Anhörung ist am 20.01.2027. Der Termin wurde verschoben.",
    "Nach der Abstimmung gilt das Gesetz ab dem 1. Februar 2027.", "Die Rente steigt am 1. Februar 2027.", "Die Anhörung ist am 20.01.2027 oder am 21.01.2027.",
    "Die Anhörung ist am 31.02.2027.", "Die Anhörung ist am 20.12.2027.", ""]) assert.equal(T(text), null, text);
});

test("Termin und Stimmverhalten stehen an der Karte, ohne Rat und ohne Überlänge", () => {
  const text = "Der Ausschuss für Arbeit und Soziales hat über die Rente beraten. Die öffentliche Anhörung zur Rente findet am 20. Januar 2027 statt.";
  const stand = ausgabe(text), karte = stand.items[0];
  assert.match(karte.whyItMatters, /Nächster Termin laut Quelle: Anhörung am 20\.01\.2027\.$/);
  assert.deepEqual(karte.naechsterTermin, { tag: "2027-01-20", art: "Anhörung", url: karte.url });
  assert.equal(karte.recommendedAction, "", "kein politischer Rat");
  assert(karte.whyItMatters.length <= 260);
  assert.deepEqual(bewerte({ stand, profil: mandat("SPD"), tag: TAG })[7], []);
  const ohne = ausgabe("Der Ausschuss für Arbeit und Soziales hat über die Rente beraten. Die Vorlage regelt den Zugang zur Rente neu.");
  assert.equal(ohne.items[0].naechsterTermin, undefined);
  assert.doesNotMatch(ohne.items[0].whyItMatters, /Termin|Ihre Fraktion/);
});
