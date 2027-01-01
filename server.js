const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const releaseWartung = require("./lib/helmut/release-wartung");
const path = require("path");

loadLocalEnv();

const { profileCompleteness } = require("./lib/helmut/config");
const tenantContext = require("./lib/helmut/tenant-context");
const { validateProfile } = require("./lib/helmut/profile-validation");
const { bewerteBundestagsprofil } = require("./lib/helmut/profile-readiness");
const sourceSafety = require("./lib/helmut/sourceSafety");
// Kanonische Klassifizierung real/synthetisch (Vorrang der realen Mandate).
const mandatsklasse = require("./lib/helmut/mandatsklasse");
const { runLageCheck, runSourceCrawl, runGlobaleErfassung, runMandatsProjektion, runGeteilteLageErfassung } = require("./lib/helmut/scheduler");
const { buildLearningProfile } = require("./lib/helmut/learning");
const { deleteProfileData, exportProfileData, getInteractions, getLatestCrawlRun, getLatestCrawlActivityAt, listCrawlRuns, getLatestLageCheck, getLatestPipelineDebugReport, getProfile, listProfiles, listFullProfiles, getStorageStatus, getStoreSummary, getTasks, getUserNotes, removePushSubscription, saveInteraction, saveProfile, saveFeedback, listFeedback, setFeedbackDone, savePushSubscription, saveTask, saveUserNote, updateTaskStatus, listPushEvents, saveKnowledgeObject, getKnowledgeObjectByVorgang, listPendingKnowledgeObjects, savePendingKnowledgeObject, listFailedKnowledgeObjects, resetUnderstandingToPending, markUnderstandingTerminal, getUnderstandingRetries, saveUnderstandingRetries, readAuthStore, writeAuthStore, getLlmUsage, getLlmUsageToday, getLlmUsageBreakdownToday, getRunCostReport, recordLlmUsage, canSpendLlm, getAdminStatsCosts, getAdminStatsCrawl, getAdminStatsOverview, getAdminStatsCrawlReport, getKnowledgeObjectCount, getClassificationCoverage, getAdminPeriodStats, listRecentRawDocuments, listKnowledgeObjects, getSources, getSourcesForVorgang, v3StoreReady, releasePipelineLock, understandingLockEnabled, bulkResetUnderstandingFailed, saveAdminRecoveryLastRun, getAdminRecoveryLastRun, getLatestCompleteKnowledgeObjectAt, saveWatchdogState, getLatestWatchdogState, tenantJwtModeEnabled, saveKnowledgeObjectEnrichment, profileDbModeEnabled, profileDbExclusiveEnabled, getProfileTelemetry, getProfileFromDb, diagnoseTenantJwt, recordProcessRun, recordProcessRunStart, listProcessRuns, saveMonitoringDeliveryState, getMonitoringDeliveryState, getLlmCostSince, getAdminCostsPerUser, listSourceArchitectureRows, getSourceModeShadowLastRun, listSourceCrawlTelemetry, readCronFairnessState, saveCronFairnessState } = require("./lib/helmut/storage");
const llmBudgetLib = require("./lib/helmut/llm-budget");
// OP-25: faire Mandantenreihenfolge der Mehrmandanten-Crons (Rotation nach aeltestem
// Versuch statt alphabetisch). Reine Planung + Ausfuehrungsschleife, offline testbar.
const cronFairness = require("./lib/helmut/cron-fairness");
// Absturzpraevention 08.12.2026: messbare Speicherschwelle vor schwerer Arbeit. Eine
// Vertagung ist ein ehrlicher Skip im vorhandenen Fairness-Pfad (kein neuer Cron,
// keine neue Tabelle) und wird im naechsten Lauf automatisch nachgeholt.
const speicherSchutz = require("./lib/helmut/speicher-schutz");
// Verbindlicher Frischevertrag des Morgenbriefings (Berliner Tageswechsel inkl.
// Sommerzeit, Briefingfenster, Meldungsklassen) und sein Beleg (Lauf-Quittung).
// EINE Wahrheit fuer Cron, API, Cache und Oberflaeche — siehe lib/helmut/briefing-frische.js.
const { compactBriefingPayload } = require("./lib/helmut/briefing-kompaktausgabe");
const briefingFrische = require("./lib/helmut/briefing-frische");
const briefingLauf = require("./lib/helmut/briefing-lauf");
const dbZaehler = require("./lib/helmut/db-zaehler");
const storageModul = require("./lib/helmut/storage");
// OP-25 K1 (Schattenpfad, DEFAULT AUS): Trennung von globaler Erfassung und
// mandatsbezogener Projektion. Ohne HELMUT_CRON_GLOBALPHASE wird davon nichts betreten.
const cronGlobalphase = require("./lib/helmut/cron-globalphase");
// OP-30: skalierbarer Pfad (Arbeitswarteschlange). DEFAULT AUS — ohne
// HELMUT_SCALABLE_PIPELINE wird von hier nichts betreten.
const scalablePipeline = require("./lib/helmut/scalable-pipeline");
const bbNachweisOperator = require("./lib/helmut/bb-nachweis-operator");
const bbQuellenCutoverOperator = require("./lib/helmut/bb-quellen-cutover-operator");
// OP-30 (Befund O2 des Abschlussreviews): der Workerbetrieb ist seit diesem Sprint die EINE
// Betriebsform des Warteschlangenpfads — begrenzte Parallelitaet, Riegel gegen externen
// Abruf bei ausgeschaltetem Quellenmodus, Health und Readiness. Er laedt nichts und startet
// nichts beim Einbinden; ohne HELMUT_SCALABLE_PIPELINE gibt jede seiner Funktionen sofort
// `flag-aus` zurueck.
const workerBetrieb = require("./lib/helmut/worker-betrieb");
// OP-30-Zielarchitektur (2026-08-13): austauschbarer Transport fuer Wecksignale +
// transaktionale Outbox. DEFAULT AUS — ohne HELMUT_JOB_DISPATCH_MODE (off ist der
// fail-closed-Rueckfall jedes ungueltigen Werts) wird von hier nichts betreten.
const jobDispatch = require("./lib/helmut/job-dispatch");
const quellenArbeitsfenster = require("./lib/helmut/quellen-arbeitsfenster");
const quellenTagesbetrieb = require("./lib/helmut/quellen-tagesbetrieb");

// P0-1: technischer Ausfuehrungsort + Laufkennung fuer Prozess-Laufzeit-Telemetrie
// (Cron-Understanding, Briefing-Aufbau). Reine technische Metadaten, nie PII.
const quellenWarteschlangenlauf = require("./lib/helmut/quellen-warteschlangenlauf");
const { helmutExecLocation, helmutRunId } = quellenWarteschlangenlauf;
const { quellenAusfuehrungAusgelagert } = require("./lib/helmut/quellen-ausfuehrung");
const { classifyOperationalState, describeState } = require("./lib/helmut/watchdog-state");
const healthAxes = require("./lib/helmut/health-axes");
const { recoverFailedUnderstanding } = require("./lib/helmut/ko-recovery");
const { buildAlarmPayload, buildAlarmText } = require("./lib/helmut/alarm-payload");
const rollingHealth = require("./lib/helmut/rolling-health");
const motorHealth = require("./lib/helmut/motor-health");
const monitoringWebhook = require("./lib/helmut/monitoring-webhook");
const kommunikationsriegel = require("./lib/helmut/kommunikationsriegel");
const { sourceMode, freigegebeneLandesmodule } = require("./lib/helmut/quellenarchitektur/source-mode");
const { sourceCoverageThresholds, effectiveActiveSourceCount } = require("./lib/helmut/source-coverage");
const { runKoEnrichmentBackfill } = require("./lib/helmut/ko-enrichment");
const { generateCommunicationDraft, isAiEnabled, activeModelName, extractKnowledgeObjectTags } = require("./lib/helmut/ai");
// Sichere Fingerabdruecke fuer Diagnoseausgaben (nie der Rohwert).
const azureEndpunktGuard = require("./lib/helmut/azure-endpunkt");
const { redactSensitive } = require("./lib/helmut/redact");
const { derivePolicyFields } = require("./lib/helmut/matching");
const { afdZugehoerigkeit, gleichePartei } = require("./lib/helmut/profil-zulassung");
const { pushStatus, sendBriefingReadyPush, sendLageChangePush, sendPushToPolitician, istPushPersistenzfehler } = require("./lib/helmut/push");
const auth = require("./lib/helmut/auth");
const op03Runtime = require("./lib/helmut/op03-runtime");
const {
  SESSION_PREFIX, Op03AuthError, localBase, isActiveRecoveryToken, sealActiveRecovery, openActiveRecovery,
  isPendingEnrollmentToken, sealPendingEnrollment, openPendingEnrollment
} = require("./lib/helmut/op03-supabase-auth");
const { createAccountTransition, canUseGoTrue } = require("./lib/helmut/op03-kontowechsel");
const accounts = require("./lib/helmut/accounts");
const kiKennzeichnung = require("./lib/helmut/ki-kennzeichnung");
const inviteMail = require("./lib/helmut/invite-mail");
// Timing-Schutz des anonymen Passwort-Resets (Entkopplung + Antwortgitter).
const resetTiming = require("./lib/helmut/reset-timing");
const helmutFlags = require("./lib/helmut/flags");
const { clusterRawDocuments, deriveVorgangId, diagnosePendingUnderstanding, pruefeGeparkteNeuBewertung, defaultDeps } = require("./lib/helmut/understanding");
const { runPendingUnderstandingShadow } = require("./lib/helmut/artikelkontext-lauf");
const { verstehenEinzelvorgang } = require("./lib/helmut/verstehen-einzelvorgang");
const { laufBilanz } = require("./lib/helmut/lauf-bilanz");
const verstehenRueckstand = require("./lib/helmut/verstehen-rueckstand");
const { generateOfficeOutput, isOfficeEnabled, isValidChannel } = require("./lib/helmut/office");
const { buildLageBriefing } = require("./lib/helmut/lage");
const { backfillProvenance } = require("./lib/helmut/backfill");
const { backfillPresentationFields } = require("./lib/helmut/presentation-backfill");

const root = __dirname;
const port = Number(process.env.PORT || 3000);
// Erlaubte Feedback-Typen (Admin-Inbox). Bewusst schlank, kein freier Text-Typ.
const FEEDBACK_TYPES = ["relevant", "nicht_relevant", "falsch", "mehr_davon", "weniger_davon", "unklar"];
// Die Asset-Version kommt aus den Release-Metadaten. Lokale Starts können
// ohne Release-Metadaten weiterhin die App-Shell laden.
const ASSET_VERSION = String(process.env.HELMUT_ASSET_VERSION || "").slice(0, 40)
  || String(process.env.HELMUT_COMMIT_SHA || "").slice(0, 8)
  || "20260701-adminfix1";
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const canonicalHost = process.env.HELMUT_CANONICAL_HOST || "app.mithelmut.de";
const rateBuckets = new Map();
const manualRunMinIntervalMs = Number(process.env.HELMUT_MANUAL_RUN_MIN_INTERVAL_MS || 10 * 60 * 1000);
// Quellenabdeckung P2-5: Schwellen aus lib/helmut/source-coverage.js (ENV-überschreibbar).
// Kalibriert auf die relationale Quellenarchitektur (gesunder Ist-Crawl ~145 geprüft/
// erfolgreich, 0 Fehler) — NICHT auf den rohen Katalogumfang. Die alten Defaults
// (495/450/405) waren ~3× zu hoch und seit 2026-07-11 nie erfüllbar. Begründung + Belege
// im Modulkopf source-coverage.js.
const { minConfigured: minConfiguredSources, minChecked: minCheckedSources, minSuccessful: minSuccessfulSources } = sourceCoverageThresholds();
const minLageCheckSources = Number(process.env.HELMUT_MIN_LAGE_CHECK_SOURCES || 75);
const maxCrawlFailureRatio = Number(process.env.HELMUT_MAX_CRAWL_FAILURE_RATIO || 0.1);
const maxFullCrawlAgeMs = Number(process.env.HELMUT_MAX_FULL_CRAWL_AGE_MS || 14 * 60 * 60 * 1000);
const maxLageCheckAgeMs = Number(process.env.HELMUT_MAX_LAGE_CHECK_AGE_MS || 4 * 60 * 60 * 1000);
// Watchdog-Lage-Achse: eigene Schwelle, weil sie am CRON-TAKT gemessen werden muss,
// nicht an der In-App-Frische (maxLageCheckAgeMs = 4h, bewusst unverändert).
// BEFUND Incident 2026-07-25: der Lage-Cron läuft EINMAL täglich (`0 10 * * *`), der
// Health-Report um `0 6 * * *`. Zur Report-Zeit ist die Lage damit IMMER ~20 h alt —
// eine 4-h-Schwelle ist gegen einen 24-h-Takt strukturell unerfüllbar und erzeugte
// jeden Morgen "Lage-Check veraltet", obwohl der Lauf pünktlich und für ALLE Mandate
// erfolgreich war (verifiziert: 6/6 Mandate am 23. und 24.07. um 10:0x, Status
// 'changed'). Takt 24 h + 2 h Kulanz = 26 h; darüber ist ein Lauf WIRKLICH ausgefallen.
// Der Zeitstempel selbst wird NICHT künstlich erneuert — nur die Schwelle stimmt jetzt.
const watchdogLageFreshMs = Number(process.env.HELMUT_WATCHDOG_LAGE_FRESH_MS || 26 * 60 * 60 * 1000);
// P1-5: OUTPUT-Frische wird am jüngsten VERSTANDENEN Knowledge-Object gemessen
// (nicht an der build-zeit-blinden Briefing-`generatedAt`). >36h ohne neues
// complete-KO trotz laufendem Crawl = echter stiller Ausfall (VERALTET). Bewusst
// großzügig (36h), damit ruhige Nachrichtentage NICHT fälschlich rot werden.
const maxOutputFreshnessMs = Number(process.env.HELMUT_MAX_OUTPUT_FRESHNESS_MS || 36 * 60 * 60 * 1000);
// P1-6/P2-4 (radar.md §3, profile-coverage.md §6): Der App-Radar-Mention-Scan +
// die Lage speisen sich aus diesem Fenster. Bei 200 fielen belegte Personen-
// Erwaehnungen jenseits Rang 200 komplett aus (das 500er-Archiv ist im Client
// nicht verdrahtet). Default 500 deckt den heutigen Bestand (217) voll ab;
// waechst der Korpus ueber 500, ueber ENV anheben.
const koScanLimit = Number(process.env.HELMUT_KO_SCAN_LIMIT || 500);
// Ein OUTPUT gilt als "tot", wenn kein complete-KO bekannt ist ODER es älter als
// die Schwelle ist. Hilfsprädikat, in den Health-Checks unten wiederverwendet.
function isOutputStale(completeKoAt) {
  if (!completeKoAt) return true;
  const age = Date.now() - new Date(completeKoAt).getTime();
  return !(age < maxOutputFreshnessMs);
}

async function handleRequest(request, response) {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  if (url.pathname === "/api/cron/betriebsmonitor") {
    if (!String(request.headers.authorization || "").startsWith("Bearer "))
      return sendForbidden(response, "Ungültiger Betriebszugang.");
    if (!authorizeCron(request, url, response)) return;
    if (request.method !== "GET" || !["", "?morgen=1"].includes(url.search)) {
      response.writeHead(request.method === "GET" ? 400 : 405, jsonHeaders({ Allow: "GET" }));
      return response.end(JSON.stringify({ ok: false, grund: "monitor-aufruf-ungueltig" }));
    }
    // Vor jedem Kontovorlauf. Auch ein Lesefehler darf keine Fehlerablage auslösen.
    try {
      const monitor = require("./lib/helmut/betriebsmonitor");
      return sendJson(response, await withTimeout(monitor.lese({ morgen: url.search !== "" }), 22000, "betriebsmonitor"));
    } catch {
      response.writeHead(503, jsonHeaders());
      return response.end(JSON.stringify({ ok: false, grund: "monitor-nicht-lesbar" }));
    }
  }
  // Public, fixed synthetic code probes before any account/session work.
  if (url.pathname === "/api/release/dip-resolver") {
    return require("./lib/helmut/dip-resolver-runtime-witness")
      .handleRequest(request, response, url, { jsonHeaders });
  }
  // Hetzner plant den regulären Quellenlauf selbst. Dieser Rückweg bleibt autorisiert
  // und führt im Hetzner Modus weder Planung noch einen Quellenabruf aus.
  if (quellenAusfuehrungAusgelagert() && ["/api/cron/crawl", "/api/cron/pipeline",
    "/api/cron/worker-weck", "/api/cron/quellen-operator"].includes(url.pathname)) {
    if (!authorizeCron(request, url, response)) return;
    if (url.pathname === "/api/cron/crawl" || url.pathname === "/api/cron/pipeline") {
      return sendJson(response, { ok: true, uebersprungen: true, grund: "quellenlauf-auf-hetzner" });
    }
    return quellenstartAusgelagert(response);
  }
  // Ausdruecklicher Maschinenauftrag mit bestehender Cronauthentifizierung.
  // Keine Adminsession/CSRF-Imitation, kein Account-/Profilvorlauf.
  if (url.pathname === "/api/cron/quellen-operator") {
    if (!authorizeCron(request, url, response)) return;
    if (request.method !== "POST" || url.search) {
      response.writeHead(400, jsonHeaders());
      response.end(JSON.stringify({ ok: false, grund: "operator-aufruf-ungueltig" })); return;
    }
    if (process.env.VERCEL_ENV !== "production") {
      response.writeHead(403, jsonHeaders());
      response.end(JSON.stringify({ ok: false, grund: "operator-nur-production" })); return;
    }
    return handleJson(request, response, async body => {
      const A = require("./lib/helmut/quellen-adminstart");
      if (!A.auftragGueltig(body)) throw accounts.httpError(400, "Ungueltiger Quellenauftrag.");
      const result = await runQuellenArbeitsfenster("crawl", body, { operator: true });
      return { ...A.ergebnis(body, result),
        ...(result.operatorErgaenzung ? { operatorErgaenzung: result.operatorErgaenzung } : {}) };
    });
  }
  // Einmalige explizite B055-Freigabe vor jedem Account-/Profil-Vorlauf.
  // Private Fachtexte kommen ausschliesslich aus dem gebundenen DB-Auftrag.
  if (url.pathname === "/api/cron/b055-einzelabschluss") {
    if (!authorizeCron(request, url, response)) return;
    if (request.method !== "POST" || url.search) {
      response.writeHead(400, jsonHeaders());
      response.end(JSON.stringify({ ok: false, grund: "einzelaufruf-ungueltig" })); return;
    }
    return handleAsync(response, () => require("./lib/helmut/b055-einzelabschluss").ausfuehren({
      commit: request.headers["x-helmut-production-commit"], commandHash: request.headers["x-helmut-auftrag-hash"],
      confirmation: request.headers["x-helmut-bestaetigung"], config: () => testnachweisKonfiguration(), build: buildV3Briefing
    }));
  }
  // Betreiberabruf des gespeicherten App-Vertrags vor dem Account-Vorlauf.
  // Kein Kontoseed, Nutzungs-Tracking, Profilrepair oder asynchroner KI-Aufruf.
  if (url.pathname === "/api/cron/briefing-nachweis") {
    if (!authorizeCron(request, url, response)) return;
    if (request.method !== "GET" || [...url.searchParams.keys()].some(k => !["mandat", "tag", "modus"].includes(k))
      || (url.searchParams.has("modus") && !["eingabe", "eingabe-500"].includes(url.searchParams.get("modus")))) {
      response.writeHead(400, jsonHeaders()); response.end(JSON.stringify({ ok: false, grund: "nachweis-aufruf-ungueltig" })); return;
    }
    try {
      const publicationEligibility = require("./lib/helmut/publication-eligibility");
      const publicationPolicy = publicationEligibility.assertCaptureHeader(request.headers);
      const storage = require("./lib/helmut/storage"), userId = url.searchParams.get("mandat"), day = url.searchParams.get("tag");
      storage.assertTenant(userId, "briefingNachweisApp");
      if (url.searchParams.get("modus") === "eingabe-500")
        return sendJson(response, await require("./lib/helmut/briefing-pruefaufnahme-500").erfasse({
          userId, tag: day, expectedCommit: request.headers["x-helmut-production-commit"],
          testfensterId: request.headers["x-helmut-testfenster"],
          commit: process.env.VERCEL_GIT_COMMIT_SHA, production: process.env.VERCEL_ENV === "production",
          config: testnachweisKonfiguration, storage, build: buildV3Briefing }));
      if (url.searchParams.get("modus") === "eingabe")
        return sendJson(response, await require("./lib/helmut/briefing-pruefaufnahme").erfasse({
          userId, tag: day, expectedCommit: request.headers["x-helmut-production-commit"],
          commit: process.env.VERCEL_GIT_COMMIT_SHA, production: process.env.VERCEL_ENV === "production",
          storage, build: buildV3Briefing, leseLage: buildLageBriefing }));
      const profile = await storage.getProfile(userId);
      if (!profile || profile.id !== userId) throw new Error("nachweis-profil-fehlt");
      // Ohne historische Tagesauswahl denselben gespeicherten Vertrag wie die
      // regulaere App lesen. Kein Korpusbau, Quellenlauf oder Modellaufruf.
      if (!url.searchParams.has("tag") && !url.searchParams.has("modus")) {
        const aktuellerAppAbruf = new URL("http://localhost/api/briefing/latest");
        return sendJson(response, await latestBriefingPayload({ politicianId: userId, profile,
          url: aktuellerAppAbruf, compact: false }));
      }
      const nachweisUrl = new URL("http://localhost/api/briefing/latest");
      nachweisUrl.searchParams.set("aktuellGespeichert", day || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "")) throw new Error("briefing-tag-ungueltig");
      return sendJson(response, await latestBriefingPayload({ politicianId: userId, profile, url: nachweisUrl, compact: false }));
    } catch (error) {
      const diagnose = url.searchParams.get("modus") === "eingabe"
        ? require("./lib/helmut/briefing-pruefaufnahme").fehlerDiagnose(error) : null;
      if (diagnose) console.error("[blocker2-nurlese]", JSON.stringify(diagnose));
      response.writeHead(error.code === "PUBLICATION_ELIGIBILITY_UNAVAILABLE" ? 503 : 500, jsonHeaders()); response.end(JSON.stringify({ ok: false,
        grund: "briefing-nachweis-nicht-lesbar", ...(diagnose ? { diagnose } : {}) })); return;
    }
  }
  // Derselbe Lage Cron, ausdruecklicher manueller Teilnachlauf. Vor jedem
  // Account Vorlauf: dieser Modus darf keine Profile oder Konten reparieren.
  if (url.pathname === "/api/cron/lage-briefing" && url.searchParams.has("nachlauf")) {
    if (!authorizeCron(request, url, response)) return;
    if (request.method !== "POST" || url.search !== "?nachlauf=fehlende-500") {
      response.writeHead(400, jsonHeaders());
      response.end(JSON.stringify({ ok: false, grund: "nachlauf-aufruf-ungueltig" }));
      return;
    }
    return handleAsync(response, () => require("./lib/helmut/testkohorte-textnachlauf").ausfuehren({
      commit: request.headers["x-helmut-production-commit"],
      runId: request.headers["x-helmut-lauf"],
      confirmation: request.headers["x-helmut-bestaetigung"],
      arbeitsbeginn: request.headers["x-helmut-arbeitsbeginn"],
      testfensterId: request.headers["x-helmut-testfenster"],
      config: () => testnachweisKonfiguration(),
      deps: {
        pruefeBriefing: (profile, userId) => require("./lib/helmut/briefing-aussagenbindung")
          .leseFuerNachlauf({ profile, userId, build: buildV3Briefing }),
        materialisiereBriefing: async (profile, userId) => {
          const check = await require("./lib/helmut/briefing-aussagenbindung")
            .leseFuerNachlauf({ profile, userId, build: buildV3Briefing });
          if (!check.bereit) throw new Error("briefing-aussagenpruefung-fehlt");
          return require("./lib/helmut/briefing-speicher")
            .materialisiere({ profile, userId, briefing: check.briefing,
              aussagenEingabeHash: check.eingabeHash, profilkontextUebergang: check.lageEingabe });
        }
      }
    }));
  }
  // Genau eine bereits installierte U-Vorbereitung; kein500er Lauf/Profilzugriff.
  if (url.pathname === "/api/cron/testnachweis-status" && url.searchParams.get("modus") === "synthetik500-u-vorlauf") {
    return require("./lib/helmut/synthetik-500-u-prestage-entry").handleRequest(request, response, url, { jsonHeaders });
  }
  // Rein lesende, gesondert autorisierte JS-Finanzbindung; keine Finanzoriginale.
  if (url.pathname === "/api/cron/testnachweis-status" && url.searchParams.get("modus") === "synthetik500-finanzbindung") {
    return require("./lib/helmut/synthetik-500-financing-witness").handleRequest(request, response, url, { jsonHeaders });
  }
  // Feste, budgetgebundene Einzelprobe VOR dem Account-Vorlauf; keine Profile.
  if (url.pathname === "/api/cron/testnachweis-status" && url.searchParams.get("modus") === "provider-einzelprobe") {
    return require("./lib/helmut/provider-runtime-single-probe").handleRequest(request, response, url, { jsonHeaders });
  }
  // Maschinenlesender Laufzeitbeleg VOR dem Account Vorlauf (Adminseed).
  // Nur reine Konfigurationsfunktionen; auch Fehler werden ohne Auditwrite beantwortet.
  if (url.pathname === "/api/cron/testnachweis-status" && url.searchParams.get("modus") === "provider-konfiguration") {
    return require("./lib/helmut/provider-runtime-attestation").handleRequest(request, response, url, {
      jsonHeaders,
      readRuntimeConfiguration: () => require("./lib/helmut/ai").runtimeProviderConfiguration()
    });
  }
  if (url.pathname === "/api/cron/testnachweis-status" && url.searchParams.get("modus") === "relevanz-tage") {
    return require("./lib/helmut/relevanz-tage-runtime-witness").handleRequest(request, response, url, { jsonHeaders });
  }
  if (url.pathname === "/api/cron/testnachweis-status" && url.searchParams.get("modus") === "postgrest-actor-metadata") {
    return require("./lib/helmut/postgrest-actor-runtime-witness").handleRequest(request, response, url, {
      jsonHeaders, storage: storageModul
    });
  }
  if (url.pathname === "/api/cron/testnachweis-status" && url.searchParams.get("modus") === "starttor-original-state") {
    return require("./lib/helmut/starttor-original-state-witness").handleRequest(request, response, url, {
      authorizeCron, jsonHeaders, storage: storageModul,
      runtime: () => ({ production: process.env.VERCEL_ENV === "production",
        commit: process.env.VERCEL_GIT_COMMIT_SHA, deploymentId: process.env.VERCEL_DEPLOYMENT_ID,
        immutableHost: process.env.VERCEL_URL,
        projectRef: new URL(process.env.SUPABASE_URL || "").hostname.split(".")[0] })
    });
  }
  if (url.pathname === "/api/cron/testnachweis-status") {
    try {
      if (request.method !== "GET") {
        response.writeHead(405, jsonHeaders({ Allow: "GET" }));
        response.end(JSON.stringify({ ok: false, grund: "nur-get" }));
        return;
      }
      if (!authorizeCron(request, url, response)) return;
      const vorflug = require("./lib/helmut/speicherpfad-vorflug");
      const riegel = require("./lib/helmut/kommunikationsriegel");
      const retention = vorflug.crawlRunAufbewahrung();
      const commit = String(process.env.VERCEL_GIT_COMMIT_SHA || "");
      const landesmodule = freigegebeneLandesmodule();
      sendJson(response, {
        ok: true, schemaVersion: 1, reinLesend: true,
        commit: /^[a-f0-9]{40}$/.test(commit) ? commit : null,
        production: process.env.VERCEL_ENV === "production",
        // Nur effektive Schalter, keine Mandats-/Dokument- oder Aktivierungsfreigabe.
        sourceModeOn: sourceMode() === "on",
        landesmodulBerlin: landesmodule.has("berlin"),
        landesmodulBrandenburg: landesmodule.has("brandenburg"),
        storageSupabase: getStorageStatus().backend === "supabase",
        v3Bereit: v3StoreReady(),
        profileRelational: profileDbModeEnabled(),
        profileExclusive: profileDbExclusiveEnabled(),
        retentionGueltig: retention.gueltig,
        retention: retention.gueltig ? retention.wirksam : null,
        tagesdeckel: storageModul.llmDailyCallLimit(),
        understandingReserve: storageModul.llmUnderstandingReserve(),
        vorrangreserveReal: require("./lib/helmut/mandatsklasse").vorrangreserveReal().wert,
        kommunikationGesperrt: riegel.modus() === riegel.MODUS_TESTFENSTER,
        kohortenQuellenGesperrt: !require("./lib/helmut/scheduler")
          .profilQuellenErlaubt({ id: "test-kohorte-a-001" }),
        textnachlaufVersion: 2,
        textnachlaufArbeitsauswahlVersion: 1,
        textnachlaufTestfensterVersion: 1,
        test500PruefaufnahmeVersion: 1,
        test500PruefaufnahmeFensterVersion: 1,
        testKosten: require("./lib/helmut/testkosten-budget").konfiguration(),
        quellenkontext: {
          version: 1, scoring: require("./lib/helmut/scoring").scoringMode(),
          relevanzordnung: require("./lib/helmut/relevanzordnung").relevanzordnungAktiv(),
          koScan: Number(process.env.HELMUT_KO_SCAN_LIMIT || 500),
          lageMax: Number(process.env.HELMUT_LAGE_MAX_VORGAENGE || 12),
          relevanzTage: require("./lib/helmut/briefing-frische").relevanzTage(),
          sourceSafetyStandard: require("./lib/helmut/publication-eligibility").sourceSafetyStandard(),
          atomicLock: require("./lib/helmut/storage").atomicLockEnabled()
        }
      });
    } catch {
      response.writeHead(500, jsonHeaders());
      response.end(JSON.stringify({ ok: false, grund: "laufzeitpruefung-fehlgeschlagen" }));
    }
    return;
  }
  const previewMode = isPreviewMode(url);
  if (shouldRedirectToCanonicalHost(request, url)) {
    url.protocol = "https:";
    url.host = canonicalHost;
    response.writeHead(308, securityHeaders({
      Location: url.toString(),
      "Cache-Control": "no-store"
    }));
    response.end();
    return;
  }

  // Quellenfenster sind wie die bestehenden Cronrouten selbst autorisiert.
  // Vor Session-/Mandatsaufloesung: ausgeschaltete Zusatztermine sowie abgewiesene
  // Fenster duerfen nicht bereits Profile aus der Datenbank lesen.
  if (["/api/cron/crawl", "/api/cron/pipeline"].includes(url.pathname)
      && (quellenArbeitsfenster.aktiv()
        || url.pathname === "/api/cron/crawl" && url.searchParams.get("arbeitsfenster") === "1")) {
    if (!authorizeCron(request, url, response)) return;
    if (!quellenArbeitsfenster.aktiv()) {
      return handleAsync(response, async () => ({ ok: true, uebersprungen: true, grund: "arbeitsfenster-aus" }));
    }
    return handleAsync(response, () => runQuellenArbeitsfenster(url.pathname.endsWith("pipeline") ? "pipeline" : "crawl", null,
      { ganztags: url.pathname === "/api/cron/crawl" && url.searchParams.get("betrieb") === quellenTagesbetrieb.MODUS }));
  }

  if (await serveOriginalAdministration(request, response, url)) return;

  if (url.pathname === "/api/pilot/unlock" && request.method === "POST") {
    // SICHERHEIT: frueher voellig unbegrenzt erratbar (kein Rate-Limit, kein
    // konstantzeitiger Vergleich) — jetzt wie /api/auth/login gedrosselt + timingsafe.
    if (!allowRate(request, "pilot-unlock", 10, 15 * 60 * 1000)) {
      return sendTooManyRequests(response, "Zu viele Versuche. Bitte später erneut.");
    }
    return handleJson(request, response, async (body) => {
      if (!isPilotAccessConfigured()) return { ok: true, configured: false };
      const submittedSecret = String(body.secret || "").trim();
      if (!submittedSecret || !timingSafeEqual(submittedSecret, process.env.PILOT_SECRET)) {
        response.writeHead(401, jsonHeaders());
        response.end(JSON.stringify({ error: "Zugangscode nicht korrekt." }, null, 2));
        return null;
      }
      response.writeHead(200, jsonHeaders({ "Set-Cookie": pilotCookieHeader(process.env.PILOT_SECRET, 30 * 24 * 60 * 60) }));
      response.end(JSON.stringify({ ok: true }, null, 2));
      return null;
    });
  }

  if (url.pathname === "/api/pilot/logout" && request.method === "POST") {
    response.writeHead(200, jsonHeaders({ "Set-Cookie": pilotCookieHeader("", 0) }));
    response.end(JSON.stringify({ ok: true }, null, 2));
    return;
  }

  if (url.pathname === "/api/release/public") {
    // SICHERHEIT/DATENSPARSAMKEIT: bewusst oeffentlich (externes Monitoring ohne
    // Login), aber MANDATSAGNOSTISCH — KEINE Pilot-/Tenant-Konfiguration, keine
    // Mandats-ID und keine Per-Mandant-Metriken. Nur ein globales Bereitschafts-
    // signal (persistenter Speicher aktiv + juengster Crawl frisch). Kein
    // Mandanten-Oracle, keine Rechenverstaerkung durch anonyme Aufrufer.
    return handleAsync(response, async () => {
      const storage = getStorageStatus();
      // Der frueher hier gelesene Blob-Ring (getLatestCrawlRun) friert seit dem
      // Warteschlangenmotor ein; getLatestCrawlActivityAt liest die relationale
      // Motorquittung und faellt nur bei deren Fehlen auf den Blob zurueck.
      const crawlTs = await getLatestCrawlActivityAt().catch(() => null);
      const crawlAgeH = crawlTs ? (Date.now() - new Date(crawlTs).getTime()) / 3600000 : null;
      const storageOk = storage.backend === "supabase";
      const ready = storageOk && crawlAgeH != null && crawlAgeH < 48;
      return { ok: true, ready, storage: storageOk };
    });
  }

  if (url.pathname === "/impressum") {
    return sendImpressumPage(response);
  }

  if (url.pathname === "/privacy" || url.pathname === "/datenschutz") {
    return sendPrivacyPage(response);
  }

  // Umsetzungsnotiz §6: oeffentliche Seite fuer Invite-/Reset-Links. Der Empfaenger
  // hat noch keine Session — die Seite muss deshalb VOR allen Auth-Gates liegen.
  if (url.pathname === "/passwort-setzen") {
    return sendSetPasswordPage(response);
  }

  // Status-Check fuer Live-Gang-Diagnose. SICHERHEIT: urspruenglich ohne Secret
  // ("public"), das machte Config-Recon (welche Provider/Keys gesetzt sind, ob ein
  // Admin existiert) fuer jeden im Internet abrufbar und stiess bei jedem Aufruf
  // einen echten Supabase-Request an. Jetzt wie alle anderen /api/debug/*-Routen
  // hinter HELMUT_ADMIN_SECRET.
  if (url.pathname === "/api/debug/public/status") {
    if (!isDebugSecretOk(request, url)) return sendNotFound(response);
    return handleAsync(response, async () => {
      const storage = getStorageStatus();
      const adminExists = await accounts.adminExists().catch(() => null);
      const testPolitician = await getProfile("test-mdb").catch(() => null);
      let dbReachable = null;
      if (storage.backend === "supabase" && storage.supabaseConfigured) {
        try {
          // Leichtgewichtiger Ping: HEAD auf /rest/v1/ ohne Daten
          const baseUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
          const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
          const resp = await fetch(`${baseUrl}/rest/v1/`, {
            method: "HEAD",
            headers: { apikey: key, Authorization: `Bearer ${key}` }
          });
          dbReachable = resp.ok || resp.status === 200 || resp.status === 404;
        } catch {
          dbReachable = false;
        }
      }
      return {
        timestamp: new Date().toISOString(),
        flags: {
          HELMUT_AUTH_MODE: process.env.HELMUT_AUTH_MODE || "(nicht gesetzt)",
          HELMUT_ADMIN_EMAIL_set: Boolean(process.env.HELMUT_ADMIN_EMAIL),
          HELMUT_ADMIN_PASSWORD_set: Boolean(process.env.HELMUT_ADMIN_PASSWORD),
          HELMUT_STORAGE_BACKEND: process.env.HELMUT_STORAGE_BACKEND || "(nicht gesetzt)",
          SUPABASE_URL_set: Boolean(process.env.SUPABASE_URL),
          SUPABASE_SERVICE_ROLE_KEY_set: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
          AZURE_OPENAI_KEY_set: Boolean(process.env.AZURE_OPENAI_KEY),
          AZURE_OPENAI_DEPLOYMENT: process.env.AZURE_OPENAI_DEPLOYMENT || "(nicht gesetzt)",
          HELMUT_V3_STORE: process.env.HELMUT_V3_STORE || "(nicht gesetzt)",
          HELMUT_V3_MATCHING: process.env.HELMUT_V3_MATCHING || "(nicht gesetzt)",
          HELMUT_V3_LAZY_UNDERSTANDING: process.env.HELMUT_V3_LAZY_UNDERSTANDING || "(nicht gesetzt)",
          HELMUT_V3_OFFICE: process.env.HELMUT_V3_OFFICE || "(nicht gesetzt)",
          HELMUT_UNDERSTANDING_LOCK: process.env.HELMUT_UNDERSTANDING_LOCK || "(nicht gesetzt)",
          HELMUT_LLM_BUDGET_FAIL_CLOSED: process.env.HELMUT_LLM_BUDGET_FAIL_CLOSED || "(nicht gesetzt)",
          DIP_API_KEY_set: Boolean(process.env.DIP_API_KEY),
        },
        storage: { backend: storage.backend, supabaseConfigured: storage.supabaseConfigured },
        db: { reachable: dbReachable },
        accounts: { adminExists },
        testPolitician: { exists: Boolean(testPolitician), id: testPolitician?.id || null }
      };
    });
  }

  // TEMPORAERE DEBUG-ENDPUNKTE (Live-Gang-Diagnose).
  // Kein Auth, kein CSRF — nur durch HELMUT_ADMIN_SECRET + ?secret= gesichert, zusaetzlich
  // ratenbegrenzt (SICHERHEIT: verhindert Brute-Force auf HELMUT_ADMIN_SECRET). Ein
  // frueherer, komplett ungeschuetzter Duplikat-Pfad fuer run-understanding wurde entfernt.
  // Ein Pfad (lage-backfill) hat ein eigenes, weiter unten geprüftes Gate
  // (CRON_SECRET-Gate) und fällt hier bewusst durch.
  const OWN_GATE_DEBUG_PATHS = new Set(["/api/debug/lage-backfill"]);
  if (url.pathname.startsWith("/api/debug/") && !OWN_GATE_DEBUG_PATHS.has(url.pathname)) {
    if (!allowRate(request, "debug-secret", 20, 15 * 60 * 1000)) {
      return sendTooManyRequests(response, "Zu viele Debug-Anfragen. Bitte später erneut.");
    }
    if (isDebugSecretOk(request, url)) {
      return handleDebugRequest(request, response, url);
    }
    return sendNotFound(response);
  }

  const accountAuth = auth.authMode();
  let authUser = null;
  // Der dokumentierte Admin-/Debug-Bypass (HELMUT_ADMIN_SECRET, ersatzweise
  // CRON_SECRET) gilt im gesamten Request einheitlich und wird genau einmal
  // timing-safe geprueft. Auch im Account-Modus erreicht ein gueltiger
  // Bearer-Secret-Weg die Ops-/Debug-Mandatspfade (z.B. /api/ops/status), die
  // sonst nur per Session erreichbar waeren. Ohne gueltiges Secret bleibt es
  // beim Session-Schutz (401) — das ist keine Lockerung fuer normale Nutzer.
  const adminBypass = hasAdminBypass(request, url);

  if (url.pathname === "/api/ops/synthetik500-direkt") {
    return require("./lib/helmut/synthetik-500-direct-entry").handleRequest(request, response, url, { jsonHeaders });
  }

  // Ausschliesslich fuer den zuvor eng festgelegten Berlin-/Brandenburg-Nachweis:
  // kein generischer Profil-Operator, keine URL-Parameter fuer Mandate, standardmaessig
  // ausgeschaltet. Ohne gueltiges Bearer-Secret antwortet der Pfad absichtlich wie
  // ein nicht vorhandener Endpunkt, damit er keine neue Angriffsoberflaeche verraet.
  if (url.pathname === "/api/ops/berlin-brandenburg-nachweis") {
    if (!adminBypass) return sendNotFound(response);
    if (request.method !== "POST") {
      response.writeHead(405, jsonHeaders({ Allow: "POST" }));
      response.end(JSON.stringify({ error: "Dieser Operatorpfad verlangt POST." }, null, 2));
      return;
    }
    return handleJson(request, response, (body) => bbNachweisOperator.ausfuehren(body));
  }

  // Zweiter, ebenso eng begrenzter Operatorpfad: der BE/BB-QUELLEN-CUTOVER. POST-only und
  // ausschliesslich per Bearer-HELMUT_ADMIN_SECRET erreichbar — bewusst KEIN ?secret=-Weg und
  // kein CRON_SECRET-Fallback. Ohne gueltiges Bearer-Secret antwortet der Pfad wie ein nicht
  // vorhandener Endpunkt (404). Der Operator selbst ist standardmaessig AUS
  // (HELMUT_BB_QUELLEN_CUTOVER_OPERATOR, Default 0).
  if (url.pathname === "/api/ops/quellen-cutover-be-bb") {
    const cutoverSecret = String(process.env.HELMUT_ADMIN_SECRET || "");
    const authHeader = String(request.headers.authorization || "");
    const cutoverToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    const cutoverErlaubt = Boolean(cutoverSecret) && Boolean(cutoverToken)
      && timingSafeEqual(cutoverToken, cutoverSecret);
    if (!cutoverErlaubt) return sendNotFound(response);
    if (request.method !== "POST") {
      response.writeHead(405, jsonHeaders({ Allow: "POST" }));
      response.end(JSON.stringify({ error: "Dieser Operatorpfad verlangt POST." }, null, 2));
      return;
    }
    return handleJson(request, response, (body) => bbQuellenCutoverOperator.ausfuehren(body));
  }

  // Die vorhandene Pilotpruefung bleibt vor jeder oeffentlichen Auslieferung.
  if (!accountAuth && !hasPilotAccess(request, url)) {
    if (wantsHtml(request, url)) return sendPilotUnlockPage(response, url);
    return sendPilotUnauthorized(response);
  }
  // Die Shell enthaelt keine Konten oder Mandatsdaten. Auch mit Sessioncookie
  // muss sie bei Datenbankausfall laden; nur die bestehende Assetliste ist frei.
  if (["GET", "HEAD"].includes(request.method)
      && (isAppEntryPath(url.pathname) || isPublicAssetPath(url.pathname))) {
    return sendAppAsset(response, url);
  }

  if (accountAuth) {
    // Account-Modus (Feature-Flag HELMUT_AUTH_MODE=accounts): Login per Session-Cookie
    // statt geteiltem Pilot-Code. Identitaet stammt ausschliesslich aus der Session.
    // Oeffentliche Auth-Endpunkte: ohne bestehende Session erreichbar.
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      return handleAuthLogin(request, response, url);
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return handleAuthLogout(request, response);
    }

    // Invite-/Passwort-Flow (Umsetzungsnotiz §6): oeffentlich, ohne Session erreichbar
    // (die Person HAT noch keine Session). Wie der Login vor dem CSRF-Guard registriert;
    // Schutz: Rate-Limit + einmalige, ablaufende Tokens (im Store nur SHA-256-Hash).
    if (url.pathname === "/api/auth/op03-password" && request.method === "POST" && op03Runtime.localConfigured()) {
      if (!allowRate(request, "set-password", 10, 15 * 60 * 1000)) return sendTooManyRequests(response);
      return handleJson(request, response, async (body) => {
        await op03Transition().complete({ accountId: body.accountId, tokenHash: body.tokenHash, password: body.password });
        return { ok: true };
      });
    }
    if (url.pathname === "/api/auth/set-password" && request.method === "POST") {
      return handleAuthSetPassword(request, response);
    }
    if (url.pathname === "/api/auth/request-reset" && request.method === "POST") {
      return handleAuthRequestReset(request, response);
    }
    if (url.pathname === "/api/auth/password-token"
        && (request.method === "GET" || (request.method === "POST" && op03Runtime.configured()))) {
      return handleAuthPasswordToken(request, response, url);
    }

    // Setup-Diagnose: sensible Felder (E-Mails etc.) nur fuer eingeloggte Admins.
    if (url.pathname === "/api/auth/setup-status") {
      const ctx = await auth.getAuthContext(request).catch(() => null);
      const includeSensitive = ctx?.user?.role === "admin";
      return handleAsync(response, () => accounts.getSetupStatus({ includeSensitive }));
    }

    let ctx;
    try { ctx = await auth.getAuthContext(request, { refresh: url.pathname === "/api/auth/session" }); }
    catch { return sendAuthUnavailable(response); }
    authUser = ctx?.user || null;
    if (ctx?.op03) op03Runtime.bindRequest(ctx.op03);

    if (url.pathname === "/api/auth/session") {
      try { return await handleAuthSession(response, authUser, ctx?.token, ctx?.cookie); }
      catch { return sendAuthUnavailable(response); }
    }

    if (!authUser) {
      // SPA-HTML und oeffentliche Assets ausliefern, damit der Login-Screen laden kann.
      // Cron-Routen schuetzen sich selbst (authorizeCron, fail closed). Jeder andere API-Aufruf: 401.
      const isCron = url.pathname.startsWith("/api/cron/");
      // Ausnahme: der secret-geschuetzte Admin-Bypass (s.o.) faellt zur
      // Mandatsaufloesung unten durch statt in den 401.
      if (url.pathname.startsWith("/api/") && !isCron && !adminBypass) {
        return sendUnauthorized(response);
      }
      // sonst: durchfallen zur statischen Auslieferung / Cron-Routen unten
    }
  }

  if (url.pathname === "/api/admin/op03-transition" && request.method === "POST" && op03Runtime.configured()) {
    if (!requireRoleOr403(response, authUser, "admin")) return;
    if (previewMode) return sendPreviewReadOnly(response);
    if (!hasValidCsrf(request)) return sendCsrfForbidden(response);
    return handleJson(request, response, async (body) => {
      const transition = op03Transition({ userId: authUser.id, token: auth.readCookie(request, auth.SESSION_COOKIE) });
      switch (body.action) {
        case "plan": return transition.plan(body);
        case "prepare": return transition.prepare(body);
        case "issue": {
          const base = op03ResetBase(request);
          const issued = await transition.issueEnrollment({ accountId: body.accountId });
          return { inviteUrl: op03ResetUrl(base, issued, "invite"), expiresAt: issued.expiresAt };
        }
        case "resume": return transition.resume({ accountId: body.accountId });
        case "rollback": return transition.rollback({ accountId: body.accountId });
        default: throw accounts.httpError(400, "Unbekannter OP-03-Vorgang.");
      }
    });
  }

  // Globaler Adminauftrag: keine Mandatsaufloesung und kein Secret-Bypass.
  if (url.pathname === "/api/admin/quellenlauf") {
    if (!requireRoleOr403(response, authUser, "admin")) return;
    const adminstart = require("./lib/helmut/quellen-adminstart");
    if (request.method === "GET") {
      return handleAsync(response, () => adminstart.leseStatus({
        auftragId: url.searchParams.get("auftragId"), tag: url.searchParams.get("tag")
      }));
    }
    if (request.method !== "POST") {
      response.writeHead(405, jsonHeaders({ Allow: "GET, POST" }));
      response.end(JSON.stringify({ error: "Methode nicht erlaubt." })); return;
    }
    if (previewMode) return sendPreviewReadOnly(response);
    if (!hasValidCsrf(request)) return sendCsrfForbidden(response);
    if (quellenAusfuehrungAusgelagert()) return quellenstartAusgelagert(response);
    return handleJson(request, response, async body => {
      if (!adminstart.auftragGueltig(body)) throw accounts.httpError(400, "Ungueltiger Quellenauftrag.");
      // Unerwartete Fehler behalten den bestehenden respondError/recordSystemError-
      // Kanal. Der Client behandelt die unbestaetigte Mutation als unbekannt.
      const result = await runQuellenArbeitsfenster("crawl", body);
      return adminstart.ergebnis(body, result);
    });
  }

  // Mandant-Aufloesung. SICHERHEITSKERN: Im Account-Modus wird politicianId
  // serverseitig aus Session + Assignments bestimmt; das URL-Param dient nur als
  // Auswahl innerhalb erlaubter Mandate, niemals als Berechtigung. Der
  // secret-geschuetzte Admin-Bypass nutzt dieselbe Aufloesung wie im Legacy-Modus;
  // im Legacy-Modus bleibt das bisherige Verhalten erhalten.
  let politicianId;
  let allowedPoliticians = null;
  let mandatswahl = null;
  let mandatVorausgewaehlt = false;
  const requested = url.searchParams.get("politicianId") || url.searchParams.get("profileId");
  if (accountAuth && authUser) {
    allowedPoliticians = await auth.getAllowedPoliticianIds(authUser);
    mandatswahl = auth.waehleMandat(authUser, requested, allowedPoliticians);
    politicianId = mandatswahl.id;
    // Nur der App-Start darf ohne Angabe eines von mehreren erlaubten Mandaten oeffnen. Die Antwort
    // weist das aus; jeder weitere Abruf nennt sein Mandat.
    if (mandatswahl.grund === "auswahl-noetig" && url.pathname === "/api/app/start") {
      politicianId = await defaultPoliticianIdForUser(authUser, allowedPoliticians);
      mandatVorausgewaehlt = Boolean(politicianId);
    }
    // DATENLECK-SCHUTZ: Ein eingeloggter Account-Nutzer OHNE gültiges Mandat darf
    // NIE still auf ein fremdes Mandat fallen. Klarer Zustand statt
    // fremder Daten: API -> 403 (no-mandate); SPA-HTML/Assets fallen durch (Leerzustand).
    if (!politicianId) {
      // BOOTSTRAP-AUSNAHME: Ein Administrator braucht KEIN Mandat, um das System zu
      // betreiben (Nutzer/Zuordnungen anlegen). Auf einem frischen System existiert
      // noch kein Abgeordneter -> defaultPoliticianIdForUser liefert null -> ohne
      // diese Ausnahme sperrte das no-mandate-Gate /api/admin/* aus und der erste
      // Nutzer liesse sich nie anlegen (Henne-Ei). Admin-, Auth- und Konto-Endpunkte
      // sind mandatsunabhaengig und duerfen durch; sie lesen KEINE fremden Mandatsdaten.
      const isAdminUser = authUser && authUser.role === "admin";
      const mandateExemptPath =
        url.pathname.startsWith("/api/admin/") ||
        url.pathname.startsWith("/api/auth/") ||
        url.pathname === "/api/user/notification-settings" ||
        (url.pathname === "/api/feedback" && !auth.mandatsangabe(requested).genannt) ||
        url.pathname === "/api/security/csrf";
      const allowThrough =
        url.pathname.startsWith("/api/cron/") ||
        (isAdminUser && mandateExemptPath) ||
        (mandatswahl.grund === "auswahl-noetig" && MANDATSFREIE_ABRUFE.includes(url.pathname)) ||
        (!url.pathname.startsWith("/api/"));
      if (!allowThrough) {
        if (mandatswahl.grund === "ungueltig") return sendMandatsangabeUngueltig(response);
        if (mandatswahl.grund === "nicht-erlaubt") {
          return sendForbidden(response, "Dieses Mandat ist für Ihr Konto nicht freigegeben.", "mandat-nicht-erlaubt");
        }
        if (mandatswahl.grund === "auswahl-noetig" && url.pathname !== "/api/app/start") return sendMandatsauswahlFehlt(response);
        return sendForbidden(response, "Kein Mandat zugewiesen. Bitte an einen Administrator wenden.", "no-mandate");
      }
      // sonst: statische Auslieferung bzw. mandatsfreier Admin-/Auth-Pfad, kein Fremddaten-Read.
    }
  } else if (!accountAuth || adminBypass) {
    // Legacy-Zugang (geteiltes PILOT_SECRET, keine Accounts) ODER Admin-Bypass im
    // Account-Modus (gueltiges Secret, keine Session): Es gibt KEIN bevorzugtes,
    // konfiguriertes oder geratenes Mandat. Die AKTIVEN Mandate der Datenbank sind die
    // Zugriffsmenge (allgemeine, datenbankbasierte Zugangszuordnung):
    //   * Admin-Bypass (secret-geschuetzt) darf jedes Mandat per ?politicianId waehlen.
    //   * sonst: ?politicianId, falls es ein AKTIVES Mandat benennt; sonst genau EIN
    //     aktives Mandat (ohne Environment-Auswahl); sonst "" -> Auswahl/Leerzustand.
    const angabe = auth.mandatsangabe(requested);
    if (angabe.genannt && !angabe.gueltig && url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/cron/")) {
      return sendMandatsangabeUngueltig(response);
    }
    if (adminBypass) {
      // Admin-Bypass (secret-geschuetzt) darf jedes Mandat waehlen; ohne Parameter
      // greift dieselbe Aufloesung wie fuer normale Zugriffe (einziges aktives Mandat).
      politicianId = angabe.id
        || (await tenantContext.resolveActiveTenant({ deps: { listProfiles: listFullProfiles } })).tenantId;
    } else {
      const resolved = await tenantContext.resolveActiveTenant({ requested, deps: { listProfiles: listFullProfiles } });
      politicianId = resolved.tenantId;
    }
    if (!politicianId) {
      const isCron = url.pathname.startsWith("/api/cron/");
      const isSelectableStart = url.pathname === "/api/app/start";
      // Mandatsbezogene API-Pfade (ausser Cron und dem auswahlfaehigen app/start)
      // erhalten einen klaren Auswahl-/Leerzustand statt eines geratenen Mandanten.
      if (url.pathname.startsWith("/api/") && !isCron && !isSelectableStart) {
        return sendMandateSelectionRequired(response, await activeMandateList());
      }
      // sonst: app/start (Auswahl-Payload unten), Cron (eigene DB-Aufloesung) und
      // statische SPA-Auslieferung fallen durch.
    }
  }

  if (url.pathname === "/api/security/csrf") {
    return sendJson(response, { token: createCsrfToken() });
  }

  if (requiresCsrf(request, url) && !hasValidCsrf(request)) {
    return sendCsrfForbidden(response);
  }

  if (url.pathname === "/api/app/start") {
    // Nutzungs-Tracking: App-Oeffnung erfassen (nicht-blockierend, gedrosselt). Erst nach den Startabfragen,
    // damit die Notiz ihnen keinen der zwei Datenbankplaetze wegnimmt; auch bei gescheitertem Start.
    const notiereOeffnung = () => {
      if (accountAuth && authUser) releaseWartung.verfolge(accounts.recordUserActivity(authUser.id).catch(() => {}));
    };
    return handleAsync(response, async () => {
      try {
        if (!politicianId) {
          // Legacy-Zugang ohne aufloesbaren Einzelmandanten: Auswahl-/Leerzustand
          // (der Account-Modus wird oben bereits per no-mandate abgefangen).
          const mandates = await activeMandateList();
          return { needsMandateSelection: mandates.length > 1 || (mandates.length === 1 && Boolean(requested)),
            empty: mandates.length === 0, mandates };
        }
        const startAt = Date.now();
        const timings = [];
        const timed = async (name, read) => {
          const since = Date.now();
          try { return await read(); }
          finally { timings.push(`${name};dur=${Date.now() - since}`); }
        };
        const profile = await timed("profile", () => activeProfile(politicianId));
        // Nach der unveraenderten Autorisierung und Profilaufloesung sind diese
        // Leser unabhaengig. Alle Promises sofort beobachten, auch bei Teilfehlern.
        const dbStand = dbZaehler.neu();
        const [briefing, tasks, notes] = await dbZaehler.mitZaehler(dbStand, () => Promise.all([
          timed("briefing", () => latestBriefingPayload({ politicianId, profile, url, previewMode, compact: true, zeiten: timings, tagesansichten: false })),
          timed("tasks", () => getTasks(profile.id)),
          timed("notes", () => getUserNotes(profile.id))
        ]));
        timings.push(...dbZaehler.serverTiming(dbStand));
        // Ausschliesslich feste Phasennamen und Millisekunden, keine Inhalte/IDs.
        // Gesamtzeit ab Profilabruf; Sitzungspruefung und Netztransfer liegen davor/danach.
        timings.push(`start;dur=${Date.now() - startAt}`);
        response.setHeader("Server-Timing", timings.join(", "));
        return {
          // Onboarding-Freigabe (Audit-Fix 2026-07): das Profil traegt seinen
          // Pflichtfeld-/Freigabestatus (additiv; wird beim Speichern ignoriert).
          profile: { ...profile, profilValidierung: validateProfile(profile) },
          briefing,
          tasks,
          notes,
          aiStatus: {
            enabled: isAiEnabled(),
            model: activeModelName()
          },
          // Umsetzungsnotiz §9: echte Build-Version an den Client durchreichen
          // (Profil-Footer zeigt sie statt der toten "Version 1.0").
          version: ASSET_VERSION,
          ...(mandatVorausgewaehlt ? { mandatVorausgewaehlt: true } : {})
        };
      } finally { notiereOeffnung(); }
    });
  }

  if (url.pathname === "/api/profile/current") {
    if (request.method === "GET") {
      return handleAsync(response, async () => {
        const p = await activeProfile(politicianId);
        return { ...p, profilValidierung: validateProfile(p) };
      });
    }
    if (request.method === "POST" || request.method === "PATCH") {
      if (previewMode) return sendPreviewReadOnly(response);
      // Onboarding-Freigabe (Audit-Fix 2026-07): Speichern bleibt tolerant
      // (kein hartes Abweisen), aber fehlende Pflichtangaben werden dem Nutzer
      // MITGETEILT statt still ignoriert — die Antwort traegt den vollstaendigen
      // Validierungsstatus (state/fehlende Felder/Erklaerung).
      return handleJson(request, response, async (eingabe) => {
        // Der OP-03-Speicherweg weist fremde Felder selbst ab; sonst gilt die Erlaubnisliste.
        const scopedProfile = op03Runtime.currentSession() ? await activeProfile(politicianId) : null;
        const body = accountAuth && !scopedProfile && authUser?.role !== "admin" ? nurKundenfelder(eingabe) : eingabe;
        const normalized = await normalizeProfile(body, politicianId, scopedProfile);
        const saved = scopedProfile
          ? await require("./lib/helmut/storage").saveOp03ProfilePreferences(scopedProfile, normalized, body)
          : await saveProfile(normalized);
        return { ...saved, profilValidierung: validateProfile(saved) };
      });
    }
  }

  if (url.pathname === "/api/profile/demo") {
    if (!hasAdminBypass(request, url)) return sendNotFound(response);
    if (request.method === "GET") return handleAsync(response, () => activeProfile(politicianId));
    if (request.method === "POST" || request.method === "PATCH") {
      return handleJson(request, response, async (body) => saveProfile(await normalizeProfile(body, politicianId)));
    }
  }

  if (url.pathname === "/api/briefing/latest") {
    return handleAsync(response, async () => {
      const profile = await activeProfile(politicianId);
      return latestBriefingPayload({ politicianId, profile, url, previewMode, compact: isCompactResponse(url) });
    });
  }

  if (url.pathname === "/api/briefing/run") {
    if (previewMode) return sendPreviewReadOnly(response);
    return handleAsync(response, async () => {
      // V3: das Briefing entsteht bei jedem Lesen frisch aus den aktuellen
      // Knowledge Objects (Decision Engine, 0 KI) — kein separater V2-Erzeugungslauf.
      // Der Daten-Refresh (Crawl -> Understanding) läuft über /api/pipeline/run bzw. Cron.
      const profile = await activeProfile(politicianId);
      return latestBriefingPayload({ politicianId, profile, url, previewMode, compact: isCompactResponse(url) });
    });
  }

  if (url.pathname === "/api/crawl/run") {
    if (previewMode) return sendPreviewReadOnly(response);
    if (quellenAusfuehrungAusgelagert()) return quellenstartAusgelagert(response);
    return handleAsync(response, async () => {
      const latest = await getLatestCrawlRun();
      const forced = isForcedPilotRun(request, url) || hasAdminBypass(request, url);
      if (!forced && isRecent(latest?.createdAt, manualRunMinIntervalMs)) {
        return {
          ...latest,
          skippedReason: "Quellen wurden gerade erst geprüft. Helmut nutzt den letzten Lauf, um unnötige Last zu vermeiden."
        };
      }
      // Betreiber-Override: wer den 10-min-Frischeschutz bewusst umgeht, umgeht
      // auch den Google-Cooldown/Abstands-Schutz (Google-News-Härtung).
      return runSourceCrawl(politicianId, { force: forced });
    });
  }

  if (url.pathname === "/api/pipeline/run") {
    if (previewMode) return sendPreviewReadOnly(response);
    if (quellenAusfuehrungAusgelagert()) return quellenstartAusgelagert(response);
    return handleAsync(response, async () => {
      // V3-Pipeline: der Crawl speist die V3-Tabellen (raw_documents) und triggert
      // die V3-Engines (Understanding/Matching/Decision) über runSourceCrawl.
      // Kein V2-Briefing-Lauf mehr. Das Briefing liest der Client danach frisch aus V3.
      const latestCrawl = await getLatestCrawlRun();
      const forcedPipeline = isForcedPilotRun(request, url) || hasAdminBypass(request, url);
      if (!forcedPipeline && isRecent(latestCrawl?.createdAt, manualRunMinIntervalMs)) {
        return {
          ...latestCrawl,
          skippedReason: "Pipeline wurde gerade erst ausgeführt. Helmut nutzt den letzten Lauf."
        };
      }
      // Betreiber-Override wie bei /api/crawl/run (siehe dort).
      // ZEITBUDGET (Betriebsbefund 2026-07-27): auch dieser manuelle Pfad lief ohne
      // Zeitgrenze und endete am 2026-07-26, 22:09 UTC mit HTTP 504 nach 300s.
      // Gleiche Grenze wie die Crons; runSourceCrawl ist intern selbst budgetiert.
      return withTimeout(runSourceCrawl(politicianId, { force: forcedPipeline }), 280000, "pipeline-run")
        .catch((error) => ({ ok: false, bounded: true, reason: "pipeline-run-timeout", error: error && error.message }));
    });
  }

  // C11c: Buero-Engine (C9) — KI-Kommunikations-Output pro Vorgang + Kanal generieren.
  // POST { vorgangId, outputType } -> { content, channel, cached }
  // Setzt understanding_status='complete' voraus (Guard in generateOfficeOutput).
  // Hinter HELMUT_V3_OFFICE + HELMUT_V3_STORE; userId aus Auth-Session.
  if (url.pathname === "/api/office/generate" && request.method === "POST") {
    if (previewMode) return sendPreviewReadOnly(response);
    return handleJson(request, response, async (body) => {
      const vorgangId = String(body.vorgangId || "").trim();
      const outputType = String(body.outputType || "").trim();
      if (!vorgangId) throw accounts.httpError(400, "vorgangId ist erforderlich.");
      if (!outputType) throw accounts.httpError(400, "outputType ist erforderlich.");
      if (!isValidChannel(outputType)) throw accounts.httpError(400, `Unbekannter outputType: ${outputType}`);
      const userId = politicianId;
      if (op03Runtime.currentSession()) {
        // Altzeilen belegen weder den aktuellen Profilstand noch die Quellenfassung.
        // Der reguläre Büropfad bestätigt den aktuellen Anlass erneut.
        return { skipped: true, reason: isOfficeEnabled() ? "ko-not-ready" : "office-disabled" };
      }
      const ko = await getKnowledgeObjectByVorgang(vorgangId);
      // Auch ein bereits gespeicherter Entwurf entsteht aus dem Vorgang und folgt dessen Quellenrechten.
      const [zeigbar = null] = ko ? await require("./lib/helmut/publication-eligibility").filterCandidates(storageModul,
        await storageModul.listKnowledgeObjectsByIds([ko.id], { mitQuellenrechten: true })) : [];
      return generateOfficeOutput(userId, vorgangId, outputType, zeigbar);
    });
  }

  if (url.pathname === "/api/lage/check") {
    if (previewMode) return sendPreviewReadOnly(response);
    return handleAsync(response, async () => {
      const latest = await getLatestLageCheck(politicianId);
      if (!isForcedPilotRun(request, url) && !hasAdminBypass(request, url) && isRecent(latest?.checkedAt || latest?.createdAt, manualRunMinIntervalMs)) {
        return {
          ...latest,
          skippedReason: "Die Lage wurde gerade erst geprüft. Helmut nutzt den letzten Lage-Check."
        };
      }
      return runLageCheck(politicianId);
    });
  }

  // Derselbe gespeicherte Lage-Stand wie beim Appstart. GET erzeugt keine KI.
  if (url.pathname === "/api/lage/briefing") {
    return handleAsync(response, async () => {
      const profile = await activeProfile(politicianId);
      const briefing = await latestBriefingPayload({ politicianId, profile, url });
      return briefing.lageBriefing;
    });
  }

  if (url.pathname === "/api/pipeline/debug") {
    return handleAsync(response, async () => {
      const report = await getLatestPipelineDebugReport(politicianId);
      if (report) return report;
      return {
        status: "Noch kein Pipeline-Debug-Bericht vorhanden.",
        hint: "Starte ein Briefing oder die Pipeline, damit Helmut einen Debug-Bericht speichert."
      };
    });
  }

  if (url.pathname === "/api/radar/archive") {
    if (request.method === "GET" && url.searchParams.get("aktuell") === "1") {
      if (previewMode) return sendPreviewReadOnly(response);
      return handleAsync(response, async () => liesTagesradar(await activeProfile(politicianId)));
    }
    return handleAsync(response, async () => getRadarArchive(await activeProfile(politicianId), Number(url.searchParams.get("days") || 92)));
  }

  if (url.pathname === "/api/ai/status") {
    return sendJson(response, {
      enabled: isAiEnabled(),
      model: activeModelName(),
      backend: process.env.AZURE_OPENAI_KEY ? "azure-eu" : "openai"
    });
  }

  if (url.pathname === "/api/push/public-key") {
    return sendJson(response, pushStatus());
  }

  if (url.pathname === "/api/push/subscribe" && request.method === "POST") {
    if (previewMode) return sendPreviewReadOnly(response);
    return handleJson(request, response, async (body) => {
      const status = pushStatus();
      if (!status.enabled) {
        response.writeHead(503, jsonHeaders());
        response.end(JSON.stringify(status, null, 2));
        return null;
      }
      const saved = await savePushSubscription(politicianId, body.subscription || body, {
        userAgent: request.headers["user-agent"] || "",
        userId: authUser?.id || null
      });
      return { ok: true, id: saved.id };
    });
  }

  if (url.pathname === "/api/push/unsubscribe" && request.method === "POST") {
    if (previewMode) return sendPreviewReadOnly(response);
    return handleJson(request, response, async (body) => removePushSubscription(politicianId, body.endpoint));
  }

  if (url.pathname === "/api/push/test" && request.method === "POST") {
    if (previewMode) return sendPreviewReadOnly(response);
    return handleAsync(response, async () => {
      const result = await sendPushToPolitician(politicianId, {
        type: "daily_briefing_ready",
        title: "Helmut ist bereit.",
        body: "Push funktioniert. Ihr Morgenbriefing kann Sie künftig aktiv erreichen.",
        url: "/"
      });
      if (result.ok !== true && result.skipped !== true) {
        // Kein HTTP-200-Erfolg fuer einen fehlgeschlagenen oder nicht
        // quittierten Versand; die dauerhafte Reservierung bleibt erhalten.
        const fehler = new Error(result.reason || "push-test-fehlgeschlagen");
        fehler.statusCode = 502;
        throw fehler;
      }
      return result;
    });
  }

  if (url.pathname === "/api/user/notification-settings" && request.method === "PATCH") {
    if (!authUser) return sendUnauthorized(response);
    return handleJson(request, response, async (body) => {
      const session = op03Runtime.currentSession();
      if (session) {
        const notificationSettings = await op03Runtime.createRuntime().notificationSettings(session.accessToken, body);
        return { ok: true, notificationSettings };
      }
      const updated = await accounts.updateUser(authUser.id, { notificationSettings: body });
      return { ok: true, notificationSettings: updated.notificationSettings };
    });
  }

  if (url.pathname === "/api/storage/status") {
    return sendJson(response, getStorageStatus());
  }

  if (url.pathname === "/api/privacy/export" && request.method === "GET") {
    // SICHERHEIT (Review-Fix): Der Art.-15/20-Export umfasst Konto-, Sitzungs-,
    // Zuweisungs- und Audit-Metadaten (inkl. IPs) des Mandats — also auch Daten
    // Dritter (Admin/Referent). Betroffener ist der Mandatsträger. Im Account-Modus
    // darf daher nur der Inhaber (abgeordneter mit diesem politicianId) oder ein
    // Admin exportieren; im Legacy-Pilotmodus unverändert.
    if (accountAuth) {
      const isOwner = authUser && authUser.role === "abgeordneter" && authUser.politicianId === politicianId;
      const isAdmin = authUser && authUser.role === "admin";
      if (!isOwner && !isAdmin) {
        return sendForbidden(response, "Nur der Mandatsinhaber oder ein Administrator darf die Mandatsdaten exportieren.", "privacy-export-forbidden");
      }
    }
    if (mandatsbezugUnklar(mandatswahl, requested)) return sendMandatsauswahlFehlt(response);
    return handleAsync(response, async () => {
      const result = kiKennzeichnung.kennzeichneAuskunft(await exportProfileData(politicianId));
      // DSGVO-Audit-Trail (Audit-Fix 2026-07): Export/Loeschung werden mit
      // minimalen Metadaten protokolliert (keine Inhalte).
      if (!op03Runtime.currentSession()) {
        await accounts.recordAudit({ action: "privacy.export", politicianId, ip: auth.clientIp(request) }).catch(() => {});
      }
      return result;
    });
  }

  if (url.pathname === "/api/privacy/delete" && request.method === "POST") {
    if (previewMode) return sendPreviewReadOnly(response);
    // SICHERHEIT (Review-Fix): Die Löschung entfernt seit der Auth-Kaskade auch
    // das KONTO des Mandatsträgers (deleteAuthDataForPolitician: Konto/Sessions/
    // Zuweisungen des politicianId). Ein zugewiesener REFERENT darf das Mandat
    // NICHT löschen — sonst könnte er den MdB aussperren. Im Account-Modus nur
    // der Mandatsinhaber (abgeordneter mit genau diesem politicianId) oder ein
    // Admin. Im Legacy-Pilotmodus (keine Rollen) bleibt das bisherige
    // Ein-Mandats-Verhalten (der Pilotcode = Vollzugriff auf das eine Mandat).
    if (accountAuth) {
      const isOwner = authUser && authUser.role === "abgeordneter" && authUser.politicianId === politicianId;
      const isAdmin = authUser && authUser.role === "admin";
      if (!isOwner && !isAdmin) {
        return sendForbidden(response, "Nur der Mandatsinhaber oder ein Administrator darf die Mandatsdaten löschen.", "privacy-delete-forbidden");
      }
    }
    if (mandatsbezugUnklar(mandatswahl, requested)) return sendMandatsauswahlFehlt(response);
    return handleJson(request, response, async (body) => {
      if (String(body.confirm || "").trim() !== "DELETE") {
        response.writeHead(400, jsonHeaders());
        response.end(JSON.stringify({ error: "Deletion requires confirm: DELETE" }, null, 2));
        return null;
      }
      if (op03Runtime.currentSession()) {
        throw accounts.httpError(409, "Vor der Löschung muss der OP-03-Zugang kontrolliert zurückgenommen werden.");
      }
      if (op03Runtime.configured()) await accounts.ensureMandateDeletable(politicianId);
      const result = await deleteProfileData(politicianId);
      // Die Betriebsquittung darf nach der Kaskade keine gelöschten
      // Mandats- oder Verbindungsdaten neu anlegen.
      const auditStatus = result?.loeschstatus === "wartet-auf-mandatsarbeit"
        ? "wartet auf Mandatsarbeit"
        : "TEILWEISE FEHLGESCHLAGEN — Nacharbeit noetig";
      await accounts.recordAudit({
        action: "privacy.delete",
        detail: result?.ok ? "vollstaendig" : auditStatus
      }).catch(() => {});
      return result;
    });
  }

  if (url.pathname === "/api/ops/status") {
    return handleAsync(response, async () => {
      const profile = await activeProfile(politicianId);
      const latestCrawl = await getLatestCrawlRun();
      const latestLageCheck = await getLatestLageCheck(politicianId);
      // V3: Ops liest das frisch aus Knowledge Objects erzeugte Briefing (kein V2-Blob).
      const v3Briefing = await buildV3Briefing(profile, politicianId);
      const latestDebug = await getLatestPipelineDebugReport(politicianId);
      const latestCompleteKoAt = await getLatestCompleteKnowledgeObjectAt();
      const storage = getStorageStatus();
      const storeSummary = await getStoreSummary(politicianId);
      const evidenceQuality = sourceEvidenceQuality(v3Briefing);
      const learning = buildLearningProfile(await getInteractions(politicianId));
      const motorQuality = v3BriefingQuality(v3Briefing, evidenceQuality);
      const readiness = pilotReadiness(latestCrawl, v3Briefing, storage, evidenceQuality, latestLageCheck, latestCompleteKoAt);
      const backend = backendHealth(latestCrawl, v3Briefing, latestDebug, storage, storeSummary, evidenceQuality, motorQuality, learning, latestLageCheck, latestCompleteKoAt);
      return {
        status: operationalStatus(latestCrawl, v3Briefing, storage, latestLageCheck, latestCompleteKoAt),
        backend,
        readiness,
        learning,
        evidenceQuality,
        storage,
        store: storeSummary,
        tenant: tenantStatus(politicianId),
        ai: {
          enabled: isAiEnabled(),
          model: activeModelName()
        },
        push: {
          ...pushStatus(),
          publicKey: pushStatus().enabled ? "configured" : ""
        },
        crawl: latestCrawl || null,
        lageCheck: latestLageCheck || null,
        briefing: v3Briefing ? {
          engine: "v3",
          status: v3Briefing.status,
          generatedAt: v3Briefing.generatedAt,
          available: Boolean(v3Briefing.available),
          itemCount: Array.isArray(v3Briefing.items) ? v3Briefing.items.length : 0,
          recommendationCount: Array.isArray(v3Briefing.personalizedRecommendations) ? v3Briefing.personalizedRecommendations.length : 0,
          situationalCount: Array.isArray(v3Briefing.situationalBriefing) ? v3Briefing.situationalBriefing.length : 0,
          quality: motorQuality,
          datenmotor: motorQuality
        } : null,
        cron: {
          timezone: "Europe/Berlin",
          crawlTimes: ["06:00", "18:00", "22:00"],
          briefingTimes: ["07:00"],
          lageCheckTimes: ["12:00"],
          note: "Die angezeigten Zeiten sind Richtwerte. Ausführungen sind anhand der Betriebsquittungen prüfbar."
        },
        protection: {
          manualRunMinIntervalMinutes: Math.round(manualRunMinIntervalMs / 60000),
          communicationDraftsPerHour: 18,
          adminBypassConfigured: Boolean(process.env.HELMUT_ADMIN_SECRET || process.env.CRON_SECRET),
          pilotAccessConfigured: isPilotAccessConfigured()
        }
      };
    });
  }

  if (url.pathname === "/api/release/check") {
    return handleAsync(response, () => computeReleaseCheck(politicianId));
  }

  if (url.pathname === "/api/communication/generate" && request.method === "POST") {
    if (previewMode) return sendPreviewReadOnly(response);
    if (!allowRate(request, "communication", 18, 60 * 60 * 1000)) return sendTooManyRequests(response, "Zu viele Kommunikationsentwürfe in kurzer Zeit.");
    return handleJson(request, response, async (body) => {
      // Old clients used this mutation automatically on office navigation.
      // Reject those requests before profile reads, budget reservation or AI.
      if (body.office === true && body.userInitiated !== true) return {
        aiEnabled: false, degraded: true, fallbackReason: "entwurf-nicht-beauftragt", text: "",
        sourceNote: "Wählen Sie ein Format und beauftragen Sie die Erstellung ausdrücklich."
      };
      const scoped = op03Runtime.currentSession();
      const anlassFehlt = () => ({ aiEnabled: false, degraded: true, fallbackReason: "anlass-nicht-verfuegbar", text: "",
        sourceNote: "Der angezeigte Quellenstand ist nicht mehr eindeutig bestätigt." });
      if (scoped && body.office !== true) return anlassFehlt();
      const [commProfile, interactions] = await Promise.all([activeProfile(politicianId), getInteractions(politicianId)]);
      let decision = body.decision;
      let recheckOffice;
      if (body.office === true) {
        const requested = body.decision || {};
        const identity = (value, camel, snake) => {
          const a = String(value?.[camel] || "").trim(), b = String(value?.[snake] || "").trim();
          return a && b && a !== b ? "" : a || b;
        };
        const vorgangId = identity(requested, "vorgangId", "vorgang_id");
        const koId = identity(requested, "knowledgeObjectId", "knowledge_object_id");
        // Derselbe tagesgebundene Leseweg wie beim Appstart. Neu auflösen
        // und mit der angezeigten Fassung vergleichen, bevor Kosten entstehen.
        const current = vorgangId && koId && /^[a-f0-9]{64}$/.test(requested.bueroQuellenbindung || "")
          ? await latestBriefingPayload({ politicianId, profile: commProfile, tagesansichten: false }) : null;
        const matches = (current?.officeTopics || []).filter(item => item.vorgangId === vorgangId
          && item.knowledgeObjectId === koId && item.bueroQuellenbindung === requested.bueroQuellenbindung
          && ["Sofort reagieren", "Beobachten"].includes(item.decision));
        if (matches.length !== 1) return anlassFehlt();
        decision = matches[0];
        if (scoped) {
          const P = require("./lib/helmut/publication-eligibility");
          const B = require("./lib/helmut/briefing-speicher");
          const policy = P.current();
          const source = decision.primarySource;
          // Eine einzelne Quelle genügt bei aktiven vorgangsweiten Sperren nicht.
          if (policy.hash || !P.sourceSafetyStandard(policy) || !source?.documentId
            || !commProfile.updatedAt || decision.bueroProfilRevision !== commProfile.updatedAt
            || current?.gespeicherterNachweis?.profilHash !== B.profilHash(commProfile)) return anlassFehlt();
          recheckOffice = async () => {
            if (!P.sourceSafetyStandard(P.current())) return false;
            const proof = await storageModul.getOp03OfficeOriginal(politicianId,
              { vorgangId, documentId: source.documentId, url: source.url, profileUpdate: commProfile.updatedAt });
            P.assertSame(policy);
            return require("./lib/helmut/op03-buero-beleg").pruefe({ mandateId: politicianId, officeItem: decision, beleg: proof });
          };
          if (!await recheckOffice()) return anlassFehlt();
        } else {
          // Ein neuer Korpusstand darf keinen Entwurf zur überholten Fassung starten.
          const aktuell = require("./lib/helmut/buero-auswahl").ansicht(
            await buildV3Briefing(commProfile, politicianId), new Date());
          if (!aktuell.some(item => item.vorgangId === vorgangId && item.knowledgeObjectId === koId
            && item.bueroQuellenbindung === requested.bueroQuellenbindung)) return anlassFehlt();
        }
      }
      const generate = () => generateCommunicationDraft({
        prompt: String(body.prompt || "").slice(0, 1200),
        channel: body.channel,
        decision,
        profile: commProfile,
        learningProfile: buildLearningProfile(interactions),
        office: body.office === true
      });
      const result = await (scoped ? op03Runtime.withApprovedOffice(politicianId, recheckOffice, generate) : generate());
      if (scoped && (result.fallbackReason === "op03-buero-beleg-geaendert"
        || result.aiEnabled && !await recheckOffice())) return anlassFehlt();
      // Nur der Pruefwert, nie der Text. Er folgt Auskunft, Loeschung und Obergrenze des Protokolls; ohne Ablage bleibt der Entwurf nutzbar.
      if (result.aiEnabled && result.text && !scoped) await accounts.recordAudit({ action: "ki.text", userId: authUser?.id || null,
        politicianId, detail: kiKennzeichnung.pruefwert(result.text) })
        .catch(() => console.warn("[ki-kennzeichnung] Pruefwert nicht gespeichert"));
      return body.office === true ? { ...result, bueroQuellenbindung: decision.bueroQuellenbindung } : result;
    });
  }

  if (url.pathname === "/api/learning/status") {
    return handleAsync(response, async () => buildLearningProfile(await getInteractions((await activeProfile(politicianId)).id)));
  }

  if (url.pathname === "/api/cron/crawl") {
    if (!authorizeCron(request, url, response)) return;
    // Mandate kommen aus der Datenbank (kein Request-/Code-Default): siehe runCronForTenants.
    // ZEITBUDGET (Betriebsbefund 2026-07-27): dieser Pfad war der EINZIGE Cron ohne
    // jede Zeitgrenze — sein Geschwisterpfad /api/cron/pipeline hat beide seit je.
    // Folge: am 2026-07-27, 04:01 UTC endete er mit HTTP 504 nach 300s, und die
    // Quellen-Telemetrie am Ende von runSourceCrawl wurde nie geschrieben. Jetzt
    // identisch begrenzt: der Cron antwortet IMMER, der interne Fortschritt ist
    // idempotent und selbst zeitbudgetiert.
    return handleAsync(response, async () => {
      const t0 = Date.now();
      // R-6: die Laufkennung entsteht HIER, damit der Timeout-Catch denselben Lauf
      // vermerken kann, den runCronForTenants persistent fortschreibt.
      const laufId = helmutRunId("cron-crawl", t0);
      // OP-25 K1: `cronSchwererPfad` ist ohne `HELMUT_CRON_GLOBALPHASE` exakt der bisherige
      // Aufruf `runCronForTenants("crawl", (t) => runSourceCrawl(t), …)` — Default AUS.
      const result = await require("./lib/helmut/quellenarchitektur/cron-abdeckung").runQuellenCronMitAbdeckung(() => withTimeout(
        cronSchwererPfad("crawl", { deadlineMs: 270000, runId: laufId, startedMs: t0 }),
        280000,
        "cron-crawl"
      ).catch(async (error) => {
        const vermerk = await markiereAeusseresCronTimeout("crawl", laufId, t0);
        return {
          ok: false, bounded: true, reason: "crawl-timeout", error: error && error.message,
          lauf: { laufId, timeoutVermerkGespeichert: Boolean(vermerk && vermerk.ok) }
        };
      }), { runId: laufId, cronName: "crawl", deadlineAt: t0 + 290000 });
      console.log(`[cron/crawl] ${Date.now() - t0}ms tenants=${result && result.tenants} bounded=${Boolean(result && result.bounded)} lauf=${laufId}`);
      return result;
    });
  }

  if (url.pathname === "/api/cron/morning-briefing") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      const t0 = Date.now();
      const ganztags = url.searchParams.get("betrieb") === quellenTagesbetrieb.MODUS;
      // SICHTBARER STARTBELEG: ein hart abgebrochener Lauf (Serverless-504,
      // Zeitlimit) hinterliess bisher GAR KEINE Zeile. Am 06.12.2026 blieb so
      // unbelegt, ob der 07:20-Termin ueberhaupt zugestellt wurde. Der Startbeleg
      // ist relational-nativ und wird von der Endquittung desselben runId
      // ueberschrieben; er kostet keinen Blob-Schreibvorgang.
      const morgenRunId = helmutRunId("briefing-morning", t0);
      const startBeleg = await recordProcessRunStart({
        process: "briefing-morning", runId: morgenRunId, mode: "cron", location: helmutExecLocation(),
        startedAt: new Date(t0).toISOString()
      });
      if (!startBeleg.ok && !startBeleg.uebersprungen) {
        console.error(`[cron/morning-briefing] STARTBELEG-NICHT-GESPEICHERT run=${morgenRunId}`);
      }
      if (ganztags && !quellenTagesbetrieb.ausgabeFaellig("briefing", t0)) {
        // Ein uebersprungenes Ausgabefenster ist sichtbar, nicht still: die beiden
        // Crontermine liegen dicht beieinander, ein Ausfall soll nachvollziehbar sein.
        console.log(`[cron/morning-briefing] uebersprungen grund=kein-berliner-ausgabefenster at=${new Date(t0).toISOString()}`);
        // Auch der bewusste Skip erhaelt seine Quittung (status "blocked", kein
        // Fehler): ohne sie ist spaeter nicht unterscheidbar, ob der Termin nicht
        // zugestellt oder ordnungsgemaess uebersprungen wurde.
        const skipBeleg = await recordProcessRun({
          process: "briefing-morning", runId: morgenRunId, mode: "cron", location: helmutExecLocation(),
          startedAt: new Date(t0).toISOString(), finishedAt: new Date().toISOString(),
          durationMs: Date.now() - t0, status: "blocked", reason: "kein-berliner-ausgabefenster"
        });
        if (!skipBeleg.ok) console.error(`[cron/morning-briefing] LAUFTELEMETRIE-NICHT-GESPEICHERT run=${morgenRunId} grund=kein-berliner-ausgabefenster`);
        return { ok: true, uebersprungen: true, grund: "kein-berliner-ausgabefenster" };
      }
      const quellenBis = ganztags ? quellenTagesbetrieb.zeiten(t0).redaktionsschluss : null;
      let quellenkatalog;
      const leseQuellenkatalog = () => (quellenkatalog ||= storageModul.listSourceArchitectureRows());
      // ALLE aktiven Mandate isoliert (kein Flag, kein bevorzugtes/geratenes Mandat):
      // jedes Mandat erhaelt seinen Morgen-Build + Push. 0 KI (reine Lese-Transformation);
      // Push nur bei echtem Inhalt; deaktivierte Profile werden uebersprungen.
      const berlinTag = briefingFrische.berlinTagKey(new Date(t0));
      const summary = await runCronForTenants("morning-briefing", async (tenantId) => {
        const profile = await activeProfile(tenantId);
        const val = validateProfile(profile);
        if (val.disabled) return { skipped: true, reason: "profil-deaktiviert" };
        // --- FRISCHEVERTRAG, Schritt 1: Fenster bestimmen ---------------------
        // Nur ein inhaltlich gebundener Abschluss pinnt das heutige Fenster.
        // Ein technisch gespeicherter Gap konsumiert keine Meldungen; echte
        // Abschluesse behalten fuer Wiederholungen exakt ihr bestehendes Fenster.
        const { heutiger, fenster } = briefingFrische.vertragAktiv()
          ? await briefingLauf.fensterFuerMorgen(storageModul, profile, berlinTag, { jetzt: new Date(t0), redaktionsschluss: ganztags })
          : { heutiger: { lauf: null, fehler: "vertrag-aus" }, fenster: null };
        const eingang = paketKandidateneingang(tenantId);
        const briefing = await withTimeout(buildV3Briefing(profile, tenantId,
          { frischeFenster: fenster, quellenBis, leseQuellenkatalog, ...eingang }), 60000, "cron-briefing-build")
          .catch((error) => {
            // P29-2 (06.12.2026): Nur ein ECHTER Zeitlimit-Abbruch ist ein Timeout.
            // Bisher trug JEDER geworfene Baufehler das Label "build-timeout" — auch
            // ein Speicher-/Transportfehler (Supabase 521/503) mitten im Bau. Das
            // verdeckte die echte Stoerung in Kundenantwort und Telemetrie und machte
            // einen 34-Sekunden-Lauf wie einen 60-Sekunden-Abbruch aussehen.
            const meldung = (error && error.message) || "";
            const reason = /^Timeout nach \d+ms:/.test(meldung) ? "build-timeout"
              : (/^(?:Supabase storage failed \(\d{3}\):|Supabase storage timed out after \d+ms:|Supabase request deadline exceeded)/.test(meldung)
                ? "store-error" : "build-error");
            // Ohne den echten Text bleibt jede spaetere Ursachenklaerung offen. Die
            // Meldung (max. 200 Zeichen) geht deshalb in Log UND Mandatsantwort.
            console.error(`[cron/morning-briefing] BAUFEHLER mandat=${tenantId} reason=${reason} meldung=${meldung.slice(0, 200) || "(leer)"}`);
            return { available: false, reason, error: meldung.slice(0, 300), items: [], personalizedRecommendations: [], personMentions: [] };
          });
        // P29-1: ein Timeout ist KEIN Erfolg. Der Befund wird in die Mandats-
        // antwort gehoben, damit die Fairness-Buchfuehrung ihn sieht
        // (cron-fairness.ergebnisFehlgeschlagen): kein erfundener letzter
        // Erfolg, keine faelschlich zurueckgesetzte Fehlerserie.
        const buildTimeout = Boolean(briefing && briefing.reason === "build-timeout");
        const speicherfehler = Boolean(briefing && ["store-error", "v3-store-disabled"].includes(briefing.reason));
        // Jeder gescheiterte Bau sperrt Lage-Ansicht und Paket: ein Teilpaket oder
        // eine leere Lage darf niemals als Erfolg durchgehen.
        const buildFehler = buildTimeout || speicherfehler || Boolean(briefing && briefing.reason === "build-error");
        // Dieser reine Lesebau ist endgültig gescheitert, bevor Paket oder Push
        // begonnen haben. Bei einem Zeitlimit kann die Arbeit noch laufen.
        const bauAbgebrochen = buildFehler && !buildTimeout;
        const morgenversorgung = require("./lib/helmut/morgenversorgung");
        // Die vollstaendige Lageansicht wird einmal im Hintergrund gebunden.
        // Sie darf hier nur vorhandene gepruefte Texte/Karten lesen, keine KI.
        let lageAnsichtOffen = false;
        const lageAnsicht = !buildFehler
          ? await withTimeout(buildLageBriefing(profile, { politicianId: tenantId, cacheOnly: true, quellenBis, ...eingang }), 15000, "morgen-lage-ansicht")
            .catch(error => {
              lageAnsichtOffen = /^Timeout nach \d+ms: morgen-lage-ansicht$/.test(error?.message || "");
              return null;
            }) : null;
        const paket = !buildFehler
          ? await morgenversorgung.speicherePaket({ profile, userId: tenantId, briefing,
            lageAnsicht, storage: storageModul, tag: berlinTag, now: new Date() })
            .catch((error) => {
              // Der echte Grund darf nicht hinter einem Sammeltext verschwinden.
              const grund = (error && error.message) || "morgenpaket-nicht-bestaetigt";
              console.error(`[cron/morning-briefing] MORGENPAKET NICHT BESTAETIGT mandat=${tenantId} tag=${berlinTag} grund=${grund}`);
              return { beleg: { tag: berlinTag, gespeichert: false, verifiziert: false,
                vollstaendig: false, fehler: grund } };
            })
          : null;
        const paketFehler = Boolean(paket && !paket.beleg.verifiziert);
        const laufErfolg = !buildFehler && !paketFehler && paket?.beleg.vollstaendig === true;
        const laufStatus = laufErfolg ? briefingLauf.STATUS_ERFOLG
          : !buildFehler && paket?.beleg.verifiziert === true ? briefingLauf.STATUS_INCOMPLETE : briefingLauf.STATUS_FEHLER;
        // Bei einem bereits vollstaendigen Paket bleibt dessen gespeicherter
        // Inhalt massgeblich, auch wenn der frische Bau inzwischen anders ist.
        const ausgabe = paket?.briefing || briefing;

        // --- FRISCHEVERTRAG, Schritt 2: Wiederholung erkennen -----------------
        // Punkt 9: ein zweiter Lauf am selben Tag mit unveraendertem Inhalt erzeugt
        // KEIN zweites Briefing, KEINEN zweiten Push und KEINEN weiteren
        // Schreibvorgang. Das Narrativ dieses Tages liegt bereits im Tagescache
        // (bf-<mandat>-lage-<tag>) — es entsteht also auch kein weiterer KI-Aufruf.
        const signatur = briefingLauf.inhaltsSignatur(ausgabe);
        // Der Bau kann mit einem anderen Morgenlauf ueberlappen. Die Lesung
        // spart Wiederholungsschreibvorgaenge. Der bedingte Quittungswriter
        // entscheidet bei einem Rennen, welcher Paketstand publiziert wird.
        const belegVorPush = briefingFrische.vertragAktiv()
          ? (heutiger.lauf ? heutiger : await briefingLauf.ladeErfolg(storageModul, tenantId, berlinTag))
          : heutiger;
        const vorigerBeleg = belegVorPush.lauf?.ausgabeBeleg, neuerBeleg = paket?.ausgabeBeleg;
        const gleicherAltbeleg = vorigerBeleg?.version === 1 && neuerBeleg
          && Date.parse(neuerBeleg.paketErzeugtAm) <= Date.parse(belegVorPush.lauf.erzeugtAm)
          && ["mandat", "tag", "paketId", "profilHash", "briefingHash"].every(k => vorigerBeleg[k] === neuerBeleg[k]);
        const wiederholung = briefingLauf.paketstatus(laufStatus)
          && (briefingLauf.istWiederholung(belegVorPush.lauf, signatur, neuerBeleg || null, laufStatus)
          || (laufErfolg && gleicherAltbeleg && briefingLauf.istWiederholung(belegVorPush.lauf, signatur)));
        // Eine neue Paketquittung fuer dieselbe Meldung erfordert keinen zweiten Push.
        const pushWiederholung = wiederholung || (laufErfolg && briefingLauf.istWiederholung(belegVorPush.lauf, signatur)
          && (!vorigerBeleg || vorigerBeleg.briefingHash === neuerBeleg?.briefingHash));

        // --- FRISCHEVERTRAG, Schritt 3: Beleg schreiben und GEGENLESEN --------
        let quittung = { uebersprungen: true, grund: briefingFrische.vertragAktiv() ? "wiederholung" : "vertrag-aus" };
        if (briefingFrische.vertragAktiv() && !wiederholung) {
          const state = (ausgabe && ausgabe.currentHelmutState) || {};
          const geschrieben = briefingLauf.quittung({
            tenantId,
            berlinTag,
            status: laufStatus,
            ausloeser: briefingLauf.AUSLOESER_MORGENLAUF,
            erzeugtAm: new Date(),
            fensterStart: fenster && fenster.start,
            vorherErfolgAt: (fenster && fenster.quelle === "letzter-lauf") ? fenster.letzterErfolgAt : null,
            signatur,
            ausgabeBeleg: paket?.ausgabeBeleg || null,
            kennzahlen: (state.frische && state.frische.kennzahlen) || null,
            datenstand: (state.primaryItem && state.primaryItem.lastUpdated) || null,
            // Beleg 06.12.2026: ein Baufehler hinterliess nur das Sammellabel
            // "build-error" — der Detailgrund (z. B. publication-eligibility-candidate-read-
            // unavailable) war der Ablage nicht zu entnehmen. Der echte Text gehoert mit in
            // `grund` (begrenzt), damit die Fehlerquittung den Fehlschlag selbst erklaert.
            grund: laufErfolg ? null
              : laufStatus === briefingLauf.STATUS_INCOMPLETE ? "morgenpaket-unvollstaendig"
              : paketFehler ? "morgenpaket-nicht-bestaetigt"
                : (briefing && briefing.reason)
                  ? (briefing.error
                    ? `${briefing.reason}: ${String(briefing.error).slice(0, 160)}`
                    : briefing.reason)
                  : "unbekannt"
          });
          const optionen = vorigerBeleg?.version === 2 && paket?.zeile
            && require("./lib/helmut/briefing-ausgabebeleg").quittiert(belegVorPush.lauf, paket.zeile)
            ? { erwarteteMorgenquittung: belegVorPush.lauf, aktuelleVersorgung: briefing?.currentHelmutState?.versorgung }
            : {};
          const ergebnis = await briefingLauf.schreibeQuittung(storageModul, geschrieben, optionen);
          quittung = { uebersprungen: false, ...ergebnis };
          if (!ergebnis.verifiziert) {
            // CLAUDE.md §4.10: ein Erfolg, den die Ablage nicht traegt, wird NICHT
            // als Erfolg gemeldet — der Persistenzfehler steht ausdruecklich im Log.
            console.error(`[cron/morning-briefing] FRISCHEBELEG NICHT PERSISTIERT mandat=${tenantId} tag=${berlinTag} fehler=${ergebnis.fehler || "unbekannt"}`);
          }
        }

        const push = !laufErfolg
          ? { skipped: true, reason: laufStatus === briefingLauf.STATUS_INCOMPLETE
            ? "morgenpaket-unvollstaendig" : "briefing-nicht-gespeichert" }
          : lageAnsichtOffen ? { skipped: true, reason: "lage-leseausgang-unklar" }
          : briefingFrische.vertragAktiv() && !wiederholung && !quittung.verifiziert
          ? { skipped: true, reason: "frischebeleg-nicht-bestaetigt" }
          : pushWiederholung
          ? { skipped: true, reason: "wiederholung-gleicher-inhalt" }
          // Ein wiederholter Lauf kann ein vor der Sperre gespeichertes Paket bestaetigen. Die Quittung bleibt unveraendert.
          : await withTimeout((async () => {
            const rechte = require("./lib/helmut/quellenrechte-anzeige");
            return sendBriefingReadyPush(rechte.bereinigeBriefing(ausgabe,
              await rechte.gesperrteVorgaenge({ briefing: ausgabe }, storageModul)), profile);
          })(), 30000, "cron-briefing-push")
            .catch((error) => ({ ok: false, reason: "push-timeout", error: error && error.message }));
        const pushTimeout = Boolean(push && push.ok === false && push.reason === "push-timeout");
        const pushPersistenzfehler = istPushPersistenzfehler(push);
        const pushAusgangOffen = push?.results?.some(result => result.gesperrt !== true && result.ok !== true
          && (result.status === 0 || result.status >= 500));
        return {
          available: Boolean(ausgabe && ausgabe.available),
          // Der echte Baufehler-Text gehoert in die Mandatsantwort: sonst ist ein
          // "build-error" ohne Meldung nicht von einem Quellenstand-Fehler zu
          // unterscheiden (Beleg 06.12.2026). Auf 200 Zeichen begrenzt.
          ...(briefing && briefing.error ? { fehler: String(briefing.error).slice(0, 200) } : {}),
          paketBeleg: paket?.beleg || { tag: berlinTag, gespeichert: false, verifiziert: false, vollstaendig: false },
          pushSkipped: Boolean(push && push.skipped),
          pushReason: (push && push.reason) || null,
          ...(bauAbgebrochen ? { bauAbgebrochen: true } : {}),
          // Bei gezogenem Not-Aus (`HELMUT_BRIEFING_FRISCHE=off`) gibt es bewusst KEINEN
          // Beleg — dann darf auch keine Abdeckung gemeldet und kein Fehlalarm
          // "Frischevertrag unvollstaendig" ausgeloest werden (Audit 2026-08-10, F5).
          ...(briefingFrische.vertragAktiv() ? { frischeBeleg: {
            tag: berlinTag,
            status: laufStatus,
            wiederholung,
            fensterStart: (fenster && fenster.start) || null,
            gespeichert: Boolean(quittung && quittung.gespeichert),
            verifiziert: Boolean(wiederholung || (quittung && quittung.verifiziert)),
            fehler: (quittung && quittung.fehler) || null
          } } : {}),
          ...(buildFehler || lageAnsichtOffen || pushTimeout || pushPersistenzfehler || pushAusgangOffen || speicherfehler || paketFehler
            || (briefingFrische.vertragAktiv() && !wiederholung && !quittung.verifiziert)
            ? { ok: false, bounded: true, reason: buildTimeout ? "build-timeout"
              : speicherfehler ? briefing.reason : briefing && briefing.reason === "build-error" ? "build-error"
                : paketFehler ? "morgenpaket-nicht-bestaetigt"
                  : lageAnsichtOffen ? "lage-leseausgang-unklar" : pushTimeout ? "push-timeout"
                    : pushPersistenzfehler ? (push.reason || "push-nicht-persistiert")
                      : pushAusgangOffen ? "push-ausgang-unklar" : "frischebeleg-nicht-bestaetigt" }
            : {})
        };
      }, {
        deadlineMs: 240000, gleichberechtigt: true, persistenzPflicht: true,
        // Absturzpraevention (08.12.2026): vor jedem Mandat wird der EIGENE Prozessspeicher
        // gemessen. Unter Druck beginnt das Mandat keine schwere Arbeit (Fensterkette,
        // Briefingbau, Paket) und wird ehrlich vertagt — es gilt NICHT als versucht und
        // steht im naechsten Lauf wieder vorn. Nur der Speicherbedarf dieser Instanz ist
        // messbar; ein Host-Neustart der Plattform wird dadurch nicht verhindert.
        vorpruefung: () => speicherSchutz.pruefe()
      });
      // Abdeckung des Frischevertrags im heutigen Lauf: fuer wie viele Mandate ist ein
      // ERFOLGREICHES heutiges Briefing belegt? Ein uebersprungenes Mandat faellt hier
      // auf, statt still ohne aktuelles Briefing zu bleiben (kein falsches Gruen).
      // WICHTIG (Audit 2026-08-10, Befund F6): `verifiziert` heisst nur „die Ablage
      // traegt die Quittung" — auch eine FEHLER-Quittung ist verifizierbar. Wer sie
      // mitzaehlt, meldet nach einem komplett gescheiterten Morgenlauf `belege=1/1`
      // und damit exakt das falsche Gruen, das dieser Vertrag verhindern soll.
      // Als belegt zaehlt deshalb ausschliesslich: verifizierter ERFOLG oder eine
      // Wiederholung (die einen bereits persistierten Erfolg desselben Tages voraussetzt).
      // Ein geworfener Fehler verlaesst den Mandatsblock vor JEDER Quittung; dann fehlte
      // `morgenlage-fehler` und der Fehlschlag waere nur in der Fairness-Buchfuehrung
      // sichtbar. Fuer Mandate ohne Beleg dieses Laufs wird die Fehlerquittung deshalb
      // hier nachgezogen (eigene Zeile, ueberschreibt keinen Erfolg).
      if (briefingFrische.vertragAktiv()) {
        for (const r of (summary.results || [])) {
          // Nur ein Mandat, das WIRKLICH begonnen wurde und dann geworfen hat, braucht
          // die nachgezogene Fehlerquittung. Fairness-/Zeitbudget-Uebersprungen
          // (`skipped`) haben keine Facharbeit begonnen; sie stehen bereits ehrlich in
          // der Fairness-Buchfuehrung und der Lauftelemetrie — und `persistenzPflicht`
          // verbietet dort bewusst jede Schreibarbeit.
          if (!r || !r.failed || r.skipped || !r.politicianId || r.frischeBeleg) continue;
          const grund = String(r.error || r.reason || "unbekannt").slice(0, 200);
          const ergebnis = await briefingLauf.schreibeQuittung(storageModul, briefingLauf.quittung({
            tenantId: r.politicianId, berlinTag, status: briefingLauf.STATUS_FEHLER,
            ausloeser: briefingLauf.AUSLOESER_MORGENLAUF, erzeugtAm: new Date(), grund
          }));
          console.error(`[cron/morning-briefing] MORGENLAUF FEHLGESCHLAGEN mandat=${r.politicianId} tag=${berlinTag} grund=${grund} fehlerquittung=${ergebnis.verifiziert ? "bestaetigt" : "nicht-bestaetigt"}`);
          if (ergebnis.verifiziert) r.frischeBeleg = { tag: berlinTag, status: briefingLauf.STATUS_FEHLER,
            wiederholung: false, fensterStart: null, gespeichert: true, verifiziert: true, fehler: null };
        }
      }
      const belegErgebnisse = (summary.results || []).filter((r) => r && r.frischeBeleg);
      const frischeAbdeckung = {
        berlinTag,
        vertrag: briefingFrische.vertragAktiv() ? "aktiv" : "not-aus",
        mandate: Number(summary.tenants) || 0,
        belegt: belegErgebnisse.filter((r) => r.frischeBeleg.status === briefingLauf.STATUS_ERFOLG
          && (r.frischeBeleg.wiederholung || r.frischeBeleg.verifiziert)).length,
        unvollstaendig: belegErgebnisse.filter((r) => r.frischeBeleg.status === briefingLauf.STATUS_INCOMPLETE).length,
        wiederholungen: belegErgebnisse.filter((r) => r.frischeBeleg.wiederholung).length,
        nichtPersistiert: belegErgebnisse.filter((r) => !r.frischeBeleg.wiederholung && !r.frischeBeleg.verifiziert).length,
        fehlgeschlagen: belegErgebnisse.filter((r) => r.frischeBeleg.status === briefingLauf.STATUS_FEHLER).length
      };
      if (frischeAbdeckung.nichtPersistiert > 0) {
        console.error(`[cron/morning-briefing] FRISCHEVERTRAG unvollstaendig: ${frischeAbdeckung.nichtPersistiert} von ${frischeAbdeckung.mandate} Mandaten ohne verifizierten Beleg (tag=${berlinTag})`);
      }
      // Zweite, eigenstaendige Meldung: die Quittung kann persistiert UND der Tag trotzdem
      // unversorgt sein (Fehllauf, Zeitbudget, deaktiviertes Profil). Diese Luecke ist der
      // eigentliche Gegenstand von OP-31 und darf nicht in der Persistenzmeldung untergehen.
      if (briefingFrische.vertragAktiv() && frischeAbdeckung.belegt < frischeAbdeckung.mandate) {
        console.error(`[cron/morning-briefing] FRISCHEVERTRAG nicht erfuellt: nur ${frischeAbdeckung.belegt} von ${frischeAbdeckung.mandate} Mandaten haben heute ein belegtes Morgenbriefing (tag=${berlinTag}, unvollstaendig=${frischeAbdeckung.unvollstaendig}, fehlgeschlagen=${frischeAbdeckung.fehlgeschlagen}, nichtPersistiert=${frischeAbdeckung.nichtPersistiert})`);
      }
      // P0-1: Lauf-Kennzahlen persistieren (Zaehler/Status, KEIN Briefingtext).
      // W-2: kanonische Zustaende (failed/success statt error/ok/empty; der
      // erfolgreiche Leerlauf bleibt success mit reason "keine-mandate") und
      // kein `.catch(() => {})` mehr — Telemetriefehler werden ausgewiesen.
      const versorgung = require("./lib/helmut/morgenversorgung")
        .bilanziere(summary, berlinTag, briefingFrische.vertragAktiv());
      const morningTelemetrie = await recordProcessRun({
        process: "briefing-morning", runId: morgenRunId, mode: "cron", location: helmutExecLocation(),
        startedAt: new Date(t0).toISOString(), finishedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        processed: versorgung.versorgt,
        fehlgeschlagen: versorgung.fehlgeschlagen,
        deferred: versorgung.fehlt,
        zielmenge: versorgung.ziel,
        reason: summary.reason || (!summary.tenants ? "keine-mandate"
          : versorgung.status !== "success" ? "morgenversorgung-unvollstaendig" : null),
        status: versorgung.status
      });
      console.log(`[cron/morning-briefing] ${Date.now() - t0}ms tenants=${summary.tenants} reason=${summary.reason || "ok"} frischebelege=${frischeAbdeckung.belegt}/${frischeAbdeckung.mandate}${morningTelemetrie.ok ? "" : " LAUFTELEMETRIE-NICHT-GESPEICHERT"}`);
      if (!morningTelemetrie.ok || !versorgung.ausgabeAbgeschlossen) {
        releaseWartung.wirkungUnklar("morgenbriefing-abschluss");
      }
      const antwort = { ...summary, ok: versorgung.status === "success", status: versorgung.status,
        ausgabeAbgeschlossen: versorgung.ausgabeAbgeschlossen, vollstaendig: versorgung.vollstaendig,
        ...(!summary.reason && versorgung.status !== "success" ? { reason: "morgenversorgung-unvollstaendig" } : {}),
        versorgung, frischevertrag: frischeAbdeckung, lauftelemetrie: { gespeichert: morningTelemetrie.ok, vollstaendig: morningTelemetrie.vollstaendig, fehler: morningTelemetrie.fehler } };
      return require("./lib/helmut/quellen-arbeitsfenster-aktiv").aktiv()
        ? require("./lib/helmut/quellenarchitektur/cron-abdeckung").runQuellenCronMitAbdeckung(async () => antwort, {
          runId: helmutRunId("briefing-morning", t0), cronName: "morning-briefing",
          // 08.12.2026: Der Briefingbau darf bis 240 s des 300-s-Slots verbrauchen; die
          // Abdeckungspruefung lief anschliessend nur mit den 6,5-s-Standardwerten und
          // endete regelmaessig als `pruefung_zeitbudget` (blocked). Wie im Hetzner-Worker
          // nutzt sie jetzt die verbleibende Slotzeit bis 290 s mit eigener Lese-/Schreibreserve.
          deadlineAt: t0 + 290000, maxReadMs: 25000, maxWriteMs: 5000
        }) : antwort;
    });
  }

  if (url.pathname === "/api/cron/pipeline") {
    if (!authorizeCron(request, url, response)) return;
    // V3-Pipeline: der Crawl speist die V3-Tabellen (raw_documents) und triggert
    // Understanding/Matching/Decision (runSourceCrawl). Kein V2-Briefing-Lauf mehr.
    // Hart begrenzt (280s < maxDuration 300s), damit der Cron IMMER antwortet;
    // der interne Fortschritt (Crawl/Shadows) ist idempotent + zeitbudgetiert.
    return handleAsync(response, async () => {
      const t0 = Date.now();
      // Mandate aus der Datenbank; hartes Gesamtbudget 280s < maxDuration 300s.
      const laufId = helmutRunId("cron-pipeline", t0);
      // OP-25 K1: siehe /api/cron/crawl — ohne `HELMUT_CRON_GLOBALPHASE` unveraendert.
      const result = await require("./lib/helmut/quellenarchitektur/cron-abdeckung").runQuellenCronMitAbdeckung(() => withTimeout(
        cronSchwererPfad("pipeline", { deadlineMs: 270000, runId: laufId, startedMs: t0 }),
        280000,
        "cron-pipeline"
      ).catch(async (error) => {
        const vermerk = await markiereAeusseresCronTimeout("pipeline", laufId, t0);
        return {
          ok: false, bounded: true, reason: "pipeline-timeout", error: error && error.message,
          lauf: { laufId, timeoutVermerkGespeichert: Boolean(vermerk && vermerk.ok) }
        };
      }), { runId: laufId, cronName: "pipeline", deadlineAt: t0 + 290000 });
      console.log(`[cron/pipeline] ${Date.now() - t0}ms tenants=${result && result.tenants} bounded=${Boolean(result && result.bounded)} lauf=${laufId}`);
      return result;
    });
  }

  // Rein LESENDER Status des letzten Pipeline-Laufs — fuer den GitHub-Actions-
  // Watchdog (Fix des falschen Timeout-Alarms 2026-07-15): Nach einem Client-
  // Timeout kann der serverseitige Lauf noch aktiv sein. Dieser Pfad beantwortet die
  // Frage "wurde der Lauf serverseitig abgeschlossen?" OHNE die Pipeline erneut
  // anzustossen. 0 Writes, 0 KI; nur whitelisted Zaehlerfelder (keine Rohdaten).
  // Autorisierung: dasselbe CRON_SECRET, das der Watchdog bereits besitzt.
  // OP-30 — REIN LESENDER Betriebsstatus der Arbeitswarteschlange.
  // KEINE neue Benutzeroberflaeche (Auftrag §11): eine serverseitige Funktion mit
  // strukturierter, testbarer Ausgabe. 0 Writes, 0 KI, keine Nutzdaten — nur Zaehler,
  // Zeitspannen und der Flagzustand. Autorisierung: dasselbe CRON_SECRET wie die uebrigen
  // Betriebsendpunkte (fail closed, siehe authorizeCron).
  // ═══ OP-30-ZIELARCHITEKTUR — VERBRAUCHER DER WECKSIGNALE (ereignisgesteuerter Antrieb) ═══
  // Der Transport stellt hier ausschließlich
  // { jobId, schemaVersion } zu. Der Verbraucher vertraut dem Payload NICHT: er beansprucht
  // Arbeit ausschliesslich ATOMAR in Supabase (helmut_claim_jobs) — mehrfache Zustellung ist
  // damit wirkungslos statt gefaehrlich, Reihenfolge und Genau-einmal-Zustellung werden nie
  // vorausgesetzt. Autorisierung: dasselbe CRON_SECRET wie alle Betriebsendpunkte.
  //
  // WARUM /api/cron/ (Sicherheitskorrektur 2026-08-14, Belegdatei §17.6): dies ist eine
  // Maschine-zu-Maschine-Route OHNE Nutzersitzung. Unter /api/ops/ fingen sie DREI
  // vorgelagerte Zugriffs-Gates ab (Account-Modus: 401 ohne Session; Legacy-Modus:
  // Mandatsauswahl-409 bei != 1 aktivem Mandat; CSRF-Pflicht fuer POST) — im CI mit
  // frischem Store nachgewiesen. Der /api/cron/-Namensraum ist der etablierte,
  // selbst-autorisierende Pfad (authorizeCron, eigene DB-Mandatsaufloesung) und passiert
  // die drei vorgelagerten Gates auf diesem gesondert autorisierten Pfad.
  // Die Route hat keinen eigenen Zeitplan.
  if (url.pathname === "/api/cron/worker-weck" && request.method === "POST") {
    if (!authorizeCron(request, url, response)) return;
    return handleJson(request, response, async (body) => {
      const weckStart = Date.now();
      const laufkennung = helmutRunId("worker-weck", weckStart);

      // VOLLSTAENDIGE SIGNALPRUEFUNG VOR JEDER VERARBEITUNG (Sicherheitskorrektur
      // 2026-08-14): das eingehende Wecksignal muss EXAKT dem Versand-Vertrag genuegen —
      // genau { jobId: <uuid>, schemaVersion: <int> }, derselbe zentrale Riegel wie beim
      // Versand (pruefeTransportPayload). Fehlende Felder, Zusatzfelder, Nicht-UUIDs und
      // falsche Typen werden geschlossen mit 400 abgewiesen, bevor irgendetwas
      // verarbeitet wird.
      try {
        jobDispatch.pruefeTransportPayload(body);
      } catch (fehler) {
        console.log(`[cron/worker-weck] ${Date.now() - weckStart}ms verarbeitet=false`
          + ` grund=payload-vertrag lauf=${laufkennung}`);
        response.writeHead(400, jsonHeaders());
        response.end(JSON.stringify({
          verarbeitet: false,
          grund: scalablePipeline.bereinigeFehler(fehler, 200) || "transport-payload-ungueltig"
        }, null, 2));
        return null;
      }

      // SCHEMA-VERSION (sichere Behandlung alter und neuer Deployment-Versionen): eine
      // NEUERE Version als dieses Deployment wird nie verarbeitet — 409 (definitiver
      // Fehlversuch beim Sender), die Absicht bleibt offen und wird nach dem
      // Deployment-Wechsel per Backoff/Abgleich erneut vorgelegt.
      if (!jobDispatch.schemaVersionVerarbeitbar(body.schemaVersion)) {
        console.log(`[cron/worker-weck] ${Date.now() - weckStart}ms verarbeitet=false`
          + ` grund=schema-version lauf=${laufkennung}`);
        response.writeHead(409, jsonHeaders());
        response.end(JSON.stringify({
          verarbeitet: false,
          grund: "schema-version-neuer-als-deployment"
        }, null, 2));
        return null;
      }

      // GENAU EIN PRIMAERER ANTRIEB (Auftrag §14): dieser Verbraucher arbeitet
      // AUSSCHLIESSLICH im Ereignis-Antrieb. Jede andere Konfiguration — Flag aus,
      // Dispatch off/shadow, Widerspruch — stoppt geschlossen mit 409: der Transport
      // verbucht den Versand als fehlgeschlagen, die Absicht bleibt offen und der
      // Befund wird sichtbar statt still geschluckt.
      const antrieb = jobDispatch.waehleAntrieb();
      if (antrieb.antrieb !== "ereignis") {
        response.writeHead(409, jsonHeaders());
        response.end(JSON.stringify({
          verarbeitet: false,
          grund: `antrieb-${antrieb.antrieb}`,
          widersprueche: antrieb.widersprueche
        }, null, 2));
        return null;
      }

      // DRAIN-LEASE (Auftrag §12): der Ereignis-Antrieb ERFORDERT die verteilten
      // Klassengrenzen — ohne pruefbare Grenze arbeitet kein Wecksignal-Verbraucher
      // (fail closed, §12.10; 409 = Konfigurationsbefund, definitiver Fehlversuch beim
      // Sender). Die Klasse `worker-drain` (Default max 1) begrenzt, wie viele
      // Verbraucher systemweit gleichzeitig laufen; ein bereits laufender Verbraucher
      // macht mehrfache Zustellung zum No-Op.
      const klassen = scalablePipeline.klassenAdapter({ owner: jobDispatch.verbraucherKennung(laufkennung) });
      if (!klassen) {
        console.log(`[cron/worker-weck] ${Date.now() - weckStart}ms verarbeitet=false`
          + ` grund=klassengrenzen-aus lauf=${laufkennung}`);
        response.writeHead(409, jsonHeaders());
        response.end(JSON.stringify({
          verarbeitet: false,
          grund: "klassengrenzen-aus (Ereignis-Antrieb erfordert HELMUT_KLASSEN_GRENZEN=on)"
        }, null, 2));
        return null;
      }
      const drainBudgetMs = Math.max(5000, Math.min(240000, Number(process.env.HELMUT_DRAIN_BUDGET_MS) || 60000));
      const lease = await klassen.belege("worker-drain", { ttlMs: drainBudgetMs + 60000 });
      if (!lease || lease.erlaubt !== true) {
        // HAERTUNG 2026-08-14 (bestaetigter Befund 1): frueher antwortete dieser Zweig mit
        // 2xx. Der gebuendelte Sender wertete das als Erfolg und BESTAETIGTE alle
        // mitgeschickten Versandabsichten — obwohl KEIN Verbraucher die Verantwortung
        // uebernommen hatte (der laufende Verbraucher hat seinen Stapel bereits vor diesen
        // Auftraegen gezogen). Die Absichten wurden dann erst vom Abgleich nach dem
        // Mindestalter wieder geoeffnet; ohne unabhaengigen Aufruf wartete die Verarbeitung
        // bis zum naechsten Cronlauf.
        // 429 ist die ehrliche Antwort: die Klingel ist angekommen, aber NIEMAND hat
        // uebernommen. Der Sender legt die Absichten zurueck (ohne Fehlversuch, ohne
        // Bestaetigung) und stellt sie kurz darauf erneut zu.
        console.log(`[cron/worker-weck] ${Date.now() - weckStart}ms verarbeitet=false`
          + ` grund=${(lease && lease.grund) || "drain-belegt"} lauf=${laufkennung}`);
        response.writeHead(429, jsonHeaders());
        response.end(JSON.stringify({
          verarbeitet: false,
          uebernommen: false,
          grund: `drain-nicht-frei: ${(lease && lease.grund) || "belegt"}`
        }, null, 2));
        return null;
      }

      // DRAIN unter gehaltenem Slot — und NUR der Drain (Sicherheitskorrektur
      // 2026-08-14): Abgleich und Folgeversand laufen erst NACH der Slot-Freigabe,
      // damit die Folgeklingel sofort einen freien Slot vorfindet, statt waehrend des
      // gehaltenen Slots als „belegt" zu verpuffen.
      let durchlauf;
      try {
        // Tagesplan wie im Cron-Pfad (Befund R2): ohne ihn haette die Budgetschicht
        // keinen Bereichsdeckel — das wird ehrlich gemeldet, nie still gelebt.
        const weckTagesplan = await scalablePipeline.tagesplanFuerLauf({ jetztMs: weckStart }).catch(() => null);
        durchlauf = await workerBetrieb.durchlauf({
          kennung: laufkennung,
          grenzen: {
            budgetMs: drainBudgetMs,
            leaseMs: 300000,
            stapel: Math.max(1, Number(process.env.HELMUT_WORKER_BATCH) || 10)
          },
          tagesplan: weckTagesplan,
          deps: { buildV3Briefing }
        });
      } finally {
        await klassen.gebeFrei(lease.slot);
      }

      // KETTE UND FOLGEAUFTRAEGE (Auftrag §13): erledigte Arbeit hat ueber die
      // Enqueue-Weiche bereits neue Versandabsichten atomar erzeugt. Ein kleiner,
      // GEDECKELTER Abgleich + HOECHSTENS EIN gebuendelter Folge-Weckruf stellt sie zu
      // (Tuerklingel-Semantik, Sender wartet hoechstens HELMUT_WAKE_TIMEOUT_MS) — KEINE
      // verschachtelte Aufrufkette: dieser Handler wartet nie auf den Drain des
      // naechsten. Die Kette traegt sich ueber die Abhaengigkeitsfolge selbst und
      // stirbt ohne Fortschritt aus (Vergabe zaehlt Versuche, Backoff deckelt,
      // bestaetigte Absichten werden erst nach Mindestalter wieder geoeffnet).
      const abgleich = await jobDispatch.abgleich({ limit: 50 }).catch(() => ({ verfuegbar: false }));
      const versand = await jobDispatch.versendeAbsichten({ limit: 20 }).catch(() => ({ versendet: 0, fehlgeschlagen: 0 }));

      console.log(`[cron/worker-weck] ${Date.now() - weckStart}ms worker=${durchlauf.worker}`
        + ` reserviert=${durchlauf.reserviert || 0} erledigt=${durchlauf.erledigt || 0}`
        + ` zurueckgestellt=${durchlauf.zurueckgestellt || 0}`
        + ` endgueltigFehler=${durchlauf.endgueltigFehlgeschlagen || 0}`
        + ` weckVersand=${versand.versendet || 0}/${(versand.vergeben || 0)}`
        + ` weckrufe=${versand.weckrufe || 0} unbestaetigt=${versand.unbestaetigt || 0}`
        + ` lauf=${laufkennung}`);

      // KEINE BESTAETIGUNG VOR BELEGTEM DATENBANKABSCHLUSS: alles, was hier als
      // erledigt gemeldet wird, ist durch helmut_finish_job persistiert; die
      // HTTP-Antwort selbst traegt keine Zustandsverantwortung.
      return {
        verarbeitet: true,
        lauf: laufkennung,
        dauerMs: Date.now() - weckStart,
        erledigt: durchlauf.erledigt || 0,
        reserviert: durchlauf.reserviert || 0,
        zurueckgestellt: durchlauf.zurueckgestellt || 0,
        endgueltigFehlgeschlagen: durchlauf.endgueltigFehlgeschlagen || 0,
        abgleich,
        versand: {
          transport: versand.transport || null,
          versendet: versand.versendet || 0,
          fehlgeschlagen: versand.fehlgeschlagen || 0,
          weckrufe: versand.weckrufe || 0,
          unbestaetigt: versand.unbestaetigt || 0
        }
      };
    });
  }

  if (url.pathname === "/api/ops/jobqueue") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      const standardzeitraum = 1440;
      const seit = Math.max(1, Math.min(10080, Number(url.searchParams.get("seitMinuten")) || standardzeitraum));
      const status = await scalablePipeline.betriebsstatus({ seitMinuten: seit });
      // O2: die Readiness des Workerbetriebs gehoert hierher. `zustand` beantwortet
      // "wie steht die Warteschlange?", `bereit` beantwortet "darf und kann ueberhaupt
      // jemand sie abarbeiten?" — das sind zwei verschiedene Fragen, und ohne die zweite
      // sieht ein stillstehender Betrieb wie ein leerer aus.
      const bereitschaft = await workerBetrieb.readiness({ queueStatus: seit === standardzeitraum ? status : undefined }).catch((error) => ({
        bereit: false, gruende: [`readiness-fehler:${String((error && error.message) || "fehler").slice(0, 80)}`]
      }));
      // Trockenlauf: was WUERDE wiedervorgelegt? Aendert nichts (Befund O5).
      const wiedervorlage = await scalablePipeline.wiedervorlage({ trockenlauf: true })
        .catch(() => ({ verfuegbar: false, grund: "fehler" }));
      // Zielarchitektur: Antrieb + Outbox-Kennzahlen gehoeren in die Betriebssicht.
      // Bei Dispatch off oder fehlender Migration ist das ehrlich "nicht verfuegbar",
      // nie ein leerer Erfolg.
      const outbox = jobDispatch.dispatchModus() === "off"
        ? { verfuegbar: false, grund: "dispatch-off" }
        : await storageModul.jobOutboxKennzahlen().catch(() => ({ verfuegbar: false, grund: "fehler" }));
      return {
        // Der Flagzustand steht IMMER dabei: ein "gruener" Status bei ausgeschaltetem Flag
        // bedeutet nur "niemand arbeitet", nicht "alles in Ordnung".
        pfadAktiv: scalablePipeline.skalierbarerPfadAktiv(),
        antrieb: jobDispatch.waehleAntrieb(),
        // WAHRER BETRIEBSSTATUS (Haertungssprint Selbstweck 2026-08-24): `antrieb` sagt, was
        // KONFIGURIERT ist. `ereignisbetrieb` sagt, ob der Ereignis-Antrieb wirksam ist UND
        // seine Transportkonfiguration vollstaendig und widerspruchsfrei ist (plus
        // Klassengrenzen). Vorher meldete der Status `antrieb: ereignis` auch dann, wenn gar
        // nichts versendet werden konnte — fehlendes/ungueltiges Weckziel, fehlender
        // Vertrauensanker, in Production gesperrter Selbstweck, fehlende SQS-Adresse. Das sah
        // aus wie laufender Ereignisbetrieb und war keiner (CLAUDE.md §4.4).
        //
        // GRENZE DER AUSSAGE (Korrekturrunde 2026-08-24/2): `ereignisbetrieb.bereit` ist eine
        // KONFIGURATIONSAUSSAGE. Diese Route macht keinen Weckruf und keinen Netzaufruf; sie
        // kann deshalb nicht sagen, ob das Ziel erreichbar ist, ob das Secret beim Empfaenger
        // wirkt oder ob je ein Wecksignal ankam. Das Feld `bereitBedeutung` traegt diese
        // Lesart in der Antwort mit. Rein lesend; ausgegeben werden ausschliesslich Modus-,
        // Antriebs- und Transportnamen sowie bereinigte Gruende — keine Secrets, keine
        // Adressen, keine Umgebungswerte.
        ereignisbetrieb: jobDispatch.aktivierungsVorpruefung(),
        ...status,
        worker: bereitschaft,
        wiedervorlage,
        outbox
      };
    });
  }

  if (url.pathname === "/api/cron/pipeline-status") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      if (scalablePipeline.skalierbarerPfadAktiv(process.env)) {
        return require("./lib/helmut/pipeline-status").leseWarteschlangenStatus();
      }
      const latest = await getLatestCrawlRun();
      return {
        ok: true,
        latestRun: latest ? {
          createdAt: latest.createdAt || null,
          checkedSources: latest.checkedSources ?? null,
          successfulSources: latest.successfulSources ?? null,
          failedSources: latest.failedSources ?? null,
          savedItems: latest.savedItems ?? null,
          // P0-1/P0-2: Laufzeit wird jetzt real gemessen (scheduler runSourceCrawl:
          // Date.now()-runStartedMs) UND von compactStore erhalten -> nach einem
          // echten Crawl ist durationMs != null. Laufkennung/Quellenmodus zur
          // Korrelation mitgeliefert (technische Metadaten).
          durationMs: latest.durationMs ?? null,
          runId: latest.runId ?? null,
          sourceMode: latest.sourceMode ?? null,
          understanding: latest.understanding ?? null,
          // K7 (OP-25): der Watchdog prueft VOR einem Ersatzlauf, ob der juengste Lauf
          // fachlich brauchbar war. Ein FATALER Fehlerschritt (kontextvertrag/erfassung/
          // sperre) heisst: keine Mandatsprojektion, keine frische Morgenlage — trotz
          // frischem createdAt und erfolgreicher Quellen. Additiv, rein lesend.
          mode: latest.mode ?? null,
          fatalerFehlerschritt: Boolean(latest.datenstandDetail
            && Array.isArray(latest.datenstandDetail.fehlerSchritte)
            && latest.datenstandDetail.fehlerSchritte.some((f) => f && f.fatal))
        } : null
      };
    });
  }

  // Morgen-Health-Report per WhatsApp (CallMeBot). Antwort enthaelt den Text +
  // Zustellstatus, damit man ihn manuell testen kann (?secret=CRON_SECRET).
  if (url.pathname === "/api/cron/health-report") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      const dryRun = url.searchParams.get("dryRun") === "1";
      // Mandate AUSSCHLIESSLICH aus der Datenbank; je aktivem Mandat ein isolierter
      // Report. Zugestellt wird EINE aggregierte Alarm-Nachricht je Kanal (kein
      // Spam, kein 'erstes' Mandat); top-level ok = ECHTER Gesundheitsstatus (alle
      // Mandate ok). 0 aktive Mandate -> sauberer Lauf; Ladestoerung -> ok:false.
      const { tenantIds, reason } = await tenantContext.resolveCronTenants();
      if (!tenantIds.length) {
        const ladeStoerung = reason === "mandanten-liste-nicht-ladbar";
        if (!ladeStoerung) return { ok: true, skipped: true, reason, tenants: 0, reports: [] };
        // MANDANTENLISTE NICHT LESBAR (Abnahme 26.08., Pflichtprüfung 3): der Bot darf
        // hier weder „0 von 0" noch einen gesunden Zustand behaupten — und er darf vor
        // allem NICHT schweigen. Vorher endete der Lauf hier ohne jede Meldung: genau
        // dann, wenn der Betreiber nichts mehr sieht, kam auch keine Nachricht mehr.
        const unbestimmtText = "Briefingstufen: Status nicht bestimmbar — die Liste der aktiven Mandate"
          + " ist nicht lesbar. Weder Vorbereitung noch Push-Empfänger noch Versand sind belegbar;"
          + " das ist ausdrücklich KEIN Nachweis, dass es keine Mandate oder keine Empfänger gibt.";
        const unbestimmtAggregat = {
          ok: false, text: unbestimmtText,
          state: "Status nicht bestimmbar", severity: "unbestimmt",
          healthBlockers: [], healthWarnings: ["mandantenliste-nicht-lesbar", "briefingstufen-nicht-bestimmbar"],
          rollingCrawl: null, overdueCrons: [], googleUrlResolutionRate: null
        };
        if (dryRun) {
          return { dryRun: true, ok: false, skipped: true, reason, tenants: 0, text: unbestimmtText, reports: [] };
        }
        await accounts.recordSystemError({ scope: "health-report", message: "Mandantenliste nicht ladbar — Health-Report uebersprungen.", path: "/api/cron/health-report" }).catch(() => {});
        const [dl, wh] = await Promise.all([
          sendCallMeBotMessage(buildAlarmText(unbestimmtAggregat)),
          sendMonitoringWebhook(unbestimmtAggregat)
        ]);
        return { ok: false, skipped: true, reason, tenants: 0, text: unbestimmtText, delivery: dl, webhook: wh, reports: [] };
      }
      // GEBÜNDELTER Frischebeleg für ALLE aktiven Mandate: EIN Speicherzugriff je
      // Stapel statt zwei Abfragen je Mandat (Skalierung 25/100, Abnahme 26.08.).
      // Der Frischevertrag ist der EINZIGE Schreiber dieser Belegzeile; ist er
      // abgeschaltet, existiert für kein Mandat je ein Beleg — daraus darf weder Grün
      // noch Rot folgen, sondern nur eine benannte Messlücke.
      const motorPfadAktiv = scalablePipeline.skalierbarerPfadAktiv(process.env);
      const berlinTagKeyLauf = briefingFrische.berlinTagKey(new Date());
      // Mandantenneutrale Motorsignale EINMAL je Lauf (Skalierung, Abnahme 26.08.).
      const motorKontext = motorPfadAktiv ? await motorLaufKontext({}) : null;
      const briefingBelege = motorPfadAktiv
        ? (briefingFrische.vertragAktiv()
          ? await briefingLauf.ladeTageslaeufe(storageModul, tenantIds, berlinTagKeyLauf)
            .catch((error) => new Map(tenantIds.map((t) => [t, { lauf: null, quelle: null, fehler: String((error && error.message) || "lesefehler").slice(0, 160) }])))
          : new Map(tenantIds.map((t) => [t, { lauf: null, quelle: null, fehler: "frischevertrag-aus" }])))
        : new Map();
      // GEBÜNDELTE MANDANTENSPEICHER: Lage-Check und Push-Übersicht liegen in
      // DERSELBEN helmut_store-Zeile je Mandat. Statt zwei Zugriffen je Mandat holt
      // ein Stapellesevorgang mehrere Zeilen in einem Zugriff — mit begrenzter
      // Parallelität und festem Gesamtzeitbudget. Ein gescheiterter oder zu langsamer
      // Stapel bricht den Lauf NICHT ab: die betroffenen Mandate bleiben im Nenner und
      // werden als „Status nicht bestimmbar" ausgewiesen.
      const mandantenSpeicher = motorPfadAktiv
        ? await storageModul.leseMandantenSpeicherGebuendelt(tenantIds)
          .catch((error) => ({
            speicher: new Map(),
            fehler: new Map(tenantIds.map((t) => [t, String((error && error.message) || "lesefehler").slice(0, 160)]))
          }))
        : { speicher: new Map(), fehler: new Map() };
      // Der gemeinsame Hauptspeicher ist EINE Zeile für ALLE Mandate und trägt nur den
      // Altbestand-Rückfall des Lage-Checks. Er wird deshalb höchstens EINMAL je Lauf
      // gelesen — und auch das nur, wenn mindestens ein Mandat keinen eigenen
      // Lage-Check hat. Sonst zahlt jeder Lauf den grossen Blob umsonst.
      const brauchtHauptSpeicher = motorPfadAktiv
        && [...mandantenSpeicher.speicher.values()].some((st) => !((st && st.lageChecks) || []).length);
      const hauptSpeicher = brauchtHauptSpeicher
        ? await storageModul.readStore("main").catch(() => null)
        : null;
      const reports = [];
      for (const tenantId of tenantIds) {
        try {
          const r = await buildHealthReport(tenantId, {
            mandate: tenantIds.length,
            briefingTageslauf: briefingBelege.get(tenantId) || null,
            berlinTag: berlinTagKeyLauf,
            laufKontext: motorKontext,
            mandantenSpeicher: mandantenSpeicher.speicher.get(tenantId) || null,
            mandantenSpeicherFehler: mandantenSpeicher.fehler.get(tenantId) || null,
            mandantenHauptSpeicher: hauptSpeicher
          });
          reports.push({
            tenant: tenantId, ok: r.ok, text: r.text, overdueCrons: r.overdueCrons,
            googleUrlResolutionRate: r.googleUrlResolutionRate,
            // Härtungs-Sprint: Zustand/Blocker/rollierende Crawl-Sicht für den
            // aggregierten Alarm-Payload (nur technische Felder).
            state: r.state, severity: r.severity,
            healthBlockers: r.healthBlockers, healthWarnings: r.healthWarnings,
            rollingCrawl: r.rollingCrawl,
            // Nur der Motorpfad liefert Briefingstufen — der Altpfad antwortet unverändert.
            ...(r.briefingEinzel ? { briefingEinzel: r.briefingEinzel } : {})
          });
        } catch (error) {
          // Auch der Fehlerfall trägt Zustand/Blocker (Review-Fix): sonst
          // kollidieren die Alarm-Ereigniskennungen verschiedener Report-
          // Crashes (leere Hash-Basis) und ein zweiter, anderer Ausfall am
          // selben Tag würde als Duplikat unterdrückt.
          reports.push({
            tenant: tenantId, ok: false,
            text: `${tenantId}: Health-Report-Fehler: ${error && error.message}`,
            error: error && error.message,
            state: "report-fehler", severity: "alarm",
            healthBlockers: ["report-fehler", tenantId]
          });
        }
      }
      // --- Watchdog Vorgangsbildung (Betriebsbefund B4, Phase 10) ------------
      // MANDANTENNEUTRAL und deshalb GENAU EINMAL je Lauf, nicht je Mandat:
      // raw_documents/knowledge_objects/ko_document_links tragen kein tenant_id.
      // Gemessen wird ein kurzes Fenster (48 h) — die Frage lautet "arbeitet die
      // Vorgangsbildung JETZT sauber?", nicht "gibt es historischen Rueckstand?".
      // Der Altbestand wird ueber scripts/vorgangsbildung-nachholen.js abgearbeitet.
      // Fail-safe: ein Fehler hier darf den Health-Report nie zu Fall bringen.
      const vorgangsWatchdog = await (async () => {
        try {
          const lz = require("./lib/helmut/vorgangs-lebenszyklus");
          const storageMod = require("./lib/helmut/storage");
          const [docs, links, kos] = await Promise.all([
            storageMod.listRawDocuments({ days: 2, limit: 2000 }).catch(() => []),
            storageMod.listKoDocumentLinks({ limit: 4000 }).catch(() => []),
            storageMod.listKnowledgeObjectStates({ limit: 4000 }).catch(() => [])
          ]);
          if (!Array.isArray(docs) || !docs.length) return null;
          const bewertung = lz.assessLifecycle({ rawDocs: docs, links, kos, now: Date.now() });
          return { ...lz.watchdogVorgangsbildung(bewertung), fensterTage: 2 };
        } catch (error) {
          console.error("[health-report] Vorgangs-Watchdog fehlgeschlagen (ignoriert):", error && error.message);
          return null;
        }
      })();

      // Nur ein ALARM macht den Gesamtbericht rot. Eine Warnung wird sichtbar
      // gemacht, loest aber keinen Alarmkanal aus — sonst wuerde ein einzelnes
      // verwaistes Dokument den Betreiber jede Nacht wecken.
      const watchdogAlarm = Boolean(vorgangsWatchdog && vorgangsWatchdog.zustand === "alarm");

      // ── BRIEFINGSTUFEN ÜBER ALLE AKTIVEN MANDATE (Teil 3, 2026-08-26) ────────────
      // Der Nenner sind die aktiven Mandate aus der Datenbank (`tenantIds`), nicht die
      // Zahl der gelungenen Läufe: „5 von 5" eines Laufs beweist die Erzeugung, nicht
      // die Ankunft. Die Stufen werden getrennt ausgewiesen; „Briefing erhalten" wird
      // bewusst nirgends behauptet. Der Morgenlauf ist 05:00 UTC — als vorgesehener
      // Zeitpunkt gilt er plus eine Stunde Toleranz (der Report läuft 06:00 UTC).
      // NENNER = aktive Mandate. Ein Mandat, dessen Report geworfen hat, verschwindet
      // NICHT aus dem Nenner — es wird als Messlücke geführt (`belegLesefehler`), damit
      // weder „Vorbereitung fehlt" behauptet noch die Quote stillschweigend geschönt wird.
      const briefingProMandat = new Map(
        reports.filter((r) => r && r.briefingEinzel).map((r) => [r.tenant, r.briefingEinzel])
      );
      const briefingEinzelStatus = motorPfadAktiv
        ? tenantIds.map((tenantId) => briefingProMandat.get(tenantId) || {
          // Messlücke: der Report dieses Mandats ist geworfen. NICHTS davon ist belegt —
          // weder Vorbereitung noch Push-Ereignis noch Empfänger. Alles bleibt `null`.
          mandat: tenantId, vorbereitet: null, quelle: null, status: null, signatur: null,
          ablageKorrekt: null, pushErzeugt: null, empfaenger: null,
          versandBestaetigt: 0, zustellfehler: 0, belegLesefehler: "report-fehler"
        })
        : [];
      // Fälligkeit am BERLINER Tagesschlüssel — demselben, unter dem der Frischebeleg
      // abgelegt wird. Zwischen 22 und 24 Uhr UTC ist in Berlin bereits der Folgetag:
      // ein UTC-Datum würde dort einen längst vergangenen Morgenslot behaupten und ein
      // noch gar nicht fälliges Briefing als fehlend melden (Review-Befund).
      const morgenSlotMs = (() => {
        const teile = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(berlinTagKeyLauf || ""));
        if (!teile) return Number.POSITIVE_INFINITY; // ohne Tagesschlüssel keine Fälligkeitsbehauptung
        return Date.UTC(Number(teile[1]), Number(teile[2]) - 1, Number(teile[3]), 5, 0, 0) + 60 * 60 * 1000;
      })();
      const briefingStufen = briefingEinzelStatus.length
        ? motorHealth.bewerteBriefingStufen({
          einzel: briefingEinzelStatus, jetztMs: Date.now(), erwartetAbMs: morgenSlotMs
        })
        : null;
      const briefingAlarm = Boolean(briefingStufen && briefingStufen.gruende.length);
      const overallOk = reports.every((r) => r.ok) && !watchdogAlarm && !briefingAlarm;
      // Die Briefingstufen stehen VORNE: `buildAlarmText` kappt für WhatsApp hart bei
      // 2000 Zeichen, und bei fünf Mandaten fielen die mandantenübergreifenden Sätze
      // sonst regelmäßig aus der Nachricht (belegt am 26.08.). Wird gekappt, sagt der
      // Text das ausdrücklich — eine stillschweigend halbe Meldung wäre falsches Grün.
      const kernText = [
        briefingStufen ? `Briefingstufen (${briefingStufen.aktive} aktive Mandate): ${briefingStufen.text}` : null,
        ...reports.map((r) => r.text).filter(Boolean),
        vorgangsWatchdog && vorgangsWatchdog.zustand !== "ok" && vorgangsWatchdog.zustand !== "unbekannt"
          ? `Vorgangsbildung (${vorgangsWatchdog.fensterTage} Tage): ${vorgangsWatchdog.zustand.toUpperCase()}\n${vorgangsWatchdog.meldungen.map((m) => `- ${m}`).join("\n")}`
          : null
      ].filter(Boolean).join("\n\n");
      const combinedText = kernText.length > 2000
        ? `Meldung gekürzt: ${reports.length} Mandate im Bericht, WhatsApp zeigt nur die ersten 2000 Zeichen`
          + ` (vollständig im Webhook und in der JSON-Antwort).\n\n${kernText}`
        : kernText;
      const kanaele = {
        whatsapp: { konfiguriert: Boolean(String(process.env.CALLMEBOT_PHONE || "").trim() && String(process.env.CALLMEBOT_APIKEY || "").trim()) },
        webhook: { konfiguriert: Boolean(String(process.env.HELMUT_MONITORING_WEBHOOK_URL || "").trim()) }
      };
      if (dryRun) {
        return { dryRun: true, ok: overallOk, tenants: tenantIds.length, text: combinedText, kanaele, reports, vorgangsWatchdog, ...(briefingStufen ? { briefingStufen } : {}) };
      }
      // EINE aggregierte Nachricht je Kanal (Alarm feuert, wenn IRGENDEIN Mandat nicht ok ist).
      // Härtungs-Sprint: Zustand/Blocker/rollierende Crawl-Sicht des SCHLECHTESTEN
      // Mandats fließen mit — stabile Ereigniskennung + Webhook-Payload brauchen sie.
      const alertRank = { alarm: 2, warnung: 1, ok: 0 };
      const worstRolling = reports.map((r) => r.rollingCrawl).filter(Boolean)
        .sort((a, b) => (alertRank[b.alertLevel] || 0) - (alertRank[a.alertLevel] || 0))[0] || null;
      const leadReport = reports.find((r) => !r.ok) || reports[0] || {};
      // Zustand und Schweregrad dürfen dem Gesamtergebnis nicht widersprechen: feuert der
      // Alarm allein wegen der Briefingstufen oder des Vorgangs-Watchdogs, sind ALLE
      // Mandatsreports grün — dann würde `leadReport` „Gesund/ok" neben `ok:false`
      // stellen. Der Payload trägt deshalb den eskalierten Wert (Review-Befund).
      const aggregatZustand = !overallOk && leadReport.severity === "ok"
        ? { state: "Gestört", severity: "alarm" }
        : { state: leadReport.state, severity: leadReport.severity };
      const aggregate = {
        ok: overallOk, text: combinedText,
        state: aggregatZustand.state, severity: aggregatZustand.severity,
        healthBlockers: [
          ...reports.flatMap((r) => r.healthBlockers || []),
          ...(watchdogAlarm ? ["vorgangsbildung-ohne-endzustand"] : []),
          ...((briefingStufen && briefingStufen.gruende) || [])
        ],
        healthWarnings: [
          ...reports.flatMap((r) => r.healthWarnings || []),
          ...(vorgangsWatchdog && vorgangsWatchdog.zustand === "warnung" ? ["vorgangsbildung-rueckstand"] : []),
          ...((briefingStufen && briefingStufen.hinweise) || []),
          // Messlücken der Briefingstufen sind weder Grund noch Grün — sie werden als
          // Warnung mitgeführt, damit sie im Payload nicht stillschweigend verschwinden.
          ...((briefingStufen && briefingStufen.unbestimmt) || [])
        ],
        rollingCrawl: worstRolling,
        overdueCrons: reports.flatMap((r) => r.overdueCrons || []),
        googleUrlResolutionRate: reports.map((r) => r.googleUrlResolutionRate).filter((x) => x != null).sort((a, b) => a - b)[0] ?? null
      };
      const [delivery, webhook] = await Promise.all([
        sendCallMeBotMessage(buildAlarmText(aggregate)),
        sendMonitoringWebhook(aggregate)
      ]);
      const whatsappBroken = delivery && delivery.sent === false && !delivery.skipped;
      const webhookBroken = webhook && webhook.sent === false && !webhook.skipped;
      if (whatsappBroken || webhookBroken) {
        await accounts.recordSystemError({
          scope: "health-report",
          message: `Alarm-Zustellung fehlgeschlagen: ${whatsappBroken ? "WhatsApp " + (delivery.reason || "HTTP " + (delivery.status || "?")) : ""} ${webhookBroken ? "Webhook " + (webhook.reason || "HTTP " + (webhook.status || "?")) : ""}`.trim(),
          path: "/api/cron/health-report"
        }).catch(() => {});
      }
      // webhook.skipped kann auch "duplicate-event" (bereits zugestellt) sein —
      // das ist KEIN unkonfigurierter Kanal (Review-Fix: unconfigured-Flag).
      if (!overallOk && delivery && delivery.skipped && webhook && webhook.skipped && webhook.unconfigured === true) {
        await accounts.recordSystemError({
          scope: "health-report",
          message: "Nicht-grüner Health-Report, aber KEIN Alarmkanal konfiguriert (CALLMEBOT_* und HELMUT_MONITORING_WEBHOOK_URL fehlen).",
          path: "/api/cron/health-report"
        }).catch(() => {});
      }
      return { ok: overallOk, tenants: tenantIds.length, text: combinedText, delivery, webhook, reports, vorgangsWatchdog, ...(briefingStufen ? { briefingStufen } : {}) };
    });
  }

  if (url.pathname === "/api/cron/lage-check") {
    if (!authorizeCron(request, url, response)) return;
    // V3: Lage-Check regeneriert kein V2-Briefing mehr — bei neuer Lage werden die
    // frischen Items in Knowledge Objects + Decisions gefaltet (runLageCheck).
    // Hart begrenzt (280s < maxDuration 300s), damit der Cron IMMER antwortet;
    // der interne Understanding-Loop ist zeitbudgetiert + fail-safe.
    return handleAsync(response, async () => {
      const t0 = Date.now();
      // Mandate aus der Datenbank; je Mandat Check + Push, isoliert und zeitbudgetiert.
      // Aeusseres Gesamt-Timeout 280s < maxDuration 300s: die Antwort kommt IMMER,
      // auch wenn ein einzelner Mandats-Check sein Einzelbudget ausschoepft.
      const laufId = helmutRunId("cron-lage-check", t0);
      // GETEILTE ERFASSUNG (Befund 05.09.2026): der Quellenabruf des Lage-Checks ist fachlich
      // global und lief trotzdem je Mandat. Er laeuft jetzt EINMAL im Vorlauf; jedes Mandat
      // bekommt danach exakt die Sicht, die sein Einzelabruf ergeben haette. Scheitert der
      // Vorlauf, faellt jedes Mandat unveraendert auf seinen Einzelabruf zurueck.
      let lageErfassungLauf = null;
      const summary = await withTimeout(runCronForTenants("lage-check", async (tenantId, scheibe) => {
        const profile = await activeProfile(tenantId);
        const val = validateProfile(profile);
        if (val.disabled) return { skipped: true, reason: "profil-deaktiviert" };
        // OBERGRENZE DIESES MANDATS (Befund 05.09.2026). Bis hierher stand hier ein fester
        // innerer Timeout von 240 000 ms — exakt so gross wie das GESAMTE Laufbudget. Ein
        // einziges langsames Mandat konnte damit alle uebrigen aushungern, und genau das ist
        // am 05.09. passiert (Lauf `cron-lage-check-20260905100015-he8tk`: 241,7 s, ein Mandat
        // begonnen und in seinen eigenen Timeout gelaufen, vier mit `zeitbudget` nie begonnen).
        // Jetzt gilt die Zeitscheibe der Fairnessschleife: der faire Anteil an der RESTZEIT,
        // nie mehr als das aeussere Funktionsfenster. Sie ist eine Obergrenze, keine
        // Reservierung — wer frueher fertig ist, gibt die Restzeit sofort zurueck.
        const funktionsFristMs = t0 + 280000;
        const mandatsFristMs = Number(scheibe && scheibe.fristMs) > 0
          ? Math.min(Number(scheibe.fristMs), funktionsFristMs)
          : funktionsFristMs;
        const mandatsBudgetMs = Math.max(1, Math.min(
          Number(scheibe && scheibe.scheibeMs) > 0 ? Number(scheibe.scheibeMs) : 240000,
          funktionsFristMs - Date.now()
        ));
        // RESTZEITWACHE (§29): absolute Deadline, jetzt zusaetzlich durch die Mandatsscheibe
        // begrenzt. Auch ein nach innerem Timeout verlassener Lauf startet damit keinen
        // Modellaufruf mehr, der das Funktionsende nicht ueberleben wuerde.
        const lageCheck = await withTimeout(runLageCheck(tenantId, {
          deadlineMs: mandatsFristMs,
          geteilteErfassung: lageErfassungLauf
        }), mandatsBudgetMs, "cron-lage-check")
          .catch((error) => ({ status: "stable", bounded: true, reason: "lage-check-timeout", error: error && error.message }));
        // Der Push teilt sich die Scheibe mit dem Check: er bekommt hoechstens die Restzeit
        // dieses Mandats, nie mehr die vollen 30 s aus einem bereits erschoepften Budget.
        const pushBudgetMs = Math.max(1, Math.min(30000, mandatsFristMs - Date.now()));
        const push = await withTimeout(sendLageChangePush(lageCheck, profile), pushBudgetMs, "cron-lage-push")
          .catch((error) => ({ ok: false, reason: "push-timeout", error: error && error.message }));
        // P29-1: der innere Timeout maskiert sich fuer die PUSH-Logik bewusst als
        // status:'stable' (kein Push auf unbekannter Lage) — fuer die Fairness-
        // Buchfuehrung wird er hier als Fehler ausgewiesen statt als Erfolg gebucht.
        const lageTimeout = Boolean(lageCheck && lageCheck.bounded === true);
        const pushTimeout = Boolean(push && push.ok === false && push.reason === "push-timeout");
        const pushPersistenzfehler = istPushPersistenzfehler(push);
        return {
          lageCheck,
          push,
          ...(lageTimeout || pushTimeout || pushPersistenzfehler ? { ok: false, bounded: true, reason: lageTimeout ? (lageCheck.reason || "lage-check-timeout") : pushTimeout ? "push-timeout" : (push.reason || "push-nicht-persistiert") } : {})
        };
      }, {
        deadlineMs: 240000,
        runId: laufId,
        vorlauf: async (tenantIds, opts) => {
          lageErfassungLauf = await runGeteilteLageErfassung({
            tenantIds, runId: opts && opts.runId, deadlineMs: opts && opts.fristMs
          });
          return lageErfassungLauf;
        }
      }), 280000, "cron-lage-check-gesamt")
        .catch(async (error) => {
          const vermerk = await markiereAeusseresCronTimeout("lage-check", laufId, t0);
          return {
            ok: false, bounded: true, reason: "lage-check-timeout", error: error && error.message,
            lauf: { laufId, timeoutVermerkGespeichert: Boolean(vermerk && vermerk.ok) }
          };
        });
      console.log(`[cron/lage-check] ${Date.now() - t0}ms tenants=${summary && summary.tenants} bounded=${Boolean(summary && summary.bounded)} lauf=${laufId}`);
      return summary;
    });
  }

  // Vorwaerm-Lauf: erzeugt das Lage-Briefing pro Profil einmal (generate-if-missing),
  // damit die erste Oeffnung des Tages sofort aus dem Cache liest. CRON_SECRET-geschuetzt.
  if (url.pathname === "/api/cron/lage-briefing") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      const lageBriefingStartMs = Date.now();
      const ganztags = url.searchParams.get("betrieb") === quellenTagesbetrieb.MODUS;
      if (ganztags
        && !quellenTagesbetrieb.ausgabeFaellig("lage", lageBriefingStartMs))
        return { ok: true, uebersprungen: true, grund: "kein-berliner-ausgabefenster" };
      const quellenBis = ganztags ? quellenTagesbetrieb.zeiten(lageBriefingStartMs).redaktionsschluss : null;
      const lageBriefingRunId = helmutRunId("briefing-lage", lageBriefingStartMs);
      // ═══ FUENFTER AUFTRAGSTYP (E1, OP-30): NARRATIV UEBER DIE WARTESCHLANGE ═══════════
      // DEFAULT AUS. Nur wenn BEIDE Flags gesetzt sind (`HELMUT_SCALABLE_PIPELINE` und
      // `HELMUT_NARRATIV_QUEUE`), ersetzt dieser Zweig die Direktschleife unten — als
      // `return`, damit es strukturell KEINE Konstellation gibt, in der beide Pfade
      // dasselbe Narrativ erzeugen (dieselbe Bauform wie `cronSchwererPfad`).
      // Der Slot bleibt derselbe (05:45Z, maxDuration 300); er arbeitet jetzt als Worker
      // ausschliesslich faellige `tenant_narrative`-Auftraege ab. Geplant werden die
      // Auftraege vom Scheduler der schweren Crons (`planeArbeit`), nicht hier.
      if (scalablePipeline.narrativUeberWarteschlange()) {
        return narrativSlotLauf({ slot: "morgen", startMs: lageBriefingStartMs, runId: lageBriefingRunId });
      }
      const lageDiagnose = require("./lib/helmut/lage-laufdiagnose");
      const mandatsErgebnisse = [];
      const fachlichLeer = new Set(["no-vorgaenge", "no-current-sources", "parlamentarischer-kontext"]);
      // Dieselbe aktive Zielmenge und persistente Fortsetzung wie beim Morgenlauf.
      // Keine Bevorzugung einzelner Profilklassen; Ablehnungen bleiben Ablehnungen.
      const summary = await runCronForTenants("lage-briefing", async (tenantId, scheibe) => {
        try {
          const profile = await activeProfile(tenantId);
          if (validateProfile(profile).disabled)
            return { userId: tenantId, available: false, reason: "profil-deaktiviert", ok: false };
          const versorgung = await require("./lib/helmut/quellen-versorgungsstand").lese({
            mandat: tenantId, profil: profile, jetztMs: lageBriefingStartMs, quellenBis
          });
          const rueckstand = versorgung && versorgung.zustand !== "kein-bekannter-rueckstand";
          const res = await buildLageBriefing(profile, { politicianId: tenantId, quellenBis,
            narrativFristMs: scheibe?.fristMs, regulaererMorgenlauf: ganztags, ...(versorgung ? { versorgung } : {}) })
            .catch(e => ({ available: false, reason: "error", diagnose: lageDiagnose.sichereDiagnose(e?.diagnose) }));
          const diagnose = lageDiagnose.sichereDiagnose(res.diagnose);
          const ergebnis = lageDiagnose.mandatsErgebnis(tenantId, res);
          mandatsErgebnisse.push(ergebnis);
          return { userId: tenantId, available: ergebnis.lageGespeichert, fromCache: res.fromCache,
            ausgabeAbgeschlossen: res.ausgangOffen !== true && (ergebnis.lageGespeichert
              || fachlichLeer.has(ergebnis.grund) || res.fachlichAbgewiesen === true),
            ...(res.fachlichAbgewiesen === true ? { fachlichAbgewiesen: true } : {}),
            reason: res.ausgangOffen === true ? ergebnis.grund
              : rueckstand ? "quellenversorgung-" + versorgung.zustand : res.reason || null,
            vorgaenge: (res.vorgaenge || []).length, ...(versorgung ? { versorgung } : {}),
            ...(diagnose ? { diagnose } : {}),
            ...(ergebnis.lageGespeichert && res.teilstand?.vollstaendig !== false && !rueckstand
              && !require("./lib/helmut/lage-quellenbeleg").zurueckhaltung(res.qualitaet).length && res.ausgangOffen !== true && !res.fachlichAbgewiesen ? {} : { ok: false }) };
        } catch (error) {
          const diagnose = lageDiagnose.sichereDiagnose(error?.diagnose);
          const res = { available: false, reason: "profil-fehler", ...(diagnose ? { diagnose } : {}) };
          mandatsErgebnisse.push(lageDiagnose.mandatsErgebnis(tenantId, res));
          return { userId: tenantId, ...res, vorgaenge: 0, ok: false };
        }
      }, { deadlineMs: 240000, runId: lageBriefingRunId, gleichberechtigt: true, persistenzPflicht: true });
      const results = summary.results || [];
      const skipped = results.filter(r => r.skipped || r.reason === "profil-deaktiviert").length;
      // P0-1: echte Lage-Briefing-Vorwaerm-Laufzeit persistieren (Zaehler/Status, kein Text).
      // W-2: kein `.catch(() => {})` mehr — recordProcessRun wirft nicht, sondern
      // liefert ein Ergebnis; ein Telemetriefehler wird im Abschlussstatus ausgewiesen.
      const lageErfolg = results.filter(r => r.available === true).length;
      const lageFehler = results.filter(r => r.fachlichAbgewiesen === true || (!r.ausgabeAbgeschlossen
        && !["zeitbudget", "laeuft-bereits", "profil-deaktiviert", "profil-ohne-id"].includes(r.reason))).length;
      // Ein gespeicherter Text kann bei offenem/unbekanntem Quellenstand
      // verfuegbar sein. Der ausdrueckliche Einzelfehler gilt auch im Abschluss.
      // Auch eine lokal festgestellte Ablehnung mit bestätigtem Modellbeleg
      // beendet die Phase. Fachfehler bleiben sichtbar, unklare Ausgänge sperren.
      const ausgabeAbgeschlossen = summary.ok !== false && !summary.fairnessGestoert
        && results.length === summary.tenants && results.every(r => r.ausgabeAbgeschlossen === true);
      const lageVollstaendig = ausgabeAbgeschlossen && lageErfolg === summary.tenants && results.every(r => r.ok !== false);
      const lageTelemetrie = await recordProcessRun({
        process: "briefing-lage", runId: lageBriefingRunId, mode: "cron", location: helmutExecLocation(),
        startedAt: new Date(lageBriefingStartMs).toISOString(), finishedAt: new Date().toISOString(),
        durationMs: Date.now() - lageBriefingStartMs,
        processed: results.length - skipped, deferred: skipped, fehlgeschlagen: lageFehler,
        // Nur tatsaechlich bearbeitete Profile: inaktive/zeitbedingt ausgelassene
        // Zeilen verdraengen keine der bis zu 500 Einzeldiagnosen im Speicher.
        mandatsErgebnisse,
        zielmenge: summary.tenants,
        status: summary.ok === false || lageFehler ? "failed"
          : !lageVollstaendig ? "partial" : "success"
      });
      if (!lageTelemetrie.ok || !ausgabeAbgeschlossen) releaseWartung.wirkungUnklar("lagebriefing-abschluss");
      return {
        prewarmed: lageErfolg, gestartet: results.length - skipped, uebersprungen: skipped,
        vollstaendig: lageVollstaendig, ausgabeAbgeschlossen,
        zielmenge: summary.tenants, fairness: summary.fairness,
        ...(summary.reason ? { reason: summary.reason } : {}),
        results,
        lauftelemetrie: { gespeichert: lageTelemetrie.ok, vollstaendig: lageTelemetrie.vollstaendig, fehler: lageTelemetrie.fehler }
      };
    });
  }

  // ═══ ZWEITER MORGENSLOT (Kapazitaetssprint 2026-08-09) ═══════════════════════════════════
  // WOFUER: ein Morgenslot traegt begrenzt viele Lage-Narrative (230 s Arbeitsbudget je
  // Worker, hoechstens 8 Worker). Fuer 200 Mandate mit Reserve reicht ein Slot nicht — die
  // Rechnung steht in `docs/betrieb/op30-kapazitaet-morgenslots-2026-08-09.md`. Der zweite
  // Slot holt, was der erste nicht geschafft hat, und baut Rueckstand aus der Nacht ab.
  //
  // WARUM EINE EIGENE ROUTE UND NICHT EIN ZWEITER ZEITEINTRAG AUF `lage-briefing`:
  // bei AUSGESCHALTETEN Flags liefe `lage-briefing` seine Direktschleife — ein zweiter
  // Zeiteintrag wuerde die BESTEHENDE Production-Verarbeitung verdoppeln. Diese Route
  // dagegen ist ein reiner Warteschlangen-Slot: sie hat KEINEN Altpfad.
  //
  // DIE DREI RIEGEL, in dieser Reihenfolge und VOR jedem Datenbankschreibzugriff und jedem
  // Modellaufruf:
  //   1. `authorizeCron` (fail closed: 503 ohne Secret, 403 bei falschem Secret),
  //   2. `narrativUeberWarteschlange()` — beide Flags muessen an sein,
  //   3. der Handler selbst prueft die Flaggrenze noch einmal (scalable-pipeline).
  // Ein versehentlich ausgeloester Slot bei ausgeschalteten Flags schreibt NICHTS: keine
  // Lauftelemetrie, keine Warteschlangenzeile, kein Modellaufruf. Er antwortet und endet.
  //
  // AUFTEILUNG DER ARBEIT: es gibt keine. Beide Slots ziehen aus DERSELBEN Warteschlange,
  // und `helmut_claim_jobs` reserviert atomar mit `for update skip locked` — zwei Slots
  // koennen denselben Auftrag nicht bekommen, auch wenn sie sich zeitlich ueberlappen. Eine
  // Partitionierung waere zusaetzliche Mechanik ohne zusaetzliche Sicherheit.
  if (url.pathname === "/api/cron/lage-briefing-nachlauf") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      if (!scalablePipeline.narrativUeberWarteschlange()) {
        // KEIN Schreibvorgang, kein Modellaufruf, keine Telemetriezeile — und ein ehrliches
        // Wort statt eines stillen 200ers.
        console.log("[cron/lage-briefing-nachlauf] uebersprungen — OP-30-Flags aus, keine Verarbeitung");
        return {
          pfad: "aus", ok: true, uebersprungen: true, verarbeitet: 0,
          grund: "flags-aus: HELMUT_SCALABLE_PIPELINE und HELMUT_NARRATIV_QUEUE muessen beide an sein"
        };
      }
      const nachlaufStartMs = Date.now();
      return narrativSlotLauf({
        slot: "nachlauf",
        startMs: nachlaufStartMs,
        runId: helmutRunId("briefing-lage-nachlauf", nachlaufStartMs)
      });
    });
  }

  // Provenienz-Backfill fuer BESTEHENDE Vorgaenge (kein KI-Call). ?secret=CRON_SECRET.
  // ?dryRun=1 zeigt nur, was verlinkt wuerde; ?days= / ?limit= steuern das Zeitfenster.
  if (url.pathname === "/api/debug/lage-backfill") {
    if (!authorizeCron(request, url, response)) return;
    // Review-Fix (Phase 9): Default war ein SCHREIBLAUF per GET (dryRun nur mit
    // ?dryRun=1). Jetzt wie ko-enrichment/presentation: GET = immer Dry-Run,
    // echter Lauf nur per POST (+ Bearer-Secret; hasAdminBypass befreit vom CSRF).
    return handleAsync(response, async () => {
      const days = Number(url.searchParams.get("days")) || undefined;
      const limit = Number(url.searchParams.get("limit")) || undefined;
      const dryRun = request.method !== "POST" || url.searchParams.get("dryRun") === "1";
      return { mode: dryRun ? "dry-run (Schreiblauf nur per POST)" : "execute", ...(await backfillProvenance({ days, limit, dryRun })) };
    });
  }

  // Presentation-Fields-Backfill fuer BESTEHENDE Vorgaenge (manueller Wartungs-Trigger).
  // Geschuetzt durch CRON_SECRET (authorizeCron ist FAIL CLOSED: 503 ohne Secret, 403 bei
  // falschem Secret). Wie die uebrigen /api/cron|debug-Routen per GET + Bearer-Secret:
  // GET umgeht den globalen CSRF-Guard (der jeden POST ohne Session-Token blockt), und da
  // Query-Secrets standardmaessig AUS sind, MUSS das Secret im Authorization-Header stehen
  // -- kein Prefetch/Link kann den Lauf ausloesen. KEINE Cron-Anbindung, KEINE automatische
  // Ausfuehrung. SICHER per Default: nur DRY-RUN (Plan + Kostenschaetzung, KEINE KI-Calls,
  // kein Schreibvorgang); ein echter Lauf passiert ausschliesslich mit ?execute=1.
  // ?limit= begrenzt optional die Menge. Der Backfill selbst ist idempotent.
  if (url.pathname === "/api/admin/presentation-backfill") {
    if (!authorizeCron(request, url, response)) return;
    // Review-Fix (Phase 9): echter Lauf (execute=1, KI-Calls + KO-Writes) nur per
    // POST — wie ko-enrichment-backfill. GET bleibt Dry-Run (Plan + Kosten).
    // POST mit Bearer-Secret passiert den CSRF-Guard via hasAdminBypass.
    if (url.searchParams.get("execute") === "1" && request.method !== "POST") {
      response.writeHead(405, jsonHeaders());
      response.end(JSON.stringify({ error: "Ausführung nur per POST. GET liefert ausschließlich die Dry-Run-Vorschau." }, null, 2));
      return undefined;
    }
    return handleAsync(response, async () => {
      const limit = Number(url.searchParams.get("limit")) || undefined;
      const dryRun = !(request.method === "POST" && url.searchParams.get("execute") === "1"); // Default DRY-RUN
      const result = await backfillPresentationFields({ dryRun, limit });
      return { ok: !(result && result.skipped), mode: dryRun ? "dry-run" : "execute", result };
    });
  }

  // C11b: Hintergrund-Understanding fuer als 'pending' vorgemerkte Vorgaenge (C7c+C8).
  // Verarbeitet alle offenen pending-KOs unabhaengig vom Crawl-Lauf.
  // Geschuetzt durch CRON_SECRET (fail closed). Hinter HELMUT_V3_STORE + KI-Key.
  if (url.pathname === "/api/cron/understanding") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      // P0-1: echte Wall-Clock-Messung des dedizierten Understanding-Cron-Laufs.
      const understandingStartMs = Date.now();
      const runId = helmutRunId("understanding-cron", understandingStartMs);
      // P1-4 (freigabepflichtig, Default AUS): begrenzte Recovery fehlgeschlagener
      // Wissensobjekte VOR dem Lauf — sie werden bounded auf 'pending' zurückgesetzt
      // und in DIESEM Lauf gleich mitverstanden. Ohne Flag ein No-Op (kein Prod-Write).
      const recovery = await recoverFailedUnderstanding({
        listFailed: (limit) => listFailedKnowledgeObjects({ limit }),
        resetToPending: (vid) => resetUnderstandingToPending(vid),
        markTerminal: (vid) => markUnderstandingTerminal(vid),
        readRetries: () => getUnderstandingRetries(),
        writeRetries: (map) => saveUnderstandingRetries(map)
      }).catch((e) => ({ skipped: true, reason: "recovery-error", error: e && e.message }));
      if (recovery && (recovery.retried || recovery.terminal)) {
        console.log(`[cron/understanding] recovery: ${JSON.stringify({ retried: recovery.retried, terminal: recovery.terminal })}`);
      }
      const rawDocs = await listRecentRawDocuments(500);
      // ZEITBUDGET (Default 240s): der serielle KI-Understanding-Loop darf die
      // Serverless-Funktion nicht über ihr Limit (300s) treiben. Rest bleibt pending
      // und wird beim nächsten Lauf nachgeholt (idempotent).
      // Punkt 17 (Review-Korrektur): dieselbe Laufkennung, die recordProcessRun
      // unten schreibt, MUSS auch in den Kostenlog. Ohne sie blieb ausgerechnet
      // der dedizierte Understanding-Cron — ein Hauptkostenpfad — bei den Kosten
      // je Lauf auf die Zeitfenster-Rekonstruktion angewiesen.
      // RESTZEITWACHE (§29): absolute Deadline gegen maxDuration 300s.
      const result = await runPendingUnderstandingShadow(rawDocs, {
        budgetMs: Number(process.env.HELMUT_UNDERSTAND_BUDGET_MS || 240000),
        deadlineMs: understandingStartMs + 280000, runId
      });
      // KANONISCHE LAUFBILANZ (Befund 2026-08-30): Zaehler UND Gesamtstatus stammen aus
      // EINER Ableitung ueber die Fachtelemetrie (lib/helmut/lauf-bilanz.js) — nicht
      // mehr aus einer zweiten, hier von Hand gefuehrten Zaehlung ueber `results`.
      // "processed" zaehlt weiterhin `saved` + `updated` (Gruppe `verarbeitet`), damit
      // ein Nachholauf, der ausschliesslich bestehende Vorgaenge fortgeschrieben hat,
      // nicht als "0 verarbeitet" erscheint.
      const bilanz = laufBilanz(result);
      // NICHT `?? 0` (Review-Befund 2026-08-31): ist die Bilanz nicht abrechenbar, bleibt
      // die verarbeitete Menge UNBEKANNT und wird als `null` gespeichert. Eine harte 0
      // waere erneut eine Aussage, die der Lauf nie gemacht hat.
      const processed = bilanz.gespeichert;
      console.log(`[cron/understanding] rawDocs=${rawDocs.length} Ergebnis: ${JSON.stringify({ processed, result })}`);
      if (bilanz.stimmig === false) {
        // Die vier Hauptzaehler decken die Arbeitsliste nicht ab. Der Widerspruch schlaegt
        // seit dem Review vom 31.08. bereits im STATUS durch (`partial`/`failed`, Fehlerklasse
        // `zaehlerwiderspruch`); diese Zeile macht ihn zusaetzlich im Laufprotokoll sichtbar.
        console.error(`[cron/understanding] ZAEHLERWIDERSPRUCH ${JSON.stringify({
          runId, gespeichert: bilanz.gespeichert, uebersprungen: bilanz.uebersprungen,
          fehlgeschlagen: bilanz.fehlgeschlagen, vertagt: bilanz.vertagt,
          summe: bilanz.gesamt, cluster: bilanz.cluster
        })}`);
      }
      // P0-1: Understanding-Batch-Laufzeit persistieren (Auth-Store, scalar-only, PII-frei).
      // W-2: kein `.catch(() => {})` mehr — Telemetriefehler werden strukturiert
      // geloggt (recordProcessRun intern) und hier im Abschlussstatus ausgewiesen.
      const cronTelemetrie = await recordProcessRun({
        process: "understanding-cron", runId, mode: "cron", location: helmutExecLocation(),
        startedAt: new Date(understandingStartMs).toISOString(), finishedAt: new Date().toISOString(),
        durationMs: Date.now() - understandingStartMs,
        processed,
        // Die vier disjunkten Hauptzaehler aus derselben Quelle wie der Status.
        // Vertagte Arbeit bleibt eigenstaendig sichtbar und ist KEIN Fehler.
        gespeichert: bilanz.gespeichert,
        uebersprungen: bilanz.uebersprungen,
        fehlgeschlagen: bilanz.fehlgeschlagen,
        deferred: bilanz.vertagt,
        skippedStore: result && result.counts && result.counts["skipped-store"],
        reason: result && result.reason,
        zielmenge: rawDocs.length,
        status: bilanz.status,
        fehlerklasse: bilanz.fehlerklasse,
        telemetrie: result && result.telemetrie
      });
      return {
        ok: true, rawDocsLoaded: rawDocs.length, processed, result, recovery,
        lauftelemetrie: { gespeichert: cronTelemetrie.ok, vollstaendig: cronTelemetrie.vollstaendig, fehler: cronTelemetrie.fehler }
      };
    });
  }

  // ── RÜCKSTANDSSCHLEIFE DES VERSTEHENS (Kapazitätssprint 2026-08-31) ─────────────────
  // Eigene, zeitversetzte Läufe für die ÄLTESTEN wartenden Vorgänge. Der Motor ist
  // byte-identisch derselbe (runPendingUnderstandingShadow: CAS, Fencing, Vorgangs-
  // wache, Restzeitwache, Laufbilanz aus PR #283) — verändert sind ausschließlich
  // drei Abhängigkeiten:
  //   1. Auswahl: älteste zuerst (created_at.asc) statt jüngst-zuerst — behebt das
  //      belegte Verhungern (8.895 von 9.080 pending älter als 24 h, Abfluss fast
  //      nur <24 h; Beleg docs/betrieb/understanding-kapazitaet-2026-08-31.md).
  //   2. Budgetklasse: callType 'understanding-rueckstand' bucht am atomaren
  //      Choke-Point NICHT priorisiert (effectiveMax = Tagesdeckel − Reserve) —
  //      Rückstandsarbeit kann der Frischverarbeitung nie die dokumentierte
  //      Verstehens-Reserve nehmen und den Tagesdeckel nie überschreiten.
  //   3. Vorprüfung: Laufdeckel + Budget-Boden (fail closed; unklarer Budgetstand
  //      erlaubt nichts — Rückstandsabbau ist immer aufschiebbar).
  // KEIN Recovery-Vorlauf (P1-4 gehört zum Frischpfad). Das globale Understanding-
  // Schloss (TTL 10 min) und die CAS-Reservierung je Vorgang schließen Doppelarbeit
  // mit den Frischläufen aus; die Cron-Zeiten (11:30/17:30 UTC) liegen zusätzlich
  // ≥ 30 min von jedem anderen Slot entfernt.
  if (url.pathname === "/api/cron/understanding-rueckstand") {
    if (!authorizeCron(request, url, response)) return;
    return handleAsync(response, async () => {
      const rueckstandStartMs = Date.now();
      const runId = helmutRunId("understanding-rueckstand", rueckstandStartMs);
      const fenster = verstehenRueckstand.rueckstandFenster();
      const waechter = verstehenRueckstand.baueRueckstandsWaechter({
        canSpendGlobal: () => canSpendLlm(null),
        laufDeckel: verstehenRueckstand.rueckstandLaufDeckel(),
        budgetBoden: verstehenRueckstand.rueckstandBudgetBoden()
      });
      // ── VORAB-BODENPRÜFUNG (Minimal-Cron-Vorbereitung 2026-09-01; Befund 3:
      // Quelle ist der ATOMARE Tageszähler) ─────────────────────────────────────────
      // Dieselbe Boden-Frage wie der Wächter, EINMAL vor jeder Lesearbeit: ein
      // budgetloser Lauf endet in Sekunden mit einer ehrlichen blocked-Quittung
      // statt ~225 s Ladearbeit zu verbrennen (belegt 31.08. 17:30 UTC). Im
      // vorbereiteten 48-Slot-Takt (lib/helmut/minimal-cron.js) ist das die
      // Voraussetzung dafür, dass budgetlose Slots praktisch nichts kosten.
      // QUELLE: storageModul.leseLlmTageszaehler — der maßgebliche atomare Zähler
      // llm_budget_counters (UTC-Tag, Scope global), REIN LESEND. Nicht canSpendLlm:
      // das llmUsage-Log ist verlustbehaftet (~16 %) und würde zu spät blockieren.
      // Fail closed: ein unlesbarer Zähler überspringt den Lauf VOR Wiedervorlage
      // und Rohdokument-/Rückstandslesen; kein Rückfall auf das Log.
      const vorabBoden = await verstehenRueckstand.vorabBodenPruefung({
        leseTageszaehler: () => storageModul.leseLlmTageszaehler(),
        budgetBoden: waechter.budgetBoden
      });
      if (vorabBoden.erlaubt !== true) {
        const vorabTelemetrie = await recordProcessRun({
          process: "understanding-rueckstand", runId, mode: "cron", location: helmutExecLocation(),
          startedAt: new Date(rueckstandStartMs).toISOString(), finishedAt: new Date().toISOString(),
          durationMs: Date.now() - rueckstandStartMs,
          reason: vorabBoden.grund,
          status: "blocked",
          telemetrie: {
            rueckstand: {
              fenster,
              laufDeckel: waechter.laufDeckel,
              budgetBoden: waechter.budgetBoden,
              erlaubnisse: 0,
              vorabBoden: { grund: vorabBoden.grund, used: vorabBoden.used, limit: vorabBoden.limit, remaining: vorabBoden.remaining }
            }
          }
        });
        console.log(`[cron/understanding-rueckstand] Vorab-Bodenprüfung: übersprungen (${vorabBoden.grund}; used=${vorabBoden.used} limit=${vorabBoden.limit} rest=${vorabBoden.remaining})`);
        return {
          ok: true, uebersprungen: true, grund: vorabBoden.grund,
          rueckstand: { fenster, laufDeckel: waechter.laufDeckel, budgetBoden: waechter.budgetBoden, erlaubnisse: 0, vorabBoden },
          lauftelemetrie: { gespeichert: vorabTelemetrie.ok, vollstaendig: vorabTelemetrie.vollstaendig, fehler: vorabTelemetrie.fehler }
        };
      }
      // ── GATE-WIEDERVORLAGE (OP-18, nur bei scharfem Gate) ────────────────────────
      // KI-freier, eng begrenzter Vorlauf (Default 25 Vorgänge, Tagesrotation): prüft
      // einen Ausschnitt der gate-geparkten Vorgänge mit der aktuellen Gate-Version
      // erneut und gibt inzwischen befürwortete frei (Zustand → pending; sie laufen
      // dann regulär durch diese Rückstandsschleife). Bei 'off'/'shadow' ein No-op.
      // FAIL-SAFE gekapselt: ein Fehler hier darf den Rückstandslauf nie verhindern —
      // die nächste Rotation wiederholt die Prüfung.
      let wiedervorlage = null;
      try { wiedervorlage = await pruefeGeparkteNeuBewertung({ runId }); }
      catch (e) {
        wiedervorlage = { fehler: String((e && e.message) || "unbekannt").slice(0, 160) };
        console.error("[cron/understanding-rueckstand] Gate-Wiedervorlage fehlgeschlagen (ignoriert):", e && e.message);
      }
      // Rohdokumente wie im Frischlauf: der Verknüpfungspfad (listVorgangDocuments)
      // trägt die alten Vorgänge; das Fenster dient nur dem Kennungs-Rückfall.
      const rawDocs = await listRecentRawDocuments(500);
      const result = await runPendingUnderstandingShadow(rawDocs, {
        budgetMs: Number(process.env.HELMUT_UNDERSTAND_BUDGET_MS || 240000),
        deadlineMs: rueckstandStartMs + 280000, runId,
        callType: verstehenRueckstand.RUECKSTAND_CALLTYPE,
        listPending: () => listPendingKnowledgeObjects({ limit: fenster, reihenfolge: "aelteste" }),
        canSpend: waechter.canSpend
      });
      const bilanz = laufBilanz(result);
      // Wie im Frischlauf (PR #283): nicht abrechenbare Mengen bleiben null, nie 0.
      const processed = bilanz.gespeichert;
      console.log(`[cron/understanding-rueckstand] rawDocs=${rawDocs.length} fenster=${fenster} erlaubnisse=${waechter.erlaubnisse()} Ergebnis: ${JSON.stringify({ processed, result })}`);
      if (bilanz.stimmig === false) {
        console.error(`[cron/understanding-rueckstand] ZAEHLERWIDERSPRUCH ${JSON.stringify({
          runId, gespeichert: bilanz.gespeichert, uebersprungen: bilanz.uebersprungen,
          fehlgeschlagen: bilanz.fehlgeschlagen, vertagt: bilanz.vertagt,
          summe: bilanz.gesamt, cluster: bilanz.cluster
        })}`);
      }
      const rueckstandTelemetrie = await recordProcessRun({
        process: "understanding-rueckstand", runId, mode: "cron", location: helmutExecLocation(),
        startedAt: new Date(rueckstandStartMs).toISOString(), finishedAt: new Date().toISOString(),
        durationMs: Date.now() - rueckstandStartMs,
        processed,
        gespeichert: bilanz.gespeichert,
        uebersprungen: bilanz.uebersprungen,
        fehlgeschlagen: bilanz.fehlgeschlagen,
        deferred: bilanz.vertagt,
        skippedStore: result && result.counts && result.counts["skipped-store"],
        reason: result && result.reason,
        zielmenge: rawDocs.length,
        status: bilanz.status,
        fehlerklasse: bilanz.fehlerklasse,
        telemetrie: {
          ...((result && result.telemetrie) || {}),
          rueckstand: {
            fenster,
            laufDeckel: waechter.laufDeckel,
            budgetBoden: waechter.budgetBoden,
            erlaubnisse: waechter.erlaubnisse(),
            // PR-C: billable Fehlversuche des Laufs — Zaehlergrundlage der
            // Fehlversuchsquote im Gesundheitsbericht (Azure-Stoerungs-Sicht).
            fehlversuche: bilanz.fehlgeschlagen,
            // Gate-Wiedervorlage (OP-18): eigener, getrennter Zählerblock — bei
            // nicht scharfem Gate steht hier ehrlich {skipped, reason}.
            wiedervorlage
          }
        }
      });
      return {
        ok: true, rawDocsLoaded: rawDocs.length, processed, result,
        rueckstand: { fenster, laufDeckel: waechter.laufDeckel, budgetBoden: waechter.budgetBoden, erlaubnisse: waechter.erlaubnisse() },
        lauftelemetrie: { gespeichert: rueckstandTelemetrie.ok, vollstaendig: rueckstandTelemetrie.vollstaendig, fehler: rueckstandTelemetrie.fehler }
      };
    });
  }

  if (url.pathname === "/api/tasks") {
    if (request.method === "GET") return handleAsync(response, async () => getTasks((await activeProfile(politicianId)).id));
    if (previewMode) return sendPreviewReadOnly(response);
    if (request.method === "POST") return handleJson(request, response, async (body) => saveTask(await normalizeTask(body, politicianId)));
  }

  if (url.pathname.startsWith("/api/tasks/") && request.method === "PATCH") {
    if (previewMode) return sendPreviewReadOnly(response);
    const taskId = decodeURIComponent(url.pathname.replace("/api/tasks/", ""));
    return handleJson(request, response, async (body) => {
      const task = await updateTaskStatus(taskId, body.status, politicianId);
      if (!task) {
        sendNotFound(response);
        return null;
      }
      return task;
    });
  }

  if (url.pathname === "/api/interactions" && request.method === "POST") {
    if (previewMode) return sendPreviewReadOnly(response);
    return handleJson(request, response, async (body) => saveInteraction(await normalizeInteraction(body, politicianId)));
  }

  // Nutzer-Feedback erfassen (jede angemeldete Rolle). Landet in der Admin-Inbox.
  if (url.pathname === "/api/feedback" && request.method === "POST") {
    if (accountAuth && !authUser) return sendUnauthorized(response);
    if (previewMode) return sendPreviewReadOnly(response);
    return handleJson(request, response, async (body) => {
      const type = String(body.type || "").trim().toLowerCase();
      if (!FEEDBACK_TYPES.includes(type)) throw accounts.httpError(400, "Ungueltiger Feedback-Typ.");
      const entry = await saveFeedback({
        politicianId,
        userId: authUser?.id || null,
        userName: authUser?.name || authUser?.email || "Pilot",
        area: String(body.area || "Allgemein").slice(0, 80),
        topic: String(body.topic || "").slice(0, 240),
        type,
        comment: String(body.comment || "").slice(0, 1000)
      });
      return { ok: true, feedback: { id: entry.id } };
    });
  }

  if (url.pathname === "/api/notes") {
    if (request.method === "GET") return handleAsync(response, async () => getUserNotes((await activeProfile(politicianId)).id));
    if (previewMode) return sendPreviewReadOnly(response);
    if (request.method === "POST") return handleJson(request, response, async (body) => saveUserNote(await normalizeUserNote(body, politicianId)));
  }

  // --- Tagesinput (Referent/Admin pflegen bis zu N Termine/Themen pro Mandat) ---
  if (url.pathname === "/api/daily-inputs") {
    if (accountAuth && !authUser) return sendUnauthorized(response);
    if (request.method === "GET") {
      return handleAsync(response, async () => ({
        politicianId,
        max: accounts.MAX_DAILY_INPUTS_PER_DAY,
        inputs: await accounts.listDailyInputs(politicianId, { day: url.searchParams.get("day") || undefined })
      }));
    }
    if (request.method === "POST") {
      if (previewMode) return sendPreviewReadOnly(response);
      if (accountAuth && !requireRoleOr403(response, authUser, ["referent", "admin"])) return undefined;
      return handleJson(request, response, async (body) => {
        const entry = await accounts.addDailyInput({ ...body, politicianId, createdBy: authUser?.id || null });
        // SICHERHEIT/DSGVO: nur die ID loggen, nicht den Freitext-Titel (minimale Audit-
        // Metadaten, wie an jeder anderen recordAudit-Stelle — und die ID bleibt loeschbar
        // ueber die Aufgabe selbst, waehrend der Auth-Store nicht Teil der /api/privacy/
        // delete-Kaskade ist).
        if (accountAuth) await accounts.recordAudit({ action: "daily-input.create", userId: authUser?.id, actorEmail: authUser?.email, politicianId, detail: entry.id });
        return entry;
      });
    }
  }

  if (url.pathname.startsWith("/api/daily-inputs/") && request.method === "DELETE") {
    if (accountAuth && !requireRoleOr403(response, authUser, ["referent", "admin"])) return undefined;
    if (previewMode) return sendPreviewReadOnly(response);
    const inputId = decodeURIComponent(url.pathname.replace("/api/daily-inputs/", ""));
    return handleAsync(response, async () => ({ ok: true, inputs: await accounts.removeDailyInput(inputId, politicianId) }));
  }

  // --- Admin-Bereich (nur Rolle admin) ---
  if (url.pathname === "/api/admin/users") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    if (request.method === "GET") {
      return handleAsync(response, async () => {
        // Offene Einladungen je Konto mitliefern (nur Zeiten, nie Token-Hashes),
        // damit der Admin "Einladung ausstehend / laeuft ab am" anzeigen kann (§6).
        const [users, invites] = await Promise.all([accounts.listUsers(), accounts.listPendingInvites()]);
        return users.map((user) => ({ ...user, invite: invites[user.id] || null }));
      });
    }
    if (request.method === "POST") {
      return handleJson(request, response, async (body) => {
        const role = String(body.role || "").trim().toLowerCase();
        const op03Enrollment = process.env.HELMUT_OP03_HOSTED === "1" && ["abgeordneter", "referent"].includes(role);
        const accountInput = op03Enrollment ? { ...body, active: body.active ?? false } : body;
        const quickStartKeys = ["party", "faction", "committee", "constituency", "state"];
        const hasQuickStart = quickStartKeys.some((key) => String(body[key] || "").trim())
          || (Array.isArray(body.focusTopics) && body.focusTopics.length);
        if (accountInput.active === false && role === "abgeordneter" && hasQuickStart) {
          throw accounts.httpError(400, "Gesperrtes Konto separat anlegen und das Mandatsprofil anschließend bewusst inaktiv speichern.");
        }
        const user = await accounts.createUser(accountInput, { op03Enrollment });
        // Schnellstart: optionale Kern-Mandatsdaten direkt ins Profil schreiben,
        // damit Helmut ab Tag 1 personalisiert. DSGVO: nur berufliche Pflichtfelder,
        // editier-/löschbar durch den/die Abgeordnete:n.
        if (user.role === "abgeordneter" && user.politicianId) {
          if (hasQuickStart) {
            await saveProfile(await normalizeProfile({
              fullName: user.name,
              party: body.party,
              faction: body.faction,
              committee: body.committee,
              constituency: body.constituency,
              state: body.state,
              focusTopics: Array.isArray(body.focusTopics) ? body.focusTopics : undefined
            }, user.politicianId));
          }
        }
        await accounts.recordAudit({ action: "admin.user.create", userId: authUser.id, actorEmail: authUser.email, detail: user.email });
        // Invite-Flow (§6): ohne Passwort angelegte Konten bekommen sofort einen
        // Einladungs-Link. Die Antwort traegt inviteUrl fuer den Interim-Kopierweg
        // (Mail-Versand folgt mit der Domain) + ehrlichen mail.sent-Status.
        // Gesperrt angelegte Konten (active:false, API-Randfall) bekommen keinen
        // Link — createPasswordToken wuerde 409 werfen, NACHDEM der Nutzer schon
        // angelegt ist; der Admin kann aktivieren und dann den Zugangslink erstellen.
        if (user.status === "eingeladen" && user.active !== false) {
          const invite = await issueInvite(request, user);
          return { ...user, inviteUrl: invite.inviteUrl, inviteExpiresAt: invite.expiresAt, mail: invite.mail };
        }
        return user;
      });
    }
  }

  // Explizite Wiederfreigabe: keine Status-/Rollen-/Profilaenderung und kein Invite.
  // Erwarteten Zielzustand innerhalb derselben wiederholbaren Kontomutation pruefen.
  const restoreAccessPath = url.pathname.match(/^\/api\/admin\/users\/([A-Za-z0-9][A-Za-z0-9-]{0,119})\/restore-access$/);
  if (restoreAccessPath) {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    if (request.method !== "POST") {
      response.writeHead(405, jsonHeaders({ Allow: "POST" }));
      response.end(JSON.stringify({ error: "Kontowiederfreigabe verlangt POST." }, null, 2));
      return undefined;
    }
    return handleJson(request, response, async (body) => {
      if (!body || Object.getPrototypeOf(body) !== Object.prototype
          || Object.keys(body).length !== 1 || !Object.hasOwn(body, "expected")) {
        throw accounts.httpError(400, "Erwarteter Kontostand ist erforderlich.");
      }
      const user = await accounts.restoreUserAccess(restoreAccessPath[1], body.expected,
        { userId: authUser.id, sessionToken: auth.readCookie(request, auth.SESSION_COOKIE) });
      await accounts.recordAudit({ action: "admin.user.restore-access", userId: authUser.id, actorEmail: authUser.email,
        politicianId: user.politicianId || null, detail: user.id });
      return user;
    });
  }

  // Zugangslink erstellen (§6): Einladung erneut senden (Konto ohne Passwort,
  // 7 Tage) bzw. Reset-Link (Konto mit Passwort, 1 Stunde). Der Admin fasst nie
  // ein Passwort an — er bekommt nur den Link (Interim-Kopierweg, solange kein
  // Mail-Dienst existiert). Ein neuer Link invalidiert alte offene Links.
  // MUSS vor der generischen /api/admin/users/:id-Route stehen (die matcht POST auch).
  if (url.pathname.startsWith("/api/admin/users/") && url.pathname.endsWith("/invite") && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const inviteUserId = decodeURIComponent(url.pathname.slice("/api/admin/users/".length, -"/invite".length));
    return handleJson(request, response, async () => {
      const target = await accounts.getUserByIdRaw(inviteUserId);
      if (!target) throw accounts.httpError(404, "Nutzer nicht gefunden.");
      if (canUseGoTrue(target)) {
        if (!op03Runtime.configured()) throw accounts.httpError(409, "Der OP-03-Reset ist nicht verfügbar.");
        const base = op03ResetBase(request);
        const actor = { userId: authUser.id, token: auth.readCookie(request, auth.SESSION_COOKIE) };
        const issued = await op03Transition(actor).issueActiveRecovery({ accountId: target.id });
        return { ok: true, purpose: "reset", inviteUrl: op03ResetUrl(base, issued), expiresAt: issued.expiresAt,
          mail: { sent: false, reason: "op03-kopierlink" } };
      }
      if (target.op03Enrollment === true) {
        if (!op03Runtime.configured()) throw accounts.httpError(409, "Die OP-03-Ersteinrichtung ist nicht verfügbar.");
        const base = op03ResetBase(request);
        if (!await bestaetigeOp03Aufnahme(target)) {
          throw accounts.httpError(409, "Für dieses Mandat fehlt eine bestätigte vollständige Tagesausgabe.");
        }
        const actor = { userId: authUser.id, token: auth.readCookie(request, auth.SESSION_COOKIE) };
        const transition = op03Transition(actor);
        if (target.op03Transition?.phase !== "pending") {
          if (target.role === "referent") throw accounts.httpError(409, "Bestätigen Sie zuerst die Mandatsdelegationen für OP 03.");
          const input = { accountId: target.id, confirmedEmail: target.email };
          const plan = await transition.plan(input);
          await transition.prepare({ ...input, expectedVersion: plan.version });
        }
        return zustellenOp03Enrollment(target, base, transition);
      }
      const purpose = target.passwordHash ? "reset" : "invite";
      const issued = await accounts.createPasswordToken(target.id, purpose);
      const linkUrl = passwordSetUrl(request, issued.token);
      const mailContent = purpose === "reset"
        ? inviteMail.buildResetMail({ name: target.name, resetUrl: linkUrl })
        : inviteMail.buildInviteMail({ name: target.name, inviteUrl: linkUrl });
      const mail = await inviteMail.sendAccessMail(
        { to: target.email, ...mailContent },
        { kennung: await kontoKennung(target) }
      );
      const action = purpose === "reset" ? "admin.user.reset-link" : "admin.user.invite";
      // VERSANDSPUR (ergaenzt 02.09., zweiter Reviewbefund): Der Auditeintrag wurde
      // bisher UNABHAENGIG davon geschrieben, ob die Mail tatsaechlich hinausging —
      // und er trug keine Mandatskennung. Damit war er als Nachweis eines externen
      // Versands unbrauchbar: unter dem Kommunikationsriegel entsteht er auch dann,
      // wenn nichts gesendet wurde. Er traegt jetzt die aufgeloeste Kennung UND den
      // tatsaechlichen Versandstatus; erst damit ist er die Quelle, gegen die die
      // Abbruchregel A10 rechnen kann.
      await accounts.recordAudit({
        action, userId: authUser.id, actorEmail: authUser.email,
        politicianId: await kontoKennung(target),
        detail: `${target.email} · versand=${mail && mail.sent === true ? "ja" : "nein"}`
      });
      return { ok: true, purpose, inviteUrl: linkUrl, expiresAt: issued.expiresAt, mail };
    });
  }

  // Nutzer loeschen (nur Admin, ausschliesslich ueber die interne Nutzer-ID aus
  // dem Pfad — nie ueber E-Mail). Loescht GENAU dieses Konto + seine eigenen
  // Sessions/Passwort-Tokens/Zuweisungen; Mandatsinhalte und Audit-Log bleiben
  // unberuehrt (siehe accounts.deleteUser). Schutzregeln (Selbstloeschung,
  // Administratoren) sind dort verdrahtet, nicht hier dupliziert.
  if (url.pathname.startsWith("/api/admin/users/") && request.method === "DELETE") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const targetUserId = decodeURIComponent(url.pathname.replace("/api/admin/users/", ""));
    return handleAsync(response, async () => {
      const result = await accounts.deleteUser(targetUserId, authUser.id);
      await accounts.recordAudit({ action: "admin.user.delete", userId: authUser.id, actorEmail: authUser.email, detail: result.deletedEmail });
      return result;
    });
  }

  if (url.pathname.startsWith("/api/admin/users/") && (request.method === "PATCH" || request.method === "POST")) {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const userId = decodeURIComponent(url.pathname.replace("/api/admin/users/", ""));
    return handleJson(request, response, async (body) => {
      // Umsetzungsnotiz §6: Der Admin fasst nie ein Passwort an. Der fruehere
      // admin-seitige Passwort-Reset ist durch den Zugangslink-Flow ersetzt
      // (POST /api/admin/users/:id/invite) — Passwoerter setzt nur noch die
      // Person selbst ueber /passwort-setzen.
      if (body.password !== undefined && body.password !== "") {
        throw accounts.httpError(400, "Passwoerter werden nicht mehr admin-seitig gesetzt — Zugangslink erstellen (Einladung/Reset).");
      }
      const user = await accounts.updateUser(userId, body, { op03Only: process.env.HELMUT_OP03_HOSTED === "1" });
      await accounts.recordAudit({ action: "admin.user.update", userId: authUser.id, actorEmail: authUser.email, detail: user.email });
      return user;
    });
  }

  // --- Admin-Profilverwaltung (Phase 4): ein Profil je politicianId lesen/bearbeiten ---
  // GET liefert das volle Profil + Validierung (Phase 5) + Versorgungsstatus, damit
  // die Bearbeitungsansicht Vollstaendigkeit, fehlende Pflichtfelder, KI-Budget und
  // ob das Profil technisch/fachlich versorgt wird auf einen Blick zeigt.
  if (url.pathname.startsWith("/api/admin/profile/") && url.pathname.endsWith("/test-briefing") && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const pid = accounts.slugify(decodeURIComponent(url.pathname.slice("/api/admin/profile/".length, -"/test-briefing".length)));
    return handleAsync(response, async () => {
      const profile = await activeProfile(pid).catch(() => null);
      if (!profile) return { ok: false, reason: "no-profile" };
      const validation = validateProfile(profile);
      // Kein KI-Call: countOnly-Lage + V3-Briefing (beide 0-KI) -> zeigt, ob das
      // Profil gerade Karten/Punkte bekaeme. Ein „Testbriefing" ist hier bewusst
      // eine sichere Trockenrechnung, kein teurer Live-Versand.
      let briefingPoints = 0, lageCount = 0;
      try { const b = await buildV3Briefing(profile, pid); briefingPoints = b && b.available ? (b.items || []).length : 0; } catch (_) {}
      try { const l = await buildLageBriefing(profile, { politicianId: pid, countOnly: true }); lageCount = l && l.available ? (l.vorgaenge || []).length : 0; } catch (_) {}
      await accounts.recordAudit({ action: "admin.profile.test-briefing", userId: authUser.id, actorEmail: authUser.email, politicianId: pid });
      return {
        ok: true,
        politicianId: pid,
        zustand: validation.stateLabel,
        bereit: validation.ready,
        kannBriefingErhalten: validation.impact.kannBriefingErhalten,
        briefingPunkte: briefingPoints,
        lageVorgaenge: lageCount,
        hinweis: briefingPoints === 0 && lageCount === 0
          ? (validation.ready ? "Profil ist vollständig, aber es liegen aktuell keine passenden Vorgänge vor (dünne Quellenlage)."
                              : "Profil ist noch nicht vollständig — deshalb keine personalisierten Inhalte.")
          : "Profil erhält Inhalte."
      };
    });
  }

  if (url.pathname.startsWith("/api/admin/profile/")) {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const pid = accounts.slugify(decodeURIComponent(url.pathname.slice("/api/admin/profile/".length)));
    if (!pid) return sendNotFound(response);
    if (request.method === "GET") {
      return handleAsync(response, async () => {
        const stored = await getProfile(tenantContext.requireTenantId(pid, "admin.profile.read"));
        if (!stored) throw accounts.httpError(404, "Profil nicht gefunden.");
        const profile = mergeProfileDefaults(stored);
        const validation = validateProfile(profile);
        // Bundestags-Bereitschaft additiv mitliefern (rein lesend, deterministisch;
        // fuer Landtagsprofile meldet sie sich selbst als nicht zutreffend).
        const bereitschaft = bewerteBundestagsprofil(profile || { id: pid });
        return { profile: profile || { id: pid }, validierung: {
          zustand: validation.state,
          zustandLabel: validation.stateLabel,
          grund: validation.reason,
          bereit: validation.ready,
          nutzbar: validation.usable,
          deaktiviert: validation.disabled,
          fehlendePflichtfelder: validation.missingRequiredLabels,
          budgetProbleme: validation.budgetProblems,
          funktionsauswirkung: validation.impact
        }, bereitschaft: {
          zutreffend: bereitschaft.zutreffend,
          bereit: bereitschaft.bereit,
          fehlend: bereitschaft.fehlend,
          ungueltig: bereitschaft.ungueltig,
          widersprueche: bereitschaft.widersprueche,
          duplikate: bereitschaft.duplikate,
          warnungen: bereitschaft.warnungen,
          betroffeneFunktionen: bereitschaft.betroffeneFunktionen,
          hinweise: bereitschaft.hinweise
        } };
      });
    }
    if (request.method === "POST" || request.method === "PATCH") {
      if (previewMode) return sendPreviewReadOnly(response);
      return handleJson(request, response, async (body) => {
        const saved = await saveProfile(await normalizeProfile(body, pid));
        await accounts.recordAudit({ action: "admin.profile.update", userId: authUser.id, actorEmail: authUser.email, politicianId: pid });
        const validation = validateProfile(saved);
        // Bereitschaft als WARNUNG mitgeben, nicht als Sperre: bestehende Profile
        // duerfen weiter bearbeitet werden; die harte Sperre gilt nur dem neuen
        // Aktivierungsuebergang (provisioning.provisionTenant).
        const bereitschaft = bewerteBundestagsprofil(saved);
        return { profile: saved, validierung: { zustand: validation.state, zustandLabel: validation.stateLabel, bereit: validation.ready, fehlendePflichtfelder: validation.missingRequiredLabels }, bereitschaft: { zutreffend: bereitschaft.zutreffend, bereit: bereitschaft.bereit, hinweise: bereitschaft.hinweise } };
      });
    }
  }

  if (url.pathname === "/api/admin/assignments") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    if (request.method === "GET") return handleAsync(response, () => accounts.listAssignments());
    if (request.method === "POST") {
      return handleJson(request, response, async (body) => {
        const assignments = await accounts.addAssignment(body.userId, body.politicianId,
          { op03Only: process.env.HELMUT_OP03_HOSTED === "1" });
        await accounts.recordAudit({ action: "admin.assignment.add", userId: authUser.id, actorEmail: authUser.email, politicianId: accounts.slugify(body.politicianId), detail: body.userId });
        return { ok: true, assignments };
      });
    }
    if (request.method === "DELETE") {
      return handleJson(request, response, async (body) => {
        const assignments = await accounts.removeAssignment(body.userId, body.politicianId);
        await accounts.recordAudit({ action: "admin.assignment.remove", userId: authUser.id, actorEmail: authUser.email, politicianId: accounts.slugify(body.politicianId), detail: body.userId });
        return { ok: true, assignments };
      });
    }
  }

  if (url.pathname === "/api/admin/overview") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, () => buildAdminOverview());
  }

  // Ergebnisstand je Profil und Berliner Tag: Briefing · Zustellung · Lage (Radar im Briefing).
  // Rein lesend, keine KI. Stufe 4 (brauchbar) nur mit gebundenem Fachurteil, also derzeit nie.
  if (url.pathname === "/api/admin/ergebnisse" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const tag = String(url.searchParams.get("tag") || briefingFrische.berlinTagKey(new Date()));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tag)) { response.writeHead(400, jsonHeaders()); response.end(JSON.stringify({ error: "Ungültiger Tag." })); return undefined; }
    return handleAsync(response, async () => require("./lib/helmut/admin-ergebnisstand").lade({
      profiles: await listFullProfiles(), tag, seite: url.searchParams.get("seite"), proSeite: url.searchParams.get("proSeite") }));
  }

  // Admin-Stats: Heute (1 Tag)
  if (url.pathname === "/api/admin/stats/daily") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, () => getAdminStatsOverview({ days: 1 }));
  }

  // Admin-Stats: Letzte 7 Tage
  if (url.pathname === "/api/admin/stats/weekly") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, () => getAdminStatsOverview({ days: 7 }));
  }

  // Admin-Stats: KI-Kosten (default 30 Tage, ?days=N überschreibbar, max 90)
  if (url.pathname === "/api/admin/stats/costs") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days") || 30) || 30));
    return handleAsync(response, () => getAdminStatsCosts({ days }));
  }

  // Admin-Stats: Crawl-Statistik (default 30 Tage, ?days=N überschreibbar, max 90)
  if (url.pathname === "/api/admin/stats/crawl") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days") || 30) || 30));
    return handleAsync(response, () => getAdminStatsCrawl({ days }));
  }

  // Admin-Stats: Detaillierter Bericht für den letzten Crawl-Lauf.
  if (url.pathname === "/api/admin/stats/crawl-report") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, () => getAdminStatsCrawlReport());
  }

  // Admin-Datenstatus (NUR intern, Betreiber): Gesundheit des Datenmotors heute
  // (global) + Wert/Datenversorgung pro Account. Nutzt vorhandene Crawl-Runs,
  // Stats, LLM-Usage und die V3-Read-Funktionen — keine neue Analytics-Architektur.
  if (url.pathname === "/api/admin/data-status") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, () => buildAdminDataStatus());
  }

  // Tenant-JWT-Modus-Diagnose (NUR Admin, read-only). Zeigt ausschliesslich die
  // PRAESENZ der Konfiguration (Boolean), NIE die Werte selbst -> sichere Vor- und
  // Nach-Pruefung fuer die JWT-Aktivierung (docs/rls-activation-rollout.md Schritt 5).
  // effectiveTransport verraet, ob die App gerade service_role (RLS-Bypass) oder den
  // per-Mandant-authenticated-JWT-Pfad (RLS aktiv) nutzt.
  if (url.pathname === "/api/admin/tenant-mode") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, async () => {
      const jwtEnabled = tenantJwtModeEnabled();
      const isFlag = (v) => ["1", "true", "on", "yes"].includes(String(v || "").trim().toLowerCase());
      // Profil-DB-Modus-Diagnose: zeigt EINZELN, welche Bedingung fuer
      // profileDbModeEnabled() = isFlagOn(HELMUT_PROFILE_DB_MODE) && v3StoreReady()
      // erfuellt ist. Nur Booleans, KEINE Werte/Secrets. So ist auf einen Blick
      // sichtbar, ob der Flag in der Laufzeit ankommt und ob der DB-Profilpfad greift.
      const profileDbEnabled = profileDbModeEnabled();
      // Live-Selbsttest des echten JWT-Profil-Lesepfads: versucht den DB-Read
      // fuer die VORHANDENEN Mandate aus dem Store (mandantenneutral, keine
      // hartkodierte ID). Erfolg bei mindestens einem => App->PostgREST-JWT wird
      // akzeptiert (SUPABASE_JWT_SECRET korrekt). Kein Erfolg bei aktivem Flag
      // => JWT wird abgewiesen (401 PGRST301, Secret-Mismatch) ODER Zeilen fehlen.
      // Nur ausgefuehrt, wenn der DB-Modus aktiv ist; sonst nicht aussagekraeftig.
      let tenantJwtReadWorks = null;
      let tenantReadProbe = "nicht ausgeführt (DB-Modus aus)";
      if (profileDbEnabled) {
        try {
          const knownProfiles = await listProfiles().catch(() => []);
          const probeIds = knownProfiles.map((p) => p.id).filter(Boolean).sort();
          if (!probeIds.length) {
            tenantReadProbe = "nicht ausführbar (keine gespeicherten Mandate)";
          } else {
            let readId = null;
            for (const probeId of probeIds) {
              const probe = await getProfileFromDb(probeId);
              if (probe && probe.id) { readId = probe.id; break; }
            }
            tenantJwtReadWorks = Boolean(readId);
            tenantReadProbe = tenantJwtReadWorks
              ? "OK: Mandatsprofil aus mandate_profiles gelesen (JWT akzeptiert)"
              : "FEHLGESCHLAGEN: kein Profil lesbar (JWT abgewiesen/401 oder Zeilen fehlen) -> Fallback Blob";
          }
        } catch (_) {
          tenantJwtReadWorks = false;
          tenantReadProbe = "FEHLGESCHLAGEN (Ausnahme) -> Fallback Blob";
        }
      }
      // PGRST301-Ursachendiagnose (nur Booleans/Algorithmus, NIE Secret-Werte):
      // secretMatchesLegacy=true => SUPABASE_JWT_SECRET IST das aktive Legacy
      // JWT Secret (HS256 korrekt, Ursache liegt woanders); =false => Secret-WERT
      // ist die Ursache des 401; =null => nicht bestimmbar (Secret/anon-Key fehlt).
      const jwtDiag = diagnoseTenantJwt();
      return {
        flagSet: /^(1|true|on)$/i.test(String(process.env.HELMUT_TENANT_JWT_MODE || "").trim()),
        jwtSecretPresent: Boolean(process.env.SUPABASE_JWT_SECRET),
        anonKeyPresent: Boolean(process.env.SUPABASE_ANON_KEY),
        serviceRolePresent: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
        tenantJwtModeEnabled: jwtEnabled,
        effectiveTransport: jwtEnabled ? "authenticated (per-Mandant-JWT, RLS aktiv)" : "service_role (RLS-Bypass)",
        // --- Profil-DB-Modus (Phase 15) ---
        profileDbModeFlagSet: isFlag(process.env.HELMUT_PROFILE_DB_MODE),
        v3StoreFlagSet: isFlag(process.env.HELMUT_V3_STORE),
        v3StoreReady: v3StoreReady(),
        profileDbModeEnabled: profileDbEnabled,
        // --- Profil-Exklusivmodus (Stufe E): kein globaler helmut_store-Blob-Write mehr ---
        // flagSet zeigt den ROHEN Flag-Wert; enabled erfordert zusaetzlich den DB-Modus.
        profileDbExclusiveFlagSet: isFlag(process.env.HELMUT_PROFILE_DB_EXCLUSIVE),
        profileDbExclusiveEnabled: profileDbExclusiveEnabled(),
        profileWriteTarget: profileDbExclusiveEnabled()
          ? "mandate_profiles (relational-only, kein Blob-Write)"
          : (profileDbEnabled ? "mandate_profiles + helmut_store (Dual Write)" : "helmut_store (Blob-only)"),
        // Divergenz-Signal: wie oft fiel ein SQL-Miss im Dual-Write-Modus auf den
        // Blob zurueck? Dauerhaft >0 => Backfill unvollstaendig (Cutover E noch nicht reif).
        profileBlobReadFallbacks: (getProfileTelemetry() || {}).blobReadFallbacks || 0,
        // Live-Selbsttest: liest der DB-Profilpfad wirklich (JWT akzeptiert)?
        tenantJwtReadWorks,
        tenantReadProbe,
        profileSource: (profileDbEnabled && tenantJwtReadWorks) ? "mandate_profiles (DB)" : "helmut_store (Blob-Fallback)",
        // --- PGRST301-Ursachendiagnose (keine Secret-Werte) ---
        secretMatchesLegacy: jwtDiag.secretMatchesLegacy,
        jwtAlgorithm: jwtDiag.jwtAlgorithm,
        checkedAt: new Date().toISOString()
      };
    });
  }

  // KO-Anreicherung-Backfill (P1-1, NUR Admin). Dry-Run per Default; erst ?execute=1
  // schreibt + ruft KI. Harter 5-EUR-Deckel (nie hoeher, egal was uebergeben wird),
  // fail-closed Budget-Gate, Evidence-Guard gegen erfundene Themen, nur tags/policy_field.
  // Rollback: docs/ko-anreicherung-analyse.md (tags/policy_field wieder leeren).
  if (url.pathname === "/api/admin/ko-enrichment-backfill") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    // Audit-Fix (Folgebranch): Dieser Endpunkt ist ZUSTANDSÄNDERND (KI-Ausgaben
    // bis 5 €/Aufruf, KO-Writes) und lief früher über GET — damit griff der
    // globale CSRF-Guard nicht und ein präparierter Link konnte im Admin-Browser
    // fremdausgelöste Kosten erzeugen. Lesen (Dry-Run-Vorschau) bleibt per GET
    // erlaubt; JEDE Ausführung (execute/bypassBudget) verlangt POST (=CSRF-Guard).
    const wantsExecution = url.searchParams.get("execute") === "1" || url.searchParams.get("bypassBudget") === "1";
    if (wantsExecution && request.method !== "POST") {
      response.writeHead(405, jsonHeaders());
      response.end(JSON.stringify({ error: "Ausführung nur per POST (CSRF-geschützt). GET liefert ausschließlich die Dry-Run-Vorschau." }, null, 2));
      return undefined;
    }
    return handleAsync(response, async () => {
      const execute = request.method === "POST" && url.searchParams.get("execute") === "1";
      const bypassBudget = request.method === "POST" && url.searchParams.get("bypassBudget") === "1";
      const wanted = Number(url.searchParams.get("maxCents"));
      const maxEurCents = Math.min(500, Number.isFinite(wanted) && wanted > 0 ? wanted : 500); // HART <= 5 EUR
      const result = await runKoEnrichmentBackfill({ execute, bypassBudget, maxEurCents }, {
        listKnowledgeObjects: (o) => listKnowledgeObjects(o),
        canSpend: () => canSpendLlm(null),
        // budgetExempt NUR bei explizitem bypassBudget (POST + CSRF + Admin-Rolle
        // + harter 5-EUR-Deckel): seit der atomaren Reservierung am Choke-Point
        // wuerde bypassBudget sonst nur das Pre-Gate umgehen und trotzdem an der
        // Reservierung scheitern — der Parameter waere funktionslos und die
        // Antwort (budgetBypassed:true) eine Luege. Exempt-Calls stehen weiterhin
        // vollstaendig im Kostenlog.
        extractTags: (ko) => extractKnowledgeObjectTags(ko, { politicianId: null, budgetExempt: bypassBudget }),
        derivePolicyFields,
        saveEnrichment: (id, patch) => saveKnowledgeObjectEnrichment(id, patch),
        log: (m) => console.log("[ko-backfill]", m)
      });
      // aiProvider (nur Name, kein Secret) macht sichtbar, ob Azure genutzt wird.
      return { aiProvider: require("./lib/helmut/ai").aiProviderName(), budgetBypassed: bypassBudget && execute, ...result };
    });
  }

  // Interner Pipeline-Recovery (NUR Admin, ueber die bestehende Admin-SESSION — KEIN
  // Debug-Secret). POST-Aktionen sind zusaetzlich CSRF-geschuetzt (globaler Guard).
  // READ ist reine Anzeige (kein KI-Call). Nichts laeuft automatisch — nur je Aufruf.
  if (url.pathname === "/api/admin/recovery-status") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, () => buildPipelineRecoveryStatus());
  }
  // AKTION 1: haengenden/abgelaufenen Understanding-Lock loesen.
  if (url.pathname === "/api/admin/recovery/release-lock" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleJson(request, response, async () => {
      const readLock = async () => readAuthStore().then((s) => (s.pipelineLocks || {})["global-understanding"] || null).catch(() => null);
      const before = await readLock();
      await releasePipelineLock("global-understanding").catch(() => {});
      const after = await readLock();
      return { ok: true, lockVorher: Boolean(before), lockNachher: Boolean(after), geloest: Boolean(before) && !after };
    });
  }
  // AKTION 2: failed -> pending zuruecksetzen. NUR mit ausdruecklicher Bestaetigung
  // (confirm:true). Setzt ausschliesslich understanding_status um — KEINE Rohdokumente
  // werden geloescht, keine anderen Felder angefasst.
  if (url.pathname === "/api/admin/recovery/reset-failed" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleJson(request, response, async (body) => {
      const all = await listKnowledgeObjects({ limit: 1000 }).catch(() => []);
      const failedBetroffen = (all || []).filter((k) => k && k.understanding_status === "failed").length;
      if (!body || body.confirm !== true) {
        return { ok: false, bestaetigungErforderlich: true, failedBetroffen, zurueckgesetzt: 0 };
      }
      const reset = await bulkResetUnderstandingFailed().catch((e) => ({ skipped: true, reason: e && e.message }));
      return { ok: true, failedBetroffen, zurueckgesetzt: failedBetroffen, reset };
    });
  }
  // AKTION 3: vorhandenen Understanding-Lauf starten (runPendingUnderstandingShadow) —
  // KEINE neue Pipeline, zeitbudgetiert wie der Cron. Antwort ist eine skalare
  // Zusammenfassung (keine Secrets, keine rohen Detailfelder).
  if (url.pathname === "/api/admin/recovery/run-understanding" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleJson(request, response, async () => {
      // Request-Start: Marke, um NUR den in DIESEM Lauf gesetzten Lock am Ende zu loesen
      // (ein Lock mit lockedAt >= startTs stammt aus diesem Lauf; aeltere bleiben unberuehrt).
      const startTs = Date.now();
      // KO-Zaehlung vorher/nachher fuer sichtbaren Fortschritt (pending/complete).
      const koCounts = async () => {
        const all = await listKnowledgeObjects({ limit: 1000 }).catch(() => []);
        let pending = 0, complete = 0;
        for (const k of (all || [])) {
          const s = String((k && k.understanding_status) || "");
          if (s === "pending") pending += 1; else if (s === "complete") complete += 1;
        }
        return { pending, complete };
      };
      // LOCK-VORRANG: denselben Lock lesen, den der Status anzeigt (nicht den flag-
      // abhaengigen NO-OP-Lock von runPendingUnderstandingShadow). Existiert ein
      // Eintrag, NICHT starten (kein KI-Call, keine Pipeline) und ehrlich melden:
      // aktiv -> 'understanding-locked', abgelaufen/haengend -> 'understanding-lock-stale'.
      // KEIN Auto-Loesen: der Admin muss bewusst 'Lock loesen' klicken.
      const lockEntry = await readAuthStore()
        .then((s) => (s.pipelineLocks || {})["global-understanding"] || null)
        .catch(() => null);
      if (lockEntry) {
        const abgelaufen = typeof lockEntry.expiresAt === "number" && lockEntry.expiresAt <= Date.now();
        const c = await koCounts();
        return {
          ok: true,
          ergebnis: "uebersprungen",
          grund: abgelaufen ? "understanding-lock-stale" : "understanding-locked",
          lockAktiv: !abgelaufen,
          lockVerdaechtig: abgelaufen,
          verarbeitet: 0,
          zurueckgestellt: 0,
          rohdokumenteGeladen: 0,
          pendingVorher: c.pending, pendingNachher: c.pending,
          completeVorher: c.complete, completeNachher: c.complete,
          zusammenfassung: {}
        };
      }
      const vorher = await koCounts();
      // Laufversuch SOFORT persistieren (bevor der Lauf haengen/gekillt werden kann), damit
      // das Ergebnis einen Reload/Function-Kill uebersteht. Metadaten im bestehenden Auth-Store.
      const startedAtIso = new Date(startTs).toISOString();
      await saveAdminRecoveryLastRun({ startedAt: startedAtIso, finishedAt: null, status: "running", grund: null, pendingVorher: vorher.pending, completeVorher: vorher.complete }).catch(() => {});
      // WEITES Fenster (wie /api/debug/reset-failed-kos): erhoeht die Chance, die
      // Quell-Dokumente der pending-Vorgaenge zu finden. Ein zu enges Fenster fuehrt
      // sonst zu 'skipped-no-cluster' -> 0 verarbeitet trotz vorhandener pending-KOs.
      const rawDocs = await listRecentRawDocuments(2000, 90).catch(() => []);
      // Budget knapp unter dem Client-Timeout (250s), damit der Lauf antwortet, bevor
      // der Browser abbricht; Rest bleibt pending und wird beim naechsten Klick geholt.
      const budgetMs = Math.min(Number(process.env.HELMUT_UNDERSTAND_BUDGET_MS || 180000), 180000);
      // RESTZEITWACHE (§29): absolute Deadline unter dem 250s-Client-Timeout.
      const result = await runPendingUnderstandingShadow(rawDocs, { budgetMs, deadlineMs: startTs + 240000 })
        .catch((e) => ({ skipped: true, reason: e && e.message }));
      // EIGENEN Lock zuverlaessig loesen: Wir sind nur hier, weil VOR dem Lauf KEIN Lock
      // existierte (sonst kehrt der Guard oben frueh zurueck). runPendingUnderstandingShadow
      // loest seinen Lock zwar im finally, aber unter Serverless ist das bei Timeout/Kill
      // NICHT garantiert -> ein danach noch vorhandener Lock mit lockedAt >= startTs stammt
      // aus DIESEM Lauf und darf gefahrlos geloest werden (egal ob erfolgreich / nichts-
      // verarbeitet / Fehler). Ein fremder/vorbestehender Lock (lockedAt < startTs) wird NIE
      // angefasst; releasePipelineLock ist idempotent.
      try {
        const lockNach = await readAuthStore()
          .then((s) => (s.pipelineLocks || {})["global-understanding"] || null)
          .catch(() => null);
        if (lockNach && typeof lockNach.lockedAt === "number" && lockNach.lockedAt >= startTs) {
          await releasePipelineLock("global-understanding").catch(() => {});
        }
      } catch (_) { /* fail-safe: Lock-Aufraeumen darf die Antwort nie verhindern */ }
      const nachher = await koCounts();
      const counts = (result && result.counts) || {};
      // Seit der Reparatur der Vorgangsbildung (B4) ist `saved` nur EINER von
      // mehreren erfolgreichen Ausgaengen: ein Lauf kann bestehende Vorgaenge
      // fortschreiben (`updated`) oder Dokumente an einen bestehenden Vorgang
      // haengen (`merged`). Zaehlte man weiter nur `saved`, meldete ausgerechnet
      // ein erfolgreicher Nachhollauf "nichts verarbeitet" — und loeste dazu die
      // teure Diagnose ueber 6 000 Rohdokumente aus.
      const verarbeitet = dsNum(counts.saved) + dsNum(counts.updated) + dsNum(counts.merged);
      const duplikate = dsNum(counts.duplicate);
      // Klassifikation fuer die UI (keine Secrets): uebersprungen (gar nicht gelaufen)
      // / erfolgreich (>=1 verarbeitet) / nichts-verarbeitet (lief, aber 0 -> Grund).
      let ergebnis, grund = null;
      let diagnoseFelder = null;
      if (result && result.skipped) { ergebnis = "uebersprungen"; grund = result.reason || "skipped"; }
      else if (verarbeitet > 0) { ergebnis = "erfolgreich"; }
      else if (duplikate > 0) {
        // Alles war bereits verarbeitet. Das ist ein ehrliches Ergebnis und kein
        // Anlass fuer die teure Ursachendiagnose.
        ergebnis = "nichts-verarbeitet";
        grund = "nur-duplikate";
      }
      else {
        ergebnis = "nichts-verarbeitet";
        // EHRLICHER GRUND: nicht pauschal 'Zeitfenster'. Die bestehende Read-only-Diagnose
        // nutzen (KEIN KI-Call, KEINE Writes), um verarbeitbar / außerhalb / verwaist zu
        // trennen — der Lauf allein sieht nur das Fenster (skipped-no-cluster deckt beides).
        try {
          const pend = await listPendingKnowledgeObjects({ limit: 1000 }).catch(() => []);
          const widerDocs = await listRecentRawDocuments(6000, 3650).catch(() => []);
          const dg = diagnosePendingUnderstanding(pend, rawDocs, widerDocs, { now: Date.now(), windowDays: 90 });
          // Versucht-aber-nicht-gespeichert = in-window Cluster mit KI-Fehler/ungültig/Budget/Store.
          const versuchtKeys = ["skipped-error", "cluster-error", "skipped-invalid", "skipped-budget", "skipped-store"];
          const versucht = versuchtKeys.reduce((a, k) => a + (Number(counts[k]) || 0), 0);
          const versuchtGrundKey = versuchtKeys.filter((k) => counts[k]).sort((a, b) => counts[b] - counts[a])[0] || null;
          diagnoseFelder = {
            imFensterVerarbeitbar: dsNum(dg.imFenster),
            ausserhalbFenster: dsNum(dg.ausserhalb),
            ohneRohdokumente: dsNum(dg.keine),
            versuchtNichtGespeichert: versucht,
            versuchtGrundKey
          };
          grund = dg.ursache; // teils-verarbeitbar-verwaist / verwaist / ausserhalb-fenster / mapping-fehlt / gemischt
        } catch (_) {
          grund = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || "keine-verarbeitung";
        }
      }
      // Endergebnis persistieren (ueberlebt Reload) — Status/Zahlen/kurzer Grund, keine Secrets.
      await saveAdminRecoveryLastRun({
        startedAt: startedAtIso,
        finishedAt: new Date().toISOString(),
        status: ergebnis, // erfolgreich | nichts-verarbeitet | uebersprungen
        grund,
        verarbeitet,
        versucht: diagnoseFelder ? diagnoseFelder.versuchtNichtGespeichert : null,
        imFenster: diagnoseFelder ? diagnoseFelder.imFensterVerarbeitbar : null,
        ausserhalb: diagnoseFelder ? diagnoseFelder.ausserhalbFenster : null,
        ohneRohdokumente: diagnoseFelder ? diagnoseFelder.ohneRohdokumente : null,
        pendingVorher: vorher.pending, pendingNachher: nachher.pending,
        completeVorher: vorher.complete, completeNachher: nachher.complete
      }).catch(() => {});
      return {
        ok: true,
        ergebnis,
        grund,
        ...(diagnoseFelder || {}),
        verarbeitet,
        zurueckgestellt: dsNum(result && result.deferred),
        rohdokumenteGeladen: (rawDocs || []).length,
        pendingVorher: vorher.pending, pendingNachher: nachher.pending,
        completeVorher: vorher.complete, completeNachher: nachher.complete,
        zusammenfassung: counts
      };
    });
  }

  // AKTION 5: GENAU EIN ausdruecklich freigegebener Vorgang (Einzelvorgang-Weg).
  // KEIN allgemeiner Pending-Lauf: der Weg betrachtet ausschliesslich die uebergebene
  // Kennung (siehe lib/helmut/verstehen-einzelvorgang.js) und ruft NICHT
  // runPendingUnderstandingShadow auf. Ohne ausdrueckliche Wiederaufnahmefreigabe
  // (zustand=offen + letzter_grund=erneut-freigegeben) endet er vor jedem Modellaufruf.
  // Admin-Rolle + CSRF genau wie die uebrigen Recovery-Aktionen (POST ueber handleJson).
  if (url.pathname === "/api/admin/recovery/run-one-understanding" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleJson(request, response, async (body) => {
      const startTs = Date.now();
      const runId = helmutRunId("admin-einzelvorgang", startTs);
      const ergebnis = await verstehenEinzelvorgang({
        vorgangId: body && body.vorgangId,
        deps: defaultDeps({ runId }),
        // Restzeitwache wie AKTION 3: unter dem Client-Timeout.
        deadlineMs: startTs + 240000
      });
      // Log ohne Rohtext/Secrets: nur Ausgangsklasse, Status und Aufrufzahl.
      console.log(`[admin/recovery/run-one-understanding] runId=${runId} ${JSON.stringify({
        ok: ergebnis.ok === true, grund: ergebnis.grund || null, status: ergebnis.status || null,
        modellaufrufe: dsNum(ergebnis.modellaufrufe)
      })}`);
      return ergebnis;
    });
  }

  // AKTION 4 (NUR LESEN): Pending-Diagnose. Erklaert, WARUM pending-Vorgaenge keine
  // Quell-Dokumente finden. KEIN KI-Call, KEINE Pipeline, KEINE Writes, KEIN externer
  // Netzaufruf — nur Store-Reads + deterministisches Clustering (wie der Lauf). Liest
  // das Fenster (2000, 90 — identisch zum Lauf) UND einen bounded weiteren Read, um
  // 'ausserhalb Fenster' von 'verwaist' zu unterscheiden. Antwort ohne Rohtext/Secrets.
  if (url.pathname === "/api/admin/recovery/pending-diagnose" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleJson(request, response, async () => {
      if (!v3StoreReady()) return { verfuegbar: false, grund: "v3-store-disabled" };
      // Bounded Reads (read-only). Fenster identisch zum Recovery-Lauf; weiter = mehr
      // Tage/Zeilen, um aeltere Quell-Dokumente ueberhaupt sichtbar zu machen.
      const DIAG_RAW_LIMIT = 6000;
      const DIAG_RAW_DAYS = 3650;
      const pending = await listPendingKnowledgeObjects({ limit: 1000 }).catch(() => []);
      const windowDocs = await listRecentRawDocuments(2000, 90).catch(() => []);
      const widerDocs = await listRecentRawDocuments(DIAG_RAW_LIMIT, DIAG_RAW_DAYS).catch(() => []);
      const d = diagnosePendingUnderstanding(pending, windowDocs, widerDocs, { now: Date.now(), windowDays: 90 });
      // Letzter manueller Lauf (read-only, aus Auth-Store-Metadaten) — Kontext fuer die
      // Kandidaten-Anzeige ("warum nicht gespeichert"). KEIN KI-Call, KEIN Write.
      const rl = await getAdminRecoveryLastRun().catch(() => null);
      const letzterLauf = rl && rl.startedAt
        ? { status: rl.status || null, finishedAt: rl.finishedAt || null, verarbeitet: dsNumOrNull(rl.verarbeitet), versucht: dsNumOrNull(rl.versucht), grund: rl.grund || null }
        : null;
      return {
        verfuegbar: true,
        ...d,
        letzterLauf,
        rohdokumenteFenster: (windowDocs || []).length,
        rohdokumenteWeit: (widerDocs || []).length,
        // Ehrlich: der weite Read ist gedeckelt; 'keine' heisst 'nicht in bis zu N gelesenen Dok.'
        weitGedeckelt: (widerDocs || []).length >= DIAG_RAW_LIMIT
      };
    });
  }

  // ── GATE-ARM (OP-18): geparkte Vorgänge einsehen und kontrolliert freigeben ──────
  // Sichtweg des Betreibers auf den GETRENNTEN Bestand 'gate-geparkt' (nie im
  // normalen Rückstand mitgezählt). Rein lesend, nur Kennungen/Zeitstempel — kein
  // Inhalt. limit/offset gedeckelt wie im Storage (max 200).
  if (url.pathname === "/api/admin/gate/geparkt" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, async () => {
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 50));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      const [eintraege, gesamt] = await Promise.all([
        storageModul.listGateGeparkteKnowledgeObjects({ limit, offset }),
        storageModul.countGateGeparkt()
      ]);
      return { ok: true, gesamt, limit, offset, eintraege };
    });
  }
  // Kontrollierte RÜCKGABE geparkter Vorgänge in die Bewertung (dokumentierter
  // Rückweg neben Arm-Sofortfreigabe und Wiedervorlage-Rotation). NUR mit
  // ausdrücklicher Bestätigung und expliziten Kennungen — keine Pauschalfreigabe.
  // Reihenfolge wie überall: ERST Freigabe-Beleg ('gate-freigegeben@<version>',
  // Grund 'betreiberfreigabe'), DANN konditionaler Zustandswechsel → pending.
  // Scheitert der Beleg, wird NICHTS freigegeben (fail closed, ehrliche Antwort).
  if (url.pathname === "/api/admin/gate/parkung-freigeben" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleJson(request, response, async (body) => {
      const vorgangIds = [...new Set((Array.isArray(body && body.vorgangIds) ? body.vorgangIds : [])
        .filter((v) => typeof v === "string" && v).map((v) => v.slice(0, 200)))].slice(0, 200);
      if (!vorgangIds.length) return { ok: false, grund: "keine-vorgangIds", freigegeben: 0 };
      if (!body || body.confirm !== true) {
        return { ok: false, bestaetigungErforderlich: true, betroffen: vorgangIds.length, freigegeben: 0 };
      }
      const gate = require("./lib/helmut/quellenarchitektur/understanding-gate");
      const beleg = await storageModul.recordGateParkungBeleg(vorgangIds.map((vid) => ({
        vorgang_id: vid, knowledge_object_id: `ko-${vid}`,
        gate_decision: "verstehen", gate_reason: "betreiberfreigabe",
        understanding_result: `gate-freigegeben@${gate.GATE_VERSION}`, model: null
      })));
      if (!beleg || beleg.ok !== true) {
        return { ok: false, grund: `beleg-fehlgeschlagen:${(beleg && beleg.grund) || "unbekannt"}`, freigegeben: 0 };
      }
      const res = await storageModul.releaseUnderstandingGateGeparkt(vorgangIds);
      return { ok: Boolean(res && res.ok), betroffen: vorgangIds.length,
        freigegeben: (res && Number(res.freigegeben)) || 0,
        ...(res && res.ok !== true ? { grund: res.reason || "unbekannt" } : {}) };
    });
  }

  // Regulärer, belegter Abschluss eines politischen Vorgangs (Retention-Frist
  // beginnt mit dem gespeicherten Abschlusszeitpunkt). NUR Admin, POST/CSRF,
  // Pflicht-Beleg; idempotent; verweigert bei aktiver Verstehens-Reservierung.
  if (url.pathname === "/api/admin/vorgang-abschliessen" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    if (previewMode) return sendPreviewReadOnly(response);
    if (!hasValidCsrf(request)) return sendCsrfForbidden(response);
    return handleJson(request, response, async (body) => {
      const vorgangId = typeof body?.vorgangId === "string" ? body.vorgangId.trim() : "";
      const beleg = typeof body?.beleg === "string" ? body.beleg.trim() : "";
      if (!vorgangId || !beleg) {
        return { ok: false, grund: "vorgangId-und-beleg-erforderlich", vorgangId };
      }
      const ergebnis = await storageModul.schliesseVorgangAb({
        vorgangId, beleg,
        ...(body?.abgeschlossenAm != null ? { abgeschlossenAm: body.abgeschlossenAm } : {})
      });
      await accounts.recordAudit({
        action: "admin.vorgang.abschliessen",
        userId: authUser.id, actorEmail: authUser.email, detail: vorgangId
      });
      return { ok: true, ...ergebnis };
    });
  }

  // Ausdrückliche Rückdatierungs-Korrektur eines bereits belegten Abschlusses.
  // NUR Admin, POST/CSRF, Pflicht-Beleg und -Begründung; Audit; atomar gegen
  // Reservierungen gesperrt; keine automatische Rückdatierung.
  if (url.pathname === "/api/admin/vorgang-abschluss-korrigieren" && request.method === "POST") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    if (previewMode) return sendPreviewReadOnly(response);
    if (!hasValidCsrf(request)) return sendCsrfForbidden(response);
    return handleJson(request, response, async (body) => {
      const vorgangId = typeof body?.vorgangId === "string" ? body.vorgangId.trim() : "";
      const beleg = typeof body?.beleg === "string" ? body.beleg.trim() : "";
      const begruendung = typeof body?.begruendung === "string" ? body.begruendung.trim() : "";
      if (!vorgangId || !beleg || !begruendung || body?.abgeschlossenAm == null) {
        return { ok: false, grund: "vorgangId-beleg-begruendung-und-abgeschlossenAm-erforderlich", vorgangId };
      }
      const ergebnis = await storageModul.korrigiereVorgangsabschluss({
        vorgangId, beleg, begruendung, abgeschlossenAm: body.abgeschlossenAm
      });
      await accounts.recordAudit({
        action: "admin.vorgang.abschluss_korrigieren",
        userId: authUser.id, actorEmail: authUser.email, detail: vorgangId
      });
      return { ok: true, ...ergebnis };
    });
  }

  // Admin: Feedback als erledigt/offen markieren.
  if (url.pathname.startsWith("/api/admin/feedback/") && (request.method === "PATCH" || request.method === "POST")) {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const feedbackId = decodeURIComponent(url.pathname.replace("/api/admin/feedback/", ""));
    return handleJson(request, response, async (body) => {
      const entry = await setFeedbackDone(feedbackId, body.done !== false);
      if (!entry) throw accounts.httpError(404, "Feedback nicht gefunden.");
      await accounts.recordAudit({ action: "admin.feedback.update", userId: authUser.id, actorEmail: authUser.email, detail: feedbackId });
      return { ok: true, feedback: entry };
    });
  }

  // --- Admin-Leserouten (Admin-Neuaufbau 2026-07) ----------------------------
  // Alle: requireRoleOr403 "admin", read-only, minimale Datenmenge, keine Secrets,
  // keine Token-Hashes. Fehler laufen ueber handleAsync -> respondError.

  // Tagesbudget im EXAKTEN Fenster des Budget-Gates (UTC-Kalendertag; NICHT das
  // rollierende Fenster von /stats/costs) + Monat-bis-heute aus getLlmCostSince.
  if (url.pathname === "/api/admin/stats/budget-today" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, async () => {
      const heute = await getLlmUsageBreakdownToday(null, { mitBetriebsbuch: true });
      const monthStart = `${String(heute.day || "").slice(0, 7)}-01`;
      const monat = /^\d{4}-\d{2}-01$/.test(monthStart)
        ? await getLlmCostSince(null, monthStart).catch(() => null)
        : null;
      return {
        ...heute,
        monat: monat ? { seit: monthStart, calls: monat.calls, estimatedCostUsd: monat.estimatedCostUsd } : null
      };
    });
  }

  // Kosten JE LAUF (Punkt 17). Verbindet processRuns mit dem Kostenlog; weist je
  // Lauf aus, ob die Zuordnung gemessen (Laufkennung) oder rekonstruiert
  // (Zeitfenster) ist. Rein lesend.
  if (url.pathname === "/api/admin/stats/run-costs" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const runLimit = Math.max(1, Math.min(50, Number(url.searchParams.get("limit")) || 12));
    return handleAsync(response, () => getRunCostReport({ limit: runLimit }));
  }

  // Kosten pro Mandant (rollierendes Fenster) + Pro-Mandant-Budgetstatus.
  if (url.pathname === "/api/admin/stats/costs-per-user" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const cpuDays = Math.max(1, Math.min(90, Number(url.searchParams.get("days")) || 30));
    return handleAsync(response, () => buildAdminCostsPerUser(cpuDays));
  }

  // Laufzeiten der inneren Prozesse (understanding/briefing/lage) — nur technische
  // Skalare (sanitizeProcessRun), keine Inhalte. Dazu kommt der konfigurierte Ausgabezeitplan.
  if (url.pathname === "/api/admin/stats/process-runs" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const prLimit = Math.max(1, Math.min(300, Number(url.searchParams.get("limit")) || 60));
    const prProcess = String(url.searchParams.get("process") || "").trim() || null;
    return handleAsync(response, async () => {
      const runs = await listProcessRuns({ process: prProcess, limit: prLimit });
      const latestByProcess = {};
      for (const run of Array.isArray(runs) ? runs : []) {
        const key = run && run.process ? String(run.process) : "unknown";
        if (!latestByProcess[key]) latestByProcess[key] = run;
      }
      return { generatedAt: new Date().toISOString(), processRuns: runs, latestByProcess, zeitplan: readCronSchedule() };
    });
  }

  // Audit-Log als eigene Route (bisher nur als Teil von /api/admin/overview).
  if (url.pathname === "/api/admin/audit" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const auditLimit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit")) || 50));
    return handleAsync(response, async () => ({
      generatedAt: new Date().toISOString(),
      auditEvents: await accounts.listAuditEvents(auditLimit)
    }));
  }

  // Feedback-Liste als eigene GET-Route (bisher nur als Teil von /api/admin/overview).
  // Exakter Pfad — kollidiert nicht mit dem startsWith("/api/admin/feedback/")-Matcher.
  if (url.pathname === "/api/admin/feedback" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    const fbLimit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit")) || 100));
    return handleAsync(response, async () => {
      const feedback = await listFeedback(fbLimit);
      return {
        generatedAt: new Date().toISOString(),
        offen: feedback.filter((item) => !item.done).length,
        feedback
      };
    });
  }

  // Kunden & Abrechnung: serverseitiges Aggregat aus accounts.listUsers()
  // (sanitizeUser — nie Hashes) + aktive Sessions als reine Anzahl.
  if (url.pathname === "/api/admin/customers" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, () => buildAdminCustomers({ regularOnly: url.searchParams.get("scope") === "regular" }));
  }

  // Quellen & Watchdog: Statuszaehler und problematische Abrufwege aus den
  // relationalen Quellen-Tabellen + Google-News-Anteil aus crawlRuns.
  if (url.pathname === "/api/admin/sources-status" && request.method === "GET") {
    if (!requireRoleOr403(response, authUser, "admin")) return undefined;
    return handleAsync(response, async () => {
      const umfang = url.searchParams.get("umfang") === "kern" ? "kern" : "voll";
      const [status, automatik] = await Promise.all([buildAdminSourcesStatus({ umfang }), require("./lib/helmut/quellen-automatik").pruefe()]);
      return { ...status, automatik };
    });
  }

  return sendAppAsset(response, url);
}

function testnachweisKonfiguration() {
  const vorflug = require("./lib/helmut/speicherpfad-vorflug");
  const riegel = require("./lib/helmut/kommunikationsriegel");
  const retention = vorflug.crawlRunAufbewahrung();
  return {
    production: process.env.VERCEL_ENV === "production", commit: process.env.VERCEL_GIT_COMMIT_SHA,
    storageSupabase: getStorageStatus().backend === "supabase", v3Bereit: v3StoreReady(),
    profileRelational: profileDbModeEnabled(), profileExclusive: profileDbExclusiveEnabled(),
    retentionGueltig: retention.gueltig, retention: retention.wirksam,
    tagesdeckel: storageModul.llmDailyCallLimit(), understandingReserve: storageModul.llmUnderstandingReserve(),
    vorrangreserveReal: require("./lib/helmut/mandatsklasse").vorrangreserveReal().wert,
    kommunikationGesperrt: riegel.modus() === riegel.MODUS_TESTFENSTER,
    kohortenQuellenGesperrt: !require("./lib/helmut/scheduler").profilQuellenErlaubt({ id: "test-kohorte-a-001" }),
    atomicLock: storageModul.atomicLockEnabled(), narrativQueue: scalablePipeline.narrativUeberWarteschlange(),
    textnachlaufArbeitsauswahlVersion: 1,
    textnachlaufTestfensterVersion: 1,
    test500PruefaufnahmeFensterVersion: 1,
    modell: require("./lib/helmut/ai").understandingModelName(), azure: Boolean(process.env.AZURE_OPENAI_KEY),
    testKosten: require("./lib/helmut/testkosten-budget").konfiguration()
  };
}

let originalAdministrationPackageCache = null;

// Integrationskandidat: nur diese feste Route, Account-Admin und Originalassets.
// DC benoetigt unsafe-eval; die bestehende globale App-CSP bleibt unveraendert.
async function serveOriginalAdministration(request, response, url) {
  if (url.pathname !== "/verwaltung" && !url.pathname.startsWith("/verwaltung/")) return false;
  const headers = securityHeaders({
    "Cache-Control": "no-store", "Vary": "Cookie", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  });
  const end = (status, body, type = "application/json; charset=utf-8", extra = {}) => {
    response.writeHead(status, { ...headers, "Content-Type": type, ...extra });
    response.end(request.method === "HEAD" ? undefined : body);
    return true;
  };
  if (!auth.authMode()) return end(404, '{"error":"Nicht gefunden."}');
  let context;
  try { context = await auth.getAuthContext(request); }
  catch { return end(503, '{"error":"Anmeldung derzeit nicht verfuegbar."}'); }
  if (!context?.user) return end(401, '{"error":"Bitte zuerst anmelden."}');
  if (context.user.role !== "admin") return end(403, '{"error":"Nur fuer Administratoren."}');
  if (!["GET", "HEAD"].includes(request.method)) return end(405, '{"error":"Methode nicht erlaubt."}', undefined, { Allow: "GET, HEAD" });
  if (url.pathname === "/verwaltung") return end(308, "", "text/plain; charset=utf-8", { Location: "/verwaltung/" });
  let key;
  try { key = decodeURIComponent(url.pathname.slice("/verwaltung/".length)); }
  catch { return end(400, '{"error":"Ungueltiger Pfad."}'); }
  // Getrennt pruefbarer Kandidat; Originalverwaltung und alte Werkzeuge bleiben.
  // Dieselbe vorstehende Session-/Adminpruefung schuetzt jede einzelne Datei.
  if (key === "einfach") return end(308, "", "text/plain; charset=utf-8", { Location: "/verwaltung/einfach/" });
  if (key.startsWith("einfach/") || ["api.mjs", "model.mjs", "original-actions.mjs", "original-quellenlauf.mjs"].includes(key)) {
    const assets = require("./scripts/einfache-verwaltung-paket").simpleAdministrationPackage();
    if (!assets.has(key)) return end(404, '{"error":"Nicht gefunden."}');
    const type = key.endsWith("/") || key.endsWith(".html") ? "text/html; charset=utf-8"
      : key.endsWith(".css") ? "text/css; charset=utf-8" : key.endsWith(".svg") ? "image/svg+xml" : key.endsWith(".woff2") ? "font/woff2" : "text/javascript; charset=utf-8";
    return end(200, assets.get(key), type, {
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    });
  }
  try {
    if (!originalAdministrationPackageCache) {
      const { originalAdministrationPackage, addVerifiedRuntimeAssets } = require("./scripts/original-verwaltung-paket");
      originalAdministrationPackageCache = addVerifiedRuntimeAssets(originalAdministrationPackage(), path.join(root, "verwaltung/runtime"));
    }
    const pkg = originalAdministrationPackageCache;
    if (!key) return end(200, pkg.html, "text/html; charset=utf-8");
    const types = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".ttf": "font/ttf", ".svg": "image/svg+xml", ".png": "image/png" };
    const type = types[path.extname(key)];
    if (!type || !pkg.assets.has(key)) return end(404, '{"error":"Nicht gefunden."}');
    return end(200, pkg.assets.get(key), type);
  } catch (error) {
    console.error("[verwaltung] Paketladung fehlgeschlagen:", String(error?.code || "unbekannt").slice(0, 50));
    return end(503, '{"error":"Verwaltung derzeit nicht verfuegbar."}');
  }
}

function sendAppAsset(response, url) {
  // SICHERHEIT: dieser Fallback bediente frueher JEDEN auf dem Server liegenden Pfad
  // (server.js, lib/helmut/*.js, supabase/schema.sql, docs/*, .env.example, sogar .git/*)
  // an JEDEN Aufrufer ohne Session — im Account-Modus faellt ein nicht eingeloggter
  // Request fuer alles ausser /api/* genau hier durch (Zeile ~214 blockt nur /api/*).
  // Nur die tatsaechlich oeffentliche SPA-Shell + ihre statischen Assets duerfen raus;
  // path.normalize/startsWith(root) schuetzt nur vor Verzeichnis-Traversal, nicht davor,
  // dass JEDE existierende Datei im Projekt grundsaetzlich erreichbar waere.
  if (!isAppEntryPath(url.pathname) && !isPublicAssetPath(url.pathname)) {
    return sendNotFound(response);
  }

  // Die App-Shell kommt immer aus dem Template mit der Release-Kennung. Eine im
  // Hetzner-Checkout liegende statische index.html traegt feste ?v=-Staende; der
  // Service Worker hielte dann nach jedem Release alte client.js/styles.css.
  if (isAppEntryPath(url.pathname)) {
    response.writeHead(200, htmlHeaders());
    response.end(indexHtml());
    return;
  }

  const requestedPath = url.pathname.replace(/^\/+/, "");
  const filePath = path.normalize(path.join(root, requestedPath));
  if (!filePath.startsWith(root)) {
    response.writeHead(403, securityHeaders());
    response.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(404, securityHeaders());
      response.end("Not found");
      return;
    }

    const extension = path.extname(filePath);
    const headers = securityHeaders({ "Content-Type": contentTypes[extension] || "application/octet-stream" });
    if ([".html", ".js", ".css", ".webmanifest"].includes(extension)) {
      headers["Cache-Control"] = "no-store";
    }
    response.writeHead(200, headers);
    response.end(content);
  });
}

function shouldRedirectToCanonicalHost(request, url) {
  const host = String(request.headers.host || "").toLowerCase();
  if (!canonicalHost || host === canonicalHost) return false;
  return host.includes("onrender.com");
}

function isAppEntryPath(pathname) {
  return pathname === "/" || pathname === "/api/index" || pathname === "/api/index.js";
}

function hasPilotAccess(request, url) {
  if (!isPilotAccessConfigured()) {
    // Kein PILOT_SECRET gesetzt: lokal/dev bewusst offen (Entwicklerkomfort, kein
    // Redeploy noetig, um die App ohne jede Env-Variable zu starten). SICHERHEIT: auf
    // einem echten Deployment waere ein vergessenes PILOT_SECRET sonst ein
    // Fehlkonfigurations-GAU — die komplette App inkl. aller politischen Daten laege
    // fuer jeden im Internet offen. Dort daher fail-closed statt fail-open, analog zum
    // bestehenden CRON_SECRET-Fail-closed-Fix.
    return !isProductionLikeDeployment();
  }
  if (request.method === "OPTIONS") return true;
  if (isPublicAssetPath(url.pathname)) return true;
  if (url.pathname.startsWith("/api/cron/")) return true;
  if (hasAdminBypass(request, url)) return true;

  const pilotSecret = process.env.PILOT_SECRET;
  if (allowQuerySecrets() && timingSafeEqual(url.searchParams.get("pilot"), pilotSecret)) return true;

  const auth = parseAuthorization(request.headers.authorization || "");
  if (auth.bearer && timingSafeEqual(auth.bearer, pilotSecret)) return true;
  if (auth.basic && timingSafeEqual(auth.basic.password, pilotSecret)) return true;

  return timingSafeEqual(readCookie(request, "helmut_pilot"), pilotSecret);
}

function isPreviewMode(url) {
  const value = String(url.searchParams.get("preview") || "").toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function withPreviewMode(payload, previewMode) {
  if (!previewMode || !payload || typeof payload !== "object") return payload;
  return {
    ...payload,
    previewMode: true,
    status: payload.status === "Demo" ? "Demo" : "Vorschau",
    previewNote: "Vorschau: Dieser Aufruf verändert keine Gesehen-, Update- oder Lernzustände."
  };
}

function isCompactResponse(url) {
  const value = String(url.searchParams.get("compact") || "").toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function prepareBriefingResponse(briefing, { previewMode = false, compact = false, frischeKontext = null } = {}) {
  const { amtlicheQuellenbelege, ...ausgabe } = briefing || {};
  const stand = amtlicheQuellenbelege ? ausgabe : briefing;
  const sachstand = require("./lib/helmut/briefing-sachbelege").briefingsAusgabe(stand, frischeKontext?.jetzt || new Date());
  const decorated = decorateBriefingFreshness(sachstand, frischeKontext);
  const payload = compact ? compactBriefingPayload(decorated) : decorated;
  return withPreviewMode(payload, previewMode);
}

// FRISCHEVERTRAG — Lesekontext eines Mandats fuer den heutigen Berliner Tag.
// Liefert (a) den BELEG, dass heute ein Briefing erzeugt wurde (Lauf-Quittung),
// (b) das Briefingfenster ("neu seit dem letzten erfolgreichen Morgenbriefing")
// und (c) den echten Datenstand des Motors. Rein LESEND — der Lesepfad erzeugt
// KEINE Quittung: ein fehlender Morgenlauf wird ehrlich gemeldet, nicht still
// nachtraeglich behauptet. Fail-safe: jeder Fehler ergibt einen Kontext ohne
// Beleg (=> "Briefing noch nicht aktuell"), nie eine erfundene Frische.
async function ladeFrischeKontext(tenantId, jetzt = new Date()) {
  if (!briefingFrische.vertragAktiv()) return null;
  const berlinTag = briefingFrische.berlinTagKey(jetzt);
  const leer = { jetzt, berlinTag, lauf: null, fenster: briefingFrische.frischeFenster({ jetzt }), datenstand: null, speicherFehler: null };
  if (!tenantId || !berlinTag) return leer;
  try {
    const [tageslauf, datenstand] = await Promise.all([
      briefingLauf.ladeTageslauf(storageModul, tenantId, berlinTag),
      getLatestCompleteKnowledgeObjectAt().catch(() => null)
    ]);
    const lauf = tageslauf && tageslauf.lauf ? tageslauf.lauf : null;
    // Fenster: liegt ein heutiger Lauf vor, gilt GENAU das Fenster, mit dem er
    // gebaut wurde (sonst waeren die heute ausgelieferten Meldungen ab dem naechsten
    // Aufruf "nicht mehr neu"). Sonst: letzter Erfolg der zwei Vortage, sonst
    // Vorabend-Standard.
    let fenster = null;
    if (lauf && lauf.fensterStart) {
      fenster = briefingFrische.frischeFenster({ jetzt, letzterErfolgAt: lauf.fensterStart });
      fenster.quelle = "lauf-quittung";
    } else {
      const letzter = await briefingLauf.ladeLetztenErfolg(storageModul, tenantId, berlinTag, { maxTage: 2, inklusiveHeute: false });
      fenster = briefingFrische.frischeFenster({ jetzt, letzterErfolgAt: letzter.erzeugtAm });
    }
    return { jetzt, berlinTag, lauf, fenster, datenstand: datenstand || null, speicherFehler: (tageslauf && tageslauf.fehler) || null };
  } catch (error) {
    console.error("[frischevertrag] Lesekontext fehlgeschlagen:", error && error.message);
    return { ...leer, speicherFehler: (error && error.message) || "unbekannt" };
  }
}

// V3-Read-Path: das Briefing (Home/Briefing/Helmut) entsteht ausschließlich aus
// V3-Daten (verstandene knowledge_objects -> deterministische decisions ->
// Contract-Adapter). KEIN V2-Blob, KEIN Regel-Scoring, KEIN V2-Fallback. Fehlen
// V3-Daten, liefert der Adapter einen EXPLIZITEN Leerzustand (available:false).
async function latestBriefingPayload({ politicianId, profile, url, previewMode = false, compact = false, zeiten = null, tagesansichten = true, jetzt = new Date(), prueflesung = false, radarFristen = null }) {
  // Phasenmessung (nur Namen und Millisekunden, keine Inhalte): Der App-Start meldet sie als Server-Timing "b-<phase>".
  // Bewusst lokal in der Funktion: Tests laden den Funktionstext isoliert.
  const phase = (z, name, lese) => {
    if (!Array.isArray(z)) return lese();
    const seit = Date.now();
    return Promise.resolve().then(lese).finally(() => z.push(`b-${name};dur=${Date.now() - seit}`));
  };
  // Gespeicherter App Abruf: ausdruecklich historisch oder am aktuellen Profil
  // geprueft. Ohne Auswahl bleibt der regulaere frische V3 Lesepfad aktiv.
  const aktuellTag = url?.searchParams?.get("aktuellGespeichert");
  const historischerTag = url?.searchParams?.get("gespeichert");
  if (aktuellTag && historischerTag) throw new Error("briefing-nachweis-abweichend");
  const gespeichertTag = aktuellTag || historischerTag;
  if (gespeichertTag) {
    const row = await require("./lib/helmut/briefing-speicher").lese({ userId: politicianId, day: gespeichertTag, profile, historisch: !aktuellTag });
    if (!row) return { available: false, reason: "briefing-nicht-gespeichert" };
    if (aktuellTag) {
      const publicationEligibility = require("./lib/helmut/publication-eligibility");
      const policy = publicationEligibility.current();
      let stale = false;
      try { publicationEligibility.assertRecorded(row.payload.briefing?.publicationEligibilityPolicy, policy); }
      catch (error) {
        if (error.message !== "publication-eligibility-stored-policy-stale") throw error;
        stale = true;
      }
      if (policy.hash || stale) {
        // An unchanged policy hash does not bind newly attached source links.
        // Current active views reread the corpus; immutable history stays intact.
        // The Lage cache-only path cannot start a model or replace stored narrative.
        const eingang = paketKandidateneingang(politicianId);
        const briefing = await buildV3Briefing(profile, politicianId, eingang);
        const lageBriefing = await buildLageBriefing(profile, { politicianId, cacheOnly: true, ...eingang });
        publicationEligibility.assertSame(policy);
        return prepareBriefingResponse({ ...briefing, lageBriefing,
          aktuellerLesestand: { gespeicherterStandVeraltet: stale, reinLesend: true } },
        { previewMode, compact, frischeKontext: null });
      }
    }
    const rechte = require("./lib/helmut/quellenrechte-anzeige");
    const gesperrt = await rechte.gesperrteVorgaenge({ briefing: row.payload.briefing, lage: row.payload.lage }, storageModul);
    const gespeicherteAusgabe = { ...rechte.bereinigeBriefing(row.payload.briefing, gesperrt),
      lageBriefing: rechte.bereinigeLage(require("./lib/helmut/briefing-speicher").lageAusgabe(row.payload.lage), gesperrt),
      gespeicherterNachweis: { id: row.id, erzeugtAm: row.generated_at,
        inhaltHash: row.payload.inhaltHash,
        profilbindung: require("./lib/helmut/briefing-speicher").profilBindungsstand(row),
        auswahl: aktuellTag ? "aktuell" : "historisch", profilHash: row.payload.profilHash,
        vorgaengerId: row.payload.profilkontextUebergang?.vorgaengerId || null,
        pruefung: row.payload.pruefung } };
    if (row.payload.lage && (!gespeicherteAusgabe.lageBriefing || gespeicherteAusgabe.lageBriefing.pendingNarrative)) {
      const paket = gespeicherteAusgabe.paketStatus;
      gespeicherteAusgabe.paketStatus = { ...paket, zustand: "teilweise", vollstaendig: false,
        fehler: [...new Set([...(paket?.fehler || []), "lage-text-fehlt"])] };
    }
    const stand = gespeicherteAusgabe.currentHelmutState;
    if (stand?.tagesAnlass?.beleg?.terminOriginal || stand?.items?.some(item => item.tagesAnlass?.beleg?.terminOriginal)) {
      const geprueft = await require("./lib/helmut/tagespaket-auslieferung").pruefeArbeitsauftraege(stand,
        { profile, now: new Date(), storage: storageModul });
      gespeicherteAusgabe.currentHelmutState = geprueft.stand;
    }
    return prepareBriefingResponse(aktuellTag && !previewMode
      ? await require("./lib/helmut/parlamentsbelege-produkt").ergaenzeAusgabe(gespeicherteAusgabe,profile)
      : gespeicherteAusgabe, { previewMode, compact, frischeKontext: null });
  }
  const tagespaket = require("./lib/helmut/tagespaket-auslieferung");
  const radarVeroeffentlichungen = require("./lib/helmut/radar-veroeffentlichungen");
  const parlamentsbelege = require("./lib/helmut/parlamentsbelege-produkt");
  const storeBereit = v3StoreReady();
  // Fehlt eine Zusatzliste oder der Parlamentsstand, sagt die Antwort das: Die App laedt nach, statt still wegzulassen.
  let radarZusatzOffen = false;
  const meldeLeseluecke = () => { radarZusatzOffen = true; };
  // Derselbe frisch gelesene amtliche Stand fuer alle Belegpruefungen dieses Abrufs.
  let parlamentsStaende;
  const leseParlamentsStaende = () => parlamentsStaende ??= parlamentsbelege.leseStaende({ now: () => jetzt.getTime(), meldeLeseluecke });
  const paketLesung = phase(zeiten, "paket", () => tagespaket.lese({ userId: politicianId, profile, storage: storageModul, now: jetzt, zeiten,
    leseParlamentsStaende, buendelTageszeilen: tagesansichten === false && storeBereit }));
  const radarLesung = !previewMode && storeBereit ? phase(zeiten, "radar", () => withTimeout(radarVeroeffentlichungen.lese(profile, {
    now: jetzt, storage: storageModul, meldeLeseluecke, ...(radarFristen ? { fristen: radarFristen } : {})
  }), radarFristen?.gesamtMs || 2000, "radar-veroeffentlichungen").catch(() => { meldeLeseluecke(); return []; })) : Promise.resolve([]);
  // App-Start: Der Parlamentsstand haengt nicht am Tagespaket und wird daneben gelesen. Er wartet aber auf das
  // Radar: Es hat nur 2 s inklusive Wartezeit auf die zwei Datenbankplaetze, danach fehlen seine Meldungen still.
  // Ein Fehler bleibt im gemerkten Versprechen und trifft den spaeteren Leser wie bisher.
  const staendeLesung = !previewMode && tagesansichten === false && storeBereit && parlamentsbelege.brauchtStaende(profile)
    ? radarLesung.then(() => phase(zeiten, "staende", () => leseParlamentsStaende().catch(() => {}))) : null;
  const [paket, veroeffentlichungen] = await Promise.all([paketLesung, radarLesung, staendeLesung]);
  const term = quellenTagesbetrieb.zeiten(jetzt.getTime());
  let stand = paket.briefing;
  // Ein gespeichertes Paket von vor dem Anzeigetitel-Adapter enthaelt keine
  // displayTitle-Felder. Der reine Lese-Nachzug ergaenzt sie aus den bereits
  // gespeicherten Belegfeldern und ersetzt den alten Fachstatus-Kopf nur bei
  // belegtem Stand "offen". Keine Entscheidungen, Quellen oder Daten aendern
  // sich; kein Modell, kein Netz, keine Schreibzugriffe.
  if (!previewMode) stand = await phase(zeiten, "nachzug", () => require("./lib/helmut/briefing-altstand-nachzug").nachzug(stand, jetzt));
  // `tagesansichten: false` (App-Start, 08.12.2026): Der Neuaufbau von Radar und Lage hatte ein 5-s-Limit, das
  // auf Production jedes Mal riss (Ergebnis verworfen); die abgebrochene Arbeit lief weiter und belegte die nur
  // 2 gleichzeitigen Datenbankplaetze (~165 Aufrufe je Start, 14 s). Der gespeicherte Morgenstand bleibt unveraendert.
  if (!previewMode && tagesansichten !== false && term && jetzt.getTime() > term.frist
    && Date.parse(stand.redaktionsschluss || "") === term.redaktionsschluss) {
    // Der gespeicherte Morgenstand bleibt Grundlage für das Briefing. Die
    // Tagesansichten dürfen nur lesend dieselben Fach- und Quellengrenzen nutzen.
    let radarQuellen;
    const eingang = paketKandidateneingang(politicianId);
    const [aktuell, lage] = await Promise.all([
      phase(zeiten, "tagesradar", () => withTimeout(buildTagesradar(profile, politicianId, { now: jetzt, ...eingang,
        erfasseRadarQuellen: quellen => { radarQuellen = quellen; } }), 5000, "tagesradar").catch(() => null)),
      phase(zeiten, "tageslage", () => withTimeout(buildLageBriefing(profile, { politicianId, cacheOnly: true, ...eingang }), 5000, "tageslage").catch(() => null))
    ]);
    stand = tagespaket.aktualisiereTagesansichten(stand, aktuell, lage, { now: jetzt, profile, radarQuellen });
  }
  let ausgabe = previewMode ? stand
    : await phase(zeiten, "parlament", () => parlamentsbelege.ergaenzeAusgabe(stand, profile, { storage: storageModul, leseParlamentsStaende }));
  // Gespeicherte Originaltexte zu den Karten. Bei Lücke oder Zeitgrenze bleibt der Kurztext.
  if (!previewMode && storeBereit) ausgabe = await phase(zeiten, "originale", () => withTimeout(
    (async () => require("./lib/helmut/originaltexte").ergaenze(ausgabe, profile, { storage: storageModul }))(), 2000, "originaltexte").catch(() => ausgabe));
  const antwortSeit = Date.now();
  const antwort = prepareBriefingResponse(radarVeroeffentlichungen.ergaenze(ausgabe, veroeffentlichungen, jetzt, previewMode ? null : profile),
    { previewMode, compact, frischeKontext: paket.frischeKontext });
  if (radarZusatzOffen) antwort.radarZusatzOffen = true;
  if (Array.isArray(zeiten)) zeiten.push(`b-antwort;dur=${Date.now() - antwortSeit}`);
  return prueflesung ? { briefing: antwort, frischeKontext: paket.frischeKontext } : antwort;
}

// Derselbe gespeicherte Kundenstart inklusive Nachzug und Anzeigeprojektion.
// Kein Web-Endpunkt, keine Session-Erzeugung und kein Tages-Neuaufbau.
function leseKundenstartPruefung({ userId, profile, now }) {
  storageModul.assertTenant(userId, "health-watch-kundenstart");
  if (profile?.id !== userId) throw Error("health-watch-profil-abweichend");
  return latestBriefingPayload({ politicianId: userId, profile: mergeProfileDefaults(profile), compact: true, tagesansichten: false,
    jetzt: now, prueflesung: true });
}

// opts.slot (optional): expliziter Slot-Override (Tests/Admin/spaetere Cron-Nutzung).
// Fehlt er -> Slot wird aus der Serverzeit in Europe/Berlin abgeleitet. Ungueltig ->
// 'daily' (normalizeBriefingType). REIN Label/Sprache im Read-Pfad: KEINE neuen Daten,
// KEIN KI-Call, KEINE Persistenz, KEINE Frische-Aussage (lastUpdated bleibt die Wahrheit).
// Erwaehnungs-Quellen gezielt nachladen (deterministisch, 0 KI, hart gedeckelt,
// rein additiv in das uebergebene sourcesByVorgang-Objekt). Gemeinsamer Helfer
// fuer den Hauptpfad UND die keine-treffer-Leerpfade von buildV3Briefing
// (Review-Fix: die Leerpfade uebergaben hart {} — belegte Eigenerwaehnungen ohne
// best_source_url verschwanden dort weiterhin still). Technische Quellenlesefehler
// bleiben Fehler; sie duerfen auch hier keine bestaetigte Quellenleere werden.
async function loadMentionSourcesInto(profile, understood, sourcesByVorgang, leseQuellen = loadSourcesByVorgang) {
  try {
    const radarStateMod = require("./lib/helmut/radarState");
    const terms = radarStateMod.profileTerms(profile);
    if (!terms || !terms.fullName) return;
    // Deckel = MENTION_CAP aus radarState (einzige Quelle der Erwaehnungs-Obergrenze,
    // dort exportiert): ein eigener, niedrigerer Wert (frueher 25 < MENTION_CAP 30)
    // liess ab dem 26. Erwaehnungs-KO ohne geladene Quelle den Fix wieder ins Leere
    // laufen. Bleibt zugleich der harte O(n)-Schutz gegen unbegrenzte DB-Reads.
    const MENTION_SOURCE_LOAD_CAP = radarStateMod.MENTION_CAP;
    const mentionNeedsSources = [];
    for (const ko of understood) {
      if (!ko || !ko.vorgang_id) continue;
      if (sourcesByVorgang[ko.vorgang_id]) continue; // schon geladen
      if (!radarStateMod.detectPersonMention(ko, terms)) continue;
      mentionNeedsSources.push(ko);
      if (mentionNeedsSources.length >= MENTION_SOURCE_LOAD_CAP) break;
    }
    if (mentionNeedsSources.length) {
      const extra = await leseQuellen(mentionNeedsSources);
      for (const [vid, docs] of Object.entries(extra)) {
        if (!sourcesByVorgang[vid]) sourcesByVorgang[vid] = docs;
      }
    }
  } catch (error) {
    if (error instanceof storageModul.StorageReadError) throw error;
    console.error("[v3-briefing] Mention-Quellen-Nachladen fehlgeschlagen (nicht kritisch):", error && error.message);
  }
}

function paketKandidateneingang(userId) {
  const regel = require("./lib/helmut/publication-eligibility");
  const leseKandidaten = regel.gemeinsamerKandidateneingang(
    { ...storageModul, listKnowledgeObjects }, { limit: koScanLimit, _signalError: true }, userId);
  const rohbelege = new Map();
  const version = ko => JSON.stringify([ko.id, ko.vorgang_id, ko.ko_version, ko.updated_at]);

  // Teile bestätigte Rohbelege, ohne die Lage an laufende Paketreads zu
  // koppeln. Die Lage behält ihren Einzelleser und ihre eigene Aufbereitung.
  async function leseQuellen(mandat, kos, policy, vorgangsweise = false, teilstand = false) {
    await leseKandidaten(mandat, policy);
    if (vorgangsweise) {
      const belege = await Promise.all(kos.map(async ko => {
        const docs = rohbelege.get(version(ko));
        if (!docs) return null;
        return [ko.vorgang_id, await storageModul.bereiteVorgangsquellenAuf(docs)];
      }));
      regel.assertSame(policy);
      return Object.fromEntries(belege.filter(Boolean));
    }
    const ids = new Map(kos.map(ko => [version(ko), ko.vorgang_id]));
    const ungelesen = kos.filter(ko => !rohbelege.has(version(ko)));
    if (ungelesen.length) {
      const schluessel = new Map(ungelesen.map(ko => [ko.vorgang_id, version(ko)]));
      const geladen = await storageModul.getPruefSourcesByVorgaenge(ungelesen, undefined, { ohneAufbereitung: true, teilstand });
      for (const [id, docs] of Object.entries(geladen)) rohbelege.set(schluessel.get(id), docs);
    }
    const auswahl = Object.fromEntries([...rohbelege].filter(([key]) => ids.has(key))
      .map(([key, docs]) => [ids.get(key), docs]));
    const ausgabe = await storageModul.bereitePruefquellenAuf(auswahl);
    regel.assertSame(policy);
    return ausgabe;
  }
  return { leseKandidaten, leseQuellen };
}

const AUSSAGEN_DATEN = Symbol("gepruefte-korrekturauswahl");
async function buildTagesradar(profile, userId, optionen = {}) {
  const regel = require("./lib/helmut/publication-eligibility"), policy = regel.current();
  const eingang = { ...paketKandidateneingang(userId), ...optionen };
  const ausgeschlossen = new Set();
  for (let versuch = 0; versuch < 2; versuch++) {
    let quellenOffen = false, geleseneKandidaten = [];
    const radar = await buildV3Briefing(profile, userId, { ...eingang, nurRadar: true,
      leseKandidaten: async (mandat, filterstand) => {
        const { alle, verstanden } = await eingang.leseKandidaten(mandat, filterstand);
        if (!Array.isArray(alle)) return { alle, verstanden };
        geleseneKandidaten = alle;
        return ausgeschlossen.size ? { alle: alle.filter(ko => !ausgeschlossen.has(ko.id)),
          verstanden: verstanden?.filter(ko => !ausgeschlossen.has(ko.id)) } : { alle, verstanden };
      },
      leseQuellen: async (mandat, kos, filterstand) => {
        const quellen = await eingang.leseQuellen(mandat, kos, filterstand, false, true);
        quellenOffen ||= kos.some(ko => !Object.hasOwn(quellen, ko.vorgang_id));
        return quellen;
      } });
    if (policy.hash && radar.tagespaketGrundlage?.length) {
      // Der begrenzte Anzeigestapel kann einen inzwischen gesperrten Link
      // außerhalb seines Fensters nicht sehen. Nur die Ausgabekandidaten erneut binden.
      const ids = new Set(radar.tagespaketGrundlage.map(ko => ko.id));
      const vorgaenge = geleseneKandidaten.filter(ko => ids.has(ko.id));
      if (vorgaenge.length !== ids.size) throw new regel.PublicationEligibilityError("radar-bindung-unvollstaendig");
      const erlaubt = new Set((await regel.filterCandidates(storageModul, vorgaenge, policy)).map(ko => ko.id));
      if (erlaubt.size !== vorgaenge.length) {
        for (const id of ids) if (!erlaubt.has(id)) ausgeschlossen.add(id);
        continue;
      }
    }
    regel.assertSame(policy);
    if (quellenOffen && radar.currentRadarState?.quality) {
      radar.currentRadarState.quality.quellenOffen = true;
      radar.currentRadarState.quality.namenssucheOhneTreffer = false;
    }
    return radar;
  }
  throw new regel.PublicationEligibilityError("radar-bindung-geaendert");
}

// Radar oeffnen oder nachladen: derselbe gespeicherte Stand wie beim App-Start, nur mit mehr Zeit fuer die
// Zusatzmeldungen. Der fruehere Neuaufbau riss auf Production jedes Mal sein 5-s-Limit, lieferte nichts und belegte
// danach weiter die zwei Datenbankplaetze (gemessen 30.12.2026; beim App-Start aus demselben Grund seit 08.12. entfernt).
const RADAR_NACHLADEN = { gesamtMs: 6000, abrufMs: 5500, fachMs: 5000 };
async function liesTagesradar(profile, now = new Date()) {
  if (!v3StoreReady()) return { currentRadarState: null };
  const { currentRadarState = null, radarZusatzOffen = false, paketStatus } = await latestBriefingPayload({ politicianId: profile.id,
    profile, compact: true, tagesansichten: false, jetzt: now, radarFristen: RADAR_NACHLADEN });
  // Zurueckgezogene Quellen verschwinden auch aus dem offenen Radar, genau wie beim App-Start. Jedes andere nicht
  // bestaetigte Tagespaket ist ein Lesefehler, kein leeres Radar: Die App behaelt ihren Stand.
  if (paketStatus?.zurueckgezogen) return { currentRadarState, radarZusatzOffen, zurueckgezogen: true };
  if (paketStatus?.zustand === "fehlt" && paketStatus.grund !== "tagespaket-fehlt") return { currentRadarState: null };
  return { currentRadarState, radarZusatzOffen };
}

async function buildV3Briefing(profile, politicianId, opts = {}) {
  const publicationEligibility = require("./lib/helmut/publication-eligibility");
  const publicationPolicy = publicationEligibility.current();
  // Nur eine interne, bereits gepruefte Vorschau. Keine HTTP Option aktiviert sie.
  if (opts.prosaVorschau) return require("./lib/helmut/prosa-vorschau").lese(opts.prosaVorschau, {
    profile, userId: politicianId, bereich: "briefing",
    tag: require("./lib/helmut/briefing-frische").berlinTagKey(opts.now ? new Date(opts.now) : new Date())
  });
  const briefingContract = require("./lib/helmut/briefingContract");
  const projiziere = eingabe => briefingContract.toBriefingContractV3({ ...eingabe, nurRadar: opts.nurRadar === true });
  const decisionsEngine = require("./lib/helmut/decisions");
  const briefingLanguage = require("./lib/helmut/briefingLanguage");
  const userId = (profile && profile.id) || politicianId;
  const now = opts.now ? new Date(opts.now) : new Date();
  if (opts.aussagenKorrektur) {
    if (!opts.aussagenEingabe || opts.aussagenAuslassungen?.length)
      throw new Error("briefing-korrektur-abweichend");
    const original = await buildV3Briefing(profile, politicianId,
      { ...opts, aussagenKorrektur: null, now });
    if (!original.korrekturBasis) throw new Error("briefing-korrektur-abweichend");
    const daten = require("./lib/helmut/briefing-korrektur").wendeAn({
      eingabe: original.eingabe, profile, ...original.korrekturBasis, korrektur: opts.aussagenKorrektur });
    return buildV3Briefing(profile, politicianId,
      { ...opts, aussagenKorrektur: null, [AUSSAGEN_DATEN]: daten, now });
  }
  const korrekturDaten = opts[AUSSAGEN_DATEN];
  // Gesperrte Beitraege belegen auch an einem zeigbaren Vorgang nichts (Rechteliste, quellenrechte-anzeige.js).
  const leseQuellen = async auswahl => require("./lib/helmut/quellenrechte-anzeige").jeVorgang(opts.leseQuellen
    ? await opts.leseQuellen(userId, auswahl, publicationPolicy) : await loadSourcesByVorgang(auswahl));
  // Auch die interne Entwurfsgrundlage kann als Paket gespeichert werden.
  const leseEntwurfsquellen = async auswahl => require("./lib/helmut/quellenrechte-anzeige").jeVorgang(await loadPruefSourcesByVorgang(auswahl, opts));
  let kos = [];
  // Nur interne, rein lesende Fachpruefung; kein Queryparameter aktiviert sie.
  const ausgabe = (briefing, sourcesByVorgang = {}) => {
    publicationEligibility.assertSame(publicationPolicy);
    const policyInfo = publicationEligibility.publicInfo(publicationPolicy);
    if (policyInfo) briefing.publicationEligibilityPolicy = policyInfo;
    if (Number.isFinite(opts.quellenBis)) briefing.redaktionsschluss = new Date(opts.quellenBis).toISOString();
    briefing.tagespaketGrundlage = require("./lib/helmut/tagespaket-auslieferung").grundlage(briefing, kos);
    opts.erfasseRadarQuellen?.(sourcesByVorgang);
    if (!opts.aussagenEingabe) return briefing;
    if (korrekturDaten) {
      // Erst nach den bestehenden Quellen- und Anzeigefiltern zaehlen. Ein
      // eingereichter Entwurf ist noch kein tatsaechlich angezeigter Vorgang.
      const tatsaechlichSichtbar = new Set((briefing.items || []).map(i => i.vorgangId)).size;
      const umfang = { ...korrekturDaten.umfang, tatsaechlichSichtbar,
        nichtAngezeigt: korrekturDaten.umfang.entwuerfe - tatsaechlichSichtbar };
      const ergaenzt = umfang.ergaenzteVorgaenge?.length || 0;
      umfang.hinweis = (ergaenzt
        ? `Diese Entwurfsansicht zeigt ${tatsaechlichSichtbar} Vorgänge aus ${umfang.vorherSichtbar} zuvor angezeigten und ${ergaenzt} ausdrücklich ergänzten Vorgängen. `
        : `Diese Entwurfsansicht zeigt ${tatsaechlichSichtbar} von ${umfang.vorherSichtbar} zuvor angezeigten Vorgängen. `)
        + `${umfang.zurueckgehalten} Vorgänge wurden zur Klärung zurückgehalten. `
        + `Nicht angezeigte Entwürfe nach Anzeigeprüfung: ${umfang.nichtAngezeigt}. `
        + "Weitere Vorgänge sind nicht einbezogen. Die fachliche Abnahme steht aus.";
      briefing.pruefumfang = umfang;
      // Eine begrenzte Entwurfsansicht erlaubt keine Entwarnung ueber die
      // zurueckgehaltenen oder nicht einbezogenen Vorgaenge. Auch diese
      // sichtbaren Zusammenfassungen gehen in die exakte Aussagenbindung ein.
      const auswahlHinweis = `Begrenzte Auswahl mit ${briefing.items?.length || 0} Vorgängen. `
        + "Daraus folgt keine Gesamtbewertung des Handlungsbedarfs. " + umfang.hinweis;
      if (briefing.helmutAssessment) briefing.helmutAssessment.assessment = auswahlHinweis;
      briefing.executiveSummary = auswahlHinweis;
      // Die Einschraenkung steht auch im tatsaechlich gerenderten Radartext.
      for (const state of [briefing.currentRadarState, briefing.currentRadarState?.anzeige]) {
        if (state?.summary) {
          state.summary.line2 = [state.summary.line2, umfang.hinweis].filter(Boolean).join(" ");
          state.summary.text = [state.summary.line1, state.summary.line2].filter(Boolean).join(" ");
        }
      }
    }
    return { briefing, eingabe: require("./lib/helmut/briefing-aussagenbindung").baueEingabe({
      briefing, sourcesByVorgang, profile, userId, kos, korrekturHash: korrekturDaten?.korrekturHash || null,
      day: require("./lib/helmut/briefing-frische").berlinTagKey(now) }),
      korrekturBasis: structuredClone({ kos, sourcesByVorgang }) };
  };
  // Slot bestimmen: expliziter Override hat Vorrang, sonst Zeit-Ableitung (Europe/Berlin).
  // normalizeBriefingType kappt ungueltige Overrides sicher auf 'daily' (nie Crash).
  const briefingType = (opts && opts.slot != null && String(opts.slot).trim() !== "")
    ? briefingLanguage.normalizeBriefingType(opts.slot)
    : briefingLanguage.deriveBriefingTypeFromDate(now, "Europe/Berlin");
  const frischeFenster = (opts && opts.frischeFenster) || null;
  const nachlieferungen = opts.nachlieferungen === true;
  const eingangBis = nachlieferungen ? now.getTime() : opts.quellenBis;
  const versorgung = opts.nurRadar ? null : opts.versorgung || await require("./lib/helmut/quellen-versorgungsstand").lese({
    mandat: userId, profil: profile, jetztMs: now.getTime(), quellenBis: opts.quellenBis ?? null, nachlieferungen,
    deps: { leseQuellenkatalog: opts.leseQuellenkatalog } });
  const empty = (reason) => ausgabe(projiziere({ profile, decisions: [], kosById: {}, sourcesByVorgang: {}, reason, briefingType, frischeFenster, versorgung, now }));

  // REVIEW-FIXTURE (nur PR-/Preview-/Lokal-Abnahme): streng hinter HELMUT_REVIEW_FIXTURE
  // (Default AUS). In main/Produktion nicht gesetzt -> dieser Zweig ist inert und der
  // echte V3-Read-Pfad unten läuft unverändert. Nutzt den ECHTEN Adapter mit fiktiven
  // Daten (keine Kostenwerte, keine reale Partei/Person). KEIN Produktions-Demo.
  const reviewFixture = require("./lib/helmut/reviewFixture");
  if (reviewFixture.reviewFixtureEnabled()) {
    console.warn("[helmut] REVIEW-FIXTURE aktiv (HELMUT_REVIEW_FIXTURE=1) — nur fuer Abnahme, NICHT fuer Produktion.");
    const fx = reviewFixture.buildReviewFixture(new Date());
    return projiziere({ profile: fx.profile, decisions: fx.decisions, kosById: fx.kosById, sourcesByVorgang: fx.sourcesByVorgang, now: new Date(), reason: "review-fixture", briefingType, versorgung });
  }

  // Fail-safe, KEIN V2-Fallback: kein Store -> expliziter Leerzustand.
  if (!v3StoreReady()) return empty("v3-store-disabled");

  // EHRLICHKEIT DES SPEICHERWEGS: Ein Supabase-Ausfall/Timeout darf NICHT wie
  // "es gibt keine Vorgaenge" aussehen. listKnowledgeObjects faengt intern und
  // liefert [] — deshalb hier zusaetzlich ueber ein Sentinel-Objekt unterscheiden,
  // ob der Read wirklich lief (auch 0 Treffer moeglich) oder scharf fehlschlug.
  let storeFailed = false, verstandeneKandidaten = [];
  try {
    const { alle, verstanden } = korrekturDaten
      ? { alle: await publicationEligibility.filterCandidates(storageModul, korrekturDaten.kos, publicationPolicy) }
      : opts.leseKandidaten ? await opts.leseKandidaten(userId, publicationPolicy)
        : await publicationEligibility.kandidateneingang({ ...storageModul, listKnowledgeObjects },
          { limit: koScanLimit, _signalError: true }, publicationPolicy);
    if (alle?.__storeError) storeFailed = true;
    else {
      kos = alle || [];
      verstandeneKandidaten = verstanden || kos.filter(require("./lib/helmut/ko-sichtbarkeit").hatVerstandenenText);
    }
  } catch (error) {
    if (error.code === "PUBLICATION_ELIGIBILITY_UNAVAILABLE") throw error;
    console.error("[v3-briefing] listKnowledgeObjects fehlgeschlagen:", error && error.message);
    storeFailed = true;
  }
  if (storeFailed) return empty("store-error");
  const ausgeschlossen = new Set(opts.aussagenEingabe ? opts.aussagenAuslassungen || [] : []);
  const understood = ausgeschlossen.size
    ? verstandeneKandidaten.filter(k => !ausgeschlossen.has(k.vorgang_id)) : verstandeneKandidaten;
  if (!understood.length) return empty("keine-vorgaenge");
  // Leerzustand, der ERWAEHNUNGEN erhaelt: buildMentions ("Ueber dich") arbeitet
  // unabhaengig von den Decisions. Fruehere Early-Returns ("keine-treffer") warfen
  // die verstandenen KOs weg -> Radar zeigte "keine Erwaehnungen", obwohl belegte
  // (auch aeltere) Erwaehnungen ueber den Nutzer vorlagen. Jetzt: KOs mitreichen —
  // UND (Review-Fix) die Erwaehnungs-Quellen nachladen: mit hartem
  // sourcesByVorgang:{} verschwanden belegte Eigenerwaehnungen ohne
  // best_source_url auf genau diesen Leerpfaden weiterhin still.
  const emptyKeepMentions = async (reason, kandidaten = understood, geladeneQuellen = null) => {
    let mentionSources = geladeneQuellen || (korrekturDaten ? korrekturDaten.sourcesByVorgang
      : opts.aussagenEingabe ? await leseEntwurfsquellen(kandidaten) : {});
    if (!korrekturDaten && !geladeneQuellen) await loadMentionSourcesInto(profile, kandidaten, mentionSources, leseQuellen);
    mentionSources = quellenTagesbetrieb.quellenstandBis(mentionSources, opts.quellenBis, eingangBis);
    return ausgabe(projiziere({
      profile, decisions: [], kosById: {}, sourcesByVorgang: mentionSources, reason, briefingType,
      knowledgeObjects: kandidaten.filter(ko => require("./lib/helmut/briefing-quellenqualitaet").quellengebunden(ko, mentionSources[ko.vorgang_id] || []))
        .map(ko => require("./lib/helmut/briefing-quellenqualitaet").mitBelegtenHandlungsfristen(ko, mentionSources[ko.vorgang_id] || [], now)), now, frischeFenster, versorgung,
      originalbelege: !opts.aussagenEingabe
    }), mentionSources);
  };

  // Deterministische Bewertung (0 KI). Nur für die getroffenen Vorgänge Quellen laden.
  // Eine exakt gebundene redaktionelle Auswahl hat ihre Kandidaten bereits
  // festgelegt. Textkorrekturen duerfen sie nicht ueber zufaellig negative
  // Hash-Aehnlichkeit entfernen, bevor die explizite Reihenfolge greift.
  // Quellen-/Frist-/Sicherheitsfilter folgen unveraendert; noch kein Fachurteil.
  const decisions = korrekturDaten?.priorisierung
    ? understood.map(ko => decisionsEngine.buildDecision(userId, ko))
    : decisionsEngine.decideForUser(profile, understood, { userId, limit: 50 });
  const orientierungsKos = korrekturDaten?.priorisierung ? []
    : require("./lib/helmut/briefing-orientierung").vorwahl(understood, profile);
  const kontextKos = korrekturDaten ? [] : require("./lib/helmut/briefing-parlamentarischer-kontext")
    .vorwahl(understood, profile, new Set(decisions.map(d => d.vorgang_id)));
  if (!decisions.length && !orientierungsKos.length && !kontextKos.length) return emptyKeepMentions("keine-treffer");
  // Fresh-aware Kandidaten-Vervollstaendigung (on-read, 0 KI, deterministisch):
  // Der Top-Relevanz-Cut oben (limit 50, Ranking nach PROFIL-AEHNLICHKEIT) kann einen
  // FRISCHEN, hoch relevanten Vorgang von heute abschneiden — er liegt dann nicht wegen
  // mangelnder Relevanz unter dem Cut, sondern weil viele etablierte Vorgaenge aehnlicher
  // sind. Ohne ihn kann die fresh-aware Primary-Auswahl (briefingContract) ihn nie waehlen
  // und der stale Dauervorgang bleibt Primary. Die wenigen fehlenden FRISCHEN verstandenen
  // Vorgaenge (heutiger Berliner Kalendertag) mit derselben Engine nachbewerten und als
  // Kandidaten vorlaeufig laden. Eine reine Metadatenkorrektur ist noch kein
  // heutiger Quellenanlass: die Zeitbeleg-Schranke folgt nach denselben Reads.
  // Kein neuer Motor, keine neue Datenarchitektur, kein LLM-Call; danach gelten
  // weiterhin die bisherigen Quellen-, Sicherheits- und Anzeigeschranken.
  const provisionalCandidateDecisions = [...briefingContract.augmentFreshCandidates(
    understood, decisions,
    (kos) => decisionsEngine.decideForUser(profile, kos, { userId, limit: kos.length }),
    now
  )];
  // Belegte Verfahrensvorbereitung darf nicht vor der Quellenpruefung am
  // Top-50- oder Heute-Cut verschwinden. Nur bereits verstandene KOs aus dem
  // bestehenden Scan; Quellenleser, Sperren und Speicherung unveraendert.
  const orientierungsIds = new Set(orientierungsKos.map(k => k.id));
  const vorhanden = new Set(provisionalCandidateDecisions.map(d => d.knowledge_object_id));
  for (const ko of orientierungsKos) if (!vorhanden.has(ko.id))
    provisionalCandidateDecisions.push(decisionsEngine.buildDecision(userId, ko));
  const kosById = {};
  for (const ko of understood) if (ko && ko.id) kosById[ko.id] = ko;
  const selected = provisionalCandidateDecisions.map((d) => kosById[d.knowledge_object_id]).filter(Boolean);
  const selectedIds = new Set(selected.map(ko => ko.vorgang_id));
  // Die interne Inhaltsabnahme muss auch begruendete Auslassungen ausserhalb
  // der automatischen Vorauswahl beurteilen koennen. Im normalen Abruf werden
  // nur die vorhandene Vorauswahl und bis zu sechs Radar-Kontextkandidaten gelesen.
  let sourcesByVorgang = korrekturDaten ? korrekturDaten.sourcesByVorgang
    : opts.aussagenEingabe ? await leseEntwurfsquellen(understood)
      : await leseQuellen(selected.concat(kontextKos.filter(ko => !selectedIds.has(ko.vorgang_id))));
  // Radar-Erwähnungen belegen (Audit-Folgebranch): "Über dich" zeigt eine
  // Eigenerwähnung nur mit echter Quellen-URL. Quellen wurden aber bisher NUR für
  // die Top-50-Decisions geladen; eine Erwähnung außerhalb davon fiel auf
  // ko.best_source_url zurück — fehlt das Feld (~37 % der KOs), verschwand die
  // belegte Erwähnung STILL, obwohl echte URLs in raw_documents liegen. Fix:
  // für die wenigen Erwähnungs-KOs ohne geladene Quelle diese gezielt nachladen
  // (deterministisch, 0 KI, hart gedeckelt). Nur ADDITIV — keine Decision entsteht.
  if (!korrekturDaten) await loadMentionSourcesInto(profile, understood, sourcesByVorgang, leseQuellen);
  sourcesByVorgang = quellenTagesbetrieb.quellenstandBis(sourcesByVorgang, opts.quellenBis, eingangBis);
  // Ein heutiges KO.updated_at kann eine reine Metadatenkorrektur sein.
  // Erst mit den bereits geladenen Quellen die zusaetzlichen Kandidaten
  // binden; regulaere Top-50 und heutige Erstaufnahmen bleiben erhalten.
  const candidateDecisions = require("./lib/helmut/briefing-kandidatenzeit").begrenzeErgaenzungen({
    vorher: [...decisions, ...provisionalCandidateDecisions.filter(d => orientierungsIds.has(d.knowledge_object_id)
      && !decisions.some(b => b.knowledge_object_id === d.knowledge_object_id))], vorlaeufig: provisionalCandidateDecisions,
    kosById, sourcesByVorgang, now, fenster: frischeFenster, profile
  });
  // Source Safety Guard (regelbasiert, 0 KI): kritische, unbestaetigte Claims aus
  // unbekannten/schwachen Quellen NICHT ins Helmut-Briefing. Quarantaene wird verworfen.
  const bewerteteDecisions = candidateDecisions.map(d => {
    if (korrekturDaten?.priorisierung) return d;
    const ko = kosById[d.knowledge_object_id];
    if (!ko) return d;
    const projection = require("./lib/helmut/parlamentsdaten-herkunft").bewertungsprojektion(ko, sourcesByVorgang[ko.vorgang_id] || []);
    if (projection === ko) return d;
    // Nur den falschen Zusatzbeleg-Bonus berichtigen. Kandidaten, Reihenfolge,
    // gespeicherte Entscheidungen und manuelle Priorisierung bleiben erhalten.
    const corrected = decisionsEngine.decideForUser(profile, [projection], { userId, limit: 1 })[0];
    return corrected ? { ...d, score: corrected.score, decision: corrected.decision, priority_type: corrected.priority_type } : d;
  });
  const safeDecisions = bewerteteDecisions.filter((d) => {
    const ko = kosById[d.knowledge_object_id];
    if (!ko) return false;
    if (!require("./lib/helmut/briefing-quellenqualitaet").quellengebunden(ko, sourcesByVorgang[ko.vorgang_id] || [])) return false;
    if (!require("./lib/helmut/briefing-quellenqualitaet").relativeFristZeitlichZulaessig(ko, sourcesByVorgang[ko.vorgang_id] || [], now)) return false;
    return sourceSafety.guardKnowledgeObject(ko, sourcesByVorgang[ko.vorgang_id] || []).status !== "quarantine";
  });
  if (korrekturDaten?.priorisierung) {
    for (const d of safeDecisions) {
      const index = korrekturDaten.priorisierung.findIndex(r => r.vorgangId === kosById[d.knowledge_object_id].vorgang_id);
      if (index < 0) throw new Error("briefing-korrektur-abweichend");
      const p = korrekturDaten.priorisierung[index];
      // Die Zahl bildet ausschliesslich die bestehende Anzeigeschwelle ab,
      // keine neue Modellkonfidenz. Die Reihenfolge ist gesondert ordinal.
      d.score = p.entscheidung === "Beobachten" ? 40 : 0;
      d.decision = p.entscheidung;
      d.priority_type = p.entscheidung === "Beobachten" ? "watch" : "ignore";
      d.redaktionellerRang = index;
    }
  }
  // Fehlende Fristbelege entwerten nicht die belegten Sachinformationen.
  // Nur Handlungstexte/Fristfelder der Ausgabekopie bereinigen, nie gespeicherte KOs.
  const Q = require("./lib/helmut/briefing-quellenqualitaet");
  const themenreineKos = understood.filter(ko => Q.quellengebunden(ko, sourcesByVorgang[ko.vorgang_id] || []))
    .map(ko => Q.mitBelegtenHandlungsfristen(ko, sourcesByVorgang[ko.vorgang_id] || [], now));
  for (const ko of themenreineKos) kosById[ko.id] = ko;
  if (!safeDecisions.length) return emptyKeepMentions("keine-treffer", themenreineKos,
    kontextKos.length ? sourcesByVorgang : null);
  const briefing = projiziere({ profile, decisions: safeDecisions, kosById, sourcesByVorgang, now, briefingType, knowledgeObjects: themenreineKos, frischeFenster, versorgung,
    originalbelege: !opts.aussagenEingabe });
  // Read-only Auswahl-Diagnose (nur bei ?debugPrimary=1 -> opts.debug). Aus dem ECHTEN
  // Read-Pfad, additiv, ohne die normale Antwort zu veraendern. Fehlerrobust (nie Crash).
  if (opts && opts.debug) {
    try {
      briefing.debugPrimary = {
        ...(opts.debugMeta || {}),
        ...briefingContract.buildPrimarySelectionDebug({
          profile,
          knowledgeObjectsLoaded: (kos || []).length,
          understood,
          decisionsBefore: decisions,
          decisionsAfter: safeDecisions,
          kosById,
          sourcesByVorgang,
          now,
          frischeFenster,
          state: briefing.currentHelmutState
        })
      };
    } catch (error) {
      briefing.debugPrimary = { error: "debug-build-failed", message: error && error.message };
    }
  }
  // Read-only Radar-Relations-Diagnose (nur bei ?debugRadarRelations=1 -> opts.debugRadar).
  // Aus dem ECHTEN Read-Pfad, additiv, ohne die normale Antwort zu veraendern. Fehlerrobust.
  if (opts && opts.debugRadar) {
    try {
      const radarState = require("./lib/helmut/radarState");
      briefing.debugRadarRelations = radarState.buildRadarRelationsDebug({
        profile,
        decisions: safeDecisions,
        kosById,
        sourcesByVorgang,
        commit: opts.commit || null
      });
    } catch (error) {
      briefing.debugRadarRelations = { error: "debug-build-failed", message: error && error.message };
    }
  }
  return ausgabe(briefing, sourcesByVorgang);
}

// Auch normale Appabrufe koennen 50 und durch frische Kandidaten mehr
// Quellenpakete brauchen. Dieselbe begrenzte Parallelitaet wie in der
// Fachaufnahme verhindert einen ungebremsten Abrufschwall je Mandat.
// Der bestehende Quellen-/Fallbackvertrag des Adapters bleibt unveraendert.
async function loadSourcesByVorgang(kos) {
  // Derselbe gepruefte Quellenvertrag: maximal40 Kanten JE Vorgang, gleiche
  // Projektion und Sortierung. 25 Vorgange je HTTP-Abruf statt einzelner Reads.
  // Kein Cache: Aenderungen an Quellen werden bei jedem Appabruf neu gelesen.
  if (kos && kos.length) {
    try { return await storageModul.getPruefSourcesByVorgaenge(kos); }
    catch (error) {
      if (error?.code === "KO_QUELLENFASSUNG_UNAVAILABLE") throw error;
      /* Kompatibler Einzelpfad bei ungeschuetzten Legacyadaptern. */
    }
  }
  const sources = {};
  for (let i = 0; i < (kos || []).length; i += 8) {
    const entries = await Promise.all(kos.slice(i, i + 8).map(async (ko) => {
      const docs = await getSourcesForVorgang(ko.vorgang_id, { strict: true });
      return [ko.vorgang_id, docs || []];
    }));
    Object.assign(sources, Object.fromEntries(entries));
  }
  return sources;
}

async function loadPruefSourcesByVorgang(kos, opts = {}) {
  if (opts.quellenGebundelt === true) return require("./lib/helmut/storage").getPruefSourcesByVorgaenge(kos);
  return loadSourcesByVorgang(kos);
}

function isPilotAccessConfigured() {
  return Boolean(String(process.env.PILOT_SECRET || "").trim());
}

// Bestätigte Produktions- oder frühere Hostingkennungen aktivieren die
// restriktiven Zugriffsregeln in hasPilotAccess.
function isProductionLikeDeployment() {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NODE_ENV === "production");
}

function parseAuthorization(header) {
  const value = String(header || "");
  if (value.startsWith("Bearer ")) return { bearer: value.slice(7).trim() };
  if (!value.startsWith("Basic ")) return {};
  try {
    const decoded = Buffer.from(value.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    return {
      basic: {
        username: separator >= 0 ? decoded.slice(0, separator) : "",
        password: separator >= 0 ? decoded.slice(separator + 1) : decoded
      }
    };
  } catch {
    return {};
  }
}

function isPublicAssetPath(pathname) {
  return pathname.startsWith("/assets/")
    || pathname === "/favicon.ico"
    || pathname === "/site.webmanifest"
    || pathname === "/sw.js"
    || pathname === "/robots.txt"
    || pathname === "/client.js"
    || pathname === "/styles.css";
}

function wantsHtml(request, url) {
  if (request.method !== "GET") return false;
  if (url.pathname.startsWith("/api/")) return false;
  if (isPublicAssetPath(url.pathname)) return false;
  const accept = String(request.headers.accept || "");
  return !accept || accept.includes("text/html") || accept.includes("*/*");
}

function readCookie(request, name) {
  const cookies = String(request.headers.cookie || "").split(";").map((entry) => entry.trim());
  const prefix = `${name}=`;
  const match = cookies.find((entry) => entry.startsWith(prefix));
  if (!match) return "";
  try {
    return decodeURIComponent(match.slice(prefix.length));
  } catch {
    return match.slice(prefix.length);
  }
}

function pilotCookieHeader(secret, maxAgeSeconds) {
  // SICHERHEIT: siehe isProductionLikeDeployment — robuster als nur NODE_ENV=production.
  const secure = isProductionLikeDeployment() ? "; Secure" : "";
  return `helmut_pilot=${encodeURIComponent(secret || "")}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.max(0, maxAgeSeconds)}${secure}`;
}

function sendPilotUnauthorized(response) {
  response.writeHead(401, jsonHeaders());
  response.end(JSON.stringify({ error: "Pilot access required" }, null, 2));
}

function sendCsrfForbidden(response) {
  response.writeHead(403, jsonHeaders());
  response.end(JSON.stringify({ error: "CSRF token missing or invalid" }, null, 2));
}

function sendPilotUnlockPage(response, url) {
  const safePath = safeReturnPath(url);
  response.writeHead(200, htmlHeaders());
  response.end(`<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#050914" />
    <title>Helmut Zugang</title>
    <style>
      @font-face { font-family: Spectral; src: url("/assets/ui/fonts/Spectral-Regular.ttf") format("truetype"); font-weight: 400; font-display: swap; }
      @font-face { font-family: "Hanken Grotesk"; src: url("/assets/ui/fonts/HankenGrotesk-var.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
      @font-face { font-family: "IBM Plex Mono"; src: url("/assets/ui/fonts/IBMPlexMono-Regular.ttf") format("truetype"); font-weight: 400; font-display: swap; }
      :root { color-scheme: dark; --ink: #eaeef6; --text: #aeb8c9; --muted: #8c97aa; --line: rgba(255, 255, 255, .08); --line-2: rgba(255, 255, 255, .14); --accent: #7fa8e0; --risk: #d97b7b; }
      * { box-sizing: border-box; }
      html, body { width: 100%; min-height: 100%; }
      body {
        margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: clamp(32px, 8dvh, 96px) 20px;
        font-family: "Hanken Grotesk", system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); line-height: 1.55; -webkit-font-smoothing: antialiased;
        background: radial-gradient(70% 40% at 50% 0, rgba(127, 168, 224, .07), transparent 70%), linear-gradient(180deg, #070b15 0%, #050914 72%, #03050b 100%);
      }
      main { width: min(100%, 460px); padding: 40px 36px 32px; border: 1px solid rgba(255, 255, 255, .07); border-radius: 14px; background: rgba(255, 255, 255, .025); box-shadow: 0 30px 70px -34px rgba(0, 0, 0, .8); }
      .mark { display: flex; align-items: center; gap: 12px; margin: 0 0 32px; color: var(--ink); font: 400 24px/1 Spectral, Georgia, serif; }
      .mark img { width: 32px; height: 32px; display: block; }
      .rule, .wordmark { display: none; }
      .eyebrow { margin: 0 0 10px; font: 400 11.5px/1.6 "IBM Plex Mono", ui-monospace, monospace; letter-spacing: .12em; text-transform: uppercase; color: var(--accent); }
      h1 { margin: 0 0 12px; font: 400 clamp(32px, 6vw, 40px)/1.1 Spectral, Georgia, serif; letter-spacing: -.01em; color: var(--ink); }
      p { margin: 0 0 6px; font-size: 16px; color: var(--text); }
      a { color: var(--accent); text-decoration: none; } a:hover { color: #a7c3ea; }
      label { display: block; margin: 18px 0 8px; font-size: 14px; color: var(--muted); }
      form { margin-top: 20px; display: grid; gap: 12px; }
      form label { margin-bottom: -4px; }
      input { width: 100%; min-height: 48px; padding: 0 14px; font: inherit; font-size: 16px; color: var(--ink); background: rgba(255, 255, 255, .03); border: 1px solid var(--line-2); border-radius: 8px; outline: none; }
      input::placeholder { color: #6e7a8c; }
      input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(127, 168, 224, .18); }
      button { margin-top: 8px; width: 100%; min-height: 48px; padding: 0 24px; font: inherit; font-size: 16px; font-weight: 500; color: #0a0f1c; background: #e9edf5; border: 0; border-radius: 24px; cursor: pointer; transition: background 160ms; }
      button:hover { background: #fff; } button[disabled] { opacity: .6; cursor: wait; }
      button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
      .error { min-height: 20px; margin: 4px 0 0; font-size: 14px; color: var(--risk); }
      .notice { padding: 14px 0; margin: 8px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); font-size: 15px; color: var(--text); }
      footer, .legal { margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 13px; color: var(--muted); }
      footer a, .legal a { color: var(--muted); } footer a:hover, .legal a:hover { color: var(--ink); }
      [hidden] { display: none !important; }
      @media (max-width: 480px) { main { padding: 32px 22px 24px; } }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
    </style>
  </head>
  <body>
    <main>
      <div class="mark"><img src="/assets/ui/logo/helmut-zeichen.svg" width="32" height="32" alt="" />Helmut</div>
      <div class="rule"></div>
      <p class="eyebrow">Geschützter Bereich</p>
      <h1>Zugang.</h1>
      <p>Helmut ist geschützt. Gib den Zugangscode ein, um die politische Lage zu öffnen.</p>
      <form id="unlock">
        <input id="secret" name="secret" type="password" autocomplete="current-password" placeholder="Zugangscode" autofocus />
        <button type="submit">Helmut öffnen</button>
        <div class="error" id="error" role="alert"></div>
      </form>
      <p class="legal"><a href="/impressum">Impressum</a> · <a href="/datenschutz">Datenschutz</a></p>
    </main>
    <script>
      const form = document.getElementById("unlock");
      const error = document.getElementById("error");
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        error.textContent = "";
        const secret = document.getElementById("secret").value.trim();
        const response = await fetch("/api/pilot/unlock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret })
        });
        if (!response.ok) {
          error.textContent = "Der Zugangscode stimmt nicht.";
          return;
        }
        window.location.href = ${JSON.stringify(safePath)};
      });
    </script>
  </body>
</html>`);
}

// Beschreibt den aktuell konfigurierten KI-Empfänger für die Datenschutzseite.
// Reiner Env-Read (Azure vs. OpenAI) — keine Änderung am KI-/Datenmotor.
function aiRecipientDescriptor() {
  const azure = Boolean(process.env.AZURE_OPENAI_KEY && process.env.AZURE_OPENAI_ENDPOINT);
  const openai = Boolean(process.env.OPENAI_API_KEY);
  if (azure) {
    const deployment = String(process.env.AZURE_OPENAI_DEPLOYMENT || "").trim();
    const euDataZone = deployment === "gpt-5-mini-eu";
    return {
      enabled: true,
      name: "Microsoft Azure OpenAI",
      deployment: deployment || null,
      location: euDataZone ? "europäische Microsoft Azure Datenzone" : "gemäß aktueller Betreiber-Konfiguration",
      euDataZone
    };
  }
  if (openai) return { enabled: true, name: "OpenAI", deployment: null, location: "gemäß Anbieter-Konfiguration", euDataZone: false };
  return { enabled: false, name: "Microsoft Azure OpenAI bzw. OpenAI", deployment: null, location: "je nach Konfiguration", euDataZone: false };
}

// Impressum nach § 5 DDG (früher § 5 TMG). Nur faktische Angaben aus dem
// vorhandenen Verantwortlichen-Datensatz — keine erfundenen Pflichtangaben.
// Was gewerblich ggf. zusätzlich nötig ist (Telefon, USt-IdNr, Register),
// bleibt bewusst offen und ist als Betreiber-To-do markiert (HTML-Kommentar).
function sendImpressumPage(response) {
  response.writeHead(200, htmlHeaders());
  response.end(`<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Impressum · Helmut</title>
    <style>
      @font-face { font-family: Spectral; src: url("/assets/ui/fonts/Spectral-Regular.ttf") format("truetype"); font-weight: 400; font-display: swap; }
      @font-face { font-family: "Hanken Grotesk"; src: url("/assets/ui/fonts/HankenGrotesk-var.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
      :root { color-scheme: dark; --ink: #eaeef6; --text: #aeb8c9; --muted: #8c97aa; --line: rgba(255, 255, 255, .08); --accent: #7fa8e0; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: "Hanken Grotesk", system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); line-height: 1.6; -webkit-font-smoothing: antialiased; background: radial-gradient(70% 320px at 50% 0, rgba(127, 168, 224, .07), transparent 100%), #070b16; min-height: 100vh; }
      main { width: min(100% - 40px, 720px); margin: 0 auto; padding: 72px 0 88px; }
      a { color: var(--accent); text-decoration: none; } a:hover { color: #a7c3ea; }
      a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 2px; }
      h1 { margin: 0 0 28px; font: 400 clamp(38px, 6vw, 56px)/1.05 Spectral, Georgia, serif; letter-spacing: -.01em; color: var(--ink); }
      h2 { margin: 40px 0 10px; padding-top: 24px; border-top: 1px solid var(--line); font: 400 24px/1.25 Spectral, Georgia, serif; color: var(--ink); }
      p, li { color: var(--text); font-size: 17px; }
      ul { padding-left: 22px; }
      strong { color: var(--ink); font-weight: 500; }
      .notice { margin: 24px 0; padding: 16px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); background: transparent; border-radius: 0; color: var(--muted); font-size: 15px; }
      code { padding: 2px 6px; border: 1px solid var(--line); border-radius: 6px; background: rgba(255, 255, 255, .03); color: var(--ink); font-size: .92em; }
      .notice + h2 { border-top: 0; padding-top: 0; }
    </style>
  </head>
  <body>
    <main>
      <h1>Impressum</h1>

      <h2>Angaben gemäß § 5 DDG</h2>
      <p>Lüey Nohut<br>Eresburgstr. 42<br>12103 Berlin<br>Deutschland</p>

      <h2>Kontakt</h2>
      <p>E-Mail: <a href="mailto:hallo@mithelmut.de">hallo@mithelmut.de</a></p>

      <h2>Verantwortlich für den Inhalt</h2>
      <p>Lüey Nohut (Anschrift wie oben).</p>

      <h2>Datenquellen</h2>
      <p>Hinweise auf Presseberichte stammen aus dem <a href="https://www.gdeltproject.org/" rel="noopener">GDELT Project</a>. Die Rechte an den Artikeln liegen bei den jeweiligen Medien.</p>

      <p class="notice">Helmut befindet sich im Pilotbetrieb. Weitere nach § 5 DDG ggf. erforderliche Angaben (z. B. Telefonnummer, Umsatzsteuer-Identifikationsnummer oder Registereintrag) werden ergänzt, sobald sie für den Betrieb zutreffen.</p>
      <!-- BETREIBER-TODO: Bei gewerblichem/geschäftsmäßigem Betrieb Pflichtangaben ergänzen: Telefonnummer, USt-IdNr (§ 27a UStG) bzw. Handelsregister/Rechtsform. Bewusst nicht erfunden — vom Betreiber einzutragen. -->

      <p><a href="/datenschutz">Datenschutz</a> · <a href="/">Zurück zu Helmut</a></p>
    </main>
  </body>
</html>`);
}

// Umsetzungsnotiz §6: oeffentliche Seite fuer Invite-/Reset-Links. Zustaende:
// Formular (Token gueltig) / erledigt (Passwort gesetzt, eingeloggt) / abgelaufen
// (-> "Neuen Link anfordern"). Der Token bleibt in der URL und wird nur an die
// eigenen /api/auth-Endpunkte geschickt (CSP: connect-src 'self').
// Design (Produktionsfehler-Fix): dieselben Tokens/Radien/Farben wie der
// dunkle App-/Login-Screen (client.js renderLogin/renderPilotAccess,
// styles.css .login-screen/.pilot-access-card/.pilot-access-form). Diese Seite
// wird VOR dem SPA-Bootstrap ausgeliefert (kein Zugriff auf styles.css/
// client.js-Klassen) — die Werte sind deshalb bewusst 1:1 hierher uebertragen,
// keine neue Designwelt.
function sendSetPasswordPage(response) {
  response.writeHead(200, htmlHeaders());
  response.end(`<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#050914" />
    <meta name="robots" content="noindex" />
    <title>Passwort setzen · Helmut</title>
    <style>
      @font-face { font-family: Spectral; src: url("/assets/ui/fonts/Spectral-Regular.ttf") format("truetype"); font-weight: 400; font-display: swap; }
      @font-face { font-family: "Hanken Grotesk"; src: url("/assets/ui/fonts/HankenGrotesk-var.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
      @font-face { font-family: "IBM Plex Mono"; src: url("/assets/ui/fonts/IBMPlexMono-Regular.ttf") format("truetype"); font-weight: 400; font-display: swap; }
      :root { color-scheme: dark; --ink: #eaeef6; --text: #aeb8c9; --muted: #8c97aa; --line: rgba(255, 255, 255, .08); --line-2: rgba(255, 255, 255, .14); --accent: #7fa8e0; --risk: #d97b7b; }
      * { box-sizing: border-box; }
      html, body { width: 100%; min-height: 100%; }
      body {
        margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: clamp(32px, 8dvh, 96px) 20px;
        font-family: "Hanken Grotesk", system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); line-height: 1.55; -webkit-font-smoothing: antialiased;
        background: radial-gradient(70% 40% at 50% 0, rgba(127, 168, 224, .07), transparent 70%), linear-gradient(180deg, #070b15 0%, #050914 72%, #03050b 100%);
      }
      main { width: min(100%, 460px); padding: 40px 36px 32px; border: 1px solid rgba(255, 255, 255, .07); border-radius: 14px; background: rgba(255, 255, 255, .025); box-shadow: 0 30px 70px -34px rgba(0, 0, 0, .8); }
      .mark { display: flex; align-items: center; gap: 12px; margin: 0 0 32px; color: var(--ink); font: 400 24px/1 Spectral, Georgia, serif; }
      .mark img { width: 32px; height: 32px; display: block; }
      .rule, .wordmark { display: none; }
      .eyebrow { margin: 0 0 10px; font: 400 11.5px/1.6 "IBM Plex Mono", ui-monospace, monospace; letter-spacing: .12em; text-transform: uppercase; color: var(--accent); }
      h1 { margin: 0 0 12px; font: 400 clamp(32px, 6vw, 40px)/1.1 Spectral, Georgia, serif; letter-spacing: -.01em; color: var(--ink); }
      p { margin: 0 0 6px; font-size: 16px; color: var(--text); }
      a { color: var(--accent); text-decoration: none; } a:hover { color: #a7c3ea; }
      label { display: block; margin: 18px 0 8px; font-size: 14px; color: var(--muted); }
      form { margin-top: 20px; display: grid; gap: 12px; }
      form label { margin-bottom: -4px; }
      input { width: 100%; min-height: 48px; padding: 0 14px; font: inherit; font-size: 16px; color: var(--ink); background: rgba(255, 255, 255, .03); border: 1px solid var(--line-2); border-radius: 8px; outline: none; }
      input::placeholder { color: #6e7a8c; }
      input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(127, 168, 224, .18); }
      button { margin-top: 8px; width: 100%; min-height: 48px; padding: 0 24px; font: inherit; font-size: 16px; font-weight: 500; color: #0a0f1c; background: #e9edf5; border: 0; border-radius: 24px; cursor: pointer; transition: background 160ms; }
      button:hover { background: #fff; } button[disabled] { opacity: .6; cursor: wait; }
      button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
      .password-field { position: relative; }
      .password-field input { padding-right: 52px; }
      .password-toggle { position: absolute; top: 2px; right: 2px; width: 44px; min-height: 44px; margin: 0; padding: 10px; border-radius: 6px; background: transparent; color: var(--text); }
      .password-toggle:hover { background: rgba(255, 255, 255, .06); color: var(--ink); }
      .password-toggle svg { display: block; width: 24px; height: 24px; pointer-events: none; }
      .error { min-height: 20px; margin: 4px 0 0; font-size: 14px; color: var(--risk); }
      .notice { padding: 14px 0; margin: 8px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); font-size: 15px; color: var(--text); }
      footer, .legal { margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 13px; color: var(--muted); }
      footer a, .legal a { color: var(--muted); } footer a:hover, .legal a:hover { color: var(--ink); }
      [hidden] { display: none !important; }
      @media (max-width: 480px) { main { padding: 32px 22px 24px; } }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
    </style>
  </head>
  <body>
    <main>
      <div class="mark"><img src="/assets/ui/logo/helmut-zeichen.svg" width="32" height="32" alt="" />Helmut</div>
      <p class="wordmark">Helmut</p>
      <h1>Passwort setzen</h1>

      <section id="loadingView"><p>Der Link wird geprüft …</p></section>

      <section id="formView" hidden>
        <p>Wählen Sie ein Passwort für Ihren Helmut-Zugang. Mindestens 8 Zeichen.</p>
        <form id="setForm">
          <label for="pw1">Neues Passwort</label>
          <div class="password-field">
            <input id="pw1" type="password" minlength="8" required autocomplete="new-password" />
            <button class="password-toggle" type="button" aria-label="Neues Passwort anzeigen" aria-controls="pw1" aria-pressed="false">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="m3 3 18 18" hidden/></svg>
            </button>
          </div>
          <label for="pw2">Passwort wiederholen</label>
          <div class="password-field">
            <input id="pw2" type="password" minlength="8" required autocomplete="new-password" />
            <button class="password-toggle" type="button" aria-label="Passwortwiederholung anzeigen" aria-controls="pw2" aria-pressed="false">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="m3 3 18 18" hidden/></svg>
            </button>
          </div>
          <button type="submit" id="setSubmit">Passwort setzen</button>
          <p class="error" id="formError" hidden></p>
        </form>
      </section>

      <section id="doneView" hidden>
        <p class="notice">Ihr Passwort ist gesetzt. Sie werden zu Helmut weitergeleitet …</p>
        <p style="margin-top:14px"><a href="/">Weiter zu Helmut</a></p>
      </section>

      <section id="expiredView" hidden>
        <p class="notice">Dieser Link ist abgelaufen oder wurde bereits verwendet.</p>
        <form id="renewForm">
          <label for="renewEmail">Neuen Link anfordern</label>
          <input id="renewEmail" type="email" required autocomplete="email" placeholder="Ihre E-Mail-Adresse" />
          <button type="submit" id="renewSubmit">Neuen Link anfordern</button>
        </form>
        <p id="renewDone" hidden>Anfrage angekommen. Falls keine E-Mail eintrifft, wenden Sie sich bitte an hallo@mithelmut.de.</p>
      </section>

      <footer><a href="/impressum">Impressum</a> · <a href="/datenschutz">Datenschutz</a></footer>
    </main>
    <script>
      (function () {
        var token = new URLSearchParams(window.location.search).get("token") || "";
        var recoveryToken = new URLSearchParams(window.location.hash.slice(1)).get("token") || "";
        var op03Reset = recoveryToken.indexOf("op03-reset.") === 0 || recoveryToken.indexOf("op03-start.") === 0;
        if (op03Reset) {
          token = recoveryToken;
          window.history.replaceState(null, "", window.location.pathname);
        }
        var views = ["loadingView", "formView", "doneView", "expiredView"];
        function show(id) {
          views.forEach(function (view) { document.getElementById(view).hidden = view !== id; });
        }
        if (!token) {
          show("expiredView");
        } else {
          var tokenRequest = op03Reset
            ? fetch("/api/auth/password-token", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token: token })
              })
            : fetch("/api/auth/password-token?token=" + encodeURIComponent(token));
          tokenRequest.then(function (res) { return res.json(); })
            .then(function (data) { show(data && data.valid ? "formView" : "expiredView"); })
            .catch(function () { show("expiredView"); });
        }

        document.querySelectorAll(".password-toggle").forEach(function (toggle) {
          toggle.addEventListener("click", function () {
            var input = document.getElementById(toggle.getAttribute("aria-controls"));
            var visible = input.type === "password";
            input.type = visible ? "text" : "password";
            toggle.setAttribute("aria-pressed", String(visible));
            toggle.querySelector(".eye-slash").toggleAttribute("hidden", !visible);
          });
        });

        document.getElementById("setForm").addEventListener("submit", function (event) {
          event.preventDefault();
          var pw1 = document.getElementById("pw1").value;
          var pw2 = document.getElementById("pw2").value;
          var errorEl = document.getElementById("formError");
          errorEl.hidden = true;
          var minimum = op03Reset ? 12 : 8;
          var zeichen = op03Reset ? Array.from(pw1).length : pw1.length;
          if (zeichen < minimum) { errorEl.textContent = "Das Passwort muss mindestens " + minimum + " Zeichen haben."; errorEl.hidden = false; return; }
          if (op03Reset && new TextEncoder().encode(pw1).length > 72) {
            errorEl.textContent = "Das Passwort darf höchstens 72 UTF-8-Bytes umfassen.";
            errorEl.hidden = false;
            return;
          }
          if (pw1 !== pw2) { errorEl.textContent = "Die Passwörter stimmen nicht überein."; errorEl.hidden = false; return; }
          var button = document.getElementById("setSubmit");
          button.disabled = true;
          fetch("/api/auth/set-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: token, password: pw1 })
          }).then(function (res) {
            if (res.ok) {
              show("doneView");
              // Funktionaler Fix: automatisch weiterleiten statt nur einen
              // manuellen Link zu zeigen — die Session-Cookie ist mit dieser
              // Antwort bereits gesetzt, eine echte Top-Level-Navigation nimmt
              // sie zuverlaessig mit (identisches Muster wie der normale
              // Login-Screen, der nach Erfolg reload() ausloest).
              window.setTimeout(function () { window.location.href = "/"; }, 600);
              return null;
            }
            if (res.status === 410) { show("expiredView"); return null; }
            return res.json().catch(function () { return {}; }).then(function (data) {
              errorEl.textContent = (data && data.error) || "Das hat nicht geklappt. Bitte versuchen Sie es erneut.";
              errorEl.hidden = false;
            });
          }).catch(function () {
            errorEl.textContent = "Keine Verbindung. Bitte versuchen Sie es erneut.";
            errorEl.hidden = false;
          }).then(function () { button.disabled = false; });
        });

        document.getElementById("renewForm").addEventListener("submit", function (event) {
          event.preventDefault();
          var email = document.getElementById("renewEmail").value;
          var button = document.getElementById("renewSubmit");
          button.disabled = true;
          fetch("/api/auth/request-reset", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: email })
          }).catch(function () {}).then(function () {
            document.getElementById("renewForm").hidden = true;
            document.getElementById("renewDone").hidden = false;
          });
        });
      })();
    </script>
  </body>
</html>`);
}

function sendPrivacyPage(response) {
  const ai = aiRecipientDescriptor();
  // Der Hosting-Empfänger folgt dem tatsächlichen Betriebsweg. Vor der
  // Umstellung bleibt der Vercel-Text erhalten; auf dem Hetzner-Direktbetrieb
  // erscheint der vorbereitete Hetzner-Text. Rechtliche Freigabe und AVV
  // bleiben vor Freischaltung nachzuweisen.
  const hetznerHosting = !process.env.VERCEL && process.env.HELMUT_EXEC_LOCATION === "hetzner-de";
  const hostingRecipient = hetznerHosting
    ? `<li><strong>Hetzner Online GmbH</strong> für Hosting und Serverfunktionen. Die Helmut-App wird auf einem Server in Deutschland bei der Hetzner Online GmbH betrieben. Hetzner kann außerdem technische System- und Zugriffsdaten nach den eigenen Vertrags- und Datenschutzbedingungen verarbeiten.</li>`
    : `<li><strong>Vercel</strong> für Hosting und Serverfunktionen. Die Helmut Production-Funktionen sind derzeit in Frankfurt (<code>fra1</code>) konfiguriert. Vercel kann außerdem technische System- und Zugriffsdaten nach den eigenen Vertrags- und Datenschutzbedingungen verarbeiten.</li>`;
  const hostingLead = hetznerHosting ? "Hetzner" : "Vercel";
  const dpaLinks = hetznerHosting
    ? `<a href="https://supabase.com/legal/customer-resources/data-processing-addendum">Supabase</a> und <a href="https://learn.microsoft.com/azure/ai-foundry/responsible-ai/openai/data-privacy">Microsoft Azure</a>`
    : `<a href="https://vercel.com/legal/dpa">Vercel</a>, <a href="https://supabase.com/legal/customer-resources/data-processing-addendum">Supabase</a> und <a href="https://learn.microsoft.com/azure/ai-foundry/responsible-ai/openai/data-privacy">Microsoft Azure</a>`;
  response.writeHead(200, htmlHeaders());
  response.end(`<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Datenschutz · Helmut</title>
    <style>
      @font-face { font-family: Spectral; src: url("/assets/ui/fonts/Spectral-Regular.ttf") format("truetype"); font-weight: 400; font-display: swap; }
      @font-face { font-family: "Hanken Grotesk"; src: url("/assets/ui/fonts/HankenGrotesk-var.ttf") format("truetype"); font-weight: 100 900; font-display: swap; }
      :root { color-scheme: dark; --ink: #eaeef6; --text: #aeb8c9; --muted: #8c97aa; --line: rgba(255, 255, 255, .08); --accent: #7fa8e0; }
      * { box-sizing: border-box; }
      body { margin: 0; font-family: "Hanken Grotesk", system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); line-height: 1.6; -webkit-font-smoothing: antialiased; background: radial-gradient(70% 320px at 50% 0, rgba(127, 168, 224, .07), transparent 100%), #070b16; min-height: 100vh; }
      main { width: min(100% - 40px, 720px); margin: 0 auto; padding: 72px 0 88px; }
      a { color: var(--accent); text-decoration: none; } a:hover { color: #a7c3ea; }
      a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 2px; }
      h1 { margin: 0 0 28px; font: 400 clamp(38px, 6vw, 56px)/1.05 Spectral, Georgia, serif; letter-spacing: -.01em; color: var(--ink); }
      h2 { margin: 40px 0 10px; padding-top: 24px; border-top: 1px solid var(--line); font: 400 24px/1.25 Spectral, Georgia, serif; color: var(--ink); }
      p, li { color: var(--text); font-size: 17px; }
      ul { padding-left: 22px; }
      strong { color: var(--ink); font-weight: 500; }
      .notice { margin: 24px 0; padding: 16px 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); background: transparent; border-radius: 0; color: var(--muted); font-size: 15px; }
      code { padding: 2px 6px; border: 1px solid var(--line); border-radius: 6px; background: rgba(255, 255, 255, .03); color: var(--ink); font-size: .92em; }
      .notice + h2 { border-top: 0; padding-top: 0; }
    </style>
  </head>
  <body>
    <main>
      <h1>Datenschutzerklärung</h1>
      <p class="notice">Diese Erklärung beschreibt die Datenverarbeitung in der Helmut App nach dem aktuellen technischen Stand. Helmut befindet sich im Pilotbetrieb. Für den regulären Kundenbetrieb werden die noch offenen rechtlichen Festlegungen zu besonders geschützten politischen Daten und Aufbewahrungsfristen vorab verbindlich abgeschlossen.</p>

      <h2>1. Verantwortlicher</h2>
      <p>Lüey Nohut<br>Eresburgstr. 42, 12103 Berlin<br>Deutschland<br>E-Mail: <a href="mailto:hallo@mithelmut.de">hallo@mithelmut.de</a></p>

      <h2>2. Welche Daten Helmut verarbeitet</h2>
      <ul>
        <li><strong>Kontodaten:</strong> Name, E-Mail-Adresse, Rolle, Passwort ausschließlich als kryptografischer Hash, Login- und Sitzungsdaten.</li>
        <li><strong>Mandatsprofil:</strong> insbesondere Parlamentsebene, Partei und Fraktion, Bundesland oder Region, Wahlkreis, Ausschüsse, Funktionen, Themenfelder, öffentliche Positionen, Zielgruppen sowie fachliche Risiko- und Chancen-Themen.</li>
        <li><strong>Eigene Eingaben:</strong> Tageskontext, Ziel, gewünschte Vorbereitung, Notizen, frei formulierte Themen sowie Kommunikationsaufträge. Solche Texte können an die KI-Verarbeitung übermittelt werden, wenn die jeweilige Funktion KI verwendet.</li>
        <li><strong>Erzeugte Inhalte:</strong> Briefings, Lage-Texte, Radar- und Beobachtungshinweise, Empfehlungen, Aufgaben und Kommunikationsentwürfe.</li>
        <li><strong>Nutzung und Rückmeldungen:</strong> zum Beispiel geöffnet, markiert, ignoriert oder bewertet, soweit die jeweilige Funktion dies erfasst.</li>
        <li><strong>Technische Daten:</strong> Session-Informationen, IP-Adresse, Browser- und Geräteinformationen, Zeitstempel, Sicherheits- und Fehlerprotokolle sowie Push-Endpunkte, wenn Push aktiviert wird.</li>
      </ul>
      <p>Bitte gib in freie Textfelder keine vertraulichen oder privaten personenbezogenen Daten Dritter ein, wenn sie für den konkreten Arbeitszweck nicht erforderlich sind.</p>

      <h2>3. Öffentliche politische Quellen und Daten Dritter</h2>
      <p>Helmut verarbeitet öffentlich zugängliche politische und parlamentarische Informationen aus offiziellen Quellen, Parlaments- und Behördenangeboten sowie veröffentlichten Medienquellen. Dabei können Namen und öffentliche berufliche oder politische Rollen von Amtsträgern und anderen öffentlich handelnden politischen Akteuren vorkommen.</p>
      <p>Helmut ist nicht darauf ausgelegt, private Personenprofile oder private Kontakt-, Adress-, Telefon- oder sonstige nicht öffentlich für den politischen Zweck erforderliche Daten Dritter zu erstellen. Öffentliche Verfügbarkeit allein bedeutet jedoch nicht automatisch, dass jede weitere Verarbeitung rechtlich zulässig ist.</p>

      <h2>4. Zwecke der Verarbeitung</h2>
      <p>Die Daten werden verarbeitet, um Konten und Mandatsprofile bereitzustellen, politische Quellen auszuwerten, Entwicklungen dem jeweiligen Mandat zuzuordnen und zu priorisieren, Briefings und Lage-Texte zu erzeugen, Arbeits- und Kommunikationsvorbereitung zu unterstützen, optionale Benachrichtigungen zuzustellen, Sicherheit zu gewährleisten und die Relevanz der Ergebnisse zu verbessern.</p>

      <h2>5. Rechtsgrundlagen</h2>
      <ul>
        <li><strong>Art. 6 Abs. 1 lit. b DSGVO:</strong> soweit die Verarbeitung zur Bereitstellung des vereinbarten Dienstes oder zur Durchführung vorvertraglicher Maßnahmen erforderlich ist.</li>
        <li><strong>Art. 6 Abs. 1 lit. f DSGVO:</strong> soweit berechtigte Interessen an sicherem Betrieb, Missbrauchsabwehr und einer funktionsfähigen, mandatsbezogenen Bereitstellung überwiegen.</li>
        <li><strong>Art. 6 Abs. 1 lit. a DSGVO:</strong> soweit eine freiwillige Einwilligung verwendet wird, zum Beispiel für optionale Benachrichtigungen, sofern dafür eine Einwilligung erforderlich ist.</li>
      </ul>
      <p><strong>Politische Meinungen und andere besondere Kategorien:</strong> Mandatsprofile, öffentliche politische Aussagen oder politische Analysen können Informationen betreffen, die unter Art. 9 DSGVO fallen. Soweit solche Daten verarbeitet werden, ist zusätzlich eine Voraussetzung nach Art. 9 Abs. 2 DSGVO erforderlich. Die konkrete rechtliche Einordnung für den regulären Kundenbetrieb wird vor dessen Start verbindlich dokumentiert; die technische Pilot- oder Testnutzung ersetzt diese Prüfung nicht.</p>

      <h2>6. Empfänger und technische Dienstleister</h2>
      <ul>
        ${hostingRecipient}
        <li><strong>Supabase</strong> für Datenbank und Datenspeicherung. Das aktuelle Production-Projekt liegt in <code>eu-west-1</code> (Irland).</li>
        ${ai.enabled
          ? `<li><strong>${ai.name}</strong> für KI-Textgenerierung. Aktive Bereitstellung: ${ai.deployment ? `<code>${ai.deployment}</code>` : "konfiguriertes Modell"}; Verarbeitung: ${ai.location}. Für eine KI-Anfrage können die dafür erforderlichen öffentlichen Quelleninhalte, Teile des Mandatsprofils und die konkrete Nutzereingabe übermittelt werden.${ai.name === "Microsoft Azure OpenAI" ? " Microsoft erklärt für über Azure bereitgestellte Modelle, dass Prompts und Antworten nicht zum Training der Basismodelle verwendet werden." : ""}</li>`
          : `<li><strong>KI-Dienst</strong>: derzeit ist in dieser Laufzeit kein KI-Empfänger aktiv. Bei Aktivierung wird diese Seite anhand der Laufzeitkonfiguration aktualisiert.</li>`}
        <li><strong>Browser-Push-Infrastruktur</strong> nur bei aktivierten Push-Benachrichtigungen. Dabei werden der technische Push-Endpunkt und die für die Zustellung erforderlichen Benachrichtigungsdaten an den jeweiligen Browser-Push-Dienst übermittelt.</li>
      </ul>
      <p>Soweit Dienstleister personenbezogene Daten in unserem Auftrag verarbeiten, werden die erforderlichen Vereinbarungen zur Auftragsverarbeitung eingesetzt. Die aktuellen Anbieterinformationen finden sich bei ${dpaLinks}.</p>

      <h2>7. Drittlandübermittlungen</h2>
      <p>Die aktuelle Azure KI-Bereitstellung ${ai.enabled && ai.euDataZone ? "verarbeitet KI-Anfragen in der europäischen Microsoft Azure Datenzone." : "richtet sich nach der jeweils aktiven Anbieter-Konfiguration."} Das Supabase Production-Projekt speichert seine Primärdaten derzeit in Irland. Bei ${hostingLead}, Supabase, Browser-Push-Diensten und deren Unterauftragnehmern können je nach Dienst zusätzliche Verarbeitungen außerhalb des Europäischen Wirtschaftsraums stattfinden. Soweit dafür erforderlich, werden die vertraglich vorgesehenen Übermittlungsmechanismen wie Angemessenheitsbeschlüsse oder EU-Standardvertragsklauseln zugrunde gelegt.</p>

      <h2>8. Speicherdauer und Löschung</h2>
      <p>Konten, Mandatsprofile und nutzerbezogene Arbeitsinhalte werden grundsätzlich so lange gespeichert, wie sie für den Pilot- oder Nutzungszweck benötigt werden oder gesetzliche Pflichten einer Löschung entgegenstehen. Sitzungen und technische Protokolle werden nur so lange vorgehalten, wie dies für Anmeldung, Sicherheit, Fehleranalyse und Nachweiszwecke erforderlich ist.</p>
      <p>Für Quellen-, Analyse- und technische Bestände bestehen technische Löschkonzepte. Die allgemeine automatische Retention ist derzeit jedoch noch nicht scharf geschaltet. Verbindliche Fristen und der automatische Löschbetrieb werden vor regulärem Kundenbetrieb festgelegt und dokumentiert. Eine kontobezogene Export- und Löschfunktion ist technisch vorhanden; gesetzliche Aufbewahrungspflichten und Rechte Dritter bleiben unberührt.</p>

      <h2>9. Cookies und lokaler Browserspeicher</h2>
      <p>Helmut verwendet für angemeldete Nutzer das technisch notwendige Session-Cookie <code>helmut_session</code> (HttpOnly, SameSite=Lax und bei HTTPS Secure). Es dient nicht der Werbung oder dem Marketing-Tracking. Zusätzlich kann technisch notwendiger lokaler Browser- oder Sitzungsspeicher für App-Zustände wie Push-Status oder Installationshinweise verwendet werden.</p>

      <h2>10. Automatisierte Entscheidungen</h2>
      <p>Helmut priorisiert Informationen und erstellt Empfehlungen. Es werden nach aktuellem Produktstand keine ausschließlich automatisierten Entscheidungen über Personen getroffen, die rechtliche Wirkung entfalten oder eine Person in ähnlich erheblicher Weise beeinträchtigen. Die politische oder organisatorische Entscheidung verbleibt beim Nutzer.</p>

      <h2>11. Ihre Rechte</h2>
      <p>Nach den gesetzlichen Voraussetzungen bestehen insbesondere Rechte auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch. Soweit eine Verarbeitung auf Einwilligung beruht, kann diese für die Zukunft widerrufen werden. In der App bestehen technische Wege für Export und Löschung nutzerbezogener Daten.</p>

      <h2>12. Beschwerderecht</h2>
      <p>Sie haben das Recht, sich bei einer Datenschutzaufsichtsbehörde zu beschweren. Für den Verantwortlichen in Berlin ist insbesondere die Berliner Beauftragte für Datenschutz und Informationsfreiheit zuständig: <a href="https://www.datenschutz-berlin.de/">www.datenschutz-berlin.de</a>.</p>

      <h2>13. Kontakt und Stand</h2>
      <p>Datenschutzanfragen: <a href="mailto:hallo@mithelmut.de">hallo@mithelmut.de</a><br>Stand: 6. Oktober 2026</p>
      <p><a href="/impressum">Impressum</a> · <a href="/">Zurück zu Helmut</a></p>
    </main>
  </body>
</html>`);
}

// Splash-Watchdog: EINZIGE Quelle fuer den Boot-Sicherheitsnetz-Code, der
// verhindert, dass der Vollbild-Splash-Overlay (#appSplash) dauerhaft haengen
// bleibt (Ursache: ungeguardeter erster Boot-Await konnte auf Android/Brave
// haengen -> hideStartupSplash() in client.js wurde nie erreicht). Diese
// Konstante wird von indexHtml() (dem TATSAECHLICH ausgelieferten Production-
// Template) eingebettet UND von scripts/splash-boot-test.js referenziert, damit
// index.html (statische Repo-Kopie ohne Server-Templating) niemals unbemerkt
// von der ausgelieferten Logik abweichen kann. Guard-Variable verhindert
// doppelte Timer, falls der Block je zweimal im selben Dokument landen sollte.
const SPLASH_WATCHDOG_SCRIPT = `(function () {
        if (window.__helmutSplashWatchdogInstalled) return;
        window.__helmutSplashWatchdogInstalled = true;
        function forceHideSplash() {
          try {
            document.body.classList.remove("is-loading");
            document.body.classList.add("app-ready", "splash-gone");
            var s = document.getElementById("appSplash");
            if (s) s.style.display = "none";
          } catch (e) {}
        }
        function showReloadCard(message) {
          forceHideSplash();
          var app = document.getElementById("app");
          if (!app) return;
          app.innerHTML =
            '<div style="display:grid;place-items:center;min-height:100dvh;font-family:Hanken Grotesk,system-ui,sans-serif;background:#070b16;padding:32px;text-align:center">' +
            '<div><div style="font:400 40px/1 Spectral,Georgia,serif;letter-spacing:-.01em;margin-bottom:22px;color:#eaeef6">Helmut</div>' +
            '<p style="color:#aeb8c9;max-width:300px;margin:0 auto 22px;font-size:15px;line-height:1.55">' + message + '</p>' +
            '<button type="button" onclick="window.location.reload()" style="appearance:none;border:0;cursor:pointer;padding:14px 22px;border-radius:24px;font:500 16px Hanken Grotesk,system-ui,sans-serif;color:#0a0f1c;background:#e9edf5">Neu laden</button>' +
            '</div></div>';
        }
        window.setTimeout(function () {
          if (!window.__helmutClientLoaded) {
            showReloadCard("Helmut konnte gerade nicht geladen werden.<br>Bitte lade die Seite neu.");
          }
        }, 8000);
        window.setTimeout(function () {
          if (document.body.classList.contains("is-loading")) {
            showReloadCard("Helmut braucht gerade ungewoehnlich lange.<br>Bitte lade die Seite neu.");
          }
        }, 30000);
      })();`;

function indexHtml() {
  return `<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#050914" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="Helmut" />
    <meta name="application-name" content="Helmut" />
    <title>Helmut</title>
    <link rel="icon" href="assets/favicon.ico?v=${ASSET_VERSION}" sizes="any" />
    <link rel="icon" type="image/png" sizes="32x32" href="assets/favicon-32.png?v=${ASSET_VERSION}" />
    <link rel="icon" type="image/png" sizes="16x16" href="assets/favicon-16.png?v=${ASSET_VERSION}" />
    <link rel="icon" href="assets/helmut_logo.svg?v=${ASSET_VERSION}" type="image/svg+xml" />
    <link rel="apple-touch-icon" sizes="180x180" href="assets/helmut_appletouch_180.png?v=${ASSET_VERSION}" />
    <link rel="apple-touch-icon" href="assets/helmut_appicon_192.png?v=${ASSET_VERSION}" />
    <link rel="manifest" href="site.webmanifest?v=${ASSET_VERSION}" />
    <style>
      :root{color-scheme:dark;background:#050914}html,body{width:100%;min-height:100%;margin:0;background:#050914;color:#f5f1e8}body.is-loading{background:radial-gradient(circle at 50% 42%,rgba(127,168,224,.07),transparent 26%),linear-gradient(180deg,#070b15 0%,#050914 72%,#03050b 100%)}.app-splash{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:radial-gradient(circle at 50% 42%,rgba(127,168,224,.07),transparent 26%),linear-gradient(180deg,#070b15 0%,#050914 72%,#03050b 100%)}.splash-mark,.loading-mark{display:grid;place-items:center;color:#fbf7ef;background:transparent}.splash-mark span,.loading-mark span{font:400 52px/1 Spectral,Georgia,"Times New Roman",serif;letter-spacing:-.01em;text-shadow:none}.shell{width:100%;min-height:100dvh}.loading-screen{display:grid;place-items:center;min-height:100dvh;width:100%;background:#050914}
    </style>
    <style>
      :root[data-theme="light"] body.is-loading,:root[data-theme="light"] .app-splash,:root[data-theme="light"] .loading-screen{background:#f7f9fc}
      :root[data-theme="light"] .splash-mark span,:root[data-theme="light"] .loading-mark span{color:#0f1729;text-shadow:none}
    </style>
    <script>(function(){try{var p=localStorage.getItem("helmut:theme")||"system";var t=p==="light"?"light":p==="dark"?"dark":((window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches)?"light":"dark");document.documentElement.setAttribute("data-theme",t);}catch(e){}})();</script>
    <link rel="stylesheet" href="styles.css?v=${ASSET_VERSION}" />
  </head>
  <body class="is-loading">
    <div class="app-splash" id="appSplash" aria-hidden="true">
      <div class="splash-mark"><span class="splash-word">Helmut</span><svg class="splash-pulse" viewBox="0 0 200 40" aria-hidden="true" focusable="false"><path class="splash-pulse-base" d="M0 20H200"/><path class="splash-pulse-trace" d="M0 20H200"/></svg><small class="splash-tag">Was jetzt zählt.</small></div>
    </div>
    <main class="shell" id="app">
      <section class="loading-screen" aria-label="Ihre Morgenlage wird vorbereitet">
        <div class="loading-mark"><span class="splash-word">Helmut</span></div>
      </section>
    </main>

    <div class="orientation-lock" id="orientationLock" role="alert" aria-label="Bitte Smartphone drehen">
      <div class="orientation-lock-card">
        <svg class="orientation-lock-icon" viewBox="0 0 56 56" fill="none" aria-hidden="true" focusable="false">
          <rect x="6" y="20" width="26" height="16" rx="3" stroke="currentColor" stroke-width="2" />
          <path d="M40 20a12 12 0 1 1-3-7.8" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          <path d="M46 10v8h-8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <p class="orientation-lock-text">Bitte drehen Sie Ihr Smartphone ins Hochformat, um Helmut zu verwenden.</p>
      </div>
    </div>

    <div class="toast" id="toast" role="status" aria-live="polite"></div>
    <script src="client.js?v=${ASSET_VERSION}" defer></script>
    <script>${SPLASH_WATCHDOG_SCRIPT}</script>
  </body>
</html>`;
}

function safeReturnPath(url) {
  const path = `${url.pathname || "/"}${url.search || ""}`;
  if (!path.startsWith("/") || path.startsWith("//")) return "/";
  return path.replace(/[<>]/g, "");
}
// handleRequest ist jetzt async. Dieser Wrapper faengt jede Rejection ab, damit
// kein Request haengen bleibt und Fehler intern protokolliert werden.
function requestHandler(request, response) {
  const ausfuehren = () => Promise.resolve()
    .then(() => op03Runtime.withRequest(() => handleRequest(request, response)))
    .catch((error) => {
      console.error("Unhandled request error", error);
      verfolgeSystemfehler({
        scope: "server", message: error && error.message, path: request.url
      });
      if (!response.headersSent) {
        response.writeHead(500, jsonHeaders());
        response.end(JSON.stringify({ error: "Interner Serverfehler." }, null, 2));
      }
    });
  let pathname = "";
  try { pathname = new URL(request.url || "/", "http://localhost").pathname; }
  catch { /* Auch abgelehnte Ziele gehen durch die Schreibzulassung. */ }
  if (["GET", "HEAD"].includes(request.method)
      && (isAppEntryPath(pathname) || isPublicAssetPath(pathname) || pathname === "/api/release/public")) {
    return ausfuehren();
  }
  return releaseWartung.arbeiten(pathname.startsWith("/api/cron/") ? "briefing-http" : "app-http", ausfuehren)
    .catch(error => {
      if (!(error instanceof releaseWartung.Gesperrt)) {
        console.error("Release-Arbeitsmarker nicht abschließbar.");
        if (!response.headersSent && !response.destroyed) {
          response.writeHead(500, jsonHeaders());
          response.end(JSON.stringify({ ok: false, grund: "release-ausgang-unklar" }));
        }
        return;
      }
      if (response.headersSent || response.destroyed) return;
      response.writeHead(503, jsonHeaders({ "Retry-After": "30" }));
      response.end(JSON.stringify({ ok: false, grund: "release-wartung" }));
    });
}

module.exports = requestHandler;
module.exports.leseKundenstartPruefung = leseKundenstartPruefung;
// Test-Hook (nur fuer Offline-Tests; veraendert den HTTP-Pfad nicht): erlaubt den
// direkten, auth-freien Aufruf der internen Datenstatus-Funktion.
module.exports.__buildAdminDataStatus = buildAdminDataStatus;
module.exports.__buildHelmutConfigDiagnose = buildHelmutConfigDiagnose;
module.exports.__buildPipelineRecoveryStatus = buildPipelineRecoveryStatus;
// Test-Hook (nur fuer Offline-Tests, wie __build* oben): der slot-aware Read-Pfad.
module.exports.__buildV3Briefing = buildV3Briefing;
module.exports.__paketKandidateneingang = paketKandidateneingang;
module.exports.__buildTagesradar = buildTagesradar;
// Test-/Nachzug-Hook: die cacheOnly-Lageansicht fuer den automatischen Paketnachzug im
// Hetzner-Quellenfenster (05.12.2026). Liest nur vorhandene gepruefte Texte/Karten, keine KI.
module.exports.__buildLageBriefing = buildLageBriefing;
// Test-Hook (Offline): der oeffentliche Release-Serializer — prueft, dass keine
// Modell-/Vendor-Details an anonyme Aufrufer durchsickern.
module.exports.__publicReleasePayload = publicReleasePayload;
// Test-Hook (Offline): die tatsaechlich ausgelieferte Production-Shell + die
// einzige Splash-Watchdog-Quelle — verhindert unbemerktes Auseinanderdriften
// von index.html und dem Server-Template.
module.exports.__indexHtml = indexHtml;
module.exports.__SPLASH_WATCHDOG_SCRIPT = SPLASH_WATCHDOG_SCRIPT;
// Test-Hook (Offline): die Profil-Normalisierung (Mehrmandantenfaehigkeit Phase 4)
// — prueft, dass die neuen strukturierten Felder (KI-Budget, aktiv, Regierungsrolle,
// Onboarding, Namensvarianten) korrekt uebernommen/validiert werden und Bearbeiten
// nie ungewollt Felder loescht.
module.exports.__normalizeProfile = normalizeProfile;
module.exports.__mergeProfileDefaults = mergeProfileDefaults;
// Test-Hooks (Offline): Betriebs-Metadaten-Leser fuer den Admin. Pruefen die
// EHRLICHE Degradation, wenn die Zeitplankonfiguration (config=null) oder eine Workflow-Datei
// nicht lesbar/nicht gebundelt ist — Rueckgabe null bzw. { verfuegbar:false }.
module.exports.__readCronSchedule = readCronSchedule;
module.exports.__readWorkflowWatchdog = readWorkflowWatchdog;
module.exports.__buildAdminCostsPerUser = buildAdminCostsPerUser;
// Test-Hooks (Offline, Audit-Folgebranch): Monitoring-Zweitkanal + Asset-Version.
module.exports.__sendMonitoringWebhook = sendMonitoringWebhook;
module.exports.__ASSET_VERSION = () => ASSET_VERSION;
// Test-Hook (Offline): der Kopf-Frische-Decorator — prueft, dass der oeffentliche
// Briefing-Status aus der EINEN Frische-Wahrheit (currentHelmutState) stammt und
// ein alter/fehlgeschlagener Lauf nie "Aktuell" ergibt (Konsistenz Kopf ↔ Karte).
module.exports.__decorateBriefingFreshness = decorateBriefingFreshness;
// Frischevertrag: Lesekontext (Beleg + Fenster + Datenstand) fuer die Offline-Abnahme.
module.exports.__ladeFrischeKontext = ladeFrischeKontext;
module.exports.__prepareBriefingResponse = prepareBriefingResponse;
// Test-Hook (Offline, P2-5): die Quellenabdeckungs-Prüfungen an ihrem ECHTEN Aufrufort —
// backendHealth "Quellenbasis" + pilotReadiness "zu wenige Quellen". Sichert, dass ein
// Regress am Aufrufort (Schwelle zurückgedreht ODER wieder der tote Blob gezählt) auffällt,
// nicht nur in der reinen source-coverage-Logik.
module.exports.__backendHealth = backendHealth;
module.exports.__pilotReadiness = pilotReadiness;

if (require.main === module) {
  const server = http.createServer(requestHandler);
  const address = op03Runtime.localConfigured() ? { port, host: "127.0.0.1" } : { port };
  server.listen(address, () => {
    console.log(`Helmut running at http://localhost:${port}`);
  });
}


function quellenstartAusgelagert(response) {
  response.writeHead(503, jsonHeaders({ "Cache-Control": "no-store" }));
  response.end(JSON.stringify({ ok: false, grund: "quellenlauf-auf-hetzner", verarbeitet: false }));
}

function sendJson(response, payload) {
  response.writeHead(200, jsonHeaders());
  response.end(JSON.stringify(payload, null, 2));
}

// Begrenzt eine Promise hart auf maxMs, damit ein haengender Aufruf (Netz, DB) nie den
// gesamten Request blockiert. Die urspruengliche Promise laeuft im Hintergrund weiter
// (Node kennt kein echtes Cancel), aber der Aufrufer bekommt garantiert eine Antwort.
function withTimeout(promise, maxMs, label = "operation") {
  let timer;
  return Promise.race([
    releaseWartung.verfolge(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timeout nach ${maxMs}ms: ${label}`)), maxMs);
    })
  ]).finally(() => clearTimeout(timer));
}

// CSP-Hinweis: script-src/style-src brauchen noch 'unsafe-inline' fuer die wenigen
// bestehenden Inline-<script>/style="..."-Stellen (index.html, ein paar Onclick-Handler
// in client.js). Das zu entfernen (Nonce/Refactor auf addEventListener) ist eine separate,
// groessere Aufraeumarbeit — hier bewusst NICHT angefasst, um kein bestehendes Verhalten
// zu riskieren. Alles andere unten ist bereits so restriktiv wie moeglich, ohne dass
// etwas an der Anwendung sich aendert (keine externen Scripts/Fetches/Fonts vorhanden;
// Artikel-/Publisher-Bilder kommen von echten externen https-Quellen, daher img-src https:).
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'"
].join("; ");

function securityHeaders(extra = {}) {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": CONTENT_SECURITY_POLICY,
    // HSTS für den App-Host. Subdomains und Preload werden nicht gesetzt,
    // da die Subdomain-/Praeload-Topologie einer echten Custom-Domain hier nicht bekannt
    // ist und eine falsche Praeload-Eintragung kaum rueckgaengig zu machen ist.
    "Strict-Transport-Security": "max-age=63072000",
    ...extra
  };
}

function jsonHeaders(extra = {}) {
  return securityHeaders({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extra
  });
}

function htmlHeaders(extra = {}) {
  return securityHeaders({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    ...extra
  });
}

function sendPreviewReadOnly(response) {
  return sendJson(response, {
    ok: true,
    previewMode: true,
    skipped: true,
    message: "Vorschau ist read-only. Es wurden keine Nutzungs-, Update- oder Profildaten verändert."
  });
}

function decorateBriefingFreshness(briefing, frischeKontext = null) {
  if (!briefing || briefing.status === "Demo") return briefing;
  // EINE Wahrheit fuer die Aktualitaet: der Kopf-Status folgt der Frische der
  // TATSAECHLICH angezeigten Daten (briefing.currentHelmutState — echte
  // Datenzeitstempel + Frische-Guard aus buildCurrentHelmutState), NICHT dem
  // generatedAt-Feld. Das wird im V3-Read-Pfad bei JEDEM Request auf now gesetzt,
  // wodurch isBriefingStaleForBerlin nie "stale" meldete und der Kopf faelschlich
  // "Aktuell" zeigte, waehrend die Karte (HSTAND_STATUS_LABEL[currentHelmutState.status])
  // ehrlich "Nicht aktuell" meldete. Fehlt der State (Alt-/Nicht-V3-Pfad) -> bisheriger
  // generatedAt-Guard als Rueckfall (rueckwaertsverträglich).
  const state = briefing.currentHelmutState;
  const hasState = state && typeof state === "object" && typeof state.status === "string";
  const stale = hasState
    ? (state.staleState === true || state.status === "stale" || state.errorState === true || state.status === "error")
    : isBriefingStaleForBerlin(briefing);
  const hasDecisionItems = hasState
    ? state.status !== "empty" && Boolean(state.primaryItem)
    : Number(briefing.items?.filter((item) => item.decision !== "Ignorieren").length || 0) > 0;
  const hasSituationalItems = Number(briefing.situationalBriefing?.length || 0) > 0;
  const versorgungsHinweis = hasState && state.versorgung?.version === 1
    ? state.versorgung.zustand === "offen"
      ? state.versorgung.verarbeitungBeendet === true
        ? "Der Verarbeitungslauf ist beendet. Einzelne Quellen oder Artikel konnten nicht ausgewertet werden. Ein ruhiger Nachrichtentag ist damit nicht belegt."
        : "Die Quellenverarbeitung ist noch nicht abgeschlossen. Ein ruhiger Nachrichtentag ist damit nicht belegt."
      : state.versorgung.zustand === "unbekannt"
        ? "Der Stand der Quellenverarbeitung ist derzeit nicht bestätigt. Ein ruhiger Nachrichtentag ist damit nicht belegt."
        : null
    : null;
  const auswertungsFehler = hasState && (state.errorState === true || state.status === "error" || briefing.reason === "store-error");
  const lueckenHinweis = auswertungsFehler
    ? "Die Auswertung ist derzeit nicht belastbar. Bitte später erneut prüfen."
    : versorgungsHinweis || (hasState && state.emptyState?.kind === "gap"
      ? state.emptyState.detail || "Die Datenbasis ist noch nicht ausreichend ausgewertet. Ein ruhiger Nachrichtentag ist damit nicht belegt."
      : null);
  // "Aktuell" nur bei WIRKLICH frischem Stand — ein leerer/unvollstaendiger State
  // (empty) darf nie "Aktuell" ergeben (sonst Widerspruch zur Karte "Kein aktueller Stand").
  const fresh = hasState ? state.status === "fresh" : (hasDecisionItems || hasSituationalItems);

  // --- FRISCHEVERTRAG (verbindlich, Punkt 1/2/5/7) ---------------------------
  // Ohne BELEGTEN heutigen Lauf gibt es kein "Aktuell" — und keinen Rueckfall auf
  // das gestrige Briefing: der Kopf sagt dann ehrlich "Briefing noch nicht aktuell".
  // Der Vertrag kann nur HERABSTUFEN, nie hochstufen.
  let vertrag = null;
  if (frischeKontext && briefingFrische.vertragAktiv()) {
    vertrag = briefingFrische.briefingFrischevertrag({
      // Bewertungszeitpunkt aus dem Lesekontext (derselbe wie beim Aufbau) —
      // sonst koennten Aufbau und Urteil an einem Tageswechsel auseinanderlaufen.
      jetzt: frischeKontext.jetzt || new Date(),
      lauf: briefing.paketStatus?.zustand === "teilweise" && briefing.paketStatus.vollstaendig === false
        && frischeKontext.lauf?.status === briefingLauf.STATUS_ERFOLG
        ? { ...frischeKontext.lauf, status: briefingLauf.STATUS_INCOMPLETE } : frischeKontext.lauf,
      datenstandIso: frischeKontext.datenstand,
      quellen: frischeKontext.lauf ? frischeKontext.lauf.quellen : null,
      // Ein ruhiger Tag ist kein alter Datenstand. Es zählt nur das quittierte, vollständige Paket von heute ohne offene Quelle.
      quellenBestaetigt: briefing.paketStatus?.vollstaendig === true && briefing.paketStatus.quittungGebunden === true
        && briefing.paketStatus.tag === frischeKontext.berlinTag
        && require("./lib/helmut/morgen-abdeckung").vollversorgungBestaetigt(state?.versorgung),
      // Weitere Prioritäten liegen getrennt vom Hauptvorgang. Beide gehören
      // zur sichtbaren Meldungsmenge; sonst wird eine Einzelmeldung zur Ruhe.
      items: state?.emptyState?.kind === "information"
        ? (briefing.items || []).filter(item => item.aktuellerInformationsbeleg).map(item => ({
          ...item, meldungAt: item.primarySource?.publishedAt || item.informationsQuelltag
        }))
        : hasState ? [state.primaryItem, ...(Array.isArray(state.items) ? state.items : [])].filter(Boolean) : [],
      fenster: frischeKontext.fenster
    });
    // Frische globale Daten belegen keine abgeschlossene Mandatsversorgung.
    // Die Frische bleibt erhalten; Versorgungsreste und Datenfehler sind keine Ruhe.
    if (vertrag.ruhelage && (lueckenHinweis || state?.emptyState?.kind === "information")) {
      vertrag = { ...vertrag, ruhelage: false, hinweis: lueckenHinweis };
    }
    if (frischeKontext.speicherFehler) vertrag.speicherFehler = frischeKontext.speicherFehler;
  }
  const vertragBlockiert = Boolean(vertrag && vertrag.aktuell === false);
  const unvollstaendigesPaket = briefing.paketStatus?.zustand === "teilweise"
    && briefing.paketStatus.vollstaendig === false;
  const gebundenerTeilstand = unvollstaendigesPaket && briefing.paketStatus.quittungGebunden === true;
  // Ein heutiger Morgenlauf kann eine bestaetigte Vorgaengerversion betreffen.
  // Der Tagespaketleser hat die CAS-Kette und die aktuellen Absatzbelege
  // geprueft. Das neue Paket bleibt ohne eigenen Gesamtabschluss unaktuell.
  // Fehlt die Tagesquittung ganz, ist der gepruefte Teilstand ebenso zulaessig —
  // aber ausdruecklich als ungebunden gekennzeichnet.
  const teil = briefing.vorlaeufigerBriefingstand, paket = briefing.paketStatus;
  const gepruefterTeilstand = Boolean(teil?.version === 1 && teil.zustand === "vorlaeufig"
    && (teil.quittungGebunden === true || teil.quittungGebunden === false)
    && teil.quellenversorgung === "offen" && ["offen", "kein-handlungsbedarf"].includes(teil.tagesprioritaet)
    && Array.isArray(teil.absaetze) && teil.absaetze.length
    && paket?.zustand === "teilweise" && paket.vollstaendig === false
    && paket.quittungGebunden === teil.quittungGebunden
    && paket.tag === teil.tag && briefing.gespeicherterNachweis?.erzeugtAm === teil.paketErzeugtAm
    && state?.status === "empty" && ["gap", "information"].includes(state.emptyState?.kind) && !state.errorState && !state.staleState
    && !state.primaryItem && !state.primaryVorgangId && !state.items?.length
    && frischeKontext?.speicherFehler === "tagespaket-quittung-fehlt");
  const teilstandText = teil?.quittungGebunden === true
    ? "Der heutige Morgenlauf ist belegt; für das neuere Tagespaket fehlt noch die passende Abschlussquittung."
    : "Für den heutigen Morgenlauf ist noch keine Quittung belegt; die geprüften Einordnungen aus dem gespeicherten Tagespaket stehen vorläufig ohne Abschluss.";
  if (gepruefterTeilstand && vertragBlockiert) vertrag = { ...vertrag, grund: "ausgabe-nicht-gebunden",
    grundText: teilstandText, hinweis: teilstandText };

  let status = "Keine neue Entscheidung";
  if (unvollstaendigesPaket && lueckenHinweis) status = "Quellenlage offen";
  else if (vertragBlockiert || unvollstaendigesPaket) status = briefingFrische.LABEL_NICHT_AKTUELL;
  else if (stale) status = "Veraltet";
  else if (fresh) status = "Aktuell";
  else if (lueckenHinweis) status = "Quellenlage offen";

  // Der Vertrag wirkt bis in den State hinein, damit Kopf, Karte und Client
  // NICHT auseinanderlaufen koennen (Punkt 7: eine Aussage in API und Oberflaeche).
  const stateOut = hasState
    ? {
      ...state,
      ...(vertragBlockiert && state.status !== "error" && !gepruefterTeilstand && !gebundenerTeilstand ? { status: "stale", staleState: true } : {}),
      ...(vertrag ? { frischeVertrag: vertrag } : {})
    }
    : state;

  return {
    ...briefing,
    ...(hasState ? { currentHelmutState: stateOut } : {}),
    status,
    freshness: {
      status,
      isStale: vertragBlockiert ? true : stale,
      generatedAt: briefing.generatedAt || briefing.date || null,
      berlinDate: berlinDateKey(new Date()),
      // Der maschinenlesbare Vertrag (null, wenn der Not-Aus gezogen ist oder kein
      // Mandatskontext vorliegt) — API, Cache und Oberflaeche lesen dieselbe Quelle.
      vertrag,
      reason: vertragBlockiert
        ? vertrag.grundText
        : auswertungsFehler
          ? lueckenHinweis
          : stale
            ? "Das Briefing stammt nicht aus dem aktuellen Berliner Tag oder ist älter als 18 Stunden."
            : hasDecisionItems
              ? hasState ? "Das Briefing enthält einen belegten Handlungs- oder Vorbereitungsanlass."
                : "Das Briefing enthält aktuelle politische Entscheidungen."
              : lueckenHinweis
                ? lueckenHinweis
                : hasSituationalItems
                  ? "Die Quellen wurden geprüft; es gibt beobachtbare Entwicklungen, aber keinen akuten Handlungsdruck."
                  : "Die Quellen wurden geprüft; es gibt aktuell keine belastbare neue Entscheidung."
    }
  };
}

function operationalStatus(crawl, briefing, storage, lageCheck = null, completeKoAt = null) {
  const crawlHealthy = isFullCrawlHealthy(crawl);
  const lageHealthy = isLageCheckFresh(lageCheck);
  // P1-5: Briefing "gesund" = verfügbar UND das jüngste verstandene Thema ist nicht
  // veraltet (echtes Signal statt generatedAt=now). Fällt nur bei echtem Stau (>36h).
  const briefingHealthy = Boolean(briefing && briefing.available) && !isOutputStale(completeKoAt);
  if (storage.backend !== "supabase") return "Achtung";
  if ((crawlHealthy || lageHealthy) && briefingHealthy) return "Bereit";
  if (crawl || lageCheck || briefing) return "Prüfen";
  return "Nicht eingerichtet";
}

function isFullCrawlHealthy(crawl) {
  const crawlAge = crawl?.createdAt ? Date.now() - new Date(crawl.createdAt).getTime() : Infinity;
  const checkedSources = Number(crawl?.checkedSources || 0);
  const failedSources = Number(crawl?.failedSources || 0);
  const successfulSources = Number(crawl?.successfulSources || 0);
  const crawlFailureRatio = checkedSources ? failedSources / checkedSources : 1;
  return Boolean(crawl) && crawlAge < maxFullCrawlAgeMs && checkedSources >= minCheckedSources && successfulSources >= minSuccessfulSources && crawlFailureRatio <= maxCrawlFailureRatio;
}

function isLageCheckFresh(lageCheck) {
  const checkedAt = lageCheck?.checkedAt || lageCheck?.createdAt;
  const age = checkedAt ? Date.now() - new Date(checkedAt).getTime() : Infinity;
  const checkedSources = Number(lageCheck?.checkedSources || 0);
  const failedSources = Number(lageCheck?.failedSources || 0);
  const failRatio = checkedSources ? failedSources / checkedSources : 1;
  return Boolean(lageCheck) && age < maxLageCheckAgeMs && checkedSources >= minLageCheckSources && failRatio <= maxCrawlFailureRatio;
}

function latestLageFreshnessDetail(crawl, lageCheck) {
  const parts = [];
  if (crawl?.createdAt) parts.push(`Vollcrawl: ${crawl.createdAt}`);
  if (lageCheck?.checkedAt || lageCheck?.createdAt) parts.push(`Lage-Check: ${lageCheck.checkedAt || lageCheck.createdAt}`);
  return parts.length ? parts.join(" · ") : "Noch keine Lageprüfung gespeichert.";
}

// V3-Datenmotor-Qualität: ersetzt die V2-referentEngine-Signale in Ops/Health/
// Release-Check. Bewertet den V3-Briefing-Zustand deterministisch aus available +
// decisionMetrics + Quellenlinks — ohne V2, ohne KI.
function v3BriefingQuality(briefing, evidenceQuality) {
  const available = Boolean(briefing && briefing.available);
  const dm = (briefing && briefing.decisionMetrics) || {};
  const total = Number(dm.total || 0);
  const react = Number(dm.react || 0);
  const situational = Array.isArray(briefing && briefing.situationalBriefing) ? briefing.situationalBriefing.length : 0;
  // Ruhelage: verstandene Vorgänge vorhanden, aber keine akute Reaktion nötig.
  const calmState = available && react === 0 && (total > 0 || situational > 0);
  const linksOk = Number(evidenceQuality?.missingLinks || 0) === 0 && Number(evidenceQuality?.publisherFallbacks || 0) === 0;
  let score = 0;
  if (available || calmState) score += 60;
  if (total > 0 || situational > 0) score += 20;
  if (linksOk) score += 20;
  score = Math.min(100, score);
  return {
    engine: "v3",
    status: score >= 90 ? "Pitchbereit" : score >= 70 ? "Prüfen" : "Aufbau",
    score,
    ready: score >= 90 || calmState,
    calmState,
    understoodVorgaenge: total,
    reactCount: react
  };
}

function backendHealth(crawl, briefing, debugReport, storage, storeSummary, evidenceQuality, motorQuality = null, learning = null, lageCheck = null, completeKoAt = null) {
  const checks = [];
  addBackendCheck(checks, "Persistenter Speicher", storage.backend === "supabase", storage.backend === "supabase" ? "Supabase ist aktiv." : "Helmut speichert noch lokal.");
  // P2-5: aktive Quellenbasis = relationale Quellenwahrheit (crawl.checkedSources), NICHT
  // der eingefrorene store.sources-Blob. Nach dem Cutover ist der Blob nur noch Fallback-
  // Katalog und wächst/schrumpft nicht mit Paketen/Wegen — er als Basiszahl wäre irreführend.
  const backendSourceMode = sourceMode();
  const activeSourceBase = effectiveActiveSourceCount({
    storeSourcesActive: storeSummary.sources?.active,
    crawlCheckedSources: crawl?.checkedSources,
    mode: backendSourceMode
  });
  // Ehrliches Label je Quelle der Zahl: im Cutover-Modus zählt der aktive Crawl
  // (crawl.checkedSources) — normalerweise der relationale Plan, bei Plan-Ladefehler aber
  // der Alt-Katalog-Fallback (scheduler.getSourcesForProfile). backendHealth kann die beiden
  // nicht unterscheiden, DARF also nicht "relationaler Plan" behaupten; "geprüfter Crawl" ist
  // die belegbare Wahrheit. Ohne Cutover zählt der alte Katalog-Blob ("Katalog-Basis").
  const sourceBaseLabel = backendSourceMode === "on" && Number(crawl?.checkedSources || 0) > 0 ? "geprüfter Crawl" : "Katalog-Basis";
  addBackendCheck(checks, "Quellenbasis", activeSourceBase >= minConfiguredSources, `${activeSourceBase} aktive Quellen (${sourceBaseLabel}).`);
  addBackendCheck(checks, "Raw Items", Number(storeSummary.rawItems?.total || 0) > 0, `${storeSummary.rawItems?.total || 0} Artikel gespeichert, ${storeSummary.rawItems?.last24h || 0} in den letzten 24 Stunden.`);

  const checkedSources = Number(crawl?.checkedSources || 0);
  const failedSources = Number(crawl?.failedSources || 0);
  const crawlFailureRatio = checkedSources ? failedSources / checkedSources : 1;
  addBackendCheck(checks, "Lage-Frische", isFullCrawlHealthy(crawl) || isLageCheckFresh(lageCheck), latestLageFreshnessDetail(crawl, lageCheck));
  addBackendCheck(checks, "Crawl-Qualität", checkedSources >= minCheckedSources && crawlFailureRatio <= maxCrawlFailureRatio, `${checkedSources} Quellen geprüft, ${failedSources} Fehler.`);

  const recommendationCount = Number(briefing?.personalizedRecommendations?.length || 0);
  const itemCount = Number(briefing?.items?.length || 0);
  const situationalCount = Number(briefing?.situationalBriefing?.length || 0);
  const calmState = Boolean(motorQuality?.calmState || situationalCount > 0);
  const hasDecisionValue = recommendationCount > 0 && itemCount > 0;
  // P1-5: Frische am jüngsten VERSTANDENEN Knowledge-Object messen, nicht an der
  // build-zeit-blinden `generatedAt` (die immer "jetzt" war → false-green).
  addBackendCheck(checks, "Briefing-Frische", Boolean(briefing?.available) && !isOutputStale(completeKoAt), completeKoAt ? `Jüngstes verstandenes Thema: ${completeKoAt}.` : "Noch kein verstandenes Thema gespeichert.");
  addBackendCheck(checks, "Demo-Freiheit", Boolean(briefing) && briefing.status !== "Demo", briefing?.status ? `Status: ${briefing.status}.` : "Kein Briefingstatus vorhanden.");
  addBackendCheck(checks, "Entscheidungswert", hasDecisionValue || calmState, hasDecisionValue ? `${recommendationCount} persönliche Empfehlungen, ${itemCount} sichtbare Entscheidungen.` : `${situationalCount} Beobachtungspunkte, keine neue Reaktion nötig.`);
  addBackendCheck(checks, "Quellenlinks", Number(evidenceQuality?.missingLinks || 0) === 0 && Number(evidenceQuality?.publisherFallbacks || 0) === 0, `${evidenceQuality?.directLinks || 0}/${evidenceQuality?.total || 0} Belege mit Direktlink.`);
  addBackendCheck(checks, "Datenmotor V3", Number(motorQuality?.score || 0) >= 70 || Boolean(motorQuality?.ready) || calmState, motorQuality ? `${motorQuality.status}: ${motorQuality.score}% (${motorQuality.understoodVorgaenge || 0} Vorgänge bewertet).` : "Stabile Lage ohne neue Handlungspflicht.");
  addBackendCheck(checks, "Lernmodus", Number(learning?.eventCount || 0) >= 1, learning?.eventCount ? `${learning.eventCount} Nutzungssignale gespeichert, Vertrauen ${learning.confidence}.` : "Noch keine Nutzungssignale gespeichert.");
  // P1-4: "Pipeline durchgelaufen" am LEBENDEN Crawl-Zeitstempel messen, nicht am
  // toten `pipelineDebugReports`-Marker (savePipelineDebugReport hat null Aufrufer →
  // alter Report hatte counts → falsch-grün). crawlRuns[0].createdAt lebt.
  const crawlPipelineAge = crawl?.createdAt ? Date.now() - new Date(crawl.createdAt).getTime() : Infinity;
  addBackendCheck(checks, "Pipeline-Debug", Boolean(crawl) && crawlPipelineAge < 2 * maxFullCrawlAgeMs, crawl?.createdAt ? `Letzter Pipeline-Lauf (Crawl): ${crawl.createdAt}.` : "Noch kein Pipeline-Lauf.");

  const passed = checks.filter((check) => check.ok).length;
  const total = checks.length || 1;
  const score = Math.round((passed / total) * 100);
  const failed = checks.filter((check) => !check.ok);
  return {
    status: score >= 90 ? "Gesund" : score >= 70 ? "Prüfen" : "Kritisch",
    score,
    passed,
    total,
    checks,
    nextActions: failed.slice(0, 3).map((check) => backendActionFor(check.id)),
    checkedAt: new Date().toISOString()
  };
}

function tenantStatus(politicianId) {
  const mode = process.env.HELMUT_TENANT_MODE || "pilot";
  const pilotGate = isPilotAccessConfigured();
  return {
    mode,
    activePoliticianId: politicianId,
    accessControl: pilotGate ? "pilot-gate" : "open",
    isolation: mode === "pilot" ? "single-pilot-profile" : "profile-scoped",
    multiTenantReady: mode !== "pilot" && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    nextStep: mode === "pilot"
      ? "Vor zahlenden Mandanten echte Auth, user_id Mapping und Supabase RLS aktivieren."
      : "Mandanten in Supabase pro user_id trennen und RLS erzwingen."
  };
}

function addBackendCheck(checks, label, ok, detail) {
  checks.push({
    id: label.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, "-").replace(/^-|-$/g, ""),
    label,
    ok: Boolean(ok),
    detail
  });
}

function backendActionFor(checkId) {
  const actions = {
    "persistenter-speicher": "Supabase-Environment-Variablen prüfen und Storage-Modus auf supabase setzen.",
    "quellenbasis": "Quellenliste erweitern oder deaktivierte Quellen prüfen.",
    "raw-items": "Manuellen Crawl starten und prüfen, ob Artikel gespeichert werden.",
    "lage-frische": "Lage-Check und letzte Laufquittungen prüfen.",
    "crawl-frische": "Quellenworker und letzte Laufquittungen prüfen.",
    "crawl-qualität": "Fehlgeschlagene Quellen im Pipeline-Debug ansehen.",
    "briefing-frische": "Morgenbriefing manuell starten oder Cron prüfen.",
    "demo-freiheit": "Live-Pipeline ausführen und Demo-Fallback ausblenden.",
    "entscheidungswert": "Relevanzfilter und aktuelle Quellenlage prüfen.",
    "quellenlinks": "URL-Resolver und Source Evidence prüfen.",
    "referentenmodus": "Briefing neu erzeugen und Empfehlungen auf direkte Ansprache, Handlung, Konsequenz und Quellenlink prüfen.",
    "lernmodus": "Der Nutzer sollte im Pilot Themen öffnen, markieren, ausblenden oder Kommunikation kopieren, damit Helmut Präferenzen lernt.",
    "pipeline-debug": "Pipeline einmal vollständig ausführen, damit ein Debug-Bericht gespeichert wird."
  };
  return actions[checkId] || "Backend-Check prüfen.";
}

function pilotReadiness(crawl, briefing, storage, evidenceQuality = null, lageCheck = null, completeKoAt = null) {
  const issues = [];
  const warnings = [];
  const checkedSources = Number(crawl?.checkedSources || 0);
  const failedSources = Number(crawl?.failedSources || 0);
  const successfulSources = Number(crawl?.successfulSources || 0);
  const recommendationCount = Array.isArray(briefing?.personalizedRecommendations) ? briefing.personalizedRecommendations.length : 0;
  const situationalCount = Array.isArray(briefing?.situationalBriefing) ? briefing.situationalBriefing.length : 0;
  // V3: Qualität kommt deterministisch aus dem V3-Datenmotor (kein V2-quality-Blob).
  const quality = briefing ? v3BriefingQuality(briefing, evidenceQuality) : null;
  const qualityScore = Number(quality?.score || 0);
  const calmState = Boolean(quality?.calmState || situationalCount > 0);

  if (storage.backend !== "supabase") issues.push("Supabase ist nicht aktiv.");
  if (!isAiEnabled()) warnings.push("OpenAI ist nicht aktiv. Helmut läuft dann weniger persönlich.");
  if (!crawl) {
    issues.push("Es gibt noch keinen Quellenlauf.");
  } else {
    if (!isFullCrawlHealthy(crawl) && !isLageCheckFresh(lageCheck)) issues.push("Es gibt keine frische Lageprüfung im Tagesverlauf.");
    if (checkedSources < minCheckedSources) issues.push("Es werden zu wenige Quellen geprüft.");
    if (checkedSources && failedSources / checkedSources > maxCrawlFailureRatio) issues.push("Mehr als 10 Prozent der Quellen sind fehlgeschlagen.");
    if (successfulSources < minSuccessfulSources) warnings.push("Die erfolgreiche Quellenbasis ist noch dünn.");
  }
  if (!briefing) {
    issues.push("Es gibt noch kein Briefing.");
  } else {
    // P1-5: echter Stau statt build-zeit-blinder generatedAt (>36h ohne neues
    // verstandenes Thema trotz Crawl). Ruhige Tage bleiben grün.
    if (isOutputStale(completeKoAt)) issues.push("Das letzte Briefing ist veraltet.");
    if (recommendationCount < 1 && !calmState) issues.push("Das Briefing enthält keine persönliche Empfehlung.");
    if (!quality) warnings.push("Die Briefingqualität wurde noch nicht geprüft.");
    if (quality && qualityScore < 90 && !calmState) issues.push("Die Briefingqualität ist noch nicht pitchbereit.");
  }
  if (!process.env.CRON_SECRET) warnings.push("CRON_SECRET ist nicht gesetzt: Cron-Routen sind aus Sicherheitsgründen deaktiviert (503). Bitte CRON_SECRET in der Hetzner-Betriebsumgebung setzen, damit crawl/pipeline/briefing/health laufen.");
  if (evidenceQuality?.missingLinks > 0) issues.push("Mindestens ein sichtbarer Beleg hat keinen präzisen Artikellink.");
  if (evidenceQuality?.publisherFallbacks > 0) issues.push("Mindestens ein sichtbarer Beleg hat nur eine Publisher-Startseite statt eines Artikellinks.");

  const ready = issues.length === 0;
  return {
    status: ready ? "Pilotbereit" : "Nicht pilotbereit",
    ready,
    score: readinessScore(issues, warnings),
    issues,
    warnings,
    checkedAt: new Date().toISOString()
  };
}

function releaseCheck({ crawl, briefing, storage, storeSummary, evidenceQuality, backend, readiness, learning, radarArchive, lageCheck, completeKoAt = null }) {
  const checks = [];
  // P2-5: Lage-Frische misst die CRAWL-Breite (geprüfte Quellen), nicht den eingefrorenen
  // store.sources-Blob. Kein Blob-Fallback mehr: ohne Crawl ist die Breite 0 (fällt ehrlich
  // durch), statt einen alten Katalog-Zählwert als Frische auszugeben.
  const sourceCount = Number(crawl?.checkedSources || 0);
  const failedSources = Number(crawl?.failedSources || 0);
  const failRatio = sourceCount ? failedSources / sourceCount : 1;
  const visibleDecisionCount = Number((briefing?.items || []).filter((item) => item.decision !== "Ignorieren").length);
  const recommendationCount = Number(briefing?.personalizedRecommendations?.length || 0);
  const situationalCount = Number((briefing?.situationalBriefing || []).length);
  const hasDecisionOrCompetentCalm = visibleDecisionCount > 0 && recommendationCount > 0 || situationalCount > 0;
  const liveFlow = releaseLiveFlow({ crawl, briefing, evidenceQuality, storage, radarArchive });
  const lageFresh = isFullCrawlHealthy(crawl) || isLageCheckFresh(lageCheck);

  addReleaseCheck(checks, "Lage-Frische", Boolean(crawl) && lageFresh && sourceCount >= minCheckedSources && failRatio <= maxCrawlFailureRatio, crawl ? `${sourceCount} Quellen geprüft, ${failedSources} Fehler. ${latestLageFreshnessDetail(crawl, lageCheck)}.` : "Noch kein Crawl.");
  addReleaseCheck(checks, "Supabase", storage?.backend === "supabase", storage?.backend === "supabase" ? "Persistenter Speicher aktiv." : "Speicher ist lokal.");
  addReleaseCheck(checks, "OpenAI", isAiEnabled(), isAiEnabled() ? `Modell ${activeModelName()} aktiv.` : "OpenAI ist nicht aktiv.");
  // P1-5: Briefing-Frische am jüngsten verstandenen Thema (real), nicht generatedAt.
  addReleaseCheck(checks, "Briefing", Boolean(briefing) && !isOutputStale(completeKoAt) && hasDecisionOrCompetentCalm && briefing.status !== "Demo", briefing ? `${visibleDecisionCount} Entscheidungen, ${recommendationCount} Empfehlungen, ${situationalCount} Beobachtungspunkte.` : "Kein Briefing.");
  addReleaseCheck(checks, "Quellenlinks", Number(evidenceQuality?.missingLinks || 0) === 0 && Number(evidenceQuality?.publisherFallbacks || 0) === 0, `${evidenceQuality?.directLinks || 0}/${evidenceQuality?.total || 0} sichtbare Belege mit Direktlink.`);
  addReleaseCheck(checks, "Radar", Array.isArray(briefing?.personMentions) && Array.isArray(radarArchive?.articles), `${briefing?.personMentions?.length || 0} neue Personenartikel, ${radarArchive?.total || 0} Archivartikel.`);
  const releaseMotor = v3BriefingQuality(briefing, evidenceQuality);
  addReleaseCheck(checks, "Datenmotor V3", releaseMotor.score >= 70 || releaseMotor.calmState || Number(backend?.score || 0) >= 90, `${releaseMotor.status}: ${releaseMotor.score}% (${releaseMotor.understoodVorgaenge} Vorgänge bewertet).`);
  addReleaseCheck(checks, "Live-Flow", liveFlow.ready, liveFlow.summary);

  const passed = checks.filter((check) => check.ok).length;
  const total = checks.length || 1;
  const score = Math.round((passed / total) * 100);
  const blockers = checks.filter((check) => !check.ok).map((check) => `${check.label}: ${check.detail}`);
  return {
    status: blockers.length ? "Nicht pitchbereit" : "Pitchbereit",
    ready: blockers.length === 0,
    score,
    passed,
    total,
    checks,
    blockers,
    warnings: readiness?.warnings || [],
    liveFlow,
    learning: {
      status: learning?.status || "Bereit",
      eventCount: learning?.eventCount || 0
    },
    checkedAt: new Date().toISOString()
  };
}

function releaseLiveFlow({ crawl, briefing, evidenceQuality, storage, radarArchive }) {
  const visibleDecisions = (briefing?.items || []).filter((item) => item.decision !== "Ignorieren");
  const tasks = (briefing?.tasks || []).filter((task) => task.status !== "done");
  const hasOfficeHandoff = visibleDecisions.length === 0 || tasks.some((task) => sourceEvidenceQuality({ items: [], personalizedRecommendations: [], personMentions: [], tasks: [task] }).directLinks > 0);
  const steps = [
    {
      id: "crawl",
      label: "Crawl starten",
      ok: Boolean(crawl) && Number(crawl.checkedSources || 0) >= minCheckedSources,
      detail: crawl ? `${crawl.checkedSources || 0} Quellen.` : "Kein Crawl."
    },
    {
      id: "briefing",
      label: "Briefing erzeugen",
      ok: Boolean(briefing) && briefing.status !== "Demo" && (visibleDecisions.length > 0 || Number(briefing?.situationalBriefing?.length || 0) > 0),
      detail: briefing ? `${visibleDecisions.length} Entscheidungen, ${briefing.situationalBriefing?.length || 0} Beobachtungen.` : "Kein Briefing."
    },
    {
      id: "radar",
      label: "Radar prüfen",
      ok: Array.isArray(briefing?.personMentions) && Array.isArray(radarArchive?.articles),
      detail: `${briefing?.personMentions?.length || 0} neue Personenartikel, ${radarArchive?.total || 0} Archivartikel.`
    },
    {
      id: "sources",
      label: "Quellen öffnen",
      ok: Number(evidenceQuality?.missingLinks || 0) === 0 && Number(evidenceQuality?.publisherFallbacks || 0) === 0 && Number(evidenceQuality?.directLinks || 0) > 0,
      detail: `${evidenceQuality?.directLinks || 0} präzise Direktlinks.`
    },
    {
      id: "office",
      label: "Büro-Übergabe",
      ok: hasOfficeHandoff,
      detail: visibleDecisions.length === 0 ? "Nicht nötig, weil keine Entscheidung anliegt." : "Übergabe mit Quellenbasis möglich."
    },
    {
      id: "communication",
      label: "Statement generieren",
      ok: isAiEnabled() && (visibleDecisions.length > 0 || Number(briefing?.situationalBriefing?.length || 0) > 0),
      detail: isAiEnabled() ? "OpenAI aktiv." : "OpenAI nicht aktiv."
    },
    {
      id: "storage",
      label: "Daten persistent",
      ok: storage?.backend === "supabase",
      detail: storage?.backend === "supabase" ? "Supabase aktiv." : "Lokaler Speicher."
    }
  ];
  const failed = steps.filter((step) => !step.ok);
  return {
    ready: failed.length === 0,
    summary: failed.length ? `${steps.length - failed.length}/${steps.length} Live-Schritte grün.` : "Crawl, Briefing, Radar, Quellen, Büro, Kommunikation und Speicher grün.",
    steps
  };
}

function addReleaseCheck(checks, label, ok, detail) {
  checks.push({
    label,
    ok: Boolean(ok),
    detail
  });
}

function readinessScore(issues, warnings) {
  return Math.max(0, Math.min(100, 100 - issues.length * 25 - warnings.length * 8));
}

async function computeReleaseCheck(politicianId) {
  politicianId = tenantContext.requireTenantId(politicianId, "computeReleaseCheck");
  const profile = await activeProfile(politicianId);
  const latestCrawl = await getLatestCrawlRun();
  const latestLageCheck = await getLatestLageCheck(politicianId);
  // V3: Release-Check bewertet das frisch erzeugte V3-Briefing (kein V2-Blob).
  const v3Briefing = await buildV3Briefing(profile, politicianId);
  const latestDebug = await getLatestPipelineDebugReport(politicianId);
  const latestCompleteKoAt = await getLatestCompleteKnowledgeObjectAt();
  const storage = getStorageStatus();
  const storeSummary = await getStoreSummary(politicianId);
  const evidenceQuality = sourceEvidenceQuality(v3Briefing);
  const radarArchive = await getRadarArchive(profile, 92);
  const learning = buildLearningProfile(await getInteractions(politicianId));
  const motorQuality = v3BriefingQuality(v3Briefing, evidenceQuality);
  const backend = backendHealth(latestCrawl, v3Briefing, latestDebug, storage, storeSummary, evidenceQuality, motorQuality, learning, latestLageCheck, latestCompleteKoAt);
  const readiness = pilotReadiness(latestCrawl, v3Briefing, storage, evidenceQuality, latestLageCheck, latestCompleteKoAt);
  return releaseCheck({
    crawl: latestCrawl,
    lageCheck: latestLageCheck,
    briefing: v3Briefing,
    completeKoAt: latestCompleteKoAt,
    storage,
    storeSummary,
    evidenceQuality,
    backend,
    readiness,
    learning,
    radarArchive
  });
}

function publicReleasePayload(release) {
  return {
    status: release.status,
    ready: release.ready,
    score: release.score,
    checkedAt: release.checkedAt,
    checks: (release.checks || []).map((check) => ({
      label: check.label,
      ok: check.ok,
      // SICHERHEIT: /api/release/public ist bewusst unauthentifiziert (externes
      // Monitoring/Smoke). Der OpenAI-Check-Detailtext enthaelt im aktiven Zustand
      // den konkreten Modellnamen ("Modell <model> aktiv.") — der darf oeffentlich
      // NICHT sichtbar sein (Modell-/Vendor-Preisgabe an anonyme Aufrufer). Public
      // erhaelt nur den neutralen Aktiv-Status; alle anderen Checks bleiben unveraendert.
      detail: check.label === "OpenAI" ? (check.ok ? "aktiv." : "nicht aktiv.") : check.detail
    })),
    liveFlow: {
      ready: release.liveFlow?.ready || false,
      summary: release.liveFlow?.summary || "",
      steps: (release.liveFlow?.steps || []).map((step) => ({
        label: step.label,
        ok: step.ok,
        detail: step.detail
      }))
    },
    blockers: release.blockers || [],
    warnings: release.warnings || []
  };
}

// Operativer Morgen-Health-Report (fuer WhatsApp). Bewusst pragmatisch: prueft echte
// Betriebssignale (Crawl/Briefing frisch, Speicher aktiv, Fehler-Spike) statt des
// strengen Pitch-Gates, plus Engagement aus dem Nutzungs-Tracking.
// ── HEALTH-REPORT-WEICHE (Teil B, 2026-08-24) ────────────────────────────────
// Bei AKTIVEM Warteschlangenmotor (HELMUT_SCALABLE_PIPELINE, dieselbe Flaggrenze
// wie der Motor selbst) kommt der Betriebsstatus aus den ECHTEN Quittungen des
// Motors: `process_runs`-Slot-Quittungen, `betriebsstatus` (Queue/Leases/
// Wartezeitvertrag) und Verstehens-CAS. Der Blob `crawlRuns` wird vom Motor nicht
// mehr gefüttert — sein jüngster Eintrag ist seit der Aktivierung ein
// struktureller Projektionslauf mit 0 Quellen und erzeugte das falsche
// „Teilweise gestört" (Befund Teil A). Bei NACHWEISLICH inaktivem Motor (Flag
// aus) bleibt der Altpfad funktional unverändert; bei unklarer Datenlage im
// Motorpfad wird NIE still auf alte Blob-Daten zurückgefallen, sondern
// „Status nicht bestimmbar" gemeldet.
async function buildHealthReport(politicianId, kontext = {}) {
  if (scalablePipeline.skalierbarerPfadAktiv(process.env)) {
    return buildMotorHealthReport(politicianId, kontext);
  }
  return buildLegacyHealthReport(politicianId);
}

// Mandantenneutrale Signale des Motorberichts — GENAU EINMAL je Lauf. Keine dieser
// Abfragen nimmt eine Mandantenkennung entgegen; sie je Mandat zu wiederholen wäre
// derselbe Wert, N-mal bezahlt (Abnahme 26.08.). Jeder Lesefehler bleibt als benannte
// Messlücke erhalten und wird NIE zu einem stillen Standardwert.
// ── DRAIN-SIGNALE (Blocker 3, 500-Mandate-Reife 2026-09-01; Befund 2 des
// Korrektursprints am selben Tag: REIN LESEND) ────────────────────────────────────
// Erhebt die ehrliche Drain-Bilanz: gate-wuerdige Ankunft (deterministisch
// paginiert), ECHTER gate-wuerdiger Abfluss (Vorgangsabschluesse gegen die
// persistierten Gate-Entscheidungen ihrer Dokumente) und der Rueckstandstrend
// aus der persistierten Trendzeile — AUSSCHLIESSLICH GELESEN. Der fruehere
// automatische Tages-Schnappschuss-Schreibvorgang (schreibeDrainTrendSchnappschuss)
// ist ENTFERNT: er verletzte den Read-only-Vertrag des Gesundheitsberichts
// (jeder Berichtsaufruf, auch ?dryRun=1, schrieb in helmut_store — eine
// unautorisierte Production-Datenaenderung je Lauf). Solange kein separat
// freigegebener Schreiber die Trendzeile befuellt, existiert kein historischer
// Messpunkt: der Trend bleibt dann ehrlich `unvollstaendig` (nie gruen,
// motor-health.bewerteRueckstandsTrend). Das Befuellen der Trendzeile ist eine
// spaetere, ausdruecklich zu genehmigende Production-Datenaenderung (CLAUDE.md §5).
async function leseDrainSignale({ nowMs = Date.now() } = {}) {
  const leer = { ankunftWuerdig: null, abfluss: null, abflussUnbewertet: null, rueckstandAnfang: null, rueckstandEnde: null };
  try {
    const [ankunftWuerdig, abflussKlassen, rueckstandEnde] = await Promise.all([
      storageModul.zaehleGateWuerdigeAnkunft(24),
      storageModul.zaehleGateWuerdigerAbfluss(24),
      storageModul.zaehlePendingVerarbeitbar()
    ]);
    // Vergleichsanker NUR aus der gelesenen Trendzeile (juengster 20-40 h alter
    // Eintrag); ohne lesbaren historischen Messpunkt bleibt er null.
    let rueckstandAnfang = null;
    const trendZeile = await storageModul.leseDrainTrendZeile();
    if (trendZeile.ok) {
      const anker = motorHealth.waehleTrendAnker(trendZeile.stand.eintraege, { nowMs });
      rueckstandAnfang = anker ? anker.wert : null;
    } else {
      console.error("[drain-bilanz] Trendzeile nicht lesbar:", trendZeile.fehler);
    }
    return {
      ankunftWuerdig,
      abfluss: abflussKlassen ? abflussKlassen.gatewuerdig : null,
      abflussUnbewertet: abflussKlassen ? abflussKlassen.unbewertet : null,
      rueckstandAnfang,
      rueckstandEnde
    };
  } catch (error) {
    console.error("[drain-bilanz] Signale nicht erhebbar:", error && error.message);
    return leer;
  }
}

async function motorLaufKontext({ fehlerText = (e) => String((e && e.message) || "unbekannt") } = {}) {
  const [completeKoAt, errors, users, feedback, llmBreakdown, classificationCoverage, queueStatus, casKennzahlen, quittungen, drainSignale] = await Promise.all([
    getLatestCompleteKnowledgeObjectAt(), // fail-safe null
    accounts.listSystemErrors(100).catch(() => []),
    accounts.listUsers().catch(() => []),
    listFeedback(200).catch(() => []),
    getLlmUsageBreakdownToday().catch(() => null),
    getClassificationCoverage().catch(() => null),
    scalablePipeline.betriebsstatus({ seitMinuten: 1440 })
      .catch((error) => ({ verfuegbar: false, grund: fehlerText(error) })),
    storageModul.verstehenKennzahlen()
      .catch((error) => ({ verfuegbar: false, grund: fehlerText(error) })),
    // AUSSCHLIESSLICH die relationale Quittungssicht: die Warteschlangen-Quittungen
    // sind blob-unabhängig relational (§28.1 Option D) — der Dual-Read listProcessRuns
    // fiele bei relationalem Lesefehler still auf den Blob-Ring zurück, der KEINE
    // warteschlange-*-Zeilen trägt (Review-Befund: stiller Halb-Ausfall sähe aus wie
    // fehlende Slots). Ein Lesefehler wird hier zu „Status nicht bestimmbar".
    storageModul.listProcessRunsRelational({ limit: 120 })
      .then((runs) => ({ verfuegbar: true, runs }))
      .catch((error) => ({ verfuegbar: false, grund: fehlerText(error) })),
    // PR-C Drain-Bilanz (Blocker-3-Korrektur 2026-09-01): fail-safe Lesegroessen
    // inkl. ECHTEM gate-wuerdigem Abfluss und Rueckstandstrend (je null = nicht
    // messbar). Jede Teilmessung faengt ihre Fehler selbst.
    leseDrainSignale()
  ]);
  return { completeKoAt, errors, users, feedback, llmBreakdown, classificationCoverage, queueStatus, casKennzahlen, quittungen, drainSignale };
}

// Motor-Gesundheitsbericht: vier Zustände (Gesund · Gesund mit Hinweisen ·
// Gestört · Status nicht bestimmbar), Logik in lib/helmut/motor-health.js.
// REIN LESEND: kein Blob-Write, kein saveWatchdogState (die Erholt-Hysterese
// ist ein dokumentierter eigener Punkt und nicht Teil dieses Berichts).
async function buildMotorHealthReport(politicianId, {
  mandate = null, briefingTageslauf = null, berlinTag = null, laufKontext = null,
  mandantenSpeicher = null, mandantenSpeicherFehler = null, mandantenHauptSpeicher = null
} = {}) {
  politicianId = tenantContext.requireTenantId(politicianId, "buildHealthReport");
  const storage = getStorageStatus();
  const now = Date.now();
  const ageMs = (t) => (t ? now - new Date(t).getTime() : null);
  const day = 24 * 3600000;
  const fehlerText = (error) => String((error && error.message) || "unbekannt").slice(0, 160);

  // MANDANTENNEUTRALE Signale werden EINMAL JE LAUF geholt, nicht einmal je Mandat:
  // keines dieser acht Signale nimmt eine Mandantenkennung entgegen, und bei 25 oder
  // 100 Mandaten wären es sonst 8x25 bzw. 8x100 identische Abfragen (Abnahme 26.08.,
  // Pflichtprüfung 4). Der Aufrufer reicht sie über `laufKontext` durch; fehlt der
  // Kontext, holt der Bericht sie selbst — dann ist er langsamer, aber nie falsch.
  const kontextBauen = () => motorLaufKontext({ fehlerText });
  const globalerKontext = laufKontext || await kontextBauen();
  const { completeKoAt, errors, users, feedback, llmBreakdown, classificationCoverage, queueStatus, casKennzahlen, quittungen, drainSignale } = globalerKontext;
  // MANDANTENBEZOGENE SIGNALE: Lage-Check und Push-Übersicht liegen in DERSELBEN
  // helmut_store-Zeile `main-p-<mandat>`. Der Aufrufer liest sie GEBÜNDELT für alle
  // Mandate (`leseMandantenSpeicherGebuendelt`) und reicht den fertigen Speicher
  // durch — hier fällt dann KEIN eigener Zugriff mehr an. Ohne durchgereichten
  // Speicher liest der Bericht selbst: langsamer, aber nie falsch.
  const speicherFehler = mandantenSpeicherFehler || null;
  let mandantenStore = mandantenSpeicher || null;
  let lageCheck = null;
  let pushUebersicht = null;
  if (!speicherFehler) {
    if (!mandantenStore) {
      const [lc, pu] = await Promise.all([
        getLatestLageCheck(politicianId).catch(() => null),
        storageModul.getPushUebersicht(politicianId, { limit: 200 }).catch(() => null)
      ]);
      lageCheck = lc;
      pushUebersicht = pu;
    } else {
      // Mandantenprüfung unverändert im Speicherauswerter (`politicianId === tenantId`):
      // eine gebündelte Antwort darf keine fremde Zeile in den Bericht tragen.
      lageCheck = storageModul.lageCheckAusSpeicher(mandantenStore, politicianId, mandantenHauptSpeicher || null);
      pushUebersicht = storageModul.pushUebersichtAusSpeicher(mandantenStore, politicianId, { limit: 200 });
    }
  }
  // TEIL 3 (2026-08-26): Der Frischebeleg dieses Mandanten kommt GEBÜNDELT von der
  // Route (`briefingLauf.ladeTageslaeufe`) — eine Abfrage für alle Mandate statt zwei
  // je Mandat. Die Prüfung gegen Mandant und Berliner Tag ist dieselbe wie im
  // Einzelpfad (`ausZeile` verwirft eine fremde Zeile). Fehlt der Baustein ganz, ist
  // das eine Messlücke und weder Grün noch Rot.
  const briefingBeleg = briefingTageslauf || { lauf: null, quelle: null, fehler: "briefingbeleg-nicht-uebergeben" };
  const pushEvents = pushUebersicht ? pushUebersicht.events : null;
  const pushAbos = pushUebersicht ? pushUebersicht.subscriptions : null;

  const errors24 = (errors || []).filter((e) => e.createdAt && (now - new Date(e.createdAt).getTime()) < day).length;
  const feedback24 = (feedback || []).filter((f) => f.createdAt && (now - new Date(f.createdAt).getTime()) < day).length;
  // `null` heisst „Push-Speicher nicht lesbar" — dann wird KEINE Null behauptet.
  const pushSent24 = pushEvents == null
    ? null
    : pushEvents.filter((e) => e.createdAt && (now - new Date(e.createdAt).getTime()) < day && Number(e.delivered) > 0).length;
  const active7 = (users || []).filter((u) => {
    const seen = u.lastSeenAt || u.lastLoginAt;
    return seen && (now - new Date(seen).getTime()) < 7 * day;
  }).length;

  const budget = healthAxes.budgetAxis(llmBreakdown || {});
  const coverage = healthAxes.coverageAxis(classificationCoverage);
  const motorAktivSeitMs = queueStatus && queueStatus.motor && queueStatus.motor.aktivSeit
    ? Date.parse(queueStatus.motor.aktivSeit) : null;
  const slotPruefung = quittungen.verfuegbar
    ? motorHealth.pruefeSlotQuittungen({
      quittungen: quittungen.runs, nowMs: now,
      motorAktivSeitMs: Number.isFinite(motorAktivSeitMs) ? motorAktivSeitMs : null
    })
    : null;

  const lageAlterMs = ageMs(lageCheck?.checkedAt || lageCheck?.createdAt);
  const lageHinweis = motorHealth.lageRotationsHinweis({ lageAlterMs, mandate, messbar: !speicherFehler });
  const verstandenAlterMs = ageMs(completeKoAt);

  // Hinweise (Teil-B-Auftrag Nr. 6): dürfen niemals allein eine
  // Störungsüberschrift auslösen — sie ergeben „Gesund mit Hinweisen".
  const ingest = slotPruefung && slotPruefung.juengsteIngest;
  const hinweise = motorHealth.leiteMotorHinweise({ ingest, coverage, errors24, lageHinweis });

  // Briefingstufen dieses Mandanten — jede Stufe EINZELN belegt, nie zusammengezogen.
  // `vorbereitet` heißt ausdrücklich: es liegt ein geprüfter Erfolgsbeleg für den
  // heutigen Berliner Tag vor — NICHT „der Mandant hat das Briefing erhalten".
  // Nur die BRIEFING-Pushes dieses Berliner Tages zählen. Der Filter läuft über den
  // eindeutigen Anlassschlüssel (`push.js`: `briefing-push:<mandat>:<berlinTag>:…`) —
  // nach Typ oder nur nach 24h zu filtern würde `reaction_recommended` und
  // Lage-Pushes als Briefing-Zustellung ausweisen (Review-Befund).
  // Derselbe Berliner Tagesschlüssel wie beim gebündelten Frischebeleg des Laufs —
  // sonst könnten Beleg und Push-Filter am Tageswechsel auseinanderlaufen.
  const berlinTagKey = berlinTag || briefingFrische.berlinTagKey(new Date(now));
  const briefingPushPraefix = `briefing-push:${politicianId}:${berlinTagKey}:`;
  const briefingPushes = pushEvents == null
    ? null
    : pushEvents.filter((e) => String(e.dedupeKey || "").startsWith(briefingPushPraefix));
  // Ein Beleg, der gelesen, aber wegen fremdem Mandanten/Tag VERWORFEN wurde, ist ein
  // Mandantentrennungsbefund — nicht dasselbe wie ein Lesefehler.
  const belegVerworfen = Boolean(briefingBeleg && briefingBeleg.fehler === "beleg-passt-nicht");
  const belegLesefehler = Boolean(briefingBeleg && briefingBeleg.fehler && !belegVerworfen);
  const briefingEinzel = {
    mandat: politicianId,
    vorbereitet: Boolean(briefingBeleg && briefingBeleg.lauf
      && briefingBeleg.lauf.status === briefingLauf.STATUS_ERFOLG),
    quelle: (briefingBeleg && briefingBeleg.quelle) || null,
    status: (briefingBeleg && briefingBeleg.lauf && briefingBeleg.lauf.status) || null,
    signatur: (briefingBeleg && briefingBeleg.lauf && briefingBeleg.lauf.signatur) || null,
    // true = geprüft korrekt abgelegt · false = fremder Mandant/Tag verworfen · null = kein Beleg
    ablageKorrekt: briefingBeleg && briefingBeleg.lauf ? true : (belegVerworfen ? false : null),
    pushErzeugt: briefingPushes == null ? null : briefingPushes.length > 0,
    // Ein Lesefehler der Abos ergibt `null` = „nicht lesbar" — NICHT 0 = „kein Empfänger".
    empfaenger: Array.isArray(pushAbos) ? pushAbos.length : null,
    // `delivered` zählt die vom PUSH-DIENST angenommenen Sendungen (HTTP 2xx des
    // Endpunkts), NICHT eine Bestätigung des Endgeräts — daher `versandBestaetigt`.
    versandBestaetigt: (briefingPushes || []).reduce((n, e) => n + (Number(e.delivered) || 0), 0),
    zustellfehler: (briefingPushes || []).reduce((n, e) => n + (Number(e.failed) || 0), 0),
    belegLesefehler: belegLesefehler ? String(briefingBeleg.fehler) : null
  };

  const klass = motorHealth.klassifiziereMotorZustand({
    storageOk: storage.backend === "supabase",
    queueStatus,
    casKennzahlen,
    quittungenLesbar: quittungen.verfuegbar === true,
    slotPruefung,
    verstandenAlterMs,
    verstandenWarnMs: 24 * 60 * 60 * 1000,
    verstandenRotMs: maxOutputFreshnessMs,
    budget,
    hinweise,
    // Ist der Mandantenspeicher nicht lesbar, sind Lage-Alter und Push-Daten dieses
    // Mandats UNBEKANNT — nicht „nie geprüft" und nicht „kein Empfänger".
    zusatzUnbestimmt: speicherFehler ? ["mandantenspeicher-nicht-lesbar"] : []
  });

  // Terminale Fehler getrennt von historisch aufgefangenen (Teil-B-Auftrag Nr. 8):
  // `errors24` sind protokollierte, bereits aufgefangene Betriebsmeldungen;
  // OFFEN sind endgültig fehlgeschlagene bzw. dauerhaft blockierte Aufträge der
  // Warteschlange — sie kommen aus dem Motor selbst und wirken über die
  // Klassifikation (kritisch → Gestört), nie über eine pauschale Prozentgrenze.
  const k = (queueStatus && queueStatus.kennzahlen) || {};
  const blockiertRoh = queueStatus && queueStatus.blockiert ? queueStatus.blockiert.anzahl : null;
  const dauerhaftBlockiert = queueStatus && queueStatus.blockiert && queueStatus.blockiert.aktuell != null
    ? queueStatus.blockiert.aktuell : blockiertRoh;
  const endgueltigAktiv = k.endgueltigFehlerAktuell != null
    ? (Number(k.endgueltigFehlerAktuell) || 0) : (Number(k.endgueltigFehler) || 0);
  const terminalOffen = endgueltigAktiv + (Number(dauerhaftBlockiert) || 0);
  const terminalAltbestand = (Number(k.endgueltigFehlerAltbestand) || 0)
    + (Number(queueStatus && queueStatus.blockiert && queueStatus.blockiert.altbestand) || 0);

  const fmt = motorHealth.fmtAlter;
  const spiegelUeberlauf = /^blob-spiegel-ueberlauf:(\d+)$/.exec(String((ingest && ingest.reason) || ""));
  const spiegelUeberlaufText = spiegelUeberlauf
    ? ` · Blob-Lesespiegel unvollständig (${spiegelUeberlauf[1]} verworfen; relationale Ablage vollständig)`
    : "";
  const motorZeile = ingest
    ? `Motor: ${ingest.process} ${fmt(ageMs(ingest.startedAt || ingest.createdAt))} — ${slotPruefung.abrechnung.text}${spiegelUeberlaufText}`
    : "Motor: noch keine Warteschlangen-Slot-Quittung lesbar";
  // TEIL 2 (2026-08-26): Vollständigkeit, Ergebnis und Erholung werden GETRENNT
  // angezeigt — die Zeilen entstehen in der reinen, testbaren Funktion
  // motorHealth.slotDarstellung(), nicht hier im Berichtstext.
  const { slotZeile, stoerungsZeile, erholungsZeile } = motorHealth.slotDarstellung({
    slotPruefung,
    alter: (q) => fmt(ageMs(q.startedAt || q.createdAt))
  });
  // Gate-Arm (OP-18): geparkte Vorgänge sind ein EIGENER, GETRENNTER Bestand —
  // nie im normalen Rückstand mitgezählt, nie ein Fehler. null/fehlend = nicht
  // messbar → "?" (nie eine erfundene 0, CLAUDE.md §4.4).
  const gateGeparkt = casKennzahlen && casKennzahlen.gateGeparkt != null ? casKennzahlen.gateGeparkt : "?";
  const casAnbieterfehler = klass.casAnbieterfehler;
  const queueZeile = queueStatus && queueStatus.verfuegbar !== false
    ? `Queue: ${k.wartend ?? "?"} wartend · ${k.laufend ?? "?"} laufend · hängende Leases ${k.abgelaufeneLeases ?? "?"}`
      + ` · terminal offen ${terminalOffen}${dauerhaftBlockiert == null ? " (Blockierten-Sicht fehlt)" : ""}`
      + `${terminalAltbestand > 0 ? ` · Altbestand ${terminalAltbestand}` : ""}`
      + ` · CAS unbekannt ${klass.casUnbekannt ?? "?"}`
      + `${casAnbieterfehler > 0 ? ` · Anbieterfehler ${casAnbieterfehler}` : ""}`
      + ` · Gate geparkt ${gateGeparkt}`
    : `Queue: nicht lesbar (${(queueStatus && queueStatus.grund) || "unbekannt"})`;

  // PR-C Drain-Bilanz: die Abnahmegroesse des Kapazitätsziels als eigene, ehrliche
  // Zeile (motorHealth.drainBilanzZeile — rein/testbar; jede Messluecke bleibt "?").
  // Fehlversuchsquote der Rueckstandslaeufe aus den BEREITS geladenen Quittungen.
  const drainZeile = motorHealth.drainBilanzZeile({
    ...(drainSignale || {}),
    gateGeparkt: casKennzahlen && casKennzahlen.gateGeparkt != null ? casKennzahlen.gateGeparkt : null,
    fehlversuchsQuote: motorHealth.rueckstandFehlversuchsQuote(
      quittungen && quittungen.verfuegbar !== false ? quittungen.runs : [], { nowMs: now })
  });

  const text = [
    `${klass.emoji} Helmut: ${klass.label}.`,
    ...(klass.gruende.length ? [`Gestört: ${klass.gruende.join("; ")}.`] : []),
    ...(klass.unbestimmtGruende.length ? [`Nicht bestimmbar: ${klass.unbestimmtGruende.join("; ")}.`] : []),
    motorZeile,
    slotZeile,
    ...(stoerungsZeile ? [stoerungsZeile] : []),
    ...(erholungsZeile ? [erholungsZeile] : []),
    queueZeile,
    drainZeile,
    `Verstanden zuletzt: ${fmt(verstandenAlterMs)} · Fehler (24h): ${errors24} historisch aufgefangen · terminal offen: ${terminalOffen}`,
    lageHinweis.text,
    ...(coverage.available ? [`🏷️ Klassifikationsabdeckung: ${Math.round((coverage.establishedLevelCoverage != null ? coverage.establishedLevelCoverage : coverage.levelCoverage || 0) * 100)}% mit ermittelter Ebene (${coverage.withEstablishedLevel != null ? coverage.withEstablishedLevel : coverage.withLevel}/${coverage.total})${coverage.warn ? " · Hinweis, keine Störung" : ""}`] : []),
    budget.limit != null
      ? `🧮 KI-Budget: ${budget.calls}/${budget.limit} genutzt · Rest ${budget.remaining} · Skips ${budget.skips}${budget.exhausted ? " ⚠️ erschöpft" : (budget.status === "knapp" ? " · knapp" : "")}`
      : `🧮 KI-Budget: ${budget.calls} Calls · Skips ${budget.skips} (kein Limit gesetzt)`,
    `👤 ${active7} aktiv (7T) · 💬 ${feedback24} Feedback · 📲 ${pushSent24 == null ? "Push-Versand nicht lesbar" : `${pushSent24} Push-Versand angenommen`} (24h)`,
    ...(klass.hinweise.length ? [`Hinweise: ${klass.hinweise.join("; ")}.`] : [])
  ].join("\n");

  return {
    ok: klass.ok,
    text,
    state: klass.label,
    severity: klass.severity,
    overdueCrons: slotPruefung ? slotPruefung.fehlendeSlots : [],
    rollingCrawl: null,
    googleUrlResolution: null,
    googleUrlResolutionRate: null,
    budget,
    idle: null,
    classificationCoverage: coverage,
    sourceFreshness: null,
    healthBlockers: [...klass.gruende, ...klass.unbestimmtGruende],
    healthWarnings: klass.hinweise,
    active7,
    feedback24,
    errors24,
    briefingItems: null,
    pushSent24,
    briefingEinzel,
    motor: {
      zustand: klass.zustand,
      queue: queueStatus && queueStatus.verfuegbar !== false
        ? { zustand: queueStatus.zustand, zustandsklasse: queueStatus.zustandsklasse, befunde: queueStatus.befunde || [] }
        : { verfuegbar: false, grund: (queueStatus && queueStatus.grund) || "unbekannt" },
      casUnbekannt: klass.casUnbekannt,
      casAnbieterfehler: klass.casAnbieterfehler,
      slotPruefung: slotPruefung
        ? {
          // Vorhandensein und Ergebnis getrennt (Korrektur 2026-08-26): `fehlendeSlots`
          // meint AUSSCHLIESSLICH „keine Quittung"; ein quittierter, aber teilweiser oder
          // fehlgeschlagener Lauf steht in den Störungsfeldern.
          fehlendeSlots: slotPruefung.fehlendeSlots,
          aktuelleStoerungen: (slotPruefung.aktuelleStoerungen || []).map((s) => ({ slot: s.slot, status: s.status })),
          erholteStoerungen: (slotPruefung.erholteStoerungen || []).map((s) => ({ slot: s.slot, status: s.status })),
          leerlaufSlots: (slotPruefung.leerlaufSlots || []).map((s) => ({ slot: s.slot, grund: s.grund, ordnungsgemaess: s.ordnungsgemaess })),
          abrechnung: slotPruefung.abrechnung
        }
        : null,
      terminalOffen,
      historischAufgefangen24h: errors24
    }
  };
}

// Altpfad (Motor nachweislich inaktiv, Flag aus): funktional unverändert.
async function buildLegacyHealthReport(politicianId) {
  politicianId = tenantContext.requireTenantId(politicianId, "buildHealthReport");
  // V3: Health-Report bewertet das frisch erzeugte V3-Briefing (kein V2-Blob).
  // P1-4/P1-5: Betriebszustand kommt jetzt aus dem Zwei-Achsen-Zustandsmodell
  // (lib/helmut/watchdog-state.js) auf Basis LEBENDER Zeitstempel — NICHT mehr
  // aus dem toten `pipelineDebugReports`-Marker und NICHT mehr aus der
  // build-zeit-blinden Briefing-`generatedAt`.
  const profile = await activeProfile(politicianId);
  const [lageCheck, briefing, completeKoAt, prevState, storeSummary, errors, users, feedback, pushEvents, llmBreakdown, classificationCoverage, recentCrawlRuns] = await Promise.all([
    getLatestLageCheck(politicianId),
    buildV3Briefing(profile, politicianId),
    getLatestCompleteKnowledgeObjectAt(), // OUTPUT-Frische: jüngstes verstandenes Thema (real)
    getLatestWatchdogState(politicianId), // für Recovery-Hysterese (Erholt)
    getStoreSummary(politicianId),
    accounts.listSystemErrors(100),
    accounts.listUsers(),
    listFeedback(200),
    listPushEvents(politicianId, 200),
    // P1-6: KI-Budget-Ausschöpfung + Klassifikationsabdeckung (fail-safe).
    getLlmUsageBreakdownToday().catch(() => null),
    getClassificationCoverage().catch(() => null),
    // Härtungs-Sprint: rollierende Crawl-Betrachtung (24-h-Fenster) statt
    // Nur-jüngster-Lauf — transiente Störungen bleiben sichtbar (B1-Lücke).
    // N1 (2026-07-25): 10 -> 20 angeglichen an die drei anderen Aufrufstellen
    // (scheduler.js, server.js:4816/5188) und an CRAWL_RUN_RETENTION (storage.js,
    // Default 20). Bei >10 aktiven Mandaten in einem Cron-Durchlauf fiel der
    // einzige NICHT reduzierte Lauf (isReducedRun, Zeile weiter unten) aus dem
    // 10er-Fenster — der Report griff dann auf einen reduzierten Lauf zurueck und
    // meldete faelschlich "Teilweise gestoert" (P2-1, adversarialer Merge-Review).
    listCrawlRuns(20).catch(() => [])
  ]);
  // Basis-Lauf für die Frische-/Qualitätsachsen: der jüngste NICHT bewusst
  // google-übersprungene Lauf. Ein 'crawl-abstand'-Skip-Lauf (successful ~5 von
  // 145) würde die absoluten Watchdog-Minima (minSuccessfulSources) sonst
  // fälschlich reißen — er ist eine Schutzmaßnahme, keine Störung (Review-Fix).
  // Ein Extra-Store-Read entfällt: der jüngste Lauf steckt in recentCrawlRuns.
  // Incident 2026-07-25 (Erweiterung): auch Läufe, deren geteilte Abrufwege bereits
  // ein anderes Mandat geholt hat, sind bewusst REDUZIERT und beschreiben die
  // Datenzufuhr nicht. Ohne diese Ergänzung bewertete der Report immer den zuletzt
  // gelaufenen Mandanten (alphabetisch letzter) statt des Laufs, der die Daten
  // tatsächlich geholt hat — und meldete dauerhaft "Datenzufuhr verzögert".
  const crawl = (recentCrawlRuns || []).find((r) => !rollingHealth.isReducedRun(r)) || (recentCrawlRuns || [])[0] || null;
  const storage = getStorageStatus();
  const now = Date.now();
  const ageMs = (t) => (t ? now - new Date(t).getTime() : null);
  const hoursSince = (t) => { const a = ageMs(t); return a == null ? null : a / 3600000; };
  const fmtAge = (h) => h == null ? "nie" : h < 1 ? "gerade" : h < 48 ? `vor ${Math.round(h)}h` : `vor ${Math.round(h / 24)}T`;
  const day = 24 * 3600000;

  // INGEST: echter Crawl-Zeitstempel (crawlRuns[0].createdAt lebt).
  const crawlH = hoursSince(crawl?.checkedAt || crawl?.createdAt);
  const lageH = hoursSince(lageCheck?.checkedAt || lageCheck?.createdAt);
  // OUTPUT: jüngstes complete-KO statt generatedAt=now (schließt false-green).
  const completeKoH = hoursSince(completeKoAt);
  const briefingItems = Array.isArray(briefing?.items) ? briefing.items.length : 0;
  const checked = Number(crawl?.checkedSources || 0);
  const failed = Number(crawl?.failedSources || 0);
  const successful = Number(crawl?.successfulSources || 0);
  const errors24 = (errors || []).filter((e) => e.createdAt && (now - new Date(e.createdAt).getTime()) < day).length;
  const feedback24 = (feedback || []).filter((f) => f.createdAt && (now - new Date(f.createdAt).getTime()) < day).length;
  const pushSent24 = (pushEvents || []).filter((e) => e.createdAt && (now - new Date(e.createdAt).getTime()) < day && Number(e.delivered) > 0).length;
  const active7 = (users || []).filter((u) => {
    const seen = u.lastSeenAt || u.lastLoginAt;
    return seen && (now - new Date(seen).getTime()) < 7 * day;
  }).length;

  const classification = classifyOperationalState({
    storageOk: storage.backend === "supabase",
    ingest: {
      crawlAgeMs: ageMs(crawl?.checkedAt || crawl?.createdAt),
      checkedSources: checked,
      successfulSources: successful,
      failureRatio: checked ? failed / checked : 1,
      rawItems24h: Number(storeSummary?.rawItems?.last24h || 0)
    },
    output: {
      available: Boolean(briefing?.available),
      newestCompleteKoAgeMs: ageMs(completeKoAt),
      reactCount: Number(briefing?.decisionMetrics?.react || 0),
      situationalCount: Array.isArray(briefing?.situationalBriefing) ? briefing.situationalBriefing.length : 0
    },
    lageAgeMs: ageMs(lageCheck?.checkedAt || lageCheck?.createdAt),
    errors24,
    previousState: prevState?.state || null
  }, {
    // Server-Schwellen (ENV-überschreibbar) statt Modul-Defaults → konsistent
    // mit isFullCrawlHealthy/isLageCheckFresh/Release-Check.
    crawlFreshMs: maxFullCrawlAgeMs,
    crawlWarnMs: 2 * maxFullCrawlAgeMs,
    outputFreshMs: 24 * 60 * 60 * 1000,
    outputWarnMs: maxOutputFreshnessMs,
    // Am Cron-Takt gemessen (siehe watchdogLageFreshMs), nicht an der In-App-Frische.
    lageFreshMs: watchdogLageFreshMs,
    lageWarnMs: Math.max(2 * maxFullCrawlAgeMs, watchdogLageFreshMs + 2 * 60 * 60 * 1000),
    minCheckedSources,
    minSuccessfulSources,
    maxFailureRatio: maxCrawlFailureRatio
  });
  const ok = classification.ok;

  // P1-6: KI-Budget-, Leerlauf-, Quellenfrische- und Klassifikationsabdeckungs-Achse.
  const budget = healthAxes.budgetAxis(llmBreakdown || {});
  // Review-Fix: der Leerlauf-Alarm nutzt die DEFERRED-Zahl DESSELBEN Crawls
  // (budget-verdrängte Cluster in genau diesem Lauf), NICHT den globalen Tages-Skip-
  // Zähler — sonst kippt der (immer-aktive) Health-Report an gewöhnlichen Tagen auf
  // ok=false (processed=0 im Eager-Pfad + irgendwelche Tages-Skips = Fehlalarm).
  const idle = healthAxes.idleAxis({
    analyzed: crawl?.understanding?.processed,
    newRawDocuments: crawl?.newRawDocuments,
    skips: crawl?.understanding?.deferred
  });
  const coverage = healthAxes.coverageAxis(classificationCoverage);
  const freshness = healthAxes.sourceFreshnessAxis({
    crawlAgeMs: ageMs(crawl?.checkedAt || crawl?.createdAt),
    checked, failed, maxAgeMs: 28 * 3600000, maxFailureRatio: maxCrawlFailureRatio
  });
  const axes = healthAxes.combineHealthAxes({ budget, idle, coverage, freshness });

  // Härtungs-Sprint: rollierende Crawl-Gesundheit. Ein stark degradierter Lauf im
  // 24-h-Fenster verschwindet nicht mehr, nur weil der jüngste Lauf gesund war.
  const rollingCrawl = rollingHealth.buildRollingCrawlHealth({ runs: recentCrawlRuns, nowMs: now });
  const fmtRun = (r) => r ? `${r.failedSources}/${r.checkedSources} Fehler${r.runId ? `, ${String(r.runId).slice(0, 40)}` : ""}` : "";
  const rollingLine = rollingCrawl.status === "aktuell-gesund"
    ? null
    : rollingCrawl.status === "gesund-mit-stoerung-im-zeitraum"
      ? `🟡 Crawl-Störung im 24h-Fenster: ${rollingCrawl.worstRun?.state} (${fmtRun(rollingCrawl.worstRun)}) — inzwischen erholt ⚠️`
      : rollingCrawl.status === "wiederholt-degradiert"
        ? `🔴 Crawls wiederholt degradiert: ${rollingCrawl.degradedRuns}/${rollingCrawl.windowRuns} Läufe im Fenster (schlechtester: ${fmtRun(rollingCrawl.worstRun)})`
        : rollingCrawl.status === "aktuell-degradiert"
          ? `🔴 Jüngster Crawl degradiert: ${rollingCrawl.latestState} (${fmtRun(rollingCrawl.worstRun)})`
          : `⚪ Crawl-Verlauf: Datenlage unbekannt`;

  // Betriebszustand persistieren (fail-safe) — ermöglicht Recovery-Erkennung.
  await saveWatchdogState(politicianId, classification.state);

  const engagement = `👤 ${active7} aktiv (7T) · 💬 ${feedback24} Feedback · 📲 ${pushSent24} Push (24h)`;

  // Cron-Vollständigkeit (Audit-Folgebranch): macht sichtbar, wenn eine
  // INFRASTRUKTUR-Cron ausgefallen ist. Nutzt die bereits geladenen LEBENDEN
  // Frische-Zeitstempel — keine neue Speicherarchitektur.
  // WICHTIG: nur Crons prüfen, die UNABHÄNGIG vom Nachrichtenaufkommen laufen
  // müssen — Crawl (2×/Tag, prüft immer Quellen) und Lage-Check (1×/Tag). Die
  // Understanding-OUTPUT-Frische (jüngstes complete-KO) wird BEWUSST NICHT hart
  // gegatet: an einem ruhigen Nachrichtentag entsteht legitim kein neues
  // verstandenes KO — das wäre ein Fehlalarm. Die Output-Frische bewertet ohnehin
  // classifyOperationalState (warn/stale, nicht hart). Understanding erscheint nur
  // informativ in der Zeile.
  const cronChecks = [
    { name: "Crawl", h: crawlH, maxH: 28, hardGate: true },
    { name: "Lage-Check", h: lageH, maxH: 28, hardGate: true }
  ];
  const overdueCrons = cronChecks.filter((c) => c.h == null || c.h > c.maxH);
  const cronLine = overdueCrons.length
    ? `⏰ Cron überfällig: ${overdueCrons.map((c) => `${c.name} (${fmtAge(c.h)})`).join(", ")} · Verstanden zuletzt: ${fmtAge(completeKoH)}`
    : `⏰ Crawl/Lage-Cron aktuell · Verstanden zuletzt: ${fmtAge(completeKoH)}`;

  // Google-News-Auflösungsquote (Audit-Folgebranch): SPOF-Frühwarnung. Bricht
  // Googles URL-Auflösung ein, "gelingt" der Crawl weiter, aber Links kippen
  // still zu Proxy/leer. <50% aufgelöst bei nennenswertem Volumen = Warnsignal.
  const gnr = crawl?.googleUrlResolution || null;
  const gnrRate = gnr && gnr.attempted > 0 ? gnr.resolved / gnr.attempted : null;
  const gnrLine = gnr && gnr.attempted > 0
    ? `🔗 Google-News-Links: ${Math.round(gnrRate * 100)}% aufgelöst (${gnr.resolved}/${gnr.attempted})${gnrRate < 0.5 ? " ⚠️ niedrig" : ""}`
    : null;
  const gnrDegraded = gnrRate != null && gnrRate < 0.5 && gnr.attempted >= 10;

  const text = [
    describeState(classification),
    "",
    `Crawl: ${fmtAge(crawlH)} (${checked} Quellen, ${failed} Fehler) · Lage: ${fmtAge(lageH)}`,
    `Briefing: ${briefingItems} Einträge · Verstanden zuletzt: ${fmtAge(completeKoH)} · Fehler (24h): ${errors24}`,
    cronLine,
    ...(rollingLine ? [rollingLine] : []),
    ...(gnrLine ? [gnrLine] : []),
    // P1-6: KI-Budget-Ausschöpfung (Calls/Limit/Rest/Skips) + Leerlauf-Warnung.
    budget.limit != null
      ? `🧮 KI-Budget: ${budget.calls}/${budget.limit} genutzt · Rest ${budget.remaining} · Skips ${budget.skips}${budget.exhausted ? " ⚠️ erschöpft" : (budget.status === "knapp" ? " ⚠️ knapp" : "")}`
      : `🧮 KI-Budget: ${budget.calls} Calls · Skips ${budget.skips} (kein Limit gesetzt)`,
    ...(idle.idle ? [`🕳️ Leerlauf: neue Dokumente, aber 0 verstanden (Budget übersprang Arbeit) ⚠️`] : []),
    // P1-6: Klassifikationsabdeckung (WARN-only, steigt mit dem Backfill P1-1).
    // SPRINT 19: gemeldet wird die ERMITTELTE Ebene (ohne 'unknown'), sonst wäre
    // die Zeile strukturell immer 100 % — die Spalte ist nie leer.
    ...(coverage.available ? [`🏷️ Klassifikationsabdeckung: ${Math.round((coverage.establishedLevelCoverage != null ? coverage.establishedLevelCoverage : coverage.levelCoverage || 0) * 100)}% mit ermittelter Ebene (${coverage.withEstablishedLevel != null ? coverage.withEstablishedLevel : coverage.withLevel}/${coverage.total})${coverage.unknownLevel != null ? ` · ${coverage.unknownLevel} unbestimmt` : ""}${coverage.warn ? " ⚠️ niedrig" : ""}`] : []),
    engagement
  ].join("\n");

  return {
    // P1-6: Budget-Erschöpfung ODER Leerlauf kippen ok (harte Alarm-Gründe);
    // Abdeckung/Quellenfrische sind WARN-Signale (kippen ok nicht).
    // Härtungs-Sprint: rollierende Crawl-Betrachtung — aktuell/wiederholt
    // degradiert = Alarm (kippt ok); eine einmalige, selbst-erholte Störung im
    // Fenster = Warnung (sichtbar in Text + Payload, kippt ok nicht — dokumentierte
    // Empfehlung gegen Fehlalarm-Müdigkeit, siehe health_report_rollierend.md).
    ok: ok && overdueCrons.length === 0 && !gnrDegraded && axes.ok && rollingCrawl.alertLevel !== "alarm",
    text,
    state: classification.state,
    severity: classification.severity,
    overdueCrons: overdueCrons.map((c) => c.name),
    rollingCrawl,
    googleUrlResolution: gnr,
    googleUrlResolutionRate: gnrRate,
    // P1-6: strukturierte Achsen für Watchdog/Admin (nur technische Zähler).
    budget,
    idle,
    classificationCoverage: coverage,
    sourceFreshness: freshness,
    healthBlockers: axes.blockers,
    healthWarnings: axes.warnings,
    active7,
    feedback24,
    errors24,
    briefingItems,
    pushSent24
  };
}

// WhatsApp-Versand via CallMeBot (kostenloser Self-Notify-Dienst). Zugangsdaten
// kommen ausschliesslich aus Env-Variablen (CALLMEBOT_PHONE, CALLMEBOT_APIKEY).
// Zweiter, unabhängiger Alarmkanal (Audit-Folgebranch): POST des Health-Reports
// an einen generischen Webhook (HELMUT_MONITORING_WEBHOOK_URL). Kompatibel mit
// Slack/Discord/Zapier/E-Mail-Relais (Feld "text" + strukturierte Zusatzfelder).
// Fail-safe: fehlt die URL → sauber übersprungen; Netzfehler brechen den Cron nie.
async function sendMonitoringWebhook(report) {
  // Härtungs-Sprint (F5-Vorbereitung): Zustellung über das gehärtete Modul —
  // stabile Ereigniskennung (Dedupe), begrenzter Retry mit Backoff, persistierter
  // Zustellstatus, Heartbeat-Kennzeichnung. Payload weiterhin AUSSCHLIESSLICH
  // über buildAlarmPayload (Allowlist + Redaction — P1-7-Leitplanke). Ohne
  // HELMUT_MONITORING_WEBHOOK_URL bleibt alles ein sauberer No-Op (F5 inaktiv).
  try {
    return await monitoringWebhook.deliverMonitoringWebhook(report, {
      loadState: getMonitoringDeliveryState,
      saveState: saveMonitoringDeliveryState
    });
  } catch (error) {
    // Fail-safe: der Health-Cron darf an einem Webhook-Fehler nie scheitern.
    return { sent: false, reason: error && error.message };
  }
}

async function sendCallMeBotMessage(text) {
  // KOMMUNIKATIONSRIEGEL VOR DER SCHLUESSELPRUEFUNG: im scharfen Testfenster
  // schweigt auch dieser Betreiberkanal, unabhaengig von gesetzten Schluesseln.
  const riegelWhatsapp = kommunikationsriegel.pruefe({ kanal: "whatsapp" });
  if (!riegelWhatsapp.erlaubt) {
    return { sent: false, skipped: true, gesperrt: true, reason: riegelWhatsapp.grund, riegel: riegelWhatsapp };
  }
  const phone = String(process.env.CALLMEBOT_PHONE || "").replace(/[^\d]/g, "");
  const apikey = String(process.env.CALLMEBOT_APIKEY || "").trim();
  if (!phone || !apikey) return { sent: false, skipped: true, reason: "CALLMEBOT_PHONE/CALLMEBOT_APIKEY nicht gesetzt." };
  try {
    // Die Kodierung gehoert IN den Schutz: ein alleinstehendes Ersatzzeichen im Text
    // laesst encodeURIComponent werfen — frueher stand das ausserhalb des try und
    // riss den gesamten Gesundheitslauf mit (Abnahme 26.08.).
    const endpoint = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(apikey)}`;
    const res = await fetch(endpoint, { method: "GET" });
    const body = await res.text().catch(() => "");
    return { sent: res.ok, status: res.status, body: body.slice(0, 200) };
  } catch (error) {
    return { sent: false, reason: error && error.message };
  }
}

function sourceEvidenceQuality(briefing) {
  const sources = collectBriefingSources(briefing);
  const unique = new Map();
  sources.forEach((source) => {
    const key = [source.sourceName, source.itemUrl || source.url, source.sourceUrl].filter(Boolean).join("|");
    if (key) unique.set(key, source);
  });
  const allEntries = Array.from(unique.values());
  const entries = allEntries.filter((source) => [source.itemUrl, source.url].some((url) => isDirectArticleUrl(url, source)));
  let directLinks = 0;
  let publisherFallbacks = 0;
  let missingLinks = 0;
  const weakSamples = [];

  entries.forEach((source) => {
    const directUrl = [source.itemUrl, source.url].find((url) => isDirectArticleUrl(url, source));
    const publisherUrl = isUsablePublicUrl(source.sourceUrl) ? source.sourceUrl : "";
    if (directUrl) {
      directLinks += 1;
      return;
    }
    if (publisherUrl) {
      publisherFallbacks += 1;
      if (weakSamples.length < 3) weakSamples.push(source.sourceName || "Quelle");
      return;
    }
    missingLinks += 1;
    if (weakSamples.length < 3) weakSamples.push(source.sourceName || "Quelle");
  });

  return {
    total: entries.length,
    hiddenWeakSources: allEntries.length - entries.length,
    directLinks,
    publisherFallbacks,
    missingLinks,
    directRatio: entries.length ? Math.round((directLinks / entries.length) * 100) : 0,
    status: missingLinks || publisherFallbacks ? "Präzise Links fehlen" : "Belastbar",
    weakSamples
  };
}

// V3-Radar: personenscharfe Signale aus knowledge_objects (server-seitig
// klassifiziert, kein Client-Scoring, kein V2-rawItems-Archiv). Fehlt der V3-Store,
// liefert die Engine einen expliziten Leerzustand (kein V2-Fallback). Das Feld
// `articles` trägt die V3-Signale (jedes mit signalType) — der Client rendert nur.
async function getRadarArchive(profile, _days = 92) {
  const radar = require("./lib/helmut/radar");
  const result = await radar.buildRadarForUser({ profile, limit: 60 });
  return {
    politicianId: profile.id,
    generatedAt: result.generatedAt || new Date().toISOString(),
    total: result.total || 0,
    articles: result.signals || [],
    buckets: result.buckets || { risk: [], demand: [], chance: [], warning: [], mention: [] },
    available: !result.skipped,
    reason: result.reason || null
  };
}

function collectBriefingSources(briefing) {
  if (!briefing) return [];
  return [
    ...(briefing.items || []).flatMap((item) => item.sources || [item.primarySource].filter(Boolean)),
    ...(briefing.personalizedRecommendations || []).flatMap((item) => item.sources || [item.primarySource].filter(Boolean)),
    ...(briefing.personMentions || []),
    ...(briefing.tasks || []).flatMap((task) => task.sources || [task.primarySource].filter(Boolean))
  ].filter(Boolean);
}

function isDirectArticleUrl(value, source = {}) {
  if (source?.linkType && source.linkType !== "direct") return false;
  return isUsablePublicUrl(value) && !isGoogleArticleProxy(value) && !isLikelyPublisherHomepage(value, source);
}

function isUsablePublicUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    const hostname = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (!/^https?:$/i.test(parsed.protocol)) return false;
    if (hostname.includes("example.local")) return false;
    if (hostname.includes("google-analytics.com") || hostname.includes("googletagmanager.com")) return false;
    if (hostname.includes("googleapis.com") || hostname.includes("googleadservices.com") || hostname.includes("googlesyndication.com")) return false;
    if (hostname.includes("gstatic.com") || hostname.includes("googleusercontent.com")) return false;
    if (hostname === "w3.org" || hostname === "www.w3.org") return false;
    return !/\.(js|css|png|jpe?g|webp|gif|svg|ico)(\?|$)/i.test(pathname);
  } catch {
    return false;
  }
}

function isGoogleArticleProxy(value) {
  try {
    const hostname = new URL(String(value || "")).hostname.toLowerCase();
    return hostname.includes("news.google.") || hostname === "news.google.com";
  } catch {
    return false;
  }
}

function isLikelyPublisherHomepage(value, source = {}) {
  try {
    const parsed = new URL(String(value || ""));
    const path = parsed.pathname.replace(/\/+$/, "");
    if (!path || path === "/" || path.split("/").filter(Boolean).length === 0) return true;
    const sourceUrl = source.sourceUrl ? new URL(String(source.sourceUrl)) : null;
    if (sourceUrl && parsed.hostname === sourceUrl.hostname && parsed.pathname.replace(/\/+$/, "") === sourceUrl.pathname.replace(/\/+$/, "")) return true;
    return false;
  } catch {
    return false;
  }
}

function hasAdminBypass(request, url) {
  const secret = process.env.HELMUT_ADMIN_SECRET || process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : allowQuerySecrets()
      ? url.searchParams.get("secret")
      : "";
  return Boolean(token) && timingSafeEqual(token, secret);
}

function allowQuerySecrets() {
  return String(process.env.HELMUT_ALLOW_QUERY_SECRETS || "").trim().toLowerCase() === "true";
}

// Fallback-Secret NUR falls kein einziges echtes Secret konfiguriert ist (z.B. reiner
// lokaler Dev-Betrieb ohne jede Env-Variable). SICHERHEIT: frueher ein hartkodierter,
// im Quellcode oeffentlich sichtbarer String ("helmut-local-csrf") — damit haette jeder,
// der den Code kennt, gueltige CSRF-Tokens offline faelschen koennen, sobald ein
// Deployment versehentlich ganz ohne PILOT_SECRET/CRON_SECRET/HELMUT_ADMIN_SECRET laeuft.
// Stattdessen jetzt ein zufaelliges Prozess-Secret (einmal pro kaltem Start erzeugt).
const FALLBACK_CSRF_SECRET = crypto.randomBytes(32).toString("hex");

function csrfSecret() {
  return process.env.PILOT_SECRET || process.env.CRON_SECRET || process.env.HELMUT_ADMIN_SECRET || FALLBACK_CSRF_SECRET;
}

function createCsrfToken() {
  const timestamp = Date.now().toString(36);
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload = `${timestamp}.${nonce}`;
  const signature = crypto.createHmac("sha256", csrfSecret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function hasValidCsrf(request) {
  const token = String(request.headers["x-csrf-token"] || "").trim();
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [timestamp, nonce, signature] = parts;
  if (!timestamp || !nonce || !signature) return false;
  const issuedAt = parseInt(timestamp, 36);
  if (!Number.isFinite(issuedAt) || Date.now() - issuedAt > 12 * 60 * 60 * 1000) return false;
  const expected = crypto.createHmac("sha256", csrfSecret()).update(`${timestamp}.${nonce}`).digest("base64url");
  return timingSafeEqual(signature, expected);
}

function timingSafeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left || ""));
  const rightBuffer = Buffer.from(String(right || ""));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function requiresCsrf(request, url) {
  const stateChangingGetPaths = new Set([
    "/api/briefing/run",
    "/api/crawl/run",
    "/api/pipeline/run",
    "/api/lage/check",
    "/api/lage/briefing",
    "/api/push/test"
  ]);
  if (request.method === "GET" && stateChangingGetPaths.has(url.pathname)) {
    if (hasAdminBypass(request, url)) return false;
    return true;
  }
  if (!["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) return false;
  if (url.pathname === "/api/pilot/unlock" || url.pathname === "/api/pilot/logout") return false;
  if (url.pathname.startsWith("/api/cron/")) return false;
  if (hasAdminBypass(request, url)) return false;
  return url.pathname.startsWith("/api/");
}

// SICHERHEIT: ?force=1 alleine (ohne Admin/Cron-Secret) erzwang frueher einen sofortigen
// Kosten-Refresh (Crawl/Briefing/Lage/KI) unter Umgehung der 10-Minuten-Drossel — ein
// Kostenmissbrauch-Hebel fuer jeden eingeloggten Nutzer, ohne Ratenlimit. client.js nutzt
// ?force=1 nirgends (rein internes Ops-/Debug-Werkzeug) — daher jetzt zusaetzlich hinter
// hasAdminBypass, ohne Produktverhalten zu aendern.
function isForcedPilotRun(request, url) {
  return url.searchParams.get("force") === "1" && hasAdminBypass(request, url);
}

function isRecent(value, maxAgeMs) {
  if (!value) return false;
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return false;
  return Date.now() - timestamp < maxAgeMs;
}

function allowRate(request, key, limit, windowMs) {
  if (hasAdminBypass(request, new URL(request.url || "/", `http://${request.headers.host || "localhost"}`))) return true;
  const now = Date.now();
  const bucketKey = `${clientKey(request)}:${key}`;
  const current = (rateBuckets.get(bucketKey) || []).filter((timestamp) => now - timestamp < windowMs);
  if (current.length >= limit) {
    rateBuckets.set(bucketKey, current);
    return false;
  }
  current.push(now);
  rateBuckets.set(bucketKey, current);
  return true;
}

// Für das Rate-Limit gilt der letzte Hop in X-Forwarded-For. Der vorgeschaltete
// vertrauenswürdige Proxy muss diesen Hop setzen.
function clientKey(request) {
  const xff = String(request.headers["x-forwarded-for"] || "");
  const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
  if (hops.length) return hops[hops.length - 1];
  const other = String(request.headers["x-real-ip"] || request.headers["cf-connecting-ip"] || "").trim();
  return other || request.socket?.remoteAddress || "local";
}

function sendTooManyRequests(response, message) {
  response.writeHead(429, jsonHeaders());
  response.end(JSON.stringify({ error: message }, null, 2));
}

function isBriefingStaleForBerlin(briefing) {
  const generatedAt = new Date(briefing?.generatedAt || briefing?.date || 0);
  if (Number.isNaN(generatedAt.getTime())) return true;
  const ageMs = Date.now() - generatedAt.getTime();
  return berlinDateKey(generatedAt) !== berlinDateKey(new Date()) || ageMs > 18 * 60 * 60 * 1000;
}

function berlinDateKey(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function verfolgeSystemfehler(eintrag) {
  // Auch eine sonst lesende Anfrage kann hier landen. Ihre Fehlerablage
  // braucht dann eine eigene Zulassung, bestehende Arbeit erbt ihre Zulassung.
  releaseWartung.verfolge(releaseWartung.arbeiten("app-fehlerprotokoll",
    () => accounts.recordSystemError(eintrag)).catch(() => {}));
}

// Antwortet mit generischer Fehlermeldung nach aussen, protokolliert aber intern.
// Beabsichtigte Client-Fehler (error.statusCode < 500) duerfen ihre publicMessage
// zeigen; alles andere wird zu einem neutralen 500 und landet im System-Fehlerlog.
function respondError(response, error, context = {}) {
  // Die Datenbank sperrt Kennungen gelöschter Mandate. Das ist eine fachliche Absage, keine Störung.
  if (!error?.statusCode && /"message":"mandatsloeschung-gesperrt"/.test(String(error?.message || ""))) {
    error = accounts.httpError(409, "Diese Mandatskennung gehört zu einem gelöschten Mandat und ist gesperrt. Bitte eine andere Kennung verwenden.");
  }
  const status = Number(error && error.statusCode) || 500;
  if (status >= 500) {
    console.error("Server error", error);
    verfolgeSystemfehler({
      scope: context.scope || "api",
      message: (error && error.message) || "unknown",
      path: context.path || null
    });
  }
  if (response.headersSent) return;
  const publicMessage = status < 500 && error && error.publicMessage
    ? error.publicMessage
    : "Interner Serverfehler. Bitte später erneut versuchen.";
  response.writeHead(status, jsonHeaders());
  response.end(JSON.stringify({ error: publicMessage }, null, 2));
}

// Ohne Mandatsbezug: bleiben auch erreichbar, wenn ein Konto mit mehreren Mandaten keines nennt.
const MANDATSFREIE_ABRUFE = Object.freeze(["/api/security/csrf", "/api/user/notification-settings", "/api/push/public-key",
  "/api/ai/status", "/api/storage/status", "/api/ops/jobqueue"]);

// Auskunft und Löschung treffen genau das genannte Mandat. Nur der Inhaber darf ohne Angabe sein eigenes meinen.
function mandatsbezugUnklar(mandatswahl, requested) {
  return mandatswahl ? mandatswahl.abweichend || !["eigen", "genannt"].includes(mandatswahl.grund)
    : !auth.mandatsangabe(requested).gueltig;
}

function sendMandatsangabeUngueltig(response) {
  response.writeHead(400, jsonHeaders());
  response.end(JSON.stringify({ error: "Die Mandatsangabe ist ungültig.", reason: "mandat-ungueltig" }, null, 2));
}

function sendMandatsauswahlFehlt(response) {
  response.writeHead(400, jsonHeaders());
  response.end(JSON.stringify({ error: "Bitte das Mandat ausdrücklich angeben.", reason: "mandat-fehlt" }, null, 2));
}

function handleAsync(response, handler) {
  return Promise.resolve()
    .then(handler)
    .then((payload) => sendJson(response, payload))
    .catch((error) => respondError(response, error));
}

async function handleJson(request, response, handler) {
  // Während der Sitzungs- oder Mandatsauflösung kann der Body bereits
  // abgebrochen sein. Für solche Requests kommt kein weiteres Body-Ereignis.
  if (request.aborted || request.destroyed) return;
  try {
    const body = await new Promise((resolve, reject) => {
      let text = "";
      request.on("data", chunk => {
        text += chunk;
        if (text.length > 1_000_000) request.destroy(new Error("Request body too large"));
      });
      request.once("end", () => resolve(text));
      request.once("error", reject);
      request.once("aborted", () => reject(new Error("Request body aborted")));
    });
    let payload;
    try {
      payload = body ? JSON.parse(body) : {};
    } catch {
      response.writeHead(400, jsonHeaders());
      response.end(JSON.stringify({ error: "Ungültige Anfrage." }));
      return;
    }
    const result = await handler(payload);
    if (result !== null) sendJson(response, result);
  } catch (error) {
    respondError(response, error);
  }
}

// ---------------------------------------------------------------------------
// Auth-/Account-Handler (nur aktiv bei HELMUT_AUTH_MODE=accounts)
// ---------------------------------------------------------------------------

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    politicianId: user.politicianId || null,
    active: user.active !== false
  };
}

function requireRoleOr403(response, user, roles) {
  if (auth.requireRole(user, roles)) return true;
  response.writeHead(user ? 403 : 401, jsonHeaders());
  response.end(JSON.stringify({ error: user ? "Keine Berechtigung." : "Anmeldung erforderlich." }, null, 2));
  return false;
}

const OP03_COOKIE_TTL = 24 * 60 * 60;

async function bestaetigeOp03Aufnahme(user) {
  try {
    const mandate = user.role === "abgeordneter" ? [user.politicianId]
      : (await accounts.assignmentsForUser(user.id)).map(row => row.politicianId);
    if (!mandate.length || new Set(mandate).size !== mandate.length) return null;
    const now = new Date();
    const tag = briefingFrische.berlinTagKey(now);
    const speicher = require("./lib/helmut/briefing-speicher");
    const bindungen = [];
    for (const id of mandate.sort()) {
      const userId = tenantContext.requireTenantId(id, "OP-03-Aufnahme");
      const stored = await getProfile(userId);
      const profile = stored && mergeProfileDefaults(stored);
      if (profile?.id !== userId || profile.profileActive !== true || !validateProfile(profile).ready) return null;
      const profilHash = speicher.profilHash(profile);
      const { briefing } = await require("./lib/helmut/tagespaket-auslieferung").lese({ userId, profile, tag, now });
      const stand = briefing?.paketStatus;
      if (stand?.tag !== tag || stand.zustand !== "gespeichert" || stand.vollstaendig !== true
          || stand.quittungGebunden !== true || briefing.gespeicherterNachweis?.profilHash !== profilHash) return null;
      bindungen.push([userId, profilHash]);
    }
    return speicher.hash(bindungen);
  } catch { return null; }
}

function op03Transition(actor) {
  const runtime = op03Runtime.createRuntime();
  const storage = require("./lib/helmut/storage");
  const checked = (operation) => async (...args) => {
    if (actor) await accounts.confirmOp03Admin(actor);
    return operation(...args);
  };
  return createAccountTransition({
    confirmEnrollment: bestaetigeOp03Aufnahme,
    readAuthStore: checked(storage.readAuthStore),
    mutateAuthStore: actor ? (change, options = {}) => storage.mutateAuthStore((store) => {
      accounts.requireCurrentOp03Admin(store, actor);
      return change(store);
    }, options.fields ? { ...options, fields: [...new Set([...options.fields, "users", "sessions"])] } : options)
      : storage.mutateAuthStore,
    requestAdmin: checked(runtime.requestAdmin),
    supabaseAuth: {
      ...runtime.auth,
      provision: checked(runtime.auth.provision),
      issueRecovery: checked(runtime.auth.issueRecovery)
    }
  });
}

function handleAuthLogin(request, response, url) {
  if (!allowRate(request, "login", 10, 15 * 60 * 1000)) {
    return sendTooManyRequests(response, "Zu viele Loginversuche. Bitte später erneut.");
  }
  return handleJson(request, response, async (body) => {
    const email = accounts.normalizeEmail(body.email);
    const password = String(body.password || "");
    // Erst beim ratenbegrenzten Anmeldeauftrag vorbereiten, niemals beim Lesen
    // der Seite, ihrer Dateien, einer Session oder eines Cronendpunkts.
    try { await accounts.ensureAdminSeed(); }
    catch { return sendAuthUnavailable(response); }
    const user = await accounts.getUserByEmailRaw(email);
    if (user?.active !== false && canUseGoTrue(user)) {
      let result;
      try {
        result = await auth.signInOp03(user, password);
      } catch (error) {
        if (!(error instanceof Op03AuthError) || ![400, 401, 403, 422].includes(error.status)) {
          return sendAuthUnavailable(response);
        }
      }
      if (!result) {
        response.writeHead(401, jsonHeaders());
        response.end(JSON.stringify({ error: "E-Mail oder Passwort ist nicht korrekt." }));
        return null;
      }
      response.writeHead(200, jsonHeaders({ "Set-Cookie": auth.sessionCookieHeader(result.cookie, OP03_COOKIE_TTL) }));
      response.end(JSON.stringify({ ok: true, user: publicUser(result.user) }));
      return null;
    }
    // Generische Antwort: keine Unterscheidung zwischen "kein Nutzer", "deaktiviert"
    // oder "falsches Passwort" (kein User-Enumeration). SICHERHEIT: verifyPassword wird
    // IMMER aufgerufen (auch ohne/deaktivierten Nutzer, dann gegen einen Dummy-Salt) —
    // sonst waere "deaktiviert"/"kein Nutzer" per Timing vom scrypt-Aufwand unterscheidbar,
    // obwohl die Antwort absichtlich identisch ist.
    const passwordOk = accounts.verifyPassword(password, user);
    if (!user || user.active === false || !passwordOk) {
      await accounts.recordAudit({ action: "auth.login.failed", actorEmail: email, ip: auth.clientIp(request) });
      response.writeHead(401, jsonHeaders());
      response.end(JSON.stringify({ error: "E-Mail oder Passwort ist nicht korrekt." }, null, 2));
      return null;
    }
    // Ein erfolgreicher Login ist EINE einzige atomare Kontospeicher-Mutation
    // (Session + Login-Statistik + Audit) statt drei getrennter CAS-Zyklen —
    // sonst haengt der Login am grossen Auth-Blob (siehe accounts.loginUser).
    const { token, ttlSeconds } = await accounts.loginUser(user.id, {
      ip: auth.clientIp(request),
      userAgent: request.headers["user-agent"] || "",
      email: user.email
    }, user);
    response.writeHead(200, jsonHeaders({ "Set-Cookie": auth.sessionCookieHeader(token, ttlSeconds) }));
    response.end(JSON.stringify({ ok: true, user: publicUser(user) }, null, 2));
    return null;
  });
}

async function handleAuthLogout(request, response) {
  const token = auth.readCookie(request, auth.SESSION_COOKIE);
  if (token.startsWith(SESSION_PREFIX) && op03Runtime.configured()) {
    try { await auth.logoutOp03(token); }
    catch { return sendAuthUnavailable(response); }
  } else if (token && !token.startsWith(SESSION_PREFIX)) {
    await accounts.destroySession(token);
  }
  response.writeHead(200, jsonHeaders({ "Set-Cookie": auth.clearSessionCookieHeader() }));
  response.end(JSON.stringify({ ok: true }, null, 2));
}

// ---------------------------------------------------------------------------
// Invite-/Passwort-Flow (Umsetzungsnotiz §6)
// ---------------------------------------------------------------------------

// Basis-URL fuer oeffentliche Links (Invite/Reset). Vorrang: explizite Env
// (HELMUT_PUBLIC_URL), auf Deployments der kanonische Host, lokal der Request-Host.
// SICHERHEIT (Reset-Link-Poisoning): Host-/x-forwarded-host-Header sind vom
// Anfragenden spoofbar — wer sie in den Link uebernimmt, laesst einen Angreifer
// per request-reset Links mit SEINEM Host erzeugen (Token-Exfiltration, sobald
// Mail-Versand aktiv ist). Auf echten Deployments deshalb NIE dem Header vertrauen.
function publicBaseUrl(request) {
  const envBase = String(process.env.HELMUT_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (envBase) return envBase;
  const httpsDeploy = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NODE_ENV === "production");
  if (httpsDeploy && canonicalHost) return `https://${canonicalHost}`;
  const host = String(request.headers.host || "").split(",")[0].trim();
  return host ? `http://${host}` : "";
}

function passwordSetUrl(request, token) {
  return `${publicBaseUrl(request)}/passwort-setzen?token=${encodeURIComponent(token)}`;
}

// ─── BEFUND 02.09. (adversariale Analyse, bestätigt): Kontokennung ──────────
// `accounts.createUser` setzt `politicianId` NUR für die Rolle "abgeordneter"
// (accounts.js:176-180); `updateUser` setzt sie bei jeder anderen Rolle hart auf
// null. Die Mandatsbindung eines Referenten liegt ausschließlich in den
// Zuweisungen. Die vier Mailaufrufer reichten bisher allein `user.politicianId`
// durch — ein Referent mit ECHTER Dienstadresse, der einem synthetischen Mandat
// zugewiesen ist, erzeugte damit einen Vorgang mit kennung="" und realer
// Adresse: der Riegel stufte ihn als BEFUND_REAL ein und ließ die Einladungs-
// bzw. Reset-Mail durch.
//
// Diese Auflösung ist bewusst FAIL-CLOSED und ändert den realen Mailweg nicht:
//   * ist `user.politicianId` gesetzt, bleibt sie die Kennung — unverändert;
//   * ist sie leer, gewinnt eine SYNTHETISCHE Zuweisung, falls es eine gibt;
//   * gibt es nur reale Zuweisungen, bleibt es beim bisherigen Verhalten.
// Es kann also nur ein Vorgang STRENGER werden, nie lockerer.
async function kontoKennung(user) {
  const eigene = (user && user.politicianId) || "";
  if (eigene) return eigene;
  let zuweisungen = [];
  try {
    zuweisungen = await accounts.assignmentsForUser((user && user.id) || "");
  } catch {
    // Ein Lesefehler darf keinen Kontoweg blockieren; er lässt die Kennung leer.
    return "";
  }
  const synthetisch = (Array.isArray(zuweisungen) ? zuweisungen : [])
    .map((e) => (e && e.politicianId) || "")
    .find((id) => mandatsklasse.istSynthetischeKennung(id));
  return synthetisch || "";
}

// Einladung erzeugen + Zustellung versuchen. Solange kein Mail-Dienst existiert
// (Domain folgt), traegt die Antwort den Link fuer den Admin-Kopierweg (§6 Interim)
// und einen ehrlichen mail.sent-Status — es wird NIE stillschweigend "gesendet".
async function issueInvite(request, user) {
  const { token, expiresAt } = await accounts.createPasswordToken(user.id, "invite");
  const inviteUrl = passwordSetUrl(request, token);
  const mailContent = inviteMail.buildInviteMail({ name: user.name, inviteUrl });
  const mail = await inviteMail.sendAccessMail(
    { to: user.email, ...mailContent },
    { kennung: await kontoKennung(user) }
  );
  return { inviteUrl, expiresAt, mail };
}

function op03ResetBase(request) {
  const configured = process.env.HELMUT_PUBLIC_URL;
  // Die Host-Kopfzeile ist kein Vertrauensanker für einen Recovery-Link.
  if (op03Runtime.hostedConfigured()) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" && (configured === url.origin || configured === url.origin + "/")
          && !url.port && url.hostname.includes(".") && !require("node:net").isIP(url.hostname)
          && !/\.(?:localhost|local|internal)$/i.test(url.hostname)) return url.origin;
    } catch { /* Fehlende oder ungültige Betreiberadresse. */ }
    throw accounts.httpError(503, "Die bestätigte HTTPS-Adresse für den Passwort-Link fehlt.");
  }
  if (configured) return localBase(configured);
  if (["127.0.0.1", "::ffff:127.0.0.1"].includes(request?.socket?.localAddress)) {
    return localBase("http://127.0.0.1:" + request.socket.localPort);
  }
  throw accounts.httpError(503, "Lokale Adresse für den Passwort-Link fehlt.");
}

function op03ResetUrl(base, issued, purpose = "reset") {
  const url = new URL("/passwort-setzen", base);
  const seal = purpose === "invite" ? sealPendingEnrollment : sealActiveRecovery;
  const token = seal(issued, process.env.HELMUT_OP03_COOKIE_KEY);
  // Fragmente bleiben beim Laden der Seite im Browser. Die Prüfung sendet
  // den geheimen Link ausschließlich im Anfragekörper, nie als URL-Parameter.
  url.hash = new URLSearchParams({ token }).toString();
  return url.href;
}

function op03MailResetBase() {
  if (!op03Runtime.configured() || !inviteMail.isMailConfigured()) return null;
  if (op03Runtime.localConfigured() && String(process.env.HELMUT_MAIL_TRANSPORT || "").trim().toLowerCase() !== "mailpit") return null;
  try { return op03ResetBase(); } catch { return null; }
}

async function darfOp03MailSenden(user) {
  const { erlaubt } = require("./lib/helmut/kommunikationsriegel").pruefe({
    kanal: "einladung", kennung: await kontoKennung(user), empfaenger: user.email
  });
  return erlaubt === true;
}

async function zustellenOp03Reset(user, base, renewExpired = false) {
  if (!await darfOp03MailSenden(user)) return { sent: false };
  const issued = await op03Transition().issueActiveRecovery({ accountId: user.id, renewExpired });
  const resetUrl = op03ResetUrl(base, issued);
  return inviteMail.sendAccessMail(
    { to: user.email, ...inviteMail.buildResetMail({ name: user.name, resetUrl }) },
    { kennung: await kontoKennung(user) }
  );
}

async function zustellenOp03Enrollment(user, base, transition = op03Transition(), renewExpired = false) {
  const purpose = "invite";
  if (renewExpired && !await darfOp03MailSenden(user)) return null;
  const issued = await transition.issueEnrollment({ accountId: user.id, renewExpired });
  const inviteUrl = op03ResetUrl(base, issued, purpose);
  const mail = op03MailResetBase() === base ? await inviteMail.sendAccessMail(
    { to: user.email, ...inviteMail.buildInviteMail({ name: user.name, inviteUrl }) },
    { kennung: await kontoKennung(user) }
  ) : { sent: false, reason: "op03-kopierlink" };
  return { ok: true, purpose, inviteUrl, expiresAt: issued.expiresAt, mail };
}

// POST /api/auth/set-password — { token, password }: Token pruefen (gueltig,
// unbenutzt, nicht abgelaufen), Passwort setzen, Status aktiv, direkt einloggen.
function handleAuthSetPassword(request, response) {
  if (!allowRate(request, "set-password", 10, 15 * 60 * 1000)) {
    return sendTooManyRequests(response);
  }
  return handleJson(request, response, async (body) => {
    const token = String(body.token || "").trim();
    if (!token) throw accounts.httpError(400, "Token ist erforderlich.");
    const password = String(body.password || "");
    const enrollment = isPendingEnrollmentToken(token);
    if (enrollment || isActiveRecoveryToken(token)) {
      const open = enrollment ? openPendingEnrollment : openActiveRecovery;
      const recovery = op03Runtime.configured() && open(token, process.env.HELMUT_OP03_COOKIE_KEY);
      if (!recovery) throw accounts.httpError(410, "Der Link ist abgelaufen oder wurde bereits verwendet.");
      const transition = op03Transition();
      if (enrollment) await transition.complete({ ...recovery, password, sealedEnrollment: true });
      else await transition.completeActiveRecovery({ ...recovery, password });
      // Nur eine neue GoTrue-Anmeldung kann die neue Sitzungsepoche erfüllen.
      // Ein Fehler beim Login macht ein bereits gesetztes Passwort nicht rückgängig.
      const user = await accounts.getUserByIdRaw(recovery.accountId).catch(() => null);
      const signedIn = user ? await auth.signInOp03(user, password).catch(() => null) : null;
      const cookie = signedIn ? auth.sessionCookieHeader(signedIn.cookie, OP03_COOKIE_TTL) : auth.clearSessionCookieHeader();
      response.writeHead(200, jsonHeaders({ "Set-Cookie": cookie }));
      response.end(JSON.stringify({ ok: true, authenticated: Boolean(signedIn) }));
      return null;
    }
    const { user, token: sessionToken, ttlSeconds } = await accounts.setPasswordAndCreateSession(token, password, {
      ip: auth.clientIp(request),
      userAgent: request.headers["user-agent"] || ""
    });
    response.writeHead(200, jsonHeaders({ "Set-Cookie": auth.sessionCookieHeader(sessionToken, ttlSeconds) }));
    response.end(JSON.stringify({ ok: true, user: publicUser(user) }, null, 2));
    return null;
  });
}

// Zustellung eines ANONYM angeforderten Reset-/Invite-Links. Laeuft bewusst
// NACH der Antwort (siehe lib/helmut/reset-timing.js): Token schreiben, Mail
// uebergeben, Audit schreiben — genau die drei Schritte, die den Treffer-Zweig
// frueher messbar langsamer machten als den Not-Found-Zweig.
// Der Request wird NICHT mitgereicht: alles, was von ihm gebraucht wird (Basis-URL,
// IP), ist beim Start bereits ausgelesen.
async function zustellenAnonymerReset(user, kontext) {
  const purpose = user.passwordHash ? "reset" : "invite";
  // Wirft z. B. bei gesperrtem Status — der Aufrufer verschluckt das; nach aussen
  // ist der Fall ohnehin von jedem anderen nicht unterscheidbar.
  const issued = await accounts.createPasswordToken(user.id, purpose);
  const linkUrl = `${kontext.basisUrl}/passwort-setzen?token=${encodeURIComponent(issued.token)}`;
  const mailContent = purpose === "reset"
    ? inviteMail.buildResetMail({ name: user.name, resetUrl: linkUrl })
    : inviteMail.buildInviteMail({ name: user.name, inviteUrl: linkUrl });
  const versandBefund = await inviteMail.sendAccessMail(
    { to: user.email, ...mailContent },
    { kennung: await kontoKennung(user) }
  );
  // Nur feste Grundcodes im internen Audit, niemals SMTP-Antworten oder Zugangsdaten.
  const bekannteGruende = [
    ...Object.values(require("./lib/helmut/mail-transport").GRUND),
    ...Object.values(require("./lib/helmut/kommunikationsriegel").GRUND)
  ];
  const fehlerGrund = versandBefund?.sent !== true && bekannteGruende.includes(versandBefund?.reason)
    ? ` · grund=${versandBefund.reason}` : "";
  await accounts.recordAudit({
    action: "password.reset-requested", userId: user.id, ip: kontext.ip,
    politicianId: await kontoKennung(user),
    detail: `${user.email} · versand=${versandBefund && versandBefund.sent === true ? "ja" : "nein"}${fehlerGrund}`
  });
}

// POST /api/auth/request-reset — { email }: antwortet IMMER generisch mit 200
// (keine User-Enumeration). Eingeladene ohne Passwort bekommen erneut einen
// Invite-Link (7 Tage), alle anderen einen Reset-Link (1 Stunde).
//
// SICHERHEIT (Timing-Seitenkanal, Sprint 2026-08-01): fuer ANONYME Anfragen ist
// nicht nur die Antwort, sondern auch die Antwortzeit unabhaengig davon, ob die
// Adresse existiert. Zwei unabhaengige Massnahmen, Begruendung und verworfene
// Alternativen: lib/helmut/reset-timing.js.
//   1. Token, Mailversand und Audit-Write liegen nicht mehr im Antwortpfad,
//      sondern laufen als Hintergrundarbeit derselben Anfrage. Bis zur Antwort
//      leisten beide Zweige exakt dieselbe Arbeit (ein Lesezugriff).
//   2. Die Antwort verlaesst den Server nur auf einem festen Zeitgitter.
// Die Hintergrundarbeit wird NACH dem Schreiben der Antwort abgewartet — die
// Nachricht geht also unveraendert raus, sie beeinflusst nur nicht mehr, wann
// der Client antwortet. Der eingeloggte BESITZER-Pfad ("Passwort aendern")
// bleibt unveraendert synchron: wer eine gueltige Sitzung fuer genau dieses
// Konto hat, kennt dessen Existenz bereits — dort ist nichts zu enumerieren.
function handleAuthRequestReset(request, response) {
  if (!allowRate(request, "request-reset", 5, 15 * 60 * 1000)) {
    return sendTooManyRequests(response);
  }
  const beginn = Date.now();
  return handleJson(request, response, async (body) => {
    const email = accounts.normalizeEmail(body.email);
    const generic = { ok: true, hinweis: "Wenn die Adresse existiert, wurde ein Link erstellt." };
    // Besitzer-Erkennung VOR jeder Kontoabfrage (kostet fuer alle Anfragen gleich viel).
    const ctx = email ? await auth.getAuthContext(request).catch(() => null) : null;
    const user = email ? await accounts.getUserByEmailRaw(email).catch(() => null) : null;
    const isOwner = Boolean(user && ctx?.user?.id === user.id);

    const activeOp03 = canUseGoTrue(user);
    if (isOwner && activeOp03) {
      const base = op03MailResetBase();
      const mail = base ? await zustellenOp03Reset(user, base).catch(() => null) : null;
      return mail?.sent === true ? { ...generic, mail: { sent: true } } : generic;
    }
    if (isOwner && user.active !== false) {
      const purpose = user.passwordHash ? "reset" : "invite";
      let issued;
      try {
        issued = await accounts.createPasswordToken(user.id, purpose);
      } catch {
        // z. B. gesperrter Status: nach aussen identisch zur generischen Antwort.
        return generic;
      }
      const linkUrl = passwordSetUrl(request, issued.token);
      const mailContent = purpose === "reset"
        ? inviteMail.buildResetMail({ name: user.name, resetUrl: linkUrl })
        : inviteMail.buildInviteMail({ name: user.name, inviteUrl: linkUrl });
      const mail = await inviteMail.sendAccessMail(
    { to: user.email, ...mailContent },
    { kennung: await kontoKennung(user) }
  );
      await accounts.recordAudit({
        action: "password.reset-requested", userId: user.id, ip: auth.clientIp(request),
        politicianId: await kontoKennung(user),
        detail: `${user.email} · versand=${mail && mail.sent === true ? "ja" : "nein"}`
      });
      // Dem Besitzer ehrlich antworten: ohne Mail-Versand den Link direkt (Interim-
      // Kopierweg), mit Mail-Versand den Zustellstatus (Client zeigt den Toast).
      if (!mail.sent) return { ...generic, resetUrl: linkUrl, expiresAt: issued.expiresAt, mail };
      return { ...generic, mail: { sent: true } };
    }

    // ── Anonymer Zweig: ab hier ist JEDER Ausgang von aussen ununterscheidbar ──
    // Interim §6 + Review-Fixes: Solange kein Mail-Dienst existiert, kann ein anonym
    // erzeugter Token NIEMANDEN erreichen (Mail tot, Antwort bleibt generisch) — er
    // wuerde nur den einzigen Zustellweg zerstoeren (createPasswordToken invalidiert
    // offene Links, z. B. den vom Admin kopierten Einladungs-Link). Deshalb: ohne
    // Mail-Dienst erzeugen NUR eingeloggte Besitzer ("Passwort aendern") einen Token.
    const pendingOp03 = user?.op03Enrollment === true && user?.op03Transition?.phase === "pending";
    const op03Base = activeOp03 || pendingOp03 ? op03MailResetBase() : null;
    const zustellbar = Boolean(user && user.active !== false
      && (activeOp03 || user.op03Enrollment === true ? op03Base : inviteMail.isMailConfigured()));
    const versand = zustellbar
      ? resetTiming.starteHintergrundarbeit(() => activeOp03
        ? zustellenOp03Reset(user, op03Base, true)
        : pendingOp03 ? zustellenOp03Enrollment(user, op03Base, undefined, true)
          : zustellenAnonymerReset(user, { basisUrl: publicBaseUrl(request), ip: auth.clientIp(request) }))
      : null;
    await resetTiming.warteBisFreigabe(beginn);
    sendJson(response, generic);
    // NACH der Antwort: die Funktionsinstanz bleibt bis zum Abschluss des Versands
    // am Leben, damit die Entkopplung keine Nachricht kostet.
    if (versand) await versand;
    return null;
  });
}

// GET /api/auth/password-token?token=… — Zustand fuer die /passwort-setzen-Seite.
// Bewusst minimal (nur gueltig/Zweck): keine E-Mail, kein Name, kein Kontostatus.
function handleAuthPasswordToken(request, response, url) {
  if (!allowRate(request, "password-token", 30, 15 * 60 * 1000)) {
    return sendTooManyRequests(response);
  }
  if (request.method === "POST") {
    return handleJson(request, response, async (body) => {
      const enrollment = isPendingEnrollmentToken(body?.token);
      const open = enrollment ? openPendingEnrollment : openActiveRecovery;
      const recovery = open(body?.token, process.env.HELMUT_OP03_COOKIE_KEY);
      if (!recovery) return { valid: false, purpose: null };
      try {
        const transition = op03Transition();
        return enrollment ? await transition.inspectEnrollment(recovery) : await transition.inspectActiveRecovery(recovery);
      } catch {
        return { valid: false, purpose: null };
      }
    });
  }
  return handleAsync(response, async () => {
    const token = String(url.searchParams.get("token") || "").trim();
    const check = await accounts.inspectPasswordToken(token);
    return { valid: check.valid === true, purpose: check.valid ? check.purpose : null };
  });
}

function sendAuthUnavailable(response) {
  console.error("Kontenablage fuer die Anmeldung nicht erreichbar");
  response.writeHead(503, jsonHeaders({ "Retry-After": "30" }));
  response.end(JSON.stringify({ reason: "auth-unavailable", error: "Die Anmeldung ist vorübergehend nicht erreichbar. Bitte versuchen Sie es später erneut." }));
  return null;
}

async function handleAuthSession(response, authUser, token, op03Cookie) {
  if (!authUser) {
    response.writeHead(200, jsonHeaders());
    response.end(JSON.stringify({ authenticated: false }, null, 2));
    return;
  }
  // Rollende Verlaengerung bei jedem App-Start: Session + Cookie auffrischen,
  // damit man angemeldet bleibt, bis man sich aktiv abmeldet.
  // authUser wurde zuvor frisch geprueft. Verlaengerung und Profilauswahl sind
  // danach unabhaengig; die Antwort wartet weiterhin auf beide Ergebnisse.
  // Promise.all beobachtet beide Pfade sofort, auch wenn einer fehlschlaegt.
  const [extraHeaders, { allowed, profiles }] = await Promise.all([
    (async () => {
      try {
        if (op03Cookie) return { "Set-Cookie": auth.sessionCookieHeader(op03Cookie, OP03_COOKIE_TTL) };
        const ttlSeconds = token ? await accounts.extendSession(token) : null;
        return ttlSeconds ? { "Set-Cookie": auth.sessionCookieHeader(token, ttlSeconds) } : {};
      } catch (error) {
        console.error("Session-Verlängerung fehlgeschlagen", error);
        return {};
      }
    })(),
    (async () => {
      const allowed = await auth.getAllowedPoliticianIds(authUser);
      const profiles = await listAllowedProfiles(authUser, allowed);
      return { allowed, profiles };
    })()
  ]);
  response.writeHead(200, jsonHeaders(extraHeaders));
  response.end(JSON.stringify({
    authenticated: true,
    user: publicUser(authUser),
    allowedPoliticians: allowed,
    profiles
  }, null, 2));
}

// Mandate, die ein Nutzer auswaehlen darf (fuer den Profil-Switcher im Frontend).
// Admin (allowed === "all"): genau EIN Bulk-Read des Profilbestands statt eines
// seriellen N+1-Pfads (ein getProfile pro Mandat). Bei ~500 Profilen waren das
// ~500 einzelne Datenbank-Roundtrips im Session-Endpunkt — laenger als das
// 6-s-Fenster des Clients, die App blieb nach dem Login haengen. Der Bestand ist
// unveraendert: gespeicherte Profile plus abgeordneten-Zuweisungen ohne Profil.
// In die Antwort gelangen weiterhin ausschliesslich { id, name }.
async function listAllowedProfiles(user, allowed) {
  if (allowed === "all") {
    const [fullProfiles, users] = await Promise.all([listFullProfiles(), accounts.listUsers()]);
    const result = [];
    const seen = new Set();
    for (const profile of fullProfiles) {
      if (!profile || !profile.id || seen.has(profile.id)) continue;
      seen.add(profile.id);
      result.push({ id: profile.id, name: profile.fullName || readableNameFromId(profile.id) });
    }
    // Abgeordnete mit zugewiesenem Mandat, aber (noch) ohne gespeichertes Profil:
    // derselbe Bestand wie zuvor ueber allKnownPoliticianIds.
    for (const entry of users) {
      if (entry.role === "abgeordneter" && entry.politicianId && !seen.has(entry.politicianId)) {
        seen.add(entry.politicianId);
        result.push({ id: entry.politicianId, name: readableNameFromId(entry.politicianId) });
      }
    }
    return result;
  }
  const ids = Array.isArray(allowed) ? allowed : [];
  const result = [];
  for (const id of ids) {
    const profile = await getProfile(id);
    result.push({ id, name: profile?.fullName || readableNameFromId(id) });
  }
  return result;
}

async function defaultPoliticianIdForUser(user, allowed) {
  // SaaS-Datenleck-Schutz: KEIN stiller Fallback auf ein fremdes
  // Mandat) für Account-Nutzer. Wer kein gültiges eigenes/zugewiesenes Mandat hat,
  // bekommt null -> der Aufrufer liefert einen klaren Fehler statt fremder Daten.
  if (user.role === "abgeordneter") return user.politicianId || null;
  if (Array.isArray(allowed) && allowed.length) return allowed[0];
  // NUR Admin (allowed==="all") darf mangels Auswahl auf ein beliebiges ECHTES
  // Mandat fallen — Admins sind für alle Mandate berechtigt. Referent/Demo OHNE
  // Zuweisung bekommt KEIN Mandat (null) -> klarer Fehler statt fremder Daten.
  if (allowed === "all") {
    const users = await accounts.listUsers();
    // Deterministisch (alphabetisch nach Mandats-ID) statt "erster Treffer in
    // Speicher-Reihenfolge" — die Auswahl ist eine Admin-Bequemlichkeit, kein
    // implizites Standardmandat, und darf nicht von Insertion-Order abhaengen.
    const mandateIds = users
      .filter((entry) => entry.role === "abgeordneter" && entry.politicianId)
      .map((entry) => entry.politicianId)
      .sort();
    return mandateIds.length ? mandateIds[0] : null;
  }
  return null;
}

// Sprint 8: read-only Zusammenstellung des Quellenarchitektur-Admin-Reports (macht Sprint
// 4/5/7 sichtbar). Rein LESEND, defensiv: jeder Fehler -> null -> der Client rendert die
// Sektion einfach nicht (Alt-Admin unveraendert). Struktur aus dem Code-Modell; Metriken aus
// Bestandsdaten (raw_documents/llm_usage). Fehlen Daten, markiert der Report sie EHRLICH als
// „nicht verfügbar" — es werden KEINE Zahlen erfunden. Keine DB-Aenderung, kein KI-Call.
async function buildSourceArchitectureReport(mandateProfiles = []) {
  try {
    const { buildFullModel } = require("./lib/helmut/quellenarchitektur");
    const { computeGlobalActivation } = require("./lib/helmut/quellenarchitektur/profile-packages");
    const qw = require("./lib/helmut/quellenarchitektur/quality-watchdog");
    const ar = require("./lib/helmut/quellenarchitektur/admin-report");
    const kandidaten = require("./lib/helmut/quellenarchitektur/seeds/landesmodule-kandidaten");
    const storageMod = require("./lib/helmut/storage");
    const expectedModel = buildFullModel();
    const installedRows = await storageMod.listSourceArchitectureRows().catch(() => null);
    // Der installierte Bestand ist die Datenbank. Neue Code-Seeds sind nur das Soll.
    const M = { ...expectedModel,
      publishers: installedRows?.publishers || [], retrievalPaths: installedRows?.retrievalPaths || [],
      packages: installedRows?.packages || [], packagePaths: installedRows?.packagePaths || [] };
    const profiles = Array.isArray(mandateProfiles) ? mandateProfiles : [];
    const activation = computeGlobalActivation({ packages: M.packages, packagePaths: M.packagePaths, retrievalPaths: M.retrievalPaths, profiles });
    // Beide Bestandsdaten-Reads PARALLEL (nicht sequenziell), je defensiv -> [] bei Fehler.
    // F2: die Abrufweg-Telemetrie kommt als dritte, rein lesende Quelle dazu. Ein Lesefehler
    // fuehrt NICHT zu erfundenen Werten, sondern zu `pathTelemetry: false` (kein stilles Gruen).
    const [rawDocs, llmUsage, telemetry] = await Promise.all([
      storageMod.listRawDocuments({ days: 30, limit: 800 }).then((r) => r || []).catch(() => []),
      storageMod.getLlmUsage(null, 2000).then((r) => r || []).catch(() => []),
      storageMod.listSourceCrawlTelemetry({ days: 7, limit: 12000 }).then((r) => r || null).catch(() => null)
    ]);
    const now = Date.now();
    const quality = qw.buildQualityReport({
      catalog: { retrievalPaths: M.retrievalPaths, packages: M.packages, packagePaths: M.packagePaths },
      activation, rawDocs, koSourceLinks: [], dedupDocuments: [], profiles, llmUsage, telemetry, signals: {}, now
    });
    const report = ar.buildSourceAdminReport({ catalog: M, activation, qualityReport: quality, now,
      newTablesMigrated: Boolean(installedRows), candidateReadiness: kandidaten.readinessByGeography() });
    report.datengrundlage = installedRows ? "relationale_quellentabellen" : "nicht_verfuegbar";
    if (!installedRows) report.migration.note = "Der installierte Quellenkatalog ist nicht lesbar; keine Bestandszahlen verfügbar.";

    // Quellenmodus (off/shadow/on) + relationaler Plan-Vergleich. EHRLICH: ohne erreichbare
    // relationale Tabellen wird das als nicht verfügbar markiert (keine erfundenen Zahlen).
    try {
      const sm = require("./lib/helmut/quellenarchitektur/source-mode");
      const modus = sm.sourceMode();
      const [rows, legacySources] = await Promise.all([
        Promise.resolve(installedRows),
        storageMod.getSources().catch(() => [])
      ]);
      if (rows && Array.isArray(rows.retrievalPaths) && rows.retrievalPaths.length) {
        const plan = sm.buildRelationalCrawlPlan({
          retrievalPaths: rows.retrievalPaths, packages: rows.packages,
          packagePaths: rows.packagePaths, profiles, legacySources
        });
        const vergleich = sm.comparePlans({ legacySources, relationalPlan: plan });
        const letzterShadowLauf = await storageMod.getSourceModeShadowLastRun().catch(() => null);
        report.quellenmodus = {
          modus,
          letzterShadowLauf,
          datenquelle: "relationale Production-Tabellen",
          alterPlan: { quellen: vergleich.quellenzahl.alt },
          relationalerPlan: plan.stats,
          aktivierung: plan.aktivierung,
          abweichungen: {
            fehlendImRelationalen: vergleich.fehlendImRelationalen,
            zusaetzlichImRelationalen: vergleich.zusaetzlichImRelationalen,
            doppelteImAltkatalog: vergleich.doppelteImLegacy.length
          },
          defekteWege: plan.defekt.map((d) => d.id),
          landesmodulGesperrt: plan.ausgeschlossen.filter((a) => /landesmodul/.test(a.grund)).length,
          manuellGesperrt: plan.ausgeschlossen.filter((a) => /manuell-gesperrt/.test(a.grund)).length,
          // Landesmodul-Wahrheit für den Betrieb: welches Land ist freigegeben, welche Wege
          // laufen dadurch, und welche davon sind MEHRLÄNDRIG (liefern also auch Inhalte eines
          // nicht freigegebenen Landes). Ohne diese Zeile liesse sich "nur Berlin läuft"
          // behaupten, obwohl über rbb24 auch Brandenburg-Inhalte ankommen.
          landesmodule: plan.landesmodule,
          hinweis: modus === "off"
            ? "Modus off: alter Katalog ist aktive Quellenwahrheit; relationaler Plan nur Vorschau/Vergleich."
            : modus === "shadow"
              ? "Modus shadow: alter Katalog aktiv; relationaler Plan wird parallel verglichen, nichts davon sichtbar."
              : "Modus on (CUTOVER): relationale DB ist aktive Quellenwahrheit, alter Katalog ist Fallback."
        };
      } else {
        report.quellenmodus = { modus, datenquelle: null, hinweis: "Relationale Tabellen nicht erreichbar/konfiguriert — Plan-Vergleich nicht verfügbar (keine erfundenen Kennzahlen)." };
      }
    } catch (error) {
      report.quellenmodus = { modus: null, datenquelle: null, hinweis: `Quellenmodus-Report fehlgeschlagen: ${String(error && error.message || "").slice(0, 120)}` };
    }
    return report;
  } catch (_) { return null; }
}

// --- Admin-Konfigurations-Diagnose (System & Sicherheit) ---------------------
// Feste Liste nicht geheimer Modus- und Limitvariablen für die Betriebsdiagnose.
// Die Anzeige zeigt wirksame Werte, etwa zum Dokumentieren eines Rückwegs.
//  - KEINE Parameter von aussen (kein Variablenname aus Request/Query -> keine
//    beliebige Env-Abfrage moeglich; die Whitelist ist eingefroren),
//  - niemals Schluessel/Tokens/URLs (die 7 Namen sind reine Modus-/Zahlwerte),
//  - Werte werden NIE geloggt — sie erscheinen ausschliesslich im Payload von
//    /api/admin/overview (requireRoleOr403 "admin" + Tenant-Gate wie die gesamte
//    Admin-Oberflaeche; keine neue/oeffentliche Route),
//  - Wert-Anzeige auf 40 Zeichen gekappt (zusaetzliche Leitplanke, falls jemand
//    versehentlich einen langen Wert in eine dieser Variablen legt).
const HELMUT_CONFIG_DIAGNOSE_WHITELIST = Object.freeze([
  Object.freeze({ name: "HELMUT_UNDERSTANDING_GATE", codeDefault: "off — Gate wird nie aufgerufen" }),
  Object.freeze({ name: "HELMUT_PARDOK_DISPATCH", codeDefault: "off — 0 Items (inert)" }),
  // KORREKTUR 2026-08-08 (OP-30): hier stand "unbegrenzt (Infinity)". Das war seit dem
  // Budget-Rollout falsch und in einer Kostenanzeige die gefaehrlichste Richtung des Irrtums:
  // der Code faellt NICHT auf "kein Limit" zurueck, sondern fail-closed auf das Schutzlimit
  // (storage.js LLM_LIMIT_FALLBACK = 50).
  Object.freeze({ name: "HELMUT_MAX_LLM_CALLS_PER_DAY", codeDefault: "50 — Schutzlimit, fail-closed (nicht unbegrenzt)" }),
  Object.freeze({ name: "HELMUT_V3_STORE", codeDefault: "aus — V3-Read/Understanding inaktiv" }),
  Object.freeze({ name: "HELMUT_SCORING_MODE", codeDefault: "off — Alt-Ranking byte-identisch" }),
  Object.freeze({ name: "HELMUT_V3_SHADOW_COMPARE", codeDefault: "aus — live nicht verdrahtet" }),
  Object.freeze({ name: "HELMUT_PROFILE_DB_MODE", codeDefault: "aus — Profile Blob-only" }),
  Object.freeze({ name: "HELMUT_PROFILE_DB_EXCLUSIVE", codeDefault: "aus — Dual Write (Blob + SQL); an: relational-only, kein Blob-Write" })
]);

function buildHelmutConfigDiagnose(env = process.env) {
  return HELMUT_CONFIG_DIAGNOSE_WHITELIST.map(({ name, codeDefault }) => {
    const raw = env ? env[name] : undefined;
    const gesetzt = raw != null && String(raw).trim() !== "";
    // Deployment-Flag-Ebene (helmut-flags.json, Präzedenz env > Datei > Default) sichtbar
    // machen: quelle sagt, WOHER der wirksame Wert kommt. Datei-Flags wirken nur auf die
    // echte Prozessumgebung — für injizierte Test-Envs bleibt die Datei-Ebene leer.
    const info = helmutFlags.flagInfo(name, env);
    return {
      name,
      gesetzt,
      wert: gesetzt ? String(raw).trim().slice(0, 40) : null,
      dateiWert: info.quelle === "datei" ? String(info.wert).slice(0, 40) : null,
      wirksam: info.wert != null ? String(info.wert).slice(0, 40) : null,
      quelle: info.quelle,
      codeDefault
    };
  });
}

async function buildAdminOverview() {
  let usage;
  const usageDeps = { readAuth: () => usage || (usage = readAuthStore({ fields: ["llmUsage"] })) };
  const [users, profiles, mandates, assignments, errors, audit, feedback, koCountTotal, statsToday, stats30d, crawlReport] = await Promise.all([
    accounts.listUsers(),
    listProfiles(),
    listFullProfiles(),
    accounts.listAssignments(),
    accounts.listSystemErrors(50),
    accounts.listAuditEvents(50),
    listFeedback(80),
    getKnowledgeObjectCount(),
    getAdminPeriodStats(1, usageDeps),
    getAdminPeriodStats(30, usageDeps),
    getAdminStatsCrawlReport()
  ]);
  const storage = getStorageStatus();
  const storeSummary = await getStoreSummary();
  // Offene Einladungen je Konto (§6): nur Zeiten, nie Token-Hashes — fuer die
  // Admin-Nutzerliste ("Einladung laeuft ab am …" + "erneut senden").
  const pendingInvites = await accounts.listPendingInvites().catch(() => ({}));
  const usersWithInvites = users.map((user) => ({ ...user, invite: pendingInvites[user.id] || null }));
  // Read-only, defensiv: der Quellenarchitektur-Report (Sprint 8). Fehler -> null.
  const sourceArchitecture = await buildSourceArchitectureReport(mandates);
  // Budget-Wahrheit (Phase 8): heutiger Stand im EXAKTEN Fenster des Budget-Gates
  // (UTC-Kalendertag) — Skips/Fehler getrennt, pro Pfad, pro Mandant, Limit/Rest.
  // Die 24h-Rolling-Statistik (stats.today) bleibt fuer Kostentrends bestehen.
  const llmBudget = await getLlmUsageBreakdownToday(null, usageDeps).catch(() => null);

  const userById = new Map(users.map((u) => [u.id, u.name || u.email]));
  const userByPoliticianId = new Map(users.filter((u) => u.politicianId).map((u) => [u.politicianId, u.name || u.email]));
  function addNames(s) {
    return { ...s, perUser: s.perUser.map((e) => ({ ...e, name: userById.get(e.userId) || userByPoliticianId.get(e.userId) || e.userId })) };
  }

  return {
    generatedAt: new Date().toISOString(),
    counts: {
      users: users.length,
      admins: users.filter((user) => user.role === "admin").length,
      abgeordnete: users.filter((user) => user.role === "abgeordneter").length,
      referenten: users.filter((user) => user.role === "referent").length,
      profiles: profiles.length,
      assignments: assignments.length,
      feedbackOpen: feedback.filter((item) => !item.done).length,
      knowledgeObjects: koCountTotal,
      activeLast7d: users.filter((user) => {
        const seen = user.lastSeenAt || user.lastLoginAt;
        return seen && (Date.now() - new Date(seen).getTime()) < 7 * 24 * 60 * 60 * 1000;
      }).length
    },
    users: usersWithInvites,
    profiles,
    mandates: mandates.map(adminMandateSummary),
    sourceArchitecture,
    assignments,
    feedback,
    stats: {
      today: addNames(statsToday),
      days30: addNames(stats30d)
    },
    crawlReport,
    system: {
      storage,
      store: storeSummary,
      ai: {
        enabled: isAiEnabled(),
        model: activeModelName()
      },
      llmBudget,
      push: pushStatus(),
      authMode: auth.authMode(),
      // Deploy-Identität (nur Anzeige, keine Secrets): Commit-SHA ist ohnehin öffentlich
      // in den Asset-URLs (?v=<sha>); Environment/Branch sind Betriebsmetadaten. Beantwortet
      // die Betreiberfrage „welche Version läuft gerade?" ohne neue Architektur/Endpoint.
      deploy: {
        version: ASSET_VERSION,
        commit: String(process.env.HELMUT_COMMIT_SHA || "").slice(0, 12) || null,
        branch: null,
        environment: process.env.NODE_ENV === "production" ? "production" : "development"
      },
      // Konfigurations-Diagnose (feste 7er-Whitelist, siehe buildHelmutConfigDiagnose).
      helmutConfig: buildHelmutConfigDiagnose()
    },
    recentErrors: errors,
    auditEvents: audit
  };
}

// Schlanke, read-only Sicht eines Mandatsprofils fuer den Admin. Keine Geheimnisse,
// nur die politisch/redaktionell relevanten Felder.
function adminMandateSummary(p = {}) {
  return {
    id: p.id,
    fullName: p.fullName || p.name || p.id,
    party: p.party || "",
    faction: p.faction || "",
    state: p.state || "",
    constituency: p.constituency || "",
    committees: Array.isArray(p.committees) && p.committees.length ? p.committees : (p.committee ? [p.committee] : []),
    focusTopics: p.focusTopics || [],
    relevantTopics: p.opportunityTopics || p.reportingTopics || [],
    ignoreTopics: p.ignoreTopics || [],
    communicationStyle: p.communicationStyle || "",
    tonality: p.tonality || "",
    keyAudiences: p.keyAudiences || [],
    noGoPhrases: p.noGoPhrases || p.noGoTopics || [],
    updatedAt: p.updatedAt || null,
    accountType: p.accountType || null,
    profileActive: p.profileActive !== false,
    // Profil-Validierung (reine Funktion, keine Zusatz-Reads): der Betreiber muss
    // pro Mandat sehen, ob das Profil fuer Matching/Briefing ausreichend ist.
    validierung: adminMandateValidierung(p),
    // Bundestags-Bereitschaft (ebenfalls reine Funktion): konkrete Blocker fuer
    // die Anzeige — nur Warnung, keine Sperre fuer Bestandsprofile.
    bereitschaft: adminMandateBereitschaft(p)
  };
}

function adminMandateBereitschaft(p) {
  try {
    const b = bewerteBundestagsprofil(p);
    if (!b.zutreffend) return { zutreffend: false };
    return {
      zutreffend: true,
      bereit: b.bereit,
      blocker: [
        ...b.fehlend.map((f) => `fehlt: ${f.feld}`),
        ...b.ungueltig.map((u) => `ungültig: ${u.feld} („${u.wert}")`),
        ...b.widersprueche.map((w) => `Widerspruch: ${w.feld}`)
      ],
      warnungen: b.warnungen.map((w) => w.feld)
    };
  } catch (_) {
    return null;
  }
}

function adminMandateValidierung(p) {
  try {
    const val = validateProfile(p);
    return {
      zustand: val.state,
      zustandLabel: val.stateLabel,
      bereit: val.ready,
      nutzbar: val.usable,
      deaktiviert: val.disabled,
      fehlendePflichtfelder: val.missingRequiredLabels || []
    };
  } catch (_) {
    return null;
  }
}

// --- Builder fuer die Admin-Leserouten (Admin-Neuaufbau 2026-07) -------------

// Für Admin-Leserouten den eingecheckten Ausgabezeitplan laden.
// Wenn er nicht lesbar ist, bleibt der Plan unbekannt.
const CRON_SCHEDULE_CONFIG = (() => {
  try { return require("./lib/helmut/zeitplan.json"); } catch (_) { return null; }
})();

// Tests können eine fehlende oder fehlerhafte Konfiguration simulieren.
function readCronSchedule(config = CRON_SCHEDULE_CONFIG) {
  const crons = config && Array.isArray(config.crons) ? config.crons : null;
  if (!crons) return null;
  return crons.map((entry) => ({
    path: String(entry.path || "").slice(0, 80),
    schedule: String(entry.schedule || "").slice(0, 40)
  }));
}

// GitHub-Actions-Waechter aus den Workflow-Dateien lesen (nicht hartkodieren):
// Ein UTC-Zeitplan im Repository allein kann eine externe Freigabe nicht belegen.
function readWorkflowWatchdog(rel) {
  try {
    const raw = fs.readFileSync(path.join(root, rel), "utf8");
    const activeLines = raw.split("\n").filter((line) => !/^\s*#/.test(line));
    const match = activeLines.join("\n").match(/cron:\s*["']?([0-9*\/,\- ]+)["']?/);
    const externeFreigabe = activeLines.some(line => /^\s*if:.*\bvars\.HELMUT_HEALTH_WATCH_ACTIVE\b/.test(line));
    return { verfuegbar: true, aktiv: match && externeFreigabe ? null : Boolean(match),
      zeitplanUtc: match ? match[1].trim() : null, quelle: rel };
  } catch (_) {
    return { verfuegbar: false, aktiv: null, zeitplanUtc: null, quelle: rel };
  }
}

async function buildAdminCostsPerUser(days = 30, deps = {}) {
  // Anfrageweit genau eine unverkuerzte Historie statt eines DB-Abrufs je
  // Profil (einschliesslich inaktiver Profile). Die bestehenden Rechenwege und
  // ihre unterschiedlichen Tages-/Monatszuordnungen bleiben unveraendert.
  const usage = readAuthStore({ fields: ["llmUsage"] });
  const usageDeps = { readAuth: () => usage };
  const [per, users, profiles, heute] = await Promise.all([
    getAdminCostsPerUser({ days }, usageDeps),
    accounts.listUsers().catch(() => []),
    (deps.listProfiles || listFullProfiles)().catch(() => []),
    getLlmUsageBreakdownToday(null, usageDeps).catch(() => null)
  ]);
  const nameByUserId = new Map(users.map((u) => [u.id, u.name || u.email]));
  const nameByPoliticianId = new Map(profiles.map((p) => [p.id, p.fullName || p.id]));
  const perUser = (per.perUser || []).map((entry) => ({
    ...entry,
    name: nameByUserId.get(entry.userId) || nameByPoliticianId.get(entry.userId) || entry.userId
  }));
  // Pro-Mandant-Budgetstatus: Profil-Budgets sind EUR-Cent, das Nutzungslog USD.
  // evaluateTenantBudget vergleicht bewusst 1:1 (konservativer Schutzdeckel,
  // siehe lib/helmut/llm-budget.js) — der Admin kennzeichnet beide Waehrungen.
  const monthStart = heute && /^\d{4}-\d{2}/.test(String(heute.day || ""))
    ? `${String(heute.day).slice(0, 7)}-01`
    : null;
  const tenantBudgets = [];
  for (const p of profiles) {
    const dailyBudgetCent = Number.isFinite(Number(p.aiBudgetDailyCents)) && p.aiBudgetDailyCents != null ? Number(p.aiBudgetDailyCents) : null;
    const monthlyBudgetCent = Number.isFinite(Number(p.aiBudgetMonthlyCents)) && p.aiBudgetMonthlyCents != null ? Number(p.aiBudgetMonthlyCents) : null;
    const heuteTenant = heute && heute.byTenant && heute.byTenant[p.id] ? heute.byTenant[p.id] : null;
    const spentTodayUsd = heute ? (heuteTenant ? Number(heuteTenant.estimatedCostUsd) || 0 : 0) : null;
    let spentMonthUsd = null;
    if (monthStart) {
      try { spentMonthUsd = (await getLlmCostSince(p.id, monthStart, null, usageDeps)).estimatedCostUsd; } catch (_) { spentMonthUsd = null; }
    }
    const budget = llmBudgetLib.evaluateTenantBudget({ dailyBudgetCent, monthlyBudgetCent, spentTodayUsd, spentMonthUsd });
    tenantBudgets.push({
      politicianId: p.id,
      name: p.fullName || p.id,
      dailyBudgetCent,
      monthlyBudgetCent,
      heuteUsd: Number.isFinite(spentTodayUsd) ? spentTodayUsd : null,
      monatUsd: Number.isFinite(Number(spentMonthUsd)) ? Number(spentMonthUsd) : null,
      applied: budget.applied,
      allowed: budget.allowed,
      warn: budget.warn,
      reason: budget.reason,
      dailyRemainingCent: budget.dailyRemainingCent,
      monthlyRemainingCent: budget.monthlyRemainingCent
    });
  }
  return { generatedAt: new Date().toISOString(), ...per, perUser, tenantBudgets };
}

async function buildAdminCustomers({ regularOnly = false } = {}) {
  const users = await accounts.listUsers();
  const sessions = await accounts.countActiveSessions().catch(() => null);
  const today = new Date().toISOString().slice(0, 10);
  const { klassifiziere, BEFUND_SYNTHETISCH } = require("./lib/helmut/kommunikationsriegel");
  // Kundensicht: Mandats-Konten (abgeordneter) fuehren die Abrechnung. Konten
  // anderer Rollen erscheinen nur, wenn tatsaechlich customer-Daten gepflegt sind.
  const kunden = users
    .filter((u) => u.role === "abgeordneter" || (u.customer && (u.customer.pricePerMonth != null || (u.customer.paymentStatus && u.customer.paymentStatus !== "none"))))
    // Einfache Kundensicht: bekannte Testfamilien bleiben in den bisherigen Werkzeugen.
    // Ungeklaerte Konten bleiben zur Einrichtung sichtbar; keine Daten werden geloescht.
    .filter((u) => !regularOnly || klassifiziere({ kanal: "einladung", kennung: u.politicianId }).befund !== BEFUND_SYNTHETISCH)
    .map((u) => ({
      userId: u.id,
      name: u.name || u.email,
      email: u.email,
      politicianId: u.politicianId || null,
      role: u.role,
      status: u.status,
      active: u.active !== false,
      paidUntil: u.paidUntil || null,
      customer: u.customer,
      lastLoginAt: u.lastLoginAt || null,
      lastSeenAt: u.lastSeenAt || null
    }));
  const beendet = (k) => k.status === "gekuendigt" || k.status === "deaktiviert";
  const counts = {
    kunden: kunden.length,
    paid: kunden.filter((k) => k.customer.paymentStatus === "paid").length,
    open: kunden.filter((k) => k.customer.paymentStatus === "open").length,
    overdue: kunden.filter((k) => k.customer.paymentStatus === "overdue").length,
    none: kunden.filter((k) => !k.customer.paymentStatus || k.customer.paymentStatus === "none").length,
    trial: kunden.filter((k) => k.customer.trialUntil && String(k.customer.trialUntil) > today && !beendet(k)).length,
    gekuendigt: kunden.filter((k) => k.status === "gekuendigt").length,
    deaktiviert: kunden.filter((k) => k.status === "deaktiviert").length
  };
  // MRR = Summe pricePerMonth (EUR) ueber nicht beendete Kunden mit gesetztem Preis.
  const mitPreis = kunden.filter((k) => !beendet(k) && Number.isFinite(Number(k.customer.pricePerMonth)) && k.customer.pricePerMonth != null);
  const mrrEur = mitPreis.length ? mitPreis.reduce((sum, k) => sum + Number(k.customer.pricePerMonth), 0) : null;
  return {
    ...(regularOnly ? { customerScope: "regular" } : {}),
    generatedAt: new Date().toISOString(),
    counts,
    mrrEur,
    kunden,
    // Reine Anzahl (Datensparsamkeit): keine Session-Objekte, keine Hashes.
    sessionsAktiv: sessions ? sessions.total : null
  };
}

// umfang "kern": nur Zustand, Zähler, Störungen und Automatik. Die einfache Verwaltung liest
// nichts anderes; Fälligkeitsabgleich, Artikelbelege und Betriebsabdeckung kosten zusammen
// mehrere Sekunden und werden dafür nicht berechnet. Die Antwort nennt ihren Umfang und führt
// die ausgelassenen Felder nicht — kein Platzhalter, der wie ein Befund aussieht.
async function buildAdminSourcesStatus({ umfang = "voll" } = {}) {
  const nurKern = umfang === "kern";
  const [rows, shadow, runs, telemetrie, mandate, quellendokumente, abdeckungslaeufe] = await Promise.all([
    listSourceArchitectureRows().catch(() => null),
    getSourceModeShadowLastRun().catch(() => null),
    listCrawlRuns(20).catch(() => []),
    // Punkt 16: der neue Lesepfad auf die Quellen-Telemetrie. Defensiv -> []
    // bedeutet "keine Erkennung moeglich", nicht "keine Stoerung".
    listSourceCrawlTelemetry({ days: 14 }).catch(() => []),
    // Mandatswirkung nur, wenn die Profile ueberhaupt lesbar sind; sonst meldet
    // der Bericht sie ausdruecklich als nicht bestimmbar (statt zu raten).
    listFullProfiles().catch(() => null),
    nurKern ? null : require("./lib/helmut/storage").listRawDocuments({ days: 30, limit: 800 }).catch(() => null),
    listProcessRuns({ process: "quellen-abdeckung", limit: 1 }).catch(() => [])
  ]);

  // Google-News-Anteil (Klumpenrisiko) aus den letzten Crawl-Laeufen. Grund:
  // source_crawl_telemetry hat keinen Lesepfad im Code (Analyse 2026-07) —
  // crawlRuns.providerBreakdown ist die einzige belastbare Quelle.
  let googleNews = null;
  const withProviders = (runs || []).filter((r) => r && r.providerBreakdown && (r.providerBreakdown.googleNews || r.providerBreakdown.direct));
  if (withProviders.length) {
    const sum = { googleChecked: 0, googleOk: 0, googleFailed: 0, directChecked: 0, directOk: 0, directFailed: 0 };
    for (const run of withProviders) {
      const g = run.providerBreakdown.googleNews || {};
      const d = run.providerBreakdown.direct || {};
      sum.googleChecked += Number(g.checked) || 0;
      sum.googleOk += Number(g.ok) || 0;
      sum.googleFailed += Number(g.failed) || 0;
      sum.directChecked += Number(d.checked) || 0;
      sum.directOk += Number(d.ok) || 0;
      sum.directFailed += Number(d.failed) || 0;
    }
    const totalOk = sum.googleOk + sum.directOk;
    googleNews = {
      laeufe: withProviders.length,
      ...sum,
      anteilOkProzent: totalOk > 0 ? Math.round((sum.googleOk / totalOk) * 100) : null
    };
  }

  const statusRank = { broken: 5, degraded: 4, needs_review: 3, paused: 2, archived: 1, healthy: 0 };
  let statusCounts = null;
  let zaehler = null;
  let problematischeWege = null;
  let herausgeber = null;
  if (rows && Array.isArray(rows.retrievalPaths)) {
    statusCounts = { healthy: 0, degraded: 0, broken: 0, needs_review: 0, paused: 0, archived: 0 };
    for (const p of rows.retrievalPaths) {
      const s = String(p.status || "needs_review");
      if (statusCounts[s] == null) statusCounts[s] = 0;
      statusCounts[s] += 1;
    }
    zaehler = {
      herausgeber: (rows.publishers || []).length,
      abrufwege: rows.retrievalPaths.length,
      pakete: (rows.packages || []).length,
      paketPfade: (rows.packagePaths || []).length
    };
    const pubById = new Map((rows.publishers || []).map((p) => [p.id, p]));
    const pfad = (p) => ({
      id: p.id,
      name: p.name || p.id,
      herausgeber: (pubById.get(p.publisher_id) || {}).name || p.publisher_id || null,
      methode: p.method || null,
      status: p.status || null,
      fehlerserie: Number(p.error_streak) || 0,
      letzterErfolg: p.last_success_at || null,
      // last_error ist im Schema ein Freitext — auf inhaltsfreie Laenge kappen.
      letzterFehler: p.last_error ? String(p.last_error).slice(0, 160) : null,
      kritisch: p.is_critical === true
    });
    problematischeWege = rows.retrievalPaths
      .filter((p) => p.status && p.status !== "healthy" && p.status !== "archived")
      .map(pfad)
      .sort((a, b) => ((statusRank[b.status] || 0) - (statusRank[a.status] || 0)) || (b.fehlerserie - a.fehlerserie));
    herausgeber = (rows.publishers || [])
      .filter((p) => p.lifecycle_status !== "archived")
      .map((p) => {
        const wege = rows.retrievalPaths.filter((rp) => rp.publisher_id === p.id).map(pfad);
        const schlechtester = wege.reduce((max, w) => Math.max(max, statusRank[w.status] || 0), 0);
        return { id: p.id, name: p.name, typ: p.publisher_type || null, vertrauen: p.trust || null, wege, schlechtesterStatusRang: schlechtester };
      })
      .sort((a, b) => (b.schlechtesterStatusRang - a.schlechtesterStatusRang) || String(a.name).localeCompare(String(b.name), "de"));
  }

  // --- Punkt 16: automatische Quellenstoerungs-Erkennung -------------------
  // Leitet aus der ECHTEN Laufhistorie (source_crawl_telemetry) je Quelle einen
  // klassifizierten Zustand ab. Ersetzt die bisherige Anzeige NICHT, sondern
  // ergaenzt sie: `problematischeWege` oben liest weiter retrieval_paths.status
  // (Konfiguration), dieser Block liest das tatsaechliche Laufverhalten.
  // Rein lesend, rein additiv; jeder Fehler -> null -> die Sektion entfaellt.
  let stoerungen = null;
  try {
    const sf = require("./lib/helmut/quellenarchitektur/source-failure");
    const bericht = sf.bewerteQuellenstoerungen({
      telemetrie,
      retrievalPaths: (rows && rows.retrievalPaths) || [],
      packages: (rows && rows.packages) || [],
      packagePaths: (rows && rows.packagePaths) || [],
      profiles: Array.isArray(mandate) && mandate.length ? mandate : null
    });
    // Fuer die Anzeige nur das Noetige serialisieren (keine Rohhistorie, keine
    // internen Schwellenobjekte in jeder Zeile).
    const zeile = (b) => ({
      quelle: b.sourceId,
      name: b.name,
      methode: b.methode,
      klasse: b.klasse,
      kurz: b.kurz,
      erklaerung: b.erklaerung,
      ursache: b.ursache,
      ursacheText: b.ursacheText,
      stufe: b.stufe,
      stufeText: b.stufeText,
      kritisch: b.kritisch,
      imKatalog: b.imKatalog,
      laufzeitquelle: b.laufzeitquelle === true,
      problemSeit: b.problemSeit ? new Date(b.problemSeit).toISOString() : null,
      letzterErfolg: b.letzterErfolgAt ? new Date(b.letzterErfolgAt).toISOString() : null,
      letzteLieferung: b.letzteLieferungAt ? new Date(b.letzteLieferungAt).toISOString() : null,
      wiederholungen: b.wiederholungen,
      laufdaten: b.laufdaten,
      wirkung: b.wirkung,
      signatur: b.signatur
    });
    stoerungen = {
      verfuegbar: bericht.verfuegbar,
      hinweis: bericht.hinweis,
      fensterTage: bericht.fensterTage,
      zaehler: bericht.zaehler,
      stufen: bericht.stufen,
      summe: bericht.summe,
      // Nur die tatsaechlich Gestoerten in die Anzeige — die gesunden Wege
      // stehen bereits als Zaehler drin (keine Rauschliste).
      gestoerte: bericht.gestoerte.map(zeile),
      handlungsbedarf: bericht.handlungsbedarf.map(zeile),
      paketLage: bericht.paketLage.filter((p) => p.versorgung !== "versorgt"),
      schwellen: {
        fensterTage: bericht.schwellen.fensterTage,
        fehlerAbLaeufen: bericht.schwellen.fehlerAbLaeufen,
        leerAbLaeufen: bericht.schwellen.leerAbLaeufen,
        instabilAbEpisoden: bericht.schwellen.instabilAbEpisoden,
        veraltetTage: bericht.schwellen.veraltetTage,
        langsamMs: bericht.schwellen.langsamMs
      }
    };
  } catch (error) {
    console.error("[admin] Quellenstoerungs-Bericht fehlgeschlagen (ignoriert):", error && error.message);
    stoerungen = null;
  }

  // --- Punkt 18: Production-Inventur aller Quellenpakete -------------------
  // Fuehrt die vier bereits vorhandenen Wahrheiten zu EINER Paketzeile zusammen:
  // Bestand (relationale Tabellen) · tatsaechliche Einplanung (Crawl-Plan) ·
  // Aktivierung (Referenzzaehlung ueber die echten Profile) · Laufverhalten
  // (Punkt 16 aus source_crawl_telemetry). Rein lesend, rein additiv, ohne
  // zweite Datenhaltung. Jeder Fehler -> null -> die Sektion entfaellt.
  let paketInventur = null;
  try {
    const { buildPaketInventur } = require("./lib/helmut/quellenarchitektur/paket-inventur");
    const voll = buildPaketInventur({
      packages: (rows && rows.packages) || [],
      packagePaths: (rows && rows.packagePaths) || [],
      retrievalPaths: (rows && rows.retrievalPaths) || [],
      geographies: (rows && rows.geographies) || [],
      profiles: Array.isArray(mandate) ? mandate : [],
      telemetrie
    });
    // Fuer die Anzeige verdichten: die vollstaendige Wegeliste je Paket waere ein
    // Vielfaches der uebrigen Antwort und steht im Betriebsskript zur Verfuegung
    // (`node scripts/paket-inventur.js --json`).
    paketInventur = {
      erhobenAm: voll.erhobenAm,
      fensterTage: voll.fensterTage,
      summe: voll.summe,
      datenalter: voll.datenalter,
      letzterLauf: voll.letzterLauf,
      letzterLaufHinweis: voll.letzterLaufHinweis,
      datengrundlage: voll.datengrundlage,
      laufzeitquellen: voll.laufzeitquellen.length,
      pakete: voll.pakete.map((p) => ({
        key: p.key, name: p.name, ebene: p.ebene,
        region: p.region ? (p.region.name || p.region.id) : null,
        istBasispaket: p.istBasispaket, dbStatus: p.dbStatus,
        zustand: p.zustand, zustandGrund: p.zustandGrund,
        aktivierung: {
          paketAktivierung: p.aktivierung.paketAktivierung,
          refCount: p.aktivierung.refCount,
          ausfuehrbar: p.aktivierung.ausfuehrbar,
          begruendung: p.aktivierung.begruendung
        },
        abrufwege: {
          gesamt: p.abrufwege.gesamt, eingeplant: p.abrufwege.eingeplant,
          defekt: p.abrufwege.defekt, ausgeschlossen: p.abrufwege.ausgeschlossen,
          wirksam: p.abrufwege.wirksam, gestoert: p.abrufwege.gestoert, unbekannt: p.abrufwege.unbekannt,
          ausschlussgruende: p.abrufwege.ausschlussgruende
        },
        ertrag: { letzterLauf: p.ertrag.letzterLauf, betriebszeitraum: p.ertrag.betriebszeitraum, messbar: p.ertrag.messbar, grund: p.ertrag.grund },
        letzteLieferung: p.letzteLieferung,
        fehler: { stufen: p.fehler.stufen, akut: p.fehler.akut, zeitnah: p.fehler.zeitnah, strukturell: p.fehler.strukturell },
        flags: p.flags
      }))
    };
  } catch (error) {
    console.error("[admin] Paket-Inventur fehlgeschlagen (ignoriert):", error && error.message);
    paketInventur = null;
  }

  // Fälligkeitsabgleich und Artikelbelege hängen nicht voneinander ab und laufen deshalb
  // gleichzeitig; nacheinander addierten sich ihre Zeitbudgets auf rund neun Sekunden.
  const [faelligkeitsabgleich, dokumentbelegeOderFehler] = nurKern ? [null, null] : await Promise.all([
    require("./lib/helmut/quellenarchitektur/faelligkeitsabgleich").lese({
      catalog: rows, profiles: mandate
    }).catch(() => ({ zustand: "unbekannt", grund: "faelligkeitsabgleich-lesefehler" })),
    Promise.resolve().then(() => require("./lib/helmut/quellenarchitektur/betriebsabdeckung")
      .mitAbdeckungsbelegen(quellendokumente, require("./lib/helmut/storage"), { deadlineAt: Date.now() + 2500 }))
      .then(belege => ({ belege }), fehler => ({ fehler }))
  ]);
  let abdeckung;
  if (!nurKern) try {
    if (dokumentbelegeOderFehler.fehler) throw dokumentbelegeOderFehler.fehler;
    const { buildBetriebsabdeckung } = require("./lib/helmut/quellenarchitektur/betriebsabdeckung");
    const dokumentbelege = dokumentbelegeOderFehler.belege;
    abdeckung = buildBetriebsabdeckung({
      catalog: rows, profiles: mandate, telemetrie, ...dokumentbelege, sampleLimit: 800, faelligkeiten: faelligkeitsabgleich
    });
  } catch (error) {
    console.error("[admin] Quellenabdeckung nicht prüfbar:", error && error.message);
    abdeckung = { status: "unbekannt", summary: null, findings: [], limits: ["Die Quellenprüfung konnte nicht abgeschlossen werden."] };
  }
  return {
    generatedAt: new Date().toISOString(),
    umfang: nurKern ? "kern" : "voll",
    verfuegbar: Boolean(rows && Array.isArray(rows.retrievalPaths)),
    hinweis: rows ? null : "Relationale Quellen-Tabellen nicht erreichbar (Supabase-Backend erforderlich) — keine erfundenen Kennzahlen.",
    statusCounts,
    zaehler,
    problematischeWege,
    herausgeber,
    stoerungen,
    paketInventur,
    ...(nurKern ? {} : { abdeckung, faelligkeitsabgleich }),
    letzteAutomatischeAbdeckungspruefung: require("./lib/helmut/quellenarchitektur/cron-abdeckung").abdeckungAusProzesslauf(abdeckungslaeufe[0]),
    googleNews,
    letzterShadowLauf: shadow
      ? {
          savedAt: shadow.savedAt || null,
          modus: shadow.modus || null,
          abdeckungDokumenteProzent: shadow.vergleich && shadow.vergleich.abdeckungDokumenteProzent != null
            ? shadow.vergleich.abdeckungDokumenteProzent
            : null
        }
      : null,
    watchdog: {
      briefingWatchdog: readWorkflowWatchdog(".github/workflows/briefing-watchdog.yml"),
      healthWatch: readWorkflowWatchdog(".github/workflows/health-watch.yml")
    }
  };
}

// --- Admin-Datenstatus (intern, Betreiber) ----------------------------------
// Ziel: morgens erkennen, ob Helmut echte Daten verarbeitet hat (global) und ob
// einzelne Accounts heute Wert bekommen (pro Account). Nutzt AUSSCHLIESSLICH
// vorhandene Quellen (Crawl-Runs, Admin-Stats, LLM-Usage, V3-Read-Funktionen).
// Keine erfundenen Zahlen: was aktuell nicht sicher ermittelbar ist, wird als
// { available:false, note } markiert.
function dsNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function dsNumOrNull(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

function dsBerlinParts(date = new Date()) {
  try {
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
    const p = Object.fromEntries(fmt.formatToParts(date).filter((x) => x.type !== "literal").map((x) => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
  } catch (_) {
    return { day: date.toISOString().slice(0, 10), minutes: date.getUTCHours() * 60 + date.getUTCMinutes() };
  }
}

// Morgenstatus 7:30 Berlin — ROBUST gegen manuelle Ad-hoc-Läufe: bewertet den
// FRÜHESTEN ERFOLGREICHEN Lauf des heutigen Tages, nicht blind den letzten Lauf.
// So kippt ein Nutzer-Refresh um 14:29 die Betreiber-Ampel nicht, wenn der
// morgendliche (Cron-)Lauf ≤ 7:30 erfolgreich war. Nimmt die Lauf-Liste; ein
// einzelnes Run-Objekt wird zur Kompatibilität akzeptiert.
function dsMorningStatus(runs) {
  const list = Array.isArray(runs) ? runs : (runs ? [runs] : []);
  if (!list.length) return { ok: false, today: false, successful: false, note: "kein Crawl-Lauf vorhanden" };
  const now = dsBerlinParts();
  const cutoff = 7 * 60 + 30;
  const todayRuns = list
    .filter((r) => r && r.createdAt)
    .map((r) => ({ successful: dsNum(r.successfulSources) > 0, b: dsBerlinParts(new Date(r.createdAt)) }))
    .filter((x) => x.b.day === now.day);
  const todaySuccessful = todayRuns.filter((x) => x.successful).sort((a, b) => a.b.minutes - b.b.minutes);
  const earliest = todaySuccessful[0] || null;
  const ok = Boolean(earliest && earliest.b.minutes <= cutoff);
  const hhmm = earliest ? `${String(Math.floor(earliest.b.minutes / 60)).padStart(2, "0")}:${String(earliest.b.minutes % 60).padStart(2, "0")}` : null;
  return {
    ok,
    today: todayRuns.length > 0,
    successful: todaySuccessful.length > 0,
    ersterErfolgreicherLaufBerlin: hhmm,
    note: ok
      ? `brauchbarer Stand bis 7:30 (früher Tageslauf ${hhmm} ok)`
      : (todaySuccessful.length ? "erfolgreicher Tageslauf erst nach 7:30" : (todayRuns.length ? "heutiger Lauf ohne Erfolg" : "kein heutiger Lauf"))
  };
}

function dsAccountAmpel({ level, restricted, hasBriefing }) {
  if (!level || level === "empty") return "rot";       // kein verwertbares Profil
  if (restricted || !hasBriefing) return "gelb";       // eingeschraenkt oder heute kein Briefing
  return "gruen";
}

// Verwandelt einen rohen Systemfehler in eine kurze, verstaendliche Admin-Meldung
// (Headline + Grund); der Rohtext bleibt nur als optionales Detail erhalten. So sieht
// der Betreiber nicht mehr einen langen roten JSON-Block, sondern z. B.
// "KI-Analyse fehlgeschlagen — Grund: Azure-Deployment nicht gefunden".
function dsSummarizeError(err) {
  if (!err) return null;
  const raw = String(err.message || err.error || "").trim();
  const lower = raw.toLowerCase();
  const scope = String(err.scope || "").toLowerCase();
  const aiish = /azure|openai|deployment|\bllm\b|gpt|responses|understand|\bmodel\b|token/.test(lower)
    || scope.includes("ai") || scope.includes("brief") || scope.includes("understand");
  let reason;
  if (/deploymentnotfound|deployment.{0,20}not.{0,5}found|not.{0,5}found.{0,20}deployment/.test(lower)) reason = "Azure-Deployment nicht gefunden";
  else if (aiish && /\b404\b|not found/.test(lower)) reason = "KI-Endpunkt/Deployment nicht gefunden (404)";
  else if (/\b401\b|\b403\b|unauthor|invalid.{0,10}key|api key/.test(lower)) reason = "KI-Zugang nicht autorisiert (Schlüssel prüfen)";
  else if (/\b429\b|rate.?limit|quota/.test(lower)) reason = "KI-Ratenlimit/Quota erreicht";
  else if (/timeout|timed out|etimedout|abort/.test(lower)) reason = "Zeitüberschreitung bei der KI-Anfrage";
  else {
    const m = raw.match(/"message"\s*:\s*"([^"]{3,140})"/i) || raw.match(/"code"\s*:\s*"([^"]{3,80})"/i);
    reason = m ? m[1] : (raw ? raw.replace(/\s+/g, " ").slice(0, 140) : "Unbekannter Fehler");
  }
  return {
    headline: aiish ? "KI-Analyse fehlgeschlagen" : "Systemfehler",
    reason: String(reason).slice(0, 160),
    scope: err.scope || null,
    path: err.path || null,
    when: err.createdAt || null,
    detail: raw ? raw.replace(/\s+/g, " ").slice(0, 400) : null
  };
}

// Quellen-Katalog nach Kategorie/Vertrauen (Task: Medien bleibt eigene Kategorie,
// Quellen ehrlich sichtbar). Beruht auf dem TATSAECHLICH konfigurierten Katalog
// (getSources), nicht auf erfundenen Zahlen. Immer verfuegbar (kein V3 noetig).
async function dsSourceCatalogQuality() {
  try {
    const sources = (await getSources()) || [];
    const summary = sourceSafety.summarizeSources(sources);
    return { total: summary.total, nachKategorie: summary.byCategory, nachVertrauen: summary.byTrust };
  } catch (_) {
    return { total: null, nachKategorie: null, nachVertrauen: null };
  }
}

// Ehrliche Quarantaene-/Quell-Sicherheits-Zahlen: laeuft der Source-Safety-Guard
// ueber die aktuell verstandenen Vorgaenge + ihre Quell-Dokumente und ZAEHLT, was
// wirklich passiert (keine erfundenen Zahlen). Ohne V3-Store nicht ermittelbar.
async function dsQuarantineStats({ limit = 200 } = {}) {
  if (!v3StoreReady()) return null;
  // Dasselbe Lesefenster wie die Kundenansichten: Wie viele gespeicherte Vorgaenge haelt die Rechteliste zurueck?
  // Ein Lesefehler ergibt null (nicht ermittelbar), nie eine beruhigende Null.
  let kos = [], quellenrechte = null;
  const verstanden = (k) => k && k.status !== "pending" && k.understanding_status === "complete" && (k.was_ist_passiert || k.warum_wichtig);
  try {
    const fenster = await listKnowledgeObjects({ limit: koScanLimit, mitQuellenrechten: true, _signalError: true });
    if (Array.isArray(fenster)) {
      quellenrechte = require("./lib/helmut/quellenrechte-anzeige").zaehle(fenster.filter(verstanden));
      kos = fenster.slice(0, limit);
    }
  } catch (_) { kos = []; }
  const understood = kos.filter(verstanden);
  const sourcesByVorgang = await loadSourcesByVorgang(understood).catch(() => ({}));
  const hasTitle = (v) => String(v == null ? "" : v).replace(/\s+/g, " ").trim() !== "";
  let quarantaeniert = 0, kritischeClaimsUnbestaetigt = 0;
  let dokumenteGeprueft = 0, unbekannteQuellen = 0, blockierteQuellen = 0;
  let mitDisplayTitle = 0, ohneDisplayTitle = 0, backfillFaehig = 0;
  for (const ko of understood) {
    const docs = sourcesByVorgang[ko.vorgang_id] || [];
    const verdict = sourceSafety.guardKnowledgeObject(ko, docs);
    const f = verdict.flags || {};
    if (verdict.status === "quarantine") quarantaeniert += 1;
    if (f.criticalUnconfirmed) kritischeClaimsUnbestaetigt += 1;
    dokumenteGeprueft += dsNum(f.sourceCount);
    unbekannteQuellen += dsNum(f.unknownSources);
    blockierteQuellen += dsNum(f.blockedSources);
    // Praesentations-Abdeckung (Backfill-Sichtbarkeit): hat der Vorgang einen
    // kuratierten display_title? Backfill-faehig = ohne display_title UND mit Quellen
    // (der Presentation-Backfill braucht verknuepfte Quell-Dokumente).
    if (hasTitle(ko.display_title)) { mitDisplayTitle += 1; }
    else { ohneDisplayTitle += 1; if (docs.length) backfillFaehig += 1; }
  }
  return {
    vorgaengeGeprueft: understood.length,
    quarantaeniert,
    kritischeClaimsUnbestaetigt,
    dokumenteGeprueft,
    unbekannteQuellen,
    blockierteQuellen,
    quellenrechte,
    praesentation: { vorgaengeGeprueft: understood.length, mitDisplayTitle, ohneDisplayTitle, backfillFaehig }
  };
}

// Interner KI-Status für den Admin-Datenstatus (Betreiber-Diagnose). Beruht
// AUSSCHLIESSLICH auf Env-FLAGS (nur Präsenz, NIE Werte/Secrets) und dem bereits
// VORHANDENEN llm_usage-Log. KEIN Live-KI-Call, KEINE KI-Kosten, keine Quellen-/
// Pipeline-/DB-Änderung. Nur über den admin-gegateten /api/admin/data-status sichtbar.
async function dsKiStatus() {
  // Nur Präsenz prüfen — Key/Endpoint/Service-Role werden NIE ausgegeben.
  const azureKey = Boolean(process.env.AZURE_OPENAI_KEY);
  const azureEndpoint = Boolean(process.env.AZURE_OPENAI_ENDPOINT);
  const azureDeployment = String(process.env.AZURE_OPENAI_DEPLOYMENT || "").trim();
  const openaiKey = Boolean(process.env.OPENAI_API_KEY);
  // Anbieter wie ai.isAzure()/isAiEnabled(): Azure NUR wenn Key UND Endpoint gesetzt.
  const anbieter = (azureKey && azureEndpoint) ? "azure" : (openaiKey ? "openai" : "nicht-konfiguriert");

  // Vorhandenes Kostenlog auswerten (newest-first). error ist bereits sanitisiert
  // (z. B. "Azure HTTP 404") — enthält keinen Rohbody/keine Secrets.
  let recent = [];
  try { recent = await getLlmUsage(null, 500); } catch (_) { recent = []; }
  const realCalls = (Array.isArray(recent) ? recent : []).filter((e) => e && !String(e.callType || "").startsWith("skipped"));
  const lastError = realCalls.find((e) => e.success === false) || null;
  const lastSuccess = realCalls.find((e) => e.success !== false) || null;

  let today = {};
  try { today = (await getLlmUsageToday(null)) || {}; } catch (_) { today = {}; }
  const gesamtHeute = dsNumOrNull(today.calls);
  const erfolgreichHeute = dsNumOrNull(today.successfulCalls);
  const fehlgeschlagenHeute = (gesamtHeute != null && erfolgreichHeute != null)
    ? Math.max(0, gesamtHeute - erfolgreichHeute) : null;

  const lastErrText = lastError && lastError.error ? String(lastError.error) : "";
  const deploymentNotFound = anbieter === "azure" && /404|deployment/i.test(lastErrText);

  return {
    anbieter,                                   // "azure" | "openai" | "nicht-konfiguriert"
    azureKeyGesetzt: azureKey,
    azureEndpointGesetzt: azureEndpoint,
    azureDeploymentGesetzt: Boolean(azureDeployment),
    azureDeploymentName: azureDeployment || null,   // NAME ist kein Secret (bewusst sichtbar)
    openaiKeyGesetzt: openaiKey,
    letzterFehler: lastError
      ? { when: lastError.createdAt || null, grund: lastErrText.slice(0, 160) || null, callType: lastError.callType || null }
      : null,
    letzterErfolg: lastSuccess
      ? { when: lastSuccess.createdAt || null, callType: lastSuccess.callType || null }
      : null,
    heute: { erfolgreich: erfolgreichHeute, fehlgeschlagen: fehlgeschlagenHeute, gesamt: gesamtHeute },
    hinweis: deploymentNotFound
      ? "Azure Deployment nicht gefunden. Bitte AZURE_OPENAI_DEPLOYMENT und AZURE_OPENAI_ENDPOINT in der Hetzner-Betriebsumgebung prüfen."
      : null
  };
}

// Interner Pipeline-Recovery-Status (nur Betreiber). READ-ONLY: liest KO-Zustände,
// Understanding-Lock, letzten Understanding-Lauf und KI-Fehler/-Erfolg aus Store bzw.
// llm_usage. KEIN KI-Call, KEINE Kosten, KEINE Secrets/Env-Werte.
async function buildPipelineRecoveryStatus() {
  const v3 = v3StoreReady();
  const naLive = { available: false, note: v3 ? "nur zur Laufzeit mit Daten ermittelbar" : "nur mit aktivem V3-Store (Supabase) ermittelbar" };

  let koStatus = naLive;
  if (v3) {
    let kos = [];
    try { kos = await listKnowledgeObjects({ limit: 1000 }); } catch (_) { kos = []; }
    const c = { pending: 0, failed: 0, complete: 0, sonstige: 0, gesamt: (kos || []).length };
    for (const k of (kos || [])) {
      const s = String((k && k.understanding_status) || "");
      if (s === "pending") c.pending += 1;
      else if (s === "failed") c.failed += 1;
      else if (s === "complete") c.complete += 1;
      else c.sonstige += 1;
    }
    koStatus = c;
  }

  // Understanding-Lock: aktiv = vorhanden & nicht abgelaufen; verdächtig = abgelaufen,
  // aber nicht aufgeräumt (Kandidat zum Lösen). Struktur: { lockedAt, expiresAt }.
  let lock = { aktiv: false, verdaechtig: false, gesetztVorSek: null };
  try {
    const store = await readAuthStore();
    const l = (store.pipelineLocks || {})["global-understanding"] || null;
    if (l) {
      const now = Date.now();
      const expired = typeof l.expiresAt === "number" && l.expiresAt <= now;
      lock = {
        aktiv: !expired,
        verdaechtig: Boolean(expired),
        gesetztVorSek: typeof l.lockedAt === "number" ? Math.max(0, Math.round((now - l.lockedAt) / 1000)) : null
      };
    }
  } catch (_) { /* fail-safe: kein Lock-Status */ }

  // Letzter Understanding-Lauf aus dem letzten Crawl-Run (processed/deferred/reason).
  const cr = await getLatestCrawlRun().catch(() => null);
  const u = (cr && cr.understanding) || null;
  const letztesErgebnis = u
    ? { verarbeitet: dsNumOrNull(u.processed), zurueckgestellt: dsNumOrNull(u.deferred), grund: u.reason || null }
    : null;

  // Letzter MANUELLER Admin-Recovery-Lauf (persistiert im Auth-Store). NUR LESEN, KEIN Write.
  // 'ohne-abschluss' abgeleitet: gestartet (status=running), aber kein Finish und Lock nicht
  // mehr aktiv -> der Lauf wurde nie sauber zurueckgemeldet (Reload/Function-Kill).
  const rec = await getAdminRecoveryLastRun().catch(() => null);
  let letzterRecoveryLauf = null;
  if (rec && rec.startedAt) {
    const ohneAbschluss = rec.status === "running" && !rec.finishedAt && !lock.aktiv;
    letzterRecoveryLauf = { ...rec, ohneAbschluss, anzeigeStatus: ohneAbschluss ? "ohne-abschluss" : (rec.status || null) };
  }

  // Letzter Understanding-Lauf = juengster aus Crawl-Run ODER manuellem Recovery-Lauf
  // (ISO-Strings sortieren chronologisch). So verschwindet ein manueller Lauf nicht.
  const crawlAt = cr ? (cr.createdAt || null) : null;
  const recAt = rec ? (rec.startedAt || null) : null;
  const letzterUnderstandingLauf = [crawlAt, recAt].filter(Boolean).sort().pop() || null;

  // KI-Fehler/-Erfolg aus dem vorhandenen llm_usage-Log (kein KI-Call).
  const ki = await dsKiStatus().catch(() => null);

  return {
    v3StoreAktiv: v3,
    knowledgeObjects: koStatus,
    understandingLock: lock,
    letzterUnderstandingLauf,
    letztesUnderstandingErgebnis: letztesErgebnis,
    letzterRecoveryLauf,
    letzterKiFehler: ki ? ki.letzterFehler : null,
    letzterKiErfolg: ki ? ki.letzterErfolg : null
  };
}

async function buildAdminDataStatus({ perAccountLimit = 25 } = {}) {
  const radar = require("./lib/helmut/radar");
  const [users, statsToday, crawlReport, latestCrawl, crawlRuns, recentErrors, catalogQuality, quarantineStats, kiStatus] = await Promise.all([
    accounts.listUsers().catch(() => []),
    getAdminStatsOverview({ days: 1 }).catch(() => null),
    getAdminStatsCrawlReport().catch(() => null),
    getLatestCrawlRun().catch(() => null),
    listCrawlRuns(20).catch(() => []),
    accounts.listSystemErrors(5).catch(() => []),
    dsSourceCatalogQuality().catch(() => null),
    dsQuarantineStats().catch(() => null),
    dsKiStatus().catch(() => null)
  ]);
  const v3 = v3StoreReady();
  const naLive = (extra = {}) => ({ value: null, available: false, note: v3 ? "nur zur Laufzeit mit Daten ermittelbar" : "nur mit aktivem V3-Store (Supabase) ermittelbar", ...extra });

  const cr = latestCrawl || {};
  // Morgenstatus über die Lauf-Liste (frühester erfolgreicher Tageslauf) — nicht
  // über den letzten (evtl. manuellen) Lauf. cr bleibt der Anzeige-"letzter Lauf".
  const morning = dsMorningStatus(crawlRuns && crawlRuns.length ? crawlRuns : latestCrawl);

  // ---------- pro Account ----------
  const mdbUsers = users.filter((u) => (u.role === "abgeordneter" || u.role === "referent") && u.politicianId);
  const seen = new Set();
  const accountsToScan = mdbUsers.filter((u) => (seen.has(u.politicianId) ? false : seen.add(u.politicianId)));
  const capped = accountsToScan.slice(0, perAccountLimit);

  let sumLage = 0, sumChance = 0, sumRisk = 0, sumBriefing = 0, shown = 0, noBriefing = 0, restrictedCount = 0;
  const perAccount = [];
  for (const u of capped) {
    const id = u.politicianId;
    const profile = await activeProfile(id).catch(() => null);
    const comp = profile ? profileCompleteness(profile) : { level: "empty", missing: ["profil"], restricted: false, complete: false };
    // Phase 5: zentrale Validierung (klarer Zustand + Funktionsauswirkung) —
    // konsumiert von der Admin-Profilverwaltung. Fail-safe: bei fehlendem Profil
    // ein „nicht bereit"-artiges Ergebnis, nie ein throw.
    const validierung = profile ? validateProfile(profile) : validateProfile({});
    let briefing = null, lage = null, rad = null;
    try { briefing = await buildV3Briefing(profile, id); } catch (_) {}
    // countOnly: NUR zaehlen, KEIN KI-Narrativ generieren. Sonst wuerde der
    // Datenstatus bis zu einen KI-Call PRO ACCOUNT ausloesen (Zeitueberschreitung +
    // KI-Kosten allein fuer die Admin-Anzeige). buildV3Briefing/radar sind 0-KI.
    try { lage = await buildLageBriefing(profile, { politicianId: id, countOnly: true }); } catch (_) {}
    try { rad = await radar.buildRadarForUser({ profile, userId: id }); } catch (_) {}
    const briefingPoints = briefing && briefing.available ? (briefing.items || []).length : 0;
    const lageCount = lage && lage.available ? (lage.vorgaenge || []).length : 0;
    const chance = rad && rad.buckets ? (rad.buckets.chance || []).length : 0;
    const risk = rad && rad.buckets ? (rad.buckets.risk || []).length : 0;
    const hasBriefing = Boolean(briefing && briefing.available && briefingPoints > 0);
    if (hasBriefing) shown += 1; else noBriefing += 1;
    if (comp.restricted || comp.empty) restrictedCount += 1;
    sumLage += lageCount; sumChance += chance; sumRisk += risk; sumBriefing += briefingPoints;
    // Audit-Fix (Folgebranch): Die Karte heißt "KI-Kosten heute" — früher wurde
    // aber die Summe der letzten 500 Log-Einträge OHNE Datumsfilter angezeigt
    // (also Tage bis Wochen vermischt). Jetzt echte Tagesaggregation.
    const usageToday = await getLlmUsageToday(id).catch(() => null);
    const cost = usageToday
      ? { calls: usageToday.calls, estimatedUsd: Number((usageToday.estimatedCostUsd || 0).toFixed(4)) }
      : { calls: null, estimatedUsd: null, note: "Kostenlog nicht lesbar" };
    perAccount.push({
      politicianId: id,
      name: u.name || u.email || id,
      profilVollstaendigkeit: { level: comp.level, complete: comp.complete, fehlendePflichtfelder: comp.missing },
      // Phase 5: klarer Zustand (Vollständig/Teilweise/Nicht bereit/Fehlerhaft/
      // Deaktiviert) + fehlende Pflichtfelder (mit Klartext-Labels) + welche
      // Funktion betroffen ist.
      validierung: {
        zustand: validierung.state,
        zustandLabel: validierung.stateLabel,
        grund: validierung.reason,
        bereit: validierung.ready,
        nutzbar: validierung.usable,
        deaktiviert: validierung.disabled,
        fehlendePflichtfelder: validierung.missingRequiredLabels,
        funktionsauswirkung: validierung.impact
      },
      personalisierungEingeschraenkt: Boolean(comp.restricted || comp.empty),
      briefingSichtbar: hasBriefing,
      briefingPunkte: briefingPoints,
      lageVorgaenge: lageCount,
      radarChancen: chance,
      radarRisiken: risk,
      kiKosten: cost,
      // Phase 4/10: KI-Budget pro Profil (Cent) — null = Systemdefault greift.
      kiBudget: {
        taeglichCent: profile && profile.aiBudgetDailyCents != null ? Number(profile.aiBudgetDailyCents) : null,
        monatlichCent: profile && profile.aiBudgetMonthlyCents != null ? Number(profile.aiBudgetMonthlyCents) : null
      },
      onboardingStatus: (profile && profile.onboardingStatus) || "neu",
      aktiv: !(profile && profile.profileActive === false),
      // Konto-Typ NUR aus persistierten Flags (nicht raten): es gibt kein bevorzugtes
      // Mandat, dessen ID einen "Pilot"-Typ herleiten wuerde.
      kontoTyp: u.kontoTyp || u.accountKind || u.kind || null,
      ampel: dsAccountAmpel({ level: comp.level, restricted: comp.restricted || comp.empty, hasBriefing })
    });
  }

  // ---------- global ----------
  const pipelineOk = dsNum(cr.successfulSources) > 0;
  const analyzed = dsNum(cr.understanding && cr.understanding.processed);
  const hasData = dsNum(crawlReport && crawlReport.newKnowledgeObjects) > 0 || sumBriefing > 0;
  const weakCoverage = dsNum(cr.checkedSources) > 0 && (dsNum(cr.failedSources) / Math.max(1, dsNum(cr.checkedSources))) > 0.5;
  const restrictedShare = capped.length ? restrictedCount / capped.length : 0;
  // KI-/Analyse-Ausfall: heute fehlgeschlagene KI-Calls ODER Dokumente geladen, aber
  // 0 Vorgaenge analysiert. Dann NIE gruen (der Crawl lief evtl. technisch, aber es
  // entstand kein brauchbarer inhaltlicher Stand).
  const aiFailedToday = Boolean(statsToday && statsToday.ai && dsNum(statsToday.ai.failedCalls) > 0);
  const analysisGap = aiFailedToday || (analyzed === 0 && dsNum(cr.savedItems) > 0);
  const globalAmpel = (!pipelineOk || !morning.ok)
    ? "rot"
    : ((weakCoverage || !hasData || restrictedShare > 0.5 || analysisGap) ? "gelb" : "gruen");

  const global = {
    letzterLauf: cr.createdAt || null,
    modus: cr.mode || null,
    quellen: {
      geprueft: dsNum(cr.checkedSources),
      erfolgreich: dsNum(cr.successfulSources),
      fehlgeschlagen: dsNum(cr.failedSources),
      nachKategorie: cr.sourcesByCategory || naLive({ note: "ab dem naechsten Crawl-Lauf verfuegbar" })
    },
    dokumente: {
      geladen: dsNumOrNull(cr.loadedItems) ?? naLive({ note: "ab dem naechsten Crawl-Lauf verfuegbar" }),
      // P1-5: EHRLICHER Durchsatz = echte neue raw_documents (relationaler Delta).
      // Der frühere Blob-savedItems-Zähler überzeichnete ~15x (Cap-Artefakt, Audit R8).
      // Review-Fix: NICHT dsNumOrNull benutzen — Number(null)===0 (finite) würde ein
      // ehrliches null ("unbekannt", relationaler Pfad aus/fehlgeschlagen) still zu 0
      // machen und den naLive-Marker unterdrücken. Deshalb explizite null-Prüfung:
      // null/undefined -> "unbekannt"-Marker, sonst der echte relationale Delta.
      neu: (cr.newRawDocuments == null)
        ? naLive({ note: "relationaler Delta ab naechstem Crawl-Lauf; blob-Wert cap-verzerrt" })
        : dsNum(cr.newRawDocuments),
      neuBlobRoh: dsNum(cr.savedItems),
      verworfen: dsNumOrNull(cr.discardedItems) ?? naLive({ note: "ab dem naechsten Crawl-Lauf verfuegbar" }),
      duplikate: dsNumOrNull(cr.duplicates) ?? naLive({ note: "ab dem naechsten Crawl-Lauf verfuegbar" }),
      // Ehrlich gezaehlt: Vorgaenge, die der Source-Safety-Guard aktuell aus dem
      // Briefing haelt (nur-blockierte Quellen ODER kritischer, unbestaetigter Claim).
      quarantaeniert: quarantineStats ? quarantineStats.quarantaeniert : naLive()
    },
    // Gespeicherte Vorgaenge, die wegen der Rechteliste nicht erscheinen. Der Kunde sieht nur den Stand.
    quellenrechte: (quarantineStats && quarantineStats.quellenrechte) || naLive({ note: "Rechtestand der gespeicherten Vorgaenge nicht lesbar" }),
    vorgaenge: {
      erzeugt: crawlReport ? dsNumOrNull(crawlReport.newVorgaenge) : null,
      knowledgeObjectsNeu: crawlReport ? dsNumOrNull(crawlReport.newKnowledgeObjects) : null,
      analysiert: dsNum(cr.understanding && cr.understanding.processed),
      aktualisiert: naLive(),
      mitQuellen: naLive(),
      mitMandatsbezug: (cr.matching && dsNumOrNull(cr.matching.matched)) ?? naLive(),
      mitEmpfehlung: (cr.decisions && dsNumOrNull(cr.decisions.candidates)) ?? naLive()
    },
    // Quellen-Sicherheit: Katalog-Qualitaet (Kategorie/Vertrauen, Medien als eigene
    // Kategorie) IMMER; Live-Quarantaene-Zahlen nur mit V3-Store ehrlich zaehlbar.
    quellenSicherheit: {
      katalog: catalogQuality || naLive({ note: "Quellenkatalog nicht ladbar" }),
      quarantaene: quarantineStats || naLive()
    },
    // Praesentations-Abdeckung: wie viele verstandene Vorgaenge haben einen
    // kuratierten display_title, wie viele fehlen, wie viele sind backfill-faehig
    // (ohne Titel + mit Quellen). Ehrlich gezaehlt, n/v ohne V3-Store.
    praesentation: (quarantineStats && quarantineStats.praesentation) || naLive(),
    // Interner KI-Status: Anbieter + Env-FLAGS (keine Werte/Secrets) + Fehler/Erfolg
    // aus dem vorhandenen llm_usage-Log. KEIN Live-KI-Call, KEINE Kosten.
    kiStatus: kiStatus || naLive({ note: "KI-Status nicht ermittelbar" }),
    lage: { vorgaengeGesamt: sumLage },
    radar: { chancen: sumChance, risiken: sumRisk },
    briefing: { punkteGesamt: sumBriefing, sichtbarBeiAccounts: shown, accountsOhneBriefing: noBriefing },
    profile: { accountsGesamt: mdbUsers.length, ausgewertet: capped.length, personalisierungEingeschraenkt: restrictedCount },
    ki: statsToday && statsToday.ai
      ? { proLauf: statsToday.ai.totalCostUsd, calls: statsToday.ai.totalCalls, tokens: statsToday.ai.totalTokens, note: "Tages-Summe (heute)" }
      : naLive(),
    letzterErfolgreicherLauf: pipelineOk ? (cr.createdAt || null) : null,
    letzterFehler: dsSummarizeError(recentErrors[0]),
    kiAnalyseFehler: aiFailedToday,
    morgenstatus0730: morning,
    ampel: globalAmpel
  };

  return {
    generatedAt: new Date().toISOString(),
    intern: true,
    v3StoreAktiv: v3,
    hinweis: capped.length < mdbUsers.length ? `Pro-Account-Auswertung auf ${perAccountLimit} Accounts begrenzt (${mdbUsers.length} gesamt).` : null,
    global,
    perAccount,
    legende: DATA_STATUS_LEGEND
  };
}

// Klare deutsche Bedeutungen fuer die Admin-Datenstatus-Werte (Punkt 10: Zahlen erklaeren).
const DATA_STATUS_LEGEND = {
  "quellen.geprueft": "Wie viele Quellen im letzten Lauf abgefragt wurden.",
  "quellen.erfolgreich": "Quellen, die erreichbar waren und Daten geliefert haben.",
  "quellen.fehlgeschlagen": "Quellen, die nicht erreichbar waren oder Fehler hatten.",
  "quellen.nachKategorie": "Geprueft je Kategorie: offiziell, medien, partei_fraktion, regional, profil, unbekannt.",
  "dokumente.geladen": "Roh eingesammelte Artikel/Meldungen/Dokumente.",
  "dokumente.neu": "Davon noch nicht in Helmut bekannt.",
  "dokumente.verworfen": "Aussortiert (Dedup im Lauf + Kandidaten-Cap).",
  "dokumente.duplikate": "Inhalte, die ueber Laeufe bereits bekannt waren.",
  "dokumente.quarantaeniert": "Wegen unbekannter Quelle/niedriger Vertrauensstufe/kritischem unbestaetigtem Claim nicht ins Briefing.",
  "quellenrechte.gesperrt": "Gespeicherte Vorgaenge aus gesperrten Quellen, in allen Kundenansichten ausgeblendet. Nichts wird geloescht; eine Freigabe in der Rechteliste macht sie wieder sichtbar.",
  "quellenrechte.nurTitel": "Gespeicherte Vorgaenge, deren Text aus einer Quelle ohne Textfreigabe stammt (nur Ueberschrift, Datum und Link erlaubt), ebenfalls ausgeblendet.",
  "quellenrechte.herkunftUnbekannt": "Gespeicherte Vorgaenge, deren Textherkunft nicht belegt ist, ebenfalls ausgeblendet.",
  "quellenSicherheit.katalog": "Konfigurierter Quellenkatalog nach Kategorie (offiziell/medien/partei_fraktion/regional/profil/unbekannt) und Vertrauensstufe (hoch/mittel/niedrig/blockiert/unbekannt). Medien bleibt eigene Kategorie.",
  "quellenSicherheit.quarantaene": "Live gezaehlt ueber verstandene Vorgaenge: quarantaeniert (nicht ins Briefing), kritische unbestaetigte Claims, gepruefte Dokumente sowie unbekannte/blockierte Quell-Dokumente.",
  "praesentation": "Anzeige-Titel-Abdeckung: mitDisplayTitle (kuratierter Titel vorhanden), ohneDisplayTitle (Fallback-Ableitung noetig), backfillFaehig (ohne Titel + mit Quellen -> per Presentation-Backfill verbesserbar).",
  "kiStatus": "Interner KI-Status (nur Betreiber): aktiver Anbieter, ob Azure Key/Endpoint/Deployment GESETZT sind (nur ja/nein, keine Werte), erwarteter Deployment-Name, letzter KI-Fehler/-Erfolg und Erfolgs-/Fehlerzahl heute aus dem llm_usage-Log. Kein Live-KI-Call.",
  "vorgaenge.erzeugt": "Neue politische Themencluster (Vorgaenge) aus den Dokumenten.",
  "vorgaenge.aktualisiert": "Bestehende Vorgaenge, die durch neue Dokumente ergaenzt wurden.",
  "vorgaenge.analysiert": "Vorgaenge, die von Helmut inhaltlich bewertet wurden.",
  "vorgaenge.mitQuellen": "Vorgaenge mit mindestens einer nachvollziehbaren Quelle.",
  "vorgaenge.mitMandatsbezug": "Vorgaenge, die zu mindestens einem Account-Profil passen.",
  "vorgaenge.mitEmpfehlung": "Vorgaenge mit verwertbarer Handlungsempfehlung.",
  "lage.vorgaengeGesamt": "In Aktuelle Lage angezeigte Vorgaenge (Summe ueber Accounts).",
  "radar.chancen": "Erkannte Chancen (global = ueber alle Accounts).",
  "radar.risiken": "Erkannte Risiken (global = ueber alle Accounts).",
  "briefing.punkteGesamt": "Konkrete Helmut-Briefing-Punkte (priorisierte Info/Empfehlung/Entscheidungshilfe, keine Einzelquelle).",
  "briefing.sichtbarBeiAccounts": "Accounts, bei denen heute ein Briefing sichtbar war.",
  "briefing.accountsOhneBriefing": "Accounts ohne ausreichendes Briefing heute.",
  "profilVollstaendigkeit": "Ob ein Account genug Angaben hat, damit Helmut sinnvoll personalisiert (fehlende Pflichtfelder markiert).",
  "personalisierungEingeschraenkt": "Profil zu unvollstaendig fuer starke Personalisierung — Helmut raet NICHT und nutzt KEIN fremdes Profil.",
  "letzterErfolgreicherLauf": "Wann der Datenmotor zuletzt erfolgreich lief.",
  "letzterFehler": "Wann/wo zuletzt ein Fehler auftrat.",
  "morgenstatus0730": "Ob Helmut bis 7:30 Berlin-Zeit einen brauchbaren Stand hatte.",
  "ki.proLauf": "Ungefaehrer KI-Verbrauch (heute, USD-Schaetzung).",
  "kiKosten": "Ungefaehrer KI-Verbrauch je Account.",
  "ampel": "Gruen: Lauf ok + relevante Vorgaenge oder sauberer Leerstatus. Gelb: wenig Daten/unvollstaendiges Profil/eingeschraenkte Personalisierung/schwache Abdeckung. Rot: Pipeline-Fehler, kein aktueller Stand, fremder Fallback oder kein Stand bis 7:30."
};

async function normalizeTask(task, politicianId) {
  politicianId = tenantContext.requireTenantId(politicianId, "normalizeTask");
  const profile = await activeProfile(politicianId);
  return {
    id: task.id || `task-${Date.now()}`,
    // SICHERHEIT: politicianId kommt AUSSCHLIESSLICH aus der serverseitig aufgeloesten
    // Session (profile.id), niemals aus dem Client-Body — sonst koennte ein Nutzer
    // Aufgaben in ein fremdes Mandat schreiben (IDOR/Mandantenbruch).
    politicianId: profile.id,
    title: String(task.title || "").trim(),
    description: String(task.description || "").trim(),
    priority: ["high", "medium", "low"].includes(task.priority) ? task.priority : "medium",
    dueDate: task.dueDate || new Date().toISOString(),
    assignee: String(task.assignee || "Büroleitung").trim(),
    status: ["open", "in_progress", "done"].includes(task.status) ? task.status : "open",
    sourceSignalId: task.sourceSignalId || "",
    politicalBenefit: task.politicalBenefit || "",
    riskIfIgnored: task.riskIfIgnored || "",
    sources: Array.isArray(task.sources) ? task.sources : [],
    primarySource: task.primarySource || null,
    confidence: task.confidence || "medium",
    sourceNote: task.sourceNote || "",
    createdAt: task.createdAt || new Date().toISOString()
  };
}

async function normalizeInteraction(interaction, politicianId) {
  politicianId = tenantContext.requireTenantId(politicianId, "normalizeInteraction");
  const profile = await activeProfile(politicianId);
  return {
    // SICHERHEIT: siehe normalizeTask — politicianId niemals aus dem Client-Body.
    politicianId: profile.id,
    signalId: interaction.signalId || "",
    taskId: interaction.taskId || "",
    recommendationId: interaction.recommendationId || interaction.recommendation_id || "",
    politicalItemId: interaction.politicalItemId || interaction.political_item_id || "",
    topic: String(interaction.topic || "").trim(),
    title: String(interaction.title || "").trim(),
    sourceName: String(interaction.sourceName || "").trim(),
    type: interaction.type || "unknown",
    metadata: interaction.metadata || {}
  };
}

async function normalizeUserNote(note, politicianId) {
  politicianId = tenantContext.requireTenantId(politicianId, "normalizeUserNote");
  const profile = await activeProfile(politicianId);
  return {
    id: note.id,
    user_id: profile.id,
    recommendation_id: note.recommendation_id || note.recommendationId || "",
    political_item_id: note.political_item_id || note.politicalItemId || "",
    type: note.type || "note",
    text: String(note.text || "").trim(),
    status: note.status || "open"
  };
}

async function activeProfile(politicianId) {
  politicianId = tenantContext.requireTenantId(politicianId, "activeProfile");
  const stored = await getProfile(politicianId);
  if (stored) return mergeProfileDefaults(stored);
  // Fehlt das gespeicherte Profil, greift fuer JEDES Mandat (auch den Piloten)
  // das neutrale blankProfile — Profildaten sind ausschliesslich Datensaetze
  // im Store, niemals Code-Konstanten.
  return blankProfile(politicianId);
}

// Neutrale Default-Werte fuer JEDES Mandat — ausnahmslos. Kein Mandat erbt
// inhaltliche Defaults eines anderen (Ausschuesse, Themen, Positionen). Nur
// generisches Geruest, damit der Briefing-Motor arbeiten kann, bleibt vorbelegt.
function blankProfile(id) {
  return {
    id,
    fullName: readableNameFromId(id),
    party: "",
    faction: "",
    function: "Bundestagsabgeordnete:r",
    role: "Bundestagsabgeordnete:r",
    accountType: "abgeordneter",
    parliamentType: "",
    politicalLevel: "Bund",
    constituency: "",
    state: "",
    location: "",
    committee: "",
    committees: [],
    committeeUnknown: true,
    focusTopics: [],
    topicPriorities: {},
    mainQuestion: "Was ist heute für mein Mandat wichtig und worauf sollte ich reagieren?",
    monitoringTargets: ["Meine Partei", "Meine Person", "Bundesregierung Vorhaben"],
    outputNeeds: [
      "Was ist heute wichtig?",
      "Was kann ignoriert werden?",
      "Worauf sollte ich reagieren?",
      "Welche Chance entsteht?",
      "Welches Risiko entsteht?",
      "Welche Formulierung kann ich nutzen?"
    ],
    regionalInterests: [],
    relevantMinistries: ["Bundesregierung"],
    opponents: [],
    localMedia: [],
    communicationStyle: "Sachlich",
    riskTopics: [],
    opportunityTopics: [],
    noGoTopics: [],
    preferredChannels: ["presse", "linkedin"],
    officeHandoffMethod: "share",
    reportingTopics: [],
    currentCampaigns: [],
    publicPositions: [],
    keyAudiences: [],
    upcomingAppointments: []
  };
}

function mergeProfileDefaults(profile) {
  // JEDES Mandat erhaelt die neutrale blankProfile-Basis; gespeicherte Felder
  // ueberschreiben sie. Es gibt kein Demo-Mandat mit Sonder-Defaults mehr.
  const base = blankProfile(profile.id);
  return {
    ...base,
    ...profile,
    function: stringValue(profile.function, base.function),
    constituency: optionalProfileText(profile.constituency, base.constituency),
    state: optionalProfileText(profile.state, base.state),
    location: optionalProfileText(profile.location, base.location),
    mainQuestion: optionalProfileText(profile.mainQuestion, base.mainQuestion),
    communicationStyle: stringValue(profile.communicationStyle, base.communicationStyle),
    committees: mergeArrayValue(profile.committees, base.committees),
    focusTopics: mergeArrayValue(profile.focusTopics, base.focusTopics),
    topicPriorities: topicPriorityValue(profile.topicPriorities, base.topicPriorities),
    regionalInterests: mergeArrayValue(profile.regionalInterests, base.regionalInterests),
    relevantMinistries: mergeArrayValue(profile.relevantMinistries, base.relevantMinistries),
    monitoringTargets: mergeArrayValue(profile.monitoringTargets, base.monitoringTargets),
    outputNeeds: mergeArrayValue(profile.outputNeeds, base.outputNeeds),
    opponents: mergeArrayValue(profile.opponents, base.opponents),
    localMedia: mergeArrayValue(profile.localMedia, base.localMedia),
    noGoTopics: mergeArrayValue(profile.noGoTopics, base.noGoTopics),
    politicalLevel: profile.politicalLevel || base.politicalLevel,
    role: profile.role || profile.function || base.role,
    reportingTopics: mergeArrayValue(profile.reportingTopics, base.reportingTopics),
    currentCampaigns: mergeArrayValue(profile.currentCampaigns, base.currentCampaigns),
    publicPositions: mergeArrayValue(profile.publicPositions, base.publicPositions),
    keyAudiences: mergeArrayValue(profile.keyAudiences, base.keyAudiences),
    riskTopics: mergeArrayValue(profile.riskTopics, base.riskTopics),
    opportunityTopics: mergeArrayValue(profile.opportunityTopics, base.opportunityTopics),
    preferredChannels: arrayValue(profile.preferredChannels, base.preferredChannels),
    officeHandoffMethod: officeHandoffMethodValue(profile.officeHandoffMethod, base.officeHandoffMethod),
    upcomingAppointments: appointmentValue(profile.upcomingAppointments, base.upcomingAppointments)
  };
}

// Nur diese Felder setzen der Kunde und sein Büro selbst. Alles andere (Betrieb, Kosten, Zuordnung,
// Löschstand, Konto) bleibt der Verwaltung vorbehalten; ein neues Feld ist damit zunächst gesperrt.
const KUNDENFELDER = new Set(["fullName", "nameVariants", "party", "faction", "function", "role", "parliamentType",
  "politicalLevel", "politische_ebene", "governmentRole", "constituency", "state", "location",
  "committee", "committees", "committeeUnknown", "deputyCommittees", "focusTopics", "topicPriorities", "reportingTopics",
  "noGoTopics", "riskTopics", "opportunityTopics", "regionalTopics", "regionalInterests", "relevantMinistries",
  "monitoringTargets", "opponents", "localMedia", "communicationStyle", "mainQuestion", "outputNeeds", "publicPositions",
  "keyAudiences", "currentCampaigns", "preferredChannels", "officeFormats", "officeHandoffMethod", "upcomingAppointments",
  "onboardedAt"]);
const KENNUNGSFELDER = ["politicianId", "politician_id", "userId", "user_id", "tenantId", "tenant_id", "mandateId", "profileId"];

function ohneFelder(objekt, felder) {
  return Object.fromEntries(Object.entries(objekt && typeof objekt === "object" ? objekt : {}).filter(([feld]) => !felder.includes(feld)));
}

function nurKundenfelder(eingabe) {
  return Object.fromEntries(Object.entries(eingabe && typeof eingabe === "object" ? eingabe : {}).filter(([feld]) => KUNDENFELDER.has(feld)));
}

async function normalizeProfile(profile, politicianId, current = null) {
  politicianId = tenantContext.requireTenantId(politicianId, "normalizeProfile");
  const base = current || await activeProfile(politicianId);
  // Abgeleitete Nur-Anzeige-Felder NIE persistieren (Review-Fix): GET/app-start
  // hängen profilValidierung an das zurückgegebene Profil; sendet ein Client das
  // Objekt roh zurück, würde der veraltete Validierungsstand sonst über `...profile`
  // dauerhaft im Blob (und im Privacy-Export) landen. Er wird ohnehin bei jedem
  // Read neu berechnet.
  if (profile && typeof profile === "object" && "profilValidierung" in profile) {
    profile = { ...profile };
    delete profile.profilValidierung;
  }
  // Die Mandatskennung ist allein `id`. Mitgeschickte Zweitkennungen werden nie gespeichert.
  const next = {
    ...ohneFelder(base, KENNUNGSFELDER),
    ...ohneFelder(profile, KENNUNGSFELDER),
    id: base.id,
    fullName: stringValue(profile.fullName, base.fullName),
    party: optionalProfileText(profile.party, base.party),
    faction: optionalProfileText(profile.faction, base.faction),
    function: stringValue(profile.function, base.function),
    constituency: optionalProfileText(profile.constituency, base.constituency),
    state: optionalProfileText(profile.state, base.state),
    location: optionalProfileText(profile.location, base.location),
    committee: stringValue(profile.committee, base.committee),
    committees: arrayValue(profile.committees, profile.committee ? [profile.committee] : base.committees),
    focusTopics: arrayValue(profile.focusTopics, base.focusTopics),
    topicPriorities: topicPriorityValue(profile.topicPriorities, base.topicPriorities),
    regionalInterests: arrayValue(profile.regionalInterests, base.regionalInterests),
    relevantMinistries: arrayValue(profile.relevantMinistries, base.relevantMinistries),
    monitoringTargets: arrayValue(profile.monitoringTargets, base.monitoringTargets),
    outputNeeds: arrayValue(profile.outputNeeds, base.outputNeeds),
    opponents: arrayValue(profile.opponents, base.opponents),
    localMedia: arrayValue(profile.localMedia, base.localMedia),
    communicationStyle: stringValue(profile.communicationStyle, base.communicationStyle),
    noGoTopics: arrayValue(profile.noGoTopics, base.noGoTopics),
    mainQuestion: optionalProfileText(profile.mainQuestion, base.mainQuestion)
  };
  // Bei einem Parteiwechsel braucht die Fraktion eine ausdrückliche Bestätigung.
  if (profile.faction === undefined && !gleichePartei(base.party, next.party)
      && !afdZugehoerigkeit(base.faction)) {
    next.faction = "";
  }
  next.role = stringValue(profile.role, base.role || next.function);
  // Kontotyp + politische Ebene (Bundestag/Landtag) persistieren — Grundlage fuer
  // profilbasierte Ingestion und Admin-Vollstaendigkeitspruefung.
  next.accountType = stringValue(profile.accountType, base.accountType || "abgeordneter");
  next.parliamentType = stringValue(profile.parliamentType, base.parliamentType || "");
  next.politicalLevel = stringValue(profile.politicalLevel, base.politicalLevel || "Bund");
  synchronizeMandateLevel(next, profile, base);
  // Ein explizites Array ist die vollstaendige Auswahl, auch wenn es leer ist.
  // Das alte Einzelfeld bleibt als Primaerausschuss kompatibel, darf die Liste
  // aber weder auf einen Eintrag kuerzen noch eine geloeschte Auswahl beleben.
  if (Object.hasOwn(profile, "committees")) {
    next.committees = uniqueTextValues(arrayValue(profile.committees, base.committees));
    next.committee = next.committees[0] || "";
  } else if (Object.hasOwn(profile, "committee")) {
    next.committee = optionalProfileText(profile.committee, base.committee);
    next.committees = next.committee ? [next.committee] : [];
  }
  if ((Object.hasOwn(profile, "committees") || Object.hasOwn(profile, "committee"))
      && !Object.hasOwn(profile, "committeeUnknown")) {
    next.committeeUnknown = !next.committees.length;
  }
  // Themen und Gewichte beschreiben dieselbe aktive Auswahl. Ein reiner
  // Mandats-/Stil-PATCH laesst beides unveraendert; eine explizite Themenliste
  // oder Gewichtsmap ersetzt die Auswahl statt Alt-Themen anzusammeln.
  const topicsSent = Object.hasOwn(profile, "focusTopics");
  const prioritiesSent = profile.topicPriorities && typeof profile.topicPriorities === "object"
    && !Array.isArray(profile.topicPriorities);
  if (topicsSent || prioritiesSent) {
    next.focusTopics = uniqueTextValues(topicsSent ? next.focusTopics : Object.keys(next.topicPriorities));
    next.topicPriorities = Object.fromEntries(next.focusTopics.map(topic => [topic, next.topicPriorities[topic] || 1]));
  }
  next.reportingTopics = arrayValue(profile.reportingTopics, base.reportingTopics);
  next.currentCampaigns = arrayValue(profile.currentCampaigns, base.currentCampaigns);
  next.publicPositions = arrayValue(profile.publicPositions, base.publicPositions);
  next.keyAudiences = arrayValue(profile.keyAudiences, base.keyAudiences);
  next.riskTopics = arrayValue(profile.riskTopics, base.riskTopics);
  next.opportunityTopics = arrayValue(profile.opportunityTopics, base.opportunityTopics);
  // Umsetzungsnotiz §8: "Bevorzugte Kanaele" ist kein UI-Feld mehr (war Dublette zu
  // den Buero-Formaten). Die Kanal-Passung im Scoring (channelFactor) braucht aber
  // weiterhin eine Quelle -> aus den aktiven officeFormats ableiten. Explizit
  // gesendete preferredChannels (Admin/API-Altpfade) gewinnen weiterhin.
  // Explizit gesendetes officeFormats gewinnt (auch []: "alle Formate abgewaehlt"
  // muss die Kanaele ehrlich leeren, nicht den alten Stand einfrieren); ohne das
  // Feld im Body zaehlt der gespeicherte Bestand.
  const officeFormatsSent = Array.isArray(profile.officeFormats);
  if (Object.hasOwn(profile, "preferredChannels")) {
    next.preferredChannels = arrayValue(profile.preferredChannels, base.preferredChannels);
  } else if (officeFormatsSent) {
    next.preferredChannels = deriveChannelsFromOfficeFormats(profile.officeFormats);
  } else {
    next.preferredChannels = base.preferredChannels;
  }
  next.officeHandoffMethod = officeHandoffMethodValue(profile.officeHandoffMethod, base.officeHandoffMethod);
  next.upcomingAppointments = appointmentValue(profile.upcomingAppointments, base.upcomingAppointments);
  // Mehrmandantenfaehigkeit Phase 2/4: neue strukturierte Profilfelder. Nur
  // uebernehmen, wenn explizit im Body -> sonst Basiswert behalten (Bearbeiten
  // darf nie ungewollt Felder loeschen). profileActive/onboardingStatus tragen
  // Defaults (aktiv / neu), damit Bestandsprofile ohne die Felder gueltig bleiben.
  next.nameVariants = arrayValue(profile.nameVariants, base.nameVariants);
  next.deputyCommittees = arrayValue(profile.deputyCommittees, base.deputyCommittees);
  next.regionalTopics = arrayValue(profile.regionalTopics, base.regionalTopics);
  next.governmentRole = governmentRoleValue(profile.governmentRole, base.governmentRole);
  next.onboardingStatus = onboardingStatusValue(profile.onboardingStatus, base.onboardingStatus);
  next.profileActive = profileActiveValue(profile.profileActive, base.profileActive);
  next.aiBudgetDailyCents = budgetCentValue(profile.aiBudgetDailyCents, base.aiBudgetDailyCents);
  next.aiBudgetMonthlyCents = budgetCentValue(profile.aiBudgetMonthlyCents, base.aiBudgetMonthlyCents);
  return next;
}

// Umsetzungsnotiz §8 — Buero-Format -> Kanal, exakt wie in der Notiz:
// presse->press, anfrage->committee_question, buergerbrief->citizen_dialogue,
// intern->internal_line, Rest direkt (linkedin/x/instagram/rede unveraendert;
// "rede" kennt scoring.js bereits als parlamentarischen Kanal).
const OFFICE_FORMAT_TO_CHANNEL = {
  presse: "press",
  anfrage: "committee_question",
  buergerbrief: "citizen_dialogue",
  intern: "internal_line"
};

function deriveChannelsFromOfficeFormats(formats) {
  if (!Array.isArray(formats)) return [];
  const channels = [];
  for (const format of formats) {
    const key = String(format || "").trim().toLowerCase();
    if (!key) continue;
    const channel = OFFICE_FORMAT_TO_CHANNEL[key] || key;
    if (!channels.includes(channel)) channels.push(channel);
  }
  return channels;
}

// Regierungsrolle: nur erlaubte Enum-Werte, sonst Basiswert (nie raten).
function governmentRoleValue(value, fallback) {
  const allowed = new Set(["regierung", "opposition", "unbekannt"]);
  const v = String(value || "").trim().toLowerCase();
  if (allowed.has(v)) return v;
  return fallback || null;
}

function onboardingStatusValue(value, fallback) {
  const allowed = new Set(["neu", "in_bearbeitung", "abgeschlossen"]);
  const v = String(value || "").trim().toLowerCase();
  if (allowed.has(v)) return v;
  return fallback || "neu";
}

// aktiv: nur ein echter Boolean/„false"-String deaktiviert; Default aktiv.
function profileActiveValue(value, fallback) {
  if (value === true || value === false) return value;
  const v = String(value == null ? "" : value).trim().toLowerCase();
  if (v === "false" || v === "0" || v === "nein" || v === "inaktiv") return false;
  if (v === "true" || v === "1" || v === "ja" || v === "aktiv") return true;
  return fallback === false ? false : true;
}

// KI-Budget in Cent: leere Eingabe -> null (Systemdefault greift). Ungueltige
// Eingabe (<=0/NaN) wird NICHT stillschweigend zu einem Wert gemacht — sie bleibt
// erhalten, damit die Validierung (Phase 5) sie als „fehlerhaft" melden kann.
// Genau 0 als Loesch-/Reset-Signal: null (Systemdefault).
function budgetCentValue(value, fallback) {
  if (value === undefined) return fallback == null ? null : fallback;
  if (value === null || String(value).trim() === "") return null;
  const num = Number(value);
  if (Number.isFinite(num) && num === 0) return null; // 0 = zuruecksetzen auf Default
  if (Number.isFinite(num) && Number.isInteger(num) && num > 0) return num;
  return value; // ungueltig: unveraendert durchreichen -> Validierung meldet „fehlerhaft"
}

function readableNameFromId(id) {
  return String(id || "")
    .split("-")
    .filter(Boolean)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ") || "Neues Mandat";
}

function stringValue(value, fallback) {
  const text = String(value || "").trim();
  return text && !isPlaceholderValue(text) ? text : fallback;
}

function optionalProfileText(value, fallback) {
  return value === undefined ? fallback : String(value == null ? "" : value).trim();
}

function synchronizeMandateLevel(next, profile, base) {
  const levels = [];
  for (const key of ["parliamentType", "politische_ebene", "politicalLevel"]) {
    if (!Object.hasOwn(profile, key)) continue;
    const value = String(profile[key] || "").trim().toLowerCase();
    if (!value) continue;
    const level = value === "bundestag" || key === "politicalLevel" && value === "bund" ? "Bundestag"
      : value === "landtag" || key === "politicalLevel" && value === "land" ? "Landtag" : null;
    if (!level) throw accounts.httpError(400, "Bitte Bundestag oder Landtag als Mandatsebene wählen.");
    levels.push(level);
  }
  if (new Set(levels).size > 1) throw accounts.httpError(400, "Die Angaben zur Mandatsebene widersprechen sich.");
  const level = levels[0];
  if (!level) return;
  next.parliamentType = level;
  next.politicalLevel = level === "Landtag" ? "Land" : "Bund";
  if (Object.hasOwn(next, "politische_ebene")) next.politische_ebene = level.toLowerCase();
  const mandateFunction = /^(Bundestags|Landtags)abgeordnete/i;
  if (Object.hasOwn(profile, "function") && mandateFunction.test(next.function)
      && !next.function.toLowerCase().startsWith(level.toLowerCase())) {
    throw accounts.httpError(400, "Funktion und Mandatsebene widersprechen sich.");
  }
  if (!Object.hasOwn(profile, "function") && mandateFunction.test(next.function)) {
    next.function = next.function.replace(/^(Bundestags|Landtags)/i, `${level}s`);
  }
  if (!Object.hasOwn(profile, "role") && (!base.role || base.role === base.function)) next.role = next.function;
}

function isPlaceholderValue(value) {
  return /^(noch offen|unbekannt|keine angabe|n\/a|none|null|-|—)$/i.test(String(value || "").trim());
}

function officeHandoffMethodValue(value, fallback = "share") {
  const allowed = new Set(["share", "email", "whatsapp", "telegram"]);
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "signal") return "share";
  if (allowed.has(normalized)) return normalized;
  const fallbackValue = String(fallback || "").trim().toLowerCase();
  if (fallbackValue === "signal") return "share";
  return allowed.has(fallbackValue) ? fallbackValue : "share";
}

function arrayValue(value, fallback) {
  if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean);
  if (typeof value === "string") return value.split(/\n|,/).map((entry) => entry.trim()).filter(Boolean);
  return fallback || [];
}

function mergeArrayValue(value, fallback) {
  const primary = arrayValue(value, []);
  const defaults = arrayValue(fallback, []);
  return uniqueTextValues([...primary, ...defaults]);
}

function uniqueTextValues(values) {
  const seen = new Set();
  return values.filter((value) => {
    const text = String(value || "").trim();
    const key = text.toLowerCase();
    if (!text || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function appointmentValue(value, fallback) {
  return arrayValue(value, fallback);
}

function topicPriorityValue(value, fallback) {
  const priorities = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    Object.entries(value).forEach(([topic, priority]) => {
      const cleanTopic = String(topic || "").trim();
      const cleanPriority = Math.max(1, Math.min(5, Number(priority) || 1));
      if (cleanTopic) priorities[cleanTopic] = cleanPriority;
    });
  }
  return value && typeof value === "object" && !Array.isArray(value) ? priorities : fallback || {};
}

// Aktive Mandate (id + Anzeigename) fuer die Mandatsauswahl im Legacy-Zugang.
// Rein datenbankbasiert (aktive Mandate = Zugriffsmenge), kein bevorzugtes Mandat.
async function activeMandateList() {
  const profiles = await listFullProfiles().catch(() => []);
  return (Array.isArray(profiles) ? profiles : [])
    .filter((p) => tenantContext.isActiveMandate(p))
    .map((p) => ({ id: tenantContext.slugifyTenantId(p.id), name: p.fullName || readableNameFromId(p.id) }))
    .filter((m) => m.id)
    .sort((a, b) => a.id.localeCompare(b.id));
}

// Legacy-Zugang ohne aufloesbaren EINZELmandanten: klarer Auswahl-/Leerzustand,
// NIE ein geratener Mandant und KEIN Pilot-/Konfig-Fehler. 0 aktive Mandate -> 200
// Leerzustand; mehrere -> 409 mit Auswahlliste (der Client rendert die Auswahl).
function sendMandateSelectionRequired(response, mandates = []) {
  const list = Array.isArray(mandates) ? mandates : [];
  const status = list.length > 1 ? 409 : 200;
  response.writeHead(status, jsonHeaders());
  response.end(JSON.stringify({
    needsMandateSelection: list.length > 1,
    empty: list.length === 0,
    mandates: list,
    reason: list.length > 1 ? "mehrere-mandanten-auswahl-noetig" : "keine-aktiven-mandanten"
  }, null, 2));
}

// Mandantenaufloesung + Isolation fuer mandantenbezogene Crons.
// Mandate kommen AUSSCHLIESSLICH aus der Datenbank (tenant-context.resolveCronTenants):
// ALLE aktiven Mandate, jedes isoliert. Kein Environment, kein Flag, kein bevorzugtes
// Mandat. 0 aktive Mandate -> sauberer Lauf mit 0 verarbeiteten (ok:true). Eine
// Ladestoerung der Mandantenliste -> ok:false + Systemfehler (von 0-Mandate
// unterscheidbar). Isolation: jedes Mandat in eigenem try/catch — ein fehlerhaftes
// Mandat stoppt die anderen nicht; ein hartes Zeitbudget sorgt fuer eine Antwort.
//
// FAIRNESS (OP-25, Sprint 2026-07-29): die Schleife lief bisher in der ALPHABETISCHEN
// Reihenfolge von listActiveTenantIds gegen dieses harte Zeitbudget — bei knapper
// Laufzeit fiel damit IMMER dasselbe Mandat aus (belegt: 2026-07-24 vier von sechs
// Mandaten über Tage nie gecrawlt; 2026-07-29 nur eines von sieben bis zur
// Matching-Stufe). Die Reihenfolge kommt jetzt aus `cron-fairness.planTenantOrder`:
// ältester letzter VERSUCH zuerst, Mandate ohne Versuch ganz vorn, Kennung nur noch
// als letzter Gleichstandsentscheid. Der Versuch wird VOR der Verarbeitung persistent
// vermerkt (eigene helmut_store-Zeile, keine Migration) — daraus folgt die
// nachrechenbare Obergrenze ceil(n/k). Nicht begonnene Mandate werden NICHT als
// versucht vermerkt und bleiben deshalb im naechsten Lauf vorn.
// `HELMUT_CRON_FAIRNESS=off` ist der Rueckweg fuer bisherige Aufrufer.
// Der Lagepfad verlangt persistenzPflicht und beginnt dann keine Facharbeit.
async function runCronForTenants(cronName, perTenant, { deadlineMs = 240000, runId = null, vorlauf = null, gleichberechtigt = false, persistenzPflicht = false, vorpruefung = null } = {}) {
  const startedMs = Date.now();
  // R-6: die Laufkennung kommt jetzt von AUSSEN, wenn der Aufrufer sie kennt. Nur so kann
  // ein aeusserer Timeout-Catch (Promise.race, der NIE zurueckkehrt) genau DIESEN Lauf
  // vermerken statt versehentlich den vorherigen.
  const laufkennung = runId || helmutRunId(`cron-${cronName}`, startedMs);
  const { tenantIds, reason } = await tenantContext.resolveCronTenants();
  if (!tenantIds.length) {
    // EHRLICHER Grund statt pauschalem "nicht konfiguriert": eine Ladestoerung
    // (Blob/DB nicht erreichbar) meldet ok:false, damit Monitoring sie von einem
    // bewussten Leerlauf unterscheiden kann.
    const ladeStoerung = reason === "mandanten-liste-nicht-ladbar";
    console[ladeStoerung ? "error" : "warn"](`[cron/${cronName}] ${ladeStoerung ? "Mandantenliste nicht ladbar" : "0 aktive Mandate"} — ${reason}.`);
    if (ladeStoerung) {
      await accounts.recordSystemError({ scope: `cron-${cronName}`, message: "Mandantenliste nicht ladbar — Cron-Lauf uebersprungen.", path: `/api/cron/${cronName}` }).catch(() => {});
    }
    return { ok: !ladeStoerung, skipped: true, reason, tenants: 0, results: [] };
  }
  // VORLAUF (optional, Befund 05.09.2026): einmalige, MANDANTENNEUTRALE Arbeit, die sonst
  // je Mandat erneut liefe. Er laeuft NACH der Mandantenaufloesung und VOR der Schleife, damit
  // er die tatsaechliche Mandatsliste kennt. Ein Fehler im Vorlauf bricht den Cron NICHT ab —
  // die Mandate laufen dann unveraendert einzeln weiter (fail-safe, kein falsches Gruen).
  let vorlaufErgebnis = null;
  if (typeof vorlauf === "function") {
    const vorlaufStart = Date.now();
    vorlaufErgebnis = await vorlauf(tenantIds, {
      runId: laufkennung,
      // Absolute Frist des Gesamtlaufs — der Vorlauf teilt sich das Budget mit der
      // Mandatsphase und erhoeht es NICHT.
      fristMs: startedMs + deadlineMs
    }).catch((error) => {
      console.error(`[cron/${cronName}/vorlauf] fehlgeschlagen (Mandate laufen einzeln weiter):`, error && error.message);
      return null;
    });
    console.log(`[cron/${cronName}/vorlauf] ${Date.now() - vorlaufStart}ms mandate=${tenantIds.length}`
      + ` status=${(vorlaufErgebnis && vorlaufErgebnis.status) || "keiner"} lauf=${laufkennung}`);
  }

  async function verarbeiteMandat(tenantId, scheibe) {
    try {
      // Aufrufer, die nur die Mandatskennung erwarten, ignorieren die Zeitscheibe.
      return await perTenant(tenantId, scheibe, vorlaufErgebnis);
    } catch (error) {
      console.error(`[cron/${cronName}] Mandant ${tenantId} fehlgeschlagen (isoliert):`, error && error.message);
      throw error;
    }
  }
  const fairnessAn = cronFairness.fairnessEnabled();
  const lauf = await cronFairness.runTenantsFairly({
    cronName, gleichberechtigt, persistenzPflicht, vorpruefung,
    // Fairness aus -> exakt die alte alphabetische Reihenfolge (ids.sort()) und kein
    // Zustands-IO. Der Rueckweg ist damit eine Env-Variable, kein Deployment.
    reihenfolge: fairnessAn ? "fair" : "unveraendert",
    tenantIds,
    // Der Fristablauf beendet nur das Warten. Die Facharbeit bleibt registriert.
    perTenant: (tenantId, scheibe) => releaseWartung.verfolge(verarbeiteMandat(tenantId, scheibe)),
    runId: laufkennung,
    deadlineMs,
    startedMs,
    staleMs: cronFairness.staleClaimMs(),
    reserveMs: cronFairness.tenantReserveMs(),
    loadState: async () => {
      if (!fairnessAn) return {};
      const gelesen = await readCronFairnessState();
      if (!gelesen.ok) throw new Error(gelesen.fehler || "fairnesszustand-nicht-lesbar");
      return gelesen.state;
    },
    saveState: async (patch, { pruefen = false } = {}) => {
      if (!fairnessAn) return null;
      // `pruefen` (nur beim Registrieren eines Versuchs) laesst die Ablage nach dem
      // Schreiben gegenlesen und begrenzt wiederholen — ein ueberlappender Lauf kann
      // den eigenen Eintrag damit nicht still ueberschreiben. Der zurueckgegebene
      // FERNSTAND macht einen fremden Halter fuer den Aufrufer sichtbar.
      const geschrieben = await saveCronFairnessState(patch, { pruefen });
      if (!geschrieben.ok) throw new Error(geschrieben.fehler || "fairnesszustand-nicht-schreibbar");
      return geschrieben;
    }
  });
  const results = lauf.results;
  const fairness = lauf.fairness;
  // BEOBACHTBARKEIT je Mandat (OP-25): eine Zeile, aus der hervorgeht, wer geplant,
  // begonnen, erfolgreich, fehlgeschlagen und wer aus Zeitmangel NICHT begonnen wurde —
  // plus das voraussichtlich naechste Mandat. Ein global gruener Lauf kann damit nicht
  // mehr verbergen, dass einzelne Mandate wiederholt nicht verarbeitet wurden.
  console.log(`[cron/${cronName}/fairness] geplant=${fairness.geplant.join(",") || "-"}`
    + ` begonnen=${fairness.begonnen.join(",") || "-"}`
    + ` erfolgreich=${fairness.erfolgreich.length} fehlgeschlagen=${fairness.fehlgeschlagen.length}`
    + ` zeitbudget=${fairness.zeitbudget.join(",") || "-"}`
    + ` laeuftBereits=${fairness.laeuftBereits.join(",") || "-"}`
    // Von der SPERRE abgewiesen (ein anderer Lauf hatte das Mandat) — kein Erfolg, kein
    // Fehler, nicht in der Kapazitaet. Getrennt sichtbar, weil nur hier ein Versuchsvermerk
    // ohne Abschluss zurueckbleibt.
    + ` sperreVerweigert=${(fairness.lockVerweigert || []).join(",") || "-"}`
    // Vertagte Mandate (Speicherdruck): NICHT begonnen, kein Versuch, im naechsten
    // Lauf wieder vorn. Getrennt von `zeitbudget`, weil der Grund ein anderer ist.
    + ` vertagt=${(fairness.speicherdruck || []).join(",") || "-"}`
    + ` naechstes=${fairness.naechstesMandat || "-"}`
    + ` kapazitaet=${fairness.kapazitaet}`
    + ` obergrenzeLaeufe=${fairness.obergrenzeLaeufe === null ? "keine-garantie" : fairness.obergrenzeLaeufe}`
    // R-6: Laufkennung + persistierter Laufzustand. Sie verbinden diese Zeile mit dem
    // Laufdatensatz in der Ablage — und machen im Protokoll sichtbar, dass die Zeile nicht
    // mehr die einzige vollstaendige Quelle ist. FEHLT die Zeile (aeusseres Zeitlimit),
    // traegt der Laufdatensatz denselben Stand.
    + ` lauf=${fairness.laufId || "-"}`
    + ` laufzustand=${fairness.laufStatus || "-"}`
    // F-CAS: Gegenprobe gegen die ABLAGE. Ohne sie konnte diese Zeile `erfolgreich=6`
    // melden, waehrend die Fairnesszeile nur fuenf Abschluesse trug (2026-08-02).
    // `-` heisst: gemeldete und persistierte Wahrheit stimmen ueberein.
    + ` abweichung=${(fairness.persistenzAbweichung || []).join(",") || "-"}`
    + ` zustand=${fairnessAn ? (fairness.zustandGeladen && !fairness.zustandFehler ? "ok" : "gestoert") : "aus"}`);
  // SICHTBARKEIT (Incident 2026-07-25): vom Zeitbudget abgeschnittene Mandate
  // standen bisher nur im Antwort-Body, den niemand liest — vier aktive Mandate
  // wurden dadurch über Tage NIE gecrawlt, ohne jedes Signal. Ein Systemfehler
  // macht den Abschnitt im Health-Report/Fehler-Spike sichtbar. Fail-safe.
  const budgetSkipped = results.filter((r) => r && r.skipped && r.reason === "zeitbudget");
  if (budgetSkipped.length) {
    console.error(`[cron/${cronName}] Zeitbudget erschoepft — ${budgetSkipped.length} von ${tenantIds.length} Mandaten NICHT verarbeitet.`);
    await accounts.recordSystemError({
      scope: `cron-${cronName}`,
      // Die Kennungen gehoeren in die Meldung: ohne sie war nicht erkennbar, ob es
      // immer dieselben Mandate trifft — genau das war der Kern von OP-25.
      // UND: der Fall k=0 (kein einziges Mandat begonnen) wird ausdruecklich benannt.
      // Fuer diesen Lauf gibt es KEINE Fortschrittsgarantie — das darf nicht in einer
      // Zahl untergehen, die wie eine Teilverarbeitung aussieht.
      message: fairness.ohneFortschritt
        ? `KEIN Mandat begonnen (0 von ${tenantIds.length}) — Lauf ohne Fortschritt,`
          + ` fuer diesen Lauf gilt KEINE Fairnessgarantie. Restlaufzeit reichte nicht fuer das erste Mandat`
          + ` (${budgetSkipped.map((r) => r.politicianId).join(", ")}). Naechster Lauf beginnt mit ${fairness.naechstesMandat || "unbekannt"}.`
        : `Zeitbudget erschoepft: ${budgetSkipped.length} von ${tenantIds.length} Mandaten nicht verarbeitet`
          + ` (${budgetSkipped.map((r) => r.politicianId).join(", ")}). Naechster Lauf beginnt mit ${fairness.naechstesMandat || "unbekannt"}.`,
      path: `/api/cron/${cronName}`
    }).catch(() => {});
  }
  // Speicherdruck (Absturzpraevention 08.12.2026): vertagte Mandate sind NICHT
  // verarbeitet — das muss sichtbar sein, aber ohne zusaetzlichen Schreibvorgang in
  // der Datenbank. Der Prozess steht unter Druck; ein weiterer Speicher-/Transport-
  // aufruf waere genau das Risiko, das die Schaltung vermeiden soll. Die vollstaendige
  // Bilanz steht in der Lauftelemetrie des Aufrufers (deferred/fehlt).
  const speicherVertagt = results.filter((r) => r && r.skipped && r.reason === speicherSchutz.VERTAGUNGSGRUND);
  if (speicherVertagt.length) {
    console.error(`[cron/${cronName}] Speicherdruck — ${speicherVertagt.length} von ${tenantIds.length} Mandaten vertagt`
      + ` (${speicherVertagt.map((r) => r.politicianId).join(", ")}); kein Versuch registriert,`
      + ` Wiederaufnahme im naechsten Lauf mit ${fairness.naechstesMandat || "unbekannt"}.`);
  }
  // F-CAS: Die Protokollzeile oben behauptet einen Ausgang je Mandat. Deckt die ABLAGE
  // ihn nicht, ist genau das der Vorfall vom 2026-08-02 (`erfolgreich=6` im Log, fuenf
  // Abschluesse in der Zeile). Er bekommt eine EIGENE, zutreffende Meldung — nicht die
  // allgemeine "Reihenfolge ohne Verlaufswissen", die hier sachlich falsch waere.
  const persistenzAbweichung = (fairness.persistenzAbweichung || []);
  if (fairnessAn && persistenzAbweichung.length) {
    console.error(`[cron/${cronName}] Persistenzabweichung — die Ablage traegt NICHT, was dieser Lauf meldet: ${persistenzAbweichung.join(", ")}`);
    await accounts.recordSystemError({
      scope: `cron-${cronName}`,
      message: `Fairness-Persistenz weicht ab: gemeldete und gespeicherte Mandatsausgaenge stimmen nicht ueberein`
        + ` (${persistenzAbweichung.join(", ")}). Die Telemetriezeile dieses Laufs ist NICHT durch die Ablage gedeckt.`,
      path: `/api/cron/${cronName}`
    }).catch(() => {});
  }
  // Ein nicht speicherbarer Fairnesszustand hebt die Garantie auf — das darf nicht
  // still bleiben (CLAUDE.md §4.4). Der Lauf selbst bleibt davon unberuehrt.
  // Die Abweichung oben hat ihre eigene Meldung und wird hier nicht doppelt gemeldet.
  const nurAbweichung = persistenzAbweichung.length > 0
    && fairness.zustandGeladen
    && /^persistenz-abweichung: /.test(String(fairness.zustandFehler || ""));
  if (fairnessAn && !nurAbweichung && (!fairness.zustandGeladen || fairness.zustandFehler)) {
    console.error(`[cron/${cronName}] Fairnesszustand gestoert: ${fairness.zustandFehler || "nicht lesbar"}`);
    await accounts.recordSystemError({
      scope: `cron-${cronName}`,
      message: `Fairnesszustand nicht nutzbar (${fairness.zustandFehler || "nicht lesbar"}) — Reihenfolge ohne Verlaufswissen, keine Fairnessgarantie.`,
      path: `/api/cron/${cronName}`
    }).catch(() => {});
  }
  // `ok` bleibt die Aussage ueber die VERARBEITUNG (der Cron hat geantwortet und die
  // Mandate isoliert abgearbeitet) — sie auf false zu setzen, weil die Buchfuehrung
  // stoerte, wuerde einen erfolgreichen Crawl als Ausfall melden und den Watchdog
  // fehlalarmieren. Die Stoerung steht deshalb als EIGENES Feld daneben, zusaetzlich
  // zum Systemfehler und zur Fehlerzeile im Protokoll: der Lauf sieht nicht sauber aus.
  // Bei Pflichtpersistenz ist die Verarbeitung jedoch gesperrt und ok muss false sein.
  return {
    ok: !persistenzPflicht || (lauf.zustandGeladen && !lauf.zustandFehler),
    ...(persistenzPflicht && (!lauf.zustandGeladen || lauf.zustandFehler)
      ? { reason: "fortsetzung-nicht-bestaetigt" } : {}),
    tenants: tenantIds.length,
    durationMs: Date.now() - startedMs,
    results,
    budgetSkipped: budgetSkipped.length,
    fairnessGestoert: Boolean((fairnessAn || persistenzPflicht) && (!fairness.zustandGeladen || fairness.zustandFehler)),
    // F-CAS: getrennt ausgewiesen, weil es eine ANDERE Aussage ist als ein gestoerter
    // Zustand — hier war der Zustand nutzbar, aber gemeldete und gespeicherte Wahrheit
    // fielen auseinander. Leeres Feld = beide stimmen ueberein.
    persistenzAbweichung,
    ohneFortschritt: Boolean(fairness.ohneFortschritt),
    fairness
  };
}

// =============================================================================================
// OP-25 K1 — SCHATTENPFAD: globale Erfassung EINMAL, danach je Mandat nur die Projektion.
// =============================================================================================
// EINSPRUNG fuer die schweren Crons (`crawl`, `pipeline`). DEFAULT AUS:
// ohne `HELMUT_CRON_GLOBALPHASE` ist der Rueckgabewert exakt derselbe Ausdruck wie vorher —
// `runCronForTenants(cronName, (t) => runSourceCrawl(t), { deadlineMs, runId })`. Es gibt in
// diesem Zweig kein zusaetzliches IO, keine zusaetzliche Abfrage, keinen zusaetzlichen Zustand.
// Vertragstest: `scripts/cron-globalphase-test.js` Abschnitt „Flaggrenze".
//
// OP-25 K2.1 ERGAENZT den Einsprung um einen DRITTEN Pfad. Die Wahl trifft
// `cronGlobalphase.waehleCronPfad()` an genau einer Stelle (fail closed, Default `alt`):
//   `alt`         — unveraendert der heutige Produktionspfad,
//   `globalphase` — K1 (globale Buendelung; durch K2 als nicht aktivierungsfaehig belegt),
//   `kontext`     — K2.1 (globaler Abruf, kontextgebundene Vorgangsbildung).
// Sind BEIDE Flaggen gesetzt, gewinnt der Altpfad — eine widerspruechliche Konfiguration darf
// nie stillschweigend einen Schattenpfad scharf schalten.
function cronSchwererPfad(cronName, { deadlineMs, runId, startedMs }) {
  // ═══ OP-30: SKALIERBARER PFAD, DEFAULT AUS ═══════════════════════════════════════════════
  // Ohne `HELMUT_SCALABLE_PIPELINE` ist dieser Block ein reiner No-Op: eine Flagabfrage ohne
  // IO, ohne Zustand, ohne zusaetzliche Abfrage. Der gesamte Rest der Funktion ist unveraendert.
  //
  // KEINE DOPPELTE EXTERNE ARBEIT: die Rueckkehr ist ein `return` — ist das Flag an, laeuft
  // AUSSCHLIESSLICH die Warteschlange und KEINE der bisherigen Verzweigungen. Es gibt keine
  // Konstellation, in der beide Pfade dieselbe Quelle abrufen.
  if (scalablePipeline.skalierbarerPfadAktiv()) {
    return runCronUeberWarteschlange(cronName, { deadlineMs, runId, startedMs });
  }
  const wahl = cronGlobalphase.waehleCronPfad();
  if (wahl.widerspruch) {
    console.error(`[cron/${cronName}/pfadwahl] HELMUT_CRON_GLOBALPHASE UND HELMUT_CRON_GLOBALABRUF`
      + " sind gleichzeitig gesetzt — die Absicht ist nicht eindeutig. Es laeuft der ALTPFAD.");
  }
  if (wahl.pfad === "alt") {
    // RESTZEITWACHE (§29): das absolute Slotende wandert bis in den Eager-Verstehens-
    // Loop — auch ein spaet gestartetes Mandat versteht nicht mehr ueber das Slotende.
    return runCronForTenants(cronName, (tenantId) => runSourceCrawl(tenantId, { deadlineMs: startedMs + deadlineMs }), { deadlineMs, runId });
  }
  return runCronMitGlobalerPhase(cronName, {
    deadlineMs, runId, startedMs,
    buendelung: wahl.pfad === "kontext" ? "kontext" : "global"
  });
}

// OP-30 — SCHWERER CRON UEBER DIE ARBEITSWARTESCHLANGE.
// Er aendert WEDER Cron-Zeiten NOCH Zeitbudgets: derselbe Slot, dasselbe `deadlineMs`. Was
// sich aendert, ist die Aufteilung INNERHALB des Slots:
//   1. PLANEN (billig, kein externer Abruf) — der Bedarf aller aktiven Mandate wird
//      kompiliert und idempotent eingereiht. Das ist der Schritt, der nicht mehr an der
//      Mandatszahl scheitert: er macht kein IO je Mandat ausser dem Quellenplan.
//   2. ARBEITEN (teuer) — bis das Zeitbudget aufgebraucht ist. Was nicht mehr passt, bleibt
//      in der Warteschlange und wird vom naechsten Slot oder einem parallelen Worker geholt.
//      GENAU DAS ist der Unterschied zum Bestandspfad: dort war unerledigte Arbeit nach dem
//      Slot verloren und musste im naechsten Lauf neu entdeckt werden.
// ── DER NARRATIVSLOT — EINE Umsetzung fuer BEIDE Morgenslots ────────────────────────────────
// Frueher stand dieser Ablauf inline in `/api/cron/lage-briefing`. Mit einem zweiten Slot
// (`/api/cron/lage-briefing-nachlauf`) waere daraus eine Kopie geworden — und Kopien laufen
// auseinander. Genau ein Ablauf, zwei Aufrufer; der einzige Unterschied ist der Name des
// Slots in Telemetrie und Log.
//
// PARALLELITAET: die Morgenslots duerfen eine EIGENE bekommen. Der allgemeine Standard
// (`HELMUT_WORKER_PARALLEL`, Vorgabe 2) ist bewusst klein, weil `source_fetch` gegen die
// Google-Drosselung laeuft — dort schaden mehr Worker. Das Lage-Narrativ ruft kein Google
// an; es wartet auf das Modell. `HELMUT_NARRATIV_PARALLEL` hebt deshalb NUR die Morgenslots
// an, ohne die Crawl-/Pipeline-Slots zu beruehren. Ohne die Variable gilt unveraendert der
// allgemeine Wert. Die harte Klemmung (1..8) von `worker-betrieb.grenzenAusEnv` gilt fuer
// beide Wege — ein Aufrufer kann sie nicht umgehen.
function narrativSlotGrenzen() {
  const parallel = Number(String(process.env.HELMUT_NARRATIV_PARALLEL || "").trim());
  return {
    // SLOTBUDGET 270 s — dieselbe Zahl, die die schweren Crons (`crawl`, `pipeline`) seit
    // jeher als Frist gegen `maxDuration: 300` fahren. Vorher standen hier
    // 230 s; die slotgenaue Simulation hat gezeigt, was diese 40 s wert sind: bei 200
    // Mandaten, Parallelitaet 8 und zwei Morgenslots werden mit 230 s 199 von 200 Narrativen
    // im Morgenfenster fertig, mit 270 s alle 200 (Reserve 39,5 % statt 35 %). Der eine
    // fehlende war KEIN Kapazitaetsproblem, sondern eine Wiederholung, die kurz nach dem
    // Slotende faellig wurde. 270 s sind gegenueber 300 s dieselbe Sicherheitsmarge, die der
    // Bestand schon faehrt — kein neues Risiko, nur eine ungenutzte Reserve gehoben.
    budgetMs: 270000,
    leaseMs: 300000,
    stapel: Math.max(1, Number(process.env.HELMUT_WORKER_BATCH) || 10),
    // LEERLAUFWARTEN, nur hier: ein Worker, der selbst Arbeit zurueckgestellt hat, wartet
    // 20 s und schaut noch einmal nach, statt den Slot mit ungenutztem Budget zu beenden.
    // Der Wiederholungs-Backoff beginnt bei 15–30 s (`scalable-pipeline.backoffMs`) — genau
    // die Spanne, die sonst zwischen zwei Morgenslots verlorenginge. Ohne eigene
    // Zurueckstellung wartet niemand; ein leerer Morgen kostet keine Sekunde extra.
    leerlaufWarteMs: 20000,
    ...(Number.isFinite(parallel) && parallel > 0 ? { parallel } : {})
  };
}

async function narrativSlotLauf({ slot = "morgen", startMs = Date.now(), runId = null } = {}) {
  // BELEGTER FEHLER (Abschlussreview PR #236, Befund R2): hier fehlte der Tagesplan.
  // Ohne ihn ist `scopeMax` in JEDER Reservierung null — der Mandantenanteil aus
  // `llm-budget-fair` wird nie gezogen und es entsteht kein Bereichsverbrauch. Genau
  // Befund O1, bei dem Verbraucher, fuer den O1 gebaut wurde. `tagesplanFuerLauf` plant
  // NICHTS — es liest die aktiven Profile und rechnet die Zuteilung. Schlaegt es fehl, ist
  // der Plan `null` und der Worker meldet das ehrlich als `budgetSchicht: "ohne-tagesplan"`.
  const narrativTagesplan = await scalablePipeline
    .tagesplanFuerLauf({ jetztMs: startMs })
    .catch(() => null);
  const durchlauf = await workerBetrieb.durchlauf({
    kennung: runId,
    grenzen: narrativSlotGrenzen(),
    tagesplan: narrativTagesplan,
    typen: ["tenant_narrative"]
  });
  // BELEGTER FEHLER (Abschlussreview PR #236, Befund R3): der Status stand auf `success`,
  // sobald der Worker ueberhaupt STARTETE. Fehlte die Migration, war die Warteschlange
  // unerreichbar, der Altpfad durch das Flag abgeschaltet und es entstand KEIN einziges
  // Narrativ — gemeldet wurde trotzdem ein Erfolg. Das ist genau das falsche Gruen, das
  // CLAUDE.md §4.4 verbietet.
  const narrativBilanzen = Array.isArray(durchlauf.bilanzen) ? durchlauf.bilanzen : [];
  const warteschlangeVerfuegbar = durchlauf.gestartet !== false
    && narrativBilanzen.length > 0
    && narrativBilanzen.some((b) => b && b.verfuegbar !== false);
  const narrativGrund = warteschlangeVerfuegbar
    ? null
    : ((narrativBilanzen.find((b) => b && b.grund) || {}).grund
      || durchlauf.grund || "warteschlange-nicht-verfuegbar");
  const lageTelemetrie = await recordProcessRun({
    process: slot === "nachlauf" ? "briefing-lage-nachlauf" : "briefing-lage",
    runId, mode: "warteschlange", location: helmutExecLocation(),
    startedAt: new Date(startMs).toISOString(), finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startMs,
    processed: durchlauf.erledigt || 0, deferred: durchlauf.zurueckgestellt || 0,
    zielmenge: durchlauf.reserviert || 0,
    status: warteschlangeVerfuegbar ? "success" : "partial"
  });
  console.log(`[cron/lage-briefing/${slot}] ${Date.now() - startMs}ms`
    + ` worker=${durchlauf.worker} reserviert=${durchlauf.reserviert || 0} erledigt=${durchlauf.erledigt || 0}`
    + ` zurueckgestellt=${durchlauf.zurueckgestellt || 0}`
    + ` verfuegbar=${warteschlangeVerfuegbar}${narrativGrund ? ` grund=${narrativGrund}` : ""}`
    + ` tagesplan=${narrativTagesplan ? "ja" : "nein"} lauf=${runId}`);
  return {
    ...durchlauf,
    pfad: "warteschlange",
    slot,
    ok: warteschlangeVerfuegbar,
    verfuegbar: warteschlangeVerfuegbar,
    grund: narrativGrund,
    tagesplanVorhanden: Boolean(narrativTagesplan),
    lauftelemetrie: { gespeichert: lageTelemetrie.ok, vollstaendig: lageTelemetrie.vollstaendig, fehler: lageTelemetrie.fehler }
  };
}

async function runQuellenArbeitsfenster(cronName, adminAuftrag = null, { operator = false, ganztags = false } = {}) {
  const result = await quellenArbeitsfenster.fuehreAus({ adminAuftrag, ganztags, arbeit: async ({ freigabe, startMs }) => {
    const runId = adminAuftrag ? require("./lib/helmut/quellen-adminstart").laufId(adminAuftrag) : helmutRunId(`cron-${cronName}`, startMs);
    return require("./lib/helmut/quellenarchitektur/cron-abdeckung").runQuellenCronMitAbdeckung(
      () => withTimeout(runCronUeberWarteschlange(cronName, {
        deadlineMs: 270000, runId, startedMs: startMs, arbeitsfenster: freigabe, operator
      }), Math.max(1, startMs + 280000 - Date.now()), `quellenfenster-${cronName}`)
        .catch(async (error) => {
          if (!/^Timeout nach \d+ms: quellenfenster-/.test(String(error?.message || ""))) throw error;
          const vermerk = await markiereAeusseresCronTimeout(cronName, runId, startMs);
          return { ok: false, bounded: true, reason: "quellenfenster-timeout",
            lauf: { laufId: runId, timeoutVermerkGespeichert: Boolean(vermerk && vermerk.ok) } };
        }),
      { runId, cronName, deadlineAt: startMs + 290000 }
    );
  } });
  console.log(`[cron/${cronName}/arbeitsfenster] ok=${result.ok === true}`
    + ` slot=${result.arbeitsfenster?.slot || "keiner"}`
    + ` grund=${result.grund || result.reason || "zugelassen"}`
    + ` limit=${result.limit || "keines"}`);
  return result;
}

async function runCronUeberWarteschlange(cronName, optionen) {
  return quellenWarteschlangenlauf.runCronUeberWarteschlange(cronName, { ...optionen, buildV3Briefing });
}

// Der neue Ablauf. Er aendert WEDER Cron-Zeiten NOCH Zeitbudgets: `deadlineMs` ist unveraendert
// (270 000 ms), es wird lediglich AUFGETEILT — globale Phase zuerst, Rest an die Mandatsphase.
// Die Mandatsphase laeuft durch die UNVERAENDERTE Fairnessschleife `runCronForTenants`, damit
// Reihenfolge, Losentscheid, Sperren, Laufdatensatz (R-6) und Fehlerisolation exakt gleich
// bleiben — nur die Arbeit je Mandat ist eine andere.
async function runCronMitGlobalerPhase(cronName, { deadlineMs = 270000, runId = null, startedMs = null, buendelung = "global" } = {}) {
  const start = Number(startedMs) || Date.now();
  const laufkennung = runId || helmutRunId(`cron-${cronName}`, start);
  const { tenantIds } = await tenantContext.resolveCronTenants();
  if (!tenantIds.length) {
    // 0 Mandate ODER Ladestoerung: unveraendert der bestehende, ehrliche Pfad inklusive
    // Systemfehler und Unterscheidung der beiden Faelle. Keine globale Phase ohne Mandate.
    return runCronForTenants(cronName, async () => ({ skipped: true, reason: "keine-mandate" }), { deadlineMs, runId: laufkennung });
  }

  // REIHENFOLGE der globalen Phase = Fairnessreihenfolge. Bei knapper Zeit wird damit das
  // Mandat zuerst versorgt, das am laengsten wartet. Blockierte Mandate haengen HINTEN an,
  // fallen aber nicht heraus: ihre Quellen gehoeren in den globalen Korpus, auch wenn ihre
  // Projektion in diesem Lauf ausfaellt (Vollstaendigkeit der Vereinigungsmenge).
  let reihenfolge = tenantIds;
  if (cronFairness.fairnessEnabled()) {
    try {
      const gelesen = await readCronFairnessState();
      if (gelesen && gelesen.ok) {
        const plan = cronFairness.planTenantOrder({
          cronName, tenantIds, state: gelesen.state, nowMs: Date.now(), staleMs: cronFairness.staleClaimMs()
        });
        const geordnet = Array.isArray(plan && plan.order) ? plan.order : [];
        reihenfolge = [...geordnet, ...tenantIds.filter((id) => !geordnet.includes(id))];
      }
    } catch (error) {
      console.warn(`[cron/${cronName}/globalphase] Fairnessreihenfolge nicht lesbar (${error && error.message}) — uebergebene Reihenfolge.`);
    }
  }

  // BUDGETAUFTEILUNG — keine Erhoehung. Die globale Phase bekommt hoechstens ihr bisheriges
  // Erfassungsbudget (`HELMUT_CRAWL_GESAMTBUDGET_MS`, heute 240 000 ms) und nie mehr als die
  // Restzeit abzueglich der Projektionsreserve; sie faellt dabei nie unter die Haelfte der
  // Restzeit (sonst koennte eine wachsende Mandatszahl die Erfassung aushungern).
  const aufteilung = cronGlobalphase.budgetAufteilung({
    restMs: Math.max(0, (start + deadlineMs) - Date.now()),
    mandate: tenantIds.length,
    projektionMs: cronGlobalphase.projektionsBudgetMs(),
    globalMaxMs: Number(process.env.HELMUT_CRAWL_GESAMTBUDGET_MS || 240000)
  });

  const globalStart = Date.now();
  const global = await runGlobaleErfassung({
    tenantIds: reihenfolge,
    budgetMs: aufteilung.globalMs,
    startedMs: globalStart,
    runId: `${laufkennung}-global`,
    buendelung
  }).catch((error) => ({
    datenstand: cronGlobalphase.datenstandVersiegeln(
      cronGlobalphase.datenstandNeu({ laufId: `${laufkennung}-global`, startAt: globalStart, mandate: tenantIds.length }),
      { nowMs: Date.now(), fehler: [{ schritt: "erfassung", grund: String((error && error.message) || "unbekannt"), fatal: true }] }
    )
  }));
  const datenstand = global && global.datenstand;
  const vermerk = cronGlobalphase.datenstandVermerk(datenstand);
  const globalDauerMs = Date.now() - globalStart;
  console.log(`[cron/${cronName}/globalphase] ${globalDauerMs}ms status=${vermerk.status} quellen=${vermerk.quellen}`
    + ` rohdokumente=${vermerk.rohdokumente} verstanden=${vermerk.verstanden} frisch=${vermerk.frisch}`
    + ` budgetGlobalMs=${aufteilung.globalMs} reserveMs=${aufteilung.projektionsReserveMs}`
    + ` restMs=${Math.max(0, (start + deadlineMs) - Date.now())} lauf=${vermerk.laufId || "-"}`);

  // KEINE PROJEKTION AUF EINEM UNBRAUCHBAREN DATENSTAND. Ein fehlgeschlagener oder ein noch
  // nicht versiegelter globaler Lauf darf keine Mandatsprojektion erzeugen — die waere danach
  // als „frisch gerechnet" sichtbar, obwohl ihr die Datengrundlage fehlt (CLAUDE.md §4.3/§4.4).
  if (!cronGlobalphase.datenstandVerwendbar(datenstand)) {
    const uebersprungen = Boolean(global && global.uebersprungen);
    console.error(`[cron/${cronName}/globalphase] Datenstand nicht verwendbar (${vermerk.status})`
      + ` — Mandatsphase NICHT gestartet (${tenantIds.length} Mandate).`);
    if (!uebersprungen) {
      await accounts.recordSystemError({
        scope: `cron-${cronName}`,
        message: `Globale Erfassung ${vermerk.status} — keine Mandatsprojektion in diesem Lauf`
          + ` (${tenantIds.length} Mandate nicht aktualisiert, Lauf ${vermerk.laufId || "unbekannt"}).`,
        path: `/api/cron/${cronName}`
      }).catch(() => {});
    }
    return {
      ok: false,
      tenants: tenantIds.length,
      durationMs: Date.now() - start,
      results: [],
      globalphase: { ...vermerk, dauerMs: globalDauerMs, uebersprungen, budget: aufteilung },
      // Kein Mandat wurde begonnen: das ist ein Lauf OHNE Fortschritt, nicht ein stiller Erfolg.
      ohneFortschritt: true
    };
  }

  const restMs = Math.max(0, (start + deadlineMs) - Date.now());
  const summary = await runCronForTenants(
    cronName,
    (tenantId) => runMandatsProjektion(tenantId, datenstand, { ausloeser: cronName }),
    { deadlineMs: restMs, runId: laufkennung }
  );
  return {
    ...summary,
    durationMs: Date.now() - start,
    globalphase: { ...vermerk, dauerMs: globalDauerMs, budget: aufteilung, restNachGlobalMs: restMs }
  };
}

// R-6 (Beobachtbarkeitsluecke bei aeusserem Timeout): `withTimeout` ist ein `Promise.race`
// und BEENDET die urspruengliche Promise nicht. Greift das aeussere Zeitlimit, kehrt
// `runCronForTenants` NIE zurueck — kein Log, kein Systemfehler, kein Antwortkoerper.
//
// Dieser Vermerk behauptet deshalb NICHT, dass der Lauf beendet sei. Er haelt genau EINE
// Tatsache fest: "zum Zeitpunkt X hatte der Lauf <laufId> noch nicht zurueckgegeben."
// Schreibt die weiterlaufende Promise danach doch noch ihren Abschluss, hebt der (monotone
// Verschmelzung, LAUF_RANG) den Zustand — der Timeout-Zeitpunkt bleibt daneben stehen.
//
// Hart begrenzt und wirft nie: dieser Pfad laeuft bei ~280 s eines 300-s-Fensters. Ein
// haengender Vermerk darf die Antwort nicht kosten.
async function markiereAeusseresCronTimeout(cronName, laufId, startedMs) {
  if (!cronFairness.fairnessEnabled()) return { ok: false, uebersprungen: true, grund: "fairness-aus" };
  try {
    const vermerk = await withTimeout(
      saveCronFairnessState(cronFairness.laufTimeoutPatch({
        cronName, laufId, startAt: startedMs, nowMs: Date.now()
      })),
      5000,
      `cron-${cronName}-timeoutvermerk`
    );
    if (!vermerk || !vermerk.ok) {
      console.error(`[cron/${cronName}] Timeoutvermerk NICHT gespeichert: ${(vermerk && vermerk.fehler) || "unbekannt"}`);
      return { ok: false, fehler: (vermerk && vermerk.fehler) || "unbekannt" };
    }
    console.error(`[cron/${cronName}] aeusseres Zeitlimit — Laufdatensatz ${laufId} als abgebrochen vermerkt`
      + " (der Lauf selbst kann intern weiterlaufen).");
    return { ok: true };
  } catch (error) {
    console.error(`[cron/${cronName}] Timeoutvermerk fehlgeschlagen: ${error && error.message}`);
    return { ok: false, fehler: error && error.message };
  }
}

// Cron-Autorisierung — FAIL CLOSED.
// Schreibt bei Ablehnung selbst die Antwort und gibt false zurueck; bei Erfolg true.
// - Fehlt CRON_SECRET: Endpoint ist NICHT offen, sondern 503 mit klarer Meldung.
// - Falsches/fehlendes Secret: 403.
// So kann eine vergessene Env-Variable die Cron-Routen (Voll-Crawl, Pipeline,
// Briefing, Health) niemals weltweit ausloesbar machen.
function authorizeCron(request, url, response) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    response.writeHead(503, jsonHeaders());
    response.end(JSON.stringify({
      error: "Cron-Endpunkte sind deaktiviert: CRON_SECRET ist auf dem Server nicht gesetzt. Bitte die Umgebungsvariable CRON_SECRET in der Hetzner-Betriebsumgebung setzen."
    }, null, 2));
    return false;
  }
  const header = request.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : allowQuerySecrets()
      ? url.searchParams.get("secret")
      : "";
  if (!token || !timingSafeEqual(token, secret)) {
    response.writeHead(403, jsonHeaders());
    response.end(JSON.stringify({ error: "Forbidden: ungültiges oder fehlendes Cron-Secret." }, null, 2));
    return false;
  }
  return true;
}

function sendUnauthorized(response) {
  response.writeHead(401, jsonHeaders());
  response.end(JSON.stringify({ error: "Unauthorized" }, null, 2));
}

function sendNotFound(response) {
  response.writeHead(404, jsonHeaders());
  response.end(JSON.stringify({ error: "Not found" }, null, 2));
}

function sendForbidden(response, error = "Forbidden", reason = null) {
  response.writeHead(403, jsonHeaders());
  response.end(JSON.stringify(reason ? { error, reason } : { error }, null, 2));
}

// ---------------------------------------------------------------------------
// TEMPORAERE DEBUG-ENDPUNKTE (Live-Gang-Diagnose) — nach Live-Gang entfernen
// ---------------------------------------------------------------------------

// SICHERHEIT: bevorzugt (wie hasAdminBypass/authorizeCron) den Authorization-Header;
// ein Secret in der Query-String landet sonst in Access-Logs/Referer/Browserverlauf.
// Query-Secret nur noch, wenn explizit ueber HELMUT_ALLOW_QUERY_SECRETS=true erlaubt
// (vorher war das hier die einzige Stelle im Code, die dieses Flag ignorierte).
function isDebugSecretOk(request, url) {
  // Konsistent mit hasAdminBypass: HELMUT_ADMIN_SECRET, ersatzweise CRON_SECRET.
  // Bleibt fail-closed (kein Secret gesetzt -> 404) und admin-/secret-geschützt.
  const secret = process.env.HELMUT_ADMIN_SECRET || process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request?.headers?.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : allowQuerySecrets()
      ? url.searchParams.get("secret")
      : "";
  return Boolean(token) && timingSafeEqual(token, secret);
}

async function handleDebugRequest(request, response, url) {
  // Ohne ?politicianId: einziges aktives Mandat aufloesen (kein bevorzugtes Mandat).
  // Mehrere/keine aktiven Mandate -> Auswahl-/Leerzustand statt generischem 500
  // (der zudem die systemErrors-Metrik verschmutzen wuerde).
  const angabe = auth.mandatsangabe(url.searchParams.get("politicianId") || url.searchParams.get("profileId"));
  if (angabe.genannt && !angabe.gueltig) return sendMandatsangabeUngueltig(response);
  let politicianId = angabe.id;
  if (!politicianId) politicianId = (await tenantContext.resolveActiveTenant({ deps: { listProfiles: listFullProfiles } })).tenantId;
  if (!politicianId) return sendMandateSelectionRequired(response, await activeMandateList());

  // ZUSTANDSAENDERNDE Debug-Endpunkte nur per POST (Review-Fix, Phase 9):
  // Sie schreiben in Store/DB, stossen Crawls/KI-Laeufe an oder heben Sperren/
  // Kostenbremsen auf. GET bleibt fuer alle rein lesenden Diagnosen. POST mit
  // Bearer-Secret passiert den globalen CSRF-Guard via hasAdminBypass — die
  // Operator-Aufrufe brauchen nur -X POST zusaetzlich. Kein Link/Prefetch/
  // Verlauf-Klick kann so je einen Schreiblauf ausloesen.
  const DEBUG_WRITE_PATHS = new Set([
    "/api/debug/crawl",
    "/api/debug/run-understanding",
    "/api/debug/create-test-vorgang",
    "/api/debug/reset-failed-kos",
    "/api/debug/release-understanding-lock"
    // reset-llm-budget hat einen eigenen POST-Guard mit Budget-spezifischem Hinweis.
  ]);
  if (DEBUG_WRITE_PATHS.has(url.pathname) && request.method !== "POST") {
    response.writeHead(405, jsonHeaders());
    response.end(JSON.stringify({
      error: "Dieser Debug-Endpunkt aendert Zustand und verlangt POST.",
      aufruf: `curl -X POST -H "Authorization: Bearer $CRON_SECRET" <url>`
    }, null, 2));
    return undefined;
  }

  // GET /api/debug/status — Env-Flags + Storage, KEINE Secrets
  if (url.pathname === "/api/debug/status") {
    const storage = getStorageStatus();
    return sendJson(response, {
      timestamp: new Date().toISOString(),
      flags: {
        HELMUT_AUTH_MODE: process.env.HELMUT_AUTH_MODE || "(nicht gesetzt — Legacy-Pilotgate aktiv!)",
        HELMUT_ADMIN_EMAIL_set: Boolean(process.env.HELMUT_ADMIN_EMAIL),
        HELMUT_ADMIN_PASSWORD_set: Boolean(process.env.HELMUT_ADMIN_PASSWORD),
        HELMUT_ADMIN_RESET: process.env.HELMUT_ADMIN_RESET || "(nicht gesetzt)",
        HELMUT_STORAGE_BACKEND: process.env.HELMUT_STORAGE_BACKEND || "(nicht gesetzt)",
        SUPABASE_URL_set: Boolean(process.env.SUPABASE_URL),
        SUPABASE_SERVICE_ROLE_KEY_set: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
        AZURE_OPENAI_KEY_set: Boolean(process.env.AZURE_OPENAI_KEY),
        AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT || "(nicht gesetzt)",
        AZURE_OPENAI_DEPLOYMENT: process.env.AZURE_OPENAI_DEPLOYMENT || "(nicht gesetzt)",
        PILOT_SECRET_set: Boolean(process.env.PILOT_SECRET),
        CRON_SECRET_set: Boolean(process.env.CRON_SECRET),
        HELMUT_V3_STORE: process.env.HELMUT_V3_STORE || "(nicht gesetzt)",
        HELMUT_V3_MATCHING: process.env.HELMUT_V3_MATCHING || "(nicht gesetzt)",
        HELMUT_V3_LAZY_UNDERSTANDING: process.env.HELMUT_V3_LAZY_UNDERSTANDING || "(nicht gesetzt)",
        HELMUT_V3_OFFICE: process.env.HELMUT_V3_OFFICE || "(nicht gesetzt)",
        HELMUT_UNDERSTANDING_LOCK: process.env.HELMUT_UNDERSTANDING_LOCK || "(nicht gesetzt)",
        HELMUT_LLM_BUDGET_FAIL_CLOSED: process.env.HELMUT_LLM_BUDGET_FAIL_CLOSED || "(nicht gesetzt)",
        DIP_API_KEY_set: Boolean(process.env.DIP_API_KEY),
        HELMUT_DIP_PRIMARY: process.env.HELMUT_DIP_PRIMARY || "(nicht gesetzt)",
      },
      storage,
      loginDiagnosis: {
        accountModeActive: String(process.env.HELMUT_AUTH_MODE || "").trim().toLowerCase() === "accounts",
        adminEmailConfigured: Boolean(process.env.HELMUT_ADMIN_EMAIL),
        adminPasswordConfigured: Boolean(process.env.HELMUT_ADMIN_PASSWORD),
        hint: String(process.env.HELMUT_AUTH_MODE || "").trim().toLowerCase() !== "accounts"
          ? "HELMUT_AUTH_MODE ist NICHT 'accounts' — Login unmoeglich! In der Hetzner-Betriebsumgebung setzen."
          : !process.env.HELMUT_ADMIN_EMAIL || !process.env.HELMUT_ADMIN_PASSWORD
            ? "HELMUT_ADMIN_EMAIL oder HELMUT_ADMIN_PASSWORD fehlt — kein Admin-User kann angelegt werden."
            : "Flags korrekt gesetzt. Seed-Status pruefen mit /api/debug/seed-status?secret=..."
      }
    });
  }

  // GET /api/debug/seed-status — Prueft ob Admin-User existiert
  if (url.pathname === "/api/debug/seed-status") {
    return handleAsync(response, async () => {
      const status = await accounts.getSetupStatus({ includeSensitive: true });
      return { debug: true, ...status };
    });
  }

  // POST /api/debug/crawl?politicianId=test-mdb&secret=... — Crawl ausfuehren
  if (url.pathname === "/api/debug/crawl") {
    if (quellenAusfuehrungAusgelagert()) return quellenstartAusgelagert(response);
    return handleAsync(response, async () => {
      // NO-PAID-MODELL-GRENZE (Operator-only, fail-closed): dieser Pfad ist bereits
      // global admin-/secret-geschuetzt (isDebugSecretOk). NUR bei exakt
      // `noPaidModel=1` wird der Schalter weitergereicht; jeder andere Wert (0, true,
      // leer, fehlend) bedeutet Normalpfad. Die regulaeren Pfade /api/crawl/run,
      // /api/pipeline/run und alle Cron-Aufrufe setzen die Option nie.
      const noPaidModel = url.searchParams.get("noPaidModel") === "1";
      const result = noPaidModel
        ? await runSourceCrawl(politicianId, { noPaidModel: true })
        : await runSourceCrawl(politicianId);
      return { debug: true, politicianId, noPaidModel, result };
    });
  }

  // GET /api/debug/briefing?politicianId=test-mdb&vorgangId=test&secret=...
  // V3: zeigt das frisch aus Knowledge Objects erzeugte Briefing (kein V2-Blob).
  if (url.pathname === "/api/debug/briefing") {
    const vorgangId = url.searchParams.get("vorgangId") || "";
    return handleAsync(response, async () => {
      const profile = await activeProfile(politicianId);
      const [briefing, ko] = await Promise.all([
        buildV3Briefing(profile, politicianId),
        vorgangId ? getKnowledgeObjectByVorgang(vorgangId) : Promise.resolve(null)
      ]);
      return {
        debug: true,
        engine: "v3",
        politicianId,
        vorgangId: vorgangId || "(nicht angegeben)",
        profile: profile ? { id: profile.id, name: profile.fullName } : null,
        briefing: briefing
          ? { engine: "v3", date: briefing.generatedAt, available: Boolean(briefing.available), items: briefing.items?.length || 0 }
          : null,
        knowledgeObject: ko || null,
        storageStatus: getStorageStatus()
      };
    });
  }

  // POST /api/debug/seed-ko?secret=... — legt Test-KnowledgeObject an
  if (url.pathname === "/api/debug/seed-ko" && request.method === "POST") {
    return handleAsync(response, async () => {
      const now = new Date().toISOString();
      const testKo = {
        id: "test-ko-seed-001",
        vorgang_id: "test-vorgang-001",
        headline: "Testvorgang: Rentenpaket 2026",
        was_ist_passiert: "Der Bundestag hat das Rentenpaket 2026 in zweiter Lesung beraten. Die Koalitionsfraktionen haben sich auf einen Kompromiss geeinigt.",
        warum_wichtig: "Das Gesetz betrifft rund 20 Millionen Rentenempfaenger und veraendert den Renteneintritt fuer Jahrgang 1965+.",
        wer_ist_betroffen: "Alle Rentnerinnen und Rentner sowie Erwerbstaetige ab Jahrgang 1965",
        parteien: ["SPD", "Gruene"],
        ausschuesse: ["Ausschuss fuer Arbeit und Soziales"],
        ministerien: ["Bundesministerium fuer Arbeit und Soziales"],
        risiken: "Finanzierungsluecke bei steigender Lebenserwartung moeglich",
        chancen: "Stabilisierung des Rentenniveaus bis 2035",
        zeitdruck: "mittel",
        handlungsempfehlung: "Abstimmungsverhalten pruefen, Pressemitteilung vorbereiten",
        confidence_score: 0.9,
        source_document_count: 3,
        status: "neu",
        understanding_status: "complete",
        mentioned_people: [],
        mentioned_mps: ["Test Politician One"],
        mentioned_parties: ["SPD", "Gruene", "CDU"],
        mentioned_committees: ["Ausschuss fuer Arbeit und Soziales"],
        mentioned_ministries: ["BMAS"],
        mentioned_locations: ["Berlin"],
        mentioned_organizations: ["Deutsche Rentenversicherung"],
        policy_field: "Sozialpolitik",
        // P1-2 Ebenen-Kanon: klein ('bund'), damit der Debug-Seed nicht gegen echte
        // (klein geschriebene) Klassifikationsdaten auseinanderlaeuft.
        political_level: "bund",
        decision_level: "bund",
        instrument: "Gesetz",
        stage: "Beratung",
        tags: ["Rente", "Sozialpolitik", "2026"],
        best_source_url: "https://www.bundestag.de/dokumente/textarchiv/2026/kw01-testvorgang",
        best_link_type: "direct",
        source_trust: "high",
        understanding_model: "debug-seed",
        understanding_tokens: 0,
        created_at: now,
        updated_at: now
      };
      const result = await saveKnowledgeObject(testKo);
      return {
        debug: true,
        seeded: result,
        ko: { id: testKo.id, vorgang_id: testKo.vorgang_id, understanding_status: testKo.understanding_status }
      };
    });
  }

  // /api/debug/admin-fix wurde entfernt (SICHERHEIT): es setzte hinter demselben
  // Debug-Secret wie alle anderen /api/debug/*-Routen unbedingt und ohne Audit-Log das
  // Admin-Passwort auf HELMUT_ADMIN_PASSWORD zurueck/legte den Admin neu an — komplett
  // redundant zum bestehenden, sichereren Bootstrap: ensureAdminSeed() legt den Admin
  // beim Serverstart ohnehin automatisch an, und HELMUT_ADMIN_RESET=1 (+ Neustart) setzt
  // sein Passwort kontrolliert zurueck (inkl. Audit-Log-Eintrag "admin.reset").

  // GET /api/debug/run-understanding?secret=... — Understanding manuell ausloesen.
  // Laedt raw_documents der letzten 30 Tage aus Supabase und ruft
  // runPendingUnderstandingShadow auf. Zeigt Anzahl verarbeiteter Vorgaenge.
  if (url.pathname === "/api/debug/run-understanding") {
    return handleAsync(response, async () => {
      const rawDocs = await listRecentRawDocuments(500);
      const result = await runPendingUnderstandingShadow(rawDocs);
      const processed = (result && result.results && result.results.filter((r) => r && r.status === "saved").length) || 0;
      const skippedNoCluster = (result && result.results && result.results.filter((r) => r && r.status === "skipped-no-cluster").length) || 0;
      console.log(`[debug/run-understanding] rawDocs=${rawDocs.length} processed=${processed} skippedNoCluster=${skippedNoCluster}`);
      return {
        debug: true,
        rawDocsLoaded: rawDocs.length,
        processed,
        skippedNoCluster,
        result
      };
    });
  }

  // GET /api/debug/create-test-vorgang?secret=... — Test-pending-KOs aus letzten 5 raw_documents anlegen.
  // Clustert die neuesten Dokumente deterministisch und legt fuer jeden neuen Cluster
  // einen KO mit status='pending' an. Danach kann /api/debug/run-understanding die KI starten.
  // TEMP: nach erstem erfolgreichen Lauf entfernen.
  if (url.pathname === "/api/debug/create-test-vorgang") {
    return handleAsync(response, async () => {
      const { toRawDocumentRow, dedupeRawDocuments } = require("./lib/helmut/dedup");
      const flags = {
        HELMUT_V3_STORE: process.env.HELMUT_V3_STORE || "(nicht gesetzt — Understanding AUS)",
        HELMUT_V3_LAZY_UNDERSTANDING: process.env.HELMUT_V3_LAZY_UNDERSTANDING || "(nicht gesetzt — C7c AUS: kein auto-pending nach Crawl)",
        AZURE_OPENAI_KEY_set: Boolean(process.env.AZURE_OPENAI_KEY),
        SUPABASE_URL_set: Boolean(process.env.SUPABASE_URL),
        SUPABASE_SERVICE_ROLE_KEY_set: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      };
      const rawDocs = await listRecentRawDocuments(5);
      if (!rawDocs.length) {
        return { debug: true, flags, rawDocsLoaded: 0, error: "Keine raw_documents gefunden — Crawl hat noch nichts gespeichert oder HELMUT_V3_STORE fehlt." };
      }
      const rows = dedupeRawDocuments(rawDocs.map(toRawDocumentRow).filter((r) => r && r.id));
      const clusters = clusterRawDocuments(rows);
      const created = [];
      const skipped = [];
      for (const cluster of clusters) {
        const vorgangId = deriveVorgangId(cluster);
        const headline = (cluster.documents[0] && cluster.documents[0].title) || "(kein Titel)";
        const result = await savePendingKnowledgeObject(vorgangId, {
          headline,
          source_document_count: cluster.documents.length
        });
        if (result && result.saved) {
          created.push({ vorgangId, id: `ko-${vorgangId}`, headline, documents: cluster.documents.length });
        } else {
          skipped.push({ vorgangId, headline, reason: result && result.reason });
        }
      }
      console.log(`[debug/create-test-vorgang] rawDocs=${rawDocs.length} clusters=${clusters.length} created=${created.length} skipped=${skipped.length}`);
      return {
        debug: true,
        flags,
        rawDocsLoaded: rawDocs.length,
        clustersFound: clusters.length,
        created,
        skipped,
        nextStep: created.length
          ? `${created.length} pending KO(s) angelegt. Rufe jetzt /api/debug/run-understanding auf.`
          : "Alle Cluster haben bereits KOs (oder Store nicht bereit). Prüfe flags und /api/debug/cluster."
      };
    });
  }

  // GET /api/debug/reset-llm-budget?secret=... — heutige LLM-Usage-Eintraege loeschen.
  // Setzt den Tages-Zaehler fuer canSpendLlm() auf 0, ohne das Limit-Flag zu aendern.
  // TEMP: nur fuer Debugging-Sessions — danach entfernen.
  if (url.pathname === "/api/debug/reset-llm-budget") {
    // Review-Fix: dieser Endpunkt hebt genau die Kostenbremse auf, um die es im
    // Audit ging — Zustandsaenderung deshalb NUR per POST (CSRF-Guard greift),
    // wie beim ko-enrichment-backfill. GET liefert nur den Hinweis.
    if (request.method !== "POST") {
      response.writeHead(405, jsonHeaders());
      response.end(JSON.stringify({
        error: "Budget-Reset nur per POST (CSRF-geschützt).",
        hinweis: "Seit dem Race-Fix zählt zusätzlich der atomare Reservierungszähler (llm_budget_counters) — dieser Reset leert NUR das llmUsage-Log; nach eingespielter Migration 20260717 bleibt der harte Tagesdeckel davon unberührt."
      }, null, 2));
      return undefined;
    }
    return handleAsync(response, async () => {
      const today = new Date().toISOString().slice(0, 10);
      const store = await readAuthStore();
      const all = Array.isArray(store.llmUsage) ? store.llmUsage : [];
      const kept = all.filter((e) => {
        const d = String(e.createdAt || "").slice(0, 10);
        return d !== today;
      });
      const removed = all.length - kept.length;
      await writeAuthStore({ ...store, llmUsage: kept });
      console.log(`[debug/reset-llm-budget] removed=${removed} today=${today}`);
      return {
        debug: true,
        today,
        removedEntries: removed,
        remainingTotal: kept.length,
        message: removed > 0
          ? `${removed} heutige LLM-Eintraege entfernt (llmUsage-Log). Die Pre-Gates sind wieder frei; der atomare Reservierungszaehler (llm_budget_counters, nach Migration 20260717) bleibt davon UNBERUEHRT — der harte Tagesdeckel gilt weiter.`
          : "Keine heutigen Eintraege gefunden — Log war bereits leer."
      };
    });
  }

  // GET /api/debug/understanding-logs?secret=... — letzte Understanding-Fehler + Azure-Diagnose.
  // Liest llmUsage-Log und filtert fehlgeschlagene Understanding-Calls heraus.
  // Dieser Diagnosepfad zeigt Fehlerklassen wie "Azure HTTP 401".
  // TEMP: nach Diagnose entfernen.
  if (url.pathname === "/api/debug/understanding-logs") {
    return handleAsync(response, async () => {
      const azureConfig = {
        AZURE_OPENAI_KEY_set: Boolean(process.env.AZURE_OPENAI_KEY),
        AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT || "(nicht gesetzt)",
        AZURE_OPENAI_DEPLOYMENT: process.env.AZURE_OPENAI_DEPLOYMENT || "(nicht gesetzt)",
        isAzure: Boolean(process.env.AZURE_OPENAI_KEY && process.env.AZURE_OPENAI_ENDPOINT),
        isAiEnabled: isAiEnabled(),
        model: activeModelName(),
        azureApiUrl: process.env.AZURE_OPENAI_ENDPOINT
          ? `${process.env.AZURE_OPENAI_ENDPOINT}/openai/v1/responses`
          : "(nicht konfiguriert)"
      };

      const budget = await canSpendLlm(null).catch(() => ({ error: "canSpendLlm fehlgeschlagen" }));

      const all = await getLlmUsage(null, 500);
      const failed = all.filter((e) => e.success === false);
      const understandingFailed = failed
        .filter((e) => String(e.callType || "").toLowerCase().includes("understanding"))
        .slice(0, 10)
        .map((e) => ({ when: e.createdAt, callType: e.callType, model: e.model, error: e.error, durationMs: e.durationMs }));

      const hint = !azureConfig.isAzure
        ? "Azure NICHT konfiguriert — weder AZURE_OPENAI_KEY noch AZURE_OPENAI_ENDPOINT gesetzt."
        : !azureConfig.AZURE_OPENAI_KEY_set
          ? "AZURE_OPENAI_KEY fehlt → alle Calls schlagen mit 401 fehl."
          : understandingFailed.some((e) => String(e.error || "").includes("401"))
            ? "HTTP 401: Key ungültig oder abgelaufen. Key in der Hetzner-Betriebsumgebung prüfen."
            : understandingFailed.some((e) => String(e.error || "").includes("404"))
              ? "HTTP 404: Endpoint oder Deployment falsch. AZURE_OPENAI_ENDPOINT + AZURE_OPENAI_DEPLOYMENT prüfen."
              : understandingFailed.some((e) => String(e.error || "").includes("400"))
                ? "HTTP 400: Azure lehnt den Request ab. Wahrscheinlich Prompt oder JSON-Schema inkompatibel mit dem Deployment."
                : understandingFailed.some((e) => String(e.error || "").includes("parse"))
                  ? "response-parse-error: Modell gibt kein valides JSON zurück. Deployment prüfen (gpt-4o-mini?)."
                  : understandingFailed.some((e) => String(e.error || "").includes("timeout"))
                    ? "Timeout: Azure antwortet nicht. Endpoint erreichbar?"
                    : "Fehler vorhanden — Details oben unter understandingErrors.";

      console.log(`[debug/understanding-logs] total=${all.length} failed=${failed.length} understandingFailed=${understandingFailed.length}`);
      return {
        debug: true,
        azureConfig,
        budget,
        understandingErrors: {
          total: understandingFailed.length,
          note: "Die Diagnose zeigt gespeicherte Fehlerklassen.",
          last10: understandingFailed
        },
        hint
      };
    });
  }

  // GET /api/debug/azure-ping?secret=...&testEndpoint=https://... — prüft AZURE_OPENAI_KEY + ENDPOINT.
  // Optionaler ?testEndpoint=... überschreibt AZURE_OPENAI_ENDPOINT für DIESEN Request (kein Redeploy
  // nötig, um verschiedene Resource-Namen zu testen). Kein KI-Call, kein Token-Verbrauch.
  if (url.pathname === "/api/debug/azure-ping") {
    return handleAsync(response, async () => {
      const keyRaw = process.env.AZURE_OPENAI_KEY || "";
      const endpointFromEnv = String(process.env.AZURE_OPENAI_ENDPOINT || "").replace(/\/+$/, "");
      // testEndpoint-Parameter: prüft einen anderen Ressourcennamen für diesen Aufruf.
      // SICHERHEIT: der echte AZURE_OPENAI_KEY wird IMMER mitgeschickt — ohne Hostname-
      // Allowlist koennte testEndpoint auf eine beliebige, angreiferkontrollierte URL
      // zeigen und so den Key dorthin exfiltrieren. Nur echte Azure-OpenAI-Hosts erlauben.
      let testEndpointParam = String(url.searchParams.get("testEndpoint") || "").replace(/\/+$/, "");
      let testEndpointRejected = false;
      if (testEndpointParam) {
        // Haertung 2026-09-02: die frueher hier stehende Handpruefung sah NUR den
        // Hostnamen. `http://ressource.openai.azure.com` kam damit durch — der
        // echte Schluessel waere unverschluesselt gegangen. Der zentrale Guard
        // prueft zusaetzlich Schema, Port, Pfad, Query und Zugangsdaten.
        try {
          if (!azureEndpunktGuard.pruefeEndpunkt(testEndpointParam).gueltig) {
            testEndpointRejected = true;
            testEndpointParam = "";
          }
        } catch {
          testEndpointRejected = true;
          testEndpointParam = "";
        }
      }
      const endpointRaw = testEndpointParam || endpointFromEnv;
      const isTesting = Boolean(testEndpointParam);
      const deployment = process.env.AZURE_OPENAI_DEPLOYMENT || "(nicht gesetzt)";
      const keySet = keyRaw.length > 0;
      // SICHERHEIT (Haertung 2026-09-01): hier standen die letzten VIER Zeichen
      // des Azure-Schluessels in der HTTP-Antwort und im Konsolenlog. Ein Schluesselfragment
      // gehoert dorthin nicht. Der sichere Fingerabdruck leistet dasselbe fuer
      // die Diagnose ("ist das noch derselbe Schluessel?"), ohne ein Zeichen des
      // Werts preiszugeben.
      const keyPrefix = keySet ? azureEndpunktGuard.fingerabdruck(keyRaw).replace(/^ep:/, "key:") : "(nicht gesetzt)";

      if (!keySet || !endpointRaw) {
        return {
          debug: true, ok: false,
          reason: !keySet ? "AZURE_OPENAI_KEY nicht gesetzt" : "AZURE_OPENAI_ENDPOINT nicht gesetzt",
          keyPrefix, endpointRaw: endpointRaw || null, deployment,
          ...(testEndpointRejected ? { testEndpointRejected: true, hint: "testEndpoint muss ein *.openai.azure.com- oder *.cognitiveservices.azure.com-Host sein." } : {})
        };
      }

      // Pfad-Suffix-Check: AZURE_OPENAI_ENDPOINT darf nur Base-URL sein.
      // ai.js baut: ${AZURE_OPENAI_ENDPOINT}/openai/v1/responses
      // Mit Suffix /openai/v1 → doppelter Pfad → 404.
      const pathSuffixMatch = endpointRaw.match(/^(https:\/\/[^/]+)(\/.*)?$/);
      const baseUrl = pathSuffixMatch ? pathSuffixMatch[1] : endpointRaw;
      const hasSuffix = endpointRaw !== baseUrl;

      // ENDPUNKTGUARD VOR DEM NETZAUFRUF (Haertung 2026-09-02): geprueft wurde
      // bisher NUR der optionale `testEndpoint`-Parameter. Ohne ihn ging der
      // Env-Wert voellig ungeprueft ins Netz — samt echtem `api-key`-Kopf. Damit
      // haette ein vertippter oder manipulierter Endpoint den Schluessel an
      // einen beliebigen Host geschickt, obwohl `ai.js` laengst dicht war.
      const zielGeprueft = azureEndpunktGuard.pruefeEndpunkt(baseUrl);
      if (!zielGeprueft.gueltig) {
        return {
          debug: true, ok: false,
          reason: `endpunkt-abgewiesen: ${zielGeprueft.grund}`,
          keyPrefix, deployment, endpointFingerabdruck: zielGeprueft.fingerabdruck,
          hint: "Nur HTTPS-Adressen der Azure-Hostfamilien openai.azure.com, services.ai.azure.com und cognitiveservices.azure.com — ohne Pfad, Port, Query oder Zugangsdaten."
        };
      }

      // Deployments-Liste: kein Token-Verbrauch, nur Auth + Resource-Check.
      let httpStatus = null;
      let deployments = null;
      let errorBody = null;
      try {
        const res = await fetch(`${baseUrl}/openai/deployments?api-version=2024-02-01`, {
          headers: { "api-key": keyRaw, "Content-Type": "application/json" },
          signal: AbortSignal.timeout(8000)
        });
        httpStatus = res.status;
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          deployments = (data.data || []).map((d) => d.id || d.model || "(unbekannt)");
        } else {
          errorBody = (await res.text().catch(() => "")).slice(0, 200);
        }
      } catch (err) {
        return {
          debug: true, ok: false, keyPrefix, endpointRaw, baseUrl, isTesting, deployment,
          error: String(err && err.message || "fetch-fehler").slice(0, 120)
        };
      }

      const hint = hasSuffix
        ? `Pfad-Suffix '${endpointRaw.slice(baseUrl.length)}' im Endpoint entfernen. Korrekter Wert: '${baseUrl}'.`
        : httpStatus === 401
          ? "Key ungültig oder passt nicht zu dieser Resource → AZURE_OPENAI_KEY in der Hetzner-Betriebsumgebung prüfen."
          : httpStatus === 403
            ? "Key hat keine Berechtigung für diese Resource."
            : httpStatus === 404
              ? "Resource nicht gefunden. Azure Portal → Azure OpenAI → korrekte Resource → 'Keys and Endpoint'."
              : httpStatus >= 500
                ? "Azure Serverfehler — kurz warten und erneut prüfen."
                : null;

      console.log(`[debug/azure-ping] keyPrefix=${keyPrefix} baseUrl=${baseUrl} isTesting=${isTesting} hasSuffix=${hasSuffix} httpStatus=${httpStatus} deployments=${deployments ? deployments.length : "n/a"}`);

      return {
        debug: true,
        ok: httpStatus === 200 && !hasSuffix,
        httpStatus,
        keyPrefix,
        endpointEnv: endpointFromEnv || "(nicht gesetzt)",
        endpointTested: baseUrl,
        isTesting,
        hasSuffix,
        deployment,
        ...(testEndpointRejected ? { testEndpointRejected: true } : {}),
        derivedAppUrl: `${baseUrl}/openai/v1/responses`,
        ...(hasSuffix ? { fix: `Hetzner-Betriebsumgebung: AZURE_OPENAI_ENDPOINT = '${baseUrl}'` } : {}),
        ...(httpStatus === 200 && isTesting ? { fix: `Hetzner-Betriebsumgebung: AZURE_OPENAI_ENDPOINT = '${baseUrl}'` } : {}),
        deployments,
        ...(hint ? { hint } : {}),
        ...(errorBody ? { errorBody } : {})
      };
    });
  }

  // GET /api/debug/cluster?secret=... — Clustering-Trichter diagnostizieren (rein lesend).
  // Zeigt wie viele raw_documents zu Vorgaengen geclustert werden, welche KOs bereits
  // existieren und ob C7c/C8 aktiv sind. KEIN KI-Call, KEIN Write.
  if (url.pathname === "/api/debug/cluster") {
    return handleAsync(response, async () => {
      const { toRawDocumentRow, dedupeRawDocuments } = require("./lib/helmut/dedup");
      const flags = {
        HELMUT_V3_STORE: process.env.HELMUT_V3_STORE || "(nicht gesetzt — AUS)",
        HELMUT_V3_LAZY_UNDERSTANDING: process.env.HELMUT_V3_LAZY_UNDERSTANDING || "(nicht gesetzt — AUS)",
        AZURE_OPENAI_KEY_set: Boolean(process.env.AZURE_OPENAI_KEY),
        HELMUT_UNDERSTANDING_LOCK: process.env.HELMUT_UNDERSTANDING_LOCK || "(nicht gesetzt)",
      };

      const rawDocs = await listRecentRawDocuments(500);
      const rows = dedupeRawDocuments(rawDocs.map(toRawDocumentRow).filter((r) => r && r.id));
      const clusters = clusterRawDocuments(rows);
      const pendingKos = await listPendingKnowledgeObjects({ limit: 100 }).catch(() => []);

      const clusterDetails = await Promise.all(
        clusters.slice(0, 30).map(async (cluster) => {
          const vorgangId = deriveVorgangId(cluster);
          const existingKo = await getKnowledgeObjectByVorgang(vorgangId).catch(() => null);
          return {
            vorgangId,
            documentCount: (cluster.documents || []).length,
            topAnchors: (cluster.anchors || []).slice(0, 5),
            headline: (cluster.documents || [])[0]?.title || "",
            existingKo: existingKo
              ? { id: existingKo.id, status: existingKo.status, understanding_status: existingKo.understanding_status }
              : null
          };
        })
      );

      const koStatusCounts = clusterDetails.reduce((acc, c) => {
        const key = c.existingKo ? `${c.existingKo.status}/${c.existingKo.understanding_status}` : "fehlt";
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});

      console.log(`[debug/cluster] rawDocs=${rawDocs.length} rows=${rows.length} clusters=${clusters.length} pending=${pendingKos.length}`);
      return {
        debug: true,
        flags,
        rawDocsLoaded: rawDocs.length,
        rowsAfterDedup: rows.length,
        totalClusters: clusters.length,
        pendingKos: pendingKos.length,
        koStatusCounts,
        clusterSample: clusterDetails,
        diagnose: {
          lazyUnderstandingAktiv: ["1", "true", "on", "yes"].includes(String(process.env.HELMUT_V3_LAZY_UNDERSTANDING || "").toLowerCase()),
          v3StoreAktiv: ["1", "true", "on", "yes"].includes(String(process.env.HELMUT_V3_STORE || "").toLowerCase()),
          kiAktiv: Boolean(process.env.AZURE_OPENAI_KEY),
          hinweis: !["1", "true", "on", "yes"].includes(String(process.env.HELMUT_V3_LAZY_UNDERSTANDING || "").toLowerCase())
            ? "HELMUT_V3_LAZY_UNDERSTANDING ist AUS — C7c erstellt keine pending KOs. Cron understanding findet deshalb immer 'no-pending'."
            : pendingKos.length === 0
              ? "C7c ist aktiv, aber es gibt keine pending KOs. Entweder matchen die Profile keinen Cluster, oder alle Vorgaenge sind bereits verstanden."
              : `${pendingKos.length} pending KOs warten auf C8. Starte /api/debug/run-understanding oder warte auf den Cron.`
        }
      };
    });
  }

  // GET /api/debug/system-errors?secret=... — letzte 100 Systemfehler aus dem Auth-Store.
  // Rein lesend. Zeigt 24h-Zaehler, Aufschluesselung nach scope und die letzten Eintraege.
  if (url.pathname === "/api/debug/system-errors") {
    return handleAsync(response, async () => {
      const errors = await accounts.listSystemErrors(100).catch(() => []);
      const now = Date.now();
      const day = 24 * 3600000;
      const within24h = errors.filter((e) => e.createdAt && (now - new Date(e.createdAt).getTime()) < day);
      const byScope = errors.reduce((acc, e) => {
        const k = String(e.scope || "unknown");
        acc[k] = (acc[k] || 0) + 1;
        return acc;
      }, {});
      const topMessages = Object.entries(
        errors.reduce((acc, e) => {
          const k = String(e.message || "").slice(0, 120);
          acc[k] = (acc[k] || 0) + 1;
          return acc;
        }, {})
      ).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([message, count]) => ({ message, count }));
      console.log(`[debug/system-errors] total=${errors.length} last24h=${within24h.length} scopes=${JSON.stringify(byScope)}`);
      return {
        debug: true,
        total: errors.length,
        last24h: within24h.length,
        byScope,
        topMessages,
        errors: errors.slice(0, 100)
      };
    });
  }

  // GET /api/debug/diagnose?secret=... — Ein-Klick-Gesamtdiagnose der Vorgangs-Pipeline.
  // Rein lesend: prueft Flags, KI-Config, Budget, Lock, pending KOs und Cluster in EINEM Aufruf
  // und gibt einen klaren Verdict-Text, wo die Kette haengt. Kein KI-Call, kein Write.
  if (url.pathname === "/api/debug/diagnose") {
    return handleAsync(response, async () => {
      const on = (v) => ["1", "true", "on", "yes"].includes(String(v || "").toLowerCase());
      const v3Store = on(process.env.HELMUT_V3_STORE);
      const lazyUnderstanding = on(process.env.HELMUT_V3_LAZY_UNDERSTANDING);
      const supabaseReady = Boolean(process.env.SUPABASE_URL) && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
      const azureConfigured = Boolean(process.env.AZURE_OPENAI_KEY && process.env.AZURE_OPENAI_ENDPOINT);
      const aiEnabled = isAiEnabled();

      const budget = await canSpendLlm(null).catch(() => ({ allowed: null, error: "canSpendLlm fehlgeschlagen" }));
      const lockActive = understandingLockEnabled();

      let rawDocsLoaded = 0;
      let totalClusters = 0;
      let pendingKos = 0;
      let failedKos = 0;
      try {
        const { toRawDocumentRow, dedupeRawDocuments } = require("./lib/helmut/dedup");
        const rawDocs = await listRecentRawDocuments(500);
        rawDocsLoaded = rawDocs.length;
        const rows = dedupeRawDocuments(rawDocs.map(toRawDocumentRow).filter((r) => r && r.id));
        totalClusters = clusterRawDocuments(rows).length;
        const pending = await listPendingKnowledgeObjects({ limit: 100 }).catch(() => []);
        pendingKos = pending.length;
        failedKos = pending.filter((k) => k && k.understanding_status === "failed").length;
      } catch (e) {
        console.error("[debug/diagnose] cluster-check fehlgeschlagen:", e && e.message);
      }

      const errors = await accounts.listSystemErrors(100).catch(() => []);
      const now = Date.now();
      const errors24h = errors.filter((e) => e.createdAt && (now - new Date(e.createdAt).getTime()) < 24 * 3600000).length;

      // Verdict: erste blockierende Ursache in der Reihenfolge der Pipeline.
      let verdict;
      let fix;
      if (!v3Store) {
        verdict = "BLOCKIERT: HELMUT_V3_STORE ist AUS — der komplette Vorgangs-/KO-Pfad ist inert. Nichts wird gebildet.";
        fix = "Wirksame Konfiguration für HELMUT_V3_STORE, SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY prüfen.";
      } else if (!supabaseReady) {
        verdict = "BLOCKIERT: HELMUT_V3_STORE ist AN, aber Supabase-Zugang fehlt — KOs koennen nicht gespeichert werden.";
        fix = "Hetzner-Betriebsumgebung: SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY setzen.";
      } else if (!aiEnabled) {
        verdict = "BLOCKIERT: Keine KI konfiguriert (weder AZURE_OPENAI_KEY+ENDPOINT noch OPENAI_API_KEY) — Understanding wird uebersprungen.";
        fix = "Hetzner-Betriebsumgebung: AZURE_OPENAI_KEY + AZURE_OPENAI_ENDPOINT setzen. Danach /api/debug/azure-ping pruefen.";
      } else if (!lazyUnderstanding) {
        verdict = "TEILWEISE: HELMUT_V3_LAZY_UNDERSTANDING ist AUS — C7c legt keine pending KOs an, der Understanding-Cron findet immer 'no-pending'.";
        fix = "Hetzner-Betriebsumgebung: HELMUT_V3_LAZY_UNDERSTANDING=1 setzen. Sofort-Test ohne Cron: /api/debug/create-test-vorgang dann /api/debug/run-understanding.";
      } else if (budget && budget.allowed === false) {
        verdict = `BLOCKIERT: LLM-Tagesbudget erreicht (${budget.reason || "daily-llm-budget-reached"}) — jeder Cluster wird als 'skipped-budget' uebersprungen.`;
        fix = "/api/debug/reset-llm-budget aufrufen oder HELMUT_MAX_LLM_CALLS_PER_DAY erhoehen.";
      } else if (failedKos > 0) {
        verdict = `TEILWEISE: ${failedKos} pending KO(s) stehen auf understanding_status='failed' (fruehere Azure-Fehler) und werden nie erneut versucht.`;
        fix = "/api/debug/reset-failed-kos aufrufen, dann /api/debug/run-understanding. Vorher Azure mit /api/debug/azure-ping fixen.";
      } else if (pendingKos === 0) {
        verdict = "OK-Config, aber 0 pending KOs: entweder matcht kein Nutzerprofil die Cluster, oder alle Vorgaenge sind bereits verstanden.";
        fix = "/api/debug/cluster fuer Details. Ggf. /api/debug/create-test-vorgang + /api/debug/run-understanding.";
      } else {
        verdict = `OK: Config vollstaendig, ${pendingKos} pending KO(s) warten auf C8.`;
        fix = "/api/debug/run-understanding aufrufen oder auf den Cron (05:30/21:30 UTC) warten.";
      }

      console.log(`[debug/diagnose] v3Store=${v3Store} lazy=${lazyUnderstanding} ai=${aiEnabled} azure=${azureConfigured} budget=${budget && budget.allowed} pending=${pendingKos} failed=${failedKos} clusters=${totalClusters} errors24h=${errors24h}`);
      return {
        debug: true,
        verdict,
        fix,
        flags: {
          HELMUT_V3_STORE: v3Store,
          HELMUT_V3_LAZY_UNDERSTANDING: lazyUnderstanding,
          supabaseReady,
          HELMUT_UNDERSTANDING_LOCK_aktiv: lockActive
        },
        ki: {
          aiEnabled,
          azureConfigured,
          model: activeModelName(),
          AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT || "(nicht gesetzt)",
          AZURE_OPENAI_DEPLOYMENT: process.env.AZURE_OPENAI_DEPLOYMENT || "(nicht gesetzt)",
          hinweis: "Live-Verbindung testen mit /api/debug/azure-ping"
        },
        budget,
        pipeline: { rawDocsLoaded, totalClusters, pendingKos, failedKos },
        systemErrors: { last24h: errors24h, gesamtGeladen: errors.length, details: "/api/debug/system-errors" }
      };
    });
  }

  // GET /api/debug/pipeline-probe?secret=... — LIVE-Test der Vorgangs-Pipeline.
  // Testet DIREKT (umgeht die fail-safe-Wrapper, die Fehler still verschlucken):
  //   1. Supabase raw_documents + knowledge_objects: Tabelle erreichbar? wie viele Zeilen?
  //      (listRecentRawDocuments faengt Fehler ab und liefert [] -> "Tabelle fehlt" sieht
  //       aus wie "0 Zeilen". Hier wird der ROHE HTTP-Status gezeigt.)
  //   2. Azure: echter Call gegen die TATSAECHLICHE API-URL /openai/v1/responses — genau
  //      die URL, die ai.js nutzt. azure-ping testet nur /openai/deployments (andere Flaeche!).
  // Rein lesend fuer Supabase; genau EIN minimaler Azure-Call (max 16 Output-Tokens). Kein Write.
  if (url.pathname === "/api/debug/pipeline-probe") {
    return handleAsync(response, async () => {
      const out = { debug: true, supabase: {}, azure: {} };

      // --- 1. Supabase direkt: surfacet echte Fehler (fehlende Tabelle/RLS) statt sie zu verschlucken ---
      const supaUrl = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
      const supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      if (!supaUrl || !supaKey) {
        out.supabase = { ok: false, reason: !supaUrl ? "SUPABASE_URL fehlt" : "SUPABASE_SERVICE_ROLE_KEY fehlt" };
      } else {
        for (const table of ["raw_documents", "knowledge_objects"]) {
          try {
            const res = await fetch(`${supaUrl}/rest/v1/${table}?select=id&limit=1`, {
              headers: { apikey: supaKey, Authorization: `Bearer ${supaKey}`, Prefer: "count=exact", Range: "0-0" },
              signal: AbortSignal.timeout(8000)
            });
            const contentRange = res.headers.get("content-range") || "";
            const count = contentRange.includes("/") ? contentRange.split("/").pop() : null;
            out.supabase[table] = {
              httpStatus: res.status, ok: res.ok, count,
              ...(res.ok ? {} : { error: (await res.text().catch(() => "")).slice(0, 300) })
            };
          } catch (err) {
            out.supabase[table] = { ok: false, error: String((err && err.message) || "fetch-fehler").slice(0, 200) };
          }
        }
      }

      // --- 2. Azure gegen die ECHTE API-URL testen (die azure-ping NICHT prueft) ---
      const azEndpoint = String(process.env.AZURE_OPENAI_ENDPOINT || "").replace(/\/+$/, "");
      const azKey = process.env.AZURE_OPENAI_KEY || "";
      const azDeployment = process.env.AZURE_OPENAI_DEPLOYMENT || "gpt-5-mini";
      const { DEPLOYMENT: lunaDeployment } = require("./lib/helmut/azure-luna");
      let vertragModell;
      try { vertragModell = require("./lib/helmut/betriebskosten-budget").vertrag().route.model; }
      catch { /* Die reguläre Azure-Diagnose bleibt im bisherigen Betrieb verfügbar. */ }
      const lunaOhneReserve = azDeployment === lunaDeployment || vertragModell === lunaDeployment;
      // ENDPUNKTGUARD VOR DEM NETZAUFRUF (Haertung 2026-09-02): hier wurde die
      // Adresse roh aus dem Umgebungswert zusammengesetzt und mit dem echten
      // `api-key`-Kopf plus Prompt abgesendet. `ai.js` war dicht, dieser Weg
      // nicht — er war damit die verbliebene Stelle, an der ein falscher
      // Umgebungswert Schluessel und Inhalt an einen fremden Host getragen haette.
      // Die Diagnose laeuft trotzdem weiter (Supabase-Befund und Verdict bleiben
      // erhalten) — sie meldet nur den abgewiesenen Endpunkt statt zu senden.
      const azZiel = azureEndpunktGuard.pruefeEndpunkt(azEndpoint);
      if (lunaOhneReserve) {
        // Dieser alte Diagnoseweg hat keine Geldreserve. Luna kann nur über
        // den regulären, quittierten Anfragepfad aufgerufen werden.
        out.azure = { ok: false, deployment: azDeployment, reason: "luna-diagnose-ohne-kostenreserve-gesperrt" };
      } else if (!azEndpoint || !azKey) {
        out.azure = { ok: false, reason: !azKey ? "AZURE_OPENAI_KEY fehlt" : "AZURE_OPENAI_ENDPOINT fehlt" };
      } else if (!azZiel.gueltig) {
        out.azure = {
          ok: false,
          reason: `endpunkt-abgewiesen: ${azZiel.grund}`,
          endpointFingerabdruck: azZiel.fingerabdruck,
          deployment: azDeployment,
          hint: "Nur HTTPS-Adressen der Azure-Hostfamilien openai.azure.com, services.ai.azure.com und cognitiveservices.azure.com — ohne Pfad, Port, Query oder Zugangsdaten."
        };
      } else {
        const apiUrl = `${azZiel.basis}/openai/v1/responses`;
        const startedAt = Date.now();
        try {
          const res = await fetch(apiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json", "api-key": azKey },
            body: JSON.stringify({ model: azDeployment, input: "ping", max_output_tokens: 16 }),
            signal: AbortSignal.timeout(15000)
          });
          // Vollen Body NUR lokal halten (fuer den usage-Block); persistiert und
          // ausgeliefert wird ausschliesslich die gekuerzte Fassung.
          const bodyFull = await res.text().catch(() => "");
          const bodyText = bodyFull.slice(0, 300);
          // KOSTENWAHRHEIT (Punkt 17): Dieser Probe-Call verbraucht ECHTE Tokens,
          // lief aber bisher an ai.requestOpenAI vorbei — also ohne Reservierung
          // UND ohne Kostenlog. Er war damit die einzige Stelle, an der Kosten
          // vollstaendig unsichtbar entstanden. Die Reservierung bleibt bewusst
          // aus (eine Diagnose muss gerade dann laufen, wenn das Budget erschoepft
          // ist — dieselbe Begruendung wie beim budgetExempt-Pfad des
          // KO-Backfills); protokolliert wird sie ab jetzt trotzdem, mit eigenem
          // callType. Fail-safe: ein Log-Fehler darf die Diagnose nie stoeren.
          try {
            let usage = null;
            try { usage = res.ok ? (JSON.parse(bodyFull) || {}).usage || null : null; } catch (_) { usage = null; }
            await recordLlmUsage({
              callType: "pipeline-probe", pipelineStep: "diagnose", model: azDeployment,
              politicianId: null, usage, durationMs: Date.now() - startedAt,
              success: res.ok, error: res.ok ? null : `Azure HTTP ${res.status}`
            });
          } catch (_) { /* Diagnose darf am Logging nie scheitern */ }
          out.azure = {
            apiUrl, httpStatus: res.status, ok: res.ok, deployment: azDeployment,
            latencyMs: Date.now() - startedAt,
            kostenhinweis: "Verbraucht echte Tokens. Wird im Kostenlog als callType 'pipeline-probe' gefuehrt, zaehlt aber bewusst NICHT gegen das Tagesbudget.",
            ...(res.ok ? {} : { error: bodyText }),
            hint: res.status === 404 ? "404: Diese Azure-Ressource unterstuetzt /openai/v1/responses nicht ODER Endpoint/Deployment ist falsch."
              : res.status === 401 ? "401: AZURE_OPENAI_KEY ungueltig oder passt nicht zur Ressource."
                : res.status === 400 ? "400: Deployment lehnt den Request ab (Modell-/API-Version-/Parameter-Mismatch)."
                  : res.status === 429 ? "429: Azure Rate-Limit / Kontingent erschoepft."
                    : res.ok ? "Azure-Call OK — der KI-Pfad funktioniert." : null
          };
        } catch (err) {
          // undici traegt bei einem URL-Fehler die VOLLE Adresse in der Meldung —
          // deshalb durch die zentrale Redaction, nicht roh.
          out.azure = { apiUrl, ok: false, deployment: azDeployment, error: redactSensitive(String((err && err.message) || "fetch-fehler")).slice(0, 200) };
        }
      }

      // --- Verdict: erste blockierende Ursache ---
      const rawProbe = out.supabase.raw_documents;
      const supaRawOk = rawProbe && rawProbe.ok;
      const supaRawCount = supaRawOk ? Number(rawProbe.count || 0) : null;
      if (rawProbe && !supaRawOk) {
        out.verdict = `BLOCKIERT: Supabase-Tabelle raw_documents nicht erreichbar (HTTP ${rawProbe.httpStatus || "?"}) — C6-Writes schlagen still fehl, deshalb 0 Vorgaenge.`;
        out.fix = "supabase/schema.sql im Supabase SQL-Editor ausfuehren (legt raw_documents/knowledge_objects an). Danach frischen Crawl: /api/crawl/run?secret=...";
      } else if (supaRawCount === 0) {
        out.verdict = "BLOCKIERT: raw_documents existiert, ist aber LEER. Die 886 Artikel liegen im Blob-Store (V2); in V3 wurde nichts geschrieben — sehr wahrscheinlich lief der letzte Crawl VOR dem Setzen von HELMUT_V3_STORE=1. Flags wirken NICHT rueckwirkend.";
        out.fix = "Einen FRISCHEN Crawl ausloesen: /api/crawl/run?secret=... (oder /api/cron/crawl?secret=CRON_SECRET). Erst der naechste Crawl fuellt raw_documents.";
      } else if (lunaOhneReserve) {
        out.verdict = "Luna-Azure-Aufruf übersprungen. Dieser Diagnosepfad hat keine Kostenreserve.";
      } else if (!out.azure.ok) {
        out.verdict = `TEILWEISE: raw_documents gefuellt (${supaRawCount}), aber der echte Azure-Call scheitert (HTTP ${out.azure.httpStatus || "n/a"}) — Understanding kann keine KOs analysieren.`;
        out.fix = out.azure.hint || "Azure-Config in der Hetzner-Betriebsumgebung pruefen, dann erneut proben.";
      } else {
        out.verdict = `OK: Supabase (${supaRawCount} raw_documents) + Azure (HTTP ${out.azure.httpStatus}) funktionieren. Wenn trotzdem 0 Vorgaenge: C7c-Matching greift nicht (kein Profil matcht die Cluster) oder KOs stehen auf 'failed'.`;
        out.fix = "/api/debug/cluster pruefen; ggf. /api/debug/reset-failed-kos, dann /api/debug/create-test-vorgang + /api/debug/run-understanding.";
      }

      console.log(`[debug/pipeline-probe] raw=${JSON.stringify(rawProbe)} azureStatus=${out.azure.httpStatus} verdict=${out.verdict.slice(0, 60)}`);
      return out;
    });
  }

  // GET /api/debug/reset-failed-kos?secret=...
  // SQL-Aequivalent: UPDATE knowledge_objects SET understanding_status='pending'
  // WHERE understanding_status='failed' — dann C8-Trigger mit erweitertem rawDocs-Fenster.
  // Loest den Zustand auf, bei dem failed KOs nie verarbeitet werden (listPendingKnowledgeObjects
  // filtert sie explizit aus). Bulk-PATCH ohne Limit: trifft alle failed KOs in der DB.
  if (url.pathname === "/api/debug/reset-failed-kos") {
    return handleAsync(response, async () => {
      // Vor dem Reset: wie viele KOs waren failed?
      const allKosBefore = await listKnowledgeObjects({ limit: 500 }).catch(() => []);
      const failedCount = allKosBefore.filter((k) => k && k.understanding_status === "failed").length;

      // Bulk-PATCH: alle failed KOs auf pending (ohne Row-Limit, SQL-Äquivalent)
      const resetResult = await bulkResetUnderstandingFailed().catch((e) => ({ skipped: true, reason: e.message }));

      // C8-Trigger: rawDocs mit erweitertem Fenster (90 Tage / 2000 Docs) laden —
      // erhoeht die Chance, die Source-Dokumente der gerade reseteten KOs zu finden.
      const rawDocs = await listRecentRawDocuments(2000, 90).catch(() => []);
      const result = await runPendingUnderstandingShadow(rawDocs).catch((e) => ({
        skipped: true, reason: e.message
      }));

      console.log(`[debug/reset-failed-kos] failedBefore=${failedCount} reset=${JSON.stringify(resetResult)} rawDocs=${rawDocs.length}`);

      return {
        debug: true,
        failedBefore: failedCount,
        reset: resetResult,
        rawDocsLoaded: rawDocs.length,
        understanding: result
      };
    });
  }

  // GET /api/debug/release-understanding-lock?secret=...
  // Gibt einen haengengebliebenen globalen Understanding-Lock manuell frei.
  // TEMP: nach erstem stabilen Cron-Lauf entfernen.
  if (url.pathname === "/api/debug/release-understanding-lock") {
    return handleAsync(response, async () => {
      const store = await readAuthStore().catch(() => ({}));
      const locks = store.pipelineLocks || {};
      const lockBefore = locks["global-understanding"] || null;

      await releasePipelineLock("global-understanding").catch((e) =>
        console.error("[debug/release-understanding-lock] release fehlgeschlagen:", e.message)
      );

      const storeAfter = await readAuthStore().catch(() => ({}));
      const lockAfter = (storeAfter.pipelineLocks || {})["global-understanding"] || null;

      const released = lockBefore !== null && lockAfter === null;
      console.log(`[debug/release-understanding-lock] lockEnabled=${understandingLockEnabled()} released=${released} before=${JSON.stringify(lockBefore)}`);

      return {
        debug: true,
        lockEnabled: understandingLockEnabled(),
        before: lockBefore
          ? { lockedAt: new Date(lockBefore.lockedAt).toISOString(), expiresAt: new Date(lockBefore.expiresAt).toISOString() }
          : null,
        result: released ? "lock released" : lockBefore === null ? "no lock found" : "release failed"
      };
    });
  }

  return sendNotFound(response);
}

function loadLocalEnv() {
  const rootDir = __dirname;
  [".env.local", ".env", "env.local", "env.local.html"].forEach((fileName) => {
    const filePath = path.join(rootDir, fileName);
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = (fileName.endsWith(".html") ? normalizeEnvText(raw) : raw).split(/\r?\n/);
    lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const separatorIndex = trimmed.indexOf("=");
      if (separatorIndex < 1) return;
      const key = trimmed.slice(0, separatorIndex).trim();
      const value = trimmed.slice(separatorIndex + 1).trim().replace(/^["']|["']$/g, "");
      if (!process.env[key]) process.env[key] = value;
    });
  });
}

function normalizeEnvText(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, "\n")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}
