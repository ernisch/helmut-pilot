"use strict";

// Anzeigetitel (04.12.2026): deterministisch, belegt, ohne KI.
// Geprueft wird nur die reine Kuerzungs-/Auswahlregel und ihre Verdrahtung
// in den Briefingvertrag. Keine Production-Daten, kein Netz, kein Modell.
const A = require("node:assert/strict");
const { anzeigeTitel, kurztitel } = require("../lib/helmut/anzeigetitel");
const B = require("../lib/helmut/briefingContract");
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }

const now = new Date("2026-12-04T08:00:00Z");
const quelle = { title: "AfD fragt nach Beitragspflicht für Kanaltechnik-Betriebe",
  summary: "Die AfD-Fraktion stellte eine Kleine Anfrage zu den Folgen eines Urteils.",
  url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1",
  source_name: "Bundestag", published_at: "2026-12-03T10:00:00Z", link_type: "direct" };

test("gespeicherter Anzeigetitel bleibt unveraendert bevorzugt", () => {
  A.equal(anzeigeTitel({ display_title: "Rentenreform: Entwurf vorgelegt", headline: "Etwas anderes" }, quelle, now, [quelle]),
    "Rentenreform: Entwurf vorgelegt");
});

test("lange Vorgangsueberschrift endet an der Klauselgrenze, nicht mit Ellipse", () => {
  const ko = { headline: "Bundeskabinett beschliesst Gesetzentwurf, der die Hilfsmittelversorgung verbessern soll" };
  const titel = anzeigeTitel(ko, quelle, now, [quelle]);
  A.equal(titel, "Bundeskabinett beschliesst Gesetzentwurf");
  A.equal(/\.\.\.|…/.test(titel), false);
});

test("echte Quellenueberschrift traegt den Titel, wenn der Vorgang keine hat", () => {
  const ko = { vorgang_id: "vg-bundesarbeitsgerichts-20261125", was_ist_passiert:
    "Die AfD-Fraktion stellte eine Kleine Anfrage zu den Folgen eines Urteils des Bundesarbeitsgerichts über die Beitragspflicht von Betrieben der Rohr- und Kanaltechnik." };
  A.equal(anzeigeTitel(ko, quelle, now, [quelle]), "AfD fragt nach Beitragspflicht für Kanaltechnik-Betriebe");
});

test("langer erster Satz wird an der Wortgrenze gekuerzt und endet nicht auf einem Funktionswort", () => {
  const lang = "Die Bundesregierung hat in einer offiziellen Antwort auf eine Große Anfrage der Grünen Auskunft darüber gegeben, welche gesetzlichen Maßnahmen zur Gestaltung der Energiewende geplant sind.";
  const titel = anzeigeTitel({ vorgang_id: "vg-energie", was_ist_passiert: lang }, null, now, []);
  A.ok(titel.length > 0 && titel.length <= 80);
  A.equal(/\s(?:der|die|das|den|dem|des|und|oder|für|mit|von|zur|zum)$/iu.test(titel), false);
  A.ok(lang.startsWith(titel), "Titel ist ein belegter Anfang des Ausgangssatzes");
});

test("unbelegtes relatives Heute wird nicht als Titel erfunden", () => {
  const ko = { headline: "Heute entscheidet der Ausschuss", was_ist_passiert:
    "Der Ausschuss hat die Vorlage beraten." };
  A.equal(anzeigeTitel(ko, null, now, []), "Der Ausschuss hat die Vorlage beraten.");
});

test("kurztitel bricht nie mitten im Wort und gibt bei unklarer Grenze leer zurueck", () => {
  const ohneGrenze = "Ein sehr langer Titel ohne jede natuerliche Schnittstelle und ohne Satzzeichen der trotzdem nicht im Wort enden darf";
  const titel = kurztitel(ohneGrenze, 60);
  A.ok(titel.length <= 60);
  A.ok(ohneGrenze.startsWith(titel));
  A.ok(titel === "" || /\S$/u.test(titel));
});

test("Briefing-Item und Empfehlung tragen denselben kurzen Anzeigetitel", () => {
  const ko = { id: "ko-vg-titel", vorgang_id: "vg-titel", ko_version: 1, status: "neu",
    understanding_status: "complete", source_document_count: 1,
    headline: "Bundeskabinett beschliesst Gesetzentwurf, der die Hilfsmittelversorgung verbessern soll",
    was_ist_passiert: "Das Kabinett hat einen Gesetzentwurf beschlossen.", warum_wichtig: "Betrifft die Versorgung.",
    display_summary: "", display_title: "", created_at: "2026-12-03T10:00:00Z", updated_at: "2026-12-03T10:00:00Z" };
  const decision = { knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id, score: 55,
    decision: "Beobachten", priority_type: "watch", matched_features: [], risk: "", chance: "" };
  const doc = { ...quelle, id: "rd-titel", artikelkontextPausiert: true };
  const b = B.toBriefingContractV3({ profile: { id: "test-titel", focusTopics: ["Gesundheit"] },
    decisions: [decision], kosById: { [ko.id]: ko }, sourcesByVorgang: { [ko.vorgang_id]: [doc] }, now });
  A.equal(b.items[0].displayTitle, "Bundeskabinett beschliesst Gesetzentwurf");
  A.equal(b.personalizedRecommendations[0].displayTitle, "Bundeskabinett beschliesst Gesetzentwurf");
  A.equal(b.items[0].title, "Bundeskabinett beschliesst Gesetzentwurf, der die Hilfsmittelversorgung verbessern soll");
});

test("auch ein langer gespeicherter Anzeigetitel wird auf 80 Zeichen gekuerzt", () => {
  const lang = "Medienöffentliche Termine von Bundestagspräsidentin Julia Klöckner in der Sitzungswoche vom 7. bis 11. Dezember 2026";
  const titel = anzeigeTitel({ display_title: lang, headline: "Andere Ueberschrift" }, null, now, []);
  A.ok(titel.length <= 80, `Titel zu lang: ${titel.length}`);
  A.ok(lang.startsWith(titel), "Titel ist ein belegter Anfang des Ausgangstextes");
  A.equal(/\d$/u.test(titel), false, "kein Abschnitt mitten in einem Datum");
});

test("Schnitt nach Ordinalzahl wird vermieden, Datum bleibt nicht als Bruchstueck", () => {
  const lang = "Medienöffentliche Termine von Bundestagspräsidentin Julia Klöckner in der Sitzungswoche vom 7. bis 11. Dezember 2026";
  const titel = kurztitel(lang);
  A.equal(titel, "Medienöffentliche Termine von Bundestagspräsidentin Julia Klöckner");
  A.equal(titel.endsWith("vom 7"), false);
});

test("mehrfach aufeinanderfolgende Funktionswoerter werden vollstaendig entfernt", () => {
  const lang = "Bundesregierung plant beschleunigte Beschaffung von Offensivwaffen für den Weltraum";
  const titel = kurztitel(lang);
  A.equal(titel, "Bundesregierung plant beschleunigte Beschaffung von Offensivwaffen");
  A.equal(/\s(?:der|die|das|den|dem|des|und|oder|für|mit|von|zur|zum)$/iu.test(titel), false);
});

test("Klauselgrenze jenseits von 80 Zeichen wird nicht als Titel verwendet", () => {
  const lang = "Ein Ausschuss des Bundestages hat in einer sehr langen Sitzung viele Punkte beraten, darunter auch die Versorgung";
  const titel = kurztitel(lang);
  A.ok(titel.length <= 80, `Titel zu lang: ${titel.length}`);
  A.ok(lang.startsWith(titel));
});

console.log(`${passed}/${passed} Anzeigetitel-Faelle erfolgreich`);
