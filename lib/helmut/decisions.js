"use strict";

// Helmut Core V3 — Decision Engine (pro Nutzer x Vorgang, KEINE KI).
// "Einmal verstehen (global) -> mehrfach bewerten (pro Nutzer, 0 KI)".
//
// Diese Engine ist die V3-Ablösung des V2-Regel-Scorings (personalization.js/
// runtime.js). Sie bewertet mandantenlose knowledge_objects gegen ein Nutzerprofil
// und erzeugt die per-Nutzer-ENTSCHEIDUNG (score/decision/priority_type) für die
// decisions-Tabelle — deterministisch, reproduzierbar, ohne KI, ohne Netzwerk und
// OHNE hartkodierte Mandats-/Personen-Biases (der V2-Pilot-/„Arbeit und Soziales"-
// Bias entfällt bewusst — bewertet wird ausschließlich aus PROFIL-Merkmalen).
//
// Signale (alle öffentlich, deterministisch):
//   1. matched_features aus der Matching-Engine (Partei/Ausschuss/Wahlkreis/Thema)
//      — harte, erklärbare Identitätstreffer zwischen Profil und Vorgang.
//   2. Kosinus-Ähnlichkeit (Profil-Vektor ↔ Vorgangs-Vektor).
//   3. Vorgangs-Signale aus dem KO: Zeitdruck/Deadline (Aktualität), Quellenanzahl
//      (Belastbarkeit), Konfidenz, Risiken/Chancen (Richtung der Empfehlung).
//
// Die "heilige" Schwellenregel (Server == Client, siehe contract-snapshot-test):
//   score >= 60 -> "Sofort reagieren", >= 40 -> "Beobachten", sonst "Ignorieren".
//
// DSGVO: es werden nur öffentliche politische Merkmale verarbeitet. matched_features
// tragen ausschließlich kurze öffentliche Identitäts-Labels ({type,value}, z. B.
// "partei:SPD"). chance/risk werden aus den KO-Analysefeldern (risiken/chancen)
// übernommen; da diese aus Modell-Freitext stammen, werden sie zur Daten-
// minimierung nur innerhalb CHANCE_RISK_MAX Zeichen ganz uebernommen.

const matching = require("./matching");
const themen = require("./themenprioritaeten");

// Datenminimierung: max. Länge der aus dem KO übernommenen Freitext-Labels chance/risk.
const CHANCE_RISK_MAX = Number(process.env.HELMUT_DECISION_LABEL_MAX || 240);

const DECISION_ENUM = ["Sofort reagieren", "Beobachten", "Ignorieren"];
const PRIORITY_TYPE_ENUM = ["action", "watch", "chance", "risk", "ignore", "high"];

// Gewichte der harten Identitätstreffer (ein Treffer pro Dimension zählt einmal).
// Ausschuss > Partei > Wahlkreis > Thema — fachliche Zuständigkeit wiegt am meisten.
const FEATURE_WEIGHTS = { ausschuss: 34, partei: 22, wahlkreis: 20, thema: 12 };
const SIMILARITY_WEIGHT = 24; // max. Beitrag der Kosinus-Ähnlichkeit
const URGENCY_BONUS = 8;      // Zeitdruck/Deadline vorhanden
const EVIDENCE_BONUS = 4;     // >= 2 Quell-Dokumente
const CONFIDENCE_BONUS = 4;   // hohe KO-Konfidenz
const BEOBACHTEN_AB = 40;

function clamp(n, min = 0, max = 100) {
  const v = Number(n);
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function nonEmptyList(value) {
  return Array.isArray(value) ? value.filter((v) => String(v || "").trim() !== "") : [];
}

// Kurzes ganzes Label; ein gekappter Praefix kann eine Verneinung verlieren.
function shortLabel(value) {
  const s = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > CHANCE_RISK_MAX ? null : s;
}

// Deterministische, erklärbare 0–100-Bewertung EINES Vorgangs für EIN Profil.
// match = { similarity, matched_features:[{type,value}] } (aus der Matching-Engine).
// `now` ist der Lesezeitpunkt: Eine abgelaufene Frist ist kein Zeitdruck mehr.
function scoreKnowledgeObject(ko = {}, match = {}, profile = {}, now = null) {
  let score = 0;
  const seen = new Set();
  for (const f of Array.isArray(match.matched_features) ? match.matched_features : []) {
    const type = f && f.type;
    if (!type || seen.has(type)) continue;
    seen.add(type);
    const factor = type === "thema" ? themen.multiplier(themen.matchedPriority(profile,
      match.matched_features.filter(feature => feature?.type === "thema").map(feature => feature.value))) : 1;
    score += (FEATURE_WEIGHTS[type] || 0) * factor;
  }
  score += clamp(match.similarity, 0, 1) * SIMILARITY_WEIGHT;
  const hasDeadline = Boolean(ko.deadline);
  const abgelaufen = Boolean(now && hasDeadline && String(ko.deadline).slice(0, 10) < require("./briefing-frische").berlinTagKey(now));
  // "keiner" ist ein regulaerer Schemawert, aber kein Zeitdruck. Auch ein
  // unbekannter Altwert belegt keine Dringlichkeit; nur die positiven Stufen.
  const hasZeitdruck = ["hoch", "mittel", "niedrig"].includes(String(ko.zeitdruck || "").trim().toLowerCase());
  if (!abgelaufen && (hasDeadline || hasZeitdruck)) score += URGENCY_BONUS;
  if (require("./parlamentsdaten-herkunft").unabhaengigeBelegzahl(ko, Number(ko.source_document_count)) >= 2) score += EVIDENCE_BONUS;
  if (Number(ko.confidence_score) >= 70) score += CONFIDENCE_BONUS;
  return Math.round(clamp(score, 0, 100));
}

// Die heilige Client-Schwellenregel — Server und Client MÜSSEN übereinstimmen.
function decisionFromScore(score) {
  return score >= 60 ? "Sofort reagieren" : score >= BEOBACHTEN_AB ? "Beobachten" : "Ignorieren";
}

// priority_type ∈ PRIORITY_TYPE_ENUM. Richtung (Risiko/Chance) aus dem KO,
// Dringlichkeit aus dem Score. Immer ein gültiger Enum-Wert.
function priorityTypeFor(score, ko = {}) {
  if (score < 40) return "ignore";
  const riskCount = nonEmptyList(ko.risiken).length;
  const chanceCount = nonEmptyList(ko.chancen).length;
  if (riskCount > chanceCount) return "risk";
  if (chanceCount > 0) return "chance";
  if (score >= 80) return "high";
  if (score >= 60) return "action";
  return "watch";
}

// Baut EINE decisions-Zeile (Schema: supabase/schema.sql public.decisions).
function buildDecision(userId, ko, match = {}, profile = {}, now = new Date()) {
  if (!userId || !ko || !ko.id) return null;
  const score = scoreKnowledgeObject(ko, match, profile, now);
  const decision = decisionFromScore(score);
  const risk = shortLabel(nonEmptyList(ko.risiken)[0]);
  const chance = shortLabel(nonEmptyList(ko.chancen)[0]);
  return {
    id: `dec-${userId}-${ko.id}`,
    user_id: userId,
    knowledge_object_id: ko.id,
    vorgang_id: ko.vorgang_id || null,
    score,
    decision,
    priority_type: priorityTypeFor(score, ko),
    matched_features: Array.isArray(match.matched_features) ? match.matched_features : [],
    chance,
    risk,
    deadline: ko.deadline || null,
    status: "new"
  };
}

// Erzeugt die Entscheidungen für EIN Profil über eine Menge (verstandener) KOs.
// Nutzt die deterministische Matching-Engine für Relevanz + matched_features und
// bewertet dann jeden getroffenen Vorgang. Rein synchron, ohne Netzwerk/KI.
function decideForUser(profile = {}, knowledgeObjects = [], opts = {}) {
  const userId = opts.userId || profile.id || profile.userId || profile.politicianId;
  if (!userId) return [];
  const understood = (Array.isArray(knowledgeObjects) ? knowledgeObjects : [])
    .filter((k) => k && k.id && k.status !== "pending" && !require("./ko-sichtbarkeit").istAusgeschlossen(k));
  const limit = opts.limit != null ? Number(opts.limit) : 50;
  const matches = matching.matchProfileToKnowledgeObjects(profile, understood, { limit });
  const byId = new Map(understood.map((k) => [k.id, k]));
  return matches
    .map((m) => buildDecision(userId, byId.get(m.knowledge_object_id), m, profile, opts.now || new Date()))
    .filter(Boolean);
}

// --- Shadow-Runner (Produktion): lädt Profil + KOs, erzeugt + speichert -------
// Deps injizierbar (Test = offline). Gatet wie Matching/Lazy auf den V3-Store:
// Flag aus / kein Supabase -> inert (skipped), kein Crash.
function defaultDeps() {
  const storage = require("./storage");
  return {
    enabled: () => storage.v3StoreReady(),
    getProfile: (userId) => storage.getProfile(userId),
    listKnowledgeObjects: (o) => storage.listKnowledgeObjects(o),
    saveDecisions: (rows) => storage.saveDecisions(rows)
  };
}

async function runDecisionShadow(input = {}, overrides = {}) {
  const deps = { ...defaultDeps(), ...overrides };
  if (!deps.enabled()) return { skipped: true, reason: "v3-store-disabled" };
  try {
    const profile = input.profile || (input.userId ? await deps.getProfile(input.userId) : null);
    const userId = input.userId || (profile && (profile.id || profile.userId || profile.politicianId));
    if (!profile || !userId) return { skipped: true, reason: "no-profile" };

    const all = (await require("./publication-eligibility").listCandidates({ ...require("./storage"),
      listKnowledgeObjects: deps.listKnowledgeObjects }, { limit: input.limit || 200 })) || [];
    const understood = all.filter((k) =>
      k && k.status !== "pending" && !require("./ko-sichtbarkeit").istAusgeschlossen(k)
        && k.understanding_status === "complete" && (k.was_ist_passiert || k.warum_wichtig)
    );
    if (!understood.length) return { skipped: true, reason: "no-vorgaenge" };

    const decisions = decideForUser(profile, understood, { userId, limit: input.limit || 50 });
    const saved = await deps.saveDecisions(decisions);
    return { userId, candidates: decisions.length, saved: (saved && saved.saved) || 0 };
  } catch (error) {
    return { skipped: true, reason: "decision-error", error: error && error.message };
  }
}

module.exports = {
  DECISION_ENUM,
  PRIORITY_TYPE_ENUM,
  BEOBACHTEN_AB,
  scoreKnowledgeObject,
  decisionFromScore,
  priorityTypeFor,
  buildDecision,
  decideForUser,
  runDecisionShadow,
  defaultDeps
};
