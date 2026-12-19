#!/usr/bin/env node
// =============================================================================
// C8 Understanding-Goldset-Evaluation
// =============================================================================
// Fuehrt JEDEN Goldset-Fall durch die ECHTE C8-Pipeline (Clustering -> Prompt ->
// Assemble -> Schema-Validierung) und meldet, ob die Analyse den knowledge_objects-
// Vertrag erfuellt und DSGVO-sauber ist.
//
// Zwei Modi:
//   - OHNE KI-Key (Default, offline): die im Goldset hinterlegte erwartete Analyse
//     wird als (perfekte) KI-Antwort simuliert. Prueft die Pipeline Ende-zu-Ende
//     ohne Netzwerk/Kosten -> deterministisches Regressionsnetz.
//   - MIT KI-Key + HELMUT_UNDERSTANDING_EVAL_LIVE=1: es wird der ECHTE Azure/OpenAI-
//     Understanding-Call gefahren (kostet Token!). Der Goldset-Text dient dann als
//     Eingabe, die KI-Antwort wird gegen das Schema geprueft.
//
// Ausfuehren:
//   node scripts/understanding-eval.js
//   npm run test:understanding-eval
//   HELMUT_UNDERSTANDING_EVAL_LIVE=1 npm run test:understanding-eval   # echte KI
//
// Exitcode 0 = alle Faelle valide, 1 = sonst.

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const u = require(path.join(root, "lib/helmut/understanding.js"));
const ai = require(path.join(root, "lib/helmut/ai.js"));
const { UNDERSTANDING_RESPONSE_SCHEMA } = require(path.join(root, "lib/helmut/understanding-schema.js"));
const GOLDSET_PATH = path.join(root, "scripts/goldset/understanding-goldset.json");

function flagOn(value) {
  return ["1", "true", "on", "yes"].includes(String(value || "").trim().toLowerCase());
}

async function archivLauf([modus, datei, sha256, ...rest]) {
  const { createHash } = require("node:crypto");
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  if (modus !== "--archiv" || !datei || !/^[a-f0-9]{64}$/.test(sha256 || "") || rest.length)
    throw Error("Aufruf: node scripts/lokal.js scripts/understanding-eval.js --archiv <Datei> <SHA256>");
  if (process.env.HELMUT_STORAGE_BACKEND !== "local" || process.env.HELMUT_SOURCE_MODE !== "off"
    || flagOn(process.env.HELMUT_UNDERSTANDING_EVAL_LIVE))
    throw Error("Archivlauf erfordert den lokalen Schutzstarter und deaktivierten Live-Modus.");
  const limit = 5 * 1024 * 1024;
  if (fs.statSync(datei).size > limit) throw Error("Archivdatei zu groß.");
  const bytes = fs.readFileSync(datei);
  if (bytes.length > limit || digest(bytes) !== sha256) throw Error("Archivdatei stimmt nicht mit SHA256 überein.");
  const { cases } = JSON.parse(bytes.toString("utf8"));
  if (!Array.isArray(cases) || !cases.length || cases.length > 20 || cases.some(fall =>
    !Array.isArray(fall?.raw_documents) || !fall.raw_documents.length
    || !fall.antwort || typeof fall.antwort !== "object" || Array.isArray(fall.antwort)
    || (fall.promptSha256 !== undefined && !/^[a-f0-9]{64}$/.test(fall.promptSha256))))
    throw Error("Archivfälle brauchen Rohdokumente und je eine archivierte Antwort.");

  let valide = 0;
  for (const [index, fall] of cases.entries()) {
    let promptstand = "historischer-prompt-unbelegt";
    const result = await u.evaluateUnderstandingCase({ raw_documents: fall.raw_documents }, prompt => {
      if (fall.promptSha256)
        promptstand = digest(prompt) === fall.promptSha256 ? "gleicher-prompt" : "geaenderter-prompt";
      return structuredClone(fall.antwort);
    });
    if (result.valid) valide++;
    console.log(JSON.stringify({ fall: index + 1, technischValide: result.valid, promptstand,
      fehlerAnzahl: result.errors.length }));
  }
  console.log(JSON.stringify({ faelle: cases.length, technischValide: valide, modellaufrufe: 0 }));
  process.exitCode = valide === cases.length ? 0 : 1;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length) {
    // Freitext, Belege und Dateipfade bleiben auch bei Parserfehlern lokal.
    try { await archivLauf(args); }
    catch {
      console.error("Archivlauf abgebrochen. Schutzstarter, Dateiformat und SHA256 prüfen.");
      process.exitCode = 1;
    }
    return;
  }
  console.log("== Helmut C8 Understanding-Goldset-Evaluation ==\n");

  let goldset;
  try {
    goldset = JSON.parse(fs.readFileSync(GOLDSET_PATH, "utf8"));
  } catch (error) {
    console.log(`FAIL  Goldset nicht lesbar/JSON ungueltig — ${error.message}`);
    process.exit(1);
  }

  const live = flagOn(process.env.HELMUT_UNDERSTANDING_EVAL_LIVE) && ai.isAiEnabled();
  if (live) {
    console.log(`Modus: LIVE — echter Understanding-Call (${ai.understandingModelName()}). ACHTUNG: kostet Token.\n`);
  } else {
    console.log("Modus: OFFLINE — erwartete Analyse als perfekte KI-Antwort simuliert (keine Kosten).\n");
  }

  // requestUnderstanding: live -> echter KI-Call; offline -> erwartete Analyse.
  const requestUnderstanding = live
    ? (prompt) => ai.requestStructuredJson(prompt, UNDERSTANDING_RESPONSE_SCHEMA, { callType: "understanding-eval", politicianId: null }, ai.understandingModelName())
    : (_prompt, caseObj) => ({ ...caseObj.expected });

  const report = await u.evaluateUnderstandingGoldset(goldset, requestUnderstanding);
  report.results.forEach((r) => {
    const status = r.valid ? "PASS" : "FAIL";
    console.log(`  ${status}  ${r.name} [${r.vorgangId}]${r.valid ? "" : ` — ${r.errors.join("; ")}`}`);
  });

  console.log(`\n${report.valid}/${report.total} Faelle valide.`);
  if (report.valid === report.total) {
    console.log("PASS  Die C8-Pipeline erfuellt fuer alle Goldset-Faelle den knowledge_objects-Vertrag (DSGVO-konform).");
    process.exit(0);
  }
  console.log("FAIL  Mindestens ein Fall erfuellt den Vertrag nicht.");
  process.exit(1);
}

main().catch((error) => {
  console.error("Understanding-Eval abgestuerzt:", error);
  process.exit(1);
});
