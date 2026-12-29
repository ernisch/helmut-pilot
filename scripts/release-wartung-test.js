"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const { setTimeout: warten } = require("node:timers/promises");
const wartung = require("../lib/helmut/release-wartung");

function fixture(t) {
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-release-wartung-"));
  const arbeit = path.join(basis, "arbeit", String(process.getuid()));
  fs.mkdirSync(arbeit, { recursive: true });
  fs.writeFileSync(path.join(basis, "protokoll"), "1\n");
  fs.mkdirSync(path.join(basis, "erststart-bestaetigt"));
  const tor = path.join(basis, "gesperrt");
  const vorher = process.env.HELMUT_RELEASE_WARTUNG;
  process.env.HELMUT_RELEASE_WARTUNG = basis;
  t.after(() => {
    if (vorher === undefined) delete process.env.HELMUT_RELEASE_WARTUNG;
    else process.env.HELMUT_RELEASE_WARTUNG = vorher;
    fs.rmSync(basis, { recursive: true, force: true });
  });
  return { basis, arbeit, tor, aktiv: () => fs.readdirSync(arbeit) };
}

test("echter HTTP-Lage-Einstieg bleibt nach Socketabbruch bis zur letzten Wirkung registriert", async t => {
  const f = fixture(t);
  const scheduler = require("../lib/helmut/scheduler");
  const echt = scheduler.runLageCheck;
  const adminVorher = process.env.HELMUT_ADMIN_SECRET;
  process.env.HELMUT_ADMIN_SECRET = "synthetischer-wartungstest";
  t.after(() => {
    scheduler.runLageCheck = echt;
    if (adminVorher === undefined) delete process.env.HELMUT_ADMIN_SECRET;
    else process.env.HELMUT_ADMIN_SECRET = adminVorher;
    delete require.cache[require.resolve("../server")];
  });
  const start = Promise.withResolvers();
  const spaet = Promise.withResolvers();
  let begonnen = 0;
  let geschrieben = 0;
  scheduler.runLageCheck = async () => {
    begonnen++;
    start.resolve();
    await spaet.promise;
    geschrieben++;
    return { abgeschlossen: true };
  };
  const server = http.createServer(require("../server")).listen(0, "127.0.0.1");
  t.after(() => { spaet.resolve(); server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/lage/check?politicianId=synthetisch`;
  const headers = { Authorization: "Bearer synthetischer-wartungstest" };
  const request = http.get(url, { headers });
  request.on("error", () => {});
  await Promise.race([start.promise, warten(2000).then(() => assert.fail("Test-Handler nicht erreicht"))]);
  fs.mkdirSync(f.tor);
  const close = once(request, "close").catch(() => {});
  request.destroy();
  await close;
  const parallel = await fetch(url, { headers });
  assert.equal(parallel.status, 503);
  assert.equal((await parallel.json()).grund, "release-wartung");
  assert.equal(begonnen, 1);
  assert.equal(geschrieben, 0);
  assert.match(f.aktiv()[0], /^app-http-/);
  spaet.resolve();
  for (let i = 0; i < 80 && f.aktiv().length; i++) await warten(5);
  assert.equal(geschrieben, 1);
  assert.deepEqual(f.aktiv(), []);
  fs.rmdirSync(f.tor);
  const wieder = await fetch(url, { headers });
  assert.equal(wieder.status, 200);
  assert.equal(geschrieben, 2);
});

test("Zeitlimit und unklare Wirkung behalten den Marker, bis der echte Ausgang feststeht", async t => {
  const f = fixture(t);
  const spaet = Promise.withResolvers();
  const antwort = Promise.withResolvers();
  const arbeit = wartung.arbeiten("probe", async () => {
    wartung.verfolge(spaet.promise.then(() => wartung.wirkungUnklar("synthetische-schreibantwort")));
    antwort.resolve();
  });
  await antwort.promise;
  fs.mkdirSync(f.tor);
  assert.equal(f.aktiv().length, 1);
  await assert.rejects(wartung.arbeiten("parallel", () => assert.fail("Arbeit angenommen")), wartung.Gesperrt);
  spaet.resolve();
  await arbeit;
  assert.equal(f.aktiv().length, 1);
});

test("abgestürzter Produzent wird von einem Neustart nicht freigegeben", async t => {
  const f = fixture(t);
  const mod = require.resolve("../lib/helmut/release-wartung");
  const child = spawn(process.execPath, ["-e", `
    require(${JSON.stringify(mod)}).arbeiten("direkt", () => {
      process.stdout.write("aktiv\\n");
      return new Promise(() => setInterval(() => {}, 500));
    });
  `], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  await once(child.stdout, "data");
  const exit = once(child, "exit");
  child.kill("SIGKILL");
  await exit;
  fs.mkdirSync(f.tor);
  assert.equal(f.aktiv().length, 1);
  await assert.rejects(wartung.arbeiten("neustart", () => assert.fail("Arbeit angenommen")), wartung.Gesperrt);
  assert.equal(f.aktiv().length, 1);
});

test("regulärer Worker lässt wartende und inzwischen fällige Aufträge zur Wiederaufnahme liegen", async t => {
  const f = fixture(t);
  const betrieb = require("../lib/helmut/quellen-tagesbetrieb");
  const slot = betrieb.quellenslot;
  betrieb.quellenslot = () => ({});
  t.after(() => { betrieb.quellenslot = slot; });
  const worker = require("../worker");
  const wartend = { id: "wartend", faellig: 50000, payload: "gebunden", versuche: 0 };
  const faellig = { id: "spaeter-faellig", faellig: 2000, payload: "gebunden", versuche: 0 };
  const queue = path.join(f.basis, "queue.json");
  const initial = JSON.stringify([wartend, faellig]);
  fs.writeFileSync(queue, initial);
  fs.mkdirSync(f.tor);
  let uhr = 1000;
  const erledigt = [];
  const abbruch = new AbortController();
  const lauf = async () => {
    assert.equal(f.aktiv().length, 1);
    const jobs = JSON.parse(fs.readFileSync(queue));
    fs.writeFileSync(queue, JSON.stringify(jobs.filter(job => {
      if (job.faellig > uhr) return true;
      erledigt.push(job.id);
      return false;
    })));
    return { ok: true };
  };
  await worker.betreibe({ signal: abbruch.signal, jetzt: () => uhr, lauf,
    log: () => {}, speichereQuellenstatus: () => true,
    pause: async () => {
      if (uhr === 1000) {
        uhr = 2000;
        assert.equal(fs.readFileSync(queue, "utf8"), initial);
      } else if (fs.existsSync(f.tor)) {
        assert.equal(fs.readFileSync(queue, "utf8"), initial);
        assert.deepEqual(erledigt, []);
        fs.rmdirSync(f.tor);
      } else {
        abbruch.abort();
      }
    }
  });
  assert.deepEqual(erledigt, ["spaeter-faellig"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(queue)), [wartend]);
  assert.deepEqual(f.aktiv(), []);
});

test("Briefing-Trigger lässt bei bestätigter Wartungsablehnung keine Ausgabesperre zurück", async t => {
  const f = fixture(t);
  const { briefingLaufGesperrt, ausgabeAntwort } = require("../scripts/hetzner-app-direkt");
  const ausgabe = path.join(f.basis, "ausgabe-offen");
  fs.mkdirSync(f.tor);
  assert.deepEqual(await briefingLaufGesperrt("lage", f.basis, () => assert.fail("Ausgabe gestartet")), { wartung: true });
  fs.rmdirSync(f.tor);
  await briefingLaufGesperrt("lage", f.basis, () => ausgabeAntwort(503, { grund: "release-wartung" }));
  assert.equal(fs.existsSync(ausgabe), false);
  await assert.rejects(briefingLaufGesperrt("lage", f.basis, () => Promise.reject(Error("Ausgang unklar"))));
  assert.equal(fs.existsSync(ausgabe), true);
});

test("Schließen zwischen den beiden Zulassungsprüfungen nimmt keinen neuen Producer an", async t => {
  const f = fixture(t);
  const original = fs.lstatSync;
  let torPruefungen = 0;
  fs.lstatSync = (datei, ...args) => {
    if (datei === f.tor && ++torPruefungen === 2) {
      assert.equal(f.aktiv().length, 1, "Registrierung ist vor der letzten Zulassungsprüfung sichtbar");
      fs.mkdirSync(f.tor);
    }
    return original(datei, ...args);
  };
  try { await assert.rejects(wartung.arbeiten("producer", () => assert.fail("Arbeit angenommen")), wartung.Gesperrt); }
  finally { fs.lstatSync = original; }
  assert.equal(torPruefungen, 2);
  assert.deepEqual(f.aktiv(), []);
});

test("fehlende Antwort eines bereits gesendeten Schreibzugriffs blockiert den Wechsel", async t => {
  const f = fixture(t);
  const fetchVorher = globalThis.fetch;
  globalThis.fetch = async () => { throw Error("synthetische Verbindung nach Versand unterbrochen"); };
  t.after(() => { globalThis.fetch = fetchVorher; });
  const { performSupabaseFetch } = require("../lib/helmut/storage-transport")
    .bindeSupabaseTransport({ briefingLeseDiagnose: { beginne() {} } });
  await wartung.arbeiten("producer", async () => {
    await assert.rejects(performSupabaseFetch("/rest/v1/test", {}, { method: "POST" }, "http://127.0.0.1"));
  });
  assert.equal(f.aktiv().length, 1);
});

test("auch eine unlesbare Anfrage erreicht während Wartung keine Fehlerablage", async t => {
  const f = fixture(t);
  const accounts = require("../lib/helmut/accounts");
  const original = accounts.recordSystemError;
  let fehlerablagen = 0;
  accounts.recordSystemError = async () => { fehlerablagen++; };
  t.after(() => { accounts.recordSystemError = original; });
  fs.mkdirSync(f.tor);
  const antwort = { statusCode: null,
    writeHead(status) { this.statusCode = status; },
    end() {} };
  await require("../server")({ url: "http://[", headers: {}, method: "GET" }, antwort);
  assert.equal(antwort.statusCode, 503);
  assert.equal(fehlerablagen, 0);
});

test("erster Protokoll-Worker claimt vor Paarbestätigung auch ohne explizites Tor nichts", async t => {
  const f = fixture(t);
  const freigabe = path.join(f.basis, "erststart-bestaetigt");
  fs.rmdirSync(freigabe);
  const betrieb = require("../lib/helmut/quellen-tagesbetrieb");
  const vorher = betrieb.quellenslot;
  betrieb.quellenslot = () => ({});
  t.after(() => { betrieb.quellenslot = vorher; });
  let claims = 0;
  let tick = 0;
  const abbruch = new AbortController();
  await require("../worker").betreibe({ signal: abbruch.signal, jetzt: () => 1000,
    lauf: async () => { claims++; return { ok: true }; }, log: () => {}, speichereQuellenstatus: () => true,
    pause: async () => {
      switch (++tick) {
        case 1:
          assert.equal(claims, 0);
          fs.mkdirSync(f.tor);
          fs.mkdirSync(freigabe);
          break;
        case 2:
          assert.equal(claims, 0);
          fs.rmdirSync(f.tor);
          break;
        default: abbruch.abort();
      }
    }
  });
  assert.equal(claims, 1);
});

test("OP03-Schreib-RPC behält bei verlorener Antwort den Arbeitsmarker, Lese-RPC und Normalbetrieb nicht", async t => {
  const f = fixture(t);
  let antwort = "verloren";
  let aufrufe = 0;
  const runtime = require("../lib/helmut/op03-runtime").createRuntime({
    HELMUT_OP03_LOCAL: "1", HELMUT_AUTH_MODE: "accounts", NODE_ENV: "test",
    SUPABASE_URL: "http://127.0.0.1:8899", HELMUT_OP03_AUTH_URL: "http://127.0.0.1:8899/auth/v1",
    SUPABASE_ANON_KEY: "synthetisch", SUPABASE_SERVICE_ROLE_KEY: "synthetisch"
  }, async (_ziel, options) => {
    assert.equal(options.method, "POST");
    aufrufe++;
    if (antwort === "verloren") throw Error("synthetische Antwort nach Versand verloren");
    if (antwort === "rumpf") return { ok: true, status: 200, json: async () => { throw Error("Antwortabbruch"); } };
    if (antwort === "abgelehnt") return new Response(null, { status: 409 });
    return Response.json({ lage: true });
  });
  await assert.rejects(wartung.arbeiten("op03", () => runtime.sessionContext("fixture")), /op03-database-unavailable/);
  assert.deepEqual(f.aktiv(), []);
  antwort = "abgelehnt";
  await assert.rejects(wartung.arbeiten("op03", () => runtime.notificationSettings("fixture", { lage: true })),
    /op03-database-request-rejected/);
  assert.deepEqual(f.aktiv(), []);
  antwort = "ok";
  assert.deepEqual(await wartung.arbeiten("op03", () => runtime.notificationSettings("fixture", { lage: true })),
    { lage: true });
  assert.deepEqual(f.aktiv(), []);
  antwort = "verloren";
  await assert.rejects(wartung.arbeiten("op03", () => runtime.notificationSettings("fixture", { lage: false })),
    /op03-database-unavailable/);
  assert.equal(f.aktiv().length, 1);
  antwort = "rumpf";
  await assert.rejects(wartung.arbeiten("op03", () => runtime.revokeSession("fixture")),
    /op03-database-response-invalid/);
  assert.equal(f.aktiv().length, 2);
  assert.equal(aufrufe, 5);
});
