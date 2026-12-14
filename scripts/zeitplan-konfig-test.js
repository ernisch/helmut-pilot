"use strict";
// Der Cron-Zeitplan liegt seit 14.12.2026 in lib/helmut/zeitplan.json (Hetzner-Betrieb, kein Vercel).
// Der Test pinnt den Inhalt wortgleich und sichert, dass die Altdatei vercel.json bis zu ihrer Entfernung
// nicht davon abweicht. Es ist KEINE Zeitplanaenderung: Pfade, Zeiten und Reihenfolge bleiben unveraendert.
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
const alt = path.join(root, "vercel.json");
if (fs.existsSync(alt)) {
  assert.deepEqual(JSON.parse(fs.readFileSync(alt, "utf8")).crons, zeitplan.crons, "vercel.json darf nicht abweichen");
}
console.log("PASS zeitplan-konfig-test");
