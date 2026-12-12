"use strict";

// Helmut — Offline-Test fuer lib/helmut/berlin-pardok-api.js (Teil A, 30.11.2026).
// Kein Netz, keine DB, keine Production. Die Fixtures bilden die am 30.11.2026 beobachtete
// Antwortform nach (Drucksache, Plenarprotokoll, leerer Volltext).

const assert = require("assert");
const A = require("../lib/helmut/berlin-pardok-api");

const URL_DS = "https://pardok.parlament-berlin.de/api/v1/drucksache";
const PDF = "https://pardok.parlament-berlin.de/starweb/adis/citat/VT/20/DruckSachen/d20-0033.pdf";
const VOLLTEXT = "Der Senat von Berlin berichtet.";

function drucksache(over = {}) {
  return {
    typ: [{ main: "DOKDBE" }],
    dokumentart: [{ main: "D" }],
    dokumentnummer: [{ main: "0033" }],
    drucksachentyp: [{ main: "Vorlage zur Kenntnisnahme" }],
    id: [{ main: "D-460810" }],
    titel: [{ main: "", d: "Integrationspolitik", t: "Umsetzung des Gesamtkonzepts" }],
    wahlperiode: [{ main: "20" }],
    datum: "2026.11.24",
    pdf_url: [{ main: PDF }],
    volltext: [{ text: VOLLTEXT }],
    vorgangsbezug: [{ main: "V-460809", p: "0000" }],
    ...over
  };
}

const huelle = (documents, over = {}) => ({ numFound: documents.length, cursor: "abc", documents, ...over });
const eingabe = (json, over = {}) => ({ url: URL_DS, http: 200, json, ...over });

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("gueltige Antworte: Titel, Tag, Volltext und Quellenvermerk", () => {
  const r = A.pruefePardokAntwort(eingabe(huelle([drucksache()])));
  assert.strictEqual(r.endpunkt, "drucksache");
  assert.strictEqual(r.dokumente.length, 1);
  const d = r.dokumente[0];
  assert.strictEqual(d.id, "D-460810");
  assert.strictEqual(d.titel, "Umsetzung des Gesamtkonzepts");
  assert.strictEqual(d.tag, "2026-11-24");
  assert.strictEqual(d.volltext, VOLLTEXT);
  assert.strictEqual(d.volltextZeichen, VOLLTEXT.length);
  assert.strictEqual(d.dokumentnummer, "0033");

  const q = A.quellenvermerk(d);
  assert.ok(q.includes("Parlamentsdokumentation, Abgeordnetenhaus von Berlin"));
  assert.ok(q.includes("dl-de/by-2-0"));
  assert.ok(q.includes("https://www.govdata.de/dl-de/by-2-0"));
  assert.ok(q.includes(PDF));
});

test("leerer Volltext ist zulaessig (Ausschussprotokoll nur Metadaten)", () => {
  const r = A.pruefePardokAntwort(eingabe(huelle([drucksache({ volltext: [] })])));
  assert.strictEqual(r.dokumente[0].volltext, "");
  assert.strictEqual(r.dokumente[0].volltextZeichen, 0);
});

test("leere Treffermenge ist kein Fehler (nichts Neues)", () => {
  const r = A.pruefePardokAntwort(eingabe({ numFound: 0, cursor: "", documents: [] }));
  assert.strictEqual(r.dokumente.length, 0);
  assert.strictEqual(r.numFound, 0);
});

test("fremder Endpunkt ist keine freigegebene Adresse", () => {
  assert.strictEqual(A.pruefeApiAdresse("https://pardok.parlament-berlin.de/api/v1/unbekannt"), null);
  assert.strictEqual(A.pruefeApiAdresse("https://example.org/api/v1/drucksache"), null);
  assert.ok(A.pruefeApiAdresse("https://pardok.parlament-berlin.de/api/v1/plenarprotokoll?limit=10"));
});

test("HTTP ungleich 200 bricht ab", () => {
  assert.throws(() => A.pruefePardokAntwort(eingabe(huelle([drucksache()]), { http: 429 })),
    /http-nicht-ok/);
});

test("unerwartete Huelle bricht ab (kein stilles Weiterlaufen)", () => {
  assert.throws(() => A.pruefePardokAntwort(eingabe({ numFound: 1, documents: [drucksache()] })),
    /huelle-unerwartet/);
});

test("ungueltiges Datum bricht ab", () => {
  assert.throws(() => A.pruefePardokAntwort(eingabe(huelle([drucksache({ datum: "24.11.2026" })]))),
    /datum-ungueltig/);
});

test("fremde PDF-Adresse bricht ab", () => {
  assert.throws(() =>
    A.pruefePardokAntwort(eingabe(huelle([drucksache({ pdf_url: [{ main: "https://example.org/x.pdf" }] })]))),
  /pdf-adresse-ungueltig/);
});

test("doppelte Kennung bricht ab", () => {
  assert.throws(() => A.pruefePardokAntwort(eingabe(huelle([drucksache(), drucksache()]))),
    /dokument-id-doppelt/);
});

test("fehlender Titel bricht ab", () => {
  assert.throws(() =>
    A.pruefePardokAntwort(eingabe(huelle([drucksache({ titel: [{ main: "", d: "", t: "" }] })]))),
  /titel-leer/);
});

test("Titel faellt auf den Kurzsachverhalt zurueck, wenn t leer ist", () => {
  const r = A.pruefePardokAntwort(eingabe(huelle([drucksache({ titel: [{ main: "", d: "Integrationspolitik" }] })])));
  assert.strictEqual(r.dokumente[0].titel, "Integrationspolitik");
});

test("Datumsnormalisierung und Schaltjahr", () => {
  assert.strictEqual(A.tagAusPardok("2026.11.24"), "2026-11-24");
  assert.strictEqual(A.tagAusPardok("2026.02.29"), null);
  assert.strictEqual(A.tagAusPardok("2024.02.29"), "2024-02-29");
  assert.strictEqual(A.tagAusPardok("2026-11-24"), null);
});

test("mehr als 100 Dokumente werden abgelehnt (kein unbegrenzter Abzug)", () => {
  const viele = Array.from({ length: 101 }, (_, i) =>
    drucksache({ id: [{ main: "D-" + (1000 + i) }] }));
  assert.throws(() => A.pruefePardokAntwort(eingabe(huelle(viele))), /zu-viele-dokumente/);
});

test("WP20-Projektion enthält nur bestätigte Dokumentfakten und den vollständigen Quellenvermerk", () => {
  const roh = drucksache({ titel: undefined });
  Object.defineProperty(roh, "volltext", { get() { assert.fail("Volltext wird im Metadatenpfad nicht gelesen"); } });
  const [d] = A.leseMetadatenWp20(eingabe(huelle([roh]))).dokumente;
  const datensatz = `${URL_DS}/D-460810`;
  assert.deepStrictEqual(d, {
    id: "D-460810", endpunkt: "drucksache", wahlperiode: "20", datum: "2026-11-24", dokumentart: "D",
    dokumentnummer: "0033", vorgangsnummer: "V-460809", beratungsstand: null, originalUrl: PDF, datensatzUrl: datensatz,
    quellenvermerk: `${A.BEREITSTELLER}, dl-de/by-2-0, ${A.LIZENZ_URL}, ${datensatz}. Daten geändert (Metadaten ausgewählt).`
  });
});

test("nur echte WP20-Dateien sind Originale, keine PDF-Platzhalter und keine historische Ausgabe", () => {
  for (const main of ["https://pardok.parlament-berlin.de/starweb/adis/citat", PDF.replace("/20/", "/19/")]) {
    const [d] = A.leseMetadatenWp20(eingabe(huelle([drucksache({ pdf_url: [{ main }] })]))).dokumente;
    assert.strictEqual(d.originalUrl, null);
  }
  assert.throws(() => A.leseMetadatenWp20(eingabe(huelle([drucksache({ wahlperiode: [{ main: "19" }] })]))), /wahlperiode-fremd/);
  assert.throws(() => A.leseMetadatenWp20(eingabe(huelle([drucksache({ dokumentart: [{ main: "A" }] })]))), /endpunkt-dokumentart-unerwartet/);
});

test("Vorgangsmetadaten bleiben von ungeprüften Anlagen und Fristbeschreibungen getrennt", () => {
  const url = URL_DS.replace("drucksache", "vorgang");
  const [d] = A.leseMetadatenWp20(eingabe(huelle([{
    id: [{ main: "V-460809" }], wahlperiode: [{ main: "20" }], datum: "2026.11.24",
    unterlagen: [{ freitext: "Fristverlängerung bis 01.02.2027", anhang: PDF }]
  }]), { url })).dokumente;
  assert.strictEqual(d.vorgangsnummer, "V-460809");
  assert.strictEqual(d.datensatzUrl, `${url}/V-460809`);
  assert.strictEqual(d.originalUrl, null);
  assert.strictEqual(d.beratungsstand, null);
  assert(!JSON.stringify(d).includes("Fristverlängerung"));
  const abfrage = new URL(A.urlFuerMetadaten(url + "?f.wahlperiode=19", { seit: "2026-12-01", limit: 50 }));
  assert.deepStrictEqual(abfrage.searchParams.getAll("f.wahlperiode"), ["20"]);
  assert(!abfrage.searchParams.has("f.volltext_anzeigen"));
});

test("nur ein ausdrücklich bestätigter Beratungstyp wird aus dem Protokoll übernommen", () => {
  const url = URL_DS.replace("drucksache", "plenarprotokoll");
  const [d] = A.leseMetadatenWp20(eingabe(huelle([drucksache({
    dokumentart: [{ main: "P" }], drucksachentyp: [{ main: "Behandlung im Plenum" }]
  })]), { url })).dokumente;
  assert.strictEqual(d.beratungsstand, "Behandlung im Plenum");
  assert.strictEqual(d.vorgangsnummer, "V-460809");
});

let fehler = 0;
for (const t of tests) {
  try { t.fn(); console.log("ok   " + t.name); }
  catch (e) { fehler += 1; console.log("FAIL " + t.name + " -> " + e.message); }
}
console.log(`\n${tests.length - fehler}/${tests.length} bestanden`);
process.exit(fehler === 0 ? 0 : 1);
