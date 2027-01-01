"use strict";

// Ab Node 26 handelt das eingebaute fetch HTTP/2 aus (undici 8), Node 22 spricht HTTP/1.1.
// Geht die Antwort auf die Laufquittung unterwegs verloren, muss Helmut in beiden Fällen
// denselben Weg nehmen: einmal nachlesen und die identische Quittung bestätigen.
// Echter lokaler TLS-Server mit beiden Protokollen. Keine Supabase-Verbindung.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http2 = require("node:http2");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { spawnSync } = require("node:child_process");

if (!process.env.HELMUT_HTTP2_TEST_VERZEICHNIS) {
  // Node liest zusätzliche Zertifizierungsstellen nur beim Prozessstart.
  const verzeichnis = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-http2-"));
  try {
    const { caPfad } = require("./fixtures/z3-plattform").erzeugeZertifikat(verzeichnis);
    const kind = spawnSync(process.execPath, [__filename], { stdio: "inherit", timeout: 60000,
      env: { ...process.env, NODE_EXTRA_CA_CERTS: caPfad, HELMUT_HTTP2_TEST_VERZEICHNIS: verzeichnis } });
    process.exitCode = kind.status ?? 1;
  } finally { fs.rmSync(verzeichnis, { recursive: true, force: true }); }
} else {
  pruefe().catch(error => { console.error(error); process.exitCode = 1; });
}

async function pruefe() {
  const verzeichnis = process.env.HELMUT_HTTP2_TEST_VERZEICHNIS;
  const storage = require("../lib/helmut/storage");
  const { bindeSupabaseTransport } = require("../lib/helmut/storage-transport");
  const { archivlesefehler } = require("../lib/helmut/quellen-planungsrest");
  const erwartetesProtokoll = Number(process.versions.node.split(".")[0]) >= 26 ? "2.0" : "1.1";

  let fall, verbindung, protokoll, anfragen;
  // Unter HTTP/1.1 kennt das Protokoll keinen Stream; dort endet die Verbindung selbst.
  const faelle = {
    "Verbindung geschlossen": req => (req.stream ? req.stream.session : req.socket).destroy(),
    "Verbindung zurückgesetzt": () => verbindung.resetAndDestroy(),
    "Stream mit Serverfehler beendet": req => req.stream ? req.stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR) : req.socket.destroy(),
    "Stream abgebrochen": req => req.stream ? req.stream.close(http2.constants.NGHTTP2_CANCEL) : req.socket.destroy(),
    "Stream ohne Antwort beendet": req => req.stream ? req.stream.close() : req.socket.end(),
    "Sitzung mit Fehler beendet": req => req.stream ? req.stream.session.goaway(http2.constants.NGHTTP2_INTERNAL_ERROR, 0) : req.socket.destroy()
  };
  const server = http2.createSecureServer({ allowHTTP1: true,
    cert: fs.readFileSync(path.join(verzeichnis, "server.pem")),
    key: fs.readFileSync(path.join(verzeichnis, "server.key")) }, (req, res) => {
    protokoll = req.httpVersion;
    anfragen += 1;
    if (fall) { fall(req); return; }
    res.setHeader("Content-Type", "application/json");
    res.end("[1]");
  });
  server.on("connection", socket => { verbindung = socket; socket.on("error", () => {}); });
  server.on("sessionError", () => {});
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const basis = `https://127.0.0.1:${server.address().port}`;
  const still = { beginne() {}, antwort() {}, bindeTimeout() {} };
  const { performSupabaseFetch } = bindeSupabaseTransport({ briefingLeseDiagnose: still });
  const sende = methode => performSupabaseFetch("/rest/v1/process_runs", {},
    { method: methode, timeoutMs: 5000, ...(methode === "POST" ? { body: "{}" } : {}) }, basis);

  try {
    anfragen = 0;
    assert.deepEqual(await sende("GET"), [1]);
    assert.equal(protokoll, erwartetesProtokoll, "ausgehandeltes Protokoll");
    console.log(`PASS  Abruf über HTTP/${protokoll} mit Node ${process.version}`);

    for (const [name, wirkung] of Object.entries(faelle)) {
      fall = wirkung;
      anfragen = 0;
      const lesefehler = await sende("GET").then(() => null, error => error);
      assert.equal(archivlesefehler(lesefehler), true,
        `${name}: Lesefehler ${lesefehler?.cause?.code} ${lesefehler?.cause?.message}`);

      anfragen = 0;
      let gespeichert, nachgelesen = 0;
      const zeit = "2027-01-01T08:00:00.000Z";
      const ergebnis = await storage.schreibeWarteschlangenLaufquittung({
        runId: "http2-" + anfragen, process: "warteschlange-crawl", status: "success", mode: "warteschlange",
        location: "lokal", commit: "a".repeat(40), startedAt: zeit, finishedAt: zeit, createdAt: zeit, durationMs: 0
      }, { bereit: true,
        insertRelational: async zeile => { gespeichert = zeile; await sende("POST"); },
        leseRelational: async () => { nachgelesen += 1; return [gespeichert]; } });
      assert.equal(ergebnis.ok, true, `${name}: ${JSON.stringify(ergebnis.abgleich)} ${ergebnis.grund}`);
      assert.equal(ergebnis.abgleich.grund, "exakte-endquittung", name);
      assert.equal(ergebnis.schreibfehler.fehlerklasse, "connection", `${name}: benannte Fehlerklasse`);
      assert.equal(nachgelesen, 1, `${name}: genau eine Nachlese`);
      assert.equal(anfragen, 1, `${name}: kein zweiter Schreibversuch`);
      console.log(`PASS  ${name}: Quittung nachgelesen statt verloren`);
    }
  } finally {
    server.close();
    verbindung?.destroy();
  }
  process.exit();
}
