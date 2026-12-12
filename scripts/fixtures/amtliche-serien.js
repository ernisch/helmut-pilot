"use strict";

const H = require("../../lib/helmut/brandenburg-havel-amtsblatt");
const B = require("../../lib/helmut/bundestag-abstimmungslisten");

const tag = "2026-12-09";
const url = new URL("/fileadmin/pdf/10/Buero_SVV/Amtsblatt/2026/Amtsblatt_31_26.pdf", H.INDEX_URL).href;
const index = `<h2>Jahrgang 2026</h2><p><a href="${url}">Amtsblatt Nummer 31, erschienen am 09.12.2026</a></p>`;

function havelPdf() {
  return pdf([
    ["Amtsblatt", "für die Stadt Brandenburg an der Havel", "36. Jahrgang   Brandenburg an der Havel, 09.12.2026    Nr. 31"],
    ["Beschlüsse der Stadtverordnetenversammlung der Stadt Brandenburg an der Havel",
      "In der Sitzung der Stadtverordnetenversammlung der Stadt Brandenburg an der Havel vom 25.11.2026 wurden",
      "folgende Beschlüsse gefasst:", "- öffentliche Sitzung -", "Beschluss-Nr. 207/2026",
      "- nichtöffentliche Sitzung -", "Beschluss-Nr. 208/2026"]
  ]);
}

function pdf(seiten) {
  const kinder = seiten.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objekte = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kinder}] /Count ${seiten.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  seiten.forEach((zeilen, i) => {
    const text = "BT /F1 9 Tf 40 790 Td " + zeilen.map(zeile => `(${zeile}) Tj`).join(" 0 -15 Td ") + " ET";
    objekte.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(text, "latin1")} >>\nstream\n${text}\nendstream`);
  });
  let datei = "%PDF-1.4\n";
  const offsets = objekte.map((objekt, i) => {
    const offset = Buffer.byteLength(datei, "latin1");
    datei += `${i + 1} 0 obj\n${objekt}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  const xref = Buffer.byteLength(datei, "latin1"), groesse = objekte.length + 1;
  return Buffer.from(datei + `xref\n0 ${groesse}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${groesse} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}

const abstimmungUrl = "https://www.bundestag.de/resource/blob/1244198/20261209_1.pdf";
const abstimmungIndex = JSON.stringify({ endpoint: new URL(B.LISTEN_URL).pathname });
const abstimmungsliste = `<template data-js-document-results="table"><tr><td>9. Dezember 2026</td><td>Prüfvorlage</td>
  <td><a href="${abstimmungUrl}">PDF</a></td></tr></template>`;

function abstimmungPdf(drucksache = "21/7570") {
  return pdf([[
    "114. Sitzung des Deutschen Bundestages", "Endgültiges Ergebnis der Namentlichen Abstimmung Nr. 1",
    "Berlin, den 09.12.2026 Beginn: 18:46", "Ende: 19:06", "Drucksache " + drucksache,
    "Abgegebene Stimmen insgesamt: 591", "Nicht abgegebene Stimmen: 39",
    "Ja-Stimmen: 356", "Nein-Stimmen: 225", "Enthaltungen: 10", "Ungültige: 0"
  ]]);
}

const wp8Original = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2700/2701.pdf";
function wp8Xml(tag) {
  return '<?xml version="1.0" encoding="utf-8" ?>'
    + `<Export aktualisiert="${tag}T02:24:18"><Vorgang><VNr>V-430001</VNr><VTypL>Gesetzgebung</VTypL>`
    + `<Dokument><Wp>8</Wp><DHerk>BRA</DHerk><DokArt>Drs</DokArt><DokNr>08/2701</DokNr>`
    + `<DokDat>${tag.split("-").reverse().join(".")}</DokDat><Titel>Synthetischer Text</Titel>`
    + `<LokURL>${wp8Original}</LokURL></Dokument></Vorgang></Export>`;
}

module.exports = {
  wp8: { original: wp8Original, xml: wp8Xml },
  havel: { tag, url, index, pdf: havelPdf },
  bundestag: { url: abstimmungUrl, index: abstimmungIndex, liste: abstimmungsliste, pdf: abstimmungPdf }
};
