#!/usr/bin/env node
"use strict";

// HELMUT lokale produktionsnahe Testumgebung — EIN zentraler Befehl (macOS).
//
//   node scripts/helmut-lokal.js hilfe
//
// Das ist KEINE Parallelversion von HELMUT. Der Befehl startet nur die Infrastruktur, die
// Production ersetzt (PostgreSQL 17.6 mit kontrollierter Uhr, PostgREST 12.2.3, Netzsperre),
// und ruft dann UNVERAENDERT den vorhandenen Quellenpruefstand auf (scripts/quellen-pruefstand.js
// -> worker.js, server.js, Ausgabezeitplan, supabase/migrations, Queue-RPCs).
// Keine Production-Zugaenge: der Lauf bekommt eine leere Umgebung, die Netzsperre ist ein
// Betriebssystem-Mechanismus (sandbox-exec) und wird pro Lauf per echtem Verbindungsversuch belegt.

const { spawn, spawnSync, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const net = require("node:net");
const path = require("node:path");
const w = require("./lokal-umgebung/werkzeuge");
const { diagnose, alsText } = require("./lokal-umgebung/diagnose");

const RUN = path.join(w.BASIS, "run-scram");
const PG_DIR = path.join(RUN, "pg");
const PG_PASS = path.join(RUN, "pg-testpasswort");
const UHR = path.join(RUN, "uhr", "zeit");
const STATE = path.join(RUN, "umgebung.json");
const BERICHTE = path.join(w.BASIS, "berichte");
const SPERRE = path.join(__dirname, "lokal-umgebung/netzsperre.sb");
const VARIANTEN = Object.freeze({
  "zwei-tage": "Kapazitaetsprobe: zwei Arbeitstage, 754 Altauftraege, Poolengpass (laengster Lauf)",
  "live-plan": "Der heutige Abrufplan aus Production: zwei Morgen, echte Rechteliste, echte Datenmigrationen",
  "live-woche": "Der heutige Abrufplan über sieben Betriebstage mit zwei Mandaten und eingebauten Störungen",
  "sauberer-morgen": "Ein sauberer Morgen: Quellenfenster, PDF/DIP/ICS, Queue, Lage, Radar, Morgenbriefing",
  "pilot-morgen": "Regulärer Pilotmorgen mit allen amtlichen Pflichtwegen und simulierten Antworten",
  "pilot-betriebstag": "Betriebsnachlauf am 11.12. bis zum belegten Stichtag mit synthetischen Testdaten",
  "pilot-paketerholung": "Betriebstag und Folgemorgen mit verspätetem Pflichtabruf und Produktleser",
  "pilot-siebentage": "Sieben Berliner Betriebstage mit Teilversorgung, Störungen und Nachzug",
  "pilot-dreitage": "Drei vollständige Pilottage mit öffentlichem Pilotplan, Altaufträgen und Störungen",
  "pilot-pflichtquellen": "Regierungsfeed, HIB und DIP einzeln und gemeinsam gestört, mit Produktleser und Folgetag",
  "pilottag": "Ein regulärer Tag mit einem synthetischen Pilotmandat, ohne Altaufträge",
  "zwei-mandate-morgen": "Zwei Morgen im selben Bestand mit gestufter Aufnahme und getrenntem KI-Callcap",
  "zwei-mandate-teilmorgen": "Zwei Morgen mit sichtbarer Teilversorgung und unverändertem Bestandsmandat",
  "pilottage": "Zwei reguläre Tage mit einem synthetischen Pilotmandat und gemeinsamem Speicher",
  "morgen-artikelluecke": "Ein Morgen mit einem gebundenen, endgültig gescheiterten Pflichtartikel",
  "worker-prozess-wiederanlauf": "Zwei echte Workerprozesse mit gebundenem lokalem Morgenpaket",
  "worker-auftragsabbruch": "Workerabbruch bei tatsächlichem Quellenclaim und reguläre Wiederaufnahme",
  "wiederanlauf": "Drei Tage mit Quellenstoerung am zweiten Tag und Nachholung"
});

function log(...a) { console.error("[helmut-lokal]", ...a); }
function lies(p) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } }
function lebt(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
function schreibeUhr(iso) {
  fs.mkdirSync(path.dirname(UHR), { recursive: true });
  fs.writeFileSync(UHR + ".tmp", iso + "\n", { mode: 0o644 });
  fs.renameSync(UHR + ".tmp", UHR);
}
async function freierPort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
}
function pgEnv(extra = {}) {
  return { PATH: `${w.pfade.pgBin}:/usr/bin:/bin`, TZ: "UTC", LANG: "C", ...extra };
}
function psql(port, sql, db = "postgres") {
  return execFileSync(w.pfade.psql, ["-X", "-q", "-w", "-h", "127.0.0.1", "-p", String(port), "-U", "postgres", "-d", db, "-tA", "-v", "ON_ERROR_STOP=1", "-c", sql],
    { env: pgEnv({ PGCONNECT_TIMEOUT: "3", PGPASSWORD: fs.readFileSync(PG_PASS, "utf8").trim() }), encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const warte = ms => new Promise(r => setTimeout(r, ms));

function zustand() {
  const s = lies(STATE);
  let datei;
  try { datei = fs.readFileSync(path.join(PG_DIR, "postmaster.pid"), "utf8").split("\n"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const pid = Number(datei?.[0]);
  if (!Number.isSafeInteger(pid) || pid < 2 || !lebt(pid)) return { laeuft: false };
  if (s?.pid !== pid || datei[1] !== PG_DIR || !Number.isSafeInteger(s?.port) || datei[3] !== String(s.port))
    throw new Error("Lokale PostgreSQL-Instanz ist aktiv, aber ihre Identität ist unbestätigt");
  return { ...s, laeuft: true };
}

function pruefeDatenbank(port) {
  // Uhr-Selbsttest wie im Linux-Pruefstand (1.1.2026 = 1767225600, danach 2.1.2026).
  schreibeUhr("2026-01-01 00:00:00");
  if (psql(port, "select extract(epoch from now())::bigint") !== "1767225600") throw new Error("Datenbankuhr nicht kontrollierbar (libfaketime greift nicht)");
  schreibeUhr("2026-01-02 00:00:00");
  if (psql(port, "select extract(epoch from now())::bigint") !== "1767312000") throw new Error("Datenbankuhr folgt der Uhrdatei nicht");
  schreibeUhr("2026-01-01 00:00:00");
  const ist = psql(port, "show server_version") + "/" + psql(port, "show max_connections") + "/" + psql(port, "show superuser_reserved_connections");
  if (ist !== "17.6/60/3") throw new Error("Unerwartete Datenbankeckwerte: " + ist);
  log(`Datenbank bereit: PostgreSQL 17.6, 127.0.0.1:${port}, Uhr kontrollierbar.`);
}

async function start() {
  const t = w.status();
  if (!t.vollstaendig) throw new Error(Object.values(t.vorhanden).every(Boolean) ? t.hinweise[0]
    : "Werkzeuge fehlen. Zuerst: node scripts/helmut-lokal.js werkzeuge");
  const z = zustand();
  if (z.laeuft) {
    if (psql(z.port, "show data_directory") !== PG_DIR) throw new Error("Lokale Datenbankbindung stimmt nicht");
    pruefeDatenbank(z.port);
    return z;
  }
  fs.mkdirSync(RUN, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(path.join(PG_DIR, "PG_VERSION"))) {
    log("Initialisiere Datenbankcluster …");
    fs.writeFileSync(PG_PASS, randomBytes(32).toString("hex") + "\n", { mode: 0o600 });
    const init = spawnSync(w.pfade.initdb, ["-D", PG_DIR, "-U", "postgres", "-A", "scram-sha-256", "--pwfile=" + PG_PASS,
      "-E", "UTF8", "--locale=C"], { env: pgEnv(), encoding: "utf8" });
    if (init.status !== 0) throw new Error("Datenbankcluster nicht angelegt: " + (init.stderr || init.error?.message || "").trim().slice(-600)
      + (/shmget/.test(init.stderr) ? "\nmacOS vergibt keinen System-V-Speicher mehr. Beheben: node scripts/helmut-lokal.js werkzeuge" : ""));
  }
  schreibeUhr("2026-01-01 00:00:00");
  const port = await freierPort();
  // Gleiche Eckwerte wie Production/Linux-Pruefstand: 60 Verbindungen, 3 reserviert, UTC.
  const args = ["-D", PG_DIR, "-p", String(port), "-c", "unix_socket_directories=", "-c", "listen_addresses=127.0.0.1", "-c", "timezone=UTC",
    "-c", "max_connections=60", "-c", "superuser_reserved_connections=3", "-c", "fsync=off", "-c", "full_page_writes=off"];
  // SIP entfernt DYLD_* beim Start von sandbox-exec. Erst der eingeschlossene
  // Node-Prozess setzt libfaketime für seinen ebenfalls eingeschlossenen PostgreSQL-Prozess.
  const postgresEnv = pgEnv({ HOME: RUN, DYLD_INSERT_LIBRARIES: w.pfade.faketime, DYLD_FORCE_FLAT_NAMESPACE: "1",
    FAKETIME_TIMESTAMP_FILE: UHR, FAKETIME_NO_CACHE: "1", FAKETIME_DONT_FAKE_MONOTONIC: "1" });
  const starter = `
    const { spawn } = require("node:child_process");
    const { openSync } = require("node:fs");
    const { pruefeOsNetzsperre } = require(${JSON.stringify(path.join(__dirname, "lokal-umgebung/os-netzsperre"))});
    const netz = pruefeOsNetzsperre();
    if (!netz.ok) throw new Error("Betriebssystem-Netzsperre nicht belegt: " + netz.grund);
    const log = openSync(${JSON.stringify(path.join(RUN, "postgres.log"))}, "a", 0o600);
    const child = spawn(${JSON.stringify(w.pfade.postgres)}, ${JSON.stringify(args)}, {
      env: ${JSON.stringify(postgresEnv)}, detached: true, stdio: ["ignore", log, log]
    });
    child.once("spawn", () => { console.log(child.pid); child.unref(); });
  `;
  const result = spawnSync("/usr/bin/sandbox-exec", ["-f", SPERRE, process.execPath, "-e", starter],
    { env: pgEnv({ HOME: RUN }), encoding: "utf8", timeout: 10000 });
  const pid = Number(result.stdout?.trim());
  if (result.status !== 0 || !Number.isSafeInteger(pid) || pid < 2)
    throw new Error("Geschützter PostgreSQL-Start fehlgeschlagen: " + (result.stderr?.trim().slice(-800) || result.error?.code || result.signal));
  fs.writeFileSync(STATE, JSON.stringify({ pid, port, gestartet: new Date().toISOString() }), { mode: 0o600 });
  let verbunden = false;
  for (let i = 0; i < 60; i++) {
    try { verbunden = psql(port, "show data_directory") === PG_DIR; } catch { /* Startphase */ }
    if (verbunden) break;
    if (!lebt(pid)) throw new Error("PostgreSQL ist beendet: siehe " + path.join(RUN, "postgres.log"));
    await warte(500);
  }
  if (!verbunden) throw new Error("Vorflug ohne bestätigte lokale PostgreSQL-Bindung");
  pruefeDatenbank(port);
  return zustand();
}

async function stop() {
  const z = zustand();
  if (z.laeuft) {
    if (psql(z.port, "show data_directory") !== PG_DIR) throw new Error("Lokale Datenbankbindung stimmt nicht");
    process.kill(z.pid, "SIGINT");
    for (let i = 0; i < 40 && zustand().laeuft; i++) await warte(250);
    if (zustand().laeuft) throw new Error("Lokaler PostgreSQL-Prozess hat das Stoppsignal noch nicht bestätigt");
    log("Datenbank gestoppt.");
  }
  fs.rmSync(STATE, { force: true });
}

async function reset() {
  await stop();
  fs.rmSync(RUN, { recursive: true, force: true });
  log("Testumgebung zurueckgesetzt (Cluster und Uhr geloescht; Werkzeuge und Berichte bleiben).");
}

function git(...a) { return spawnSync("git", a, { cwd: w.ROOT, encoding: "utf8" }); }

function sync({ abrufen = false } = {}) {
  // Rein lesend bzw. nur `git fetch`; kein Checkout, Reset oder Merge (AGENTS.md: Arbeitsablauf).
  if (abrufen && git("fetch", "origin").status !== 0)
    throw new Error("git fetch fehlgeschlagen — aktueller GitHub-Stand unbekannt.");
  const head = git("rev-parse", "HEAD").stdout.trim();
  const main = git("rev-parse", "origin/main").stdout.trim();
  const branch = git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim();
  const abstand = git("rev-list", "--left-right", "--count", "origin/main...HEAD").stdout.trim().split(/\s+/);
  const schmutzig = git("status", "--porcelain", "--untracked-files=no").stdout.trim().length > 0;
  const migrationen = git("diff", "--name-only", "origin/main", "HEAD", "--", "supabase/migrations").stdout.trim().split("\n").filter(Boolean);
  return { branch, head, originMain: main, hinterMain: Number(abstand[0]), vorMain: Number(abstand[1]), arbeitsbaumSauber: !schmutzig,
    aktuell: Number(abstand[0]) === 0, migrationenGegenMain: migrationen.length };
}

// Frischer Checkout ohne Schreibzugriff auf die Git-Metadaten des Entwicklers.
function bereiteCheckoutVor(checkout, { ref = "HEAD", arbeitsstand = false }) {
  const sha = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
  if (sha.status !== 0) throw new Error("Unbekannte Git-Referenz: " + ref);
  const commit = sha.stdout.trim();
  execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "clone", "--shared", "--no-checkout", "--", w.ROOT, checkout], { stdio: "pipe" });
  execFileSync("/usr/bin/git", ["-C", checkout, "-c", "core.hooksPath=/dev/null", "checkout", "--detach", commit], { stdio: "pipe" });
  const nm = path.join(w.ROOT, "node_modules");
  if (fs.existsSync(nm) && !fs.existsSync(path.join(checkout, "node_modules"))) {
    fs.symlinkSync(nm, path.join(checkout, "node_modules"));
    fs.appendFileSync(path.join(checkout, ".git/info/exclude"), "\n/node_modules\n");
  }
  const ueberlagert = [], geloescht = [];
  if (arbeitsstand) {
    for (const rel of new Set(git("diff", "--name-only", "--no-renames", "-z", "HEAD").stdout.split("\0").filter(Boolean))) {
      // Keine unversionierten/ignorierten Dateien, Symlinks oder Zugangsdaten übernehmen.
      if (/(^|\/)(\.env[^/]*|env\.local[^/]*|[^/]*\.pem|[^/]*\.key|[^/]*secret[^/]*)$/i.test(rel)) continue;
      const von = path.join(w.ROOT, rel);
      const ziel = path.join(checkout, rel);
      const stat = fs.lstatSync(von, { throwIfNoEntry: false });
      if (stat?.isFile() && fs.realpathSync(von) === von) {
        fs.mkdirSync(path.dirname(ziel), { recursive: true });
        fs.rmSync(ziel, { force: true });
        fs.copyFileSync(von, ziel);
        ueberlagert.push(rel);
      } else if (!stat) {
        fs.rmSync(ziel, { force: true });
        geloescht.push(rel);
      } else {
        throw new Error("Lokale Überlagerung ist keine reguläre Projektdatei: " + rel);
      }
    }
  }
  return { commit, ref, arbeitsstand, ueberlagert, geloescht };
}

async function einzeln(arbeit) {
  fs.mkdirSync(w.BASIS, { recursive: true, mode: 0o700 });
  const sperre = path.join(w.BASIS, "aktiv");
  try { fs.mkdirSync(sperre, { mode: 0o700 }); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("Lokale Umgebung belegt (Sperre: " + sperre + ")");
    throw error;
  }
  let checkout;
  try {
    checkout = fs.mkdtempSync(path.join(w.BASIS, "checkout-"));
    return await arbeit(checkout);
  } finally {
    try { if (checkout) fs.rmSync(checkout, { recursive: true, force: true }); }
    finally { fs.rmdirSync(sperre); }
  }
}

// psql-Huelle fuer den Mac: (1) numerische Adresse festlegen (PGHOSTADDR), damit libpq unter der gesperrten
// Namensaufloesung keinen Namensdienst befragt; (2) bei genau dem EPERM der OS-Netzsperre (Exit 2 +
// "Operation not permitted", d. h. noch VOR jeder Datenuebertragung) bis zu 5-mal wiederholen.
// Jeder andere Fehler wird unveraendert durchgereicht. Gilt fuer ALLE Suiten, die psql aufrufen.
const WRAPPER_DIR = path.join(w.BASIS, "wrapper");
function schreibeWrapper() {
  fs.mkdirSync(WRAPPER_DIR, { recursive: true });
  const datei = path.join(WRAPPER_DIR, "psql");
  const text = `#!/bin/bash
REAL=${JSON.stringify(w.pfade.psql)}
a=("$@"); h=""
for ((i=0;i<\${#a[@]};i++)); do case "\${a[i]}" in -h) h="\${a[i+1]}";; --host=*) h="\${a[i]#--host=}";; esac; done
[ "$h" = "127.0.0.1" ] && export PGHOSTADDR=127.0.0.1
for t in 1 2 3 4 5; do
  e=$(mktemp); "$REAL" "$@" 2>"$e"; rc=$?
  if [ $rc -eq 2 ] && [ $t -lt 5 ] && grep -q "Operation not permitted" "$e"; then rm -f "$e"; echo "[netzsperre] psql-Wiederholung nach EPERM der Betriebssystem-Sperre" >&2; continue; fi
  cat "$e" >&2; rm -f "$e"; exit $rc
done
`;
  fs.writeFileSync(datei, text, { mode: 0o755 });
  return WRAPPER_DIR;
}

function pruefstandEnv(z, laufDir, ki = {}, checkout = w.ROOT) {
  // LEERE Umgebung: nichts aus der Sitzung (keine Production-Kennungen, keine Tokens) gelangt in den Lauf.
  return {
    PATH: `${z ? schreibeWrapper() : w.pfade.pgBin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: checkout, TZ: "UTC",
    HELMUT_LOKAL_PLATTFORM: "mac",
    // Mac-Ausgleich fuer sporadische EPERM der OS-Netzsperre (nur Loopback, gezaehlt, siehe Modul).
    // Optional: --speicher <MB> begrenzt den V8-Heap (Speicherdruck-Probe; Cloud-Speicherlimits sind damit nur angenaehert).
    NODE_OPTIONS: `--require ${JSON.stringify(path.join(checkout, "scripts/lokal-umgebung/eperm-wiederholung.js"))}${ki.speicherMb ? ` --max-old-space-size=${ki.speicherMb}` : ""}`,
    ...(z ? { HELMUT_TEST_PG_HOST: "127.0.0.1", HELMUT_TEST_PG_PORT: String(z.port), HELMUT_TEST_PG_USER: "postgres", PGPASSWORD: fs.readFileSync(PG_PASS, "utf8").trim(),
      HELMUT_TEST_POSTGREST_BIN: w.pfade.postgrest, HELMUT_QUELLEN_DB_UHR: UHR } : {}),
    HELMUT_QUELLEN_PRUEFBERICHT: path.join(laufDir, "bericht"),
    // Beim Azure-Lauf sieht der abgeschottete Prozess nur den lokalen Vermittler.
    HELMUT_LOKAL_KI_PROTOKOLL: path.join(laufDir, "ki-protokoll.json"),
    ...(ki.fehler ? { HELMUT_LOKAL_KI_FEHLER: ki.fehler } : {}),
    ...(ki.tageslimit ? { HELMUT_LOKAL_KI_TAGESLIMIT_USD: String(ki.tageslimit) } : {}),
    ...(ki.erwartung ? { HELMUT_LOKAL_KI_ERWARTUNG: ki.erwartung } : {}),
    ...(ki.azure ? { HELMUT_LOKAL_AZURE_VERMITTLUNG: JSON.stringify({
      port: ki.azure.port, token: ki.azure.token, model: ki.azure.model, budgetMicroUsd: ki.azure.budgetMicroUsd
    }) } : {}),
    ...(ki.schalter ? { HELMUT_LOKAL_SCHALTER: ki.schalter } : {}), ...(ki.menge ? { HELMUT_LOKAL_MENGE: "on" } : {}),
    ...(ki.neueQuellen ? { HELMUT_LOKAL_NEUE_QUELLEN: "on" } : {}), ...(ki.aufzeichnung ? { HELMUT_LOKAL_AUFZEICHNUNG: ki.aufzeichnung } : {}),
    ...(ki.stoerung ? { HELMUT_LOKAL_STOERUNG: ki.stoerung } : {})
  };
}

async function lauf(variante = "sauberer-morgen", opt = {}, checkout) {
  if (!Object.hasOwn(VARIANTEN, variante)) throw new Error("Variante unbekannt: " + Object.keys(VARIANTEN).join(", "));
  if (process.platform !== "darwin") throw new Error("Dieser Befehl ist der Mac-Weg; unter Linux gilt der Docker-Weg der CI (manuelle-quellenpruefung.yml).");
  if (opt.ki !== undefined && !["simuliert", "azure"].includes(opt.ki)) throw Error("--ki erwartet simuliert oder azure");
  if (opt.azureFreigabe !== undefined && opt.ki !== "azure") throw Error("--azure-freigabe erfordert --ki azure");
  const azure = opt.ki === "azure";
  if (azure && (variante !== "sauberer-morgen" || opt.arbeitsstand || opt.ref !== "HEAD"
    || opt.kiFehler !== undefined || opt.kiTageslimit !== undefined || opt.kiErwartung !== undefined
    || opt.stoerung !== undefined || opt.speicherMb !== undefined || !opt.azureFreigabe
    || git("status", "--porcelain", "--untracked-files=no").stdout.trim()))
    throw Error("Azure erfordert einen sauberen Commit, sauberer-morgen --nur-commit und eine private Freigabedatei");
  const kiModi = require("./lokal-umgebung/ki-modi");
  const ki = { fehler: opt.kiFehler, tageslimit: opt.kiTageslimit, erwartung: opt.kiErwartung,
    stoerung: opt.stoerung, speicherMb: opt.speicherMb, neueQuellen: opt.neueQuellen, menge: opt.menge,
    aufzeichnung: opt.echt && require("./lokal-umgebung/aufzeichnung").ORDNER };
  if ((opt.neueQuellen || opt.echt || opt.schalter || opt.menge) && variante !== "live-woche") throw new Error("--neue-quellen, --echt, --schalter und --menge gehören zur Variante live-woche");
  if (opt.schalter) {
    const S = require("./lokal-umgebung/schalter");
    ki.schalter = JSON.stringify(Object.fromEntries(Object.keys(S.ROLLEN).map(rolle => [rolle, S.uebernehme(rolle, S.lies(path.join(opt.schalter, `schalter-${rolle}.txt`)))])));
  }
  if (ki.speicherMb !== undefined && !(Number(ki.speicherMb) >= 64 && Number(ki.speicherMb) <= 16384)) throw new Error("--speicher: 64 bis 16384 (MB)");
  require("./lokal-umgebung/stoerungen").parse(ki.stoerung);
  kiModi.parseFehler(ki.fehler); kiModi.parseTageslimit(ki.tageslimit);
  const co = bereiteCheckoutVor(checkout, opt);
  const freigabe = azure ? require("./lokal-umgebung/azure-freigabe")
    .leseFreigabe(opt.azureFreigabe, { commit: co.commit, arbeitsbereich: fs.realpathSync(w.ROOT) }) : null;
  if (!fs.existsSync(path.join(checkout, "scripts/lokal-umgebung/os-netzsperre.js")))
    throw new Error("Gewählter Commit enthält den macOS-Prüfstand noch nicht.");
  const startMs = performance.now();
  const z = await start();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const laufDir = path.join(BERICHTE, `${stamp}-${variante}`);
  fs.mkdirSync(BERICHTE, { recursive: true, mode: 0o700 });
  fs.mkdirSync(laufDir, { mode: 0o700 });
  schreibeUhr("2026-01-01 00:00:00");
  const stand = sync();
  fs.writeFileSync(path.join(laufDir, "stand.json"), JSON.stringify({ ...stand, variante, checkout: co, start: new Date().toISOString() }, null, 2));
  log(`Lauf „${variante}“ auf ${co.ref}@${co.commit.slice(0, 8)}${co.arbeitsstand ? ` + ${co.ueberlagert.length} lokale Dateiaenderungen` : ""} (Entwicklerzweig ${stand.branch}: ${stand.hinterMain} Commits hinter origin/main) …`);
  const vermittlung = azure ? require("./lokal-umgebung/azure-vermittlung") : null;
  if (vermittlung) ki.azure = await vermittlung.starteAzure(opt.azureFreigabe, freigabe);
  let code;
  try {
    const konsole = fs.createWriteStream(path.join(laufDir, "konsole.log"), { mode: 0o600 });
    const kind = spawn("/usr/bin/sandbox-exec", ["-f", SPERRE, process.execPath, path.join(checkout, "scripts/lokal.js"), "--", process.execPath,
      path.join(checkout, "scripts/quellen-entwicklungspruefung.js"), "produktionsnah", "ohne", variante],
    { cwd: checkout, env: pruefstandEnv(z, laufDir, ki, checkout), stdio: ["ignore", "pipe", "pipe"] });
    kind.stdout.pipe(konsole, { end: false });
    kind.stderr.pipe(konsole, { end: false });
    kind.on("error", error => konsole.write(error.message + "\n"));
    code = await new Promise(res => kind.on("close", c => res(c ?? 1)));
    await new Promise((resolve, reject) => konsole.on("error", reject).end(resolve));
  } finally { await ki.azure?.stoppe(); }
  const bericht = lies(path.join(laufDir, "bericht.json"));
  const azureBeleg = vermittlung?.bericht(freigabe);
  if (azureBeleg && (azureBeleg.unbekannt || !["artikel", "lage", "quellenpruefung"].every(art => azureBeleg.art.includes(art)))) code ||= 1;
  if (azureBeleg) {
    const datei = path.join(laufDir, "bericht.lage-ausgabehash");
    const ausgabeHash = fs.existsSync(datei) ? fs.readFileSync(datei, "utf8") : "";
    const { entwurf, review } = azureBeleg.lageNachweis;
    const identisch = Boolean(ausgabeHash && ausgabeHash === entwurf && entwurf === review);
    azureBeleg.lageNachweis = { entwurf, review, ausgabe: ausgabeHash || null, identisch };
    if (!identisch) code ||= 1;
    if (bericht) bericht.pruefungen.push({ name: "Azure-Lage vom Entwurf über die Prüfung bis zur Kundenausgabe",
      status: identisch ? "geprueft" : "fehlgeschlagen", art: "produktionscode",
      beleg: identisch ? "Identischer Absatz- und Quellenhash in Entwurf, Prüfauftrag und Kundenausgabe."
        : "Kein identischer Absatz- und Quellenhash über alle drei Stufen." });
  }
  const d = diagnose({ bericht, konsole: fs.readFileSync(path.join(laufDir, "konsole.log"), "utf8"), exitCode: code,
    stoerungen: lies(path.join(laufDir, "bericht.stoerungen.json")), echtMs: Math.round(performance.now() - startMs),
    ki: azureBeleg || { ...(lies(path.join(laufDir, "ki-protokoll.json")) || { modus: "simuliert", anfragen: 0, injiziert: {} }),
      fehlerSpec: ki.fehler || null, tageslimit: ki.tageslimit || null } });
  const text = alsText(d, { variante, laufDir });
  fs.writeFileSync(path.join(laufDir, "ergebnis.md"), text);
  fs.writeFileSync(path.join(laufDir, "diagnose.json"), JSON.stringify(d, null, 2), { mode: 0o600 });
  fs.writeFileSync(path.join(BERICHTE, "letzter"), laufDir);
  process.stdout.write("\n" + text);
  return code || (d.ergebnis === "bestanden" ? 0 : 1);
}

const HISTORIE = path.join(BERICHTE, "szenarien.json");

function merkeErgebnis(id, eintrag) {
  const h = lies(HISTORIE) || {};
  const vorher = (h[id] || []).at(-1) || null;
  (h[id] = h[id] || []).push(eintrag);
  h[id] = h[id].slice(-20);
  fs.mkdirSync(BERICHTE, { recursive: true });
  fs.writeFileSync(HISTORIE, JSON.stringify(h, null, 2));
  return vorher;
}

// Fehlerszenario einzeln ausfuehren — und nach einer Reparatur gezielt wiederholen (derselbe Befehl).
// Der Lauf nutzt standardmaessig HEAD + lokale Aenderungen, sieht also die Reparatur sofort.
async function szenario(id, opt = {}, checkout) {
  const { finde } = require("./lokal-umgebung/szenarien");
  const sz = finde(id);
  if (!sz) throw new Error("Szenario unbekannt. Liste: node scripts/helmut-lokal.js szenarien");
  const zeit = new Date().toISOString();
  let code, details = null, commit, diagnoseLauf;
  if (sz.art === "pruefstand") {
    code = await lauf(sz.variante, { ...opt, ...(sz.optionen || {}) }, checkout);
    const dir = letzterBericht().dir;
    commit = lies(path.join(dir, "stand.json")).checkout.commit;
    diagnoseLauf = lies(path.join(dir, "diagnose.json"));
    details = { bericht: dir };
  } else {
    const z = sz.datenbank ? await start() : null;
    const co = bereiteCheckoutVor(checkout, opt);
    commit = co.commit;
    const tests = sz.tests.map(datei => {
      const bisher = "pilot-e2e-vertrag-test.js";
      const vorhanden = name => fs.existsSync(path.join(checkout, "scripts", name));
      return datei === "matching-pilot-e2e-vertrag-test.js" && !vorhanden(datei) && vorhanden(bisher) ? bisher : datei;
    });
    log(`Szenario „${sz.id}“: ${sz.tests.length} vorhandene Suite(n) auf ${co.commit.slice(0, 8)}${co.arbeitsstand ? ` + ${co.ueberlagert.length} lokale Dateiaenderungen` : ""}`);
    const ergebnisse = [];
    for (const t of tests) {
      const laufDir = path.join(BERICHTE, "szenario-" + id);
      fs.mkdirSync(laufDir, { recursive: true });
      const r = spawnSync("/usr/bin/sandbox-exec", ["-f", SPERRE, process.execPath, path.join(checkout, "scripts/lokal.js"), path.join(checkout, "scripts", t)],
        { cwd: checkout, env: pruefstandEnv(z, laufDir, {}, checkout), encoding: "utf8", timeout: 20 * 60000, maxBuffer: 1 << 26 });
      const ausgabe = (r.stdout || "") + (r.stderr || "");
      fs.writeFileSync(path.join(laufDir, t + ".log"), ausgabe);
      const ok = r.status === 0;
      ergebnisse.push({ test: t, ok, exit: r.status, ende: ausgabe.trim().split("\n").slice(-6).join("\n") });
      console.log(`${ok ? "PASS" : "FAIL"}  ${t}`);
      if (!ok) console.log(ergebnisse.at(-1).ende.split("\n").map(l => "      " + l.slice(0, 200)).join("\n"));
    }
    code = ergebnisse.every(e => e.ok) ? 0 : 1;
    details = { tests: ergebnisse.map(({ test, ok, exit }) => ({ test, ok, exit })) };
  }
  const vorher = merkeErgebnis(id, { zeit, commit, ergebnis: code === 0 ? "bestanden" : "fehlgeschlagen", ...details });
  const jetzt = code === 0 ? "bestanden" : "fehlgeschlagen";
  if (sz.status === "nicht-abschliessend-ausgewertet") console.log("\nHinweis: dieses Szenario ist NICHT ABSCHLIESSEND AUSGEWERTET (siehe Doku, Abschnitt Ergebnis); ein Ergebnis hier ist kein Kapazitaetsbefund.");
  if (sz.erwartet === "auswirkung-sichtbar") console.log(code === 0
    ? "\nBefund: das Produkt bleibt unter dieser Stoerung innerhalb des Szenario-Vertrags (robust)."
    : "\nBefund: die Stoerung hat eine SICHTBARE Auswirkung (Erstfehler siehe Bericht) — das ist die beabsichtigte Beobachtung, kein defekter Lauf. Nach einer Produktaenderung: derselbe Befehl.");
  console.log(`\nSzenario ${id}: ${jetzt.toUpperCase()}` + (vorher ? ` (vorheriger Lauf: ${vorher.ergebnis}${vorher.ergebnis !== jetzt ? " → Zustandswechsel" + (jetzt === "bestanden" ? ": Reparatur bestaetigt" : ": REGRESSION") : ""})` : " (erster Lauf)"));
  return code;
}

function szenarienListe() {
  const { SZENARIEN } = require("./lokal-umgebung/szenarien");
  const h = lies(HISTORIE) || {};
  return SZENARIEN.map(s => {
    const l = (h[s.id] || []).at(-1);
    return `${s.id.padEnd(40)} ${s.ursprung === "vorfall" ? "Vorfall" : "Probe  "}  ${(s.status === "nicht-abschliessend-ausgewertet" ? "NICHT AUSGEW." : s.status === "suite-veraltet" ? "SUITE VERALTET" : l ? l.ergebnis : "noch nie").padEnd(14)} ${s.titel}`;
  }).join("\n");
}

function letzterBericht() {
  let dir; try { dir = fs.readFileSync(path.join(BERICHTE, "letzter"), "utf8").trim(); } catch { return null; }
  return { dir, text: fs.existsSync(path.join(dir, "ergebnis.md")) ? fs.readFileSync(path.join(dir, "ergebnis.md"), "utf8") : null };
}

function doctor() {
  const t = w.status();
  const z = zustand();
  const s = sync();
  let netz = { ok: false, grund: "nicht-geprueft" };
  const r = spawnSync("/usr/bin/sandbox-exec", ["-f", SPERRE, process.execPath, "-e", `const {pruefeOsNetzsperre}=require(${JSON.stringify(path.join(__dirname, "lokal-umgebung/os-netzsperre"))});console.log(JSON.stringify(pruefeOsNetzsperre()))`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  try { netz = JSON.parse(r.stdout.trim()); } catch { /* bleibt nicht-geprueft */ }
  if (!netz.ok && r.stderr) netz.grund = r.stderr.trim().split("\n")[0];
  const prod = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "VERCEL_TOKEN", "AZURE_OPENAI_KEY"].filter(n => process.env[n]);
  return { werkzeuge: t, datenbank: z, netzsperre: netz, git: s,
    sitzungMitProductionKennungen: prod.length ? `${prod.length} Kennung(en) in der Sitzung — werden NICHT an Laeufe weitergegeben (leere Umgebung + lokal.js)` : "keine" };
}

const UNTERSCHIEDE = path.join(w.ROOT, "docs/betrieb/lokale-produktionsumgebung-20261209.md");

const HILFE = `HELMUT lokale produktionsnahe Testumgebung (macOS)

  node scripts/helmut-lokal.js werkzeuge        Werkzeugkette bauen (PostgreSQL 17.6, PostgREST 12.2.3, pgvector, libfaketime)
  node scripts/helmut-lokal.js doctor           Zustand: Werkzeuge, Datenbank, Netzsperre, Git-Stand (JSON)
  node scripts/helmut-lokal.js start | stop     Datenbankcluster mit kontrollierter Uhr
  node scripts/helmut-lokal.js lauf [variante] [--ref <git-ref>|--nur-commit]
                                                Pruefstand unter Netzsperre ausfuehren, Bericht + Diagnose erzeugen.
                                                Standard: HEAD + lokale Aenderungen (Fehler beheben, neu pruefen).
                                                --ref origin/main = exakter GitHub-Stand; --nur-commit = HEAD ohne Aenderungen
                                                KI: --ki simuliert (0 USD)
                                                    sauberer-morgen --nur-commit --ki azure --azure-freigabe <private JSON-Datei>
                                                    --ki-fehler timeout:2,fehlformat:1:3   (Art:Anzahl:ab-Aufruf; Arten siehe Doku)
                                                    --ki-tageslimit 0.001                  (ausgeschoepftes Kostenlimit, echter Kostenvertrag)
                                                --speicher <MB>   V8-Heap-Grenze (Speicherdruck; Cloud-Limits nur angenaehert)
                                                Infrastruktur: --stoerung db-ausfall@03:00+4,neustart@03:15
                                                    (Supabase-API-Ausfall fuer 4 Slots; Server-/Worker-Neustart)
                                                Nur live-woche: --neue-quellen   vorbereitete, noch nicht angewendete Quellenmigrationen dazu
                                                    --echt             einmal aufgezeichnete echte Antworten (siehe aufzeichnen)
                                                    --menge            vorher großen erfundenen Altbestand anlegen
                                                    --schalter <Ordner> Schalterwerte vom Server statt der Vorgaben
  node scripts/helmut-lokal.js aufzeichnen [Lauf-Ordner]       Adressen, die dem letzten Lauf mit --echt fehlten, einmal abrufen (braucht Netz)
  node scripts/helmut-lokal.js schalter <worker|app> <Datei>   Schalter vom Server mit dem lokalen Lauf vergleichen
  node scripts/helmut-lokal.js szenarien        Katalog der Fehlerszenarien (Produktionsvorfaelle + Stoerungsproben), letzter Stand
  node scripts/helmut-lokal.js szenario <id>    Ein Szenario ausfuehren; nach der Reparatur derselbe Befehl = gezielte Wiederholung
  node scripts/helmut-lokal.js bericht          Letzten Befund anzeigen
  node scripts/helmut-lokal.js sync [--abrufen] Stand gegen origin/main (nur lesend; --abrufen = git fetch)
  node scripts/helmut-lokal.js reset            Cluster und Uhr loeschen (Werkzeuge/Berichte bleiben)

Varianten:
${Object.entries(VARIANTEN).map(([k, v]) => `  ${k.padEnd(16)} ${v}`).join("\n")}

Unterschiede zu Production und Grenzen: ${path.relative(w.ROOT, UNTERSCHIEDE)}
`;

async function main(argv) {
  const [befehl = "hilfe", ...rest] = argv;
  switch (befehl) {
    case "werkzeuge": console.log(JSON.stringify(w.bauen({ log }), null, 2)); return 0;
    case "doctor": console.log(JSON.stringify(doctor(), null, 2)); return 0;
    case "start": return einzeln(async () => { console.log(JSON.stringify(await start(), null, 2)); return 0; });
    case "stop": return einzeln(async () => { await stop(); return 0; });
    case "reset": return einzeln(async () => { await reset(); return 0; });
    case "sync": console.log(JSON.stringify(sync({ abrufen: rest.includes("--abrufen") }), null, 2)); return 0;
    case "aufzeichnen": {
      const lauf = rest[0] || letzterBericht()?.dir || "", datei = path.join(lauf, "bericht.fehlend.json");
      if (!fs.existsSync(datei)) throw Error("Keine fehlenden Adressen gefunden. Erst einen Lauf mit live-woche --echt ausführen");
      const r = await require("./lokal-umgebung/aufzeichnung").zeichneAuf(JSON.parse(fs.readFileSync(datei, "utf8")), { log: text => console.log(text) });
      console.log(JSON.stringify(r, null, 2));
      return r.rest ? 1 : 0;
    }
    case "schalter": {
      const [rolle, datei] = rest;
      if (!datei) throw Error("schalter erwartet worker oder app und eine Schalterdatei");
      const r = require("./lokal-umgebung/schalter").bericht(rolle, datei);
      console.log(JSON.stringify(r, null, 2));
      return r.offen ? 1 : 0;
    }
    case "lauf": {
      const o = { ref: "HEAD", arbeitsstand: true }, pos = [];
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--ref") { o.ref = rest[++i]; o.arbeitsstand = false; }
        else if (a === "--nur-commit") o.arbeitsstand = false;
        else if (a === "--neue-quellen") o.neueQuellen = true;
        else if (a === "--echt") o.echt = true;
        else if (a === "--menge") o.menge = true;
        else if (a === "--schalter") { o.schalter = rest[++i]; if (!o.schalter) throw Error("--schalter erwartet den Ordner mit schalter-worker.txt und schalter-app.txt"); }
        else if (a === "--ki") { o.ki = rest[++i]; if (!o.ki) throw Error("--ki erwartet simuliert oder azure"); }
        else if (a === "--azure-freigabe") { o.azureFreigabe = rest[++i]; if (!o.azureFreigabe) throw Error("--azure-freigabe erwartet eine private JSON-Datei"); }
        else if (a === "--ki-fehler") o.kiFehler = rest[++i];
        else if (a === "--ki-tageslimit") o.kiTageslimit = rest[++i];
        else if (a === "--stoerung") o.stoerung = rest[++i];
        else if (a === "--speicher") o.speicherMb = rest[++i];
        else if (a.startsWith("--")) throw new Error("Unbekannte Option " + a);
        else pos.push(a);
      }
      return einzeln(checkout => lauf(pos[0], o, checkout));
    }
    case "szenarien": console.log(szenarienListe()); return 0;
    case "szenario": {
      const o = { ref: "HEAD", arbeitsstand: true };
      for (let i = 1; i < rest.length; i++) { if (rest[i] === "--ref") { o.ref = rest[++i]; o.arbeitsstand = false; } else if (rest[i] === "--nur-commit") o.arbeitsstand = false; }
      return einzeln(checkout => szenario(rest[0], o, checkout));
    }
    case "bericht": { const b = letzterBericht(); console.log(b?.text || "Noch kein Lauf."); return b ? 0 : 1; }
    case "hilfe": case "--help": case "-h": console.log(HILFE); return 0;
    default: console.error("Unbekannter Befehl.\n" + HILFE); return 2;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(c => { process.exitCode = c; }, e => { console.error("[helmut-lokal] " + e.message); process.exitCode = 1; });
}
module.exports = { main, VARIANTEN, pruefstandEnv, sync };
