"use strict";
// Der Ausgabezeitplan ist auf Pfade, Zeiten und Reihenfolge festgelegt.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const zeitplan = JSON.parse(fs.readFileSync(path.join(root, "lib/helmut/zeitplan.json"), "utf8"));
const erwartet = [
  { path: "/api/cron/lage-briefing?betrieb=24h", schedule: "45,55 4,5 * * *" },
  { path: "/api/cron/morning-briefing?betrieb=24h", schedule: "10,20 5,6 * * *" }
];
assert.deepEqual(Object.keys(zeitplan), ["crons"], "nur crons");
assert.deepEqual(zeitplan.crons, erwartet, "Zeitplan wortgleich und in unveraenderter Reihenfolge");
console.log("PASS zeitplan-konfig-test");
