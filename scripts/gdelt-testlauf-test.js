"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { dateinamen, leseArtikel, adresse, ohneMedium, baueIndex, vergleiche, leseReferenz } = require("./gdelt-testlauf");

const T = Date.UTC(2026, 11, 30, 12);
const artikel = (titel, url, zeit = T) => ({ titel, url, zeit });
const fuell = Array.from({ length: 60 }, (_, i) => artikel(`Beispielort${i} feiert Sommerfest${i} Vereinsheim${i}`, `https://ort${i}.example/a`));
const stufe = (titel, liste, ziel = "") => vergleiche({ titel, ziel, zeit: T }, baueIndex([...liste, ...fuell])).stufe;

test("Dateinamen decken jede Viertelstunde lückenlos ab", () => {
  const l = dateinamen(T + 60000, 1);
  assert.equal(new Set(l.map(x => x.viertel)).size, 4);
  assert.equal(l[0].name, "20261230110000.gal.json.gz");
  assert.equal(l.at(-1).name, "20261230114800.gal.json.gz");
});

test("nur deutsche Titel mit Adresse, nie Vorspann, Autor oder Bild", () => {
  const z = x => JSON.stringify({ lang: "de", title: "Titel", url: "https://a.example/1", desc: "Vorspann", author: "Name", image: "b", ...x });
  const r = leseArtikel([z({}), z({ lang: "en" }), z({ title: "" }), z({ url: "javascript:1" }), "kaputt", ""].join("\n"), T);
  assert.deepEqual(r, { artikel: [{ titel: "Titel", url: "https://a.example/1", zeit: T }], unlesbar: 1 });
});

test("dieselbe Adresse wird trotz www, AMP, Port und Parametern erkannt", () => {
  for (const u of ["https://www.a.example/x/", "http://m.a.example:443/x?b=1#c", "https://a.example/x/amp"]) assert.equal(adresse(u).schluessel, "a.example/x", u);
  assert.equal(adresse("https://a.example/").schluessel, "");
  assert.equal(stufe("Ganz anders", [artikel("Neuer Titel", "https://www.a.example/x")], "a.example/x"), "artikel");
});

test("Mediennamen am Titelende zählen nicht mit", () => {
  assert.equal(ohneMedium("Rente: Streit geht weiter - DIE ZEIT"), "Rente: Streit geht weiter");
  assert.equal(ohneMedium("CDU-Chef warnt"), "CDU-Chef warnt");
});

test("gleiche Meldung, gleiches Thema und Fehlalarm werden getrennt", () => {
  const titel = "Krankenkassen lehnen Gebühr für Facharzttermine ab";
  assert.equal(stufe(titel + " - DIE ZEIT", [artikel(titel, "https://b.example/1")]), "meldung");
  assert.equal(stufe(titel, [artikel("Facharzttermine: Krankenkassen gegen Gebühr, Ministerin verteidigt Primärarztsystem", "https://b.example/1")]), "meldung");
  assert.equal(stufe("Primärarztsystem: Gesetzliche Krankenkassen lehnen Gebühr ohne Überweisung ab", [artikel("Krankenkassen lehnen Strafgebühr und Gebühr bei Terminen strikt ab", "https://b.example/1")]), "thema");
  assert.equal(stufe("Was Donald Trump in Kuba erreichen will", [artikel("Donald Trump", "https://b.example/1")]), "nichts");
  assert.equal(stufe(titel, []), "nichts");
});

test("ein alter Artikel gilt nicht als heutiger Treffer", () => {
  assert.equal(stufe("Krankenkassen lehnen Gebühr für Facharzttermine ab", [artikel("Krankenkassen lehnen Gebühr für Facharzttermine ab", "https://b.example/1", T - 37 * 3600000)]), "nichts");
});

test("Funde vom Dezember gehören im Januar zum Vorjahr", () => {
  const zeit = jetzt => new Date(leseReferenz("ab12cd|123012|media||Titel", jetzt)[0].zeit).toISOString().slice(0, 13);
  assert.equal(zeit(Date.UTC(2027, 0, 2)), "2026-12-30T12");
  assert.equal(zeit(Date.UTC(2026, 11, 30, 13)), "2026-12-30T12");
});

test("eine unlesbare Referenz bricht ab, statt als Fehltreffer zu zählen", () => {
  assert.equal(leseReferenz("ab12cd|123012|media||Titel | mit Strich\n")[0].titel, "Titel | mit Strich");
  assert.throws(() => leseReferenz("ab12cd|falsch|media||Titel"));
});
