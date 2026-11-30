"use strict";

// Helmut — Offline-Test fuer die feedbasierte Senatskette (Paket B, 30.11.2026).
// Kein Netz, keine DB, keine Production: der Einzelabruf wird injiziert.

const assert = require("assert");
const K = require("../lib/helmut/berlin-senatsquellen-kette");

const SEITE1 = "https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1";
const SEITE2 = "https://www.berlin.de/presse/pressemitteilungen/index/feed?page=2";

function xml(items) {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
<title><![CDATA[Presseportal des Landes Berlin (RSS-Feed)]]></title>
${items.join("\n")}
</channel></rss>`;
}
function item(nr, titel, tag = "Mon, 30 Nov 2026 10:00:00 +0100", pfad = "sen/inneres") {
  return `<item><title><![CDATA[${titel}]]></title>
<link>https://berlin.de/${pfad}/pressearchiv-2026/pressemitteilung.${nr}.php</link>
<pubDate>${tag}</pubDate><description><![CDATA[Teaser ${nr}]]></description></item>`;
}
const seite = (url, items) => ({ url, finalUrl: url, http: 200, xml: xml(items) });

function lauf(eingaenge, deps = {}) {
  return K.ladeSenatsquellenKetteAusFeed(eingaenge, {
    ladeFundstelle: async (f) => ({ ok: true, row: { id: "rd-" + f.url.slice(-12), url: f.url } }),
    ...deps
  });
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("zwei Seiten: Senatsmeldungen werden uebernommen, Polizei verworfen", async () => {
  const r = await lauf([
    seite(SEITE1, [item(1001, "Senat A"), item(1002, "Polizei", "Mon, 30 Nov 2026 10:00:00 +0100", "polizei")]),
    seite(SEITE2, [item(1003, "Kanzlei", "Mon, 30 Nov 2026 09:00:00 +0100", "rbmskzl")])
  ]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.rows.length, 2);
  assert.deepStrictEqual(r.quelle.seiten, [1, 2]);
  assert.strictEqual(r.gekuerzt, false);
});

test("dieselbe Meldung auf zwei Seiten wird nur einmal uebernommen", async () => {
  const r = await lauf([
    seite(SEITE1, [item(2001, "Doppelt")]),
    seite(SEITE2, [item(2001, "Doppelt")])
  ]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.rows.length, 1);
});

test("mehr als acht Fundstellen werden gekuerzt UND als gekuerzt gemeldet", async () => {
  const items = [];
  for (let i = 0; i < 12; i += 1) items.push(item(3000 + i, "Meldung " + i));
  const r = await lauf([seite(SEITE1, items)]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.rows.length, K.MAX_FUNDSTELLEN);
  assert.strictEqual(r.gekuerzt, true);
});

test("ohne Senatsmeldung: ehrlicher Fehler statt leerem Erfolg", async () => {
  const r = await lauf([seite(SEITE1, [item(4001, "Polizei", "Mon, 30 Nov 2026 10:00:00 +0100", "polizei")])]);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, "keine-fundstelle");
  assert.strictEqual(r.rows, null);
});

test("fehlerhafte Feedseite bricht die ganze Kette ab", async () => {
  const kaputt = { url: SEITE1, finalUrl: SEITE1, http: 500, xml: "" };
  const r = await lauf([kaputt]);
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /http-nicht-ok/);
});

test("Fehler beim Einzelabruf bricht ab, kein Teilergebnis", async () => {
  const r = await lauf([seite(SEITE1, [item(5001, "A"), item(5002, "B")])],
    { ladeFundstelle: async () => ({ ok: false, reason: "titel-drift" }) });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, "titel-drift");
  assert.strictEqual(r.rows, null);
});

test("leere Eingabe wird abgelehnt", async () => {
  assert.strictEqual((await K.ladeSenatsquellenKetteAusFeed([])).ok, false);
  assert.strictEqual((await K.ladeSenatsquellenKetteAusFeed(null)).ok, false);
});

(async () => {
  let fehler = 0;
  for (const t of tests) {
    try { await t.fn(); console.log("ok   " + t.name); }
    catch (e) { fehler += 1; console.log("FAIL " + t.name + " -> " + e.message); }
  }
  console.log(`\n${tests.length - fehler}/${tests.length} bestanden`);
  process.exit(fehler === 0 ? 0 : 1);
})();
