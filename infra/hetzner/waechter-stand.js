"use strict";

// Einziger Befehl des eingeschränkten Wächter-Schlüssels (authorized_keys: restrict,command=…).
// Gibt nur Befundcodes und Zeitpunkte des Health Watch aus: keine Texte, Namen, Inhalte oder Adressen.
// Rein lesend, wertet keine Eingabe des Aufrufers aus.
const fs = require("fs");
const { execFileSync } = require("child_process");

const ORDNER = "/var/lib/helmut-health-watch";
const CODE = /^[a-z][a-z-]{2,60}$/;
const iso = wert => { const ms = Date.parse(wert); return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
const codes = liste => (Array.isArray(liste) ? liste : []).filter(c => typeof c === "string" && CODE.test(c));

function auszug(stand) {
  return {
    tag: typeof stand.gemeldet?.tag === "string" && /^\d{4}-\d\d-\d\d$/.test(stand.gemeldet.tag) ? stand.gemeldet.tag : null,
    neu: codes(stand.gemeldet?.codes),
    bekannt: codes(Object.keys(stand.bekannt || {})),
    verpasst: Object.fromEntries(Object.entries(stand.verpasst || {}).filter(([c]) => CODE.test(c)).map(([c, z]) => [c, iso(z)]))
  };
}

function lese(modus) {
  const datei = `${ORDNER}/alarm-${modus}.json`;
  try {
    // Die Datei wird bei jedem Lauf neu geschrieben. Ihre Zeit belegt den letzten ausgewerteten Lauf.
    return { ...auszug(JSON.parse(fs.readFileSync(datei, "utf8"))), gelaufen: fs.statSync(datei).mtime.toISOString() };
  } catch { return null; }
}

function offeneBefunde(modus) {
  try {
    const text = execFileSync("/usr/bin/journalctl", ["-u", `helmut-health-watch@${modus}.service`, "-t", "helmut-health-watch",
      "--since", "-26 hours", "-o", "cat", "--no-pager"], { encoding: "utf8", timeout: 15000, maxBuffer: 4 << 20 });
    const praefix = `[health-watch] ${modus} `;
    const letzte = text.split("\n").filter(z => z === praefix + "in Ordnung." || (z.startsWith(praefix + "· ")
      && z.slice(praefix.length + 2).split(", ").every(c => CODE.test(c)))).pop();
    if (!letzte) return null;
    return letzte.endsWith("in Ordnung.") ? [] : codes(letzte.slice(praefix.length + 2).split(", "));
  } catch { return null; }
}

module.exports = { auszug };
if (require.main === module) {
  const modi = Object.fromEntries(["betrieb", "morgen"].map(m => { const s = lese(m); return [m, s && { ...s, offen: offeneBefunde(m) }]; }));
  console.log(JSON.stringify({ version: 1, jetzt: new Date().toISOString(), ...modi }));
}
