"use strict";

// Werkzeugkette der lokalen produktionsnahen Testumgebung (macOS).
// Alles landet unter .helmut-lokal/ (nicht im Git, kein Eingriff in Homebrew oder das System).
//
// Gleiche Versionen wie der Linux-Pruefstand der CI (.github/actions/w15-existing-tools):
//   PostgreSQL 17.6 (Production: 17.6.1.127), PostgREST 12.2.3, pgvector.
// Dazu libfaketime fuer die kontrollierte Datenbankuhr (wie der Linux-Pruefstand).
//
// Pruefsummen: PostgreSQL gegen die vom Projekt veroeffentlichte .sha256-Datei verifiziert.
// PostgREST, pgvector und libfaketime hat das Projekt fuer diese Quellen nicht ueber eine
// unabhaengige Datei veroeffentlicht; die Summen sind beim ersten Bezug (TLS, GitHub-Release/
// Tag) festgehalten (TOFU) — spaetere Abweichung bricht den Bau ab.

const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const BASIS = process.env.HELMUT_LOKAL_BESTAND
  ? fs.realpathSync(process.env.HELMUT_LOKAL_BESTAND) : path.join(ROOT, ".helmut-lokal");
const PREFIX = path.join(BASIS, "prefix");
const BIN = path.join(BASIS, "bin");

const QUELLEN = Object.freeze({
  postgresql: { version: "17.6", datei: "postgresql-17.6.tar.bz2",
    url: "https://ftp.postgresql.org/pub/source/v17.6/postgresql-17.6.tar.bz2",
    sha256: "e0630a3600aea27511715563259ec2111cd5f4353a4b040e0be827f94cd7a8b0", beleg: "postgresql.org .sha256" },
  postgrest: { version: "12.2.3", datei: "postgrest.tar.xz",
    url: "https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-macos-x64.tar.xz",
    sha256: "b67ad1de656cccb0338f9421297909ad0f2cc85a1b571592e40484a5fd52195f", beleg: "TOFU" },
  pgvector: { version: "0.8.1", datei: "pgvector.tar.gz",
    url: "https://github.com/pgvector/pgvector/archive/refs/tags/v0.8.1.tar.gz",
    sha256: "a9094dfb85ccdde3cbb295f1086d4c71a20db1d26bf1d6c39f07a7d164033eb4", beleg: "TOFU" },
  libfaketime: { version: "0.9.12", datei: "libfaketime.tar.gz",
    url: "https://github.com/wolfcw/libfaketime/archive/refs/tags/v0.9.12.tar.gz",
    sha256: "4fc32218697c052adcdc5ee395581f2554ca56d086ac817ced2be0d6f1f8a9fa", beleg: "TOFU" }
});

const pfade = Object.freeze({
  pgBin: path.join(PREFIX, "bin"),
  postgres: path.join(PREFIX, "bin/postgres"),
  psql: path.join(PREFIX, "bin/psql"),
  initdb: path.join(PREFIX, "bin/initdb"),
  postgrest: path.join(BIN, "postgrest"),
  faketime: path.join(PREFIX, "lib/libfaketime.1.dylib"),
  vektor: path.join(PREFIX, "lib/postgresql/vector.dylib")
});

function sha256(datei) { return createHash("sha256").update(fs.readFileSync(datei)).digest("hex"); }
function sh(befehl, args, opt = {}) { return execFileSync(befehl, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", ...opt }); }

function status() {
  const vorhanden = Object.fromEntries(Object.entries(pfade).map(([k, p]) => [k, fs.existsSync(p)]));
  let versionen = {};
  if (vorhanden.postgres) versionen.postgresql = sh(pfade.postgres, ["--version"]).trim();
  if (vorhanden.postgrest) {
    try { versionen.postgrest = sh(pfade.postgrest, ["--version"]).trim(); } catch (e) { versionen.postgrest = "nicht lauffaehig"; }
  }
  return { vollstaendig: Object.values(vorhanden).every(Boolean), vorhanden, versionen };
}

function lade(name, log) {
  const q = QUELLEN[name];
  const ziel = path.join(BASIS, "dl", q.datei);
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  if (!fs.existsSync(ziel) || sha256(ziel) !== q.sha256) {
    log(`Lade ${name} ${q.version} …`);
    sh("curl", ["-fsSL", "--max-time", "300", "-o", ziel, q.url]);
  }
  if (sha256(ziel) !== q.sha256) throw new Error(`Pruefsumme von ${name} weicht ab — Abbruch`);
  return ziel;
}

function entpacke(archiv, ziel, flags) {
  fs.rmSync(ziel, { recursive: true, force: true });
  fs.mkdirSync(ziel, { recursive: true });
  sh("tar", [flags, archiv, "-C", ziel, "--strip-components=1"]);
}

function bauen({ log = console.error } = {}) {
  if (process.platform !== "darwin") throw new Error("Dieser Bau ist fuer macOS; unter Linux gilt der Docker-Weg der CI.");
  if (process.arch !== "x64") throw new Error("PostgREST-Binaerdatei ist auf x64 gepinnt; arm64 benoetigt eine eigene gepruefte Quelle.");
  for (const werkzeug of ["cc", "make", "install_name_tool", "codesign"]) sh("which", [werkzeug]);
  fs.mkdirSync(path.join(BASIS, "src"), { recursive: true });
  const nproc = sh("sysctl", ["-n", "hw.ncpu"]).trim();
  const s = status();

  if (!s.vorhanden.postgres) {
    const src = path.join(BASIS, "src/postgresql");
    entpacke(lade("postgresql", log), src, "xjf");
    log("Baue PostgreSQL 17.6 (einige Minuten) …");
    sh("./configure", [`--prefix=${PREFIX}`, "--without-icu", "--without-readline", "--without-zlib"], { cwd: src });
    sh("make", ["-j", nproc, "-s"], { cwd: src, maxBuffer: 1 << 28 });
    sh("make", ["-s", "install"], { cwd: src, maxBuffer: 1 << 28 });
  }
  if (!s.vorhanden.vektor) {
    const src = path.join(BASIS, "src/pgvector");
    entpacke(lade("pgvector", log), src, "xzf");
    log("Baue pgvector …");
    const pgc = path.join(pfade.pgBin, "pg_config");
    sh("make", ["-s", `PG_CONFIG=${pgc}`], { cwd: src });
    sh("make", ["-s", "install", `PG_CONFIG=${pgc}`], { cwd: src });
  }
  if (!s.vorhanden.faketime) {
    const src = path.join(BASIS, "src/libfaketime");
    entpacke(lade("libfaketime", log), src, "xzf");
    log("Baue libfaketime …");
    // macOS-Makefile (dyld-Interposing); das Linux-Makefile uebersetzt auf Darwin nicht.
    sh("make", ["-f", "Makefile.OSX", "-s"], { cwd: path.join(src, "src") });
    fs.copyFileSync(path.join(src, "src/libfaketime.1.dylib"), pfade.faketime);
  }
  if (!s.vorhanden.postgrest || s.versionen.postgrest === "nicht lauffaehig") {
    fs.mkdirSync(BIN, { recursive: true });
    const tmp = path.join(BASIS, "src/postgrest");
    entpacke(lade("postgrest", log), tmp, "xJf");
    fs.copyFileSync(path.join(tmp, "postgrest"), pfade.postgrest);
    fs.chmodSync(pfade.postgrest, 0o755);
    // Die Release-Datei verweist auf ein fremdes libpq (postgresql@14 aus Homebrew). Umlenken auf
    // das libpq des selbst gebauten PostgreSQL 17.6; danach neu signieren (ad hoc).
    const alt = sh("otool", ["-L", pfade.postgrest]).split("\n").map(z => z.trim().split(" ")[0]).find(z => /libpq\.5\.dylib$/.test(z));
    if (alt) sh("install_name_tool", ["-change", alt, "@executable_path/../prefix/lib/libpq.5.dylib", pfade.postgrest]);
    sh("codesign", ["--force", "-s", "-", pfade.postgrest]);
  }
  const ende = status();
  if (!ende.vollstaendig) throw new Error("Werkzeugkette unvollstaendig: " + JSON.stringify(ende.vorhanden));
  if (!/PostgREST 12\.2\.3/.test(ende.versionen.postgrest || "")) throw new Error("PostgREST-Version unerwartet");
  return ende;
}

module.exports = { QUELLEN, pfade, status, bauen, BASIS, ROOT };
