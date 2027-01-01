"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

module.exports = async function probe({ root, uhr, storage, woche = false }) {
  const schutz = require(path.join(root, "scripts/lokaler-netzschutz"));
  const rest = process.env.SUPABASE_URL;
  assert.match(rest, /^http:\/\/127\.0\.0\.1:\d+$/);
  const env = { ...process.env }, fixtureEnv = {};
  for (const key of schutz.PRODUCTION_KENNUNGEN) {
    if (env[key] !== undefined) fixtureEnv[key] = env[key];
    delete env[key];
  }
  fixtureEnv.HELMUT_SOURCE_MODE = env.HELMUT_SOURCE_MODE;
  env.HELMUT_SOURCE_MODE = "off";
  env.HELMUT_TEST_ROOT = root;
  let push = 0, pushKontrollen = 0;
  const abrufe = [], modellarbeit = [], injiziert = [];
  const zeilen = async filter => storage.supabaseRequest("/rest/v1/helmut_jobs?" + new URLSearchParams({
    ...filter, select: "id,job_type,status,attempts,lease_owner,lease_expires_at,first_due_at,payload", limit: "20" }));
  const nachId = async id => { const r = await zeilen({ id: `eq.${id}` }); assert.equal(r.length, 1); return r[0]; };
  const start = (unterbrechen, erwartet) => new Promise((resolve, reject) => {
    const config = Buffer.from(JSON.stringify({ rest, env: fixtureEnv, zeit: uhr.now(), unterbrechen, woche })).toString("base64");
    const child = fork(path.join(root, "worker.js"), [], { cwd: root, env: { ...env, HELMUT_TEST_WORKER_CONFIG: config },
      execArgv: ["--import", pathToFileURL(path.join(root, "scripts/lokal-umgebung/worker-prozess-fixture.mjs")).href],
      stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let ausgabe = "", lines = "", fenster = null, ende = null, wartet = false, ausgeloest = false, claim = null, fehler = null;
    const timeout = setTimeout(() => child.kill("SIGKILL"), 120000);
    const stop = () => { if (wartet && fenster && !ausgeloest) { ausgeloest = true; child.kill("SIGTERM"); } };
    child.stdout.on("data", chunk => {
      ausgabe += chunk; lines += chunk;
      const fertig = lines.split("\n"); lines = fertig.pop();
      for (const line of fertig) try { const r = JSON.parse(line); if (r.ereignis === "quellenfenster") fenster = r; } catch {}
      stop();
    });
    child.stderr.on("data", chunk => { ausgabe += chunk; });
    child.on("message", msg => {
      abrufe.push(...(msg.abrufe || [])); modellarbeit.push(...(msg.modellarbeit || [])); injiziert.push(...(msg.injiziert || []));
      if (msg.art === "fake-push") { if (msg.kontrolle) pushKontrollen++; else push++; }
      if (msg.art === "fixture-ende") ende = msg;
      if (msg.art === "worker-wartet") { wartet = true; stop(); }
      if (msg.art === "quellenantwort-wartet") (async () => {
        const rows = await zeilen({ job_type: "eq.source_fetch", status: "eq.laeuft" });
        const dip = rows.filter(r => r.payload?.quelle?.id === "dip");
        assert.equal(dip.length, 1, "Rendezvous muss genau einen beanspruchten DIP-Auftrag binden");
        claim = dip[0];
        assert(claim.lease_owner && Date.parse(claim.lease_expires_at) > msg.zeit && claim.attempts >= 1);
        const vorher = await storage.supabaseRequest("/rest/v1/helmut_store?" + new URLSearchParams({
          id: `eq.main-quellenfaelligkeit-${claim.id}`, select: "id" }));
        assert.equal(vorher.length, 0, "Vor dem Abbruch darf noch keine Quellenquittung vorliegen");
        uhr.setze(msg.zeit);
        child.kill("SIGKILL");
      })().catch(error => { fehler = error; child.kill("SIGKILL"); });
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timeout);
      try {
        if (fehler) throw fehler;
        if (unterbrechen) { assert(claim && signal === "SIGKILL", `Claim oder Abbruch fehlt: ${ausgabe.slice(-800)}`); return resolve({ claim }); }
        assert.equal(code, 0, `Worker-Abbruch ${signal}: ${ausgabe.slice(-800)}`);
        assert(fenster && ende, `Regeltermin fehlt: ${ausgabe.slice(-800)}`);
        if (erwartet === "gesperrt") assert.equal(fenster.grund, "arbeitsfenster-belegt-oder-unbekannt");
        else assert(fenster.gestartet && fenster.ok && fenster.quittungGespeichert);
        uhr.setze(ende.zeit);
        resolve({ fenster });
      } catch (error) { reject(error); }
    });
  });
  const { claim } = await start(true);
  const nachAbbruch = await nachId(claim.id);
  assert.equal(nachAbbruch.status, "laeuft");
  assert.equal(nachAbbruch.lease_owner, claim.lease_owner);
  const fremdClaim = await storage.jobQueueClaimById({ jobId: claim.id, owner: "fixture-vor-leaseablauf" });
  assert(fremdClaim.verfuegbar && !fremdClaim.uebernommen, "Aktive Auftragslease muss die Übernahme sperren");
  await start(false, "gesperrt");
  const vorAblauf = await nachId(claim.id);
  assert.equal(vorAblauf.status, "laeuft");
  assert.equal(vorAblauf.lease_owner, claim.lease_owner);
  const naechsterSlot = Math.ceil((Math.max(uhr.now() + 1, Date.parse(claim.lease_expires_at) + 1) + 360000) / 900000) * 900000;
  uhr.setze(naechsterSlot);
  await start(false, "fortgesetzt");
  const danach = await nachId(claim.id);
  assert.equal(danach.status, "erledigt", "Derselbe Auftrag wurde nach Leaseablauf nicht abgeschlossen");
  assert(danach.attempts > claim.attempts, "Übernahme desselben Auftrags nicht belegt");
  assert.deepEqual(danach.payload, claim.payload, "Auftragsbindung muss beim Wiederanlauf gleich bleiben");
  const belege = await storage.supabaseRequest("/rest/v1/helmut_store?" + new URLSearchParams({
    id: `eq.main-quellenfaelligkeit-${claim.id}`, select: "id,data" }));
  assert.equal(belege.length, 1, "Genau eine Quellenquittung erforderlich");
  assert(require(path.join(root, "lib/helmut/quellen-faelligkeit")).belegGueltig(belege[0].data,
    { id: claim.id, tenantId: null, firstDueAt: claim.first_due_at, payload: claim.payload }));
  assert.equal(push, 0, "Fake-Push darf nicht aufgerufen werden");
  assert.equal(pushKontrollen, 3, "Fake-Push-Zähler in jedem Worker positiv prüfen");
  return { id: claim.id, versuche: danach.attempts, push, abrufe, modellarbeit, injiziert };
};
