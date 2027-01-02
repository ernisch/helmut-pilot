"use strict";

// Gegenproben zum Bewertungsbogen: Jeder bekannte Mangel muss ein Nein ergeben, eine gute Ausgabe
// kein einziges. Frei erfundene Karten, kein Netz, kein Modell.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { bewerte } = require("./lib/bewertungsbogen");

const TEXT = "Das Bundeskabinett hat den Gesetzentwurf zu den Beispielheimen beschlossen. Er regelt die Ausbildung neuer Fachkräfte in allen Ländern.";
const basis = (id, titel) => ({ id, vorgangId: `vg-${id}`, title: titel, displayTitle: titel, sources: [{ name: id, title: titel, url: `https://www.bundesregierung.de/${id}`, publishedAt: "2027-01-11" }] });
const lage = (id, titel, text, mehr = {}) => ({ ...basis(id, titel), displaySummary: text, sachbelegVersion: 1, ...mehr });
const punkt = (id, titel, text, mehr = {}) => ({ ...basis(id, titel), summary: text, decision: "Beobachten", ...mehr });
const gut = punkt("x", "Pflege X", TEXT, { recommendedAction: "Prüfen" });
const drei = [lage("a", "Pflege A", TEXT), lage("b", "Pflege B", TEXT + " Zwei."), lage("c", "Pflege C", TEXT + " Drei.")];
const profil = { committees: ["Ausschuss für Arbeit und Soziales"], focusTopics: ["Pflege"] };
const nein = (vorgaenge, items = [gut]) => Object.entries(bewerte({ stand: { items, lageBriefing: { paragraphs: [], vorgaenge } }, profil, tag: "2027-01-12" }))
  .filter(([, gruende]) => gruende.length).map(([frage]) => Number(frage));
const ersteKarte = (text, mehr, titel = "Pflege A") => [lage("a", titel, text, mehr), ...drei.slice(1)];

test("Eine gute Ausgabe bekommt überall Ja", () => assert.deepEqual(nein(drei), []));

const GEGENPROBEN = [
  ["Abbruch an „3 Mrd.“", 3, ersteKarte("Im Antrag heißt es: Die Träger brauchen nach eigenen Angaben 3 Mrd. Erste Forderung an die Bundesregierung: ein Programm vorzulegen.")],
  ["Abbruch an „z.“", 3, ersteKarte("Im Antrag heißt es: In vielen Ländern, z. Erste Forderung an die Bundesregierung: ein Programm vorzulegen.")],
  ["Titel „Quellenhinweis · …“", [3, 6], ersteKarte(TEXT, {}, "Quellenhinweis · Ausschuss für Gesundheit — amtlicher RSS")],
  ["Platzhaltertext im Briefing", 3, drei, [gut, punkt("y", "Pflege Y", "Artikelauszug fehlt; nur Quellentitel verfügbar.")]],
  ["Text ohne Buchstaben", [3, 8], ersteKarte(" . ")],
  ["Kopfrest eines Gesetzentwurfs", 3, ersteKarte("Gesetzentwurf der Bundesregierung Entwurf eines Gesetzes zu Beispielheimen A.")],
  ["falsch verbundenes Wort", 3, ersteKarte("Die Arbeitsgruppe hat Bundesebenso wie Landesrecht geprüft und berichtet dem Ausschuss darüber.")],
  ["Satz ohne Schlusspunkt", 3, ersteKarte("Das Bundeskabinett hat den Gesetzentwurf zur Pflege beschlossen und will")],
  ["zusammengeklebte Wörter", 3, ersteKarte("Das Kabinett hat die PflegeversicherungBeitragssätze neu geregelt.")],
  ["Inhaltsverzeichnis", 3, ersteKarte("Pflege in Zahlen . . . . . . . 3 Pflege in den Ländern.")],
  ["Überschrift über Text", 3, [lage("u", "Pflege nur Titel", ""), ...drei]],
  ["wortgleich doppelt", 3, [...drei, lage("d", "Pflege A", TEXT)]],
  ["Titel nacherzählt", [3, 8], ersteKarte("Pflege A")],
  ["fremde Ausschüsse", 6, [lage("a", "Maut", "Der Verkehrsausschuss berät die Maut für Lastwagen auf Bundesstraßen."), lage("b", "Bahn", "Der Ausschuss für Verkehr hört Fachleute zur Bahn an."),
    lage("c", "Hafen", "Der Haushaltsausschuss gibt Mittel für Häfen frei.")]],
  ["überholter Vorgang", 5, [lage("a", "Pflege: Land beantragt Vermittlungsausschuss", "Das Land beantragt den Vermittlungsausschuss zum Pflegegesetz."),
    lage("b", "Pflege: Bundesrat fasst Beschluss zum Pflegegesetz", "Der Bundesrat hat zum Pflegegesetz beschlossen, den Vermittlungsausschuss nicht anzurufen."), drei[2]]],
  ["kein nächster Schritt", 7, drei, [punkt("x", "Pflege X", TEXT)]],
  ["„Chance“ ohne Beleg", 7, drei, [{ ...gut, priorityType: "chance" }]],
  ["neun Lagekarten", 8, Array.from({ length: 9 }, (_, i) => lage(`k${i}`, `Pflege ${i}`, `${TEXT} Nr ${i} ist es.`))],
  ["Stand aus dem Antragstext", 3, ersteKarte("Im Antrag heißt es: Die Bundesregierung hat die Kürzung bereits beschlossen. Der Bundesrat hat dem zugestimmt.", { standLabel: "Beschluss · Antrag" })]
];
for (const [name, frage, vorgaenge, items] of GEGENPROBEN) test(`Gegenprobe: ${name}`, () => assert.deepEqual(nein(vorgaenge, items), [frage].flat()));
