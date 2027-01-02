"use strict";

// Abrufgrenzen, offline mit injizierter Uhr: Retry-After, Parallelität und Mindestabstand, Gedächtnis geteilter Pressesuchen
// samt Schaltern, Lauf-Klassifikation und Zähler. Bis zum 02.01.2027 hieß die Suite google-news-hardening-test.js.
// Der Crawlerweg steht in incident-crawl-amplifikation-test.js und quellen-diw-wochenbericht-test.js.

const fs = require("fs");
const path = require("path");
const { parseRetryAfterMs, createAbrufgrenze, sharedPathDedupEnabled, sharedPathWindowMs, sharedFetchLedger,
  resetSharedFetchLedger } = require("../lib/helmut/quellen-abrufgrenze");
const { classifyCrawlRunState, buildProviderBreakdown, summarizeErrorCodes, RUN_STATES } = require("../lib/helmut/crawl-run-state");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

(async () => {
  // ── Schalter des Gedächtnisses ─────────────────────────────────────────────
  check("Gedächtnis ohne Angabe an, off/0/false/aus schaltet aus", sharedPathDedupEnabled({})
    && ["off", "0", "false", "aus"].every(v => sharedPathDedupEnabled({ HELMUT_SHARED_PATH_DEDUP: v }) === false
      && sharedFetchLedger({ HELMUT_SHARED_PATH_DEDUP: v }) === null));
  check("Fenster: Standard 15 Minuten, ungültige Werte fallen darauf zurück, gültige greifen",
    [undefined, "", "kaputt", "-3", "0"].every(v => sharedPathWindowMs({ HELMUT_SHARED_PATH_WINDOW_MS: v }) === 900000)
    && sharedPathWindowMs({ HELMUT_SHARED_PATH_WINDOW_MS: "60000" }) === 60000);
  resetSharedFetchLedger();
  const gedaechtnis = sharedFetchLedger({});
  check("Das Gedächtnis gilt prozessweit, ein anderes Fenster legt ein neues an", sharedFetchLedger({}) === gedaechtnis
    && sharedFetchLedger({ HELMUT_SHARED_PATH_WINDOW_MS: "60000" }) !== gedaechtnis);
  resetSharedFetchLedger();
  // Gegenprobe zur Falle „Alt-Schalter": Die früheren Google-Variablen ändern nichts, auch nicht mit unbrauchbaren Werten.
  const alt = { HELMUT_GOOGLE_HARDENING: "off", HELMUT_GOOGLE_CONCURRENCY: "kaputt", HELMUT_GOOGLE_MIN_SPACING_MS: "-1", HELMUT_GOOGLE_COOLDOWN_MS: "x" };
  check("Alte Google-Schalter schalten das Gedächtnis nicht ab", sharedFetchLedger(alt) !== null && sharedPathWindowMs(alt) === 900000);
  resetSharedFetchLedger();

  // ── Retry-After-Parsing ────────────────────────────────────────────────────
  check("Retry-After Sekunden", parseRetryAfterMs("7") === 7000);
  const now = Date.UTC(2026, 6, 17, 12, 0, 0);
  check("Retry-After HTTP-Datum", parseRetryAfterMs(new Date(now + 5000).toUTCString(), now) === 5000);
  check("Retry-After Vergangenheit -> 0", parseRetryAfterMs(new Date(now - 5000).toUTCString(), now) === 0);
  check("Retry-After leer/Müll -> null", parseRetryAfterMs("") === null && parseRetryAfterMs("bald") === null);

  // ── Parallelitätsgrenze + Mindestabstand ───────────────────────────────────
  const gate = createAbrufgrenze({ concurrency: 2 });
  let active = 0, maxActive = 0;
  await Promise.all(Array.from({ length: 8 }, () => gate.schedule(async () => {
    active += 1; maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
  })));
  check("Parallelität nie über der Grenze (2)", maxActive === 2, `maxActive=${maxActive}`);

  // Künstliche Uhr: Die Wartefunktion stellt sie vor.
  let uhr = 0;
  const sleep = async ms => { uhr += ms; };
  const starts = [];
  const abstand = createAbrufgrenze({ concurrency: 4, minSpacingMs: 25 }, { now: () => uhr, sleep });
  await Promise.all(Array.from({ length: 4 }, () => abstand.schedule(async () => { starts.push(uhr); })));
  check("Mindestabstand zwischen den Starts", starts.join() === "0,25,50,75", starts.join());

  uhr = 0;
  const ab = [];
  const nachEnde = createAbrufgrenze({ concurrency: 1, minSpacingMs: 20000, spacingAfterEnd: true }, { now: () => uhr });
  const abruf = dauer => nachEnde.schedule(async () => { ab.push(uhr); uhr += dauer; }, { sleep });
  await Promise.all([abruf(3000), abruf(500), abruf(0)]);
  check("Mit spacingAfterEnd zählt der Abstand ab dem Ende des vorigen Abrufs", ab.join() === "0,23000,43500", ab.join());

  uhr = 0;
  const gestoert = createAbrufgrenze({ concurrency: 1, minSpacingMs: 20000, spacingAfterEnd: true }, { now: () => uhr });
  await gestoert.schedule(async () => { uhr += 1000; throw new Error("abruf"); }, { sleep }).catch(() => {});
  let start = null;
  const abgebrochen = await gestoert.schedule(async () => "nie", { sleep: async () => { throw new Error("frist"); } }).catch(e => e.message);
  await gestoert.schedule(async () => { start = uhr; }, { sleep });
  check("Ein Fehler hält den Abstand ein, ein abgebrochenes Warten ruft nicht ab und blockiert den nächsten nicht",
    abgebrochen === "frist" && start >= 21000, `${abgebrochen} ${start}`);

  // ── Lauf-Klassifikation (8 Zustände) ──────────────────────────────────────
  // `aggregator-gedrosselt` und `cooldownActive` kommen nur noch aus gespeicherten Läufen, die rolling-health.js neu einstuft.
  check("Zustandskatalog vollständig (8)", RUN_STATES.length === 8);
  check("gesund (<=10% Fehler)", classifyCrawlRunState({ checkedSources: 145, successfulSources: 140, failedSources: 5 }) === "gesund");
  check("teilweise-degradiert (>10%, <=50%)", classifyCrawlRunState({ checkedSources: 100, successfulSources: 70, failedSources: 30 }) === "teilweise-degradiert");
  check("stark-degradiert (>50%) — der B1-Lauf (129/145)", classifyCrawlRunState({ checkedSources: 145, successfulSources: 16, failedSources: 129 }) === "stark-degradiert");
  check("fehlgeschlagen (0 erfolgreiche)", classifyCrawlRunState({ checkedSources: 145, successfulSources: 0, failedSources: 145 }) === "fehlgeschlagen");
  check("fehlgeschlagen (Absturz)", classifyCrawlRunState({ crashed: true }) === "fehlgeschlagen");
  check("cooldown-reduziert (gesunder gespeicherter Lauf im Cooldown)", classifyCrawlRunState({ checkedSources: 145, successfulSources: 140, failedSources: 5, cooldownActive: true }) === "cooldown-reduziert");
  check("stark-degradiert schlägt cooldown-reduziert", classifyCrawlRunState({ checkedSources: 100, successfulSources: 30, failedSources: 70, cooldownActive: true }) === "stark-degradiert");
  check("lock-uebersprungen", classifyCrawlRunState({ lockSkipped: true }) === "lock-uebersprungen");
  check("unbekannt bei fehlenden Zählern", classifyCrawlRunState({}) === "unbekannt");
  check("übersprungene Quellen verzerren die Quote nicht",
    classifyCrawlRunState({ checkedSources: 145, successfulSources: 3, failedSources: 0, skippedSources: 142 }) === "cooldown-reduziert");

  // ── Zähler + Fehlercode-Summen ─────────────────────────────────────────────
  const results = [
    { sourceId: "a", ok: false, error: "HTTP 429 for https://www.beispiel.invalid/x", retryCount: 2 },
    { sourceId: "b", ok: false, error: "Timeout for https://www.beispiel.invalid/y", retryCount: 0 },
    { sourceId: "c", ok: true, status: "skipped-shared", retryCount: 0 },
    { sourceId: "d", ok: true, retryCount: 0 }
  ];
  const { direct } = buildProviderBreakdown(results);
  check("Zähler je Lauf: geprüft, erfolgreich, fehlgeschlagen, übersprungen, Wiederholungen",
    direct.checked === 4 && direct.ok === 1 && direct.failed === 2 && direct.http429 === 1 && direct.timeout === 1
    && direct.skipped === 1 && direct.retries === 2, JSON.stringify(direct));
  const codes = summarizeErrorCodes(results);
  check("Fehlercode-Summen inhaltsfrei klassifiziert", codes["http-429"] === 1 && codes.timeout === 1 && !JSON.stringify(codes).includes("beispiel.invalid"));

  check("Das frühere Google-Modul gibt es nicht mehr", !fs.existsSync(path.join(__dirname, "..", "lib", "helmut", "google-news-hardening.js")));

  console.log(`\n${passed}/${passed + failed} Assertions zu den Abrufgrenzen erfolgreich.`);
  if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exit(1); }
})().catch((err) => { console.error("Suite-Fehler:", err); process.exit(1); });
