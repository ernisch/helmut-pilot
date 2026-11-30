"use strict";

// Helmut — Offline-Test fuer lib/helmut/berlin-lpd-feed.js (Paket B, 30.11.2026).
// Kein Netz, keine DB, keine Production. Alle Fixtures sind nachgebildete Feed-Ausschnitte
// in der am 30.11.2026 beobachteten Form.

const assert = require("assert");
const F = require("../lib/helmut/berlin-lpd-feed");

const ADRESSE = "https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1";

function feed(items) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:content="http://purl.org/rss/1.0/modules/content/" version="2.0">
  <channel>
    <title><![CDATA[Presseportal des Landes Berlin (RSS-Feed)]]></title>
    <link>https://www.berlin.de/presse/pressemitteilungen/index/search</link>
    <description><![CDATA[]]></description>
    <pubDate>Mon, 30 Nov 2026 12:21:05 +0100</pubDate>
${items.join("\n")}
  </channel>
</rss>`;
}

function item(link, titel, datum, teaser) {
  return `    <item>
      <title><![CDATA[${titel}]]></title>
      <link>${link}</link>
      <pubDate>${datum}</pubDate>
      <description><![CDATA[${teaser}]]></description>
    </item>`;
}

const SENAT = item("https://www.berlin.de/sen/inneres/presse/pressemitteilungen/2026/pressemitteilung.1745290.php",
  "Senat beschliesst Lagebild", "Mon, 30 Nov 2026 12:05:00 +0100", "Der Senat hat heute beschlossen.");
const KANZLEI = item("https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/2026/pressemitteilung.1745286.php",
  "Regierender Buergermeister zu Gast", "Mon, 30 Nov 2026 11:00:00 +0100", "Termin am Montag.");
const POLIZEI = item("https://www.berlin.de/polizei/polizeimeldungen/2026/pressemitteilung.1745299.php",
  "Durchsuchungen", "Mon, 30 Nov 2026 12:10:00 +0100", "Einsatzkraefte im Einsatz.");

function eingabe(xml, overrides = {}) {
  return { url: ADRESSE, finalUrl: ADRESSE, http: 200, xml, ...overrides };
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("drei Items, davon zwei amtlich: zwei bleiben, eines verworfen", () => {
  const r = F.pruefeLpdFeed(eingabe(feed([SENAT, KANZLEI, POLIZEI])));
  assert.strictEqual(r.version, F.VERSION);
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.verworfen, 1);
  assert.strictEqual(r.seite, 1);
  assert.deepStrictEqual(r.items.map(i => i.titel), ["Senat beschliesst Lagebild", "Regierender Buergermeister zu Gast"]);
  assert.ok(r.items.every(i => i.publikationstag === "2026-11-30"));
  assert.strictEqual(r.items[0].teaser, "Der Senat hat heute beschlossen.");
});

test("ohne page: leerer Kanal wird abgelehnt (kein stiller Erfolg)", () => {
  assert.throws(() => F.pruefeLpdFeed(eingabe(feed([]))), /item-anzahl-ungueltig/);
});

test("institutions[]-Parameter ist nicht die freigegebene Abrufform", () => {
  const u = "https://www.berlin.de/presse/pressemitteilungen/index/feed?institutions%5B%5D=Senatskanzlei";
  assert.strictEqual(F.pruefeFeedAdresse(u), null);
  assert.throws(() => F.pruefeLpdFeed(eingabe(feed([SENAT]), { url: u, finalUrl: u })),
    /anfrageadresse-ungueltig/);
});

test("fremder Host im Item ist ein Fehler", () => {
  const fremd = item("https://example.org/sen/x/pressemitteilung.1.php", "Fremd",
    "Mon, 30 Nov 2026 12:05:00 +0100", "x");
  assert.throws(() => F.pruefeLpdFeed(eingabe(feed([fremd]))), /item-link-fremder-host/);
});

test("ungueltiges Datum ist ein Fehler", () => {
  const kaputt = item("https://www.berlin.de/sen/inneres/presse/pressemitteilungen/2026/x.php",
    "Titel", "30.11.2026 12:05", "x");
  assert.throws(() => F.pruefeLpdFeed(eingabe(feed([kaputt]))), /item-datum-ungueltig/);
});

test("doppelte Fundstelle ist ein Fehler", () => {
  assert.throws(() => F.pruefeLpdFeed(eingabe(feed([SENAT, SENAT]))), /item-doppelt/);
});

test("HTTP ungleich 200 bricht ab", () => {
  assert.throws(() => F.pruefeLpdFeed(eingabe(feed([SENAT]), { http: 304 })), /http-nicht-ok/);
});

test("Senatspfade: nur /sen/ und /rbmskzl/", () => {
  assert.strictEqual(F.istSenatsPfad("https://www.berlin.de/sen/finanzen/presse/x.php"), true);
  assert.strictEqual(F.istSenatsPfad("https://www.berlin.de/rbmskzl/aktuelles/pressemitteilungen/x.php"), true);
  assert.strictEqual(F.istSenatsPfad("https://www.berlin.de/polizei/polizeimeldungen/x.php"), false);
  assert.strictEqual(F.istSenatsPfad("https://www.berlin.de/ba-mitte/aktuelles/x.php"), false);
});

test("Datumsnormalisierung: lokaler Tag vor UTC-Grenze bleibt erhalten", () => {
  assert.strictEqual(F.tagAusPubDate("Mon, 30 Nov 2026 00:30:00 +0100"), "2026-11-30");
  assert.strictEqual(F.tagAusPubDate("Tue, 19 Nov 2026 12:00:00 +0100"), "2026-11-19");
});

test("Feedadresse: nur https, nur fester Pfad, nur page", () => {
  assert.ok(F.pruefeFeedAdresse(ADRESSE));
  assert.ok(F.pruefeFeedAdresse("https://berlin.de/presse/pressemitteilungen/index/feed?page=6"));
  assert.strictEqual(F.pruefeFeedAdresse("http://www.berlin.de/presse/pressemitteilungen/index/feed?page=1"), null);
  assert.strictEqual(F.pruefeFeedAdresse("https://www.berlin.de/presse/"), null);
  assert.strictEqual(F.pruefeFeedAdresse(ADRESSE + "&archiv=0"), null);
});

let fehler = 0;
for (const t of tests) {
  try { t.fn(); console.log("ok   " + t.name); }
  catch (e) { fehler += 1; console.log("FAIL " + t.name + " -> " + e.message); }
}
console.log(`\n${tests.length - fehler}/${tests.length} bestanden`);
process.exit(fehler === 0 ? 0 : 1);
