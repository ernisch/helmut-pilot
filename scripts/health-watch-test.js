"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const test = require("node:test");
const { BEFUNDE: B, VERSION } = require("../lib/helmut/betriebsmonitor");
const { run } = require("./health-watch-check");

const winter = new Date("2026-12-12T06:36:00Z");
function laeufe({ crawl = {}, pipeline = null } = {}) {
  const frisch = {
    status: "success", regulaer: true, abschlussUnauffaellig: true,
    startedAt: "2026-12-12T06:30:00Z", createdAt: "2026-12-12T06:31:00Z"
  };
  return {
    "warteschlange-crawl": crawl === null ? null : { ...frisch, ...crawl },
    "warteschlange-pipeline": pipeline === null ? null : { ...frisch, ...pipeline }
  };
}

const monitor = require("../lib/helmut/morgenmonitor");
const json = (data, status = 200) => Response.json(data, { status });
const gruen = { version: VERSION, modus: "morgen", morgen: "geprueft", ok: true, befunde: [] };
const env = { SUPABASE_URL: "https://lokal.invalid", SUPABASE_SERVICE_ROLE_KEY: "nur-synthetisch",
  HELMUT_SCALABLE_PIPELINE: "on" };
const reservierung = { status: "reserviert", id: "00000000-0000-0000-0000-000000000001" };

test("Unabhängiger Prüfer sendet genau einen begrenzten Morgenabruf", async () => {
  let aufrufe = 0;
  const result = await run({ cronSecret: "lokaler-testschluessel", fetch: async (target, options) => {
    aufrufe++;
    assert.equal(new URL(target).pathname, "/api/cron/betriebsmonitor");
    assert.equal(new URL(target).search, "?morgen=1");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer lokaler-testschluessel");
    assert.equal(options.body, undefined);
    return json(gruen);
  } });
  assert.equal(aufrufe, 1);
  assert.deepEqual(result, { ok: true, befunde: [] });
});

test("Ausfall, ausgeschöpftes Kontingent und Fremdtext erzeugen nur feste Meldungen", async () => {
  for (const [antwort, erwartet] of [
    [() => { throw Error("vertrauliches Detail"); }, "monitor-nicht-erreichbar"],
    [() => json({ intern: "vertraulich" }, 429), "monitor-kontingent-erreicht"],
    [() => json({ ...gruen, version: 1 }), "monitor-antwort-unbestimmt"],
    [() => json({ ...gruen, ok: false, befunde: ["privater Text"] }), "monitor-antwort-unbestimmt"]
  ]) {
    let aufrufe = 0;
    const r = await run({ cronSecret: "lokaler-testschluessel", fetch: async () => { aufrufe++; return antwort(); } });
    assert.equal(aufrufe, 1);
    assert.deepEqual(r, { ok: false, befunde: [erwartet] });
  }
  assert.deepEqual(await run({ baseUrl: "https://nutzer:token@example.invalid/", fetch: () => assert.fail() }),
    { ok: false, befunde: ["monitor-herkunft-ungueltig"] });
});

test("Datenbanktransport hat zwei feste Aufrufe, keine Umleitung und kein Wiederholen", async () => {
  const snapshot = { status: "ok", zeit: winter.toISOString(),
    morgen: { mandate: 1, fehlt: 0, ungebunden: 0, verspaetet: 0, quellenOffen: 0,
      quellenBestaetigt: 1, vollstaendigerLauf: true },
    queue: { blockiert: 0, metrics: { wartend: 0, laufend: 0, aktive_leases: 0,
      endgueltig_fehler: 0, erledigt_im_zeitraum: 0, aeltester_offener_s: 0,
      max_mandatswartezeit_s: 0, ueberfaellige_mandate_wartezeit: 0 } },
    laeufe: laeufe(), analyseOffen: false, serverfehler: false };
  for (const [eingang, ausgang] of [
    [snapshot, []],
    [{ ...snapshot, serverfehler: true, analyseOffen: true,
      morgen: { ...snapshot.morgen, verspaetet: 1, quellenOffen: 1, quellenBestaetigt: 0, vollstaendigerLauf: false } },
    [B.ausgabeSpaet, B.casOffen, B.paketTeilweise, B.quellenOffen, B.serverFehler]],
    [{ ...snapshot, laeufe: laeufe({ crawl: { startedAt: "2026-12-12T04:40:00Z" },
      pipeline: { status: "running", startedAt: "2026-12-12T06:28:00Z", createdAt: null } }),
      morgen: { ...snapshot.morgen, fehlt: 1, quellenBestaetigt: 0, vollstaendigerLauf: false } },
    [B.laufAlt, B.pipelineHaengt, B.ausgabeFehlt, B.paketTeilweise, B.quellenUnbekannt]]
  ]) {
    const aufrufe = [];
    const result = await monitor.lese({ env, fetch: async (url, opts) => {
      aufrufe.push(new URL(url).pathname);
      assert.equal(opts.method, "POST");
      assert.equal(opts.redirect, "error");
      assert.ok(opts.signal instanceof AbortSignal);
      if (aufrufe.length === 1) return json(reservierung);
      assert.equal(JSON.parse(opts.body).p_reservierung, reservierung.id);
      return json(eingang);
    } });
    assert.deepEqual(aufrufe, ["/rest/v1/rpc/helmut_morgenmonitor_reservieren", "/rest/v1/rpc/helmut_morgenmonitor_lesen"]);
    assert.deepEqual(result.body.befunde, ausgang.sort());
  }
  for (const status of ["tageslimit", "periodenlimit", "keine-periode", "belegt"]) {
    let aufrufe = 0;
    const r = await monitor.lese({ env, fetch: async () => { aufrufe++; return json({ status }); } });
    assert.equal(aufrufe, 1);
    assert.equal(r.status, status.endsWith("limit") ? 429 : 503);
  }
  let aufrufe = 0;
  await assert.rejects(monitor.lese({ env, fetch: async () => {
    aufrufe++;
    if (aufrufe === 1) return json(reservierung);
    const strom = new ReadableStream({ start(c) {
      c.enqueue(new Uint8Array(4096)); c.enqueue(new Uint8Array(1)); c.close();
    } });
    return new Response(strom, {headers: {"content-type": "application/json"}});
  } }), /antwortlimit/);
  assert.equal(aufrufe, 2);
});

test("HTTP-Pfad sperrt Altweg, Bearer- und Header-Umgehung und fordert das Aktivierungsflag", async () => {
  const konto = require("../lib/helmut/accounts");
  const handler = require("../server");
  const altLese = monitor.lese;
  const altFehler = konto.recordSystemError;
  const variablen = {
    CRON_SECRET: "nur-loopback-test", HELMUT_HEALTH_WATCH_ACTIVE: "0", HELMUT_V3_STORE: "on",
    HELMUT_PROFILE_DB_MODE: "on", HELMUT_PROFILE_DB_EXCLUSIVE: "on",
    SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY
  };
  const vorher = Object.fromEntries(Object.keys(variablen).map(k => [k, process.env[k]]));
  Object.assign(process.env, variablen);
  let reads = 0, writes = 0;
  konto.recordSystemError = async () => { writes++; };
  monitor.lese = async () => {
    reads++;
    if (reads > 1) throw Error("vertrauliches Detail");
    return { status: 200, body: gruen };
  };
  const server = http.createServer(handler);
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const target = "http://127.0.0.1:" + server.address().port + "/api/cron/betriebsmonitor";
    const posten = { method: "POST", headers: { Authorization: "Bearer nur-loopback-test" } };
    assert.equal((await fetch(target + "?secret=nur-loopback-test")).status, 403);
    assert.equal((await fetch(target, { headers: posten.headers })).status, 405);
    assert.equal((await fetch(target + "?morgen=1&morgen=1", posten)).status, 400);
    assert.equal((await fetch(target + "?morgen=1", { ...posten, body: "1" })).status, 400);
    assert.equal((await fetch(target + "?morgen=1", { ...posten, headers: { ...posten.headers, "x-test": "x".repeat(4096) } })).status, 400);
    assert.equal((await fetch(target + "?morgen=1", posten)).status, 503);
    process.env.HELMUT_HEALTH_WATCH_ACTIVE = "1";
    process.env.HELMUT_PROFILE_DB_EXCLUSIVE = "off";
    assert.equal((await fetch(target + "?morgen=1", posten)).status, 503);
    assert.equal(reads, 0);
    process.env.HELMUT_PROFILE_DB_EXCLUSIVE = "on";
    const ok = await fetch(target + "?morgen=1", posten);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.deepEqual(await ok.json(), gruen);
    const fehler = await fetch(target + "?morgen=1", posten);
    assert.equal(fehler.status, 503);
    assert.deepEqual(await fehler.json(), { ok: false, grund: "monitor-nicht-lesbar" });
    assert.equal(writes, 0);
  } finally {
    monitor.lese = altLese;
    konto.recordSystemError = altFehler;
    for (const [key, wert] of Object.entries(vorher)) {
      if (wert === undefined) delete process.env[key];
      else process.env[key] = wert;
    }
    await new Promise(resolve => server.close(resolve));
  }
});

test("Workflow hat keinen aktiven Zeitplan und der manuelle Job besitzt keinen Produktionsschlüssel", () => {
  const workflow = fs.readFileSync(require.resolve("../.github/workflows/health-watch.yml"), "utf8");
  assert.doesNotMatch(workflow, /^\s*schedule\s*:/m);
  const [manuell, geplant] = workflow.split(/^  betriebsbeobachtung:/m);
  assert.match(manuell, /github\.event_name == 'workflow_dispatch'/);
  assert.match(manuell, /scripts\/lokal\.js -- node --test scripts\/health-watch-test\.js/);
  assert.doesNotMatch(manuell, /secrets\.|https?:\/\//);
  assert.match(geplant, /github\.event_name == 'schedule' && github\.ref == 'refs\/heads\/main' && vars\.HELMUT_HEALTH_WATCH_ACTIVE == '1'/);
});
