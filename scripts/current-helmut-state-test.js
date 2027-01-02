"use strict";

// Helmut Core V3 — CurrentHelmutState (buildCurrentHelmutState).
// KEIN Netz, KEINE KI.
//
// STAND 30.11.2026: Der Adapter zeigt einen GEFUELLTEN Tageskopf nur mit einem
// belegten Tagesanlass (`istTagesauftrag`: Empfehlung + Profilbezug + Originalbeleg).
// Ein verstandenes KO allein genuegt seit dem Vertrag vom September nicht mehr — sonst
// waere die Lage eine Themenliste statt eines Stabschef-Briefings. Diese Datei pinnt
// deshalb den ehrlichen Leerzustand, die Struktur und die Sicherheitszusagen.
// Der GEFUELLTE Pfad (Tagesanlass, Fristen, Parlamentsbezug) wird in
// `scripts/briefing-bereichsvertrag-test.js` (55 Faelle) und den Briefing-Suiten
// geprueft; hier wird er bewusst nicht nachgebaut (kein erfundenes Belegkonstrukt).

const contract = require("../lib/helmut/briefingContract");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

const NOW = new Date("2026-07-07T08:30:00Z");
const profile = { id: "u-1", tenantId: "t-1", firstName: "Test", party: "SPD",
  committee: "Gesundheit", focusTopics: ["Pflege"] };

// Verstandenes KO OHNE belegten Tagesanlass (keine Frist, kein Termin, kein Bezug).
const koVerstanden = {
  id: "ko-vg-1", vorgang_id: "vg-1", status: "neu", understanding_status: "complete",
  display_title: "Bundesregierung legt Pflegereform vor", headline: "Pflegereform",
  was_ist_passiert: "Reform vorgestellt.", warum_wichtig: "Millionen betroffen.",
  why_relevant: "Betrifft den Ausschuss Gesundheit.", recommendation: "Heute nicht zuspitzen.",
  handlungsempfehlung: "Intern abstimmen.",
  ausschuesse: ["Gesundheit"], policy_field: ["Pflege"], parteien: ["SPD"], tags: ["Reform"],
  risiken: ["Leistungskuerzung"], chancen: ["Profilierung"], zeitdruck: "hoch",
  confidence_score: 85, source_document_count: 18, updated_at: "2026-07-07T07:45:00Z"
};
const sources = {
  "vg-1": [{ id: "rd-a", url: "https://bmg.bund.de/pflege", source_name: "BMG",
    link_type: "direct", published_at: "2026-07-07T07:45:00Z" }]
};
const decisions = [{ knowledge_object_id: "ko-vg-1", vorgang_id: "vg-1", score: 88,
  decision: "Sofort reagieren", priority_type: "risk", risk: "Leistungskuerzung",
  chance: "Profilierung", matched_features: [{ type: "ausschuss", value: "Gesundheit" }] }];
const kosById = { "ko-vg-1": koVerstanden };

const state = contract.buildCurrentHelmutState({ profile, decisions, kosById,
  sourcesByVorgang: sources, now: NOW });

const TOP_KEYS = ["tenantId", "profileId", "generatedAt", "briefingType", "status", "headline",
  "recommendation", "urgency", "contextChips", "whyItMatters", "riskOfNoAction", "riskSummary",
  "riskLevel", "opportunitySummary", "opportunityLevel", "recommendedCommunication", "actionItems",
  "primaryVorgangId", "primaryItem", "relatedVorgangIds", "items", "sourceIds", "sourcesSummary",
  "qualityStatus", "staleState", "errorState"];

check("CurrentHelmutState traegt alle Top-Level-Felder",
  TOP_KEYS.every((k) => k in state), TOP_KEYS.filter((k) => !(k in state)).join(","));
check("tenantId/profileId aus Kontext (nicht erfunden)",
  state.tenantId === "t-1" && state.profileId === "u-1");
check("KO ohne belegten Tagesanlass -> ehrlicher Leerzustand (kein Themen-Briefing)",
  state.status === "empty" && state.primaryItem === null && state.tagesAnlass === undefined);
check("Leerzustand erfindet keinen Kopf", state.headline === "" && state.recommendation === ""
  && state.primaryVorgangId === null && state.items.length === 0);
check("Leerzustand traegt keine KO-Inhalte nach aussen",
  state.riskLevel === "unknown" && state.opportunityLevel === "unknown"
  && state.actionItems.length === 0 && state.sourceIds.length === 0
  && state.sourcesSummary.sourceCount === 0);
check("qualityStatus bleibt empty", state.qualityStatus === "empty"
  && state.staleState === false && state.errorState === false);

// --- Leerfall ohne Daten ----------------------------------------------------
const stateEmpty = contract.buildCurrentHelmutState({ profile, decisions: [], kosById: {},
  sourcesByVorgang: {}, now: NOW });
check("Leerfall: volle Struktur, status empty, kein Crash",
  TOP_KEYS.every((k) => k in stateEmpty) && stateEmpty.status === "empty"
  && stateEmpty.qualityStatus === "empty" && stateEmpty.primaryItem === null);
check("Leerfall: keine erfundenen Inhalte (leer/null/unknown)",
  stateEmpty.headline === "" && stateEmpty.recommendation === "" && stateEmpty.riskLevel === "unknown"
  && stateEmpty.opportunityLevel === "unknown"
  && stateEmpty.recommendedCommunication.recommendedChannel === "unknown"
  && stateEmpty.actionItems.length === 0 && stateEmpty.primaryVorgangId === null);

// --- Duennes KO -------------------------------------------------------------
const koThin = {
  id: "ko-vg-3", vorgang_id: "vg-3", status: "neu", understanding_status: "complete",
  was_ist_passiert: "Antrag eingebracht.", warum_wichtig: "Betrifft das Mandat.",
  ausschuesse: ["Gesundheit"], zeitdruck: "niedrig", source_document_count: 1, updated_at: NOW.toISOString(),
  best_source_url: "https://beispiel.de/politik/antrag-3", best_link_type: "direct"
};
const stateThin = contract.buildCurrentHelmutState({
  profile, kosById: { "ko-vg-3": koThin },
  decisions: [{ knowledge_object_id: "ko-vg-3", vorgang_id: "vg-3", score: 55,
    decision: "Beobachten", risk: "", chance: "", matched_features: [] }],
  sourcesByVorgang: {}, now: NOW
});
check("Duennes KO: kein Crash, strukturierte Defaults (unknown/leer)",
  stateThin.riskLevel === "unknown" && stateThin.opportunityLevel === "unknown"
  && stateThin.recommendedCommunication.communicationLine === "" && stateThin.actionItems.length === 0);
check("Duennes KO: kein scheinbarer Tagesbeleg aus source_document_count",
  stateThin.status === "empty" && stateThin.primaryItem === null
  && stateThin.sourcesSummary.sourceCount === 0 && stateThin.sourceIds.length === 0);

// --- Verstandenes, aber NICHT nutzbares KO ----------------------------------
const stateFailed = contract.buildCurrentHelmutState({ profile,
  kosById: { "ko-vg-1": { ...koVerstanden, understanding_status: "failed" } },
  decisions: [decisions[0]], sourcesByVorgang: sources, now: NOW });
check("understanding_status failed -> status empty, kein Fehlerbriefing",
  stateFailed.status === "empty" && stateFailed.primaryItem === null);

// --- Determinismus ----------------------------------------------------------
const stateB = contract.buildCurrentHelmutState({ profile, decisions, kosById,
  sourcesByVorgang: sources, now: NOW });
check("Adapter ist deterministisch (2 Laeufe identisch)", JSON.stringify(state) === JSON.stringify(stateB));

// --- Keine Kostenwerte ------------------------------------------------------
const serialized = JSON.stringify(state);
const FORBIDDEN_COST = ["estimatedCost", "estimated_cost", "costEstimate", "promptTokens",
  "completionTokens", "totalTokens", "inputTokens", "outputTokens", "pipelineStep", "tenant_id", "llmUsage"];
check("CurrentHelmutState traegt KEINE Kosten-/Token-Felder",
  FORBIDDEN_COST.every((k) => !serialized.includes(k)),
  FORBIDDEN_COST.filter((k) => serialized.includes(k)).join(","));

// --- Keine erfundene Partei/Person -----------------------------------------
const neutralState = contract.buildCurrentHelmutState({
  profile: { id: "u-neutral" },
  kosById: { "ko-n": { id: "ko-n", vorgang_id: "vg-n", status: "neu",
    understanding_status: "complete", was_ist_passiert: "X.", warum_wichtig: "Y.",
    zeitdruck: "keiner", source_document_count: 0, updated_at: NOW.toISOString() } },
  decisions: [{ knowledge_object_id: "ko-n", vorgang_id: "vg-n", score: 45,
    decision: "Beobachten", risk: "", chance: "", matched_features: [] }],
  sourcesByVorgang: {}, now: NOW
});
check("Neutraler Vorgang: contextChips leer (keine erfundene Partei)",
  neutralState.contextChips.length === 0);
check("Kein hartkodierter Partei-/Personen-String im neutralen State",
  !/pilotmandat|\bspd\b|\bcdu\b|gruene|grüne|\blinke\b|\bafd\b|\bfdp\b/i.test(JSON.stringify(neutralState)));

console.log(`ERGEBNIS: ${passed} PASS, ${failed} FAIL`);
if (failed) process.exitCode = 1;
