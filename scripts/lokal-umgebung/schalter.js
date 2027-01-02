"use strict";

// Schalter der Wochenvariante je Rolle und ihr Abgleich mit einer Schalterliste vom Server.
// Die Listen selbst werden nie eingecheckt. Hier stehen nur Werte, die schon in docs/betrieb/env-inventar.md oder im Code genannt sind.

const fs = require("node:fs");

const GEMEINSAM = { HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_ARTIKELKONTEXT: "on", HELMUT_AUTH_PATCH_V1: "on", HELMUT_KLASSEN_GRENZEN: "on",
  HELMUT_MAX_LLM_CALLS_PER_DAY: "300", HELMUT_ORIGINALABRUFE_TAG: "16", HELMUT_PROCESS_RUNS_RELATIONAL: "on", HELMUT_PROFILE_DB_EXCLUSIVE: "1",
  HELMUT_PROFILE_DB_MODE: "1", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_QUELLEN_FENSTER_TAG: "8", HELMUT_QUELLEN_SEKUNDEN_TAG: "2400",
  HELMUT_SCALABLE_PIPELINE: "on", HELMUT_SOURCE_MODE: "on", HELMUT_SOURCE_TELEMETRY: "on", HELMUT_VERSTEHEN_CAS: "on" };
const ROLLEN = Object.freeze({
  worker: Object.freeze({ ...GEMEINSAM, HELMUT_V3_MATCHING: "on", HELMUT_V3_STORE: "on" }),
  app: Object.freeze({ ...GEMEINSAM, HELMUT_V3_MATCHING: "1", HELMUT_V3_STORE: "1", HELMUT_ATOMIC_LOCK: "on", HELMUT_CRAWL_RUN_RETENTION: "36",
    HELMUT_DIP_PRIMARY: "1", HELMUT_ENGINE_V2: "1", HELMUT_JOB_TIMEOUT_MS: "150000", HELMUT_KI_TIMEOUT_MS: "30000", HELMUT_LLM_BUDGET_FAIL_CLOSED: "1",
    HELMUT_LLM_RESERVE_UNDERSTANDING: "702", HELMUT_NARRATIV_QUEUE: "off", HELMUT_UNDERSTANDING_JOB_BUDGET_MS: "150000", HELMUT_UNDERSTANDING_LOCK: "on",
    HELMUT_V3_BRIEFING: "1", HELMUT_V3_LAZY_UNDERSTANDING: "1", HELMUT_V3_OFFICE: "1" })
});
const NAMEN = Object.freeze([...new Set(Object.values(ROLLEN).flatMap(Object.keys))].sort());
// Bewusst anders als auf dem Server. Jeder Eintrag braucht einen Grund.
const AUSNAHMEN = Object.freeze({ HELMUT_ZUGANGSMAILS_FREIGEGEBEN: "gibt echte Zugangsmails frei, lokal bleibt der Versand gesperrt",
  NODE: "der Mac hat nur neuere Fassungen, mit der Fassung des Servers läuft die Variante in der CI" });
const GEHEIM = /KEY|SECRET|TOKEN|PASS|URL|ENDPOINT|HOST|MAIL(?!S_FREIGEGEBEN)/;

// Zeilen NAME=wert, dazu „NODE v22…“. Ein Name, der nach einem Zugang klingt, bricht ab, ohne seinen Wert zu nennen.
function lies(datei) {
  const werte = {};
  for (const [i, zeile] of fs.readFileSync(datei, "utf8").split(/\r?\n/).entries()) {
    if (!zeile.trim() || zeile.startsWith("#")) continue;
    const treffer = /^(HELMUT_[A-Z0-9_]+|NODE)[= ](.*)$/.exec(zeile.trim());
    if (!treffer) throw new Error(`Schalterdatei: Zeile ${i + 1} ist kein Schalter`);
    if (GEHEIM.test(treffer[1])) throw new Error(`Schalterdatei: ${treffer[1]} ist kein Schalter und gehört nicht in die Liste`);
    if (Object.hasOwn(werte, treffer[1])) throw new Error(`Schalterdatei: ${treffer[1]} steht doppelt`);
    werte[treffer[1]] = treffer[2].trim();
  }
  if (!Object.keys(werte).some(name => name !== "NODE")) throw new Error("Schalterdatei enthält keine Schalter");
  return werte;
}

// Ergebnis: { gleich, abweichungen: [{ name, production, lokal, grund }] }. `grund` ist null, wenn niemand die Abweichung erklärt hat.
function vergleiche(rolle, production, lokal = ROLLEN[rolle], node = process.version) {
  if (!lokal) throw new Error("Rolle unbekannt: " + Object.keys(ROLLEN).join(", "));
  const ist = { ...lokal, NODE: node }, soll = { NODE: null, ...production };
  const namen = [...new Set([...Object.keys(ist), ...Object.keys(soll)])].sort();
  const abweichungen = namen.filter(name => (soll[name] ?? null) !== (ist[name] ?? null))
    .map(name => ({ name, production: soll[name] ?? null, lokal: ist[name] ?? null, grund: AUSNAHMEN[name] || null }));
  return { gleich: namen.length - abweichungen.length, abweichungen };
}

// Werte einer Serverliste für den Lauf. Nur bekannte Namen zählen, alles andere bleibt draußen.
function uebernehme(rolle, production) {
  return { ...ROLLEN[rolle], ...Object.fromEntries(Object.entries(production).filter(([name]) => NAMEN.includes(name))) };
}

// Setzt die Umgebung auf genau eine Rolle. Schalter, die nur die andere Rolle kennt, sind danach nicht gesetzt.
function setze(rolle, env = process.env, rollen = env.HELMUT_LOKAL_SCHALTER ? JSON.parse(env.HELMUT_LOKAL_SCHALTER) : ROLLEN) {
  for (const name of NAMEN) {
    const wert = rollen[rolle][name];
    if (wert === undefined) delete env[name]; else env[name] = wert;
  }
}

function bericht(rolle, datei) {
  const r = vergleiche(rolle, lies(datei)), offen = r.abweichungen.filter(a => !a.grund);
  return { rolle, gleich: r.gleich, offen: offen.length, abweichungen: r.abweichungen };
}

module.exports = { ROLLEN, NAMEN, AUSNAHMEN, lies, vergleiche, uebernehme, setze, bericht };
