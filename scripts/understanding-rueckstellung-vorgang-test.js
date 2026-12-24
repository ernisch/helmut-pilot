"use strict";

// Ein vor dem Modellaufruf vertagter Cluster behaelt seine bereits aufgeloeste
// Vorgangskennung. Sonst entsteht beim Vormerken ein zweiter Vorgang und das
// Dokument haengt an beiden (Production 24.12.2026, hib-Mehrfachfall).
const A = require("node:assert/strict");
const U = require("../lib/helmut/understanding");
const D = require("../lib/helmut/dedup");

const neu = D.toRawDocumentRow({
  title: "Öffentliche Auftritte der Bundeswehr im ersten Quartal 2027",
  summary: "Die Linke fragt nach geplanten Auftritten der Bundeswehr.",
  sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
  url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1247152",
  publishedAt: "2026-12-24T00:15:50Z", retrievedAt: "2026-12-24T00:15:50Z"
});
const alt = D.toRawDocumentRow({
  title: "Öffentliche Auftritte der Bundeswehr im ersten Quartal 2027",
  summary: "Die Linke fragt nach geplanten Auftritten der Bundeswehr.",
  sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
  url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1247151",
  publishedAt: "2026-12-14T00:15:50Z", retrievedAt: "2026-12-14T00:15:50Z"
});
const altVorgang = "vg-verteidigungsminister-20261214-38737a";
const vorhanden = {
  id: `ko-${altVorgang}`, vorgang_id: altVorgang, ko_version: 1, status: "neu",
  understanding_status: "complete", source_document_count: 1,
  headline: alt.title, display_title: alt.title
};

(async () => {
  const vorgemerkt = [], verknuepft = [];
  const ergebnis = await U.runUnderstandingShadow([neu], {
    runId: "rueckstellung-vorgang",
    quellenRestDokumentIds: [neu.id],
    enabled: () => true, aiEnabled: () => true,
    acquireLock: async () => ({ granted: true }),
    releaseLock: async () => {},
    clusterWache: null,
    verstehenVertrag: () => null,
    findVorgangCandidates: async () => [vorhanden],
    getExistingStreng: async (id) => id === altVorgang ? vorhanden : null,
    listVorgangDocuments: async (id) => id === vorhanden.id ? [alt] : [],
    savePending: async (vorgangId) => { vorgemerkt.push(vorgangId); return { saved: true, id: `ko-${vorgangId}` }; },
    saveSources: async (koId) => { verknuepft.push(koId); return { saved: 1 }; },
    sureSources: undefined,
    findeAmtlicheDirektfassung: async () => null,
    gateMode: () => "off",
    recordGateShadow: () => {}, recordGateShadowRows: async () => ({}),
    recordGateParkung: async () => ({}), markGateGeparkt: async () => ({}),
    releaseGateGeparkt: async () => ({}), listGateGeparkt: async () => [],
    countGateGeparkt: async () => 0,
    listPending: async () => [],
    canSpend: async () => { throw Error("kein Modellaufruf erwartet"); },
    requestUnderstanding: async () => { throw Error("kein Modellaufruf erwartet"); },
    markFailed: async () => {}, logSkip: () => {}, modelName: () => "offline"
  });
  A.equal(ergebnis.results[0].status, "skipped-artikelkontext");
  A.equal(ergebnis.results[0].vorgangId, altVorgang);
  A.deepEqual(vorgemerkt, [altVorgang], "Vormerkung nutzt den aufgeloesten Bestandsvorgang");
  A.deepEqual(verknuepft, [`ko-${altVorgang}`], "keine Verknuepfung an einen zweiten Vorgang");
  console.log("PASS 1 Rückstellung behaelt den aufgelösten Bestandsvorgang");
})().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
