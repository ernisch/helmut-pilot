"use strict";

// Helmut Core V3 — Contract-Adapter (Home / Briefing / Helmut, KEINE KI).
// "Einmal verstehen (global) -> mehrfach bewerten (pro Nutzer, 0 KI)".
//
// Baut aus V3-Daten (verstandene knowledge_objects + deterministische decisions
// aus decisions.js) die gemeinsame Vertragsform für /api/app/start und
// /api/briefing/latest. Der Client liest daraus Briefing, Lage-Verweise und
// Radar. Es gibt keinen Rückfall auf den entfernten V2-Erzeugungspfad.
//
// Rein deterministisch, ohne KI, ohne Netzwerk: die einzige KI liegt (global,
// einmalig) in der Understanding-Engine; dieser Adapter formt nur um.
//
// Die "heilige" Schwellenregel (Server == Client, contract-snapshot-test):
//   score >= 60 -> "Sofort reagieren", >= 40 -> "Beobachten", sonst "Ignorieren".
// Jedes Objekt, das BEIDES trägt (relevance_score + decision), ist per Konstruktion
// konsistent (beide leiten sich aus demselben score ab).

const decisionsEngine = require("./decisions");
const quellenAuszug = require("./quellen-auszug");
// Radar-Lesevertrag (currentRadarState) — additiv, deterministisch, 0 KI, keine Kostenwerte.
const radarState = require("./radarState");
// Sprint 5: Handlungsfaehigkeit + unterscheidbarer Leerzustand (flag-gesichert, Default aus).
const scoring = require("./scoring");
const { HELMUT_LEVEL_ENUM, HELMUT_COMM_CHANNEL_ENUM, HELMUT_COMM_FORMAT_ENUM,
  HELMUT_ACTION_PRIORITY_ENUM, HELMUT_ACTION_TYPE_ENUM } = require("./understanding-schema");
// Slot-Normalisierung (slot-aware Read-Pfad): eine einzige Quelle in briefingLanguage.
// Ungueltiger/fehlender briefingType -> 'daily' (nie Crash, keine erfundene Tageszeit).
// dateKeyInTimezone: ehrlicher Tages-Frische-Guard (ist der angezeigte Stand von HEUTE?).
const { normalizeBriefingType, dateKeyInTimezone, DEFAULT_TIMEZONE } = require("./briefingLanguage");
// Verbindlicher Frischevertrag (Berliner Tageswechsel, Briefingfenster,
// Meldungsklassen). EINE Quelle fuer jede Frischeaussage — siehe briefing-frische.js.
const briefingFrische = require("./briefing-frische");
const { briefingArticleIdentity } = require("./dedup");
const { zeitgebundenerText } = require("./briefing-relativzeit");
const { anzeigeTitel } = require("./anzeigetitel");

const HOME_SECTION_CAP = 3;

// Ab wann gelten die Stabschef-Felder eines Vorgangs als "stale" (veraltet)?
// Konfigurierbar, SaaS-faehig (kein tenant-spezifischer Sonderfall). Default 21 Tage.
const STAFF_STALE_DAYS = Number(process.env.HELMUT_STAFF_STALE_DAYS || 21);

function firstSentence(text, maxLen = 160) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const cut = s.split(/(?<=[.!?])\s/)[0] || s;
  // Keine Aussage ohne ihre spaetere Voraussetzung oder Verneinung erzeugen.
  return cut.length > maxLen ? "" : cut;
}

function hostFromUrl(url) {
  try { return new URL(String(url)).hostname.replace(/^www\./, ""); }
  catch { return ""; }
}

// Letzter Ausweg für den Titel: aus der stabilen vorgang_id einen lesbaren Text
// machen (Präfix weg, Trenner zu Leerzeichen, Wörter groß). NIE leer, NIE "Thema".
function humanizeVorgang(vorgangId) {
  const raw = String(vorgangId || "").replace(/^(vg|ko)[-_]/i, "").replace(/[-_]+/g, " ").trim();
  if (!raw) return "Politischer Vorgang";
  return raw.replace(/\b\w/g, (c) => c.toUpperCase());
}

// Robuster, IMMER gefüllter Titel aus V3-Feldern (kein "Thema"-Platzhalter mehr).
// Reihenfolge: display_title -> headline -> 1. Satz display_summary/was_ist_passiert
// -> Titel/1. Satz der Primärquelle -> lesbare vorgang_id.
// Ersatztitel nur an der bestehenden Satzgrenze beenden. Die fruehere Grenze
// von 90 Zeichen erzeugte mitten im Satz abbrechende Titel (500er Test 15.09.).
// Keine Woerter ergaenzen, keine andere Quelle vorziehen, keine Eingabe aendern.
function koTitle(ko = {}, primarySource = null, now = new Date(), sources = primarySource ? [primarySource] : []) {
  if (ko.sachbeleg) return ko.sachbeleg.titel;
  const candidates = [cleanStr(ko.display_title), cleanStr(ko.headline),
    firstSentence(ko.display_summary, Infinity), firstSentence(ko.was_ist_passiert, Infinity),
    cleanStr(primarySource && primarySource.title), firstSentence(primarySource && primarySource.summary, Infinity),
    humanizeVorgang(ko.vorgang_id)];
  return candidates.map(text => zeitgebundenerText(text, sources, now)).find(Boolean) || "Politischer Vorgang";
}

// Kurzfassung: bevorzugt die display_summary, sonst 1. Satz der Analyse/Quelle.
function koSummary(ko = {}, primarySource = null, now = new Date(), sources = primarySource ? [primarySource] : []) {
  if (ko.sachbeleg) return ko.sachbeleg.text;
  const text = (
    cleanStr(ko.display_summary) ||
    firstSentence(ko.was_ist_passiert, 200) ||
    firstSentence(primarySource && primarySource.summary, 200) ||
    cleanStr(ko.why_relevant) ||
    cleanStr(ko.warum_wichtig) ||
    ""
  );
  return zeitgebundenerText(text, sources, now);
}

// Nur vorhandene ganze Empfehlungstexte verwenden; Fragmente nicht ergaenzen.
function koAction(ko = {}) {
  const { ohneAbschneidung } = require("./empfehlungs-text");
  const max = require("./understanding-schema").KNOWLEDGE_OBJECT_SCHEMA.properties.recommendation.maxLength;
  const selected = ohneAbschneidung(ko.recommendation, max)
    || ohneAbschneidung(ko.handlungsempfehlung, 800); // bestehende PROSE_FIELDS Speichergrenze
  // Dieser feste Leerhinweis ist keine Handlungsempfehlung. Die bestehende
  // Feldprioritaet bleibt erhalten; echte bedingte Empfehlungen bleiben ganz.
  return cleanStr(selected) === "Keine Handlung aus den gelieferten Quellen ableitbar."
    ? "" : selected;
}

// "Warum wichtig" mit stabilem Fallback.
function koWhy(ko = {}) {
  if (ko.sachbeleg) return "";
  return cleanStr(ko.why_relevant) || cleanStr(ko.warum_wichtig) || firstSentence(ko.was_ist_passiert, 160) || "";
}

// Globale KO-Prosa ist kein individueller Auftrag. Insbesondere darf eine
// ignorierte Karte ohne jede Profilzuordnung keine Wahlkreisbetroffenheit oder
// persoenliche Handlung aus dem globalen Understanding uebernehmen. Quellen und
// Sachzusammenfassung bleiben sichtbar und weiterhin fachlich pruefpflichtig.
function unzugeordnetIgnoriert(decision = {}) {
  return decision.decision === "Ignorieren"
    && (!Array.isArray(decision.matched_features) || decision.matched_features.length === 0);
}
// Fehlende automatische Zuordnung beweist keine fachliche Unbetroffenheit.
const OHNE_PROFILZUORDNUNG = "Für diesen Vorgang ist derzeit keine Profilzuordnung ausgewiesen.";

function cleanStr(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

// Enum-Normalisierung fuer die Lesepfad-Ausgabe (Frontend raet NICHTS): unbekannt/
// fehlend -> "unknown". Identisch zur Assemble-Sanitisierung, nur read-seitig.
function normEnum(value, allowed) {
  const v = cleanStr(value);
  return allowed.includes(v) ? v : "unknown";
}

// Strukturierte Kommunikationsempfehlung LESEN — rueckwaertsverträglich:
//   1. Ist recommended_communication_struct (jsonb) vorhanden -> normalisieren.
//   2. Sonst aus der Alt-Kurzzeile recommended_communication (text) bauen
//      (communicationLine = Alt-Zeile, Rest unknown/[]). KEIN erfundener Inhalt.
function normCommStruct(ko = {}) {
  const s = ko.recommended_communication_struct;
  if (s && typeof s === "object" && !Array.isArray(s)) {
    return {
      communicationLine: cleanStr(s.communicationLine) || cleanStr(ko.recommended_communication),
      recommendedChannel: normEnum(s.recommendedChannel, HELMUT_COMM_CHANNEL_ENUM),
      recommendedFormat: normEnum(s.recommendedFormat, HELMUT_COMM_FORMAT_ENUM),
      suggestedOutputs: Array.isArray(s.suggestedOutputs) ? s.suggestedOutputs.map(cleanStr).filter(Boolean) : []
    };
  }
  return {
    communicationLine: cleanStr(ko.recommended_communication),
    recommendedChannel: "unknown",
    recommendedFormat: "unknown",
    suggestedOutputs: []
  };
}

// Strukturierte naechste Schritte LESEN — rueckwaertsverträglich:
//   1. Ist action_items_struct (jsonb-Liste) vorhanden -> normalisieren.
//   2. Sonst aus der Alt-Liste action_items (text[]) bauen (title = Alt-String,
//      Rest leer/unknown). Ein Eintrag ohne title wird verworfen.
function normActionItems(ko = {}) {
  const src = ko.action_items_struct;
  if (Array.isArray(src) && src.length) {
    return src
      .filter((it) => it && typeof it === "object" && !Array.isArray(it) && cleanStr(it.title))
      .map((it) => ({
        title: cleanStr(it.title),
        description: cleanStr(it.description),
        dueHint: cleanStr(it.dueHint),
        priority: normEnum(it.priority, HELMUT_ACTION_PRIORITY_ENUM),
        actionType: normEnum(it.actionType, HELMUT_ACTION_TYPE_ENUM)
      }));
  }
  return (Array.isArray(ko.action_items) ? ko.action_items : [])
    .map(cleanStr)
    .filter(Boolean)
    .map((title) => ({ title, description: "", dueHint: "", priority: "unknown", actionType: "unknown" }));
}

// Praesenz-Checks fuer den Qualitaetsstatus (strukturiert ODER Alt-Feld gefuellt).
function hasComm(ko = {}) {
  const s = ko.recommended_communication_struct;
  if (s && typeof s === "object" && !Array.isArray(s)) {
    const knownEnum = (v, none) => v && v !== "unknown" && v !== none;
    return Boolean(cleanStr(s.communicationLine)) ||
      knownEnum(s.recommendedFormat, "none") || knownEnum(s.recommendedChannel, "none") ||
      (Array.isArray(s.suggestedOutputs) && s.suggestedOutputs.some((x) => cleanStr(x)));
  }
  return Boolean(cleanStr(ko.recommended_communication)); // Alt-Feld
}
function hasActions(ko = {}) {
  if (Array.isArray(ko.action_items_struct) && ko.action_items_struct.some((i) => i && cleanStr(i.title))) return true;
  return Array.isArray(ko.action_items) && ko.action_items.some((x) => cleanStr(x)); // Alt-Feld
}

// Rueckwaertsvertraeglicher V3-KERN aelterer KOs (die VOR Einfuehrung der vier
// Stabschef-Felder verstanden wurden): eine echte Handlungsempfehlung UND/ODER ein echtes
// "Warum wichtig" sind belastbarer V3-Inhalt aus dem Motor. Traegt ein KO das, ist es
// NICHT leer -- der Vorschlag ist renderbar. was_ist_passiert zaehlt bewusst NICHT (reine
// Ereignisbeschreibung; sonst waere "empty" nie erreichbar und ein echtes Datenloch
// wuerde verdeckt). KEIN erfundener Inhalt, rein aus vorhandenen KO-Feldern.
function hasCoreV3Content(ko = {}) {
  return Boolean(
    cleanStr(ko.recommendation) || cleanStr(ko.handlungsempfehlung) ||
    cleanStr(ko.why_relevant) || cleanStr(ko.warum_wichtig)
  );
}

// Ehrlicher Qualitaetszustand der Stabschef-Felder EINES Vorgangs (KEINE KI, KEIN
// Fallback-Text). Spaetere Adapter/UI (CurrentHelmutState) koennen damit sauber
// unterscheiden, statt erfundene Inhalte zu zeigen:
//   error   = Understanding fehlgeschlagen (understanding_status='failed') / kein KO
//   empty   = kein Stabschef-Inhalt befuellt (oder Vorgang noch 'pending')
//   stale   = Inhalt vorhanden, aber KO aelter als HELMUT_STAFF_STALE_DAYS
//   partial = nur ein Teil der vier Inhalts-Dimensionen befuellt
//   valid   = alle vier Inhalts-Dimensionen befuellt UND frisch
// riskLevel/opportunityLevel sind Klassifikationen -- "unknown" ist ausdruecklich
// erlaubt und senkt den Status NICHT (die vier Inhaltsfelder bestimmen die Qualitaet).
function deriveHelmutQualityStatus(ko = {}, now = new Date()) {
  if (!ko || typeof ko !== "object") return "error";
  if (ko.understanding_status === "failed") return "error";
  if (ko.status === "pending" || require("./ko-sichtbarkeit").istAusgeschlossen(ko)
    || ko.understanding_status === "pending") return "empty";
  const dims = [
    Boolean(cleanStr(ko.risk_of_no_action)),
    Boolean(cleanStr(ko.opportunity_summary)),
    hasComm(ko),
    hasActions(ko)
  ];
  const present = dims.filter(Boolean).length;
  const ts = Date.parse(ko.updated_at || ko.created_at || "");
  const ref = (now instanceof Date ? now : new Date(now)).getTime();
  const isStale = Boolean(ts && Number.isFinite(ref) && ref - ts > STAFF_STALE_DAYS * 86400000);
  if (present === 0) {
    // Keine der vier neuen Stabschef-Dimensionen befuellt. Traegt das (aeltere) KO aber
    // echten V3-Kern (Empfehlung/Warum), ist es NICHT leer -> ehrlich "partial" (bzw.
    // "stale", wenn alt), damit der vorhandene Vorschlag sichtbar bleibt statt versteckt.
    // Nur wenn AUCH der Kern fehlt, ist es wirklich leer.
    if (!hasCoreV3Content(ko)) return "empty";
    return isStale ? "stale" : "partial";
  }
  if (isStale) return "stale";
  return present === dims.length ? "valid" : "partial";
}

// Die Stabschef-Werte als camelCase-Vertragsform (fuer CurrentHelmutState). Kommen
// AUSSCHLIESSLICH aus dem V3-Motor (KO), rueckwaertsverträglich aus struct ODER Alt-Feld.
// KEIN Demo-Text, KEINE erfundene Partei/Person: fehlt etwas -> "" / [] / "unknown"
// (der helmutQualityStatus macht das ehrlich sichtbar).
function koStaffFields(ko = {}, now = new Date()) {
  return {
    riskOfNoAction: cleanStr(ko.risk_of_no_action),
    opportunitySummary: cleanStr(ko.opportunity_summary),
    riskLevel: normEnum(ko.risk_level, HELMUT_LEVEL_ENUM),
    opportunityLevel: normEnum(ko.opportunity_level, HELMUT_LEVEL_ENUM),
    recommendedCommunication: normCommStruct(ko),
    actionItems: normActionItems(ko),
    // Meta fuer die spaetere Ansicht ("Letzte Aktualisierung"): reine Zeitstempel-
    // Durchreichung aus dem KO (kein erfundener Wert; null wenn unbekannt).
    lastUpdatedAt: ko.updated_at || ko.created_at || null,
    helmutQualityStatus: deriveHelmutQualityStatus(ko, now)
  };
}

// Prioritäts-Label aus Score — 1:1 wie der bisherige V2-Vertrag (personalization.js).
function priorityLabelFromScore(score) {
  const s = Number(score) || 0;
  if (s >= 90) return "Sofort handeln";
  if (s >= 80) return "Kritisch";
  if (s >= 60) return "Wichtig";
  if (s >= 40) return "Relevant";
  return "Beobachten";
}

function actionTypeFromDecision(decision) {
  if (decision === "Sofort reagieren") return "react";
  if (decision === "Beobachten") return "observe";
  return "ignore";
}

function buildSources(ko = {}, docs = []) {
  const documentIds = new Map();
  const list = (Array.isArray(docs) ? docs : [])
    .map((d) => {
      const url = d.url || d.canonical_url || "";
      const source = {
        name: require("./briefing-karteninhalt").quellname(url) || d.source_name || d.name || hostFromUrl(url) || "Quelle",
        ...require("./quellen-hinweis").quellenhinweisFelder(d, url),
        ...require("./dip-quellfelder").ausgabebeleg(d, url),
        ...((d.source_id || d.sourceId) === "dip"
          ? { textbelegt: require("./briefing-textbeleg").istTextbelegteRohquelle(d) } : {}),
        title: cleanStr(d.title),
        summary: cleanStr(d.summary),
        url,
        linkType: d.link_type || d.linkType || null,
        sourceType: d.source_type || d.sourceType || null,
        publishedAt: quellenAuszug.publikationsanzeige(d),
        // Fund-Datum (Ersterfassung) STRIKT getrennt vom Veroeffentlichungsdatum:
        // nur fuer die ehrliche Anzeige "erfasst am", nie als Publikationszeit und
        // nie in Frische/Sortierung. Fehlt es, bleibt die Quelle bytegleich.
        ...((d.retrieved_at || d.retrievedAt)
          ? { retrievedAt: d.retrieved_at || d.retrievedAt } : {}),
        ...(d.published_at && d.publishedAt && Date.parse(d.published_at) !== Date.parse(d.publishedAt)
          ? { publishedAtConflict: true } : {})
      };
      documentIds.set(source, d.id || null);
      if (source.sourceNotice?.scope === "licensed_rss_excerpt" && /^rd-[a-f0-9]{64}$/.test(d.id || ""))
        source.documentId = d.id;
      return source;
    })
    .filter((s) => s.url);
  if (!list.length && ko.best_source_url) {
    list.push({
      name: hostFromUrl(ko.best_source_url) || "Quelle",
      title: cleanStr(ko.display_title) || cleanStr(ko.headline),
      summary: "",
      url: ko.best_source_url,
      linkType: ko.best_link_type || null,
      sourceType: null,
      // EHRLICHKEIT (Quellenpflicht-Sprint, wie lage.js loadSourcesForVorgaenge):
      // ko.updated_at ist Helmuts ANALYSE-Zeitpunkt, nicht der Veroeffentlichungs-
      // zeitpunkt der Quelle. Ohne echtes Veroeffentlichungsdatum bleibt der Wert leer.
      publishedAt: null
    });
  }
  // Fassungen desselben belegten Artikels sind keine unabhaengigen Quellen.
  // Erstes vorhandenes Linkziel und seine Texte bleiben zusammen. Alle Varianten
  // bleiben nachvollziehbar; widerspruechliche Zeiten werden NICHT aufgeloest.
  const groups = new Map();
  const result = [];
  for (const source of list) {
    const identity = briefingArticleIdentity(source.url);
    if (!identity) { result.push(source); continue; }
    const group = groups.get(identity);
    if (group) group.push(source);
    else { groups.set(identity, [source]); result.push(source); }
  }
  return result.map(source => {
    const identity = briefingArticleIdentity(source.url);
    const group = groups.get(identity);
    if (!group || group.length < 2) return source;
    const times = group.filter(s => s.publishedAt);
    const keys = new Set(times.map(s => {
      const ms = Date.parse(s.publishedAt);
      return Number.isFinite(ms) ? ms : `invalid:${s.publishedAt}`;
    }));
    const conflict = group.some(s => s.publishedAtConflict) || keys.size > 1;
    const publishedAt = !conflict && times.length && Number.isFinite(Date.parse(times[0].publishedAt))
      ? times[0].publishedAt : null;
    const preferred = identity.startsWith("eurlex:celex:")
      ? group.find(s => s.sourceNotice?.scope === "licensed_legal_excerpt") || source : source;
    return { ...preferred, publishedAt, publishedAtConflict: conflict, articleIdentity: identity,
      variants: group.map(s => ({ ...s, documentId: documentIds.get(s) || null })) };
  });
}

// Ein Briefing-Item (ITEM_REQUIRED_KEYS: id,title,decision,priority,finalScore,
// recommendedAction,primarySource,sources).
function toItem(decision, ko, sources, now = new Date()) {
  const score = decision.score;
  const primarySource = sources[0] || null;
  const ohneBezug = unzugeordnetIgnoriert(decision);
  return {
    id: `item-${ko.vorgang_id}`,
    signalId: ko.id,
    knowledgeObjectId: ko.id,
    vorgangId: ko.vorgang_id,
    title: koTitle(ko, primarySource, now, sources),
    // Eigener, deterministisch gekuerzter Anzeigetitel (0 KI). Der lange
    // Vertragstitel bleibt unveraendert; die UI bevorzugt displayTitle.
    displayTitle: anzeigeTitel(ko, primarySource, now, sources),
    ...(ko.sachbeleg?.verfahrenshinweis ? { verfahrenshinweis: ko.sachbeleg.verfahrenshinweis } : {}),
    decision: decision.decision,
    priority: decision.decision === "Ignorieren" ? "Ignorieren" : priorityLabelFromScore(score),
    priorityType: decision.priority_type,
    finalScore: score,
    relevance_score: score,
    recommendedAction: ohneBezug ? "" : koAction(ko),
    whyItMatters: ohneBezug ? OHNE_PROFILZUORDNUNG : koWhy(ko),
    summary: koSummary(ko, primarySource, now, sources),
    riskNote: ohneBezug ? "" : decision.risk || "",
    opportunityNote: ohneBezug ? "" : decision.chance || "",
    matchedFeatures: Array.isArray(decision.matched_features) ? decision.matched_features : [],
    primarySource,
    sources,
    sourceCount: sources.length,
    linkType: (primarySource && primarySource.linkType) || ko.best_link_type || "missing",
    url: (primarySource && primarySource.url) || ko.best_source_url || ""
  };
}

// Eine personalisierte Empfehlung (REC_REQUIRED_KEYS: id,relevance_score,
// current_priority,recommended_action,personal_relevance_explanation,action_type,status).
function toRecommendation(decision, ko, sources, now = new Date()) {
  const score = decision.score;
  const primarySource = sources[0] || null;
  const ohneBezug = unzugeordnetIgnoriert(decision);
  return {
    id: `rec-${ko.vorgang_id}`,
    // Stabschef-Felder (V3-Motor -> spaeter CurrentHelmutState). Additiv, ehrlich leer
    // statt erfunden; helmutQualityStatus ∈ {valid,partial,stale,empty,error}.
    ...koStaffFields(ohneBezug ? { updated_at: ko.updated_at, created_at: ko.created_at, status: ko.status, understanding_status: ko.understanding_status } : ko, now),
    knowledge_object_id: ko.id,
    vorgang_id: ko.vorgang_id,
    // Robuster Titel + Kurzfassung (nie leer -> kein "Thema"-Platzhalter im Helmut-Tab).
    title: koTitle(ko, primarySource, now, sources),
    displayTitle: anzeigeTitel(ko, primarySource, now, sources),
    summary: koSummary(ko, primarySource, now, sources),
    relevance_score: score,
    decision: decision.decision,
    priorityType: decision.priority_type,
    current_priority: decision.decision === "Ignorieren" ? "Ignorieren" : priorityLabelFromScore(score),
    previous_priority: null,
    recommended_action: ohneBezug ? "" : koAction(ko),
    personal_relevance_explanation: ohneBezug ? OHNE_PROFILZUORDNUNG : koWhy(ko),
    consequence_if_ignored: ohneBezug ? "" : decision.risk || "",
    possible_upside: ohneBezug ? "" : decision.chance || "",
    action_type: actionTypeFromDecision(decision.decision),
    status: "new",
    // Quelle explizit mitgeben -> Helmut-Karte zeigt Beleg/Link zuverlässig.
    primarySource,
    source_count: sources.length,
    sources
  };
}

// Home-Kachel (client compactHomeItem-Form). Trägt bewusst KEINEN `decision`-Key
// neben `relevanceScore` (camelCase) — der Konsistenz-Check greift nur bei
// `relevance_score` + `decision` zusammen.
function toHomeItem(item) {
  return {
    ...require("./briefing-ereignisteilmitglieder").oeffentlicheRollen(item),
    id: item.id,
    signalId: item.signalId,
    title: item.title,
    priority: item.priority,
    priorityLabel: item.priority,
    priorityType: item.priorityType,
    relevanceScore: item.finalScore,
    summary: item.summary,
    action: item.recommendedAction,
    whyItMatters: item.whyItMatters,
    contextType: null,
    sourceName: item.primarySource && item.primarySource.name,
    ...(item.primarySource?.sourceNotice ? { sourceNotice: item.primarySource.sourceNotice } : {}),
    ...(item.primarySource?.dipBeratungsstaende ? { dipBeratungsstaende: item.primarySource.dipBeratungsstaende, dipDokumentUrl: item.primarySource.dipDokumentUrl } : {}),
    ...(item.primarySource?.parlamentsBelege ? { parlamentsBelege:item.primarySource.parlamentsBelege,parlamentsDokumentUrl:item.primarySource.parlamentsDokumentUrl } : {}),
    url: item.url,
    linkType: item.linkType,
    sources: item.sources.slice(0, 2)
  };
}

function cap(list, n = HOME_SECTION_CAP) {
  return list.slice(0, n).map(toHomeItem);
}

function buildHomeSections(items) {
  const active = items.filter((i) => i.decision !== "Ignorieren");
  return {
    topTasks: cap(active),
    needsAttention: cap(items.filter((i) => i.decision === "Sofort reagieren")),
    opportunities: cap(items.filter((i) => i.priorityType === "chance")),
    risks: cap(items.filter((i) => i.priorityType === "risk")),
    situational: cap(items.filter((i) => i.decision === "Beobachten")),
    governmentPlans: cap(items.filter((i) => i.matchedFeatures.some((f) => f.type === "ausschuss"))),
    partyFaction: cap(items.filter((i) => i.matchedFeatures.some((f) => f.type === "partei"))),
    changedSinceLastVisit: []
  };
}

function buildDecisionMetrics(items, generatedAt) {
  const count = (pred) => items.filter(pred).length;
  return {
    total: items.length,
    react: count((i) => i.decision === "Sofort reagieren"),
    observe: count((i) => i.decision === "Beobachten"),
    ignore: count((i) => i.decision === "Ignorieren"),
    risks: count((i) => i.priorityType === "risk"),
    chances: count((i) => i.priorityType === "chance"),
    generatedAt
  };
}

// Deterministische Tages-Einschätzung (KEIN KI-Call). priorityStatus ∈
// {stable,changed,risk,chance} — bewusst NICHT das decision-Enum (kein `decision`-Key).
function buildHelmutAssessment(profile, items, generatedAt, top) {
  const reactCount = items.filter((i) => i.decision === "Sofort reagieren").length;
  const riskTop = items.find((i) => i.priorityType === "risk");
  const chanceTop = items.find((i) => i.priorityType === "chance");
  const priorityStatus = riskTop ? "risk" : chanceTop ? "chance" : "stable";
  const first = profile && (profile.firstName || String(profile.fullName || "").split(" ")[0]);
  // Kein neuer Tagesanlass ist kein leerer Datenstand. Der belegte Stand nennt
  // die bereits bewerteten, quellenbelegten Vorgaenge — ohne sie als heutige
  // Prioritaet auszugeben. Nur ohne solche Vorgaenge bleibt der alte Leertext.
  const stand = items.filter((i) => i && i.decision !== "Ignorieren" && (i.url || (i.primarySource && i.primarySource.url)));
  // Nur Neues steht mit Titel im Kopf. Sonst wiederholte er tagelang dieselbe Meldung.
  const standTitel = stand.filter((i) => i.aktuellerInformationsbeleg === true).slice(0, 2).map((i) => i.displayTitle || i.title).filter(Boolean);
  return {
    greeting: first ? `Guten Tag, ${first}.` : "Guten Tag.",
    priorityStatus,
    assessment: top
      ? `${reactCount} Vorgang/Vorgänge mit akutem Handlungsbedarf, ${items.length} insgesamt bewertet.`
      : standTitel.length
        ? `Kein neuer Tagesanlass. Neu belegt: ${standTitel.join("; ")}.`
        : stand.length ? "Kein neuer Tagesanlass. Bekannte Vorgänge stehen mit ihrem Datum in der Lage."
        : "Kein belegter Hauptvorgang verfügbar.",
    recommendation: top ? top.recommendedAction : "",
    whyImportant: top ? top.whyItMatters : "",
    risk: riskTop ? riskTop.riskNote : "",
    chance: chanceTop ? chanceTop.opportunityNote : "",
    generatedAt,
    engine: "v3",
    source: "deterministic"
  };
}

function buildPersonMentions(kos, sourcesByVorgang = {}) {
  const { artikelUrl } = require("./lage-quellenbeleg");
  const norm = s => s.normalize("NFC").toLocaleLowerCase("de").replace(/\s+/gu, " ").trim();
  const seen = new Map();
  for (const ko of kos) {
    // Ein Analysefeld ist kein Namensbeleg. Nur die bereits geladenen Texte
    // desselben Vorgangs zaehlen; weder KO-Text noch URL/Herausgeber ersetzen sie.
    const docs = sourcesByVorgang[ko.vorgang_id];
    const texte = (Array.isArray(docs) ? docs : [])
      .filter(d => d && artikelUrl(d.url || d.canonical_url))
      .flatMap(d => [d.title, d.summary]).filter(t => typeof t === "string").map(norm);
    for (const name of [].concat(ko.mentioned_mps || [], ko.mentioned_people || [])) {
      if (typeof name !== "string") continue;
      // Rollen/Parteien in Klammern werden nicht als Personenname vererbt.
      // Fehlende Vornamen werden weder ergaenzt noch auf Nachnamen reduziert.
      const label = name.replace(/\s*\([^()]*\)\s*$/u, "").replace(/\s+/gu, " ").trim();
      const key = norm(label);
      if (!key) continue;
      const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const muster = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${escaped}(?![\\p{L}\\p{M}\\p{N}_])`, "u");
      if (!texte.some(t => muster.test(t))) continue;
      if (!seen.has(key)) seen.set(key, { name: label, vorgaenge: new Set() });
      seen.get(key).vorgaenge.add(ko.vorgang_id);
    }
  }
  return [...seen.values()].map(r => ({ name: r.name, mentions: r.vorgaenge.size }))
    .sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name))
    .slice(0, 20);
}

// =============================================================================
// CurrentHelmutState — deterministischer Adapter fuer den Helmut-Stabschefstand.
// =============================================================================
// Formt aus BESTEHENDEN V3-Daten (verstandene knowledge_objects + deterministische
// decisions + echte Quellen) EINEN Tages-Zustand fuer den Helmut-Tab. Rein
// deterministisch: KEINE KI, KEIN Netzwerk, KEINE Client-Logik, KEINE neuen LLM-Calls.
//
// Grundregeln (wie das uebrige V3-Fundament):
//   - Nichts erfinden. Fehlt ein Wert -> "" / null / "unknown" / [] (ehrlich leer).
//   - Keine Demo-Texte, keine politischen Fallbacks, keine hartkodierte Partei,
//     keine personenspezifische Logik. contextChips/riskSummary etc. stammen NUR aus KO-/Decision-Daten.
//   - KEINE Kostenwerte: dieser Adapter liest ausschliesslich ko/decision/source —
//     das interne llm_usage/costEstimate wird nie beruehrt und kann nicht durchsickern.

const CONTEXT_CHIP_CAP = 4;   // wenige, praegnante Kontext-Chips (keine Schlagwortwolke)
const HELMUT_RELATED_CAP = 2; // Zusammen mit dem Hauptvorgang hoechstens drei Tagesprioritaeten.

// Ranking-Gewichte fuer die Auswahl des primaeren Vorgangs (nur vorhandene V3-Signale).
const DECISION_RANK = { "Sofort reagieren": 2, "Beobachten": 1, "Ignorieren": 0 };
const QUALITY_RANK = { valid: 4, partial: 3, stale: 2, empty: 1, error: 0 };

// Kontext-Chips aus KO-Strukturdaten (ausschuesse -> policy_field -> parteien -> tags).
// Alles oeffentliche Vorgangs-Labels aus DEM KO (kein hartkodierter Wert), dedupliziert,
// klein gehalten. Keine Chips ableitbar -> [].
function buildContextChips(ko = {}) {
  const chips = [];
  const push = (v) => {
    const s = cleanStr(v);
    if (s && !chips.some((c) => c.toLowerCase() === s.toLowerCase())) chips.push(s);
  };
  for (const field of ["ausschuesse", "policy_field", "parteien", "tags"]) {
    for (const v of (Array.isArray(ko[field]) ? ko[field] : [])) push(v);
  }
  return chips.slice(0, CONTEXT_CHIP_CAP);
}

// Echte Quellen-IDs eines Vorgangs (aus den geladenen raw_documents). Nie geraten.
function helmutSourceIds(docs) {
  return (Array.isArray(docs) ? docs : []).map((d) => cleanStr(d && d.id)).filter(Boolean);
}

// sourceCount = die STORED Clustergroesse (source_document_count, echt), sonst die
// Anzahl echter Quellen-IDs. Kein Ratewert.
function helmutSourceCount(ko = {}, sourceIds = []) {
  const stored = Number(ko.source_document_count);
  if (Number.isFinite(stored) && stored > 0) return stored;
  return sourceIds.length;
}

// Nur bei tatsaechlich zusammengefuehrten Varianten ersetzt die bereinigte
// Quellenmenge die alten Dokumentzeiten. null heisst hier ausdruecklich:
// kein eindeutiger Publikationszeitpunkt belegt, kein Fallback auf Analysezeit.
// undefined erhaelt das Verhalten aller nicht betroffenen Vorgaenge.
function artikelMeldungAt(ko, docs) {
  const sources = buildSources(ko, docs);
  // Ein gültiger Artikelstand belegt einen Quelltag, keine KO-Schreibzeit.
  // Auch ohne Varianten darf er nicht über den Alt-Fallback „heute“ werden.
  let staende;
  try { staende = (Array.isArray(docs) ? docs : []).map(d => require("./artikelstand").leseStand(d)); }
  catch { return null; } // Kaputte Standmetadaten erlauben keinen Zeitfallback.
  const hatArtikelstand = staende.some(Boolean);
  if (!sources.some(s => s.variants) && !hatArtikelstand) return undefined;
  const dated = sources.filter(s => Number.isFinite(Date.parse(s.publishedAt || "")));
  if (dated.length) return dated.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0].publishedAt;
  return null;
}

// "Letzte Aktualisierung" aus ECHTEN Zeitstempeln: juengster von ko.updated_at und
// den published_at der Quellen. Kein Zeitstempel vorhanden -> null (nicht "jetzt").
function helmutLastUpdated(ko = {}, docs = []) {
  // Das Feld ist auch Anzeigeersatz fuer meldungAt. Ein Quellenkonflikt darf
  // daher weder ueber KO-Schreibzeit noch ueber Variantenzeiten frisch wirken.
  if (artikelMeldungAt(ko, docs) === null) return null;
  const candidates = [];
  if (ko.updated_at) candidates.push(ko.updated_at);
  if (ko.created_at) candidates.push(ko.created_at);
  for (const d of (Array.isArray(docs) ? docs : [])) {
    const zeit = quellenAuszug.publikationszeit(d);
    if (zeit) candidates.push(zeit);
  }
  const times = candidates.map((t) => ({ t, ms: Date.parse(t) })).filter((x) => Number.isFinite(x.ms));
  if (!times.length) return null;
  return times.sort((a, b) => b.ms - a.ms)[0].t;
}

// BELEGTER MELDUNGSZEITPUNKT (Audit 2026-08-10, Befund F2).
// `helmutLastUpdated` ist ein MAXIMUM ueber `ko.updated_at` — und das ist Helmuts
// EIGENER Schreibzeitpunkt, nicht der Zeitpunkt einer Entwicklung. Jede Reklassifizierung,
// jeder Backfill (presentation-/staff-backfill) und jedes erneute Speichern hebt ihn auf
// „heute". Wird die Frischeklasse daran gemessen, rutscht ein wochenalter Vorgang unter
// „Neu seit dem letzten Briefing" und traegt dort sogar das Label „Heute" — also genau
// die alte Lage im Gewand der heutigen. Deshalb gibt es hier einen ZWEITEN, ehrlichen
// Zeitstempel: den juengsten BELEGTEN Veroeffentlichungszeitpunkt der Quelldokumente,
// hilfsweise die Ersterfassung des Vorgangs (`created_at`, aendert sich nie nachtraeglich).
// NIEMALS `updated_at`, wenn ein Meldungsdatum belegt ist. Frischeauswahl,
// Status und Anzeige folgen diesem Datum; `lastUpdated` bleibt als Metadatum erhalten.
function helmutMeldungAt(ko = {}, docs = []) {
  const articleDate = artikelMeldungAt(ko, docs);
  if (articleDate !== undefined) return articleDate;
  const belegt = [];
  for (const d of (Array.isArray(docs) ? docs : [])) {
    const zeit = quellenAuszug.publikationsanzeige(d);
    if (zeit) belegt.push(zeit);
  }
  const times = belegt.map((t) => ({ t, ms: Date.parse(t) })).filter((x) => Number.isFinite(x.ms));
  if (times.length) return times.sort((a, b) => b.ms - a.ms)[0].t;
  return (ko && ko.created_at) || null;
}

// Jüngster Tag, an dem eine Vorlage an einen Ausschuss dieses Mandats überwiesen wurde.
function ueberwiesenAm(docs, profile, now) {
  const DIP = require("./dip-quellfelder");
  return (Array.isArray(docs) ? docs : []).filter(d => d?.source_id === "dip" || d?.sourceId === "dip")
    .map(d => DIP.eigeneUeberweisung(d, profile, now)?.datum).filter(Boolean).sort().pop() || null;
}

// QUELLENPFLICHT (P0-Schliessungssprint 2026-08-22): ein Vorgang traegt den sichtbaren
// Stabschefstand (Briefing-Tab) nur mit mindestens EINER echten oeffnenden https-Quelle
// (radarState.oeffnendeArtikelUrl: https, keine Herausgeber-Startseite, kein Google-
// Proxy). Ein blosser Zaehlerwert (source_document_count) genuegt NICHT — gleiche Regel
// wie in der Lage. Ohne oeffnende Quelle: ehrlicher Leerzustand statt Inhaltskarte.
function oeffnendeHelmutQuelle(ko = {}, docs = []) {
  for (const s of buildSources(ko, docs)) {
    const url = radarState.oeffnendeArtikelUrl(s.url);
    if (url) return { url, name: s.name || "", ...(s.sourceNotice ? { sourceNotice: s.sourceNotice } : {}),
      ...(s.dipDokumentbeleg ? { dipDokumentbeleg: s.dipDokumentbeleg } : {}),
      ...(s.dipBeratungsstaende ? { dipBeratungsstaende: s.dipBeratungsstaende, dipDokumentUrl: s.dipDokumentUrl } : {}),
      ...(s.parlamentsBelege ? { parlamentsBelege:s.parlamentsBelege,parlamentsDokumentUrl:s.parlamentsDokumentUrl } : {}) };
  }
  return null;
}

// Ein Vorgangs-Item fuer den Helmut-Stand (primaryItem / items[]). withWhy fuellt
// zusaetzlich whyRelevant (nur fuer die "weiteren" Vorgaenge). Alles aus dem KO.
function toHelmutVorgangItem(ko = {}, docs = [], now = new Date(), opts = {}) {
  const sourceIds = helmutSourceIds(docs);
  const sources = buildSources(ko, docs);
  const primarySource = sources[0] || null;
  const ueberwiesen = ueberwiesenAm(docs, opts.profile, now);
  // Quellenpflicht: oeffnende Primaerquelle als Anzeige-Link des Briefing-Tabs.
  // Leer nur bei Altbestand — der Stand-Adapter laesst Vorgaenge ohne oeffnende
  // Quelle gar nicht mehr in den Stand (Kandidaten-Gate in buildCurrentHelmutState).
  const quelle = oeffnendeHelmutQuelle(ko, require("./briefing-sachbelege").primaerbeleg(docs, ko.sachbeleg, d => d.url || d.canonical_url));
  const item = {
    id: ko.vorgang_id || null,
    title: koTitle(ko, primarySource, now, sources),
    displayTitle: anzeigeTitel(ko, primarySource, now, sources),
    ...(ko.sachbeleg?.verfahrenshinweis ? { verfahrenshinweis: ko.sachbeleg.verfahrenshinweis } : {}),
    urgency: cleanStr(ko.zeitdruck) || "unknown",
    contextChips: buildContextChips(ko),
    sourceIds,
    sourceCount: sources.some(s => s.variants) ? sources.length : helmutSourceCount(ko, sourceIds),
    sourceUrl: quelle ? quelle.url : "",
    sourceName: quelle ? quelle.name : "",
    ...(quelle?.dipDokumentbeleg ? { dipDokumentbeleg: quelle.dipDokumentbeleg } : {}),
    ...(quelle?.sourceNotice ? { sourceNotice: quelle.sourceNotice } : {}),
    ...(quelle?.dipBeratungsstaende ? { dipBeratungsstaende: quelle.dipBeratungsstaende, dipDokumentUrl: quelle.dipDokumentUrl } : {}),
    ...(quelle?.parlamentsBelege ? { parlamentsBelege:quelle.parlamentsBelege,parlamentsDokumentUrl:quelle.parlamentsDokumentUrl } : {}),
    lastUpdated: helmutLastUpdated(ko, docs),
    // Belegter Meldungszeitpunkt (siehe helmutMeldungAt) — Grundlage der Frischeklasse.
    meldungAt: helmutMeldungAt(ko, docs),
    ...(ueberwiesen ? { ueberwiesenAm: ueberwiesen } : {}),
    qualityStatus: deriveHelmutQualityStatus(ko, now)
  };
  if (opts.withWhy) item.whyRelevant = koWhy(ko);
  const termin = opts.originalbelege ? require("./briefing-amtlicher-termin").naechsterTermin(opts.vorgangsquellen || docs, opts.profile, now) : null;
  if (termin) item.naechsterTermin = termin;
  return item;
}

// Deterministische Rangordnung: Entscheidung > Score > Qualitaet > Aktualitaet >
// stabiler vorgang_id-Tiebreak. Nutzt ausschliesslich vorhandene V3-Signale.
function helmutCompare(a, b) {
  const anlass = anlassRang(a.tagesAnlass) - anlassRang(b.tagesAnlass);
  if (anlass) return anlass;
  if (Number.isInteger(a.d.redaktionellerRang) && Number.isInteger(b.d.redaktionellerRang))
    return a.d.redaktionellerRang - b.d.redaktionellerRang;
  const dr = (DECISION_RANK[b.d.decision] || 0) - (DECISION_RANK[a.d.decision] || 0);
  if (dr) return dr;
  const sc = (Number(b.d.score) || 0) - (Number(a.d.score) || 0);
  if (sc) return sc;
  const qr = (QUALITY_RANK[b.quality] || 0) - (QUALITY_RANK[a.quality] || 0);
  if (qr) return qr;
  const at = Date.parse((a.ko.updated_at || a.ko.created_at) || "") || 0;
  const bt = Date.parse((b.ko.updated_at || b.ko.created_at) || "") || 0;
  if (bt !== at) return bt - at;
  return String(a.ko.vorgang_id || "").localeCompare(String(b.ko.vorgang_id || ""));
}

function anlassRang(anlass) {
  return ({ "heutige-frist": 0, "bevorstehender-schritt": 1, "kommende-frist": 2,
    "angekuendigter-schritt": 3 })[anlass?.art] ?? 4;
}

function vergleichBelegterAnlass(a, b, now) {
  if (a?.termin && b?.termin && a.termin !== b.termin) return a.termin.localeCompare(b.termin);
  const art = anlassRang(a) - anlassRang(b);
  if (art) return art;
  if (["heutige-frist", "kommende-frist"].includes(a?.art)) {
    const schlusszeit = anlass => anlass.beleg.terminOriginal
      ? Date.parse(anlass.beleg.terminOriginal.zeitpunkt) || Infinity
      : require("./briefing-fristbeleg").schlussfrist([
      { published_at: anlass.beleg.publishedAt, summary: anlass.beleg.text }
    ], now, anlass.termin)?.ms ?? Infinity;
    const zeitA = schlusszeit(a), zeitB = schlusszeit(b);
    if (zeitA !== zeitB) return zeitA < zeitB ? -1 : 1;
  }
  const direkt = anlass => anlass?.profilbezug?.belege.some(beleg =>
    ["persoenlich", "aufgabe", "haupt", "stellvertretung"].includes(beleg.art));
  return Number(Boolean(direkt(b))) - Number(Boolean(direkt(a)));
}

function tagesVergleich(a, b, profile, now) {
  return vergleichBelegterAnlass(a.tagesAnlass, b.tagesAnlass, now)
    || (scoring.scoringActive()
    ? scoring.actionability(b.ko, profile).score - scoring.actionability(a.ko, profile).score : 0)
    || helmutCompare(a, b);
}

// Fresh-aware Primary-Auswahl (rein deterministisch, KEINE KI, KEIN erfundener Inhalt,
// KEIN Score-Boost). Behebt die "Score-Stickiness": ein alter High-Score-Vorgang bleibt
// sonst dauerhaft Primary, obwohl heute frische relevante Vorgaenge existieren.
//
// Regeln (bewusst konservativ):
//   1. Ist der Top-Kandidat FRISCH (angezeigtes Datum = heute, Europe/Berlin) ODER seine
//      Frische unbestimmbar -> alles bleibt wie bisher (kein Eingriff).
//   2. Ist der Top-Kandidat NACHWEISLICH STALE (bekanntes Datum != heute) -> suche den
//      besten FRISCHEN, relevanten, renderbaren Kandidaten aus der BEREITS sortierten
//      Liste (erster Treffer = staerkster, da helmutCompare-Ordnung). "relevant/renderbar"
//      = decision != 'Ignorieren' UND Qualitaet valid|partial (also NICHT empty/error/
//      pending -> kein leerer/erfundener Ersatz).
//   3. Kein passender frischer Kandidat -> Top bleibt Primary (Status darf ehrlich
//      "Nicht aktuell" bleiben).
// Rueckgabe: { primary, displaced } — displaced = der verdraengte alte Top (oder null),
// damit der Aufrufer ihn vorne in die "weiteren Vorgaenge" setzen kann (nicht verlieren).
// Die Stale-Definition ist IDENTISCH zum Tages-Frische-Guard (dateKeyInTimezone), damit
// Auswahl und Status konsistent sind.
function selectFreshAwarePrimary(candidates = [], now = new Date()) {
  const top = Array.isArray(candidates) ? candidates[0] : null;
  if (!top) return { primary: null, displaced: null };
  // Ein belegter heutiger Termin verliert seine Tagesprioritaet nicht allein,
  // weil der zugehoerige Artikel vor mehreren Tagen publiziert wurde.
  // Eine undatierte Ankuendigung bleibt dagegen nur ohne frischen zulaessigen
  // Ersatz Hauptvorgang; ihr Pruefauftrag geht unter weiteren Vorgaengen nicht verloren.
  if (top.tagesAnlass?.art === "heutige-frist" ||
    (top.tagesAnlass?.recommendation && top.tagesAnlass.art !== "angekuendigter-schritt")) return { primary: top, displaced: null };
  const todayKey = dateKeyInTimezone(now, DEFAULT_TIMEZONE);
  const dayKeyOf = (c) => dateKeyInTimezone(helmutMeldungAt(c.ko, c.docs) || helmutLastUpdated(c.ko, c.docs), DEFAULT_TIMEZONE);
  const topKey = dayKeyOf(top);
  // Nur eingreifen, wenn der Top-Vorgang NACHWEISLICH stale ist (bekanntes Datum != heute).
  const topStale = Boolean(todayKey && topKey && topKey !== todayKey);
  if (!topStale) return { primary: top, displaced: null };
  const isFreshRelevant = (c) => {
    if (c === top) return false;
    if (c.d.decision === "Ignorieren") return false;         // nicht sichtbar relevant
    if (c.quality !== "valid" && c.quality !== "partial") return false; // kein leerer/pending Ersatz
    const key = dayKeyOf(c);
    return Boolean(key && todayKey && key === todayKey);      // heutiger Datenstand
  };
  const fresh = candidates.find(isFreshRelevant);
  return fresh ? { primary: fresh, displaced: top } : { primary: top, displaced: null };
}

// Fresh-aware Kandidaten-Vervollstaendigung (rein deterministisch, KEINE KI, KEIN
// erfundener Inhalt). Behebt die eigentliche Ursache hinter der Score-Stickiness:
//
// Der Read-Pfad bewertet nur die TOP-N verstandenen Vorgaenge (decideForUser ->
// matchProfileToKnowledgeObjects rankt nach PROFIL-AEHNLICHKEIT und kappt auf `limit`,
// z. B. 50). Ein FRISCHER, hoch relevanter Vorgang von HEUTE kann so unter dem Cut
// liegen — nicht wegen mangelnder Relevanz, sondern weil viele etablierte Vorgaenge
// eine hoehere Aehnlichkeit haben. Dann sieht selectFreshAwarePrimary den frischen
// Kandidaten NIE und der stale Dauervorgang bleibt Primary.
//
// Diese Funktion reicht die WENIGEN fehlenden FRISCHEN (heutiger Berliner Kalendertag)
// verstandenen Vorgaenge zusaetzlich als Kandidaten nach — ueber den uebergebenen
// `decide`-Callback bewertet (dieselbe deterministische Engine, 0 KI). Dedupliziert
// gegen die bereits bewerteten. Es wird NICHTS erfunden und NICHTS bevorzugt: ein
// frischer Vorgang, der auch nachbewertet 'Ignorieren'/leer bleibt, wird von
// selectFreshAwarePrimary weiterhin NICHT gewaehlt (kein irrelevanter Primary).
//
// Frische = dateKeyInTimezone(updated_at||created_at) == heute (identische Definition
// wie der Tages-Frische-Guard). Ist "heute" unbestimmbar (defekte Date/Zone) -> KEINE
// Augmentierung (ehrlich: keine Frische behaupten).
function augmentFreshCandidates(understood = [], decisions = [], decide = null, now = new Date()) {
  const base = Array.isArray(decisions) ? decisions : [];
  if (typeof decide !== "function" || !Array.isArray(understood) || !understood.length) return base;
  const todayKey = dateKeyInTimezone(now, DEFAULT_TIMEZONE);
  if (!todayKey) return base; // keine Frische-Aussage moeglich -> nichts nachreichen
  const decidedIds = new Set(base.map((d) => d && d.knowledge_object_id).filter(Boolean));
  const freshMissing = understood.filter((k) =>
    k && k.id && !decidedIds.has(k.id) &&
    dateKeyInTimezone(k.updated_at || k.created_at, DEFAULT_TIMEZONE) === todayKey
  );
  if (!freshMissing.length) return base;
  const extra = (decide(freshMissing) || [])
    .filter((d) => d && d.knowledge_object_id && !decidedIds.has(d.knowledge_object_id));
  return extra.length ? base.concat(extra) : base;
}

// Read-only Auswahl-Diagnose fuer /api/app/start?debugPrimary=1 (KEINE KI, KEINE
// Secrets, KEINE Dokumenttexte, KEINE Kostenwerte, KEINE privaten PII). Erklaert aus
// dem ECHTEN Read-Pfad, warum ein bestimmter Vorgang Primary wurde und was mit den
// frischen Vorgaengen von heute passiert ist (geladen -> understood -> vor/nach Augment
// -> eligible?). Rein technische Auswahl-Felder (vorgang_id, oeffentlicher Titel, Datum,
// decision/score, freshness/renderable/reason) — nichts, was der Abgeordnete nicht ohnehin
// sieht. Deterministisch, spiegelt exakt selectFreshAwarePrimary/deriveHelmutQualityStatus.
function buildPrimarySelectionDebug({ knowledgeObjectsLoaded = null, understood = [], decisionsBefore = [], decisionsAfter = [], kosById = {}, sourcesByVorgang = {}, now = new Date(), state = null, frischeFenster = null, profile = {} } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const todayKey = dateKeyInTimezone(nowDate, DEFAULT_TIMEZONE);
  const getKo = (id) => (kosById instanceof Map ? kosById.get(id) : kosById[id]);
  const docsOf = (ko) => (ko && sourcesByVorgang && sourcesByVorgang[ko.vorgang_id]) || [];
  const beforeIds = new Set((Array.isArray(decisionsBefore) ? decisionsBefore : []).map((d) => d && d.knowledge_object_id).filter(Boolean));
  const afterIds = new Set((Array.isArray(decisionsAfter) ? decisionsAfter : []).map((d) => d && d.knowledge_object_id).filter(Boolean));
  const decByKoId = new Map((Array.isArray(decisionsAfter) ? decisionsAfter : []).filter((d) => d && d.knowledge_object_id).map((d) => [d.knowledge_object_id, d]));

  // Frische EXAKT wie selectFreshAwarePrimary (juengster echter Zeitstempel == heute).
  const freshOf = (ko) => {
    const key = dateKeyInTimezone(helmutMeldungAt(ko, docsOf(ko)) || helmutLastUpdated(ko, docsOf(ko)), DEFAULT_TIMEZONE);
    return Boolean(key && todayKey && key === todayKey);
  };

  // Kandidatenliste + gewaehlter Primary rekonstruieren (identisch zu buildCurrentHelmutState).
  const candidatesAfter = (Array.isArray(decisionsAfter) ? decisionsAfter : [])
    .map((d) => { const ko = getKo(d.knowledge_object_id); return ko ? { d, ko, docs: docsOf(ko),
      tagesAnlass: require("./briefing-bereichsvertrag").tagesAnlass(docsOf(ko), nowDate, frischeFenster, ko, profile),
      quality: deriveHelmutQualityStatus(ko, nowDate) } : null; })
    .map(c => c?.tagesAnlass?.recommendation ? { ...c, quality: "partial" } : c)
    .filter(c => c && (c.d.decision !== "Ignorieren" || (c.tagesAnlass?.recommendation && !Number.isInteger(c.d.redaktionellerRang))) && oeffnendeHelmutQuelle(c.ko, c.docs) && require("./briefing-bereichsvertrag").istTagesauftrag(c.tagesAnlass))
    .sort((a, b) => tagesVergleich(a, b, profile, nowDate));
  const { primary, displaced } = selectFreshAwarePrimary(candidatesAfter, nowDate);
  const top = candidatesAfter[0] || null;

  const annotate = (ko) => {
    const quality = deriveHelmutQualityStatus(ko, nowDate);
    const anlass = require("./briefing-bereichsvertrag").tagesAnlass(docsOf(ko), nowDate, frischeFenster, ko, profile);
    const renderable = Boolean(anlass?.recommendation) || quality === "valid" || quality === "partial";
    const fresh = freshOf(ko);
    const dec = decByKoId.get(ko.id) || null;
    const decision = dec ? dec.decision : null;
    const inAfter = afterIds.has(ko.id);
    let eligible = false, reason = null;
    if (!inAfter) reason = "nicht in Kandidatenliste nach Quellen- und Sicherheitsprüfung";
    else if (!dec) reason = "keine Decision vorhanden";
    else if (!oeffnendeHelmutQuelle(ko, docsOf(ko))) reason = "keine öffnende Originalquelle";
    else if (decision === "Ignorieren" && Number.isInteger(dec.redaktionellerRang)) reason = "redaktionell ausgeschlossen";
    else if (decision === "Ignorieren" && !anlass?.recommendation) reason = "Decision 'Ignorieren'; kein quellenbestätigter Vorbereitungsanlass";
    else if (!require("./briefing-bereichsvertrag").istTagesauftrag(anlass)) reason = "kein quellen- und mandatsgebundener Handlungsanlass";
    else if (!renderable) reason = `nicht renderbar (quality=${quality}: leer/pending/error)`;
    else eligible = true;
    return {
      vorgang_id: ko.vorgang_id || null,
      title: koTitle(ko),
      created_at: ko.created_at || null,
      updated_at: ko.updated_at || null,
      understanding_status: ko.understanding_status || null,
      status: ko.status || null,
      decision,
      score: dec ? dec.score : null,
      fresh,
      tagesAnlassArt: anlass?.art || null,
      renderable,
      inDecisionsBeforeAugment: beforeIds.has(ko.id),
      inDecisionsAfterAugment: inAfter,
      eligibleForFreshPrimary: eligible,
      reasonIfRejected: eligible ? null : reason
    };
  };

  const freshUnderstood = (Array.isArray(understood) ? understood : []).filter((ko) => ko && ko.id && freshOf(ko));
  const freshAnnotated = freshUnderstood.map(annotate);

  const briefCand = (c) => (c && c.ko) ? {
    vorgang_id: c.ko.vorgang_id || null,
    title: koTitle(c.ko),
    created_at: c.ko.created_at || null,
    updated_at: c.ko.updated_at || null,
    freshness: freshOf(c.ko) ? "fresh" : "stale",
    decision: c.d ? c.d.decision : null,
    score: c.d ? c.d.score : null
  } : null;

  const selectedBecause = !primary ? "kein Kandidat mit belegtem Tagesanlass vorhanden"
    : displaced ? "frischer relevanter Vorgang (Datenstand heute) hat den stale Top-Vorgang verdraengt"
    : "Top-Vorgang nach belegtem Tagesanlass, zeitlichem Handlungsbedarf und Mandatsbezug";

  const selectedPrimary = primary ? { ...briefCand(primary), selectedBecause } : null;

  return {
    currentHelmutStateStatus: state ? state.status : null,
    generatedAt: state ? state.generatedAt : null,
    selectedPrimary,
    previousTopCandidate: displaced ? briefCand(displaced) : null,
    candidateStats: {
      knowledgeObjectsLoaded,
      understoodCount: (Array.isArray(understood) ? understood : []).length,
      decisionCountBeforeAugment: (Array.isArray(decisionsBefore) ? decisionsBefore : []).length,
      decisionCountAfterAugment: (Array.isArray(decisionsAfter) ? decisionsAfter : []).length,
      freshUnderstoodCount: freshUnderstood.length,
      freshDecisionCountBeforeAugment: freshUnderstood.filter((ko) => beforeIds.has(ko.id)).length,
      freshDecisionCountAfterAugment: freshUnderstood.filter((ko) => afterIds.has(ko.id)).length,
      freshEligibleCount: freshAnnotated.filter((a) => a.eligibleForFreshPrimary).length,
      freshRejectedCount: freshAnnotated.filter((a) => !a.eligibleForFreshPrimary).length
    },
    freshCandidates: freshAnnotated.slice(0, 10),
    // Auch ältere relevante Quellen sind diagnostizierbar; Frische ist keine
    // notwendige Bedingung für einen belegten Vorbereitungsanlass.
    candidates: (Array.isArray(understood) ? understood : []).map(annotate)
  };
}

// Interner Qualitaets-Leitzustand -> OEFFENTLICHER Status (Mapping NUR hier, nie im
// Frontend). valid/partial => "fresh" (Inhalt vorhanden), sonst 1:1 ehrlich.
function publicStatusFromQuality(q) {
  if (q === "error") return "error";
  if (q === "empty") return "empty";
  if (q === "stale") return "stale";
  return "fresh"; // valid | partial
}

// Ehrlicher Leerzustand: dieselbe Struktur wie der befuellte State, nur leer/unknown.
// emptyState (Sprint 5, additiv/optional): unterscheidbarer Helmut-Leerzustand mit
// Frische-/Qualitaetssignal (gap | stale | quiet=kein-handlungsbedarf).
function emptyCurrentHelmutState({ generatedAt, briefingType, profileId = null, tenantId = null, versorgung = null } = {}, emptyState = null) {
  const out = {
    tenantId, profileId, generatedAt, briefingType,
    status: "empty",
    headline: "", recommendation: "", urgency: "unknown",
    contextChips: [], whyItMatters: "",
    riskOfNoAction: "", riskSummary: "", riskLevel: "unknown",
    opportunitySummary: "", opportunityLevel: "unknown",
    recommendedCommunication: { communicationLine: "", recommendedChannel: "unknown", recommendedFormat: "unknown", suggestedOutputs: [] },
    actionItems: [],
    primaryVorgangId: null, primaryItem: null,
    relatedVorgangIds: [], items: [],
    sourceIds: [],
    sourcesSummary: { sourceCount: 0, qualityStatus: "empty", lastUpdated: null, sourceIds: [] },
    qualityStatus: "empty", staleState: false, errorState: false
  };
  if (emptyState) out.emptyState = emptyState;
  if (versorgung) out.versorgung = versorgung;
  return out;
}

// Ein gespeichertes Paket hat beim Lesen gesperrte Vorgaenge verloren (quellenrechte-anzeige.js). Kopf, Bereiche und
// Zahlen folgen den verbliebenen Karten, mit denselben Regeln wie beim Bau. Kein neuer Hauptvorgang, kein neuer Text.
function nachBereinigung(briefing, vorher, { kopfWeg = false } = {}) {
  const items = Array.isArray(briefing.items) ? briefing.items : [], stand = vorher.currentHelmutState;
  const leer = () => emptyCurrentHelmutState(stand, { kind: "gap", headline: "Kein belegter Tagesanlass",
    detail: "Im gespeicherten Stand ist kein Tagesanlass belegt." });
  if (stand && (kopfWeg || !briefing.currentHelmutState)) {
    briefing.currentHelmutState = leer();
    briefing.status = contractStatus(briefing.currentHelmutState);
  // „Aktuelle Informationen“ behauptet belegte Karten. Ohne sie gilt der Leerzustand.
  } else if (stand?.emptyState?.kind === "information" && !items.some(i => i.aktuellerInformationsbeleg)) {
    briefing.currentHelmutState.emptyState = leer().emptyState;
  }
  if (!Array.isArray(vorher.items) || items.length === vorher.items.length) return briefing;
  if (!items.length) Object.assign(briefing, { available: false, reason: "keine-vorgaenge" });
  if (vorher.homeSections) briefing.homeSections = buildHomeSections(items.map(i => ({ ...i, matchedFeatures: i.matchedFeatures || [], sources: i.sources || [] })));
  if (vorher.decisionMetrics) briefing.decisionMetrics = buildDecisionMetrics(items, vorher.decisionMetrics.generatedAt);
  if (vorher.helmutAssessment) {
    briefing.helmutAssessment = { ...buildHelmutAssessment(null, items, vorher.helmutAssessment.generatedAt, briefing.themeOfDay || null),
      greeting: vorher.helmutAssessment.greeting };
    briefing.executiveSummary = briefing.helmutAssessment.assessment;
  }
  if (briefing.textbeleg) briefing.textbeleg = { ...briefing.textbeleg, karten: items.length,
    mitText: items.filter(i => require("./briefing-textbeleg").karteHatText(i)).length };
  return briefing;
}

// KO-Werte (fuer die Frische-Bewertung des Leerzustands) aus Map ODER Objekt.
function kosValuesForFreshness(kosById) {
  if (!kosById) return [];
  if (kosById instanceof Map) return [...kosById.values()];
  return Object.values(kosById);
}

// --- Haupt-Adapter: CurrentHelmutState --------------------------------------
// Input = derselbe V3-Kontext wie toBriefingContractV3 (profile, decisions, kosById,
// sourcesByVorgang). Output = EIN CurrentHelmutState-Objekt (siehe Zielstruktur).
// Rein deterministisch, 0 KI, keine Kostenwerte.
// frischeFenster (optional, additiv): der verbindliche Briefingfenster-Anfang aus
// `briefing-frische.js` — „neu seit dem letzten erfolgreichen Morgenbriefing".
// Wird er UEBERGEBEN, ersetzt er den bisherigen reinen Kalendertags-Guard: eine
// Meldung vom spaeten Vorabend ist dann im Morgenbriefing zu Recht frisch, behaelt
// aber ihr TATSAECHLICHES Datum. Fehlt er, bleibt das Verhalten unveraendert
// (Rueckwaertsvertraeglichkeit: Kalendertag Europe/Berlin).
// Nur ein ausdruecklich gelesener technischer Stand darf den Leerzustand
// beeinflussen. Keine offenen Jobs bedeutet keine belegte fachliche Vollabdeckung.
function versorgungsstand(value) {
  if (value == null) return null;
  const erlaubt = ["offen", "unbekannt", "kein-bekannter-rueckstand"];
  const abdeckung = ({ geplant, bestaetigt, geliefert } = {}) => value.version === 1
    && Number.isSafeInteger(geplant) && geplant > 0 && Number.isSafeInteger(bestaetigt)
    && bestaetigt >= 0 && bestaetigt <= geplant
    && (geliefert === undefined || (Number.isSafeInteger(geliefert) && geliefert >= bestaetigt && geliefert <= geplant))
    ? { geplant, bestaetigt, ...(geliefert === undefined ? {} : { geliefert }) } : null;
  const abrufabdeckung = abdeckung(value.abrufabdeckung || undefined);
  const pflichtAbrufabdeckung = abdeckung(value.pflichtAbrufabdeckung || undefined);
  return { version: 1, zustand: value?.version === 1 && erlaubt.includes(value?.zustand)
    ? value.zustand : "unbekannt",
    ...(value.version === 1 && Array.isArray(value.informationsluecken)
      ? { informationsluecken: require("./morgen-abdeckung").luecken(value) } : {}),
    ...(abrufabdeckung ? { abrufabdeckung } : {}),
    ...(pflichtAbrufabdeckung ? { pflichtAbrufabdeckung } : {}),
    ...(value?.version === 1 && value.zustand === "offen" && value.verarbeitungBeendet === true
      ? { verarbeitungBeendet: true } : {}),
    ...(value?.version === 1 && value.zustand === "offen"
      && Number.isSafeInteger(value.artikelLuecken) && value.artikelLuecken > 0
      ? { artikelLuecken: value.artikelLuecken } : {}) };
}

function pruefeGespeichertenHelmutStand(stand, profile, now, terminQuellen = {}) {
  if (!stand?.primaryItem) return { stand, abgewiesen: false };
  const B = require("./briefing-bereichsvertrag");
  const alle = [{ item: stand.primaryItem, anlass: stand.tagesAnlass },
    ...(stand.items || []).map(item => ({ item, anlass: item.tagesAnlass }))];
  const profilePasst = (!stand.profileId || stand.profileId === profile.id)
    && (!stand.tenantId || stand.tenantId === profile.id);
  const geprueft = alle.map((r, index) => ({ ...r, index,
    anlass: profilePasst ? B.gespeicherterTagesauftrag(r.item, r.anlass, profile, now, terminQuellen[r.item?.id]) : null }));
  const jetzt = new Date(now);
  const gueltig = geprueft.filter(r => r.anlass)
    .sort((a, b) => vergleichBelegterAnlass(a.anlass, b.anlass, jetzt) || a.index - b.index);
  const abgewiesen = geprueft.some(r => !r.anlass);
  if (!gueltig.length) return { abgewiesen: true, stand: emptyCurrentHelmutState(stand, {
    kind: stand.versorgung?.zustand === "kein-bekannter-rueckstand" ? "quiet" : "gap",
    headline: "Keine belegte Tagespriorität",
    detail: "Ein persönlicher Handlungsanlass mit tragendem Originalbeleg ist derzeit nicht ausreichend bestätigt. Geprüfte Sachinformationen bleiben in der Lage; offene Quellenlücken bleiben erkennbar."
  }) };
  const primary = gueltig[0], item = r => ({ ...r.item, recommendation: r.anlass.recommendation,
    whyRelevant: r.anlass.text, tagesAnlass: r.anlass, urgency: "unknown", qualityStatus: "partial" });
  const ausgewaehlt = gueltig.slice(0, 3), sourceIds = [...new Set(ausgewaehlt.flatMap(r => r.anlass.documentIds))];
  const datenstandTag = dateKeyInTimezone(primary.anlass.beleg.publishedAt, DEFAULT_TIMEZONE);
  const datenstandVonHeute = datenstandTag === dateKeyInTimezone(jetzt, DEFAULT_TIMEZONE);
  const veraltet = !datenstandVonHeute || stand.status !== "fresh" || stand.staleState === true;
  return { abgewiesen, stand: { ...stand,
    ...(primary.index !== 0 ? { status: veraltet ? "stale" : "fresh", staleState: veraltet,
      datenstandVonHeute, datenstandTag, frische: null } : {}),
    headline: primary.item.displayTitle || primary.item.title, primaryVorgangId: primary.item.id,
    primaryItem: item(primary), items: ausgewaehlt.slice(1).map(item),
    contextChips: primary.item.contextChips || [], relatedVorgangIds: ausgewaehlt.slice(1).map(r => r.item.id), sourceIds,
    sourcesSummary: { sourceCount: primary.anlass.documentIds.length, qualityStatus: "partial",
      lastUpdated: primary.item.lastUpdated || null, sourceIds },
    recommendation: primary.anlass.recommendation, whyItMatters: primary.anlass.text,
    tagesAnlass: primary.anlass, urgency: "unknown", qualityStatus: "partial",
    riskOfNoAction: "", riskSummary: "", riskLevel: "unknown", opportunitySummary: "", opportunityLevel: "unknown",
    recommendedCommunication: {}, actionItems: [] } };
}

const EINORDNUNG_OFFEN = "Fachliche Einordnung noch offen";
function buildCurrentHelmutState({ profile = {}, decisions = [], kosById = {}, sourcesByVorgang = {}, now = new Date(), tenantId = null, briefingType = "daily", knowledgeObjects = null, frischeFenster = null, versorgung = null, originalbelege = false, belegteInformationen = null } = {}) {
  sourcesByVorgang = require("./parlamentsbelege-produkt").fuerMandat(sourcesByVorgang,profile,now);
  const nowDate = now instanceof Date ? now : new Date(now);
  const generatedAt = nowDate.toISOString();
  // Defensiv normalisieren: ein ungueltiger/roher Slot faellt hier sicher auf 'daily'
  // (nie Crash, keine erfundene Tageszeit). Nur Label/Sprache — keine Datenaenderung.
  const slot = normalizeBriefingType(briefingType);
  const getKo = (id) => (kosById instanceof Map ? kosById.get(id) : kosById[id]);
  const profileId = cleanStr(profile && (profile.id || profile.userId || profile.politicianId)) || null;
  const tid = cleanStr(tenantId || (profile && (profile.tenantId || profile.tenant_id || profile.mandateId))) || null;
  const versorgungGeprueft = versorgungsstand(versorgung);
  const unterversorgt = versorgungGeprueft && versorgungGeprueft.zustand !== "kein-bekannter-rueckstand";
  const meta = { generatedAt, briefingType: slot, profileId, tenantId: tid, versorgung: versorgungGeprueft };

  // Kandidaten = Entscheidungen mit vorhandenem KO, deterministisch nach Helmut-Rang.
  // QUELLENPFLICHT: nur Vorgaenge mit mindestens einer oeffnenden https-Quelle tragen
  // den sichtbaren Stand (auch die per augmentFreshCandidates nachgereichten) — ein
  // blosser source_document_count ohne oeffnende Quelle genuegt nicht mehr.
  let ignoredWithSource = false;
  let ohneAuftragMitBezug = false;
  let fachinfoOffen = false;
  const candidates = (Array.isArray(decisions) ? decisions : [])
    .map((d) => {
      const ko = d && getKo(d.knowledge_object_id);
      if (!ko) return null;
      const docs = (sourcesByVorgang && sourcesByVorgang[ko.vorgang_id]) || [];
      if (!oeffnendeHelmutQuelle(ko, docs)) return null;
      const tagesAnlass = require("./briefing-bereichsvertrag").tagesAnlass(docs, nowDate, frischeFenster, ko, profile);
      // Ein quellenbestaetigter persoenlicher Verfahrensbezug ist eine eigene
      // Auswahlgrundlage, kein erhoehter Score und keine erfundene Dringlichkeit.
      if (d.decision === "Ignorieren" && (!tagesAnlass?.recommendation || Number.isInteger(d.redaktionellerRang))) { ignoredWithSource = true; return null; }
      if (!require("./briefing-bereichsvertrag").istTagesauftrag(tagesAnlass)) {
        ohneAuftragMitBezug = true;
        fachinfoOffen ||= tagesAnlass?.art === "neue-quelle" && !tagesAnlass.nurErfasst;
        return null;
      }
      return { d, ko, docs, tagesAnlass,
        quality: tagesAnlass.recommendation ? "partial" : deriveHelmutQualityStatus(ko, nowDate) };
    })
    .filter(Boolean)
    .sort((a, b) => tagesVergleich(a, b, profile, nowDate));

  // Auch die optionale Handlungsfaehigkeitswertung bleibt innerhalb derselben
  // belegten Anlassklasse. Auswahl und Diagnose verwenden tagesVergleich.

  if (!candidates.length) {
    const fachKos = [...kosValuesForFreshness(kosById),
      ...(Array.isArray(knowledgeObjects) ? knowledgeObjects : [])];
    const fachVorgaenge = fachKos.map(ko => ({ ko,
      docs: (sourcesByVorgang && sourcesByVorgang[ko?.vorgang_id]) || [] }))
      .filter(({ ko, docs }) => ko && !belegteInformationen?.has(ko.id) && oeffnendeHelmutQuelle(ko, docs));
    // Reihenfolge (Befund 04.12.2026): Ein bereits belegter Versorgungsengpass
    // ist der naehere, wahrere Grund. Die allgemeine Fachstatuspruefung darf ihn
    // nicht mit "Fachliche Einordnung offen" ueberdecken — sonst wirkt ein
    // einzelner unklassifizierter Vorgang wie eine offene Gesamtauswertung,
    // obwohl 45 Karten bewertet vorliegen. Nur ohne bekannten Rueckstand
    // entscheidet die fachliche Einordnung.
    // Alle Bereiche geprueft, nur einzelne Artikel ohne Ergebnis: genau das benennen.
    if (unterversorgt && versorgungGeprueft.informationsluecken?.length === 0 && versorgungGeprueft.artikelLuecken) {
      const n = versorgungGeprueft.artikelLuecken;
      return emptyCurrentHelmutState(meta, { kind: "gap", headline: "Kein belegter Tagesanlass",
        detail: `Die mandatsrelevanten Informationsbereiche wurden geprüft. ${n === 1
          ? "1 Artikel aus den Pflichtquellen konnte" : `${n} Artikel aus den Pflichtquellen konnten`} nicht ausgewertet werden.` });
    }
    if (unterversorgt && Array.isArray(versorgungGeprueft.informationsluecken)) {
      return emptyCurrentHelmutState(meta, { kind: "gap", headline: "Abdeckung des Morgenbriefings offen",
        detail: "Die Abdeckung der mandatsrelevanten Informationsbereiche konnte nicht vollständig bestätigt werden." });
    }
    if (unterversorgt) {
      // Die neue Meldung gilt NUR bei belegtem Zustand "offen". Bei "unbekannt"
      // waere "kein neuer Tagesanlass" eine unbelegte Aussage.
      const standVorhanden = versorgungGeprueft.zustand === "offen"
        && (fachVorgaenge.length > 0 || ignoredWithSource || ohneAuftragMitBezug);
      return emptyCurrentHelmutState(meta, {
        kind: "gap",
        headline: standVorhanden ? "Kein neuer Tagesanlass — Stand in der Lage"
          : versorgungGeprueft.verarbeitungBeendet
            ? "Quellenlage mit Lücken" : "Quellenlage noch nicht ausreichend ausgewertet",
        detail: standVorhanden
          ? versorgungGeprueft.verarbeitungBeendet
            ? "Belegte Vorgänge liegen vor; ein neuer Tagesanlass ist daraus nicht belegt. Einzelne Quellen, Artikel oder Verarbeitungsschritte konnten nicht ausgewertet werden. Der Stand bleibt einsehbar; daraus folgt keine Entwarnung."
            : "Belegte Vorgänge liegen vor; ein neuer Tagesanlass ist daraus nicht belegt. Die Quellenlage ist noch nicht vollständig. Der Stand bleibt einsehbar; daraus folgt keine Entwarnung."
          : versorgungGeprueft.verarbeitungBeendet
            ? "Der Verarbeitungslauf ist beendet. Einzelne Quellen oder Artikel konnten nicht ausgewertet werden. Ein ruhiger Nachrichtentag ist damit nicht belegt."
            : versorgungGeprueft.zustand === "offen"
              ? "Die Quellenverarbeitung ist noch nicht abgeschlossen. Ein ruhiger Nachrichtentag ist damit nicht belegt."
              : "Der Stand der Quellenverarbeitung ist derzeit nicht bestätigt. Ein ruhiger Nachrichtentag ist damit nicht belegt."
      });
    }
    if (fachinfoOffen || require("./fachliche-einordnung").aktuellerFachstandOffen({
      vorgaenge: fachVorgaenge, decisions: Array.isArray(decisions) ? decisions : [],
      profilId: profileId, jetzt: nowDate, fenster: frischeFenster, profile
    })) return emptyCurrentHelmutState(meta, {
      kind: "gap", headline: EINORDNUNG_OFFEN,
      detail: "Für Quellen im aktuellen Briefingfenster ist die fachliche Zuordnung noch nicht bestätigt. Daraus lässt sich keine geprüfte Ruhelage ableiten."
    });
    if (ignoredWithSource || ohneAuftragMitBezug) {
      if (versorgungGeprueft?.zustand !== "kein-bekannter-rueckstand") return emptyCurrentHelmutState(meta, {
        kind: "gap", headline: "Quellenversorgung nicht bestätigt", detail: "Ein ruhiger Nachrichtentag ist erst bei bestätigter Quellenversorgung belegt."
      });
      return emptyCurrentHelmutState(meta, { kind: "quiet", headline: "Kein belegter Tagesanlass für ein Briefing",
        detail: "Die vorhandenen Vorgänge belegen derzeit keine neue Tagespriorität. Sachstand und Einordnung bleiben in der Lage; daraus folgt keine Entwarnung." });
    }
    // Unterscheidbarer Helmut-Leerzustand: Frische aus ALLEN verstandenen KOs (nicht nur
    // den profilgematchten Entscheidungen) -> gap (keine Daten) / stale (alt) / quiet
    // (frisch, aber kein Handlungsansatz fuers Mandat). Im Read-Pfad 'keine-treffer' ist
    // kosById bewusst leer, die breite Menge kommt als knowledgeObjects (wie beim Radar) --
    // sonst meldete Helmut faelschlich 'gap', obwohl frische Vorgaenge ohne Mandatsbezug vorliegen.
    const freshnessKos = (Array.isArray(knowledgeObjects) && knowledgeObjects.length)
      ? knowledgeObjects
      : kosValuesForFreshness(kosById);
    const es = scoring.scoringActive()
      ? scoring.tabEmptyState("helmut", { kos: freshnessKos, hasRankedItems: false, now: nowDate.getTime() })
      : null;
    if (es?.kind === "quiet" && versorgungGeprueft?.zustand !== "kein-bekannter-rueckstand") return emptyCurrentHelmutState(meta, {
      kind: "gap", headline: "Quellenversorgung nicht bestätigt", detail: "Ein ruhiger Nachrichtentag ist erst bei bestätigter Quellenversorgung belegt." });
    if (es?.kind === "quiet") return emptyCurrentHelmutState(meta, { ...es,
      headline: "Kein belegter Tagesanlass für ein Briefing",
      detail: "Die vorhandenen Vorgänge belegen derzeit keine neue Tagespriorität. Sachstand und Einordnung bleiben in der Lage; daraus folgt keine Entwarnung."
    });
    return emptyCurrentHelmutState(meta, es);
  }

  // Fresh-aware Auswahl: ein STALE High-Score-Top wird durch den besten frischen,
  // relevanten Vorgang ersetzt, falls vorhanden (sonst unveraendert). displaced =
  // der verdraengte alte Top -> vorne in die weiteren Vorgaenge, damit er nicht verloren geht.
  const { primary, displaced } = selectFreshAwarePrimary(candidates, nowDate);
  // Weitere relevante Vorgaenge: NICHT-ignorierte, ohne den Primary, wenige (keine
  // Monitoring-Liste). Der verdraengte alte Top steht VORNE (dedupliziert, kein Doppel).
  const seenVorgaenge = new Set([primary.ko.vorgang_id]);
  const seenQuellen = new Set(primary.docs.flatMap(d => [d.id, require("./dedup").canonicalizeUrl(d.url || d.canonical_url), require("./dedup").briefingArticleIdentity(d.url || d.canonical_url)]).filter(Boolean));
  const relatedRest = (displaced ? [displaced, ...candidates.filter(c => c !== displaced)] : candidates).filter((c) => {
    if (c === primary || (c.d.decision === "Ignorieren" && !c.tagesAnlass?.recommendation)) return false;
    const keys = c.docs.flatMap(d => [d.id, require("./dedup").canonicalizeUrl(d.url || d.canonical_url), require("./dedup").briefingArticleIdentity(d.url || d.canonical_url)]).filter(Boolean);
    if (seenVorgaenge.has(c.ko.vorgang_id) || keys.some(k => seenQuellen.has(k))) return false;
    seenVorgaenge.add(c.ko.vorgang_id); keys.forEach(k => seenQuellen.add(k));
    return true;
  });
  const related = relatedRest.slice(0, HELMUT_RELATED_CAP);

  const pKo = primary.ko, pDec = primary.d, pDocs = primary.docs;
  const staff = koStaffFields(pKo, nowDate);                       // strukturierte Stabschef-Werte
  const orientierung = primary.tagesAnlass.recommendation ? primary.tagesAnlass : null;
  const belegt = (ko, docs) => originalbelege ? require("./briefing-sachbelege").vorgang(ko, docs, nowDate) : ko;
  // Die sichtbare Originalquelle muss den gewaehlten Anlass selbst belegen.
  const primaryDocs = orientierung ? pDocs.filter(d => orientierung.documentIds.includes(d.id)) : pDocs;
  const primaryItem = toHelmutVorgangItem(belegt(pKo, primaryDocs), primaryDocs, nowDate,
    { withWhy: false, profile, originalbelege, vorgangsquellen: pDocs });
  if (orientierung) Object.assign(primaryItem, { urgency: "unknown", recommendation: orientierung.recommendation,
    qualityStatus: "partial", sourceCount: orientierung.documentIds.length });
  const items = related.map((c) => {
    const o = c.tagesAnlass.recommendation ? c.tagesAnlass : null;
    const docs = o ? c.docs.filter(d => o.documentIds.includes(d.id)) : c.docs;
    return { ...toHelmutVorgangItem(belegt(c.ko, docs), docs, nowDate, { profile, originalbelege, vorgangsquellen: c.docs }),
      ...(o ? { urgency: "unknown", qualityStatus: "partial", sourceCount: o.documentIds.length, recommendation: o.recommendation } : {}),
      whyRelevant: c.tagesAnlass.text, tagesAnlass: c.tagesAnlass };
  });

  const qualityStatus = unterversorgt && !Array.isArray(versorgungGeprueft.informationsluecken)
    && primary.quality === "valid" ? "partial" : primary.quality;                          // Tages-Leitzustand = wichtigster Vorgang
  const sourceIds = primaryItem.sourceIds;

  // Ehrlicher Tages-Frische-Guard (KEINE KI, KEINE neuen Daten, KEINE Persistenz):
  // Der Slot-NAME kommt weiterhin aus der aktuellen Uhrzeit — der oeffentliche STATUS
  // aber spiegelt die Frische der TATSAECHLICH angezeigten Daten. Ist der im Kopf
  // gezeigte Datenstand NICHT vom heutigen Kalendertag (Europe/Berlin), darf das
  // Badge nicht "Aktuell" (fresh) sein -> vorhandener 'stale'-Status. Nur HERABSTUFEN
  // (fresh -> stale), nie hochstufen; qualityStatus (Feld-Vollstaendigkeit) bleibt
  // unveraendert. displayedTs = exakt der im Header gerenderte Zeitpunkt.
  const baseStatus = publicStatusFromQuality(qualityStatus);
  const displayedTs = primaryItem.meldungAt || primaryItem.lastUpdated || null;
  const todayKey = dateKeyInTimezone(nowDate, DEFAULT_TIMEZONE);
  const dataKey = Number.isFinite(Date.parse(displayedTs || ""))
    ? dateKeyInTimezone(displayedTs, DEFAULT_TIMEZONE) : null;
  // Mit Briefingfenster: frisch = im Fenster seit dem letzten erfolgreichen
  // Morgenbriefing (schliesst den spaeten Vorabend ein). Ohne Fenster: bisheriger
  // Kalendertags-Guard. In BEIDEN Faellen wird nur HERABGESTUFT, nie hochgestuft.
  const fensterStart = frischeFenster && frischeFenster.start ? Date.parse(frischeFenster.start) : NaN;
  const displayedMs = Date.parse(displayedTs);
  const dayStale = Number.isFinite(fensterStart)
    ? Boolean(Number.isFinite(displayedMs) && displayedMs < fensterStart)
    : Boolean(todayKey && dataKey && dataKey !== todayKey);
  // Der Erzeugungszeitpunkt ersetzt keinen fehlenden Datenstand.
  const publicStatus = (baseStatus === "fresh" && (dayStale || !Number.isFinite(displayedMs))) ? "stale" : baseStatus;
  // Meldungsklassen (Vertragspunkte 3 und 4): additiv am Item, ohne jedes Datum
  // zu veraendern und ohne Umsortierung. Ohne Fenster bleibt alles unveraendert.
  const geordnet = frischeFenster && frischeFenster.start
    ? briefingFrische.ordneMeldungen([primaryItem, ...items], frischeFenster, nowDate)
    : null;
  const primaerGeordnet = geordnet ? geordnet.items[0] : primaryItem;
  const itemsGeordnet = geordnet ? geordnet.items.slice(1) : items;
  // OPTISCHE EHRLICHKEIT (Audit 2026-08-10, Befund F3). Der Kopf darf den Namen des
  // heutigen Slots ("Morgenbriefing") nur tragen, wenn der GEZEIGTE Vorgang auch vom
  // heutigen Berliner Kalendertag ist. Mit Briefingfenster kann `publicStatus` zu Recht
  // `fresh` bleiben, obwohl der Vorgang von gestern Abend stammt ("neu seit dem letzten
  // Briefing") — dann wuerde der Kopf ohne diese Angabe "Morgenbriefing · gestern" mischen
  // und wieder wie eine heutige Lage aussehen. Reine ANZEIGE-Angabe, sie stuft nichts um.
  // Grundlage ist der BELEGTE Meldungszeitpunkt, nicht Helmuts Schreibzeitpunkt.
  const belegterStandKey = dataKey;

  return {
    tenantId: tid,
    profileId,
    ...(versorgungGeprueft ? { versorgung: versorgungGeprueft } : {}),
    generatedAt,
    briefingType: slot,
    status: publicStatus,
    headline: primaryItem.displayTitle || primaryItem.title,
    recommendation: orientierung?.recommendation || koAction(pKo),
    urgency: primaryItem.urgency,
    contextChips: primaryItem.contextChips,
    // Keine zweite Sachmeldung oder nur umformulierte Lage-Einordnung.
    // Der Briefinggrund benennt den Auswahl-/Tagesanlass, nicht nochmals Fakten.
    whyItMatters: primary.tagesAnlass.text,
    tagesAnlass: primary.tagesAnlass,
    // Risiko/Chance: Prosa + strukturierte Stufe aus dem KO; riskSummary = das
    // wichtigste Risiko-Label der Entscheidung (kurz), NICHT erfunden.
    riskOfNoAction: orientierung ? "" : staff.riskOfNoAction,
    riskSummary: orientierung ? "" : cleanStr(pDec.risk) || cleanStr((Array.isArray(pKo.risiken) ? pKo.risiken[0] : "")),
    riskLevel: orientierung ? "unknown" : staff.riskLevel,
    opportunitySummary: orientierung ? "" : staff.opportunitySummary,
    opportunityLevel: orientierung ? "unknown" : staff.opportunityLevel,
    recommendedCommunication: orientierung ? {} : staff.recommendedCommunication,
    actionItems: orientierung ? [] : staff.actionItems,
    primaryVorgangId: pKo.vorgang_id || null,
    primaryItem: primaerGeordnet,
    // Anzeige-Wahrheit (F3): Ist der gezeigte Vorgang vom heutigen Berliner Tag?
    datenstandTag: belegterStandKey || null,
    datenstandVonHeute: Boolean(todayKey && belegterStandKey && belegterStandKey === todayKey),
    relatedVorgangIds: items.map((i) => i.id).filter(Boolean),
    items: itemsGeordnet,
    // Additiv: die Einordnung der gezeigten Vorgaenge nach dem Frischevertrag.
    // Null, solange kein Fenster uebergeben wird (unveraendertes Altverhalten).
    frische: geordnet
      ? { fenster: frischeFenster, kennzahlen: geordnet.kennzahlen }
      : null,
    sourceIds,
    sourcesSummary: {
      sourceCount: primaryItem.sourceCount,
      qualityStatus,
      lastUpdated: primaryItem.lastUpdated,
      sourceIds
    },
    qualityStatus,
    // staleState folgt dem oeffentlichen Status (inkl. Tages-Frische-Guard), damit
    // Kopf-Badge und staleState konsistent sind (alte Daten -> stale, auch bei valid).
    staleState: publicStatus === "stale",
    errorState: qualityStatus === "error"
  };
}

// --- Haupteinstieg: V3-Daten -> V2-Vertrag ----------------------------------
// decisions: Zeilen aus decisions.decideForUser / der decisions-Tabelle
//   (jede mit knowledge_object_id, score, decision, priority_type, chance, risk,
//    matched_features). kosById: id -> KO. sourcesByVorgang: vorgang_id -> docs[].
// briefingType (optional): der slot-aware Read-Pfad reicht hier den abgeleiteten/
// override-Slot durch (morning|midday|evening|daily). Fehlt er -> buildCurrentHelmutState
// defaultet rueckwaertsverträglich auf 'daily'. REIN sprachlich/Label — KEINE Datenaenderung,
// KEINE Frische-Aussage, KEIN KI-Call.
function toBriefingContractV3({ profile = {}, decisions = [], kosById = {}, sourcesByVorgang = {}, now = new Date(), reason = null, briefingType, knowledgeObjects = null, frischeFenster = null, versorgung = null, originalbelege = false, nurRadar = false } = {}) {
  sourcesByVorgang = require("./parlamentsbelege-produkt").fuerMandat(sourcesByVorgang,profile,now);
  const sachbelege = require("./briefing-sachbelege");
  const ohneFreigabe = new Set();
  if (originalbelege) sourcesByVorgang = Object.fromEntries(Object.entries(sourcesByVorgang).map(([id, docs]) => {
    const sichtbar = sachbelege.sichtbareQuellen(docs);
    if (docs.length && !sichtbar.length) ohneFreigabe.add(id);
    return [id, sichtbar];
  }));
  const nowDate = now instanceof Date ? now : new Date(now);
  const generatedAt = nowDate.toISOString();
  const getKo = (id) => (kosById instanceof Map ? kosById.get(id) : kosById[id]);

  // Grundreihenfolge nach Score. Der vorhandene Helmut Hauptvorgang wird unten
  // einmalig vorangestellt, damit Kopf und hervorgehobene Texte zusammenpassen.
  const Alter = require("./briefing-alter");
  let bewertet = [...(Array.isArray(decisions) ? decisions : [])]
    .filter((d) => d && d.knowledge_object_id && getKo(d.knowledge_object_id))
    .map((d) => { const ko = getKo(d.knowledge_object_id);
      return originalbelege ? Alter.daempfe(d, ko, sourcesByVorgang[ko.vorgang_id] || [], profile, nowDate) : d; })
    .sort((a, b) => (Number.isInteger(a.redaktionellerRang) && Number.isInteger(b.redaktionellerRang)
      ? a.redaktionellerRang - b.redaktionellerRang : b.score - a.score)
      || (b.scoreVorAlter || b.score) - (a.scoreVorAlter || a.score)
      || String(a.knowledge_object_id).localeCompare(String(b.knowledge_object_id)));
  const radar = () => radarState.buildCurrentRadarState({ profile, decisions: bewertet, kosById, sourcesByVorgang,
    knowledgeObjects, now: nowDate, reason });
  if (nurRadar) return { reason, currentRadarState: radar() };
  const currentRadarState = radar();
  // Reden stehen nur im Radar und als eigene Rede in der Lage, nie im Briefing (reden-plaetze.js).
  ({ decisions: bewertet, kosById, knowledgeObjects, sourcesByVorgang } = require("./reden-plaetze")
    .fuerBriefing({ decisions: bewertet, kosById, knowledgeObjects, sourcesByVorgang }));
  // Der Radar behält jede Beobachtung. Im Briefing steht von einem Verfahren nur der letzte Stand.
  // Der spätere Stand ersetzt den früheren nur, wenn er selbst als Karte erscheint.
  const ueberholt = originalbelege ? Alter.ueberholte(bewertet.filter(d => !Number.isInteger(d.redaktionellerRang)).map(d => {
    const ko = getKo(d.knowledge_object_id); return { ko, docs: sourcesByVorgang[ko.vorgang_id] || [], decision: d.decision };
  }), { profile, now: nowDate, gezeigt: v => v.decision !== "Ignorieren" && !ohneFreigabe.has(v.ko.vorgang_id)
    && Boolean(sachbelege.original(v.docs, v.ko, nowDate).text) }) : new Set();
  const ordered = bewertet.filter(d => !ueberholt.has(getKo(d.knowledge_object_id).vorgang_id));

  let items = [];
  let recommendations = [];
  const usedKos = [];
  const sachstandJeVorgang = new Map();
  for (const d of ordered) {
    const ko = getKo(d.knowledge_object_id);
    if (ohneFreigabe.has(ko.vorgang_id)) continue;
    const docs = sourcesByVorgang[ko.vorgang_id] || [];
    const sources = buildSources(ko, docs);
    const bereiche = require("./briefing-bereichsvertrag");
    // Eine redaktionelle Auslassung (Rang gesetzt) bleibt immer eine Auslassung.
    const info = !originalbelege ? null : d.decision !== "Ignorieren"
      ? bereiche.briefingInformationsbeleg(ko, docs, profile, nowDate, frischeFenster)
      : Number.isInteger(d.redaktionellerRang) ? null
        : bereiche.neueInformationTrotzVorauswahl(ko, docs, profile, nowDate, frischeFenster);
    const ausgabe = originalbelege ? sachbelege.vorgang(ko, docs, nowDate, info?.beleg) : ko;
    if (ausgabe.sachbeleg) sachstandJeVorgang.set(ko.id, ausgabe.sachbeleg);
    const ausgabeQuellen = sachbelege.primaerbeleg(sources, ausgabe.sachbeleg);
    // Risiko und Chance stammen aus freien Modellfeldern. Ohne Beleg bleibt nur die Dringlichkeit.
    const entscheidung = originalbelege ? { ...d, risk: "", chance: "",
      priority_type: ["risk", "chance"].includes(d.priority_type) ? require("./decisions").priorityTypeFor(d.score) : d.priority_type } : d;
    const item = toItem(entscheidung, ausgabe, ausgabeQuellen, nowDate);
    const termin = originalbelege ? require("./briefing-amtlicher-termin").naechsterTermin(docs, profile, nowDate) : null;
    if (termin) item.naechsterTermin = termin;
    if (info?.bezug) Object.assign(item, { whyItMatters: info.bezug, ...(info.neu ? { aktuellerInformationsbeleg: true } : {}),
      ...(info.quelltag ? { informationsQuelltag: info.quelltag } : {}),
      ...(info.erfasstAm ? { informationsEreignisTag: info.ereignisTag, informationsErfasstAm: info.erfasstAm } : {}) });
    items.push(item);
    recommendations.push(toRecommendation(entscheidung, ausgabe, ausgabeQuellen, nowDate));
    usedKos.push(ausgabe);
  }

  // Einmalige Auswahl inklusive Quellenpflicht und bestehender Frischeauswahl.
  // Alle hervorgehobenen Texte folgen diesem Hauptvorgang, ohne neue Gewichte.
  const helmutStand = mehr => buildCurrentHelmutState({ profile, decisions: ordered, kosById, sourcesByVorgang, knowledgeObjects, now: nowDate, frischeFenster, versorgung, originalbelege, ...(briefingType !== undefined ? { briefingType } : {}), ...mehr });
  const currentHelmutState = helmutStand();
  const ereignisse = require("./briefing-ereignisgruppen");
  ({ items, recommendations } = ereignisse.gruppiereAusgaben({ items, recommendations,
    plans: ereignisse.planeAlle({ decisions: ordered, kosById, sourcesByVorgang })
      .map(plan => ereignisse.ausserhalbTageskopf(plan, currentHelmutState)).filter(Boolean),
    primaryVorgangId: currentHelmutState.primaryVorgangId }));
  ({ items, recommendations } = require("./briefing-ereignisteilmitglieder").projiziere({ items, recommendations,
    decisions: ordered, kosById, sourcesByVorgang, currentHelmutState }));
  // ROLLENTRENNUNG (01.12.2026): Das Briefing steht nur auf Quellen mit echtem Text.
  // Radar behaelt die Titel. Der Filter greift nach den Ereignisgruppen (die Karten
  // erneut einsetzen koennen) und vor Tageskopf/Bewertung. Fallback statt leerem
  // Briefing, wenn zu wenige textbelegte Karten vorliegen — ehrlich ausgewiesen.
  const textbeleg = require("./briefing-textbeleg").anwenden({ items, recommendations, geschuetzt: item => {
    const ko = getKo(item.knowledgeObjectId);
    return Boolean(ko) && require("./lage-auswahl").anlass(ko, sourcesByVorgang[ko.vorgang_id] || [], profile, nowDate,
      Boolean(sachstandJeVorgang.get(ko.id)?.text)) !== null;
  } });
  items = textbeleg.items;
  // Eine Karte unterhalb der Vorauswahl bleibt sichtbar, schließt aber eine noch
  // offene fachliche Einordnung anderer Quellen nicht ab.
  const informationen = items.filter(item => item.aktuellerInformationsbeleg);
  const einordnungOffen = () => currentHelmutState.emptyState?.headline === EINORDNUNG_OFFEN
    && helmutStand({ belegteInformationen: new Set(informationen.map(item => item.knowledgeObjectId)) })
      .emptyState?.headline === EINORDNUNG_OFFEN;
  if (currentHelmutState.status === "empty" && informationen.length
    && (informationen.some(item => item.decision !== "Ignorieren") || !einordnungOffen())) {
    currentHelmutState.emptyState = { kind: "information", headline: "Aktuelle Informationen für Ihr Mandat",
      detail: "Die Quellen belegen neue Informationen für Ihr Mandat. Ein konkreter Handlungsbedarf ist daraus derzeit nicht belegt." };
    currentHelmutState.informationsfensterStart = (frischeFenster || briefingFrische.frischeFenster({ jetzt: nowDate })).start;
  }
  if (originalbelege) {
    const buero = require("./buero-auswahl");
    const prioritaeten = buero.prioritaeten(currentHelmutState, nowDate);
    // Im Büro zählt je amtlichem Vorgang nur das neueste Dokument, auch wenn beide Karten „Ignorieren“ tragen.
    const fortgefuehrt = Alter.ueberholte(ordered.map(d => { const k = getKo(d.knowledge_object_id);
      return { ko: k, docs: sourcesByVorgang[k.vorgang_id] || [] }; }), { profile, now: nowDate, gezeigt: v => !ohneFreigabe.has(v.ko.vorgang_id) });
    const redaktionell = new Set(ordered.filter(d => Number.isInteger(d.redaktionellerRang)).map(d => d.knowledge_object_id));
    items = items.map(item => ({ ...item, buero: buero.grundlage(item, sachstandJeVorgang.get(item.knowledgeObjectId),
      profile, prioritaeten.get(item.vorgangId), quellUrl => sachbelege.original(
        sourcesByVorgang[item.vorgangId], getKo(item.knowledgeObjectId), nowDate, { quellUrl }),
      { redaktionellAusgelassen: item.decision === "Ignorieren" && redaktionell.has(item.knowledgeObjectId),
        ueberholt: fortgefuehrt.has(item.vorgangId), dokumente: sourcesByVorgang[item.vorgangId], jetzt: nowDate }) }));
  }
  recommendations = textbeleg.recommendations;
  const primaryIndex = currentHelmutState.primaryVorgangId
    ? items.findIndex((i) => i.vorgangId === currentHelmutState.primaryVorgangId)
    : -1;
  if (primaryIndex > 0) {
    items.unshift(items.splice(primaryIndex, 1)[0]);
    recommendations.unshift(recommendations.splice(primaryIndex, 1)[0]);
  }
  const themeOfDay = primaryIndex >= 0 ? items[0] : null;
  const assessment = buildHelmutAssessment(profile, items, generatedAt, themeOfDay);
  // Risiko und Chance bleiben eigenständige Kategorien der bewerteten Vorgänge.
  const riskOfDay = originalbelege ? null : items.find((i) => i.priorityType === "risk") || null;
  const chanceOfDay = originalbelege ? null : items.find((i) => i.priorityType === "chance") || null;

  return {
    // Leerer V3-Zustand ist EXPLIZIT (available:false + reason) — kein stiller
    // V2-Fallback. Das Frontend kann daraus einen klaren Leerzustand rendern.
    available: items.length > 0,
    reason: items.length ? null : (reason || "keine-vorgaenge"),
    engine: "v3",
    ...(originalbelege ? { sachbelegVersion: 1 } : {}),
    // Messgroesse der Rollentrennung: wie viele Karten stehen auf echtem Text?
    textbeleg: { aktiv: textbeleg.aktiv, angewendet: textbeleg.angewendet,
      fallback: textbeleg.fallback, karten: items.length,
      mitText: items.filter((i) => require("./briefing-textbeleg").karteHatText(i)).length },
    items,
    personalizedRecommendations: recommendations,
    situationalBriefing: items.filter((i) => i.decision === "Beobachten"),
    homeSections: buildHomeSections(items),
    helmutAssessment: assessment,
    executiveSummary: assessment.assessment,
    themeOfDay,
    riskOfDay,
    chanceOfDay,
    decisionMetrics: buildDecisionMetrics(items, generatedAt),
    personMentions: buildPersonMentions(usedKos, sourcesByVorgang),
    // Additiv (rueckwaertsverträglich): der deterministische Helmut-Stabschefstand.
    // Bestehende Vertragsfelder bleiben unveraendert. Enthaelt KEINE Kostenwerte.
    currentHelmutState,
    // Additiv: der Radar-Lesevertrag (Über dich / Umfeld / Dynamiken / Artikel).
    // Deterministisch, 0 KI, keine Kostenwerte. Die Erwaehnungssuche nutzt die BREITE
    // Menge verstandener KOs (knowledgeObjects), damit Eigenerwaehnungen nicht am
    // Top-N-Relevanz-Cut verloren gehen; fehlt sie -> Fallback auf die bewerteten KOs.
    currentRadarState,
    status: contractStatus(currentHelmutState),
    generatedAt
  };
}

// Auch direkte Vertragsleser erhalten einen belegten Status. Der App Decorator
// darf diesen anschließend mit dem Laufnachweis weiter herabstufen.
function contractStatus(state) {
  if (state.errorState || state.status === "error") return "Stand nicht verfügbar";
  if (!state.primaryItem || state.status === "empty") return "Keine aktuellen Vorgänge";
  const timestamp = state.primaryItem.meldungAt || state.primaryItem.lastUpdated;
  if (!Number.isFinite(Date.parse(timestamp || ""))) return "Datenstand unbekannt";
  if (state.staleState || state.status === "stale") return "Veraltet";
  if (state.status === "fresh") return "Aktuell";
  return "Datenstand unbekannt";
}

// Bequemer Read-Pfad-Einstieg: aus Profil + verstandenen KOs (+ Quellen) direkt
// den Vertrag bauen (Matching + Decision intern, deterministisch, 0 KI).
function buildContractFromKnowledgeObjects(profile = {}, knowledgeObjects = [], sourcesByVorgang = {}, opts = {}) {
  const userId = opts.userId || profile.id || profile.userId || profile.politicianId;
  const bewertete = knowledgeObjects.map(ko => require("./parlamentsdaten-herkunft").bewertungsprojektion(ko, sourcesByVorgang[ko.vorgang_id] || []));
  const decisions = decisionsEngine.decideForUser(profile, bewertete, { userId, limit: opts.limit || 50 });
  const kosById = {};
  for (const ko of knowledgeObjects) if (ko && ko.id) kosById[ko.id] = ko;
  return toBriefingContractV3({ profile, decisions, kosById, sourcesByVorgang, now: opts.now || new Date(), reason: opts.reason || null, versorgung: opts.versorgung || null });
}

module.exports = {
  toBriefingContractV3,
  nachBereinigung,
  buildContractFromKnowledgeObjects,
  buildCurrentHelmutState,
  pruefeGespeichertenHelmutStand,
  oeffnendeHelmutQuelle,
  priorityLabelFromScore,
  actionTypeFromDecision,
  buildSources,
  koTitle,
  koSummary,
  koStaffFields,
  deriveHelmutQualityStatus,
  selectFreshAwarePrimary,
  augmentFreshCandidates,
  buildPrimarySelectionDebug
};
