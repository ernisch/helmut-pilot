"use strict";

// Der reguläre Verstehenspfad schließt eindeutige unpolitische Funde vor dem
// Modellaufruf ab und lässt politische Gegenproben bis zur Analyse weiterlaufen.
const A = require("node:assert/strict");
const P = require("../lib/helmut/scalable-pipeline");
const { normalizeRawItem } = require("../lib/helmut/crawler");
const { deriveDecisionLevel, deriveRelatedLevels } = require("../lib/helmut/quellenarchitektur/classification");

const ENV = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" };
const ID = "synthetischer-artikel";
const HASH = "a".repeat(64);

function auftrag() {
  return { id: "job-1", job_type: "document_understanding", jobType: "document_understanding",
    priority: 80, attempts: 1, max_attempts: 3,
    payload: { dokumentIds: [ID], quellenstaende: { [ID]: HASH } } };
}
function deps(titel, summary, url) {
  return {
    env: ENV,
    now: () => Date.parse("2026-11-30T10:00:00Z"),
    ladeRohdokumente: async () => { throw Error("nicht benutzt"); },
    eagerUnderstanding: async () => { throw Error("verstehen-erreicht"); },
    ladeRohdokumentStaende: async () => [{
      id: ID, title: titel, summary, source_id: "synthetic-feed",
      sourceName: "Synthetische Quelle", url,
      published_at: "2026-11-30T08:00:00Z"
    }]
  };
}
async function ausfuehren(titel, summary = null, url = "https://example.invalid/artikel") {
  try {
    await P.HANDLER.document_understanding(auftrag(), deps(titel, summary, url), { auftragsDeadlineMs: Date.now() + 60000 });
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
  A.equal(politisch?.message, "verstehen-erreicht");

  const verband = await ausfuehren("DFB-Bundestag stimmt über die Regionalliga-Reform ab");
  A.equal(verband?.message, "nicht-mehr-relevant: verbandsintern");

  const sportpolitik = await ausfuehren("DFB-Bundestag stimmt über die Regionalliga-Reform ab",
    "Der Sportausschuss des Deutschen Bundestags berät über die öffentliche Förderung der Vereine.");
  A.equal(sportpolitik?.message, "verstehen-erreicht");
  const finanzierung = await ausfuehren("DFB beschließt Regionalliga-Reform",
    "Für den Umbau stellen die Länder Steuergeld bereit.");
  A.equal(finanzierung?.message, "verstehen-erreicht");
  const kommunaleFinanzierung = await ausfuehren("DFB beschließt Regionalliga-Reform",
    "Die Stadt Bautzen bezahlt den Umbau des Stadions.");
  A.equal(kommunaleFinanzierung?.message, "verstehen-erreicht");

  A.equal(deriveDecisionLevel({ headline: "Beim DFB-Bundestag geht es um die Regionalliga" }).level, "unknown");
  A.deepEqual(deriveRelatedLevels({ headline: "Stadtrat berät nach dem DFB-Bundestag" }, "kommune"), []);
  A.equal(deriveDecisionLevel({ headline: "DFB-Bundestag beendet. Bundestag berät über Sportförderung" }).level, "bund");
  A.equal(deriveDecisionLevel({ headline: "Anhörung des DFB", was_ist_passiert: "Bundestag berät" }).level, "bund");

  const quelle = { id: "neutraler-suchweg", name: "Lokale Suche", type: "media", url: "https://example.invalid" };
  const ordner = "https://example.invalid/presse-und-medien/pressemitteilungen";
  const sammlung = `${ordner}?p=10`;
  A.equal(normalizeRawItem({ title: "Pressemitteilungen", url: sammlung }, quelle), null);
  A.equal((await ausfuehren("Pressemitteilungen", null, sammlung))?.message, "nicht-mehr-relevant: sammelseite");
  A.equal(normalizeRawItem({ title: "Beschluss zur Tarifbindung", url: `${ordner}?id=700&p=10` }, quelle)?.linkType, "direct");
  A.equal(normalizeRawItem({ title: "Politik in Bayern", url: "https://example.invalid/bayern/artikel-zur-landespolitik-123.html" }, quelle)?.linkType, "direct");

  console.log("PASS 10 Verdrahtungsfälle und 4 Prüfungen der Entscheidungsebene");
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
