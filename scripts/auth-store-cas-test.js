"use strict";

// Echter Konto- und Speicherpfad. Nur der Transport ist ein deterministischer
// PostgREST Ersatz mit bedingten Updates und einem Primarschluessel.
process.env.HELMUT_STORAGE_BACKEND = "supabase";
process.env.SUPABASE_URL = "https://example.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-test-key";
const assert = require("node:assert/strict");
const storage = require("../lib/helmut/storage");
const accounts = require("../lib/helmut/accounts");
const originalFetch = globalThis.fetch;
let blob;
let calls;
let conflictOnce;
let conflictSequence;
let loseReply;
let malformedRead;
let passed = 0;
let failed = 0;

function response(status, payload) {
  const text = payload === undefined ? "" : JSON.stringify(payload);
  return { ok: status < 400, status, statusText: "Testantwort", text: async () => text };
}
globalThis.fetch = async (url, options = {}) => {
  const u = new URL(url);
  assert.equal(u.hostname, "example.invalid");
  assert.equal(u.pathname, "/rest/v1/helmut_store");
  const method = options.method || "GET";
  calls.push({ method, url: u, options });
  if (method === "GET") return response(200, malformedRead ? null : blob ? [require("./fixtures/store-json-selection")("main-auth", blob, url)] : []);
  const value = JSON.parse(options.body);
  const prefer = String(options.headers.Prefer || "");
  if (method === "PATCH") {
    assert.equal(u.searchParams.get("id"), "eq.main-auth");
    if (conflictOnce || conflictSequence > 0) {
      conflictOnce = false;
      conflictSequence = Math.max(0, conflictSequence - 1);
      blob = { ...blob, _authStoreRevision: require("node:crypto").randomUUID(), systemErrors: [{ id: "peer" }] };
    }
    const expected = u.searchParams.get("data->>_authStoreRevision");
    const current = blob?._authStoreRevision;
    if (!blob || (current == null ? expected !== "is.null" : expected !== `eq.${current}`)) return response(200, []);
  } else {
    assert.equal(method, "POST");
    assert.equal(value.id, "main-auth");
    if (blob && !prefer.includes("resolution=merge-duplicates")) return response(409, { message: "duplicate key" });
  }
  blob = value.data;
  if (loseReply) { loseReply = false; throw new Error("simulierter Antwortverlust nach Schreiben"); }
  return prefer.includes("return=representation") ? response(200, [{ id: "main-auth" }]) : response(204);
};

function user(i, extra = {}) {
  return { email: `local-${i}@registrierung.invalid`, name: `Lokales Testmandat ${i}`,
    politicianId: `local-${i}`, role: "abgeordneter", active: false, ...extra };
}
async function check(name, run) {
  const only = process.argv.find(arg => arg.startsWith("--only="))?.slice(7);
  if (only && !name.includes(only)) return;
  blob = { users: [], adminSettings: { existing: "preserve" } };
  calls = []; conflictOnce = false; conflictSequence = 0; loseReply = false; malformedRead = false;
  try { await run(); passed += 1; console.log(`PASS  ${name}`); }
  catch (error) { failed += 1; console.error(`FAIL  ${name}: ${error.message}`); }
}
(async () => {
  try {
    await check("Lesestoerung: bestaetigte Modellnutzung uebersteht zwei transiente Auth-GET-Fehler ohne Doppelbuchung", async () => {
      const transport = globalThis.fetch;
      let reads = 0;
      globalThis.fetch = async (url, options = {}) => {
        if ((!options.method || options.method === "GET") && ++reads <= 2)
          return response(reads === 1 ? 520 : 521, { message: "temporarily unavailable" });
        return transport(url, options);
      };
      try {
        const receipt = await storage.recordLlmUsage({ model: "gpt-5-mini", callType: "understanding",
          runId: "offline-nutzung", success: true, usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 } },
        { relationalAktiv: false });
        assert.equal(receipt?._ablage.blob, true);
        assert.equal(reads, 3);
        assert.equal(blob.llmUsage.length, 1);
        assert.equal(blob.llmUsage[0].id, receipt.id);
        assert.equal(calls.filter(c => c.method !== "GET").length, 1);
      } finally { globalThis.fetch = transport; }
    });
    await check("Lesestoerung: dauerhafter 521 bleibt unbekannt und schreibt keine Ersatzdaten", async () => {
      const transport = globalThis.fetch;
      let reads = 0;
      globalThis.fetch = async () => { reads++; return response(521, { message: "unavailable" }); };
      try {
        const receipt = await storage.recordLlmUsage({ model: "gpt-5-mini", callType: "understanding",
          runId: "offline-nutzung", success: true }, { relationalAktiv: false });
        assert.equal(receipt, null);
        assert.equal(reads, 3);
        assert.equal(calls.length, 0);
        assert.deepEqual(blob, { users: [], adminSettings: { existing: "preserve" } });
      } finally { globalThis.fetch = transport; }
    });
    await check("Lesestoerung: permanente Auth-Ablehnung wird nicht wiederholt", async () => {
      const transport = globalThis.fetch;
      let reads = 0;
      globalThis.fetch = async () => { reads++; return response(403, { message: "denied" }); };
      try {
        await assert.rejects(storage.readAuthStore(), /403/);
        assert.equal(reads, 1);
        assert.equal(calls.length, 0);
      } finally { globalThis.fetch = transport; }
    });
    await check("Lesestoerung: Gesamtlesefrist wird durch Wiederaufnahme nicht verlaengert", async () => {
      const transport = globalThis.fetch, clock = Date.now;
      let reads = 0;
      globalThis.fetch = async () => {
        reads++;
        Date.now = () => clock() + 60000;
        return response(521, { message: "unavailable" });
      };
      try {
        await assert.rejects(storage.readAuthStore(), /521/);
        assert.equal(reads, 1);
        assert.equal(calls.length, 0);
      } finally { globalThis.fetch = transport; Date.now = clock; }
    });
    await check("500 parallele Kontoanlagen bleiben vollstaendig und getrennt gespeichert", async () => {
      const result = await Promise.all(Array.from({ length: 500 }, (_, i) => accounts.createUser(user(i + 1))));
      assert.equal(result.length, 500);
      assert.equal(blob.users.length, 500);
      assert.equal(new Set(blob.users.map((u) => u.email)).size, 500);
      assert.equal(new Set(blob.users.map((u) => u.politicianId)).size, 500);
      assert.ok(blob.users.every((u) => u.active === false));
      assert.equal(blob.adminSettings.existing, "preserve");
      assert.deepEqual(new Set(blob.users.map((u) => u.id)), new Set(result.map((u) => u.id)));
    });
    await check("Ein veralteter Schreiber kann den frisch gespeicherten Stand nicht ueberschreiben", async () => {
      const first = await storage.readAuthStore();
      const stale = { ...first };
      first.adminSettings = { first: true };
      await storage.writeAuthStore(first);
      stale.adminSettings = { stale: true };
      await assert.rejects(storage.writeAuthStore(stale), { code: "AUTH_STORE_CONFLICT" });
      assert.deepEqual(blob.adminSettings, { first: true });
    });
    await check("Konflikt bei Registrierung liest frisch und bewahrt den parallelen Eintrag", async () => {
      conflictOnce = true;
      await accounts.createUser(user(1));
      assert.equal(blob.users.length, 1);
      assert.deepEqual(blob.systemErrors, [{ id: "peer" }]);
      assert.equal(calls.filter((c) => c.method === "PATCH").length, 2);
    });
    await check("Pipeline-Fehler: CAS Konflikt bewahrt fremden Fehler und eigenen Beleg", async () => {
      blob.betriebskostenBudget = { calls: { alt: { status: "ungeklaert", reserved: 212000 } } };
      const geld = JSON.stringify(blob.betriebskostenBudget);
      conflictOnce = true;
      const result = await storage.recordPipelineError({ process: "offline-cas", runId: "fehler-a",
        sourceId: "quelle-a", error: new Error("409 duplicate key") });
      assert.ok(result);
      assert.equal(blob.systemErrors.length, 2);
      assert.ok(blob.systemErrors.some(e => e.id === "peer"));
      assert.equal(blob.systemErrors.find(e => e.id === result.id).count, 1);
      assert.equal(JSON.stringify(blob.betriebskostenBudget), geld);
      assert.deepEqual(blob.adminSettings, { existing: "preserve" });
      assert.equal(calls.filter(c => c.method === "PATCH").length, 2);
    });
    await check("Pipeline-Fehler: konkurrierende Dedupzaehlung erhaelt jeden Eingang und fremde Nutzung", async () => {
      const entry = { process: "offline-dedup", sourceId: "quelle-a", error: new Error("timeout") };
      const first = await storage.recordPipelineError(entry);
      const results = await Promise.all([
        storage.recordPipelineError({ ...entry, runId: "fehler-b", retry: 1 }),
        storage.recordPipelineError({ ...entry, runId: "fehler-c", retry: 2 }),
        storage.recordLlmUsage({ callType: "test-kein-modellaufruf", model: "none", keinAufruf: true, success: false })
      ]);
      assert.ok(results.every(Boolean));
      assert.equal(blob.systemErrors.length, 1);
      assert.equal(blob.systemErrors[0].id, first.id);
      assert.equal(blob.systemErrors[0].count, 3);
      assert.equal(blob.systemErrors[0].retry, 2);
      assert.equal(blob.llmUsage.length, 1);
      assert.deepEqual(blob.adminSettings, { existing: "preserve" });
    });
    await check("Pipeline-Fehler: verlorene Schreibantwort bleibt unbekannt ohne Schreibretry", async () => {
      loseReply = true;
      const result = await storage.recordPipelineError({ process: "offline-unknown", error: new Error("timeout") });
      assert.equal(result, null);
      assert.equal(calls.filter(c => c.method !== "GET").length, 1);
      assert.equal(blob.systemErrors.length, 1);
      assert.equal(blob.systemErrors[0].count, 1);
      const next = await storage.recordPipelineError({ process: "offline-danach", error: new Error("timeout") });
      assert.ok(next);
      assert.equal(blob.systemErrors.length, 2);
    });
    await check("Pipeline-Fehler: Rekursionsguard gilt bis zum letzten parallelen Sammler", async () => {
      const transport = globalThis.fetch;
      let release, entered, reads = 0;
      const held = new Promise(resolve => { release = resolve; });
      const waiting = new Promise(resolve => { entered = resolve; });
      globalThis.fetch = async (url, options = {}) => {
        if ((!options.method || options.method === "GET") && ++reads === 2) {
          entered(); await held;
        }
        return transport(url, options);
      };
      let second;
      try {
        const first = storage.recordPipelineError({ process: "offline-guard-a", error: new Error("timeout") });
        second = storage.recordPipelineError({ process: "offline-guard-b", error: new Error("timeout") });
        assert.ok(await first);
        await waiting;
        const before = reads, original = new Error("permanenter synthetischer Speicherfehler");
        await assert.rejects(storage.withStoreRetry(async () => { throw original; },
          { label: "offline-guard-probe", allowReplay: false }), error => error === original);
        assert.equal(reads, before, "Ein noch aktiver Sammler verhindert verschachtelte Fehleraufzeichnung");
      } finally {
        release();
        if (second) await second;
        globalThis.fetch = transport;
      }
      assert.equal(blob.systemErrors.length, 2);
    });
    await check("Laufprotokoll bewahrt bei CAS Konflikt den fremden Stand und seinen eigenen Beleg", async () => {
      conflictOnce = true;
      const result = await storage.recordProcessRun({ process: "briefing-lage", runId: "lauf-cas",
        status: "success", processed: 25 }, { relationalAktiv: false });
      assert.equal(result.ok, true);
      assert.equal(result.vollstaendig, true);
      assert.deepEqual(blob.systemErrors, [{ id: "peer" }]);
      assert.equal(blob.processRuns.length, 1);
      assert.equal(blob.processRuns[0].runId, "lauf-cas");
      assert.equal(calls.filter((c) => c.method === "PATCH").length, 2);
    });
    await check("Parallele Laufprotokolle und Modellbelege bleiben vollstaendig", async () => {
      const results = await Promise.all(Array.from({ length: 50 }, (_, i) => Promise.all([
        storage.recordProcessRun({ process: "briefing-lage", runId: `parallel-${i}`,
          status: "success", processed: 1 }, { relationalAktiv: false }),
        storage.recordLlmUsage({ callType: "test-kein-modellaufruf", model: "none",
          keinAufruf: true, success: false })
      ])));
      assert.ok(results.every(([r]) => r.ok && r.vollstaendig));
      assert.equal(new Set(blob.processRuns.map(r => r.runId)).size, 50);
      assert.equal(blob.llmUsage.length, 50);
      await storage.recordProcessRun({ process: "briefing-lage", runId: "parallel-0",
        status: "success", processed: 2 }, { relationalAktiv: false });
      assert.equal(blob.processRuns.length, 50);
      assert.equal(blob.processRuns.find(r => r.runId === "parallel-0").processed, 2);
    });
    await check("Fortgesetzte Konfliktfolge innerhalb der Eingangsfrist gibt nicht nach 16 Versuchen auf", async () => {
      conflictSequence = 17;
      const result = await accounts.createUser(user(1));
      assert.equal(blob.users.length, 1);
      assert.equal(blob.users[0].id, result.id);
      assert.deepEqual(blob.systemErrors, [{ id: "peer" }]);
      assert.equal(calls.filter((c) => c.method === "PATCH").length, 18);
    });
    await check("Nach Ablauf der Eingangsfrist wird kein Schreibversuch gestartet", async () => {
      const transport = globalThis.fetch;
      const clock = Date.now;
      globalThis.fetch = async (...args) => {
        const result = await transport(...args);
        Date.now = () => clock() + 31000;
        return result;
      };
      try {
        await assert.rejects(accounts.createUser(user(1)), { statusCode: 503 });
        assert.equal(blob.users.length, 0);
        assert.equal(calls.filter((c) => c.method !== "GET").length, 0);
      } finally { Date.now = clock; globalThis.fetch = transport; }
    });
    await check("Registrierung, Sitzungen, Audit und Kostenbelege verdrangen einander nicht", async () => {
      const results = await Promise.all(Array.from({ length: 50 }, async (_, i) => {
        const account = await accounts.createUser(user(i + 1));
        await Promise.all([
          accounts.createSession(account.id),
          accounts.recordAudit({ action: "test.registrierung", userId: account.id }),
          storage.recordLlmUsage({ callType: "test-kein-modellaufruf", politicianId: account.politicianId,
            model: "none", keinAufruf: true, success: false })
        ]);
        return account;
      }));
      assert.equal(blob.users.length, 50);
      assert.equal(blob.sessions.length, 50);
      assert.equal(blob.auditEvents.length, 50);
      assert.equal(blob.llmUsage.length, 50);
      const ids = new Set(results.map((u) => u.id));
      assert.ok(blob.sessions.every((s) => ids.has(s.userId)));
      assert.ok(blob.auditEvents.every((e) => ids.has(e.userId)));
    });
    await check("Nicht gespeicherte Pipeline Sperre wird bei Konkurrenz nicht erteilt", async () => {
      delete process.env.HELMUT_ATOMIC_LOCK;
      conflictOnce = true;
      assert.equal(await storage.acquirePipelineLock("test-konflikt", 5000), false);
      assert.equal(blob.pipelineLocks?.["test-konflikt"], undefined);
    });
    await check("Gleiche E Mail wird unter Konkurrenz nur einmal registriert", async () => {
      const results = await Promise.allSettled([
        accounts.createUser(user(1)), accounts.createUser(user(2, { email: "LOCAL-1@registrierung.invalid" }))
      ]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(blob.users.length, 1);
    });
    await check("Schreiben ohne gelesene Grundlinie wird vor dem Zugriff abgelehnt", async () => {
      await assert.rejects(storage.writeAuthStore({ users: [] }), { code: "AUTH_STORE_SNAPSHOT_MISSING" });
      assert.equal(calls.length, 0);
    });
    await check("Leere Fehlerantwort erzeugt keinen leeren Kontenspeicher", async () => {
      malformedRead = true;
      await assert.rejects(accounts.createUser(user(1)));
      assert.equal(calls.filter((c) => c.method !== "GET").length, 0);
    });
    await check("Fehlende Zeile wird ausschliesslich eingefuegt und danach bedingt geschrieben", async () => {
      blob = null;
      await accounts.createUser(user(1));
      await accounts.createUser(user(2));
      const insert = calls.find((c) => c.method === "POST");
      assert.ok(insert);
      assert.ok(!insert.options.headers.Prefer.includes("merge-duplicates"));
      assert.equal(blob.users.length, 2);
    });
    await check("Unklarer Schreibausgang wird nicht blind wiederholt", async () => {
      loseReply = true;
      await assert.rejects(accounts.createUser(user(1)), /Antwortverlust/);
      assert.equal(calls.filter((c) => c.method !== "GET").length, 1);
      assert.equal(blob.users.length, 1);
      await accounts.createUser(user(2));
      assert.equal(blob.users.length, 2, "ein Fehler blockiert die naechste Kontoanlage nicht");
    });
    await check("CI-Fehlerdiagnose zeigt nur geschlossene Fehlerklasse und Codeposition", async () => {
      const { failureDiagnostic } = require("./auth-store-cas-datenbank-test");
      const file = require("node:path").join(__dirname, "auth-store-cas-datenbank-test.js");
      assert.deepEqual(failureDiagnostic({ code: "ERR_ASSERTION", status: 1,
        message: "FICTIONAL_PRIVATE", stack: `FICTIONAL_PRIVATE\n    at main (${file}:120:9)` }, "postgrest"),
      { phase: "postgrest", code: "ERR_ASSERTION", type: "UNKNOWN", httpStatus: null,
        source: "auth-store-cas-datenbank-test.js", exitStatus: 1, line: 120 });
      const fixture = require("node:path").join(__dirname, "fixtures/auth-store-partial-datenbank.js");
      assert.deepEqual(failureDiagnostic({ name: "AbortError", message: 'Supabase storage failed (503): FICTIONAL_PRIVATE',
        stack: `FICTIONAL_PRIVATE\n    at pruefe (${fixture}:54:9)\n    at main (${file}:206:3)` }, "auth-patch"),
      { phase: "auth-patch", code: "UNKNOWN", type: "AbortError", httpStatus: 503,
        source: "fixtures/auth-store-partial-datenbank.js", exitStatus: null, line: 54 });
      const rejected = failureDiagnostic({ code: "FICTIONAL_PRIVATE", status: "FICTIONAL_PRIVATE",
        stack: "FICTIONAL_PRIVATE" }, "FICTIONAL_PRIVATE");
      assert.deepEqual(rejected, { phase: "UNKNOWN", code: "UNKNOWN", type: "UNKNOWN", httpStatus: null,
        source: null, exitStatus: null, line: null });
      assert.ok(!JSON.stringify(rejected).includes("FICTIONAL_PRIVATE"));
    });
    await check("Fuenf getrennte Prozesse speichern mit Netzschutz 500 Konten", async () => {
      const http = require("node:http");
      const { once } = require("node:events");
      const { startRegistrationWorker } = require("./auth-store-cas-datenbank-test");
      const server = http.createServer(async (req, res) => {
        try {
          let body = "";
          for await (const chunk of req) body += chunk;
          const answer = await globalThis.fetch(`https://example.invalid${req.url}`, {
            method: req.method, body: body || undefined,
            headers: { Prefer: req.headers.prefer || "" }
          });
          res.writeHead(answer.status, { "Content-Type": "application/json" });
          res.end(await answer.text());
        } catch (_) { res.writeHead(500); res.end("{}"); }
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const results = await Promise.allSettled(Array.from({ length: 5 }, (_, index) =>
          startRegistrationWorker({ base, token: "nur-lokaler-testwert", index })));
        const failure = results.find((r) => r.status === "rejected");
        if (failure) throw failure.reason;
        assert.ok(results.every((r) => r.value.includes('"successful":100')));
        assert.equal(blob.users.length, 500);
        assert.equal(new Set(blob.users.map((u) => u.email)).size, 500);
        assert.equal(new Set(blob.users.map((u) => u.politicianId)).size, 500);
        assert.ok(blob.users.every((u) => u.active === false));
      } finally { await new Promise((resolve) => server.close(resolve)); }
    });
  } finally { globalThis.fetch = originalFetch; }
  console.log(`\n${passed} PASS, ${failed} FAIL`);
  process.exitCode = failed ? 1 : 0;
})().catch((error) => { console.error(error); process.exitCode = 1; });
