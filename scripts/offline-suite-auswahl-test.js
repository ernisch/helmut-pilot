"use strict";

// Helmut — Vertrag der Offline-Suiten-Auswahl (Standard vs. erweitert).
// =============================================================================================
// Haelt die Testorganisation technisch fest:
//   * Der STANDARD-Pflichtlauf (und damit das CI-Gate) fuehrt NUR die explizite Kernmenge
//     STANDARD aus scripts/run-offline-tests.js aus — aktuelle Schutz-/Sicherheitsvertraege,
//     die grundlegenden Vertraege des heutigen Production-Pfads.
//   * Historische Mengenläufe bleiben erhalten und aus aktiven Auswahlen ausgeschlossen.
//   * Eine neue Testdatei wird NICHT automatisch Pflicht (siehe `offline-suite-auswahl-test`).
//
// KEIN echter Netzzugriff und KEIN Testlauf: der Beweis fuehrt ausschliesslich `--list` des
// Runners aus (der vor dem Ausfuehren jeder Suite zurueckkehrt).
//
// Aufruf:  node scripts/lokal.js -- node scripts/offline-suite-auswahl-test.js

const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const RUNNER = path.join(ROOT, "scripts", "run-offline-tests.js");

// Das Modul nur LADEN, nicht scharfschalten — sonst beendet es diesen Testprozess selbst.
process.env.HELMUT_LOKALER_SCHUTZ_NUR_LADEN = "ja";
const S = require(path.join(ROOT, "scripts", "lokaler-netzschutz.js"));
delete process.env.HELMUT_LOKALER_SCHUTZ_NUR_LADEN;

// Repraesentative Schutz-/Kernvertraege, die UNBEDINGT im Standardlauf bleiben muessen.
// (Bewusst eine Auswahl je Schutzgrenze, nicht die vollstaendige Liste — die vollstaendige
// Liste steht im Runner. Faellt hier etwas heraus, ist das ein Schutzverlust.)
const MUSS_STANDARD = [
  // Mandantentrennung / Cross-Tenant / Auth / Secrets / CAS / Schreibschutz
  "netzschutz-test.js",
  "mandantentrennung-test.js",
  "cross-tenant-security-test.js",
  "tenant-guard-test.js",
  "tenant-neutrality-test.js",
  "tenant-jwt-test.js",
  "rls-policy-simulation-test.js",
  "security-hardening-sql-test.js",
  "p1-security-check.js",
  "privacy-authz-test.js",
  "cache-isolation-test.js",
  "secret-redaction-test.js",
  "admin-config-diagnose-test.js",
  "alarm-payload-test.js",
  "login-eine-mutation-test.js",
  "invite-flow-test.js",
  "auth-store-partial-test.js",
  "pipeline-lock-atomic-test.js",
  "nachhol-schreibgate-test.js",
  // Budget / Kosten / KI-Riegel
  "kosten-limits-test.js",
  "llm-budget-test.js",
  "llm-reservation-test.js",
  "testkosten-budget-test.js",
  "verstehen-169-neuversuch-test.js",
  "verstehen-169-kosten-deckel-test.js",
  // grundlegende Vertraege des heutigen Production-Pfads
  "flags-test.js",
  "source-mode-test.js",
  "migrations-organisation-test.js",
  "offline-suite-auswahl-test.js",
  "quellenpflicht-vertrag-test.js"
];

// Aus dem Pflichtlauf ausgelagerte historische Skalierungssuiten (Sprint 2026-09-23).
const HISTORISCH = [
  "narrativ-stress-1000-test.js",
  "narrativ-stufen-test.js",
  "skalierung-simulation-test.js",
  "skalierung-stufen-test.js",
  "auth-store-cas-test.js", "store-cas-test.js", "source-demand-test.js",
  "admin-profile-inventory-test.js", "starttor-full-packet-transport-test.js",
  "admin-ergebnisse-route-test.js", "v3-anbindung-test.js", "lage-check-kapazitaet-test.js",
  "skalierung-lastnachweis-test.js", "lage-aktive-fortsetzung-test.js",
  "testfenster-null500-test.js", "synthetik-500-import-test.js", "realkohorte-500-runtime-test.js",
  "github-direkt500-test.js", "end500-waechter-beleg-test.js"
];

// Bereichsspezifische/historische Suiten, die NICHT Pflicht sind (Beispiele je Domäne).
// Sie belegen, dass die Auslagerung Domänen trifft und nicht nur Zufall ist.
const NICHT_PFLICHT_BEISPIELE = [
  "briefing-frische-test.js",   // Briefing-Domäne
  "lage-test.js",               // Lage-Domäne
  "radar-test.js",              // Radar-Domäne
  "matching-relevanz-gate-test.js", // Matching-Domäne
  "helmut-tab-ui-test.js",      // UI
  "pardok-parser-test.js",      // PARDOK/Landesebene
  "berlin-neutralitaet-test.js",// Berlin/Landesmodul
  "prosa-36er-test.js"          // Prosa/Entwicklungsvertrag
];

let pass = 0;
let fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}

// Saubere Umgebung: ohne Production-Kennung, ohne DB-Adressen, Quellenmodus aus, ohne
// NODE_OPTIONS (ein vererbter Preload-Pfad mit Leerzeichen wuerde die Kindprozesse stoeren).
function sauber() {
  const env = { ...process.env };
  for (const n of S.PRODUCTION_KENNUNGEN) delete env[n];
  for (const n of [...S.DB_HOST_VARIABLEN, ...S.DB_URL_VARIABLEN]) delete env[n];
  delete env.NODE_OPTIONS;
  delete env.HELMUT_LOKALER_SCHUTZ_NUR_LADEN;
  env.HELMUT_SOURCE_MODE = "off";
  return env;
}

function liste(...extra) {
  const r = spawnSync(process.execPath, [RUNNER, "--list", ...extra],
    { encoding: "utf8", env: sauber(), timeout: 60000 });
  const aus = `${r.stdout || ""}\n${r.stderr || ""}`;
  const suiten = new Set(aus.split("\n").filter((l) => /\.js$/.test(l) && !/^\s/.test(l)));
  const zahl = (aus.match(/^(\d+) Offline-Suiten/gm) || []).map((m) => Number(m.split(" ")[0]));
  return { status: r.status, aus, suiten, zahl };
}

function main() {
  console.log("Helmut — Offline-Suiten-Auswahl: Standard (Pflicht) vs. erweitert (Regression)\n");

  console.log("== A · Standardlauf (`--list`) ==");
  const standard = liste();
  check("A1 Der Standardlisten-Aufruf endet mit Exit 0", standard.status === 0, `exit ${standard.status}`);
  check("A2 Alle repraesentativen Schutz-/Kernvertraege sind im Standardlauf",
    MUSS_STANDARD.every((f) => standard.suiten.has(f)),
    MUSS_STANDARD.filter((f) => !standard.suiten.has(f)).join(", ") || "alle");
  check("A3 Keine historische Skalierungssuite ist im Standardlauf",
    HISTORISCH.every((f) => !standard.suiten.has(f)),
    HISTORISCH.filter((f) => standard.suiten.has(f)).join(", ") || "keine");
  check("A4 Bereichsspezifische Suiten sind NICHT im Standardlauf",
    NICHT_PFLICHT_BEISPIELE.every((f) => !standard.suiten.has(f)),
    NICHT_PFLICHT_BEISPIELE.filter((f) => standard.suiten.has(f)).join(", ") || "keine");
  check("A5 Die Standardliste nennt Groesse und Modus",
    standard.zahl.length === 1 && /Standard = Pflichtlauf/.test(standard.aus),
    `gemeldet: ${standard.zahl.join(", ") || "keine"}`);
  check("A6 Die Standardliste benennt die ausgelagerten Suiten als Zahl",
    /Nicht im Standardlauf[^\n]*: \d+ Suiten/.test(standard.aus), "");

  console.log("\n== A2 · Schneller Kern (`--list --fast-core`) ==");
  const schnell = liste("--fast-core");
  check("A7 Schnellkern endet mit Exit 0", schnell.status === 0, `exit ${schnell.status}`);
  check("A8 Schnellkern ist nicht leer und echte Teilmenge des Standardlaufs",
    schnell.suiten.size > 0 && schnell.suiten.size < standard.suiten.size
      && [...schnell.suiten].every((f) => standard.suiten.has(f)),
    `Schnellkern ${schnell.suiten.size}, Standard ${standard.suiten.size}`);
  check("A9 Schnellkern enthaelt zentrale Mandanten- und Vertragspruefungen",
    ["mandantentrennung-test.js", "cross-tenant-security-test.js", "tenant-guard-test.js",
      "p1-security-check.js", "contract-snapshot-test.js"].every((f) => schnell.suiten.has(f)),
    "");

  console.log("\n== B · Erweiterter Lauf (`--list --extended`) ==");
  const erweitert = liste("--extended");
  check("B1 Der erweiterte Listen-Aufruf endet mit Exit 0", erweitert.status === 0, `exit ${erweitert.status}`);
  check("B2 Der erweiterte Lauf ist eine Obermenge des Standardlaufs",
    [...standard.suiten].every((f) => erweitert.suiten.has(f)),
    [...standard.suiten].filter((f) => !erweitert.suiten.has(f)).join(", ") || "alle");
  check("B3 Auch --extended startet keine historischen Mengensuiten",
    HISTORISCH.every((f) => !erweitert.suiten.has(f)));
  check("B4 Der erweiterte Lauf enthaelt die bereichsspezifischen Suiten",
    NICHT_PFLICHT_BEISPIELE.every((f) => erweitert.suiten.has(f)),
    NICHT_PFLICHT_BEISPIELE.filter((f) => !erweitert.suiten.has(f)).join(", ") || "alle");
  const nativeSuite = "verarbeitungskern-claim-datenbank-test.js";
  const ci = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
  check("B4a Nativer Claim-Nachtrag bleibt im eigenen netzlosen PG17-Schritt statt Offline-Sammlung",
    !erweitert.suiten.has(nativeSuite) && fs.existsSync(path.join(ROOT, "scripts", nativeSuite))
      && ci.includes("HELMUT_TEST_CORE_CONTAINER: helmut-core-pg")
      && ci.includes(`node scripts/lokal.js scripts/${nativeSuite} --production-kommentarstand`)
      && ci.includes('docker run -d --network none --name "$HELMUT_TEST_CORE_CONTAINER"'));
  const telemetrieSuite = "retention-telemetrie-datenbank-test.js";
  const morgen = fs.readFileSync(path.join(ROOT, ".github/workflows/manuelle-quellenpruefung.yml"), "utf8");
  check("B4b Telemetrie-Retention bleibt im Pflichtmorgen mit echter DB-Uhr statt Offline-Sammlung",
    !standard.suiten.has(telemetrieSuite) && !erweitert.suiten.has(telemetrieSuite)
      && ci.includes("needs: morgen-datenbank")
      && ci.includes('test "$MORGEN_DATENBANK_ERGEBNIS" = success')
      && /pull_request\|push\)\s+HELMUT_TEST_RETENTION_UHR="\$HELMUT_QUELLEN_DB_UHR"/.test(morgen)
      && morgen.includes(`node scripts/lokal.js scripts/${telemetrieSuite} | tee`)
      && morgen.includes('grep -Fxq "PASS 13  FAIL 0"'));
  const mehr = [...erweitert.suiten].filter((f) => !standard.suiten.has(f));
  check("B5 Der Standardlauf ist eine klare Minderheit der vollstaendigen Regression",
    standard.suiten.size > 0 && standard.suiten.size * 2 < erweitert.suiten.size
      && (erweitert.suiten.size - standard.suiten.size) > 200,
    `Standard ${standard.suiten.size} von ${erweitert.suiten.size}`);
  check("B6 Die erweiterte Liste traegt KEINE Standard-Kennzeichnung als Pflichtlauf",
    /erweitert = vollstaendige Regression/.test(erweitert.aus), "");
  check("B7 Standard und erweitert nennen zusammen exakt die ausgelagerten Suiten",
    mehr.length > 0 && NICHT_PFLICHT_BEISPIELE.every((f) => mehr.includes(f)), `ausgelagert: ${mehr.length}`);
  for (const args of [["--nur-bereich", "--bereich", "500-nachweis"],
    ["--nur-bereich", "--aendert", "lib/helmut/storage.js"], ["--extended", "--only", "synthetik-500"]]) {
    const bereich = liste(...args);
    check(`Mengenstopp in ${args.join(" ")}`, bereich.status === 0
      && HISTORISCH.every(f => !bereich.suiten.has(f)));
  }
  const abgelehnt = spawnSync(process.execPath, [RUNNER, "--extended", "--only", "synthetik-500-import-test.js"],
    { encoding: "utf8", env: sauber(), timeout: 10000 });
  check("Ausdrückliche historische Auswahl scheitert vor Ausführung", abgelehnt.status === 1
    && /Keine aktive Suite/.test(abgelehnt.stderr));

  console.log("\n== C · Erhalt und neue Tests ==");
  check("C1 Jede Standard-Suite existiert als Datei",
    [...standard.suiten].every((f) => fs.existsSync(path.join(ROOT, "scripts", f))),
    [...standard.suiten].filter((f) => !fs.existsSync(path.join(ROOT, "scripts", f))).join(", ") || "alle");
  check("C2 Historische Tests bleiben im Repo erhalten",
    HISTORISCH.every((f) => fs.existsSync(path.join(ROOT, "scripts", f))),
    HISTORISCH.filter((f) => !fs.existsSync(path.join(ROOT, "scripts", f))).join(", ") || "alle");
  check("C3 Eine unbekannte neue Suite ist NICHT Standard (Testauswahl bleibt bewusst)",
    !standard.suiten.has("gaenzlich-neuer-beispiel-test.js"), "");

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main();
