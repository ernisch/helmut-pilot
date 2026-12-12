"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const A = require("../lib/helmut/brandenburg-havel-amtsblatt");

const STADT = "https://www.stadt-brandenburg.de";
const ORDNER = "/fileadmin/pdf/10/Buero_SVV/Amtsblatt/2026/";
const ABRUF = "2026-12-12T13:00:00.000Z";
const meldung = (nummer, tag, href = ORDNER + `Amtsblatt_${nummer}_26.pdf`) =>
  `<p><a href="${href}">Amtsblatt Nummer ${nummer}, erschienen am ${tag}</a></p>`;
const vorherige = [meldung(29, "18.11.2026"), meldung(30, "30.11.2026")].join("");
const index = (html, url = A.INDEX_URL) => A.neuesteAusgabe({ url, html: "<h2>Jahrgang 2026</h2>" + html, abgerufenAm: ABRUF });
const deckblatt = (nummer, tag) => ["Amtsblatt", "für die Stadt Brandenburg an der Havel",
  `36. Jahrgang   Brandenburg an der Havel, ${tag}\t  Nr. ${nummer}`].join("\n");
const sitzung = (tag, abschnitt, ...zeilen) =>
  ["Amtlicher Teil", "Beschlüsse der Stadtverordnetenversammlung der Stadt Brandenburg an der Havel",
    `In der Sitzung der Stadtverordnetenversammlung der Stadt Brandenburg an der Havel vom ${tag} wurden`,
    "folgende Beschlüsse gefasst:", abschnitt, ...zeilen].join("\n");
const pdf = ["%PDF-1.6", "Offline-Fixture"].join("\n");
const roh = (ausgabe, seiten, opts = {}) => A.amtsblattRohdokument({
  ausgabe, url: ausgabe.originalUrl, bytes: Buffer.from(pdf), abgerufenAm: ABRUF,
  pdfText: async (bytes, { grenzen }) => {
    assert(Buffer.isBuffer(bytes));
    assert.equal(grenzen.maxBytes, A.MAX_PDF_BYTES);
    return seiten;
  },
  ...opts
});

async function main() {
  const nr29 = index(meldung(29, "18.11.2026"));
  const nr30 = index(vorherige);
  const nr31 = index(meldung(31, "09.12.2026") + vorherige);
  assert.deepEqual([nr29.ausgabenummer, nr30.ausgabenummer, nr31.ausgabenummer], ["29", "30", "31"]);
  assert.deepEqual(nr31, { originalUrl: STADT + ORDNER + "Amtsblatt_31_26.pdf",
    ausgabenummer: "31", ausgabejahr: "2026", veroeffentlichtAm: "2026-12-09" });
  assert.deepEqual(index(vorherige + '<!-- ' + meldung(31, "09.12.2026") + ' -->'), nr30);
  const januar = meldung("01", "09.01.2026").replace('.pdf">', '.pdf" target="_blank">');
  assert.equal(index(januar).ausgabenummer, "1");
  assert.deepEqual(index(januar + vorherige + "<h2>Jahrgang 2025</h2><p>Amtsblatt Nummer 1</p>"), nr30);
  assert.throws(() => index(vorherige, A.INDEX_URL + "?jahr=2026"), /index-ungueltig/);
  for (const neu of [
    meldung(31, "09.12.2026", "https://fremd.invalid" + ORDNER + "Amtsblatt_31_26.pdf"),
    meldung(31, "09.12.2026", ORDNER + "Amtsblatt_30_26.pdf"),
    meldung(31, "09.12.2026", ORDNER + "Amtsblatt_31_26.pdf?beleg=1"),
    meldung(31, "09.12.2026").replace("<p>", "<p hidden>"),
    meldung(31, "09.12.2026").replace("</p>", '<a href="https://fremd.invalid/"></a></p>'),
    '<li><a href="' + ORDNER + 'Amtsblatt_31_26.pdf">Ausgabe 31 herunterladen</a></li>',
    '<li>Amtsblatt Nummer 31, erschienen am 09.12.2026</li>',
    '<p>Amtsblatt Nummer 31, erschienen am 09.12.2026</p>',
    meldung(31, "31.11.2026"),
    meldung(31, "13.12.2026"),
    meldung(31, "29.11.2026"),
    meldung(31, "30.11.2026")
  ]) assert.throws(() => index(vorherige + neu), /index-ausgabe-ungueltig|index-mehrdeutig/);

  const a = await roh(nr29, [deckblatt(29, "18.11.2026"), "Beschluss-Nr. 98/2026"]);
  const b = await roh(nr30, [deckblatt(30, "30.11.2026"),
    sitzung("25.11.2026", "- nichtöffentliche Sitzung -", "Beschluss-Nr. 111/2026"),
    "Beschluss-Nr. 112/2026"]);
  assert.deepEqual(A.leseAmtsblattstand(a).beschluesse, []);
  assert.deepEqual(A.leseAmtsblattstand(b).beschluesse, []);

  const seiten31 = [deckblatt(31, "09.12.2026"),
    sitzung("25.11.2026", "- öffentliche Sitzung -", "Bloße Erwähnung der Vorlage 123/2026",
      "Beschluss-Nr. 207/2026", "Beschluss-Nr. 208/2026", "- nichtöffentliche Sitzung -",
      "Beschluss-Nr. 209/2026", "- öffentliche Sitzung -", "Beschluss-Nr. 210/2026"),
    "Beschluss-Nr. 211/2026"];
  const row = await roh(nr31, seiten31);
  const stand = A.leseAmtsblattstand(row);
  assert.deepEqual(stand.beschluesse, [
    { sitzungstag: "2026-11-25", nummer: "207/2026" },
    { sitzungstag: "2026-11-25", nummer: "208/2026" }
  ]);
  assert.deepEqual(A.leseAmtsblattstand({ ...row, raw: null, landes_havel_amtsblatt: stand }), stand);
  assert.deepEqual(A.leseAmtsblattstand({ ...row, canonical_url: row.url.replace("https://www.", "https://") }), stand);
  assert.equal(stand.originalUrl, nr31.originalUrl);
  assert.equal(row.published_at, null);
  assert(!JSON.stringify(row).includes("Bloße Erwähnung"));
  assert(!JSON.stringify(row).includes("angenommen"));
  const abschnittUnklar = await roh(nr31, [seiten31[0], sitzung("25.11.2026", "- öffentliche Sitzung -",
    "Beschluss-Nr. 207/2026", "- sonstiger Abschnitt -", "Beschluss-Nr. 250/2026")]);
  assert.deepEqual(A.leseAmtsblattstand(abschnittUnklar).beschluesse, stand.beschluesse.slice(0, 1));
  assert.equal(A.leseAmtsblattstand({ ...row, url: nr30.originalUrl }), null);
  assert.equal(A.leseAmtsblattstand({ ...row, content_hash: a.content_hash }), null);
  assert.equal(A.leseAmtsblattstand({ ...row, raw: { [A.ROHFELD]: { ...stand, pdfSha256: "1".repeat(64) } } }), null);
  assert.equal(A.leseAmtsblattstand({ ...row, landes_havel_amtsblatt: null }), null);
  assert.equal(A.leseAmtsblattstand(null), null);
  assert.notEqual((await roh(nr31, seiten31, { bytes: Buffer.from(pdf + "2") })).content_hash, row.content_hash);
  await assert.rejects(roh(nr31, seiten31, { url: nr30.originalUrl }), /pdf-quelle-ungueltig/);
  await assert.rejects(roh(nr31, [deckblatt(30, "09.12.2026")]), /pdf-ausgabe-widerspruch/);
  await assert.rejects(roh(nr31, [deckblatt(31, "08.12.2026")]), /pdf-ausgabe-widerspruch/);
  await assert.rejects(roh(nr31, [seiten31[0], sitzung("10.12.2026", "- öffentliche Sitzung -",
    "Beschluss-Nr. 207/2026")]), /pdf-sitzungsbezug/);

  if (process.argv[2]) {
    const pdfText = process.argv[3] && require(require("node:path").resolve(process.argv[3])).lesen;
    const original = A.leseAmtsblattstand(await A.amtsblattRohdokument({
      ausgabe: nr31, url: nr31.originalUrl, bytes: readFileSync(process.argv[2]), abgerufenAm: ABRUF, pdfText
    }));
    assert.equal(original.pdfSha256, "91889f45ccd4e194f2eac0164a1f17a685888d43805f7dd4b96ac43f70fbbd25");
    assert(original.beschluesse.some(b => b.nummer === "207/2026" && b.sitzungstag === "2026-11-25"));
    console.log("PASS amtliches PDF 31/2026 mit belegtem öffentlichen Beschluss 207/2026");
  }
  console.log("PASS Havel-Amtsblatt 29/30/31, Index-/PDF-Bindung und öffentliche Beschlussnummern");
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
