"use strict";
// Antwortgroessen-Grenze des Quellenabrufs — ausschliesslich synthetische
// HTTP-Streams (kein Server, kein Netz, kein externer Zugriff).
//
// Belegt die enge Ausnahme vom 01.12.2026 fuer amtliche Drucksachen-PDFs
// (seit 03.12.2026 auch Plenarprotokolle /btp/):
//   1. Ohne eigenes Flag gilt unveraendert die allgemeine Antwortgrenze (10 MB).
//   2. Mit Flag + gebundenem Host + Pfad /btd/ oder /btp/ werden 12 MB angenommen.
//   3. Ein anderer Pfad bleibt gesperrt.
//   4. Ein fremder Host bleibt gesperrt.
const assert = require("assert/strict");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const http = require("http"), https = require("https");
const crawler = require("../lib/helmut/crawler");

const MB = 1024 * 1024;
const PDF = Buffer.alloc(12 * MB, 0x41); // synthetisch, 12 MB
const ZIEL = "https://dserver.bundestag.de/btd/21/073/2107376.pdf";
const AMTS = { allowedHost: "dserver.bundestag.de", binary: true, amtsPdf: true, maxBytes: 40 * MB };

async function mitAntwort(payload, run) {
  const originals = [http.get, http.request, https.get, https.request];
  function request(...args) {
    const callback = args.at(-1);
    const req = new EventEmitter();
    req.write = () => {}; req.end = () => {};
    req.destroy = error => {
      if (req.destroyed) return;
      req.destroyed = true;
      queueMicrotask(() => { if (error) req.emit("error", error); req.response?.destroy(error); req.emit("close"); });
    };
    queueMicrotask(() => {
      const res = new PassThrough();
      res.statusCode = 200;
      res.headers = { "content-type": "application/pdf" };
      res.on("error", () => {});
      req.response = res;
      callback(res);
      res.complete = true;
      res.write(payload);
      if (!res.destroyed) res.end();
    });
    return req;
  }
  http.get = http.request = https.get = https.request = request;
  try { return await run(); }
  finally { [http.get, http.request, https.get, https.request] = originals; }
}

let tests = 0;

(async () => {
  // 1 — Ohne Ausnahme bleibt die allgemeine Grenze bestehen.
  await assert.rejects(
    () => mitAntwort(PDF, () => crawler.fetchUrl(ZIEL, 0,
      { allowedHost: "dserver.bundestag.de", binary: true, maxBytes: 40 * MB })),
    /Response too large/);
  tests += 1;
  console.log("PASS Ohne Flag gilt weiter die allgemeine Antwortgrenze");

  // 2 — Mit Flag, Host und Pfad: 12 MB werden angenommen.
  const ok = await mitAntwort(PDF, () => crawler.fetchUrl(ZIEL, 0, AMTS));
  assert.equal(ok.status, 200);
  assert.equal(ok.finalUrl, ZIEL);
  assert.equal(Buffer.isBuffer(ok.bytes), true);
  assert.equal(ok.bytes.length, PDF.length);
  tests += 1;
  console.log("PASS Amtliches PDF ueber der allgemeinen Grenze wird angenommen");

  // 3 — Plenarprotokolle (/btp/) erhalten seit 03.12.2026 dieselbe Ausnahme.
  const protokoll = await mitAntwort(PDF, () => crawler.fetchUrl("https://dserver.bundestag.de/btp/21/21001.pdf", 0, AMTS));
  assert.equal(protokoll.status, 200);
  tests += 1;
  console.log("PASS Plenarprotokoll ueber der allgemeinen Grenze wird angenommen");

  // 3c — Bundesrat-Drucksachen (/brd/) erhalten seit 03.12.2026 dieselbe Ausnahme.
  const brd = await mitAntwort(PDF, () => crawler.fetchUrl("https://dserver.bundestag.de/brd/2026/0399-26.pdf", 0, AMTS));
  assert.equal(brd.status, 200);
  tests += 1;
  console.log("PASS Bundesrat-Drucksache ueber der allgemeinen Grenze wird angenommen");

  // 3d — Sitzungsunterlagen der Bundestagswebsite sind nur für den privaten Gebrauch
  // freigegeben. Seit 30.12.2026 bleiben sie bis zu einer Zustimmung gesperrt.
  const protokollUrl = "https://www.bundestag.de/resource/blob/1239468/Beschluss-und-Verlaufsprotokoll-der-15-Sitzung-am-17-12-2025.pdf";
  await assert.rejects(() => mitAntwort(PDF, () => crawler.fetchUrl(protokollUrl, 0,
    { allowedHost: "bundestag.de", binary: true, amtsPdf: true, maxBytes: 40 * MB })), /quellenrechte-gesperrt/);
  tests += 1;
  console.log("PASS Sitzungsunterlage der Bundestagswebsite bleibt ohne Zustimmung gesperrt");

  // 3e — Anderer Pfad auf demselben Host bleibt gesperrt.
  await assert.rejects(
    () => mitAntwort(PDF, () => crawler.fetchUrl("https://www.bundestag.de/resource/blob/1239468/Protokoll.txt", 0,
      { allowedHost: "bundestag.de", binary: true, amtsPdf: true, maxBytes: 40 * MB })),
    /quellenrechte-gesperrt/);
  tests += 1;
  console.log("PASS Anderer resource-Pfad bleibt gesperrt");

  // 3b — Anderer Pfad: keine Ausnahme.
  await assert.rejects(
    () => mitAntwort(PDF, () => crawler.fetchUrl("https://dserver.bundestag.de/bta/21/21001.pdf", 0, AMTS)),
    /Response too large/);
  tests += 1;
  console.log("PASS Anderer Pfad bleibt gesperrt");

  // 4 — Fremder Host, aber bindungskonform: die Deckel-Bedingung selbst greift.
  await assert.rejects(
    () => mitAntwort(PDF, () => crawler.fetchUrl("https://evil.example/btd/21/073/2107376.pdf", 0,
      { ...AMTS, allowedHost: "evil.example" })),
    /Response too large/);
  tests += 1;
  console.log("PASS Fremder Host bleibt bei der allgemeinen Grenze");

  // 5 — Verletzte Hostbindung: der Abruf wird schon vorher abgewiesen.
  await assert.rejects(
    () => mitAntwort(PDF, () => crawler.fetchUrl(ZIEL, 0, { ...AMTS, allowedHost: "evil.example" })),
    /quellenkontext-hostwechsel/);
  tests += 1;
  console.log("PASS Verletzte Hostbindung wird abgewiesen");

  // 6 — Nicht-binaerer Abruf: die Ausnahme gilt nur fuer PDF-Bytes.
  await assert.rejects(
    () => mitAntwort(PDF, () => crawler.fetchUrl(ZIEL, 0, { ...AMTS, binary: false })),
    /Response too large/);
  tests += 1;
  console.log("PASS Nicht-binaere Abrufe bleiben gesperrt");

  // 7 — Harte Obergrenze: ohne eigenes maxBytes endet die Ausnahme bei 40 MB.
  const zuGross = Buffer.alloc(41 * MB, 0x41);
  await assert.rejects(
    () => mitAntwort(zuGross, () => crawler.fetchUrl(ZIEL, 0,
      { allowedHost: "dserver.bundestag.de", binary: true, amtsPdf: true })),
    /Response too large/);
  tests += 1;
  console.log("PASS Auch die Ausnahme endet bei 40 MB");

  console.log(`${tests} Gruppen zur Antwortgrenze bestanden.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
