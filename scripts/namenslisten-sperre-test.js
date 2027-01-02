"use strict";

// Sperre gegen neue Personenlisten im oeffentlichen Repository.
// Am 01.01.2027 wurden vier Listen echter Abgeordneter samt Parteiangaben aus der Reihe
// docs/betrieb/500-*.json entfernt. Erlaubt bleiben nur die hier genannten Belege ohne
// Namensliste. scripts/ci-pruefplan.js erzwingt fuer diese Dateien die Vollpruefung, sonst
// liefe dieser Test bei einer reinen Dokumentationsaenderung nicht.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { plan } = require("./ci-pruefplan.js");

const ORDNER = path.join(__dirname, "..", "docs", "betrieb");
const MUSTER = /^500-.*\.json$/i;
const ERLAUBT = new Set([
  "500-bestandsbereinigung-nachweis-20260925.json",
  "500-bundestagskohorte-nachweis-20260925.json",
  "500-profilreife-20260925.json",
  "500-testfenster-einzelpruefung-2026-09-09.json",
  "500-textpruefung-2026-09-08.json",
  "500-textpruefung-2026-09-09.json",
  "500-themenplan-20260927.json",
  "500-vollstaendigkeitsnachweis-2026-09-09.json"
]);
const unerlaubt = namen => namen.filter(n => MUSTER.test(n) && !ERLAUBT.has(n));

assert.deepEqual(unerlaubt(["500-neue-liste.json", "500-themenplan-20260927.json", "anderes.json"]),
  ["500-neue-liste.json"], "Gegenprobe: eine neue Datei der Reihe wird erkannt");
assert.deepEqual(unerlaubt(fs.readdirSync(ORDNER)), [],
  "Neue Datei docs/betrieb/500-*.json: Personenlisten gehoeren nicht ins oeffentliche Repository");
assert.equal(plan(["docs/betrieb/500-neue-liste.json"]).standard, true,
  "Eine neue Datei der Reihe muss den Pflichtlauf mit dieser Sperre ausloesen");
console.log("PASS  keine neuen Dateien docs/betrieb/500-*.json");
