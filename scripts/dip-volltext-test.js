"use strict";
// DIP-Volltext: amtliches PDF -> begrenzter Auszug. Offline geprueft an einer
// selbst erzeugten Text-PDF und einem injizierten Quellenweg (kein Netz).
const A = require("node:assert/strict");
const V = require("../lib/helmut/dip-volltext");

function pdf(text, zusatz = 0) {
  const saetze = [];
  for (let i = 0; i < text.length; i += 70) saetze.push(text.slice(i, i + 70));
  const stream = `BT /F1 12 Tf 50 780 Td ${saetze.map((s, i) => `${i ? "0 -18 Td " : ""}(${s.replace(/[()\\]/g, " ")}) Tj`).join(" ")} ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let out = "%PDF-1.4\n"; const offsets = [0];
  // Gueltiger PDF-Kommentar: macht die Datei gross, ohne den Aufbau zu aendern.
  if (zusatz > 0) out += "%" + "A".repeat(zusatz) + "\n";
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 6\n0000000000 65535 f \n`;
  out += offsets.slice(1).map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const DOKUMENT = "Deutscher Bundestag Drucksache 21/7376. Kleine Anfrage der Abgeordneten zur "
  + "Beschaeftigungspolitik. Die Bundesregierung antwortet, dass die Foerderprogramme im "
  + "kommenden Haushaltsjahr fortgefuehrt werden. Eine Kuerzung ist derzeit nicht vorgesehen.";
const URL_OK = "https://dserver.bundestag.de/btd/21/073/2107376.pdf";

function quellenweg(bytes = pdf(DOKUMENT), { status = 200, finalUrl = URL_OK } = {}) {
  const aufrufe = [];
  const fetchUrl = async (url, depth, opts) => {
    aufrufe.push({ url, depth, opts });
    return { status, finalUrl, bytes };
  };
  return { fetchUrl, aufrufe };
}

(async () => {
  // 1 — Zielbindung: nur das amtliche Drucksachen-PDF auf dem erlaubten Host.
  A(V.istErlaubt(URL_OK));
  // Plenarprotokolle (/btp/) sind seit 03.12.2026 ebenfalls erlaubt (amtliche PDFs).
  A(V.istErlaubt("https://dserver.bundestag.de/btp/21/21112.pdf"));
  // Bundesrat-Drucksachen (/brd/) sind seit 03.12.2026 ebenfalls erlaubt (amtliche PDFs).
  A(V.istErlaubt("https://dserver.bundestag.de/brd/2026/0399-26.pdf"));
  // Sitzungsunterlagen (Tagesordnungen, Beschluss-/Verlaufsprotokolle) unter
  // www.bundestag.de/resource/blob/ sind seit 03.12.2026 ebenfalls erlaubt.
  A(V.istErlaubt("https://www.bundestag.de/resource/blob/1239468/Beschluss-und-Verlaufsprotokoll-der-15-Sitzung-am-17-12-2025.pdf"));
  A(V.istErlaubt("https://www.bundestag.de/resource/blob/1239532/to_30_09122026.pdf"));
  for (const falsch of [
    "http://dserver.bundestag.de/btd/21/073/2107376.pdf",
    "https://dip.bundestag.de/drucksache/-/1",
    "https://dserver.bundestag.de/btd/21/073/2107376.pdf?x=1",
    "https://dserver.bundestag.de/btp/21/21001.pdf?x=1",
    "https://dserver.bundestag.de/brd/2026/0399-26.pdf?x=1",
    "https://dserver.bundestag.de/brd/26/0399.pdf",
    "https://evil.example/btd/21/073/2107376.pdf",
    "https://www.bundestag.de/resource/blob/1239468/Protokoll.txt",
    "https://www.bundestag.de/resource/blob/1239468/../evil.pdf",
    "https://www.bundestag.de/resource/blob/1239468/Protokoll.pdf?x=1",
    "https://www.bundestag.de/resource/blob/x/Protokoll.pdf",
    "https://www.bundestag.de/resource/blob/1239468/Protokoll.PDF.exe",
    "javascript:alert(1)"
  ]) A.equal(V.istErlaubt(falsch), false, falsch);
  console.log("PASS Nur amtliche Drucksachen-PDFs sind erlaubt");

  // 2 — Echter PDF-Parser, echter Auszug, Hostbindung im Abruf.
  const weg = quellenweg();
  const treffer = await V.holeText(URL_OK, { fetchUrl: weg.fetchUrl });
  A.equal(treffer.ok, true, JSON.stringify(treffer));
  A.equal(weg.aufrufe.length, 1);
  A.equal(weg.aufrufe[0].opts.allowedHost, "dserver.bundestag.de");
  A.equal(weg.aufrufe[0].opts.binary, true);
  A(treffer.auszug.includes("Kleine Anfrage"), treffer.auszug.slice(0, 80));
  A(treffer.auszug.length <= V.MAX_AUSZUG);
  A(treffer.zeichen >= 200);
  A.equal(typeof treffer.hash, "string");
  console.log("PASS Amtliches PDF liefert belegten Auszug");

  // 2b — Sitzungsunterlage: derselbe Parser, aber gebundener Host bundestag.de.
  const protokollUrl = "https://www.bundestag.de/resource/blob/1239468/Beschluss-und-Verlaufsprotokoll-der-15-Sitzung-am-17-12-2025.pdf";
  const wegProtokoll = quellenweg(pdf(DOKUMENT), { finalUrl: protokollUrl });
  const protokoll = await V.holeText(protokollUrl, { fetchUrl: wegProtokoll.fetchUrl });
  A.equal(protokoll.ok, true, JSON.stringify(protokoll));
  A.equal(wegProtokoll.aufrufe[0].opts.allowedHost, "bundestag.de");
  A.equal(wegProtokoll.aufrufe[0].opts.amtsPdf, true);
  console.log("PASS Sitzungsunterlage unter resource/blob liefert belegten Auszug");

  // 3 — Anreicherung: amtliche Angaben bleiben, Auszug kommt dahinter.
  const items = [{ id: "dip-1", url: URL_OK, title: "Kleine Anfrage", summary: "Deutscher Bundestag" }];
  const bilanz = await V.anreichern(items, { fetchUrl: quellenweg().fetchUrl, env: {} });
  A.equal(bilanz.angereichert, 1);
  A(items[0].summary.startsWith("Deutscher Bundestag — "), items[0].summary.slice(0, 60));
  A(items[0].summary.includes("Kleine Anfrage"));
  A.equal(items[0].dipVolltext.version, V.VERSION);
  A(items[0].dipVolltext.zeichen >= 200);
  console.log("PASS Anreicherung erhaelt die amtlichen Angaben");

  // 4 — Schalter: aus bedeutet keine Arbeit und keine Veraenderung.
  const ausItems = [{ id: "dip-2", url: URL_OK, title: "T", summary: "S" }];
  const weg2 = quellenweg();
  const aus = await V.anreichern(ausItems, { fetchUrl: weg2.fetchUrl, env: { HELMUT_DIP_VOLLTEXT: "off" } });
  A.equal(aus.angereichert, 0);
  A.equal(weg2.aufrufe.length, 0);
  A.equal(ausItems[0].summary, "S");
  console.log("PASS Schalter HELMUT_DIP_VOLLTEXT=off haelt den Weg geschlossen");

  // 5 — Fail-open: falscher Host, Fehlerstatus, kein PDF.
  for (const [name, opt] of [
    ["fremder Host", { finalUrl: "https://evil.example/x.pdf" }],
    ["Fehlerstatus", { status: 404 }],
    ["kein PDF", { bytes: Buffer.from("<html>kein pdf</html>") }]
  ]) {
    const ziel = [{ id: "dip-3", url: URL_OK, title: "T", summary: "S" }];
    const r = await V.anreichern(ziel, { fetchUrl: quellenweg(opt.bytes ?? pdf(DOKUMENT), opt).fetchUrl, env: {} });
    A.equal(r.angereichert, 0, name);
    A.equal(r.fehlgeschlagen, 1, name);
    A.equal(ziel[0].summary, "S", name);
    A.equal(ziel[0].dipVolltext, undefined, name);
  }
  console.log("PASS Fehler lassen das Dokument unveraendert (fail-open)");

  // 6 — Fremde URL wird gar nicht erst abgerufen.
  const fremd = [{ id: "dip-4", url: "https://www.bundestag.de/x.pdf", title: "T", summary: "S" }];
  const weg3 = quellenweg();
  const r6 = await V.anreichern(fremd, { fetchUrl: weg3.fetchUrl, env: {} });
  A.equal(r6.uebersprungen, 1);
  A.equal(weg3.aufrufe.length, 0);
  console.log("PASS Nicht gebundene Ziele werden nicht abgerufen");

  // 7 — Grosse amtliche PDFs (01.12.2026 belegt: 11 / 16,5 / 33,7 MB) werden
  //     angenommen, weil der Aufruf die enge Ausnahme ausdruecklich anfordert.
  A.equal(V.MAX_BYTES, 40 * 1024 * 1024);
  const gross = pdf(DOKUMENT, 12 * 1024 * 1024);
  A(gross.length > 8 * 1024 * 1024, `Testdatei zu klein: ${gross.length}`);
  const wegGross = quellenweg(gross);
  const r7 = await V.holeText(URL_OK, { fetchUrl: wegGross.fetchUrl });
  A.equal(r7.ok, true, JSON.stringify(r7));
  A.equal(wegGross.aufrufe[0].opts.amtsPdf, true);
  A.equal(wegGross.aufrufe[0].opts.maxBytes, V.MAX_BYTES);
  A.equal(wegGross.aufrufe[0].opts.allowedHost, "dserver.bundestag.de");
  const ueberGrenze = await V.holeText(URL_OK, { fetchUrl: quellenweg(gross).fetchUrl, grenzen: { maxBytes: 1024 } });
  A.equal(ueberGrenze.ok, false);
  A.equal(ueberGrenze.reason, "dip-volltext-antwortlimit");
  console.log("PASS Grosse amtliche PDFs bis 40 MB werden angenommen, darueber nicht");

  console.log("7/7 DIP-Volltext-Gruppen bestanden.");
})().catch((e) => { console.error(e.stack); process.exitCode = 1; });
