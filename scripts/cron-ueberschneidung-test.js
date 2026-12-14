// Historical schedule regression against the exact pre-pause restore fixture.
// This suite does not attest an active Production schedule.
"use strict";

// Offline-Nachweis der CRON-LAUFZEITÜBERSCHNEIDUNG (Frage „05:45/05:48").
// =============================================================================
// WARUM DIESE SUITE (Nachprüfung 02.09. nach dem Merge von #295):
// `CURRENT_STATE.md` führt „05:45/05:48" seit dem Korrektursprint als OFFEN.
// In dieser Formulierung stecken aber ZWEI verschiedene Fragen, und nur eine
// davon braucht einen Production-Lauf:
//
//   (a) „Tritt die Überschneidung HEUTE auf?"  → offline entscheidbar.
//   (b) „Ist gleichzeitiger Betrieb unbedenklich?" → braucht den
//       Aktivierungsnachweis, also einen Production-Lauf mit aktivem
//       Minimal-Cron. Bleibt offen und wird hier NICHT behauptet.
//
// Diese Suite beantwortet ausschließlich (a) — deterministisch, ohne Netz, ohne
// Production, ohne eine einzige Route aufzurufen. Sie rechnet gegen den
// belegten historischen Zeitplan. Als Rechengrenze gilt das archivierte
// Funktionslimit des Lage-Briefings.
//
// KORREKTUR EINER VERBREITETEN ANNAHME (hier festgehalten, damit sie nicht
// wiederkehrt): „05:48" ist KEIN regulärer Ablauf. Um 05:45 UTC läuft
// `/api/cron/lage-briefing` im alten Plan; dort ist 05:48 unbelegt. Der 05:48-Slot
// entsteht ausschließlich aus dem VORBEREITETEN, NICHT aktivierten
// Minimal-Cron-Rhythmus `18,48 * * * *` (`lib/helmut/minimal-cron.js`).

const fs = require("fs");
const path = require("path");
const minimalCron = require("../lib/helmut/minimal-cron");

const ROOT = path.join(__dirname, "..");
let pass = 0;
let fail = 0;

function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}

const alterZeitplan = require("./fixtures/scheduled-crons-before-pre500-pause.json");

// Startminute des UTC-Tages aus einem 5-Feld-Cron. `null`, wenn Minute oder
// Stunde keine schlichte Zahl sind — ein Rhythmus wie `18,48 * * * *` hat keine
// EINE Startminute und wird hier bewusst nicht zu einer verrechnet.
function startMinute(schedule) {
  const t = String(schedule || "").trim().split(/\s+/);
  if (t.length < 2) return null;
  const m = Number(t[0]);
  const h = Number(t[1]);
  if (!Number.isInteger(m) || !Number.isInteger(h)) return null;
  return h * 60 + m;
}

function hhmm(minute) {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function main() {
  // ── 1 · Die Konfiguration, gegen die gerechnet wird ──────────────────────
  console.log("\n1 · Grundlage aus dem historischen Zeitplan");
  const crons = Array.isArray(alterZeitplan) ? alterZeitplan : [];
  check("1.1 historischer Zeitplan trägt 13 Cron-Einträge", crons.length === 13, `${crons.length}`);

  const maxDurationS = require("../lib/helmut/funktionstest-500").LAGE_BRIEFING_MAX_LAUFZEIT_MS / 1000;
  check("1.2 die historische Laufzeitgrenze beträgt 300 Sekunden",
    maxDurationS === 300, `maxDuration=${maxDurationS} s`);

  const minuten = crons
    .map((c) => ({ pfad: c.path, minute: startMinute(c.schedule), schedule: c.schedule }))
    .filter((c) => c.minute !== null)
    .sort((a, b) => a.minute - b.minute);
  check("1.3 alle 13 Crons haben eine eindeutige Startminute",
    minuten.length === crons.length, `${minuten.length} von ${crons.length}`);

  // ── 2 · Können sich zwei BESTANDSCRONS überschneiden? ────────────────────
  //
  // Die Rechnung ist bewusst konservativ: sie nimmt für JEDEN Cron die volle
  // Plattformgrenze an, nicht die weichere interne Deadline. Ein Cron, der
  // seine interne Deadline erreicht, schreibt danach noch Telemetrie und endet
  // erst bei der Plattformgrenze — mit der internen Zahl zu rechnen wäre also
  // zu optimistisch (fail closed in die andere Richtung).
  console.log("\n2 · Überschneidung zweier Bestandscrons");
  // KORRIGIERT 02.09. (zweiter adversarialer Review): hier stand `abstand > 0`.
  // Damit fiel ausgerechnet der SCHLIMMSTE Fall heraus — zwei Crons zur selben
  // Minute, also die vollstaendige Ueberschneidung. Ein 14. Cron auf `45 5 * * *`
  // haette den kleinsten POSITIVEN Abstand bei 10 gelassen, beide Zusicherungen
  // waeren gruen geblieben, und die Suite haette „koennen sich nicht
  // ueberschneiden" gemeldet, waehrend zwei Crons gleichzeitig starten.
  let kleinsterAbstand = Infinity;
  let engstesPaar = null;
  const gleichzeitige = [];
  for (let i = 1; i < minuten.length; i += 1) {
    const abstand = minuten[i].minute - minuten[i - 1].minute;
    if (abstand === 0) gleichzeitige.push([minuten[i - 1], minuten[i]]);
    if (abstand >= 0 && abstand < kleinsterAbstand) {
      kleinsterAbstand = abstand;
      engstesPaar = [minuten[i - 1], minuten[i]];
    }
  }
  // Auch der Tagesübergang zählt: der späteste Cron gegen den frühesten des
  // Folgetages. Ohne ihn wäre die Aussage nur für einen Tagesausschnitt wahr.
  if (minuten.length > 1) {
    const ueberNacht = (1440 - minuten[minuten.length - 1].minute) + minuten[0].minute;
    if (ueberNacht === 0) gleichzeitige.push([minuten[minuten.length - 1], minuten[0]]);
    if (ueberNacht >= 0 && ueberNacht < kleinsterAbstand) {
      kleinsterAbstand = ueberNacht;
      engstesPaar = [minuten[minuten.length - 1], minuten[0]];
    }
  }
  check("2.0 KEIN Cronpaar startet zur selben Minute (der schlimmste Fall)",
    gleichzeitige.length === 0,
    gleichzeitige.length
      ? `${gleichzeitige.length} gleichzeitige(s) Paar(e), erstes: `
        + `${hhmm(gleichzeitige[0][0].minute)} ${gleichzeitige[0][0].pfad} und `
        + `${gleichzeitige[0][1].pfad}`
      : "keine");
  check("2.1 ein engstes Cronpaar wurde bestimmt",
    engstesPaar !== null && Number.isFinite(kleinsterAbstand),
    engstesPaar ? `${hhmm(engstesPaar[0].minute)} ${engstesPaar[0].pfad} → ${hhmm(engstesPaar[1].minute)} ${engstesPaar[1].pfad}` : "");
  check("2.2 der kleinste Startabstand beträgt 10 Minuten",
    kleinsterAbstand === 10, `${kleinsterAbstand} min`);
  check("2.3 Kleinster Startabstand liegt über dem historischen Laufzeitlimit",
    kleinsterAbstand * 60 > maxDurationS,
    `${kleinsterAbstand} min Abstand gegen ${maxDurationS / 60} min Plattformgrenze`);

  // ── 3 · Läuft um 05:48 überhaupt etwas? ──────────────────────────────────
  console.log("\n3 · Die Annahme „regulärer Ablauf um 05:48\" ist falsch");
  const um0545 = minuten.filter((c) => c.minute === 5 * 60 + 45);
  const um0548 = minuten.filter((c) => c.minute === 5 * 60 + 48);
  check("3.1 um 05:45 UTC läuft /api/cron/lage-briefing",
    um0545.length === 1 && um0545[0].pfad === "/api/cron/lage-briefing",
    um0545.map((c) => c.pfad).join(", ") || "nichts");
  check("3.2 um 05:48 UTC läuft KEIN Bestandscron",
    um0548.length === 0, `${um0548.length} Treffer`);
  check("3.3 Der historische Zeitplan enthält keinen Minimal-Cron-Rhythmus",
    !crons.some((c) => c.schedule === minimalCron.MINIMAL_CRON_RHYTHMUS),
    minimalCron.MINIMAL_CRON_RHYTHMUS);

  // ── 4 · Was WÄRE, wenn der Minimal-Cron aktiv wäre? ──────────────────────
  //
  // Das ist die Frage, die offen bleibt — hier wird sie beziffert, nicht
  // beantwortet. Zwei Paare, beide belegt in `minimal-cron.js`.
  console.log("\n4 · Hypothetisch: mit aktivem Minimal-Cron");
  const paare = minimalCron.laufzeitUeberschneidungen(crons);
  check("4.1 genau zwei Überschneidungspaare",
    Array.isArray(paare) && paare.length === 2, `${(paare || []).length}`);
  check("4.2 Paar 1: lage-briefing 05:45 gegen Slot 05:48",
    paare.some((p) => p.path === "/api/cron/lage-briefing" && p.slotMinute === 48 && p.abstandMin === 3));
  check("4.3 Paar 2: Slot 06:18 gegen lage-briefing-nachlauf 06:22",
    paare.some((p) => p.path === "/api/cron/lage-briefing-nachlauf" && p.slotMinute === 18 && p.abstandMin === 4));
  check("4.4 beide Paare liegen unter der Plattformgrenze — die Überschneidung wäre real",
    paare.every((p) => p.abstandMin * 60 < maxDurationS));

  // ── 5 · Die Grenzen dieses Nachweises, ausdrücklich ──────────────────────
  //
  // Ein Nachweis, der seine eigene Reichweite verschweigt, ist ein falsches
  // Grün. Diese Abschnitte halten fest, was hier NICHT gezeigt wird.
  console.log("\n5 · Ausdrücklich NICHT gezeigt");
  const watchdogPfad = path.join(ROOT, ".github/workflows/briefing-watchdog.yml");
  const watchdogDa = fs.existsSync(watchdogPfad);
  check("5.1 Der GitHub-Watchdog existiert als eigener Workflow",
    watchdogDa && !crons.some((c) => String(c.path || "").includes("watchdog")));
  check("5.2 die Überschneidungsrechnung sieht ihn deshalb NICHT",
    (() => {
      // `laufzeitUeberschneidungen` bekommt ausschließlich den historischen Zeitplan.
      const quelle = fs.readFileSync(path.join(ROOT, "lib/helmut/minimal-cron.js"), "utf8");
      return !/briefing-watchdog|health-watch/.test(quelle);
    })());
  check("5.3 Der eingecheckte Ausgabezeitplan enthält den Minimal-Cron nicht",
    !require("../lib/helmut/zeitplan.json").crons.some((cron) =>
      cron.schedule === minimalCron.MINIMAL_CRON_RHYTHMUS));

  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main();
