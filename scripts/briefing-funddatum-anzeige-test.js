"use strict";

// Punkt 2 (01.12.2026): Bundestags-Ausschuss-Feeds liefern kein
// Veroeffentlichungsdatum. Das Fund-Datum (retrieved_at) darf NUR die ehrliche
// Anzeige "Erfasst am …" tragen — niemals als Publikationszeit gelten und niemals
// eine zusaetzliche Quelle erzeugen. Dieser Test belegt genau diese Grenze.
const A = require("node:assert/strict");
const B = require("../lib/helmut/briefingContract");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }

// Echte Client-Renderer laden (Muster wie dip-beratungsstand-test.js), um die
// sichtbare "Erfasst am"-Anzeige zu belegen und nicht nur die Server-Daten.
function client() {
  const root = path.resolve(__dirname, "..");
  const source = fs.readFileSync(path.join(__dirname, "parlamentsdaten-quellen-ui-test.js"), "utf8");
  const code = source.slice(source.indexOf("function loadClient()"), source.indexOf("\nconst api = loadClient();"));
  return vm.runInNewContext(code + "\nloadClient()", { root, fs, vm, assert: A, console, path, URL, URLSearchParams, Intl, Date });
}

const ko = { id: "ko-bt", vorgang_id: "vg-bt", status: "neu", understanding_status: "complete",
  display_title: "Ausschussmeldung", display_summary: "Sachstand.", source_document_count: 1,
  created_at: "2026-12-01T05:00:00Z", updated_at: "2026-12-01T05:00:00Z" };
const ohneDatum = { id: "rd-bt", url: "https://www.bundestag.de/dokumente/textarchiv/2026/kw48-x-1",
  title: "Meldung", summary: "Text.", source_name: "Bundestag", link_type: "direct",
  published_at: null, retrieved_at: "2026-11-30T06:20:00Z" };

test("Fund-Datum wird als retrievedAt gefuehrt, publishedAt bleibt null", () => {
  const s = B.buildSources(ko, [ohneDatum])[0];
  A.equal(s.publishedAt, null);
  A.equal(s.retrievedAt, "2026-11-30T06:20:00Z");
});

test("Fund-Datum erzeugt KEINE zusaetzliche Quelle", () => {
  A.equal(B.buildSources(ko, [ohneDatum]).length, 1);
  // Zwei undatierte Ausschuss-Dokumente bleiben zwei Quellen — keine Sammelquelle,
  // aber auch keine erfundene Zusatzquelle durch das Fund-Datum.
  A.equal(B.buildSources(ko, [ohneDatum, { ...ohneDatum, id: "rd-bt2", url: "https://www.bundestag.de/dokumente/textarchiv/2026/kw48-y-2" }]).length, 2);
});

test("Ohne Fund-Datum bleibt die Quelle bytegleich (keine Regression)", () => {
  const nurTitel = { id: "rd-x", url: "https://example.org/a", title: "T", summary: "S",
    source_name: "X", link_type: "direct", published_at: "2026-11-01T00:00:00Z" };
  A.deepEqual(B.buildSources(ko, [nurTitel])[0],
    { name: "X", title: "T", summary: "S", url: "https://example.org/a", linkType: "direct",
      sourceType: null, publishedAt: "2026-11-01T00:00:00Z" });
});

test("retrievedAt fliesst NICHT in publishedAt ein, wenn beide vorhanden sind", () => {
  const mitBeidem = { ...ohneDatum, published_at: "2026-11-29T10:00:00Z" };
  const s = B.buildSources(ko, [mitBeidem])[0];
  A.equal(s.publishedAt, "2026-11-29T10:00:00Z");
  A.equal(s.retrievedAt, "2026-11-30T06:20:00Z");
});

test("Client zeigt 'Erfasst am' (Quellenzeile), wenn nur ein Fund-Datum bekannt ist", () => {
  const ui = client();
  const html = ui.vsheetSourceRow({ name: "Ausschuss", url: "https://www.bundestag.de/x", retrievedAt: "2026-11-30T06:20:00Z" });
  A.ok(html.includes("Erfasst am"), html);
});

test("Client zeigt 'Erfasst am' (Quellenbasis), wenn nur ein Fund-Datum bekannt ist", () => {
  const ui = client();
  const html = ui.renderSourceBasis({ sources: [{ name: "BT", url: "https://www.bundestag.de/y", retrievedAt: "2026-11-30T06:20:00Z" }] });
  A.ok(html.includes("Erfasst am"), html);
});

test("Client zeigt bei echtem Veroeffentlichungsdatum NICHT 'Erfasst am'", () => {
  const ui = client();
  const html = ui.renderSourceBasis({ sources: [{ name: "BT", url: "https://www.bundestag.de/z", publishedAt: "2026-11-29T10:00:00Z", retrievedAt: "2026-11-30T06:20:00Z" }] });
  A.ok(!html.includes("Erfasst am"), html);
});

console.log(`\n${passed} PASS — Fund-Datum bleibt reine Anzeige (keine neue Quelle).`);
