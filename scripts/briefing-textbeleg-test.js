"use strict";
// Rollentrennung: Briefing steht nur auf Quellen mit echtem Text.
// Offline geprueft, keine Datenbank, kein Netz.
const A = require("node:assert/strict");
const T = require("../lib/helmut/briefing-textbeleg");

const titel = "Bundesregierung beschliesst Reform der Pflegeversicherung";
const text = "Die Bundesregierung hat am Mittwoch den Entwurf zur Reform der Pflegeversicherung "
  + "beschlossen. Beitragssatz steigt um 0,4 Prozentpunkte, Leistungen fuer Pflegebeduerftige "
  + "werden angehoben, Zuschlaege fuer Kinderlose entfallen. Der Bundestag berate in der kommenden Woche.";

function karte(name, auszug, t = titel) {
  return { title: t, url: "https://example.org/" + name, sources: [{ name, title: t, summary: auszug,
    url: "https://example.org/" + name }] };
}

// 1 — Text vs. Titel
A.equal(T.istTextbelegt({ title: titel, summary: text }), true);
A.equal(T.istTextbelegt({ title: titel, summary: "" }), false, "leerer Auszug");
A.equal(T.istTextbelegt({ title: titel, summary: titel }), false, "Titel als Auszug");
A.equal(T.istTextbelegt({ title: titel, summary: titel + " ".repeat(80) }), false, "Titel mit Leerraum");
A.equal(T.istTextbelegt({ title: "kurz", summary: "x".repeat(119) }), false, "unter Mindestlaenge");
A.equal(T.istTextbelegt({ title: "", summary: text }), true, "ohne Titel genuegt Laenge");
// Lage-Form: titel/auszug statt title/summary
A.equal(T.istTextbelegt({ titel: titel, auszug: text }), true, "Lage-Form");
A.equal(T.istTextbelegt({ titel: titel, auszug: titel }), false, "Lage-Form Titel als Auszug");
// Titelwiederholung mit Trenner ist kein Text
A.equal(T.istTextbelegt({ title: titel, summary: `${titel} — ${titel}` }), false, "Titel mit Trenner");
A.equal(T.istTextbelegt({ title: titel, summary: `${titel} — ${text}` }), true, "Titel + echter Text");
console.log("PASS Textbeleg erkennt echten Auszug, nicht den wiederholten Titel");

// 2 — Karte traegt Text, wenn IRGENDEINE Quelle ihn traegt
A.equal(T.karteHatText(karte("a", text)), true);
A.equal(T.karteHatText({ title: titel, sources: [{ title: titel, summary: titel }, { title: titel, summary: text }] }), true);
A.equal(T.karteHatText({ title: titel, sources: [{ title: titel, summary: titel }] }), false);
A.equal(T.karteHatText({ title: titel, primarySource: { title: titel, summary: text } }), true, "primarySource");
A.equal(T.karteHatText({}), false);
console.log("PASS Karte gilt als textbelegt, wenn eine Quelle Text traegt");

// 3 — Filter: Titel-Karten fallen raus, Reihenfolge bleibt
const items = [
  ...Array.from({ length: 9 }, (_, i) => karte("text" + i, text + " Variante " + i)),
  ...Array.from({ length: 5 }, (_, i) => karte("titel" + i, titel))
];
const recs = items.map((_, i) => ({ i }));
const r = T.anwenden({ items, recommendations: recs }, {});
A.equal(r.aktiv, true);
A.equal(r.angewendet, true);
A.equal(r.karten, 14);
A.equal(r.mitText, 9);
A.equal(r.entfernt, 5);
A.equal(r.items.length, 9);
A(r.items.every((k) => k.sources[0].name.startsWith("text")), "nur Textkarten bleiben");
A.equal(r.recommendations.length, 9);
A.deepEqual(r.recommendations.map((x) => x.i), [0, 1, 2, 3, 4, 5, 6, 7, 8], "Empfehlungen bleiben parallel");
console.log("PASS Filter entfernt reine Titel-Karten und haelt die Reihenfolge");

// 4 — Schalter aus: alles bleibt
const aus = T.anwenden({ items, recommendations: recs }, { HELMUT_BRIEFING_NUR_TEXT: "off" });
A.equal(aus.aktiv, false);
A.equal(aus.angewendet, false);
A.equal(aus.items.length, 14);
console.log("PASS HELMUT_BRIEFING_NUR_TEXT=off haelt das Briefing unveraendert");

// 5 — Schutz: zu wenige Textkarten -> kein Filter (kein leeres Briefing)
const wenige = [...Array.from({ length: 3 }, (_, i) => karte("t" + i, text)), karte("nur", titel)];
const f = T.anwenden({ items: wenige, recommendations: wenige.map(() => ({})) }, {});
A.equal(f.mitText, 3);
A.equal(f.anwendbar === undefined ? f.angewendet : f.angewendet, false);
A.equal(f.items.length, 4, "Fallback behaelt alle Karten");
A.equal(f.fallback, true);
console.log("PASS Unter MIN_KARTEN wird nicht gefiltert (ehrlicher Fallback)");

// 6 — Ungleiche Empfehlungsliste: nicht schneiden
const schief = T.anwenden({ items, recommendations: [] }, {});
A.equal(schief.angewendet, false);
A.equal(schief.items.length, 14);
console.log("PASS Ungleiche Parallel-Listen werden nicht geschnitten");

// 7 — ECHTE Lage-Verdrahtung: mapSource traegt den Textbefund, selectLageVorgaenge filtert
const L = require("../lib/helmut/lage");
const quelle = (nr, mitText) => L.mapSource({ title: titel,
  summary: mitText ? text : titel, url: "https://example.org/artikel/" + nr,
  source_name: "Testquelle", published_at: "2026-12-01T08:00:00Z" });
A.equal(quelle(1, true).textbelegt, true, "mapSource erkennt Text");
A.equal(quelle(2, false).textbelegt, false, "mapSource erkennt nur Titel");
const lageKarte = (nr, mitText) => ({ displayTitle: "Karte " + nr, displaySummary: "s",
  whyRelevant: "w", recommendation: "r", sources: [quelle(nr, mitText)] });
const vieleText = [...Array.from({ length: 9 }, (_, i) => lageKarte("t" + i, true)),
  ...Array.from({ length: 3 }, (_, i) => lageKarte("n" + i, false))];
A.equal(L.selectLageVorgaenge(vieleText).length, 9, "Lage filtert reine Titel-Karten");
const wenigeText = [...Array.from({ length: 3 }, (_, i) => lageKarte("t" + i, true)),
  lageKarte("n0", false)];
A.equal(L.selectLageVorgaenge(wenigeText).length, 4, "Lage-Fallback behaelt alle Karten");
console.log("PASS Lage-Verdrahtung filtert echte Karten (mapSource -> selectLageVorgaenge)");

const DIP = require("../lib/helmut/dip");
const D = require("../lib/helmut/dedup");
const S = require("../lib/helmut/scheduler");
const BC = require("../lib/helmut/briefingContract");
const original = { id: 990012, datum: "2026-11-26", titel: "Synthetische Unterrichtung ".padEnd(1237, "T"),
  urheber: [{ titel: "Synthetischer Urhebername ".padEnd(130, "U") }],
  fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/099/2109900.pdf" } };
const dip = D.toRawDocumentRow(S.dipDocToRawItem(DIP.normalizeDrucksache(original), { primary: true }));
const auszug = "Der Haushaltsausschuss überprüft regelmäßig die vorgesehene Finanzierungsstruktur. "
  + "Berichterstatter haben öffentlich zusätzliche Kostenpositionen für das kommende Haushaltsjahr erläutert. "
  + "Die zuständige Arbeitsgruppe veröffentlichte dazu ein eigenes Prüfergebnis.";
const dipText = { ...dip, summary: dip.summary + " — " + auszug };
A(auszug.length < original.titel.length);
A.equal(L.mapSource(dipText).textbelegt, true, "Amtlicher Auszug bleibt trotz längerem Titel Text");
A.equal(T.karteHatText({ sources: BC.buildSources({}, [dipText]) }), true);
const langkarte = { sources: BC.buildSources({}, [dipText]) };
const titelfund = { sources: BC.buildSources({}, [dip]) };
const mitAmtlichemText = T.anwenden({ items: [...items.slice(0, 8), langkarte, titelfund],
  recommendations: Array(10).fill(null) }, {});
A.equal(mitAmtlichemText.angewendet, true);
A.equal(mitAmtlichemText.items.at(-1), langkarte);
A(!mitAmtlichemText.items.includes(titelfund));
A.equal(L.mapSource(dip).textbelegt, false, "Urheberlabel ist kein Originalauszug");
const kurzerDipTitel = D.toRawDocumentRow(S.dipDocToRawItem(DIP.normalizeDrucksache({
  ...original, titel: "Kurze amtliche Unterrichtung"
})));
A.equal(T.karteHatText({ sources: BC.buildSources({}, [kurzerDipTitel]) }), false, "Langer Metadatenkopf zählt auch am kurzen Titel nicht");
const listenAuszug = "Erste Beratungsunterlage zum öffentlichen Haushaltsplan ".repeat(5);
A.equal(L.mapSource({ ...kurzerDipTitel, summary: kurzerDipTitel.summary + " — " + listenAuszug }).textbelegt, true,
  "Vorhandener DIP-Listenauszug behält seine Textversorgung");
A.equal(L.mapSource({ ...dip, summary: dip.title }).textbelegt, false);
A.equal(L.mapSource({ ...dip, summary: dip.summary + " — " + dip.title.slice(0, 300) }).textbelegt, false);
A.equal(L.mapSource({ ...dipText, source_id: "rss" }).textbelegt, false, "Ungebundene Quelle bleibt bei der bisherigen Regel");
const label = "<b>Amtlicher Urheber erfasst Beratung Sicherheit, Wirtschaftsprüfung &amp; Finanzierung sowie Berichtspflichten für zukünftige Haushaltsjahre.</b>";
const envVorher = process.env.HELMUT_QUELLEN_ARBEITSFENSTER;
try {
  process.env.HELMUT_QUELLEN_ARBEITSFENSTER = "on";
  const nurMetadaten = D.toRawDocumentRow(S.dipDocToRawItem(DIP.normalizeDrucksache({
    ...original, urheber: [{ titel: label }]
  })));
  A(nurMetadaten.summary.includes(" & "));
  A(!nurMetadaten.summary.includes("&amp;") && !nurMetadaten.summary.includes("<b>"));
  A.equal(L.mapSource(nurMetadaten).textbelegt, false, "Die gespeicherten DIP-Rollenlabels sind auch nach HTML-Dekodierung kein Textbeleg");
  A.equal(T.karteHatText({ sources: BC.buildSources({}, [nurMetadaten]) }), false);
  const metadatenMitAuszug = { ...nurMetadaten, summary: nurMetadaten.summary + " — " + auszug };
  A.equal(L.mapSource(metadatenMitAuszug).textbelegt, true);
  process.env.HELMUT_QUELLEN_ARBEITSFENSTER = "off";
  const alteProjektion = D.toRawDocumentRow(S.dipDocToRawItem(DIP.normalizeDrucksache({
    ...original, urheber: [{ titel: label }], ressort: [{ titel: "Ressort für die parlamentarische Begleitung und die Koordination der Beteiligung im Haushaltsverfahren der synthetischen Modellregion" }]
  })));
  A.equal(alteProjektion.summary, nurMetadaten.summary, "Der Altpfad hat nur das erste Rollenlabel gespeichert");
  A.equal(L.mapSource(alteProjektion).textbelegt, false, "Ein gekürzter Metadatenkopf zählt nicht als Originaltext");
} finally {
  if (envVorher === undefined) delete process.env.HELMUT_QUELLEN_ARBEITSFENSTER;
  else process.env.HELMUT_QUELLEN_ARBEITSFENSTER = envVorher;
}
console.log("PASS Gebundene DIP-Quellen behalten echten Text, reine Metadaten bleiben ausgeschlossen");

console.log("8/8 Rollentrennung-Gruppen bestanden.");
