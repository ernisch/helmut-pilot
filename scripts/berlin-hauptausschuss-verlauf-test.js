"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const V = require("../lib/helmut/berlin-hauptausschuss-verlauf");
const { hash } = require("../lib/helmut/quellen-bundestag-termine");

const ABRUF = "2026-12-12T10:00:00.000Z";
// Synthetisches HTML mit den im amtlichen Ticker belegten Zeit- und Sitzungsmarkern.
// Die Tabelle ist ein erfundener Negativbeleg und geht in keinen Stand ein.
const PLAN = "Mittwoch, 02.12.2026 12:00 Uhr";
const BEGINN = "Beginn der Sitzung: 12:10 Uhr";
const ENDE = "Sitzung beendet (seit 14:18)";
const beispiel = ({ geplant = PLAN, begonnen = BEGINN, beendet = ENDE } = {}) => `<!doctype html>
<html lang="de"><head><title>Liveticker</title></head><body>
<main><h1>Liveticker Hauptausschuss</h1>
  <div><h2>Liveticker zur 2. Sitzung</h2>
    <p>${geplant}<br>(Live während der Sitzung, <a href="/dokumente/sitzungsuebersicht">amtliches Protokoll</a>)</p>
    <p><strong>${begonnen}</strong></p><p>${beendet}</p>
    <p>TOP A enthält fiktiven Begleittext um 16:00 Uhr.</p>
    <h3>Tagesordnung</h3>
    <table><tr><td>Fiktiver nicht öffentlicher Testeintrag</td><td>zugestimmt</td><td>Beginn der Sitzung: 23:11 Uhr</td></tr></table>
  </div>
</main></body></html>`;
const roh = (html = beispiel(), optionen = {}) => V.verlaufRohdokument({ url: V.URL, html, abgerufenAm: ABRUF, ...optionen });
const stand = (html, optionen) => V.leseStand(roh(html, optionen));

function erneuereHash(row) {
  const daten = row.raw[V.ROHFELD];
  const { belegHash, ...basis } = daten;
  daten.belegHash = row.content_hash = hash(basis);
  row.id = `rd-${daten.belegHash}`;
  assert.notEqual(belegHash, daten.belegHash);
}

test("trennt Plan, tatsächlichen Beginn und Ende und bindet nur geschlossene Fakten", () => {
  const zeile = roh();
  const fakten = V.leseStand(zeile);
  assert.deepEqual(fakten, { version: 1, originalUrl: V.URL, wahlperiode: "20", gremium: "Hauptausschuss",
    sitzungsnummer: "2", tag: "2026-12-02", geplant: "12:00", begonnen: "12:10", beendet: "14:18",
    abgerufenAm: ABRUF, belegHash: zeile.content_hash });
  assert.equal(zeile.source_name, V.SOURCE_NAME);
  assert.equal(zeile.title, V.TITEL);
  assert.equal(zeile.published_at, null);
  assert.equal(zeile.link_type, "direct");
  assert.doesNotMatch(JSON.stringify(zeile), /nicht öffentlicher|zugestimmt|16:00|23:11|Begleittext|Protokoll/);
});

test("eine ausdrücklich gemeldete tatsächliche Teilzeit ist möglich, eine Auswahl nur aus der Planung bleibt geschlossen", () => {
  assert.equal(stand(beispiel({ beendet: "" })).beendet, null);
  assert.equal(stand(beispiel({ begonnen: "" })).begonnen, null);
  assert.equal(stand(beispiel({ geplant: "Mittwoch, 02.12.2026" })).geplant, null);
  assert.throws(() => roh(beispiel({ begonnen: "", beendet: "" })), /zeit-oder-fassung/);
});

test("identifiziert ausschließlich den primären Hauptausschuss-Kopf und ignoriert versteckte oder fremde Inhalte", () => {
  const html = beispiel();
  const ohneStatus = beispiel({ begonnen: "", beendet: "" });
  assert.throws(() => roh(html, { url: V.URL + "?abweichend" }), /anfrage/);
  assert.throws(() => roh(html.replace("Liveticker Hauptausschuss", "Liveticker Rechtsausschuss")), /ueberschriften/);
  assert.throws(() => roh(html.replace("Tagesordnung</h3>", "Anträge</h3>")), /ueberschriften/);
  assert.throws(() => roh(html.replace("zur 2.", "zur 02.")), /sitzungsnummer/);
  assert.throws(() => roh(html.replace(`<p><strong>${BEGINN}`, `<p hidden><strong>${BEGINN}`)), /kopfstruktur/);
  assert.throws(() => roh(ohneStatus.replace("<h3>", `<script>\"<p>${BEGINN}</p>\"</script><h3>`)), /zeit-oder-fassung/);
  assert.throws(() => roh(ohneStatus.replace("<h3>", `<!-- <p>${BEGINN}</p> --><h3>`)), /zeit-oder-fassung/);
});

test("sperrt doppelte Marker, widersprüchliche Datumshinweise und zeitliche Unklarheit", () => {
  const html = beispiel();
  assert.throws(() => roh(html.replace("<h3>", "<p>Beginn der Sitzung: 12:11 Uhr</p><h3>")), /marker-konflikt/);
  assert.throws(() => roh(html.replace("<h3>", "<p>Donnerstag, 03.12.2026 12:00 Uhr</p><h3>")), /marker-konflikt/);
  assert.throws(() => roh(beispiel({ geplant: PLAN.replace("Mittwoch", "Dienstag") })), /sitzungsdatum/);
  assert.throws(() => roh(beispiel({ geplant: "Montag, 31.11.2026 12:00 Uhr" })), /sitzungsdatum/);
  assert.throws(() => roh(beispiel({ begonnen: "Beginn der Sitzung: 24:10 Uhr" })), /zeit-oder-fassung/);
  assert.throws(() => roh(beispiel({ beendet: "Sitzung beendet (seit 00:17)" })), /zeit-oder-fassung/);
  assert.throws(() => roh(beispiel({ beendet: "Sitzung beendet (seit 00:17 am 03.12.2026)" })), /marker-konflikt/);
});

test("rechnet Alter und Zeit gegen die Berliner Abrufzeit und verwechselt eine alte Fassung nicht mit aktueller Sitzung", () => {
  const html = beispiel();
  assert.ok(stand(html, { abgerufenAm: "2026-12-16T22:59:59.000Z" }));
  assert.throws(() => roh(html, { abgerufenAm: "2026-12-16T23:00:00.000Z" }), /zeit-oder-fassung/);
  assert.throws(() => roh(html, { abgerufenAm: "2026-12-01T22:59:00.000Z" }), /zeit-oder-fassung/);
  assert.throws(() => roh(html, { abgerufenAm: "2026-12-02T13:17:59.000Z" }), /zeit-oder-fassung/);
  assert.ok(stand(html, { abgerufenAm: "2026-12-02T13:18:00.000Z" }));
  assert.throws(() => roh(beispiel({ geplant: "Mittwoch, 28.10.2026 12:00 Uhr" }), { abgerufenAm: "2026-10-28T22:00:00.000Z" }), /zeit-oder-fassung/);
});

test("auch ein neu berechneter Hash öffnet kein fremdes Gremium, Sitzungsdatum oder zusätzliche Textfelder", () => {
  for (const [feld, wert] of [["gremium", "Rechtsausschuss"], ["begonnen", "12:10\n"], ["tag", "2026-11-20"],
    ["sitzungsnummer", "02"], ["beschreibung", "Fiktiver unzulässiger Text"]]) {
    const zeile = roh();
    zeile.raw[V.ROHFELD][feld] = wert;
    erneuereHash(zeile);
    assert.equal(V.leseStand(zeile), null);
  }
  assert.equal(V.leseStand({ ...roh(), source_id: "be-plenum" }), null);
  assert.equal(V.leseStand({ ...roh(), retrieved_at: "2026-12-11T12:00:00.000Z" }), null);
  assert.equal(V.leseStand({ ...roh(), canonical_url: "https://example.invalid/" }), null);
});
