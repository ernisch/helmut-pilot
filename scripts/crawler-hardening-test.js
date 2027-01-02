"use strict";

// Crawler am ECHTEN crawlAllSources/crawlSource-Pfad gegen einen lokalen Server (kein
// externes Netz; der Netz-Guard der Offline-Suite erlaubt localhost):
//   1. Gedrosselte Quellen (429) stören andere nicht, der Abruf wiederholt nichts selbst
//   2. Timeout: klassifiziert, andere Quellen laufen weiter
//   3. Ein leerer Feed ist kein Fehler
//   4. Queue-Wiederholung, 304, Feedformate und unbrauchbare Ersatzseiten
// Bis zum 02.01.2027 prüfte die Suite auch Retry, Schutzschalter und Cooldown des
// Google-Abrufs. Beides ist mit Abbauplan Schritt D entfallen.

process.env.CRAWLER_TIMEOUT_MS = "400"; // vor dem require lesen (Modul-Konstante)

const http = require("http");
const assert = require("node:assert/strict");
const { crawlAllSources } = require("../lib/helmut/crawler");
const { createSharedFetchLedger } = require("../lib/helmut/quellen-abrufgrenze");
const P = require("../lib/helmut/scalable-pipeline");
const { classifyCrawlError } = require("../lib/helmut/source-telemetry");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

const RSS = (title) => `<?xml version="1.0"?><rss><channel><item><title>${title}</title><link>http://127.0.0.1:1/artikel/${encodeURIComponent(title)}</link><pubDate>Thu, 16 Jul 2026 10:00:00 GMT</pubDate><description>Testinhalt</description></item></channel></rss>`;

const hits = new Map();

const server = http.createServer((req, res) => {
  const url = req.url || "";
  hits.set(url, (hits.get(url) || 0) + 1);
  if (url === "/feed-304") { res.writeHead(304); res.end(); return; }
  if (url.startsWith("/feed-contract/")) {
    const mode = url.split("/").pop();
    const bodies = {
      empty: '<rss><channel></channel></rss>', atom: '<feed xmlns="http://www.w3.org/2005/Atom"></feed>',
      rdf: '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><channel/></rdf:RDF>',
      challenge: '<html><head><title>Check your browser</title></head><body>Javascript required</body></html>',
      truncated: '<rss><channel><item><title>Unvollstaendig</title></item>',
      doctype: '<!DOCTYPE rss><rss><channel><item><title>Original</title><link>https://example.org/1</link></item></channel></rss>',
      atomitem: '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Amtliche Meldung</title><link href="https://example.org/original"/><published>2026-11-15T10:00:00Z</published></entry></feed>'
    };
    res.writeHead(mode === "missing" ? 404 : mode === "challenge" ? 202 : 200);
    res.end(bodies[mode] || "not found"); return;
  }
  if (url.startsWith("/homepage")) {
    res.writeHead(200); res.end(`<html><head><title>${url.endsWith("alias") ? "Bundesministerium fuer Arbeit und Soziales" : "Startseite"}</title></head><body></body></html>`); return;
  }
  const mode = new URL(url, "http://x").searchParams.get("mode");
  if (mode === "flaky" && hits.get(url) === 1) { res.writeHead(503); res.end("temporarily unavailable"); return; }
  if (mode === "429") { res.writeHead(429, { "Retry-After": "0" }); res.end("rate limited"); return; }
  if (mode === "hang") return; // nie antworten -> Crawler-Timeout
  if (mode === "empty") {
    res.writeHead(200, { "Content-Type": "application/xml" });
    res.end('<?xml version="1.0"?><rss><channel></channel></rss>');
    return;
  }
  res.writeHead(200, { "Content-Type": "application/xml" });
  res.end(RSS("Direkter amtlicher Weg"));
});

// Eine Quelle, deren einzige Adresse ihr Feed ist.
function feedSource(id, mode = "ok") {
  const url = `http://127.0.0.1:${server.address().port}/feed/${id}?mode=${mode}`;
  return { id, name: id, type: "media", active: true, crawlMethod: "rss", url, rssUrl: url };
}
function directSource(id) {
  return { id, name: id, type: "ministry", active: true, crawlMethod: "rss",
    url: `http://127.0.0.1:${server.address().port}/amtlich/${id}`,
    rssUrl: `http://127.0.0.1:${server.address().port}/amtlich/${id}.xml` };
}

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  // ── 1: Drosselung einer Quelle stört die anderen nicht ────────────────────
  {
    const sources = [
      ...Array.from({ length: 6 }, (_, i) => feedSource(`g429-${i}`, "429")),
      directSource("bmas"), directSource("bundestag")
    ];
    const crawl = await crawlAllSources(sources);
    const direct = crawl.results.filter((r) => ["bmas", "bundestag"].includes(r.sourceId));
    const gedrosselt = crawl.results.filter((r) => r.sourceId.startsWith("g429"));
    check("andere Quellen erfolgreich TROTZ sechs gedrosselter Feeds", direct.every((r) => r.ok && r.itemCount === 1));
    check("gedrosselte Feeds sauber als Fehler klassifiziert (http-429)",
      gedrosselt.every((r) => !r.ok && classifyCrawlError(r.error) === "http-429"));
    check("Der Abruf wiederholt nichts selbst (das macht die Warteschlange)", gedrosselt.every((r) => r.retryCount === 0));
    check("Zähler: successful=2, failed=6, keine Skips",
      crawl.successfulSources === 2 && crawl.failedSources === 6 && crawl.skippedSources === 0 && crawl.retriesTotal === 0);
  }

  // ── 2: Timeout klassifiziert ──────────────────────────────────────────────
  {
    const crawl = await crawlAllSources([feedSource("g-hang", "hang"), directSource("drv")]);
    const hang = crawl.results.find((r) => r.sourceId === "g-hang");
    check("Timeout: klassifiziert als timeout", !hang.ok && classifyCrawlError(hang.error) === "timeout");
    check("Timeout blockiert die andere Quelle nicht", crawl.results.find((r) => r.sourceId === "drv").ok === true);
  }

  // ── 3: Legitim leerer Feed ist KEIN Fehler (ruhiger Nachrichtentag) ───────
  {
    const crawl = await crawlAllSources([feedSource("g-empty", "empty"), directSource("bpa")]);
    const empty = crawl.results.find((r) => r.sourceId === "g-empty");
    check("leerer Feed -> ok/'empty', kein Fehler, kein Degradations-Signal",
      empty.ok === true && empty.status === "empty" && crawl.failedSources === 0 && crawl.successfulSources === 2);
  }

  // Derselbe echte Queue-Handler muss nach Abruf-/Persistenzfehler erneut arbeiten.
  // Keine bezahlte Verarbeitung: ausschliesslich lokaler HTTP-Server + injizierte Ablage.
  for (const mode of ["flaky", "persist"]) {
    const source = { ...feedSource(`queue-${mode}`, mode), url: `http://127.0.0.1:${server.address().port}/homepage` }, ledger = createSharedFetchLedger();
    let persistCalls = 0;
    const deps = P.workerDeps({ env: {}, sharedLedger: () => ledger, crawlAllSources,
      persistRohdokumente: async () => {
        persistCalls++;
        return mode === "persist" && persistCalls === 1 ? { ok: false, grund: "unknown" }
          : { ok: true, neuIds: [], vorhandene: 1 };
      }, sourceTelemetryEnabled: () => false });
    const run = () => P.HANDLER.source_fetch({ id: `job-${mode}`, payload: { quelle: source } }, deps,
      // Native Standardlease:60s Auftragsbudget. Die10s des alten Fixtures
      // reichen nicht fuer die neue bestaetigte Netz-/Abschlussreserve.
      { auftragsDeadlineMs: Date.now() + 60000 });
    await assert.rejects(run(), mode === "flaky" ? /503/ : /persistenz-fehlgeschlagen/);
    assert.equal((await run()).ok, true);
    const path = new URL(source.rssUrl).pathname + new URL(source.rssUrl).search;
    check(`Queue ${mode}: echter zweiter Abruf und bestaetigte Ablage statt skipped-shared`,
      hits.get(path) === 2 && persistCalls === (mode === "flaky" ? 1 : 2));
    assert.equal(ledger.size(), 0, "Queue benutzt ausschliesslich ihre native Auftragsdeduplizierung");
  }

  {
    const url = `http://127.0.0.1:${server.address().port}/feed-304`;
    const source = { ...directSource("unangefordertes-304"), url, rssUrl: url };
    const { results: [r] } = await crawlAllSources([source]);
    check("Unangefordertes 304 derselben URL bleibt Fehler ohne redundanten HTML-Abruf",
      hits.get("/feed-304") === 1 && !r.ok && r.status === "error" && r.itemCount === 0 && /304/.test(r.error));
  }
  for (const mode of ["empty", "atom", "rdf", "atomitem", "doctype", "missing", "challenge", "truncated"]) {
    const source = { ...directSource(`contract-${mode}`), url: `http://127.0.0.1:${server.address().port}/homepage`,
      rssUrl: `http://127.0.0.1:${server.address().port}/feed-contract/${mode}` };
    const { results: [r] } = await crawlAllSources([source]);
    if (["missing", "challenge", "truncated"].includes(mode)) {
      check(`${mode}: unbrauchbarer Ersatz verschluckt den RSS-Fehler nicht`, !r.ok && r.status === "error");
      check(`${mode}: Fehler bleibt gezielt klassifizierbar`, classifyCrawlError(r.error) === (mode === "missing" ? "http-4xx" : "parse"));
    } else {
      check(`${mode}: legitimer RSS-/Atom-Inhalt bleibt erfolgreich`, r.ok && r.itemCount === (["atomitem", "doctype"].includes(mode) ? 1 : 0));
    }
  }
  const aliasSource = { ...directSource("BMAS"), name: "BMAS", url: `http://127.0.0.1:${server.address().port}/homepage/alias`,
    rssUrl: `http://127.0.0.1:${server.address().port}/feed-contract/missing` };
  const alias = (await crawlAllSources([aliasSource])).results[0];
  check("Anderer Homepagetitel ohne Artikeldatum ersetzt den defekten RSS nicht", !alias.ok && alias.itemCount === 0);

  server.close();
  console.log(`\n${passed}/${passed + failed} Crawler-Härtung-Assertions erfolgreich.`);
  if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exit(1); }
})().catch((err) => { console.error("Suite-Fehler:", err); server.close(); process.exit(1); });
