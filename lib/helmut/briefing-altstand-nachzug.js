"use strict";

// Nur-Anzeige-Nachzug fuer gespeicherte Briefings von vor dem Anzeigetitel-
// Adapter. Ergaenzt displayTitle aus bereits gespeicherten Belegfeldern und
// ersetzt den alten Fachstatus-Kopf NUR dann durch den belegten Tagesstand,
// wenn der gespeicherte Versorgungsstand "offen" ist und bewertete Vorgaenge
// vorliegen. Keine Entscheidungen, Scores, Quellen oder gespeicherten Daten
// werden veraendert; kein Modell, kein Netz, keine Schreibzugriffe.
const { anzeigeTitel } = require("./anzeigetitel");

const ALTER_KOPF = "Fachliche Einordnung noch offen";
const NEUER_KOPF = "Kein neuer Tagesanlass — Stand in der Lage";
const NEUER_DETAIL = "Belegte Vorgänge liegen vor; ein neuer Tagesanlass ist daraus nicht belegt. "
  + "Die Quellenlage ist noch nicht vollständig. Der Stand bleibt einsehbar; daraus folgt keine Entwarnung.";

function kartenMitTitel(karten, now) {
  if (!Array.isArray(karten)) return karten;
  return karten.map((karte) => {
    if (!karte || typeof karte !== "object" || karte.displayTitle) return karte;
    const quelle = karte.primarySource
      || (Array.isArray(karte.sources) ? karte.sources[0] : null) || null;
    const quellen = Array.isArray(karte.sources) && karte.sources.length
      ? karte.sources : (quelle ? [quelle] : []);
    return { ...karte, displayTitle: anzeigeTitel({
      headline: (quelle && quelle.title) || "",
      display_summary: karte.summary || "",
      vorgang_id: karte.vorgangId
    }, quelle, now, quellen) };
  });
}

function nachzug(briefing, now = new Date()) {
  if (!briefing || typeof briefing !== "object" || !Array.isArray(briefing.items)) return briefing;
  const brauchteTitel = briefing.items.some((karte) => karte && typeof karte === "object" && !karte.displayTitle);
  const items = kartenMitTitel(briefing.items, now);
  const personalisierte = kartenMitTitel(briefing.personalizedRecommendations, now);
  const situation = kartenMitTitel(briefing.situationalBriefing, now);
  const basis = { ...briefing, items,
    ...(personalisierte === undefined ? {} : { personalizedRecommendations: personalisierte }),
    ...(situation === undefined ? {} : { situationalBriefing: situation }) };
  const zustand = briefing.currentHelmutState;
  const alterStatus = zustand && zustand.status === "empty"
    && zustand.emptyState && zustand.emptyState.kind === "gap"
    && zustand.emptyState.headline === ALTER_KOPF
    && zustand.versorgung && zustand.versorgung.version === 1 && zustand.versorgung.zustand === "offen";
  const belegte = items.filter((item) => item && item.decision && item.decision !== "Ignorieren" && item.displayTitle);
  const neueMeldung = alterStatus && belegte.length > 0;
  if (!brauchteTitel && !neueMeldung) return briefing;
  basis.aktuellerLesestand = { ...(briefing.aktuellerLesestand || {}),
    gespeicherterStandVeraltet: false, reinLesend: true, anzeigetitelNachgezogen: true };
  if (!neueMeldung) return basis;
  const assessment = "Kein neuer Tagesanlass. Belegter Stand: "
    + belegte.slice(0, 2).map((item) => item.displayTitle).join("; ") + ".";
  return { ...basis,
    executiveSummary: assessment,
    ...(briefing.helmutAssessment && typeof briefing.helmutAssessment === "object"
      ? { helmutAssessment: { ...briefing.helmutAssessment, assessment } } : {}),
    currentHelmutState: { ...zustand,
      emptyState: { ...zustand.emptyState, headline: NEUER_KOPF, detail: NEUER_DETAIL } } };
}

module.exports = { ALTER_KOPF, NEUER_KOPF, NEUER_DETAIL, nachzug };
