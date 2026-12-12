"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { SOURCE_ID, INDEX_URL, LISTEN_URL, ROHFELD, DOKUMENTTYP, MAX_ORIGINALE,
  listenEndpunkt, originaleAusListe, abstimmungsRohdokument, leseAbstimmungsstand } =
  require("../lib/helmut/bundestag-abstimmungslisten");
const { hash } = require("../lib/helmut/quellen-bundestag-termine");
const { auswerten } = require("./bundestag-abstimmungsnachweis");

const ABRUF = "2026-12-11T23:10:00.000Z"; // In Berlin bereits der 12. Dezember.
const EINS = "https://www.bundestag.de/resource/blob/12345/20261211_1.pdf";
const ZWEI = "https://www.bundestag.de/resource/blob/12346/20261211_2.pdf";
const RAND = "https://www.bundestag.de/resource/blob/12347/20261206_1.pdf";
const ALT = "https://www.bundestag.de/resource/blob/12348/20261205_1.pdf";
const MORGEN = "https://www.bundestag.de/resource/blob/12349/20261213_1.pdf";
const ENDPOINT = LISTEN_URL.slice("https://www.bundestag.de".length);
const INDEX_HTML = `<div data-js-config="{&quot;endpoint&quot;: &quot;${ENDPOINT}&quot;}"></div>`;
const SONDERNAME = "SYNTHETISCHER NAME NIE SPEICHERN";
const einsText = [
  "67. Sitzung des Deutschen Bundestages",
  "Endgültiges Ergebnis der Namentlichen Abstimmung Nr. 1",
  "Berlin, den 11.12.2026 Beginn: 16:08",
  "Ende: 16:19",
  "Drucksachen 21/7867, 21/8140 und 21/9691 Buchstabe a",
  "Abgegebene Stimmen insgesamt: 578",
  "Nicht abgegebene Stimmen: 52",
  "Ja-Stimmen: 307",
  "Nein-Stimmen: 194",
  "Enthaltungen: 77",
  "Ungültige: 0",
  SONDERNAME,
].join("\n");

function zeile(datum, ...urls) {
  const links = urls.map(url => `<a href="${url}">${SONDERNAME}</a>`).join("");
  return `<tr class="e-table__row m-documents__tableRow"><td class="e-table__data m-documents__tableData">${datum}</td><td>${links}</td></tr>`;
}

function liste(...zeilen) {
  return `<template data-js-document-results="table">${zeilen.join("")}</template>
    <template data-js-document-results="list">${SONDERNAME}<a href="${MORGEN}">PDF</a></template>`;
}

const auswahl = html => originaleAusListe({ url: LISTEN_URL, html, abgerufenAm: ABRUF });
const bytesHash = bytes => createHash("sha256").update(bytes).digest("hex");
const alsOriginal = (url, text) => ({ url, bytes: Buffer.from(text) });
const pdfText = async bytes => [bytes.toString("utf8")];

function mitNeuerPruefsumme(row, aendern) {
  const kopie = structuredClone(row);
  const stand = kopie.raw[ROHFELD];
  aendern(stand);
  const { belegHash, ...basis } = stand;
  stand.belegHash = hash(basis);
  kopie.id = "rd-" + stand.belegHash;
  kopie.content_hash = stand.belegHash;
  return kopie;
}

async function lokalAmtlicheListe(indexDatei, listenDatei) {
  const [index, html] = await Promise.all([readFile(indexDatei, "utf8"), readFile(listenDatei, "utf8")]);
  assert.equal(listenEndpunkt({ url: INDEX_URL, html: index }), LISTEN_URL);
  const stand = auswahl(html);
  assert.deepEqual(stand.originale.map(a => [a.datum, a.abstimmungsnummer, a.url.slice(a.url.lastIndexOf("/") + 1)]), [
    ["2026-12-11", 1, "20261211_1.pdf"], ["2026-12-10", 1, "20261210_1.pdf"],
    ["2026-12-09", 2, "20261209_2.pdf"], ["2026-12-09", 1, "20261209_1.pdf"],
  ]);
  assert.equal(stand.listenHash, bytesHash(Buffer.from(html)));
  assert.equal(stand.gekappt, false);
  assert.deepEqual(stand.luecken, []);
  console.log("Bundestag Serienliste: 4 amtliche gespeicherte PDF-Verweise, keine Listenformatlücke.");
}

async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  assert.equal(listenEndpunkt({ url: INDEX_URL, html: INDEX_HTML }), LISTEN_URL);
  assert.throws(() => listenEndpunkt({ url: INDEX_URL + "/", html: INDEX_HTML }), /index-adresse/);
  assert.throws(() => listenEndpunkt({ url: INDEX_URL, html: INDEX_HTML + INDEX_HTML }), /listen-endpunkt/);
  assert.throws(() => listenEndpunkt({ url: INDEX_URL, html: INDEX_HTML.replace("462112-462112", "462112-462113") }), /listen-endpunkt/);
  assert.throws(() => listenEndpunkt({ url: INDEX_URL, html: '<meta name="robots" content="notdm">' + INDEX_HTML }), /nutzungsvorbehalt/);

  const html = liste(zeile("5. Dezember 2026", ALT), zeile("6. Dezember 2026", RAND),
    zeile("11. Dezember 2026", EINS, EINS.replace(".pdf", ".xlsx")), zeile("11. Dezember 2026", ZWEI),
    zeile("13. Dezember 2026", MORGEN), zeile("12. Dezember 2026", EINS),
    zeile("10. Dezember 2026", "https://fremd.invalid/20261210_1.pdf"), zeile("31. November 2026", EINS));
  const vorpruefung = auswahl(html);
  assert.deepEqual(vorpruefung.originale.map(o => o.url), [ZWEI, EINS, RAND]);
  assert.equal(vorpruefung.listenHash, bytesHash(Buffer.from(html)));
  assert.deepEqual(vorpruefung.luecken.map(l => l.grund), ["zukuenftiges-datum", "pdf-verweis", "pdf-verweis", "listenformat"]);
  assert.throws(() => originaleAusListe({ url: LISTEN_URL + "?foo", html, abgerufenAm: ABRUF }), /listen-adresse/);
  assert.throws(() => originaleAusListe({ url: LISTEN_URL, html, abgerufenAm: "2026-12-11T24:00:00Z" }), /abrufzeit/);
  assert.throws(() => auswahl(liste()), /listenzeilen/);
  assert.throws(() => auswahl(liste("<tr>", zeile("11. Dezember 2026", EINS))), /listenzeilen/);
  assert.throws(() => auswahl(liste(zeile("11. Dezember 2026", EINS)).replace("data-js-document-results", "data-other")), /listenformat/);
  const mehrdeutig = auswahl(liste(zeile("11. Dezember 2026", EINS), zeile("11. Dezember 2026", EINS.replace("/12345/", "/12340/"))));
  assert.deepEqual(mehrdeutig.originale, []);
  assert.equal(mehrdeutig.luecken[0].grund, "mehrdeutiger-pdf-verweis");
  const viele = auswahl(liste(...Array.from({ length: MAX_ORIGINALE + 1 }, (_, n) =>
    zeile("12. Dezember 2026", `https://www.bundestag.de/resource/blob/12345/20261212_${n + 1}.pdf`))));
  assert.equal(viele.gekappt, true);
  assert.deepEqual(viele.originale.map(o => o.abstimmungsnummer), [7, 6, 5, 4, 3, 2]);

  const zweiText = einsText.replace("Nr. 1", "Nr. 2").replace("Ja-Stimmen: 307", "Ja-Stimmen: 306");
  const randText = einsText.replace("11.12.2026", "06.12.2026").replace("Endgültiges", "Vorläufiges");
  const originale = [alsOriginal(EINS, einsText), alsOriginal(RAND, randText), alsOriginal(ZWEI, zweiText)];
  const eingabe = { url: LISTEN_URL, html, abgerufenAm: ABRUF, originale, pdfText };
  await assert.rejects(() => abstimmungsRohdokument({ ...eingabe, originale: originale.slice(1) }), /originale-unvollstaendig/);
  await assert.rejects(() => abstimmungsRohdokument({ ...eingabe, originale: [originale[0], ...originale.slice(0, 2)] }), /originale-unvollstaendig/);
  await assert.rejects(() => abstimmungsRohdokument({ ...eingabe, originale: [alsOriginal(MORGEN, einsText), ...originale.slice(1)] }), /originale-unvollstaendig/);
  await assert.rejects(() => abstimmungsRohdokument({ ...eingabe, signal: AbortSignal.abort() }), { name: "AbortError" });
  const row = await abstimmungsRohdokument(eingabe);
  const stand = leseAbstimmungsstand(row);
  assert.ok(stand);
  assert.equal(row.source_id, SOURCE_ID);
  assert.equal(row.document_type, DOKUMENTTYP);
  assert.equal(row.id, "rd-" + stand.belegHash);
  assert.equal(row.content_hash, stand.belegHash);
  assert.equal(row.published_at, null);
  assert.deepEqual(stand.abstimmungen, [auswerten(einsText, EINS, bytesHash(originale[0].bytes))]);
  assert.deepEqual(stand.abstimmungen[0].drucksachen, [{ nummer: "21/7867" }, { nummer: "21/8140" }, { nummer: "21/9691", buchstabe: "a" }]);
  assert.deepEqual(stand.luecken.slice(-2).map(l => [l.grund, l.originalUrl, l.sha256]), [
    ["pdf-format", ZWEI, bytesHash(originale[2].bytes)], ["pdf-format", RAND, bytesHash(originale[1].bytes)],
  ]);
  assert.doesNotMatch(JSON.stringify(row), /SYNTHETISCHER NAME|\.xlsx|fremd\.invalid|<template|Vorläufiges/);
  const fremdeDaten = structuredClone(row);
  fremdeDaten.raw[ROHFELD].abstimmungen[0].stimmen.ja--;
  fremdeDaten.raw[ROHFELD].abstimmungen[0].stimmen.nein++;
  assert.equal(leseAbstimmungsstand(fremdeDaten), null);
  assert.equal(leseAbstimmungsstand(mitNeuerPruefsumme(row, s => { s.abstimmungen[0].name = SONDERNAME; })), null);
  assert.equal(leseAbstimmungsstand(mitNeuerPruefsumme(row, s => { s.luecken.pop(); })), null);
  assert.equal(leseAbstimmungsstand(mitNeuerPruefsumme(row, s => { s.originale.reverse(); })), null);
  assert.equal(leseAbstimmungsstand({ ...row, source_id: "andere-quelle" }), null);
  assert.equal(leseAbstimmungsstand({ ...row, summary: SONDERNAME }), null);
  assert.equal(leseAbstimmungsstand({ ...row, published_at: ABRUF }), null);
  assert.equal(leseAbstimmungsstand({ ...row, source_name: SONDERNAME }), null);
  assert.equal(leseAbstimmungsstand({ ...row, retrieved_at: "2026-12-11T23:10:01+00:00" }), null);
  assert.deepEqual(leseAbstimmungsstand({ ...row, summary: null, retrieved_at: "2026-12-11T23:10:00+00:00" }), stand);
  assert.throws(() => auswerten(einsText.replace(" und 21/9691", " und 21/7867"), EINS, "a".repeat(64)), /mehrdeutiger Drucksachenbezug/);
  assert.throws(() => auswerten(einsText.replace("21/9691 Buchstabe a", "21/9691 a oder b"), EINS, "a".repeat(64)), /Drucksachenbezug ungültig/);
  assert.throws(() => auswerten(einsText, ZWEI, "a".repeat(64)), /widersprüchliche Originalangaben/);

  const ohneNeue = await abstimmungsRohdokument({ url: LISTEN_URL, html: liste(zeile("5. Dezember 2026", ALT)),
    abgerufenAm: ABRUF, originale: [] });
  assert.deepEqual(leseAbstimmungsstand(ohneNeue).abstimmungen, []);
  assert.deepEqual(leseAbstimmungsstand(ohneNeue).luecken, []);
  console.log("Bundestag Abstimmungsstand: Auswahl, Hashbindung, geschlossene Fakten und Negativfälle PASS.");

  const [, , ...dateien] = process.argv;
  if (dateien.length) {
    assert.equal(dateien.length, 2);
    await lokalAmtlicheListe(...dateien);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
