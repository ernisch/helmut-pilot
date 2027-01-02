"use strict";

// Tests fuer Sprint 8: Admin-Report (reine Reshaping-Logik der 6 Ansichten).
// Reine Offline-Tests (echter Sprint-1-Katalog + S4-Aktivierung + S7-Qualitaetsreport).
// Prueft: die 6 Ansichten, ehrliche Leerzustaende (Tabellen nicht migriert / Metriken leer),
// keine erfundenen Zahlen, kuratierter (entrauschter) Pruefbedarf.

require("./fixtures/abbau-e-altbestand").landeswegeImKandidatenstand(); // Testdaten: Landeswege, die Schritt E aus dem Katalog nahm.
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const { buildFullModel } = require("../lib/helmut/quellenarchitektur");
const pp = require("../lib/helmut/quellenarchitektur/profile-packages");
const qw = require("../lib/helmut/quellenarchitektur/quality-watchdog");
const ar = require("../lib/helmut/quellenarchitektur/admin-report");

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); }
  else { fail += 1; console.log(`FAIL  ${name}`); }
}

const NOW = Date.parse("2026-07-13T12:00:00Z");
const H = 3600000;
const iso = (agoMs) => new Date(NOW - agoMs).toISOString();
const M = buildFullModel();
// KLAR KUENSTLICHES, voll versorgtes Bundestagsmandat (kein realer Mandant im Test).
const mandat = { id: "tenant-alpha", fullName: "Test Politician One", party: "Die Linke", politische_ebene: "bundestag", ausschuesse: ["Arbeit und Soziales"], bundesland: "Niedersachsen", profileActive: true };
const berlin = { id: "be", fullName: "Berlin MdA", party: "SPD", politische_ebene: "landtag", bundesland: "Berlin", ausschuesse: ["Inneres"], profileActive: true };
const activation = pp.computeGlobalActivation({ packages: M.packages, packagePaths: M.packagePaths, retrievalPaths: M.retrievalPaths, profiles: [mandat, berlin] });

// A) LEERE Metriken = neue Tabellen nicht migriert (Ehrlichkeits-Leerzustand)
const qualityEmpty = qw.buildQualityReport({ catalog: { retrievalPaths: M.retrievalPaths, packages: M.packages, packagePaths: M.packagePaths }, activation, rawDocs: [], koSourceLinks: [], dedupDocuments: [], profiles: [mandat, berlin], llmUsage: [], signals: {}, now: NOW });
const rEmpty = ar.buildSourceAdminReport({ catalog: M, activation, qualityReport: qualityEmpty, now: NOW });

console.log("== Migrations-/Leerzustand ==");
check("Migration: neue Tabellen NICHT migriert (Default)", rEmpty.migration.newTablesMigrated === false);
check("Migrations-Hinweis nennt Vorschau/Bestandsdaten", /Vorschau|Bestandsdaten|nicht migriert/i.test(rEmpty.migration.note));
check("availability spiegelt leere Metriken (alle false)", rEmpty.availability.documents === false && rEmpty.availability.duplicates === false && rEmpty.availability.costAttribution === false && rEmpty.availability.pathTelemetry === false);

console.log("== View 1: Länder und Pakete ==");
const lp = rEmpty.views.laenderPakete;
check("16 Bundesländer gelistet", lp.laender.length === 16);
check("welche Länder vorbereitet: Berlin/Brandenburg", ["Berlin", "Brandenburg"].every((n) => lp.laender.find((l) => l.name === n && l.status === "vorbereitet")));
check("Niedersachsen: Landesbasis vorbereitet, Regionalpaket separat", !!lp.laender.find((l) => l.name === "Niedersachsen" && l.status === "vorbereitet"));
check("Alle 16 Länder haben ein Modul", rEmpty.counts.laenderKeinModul === 0);
const berlinLand = lp.laender.find((l) => l.name === "Berlin");
const berlinOffeneKlassen = ["landesparlament", "plenum", "ausschuesse", "drucksachen", "schriftliche_anfragen",
  "gesetzgebung", "landesregierung", "staatskanzlei", "ministerien", "landesfraktionen", "regionale_leitmedien",
  "oer_landesberichterstattung", "partei_pilot", "fraktion_pilot", "person_pilot", "wahlkreismedien", "regionalquellen"].sort();
const berlinKalender = M.retrievalPaths.filter(p => ["rp-be-landtag-termine-plenum", "rp-be-landtag-termine-ausschuesse"].includes(p.id));
const berlinRegion = lp.pakete.find(p => p.key === "regional-berlin");
// Das Regionalpaket trägt seit dem 31.12.2026 genau einen Weg: die vorbereiteten Pressemitteilungen des Amtes für Statistik.
// Er ist ausgeschaltet, zählt nicht als gesund und schließt keine der 17 Lücken.
const berlinRegionWege = M.packagePaths.filter(p => p.package_id === "pkg-regional-berlin").map(p => M.retrievalPaths.find(w => w.id === p.retrieval_path_id));
check("Berlin meldet alle 17 Lücken einschließlich Regionalbedarf; gesperrte Kalender stehen nicht mehr im Katalog",
  berlinLand.pflichtklassen.total === 17 && berlinLand.pflichtklassen.present === 0
  && JSON.stringify(berlinLand.pflichtklassen.missing.slice().sort()) === JSON.stringify(berlinOffeneKlassen)
  && berlinKalender.length === 0
  && berlinRegion?.supply === "vorbereitet" && berlinRegion.pathCount === 1 && berlinRegion.healthyPathCount === 0
  && berlinRegionWege.length === 1 && berlinRegionWege[0].id === "rp-amt-statistik-bbb-presse"
  && berlinRegionWege[0].status === "paused" && berlinRegionWege[0].activation_mode === "manual"
  && !activation.activePathIds.includes(berlinRegionWege[0].id));
check("Bayern hat dieselben zwölf Landespflichtklassen", lp.laender.find((l) => l.name === "Bayern").pflichtklassen.total === 12);
check("Pakete: berlin/brandenburg 'vorbereitet'", ["berlin-basis", "brandenburg-basis"].every((k) => lp.pakete.find((p) => p.key === k && p.supply === "vorbereitet")));
// Ohne candidateReadiness-Rollup: readiness EHRLICH als nicht verfügbar (keine erfundene Abdeckung).
check("ohne Rollup: Länder readiness.available === false (nicht geraten)", lp.laender.every((l) => l.readiness && l.readiness.available === false));

console.log("== View 1b: Reifegrad (Kandidat != einsatzbereit, Korrektur 2) ==");
const kand = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-kandidaten");
const rReadiness = ar.buildSourceAdminReport({ catalog: M, activation, qualityReport: qualityEmpty, now: NOW, candidateReadiness: kand.readinessByGeography() });
const lpR = rReadiness.views.laenderPakete;
const beR = lpR.laender.find((l) => l.name === "Berlin").readiness;
const bbR = lpR.laender.find((l) => l.name === "Brandenburg").readiness;
check("Berlin readiness verfügbar: 13 Kandidat, 2 unbesetzt, 0 einsatzbereit", beR.available && beR.kandidat === 13 && beR.unbesetzt === 2 && beR.einsatzbereit === 0);
check("Brandenburg readiness: 6 Kandidat, 9 unbesetzt, 0 einsatzbereit", bbR.available && bbR.kandidat === 6 && bbR.unbesetzt === 9 && bbR.einsatzbereit === 0);
check("Brandenburg unbesetzte Pilotklassen benannt (fraktion_pilot/person_pilot)", bbR.unbesetzteKlassen.includes("fraktion_pilot") && bbR.unbesetzteKlassen.includes("person_pilot"));
check("Niedersachsen (aktiv, kein Kandidaten-Rollup): readiness.available === false", lpR.laender.find((l) => l.name === "Niedersachsen").readiness.available === false);
check("counts: 19 Kandidat-Klassen, 0 einsatzbereit, 11 unbesetzt", rReadiness.counts.kandidatKlassen === 19 && rReadiness.counts.einsatzbereiteKlassen === 0 && rReadiness.counts.unbesetzteKlassen === 11);

console.log("== View 2: Quellen und Abrufwege ==");
const qa = rEmpty.views.quellenAbrufwege;
check("Alle vorhandenen Abrufwege bewertet (keine Lücke)", qa.pathCount === M.retrievalPaths.length);
check("Nach tatsächlichen Herausgebern gruppiert", qa.herausgeber.length === M.publishers.length);
check("welche Abrufwege gesund/defekt/unbekannt (drei Kübel)", typeof qa.healthCounts.gesund === "number" && typeof qa.healthCounts.defekt === "number" && typeof qa.healthCounts.unbekannt === "number");
check("keine defekten Abrufwege mehr (P1-5: alle 6 vormals 'broken' markierten Bundeswege repariert)", qa.healthCounts.defekt === 0);
check("ohne Metriken: keine 'gesund' erfunden (alle unbekannt/defekt/inaktiv)", qa.healthCounts.gesund === 0);
const pflichtPath = rEmpty.views.quellendetail.paths.find((p) => p.legacy_source_id === "bundesregierung");
check("aktive Pflichtquelle (bundesregierung) -> status needs_review, ohne Metrik unbekannt", pflichtPath.status === "needs_review" && pflichtPath.health === "unbekannt");
const gesperrtPath = rEmpty.views.quellendetail.paths.find((p) => p.legacy_source_id === "bundestag");
check("Quelle ohne belegte Rechte (bundestag) -> pausiert und weiter sichtbar", gesperrtPath.status === "paused" && gesperrtPath.health !== "gesund");

console.log("== View 3: Profile und Paketversorgung ==");
const prof = rEmpty.views.profileVersorgung;
check("welche Profile versorgt: tenant-alpha versorgt", prof.find((p) => p.profileId === "tenant-alpha").supply === "versorgt");
check("welche Profile unversorgt: Berlin-MdA unversorgt (Landespaket prepared)", prof.find((p) => p.profileId === "be").supply === "unversorgt");
check("unversorgtes Profil trägt konkrete Handlung", prof.find((p) => p.profileId === "be").recommendedAction.severity !== "keine");

console.log("== View 4: Prüfbedarf (kuratiert, ruhig) ==");
const pb = rEmpty.views.pruefbedarf;
check("Prüfbedarf ist entrauscht (nur konkrete Probleme, < 20)", pb.actions.length > 0 && pb.actions.length < 20);
check("KEINE 139 'beobachten'-Rauschhinweise (nur echte Probleme)", pb.actions.every((a) => a.severity === "hoch" || a.severity === "mittel"));
check("keine 'hoch'-Abrufweg-Probleme mehr (P1-5: kein Katalog-Pfad mehr 'broken')", !pb.actions.some((a) => a.area === "abrufweg" && a.severity === "hoch"));
check("unversorgtes Profil im Prüfbedarf", pb.actions.some((a) => a.area === "profil" && a.ref === "be"));
// Nach P1-5 enthält der Echt-Katalog keinen 'hoch'-Eintrag mehr — die Sortierung ist hier also
// nicht mehr beobachtbar und wird deshalb in Block E mit einem synthetischen Fixture geprüft,
// das BEIDE Schweregrade erzeugt (Block D hat nur eine einzige Aktion und kann keine Reihenfolge belegen).
check("Prüfbedarf ohne 'hoch'-Eintrag bleibt korrekt sortiert (nur 'mittel')", pb.actions.every((a) => a.severity === "mittel"));
check("welche Messwerte noch nicht verfügbar: als Hinweise gelistet", pb.missingMetrics.length >= 4);

console.log("== View 5: Quellendetail ==");
const detail = rEmpty.views.quellendetail.paths;
check("Quellendetail für jeden Abrufweg vorhanden — KEINE Personenquelle im Katalog", detail.length === M.retrievalPaths.length && !detail.some((p) => /-news$/.test(String(p.legacy_source_id))));
const detailPath = detail.find((p) => p.legacy_source_id === "tagesschau-politik");
check("Detail trägt Herausgeber/Methode/Pakete", detailPath.publisher && detailPath.method && Array.isArray(detailPath.packages));
check("ohne Metriken: documentCount/koCount = null (nicht 0 erfunden)", detailPath.documentCount === null && detailPath.koCount === null);
check("ohne Dedup: duplicateCount = null", detailPath.duplicateCount === null);

console.log("== View 6: Kosten und Produktnutzen ==");
const kn = rEmpty.views.kostenNutzen;
check("Kosten: Gesamt 0 bei leerer llm_usage (real, nicht erfunden)", kn.costs.totalUsd === 0);
check("Kosten-Attribution ehrlich nicht verfügbar", kn.costs.sourceAttributionAvailable === false);
check("kostenOhneNutzen ohne Nutzendaten leer (keine Behauptung)", kn.kostenOhneNutzen.length === 0);

// B) MIT realen Metriken -> gesund + Kosten + Nutzen sichtbar (keine Erfindung, echte Fixtures)
console.log("== Mit realen Bestandsdaten (Dokumente/Kosten) ==");
const rawDocs = [
  { source_id: "bundesregierung", retrieved_at: new Date(NOW - 2 * H).toISOString() }, { source_id: "bundesregierung", retrieved_at: new Date(NOW - 3 * H).toISOString() },
  { source_id: "tagesschau-politik", retrieved_at: new Date(NOW - 1 * H).toISOString() }
];
const koSourceLinks = [{ knowledge_object_id: "ko-1", source_ids: ["bundesregierung", "tagesschau-politik"] }];
const llmUsage = [{ createdAt: new Date(NOW - 1 * H).toISOString(), pipelineStep: "understanding", model: "gpt-5-mini", estimatedCost: 0.0012 }];
const qualityReal = qw.buildQualityReport({ catalog: { retrievalPaths: M.retrievalPaths, packages: M.packages, packagePaths: M.packagePaths }, activation, rawDocs, koSourceLinks, dedupDocuments: [], profiles: [mandat, berlin], llmUsage, signals: { storageOk: true, crawlAt: new Date(NOW - 2 * H).toISOString() }, now: NOW });
const rReal = ar.buildSourceAdminReport({ catalog: M, activation, qualityReport: qualityReal, now: NOW });
const bundesregierung = rReal.views.quellendetail.paths.find((p) => p.legacy_source_id === "bundesregierung");
check("mit Doku-Daten: bundesregierung gesund", bundesregierung.health === "gesund");
check("mit Doku-Daten: documentCount echt (2, nicht null)", bundesregierung.documentCount === 2);
check("mit KO-Daten: bundesregierung Produktnutzen 'ergiebig'", bundesregierung.value === "ergiebig");
check("Kosten je Pipeline-Schritt echt sichtbar", rReal.views.kostenNutzen.costs.byPipelineStep.understanding === 0.0012);
check("availability.documents=true bei echten Dokumenten", rReal.availability.documents === true);

// C) ROBUSTHEIT (Verify B1): kaputte Profil-Elemente dürfen den Report NICHT crashen lassen.
console.log("== Robustheit: kaputte/leere Profil-Elemente ==");
const brokenProfiles = [null, undefined, "kaputt", 42, {}, mandat];
const activationBroken = pp.computeGlobalActivation({ packages: M.packages, packagePaths: M.packagePaths, retrievalPaths: M.retrievalPaths, profiles: brokenProfiles });
let robustOk = true, robustReport = null;
try {
  const qb = qw.buildQualityReport({ catalog: { retrievalPaths: M.retrievalPaths, packages: M.packages, packagePaths: M.packagePaths }, activation: activationBroken, rawDocs: [], koSourceLinks: [], dedupDocuments: [], profiles: brokenProfiles, llmUsage: [], signals: {}, now: NOW });
  robustReport = ar.buildSourceAdminReport({ catalog: M, activation: activationBroken, qualityReport: qb, now: NOW });
} catch (e) { robustOk = false; }
check("kaputte Profil-Elemente (null/undefined/String/Zahl/{}) crashen den Report NICHT", robustOk === true && robustReport !== null);
check("gültiges Profil (tenant-alpha) bleibt trotz kaputter Nachbarn versorgt", robustReport && robustReport.views.profileVersorgung.some((p) => p.profileId === "tenant-alpha" && p.supply === "versorgt"));
check("kaputte Elemente werden 'nicht_aktivierbar', nicht fälschlich versorgt", robustReport && robustReport.views.profileVersorgung.filter((p) => p.supply === "versorgt").length === 1);

// D) VERIFY-KORREKTUREN (Ehrlichkeits-/Prioritäts-Review)
console.log("== Verify-Korrekturen (Ehrlichkeit A/B/C/D) ==");
// A: partielle Kostenattribution -> nicht attribuierte Quelle 'nicht verfügbar', nicht '$0'.
const llmPartial = [{ createdAt: iso(1 * H), pipelineStep: "understanding", model: "gpt-5-mini", estimatedCost: 0.5, sourceId: "bmas" }, { createdAt: iso(1 * H), pipelineStep: "lageBriefing", model: "gpt-5-mini", estimatedCost: 0.9 }];
const qPartial = qw.buildQualityReport({ catalog: { retrievalPaths: M.retrievalPaths, packages: M.packages, packagePaths: M.packagePaths }, activation, rawDocs: [{ source_id: "bmas", retrieved_at: iso(2 * H) }], koSourceLinks: [], dedupDocuments: [], profiles: [mandat, berlin], llmUsage: llmPartial, signals: {}, now: NOW });
const rPartial = ar.buildSourceAdminReport({ catalog: M, activation, qualityReport: qPartial, now: NOW });
const bmasCost = rPartial.views.quellendetail.paths.find((p) => p.legacy_source_id === "bmas").cost;
const tsCost = rPartial.views.quellendetail.paths.find((p) => p.legacy_source_id === "tagesschau-politik").cost;
check("A: attribuierte Quelle (bmas) -> cost available + usd", bmasCost.available === true && bmasCost.usd === 0.5);
check("A: NICHT attribuierte Quelle -> cost available=false, usd=null (kein erfundenes $0)", tsCost.available === false && tsCost.usd === null);
check("A: unattributedUsd real (0.9)", rPartial.views.kostenNutzen.costs.unattributedUsd === 0.9);
// B: ohne Doku-Daten keine 'Keine Dokumente'-Behauptung + keine 'Feed/Endpoint prüfen'-Handlung.
check("B: ohne Doku-Daten -> productValue 'unbestaetigt' (nicht 'keine_dokumente')", rEmpty.views.quellendetail.paths.every((p) => p.value !== "keine_dokumente"));
check("B: ohne Doku-Daten -> KEINE erfundene 'Feed/Endpoint prüfen'-Empfehlung", rEmpty.views.quellendetail.paths.every((p) => !/Feed\/Endpoint prüfen/.test(p.recommendedAction.text)));
// C: unterversorgt durch INAKTIVE Wege -> Text 'inaktiv/reaktivieren', nicht 'defekt'.
const cPaths = [{ id: "rp-c1", legacy_source_id: "c1", status: "paused", activation_mode: "auto", is_critical: false }, { id: "rp-c2", legacy_source_id: "c2", status: "paused", activation_mode: "auto", is_critical: false }];
const cQ = qw.buildQualityReport({ catalog: { retrievalPaths: cPaths, packages: [{ id: "pk-c", key: "paket-c", status: "active", is_base: false }], packagePaths: [{ package_id: "pk-c", retrieval_path_id: "rp-c1" }, { package_id: "pk-c", retrieval_path_id: "rp-c2" }] }, activation: { packageStatus: [{ id: "pk-c", activation: "active" }], activePathIds: [] }, rawDocs: [], koSourceLinks: [], dedupDocuments: [], profiles: [], llmUsage: [], signals: {}, now: NOW });
const cRep = ar.buildSourceAdminReport({ catalog: { publishers: [], retrievalPaths: cPaths, packages: [{ id: "pk-c", key: "paket-c", status: "active", is_base: false }], packagePaths: [{ package_id: "pk-c", retrieval_path_id: "rp-c1" }, { package_id: "pk-c", retrieval_path_id: "rp-c2" }], geographies: [] }, activation: { packageStatus: [{ id: "pk-c", activation: "active" }], activePathIds: [] }, qualityReport: cQ, now: NOW });
const cAct = cRep.views.pruefbedarf.actions.find((a) => a.ref === "paket-c");
check("C: unterversorgt durch inaktive Wege -> Text nennt inaktiv/reaktivieren, NICHT 'defekt'", cAct && /inaktiv|reaktivieren/.test(cAct.text) && !/alle 2 Abrufwege defekt/.test(cAct.text));
// D: broken kritischer Pfad OHNE pathQuality-Eintrag bleibt defekt + im Prüfbedarf (Katalog-Status geehrt).
const dPaths = [{ id: "rp-d", legacy_source_id: "d", status: "broken", activation_mode: "auto", is_critical: true }];
const dRep = ar.buildSourceAdminReport({ catalog: { publishers: [], retrievalPaths: dPaths, packages: [], packagePaths: [], geographies: [] }, activation: { packageStatus: [], activePathIds: [] }, qualityReport: { pathQuality: [], packageSupply: [], profileSupply: [], costs: {}, recommendations: [], availability: { documents: false, knowledgeObjects: false, duplicates: false, costAttribution: false, pathTelemetry: false } }, now: NOW });
check("D: broken kritischer Pfad ohne pathQuality -> health defekt (Katalog-Status geehrt)", dRep.views.quellendetail.paths[0].health === "defekt");
check("D: broken kritischer Pfad ohne pathQuality -> im Prüfbedarf als hoch", dRep.views.pruefbedarf.actions.some((a) => a.area === "abrufweg" && a.ref === "d" && a.severity === "hoch"));
// E: Sortierung 'hoch' vor 'mittel' — echtes Regressionsnetz. Fixture erzeugt BEIDE Schweregrade
// und speist sie in UMGEKEHRTER Reihenfolge ein (Nicht-Basispaket = mittel zuerst, Basispaket =
// hoch danach). Ohne die Sortierung in admin-report.js stünde 'mittel' vorn -> Test wird rot.
// (Ohne diesen Block war die Sortierung nach P1-5 nirgends mehr abgedeckt.)
const ePaths = [
  { id: "rp-e1", legacy_source_id: "e1", status: "broken", activation_mode: "auto", is_critical: false },
  { id: "rp-e2", legacy_source_id: "e2", status: "broken", activation_mode: "auto", is_critical: false }
];
const ePackages = [
  { id: "pk-e-optional", key: "paket-e-optional", status: "active", is_base: false },
  { id: "pk-e-basis", key: "paket-e-basis", status: "active", is_base: true }
];
const ePackagePaths = [
  { package_id: "pk-e-optional", retrieval_path_id: "rp-e1" },
  { package_id: "pk-e-basis", retrieval_path_id: "rp-e2" }
];
const eCatalog = { publishers: [], retrievalPaths: ePaths, packages: ePackages, packagePaths: ePackagePaths, geographies: [] };
const eActivation = { packageStatus: [{ id: "pk-e-optional", activation: "active" }, { id: "pk-e-basis", activation: "active" }], activePathIds: [] };
const eQ = qw.buildQualityReport({ catalog: eCatalog, activation: eActivation, rawDocs: [], koSourceLinks: [], dedupDocuments: [], profiles: [], llmUsage: [], signals: {}, now: NOW });
const eRep = ar.buildSourceAdminReport({ catalog: eCatalog, activation: eActivation, qualityReport: eQ, now: NOW });
const eSev = eRep.views.pruefbedarf.actions.map((a) => a.severity);
check("E: Fixture erzeugt beide Schweregrade (sonst wäre der Sortiertest wirkungslos)", eSev.includes("hoch") && eSev.includes("mittel"));
check("E: Prüfbedarf ist nach Schwere sortiert — 'hoch' steht vor jedem 'mittel'", eSev.lastIndexOf("hoch") < eSev.indexOf("mittel"));

console.log(`\n== Ergebnis: ${pass} PASS, ${fail} FAIL ==`);
process.exit(fail > 0 ? 1 : 0);
