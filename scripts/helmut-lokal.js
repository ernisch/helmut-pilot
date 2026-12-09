#!/usr/bin/env node
"use strict";

// HELMUT lokale produktionsnahe Testumgebung — EIN zentraler Befehl (macOS).
//
//   node scripts/helmut-lokal.js hilfe
//
// Das ist KEINE Parallelversion von HELMUT. Der Befehl startet nur die Infrastruktur, die
// Production ersetzt (PostgreSQL 17.6 mit kontrollierter Uhr, PostgREST 12.2.3, Netzsperre),
// und ruft dann UNVERAENDERT den vorhandenen Quellenpruefstand auf (scripts/quellen-pruefstand.js
// -> worker.js, api/index.js, vercel.json-Crons, supabase/migrations, Queue-RPCs).
// Keine Production-Zugaenge: der Lauf bekommt eine leere Umgebung, die Netzsperre ist ein
// Betriebssystem-Mechanismus (sandbox-exec) und wird pro Lauf per echtem Verbindungsversuch belegt.

const { spawn, spawnSync, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const w = require("./lokal-umgebung/werkzeuge");
const { diagnose, alsText } = require("./lokal-umgebung/diagnose");

const RUN = path.join(w.BASIS, "run");
const PG_DIR = path.join(RUN, "pg");
const UHR = path.join(RUN, "uhr", "zeit");
const STATE = path.join(RUN, "umgebung.json");
const BERICHTE = path.join(w.BASIS, "berichte");
const SPERRE = path.join(__dirname, "lokal-umgebung/netzsperre.sb");
const VARIANTEN = Object.freeze({
  "zwei-tage": "Kapazitaetsprobe: zwei Arbeitstage, 754 Altauftraege, Poolengpass (laengster Lauf)",
  "sauberer-morgen": "Ein sauberer Morgen: Quellenfenster, PDF/DIP/ICS, Queue, Lage, Radar, Morgenbriefing",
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
    { env: pgEnv({ PGCONNECT_TIMEOUT: "3" }), encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}
const warte = ms => new Promise(r => setTimeout(r, ms));

function zustand() {
  const s = lies(STATE);
  if (!s) return { laeuft: false };
  return { ...s, laeuft: lebt(s.pid) };
}

async function start() {
  const t = w.status();
  if (!t.vollstaendig) throw new Error("Werkzeuge fehlen. Zuerst: node scripts/helmut-lokal.js werkzeuge");
  const z = zustand();
  if (z.laeuft) { log(`Datenbank laeuft bereits (Port ${z.port}).`); return z; }
  fs.mkdirSync(RUN, { recursive: true });
  if (!fs.existsSync(path.join(PG_DIR, "PG_VERSION"))) {
    log("Initialisiere Datenbankcluster …");
    execFileSync(w.pfade.initdb, ["-D", PG_DIR, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"], { env: pgEnv(), stdio: "ignore" });
  }
  schreibeUhr("2026-01-01 00:00:00");
  const port = await freierPort();
  // Gleiche Eckwerte wie Production/Linux-Pruefstand: 60 Verbindungen, 3 reserviert, UTC.
  const args = ["-D", PG_DIR, "-p", String(port), "-k", RUN, "-c", "listen_addresses=127.0.0.1", "-c", "timezone=UTC",
    "-c", "max_connections=60", "-c", "superuser_reserved_connections=3", "-c", "fsync=off", "-c", "full_page_writes=off"];
  // Direkter Start OHNE /bin/sh/pg_ctl/nohup: SIP-geschuetzte Programme streichen DYLD_*-Variablen
  // und damit die Datenbankuhr.
  const log_ = fs.openSync(path.join(RUN, "postgres.log"), "a");
  const kind = spawn(w.pfade.postgres, args, { detached: true, stdio: ["ignore", log_, log_], env: {
    ...pgEnv(), DYLD_INSERT_LIBRARIES: w.pfade.faketime, DYLD_FORCE_FLAT_NAMESPACE: "1",
    FAKETIME_TIMESTAMP_FILE: UHR, FAKETIME_NO_CACHE: "1", FAKETIME_DONT_FAKE_MONOTONIC: "1" } });
  kind.unref();
  fs.writeFileSync(STATE, JSON.stringify({ pid: kind.pid, port, gestartet: new Date().toISOString() }));
  for (let i = 0; i < 60; i++) {
    try { psql(port, "select 1"); break; } catch { await warte(500); }
    if (!lebt(kind.pid)) throw new Error("PostgreSQL ist beendet: siehe " + path.join(RUN, "postgres.log"));
  }
  // Uhr-Selbsttest wie im Linux-Pruefstand (1.1.2026 = 1767225600, danach 2.1.2026).
  if (psql(port, "select extract(epoch from now())::bigint") !== "1767225600") throw new Error("Datenbankuhr nicht kontrollierbar (libfaketime greift nicht)");
  schreibeUhr("2026-01-02 00:00:00");
  if (psql(port, "select extract(epoch from now())::bigint") !== "1767312000") throw new Error("Datenbankuhr folgt der Uhrdatei nicht");
  schreibeUhr("2026-01-01 00:00:00");
  const ist = psql(port, "show server_version") + "/" + psql(port, "show max_connections") + "/" + psql(port, "show superuser_reserved_connections");
  if (ist !== "17.6/60/3") throw new Error("Unerwartete Datenbankeckwerte: " + ist);
  log(`Datenbank bereit: PostgreSQL 17.6, 127.0.0.1:${port}, Uhr kontrollierbar.`);
  return zustand();
}

async function stop() {
  const z = zustand();
  if (z.laeuft) {
    process.kill(z.pid, "SIGTERM");
    for (let i = 0; i < 40 && lebt(z.pid); i++) await warte(250);
    if (lebt(z.pid)) process.kill(z.pid, "SIGKILL");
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
  if (abrufen) { const f = git("fetch", "origin"); if (f.status !== 0) log("git fetch fehlgeschlagen — Vergleich nutzt den alten Stand von origin/main."); }
  const head = git("rev-parse", "HEAD").stdout.trim();
  const main = git("rev-parse", "origin/main").stdout.trim();
  const branch = git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim();
  const abstand = git("rev-list", "--left-right", "--count", "origin/main...HEAD").stdout.trim().split(/\s+/);
  const schmutzig = git("status", "--porcelain", "--untracked-files=no").stdout.trim().length > 0;
  const migrationen = git("diff", "--name-only", "origin/main", "HEAD", "--", "supabase/migrations").stdout.trim().split("\n").filter(Boolean);
  return { branch, head, originMain: main, hinterMain: Number(abstand[0]), vorMain: Number(abstand[1]), arbeitsbaumSauber: !schmutzig,
    aktuell: Number(abstand[0]) === 0, migrationenGegenMain: migrationen.length };
}

const CHECKOUT = path.join(w.BASIS, "checkout");

// Eigener, privater Worktree fuer den Lauf. Gruende:
//  * Der Pruefstand startet bewusst NICHT in einem Verzeichnis mit .env*-Dateien (Schutzregel,
//    wird nicht umgangen): im Worktree liegen nur versionierte Dateien, nie Zugangsdateien.
//  * `ref` bindet den Lauf an einen exakten Commit (origin/main = Gleichstand mit GitHub).
//  * `arbeitsstand` legt zusaetzlich die lokalen, noch nicht committeten Aenderungen (versionierte
//    und neue, nicht ignorierte Dateien) darueber — fuer den Fehler-beheben-und-neu-pruefen-Kreislauf.
// Der Arbeitsbaum des Entwicklers wird dabei nur GELESEN.
const GEHEIM = /(^|\/)(\.env[^/]*|env\.local[^/]*|[^/]*\.pem|[^/]*\.key|[^/]*secret[^/]*)$/i;

function bereiteCheckoutVor({ ref = "HEAD", arbeitsstand = false }) {
  const sha = git("rev-parse", "--verify", ref + "^{commit}");
  if (sha.status !== 0) throw new Error("Unbekannte Git-Referenz: " + ref);
  const commit = sha.stdout.trim();
  if (!fs.existsSync(path.join(CHECKOUT, ".git"))) {
    fs.rmSync(CHECKOUT, { recursive: true, force: true });
    const r = git("worktree", "add", "--detach", CHECKOUT, commit);
    if (r.status !== 0) throw new Error("Worktree nicht anlegbar: " + r.stderr.split("\n")[0]);
  } else {
    // Privater Worktree: nur unser Verzeichnis wird zurueckgesetzt, nie der Arbeitsbaum des Entwicklers.
    for (const a of [["checkout", "-f", "--detach", commit], ["clean", "-fdq"]]) {
      const r = spawnSync("git", ["-C", CHECKOUT, ...a], { encoding: "utf8" });
      if (r.status !== 0) throw new Error("Worktree-Aktualisierung fehlgeschlagen: " + r.stderr.split("\n")[0]);
    }
  }
  const nm = path.join(CHECKOUT, "node_modules");
  if (!fs.existsSync(nm)) fs.symlinkSync(path.join(w.ROOT, "node_modules"), nm);
  const ueberlagert = [], geloescht = [], uebersprungen = [];
  if (arbeitsstand) {
    const liste = (...a) => git(...a).stdout.split("\0").filter(Boolean);
    const geaendert = liste("ls-files", "-z", "-m", "-o", "--exclude-standard");
    const fehlend = liste("ls-files", "-z", "-d");
    for (const rel of new Set(geaendert)) {
      if (GEHEIM.test(rel)) { uebersprungen.push(rel); continue; }
      const von = path.join(w.ROOT, rel);
      if (!fs.existsSync(von) || !fs.statSync(von).isFile()) continue;
      fs.mkdirSync(path.dirname(path.join(CHECKOUT, rel)), { recursive: true });
      fs.copyFileSync(von, path.join(CHECKOUT, rel));
      ueberlagert.push(rel);
    }
    for (const rel of fehlend) { fs.rmSync(path.join(CHECKOUT, rel), { force: true }); geloescht.push(rel); }
  }
  return { commit, ref, arbeitsstand, ueberlagert, geloescht, uebersprungenGeheim: uebersprungen };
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

function pruefstandEnv(z, laufDir, ki = {}) {
  // LEERE Umgebung: nichts aus der Sitzung (keine Production-Kennungen, keine Tokens) gelangt in den Lauf.
  return {
    PATH: `${schreibeWrapper()}:${w.pfade.pgBin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: process.env.HOME, TZ: "UTC",
    HELMUT_LOKAL_PLATTFORM: "mac",
    // Der Mac unter OS-Netzsperre ist langsamer als der Runner: 24-Minuten-Grenze des Pruefstands auf 240 verlaengern.
    HELMUT_LOKAL_ZEITGRENZE_MIN: "240",
    // Die lokale Datenbank nutzt Vertrauens-Anmeldung (nur 127.0.0.1); einzelne Suiten verlangen formal
    // ein Passwort. Platzhalter, nirgends ein echtes Geheimnis.
    PGPASSWORD: "helmut-lokal-vertrauensanmeldung",
    // Mac-Ausgleich fuer sporadische EPERM der OS-Netzsperre (nur Loopback, gezaehlt, siehe Modul).
    // Optional: --speicher <MB> begrenzt den V8-Heap (Speicherdruck-Probe; Cloud-Speicherlimits sind damit nur angenaehert).
    NODE_OPTIONS: `--require ${path.join(CHECKOUT, "scripts/lokal-umgebung/eperm-wiederholung.js")}${ki.speicherMb ? ` --max-old-space-size=${ki.speicherMb}` : ""}`,
    HELMUT_TEST_PG_HOST: "127.0.0.1", HELMUT_TEST_PG_PORT: String(z.port), HELMUT_TEST_PG_USER: "postgres",
    HELMUT_TEST_POSTGREST_BIN: w.pfade.postgrest, HELMUT_QUELLEN_DB_UHR: UHR,
    HELMUT_QUELLEN_PRUEFBERICHT: path.join(laufDir, "bericht"),
    // KI-Modi (siehe scripts/lokal-umgebung/ki-modi.js): nur diese Schalter, nie ein Schluessel.
    HELMUT_LOKAL_KI_MODUS: ki.modus || "simuliert",
    HELMUT_LOKAL_KI_PROTOKOLL: path.join(laufDir, "ki-protokoll.json"),
    ...(ki.gateway ? { HELMUT_LOKAL_KI_GATEWAY: ki.gateway } : {}),
    ...(ki.fehler ? { HELMUT_LOKAL_KI_FEHLER: ki.fehler } : {}),
    ...(ki.tageslimit ? { HELMUT_LOKAL_KI_TAGESLIMIT_USD: String(ki.tageslimit) } : {}),
    ...(ki.stoerung ? { HELMUT_LOKAL_STOERUNG: ki.stoerung } : {})
  };
}

async function lauf(variante = "sauberer-morgen", opt = {}) {
  if (!Object.hasOwn(VARIANTEN, variante)) throw new Error("Variante unbekannt: " + Object.keys(VARIANTEN).join(", "));
  if (process.platform !== "darwin") throw new Error("Dieser Befehl ist der Mac-Weg; unter Linux gilt der Docker-Weg der CI (manuelle-quellenpruefung.yml).");
  const z = await start();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const laufDir = path.join(BERICHTE, `${stamp}-${variante}`);
  fs.mkdirSync(laufDir, { recursive: true });
  schreibeUhr("2026-01-01 00:00:00");
  const stand = sync();
  const co = bereiteCheckoutVor(opt);
  fs.writeFileSync(path.join(laufDir, "stand.json"), JSON.stringify({ ...stand, variante, checkout: co, start: new Date().toISOString() }, null, 2));
  log(`Lauf „${variante}“ auf ${co.ref}@${co.commit.slice(0, 8)}${co.arbeitsstand ? ` + ${co.ueberlagert.length} lokale Dateiaenderungen` : ""} (Entwicklerzweig ${stand.branch}: ${stand.hinterMain} Commits hinter origin/main) …`);
  // KI-Modus festlegen und pruefen, BEVOR irgendetwas startet.
  const kiModi = require("./lokal-umgebung/ki-modi");
  const ki = { modus: opt.ki || "simuliert", fehler: opt.kiFehler, tageslimit: opt.kiTageslimit, stoerung: opt.stoerung, speicherMb: opt.speicherMb };
  if (ki.speicherMb !== undefined && !(Number(ki.speicherMb) >= 64 && Number(ki.speicherMb) <= 16384)) throw new Error("--speicher: 64 bis 16384 (MB)");
  if (ki.stoerung) require("./lokal-umgebung/stoerungen"); // Angabe frueh pruefen (wirft bei Fehler)
  kiModi.parseFehler(ki.fehler); kiModi.parseTageslimit(ki.tageslimit);
  let gatewayProzess = null;
  if (ki.modus !== "simuliert" && ki.modus !== "azure") throw new Error("--ki: simuliert | azure");
  if (ki.modus === "azure") {
    const akt = kiModi.pruefeAzureAktivierung(process.env, { bestaetigt: !!opt.kiJa });
    if (!akt.ok) throw new Error("Echte KI nicht freigegeben:\n - " + akt.fehler.join("\n - "));
    log(`ECHTE KI AKTIV: Azure-Testressource ${akt.host} (getrennter Testzugang, ueber lokales Gateway, max. ${process.env.HELMUT_LOKAL_KI_MAX_AUFRUFE || 40} Aufrufe). Kosten entstehen bis zur Tagesgrenze des Kostenvertrags.`);
    gatewayProzess = spawn(process.execPath, [path.join(CHECKOUT, "scripts/lokal-umgebung/ki-gateway.js")], {
      cwd: CHECKOUT, stdio: ["ignore", "pipe", "inherit"],
      // Nur der Testzugang erreicht das Gateway; sonst nichts aus der Sitzung.
      env: { PATH: process.env.PATH, HELMUT_LOKAL_AZURE_TEST_ENDPOINT: process.env.HELMUT_LOKAL_AZURE_TEST_ENDPOINT,
        HELMUT_LOKAL_AZURE_TEST_KEY: process.env.HELMUT_LOKAL_AZURE_TEST_KEY, HELMUT_LOKAL_KI_MAX_AUFRUFE: process.env.HELMUT_LOKAL_KI_MAX_AUFRUFE || "" } });
    ki.gateway = await new Promise((res, rej) => {
      gatewayProzess.stdout.once("data", d => { try { res(JSON.parse(String(d)).url); } catch (e) { rej(e); } });
      gatewayProzess.on("exit", () => rej(new Error("KI-Gateway beendet")));
    });
  }
  const konsole = fs.createWriteStream(path.join(laufDir, "konsole.log"));
  const kind = spawn("sandbox-exec", ["-f", SPERRE, process.execPath, path.join(CHECKOUT, "scripts/lokal.js"), "--", process.execPath,
    path.join(CHECKOUT, "scripts/quellen-entwicklungspruefung.js"), "produktionsnah", "ohne", variante],
  { cwd: CHECKOUT, env: pruefstandEnv(z, laufDir, ki), stdio: ["ignore", "pipe", "pipe"] });
  kind.stdout.on("data", d => { konsole.write(d); process.stdout.write(d); });
  kind.stderr.on("data", d => { konsole.write(d); process.stderr.write(d); });
  const code = await new Promise(res => kind.on("exit", c => res(c == null ? 1 : c)));
  konsole.end();
  if (gatewayProzess) gatewayProzess.kill("SIGTERM");
  const bericht = lies(path.join(laufDir, "bericht.json"));
  const d = diagnose({ bericht, konsole: fs.readFileSync(path.join(laufDir, "konsole.log"), "utf8"), exitCode: code,
    stoerungen: lies(path.join(laufDir, "bericht.stoerungen.json")),
    ki: { ...(lies(path.join(laufDir, "ki-protokoll.json")) || { modus: ki.modus, anfragen: 0, injiziert: {} }), fehlerSpec: ki.fehler || null, tageslimit: ki.tageslimit || null } });
  const text = alsText(d, { variante, laufDir });
  fs.writeFileSync(path.join(laufDir, "ergebnis.md"), text);
  fs.writeFileSync(path.join(laufDir, "diagnose.json"), JSON.stringify(d, null, 2));
  fs.writeFileSync(path.join(BERICHTE, "letzter"), laufDir);
  process.stdout.write("\n" + text);
  return code;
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
async function szenario(id, opt = {}) {
  const { finde } = require("./lokal-umgebung/szenarien");
  const sz = finde(id);
  if (!sz) throw new Error("Szenario unbekannt. Liste: node scripts/helmut-lokal.js szenarien");
  const zeit = new Date().toISOString();
  let code, details = null;
  if (sz.art === "pruefstand") {
    code = await lauf(sz.variante, { ...opt, ...(sz.optionen || {}) });
    details = { bericht: (letzterBericht() || {}).dir || null };
  } else {
    const z = await start();
    const co = bereiteCheckoutVor(opt);
    log(`Szenario „${sz.id}“: ${sz.tests.length} vorhandene Suite(n) auf ${co.commit.slice(0, 8)}${co.arbeitsstand ? ` + ${co.ueberlagert.length} lokale Dateiaenderungen` : ""}`);
    const ergebnisse = [];
    for (const t of sz.tests) {
      const laufDir = path.join(BERICHTE, "szenario-" + id);
      fs.mkdirSync(laufDir, { recursive: true });
      const r = spawnSync("sandbox-exec", ["-f", SPERRE, process.execPath, path.join(CHECKOUT, "scripts/lokal.js"), path.join(CHECKOUT, "scripts", t)],
        { cwd: CHECKOUT, env: pruefstandEnv(z, laufDir), encoding: "utf8", timeout: 20 * 60000, maxBuffer: 1 << 26 });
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
  const stand = sync();
  const vorher = merkeErgebnis(id, { zeit, commit: stand.head, ergebnis: code === 0 ? "bestanden" : "fehlgeschlagen", ...details });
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
  const sperre = require("./lokal-umgebung/os-netzsperre");
  let netz = { ok: false, grund: "nicht-geprueft" };
  const r = spawnSync("sandbox-exec", ["-f", SPERRE, process.execPath, "-e", `const {pruefeOsNetzsperre}=require(${JSON.stringify(path.join(__dirname, "lokal-umgebung/os-netzsperre"))});console.log(JSON.stringify(pruefeOsNetzsperre()))`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  try { netz = JSON.parse(r.stdout.trim()); } catch { /* bleibt nicht-geprueft */ }
  void sperre;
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
                                                KI: --ki simuliert (Standard, 0 USD) | --ki azure --ki-ja (echte Azure-TESTRESSOURCE,
                                                    nur mit HELMUT_LOKAL_AZURE_TEST_ENDPOINT/_KEY, Gateway, Kostenvertrag aktiv)
                                                    --ki-fehler timeout:2,fehlformat:1:3   (Art:Anzahl:ab-Aufruf; Arten siehe Doku)
                                                    --ki-tageslimit 0.001                  (ausgeschoepftes Kostenlimit, echter Kostenvertrag)
                                                --speicher <MB>   V8-Heap-Grenze (Speicherdruck; Cloud-Limits nur angenaehert)
                                                Infrastruktur: --stoerung db-ausfall@03:00+4,neustart@03:15
                                                    (Supabase-API-Ausfall fuer 4 Slots; Server-/Worker-Neustart)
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
    case "start": console.log(JSON.stringify(await start(), null, 2)); return 0;
    case "stop": await stop(); return 0;
    case "reset": await reset(); return 0;
    case "sync": console.log(JSON.stringify(sync({ abrufen: rest.includes("--abrufen") }), null, 2)); return 0;
    case "lauf": {
      const o = { ref: "HEAD", arbeitsstand: true }, pos = [];
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--ref") { o.ref = rest[++i]; o.arbeitsstand = false; }
        else if (a === "--nur-commit") o.arbeitsstand = false;
        else if (a === "--ki") o.ki = rest[++i];
        else if (a === "--ki-ja") o.kiJa = true;
        else if (a === "--ki-fehler") o.kiFehler = rest[++i];
        else if (a === "--ki-tageslimit") o.kiTageslimit = rest[++i];
        else if (a === "--stoerung") o.stoerung = rest[++i];
        else if (a === "--speicher") o.speicherMb = rest[++i];
        else if (a.startsWith("--")) throw new Error("Unbekannte Option " + a);
        else pos.push(a);
      }
      return lauf(pos[0], o);
    }
    case "szenarien": console.log(szenarienListe()); return 0;
    case "szenario": {
      const o = { ref: "HEAD", arbeitsstand: true };
      for (let i = 1; i < rest.length; i++) { if (rest[i] === "--ref") { o.ref = rest[++i]; o.arbeitsstand = false; } else if (rest[i] === "--nur-commit") o.arbeitsstand = false; }
      return szenario(rest[0], o);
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
