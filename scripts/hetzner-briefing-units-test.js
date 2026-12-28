"use strict";

// Statischer lokaler Vertrag für die vorbereiteten Hetzner-Diensteinheiten:
// getrennte App-/Briefing-Prozesse, Berliner Fenster, Exklusivität und
// gehärtete systemd-Vorgaben. Triggerprüfung über einen lokalen HTTP-Listener.
const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { briefingLaufGesperrt, konfiguration, ausgabeAntwort } = require("./hetzner-app-direkt");
const { ausgabeFaellig, zeiten } = require("../lib/helmut/quellen-tagesbetrieb");
const { berlinZeitpunkt } = require("../lib/helmut/briefing-frische");

const root = path.join(__dirname, "..");
const infra = path.join(root, "infra", "hetzner");

function lies(name) {
  return fs.readFileSync(path.join(infra, name), "utf8");
}

function einheit(name) {
  const sections = {};
  let aktuell = null;
  for (const roh of lies(name).split(/\r?\n/)) {
    const zeile = roh.trim();
    if (!zeile || zeile.startsWith("#") || zeile.startsWith(";")) continue;
    const kopf = /^\[([^\]]+)\]$/.exec(zeile);
    if (kopf) {
      aktuell = kopf[1];
      sections[aktuell] = sections[aktuell] || [];
      continue;
    }
    assert.ok(aktuell, name + ": Zeile außerhalb einer Sektion");
    sections[aktuell].push(zeile);
  }
  return sections;
}

function werte(sections, section, key) {
  return (sections[section] || [])
    .filter(zeile => zeile.startsWith(key + "="))
    .map(zeile => zeile.slice(key.length + 1));
}

function wert(sections, section, key, name) {
  const liste = werte(sections, section, key);
  assert.equal(liste.length, 1, `${name}: genau ein ${key} in [${section}]`);
  return liste[0];
}

function gemeinsameHaertung(name, sections) {
  const service = sections.Service || [];
  const identitaet = ["helmut-app.service", "helmut-app-probe.service"].includes(name) ? "deploy" : "helmut-briefing";
  for (const pflicht of [`User=${identitaet}`, `Group=${identitaet}`, "NoNewPrivileges=yes",
    "PrivateTmp=yes", "ProtectSystem=strict", "ProtectHome=read-only",
    "ProtectKernelTunables=yes", "ProtectKernelModules=yes", "ProtectControlGroups=yes",
    "RestrictSUIDSGID=yes", "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX", "LockPersonality=yes"]) {
    assert.ok(service.includes(pflicht), `${name}: ${pflicht} fehlt`);
  }
  assert.ok(!service.some(zeile => /^User=(root|0)$/.test(zeile)), `${name}: kein root`);
}

async function pruefeTrigger(teilstand) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-ausgabe-trigger-"));
  const sperre = path.join(state, "ausgabe-offen");
  let antwort;
  const listener = http.createServer((request, response) => {
    response.writeHead(antwort.status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(antwort.body));
  });
  try {
    await new Promise((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", resolve);
    });
    const ausfuehren = promisify(execFile);
    for (const [art, status, body, exit, gesperrt] of [
      ["lage", 200, teilstand, 0, false],
      ["morgen", 200, teilstand, 0, false],
      ["morgen", 200, { ...teilstand, ok: true, vollstaendig: true }, 0, false],
      ["morgen", 200, { ok: true, uebersprungen: true }, 0, false],
      ["morgen", 200, { ...teilstand, ausgabeAbgeschlossen: false }, 1, true],
      ["morgen", 200, { ...teilstand, ok: true, vollstaendig: true, ausgabeAbgeschlossen: false }, 1, true],
      ["lage", 200, { ...teilstand, lauftelemetrie: { gespeichert: false } }, 1, true],
      ["morgen", 503, teilstand, 1, true],
      ["morgen", 503, { ok: false, arbeitsstart: false, grund: "betriebsarbeit-nicht-begonnen" }, 1, false],
      ["morgen", 200, teilstand, 0, false]
    ]) {
      antwort = { status, body };
      const ergebnis = await ausfuehren(process.execPath,
        [path.join(__dirname, "hetzner-app-direkt.js"), "--briefing-lauf", art], {
          env: { ...process.env, STATE_DIRECTORY: state, PORT: String(listener.address().port),
            CRON_SECRET: "lokaler-trigger-test" }, timeout: 5000
        }).then(result => ({ ...result, code: 0 }), error => error);
      assert.equal(ergebnis.code, exit, `${art}/${status}: Exitcode zur Quittung ${ergebnis.stdout}`);
      assert.deepEqual(JSON.parse(ergebnis.stdout), ausgabeAntwort(status, body));
      assert.equal(fs.existsSync(sperre), gesperrt);
      if (gesperrt) fs.rmdirSync(sperre);
    }
  } finally {
    listener.close();
    fs.rmSync(state, { recursive: true, force: true });
  }
}

async function main() {
  assert.ok(typeof process.env.NODE_OPTIONS === "string" && process.env.NODE_OPTIONS.includes("lokaler-netzschutz"),
    "Ausführung nur mit scripts/lokal.js");

  const app = einheit("helmut-app.service");
  gemeinsameHaertung("helmut-app.service", app);
  assert.equal(wert(app, "Service", "Type", "app"), "simple");
  // Release-Kennung und Assetversion kommen aus dem aktiven Release und überschreiben die Betreiber-Env.
  assert.deepEqual(werte(app, "Service", "EnvironmentFile"), ["/etc/helmut/app.env", "/opt/helmut/app/release.env"]);
  assert.equal(wert(app, "Service", "TimeoutStopSec", "app"), "60");
  const appStart = wert(app, "Service", "ExecStart", "app");
  assert.equal(appStart, "/usr/bin/node /opt/helmut/app/scripts/hetzner-app-direkt.js");
  assert.ok(!appStart.includes("--briefing"));
  assert.ok(!lies("helmut-app.service").includes("CRON_SECRET"), "App-Einheit enthält kein Cron-Secret");
  assert.ok(!lies("helmut-app.service").includes("OPENAI_API_KEY"), "App-Einheit enthält keinen OpenAI-Key");
  assert.ok(!/(^|\s)(Environment|EnvironmentFile)=.*(CRON_SECRET|OPENAI_API_KEY|VERCEL)/.test(lies("helmut-app.service")));
  assert.equal(wert(app, "Service", "Restart", "app"), "on-failure");

  const listener = einheit("helmut-briefing-listener.service");
  gemeinsameHaertung("helmut-briefing-listener.service", listener);
  assert.deepEqual(werte(listener, "Service", "EnvironmentFile"),
    ["/etc/helmut/briefing.env", "/opt/helmut/app/release.env"]);
  assert.equal(wert(listener, "Service", "ExecStart", "listener"),
    "/usr/bin/node /opt/helmut/app/scripts/hetzner-app-direkt.js --briefing-betrieb");
  assert.equal(wert(listener, "Service", "Restart", "listener"), "on-failure");
  const listenerEnv = {
    NODE_ENV: "production", HELMUT_AUTH_MODE: "accounts", HELMUT_CRAWL_EXECUTOR: "hetzner",
    PORT: "4382", CRON_SECRET: "synthetisch", HELMUT_SCALABLE_PIPELINE: "on"
  };
  assert.throws(() => konfiguration({ ...listenerEnv, HELMUT_NARRATIV_QUEUE: "an" }, true), /Warteschlange/);
  assert.deepEqual(konfiguration(listenerEnv, true), { host: "127.0.0.1:4382", port: 4382 });

  // Vorabprüfung: gleiche Härtung, nur lesender Probe-Einstieg und eigener Port.
  const probe = einheit("helmut-app-probe.service");
  gemeinsameHaertung("helmut-app-probe.service", probe);
  assert.deepEqual(werte(probe, "Service", "EnvironmentFile"),
    ["/etc/helmut/app.env", "/opt/helmut/candidate/release.env", "/etc/helmut/app-probe.env"]);
  assert.equal(wert(probe, "Service", "ExecStart", "probe"),
    "/usr/bin/node /opt/helmut/candidate/scripts/hetzner-app-direkt.js --release-probe");
  assert.equal(wert(probe, "Service", "Restart", "probe"), "no");
  assert.equal(probe.Install, undefined, "Prüfeinheit ohne [Install]");
  const updater = einheit("helmut-worker-deploy.service");
  assert.equal(wert(updater, "Service", "ExecStart", "updater"),
    "/usr/bin/python3 -I -B /usr/local/lib/helmut-worker-deploy/release-deploy.py");
  assert.ok(/install [^\n]*"\$source_dir\/release-deploy\.py"/.test(lies("install-worker-deploy.sh")),
    "Worker-Installer liefert den vom Dienst gestarteten Updater mit");
  for (const skript of ["install-release-deploy.sh", "migrate-release-layout.sh"]) {
    const inhalt = lies(skript);
    assert.ok(!/systemctl\s+(enable|start|stop|restart)/.test(inhalt), skript + " startet oder stoppt keine Dienste");
    assert.ok(!/(touch|install|>)[^\n]*release-deploy\.enabled/.test(inhalt), skript + " schaltet nichts frei");
  }

  const erwartet = {
    lage: [["06:45", "06:55"], "06:45"],
    morgen: [["07:10", "07:20"], "07:10"]
  };
  for (const art of ["lage", "morgen"]) {
    const serviceName = `helmut-briefing-${art}.service`;
    const timerName = `helmut-briefing-${art}.timer`;
    const service = einheit(serviceName);
    const timer = einheit(timerName);
    gemeinsameHaertung(serviceName, service);
    assert.equal(wert(service, "Service", "Type", serviceName), "oneshot");
    assert.equal(wert(service, "Service", "EnvironmentFile", serviceName), "/etc/helmut/briefing-trigger.env");
    assert.equal(wert(service, "Service", "StateDirectory", serviceName), "helmut-briefing");
    assert.equal(wert(service, "Service", "StateDirectoryMode", serviceName), "0700");
    const timeout = wert(service, "Service", "TimeoutStartSec", serviceName);
    assert.equal(timeout, "310s");
    const start = wert(service, "Service", "ExecStart", serviceName);
    assert.equal(start, `/usr/bin/node /opt/helmut/app/scripts/hetzner-app-direkt.js --briefing-lauf ${art}`,
      serviceName + ": exakter Ausgabelauf");
    assert.ok(!start.includes("sh -c") && !start.includes("CRON_SECRET"), serviceName + ": kein Shell-Wrapper oder Secret im Argument");
    assert.deepEqual(werte(service, "Unit", "Conflicts"), []);
    assert.ok(!/(^|\s)(Environment|EnvironmentFile)=.*CRON_SECRET/.test(lies(serviceName)),
      serviceName + ": Secret nur in geschützter Datei, nicht in der Unit");

    assert.equal(wert(timer, "Timer", "AccuracySec", timerName), "1s");
    assert.equal(wert(timer, "Timer", "Persistent", timerName), "false");
    assert.equal(wert(timer, "Timer", "Unit", timerName), serviceName);
    const kalender = werte(timer, "Timer", "OnCalendar");
    assert.deepEqual(kalender, erwartet[art][0].map(zeit => `*-*-* ${zeit}:00 Europe/Berlin`));
    assert.equal(wert(timer, "Install", "WantedBy", timerName), "timers.target");
  }

  // Die Timer treffen exakt die bestehenden Berliner Ausgabefenster (Winter und Sommer).
  for (const tag of ["2026-12-14", "2026-06-15"]) {
    const [lageUhr, lageStart] = erwartet.lage;
    const [morgenUhr, morgenStart] = erwartet.morgen;
    for (const zeit of lageUhr) {
      const [h, m] = zeit.split(":").map(Number);
      assert.equal(ausgabeFaellig("lage", berlinZeitpunkt(tag, h, m).getTime()), true, `${tag} ${zeit} Lage`);
    }
    for (const zeit of morgenUhr) {
      const [h, m] = zeit.split(":").map(Number);
      assert.equal(ausgabeFaellig("briefing", berlinZeitpunkt(tag, h, m).getTime()), true, `${tag} ${zeit} Morgen`);
    }
    for (const [art, zeit, soll] of [["lage", "06:50", false], ["lage", "07:00", false],
      ["briefing", "07:15", false], ["briefing", "07:25", false]]) {
      const [h, m] = zeit.split(":").map(Number);
      assert.equal(ausgabeFaellig(art, berlinZeitpunkt(tag, h, m).getTime()), soll, `${tag} ${zeit} ${art}`);
    }
    const tageszeiten = zeiten(berlinZeitpunkt(tag, 12, 0).getTime());
    const alsUhr = ms => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin",
      hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
    assert.equal(alsUhr(tageszeiten.redaktionsschluss), lageStart);
    assert.equal(alsUhr(tageszeiten.redaktionsschluss + 10 * 60000), lageUhr[1]);
    assert.equal(alsUhr(tageszeiten.paketStart), morgenStart);
    assert.equal(alsUhr(tageszeiten.paketStart + 10 * 60000), morgenUhr[1]);
  }

  // Installationsskript kopiert alle Einheiten, startet nichts und prüft die Trennung.
  const install = lies("install-app-briefing.sh");
  for (const datei of ["helmut-app.service", "helmut-briefing-listener.service",
    "helmut-briefing-lage.service", "helmut-briefing-lage.timer",
    "helmut-briefing-morgen.service", "helmut-briefing-morgen.timer"]) {
    assert.ok(install.includes(`"$source_dir/${datei}"`), "Installationsskript nennt " + datei);
  }
  assert.ok(!/systemctl\s+(enable|start|restart)/.test(install), "Installationsskript aktiviert keine Dienste oder Timer");
  assert.ok(install.includes("app_port") && install.includes("briefing_port") && install.includes("trigger_port"));
  assert.ok(install.includes("HELMUT_EXEC_LOCATION") && install.includes("hetzner-de"));
  assert.ok(install.includes("CRON_SECRET") && install.includes("app.env"));
  const envPruefung = install.match(/if ! awk '([\s\S]*?)' "\$datei"; then/)?.[1];
  assert.ok(envPruefung, "Installer prüft die Syntax der Env-Dateien");
  const statusFuer = input => spawnSync("awk", [envPruefung], { input, encoding: "utf8" }).status;
  assert.equal(statusFuer('HELMUT_BETRIEBSKOSTENVERTRAG_JSON={"dailyLimitUsd":2}\n'), 0);
  for (const input of ['PORT=4381\nPORT=4382\n', 'PORT="4381"\n', 'PORT=4381 \n', 'PORT=4381\\\n']) {
    assert.equal(statusFuer(input), 1, "Uneindeutige systemd-Zuweisung ist gesperrt");
  }
  const { run } = require("./lage-cron-testhilfe");
  const profil = { id: "local-morgen-sperre" };
  for (const [reason, abgeschlossen] of [["no-vorgaenge", true], ["no-current-sources", true],
    ["parlamentarischer-kontext", true], ["store-error", false], ["verarbeitung-ausgang-unklar", false]]) {
    const { response } = await run([profil], { results: { [profil.id]: { available: false, reason } } });
    assert.equal(response.vollstaendig, false, reason);
    assert.equal(ausgabeAntwort(200, response).ausgabeAbgeschlossen, abgeschlossen, reason);
  }
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-ausgabe-"));
  try {
    let fertig;
    const lauf = briefingLaufGesperrt("lage", state, () => new Promise(resolve => { fertig = resolve; }));
    const unerlaubt = () => assert.fail("zweite Ausführung erreicht");
    await assert.rejects(briefingLaufGesperrt("morgen", state, unerlaubt), /aktiv oder sein Ausgang unklar/);
    fertig({ anfrageBestaetigt: true, ausgabeAbgeschlossen: true });
    await lauf;
    const teilstand = { ok: false, vollstaendig: false, ausgabeAbgeschlossen: true,
      lauftelemetrie: { gespeichert: true } };
    await pruefeTrigger(teilstand);
    const lage = await briefingLaufGesperrt("lage", state, () => ausgabeAntwort(200, teilstand));
    assert.equal(lage.teilOderFehler, true, "Fachlich sichtbarer Teilstand bleibt erhalten");
    await briefingLaufGesperrt("morgen", state, () => ausgabeAntwort(200, teilstand));
    for (const [status, antwort] of [[200, { ...teilstand, ausgabeAbgeschlossen: false }],
      [200, { ...teilstand, lauftelemetrie: { gespeichert: false } }], [503, teilstand]]) {
      await briefingLaufGesperrt("lage", state, () => ausgabeAntwort(status, antwort));
      await assert.rejects(briefingLaufGesperrt("morgen", state, unerlaubt), /aktiv oder sein Ausgang unklar/);
      fs.rmdirSync(path.join(state, "ausgabe-offen"));
    }
    await assert.rejects(briefingLaufGesperrt("morgen", state, () => { throw Error("Verbindung unklar"); }), /Verbindung unklar/);
    await assert.rejects(briefingLaufGesperrt("lage", state, unerlaubt), /aktiv oder sein Ausgang unklar/);
  } finally { fs.rmSync(state, { recursive: true, force: true }); }
  // 16.12.2026: Eine belegte Ablehnung um 06:45 sperrte beide Morgenfenster.
  // Diagnose allein ist kein Abschlussbeleg, und eine gemischte Zielmenge
  // darf bei einem unklaren Mandat nicht freigegeben werden.
  const abgelehnt = { available: false, reason: "ai-text-source-support",
    diagnose: { absatz: null, fehler: ["aussage-unbelegt"] } };
  const bestaetigt = { ...abgelehnt, fachlichAbgewiesen: true };
  const zweites = { id: "local-morgen-unklar" };
  const opts = { nowMs: Date.parse("2026-12-16T05:45:00Z") };
  const ablauf = await run([profil], { ...opts, results: { [profil.id]: bestaetigt } });
  assert.equal(ablauf.rows[0].status, "failed");
  assert.equal(ablauf.rows[0].failed_count, 1);
  assert.equal(ablauf.response.vollstaendig, false);
  assert.equal(ablauf.response.results[0].available, false);
  const morgenState = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-morgen-ausgabe-"));
  try {
    const lauf = await briefingLaufGesperrt("lage", morgenState, () => ausgabeAntwort(200, ablauf.response));
    assert.equal(lauf.ausgabeAbgeschlossen, true);
    for (const zeit of ["07:10", "07:20"]) {
      const morgen = await briefingLaufGesperrt("morgen", morgenState, () => ausgabeAntwort(200, {
        vollstaendig: false, ausgabeAbgeschlossen: true, lauftelemetrie: { gespeichert: true }
      }));
      assert.equal(morgen.ausgabeAbgeschlossen, true, zeit);
      assert.equal(morgen.teilOderFehler, true, zeit);
    }
    const ohneBestaetigung = await run([profil], { ...opts, results: { [profil.id]: abgelehnt } });
    assert.equal(ausgabeAntwort(200, ohneBestaetigung.response).ausgabeAbgeschlossen, false);
    const gemischt = await run([profil, zweites], { ...opts, results: { [profil.id]: bestaetigt,
      [zweites.id]: { available: false, reason: "verarbeitung-ausgang-unklar" } } });
    assert.equal(ausgabeAntwort(200, gemischt.response).ausgabeAbgeschlossen, false);
    const teilstand = { available: true, fromCache: true, teilstand: { vollstaendig: false } };
    const altUndBestaetigteAblehnung = await run([profil], { ...opts, results: { [profil.id]: {
      ...teilstand, fachlichAbgewiesen: true, ablehnungsgrund: "ai-text-source-support"
    } } });
    assert.equal(altUndBestaetigteAblehnung.response.results[0].available, true);
    assert.equal(altUndBestaetigteAblehnung.response.vollstaendig, false);
    assert.equal(altUndBestaetigteAblehnung.rows[0].status, "failed");
    assert.equal(ausgabeAntwort(200, altUndBestaetigteAblehnung.response).ausgabeAbgeschlossen, true);
    const alterTeilstand = await run([profil], { ...opts, results: { [profil.id]: {
      ...teilstand, ausgangOffen: true
    } } });
    assert.equal(alterTeilstand.response.results[0].available, true);
    assert.equal(alterTeilstand.response.results[0].reason, "verarbeitung-ausgang-unklar");
    assert.equal(alterTeilstand.rows[0].status, "failed");
    assert.equal(ausgabeAntwort(200, alterTeilstand.response).ausgabeAbgeschlossen, false);
    const ohneQuittung = await run([profil], {
      ...opts, telemetryFailure: true, results: { [profil.id]: bestaetigt }
    });
    assert.equal(ausgabeAntwort(200, ohneQuittung.response).ausgabeAbgeschlossen, false);
  } finally { fs.rmSync(morgenState, { recursive: true, force: true }); }
  console.log("PASS 8 Hetzner-Einheiten, Berliner Ausgabefenster, Sperre und Installationsprüfung");
}

main().catch(error => {
  console.error("FAIL", error.message);
  process.exitCode = 1;
});
