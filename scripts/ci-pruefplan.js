"use strict";

const fs = require("fs");
const A = require("./bereichsauswahl.js");

const FULL_FILES = [
  /^docs\/betrieb\/native-witness-abi\.inert\.sql$/i,
  /(^|\/)\.github\/(?:workflows|actions)\//i,
  /(^|\/)scripts\/ci-pruefplan(?:-test)?\.js$/i,
  /(^|\/)scripts\/bereichsauswahl(?:-test)?\.js$/i,
  /(^|\/)scripts\/run-offline-tests\.js$/i,
  /(^|\/)scripts\/offline-suite-auswahl-test\.js$/i,
  /(^|\/)scripts\/lokal(?:er-netzschutz)?\.js$/i,
  /(^|\/)package(?:-lock)?\.json$/i,
  /^[^/]+\.json$/i,
  /^lib\/helmut\/zeitplan\.json$/i,
];

const BROWSER_DIRECT = [
  /(^|\/)client\.js$/i,
  /(^|\/)styles\.css$/i,
  /(^|\/)index\.html$/i,
  /(^|\/)sw\.js$/i,
  /(^|\/)assets\//i,
  /(^|\/)verwaltung\/einfach\/.*\.mjs$/i,
  /(^|\/)server\.js$/i,
  /(^|\/)api\/index\.js$/i,
  /(^|\/)package(?:-lock)?\.json$/i,
  /(^|\/)\.github\/workflows\/ci\.yml$/i,
];

function matches(file, rules) {
  return rules.some((rule) => rule.test(file));
}

function normalize(files) {
  return [...new Set(files.map((x) => String(x || "").trim()).filter(Boolean))].sort();
}

function plan(files) {
  const changed = normalize(files);
  if (!changed.length) {
    return {
      mode: "full",
      reason: "Keine geaenderten Dateien sicher bestimmbar",
      changed,
      standard: true,
      core: false,
      area: true,
      database: true,
      browser: true,
      syntax: true,
      npm: true,
    };
  }

  const info = A.analysiere(changed);
  const fullFile = changed.some((f) => matches(f, FULL_FILES));
  const criticalArea = info.bereiche.includes("datenbank-migration") || info.bereiche.includes("500-nachweis");
  const full = fullFile || info.querschnitt || info.unbekannt.length > 0 || criticalArea;
  const relevant = changed.some((f) => A.istRelevant(f)) || fullFile;
  const browser = changed.some((f) => matches(f, BROWSER_DIRECT)) || info.bereiche.includes("ui");
  const area = relevant;
  const core = relevant && !full;
  const syntax = full || changed.some((f) => /\.js$/i.test(f));
  const database = full;

  let mode = "targeted";
  let reason = "Gezielte Fachpruefung";
  if (!relevant && !browser) {
    const nativeAutomationTests = changed.includes(A.NATIVE_AUTOMATION_TEST_RUNNER);
    mode = nativeAutomationTests ? "native-automation-tests" : "docs";
    reason = nativeAutomationTests ? "Synthetische native Hetzner-Pruefung" : "Nur Dokumentation oder Agentenregeln";
  } else if (full) {
    mode = "full";
    reason = fullFile ? "CI Kern oder Abhaengigkeiten geaendert"
      : (info.querschnitt ? "Geteilte Kerndatei geaendert"
        : (info.unbekannt.length ? "Relevante Datei ohne sichere Zuordnung"
          : "500er oder Datenbank Schutzbereich geaendert"));
  } else if (browser && info.bereiche.length === 1 && info.bereiche[0] === "ui") {
    mode = "ui";
    reason = "Nur UI Bereich betroffen";
  }

  return {
    mode,
    reason,
    changed,
    standard: full,
    core,
    area,
    database,
    browser,
    syntax,
    npm: standardOrAreaOrBrowser(full, area, browser),
    bereiche: info.bereiche,
    unbekannt: info.unbekannt,
    querschnitt: info.querschnitt,
  };
}

function standardOrAreaOrBrowser(standard, area, browser) {
  return Boolean(standard || area || browser);
}

function parseArgs(argv) {
  const out = { files: [], githubOutput: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--files") out.files.push(...String(argv[++i] || "").split(/\r?\n|\s+/).filter(Boolean));
    else if (argv[i] === "--github-output") out.githubOutput = argv[++i] || null;
    else if (argv[i] === "--verarbeitungskern-metadata") out.metadata = argv[++i] || null;
    else if (argv[i] === "--expected-commit") out.expectedCommit = argv[++i] || null;
    else throw new Error("unknown-argument:" + argv[i]);
  }
  return out;
}

function validateRequestArgs(args) {
  const requested = Object.hasOwn(args, "metadata") || Object.hasOwn(args, "expectedCommit");
  if (requested && (!args.metadata || !args.expectedCommit || args.files.length))
    throw Error("verarbeitungskern-request-unvollstaendig-oder-dateiliste-unzulaessig");
  return requested;
}
function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = validateRequestArgs(args)
    ? require("./ci-verarbeitungskern-plan").fromCheckout({ expectedCommit: args.expectedCommit,
      pr: JSON.parse(fs.readFileSync(args.metadata, "utf8")) }) : plan(args.files);
  console.log(JSON.stringify(result));
  if (args.githubOutput) {
    for (const key of ["standard", "core", "area", "database", "browser", "syntax", "npm", "verarbeitungskern"]) {
      fs.appendFileSync(args.githubOutput, key + "=" + String(Boolean(result[key])) + "\n");
    }
    fs.appendFileSync(args.githubOutput, "mode=" + result.mode + "\n");
  }
}

if (require.main === module) main();

module.exports = { FULL_FILES, BROWSER_DIRECT, plan, parseArgs, validateRequestArgs };
