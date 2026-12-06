"use strict";

// Systemabnahme 2026-12-06: /api/release/public meldete dauerhaft ready:false,
// weil die Frische aus dem eingefrorenen Blob-Ring `crawlRuns` kam (letzter
// Eintrag 11.11., seit dem Warteschlangenmotor erreicht kein Cron mehr
// saveCrawlRun). Der Fix liest die relationale Motorquittung
// (`warteschlange-crawl`) und faellt nur bei deren Fehlen auf den Blob zurueck.
//
// Dieser Test belegt beide Ebenen: die Auswahlregel der Lesehilfe und das
// tatsaechliche HTTP-Signal des Endpunkts. Reine Synthetik, keine Production.

const assert = require("node:assert/strict");
const http = require("node:http");

const storage = require("../lib/helmut/storage");
const echterHelfer = storage.getLatestCrawlActivityAt;
assert.equal(typeof echterHelfer, "function", "getLatestCrawlActivityAt muss exportiert sein");

// Vor dem Laden von server.js patchen: server.js bindet die Funktionen beim
// require per Destrukturierung.
let motorZeit = null;
let motorAufrufe = 0;
storage.getStorageStatus = () => ({ backend: "supabase", supabaseConfigured: true });
storage.getLatestCrawlActivityAt = async () => { motorAufrufe++; return motorZeit; };

const handler = require("../server");
const server = http.createServer(handler);

let passed = 0;
let failed = 0;
async function check(name, run) {
  try { await run(); passed++; console.log(`PASS  ${name}`); }
  catch (error) { failed++; console.log(`FAIL  ${name}: ${error.message}`); }
}

function request(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port: server.address().port, path, timeout: 3000 }, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("timeout", () => req.destroy(new Error("HTTP Antwort bleibt aus")));
    req.on("error", reject);
  });
}

const stunden = (h) => new Date(Date.now() - h * 3600e3).toISOString();

(async () => {
  const still = console.error;
  console.error = () => {};
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await check("Frischer Motorlauf: ready ist true", async () => {
      motorZeit = stunden(0.5);
      const res = await request("/api/release/public");
      const body = JSON.parse(res.body);
      assert.equal(res.status, 200);
      assert.equal(body.ready, true);
      assert.equal(body.storage, true);
    });

    await check("Veralteter Motorlauf (72 h): ready ist false", async () => {
      motorZeit = stunden(72);
      const body = JSON.parse((await request("/api/release/public")).body);
      assert.equal(body.ready, false);
    });

    await check("Ohne Motorzeit: ready ist false (kein falsches Gruen)", async () => {
      motorZeit = null;
      const body = JSON.parse((await request("/api/release/public")).body);
      assert.equal(body.ready, false);
    });

    await check("Endpunkt fragt die aktuelle Quelle bei jedem Aufruf", async () => {
      motorAufrufe = 0;
      motorZeit = stunden(1);
      await request("/api/release/public");
      assert.equal(motorAufrufe, 1);
    });

    await check("Lesehilfe: relationale Motorzeit gewinnt gegen alten Blob", async () => {
      const ts = await echterHelfer({
        leseMotor: async () => "2026-12-06T21:00:00Z",
        leseBlob: async () => ({ createdAt: "2026-11-11T21:45:49Z" })
      });
      assert.equal(ts, "2026-12-06T21:00:00Z");
    });

    await check("Lesehilfe: Motorfehler faellt auf den Blob zurueck", async () => {
      const ts = await echterHelfer({
        leseMotor: async () => { throw new Error("relational nicht erreichbar"); },
        leseBlob: async () => ({ createdAt: "2026-11-11T21:45:49Z" })
      });
      assert.equal(ts, "2026-11-11T21:45:49Z");
    });

    await check("Lesehilfe: leerer Motor faellt auf checkedAt vor createdAt zurueck", async () => {
      const ts = await echterHelfer({
        leseMotor: async () => null,
        leseBlob: async () => ({ checkedAt: "2026-11-12T01:00:00Z", createdAt: "2026-11-11T21:45:49Z" })
      });
      assert.equal(ts, "2026-11-12T01:00:00Z");
    });

    await check("Lesehilfe: ohne jede Quelle null statt erfundenem Zeitpunkt", async () => {
      const ts = await echterHelfer({ leseMotor: async () => null, leseBlob: async () => null });
      assert.equal(ts, null);
    });
  } finally {
    console.error = still;
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
  if (failed) process.exit(1);
})().catch((error) => {
  console.error("Testlauf abgebrochen:", error.message);
  process.exit(1);
});
