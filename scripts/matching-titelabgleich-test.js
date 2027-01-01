"use strict";

// ============================================================================
// TITELABGLEICH (Plan 30.11.2026, Inhaltsqualitaet §4/§10, Schritt 3)
// ============================================================================
// Befund: Fast alle Knowledge Objects tragen keine tags/policy_field, also
// lieferte der Themenabgleich fast nie ein Merkmal und jede Karte blieb unter
// der Schwelle 40 ("Beobachten"). Der Titel ist dagegen vorhanden.
//
// Vertrag dieses Abgleichs:
//   1. Nur ein im PROFIL hinterlegtes Merkmal (Ausschuss, Thema) darf treffen.
//      Gemeldet wird immer das Profil-Label; es entstehen keine neuen Begriffe.
//   2. Ganze Woerter/Phrasen. Profil-SCHWERPUNKTE treffen zusaetzlich am
//      Wortanfang belegter deutscher Komposita/Beugungen ("Rente" ->
//      "Rentenpaket", "Pflege" -> "Pflegeversicherung"); das Label muss dort
//      als ganzes Wortstueck beginnen. "Bearbeitung" trifft "Arbeit" nicht.
//      Umlautschreibweisen (fuer/für) fallen zusammen.
//   3. Ein im Titel genannter Ausschuss zaehlt nur bei passendem
//      Zustaendigkeitsraum als Mitgliedschaft (Regel 27A-1/27A-2). Das
//      abgeleitete Politikfeld bleibt als `thema` erhalten.
//   4. Der Abgleich aendert NUR matched_features (Entscheidung + Erklaerung),
//      NICHT Merkmalsvektor, Aehnlichkeit, Kandidatenmenge oder Rang.
//   5. Abnahme aus dem Plan: "Haushaltsdebatte zu Arbeit und Soziales" erreicht
//      fuer das Pilotprofil mindestens "Beobachten" (>= 40); ein fachfremder
//      Titel bleibt "Ignorieren".
//
// Jeder Lauf ueber scripts/lokal.js starten (CLAUDE.md §6).

const matching = require("../lib/helmut/matching");
const decisions = require("../lib/helmut/decisions");

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? "  — " + String(detail).slice(0, 300) : ""}`);
  if (cond) pass += 1; else fail += 1;
}
function abschnitt(t) { console.log(`\n== ${t} ==`); }

// Produktionsprofil Pilot Mandat in seinen oeffentlichen, belegten Merkmalen
// (Bundestag, Die Linke, Ausschuss Arbeit und Soziales, Schwerpunkte). Keine
// privaten Daten; nur die Merkmale, die der Plan selbst nennt.
const PROFIL = {
  id: "pilotmandat",
  name: "Pilot Mandat",
  party: "Die Linke",
  politicalLevel: "Bundestag",
  committees: ["Ausschuss fuer Arbeit und Soziales"],
  constituency: "Berlin-Mitte",
  // Wie im realen Pilotprofil: Arbeit und Soziales sind eigene Schwerpunkte;
  // Rente gehoert dort ebenfalls zu den belegten Schwerpunkten.
  focusTopics: ["Buergergeld", "Pflege", "Mindestlohn", "Arbeit", "Soziales", "Rente"]
};

function ko(felder) {
  return {
    id: "ko-test",
    vorgang_id: "vg-test",
    status: "neu",
    decision_level: "bund",
    headline: "",
    ...felder
  };
}

function bewerte(felder) {
  const k = ko(felder);
  const pf = matching.profileFeatures(PROFIL);
  const kf = matching.knowledgeObjectFeatures(k);
  const features = matching.matchedFeatures(pf, kf, k);
  const similarity = matching.cosineSimilarity(
    matching.computeFeatureVectorForProfile(PROFIL),
    matching.computeFeatureVectorForKnowledgeObject(k)
  );
  const score = decisions.scoreKnowledgeObject(k, { similarity, matched_features: features }, PROFIL);
  return { features, score, decision: decisions.decisionFromScore(score) };
}

function typen(features) {
  return [...new Set(features.map((f) => f.type))].sort();
}

// ── 1 · Abnahmekriterium aus dem Plan ───────────────────────────────────────
abschnitt("1 · Titel nennt den Ausschuss (Plan-Abnahme)");
{
  const r = bewerte({ headline: "Haushaltsdebatte zu Arbeit und Soziales" });
  check("mindestens 'Beobachten' (>= 40)", r.score >= 40, `score=${r.score} decision=${r.decision}`);
  check("Ausschuss ist belegt", typen(r.features).includes("ausschuss"), JSON.stringify(r.features));
  check("Politikfeld bleibt als Thema erhalten", typen(r.features).includes("thema"), JSON.stringify(r.features));
  check("Label stammt aus dem Profil", r.features.some((f) => f.type === "ausschuss" && f.value === "Ausschuss fuer Arbeit und Soziales"),
    JSON.stringify(r.features));
}

// ── 2 · Fachfremder Titel bleibt Ignorieren ─────────────────────────────────
abschnitt("2 · Fachfremder Titel");
{
  const r = bewerte({ headline: "Neue Regeln fuer Sportboote am Mueggelsee" });
  check("keine Merkmale", r.features.length === 0, JSON.stringify(r.features));
  check("Entscheidung Ignorieren", r.decision === "Ignorieren", `score=${r.score} decision=${r.decision}`);
}

// ── 3 · Profilthema im Titel ────────────────────────────────────────────────
abschnitt("3 · Profilthema im Titel");
{
  const r = bewerte({ headline: "Bundestag beschliesst hoeheres Buergergeld" });
  check("Thema 'Buergergeld' trifft", r.features.some((f) => f.type === "thema" && f.value === "Buergergeld"),
    JSON.stringify(r.features));
  check("kein Ausschuss erfunden", !typen(r.features).includes("ausschuss"), JSON.stringify(r.features));
}

// ── 4 · Ganze Woerter, keine Teilstrings ────────────────────────────────────
abschnitt("4 · Ganze Woerter");
{
  const r = bewerte({ headline: "Sozialversicherung soll reformiert werden" });
  check("'Soziales' trifft nicht in 'Sozialversicherung'", !typen(r.features).includes("ausschuss"),
    JSON.stringify(r.features));
  const u = bewerte({ headline: "Ausschuss für Arbeit und Soziales berät" });
  check("Umlautschreibweise wird gefaltet", u.features.some((f) => f.type === "ausschuss"), JSON.stringify(u.features));
}

// ── 5 · Zustaendigkeitsraum bleibt bindend (27A-1/27A-2) ────────────────────
abschnitt("5 · Zustaendigkeitsraum");
{
  const land = bewerte({ headline: "Ausschuss fuer Arbeit und Soziales tagt", decision_level: "land" });
  check("Landesvorgang belegt keine Bundestags-Mitgliedschaft",
    !typen(land.features).includes("ausschuss"), JSON.stringify(land.features));
  check("fachlicher Bezug bleibt als Thema", typen(land.features).includes("thema"), JSON.stringify(land.features));
  check("bleibt unter der Schwelle", land.decision === "Ignorieren", `score=${land.score}`);

  const unbekannt = bewerte({ headline: "Ausschuss fuer Arbeit und Soziales tagt", decision_level: null });
  check("fehlende Ebene ist fail-closed", !typen(unbekannt.features).includes("ausschuss"), JSON.stringify(unbekannt.features));
}

// ── 6 · Keine Doppelzaehlung, keine Vektorwirkung ───────────────────────────
abschnitt("6 · Doppelung und Vektor");
{
  const strukturiert = bewerte({
    headline: "Ausschuss fuer Arbeit und Soziales tagt",
    ausschuesse: ["Ausschuss fuer Arbeit und Soziales"]
  });
  const keys = strukturiert.features.map((f) => `${f.type}:${f.value.toLowerCase()}`);
  check("kein doppeltes Merkmal", new Set(keys).size === keys.length, JSON.stringify(strukturiert.features));

  const k = ko({ headline: "Haushaltsdebatte zu Arbeit und Soziales" });
  const kf = matching.knowledgeObjectFeatures(k);
  check("Titel erzeugt keine strukturierten Ausschuesse", kf.committees.length === 0, JSON.stringify(kf.committees));
  check("Titel erzeugt keine Themen im Merkmalsvektor", kf.topics.length === 0, JSON.stringify(kf.topics));
}

// ── 7 · Ohne Wissensobjekt unveraendertes Altverhalten ──────────────────────
abschnitt("7 · Rueckwaertskompatibilitaet");
{
  const pf = matching.profileFeatures(PROFIL);
  const kf = matching.knowledgeObjectFeatures(ko({ headline: "Haushaltsdebatte zu Arbeit und Soziales" }));
  const ohne = matching.matchedFeatures(pf, kf);
  const mit = matching.matchedFeatures(pf, kf, ko({ headline: "Haushaltsdebatte zu Arbeit und Soziales" }));
  check("ohne Wissensobjekt keine Titeltreffer", ohne.length === 0, JSON.stringify(ohne));
  check("mit Wissensobjekt Titeltreffer", mit.length > 0, JSON.stringify(mit));
}

// ── 8 · Eigene Erwartung: reine Ausschussueberschneidung reicht allein nicht ─
abschnitt("8 · Gewichtung bleibt ehrlich");
{
  const r = bewerte({ headline: "Ausschuss fuer Arbeit und Soziales tagt", decision_level: "land" });
  check("Thema allein ist kein Verkaufssignal", r.score < 40, `score=${r.score}`);
}

// ── 9 · Titellose Vorgaenge: die Zusammenfassung zaehlt mit (Punkt 3) ────────
abschnitt("9 · Zusammenfassung als Sachtext");
{
  const r = bewerte({ headline: "", display_title: "",
    was_ist_passiert: "Der Bundestag hebt den Mindestlohn an." });
  check("Thema 'Mindestlohn' trifft aus der Zusammenfassung",
    r.features.some((f) => f.type === "thema" && f.value === "Mindestlohn"), JSON.stringify(r.features));
  check("kein Ausschuss erfunden", !typen(r.features).includes("ausschuss"), JSON.stringify(r.features));

  const teil = bewerte({ headline: "", display_title: "",
    was_ist_passiert: "Die Sozialversicherung wird reformiert." });
  check("'Soziales' trifft NICHT in 'Sozialversicherung'", !typen(teil.features).includes("ausschuss"),
    JSON.stringify(teil.features));
}

// ── 10 · Themenkomposita (04.12.2026) ──────────────────────────────────────
abschnitt("10 · Themenkomposita");
{
  const faelle = [
    ["Bundestag beschliesst Rentenpaket", "Rente"],
    ["Pflegeversicherung vor der Reform", "Pflege"],
    ["Arbeitsmarkt bleibt angespannt", "Arbeit"],
    ["Rentenversicherung meldet Millionenueberschuss", "Rente"]
  ];
  for (const [headline, thema] of faelle) {
    const r = bewerte({ headline });
    check(`'${headline}' traegt '${thema}'`,
      r.features.some((f) => f.type === "thema" && f.value === thema), JSON.stringify(r.features));
  }
  const keinWortanfang = bewerte({ headline: "Bearbeitung der Antraege dauert" });
  check("'Arbeit' trifft nicht mitten im Wort", !typen(keinWortanfang.features).includes("thema"),
    JSON.stringify(keinWortanfang.features));
  const neueSchwelle = bewerte({ headline: "Rentenpaket beschlossen" });
  check("Schwelle bleibt unveraendert (ein Thema allein reicht nicht fuer Beobachten)",
    neueSchwelle.score < 40, `score=${neueSchwelle.score}`);
}

console.log(`\n${pass} PASS, ${fail} FAIL`);
if (fail) process.exitCode = 1;
