"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  ROHFELD, SOURCE_ID, vorgangsfristenAusHtml, fristRohdokument, leseVorgangsfristen
} = require("../lib/helmut/brandenburg-landtag-vorgangsfrist");

const url = "https://www.landtag.brandenburg.de/de/termine/sitzung_des_ausschusses_fuer_testzwecke/90001";
const abgerufenAm = "2026-04-04T06:00:00.000Z";
const basisDrucksache = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs";
const drucksacheUrl = `${basisDrucksache}/ab_9800/9876.pdf`;
const kopf = `<p><strong>3. Synthetisches Vorhaben</strong><br />Gesetzentwurf – Drucksache <a href="${drucksacheUrl}">8/9876</a></p>`;
const satz = "Um Einreichung von &Auml;nderungsantr&auml;gen wird bis zum&nbsp; 17.04.2026 gebeten.";
const begrenzung = '<p class="time-line">(16.00 Uhr bis 16.30 Uhr)</p>';
const rahmen = (inhalt, canonical = url) => `<!DOCTYPE html><html><head><link rel="canonical" href="${canonical}"></head><body>
  <main class="col-lg"><h6>Tagesordnung</h6><h6>Entwurf der Tagesordnung</h6>
  ${inhalt}
  <h6>Beschreibung</h6><p>Besucheranmeldung bis zum 18.04.2026 um 15 Uhr.</p></main></body></html>`;
const vergangen = rahmen(`${kopf}<p>Beratung (${satz})</p>${begrenzung}`);
const frist = { nummer: "8/9876", top: "3", art: "einreichung-aenderungsantraege",
  tag: "2026-04-17", uhrzeit: null, zeitzone: "Europe/Berlin", originalUrl: url, drucksacheUrl, fassung: "entwurf" };

assert.deepEqual(vorgangsfristenAusHtml(vergangen, { url }), [frist]);
assert.deepEqual(vorgangsfristenAusHtml(vergangen.replace("17.04.2026", "17.04.2026, 9.30 Uhr"), { url }),
  [{ ...frist, uhrzeit: "09:30" }]);

const row = fristRohdokument({ url, html: vergangen, abgerufenAm });
const stand = row.raw[ROHFELD];
assert.deepEqual(leseVorgangsfristen(row), stand);
assert.deepEqual(stand.fristen, [frist]);
assert.equal(row.source_id, SOURCE_ID);
assert.match(row.id, /^rd-[0-9a-f]{64}$/);
assert.equal(row.id, `rd-${row.content_hash}`);
assert.equal(row.id, fristRohdokument({ url, html: vergangen, abgerufenAm }).id);
assert.notEqual(row.id, fristRohdokument({ url, html: vergangen, abgerufenAm: "2026-04-05T06:00:00.000Z" }).id);
assert.equal(JSON.stringify(row).includes("Synthetisches Vorhaben"), false);
assert.equal(JSON.stringify(row).includes("Besucheranmeldung"), false);
assert.equal(JSON.stringify(row).includes("Einreichung von"), false);
assert.equal(JSON.stringify(row).includes("16.30"), false);

const projektion = { ...row, raw: undefined, landes_fristen: JSON.parse(JSON.stringify(stand)) };
assert.deepEqual(leseVorgangsfristen(projektion), stand);
assert.deepEqual(leseVorgangsfristen({ ...projektion, canonical_url: url.replace("www.", "") }), stand);
assert.equal(leseVorgangsfristen({ ...row, landes_fristen: null }), null);
for (const felder of [
  { id: "rd-falscher-hash" },
  { content_hash: undefined },
  { canonical_url: url + "?zusatz" },
  { source_id: "andere-quelle" },
  { source_type: "press" },
  { landes_fristen: { ...stand, text: "unerlaubt" } },
  { landes_fristen: { ...stand, abgerufenAm: "2026-04-08T06:00:00.000Z" } },
  { landes_fristen: { ...stand, fristen: [{ ...frist, uhrzeit: "10:00" }] } },
  { landes_fristen: { ...stand, fristen: [{ ...frist, fassung: "verbindlich" }] } },
  { landes_fristen: { ...stand, fristen: [{ ...frist, drucksacheUrl: drucksacheUrl.replace("9876.pdf", "9877.pdf") }] } }
]) assert.equal(leseVorgangsfristen({ ...row, ...felder }), null);

const leereFassung = fristRohdokument({ url, html: rahmen(kopf + begrenzung), abgerufenAm });
assert.notEqual(leereFassung.id, row.id);
assert.deepEqual(leseVorgangsfristen(leereFassung).fristen, []);
assert.deepEqual(leseVorgangsfristen(fristRohdokument({ url, abgerufenAm,
  html: rahmen(kopf).replace("Besucheranmeldung bis zum 18.04.2026 um 15 Uhr.", satz)
})).fristen, [], "Beschreibung ist außerhalb der TOPs");

const unklar = [
  vergangen.replace("Entwurf der Tagesordnung", "Geänderte Tagesordnung"),
  vergangen.replace("<h6>Beschreibung", "<h6>Weiteres"),
  vergangen.replace("17.04.2026", "31.04.2026"),
  vergangen.replace("17.04.2026", "17.04.2026, 25.10 Uhr"),
  vergangen.replace("17.04.2026", "17.04.2026 oder später"),
  vergangen.replace(satz, satz + " " + satz),
  vergangen.replace(drucksacheUrl, drucksacheUrl.replace("9876.pdf", "9877.pdf")),
  vergangen.replace("<p>Beratung", "<p>Parallel: Drucksache 8/9877</p><p>Beratung"),
  vergangen.replace("<p>Beratung", "<p><strong>4. Sachstand</strong></p><p>Beratung"),
  vergangen.replace("<p>Beratung", "<p>4. Sachstand</p><p>Beratung"),
  vergangen.replace("<p>Beratung", "<p><strong>3. Wiederholung</strong></p><p>Beratung"),
  vergangen.replace("<p>Beratung", '<p hidden>Beratung'),
  vergangen.replace("Beratung (", "Beratung (<em hidden>"),
  vergangen.replace("<h6>Tagesordnung", "<div hidden><h6>Tagesordnung").replace("</main>", "</div></main>"),
  vergangen.replace(url, url.replace("90001", "90002")),
  vergangen.replace(url, url.replace("landtag.brandenburg.de", "beispiel.invalid")),
  vergangen.replace("</head>", `<link href="${url}" rel="canonical"></head>`),
  vergangen + " ".repeat(256 * 1024)
];
for (const html of unklar) {
  assert.deepEqual(vorgangsfristenAusHtml(html, { url }), []);
  assert.throws(() => fristRohdokument({ url, html, abgerufenAm }), /fassung-ungeklaert/);
}
assert.throws(() => fristRohdokument({ url, html: vergangen, abgerufenAm: "2026-04-04T06:00:00Z" }),
  /abrufzeit-ungueltig/);
for (const falsch of [url + "?v=1", url + "#frist", url + "\n", url.replace("https:", "http:"),
  url.replace("www.landtag", "www.landtag@x.landtag"), url.replace("sitzung_des_ausschusses_fuer_", "termin_")]) {
  assert.throws(() => fristRohdokument({ url: falsch, html: vergangen, abgerufenAm }), /fassung-ungeklaert/);
}

const originalpfad = process.env.HELMUT_TEST_BB_FRIST_HTML;
if (originalpfad) {
  assert.ok(fs.statSync(originalpfad).size <= 256 * 1024);
  const html = fs.readFileSync(originalpfad, "utf8");
  const originalUrl = "https://www.landtag.brandenburg.de/de/termine/sitzung_des_ausschusses_fuer_wissenschaft_forschung_und_kultur/45272";
  const original = leseVorgangsfristen(fristRohdokument({ url: originalUrl, html, abgerufenAm }));
  assert.deepEqual(original.fristen, [{ nummer: "8/2624", top: "3", art: "einreichung-aenderungsantraege",
    tag: "2026-06-05", uhrzeit: null, zeitzone: "Europe/Berlin", originalUrl,
    drucksacheUrl: `${basisDrucksache}/ab_2600/2624.pdf`, fassung: "entwurf" }]);
  console.log("Brandenburg: amtliches Offline-Original 45272 belegt.");
}
console.log(`Brandenburg-Vorgangsfristen: ${unklar.length} ungeklärte Fassungen gesperrt.`);
