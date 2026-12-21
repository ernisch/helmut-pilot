"use strict";
const assert = require("node:assert/strict");
const N = require("../lib/helmut/nicht-politisch");

let count = 0;
function test(name, fn) { fn(); count++; console.log("PASS " + name); }

test("Stellenanzeigen werden erkannt", () => {
  for (const title of [
    "Jobangebot: Pflegefachkraft (m/w/d) für Ambulante Dienste",
    "Assistenz (m/w/d) der Bereichsleitung",
    "Stellenanzeige: Referent Politik (w/m/x)",
    "Zur Verstärkung unseres Teams suchen wir eine Referentin für Sozialpolitik",
    "Karriere: Jetzt bewerben im Bundestagsbüro",
    "Pflegefachkraft m/w/d - Neue Park-Oase"
  ]) assert.equal(N.istNichtPolitisch({ title }), true, title);
});

test("Politische Meldungen bleiben politisch – auch mit Anzeigenwort", () => {
  for (const title of [
    "Mindestlohn: Wir suchen neue Regeln für Leiharbeit",
    "Koalition: Wir suchen einen Kompromiss beim Haushalt",
    "Wohnungsbau: Wir suchen eine Lösung für Mieten",
    "Bundestag beschließt Stellenplan für die Verwaltung",
    "Fachkräftemangel: Regierung plant neue Ausbildungsoffensive",
    "Arbeitsmarkt: Arbeitslosigkeit sinkt im November",
    "Ausschuss für Arbeit und Soziales berät über Tarifbindung",
    "Die Linke fordert höhere Löhne in der Pflege",
    "BMAS fördert KI-Projekte von Unternehmen – jetzt bewerben!",
    "Jetzt bewerben für den Bundesteilhabepreis 2027"
  ]) assert.equal(N.istNichtPolitisch({ title }), false, title);
});

test("Ohne Titel oder ohne Signal wird nichts verworfen", () => {
  assert.equal(N.istNichtPolitisch({}), false);
  assert.equal(N.istNichtPolitisch({ title: "" }), false);
  assert.equal(N.istNichtPolitisch({ title: "Haushaltsdebatte zu Arbeit und Soziales" }), false);
  assert.equal(N.istNichtPolitisch({ title: "Neue Strecke nach Neustadt eröffnet" }), false);
});

test("Ein Anzeigen-Signal nur im Text genuegt nicht", () => {
  assert.equal(N.istNichtPolitisch({ title: "Sozialausschuss tagt",
    summary: "Die Anhörung behandelt Stellenangebote kommunaler Träger." }), false);
});

test("Verbandsbeschlüsse bleiben bei einem amtlichen oder kommunalen Bezug prüfbar", () => {
  const title = "DFB beschließt die Regionalliga-Reform";
  assert.equal(N.nichtPolitischerGrund({ title }), "verbandsintern");
  assert.equal(N.nichtPolitischerGrund({ title, source_authoritative: true }), null);
  assert.equal(N.nichtPolitischerGrund({ title, summary: "Der Gemeinderat berät über Fördermittel." }), null);
  assert.equal(N.nichtPolitischerGrund({ title: "Regionalliga: Umbau des Stadions" }), null);
});

console.log(`${count}/${count} Gruppen zum Nicht-Politisch-Filter bestanden. Ausschliesslich offline.`);
