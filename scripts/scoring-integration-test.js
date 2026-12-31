"use strict";

// Integrationstest: flag-gesicherte Verdrahtung des Sprint-5-Scorings in die drei
// Read-Pfade (Lage/Radar/Helmut). Beweist:
//   - Flag AUS (Default) => Alt-Verhalten unveraendert, KEIN emptyState-Feld.
//   - Flag AN            => Lage rankt nach Wichtigkeit, Helmut nach Handlungsfaehigkeit,
//                          alle drei liefern einen unterscheidbaren Leerzustand (gap/stale/quiet).
// Reine Offline-Tests: radarState/briefingContract sind pur; Lage ueber die injizierbare
// loadRankedVorgaenge (Stub-Storage, kein Netz/KI).

const lage = require("../lib/helmut/lage");
const radarState = require("../lib/helmut/radarState");
const briefingContract = require("../lib/helmut/briefingContract");

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); }
  else { fail += 1; console.log(`FAIL  ${name}`); }
}
function withFlag(mode, fn) {
  const prev = process.env.HELMUT_SCORING_MODE;
  if (mode == null) delete process.env.HELMUT_SCORING_MODE; else process.env.HELMUT_SCORING_MODE = mode;
  try { return fn(); } finally {
    if (prev == null) delete process.env.HELMUT_SCORING_MODE; else process.env.HELMUT_SCORING_MODE = prev;
  }
}

const NOW = new Date("2026-07-13T12:00:00Z");
const iso = (agoMs) => new Date(NOW.getTime() - agoMs).toISOString();
const H = 3600000, D = 24 * H;

// ============================ LAGE ============================
console.log("== LAGE: Wichtigkeit statt persoenlicher Filterblase (flag-gesichert) ==");
// Beide Kandidaten passen fachlich; innerhalb gleicher Fachprioritaet darf
// das bestehende Scoring globale Bedeutung und Handlungsbedarf unterscheiden.
const koA = { id: "a", vorgang_id: "a", status: "neu", understanding_status: "complete", was_ist_passiert: "Kommunale Beratung zur Rentenversorgung", decision_level: "kommune", event_type: "sonstiges", source_document_count: 1, updated_at: iso(3 * H) };
const koB = { id: "b", vorgang_id: "b", status: "neu", understanding_status: "complete", was_ist_passiert: "Bundesgesetz zur Rentenversorgung", decision_level: "bund", event_type: "gesetzentwurf", source_document_count: 6, risk_level: "high", zeitdruck: "hoch", ministerien: ["BMAS"], parteien: ["SPD"], updated_at: iso(3 * H) };
const stubStorage = {
  listKnowledgeObjects: async () => [koA, koB],
  // gespeicherte personalisierte Matches: 'a' zuerst (persoenlich naeher)
  listMatchingResults: async () => [{ knowledge_object_id: "a" }, { knowledge_object_id: "b" }]
};
const profile = { id: "u1", fullName: "Test MdB", party: "SPD", committees: ["Arbeit und Soziales"] };

// Env muss ueber das await hinweg gesetzt bleiben (scoringActive() wird NACH dem
// listKnowledgeObjects-await geprueft) -> Env innerhalb des await halten.
// NACHTRAG 2026-08-08 (Korrektursprint): `HELMUT_RELEVANZORDNUNG` ist seit diesem Sprint
// **default AUS** (Begruendung im Kopf von lib/helmut/relevanzordnung.js — ein default-AN-Flag
// haette das Verhalten beim MERGE veraendert). Die Zusagen unten pruefen ausdruecklich die
// WIRKUNG der Relevanzordnung; sie brauchen sie also eingeschaltet. Das wird hier explizit
// getan, statt sich auf einen Standard zu verlassen — die Abhaengigkeit ist damit sichtbar
// und der Test bleibt gueltig, egal wie der Standard morgen steht.
async function rankWith(mode, { relevanzordnung = "on" } = {}) {
  const prev = process.env.HELMUT_SCORING_MODE;
  const prevRel = process.env.HELMUT_RELEVANZORDNUNG;
  if (mode == null) delete process.env.HELMUT_SCORING_MODE; else process.env.HELMUT_SCORING_MODE = mode;
  if (relevanzordnung == null) delete process.env.HELMUT_RELEVANZORDNUNG;
  else process.env.HELMUT_RELEVANZORDNUNG = relevanzordnung;
  try { return await lage.loadRankedVorgaenge(stubStorage, null, profile, "u1"); }
  finally {
    if (prev == null) delete process.env.HELMUT_SCORING_MODE; else process.env.HELMUT_SCORING_MODE = prev;
    if (prevRel == null) delete process.env.HELMUT_RELEVANZORDNUNG; else process.env.HELMUT_RELEVANZORDNUNG = prevRel;
  }
}
(async () => {
  const off = await rankWith(undefined), on = await rankWith("on");
  // GEAENDERTE ERWARTUNG (2026-08-08, mit Begruendung — keine Abschwaechung).
  // Frueher stand hier: "Flag AUS -> persoenliche Reihenfolge (a zuerst)". Das pruefte, dass
  // die Lage die ROHE Zeilenreihenfolge aus `listMatchingResults` uebernimmt. Genau diese
  // Reihenfolge ist seit der Gruendervorgabe "Relevanz vor Aktualitaet" nicht mehr
  // massgeblich — und sie war ohnehin undefiniert, sobald mehrere Zeilen denselben
  // `created_at` tragen (der Normalfall bei einem Stapel-Upsert).
  //
  // Was jetzt gilt und hier geprueft wird: die Relevanzordnung greift auf BEIDEN Wegen.
  // 'b' (Bundesgesetz, hohes Risiko, Zeitdruck, Parteibezug) ist handlungsbeduerftig,
  // 'a' (kommunale Randnotiz ohne jeden Profilbezug) ist es nicht. Also steht 'b' vorn —
  // unabhaengig davon, in welcher Reihenfolge die Ablage die Zeilen liefert.
  //
  // Der Unterschied, den das Scoring-Flag macht, bleibt trotzdem pruefbar und wird unten
  // geprueft: mit Flag ordnet die GLOBALE Wichtigkeit vor, ohne Flag die MANDATSRELEVANZ.
  check("Lage Flag AUS: der handlungsbeduerftige Vorgang steht vorn, nicht der zuerst gespeicherte",
    off[0].id === "b", off.map((k) => k.id).join(","));
  check("Lage Flag AUS: der kommunale Fachvorgang ohne Handlungsbedarf steht hinten",
    off[off.length - 1].id === "a", off.map((k) => k.id).join(","));
  check("Lage Flag AUS: die Reihenfolge ist deterministisch (zweiter Lauf identisch)",
    (await rankWith(undefined)).map((k) => k.id).join(",") === off.map((k) => k.id).join(","));
  check("Lage Flag AN: wichtigster zuerst (b = Bundesgesetz)", on[0].id === "b");
  check("Lage Flag AN: kommunale Randnotiz rutscht nach hinten", on[on.length - 1].id === "a");
  check("Lage: beide Wege liefern dieselbe MENGE (das Flag aendert die Ordnung, nicht die Auswahl)",
    off.length === on.length && new Set(off.map((k) => k.id)).size === new Set(on.map((k) => k.id)).size);

  // ============================ RADAR ============================
  console.log("== RADAR: unterscheidbarer Leerzustand (flag-gesichert) ==");
  const radarProfile = { id: "u1", fullName: "Test Person", party: "SPD" };
  // kein Umfeldbezug -> Radar leer. Verschiedene Frische-Lagen:
  const freshUnrelated = { id: "r1", vorgang_id: "r1", status: "neu", understanding_status: "complete", was_ist_passiert: "Fremdthema", updated_at: iso(2 * H), sources: [{ published_at: iso(2 * H) }] };
  const staleUnrelated = { id: "r2", vorgang_id: "r2", status: "neu", understanding_status: "complete", was_ist_passiert: "Altes Fremdthema", updated_at: iso(9 * D), sources: [{ published_at: iso(9 * D) }] };

  const radOffFresh = withFlag(undefined, () => radarState.buildCurrentRadarState({ profile: radarProfile, decisions: [], knowledgeObjects: [freshUnrelated], now: NOW }));
  check("Radar Flag AUS: KEIN emptyState-Feld (rueckwaertskompatibel)", radOffFresh.status === "empty" && radOffFresh.emptyState === undefined);

  const radOnGap = withFlag("on", () => radarState.buildCurrentRadarState({ profile: radarProfile, decisions: [], knowledgeObjects: [], now: NOW }));
  check("Radar Flag AN, keine Daten: emptyState.kind=gap", radOnGap.emptyState && radOnGap.emptyState.kind === "gap");

  const radOnQuiet = withFlag("on", () => radarState.buildCurrentRadarState({ profile: radarProfile, decisions: [], knowledgeObjects: [freshUnrelated], now: NOW }));
  check("Radar Flag AN, frisch aber kein Umfeld: kind=quiet reason kein-umfeldsignal", radOnQuiet.emptyState && radOnQuiet.emptyState.kind === "quiet" && radOnQuiet.emptyState.reason === "kein-umfeldsignal");

  const radOnStale = withFlag("on", () => radarState.buildCurrentRadarState({ profile: radarProfile, decisions: [], knowledgeObjects: [staleUnrelated], now: NOW }));
  check("Radar Flag AN, veraltet: kind=stale (nicht quiet!)", radOnStale.emptyState && radOnStale.emptyState.kind === "stale");

  // ============================ HELMUT ============================
  console.log("== HELMUT: Handlungsfaehigkeit + Leerzustand (flag-gesichert) ==");
  // Zwei gleich-priorisierte Entscheidungen; nur Handlungsfaehigkeit unterscheidet.
  // id 'aaa' (kein Handlungssignal) sortiert per Alt-Tiebreak VOR 'zzz' (konkret handelbar).
  // Quellenpflicht (2026-08-22): ohne oeffnende Quelle traegt kein Vorgang den Stand.
  const koLowAct = { id: "aaa", vorgang_id: "aaa", was_ist_passiert: "x", warum_wichtig: "y", handlungsempfehlung: "—", updated_at: iso(1 * H), best_source_url: "https://beispiel.example/politik/aaa", best_link_type: "direct" };
  const koHighAct = { id: "zzz", vorgang_id: "zzz", was_ist_passiert: "x", warum_wichtig: "y", zeitdruck: "hoch", handlungsempfehlung: "Jetzt Statement", action_items_struct: [{ title: "Statement", actionType: "prepareStatement", dueHint: "heute" }], recommended_communication_struct: { recommendedChannel: "press", recommendedFormat: "statement", suggestedOutputs: ["PM"] }, updated_at: iso(1 * H), best_source_url: "https://beispiel.example/politik/zzz", best_link_type: "direct" };
  const kosById = { aaa: koLowAct, zzz: koHighAct };
  const decisions = [
    { knowledge_object_id: "aaa", vorgang_id: "aaa", decision: "Sofort reagieren", score: 90, matched_features: [] },
    { knowledge_object_id: "zzz", vorgang_id: "zzz", decision: "Sofort reagieren", score: 90, matched_features: [] }
  ];
  const helmProfile = { id: "u1", fullName: "Test MdB", party: "SPD",
    committees:["Ausschuss für Arbeit und Soziales"], focusTopics: ["Arbeitszeit"] };
  // Beide positiven Rangfaelle haben einen ausdruecklich synthetischen,
  // auch im KO erfassten Originalanlass. Das Fachgate wird nicht ersetzt.
  const originalSatz = "Bei der ersten Beratung des Arbeitszeitentwurfs wurden Nachbesserungen für die weitere parlamentarische Beratung angekündigt.";
  for (const k of Object.values(kosById)) Object.assign(k,
    { status:"neu",understanding_status:"complete",was_ist_passiert:originalSatz });

  const helmSources = Object.fromEntries(Object.values(kosById).map(k => [k.vorgang_id,
    [{ id:"rd-" + k.id, url:k.best_source_url, published_at:iso(1 * H),
      title:"Synthetische Beratung des Arbeitszeitentwurfs",
      summary:originalSatz }]]));
  const helmOff = withFlag(undefined, () => briefingContract.buildCurrentHelmutState({ profile: helmProfile, decisions, kosById, sourcesByVorgang: helmSources, now: NOW }));
  const helmOn = withFlag("on", () => briefingContract.buildCurrentHelmutState({ profile: helmProfile, decisions, kosById, sourcesByVorgang: helmSources, now: NOW }));
  check("Helmut Flag AUS: Alt-Tiebreak waehlt 'aaa' als Primary", helmOff.primaryVorgangId === "aaa");
  check("Helmut Flag AN: handlungsfaehigster Vorgang 'zzz' wird Primary", helmOn.primaryVorgangId === "zzz");

  // Leerzustand Helmut
  const helmGap = withFlag("on", () => briefingContract.buildCurrentHelmutState({ profile: helmProfile, decisions: [], kosById: {}, sourcesByVorgang: {}, now: NOW }));
  check("Helmut Flag AN, keine Daten: emptyState.kind=gap", helmGap.emptyState && helmGap.emptyState.kind === "gap");
  const vollVersorgt = { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] };
  const helmQuiet = withFlag("on", () => briefingContract.buildCurrentHelmutState({ profile: helmProfile, decisions: [], kosById: { zzz: { ...koHighAct, updated_at: iso(1 * H), sources: [{ published_at: iso(1 * H) }] } }, sourcesByVorgang: {}, now: NOW, versorgung: vollVersorgt }));
  check("Helmut Flag AN, frisch aber keine Entscheidung: kind=quiet reason kein-handlungsbedarf", helmQuiet.emptyState && helmQuiet.emptyState.kind === "quiet" && helmQuiet.emptyState.reason === "kein-handlungsbedarf");
  const helmOffEmpty = withFlag(undefined, () => briefingContract.buildCurrentHelmutState({ profile: helmProfile, decisions: [], kosById: {}, sourcesByVorgang: {}, now: NOW }));
  check("Helmut Flag AUS, leer: KEIN emptyState-Feld (rueckwaertskompatibel)", helmOffEmpty.status === "empty" && helmOffEmpty.emptyState === undefined);

  // Fix (Verify #1, HOCH): 'keine-treffer'-Pfad setzt kosById={}, die frische breite Menge
  // kommt als knowledgeObjects. Helmut MUSS daraus quiet ableiten, NICHT faelschlich gap.
  const freshKO = { ...koHighAct, updated_at: iso(1 * H), sources: [{ published_at: iso(1 * H) }] };
  const helmBroad = withFlag("on", () => briefingContract.buildCurrentHelmutState({ profile: helmProfile, decisions: [], kosById: {}, sourcesByVorgang: {}, knowledgeObjects: [freshKO], now: NOW, versorgung: vollVersorgt }));
  check("Fix: leeres kosById aber frische knowledgeObjects => Helmut kind=quiet (NICHT gap)", helmBroad.emptyState && helmBroad.emptyState.kind === "quiet" && helmBroad.emptyState.reason === "kein-handlungsbedarf");
  // E2E ueber den echten Vertrag: toBriefingContractV3 muss knowledgeObjects an Helmut UND Radar reichen.
  const contractFresh = withFlag("on", () => briefingContract.toBriefingContractV3({ profile: helmProfile, decisions: [], kosById: {}, sourcesByVorgang: {}, knowledgeObjects: [freshKO], now: NOW, versorgung: vollVersorgt, reason: "keine-treffer" }));
  check("Fix E2E: 'keine-treffer' + frische KOs => Helmut quiet (kein widerspruechliches gap)", contractFresh.currentHelmutState.emptyState && contractFresh.currentHelmutState.emptyState.kind === "quiet");
  check("Fix E2E: Radar sieht dieselbe Lage konsistent (nicht gap)", !contractFresh.currentRadarState.emptyState || contractFresh.currentRadarState.emptyState.kind !== "gap");
  // Map als kosById (beide Read-Adapter unterstuetzen den Map-Zweig ausdruecklich).
  const helmMap = withFlag("on", () => briefingContract.buildCurrentHelmutState({ profile: helmProfile, decisions: [], kosById: new Map([["zzz", freshKO]]), sourcesByVorgang: {}, now: NOW, versorgung: vollVersorgt }));
  check("Map als kosById: Helmut-Frische korrekt aus Map abgeleitet (quiet)", helmMap.emptyState && helmMap.emptyState.kind === "quiet");

  // ============================ LAGE end-to-end (buildLageBriefing) ============================
  // Fix (Verify #3): der Lage-Leerzustand (gap/stale/quiet) wird durch die ECHTE Build-Funktion
  // getrieben — analog zu Radar/Helmut. Storage wird per require-cache gestubbt, Source-Safety
  // fuer den Quarantaene-Fall gepatcht. Kein Netz, keine KI (Rueckkehr vor dem KI-Zweig).
  console.log("== LAGE end-to-end Leerzustand ==");
  const sourceSafety = require("../lib/helmut/sourceSafety");
  const storagePath = require.resolve("../lib/helmut/storage");
  async function buildLageEmpty(mode, { kos, sourcesByVg = {}, quarantine = false }) {
    const prevEnv = process.env.HELMUT_SCORING_MODE;
    const prevCache = require.cache[storagePath];
    const prevGuard = sourceSafety.guardKnowledgeObject;
    require.cache[storagePath] = { id: storagePath, filename: storagePath, loaded: true, exports: {
      v3StoreReady: () => true,
      listKnowledgeObjects: async () => kos,
      listAktuelleLageQuellen: require("./fixtures/lage-quellenmetadaten")(kos, async vg => sourcesByVg[vg] || []),
      listMatchingResults: async () => [],
      getSourcesForVorgang: async (vgId) => sourcesByVg[vgId] || []
    } };
    if (quarantine) sourceSafety.guardKnowledgeObject = () => ({ status: "quarantine" });
    if (mode == null) delete process.env.HELMUT_SCORING_MODE; else process.env.HELMUT_SCORING_MODE = mode;
    try { return await lage.buildLageBriefing({ id: "u-lage", fullName: "L Age", party: "SPD", committees: ["Arbeit und Soziales"] }, {}); }
    finally {
      if (prevCache) require.cache[storagePath] = prevCache; else delete require.cache[storagePath];
      sourceSafety.guardKnowledgeObject = prevGuard;
      if (prevEnv == null) delete process.env.HELMUT_SCORING_MODE; else process.env.HELMUT_SCORING_MODE = prevEnv;
    }
  }
  // WICHTIG: buildLageBriefing nutzt intern die ECHTE Uhr (kein injizierbares now) —
  // die Frische-Zeitstempel hier MÜSSEN relativ zu Date.now() sein, nicht zum fixen NOW
  // (sonst kippt der quiet-Fall zeitbombenartig auf stale, sobald der Testlauf >~1 Tag
  // nach dem NOW-Datum liegt; real passiert am 2026-07-15).
  const isoReal = (agoMs) => new Date(Date.now() - agoMs).toISOString();
  const understood1 = [{ id: "lf", vorgang_id: "lf", status: "neu", understanding_status: "complete", was_ist_passiert: "Beratung zur Rentenversorgung", decision_level: "kommune", best_source_url: "https://beispiel.example/lf", updated_at: isoReal(1 * H) }];
  const lageGap = await buildLageEmpty("on", { kos: [] });
  check("Lage E2E Flag AN, keine verstandenen KOs: emptyState.kind=gap", lageGap.emptyState && lageGap.emptyState.kind === "gap");
  const lageQuietE2E = await buildLageEmpty("on", { kos: understood1, sourcesByVg: { lf: [{ url: "https://beispiel.example/lf", published_at: isoReal(2 * H) }] }, quarantine: true });
  check("Lage E2E Flag AN, quarantaeniert+frisch: kind=quiet (nicht gap)", lageQuietE2E.emptyState && lageQuietE2E.emptyState.kind === "quiet");
  // Fix C: updated_at FRISCH, aber echte Quellen ALT -> muss stale sein (echte Quellenzeit gewinnt).
  const lageStaleE2E = await buildLageEmpty("on", { kos: understood1, sourcesByVg: { lf: [{ url: "https://beispiel.example/lf", published_at: isoReal(9 * D) }] }, quarantine: true });
  check("Lage E2E Fix C: updated_at frisch, echte Quellen alt => kind=stale (nicht quiet)", lageStaleE2E.emptyState && lageStaleE2E.emptyState.kind === "stale");
  const lageOffE2E = await buildLageEmpty(undefined, { kos: [] });
  check("Lage E2E Flag AUS: KEIN emptyState (rueckwaertskompatibel)", lageOffE2E.available === false && lageOffE2E.emptyState === undefined);

  // ============================ Drei Tabs, DREI reasons ============================
  console.log("== Drei Tabs liefern drei unterscheidbare quiet-reasons ==");
  const lageQuiet = require("../lib/helmut/scoring").tabEmptyState("lage", { kos: [freshUnrelated], hasRankedItems: false, now: NOW.getTime(), staleHours: 24 * 30 });
  check("drei unterscheidbare quiet-reasons (lage/radar/helmut)",
    new Set([lageQuiet.reason, radOnQuiet.emptyState.reason, helmQuiet.emptyState.reason]).size === 3);

  console.log(`\n== Ergebnis: ${pass} PASS, ${fail} FAIL ==`);
  process.exit(fail > 0 ? 1 : 0);
})();
