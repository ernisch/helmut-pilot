"use strict";

// Helmut — Vertrag der automatischen Bereichsauswahl (Standard vs. Bereich vs. Extended).
// =============================================================================================
// Beweist die deterministische Zuordnung „geänderte Datei -> Bereich -> Fach-Regressionstests"
// (scripts/bereichsauswahl.js) und dass die Bereichs-Suiten die Standardmenge NICHT doppeln.
// REINE LOGIK plus echte Runner-Aufrufe mit `--list` (führen KEINE Suiten aus).
//
// Aufruf:  node scripts/lokal.js -- node scripts/bereichsauswahl-test.js

const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const RUNNER = path.join(ROOT, "scripts", "run-offline-tests.js");

const R = require(path.join(ROOT, "scripts", "run-offline-tests.js"));
const A = require(path.join(ROOT, "scripts", "bereichsauswahl.js"));

const ALLE = R.collectSuites();
const STANDARD = R.STANDARD;
const NEUE_PFLICHTVERTRAEGE = ["auth-store-partial-test.js", "starttor-preserved-controls-test.js",
  "starttor-counter-head-test.js"];
// Die Standardmenge darf NIE schrumpfen. Sie darf nur durch einen bewussten,
// belegten Zuwachs wachsen (neuer Pflichtvertrag im Runner). Ein hartes
// Gleichheitsziel machte jeden solchen Zuwachs zu einem roten CI, ohne einen
// Fehler zu benennen — genau das war F13 am 02.12.2026 (Stand 117 statt 114).
// Belegter Zuwachs seit 465d27bb (114): ko-quellenfassungen-datenbank-test,
// helmut-hybrid-test, hetzner-quellenworker-test, worker-queue-quittung-test.
const MINDEST_STANDARDANZAHL = 117;

// Modul nur LADEN (nicht scharfschalten) fuer eine saubere Kindprozess-Umgebung.
process.env.HELMUT_LOKALER_SCHUTZ_NUR_LADEN = "ja";
const S = require(path.join(ROOT, "scripts", "lokaler-netzschutz.js"));
delete process.env.HELMUT_LOKALER_SCHUTZ_NUR_LADEN;

let pass = 0;
let fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}

function sauber() {
  const env = { ...process.env };
  for (const n of S.PRODUCTION_KENNUNGEN) delete env[n];
  for (const n of [...S.DB_HOST_VARIABLEN, ...S.DB_URL_VARIABLEN]) delete env[n];
  delete env.NODE_OPTIONS;
  delete env.HELMUT_LOKALER_SCHUTZ_NUR_LADEN;
  env.HELMUT_SOURCE_MODE = "off";
  return env;
}

function runnerListe(...extraArgs) {
  const r = spawnSync(process.execPath, [RUNNER, "--list", ...extraArgs],
    { encoding: "utf8", env: sauber(), timeout: 60000 });
  const aus = `${r.stdout || ""}\n${r.stderr || ""}`;
  const suiten = aus.split("\n").filter((l) => /\.js$/.test(l) && !/^\s/.test(l));
  return { status: r.status, aus, suiten };
}

const waehle = (dateien) => A.bereichsSuiten(dateien, ALLE, STANDARD);

function main() {
  console.log("Helmut — automatische Bereichsauswahl (Standard vs. Bereich vs. Extended)\n");

  // ── A · Pflichtbereiche vorhanden ─────────────────────────────────────────────
  console.log("== A · Bereiche und Standardmenge ==");
  const pflicht = ["briefing", "lage", "radar", "quellen", "verstehen", "profil", "auth",
    "admin", "matching-scoring", "ui", "landesmodule-pardok", "warteschlange-pipeline",
    "datenbank-migration"];
  check("A1 Alle geforderten Fachbereiche sind definiert",
    pflicht.every((b) => A.BEREICHE[b]), pflicht.filter((b) => !A.BEREICHE[b]).join(", ") || "alle");
  const leere = Object.keys(A.BEREICHE).filter((b) => A.suitenFuerBereiche(ALLE, [b]).length === 0);
  check("A2 Kein Bereich ist leer (jeder Bereich trifft Suiten)", leere.length === 0,
    leere.join(", ") || "alle belegt");
  check("A3 Standardmenge schrumpft nie und traegt die ausdrücklichen Schutzverträge",
    STANDARD.size >= MINDEST_STANDARDANZAHL
      && NEUE_PFLICHTVERTRAEGE.every(f => STANDARD.has(f)), `Standard ${STANDARD.size}`);
  check("A4 Die Sammlung waechst nur um bewusst ergaenzte Tests (>= 457) und der neue Auswahltest ist NICHT Standard",
    ALLE.length >= 457 && ALLE.includes("bereichsauswahl-test.js") && !STANDARD.has("bereichsauswahl-test.js"),
    `erweitert ${ALLE.length}`);

  // ── B · Einzelne Fachbereiche ─────────────────────────────────────────────────
  console.log("\n== B · Einzelne Fachbereiche ==");
  const bBriefing = waehle(["lib/helmut/briefing-lauf.js"]);
  check("B1 Briefing-Aenderung waehlt den Bereich briefing",
    bBriefing.bereiche.includes("briefing") && !bBriefing.konservativ, JSON.stringify(bBriefing.bereiche));
  const profilhashSuite = "profilhash-integration-test.js";
  check("B2 Briefing-Aenderung liefert Briefing-Regression",
    bBriefing.suiten.length > 0 && bBriefing.suiten.every((f) => f === profilhashSuite
      || /^briefing|^morgen|^ereignisbindung-heute|^contract-adapter|^ergebnisstand-vertrag|^decisions/.test(f)),
    `${bBriefing.suiten.length} Suiten`);
  for (const datei of ["briefing-speicher.js", "briefing-profilkontext.js"]) {
    const auswahl = runnerListe("--nur-bereich", "--aendert", `lib/helmut/${datei}`, "--ohne-morgenpflicht");
    const anzahl = auswahl.suiten.filter((suite) => suite === profilhashSuite).length;
    check(`B2 Profilhash-Regression fuer ${datei} genau einmal`,
      auswahl.status === 0 && anzahl === 1, `${anzahl} Treffer, Exit ${auswahl.status}`);
  }
  check("B2 Buero-Aenderung (office.js) fuehrt den Ehrlichkeitstest mit",
    waehle(["lib/helmut/office.js"]).suiten.includes("buero-ehrlichkeit-test.js"));
  const bLage = waehle(["lib/helmut/lage.js"]);
  check("B3 Lage-Aenderung waehlt den Bereich lage",
    bLage.bereiche.includes("lage") && bLage.suiten.length > 0 && bLage.suiten.every((f) => /^lage/.test(f)),
    `${bLage.suiten.length} Suiten`);
  const bQuellen = waehle(["lib/helmut/scheduler.js"]);
  check("B4 Quellen-Aenderung waehlt den Bereich quellen",
    bQuellen.bereiche.includes("quellen") && bQuellen.suiten.length > 0, `${bQuellen.suiten.length} Suiten`);
  const bRadar = waehle(["lib/helmut/radar.js"]);
  check("B5 Radar-Aenderung waehlt den Bereich radar",
    bRadar.bereiche.includes("radar") && bRadar.suiten.every((f) => /^radar/.test(f)),
    `${bRadar.suiten.length} Suiten`);
  const bTestdatei = waehle(["scripts/lage-visible-vorgaenge-test.js"]);
  check("B6 Eine geaenderte Fach-Testdatei gehoert ueber ihren Namen zu ihrem Bereich",
    bTestdatei.bereiche.includes("lage") && !bTestdatei.konservativ, JSON.stringify(bTestdatei.bereiche));

  const bVerwaltung = waehle(["docs/CURRENT_STATE.md", "scripts/original-verwaltung-paket.js",
    "scripts/original-verwaltung-test.js", "verwaltung/original-adapter.mjs"]);
  check("B7 Verwaltungsintegration loest nur Admin-Regression aus",
    JSON.stringify(bVerwaltung.bereiche) === JSON.stringify(["admin"])
      && !bVerwaltung.konservativ && bVerwaltung.unbekannt.length === 0
      && bVerwaltung.suiten.includes("admin-bypass-account-mode-test.js")
      && bVerwaltung.suiten.includes("admin-neue-routen-test.js")
      && bVerwaltung.suiten.includes("admin-verwaltung-ergebnisse-test.js")
      && !bVerwaltung.suiten.includes("original-verwaltung-test.js")
      && bVerwaltung.suiten.every(f => /^admin/.test(f)),
    `${bVerwaltung.suiten.length} Admin-Suiten`);
  const bVerwaltungsdatei = waehle(["verwaltung/index.html", "verwaltung/styles.css"]);
  check("B8 Eigene Verwaltungsdateien sind relevant und kein unerkannter Code",
    A.istRelevant("verwaltung/original-adapter.mjs")
      && A.istRelevant("verwaltung/index.html")
      && !A.istRelevant("verwaltung/README.md")
      && JSON.stringify(bVerwaltungsdatei.bereiche) === JSON.stringify(["admin", "ui"])
      && !bVerwaltungsdatei.konservativ
      && bVerwaltungsdatei.suiten.includes("admin-bypass-account-mode-test.js")
      && bVerwaltungsdatei.suiten.some(f => /^admin/.test(f))
      && !bVerwaltungsdatei.suiten.includes("original-verwaltung-test.js"), "");

  // ── C · Mehrere Bereiche = Vereinigung, keine Doppel ─────────────────────────
  console.log("\n== C · Mehrere Bereiche und Doppelvermeidung ==");
  const bMehr = waehle(["lib/helmut/briefing-lauf.js", "lib/helmut/lage.js"]);
  check("C1 Zwei Bereiche liefern die Vereinigung",
    bMehr.bereiche.includes("briefing") && bMehr.bereiche.includes("lage")
      && bBriefing.suiten.every((f) => bMehr.suiten.includes(f))
      && bLage.suiten.every((f) => bMehr.suiten.includes(f)),
    JSON.stringify(bMehr.bereiche));
  const ohneDoppel = (su) => new Set(su).size === su.length;
  check("C2 Keine doppelten Suiten in der Bereichsauswahl", ohneDoppel(bMehr.suiten) && ohneDoppel(bQuellen.suiten), "");
  check("C3 Keine Bereichs-Suite ist gleichzeitig Standard (kein Doppellauf)",
    bMehr.suiten.every((f) => !STANDARD.has(f)) && bQuellen.suiten.every((f) => !STANDARD.has(f)), "");

  const ausfuehrer = waehle(["lib/helmut/synthetik-500-executor.js"]);
  check("C-Ausführer Historische Datei bleibt zugeordnet, Mengensuiten bleiben aus",
    JSON.stringify(ausfuehrer.bereiche) === JSON.stringify(["500-nachweis"])
      && !ausfuehrer.konservativ && !ausfuehrer.suiten.some(f => /500[-_.]/.test(f)));
  const tagesbuch = waehle(["lib/helmut/synthetik-500-eu-daybook-init.js"]);
  check("C-Tagesbuch Historische Suiten bleiben von Standard und Bereich ausgeschlossen",
    JSON.stringify(tagesbuch.bereiche) === JSON.stringify(["500-nachweis"])
      && !tagesbuch.konservativ && !tagesbuch.suiten.some(f => /500[-_.]/.test(f))
      && !ALLE.includes("synthetik-500-eu-daybook-init-datenbank-test.js"));

  // ── D · Fail closed und konservativ ───────────────────────────────────────────
  console.log("\n== D · Fail closed, konservativ, Kerndateien ==");
  const dDoc = waehle(["docs/CURRENT_STATE.md", "README.md", "belege/x.json"]);
  check("D1 Reine Dokumentation startet keine Fachregression",
    dDoc.suiten.length === 0 && dDoc.bereiche.length === 0 && dDoc.unbekannt.length === 0 && !dDoc.konservativ,
    JSON.stringify(dDoc));
  const dUnbekannt = waehle(["lib/helmut/voellig-neu-erfunden.js"]);
  check("D2 Eine unbekannte relevante Datei wird NICHT still ignoriert",
    dUnbekannt.konservativ && dUnbekannt.unbekannt.includes("lib/helmut/voellig-neu-erfunden.js") && dUnbekannt.suiten.length > 0,
    `konservativ, ${dUnbekannt.suiten.length} Suiten`);
  const dTestUnbekannt = waehle(["scripts/bereichsauswahl-test.js"]);
  check("D2b Ein Test OHNE Bereichstreffer wird konservativ behandelt (fail closed)",
    dTestUnbekannt.konservativ && dTestUnbekannt.unbekannt.includes("scripts/bereichsauswahl-test.js"), "");
  const dKern = waehle(["lib/helmut/storage.js"]);
  check("D3 Eine geteilte Kerndatei fuehrt zur konservativen Sammelmenge",
    dKern.konservativ && dKern.suiten.length > 0, `${dKern.suiten.length} Suiten`);
  const dTestauswahl = waehle(["scripts/bereichsauswahl.js"]);
  check("D4 Eine Aenderung der Testauswahl selbst fuehrt konservativ zu allen Bereichen",
    dTestauswahl.konservativ && dTestauswahl.suiten.length > 0, `${dTestauswahl.suiten.length} Suiten`);
  const dSammlung = waehle(["lib/helmut/voellig-neu.js"]).suiten;
  check("D5 Konservativ ist kleiner als die vollstaendige Regression",
    dSammlung.length < ALLE.length && dSammlung.every((f) => ALLE.includes(f)),
    `${dSammlung.length} < ${ALLE.length}`);

  // ── E · Sammeldateien (je Datei eigene Zuordnung) ────────────────────────────
  console.log("\n== E · Sammeldateien ==");
  const alleBereiche = Object.keys(A.BEREICHE).sort();
  const client = waehle(["client.js"]);
  check("E1 client.js loest NICHT die gesamte Regression aus",
    !client.konservativ && client.suiten.length < ALLE.length, `${client.suiten.length} < ${ALLE.length}`);
  check("E2 client.js aktiviert den Bereich radar (belegte Radar-Darstellung)",
    client.bereiche.includes("radar"), JSON.stringify(client.bereiche));
  check("E3 client.js waehlt mindestens einen Radar-Test (radar-ui-test.js)",
    client.suiten.includes("radar-ui-test.js"), "");
  check("E4 client.js enthaelt weiterhin die uebrigen Client-Bereiche",
    ["ui", "briefing", "lage", "admin", "profil", "auth"].every((b) => client.bereiche.includes(b)),
    JSON.stringify(client.bereiche));
  const server = waehle(["server.js"]);
  const serverErwartet = ["admin", "auth", "briefing", "lage", "quellen", "verstehen",
    "warteschlange-pipeline", "radar", "profil", "b055", "500-nachweis"];
  check("E5 server.js erhaelt alle belegten Server-Bereiche",
    serverErwartet.every((b) => server.bereiche.includes(b)) && !server.konservativ,
    JSON.stringify(server.bereiche));
  const api = waehle(["api/index.js"]);
  check("E6 api/index.js (require '../server') ergibt dieselben Bereiche wie server.js",
    JSON.stringify(api.bereiche) === JSON.stringify(server.bereiche), JSON.stringify(api.bereiche));
  const lam = waehle(["lambda/index.js"]);
  check("E7 lambda/ ergibt nur warteschlange-pipeline",
    JSON.stringify(lam.bereiche) === JSON.stringify(["warteschlange-pipeline"]), JSON.stringify(lam.bereiche));
  const css = waehle(["styles.css"]);
  check("E8 styles.css loest nur ui aus",
    JSON.stringify(css.bereiche) === JSON.stringify(["ui"]), JSON.stringify(css.bereiche));
  const html = waehle(["index.html"]);
  check("E9 index.html loest nur ui aus",
    JSON.stringify(html.bereiche) === JSON.stringify(["ui"]), JSON.stringify(html.bereiche));
  const sw = waehle(["sw.js"]);
  check("E10 sw.js loest nur ui aus",
    JSON.stringify(sw.bereiche) === JSON.stringify(["ui"]), JSON.stringify(sw.bereiche));
  check("E11 Keine Sammeldatei loest die vollstaendige Regression aus",
    [client, server, api, lam, css, html, sw].every((r) => r.suiten.length < ALLE.length && !r.konservativ)
      && client.bereiche.length < alleBereiche.length,
    "");
  check("E12 Sammeldateien doppeln keine Standard-Suiten",
    [client, server].every((r) => r.suiten.every((f) => !STANDARD.has(f))),
    "");

  // ── F · Determinismus ────────────────────────────────────────────────────────
  console.log("\n== F · Determinismus ==");
  const f1 = JSON.stringify(waehle(["lib/helmut/briefing-lauf.js", "lib/helmut/scheduler.js"]).suiten);
  const f2 = JSON.stringify(waehle(["lib/helmut/scheduler.js", "lib/helmut/briefing-lauf.js"]).suiten);
  check("F1 Gleiche Dateimenge ergibt unabhaengig von der Reihenfolge dasselbe Ergebnis", f1 === f2, "");

  // ── G · Echte Runner-Aufrufe (--list, keine Ausfuehrung) ─────────────────────
  console.log("\n== G · Runner-Aufrufe ==");
  const gStd = runnerListe();
  check("G1 CLI listet alle ausdruecklichen Pflichtvertraege",
    gStd.status === 0 && gStd.suiten.length >= MINDEST_STANDARDANZAHL
      && new Set(gStd.suiten).size === gStd.suiten.length
      && gStd.suiten.every(f => STANDARD.has(f))
      && NEUE_PFLICHTVERTRAEGE.every(f => gStd.suiten.includes(f)), "");
  const gBriefing = runnerListe("--aendert", "lib/helmut/briefing-lauf.js", "--nur-bereich");
  check("G2 CLI: Briefing-Aenderung listet nur Bereichs-Suiten",
    gBriefing.status === 0 && /Bereich = automatische Fachregression/.test(gBriefing.aus)
      && gBriefing.suiten.length > 0 && gBriefing.suiten.every((f) => !STANDARD.has(f)),
    `${gBriefing.suiten.length} Suiten, exit ${gBriefing.status}`);
  const gDoc = runnerListe("--aendert", "docs/CURRENT_STATE.md", "--nur-bereich");
  check("G3 CLI: reine Dokumentation listet 0 Suiten",
    gDoc.status === 0 && gDoc.suiten.length === 0 && /^0 Offline-Suiten/m.test(gDoc.aus),
    `${gDoc.suiten.length} Suiten, exit ${gDoc.status}`);
  const gUnbekannt = runnerListe("--bereich", "gibt-es-nicht");
  check("G4 CLI: ein unbekannter Bereich bricht kontrolliert ab (Exit 1)",
    gUnbekannt.status === 1, `exit ${gUnbekannt.status}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main();
