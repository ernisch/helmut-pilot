"use strict";

// Verdrahtung des Anzeigenfilters im Verstehenspfad: Eine eindeutige Stellenanzeige
// beendet den Auftrag VOR jedem Modellaufruf als bewussten Abschluss. Politische Titel
// mit Anzeigen-Signal laufen weiter. Nur lokale Ersatzantworten, kein Netz, keine DB.
const A = require("node:assert/strict");
const P = require("../lib/helmut/scalable-pipeline");

const ENV = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" };
const ID = "synthetischer-artikel";
const HASH = "a".repeat(64);

function auftrag() {
  return { id: "job-1", job_type: "document_understanding", jobType: "document_understanding",
    priority: 80, attempts: 1, max_attempts: 3,
    payload: { dokumentIds: [ID], quellenstaende: { [ID]: HASH } } };
}
function deps(titel) {
  return {
    env: ENV,
    now: () => Date.parse("2026-11-30T10:00:00Z"),
    ladeRohdokumente: async () => { throw Error("nicht benutzt"); },
    ladeRohdokumentStaende: async () => [{
      id: ID, title: titel, summary: null, source_id: "synthetic-feed",
      sourceName: "Synthetische Quelle", url: "https://example.invalid/artikel",
      published_at: "2026-11-30T08:00:00Z"
    }]
  };
}
async function ausfuehren(titel) {
  try {
    await P.HANDLER.document_understanding(auftrag(), deps(titel), { auftragsDeadlineMs: Date.now() + 60000 });
    return null;
  } catch (error) { return error; }
}

(async () => {
  const anzeige = await ausfuehren("Pflegefachkraft (m/w/d)");
  A.ok(anzeige, "Anzeige muss vor dem Modellaufruf enden");
  A.equal(anzeige.message, "nicht-mehr-relevant: stellenanzeige");
  A.equal(require("../lib/helmut/quellen-abschluss").istGewolltGeschlossen(anzeige.message), true,
    "Anzeige ist ein bewusster Abschluss, kein Fehler");

  const politisch = await ausfuehren("Mindestlohn: Wir suchen neue Regeln");
  A.ok(!/stellenanzeige/.test(String(politisch && politisch.message)),
    "politischer Titel mit Anzeigen-Signal wird nicht gefiltert");

  console.log("PASS 2 Verdrahtungsfaelle (Anzeige vor Modell, politischer Titel bleibt); nur lokal");
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
