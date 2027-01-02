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
const vm = require("node:vm");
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

function speicherFixture(t) {
  const werte = {
    HELMUT_STORAGE_BACKEND: "supabase", HELMUT_V3_STORE: "1",
    SUPABASE_URL: "https://wartung.test.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch"
  };
  const vorher = Object.fromEntries(Object.keys(werte).map(key => [key, process.env[key]]));
  Object.assign(process.env, werte);
  t.after(() => {
    for (const [key, value] of Object.entries(vorher)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  return require("../lib/helmut/storage");
}

function quellenEndquittung() {
  return {
    process: "warteschlange-crawl", runId: "synthetischer-quellenlauf", mode: "warteschlange",
    location: "hetzner-de", commit: "a".repeat(40), status: "success",
    startedAt: "2026-12-29T15:00:00Z", finishedAt: "2026-12-29T15:00:01Z", durationMs: 1000
  };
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

test("vor der JSON-Lesung abgebrochener Aufgaben-POST gibt den Arbeitsmarker frei", { timeout: 5000 }, async t => {
  const f = fixture(t);
  const auth = require("../lib/helmut/auth");
  const storage = require("../lib/helmut/storage");
  const sitzung = Promise.withResolvers();
  const weiter = Promise.withResolvers();
  const abgebrochen = Promise.withResolvers();
  const postErledigt = Promise.withResolvers();
  t.mock.method(auth, "authMode", () => true);
  t.mock.method(auth, "getAuthContext", async req => {
    if (req.method === "POST") {
      sitzung.resolve();
      await weiter.promise;
    }
    return { user: { id: "synthetisch", role: "abgeordneter", politicianId: "synthetisch" } };
  });
  t.mock.method(storage, "getProfile", async () => null);
  const speichern = t.mock.method(storage, "saveTask", async aufgabe => aufgabe);
  const handler = require("../server");
  const server = http.createServer((req, res) => {
    if (req.method === "POST") {
      req.once("aborted", abgebrochen.resolve);
      handler(req, res).then(postErledigt.resolve, postErledigt.reject);
    } else {
      handler(req, res);
    }
  }).listen(0, "127.0.0.1");
  t.after(() => {
    weiter.resolve();
    server.closeAllConnections();
    server.close();
    delete require.cache[require.resolve("../server")];
  });
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const csrf = await fetch(base + "/api/security/csrf");
  assert.equal(csrf.status, 200);
  const headers = { "X-CSRF-Token": (await csrf.json()).token, "Content-Type": "application/json" };
  const post = http.request(base + "/api/tasks", { method: "POST", headers: { ...headers, "Content-Length": 64 } });
  post.on("error", () => {});
  post.write('{"title":');
  await sitzung.promise;
  assert.match(f.aktiv()[0], /^app-http-/);
  post.destroy();
  await abgebrochen.promise;
  weiter.resolve();
  await Promise.race([
    postErledigt.promise,
    warten(400).then(() => assert.fail("Arbeitsmarker wartet nach dem Abort weiter auf den Request-Body"))
  ]);
  assert.deepEqual(f.aktiv(), []);
  const ungueltig = await fetch(base + "/api/tasks", { method: "POST", headers, body: "{" });
  assert.equal(ungueltig.status, 400);
  assert.equal(speichern.mock.callCount(), 0);
  const gueltig = await fetch(base + "/api/tasks", {
    method: "POST", headers, body: JSON.stringify({ title: "Synthetische Aufgabe" })
  });
  assert.equal(gueltig.status, 200);
  assert.equal((await gueltig.json()).title, "Synthetische Aufgabe");
  assert.equal(speichern.mock.callCount(), 1);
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

test("der Server-Fairnesspfad hält den Arbeitsmarker über die Mandatsfrist hinaus", { timeout: 5000 }, async t => {
  const f = fixture(t);
  const fairness = require("../lib/helmut/cron-fairness");
  const quelle = fs.readFileSync(require.resolve("../server"), "utf8");
  const start = quelle.indexOf("async function runCronForTenants(");
  const ende = quelle.indexOf("\n}\n", start);
  assert.ok(start >= 0 && ende > start, "regulärer Server-Einstieg fehlt");
  const runCron = vm.runInNewContext(quelle.slice(start, ende + 2) + "\nrunCronForTenants", { ...require("../lib/helmut/redact"),
    releaseWartung: wartung,
    tenantContext: { resolveCronTenants: async () => ({ tenantIds: ["synthetisch"] }) },
    cronFairness: {
      ...fairness, fairnessEnabled: () => false, tenantReserveMs: () => 0,
      runTenantsFairly: args => fairness.runTenantsFairly({
        ...args, now: () => args.startedMs, abschlussReserveMs: 0
      })
    },
    speicherSchutz: { VERTAGUNGSGRUND: "speicherdruck" },
    console: { log() {}, warn() {}, error() {} }
  });
  const weiter = Promise.withResolvers();
  const frist = Promise.withResolvers();
  t.after(weiter.resolve);
  let wirkungen = 0;
  const arbeit = wartung.arbeiten("cron", async () => {
    const ergebnis = await runCron("wartungsprobe", async () => {
      await weiter.promise;
      wirkungen++;
    }, { runId: "synthetisch", deadlineMs: 20 });
    frist.resolve(ergebnis);
  });
  const ergebnis = await Promise.race([frist.promise, arbeit]);
  assert.equal(ergebnis.results[0].error, "mandat-zeitbudget");
  await warten(0);
  assert.equal(wirkungen, 0);
  assert.equal(f.aktiv().length, 1, "Mandatsfrist hat den Arbeitsmarker zu früh entfernt");
  weiter.resolve();
  await arbeit;
  assert.equal(wirkungen, 1);
  assert.deepEqual(f.aktiv(), []);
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

test("Quellenclaim braucht einen vollständig gelesenen und parsebaren Schreibbeleg", async t => {
  const beansprucht = [{ id: "synthetischer-auftrag" }];
  for (const [name, antwort, auftraege, marker] of [
    ["abgebrochener HTTP-200-Körper", () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from("["));
        controller.error(Error("synthetischer Antwortabbruch"));
      }
    }), { status: 200 }), null, 1],
    ["ungültiger JSON-Körper", () => new Response("[", { status: 200 }), null, 1],
    ["fehlender erwarteter Körper", () => new Response(null, { status: 204 }), null, 1],
    ["JSON-Objekt statt Claim-Liste", () => Response.json({}), null, 1],
    ["JSON-Zeichenkette statt Claim-Liste", () => Response.json("ok"), null, 1],
    ["JSON-Wahrheitswert statt Claim-Liste", () => Response.json(true), null, 1],
    ["bestätigte Ablehnung", () => new Response(null, { status: 400 }), null, 0],
    ["bestätigter leerer Claim", () => Response.json([]), [], 0],
    ["vollständig bestätigter Claim", () => Response.json(beansprucht), beansprucht, 0]
  ]) {
    await t.test(name, async unter => {
      const f = fixture(unter);
      const storage = speicherFixture(unter);
      const fetch = unter.mock.method(globalThis, "fetch", async (ziel, opts) => {
        assert.equal(new URL(ziel).pathname, "/rest/v1/rpc/helmut_claim_quellenfaelligkeit");
        assert.equal(opts.method, "POST");
        return antwort();
      });
      const ergebnis = await wartung.arbeiten("claim", () => storage.jobQueueClaimQuellenfaelligkeit({
        owner: "synthetisch", leaseMs: 10000
      }));
      assert.equal(fetch.mock.callCount(), 1);
      assert.deepEqual(ergebnis.auftraege, auftraege ?? []);
      assert.equal(ergebnis.verfuegbar, auftraege !== null);
      if (auftraege === null) assert.equal(ergebnis.grund, "quellenclaim-nicht-bestaetigt");
      assert.equal(f.aktiv().length, marker);
    });
  }
});

test("Endquittung löst ausschließlich den exakt nachgelesenen Schreibversuch", async t => {
  for (const [name, korrekt, weitererVersuch] of [
    ["exakte Endquittung nach Gateway-503", true, false],
    ["abweichende Endquittung nach Gateway-503", false, false],
    ["offener Start derselben Laufzeile trotz exakter Endquittung", true, true]
  ]) {
    await t.test(name, async unter => {
      const f = fixture(unter);
      const storage = speicherFixture(unter);
      const eintrag = quellenEndquittung();
      const aufrufe = [];
      let zeile;
      unter.mock.method(globalThis, "fetch", async (ziel, opts) => {
        const url = new URL(ziel);
        assert.equal(url.origin, "https://wartung.test.invalid");
        if (url.pathname !== "/rest/v1/process_runs") {
          // Der nachgelagerte Fehlerlog erhält eine bestätigte Ablehnung.
          return new Response(null, { status: 400 });
        }
        aufrufe.push(opts.method || "GET");
        if (opts.method === "POST") {
          zeile = JSON.parse(opts.body);
          return new Response("synthetischer Gateway-Ausfall", { status: 503 });
        }
        assert.equal(url.searchParams.get("run_id"), "eq." + eintrag.runId);
        assert.equal(url.searchParams.get("process"), "eq." + eintrag.process);
        return Response.json([korrekt ? zeile : { ...zeile, duration_ms: zeile.duration_ms + 1 }]);
      });
      const ende = await wartung.arbeiten("quellenlauf", async () => {
        if (weitererVersuch) {
          const start = await storage.schreibeWarteschlangenLaufquittung({
            ...eintrag, status: "running", finishedAt: null, durationMs: null
          });
          assert.equal(start.ok, false);
        }
        return storage.schreibeWarteschlangenLaufquittung(eintrag);
      });
      assert.equal(ende.abgleich.bestaetigt, korrekt);
      assert.equal(ende.ok, korrekt);
      assert.deepEqual(aufrufe, weitererVersuch ? ["POST", "POST", "GET"] : ["POST", "GET"]);
      assert.equal(f.aktiv().length, korrekt && !weitererVersuch ? 0 : 1);
    });
  }
});

test("Quellenlauf hält den Marker bei ausdrücklich abgelehnter Endquittung auch direkt", async t => {
  for (const [name, verschachtelt, endeBestaetigt] of [
    ["direkte Wiederaufnahme ohne Endquittung", false, false],
    ["regulärer verschachtelter Lauf ohne Endquittung", true, false],
    ["direkter Lauf mit bestätigter leerer Endantwort", false, true]
  ]) {
    await t.test(name, async unter => {
      const f = fixture(unter);
      const storage = speicherFixture(unter);
      const arbeitsfenster = require("../lib/helmut/quellen-arbeitsfenster");
      const { quellenlauf } = require("../worker");
      const eintrag = quellenEndquittung();
      const status = [];
      unter.mock.method(globalThis, "fetch", async (ziel, opts) => {
        const url = new URL(ziel);
        assert.equal(url.origin, "https://wartung.test.invalid");
        if (url.pathname !== "/rest/v1/process_runs") return new Response(null, { status: 400 });
        assert.equal(opts.method, "POST");
        const zeile = JSON.parse(opts.body);
        status.push(zeile.status);
        return new Response(null, { status: zeile.status === "running" || endeBestaetigt ? 204 : 400 });
      });
      unter.mock.method(arbeitsfenster, "fuehreAus", async () => {
        assert.equal(f.aktiv().length, 1);
        const start = await storage.schreibeWarteschlangenLaufquittung({
          ...eintrag, status: "running", finishedAt: null, durationMs: null
        });
        const ende = await storage.schreibeWarteschlangenLaufquittung(eintrag);
        return { lauftelemetrie: { start: start.ok, ende: ende.ok } };
      });
      const ergebnis = await (verschachtelt ? wartung.arbeiten("worker-slot", () => quellenlauf()) : quellenlauf());
      assert.deepEqual(status, ["running", "success"]);
      assert.deepEqual(ergebnis.lauftelemetrie, { start: true, ende: endeBestaetigt });
      assert.equal(f.aktiv().length, endeBestaetigt ? 0 : 1);
    });
  }
});

for (const [fehler, fetchAntwort, meldung] of [
  ["HTTP 503", async () => new Response("vorübergehend", { status: 503 }), /failed \(503\)/],
  ["Frist nach Versand", async (_url, { signal }) => {
    await once(signal, "abort");
    throw signal.reason;
  }, /timed out/]
]) {
  test(`lesende Monitor-RPCs behalten bei ${fehler} keinen Schreibmarker`, async t => {
    const f = fixture(t);
    const transport = t.mock.method(globalThis, "fetch", fetchAntwort);
    const { performSupabaseFetch } = require("../lib/helmut/storage-transport")
      .bindeSupabaseTransport({ briefingLeseDiagnose: { beginne() {}, antwort() {}, bindeTimeout() {} } });
    const probe = (endpoint, method) => wartung.arbeiten("producer", () => assert.rejects(
      performSupabaseFetch(endpoint, {}, { method, timeoutMs: 25 }, "http://127.0.0.1"), meldung
    ));
    for (const name of ["helmut_job_metrics", "helmut_jobs_blockiert", "helmut_verstehen_kennzahlen"]) {
      await probe("/rest/v1/rpc/" + name, "POST");
      assert.deepEqual(f.aktiv(), [], name);
    }
    await probe("/rest/v1/helmut_jobs", "GET");
    assert.deepEqual(f.aktiv(), []);
    await probe("/rest/v1/rpc/helmut_enqueue_job", "POST");
    assert.equal(f.aktiv().length, 1);
    await probe("/rest/v1/rpc/helmut_job_metrics", "PATCH");
    assert.equal(f.aktiv().length, 2);
    assert.equal(transport.mock.callCount(), 6);
  });
}

test("abgebrochene GoTrue-Antwort mit HTTP 200 hält nur bei der Mutation den Arbeitsmarker", async t => {
  const f = fixture(t);
  const { createSupabaseAuth } = require("../lib/helmut/op03-supabase-auth");
  const authUserId = "00000000-0000-4000-8000-000000000001";
  const methoden = [];
  const auth = createSupabaseAuth({
    baseUrl: "http://127.0.0.1:8899", publishableKey: "synthetisch", serviceKey: "synthetisch",
    fetchImpl: async (ziel, { method }) => {
      methoden.push([method, new URL(ziel).pathname]);
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('{"id":'));
          controller.error(Error("synthetischer Antwortabbruch"));
        }
      }), { status: 200 });
    }
  });
  const unlesbar = { code: "op03-auth-response-invalid" };
  await assert.rejects(wartung.arbeiten("op03", () => auth.provision({
    authUserId, email: "fixture@example.invalid", accountId: "synthetisch"
  })), unlesbar);
  assert.deepEqual(f.aktiv(), []);
  await assert.rejects(wartung.arbeiten("op03", () => auth.setRecoveryPassword({
    session: { authUserId, accessToken: "synthetisch" }, authUserId,
    password: "Neue aktive lokale Testphrase", revokeAllSessions: true
  })), unlesbar);
  assert.deepEqual(methoden, [["GET", "/admin/users/" + authUserId], ["PUT", "/user"]]);
  assert.equal(f.aktiv().length, 1);
});

test("Direkteinstieg verweigert ohne Wartungsprotokoll vor listen() den Start", async t => {
  assert.equal(fs.existsSync("/var/lib/helmut-release"), false,
    "Test setzt fehlendes Host-Wartungsverzeichnis voraus");
  const skript = path.join(__dirname, "hetzner-app-direkt.js");
  const wurzel = path.join(__dirname, "..");
  for (const [name, modus, extra] of [
    ["App", [], {}],
    ["Probe", ["--release-probe"], {}],
    ["Listener", ["--briefing-betrieb"], { CRON_SECRET: "synthetischer-wartungstest" }]
  ]) {
    await t.test(name, async unter => {
      const port = await new Promise((resolve, reject) => {
        const probe = http.createServer();
        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", () => {
          const adresse = probe.address();
          probe.close(() => resolve(adresse.port));
        });
      });
      const env = {
        ...process.env, NODE_ENV: "production", HELMUT_AUTH_MODE: "accounts",
        HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_PUBLIC_URL: "https://app.example.invalid",
        HELMUT_CANONICAL_HOST: "app.example.invalid", HELMUT_MAIL_TRANSPORT: "off",
        PORT: String(port), ...extra
      };
      for (const key of ["HELMUT_RELEASE_WARTUNG", "OPENAI_API_KEY", "VERCEL", "VERCEL_ENV",
        "VERCEL_URL", "HELMUT_OP03_LOCAL"]) delete env[key];
      if (modus[0] !== "--briefing-betrieb") delete env.CRON_SECRET;
      const child = spawn(process.execPath, [skript, ...modus], {
        cwd: wurzel, env, stdio: ["ignore", "pipe", "pipe"]
      });
      unter.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
      let ausgabe = "";
      child.stdout.on("data", chunk => { ausgabe += chunk; });
      child.stderr.on("data", chunk => { ausgabe += chunk; });
      let timer;
      const ergebnis = await Promise.race([
        once(child, "exit").then(([code]) => ({ code })),
        new Promise(resolve => { timer = setTimeout(() => resolve({ lauschte: true }), 2500); })
      ]);
      clearTimeout(timer);
      assert.ok(!ergebnis.lauschte, `${name}: Direkteinstieg lauschte trotz fehlendem Protokoll`);
      assert.notEqual(ergebnis.code, 0, `${name}: Start ohne Wartungsprotokoll darf nicht gelingen`);
      assert.match(ausgabe, /Wartungsprotokoll des Hosts fehlt/);
      assert.doesNotMatch(ausgabe, /lauscht ausschließlich/);
    });
  }
});

const recoveryId = "00000000-0000-4000-8000-000000000001";
for (const [fall, schreibantwort, erwartet] of [
  ["leerer HTTP-200-Beleg", () => Response.json({}), null],
  ["fremder HTTP-200-Beleg", () => Response.json({ id: "00000000-0000-4000-8000-000000000002" }), null],
  ["gebundener HTTP-200-Beleg", () => Response.json({ id: recoveryId }), { authUserId: recoveryId }],
  ["bestätigtes gleiches Passwort", () => new Response(null, {
    status: 422, headers: { "x-sb-error-code": "same_password" }
  }), { authUserId: recoveryId, unchanged: true }]
]) {
  test(`GoTrue-Recovery: ${fall}`, async t => {
    const f = fixture(t);
    const { createSupabaseAuth } = require("../lib/helmut/op03-supabase-auth");
    const aufrufe = [];
    const auth = createSupabaseAuth({
      baseUrl: "http://127.0.0.1:8899", publishableKey: "synthetisch",
      fetchImpl: async (ziel, { method }) => {
        const url = new URL(ziel);
        aufrufe.push([method, url.pathname + url.search]);
        return method === "PUT" ? schreibantwort() : new Response(null, { status: 204 });
      }
    });
    const wechsel = wartung.arbeiten("op03", () => auth.setRecoveryPassword({
      session: { authUserId: recoveryId, accessToken: "synthetisch" },
      authUserId: recoveryId, password: "Neue aktive lokale Testphrase", revokeAllSessions: true
    }));
    if (erwartet) {
      assert.deepEqual(await wechsel, erwartet);
      assert.deepEqual(aufrufe, [["PUT", "/user"], ["POST", "/logout?scope=global"]]);
      assert.deepEqual(f.aktiv(), []);
    } else {
      await assert.rejects(wechsel, { code: "op03-recovery-binding-invalid" });
      assert.deepEqual(aufrufe, [["PUT", "/user"]]);
      assert.equal(f.aktiv().length, 1, "Wirkung des Passwortschreibens ist ungeklärt");
    }
  });
}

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

function quellenstatusFixture(t, antworten) {
  const f = fixture(t); speicherFixture(t);
  const fetchVorher = globalThis.fetch, fehlerVorher = console.error, aufrufe = []; console.error = () => {};
  t.after(() => { globalThis.fetch = fetchVorher; console.error = fehlerVorher; });
  let zeile = null;
  globalThis.fetch = async (url, options) => {
    const methode = options.method || "GET", daten = options.body && JSON.parse(options.body).data; aufrufe.push(methode);
    return antworten({ methode, daten, lies: () => zeile, setze: wert => { zeile = wert; } })
      || Response.json(zeile ? [{ id: "main-quellen-leerlauf-hetzner", data: zeile }] : []);
  };
  const startMs = Date.parse("2027-01-02T12:30:05Z");
  const schreibe = () => wartung.arbeiten("worker-tick", () => require("../lib/helmut/quellen-leerlauf").schreibe({
    startMs, jetztMs: startMs + 1000, instanz: "1".repeat(12), prozessStartMs: startMs - 60000,
    env: { HELMUT_EXEC_LOCATION: "hetzner-de", HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_COMMIT_SHA: "a".repeat(40) } }));
  return { ...f, aufrufe, schreibe };
}

test("unklarer Quellenstatus: Nachlesen klärt den Ausgang, sonst bleibt der Marker", async t => {
  for (const [name, stand, gespeichert, marker] of [
    ["angekommen", d => d, true, 0],
    ["durch jüngeren Stand überholt", d => ({ ...d, beobachtetAm: "2027-01-02T12:31:00.000Z", instanz: "2".repeat(12) }), false, 0],
    ["älterer Stand, Anfrage kann noch unterwegs sein", d => ({ ...d, beobachtetAm: "2027-01-02T12:15:00.000Z" }), false, 1],
    ["andere Instanz zum selben Zeitpunkt", d => ({ ...d, instanz: "2".repeat(12) }), false, 1],
    ["keine Zeile", () => null, false, 1]
  ]) await t.test(name, async t => {
    const f = quellenstatusFixture(t, ({ methode, daten, setze }) => {
      if (methode !== "PATCH") return null;
      setze(stand(daten)); return new Response("{}", { status: 520 });
    });
    assert.equal(await f.schreibe(), gespeichert); assert.equal(f.aktiv().length, marker);
    assert.deepEqual(f.aufrufe, ["PATCH", "GET"], "Kein zweiter Schreibversuch");
  });
});

test("Datenbankneustart am 02.01.2027: 521 auf den Quellenstatus hinterlässt keinen Marker", async t => {
  let fehler = 2;
  const f = quellenstatusFixture(t, ({ methode, daten, setze }) => {
    if (fehler-- > 0) return new Response("{}", { status: 521 });
    if (methode === "PATCH") setze(daten);
    return null;
  });
  assert.equal(await f.schreibe(), true); assert.deepEqual(f.aktiv(), []);
  assert.deepEqual(f.aufrufe, ["PATCH", "PATCH", "PATCH"]);
});

test("ein alter Marker und ein lange geschlossenes Tor werden erkannt, laufende Arbeit nicht", async t => {
  const f = fixture(t), jetzt = Date.now(), alt = new Date(jetzt - 61 * 60000);
  await wartung.arbeiten("laeuft", async () => assert.equal(wartung.alterMarkerSeit(jetzt), null));
  assert.equal(wartung.torSeitLangemZu(jetzt), false);
  fs.writeFileSync(path.join(f.arbeit, "worker-tick-1-x"), ""); fs.utimesSync(path.join(f.arbeit, "worker-tick-1-x"), alt, alt);
  assert.equal(Math.round(wartung.alterMarkerSeit(jetzt) / 1000), Math.round(alt.getTime() / 1000));
  fs.writeFileSync(f.tor, ""); assert.equal(wartung.torSeitLangemZu(jetzt), false, "Ein normaler Release dauert Minuten");
  fs.utimesSync(f.tor, alt, alt); assert.equal(wartung.torSeitLangemZu(jetzt), true);
  // Worker schreibt den Zeitpunkt, Überwachung und Verwaltung lesen ihn aus derselben Zeile.
  let data;
  const leerlauf = require("../lib/helmut/quellen-leerlauf"), startMs = Date.parse("2027-01-02T12:30:05Z");
  const env = { HELMUT_EXEC_LOCATION: "hetzner-de", HELMUT_CRAWL_EXECUTOR: "hetzner", HELMUT_COMMIT_SHA: "a".repeat(40) };
  const request = async (url, o) => { if (o.method === "PATCH") data = JSON.parse(o.body).data; return [{ id: "main-quellen-leerlauf-hetzner", data }]; };
  for (const seit of [alt.getTime(), null]) {
    assert.equal(await leerlauf.schreibe({ startMs, jetztMs: startMs + 1000, instanz: "1".repeat(12), prozessStartMs: startMs - 60000, env, request, leseMarker: () => seit }), true);
    assert.equal(await leerlauf.alterMarkerSeit({ env, request }), seit && new Date(seit).toISOString());
  }
});

test("bleibt das Tor lange zu, meldet die Technikprüfung genau das einmal", async t => {
  const f = fixture(t), stand = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-alarmstand-")), gesendet = [];
  const server = http.createServer(async (req, res) => { let text = ""; for await (const teil of req) text += teil; gesendet.push(JSON.parse(text)); res.end("{}"); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.close(); fs.rmSync(stand, { recursive: true, force: true }); });
  const pruefe = async () => {
    const kind = spawn(process.execPath, [path.join(__dirname, "health-watch-check.js"), "betrieb"], { stdio: "ignore", env: { PATH: process.env.PATH,
      HELMUT_RELEASE_WARTUNG: f.basis, STATE_DIRECTORY: stand, HELMUT_MONITORING_WEBHOOK_URL: `http://127.0.0.1:${server.address().port}/alarm` } });
    return (await once(kind, "exit"))[0];
  };
  fs.writeFileSync(f.tor, "");
  assert.equal(await pruefe(), 0); assert.equal(gesendet.length, 0, "Während eines Releases bleibt es still");
  const alt = new Date(Date.now() - 61 * 60000); fs.utimesSync(f.tor, alt, alt);
  assert.equal(await pruefe(), 1); await pruefe();
  assert.equal(gesendet.filter(n => n.event_type === "alarm").length, 1);
  assert.match(gesendet[0].text, /Die Überwachung selbst konnte nicht prüfen/);
});
