"use strict";

// Tests für P1-1 (deterministische Themen-Anreicherung, profile-coverage.md §10).
// Prüft die read-time Ableitung des Politikfelds aus den belegten Ausschuss-Feldern
// (kein KI, kein DB-Write) + Vorher/Nachher-Wirkung über mehrere Profile.
// KEIN Netz, KEINE KI.

const m = require("../lib/helmut/matching");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}
const has = (arr, v) => Array.isArray(arr) && arr.includes(v);

// ── 1) derivePolicyFields: echte Fachfelder aus Ausschüssen, Prozedur-Gremien nicht ──
check("Gesundheitsausschuss -> Gesundheit", has(m.derivePolicyFields({ ausschuesse: ["Gesundheitsausschuss"] }), "Gesundheit"));
check("Ausschuss für Arbeit und Soziales -> Arbeit und Soziales", has(m.derivePolicyFields({ ausschuesse: ["Ausschuss für Arbeit und Soziales"] }), "Arbeit und Soziales"));
check("Sozialausschuss -> Arbeit und Soziales (Synonym)", has(m.derivePolicyFields({ ausschuesse: ["Sozialausschuss"] }), "Arbeit und Soziales"));
check("Finanzausschuss -> Finanzen", has(m.derivePolicyFields({ ausschuesse: ["Finanzausschuss"] }), "Finanzen"));
check("Blosse Ausschusserwaehnung begruendet kein Politikfeld", m.derivePolicyFields({ mentioned_committees: ["Verteidigungsausschuss"] }).length === 0);
check("Dedup: Ausschuss + Synonym -> ein Feld", m.derivePolicyFields({ ausschuesse: ["Ausschuss für Arbeit und Soziales", "Sozialausschuss"] }).length === 1);
check("Prozedur-Gremium 'Koalitionsausschuss' -> KEIN Politikfeld", m.derivePolicyFields({ ausschuesse: ["Koalitionsausschuss"] }).length === 0);
check("'Bundesrat (Plenum)' -> KEIN Politikfeld", m.derivePolicyFields({ ausschuesse: ["Bundesrat (Plenum)"] }).length === 0);
check("Leeres KO -> keine Felder (robust)", m.derivePolicyFields({}).length === 0);

// ── 2) knowledgeObjectFeatures.topics: Ableitung nur bei leeren tags/policy_field ──
const koLeer = { ausschuesse: ["Gesundheitsausschuss"], tags: [], policy_field: [] };
check("leere tags/policy_field -> topics abgeleitet", has(m.knowledgeObjectFeatures(koLeer).topics, "Gesundheit"));
const koExplizit = { ausschuesse: ["Gesundheitsausschuss"], tags: ["Krankenhausreform"], policy_field: [] };
check("explizite tags und belegtes Politikfeld ergänzen sich", (() => { const t = m.knowledgeObjectFeatures(koExplizit).topics; return has(t, "Krankenhausreform") && has(t, "Gesundheit"); })());
check("KO ohne Ausschuss + ohne tags -> topics leer (robust, kein Fake)", m.knowledgeObjectFeatures({ headline: "X" }).topics.length === 0);

// ── 3) VORHER/NACHHER: Themen-Treffer über mehrere Profile ─────────────────
// Prod-realistischer KO-Satz: Ausschüsse belegt, tags/policy_field leer (wie Bestand).
const KOS = [
  { id: "ko-g1", vorgang_id: "vg-g1", understanding_status: "complete", status: "neu", headline: "Klinikreform", was_ist_passiert: "Reform.", ausschuesse: ["Gesundheitsausschuss"], parteien: [], tags: [], policy_field: [] },
  { id: "ko-a1", vorgang_id: "vg-a1", understanding_status: "complete", status: "update", headline: "Tarifpaket", was_ist_passiert: "Tarif.", ausschuesse: ["Ausschuss für Arbeit und Soziales"], parteien: [], tags: [], policy_field: [] },
  { id: "ko-f1", vorgang_id: "vg-f1", understanding_status: "complete", status: "neu", headline: "Etat", was_ist_passiert: "Haushalt.", ausschuesse: ["Finanzausschuss"], parteien: [], tags: [], policy_field: [] }
];
// Dieselben KOs OHNE Ausschuss = "Vorher"-Zustand (tote Themen-Dimension).
const KOS_VORHER = KOS.map((k) => ({ ...k, ausschuesse: [], mentioned_committees: [] }));

// Der Ausschuss des Profils ist bewusst ein ANDERER als der des Ziel-KO:
// sonst greift bereits der staerkere ausschuss-Beleg und der Themen-Beleg wird
// absichtlich nicht doppelt gezaehlt. Geprueft wird hier der Themen-Brueckenschlag.
const profile = { id: "p-gesundheit", committee: "Finanzen", focusTopics: ["Gesundheit"] };
const themaTreffer = (kos, prof) => m.matchProfileToKnowledgeObjects(prof, kos, { limit: 10 })
  .reduce((n, r) => n + (r.matched_features || []).filter((f) => f.type === "thema").length, 0);

const vorher = themaTreffer(KOS_VORHER, profile);
const nachher = themaTreffer(KOS, profile);
check("VORHER: 0 Themen-Treffer (leere Ausschüsse -> tote Dimension)", vorher === 0, `vorher=${vorher}`);
check("NACHHER: >=1 Themen-Treffer (aus Ausschuss abgeleitet)", nachher >= 1, `nachher=${nachher}`);
console.log(`    Messung Themen-Treffer (Gesundheits-Profil): vorher ${vorher} -> nachher ${nachher}`);

// Mehr-Profil: jedes Profil trifft sein eigenes Politikfeld, nicht das fremde.
const profFinanz = { id: "p-finanz", committee: "Arbeit und Soziales", focusTopics: ["Finanzen"] };
const profArbeit = { id: "p-arbeit", committee: "Finanzen", focusTopics: ["Arbeit und Soziales"] };
const feats = (prof, koId) => (m.matchProfileToKnowledgeObjects(prof, KOS, { limit: 10 }).find((r) => r.knowledge_object_id === koId)?.matched_features || []).filter((f) => f.type === "thema").length;
check("Gesundheits-Profil trifft Gesundheits-KO thematisch", feats(profile, "ko-g1") >= 1);
check("Finanz-Profil trifft Finanz-KO thematisch", feats(profFinanz, "ko-f1") >= 1);
check("Arbeit-Profil trifft Arbeit-KO thematisch", feats(profArbeit, "ko-a1") >= 1);
check("Keine Fehl-Zuordnung: Finanz-Profil trifft Gesundheits-KO NICHT thematisch", feats(profFinanz, "ko-g1") === 0);

// ── 4) Konflikt Modell-Tags vs. belegtes Politikfeld (Pilotmandat-Fall) ──
const LINKES_GESUNDHEIT = {
  id: "ko-health", vorgang_id: "vg-health", status: "neu", understanding_status: "complete",
  headline: "Antrag der Fraktion Die Linke zur bedarfsgerechten Versorgung bei Endometriose und Adenomyose",
  was_ist_passiert: "Die Fraktion Die Linke fordert eine bedarfsgerechte Versorgung bei Endometriose und Adenomyose.",
  parteien: ["Fraktion Die Linke"], mentioned_parties: [],
  ausschuesse: ["Ausschuss für Gesundheit"], mentioned_committees: [],
  tags: ["Endometriose", "Versorgung", "Register"], policy_field: [],
  zeitdruck: "niedrig", confidence_score: 85, source_document_count: 1,
  decision_level: "bund", affected_geographies: [], mentioned_locations: []
};
const profilPilot = { id: "pilotmandat", partei: "Die Linke", fraktion: "Die Linke",
  committees: ["Arbeit und Soziales"], focusTopics: ["Arbeit", "Soziales", "Gesundheit", "Rente", "Pflege"],
  topicPriorities: { Arbeit: 5, Soziales: 5, Gesundheit: 3, Rente: 5, Pflege: 4 } };
const matchPilot = m.matchProfileToKnowledgeObjects(profilPilot, [LINKES_GESUNDHEIT], { limit: 10 })[0];
const featsPilot = matchPilot?.matched_features || [];
check("Modell-Tags verdecken das belegte Politikfeld nicht (Partei + Gesundheit)",
  featsPilot.some((f) => f.type === "partei") && featsPilot.some((f) => f.type === "thema" && f.value === "Gesundheit"),
  JSON.stringify(featsPilot));
const dPilot = require("../lib/helmut/decisions").decideForUser(profilPilot, [LINKES_GESUNDHEIT], { userId: "pilotmandat" })[0];
check("Gesundheitsartikel erreicht mindestens Beobachten", dPilot && dPilot.score >= 40 && dPilot.decision === "Beobachten",
  dPilot ? `${dPilot.score}/${dPilot.decision}` : "keine Entscheidung");
// Keine Doppelgewichtung, wenn der eigene Ausschuss bereits trifft.
const KO_EIGENER_AUSSCHUSS = { id: "ko-arbeit", vorgang_id: "vg-arbeit", status: "neu", understanding_status: "complete",
  headline: "Mindestlohn steigt", was_ist_passiert: "Der Mindestlohn steigt.", parteien: [],
  ausschuesse: ["Ausschuss für Arbeit und Soziales"], mentioned_parties: [], mentioned_committees: [],
  tags: ["Mindestlohn"], policy_field: [], zeitdruck: "niedrig", confidence_score: 80, source_document_count: 1,
  decision_level: "bund", affected_geographies: [], mentioned_locations: [] };
const profilArbeit = { id: "p-arbeit", committees: ["Ausschuss für Arbeit und Soziales"], focusTopics: ["Arbeit und Soziales", "Mindestlohn"] };
const matchArbeit = m.matchProfileToKnowledgeObjects(profilArbeit, [KO_EIGENER_AUSSCHUSS], { limit: 10 })[0];
const featsArbeit = matchArbeit?.matched_features || [];
check("Eigener Ausschuss wird nicht zusätzlich als Thema gewichtet",
  featsArbeit.some((f) => f.type === "ausschuss") && !featsArbeit.some((f) => f.type === "thema" && f.value === "Arbeit und Soziales"),
  JSON.stringify(featsArbeit));
// Produktionsfall 04.12.: Der Ausschuss steht nur im Originaltext, nicht in
// ko.ausschuesse. Auch dann darf sein Politikfeld nicht doppelt zaehlen.
const KO_TEXT_AUSSCHUSS = { id: "ko-bag", vorgang_id: "vg-bag", status: "neu", understanding_status: "complete",
  headline: "", was_ist_passiert: "Die AfD-Fraktion fragte zu den Sozialkassen der Bauwirtschaft; die Antwort kam vom Bundesministerium für Arbeit und Soziales.",
  parteien: ["AfD"], ausschuesse: [], mentioned_parties: ["AfD"], mentioned_committees: [],
  tags: ["Bauwirtschaft"], policy_field: [], zeitdruck: "niedrig", confidence_score: 85, source_document_count: 2,
  decision_level: "bund", affected_geographies: [{ name: "Deutschland", level: "bund" }], mentioned_locations: [] };
const matchTextAusschuss = m.matchProfileToKnowledgeObjects(profilPilot, [KO_TEXT_AUSSCHUSS], { limit: 10 })[0];
const featsTextAusschuss = matchTextAusschuss?.matched_features || [];
check("Nur im Text belegter Ausschuss wird nicht doppelt als Thema gewichtet",
  featsTextAusschuss.some((f) => f.type === "ausschuss")
    && !featsTextAusschuss.some((f) => f.type === "thema" && f.value === "Arbeit und Soziales"),
  JSON.stringify(featsTextAusschuss));
check("Profilschwerpunkte Arbeit und Soziales bleiben beim Text-Ausschuss erhalten",
  featsTextAusschuss.some((f) => f.type === "thema" && f.value === "Arbeit")
    && featsTextAusschuss.some((f) => f.type === "thema" && f.value === "Soziales"),
  JSON.stringify(featsTextAusschuss));
// Ohne belegten Zustaendigkeitsraum bleibt der fachliche Bezug als Thema,
// aber es entsteht kein Ausschuss-Feature und damit auch keine Doppelgewichtung.
const KO_TEXT_LAND = { ...KO_TEXT_AUSSCHUSS, decision_level: "land",
  affected_geographies: [{ name: "Berlin", level: "land" }] };
const profilBund = { ...profilPilot, politicalLevel: "Bund", parliamentType: "Bundestag" };
const featsTextLand = (m.matchProfileToKnowledgeObjects(profilBund, [KO_TEXT_LAND], { limit: 10 })[0]
  ?.matched_features) || [];
check("Text-Ausschuss ohne Zustaendigkeitsbeleg bleibt Thema, nicht Ausschuss",
  !featsTextLand.some((f) => f.type === "ausschuss")
    && featsTextLand.some((f) => f.type === "thema" && f.value === "Arbeit und Soziales"),
  JSON.stringify(featsTextLand));

console.log(`\n${passed}/${passed + failed} KO-Anreicherungs-Assertions erfolgreich.`);
if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exit(1); }
