"use strict";

// Belegt auf dem Mac, dass der Prozess unter einer BETRIEBSSYSTEM-Netzsperre laeuft
// (sandbox-exec, Profil scripts/lokal-umgebung/netzsperre.sb). Das Gegenstueck zum
// Linux-Weg des Pruefstands (`unshare --net`, /proc/net/dev == ["lo"]).
//
// Der Nachweis ist ein ECHTER Versuch, nicht eine Selbstauskunft: ein Kindprozess OHNE den
// JS-Netzschutz-Preload verbindet zu einer nicht lokalen Adresse. Unter der Sperre lehnt der
// Kernel mit EPERM ab, bevor ein Paket entsteht. Ohne Sperre waere es ETIMEDOUT, ENETUNREACH,
// EHOSTUNREACH oder ein Verbindungsaufbau — alles davon ist ein Fehlschlag des Nachweises.
// Die Zieladresse ist 192.0.2.1 (TEST-NET-1, RFC 5737, nie geroutet); es verlaesst auch im
// Fehlerfall nichts den Rechner in nennenswerter Form.

const { spawnSync } = require("node:child_process");

const SONDE = `
const net = require("node:net");
const s = net.connect({ host: "192.0.2.1", port: 9 });
s.setTimeout(2500);
s.on("connect", () => { console.log("OFFEN"); process.exit(0); });
s.on("timeout", () => { console.log("ZEITGRENZE"); process.exit(0); });
s.on("error", e => { console.log(e.code || "FEHLER"); process.exit(0); });
`;

function pruefeOsNetzsperre({ spawn = spawnSync, env = process.env } = {}) {
  if (process.platform !== "darwin") return { ok: false, grund: "nur-macos" };
  const kindEnv = { PATH: env.PATH, HOME: env.HOME };
  const r = spawn(process.execPath, ["-e", SONDE], { env: kindEnv, encoding: "utf8", timeout: 8000 });
  const antwort = String(r.stdout || "").trim();
  return antwort === "EPERM" ? { ok: true, beleg: "EPERM beim Verbindungsversuch nach 192.0.2.1:9" }
    : { ok: false, grund: antwort || "keine-antwort" };
}

// Dieselbe Betriebssystemgrenze für den Prüfstand und seine Worker-Kinder.
function pruefeWorkerIsolation({ platform = process.platform, read = () => require("node:fs").readFileSync("/proc/net/dev", "utf8"), probe = pruefeOsNetzsperre } = {}) {
  if (platform === "darwin") return probe();
  if (platform !== "linux") return { ok: false, grund: "plattform-nicht-unterstuetzt" };
  try {
    const schnittstellen = read().split("\n").flatMap(zeile => /^\s*([^ :]+):/.exec(zeile)?.[1] || []);
    return { ok: schnittstellen.length === 1 && schnittstellen[0] === "lo", grund: "netznamespace" };
  } catch { return { ok: false, grund: "schnittstellen-nicht-lesbar" }; }
}
module.exports = { pruefeOsNetzsperre, pruefeWorkerIsolation };
