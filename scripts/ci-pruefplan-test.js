"use strict";

const assert = require("assert");
const fs = require("node:fs");
const path = require("node:path");
const P = require("./ci-pruefplan.js");

let pass = 0;
function check(name, fn) {
  fn();
  pass += 1;
  console.log("PASS", name);
}

check("Dokumentation startet keine grosse CI", () => {
  const p = P.plan(["docs/CURRENT_STATE.md", "AGENTS.md"]);
  assert.equal(p.mode, "docs");
  assert.equal(p.standard, false);
  assert.equal(p.core, false);
  assert.equal(p.database, false);
  assert.equal(p.browser, false);
  assert.equal(p.area, false);
});

check("Ausfuehrbare inerte Reader-SQL allein startet echte DB-Pruefung", () => {
  const p = P.plan(["docs/betrieb/native-witness-abi.inert.sql"]);
  assert.equal(p.mode, "full");
  assert.equal(p.standard, true);
  assert.equal(p.database, true);
  assert.equal(p.syntax, true);
});

check("Normale Fachdatei bekommt nur Bereichstests", () => {
  const p = P.plan(["lib/helmut/briefing-lauf.js"]);
  assert.equal(p.mode, "targeted");
  assert.equal(p.standard, false);
  assert.equal(p.core, true);
  assert.equal(p.database, false);
  assert.equal(p.browser, false);
  assert.equal(p.area, true);
  assert(p.bereiche.includes("briefing"));
});

check("UI bekommt Bereich plus Browser aber keine grosse Offline Suite", () => {
  const p = P.plan(["client.js", "styles.css"]);
  assert.equal(p.standard, false);
  assert.equal(p.core, true);
  assert.equal(p.database, false);
  assert.equal(p.browser, true);
  assert.equal(p.area, true);
});

check("Assets zaehlen als UI und nicht als unbekannter Volltest", () => {
  const p = P.plan(["assets/fonts/beispiel.ttf"]);
  assert.equal(p.standard, false);
  assert.equal(p.browser, true);
  assert.equal(p.area, true);
  assert(p.bereiche.includes("ui"));
});

check("Verwaltungsintegration bekommt Admin-Pruefung statt unnoetiger Vollsuite", () => {
  // Reale Dateiliste der vorherigen langsamen Verwaltungs-PR.
  const p = P.plan(["docs/CURRENT_STATE.md", "scripts/original-verwaltung-paket.js",
    "scripts/original-verwaltung-test.js", "verwaltung/original-adapter.mjs"]);
  assert.equal(p.mode, "targeted");
  assert.equal(p.standard, false);
  assert.equal(p.database, false);
  assert.equal(p.core, true);
  assert.equal(p.area, true);
  assert.equal(p.browser, false);
  assert.deepEqual(p.bereiche, ["admin"]);
  assert.deepEqual(p.unbekannt, []);
});

check("Verwaltungsdateien bleiben relevant, Gestaltung erhaelt Browserpruefung", () => {
  const adapter = P.plan(["verwaltung/original-adapter.mjs"]);
  assert.equal(adapter.mode, "targeted");
  assert.equal(adapter.core, true);
  assert.equal(adapter.area, true);
  assert.equal(adapter.database, false);
  const markup = P.plan(["verwaltung/index.html", "verwaltung/styles.css"]);
  assert.equal(markup.standard, false);
  assert.equal(markup.database, false);
  assert.equal(markup.browser, true);
  // Die vorhandene UI-Zuordnung erkennt Stylesheet und index.html ebenfalls.
  assert.deepEqual(markup.bereiche, ["admin", "ui"]);
});

check("Module der einfachen Verwaltung verlangen Browserpruefung", () => {
  for (const file of ["api.mjs", "app.mjs", "model.mjs", "preview.mjs"]) {
    const plan = P.plan([`verwaltung/einfach/${file}`]);
    assert.equal(plan.browser, true, file);
    assert(plan.bereiche.includes("admin"), file);
  }
});

check("Unbekannte Skripte behalten die konservative Vollpruefung", () => {
  const p = P.plan(["scripts/unbekannte-verwaltungsschnittstelle.js"]);
  assert.equal(p.mode, "full");
  assert.equal(p.standard, true);
  assert.equal(p.database, true);
  assert.deepEqual(p.unbekannt, ["scripts/unbekannte-verwaltungsschnittstelle.js"]);
});

check("500er Schutzbereich bleibt voll abgesichert", () => {
  const p = P.plan(["lib/helmut/testnachweis.js"]);
  assert.equal(p.mode, "full");
  assert.equal(p.standard, true);
  assert.equal(p.database, true);
});

check("Migration bleibt voll abgesichert", () => {
  const p = P.plan(["supabase/migrations/20261004120000_test.sql"]);
  assert.equal(p.standard, true);
  assert.equal(p.database, true);
});

check("Unbekannter Code faellt sicher auf Vollpruefung zurueck", () => {
  const p = P.plan(["lib/helmut/neuer-unbekannter-pfad.js"]);
  assert.equal(p.standard, true);
  assert.equal(p.database, true);
  assert(p.unbekannt.length === 1);
});

check("CI Aenderung prueft die CI selbst voll", () => {
  const p = P.plan([".github/workflows/ci.yml"]);
  assert.equal(p.standard, true);
  assert.equal(p.database, true);
  assert.equal(p.browser, true);
});

check("Lokale GitHub-Aktion prueft die CI-Werkzeugkette", () => {
  const p = P.plan([".github/actions/w15-existing-tools/action.yml"]);
  assert.equal(p.mode, "full");
  assert.equal(p.standard, true);
  assert.equal(p.database, true);
  assert.equal(p.syntax, true);
  assert.equal(p.browser, false);
});

check("Alte Datenbank-Mengenläufe bleiben im Workflow erhalten und bei jedem Ereignis gesperrt", () => {
  const workflow = require("node:fs").readFileSync(require("node:path").join(__dirname, "../.github/workflows/ci.yml"), "utf8");
  const steps = workflow.split(/^      - name: /m).slice(1);
  const alt = /scripts\/(?:auth-store-cas-datenbank|testfenster-null500-datenbank|realkohorte-500-(?:endweg|runtime)-datenbank|synthetik-500-(?:import-test|runtime-datenbank|native-import-test|native-d-new-datenbank|eu-time-datenbank)|end500-unabhaengig-datenbank)/;
  const mengen = steps.filter(step => alt.test(step));
  assert.equal(mengen.length, 10);
  assert(mengen.every(step => /^        if: \$\{\{ false \}\}/m.test(step)));
  assert(!workflow.includes("node scripts/test-synthetik-500-resource-diagnostic.js"));
  for (const suite of ["auth-quellen-kern-datenbank-test.js", "anbietersteuerung-datenbank-test.js",
    "lage-quellen-rest-datenbank-test.js", "ko-quellenfassungen-datenbank-test.js", "vorbedingung-mandatsfilter-datenbank-test.js", "quellenrechte-sperre-datenbank-test.js"]) {
    assert(steps.some(step => step.includes(suite) && /^        if: steps\.plan\.outputs\.database == 'true'$/m.test(step)), suite);
  }
  assert(steps.some(step => step.startsWith("Queue-Leases,") && step.includes("--network none")
    && step.includes("verarbeitungskern-claim-datenbank-test.js") && /^        if: steps\.plan\.outputs\.database == 'true'$/m.test(step)));
});

check("Quellenmigration läuft nach dem kleinen Queue-Test in der netzlosen Pflichtprüfung", () => {
  const workflow = require("node:fs").readFileSync(require("node:path").join(__dirname, "../.github/workflows/ci.yml"), "utf8");
  const schritt = workflow.split(/^      - name: /m).find(step => step.startsWith("Queue-Leases,"));
  assert.match(schritt, /^        if: steps\.plan\.outputs\.database == 'true'$/m);
  assert(schritt.includes("--network none"));
  assert.match(schritt, /verarbeitungskern-claim-datenbank-test\.js\n +node scripts\/lokal\.js -- bash scripts\/quellenfaelligkeit-datenbank-test\.sh/);
});

check("GitHub Workflow Aenderungen bleiben konservativ", () => {
  for (const file of [".github/workflows/ci.yml", ".github/workflows/health-watch.yml"]) {
    const p = P.plan([file]);
    assert.equal(p.mode, "full", file);
    assert.equal(p.standard, true, file);
    assert.equal(p.database, true, file);
  }
});

check("Ausgabezeitplan und JSON-Konfiguration im Projektstamm erzwingen konservative Vollprüfung", () => {
  for (const file of ["lib/helmut/zeitplan.json", "hosting-konfiguration.json"]) {
    const p = P.plan([file]);
    assert.equal(p.mode, "full", file);
    assert.equal(p.standard, true, file);
    assert.equal(p.database, true, file);
  }
});

check("Leere Dateiliste ist fail closed", () => {
  const p = P.plan([]);
  assert.equal(p.mode, "full");
  assert.equal(p.standard, true);
  assert.equal(p.browser, true);
});

console.log("\n" + pass + " PASS / 0 FAIL");
