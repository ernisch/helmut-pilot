"use strict";

// Prüft auf dem Server rein lesend, ob ein Alarmempfänger hinterlegt ist. Sendet nichts, ändert
// nichts und gibt weder Adresse noch Hostnamen oder andere Werte aus.
// Aufruf vom Mac: ssh <server> 'sudo node -' < scripts/ops/alarmziel-pruefen.js
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { parseEnv } = require("node:util");
const NAME = "HELMUT_MONITORING_WEBHOOK_URL";
const DIENSTE = [["Slack", /^hooks\.slack\.com$/], ["Discord", /^(www\.)?discord(app)?\.com$/], ["Telegram", /^api\.telegram\.org$/],
  ["Zapier", /^hooks\.zapier\.com$/], ["Make", /\.make\.com$/],
  ["Microsoft", /(\.webhook\.office\.com|\.logic\.azure\.com|\.powerplatform\.com)$/]];

function pruefe(inhalt) {
  const wert = String(parseEnv(inhalt)[NAME] || "").trim();
  const eintraege = inhalt.split("\n").filter(z => new RegExp(`^\\s*(export\\s+)?${NAME}\\s*=`).test(z)).length;
  if (!wert) return { gesetzt: false, eintraege };
  let url = null;
  try { url = new URL(wert); } catch { /* bleibt ungültig */ }
  return { gesetzt: true, eintraege, gueltig: url?.protocol === "https:"
    && (url.hostname !== "api.telegram.org" || (/^\/bot\d+:[\w-]+\/sendMessage$/.test(url.pathname) && /^\d+$/.test(url.searchParams.get("chat_id") || ""))),
    empfaengerart: (url && DIENSTE.find(([, muster]) => muster.test(url.hostname))?.[0]) || "sonstiger" };
}

function timer(name) {
  const frage = befehl => {
    try { return execFileSync("systemctl", [befehl, name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
    catch (error) { return String(error.stdout || "").trim() || "unbekannt"; }
  };
  return { eingerichtet: frage("is-enabled"), laeuft: frage("is-active") };
}

if (require.main === module || !module.filename || module.id === "[stdin]") {
  let empfaenger;
  try { empfaenger = pruefe(fs.readFileSync(process.argv[2] || "/etc/helmut/app.env", "utf8")); }
  catch (error) { empfaenger = { gelesen: false, grund: String(error.code || "nicht-lesbar") }; }
  console.log(JSON.stringify({ empfaenger, timer: {
    betrieb: timer("helmut-health-watch-betrieb.timer"), morgen: timer("helmut-health-watch-morgen.timer") } }, null, 2));
}

module.exports = { pruefe };
