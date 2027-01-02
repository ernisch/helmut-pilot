"use strict";

// Echte Storage-/Kontomutationen, nur der Transport ist ersetzt. Unabhaengiger
// SQL-/REST-Nachweis: fixtures/auth-store-partial-datenbank.js im bestehenden DB Job.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
process.env.HELMUT_STORAGE_BACKEND = "supabase";
process.env.SUPABASE_URL = "https://example.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-test-key";
process.env.HELMUT_AUTH_PATCH_V1 = "on";
const storage = require("../lib/helmut/storage");
const accounts = require("../lib/helmut/accounts");
const selectedRow = require("./fixtures/store-json-selection");
const originalFetch = globalThis.fetch;
let blob, calls, peer, loseReply, rpcMissing, passed = 0;
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function reset() {
  process.env.HELMUT_AUTH_PATCH_V1 = "on";
  blob = { _authStoreRevision: crypto.randomUUID(), users: [{ id: "synthetic-user", active: true }], sessions: [],
    llmUsage: [{ id: "retained", history: "x".repeat(3000000) }],
    betriebskostenBudget: { calls: { held: { status: "ungeklaert", reserved: 212000 } } },
    futureField: { nested: { keep: true } } };
  calls = []; peer = false; loseReply = false; rpcMissing = false;
}
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input), method = options.method || "GET";
  assert.equal(url.origin, "https://example.invalid");
  const body = options.body ? JSON.parse(options.body) : null;
  const response = (status, data) => ({ ok: status < 400, status,
    text: async () => JSON.stringify(data) });
  if (method === "GET" && url.pathname === "/rest/v1/helmut_auth_store_v2") {
    return response(404, { code: "PGRST205", message: "Could not find the table 'public.helmut_auth_store_v2' in the schema cache" });
  }
  calls.push({ method, path: url.pathname, body, bytes: Buffer.byteLength(options.body || ""),
    select: url.searchParams.get("select") });
  if (method === "GET") {
    if (["/rest/v1/helmut_jobs", "/rest/v1/raw_documents"].includes(url.pathname)) return response(200, []);
    assert.equal(url.pathname, "/rest/v1/helmut_store");
    return response(200, blob ? [selectedRow("main-auth", blob, input)] : []);
  }
  if (url.pathname === "/rest/v1/rpc/helmut_auth_cas_patch_v1") {
    assert.equal(method, "POST"); assert.equal(body.p_id, "main-auth");
    if (rpcMissing) return response(404, { code: "PGRST202" });
    if (peer) {
      if (typeof peer === "function") peer(blob);
      peer = false;
      blob = { ...blob, peerField: "preserved", _authStoreRevision: crypto.randomUUID() };
    }
    if (!blob || (blob._authStoreRevision ?? null) !== body.p_expected_revision) return response(200, []);
    const next = structuredClone(blob);
    for (const key of body.p_remove) delete next[key];
    blob = { ...next, ...body.p_set, _authStoreRevision: body.p_new_revision };
    if (loseReply) { loseReply = false; throw Error("simulierter Antwortverlust nach gespeichertem RPC"); }
    return response(200, [{ id: "main-auth" }]);
  }
  // Ohne Löschmigration kennt PostgREST die Sperrabfrage nicht.
  if (url.pathname === "/rest/v1/rpc/helmut_mandatsloeschung_gesperrte") return response(404, { code: "PGRST202" });
  assert.equal(url.pathname, "/rest/v1/helmut_store");
  if (method === "POST") {
    if (blob) return response(409, {});
    blob = body.data;
  } else {
    assert.equal(method, "PATCH");
    const expected = url.searchParams.get("data->>_authStoreRevision");
    if (!blob || expected !== `eq.${blob._authStoreRevision}`) return response(200, []);
    blob = body.data;
  }
  return response(200, [{ id: "main-auth" }]);
};
async function check(name, run) { reset(); await run(); passed++; console.log("PASS " + name); }
(async () => {
  try {
    await check("Neue Session uebertraegt keine unveraenderte Kostenhistorie; Vollstand bleibt gleich", async () => {
      const before = hash(blob.llmUsage), budget = hash(blob.betriebskostenBudget), full = Buffer.byteLength(JSON.stringify(blob));
      await accounts.createSession("synthetic-user");
      const writes = calls.filter(c => c.method !== "GET");
      assert.equal(writes.length, 1); assert.equal(writes[0].path, "/rest/v1/rpc/helmut_auth_cas_patch_v1");
      assert.ok(writes[0].bytes < full / 100);
      assert.equal(writes[0].body.p_set.llmUsage, undefined);
      assert.equal(writes[0].body.p_set.betriebskostenBudget, undefined);
      assert.equal(hash(blob.llmUsage), before); assert.equal(hash(blob.betriebskostenBudget), budget);
      assert.deepEqual(blob.futureField, { nested: { keep: true } }); assert.equal(blob.sessions.length, 1);
      console.log(`Synthetische Schreibanfrage: ${writes[0].bytes} statt ${full} Requestbytes; keine RAM-/Production-Aussage.`);
    });
    await check("Verschachtelte Aenderung wird gegen unveraenderliche Fingerabdruecke erkannt", async () => {
      const store = await storage.readAuthStore(); store.futureField.nested.keep = false;
      await storage.writeAuthStore(store);
      assert.deepEqual(calls[1].body.p_set.futureField, { nested: { keep: false } });
      assert.equal(calls[1].body.p_set.llmUsage, undefined);
    });
    await check("Explizites Entfernen, JSON-null und neue Felder entsprechen dem ganzen JSON", async () => {
      const store = await storage.readAuthStore(); delete store.futureField;
      store.explicitNull = null; store.omitted = undefined; store.newField = [1, 2];
      const expected = JSON.parse(JSON.stringify(store));
      await storage.writeAuthStore(store); expected._authStoreRevision = blob._authStoreRevision;
      assert.deepEqual(blob, expected); assert.ok(calls[1].body.p_remove.includes("futureField"));
      assert.equal(Object.hasOwn(blob, "omitted"), false); assert.equal(blob.explicitNull, null);
    });
    await check("Fehlende Defaultfelder werden wie beim alten Gesamtschreiben ergaenzt", async () => {
      const store = await storage.readAuthStore(); await storage.writeAuthStore(store);
      assert.deepEqual(blob.assignments, []); assert.ok(Object.hasOwn(calls[1].body.p_set, "assignments"));
    });
    await check("Auch ein anderer Feldpatch macht einen alten Gesamtschreiber ungueltig", async () => {
      const a = await storage.readAuthStore(), stale = { ...a };
      a.adminSettings = { a: true }; await storage.writeAuthStore(a);
      stale.systemErrors = [{ id: "stale" }];
      await assert.rejects(storage.writeAuthStore(stale), { code: "AUTH_STORE_CONFLICT" });
      assert.deepEqual(blob.adminSettings, { a: true }); assert.deepEqual(blob.systemErrors, []);
    });
    await check("Nur bestaetigter CAS Konflikt liest frisch; paralleler fremder Stand bleibt erhalten", async () => {
      peer = true; await accounts.createSession("synthetic-user");
      assert.equal(blob.sessions.length, 1); assert.equal(blob.peerField, "preserved");
      assert.equal(calls.filter(c => c.path.endsWith("helmut_auth_cas_patch_v1")).length, 2);
    });
    await check("Sessionverlaengerung liest nach einer fremden CAS-Revision erneut", async () => {
      const token = "synthetische-session";
      const vorher = new Date(Date.now() + 7200000).toISOString();
      blob.users = [{ id: "synthetic-user", active: true }];
      blob.sessions = [{ id: "session-fixture", userId: "synthetic-user", tokenHash: crypto.createHash("sha256").update(token).digest("hex"), expiresAt: vorher }];
      peer = true;
      assert.ok(await accounts.extendSession(token) > 0);
      assert.equal(blob.peerField, "preserved");
      assert.ok(blob.sessions[0].expiresAt > vorher);
      const writes = calls.filter(c => c.method === "POST");
      assert.equal(writes.length, 2);
      assert.deepEqual(writes.map(r => Object.keys(r.body.p_set)), [["sessions"], ["sessions"]]);
      assert(calls.filter(c => c.method === "GET").every(c => c.select !== "data"));
    });
    await check("Sessionverlaengerung respektiert den konkurrierenden Widerruf", async () => {
      const token = "synthetische-session-widerruf";
      blob.users = [{ id: "synthetic-user", active: true }];
      blob.sessions = [{ id: "session-fixture", userId: "synthetic-user", tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 7200000).toISOString() }];
      peer = store => { store.sessions = []; };
      assert.equal(await accounts.extendSession(token), null);
      assert.deepEqual(blob.sessions, []);
      const writes = calls.filter(c => c.method === "POST");
      assert.deepEqual(writes.map(r => Object.keys(r.body.p_set)), [["sessions"], []]);
    });
    await check("Sessionverlaengerung wiederholt keinen unklaren Schreibausgang", async () => {
      const token = "synthetische-session-unklar";
      blob.users = [{ id: "synthetic-user", active: true }];
      blob.sessions = [{ id: "session-fixture", userId: "synthetic-user", tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 7200000).toISOString() }];
      loseReply = true;
      await assert.rejects(accounts.extendSession(token), /Antwortverlust/);
      assert.equal(calls.filter(c => c.method !== "GET").length, 1);
    });
    for (const [name, widerrufen] of [["Logout", accounts.destroySession],
      ["Kontoweiter Widerruf", () => accounts.destroyUserSessions("synthetic-user")]]) {
      await check(name + " widerruft auch nach einer konkurrierenden Verlaengerung", async () => {
        const token = "synthetische-session-ausloggen";
        blob.users = [{ id: "synthetic-user", active: true }];
        blob.sessions = [{ id: "session-fixture", userId: "synthetic-user", tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
          expiresAt: new Date(Date.now() + 7200000).toISOString() }, { id: "andere-session", userId: "anderer-nutzer" }];
        peer = store => { store.sessions[0].expiresAt = new Date(Date.now() + 86400000).toISOString(); };
        await widerrufen(token);
        assert.deepEqual(blob.sessions.map(session => session.id), ["andere-session"]);
        assert.equal(await accounts.resolveSession(token), null);
        assert.deepEqual(calls.filter(c => c.method === "POST").map(r => Object.keys(r.body.p_set)), [["sessions"], ["sessions"]]);
      });
    }
    await check("Logout ohne passende Session schreibt nicht", async () => {
      await accounts.destroySession("synthetische-session-unbekannt");
      await accounts.destroyUserSessions("synthetischer-nutzer-ohne-session");
      assert(calls.every(c => c.method === "GET"));
    });
    await check("Logout wiederholt keinen unklaren Widerruf", async () => {
      const token = "synthetische-session-ausgang-unklar";
      blob.sessions = [{ id: "session-fixture", tokenHash: crypto.createHash("sha256").update(token).digest("hex") }];
      loseReply = true;
      await assert.rejects(accounts.destroySession(token), /Antwortverlust/);
      assert.deepEqual(blob.sessions, []);
      assert.equal(calls.filter(c => c.method !== "GET").length, 1);
    });
    await check("Verlorene RPC Antwort wird weder wiederholt noch ueber altes PATCH umgangen", async () => {
      loseReply = true;
      await assert.rejects(accounts.createSession("synthetic-user"), /Antwortverlust/);
      assert.equal(blob.sessions.length, 1);
      assert.equal(calls.filter(c => c.method !== "GET").length, 1);
      assert.ok(calls.every(c => c.method !== "PATCH"));
    });
    await check("Fehlende Migration bei gesetztem Flag bleibt ein Fehler ohne Ersatzschreiben", async () => {
      rpcMissing = true; const before = hash(blob);
      await assert.rejects(accounts.createSession("synthetic-user"), /404/);
      assert.equal(hash(blob), before); assert.equal(calls.filter(c => c.method !== "GET").length, 1);
    });
    await check("Ohne exakt on bleibt der alte CAS-Schreibweg aktiv", async () => {
      for (const flag of [undefined, "off", "true", "1", "ON"]) {
        if (flag === undefined) delete process.env.HELMUT_AUTH_PATCH_V1; else process.env.HELMUT_AUTH_PATCH_V1 = flag;
        calls = []; await accounts.createSession("synthetic-user");
        assert.equal(calls[1].method, "PATCH"); assert.equal(calls[1].path, "/rest/v1/helmut_store");
      }
    });
    await check("Aktivierung legitimiert keinen zuvor ohne Fingerabdruecke gelesenen Stand", async () => {
      delete process.env.HELMUT_AUTH_PATCH_V1;
      const old = await storage.readAuthStore(); process.env.HELMUT_AUTH_PATCH_V1 = "on";
      await assert.rejects(storage.writeAuthStore(old), { code: "AUTH_STORE_SNAPSHOT_MISSING" });
      assert.equal(calls.filter(c => c.method !== "GET").length, 0);
    });
    await check("Fehlende Zeile bleibt ein einzelner Insert, Altstand ohne Revision wird bedingt gepatcht", async () => {
      blob = null;
      await assert.rejects(accounts.createSession("synthetic-user"), { statusCode: 401 });
      assert(calls.every(c => c.method === "GET"));
      calls = [];
      const user = await accounts.createUser({
        email: "auth-store-partial@example.invalid", role: "abgeordneter", password: "Synthetischer-Pruefzugang"
      });
      assert.deepEqual(calls.filter(c => c.method !== "GET").map(c => [c.method, c.path]),
        [["POST", "/rest/v1/rpc/helmut_mandatsloeschung_gesperrte"], // liest nur
          ["POST", "/rest/v1/helmut_store"]]);
      delete blob._authStoreRevision; calls = [];
      await accounts.createSession(user.id);
      assert.equal(calls[1].body.p_expected_revision, null);
      assert.equal(blob.sessions.length, 1);
      assert.equal(blob.sessions[0].userId, user.id);
    });
    await check("Teilsichten und nicht gelesene Objekte bleiben unbeschreibbar", async () => {
      const view = await storage.readAuthStore({ fields: ["users"] });
      await assert.rejects(storage.writeAuthStore({ ...view }), { code: "AUTH_STORE_READ_ONLY" });
      await assert.rejects(storage.writeAuthStore({ users: [] }), { code: "AUTH_STORE_SNAPSHOT_MISSING" });
      assert.equal(calls.filter(c => c.method !== "GET").length, 0);
    });
    await check("Pipeline-Fehler: CAS Konflikt bewahrt fremden Fehler und eigenen Beleg", async () => {
      blob.systemErrors = [{ id: "peer" }];
      blob.adminSettings = { existing: "preserve" };
      const geld = JSON.stringify(blob.betriebskostenBudget);
      peer = true;
      const result = await storage.recordPipelineError({ process: "offline-cas", runId: "fehler-a",
        sourceId: "quelle-a", error: new Error("409 duplicate key") });
      assert.ok(result);
      assert.equal(blob.systemErrors.length, 2);
      assert.ok(blob.systemErrors.some(e => e.id === "peer"));
      assert.equal(blob.systemErrors.find(e => e.id === result.id).count, 1);
      assert.equal(JSON.stringify(blob.betriebskostenBudget), geld);
      assert.deepEqual(blob.adminSettings, { existing: "preserve" });
      assert.equal(blob.peerField, "preserved");
      assert.equal(calls.filter(c => c.path.endsWith("helmut_auth_cas_patch_v1")).length, 2);
    });
    await check("Pipeline-Fehler: konkurrierende Dedupzaehlung erhaelt jeden Eingang und fremde Nutzung", async () => {
      const entry = { process: "offline-dedup", sourceId: "quelle-a", error: new Error("timeout") };
      const usageBefore = blob.llmUsage.length;
      blob.adminSettings = { existing: "preserve" };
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
      assert.equal(blob.llmUsage.length, usageBefore + 1);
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
    await check("Pipeline-Fehler: aelterer CAS Eingang behaelt den spaeteren Peer-Zeitpunkt", async () => {
      const transport = globalThis.fetch, originalNow = Date.now;
      const nowMs = 1700000000000, peerMs = nowMs + 1000;
      const peerIso = new Date(peerMs).toISOString();
      let injected = false;
      Date.now = () => nowMs;
      globalThis.fetch = async (url, options = {}) => {
        if (!injected && options.method === "POST" && new URL(url).pathname.endsWith("helmut_auth_cas_patch_v1")) {
          injected = true;
          // Ein anderer Prozess hat das spaetere gleichartige Ereignis bereits
          // gespeichert. Der bedingte alte Write muss danach leer zurueckkommen.
          blob = { ...blob, _authStoreRevision: crypto.randomUUID(), systemErrors: [{
            id: "peer-newer", scope: "pipeline", process: "offline-time-peer", sourceId: "quelle-a",
            errorType: "db", fingerprint: require("../lib/helmut/redact").pipelineErrorFingerprint("offline-time-peer", "db", "quelle-a"),
            count: 1, retry: 4, createdAt: peerIso, lastAt: peerIso, lastAtMs: peerMs
          }] };
        }
        return transport(url, options);
      };
      try {
        const result = await storage.recordPipelineError({ process: "offline-time-peer", sourceId: "quelle-a",
          error: new Error("409 duplicate key"), retry: 1 });
        assert.equal(result.id, "peer-newer");
        assert.equal(blob.systemErrors.length, 1);
        assert.equal(blob.systemErrors[0].count, 2);
        assert.equal(blob.systemErrors[0].retry, 4);
        assert.equal(blob.systemErrors[0].lastAtMs, peerMs);
        assert.equal(blob.systemErrors[0].lastAt, peerIso);
        assert.equal(calls.filter(c => c.path.endsWith("helmut_auth_cas_patch_v1")).length, 2);
      } finally { globalThis.fetch = transport; Date.now = originalNow; }
    });
    await check("Feldbezogene Mutation liest nur die gewaehlten Felder, nie den ganzen Block", async () => {
      blob.testKostenAuftrag = { version: 5, serviceContractHash: "synthetisch" };
      const vorher = { budget: hash(blob.betriebskostenBudget), future: hash(blob.futureField),
        auftrag: hash(blob.testKostenAuftrag), nutzung: blob.llmUsage.length };
      const record = await storage.recordLlmUsage({ callType: "test-kein-modellaufruf", model: "none",
        keinAufruf: true, success: false });
      assert.ok(record);
      const liest = calls.filter(c => c.method === "GET");
      assert.equal(liest.length, 1);
      assert.equal(liest[0].select,
        "id,llmUsage:data->llmUsage,testKostenAuftrag:data->testKostenAuftrag,authRevision:data->_authStoreRevision");
      const schreibt = calls.filter(c => c.method !== "GET");
      assert.equal(schreibt.length, 1);
      assert.equal(schreibt[0].path, "/rest/v1/rpc/helmut_auth_cas_patch_v1");
      assert.deepEqual(Object.keys(schreibt[0].body.p_set), ["llmUsage"]);
      assert.equal(blob.llmUsage.length, vorher.nutzung + 1);
      assert.equal(hash(blob.betriebskostenBudget), vorher.budget);
      assert.equal(hash(blob.futureField), vorher.future);
      assert.equal(hash(blob.testKostenAuftrag), vorher.auftrag);
    });
    await check("Fehlersammler liest und schreibt ausschliesslich die Fehlerliste", async () => {
      const budget = hash(blob.betriebskostenBudget), nutzung = hash(blob.llmUsage);
      const result = await storage.recordPipelineError({ process: "offline-scope", error: new Error("timeout") });
      assert.ok(result);
      const liest = calls.filter(c => c.method === "GET");
      assert.equal(liest.length, 1);
      assert.equal(liest[0].select, "id,systemErrors:data->systemErrors,authRevision:data->_authStoreRevision");
      const schreibt = calls.filter(c => c.method !== "GET");
      assert.equal(schreibt.length, 1);
      assert.deepEqual(Object.keys(schreibt[0].body.p_set), ["systemErrors"]);
      assert.equal(hash(blob.betriebskostenBudget), budget);
      assert.equal(hash(blob.llmUsage), nutzung);
    });
    await check("Feldbezogener Stand legt keine Zeile an, sondern faellt auf den vollen Pfad zurueck", async () => {
      blob = null;
      await storage.recordLlmUsage({ callType: "test-kein-modellaufruf", model: "none",
        keinAufruf: true, success: false });
      const liest = calls.filter(c => c.method === "GET");
      assert.equal(liest.length, 2);
      assert.match(liest[0].select, /authRevision:data->_authStoreRevision$/);
      assert.equal(liest[1].select, "data");
      assert.equal(calls.filter(c => c.method !== "GET").length, 1);
      assert.equal(calls.find(c => c.method !== "GET").method, "POST");
      assert.equal(blob.llmUsage.length, 1);
    });
    await check("Ohne gelesenen Auftragsstand wird die Nutzungshistorie nicht gekuerzt", async () => {
      const vorher = hash(blob.llmUsage);
      await assert.rejects(storage.mutateAuthStore(store => { store.llmUsage = []; }, { fields: ["llmUsage"] }),
        /ohne Auftragsstand fuer llmUsage/);
      assert.equal(calls.filter(c => c.method !== "GET").length, 0);
      assert.equal(hash(blob.llmUsage), vorher);
    });
    console.log(`${passed}/${passed} Auth-Feldpatchgruppen bestanden; kein Production-Funktionsnachweis.`);
  } finally { globalThis.fetch = originalFetch; }
})().catch(error => { console.error(error); process.exitCode = 1; });
