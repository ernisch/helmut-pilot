"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

module.exports = async function probe({ root, uhr }) {
  const schutz = require(path.join(root, "scripts/lokaler-netzschutz"));
  const localRest = process.env.SUPABASE_URL;
  assert.match(localRest, /^http:\/\/127\.0\.0\.1:\d+$/);
  const env = { ...process.env };
  const fixtureEnv = {};
  for (const key of schutz.PRODUCTION_KENNUNGEN) {
    if (env[key] !== undefined) fixtureEnv[key] = env[key];
    delete env[key];
  }
  fixtureEnv.HELMUT_SOURCE_MODE = env.HELMUT_SOURCE_MODE;
  env.HELMUT_SOURCE_MODE = "off";
  env.HELMUT_TEST_ROOT = root;
  const start = (wiederaufnahme) => new Promise((resolve, reject) => {
    env.HELMUT_TEST_WORKER_CONFIG = Buffer.from(JSON.stringify({ rest: localRest, env: fixtureEnv, zeit: uhr.now() })).toString("base64");
    const child = fork(path.join(root, "worker.js"), [], { cwd: root, env,
      execArgv: ["--import", pathToFileURL(path.join(root, "scripts/lokal-umgebung/worker-prozess-fixture.mjs")).href],
      stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let text = "", lines = "", seen = null, ende = null, blockiert = false, fortgesetzt = false, wartet = false;
    const entscheide = () => {
      if (!wartet) return;
      if (seen) { wartet = false; child.kill("SIGTERM"); }
      else if (wiederaufnahme && blockiert && !fortgesetzt) {
        wartet = false; fortgesetzt = true; child.send("naechster-regeltermin");
      }
    };
    const timeout = setTimeout(() => child.kill("SIGKILL"), 120000);
    child.stdout.on("data", chunk => {
      text += chunk;
      lines += chunk;
      const fertig = lines.split("\n"); lines = fertig.pop();
      for (const line of fertig) {
        try {
          const row = JSON.parse(line);
          if (row.ereignis === "quellenfenster") {
            if (row.grund === "arbeitsfenster-belegt-oder-unbekannt") blockiert = true;
            if (row.gestartet && row.ok) seen = row;
          }
        } catch {}
      }
      entscheide();
    });
    child.stderr.on("data", chunk => { text += chunk; });
    child.on("message", msg => {
      if (msg.art === "fixture-ende") ende = msg;
      if (msg.art === "worker-wartet") { wartet = true; entscheide(); }
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timeout);
      try {
        assert.equal(code, 0, `Worker-Abbruch ${signal}: ${text.slice(-1200)}`);
        assert(seen?.gestartet && seen?.ok && seen?.quittungGespeichert && seen.laufId, `Workerlauf fehlt: ${text.slice(-1200)}`);
        if (wiederaufnahme) assert(blockiert && fortgesetzt, "Leaseschutz und automatischer Folgetermin fehlen");
        assert.match(text, /weckVersand=0\/0/, "Dispatcher darf keine Nachricht vergeben oder senden");
        assert(ende && ende.unbekannt.length === 0, "Fixtureziel oder geregelter Neustopp fehlt");
        uhr.setze(ende.zeit);
        resolve({ pid: child.pid, lauf: seen });
      } catch (error) { reject(error); }
    });
  });
  const erster = await start(false);
  const zweiter = await start(true);
  assert.notEqual(erster.pid, zweiter.pid);
  assert.notEqual(erster.lauf.laufId, zweiter.lauf.laufId);
  return { erster, zweiter };
};
