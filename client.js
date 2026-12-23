// Boot-Sicherheitsnetz (muss ganz am Anfang stehen). Signalisiert dem
// index.html-Watchdog, dass client.js geladen/geparst wurde, und entfernt den
// Splash-Overlay + zeigt eine "Neu laden"-Ansicht, falls im Startpfad doch ein
// unerwarteter Fehler oder eine unbehandelte Rejection auftritt. Ohne dieses Netz
// bliebe der Splash bei einem frühen Wurf lautlos dauerhaft sichtbar.
try { window.__helmutClientLoaded = true; } catch (e) {}
(function installBootSafetyNet() {
  function forceHideSplash() {
    try {
      document.body.classList.remove("is-loading");
      document.body.classList.add("app-ready", "splash-gone");
      var s = document.getElementById("appSplash");
      if (s) s.style.display = "none";
    } catch (e) {}
  }
  function bootFailed() {
    forceHideSplash();
    try {
      var app = document.getElementById("app");
      if (app && (document.body.classList.contains("is-loading") || app.querySelector(".loading-screen") || !app.children.length)) {
        app.innerHTML =
          '<div style="display:grid;place-items:center;min-height:100dvh;font-family:Hanken Grotesk,system-ui,sans-serif;background:#070b16;padding:32px;text-align:center">' +
          '<div><div style="font:400 40px/1 Spectral,Georgia,serif;letter-spacing:-.01em;margin-bottom:22px;color:#eaeef6">Helmut</div>' +
          '<p style="color:#aeb8c9;max-width:300px;margin:0 auto 22px;font-size:15px;line-height:1.55">Beim Start ist etwas schiefgelaufen.<br>Bitte lade die Seite neu.</p>' +
          '<button type="button" onclick="window.location.reload()" style="appearance:none;border:0;cursor:pointer;padding:14px 22px;border-radius:24px;font:500 16px Hanken Grotesk,system-ui,sans-serif;color:#0a0f1c;background:#e9edf5">Neu laden</button>' +
          '</div></div>';
      }
    } catch (e) {}
  }
  try {
    window.addEventListener("error", function (event) {
      // NUR echte Script-/Laufzeitfehler als Bootfehler werten. Ressourcen-
      // Ladefehler (img/font/link) haben ein Element als target -> ignorieren,
      // damit ein fehlgeschlagenes Bild nicht faelschlich die App ersetzt.
      if (event && event.target && event.target !== window && event.target.tagName) return;
      bootFailed();
    });
    window.addEventListener("unhandledrejection", bootFailed);
  } catch (e) {}
})();

let profile = null;
let briefing = null;
let aiStatus = { enabled: false, model: "" };
// Umsetzungsnotiz §9: echte Build-Version vom Server (/api/app/start), fuer den
// Profil-Footer. Leer, bis der erste Start-Payload da ist.
let appBuildVersion = "";
let opsStatus = null;
let decisions = [];
let helmutBriefings = [];
let helmutCarouselFilter = "Alle";
let helmutCarouselIndex = 0;
// Größe des Entscheidungs-Decks ("Deine wichtigsten Entscheidungen"). Default 3,
// bewusst als Named Constant — später problemlos auf 5–10 erhöhbar, ohne dass sich
// am UI-Konzept etwas ändert (die Deck-Render-Engine ist bereits N-fähig).
const HELMUT_DECK_SIZE = 3;
let helmutDeck = [];
let helmutDecisionsMade = 0;
let helmutLastDecision = null;
let helmutDeckLeavingId = "";
let helmutDecidedIds = new Set();
let helmutHowtoForceOpen = false;
let tasks = [];
let notes = [];
let recommendations = [];
let radarTagesabruf = null;
// Radar-UI-Zustand (rein clientseitig, keine Daten): aktives Umfeld-Segment,
// aktiver Artikelfilter und Aufklapp-Zustände.
let radarSegment = "party";
let radarFilter = "all";
let radarSignalsExpanded = false;
let radarMentionsExpanded = false;
let radarDynamicsExpanded = false;
let radarArticlesExpanded = false;
let radarEnvExpanded = false;
let opsStatusLoaded = false;
let pushConfig = null;
let pushAutoSyncStarted = false;
let selectedDecisionId = "";
let selectedVorgangId = "";
let currentView = "helmut";
let detailOriginView = "briefing";
let navOpen = false;
let updatesOpen = false;
let helmutThinking = false;
let helmutThinkingTimer = null;
// Live-Flow (Pilot-Readiness Block 5): Re-Entrancy-Guard + Drossel für den
// Foreground-Refresh, und Tageswechsel-Erkennung für die relativen Frische-Labels.
let briefingRefreshing = false;
let lastBriefingLoadAt = 0;
let lastRenderedBerlinDay = null;
let lastAnimatedView = null;       // Karten-Eintritts-Animation nur bei echtem (Wieder-)Eintritt
let animateNextRender = false;     // Einmal-Schuss: nächstes render() darf Eintritt animieren
let helmutTypingActive = false;
let helmutTypedText = "";
let helmutTypingFullText = "";
let helmutTypingTimer = null;
let selectedTaskHandoffId = "";
let generatedStatement = "";
// Herkunft des aktuell angezeigten Kommunikationstexts: "" (aus der belegten
// Entscheidung), "ki", "regel" oder "fehler" — für die ehrliche Kennzeichnung.
let generatedStatementSource = "";
let communicationContextTitle = "";
let officeDrafts = {};
// Fehlgeschlagene Entwurfs-Erzeugungen je Draft-Key (nur Laufzeit, kein Cache):
// unterscheidet "Erstellung fehlgeschlagen" vom bloßen "Noch kein Entwurf".
let officeDraftErrors = {};
let officeDraftsGenerating = false;
let officeDraftGeneratingKey = "";
let officeShareFallbackKey = "";
let selectedOfficeDraft = null;
let officeBriefingTarget = null;
let officeFormatTarget = null;
let officeTopicPool = [];
let officeTopicsExpanded = false;
let selectedCommunicationChannel = "press";
let berlinClockTimer = null;
const updateSeenStorageKey = "helmut:lastSeenUpdatesAt";
const officeSeenStorageKey = "helmut:lastSeenOfficeAt";
const helmutSeenStorageKey = "helmut:lastSeenHelmutAt";
const pushEnabledStorageKey = "helmut:pushEnabled";
// KEIN Standardmandant im Client: Das aktive Mandat kommt aus URL-Parameter,
// Session (Account-Modus) oder der Server-Antwort (/api/app/start) — der Server
// loest das Pilotgate-Mandat ausschliesslich aus seiner Konfiguration auf.
let activePoliticianId = "";
let previewMode = false;

// Account-Modus (HELMUT_AUTH_MODE=accounts). Bleibt null im Legacy-Pilotmodus,
// damit das bestehende Pilot-Code-Verhalten unveraendert ist.
let authState = null;
let currentUser = null;
let allowedProfiles = [];

// Private Antworten duerfen nur ihren noch gueltigen Zugriffsstand ergaenzen.
let privateAccess = false;
let privateAccessGeneration = 0;
let mandateSwitchPending = false;
const mandateSwitchControls = new Map();
function privateAccessContext() {
  return { generation: privateAccessGeneration, mandateId: activePoliticianId };
}
function privateAccessIsCurrent(context) {
  return privateAccess && !mandateSwitchPending && context.generation === privateAccessGeneration
    && context.mandateId === activePoliticianId && profile?.id === activePoliticianId;
}
function privateAccessChanged() {
  const error = new Error("Der Zugriffsstand hat sich geaendert. Bitte neu laden.");
  error.code = "PRIVATE_ACCESS_CHANGED";
  return error;
}
function clearPrivateMandateState() {
  clearLageHistory();
  profileEditorDraft = null; profileEditorSaving = false; ++profileSaveRevision;
  profile = null; briefing = null; aiStatus = { enabled: false, model: "" };
  tasks = []; notes = []; recommendations = []; decisions = [];
  helmutBriefings = []; helmutDeck = []; helmutDecidedIds = new Set();
  selectedDecisionId = ""; selectedVorgangId = ""; selectedTaskHandoffId = "";
  generatedStatement = ""; generatedStatementSource = ""; communicationContextTitle = "";
  officeDrafts = {}; officeDraftErrors = {}; officeDraftsGenerating = false; officeDraftGeneratingKey = ""; officeShareFallbackKey = "";
  selectedOfficeDraft = null; officeBriefingTarget = null; officeFormatTarget = null;
  officeTopicPool = []; officeTopicsExpanded = false;
  parliamentItems = []; parliamentAssessments = {}; parliamentLoaded = false;
  dailyInputs = []; dailyInputsLoaded = false; radarTagesabruf = null;
  opsStatus = null; opsStatusLoaded = false; pushConfig = null;
  onboardingActive = false; onboardingDraft = {}; onboardingSaving = false;
  admResetState(); admLastInvite = null; adminRecovery = null; adminRecoveryResult = null;
  if (adminRecoveryPollTimer) window.clearInterval(adminRecoveryPollTimer);
  adminRecoveryPollTimer = null;
  helmutThinking = false;
  if (helmutThinkingTimer) window.clearTimeout(helmutThinkingTimer);
  helmutThinkingTimer = null;
  stopHelmutTyping(); navOpen = false; updatesOpen = false; lastAnimatedView = null;
}
function invalidatePrivateAccess() {
  privateAccess = false; ++privateAccessGeneration;
  mandateSwitchPending = false; mandateSwitchControls.clear();
  clearPrivateMandateState();
  briefingRefreshing = false;
  currentUser = null; allowedProfiles = [];
  authState = authState ? { authenticated: false } : null;
  csrfTokenPromise = null; activePoliticianId = "";
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i));
    for (const key of keys) if (key && (key.startsWith(appStartCachePrefix)
      || key.startsWith("helmut:officeDrafts:") || key === lastPoliticianIdStorageKey)) localStorage.removeItem(key);
  } catch (_) { /* Speicher kann gesperrt sein; Laufzeitdaten sind bereits geloescht. */ }
  if (app) app.innerHTML = "";
}
function isPrivateApi(url) {
  const pathname = new URL(url, window.location.href).pathname;
  return pathname.startsWith("/api/") && !["/api/auth/login", "/api/auth/request-reset",
    "/api/auth/set-password", "/api/auth/password-token", "/api/pilot/unlock"].includes(pathname);
}
function assertPrivateMutationAllowed(url, options) {
  if (isPrivateApi(url) && needsCsrfToken(url, options)
    && (mandateSwitchPending || !privateAccess || profile?.id !== activePoliticianId)) throw privateAccessChanged();
}
function bindPrivateResponseBody(response, generation) {
  const check = () => { if (generation !== privateAccessGeneration) throw privateAccessChanged(); };
  const readers = new Set(["json", "text", "blob", "arrayBuffer", "formData", "bytes"]);
  return new Proxy(response, {
    get(target, property) {
      check();
      if (property === "clone") return (...args) => { check(); return bindPrivateResponseBody(target.clone(...args), generation); };
      if (readers.has(property) && typeof target[property] === "function") return async (...args) => {
        check(); const body = await target[property](...args); check(); return body;
      };
      // Der Client liest private Antworten ausschliesslich ueber die gebundenen
      // Bodymethoden; ein ungebundener Stream darf keinen Epochenschutz umgehen.
      if (property === "body") throw privateAccessChanged();
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

async function guardPrivateResponse(response, url, generation) {
  if (generation !== privateAccessGeneration) throw privateAccessChanged();
  if (isPrivateApi(url) && response.status === 401) {
    if (authState || String(url).startsWith("/api/auth/")) renderLogin();
    else renderPilotAccess();
    throw privateAccessChanged();
  }
  if (isPrivateApi(url) && response.status === 403) {
    let payload = null;
    try { payload = await response.clone().json(); } catch (_) {}
    if (generation !== privateAccessGeneration) throw privateAccessChanged();
    if (payload?.reason === "no-mandate") { renderNoMandateState(); throw privateAccessChanged(); }
  }
  return isPrivateApi(url) ? bindPrivateResponseBody(response, generation) : response;
}

// --- Admin (Neuaufbau 2026-07): Bereichs-Zustand ---------------------------
let admSection = "uebersicht";   // aktiver Admin-Bereich
let admData = {};                // Endpoint-Key -> Payload (gemeinsamer Cache)
let admErrors = {};              // Endpoint-Key -> Fehlertext
let admLoading = {};             // Endpoint-Key -> true solange Anfrage laeuft
let admLoadedAt = {};            // Bereichs-ID -> Zeitstempel letzter Ladung
let admSort = {};                // Tabellen-ID -> { key, dir }
let admSearchTerms = {};         // Tabellen-ID -> Suchbegriff
let admCostDays = 30;            // Zeitraum der KI-Kosten-Ansicht (Tage)
let admPrivacyConfirm = null;    // aktive DSGVO-Loesch-Bestaetigung { politicianId }
let admBackfillState = null;     // Zustand/Ergebnis des KO-Backfill-Aufrufs
let admUserDeleteConfirm = null; // aktive Nutzer-Loesch-Bestaetigung { userId }
let adminRecovery = null;      // interner Pipeline-Recovery-Status (nur Admin)
let adminRecoveryResult = null; // Ergebnis der letzten Recovery-Aktion (Anzeige)
let adminRecoveryBusy = false;  // verhindert Doppelklick/Parallelausführung
let adminRecoveryStartMs = 0;       // Date.now() beim Start des laufenden Laufs (Live-Laufzeit)
let adminRecoveryLastCheck = null;  // HH:MM des letzten read-only Status-Polls
let adminRecoveryPollTimer = null;  // Intervall-Handle des Status-Pollings
let adminRecoveryPrevFinishedAt = null; // finishedAt des VORHERIGEN Laufs (Abschluss-Erkennung)
let adminRecoveryStale = false;     // letzter Status-Reload/Poll schlug fehl -> letzter Stand bleibt sichtbar
let adminRecoveryDetailsOpen = false; // Offen-Zustand des Recovery-Detailblocks über Re-Renders halten
                                      // (sonst klappt er bei jeder Aktion zu -> Layout springt, Ergebnis verdeckt)
let adminPendingDiagnose = null; // Ergebnis der letzten Pending-Diagnose (nur lesen)
let adminPendingDiagnoseBusy = false;
let expandedAdminUsers = new Set();
// Zuletzt erzeugter Zugangslink (Invite/Reset) fuer den Admin-Kopierweg (§6 Interim,
// solange kein Mail-Dienst existiert). Ueberlebt das Re-Rendern nach Mutationen.
let admLastInvite = null;
let adminInfoGlobalBound = false; // dokumentweite Info-Popover-Schließer nur einmal binden
let dailyInputs = [];
let dailyInputsLoaded = false;
let parliamentItems = [];
let parliamentLoaded = false;
let parliamentAssessments = {};
let expandedSections = new Set();
// Geführter Einstieg (Onboarding) beim ersten Öffnen eines Mandats mit leerem Profil.
let onboardingActive = false;
let onboardingStep = 0;
let onboardingDraft = {};
let onboardingSaving = false;

const app = document.querySelector("#app");
const toast = document.querySelector("#toast");
// Hydrate existing boot markup without changing the server's HTML generator.
const orientationMessage = document.querySelector(".orientation-lock-text");
if (orientationMessage) orientationMessage.textContent = "Bitte drehen Sie Ihr Gerät ins Hochformat.";

function fmtCost(n) {
  if (typeof n !== "number") return "—";
  return n < 0.01 ? n.toFixed(4) : n.toFixed(2);
}

// --- View-Persistenz ---
// Vorübergehend pausiert; Wiederaufnahme: docs/datenmotor-restliste.md, OP-32.
const DAILY_INPUT_ENABLED = false;
let profileEditorDraft = null;
let profileEditorSaving = false;
let profileSaveRevision = 0;
window.addEventListener("beforeunload", event => {
  if (profileEditorHasChanges()) { event.preventDefault(); event.returnValue = ""; }
});
const VIEW_PERSIST_KEY = "helmut:view";
const VIEW_PERSIST_SAFE = new Set(["briefing", "radar", "helmut", "office", "tasks", "topics", "settings", "profile-settings", "profile-topics", "profile-style", "admin", "daily-input"]);

function persistView(view) {
  if (view === "daily-input" && !DAILY_INPUT_ENABLED) return;
  if (!VIEW_PERSIST_SAFE.has(view)) return;
  try { localStorage.setItem(VIEW_PERSIST_KEY, view); } catch {}
}

function restorePersistedView() {
  try {
    // Fester Übergangsweg aus der Verwaltung; Berechtigungen bleiben unverändert.
    if (new URLSearchParams(location.search).get("admin-tools") === "1" && isAccountMode() && userRole() === "admin") {
      currentView = "admin";
      return;
    }
    const saved = localStorage.getItem(VIEW_PERSIST_KEY);
    if (!saved || !VIEW_PERSIST_SAFE.has(saved)) return;
    if (saved === "admin" && userRole() !== "admin") return;
    if (saved === "daily-input" && (!DAILY_INPUT_ENABLED || !["admin", "referent"].includes(userRole()))) return;
    currentView = saved;
  } catch {}
}

// --- Theme (Dunkel / Hell / System) ---
const THEME_KEY = "helmut:theme";
function getThemePref() {
  try {
    // 1) Expliziter URL-Override ?theme=dark|light (wird gemerkt) — für gezielte Abnahme.
    const q = String(new URLSearchParams(location.search).get("theme") || "").toLowerCase();
    if (q === "dark" || q === "light") { try { localStorage.setItem(THEME_KEY, q); } catch (_) {} return q; }
    const stored = localStorage.getItem(THEME_KEY);
    // 2) Explizite Nutzerwahl gewinnt immer.
    if (stored === "dark" || stored === "light" || stored === "system") return stored;
    // 3) Ohne Nutzerwahl dem Gerät folgen ("system").
    return "system";
  } catch { return "system"; }
}
function resolveTheme(pref) {
  if (pref === "light" || pref === "dark") return pref;
  return (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) ? "light" : "dark";
}
function applyThemePref(pref) {
  document.documentElement.setAttribute("data-theme", resolveTheme(pref));
}
function setThemePref(pref) {
  try { localStorage.setItem(THEME_KEY, pref); } catch {}
  applyThemePref(pref);
  render();
}
(function watchSystemTheme() {
  try {
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => { if (getThemePref() === "system") applyThemePref("system"); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  } catch {}
  applyThemePref(getThemePref());
})();
const appStartCachePrefix = "helmut:lastStartPayload:v3";
const appStartCacheMaxAgeMs = 0;
const helmutFlowCooldownPrefix = "helmut:lastAssessmentFlow:v1";
const helmutFlowCooldownMs = 4 * 60 * 60 * 1000;
// Live-Flow (Block 5): Mindestabstand zwischen zwei Foreground-Auffrischungen —
// verhindert Refresh-Stürme, wenn visibilitychange bei Tab-/OS-Wechseln rasch feuert.
const foregroundRefreshMinMs = 60 * 1000;
let csrfTokenPromise = null;
let csrfTokenGeneration = -1;

// SICHTBARE Reiter-Labels. Achtung Historie: die interne View-ID "briefing" gehoert zum
// LAGE-Reiter, die ID "helmut" zum sichtbaren Reiter "Briefing" (frueher "Helmut").
// Die IDs sind interner Zustand/Vertrag (data-view, Router, Tests) und bleiben bewusst
// unveraendert — nur das sichtbare Label wurde umbenannt. Marke/Produkt heisst weiter Helmut.
const navItems = [
  ["helmut", "Briefing"],
  ["briefing", "Lage"],
  ["radar", "Radar"],
  ["office", "Büro"]
];

const mobileNavItems = [
  ["helmut", "Briefing"],
  ["briefing", "Lage"],
  ["radar", "Radar"],
  ["office", "Büro"]
];

const communicationChannels = [
  ["press", "Presse"],
  ["linkedin", "LinkedIn"],
  ["x", "X"],
  ["instagram", "Instagram"],
  ["committee_question", "Ausschussfrage"],
  ["citizen_dialogue", "Bürgerdialog"],
  ["internal_line", "Interne Linie"]
];

const officeHandoffMethods = [
  ["share", "Teilen"],
  ["email", "E-Mail"],
  ["whatsapp", "WhatsApp"],
  ["telegram", "Telegram"]
];

const OFFICE_FORMATS = [
  { id: "presse",       label: "Statement",        icon: "ti-news",             channel: "press" },
  { id: "linkedin",     label: "LinkedIn",                icon: "ti-brand-linkedin",   channel: "linkedin" },
  { id: "x",           label: "X / Twitter",             icon: "ti-brand-x",          channel: "x" },
  { id: "instagram",   label: "Instagram",               icon: "ti-brand-instagram",  channel: "instagram" },
  { id: "anfrage",     label: "Fragen für den Ausschuss", icon: "ti-file-text",        channel: "committee_question" },
  { id: "rede",        label: "Redestichpunkte",                    icon: "ti-microphone",       channel: "internal_line" },
  { id: "buergerbrief", label: "Bürgerbrief",            icon: "ti-mail",             channel: "citizen_dialogue" },
  { id: "intern",      label: "Büroauftrag",           icon: "ti-lock",             channel: "internal_line" },
];

const mandateFunctions = [
  "Bundestagsabgeordneter",
  "Landtagsabgeordneter",
  "Fraktionsmitglied",
  "Ausschusssprecher",
  "Ministerium",
  "Referent"
];

// Partei und Fraktion sind getrennte Angaben (z. B. CDU und CDU/CSU).
// Bestehende abweichende Bezeichnungen bleiben beim Öffnen erhalten.
const profilePartyOptions = [
  "CDU", "CSU", "SPD", "Bündnis 90/Die Grünen", "FDP", "Die Linke", "BSW",
  "FREIE WÄHLER", "SSW", "BVB / FREIE WÄHLER", "Bündnis Deutschland",
  "Die PARTEI", "ÖDP", "Piratenpartei", "Volt", "parteilos"
];
const profileFactionOptions = [
  "CDU/CSU", "CDU", "CSU", "SPD", "Bündnis 90/Die Grünen", "FDP", "Die Linke",
  "BSW", "FREIE WÄHLER", "SSW", "BVB / FREIE WÄHLER", "Bündnis Deutschland", "fraktionslos"
];
let profileLocationsByState = null;
let profileConstituencies = null;
let profileCatalogRequest = null;

const committeeOptions = [
  "Finanzen", "Haushalt", "Recht", "Petitionen", "Auswärtiges", "Landwirtschaft",
  "Forschung", "Kultur", "Sport", "Tourismus", "Menschenrechte", "Entwicklungszusammenarbeit",
  "Familie", "Bauen und Wohnen", "Kommunales", "Wissenschaft",
  "Arbeit und Soziales",
  "Wirtschaft",
  "Digitales",
  "Bildung",
  "Inneres",
  "Verteidigung",
  "Europa",
  "Gesundheit",
  "Umwelt",
  "Verkehr"
];

const federalStateOptions = [
  "Baden-Württemberg",
  "Bayern",
  "Berlin",
  "Brandenburg",
  "Bremen",
  "Hamburg",
  "Hessen",
  "Mecklenburg-Vorpommern",
  "Niedersachsen",
  "Nordrhein-Westfalen",
  "Rheinland-Pfalz",
  "Saarland",
  "Sachsen",
  "Sachsen-Anhalt",
  "Schleswig-Holstein",
  "Thüringen"
];

const constituencyOptionsByState = {
  "Niedersachsen": [
    "Salzgitter-Wolfenbüttel",
    "Braunschweig",
    "Gifhorn-Peine",
    "Goslar-Northeim-Osterode",
    "Göttingen",
    "Hannover-Land I",
    "Hannover-Land II",
    "Stadt Hannover I",
    "Stadt Hannover II",
    "Hildesheim",
    "Oldenburg-Ammerland",
    "Osnabrück-Land",
    "Osnabrück-Stadt"
  ],
  "Berlin": ["Berlin-Mitte", "Berlin-Pankow", "Berlin-Charlottenburg-Wilmersdorf", "Berlin-Friedrichshain-Kreuzberg-Prenzlauer Berg Ost", "Berlin-Neukölln"],
  "Hamburg": ["Hamburg-Mitte", "Hamburg-Altona", "Hamburg-Eimsbüttel", "Hamburg-Nord", "Hamburg-Wandsbek"],
  "Bremen": ["Bremen I", "Bremen II - Bremerhaven"],
  "Nordrhein-Westfalen": ["Köln I", "Köln II", "Düsseldorf I", "Dortmund I", "Essen I", "Bonn", "Münster", "Bielefeld-Gütersloh II"],
  "Bayern": ["München-Nord", "München-Ost", "München-Süd", "Nürnberg-Nord", "Nürnberg-Süd", "Augsburg-Stadt", "Regensburg"],
  "Baden-Württemberg": ["Stuttgart I", "Stuttgart II", "Karlsruhe-Stadt", "Freiburg", "Mannheim", "Heidelberg"],
  "Hessen": ["Frankfurt am Main I", "Frankfurt am Main II", "Wiesbaden", "Darmstadt", "Kassel"],
  "Sachsen": ["Dresden I", "Dresden II - Bautzen II", "Leipzig I", "Leipzig II", "Chemnitz"],
  "Sachsen-Anhalt": ["Magdeburg", "Halle", "Harz", "Dessau-Wittenberg"],
  "Schleswig-Holstein": ["Kiel", "Lübeck", "Flensburg-Schleswig", "Pinneberg"],
  "Thüringen": ["Erfurt-Weimar-Weimarer Land II", "Jena-Sömmerda-Weimarer Land I", "Gera-Greiz-Altenburger Land"],
  "Brandenburg": ["Potsdam", "Cottbus-Spree-Neiße", "Uckermark-Barnim I", "Dahme-Spreewald-Teltow-Fläming III"],
  "Mecklenburg-Vorpommern": ["Rostock-Landkreis Rostock II", "Schwerin-Ludwigslust-Parchim I", "Vorpommern-Rügen-Vorpommern-Greifswald I"],
  "Rheinland-Pfalz": ["Mainz", "Koblenz", "Trier", "Ludwigshafen/Frankenthal"],
  "Saarland": ["Saarbrücken", "Saarlouis", "St. Wendel"]
};

const priorityTopics = [
  "Wirtschaft", "Finanzen", "Steuern", "Tarifbindung", "Arbeitsmarkt", "Landwirtschaft", "Justiz", "Inneres", "Verkehr", "Kultur", "Sport", "Entwicklungspolitik", "Forschung",
  "Arbeit",
  "Soziales",
  "Bürgergeld",
  "Mindestlohn",
  "Pflege",
  "Wohnen",
  "Migration",
  "Bildung",
  "Klima",
  "Energie",
  "Digitalisierung",
  "Außenpolitik",
  "Verteidigung",
  "Europa",
  "Familie",
  "Rente",
  "Gesundheit"
];

const communicationStyles = ["Sachlich", "Lösungsorientiert", "Angriffslustig", "Vermittelnd", "Aktivistisch"];

async function loadBriefing({ readOnly = false } = {}) {
  if (mandateSwitchPending || profileEditorSaving || profileEditorHasChanges()) return false;
  const accessGeneration = ++privateAccessGeneration;
  officeDraftsGenerating = false;
  // Block 5 (Live-Flow): Re-Entrancy-Guard + Drossel-Stempel für ALLE Aufrufer
  // (Boot, manuelles ↻, Foreground-Refresh) in einem try/finally — so stößt der
  // Foreground-Handler nie einen bereits laufenden Ladevorgang doppelt an.
  briefingRefreshing = true;
  try {
  const params = new URLSearchParams(window.location.search);
  // URL-Parameter > zuletzt bekanntes Mandat (nur fuer stabile lokale Schluessel;
  // die AUTORISIERUNG liegt immer beim Server) > leer (Server entscheidet).
  activePoliticianId = sanitizePoliticianId(params.get("politicianId") || params.get("profileId") || lastKnownPoliticianId());
  previewMode = isPreviewModeParam(params);

  // Account-Modus erkennen: /api/auth/session ist nur dort eine JSON-Antwort.
  const session = await fetchAuthState();
  if (accessGeneration !== privateAccessGeneration) return;
  authState = session;
  if (authState) {
    if (!authState.authenticated) {
      renderLogin();
      return;
    }
    currentUser = authState.user || null;
    allowedProfiles = Array.isArray(authState.profiles) ? authState.profiles : [];
    activePoliticianId = resolveAllowedActiveId(params);
  }

  const scope = apiScopeQuery();
  let renderedFromCache = false;
  const cachedStart = loadCachedStartPayload();
  if (cachedStart) {
    try {
      applyStartPayload(cachedStart, accessGeneration);
      renderedFromCache = true;
      render();
    } catch (error) {
      console.warn("Cached Helmut start payload ignored", error);
    }
  }

  try {
    const startResponse = await fetchWithTimeout(`/api/app/start?${scope}`, {}, renderedFromCache ? 15000 : 25000);
    if (accessGeneration !== privateAccessGeneration) return;

    if (startResponse.status === 401) {
      // Echter Auth-Fehler: Session fehlt/ist ungueltig -> Login/Zugang zeigen.
      if (authState) renderLogin();
      else renderPilotAccess();
      return;
    }
    if (startResponse.status === 403) {
      // WICHTIG (Root-Cause-Fix): ein 403 auf /api/app/start bedeutet NICHT
      // zwangslaeufig "nicht eingeloggt" — im Account-Modus liefert der Server
      // ihn auch fuer einen VOLLSTAENDIG authentifizierten Nutzer ohne
      // zugewiesenes Mandat (reason "no-mandate", server.js Mandant-Gate).
      // Diesen Fall faelschlich als renderLogin() zu behandeln, sperrt den
      // Nutzer trotz gueltiger Session dauerhaft aus (genau das gemeldete
      // "keine Weiterleitung, zurueck zur Loginseite"). Mandantentrennung
      // bleibt unangetastet: es werden weiterhin KEINE fremden Daten gezeigt,
      // nur ein ehrlicher Zustand statt eines irrefuehrenden Login-Screens.
      const payload = await startResponse.json().catch(() => ({}));
      if (accessGeneration !== privateAccessGeneration) return;
      if (authState && authState.authenticated && payload && payload.reason === "no-mandate") {
        renderNoMandateState();
        return;
      }
      if (authState) renderLogin();
      else renderPilotAccess();
      return;
    }
    if (startResponse.status === 409) {
      // Legacy-Zugang mit mehreren aktiven Mandaten: Auswahl noetig (kein geratenes Mandat).
      const selection = await startResponse.json().catch(() => ({}));
      if (accessGeneration !== privateAccessGeneration) return;
      renderMandateSelection(selection.mandates || []);
      return;
    }
    if (!startResponse.ok) throw new Error(`Helmut konnte nicht gestartet werden (${startResponse.status})`);
    const startPayload = await startResponse.json();
    if (accessGeneration !== privateAccessGeneration) return;
    if (startPayload && (startPayload.needsMandateSelection || (startPayload.empty && !startPayload.profile))) {
      // Legacy-Zugang: mehrere aktive Mandate -> Auswahl; keine aktiven Mandate -> Leerzustand.
      renderMandateSelection(startPayload.mandates || []);
      return;
    }
    applyStartPayload(startPayload, accessGeneration);
    saveCachedStartPayload(startPayload);
    restorePersistedView();
    render();
    ensureViewData(currentView, { radarAktualisieren: false });
    if (userRole() === "admin") ensureViewData("admin");
    if (!readOnly) loadParliament();
    return Boolean(profile.id);
  } catch (error) {
    if (accessGeneration !== privateAccessGeneration) return;
    if (renderedFromCache) {
      // Der Live-Refresh nach dem Cache-Render ist DEFINITIV fehlgeschlagen (fetch-
      // Reject/Timeout/Abbruch, HTTP-Fehler oder JSON-Parse-Fehler). Es laeuft/plant
      // nichts mehr im Hintergrund — daher KEIN "aktualisiert im Hintergrund" (unwahr),
      // sondern eine ehrliche Meldung: der zuletzt bekannte Stand bleibt sichtbar.
      console.warn("Live update after cached start failed", error);
      showToast("Aktualisierung fehlgeschlagen – letzter Stand bleibt sichtbar");
      return;
    }
    throw error;
  }
  } catch (error) {
    if (accessGeneration !== privateAccessGeneration) return;
    if (error?.code === "AUTH_UNAVAILABLE" || !privateAccess) { renderStartFailure(error); return; }
    throw error;
  } finally {
    if (accessGeneration === privateAccessGeneration) { briefingRefreshing = false; lastBriefingLoadAt = Date.now(); }
  }
}

function applyStartPayload(startPayload, accessGeneration = privateAccessGeneration) {
  if (accessGeneration !== privateAccessGeneration) return false;
  if (!startPayload?.profile || !sanitizePoliticianId(startPayload.profile.id)
    || !startPayload.briefing || typeof startPayload.briefing !== "object") throw new Error("Ungueltiger Startstand");
  privateAccess = false;
  profile = startPayload.profile || {};
  // Serverseitig aufgeloestes Mandat uebernehmen (Quelle der Wahrheit) und fuer
  // stabile lokale Schluessel merken.
  if (profile.id) {
    activePoliticianId = sanitizePoliticianId(profile.id) || activePoliticianId;
    rememberPoliticianId(activePoliticianId);
  }
  briefing = startPayload.briefing || {};
  briefing.items = Array.isArray(briefing.items) ? briefing.items : [];
  briefing.tasks = Array.isArray(briefing.tasks) ? briefing.tasks : [];
  briefing.personalizedRecommendations = Array.isArray(briefing.personalizedRecommendations) ? briefing.personalizedRecommendations : [];
  briefing.situationalBriefing = Array.isArray(briefing.situationalBriefing) ? briefing.situationalBriefing : [];
  previewMode = previewMode || Boolean(briefing.previewMode);
  aiStatus = startPayload.aiStatus || { enabled: false, model: "" };
  if (startPayload.version) appBuildVersion = String(startPayload.version);
  briefing.status = previewMode ? "Vorschau" : (briefing.status || "Live");
  briefing.sourceStats = briefing.sourceStats || { checkedSources: 0, successfulSources: 0, failedSources: 0 };

  const persistedTasks = Array.isArray(startPayload.tasks) ? startPayload.tasks : [];
  notes = Array.isArray(startPayload.notes) ? startPayload.notes : [];
  tasks = mergeTasks(briefing.tasks || [], persistedTasks);
  recommendations = briefing.personalizedRecommendations || [];

  const themeSignalId = briefing.themeOfDay?.signalId;
  const primaryVorgangId = briefing.currentHelmutState?.primaryVorgangId || briefing.themeOfDay?.vorgangId;
  const activeItems = briefing.items.filter((item) => item.decision !== "Ignorieren" && hasPreciseSource(item));
  const personalizedItems = recommendations.map(recommendationToDecisionItem).filter(hasPreciseSource);
  // V3: situationalBriefing-Einträge sind bereits vollständige Entscheidungs-Items
  // (aus dem Contract-Adapter) — direkt verwenden, kein clientseitiges Fabrizieren.
  const situationalItems = (briefing.situationalBriefing || []).filter(hasPreciseSource);
  const prominentPool = (personalizedItems.length ? personalizedItems : (activeItems.length ? activeItems : situationalItems));
  const decisionComparator = (a, b) => {
    const aPrimary = primaryVorgangId ? decisionEntityId(a, "vorgangId", "vorgang_id") === primaryVorgangId : Boolean(themeSignalId && a.signalId === themeSignalId);
    const bPrimary = primaryVorgangId ? decisionEntityId(b, "vorgangId", "vorgang_id") === primaryVorgangId : Boolean(themeSignalId && b.signalId === themeSignalId);
    if (aPrimary !== bPrimary) return aPrimary ? -1 : 1;
    return Number(b.priority || b.finalScore || b.totalScore || 0) - Number(a.priority || a.finalScore || a.totalScore || 0);
  };
  const sortedDecisions = prominentPool
    .filter(hasPreciseSource)
    .filter((item) => item.decision !== "Ignorieren")
    .sort(decisionComparator)
    .map(toDecision);
  // decisions bleibt bei 3 (Home/Quick/Summary hängen daran). helmutDeck ist das
  // entkoppelte Fokus-Deck — bei HELMUT_DECK_SIZE=3 identisch, aber unabhängig
  // skalierbar auf 5–10, ohne andere Views zu berühren.
  decisions = sortedDecisions.slice(0, 3);

  // Büro verwendet die serverseitig am Original geprüfte Auswahl und Reihenfolge.
  officeTopicPool = (Array.isArray(briefing.officeTopics) ? briefing.officeTopics : []).map(toDecision);

  const allHelmutRaw = [
    ...recommendations.map(recommendationToDecisionItem),
    ...(briefing.items || []),
    ...(briefing.situationalBriefing || [])
  ];
  const seenHelmutKeys = new Set();
  helmutBriefings = allHelmutRaw
    .filter((item) => {
      const key = item.signalId || item.id;
      if (!key || seenHelmutKeys.has(key)) return false;
      seenHelmutKeys.add(key);
      return true;
    })
    .sort(decisionComparator)
    .map(toDecision);

  // Das Deck bleibt die Teilmenge echter Handeln-/Beobachten-Vorgänge aus
  // helmutBriefings. Ignorierte Vorgänge bleiben außerhalb dieser Teilmenge.
  helmutDeck = helmutBriefings
    .filter((d) => helmutStatusBucket(d.priorityType || "watch") !== "ignorieren")
    .slice(0, HELMUT_DECK_SIZE);

  // Deck-Zustand bei frischem Briefing zurücksetzen (neuer Morgen = neuer Stapel).
  helmutCarouselIndex = 0;
  helmutDecisionsMade = 0;
  helmutLastDecision = null;
  helmutDeckLeavingId = "";
  helmutDecidedIds = new Set();

  selectedDecisionId = decisions[0]?.id || "";
  generatedStatement = decisions[0]?.statement || "";
  maybeStartOnboarding();
  privateAccess = true;
}

const ONBOARDING_STEPS = 6;

function renderOnboarding() {
  if (!onboardingActive) return "";
  const d = onboardingDraft;
  const mandateName = profile?.fullName || allowedProfiles.find((p) => p.id === activePoliticianId)?.name || "Ihr Mandat";
  let body = "";
  if (onboardingStep === 0) {
    body = `
      <h2>Willkommen bei Helmut.</h2>
      <p class="onboarding-lead">Richten Sie Ihr Mandatsprofil ein. Das dauert etwa zwei Minuten.</p>
      <dl class="ui-onboarding-mandate"><dt>Mandat</dt><dd>${escapeHtml(mandateName)}</dd></dl>
      <p class="onboarding-note">Das Mandat ist Ihrem Zugang fest zugeordnet. Ihre Angaben nutzt Helmut zur persönlichen Einordnung. Alle Felder sind freiwillig und lassen sich später im Profil ändern.</p>`;
  } else if (onboardingStep === 1) {
    body = `
      <h2>Partei & Fraktion</h2>
      ${profileChoiceSelect("party", "Partei", d.party, profilePartyOptions)}
      ${profileChoiceSelect("faction", "Fraktion", d.faction, profileFactionOptions)}`;
  } else if (onboardingStep === 2) {
    body = `
      <h2>Ausschuss</h2>
      <label>Ihr (Haupt-)Ausschuss
        <input name="committee" type="text" list="onboardingCommittees" value="${escapeAttribute(d.committee || "")}" placeholder="z. B. Gesundheit" />
      </label>
      <datalist id="onboardingCommittees">${committeeOptions.map((c) => `<option value="${escapeAttribute(c)}"></option>`).join("")}</datalist>`;
  } else if (onboardingStep === 3) {
    const selected = new Set(d.focusTopics || []);
    body = `
      <h2>Schwerpunktthemen</h2>
      <p class="onboarding-note">Wählen Sie aus, was für Ihr Mandat zählt — das steuert Ihre Top-Themen.</p>
      <div class="onboarding-chips">
        ${priorityTopics.map((t) => `<label class="onboarding-chip"><input type="checkbox" name="focusTopic" value="${escapeAttribute(t)}" ${selected.has(t) ? "checked" : ""}/> ${escapeHtml(t)}</label>`).join("")}
      </div>
      <label>Weitere Themen (Komma-getrennt)<input name="focusTopicsFree" type="text" placeholder="z. B. Krankenhausreform, Prävention" /></label>`;
  } else if (onboardingStep === 4) {
    body = `
      <h2>Region & Stil</h2>
      <label>Wahlkreis<input name="constituency" type="text" value="${escapeAttribute(d.constituency || "")}" placeholder="z. B. Berlin-Mitte" /></label>
      <label>Bundesland<input name="state" type="text" value="${escapeAttribute(d.state || "")}" placeholder="z. B. Berlin" /></label>
      <label>Kommunikationsstil
        <select name="communicationStyle">${communicationStyles.map((s) => `<option value="${escapeAttribute(s)}" ${d.communicationStyle === s ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}</select>
      </label>`;
  } else {
    body = `
      <h2>Risiken & Chancen (optional)</h2>
      <label>Risiko-Themen (Komma-getrennt)<input name="riskTopics" type="text" value="${escapeAttribute(d.riskTopics || "")}" placeholder="z. B. Klinikschließungen" /></label>
      <label>Chancen-Themen (Komma-getrennt)<input name="opportunityTopics" type="text" value="${escapeAttribute(d.opportunityTopics || "")}" placeholder="z. B. Pflege-Offensive" /></label>
      <p class="onboarding-note">Mit „Fertig & speichern“ wird Ihr Profil gespeichert. Alles lässt sich später im Profil ändern.</p>`;
  }
  const isFirst = onboardingStep === 0;
  const isLast = onboardingStep === ONBOARDING_STEPS - 1;
  return `
    <div class="onboarding-layer" role="dialog" aria-modal="true" aria-label="Ersteinrichtung">
      <form class="onboarding-card" id="onboardingForm" onsubmit="return false" aria-busy="${onboardingSaving}">
        <header class="ui-onboarding-header"><span class="ui-onboarding-brand"><img src="assets/ui/logo/helmut-zeichen.svg" width="34" height="34" alt="" />Helmut</span><span class="onboarding-progress">Schritt ${onboardingStep + 1} von ${ONBOARDING_STEPS}</span><button type="button" class="text-button" data-onboard-skip ${onboardingSaving ? "disabled" : ""}>Später</button></header>
        <progress class="ui-onboarding-progress" value="${onboardingStep + 1}" max="${ONBOARDING_STEPS}" aria-label="Fortschritt der Ersteinrichtung"></progress>
        <fieldset class="ui-onboarding-fields" ${onboardingSaving ? "disabled" : ""}>
        <div class="onboarding-body">${body}</div>
        <div class="onboarding-actions">
          ${!isFirst ? `<button type="button" class="secondary-button" data-onboard-back>Zurück</button>` : ""}
          ${isLast
            ? `<button type="button" class="primary-button" data-onboard-finish>${onboardingSaving ? "Wird gespeichert …" : "Fertig & speichern"}</button>`
            : `<button type="button" class="primary-button" data-onboard-next>${isFirst ? "Los geht's" : "Weiter"}</button>`}
        </div>
        </fieldset>
      </form>
    </div>
  `;
}

function captureOnboardingStep() {
  const root = document.querySelector("#onboardingForm");
  if (!root) return;
  root.querySelectorAll("input[type=text], textarea, select").forEach((el) => {
    if (el.name && el.name !== "focusTopicsFree") onboardingDraft[el.name] = el.value;
  });
  if (root.querySelector("input[name='focusTopic']")) {
    const checked = Array.from(root.querySelectorAll("input[name='focusTopic']:checked")).map((c) => c.value);
    const free = root.querySelector("input[name='focusTopicsFree']");
    const extra = free ? String(free.value || "").split(",").map((s) => s.trim()).filter(Boolean) : [];
    onboardingDraft.focusTopics = Array.from(new Set([...checked, ...extra]));
  }
}

async function finishOnboarding(skip) {
  if (onboardingSaving) return;
  if (previewMode) { showToast("Vorschau: Profil nicht gespeichert"); return; }
  onboardingSaving = true;
  const now = new Date().toISOString();
  const payload = skip
    ? { id: activePoliticianId, onboardedAt: now }
    : {
        id: activePoliticianId,
        onboardedAt: now,
        party: onboardingDraft.party,
        faction: onboardingDraft.faction,
        committee: onboardingDraft.committee,
        committees: onboardingDraft.committee ? [onboardingDraft.committee] : undefined,
        focusTopics: Array.isArray(onboardingDraft.focusTopics) ? onboardingDraft.focusTopics : undefined,
        constituency: onboardingDraft.constituency,
        state: onboardingDraft.state,
        communicationStyle: onboardingDraft.communicationStyle,
        riskTopics: String(onboardingDraft.riskTopics || "").split(",").map((s) => s.trim()).filter(Boolean),
        opportunityTopics: String(onboardingDraft.opportunityTopics || "").split(",").map((s) => s.trim()).filter(Boolean)
      };
  render();
  try {
    const res = await apiSend("PATCH", `/api/profile/current?${apiScopeQuery()}`, payload);
    if (!res.ok || !res.json || res.json.ok === false) throw new Error("Profile save not confirmed");
    profile = res.json;
    onboardingActive = false;
    showToast(skip ? "Sie können Ihr Profil jederzeit ergänzen." : "Profil gespeichert");
  } catch (error) {
    console.warn("Onboarding speichern fehlgeschlagen", error);
    showToast("Profil konnte nicht gespeichert werden. Ihre Eingaben bleiben erhalten.");
  } finally {
    onboardingSaving = false;
  }
  render();
}

function bindOnboarding() {
  const layer = app.querySelector(".onboarding-layer");
  if (layer) {
    layer.addEventListener("keydown", event => {
      if (event.key !== "Tab") return;
      const controls = Array.from(layer.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    });
    layer.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
  }
  const next = app.querySelector("[data-onboard-next]");
  if (next) next.addEventListener("click", () => { captureOnboardingStep(); onboardingStep = Math.min(ONBOARDING_STEPS - 1, onboardingStep + 1); render(); });
  const back = app.querySelector("[data-onboard-back]");
  if (back) back.addEventListener("click", () => { captureOnboardingStep(); onboardingStep = Math.max(0, onboardingStep - 1); render(); });
  const skip = app.querySelector("[data-onboard-skip]");
  if (skip) skip.addEventListener("click", () => finishOnboarding(true));
  const finish = app.querySelector("[data-onboard-finish]");
  if (finish) finish.addEventListener("click", () => { captureOnboardingStep(); finishOnboarding(false); });
}

// Zeigt den geführten Einstieg, wenn ein Abgeordneter oder zugewiesener Referent
// ein Mandat mit noch nicht eingerichtetem Profil zum ersten Mal öffnet.
function maybeStartOnboarding() {
  if (!isAccountMode() || onboardingActive) return;
  if (!["abgeordneter", "referent"].includes(userRole())) return;
  if (!profile || profile.onboardedAt) return;
  onboardingActive = true;
  onboardingStep = 0;
  onboardingDraft = {
    party: profile.party || "",
    faction: profile.faction || "",
    committee: profile.committee || (profile.committees || [])[0] || "",
    focusTopics: Array.isArray(profile.focusTopics) ? [...profile.focusTopics] : [],
    constituency: profile.constituency || "",
    state: profile.state || "",
    communicationStyle: profile.communicationStyle || "Sachlich",
    riskTopics: (profile.riskTopics || []).join(", "),
    opportunityTopics: (profile.opportunityTopics || []).join(", ")
  };
}

function loadCachedStartPayload() {
  clearCachedStartPayload();
  return null;
}

function saveCachedStartPayload(payload) {
  clearCachedStartPayload();
}

function clearCachedStartPayload() {
  try {
    window.localStorage.removeItem(appStartCacheKey());
  } catch {
    // localStorage can be unavailable in private or restricted browser modes.
  }
}

function appStartCacheKey() {
  return `${appStartCachePrefix}:${activePoliticianId}:${previewMode ? "preview" : "live"}`;
}

async function ensureViewData(view, { radarAktualisieren = true } = {}) {
  const context = privateAccessContext();
  if (!privateAccessIsCurrent(context)) return;
  // Navigation is read-only. Office drafts start exclusively through an
  // explicit format/create action, never through opening or refreshing a view.
  if (view === "radar" && radarAktualisieren && !previewMode && (radarTagesabruf?.generation !== context.generation
    || Date.now() - radarTagesabruf.angefragtAm >= 60000)) {
    const abruf = { generation: context.generation, angefragtAm: Date.now() };
    radarTagesabruf = abruf;
    const startstand = briefing;
    try {
      const response = await fetchWithTimeout(`/api/radar/archive?aktuell=1&${apiScopeQuery()}`, {}, 8000);
      const state = response.ok ? (await response.json()).currentRadarState : null;
      if (!privateAccessIsCurrent(context) || briefing !== startstand) {
        if (radarTagesabruf === abruf) radarTagesabruf = null;
        return;
      }
      if (response.status === 401 || response.status === 403) {
        await loadBriefing({ readOnly: true });
        return;
      }
      if (state?.profileId === context.mandateId) {
        const bisher = briefing.currentRadarState;
        const verarbeitung = radarVerarbeitungHeute(bisher);
        const bestaetigteRuhe = verarbeitung?.zustand === "geprueft"
          && !radarStateHasContent(bisher?.anzeige || bisher);
        // Ein bestätigter Leerstand kann zuvor sichtbare Quellen ausschließen.
        // Einen bereits quittierten heutigen Ruhetag belegt allein das Tagespaket.
        if (!bestaetigteRuhe || state.quality?.quellenOffen || radarStateHasContent(state.anzeige || state)) {
          // Der Live-Leser belegt sichtbare Signale, aber keine neue Quellenabdeckung.
          const bekannteTeilversorgung = bisher?.profileId === context.mandateId
            && !state.verarbeitung
            && radarVerarbeitungHeute({ ...state, verarbeitung })?.zustand === "teilweise";
          briefing.currentRadarState = bekannteTeilversorgung
            ? { ...state, verarbeitung: { ...verarbeitung, bezug: "tagespaket" } }
            : state;
          if (currentView === "radar") rerenderRadar();
        }
      }
    } catch { /* Der gespeicherte Stand bleibt sichtbar. */ }
  }
  if (view === "admin") {
    await ensureAdminSection(admSection);
    if (!privateAccessIsCurrent(context)) return;
  }
  if (view === "daily-input" && DAILY_INPUT_ENABLED && !dailyInputsLoaded) {
    dailyInputsLoaded = true;
    try {
      const response = await fetchWithTimeout(`/api/daily-inputs?${apiScopeQuery()}`);
      const payload = response.ok ? await response.json() : { inputs: [] };
      if (!privateAccessIsCurrent(context)) return;
      dailyInputs = Array.isArray(payload.inputs) ? payload.inputs : [];
    } catch (error) {
      if (!privateAccessIsCurrent(context)) return;
      dailyInputsLoaded = false;
      console.warn("Daily inputs not loaded", error);
    }
    if (privateAccessIsCurrent(context)) render();
  }
  if ((view === "settings" || isProfileEditorView(view)) && !opsStatusLoaded) {
    opsStatusLoaded = true;
    try {
      const [response, pushResponse] = await Promise.all([
        fetchWithTimeout(`/api/ops/status?${apiScopeQuery()}`),
        fetchWithTimeout(`/api/push/public-key?${apiScopeQuery()}`).catch(() => null)
      ]);
      const nextOpsStatus = response.ok ? await response.json() : null;
      const nextPushConfig = pushResponse?.ok ? await pushResponse.json() : null;
      if (!privateAccessIsCurrent(context)) return;
      opsStatus = nextOpsStatus; pushConfig = nextPushConfig;
    } catch (error) {
      if (!privateAccessIsCurrent(context)) return;
      opsStatusLoaded = false;
      console.warn("Ops status not loaded", error);
    }
    if (privateAccessIsCurrent(context)) render();
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const generation = privateAccessGeneration;
  assertPrivateMutationAllowed(url, options);
  const preparedOptions = await prepareRequestOptions(url, options);
  if (generation !== privateAccessGeneration) throw privateAccessChanged();
  assertPrivateMutationAllowed(url, options);
  const run = (opts) => {
    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error(`Zeitüberschreitung beim Laden: ${url}`)), timeoutMs);
    });
    return Promise.race([fetch(url, opts), timeout]).finally(() => window.clearTimeout(timeoutId));
  };
  const response = await guardPrivateResponse(await run(preparedOptions), url, generation);
  // Nur die ausdrueckliche CSRF-Ablehnung vor der Operation erlaubt Wiederholung.
  if (response.status === 403 && needsCsrfToken(url, options)) {
    let csrfRejected = false;
    try { csrfRejected = (await response.clone().json())?.error === "CSRF token missing or invalid"; } catch (_) {}
    if (!csrfRejected) return response;
    if (generation !== privateAccessGeneration) throw privateAccessChanged();
    csrfTokenPromise = null;
    const retryOptions = await prepareRequestOptions(url, options);
    if (generation !== privateAccessGeneration) throw privateAccessChanged();
    assertPrivateMutationAllowed(url, options);
    return guardPrivateResponse(await run(retryOptions), url, generation);
  }
  return response;
}

async function prepareRequestOptions(url, options = {}) {
  if (!needsCsrfToken(url, options)) return options;
  const headers = new Headers(options.headers || {});
  headers.set("X-CSRF-Token", await getCsrfToken());
  return { ...options, headers };
}

function needsCsrfToken(url, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") return true;
  return ["/api/pipeline/run", "/api/crawl/run", "/api/lage/check", "/api/briefing/run", "/api/lage/briefing", "/api/push/test"].some((path) => String(url).startsWith(path));
}

async function getCsrfToken() {
  const generation = privateAccessGeneration;
  if (csrfTokenGeneration !== generation) {
    csrfTokenPromise = null;
    csrfTokenGeneration = generation;
  }
  if (!csrfTokenPromise) {
    const pending = fetch(`/api/security/csrf?${apiScopeQuery()}`, { cache: "no-store" })
      .then(response => guardPrivateResponse(response, "/api/security/csrf", generation))
      .then(response => { if (!response.ok) throw new Error("CSRF token request failed"); return response.json(); })
      .then(payload => {
        if (generation !== privateAccessGeneration) throw privateAccessChanged();
        if (typeof payload?.token !== "string" || !payload.token.trim()) throw new Error("CSRF token response invalid");
        return payload.token.trim();
      })
      .catch(error => {
        // Ein alter Request darf weder als verworfene Promise kleben bleiben
        // noch eine inzwischen neu angelegte Tokenpromise beseitigen.
        if (csrfTokenPromise === pending) csrfTokenPromise = null;
        throw error;
      });
    csrfTokenPromise = pending;
  }
  return csrfTokenPromise;
}

// Legacy-Zugang mit mehreren aktiven Mandaten (kein bevorzugtes/geratenes Mandat):
// der Nutzer waehlt sein Mandat aus der datenbankbasierten Liste aktiver Mandate.
// 0 aktive Mandate -> ehrlicher Leerzustand. Die Auswahl wird als ?politicianId
// uebernommen (Server loest sie auf) und lokal fuer Folgeaufrufe gemerkt.
function renderMandateSelection(mandates = []) {
  invalidatePrivateAccess();
  hideStartupSplash();
  const list = Array.isArray(mandates) ? mandates.filter((m) => m && m.id) : [];
  if (!list.length) {
    app.innerHTML = `
      <section class="loading-card pilot-access-card">
        <div class="loading-logo"><span>H</span></div>
        <p>Helmut</p>
        <h1>Kein aktives Mandat.</h1>
        <p class="pilot-access-copy">Es ist derzeit kein aktives Mandat hinterlegt. Sobald ein Mandat aktiv ist, erscheint es hier.</p>
      </section>`;
    return;
  }
  const buttons = list.map((m) =>
    `<button type="button" class="primary-button" data-mandate-pick="${escapeAttribute(m.id)}">${escapeHtml(m.name || m.id)}</button>`
  ).join("");
  app.innerHTML = `
    <section class="loading-card pilot-access-card">
      <div class="loading-logo"><span>H</span></div>
      <p>Helmut</p>
      <h1>Mandat wählen.</h1>
      <p class="pilot-access-copy">Wählen Sie das Mandat, dessen politische Lage Sie öffnen möchten.</p>
      <div class="pilot-access-form">${buttons}</div>
    </section>`;
  app.querySelectorAll("[data-mandate-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = sanitizePoliticianId(btn.getAttribute("data-mandate-pick"));
      if (!id) return;
      rememberPoliticianId(id);
      const params = new URLSearchParams(window.location.search);
      params.set("politicianId", id);
      window.location.search = params.toString();
    });
  });
}

// Ehrlicher Zustand fuer einen authentifizierten Account-Nutzer OHNE
// zugewiesenes Mandat (Rolle referent/demo ohne Zuweisung, oder Admin auf
// einem mandatslosen System). KEIN Login-Screen (die Session ist gueltig!)
// und KEINE fremden Daten — nur die Erklaerung + Abmelden, damit der Nutzer
// nicht in einer Sackgasse haengt (Root-Cause-Fix, Umsetzungsnotiz §6-Folgefix).
function renderNoMandateState() {
  invalidatePrivateAccess();
  hideStartupSplash();
  app.innerHTML = `
    <section class="loading-card pilot-access-card">
      <div class="loading-logo"><span>H</span></div>
      <p>Helmut</p>
      <h1>Noch kein Mandat zugewiesen.</h1>
      <p class="pilot-access-copy">Ihr Zugang ist aktiv, aber Ihnen ist noch kein Mandat zugeordnet. Bitte wenden Sie sich an einen Administrator.</p>
      <div class="pilot-access-form">
        <button type="button" class="primary-button" data-logout>Abmelden</button>
      </div>
    </section>`;
  app.querySelector("[data-logout]")?.addEventListener("click", () => logout());
}

function renderPilotAccess(message = "") {
  invalidatePrivateAccess();
  hideStartupSplash();
  app.innerHTML = `
    <section class="loading-card pilot-access-card">
      <div class="loading-logo"><span>H</span></div>
      <p>Helmut</p>
      <h1>Zugang.</h1>
      <p class="pilot-access-copy">Geben Sie den Zugangscode ein, um Ihre politische Lage zu öffnen.</p>
      <form class="pilot-access-form" id="pilotAccessForm">
        <input name="secret" type="password" autocomplete="current-password" placeholder="Zugangscode" aria-label="Zugangscode" />
        <button class="primary-button" type="submit">Helmut öffnen</button>
        <small id="pilotAccessError">${escapeHtml(message)}</small>
      </form>
    </section>
  `;
  const form = document.querySelector("#pilotAccessForm");
  const input = form?.querySelector("input");
  const error = document.querySelector("#pilotAccessError");
  window.setTimeout(() => input?.focus(), 50);
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (error) error.textContent = "";
    const secret = String(new FormData(form).get("secret") || "").trim();
    try {
      const response = await fetch("/api/pilot/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret })
      });
      if (!response.ok) {
        if (error) error.textContent = "Der Zugangscode stimmt nicht.";
        return;
      }
      window.location.reload();
    } catch {
      if (error) error.textContent = "Zugang konnte nicht geprüft werden. Bitte erneut versuchen.";
    }
  });
}

// ---------------------------------------------------------------------------
// Account-Modus: Session, Login, Logout, Mandatsauswahl, Rollen
// ---------------------------------------------------------------------------

function isAccountMode() {
  return Boolean(authState);
}

function userRole() {
  return currentUser?.role || "";
}

const EYE_OPEN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_CLOSED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

// Schaltet Passwortfelder zwischen verdeckt/sichtbar. data-toggle-password trägt
// die id des zugehörigen Eingabefelds.
function bindPasswordToggles(root) {
  (root || document).querySelectorAll("[data-toggle-password]").forEach((button) => {
    if (button.dataset.toggleBound === "1") return;
    button.dataset.toggleBound = "1";
    button.addEventListener("click", () => {
      const input = (root || document).querySelector(`#${button.dataset.togglePassword}`);
      if (!input) return;
      const reveal = input.type === "password";
      input.type = reveal ? "text" : "password";
      if (button.querySelector("svg")) {
        button.innerHTML = reveal ? EYE_CLOSED_SVG : EYE_OPEN_SVG;
      } else {
        button.textContent = reveal ? "Verbergen" : "Anzeigen";
      }
      button.setAttribute("aria-label", reveal ? "Passwort verbergen" : "Passwort anzeigen");
    });
  });
}

async function fetchAuthState() {
  const controller = new AbortController();
  // Gilt auch fuer den Antwortinhalt und beendet den zugrunde liegenden Abruf.
  const timeout = window.setTimeout(() => controller.abort(), 6000);
  try {
    // Ein Ausfall beweist weder einen abgemeldeten Nutzer noch den Pilotmodus.
    // Die Startfehleransicht beendet den Splash. Eine unbekannte Identitaet
    // darf keinen Cache freigeben.
    const res = await fetchWithTimeout("/api/auth/session", { cache: "no-store", signal: controller.signal }, 6000);
    if (res.status >= 500) throw new Error("auth-service-unavailable");
    if (!res.ok) return null;
    if (!String(res.headers.get("content-type") || "").includes("application/json")) return null;
    const data = await res.json();
    if (typeof data?.authenticated !== "boolean") throw new Error("auth-response-invalid");
    return data;
  } catch {
    const error = new Error("Die Anmeldung ist vorübergehend nicht erreichbar.");
    error.code = "AUTH_UNAVAILABLE";
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

// Waehlt das aktive Mandat innerhalb der erlaubten Profile. URL-Param zaehlt nur,
// wenn es freigegeben ist; sonst Fallback auf das erste erlaubte Mandat.
function resolveAllowedActiveId(params) {
  const requested = sanitizePoliticianId(params.get("politicianId") || params.get("profileId") || "");
  if (userRole() === "abgeordneter") return currentUser?.politicianId || requested;
  const ids = allowedProfiles.map((entry) => entry.id);
  if (authState?.allowedPoliticians === "all") return requested || ids[0] || requested;
  if (requested && ids.includes(requested)) return requested;
  return ids[0] || requested;
}

function renderLogin(message = "") {
  invalidatePrivateAccess();
  hideStartupSplash();
  app.innerHTML = `
    <div class="login-screen">
      <section class="loading-card pilot-access-card">
        <div class="loading-logo"><span>H</span></div>
        <p>Helmut</p>
        <h1>Anmeldung</h1>
        <p class="pilot-access-copy">Melden Sie sich mit Ihrem Helmut-Konto an, um Ihre persönliche Lage zu öffnen.</p>
        <form class="pilot-access-form" id="loginForm">
          <input name="email" type="email" autocomplete="username" placeholder="E-Mail" aria-label="E-Mail" required />
          <div class="password-field">
            <input name="password" id="loginPassword" type="password" autocomplete="current-password" placeholder="Passwort" aria-label="Passwort" required />
            <button type="button" class="password-toggle password-toggle--icon" data-toggle-password="loginPassword" aria-label="Passwort anzeigen">${EYE_OPEN_SVG}</button>
          </div>
          <button class="primary-button" type="submit" disabled>Anmelden</button>
          <small id="loginError">${escapeHtml(message)}</small>
        </form>
      </section>
    </div>
  `;
  const form = document.querySelector("#loginForm");
  const error = document.querySelector("#loginError");
  const submitBtn = form?.querySelector('button[type="submit"]');
  bindPasswordToggles(document);
  window.setTimeout(() => form?.querySelector("input")?.focus(), 50);
  function syncSubmit() {
    if (!submitBtn) return;
    const fd = new FormData(form);
    submitBtn.disabled = !String(fd.get("email") || "").trim() || !String(fd.get("password") || "");
  }
  form?.querySelectorAll("input").forEach((inp) => inp.addEventListener("input", syncSubmit));
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (error) error.textContent = "";
    const fd = new FormData(form);
    const email = String(fd.get("email") || "").trim();
    const password = String(fd.get("password") || "");
    // Begrenzter Timeout als Zusatzschutz: Ein Backend-Problem (der Kontospeicher
    // deckelt jeden Schreibversuch selbst auf 30 s) darf nie als endloser Haenger
    // erscheinen. 45 s = Backend-Frist + Puffer.
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        signal: controller.signal
      });
      if (!res.ok) {
        let msg = "E-Mail oder Passwort ist nicht korrekt.";
        try {
          const payload = await res.json();
          if (payload && payload.error) msg = payload.error;
        } catch {}
        if (error) error.textContent = msg;
        return;
      }
      window.location.reload();
    } catch {
      if (error) error.textContent = controller.signal.aborted
        ? "Der Server antwortet gerade nicht. Bitte später erneut versuchen."
        : "Anmeldung fehlgeschlagen. Bitte erneut versuchen.";
    } finally {
      window.clearTimeout(timeoutId);
    }
  });
}

async function logout() {
  if (!allowProfileEditorLeave()) return;
  invalidatePrivateAccess();
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch {}
  try { localStorage.removeItem(VIEW_PERSIST_KEY); } catch {}
  window.location.reload();
}

// "Passwort ändern" (Umsetzungsnotiz §6): Self-Service über denselben Token-
// Mechanismus wie "Passwort vergessen". Solange kein Mail-Dienst existiert, gibt
// der Server dem eingeloggten Besitzer den Link direkt zurück — wir öffnen ihn.
async function requestPasswordChange(row) {
  if (!currentUser?.email) return;
  if (row) row.classList.add("stg-row--busy");
  try {
    const res = await apiSend("POST", "/api/auth/request-reset", { email: currentUser.email });
    const json = res.json || {};
    if (!res.ok) {
      showToast("Das hat nicht geklappt. Bitte später erneut versuchen.");
      return;
    }
    if (json.resetUrl) {
      window.location.href = json.resetUrl;
      return;
    }
    if (json.mail?.sent) {
      showToast("Wir haben Ihnen einen Link per E-Mail geschickt.");
    } else {
      // Ehrlich bleiben: ohne Mail-Versand und ohne Interim-Link gibt es nichts zu tun.
      showToast("Der Link konnte nicht zugestellt werden — bitte ans Helmut-Team wenden.");
    }
  } finally {
    if (row) row.classList.remove("stg-row--busy");
  }
}

function privateFormIsCurrent(form) {
  return privateAccess && !mandateSwitchPending && profile?.id === activePoliticianId
    && app.contains(form) && form.dataset.privateMandateId === activePoliticianId
    && form.dataset.privateAccessGeneration === String(privateAccessGeneration);
}
function bindPrivateFormScopes() {
  if (!privateAccess || mandateSwitchPending) return;
  app.querySelectorAll("form").forEach(form => {
    form.dataset.privateMandateId = activePoliticianId;
    form.dataset.privateAccessGeneration = String(privateAccessGeneration);
    if (form.dataset.privateScopeBound) return;
    form.dataset.privateScopeBound = "1";
    form.addEventListener("submit", event => {
      if (privateFormIsCurrent(form)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      showToast("Bitte den Mandatswechsel abwarten oder die Ansicht neu laden.");
    }, true);
  });
}
function setMandateSwitchPending(pending) {
  mandateSwitchPending = pending;
  if (pending) {
    app.querySelectorAll("[data-profile-switch], form input, form select, form textarea, form button").forEach(control => {
      if (!mandateSwitchControls.has(control)) mandateSwitchControls.set(control, control.disabled);
      control.disabled = true;
    });
  } else {
    for (const [control, disabled] of mandateSwitchControls) control.disabled = disabled;
    mandateSwitchControls.clear();
    app.querySelectorAll("[data-profile-switch]").forEach(select => { select.value = activePoliticianId; });
    bindPrivateFormScopes();
    if (uiLageHistoryPending) {
      uiLageHistoryPending = false; restoreLageHistory(window.history?.state);
    }
  }
}
async function switchPolitician(id) {
  const next = sanitizePoliticianId(id);
  if (!privateAccess || !next || (next === activePoliticianId && !mandateSwitchPending)) return;
  if (authState && authState.allowedPoliticians !== "all" && !allowedProfiles.some(entry => entry.id === next)) {
    showToast("Dieses Mandat ist nicht freigegeben."); return;
  }
  if (!allowProfileEditorLeave()) {
    app.querySelectorAll("[data-profile-switch]").forEach(select => { select.value = activePoliticianId; }); return;
  }
  const accessGeneration = ++privateAccessGeneration;
  setMandateSwitchPending(true);
  let committed = false, commitStarted = false;
  try {
    // Ziel nur im Request; aktive Kennung und Formulardaten bleiben bis zur Bestaetigung zusammen.
    const res = await fetchWithTimeout(`/api/app/start?${apiScopeQuery({ politicianId: next })}`);
    if (accessGeneration !== privateAccessGeneration) return;
    if (res.status === 403) { renderLogin("Mandatszugriff wurde nicht bestätigt."); return; }
    if (!res.ok) throw new Error(`Mandatswechsel fehlgeschlagen (${res.status})`);
    const payload = await res.json();
    if (accessGeneration !== privateAccessGeneration) return;
    if (!payload?.profile || payload.profile.id !== next || typeof payload.profile.fullName !== "string"
      || !payload.profile.fullName.trim() || !payload.briefing || typeof payload.briefing !== "object"
      || payload.needsMandateSelection || payload.empty) throw new Error("Mandatsantwort passt nicht zur Auswahl");
    // Synchroner Commit ohne weitere Await-Grenze. Alte Antwortgenerationen bleiben verworfen.
    commitStarted = true;
    clearPrivateMandateState();
    csrfTokenPromise = null;
    const commitGeneration = ++privateAccessGeneration;
    applyStartPayload(payload, commitGeneration);
    committed = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("politicianId", next); url.searchParams.delete("profileId");
      window.history.replaceState(window.history.state, "", url);
    } catch (_) { /* URL-Komfort ist kein Autorisierungsbeleg. */ }
    currentView = "briefing";
    setMandateSwitchPending(false);
    render();
    loadParliament();
  } catch (error) {
    if (commitStarted) {
      invalidatePrivateAccess(); renderLogin("Der neue Mandatsstand konnte nicht sicher übernommen werden. Bitte erneut anmelden."); return;
    }
    if (accessGeneration !== privateAccessGeneration) return;
    console.warn("Mandatswechsel fehlgeschlagen", error);
    showToast("Mandatswechsel fehlgeschlagen – der bisherige Stand bleibt geöffnet.");
  } finally {
    if (accessGeneration === privateAccessGeneration && privateAccess) {
      officeDraftsGenerating = false;
      setMandateSwitchPending(false);
    } else if (committed) {
      // Der Commit hat seine Generation bewusst erhoeht und den Pendingzustand bereits beendet.
    }
  }
}

function roleLabel(role) {
  return ({ admin: "Admin", abgeordneter: "Abgeordnete:r", referent: "Referent:in", demo: "Demo" })[role] || role || "";
}

const USER_STATUS_OPTIONS = [
  ["aktiv", "Aktiv"],
  ["eingeladen", "Eingeladen"],
  ["testphase", "Testphase"],
  ["pausiert", "Pausiert"],
  ["gekuendigt", "Gekündigt"],
  ["deaktiviert", "Deaktiviert"]
];

const PAYMENT_STATUS_OPTIONS = [
  ["none", "Nicht relevant"],
  ["open", "Offen"],
  ["paid", "Bezahlt"],
  ["overdue", "Überfällig"]
];

function statusLabel(status) {
  return (Object.fromEntries(USER_STATUS_OPTIONS))[status] || "Aktiv";
}

// Account-Leiste (Nutzer, Mandatsauswahl, Logout) fuer die Topbar im Account-Modus.
// ---------------------------------------------------------------------------
// Tagesinput-Ansicht (Referent/Admin): bis zu N Termine/Themen pro Tag
// ---------------------------------------------------------------------------

function renderDailyInputView() {
  if (!DAILY_INPUT_ENABLED) return renderUiEmpty("Tagesinput pausiert", "Die Eingabe von Terminen und Themen ist vorübergehend nicht verfügbar.");
  const max = 3;
  const mandateName = allowedProfiles.find((entry) => entry.id === activePoliticianId)?.name || profile?.fullName || activePoliticianId;
  const remaining = Math.max(0, max - dailyInputs.length);
  const list = dailyInputs.length
    ? dailyInputs.map((entry) => `
        <article class="admin-card daily-input-item">
          <div class="daily-input-head">
            <strong>${escapeHtml(entry.title)}</strong>
            ${entry.datetime ? `<span class="daily-input-time">${escapeHtml(entry.datetime)}</span>` : ""}
            <button class="account-logout" type="button" data-remove-daily-input="${escapeAttribute(entry.id)}">Entfernen</button>
          </div>
          ${entry.context ? `<p><b>Kontext:</b> ${escapeHtml(entry.context)}</p>` : ""}
          ${entry.goal ? `<p><b>Ziel:</b> ${escapeHtml(entry.goal)}</p>` : ""}
          ${entry.desiredPrep ? `<p><b>Gewünschte Vorbereitung:</b> ${escapeHtml(entry.desiredPrep)}</p>` : ""}
        </article>
      `).join("")
    : `<p class="empty-state">Noch keine Termine/Themen für heute eingetragen.</p>`;

  const form = remaining > 0
    ? `
      <form class="admin-card admin-form" id="dailyInputForm">
        <h3>Termin/Thema hinzufügen</h3>
        <input name="title" type="text" placeholder="Titel (z. B. Plenardebatte Rente)" aria-label="Titel" required />
        <input name="datetime" type="text" placeholder="Uhrzeit/Datum (z. B. 10:00 oder 26.06. 10:00)" aria-label="Uhrzeit/Datum" />
        <textarea name="context" rows="2" placeholder="Kontext" aria-label="Kontext"></textarea>
        <textarea name="goal" rows="2" placeholder="Ziel" aria-label="Ziel"></textarea>
        <textarea name="desiredPrep" rows="2" placeholder="Gewünschte Vorbereitung" aria-label="Gewünschte Vorbereitung"></textarea>
        <button class="primary-button" type="submit">Hinzufügen</button>
        <small class="admin-form-error" id="dailyInputError"></small>
      </form>`
    : `<p class="empty-state">Tageslimit erreicht (${max} Einträge). Entferne einen Eintrag, um Platz zu schaffen.</p>`;

  return `
    <section class="page-intro executive-intro">
      <span class="eyebrow-line">Büro · Tagesinput</span>
      <h1 class="hero-title">Die wichtigsten Termine/Themen heute.</h1>
      <p>Mandat: ${escapeHtml(mandateName)} · ${dailyInputs.length}/${max} eingetragen</p>
    </section>
    <div class="admin-grid">
      ${list}
      ${form}
    </div>
  `;
}

// ---------------------------------------------------------------------------
// Admin-Ansicht: Nutzer, Profile, Assignments, System, Fehler, Audit
// ---------------------------------------------------------------------------

// Deploy-Umgebung -> ruhiger Klartext (keine Secrets). Unbekannt/leer -> „—".
function adminEnvLabel(env) {
  const map = { production: "Produktion", preview: "Vorschau", development: "Entwicklung" };
  const key = String(env || "").toLowerCase();
  return map[key] || (env ? String(env) : "—");
}

// Relatives Alter (nur Anzeige): „gerade eben", „vor 12 Min.", „vor 3 Std.", „vor 2 Tagen".
// Kein Wert -> null (Aufrufer entscheidet, ob die Zeile entfällt). Erfindet nichts.
function adminRelAge(iso) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 90) return "gerade eben";
  const min = Math.floor(sec / 60);
  if (min < 60) return `vor ${min} Min.`;
  const std = Math.floor(min / 60);
  if (std < 24) return `vor ${std} Std.`;
  const tage = Math.floor(std / 24);
  return tage === 1 ? "vor 1 Tag" : `vor ${tage} Tagen`;
}

// Crawl-Modus -> ruhiger Klartext (genutzt vom Crawl-Trichter).
function adminModusLabel(m) {
  return ({ "full": "Vollständiger Lauf", "lage-check": "Lage-Check", "incremental": "Teil-Lauf" })[String(m || "")] || String(m || "");
}

const ADMIN_GLOSSARY = {
  "System": "Gesamtzustand von Helmut auf einen Blick. Grün heißt: Pipeline, Daten und Profile sind in Ordnung.",
  "Datenstand": "Wie aktuell die Daten sind — gemessen daran, wie lange der letzte erfolgreiche Lauf her ist.",
  "Pipeline": "Der automatische Ablauf, der Quellen einsammelt und zu politischen Vorgängen verarbeitet.",
  "Quellen": "Nachrichten- und Amtsquellen, die Helmut regelmäßig abfragt. Zeigt, wie viele davon geliefert haben.",
  "Understanding": "Wandelt neue politische Vorgänge in strukturierte Einschätzungen für Helmut um.",
  "Watchdog": "Automatische Prüfung, ob Pipeline und Datenstand regelmäßig funktionieren. Hier: der Morgen-Check um 7:30.",
  "Morgen-Check": "Prüft, ob Helmut bis 7:30 Uhr einen brauchbaren Tagesstand erreicht hat.",
  "Pending": "Vorgänge, die noch auf Verarbeitung warten.",
  "Failed": "Vorgänge, deren Verarbeitung fehlgeschlagen ist und die geprüft werden sollten.",
  "Complete": "Vorgänge, die vollständig verarbeitet wurden.",
  "Understanding-Lock": "Schutz gegen doppelte KI-Läufe. Ist er veraltet, kann ein Lauf hängen.",
  "Recovery": "Interne Werkzeuge, um blockierte oder fehlgeschlagene Verarbeitung bewusst zu reparieren.",
  "Knowledge Objects": "Strukturierte politische Wissenseinträge, die aus Quellen und Dokumenten entstehen (kurz: KOs).",
  "Briefing-Punkte": "Konkrete, priorisierte Punkte im täglichen Briefing eines Accounts.",
  "Lage-Vorgänge": "Politische Vorgänge, die in der aktuellen Lage eines Accounts angezeigt werden.",
  "Radar-Signale": "Erkannte Chancen und Risiken im politischen Umfeld eines Accounts.",
  "KI-Kosten": "Interne Betriebskosten durch serverseitige KI-Verarbeitung. Nur im Admin sichtbar.",
  "Calls": "Anzahl der serverseitigen KI-Aufrufe im gewählten Zeitraum.",
  "Datenstatus": "Interne Detailsicht auf Datenmotor, Quellen und KI-Status.",
  "Version": "Der aktuell ausgelieferte Stand (Commit) dieses Deployments."
};

// Kleines, barrierearmes Info-Symbol mit Popover. Die Erklärung steckt zusätzlich im
// aria-label (Screenreader lesen sie direkt); das sichtbare Popover ist dekorativ.
// Desktop: Hover + Fokus. Mobile: Tippen (JS toggelt aria-expanded). Löst NIE eine Aktion aus.
function adminInfo(term) {
  const text = ADMIN_GLOSSARY[term];
  if (!text) return "";
  return `<span class="admin-info-wrap"><button type="button" class="admin-info-btn" data-admin-info aria-expanded="false" aria-label="Erklärung ${escapeAttribute(term)}: ${escapeAttribute(text)}"><span aria-hidden="true">i</span></button><span class="admin-info-pop" role="tooltip" aria-hidden="true">${escapeHtml(text)}</span></span>`;
}

// Schließt alle offenen Info-Popover (Außenklick / Esc). Global, einmal gebunden.
function closeAllAdminInfoGlobal() {
  app.querySelectorAll('.admin-info-btn[aria-expanded="true"]').forEach((b) => {
    b.setAttribute("aria-expanded", "false");
    if (b.nextElementSibling) b.nextElementSibling.classList.remove("admin-info-pop--flip");
  });
}

// Ruhige, eingeklappte Begriffs-Legende (kein großer Erklärtext in der Hauptansicht).
// Erklärt v. a. die Kachel-Begriffe, die nicht direkt am Wert ein Info-Symbol tragen.
function renderAdminGlossary() {
  const terms = ["System", "Datenstand", "Pipeline", "Quellen", "Understanding", "Watchdog", "Morgen-Check", "Pending", "Failed", "Complete", "Understanding-Lock", "Recovery", "Knowledge Objects", "Briefing-Punkte", "Lage-Vorgänge", "Radar-Signale", "KI-Kosten", "Calls", "Datenstatus", "Version"];
  const items = terms.map((t) => `<div class="admin-gl-item"><dt>${escapeHtml(t)}</dt><dd>${escapeHtml(ADMIN_GLOSSARY[t])}</dd></div>`).join("");
  return `<details class="admin-glossary"><summary class="admin-details-sum">Begriffe erklärt</summary><dl class="admin-gl-list">${items}</dl></details>`;
}

// Aufklappbarer Detailbereich (zugeklappt per Default) — hält technisches Rohmaterial
// aus der Hauptansicht, ohne es zu entfernen. Rein visuell; Inhalt bleibt im DOM.
function adminDetails(label, inner, open = false) {
  return `<details class="admin-details"${open ? " open" : ""}>
    <summary class="admin-details-sum">${escapeHtml(label)}</summary>
    <div class="admin-details-body">${inner}</div>
  </details>`;
}

// ============================================================================
// ADMIN (Neuaufbau 2026-07): Betriebs-Cockpit mit sieben Bereichen.
//
// Prinzipien:
//  - Kein Wert wird geraten: fehlt ein Wert (null/Fehler/nicht geliefert),
//    steht "—". Keine Beispieldaten, keine geschaetzten Live-Werte.
//  - Bereichsweises Laden: jeder Bereich laedt nur seine Endpoints; ein
//    fehlgeschlagener Endpoint macht nie den ganzen Admin unbrauchbar.
//  - Waehrung: KI-Kosten sind USD-Schaetzwerte (llmPriceTable, storage.js).
//    Es gibt KEINE EUR-Umrechnung im Code — USD wird ausdruecklich als USD
//    ausgewiesen. EUR erscheint nur bei echten EUR-Feldern (Kundenpreis,
//    Budget-Cents der Profile).
//  - Identitaet/Rollen ausschliesslich serverseitig (requireRoleOr403);
//    die Client-Rollenpruefung ist rein kosmetisch.
// ============================================================================

const ADMIN_SECTIONS = [
  { id: "uebersicht", label: "Übersicht" },
  { id: "pipeline", label: "Pipeline" },
  { id: "kosten", label: "KI-Kosten" },
  { id: "daten", label: "Daten & Profile" },
  { id: "nutzer", label: "Nutzer & Kunden" },
  { id: "system", label: "System & Sicherheit" },
  { id: "quellen", label: "Quellen & Watchdog" }
];

// Endpoint-Registry: EIN gemeinsamer Cache (admData) ueber alle Bereiche —
// keine doppelten Abfragen, ein Fehler bleibt auf seinen Endpoint begrenzt.
const ADM_ENDPOINTS = {
  daily: { path: () => "/api/admin/stats/daily", timeout: 15000 },
  crawl: { path: () => "/api/admin/stats/crawl", timeout: 15000 },
  crawlReport: { path: () => "/api/admin/stats/crawl-report", timeout: 15000 },
  costs: { path: () => `/api/admin/stats/costs?days=${admCostDays}`, timeout: 15000 },
  budget: { path: () => "/api/admin/stats/budget-today", timeout: 15000 },
  costsPerUser: { path: () => `/api/admin/stats/costs-per-user?days=${admCostDays}`, timeout: 20000 },
  runCosts: { path: () => "/api/admin/stats/run-costs?limit=12", timeout: 20000 },
  processRuns: { path: () => "/api/admin/stats/process-runs?limit=60", timeout: 15000 },
  audit: { path: () => "/api/admin/audit?limit=50", timeout: 15000 },
  feedback: { path: () => "/api/admin/feedback?limit=200", timeout: 15000 },
  customers: { path: () => "/api/admin/customers", timeout: 15000 },
  sources: { path: () => "/api/admin/sources-status", timeout: 25000 },
  overview: { path: () => "/api/admin/overview", timeout: 25000 },
  tenantMode: { path: () => "/api/admin/tenant-mode", timeout: 15000 },
  recovery: { path: () => "/api/admin/recovery-status", timeout: 25000 },
  setupStatus: { path: () => "/api/auth/setup-status", timeout: 15000 },
  // teuer (baut pro Account Briefings) — wird NUR auf Klick geladen.
  dataStatus: { path: () => "/api/admin/data-status", timeout: 30000 }
};

const ADM_SECTION_ENDPOINTS = {
  uebersicht: ["daily", "budget", "crawlReport", "recovery", "feedback", "audit"],
  pipeline: ["crawl", "crawlReport", "recovery", "processRuns"],
  kosten: ["costs", "budget", "costsPerUser", "runCosts"],
  daten: ["overview"],
  nutzer: ["overview", "customers"],
  system: ["overview", "tenantMode", "recovery", "audit", "setupStatus"],
  quellen: ["sources", "crawl", "crawlReport"]
};

function admResetState() {
  admSection = "uebersicht";
  admData = {}; admErrors = {}; admLoading = {}; admLoadedAt = {};
  admSort = {}; admSearchTerms = {}; admPrivacyConfirm = null; admBackfillState = null;
  admUserDeleteConfirm = null;
}

// Ein Endpoint, ein Fehlerpfad: Fehler landen in admErrors[key], nie als Wurf.
async function admFetchEndpoint(key, { force = false } = {}) {
  const context = privateAccessContext();
  if (!privateAccessIsCurrent(context)) return;
  const spec = ADM_ENDPOINTS[key];
  if (!spec) return;
  if (!force && admData[key] !== undefined) return;
  admLoading[key] = true;
  try {
    const base = spec.path();
    const url = `${base}${base.includes("?") ? "&" : "?"}${apiScopeQuery()}`;
    const res = await fetchWithTimeout(url, {}, spec.timeout || 15000);
    if (!privateAccessIsCurrent(context)) return;
    if (!res.ok) {
      admErrors[key] = res.status === 401 ? "Anmeldung erforderlich" : res.status === 403 ? "Keine Berechtigung" : `HTTP ${res.status}`;
      if (key === "recovery" && adminRecovery) adminRecoveryStale = true;
    } else {
      const j = await res.json().catch(() => null);
      if (!privateAccessIsCurrent(context)) return;
      if (j && typeof j === "object" && !Array.isArray(j)) {
        admData[key] = j; delete admErrors[key];
        if (key === "recovery") { adminRecovery = j; adminRecoveryStale = false; }
      } else {
        admErrors[key] = "Unerwartete Antwort";
        if (key === "recovery" && adminRecovery) adminRecoveryStale = true;
      }
    }
  } catch (_) {
    if (!privateAccessIsCurrent(context)) return;
    admErrors[key] = "Zeitüberschreitung oder Netzwerkfehler";
    if (key === "recovery" && adminRecovery) adminRecoveryStale = true;
  } finally {
    if (privateAccessIsCurrent(context)) admLoading[key] = false;
  }
}

async function ensureAdminSection(section, { force = false } = {}) {
  if (userRole() !== "admin") return;
  const keys = ADM_SECTION_ENDPOINTS[section] || [];
  const pending = keys.filter((k) => (force || admData[k] === undefined) && !admLoading[k]);
  if (pending.length) {
    render(); // Skeleton/Zwischenstand sofort anzeigen
    await Promise.all(pending.map((k) => admFetchEndpoint(k, { force })));
  }
  // Daten & Profile: Tages-Inputs je Mandat (kleine Zusatzabfragen, fehlertolerant).
  if (section === "daten") await admLoadDailyInputs(force);
  admLoadedAt[section] = Date.now();
  render();
}

async function admLoadDailyInputs(force = false) {
  if (!force && admData.dailyInputs !== undefined) return;
  const mandates = (admData.overview && Array.isArray(admData.overview.mandates)) ? admData.overview.mandates.slice(0, 10) : [];
  if (!mandates.length) { admData.dailyInputs = {}; return; }
  const out = {};
  await Promise.all(mandates.map(async (m) => {
    try {
      const res = await fetchWithTimeout(`/api/daily-inputs?politicianId=${encodeURIComponent(m.id)}`, {}, 12000);
      const j = res.ok ? await res.json().catch(() => null) : null;
      out[m.id] = j && typeof j === "object" ? { max: j.max, heute: Array.isArray(j.inputs) ? j.inputs.length : null } : null;
    } catch (_) { out[m.id] = null; }
  }));
  admData.dailyInputs = out;
}

// Nach schreibenden Aktionen: betroffene Caches verwerfen, aktuellen Bereich neu laden.
async function admAfterMutation(keys = ["overview", "customers", "feedback", "audit"]) {
  keys.forEach((k) => { delete admData[k]; delete admErrors[k]; });
  await ensureAdminSection(admSection);
}

// --- Formatierung (zentral; eiserne Regel: fehlt ein Wert -> "—") -----------
const ADM_DASH = "—";

function admIsNum(v) { return typeof v === "number" && Number.isFinite(v); }
function admNum(v) { return admIsNum(v) ? v.toLocaleString("de-DE") : ADM_DASH; }
// KI-Kosten: USD-Schaetzwert. NIE als EUR ausgeben, NIE stillschweigend umrechnen.
function admUsd(v) { return admIsNum(v) ? (v === 0 ? "0 USD" : `${fmtCost(v).replace(".", ",")} USD`) : ADM_DASH; }
function admEur(v) {
  const n = Number(v);
  return v != null && Number.isFinite(n) ? `${n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : ADM_DASH;
}
function admCentEur(cent) {
  const n = Number(cent);
  return cent != null && Number.isFinite(n) ? admEur(n / 100) : ADM_DASH;
}
function admPct(part, total) {
  if (!admIsNum(part) || !admIsNum(total) || total <= 0) return ADM_DASH;
  return `${Math.round((part / total) * 100)} %`;
}
function admBerlin(iso, opts) {
  if (!iso) return ADM_DASH;
  try {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return ADM_DASH;
    return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", ...opts }).format(d);
  } catch (_) { return ADM_DASH; }
}
function admDateTime(iso) { return admBerlin(iso, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
function admDay(iso) { return admBerlin(iso, { day: "2-digit", month: "2-digit", year: "numeric" }); }
function admRel(iso) { const r = adminRelAge(iso); return r == null ? ADM_DASH : r; }
function admDur(ms) {
  const n = Number(ms);
  if (ms == null || !Number.isFinite(n) || n < 0) return ADM_DASH;
  const s = Math.round(n / 1000);
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

// --- Statuslogik (zentral; nie nur Farbe — immer Text dazu) ------------------
const ADM_TONES = { ok: "gesund", warn: "eingeschränkt", bad: "kritisch", unknown: "unbekannt", paused: "pausiert" };
function admChip(tone, label) {
  const t = ADM_TONES[tone] ? tone : "unknown";
  return `<span class="adm-chip adm-chip--${t}"><span class="adm-chip-dot" aria-hidden="true"></span>${escapeHtml(label || ADM_TONES[t])}</span>`;
}
const ADM_SOURCE_STATUS = {
  healthy: ["gesund", "ok"], degraded: ["beeinträchtigt", "warn"], broken: ["defekt", "bad"],
  needs_review: ["prüfen", "warn"], paused: ["pausiert", "paused"], archived: ["archiviert", "unknown"]
};
function admSourceChip(status) {
  const meta = ADM_SOURCE_STATUS[status];
  return meta ? admChip(meta[1], meta[0]) : admChip("unknown", status || ADM_DASH);
}

// Punkt 16 — Zustandsklassen der automatischen Stoerungserkennung. Jede Klasse
// traegt eine verstaendliche Bezeichnung; Farbe ist nie die einzige Information.
const ADM_STOERUNG_KLASSEN = {
  ok: ["erfolgreich", "ok"],
  erholt: ["wieder erreichbar", "ok"],
  leer: ["liefert keine Inhalte", "warn"],
  veraltet: ["seit Langem ohne Inhalte", "warn"],
  langsam: ["zu langsam / Zeitüberschreitung", "warn"],
  instabil: ["wiederholt instabil", "warn"],
  gedrosselt: ["zentral gedrosselt", "warn"],
  blockiert: ["vom Anbieter begrenzt", "bad"],
  parserfehler: ["Inhalt nicht lesbar", "bad"],
  abruffehler: ["Abruf schlägt fehl", "bad"],
  nie_erfolgreich: ["noch nie erfolgreich", "bad"],
  inaktiv: ["bewusst deaktiviert", "paused"],
  manuell: ["bewusst manuell", "paused"],
  unbekannt: ["unbekannt", "unknown"]
};
function admStoerungChip(klasse) {
  const meta = ADM_STOERUNG_KLASSEN[klasse];
  return meta ? admChip(meta[1], meta[0]) : admChip("unknown", klasse || ADM_DASH);
}
const ADM_STUFEN = {
  keine: ["kein Handeln erforderlich", "ok"],
  beobachten: ["beobachten", "warn"],
  zeitnah_pruefen: ["zeitnah prüfen", "warn"],
  akut: ["akut handeln", "bad"]
};
function admStufeChip(stufe) {
  const meta = ADM_STUFEN[stufe];
  return meta ? admChip(meta[1], meta[0]) : admChip("unknown", stufe || ADM_DASH);
}

// Punkt 18: der EINE Zustand je Quellenpaket. „unbekannt" ist bewusst KEIN
// gruener Ton — eine Inventur, die Unbekanntes gruen faerbt, ist gefaehrlicher
// als gar keine.
const ADM_PAKET_ZUSTAND = {
  gesund: ["gesund", "ok"],
  eingeschraenkt: ["eingeschränkt", "warn"],
  ausgefallen: ["ausgefallen", "bad"],
  inaktiv: ["inaktiv", "paused"],
  unbekannt: ["unbekannt", "unknown"]
};
function admPaketZustandChip(zustand) {
  const meta = ADM_PAKET_ZUSTAND[zustand];
  return meta ? admChip(meta[1], meta[0]) : admChip("unknown", zustand || ADM_DASH);
}
// Kennzeichen, die ein Paket nicht verschwinden lassen duerfen (Auftrag Punkt 18 §4).
function admPaketFlagTexte(flags) {
  if (!flags) return [];
  const out = [];
  if (flags.ohneAbrufwege) out.push("ohne Abrufwege");
  if (flags.ohneEingeplanteWege) out.push("kein Weg eingeplant");
  if (flags.ohneTelemetrie) out.push("ohne verwertbare Telemetrie");
  if (flags.ohneLieferungJemals) out.push("nie geliefert");
  else if (flags.ohneLieferungImFenster) out.push("keine Lieferung im Zeitraum");
  if (flags.ertragNullImFenster && !flags.ohneLieferungImFenster) out.push("0 neue Dokumente");
  if (flags.angefordertUnversorgt) out.push("angefordert, aber unversorgt");
  if (flags.defekteWege) out.push("defekte Wege");
  return out;
}

// Auswirkung in EINEM verstaendlichen Satz — politische Versorgung zuerst,
// technische Details bleiben in der Detailzeile.
function admWirkungText(w) {
  if (!w) return "Auswirkung nicht bestimmbar.";
  const pakete = Array.isArray(w.pakete) ? w.pakete : [];
  const namen = pakete.map((p) => p.key).join(", ");
  switch (w.art) {
    case "kein_paket": return "Betrifft kein aktives Quellenpaket.";
    case "keine": return "Keine Auswirkung auf die Versorgung.";
    case "paket_ohne_funktionierenden_weg":
      return `Kein funktionierender Abrufweg mehr für ${namen || "das betroffene Paket"} — Versorgung dieses Pakets aktuell ungedeckt.`;
    case "einzelne_quelle_gestoert_alternativen_vorhanden":
      return `Einzelne Quelle gestört, ${namen ? `Paket ${namen}` : "das Paket"} wird weiterhin von anderen Wegen versorgt.`;
    case "paket_teilweise_geschwaecht":
      return `${namen ? `Paket ${namen}` : "Das Paket"} ist geschwächt — kein Ersatzweg für diese Quelle.`;
    default:
      return "Auswirkung aktuell nicht zuverlässig bestimmbar.";
  }
}
function admMandatText(w) {
  const m = w && w.mandate;
  if (!m) return ADM_DASH;
  if (!m.bestimmbar) return m.strukturhinweis ? `nicht bestimmbar · ${m.strukturhinweis}` : "nicht bestimmbar";
  const n = Array.isArray(m.betroffene) ? m.betroffene.length : 0;
  if (!n) return "keine Mandate betroffen";
  return `${n} ${n === 1 ? "Mandat" : "Mandate"} potenziell betroffen${m.strukturhinweis ? ` · ${m.strukturhinweis}` : ""}`;
}

// --- Bausteine ---------------------------------------------------------------
function admTile(label, value, hint) {
  const val = value == null || value === "" ? ADM_DASH : String(value);
  return `<div class="adm-tile"><span class="adm-tile-label">${escapeHtml(label)}</span><span class="adm-tile-value${val === ADM_DASH ? " adm-tile-value--empty" : ""}">${val}</span>${hint ? `<span class="adm-tile-hint">${escapeHtml(hint)}</span>` : ""}</div>`;
}
function admTiles(inner) { return `<div class="adm-tiles">${inner}</div>`; }
function admCard(title, sub, inner, opts = {}) {
  return `<section class="adm-card"${opts.id ? ` id="${escapeAttribute(opts.id)}"` : ""}>
    ${title ? `<div class="adm-card-head"><div><h2 class="adm-card-title">${escapeHtml(title)}</h2>${sub ? `<p class="adm-card-sub">${escapeHtml(sub)}</p>` : ""}</div>${opts.headExtra || ""}</div>` : ""}
    ${inner}
  </section>`;
}
function admNote(text) { return `<p class="adm-note">${escapeHtml(text)}</p>`; }
function admEmpty(text) { return `<p class="adm-empty">${escapeHtml(text || "Keine Daten vorhanden.")}</p>`; }

// Fehlerzustand je Endpoint: ruhige Notiz mit Retry statt geratener Werte.
function admEndpointNote(key, was) {
  if (!admErrors[key]) return "";
  return `<p class="adm-note adm-note--warn">${escapeHtml(was || "Dieser Teil konnte nicht geladen werden")} (${escapeHtml(admErrors[key])}). <button type="button" class="adm-inline-btn" data-adm-retry="${escapeAttribute(key)}">Erneut laden</button></p>`;
}

function admSectionMeta(section) {
  const at = admLoadedAt[section];
  const busy = (ADM_SECTION_ENDPOINTS[section] || []).some((k) => admLoading[k]);
  const stand = busy
    ? "Aktualisiert …"
    : at ? `Stand ${new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date(at))} Uhr` : "";
  return `<div class="adm-meta"><span class="adm-meta-stand">${escapeHtml(stand)}</span><button type="button" class="adm-inline-btn" data-adm-refresh${busy ? " disabled" : ""}>Aktualisieren</button></div>`;
}

// Zustandskopf eines Bereichs: Zuerst Zustand + Handlungsbedarf, dann Details.
// Die gruene "Alles ruhig"-Zeile erscheint AUSSCHLIESSLICH bei tatsaechlich
// gesundem Zustand (tone==="ok"). Bei unbekanntem Zustand (Daten nicht ladbar/
// verfuegbar) steht ein neutraler Hinweis — nie eine gruene Entwarnung.
function admStateHead(state, extraHtml) {
  const items = Array.isArray(state.actions) ? state.actions : [];
  let list;
  if (items.length) {
    list = `<ul class="adm-actions-list">${items.map((a) => `<li class="adm-action-item adm-action-item--${escapeAttribute(a.tone || "warn")}">${a.goto ? `<button type="button" class="adm-action-link" data-adm-goto="${escapeAttribute(a.goto)}">${escapeHtml(a.text)} <span aria-hidden="true">›</span></button>` : escapeHtml(a.text)}</li>`).join("")}</ul>`;
  } else if (state.tone === "ok") {
    list = `<p class="adm-allquiet">Alles ruhig. Kein Eingreifen nötig.</p>`;
  } else {
    list = `<p class="adm-unknown-note">Der Zustand kann aktuell nicht zuverlässig bewertet werden.</p>`;
  }
  return `<section class="adm-card adm-statehead">
    <div class="adm-statehead-top">
      ${admChip(state.tone, state.label)}
      <span class="adm-statehead-text">${escapeHtml(state.text || "")}</span>
    </div>
    ${list}
    ${extraHtml || ""}
  </section>`;
}

// Tabellen: thead + tbody; jede Zelle braucht data-label (mobile Karten-Muster).
function admTableShell(id, headCells, bodyRows, opts = {}) {
  const sort = admSort[id] || null;
  const head = headCells.map((c) => {
    if (typeof c === "string") return `<th>${escapeHtml(c)}</th>`;
    if (!c.sortKey) return `<th>${escapeHtml(c.label)}</th>`;
    const active = sort && sort.key === c.sortKey;
    return `<th class="adm-th-sort${active ? " is-sorted" : ""}" data-adm-sort="${escapeAttribute(id)}:${escapeAttribute(c.sortKey)}" role="button" tabindex="0" title="Sortieren">${escapeHtml(c.label)} <span class="adm-sort-ind" aria-hidden="true">${active ? (sort.dir > 0 ? "↑" : "↓") : "↕"}</span></th>`;
  }).join("");
  const search = opts.searchable
    ? `<input type="search" class="adm-search" data-adm-search="${escapeAttribute(id)}" value="${escapeAttribute(admSearchTerms[id] || "")}" placeholder="${escapeAttribute(opts.searchPlaceholder || "Suchen …")}" aria-label="Tabelle durchsuchen" />`
    : "";
  return `${search}<div class="admin-table-wrap"><table class="admin-table adm-table">
    <thead><tr>${head}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table></div>`;
}

function admSortRows(id, rows, getters, defaultKey, defaultDir = -1) {
  const sort = admSort[id] || (defaultKey ? { key: defaultKey, dir: defaultDir } : null);
  if (!sort || !getters[sort.key]) return rows;
  const get = getters[sort.key];
  return rows.slice().sort((a, b) => {
    const va = get(a); const vb = get(b);
    const na = typeof va === "number" && Number.isFinite(va);
    const nb = typeof vb === "number" && Number.isFinite(vb);
    if (na && nb) return (va - vb) * sort.dir;
    if (na) return -1 * sort.dir;
    if (nb) return 1 * sort.dir;
    return String(va || "").localeCompare(String(vb || ""), "de") * sort.dir;
  });
}

function admFilterRows(id, rows, textOf) {
  const term = String(admSearchTerms[id] || "").trim().toLowerCase();
  if (!term) return rows;
  return rows.filter((r) => textOf(r).toLowerCase().includes(term));
}

// --- Bereich: Übersicht -------------------------------------------------------
// Gesamtzustand + Handlungsbedarf aus den geladenen Endpoints ableiten. Nur echte
// Signale — kann ein Wert nicht ermittelt werden, entsteht daraus KEIN gruener Punkt.
function admUebersichtState() {
  const daily = admData.daily || null;
  const budget = admData.budget || null;
  const rep = admData.crawlReport || null;
  const rec = admData.recovery || null;
  const fb = admData.feedback || null;
  const actions = [];
  let worst = "ok";
  const raise = (tone) => { if (tone === "bad") worst = "bad"; else if (tone === "warn" && worst !== "bad") worst = "warn"; };

  const crawlAt = (daily && daily.crawl && daily.crawl.latestCrawlAt) || (rep && rep.lastCrawlAt) || null;
  if (!crawlAt) { actions.push({ tone: "warn", text: "Kein Crawl-Lauf protokolliert", goto: "pipeline" }); raise("warn"); }
  else if (Date.now() - new Date(crawlAt).getTime() > 24 * 3600 * 1000) {
    actions.push({ tone: "bad", text: `Letzter Crawl liegt über 24 Stunden zurück (${admDateTime(crawlAt)})`, goto: "pipeline" }); raise("bad");
  }
  const failedSources = rep && admIsNum(rep.failedSources) ? rep.failedSources : null;
  if (failedSources > 0) { actions.push({ tone: "warn", text: `${admNum(failedSources)} Quellen im letzten Lauf fehlgeschlagen`, goto: "quellen" }); raise("warn"); }
  if (budget && admIsNum(budget.remaining) && budget.remaining <= 0) {
    actions.push({ tone: "bad", text: "KI-Tageslimit erreicht — weitere Aufrufe werden übersprungen", goto: "kosten" }); raise("bad");
  }
  if (budget && admIsNum(budget.errors) && budget.errors > 0) {
    actions.push({ tone: "warn", text: `${admNum(budget.errors)} KI-Fehler heute`, goto: "kosten" }); raise("warn");
  }
  const ko = rec && rec.knowledgeObjects;
  if (ko && admIsNum(ko.failed) && ko.failed > 0) {
    actions.push({ tone: "bad", text: `${admNum(ko.failed)} Wissensobjekte fehlgeschlagen (failed)`, goto: "system" }); raise("bad");
  }
  const lock = rec && rec.understandingLock;
  if (lock && lock.verdaechtig) { actions.push({ tone: "warn", text: "Understanding-Lock wirkt veraltet (hängt)", goto: "system" }); raise("warn"); }
  if (fb && admIsNum(fb.offen) && fb.offen > 0) {
    actions.push({ tone: "warn", text: `${admNum(fb.offen)} offene Rückmeldungen aus der App`, goto: "uebersicht" });
  }
  const anyLoaded = Boolean(daily || budget || rep || rec);
  if (!anyLoaded) return { tone: "unknown", label: "unbekannt", text: "Zustand kann nicht beurteilt werden — Daten wurden nicht geladen.", actions: [] };
  const label = worst === "ok" ? "System läuft" : worst === "warn" ? "eingeschränkt" : "Eingriff nötig";
  const text = worst === "ok"
    ? `Letzter Crawl ${admRel(crawlAt)} · KI heute ${budget ? admNum(budget.calls) : ADM_DASH} Aufrufe`
    : "Die markierten Punkte unten zeigen, wo gehandelt werden sollte.";
  return { tone: worst, label, text, actions };
}

function renderAdmUebersicht() {
  const daily = admData.daily || {};
  const crawl = daily.crawl || {};
  const ai = daily.ai || {};
  const v3 = daily.v3 || {};
  const budget = admData.budget || null;
  const rep = admData.crawlReport || null;
  const rec = admData.recovery || null;
  const fb = admData.feedback || null;
  const audit = (admData.audit && Array.isArray(admData.audit.auditEvents)) ? admData.audit.auditEvents : [];
  const v3Active = v3 && !v3.note && !v3.error;

  const crawlTiles = admTiles([
    admTile("Crawl-Läufe heute", admNum(crawl.runs), "Geplant: 2× täglich (04:00, 20:00 UTC)"),
    admTile("Quellen geprüft", admNum(crawl.checkedSources)),
    admTile("Quellen erfolgreich", admNum(crawl.successfulSources)),
    admTile("Quellen fehlgeschlagen", admNum(crawl.failedSources)),
    admTile("Gespeicherte Artikel", admNum(crawl.savedArticles), "Nach Dublettenprüfung"),
    admTile("Letzter Crawl", crawl.latestCrawlAt ? `${admDateTime(crawl.latestCrawlAt)}` : ADM_DASH, crawl.latestCrawlAt ? admRel(crawl.latestCrawlAt) : undefined)
  ].join(""));

  const aiTiles = admTiles([
    admTile("KI-Aufrufe heute", budget ? admNum(budget.calls) : admNum(ai.totalCalls), budget ? "Budget-Fenster (UTC-Kalendertag)" : undefined),
    admTile("KI-Fehler", budget ? admNum(budget.errors) : admNum(ai.failedCalls)),
    admTile("Übersprungen", budget ? admNum(budget.skips) : ADM_DASH, "Bewusst ausgelassene Aufrufe"),
    admTile("Verbleibend", budget ? admNum(budget.remaining) : ADM_DASH, budget && admIsNum(budget.limit) ? `Limit ${admNum(budget.limit)}` : "Kein Limit gesetzt"),
    admTile("Kosten heute", budget ? admUsd(budget.estimatedCostUsd) : admUsd(ai.totalCostUsd), "Schätzwert in USD")
  ].join(""));

  const koTiles = admTiles([
    admTile("Neue Rohdokumente", v3Active ? admNum(v3.newRawDocuments) : ADM_DASH, v3Active ? "Heute" : (v3.note || v3.error || undefined)),
    admTile("Neue Wissensobjekte", v3Active ? admNum(v3.newKnowledgeObjects) : ADM_DASH, v3Active ? "Heute" : undefined),
    admTile("Understanding offen", rec && rec.knowledgeObjects ? admNum(rec.knowledgeObjects.pending) : ADM_DASH, "Warten auf KI-Analyse"),
    admTile("Understanding failed", rec && rec.knowledgeObjects ? admNum(rec.knowledgeObjects.failed) : ADM_DASH, "Geparkt, kein Auto-Retry")
  ].join(""));

  const auditRows = audit.slice(0, 8).map((e) => `
    <tr>
      <td data-label="Zeit">${escapeHtml(admDateTime(e.createdAt))}</td>
      <td data-label="Ereignis">${escapeHtml(e.action || ADM_DASH)}</td>
      <td data-label="Akteur">${escapeHtml(e.actorEmail || ADM_DASH)}</td>
      <td data-label="Mandat">${escapeHtml(e.politicianId || ADM_DASH)}</td>
    </tr>`).join("");

  return `
    ${admStateHead(admUebersichtState())}
    ${admEndpointNote("daily", "Tagesstatistik konnte nicht geladen werden")}
    ${admEndpointNote("budget", "Tagesbudget konnte nicht geladen werden")}
    ${admEndpointNote("crawlReport", "Crawl-Report konnte nicht geladen werden")}
    ${admEndpointNote("recovery", "Pipeline-Status konnte nicht geladen werden")}
    ${admCard("Crawl heute", "Aus GET /api/admin/stats/daily", crawlTiles)}
    ${admCard("KI heute", "Budget-Fenster: UTC-Kalendertag · Kosten sind Schätzwerte in USD", aiTiles)}
    ${admCard("Wissensaufbau", v3Active ? "Neue Dokumente und verstandene Vorgänge" : "V3-Store nicht aktiv — Werte nicht verfügbar", koTiles)}
    ${admCard("Offenes Feedback", fb ? `${admNum(fb.offen)} offen · ${admNum(Array.isArray(fb.feedback) ? fb.feedback.length : null)} gesamt` : "Nicht geladen",
      `${admEndpointNote("feedback", "Feedback konnte nicht geladen werden")}${fb && Array.isArray(fb.feedback) && fb.feedback.length ? renderAdminFeedbackSection(fb.feedback.slice(0, 30)) : admEmpty("Noch kein Feedback eingegangen.")}`)}
    ${admCard("Letzte Systemereignisse", "Audit-Log (neueste zuerst)",
      `${admEndpointNote("audit", "Audit-Log konnte nicht geladen werden")}${auditRows ? admTableShell("ov-audit", ["Zeit", "Ereignis", "Akteur", "Mandat"], auditRows) : admEmpty("Noch keine Ereignisse protokolliert.")}`)}
  `;
}

// --- Bereich: Pipeline --------------------------------------------------------
function admPipelineState() {
  const rep = admData.crawlReport || null;
  const rec = admData.recovery || null;
  const actions = [];
  let worst = "ok";
  const raise = (tone) => { if (tone === "bad") worst = "bad"; else if (tone === "warn" && worst !== "bad") worst = "warn"; };
  if (!rep || rep.noData) { actions.push({ tone: "warn", text: "Noch kein Crawl-Lauf protokolliert" }); raise("warn"); }
  if (rep && admIsNum(rep.errorCount) && rep.errorCount > 0) { actions.push({ tone: "warn", text: `${admNum(rep.errorCount)} Quellenfehler im letzten Lauf`, goto: "quellen" }); raise("warn"); }
  const ko = rec && rec.knowledgeObjects;
  if (ko && admIsNum(ko.failed) && ko.failed > 0) { actions.push({ tone: "bad", text: `${admNum(ko.failed)} Wissensobjekte failed — Recovery prüfen`, goto: "system" }); raise("bad"); }
  if (ko && admIsNum(ko.pending) && ko.pending > 0) { actions.push({ tone: "warn", text: `${admNum(ko.pending)} Vorgänge warten auf Understanding (Rückstau)`, goto: "system" }); raise("warn"); }
  const lock = rec && rec.understandingLock;
  if (lock && (lock.aktiv || lock.verdaechtig)) { actions.push({ tone: lock.verdaechtig ? "warn" : "ok", text: lock.verdaechtig ? "Understanding-Lock wirkt veraltet" : "Understanding-Lauf aktiv (Lock gesetzt)", goto: "system" }); if (lock.verdaechtig) raise("warn"); }
  if (!rep && !rec) return { tone: "unknown", label: "unbekannt", text: "Pipeline-Zustand nicht ermittelbar.", actions: [] };
  return {
    tone: worst,
    label: worst === "ok" ? "Pipeline läuft" : worst === "warn" ? "eingeschränkt" : "Eingriff nötig",
    text: rep && rep.lastCrawlAt ? `Letzter Lauf ${admDateTime(rep.lastCrawlAt)} (${admRel(rep.lastCrawlAt)})` : "",
    actions
  };
}

// Datenfluss-Leiste: Quelle -> Abruf -> Rohdokument -> Dublettenprüfung ->
// Wissensobjekt -> Matching -> Entscheidung -> Briefing. Zahlen NUR wo belastbar.
function renderAdmFunnel() {
  const rep = admData.crawlReport || {};
  const rec = admData.recovery || {};
  const pr = admData.processRuns || {};
  const briefingRun = pr.latestByProcess && pr.latestByProcess.briefing;
  // Wissensobjekte/Vorgänge entstehen NICHT im Crawl, sondern im separaten
  // Understanding-Schritt (eigener Cron). Sind neue Rohdokumente da, aber diese
  // Stufe 0, liegt es am Understanding-Rückstau — kein Datenverlust. Das erklären
  // wir direkt an der Stufe, damit "891 → 0" nicht als Totalausfall missverstanden wird.
  const koPending = rec.knowledgeObjects && admIsNum(Number(rec.knowledgeObjects.pending)) ? Number(rec.knowledgeObjects.pending) : null;
  const koFailed = rec.knowledgeObjects && admIsNum(Number(rec.knowledgeObjects.failed)) ? Number(rec.knowledgeObjects.failed) : null;
  const understandingHint = rep.v3Note
    ? String(rep.v3Note)
    : (koPending > 0
        ? `separater Understanding-Schritt · ${admNum(koPending)} im Rückstau${koFailed > 0 ? ` · ${admNum(koFailed)} failed` : ""}`
        : "aus dem Understanding-Schritt (eigener Cron)");
  const steps = [
    { label: "Quellen geprüft", value: admNum(rep.checkedSources), hint: "Quelle → Abruf" },
    { label: "Abruf erfolgreich", value: admNum(rep.successfulSources), hint: rep.failedSources > 0 ? `${admNum(rep.failedSources)} fehlgeschlagen` : "" },
    { label: "Fundstücke gescannt", value: admNum(rep.scannedArticles), hint: "vor Dublettenprüfung" },
    { label: "Rohdokumente gespeichert", value: admNum(rep.deduplicatedArticles), hint: "Dubletten entfernt" },
    { label: "Wissensobjekte (KI)", value: admNum(rep.newKnowledgeObjects), hint: understandingHint },
    { label: "Neue Vorgänge", value: admNum(rep.newVorgaenge), hint: "aus dem Understanding-Schritt" },
    { label: "Matching / Entscheidung", value: ADM_DASH, hint: "Schattenbetrieb — keine Live-Zahl je Lauf" },
    { label: "Briefing", value: briefingRun ? admDur(briefingRun.durationMs) : ADM_DASH, hint: briefingRun ? `zuletzt ${admDateTime(briefingRun.startedAt)}` : "kein Lauf protokolliert" }
  ];
  return `<div class="adm-flow">${steps.map((s, i) => `
    <div class="adm-flow-step">
      <span class="adm-flow-label">${escapeHtml(s.label)}</span>
      <span class="adm-flow-value${s.value === ADM_DASH ? " adm-tile-value--empty" : ""}">${escapeHtml(String(s.value))}</span>
      ${s.hint ? `<span class="adm-flow-hint">${escapeHtml(s.hint)}</span>` : ""}
    </div>${i < steps.length - 1 ? '<span class="adm-flow-arrow" aria-hidden="true">→</span>' : ""}`).join("")}</div>
  <p class="adm-note">Der Betreiber sieht hier, an welcher Stufe Daten verloren gehen: große Sprünge zwischen zwei Stufen sind der Ansatzpunkt. <strong>Wissensobjekte und Vorgänge entstehen im separaten Understanding-Schritt (Cron)</strong> — sind Rohdokumente angekommen, diese Stufen aber 0, liegt es am Understanding-Rückstau (kein Datenverlust; siehe Zustandskopf).</p>`;
}

function renderAdmPipeline() {
  const crawl = admData.crawl || {};
  const rep = admData.crawlReport || null;
  const rec = admData.recovery || null;
  const pr = admData.processRuns || null;
  const byDay = Array.isArray(crawl.crawlByDay) ? crawl.crawlByDay.slice(0, 14) : [];

  const tiles30 = admTiles([
    admTile("Crawl-Läufe", admNum(crawl.totalCrawlRuns), `${admNum(crawl.periodDays)} Tage`),
    admTile("Quellen geprüft", admNum(crawl.totalCheckedSources)),
    admTile("Erfolgreich", admNum(crawl.totalSuccessfulSources)),
    admTile("Fehlgeschlagen", admNum(crawl.totalFailedSources)),
    admTile("Artikel gespeichert", admNum(crawl.totalSavedArticles)),
    admTile("Dubletten entfernt", admIsNum(crawl.totalNewCandidateItems) && admIsNum(crawl.totalSavedArticles) ? admNum(crawl.totalNewCandidateItems - crawl.totalSavedArticles) : ADM_DASH, "Fundstücke minus gespeichert"),
    admTile("Rohdokumente (Zeitraum)", admNum(crawl.recentRawItemCount)),
    admTile("Rohdokumente gesamt", admNum(crawl.totalRawItemCount))
  ].join(""));

  const dayRows = byDay.map((d) => `
    <tr>
      <td data-label="Tag">${escapeHtml(d.day || ADM_DASH)}</td>
      <td data-label="Läufe">${admNum(d.runs)}</td>
      <td data-label="Geprüft">${admNum(d.checkedSources)}</td>
      <td data-label="Erfolgreich">${admNum(d.successfulSources)}</td>
      <td data-label="Fehlgeschlagen">${d.failedSources > 0 ? `<span class="adm-val-bad">${admNum(d.failedSources)}</span>` : admNum(d.failedSources)}</td>
      <td data-label="Gespeichert">${admNum(d.savedItems)}</td>
    </tr>`).join("");

  const ko = rec && rec.knowledgeObjects;
  const understandingTiles = admTiles([
    admTile("Pending", ko ? admNum(ko.pending) : ADM_DASH, "Warten auf Verarbeitung"),
    admTile("Failed", ko ? admNum(ko.failed) : ADM_DASH, "Geparkt — Recovery nötig"),
    admTile("Complete", ko ? admNum(ko.complete) : ADM_DASH),
    admTile("Letzter Understanding-Lauf", rec && rec.letzterUnderstandingLauf ? admDateTime(rec.letzterUnderstandingLauf) : ADM_DASH)
  ].join(""));

  const latest = (pr && pr.latestByProcess) || {};
  const procLabel = { understanding: "Understanding-Batch", briefing: "Briefing-Aufbau", lage: "Lage-Fold" };
  const runtimeTiles = admTiles(["understanding", "briefing", "lage"].map((p) => {
    const run = latest[p];
    return admTile(procLabel[p], run ? admDur(run.durationMs) : ADM_DASH, run ? `${run.status || ADM_DASH} · ${admDateTime(run.startedAt)}` : "kein Lauf protokolliert");
  }).join(""));

  const runRows = (pr && Array.isArray(pr.processRuns) ? pr.processRuns.slice(0, 20) : []).map((r) => `
    <tr>
      <td data-label="Prozess">${escapeHtml(procLabel[r.process] || r.process || ADM_DASH)}</td>
      <td data-label="Gestartet">${escapeHtml(admDateTime(r.startedAt))}</td>
      <td data-label="Dauer">${escapeHtml(admDur(r.durationMs))}</td>
      <td data-label="Verarbeitet">${admNum(r.processed)}</td>
      <td data-label="Ergebnis">${r.status === "ok" ? admChip("ok", "ok") : admChip("warn", r.status || ADM_DASH)}</td>
    </tr>`).join("");

  const zeitplan = pr && Array.isArray(pr.zeitplan) && pr.zeitplan.length
    ? `<div class="adm-cron-list">${pr.zeitplan.map((c) => `<div class="adm-cron-row"><span class="adm-cron-path">${escapeHtml(c.path)}</span><span class="adm-cron-schedule">${escapeHtml(c.schedule)} UTC</span></div>`).join("")}</div><p class="adm-note">Konfigurierter Ausgabezeitplan in UTC.</p>`
    : admEmpty("Zeitplan nicht lesbar — keine erfundenen Zeiten.");

  return `
    ${admStateHead(admPipelineState())}
    ${admEndpointNote("crawl", "Crawl-Statistik konnte nicht geladen werden")}
    ${admEndpointNote("crawlReport", "Crawl-Report konnte nicht geladen werden")}
    ${admEndpointNote("recovery", "Understanding-Status konnte nicht geladen werden")}
    ${admEndpointNote("processRuns", "Prozesslaufzeiten konnten nicht geladen werden")}
    ${admCard("Datenfluss des letzten Laufs", rep && rep.lastCrawlAt ? `Lauf vom ${admDateTime(rep.lastCrawlAt)} · Modus ${rep.mode || ADM_DASH}` : "Noch kein Lauf protokolliert", renderAdmFunnel())}
    ${admCard("Letzte 30 Tage", "Aus GET /api/admin/stats/crawl", tiles30)}
    ${admCard("Pro Tag", "Crawl-Läufe der letzten Tage", dayRows ? admTableShell("pl-days", ["Tag", "Läufe", "Geprüft", "Erfolgreich", "Fehlgeschlagen", "Gespeichert"], dayRows) : admEmpty())}
    ${admCard("Understanding", "Rückstau und fehlgeschlagene Wissensobjekte — Aktionen unter System & Sicherheit", `${understandingTiles}<p class="adm-note"><button type="button" class="adm-inline-btn" data-adm-goto="system">Zu den Recovery-Aktionen ›</button></p>`)}
    ${admCard("Prozesslaufzeiten", "Nur technische Dauer/Status — keine Inhalte", `${runtimeTiles}${runRows ? admTableShell("pl-runs", ["Prozess", "Gestartet", "Dauer", "Verarbeitet", "Ergebnis"], runRows) : admEmpty("Noch keine Prozessläufe protokolliert.")}`)}
    ${admCard("Zeitplan", "Geplante automatische Läufe", zeitplan)}
    ${admCard("Crawl-Trichter (Detail)", "Bestehender Trichter des letzten Laufs", rep ? renderAdminCrawlStats(rep) : admEmpty())}
    ${admCard("Datenstatus (Detail)", "Teurer interner Bericht — nur auf Klick",
      admData.dataStatus
        ? renderAdminDataStatus(admData.dataStatus, "global")
        : `${admEndpointNote("dataStatus", "Datenstatus konnte nicht geladen werden")}<p class="adm-note">Baut serverseitig den vollständigen Datenmotor-Bericht auf (dauert einige Sekunden).</p><button type="button" class="secondary-button" data-adm-load="dataStatus"${admLoading.dataStatus ? " disabled" : ""}>${admLoading.dataStatus ? "Lädt …" : "Datenstatus laden"}</button>`)}
  `;
}

// --- Bereich: KI-Kosten -------------------------------------------------------
function admKostenState() {
  const budget = admData.budget || null;
  const cpu = admData.costsPerUser || null;
  const actions = [];
  let worst = "ok";
  const raise = (tone) => { if (tone === "bad") worst = "bad"; else if (tone === "warn" && worst !== "bad") worst = "warn"; };
  if (budget && admIsNum(budget.remaining) && budget.remaining <= 0) { actions.push({ tone: "bad", text: "Tageslimit erreicht — KI-Aufrufe werden übersprungen" }); raise("bad"); }
  else if (budget && admIsNum(budget.remaining) && admIsNum(budget.limit) && budget.limit > 0 && budget.remaining / budget.limit < 0.2) {
    actions.push({ tone: "warn", text: `Nur noch ${admNum(budget.remaining)} von ${admNum(budget.limit)} Aufrufen frei` }); raise("warn");
  }
  if (budget && admIsNum(budget.errors) && budget.errors > 0) { actions.push({ tone: "warn", text: `${admNum(budget.errors)} KI-Fehler heute` }); raise("warn"); }
  const tb = cpu && Array.isArray(cpu.tenantBudgets) ? cpu.tenantBudgets : [];
  const over = tb.filter((t) => t.applied && t.allowed === false);
  const warn = tb.filter((t) => t.applied && t.allowed && t.warn);
  if (over.length) { actions.push({ tone: "bad", text: `${over.length} Mandant(en) über Budget: ${over.map((t) => t.name).join(", ")}` }); raise("bad"); }
  if (warn.length) { actions.push({ tone: "warn", text: `${warn.length} Mandant(en) nahe Warnschwelle (80 %)` }); raise("warn"); }
  if (!budget && !cpu) return { tone: "unknown", label: "unbekannt", text: "Kostenzustand nicht ermittelbar.", actions: [] };
  return {
    tone: worst,
    label: worst === "ok" ? "Im Rahmen" : worst === "warn" ? "Warnschwelle" : "Budget-Stopp",
    text: budget ? `Heute ${admUsd(budget.estimatedCostUsd)} · ${admNum(budget.calls)} Aufrufe${admIsNum(budget.limit) ? ` von ${admNum(budget.limit)}` : ""}` : "",
    actions
  };
}

function renderAdmKosten() {
  const budget = admData.budget || null;
  const costs = admData.costs || null;
  const cpu = admData.costsPerUser || null;

  const currencyNote = `<p class="adm-note adm-note--currency">Alle KI-Kosten sind <strong>Schätzwerte in USD</strong> (Preistabelle des Codes). Eine EUR-Umrechnung existiert nicht — Beträge werden bewusst nicht in Euro ausgewiesen. Mandanten-Budgets sind in EUR-Cent gepflegt und werden vom Schutzdeckel konservativ 1:1 gegen USD verglichen.</p>`;

  // --- Kostenwahrheit (Punkt 17) ---------------------------------------------
  // Trennt strikt: bekannte Kosten · unbekannte Kosten · nachweislich 0,00.
  // Zeigt NIE einen Gesamtbetrag, wenn unbekannte Anteile bestehen.
  const kw = budget && budget.kostenwahrheit ? budget.kostenwahrheit : null;
  const kwBlock = !kw ? admEmpty("Kostenwahrheit nicht geladen.") : (() => {
    const g = kw.gesamt || {};
    const zur = kw.jeZurechnung || {};
    const mv = kw.messvollstaendigkeit || "unbekannt";
    const mvChip = mv === "vollstaendig gemessen" ? admChip("ok", "vollständig gemessen")
      : mv === "teilweise gemessen" ? admChip("warn", "teilweise gemessen")
        : mv === "Kosten unbekannt" ? admChip("bad", "Kosten unbekannt") : admChip("unknown", mv);
    const bs = kw.budgetstatus || "";
    const bsChip = bs === "Budget frei" ? admChip("ok", bs)
      : bs === "Budget nahezu erreicht" ? admChip("warn", bs)
        : bs === "Budget erreicht" ? admChip("bad", bs) : admChip("unknown", bs || "Budget unbekannt");
    const preis = kw.preisbasis || {};
    const preisChip = preis.herkunft === "belegt"
      ? admChip("ok", `Preisbasis belegt${preis.stand ? ` (${escapeHtml(preis.stand)})` : ""}`)
      : admChip("warn", "Preisbasis: unbelegter Schätzwert");
    const unbekannteGruende = Object.entries(kw.unbekannteGruende || {});
    return `
      <p class="adm-note"><strong>${escapeHtml(kw.klartext || "")}</strong></p>
      <p class="adm-note">Messung: ${mvChip} · Budget: ${bsChip} · ${preisChip}</p>
      ${admTiles([
        admTile("Bekannte Kosten heute", admUsd(g.kostenUsd), "Nur gemessene Aufrufe"),
        admTile("Aufrufe mit unbekannten Kosten", admNum(g.kostenUnbekannt), g.kostenUnbekannt ? "Betrag NICHT enthalten" : "keine"),
        admTile("Abgewiesen / übersprungen", admNum(g.keinProvideraufruf), "Kein Provideraufruf → nachweislich 0,00"),
        admTile("Input-Tokens", admNum(g.inputTokens)),
        admTile("Output-Tokens", admNum(g.outputTokens)),
        admTile("Global (geteilt)", admUsd((zur.global || {}).kostenUsd), "Nicht einem Mandanten zurechenbar"),
        admTile("Direkt zurechenbar", admUsd((zur.direkt || {}).kostenUsd), "Mandant bekannt"),
        admTile("Noch nicht zurechenbar", admUsd((zur["nicht-zurechenbar"] || {}).kostenUsd), "Mandantenbezug fehlt am Eintrag")
      ].join(""))}
      ${unbekannteGruende.length ? admTableShell("kw-unbekannt", ["Warum die Kosten unbekannt sind", "Aufrufe"],
        unbekannteGruende.sort((a, b) => b[1] - a[1])
          .map(([grund, n]) => `<tr><td data-label="Warum die Kosten unbekannt sind">${escapeHtml(grund)}</td><td data-label="Aufrufe">${admNum(Number(n))}</td></tr>`).join(""))
        : ""}
      <p class="adm-note">${escapeHtml((kw.verteilungsgrundlage && kw.verteilungsgrundlage.hinweis) || "")}</p>
      <p class="adm-note"><strong>Nicht erfasst und nicht gedeckelt:</strong> Hosting und Funktionslaufzeit, Datenbank und Speicher, Crawl-Datenverkehr, Push-Versand. Für diese Anbieter liegen weder Nutzungsmessung noch Preis vor — ihre Kosten sind <em>unbekannt</em>, nicht null.</p>`;
  })();

  const budgetTiles = budget ? admTiles([
    admTile("Aufrufe heute", admNum(budget.calls), `Budget-Tag ${budget.day || ADM_DASH} (UTC)`),
    admTile("Tageslimit", admIsNum(budget.limit) ? admNum(budget.limit) : "Kein Limit", "HELMUT_MAX_LLM_CALLS_PER_DAY"),
    admTile("Verbleibend", admNum(budget.remaining)),
    admTile("Fehler", admNum(budget.errors), "Zählen gegen das Budget"),
    admTile("Übersprungen", admNum(budget.skips), "Bewusst ausgelassen"),
    admTile("Kosten heute", admUsd(budget.estimatedCostUsd)),
    admTile("Understanding-Reserve", admNum(budget.reserveUnderstanding), "Reservierte Aufrufe fürs Verstehen"),
    admTile("Fail-closed", budget.failClosed ? "an" : "aus", budget.failClosed ? "Bei Störung wird gestoppt" : "Bei Störung läuft es weiter"),
    admTile("Monat bis heute", budget.monat ? admUsd(budget.monat.estimatedCostUsd) : ADM_DASH, budget.monat ? `seit ${budget.monat.seit}` : undefined)
  ].join("")) : admEmpty("Tagesbudget nicht geladen.");

  const skipReasons = budget && budget.skipsByReason && Object.keys(budget.skipsByReason).length
    ? admTableShell("ko-skips", ["Grund", "Anzahl"], Object.entries(budget.skipsByReason)
        .sort((a, b) => b[1] - a[1])
        .map(([reason, n]) => `<tr><td data-label="Grund">${escapeHtml(reason)}</td><td data-label="Anzahl">${admNum(Number(n))}</td></tr>`).join(""))
    : admEmpty("Heute wurden keine Aufrufe übersprungen.");

  const periodBtns = [7, 30, 90].map((d) => `<button type="button" class="adm-seg-btn${admCostDays === d ? " is-active" : ""}" data-adm-days="${d}">${d} Tage</button>`).join("");
  const periodTiles = costs ? admTiles([
    admTile("Aufrufe", admNum(costs.totalCalls), `${admNum(costs.periodDays)} Tage rollierend`),
    admTile("Erfolgreich", admNum(costs.successfulCalls)),
    admTile("Fehlgeschlagen", admNum(costs.failedCalls)),
    admTile("Kosten", admUsd(costs.totalCostUsd)),
    admTile("Tokens", admNum(costs.totalTokens))
  ].join("")) : admEmpty("Kostenstatistik nicht geladen.");

  const modelRows = costs && costs.perModel ? Object.entries(costs.perModel)
    .sort((a, b) => (b[1].estimatedCostUsd || 0) - (a[1].estimatedCostUsd || 0))
    .map(([model, m]) => `<tr><td data-label="Modell">${escapeHtml(model)}</td><td data-label="Aufrufe">${admNum(m.calls)}</td><td data-label="Kosten (USD)">${admUsd(m.estimatedCostUsd)}</td><td data-label="Tokens">${admNum(m.totalTokens)}</td></tr>`).join("") : "";

  const catRows = costs && costs.perCategory ? Object.entries(costs.perCategory)
    .sort((a, b) => (b[1].estimatedCostUsd || 0) - (a[1].estimatedCostUsd || 0))
    .map(([cat, c]) => `<tr><td data-label="Kategorie">${escapeHtml(cat)}</td><td data-label="Aufrufe">${admNum(c.calls)}</td><td data-label="Kosten (USD)">${admUsd(c.estimatedCostUsd)}</td></tr>`).join("") : "";

  const dayRows = costs && Array.isArray(costs.byDay) ? costs.byDay.slice(0, 14)
    .map((d) => `<tr><td data-label="Tag">${escapeHtml(d.day || ADM_DASH)}</td><td data-label="Aufrufe">${admNum(d.calls)}</td><td data-label="Kosten (USD)">${admUsd(d.estimatedCostUsd)}</td><td data-label="Tokens">${admNum(d.totalTokens)}</td></tr>`).join("") : "";

  // Laufkosten (Punkt 17). 'gemessen' = der Nutzungseintrag trug die Laufkennung;
  // 'rekonstruiert' = ueber das Zeitfenster des Laufs zugeordnet. Der Unterschied
  // wird angezeigt, damit eine rekonstruierte Zahl nie wie eine gemessene wirkt.
  const runCosts = admData.runCosts || null;
  const runCostRows = runCosts && Array.isArray(runCosts.laeufe) ? runCosts.laeufe.map((l) => {
    const g = (l.kosten && l.kosten.gesamt) || {};
    const zuord = l.zuordnungExakt ? admChip("ok", "gemessen") : admChip("warn", "rekonstruiert");
    const kosten = g.kostenUnbekannt
      ? `${admUsd(g.kostenUsd)} <span class="adm-note">+ ${admNum(g.kostenUnbekannt)} unbekannt</span>`
      : admUsd(g.kostenUsd);
    return `<tr>
      <td data-label="Lauf">${escapeHtml(l.laufkennung || ADM_DASH)}</td>
      <td data-label="Typ">${escapeHtml(l.lauftyp || ADM_DASH)}</td>
      <td data-label="Start">${escapeHtml(l.start ? admDateTime(l.start) : ADM_DASH)}</td>
      <td data-label="Dauer (s)">${admIsNum(l.dauerMs) ? admNum(Math.round(l.dauerMs / 100) / 10) : ADM_DASH}</td>
      <td data-label="Einheiten">${admNum(l.verarbeiteteEinheiten)}</td>
      <td data-label="KI-Aufrufe">${admNum(g.aufrufe)}</td>
      <td data-label="Kosten (USD)">${kosten}</td>
      <td data-label="Zuordnung">${zuord}</td>
    </tr>`;
  }).join("") : "";

  const perUserRows = cpu && Array.isArray(cpu.perUser) ? cpu.perUser
    .map((u) => `<tr><td data-label="Mandant">${escapeHtml(u.name || u.userId || ADM_DASH)}</td><td data-label="Aufrufe">${admNum(u.calls)}</td><td data-label="Kosten (USD)">${admUsd(u.totalCostUsd)}</td></tr>`).join("") : "";

  const tenantRows = cpu && Array.isArray(cpu.tenantBudgets) ? cpu.tenantBudgets.map((t) => {
    const status = !t.applied
      ? admChip("unknown", "kein Budget gesetzt")
      : t.allowed === false ? admChip("bad", "über Budget") : t.warn ? admChip("warn", "Warnschwelle") : admChip("ok", "im Rahmen");
    return `<tr>
      <td data-label="Mandant">${escapeHtml(t.name || t.politicianId)}</td>
      <td data-label="Tagesbudget (€)">${admCentEur(t.dailyBudgetCent)}</td>
      <td data-label="Monatsbudget (€)">${admCentEur(t.monthlyBudgetCent)}</td>
      <td data-label="Heute (USD)">${admUsd(t.heuteUsd)}</td>
      <td data-label="Monat (USD)">${admUsd(t.monatUsd)}</td>
      <td data-label="Status">${status}</td>
    </tr>`;
  }).join("") : "";

  return `
    ${admStateHead(admKostenState())}
    ${currencyNote}
    ${admEndpointNote("budget", "Tagesbudget konnte nicht geladen werden")}
    ${admEndpointNote("costs", "Kostenstatistik konnte nicht geladen werden")}
    ${admEndpointNote("costsPerUser", "Kosten pro Mandant konnten nicht geladen werden")}
    ${admEndpointNote("runCosts", "Laufkosten konnten nicht geladen werden")}
    ${admCard("Was heute sicher bekannt ist", "Bekannte Kosten, unbekannte Anteile und nachweislich kostenlose Aufrufe — strikt getrennt", kwBlock)}
    ${admCard("Kosten je Lauf", "Ein Lauf = ein Crawl-, Lage- oder Briefing-Durchgang", runCostRows
      ? admTableShell("ko-run", ["Lauf", "Typ", "Start", "Dauer (s)", "Einheiten", "KI-Aufrufe", "Kosten (USD)", "Zuordnung"], runCostRows)
      : admEmpty("Laufkosten nicht geladen."))}
    ${admCard("Tagesbudget (heute)", "Exaktes Fenster des Budget-Gates — nicht das rollierende Statistikfenster", budgetTiles)}
    ${admCard("Übersprungene Aufrufe", "Gründe (heute)", skipReasons)}
    ${admCard("Zeitraum", undefined, `<div class="adm-seg">${periodBtns}</div>${periodTiles}`)}
    ${admCard("Pro Modell", undefined, modelRows ? admTableShell("ko-model", ["Modell", "Aufrufe", "Kosten (USD)", "Tokens"], modelRows) : admEmpty())}
    ${admCard("Pro Kategorie", undefined, catRows ? admTableShell("ko-cat", ["Kategorie", "Aufrufe", "Kosten (USD)"], catRows) : admEmpty())}
    ${admCard("Pro Tag", undefined, dayRows ? admTableShell("ko-day", ["Tag", "Aufrufe", "Kosten (USD)", "Tokens"], dayRows) : admEmpty())}
    ${admCard("Pro Mandant", "Rollierendes Fenster", perUserRows ? admTableShell("ko-user", ["Mandant", "Aufrufe", "Kosten (USD)"], perUserRows) : admEmpty())}
    ${admCard("Budget pro Mandant", "Budgets in EUR-Cent (Profil) · Ausgaben in USD · Schutzdeckel vergleicht 1:1", tenantRows ? admTableShell("ko-tenant", ["Mandant", "Tagesbudget (€)", "Monatsbudget (€)", "Heute (USD)", "Monat (USD)", "Status"], tenantRows) : admEmpty("Keine Mandanten-Budgets gepflegt."))}
  `;
}

// --- Bereich: Daten & Profile -------------------------------------------------
function admDatenState() {
  const ov = admData.overview || null;
  const store = ov && ov.system && ov.system.store;
  const actions = [];
  let worst = "ok";
  const raise = (tone) => { if (tone === "bad") worst = "bad"; else if (tone === "warn" && worst !== "bad") worst = "warn"; };
  const mandates = ov && Array.isArray(ov.mandates) ? ov.mandates : [];
  const unready = mandates.filter((m) => m.validierung && !m.validierung.nutzbar && !m.validierung.deaktiviert);
  if (unready.length) { actions.push({ tone: "bad", text: `${unready.length} Profil(e) nicht nutzbar: ${unready.map((m) => m.fullName || m.id).join(", ")}` }); raise("bad"); }
  const partial = mandates.filter((m) => m.validierung && m.validierung.nutzbar && !m.validierung.bereit);
  if (partial.length) { actions.push({ tone: "warn", text: `${partial.length} Profil(e) nur teilweise vollständig` }); raise("warn"); }
  if (store && store.rawItems && admIsNum(store.rawItems.last24h) && store.rawItems.last24h === 0) {
    actions.push({ tone: "warn", text: "Keine neuen Rohdokumente in den letzten 24 Stunden", goto: "pipeline" }); raise("warn");
  }
  if (!ov) return { tone: "unknown", label: "unbekannt", text: "Datenbestand nicht ermittelbar.", actions: [] };
  return {
    tone: worst,
    label: worst === "ok" ? "Bestand in Ordnung" : worst === "warn" ? "eingeschränkt" : "Eingriff nötig",
    text: store ? `Backend ${store.backend || ADM_DASH} · ${admNum(store.rawItems && store.rawItems.total)} Rohdokumente` : "",
    actions
  };
}

function renderAdmDaten() {
  const ov = admData.overview || null;
  const store = (ov && ov.system && ov.system.store) || {};
  const mandates = ov && Array.isArray(ov.mandates) ? ov.mandates : [];
  const dailyInputs = admData.dailyInputs || {};

  const bestandTiles = admTiles([
    admTile("Quellen gesamt", admNum(store.sources && store.sources.total)),
    admTile("Quellen aktiv", admNum(store.sources && store.sources.active)),
    admTile("Rohdokumente gesamt", admNum(store.rawItems && store.rawItems.total)),
    admTile("Rohdokumente (24 h)", admNum(store.rawItems && store.rawItems.last24h)),
    admTile("Direkte Links", admNum(store.rawItems && store.rawItems.directLinks)),
    admTile("Fehlende Links", admNum(store.rawItems && store.rawItems.missingLinks), "z. B. Google-News-Umleitung"),
    admTile("Wissensobjekte", admNum(ov && ov.counts && ov.counts.knowledgeObjects)),
    admTile("Briefings", admNum(store.briefings && store.briefings.total), store.briefings && store.briefings.latestGeneratedAt ? `zuletzt ${admDateTime(store.briefings.latestGeneratedAt)}` : undefined),
    admTile("Lage-Checks", admNum(store.lageChecks && store.lageChecks.total)),
    admTile("Aufgaben offen", admNum(store.tasks && store.tasks.open)),
    admTile("Notizen", admNum(store.notes && store.notes.total)),
    admTile("Empfehlungen aktiv", admNum(store.recommendations && store.recommendations.active)),
    admTile("Push-Abos", admNum(store.push && store.push.subscriptions)),
    admTile("Crawl-Läufe", admNum(store.crawlRuns && store.crawlRuns.total), store.crawlRuns && store.crawlRuns.latestAt ? `zuletzt ${admDateTime(store.crawlRuns.latestAt)}` : undefined)
  ].join(""));

  const profileRows = mandates.map((m) => {
    const val = m.validierung || null;
    const di = dailyInputs[m.id];
    const badge = !val
      ? admChip("unknown")
      : val.deaktiviert ? admChip("paused", "deaktiviert")
      : val.bereit ? admChip("ok", "vollständig")
      : val.nutzbar ? admChip("warn", "teilweise")
      : admChip("bad", val.zustandLabel || "nicht bereit");
    const missing = val && Array.isArray(val.fehlendePflichtfelder) && val.fehlendePflichtfelder.length
      ? `<div class="adm-cell-sub">Fehlt: ${escapeHtml(val.fehlendePflichtfelder.join(", "))}</div>` : "";
    // Bundestags-Bereitschaft (profile-readiness.js): konkrete Blocker als Zusatzzeile —
    // reine Anzeige/Warnung, Bestandsprofile werden dadurch nicht gesperrt.
    const ber = m.bereitschaft || null;
    const readiness = ber && ber.zutreffend
      ? (ber.bereit
        ? `<div class="adm-cell-sub">Bundestagsreife: bereit</div>`
        : `<div class="adm-cell-sub">Bundestagsreife: ${escapeHtml((ber.blocker || []).join("; ") || "nicht bereit")}</div>`)
      : "";
    return `<tr>
      <td data-label="Mandat"><strong>${escapeHtml(m.fullName || m.id)}</strong><div class="adm-cell-sub">${escapeHtml(m.id || "")}</div></td>
      <td data-label="Partei">${escapeHtml(m.party || ADM_DASH)}</td>
      <td data-label="Ausschüsse">${admNum(Array.isArray(m.committees) ? m.committees.length : null)}</td>
      <td data-label="Schwerpunkte">${admNum(Array.isArray(m.focusTopics) ? m.focusTopics.length : null)}</td>
      <td data-label="Vollständigkeit">${badge}${missing}${readiness}</td>
      <td data-label="Tages-Inputs heute">${di && admIsNum(di.heute) ? `${admNum(di.heute)} / ${admNum(di.max)}` : ADM_DASH}</td>
      <td data-label="Aktion" class="admin-actions-cell"><button class="account-logout" type="button" data-profile-test-briefing="${escapeAttribute(m.id)}">Testbriefing</button></td>
    </tr>`;
  }).join("");

  return `
    ${admStateHead(admDatenState())}
    ${admEndpointNote("overview", "Datenbestand konnte nicht geladen werden")}
    ${admCard("Datenbestand", "Aus getStoreSummary() — was aktuell im Speicher liegt", bestandTiles)}
    ${admCard("Mandatsprofile", "Vollständigkeit steuert Matching und Briefing — Validierung aus profile-validation.js",
      profileRows ? admTableShell("dt-profiles", ["Mandat", "Partei", "Ausschüsse", "Schwerpunkte", "Vollständigkeit", "Tages-Inputs heute", "Aktion"], profileRows, { searchable: true, searchPlaceholder: "Mandat, Partei …" }) : admEmpty("Noch keine Mandatsprofile angelegt."))}
    ${admCard("Profil-Details", "Politisches Profil je Mandat (read-only)", mandates.length ? adminDetails("Profilkarten anzeigen", renderAdminMandatesSection(mandates)) : admEmpty("Noch keine Mandatsprofile angelegt."))}
    ${admCard("Versorgung je Mandat (Detail)", "Teurer interner Bericht — Briefing-Punkte, Lage, Radar, KI-Budget je Account",
      admData.dataStatus
        ? renderAdminDataStatus(admData.dataStatus, "accounts")
        : `${admEndpointNote("dataStatus", "Versorgungsbericht konnte nicht geladen werden")}<p class="adm-note">Baut serverseitig pro Account Briefing/Lage/Radar auf (dauert einige Sekunden).</p><button type="button" class="secondary-button" data-adm-load="dataStatus"${admLoading.dataStatus ? " disabled" : ""}>${admLoading.dataStatus ? "Lädt …" : "Versorgungsdetails laden"}</button>`)}
  `;
}

// --- Bereich: Nutzer & Kunden -------------------------------------------------
function admNutzerState() {
  const ov = admData.overview || null;
  const cu = admData.customers || null;
  const actions = [];
  let worst = "ok";
  const raise = (tone) => { if (tone === "bad") worst = "bad"; else if (tone === "warn" && worst !== "bad") worst = "warn"; };
  if (cu && cu.counts) {
    if (cu.counts.overdue > 0) { actions.push({ tone: "bad", text: `${admNum(cu.counts.overdue)} Zahlung(en) überfällig — nachfassen` }); raise("bad"); }
    if (cu.counts.open > 0) { actions.push({ tone: "warn", text: `${admNum(cu.counts.open)} offene Rechnung(en)` }); raise("warn"); }
  }
  if (!ov && !cu) return { tone: "unknown", label: "unbekannt", text: "Nutzerbestand nicht ermittelbar.", actions: [] };
  const counts = ov && ov.counts;
  return {
    tone: worst,
    label: worst === "ok" ? "in Ordnung" : worst === "warn" ? "offene Posten" : "Handeln nötig",
    text: counts ? `${admNum(counts.users)} Konten · ${admNum(counts.activeLast7d)} in den letzten 7 Tagen aktiv${cu && admIsNum(cu.sessionsAktiv) ? ` · ${admNum(cu.sessionsAktiv)} aktive Sessions` : ""}` : "",
    actions
  };
}

function renderAdmUserRows(users, feedbackCountByUser) {
  return users.map((user) => {
    const billingDays = user.paidUntil ? Math.ceil((new Date(user.paidUntil) - Date.now()) / 86400000) : null;
    const billingBadge = !user.paidUntil
      ? ""
      : billingDays > 7
        ? `<span class="admin-pill billing-ok">✓ bis ${admDay(user.paidUntil)}</span>`
        : billingDays >= 0
          ? `<span class="admin-pill billing-warn">⚠ noch ${billingDays} Tage</span>`
          : `<span class="admin-pill billing-overdue">✕ überfällig</span>`;
    const billingInput = user.paidUntil
      ? `<input type="date" class="billing-date-input" data-billing-user="${escapeAttribute(user.id)}" value="${user.paidUntil.slice(0, 10)}" title="Bezahlt bis" />`
      : "";
    const initials = (user.name || user.email || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
    const status = user.status || (user.active === false ? "deaktiviert" : "aktiv");
    const isExpanded = expandedAdminUsers.has(user.id);
    const lastSeen = user.lastSeenAt || user.lastLoginAt;
    const daysSince = lastSeen ? Math.floor((Date.now() - new Date(lastSeen).getTime()) / 86400000) : null;
    const activityBadge = daysSince === null
      ? `<span class="admin-activity-badge admin-activity-none">Nie</span>`
      : daysSince <= 7
        ? `<span class="admin-activity-badge admin-activity-active">Aktiv</span>`
        : `<span class="admin-activity-badge admin-activity-idle">Vor ${daysSince <= 30 ? `${daysSince} T` : `${Math.floor(daysSince / 30)} M`}</span>`;
    return `
    <tr>
      <td data-label="Name">
        <div class="admin-user-cell">
          <span class="admin-avatar">${escapeHtml(initials)}</span>
          <div class="admin-user-info">
            <strong class="admin-user-name">${escapeHtml(user.name || "")}</strong>
            <span class="admin-user-email">${escapeHtml(user.email || "")}</span>
          </div>
        </div>
      </td>
      <td data-label="Rolle"><span class="admin-role-tag admin-role-${escapeAttribute(user.role)}">${escapeHtml(roleLabel(user.role))}</span></td>
      <td data-label="Status"><span class="admin-status-tag admin-status-${escapeAttribute(status)}">${escapeHtml(statusLabel(status))}</span>${status === "eingeladen"
        ? `<div class="adm-cell-sub">${user.invite ? `Einladung läuft ab ${escapeHtml(admDay(user.invite.expiresAt))}` : "Einladung abgelaufen — neuen Link erstellen"}</div>`
        : ""}</td>
      <td data-label="Mandat">${escapeHtml(user.politicianId || ADM_DASH)}</td>
      <td data-label="Letzter Login">${user.lastLoginAt ? escapeHtml(admDateTime(user.lastLoginAt)) : ADM_DASH}</td>
      <td data-label="Aktivität">${activityBadge}<div class="adm-cell-sub">${admNum(user.loginCount)} Logins · ${admNum(user.openCount)} Öffnungen</div></td>
      <td data-label="Bezahlt bis" class="billing-cell">${billingBadge}${billingInput}</td>
      <td data-label="Aktion" class="admin-actions-cell">
        ${status === "eingeladen" ? `<button class="account-logout" type="button" data-admin-user-invite="${escapeAttribute(user.id)}">Einladung erneut senden</button>` : ""}
        <button class="account-logout admin-edit-toggle" type="button" data-admin-user-edit="${escapeAttribute(user.id)}">${isExpanded ? "Schließen" : "Bearbeiten"}</button>
        <button class="account-logout" type="button" data-toggle-user="${escapeAttribute(user.id)}" data-active="${user.active === false ? "0" : "1"}">${user.active === false ? "Aktivieren" : "Deaktivieren"}</button>
      </td>
    </tr>
    ${isExpanded ? renderAdminUserEditRow(user, status, feedbackCountByUser[user.id] || 0) : ""}`;
  }).join("");
}

function renderAdmNutzer() {
  const ov = admData.overview || null;
  const cu = admData.customers || null;
  const users = ov && Array.isArray(ov.users) ? ov.users : [];
  const assignments = ov && Array.isArray(ov.assignments) ? ov.assignments : [];
  const referenten = users.filter((u) => u.role === "referent");
  const feedbackCountByUser = {};
  ((ov && ov.feedback) || []).forEach((item) => { if (item.userId) feedbackCountByUser[item.userId] = (feedbackCountByUser[item.userId] || 0) + 1; });

  const filtered = admFilterRows("nu-users", users, (u) => `${u.name || ""} ${u.email || ""} ${u.role || ""} ${u.politicianId || ""} ${u.status || ""}`);
  const sorted = admSortRows("nu-users", filtered, {
    name: (u) => u.name || u.email || "",
    role: (u) => u.role || "",
    status: (u) => u.status || "",
    lastLogin: (u) => u.lastLoginAt ? new Date(u.lastLoginAt).getTime() : 0
  }, null);
  const userRows = renderAdmUserRows(sorted, feedbackCountByUser);

  const assignmentRows = assignments.length
    ? assignments.map((entry) => {
        const u = users.find((user) => user.id === entry.userId);
        return `<tr>
          <td data-label="Referent:in">${escapeHtml(u ? (u.name || u.email) : entry.userId)}</td>
          <td data-label="Mandat">${escapeHtml(entry.politicianId)}</td>
          <td data-label="Aktion" class="admin-actions-cell"><button class="account-logout" type="button" data-remove-assignment data-user="${escapeAttribute(entry.userId)}" data-mandate="${escapeAttribute(entry.politicianId)}">Entfernen</button></td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="3" class="empty-state">Noch keine Zuweisungen.</td></tr>`;

  const counts = (cu && cu.counts) || null;
  const kundenTiles = admTiles([
    admTile("Zahlende Kunden", counts ? admNum(counts.paid) : ADM_DASH),
    admTile("Offen", counts ? admNum(counts.open) : ADM_DASH, "Rechnung gestellt"),
    admTile("Überfällig", counts ? admNum(counts.overdue) : ADM_DASH, counts && counts.overdue > 0 ? "Nachfassen" : undefined),
    admTile("Im Test (Trial)", counts ? admNum(counts.trial) : ADM_DASH),
    admTile("MRR", cu ? admEur(cu.mrrEur) : ADM_DASH, "Summe pricePerMonth (EUR), ohne beendete"),
    admTile("Gekündigt", counts ? admNum(counts.gekuendigt) : ADM_DASH),
    admTile("Deaktiviert", counts ? admNum(counts.deaktiviert) : ADM_DASH),
    admTile("Aktive Sessions", cu ? admNum(cu.sessionsAktiv) : ADM_DASH, "Reine Anzahl — keine Sitzungsdaten")
  ].join(""));

  const kundenRows = cu && Array.isArray(cu.kunden) ? cu.kunden.map((k) => {
    const c = k.customer || {};
    const pay = { paid: ["ok", "bezahlt"], open: ["warn", "offen"], overdue: ["bad", "überfällig"], none: ["unknown", "kein Status"] }[c.paymentStatus || "none"] || ["unknown", c.paymentStatus];
    return `<tr>
      <td data-label="Kunde"><strong>${escapeHtml(k.name)}</strong><div class="adm-cell-sub">${escapeHtml(k.politicianId || k.email || "")}</div></td>
      <td data-label="Preis/Monat">${admEur(c.pricePerMonth)}</td>
      <td data-label="Zahlung">${admChip(pay[0], pay[1])}</td>
      <td data-label="Start">${c.startDate ? admDay(c.startDate) : ADM_DASH}</td>
      <td data-label="Trial bis">${c.trialUntil ? admDay(c.trialUntil) : ADM_DASH}</td>
      <td data-label="Nächste Rechnung">${c.nextInvoice ? admDay(c.nextInvoice) : ADM_DASH}</td>
      <td data-label="Status"><span class="admin-status-tag admin-status-${escapeAttribute(k.status || "aktiv")}">${escapeHtml(statusLabel(k.status || "aktiv"))}</span></td>
      <td data-label="Notiz">${c.internalNote ? escapeHtml(String(c.internalNote).slice(0, 120)) : ADM_DASH}</td>
    </tr>`;
  }).join("") : "";

  const abgeordnete = users.filter((u) => u.role === "abgeordneter");
  const notifRows = abgeordnete.map((u) => {
    const n = u.notificationSettings || {};
    const cell = (v) => v ? "an" : "aus";
    return `<tr>
      <td data-label="Mandat">${escapeHtml(u.politicianId || u.name || ADM_DASH)}</td>
      <td data-label="Briefing">${cell(n.briefing)}</td>
      <td data-label="Lage">${cell(n.lage)}</td>
      <td data-label="Radar">${cell(n.radar)}</td>
      <td data-label="Krise">${cell(n.crisis)}</td>
      <td data-label="Chance">${cell(n.opportunity)}</td>
      <td data-label="Statement">${cell(n.statement)}</td>
    </tr>`;
  }).join("");

  const mandateOptions = admMandateOptions();

  return `
    ${admStateHead(admNutzerState())}
    ${admEndpointNote("overview", "Nutzerdaten konnten nicht geladen werden")}
    ${admEndpointNote("customers", "Kundendaten konnten nicht geladen werden")}
    ${admCard("Konten", `${admNum(users.length)} Konten · Identität und Rollen kommen ausschließlich serverseitig`,
      users.length
        ? admTableShell("nu-users", [
            { label: "Name", sortKey: "name" }, { label: "Rolle", sortKey: "role" }, { label: "Status", sortKey: "status" },
            "Mandat", { label: "Letzter Login", sortKey: "lastLogin" }, "Aktivität", "Bezahlt bis", "Aktion"
          ], userRows || `<tr><td colspan="8" class="empty-state">Keine Treffer.</td></tr>`, { searchable: true, searchPlaceholder: "Name, E-Mail, Rolle, Mandat …" })
        : admEmpty("Noch keine Konten angelegt."))}
    ${referenten.length ? admNote("Hinweis: Referenten-Konten sind bestehende Rollenstruktur. Einen Referentenzugang als Produkt gibt es vorerst nicht — die Funktionalität wird nicht erweitert.") : ""}
    ${admCard("Kunden & Abrechnung", "Beträge in Euro — gepflegt am Konto (customer)",
      `${kundenTiles}${kundenRows ? admTableShell("nu-kunden", ["Kunde", "Preis/Monat", "Zahlung", "Start", "Trial bis", "Nächste Rechnung", "Status", "Notiz"], kundenRows) : admEmpty("Noch keine Kundendaten gepflegt.")}`)}
    ${admCard("Benachrichtigungen je Mandat", "Pflege über Konto bearbeiten", notifRows ? admTableShell("nu-notif", ["Mandat", "Briefing", "Lage", "Radar", "Krise", "Chance", "Statement"], notifRows) : admEmpty("Keine Mandats-Konten vorhanden."))}
    ${admCard("Zuweisungen", "Referent:in → Mandat (bestehende Rollenstruktur)",
      `${admTableShell("nu-assign", ["Referent:in", "Mandat", "Aktion"], assignmentRows)}
      <div class="admin-subsection">
        <p class="admin-subsection-label">Neue Zuweisung</p>
        <form class="admin-inline-form" id="assignForm">
          <select name="userId" aria-label="Referent:in">
            ${referenten.map((user) => `<option value="${escapeAttribute(user.id)}">${escapeHtml(user.name || user.email)}</option>`).join("") || `<option value="">— keine Referent:innen —</option>`}
          </select>
          <select name="politicianId" aria-label="Mandat">
            ${mandateOptions.map((entry) => `<option value="${escapeAttribute(entry.id)}">${escapeHtml(entry.name)}</option>`).join("")}
          </select>
          <button class="primary-button" type="submit">Zuweisen</button>
        </form>
        <small class="admin-form-error" id="assignError"></small>
      </div>`)}
    ${admInviteResultCard()}
    ${admCard("Zugangslink erstellen", "Einladung erneut senden (ohne Passwort, 7 Tage) oder Passwort-Reset-Link (1 Stunde) — der Admin fasst nie ein Passwort an",
      `<form class="admin-inline-form" id="accessLinkForm">
        <select name="userId" aria-label="Nutzer">
          ${users.map((user) => `<option value="${escapeAttribute(user.id)}">${escapeHtml(user.name || user.email)}${user.status === "eingeladen" ? " · eingeladen" : ""}</option>`).join("")}
        </select>
        <button class="secondary-button" type="submit">Link erstellen</button>
      </form>
      <small class="admin-form-error" id="accessLinkError"></small>`)}
    ${admCard("Nutzer anlegen", "Die Person setzt ihr Passwort selbst — per Einladungs-Link (7 Tage gültig, nur einmal nutzbar)",
      `<form class="admin-create-form" id="createUserForm">
        <div class="admin-field-group">
          <input name="firstName" type="text" placeholder="Vorname" aria-label="Vorname" required />
          <input name="lastName" type="text" placeholder="Nachname" aria-label="Nachname" required />
          <input name="email" type="email" placeholder="name@bundestag.de" aria-label="E-Mail" required />
          <select name="role" aria-label="Rolle">
            <option value="abgeordneter">Abgeordnete:r</option>
            <option value="referent">Referent:in (bestehende Rollenstruktur)</option>
            <option value="demo">Demo</option>
            <option value="admin">Administrator</option>
          </select>
        </div>
        <div class="admin-form-foot">
          <button class="primary-button" type="submit">Nutzer einladen</button>
          <small class="admin-form-error" id="createUserError"></small>
        </div>
      </form>`)}
  `;
}

// Zuletzt erzeugter Zugangslink (§6 Interim): kopierbar anzeigen, solange kein
// Mail-Dienst zustellt. Der Link traegt das einmalige Token — nach dem Kopieren
// per Knopf ausblendbar; ein neuer Link fuer dasselbe Konto invalidiert alte.
function admInviteResultCard() {
  if (!admLastInvite) return "";
  const inv = admLastInvite;
  const zweck = inv.purpose === "reset" ? "Passwort-Reset-Link (1 Stunde gültig)" : "Einladungs-Link (7 Tage gültig)";
  const zustellung = inv.mailSent
    ? "Die E-Mail wurde versendet."
    : "Kein Mail-Versand konfiguriert — Link bitte kopieren und sicher übermitteln.";
  return admCard(`Zugangslink für ${escapeHtml(inv.email || "")}`, `${zweck} · ${zustellung}`,
    `<div class="admin-inline-form admin-invite-result">
      <input type="text" readonly value="${escapeAttribute(inv.url)}" aria-label="Zugangslink" onclick="this.select()" style="flex:1; min-width:220px;" />
      <button class="secondary-button" type="button" data-adm-invite-copy>Link kopieren</button>
      <button class="account-logout" type="button" data-adm-invite-dismiss>Ausblenden</button>
    </div>`);
}

// Mandatsoptionen fuer Zuweisungen: vorhandene Profile + Abgeordneten-Mandate.
function admMandateOptions() {
  const ov = admData.overview || {};
  const map = new Map();
  (ov.profiles || []).forEach((entry) => map.set(entry.id, entry.fullName || entry.id));
  (ov.users || []).forEach((user) => {
    if (user.role === "abgeordneter" && user.politicianId && !map.has(user.politicianId)) {
      map.set(user.politicianId, user.name || user.politicianId);
    }
  });
  return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
}

// --- Bereich: System & Sicherheit ---------------------------------------------
function admSystemState() {
  const ov = admData.overview || null;
  const store = ov && ov.system && ov.system.store;
  const rec = admData.recovery || null;
  const errors = ov && Array.isArray(ov.recentErrors) ? ov.recentErrors : null;
  const actions = [];
  let worst = "ok";
  const raise = (tone) => { if (tone === "bad") worst = "bad"; else if (tone === "warn" && worst !== "bad") worst = "warn"; };
  if (errors && errors.length > 0) { actions.push({ tone: "warn", text: `${admNum(errors.length)} protokollierte Systemfehler (letzte ${admNum(Math.min(errors.length, 50))})` }); raise("warn"); }
  const rawAt = store && store.rawItems && store.rawItems.latestAt;
  if (rawAt && Date.now() - new Date(rawAt).getTime() > 24 * 3600 * 1000) { actions.push({ tone: "warn", text: "Letztes Rohdokument älter als 24 Stunden", goto: "pipeline" }); raise("warn"); }
  const ko = rec && rec.knowledgeObjects;
  if (ko && admIsNum(ko.failed) && ko.failed > 0) { actions.push({ tone: "bad", text: `${admNum(ko.failed)} fehlgeschlagene Wissensobjekte — Recovery unten` }); raise("bad"); }
  const lock = rec && rec.understandingLock;
  if (lock && lock.verdaechtig) { actions.push({ tone: "warn", text: "Understanding-Lock wirkt veraltet — unten lösbar" }); raise("warn"); }
  if (!ov && !rec) return { tone: "unknown", label: "unbekannt", text: "Systemzustand nicht ermittelbar.", actions: [] };
  return {
    tone: worst,
    label: worst === "ok" ? "System läuft" : worst === "warn" ? "eingeschränkt" : "Eingriff nötig",
    text: store ? `Backend ${store.backend || ADM_DASH} · letztes Briefing ${store.briefings && store.briefings.latestGeneratedAt ? admRel(store.briefings.latestGeneratedAt) : ADM_DASH}` : "",
    actions
  };
}

// Sicherheitszustand ehrlich: keine Beschönigung. Werte kommen live aus
// /api/admin/tenant-mode; die Einordnung (RLS inert, service_role) ist der
// dokumentierte Code-Stand (docs/mandantentrennung-architektur.md).
function renderAdmSecurityCard() {
  const tm = admData.tenantMode || null;
  const setup = admData.setupStatus || null;
  const rows = [
    dsRow("Tenant-JWT-Modus", tm ? (tm.tenantJwtModeEnabled ? `<span class="ds-ok">aktiv</span>` : `<span class="ds-warn">aus (im Code dauerhaft deaktiviert)</span>`) : ADM_DASH),
    dsRow("Tatsächlicher DB-Zugriff", tm && tm.effectiveTransport ? `<span class="${tm.effectiveTransport === "service_role" ? "ds-warn" : "ds-ok"}">${escapeHtml(tm.effectiveTransport)}</span>` : ADM_DASH),
    dsRow("RLS-Policies", tm ? (tm.tenantJwtModeEnabled ? `<span class="ds-ok">wirksam</span>` : `<span class="ds-warn">vorbereitet, aber NICHT wirksam (service_role umgeht RLS)</span>`) : ADM_DASH),
    dsRow("Mandantentrennung heute", `<span class="ds-warn">App-seitige Guards (assertTenant) — keine DB-seitige zweite Verteidigungslinie</span>`),
    dsRow("Admin eingerichtet", setup ? (setup.adminExists ? `<span class="ds-ok">Ja</span>` : `<span class="ds-bad">Nein</span>`) : ADM_DASH),
    dsRow("Speicher-Backend", setup && setup.storageBackend ? escapeHtml(setup.storageBackend) : ADM_DASH)
  ].join("");
  return `${rows}<p class="adm-note">Vor einem zweiten echten Mandanten ist die DB-seitige Trennung freizugeben (dokumentierter Freigabepunkt). Diese Anzeige beschönigt nichts: solange der Server mit service_role zugreift, sind die 23 RLS-Policies funktional inert.</p>`;
}

function renderAdmPrivacyCard() {
  const ov = admData.overview || null;
  const mandates = ov && Array.isArray(ov.mandates) ? ov.mandates : [];
  if (!mandates.length) return admEmpty("Keine Mandate vorhanden.");
  const rows = mandates.map((m) => {
    const confirm = admPrivacyConfirm && admPrivacyConfirm.politicianId === m.id;
    const confirmPanel = confirm ? `
      <div class="adm-danger-confirm">
        <p class="adm-danger-text"><strong>Unwiderrufliche Löschung</strong> aller Inhaltsdaten, Konten und Sitzungen des Mandats <strong>${escapeHtml(m.id)}</strong> (Art. 17 DSGVO). Diese Aktion ist NICHT reversibel und wird im Audit-Log protokolliert.</p>
        <p class="adm-danger-text">Zur Bestätigung die Mandats-ID exakt eintippen:</p>
        <div class="admin-inline-form">
          <input type="text" class="adm-danger-input" data-privacy-confirm-input="${escapeAttribute(m.id)}" placeholder="${escapeAttribute(m.id)}" autocomplete="off" />
          <button type="button" class="adm-danger-btn" data-privacy-delete-run="${escapeAttribute(m.id)}">Endgültig löschen</button>
          <button type="button" class="account-logout" data-privacy-delete-cancel>Abbrechen</button>
        </div>
        <small class="admin-form-error" data-privacy-error="${escapeAttribute(m.id)}"></small>
      </div>` : "";
    return `<div class="adm-privacy-row">
      <div class="adm-privacy-head">
        <strong>${escapeHtml(m.fullName || m.id)}</strong>
        <span class="adm-cell-sub">${escapeHtml(m.id)}</span>
        <span class="adm-privacy-actions">
          <button type="button" class="account-logout" data-privacy-export="${escapeAttribute(m.id)}">Auskunft exportieren (Art. 15)</button>
          <button type="button" class="adm-danger-btn adm-danger-btn--ghost" data-privacy-delete-start="${escapeAttribute(m.id)}">Löschung vorbereiten (Art. 17)</button>
        </span>
      </div>
      ${confirmPanel}
    </div>`;
  }).join("");
  return `${rows}<p class="adm-note">Export nutzt die bestehende Route /api/privacy/export (redigiert Dritte, Sessions nur als Metadaten). Löschung verlangt zusätzlich die serverseitige Bestätigung und schreibt einen Audit-Eintrag. Automatische Aufbewahrungsfristen sind laut Betriebskonzept NICHT aktiv.</p>`;
}

function renderAdmActionsCard() {
  const bf = admBackfillState;
  const bfResult = bf && bf.result
    ? `<p class="adm-note">Ergebnis · ${bf.mode === "execute" ? "KO-Anreicherung ausführen" : "KO-Anreicherung Dry-Run"}:</p><pre class="ds-recovery-json">${escapeHtml(JSON.stringify(bf.result, null, 2).slice(0, 4000))}</pre>`
    : "";
  return `
    <div class="adm-action-row">
      <span class="adm-method adm-method--get">GET</span>
      <code class="adm-endpoint">/api/admin/ko-enrichment-backfill</code>
      <span class="adm-action-desc">KO-Anreicherung prüfen (Dry-Run, ändert nichts)</span>
      <button type="button" class="secondary-button adm-action-btn" data-adm-backfill="dry"${bf && bf.busy ? " disabled" : ""}>${bf && bf.busy && bf.mode === "dry" ? "Läuft …" : "Dry-Run"}</button>
    </div>
    <div class="adm-action-row adm-action-row--danger">
      <span class="adm-method adm-method--post">POST</span>
      <code class="adm-endpoint">/api/admin/ko-enrichment-backfill?execute=1</code>
      <span class="adm-action-desc">KO-Anreicherung AUSFÜHREN — schreibt in den Bestand, kann KI-Kosten verursachen. Nicht ohne vorherigen Dry-Run.</span>
      <button type="button" class="adm-danger-btn adm-action-btn" data-adm-backfill="execute"${bf && bf.busy ? " disabled" : ""}>${bf && bf.busy && bf.mode === "execute" ? "Läuft …" : "Ausführen"}</button>
    </div>
    <div class="adm-action-row">
      <span class="adm-method adm-method--post">POST</span>
      <code class="adm-endpoint">/api/admin/presentation-backfill</code>
      <span class="adm-action-desc">Darstellungs-Backfill — nur per CRON_SECRET auslösbar (kein Session-Zugriff), daher hier ohne Button.</span>
    </div>
    ${bfResult}
    <p class="adm-note">Gefährliche Aktionen sind bewusst von der normalen Ansicht getrennt: Vor der Ausführung steht, was läuft, welches System betroffen ist und ob es ein Dry-Run ist.</p>`;
}

function renderAdmSystem() {
  const ov = admData.overview || null;
  const sys = (ov && ov.system) || {};
  const store = sys.store || {};
  const errors = (ov && ov.recentErrors ? ov.recentErrors.slice(0, 12) : []);
  const audit = (admData.audit && Array.isArray(admData.audit.auditEvents)) ? admData.audit.auditEvents.slice(0, 15) : ((ov && ov.auditEvents) || []).slice(0, 15);

  const freshTiles = admTiles([
    admTile("Letzter Crawl", store.crawlRuns && store.crawlRuns.latestAt ? admDateTime(store.crawlRuns.latestAt) : ADM_DASH, store.crawlRuns && store.crawlRuns.latestAt ? admRel(store.crawlRuns.latestAt) : undefined),
    admTile("Letztes Rohdokument", store.rawItems && store.rawItems.latestAt ? admDateTime(store.rawItems.latestAt) : ADM_DASH, store.rawItems && store.rawItems.latestAt ? admRel(store.rawItems.latestAt) : undefined),
    admTile("Letztes Briefing", store.briefings && store.briefings.latestGeneratedAt ? admDateTime(store.briefings.latestGeneratedAt) : ADM_DASH, store.briefings && store.briefings.latestGeneratedAt ? admRel(store.briefings.latestGeneratedAt) : undefined),
    admTile("Offene Systemfehler", ov ? admNum((ov.recentErrors || []).length) : ADM_DASH, "Letzte 50 protokollierte")
  ].join(""));

  return `
    ${admStateHead(admSystemState())}
    ${admEndpointNote("overview", "Systemdaten konnten nicht geladen werden")}
    ${admEndpointNote("tenantMode", "Tenant-Modus konnte nicht geladen werden")}
    ${admEndpointNote("recovery", "Recovery-Status konnte nicht geladen werden")}
    ${admEndpointNote("setupStatus", "Setup-Status konnte nicht geladen werden")}
    ${admCard("Datenfrische", "Läuft das System? Sind die Daten aktuell?", freshTiles)}
    ${admCard("System", "Version · Umgebung · Dienste — Secrets nur als Status, nie im Klartext", ov ? renderAdminSystemBody(sys, ov, admData.dataStatus || null, errors, audit) : admEmpty("Nicht geladen."))}
    ${admCard("Sicherheit & Mandantentrennung", "Ehrlicher Ist-Zustand — keine Beschönigung", renderAdmSecurityCard())}
    ${admCard("Pipeline-Recovery", "Aktionen laufen nur nach bewusstem Klick und mit Bestätigung", `
      <div class="admin-recovery-wrap" id="admin-recovery">
        <p class="admin-recovery-flag">Interner Recovery-Bereich${adminInfo("Recovery")} — Aktionen laufen nur nach bewusstem Klick und mit Bestätigung.</p>
        ${adminDetails("Recovery-Aktionen (intern) anzeigen", safeRenderAdminRecovery(adminRecovery, adminRecoveryResult, adminPendingDiagnose), adminRecoveryDetailsOpen || adminRecoveryBusy || adminPendingDiagnoseBusy)}
      </div>`)}
    ${admCard("Betriebs-Aktionen", "Backfills — klar getrennt von der normalen Ansicht", renderAdmActionsCard())}
    ${admCard("Datenschutz (DSGVO)", "Auskunft und Löschung je Mandat", renderAdmPrivacyCard())}
    ${renderAdminGlossary()}
  `;
}

// --- Bereich: Quellen & Watchdog ----------------------------------------------
function admQuellenState() {
  const src = admData.sources || null;
  const actions = [];
  let worst = "ok";
  const raise = (tone) => { if (tone === "bad") worst = "bad"; else if (tone === "warn" && worst !== "bad") worst = "warn"; };
  if (!src) return { tone: "unknown", label: "unbekannt", text: "Quellenstatus nicht ermittelbar.", actions: [] };
  if (!src.verfuegbar) {
    return { tone: "unknown", label: "unbekannt", text: src.hinweis || "Relationale Quellen-Tabellen nicht erreichbar.", actions: [] };
  }
  // Punkt 16: die BEOBACHTETE Lage geht der konfigurierten vor. Ein akuter
  // Befund aus echten Laufdaten kippt die Ampel, auch wenn retrieval_paths.status
  // (Konfiguration) noch „gesund" behauptet.
  const st = src.stoerungen || null;
  if (st && st.verfuegbar && st.stufen) {
    if (st.stufen.akut > 0) { actions.push({ tone: "bad", text: `${admNum(st.stufen.akut)} Quellen brauchen akutes Handeln (beobachtet)` }); raise("bad"); }
    if (st.stufen.zeitnah_pruefen > 0) { actions.push({ tone: "warn", text: `${admNum(st.stufen.zeitnah_pruefen)} Quellen zeitnah prüfen` }); raise("warn"); }
    if (st.stufen.beobachten > 0) { actions.push({ tone: "warn", text: `${admNum(st.stufen.beobachten)} Quellen beobachten` }); raise("warn"); }
  }
  const sc = src.statusCounts || {};
  if (sc.broken > 0) { actions.push({ tone: "bad", text: `${admNum(sc.broken)} Abrufwege defekt — reparieren oder ersetzen` }); raise("bad"); }
  if (sc.degraded > 0) { actions.push({ tone: "warn", text: `${admNum(sc.degraded)} Abrufwege beeinträchtigt` }); raise("warn"); }
  if (sc.needs_review > 0) { actions.push({ tone: "warn", text: `${admNum(sc.needs_review)} Abrufwege brauchen einen menschlichen Blick` }); raise("warn"); }
  const g = src.googleNews;
  if (g && admIsNum(g.anteilOkProzent) && g.anteilOkProzent > 50) { actions.push({ tone: "warn", text: `Google-News-Anteil ${g.anteilOkProzent} % — Klumpenrisiko` }); raise("warn"); }
  const wd = src.watchdog && src.watchdog.briefingWatchdog;
  if (wd && wd.verfuegbar && wd.aktiv === false) { actions.push({ tone: "warn", text: "Briefing-Wächter hat keinen aktiven Zeitplan" }); raise("warn"); }
  return {
    tone: worst,
    label: worst === "ok" ? "Quellen gesund" : worst === "warn" ? "eingeschränkt" : "Eingriff nötig",
    text: `${admNum(sc.healthy)} gesund · ${admNum(sc.degraded)} beeinträchtigt · ${admNum(sc.broken)} defekt`,
    actions
  };
}

function renderAdmQuellen() {
  const src = admData.sources || null;
  const crawl = admData.crawl || {};
  const rep = admData.crawlReport || {};

  if (!src && admErrors.sources) {
    return `${admStateHead(admQuellenState())}${admEndpointNote("sources", "Quellenstatus konnte nicht geladen werden")}`;
  }
  const sc = (src && src.statusCounts) || {};
  const z = (src && src.zaehler) || {};

  const statusTiles = admTiles([
    admTile("Gesund (healthy)", admNum(sc.healthy)),
    admTile("Beeinträchtigt (degraded)", admNum(sc.degraded)),
    admTile("Defekt (broken)", admNum(sc.broken)),
    admTile("Prüfen (needs_review)", admNum(sc.needs_review)),
    admTile("Pausiert", admNum(sc.paused)),
    admTile("Archiviert", admNum(sc.archived))
  ].join(""));

  const archTiles = admTiles([
    admTile("Herausgeber", admNum(z.herausgeber)),
    admTile("Abrufwege", admNum(z.abrufwege)),
    admTile("Quellen-Pakete", admNum(z.pakete)),
    admTile("Paketzuordnungen", admNum(z.paketPfade))
  ].join(""));

  const g = src && src.googleNews;
  const fehlerquote = admIsNum(rep.failedSources) && admIsNum(rep.checkedSources) ? admPct(rep.failedSources, rep.checkedSources) : ADM_DASH;
  const riskTiles = admTiles([
    admTile("Google-News-Anteil", g && admIsNum(g.anteilOkProzent) ? `${g.anteilOkProzent} %` : ADM_DASH, g ? `Aus ${admNum(g.laeufe)} Crawl-Läufen (erfolgreiche Abrufe)` : "Keine Provider-Daten in den letzten Läufen"),
    admTile("Dokumente (30 T)", admNum(crawl.recentRawItemCount), "Gesamtzufluss"),
    admTile("Fehlerquote letzter Lauf", fehlerquote, admIsNum(rep.failedSources) ? `${admNum(rep.failedSources)} von ${admNum(rep.checkedSources)} Quellen` : undefined),
    admTile("Letzter Shadow-Messlauf", src && src.letzterShadowLauf ? admDateTime(src.letzterShadowLauf.savedAt) : ADM_DASH, src && src.letzterShadowLauf && admIsNum(src.letzterShadowLauf.abdeckungDokumenteProzent) ? `Abdeckung ${src.letzterShadowLauf.abdeckungDokumenteProzent} %` : undefined)
  ].join(""));

  const wd = (src && src.watchdog) || {};
  const wdRow = (w, name, desc) => {
    if (!w || !w.verfuegbar) return dsRow(name, `<span class="ds-sub">${ADM_DASH} (Workflow-Datei nicht lesbar)</span>`);
    if (w.aktiv === null && w.zeitplanUtc) return dsRow(name,
      `<span class="ds-warn">Aktivierung unbestätigt</span> <span class="ds-sub">· ${escapeHtml(w.zeitplanUtc)} UTC · ${escapeHtml(desc)}</span>`);
    return dsRow(name, w.aktiv
      ? `<span class="ds-ok">aktiv</span> <span class="ds-sub">· ${escapeHtml(w.zeitplanUtc || "")} UTC · ${escapeHtml(desc)}</span>`
      : `<span class="ds-warn">nur manuell</span> <span class="ds-sub">· Zeitplan bewusst deaktiviert (Freigabepunkt) · ${escapeHtml(desc)}</span>`);
  };
  const watchdogRows = `${wdRow(wd.briefingWatchdog, "Briefing-Wächter", "prüft täglich, ob die Pipeline wirklich lief")}${wdRow(wd.healthWatch, "Health-Watch", "Gesundheitsbericht-Prüfung")}`;

  const problemRows = (src && Array.isArray(src.problematischeWege) ? src.problematischeWege : []).map((p) => `
    <tr>
      <td data-label="Abrufweg"><strong>${escapeHtml(p.name || p.id)}</strong><div class="adm-cell-sub">${escapeHtml(p.herausgeber || "")}</div></td>
      <td data-label="Methode">${escapeHtml(p.methode || ADM_DASH)}</td>
      <td data-label="Status">${admSourceChip(p.status)}${p.kritisch ? ` <span class="adm-cell-sub">kritisch</span>` : ""}</td>
      <td data-label="Fehlerserie">${p.fehlerserie > 0 ? `<span class="adm-val-bad">${admNum(p.fehlerserie)}</span>` : admNum(p.fehlerserie)}</td>
      <td data-label="Letzter Erfolg">${p.letzterErfolg ? escapeHtml(admDateTime(p.letzterErfolg)) : ADM_DASH}</td>
      <td data-label="Letzter Fehler">${p.letzterFehler ? escapeHtml(p.letzterFehler) : ADM_DASH}</td>
      <td data-label="Empfehlung">${escapeHtml(admSourceEmpfehlung(p))}</td>
    </tr>`).join("");

  // --- Punkt 16: automatisch erkannte Quellenstörungen ----------------------
  const st = (src && src.stoerungen) || null;
  let stoerungCards = "";
  if (st) {
    if (!st.verfuegbar) {
      stoerungCards = admCard("Erkannte Quellenstörungen",
        "Aus der tatsächlichen Laufhistorie (source_crawl_telemetry)",
        admEmpty(st.hinweis || "Keine Quellen-Telemetrie im Bewertungsfenster — es wird keine Störung behauptet."));
    } else {
      const kz = st.zaehler || {};
      const stf = st.stufen || {};
      const stoerungTiles = admTiles([
        admTile("Akut handeln", admNum(stf.akut), "Versorgung ungedeckt oder Pflichtquelle"),
        admTile("Zeitnah prüfen", admNum(stf.zeitnah_pruefen)),
        admTile("Beobachten", admNum(stf.beobachten)),
        admTile("Erfolgreich", admNum(kz.ok), `Bewertungsfenster ${admNum(st.fensterTage)} Tage`),
        admTile("Wieder erreichbar", admNum(kz.erholt), "Störung hat sich selbst erholt"),
        admTile("Bewusst inaktiv/manuell", admNum((kz.inaktiv || 0) + (kz.manuell || 0)), "kein technischer Fehler")
      ].join(""));

      const gestoerte = Array.isArray(st.gestoerte) ? st.gestoerte : [];
      const stoerungRows = gestoerte.map((b) => `
        <tr>
          <td data-label="Quelle"><strong>${escapeHtml(b.name || b.quelle || "")}</strong><div class="adm-cell-sub">${escapeHtml(b.methode || ADM_DASH)}${b.kritisch ? " · Pflichtquelle" : ""}${b.laufzeitquelle ? " · Laufzeitquelle aus dem Profil" : ""}</div></td>
          <td data-label="Zustand">${admStoerungChip(b.klasse)}<div class="adm-cell-sub">${escapeHtml(b.erklaerung || "")}</div></td>
          <td data-label="Problem seit">${b.problemSeit ? escapeHtml(admDateTime(b.problemSeit)) : ADM_DASH}<div class="adm-cell-sub">${b.wiederholungen > 0 ? `${admNum(b.wiederholungen)}× in Folge` : ""}</div></td>
          <td data-label="Letzte Lieferung">${b.letzteLieferung ? escapeHtml(admDateTime(b.letzteLieferung)) : "noch nie geliefert"}<div class="adm-cell-sub">${b.letzterErfolg ? `letzter Erfolg: ${escapeHtml(admDateTime(b.letzterErfolg))}` : "noch nie erfolgreich abgerufen"}</div></td>
          <td data-label="Auswirkung">${escapeHtml(admWirkungText(b.wirkung))}<div class="adm-cell-sub">${escapeHtml(admMandatText(b.wirkung))}</div></td>
          <td data-label="Handlungsbedarf">${admStufeChip(b.stufe)}</td>
        </tr>`).join("");

      const paketLage = Array.isArray(st.paketLage) ? st.paketLage : [];
      const paketRows = paketLage.map((p) => `
        <tr>
          <td data-label="Paket"><strong>${escapeHtml(p.key || p.id || "")}</strong>${p.isBase ? `<div class="adm-cell-sub">Pflicht-Basispaket</div>` : ""}</td>
          <td data-label="Versorgung">${escapeHtml({
            versorgt: "versorgt",
            teilweise_geschwaecht: "teilweise geschwächt",
            ohne_funktionierenden_weg: "kein funktionierender Abrufweg",
            leer: "keine Abrufwege hinterlegt",
            unbestimmt: "nicht bestimmbar (nur inaktive/unbekannte Wege)"
          }[p.versorgung] || p.versorgung || "")}</td>
          <td data-label="Wege">${admNum(p.wege)}</td>
          <td data-label="Tragend">${admNum(p.wirksam)}</td>
          <td data-label="Gestört">${p.gestoert > 0 ? `<span class="adm-val-bad">${admNum(p.gestoert)}</span>` : admNum(p.gestoert)}</td>
        </tr>`).join("");

      const sw = st.schwellen || {};
      const schwellenNote = `Schwellen: ab ${admNum(sw.fehlerAbLaeufen)} Fehlläufen in Folge akut · ab ${admNum(sw.leerAbLaeufen)} Leerläufen „liefert keine Inhalte" · ab ${admNum(sw.instabilAbEpisoden)} getrennten Ausfällen „instabil" · veraltet nach ${admNum(sw.veraltetTage)} Tagen ohne Lieferung (oder dem beobachteten Rhythmus) · langsam ab ${admNum(sw.langsamMs)} ms.`;

      stoerungCards = `
        ${admCard("Erkannte Quellenstörungen", `Aus der tatsächlichen Laufhistorie der letzten ${admNum(st.fensterTage)} Tage (source_crawl_telemetry)`, stoerungTiles)}
        ${admCard("Störungen mit Auswirkung", "Akut zuerst — politische Versorgung vor technischem Detail",
          stoerungRows
            ? `${admTableShell("qw-stoerungen", ["Quelle", "Zustand", "Problem seit", "Letzte Lieferung", "Auswirkung", "Handlungsbedarf"], stoerungRows)}<p class="adm-note">${escapeHtml(schwellenNote)}</p><p class="adm-note">Übersprungene Läufe (geteilter Abrufweg) und zentrale Drosselung zählen bewusst <strong>nicht</strong> als Quellenfehler — sie haben die Quelle nie erreicht.</p>`
            : `${admEmpty("Keine erkannte Störung im Bewertungsfenster.")}<p class="adm-note">${escapeHtml(schwellenNote)}</p>`)}
        ${paketRows ? admCard("Betroffene Quellenpakete", "Nur Pakete, deren Versorgung nicht vollständig getragen wird",
          admTableShell("qw-paketlage", ["Paket", "Versorgung", "Wege", "Tragend", "Gestört"], paketRows)) : ""}`;
    }
  }

  // --- Punkt 18: Production-Inventur aller Quellenpakete --------------------
  // Eine Zeile je Paket: was ist es, laeuft es wirklich, was bringt es, wann kam
  // zuletzt etwas an, was ist kaputt. Die vollstaendige Fassung inklusive
  // Wegeliste liefert `node scripts/paket-inventur.js`.
  const pin = (src && src.paketInventur) || null;
  let inventurCard = "";
  if (pin) {
    const zs = (pin.summe && pin.summe.zustand) || {};
    const inventurTiles = admTiles([
      admTile("Gesund", admNum(zs.gesund), "vollständig eingeplant, störungsfrei, mit Ertrag"),
      admTile("Eingeschränkt", admNum(zs.eingeschraenkt), "liefert, aber nicht vollständig"),
      admTile("Ausgefallen", admNum(zs.ausgefallen), "sollte liefern, liefert nachweislich nicht"),
      admTile("Inaktiv", admNum(zs.inaktiv), "bewusst nicht in Betrieb"),
      admTile("Unbekannt", admNum(zs.unbekannt), "eingeplant, aber ohne belastbare Daten"),
      admTile("Abrufwege eingeplant", `${admNum(pin.summe && pin.summe.wegeEingeplant)} / ${admNum(pin.summe && pin.summe.abrufwege)}`, `${admNum(pin.summe && pin.summe.wegeDefekt)} defekt · ${admNum(pin.summe && pin.summe.wegeAusgeschlossen)} ausgeschlossen`)
    ].join(""));

    const inventurRows = (Array.isArray(pin.pakete) ? pin.pakete : []).map((p) => {
      const flagTexte = admPaketFlagTexte(p.flags);
      const aw = p.abrufwege || {};
      const be = (p.ertrag && p.ertrag.betriebszeitraum) || {};
      return `
        <tr>
          <td data-label="Paket"><strong>${escapeHtml(p.key || "")}</strong><div class="adm-cell-sub">${escapeHtml(p.name || "")}${p.istBasispaket ? " · Pflicht-Basispaket" : ""}</div></td>
          <td data-label="Zustand">${admPaketZustandChip(p.zustand)}<div class="adm-cell-sub">${escapeHtml(p.zustandGrund || "")}</div></td>
          <td data-label="Einordnung">${escapeHtml(p.ebene || ADM_DASH)}<div class="adm-cell-sub">${escapeHtml(p.region || ADM_DASH)} · DB ${escapeHtml(p.dbStatus || ADM_DASH)}</div></td>
          <td data-label="Abrufwege">${admNum(aw.eingeplant)} / ${admNum(aw.gesamt)}<div class="adm-cell-sub">${aw.defekt > 0 ? `<span class="adm-val-bad">${admNum(aw.defekt)} defekt</span> · ` : ""}${admNum(aw.ausgeschlossen)} ausgeschlossen${aw.gestoert > 0 ? ` · <span class="adm-val-bad">${admNum(aw.gestoert)} gestört</span>` : ""}</div></td>
          <td data-label="Aktivierung">${escapeHtml((p.aktivierung && p.aktivierung.paketAktivierung) || ADM_DASH)}<div class="adm-cell-sub">${admNum(p.aktivierung && p.aktivierung.refCount)} Mandat(e) · ${p.aktivierung && p.aktivierung.ausfuehrbar ? "ausführbar" : "nicht ausführbar"}</div></td>
          <td data-label="Ertrag">${admNum(be.neu)} neu<div class="adm-cell-sub">${admNum(be.gefunden)} gefunden · ${admNum(be.wegeMitLieferung)} Wege liefern</div></td>
          <td data-label="Letzte Lieferung">${p.letzteLieferung && p.letzteLieferung.at ? escapeHtml(admDateTime(p.letzteLieferung.at)) : "<strong>nie</strong>"}<div class="adm-cell-sub">${flagTexte.length ? escapeHtml(flagTexte.join(" · ")) : ""}</div></td>
        </tr>`;
    }).join("");

    const alter = pin.datenalter || {};
    const lauf = pin.letzterLauf;
    const inventurNoten = [
      alter.veraltet
        ? `<p class="adm-note adm-note--bad">${escapeHtml(alter.hinweis || "")}</p>`
        : `<p class="adm-note">${escapeHtml(alter.hinweis || "")}</p>`,
      lauf
        ? `<p class="adm-note">Letzter vollständiger Crawl-Lauf <strong>${escapeHtml(lauf.runId || "")}</strong> (${escapeHtml(admDateTime(lauf.endetAt))}, vor ${admNum(lauf.alterStunden)} h): ${admNum(lauf.quellenMitVersuch)} Quellen versucht, ${admNum(lauf.gefunden)} Dokumente gefunden, ${admNum(lauf.neu)} davon neu.</p>`
        : `<p class="adm-note adm-note--bad">${escapeHtml(pin.letzterLaufHinweis || "Kein vollständiger Crawl-Lauf im Betriebszeitraum.")}</p>`,
      pin.datengrundlage && pin.datengrundlage.landesmodule
        ? `<p class="adm-note">Landesmodule: ${escapeHtml(pin.datengrundlage.landesmodule.hinweis || "")}</p>`
        : "",
      `<p class="adm-note">„Aktiviert" heißt hier <strong>tatsächlich eingeplant und ausführbar</strong>, nicht „Datensatz vorhanden". Unbekannte Werte werden nie als gesund geführt. Vollständige Fassung inklusive Wegeliste: <code>node scripts/paket-inventur.js</code>.</p>`
    ].join("");

    inventurCard = admCard("Paket-Inventur", `Alle Quellenpakete aus dem echten Betrieb — Bewertungszeitraum ${admNum(pin.fensterTage)} Tage`,
      inventurRows
        ? `${inventurTiles}${admTableShell("qw-inventur", ["Paket", "Zustand", "Einordnung", "Abrufwege", "Aktivierung", "Ertrag", "Letzte Lieferung"], inventurRows)}${inventurNoten}`
        : `${admEmpty("Keine Quellenpakete in der relationalen Datenbank.")}${inventurNoten}`);
  }

  const abdeckung = src && src.abdeckung;
  const abdeckungLabels = { unbekannt: "Noch nicht verlässlich prüfbar", ohne_aktiven_bedarf: "Derzeit kein aktiver Bedarf", eingeschraenkt: "Lücken oder ungeprüfte Quellen", versorgung_belegt: "Versorgung in den geprüften Belegen bestätigt" };
  const pruefung = src && src.letzteAutomatischeAbdeckungspruefung;
  const abdeckungCard = admCard("Gleiche Regeln für die Quellenversorgung", "Für jedes Fachgebiet, jedes Bundesland und jede Partei gelten dieselben passenden Anforderungen.",
    !abdeckung ? admEmpty("Die Abdeckungsprüfung liegt noch nicht vor.") : `
      <p><strong>${escapeHtml(abdeckungLabels[abdeckung.status] || "Noch nicht verlässlich prüfbar")}</strong></p>
      ${abdeckung.summary ? `<p>${admNum(abdeckung.summary.errors)} Lücken mit Handlungsbedarf · ${admNum(abdeckung.summary.warnings)} Warnungen · ${admNum(abdeckung.summary.missingExpectedPackages)} noch fehlende Pakete im installierten Katalog.</p>` : ""}
      ${(abdeckung.findings || []).length ? admTableShell("qw-abdeckung", ["Bereich", "Befund", "Nächster Schritt"], abdeckung.findings.map((f) => `<tr><td>${escapeHtml(f.packageKey || f.sourceId || "Katalog")}</td><td>${escapeHtml(f.message)}</td><td>${escapeHtml(f.action)}</td></tr>`).join("")) : admEmpty("Keine einzelnen Befunde vorhanden; Prüfstatus und Grenzen beachten.")}
      ${abdeckung.summary?.omittedFindings ? `<p class="adm-note">${admNum(abdeckung.summary.omittedFindings)} weitere Hinweise sind in dieser Übersicht nicht einzeln aufgeführt.</p>` : ""}
      <p class="adm-note">${pruefung ? `Letzte automatische Prüfung im Quellenlauf: ${escapeHtml(admDateTime(pruefung.erhobenAm))} · ${escapeHtml(abdeckungLabels[pruefung.status] || "Unbekannt")}` : "Noch kein gespeicherter automatischer Prüflauf vorhanden."}</p>
      ${(abdeckung.limits || []).map((note) => `<p class="adm-note">${escapeHtml(note)}</p>`).join("")}`);

  const publisherList = (src && Array.isArray(src.herausgeber) ? src.herausgeber : []);
  const publisherRows = publisherList.map((p) => {
    const wege = Array.isArray(p.wege) ? p.wege : [];
    const worstTone = wege.some((w) => w.status === "broken") ? "bad" : wege.some((w) => w.status === "degraded" || w.status === "needs_review") ? "warn" : "ok";
    const inner = wege.map((w) => `
      <div class="adm-pub-path">
        <span class="adm-pub-path-name">${escapeHtml(w.name || w.id)}</span>
        <span class="adm-pub-path-method">${escapeHtml(w.methode || ADM_DASH)}</span>
        ${admSourceChip(w.status)}
        <span class="adm-cell-sub">letzter Erfolg: ${w.letzterErfolg ? escapeHtml(admDateTime(w.letzterErfolg)) : ADM_DASH}${w.fehlerserie > 0 ? ` · Fehlerserie ${admNum(w.fehlerserie)}` : ""}</span>
      </div>`).join("");
    return `<details class="adm-pub">
      <summary class="adm-pub-sum">${admChip(worstTone, "")} <span class="adm-pub-name">${escapeHtml(p.name)}</span> <span class="adm-cell-sub">${wege.length} ${wege.length === 1 ? "Abrufweg" : "Abrufwege"}${p.vertrauen ? ` · Vertrauen: ${escapeHtml(p.vertrauen)}` : ""}</span></summary>
      <div class="adm-pub-body">
        ${inner || admEmpty("Keine Abrufwege hinterlegt.")}
        <p class="adm-note">Dieser Block zeigt den <strong>konfigurierten</strong> Status. Das beobachtete Laufverhalten je Quelle wird aus <strong>source_crawl_telemetry</strong> abgeleitet und oben angezeigt.</p>
      </div>
    </details>`;
  }).join("");

  return `
    ${admStateHead(admQuellenState())}
    ${admEndpointNote("sources", "Quellenstatus konnte nicht geladen werden")}
    ${admEndpointNote("crawl", "Crawl-Statistik konnte nicht geladen werden")}
    ${src && !src.verfuegbar ? admCard("Quellen-Architektur", undefined, admEmpty(src.hinweis || "Relationale Quellen-Tabellen nicht erreichbar — keine erfundenen Kennzahlen.")) : `
    ${inventurCard}
    ${abdeckungCard}
    ${stoerungCards}
    ${admCard("Abrufwege nach Status", "Konfigurierter Status aus den relationalen Quellen-Tabellen (retrieval_paths.status) — nicht das beobachtete Laufverhalten", statusTiles)}
    ${admCard("Quellen-Architektur", undefined, archTiles)}
    ${admCard("Klumpenrisiko & Messläufe", "Google-News-Anteil aus crawlRuns.providerBreakdown", riskTiles)}
    ${admCard("Watchdog", "Externe Wächter (GitHub Actions) — Zustand aus den Workflow-Dateien gelesen", watchdogRows)}
    ${admCard("Problematische Abrufwege", "Defekte zuerst — mit konkreter Handlungsempfehlung",
      problemRows
        ? `${admTableShell("qw-problems", ["Abrufweg", "Methode", "Status", "Fehlerserie", "Letzter Erfolg", "Letzter Fehler", "Empfehlung"], problemRows)}<p class="adm-note">Status stammt aus der <strong>Quellen-Architektur</strong> (retrieval_paths). Wege mit <strong>Fehlerserie 0 und ohne letzten Erfolg/Fehler</strong> sind so konfiguriert, nicht beobachtet ausgefallen — der aktive Crawl kann davon abweichen (siehe Fehlerquote in „Klumpenrisiko & Messläufe").</p>`
        : admEmpty("Aktuell keine problematischen Abrufwege — alle Wege gesund oder archiviert."))}
    ${admCard("Quellendetail", "Herausgeber → Abrufwege", publisherRows || admEmpty("Keine Herausgeber hinterlegt."))}
    `}
  `;
}

function admSourceEmpfehlung(p) {
  // Beleg = tatsaechlicher Abruf-Verlauf: eine Fehlerserie, ein letzter Fehler
  // oder je ein letzter Erfolg. Ohne jeden Verlauf (Fehlerserie 0, kein letzter
  // Fehler, kein letzter Erfolg) darf NICHT "liefert nicht mehr" behauptet werden
  // — der Weg hat nie geliefert; der Status stammt aus der Konfiguration, nicht
  // aus einem beobachteten Ausfall (ehrliche Empfehlung statt Fehlalarm).
  const hatVerlauf = (Number(p.fehlerserie) || 0) > 0 || Boolean(p.letzterFehler) || Boolean(p.letzterErfolg);
  if (p.status === "broken") {
    return hatVerlauf
      ? "Reparieren oder ersetzen — liefert nicht mehr."
      : "Als defekt hinterlegt, aber ohne Abruf-Verlauf — Konfiguration/Aktivierung prüfen (kein beobachteter Ausfall).";
  }
  if (p.status === "degraded") return (Number(p.fehlerserie) || 0) >= 5 ? "Beobachten; bei anhaltender Fehlerserie ersetzen." : "Beobachten.";
  if (p.status === "needs_review") return "Manuell prüfen (neu oder auffällig).";
  if (p.status === "paused") return "Pausiert — bei Bedarf reaktivieren.";
  return "Keine Aktion nötig.";
}

// --- Shell --------------------------------------------------------------------
function admSectionLoadingState(section) {
  const keys = ADM_SECTION_ENDPOINTS[section] || [];
  const anyData = keys.some((k) => admData[k] !== undefined);
  const anyLoading = keys.some((k) => admLoading[k]);
  const allFailed = keys.length > 0 && keys.every((k) => admErrors[k] && admData[k] === undefined);
  return { anyData, anyLoading, allFailed };
}

function renderAdmSectionBody(section) {
  const st = admSectionLoadingState(section);
  if (!st.anyData && st.anyLoading) {
    return `<div class="skeleton-stack" aria-busy="true" aria-label="Admin-Daten werden geladen">
      <div class="skeleton skeleton-line short"></div>
      <div class="skeleton skeleton-card"></div>
      <div class="skeleton skeleton-card"></div>
    </div>`;
  }
  if (st.allFailed) {
    return `<section class="adm-card">
      <p class="adm-note adm-note--warn">Dieser Bereich konnte nicht geladen werden. ${escapeHtml(Object.values(admErrors)[0] || "")}</p>
      <button class="secondary-button" type="button" data-reload-admin>Neu laden</button>
    </section>`;
  }
  switch (section) {
    case "uebersicht": return renderAdmUebersicht();
    case "pipeline": return renderAdmPipeline();
    case "kosten": return renderAdmKosten();
    case "daten": return renderAdmDaten();
    case "nutzer": return renderAdmNutzer();
    case "system": return renderAdmSystem();
    case "quellen": return renderAdmQuellen();
    default: return renderAdmUebersicht();
  }
}

function renderAdminView() {
  if (userRole() !== "admin") return `<section class="page-intro"><h1 class="hero-title">Kein Zugriff.</h1></section>`;
  const sys = admData.overview && admData.overview.system;
  const version = sys && sys.deploy && (sys.deploy.commit || sys.deploy.version);
  const nav = ADMIN_SECTIONS.map((s) => `<button type="button" class="adm-nav-btn${admSection === s.id ? " is-active" : ""}" data-adm-section="${escapeAttribute(s.id)}">${escapeHtml(s.label)}</button>`).join("");
  return `
    <div class="adm">
      <header class="adm-header">
        <div class="adm-header-top">
          <div>
            <span class="eyebrow-line">Betrieb</span>
            <a href="/verwaltung/einfach/">← Zur Verwaltung</a>
            <h1 class="adm-title">Erweiterte Werkzeuge</h1>
            <p class="adm-subtitle">Betriebsinstrument — Zustand, Handlungsbedarf, Kosten und Sicherheit auf einen Blick.${version ? ` <span class="admin-version-tag" title="Laufende Deploy-Version${sys.deploy.environment ? ` · ${escapeAttribute(adminEnvLabel(sys.deploy.environment))}` : ""}">Version ${escapeHtml(version)}</span>` : ""}</p>
          </div>
          ${admSectionMeta(admSection)}
        </div>
        <nav class="adm-nav" aria-label="Admin-Bereiche">${nav}</nav>
      </header>
      <div class="adm-body">${renderAdmSectionBody(admSection)}</div>
    </div>
  `;
}

// --- Aktionen (Bindings) ------------------------------------------------------
// Wird aus bindActions() aufgerufen — render() bindet selbst; keine Doppel-Listener.
function bindAdmActions() {
  app.querySelectorAll("[data-adm-section]").forEach((btn) => {
    btn.addEventListener("click", () => {
      admSection = btn.dataset.admSection;
      render();
      try { window.scrollTo({ top: 0 }); } catch (_) {}
      ensureAdminSection(admSection);
    });
  });
  app.querySelectorAll("[data-adm-goto]").forEach((btn) => {
    btn.addEventListener("click", () => {
      admSection = btn.dataset.admGoto;
      render();
      try { window.scrollTo({ top: 0 }); } catch (_) {}
      ensureAdminSection(admSection);
    });
  });
  app.querySelectorAll("[data-adm-refresh]").forEach((btn) => {
    btn.addEventListener("click", () => { ensureAdminSection(admSection, { force: true }); });
  });
  app.querySelectorAll("[data-adm-retry]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = btn.dataset.admRetry;
      delete admErrors[key];
      render();
      await admFetchEndpoint(key, { force: true });
      admLoadedAt[admSection] = Date.now();
      render();
    });
  });
  app.querySelectorAll("[data-adm-load]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const key = btn.dataset.admLoad;
      btn.disabled = true;
      render();
      await admFetchEndpoint(key, { force: true });
      render();
    });
  });
  app.querySelectorAll("[data-adm-days]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const days = Number(btn.dataset.admDays);
      if (!Number.isFinite(days) || days === admCostDays) return;
      admCostDays = days;
      delete admData.costs; delete admData.costsPerUser;
      await ensureAdminSection("kosten");
    });
  });
  // Tabellen-Suche: nach dem Re-Render Fokus + Cursor wiederherstellen.
  app.querySelectorAll("[data-adm-search]").forEach((input) => {
    input.addEventListener("input", () => {
      const id = input.dataset.admSearch;
      admSearchTerms[id] = input.value;
      render();
      const next = app.querySelector(`[data-adm-search="${id}"]`);
      if (next) { next.focus(); try { next.setSelectionRange(next.value.length, next.value.length); } catch (_) {} }
    });
  });
  app.querySelectorAll("[data-adm-sort]").forEach((th) => {
    const activate = () => {
      const [id, key] = String(th.dataset.admSort || "").split(":");
      if (!id || !key) return;
      const cur = admSort[id];
      admSort[id] = cur && cur.key === key ? { key, dir: -cur.dir } : { key, dir: 1 };
      render();
    };
    th.addEventListener("click", activate);
    th.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
  });

  // DSGVO: Export (Download) + zweistufige Löschung (Mandats-ID tippen; der Server
  // verlangt zusätzlich confirm:"DELETE" — keine unsichere Client-Bestätigung allein).
  app.querySelectorAll("[data-privacy-export]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.privacyExport;
      btn.disabled = true;
      const prev = btn.textContent;
      btn.textContent = "Exportiert …";
      try {
        const res = await fetchWithTimeout(`/api/privacy/export?politicianId=${encodeURIComponent(pid)}`, {}, 60000);
        if (!res.ok) { showToast(`Export fehlgeschlagen (HTTP ${res.status})`); return; }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `helmut-auskunft-${pid}-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showToast("Auskunft exportiert (Audit-Eintrag geschrieben).");
      } catch (_) {
        showToast("Export fehlgeschlagen (Netzwerk/Timeout).");
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    });
  });
  app.querySelectorAll("[data-privacy-delete-start]").forEach((btn) => {
    btn.addEventListener("click", () => {
      admPrivacyConfirm = { politicianId: btn.dataset.privacyDeleteStart };
      render();
    });
  });
  app.querySelectorAll("[data-privacy-delete-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => { admPrivacyConfirm = null; render(); });
  });
  // Nutzer loeschen: dezenter Start-Button oeffnet eine Bestaetigung mit Name/
  // E-Mail/Sessions-Hinweis; erst der explizite Bestaetigen-Klick loest die
  // DELETE-Anfrage aus. Bei Fehlern bleibt die Karte offen, keine Erfolgsmeldung.
  app.querySelectorAll("[data-user-delete-start]").forEach((btn) => {
    btn.addEventListener("click", () => {
      admUserDeleteConfirm = { userId: btn.dataset.userDeleteStart };
      render();
    });
  });
  app.querySelectorAll("[data-user-delete-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => { admUserDeleteConfirm = null; render(); });
  });
  app.querySelectorAll("[data-user-delete-confirm]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const userId = btn.dataset.userDeleteConfirm;
      const err = app.querySelector(`[data-user-delete-error="${userId}"]`);
      if (err) err.textContent = "";
      btn.disabled = true;
      try {
        const res = await apiSend("DELETE", `/api/admin/users/${encodeURIComponent(userId)}?${apiScopeQuery()}`);
        if (!res.ok || !res.json || res.json.ok !== true) {
          if (err) err.textContent = (res.json && res.json.error) || `Löschen fehlgeschlagen (HTTP ${res.status}).`;
          btn.disabled = false;
          return;
        }
        admUserDeleteConfirm = null;
        expandedAdminUsers.delete(userId);
        await admAfterMutation();
        showToast("Nutzer gelöscht.");
      } catch (_) {
        if (err) err.textContent = "Netzwerkfehler — Zustand unklar, bitte prüfen.";
        btn.disabled = false;
      }
    });
  });
  app.querySelectorAll("[data-privacy-delete-run]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.privacyDeleteRun;
      const input = app.querySelector(`[data-privacy-confirm-input="${pid}"]`);
      const err = app.querySelector(`[data-privacy-error="${pid}"]`);
      if (err) err.textContent = "";
      if (!input || input.value.trim() !== pid) {
        if (err) err.textContent = "Die eingegebene Mandats-ID stimmt nicht überein — es wurde nichts gelöscht.";
        return;
      }
      btn.disabled = true;
      try {
        const res = await apiSend("POST", `/api/privacy/delete?politicianId=${encodeURIComponent(pid)}`, { confirm: "DELETE" });
        if (res.ok && res.json && res.json.ok) {
          showToast("Mandatsdaten gelöscht — Audit-Eintrag geschrieben.");
        } else if (res.ok && res.json && res.json.ok === false) {
          showToast(privacyDeleteStatus(res.json) || "Löschung TEILWEISE fehlgeschlagen — bitte Audit-Log prüfen.");
        } else {
          if (err) err.textContent = (res.json && res.json.error) || `Löschung fehlgeschlagen (HTTP ${res.status}).`;
          btn.disabled = false;
          return;
        }
        admPrivacyConfirm = null;
        await admAfterMutation(["overview", "customers", "audit", "feedback", "daily"]);
      } catch (_) {
        if (err) err.textContent = "Netzwerkfehler — Zustand unklar, bitte Audit-Log prüfen.";
        btn.disabled = false;
      }
    });
  });

  // KO-Enrichment-Backfill: Dry-Run per GET (gefahrlos), Ausführung per POST nach
  // ausdrücklicher Bestätigung.
  app.querySelectorAll("[data-adm-backfill]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.admBackfill;
      if (mode === "execute") {
        if (!window.confirm("KO-Anreicherung wirklich AUSFÜHREN? Das schreibt in den Bestand und kann KI-Kosten verursachen. Vorher Dry-Run prüfen.")) return;
      }
      admBackfillState = { busy: true, mode };
      render();
      try {
        const res = mode === "execute"
          ? await apiSend("POST", `/api/admin/ko-enrichment-backfill?execute=1&${apiScopeQuery()}`, {})
          : await (async () => { const r = await fetchWithTimeout(`/api/admin/ko-enrichment-backfill?${apiScopeQuery()}`, {}, 120000); return { ok: r.ok, status: r.status, json: await r.json().catch(() => null) }; })();
        admBackfillState = { busy: false, mode, result: res.json || { fehler: `HTTP ${res.status}` } };
      } catch (_) {
        admBackfillState = { busy: false, mode, result: { fehler: "Zeitüberschreitung oder Netzwerkfehler" } };
      }
      render();
    });
  });
}


// F. System und Sicherheit: Deploy-Identität, Dienste, Secrets-STATUS (nur ja/nein,
// keine Werte), Admin-Zugriff — plus Logs (Letzte Fehler & Audit) eingeklappt.
// Konfigurations-Diagnose (System & Sicherheit): zeigt AUSSCHLIESSLICH die vom Server
// gelieferte feste 7er-Whitelist nicht geheimer Helmut-Modus-/Limit-Variablen
// (sys.helmutConfig aus /api/admin/overview, admin-gegatet). Keine Schluessel/Tokens —
// der Server liefert strukturell nichts anderes. Ruhig und kompakt, kein Aktions-Button.
function renderAdminConfigDiagnose(sys) {
  const rows = Array.isArray(sys && sys.helmutConfig) ? sys.helmutConfig : [];
  if (!rows.length) return "";
  return `
    <div class="admin-card">
      <div class="admin-sys-grid">
        <div class="admin-sys-item"><span class="admin-sys-key">Helmut-Konfiguration${adminInfo("Diagnose der sieben nicht geheimen Modus-/Limit-Variablen — z. B. um vor einer Änderung des Tageslimits den bisherigen Wert (Rollback) abzulesen. Schlüssel/Tokens erscheinen hier nie.")}</span><span class="admin-sys-val">Umgebung: ${escapeHtml(adminEnvLabel(sys.deploy?.environment))}</span></div>
        ${rows.map((r) => {
          const quelle = r.quelle === "env" ? "Env" : r.quelle === "datei" ? "Datei-Flag" : "Default";
          const wirksam = r.wirksam != null ? r.wirksam : null;
          return `
        <div class="admin-sys-item">
          <span class="admin-sys-key">${escapeHtml(r.name)}</span>
          <span class="admin-sys-val" title="Quelle: ${escapeAttribute(quelle)} · Code-Default: ${escapeAttribute(r.codeDefault || "")}">${wirksam != null
            ? `${escapeHtml(wirksam)} <small>(${escapeHtml(quelle)})</small>`
            : `<span class="ds-unavail">nicht gesetzt → wirksam: ${escapeHtml(r.codeDefault || "")}</span>`}</span>
        </div>`;
        }).join("")}
      </div>
      <p class="admin-sys-note">Feste Whitelist — andere Umgebungsvariablen sind hier grundsätzlich nicht abrufbar.</p>
    </div>`;
}

function renderAdminSystemBody(sys, data, ds, errors, audit) {
  const ki = ds && ds.global && ds.global.kiStatus && ds.global.kiStatus.available !== false ? ds.global.kiStatus : null;
  const jaNein = (b) => b ? `<span class="ds-ok">Gesetzt</span>` : `<span class="ds-bad">Fehlt</span>`;
  const secretsRows = ki ? `
      <div class="admin-sys-item"><span class="admin-sys-key">KI-Schlüssel</span><span class="admin-sys-val">${jaNein(ki.azureKeyGesetzt)}</span></div>
      <div class="admin-sys-item"><span class="admin-sys-key">KI-Endpoint</span><span class="admin-sys-val">${jaNein(ki.azureEndpointGesetzt)}</span></div>` : "";
  return `
    <div class="admin-card">
      <div class="admin-sys-grid">
        <div class="admin-sys-item"><span class="admin-sys-key">Version${adminInfo("Version")}</span><span class="admin-sys-val" title="Laufende Deploy-Version (Commit)">${escapeHtml(sys.deploy?.commit || sys.deploy?.version || "—")}</span></div>
        <div class="admin-sys-item"><span class="admin-sys-key">Umgebung</span><span class="admin-sys-val">${escapeHtml(adminEnvLabel(sys.deploy?.environment))}</span></div>
        ${sys.deploy?.branch ? `<div class="admin-sys-item"><span class="admin-sys-key">Branch</span><span class="admin-sys-val">${escapeHtml(sys.deploy.branch)}</span></div>` : ""}
        <div class="admin-sys-item"><span class="admin-sys-key">Datenstand</span><span class="admin-sys-val" title="Zeitpunkt dieser Admin-Auswertung">${escapeHtml(data.generatedAt ? dsDateLabel(data.generatedAt) : "—")}</span></div>
        <div class="admin-sys-item"><span class="admin-sys-key">Speicher</span><span class="admin-sys-val">${escapeHtml(sys.storage?.backend || "?")}${sys.storage?.supabaseConfigured ? " ✓" : ""}</span></div>
        <div class="admin-sys-item"><span class="admin-sys-key">AI</span><span class="admin-sys-val">${sys.ai?.enabled ? "Aktiv" : "Aus"}</span></div>
        <div class="admin-sys-item"><span class="admin-sys-key">Modell</span><span class="admin-sys-val">${escapeHtml(sys.ai?.model || "—")}</span></div>
        <div class="admin-sys-item"><span class="admin-sys-key">Push</span><span class="admin-sys-val">${sys.push?.enabled ? "Aktiv" : "Aus"}</span></div>
        <div class="admin-sys-item"><span class="admin-sys-key">Admin-Zugriff</span><span class="admin-sys-val">${sys.authMode ? "Rollen-geschützt" : "Pilot-Code"}</span></div>
        <div class="admin-sys-item"><span class="admin-sys-key">Briefings</span><span class="admin-sys-val">${escapeHtml(String(sys.store?.briefings?.total ?? "—"))}</span></div>
        ${secretsRows}
      </div>
      <p class="admin-sys-note">Secrets werden nur als Status angezeigt (gesetzt/fehlt) — nie im Klartext.</p>
    </div>
    ${renderAdminConfigDiagnose(sys)}
    ${adminDetails("Logs anzeigen (Letzte Fehler & Audit)", `
      <div class="admin-bottom-row">
        <div class="admin-card">
          <h2 class="admin-section-title">Letzte Fehler</h2>
          <div class="admin-log-list">
            ${errors.length ? errors.map((entry) => `<p class="admin-log-line"><small>${escapeHtml(formatBriefingDate(entry.createdAt))}</small> [${escapeHtml(entry.scope || "")}] ${escapeHtml(entry.message || "")}</p>`).join("") : `<p class="empty-state">Keine Fehler protokolliert.</p>`}
          </div>
        </div>
        <div class="admin-card">
          <h2 class="admin-section-title">Audit-Log</h2>
          <div class="admin-log-list">
            ${audit.length ? audit.map((entry) => `<p class="admin-log-line"><small>${escapeHtml(formatBriefingDate(entry.createdAt))}</small> ${escapeHtml(entry.action || "")}${entry.actorEmail ? ` · ${escapeHtml(entry.actorEmail)}` : ""}${entry.politicianId ? ` · ${escapeHtml(entry.politicianId)}` : ""}</p>`).join("") : `<p class="empty-state">Noch keine Ereignisse.</p>`}
          </div>
        </div>
      </div>`)}`;
}

// Loesch-Bereich am Ende der Nutzerkarte: dezenter Ghost-Button, der erst nach
// ausdruecklicher Bestaetigung (Name/E-Mail/Sessions-Hinweis) die Loeschung
// ausloest. Administratoren bekommen diese Aktion nicht angeboten (Schutzregel
// "Andere Administratoren duerfen vorerst nicht ueber diesen Button geloescht
// werden" — betrifft auch den eigenen Account, der ohnehin immer Rolle admin hat).
function renderAdminUserDeleteSection(user) {
  if (user.role === "admin") return "";
  const confirming = admUserDeleteConfirm && admUserDeleteConfirm.userId === user.id;
  const confirmPanel = confirming ? `
    <div class="adm-danger-confirm">
      <p class="adm-danger-text">Nutzer wirklich löschen?<br />
        <strong>${escapeHtml(user.name || "")}</strong> · ${escapeHtml(user.email || "")}<br />
        Der Zugang und alle Sitzungen dieser Person werden entfernt und sie kann sich danach nicht mehr anmelden.</p>
      <div class="admin-inline-form">
        <button type="button" class="adm-danger-btn" data-user-delete-confirm="${escapeAttribute(user.id)}">Endgültig löschen</button>
        <button type="button" class="account-logout" data-user-delete-cancel>Abbrechen</button>
      </div>
      <small class="admin-form-error" data-user-delete-error="${escapeAttribute(user.id)}"></small>
    </div>` : "";
  return `
    <div class="admin-user-delete-section">
      <button type="button" class="adm-danger-btn adm-danger-btn--ghost" data-user-delete-start="${escapeAttribute(user.id)}">Nutzer löschen</button>
      ${confirmPanel}
    </div>`;
}

// Aufklappbares Bearbeiten-Panel je Nutzer: Status + Kundenfelder. Speichert
// additiv via PATCH /api/admin/users/:id mit { status, customer }.
function renderAdminUserEditRow(user, status, feedbackCount = 0) {
  const c = user.customer || {};
  // "eingeladen" ist ein System-Status (Invite-Flow) — nicht manuell setzbar,
  // nur anzeigen, wenn er der aktuelle Zustand ist (der Server lehnt ihn sonst ab).
  const statusSelect = USER_STATUS_OPTIONS
    .filter(([value]) => value !== "eingeladen" || value === status)
    .map(([value, label]) => `<option value="${value}" ${value === status ? "selected" : ""}>${escapeHtml(label)}</option>`)
    .join("");
  const paymentSelect = PAYMENT_STATUS_OPTIONS
    .map(([value, label]) => `<option value="${value}" ${value === (c.paymentStatus || "none") ? "selected" : ""}>${escapeHtml(label)}</option>`)
    .join("");
  const activity = `
    <div class="admin-activity">
      <span class="admin-subsection-label">Aktivität</span>
      <div class="admin-activity-grid">
        <div class="admin-activity-item"><span class="admin-activity-num">${Number(user.openCount) || 0}</span><span class="admin-activity-lbl">App-Öffnungen</span></div>
        <div class="admin-activity-item"><span class="admin-activity-num">${Number(user.loginCount) || 0}</span><span class="admin-activity-lbl">Logins</span></div>
        <div class="admin-activity-item"><span class="admin-activity-num">${Number(feedbackCount) || 0}</span><span class="admin-activity-lbl">Feedback</span></div>
        <div class="admin-activity-item"><span class="admin-activity-num-sm">${escapeHtml(formatLastLogin(user.lastSeenAt || user.lastLoginAt))}</span><span class="admin-activity-lbl">Zuletzt aktiv</span></div>
      </div>
    </div>`;
  return `
    <tr class="admin-edit-row">
      <td colspan="7">
        ${activity}
        <form class="admin-customer-form" data-customer-form="${escapeAttribute(user.id)}">
          <div class="admin-customer-grid">
            <label class="admin-cust-field">
              <span>Status</span>
              <select name="status">${statusSelect}</select>
            </label>
            <label class="admin-cust-field">
              <span>Zahlungsstatus</span>
              <select name="paymentStatus">${paymentSelect}</select>
            </label>
            <label class="admin-cust-field">
              <span>Preis pro Monat (€)</span>
              <input name="pricePerMonth" type="number" min="0" step="1" value="${c.pricePerMonth ?? ""}" placeholder="z. B. 49" />
            </label>
            <label class="admin-cust-field">
              <span>Startdatum</span>
              <input name="startDate" type="date" value="${c.startDate ? escapeAttribute(c.startDate.slice(0, 10)) : ""}" />
            </label>
            <label class="admin-cust-field">
              <span>Testphase bis</span>
              <input name="trialUntil" type="date" value="${c.trialUntil ? escapeAttribute(c.trialUntil.slice(0, 10)) : ""}" />
            </label>
            <label class="admin-cust-field">
              <span>Nächste Rechnung</span>
              <input name="nextInvoice" type="date" value="${c.nextInvoice ? escapeAttribute(c.nextInvoice.slice(0, 10)) : ""}" />
            </label>
          </div>
          <label class="admin-cust-field admin-cust-field--wide">
            <span>Interne Notiz</span>
            <textarea name="internalNote" rows="2" placeholder="Nur intern sichtbar">${escapeHtml(c.internalNote || "")}</textarea>
          </label>
          <div class="admin-customer-foot">
            <button class="primary-button" type="submit">Speichern</button>
            <small class="admin-form-error" data-customer-error="${escapeAttribute(user.id)}"></small>
          </div>
        </form>
        ${renderAdminUserDeleteSection(user)}
      </td>
    </tr>`;
}

function dsUnavailText(note) {
  const n = String(note || "").toLowerCase();
  if (/n(ae|ä)chst/.test(n)) return "Ab nächstem Lauf verfügbar";
  if (/supabase|v3-store|datenspeicher/.test(n)) return "Nur mit aktivem Datenspeicher";
  if (/laufzeit|mit daten/.test(n)) return "Noch nicht verfügbar";
  return "Nicht sicher ermittelbar";
}

// Wert sicher formatieren: NIE ein rohes Objekt ausgeben. Zahl -> Zahl,
// {available:false,note} -> verständlicher Hinweis, sonst "–".
function dsFmt(v) {
  if (v && typeof v === "object") {
    if (v.available === false) return `<span class="ds-unavail" title="${escapeHtml(v.note || "")}">${escapeHtml(dsUnavailText(v.note))}</span>`;
    if (typeof v.value === "number" || typeof v.value === "string") return escapeHtml(String(v.value));
    return `<span class="ds-unavail">Noch nicht verfügbar</span>`;
  }
  if (v === null || v === undefined) return "–";
  if (typeof v === "number") return escapeHtml(String(v));
  return escapeHtml(String(v));
}

// Numerische Koerzierung fuer Vergleiche/Guards (finite Zahl oder 0). Pendant zum
// gleichnamigen Server-Helfer; im Client zuvor versehentlich genutzt, aber nicht definiert.
function dsNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

function dsRow(label, valueHtml) {
  return `<div class="ds-row"><span class="ds-row-label">${escapeHtml(label)}</span><span class="ds-row-value">${valueHtml}</span></div>`;
}

// Quellen nach Kategorie: echte Kategorie-Map -> Chips; sonst verständlicher Hinweis
// (verhindert das Rendern des rohen {value,available,note}-Objekts).
function dsCategories(nk) {
  if (!nk || typeof nk !== "object") return dsFmt(nk);
  if (nk.available === false) return `<span class="ds-unavail" title="${escapeHtml(nk.note || "")}">Ab nächstem Crawl-Lauf verfügbar</span>`;
  const parts = Object.entries(nk)
    .filter(([k]) => !["value", "available", "note"].includes(k))
    .map(([k, o]) => {
      const n = (o && typeof o === "object") ? (o.checked ?? o.count ?? o.value ?? o) : o;
      return `<span class="ds-chip">${escapeHtml(k)}<b>${dsFmt(n)}</b></span>`;
    });
  return parts.length ? `<div class="ds-chips">${parts.join("")}</div>` : `<span class="ds-unavail">Ab nächstem Crawl-Lauf verfügbar</span>`;
}

function dsCost(c) {
  if (!c || typeof c !== "object") return `<span class="ds-unavail">Keine Daten heute</span>`;
  if (c.estimatedUsd != null) return `$${escapeHtml(String(c.estimatedUsd))}${c.calls ? ` · ${escapeHtml(String(c.calls))} Calls` : ""}`;
  if (c.calls) return `${escapeHtml(String(c.calls))} Calls · <span class="ds-unavail" title="${escapeHtml(c.note || "")}">Kosten nicht ermittelbar</span>`;
  return `<span class="ds-unavail">Keine Daten heute</span>`;
}

function dsDateLabel(iso) {
  if (!iso) return "–";
  try { return new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch (_) { return escapeHtml(String(iso)); }
}

// scope: "all" (Default) | "global" (nur Motor-Karte, ohne Pro-Account) | "accounts"
// (nur die Pro-Account-Detailkarten). Rein zur Gliederung — Pro-Account steckt jetzt
// verdichtet im Profile-Bereich, die großen Karten nur noch in dessen Detailansicht.
// Mehrmandantenfaehigkeit Phase 4: Profilkarte im Admin-Datenstatus. Zeigt den
// klaren Validierungszustand (Phase 5), fehlende Pflichtfelder, ob das Profil
// technisch/fachlich versorgt wird, das KI-Budget — plus Aktionen (Testbriefing,
// Bearbeiten, Aktiv/Inaktiv). Rein additiv; die Handler sind in bindAdminEvents.
function dsBudgetLabel(cent) {
  if (cent == null) return `<span class="ds-sub">Standard</span>`;
  const eur = (Number(cent) / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${eur} €`;
}
// Klarer Versorgungs-Satz in einfacher Sprache (Anforderung Phase 4: technisch
// versorgt? fachlich dünn? leer?). Kein Fachjargon.
function dsSupplyLabel(a, val) {
  if (val && val.deaktiviert) return `<span class="ds-bad">Deaktiviert — erhält nichts</span>`;
  if (val && val.zustand === "fehlerhaft") return `<span class="ds-bad">Fehlerhaft — bitte korrigieren</span>`;
  if (val && val.zustand === "nicht_bereit") return `<span class="ds-bad">Profil leer — noch nicht nutzbar</span>`;
  const points = Number(a.briefingPunkte || 0) + Number(a.lageVorgaenge || 0);
  if (points === 0) return `<span class="ds-warn">Technisch versorgt, aber aktuell ohne passende Vorgänge (dünne Lage)</span>`;
  if (points < 5) return `<span class="ds-warn">Fachlich dünn versorgt (${points} Vorgänge)</span>`;
  return `<span class="ds-ok">Gut versorgt (${points} Vorgänge)</span>`;
}
function dsStateBadge(val) {
  const cls = { vollstaendig: "ok", teilweise: "warn", nicht_bereit: "bad", fehlerhaft: "bad", deaktiviert: "bad" }[val && val.zustand] || "sub";
  return `<span class="ds-state ds-state--${cls}">${escapeHtml((val && val.zustandLabel) || "–")}</span>`;
}
function renderAdminProfileCard(a, profilLabel) {
  const comp = a.profilVollstaendigkeit || {};
  const val = a.validierung || {};
  const missing = Array.isArray(val.fehlendePflichtfelder) && val.fehlendePflichtfelder.length
    ? val.fehlendePflichtfelder
    : (Array.isArray(comp.fehlendePflichtfelder) ? comp.fehlendePflichtfelder : []);
  const kontoBadge = a.kontoTyp ? `<span class="ds-badge ds-badge--${escapeHtml(String(a.kontoTyp).toLowerCase())}">${escapeHtml(a.kontoTyp)}</span>` : "";
  const budget = a.kiBudget || {};
  const pid = escapeHtml(a.politicianId || "");
  const aktiv = a.aktiv !== false;
  return `
    <div class="ds-account-card" data-profile-card="${pid}">
      <div class="ds-account-head">
        <span class="ds-account-name">${escapeHtml(a.name || a.politicianId || "")}</span>
        ${kontoBadge}
        ${dsStateBadge(val)}
      </div>
      ${dsRow("Versorgung", dsSupplyLabel(a, val))}
      ${dsRow("Profil", `${escapeHtml(profilLabel[comp.level] || comp.level || "–")}${a.personalisierungEingeschraenkt ? ` <span class="ds-warn">· Personalisierung eingeschränkt</span>` : ""}`)}
      ${missing.length ? dsRow("Fehlende Pflichtfelder", `<span class="ds-warn">${missing.map(escapeHtml).join(", ")}</span>`) : ""}
      ${dsRow("Onboarding", escapeHtml({ neu: "Neu", in_bearbeitung: "In Bearbeitung", abgeschlossen: "Abgeschlossen" }[a.onboardingStatus] || a.onboardingStatus || "–"))}
      ${dsRow("Aktiv", aktiv ? `<span class="ds-ok">Ja</span>` : `<span class="ds-bad">Nein (deaktiviert)</span>`)}
      ${dsRow("Briefing-Punkte", dsFmt(a.briefingPunkte))}
      ${dsRow("Lage-Vorgänge", dsFmt(a.lageVorgaenge))}
      ${dsRow("Radar Chancen", dsFmt(a.radarChancen))}
      ${dsRow("Radar Risiken", dsFmt(a.radarRisiken))}
      ${dsRow("KI-Budget/Tag", dsBudgetLabel(budget.taeglichCent))}
      ${dsRow("KI-Budget/Monat", dsBudgetLabel(budget.monatlichCent))}
      ${dsRow("KI-Kosten heute", dsCost(a.kiKosten))}
      <div class="ds-account-actions">
        <button type="button" class="ghost-button ds-mini-btn" data-profile-test-briefing="${pid}">Testbriefing</button>
        <button type="button" class="ghost-button ds-mini-btn" data-profile-edit="${pid}">Bearbeiten</button>
        <button type="button" class="ghost-button ds-mini-btn" data-profile-toggle-active="${pid}" data-active="${aktiv ? "1" : "0"}">${aktiv ? "Deaktivieren" : "Aktivieren"}</button>
      </div>
      <div class="ds-profile-editor" data-profile-editor="${pid}" hidden>
        <div class="ds-editor-grid">
          <label class="ds-editor-field"><span>KI-Budget/Tag (€, 0 = Standard)</span><input type="number" min="0" step="0.01" data-edit-field="aiBudgetDailyEur" value="${budget.taeglichCent != null ? (Number(budget.taeglichCent) / 100).toFixed(2) : ""}" /></label>
          <label class="ds-editor-field"><span>KI-Budget/Monat (€, 0 = Standard)</span><input type="number" min="0" step="0.01" data-edit-field="aiBudgetMonthlyEur" value="${budget.monatlichCent != null ? (Number(budget.monatlichCent) / 100).toFixed(2) : ""}" /></label>
          <label class="ds-editor-field"><span>Onboarding-Status</span>
            <select data-edit-field="onboardingStatus">
              <option value="neu"${a.onboardingStatus === "neu" ? " selected" : ""}>Neu</option>
              <option value="in_bearbeitung"${a.onboardingStatus === "in_bearbeitung" ? " selected" : ""}>In Bearbeitung</option>
              <option value="abgeschlossen"${a.onboardingStatus === "abgeschlossen" ? " selected" : ""}>Abgeschlossen</option>
            </select>
          </label>
        </div>
        <div class="ds-editor-foot">
          <button type="button" class="primary-button ds-mini-btn" data-profile-save="${pid}">Speichern</button>
          <small class="ds-editor-msg" data-profile-msg="${pid}"></small>
        </div>
      </div>
    </div>`;
}

function renderAdminDataStatus(ds, scope = "all") {
  if (!ds || !ds.global) {
    return `<section class="ds-status"><h2 class="admin-section-title">Datenstatus (intern)</h2>
      <p class="ds-note">Datenstatus derzeit nicht verfügbar.</p></section>`;
  }
  const g = ds.global;
  const ampelLabel = { gruen: "GRÜN", gelb: "GELB", rot: "ROT" };
  const pill = (a) => `<span class="ds-ampel ds-ampel--${escapeHtml(String(a || "unbekannt"))}">${ampelLabel[a] || "?"}</span>`;
  const profilLabel = { full: "Vollständig", restricted: "Eingeschränkt", empty: "Kein Profil" };

  const morning = g.morgenstatus0730 || {};
  const err = g.letzterFehler;

  const errorCard = (err || g.kiAnalyseFehler) ? `
    <div class="ds-error">
      <div class="ds-error-head">${escapeHtml((err && err.headline) || "KI-Analyse fehlgeschlagen")}</div>
      ${err && err.reason ? `<div class="ds-error-reason">Grund: ${escapeHtml(err.reason)}</div>` : ""}
      <div class="ds-error-meta">${err && err.when ? dsDateLabel(err.when) : ""}${err && err.scope ? ` · ${escapeHtml(err.scope)}` : ""}</div>
      ${err && err.detail ? `<details class="ds-error-detail"><summary>Technische Details</summary><code>${escapeHtml(err.detail)}</code></details>` : ""}
    </div>` : "";

  // Interner KI-Status (nur Admin, keine Secrets): Anbieter + Env-Flags (ja/nein) +
  // Fehler/Erfolg aus dem vorhandenen llm_usage-Log. Keine Keys/Endpoints/Werte.
  const ki = g.kiStatus && g.kiStatus.available !== false ? g.kiStatus : null;
  const kiJaNein = (b) => b ? `<span class="ds-ok">Ja</span>` : `<span class="ds-bad">Nein</span>`;
  const kiAnbieter = { azure: "Azure OpenAI", openai: "OpenAI", "nicht-konfiguriert": "Nicht konfiguriert" };
  const kiCard = ki ? `
    <div class="ds-card">
      <div class="ds-card-title">KI-Status (intern)</div>
      ${dsRow("Anbieter aktiv", `<strong>${escapeHtml(kiAnbieter[ki.anbieter] || ki.anbieter || "?")}</strong>`)}
      ${dsRow("Azure Key gesetzt", kiJaNein(ki.azureKeyGesetzt))}
      ${dsRow("Azure Endpoint gesetzt", kiJaNein(ki.azureEndpointGesetzt))}
      ${dsRow("Azure Deployment gesetzt", kiJaNein(ki.azureDeploymentGesetzt))}
      ${dsRow("Erwartetes Azure Deployment", ki.azureDeploymentName ? `<code>${escapeHtml(ki.azureDeploymentName)}</code>` : `<span class="ds-sub">– (nicht gesetzt)</span>`)}
      ${dsRow("Erfolgreiche KI-Calls heute", dsFmt(ki.heute && ki.heute.erfolgreich))}
      ${dsRow("Fehlgeschlagene KI-Calls heute", ki.heute && Number(ki.heute.fehlgeschlagen) > 0 ? `<span class="ds-bad">${dsFmt(ki.heute.fehlgeschlagen)}</span>` : dsFmt(ki.heute && ki.heute.fehlgeschlagen))}
      ${dsRow("Letzter erfolgreicher KI-Call", ki.letzterErfolg && ki.letzterErfolg.when ? dsDateLabel(ki.letzterErfolg.when) : `<span class="ds-sub">–</span>`)}
      ${dsRow("Letzter KI-Fehler", ki.letzterFehler ? `<span class="ds-bad">${escapeHtml(ki.letzterFehler.grund || "Fehler")}</span>${ki.letzterFehler.when ? ` <span class="ds-sub">· ${dsDateLabel(ki.letzterFehler.when)}</span>` : ""}` : `<span class="ds-ok">Keiner</span>`)}
      ${ki.hinweis ? `<div class="ds-error ds-error--hint"><div class="ds-error-reason">${escapeHtml(ki.hinweis)}</div></div>` : ""}
    </div>` : "";

  const globalCard = `
    <div class="ds-card">
      <div class="ds-card-title">Datenmotor heute</div>
      ${dsRow("Letzter Lauf", dsDateLabel(g.letzterLauf))}
      ${dsRow("Morgenstatus 7:30", morning.ok ? `<span class="ds-ok">Brauchbarer Stand</span>` : `<span class="ds-bad">Nicht ok</span>${morning.note ? ` <span class="ds-sub">(${escapeHtml(morning.note)})</span>` : ""}`)}
      ${dsRow("Geprüfte Quellen", dsFmt(g.quellen && g.quellen.geprueft))}
      ${dsRow("Erfolgreiche Quellen", dsFmt(g.quellen && g.quellen.erfolgreich))}
      ${dsRow("Fehlgeschlagene Quellen", dsFmt(g.quellen && g.quellen.fehlgeschlagen))}
      ${dsRow("Rohdokumente geladen", dsFmt(g.dokumente && g.dokumente.geladen))}
      ${dsRow("Neue Dokumente", dsFmt(g.dokumente && g.dokumente.neu))}
      ${dsRow("Verworfene Dokumente", dsFmt(g.dokumente && g.dokumente.verworfen))}
      ${dsRow("Duplikate", dsFmt(g.dokumente && g.dokumente.duplikate))}
      ${dsRow("Quarantänierte Dokumente", dsFmt(g.dokumente && g.dokumente.quarantaeniert))}
      ${dsRow("Erzeugte Vorgänge", dsFmt(g.vorgaenge && g.vorgaenge.erzeugt))}
      ${dsRow("Analysierte Vorgänge", dsFmt(g.vorgaenge && g.vorgaenge.analysiert))}
      ${dsRow("Vorgänge mit Mandatsbezug", dsFmt(g.vorgaenge && g.vorgaenge.mitMandatsbezug))}
      ${dsRow("Vorgänge mit Empfehlung", dsFmt(g.vorgaenge && g.vorgaenge.mitEmpfehlung))}
      ${dsRow("Lage-Vorgänge (gesamt)", dsFmt(g.lage && g.lage.vorgaengeGesamt))}
      ${dsRow("Radar Chancen", dsFmt(g.radar && g.radar.chancen))}
      ${dsRow("Radar Risiken", dsFmt(g.radar && g.radar.risiken))}
      ${dsRow("Briefing-Punkte (gesamt)", dsFmt(g.briefing && g.briefing.punkteGesamt))}
      ${dsRow("Briefing sichtbar bei Accounts", dsFmt(g.briefing && g.briefing.sichtbarBeiAccounts))}
      ${dsRow("Accounts ohne Briefing", dsFmt(g.briefing && g.briefing.accountsOhneBriefing))}
      ${dsRow("KI-Kosten heute", g.ki && g.ki.available === false ? dsFmt(g.ki) : (g.ki ? `${g.ki.proLauf != null ? "$" + escapeHtml(String(g.ki.proLauf)) : "–"}${g.ki.calls != null ? ` · ${escapeHtml(String(g.ki.calls))} Calls` : ""}` : "–"))}
      <div class="ds-row ds-row--wide"><span class="ds-row-label">Quellen nach Kategorie</span>${dsCategories(g.quellen && g.quellen.nachKategorie)}</div>
    </div>`;

  const accountCards = (Array.isArray(ds.perAccount) ? ds.perAccount : []).map((a) => renderAdminProfileCard(a, profilLabel)).join("");

  const legend = ds.legende && typeof ds.legende === "object"
    ? Object.entries(ds.legende).map(([k, v]) => `<li><strong>${escapeHtml(k)}</strong>: ${escapeHtml(String(v))}</li>`).join("")
    : "";

  // Nur die Pro-Account-Detailkarten (für den Profile-Detailbereich).
  if (scope === "accounts") {
    return `
      <section class="ds-status">
        ${accountCards ? `<div class="ds-accounts">${accountCards}</div>` : `<p class="ds-note">Noch keine Accounts zur Auswertung.</p>`}
      </section>`;
  }

  const accountsBlock = scope === "global" ? "" : `
      <div class="ds-accounts-title">Pro Account</div>
      ${accountCards ? `<div class="ds-accounts">${accountCards}</div>` : `<p class="ds-note">Noch keine Accounts zur Auswertung.</p>`}`;

  return `
    <section class="ds-status">
      <div class="ds-header">
        <h2 class="admin-section-title">Datenstatus (intern)</h2>
        ${pill(g.ampel)}
      </div>
      ${ds.v3StoreAktiv ? "" : `<p class="ds-note ds-note--warn">V3-Store offline: einige Live-Zahlen sind erst mit aktivem Datenspeicher verfügbar.</p>`}
      ${errorCard}
      ${kiCard}
      ${globalCard}
      ${accountsBlock}
      ${ds.hinweis ? `<p class="ds-note">${escapeHtml(ds.hinweis)}</p>` : ""}
      ${legend ? `<details class="ds-legend"><summary>Bedeutung der Werte</summary><ul>${legend}</ul></details>` : ""}
    </section>`;
}

// „Letztes Ergebnis" aus dem PERSISTIERTEN manuellen Lauf (überlebt Reload). Ruhig,
// mobil lesbar, keine Rohtexte/Secrets. Gibt null zurück, wenn kein Lauf gespeichert ist.
function recoveryLastRunValue(rl) {
  if (!rl || !rl.startedAt) return null;
  const st = rl.anzeigeStatus || rl.status || "";
  const zeit = (iso) => (iso ? `<span class="ds-sub">· ${dsDateLabel(iso)}</span>` : "");
  if (st === "running") {
    return `<span class="ds-warn">Läuft seit ${escapeHtml(dsDateLabel(rl.startedAt))}</span>`;
  }
  if (st === "ohne-abschluss") {
    return `<span class="ds-warn">Ohne Abschluss zurückgemeldet</span> ${zeit(rl.startedAt)}<br><span class="ds-sub">Kein Abschluss-Ergebnis erhalten – bitte Status prüfen oder erneut starten.</span>`;
  }
  if (st === "erfolgreich") {
    return `<span class="ds-ok">Erfolgreich abgeschlossen</span> ${zeit(rl.finishedAt)}<br><span class="ds-sub">verarbeitet ${dsFmt(rl.verarbeitet)} · pending ${dsFmt(rl.pendingVorher)}→${dsFmt(rl.pendingNachher)} · complete ${dsFmt(rl.completeVorher)}→${dsFmt(rl.completeNachher)}</span>`;
  }
  if (st === "fehlgeschlagen") {
    return `<span class="ds-bad">Fehlgeschlagen</span> ${zeit(rl.finishedAt)}<br><span class="ds-sub">${escapeHtml(rl.fehler || "Unbekannter Fehler")}</span>`;
  }
  // nichts-verarbeitet / uebersprungen -> "Nicht gestartet um HH:MM" + knapper Grund.
  // (recoveryGrundText/pendingDiagnoseUrsacheText liefern bereits HTML-sichere Strings.)
  const grundText = st === "uebersprungen" ? recoveryGrundText(rl.grund) : pendingDiagnoseUrsacheText(rl.grund);
  return `<span class="ds-warn">Nicht gestartet</span> ${zeit(rl.finishedAt || rl.startedAt)}<br><span class="ds-sub">${grundText}</span>`;
}

// Kompakte Einzeiler-Fassung des vorherigen Laufs (für die de-emphasierte Anzeige während ein neuer Lauf läuft).
function recoveryLastRunShort(rl) {
  if (!rl || !rl.startedAt) return "";
  const st = rl.anzeigeStatus || rl.status || "";
  const label = {
    "erfolgreich": "Erfolgreich abgeschlossen",
    "nichts-verarbeitet": "Nicht gestartet",
    "uebersprungen": "Nicht gestartet",
    "fehlgeschlagen": "Fehlgeschlagen",
    "ohne-abschluss": "Ohne Abschluss zurückgemeldet",
    "running": "Läuft"
  }[st] || "Ergebnis";
  const t = rl.finishedAt || rl.startedAt;
  return `${label}${t ? ` (${dsDateLabel(t)})` : ""}`;
}

// Optionalen Zusatzblock einzeln kapseln: wirft er, bleibt die restliche Recovery-Card
// intakt; nur dieser Block wird durch einen neutralen Ersatz-HTML-Schnipsel ersetzt.
function safeInline(fn, fallbackHtml) {
  try { return fn(); } catch (error) {
    try { console.warn("Helmut: Recovery-Zusatzblock fehlgeschlagen", error); } catch (_) { /* ignore */ }
    return fallbackHtml != null ? fallbackHtml : "";
  }
}

// FEHLER-ISOLATION: ein Wurf im Recovery-Render (unerwarteter Response-Shape, fehlendes
// Feld) darf NIEMALS den ganzen Admin-Bereich ausblenden. Fängt den Fehler ab und zeigt
// eine ruhige Ersatzkarte — der restliche Admin-Datenstatus bleibt sichtbar.
function safeRenderAdminRecovery(rec, result, diagnose) {
  try {
    return renderAdminRecovery(rec, result, diagnose);
  } catch (error) {
    try { console.warn("Helmut: Recovery-Render fehlgeschlagen, Ersatzkarte", error); } catch (_) { /* ignore */ }
    const ko = rec && rec.knowledgeObjects;
    const basis = (ko && ko.available !== false)
      ? `<p class="ds-sub">Letzter bekannter Stand: pending ${dsFmt(ko.pending)} · complete ${dsFmt(ko.complete)}</p>`
      : "";
    return `<section class="ds-status"><div class="ds-card">
      <div class="ds-card-title">Pipeline-Recovery (intern)</div>
      <p class="ds-note ds-note--warn">Recovery-Ansicht konnte nicht vollständig dargestellt werden. Der letzte bekannte Stand bleibt erhalten – bitte Seite neu laden.</p>
      ${basis}
    </div></section>`;
  }
}

// Interner Pipeline-Recovery-Bereich (nur Admin). Zeigt KO-Zustände, Lock, letzten
// Understanding-Lauf, KI-Fehler/-Erfolg + drei bewusste Aktionen. Serverseitig ist
// alles admin-gegatet; hier nur Anzeige/Klick. Keine Secrets, keine Env-Werte.
function renderAdminRecovery(rec, result, diagnose) {
  // Fail-safe: laedt der Recovery-Status nicht (Timeout/Fehler), bleibt der restliche
  // Admin-Datenstatus sichtbar; hier steht dann nur ein ruhiger Hinweis.
  if (!rec) {
    return `<section class="ds-status"><div class="ds-card">
      <div class="ds-card-title">Pipeline-Recovery (intern)</div>
      <p class="ds-note">Recovery-Status derzeit nicht verfügbar.</p>
    </div></section>`;
  }
  const ko = rec.knowledgeObjects;
  const koAvail = ko && ko.available !== false;
  const lock = rec.understandingLock || {};
  const lockUnknown = rec.v3StoreAktiv === false;
  const lockActionable = Boolean(lock.aktiv || lock.verdaechtig);
  const erg = rec.letztesUnderstandingErgebnis;
  const recLauf = rec.letzterRecoveryLauf; // persistierter manueller Lauf (überlebt Reload)
  const kiErr = rec.letzterKiFehler;
  const kiOk = rec.letzterKiErfolg;
  const busy = adminRecoveryBusy;
  const failedN = koAvail ? Number(ko.failed) : 0;
  const lockLabel = lock.aktiv
    ? `<span class="ds-bad">Ja</span>`
    : lock.verdaechtig ? `<span class="ds-warn">Abgelaufen (verdächtig)</span>` : `<span class="ds-ok">Nein</span>`;
  return `
    <section class="ds-status">
      <div class="ds-card">
        <div class="ds-card-title">Pipeline-Recovery (intern)</div>
        ${adminRecoveryStale ? `<p class="ds-note ds-note--warn">Recovery-Status konnte nicht aktualisiert werden. Der letzte bekannte Stand bleibt sichtbar.</p>` : ""}
        ${dsRow("Pending Vorgänge", koAvail ? dsFmt(ko.pending) : dsFmt(ko))}
        ${dsRow("Failed Vorgänge", koAvail ? (failedN > 0 ? `<span class="ds-bad">${dsFmt(ko.failed)}</span>` : dsFmt(ko.failed)) : dsFmt(ko))}
        ${dsRow("Complete Vorgänge", koAvail ? dsFmt(ko.complete) : dsFmt(ko))}
        ${dsRow("Understanding-Lock aktiv", lockUnknown ? `<span class="ds-sub">–</span>` : lockLabel)}
        ${dsRow("Letzter Understanding-Lauf", rec.letzterUnderstandingLauf ? dsDateLabel(rec.letzterUnderstandingLauf) : `<span class="ds-sub">–</span>`)}
        ${dsRow("Letztes Ergebnis", safeInline(() => (busy && adminRecoveryResult && adminRecoveryResult.pending)
          ? `<span class="ds-warn">Aktueller Lauf läuft</span> <span class="ds-sub">· Läuft seit ${escapeHtml(adminRecoveryResult.startedAt || "")}${adminRecoveryLastCheck ? ` · zuletzt geprüft ${escapeHtml(adminRecoveryLastCheck)}` : ""}</span>${recLauf ? `<br><span class="ds-sub">vorheriges Ergebnis: ${escapeHtml(recoveryLastRunShort(recLauf))}</span>` : ""}`
          : (recoveryLastRunValue(recLauf) || (erg ? `verarbeitet ${dsFmt(erg.verarbeitet)} · zurückgestellt ${dsFmt(erg.zurueckgestellt)}${erg.grund ? ` · ${escapeHtml(String(erg.grund))}` : ""}` : `<span class="ds-sub">–</span>`)), `<span class="ds-sub">–</span>`))}
        ${dsRow("Letzter KI-Fehler", kiErr ? `<span class="ds-bad">${escapeHtml(kiErr.grund || "Fehler")}</span>${kiErr.when ? ` <span class="ds-sub">· ${dsDateLabel(kiErr.when)}</span>` : ""}` : `<span class="ds-ok">Keiner</span>`)}
        ${dsRow("Letzter erfolgreicher KI-Call", kiOk && kiOk.when ? dsDateLabel(kiOk.when) : `<span class="ds-sub">–</span>`)}
        <div class="ds-recovery-actions">
          <button class="ds-recovery-btn" type="button" data-recovery-action="release-lock" title="Gibt einen veralteten Verarbeitungsschutz frei. Startet keinen neuen Lauf." ${busy || !lockActionable ? "disabled" : ""}>Lock lösen</button>
          <button class="ds-recovery-btn ds-recovery-btn--warn" type="button" data-recovery-action="reset-failed" ${busy || !(koAvail && failedN > 0) ? "disabled" : ""}>Failed → Pending zurücksetzen</button>
          <button class="ds-recovery-btn ds-recovery-btn--primary" type="button" data-recovery-action="run-understanding" title="Startet die Verarbeitung wartender Vorgänge. Kann interne KI-Kosten verursachen." ${busy || lockActionable ? "disabled" : ""}>Understanding-Lauf starten</button>
          <button class="ds-recovery-btn" type="button" data-pending-diagnose="1" ${busy || adminPendingDiagnoseBusy ? "disabled" : ""}>Pending-Diagnose starten</button>
        </div>
        ${lockActionable ? `<p class="ds-note ds-note--warn">Ein Understanding-Lauf ist gesperrt oder hängt. „Understanding-Lauf starten" ist deaktiviert. Bitte „Lock lösen", falls kein Lauf mehr aktiv ist.</p>` : ""}
        <p class="ds-note">Aktionen laufen nur nach bewusstem Klick. „Failed → Pending" fragt vorher nach Bestätigung und löscht keine Rohdokumente. „Understanding-Lauf" nutzt die bestehende Funktion und kann KI-Kosten verursachen.</p>
        ${safeInline(() => renderRecoveryResult(result), `<p class="ds-note ds-note--warn">Zusatzdaten konnten nicht dargestellt werden.</p>`)}
        ${safeInline(() => renderPendingDiagnose(diagnose), `<p class="ds-note ds-note--warn">Zusatzdaten konnten nicht dargestellt werden.</p>`)}
      </div>
    </section>`;
}

// Grund, warum in-window verarbeitbare Vorgänge NICHT gespeichert wurden (kein Stacktrace, keine Secrets).
function recoveryVersuchtGrundText(key) {
  const map = {
    "skipped-error": "Fehler beim KI-Aufruf",
    "cluster-error": "Fehler beim KI-Aufruf",
    "skipped-invalid": "ungültiges KI-Ergebnis",
    "skipped-budget": "Tagesbudget erreicht",
    "skipped-store": "Speichern fehlgeschlagen"
  };
  return map[String(key || "")] || "unbekannt";
}

// Technische Understanding-Gründe -> verständlicher Klartext (keine Secrets).
function recoveryGrundText(grund) {
  const map = {
    "no-pending": "Keine pending-Vorgänge gefunden.",
    "understanding-locked": "Understanding-Lock ist aktiv – bitte warten oder Lock lösen, falls kein Lauf mehr aktiv ist.",
    "understanding-lock-stale": "Lock wirkt veraltet (hängt) – bitte „Lock lösen“, falls kein Lauf mehr aktiv ist.",
    "ai-disabled": "KI ist nicht konfiguriert.",
    "v3-store-disabled": "V3-Store ist nicht aktiv.",
    "skipped-no-cluster": "Quell-Dokumente der pending-Vorgänge nicht im Zeitfenster gefunden.",
    "skipped-no-vorgang": "Pending-Einträge ohne Vorgangsbezug.",
    // Ergebnisklassen der Vorgangsbildung (Betriebsbefund B4). Das frühere
    // pauschale „skipped-exists“ gibt es nicht mehr — es hat ein echtes Duplikat
    // und eine reine Wortkollision in denselben Topf geworfen.
    saved: "Neue Vorgänge verstanden.",
    updated: "Bestehende Vorgänge mit neuen Fakten aktualisiert.",
    merged: "Dokumente bestehenden Vorgängen zugeordnet (keine neuen Fakten).",
    duplicate: "Vollständige Duplikate – bereits verarbeitete Dokumente.",
    "skipped-terminal": "Bewusst ausgeschlossene Vorgänge (nicht erneut verstehen).",
    "skipped-failed": "Vorgänge nach KI-Fehlschlag geparkt – gezielt nachholbar.",
    "skipped-gate-geparkt": "Vom Understanding-Gate geparkt – bewusst ohne KI-Aufruf, mit Beleg und Rückweg (kein Fehler).",
    "skipped-budget": "Zeitbudget erreicht – Rest bleibt pending (nächster Lauf holt nach).",
    "skipped-error": "KI-Aufruf für einzelne Vorgänge fehlgeschlagen.",
    "skipped-invalid": "KI-Ergebnis war nicht schema-valide.",
    "skipped-store": "Ergebnis konnte nicht gespeichert werden.",
    "cluster-error": "Fehler bei einzelnen Vorgängen.",
    "nur-duplikate": "Alle gefundenen Dokumente waren bereits verarbeitet – nichts Neues zu tun.",
    "keine-verarbeitung": "Es wurde nichts verarbeitet."
  };
  return map[String(grund || "")] || `Grund: ${escapeHtml(String(grund || "unbekannt"))}`;
}

function renderRecoveryResult(r) {
  if (!r || typeof r !== "object") return "";
  const label = { "release-lock": "Lock lösen", "reset-failed": "Failed zurücksetzen", "run-understanding": "Understanding-Lauf" }[r.action] || "Aktion";
  const wrap = (inner) => `<div class="ds-recovery-result">${inner}</div>`;
  // Unerwartete Server-Antwort: klare Meldung statt roher/leerer Anzeige.
  if (r.unerwartet) {
    return wrap(`<div class="ds-recovery-result-head"><span class="ds-warn">${escapeHtml(label)}: Unerwartete Antwort vom Server</span></div>
      <p class="ds-sub">Die Aktion wurde gesendet, aber die Antwort war nicht lesbar. Bitte Status prüfen oder Seite neu laden.${r.finishedAt ? ` · ${escapeHtml(r.finishedAt)}` : ""}</p>`);
  }
  // Läuft gerade (sofort nach Klick sichtbar) — Button ist derweil deaktiviert. Live-Feedback:
  // Laufzeit + „zuletzt geprüft" aus dem read-only Polling; ruhige Hinweise bei langer Dauer.
  if (r.pending) {
    const elapsedS = adminRecoveryStartMs ? Math.max(0, Math.floor((Date.now() - adminRecoveryStartMs) / 1000)) : 0;
    const check = adminRecoveryLastCheck ? ` · zuletzt geprüft ${escapeHtml(adminRecoveryLastCheck)}` : "";
    let hinweis = "Status wird geprüft …";
    if (elapsedS > 180) hinweis = "Der Lauf hat noch kein Abschluss-Ergebnis zurückgemeldet. Bitte Seite neu laden oder später erneut prüfen.";
    else if (elapsedS > 90) hinweis = "Der Lauf dauert ungewöhnlich lange. Der Status wird weiter geprüft.";
    return wrap(`<div class="ds-recovery-result-head"><span class="ds-warn">${escapeHtml(label)} läuft</span></div>
      <p class="ds-sub">Läuft seit ${escapeHtml(r.startedAt || "")}${check}</p>
      <p class="ds-sub">${hinweis}</p>`);
  }
  // Fehlgeschlagen (HTTP-Fehler / Zeitüberschreitung / Netz).
  if (r.ok === false) {
    return wrap(`<div class="ds-recovery-result-head"><span class="ds-bad">${escapeHtml(label)}: Fehlgeschlagen</span></div>
      <p class="ds-sub">${escapeHtml(r.fehler || "Unbekannter Fehler")}${r.finishedAt ? ` · ${escapeHtml(r.finishedAt)}` : ""}</p>`);
  }
  // Understanding-Lauf: reiche, klar klassifizierte Rückmeldung.
  if (r.action === "run-understanding") {
    const zeit = r.finishedAt ? ` <span class="ds-sub">· ${escapeHtml(r.finishedAt)}</span>` : "";
    if (r.ergebnis === "erfolgreich") {
      return wrap(`<div class="ds-recovery-result-head"><span class="ds-ok">Erfolgreich abgeschlossen</span>${zeit}</div>
        <p class="ds-sub">verarbeitet ${dsFmt(r.verarbeitet)} · zurückgestellt ${dsFmt(r.zurueckgestellt)} · pending ${dsFmt(r.pendingVorher)}→${dsFmt(r.pendingNachher)} · complete ${dsFmt(r.completeVorher)}→${dsFmt(r.completeNachher)}</p>`);
    }
    // EHRLICHE Aufschlüsselung, wenn die Read-only-Diagnose-Felder vorliegen (0 gespeichert):
    // nicht pauschal 'Zeitfenster' — das nur, wenn außerhalb wirklich > 0 ist.
    if (r.ergebnis === "nichts-verarbeitet" && r.imFensterVerarbeitbar != null) {
      const zeilen = [];
      zeilen.push(pendingDiagnoseUrsacheText(r.grund)); // Kurzfazit (identisch zur Diagnose)
      zeilen.push(`${dsFmt(r.verarbeitet)} Vorgänge gespeichert.`);
      if (dsNum(r.imFensterVerarbeitbar) > 0) zeilen.push(`${dsFmt(r.imFensterVerarbeitbar)} Vorgänge wirken grundsätzlich verarbeitbar.`);
      if (dsNum(r.ausserhalbFenster) > 0) zeilen.push(`${dsFmt(r.ausserhalbFenster)} Vorgänge liegen außerhalb des Zeitfensters.`);
      if (dsNum(r.ohneRohdokumente) > 0) zeilen.push(`${dsFmt(r.ohneRohdokumente)} Vorgänge haben keine passenden Rohdokumente.`);
      if (dsNum(r.versuchtNichtGespeichert) > 0) zeilen.push(`${dsFmt(r.versuchtNichtGespeichert)} verarbeitbare Vorgänge wurden versucht, aber nicht gespeichert. Grund: ${recoveryVersuchtGrundText(r.versuchtGrundKey)}.`);
      zeilen.push(`pending unverändert ${dsFmt(r.pendingNachher)}.`);
      return wrap(`<div class="ds-recovery-result-head"><span class="ds-warn">Nicht gestartet</span>${zeit}</div>
        ${zeilen.map((z) => `<p class="ds-sub">${escapeHtml(z)}</p>`).join("")}`);
    }
    const rest = r.ergebnis === "nichts-verarbeitet" ? ` · pending unverändert (${dsFmt(r.pendingNachher)})` : "";
    return wrap(`<div class="ds-recovery-result-head"><span class="ds-warn">Nicht gestartet</span>${zeit}</div>
      <p class="ds-sub">${recoveryGrundText(r.grund)}${rest}</p>`);
  }
  // Andere Aktionen (Lock lösen / Failed zurücksetzen): sanitisiertes Ergebnis-JSON.
  const safe = { ...r }; delete safe.action; delete safe.pending; delete safe.startedAt; delete safe.finishedAt;
  return wrap(`<div class="ds-recovery-result-head"><span class="ds-ok">Ergebnis: ${escapeHtml(label)}</span></div>
      <pre class="ds-recovery-json">${escapeHtml(JSON.stringify(safe, null, 2))}</pre>`);
}

// Ursache -> ruhiger Klartext (grün = verarbeitbar, sonst gelb/erklärend). Keine Secrets.
function pendingDiagnoseUrsacheText(u) {
  const map = {
    "keine-pending": "Keine pending-Vorgänge – nichts zu tun.",
    "verarbeitbar": "Pending-Vorgänge sind grundsätzlich verarbeitbar.",
    "ausserhalb-fenster": "Rohdokumente liegen außerhalb des aktuellen Recovery-Fensters.",
    "verwaist": "Pending-Vorgänge wirken verwaist (keine Rohdokumente im Store gefunden).",
    "mapping-fehlt": "Mapping zwischen Vorgang und Rohdokument fehlt oder ist unvollständig.",
    "teils-verarbeitbar-verwaist": "Teilweise verarbeitbar, überwiegend verwaist.",
    "gemischt": "Gemischt – siehe Aufschlüsselung oben (im Fenster / außerhalb / keine).",
    "v3-store-disabled": "Diagnose nicht möglich, V3-Store nicht aktiv."
  };
  return map[String(u || "")] || `Ursache: ${escapeHtml(String(u || "unbekannt"))}`;
}

// Read-only Pending-Diagnose (kein KI, keine Writes). Ruhige, minimale Anzeige.
function renderPendingDiagnose(d) {
  if (!d) return "";
  const wrap = (inner) => `<div class="ds-recovery-result">${inner}</div>`;
  if (d.pending) {
    return wrap(`<div class="ds-recovery-result-head"><span class="ds-warn">Pending-Diagnose läuft</span></div>
      <p class="ds-sub">Nur lesen … einen Moment.</p>`);
  }
  if (d.ok === false) {
    return wrap(`<div class="ds-recovery-result-head"><span class="ds-bad">Pending-Diagnose: Fehlgeschlagen</span></div>
      <p class="ds-sub">${escapeHtml(d.fehler || "Unbekannter Fehler")}</p>`);
  }
  if (d.verfuegbar === false) {
    return wrap(`<div class="ds-recovery-result-head"><span class="ds-warn">Pending-Diagnose</span></div>
      <p class="ds-sub">${pendingDiagnoseUrsacheText(d.grund || "v3-store-disabled")}</p>`);
  }
  // Grün nur bei "verarbeitbar", sonst gelb (ehrliche Erklärung).
  const gruen = d.ursache === "verarbeitbar" || d.ursache === "keine-pending";
  const kopf = gruen ? "ds-ok" : "ds-warn";
  const rows = [
    ["Gesamt pending", dsFmt(d.gesamt)],
    ["Mit Cluster", dsFmt(d.mitCluster)],
    ["Ohne Cluster", dsFmt(d.ohneCluster)],
    ["Rohdokumente im aktuellen Fenster gefunden", dsFmt(d.imFenster)],
    ["Rohdokumente außerhalb des Fensters gefunden", dsFmt(d.ausserhalb)],
    ["Keine Rohdokumente gefunden", dsFmt(d.keine)],
    ["Pending ohne Quell-Zahl (V2/Seed-Hinweis)", dsFmt(d.ohneQuellzahl)],
    ["Ältester pending Vorgang", d.pendingAeltesterTage != null ? `${dsFmt(d.pendingAeltesterTage)} Tage` : "–"],
    ["Neuester pending Vorgang", d.pendingNeuesterTage != null ? `${dsFmt(d.pendingNeuesterTage)} Tage` : "–"],
    ["Rohdokumente Alter (ältestes/neuestes)", (d.rohdokAeltesterTage != null || d.rohdokNeuesterTage != null) ? `${dsFmt(d.rohdokAeltesterTage)} / ${dsFmt(d.rohdokNeuesterTage)} Tage` : "–"],
    ["Rohdokumente gelesen (Fenster / weit)", `${dsFmt(d.rohdokumenteFenster)} / ${dsFmt(d.rohdokumenteWeit)}${d.weitGedeckelt ? " (gedeckelt)" : ""}`]
  ].map(([k, v]) => dsRow(k, v)).join("");
  const bsp = (d.beispiele || []).map((b) => `
    <tr>
      <td>${escapeHtml(b.vorgangId || "")}</td>
      <td>${escapeHtml(b.titelKurz || "")}</td>
      <td>${escapeHtml(b.status || "")}</td>
      <td>${b.alterTage != null ? dsFmt(b.alterTage) + "d" : "–"}</td>
      <td>${b.clusterVorhanden ? "ja" : "nein"}</td>
      <td>${b.rohdokumentGefunden ? "ja" : "nein"}</td>
      <td>${b.rohdokumentAlterTage != null ? dsFmt(b.rohdokumentAlterTage) + "d" : "–"}</td>
      <td>${escapeHtml(pendingDiagnoseGrundKurz(b.grund))}</td>
    </tr>`).join("");
  const tabelle = bsp
    ? `<div class="ds-diag-table-wrap"><table class="ds-diag-table">
        <thead><tr><th>Vorgang</th><th>Titel</th><th>Status</th><th>Alter</th><th>Cluster</th><th>Rohdok</th><th>Rohdok-Alter</th><th>Grund</th></tr></thead>
        <tbody>${bsp}</tbody></table></div>`
    : "";
  const hinweis = pendingDiagnoseUrsacheHinweis(d.ursache);
  return wrap(`<div class="ds-recovery-result-head"><span class="${kopf}">Pending-Diagnose</span></div>
    <p class="ds-note">Diese Diagnose prüft nur, warum pending Vorgänge nicht verarbeitet werden. Sie startet keine KI, verändert keine Daten und repariert nichts automatisch.</p>
    ${rows}
    <div class="ds-diag-legend">
      <p><strong>Mit Cluster</strong> bedeutet: Der Vorgang kann grundsätzlich einem Rohdokument-Bündel zugeordnet werden.</p>
      <p><strong>Ohne Cluster</strong> bedeutet: Für diesen Vorgang wurde aktuell keine passende Rohdokument-Verbindung gefunden.</p>
      <p><strong>Rohdokumente im aktuellen Fenster</strong> bedeutet: Diese Vorgänge könnten grundsätzlich vom Recovery-Lauf verarbeitet werden.</p>
      <p><strong>Rohdokumente außerhalb des Fensters</strong> bedeutet: Dokumente existieren, liegen aber außerhalb des aktuellen Recovery-Bereichs.</p>
      <p><strong>Keine Rohdokumente gefunden</strong> bedeutet: Der Vorgang wirkt verwaist oder stammt möglicherweise aus alten Seed- oder V2-Daten.</p>
    </div>
    ${dsRow("Wahrscheinlichste Ursache", `<span class="${kopf}">${escapeHtml(pendingDiagnoseUrsacheText(d.ursache))}</span>`)}
    ${hinweis ? `<p class="ds-note">${escapeHtml(hinweis)}</p>` : ""}
    ${dsRow("Empfohlener nächster Schritt", escapeHtml(String(d.empfehlung || "–")))}
    ${renderPendingKandidaten(d)}
    ${tabelle}
    <p class="ds-note">Nur gelesen – keine KI, keine Pipeline, keine Datenänderung. Bis zu 10 Beispiele ohne Rohtext.</p>`);
}

// Kurzer Klartext für den letzten Lauf-Status (Kandidaten-Kontext). Keine Secrets.
function pendingLetzterLaufLabel(ll) {
  if (!ll || !ll.finishedAt) return null;
  const st = { "erfolgreich": "Erfolgreich abgeschlossen", "nichts-verarbeitet": "Nicht gestartet", "uebersprungen": "Nicht gestartet", "fehlgeschlagen": "Fehlgeschlagen", "ohne-abschluss": "Ohne Abschluss", "running": "Läuft" }[String(ll.status || "")] || "Lauf";
  const zahlen = (ll.verarbeitet != null || ll.versucht != null) ? ` · verarbeitet ${dsFmt(ll.verarbeitet)} · versucht ${dsFmt(ll.versucht)}` : "";
  return `${st} (${dsDateLabel(ll.finishedAt)})${zahlen}`;
}

// Ehrlicher, code-gestützter Grund, warum ein verarbeitbarer Kandidat nicht gespeichert wurde.
// Fakt: harte KI-Fehler (skipped-error/-invalid) parken den Vorgang als 'failed' und entfernen
// ihn aus der pending-Liste. Ein noch pending Kandidat war also KEIN hartes KI-Fail. Der genaue
// Grund pro Vorgang wird nicht durabel gespeichert -> ehrlich benennen, NICHT raten.
function pendingKandidatGrund(ll) {
  if (!ll || !ll.finishedAt) return "Noch kein abgeschlossener Lauf – bitte Understanding-Lauf starten.";
  return "Cluster vorhanden, im letzten Lauf nicht gespeichert. Vorgang ist noch pending (kein hartes KI-Fail, sonst wäre er „failed“) – wahrscheinlich Zeit-/Tagesbudget oder Speichern. Genauer Grund pro Vorgang nicht in den Metadaten gespeichert.";
}

// „Verarbeitbare pending Vorgänge" – der/die im aktuellen Fenster verarbeitbare(n) Kandidat(en).
// Ruhig, mobil (gestapelt), max. 5, keine Rohtexte/Secrets.
function renderPendingKandidaten(d) {
  const ks = Array.isArray(d && d.kandidaten) ? d.kandidaten : [];
  const total = dsNum(d && d.imFenster);
  if (!ks.length) {
    return `<div class="ds-diag-kandidaten"><div class="ds-recovery-result-head"><span class="ds-sub">Verarbeitbare pending Vorgänge</span></div>
      <p class="ds-sub">Keine verarbeitbaren pending Vorgänge gefunden.</p></div>`;
  }
  const kopf = total === 1 ? "1 verarbeitbarer Vorgang übrig" : `${dsFmt(total)} verarbeitbare pending Vorgänge${ks.length < total ? ` (erste ${ks.length} angezeigt)` : ""}`;
  const ll = pendingLetzterLaufLabel(d && d.letzterLauf);
  const grund = pendingKandidatGrund(d && d.letzterLauf);
  const bloecke = ks.map((k) => `
    <div class="ds-diag-kandidat">
      ${dsRow("Vorgang", escapeHtml(k.vorgangId || "–"))}
      ${dsRow("Titel", k.titelKurz ? escapeHtml(k.titelKurz) : `<span class="ds-sub">–</span>`)}
      ${dsRow("Status", escapeHtml(k.status || "–"))}
      ${dsRow("Rohdokumente im Cluster", dsFmt(k.clusterDokumente))}
      ${dsRow("Alter", k.alterTage != null ? `${dsFmt(k.alterTage)} Tage${k.rohdokumentAlterTage != null ? ` · Rohdok ${dsFmt(k.rohdokumentAlterTage)} Tage` : ""}` : "–")}
      ${dsRow("Letzter Versuch", ll ? escapeHtml(ll) : `<span class="ds-sub">–</span>`)}
      ${dsRow("Grund", `<span class="ds-sub">${escapeHtml(grund)}</span>`)}
      ${dsRow("Empfehlung", `<span class="ds-sub">Understanding-Lauf erneut starten (ohne aktiven Lock). Bleibt der Vorgang, KI-Budget und Speicherpfad prüfen.</span>`)}
    </div>`).join("");
  return `<div class="ds-diag-kandidaten">
    <div class="ds-recovery-result-head"><span class="ds-warn">${escapeHtml(kopf)}</span></div>
    ${bloecke}</div>`;
}

function pendingDiagnoseGrundKurz(g) {
  const map = { "im-fenster": "im Fenster", "ausserhalb-fenster": "außerhalb Fenster", "keine-rohdokumente": "keine Rohdok." };
  return map[String(g || "")] || String(g || "");
}

// Kurzer, ruhiger Klartext-Satz zur wahrscheinlichsten Ursache (keine Handlung, kein Auto-Fix).
function pendingDiagnoseUrsacheHinweis(u) {
  const map = {
    "teils-verarbeitbar-verwaist": "Ein kleiner Teil wirkt verarbeitbar. Der größere Teil hat keine passenden Rohdokumente und sollte später separat bewertet werden.",
    "gemischt": "Ein kleiner Teil wirkt verarbeitbar. Der größere Teil hat keine passenden Rohdokumente und sollte später separat bewertet werden.",
    "ausserhalb-fenster": "Die Rohdokumente existieren, werden aber vom aktuellen Recovery-Fenster nicht erreicht.",
    "verwaist": "Für diese Vorgänge wurden keine passenden Rohdokumente gefunden. Sie sollten nicht automatisch verarbeitet werden.",
    "mapping-fehlt": "Rohdokumente existieren, werden aber nicht mehr eindeutig diesem Vorgang zugeordnet."
  };
  return map[String(u || "")] || "";
}

// Read-only Aktion: Pending-Diagnose. Kein confirm (verändert nichts), kein KI-Call.
async function runPendingDiagnose() {
  if (adminPendingDiagnoseBusy || adminRecoveryBusy) return;
  adminPendingDiagnoseBusy = true;
  adminRecoveryDetailsOpen = true; // Panel offen halten, damit die Diagnose sichtbar bleibt
  adminPendingDiagnose = { pending: true };
  render(); // render() bindet selbst — ein zweites bindActions() würde Listener doppeln
  try {
    const resp = await fetchWithTimeout(`/api/admin/recovery/pending-diagnose?${apiScopeQuery()}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
    }, 60000);
    let json;
    try { json = await resp.json(); } catch (_) { json = {}; }
    adminPendingDiagnose = resp.ok ? json : { ok: false, fehler: `HTTP ${resp.status}` };
  } catch (_) {
    adminPendingDiagnose = { ok: false, fehler: "Zeitüberschreitung oder Netzwerkfehler" };
  } finally {
    adminPendingDiagnoseBusy = false;
    render(); // render() bindet selbst — ein zweites bindActions() würde Listener doppeln
  }
}

function stopRecoveryPolling() {
  if (adminRecoveryPollTimer) { clearInterval(adminRecoveryPollTimer); adminRecoveryPollTimer = null; }
}

// Read-only Status-Polling waehrend eines laufenden Understanding-Laufs: haelt die UI
// lebendig (zuletzt geprueft / Live-Laufzeit) und uebernimmt ein serverseitig persistiertes
// Abschluss-Ergebnis, falls der POST haengt/abbricht. NUTZT NUR den read-only Status-Endpoint
// -> kein KI-Call, keine Datenaenderung, kein zweiter Lauf, kein Auto-Lock-Lösen.
function startRecoveryPolling() {
  stopRecoveryPolling();
  adminRecoveryPollTimer = setInterval(async () => {
    if (!adminRecoveryBusy) { stopRecoveryPolling(); return; }
    try {
      const s = await fetchWithTimeout(`/api/admin/recovery-status?${apiScopeQuery()}`, {}, 20000);
      adminRecoveryLastCheck = helmutNowHHMM();
      // Nur mit einem GÜLTIGEN Objekt überschreiben — sonst letzten bekannten Stand behalten
      // (verhindert die leere "nicht verfügbar"-Karte bei leerer/unerwarteter Antwort).
      const j = s.ok ? await s.json().catch(() => null) : null;
      if (j && typeof j === "object" && !Array.isArray(j)) {
        adminRecovery = j;
        adminRecoveryStale = false;
        // Requirement E: hat der Server ein NEUES Abschluss-Ergebnis persistiert (finishedAt
        // aendert sich ggü. dem vorherigen Lauf), lokalen Läuft-Zustand beenden -> das
        // persistierte Ergebnis (oben) wird angezeigt. Uhr-unabhaengig (vergleicht Server-Zeiten).
        const rl = adminRecovery.letzterRecoveryLauf;
        if (rl && rl.finishedAt && rl.finishedAt !== adminRecoveryPrevFinishedAt && rl.anzeigeStatus !== "running") {
          adminRecoveryResult = null;   // persistiertes Ergebnis (oben) ist jetzt die Quelle
          adminRecoveryBusy = false;
          adminRecoveryStartMs = 0;      // späten POST vom Überschreiben abkoppeln
          stopRecoveryPolling();
        }
      } else {
        adminRecoveryStale = true;       // letzten Stand behalten, ruhige Notiz anzeigen
      }
    } catch (_) { adminRecoveryStale = true; /* Poll optional – niemals einen zweiten Lauf starten */ }
    render(); // render() bindet selbst — ein zweites bindActions() würde Listener doppeln
  }, 7000);
}

async function runRecoveryAction(action) {
  if (adminRecoveryBusy) return;
  if (action === "reset-failed") {
    const n = adminRecovery && adminRecovery.knowledgeObjects && adminRecovery.knowledgeObjects.failed;
    const suffix = typeof n === "number" ? ` (${n} betroffen)` : "";
    if (!window.confirm(`Failed-Vorgänge auf „pending" zurücksetzen${suffix}? Es werden KEINE Rohdokumente gelöscht.`)) return;
  }
  if (action === "run-understanding") {
    if (!window.confirm("Understanding-Lauf jetzt starten? Das nutzt die bestehende Pipeline und kann echte KI-Kosten verursachen.")) return;
  }
  const endpoints = {
    "release-lock": "/api/admin/recovery/release-lock",
    "reset-failed": "/api/admin/recovery/reset-failed",
    "run-understanding": "/api/admin/recovery/run-understanding"
  };
  const endpoint = endpoints[action];
  if (!endpoint) return;
  adminRecoveryBusy = true;
  adminRecoveryDetailsOpen = true; // Recovery-Panel offen halten, damit das Ergebnis sichtbar bleibt
  const startedAt = helmutNowHHMM();
  const myStart = Date.now();
  adminRecoveryResult = { action, pending: true, startedAt };
  if (action === "run-understanding") {
    // Live-Feedback vorbereiten: Startzeit merken, vorheriges Abschluss-Ergebnis festhalten
    // (zur Abschluss-Erkennung) und read-only Status-Polling starten.
    adminRecoveryStartMs = myStart;
    adminRecoveryLastCheck = null;
    adminRecoveryPrevFinishedAt = (adminRecovery && adminRecovery.letzterRecoveryLauf && adminRecovery.letzterRecoveryLauf.finishedAt) || null;
    startRecoveryPolling();
  }
  render(); // render() bindet selbst — ein zweites bindActions() würde Listener doppeln
  try {
    const body = action === "reset-failed" ? { confirm: true } : {};
    const resp = await fetchWithTimeout(`${endpoint}?${apiScopeQuery()}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    }, action === "run-understanding" ? 250000 : 30000);
    let json = null;
    try { json = await resp.json(); } catch (_) { json = null; }
    const okShape = json && typeof json === "object" && !Array.isArray(json);
    // Nur anwenden, wenn dieser Lauf noch aktuell ist (das Polling hat evtl. schon abgeschlossen).
    if (adminRecoveryStartMs === myStart || action !== "run-understanding") {
      if (!resp.ok) {
        adminRecoveryResult = { action, ok: false, startedAt, finishedAt: helmutNowHHMM(), fehler: `HTTP ${resp.status}` };
      } else if (!okShape) {
        // Unerwarteter Response-Shape -> klare Meldung statt roher/leerer Anzeige.
        adminRecoveryResult = { action, unerwartet: true, startedAt, finishedAt: helmutNowHHMM() };
      } else {
        adminRecoveryResult = { action, startedAt, finishedAt: helmutNowHHMM(), ...json };
      }
    }
    // Status-Reload: NUR mit gültigem Objekt überschreiben, sonst letzten Stand behalten.
    try {
      const s = await fetchWithTimeout(`/api/admin/recovery-status?${apiScopeQuery()}`, {}, 25000);
      const j = s.ok ? await s.json().catch(() => null) : null;
      if (j && typeof j === "object" && !Array.isArray(j)) { adminRecovery = j; adminRecoveryStale = false; }
      else adminRecoveryStale = true;
    } catch (_) { adminRecoveryStale = true; /* Status-Reload optional */ }
  } catch (_) {
    // Nur wenn das Polling nicht bereits ein persistiertes Ergebnis uebernommen hat.
    if ((adminRecoveryStartMs === myStart && adminRecoveryBusy) || action !== "run-understanding") {
      adminRecoveryResult = { action, ok: false, startedAt, finishedAt: helmutNowHHMM(), fehler: "Zeitüberschreitung oder Netzwerkfehler" };
    }
  } finally {
    stopRecoveryPolling();
    adminRecoveryBusy = false;
    render(); // render() bindet selbst — ein zweites bindActions() würde Listener doppeln
  }
}

function renderAdminCrawlStats(crawlReport) {
  if (!crawlReport || crawlReport.noData) {
    return `
    <div class="admin-card admin-crawl-card">
      <h2 class="admin-section-title">Crawl-Trichter</h2>
      <p class="empty-state">Kein Crawl-Lauf vorhanden.</p>
    </div>`;
  }

  const scanned   = crawlReport.scannedArticles ?? 0;
  const saved     = crawlReport.deduplicatedArticles ?? 0;
  const dupes     = Math.max(0, scanned - saved);
  const vorgaenge = crawlReport.newVorgaenge ?? null;
  const kos       = crawlReport.newKnowledgeObjects ?? null;
  const durRaw    = crawlReport.durationSec;
  const durStr    = durRaw != null ? `${durRaw} Sek.` : "—";

  const crawlDate = crawlReport.lastCrawlAt
    ? new Date(crawlReport.lastCrawlAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "—";

  const max = Math.max(scanned, 1);

  function pct(val) {
    if (val === null || val === undefined) return 0;
    return Math.min(100, Math.round((val / max) * 100));
  }

  function fmtNum(val) {
    if (val === null || val === undefined) return "—";
    return escapeHtml(String(val));
  }

  function fmtPct(val) {
    if (val === null || val === undefined || scanned === 0) return "";
    return `${pct(val)}%`;
  }

  function stage(motorName, motorKey, stageName, stageDesc, count) {
    return `
    <div class="cf-stage">
      <div class="cf-stage-meta">
        <span class="cf-badge cf-badge--${motorKey}">${escapeHtml(motorName)}</span>
        <span class="cf-stage-label">${escapeHtml(stageName)}</span>
        <span class="cf-stage-desc">${escapeHtml(stageDesc)}</span>
      </div>
      <div class="cf-stage-bar">
        <div class="cf-bar-track">
          <div class="cf-bar cf-bar--${motorKey}" style="width:${pct(count)}%"></div>
        </div>
        <div class="cf-bar-stats">
          <span class="cf-count">${fmtNum(count)}</span>
          <span class="cf-pct">${fmtPct(count)}</span>
        </div>
      </div>
    </div>`;
  }

  const errorLine = crawlReport.errorCount > 0
    ? `<p class="admin-crawl-errors">${crawlReport.errorCount} Fehler: ${(crawlReport.errors || []).slice(0, 3).map((e) => escapeHtml(e.sourceName || e.error || "")).join(", ")}</p>`
    : "";

  return `
    <div class="admin-card admin-crawl-card">
      <h2 class="admin-section-title">Crawl-Trichter <span class="admin-stat-period">${escapeHtml(crawlDate)} · ${escapeHtml(adminModusLabel(crawlReport.mode || "full"))}</span></h2>
      <div class="crawl-funnel">
        ${stage("Source Engine",       "blue",   "Gescannt",           "Alle Artikel aller Quellen",             scanned)}
        ${stage("Deduplizierung",      "gray",   "Duplikate entfernt", "Bereits bekannte Artikel gefiltert",     dupes)}
        ${stage("Knowledge Engine",    "green",  "Neu",                "Unbekannte Artikel übernommen",          saved)}
        ${stage("Update Engine",       "orange", "Vorgänge gebildet",  "Artikel zu Themen gruppiert",            vorgaenge)}
        ${stage("Intelligence Engine", "violet", "KI-analysiert",      "Vorgänge als Wissenshäppchen bewertet",  kos)}
      </div>
      ${errorLine}
      <div class="cf-footer">
        <span class="cf-footer-dur">⏱ ${escapeHtml(durStr)}</span>
        <span class="cf-footer-sources">${escapeHtml(String(crawlReport.checkedSources || 0))} Quellen geprüft · ${escapeHtml(String(crawlReport.failedSources || 0))} Fehler</span>
      </div>
      <div class="cf-legend">
        <span class="cf-legend-item"><span class="cf-dot cf-dot--blue"></span>Source Engine · Quellen gecrawlt</span>
        <span class="cf-legend-item"><span class="cf-dot cf-dot--gray"></span>Deduplizierung · Duplikatfilter</span>
        <span class="cf-legend-item"><span class="cf-dot cf-dot--green"></span>Knowledge Engine · Neue Artikel</span>
        <span class="cf-legend-item"><span class="cf-dot cf-dot--orange"></span>Update Engine · Vorgänge</span>
        <span class="cf-legend-item"><span class="cf-dot cf-dot--violet"></span>Intelligence Engine · KI-Analyse</span>
      </div>
    </div>`;
}

const FEEDBACK_TYPE_META = {
  relevant: { label: "Relevant", cls: "fb-relevant" },
  nicht_relevant: { label: "Nicht relevant", cls: "fb-nichtrelevant" },
  falsch: { label: "Falsch", cls: "fb-falsch" },
  mehr_davon: { label: "Mehr davon", cls: "fb-mehr" },
  weniger_davon: { label: "Weniger davon", cls: "fb-weniger" },
  unklar: { label: "Unklar", cls: "fb-unklar" }
};

// Admin: Feedback-Inbox. Zeigt alle Rueckmeldungen, Admin kann auf erledigt setzen.
function renderAdminFeedbackSection(feedback) {
  const open = feedback.filter((item) => !item.done);
  const openCount = open.length;
  const rows = feedback.length
    ? feedback.map((item) => {
        const meta = FEEDBACK_TYPE_META[item.type] || { label: item.type || "—", cls: "fb-unklar" };
        return `
        <tr class="${item.done ? "admin-fb-done" : ""}">
          <td data-label="Typ"><span class="admin-fb-tag ${meta.cls}">${escapeHtml(meta.label)}</span></td>
          <td data-label="Bereich">${escapeHtml(item.area || "—")}</td>
          <td data-label="Thema">${escapeHtml(item.topic || "—")}${item.comment ? `<span class="admin-fb-comment">„${escapeHtml(item.comment)}"</span>` : ""}</td>
          <td data-label="Nutzer">${escapeHtml(item.userName || "—")}</td>
          <td data-label="Zeitpunkt" class="admin-last-login">${escapeHtml(formatBriefingDate(item.createdAt))}</td>
          <td data-label="Status" class="admin-actions-cell">
            ${item.done
              ? `<span class="admin-pill admin-pill-on">Erledigt</span>`
              : `<button class="account-logout" type="button" data-feedback-done="${escapeAttribute(item.id)}">Erledigt</button>`}
          </td>
        </tr>`;
      }).join("")
    : `<tr><td colspan="6" class="empty-state">Noch kein Feedback eingegangen.</td></tr>`;
  return `
    <div class="admin-card admin-card-flush">
      <div class="admin-card-header">
        <div>
          <h2 class="admin-section-title">Feedback-Inbox</h2>
          <p class="admin-section-sub">${openCount > 0 ? `${openCount} offen · ` : ""}${feedback.length} gesamt</p>
        </div>
      </div>
      <div class="admin-table-wrap">
        <table class="admin-table">
          <thead><tr><th>Typ</th><th>Bereich</th><th>Thema</th><th>Nutzer</th><th>Zeitpunkt</th><th></th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

// Admin: Mandatsprofile (read-only). Zeigt das politische/redaktionelle Profil je Mandat.
function renderAdminMandatesSection(mandates) {
  if (!mandates.length) {
    return `
    <div class="admin-card">
      <h2 class="admin-section-title">Mandatsprofile</h2>
      <p class="empty-state">Noch keine Mandatsprofile angelegt.</p>
    </div>`;
  }
  const field = (label, value) => {
    const text = Array.isArray(value) ? value.filter(Boolean).join(" · ") : value;
    return `<div class="admin-mandate-field"><span class="admin-mandate-key">${escapeHtml(label)}</span><span class="admin-mandate-val">${text ? escapeHtml(text) : "—"}</span></div>`;
  };
  const cards = mandates.map((m) => `
    <div class="admin-mandate-card">
      <div class="admin-mandate-head">
        <strong>${escapeHtml(m.fullName || m.id)}</strong>
        ${m.party ? `<span class="admin-role-tag admin-role-abgeordneter">${escapeHtml(m.party)}</span>` : ""}
      </div>
      <div class="admin-mandate-grid">
        ${field("Fraktion", m.faction)}
        ${field("Bundesland", m.state)}
        ${field("Wahlkreis", m.constituency)}
        ${field("Ausschüsse", m.committees)}
        ${field("Politische Schwerpunkte", m.focusTopics)}
        ${field("Relevante Themen", m.relevantTopics)}
        ${field("Ignorierte Themen", m.ignoreTopics)}
        ${field("Kommunikationsstil", m.communicationStyle)}
        ${field("Tonalität", m.tonality)}
        ${field("Zielgruppen", m.keyAudiences)}
        ${field("No-Go-Formulierungen", m.noGoPhrases)}
      </div>
    </div>`).join("");
  return `
    <div class="admin-card">
      <div class="admin-card-header" style="padding:0 0 4px">
        <div>
          <h2 class="admin-section-title">Mandatsprofile</h2>
          <p class="admin-section-sub">Politisches Profil je Mandat — steuert Helmuts Relevanzlogik</p>
        </div>
      </div>
      <div class="admin-mandate-list">${cards}</div>
    </div>`;
}

// These are different namespaces. Never derive a KO/vorgang identity from a
// recommendation id, title or legacy signal id. Preserve both API spellings.
function decisionIdentityFields(item) {
  return {
    knowledgeObjectId: item.knowledgeObjectId ?? item.knowledge_object_id,
    knowledge_object_id: item.knowledge_object_id ?? item.knowledgeObjectId,
    vorgangId: item.vorgangId ?? item.vorgang_id,
    vorgang_id: item.vorgang_id ?? item.vorgangId
  };
}

function decisionEntityId(item, camel, snake) {
  const values = [item?.[camel], item?.[snake]].filter((value) => value != null);
  if (values.some((value) => typeof value !== "string")) return "";
  const ids = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  return ids.length === 1 ? ids[0] : "";
}

function toDecision(item) {
  return {
    ...decisionIdentityFields(item),
    bueroBegruendung: item.bueroBegruendung,
    bueroAusschuesse: item.bueroAusschuesse,
    bueroQuellenbindung: item.bueroQuellenbindung,
    ereignisTeilrollen: item.ereignisTeilrollen,
    ereignisKontexte: item.ereignisKontexte,
    id: item.id,
    signalId: item.signalId,
    decision: item.decision,
    title: item.displayTitle || item.title,
    priorityLabel: priorityLabelForDecision(item),
    priorityType: priorityTypeForDecision(item),
    summary: twoSentenceSummary(item.summary || item.whyItMatters || item.recommendedAction),
    action: polishReferentText(item.recommendedAction),
    statement: item.suggestedStatement,
    whyNow: item.whyNow,
    whyItMatters: item.whyItMatters,
    inaction: polishReferentText(item.inactionConsequence),
    risk: item.riskNote,
    opportunity: item.opportunityNote,
    estimatedTime: `${item.estimatedTimeMinutes} Min.`,
    confidence: item.confidence,
    sourceCount: item.sourceCount,
    sources: item.sources || [],
    primarySource: item.primarySource || item.sources?.[0],
    politicalScore: item.politicalScore,
    mandateScore: item.mandateScore,
    committeeScore: item.ausschuss_bezug || item.committeeScore,
    citizenImpact: item.bürgerBetroffenheit || item.buergerBetroffenheit || item.citizenImpact,
    mediaPressure: item.medienDruck || item.mediaPressure,
    timeUrgency: item.zeitlicheDringlichkeit || item.timeUrgency,
    reactionChance: item.reaktionsChance || item.reactionChance,
    riskIfIgnoredScore: item.risikoBeiNichtstun || item.riskIfIgnoredScore,
    finalScore: item.finalScore,
    totalScore: item.totalScore,
    taskTemplate: item.taskTemplate,
    memory: item.memory || null,
    personalRelevanceExplanation: item.personal_relevance_explanation || item.personalRelevanceExplanation || item.whyItMatters,
    consequenceIfIgnored: item.consequence_if_ignored || item.inactionConsequence,
    possibleUpside: item.possible_upside || item.opportunityNote,
    actionType: item.action_type || item.actionType,
    recommendedCommunication: item.recommendedCommunication,
    recommendedChannel: item.recommendedChannel,
    deadline: item.deadline || item.taskTemplate?.dueDate,
    urgency: item.urgency,
    statusChange: item.status_change,
    changeReason: item.change_reason,
    lageMovement: item.lageMovement || null,
    lageMovementReason: item.lageMovementReason || item.lageMovement?.reason || "",
    lageDevelopment: item.lageDevelopment || item.lageMovement?.development || "",
    sourceFreshness: item.sourceFreshness || item.lageMovement?.sourceFreshness || "",
    priorityTrend: item.priorityTrend || item.lageMovement?.priorityTrend || "",
    relevanceScore: item.relevance_score || item.finalScore || item.totalScore
  };
}

function recommendationToDecisionItem(recommendation) {
  return {
    ...decisionIdentityFields(recommendation),
    ereignisTeilrollen: recommendation.ereignisTeilrollen,
    ereignisKontexte: recommendation.ereignisKontexte,
    id: recommendation.id,
    // V3 item.signalId is the explicit KO id; legacy signals remain separate.
    signalId: recommendation.signal_id ?? recommendation.knowledge_object_id,
    title: recommendation.displayTitle || recommendation.title,
    topic: recommendation.topic,
    summary: recommendation.summary,
    recommendedAction: recommendation.recommended_action,
    suggestedStatement: recommendation.communication_recommendation,
    whyNow: recommendation.change_reason,
    whyItMatters: recommendation.personal_relevance_explanation,
    inactionConsequence: recommendation.consequence_if_ignored,
    riskNote: recommendation.consequence_if_ignored,
    opportunityNote: recommendation.possible_upside,
    estimatedTimeMinutes: recommendation.estimated_effort_minutes,
    confidence: recommendation.confidence,
    sourceCount: recommendation.source_count,
    sources: recommendation.sources,
    primarySource: recommendation.primarySource,
    politicalScore: recommendation.politicalScore,
    mandateScore: recommendation.mandateScore,
    ausschuss_bezug: recommendation.ausschuss_bezug,
    bürgerBetroffenheit: recommendation.bürgerBetroffenheit,
    buergerBetroffenheit: recommendation.buergerBetroffenheit,
    medienDruck: recommendation.medienDruck,
    zeitlicheDringlichkeit: recommendation.zeitlicheDringlichkeit,
    reaktionsChance: recommendation.reaktionsChance,
    risikoBeiNichtstun: recommendation.risikoBeiNichtstun,
    finalScore: recommendation.finalScore,
    totalScore: recommendation.relevance_score,
    priority: recommendation.relevance_score,
    // Entscheidung kommt vom Server (V3 Decision Engine) — der Client rechnet die
    // Schwelle NICHT mehr selbst nach (Server ist die einzige Quelle der Wahrheit).
    decision: recommendation.decision,
    classification: recommendation.priorityType === "risk" ? "risk" : "opportunity",
    action_type: recommendation.action_type,
    recommendedCommunication: recommendation.recommendedCommunication,
    recommendedChannel: recommendation.recommendedChannel,
    deadline: recommendation.deadline,
    urgency: recommendation.urgency,
    status_change: recommendation.status_change,
    change_reason: recommendation.change_reason,
    lageMovement: recommendation.lageMovement || null,
    lageMovementReason: recommendation.lageMovementReason || recommendation.lageMovement?.reason || "",
    lageDevelopment: recommendation.lageDevelopment || recommendation.lageMovement?.development || "",
    sourceFreshness: recommendation.sourceFreshness || recommendation.lageMovement?.sourceFreshness || "",
    priorityTrend: recommendation.priorityTrend || recommendation.lageMovement?.priorityTrend || "",
    personal_relevance_explanation: recommendation.personal_relevance_explanation,
    consequence_if_ignored: recommendation.consequence_if_ignored,
    possible_upside: recommendation.possible_upside,
    learningReason: recommendation.learningReason || "",
    status: recommendation.status || "",
    feedback: recommendation.feedback || "",
    taskTemplate: recommendation.taskTemplate
  };
}

function polishReferentText(value) {
  const text = String(value || "").trim();
  if (!text) return text;
  const normalized = text
    .replace(/^Du solltest das analysieren\s+(das|den|die)\s+(.+?)\s+und\s+bereite\s+(.+?)\s+vor\b/i, "Du solltest $1 $2 analysieren und $3 vorbereiten")
    .replace(/^Du solltest das prüfen\s+(das|den|die)\s+(.+?)\s+und\s+bereite\s+(.+?)\s+vor\b/i, "Du solltest $1 $2 prüfen und $3 vorbereiten");
  if (normalized !== text) return normalized;
  const analyzePrepare = text.match(/^Du solltest das analysieren\s+(das|den|die)\s+(.+?)\s+und\s+bereite\s+(.+?)\s+vor(,?\s+.+)?\.?$/i);
  if (analyzePrepare) {
    return `Du solltest ${analyzePrepare[1]} ${analyzePrepare[2]} analysieren und ${analyzePrepare[3]} vorbereiten${analyzePrepare[4] || ""}.`;
  }
  const analyze = text.match(/^Du solltest das analysieren\s+(das|den|die)\s+(.+?)\.?$/i);
  if (analyze) {
    return `Du solltest ${analyze[1]} ${analyze[2]} analysieren.`;
  }
  const check = text.match(/^Du solltest das prüfen\s+(das|den|die)\s+(.+?)\.?$/i);
  if (check) {
    return `Du solltest ${check[1]} ${check[2]} prüfen.`;
  }
  const prepare = text.match(/^Du solltest bereite\s+(.+?)\s+vor\.?$/i);
  if (prepare) {
    return `Du solltest ${prepare[1]} vorbereiten.`;
  }
  const read = text.match(/^Du solltest lies\s+(.+?)\.?$/i);
  if (read) {
    return `Du solltest ${read[1]} lesen.`;
  }
  return text
    .replace(/\bDu solltest analysiere\b/gi, "Du solltest das analysieren")
    .replace(/\bDu solltest prüfe\b/gi, "Du solltest das prüfen")
    .replace(/\bDu solltest bereite\b/gi, "Du solltest vorbereiten")
    .replace(/\bDu solltest lies\b/gi, "Du solltest die Quellen lesen")
    .replace(/\bDu solltest entwickle\b/gi, "Du solltest eine Linie entwickeln")
    .replace(/\bDu solltest formuliere\b/gi, "Du solltest eine Formulierung vorbereiten");
}

function render() {
  if (mandateSwitchPending) return;
  if (!privateAccess || !profile?.id || profile.id !== activePoliticianId) return;
  // Eintritts-Animationen (Karten/Refresh-Screen) nur bei echtem (Wieder-)Eintritt
  // abspielen: Ansichtswechsel ODER ein bewusst gesetzter Einmal-Schuss. Alle
  // übrigen Rebuilds (Hintergrund-Nachladen von Parlament/Office, Refresh-Fortschritt)
  // bleiben ruhig -> keine mehrfach aufpoppenden Karten. Klasse VOR innerHTML setzen,
  // damit die neu gemounteten Knoten den Zustand sehen.
  const enterAnim = animateNextRender || currentView !== lastAnimatedView;
  const pageScroll = currentView === lastAnimatedView ? (app.querySelector(".ui-page")?.scrollTop || 0) : 0;
  if (app) app.classList.toggle("anim-enter", enterAnim);
  app.innerHTML = `
    <div class="app-frame view-${escapeAttribute(currentView || "")}${currentView === "briefing" && uiLageDetailOpen ? " ui-lage-detail-open" : ""}">
      ${renderSidebar()}
      <div class="content-shell" ${onboardingActive ? "inert" : ""}>
        ${renderTopbar()}
        <div class="ui-page" id="uiPage" tabindex="-1">${renderView()}${renderUiFooter("ui-footer--inline")}</div>
        ${renderUiFooter()}
      </div>
      ${renderMobileDock()}
      ${renderUpdatesPanel()}
      ${renderTaskHandoffPanel()}
      ${renderOfficeFormatSheet()}
      ${renderOnboarding()}
    </div>
  `;
  const page = app.querySelector(".ui-page");
  if (page) {
    page.scrollTop = pageScroll;
    // Design-Ruhe 17.12.2026: Die Kopfleiste gleitet beim Runterscrollen weg und kommt beim Hochscrollen zurück
    // (nur Darstellung; Inhalt und Bedienung der Leiste bleiben unverändert).
    let letzteScrollPosition = page.scrollTop;
    const hauptansicht = ["helmut", "briefing", "radar", "office", "office-detail"].includes(currentView);
    const syncCompactHeader = () => {
      const jetzt = page.scrollTop;
      const diff = jetzt - letzteScrollPosition;
      page.parentElement.classList.toggle("ui-is-scrolled", jetzt > 160);
      if (jetzt <= 160 || diff < -6) page.parentElement.classList.remove("ui-topbar-hidden");
      else if (diff > 6) page.parentElement.classList.add("ui-topbar-hidden");
      if (Math.abs(diff) > 6) letzteScrollPosition = jetzt;
      // Sobald der grosse Seitentitel unter der Kopfleiste verschwindet, nennt die Leiste die Seite (Briefing, Lage, Radar, Büro).
      const titel = hauptansicht ? Array.from(page.querySelectorAll("h1")).find(h => h.offsetHeight) : null;
      const leiste = page.parentElement.querySelector(".topbar");
      page.parentElement.classList.toggle("ui-seitenname", hauptansicht && jetzt > 0
        && (titel ? titel.getBoundingClientRect().bottom <= page.getBoundingClientRect().top + Math.min(leiste?.offsetHeight || 64, 72) : jetzt > 84));
    };
    syncCompactHeader();
    page.addEventListener("scroll", syncCompactHeader, { passive: true });
  }
  lastAnimatedView = currentView;
  animateNextRender = false;
  hideStartupSplash();
  try {
    bindActions();
    const officeSheet = app.querySelector("[data-office-format-sheet]");
    if (officeSheet && !officeSheet.open) officeSheet.showModal();
    updateBerlinClock();
    startBerlinClock();
  } catch (error) {
    console.warn("Helmut rendered, post-render binding failed", error);
  }
}

function hideStartupSplash() {
  // The requested view (or an honest login/error state) is ready. Reveal it in
  // the same frame instead of adding a fixed wait and a second fade animation.
  document.body.classList.remove("is-loading");
  document.body.classList.add("app-ready", "splash-gone");
}

// Shared presentation components. These read the already loaded client state;
// they never load data, start the motor or write to a backend.
let uiLageSelectedId = "";
let uiLageDetailOpen = false;
let uiLageExpanded = false;

// Nur lokale Lage-Navigation: History ist keine Daten- oder Zugriffsquelle.
// Pro Seitenlauf/Privatkontext gebunden; alte Mandats- und Login-Eintraege bleiben inert.
const uiLageHistoryPage = `${Date.now()}:${Math.random()}`;
let uiLageHistoryEpoch = 0;
let uiLageHistoryPending = false;
function lageHistoryEntry(state = window.history?.state) {
  const entry = state && state.helmutLage;
  return privateAccess && !mandateSwitchPending && profile?.id === activePoliticianId
    && entry?.scope === `${uiLageHistoryPage}:${uiLageHistoryEpoch}`
    && entry.mandateId === activePoliticianId ? entry : null;
}
function writeLageHistory(entry, push = false) {
  try {
    const previous = window.history.state;
    const state = previous && typeof previous === "object" ? { ...previous } : {};
    if (entry) state.helmutLage = { ...entry, scope: `${uiLageHistoryPage}:${uiLageHistoryEpoch}`, mandateId: activePoliticianId };
    else delete state.helmutLage;
    window.history[push ? "pushState" : "replaceState"](state, "");
    return true;
  } catch (_) { return false; } // Die normale Detailbedienung bleibt bei gesperrter History nutzbar.
}
function clearLageHistory() {
  ++uiLageHistoryEpoch; uiLageHistoryPending = false; uiLageSelectedId = ""; uiLageDetailOpen = false; uiLageExpanded = false;
  radarSignalsExpanded = false;
  writeLageHistory(null);
}
function rememberLageHistory(id) {
  if (!window.matchMedia?.("(max-width: 767px)").matches || !privateAccess
    || mandateSwitchPending || profile?.id !== activePoliticianId) return;
  const current = lageHistoryEntry();
  const origin = current?.kind === "detail" ? current.origin : currentView;
  const scrollTop = current?.kind === "detail" ? current.scrollTop || 0 : app.querySelector(".ui-page")?.scrollTop || 0;
  if (current?.kind !== "detail") {
    const back = currentView === "briefing" ? { kind: "list", id, scrollTop } : { kind: "view", view: currentView, scrollTop };
    if (currentView === "helmut" && app.querySelector(".ui-hero-details")?.open) back.briefingDetailsOpen = true;
    if (!writeLageHistory(back)) return;
    writeLageHistory({ kind: "detail", id, origin, scrollTop }, true);
  } else writeLageHistory({ kind: "detail", id, origin, scrollTop });
}
function restoreLageHistory(state) {
  const entry = lageHistoryEntry(state);
  if (!entry) return false;
  const scrollTop = Number.isFinite(entry.scrollTop) ? Math.max(0, entry.scrollTop) : 0;
  if (entry.kind === "view") {
    if (!VIEW_PERSIST_SAFE.has(entry.view) || (entry.view === "admin" && userRole() !== "admin")) return false;
    currentView = entry.view; uiLageDetailOpen = false;
  } else if (entry.kind === "list" || entry.kind === "detail") {
    const found = lageVisibleVorgaenge(lageData()).some(v => lageAnzeigeId(v) === entry.id);
    currentView = "briefing"; uiLageDetailOpen = entry.kind === "detail" && found;
    uiLageSelectedId = found ? entry.id : "";
    if (found && lageVisibleVorgaenge(lageData()).findIndex(v => lageAnzeigeId(v) === entry.id) >= 5) uiLageExpanded = true;
    if (entry.kind === "detail" && !found) writeLageHistory({ kind: "list", scrollTop });
  } else return false;
  navOpen = false; updatesOpen = false; persistView(currentView); render();
  if (entry.kind === "view" && entry.view === "helmut" && entry.briefingDetailsOpen === true) {
    const details = app.querySelector(".ui-hero-details");
    if (details) details.open = true;
  }
  app.querySelector(".ui-page")?.scrollTo({ top: uiLageDetailOpen ? 0 : scrollTop, behavior: "instant" });
  if (uiLageDetailOpen) app.querySelector(".ui-mobile-back")?.focus({ preventScroll: true });
  else Array.from(app.querySelectorAll("[data-ui-lage-select]")).find(el => el.dataset.uiLageSelect === entry.id)?.focus({ preventScroll: true });
  return true;
}
window.addEventListener("popstate", event => {
  if (mandateSwitchPending) { uiLageHistoryPending = true; return; }
  restoreLageHistory(event.state);
});

// Aktive Seite: dasselbe Zeichen ausgefuellt, damit sie nicht nur an der Farbe erkennbar ist.
function uiNavIcon(id) {
  const voll = {
    helmut: '<path d="M12 3 3.5 9.6V21h6.2v-6.6h4.6V21h6.2V9.6z" fill="currentColor"/>',
    briefing: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M6.4 2.2h7.9l4.9 4.9v13.3a1.4 1.4 0 0 1-1.4 1.4H6.4A1.4 1.4 0 0 1 5 20.4V3.6A1.4 1.4 0 0 1 6.4 2.2zM8.7 11.2v1.7h6.8v-1.7zM8.7 15.2v1.7h6.8v-1.7z"/>',
    radar: '<circle cx="12" cy="12" r="8.9" stroke-width="2"/><circle cx="12" cy="12" r="4.8" fill="currentColor" stroke="none"/>',
    office: '<path d="M8.5 6.5V4h7v2.5" stroke-width="1.9"/><path fill="currentColor" stroke="none" d="M4.6 6.2h14.8a2.4 2.4 0 0 1 2.4 2.4v3.1H2.2V8.6a2.4 2.4 0 0 1 2.4-2.4zM2.2 13.3h19.6v6.1a2.4 2.4 0 0 1-2.4 2.4H4.6a2.4 2.4 0 0 1-2.4-2.4z"/>'
  }[id];
  return isMobileNavActive(id) && voll
    ? `<svg class="ui-icon ui-icon--voll" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${voll}</svg>`
    : uiIcon(id);
}

function uiIcon(name) {
  const paths = {
    helmut: '<path d="m3 10 9-7 9 7M5 9v12h5v-7h4v7h5V9"/>',
    briefing: '<path d="M6 3h8l4 4v14H6zM14 3v5h5M9 12h6M9 16h6"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    office: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V4h8v3M3 12h18"/>',
    bell: '<path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 21h4"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    back: '<path d="m15 5-7 7 7 7"/>',
    share: '<path d="M12 16V3m-5 5 5-5 5 5M5 12v9h14v-9"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
    source: '<ellipse cx="12" cy="5" rx="7" ry="3"/><path d="M5 5v14c0 4 14 4 14 0V5M5 12c0 4 14 4 14 0"/>'
  };
  return `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] || paths.briefing}</svg>`;
}

// Nur persönliche Ansprache in vorhandener UI/Einordnung, keine Änderung an Originaltiteln.
function uiSieText(value) {
  return String(value == null ? "" : value)
    .replace(/\b[Dd]u solltest\b/g, "Sie sollten")
    .replace(/\b[Dd]u kannst\b/g, "Sie können")
    .replace(/\b[Dd]u musst\b/g, "Sie müssen")
    .replace(/\b[Dd]u wurdest\b/g, "Sie wurden")
    .replace(/\bwurdest du\b/g, "wurden Sie")
    .replace(/\b(kannst|solltest|musst|hast|bist) du\b/gi, (match, verb) => {
      const form = { kannst: "können", solltest: "sollten", musst: "müssen", hast: "haben", bist: "sind" }[verb.toLowerCase()];
      return `${verb[0] === verb[0].toUpperCase() ? form[0].toUpperCase() + form.slice(1) : form} Sie`;
    })
    .replace(/\b[Dd]u wirst\b/g, "Sie werden")
    .replace(/\b[Dd]u hast\b/g, "Sie haben")
    .replace(/\b[Dd]u bist\b/g, "Sie sind")
    .replace(/\b[Dd]einen\b/g, "Ihren").replace(/\b[Dd]einem\b/g, "Ihrem")
    .replace(/\b[Dd]einer\b/g, "Ihrer").replace(/\b[Dd]eines\b/g, "Ihres")
    .replace(/\b[Dd]eine\b/g, "Ihre").replace(/\b[Dd]ein\b/g, "Ihr")
    .replace(/\b[Dd]ich\b/g, "Sie").replace(/\b[Dd]ir\b/g, "Ihnen")
    .replace(/\bPrüfe\b/g, "Prüfen Sie").replace(/\bBereite\b/g, "Bereiten Sie")
    .replace(/\bLies\b/g, "Lesen Sie");
}

// Die persoenliche Ansprache darf einen explizit zitierten Originaltitel
// nicht umschreiben. Escaping erfolgt weiterhin erst beim jeweiligen Renderer.
function uiRelevanzText(value) {
  const text = String(value == null ? "" : value);
  const start = text.indexOf("Die Quelle berichtet: „"), end = text.lastIndexOf("“");
  if (start < 0 || end < start + "Die Quelle berichtet: „".length) return uiSieText(text);
  return uiSieText(text.slice(0, start)) + text.slice(start, end + 1) + uiSieText(text.slice(end + 1));
}

const CUSTOMER_COMPACT_QUERY = "(max-width: 767px)";

function compactCustomerLayout() {
  return typeof window !== "undefined" && window.matchMedia?.(CUSTOMER_COMPACT_QUERY)?.matches === true;
}

function renderCustomerDisclosure(label, content) {
  if (!content) return "";
  return `<details class="ui-customer-disclosure">
    <summary>${escapeHtml(label)}${uiIcon("chevron")}</summary>
    <div class="ui-customer-disclosure-content">${content}</div>
  </details>`;
}

// Profilkontext der vorhandenen Mandatsebene. Keine neue Profilklassifikation.
function renderUiMandateContext() {
  const parliament = profileParliamentType();
  const state = lageField(profile?.state || profile?.bundesland);
  const label = parliament === "Landtag" && state === "Berlin" ? "Abgeordnetenhaus Berlin"
    : parliament === "Landtag" && state === "Brandenburg" ? "Landtag Brandenburg"
    : parliament ? [parliament, parliament === "Landtag" ? state : ""].filter(Boolean).join(" · ")
    : "Mandatsebene nicht hinterlegt";
  const values = value => (Array.isArray(value) ? value : [value])
    .filter(v => typeof v === "string" && v.trim()).map(lageField).join(" · ") || "Nicht hinterlegt";
  const rows = [
    ["Fachzuständigkeit", values(profile?.reportingTopics || profile?.berichterstatter_themen)],
    ["Schwerpunkte", values(profile?.focusTopics || profile?.fachpolitische_schwerpunkte || profile?.topics)],
    ["Ausschussmitgliedschaft", values(profile?.committees || profile?.ausschuesse || profile?.committee)],
    ["Stellvertretung im Ausschuss", values(profile?.deputyCommittees || profile?.stellvertretende_ausschuesse)],
    ["Wahlkreis", values(profile?.constituency || profile?.wahlkreis)],
    ["Bundesland", state || "Nicht hinterlegt"]
  ];
  return `<details class="ui-mandate-context ui-source-evidence"><summary>Mandat: ${escapeHtml(label)}</summary>
    <dl>${rows.map(([key, value]) => `<div><dt>${key}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>
    <p class="ui-evidence-note">Profilangaben sind keine Belege für einen einzelnen Vorgang. Dessen Mandatsbezug wird nur angezeigt, wenn er mitgeliefert wird.</p>
  </details>`;
}

// Design 18.12.2026: dieselbe Datumszeile wie im Seitenkopf der anderen Reiter (Büro-Kopf).
function uiKopfDatum() {
  try { return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date()); }
  catch (_) { return ""; }
}

function renderUiPageHeader(title, subtitle = "", extra = "", ohneMandat = false) {
  const dateLabel = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  return `<header class="ui-page-header">
    <p class="ui-date">${escapeHtml(dateLabel)}${["helmut", "briefing", "radar"].includes(currentView) ? `<span class="ui-date-zone"> · Berliner Zeit</span>` : ""}</p>
    <h1>${escapeHtml(title)}</h1>
    ${subtitle ? `<p class="ui-page-subtitle">${escapeHtml(subtitle)}</p>` : ""}
    ${!ohneMandat && ["helmut", "briefing", "radar"].includes(currentView) ? renderUiMandateContext() : ""}
    ${extra}
  </header>`;
}

function renderUiEmpty(title, detail) {
  return `<div class="ui-empty" role="status"><span class="ui-priority-dot" aria-hidden="true"></span><h2>${escapeHtml(title)}</h2><p>${escapeHtml(detail)}</p></div>`;
}

function renderUiFooter(variant = "") {
  const label = currentView === "settings" || isProfileEditorView()
    ? "Ihr Mandatsprofil steuert die persönliche Einordnung."
    : ["helmut", "briefing", "radar", "office", "office-detail", "tasks"].includes(currentView)
      ? "Quellen und Stand finden Sie direkt bei den angezeigten Inhalten."
      : "Quellen und Stand finden Sie direkt bei den angezeigten Inhalten.";
  // Zwei Platzierungen derselben Zeile: Desktop am Fensterrand, mobil am
  // Inhaltsende (Design). Per CSS ist je Breite genau eine sichtbar.
  return `<footer class="ui-footer ${variant}">${uiIcon("source")}<span>${escapeHtml(label)}</span>${previewMode ? '<span class="ui-preview-label">Vorschau · Beispieldaten</span>' : ""}</footer>`;
}

function renderUiAccountTools() {
  const roles = roleNavItems();
  const showAdministration = isAccountMode() && userRole() === "admin";
  const showSwitcher = isAccountMode() && currentUser && allowedProfiles.length > 1;
  if (!roles.length && !showSwitcher && !showAdministration) return "";
  return `<section class="ui-account-tools" aria-label="Weitere Arbeitsbereiche">
    ${showSwitcher ? `<label>Mandat wählen<select class="account-switch" data-profile-switch>${allowedProfiles.map(entry => `<option value="${escapeAttribute(entry.id)}" ${entry.id === activePoliticianId ? "selected" : ""}>${escapeHtml(entry.name)}</option>`).join("")}</select></label>` : ""}
    ${roles.map(([id, label]) => `<button class="secondary-button" type="button" data-view="${escapeAttribute(id)}">${escapeHtml(label)}</button>`).join("")}
    ${showAdministration ? '<a class="secondary-button" href="/verwaltung/einfach/">Verwaltung öffnen</a>' : ""}
  </section>`;
}

function renderSidebar() {
  const displayName = currentUser?.name || profile?.fullName || "Profil";
  const displayRole = currentUser ? roleLabel(currentUser.role) : (profile?.function || "MdB");
  const initials = displayName.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const showSwitcher = isAccountMode() && currentUser && allowedProfiles.length > 1;
  const profileSwitcher = showSwitcher
    ? `<select class="account-switch" data-profile-switch aria-label="Mandat wählen">
        ${allowedProfiles.map((entry) => `<option value="${escapeAttribute(entry.id)}" ${entry.id === activePoliticianId ? "selected" : ""}>${escapeHtml(entry.name)}</option>`).join("")}
      </select>`
    : "";
  return `
    <aside class="sidebar ${navOpen ? "open" : ""}" ${onboardingActive ? "inert" : ""}>
      <div>
        <div class="brand"><span>Helmut</span><small>Was jetzt zählt.</small></div>
        <nav class="nav-list" aria-label="Hauptnavigation">
          ${navItems.map(([id, label]) => `<button class="${isMobileNavActive(id) ? "active" : ""}" ${isMobileNavActive(id) ? 'aria-current="page"' : ""} type="button" data-view="${id}">${uiNavIcon(id)}<span>${label}</span>${id === "helmut" && hasNewHelmutAssessment() ? `<i class="helmut-new-dot"></i>` : ""}</button>`).join("")}
          ${roleNavItems().map(([id, label]) => `<button class="${currentView === id ? "active" : ""}" type="button" data-view="${id}">${label}</button>`).join("")}
        </nav>
      </div>
      <div class="sidebar-foot">
        ${profileSwitcher}
        <button class="sidebar-user-card" type="button" data-view="settings" aria-label="Profil und Einstellungen öffnen" ${currentView === "settings" || isProfileEditorView() ? 'aria-current="page"' : ""}>
          <div class="sidebar-user-avatar">${escapeHtml(initials)}</div>
          <div class="sidebar-user-info">
            <strong>${escapeHtml(displayName)}</strong>
            <span>${escapeHtml(displayRole)}</span>
          </div>
        </button>
        ${isAccountMode() && currentUser ? `<button class="account-logout sidebar-logout" type="button" data-logout>Abmelden</button>` : ""}
      </div>
    </aside>
  `;
}

function renderMobileDock() {
  return `
    <nav class="mobile-dock" aria-label="Mobile Navigation" ${onboardingActive ? "inert" : ""}>
      ${mobileNavItems.map(([id, label]) => `
        <button class="nav-${escapeAttribute(id)} ${isMobileNavActive(id) ? "active" : ""}" ${isMobileNavActive(id) ? 'aria-current="page"' : ""} type="button" data-view="${id}">
          ${uiNavIcon(id)}
          ${id === "office" && actionableOfficeTaskCount() ? `<i>${escapeHtml(String(actionableOfficeTaskCount()))}</i>` : ""}
          ${id === "helmut" && hasNewHelmutAssessment() ? `<i class="helmut-new-dot"></i>` : ""}
          ${escapeHtml(label)}
        </button>
      `).join("")}
    </nav>
  `;
}

function isMobileNavActive(id) {
  if (currentView === "detail" || currentView === "vorgang") return (detailOriginView || "briefing") === id;
  if (id === "briefing") return currentView === "briefing";
  if (id === "office") return currentView === "office" || currentView === "office-detail" || currentView === "communication" || currentView === "tasks";
  if (id === "helmut") return currentView === "helmut";
  return currentView === id;
}

// Rollenabhaengige Navigationseintraege (nur im Account-Modus).
function roleNavItems() {
  if (!isAccountMode()) return [];
  const items = [];
  const role = userRole();
  if (DAILY_INPUT_ENABLED && (role === "referent" || role === "admin")) items.push(["daily-input", "Tagesinput"]);
  return items;
}

function uiStatusTon(label) {
  return /fehler|störung|fehlgeschlagen/i.test(label) ? "error" : /^aktuell$/i.test(label) ? "fresh" : "stale";
}

function renderTopbar() {
  const hasUpdates = hasUnreadUpdates();
  const statusLabel = displayStatusLabel();
  const title = ({ helmut: "Briefing", briefing: "Lage", radar: "Radar", office: "Büro", "office-detail": "Büro", settings: "Profil & Einstellungen", "profile-settings": "Mandat", "profile-topics": "Schwerpunkte", "profile-style": "Schreibstil", admin: "Admin", "daily-input": "Tagesinput" })[currentView] || "Helmut";
  const tone = uiStatusTon(statusLabel);
  return `
    <header class="topbar">
      <span class="ui-compact-title" aria-hidden="true">${escapeHtml(title)}</span>
      <button class="menu-button ${navOpen ? "close" : ""}" type="button" data-menu aria-label="${navOpen ? "Menü schließen" : "Menü öffnen"}">
        ${navOpen ? "×" : "<span></span><span></span><span></span>"}
      </button>
      <span class="topbar-brand">Helmut</span>
      <div class="topbar-meta">
        <span class="ui-status ui-status--${tone}${["helmut", "briefing", "radar", "office", "office-detail"].includes(currentView) && (tone !== "error" || currentView === "radar") && !previewMode ? " ui-status--unter-titel" : ""}"><i aria-hidden="true"></i><span data-berlin-clock>${renderBerlinClockLabel(statusLabel)}</span></span>
        <button class="update-heart ${hasUpdates ? "has-updates" : ""}" type="button" data-updates aria-expanded="${updatesOpen ? "true" : "false"}" title="${hasUpdates ? "Mitteilungen anzeigen" : "Keine neuen Mitteilungen"}" aria-label="${hasUpdates ? "Mitteilungen anzeigen" : "Keine neuen Mitteilungen"}">
          ${uiIcon("bell")}
          <i></i>
        </button>
        <button class="profile-avatar" type="button" data-view="settings" aria-label="Profil öffnen">
          ${escapeHtml(profileInitials())}
        </button>
      </div>
    </header>
  `;
}

function renderUpdatesPanel() {
  const updates = notificationItems();
  return `
    <div class="updates-layer ${updatesOpen ? "open" : ""}" data-updates-layer>
      <aside class="updates-panel" aria-label="Benachrichtigungen">
        <div class="updates-head">
          <div>
            <span>Benachrichtigungen</span>
            <h2>Mitteilungen</h2>
          </div>
          <button type="button" data-close-updates aria-label="Benachrichtigungen schließen">×</button>
        </div>
        <div class="updates-list">
          ${updates.length ? updates.map(renderNotificationItem).join("") : `<p class="empty-state">Keine neuen Mitteilungen.</p>`}
        </div>
        <button class="updates-radar-link" type="button" data-view="radar">Alle Erwähnungen ansehen</button>
      </aside>
    </div>
  `;
}

function renderNotificationItem(item) {
  const receivedLine = item.receivedAt ? `<small class="notification-time">Eingetroffen: ${escapeHtml(formatBriefingDate(item.receivedAt))}</small>` : "";
  if (item.href) {
    return `
      <a class="notification-row ${item.type}" href="${escapeAttribute(item.href)}" target="_blank" rel="noopener noreferrer">
        <span>${escapeHtml(item.label)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.summary)}</p>
        <small>${escapeHtml(item.meta)}</small>
        ${receivedLine}
      </a>
    `;
  }
  return `
    <button class="notification-row ${item.type}" type="button" data-detail="${escapeHtml(item.decisionId)}">
      <span>${escapeHtml(item.label)}</span>
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.summary)}</p>
      <small>${escapeHtml(item.meta)}</small>
      ${receivedLine}
    </button>
  `;
}

function renderView() {
  if (currentView === "vorgang") return renderVorgangDetailView();
  if (currentView === "detail") return renderDetailView();
  if (currentView === "communication") return renderCommunicationView();
  if (currentView === "office" || currentView === "tasks") return renderOfficeView();
  if (currentView === "office-detail") return renderOfficeView();
  if (currentView === "topics") return renderTopicsView();
  if (currentView === "radar") return renderRadarView();
  if (currentView === "helmut") return renderHelmutView();
  if (isProfileEditorView()) return renderProfileSettingsView();
  if (currentView === "settings") return renderSettingsView();
  if (currentView === "admin") return renderAdminView();
  if (currentView === "daily-input") return renderDailyInputView();
  return renderLageView();
}

// ─────────────────────────────────────────────────────────────────────────
// Lage — reine Übersicht bereits vorhandener, quellengestützter Vorgänge.
// Beantwortet AUSSCHLIESSLICH "Worüber muss ich heute Bescheid wissen?".
// Fakten, Bedeutung und Quellen bleiben hier. Empfehlungen werden im Briefing
// gezeigt; derselbe Empfehlungstext wird weder auf Karten noch im Detail kopiert.
//
// Titel, Kurzfassung, Warum-wichtig, Empfehlung und Kategorie kommen bevorzugt
// aus den vom V3-Verstehensschritt EINMALIG erzeugten, dauerhaft gespeicherten
// Feldern (v.displayTitle/displaySummary/whyRelevant/recommendation/
// displayCategory) — hier findet KEINE KI-Umformulierung/-Kürzung statt, nur
// Anzeige bereits gespeicherter Werte. Ältere Vorgänge ohne diese Felder nutzen
// einen rein deterministischen Fallback (nie ein KI-Aufruf beim Rendern, nie
// ein mitten im Satz abgeschnittener Titel).
// ─────────────────────────────────────────────────────────────────────────

function lageAnzeigeId(v) {
  return String(v?.anzeigeId || v?.vorgangId || v?.id || "");
}

function lageData() {
  return (briefing && briefing.lageBriefing) || null;
}

function lageVorgangZumBriefing(item) {
  if (!item || !item.id) return null;
  const treffer = lageVisibleVorgaenge(lageData())
    .find(v => !v.quellenhinweis && String(v.vorgangId || v.id) === String(item.id)) || null;
  // Auch der Verweis ins Briefing darf den Leerhinweis nicht weitertragen.
  return treffer ? lageOhneTitelmeldung(treffer) : null;
}

function lageBriefingVerweis(v) {
  if (v.quellenhinweis) return "";
  const state = briefing && briefing.currentHelmutState;
  if (!state || !state.primaryItem || state.status === "error" || state.errorState
      || String(state.primaryItem.id) !== String(v.vorgangId || v.id)) return "";
  return `<button class="secondary-button compact-button" type="button" data-view="helmut">Empfehlung im Briefing öffnen</button>`;
}

function briefingLageVerweis(item) {
  const v = lageVorgangZumBriefing(item);
  return v ? `<button class="secondary-button compact-button" type="button" data-lage-verweis data-vorgang="${escapeAttribute(lageAnzeigeId(v))}">Einordnung und Quellen in der Lage öffnen</button>` : "";
}

function lageDateLabel() {
  try {
    return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  } catch (_) { return ""; }
}

// Quellenregel (Quellenpflicht-Sprint 2026-08-22): nur Vorgänge, bei denen mindestens
// EINE Quelle eine echte ÖFFNENDE https-URL trägt (https, kein Google-Proxy, keine
// bloße Herausgeber-Startseite), dürfen erscheinen. Ein bloßer Zählerwert
// (sourceCount) ohne öffnende Quelle genügt nicht mehr — Parität zur Server-Auswahl
// (lib/helmut/lage.js lageHasRealSource).
function lageHasSource(v) {
  if (!v) return false;
  const sources = Array.isArray(v.sources) ? v.sources : [];
  return sources.some((s) => {
    const url = s && s.url;
    if (!url || !/^https:\/\//i.test(String(url))) return false;
    return !isGoogleArticleProxy(url) && !isLikelyPublisherHomepage(url);
  });
}

// ── Sichtbare Lage-Menge — der SERVER wählt zentral aus (lib/helmut/lage.js
// selectLageVorgaenge: moderne Vorgänge zuerst, danach die übrigen belegten,
// gemischt). Der Client übernimmt diese Auswahl 1:1 und filtert nur defensiv
// auf echte Quellen. FRÜHER stand hier eine Entweder-oder-Spiegelung mit
// strengerer 5-Feld-Definition: sobald EINE vollständige Karte existierte,
// verschwanden alle übrigen belegten, vom Server gelieferten Karten — das
// machte den Server-Fix wirkungslos ("nur zwei Karten"-Klasse). Keine
// Auswahlregel mehr im Client doppeln: Kopfzahl und Karussell stammen beide
// aus DERSELBEN Server-Menge.
function lageVisibleVorgaenge(data) {
  const list = (data && Array.isArray(data.vorgaenge)) ? data.vorgaenge : [];
  return list.filter(lageHasSource).filter((v) => !lageAusblenden(v));
}

// Die Lage zeigt nur Vorgaenge mit echtem Inhalt. Liegt zu einem Vorgang nur der
// Quellentitel vor, setzt der Server GENAU diese beiden Texte
// (lib/helmut/lage-kartenbeleg.js). Reine Anzeigeentscheidung, kein neues Datenfeld.
const LAGE_NUR_TITEL_TEXTE = new Set([
  "Artikelauszug fehlt; nur Quellentitel verfügbar.",
  "Keine nutzbaren Quellentexte für eine Zusammenfassung."
]);
function lageNurTitel(v) {
  const text = lageField(v && v.displaySummary) || lageField(v && v.summary && v.summary.wasIstPassiert);
  return LAGE_NUR_TITEL_TEXTE.has(text);
}

// Rueckfallschutz: entfernt den wiederholten Hinweissatz "Artikelauszug fehlt;
// nur Quellentitel verfuegbar." aus einer Karte. Durch lageAusblenden sind
// Titel-Karten in der Lage bereits ausgeblendet, daher heute nicht erreichbar;
// bleibt als Schutz fuer kuenftige Anzeigepfade.
function lageOhneTitelmeldung(v) {
  if (!lageNurTitel(v)) return v;
  const summary = v && typeof v.summary === "object" && v.summary
    ? { ...v.summary, wasIstPassiert: "", warumWichtig: v.summary.warumWichtig || "", werIstBetroffen: v.summary.werIstBetroffen || "" }
    : v.summary;
  return { ...v, displaySummary: "", summary };
}

// Betreiberentscheidung 30.11.2026 (final): Eine Karte ohne Artikeltext kommt NICHT
// in die Lage — unabhaengig von ihrer Herkunft. Die Lage zeigt Substanz, keine
// Ueberschriften; solche Meldungen bleiben im Radar sichtbar und anklickbar.
// Erkannt am Server-Hinweis (lib/helmut/lage-kartenbeleg.js), damit die Regel auch
// dann greift, wenn die Daten keine Quellenart mitliefern.
function lageAusblenden(v) {
  return lageNurTitel(v);
}

// Kurze, deterministische Kopfzeile: zaehlt nur, was ohnehin auf der Seite steht
// (keine KI, kein neues Feld, keine erfundene Dringlichkeit).
function lageKurzfassung(items) {
  const liste = Array.isArray(items) ? items : [];
  if (!liste.length) return { titel: "Heute kein Thema mit belastbarem Inhalt.",
    text: "Die Meldungen des Tages finden Sie im Radar." };
  const absatzBezuege = new Set(lageGepruefteAbsaetze(lageData())
    .filter(p => lageField(p.relevanz?.satz)).map(p => p.vorgangIds[0]));
  const mitMandat = liste.filter(v => lageField(v?.relevanz?.satz)
    || (!v?.quellenhinweis && absatzBezuege.has(lageAnzeigeId(v)))).length;
  const text = mitMandat === 0 ? "Für diese Themen ist hier kein Mandatsbezug ausgewiesen."
    : mitMandat === 1 ? "1 mit Bezug zu Ihrem Profil." : `${mitMandat} mit Bezug zu Ihrem Profil.`;
  return { titel: liste.length === 1 ? "Heute 1 Thema." : `Heute ${liste.length} Themen.`, text };
}

// Fallback-Kategorie für Vorgänge ohne v.displayCategory (ältere Vorgänge):
// Ausschuss/Ministerium falls vorhanden, sonst die erste echte Quelle (z. B.
// "Tagesschau"), sonst ein neutraler Fallback. Reine Anzeigelogik, kein neues
// Datenfeld.
function lageCardCategory(v) {
  if (v.policyField) return v.policyField;
  const firstSource = Array.isArray(v.sources) ? v.sources[0] : null;
  return (firstSource && firstSource.name) || "Vorgang";
}

// Dezenter Status-Chip oben rechts — ausschließlich aus dem bestehenden,
// bereits an den Client durchgereichten Feld v.status abgeleitet (kein neues
// Datenfeld, keine KI, keine erfundene Dringlichkeit).
// Object.create(null): v.status kann kein Fremdwert wie "constructor" den
// Prototype-Lookup umleiten (sonst würde z. B. "constructor" auf die echte
// Object-Konstruktorfunktion statt auf undefined auflösen).
const LAGE_STATUS_LABEL = Object.assign(Object.create(null), {
  neu: "Neu", update: "Aktualisiert", beobachtung: "Beobachten", abgeschlossen: "Abgeschlossen"
});
function lageStatusChip(v) {
  return LAGE_STATUS_LABEL[v.status] || "";
}

// Behandelt eine leere/nur-Leerzeichen-Zeichenkette wie "nicht vorhanden" —
// verhindert, dass ein Whitespace-Wert (z. B. v.displayTitle === "   ") ein
// Feld fälschlich als "gesetzt" gelten lässt.
function lageField(value) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
}

// Häufige deutsche Abkürzungen/Ordinalzahlen, vor denen ein "." KEIN
// Satzende ist (sonst würde z. B. "...in 2. Lesung beraten." schon nach
// "2." abgeschnitten, oder "Art. 5 Abs. 2 GG" mitten im Aktenzeichen).
const LAGE_ABBREV_TAIL = /(?:\b(?:Dr|Prof|Nr|Art|Abs|Std|Mio|Mrd|ca|etc|bzw|ggf|inkl|exkl|Kap|Abschn|Az|Str|Hr|Fr|z\.\s?B|u\.\s?a|d\.\s?h|u\.\s?U|o\.\s?ä)|[A-ZÄÖÜ]|\d{1,2})$/;

// Nimmt nur den ersten echten Satz (kein zweiter Satz, kein Fließtext) und
// kappt zusätzlich auf ein Zeichenbudget, das auf der Karte zuverlässig in
// die erlaubte Zeilenzahl passt. Erkennt gängige Abkürzungen/Ordinalzahlen,
// damit "2. Lesung"/"Art. 5"/"bzw." nicht fälschlich als Satzende gilt.
function lageFirstSentence(text, maxLen) {
  const t = lageField(text);
  if (!t) return "";
  const boundary = /[.!?](?=\s|$)/g;
  let m;
  let cutAt = -1;
  while ((m = boundary.exec(t))) {
    const idx = m.index;
    if (t[idx] === "." && LAGE_ABBREV_TAIL.test(t.slice(Math.max(0, idx - 8), idx))) continue;
    cutAt = idx + 1;
    break;
  }
  // Kein echtes Satzende gefunden -> auf ein festes Zeichenbudget begrenzen
  // (NICHT den ganzen Rohtext durchreichen, sonst könnte eine nachgelagerte
  // Kürzung mehr als einen Satz zusammenfassen).
  const first = (cutAt >= 0 ? t.slice(0, cutAt) : t.slice(0, 220)).trim();
  // Bewusst NICHT compactText() nutzen: das splittet intern über
  // twoSentenceSummary() erneut naiv auf jedem Satzzeichen (ohne
  // Abkürzungs-Erkennung) und würde den oben sauber bestimmten Satz wieder
  // an "Art."/"Abs."/"2." zerreißen. Nur das reine Zeichenbudget aus
  // compactText nachbilden, ohne die erneute Satzsplittung.
  if (first.length <= maxLen) return first;
  const sliced = first.slice(0, maxLen - 1).replace(/\s+\S*$/, "");
  return `${sliced || first.slice(0, maxLen - 1)}...`;
}

// Entfernt bekannte unpersönliche/analytische Floskeln ("Die Aussage
// signalisiert...", "Parteien und Akteure sollten..."), damit Warum-wichtig
// und Empfehlung direkt statt wie eine Analyseformel klingen. Rein
// listenbasiert (kein Sprachmodell) — greift nur bei bekannten Mustern am
// Satzanfang, erfindet nie neuen Inhalt. Bleibt nur das Satzzeichen übrig
// (Floskel ohne jeden eigenen Inhalt), wird der Originaltext gezeigt statt
// eine leere/fast leere Zeile.
const LAGE_STIFF_OPENERS = [
  /^die aussage signalisiert(?:\s+eine)?\s*/i,
  /^dies deutet auf\s*/i,
  /^es zeigt sich,?\s*dass\s*/i,
  /^die politische bewertung zeigt,?\s*dass\s*/i,
  /^parteien und akteure sollten\s*/i,
  /^politische akteure sollten\s*/i,
  /^akteure sollten\s*/i,
  /^es wird empfohlen,?\s*dass\s*/i,
  /^es empfiehlt sich,?\s*/i
];
function lageHumanize(text) {
  const original = String(text || "").trim();
  let t = original;
  for (const re of LAGE_STIFF_OPENERS) t = t.replace(re, "");
  t = t.trim();
  if (!t || !/[a-zA-ZÀ-ÖØ-öø-ÿ0-9]/.test(t)) return original;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function lageUpperFirst(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

// Baumelnde Funktionswörter am Ende (nur entfernt, wenn der Titel wirklich
// gekürzt/angeschnitten wurde), damit ein Titel nicht auf "... die"/"... zur"/
// "... und" endet. BEWUSST OHNE trennbare Verbpartikeln/mehrdeutige Präpositionen
// (an/auf/zu/über/nach/vor/bei/aus/in/im/um ...) — sonst würde ein sauberer
// Klausel-Schluss wie "kündigt an" fälschlich zu "kündigt" verstümmelt.
const LAGE_TRAILING_FUNCTION_WORDS = /\s+(?:der|die|das|den|dem|des|dessen|deren|ein|eine|einen|einer|einem|eines|und|oder|aber|sowie|bzw|zur|zum|für|mit|von|vom|the|of)$/i;

// Erste natürliche Schnittgrenze (Satzzeichen/Doppelpunkt/Gedankenstrich/Komma)
// innerhalb [minIdx, maxIdx]. "." in gängigen Abkürzungen/Zahlen gilt NICHT als
// Grenze (nutzt dieselbe LAGE_ABBREV_TAIL-Erkennung wie lageFirstSentence).
function lageFirstBoundaryWithin(t, minIdx, maxIdx) {
  const re = /[.!?:;–—,]/g;
  let m;
  while ((m = re.exec(t))) {
    if (m.index > maxIdx) break;
    if (m.index < minIdx) continue;
    if (t[m.index] === "." && LAGE_ABBREV_TAIL.test(t.slice(Math.max(0, m.index - 8), m.index))) continue;
    return m.index;
  }
  return -1;
}

// Offizielle Kürzel langer Bundesbehörden — FAKTEN (amtliche Abkürzungen), KEINE
// Erfindung. Zweck: eine abgeleitete Überschrift soll nicht mit einem überlangen
// Institutionsnamen BEGINNEN. Längere/spezifischere Namen zuerst (Prefix-Match).
const LAGE_INSTITUTION_ABBR = [
  ["bundesministerium für umwelt, naturschutz, nukleare sicherheit und verbraucherschutz", "BMUV"],
  ["bundesministerium für familie, senioren, frauen und jugend", "BMFSFJ"],
  ["bundesministerium für wirtschaftliche zusammenarbeit und entwicklung", "BMZ"],
  ["bundesministerium für wohnen, stadtentwicklung und bauwesen", "BMWSB"],
  ["bundesministerium für wirtschaft und klimaschutz", "BMWK"],
  ["bundesministerium für ernährung und landwirtschaft", "BMEL"],
  ["bundesministerium für bildung und forschung", "BMBF"],
  ["bundesministerium für digitales und verkehr", "BMDV"],
  ["bundesministerium für arbeit und soziales", "BMAS"],
  ["bundesministerium des innern und für heimat", "BMI"],
  ["bundesministerium der verteidigung", "BMVg"],
  ["bundesministerium für gesundheit", "BMG"],
  ["bundesministerium der finanzen", "BMF"],
  ["bundesministerium der justiz", "BMJ"],
  ["bundesministerium des innern", "BMI"]
];
// Stichwörter, an denen "Langname (KÜRZEL)" als INSTITUTION erkannt wird — so wird
// "… (BMAS)" gekürzt, aber "Heil (SPD)" (Person/Partei) NIE verzerrt.
const LAGE_INSTITUTION_HINT = /ministerium|bundesamt|bundesanstalt|bundesagentur|beh[öo]rde|kommission|agentur|\bamt\b|anstalt|ausschuss|gewerkschaft|\bverband\b|\binstitut\b/i;

// Kürzt führende/überlange Institutionsnamen auf ihr amtliches Kürzel. Rein
// textuell/deterministisch, ERFINDET NICHTS (nur bekannte Abkürzungen bzw. das im
// Text selbst genannte Kürzel in Klammern). Person(Partei) bleibt unangetastet.
function lageShortenInstitutions(raw) {
  let s = String(raw || "");
  // (1) "… Langname (KÜRZEL) …" -> "… KÜRZEL …", NUR wenn der Langname eine
  //     Institution ist (Hint). So bleibt "Heil (SPD)" erhalten, "… (BMAS)" wird gekürzt.
  s = s.replace(/([A-Za-zÄÖÜäöüß][^()]{5,70}?)\s*\(([A-ZÄÖÜ][A-ZÄÖÜ0-9.]{1,8})\)/g,
    (m, name, abbr) => LAGE_INSTITUTION_HINT.test(name) ? abbr : m);
  // (2) Bekannter langer Behördenname AM ANFANG (optional mit Artikel) -> Kürzel.
  const lc = s.toLowerCase();
  for (const [long, abbr] of LAGE_INSTITUTION_ABBR) {
    for (const pre of ["das ", "der ", "die ", ""]) {
      if (lc.startsWith(pre + long)) return (abbr + s.slice((pre + long).length)).replace(/\s{2,}/g, " ").trim();
    }
  }
  return s.replace(/\s{2,}/g, " ").trim();
}

// Leitet NUR für Alt-Vorgänge OHNE kuratierten displayTitle eine kurze, saubere
// Anzeigeüberschrift aus dem rohen Quellentitel ab. Rein deterministisch, KEINE
// KI, ERFINDET NICHTS: Institutionsnamen auf amtliche Kürzel + Normalisieren +
// sauberes Kürzen an Satz-/Klausel-/Wortgrenzen. So wirkt der Titel nicht mehr roh,
// zu lang, mit langer Institution beginnend oder mitten im Satz abgeschnitten.
// Kuratierte displayTitle werden NIE hier durchgereicht (Aufrufer bevorzugt sie).
const LAGE_TITLE_MAX = 72;
function lageDisplayHeadline(raw) {
  let t = lageField(raw);
  if (!t) return "";
  const hadEllipsis = /(?:\.{3,}|…)\s*$/.test(t);  // Quelle selbst schon angeschnitten?
  t = t.replace(/\s*(?:\.{3,}|…)\s*$/, "").trim(); // evtl. vorhandene Roh-Ellipse entfernen
  t = lageShortenInstitutions(t);                  // lange Behördennamen -> amtl. Kürzel
  let head;
  if (t.length <= LAGE_TITLE_MAX) {
    head = t;                                       // schon kurz -> im Kern unverändert
  } else {
    // 1) An der ersten natürlichen Klausel-/Satzgrenze kürzen -> sauberer Schnitt.
    const boundary = lageFirstBoundaryWithin(t, 24, LAGE_TITLE_MAX + 14);
    const clause = boundary > 0 ? t.slice(0, boundary).replace(/[\s,;:–—-]+$/, "").trim() : "";
    // 2) Sonst an der letzten Wortgrenze vor dem Budget kappen (nie im Wort).
    head = clause.length >= 20 ? clause : t.slice(0, LAGE_TITLE_MAX).replace(/\s+\S*$/, "").trim();
  }
  // Abschluss: Satzzeichen weg; NUR wenn wirklich gekürzt/angeschnitten zusätzlich
  // ein baumelndes Funktionswort entfernen -> nie ein "billiger" Abriss, aber ein
  // sauberer Klausel-Schluss ("kündigt an") bleibt erhalten. KEIN "…".
  head = head.replace(/[\s,;:–—-]+$/, "");
  if (hadEllipsis || t.length > LAGE_TITLE_MAX) {
    head = head.replace(LAGE_TRAILING_FUNCTION_WORDS, "").replace(/[\s,;:–—-]+$/, "");
  }
  head = head.trim();
  return lageUpperFirst(head || t.slice(0, LAGE_TITLE_MAX).replace(/\s+\S*$/, "").trim());
}

// Kurze Viewports (z. B. iPhone SE): .lage2-card-row p klemmt dort per CSS
// auf 2 statt 3 Zeilen (@media max-height:700px in styles.css), damit die
// Karte nie unter die Bottom Navigation reicht. Die Zeichenbudgets müssen
// diese Zeilengrenze kennen — sonst kürzt JS auf "3 Zeilen Länge" und CSS
// klemmt zusätzlich auf 2, was wie eine doppelte Kürzung wirken kann.
// Dieselbe Schwelle wie die CSS-Media-Query, bewusst dieselbe Zahl.
function lageIsShortViewport() {
  try { return Boolean(window.matchMedia && window.matchMedia("(max-height: 700px)").matches); }
  catch (_) { return false; }
}

function lageSourceRow(source) {
  const href = source.url || (source.host ? `https://${source.host}` : "");
  const date = bundespulsPublicationUnknown(source, href) ? "" : source.dateLabel || source.publishedAt;
  const meta = [source.type, date, source.host].filter(Boolean).join(" · ");
  const inner = `
    <span class="lage2-src-main">
      <span class="lage2-src-name">${escapeHtml(source.name || "Quelle")}</span>
      <span class="lage2-src-meta">${escapeHtml(meta)}</span>
    </span>
    <span class="lage2-src-open">${escapeHtml(source.documentType === "PDF" ? "PDF öffnen ↗" : "Öffnen ↗")}</span>`;
  const row = href
    ? `<a class="lage2-src-row" href="${escapeAttribute(href)}" target="_blank" rel="noopener">${inner}</a>`
    : `<div class="lage2-src-row">${inner}</div>`;
  return withSourceNotice(row, source, href);
}

function lageDocRow(doc) {
  const meta = [doc.kind, doc.sizeLabel].filter(Boolean).join(" · ");
  const href = doc.url && doc.url !== "#" ? doc.url : "";
  const inner = `
    <span class="lage2-doc-ico" aria-hidden="true">PDF</span>
    <span class="lage2-doc-main">
      <span class="lage2-doc-name">${escapeHtml(doc.name || "Dokument")}</span>
      <span class="lage2-doc-meta">${escapeHtml(meta)}</span>
    </span>`;
  return href
    ? `<a class="lage2-doc" href="${escapeAttribute(href)}" target="_blank" rel="noopener">${inner}</a>`
    : `<div class="lage2-doc">${inner}</div>`;
}

// Eine große Karussell-Karte: Kategorie+Status -> Kurztitel -> Kurzfassung ->
// Warum wichtig -> Empfehlung. Antippbar: öffnet die Vorgang-Detailansicht als
// Bottom Sheet (Quellen, Betroffene, Chronologie) — siehe openVorgangSheet.
//
// Bevorzugt die vom V3-Verstehensschritt EINMALIG erzeugten, dauerhaft
// gespeicherten Felder (v.displayTitle/displaySummary/whyRelevant/
// recommendation/displayCategory) — hier passiert keine KI-Umformulierung,
// nur Anzeige bereits gespeicherter Werte (kein KI-Aufruf beim Rendern).
function renderVorgangCard(v) {
  // v.displayTitle ist der EINZIGE echte Anzeige-Titel: einmal in der
  // Understanding-Engine erzeugt, qualitätsgeprüft, dauerhaft gespeichert. Die
  // UI erzeugt/kürzt/repariert hier NICHTS (kein slice/substring/Ellipse).
  const displayTitle = lageField(v.displayTitle);
  const category = lageField(v.displayCategory) || lageCardCategory(v);
  const statusChip = lageStatusChip(v);
  // LEGACY-FALLBACK (nur für Alt-Vorgänge ohne display_title): aus dem rohen
  // Quellentitel eine kurze, saubere Anzeigeüberschrift ableiten (deterministisch,
  // ohne KI, ohne erfundene Fakten) — statt den rohen, überlangen Satz roh zu
  // zeigen oder ihn per CSS mitten im Satz "billig" abzuschneiden. Kuratierte
  // displayTitle werden weiterhin unverändert bevorzugt. Dieser Zweig soll nach
  // einem Backfill der neuen Felder vollständig verschwinden.
  const title = displayTitle || lageDisplayHeadline(v.title);
  const summary = v.summary || {};
  // Zeichenbudgets sind per Messung so gewählt, dass sie in die jeweils
  // erlaubte Zeilenzahl von .lage2-card-row p passen (3 Zeilen normal, 2 auf
  // kurzen Viewports) — sonst kann CSS-Line-Clamp den Text zusätzlich kappen
  // ("doppelte Kürzung"). Gilt für BEIDE Pfade: die gespeicherten Felder sind
  // zwar redaktionell kurz angelegt (~1 Satz), aber nicht hart auf das
  // Karten-Zeichenbudget begrenzt — lageFirstSentence bleibt daher auch für
  // v.displaySummary/whyRelevant/recommendation die letzte Absicherung gegen
  // eine von CSS unsauber (mitten in der Zeile) abgeschnittene Zeile.
  const shortVp = lageIsShortViewport();
  const kurzfassung = lageFirstSentence(lageField(v.displaySummary) || summary.wasIstPassiert || "", shortVp ? 58 : 95);
  const warum = lageFirstSentence(lageHumanize(lageField(v.whyRelevant) || summary.warumWichtig || ""), shortVp ? 58 : 85);
  // Antippbar: öffnet die Detailansicht als Bottom Sheet (kein Seitenwechsel).
  // role/tabindex/aria machen die Karte für Tastatur & Screenreader bedienbar;
  // der eigentliche Tap-vs-Swipe-Handler sitzt in bindLageCarousel.
  const openId = escapeAttribute(lageAnzeigeId(v));
  return `
    <article class="lage2-card" data-lage-open="${openId}" role="button" tabindex="0" aria-haspopup="dialog" aria-label="${escapeAttribute("Details öffnen: " + (title || "Vorgang"))}">
      <div class="lage2-card-head">
        <span class="lage2-vtag">${escapeHtml(category)}</span>
        ${statusChip ? `<span class="lage2-status-chip">${escapeHtml(statusChip)}</span>` : ""}
      </div>
      <h2 class="lage2-card-title${displayTitle ? "" : " lage2-card-title-fallback"}">${escapeHtml(title)}</h2>
      <div class="lage2-card-body">
        ${kurzfassung ? `
        <div class="lage2-card-row">
          <span class="lage2-card-row-head">Kurzfassung</span>
          <p>${escapeHtml(kurzfassung)}</p>
        </div>` : ""}
        ${warum ? `
        <div class="lage2-card-row">
          <span class="lage2-card-row-head">Warum wichtig?</span>
          <p>${escapeHtml(warum)}</p>
        </div>` : ""}
      </div>
    </article>`;
}

// Frische der Lage aus den ECHTEN Quellendaten der sichtbaren Karten (kein neues
// Serverfeld, keine Behauptung): Zeitpunkt der neuesten Quelle, heute mit Uhrzeit.
function lageFreshnessLabel(vorgaenge) {
  let newest = 0;
  let tagesdatum = false;
  for (const v of vorgaenge || []) {
    for (const s of (v && Array.isArray(v.sources) ? v.sources : [])) {
      const t = Date.parse(s && s.publishedAt ? s.publishedAt : "");
      if (Number.isFinite(t) && t > newest) {
        newest = t;
        tagesdatum = /^\d{4}-\d{2}-\d{2}$/.test(s.publishedAt);
      }
    }
  }
  if (!newest) return "";
  const d = new Date(newest);
  // Zeitzone auf Europe/Berlin pinnen (Review-Fix): konsistent mit lageDateLabel/
  // radarTime; sonst weichen "heute"-Einstufung und Uhrzeit für Nutzer außerhalb
  // DE vom Rest der App ab. Tagesvergleich über den Berlin-Kalendertag.
  const berlinDay = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  if (berlinDay(d) === berlinDay(new Date())) {
    if (tagesdatum) return "Neueste Quelle von heute.";
    const uhr = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(d);
    return `Neueste Quelle heute, ${uhr} Uhr.`;
  }
  const datum = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long" }).format(d);
  return `Neueste Quelle vom ${datum}.`;
}

// EHRLICHE LAGE-FRISCHE (Pilot-Readiness Block 5): "Zuletzt aktualisiert: heute, HH:MM"
// aus dem ECHTEN Analyse-Zeitstempel (jüngstes verstandenes knowledge_object; Server:
// getLatestCompleteKnowledgeObjectAt -> lageBriefing.latestUpdatedAt). Das ist die
// PRIMÄRE Frische-Wahrheit der Lage und deckungsgleich mit dem Kopf-"Aktuell".
// Bewusst NICHT aus generatedAt (build-zeit-blind, immer "jetzt") und NICHT aus dem
// Artikel-Publikationsdatum (lageFreshnessLabel): ein wochenaltes Publikationsdatum
// würde die frisch geprüfte Lage fälschlich alt aussehen lassen und dem Kopf
// widersprechen. Der Berliner Kalendertag wird zur Render-Zeit ausgewertet (wie
// lageFreshnessLabel) — der Tageswechsel-Rerender (updateBerlinClock) hält "heute" ehrlich.
function lageCheckedLabel(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const berlinDay = (x) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  const uhr = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(d);
  const dayKey = berlinDay(d);
  if (dayKey === berlinDay(new Date())) return `Neueste Auswertung: heute, ${uhr} Uhr.`;
  if (dayKey === berlinDay(new Date(Date.now() - 24 * 3600 * 1000))) return `Neueste Auswertung: gestern, ${uhr} Uhr.`;
  const datum = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long" }).format(d);
  return `Neueste Auswertung: ${datum}, ${uhr} Uhr.`;
}

// STOERUNGSWAHRHEIT (Audit-Fix 2026-07): Lage-Ausfallgründe (Server: available:false
// + reason) auf ehrliche Zustände mappen — Datenausfall/Budget nie als ruhiger Tag.
function lageEinordnungFehlt() {
  const paket = briefing?.paketStatus;
  return paket?.zustand === "teilweise" && paket.fehler?.includes("lage-text-fehlt");
}

function lageDisruption(data) {
  if (data?.pendingNarrative && lageEinordnungFehlt()) return {
    kind: "datenluecke",
    title: "Lageeinordnung fehlt",
    sub: "Die geprüfte Lageeinordnung ist noch nicht verfügbar."
  };
  if (!data || data.available !== false) return null;
  const reason = String(data.reason || "");
  if (reason === "store-error" || reason === "v3-disabled" || reason === "error") {
    return {
      kind: "stoerung",
      title: "Daten derzeit nicht verfügbar",
      sub: "Gerade gibt es eine technische Störung, das ist kein ruhiger Tag. Bitte in einigen Minuten erneut öffnen."
    };
  }
  if (reason === "budget") {
    return {
      kind: "budget",
      title: "KI-Tageskontingent erreicht",
      sub: "Neue Auswertungen pausieren bis morgen früh. Bereits ausgewertete Vorgänge bleiben gültig."
    };
  }
  if (reason === "no-current-sources") {
    return {
      kind: "datenluecke",
      title: "Keine ausreichend aktuellen Quellen für das Briefing",
      sub: "Ältere Vorgänge bleiben als Hintergrund verfügbar. Für einen neuen Briefingtext fehlen aktuelle, datierte Quellen."
    };
  }
  if (reason === "parlamentarischer-kontext") {
    return {
      kind: "datenluecke",
      title: "Parlamentarische Entwicklungen sind belegt",
      sub: "Die Quellen tragen die gezeigten Karten. Für den heutigen persönlichen Lagetext fehlen hinreichende aktuelle Belege."
    };
  }
  if (reason === "no-vorgaenge") {
    return {
      kind: "datenluecke",
      title: "Keine ausgewerteten Vorgänge verfügbar",
      sub: "Die Datenbasis liefert gerade keine analysierten Vorgänge — vermutlich eine Datenlücke, kein ruhiger Nachrichtentag."
    };
  }
  return null;
}

// Leerer Zustand: keine Fake-/Seed-/Platzhalter-Karten, nur ein ruhiger Hinweis.
function renderLageEmpty(greeting, dateLabel, emptyState, data) {
  // Sprint 5 (additiv): liegt ein unterscheidbarer Leerzustand vor (gap/stale/quiet),
  // wird dessen ehrliche Ueberschrift/Erklaerung gezeigt — Datenluecke nie als ruhiger
  // Tag. Ohne emptyState (Scoring-Flag aus) greift die Stoerungswahrheit über
  // data.reason; erst danach der neutrale Alt-Leertext.
  const es = emptyState && emptyState.kind ? emptyState : null;
  const disruption = es ? null : data?.reason === "tagespaket-fehlt"
    ? { kind: "datenluecke", title: "Ihre Lage für heute wird noch erstellt.", sub: "Sobald sie vorliegt, erscheint sie hier." }
    : lageDisruption(data);
  const title = es && es.headline ? es.headline
    : disruption ? disruption.title
    : "Heute liegen noch keine quellengestützten Vorgänge vor.";
  const sub = es && es.detail ? es.detail
    : disruption ? disruption.sub
    : "Sobald neue geprüfte Quellen verfügbar sind, erscheint hier Ihre Lage.";
  const emptyKind = es ? es.kind : (disruption ? disruption.kind : "");
  return `
    <section class="lage2 lage2-empty-wrap"${emptyKind ? ` data-empty-kind="${escapeAttribute(emptyKind)}"` : ""}>
      <header class="lage2-head">
        <span class="lage2-date">${escapeHtml(dateLabel)}</span>
        <h1 class="lage2-greeting">${escapeHtml(greeting)}</h1>
      </header>
      <div class="lage2-empty">
        <p class="lage2-empty-title">${escapeHtml(uiSieText(title))}</p>
        <p class="lage2-empty-sub">${escapeHtml(uiSieText(sub))}</p>
      </div>
    </section>`;
}

// Ein gemeinsamer Leser fuer beide Vorschauen. Alle Texte werden escaped;
// keine zweite Formulierung. Der separate Textexport behaelt die Kennzeichnung.
function renderProsaEinordnung(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.bloecke) || !data.bloecke.length)
    return `<p class="empty-state">Die Vorschau ist nicht verfügbar.</p>`;
  const blocks = data.bloecke.map(b => {
    let url = "";
    try { const u = new URL(b.quelle.url); if (u.protocol === "https:" && !u.username && !u.password) url = u.href; } catch (_) {}
    return `<article class="prosa-block">
      <section aria-label="Belegte Quellenangaben"><h2>Belegte Quellenangaben</h2>
        ${b.tatsachen.saetze.map(s => `<p>${escapeHtml(s.text)}</p>`).join("")}
        ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Quelle öffnen</a>` : ""}
      </section>
      <section class="prosa-einordnung" aria-label="KI Einordnung">
        <h2>KI Einordnung</h2><p class="prosa-hinweis">Zusätzlich geprüft, kann Fehler enthalten.</p>
        ${b.einordnung.felder.map(f => `<h3>${escapeHtml(f.label)}</h3><p>${escapeHtml(f.text)}</p>`).join("")}
      </section>
    </article>`;
  }).join("");
  return `<section class="prosa-vorschau"><h1>${data.bereich === "lage" ? "Lage" : "Briefing"}</h1>
    <p class="prosa-hinweis">Entwurf zur Prüfung. Die fachliche Abnahme steht aus.</p>${blocks}</section>`;
}

// Kompakte Liste: dieselbe neueste Quelle wie im Detail, nie Abrufzeit als Publikation.
function lageListSourceHtml(v) {
  const source = vsheetSourcesSorted(v.sources)[0];
  if (!source) return "";
  const name = lageField(source.name) || lageField(source.sourceName) || lageField(source.host) || "Quelle";
  let date = "";
  if (!bundespulsPublicationUnknown(source, source.url)) {
    const published = source.publishedAt || source.published_at;
    if (published && Number.isFinite(Date.parse(published))) {
      date = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(published));
    } else {
      date = lageField(source.dateLabel);
    }
  }
  return `<span class="ui-row-source"><span class="ui-row-source-name" title="${escapeAttribute(name)}">${escapeHtml(uiQuellenKurzname(name))}</span><span>${escapeHtml(date || "Datum unbekannt")}</span>${lageStatusChip(v) ? `<span>Vorgangsstatus: ${escapeHtml(lageStatusChip(v))}</span>` : ""}</span>`;
}

function lageGepruefteAbsaetze(data) {
  if (data?.available !== true || data.fromCache !== true || data.pendingNarrative || data.demo || !data.qualitaet?.version) return [];
  if (!profile?.id || profile.id !== activePoliticianId) return [];
  const state = briefing?.currentHelmutState;
  if ((state?.tenantId && state.tenantId !== profile?.id)
    || (state?.profileId && state.profileId !== profile?.id)) return [];
  return (Array.isArray(data.paragraphs) ? data.paragraphs : []).filter(p =>
    typeof p?.text === "string" && p.text.trim() && Array.isArray(p.vorgangIds) && p.vorgangIds.length === 1
    && Array.isArray(p.sources) && p.sources.length > 0
    && p.sources.every(q => typeof q?.quelleId === "string" && q.quelleId
      && isDirectArticleHref(q.url, q)));
}

function renderLageEinordnung(data, compact = false) {
  const paragraphs = lageGepruefteAbsaetze(data);
  if (!paragraphs.length) return "";
  const content = `
    <p class="ui-evidence-note">Gespeicherte KI-Einordnung · kein Originalauszug. Die Originalquellen sind je Absatz verlinkt.</p>
    ${paragraphs.map(p => `<article class="ui-lage-einordnung-absatz"><p data-ui-lage-absatz>${escapeHtml(p.text)}</p>${lageAbsatzMandatsbezugHtml(p)}
      <div class="vsheet-sources">${p.sources.map(vsheetSourceRow).join("")}</div></article>`).join("")}`;
  return `<section class="ui-lage-einordnung" data-ui-lage-einordnung aria-label="Geprüfte Lageeinordnung">
    ${compact ? renderCustomerDisclosure("Geprüfte Lageeinordnung", content) : `<h2>Geprüfte Lageeinordnung</h2>${content}`}
  </section>`;
}

function lageAbsatzMandatsbezugHtml(absatz) {
  const satz = lageField(absatz?.relevanz?.satz);
  return satz ? `<p class="ui-row-relevance" data-ui-lage-mandatsbezug><strong>Für Ihr Mandat:</strong> ${escapeHtml(uiRelevanzText(satz))}</p>` : "";
}

function renderLageView() {
  return renderLageViewInhalt() + renderParlamentsKontext(lageData()?.parlamentsKontext);
}
function renderLageViewInhalt() {
  const data = lageData();
  if (data?.prosaVorschau === true) return renderProsaEinordnung(data.prosaEinordnung);
  const compact = compactCustomerLayout();
  const items = lageVisibleVorgaenge(data).map(lageOhneTitelmeldung);
  const kurz = lageKurzfassung(items);
  // Die Kurzfassung ersetzt die fruehere Standard-Unterzeile: gleiche Hoehe im
  // Seitenkopf, aber eine Aussage statt einer Floskel.
  // Design 17.12.2026: Mit Vorgaengen steht nur die Zahl im Kopf; der Hinweis zum Mandatsbezug liegt unter „Details“.
  // Auf allen Breiten: die Mandatszeile liegt mit dem Hinweis unter „Details“ statt als eigene Zeile im Kopf.
  const mandatUnterDetails = items.length > 0;
  // Stand-Zeile unter dem Titel wie in Briefing und Radar: links die Frische, rechts „Details“.
  const checked = lageCheckedLabel(data && data.latestUpdatedAt);
  const freshness = lageFreshnessLabel(items);
  const stand = freshness || checked;
  // Eine Zeitangabe wie im Briefing: offen steht das Alter der neuesten Quelle, weil es die Lage begrenzt.
  // Die Auswertungszeit steht getrennt unter „Details“; nur ohne Quellendatum tritt sie an diese Stelle.
  const standzeile = items.length && stand ? `<p class="ui-lage-stand"><span data-lage-stand>${escapeHtml(stand)}</span></p>` : "";
  const lageDetailInhalt = `${items.length && checked && freshness ? `<p data-lage-auswertung>${escapeHtml(checked)}</p>` : ""}${items.length && kurz.text ? `<p>${escapeHtml(kurz.text)}</p>` : ""}${mandatUnterDetails ? renderUiMandateContext() : ""}`;
  // „Aktuell“ steht nur da, wenn die Lage weder leer noch gestört noch ein Teil- oder Vortagsstand ist.
  const statusLabel = displayStatusLabel(), statusTon = uiStatusTon(statusLabel);
  const eingeschraenkt = !items.length || Boolean(data && (lageDisruption(data) || data.vomVortag || data.teilstand || data.qualitaet?.datumZurueckgehalten || data.qualitaet?.absatzZurueckgehalten));
  const status = previewMode || statusTon === "error" || (statusTon === "fresh" && eingeschraenkt) ? ""
    : `<span class="ui-lage-status ui-lage-status--${statusTon}">${escapeHtml(statusLabel.replace(/^Briefing noch /, "Noch "))}</span>`;
  // Leere Lage: dieselbe Statuszeile wie im Briefing, damit der Grund sofort erkennbar ist.
  const leerStatus = items.length || status || previewMode ? "" : data?.reason === "tagespaket-fehlt" ? "Noch nicht erstellt"
    : lageDisruption(data)?.kind === "stoerung" ? "Stand nicht verfügbar" : "";
  const leerZeile = leerStatus ? `<span class="ui-lage-status ui-lage-status--stale">${leerStatus}</span>` : "";
  const folio = leerZeile || status || standzeile ? `<div class="ui-lage-folio">${leerZeile || status}${standzeile}</div>` : "";
  const lageDetails = lageDetailInhalt ? `<details class="ui-lage-details"><summary>Details</summary>${lageDetailInhalt}</details>` : "";
  const header = `<div class="ui-lage-page-heading">${renderUiPageHeader("Politische Lage", items.length ? kurz.titel : `${kurz.titel} ${kurz.text}`, "", true)}${folio}</div>`;
  // 08.12.2026: Der Sammelblock „Geprüfte Lageeinordnung“ entfällt in der Ansicht. Jeder geprüfte Absatz gehört zu genau
  // einem Vorgang und steht dort unter „Zugeordnete Lageeinordnung lesen“; das Briefing zeigt den Tagesüberblick.
  // renderLageEinordnung bleibt als geprüfte Hilfsfunktion bestehen (Tests), wird aber nicht mehr eingebunden.
  const einordnung = "";
  if (!items.length) {
    const empty = renderLageEmpty("Politische Lage", lageDateLabel(), data && data.emptyState, data);
    return header + (compact ? empty + einordnung : einordnung + empty);
  }
  const selected = items.find(v => lageAnzeigeId(v) === uiLageSelectedId) || items[0];
  const selectedId = lageAnzeigeId(selected);
  const shownItems = uiLageExpanded ? items : items.slice(0, 5);
  const historyEntry = lageHistoryEntry();
  const backLabel = historyEntry?.kind === "detail" && historyEntry.origin !== "briefing" ? "Zurück" : "Zurück zur Lage";
  const disruption = lageDisruption(data);
  // Tageswechsel (Auslieferung 08.12.2026): bis das neue Tagespaket steht, bleibt die geprüfte Lage des
  // Vortags sichtbar, aber ausdrücklich als solche gekennzeichnet; ohne belegten Tag kein Hinweis-Datum.
  const vortagTag = typeof data.vomVortag?.tag === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.vomVortag.tag) ? data.vomVortag.tag : "";
  const vortagHinweis = data.vomVortag ? `<p class="ui-lage-vortag" data-ui-lage-vortag>${vortagTag
    ? `Stand: ${escapeHtml(new Intl.DateTimeFormat("de-DE", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${vortagTag}T12:00:00Z`)))}.`
    : "Stand: Vortag."} Die Lage für heute folgt, sobald das neue Briefing erstellt ist.</p>` : "";
  return `${header}${vortagHinweis}
    ${data.demo ? '<p class="ui-preview-label">Beispiel-Lage · Demodaten</p>' : ""}
    ${data.teilstand?.version === 1 ? '<div data-ui-lage-teilstand>' + renderUiEmpty("Die Lage ist nicht vollständig.", /vollständig belegt/.test(data.teilstand.hinweis || "") ? "Ein Absatz fehlt, weil er nicht vollständig belegt ist." : "Ein Absatz fehlt, weil sein Bezug zu Ihrem Profil nicht belegt ist.") + '</div>' : ""}
    ${data.qualitaet?.datumZurueckgehalten === 1 && data.paragraphs?.length >= 2 && !data.pendingNarrative ? '<div data-ui-lage-teilstand>' + renderUiEmpty("Die Lage ist nicht vollständig.", "Ein Absatz fehlt, weil ein Datum darin nicht belegt ist.") + '</div>' : ""}
    ${data.qualitaet?.absatzZurueckgehalten === 1 && data.paragraphs?.length >= 2 && !data.pendingNarrative ? '<div data-ui-lage-teilstand>' + renderUiEmpty("Die Lage ist nicht vollständig.", "Ein Absatz fehlt, weil er nicht vollständig belegt ist.") + '</div>' : ""}
    ${disruption ? `<div data-ui-lage-partial>${renderUiEmpty("Lage nur teilweise verfügbar", `${disruption.sub} Vorhandene Vorgangskarten bleiben sichtbar.`)}</div>` : ""}
    ${compact ? "" : einordnung}
    <div class="ui-master-detail ui-lage-workspace ${uiLageDetailOpen ? "is-detail" : ""}">
      <section class="ui-master" aria-label="Politische Vorgänge">
        <div class="ui-section-heading"><span>Politische Vorgänge</span>${stand ? "" : `<span>${items.length} Vorgänge</span>`}</div>
        <div class="ui-vorgang-list">
          ${shownItems.map((v, index) => {
            const id = lageAnzeigeId(v);
            const title = lageField(v.displayTitle) || lageField(v.title) || "Vorgang";
            const summaryRoh = lageField(v.displaySummary) || lageField(v.summary?.wasIstPassiert);
            // Titel stehen aus; nur überlange amtliche Titel enden an einer Wortgrenze (voll im Detail).
            const titelListe = uiKurzAnWortgrenze(title, 140);
            // Zusammenfassung nur, wenn sie mehr sagt als der Titel (nicht dessen Wiederholung oder Anfang).
            const normal = t => String(t || "").toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
            const summary = summaryRoh && !normal(title).includes(normal(summaryRoh)) && !normal(summaryRoh).startsWith(normal(title).slice(0, 40)) ? summaryRoh : "";
            const kategorie = lageField(v.displayCategory) || lageCardCategory(v);
            // Die Liste bleibt ruhig: nur der einschränkende „Quellenhinweis“ steht über dem Titel, das Fachgebiet im Detail.
            const kategorieAnzeige = /^quellenhinweis/i.test(kategorie) ? kategorie : "";
            return `<button class="ui-vorgang-row ${id === selectedId ? "is-selected" : ""}" type="button" data-ui-lage-select="${escapeAttribute(id)}" aria-pressed="${id === selectedId}">
              <span class="ui-row-number" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
              <span class="ui-row-content">${kategorieAnzeige ? `<span class="ui-eyebrow">${escapeHtml(kategorieAnzeige)}</span>` : ""}<span class="ui-row-title"${titelListe !== title ? ` title="${escapeAttribute(title)}"` : ""}>${escapeHtml(titelListe)}</span>${summary ? `<span class="ui-row-summary">${escapeHtml(uiKurzAnWortgrenze(uiSieText(summary), 110))}</span>` : ""}${lageField(v.relevanz?.satz) ? `<span class="ui-row-relevance">${escapeHtml(uiRelevanzText(lageField(v.relevanz.satz)))}</span>` : ""}${lageListSourceHtml(v)}</span>
              <span class="ui-row-chevron" aria-hidden="true">›</span>
            </button>`;
          }).join("")}
        </div>
        ${items.length > 5 ? `<button class="secondary-button" type="button" data-ui-lage-expand aria-expanded="${uiLageExpanded}">${uiLageExpanded ? "Weniger anzeigen" : `Alle Vorgänge anzeigen (${items.length})`}${uiIcon("chevron")}</button>` : ""}
        ${lageDetails}
      </section>
      <article class="ui-detail ui-lage-detail" tabindex="0" aria-labelledby="ui-lage-detail-title">
        <button class="ui-mobile-back" type="button" data-ui-lage-back>${uiIcon("back")} ${backLabel}</button>
        ${vsheetContentHtml(selected, lageOfficeDecision(selected) ? `<button class="secondary-button" type="button" data-lage-office="${escapeAttribute(selectedId)}">Im Büro öffnen ${uiIcon("arrow")}</button>` : "").replace('id="vsheet-title"', 'id="ui-lage-detail-title"')}
      </article>
    </div>
    ${compact ? einordnung : ""}`;
}

// Merkt sich die Scroll-Position übers volle Re-Rendern hinweg (z. B. Menü/Update-
// Panel öffnen&schließen ersetzt app.innerHTML komplett) — sonst spränge das
// Karussell beim nächsten Render ungefragt auf die erste Karte zurück.
let lageCarouselScrollLeft = 0;

// Aktualisiert die Pagination-Punkte beim nativen Scroll (kein Re-Render nötig).
function bindLageCarousel() {
  const track = app.querySelector("[data-lage-track]");
  if (!track) return;
  if (lageCarouselScrollLeft) track.scrollLeft = lageCarouselScrollLeft;
  const dotsWrap = app.querySelector("[data-lage-dots]");
  const cards = track.querySelectorAll(".lage2-card");
  const dots = dotsWrap ? dotsWrap.querySelectorAll(".lage2-dot-item") : null;
  const updateDots = () => {
    if (!dots || !dots.length || !cards.length) return;
    const trackLeft = track.getBoundingClientRect().left;
    let closest = 0;
    let closestDist = Infinity;
    cards.forEach((card, i) => {
      const dist = Math.abs(card.getBoundingClientRect().left - trackLeft);
      if (dist < closestDist) { closestDist = dist; closest = i; }
    });
    dots.forEach((dot, i) => dot.classList.toggle("active", i === closest));
  };
  let scrollTimer = null;
  track.addEventListener("scroll", () => {
    lageCarouselScrollLeft = track.scrollLeft;
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(updateDots, 80);
  }, { passive: true });
  updateDots();
  bindLageCardTap(track);
}

// Tap-vs-Swipe-Wächter: das Karussell scrollt horizontal, deshalb darf ein
// Wisch NICHT als Kartentipp gelten. Wir merken uns Startpunkt/-zeit und öffnen
// die Detailansicht nur bei geringer Bewegung und kurzer Dauer (echter Tap).
// Delegation am Track (nur einmal gebunden, überlebt Karten-Neuaufbau nicht —
// wird bei jedem Render neu verdrahtet, daher hier lokale Handler ohne Leak).
function bindLageCardTap(track) {
  let sx = 0, sy = 0, st = 0, moved = false;
  track.addEventListener("pointerdown", (e) => {
    const card = e.target.closest("[data-lage-open]");
    if (!card) { st = 0; return; }
    sx = e.clientX; sy = e.clientY; st = Date.now(); moved = false;
  }, { passive: true });
  track.addEventListener("pointermove", (e) => {
    if (!st) return;
    if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) moved = true;
  }, { passive: true });
  const endTap = (e) => {
    if (!st) return;
    const dt = Date.now() - st;
    const card = e.target.closest("[data-lage-open]");
    st = 0;
    if (card && !moved && dt < 600) openVorgangSheet(card.getAttribute("data-lage-open"));
  };
  track.addEventListener("pointerup", endTap, { passive: true });
  track.addEventListener("pointercancel", () => { st = 0; }, { passive: true });
  // Tastaturbedienung: Enter/Leertaste auf der fokussierten Karte öffnet.
  track.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest("[data-lage-open]");
    if (!card) return;
    e.preventDefault();
    openVorgangSheet(card.getAttribute("data-lage-open"));
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// Vorgang-Detailansicht als Bottom Sheet (Apple-Maps/Wallet-Anmutung)
// ───────────────────────────────────────────────────────────────────────────
// GRUNDSATZ: Diese Ansicht ERZEUGT NIE Inhalte. Sie zeigt ausschließlich bereits
// in der Karte vorhandene, vom V3-Verstehensschritt EINMALIG erzeugten KO-Daten
// (Single Source of Truth). KEIN KI-Aufruf, KEINE neue API, KEINE neue
// DB-Abfrage, KEIN neuer State — die Vorgangsdaten liegen schon im Frontend
// (briefing.lageBriefing.vorgaenge).
//
// Technik: Das Sheet wird IMPERATIV als Overlay direkt an document.body gehängt,
// NICHT als Teil von app.innerHTML. So zerstört ein Re-Render der App (Menü,
// Update-Panel, Datenaktualisierung) das offene Sheet nicht und die
// Drag-Animation läuft flüssig ohne Framework/Re-Render.
// ═══════════════════════════════════════════════════════════════════════════
let vsheetEl = null;          // aktueller Overlay-Wurzelknoten oder null
let vsheetLastFocus = null;   // Fokus-Rückgabeziel (die angetippte Karte)
let vsheetKeyHandler = null;  // globaler Escape/Tab-Handler (zum sauberen Entfernen)
let vsheetGhostGuard = null;  // löst den Ghost-Click-Fänger (siehe openVorgangSheet)

// Findet den Vorgang in den bereits geladenen Briefing-Daten (kein Fetch).
function vsheetFindVorgang(id) {
  const data = lageData();
  const list = (data && Array.isArray(data.vorgaenge)) ? data.vorgaenge : [];
  const treffer = list.find((v) => lageAnzeigeId(v) === String(id)) || null;
  // Dieselbe Anzeigeregel wie in der Liste: kein Leerhinweis als Fliesstext.
  return treffer ? lageOhneTitelmeldung(treffer) : null;
}

// Respektiert die Systemeinstellung „Bewegung reduzieren" (keine Slide-Animation).
function vsheetReduceMotion() {
  try { return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
  catch (_) { return false; }
}

// Vereinigt mehrere Betroffene-Listen dedupliziert (case-insensitiv), deckelt
// die Chip-Zahl je Gruppe. Reine Anzeige, erfindet nichts.
function vsheetMergeNames(...lists) {
  const out = [];
  const seen = new Set();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const s = lageField(raw);
      if (!s) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= 14) return out;
    }
  }
  return out;
}

// Zerlegt bereits vorhandenen Text deterministisch in einzelne Sätze für die
// Stichpunkt-Darstellung von „Warum wichtig?". KEINE KI, kein neuer Inhalt —
// nur Formatierung; erkennt gängige Abkürzungen wie lageFirstSentence.
function vsheetSentences(text, max) {
  const t = lageField(text);
  if (!t) return [];
  const out = [];
  const boundary = /[.!?](?=\s|$)/g;
  let m, start = 0;
  while ((m = boundary.exec(t))) {
    const idx = m.index;
    if (t[idx] === "." && LAGE_ABBREV_TAIL.test(t.slice(Math.max(0, idx - 8), idx))) continue;
    const s = t.slice(start, idx + 1).trim();
    if (s) out.push(s);
    start = idx + 1;
    if (out.length >= max) break;
  }
  const tail = t.slice(start).trim();
  if (tail && out.length < max) out.push(tail);
  return out.length ? out : [t];
}

// Kopfzeilen-Datum: bevorzugt created_at (Entstehung des Vorgangs), sonst das
// bereits berechnete updatedLabel. Nur Anzeige eines bestehenden Wertes.
function vsheetDateLabel(v) {
  const iso = lageField(v.createdAt);
  if (iso) {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      try {
        return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric" }).format(d);
      } catch (_) { /* fällt unten auf updatedLabel zurück */ }
    }
  }
  return lageField(v.updatedLabel);
}

// Sortier-Zeitstempel einer Quelle: nur echte, parsbare Daten zählen; „Heute"
// o. Ä. ist nicht parsbar -> 0 (Originalreihenfolge bleibt stabil erhalten).
function vsheetSourceTime(s) {
  const cand = s && (s.publishedAt || s.published_at || s.dateLabel || s.date);
  const t = cand ? Date.parse(cand) : NaN;
  return isNaN(t) ? 0 : t;
}

// Quellen „neueste zuerst": stabil nach parsbarem Datum absteigend; Quellen ohne
// parsbares Datum behalten ihre Reihenfolge (beste Quelle zuerst aus dedupSources).
function vsheetSourcesSorted(sources) {
  const arr = Array.isArray(sources) ? sources.slice() : [];
  return arr
    .map((s, i) => ({ s, i, t: vsheetSourceTime(s) }))
    .sort((a, b) => (b.t - a.t) || (a.i - b.i))
    .map((x) => x.s);
}

// Baut das Betroffene-Segment (Chips, nach Typ gruppiert). Leere Gruppen und ein
// komplett leeres Segment werden weggelassen (kein Platzhalter, kein Spinner).
function vsheetBetroffeneHtml(v) {
  const groups = [
    { label: "Parteien", items: vsheetMergeNames(v.parteien, v.mentionedParties) },
    { label: "Ministerien", items: vsheetMergeNames(v.ministerien, v.mentionedMinistries) },
    { label: "Ausschüsse", items: vsheetMergeNames(v.ausschuesse, v.mentionedCommittees) },
    { label: "Personen", items: vsheetMergeNames(v.mentionedPeople) }
  ].filter((g) => g.items.length);
  if (!groups.length) return "";
  return `
    <section class="vsheet-sec">
      <h3 class="vsheet-h">Betroffene</h3>
      <div class="vsheet-groups">
        ${groups.map((g) => `
        <div class="vsheet-group">
          <span class="vsheet-group-label">${escapeHtml(g.label)}</span>
          <div class="vsheet-chips">
            ${g.items.map((it) => `<span class="vsheet-chip">${escapeHtml(it)}</span>`).join("")}
          </div>
        </div>`).join("")}
      </div>
    </section>`;
}

// Quellen-Zeile speziell fürs Sheet: klare Hierarchie — Name (primär), darunter
// Zeit · Quelle (sekundär), rechts ein dezentes Externer-Link-Symbol. Nutzt
// ausschließlich vorhandene Quellenfelder (kein neuer Datenzugriff).
function vsheetSourceZeit(source, href) {
  const published = source.publishedAt || source.published_at;
  const parsed = published && Date.parse(published);
  let time = bundespulsPublicationUnknown(source, href) ? "" : lageField(source.dateLabel)
    || (Number.isFinite(parsed) ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric" }).format(new Date(parsed)) : "");
  // Ohne echtes Veroeffentlichungsdatum ehrlich das Fund-Datum nennen, nie als Publikation.
  if (!time && source.retrievedAt) time = erfasstAmLabel(source.retrievedAt);
  return time;
}

function vsheetSourceRow(source) {
  const name = lageField(source.name) || lageField(source.sourceName) || "Quelle";
  const host = lageField(source.host);
  const href = source.url && isHttpUrl(source.url) ? source.url : (host ? `https://${host}` : "");
  const time = vsheetSourceZeit(source, href);
  const meta = [time, host].filter(Boolean).join(" · ");
  const ext = `<svg class="vsheet-src-ext" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 3h6v6M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const inner = `
    <span class="vsheet-src-main">
      <span class="vsheet-src-name">${escapeHtml(name)} · Original öffnen ↗</span>
      ${lageField(source.title) ? `<span class="vsheet-src-meta">Quellentitel: ${escapeHtml(lageField(source.title))}</span>` : ""}
      ${meta ? `<span class="vsheet-src-meta">${escapeHtml(meta)}</span>` : ""}
    </span>
    ${href ? ext : ""}`;
  const row = href
    ? `<a class="vsheet-src" href="${escapeAttribute(href)}" target="_blank" rel="noopener">${inner}</a>`
    : `<div class="vsheet-src">${inner}</div>`;
  return withSourceNotice(row, source, href);
}

// Quelle im Vorgangsdetail: steht direkt unter den Fakten. Bei genau einer Quelle nennt die Zeile unter dem Titel
// bereits Name und Datum; der Quellentitel erscheint nur, wenn er vom Vorgangstitel abweicht.
function vsheetDetailQuelle(source, vorgangstitel, einzeln, kurzerHinweis = false) {
  const name = lageField(source.name) || lageField(source.sourceName) || "Quelle";
  const host = lageField(source.host);
  const href = source.url && isHttpUrl(source.url) ? source.url : (host ? `https://${host}` : "");
  const titel = lageField(source.title);
  const meta = einzeln ? "" : [vsheetSourceZeit(source, href), host].filter(Boolean).join(" · ");
  const text = einzeln ? "Originalquelle öffnen" : name;
  const inner = `<span class="vsheet-src-main">
      <span class="vsheet-src-name">${escapeHtml(href ? text : name)}${href ? ' <span aria-hidden="true">↗</span>' : ""}</span>
      ${titel && titel !== vorgangstitel ? `<span class="vsheet-src-meta">${escapeHtml(titel)}</span>` : ""}
      ${meta ? `<span class="vsheet-src-meta">${escapeHtml(meta)}</span>` : ""}
    </span>`;
  const zeile = href
    ? `<a class="vsheet-src" href="${escapeAttribute(href)}" target="_blank" rel="noopener">${inner}</a>`
    : `<div class="vsheet-src">${inner}</div>`;
  if (!kurzerHinweis || !vsheetVerfahrenHtml(source)) return withSourceNotice(zeile, source, href);
  // Lizenzhinweis, Abstimmungen und Originale bleiben offen; nur die langen DIP-Angaben wandern in „Weitere Angaben“.
  const satz = vsheetVerfahrenSatz(source, href);
  return `<div class="source-with-notice">${zeile}${satz ? `<p class="vsheet-src-grenze">${escapeHtml(satz)}</p>` : ""}${renderSourceNotice(source, href)}${renderDipAbstimmungen(source.dipAbstimmungen, href)}${source.parlamentsDokumentUrl === href ? renderParlamentsOriginale(source.parlamentsBelege) : ""}</div>`;
}

// Vollständige DIP-Angaben einer Quelle (Beratungsstand, Abruf, Fraktionen) für „Weitere Angaben“.
function vsheetVerfahrenHtml(source) {
  const href = source && source.url && isHttpUrl(source.url) ? source.url : "";
  return href ? renderDipBeratungsstandKern(source, href) + renderDipFraktionsaktivitaet(source.dipFraktionsaktivitaet, href) : "";
}

// Die wichtigste Einschränkung daraus bleibt offen neben der Quelle stehen.
function vsheetVerfahrenSatz(source, href) {
  if (!renderDipBeratungsstandKern(source, href)) return "";
  const staende = source.dipBeratungsstaende;
  if (!staende.length) return "Beratungsstand unbekannt.";
  const stand = staende.length === 1 ? lageField(staende[0].stand) : "";
  return `${stand ? (stand === "unbekannt" ? "Beratungsstand unbekannt. " : `Beratungsstand: ${stand}. `) : ""}Spätere Änderungen sind nicht bestätigt.`;
}

// „Warum für dich relevant?" (Sprint 23C) — die persönliche Relevanz.
//
// ZEIGT NUR AN. Der Satz und die Belege kommen fertig geprüft vom Server
// (lib/helmut/matching-erklaerung.js) aus den bereits gespeicherten
// Matching-Belegen. Hier wird NICHTS berechnet, NICHTS abgeleitet, NICHTS
// ergänzt und kein KI-Aufruf ausgelöst.
//
// ZWEI EBENEN, nicht mehr: ein Hauptsatz (immer sichtbar) und die Belege
// (vsheetBelegeHtml, im einen Aufklapper „Weitere Angaben“ — nativ per <details>).
//
// EHRLICHKEIT: Fehlt die Erklärung oder ist sie unbelegt, liefert der Server
// `null` und dieser Abschnitt entfällt ERSATZLOS. Es gibt bewusst keinen
// Platzhaltertext, der einen Bezug behauptet — lieber gar keine Aussage als
// eine erfundene (START_HERE.md §5.2).
function vsheetRelevanzHtml(v) {
  const r = v && v.relevanz;
  if (!r || typeof r !== "object") return "";
  const satz = lageField(r.satz);
  if (!satz) return "";
  return `
    <section class="vsheet-sec">
      <h3 class="vsheet-h">Warum für Sie relevant?</h3>
      <p class="vsheet-relevanz">${escapeHtml(uiRelevanzText(satz))}</p>
    </section>`;
}

// Belege zum Mandatsbezug, zweite Ebene unter „Weitere Angaben“. Defensiv gegen
// fehlerhafte Serverantworten: nur Objekte mit Text, hart auf vier begrenzt.
function vsheetBelegeHtml(v) {
  const r = v && v.relevanz;
  if (!r || typeof r !== "object" || !lageField(r.satz)) return "";
  const belege = [...new Set((Array.isArray(r.belege) ? r.belege : [])
    .map((b) => lageField(b && b.text)).filter(Boolean))].slice(0, 4);
  return belege.length ? `<ul class="vsheet-belege">${belege.map((t) => `<li>${escapeHtml(uiSieText(t))}</li>`).join("")}</ul>` : "";
}

// Rendert den kompletten Sheet-Inhalt (8 Abschnitte, leere ausgeblendet) aus den
// bereits vorhandenen Kartendaten — keinerlei Neuberechnung/Fetch/KI.
// Bereits geladene, vorgangsgebundene Absätze sind Einordnung, keine Originalzitate.
function lageParagraphContextHtml(v) {
  if (v.quellenhinweis) return "";
  const id = lageAnzeigeId(v);
  const paragraphs = lageGepruefteAbsaetze(lageData())
    .filter(p => Array.isArray(p.vorgangIds) && p.vorgangIds.includes(id) && lageField(p.text));
  if (!paragraphs.length) return "";
  return `<section class="vsheet-angabe"><h3 class="vsheet-h">Aus der Tageslage</h3>
    <p class="ui-evidence-note">Von KI erstellt, kein Originalauszug. Kann mehrere Vorgänge betreffen und Fehler enthalten.</p>
    ${paragraphs.map(p => `<p>${escapeHtml(p.text)}</p>${lageAbsatzMandatsbezugHtml(p)}<div class="vsheet-sources">${(Array.isArray(p.sources) ? p.sources : []).map(q => vsheetDetailQuelle(q, lageField(v.displayTitle) || lageField(v.title), false)).join("")}</div>`).join("")}
  </section>`;
}

function vsheetContentHtml(v, aktion = "") {
  const displayTitle = lageField(v.displayTitle);
  const title = displayTitle || lageField(v.title) || "Vorgang";
  const category = lageField(v.displayCategory) || lageCardCategory(v);
  const dateLabel = vsheetDateLabel(v);
  const sourcesSorted = vsheetSourcesSorted(v.sources);
  const erste = sourcesSorted[0];
  const ersteHref = erste ? (erste.url && isHttpUrl(erste.url) ? erste.url : lageField(erste.host) ? `https://${lageField(erste.host)}` : "") : "";
  // Eine Zeile unter dem Titel: Quelle und ihr Datum. Ein belegter Status steht dabei;
  // „Neu“ entfällt, weil nicht belegt ist, seit wann es gilt.
  const kopfzeile = [erste ? uiQuellenKurzname(lageField(erste.name) || lageField(erste.sourceName)) : "",
    erste ? vsheetSourceZeit(erste, ersteHref) || "Datum unbekannt" : "", v.status === "neu" ? "" : lageStatusChip(v)].filter(Boolean);

  // (2) Kurzfassung — bestehendes display_summary (Fallback: was_ist_passiert).
  const kurz = lageField(v.displaySummary) || lageField(v.summary && v.summary.wasIstPassiert);
  // (3) Warum wichtig — bestehendes why_relevant als Stichpunkte (Fallback:
  // warumWichtig). In der Detailansicht VOLLSTÄNDIG: alle Sätze als Stichpunkte,
  // keine künstliche Begrenzung. Der hohe Wert ist nur ein Sicherheitsnetz gegen
  // pathologisches Splitten — es wird KEIN Inhalt erzeugt oder gekürzt.
  const warumSrc = lageHumanize(lageField(v.whyRelevant) || lageField(v.summary && v.summary.warumWichtig));
  const warumPoints = warumSrc ? vsheetSentences(warumSrc, 40) : [];
  // (3a) Warum für DICH relevant — Sprint 23C. Bewusst VOR "Warum wichtig?":
  // "Warum wichtig?" ist die allgemeinpolitische Einordnung des Vorgangs,
  // dieser Abschnitt ist die persönliche Antwort auf "Was hat das mit meinem
  // Mandat zu tun?" — und die interessiert eine Abgeordnete zuerst.
  const relevanz = vsheetRelevanzHtml(v);
  const briefingLink = lageBriefingVerweis(v);
  // (5) Betroffene
  const betroffene = vsheetBetroffeneHtml(v);
  // (7) Chronologie — bereits in der Karte vorhanden (buildChronology), keine Neuberechnung.
  const chrono = Array.isArray(v.chronologie) ? v.chronologie : [];

  const parlament = v.displayCategory === "Parlamentarischer Kontext";
  // Der zugeordnete Absatz entfällt nur, wenn er wortgleich schon oben steht und der Mandatsbezug ebenfalls.
  const absaetze = lageGepruefteAbsaetze(lageData()).filter(p => Array.isArray(p.vorgangIds) && p.vorgangIds.includes(lageAnzeigeId(v)));
  const absatzDoppelt = absaetze.length && relevanz && absaetze.every(p => kurz.includes(lageField(p.text)));
  const angabe = (name, inhalt) => inhalt ? `<section class="vsheet-angabe"><h3 class="vsheet-h">${name}</h3>${inhalt}</section>` : "";
  const text = t => t ? `<p>${escapeHtml(t)}</p>` : "";
  // Ein einzelner Eintrag wiederholt nur Titel und Datum der Quelle; ein Verlauf beginnt ab zwei.
  const verlauf = chrono.length > 1 ? `<ul class="vsheet-chrono">
        ${chrono.map((c) => `<li><time>${escapeHtml([c.dateLabel, c.timeLabel].filter(Boolean).join(", "))}</time><p>${escapeHtml(c.text)}</p></li>`).join("")}
      </ul>` : "";
  const weitere = [
    absatzDoppelt ? "" : lageParagraphContextHtml(v),
    angabe("Bezug zu Ihrem Profil", vsheetBelegeHtml(v)),
    betroffene,
    angabe("Verlauf", verlauf),
    angabe("Beratungsstand im Bundestag", sourcesSorted.map(vsheetVerfahrenHtml).join("")),
    angabe("Thema", /^(originalquelle|quellenhinweis)/i.test(category) ? "" : text(category)),
    angabe(Number.isFinite(Date.parse(v.createdAt || "")) ? "Bei Helmut angelegt" : "Vorgangsstand", text(dateLabel)),
    sourcesSorted.length ? angabe("Zu den Quellen", text("Zu einzelnen Aussagen werden hier keine Originalauszüge gezeigt. Bitte prüfen Sie wichtige Punkte in der Originalquelle.")) : ""
  ].join("");
  const hasBody = kurz || relevanz || warumPoints.length || briefingLink || betroffene || sourcesSorted.length || chrono.length;

  // Reihenfolge: Fakten, ihre Quelle, persönlicher Bezug, KI-Einordnung, Aktion. Alles Übrige in genau einem Aufklapper.
  return `
    <header class="vsheet-head">
      ${v.quellenhinweis || /^quellenhinweis/i.test(category) ? '<span class="lage2-vtag">Quellenhinweis</span>' : ""}
      <h2 id="vsheet-title" class="vsheet-title${displayTitle ? "" : " vsheet-title-fallback"}${title.length > 110 ? " ist-lang" : ""}">${escapeHtml(title)}</h2>
      ${kopfzeile.length ? `<p class="vsheet-metaline">${kopfzeile.map(escapeHtml).join(" · ")}</p>` : ""}
    </header>

    ${kurz ? `<section class="vsheet-sec"><p class="vsheet-lede">${escapeHtml(uiSieText(kurz))}</p></section>` : ""}

    ${sourcesSorted.length ? `
    <section class="vsheet-sec ui-source-access${sourcesSorted.length === 1 ? " ist-einzeln" : ""}">
      <h3 class="vsheet-h">Originalquellen</h3>
      <div class="vsheet-sources">${sourcesSorted.map(q => vsheetDetailQuelle(q, title, sourcesSorted.length === 1, true)).join("")}</div>
    </section>` : ""}

    ${relevanz}

    ${warumPoints.length ? `
    <section class="vsheet-sec">
      <h3 class="vsheet-h">Zusätzliche Einordnung</h3>
      <ul class="vsheet-why">
        ${warumPoints.map((p) => `<li>${escapeHtml(uiSieText(p))}</li>`).join("")}
      </ul>
      <p class="ui-evidence-note">${parlament ? "Parlamentarischer Verfahrensstand · aus der verlinkten Originalquelle" : "Von KI erstellt. Bitte vor Verwendung prüfen."}</p>
    </section>` : ""}

    ${renderEreignisRollen(v)}

    ${briefingLink || aktion ? `<div class="vsheet-sec vsheet-aktionen">${briefingLink}${aktion}</div>` : ""}

    ${hasBody ? "" : `<section class="vsheet-sec"><p class="vsheet-empty">Information nicht verfügbar.</p></section>`}

    ${weitere ? `<details class="vsheet-weitere"><summary>Weitere Angaben</summary>${weitere}</details>` : ""}`;
}

// Öffnet das Bottom Sheet für einen Vorgang. Idempotent: ein bereits offenes
// Sheet wird zuerst entfernt.
function openVorgangSheet(id, { viaClick = false } = {}) {
  const v = vsheetFindVorgang(id);
  if (!v) return;
  if (vsheetEl) { vsheetTeardown(); }

  vsheetLastFocus = document.activeElement;

  const root = document.createElement("div");
  root.className = "vsheet-root";
  root.innerHTML = `
    <div class="vsheet-backdrop" data-vsheet-close></div>
    <div class="vsheet" role="dialog" aria-modal="true" aria-labelledby="vsheet-title" tabindex="-1">
      <div class="vsheet-topbar" data-vsheet-topbar>
        <div class="vsheet-grip" data-vsheet-grip aria-hidden="true"><span class="vsheet-grabber"></span></div>
        <button class="vsheet-close" type="button" data-vsheet-close aria-label="Detailansicht schließen">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="vsheet-scroll" data-vsheet-scroll>${vsheetContentHtml(v)}</div>
    </div>`;
  document.body.appendChild(root);
  vsheetEl = root;

  const sheet = root.querySelector(".vsheet");
  const scroller = root.querySelector("[data-vsheet-scroll]");

  // Obere Bedienebene (Grabber + X) beim Scrollen dezent absetzen: sobald der
  // Inhalt scrollt, erscheint unter der sticky Leiste eine feine Trennlinie —
  // wirkt hochwertiger und hält die Bedienelemente klar erreichbar.
  const topbar = root.querySelector("[data-vsheet-topbar]");
  scroller.addEventListener("scroll", () => {
    if (topbar) topbar.classList.toggle("is-scrolled", scroller.scrollTop > 4);
  }, { passive: true });

  // Hintergrund-Scroll sperren, solange das Sheet offen ist.
  const prevOverflow = document.body.style.overflow;
  root.dataset.prevOverflow = prevOverflow || "";
  document.body.style.overflow = "hidden";

  // Schließen-Auslöser (X, Backdrop).
  root.querySelectorAll("[data-vsheet-close]").forEach((el) => {
    el.addEventListener("click", () => closeVorgangSheet());
  });
  root.querySelectorAll('[data-view="helmut"]').forEach((el) => {
    el.addEventListener("click", () => {
      vsheetTeardown();
      currentView = "helmut";
      render();
      window.scrollTo({ top: 0, behavior: "auto" });
    });
  });

  // ── Ghost-Click-Schutz (behebt „Sheet öffnet und schließt sofort") ────────
  // Der Tap, der das Sheet öffnet, endet mit pointerup auf der KARTE; direkt
  // danach feuert der Browser (auf Touch als verzögertes Kompat-Event) genau
  // EINEN click an derselben Bildschirmstelle. Da das bildschirmfüllende Backdrop
  // nun über der Tap-Stelle liegt, träfe dieser eine Klick das Backdrop und würde
  // das gerade geöffnete Sheet SOFORT wieder schließen. Wir fangen exakt diesen
  // einen nachfolgenden Klick in der CAPTURE-Phase ab (läuft vor dem Backdrop-
  // Handler) und lösen den Fänger danach wieder — spätere, bewusste Backdrop-
  // Klicks (neue Geste) schließen wie vorgesehen.
  if (!viaClick) {
    let ghostTimer = 0;
    const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); releaseGuard(); };
    const releaseGuard = () => {
      if (ghostTimer) { window.clearTimeout(ghostTimer); ghostTimer = 0; }
      document.removeEventListener("click", swallow, true);
      vsheetGhostGuard = null;
    };
    document.addEventListener("click", swallow, true);
    ghostTimer = window.setTimeout(releaseGuard, 700); // falls doch kein Klick folgt
    vsheetGhostGuard = releaseGuard;
  }

  // Escape + einfacher Fokus-Trap (Tab bleibt im Sheet).
  vsheetKeyHandler = (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeVorgangSheet(); return; }
    if (e.key === "Tab") vsheetTrapFocus(e, sheet);
  };
  document.addEventListener("keydown", vsheetKeyHandler);

  // Snap-Geometrie nach dem ersten Layout messen und Drag verdrahten.
  const setup = () => {
    const H = window.innerHeight || document.documentElement.clientHeight || 800;
    const sheetH = sheet.getBoundingClientRect().height || Math.round(H * 0.92);
    // Standard-Öffnungshöhe: hoch & dominant (~83 % der Bildschirmhöhe) — der
    // Nutzer tippt bewusst und will sofort lesen. Per Ziehen weiter bis Vollbild
    // (expanded = 0), per Wisch nach unten / X schließen.
    const collapsed = Math.max(0, Math.round(sheetH - H * 0.83)); // ~83 % sichtbar
    const geom = { H, sheetH, collapsed, expanded: 0, current: collapsed };
    vsheetInstallDrag(root, sheet, scroller, geom);
    // Einfahren: von unten (offscreen) auf die eingeklappte Position.
    if (vsheetReduceMotion()) {
      vsheetApplyY(sheet, geom.collapsed); geom.current = geom.collapsed;
      root.classList.add("open");
    } else {
      vsheetApplyY(sheet, sheetH); // Startposition unten
      // Reflow erzwingen, damit die Transition zur Zielposition greift.
      void sheet.getBoundingClientRect().height;
      requestAnimationFrame(() => {
        root.classList.add("open");
        sheet.classList.add("vsheet-anim");
        vsheetApplyY(sheet, geom.collapsed);
        geom.current = geom.collapsed;
      });
    }
  };
  requestAnimationFrame(setup);

  // Fokus in den Dialog selbst (nicht auf das X) — Fokus liegt auf dem Inhalt,
  // kein prominenter Fokusring auf der Schließen-Schaltfläche. Der Fokus-Trap
  // (Tab) und Escape bleiben aktiv.
  requestAnimationFrame(() => {
    if (sheet) { try { sheet.focus({ preventScroll: true }); } catch (_) { sheet.focus(); } }
  });
}

// Setzt die vertikale Verschiebung des Sheets (Snap/Drag).
function vsheetApplyY(sheet, y) {
  sheet.style.transform = `translateY(${Math.round(y)}px)`;
}

// Verdrahtet Drag/Swipe: Griff und (bei ScrollTop 0) das Sheet lassen sich
// ziehen; Loslassen snappt zur nächsten Rastung oder schließt (Wisch nach unten).
function vsheetInstallDrag(root, sheet, scroller, geom) {
  let active = false;       // Drag aktiv (Pointer erfasst)
  let decided = false;      // Richtung entschieden (Drag vs. Scroll)
  let startY = 0, startT = 0, lastY = 0, lastTime = 0, velocity = 0;
  let fromGrip = false;

  const onDown = (e) => {
    if (e.button != null && e.button !== 0) return;
    const grip = e.target.closest("[data-vsheet-grip]");
    fromGrip = Boolean(grip);
    active = true; decided = fromGrip;
    startY = e.clientY; startT = geom.current;
    lastY = e.clientY; lastTime = Date.now(); velocity = 0;
    if (fromGrip) {
      sheet.classList.remove("vsheet-anim");
      try { sheet.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    }
  };

  const onMove = (e) => {
    if (!active) return;
    const dy = e.clientY - startY;
    if (!decided) {
      const canDragDown = dy > 4 && scroller.scrollTop <= 0;
      const canDragUp = dy < -4 && geom.current > 1 && scroller.scrollTop <= 0;
      if (canDragDown || canDragUp) {
        decided = true;
        sheet.classList.remove("vsheet-anim");
        try { sheet.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      } else if (Math.abs(dy) > 4) {
        // Vertikaler Scroll im Inhalt -> kein Drag.
        active = false;
        return;
      } else {
        return;
      }
    }
    // Position aktualisieren (nicht über die eingefahrene Kante hinaus nach oben).
    let y = startT + dy;
    if (y < geom.expanded) y = geom.expanded;
    if (y > geom.sheetH) y = geom.sheetH;
    geom.current = y;
    vsheetApplyY(sheet, y);
    const now = Date.now();
    const dt = now - lastTime;
    if (dt > 0) velocity = (e.clientY - lastY) / dt; // px/ms, positiv = nach unten
    lastY = e.clientY; lastTime = now;
    if (e.cancelable) e.preventDefault();
  };

  const onUp = (e) => {
    if (!active) return;
    active = false;
    try { sheet.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (!decided) return;
    decided = false;
    sheet.classList.add("vsheet-anim");
    const y = geom.current;
    const flungDown = velocity > 0.8;
    const flungUp = velocity < -0.8;
    // Schließen: weit unter die Rastung gezogen oder kräftig nach unten gewischt.
    if ((y > geom.collapsed + geom.H * 0.12) || (flungDown && y > geom.collapsed - 4)) {
      closeVorgangSheet();
      return;
    }
    // Sonst zur nächsten Rastung snappen (Wischrichtung hat Vorrang).
    let target;
    if (flungUp) target = geom.expanded;
    else if (flungDown) target = geom.collapsed;
    else target = (y < geom.collapsed / 2) ? geom.expanded : geom.collapsed;
    geom.current = target;
    vsheetApplyY(sheet, target);
  };

  sheet.addEventListener("pointerdown", onDown);
  sheet.addEventListener("pointermove", onMove);
  sheet.addEventListener("pointerup", onUp);
  sheet.addEventListener("pointercancel", onUp);
  // Referenzen für sauberes Entfernen merken.
  root._vsheetDrag = { sheet, onDown, onMove, onUp };
}

// Hält den Tastaturfokus innerhalb des Sheets (einfacher Trap für Tab/Shift+Tab).
function vsheetTrapFocus(e, sheet) {
  const focusables = sheet.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// Schließt das Sheet mit Ausfahr-Animation (oder sofort bei reduzierter Bewegung).
function closeVorgangSheet(instant) {
  const root = vsheetEl;
  if (!root) return;
  const sheet = root.querySelector(".vsheet");
  const finish = () => vsheetTeardown();
  if (instant || vsheetReduceMotion() || !sheet) { finish(); return; }
  sheet.classList.add("vsheet-anim");
  root.classList.remove("open");
  const H = window.innerHeight || 800;
  vsheetApplyY(sheet, H);
  let done = false;
  const onEnd = () => { if (done) return; done = true; finish(); };
  sheet.addEventListener("transitionend", onEnd, { once: true });
  window.setTimeout(onEnd, 360); // Fallback, falls transitionend ausbleibt
}

// Entfernt das Overlay vollständig und stellt Fokus/Scroll wieder her.
function vsheetTeardown() {
  const root = vsheetEl;
  if (!root) return;
  vsheetEl = null;
  if (vsheetKeyHandler) { document.removeEventListener("keydown", vsheetKeyHandler); vsheetKeyHandler = null; }
  if (vsheetGhostGuard) { vsheetGhostGuard(); vsheetGhostGuard = null; }
  const d = root._vsheetDrag;
  if (d && d.sheet) {
    d.sheet.removeEventListener("pointerdown", d.onDown);
    d.sheet.removeEventListener("pointermove", d.onMove);
    d.sheet.removeEventListener("pointerup", d.onUp);
    d.sheet.removeEventListener("pointercancel", d.onUp);
  }
  document.body.style.overflow = root.dataset.prevOverflow || "";
  if (root.parentNode) root.parentNode.removeChild(root);
  const back = vsheetLastFocus;
  vsheetLastFocus = null;
  if (back && typeof back.focus === "function" && document.contains(back)) {
    try { back.focus({ preventScroll: true }); } catch (_) { back.focus(); }
  }
}

function lageStarIcon() {
  return `<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="4" fill="currentColor"/></svg>`;
}

function renderVorgangDetailView() {
  const data = lageData();
  const list = (data && Array.isArray(data.vorgaenge)) ? data.vorgaenge : [];
  const v = list.find((x) => x.id === selectedVorgangId) || list[0];
  if (!v) { currentView = "briefing"; return renderLageView(); }

  const sources = Array.isArray(v.sources) ? v.sources : [];
  const docs = Array.isArray(v.documents) ? v.documents : [];
  const chrono = Array.isArray(v.chronologie) ? v.chronologie : [];
  const summary = v.summary || {};
  const summaryHtml = summary.text
    ? `<p>${escapeHtml(summary.text)}</p>`
    : [summary.wasIstPassiert, summary.warumWichtig, summary.werIstBetroffen].filter(Boolean).map((t) => `<p>${escapeHtml(t)}</p>`).join("");
  const meta = [
    v.standLabel ? `<span><b>Aktueller Stand:</b> ${escapeHtml(v.standLabel)}</span>` : "",
    v.nextStep ? `<span><b>Nächster Schritt:</b> ${escapeHtml(v.nextStep)}</span>` : "",
    v.updatedLabel ? `<span><b>Letzte Aktualisierung:</b> ${escapeHtml(v.updatedLabel)}</span>` : ""
  ].filter(Boolean).join("");

  return `
    <section class="vdetail">
      <button class="vdetail-back" type="button" data-view="briefing">← Zurück zur Lage</button>
      <div class="vdetail-grid">
        <div class="vdetail-main">
          <div class="vdetail-topline">
            <div>
              <span class="lage2-vtag">${escapeHtml(lageCardCategory(v))}</span>
              <h1 class="vdetail-title">${escapeHtml(v.title || "")} <span class="vdetail-star" aria-hidden="true">${lageStarIcon()}</span></h1>
            </div>
            ${lageBriefingVerweis(v)}
          </div>
          ${meta ? `<div class="vdetail-meta">${meta}</div>` : ""}

          <h2 class="vdetail-h2">Zusammenfassung</h2>
          <div class="vdetail-summary">${summaryHtml}</div>


          ${chrono.length ? `
          <h2 class="vdetail-h2">Chronologie</h2>
          <ul class="vdetail-chrono">
            ${chrono.map((c) => `<li><time>${escapeHtml([c.dateLabel, c.timeLabel].filter(Boolean).join(", "))}</time><p>${escapeHtml(c.text)}</p></li>`).join("")}
          </ul>` : ""}
        </div>

        <aside class="vdetail-side">
          <div class="vdetail-box">
            <h3>Quellen (${sources.length})</h3>
            <div class="vdetail-box-list">${sources.map(lageSourceRow).join("")}</div>
          </div>
          ${docs.length ? `
          <div class="vdetail-box">
            <h3>Dokumente</h3>
            <div class="vdetail-box-list">${docs.map(lageDocRow).join("")}</div>
          </div>` : ""}
        </aside>
      </div>
    </section>`;
}

async function loadParliament() {
  if (parliamentLoaded || !privateAccess) return;
  const context = privateAccessContext();
  parliamentLoaded = true;
  try {
    const res = await fetchWithTimeout(`/api/parliament?${apiScopeQuery()}`, {}, 12000);
    if (!res.ok) return;
    const data = await res.json();
    if (!privateAccessIsCurrent(context)) return;
    parliamentItems = Array.isArray(data.items) ? data.items : [];
    if (parliamentItems.length) render();
  } catch (error) {
    if (privateAccessIsCurrent(context)) { parliamentLoaded = false; console.warn("Parlament-Daten nicht geladen", error); }
  }
}

async function assessParliamentItem(id) {
  const context = privateAccessContext();
  if (!privateAccessIsCurrent(context)) return;
  const item = parliamentItems.find((entry) => entry.id === id);
  if (!item || parliamentAssessments[id]) return;
  parliamentAssessments[id] = { loading: true };
  render();
  try {
    const res = await apiSend("POST", `/api/parliament/assess?${apiScopeQuery()}`, {
      type: item.type, title: item.title, urheber: item.urheber, date: item.date
    });
    if (!privateAccessIsCurrent(context)) return;
    parliamentAssessments[id] = res.ok && res.json ? res.json : null;
  } catch (error) {
    if (privateAccessIsCurrent(context)) parliamentAssessments[id] = null;
  }
  if (privateAccessIsCurrent(context)) render();
}


function renderFeedbackActions(decision) {
  if (!decision?.id) return "";
  const feedbackState = decision.feedback || (decision.status === "ignored" ? "ignored" : decision.status === "snoozed" ? "snoozed" : decision.status === "done" ? "done" : decision.status === "relevant" ? "marked_relevant" : "");
  return `
    <div class="learning-actions inline-learning" aria-label="Helmut trainieren">
      <button class="${feedbackState === "marked_relevant" || feedbackState === "marked_important" ? "is-active" : ""}" type="button" data-feedback="relevant" data-feedback-id="${escapeHtml(decision.id)}">Relevant</button>
      <button class="${feedbackState === "snoozed" ? "is-active" : ""}" type="button" data-feedback="later" data-feedback-id="${escapeHtml(decision.id)}">Später</button>
      <button class="${feedbackState === "done" ? "is-active" : ""}" type="button" data-feedback="done" data-feedback-id="${escapeHtml(decision.id)}">Erledigt</button>
      <button class="${feedbackState === "ignored" ? "is-active" : ""}" type="button" data-feedback="ignored" data-feedback-id="${escapeHtml(decision.id)}">Nicht relevant</button>
    </div>
  `;
}

function renderHelmutView() {
  if (briefing?.prosaVorschau === true) return renderProsaEinordnung(briefing.prosaEinordnung);
  return helmutThinking
    ? renderUiPageHeader(timeGreeting((profile?.fullName || "").split(/\s+/)[0]), "Ihr Briefing. Was jetzt Ihre Aufmerksamkeit braucht.") + renderHelmutThinkingView()
    : renderHelmutStandView();
}

function renderHelmutThinkingView() {
  // App-Start / ruhiger Ladezustand: hier werden nur VORHANDENE Daten geladen —
  // KEIN Crawl, KEINE KI-Analyse. Deshalb kein "analysiert"-Text und keine
  // Prozess-Checkliste mehr (das war der alte dunkle Such-/Denk-Screen, der ein
  // falsches Prozessversprechen machte). Optik an den Premium-Refresh angelehnt,
  // aber ruhiger: nur der Ring + eine ehrliche Statuszeile, kein Fortschrittsbalken.
  return `
    <section class="helmut-refresh helmut-refresh--intro" aria-live="polite" aria-label="Aktueller Stand wird geladen">
      <div class="helmut-refresh-core"><span class="helmut-refresh-ring" aria-hidden="true"></span><span class="helmut-refresh-mark" aria-hidden="true">H</span></div>
      <p class="helmut-refresh-title">Aktueller Stand wird geladen</p>
    </section>
  `;
}

// --- Helmut-Referent: Icons (inline SVG, currentColor -> Status-Tokens) ---------
const HELMUT_ICON_BOLT = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M13 2 4 14h6l-1 8 9-12h-6z"/></svg>`;
const HELMUT_ICON_EYE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
const HELMUT_ICON_IGNORE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/></svg>`;
const HELMUT_ICON_STAR = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="m12 3 2.6 5.6 6 .6-4.5 4 1.3 6L12 16.9 6.6 19.2l1.3-6L3.4 9.2l6-.6z"/></svg>`;
const HELMUT_ICON_CLOCK = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
const HELMUT_ICON_SPARK = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8z"/></svg>`;
const HELMUT_ICON_X = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
const HELMUT_ICON_DOC = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M7 3h7l4 4v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4M9 13h6M9 17h6"/></svg>`;
const HELMUT_ICON_CHECK = `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>`;
const HELMUT_ICON_CHEVRON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;
const HELMUT_ICON_LIST = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M9 4h6a1 1 0 0 1 1 1v0a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v0a1 1 0 0 1 1-1z"/><path d="M8 5H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2"/><path d="M9 11h6M9 15h4"/></svg>`;
const HELMUT_ICON_CHAT = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l.9-4.4A8 8 0 1 1 21 12z"/></svg>`;
// Zielbild-Icons: Glühbirne (Empfehlung), Warndreieck (Risiko), Trend-Chart (Chance).
const HELMUT_ICON_BULB = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.8 10.6c.5.4.8 1 .8 1.6v.3h6v-.3c0-.6.3-1.2.8-1.6A6 6 0 0 0 12 3z"/></svg>`;
const HELMUT_ICON_WARN = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 2.5 20h19L12 3.5z"/><path d="M12 10v4.2"/><path d="M12 17.4v.1"/></svg>`;
const HELMUT_ICON_TREND = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M16 7h5v5"/></svg>`;

// ─────────────────────────────────────────────────────────────────────────
// V3 — Helmut Stabschefstand (renderHelmutStandView)
// Rendert AUSSCHLIESSLICH aus briefing.currentHelmutState. Keine berechneten
// Ersatztexte, keine politischen Fallbacks, keine hartkodierte Partei, keine
// Kostenwerte, keine Client-KI. Das Frontend formatiert/zeigt nur — es leitet
// keine politische Bedeutung neu ab. Fehlt ein Wert -> leer / neutraler Zustand.
// ─────────────────────────────────────────────────────────────────────────

// Reine Label-Zuordnungen (i18n der Enum-Tokens des V3-Motors — KEIN Inhalt).
const HSTAND_URGENCY_LABEL = { hoch: "Hohe Dringlichkeit", mittel: "Mittlere Dringlichkeit", niedrig: "Niedrige Dringlichkeit", keiner: "Keine akute Dringlichkeit" };
const HSTAND_LEVEL_LABEL = { low: "Niedrig", medium: "Mittel", high: "Hoch" };
// EINE zentrale, nachvollziehbare Anzeige-Zuordnung für die technischen
// Kommunikations-Enum-Tokens des V3-Motors (Kanal, Format, suggestedOutputs).
// Reine Präsentationslogik — KEINE politische Frontend-Logik, kein Inhalt: der
// Motor liefert die Tokens, hier bekommen sie nur einen verständlichen Namen,
// damit nie ein Rohwert wie „internalLine" oder „monitoringNote" sichtbar wird.
const HSTAND_COMM_LABEL = {
  // Kanäle
  press: "Presse", social: "Social Media", internal: "Intern", parliamentary: "Parlamentarisch",
  // Formate / mögliche Outputs
  statement: "Statement", pressRelease: "Pressemitteilung", qa: "Q&A", socialPost: "Social Post",
  internalLine: "Interne Linie", talkingPoints: "Talking Points", briefing: "Briefing",
  monitoringNote: "Monitoring-Notiz", speech: "Rede", interview: "Interview", newsletter: "Newsletter",
  // ehrliche Leerwerte -> nicht anzeigen
  none: "", unknown: ""
};

// Fallback für unbekannte camelCase-/snake_case-Tokens: nie einen Rohwert zeigen,
// sondern lesbar aufbrechen (z. B. „monitoringNote" -> „Monitoring Note"). Rein
// typografisch, erfindet keinen Inhalt.
function hstandHumanizeToken(tok) {
  const s = hstandText(tok);
  if (!s) return "";
  return s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());
}

// Anzeigename für ein Kommunikations-Token: erst zentrale Map, dann Humanize-Fallback.
function hstandCommLabel(token) {
  const key = String(token || "");
  if (Object.prototype.hasOwnProperty.call(HSTAND_COMM_LABEL, key)) return HSTAND_COMM_LABEL[key];
  return hstandHumanizeToken(key);
}
const HSTAND_PRIORITY_LABEL = { low: "Niedrig", medium: "Mittel", high: "Hoch" };
const HSTAND_STATUS_LABEL = {
  fresh: { label: "Aktuell", tone: "ok" },
  // Frischevertrag: kein belegtes heutiges Briefing -> ehrliche Ansage, kein
  // Rueckfall auf den Vortag (server: briefing.freshness.vertrag).
  nicht_aktuell: { label: "Briefing noch nicht aktuell", tone: "warn" },
  stale: { label: "Nicht aktuell", tone: "warn" },
  updating: { label: "Wird aktualisiert", tone: "muted" },
  empty: { label: "Kein belegter Stand", tone: "muted" },
  error: { label: "Stand nicht verfügbar", tone: "danger" }
};
const HSTAND_TYPE_LABEL = { daily: "Tagesbriefing", morning: "Morgenbriefing", midday: "Mittagsbriefing", evening: "Abendlage" };
// qualityStatus ist ehrlich eine VOLLSTÄNDIGKEITS-/FRISCHE-Angabe (alle vier
// Stabschef-Dimensionen befüllt und aktuell), KEINE Quellen-Belastbarkeit. Darum
// „Vollständig" statt „Belastbar" — das wäre inhaltlich zu stark (es sagt nichts
// über die Belastbarkeit der Quellen aus, nur über die Feld-Vollständigkeit).
const HSTAND_QUALITY = {
  valid: { tone: "ok", label: "Vollständig" },
  partial: { tone: "warn", label: "Teilweise" },
  stale: { tone: "warn", label: "Veraltet" },
  empty: { tone: "muted", label: "Offen" },
  error: { tone: "danger", label: "Fehler" }
};

function hstandText(v) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
}

// Zerlegt eine Empfehlung in einzelne Entscheidungssätze (Satzende + Großbuchstabe/
// Ziffer als neuer Anfang). REIN typografisch — kein Wort wird verändert oder neu
// erfunden. Ein einzelner (auch langer) Satz bleibt ein Element.
// Echter Zeitstempel -> ruhiges Datum/Uhrzeit (de-DE). Fehlt/ungueltig -> "" (keine Fake-Zeit).
// FRISCHEVERTRAG Punkt 6: Zeiten IMMER in Europe/Berlin (inkl. Sommerzeit) — nicht
// in der Zeitzone des Geraets. Ein Briefing, das in Berlin von gestern ist, darf auf
// einem Geraet in einer anderen Zone nicht als heute erscheinen (und umgekehrt).
function hstandWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    const tagesdatum = typeof iso === "string" && /^\d{4}-\d{2}-\d{2}$/.test(iso);
    return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "short", year: "numeric",
      ...(tagesdatum ? {} : { hour: "2-digit", minute: "2-digit" }) }).format(d);
  } catch { return ""; }
}

// „heute, 01:35 Uhr“ statt vollem Datum; ältere Tage behalten ihr Datum.
function uiErstelltZeit(iso) {
  const zeit = hstandWhen(iso);
  if (!zeit) return "";
  const tag = d => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const abstand = Math.round((Date.parse(tag(new Date())) - Date.parse(tag(new Date(iso)))) / 86400000);
  const uhr = (zeit.match(/\d{1,2}:\d{2}$/) || [""])[0];
  return uhr && abstand === 0 ? `heute, ${uhr} Uhr` : uhr && abstand === 1 ? `gestern, ${uhr} Uhr` : `${zeit}${uhr ? " Uhr" : ""}`;
}

function hstandContextChips(list, limit = 4) {
  const chips = (Array.isArray(list) ? list : []).map(hstandText).filter(Boolean);
  if (!chips.length) return "";
  return chips.slice(0, limit).map((c) => `<span class="hstand-chip hstand-chip--ctx">${escapeHtml(c)}</span>`).join("");
}

// Dringlichkeits-Chip — unbekannt/leer -> nichts (kein Ersatz, nicht dramatisieren).
function hstandUrgencyChip(urgency) {
  const u = String(urgency || "").toLowerCase();
  const label = HSTAND_URGENCY_LABEL[u];
  if (!label) return "";
  const tone = u === "hoch" ? "danger" : u === "mittel" ? "warn" : "muted";
  return `<span class="hstand-chip hstand-chip--${tone}"><span class="hstand-dot"></span>${escapeHtml(label)}</span>`;
}

// Risiko-/Chancenstufe — ruhig. unknown/leer -> weglassen (nicht dramatisieren).
function hstandLevelChip(level, kind) {
  const l = String(level || "").toLowerCase();
  const label = HSTAND_LEVEL_LABEL[l];
  if (!label) return "";
  let tone = "muted";
  if (l === "high") tone = kind === "chance" ? "chance" : "risk";
  else if (l === "medium") tone = "warn";
  const prefix = kind === "chance" ? "Chance" : "Risiko";
  return `<span class="hstand-level hstand-level--${tone}" title="${escapeAttribute(`${prefix}: ${label}`)}"><span class="hstand-dot"></span>${escapeHtml(label)}</span>`;
}

function hstandPriorityChip(p) {
  const v = String(p || "").toLowerCase();
  const label = HSTAND_PRIORITY_LABEL[v];
  if (!label) return ""; // unknown/leer -> nichts
  const tone = v === "high" ? "risk" : v === "medium" ? "warn" : "muted";
  return `<span class="hstand-prio hstand-prio--${tone}">${escapeHtml(label)}</span>`;
}

function hstandQuality(q, anlass) {
  if (q === "partial" && anlass?.beleg && anlass?.recommendation)
    return `<span class="hstand-q" title="Der Prüfauftrag ist belegt. Weitergehende fachliche Einordnung bleibt offen.">Belegter Prüfauftrag</span>`;
  const m = HSTAND_QUALITY[String(q || "").toLowerCase()] || HSTAND_QUALITY.empty;
  return `<span class="hstand-q"><span class="hstand-qdot hstand-qdot--${m.tone}"></span>${escapeHtml(m.label)}</span>`;
}

// Sektions-Überschrift: farbiges Icon-Badge + farbiges Label (Zielbild-Look).
// tone ∈ accent | risk | chance | comms | actions | muted -> färbt Badge + Label.
function hstandKicker(icon, label, tone) {
  const cls = tone ? ` hstand-kicker--${tone}` : "";
  return `<span class="hstand-kicker${cls}"><span class="hstand-kico">${icon}</span><span>${escapeHtml(label)}</span></span>`;
}

// --- Entry: der Stand oder ein ehrlicher Zustand ---------------------------
function renderHelmutStandView() {
  const state = briefing && briefing.currentHelmutState;
  if (!state || typeof state !== "object") return renderHstandUnavailable();
  if (state.status === "error" || state.errorState) return renderHstandStateCard(state, "error");
  if (state.status === "empty" || !state.primaryItem) return renderHstandStateCard(state, "empty");
  // Aufbau nach Claude Design: Hero (Titel, Kurzfassung, naechster Schritt, Meta,
  // „Ausfuehrlich lesen“) -> „Danach wichtig“ -> drei Spalten -> Quellen.
  // Alle Inhalte bleiben dieselben, belegten Bausteine; nur Anordnung und Gewichtung.
  // Kommunikation, Aufgaben, Kennzahlen und Mandatsprofil liegen auf allen Breiten unter einem ruhigen „Weitere Angaben“.
  const weitere = `${renderHstandComms(state)}${renderHstandActions(state)}<div class="ui-source-details ui-briefing-primary"><p class="ui-eyebrow">Einordnung und Quellen zum wichtigsten Vorgang</p>${renderBriefingEinstufung(state)}${renderHstandPrimary(state)}${renderBriefingHerkunft(state)}</div><div class="ui-hero-mandate">${renderUiMandateContext()}</div>`;
  const weitereBlock = `<details class="ui-source-evidence hstand-state-details ui-hero-weitere"><summary>Weitere Angaben</summary>${weitere}</details>`;
  const details = [
    `<div class="ui-briefing-context">${renderHstandRiskChance(state)}</div>`,
    weitereBlock
  ].join("");
  return `
    <section class="hstand" aria-label="Briefing – aktueller Stabschefstand">
      ${renderHstandHeader(state)}
      <div class="ui-briefing-liste">
        ${renderUiBriefingHero(state, details)}
        ${renderHstandStandKarten(briefingFolgeKandidaten(state), { folge: true })}
      </div>
      ${renderBriefingLageHinweis()}
      ${renderUiBriefingColumns(state)}
      ${renderHstandSources(state)}
    </section>`;
}

// Zeilen 02 und 03 des Briefings (Design 17.12.2026, Betreiberwunsch): die naechsten bereits bewerteten, belegten
// Briefing-Vorgaenge (Decision != Ignorieren, mit oeffnender Quelle), nach Score. Der Hauptvorgang steht als Zeile 01.
function briefingFolgeKandidaten(state) {
  const haupt = state && state.primaryItem;
  const hauptTitel = hstandText(haupt && (haupt.displayTitle || haupt.title));
  const gesehen = new Set([hauptTitel]);
  return ((briefing && Array.isArray(briefing.items)) ? briefing.items : [])
    .filter(item => item && item.decision !== "Ignorieren" && hasPreciseSource(item) && hstandHatInhalt(item))
    .sort((a, b) => (Number(b.finalScore) || 0) - (Number(a.finalScore) || 0))
    .filter(item => {
      const t = hstandText(item.displayTitle || item.title);
      if (!t || gesehen.has(t)) return false;
      gesehen.add(t);
      return true;
    })
    .slice(0, 2);
}

// Arbeitsteilung mit der Lage: das Briefing briefet den wichtigsten Vorgang als
// Text, die Lage fuehrt ALLE Vorgaenge mit Detail und Quellen. Deshalb hier keine
// zweite Kartenliste (die Vorgaenge waeren doppelt), sondern genau ein Verweis.
function renderBriefingLageHinweis() {
  const anzahl = (typeof lageVisibleVorgaenge === "function" ? lageVisibleVorgaenge(lageData()) : []).length;
  if (!anzahl) return "";
  const text = anzahl === 1 ? "Den Vorgang in der Lage öffnen"
    : `Alle ${anzahl} Vorgänge in der Lage`;
  return `<button type="button" class="ui-col-link ui-briefing-lage-link" data-view="lage" data-briefing-lage-hinweis>${escapeHtml(text)}${uiIcon("chevron")}</button>`;
}

// Ruhige Spalten unter „Danach wichtig“: Radar und Fuer dein Buero. Die Lage hat
// ihren eigenen Bereich (Verweis im Hauptvorgang). Nur mit echten, vorhandenen Daten.
function renderUiBriefingColumns(state) {
  const rs = briefing && briefing.currentRadarState;
  // Dieselbe geprüfte Anzeige wie im Radartab, keine historischen Rohzuordnungen.
  const radarSummary = (rs?.anzeige || rs)?.summary;
  const radarLine = rs && rs.available !== false && radarSummary ? radarSatzSchlicht([radarSummary.line1, radarSummary.line2].filter(Boolean).join(" ")) : "";
  const radar = radarLine ? `<section class="ui-col" aria-label="Radar">
      <p class="ui-col-kicker">${uiIcon("radar")}<span>Radar</span></p>
      <p>${escapeHtml(uiSieText(radarLine))}</p>
      <button type="button" class="ui-col-link" data-view="radar">Im Radar öffnen ${uiIcon("arrow")}</button>
    </section>` : "";
  const decision = briefingOfficeDecision();
  const formats = decision ? [recommendedOfficeFormat(decision).format] : [];
  const buero = formats.length ? `<section class="ui-col" aria-label="Für Ihr Büro">
      <p class="ui-col-kicker">${uiIcon("office")}<span>Für Ihr Büro</span></p>
      <h3>${formats.length === 1 ? "1 Vorbereitung" : `${formats.length} Vorbereitungen`}</h3>
      <ul class="ui-col-list">${formats.slice(0, 3).map((f) => `<li><strong>${escapeHtml(f.label)}</strong><span>${escapeHtml(officeCardStatus(decision, f))}</span></li>`).join("")}</ul>
      <button type="button" class="ui-col-link" data-view="office">Büro öffnen ${uiIcon("arrow")}</button>
    </section>` : "";
  const cols = radar + buero;
  return cols ? `<div class="ui-briefing-cols">${cols}</div>` : "";
}

function renderStrukturierterBriefingbeleg(beleg) {
  const original = hstandQuelleHref({ sourceUrl: beleg.terminOriginal.url });
  return original ? `<details class="ui-evidence-note"><summary>Amtlicher Terminbeleg</summary><p>${escapeHtml(beleg.text)}</p><a href="${escapeAttribute(original)}" target="_blank" rel="noopener noreferrer">Original der Tagesordnung öffnen ↗</a></details>` : "";
}

function renderUiBriefingHero(state, details = "") {
  const item = state.primaryItem;
  const title = hstandText(item.displayTitle) || hstandText(item.title);
  const recommendation = hstandText(state.recommendation);
  const why = hstandText(state.whyItMatters);
  const orientierung = state.tagesAnlass?.recommendation && state.tagesAnlass?.beleg;
  const stale = state.status === "stale" || state.staleState === true || state.datenstandVonHeute === false || state.frischeVertrag?.aktuell === false;
  const eyebrow = stale ? "Letzter Stand" : orientierung ? "Für Ihre Vorbereitung" : "Für Ihren Arbeitstag";
  const urgency = hstandUrgencyChip(state.urgency || item.urgency);
  const v = lageVorgangZumBriefing(item);
  const sub = !orientierung && v ? lageField(v.displaySummary) : "";
  const when = hstandText(item.zeitLabel) || hstandWhen(item.meldungAt);
  const chips = `${urgency}${hstandContextChips(item.contextChips, 2)}`;
  const vorspann = sub ? `<p class="ui-hero-sub">${escapeHtml(uiSieText(sub))}</p>` : "";
  const context = chips.trim() ? `<div class="hstand-chiprow">${chips}</div>` : "";
  // Übersicht zuerst: Die Zeile zeigt Titel und nächsten Schritt (sonst Quelle und Tag). Kurzfassung, Quelle
  // und volle Zeitangabe erscheinen erst nach dem Antippen.
  const quelleKurz = [uiQuellenKurzname(hstandText(item.sourceName)), when ? String(when).replace(/,?\s*\d{1,2}:\d{2}.*$/, "") : ""].filter(Boolean).join(" · ");
  const quelleZeile = quelleKurz ? `<p class="ui-hero-quelle">${escapeHtml(quelleKurz)}</p>` : "";
  const href = hstandQuelleHref(item);
  const original = href ? `<a class="ui-source-direct" href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">Originalquelle öffnen${item.sourceName ? ` · ${escapeHtml(item.sourceName)}` : ""} ↗</a>${renderSourceNotice(item, href)}${renderDipBeratungsstand(item, href)}` : "";
  const lageLink = briefingLageVerweis(item);
  const action = recommendation ? `<span class="ui-next-text"><span class="ui-next-label">Möglicher nächster Schritt</span><span class="ui-next-step">${escapeHtml(uiSieText(recommendation))}</span></span>` : "";
  // Der Knopf erscheint nur, wenn ein zugeordneter Entwurf bereitsteht; sonst steht der Grund unter „Weitere Angaben“.
  const officeButton = !orientierung && recommendation && briefingOfficeAvailable()
    ? `<button type="button" class="compact-button" data-briefing-office>Im Büro öffnen ${uiIcon("arrow")}</button>` : "";
  const evidence = orientierung?.terminOriginal ? renderStrukturierterBriefingbeleg(orientierung)
    : orientierung ? `<details class="ui-evidence-note"><summary>Beleg für die Vorbereitung</summary><blockquote>${escapeHtml(orientierung.text)}</blockquote><p>Gespeicherter Originalauszug; der Prüfauftrag ist eine Empfehlung.</p></details>`
    : '<p class="ui-evidence-note">Von KI erstellt. Bitte vor Verwendung prüfen.</p>';
  const whyPara = why ? `<p class="ui-recommendation-why"><strong>${recommendation ? "Warum das wichtig ist" : "Warum heute relevant"}<span class="ui-label-colon">:</span></strong> ${escapeHtml(uiSieText(why))}</p>` : "";
  const metaPara = when ? `<p class="ui-hero-meta"><span>${HELMUT_ICON_CLOCK}Quellenstand ${escapeHtml(when)}</span></p>` : "";
  // Zeile 01: Titel, naechster Schritt und „Ausfuehrlich lesen“. Kurzfassung, Begruendung, Originalquelle,
  // „Im Buero oeffnen“, Hinweis, Kontext, Lageverweis und Vertiefung liegen unter diesem einen Aufklapper.
  const extended = `${vorspann}${action ? quelleZeile : ""}${item.verfahrenshinweis ? `<p class="ui-evidence-note ui-hero-verfahren">${escapeHtml(item.verfahrenshinweis)}</p>` : ""}${whyPara}${original}${officeButton}${evidence}${details ? "" : `${metaPara}${context}<div class="ui-hero-mandate">${renderUiMandateContext()}</div>`}${lageLink}${details}`;
  return `<section class="ui-briefing-hero ${stale ? "is-stale" : ""}" aria-label="Wichtigster Vorgang" data-topic-title="${escapeAttribute(title)}">
    <div class="ui-hero-main"><span class="ui-eyebrow"><span class="ui-priority-dot" aria-hidden="true"></span>${eyebrow}</span>
      <h2>${escapeHtml(title)}</h2>
      ${action ? "" : quelleZeile}
    </div>
    ${action ? `<div class="ui-hero-next"><div class="ui-arrow-action">${action}</div></div>` : ""}
    <details class="ui-hero-details"><summary class="ui-hero-more"><span class="ui-more-closed">Ausführlich lesen</span><span class="ui-more-open">Weniger anzeigen</span>${uiIcon("arrow")}</summary><div class="ui-hero-details-body">${extended}</div></details>
  </section>`;
}

// Ehrliche Abdeckungszeile: GELIEFERT und VOLLSTAENDIG sind zwei Zahlen
// (Betreiberentscheidung 01.12.2026). Eine Quelle mit einzelnen Artikel-Fehlern
// hat geliefert; sie wird nicht mehr als "nicht bestaetigt" verschwiegen.
function hstandAbdeckungText(abrufabdeckung, quellenart = "Quellen") {
  const { geplant, bestaetigt, geliefert } = abrufabdeckung || {};
  if (!Number.isSafeInteger(geplant) || geplant <= 0) return "";
  if (Number.isSafeInteger(geliefert) && Number.isSafeInteger(bestaetigt)) {
    if (geliefert < geplant) return `${geliefert} von ${geplant} fälligen ${quellenart} haben geliefert (${bestaetigt} vollständig).`;
    if (bestaetigt < geplant) return `${geplant} von ${geplant} fälligen ${quellenart} haben geliefert; ${geplant - bestaetigt} mit Lücken.`;
    return "";
  }
  return Number.isSafeInteger(bestaetigt) && bestaetigt >= 0 && geplant > bestaetigt
    ? `${bestaetigt} von ${geplant} fälligen ${quellenart} sind zum Redaktionsschluss bestätigt.` : "";
}

// Genaue Leerbeschriftung (Betreiberentscheidung 01.12.2026): "Kein aktueller
// Stand" las sich wie "keine Daten". Zwei verschiedene Lagen, zwei Worte:
// Luecke (Daten da, Quellen unvollstaendig) vs. gar kein belegter Stand.
function hstandLeerLabel(state) {
  return state && state.emptyState && state.emptyState.kind === "gap"
    ? { label: "Stand unvollständig", tone: "muted" }
    : briefing?.reason === "tagespaket-fehlt" && !state?.emptyState?.kind ? { label: "Noch nicht erstellt", tone: "muted" }
      : { label: "Kein belegter Stand", tone: "muted" };
}

// Getrennte Kategorien (Betreiberentscheidung 23.12.2026): Briefing, Lage und Quellen einzeln benannt.
function briefingKategorienText() {
  const k = briefing?.paketStatus?.zustand === "teilweise" ? briefing.paketStatus.kategorien : null;
  if (!k) return "";
  return [["Briefing", k.briefing, "noch nicht vollständig"], ["Lage", k.lage, "noch nicht vollständig"], ["Quellen", k.quellen, "mit Lücken"]]
    .map(([name, wert, offen]) => `${name}: ${wert === "vollstaendig" ? "vollständig" : offen}`).join(" · ");
}

function briefingIstTeilfassung() {
  const paket = briefing?.paketStatus;
  return paket?.zustand === "teilweise" && paket.kategorien?.briefing !== "vollstaendig";
}

function renderHstandHeader(state, sammler) {
  // Der Frischevertrag ist die oberste Wahrheit im Kopf: ohne belegtes heutiges
  // Briefing steht dort "Briefing noch nicht aktuell" — nie "Aktuell", nie der
  // Slot-Name eines Tages, den es nicht gibt.
  const vertrag = state && state.frischeVertrag;
  const vertragOffen = Boolean(vertrag && vertrag.aktuell === false);
  const gepruefterBriefingstand = briefingTeilstandAbsaetze(state).length > 0;
  const vorlaeufig = gepruefterBriefingstand && briefing.vorlaeufigerBriefingstand.zustand === "vorlaeufig";
  const st = vorlaeufig ? { label: "Vorläufiger Stand", tone: "warn" } : vertragOffen
    ? HSTAND_STATUS_LABEL.nicht_aktuell
    : gepruefterBriefingstand ? { label: "Informationsbedarf", tone: "ok" }
    : lageEinordnungFehlt() ? { label: "Teilfassung", tone: "warn" }
    : hstandCurrentQuiet(state)
      ? { label: "Aktuell", tone: "ok" }
      : state && state.status === "empty" ? hstandLeerLabel(state)
        : (HSTAND_STATUS_LABEL[state.status] || HSTAND_STATUS_LABEL.empty);
  // Publikation, gespeicherter Morgenlauf und Abrufzeit sind verschiedene Dinge.
  // generatedAt/sourcesSummary.lastUpdated koennen beim Lesen/KO-Schreiben entstehen.
  // Sie ersetzen daher weder eine belegte Publikation noch den gespeicherten Lauf.
  const when = (state.primaryItem && state.primaryItem.zeitLabel)
    || hstandWhen(state.primaryItem && state.primaryItem.meldungAt);
  const created = uiErstelltZeit(vertrag?.lauf?.erzeugtAm);
  const fachabdeckung = state.versorgung?.informationsluecken;
  const pflichtabrufe = state.versorgung?.pflichtAbrufabdeckung;
  const luecken = Array.isArray(fachabdeckung) ? "" : pflichtabrufe ? hstandAbdeckungText(pflichtabrufe, "Pflichtquellen")
    : hstandAbdeckungText(state.versorgung?.abrufabdeckung);
  const artikelLuecken = state.versorgung?.version === 1 && state.versorgung.zustand === "offen"
    ? state.versorgung.artikelLuecken : null;
  const artikelHinweis = Number.isSafeInteger(artikelLuecken) && artikelLuecken > 0
    ? (artikelLuecken === 1 ? "1 Artikel aus den Pflichtquellen konnte nicht ausgewertet werden."
      : `${artikelLuecken} Artikel aus den Pflichtquellen konnten nicht ausgewertet werden.`) : "";
  const teilpaket = briefingIstTeilfassung();
  const belegterPruefauftrag = briefing?.paketStatus?.vollstaendig === true
    && state.versorgung?.zustand !== "offen" && state.versorgung?.zustand !== "unbekannt"
    && state.tagesAnlass?.beleg && state.tagesAnlass?.recommendation;
  const partial = state.qualityStatus === "partial" && !belegterPruefauftrag;
  const quellenHinweis = Array.isArray(fachabdeckung) && state.versorgung.zustand !== "kein-bekannter-rueckstand"
    ? fachabdeckung.length ? `Geprüfter Stand fehlt für ${fachabdeckung.join(", ")}.`
      // Nur einzelne Artikel ohne Ergebnis: der Artikelhinweis nennt sie bereits genau.
      : artikelHinweis ? "" : "Die Abdeckung der mandatsrelevanten Informationsbereiche ist nicht bestätigt."
    : "";
  const lageHinweis = lageEinordnungFehlt() ? "Die geprüfte Lageeinordnung fehlt in dieser Teilfassung." : "";
  // Abdeckung und Analysen stehen unter „Details“. Ohne konkreten Hinweis bleibt der allgemeine Teilstatus sichtbar.
  const partialLines = [luecken, artikelHinweis, lageHinweis].filter(Boolean);
  if (partial && !quellenHinweis && !partialLines.length) {
    partialLines.push("Nur teilweise vollständig – einige Angaben fehlen noch.");
  }
  // Design-Ruhe 17.12.2026: Auch die Liste der Bereiche ohne geprüften Stand steht unter „Details“
  // (derselbe Wortlaut, ein Tippen entfernt) statt als lange Textwand direkt unter dem Status.
  const zeitTeile = [
    // Eine Zeit genügt: wann die Ausgabe entstand. Der belegte Quellenstand steht unter „Weitere Angaben“;
    // fehlt er, bleibt das hier benannt.
    state.primaryItem && !when ? "Quellenstand nicht belegt" : "",
    gepruefterBriefingstand ? `${teilpaket ? "Teilfassung erstellt" : "Erstellt"}: ${uiErstelltZeit(briefing.vorlaeufigerBriefingstand.paketErzeugtAm)}`
      : created ? `${teilpaket ? "Teilfassung erstellt" : "Erstellt"}: ${created}`
        : briefing?.reason === "tagespaket-fehlt" ? ""
          : "Erstellungszeit des Briefings nicht belegt"
  ].filter(Boolean);
  // Nur am Handy: „nicht belegt“-Zeiten unter „Details“. Der Desktop zeigt alle Zeitangaben wie bisher in der Zeile.
  const kompaktKopf = compactCustomerLayout();
  const zeitTechnik = kompaktKopf ? zeitTeile.filter(t => /nicht belegt/.test(t)) : [];
  const timeLabel = (kompaktKopf ? zeitTeile.filter(t => !/nicht belegt/.test(t)) : zeitTeile).join(" · ");
  // Design 17.12.2026 („Briefing noch nicht aktuell“): nur der Status bleibt sichtbar; der Begründungssatz zur
  // Aktualität und die Erstellzeit stehen unter „Details“. Der Wortlaut bleibt unverändert, nur der Ort ändert sich.
  // Auch die vorläufige Ausgabe erklärt sich dort: Status, Kurzhinweis und Zeit nennen die Einschränkung schon offen.
  const frischeInDetails = vertragOffen || Boolean(vorlaeufig && quellenHinweis);
  const frischeHtml = frischeInDetails ? renderHstandFrische(state) : "";
  const zeitInDetails = vertragOffen && !vorlaeufig ? timeLabel : "";
  // Die Einschränkung selbst bleibt in einem kurzen Satz sichtbar; Bereichsnamen und Technik stehen unter „Details“.
  const kurzHinweis = !quellenHinweis ? (lageHinweis || "")
    : fachabdeckung.length ? `Zu ${fachabdeckung.length === 1 ? "einem" : fachabdeckung.length} Ihrer Bereiche fehlen noch geprüfte Informationen.`
      : "Ob alle Ihre Themen abgedeckt sind, ist noch nicht bestätigt.";
  const kurzTeilweise = !kurzHinweis && partial ? "Einige Angaben fehlen noch." : "";
  const detailLines = [...zeitTechnik, zeitInDetails, quellenHinweis, ...partialLines].filter(Boolean);
  const detailInner = `${frischeHtml}${detailLines.map(t => `<p class="hstand-partial">${HELMUT_ICON_EYE}<span>${escapeHtml(t)}</span></p>`).join("")}`;
  // Mit der Liste „Bisher bekannt“ sammelt die Zustandskarte die Kopf-Details in ihr einziges „Details“.
  if (sammler) sammler.html = detailInner;
  const statusDetails = !sammler && (detailLines.length || frischeHtml)
    ? `<details class="hstand-status-details"><summary>Details</summary>${detailInner}</details>` : "";
  return `
    ${renderUiPageHeader(timeGreeting((profile?.fullName || "").split(/\s+/)[0]), "Ihr Briefing. Was jetzt Ihre Aufmerksamkeit braucht.")}
    <div class="hstand-head ui-briefing-status">
        <div class="hstand-head-actions">
          <span class="hstand-status hstand-status--${st.tone}">${escapeHtml(st.label)}</span>
        </div>
      ${briefingKategorienText() ? `<p class="hstand-kurzhinweis" data-ui-briefing-kategorien>${escapeHtml(briefingKategorienText())}</p>` : ""}
      ${kurzHinweis || kurzTeilweise ? `<p class="hstand-kurzhinweis">${escapeHtml(kurzHinweis || kurzTeilweise)}</p>` : ""}
      ${timeLabel && !zeitInDetails ? `<p class="hstand-meta-line">${HELMUT_ICON_CLOCK}<span>${timeLabel.split(" · ").map(t => `<span class="hstand-zeit">${escapeHtml(t)}</span>`).join('<span class="hstand-zeit-trenner"> · </span>')}</span></p>` : ""}
      ${frischeInDetails ? "" : renderHstandFrische(state)}
      ${statusDetails}
    </div>`;
}

// Wichtigster Bereich: Mein Vorschlag (recommendation + urgency + contextChips).
function renderHstandWhy(state) {
  const why = hstandText(state.whyItMatters);
  if (!why) return "";
  const v = lageVorgangZumBriefing(state.primaryItem);
  const vergleich = s => String(s || "").replace(/\s+/g, " ").trim();
  if (v && [v.whyRelevant, v.summary?.warumWichtig].some(s => vergleich(s) === vergleich(why))) return "";
  return `
    <section class="hstand-card hstand-why" aria-label="Warum ist das wichtig">
      ${hstandKicker(HELMUT_ICON_EYE, "Warum ist das wichtig?", "accent")}
      <p class="hstand-body">${escapeHtml(uiSieText(why))}</p>
    </section>`;
}

// Einstufungen und Herkunft in Worten, unter „Weitere Angaben“: Risiko, Chance, Zeiten, KI-Hinweis, Büroentwurf.
function renderBriefingEinstufung(state) {
  const teile = [["Risiko", hstandLevelChip(state.riskLevel, "risk")], ["Chance", hstandLevelChip(state.opportunityLevel, "chance")]]
    .filter(([, chip]) => chip).map(([name, chip]) => `<span class="ui-einstufung">${name} ${chip}</span>`);
  return teile.length ? `<p class="ui-briefing-einstufung">${teile.join("")}</p>` : "";
}

function renderBriefingHerkunft(state) {
  const item = state.primaryItem || {};
  const orientierung = state.tagesAnlass?.recommendation && state.tagesAnlass?.beleg;
  const quelle = hstandText(item.zeitLabel) || hstandWhen(item.meldungAt);
  const erstellt = hstandWhen(state.frischeVertrag?.lauf?.erzeugtAm);
  const zeilen = [
    [quelle ? `Quellenstand: ${quelle}` : "", erstellt ? `${briefingIstTeilfassung() ? "Teilfassung" : "Briefing"} erstellt: ${erstellt}` : ""].filter(Boolean).join(" · "),
    orientierung ? "" : `${hstandText(state.recommendation) ? "KI-Empfehlung und Begründung" : "KI-Einordnung"}: Originalauszüge zu einzelnen Aussagen werden hier nicht mitgeliefert.`
  ].filter(Boolean).map(t => `<p class="ui-briefing-herkunft">${escapeHtml(t)}</p>`);
  const ohneEntwurf = hstandText(state.recommendation) && !orientierung && !briefingOfficeAvailable();
  return `${zeilen.join("")}${ohneEntwurf ? '<p id="ui-office-binding-hint" class="ui-briefing-herkunft">Kein eindeutig zugeordneter Büroentwurf verfügbar.</p>' : ""}`;
}

function briefingOfficeAvailable() {
  return Boolean(briefingOfficeDecision() && activeOfficeFormats().length);
}

function renderHstandRiskChance(state) {
  const risk = hstandText(state.riskOfNoAction);
  const chance = hstandText(state.opportunitySummary);
  const riskCard = risk ? `
    <section class="hstand-card hstand-split hstand-risk" aria-label="Wenn Sie nichts tun">
      ${hstandKicker(HELMUT_ICON_WARN, "Wenn Sie nichts tun", "risk")}
      <p class="hstand-body hstand-body--tight">${escapeHtml(uiSieText(risk))}</p>
    </section>` : "";
  const chanceCard = chance ? `
    <section class="hstand-card hstand-split hstand-chance" aria-label="Chance">
      ${hstandKicker(HELMUT_ICON_TREND, "Chance", "chance")}
      <p class="hstand-body hstand-body--tight">${escapeHtml(uiSieText(chance))}</p>
    </section>` : "";
  if (!riskCard && !chanceCard) return "";
  return `<div class="hstand-duo">${riskCard}${chanceCard}</div>`;
}

function renderHstandComms(state) {
  const c = (state.recommendedCommunication && typeof state.recommendedCommunication === "object") ? state.recommendedCommunication : {};
  const line = hstandText(c.communicationLine);
  // Enum-Tokens -> verständliche Anzeigenamen über die EINE zentrale Map (kein
  // technischer Rohwert wie „internalLine"/„monitoringNote" wird je sichtbar).
  const channel = hstandCommLabel(c.recommendedChannel);
  const format = hstandCommLabel(c.recommendedFormat);
  const outputs = (Array.isArray(c.suggestedOutputs) ? c.suggestedOutputs : []).map(hstandText).filter(Boolean);
  if (!line && !channel && !format && !outputs.length) return ""; // zurueckhaltend ausblenden
  // Klare empfohlene Linie: hervorgehobene "Empfohlen: <Format> · <Kanal>"-Zeile.
  const recParts = [];
  if (format) recParts.push(format);
  if (channel) recParts.push(channel);
  const recLine = recParts.length
    ? `<p class="hstand-comms-rec"><span class="hstand-comms-rec-k">Empfohlen</span><span class="hstand-comms-rec-v">${escapeHtml(recParts.join(" · "))}</span></p>`
    : "";
  const chips = outputs.slice(0, 5).map((o) => {
    const lbl = hstandCommLabel(o) || hstandText(o);
    return `<span class="hstand-chip hstand-chip--out">${escapeHtml(lbl)}</span>`;
  }).join("");
  return `
    <section class="hstand-card hstand-comms" aria-label="Empfohlene Kommunikation">
      ${hstandKicker(HELMUT_ICON_CHAT, "Empfohlene Kommunikation", "comms")}
      ${line ? `<p class="hstand-body">${escapeHtml(uiSieText(line))}</p>` : ""}
      ${recLine}
      ${chips ? `<div class="hstand-comms-formats"><span class="hstand-comms-formats-label">Formate</span><div class="hstand-chiprow hstand-chiprow--sm">${chips}</div></div>` : ""}
    </section>`;
}

function renderHstandActions(state) {
  const items = (Array.isArray(state.actionItems) ? state.actionItems : []).filter((a) => a && hstandText(a.title));
  if (!items.length) return "";
  // Übersicht: höchstens DREI klare Aufgaben. Nummer + Handlung + Frist/Priorität
  // dezent. Lange Beschreibungen werden NICHT gelöscht, sondern per Aufklappen
  // sekundär zugänglich gemacht (bleiben vollständig in der Datenstruktur).
  const rows = items.slice(0, 3).map((a, i) => {
    const desc = hstandText(a.description);
    const due = hstandText(a.dueHint);
    const prio = hstandPriorityChip(a.priority);
    const metaRow = (due || prio) ? `<div class="hstand-step-meta">${due ? `<span class="hstand-step-due">${HELMUT_ICON_CLOCK}${escapeHtml(uiSieText(due))}</span>` : ""}${prio}</div>` : "";
    const detail = desc
      ? `<details class="hstand-step-more"><summary>Details</summary><p class="hstand-step-desc">${escapeHtml(uiSieText(desc))}</p></details>`
      : "";
    return `
      <li class="hstand-step">
        <span class="hstand-step-num">${i + 1}</span>
        <div class="hstand-step-body">
          <p class="hstand-step-title">${escapeHtml(uiSieText(hstandText(a.title)))}</p>
          ${metaRow}
          ${detail}
        </div>
      </li>`;
  }).join("");
  return `
    <section class="hstand-card hstand-actions" aria-label="Was Sie jetzt tun sollten">
      ${hstandKicker(HELMUT_ICON_LIST, "Was Sie jetzt tun sollten", "actions")}
      <ol class="hstand-steps">${rows}</ol>
    </section>`;
}

// QUELLENPFLICHT (P0-Schliessungssprint 2026-08-22): oeffnender Quellen-Link eines
// Stand-Items — https, kein Google-Proxy, keine Herausgeber-Startseite. Der Server
// (briefingContract.oeffnendeHelmutQuelle) laesst Vorgaenge ohne solche Quelle gar
// nicht mehr in den Stand; leer nur bei zwischengespeicherten Alt-Payloads.
function hstandQuelleHref(item) {
  const url = item && item.sourceUrl;
  if (!url || !/^https:\/\//i.test(String(url))) return "";
  if (isGoogleArticleProxy(url) || isLikelyPublisherHomepage(url)) return "";
  return url;
}

function renderHstandPrimary(state) {
  const p = state.primaryItem;
  if (!p || typeof p !== "object") return "";
  const title = hstandText(p.displayTitle) || hstandText(p.title);
  if (!title) return "";
  const urgency = hstandUrgencyChip(p.urgency);
  // Beleg-Karte, kein Hauptscreen: nur die 2–3 wichtigsten Kontext-Chips.
  const chips = hstandContextChips(p.contextChips, 3);
  const count = Number(p.sourceCount);
  const when = hstandText(p.zeitLabel) || hstandWhen(p.meldungAt);
  const quelle = hstandQuelleHref(p);
  return `
    <section class="hstand-card hstand-primary" aria-label="Aktueller Vorgang">
      ${hstandKicker(HELMUT_ICON_DOC, "Aktueller Vorgang", "accent")}
      <h3 class="hstand-primary-title">${escapeHtml(title)}</h3>
      ${p.verfahrenshinweis ? `<p class="ui-evidence-note">${escapeHtml(p.verfahrenshinweis)}</p>` : ""}
      ${(urgency || chips) ? `<div class="hstand-chiprow">${urgency}${chips}</div>` : ""}
      <dl class="hstand-metrics">
        <div class="hstand-metric"><dt>Quellen</dt><dd>${Number.isFinite(count) && count > 0 ? count : "—"}</dd></div>
        <div class="hstand-metric"><dt><span class="hstand-mk-full">Quellenstand</span><span class="hstand-mk-short">Quelle</span></dt><dd>${when ? escapeHtml(when) : "Nicht belegt"}</dd></div>
        <div class="hstand-metric"><dt>Einordnung</dt><dd>${hstandQuality(p.qualityStatus, p.tagesAnlass || state.tagesAnlass)}</dd></div>
      </dl>
      ${quelle ? `<a class="hstand-quelle-link" href="${escapeAttribute(quelle)}" target="_blank" rel="noopener noreferrer">Quelle öffnen${p.sourceName ? ` · ${escapeHtml(p.sourceName)}` : ""}</a>` : ""}
      ${quelle ? renderSourceNotice(p, quelle) : ""}
      ${quelle ? renderDipBeratungsstand(p, quelle) : ""}
      ${briefingLageVerweis(p)}
    </section>`;
}

// FRISCHEVERTRAG — ehrliche Ansage im Kopf.
// Fehlt der heutige Lauf, ist er fehlgeschlagen oder sind die Daten zu alt, steht
// hier der Grund. Zusaetzlich: Teilausfaelle von Quellen und der ruhige Tag ohne
// neue Meldung (das ist AKTUELL, kein Fehler — und kein Anlass, alte Vorgaenge
// als neu auszugeben).
function renderHstandFrische(state) {
  const v = state && state.frischeVertrag;
  if (!v) return "";
  const zeilen = [];
  if (v.aktuell === false) {
    zeilen.push({ ton: "warn", text: `${v.grundText || "Für heute liegt noch kein aktuelles Briefing vor."} Es wird bewusst kein Briefing vom Vortag als heutiges angezeigt.` });
  } else if (v.ruhelage && !hstandCurrentQuiet(state)) {
    zeilen.push({ ton: "muted", text: hstandCurrentQuiet(state)
      ? "Keine neue Tagespriorität belegt. Das bedeutet keine Entwarnung; der vorhandene Sachstand bleibt relevant."
      : v.hinweis || "Heute liegt keine neue Meldung vor." });
  }
  if (v.quellen && v.quellen.hinweis) zeilen.push({ ton: "warn", text: v.quellen.hinweis });
  if (!zeilen.length) return "";
  return zeilen.map((z) => `<p class="hstand-frische hstand-frische--${z.ton}">${HELMUT_ICON_CLOCK}<span>${escapeHtml(uiSieText(z.text))}</span></p>`).join("");
}

function renderHstandSources(state) {
  const s = (state.sourcesSummary && typeof state.sourcesSummary === "object") ? state.sourcesSummary : {};
  const count = Number(s.sourceCount);
  // Der zusammengefasste Schreibstand belegt keine neue Publikation.
  const sourceTimes = [state.primaryItem, ...(Array.isArray(state.items) ? state.items : [])]
    .map(item => item?.meldungAt).filter(t => Number.isFinite(Date.parse(t)));
  const when = hstandWhen(sourceTimes.sort((a, b) => Date.parse(b) - Date.parse(a))[0]);
  const countLabel = Number.isFinite(count) && count > 0 ? `${count} ${count === 1 ? "Quelle" : "Quellen"}` : "Keine Quellen";
  return `
    <footer class="hstand-foot" aria-label="Quellen und Qualität">
      <span class="hstand-foot-cell">${escapeHtml(countLabel)}</span>
      ${when ? `<span class="hstand-foot-cell">Neueste Quelle: ${escapeHtml(when)}</span>` : ""}
      <span class="hstand-foot-cell">${hstandQuality(s.qualityStatus, state.tagesAnlass)}</span>
    </footer>`;
}

// Neutraler technischer Zustand (kein politischer Ersatzinhalt).
function renderHstandUnavailable() {
  return `
    <section class="hstand hstand--state" aria-label="Briefing">
      ${renderUiPageHeader(timeGreeting((profile?.fullName || "").split(/\s+/)[0]), "Ihr Briefing. Was jetzt Ihre Aufmerksamkeit braucht.")}
      <div class="hstand-state-card">
        <span class="hstand-state-mark" aria-hidden="true">H</span>
        <p class="hstand-state-title">Kein aktueller Stand verfügbar</p>
        <p class="hstand-state-sub">Sobald belastbare Vorgänge für Ihr Mandat vorliegen, erscheint hier Ihr Stabschefstand.</p>
      </div>
    </section>`;
}

// STOERUNGSWAHRHEIT (Audit-Fix 2026-07): technische Ausfälle, Budget-Stopp und
// Datenlücken dürfen NIE wie ein ruhiger Tag aussehen. Mappt den expliziten
// Leer-Grund des Briefing-Vertrags (briefing.reason) auf einen ehrlichen Zustand.
// "keine-treffer" bleibt bewusst unbehandelt — das IST der echte ruhige Tag.
function briefingDisruption() {
  if (!briefing || briefing.available !== false) return null;
  const reason = String(briefing.reason || "");
  if (reason === "store-error" || reason === "v3-store-disabled" || reason === "build-timeout" || reason === "build-error") {
    return {
      kind: "stoerung", error: true,
      title: "Daten derzeit nicht verfügbar",
      sub: "Gerade gibt es eine technische Störung, das ist kein ruhiger Tag. Bitte in einigen Minuten erneut öffnen."
    };
  }
  if (reason === "budget") {
    return {
      kind: "budget", error: false,
      title: "KI-Tageskontingent erreicht",
      sub: "Neue Auswertungen pausieren bis morgen früh. Bereits ausgewertete Vorgänge bleiben gültig."
    };
  }
  if (reason === "keine-vorgaenge") {
    return {
      kind: "datenluecke", error: true,
      title: "Keine ausgewerteten Vorgänge verfügbar",
      sub: "Die Datenbasis liefert gerade keine analysierten Vorgänge — vermutlich eine Datenlücke, kein ruhiger Nachrichtentag."
    };
  }
  return null;
}

// Datenfrische und Tagespriorität sind verschiedene Aussagen. Ein belegter
// heutiger Lauf darf ohne Tagesanlass einen vorhandenen Überblick zeigen.
// Störung, Rückstand oder ein fehlender Lauf werden dadurch nie hochgestuft.
function hstandCurrentQuiet(state) {
  return Boolean(state && state.status === "empty" && !state.primaryItem
    && !state.errorState && !state.staleState && state.datenstandVonHeute !== false
    && state.emptyState?.kind === "quiet" && state.frischeVertrag?.aktuell === true
    && briefing?.available !== false && !briefingDisruption());
}

function briefingTeilstandAbsaetze(state) {
  const marker = briefing?.vorlaeufigerBriefingstand, paket = briefing?.paketStatus,
    proof = briefing?.gespeicherterNachweis, data = briefing?.lageBriefing;
  const vorlaeufig = marker?.zustand === "vorlaeufig" && marker.quellenversorgung === "offen"
    && paket?.zustand === "teilweise" && paket.vollstaendig === false;
  const informativ = marker?.zustand === "informativ" && marker.quellenversorgung === "kein-bekannter-rueckstand"
    && paket?.zustand === "gespeichert" && paket.vollstaendig === true && marker.quittungGebunden === true;
  if ((!vorlaeufig && !informativ) || marker.version !== 1
    || !["offen", "kein-handlungsbedarf"].includes(marker.tagesprioritaet)
    || briefing.available !== true || state?.status !== "empty" || !["gap", "information"].includes(state.emptyState?.kind)
    || (informativ && (state.emptyState.kind !== "information" || marker.tagesprioritaet !== "kein-handlungsbedarf"))
    || state.primaryItem || state.primaryVorgangId || state.errorState || state.staleState
    || !profile?.id || profile.id !== activePoliticianId || state.profileId !== profile.id
    || (state.tenantId != null && state.tenantId !== profile.id)
    || state.versorgung?.zustand !== marker.quellenversorgung
    || (marker.quittungGebunden !== true && marker.quittungGebunden !== false)
    || paket.quittungGebunden !== marker.quittungGebunden
    || paket.tag !== marker.tag || proof?.auswahl !== "aktuell"
    || proof.erzeugtAm !== marker.paketErzeugtAm || !Number.isFinite(Date.parse(marker.paketErzeugtAm))
    || data?.teilstand || data?.qualitaet?.teilstand || !Array.isArray(marker.absaetze)
    || !marker.absaetze.length || !Array.isArray(data?.paragraphs) || marker.absaetze.length > data.paragraphs.length) return [];
  const berlinDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" });
  if ((marker.tagesprioritaet === "offen" && marker.absaetze.length !== data.paragraphs.length)
    || marker.tag !== berlinDay.format(new Date()) || marker.tag !== berlinDay.format(new Date(marker.paketErzeugtAm))
    || Date.parse(marker.paketErzeugtAm) > Date.now()) return [];
  const checked = lageGepruefteAbsaetze(data), result = [];
  let vorher = -1;
  for (const ref of marker.absaetze) {
    if (!ref || typeof ref !== "object" || Array.isArray(ref)
      || !Number.isSafeInteger(ref.index) || ref.index <= vorher
      || !Array.isArray(ref.vorgangIds) || !Array.isArray(ref.quellenIds)) return [];
    const p = data.paragraphs[ref.index];
    if (!checked.includes(p) || JSON.stringify(ref.vorgangIds) !== JSON.stringify(p.vorgangIds)
      || JSON.stringify(ref.quellenIds) !== JSON.stringify(p.sources.map(q => q.quelleId))
      || p.sources.some(q => !Number.isFinite(Date.parse(q.publishedAt)))) return [];
    vorher = ref.index;
    result.push(p);
  }
  return result;
}

function renderBriefingTeilstand(state) {
  const paragraphs = briefingTeilstandAbsaetze(state);
  if (!paragraphs.length) return "";
  // 07.12.2026: Die geprüften Einordnungen stehen offen im Briefing; seit dem Design-Review
  // bleibt der erste Absatz offen; Hinweise und weitere Einordnungen liegen unter „Mehr“. Die Bindung
  // (briefingTeilstandAbsaetze) bleibt unverändert streng.
  const absatz = p => `<article><p data-ui-briefing-absatz>${escapeHtml(p.text)}</p>
        <div class="vsheet-sources">${p.sources.map(vsheetSourceRow).join("")}</div></article>`;
  // Profilgebundene Lücken und eine unbestätigte Abdeckung stehen im Kopf.
  const vorlaeufig = briefing.vorlaeufigerBriefingstand.zustand === "vorlaeufig";
  const titel = vorlaeufig ? "Vorläufiger Briefingstand" : "Morgenbriefing";
  const versorgungshinweis = vorlaeufig && !Array.isArray(state.versorgung.informationsluecken)
    ? "Die Quellenversorgung ist noch unvollständig. " : "";
  const hinweise = `<p class="ui-evidence-note">${versorgungshinweis}Ein konkreter Handlungsbedarf ist derzeit nicht belegt.</p>
    ${briefing.vorlaeufigerBriefingstand.quittungGebunden === true ? "" : '<p class="ui-evidence-note">Für den heutigen Morgenlauf liegt noch keine Quittung vor. Gezeigt werden ausschließlich geprüfte Einordnungen aus dem gespeicherten Tagespaket.</p>'}`;
  // Ruhige Ansicht: erster geprüfter Absatz mit Quelle; Hinweise und weitere Einordnungen
  // liegen unter EINEM „Mehr“. Nichts entfällt; der Status „Vorläufiger Stand“ steht im Kopf.
  return `<section class="ui-lage-einordnung" data-ui-briefing-teilstand aria-label="${titel}">
    <h2>${titel}</h2>
    <div class="ui-briefing-teilstand-inhalt">${absatz(paragraphs[0])}</div>
    <details class="ui-teilstand-mehr"><summary><span class="ui-more-closed">Weiterlesen</span><span class="ui-more-open">Weniger anzeigen</span></summary>${hinweise}${paragraphs.slice(1).map(absatz).join("")}</details>
  </section>`;
}

// BELEGTER STAND, REDAKTIONELL (07.12.2026): Im Lückenzustand zeigt das Briefing
// die bereits geprüften Vorgänge direkt — Titel, Einordnung, Mandatsbezug und
// öffnende Quelle. Nur Vorgänge mit decision != "Ignorieren" und belegter Quelle;
// klar beschriftet als Stand, nicht als heutige Tagespriorität.
function hstandStandQuelle(item) {
  // Direkter Artikel-Link zuerst aus den belegten Quellen (Name + Datum), dann
  // als Rueckfall das Item selbst. `sourceHref` wendet dieselbe Direkt-Pruefung an
  // wie `hasPreciseSource` (kein Proxy, keine Herausgeber-Startseite).
  const quellen = [item && item.primarySource, ...((item && Array.isArray(item.sources)) ? item.sources : []), item].filter(Boolean);
  for (const q of quellen) {
    const href = sourceHref(q);
    if (!href) continue;
    // Nur ein echtes Publikationsdatum heißt „Veröffentlicht“; fehlt es, wird das
    // Abrufdatum als solches benannt (keine erfundene Veröffentlichung).
    const tag = q === item.primarySource && /^\d{4}-\d{2}-\d{2}$/.test(item.informationsQuelltag || "")
      ? item.informationsQuelltag.split("-").reverse().join(".") : "";
    const published = hstandWhen(q.publishedAt) || tag;
    return { href, quelle: q, name: hstandText(q.name) || hstandText(q.sourceName) || hstandText(item.sourceName), when: published || hstandWhen(q.retrievedAt), whenLabel: published ? "Veröffentlicht" : "Abgerufen" };
  }
  return null;
}

// Design-Ruhe 17.12.2026: Lange Titel und Zusammenfassungen werden in Listen an einer Wortgrenze gekürzt
// (nie mitten im Wort). Der volle Text bleibt erreichbar: im Detail bzw. als title-Attribut.
function uiKurzAnWortgrenze(text, max) {
  const t = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const abschnitt = t.slice(0, max + 1);
  const ende = abschnitt.lastIndexOf(" ");
  const basis = (ende > max * 0.5 ? abschnitt.slice(0, ende) : t.slice(0, max)).replace(/[\s,;:–-]+$/, "");
  return `${basis}…`;
}

// Übersichtszeilen nennen den Herausgeber ohne den technischen Abrufweg; der volle Name steht am Quellenlink.
function uiQuellenKurzname(name) {
  return String(name == null ? "" : name).replace(/\s+[—–-]\s+amtlicher RSS$/, "");
}

// Ein Eintrag nur aus Titel, Verfahrensart und Link hat aufgeklappt nichts zu sagen.
function hstandHatInhalt(item) {
  return Boolean(item && [item.summary, item.whyItMatters].some(hstandText));
}

// Reihenfolge der Stand-Karten: relevante neue Meldungen, dann der relevante Stand nach Bewertung.
// Der höchstbewertete relevante Vorgang gehört immer zu den drei sichtbaren Karten. Ohne relevante neue Meldung
// bekommt die beste neue Meldung unterhalb der Vorauswahl Platz drei; weitere füllen nur freie Plätze.
// Dieselbe Quelle mit demselben Text erscheint nur einmal.
function hstandStandAuswahl(items) {
  const neu = item => item.aktuellerInformationsbeleg === true;
  const gesehen = new Set();
  const belegt = (Array.isArray(items) ? items : [])
    .filter(item => item && (item.decision !== "Ignorieren" || neu(item)) && hasPreciseSource(item) && hstandHatInhalt(item))
    .sort((a, b) => Number(b.decision !== "Ignorieren") - Number(a.decision !== "Ignorieren")
      || Number(neu(b)) - Number(neu(a)) || (Number(b.finalScore) || 0) - (Number(a.finalScore) || 0))
    .filter(item => {
      const text = hstandText(item.summary), href = hstandStandQuelle(item)?.href;
      if (!text || !href) return true;
      const schluessel = JSON.stringify([href, text]);
      return !gesehen.has(schluessel) && Boolean(gesehen.add(schluessel));
    });
  const relevant = belegt.filter(item => item.decision !== "Ignorieren");
  const weitere = belegt.filter(item => item.decision === "Ignorieren");
  const hoechster = relevant.reduce((h, item, i) => (Number(item.finalScore) || 0) > (Number(relevant[h].finalScore) || 0) ? i : h, 0);
  if (hoechster > 2) relevant.splice(2, 0, relevant.splice(hoechster, 1)[0]);
  if (relevant.some(neu)) return [...relevant, ...weitere];
  return [...relevant.slice(0, 2), ...weitere.slice(0, 1), ...relevant.slice(2), ...weitere.slice(1)];
}

function renderHstandStandKarten(kandidaten, opts = {}) {
  const folge = opts.folge === true;
  // Ein Quellenhinweis ist eine Systemmeldung, kein politischer Vorgang: gleiche Belege, aber am Ende und leiser.
  const istHinweis = (item) => Boolean(item && (item.quellenhinweis === true || hstandText(item.displayTitle || item.title) === "Quellenhinweis"));
  const geordnet = (Array.isArray(kandidaten) ? kandidaten : []).slice(0, 3);
  const karten = [...geordnet.filter(i => !istHinweis(i)), ...geordnet.filter(istHinweis)].map((item) => {
    if (!item || typeof item !== "object") return "";
    const title = hstandText(item.displayTitle) || hstandText(item.title);
    if (!title) return "";
    const summary = hstandText(item.summary);
    // Wörtlicher Originaltext bleibt unverändert und in Absätzen; sonst steht hier die Zusammenfassung.
    const original = Array.isArray(item.originaltext) ? item.originaltext.map(hstandText).filter(Boolean) : [];
    const absaetze = original.length ? original : summary ? [uiSieText(summary)] : [];
    const why = hstandText(item.whyItMatters);
    // Design 17.12.2026: „Möglicher nächster Schritt“ wieder zeigen (nur aus dem belegten Feld, nie doppelt).
    const schrittRoh = folge ? hstandText(item.recommendedAction || item.recommendation) : "";
    const schritt = schrittRoh && schrittRoh !== why && schrittRoh !== summary ? schrittRoh : "";
    const verfahrenshinweis = hstandText(item.verfahrenshinweis);
    const quelle = hstandStandQuelle(item);
    // Ein belegter Sachstand ohne Tagesanlass trägt keine Dringlichkeitsstufe.
    // Kurzzeile: Quelle und Tag, ohne Uhrzeit (die volle Angabe steht im aufgeklappten Beleg).
    const quelleKurz = quelle ? [uiQuellenKurzname(quelle.name), quelle.when ? `${quelle.whenLabel === "Abgerufen" ? "abgerufen " : ""}${String(quelle.when).replace(/,?\s*\d{1,2}:\d{2}.*$/, "")}` : ""].filter(Boolean).map(t => `<span class="ui-kurzteil">${escapeHtml(t)}</span>`).join(" · ") : "";
    // Folge-Zeilen: ein Satz „Das heißt für Sie“, nur aus belegten Feldern (Begründung, sonst Empfehlung); sonst keine Zeile.
    const satzQuelle = folge ? (why || hstandText(item.recommendation)) : "";
    const satzKurz = satzQuelle ? uiKurzAnWortgrenze(uiSieText(satzQuelle), 110) : "";
    return `<article class="hstand-stand-item${istHinweis(item) ? " is-hinweis" : ""}" data-hstand-stand-item><details class="hstand-stand-details">
      <summary><h3 class="hstand-primary-title">${escapeHtml(title)}</h3>${satzKurz ? `<span class="hstand-stand-satz">${escapeHtml(satzKurz)}</span>` : ""}${quelleKurz && !istHinweis(item) ? `<span class="hstand-stand-sub">${quelleKurz}</span>` : ""}</summary>
      ${verfahrenshinweis ? `<p class="hstand-stand-meta">${escapeHtml(verfahrenshinweis)}</p>` : ""}
      ${absaetze.map((text, i) => `<p class="hstand-body${i ? " hstand-stand-why" : ""}">${escapeHtml(text)}</p>`).join("")}
      ${why ? `<p class="hstand-body hstand-stand-why"><span class="hstand-stand-why-label">Warum das wichtig ist</span>${escapeHtml(uiSieText(why))}</p>` : ""}
      ${schritt ? `<p class="hstand-body hstand-stand-why hstand-stand-schritt"><span class="hstand-stand-why-label">Möglicher nächster Schritt</span>${escapeHtml(uiSieText(schritt))}</p>` : ""}
      ${quelle ? `<a class="hstand-quelle-link" href="${escapeAttribute(quelle.href)}" target="_blank" rel="noopener noreferrer">Quelle öffnen${quelle.name ? ` · ${escapeHtml(quelle.name)}` : ""}</a>` : ""}
      ${quelle && quelle.when ? `<p class="hstand-stand-meta">${escapeHtml(quelle.whenLabel || "Abgerufen")}: ${escapeHtml(quelle.when)}</p>` : ""}
      ${quelle ? renderSourceNotice(quelle.quelle, quelle.href) : ""}
    </details></article>`;
  }).filter(Boolean);
  if (!karten.length) return "";
  if (folge) return `<section class="hstand-card hstand-stand hstand-folge" aria-label="Weitere Vorgänge" data-hstand-folge>
    <div class="hstand-stand-list">${karten.join("")}</div>
  </section>`;
  return `<section class="hstand-card hstand-stand" aria-label="Bisher bekannt" data-hstand-stand>
    ${hstandKicker(HELMUT_ICON_DOC, "Bisher bekannt", "accent")}
    <div class="hstand-stand-list">${karten.join("")}</div>
  </section>`;
}

function renderHstandStateCard(state, kind) {
  let isError = kind === "error";
  // Sprint 5 (additiv): unterscheidbarer Helmut-Leerzustand (gap/stale/quiet). Nur im
  // Nicht-Fehler-Fall; ohne emptyState (Flag aus) unveraendertes Alt-Verhalten.
  const es = !isError && state && state.emptyState && state.emptyState.kind ? state.emptyState : null;
  // Stoerungswahrheit: expliziter Ausfall-Grund schlaegt den generischen Leertext.
  const disruption = !isError && !es ? briefingDisruption() : null;
  if (disruption && disruption.error) isError = true;
  // Tagespaket fehlt (z. B. nach Mitternacht bis zum Morgenlauf): ehrlich "noch nicht erstellt",
  // nicht "keine Vorgänge". Kein Rückfall auf das gestrige Briefing (Frischevertrag); die Lage zeigt den Vortag.
  const paketFehlt = !isError && !es && !disruption && briefing?.reason === "tagespaket-fehlt";
  const title = disruption ? disruption.title
    : isError ? "Stand konnte nicht geladen werden"
    : paketFehlt ? "Das Briefing für heute ist noch nicht erstellt"
    : (es && es.headline ? es.headline : "Keine Tagespriorität belegt");
  const sub = disruption ? disruption.sub
    : isError
      ? "Die Auswertung ist derzeit nicht belastbar. Bitte später erneut prüfen."
      : paketFehlt ? (lageData()?.vomVortag ? "Die Lage von gestern bleibt bis dahin in der Lage einsehbar." : "Sobald es vorliegt, erscheint es hier.")
      : (es && es.detail ? es.detail : "Für Ihr Mandat liegen derzeit keine belastbaren Vorgänge vor.");
  const emptyKind = disruption ? disruption.kind : (es ? es.kind : "");
  // Ruhiger Tag: das Briefing bleibt ehrlich leer. Laufende Themen gehoeren in die
  // Lage; hier steht nur, wie viele es dort gibt, und ein Weg dorthin.
  const quiet = !isError && !disruption && hstandCurrentQuiet(state);
  const lageListe = (isError || disruption) ? [] : lageVisibleVorgaenge(lageData());
  const lageCount = lageListe.length;
  const information = !isError && !disruption && es?.kind === "information";
  const satz = disruption ? title
    : isError ? "Ihr Briefing ist gerade nicht verfügbar. Bitte später erneut öffnen."
    : quiet ? "Für heute liegt nichts Neues für Sie vor."
    : paketFehlt ? "Ihr Briefing für heute wird noch erstellt."
    : information ? "Belegte Informationen für Ihr Mandat"
    : (es && es.kind === "stale") ? "Ihr Briefing ist nicht mehr aktuell."
    : "Ihr Briefing für heute ist noch unvollständig.";
  const lageLine = quiet && lageCount
    ? `<p class="hstand-state-lage">${lageCount === 1 ? "In der Lage läuft 1 Thema weiter." : `In der Lage laufen ${lageCount} Themen weiter.`}</p>` : "";
  // STAND STATT LEER (Betreiberentscheidung 01.12.2026): Auch im Lueckenzustand
  // nennt das Briefing den vorhandenen Stand und verweist auf die Lage. Nur
  // belegte Vorgaenge mit Quelle; klar als Stand, nicht als "neu heute".
  // 04.12.2026: Zuerst die bereits bewerteten, relevanten Briefing-Vorgaenge
  // nennen (Decision != Ignorieren, mit oeffnender Quelle). Die Lage-Liste ist
  // nur Rueckfall — sie enthaelt auch fachfremde Karten und ist keine Auswahl.
  const hatSachstand = !isError && !disruption && !quiet && ["gap", "information", "stale"].includes(es?.kind);
  const standKandidaten = hatSachstand ? hstandStandAuswahl(briefing && briefing.items) : [];
  const standThemen = hatSachstand
    ? (standKandidaten.length ? standKandidaten : lageListe).slice(0, 3)
      .map(v => lageField(v.displayTitle) || lageField(v.display_title) || lageDisplayHeadline(v.title)).filter(Boolean)
    : [];
  const standCount = standKandidaten.length || lageCount;
  const themenText = standThemen.map(t => `„${escapeHtml(t)}“`).join(", ");
  // Mit eigenen Stand-Karten nennt die Zeile nur die Zahl; die Titel stehen
  // direkt darunter. Der Lage-Rueckfall behaelt die alte Titelzeile.
  const standLine = standKandidaten.length
    ? `<p class="hstand-state-lage">${standCount === 1
      ? "1 belegter relevanter Vorgang mit Quellennachweis; eine heutige Tagespriorität ist daraus nicht ableitbar."
      : `${standCount} belegte relevante Vorgänge mit Quellennachweis; eine heutige Tagespriorität ist daraus nicht ableitbar.`}</p>`
    : standThemen.length
      ? `<p class="hstand-state-lage">In der Lage ${lageCount === 1 ? "steht 1 Thema" : `stehen ${lageCount} Themen`}${standCount > standThemen.length ? `, u. a. ${themenText}` : `: ${themenText}`}.</p>`
      : "";
  const standKarten = standKandidaten.slice(0, 3);
  // Alle Angaben zum Stand liegen in genau einem Aufklapper der Zustandskarte (alle Breiten).
  const kopfAngaben = { html: "" };
  const mitListe = standKarten.length > 0;
  // Design 17.12.2026 (Handy, mit Stand-Liste): kurzer Link direkt unter der Liste statt des langen Satzes.
  const lageButton = lageCount
    ? `<button class="secondary-button compact-button" type="button" data-view="briefing">${mitListe ? `${lageCount === 1 ? "Den Vorgang in der Lage öffnen" : `Alle ${lageCount} Vorgänge in der Lage`}${uiIcon("chevron")}` : quiet ? "Zur Lage" : paketFehlt && lageData()?.vomVortag ? "Lage von gestern öffnen" : "Vorhandene Vorgänge in der Lage öffnen"}</button>` : "";
  const kopf = renderHstandHeader(state, kopfAngaben);
  const teilstand = !isError ? renderBriefingTeilstand(state) : "";
  const standListe = renderHstandStandKarten(standKarten);
  const absatz = text => text ? `<p class="hstand-state-sub">${escapeHtml(uiSieText(text))}</p>` : "";
  // Der Grund steht direkt unter dem Satz; Zusatzangaben liegen unter „Details“.
  const grund = quiet ? "Das ist keine Entwarnung." : sub;
  // Der allgemeine Fehlersatz nennt Zustand und nächsten Schritt bereits; der Rest steht unter „Details“.
  const allgemeinerFehler = isError && !disruption;
  const zusatz = quiet ? "Keine neue Tagespriorität" : paketFehlt ? "" : title;
  const zusatzAbsatz = zusatz !== satz ? absatz(zusatz) : "";
  const detailInhalt = mitListe ? kopfAngaben.html + absatz(satz) + zusatzAbsatz + absatz(grund) + standLine
    : kopfAngaben.html + zusatzAbsatz + (quiet || allgemeinerFehler ? absatz(sub) : "") + standLine;
  return `
    <section class="hstand hstand--state" aria-label="Briefing">
      ${kopf}
      ${standListe}
      ${teilstand}
      <div class="hstand-state-card${mitListe ? " hstand-state-card--fuss" : ""}${isError ? " hstand-state-card--error" : ""}${quiet ? " hstand-state-card--quiet" : ""}"${emptyKind ? ` data-empty-kind="${escapeAttribute(emptyKind)}"` : ""}>
        <span class="hstand-state-mark" aria-hidden="true">${isError ? "!" : "H"}</span>
        ${mitListe ? lageButton : `<p class="hstand-state-title">${escapeHtml(uiSieText(satz))}</p>${allgemeinerFehler ? "" : absatz(grund)}`}
        ${lageLine}${mitListe ? "" : lageButton}
        ${detailInhalt ? `<details class="ui-source-evidence hstand-state-details"><summary>${mitListe && !quiet ? "Was noch fehlt" : "Details"}</summary>${detailInhalt}</details>` : ""}
      </div>
    </section>`;
}

const HELMUT_BUCKET_LABEL = { handeln: "Handeln", beobachten: "Beobachten", ignorieren: "Ignorieren" };

// Priorität -> die drei Referent-Kategorien der Zielvision.
function helmutStatusBucket(priorityType) {
  if (priorityType === "ignore") return "ignorieren";
  if (priorityType === "watch" || priorityType === "chance") return "beobachten";
  return "handeln"; // risk, action
}

function helmutDeckWhy(card) {
  return polishReferentText(card.whyItMatters || card.personalRelevanceExplanation || "") || "";
}

function helmutDeckRisk(card) {
  return polishReferentText(card.risk || card.inaction || card.consequenceIfIgnored || "") || "";
}

function helmutDeckTime(card) {
  const raw = String(card.estimatedTime || "").replace(/\s*Min\.?$/i, "").trim();
  if (!raw || /undefined|null|NaN/i.test(raw)) return "";
  return `Ca. ${raw} Minuten`;
}

// Vertrauensscore in Prozent, nur wenn belastbare Daten vorliegen (sonst null).
function helmutConfidencePercent(card) {
  const raw = Number(card.finalScore ?? card.totalScore ?? card.relevanceScore);
  if (Number.isFinite(raw) && raw > 0) return Math.max(1, Math.min(100, Math.round(raw)));
  const word = String(card.confidence || "").toLowerCase();
  if (word === "high" || word === "hoch") return 85;
  if (word === "medium" || word === "mittel") return 65;
  if (word === "low" || word === "niedrig") return 45;
  return null;
}

function helmutNowHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

// Drei große runde Action-Buttons. Entscheidung NUR hierüber (nie per Swipe).
function renderDeckActions(card) {
  const id = escapeAttribute(card.id);
  return `
    <div class="helmut-deck-actions" role="group" aria-label="Entscheidung treffen">
      <button class="helmut-action-btn ignore" type="button" data-deck-decide="${id}" data-deck-action="ignore">
        <span class="helmut-action-ico" aria-hidden="true">${HELMUT_ICON_X}</span>
        <span class="helmut-action-label">Ignorieren</span>
      </button>
      <button class="helmut-action-btn draft" type="button" data-deck-decide="${id}" data-deck-action="draft">
        <span class="helmut-action-ico" aria-hidden="true">${HELMUT_ICON_DOC}</span>
        <span class="helmut-action-label">Entwurf<br>erstellen</span>
      </button>
      <button class="helmut-action-btn watch" type="button" data-deck-decide="${id}" data-deck-action="watch">
        <span class="helmut-action-ico" aria-hidden="true">${HELMUT_ICON_EYE}</span>
        <span class="helmut-action-label">Beobachten</span>
      </button>
    </div>`;
}

// Weitere Briefings: ALLE übrigen (helmutBriefings ohne Deck) als kompakte Zeilen.
// Jede Zeile öffnet via data-detail die volle Empfehlung (Quelle/Zeit/Öffnen).
// Ruhiger Premium-Highlight: dezenter Ring + Glow + sanfte Aufhellung, danach
// automatisch zurück. Kein Blinken. Rein über CSS-Animation (transform/box-shadow).
function helmutScrollHighlight(el) {
  if (!el) return;
  try { el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch { el.scrollIntoView(); }
  el.classList.remove("helmut-highlight");
  void el.offsetWidth; // Reflow erzwingen -> Animation startet neu
  el.classList.add("helmut-highlight");
  window.setTimeout(() => el.classList.remove("helmut-highlight"), 2100);
}

// Springt zum ersten Element des Buckets: bevorzugt die Deck-Karte (Karussell auf
// den Index setzen), sonst die passende Zeile in „Weitere Briefings".
function helmutJumpToBucket(bucket) {
  const deckIdx = helmutDeck.findIndex((d) => helmutStatusBucket(d.priorityType || "watch") === bucket);
  if (deckIdx >= 0) {
    helmutCarouselIndex = deckIdx;
    patchCarousel(); // bindet den Teilbaum selbst — kein globales Re-Bind
    window.requestAnimationFrame(() => {
      const wrap = app.querySelector("#helmutCarousel");
      helmutScrollHighlight((wrap && wrap.querySelector(".helmut-deck-card")) || wrap);
    });
    return;
  }
  const deckIds = new Set(helmutDeck.map((d) => d.id));
  const rest = helmutBriefings.filter((d) => !deckIds.has(d.id));
  const restIdx = rest.findIndex((d) => helmutStatusBucket(d.priorityType || "watch") === bucket);
  if (restIdx < 0) return;
  const rows = app.querySelectorAll(".helmut-list .helmut-list-row");
  const row = rows[restIdx];
  if (row) helmutScrollHighlight(row);
}

const CAROUSEL_FILTERS = [
  { key: "Alle",       label: "Alle" },
  { key: "risk",      label: "Risiko" },
  { key: "chance",    label: "Chance" },
  { key: "action",    label: "Aktion" },
  { key: "watch",     label: "Beobachten" }
];

// Das Deck ist das kuratierte Fokus-Set (helmutDeck). Kategorie-Filter der alten
// Carousel-Ansicht entfällt bewusst — die Zielvision hat keine Filter-Chips.
function filteredCarouselItems() {
  return helmutDeck;
}

// Eine große Entscheidungs-Card im Fokus. Swipe/Pfeile blättern nur; entschieden
// wird ausschließlich über die drei Buttons (data-deck-decide).
function renderCarouselInner() {
  const items = filteredCarouselItems();
  if (!items.length) return "";
  const safeIndex = Math.min(helmutCarouselIndex, Math.max(0, items.length - 1));
  const card = items[safeIndex];
  const bucket = helmutStatusBucket(card.priorityType || "watch");
  const why = uiSieText(helmutDeckWhy(card));
  const risk = uiSieText(helmutDeckRisk(card));
  const time = helmutDeckTime(card);
  const pct = helmutConfidencePercent(card);
  const subtitle = card.summary && card.summary !== why ? compactText(card.summary, 80) : "";
  const leaving = helmutDeckLeavingId === card.id ? " is-leaving" : "";
  const dots = items.length > 1 ? `
    <div class="helmut-carousel-dots" aria-hidden="true">
      ${items.map((_, i) => `<span class="helmut-carousel-dot ${i === safeIndex ? "active" : ""}"></span>`).join("")}
    </div>` : "";
  const nav = items.length > 1 ? `
    <div class="helmut-carousel-nav">
      <button class="helmut-carousel-arrow" type="button" data-carousel-prev ${safeIndex === 0 ? "disabled" : ""} aria-label="Vorheriges Thema">←</button>
      <button class="helmut-carousel-arrow" type="button" data-carousel-next ${safeIndex === items.length - 1 ? "disabled" : ""} aria-label="Nächstes Thema">→</button>
    </div>` : "";
  return `
    <div class="helmut-deck-track" data-carousel-touch>
      <article class="helmut-deck-card ${escapeAttribute(bucket)}${leaving}">
        <div class="helmut-deck-card-head">
          <span class="helmut-deck-progress">${safeIndex + 1} von ${items.length}</span>
          <span class="helmut-deck-badge ${escapeAttribute(bucket)}">${escapeHtml(HELMUT_BUCKET_LABEL[bucket])}</span>
          <button class="helmut-deck-star" type="button" data-detail="${escapeAttribute(card.id)}" aria-label="Empfehlung öffnen">${HELMUT_ICON_STAR}</button>
        </div>
        <h3 class="helmut-deck-title">${escapeHtml(card.title || "Thema")}</h3>
        ${subtitle ? `<p class="helmut-deck-subtitle">${escapeHtml(subtitle)}</p>` : ""}
        <dl class="helmut-deck-bullets">
          ${why ? `<div><dt><span class="helmut-bullet-ico">${HELMUT_ICON_STAR}</span>Warum betrifft Sie das?</dt><dd>${escapeHtml(why)}</dd></div>` : ""}
          ${risk ? `<div><dt><span class="helmut-bullet-ico">${HELMUT_ICON_STAR}</span>Risiko bei Nichtreaktion</dt><dd>${escapeHtml(risk)}</dd></div>` : ""}
          ${time ? `<div class="helmut-deck-line"><dt><span class="helmut-bullet-ico">${HELMUT_ICON_CLOCK}</span>Zeitaufwand</dt><dd>${escapeHtml(time)}</dd></div>` : ""}
          ${pct != null ? `<div class="helmut-deck-line helmut-deck-score"><dt><span class="helmut-bullet-ico">${HELMUT_ICON_SPARK}</span>Vertrauensscore</dt><dd><span class="helmut-score-bar"><span class="helmut-score-fill" style="width:${pct}%"></span></span><span class="helmut-score-val">${pct} %</span></dd></div>` : ""}
        </dl>
        ${renderDeckActions(card)}
      </article>
    </div>
    <p class="helmut-deck-hint">Wischen Sie nach links, um sich in Ruhe das nächste Thema anzusehen.</p>
    ${dots}
    ${nav}`;
}

function patchCarousel() {
  const wrap = app.querySelector("#helmutCarousel");
  if (!wrap) return;
  wrap.innerHTML = renderCarouselInner();
  // NUR den ersetzten Teilbaum binden. Ein globales bindActions() nach einem
  // Teil-Patch würde allen NICHT ersetzten Elementen (Burger-Menü, Navigation,
  // Aufklapper, Feedback) bei jeder Karussell-Interaktion einen weiteren
  // Listener anhängen — Aktionen feuerten dann doppelt/n-fach (Audit-Fix 2026-07).
  // bindDeckDecide gehört dazu: die drei Entscheidungs-Buttons liegen IM
  // ersetzten Teilbaum und wären sonst nach der ersten Interaktion tot.
  bindCarousel(wrap);
  bindDetailOpen(wrap);
  bindDeckDecide(wrap);
}

// Öffnet die Detailansicht einer Entscheidung. Gescopt bindbar, damit Teil-Patches
// (patchCarousel) nur ihre eigenen neuen Knoten binden und render()/bindActions()
// weiterhin den Gesamtbaum abdeckt.
function bindDetailOpen(root) {
  (root || app).querySelectorAll("[data-detail]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedDecisionId = button.dataset.detail;
      detailOriginView = currentView === "detail" ? detailOriginView : currentView;
      currentView = "detail";
      navOpen = false;
      updatesOpen = false;
      const decision = selectedDecision();
      logDecisionInteraction("detail_opened", decision);
      render();
    });
  });
}

// Gescopt bindbar (wie bindDetailOpen): patchCarousel ersetzt den Karussell-
// Teilbaum INKLUSIVE der drei Entscheidungs-Buttons — ohne Re-Bind im neuen
// Teilbaum wären die Buttons nach der ersten Filter-/Pfeil-/Swipe-Interaktion
// tot (Review-Befund zur Doppelbindungs-Härtung aus Sprint 1).
function bindDeckDecide(root) {
  (root || app).querySelectorAll("[data-deck-decide]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.deckDecide;
      const action = button.dataset.deckAction || "watch";
      const card = helmutDeck.find((entry) => entry.id === id);
      if (!card || helmutDeckLeavingId) return;
      const labelMap = { ignore: "Ignoriert", draft: "Entwurf erstellen", watch: "Beobachten" };
      const logMap = { ignore: "ignored", draft: "draft", watch: "watch" };
      if (action === "draft" && !previewMode) {
        fetchWithTimeout(`/api/tasks?${apiScopeQuery()}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: card.title,
            description: compactText(chiefRecommendationText(card), 220),
            priority: "high",
            assignee: "Büro",
            status: "open"
          })
        }).then((res) => (res && res.ok ? res.json() : null))
          .then((data) => { if (data && data.task) tasks = [data.task, ...tasks]; })
          .catch(() => {});
      }
      card.status = action === "ignore" ? "ignored" : action === "draft" ? "drafting" : "watching";
      if (!helmutDecidedIds.has(id)) { helmutDecidedIds.add(id); helmutDecisionsMade += 1; }
      helmutLastDecision = { title: card.title, actionLabel: labelMap[action] || "Beobachten", time: helmutNowHHMM() };
      logDecisionInteraction(logMap[action] || "watch", card);
      helmutDeckLeavingId = id;
      patchCarousel();
      window.setTimeout(() => {
        helmutDeckLeavingId = "";
        helmutCarouselIndex = Math.min(Math.max(0, helmutDeck.length - 1), helmutCarouselIndex + 1);
        render();
      }, 280);
    });
  });
}

function bindCarousel(root) {
  root = root || app.querySelector("#helmutCarousel");
  if (!root) return;

  root.querySelectorAll("[data-carousel-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      helmutCarouselFilter = btn.dataset.carouselFilter;
      helmutCarouselIndex = 0;
      patchCarousel(); // bindet den Teilbaum selbst — kein globales Re-Bind
    });
  });

  const prevBtn = root.querySelector("[data-carousel-prev]");
  const nextBtn = root.querySelector("[data-carousel-next]");
  const items = filteredCarouselItems();

  if (prevBtn) {
    prevBtn.addEventListener("click", () => {
      helmutCarouselIndex = Math.max(0, helmutCarouselIndex - 1);
      patchCarousel(); // bindet den Teilbaum selbst — kein globales Re-Bind
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener("click", () => {
      helmutCarouselIndex = Math.min(items.length - 1, helmutCarouselIndex + 1);
      patchCarousel(); // bindet den Teilbaum selbst — kein globales Re-Bind
    });
  }

  const track = root.querySelector("[data-carousel-touch]");
  if (track) {
    let touchStartX = 0;
    track.addEventListener("touchstart", (e) => { touchStartX = e.touches[0].clientX; }, { passive: true });
    track.addEventListener("touchend", (e) => {
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(dx) < 40) return;
      const count = filteredCarouselItems().length;
      if (dx < 0) helmutCarouselIndex = Math.min(count - 1, helmutCarouselIndex + 1);
      else helmutCarouselIndex = Math.max(0, helmutCarouselIndex - 1);
      patchCarousel(); // bindet den Teilbaum selbst — kein globales Re-Bind
    }, { passive: true });
  }
}

function compactText(value, maxLength = 140) {
  const text = twoSentenceSummary(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength - 1).replace(/\s+\S*$/, "");
  return `${sliced || text.slice(0, maxLength - 1)}...`;
}

function meetingPreparations() {
  // Nur ECHTE Termine aus dem Mandatsprofil. Keine erfundenen Fallback-Termine:
  // ist nichts hinterlegt, bleibt die Liste leer und der Render zeigt den
  // Empty-State ("Noch keine Termine im Mandatsprofil.").
  return asTextList(profile?.upcomingAppointments)
    .map(parseAppointmentText)
    .filter(isRelevantMeetingDate)
    .map((meeting, index) => prepareMeeting(meeting, index))
    .sort((a, b) => new Date(a.datum || 0) - new Date(b.datum || 0));
}

function isRelevantMeetingDate(meeting) {
  const date = new Date(meeting?.datum || "");
  if (Number.isNaN(date.getTime())) return true;
  return date.getTime() >= Date.now() - 12 * 60 * 60 * 1000;
}

function parseAppointmentText(value, index = 0) {
  const text = String(value || "").trim();
  const parts = text.split(/\s*[|;]\s*/).filter(Boolean);
  return {
    id: `meeting-profile-${index}-${slugify(text).slice(0, 36)}`,
    terminTitel: parts[0] || text || "Politischer Termin",
    datum: parts[1] || nextWeekdayIso(index + 1),
    uhrzeit: parts[2] || "10:00",
    teilnehmer: parts[3] || "",
    organisation: parts[4] || "",
    thema: parts[5] || parts[0] || text,
    notizenVomBüro: parts.slice(6).join(" · ")
  };
}

// Bewusst leer: Es werden KEINE erfundenen Termine mehr erzeugt. Echte Termine
// kommen ausschließlich aus profile.upcomingAppointments (siehe meetingPreparations).
function fallbackMeetings() {
  return [];
}

function prepareMeeting(input, index = 0) {
  const topic = input.thema || input.terminTitel || "den Termin";
  const sourceDecision = decisions.find((decision) => textHasTopic(decision, topic)) || decisions[0] || {};
  const context = sourceDecision.title ? `Aktuelle Lage: ${sourceDecision.title}. ${sourceDecision.summary || ""}` : "Aktuelle Lage aus Mandatsprofil und laufenden Quellen prüfen.";
  const committee = profile?.committee || profile?.committees?.[0] || "Arbeit und Soziales";
  const coreLine = meetingCoreLine(input, sourceDecision);
  return {
    ...input,
    id: input.id || `meeting-${index}-${slugify(input.terminTitel || topic)}`,
    kurzbriefing: `Dieser Termin ist relevant, weil er direkt an Ihren Ausschuss ${committee} und Ihre Schwerpunkte ${topProfileTopicsForView().slice(0, 3).join(", ")} anschließt.`,
    kernlinie: coreLine,
    entscheidungsfrage: meetingDecisionQuestion(input, sourceDecision),
    politischerKontext: context,
    aktuelleLage: context,
    relevantDecision: sourceDecision?.title ? sourceDecision : null,
    moeglicheInteressenDerGegenseite: opponentInterestForMeeting(input),
    empfohleneGespraechspunkte: meetingTalkingPoints(input, sourceDecision),
    kritischeFragen: meetingCriticalQuestions(input, sourceDecision),
    chancen: meetingChances(input, sourceDecision),
    risiken: meetingRisks(input, sourceDecision),
    moeglicheAnschlussaktion: `Nach dem Termin kurze Linie festhalten: Was können Sie öffentlich aufgreifen, was geht ans Büro, was bleibt intern?`,
    optionalRedeentwurf: `Redeimpuls: Gute Arbeit und soziale Sicherheit müssen im Alltag der Menschen ankommen. Genau daran messen wir politische Vorhaben.`,
    optionalSocialStatement: `${topic}: Entscheidend ist, dass soziale Politik konkret wirkt - bei Arbeit, Sicherheit und Respekt im Alltag.`,
    optionalPressezitat: coreLine
  };
}

function meetingDraftText(meeting, type = "briefing") {
  if (type === "line") {
    return [
      `Kernlinie für ${meeting.terminTitel}`,
      "",
      meeting.kernlinie,
      "",
      "Warum diese Linie:",
      `- ${meeting.kurzbriefing}`,
      `- ${meeting.entscheidungsfrage}`,
      "",
      "Nächster Schritt:",
      meeting.moeglicheAnschlussaktion
    ].join("\n");
  }
  if (type === "questions") {
    return [
      `Fragen für ${meeting.terminTitel}`,
      "",
      ...meeting.kritischeFragen.map((question) => `- ${question}`),
      "",
      `Ziel: ${meeting.moeglicheAnschlussaktion}`
    ].join("\n");
  }
  if (type === "speech") {
    return [
      `Redeimpuls für ${meeting.terminTitel}`,
      "",
      meeting.optionalRedeentwurf,
      "",
      "Gesprächspunkte:",
      ...meeting.empfohleneGespraechspunkte.map((point) => `- ${point}`),
      "",
      `Pressefähige Linie: ${meeting.optionalPressezitat}`
    ].join("\n");
  }
  return [
    `Kurzbriefing: ${meeting.terminTitel}`,
    "",
    `Kernlinie: ${meeting.kernlinie}`,
    "",
    meeting.kurzbriefing,
    "",
    `Entscheidungsfrage: ${meeting.entscheidungsfrage}`,
    "",
    `Aktuelle Lage: ${meeting.politischerKontext}`,
    "",
    "Bitte im Termin klären:",
    ...meeting.kritischeFragen.slice(0, 3).map((question) => `- ${question}`),
    "",
    "Politisch wichtig:",
    `- Chance: ${meeting.chancen[0]}`,
    `- Risiko: ${meeting.risiken[0]}`,
    "",
    `Anschlussaktion: ${meeting.moeglicheAnschlussaktion}`
  ].join("\n");
}

function textHasTopic(decision, topic) {
  const text = `${decision?.title || ""} ${decision?.summary || ""} ${decision?.whyItMatters || ""}`.toLowerCase();
  return String(topic || "").toLowerCase().split(/\W+/).filter((part) => part.length > 4).some((part) => text.includes(part));
}

function meetingTalkingPoints(input, decision = {}) {
  const topic = input.thema || input.terminTitel || "das Thema";
  return [
    `Welche konkrete Wirkung hat ${topic} für Beschäftigte und Menschen mit niedrigen Einkommen?`,
    `Welche rote Linie sollten Sie bei Finanzierung, Kontrolle oder Umsetzung setzen?`,
    decision.title ? `Aktuelle Quelle ansprechen: ${decision.title}.` : "Nach belastbaren Beispielen und Zahlen fragen."
  ];
}

function meetingCoreLine(input, decision = {}) {
  const topic = input.thema || input.terminTitel || "das Thema";
  if (decision.title) {
    return `Ihre Linie sollte sein: ${compactText(chiefRecommendationText(decision), 145)}`;
  }
  if (String(topic).toLowerCase().includes("tarif")) {
    return "Tarifbindung muss im Alltag kontrollierbar und durchsetzbar sein, nicht nur als politisches Versprechen auftauchen.";
  }
  if (String(topic).toLowerCase().includes("rente")) {
    return "Soziale Sicherheit im Alter darf nicht gegen Haushaltslogik ausgespielt werden.";
  }
  if (String(topic).toLowerCase().includes("bürgergeld") || String(topic).toLowerCase().includes("armut")) {
    return "Die Debatte darf nicht bei Sanktionen stehen bleiben; entscheidend sind Beratung, gute Arbeit und Armutsvermeidung.";
  }
  return `Halte den Termin auf eine klare politische Linie: Was hilft konkret vielen Menschen, und wo muss die Bundesregierung liefern?`;
}

function meetingDecisionQuestion(input, decision = {}) {
  const topic = input.thema || input.terminTitel || "das Thema";
  if (decision.title) {
    return `Müssen Sie aus dem Termin heraus zu "${decision.title}" öffentlich reagieren oder reicht eine interne Nachbereitung?`;
  }
  return `Entsteht aus ${topic} eine öffentliche Position, eine Ausschussfrage oder nur eine interne Notiz?`;
}

function meetingCriticalQuestions(input) {
  const topic = input.thema || input.terminTitel || "das Thema";
  return [
    `Welche Zusage braucht ihr konkret von Politik zu ${topic}?`,
    "Wo ist die Bundesregierung bisher zu unkonkret?",
    "Welche Zahl oder welches Beispiel sollten Sie öffentlich nutzen?"
  ];
}

function meetingChances(input, decision = {}) {
  return [
    decision.opportunity || "Sie können fachliche Nähe zeigen und eine konkrete soziale Forderung mitnehmen.",
    "Der Termin kann Stoff für Statement, Ausschussfrage oder Büroauftrag liefern."
  ];
}

function meetingRisks(input, decision = {}) {
  return [
    decision.inaction || "Ohne Vorbereitung bleibt der Termin freundlich, aber politisch nicht verwertbar.",
    "Wenn keine Anschlussaktion entsteht, verpufft der Nutzen im Büroalltag."
  ];
}

function opponentInterestForMeeting(input) {
  const text = `${input.organisation || ""} ${input.thema || ""}`.toLowerCase();
  if (text.includes("gewerkschaft")) return "Konkrete Zusagen zu Tarifbindung, Kontrollen und öffentlichem Druck.";
  if (text.includes("sozial")) return "Sichtbarkeit für soziale Folgen und belastbare parlamentarische Nachfrage.";
  if (text.includes("ausschuss")) return "Klare Fragen, die die Bundesregierung zur Umsetzung zwingen.";
  return "Verlässliche Aufmerksamkeit, klare nächste Schritte und politische Anschlussfähigkeit.";
}

function nextWeekdayIso(offsetDays) {
  const date = new Date();
  date.setDate(date.getDate() + Number(offsetDays || 1));
  return date.toISOString();
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function chiefRecommendationText(decision) {
  const action = polishReferentText(decision.action || decision.summary || "");
  if (decision.priorityType === "watch") {
    return `${action} Sie müssen nicht sofort groß veröffentlichen, aber Sie sollten heute sprechfähig sein.`;
  }
  return action;
}

// Explizite Teilrollen mit ihren eigenen Quellen; kein Primaerlink als
// Alleinbeleg fuer Bundestagsstand oder einen anderen pluralen Kontext.
function renderEreignisRollen(item) {
  const rows = [...(item.ereignisTeilrollen || []), ...(item.ereignisKontexte || [])];
  if (!rows.length) return "";
  return `<section class="source-basis">${rows.map(r => `<article>
    <h3>${escapeHtml(r.title)}</h3><p>${escapeHtml(r.summary)}</p>
    ${(r.sources || []).filter(s => sourceHref(s)).map(s => withSourceNotice(`<a class="source-pill" href="${escapeAttribute(sourceHref(s))}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.name || s.sourceName || "Quelle")} · ${escapeHtml(s.title || "Artikel öffnen")}</a>`, s, sourceHref(s))).join("")}
  </article>`).join("")}</section>`;
}

function renderDecisionBlock(decision) {
  return `
    <article class="briefing-block ${decision.priorityType}">
      <div>
        <span>${escapeHtml(decision.priorityLabel)}</span>
        <h2>${escapeHtml(decision.title)}</h2>
        <p>${escapeHtml(decision.summary)}</p>
        ${renderEreignisRollen(decision)}
        ${sourceLink(decision)}
      </div>
      <button class="secondary-button" type="button" data-detail="${escapeHtml(decision.id)}">${decision.priorityType === "watch" ? "Details ansehen" : "Empfehlung lesen"}</button>
    </article>
  `;
}

function renderDetailView() {
  const decision = selectedDecision();
  const action = uiSieText(polishReferentText(decision.action));
  const feedbackState = decision.feedback || (decision.status === "ignored" ? "ignored" : decision.status === "snoozed" ? "snoozed" : decision.status === "relevant" ? "marked_relevant" : "");
  return `
    <article class="detail-page">
      <button class="back-link" type="button" data-view="briefing">Zurück zur Lage</button>

      <header class="article-head">
        <span class="${decision.priorityType}">${escapeHtml(decision.priorityLabel)}</span>
        <h1 class="${headlineClass(decision.title)}">${escapeHtml(decision.title)}</h1>
        <p>${escapeHtml(decision.summary)}</p>
        ${renderEreignisRollen(decision)}
        <small>Aktualisiert: ${formatBriefingDate(briefing.generatedAt || new Date().toISOString())}</small>
        ${sourceLink(decision)}
      </header>

      <section class="recommendation">
        <span>Helmuts Empfehlung</span>
        <p>${escapeHtml(action)}</p>
      </section>
      ${renderMemorySection(decision)}

      <section class="article-grid">
        <div>
          <h2>Warum das wichtig ist</h2>
          <p>${escapeHtml(decision.whyItMatters)}</p>
        </div>
        <div>
          <h2>Wenn Sie nicht reagieren</h2>
          <p>${escapeHtml(decision.inaction)}</p>
        </div>
      </section>

      <section class="article-section">
        <h2>Was ich tun würde</h2>
        <p>${escapeHtml(action)}</p>
        <div class="detail-actions">
          <button class="primary-button" type="button" data-communication="${escapeHtml(decision.id)}">Text vorbereiten</button>
          ${decision.taskTemplate?.id ? `<button class="secondary-button" type="button" data-task-copy="${escapeHtml(decision.taskTemplate.id)}">Teilen</button>` : ""}
        </div>
        ${renderFeedbackActions(decision)}
      </section>
      ${renderSourceBasis(decision)}
      ${renderUserFeedbackWidget(decision)}
    </article>
  `;
}

// Echte Feedback-Erfassung: landet in der Admin-Inbox. Kein Fake, keine KI.
function renderUserFeedbackWidget(decision) {
  const topic = decision?.title || "";
  const buttons = [
    ["relevant", "Relevant"],
    ["nicht_relevant", "Nicht relevant"],
    ["falsch", "Falsch"],
    ["mehr_davon", "Mehr davon"],
    ["weniger_davon", "Weniger davon"],
    ["unklar", "Unklar"]
  ];
  return `
    <section class="article-section feedback-widget" data-feedback-widget>
      <h2>War diese Einschätzung hilfreich?</h2>
      <p class="feedback-widget-hint">Ihr Feedback verbessert Helmuts Relevanz-Einschätzung.</p>
      <div class="feedback-widget-buttons">
        ${buttons.map(([type, label]) => `<button class="feedback-chip" type="button" data-feedback-type="${type}" data-feedback-area="Lage" data-feedback-topic="${escapeAttribute(topic)}">${escapeHtml(label)}</button>`).join("")}
      </div>
    </section>`;
}

function renderMemorySection(decision) {
  if (!decision.memory) return "";
  return `
    <section class="article-section memory-section">
      <span>Politisches Gedächtnis</span>
      <h2>${escapeHtml(decision.memory.label || "Bisherige Linie")}</h2>
      <p>${escapeHtml(decision.memory.summary || "Helmut baut zu diesem Thema eine Linie auf.")}</p>
      <p><strong>Nächster Schritt:</strong> ${escapeHtml(decision.memory.suggestedNextStep || "Büro mit kurzer Aktualisierung beauftragen.")}</p>
    </section>
  `;
}

const OFFICE_FORMAT_META = {
  presse: {
    formatLabel: "Statement", typeLabel: "STATEMENT", einordnung: "Offizielle Linie für Medien.",
    defaultStatus: "Entwurf bereit", fromSource: "Aus Lage empfohlen", lineCheck: "Vor Veröffentlichung prüfen. Sachlicher Ton empfohlen.",
    qualityTone: "Sachlich, klar, politisch anschlussfähig", qualityUsage: "Presse und Medien",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
  linkedin: {
    formatLabel: "LinkedIn Beitrag", typeLabel: "LINKEDIN", einordnung: "Persönlich, kurz, anschlussfähig.",
    defaultStatus: "Entwurf bereit", fromSource: "Aus Lage empfohlen", lineCheck: "Vor Veröffentlichung prüfen. Persönliche Sprache erwünscht.",
    qualityTone: "Persönlich, direkt, nahbar", qualityUsage: "LinkedIn",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
  x: {
    formatLabel: "X Beitrag", typeLabel: "X / TWITTER", einordnung: "Kurz, pointiert, öffentlich.",
    defaultStatus: "Entwurf bereit", fromSource: "Aus Lage empfohlen", lineCheck: "Vor Veröffentlichung prüfen. Kurz halten.",
    qualityTone: "Direkt, knapp, pointiert", qualityUsage: "X / Twitter",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
  instagram: {
    formatLabel: "Instagram Beitrag", typeLabel: "INSTAGRAM", einordnung: "Kurz, klar, mobil lesbar.",
    defaultStatus: "Entwurf bereit", fromSource: "Aus Lage empfohlen", lineCheck: "Vor Veröffentlichung prüfen. Persönliche Sprache erwünscht.",
    qualityTone: "Menschlich, authentisch, kurz", qualityUsage: "Instagram",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
  anfrage: {
    formatLabel: "Fragen für den Ausschuss", typeLabel: "PARLAMENTARISCHE FRAGE", einordnung: "Für Ausschuss und parlamentarische Kontrolle.",
    defaultStatus: "Zum Bereithalten", fromSource: "Aus Radar vorbereitet", lineCheck: "Vor Einreichung prüfen. Formale Sprache erforderlich.",
    qualityTone: "Formal, sachlich, präzise", qualityUsage: "Parlamentarische Arbeit",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
  rede: {
    formatLabel: "Redestichpunkte", typeLabel: "REDESTICHPUNKTE", einordnung: "Für Termine, Interviews und kurze Statements.",
    defaultStatus: "Zum Bereithalten", fromSource: "Aus Radar vorbereitet", lineCheck: "Vor Verwendung prüfen. Kernbotschaft klar halten.",
    qualityTone: "Klar, überzeugend, politisch", qualityUsage: "Termine und Interviews",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
  buergerbrief: {
    formatLabel: "Bürgerbrief", typeLabel: "BÜRGERBRIEF", einordnung: "Verständliche Antwort für Bürgeranfragen.",
    defaultStatus: "Entwurf bereit", fromSource: "Aus Lage empfohlen", lineCheck: "Vor Versand prüfen. Verständliche Sprache.",
    qualityTone: "Zugänglich, klar, persönlich", qualityUsage: "Bürgeranfragen",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
  intern: {
    formatLabel: "Büroauftrag", typeLabel: "BÜROAUFTRAG", einordnung: "Für Büro und Team.",
    defaultStatus: "Zum Bereithalten", fromSource: "Aus Radar vorbereitet", lineCheck: "Nur für internen Gebrauch.",
    qualityTone: "Sachlich, intern, klar", qualityUsage: "Interner Gebrauch",
    fallbackDraft: "",
    iconBg: "var(--paper)", iconColor: "var(--muted)",
  },
};

function draftReadingTime(text) {
  const words = String(text).trim().split(/\s+/).length;
  const min = Math.round(words / 200);
  return min < 1 ? "30 Sek. Lesezeit" : `${min} Min. Lesezeit`;
}

// Sichtbare, oeffnende Quellenbasis eines Entwurfs (Quellenpflicht-Sprint 2026-08-22):
// primarySource + sources, dedupliziert nach URL. Die Primaerquelle IST server-seitig
// sources[0] (briefingContract.toItem/toRecommendation) — die fruehere Addition
// `sources.length + (primarySource ? 1 : 0)` zaehlte sie deshalb doppelt. Es zaehlt
// und erscheint nur, was eine echte oeffnende Artikel-URL traegt (sourceHref: https,
// kein Google-Proxy, keine Herausgeber-Startseite, linkType nicht publisher/missing).
function officeDraftSources(decision) {
  if (!decision) return [];
  const raw = [decision.primarySource, ...(decision.sources || [])].filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const source of raw) {
    const href = sourceHref(source);
    if (!href) continue;
    const key = href.replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...source, href });
  }
  return out;
}

// Echte Quellenanzahl dieser Entscheidung = exakt die Laenge der sichtbaren,
// deduplizierten Quellenliste. KEIN erfundenes Minimum (frueher Math.max(n, 3)),
// KEINE Doppelzaehlung der Primaerquelle mehr.
function draftSourceCount(decision) {
  return officeDraftSources(decision).length;
}

// The cache has no independent creation timestamp. Label only the actual
// briefing source date; never present an old or undated draft as created today.
function officeBriefingStandLabel() {
  const value = briefing?.generatedAt || briefing?.date;
  if (!value || Number.isNaN(new Date(value).getTime())) return "Briefingdatum nicht belegt";
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function draftStatus(format) {
  return OFFICE_FORMAT_META[format.id]?.defaultStatus || "Zum Bereithalten";
}

// Ehrlicher Anzeige-Status EINER Karte: "Entwurf bereit" NUR, wenn wirklich ein
// gültiger (KI-/regelbasierter) Entwurf vorliegt. Sonst "Wird vorbereitet" bzw.
// die redaktionelle Vorgabe des Formats — nie "bereit" über einem Platzhalter.
function officeCardStatus(decision, format) {
  const key = officeDraftKey(decision, format);
  if (officeDraftEntry(decision, format)) return "Entwurf bereit";
  if (officeDraftsGenerating && officeDraftGeneratingKey === key) return "Wird vorbereitet";
  return officeDraftErrors[key] ? "Erstellung fehlgeschlagen" : "Noch kein Entwurf";
}

function draftStatusClass(status) {
  if (status === "Entwurf bereit") return "buero-status--publish";
  if (status === "Bei Nachfrage verwenden") return "buero-status--nachfrage";
  if (status === "Noch nicht belastbar" || status === "Noch kein Entwurf" || status === "Erstellung fehlgeschlagen") return "buero-status--unsicher";
  if (status === "Wird vorbereitet") return "buero-status--bereit";
  return "buero-status--bereit";
}

function draftSource(format) {
  return OFFICE_FORMAT_META[format.id]?.fromSource || "Aus Lage empfohlen";
}

function draftTitle(decision) {
  let t = (decision.title || "Entwurf").trim();
  t = t.replace(/\s*[\|·•\-—–]\s*(die\s+)?(zeit|spiegel|faz|taz|welt|bild|sz|süddeutsche|ard|zdf|tagesschau|rnd|focus|stern|handelsblatt|tagesspiegel|br\b|ndr|mdr|phoenix)\b.*/i, "");
  const ci = t.indexOf(": ");
  if (ci > 12) t = t.slice(0, ci);
  if (t.length > 58) t = t.slice(0, 56).trimEnd() + "…";
  return t;
}

function officeDecisions() {
  const eligible = officeTopicPool.filter((d) =>
    typeof d.id === "string" && d.id.trim() && typeof d.title === "string" && d.title.trim()
    && ["Sofort reagieren", "Beobachten"].includes(d.decision)
    && decisionEntityId(d, "knowledgeObjectId", "knowledge_object_id")
    && decisionEntityId(d, "vorgangId", "vorgang_id")
    && officeDraftSources(d).length > 0
    && typeof d.bueroBegruendung === "string" && d.bueroBegruendung.trim()
    && /^[a-f0-9]{64}$/.test(d.bueroQuellenbindung || "")
    && officeCreationReady(d));
  const counts = new Map();
  for (const d of eligible) {
    const id = decisionEntityId(d, "vorgangId", "vorgang_id");
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return eligible.filter((d) => counts.get(decisionEntityId(d, "vorgangId", "vorgang_id")) === 1);
}

function officeCreationReady(decision) {
  return [decision?.primarySource, ...(decision?.sources || [])].filter(Boolean).some(source =>
    sourceHref(source) && String(source.excerpt || source.summary || source.content || "").slice(0, 1600).trim().length >= 30);
}

function lageOfficeDecision(vorgang) {
  if (vorgang?.quellenhinweis) return null;
  const id = String(vorgang?.vorgangId || vorgang?.id || "");
  const koId = decisionEntityId(vorgang, "knowledgeObjectId", "knowledge_object_id");
  return officeDecisions().find(d => decisionEntityId(d, "vorgangId", "vorgang_id") === id
    && (!koId || decisionEntityId(d, "knowledgeObjectId", "knowledge_object_id") === koId)) || null;
}

function briefingOfficeDecision() {
  const state = briefing?.currentHelmutState;
  const id = typeof state?.primaryVorgangId === "string" ? state.primaryVorgangId.trim() : "";
  if (!id || !state.primaryItem || state.status === "error" || state.errorState
    || state.primaryItem.id !== id || !profile?.id
    || (state.profileId && state.profileId !== profile.id)) return null;
  return officeDecisions().find((d) => decisionEntityId(d, "vorgangId", "vorgang_id") === id) || null;
}

function openOfficeForBriefing() {
  const decision = briefingOfficeDecision();
  return openOfficeForDecision(decision);
}

function openOfficeForDecision(decision) {
  loadOfficeDraftCache();
  if (!decision || !activeOfficeFormats().length) {
    selectedOfficeDraft = null;
    officeBriefingTarget = null;
    showToast("Kein eindeutig zugeordneter Büroentwurf verfügbar.");
    return false;
  }
  officeBriefingTarget = { profileId: profile.id,
    vorgangId: decisionEntityId(decision, "vorgangId", "vorgang_id"),
    knowledgeObjectId: decisionEntityId(decision, "knowledgeObjectId", "knowledge_object_id") };
  if (officeDecisions().indexOf(decision) >= 2) officeTopicsExpanded = true;
  const existing = officeExistingDrafts(decision)[0];
  selectedOfficeDraft = existing ? uiOfficeSelection(decision, existing.format) : null;
  currentView = existing ? "office-detail" : "office";
  persistView("office");
  navOpen = updatesOpen = false;
  render();
  app.querySelector(".ui-page")?.scrollTo({ top: 0 });
  if (!existing) openOfficeFormatChoice(decision);
  return true;
}

function officeExistingDrafts(decision) {
  return activeOfficeFormats(decision).map((format) => ({ format, entry: officeDraftEntry(decision, format) }))
    .filter(({ entry }) => entry).sort((a, b) => b.entry.createdAt - a.entry.createdAt);
}

function officeFormatDecision() {
  const target = officeFormatTarget;
  if (!target || target.profileId !== profile?.id || target.profileId !== activePoliticianId) return null;
  return officeDecisions().find((d) => d.id === target.id
    && decisionEntityId(d, "knowledgeObjectId", "knowledge_object_id") === target.knowledgeObjectId
    && decisionEntityId(d, "vorgangId", "vorgang_id") === target.vorgangId) || null;
}

function openOfficeFormatChoice(decision) {
  officeFormatTarget = { profileId: profile.id, id: decision.id,
    knowledgeObjectId: decisionEntityId(decision, "knowledgeObjectId", "knowledge_object_id"),
    vorgangId: decisionEntityId(decision, "vorgangId", "vorgang_id") };
  render();
}

function closeOfficeFormatChoice() {
  const target = officeFormatTarget;
  officeFormatTarget = null;
  render();
  const opener = currentView === "office-detail" ? app.querySelector("[data-office-choose]")
    : Array.from(app.querySelectorAll("[data-office-open]")).find((card) => {
      try { return JSON.parse(card.dataset.officeDecision).id === target?.id; } catch (_) { return false; }
    });
  (opener || app.querySelector(".ui-page"))?.focus({ preventScroll: true });
}

function renderOfficeFormatSheet() {
  const decision = officeFormatDecision();
  if (!decision || !["office", "office-detail"].includes(currentView)) {
    officeFormatTarget = null;
    return "";
  }
  const formats = activeOfficeFormats(decision);
  const primary = ["presse", "x"].map((id) => formats.find((f) => f.id === id)).filter(Boolean);
  const more = formats.filter((f) => !primary.includes(f));
  const ready = officeCreationReady(decision);
  const row = (format) => {
    const cached = officeDraftEntry(decision, format);
    const label = format.id === "x" ? "X-Post" : format.label;
    return `<button type="button" class="buero-format-action" data-office-create="${escapeAttribute(format.id)}" aria-label="${escapeAttribute(cached ? `${label}: Entwurf öffnen` : `${label} erstellen`)}" ${officeDraftsGenerating || (!cached && (previewMode || !ready)) ? "disabled" : ""}>
      <span>${escapeHtml(label)}</span>${cached ? '<span class="buero-format-stand">Entwurf öffnen</span>' : ""}${uiIcon("chevron")}</button>`;
  };
  return `<dialog class="buero-format-sheet" data-office-format-sheet aria-labelledby="office-format-title" aria-describedby="office-format-topic">
    <div class="buero-sheet-grabber" aria-hidden="true"></div>
    <header class="buero-sheet-header"><h2 id="office-format-title">Was möchten Sie erstellen?</h2>
      <button type="button" class="buero-sheet-close" data-office-format-close aria-label="Formatwahl schließen" autofocus>×</button>
      <p id="office-format-topic">${escapeHtml(decision.title)}</p></header>
    ${renderOfficeTopicEvidence(decision, true)}
    ${!ready ? '<p class="buero-sheet-note" role="status">Zu diesem Thema gibt es noch zu wenig Quellentext für einen neuen Entwurf.</p>' : ""}
    <div class="buero-format-actions">${primary.map(row).join("")}
      ${more.length ? `<details class="buero-more-formats"><summary>Weitere Formate ${uiIcon("chevron")}</summary>${more.map(row).join("")}</details>` : ""}
    </div>
    ${officeDraftsGenerating ? '<p class="buero-sheet-note" role="status">Ein Entwurf wird bereits erstellt.</p>' : ""}
    ${previewMode ? '<p class="buero-sheet-note">Die Vorschau erstellt keine neuen Entwürfe.</p>' : ""}
  </dialog>`;
}

function recommendedOfficeFormat(decision) {
  // Structured KO recommendations are already available in the read contract.
  // Only use the current primary recommendation when its explicit identities agree.
  const state = briefing?.currentHelmutState;
  const primaryMatches = state?.primaryVorgangId
    && state.primaryVorgangId === decisionEntityId(decision, "vorgangId", "vorgang_id")
    && state.primaryItem?.id === state.primaryVorgangId
    && (!state.profileId || state.profileId === profile?.id);
  const recommendation = decision?.recommendedCommunication || (primaryMatches ? state.recommendedCommunication : null);
  const structured = recommendation && typeof recommendation === "object" ? recommendation : {};
  const hint = [structured.recommendedChannel, structured.recommendedFormat, decision?.recommendedChannel,
    decision?.actionType, decision?.action_type].filter(Boolean).join(" ").toLowerCase();
  const formats = activeOfficeFormats(decision);
  let id = "presse";
  let reason = "Ein kurzes Statement macht den belegten Anlass verständlich und lässt sich vielseitig verwenden.";
  if (/ausschuss|committee|parliamentary/.test(hint) && formats.some((f) => f.id === "anfrage")) {
    id = "anfrage";
    reason = "Die vorhandene Empfehlung zielt auf parlamentarische Klärung. Fragen für den Ausschuss bereiten diese vor.";
  } else if (/intern|büro|buero|office|monitoringnote|briefing/.test(hint)) {
    id = "intern";
    reason = "Die vorhandene Empfehlung betrifft die Vorbereitung im Team. Ein Büroauftrag bündelt die nächsten Prüfschritte.";
  } else if (/linkedin|instagram|twitter|social|(?:^|\s)x(?:$|\s)/.test(hint)) {
    id = /instagram/.test(hint) ? "instagram" : /twitter|(?:^|\s)x(?:$|\s)/.test(hint) ? "x" : "linkedin";
    reason = "Die vorhandene Empfehlung sieht eine öffentliche Reaktion in sozialen Medien vor. Ein kurzer Beitrag passt dazu.";
  } else if (decision?.decision === "Beobachten" && !/press|statement/.test(hint)) {
    id = "intern";
    reason = "Der Vorgang ist noch zu beobachten. Ein Büroauftrag hilft, offene Punkte vor einer öffentlichen Reaktion zu prüfen.";
  }
  return { format: formats.find((f) => f.id === id) || formats[0], reason };
}

function renderOfficeView() {
  loadOfficeDraftCache();
  let detailOpen = currentView === "office-detail";
  const topDecisions = officeDecisions();
  const allCards = topDecisions.flatMap((decision) => activeOfficeFormats(decision).map((format) => ({ decision, format })));
  if (officeBriefingTarget) {
    const target = officeBriefingTarget;
    const match = profile.id === target.profileId && allCards.find(({decision, format}) =>
      decisionEntityId(decision, "vorgangId", "vorgang_id") === target.vorgangId
      && decisionEntityId(decision, "knowledgeObjectId", "knowledge_object_id") === target.knowledgeObjectId
      && (!selectedOfficeDraft || format.id === selectedOfficeDraft.format.id));
    if (!match) { selectedOfficeDraft = null; detailOpen = true; }
  }
  const selectedCard = selectedOfficeDraft && allCards.find(({decision, format}) => officeDraftKey(decision, format) === officeDraftKey(selectedOfficeDraft.decision, selectedOfficeDraft.format));
  if (selectedCard) selectedOfficeDraft = uiOfficeSelection(selectedCard.decision, selectedCard.format);
  else selectedOfficeDraft = null;
  const draftCount = topDecisions.reduce((count, decision) => count + officeExistingDrafts(decision).length, 0);
  // Nullen zählen nichts auf: ohne Thema sagt es die Karte, ohne Entwurf genügt die Zahl der Themen.
  const zahl = [topDecisions.length ? `${topDecisions.length} ${topDecisions.length === 1 ? "Thema" : "Themen"}` : "",
    draftCount ? `${draftCount} ${draftCount === 1 ? "Entwurf" : "Entwürfe"}` : ""].filter(Boolean).join(" · ");
  // Vor dem ersten Entwurf genügt ein Satz; die Zahl bleibt dann nur für Vorleseprogramme.
  const hinweis = topDecisions.length > 0 && !draftCount && !previewMode;
  // Bei einer Störung ist das leere Büro kein ruhiges Büro; der Grund steht wie im Briefing in der Karte.
  const ausfall = briefingDisruption();
  // Die Uhr im Kopf entfällt; ein nicht aktueller Stand bleibt als Text sichtbar.
  const standLabel = displayStatusLabel();
  const stand = !previewMode && uiStatusTon(standLabel) === "stale" ? `<p class="buero-stand">${escapeHtml(standLabel.replace(/^Briefing noch /, "Noch "))}</p>` : "";
  return `
    <div class="buero-view">
      ${!detailOpen ? `<header class="ui-page-header buero-overview-header">${uiKopfDatum() ? `<p class="ui-date">${escapeHtml(uiKopfDatum())}</p>` : ""}<h1>Büro</h1>${stand}${zahl ? `<p class="ui-page-subtitle${hinweis ? " nur-vorlesen" : ""}" data-office-count>${zahl}</p>` : ""}${hinweis ? '<p class="buero-hinweis">Wählen Sie ein Thema, um einen Entwurf zu erstellen.</p>' : ""}</header>` : stand}
      <div class="ui-master-detail ui-office-workspace ${detailOpen ? "is-detail" : ""}">
        ${!detailOpen ? `<div class="buero-draft-list ui-master" aria-label="Themen im Büro">
          ${topDecisions.slice(0, 2).map((decision) => renderOfficeDraftCard(decision)).join("")}
          ${topDecisions.length > 2 ? `<details class="buero-more-topics" data-office-more ${officeTopicsExpanded ? "open" : ""}><summary>Weitere Themen <span>(${topDecisions.length - 2})</span>${uiIcon("chevron")}</summary>${topDecisions.slice(2).map(decision => renderOfficeDraftCard(decision)).join("")}</details>` : ""}
          ${!topDecisions.length ? ausfall ? renderUiEmpty(ausfall.title, ausfall.sub) : renderUiEmpty("Noch kein Thema für einen Entwurf", "Sobald ein belegtes Thema vorliegt, können Sie hier einen Entwurf erstellen.") : ""}
        </div>` : `<aside class="ui-detail ui-office-detail" aria-label="Entwurf im Detail">${selectedOfficeDraft ? renderOfficeDraftDetail() : `<button type="button" class="buero-back-btn" data-office-back>${uiIcon("back")} Büro</button>${renderUiEmpty("Entwurf nicht eindeutig zugeordnet", "Öffnen Sie einen vorhandenen Anlass, um den Text und seine Quellen zu prüfen.")}`}</aside>`}
      </div>
    </div>`;
}

function uiOfficeSelection(decision, format) {
  const cached = officeDraftEntry(decision, format);
  return { decision, format, text: cached?.text || "", provenance: draftProvenanceLabel(cached?.source || "", Boolean(cached)) };
}

function renderOfficeTopicEvidence(decision, mitHinweis = false) {
  const [quelle] = officeDraftSources(decision);
  if (!quelle || !decision.bueroBegruendung) return "";
  const datum = officeSourceDateLabel(quelle.publishedAt);
  const link = `<a class="buero-source-link" href="${escapeAttribute(quelle.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(quelle.sourceName || quelle.name || "Originalquelle")}${datum ? ` · ${escapeHtml(datum)}` : ""}</a>`;
  // Liste: ein Satz und die Quelle. Lizenz- und Quellenhinweise stehen offen in Formatwahl und Entwurf.
  return `<div class="buero-topic-evidence">
    <p>${escapeHtml(decision.bueroBegruendung)}</p>
    ${link}${mitHinweis ? renderSourceNotice(quelle, quelle.href) : ""}
  </div>`;
}

function renderOfficeDraftCard(decision) {
  const existing = officeExistingDrafts(decision);
  const format = existing[0]?.format;
  const key = `${decisionEntityId(decision, "vorgangId", "vorgang_id")}:${decisionEntityId(decision, "knowledgeObjectId", "knowledge_object_id")}`;
  const generating = activeOfficeFormats(decision).some((f) => officeDraftGeneratingKey === officeDraftKey(decision, f));
  const status = existing.length ? `Entwurf bereit · ${format.id === "x" ? "X-Post" : format.label}${existing.length > 1 ? ` +${existing.length - 1}` : ""}`
    : generating ? "Entwurf wird erstellt …" : officeCreationReady(decision) ? "Format wählen" : "Quellentext fehlt";
  // Die ganze Zeile oeffnet die Formatwahl; sichtbar steht nur ein Status, der etwas aussagt.
  const zeigtStatus = existing.length || generating || !officeCreationReady(decision);
  return `
    <article class="buero-draft-card buero-topic-row">
      <div class="buero-card-body">
        <h2><button type="button" class="buero-card-title"
          data-office-open="${escapeAttribute(key)}"
          data-office-decision="${escapeAttribute(JSON.stringify({ id: decision.id, knowledgeObjectId: decisionEntityId(decision, "knowledgeObjectId", "knowledge_object_id"), vorgangId: decisionEntityId(decision, "vorgangId", "vorgang_id") }))}"
          aria-haspopup="${existing.length ? "false" : "dialog"}" aria-label="${escapeAttribute(decision.title + ": " + status)}">${escapeHtml(decision.title)}</button></h2>
        ${renderOfficeTopicEvidence(decision)}
        ${zeigtStatus ? `<p class="buero-card-provenance${existing.length ? " is-ready" : " is-action"}">${escapeHtml(status)}</p>` : ""}
      </div>
      <span class="buero-topic-chevron" aria-hidden="true">${uiIcon("chevron")}</span>
    </article>`;
}

// Ehrliches Quellen-Datum: ohne belegtes Veroeffentlichungsdatum bleibt der Wert leer
// (kein "Heute"-Fallback, kein 1.1.1970 aus new Date(null)).
function officeSourceDateLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long" }).format(d);
}

// Sichtbare, anklickbare Quellenliste des Entwurfs (Quellenpflicht-Sprint):
// dedupliziert, nur oeffnende Artikel-URLs; ohne oeffnende Quelle ein ehrlicher
// Hinweis statt einer leeren Behauptung.
function renderOfficeDraftSources(sourceList) {
  const sourceLabel = sourceList.length
    ? `Quellen dieses Entwurfs. Basiert auf ${sourceList.length} ${sourceList.length === 1 ? "Quelle" : "Quellen"}.`
    : "Quellen dieses Entwurfs";
  const rows = sourceList.map((s) => {
    const dateLabel = officeSourceDateLabel(s.publishedAt);
    return `
      <li class="buero-source-row">
        <a class="buero-source-link" href="${escapeAttribute(s.href)}" target="_blank" rel="noopener noreferrer">
          <span class="buero-source-name">${escapeHtml(s.sourceName || s.name || "Quelle")}${dateLabel ? ` · ${escapeHtml(dateLabel)}` : ""}</span>
          ${s.title ? `<span class="buero-source-title">${escapeHtml(compactText(s.title, 90))}</span>` : ""}
        </a>
        ${renderSourceNotice(s, s.href)}
      </li>`;
  }).join("");
  return `
    <section class="buero-detail-sources" aria-label="${escapeAttribute(sourceLabel)}">
      <h2 class="buero-sources-title">Quellen (${sourceList.length})</h2>
      ${sourceList.length
        ? `<ul class="buero-sources-list">${rows}</ul>`
        : `<p class="buero-sources-empty">Für diesen Entwurf liegt keine öffnbare Originalquelle vor. Prüfen Sie die Aussagen vor einer Veröffentlichung selbst.</p>`}
    </section>`;
}

// Only fixed product messages reach the UI; provider/server error prose stays private.
function officeDraftFailure(reason) {
  const messages = {
    "quellenbasis-fehlt": "Zu diesem Thema gibt es noch zu wenig Quellentext für einen Entwurf.",
    "anlass-nicht-verfuegbar": "Dieses Thema ist nicht mehr verfügbar. Deshalb gibt es dazu keinen Entwurf.",
    "zustaendigkeit-offen": "Für Ausschussfragen fehlt in Ihrem Profil eine bestätigte Zuständigkeit im Parlament.",
    "budget-erschoepft": "Das Kontingent für KI-Entwürfe reicht derzeit nicht für einen weiteren Entwurf.",
    "entwurf-nicht-freigegeben": "Entwürfe sind für Ihr Profil oder dieses Format derzeit nicht freigeschaltet.",
    "entwurf-nicht-beauftragt": "Wählen Sie zuerst aus, was Sie erstellen möchten.",
    "kostenpruefung-fehlgeschlagen": "Der Entwurf konnte gerade nicht erstellt werden. Bitte versuchen Sie es erneut.",
    "format-unbekannt": "Dieses Format ist derzeit nicht verfügbar."
  };
  return { message: messages[reason] || "Der Entwurf konnte nicht erstellt werden. Sie können es erneut versuchen.",
    retry: reason === "kostenpruefung-fehlgeschlagen" || !Object.prototype.hasOwnProperty.call(messages, reason) };
}

function renderOfficeDraftDetail() {
  if (!selectedOfficeDraft) return "";
  const { decision, format, text } = selectedOfficeDraft;
  // Nur der Anzeigename; format.label bleibt unveraendert, weil es in den Auftrag an den Server geht.
  const formatName = format.id === "x" ? "X-Post" : format.label;
  const sources = officeDraftSources(decision);
  const key = officeDraftKey(decision, format);
  const loading = officeDraftsGenerating && officeDraftGeneratingKey === key;
  const failed = Boolean(officeDraftErrors[key]);
  const failure = officeDraftFailure(officeDraftErrors[key]);
  return `
    <div class="buero-detail-view">
      <nav class="buero-detail-nav"><button class="buero-back-btn" type="button" data-office-back>${uiIcon("back")} Büro</button></nav>
      <header class="buero-detail-header">
        <h2 class="buero-detail-title">${escapeHtml(decision.title)}</h2>
        <div class="buero-detail-format"><p class="buero-detail-anlass">${escapeHtml(formatName)}</p>
          <button type="button" class="buero-choose-format" data-office-choose>Anderes Format wählen</button></div>
        ${format.id === "anfrage" ? '<p class="buero-detail-linecheck">Arbeitsentwurf für den Ausschuss · keine formgerechte parlamentarische Anfrage.</p>' : ""}
      </header>
      ${text ? `<div class="buero-detail-body">${String(text).split(/\n+/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escapeHtml(p)}</p>`).join("")}</div>
        <p class="buero-detail-linecheck buero-ki-hinweis">Von KI erstellt. Bitte Aussagen und politische Positionen vor der Verwendung prüfen.</p>
        <footer class="buero-detail-footer"><button class="buero-copy-btn buero-copy-btn--full" type="button" data-office-share>${typeof navigator.share === "function" ? `${uiIcon("share")} Teilen` : "Text kopieren"}</button>
        ${typeof navigator.share === "function" && officeShareFallbackKey === key ? '<p class="buero-share-note">Teilen ist hier gerade nicht möglich.</p><button class="secondary-button" type="button" data-office-copy-fallback>Text kopieren</button>' : ""}</footer>`
        : `<div class="buero-draft-state" role="status"><p>${loading ? "Ihr Entwurf wird vorbereitet …" : failed ? escapeHtml(failure.message) : "Für dieses Format liegt noch kein Entwurf vor."}</p>
        ${!loading && (!failed || failure.retry) ? `<button class="secondary-button" type="button" data-office-generate>${failed ? "Erneut versuchen" : `${escapeHtml(formatName)} erstellen`}</button>` : ""}</div>`}
      ${renderOfficeDraftSources(sources)}
    </div>`;
}

function renderTaskHandoffPanel() {
  const task = selectedTaskHandoffId ? tasks.find((entry) => entry.id === selectedTaskHandoffId) : null;
  if (!task) return "";
  const source = taskArticleSource(task);
  const preferredMethod = preferredOfficeHandoffMethod();
  const orderedMethods = orderedOfficeHandoffMethods(preferredMethod);
  return `
    <div class="handoff-layer open" data-handoff-layer>
      <aside class="handoff-panel" aria-label="Büro-Übergabe wählen">
        <div class="handoff-head">
          <div>
            <span>Büro-Übergabe</span>
            <h2>${escapeHtml(shortTaskTitle(task))}</h2>
          </div>
          <button type="button" data-close-handoff aria-label="Übergabe schließen">×</button>
        </div>
        <p>${escapeHtml(compactText(taskShareText(task), 220))}</p>
        <small class="handoff-default">Standard: ${escapeHtml(officeHandoffMethodLabel(preferredMethod))}</small>
        ${source ? `<a class="source-pill" href="${escapeAttribute(source.url)}" target="_blank" rel="noopener noreferrer">Quelle prüfen</a>` : ""}
        <div class="handoff-actions">
          ${orderedMethods.map(([method, label], index) => renderOfficeHandoffButton(task, method, label, index === 0)).join("")}
          <button class="secondary-button" type="button" data-task-copy-text="${escapeHtml(task.id)}">Nur kopieren</button>
        </div>
      </aside>
    </div>
  `;
}

function renderOfficeHandoffButton(task, method, label, primary) {
  const buttonClass = primary ? "primary-button" : "secondary-button";
  const prefix = primary ? "Standard: " : "";
  if (method === "email") {
    return `<a class="${buttonClass}" href="${escapeAttribute(taskMailtoHref(task))}" data-task-mail="${escapeHtml(task.id)}">${escapeHtml(prefix + label)}</a>`;
  }
  return `<button class="${buttonClass}" type="button" data-task-share-method="${escapeHtml(method)}" data-task-share="${escapeHtml(task.id)}">${escapeHtml(prefix + label)}</button>`;
}

function orderedOfficeHandoffMethods(preferredMethod) {
  const preferred = officeHandoffMethods.find(([method]) => method === preferredMethod) || officeHandoffMethods[0];
  return [preferred, ...officeHandoffMethods.filter(([method]) => method !== preferred[0])];
}

function recommendedTaskAssignee(task) {
  const text = `${task.title || ""} ${task.description || ""}`.toLowerCase();
  if (text.includes("presse") || text.includes("statement") || text.includes("linie")) return "Pressesprecher";
  if (text.includes("ausschuss") || text.includes("gesetz") || text.includes("reform")) return "Wissenschaftlicher Mitarbeiter";
  return "Büroleitung";
}

function isActionableOfficeTask(task) {
  if (!task || task.status === "done") return false;
  const text = `${task.title || ""} ${task.description || ""} ${task.riskIfIgnored || ""}`.toLowerCase();
  return !(
    text.includes("ignoriere das thema") ||
    text.includes("keine aktion") ||
    text.includes("kein schaden") ||
    text.includes("keine öffentliche kommunikation") ||
    text.includes("keine oeffentliche kommunikation")
  );
}

function shortTaskTitle(task) {
  const text = `${task.title || ""} ${task.description || ""}`.toLowerCase();
  if (text.includes("arbeitszeitgesetz") || text.includes("acht-stunden")) return "Linie zum Arbeitszeitgesetz vorbereiten";
  if (text.includes("tariftreue") || text.includes("tarifbindung")) return "Tariftreue-Linie vorbereiten";
  if (text.includes("bürgergeld")) return "Bürgergeld-Linie vorbereiten";
  if (text.includes("mindestlohn")) return "Mindestlohn-Statement vorbereiten";
  if (text.includes("rente")) return "Rentenlinie vorbereiten";
  return String(task.title || "Büroauftrag vorbereiten").replace(/\s+vorbereiten$/i, "").slice(0, 72);
}

function renderTopicsView() {
  const topicItems = topicArchiveItems();
  return `
    <section class="page-intro compact topics-intro">
      <h1 class="${headlineClass("Belege.")}">Belege.</h1>
      <p>Die Quellenbasis hinter der Empfehlung. Hier prüfen Sie, woher Helmut seine Lage nimmt.</p>
    </section>

    <section class="topic-board" aria-label="Themen">
      ${topicItems.map((topic, index) => `
        <article class="topic-row evidence-only">
          <span>${String(index + 1).padStart(2, "0")}</span>
          <div>
            <h3>${escapeHtml(topic.title)}</h3>
            <p>${escapeHtml(topic.summary)}</p>
            <small>${escapeHtml(topic.meta)}</small>
            ${renderTopicSourceLinks(topic)}
          </div>
        </article>
      `).join("") || `<p class="empty-state">Keine kuratierten Themen in der aktuellen Lage.</p>`}
    </section>
  `;
}

function topicArchiveItems() {
  const rawItems = briefing.rawItems || [];
  const rawById = new Map(rawItems.map((item) => [item.id, item]));
  const decisionBySignal = new Map((briefing.items || []).map((item) => [item.signalId, toDecision(item)]));
  const topics = briefing.topics || [];

  if (topics.length) {
    return topics.slice(0, 8).map((topic) => {
      const raw = rawById.get(topic.rawItemIds?.[0]);
      const decision = decisionBySignal.get(`signal-${topic.rawItemIds?.[0]}`) || decisions.find((item) => item.title === topic.title);
      const source = raw || decision?.primarySource || decision;
      const sources = topic.rawItemIds?.map((id) => rawById.get(id)).filter(Boolean) || decision?.sources || [];
      const href = sourceHref(source);
      return {
        title: topic.title,
        summary: twoSentenceSummary(topic.summary || raw?.content || decision?.summary || ""),
        meta: `${topic.sourceCount || 1} Quelle${(topic.sourceCount || 1) === 1 ? "" : "n"} · Sicherheit ${confidenceLabel(topic.confidence)}`,
        priorityType: decision?.priorityType || (topic.confidence === "high" ? "watch" : "ignore"),
        decisionId: decision?.id || "",
        href,
        source,
        sources
      };
    });
  }

  return (briefing.items || []).slice(0, 5).map((item) => {
    const decision = toDecision(item);
    return {
      title: decision.title,
      summary: decision.summary,
      meta: `${decision.sourceCount || 1} Quelle${(decision.sourceCount || 1) === 1 ? "" : "n"} · Sicherheit ${confidenceLabel(decision.confidence)}`,
      priorityType: decision.priorityType,
      decisionId: decision.id,
      href: sourceHref(decision.primarySource || decision),
      source: decision.primarySource || decision,
      sources: decision.sources || []
    };
  });
}

function renderTopicSourceLinks(topic) {
  const sources = uniqueSources(topic.sources?.length ? topic.sources : [topic.source].filter(Boolean))
    .filter((source) => Boolean(sourceHref(source)));
  if (!sources.length) return "";
  if (sources.length === 1) return sourceLink(sources[0]);
  return `
    <div class="source-link-list" aria-label="Quellen">
      ${sources.map((source) => {
        const href = sourceHref(source);
        const label = `${source.sourceName || "Quelle"} · ${sourceLinkLabel(source)}`;
        return withSourceNotice(`<a class="source-pill" href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`, source, href);
      }).join("")}
    </div>
  `;
}

function uniqueSources(sources) {
  const byHref = new Map();
  sources.filter(Boolean).forEach((source) => {
    const key = sourceHref(source) || source.sourceName || source.id || "";
    if (key && !byHref.has(key)) byHref.set(key, source);
  });
  return Array.from(byHref.values());
}

function renderCommunicationView() {
  return `
    <section class="page-intro compact">
      <h1 class="${headlineClass("Kommunikation.")}">Kommunikation.</h1>
      <p>Formuliere aus einer politischen Linie einen verwendbaren Text.</p>
    </section>
    ${renderCommunicationSection()}
  `;
}

function renderCommunicationSection() {
  const decision = selectedDecision();
  const channelLabel = communicationChannelLabel(selectedCommunicationChannel);
  return `
    <section class="plain-list communication-intro">
      <h2>Kommunikation</h2>
      <p class="section-note">${escapeHtml(decision.title)}</p>
      <div class="strategy-answer ${escapeAttribute(selectedCommunicationChannel)}" aria-live="polite">
        <div class="channel-picker draft-channel-picker" role="group" aria-label="Kommunikationskanal">
          ${communicationChannels.map(([id, label]) => `
            <button class="${id === selectedCommunicationChannel ? "active" : ""}" type="button" data-channel="${escapeHtml(id)}">${escapeHtml(label)}</button>
          `).join("")}
        </div>
        <div class="draft-meta">
          <span>${escapeHtml(generatedStatementSource === "ki" ? "KI-Entwurf · vor Veröffentlichung prüfen"
            : generatedStatementSource === "fehler" ? "KI nicht erreichbar · regelbasierter Entwurf"
            : generatedStatementSource === "regel" ? "Regelbasierter Entwurf · noch kein KI-Text"
            : "Aus der belegten Entscheidung abgeleitet")}</span>
          <b>${escapeHtml(communicationContextTitle || decision.title)} · ${escapeHtml(channelLabel)} · ${escapeHtml(communicationChannelHint(selectedCommunicationChannel))}</b>
        </div>
        <div class="generated-copy" data-copy-source="generated-statement">
          ${renderGeneratedCommunicationText(generatedStatement || decision.statement)}
        </div>
        ${renderCommunicationVariants(decision)}
        <div class="draft-actions">
          <button class="primary-button" type="button" data-copy="generated-statement">Text kopieren</button>
          <button class="secondary-button" type="button" data-generate>Neu schreiben</button>
        </div>
      </div>
    </section>
  `;
}

function renderGeneratedCommunicationText(text) {
  const paragraphs = String(text || "")
    .split(/\n{2,}|\r?\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (!paragraphs.length) {
    return "<p>Es liegt noch kein Textvorschlag vor.</p>";
  }
  return paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("");
}

function renderCommunicationVariants(decision) {
  const variants = activeOfficeFormats(decision).map((f) => [f.label, channelFallbackStatement(decision, f.channel)]);
  return `
    <div class="statement-variants" aria-label="Statement Varianten">
      ${variants.map(([label, text]) => `
        <button type="button" data-use-variant="${escapeAttribute(label)}" data-variant-text="${escapeAttribute(text)}">
          <span>${escapeHtml(label)}</span>
          <p>${escapeHtml(shortenStatement(text).slice(0, 150))}</p>
        </button>
      `).join("")}
    </div>
  `;
}

// ── Radar — Persönliches politisches Umfeld & Frühwarnsystem ─────────────────
// Radar liest AUSSCHLIESSLICH den deterministischen V3-Lesevertrag
// briefing.currentRadarState (0 KI, server-seitig gebaut). KEINE Client-
// Klassifikation, KEINE politischen Fallbacks, KEINE Handlungsempfehlungen,
// KEIN Risiko-/Chancen-Frame (das ist Helmut, nicht Radar).

function renderRadarView() {
  const state = (briefing && briefing.currentRadarState) || null;
  return `<div class="radar2" id="radar2-root">${renderRadarInner(state)}</div>`;
}

function renderRadarInner(state) {
  // Anzeige filtert die Inhalte, nicht die technische Herkunft des Lesevertrags.
  // Sonst gingen Quellenladefehler und die Erstellungszeit hier verloren.
  state = state && state.anzeige ? { ...state, ...state.anzeige,
    generatedAt: state.generatedAt,
    available: state.available ?? state.anzeige.available,
    status: ["error", "stale"].includes(state.status) ? state.status : state.anzeige.status,
    quality: state.quality || state.anzeige.quality,
    emptyState: state.emptyState || state.anzeige.emptyState
  } : state;
  // Der Radar-Selektor wird auch isoliert ausgefuehrt (briefing-vollstaendigkeit-test
  // schneidet genau diese Funktion heraus). Dort gibt es den Lage-Abgleich nicht;
  // dann bleibt die Anzeige wie bisher.
  const lageAbgleich = typeof radarLageAbgleich === "function"
    ? radarLageAbgleich(state && state.articles, state && state.dynamics)
    : { rest: radarOpenableItems(state && state.articles), doppelt: 0 };
  const fullState = state && lageAbgleich.dynamics?.length < radarOpenableItems(state.dynamics).length
    ? { ...state, dynamics: lageAbgleich.dynamics } : state;
  if (state) state = { ...fullState, articles: lageAbgleich.rest, lageDoppelt: lageAbgleich.doppelt };
  const active = RADAR_SEGMENTS.some(s => s.key === radarSegment) ? radarSegment : "party";
  const visibleCount = radarOpenableItems(state?.mentions).length
    + radarOpenableItems(state?.environment?.[active]).length
    + radarOpenableItems(state?.dynamics).length + radarOpenableItems(state?.articles).length;
  if (state && !radarSignalsExpanded) {
    let remaining = 3;
    const take = values => {
      const result = radarOpenableItems(values).slice(0, remaining);
      remaining -= result.length;
      return result;
    };
    state = { ...state, mentions: take(state.mentions),
      environment: { ...state.environment, [active]: take(state.environment?.[active]) },
      environmentPreviewHidden: radarOpenableItems(state.environment?.[active]).length > 0 && remaining === 0,
      dynamics: take(state.dynamics), articles: take(state.articles) };
  }
  const hasContent = fullState && radarStateHasContent(fullState);
  const quellenzeiten = [];
  const summary = hasContent ? renderRadarSummary(fullState) : "";
  const body = !hasContent
    ? renderRadarEmpty(state) + renderRadarEnvironment(state, quellenzeiten)
    : `
        ${summary}
        ${state.mentions?.length || !radarOpenableItems(fullState.mentions).length ? renderRadarAboutYou(state, "", quellenzeiten) : ""}
        ${renderRadarEnvironment(state, quellenzeiten)}
        ${state.dynamics?.length || !radarOpenableItems(fullState.dynamics).length ? renderRadarDynamics(state, quellenzeiten) : ""}
        ${(state.articles?.length || Number(state.lageDoppelt) > 0) ? renderRadarArticles(state, quellenzeiten) : ""}
      `;
  const more = visibleCount > 3 ? `<button class="secondary-button" type="button" data-radar-expand="all" aria-expanded="${radarSignalsExpanded}">${radarSignalsExpanded ? "Weniger anzeigen" : `Alle Hinweise anzeigen (${visibleCount})`}</button>` : "";
  return `${renderRadarHeader(fullState, quellenzeiten)}${body}${more}`;
}

function radarStateHasContent(state) {
  if (!state) return false;
  const env = state.environment || {};
  // Quellenpflicht: nur Items mit oeffnender Artikelquelle zaehlen als Inhalt —
  // sonst zeigt der Radar den ehrlichen Gesamt-Leerzustand statt leerer Bereiche.
  const envCount = radarOpenableItems(env.party).length + radarOpenableItems(env.constituency).length + radarOpenableItems(env.committees).length;
  return Boolean(radarOpenableItems(state.mentions).length || envCount || radarOpenableItems(state.dynamics).length || radarOpenableItems(state.articles).length);
}

// --- Kopf -------------------------------------------------------------------
function radarVerarbeitungHeute(state) {
  const nachweis = state?.verarbeitung, erzeugt = Date.parse(state?.generatedAt || "");
  if (nachweis?.version !== 1 || typeof nachweis.tag !== "string") return null;
  const quittungstag = new Date(`${nachweis.tag}T12:00:00Z`);
  // Das Erstellungsdatum einer Live-Ansicht verlängert keine Tagesquittung.
  if (!Number.isFinite(quittungstag.getTime()) || quittungstag.toISOString().slice(0, 10) !== nachweis.tag
    || !radarIsToday(quittungstag)) return null;
  return Number.isFinite(erzeugt) && erzeugt <= Date.now()
    && radarIsToday(new Date(erzeugt)) ? nachweis : null;
}

// Gleiche Form wie in der Lage: „Neueste Quelle vom 18. Dezember“, ältere Jahre mit Jahreszahl, nie eine Uhrzeit.
function radarKopfDatum(iso) {
  if (!radarTime(iso)) return "";
  const d = new Date(iso);
  if (radarIsToday(d)) return "Neueste Quelle von heute";
  const jahr = t => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", year: "numeric" }).format(t);
  return `Neueste Quelle vom ${new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long",
    ...(jahr(d) === jahr(new Date()) ? {} : { year: "numeric" }) }).format(d)}`;
}

function renderRadarHeader(state, quellenzeiten) {
  const jetzt = Date.now();
  let updated = null, kalenderSichtbar = false;
  // Die Abschnitte melden die Daten ihrer gerenderten Quellen nach Abgleich,
  // Filterung und Kappung. Der gespeicherte Stand beschreibt den groesseren Bestand.
  for (const { datum, kalender } of quellenzeiten) {
    kalenderSichtbar ||= kalender;
    const zeit = Date.parse(datum);
    if (zeit <= jetzt && (!updated || zeit > Date.parse(updated))) updated = datum;
  }
  const sourceDate = radarTime(updated);
  const disruption = radarDisruption(state);
  const stale = state?.status === "stale" || state?.emptyState?.kind === "stale";
  const fresh = Boolean(sourceDate && radarIsToday(new Date(updated)) && !disruption && !stale);
  const label = sourceDate ? radarKopfDatum(updated)
    : (previewMode ? "Vorschau" : (quellenzeiten.length ? "Ohne belegtes Quellendatum"
      : disruption?.kind === "stoerung" ? "Stand nicht verfügbar" : state?.quality?.reason === "tagespaket-fehlt" ? "Noch nicht erstellt"
      : "Keine Hinweise in dieser Ansicht"));
  const created = state && state.generatedAt && Number.isFinite(Date.parse(state.generatedAt))
    ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(state.generatedAt)) : "";
  const nachweis = radarVerarbeitungHeute(state);
  const teilversorgung = nachweis?.zustand === "teilweise";
  const geprueft = nachweis?.zustand === "geprueft";
  const abdeckung = teilversorgung
    ? nachweis.bezug === "tagespaket" ? "Das heutige Tagespaket weist Teilversorgung aus."
      : "Die erforderlichen Quellen sind für diesen Stand nur teilweise verarbeitet."
    : geprueft ? "Die erforderlichen Quellen wurden für diesen Stand geprüft."
    : radarNamenssucheLeertext(state) ? "Die Quellenabdeckung ist nicht ausgewiesen."
    : "Prüfzeitraum und Quellenabdeckung sind nicht ausgewiesen.";
  const provenance = `<p class="radar2-refresh-note" data-radar-provenance>${escapeHtml(`${created ? `Ansicht erstellt: ${created}. ` : ""}${sourceDate ? "Das Quellendatum bezieht sich auf die hier gezeigten Hinweise. " : ""}${abdeckung}`)}</p>`;
  const disruptionNote = disruption && radarStateHasContent(state)
    ? `<p class="radar2-refresh-note" data-radar-read-error>${escapeHtml(disruption.title)}. ${escapeHtml(disruption.sub)} Vorhandene Inhalte bleiben sichtbar.</p>` : "";
  const zeigeStandHinweis = stale && radarStateHasContent(state);
  // Design 17.12.2026, seit 22.12.2026 auf allen Breiten: Eine Stand-Zeile; Hinweis zum Stand und Quellenabdeckung stehen unter „Details“.
  // Eine Lesestörung bleibt sichtbar (kein falsches Grün).
  // Die Stand-Zeile selbst klappt auf: darunter ein kurzer Hinweis zum Stand und die Quellenabdeckung (Handy).
  // Die Mandat-Zeile entfaellt hier; sie steht im Briefing und im Profil.
  // Genau ein kurzer Satz bleibt offen stehen, der die wichtigste Einschränkung nennt.
  const kurz = teilversorgung ? "Noch nicht alle Quellen sind ausgewertet."
    : zeigeStandHinweis ? (kalenderSichtbar ? "Für diese Ansicht ist keine neuere Veröffentlichung belegt."
      : geprueft ? "Keine neueren belegten Hinweise im geprüften Zeitraum." : "Kein neuerer belegter Hinweis.")
      : !geprueft && !disruption && radarStateHasContent(state) ? "Ob alle Quellen geprüft sind, ist noch offen." : "";
  const kopfDetails = `<details class="ui-customer-disclosure radar2-header-details">
    <summary class="radar2-status radar2-status--${fresh ? "fresh" : "stale"}"><span class="radar2-status-dot" aria-hidden="true"></span><span>${escapeHtml(label)}</span>${uiIcon("chevron")}</summary>
    <div class="ui-customer-disclosure-content">${provenance}</div>
  </details>`;
  return `
    <header class="radar2-header">
      <div class="radar2-header-row">
        ${renderUiPageHeader("Radar", "", "", true)}
      </div>
      ${disruptionNote}
      <div class="radar2-folio">${kopfDetails}${kurz ? `<p class="radar2-refresh-note" data-radar-kurzhinweis>${escapeHtml(kurz)}</p>` : ""}</div>
    </header>
  `;
}

// --- Persönliche Zusammenfassung --------------------------------------------
// Gespeicherte Sätze schlicht anzeigen; Zahl und Aussage bleiben unverändert.
function radarSatzSchlicht(satz) {
  return uiSieText(String(satz || ""))
    .replace(/\bEine angezeigte Quelle nennt Ihren Namen\b/, "Eine Quelle nennt Sie")
    .replace(/\b(\d+) angezeigte Quellen nennen Ihren Namen\b/, "$1 Quellen nennen Sie")
    .replace(/\bSignale\b/g, "Hinweise");
}

function renderRadarSummary(state) {
  const s = state.summary || {};
  const dynamics = radarOpenableItems(state.dynamics).filter(item => !Object.hasOwn(item, "terminTag")).length;
  const environment = ["party", "constituency", "committees"]
    .reduce((sum, key) => sum + radarOpenableItems(state.environment?.[key])
      .filter(i => !Object.hasOwn(i, "terminTag")
        && !["geplanter-ausschusstermin", "eigene-veroeffentlichung", "eigene-partei", "wahlkreis-veroeffentlichung",
          "ausschuss-veroeffentlichung"].includes(i.beobachtungsBeleg?.art)).length, 0);
  const line2 = dynamics === 1 ? "In Ihrem politischen Umfeld wird eine Entwicklung beobachtet."
    : dynamics > 1 ? `In Ihrem politischen Umfeld werden ${dynamics} Entwicklungen beobachtet.`
      : environment === 1 ? "Eine Entwicklung aus Ihrem politischen Umfeld ist relevant."
        : environment > 1 ? `${environment} Entwicklungen aus Ihrem politischen Umfeld sind relevant.` : "";
  const lines = [s.line1, line2].filter(Boolean);
  if (!lines.length) return "";
  const html = lines.map((ln) => `<span class="radar2-summary-line">${radarHighlight(radarSatzSchlicht(ln))}</span>`).join("");
  return `
    <section class="radar2-summary" aria-label="Zusammenfassung">
      <div class="radar2-summary-icon" aria-hidden="true">${radarIcon("radar")}</div>
      <p class="radar2-summary-text">${html}</p>
    </section>
  `;
}

// Nur die (deterministischen) Zahlen dezent hervorheben — kein Keyword-Raten.
function radarHighlight(text) {
  return escapeHtml(text).replace(/(\d+\s?(?:×|x)?)/g, '<b class="radar2-hl">$1</b>');
}

function renderRadarQuellenliste(items, render, quellenzeiten, datumsfeld = "publishedAt") {
  return items.map(item => {
    quellenzeiten?.push({ datum: item[datumsfeld], kalender: Object.hasOwn(item, "terminTag") });
    return render(item);
  }).join("");
}

// --- Über dich (direkte Erwähnungen) ----------------------------------------
function renderRadarAboutYou(state, emptyKind = "", quellenzeiten) {
  const all = radarOpenableItems(state?.mentions);
  const expanded = radarSignalsExpanded || radarMentionsExpanded;
  const shown = expanded ? all : all.slice(0, 3);
  const body = all.length
    ? renderRadarQuellenliste(shown, renderRadarMentionCard, quellenzeiten)
    : radarEmptyHint(radarNamenssucheLeertext(state) || "Die Namenssuche für die letzten 7 Tage ist noch nicht bestätigt.");
  return `
    <section class="radar2-section"${emptyKind ? ` data-empty-kind="${escapeAttribute(emptyKind)}"` : ""}>
      ${radarSectionHead("person", "Über Sie", "mentions", expanded, !radarSignalsExpanded && all.length > 3)}
      <div class="radar2-cards">${body}</div>
    </section>
  `;
}

function zeigeLageVorgang(id) {
  rememberLageHistory(id);
  uiLageSelectedId = id;
  if (lageVisibleVorgaenge(lageData()).findIndex(v => lageAnzeigeId(v) === id) >= 5) uiLageExpanded = true;
  uiLageDetailOpen = true;
  currentView = "briefing";
  navOpen = false;
  updatesOpen = false;
  render();
  app.querySelector(".ui-page")?.scrollTo({ top: 0 });
}

function radarLageVerweis(item) {
  const matches = lageVisibleVorgaenge(lageData()).filter(v => String(v.vorgangId || v.id) === String(item.vorgangId || ""));
  const card = matches.find(v => !v.quellenhinweis);
  return card ? `<button type="button" class="radar2-more-link" data-lage-verweis data-radar-lage="${escapeAttribute(lageAnzeigeId(card))}">Sachstand in der Lage öffnen</button>` : "";
}

// Eine Zeile je Hinweis: Antippen klappt Beleg, Quellenhinweis, Beratungsstand und Lageverweis auf (alle Breiten).
// Die Originalquelle steht am Ende des aufgeklappten Hinweises. Ohne weitere Angaben führt die Zeile direkt zur Quelle.
function radarKarteMitBeleg(markup, item, href, label, context, verweis = "") {
  const inhalt = context + renderSourceNotice(item, href) + renderDipBeratungsstand(item, href) + verweis;
  return `<div class="radar2-item${inhalt ? "" : " radar2-item--direkt"}">${markup}${renderCustomerDisclosure(label, inhalt)}</div>`;
}

function radarKartenzeit(item, datum, label = "") {
  const termin = radarTime(item.terminTag);
  if (termin) return `Termin am ${termin}`;
  const zeit = radarTime(datum);
  return zeit ? label + zeit : "";
}

function renderRadarMentionCard(m) {
  const href = radarItemHref(m);
  const time = radarKartenzeit(m, m.publishedAt);
  const tag = m.mentionLabel
    ? `<span class="radar2-tag radar2-tag--${m.mentionTone === "critical" ? "critical" : "neutral"}">${escapeHtml(m.mentionLabel)}</span>`
    : "";
  const meta = `<div class="radar2-meta">
    <span class="radar2-source-name">${escapeHtml(uiQuellenKurzname(m.sourceName) || "Quelle")}</span>
    ${time ? `<span class="radar2-dot" aria-hidden="true">·</span><span class="radar2-time">${escapeHtml(time)}</span>` : ""}
  </div>`;
  const title = `<h3 class="radar2-card-title">${escapeHtml(m.title || "Erwähnung")}</h3>`;
  const beleg = m.evidence ? `<p class="radar2-card-sub radar2-card-sub--block"><strong>Warum Sie das sehen</strong> ${escapeHtml(uiSieText(m.evidence))}</p>` : "";
  const zusatz = radarAdditionalContext(m);
  const inner = `
    <div class="radar2-card-body">
      ${title + meta}
      ${tag ? `<div class="radar2-card-foot">${tag}</div>` : ""}
    </div>
    ${href ? `<span class="radar2-chevron" aria-hidden="true">${radarIcon("chevron")}</span>` : ""}
  `;
  return radarKarteMitBeleg(radarCardWrap(href, inner, "mention"), m, href, m.evidence ? "Warum Sie das sehen" : "Zum Hinweis", beleg + zusatz, radarLageVerweis(m));
}

// --- Dein Umfeld (Partei / Wahlkreis / Ausschüsse) --------------------------
function renderRadarEnvironment(state, quellenzeiten) {
  const env = state?.environment || {};
  const active = RADAR_SEGMENTS.some((s) => s.key === radarSegment) ? radarSegment : "party";
  const tabs = RADAR_SEGMENTS.map((s) => {
    const isActive = s.key === active;
    return `<button class="radar2-seg ${isActive ? "is-active" : ""}" type="button" role="tab" aria-selected="${isActive}" data-radar-segment="${s.key}">${escapeHtml(s.label)}</button>`;
  }).join("");
  const seg = RADAR_SEGMENTS.find((s) => s.key === active);
  const items = radarOpenableItems(env[active]);
  // Kuratierte Auswahl statt Feed: standardmäßig max. 3 pro Segment; der Rest ist eine
  // ECHTE erweiterte Liste (Daten liegen vor) hinter einem segmentspezifischen Button.
  const RADAR_ENV_PREVIEW = 3;
  const shown = (radarSignalsExpanded || radarEnvExpanded) ? items : items.slice(0, RADAR_ENV_PREVIEW);
  const list = shown.length ? renderRadarQuellenliste(shown, renderRadarEnvRow, quellenzeiten) : radarEmptyHint(state?.environmentPreviewHidden ? "Weitere belegte Hinweise finden Sie unter „Alle Hinweise anzeigen“." : radarSectionEmptyText(state, active === "party" ? "Partei- oder Fraktionshinweise" : active === "constituency" ? "Wahlkreishinweise" : "Ausschusshinweise"));
  const more = !radarSignalsExpanded && items.length > RADAR_ENV_PREVIEW
    ? `<button class="radar2-more-link radar2-more-link--block" type="button" data-radar-expand="environment">${radarEnvExpanded ? "Weniger anzeigen" : `${escapeHtml(seg.more)} (${items.length})`} <span aria-hidden="true">›</span></button>`
    : "";
  return `
    <section class="radar2-section">
      <h2 class="radar2-h2">${radarIcon("people")}<span>Ihr Umfeld</span></h2>
      <div class="radar2-segments" role="tablist" aria-label="Umfeld-Bereich">${tabs}</div>
      <div class="radar2-list">${list}</div>
      ${more}
    </section>
  `;
}

function renderRadarEnvRow(e) {
  const href = radarItemHref(e);
  const time = radarKartenzeit(e, e.publishedAt);
  const rel = e.relationLabel ? `<span class="radar2-tag radar2-tag--neutral radar2-tag--sm">${escapeHtml(uiSieText(e.relationLabel))}</span>` : "";
  const evidence = e.beobachtungsBeleg && e.evidence;
  const context = (evidence ? `<p class="radar2-card-sub radar2-card-sub--block"><strong>Warum Sie das sehen</strong> ${escapeHtml(uiSieText(evidence))}</p>` : "") + radarAdditionalContext(e);
  const inner = `
    <div class="radar2-row-body">
      <h3 class="radar2-row-title">${escapeHtml(e.title || "Vorgang")}</h3>
      <div class="radar2-row-meta">${rel}<span class="radar2-row-sub">${escapeHtml(uiQuellenKurzname(e.sourceName) || "Quelle")}${time ? " · " + escapeHtml(time) : ""}</span></div>
    </div>
    ${href ? `<span class="radar2-chevron" aria-hidden="true">${radarIcon("chevron")}</span>` : ""}
  `;
  return radarKarteMitBeleg(radarRowWrap(href, inner), e, href, evidence ? "Warum Sie das sehen" : "Zum Hinweis", context, radarLageVerweis(e));
}

// --- Neue Dynamiken ---------------------------------------------------------
function renderRadarDynamics(state, quellenzeiten) {
  const all = radarOpenableItems(state.dynamics);
  const expanded = radarSignalsExpanded || radarDynamicsExpanded;
  const shown = expanded ? all : all.slice(0, 3);
  const body = all.length
    ? renderRadarQuellenliste(shown, renderRadarDynamicCard, quellenzeiten, "lastUpdatedAt")
    : radarEmptyHint(radarSectionEmptyText(state, "Dynamikhinweise"));
  return `
    <section class="radar2-section">
      ${radarSectionHead("activity", "Beobachtete Entwicklungen", "dynamics", expanded, !radarSignalsExpanded && all.length > 3)}
      <div class="radar2-cards">${body}</div>
    </section>
  `;
}

function renderRadarDynamicCard(d) {
  const href = radarItemHref(d);
  const time = radarKartenzeit(d, d.lastUpdatedAt, "Signalstand ");
  const tag = d.signalLabel ? `<span class="radar2-tag radar2-tag--signal">${escapeHtml(d.signalLabel)}</span>` : "";
  const context = (d.evidence ? `<p class="radar2-dyn-evidence"><strong>Warum Sie das sehen</strong> ${escapeHtml(uiSieText(d.evidence))}</p>` : "") + radarAdditionalContext(d);
  const inner = `
    <div class="radar2-card-body">
      <h3 class="radar2-card-title">${escapeHtml(d.title || "Entwicklung")}</h3>
      <div class="radar2-card-foot">${tag}<span class="radar2-card-sub">${escapeHtml(uiQuellenKurzname(d.sourceName) || "Quelle")}${time ? ` · ${escapeHtml(time)}` : ""}</span></div>
    </div>
    ${href ? `<span class="radar2-chevron" aria-hidden="true">${radarIcon("chevron")}</span>` : ""}
  `;
  return radarKarteMitBeleg(radarCardWrap(href, inner, "dynamic"), d, href, d.evidence ? "Warum Sie das sehen" : "Zum Hinweis", context, radarLageVerweis(d));
}

// --- Alle relevanten Artikel + Filter ---------------------------------------
function renderRadarArticles(state, quellenzeiten) {
  const all = radarOpenableItems(state.articles);
  // Anzahl der Themen, die bereits in der Lage stehen (in renderRadarInner
  // ermittelt, VOR der Kappung).
  const doppelt = Number(state.lageDoppelt) || 0;
  const lageNote = !doppelt ? ""
    : `<p class="radar2-refresh-note" data-radar-lage-hinweis>${doppelt === 1 ? "1 Thema steht in Ihrer Lage." : `${doppelt} Themen stehen in Ihrer Lage.`}</p>`;
  // Nur Filter mit >=1 Treffer anzeigen (kein toter Filter); "Alle" immer.
  const available = RADAR_FILTERS.filter((f) => f.key === "all" || all.some((a) => radarArticleMatchesFilter(a, f.key)));
  const activeKey = available.some((f) => f.key === radarFilter) ? radarFilter : "all";
  const chips = available.map((f) =>
    `<button class="radar2-filter ${f.key === activeKey ? "is-active" : ""}" type="button" role="tab" aria-selected="${f.key === activeKey}" data-radar-filter="${f.key}">${escapeHtml(f.label)}</button>`
  ).join("");
  const filtered = all.filter((a) => radarArticleMatchesFilter(a, activeKey));
  // Premium-Überblick statt Medienmonitoring: standardmäßig max. 5 Artikel; der Rest
  // ist eine ECHTE erweiterte Liste (die Daten liegen vor) hinter "Alle anzeigen".
  const RADAR_ARTICLE_PREVIEW = 5;
  const shown = (radarSignalsExpanded || radarArticlesExpanded) ? filtered : filtered.slice(0, RADAR_ARTICLE_PREVIEW);
  const list = shown.length ? renderRadarQuellenliste(shown, renderRadarArticleRow, quellenzeiten) : radarEmptyHint("Keine passenden Artikel im gewählten Filter.");
  const more = !radarSignalsExpanded && filtered.length > RADAR_ARTICLE_PREVIEW
    ? `<button class="radar2-more-link radar2-more-link--block" type="button" data-radar-expand="articles">${radarArticlesExpanded ? "Weniger anzeigen" : `Alle anzeigen (${filtered.length})`} <span aria-hidden="true">›</span></button>`
    : "";
  return `
    <section class="radar2-section radar2-section--articles">
      <h2 class="radar2-h2 radar2-h2--quiet">${radarIcon("doc")}<span>Alle relevanten Artikel</span></h2>
      <div class="radar2-filters" role="tablist" aria-label="Artikelfilter">${chips}</div>
      ${lageNote}
      <div class="radar2-list">${list}</div>
      ${more}
    </section>
  `;
}

function radarArticleMatchesFilter(a, key) {
  if (key === "all") return true;
  return Array.isArray(a.relationTypes) && a.relationTypes.includes(key);
}

function renderRadarArticleRow(a) {
  const href = radarItemHref(a);
  const time = radarKartenzeit(a, a.publishedAt);
  const relLabel = radarPrimaryRelationLabel(a.relationTypes);
  const rel = relLabel ? `<span class="radar2-tag radar2-tag--neutral radar2-tag--sm">${escapeHtml(relLabel)}</span>` : "";
  const inner = `
    ${radarSourceBadge(a, { small: true })}
    <div class="radar2-row-body">
      <div class="radar2-row-meta radar2-row-meta--top">
        <span class="radar2-source-name">${escapeHtml(uiQuellenKurzname(a.sourceName) || "Quelle")}</span>
        ${time ? `<span class="radar2-dot" aria-hidden="true">·</span><span class="radar2-time">${escapeHtml(time)}</span>` : ""}
      </div>
      <h3 class="radar2-row-title">${escapeHtml(a.title || "Artikel")}</h3>
      ${rel ? `<div class="radar2-row-meta">${rel}</div>` : ""}
    </div>
    ${href ? `<span class="radar2-chevron" aria-hidden="true">${radarIcon("chevron")}</span>` : ""}
  `;
  return radarKarteMitBeleg(radarRowWrap(href, inner), a, href, "Zum Hinweis", "");
}

function radarPrimaryRelationLabel(types) {
  if (!Array.isArray(types)) return "";
  for (const k of ["mention", "committee", "constituency", "party", "official", "media"]) {
    if (types.includes(k)) return RADAR_RELATION_LABELS[k];
  }
  return "";
}

function radarAdditionalContext(item) {
  const labels = [...new Set((item.relationTypes || []).map(t => RADAR_RELATION_LABELS[t]).filter(Boolean))];
  const signals = [...new Set(item.zusatzSignale || [])].filter(s => s && s !== item.evidence);
  const text = [...(labels.length > 1 || (item.relationTypes || []).includes("subject") ? [labels.join(" · ")] : []), ...signals];
  return text.map(s => `<p class="radar2-card-sub radar2-card-sub--block">${escapeHtml(s)}</p>`).join("");
}

// --- Leerzustände + gemeinsame Bausteine ------------------------------------

// STOERUNGSWAHRHEIT (Audit-Folgebranch): der Radar-Leerzustand zeigte bei einem
// store-error dieselbe beruhigende Botschaft wie an einem echten ruhigen Tag.
// Mappt den expliziten Leer-Grund des Server-Adapters (quality.reason, Sentinel
// in buildV3Briefing) auf einen ehrlichen Zustand — analog briefingDisruption()
// und lageDisruption(). "keine-treffer" bleibt bewusst unbehandelt — das IST der
// echte ruhige Tag.
function radarDisruption(state) {
  const reason = String((state && state.quality && state.quality.reason) || "");
  if (reason === "tagespaket-fehlt" && state?.status !== "error" && state?.quality?.status !== "error") {
    return {
      kind: "datenluecke",
      title: "Ihr Radar für heute wird noch erstellt.",
      sub: "Sobald er vorliegt, erscheint er hier. Welche Quellen geprüft sind, ist noch offen."
    };
  }
  if (reason === "store-error" || reason === "v3-store-disabled" || (reason !== "budget" && (state?.available === false || state?.status === "error" || state?.quality?.status === "error"))) {
    return {
      kind: "stoerung",
      title: "Radar derzeit nicht ladbar",
      sub: "Gerade gibt es eine technische Störung, das ist kein ruhiger Tag. Bitte in einigen Minuten erneut öffnen."
    };
  }
  // Konsistenz mit briefingDisruption()/lageDisruption(): erreicht das KI-Tageslimit
  // (zentraler reason-Code "budget") jemals den Radar-Lesepfad, wird es ehrlich als
  // Budget-Zustand gezeigt — nie als Datenlücke. Gleiche Kennung, gleicher Wortlaut.
  if (reason === "budget") {
    return {
      kind: "budget",
      title: "KI-Tageskontingent erreicht",
      sub: "Neue Auswertungen pausieren bis morgen früh. Bereits ausgewertete Vorgänge bleiben gültig."
    };
  }
  if (state?.quality?.quellenOffen === true && !radarStateHasContent(state)) {
    return { kind: "datenluecke", title: "Radar nur teilweise geprüft", sub: "Ein Teil der Quellen war nicht lesbar." };
  }
  if (reason === "keine-vorgaenge" && radarVerarbeitungHeute(state)?.zustand !== "geprueft") {
    return {
      kind: "datenluecke",
      title: "Noch keine Datengrundlage",
      sub: "Die Datenbasis liefert keine ausgewerteten Vorgänge. Daraus folgt nicht, dass es keine Erwähnungen gibt."
    };
  }
  return null;
}

// Ein leerer Abschnitt ist kein Nachweis einer vollständigen Quellenprüfung.
function radarSectionEmptyText(state, subject) {
  const limitation = radarDisruption(state) || state?.quality?.quellenOffen === true ? "Die Datenbasis ist derzeit eingeschränkt."
    : state?.status === "stale" || state?.emptyState?.kind === "stale" ? "Die Aussage gilt nur für diesen gespeicherten Radarstand."
    : state?.quality?.sourcesLoaded === true ? "Die Aussage gilt nur für die vorhandenen Daten."
    : "Eine geladene Quellengrundlage ist nicht bestätigt.";
  return `In dieser Ansicht werden keine belegten ${subject} angezeigt. ${limitation}`;
}

function radarNamenssucheLeertext(state) {
  const erstellt = Date.parse(state?.generatedAt || "");
  if (previewMode || radarDisruption(state) || state?.quality?.namenssucheOhneTreffer !== true
    || ["gap", "stale"].includes(state.emptyState?.kind)
    || !Number.isFinite(erstellt) || erstellt > Date.now() || !radarIsToday(new Date(erstellt))) return "";
  return "In den ausgewerteten Quellen wurden in den letzten 7 Tagen keine Artikel über Sie gefunden.";
}

function renderRadarEmpty(state) {
  if (radarNamenssucheLeertext(state)) return renderRadarAboutYou(state, "quiet");
  const es = state && state.emptyState && state.emptyState.kind ? state.emptyState : null;
  // Technischer Fehler hat Vorrang vor einer leeren, ggf. alten Anzeige.
  const disruption = radarDisruption(state);
  const gepruefteRuhe = state?.status === "empty" && es?.kind === "quiet"
    && radarVerarbeitungHeute(state)?.zustand === "geprueft";
  const sourcesConfirmed = state?.quality?.sourcesLoaded === true;
  const explicitGap = es && (es.kind === "gap" || es.kind === "stale");
  const stale = state?.status === "stale" || es?.kind === "stale";
  const title = disruption ? disruption.title
    : stale ? "Keine belegten Hinweise in diesem älteren Stand"
    : explicitGap ? (es.headline || "Radarstand nicht aktuell")
    : gepruefteRuhe ? "Keine belegten Hinweise im geprüften Zeitraum"
    : sourcesConfirmed ? "Keine zugeordneten Hinweise in dieser Ansicht"
    : "Radarprüfung nicht belegt";
  const note = disruption?.sub || (explicitGap ? lageField(es.detail) : "")
    || (previewMode ? "In der Vorschau liegen keine personalisierten Radardaten vor." : "");
  const emptyKind = disruption ? disruption.kind : stale ? "stale" : explicitGap ? es.kind : (gepruefteRuhe || sourcesConfirmed) ? "quiet" : "unknown";
  return `
    <div class="radar2-leerstand">${renderRadarSummary({ summary: { line1: title } })}
    ${note ? `<p class="radar2-refresh-note">${escapeHtml(uiSieText(note))}</p>` : ""}</div>
    ${renderRadarAboutYou(state, emptyKind)}
  `;
}

function radarEmptyHint(text) {
  return `<div class="radar2-empty">${escapeHtml(text)}</div>`;
}

function radarSectionHead(icon, title, expandKey, expanded, showExpand) {
  const btn = showExpand
    ? `<button class="radar2-more-link" type="button" data-radar-expand="${escapeAttribute(expandKey)}">${expanded ? "Weniger anzeigen" : "Alle anzeigen"} <span aria-hidden="true">›</span></button>`
    : "";
  return `
    <div class="radar2-section-head">
      <h2 class="radar2-h2">${radarIcon(icon)}<span>${escapeHtml(title)}</span></h2>
      ${btn}
    </div>
  `;
}

const RADAR_OEFFNEN = '<span class="radar2-oeffnen">Originalquelle öffnen <span aria-hidden="true">↗</span></span>';

function radarCardWrap(href, inner, kind) {
  if (href) {
    return `<a class="radar2-card radar2-card--${escapeAttribute(kind)}" href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">${inner}${RADAR_OEFFNEN}</a>`;
  }
  return `<article class="radar2-card radar2-card--${escapeAttribute(kind)} radar2-card--nolink">${inner}</article>`;
}

function radarRowWrap(href, inner) {
  if (href) {
    return `<a class="radar2-row" href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">${inner}${RADAR_OEFFNEN}</a>`;
  }
  return `<div class="radar2-row radar2-row--nolink">${inner}</div>`;
}

// Quellenzeichen (Initiale) statt erfundener Vorschaubilder: in V3 existiert KEIN
// gespeichertes Bildfeld (image_url/og_image). Ehrlich, ohne externen Hotlink.
// Ruhige, monochrome Quellenmarke (keine bunten Avatar-Farben) — premium/ministeriell.
// opts.small = noch dezenter in dichten Listen (Umfeld/Artikel).
function radarSourceBadge(item, opts = {}) {
  const name = String((item && item.sourceName) || "Quelle").trim();
  const initial = escapeHtml((name.charAt(0) || "•").toUpperCase());
  const cls = opts.small ? "radar2-badge radar2-badge--sm" : "radar2-badge";
  return `<span class="${cls}" aria-hidden="true">${initial}</span>`;
}

// QUELLENPFLICHT (P0-Schliessungssprint 2026-08-22): Radar verlinkt nur eine echte
// OEFFNENDE Artikelquelle — https, kein Google-Proxy, keine bloße Herausgeber-
// Startseite. Items ohne solche Quelle werden von den Bereichs-Renderern gar nicht
// mehr als Karte gezeigt (ehrlicher Leerzustand); die nolink-Zweige in
// radarCardWrap/radarRowWrap bleiben nur als defensive Reserve.
function radarItemHref(item) {
  const url = item && item.sourceUrl;
  if (!url || !/^https:\/\//i.test(String(url))) return "";
  if (isGoogleArticleProxy(url) || isLikelyPublisherHomepage(url)) return "";
  return url;
}

// Sichtbare (quellenpflichtige) Teilmenge einer Radar-Liste: nur Items mit
// oeffnender Artikelquelle. Der Server erzwingt dieselbe Pflicht (radarState.js,
// oeffnendeArtikelUrl) — dieser Filter ist die defensive Client-Paritaet.
function radarOpenableItems(list) {
  return (Array.isArray(list) ? list : []).filter((item) => Boolean(radarItemHref(item)));
}

// Doppelung Lage/Radar: Themen, deren Vorgang als sichtbare Lage-Karte erscheint,
// bietet das Radar nicht erneut an. Laeuft VOR jeder Kappung, damit die Zaehler
// ("Alle Hinweise anzeigen") und das Kartenbudget ausgeblendete Artikel nicht
// mitzaehlen.
function radarLageAbgleich(articles, dynamics) {
  const alle = radarOpenableItems(articles);
  const karten = lageVisibleVorgaenge(lageData());
  const lageIds = new Set(karten
    .map((v) => String((v && (v.vorgangId || v.id)) || "")).filter(Boolean));
  if (!lageIds.size) return { rest: alle, doppelt: 0 };
  const beschrieben = new Set(karten.flatMap(v => v.beschriebeneVerfahrenssignale || []));
  const neueSignale = radarOpenableItems(dynamics).filter(item => {
    const beleg = item.beobachtungsBeleg;
    return beleg?.art !== "parlamentarischer-schritt" || !beschrieben.has(`${item.vorgangId}|${beleg.schritt}`);
  });
  const istDoppelt = (a) => Boolean(a && a.vorgangId && lageIds.has(String(a.vorgangId)));
  // Gezaehlt werden THEMEN (Vorgaenge), nicht Artikel: mehrere Meldungen zu
  // demselben Vorgang ergeben eine Zeile, nicht drei.
  return { rest: alle.filter((a) => !istDoppelt(a)), dynamics: neueSignale,
    doppelt: new Set(alle.filter(istDoppelt).map((a) => String(a.vorgangId))).size };
}

function radarUpdatedLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return radarIsToday(d) ? "heute" : radarTime(iso);
}

function radarTime(iso) {
  // Ohne belegtes Veroeffentlichungsdatum bleibt die Zeitangabe leer (Quellenpflicht-
  // Sprint) — new Date(null) waere sonst der 1.1.1970, kein ehrlicher Leerwert.
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Der Quellenvertrag belegt nicht fuer jeden Zeitstempel die Uhrzeit:
  // datumsgenaue Quellen koennen mit00:00UTC gespeichert sein. Im Radar ist
  // daher der Kalendertag die gemeinsame sichere Anzeige, inklusive Jahr.
  return new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "numeric", month: "short", year: "numeric" }).format(d);
}

function radarIsToday(d) {
  const key = (x) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  return key(d) === key(new Date());
}

// Partielle Neu-Darstellung ohne Ganzseiten-Rebuild -> kein Scroll-Sprung beim
// Segment-/Filter-/Alle-anzeigen-Wechsel (Apple-artig ruhig).
function rerenderRadar() {
  const root = document.getElementById("radar2-root");
  if (!root) { render(); return; }
  const state = (briefing && briefing.currentRadarState) || null;
  root.innerHTML = renderRadarInner(state);
  bindRadarActions();
}

function bindRadarActions() {
  const root = document.getElementById("radar2-root");
  if (!root) return;
  root.querySelectorAll("[data-radar-lage]").forEach(button => {
    button.addEventListener("click", () => zeigeLageVorgang(button.dataset.radarLage));
  });
  root.querySelectorAll("[data-radar-segment]").forEach((btn) => {
    // Segmentwechsel startet wieder kompakt (kuratierte Auswahl, kein langer Rest).
    btn.addEventListener("click", () => { radarSegment = btn.dataset.radarSegment; radarEnvExpanded = false; rerenderRadar(); });
  });
  root.querySelectorAll("[data-radar-filter]").forEach((btn) => {
    // Filterwechsel setzt die Artikel-Aufklappung zurück (kein verwirrend langer Rest).
    btn.addEventListener("click", () => { radarFilter = btn.dataset.radarFilter; radarArticlesExpanded = false; rerenderRadar(); });
  });
  root.querySelectorAll("[data-radar-expand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.radarExpand;
      if (k === "all") {
        radarSignalsExpanded = !radarSignalsExpanded;
        radarMentionsExpanded = radarEnvExpanded = radarDynamicsExpanded = radarArticlesExpanded = false;
      }
      else if (k === "mentions") radarMentionsExpanded = !radarMentionsExpanded;
      else if (k === "dynamics") radarDynamicsExpanded = !radarDynamicsExpanded;
      else if (k === "articles") radarArticlesExpanded = !radarArticlesExpanded;
      else if (k === "environment") radarEnvExpanded = !radarEnvExpanded;
      rerenderRadar();
      document.querySelector(`[data-radar-expand="${k}"]`)?.focus({ preventScroll: true });
    });
  });
}

// Kompakte, konturlose Line-Icons (kein Emoji) — currentColor, an die Typo angelehnt.
function radarIcon(name) {
  const A = 'class="radar2-ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  const ICONS = {
    radar: `<svg ${A}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12 19 8"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg>`,
    person: `<svg ${A}><circle cx="12" cy="8" r="3.4"/><path d="M5.5 19a6.5 6.5 0 0 1 13 0"/></svg>`,
    people: `<svg ${A}><circle cx="9" cy="8.5" r="3"/><path d="M3.5 18.5a5.5 5.5 0 0 1 11 0"/><path d="M16 6.2a3 3 0 0 1 0 5.6"/><path d="M17.5 18.5a5.5 5.5 0 0 0-2.2-4.4"/></svg>`,
    activity: `<svg ${A}><path d="M3 12h3.5l2.5-6 4 12 2.5-6H21"/></svg>`,
    trend: `<svg ${A}><path d="M4 15l5-5 3.5 3.5L20 6"/><path d="M15 6h5v5"/></svg>`,
    doc: `<svg ${A}><path d="M6 3h8l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4h4"/><path d="M8.5 12.5h7"/><path d="M8.5 16h5"/></svg>`,
    chevron: `<svg ${A} width="18" height="18"><path d="M9 6l6 6-6 6"/></svg>`
  };
  return ICONS[name] || "";
}

const RADAR_SEGMENTS = [
  { key: "party", label: "Partei / Fraktion", empty: "In dieser Ansicht werden keine belegten Partei- oder Fraktionshinweise angezeigt.", more: "Alle Partei- und Fraktionssignale anzeigen" },
  { key: "constituency", label: "Wahlkreis", empty: "In dieser Ansicht werden keine belegten Wahlkreishinweise angezeigt.", more: "Alle Wahlkreis-Hinweise anzeigen" },
  { key: "committees", label: "Ausschüsse", empty: "In dieser Ansicht werden keine belegten Ausschusshinweise angezeigt.", more: "Alle Ausschuss-Hinweise anzeigen" }
];

const RADAR_FILTERS = [
  { key: "all", label: "Alle" },
  { key: "mention", label: "Über Sie" },
  { key: "party", label: "Partei" },
  { key: "constituency", label: "Wahlkreis" },
  { key: "committee", label: "Ausschüsse" },
  { key: "media", label: "Medien" },
  { key: "official", label: "Offizielle Quellen" }
];

const RADAR_RELATION_LABELS = {
  subject: "Ihr Fachthema", mention: "Über Sie", party: "Partei", constituency: "Wahlkreis", committee: "Ausschuss", media: "Medien", official: "Offiziell" };

function publisherDomain(item) {
  const text = `${item.sourceName || ""} ${item.title || ""}`.toLowerCase();
  const known = [
    ["taz", "taz.de"],
    ["freitag", "freitag.de"],
    ["junge welt", "jungewelt.de"],
    ["morgenpost", "morgenpost.de"],
    ["tagesspiegel", "tagesspiegel.de"],
    ["welt am sonntag", "welt.de"],
    ["welt", "welt.de"],
    ["nd-aktuell", "nd-aktuell.de"],
    ["zdf", "zdf.de"],
    ["zeit", "zeit.de"],
    ["frankfurter rundschau", "fr.de"],
    ["süddeutsche", "sueddeutsche.de"],
    ["sz.de", "sueddeutsche.de"],
    ["spiegel", "spiegel.de"],
    ["saarbrücker zeitung", "saarbruecker-zeitung.de"],
    ["phoenix", "phoenix.de"],
    ["bild am sonntag", "bild.de"],
    ["bild", "bild.de"],
    ["frankfurter allgemeine", "faz.net"],
    ["faz", "faz.net"],
    ["handelsblatt", "handelsblatt.com"],
    ["rheinische post", "rp-online.de"],
    ["rp-online", "rp-online.de"],
    ["focus", "focus.de"],
    ["stern", "stern.de"],
    ["ard", "ard.de"],
    ["ndr", "ndr.de"],
    ["wdr", "wdr.de"],
    ["mdr", "mdr.de"],
    ["bayerischer rundfunk", "br.de"],
    ["n-tv", "n-tv.de"],
    ["t-online", "t-online.de"],
    ["berliner zeitung", "berliner-zeitung.de"],
    ["hamburger abendblatt", "abendblatt.de"],
    ["augsburger allgemeine", "augsburger-allgemeine.de"],
    ["rhein-zeitung", "rhein-zeitung.de"],
    ["volksfreund", "volksfreund.de"],
    ["watson", "watson.de"],
    ["business insider", "businessinsider.de"],
    ["heise", "heise.de"],
    ["deutsche welle", "dw.com"],
    ["bundestag", "bundestag.de"],
    ["bundesrat", "bundesrat.de"]
  ];
  const match = known.find(([name]) => text.includes(name));
  return match ? match[1] : "";
}

const RADAR_V3_PALETTE = [
  "#c0392b", "#d35400", "#8e44ad", "#2980b9",
  "#27ae60", "#16a085", "#2c3e50", "#e74c3c",
  "#9b59b6", "#3498db", "#1abc9c", "#e67e22",
  "#7f8c8d", "#95a5a6"
];

function profileInitials() {
  return String(profile?.fullName || "Profil")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function renderSettingsView() {
  const ops = opsStatus || {};
  const storage = ops.storage || {};
  const crawl = ops.crawl || briefing.sourceStats || {};
  const topTopics = topProfileTopicsForView();
  const committee = profile.committee || profile.committees?.[0] || "";
  const initials = (profile.fullName || "?").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const push = { ...(ops.push || {}), ...(pushConfig || {}) };
  const pushSupported = browserPushSupported();
  const pushBlocked = pushPermissionState() === "denied";
  const pushTestDisabled = !push.enabled || !pushSupported || pushBlocked;
  const role = userRole();
  const isAdmin = role === "admin";

  const learning = ops.learning || {};
  const learnCount = Number(learning.eventCount || 0);
  const learnLabel = learnCount ? `${learnCount} Rückmeldungen gespeichert` : "Noch keine Rückmeldungen";

  const systemOk = opsStatusLoaded && storage.backend === "supabase" && ops.ai?.enabled;
  const systemBadge = !opsStatusLoaded
    ? `<span class="stg-system-badge stg-system-badge--warn">Wird geprüft</span>`
    : systemOk
      ? `<span class="stg-system-badge stg-system-badge--ok">Bereit</span>`
      : `<span class="stg-system-badge stg-system-badge--warn">${escapeHtml(ops.readiness?.issues?.[0] || "Prüfen")}</span>`;

  return `
    ${renderUiPageHeader("Profil & Einstellungen", "Ihr Mandatsprofil und wie Helmut für Sie formuliert.")}
    ${renderUiAccountTools()}

    <div class="stg-section profile-settings-overview">
      <span class="stg-label">Profil</span>
      <div class="stg-group">
        <button class="profile-overview-row" type="button" data-view="profile-settings"><span>Mandat<small>${escapeHtml([profileParliamentType(), profile.state].filter(Boolean).join(" · ") || "Mandat einrichten")}</small></span><span aria-hidden="true">›</span></button>
        <button class="profile-overview-row" type="button" data-view="profile-topics"><span>Schwerpunkte<small>${escapeHtml(profileEditorTopics().slice(0, 3).join(" · ") || "Themen auswählen")}</small></span><span aria-hidden="true">›</span></button>
        <button class="profile-overview-row" type="button" data-view="profile-style"><span>Schreibstil<small>${escapeHtml(profile.communicationStyle || "Sachlich")} · Für neue Bürotexte</small></span><span aria-hidden="true">›</span></button>
      </div>
      ${profile.profilValidierung?.state !== "vollstaendig" ? renderProfileReleaseStatus() : ""}
    </div>

    <div class="stg-section">
      <span class="stg-label">Darstellung</span>
      <div class="stg-group">
        <div class="stg-row stg-row--stack">
          <span class="stg-row-label">Erscheinungsbild</span>
          <div class="theme-toggle">
            ${[["dark", "Dunkel"], ["light", "Hell"], ["system", "Auto"]].map(([value, label]) =>
              `<button class="theme-option ${getThemePref() === value ? "active" : ""}" type="button" data-theme-set="${value}">${label}</button>`
            ).join("")}
          </div>
        </div>
      </div>
    </div>

    <div class="stg-section">
      <span class="stg-label">Mitteilungen</span>
      <div class="stg-group">
        <div class="stg-row">
          <div style="flex:1;min-width:0">
            <div class="stg-row-label">Push-Benachrichtigungen</div>
            ${pushBlocked ? `<div class="stg-row-sublabel">In den Browser-Einstellungen erlauben</div>` : ""}
          </div>
          <label class="stg-toggle">
            <input type="checkbox" data-enable-push aria-label="Push-Benachrichtigungen" ${push.enabled && pushPermissionState() === "granted" ? "checked" : ""} ${!pushSupported || pushBlocked ? "disabled" : ""}/>
            <span class="stg-toggle-track"></span>
            <span class="stg-toggle-thumb"></span>
          </label>
        </div>
        ${isAdmin ? `
        <div class="stg-row">
          <span class="stg-row-label">Push-Test</span>
          <button class="secondary-button compact-button" type="button" data-test-push ${pushTestDisabled ? "disabled" : ""} style="flex-shrink:0;width:auto;padding:0 14px">Senden</button>
        </div>` : ""}
      </div>
      ${isAccountMode() && currentUser ? (() => {
        const ns = currentUser.notificationSettings || {};
        const cats = [
          { id: "briefing",   label: "Morgenbriefing",   sub: "Tägliche Zusammenfassung" },
          { id: "lage",       label: "Lage",             sub: "Neue politische Entwicklungen" },
          { id: "radar",      label: "Radar",            sub: "Neue Erwähnungen" },
          { id: "crisis",     label: "Krisen",           sub: "Erkannte Risiken" },
          { id: "opportunity",label: "Chancen",          sub: "Erkannte Möglichkeiten" },
          { id: "statement",  label: "Statement",        sub: "Reaktionen empfohlen" }
        ];
        return `<div class="stg-group" style="margin-top:8px">
          <div class="stg-row" style="padding-bottom:4px">
            <span class="stg-row-label" style="font-weight:600;color:var(--text)">Kategorien</span>
          </div>
          ${cats.map(c => {
            const on = ns[c.id] !== false;
            return `<div class="stg-row">
              <div style="flex:1;min-width:0">
                <div class="stg-row-label">${escapeHtml(c.label)}</div>
                <div class="stg-row-sublabel">${escapeHtml(c.sub)}</div>
              </div>
              <label class="stg-toggle">
                <input type="checkbox" data-notif-toggle="${escapeAttribute(c.id)}" aria-label="${escapeAttribute(c.label)}" ${on ? "checked" : ""}/>
                <span class="stg-toggle-track"></span>
                <span class="stg-toggle-thumb"></span>
              </label>
            </div>`;
          }).join("")}
        </div>`;
      })() : ""}
    </div>

    ${isAdmin ? `
    <div class="stg-section">
      <span class="stg-label">System</span>
      <div class="stg-group">
        <div class="stg-row">
          <span class="stg-row-label">Status</span>
          <span class="stg-row-action">${systemBadge}</span>
        </div>
        ${opsStatusLoaded ? `
        <div class="stg-row">
          <div style="flex:1;min-width:0">
            <div class="stg-row-label">Quellen</div>
            <div class="stg-row-sublabel">${escapeHtml(`${crawl?.checkedSources || 0} geprüft · ${crawl?.failedSources || 0} Fehler`)}</div>
          </div>
          <button class="secondary-button compact-button" type="button" data-run-crawl style="flex-shrink:0;width:auto;padding:0 14px">Prüfen</button>
        </div>
        <div class="stg-row">
          <span class="stg-row-label">KI</span>
          <span class="stg-row-value">${escapeHtml(ops.ai?.enabled ? (ops.ai.model || "Aktiv") : "Nicht aktiv")}</span>
        </div>` : ""}
      </div>
    </div>` : ""}

    <div class="stg-section">
      <span class="stg-label">Datenschutz</span>
      <div class="stg-group">
        <div class="stg-row stg-row--tappable" role="button" data-privacy-export>
          <span class="stg-row-label">Daten exportieren</span>
          <span class="stg-row-chevron">›</span>
        </div>
        <a class="stg-row stg-row--tappable" href="/datenschutz" target="_blank" rel="noopener noreferrer" style="text-decoration:none">
          <span class="stg-row-label">Datenschutzhinweise</span>
          <span class="stg-row-chevron">›</span>
        </a>
        <a class="stg-row stg-row--tappable" href="/impressum" target="_blank" rel="noopener noreferrer" style="text-decoration:none">
          <span class="stg-row-label">Impressum</span>
          <span class="stg-row-chevron">›</span>
        </a>
        <div class="stg-row stg-row--tappable stg-row--danger" role="button" data-privacy-delete>
          <span class="stg-row-label">Daten löschen</span>
          <span class="stg-row-chevron" style="color:var(--danger,#ff5d6c)">›</span>
        </div>
      </div>
    </div>

    ${isAccountMode() && currentUser ? `
    <div class="stg-section">
      <span class="stg-label">Zugang</span>
      <div class="stg-group">
        <div class="stg-row stg-row--tappable" role="button" data-password-change>
          <span class="stg-row-label">Passwort ändern</span>
          <span class="stg-row-chevron">›</span>
        </div>
      </div>
    </div>
    <div class="stg-section">
      <div class="stg-group">
        <div class="stg-row stg-row--tappable" role="button" data-logout>
          <span class="stg-row-label">Abmelden</span>
        </div>
      </div>
    </div>` : ""}

    <p class="stg-version">Helmut · v1.0${appBuildVersion ? ` · Build ${escapeHtml(appBuildVersion)}` : ""}</p>
  `;
}



function topProfileTopicsForView() {
  const prioritized = Object.entries(profile?.topicPriorities || {})
    .sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))
    .map(([topic]) => topic);
  return uniqueViewList([...prioritized, ...(profile?.focusTopics || [])]).slice(0, 8);
}

function asTextList(value) {
  if (Array.isArray(value)) return value.map((entry) => String(entry || "").trim()).filter(Boolean);
  return String(value || "")
    .split(/\n|,/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function uniqueViewList(items) {
  const seen = new Set();
  return (items || []).filter((item) => {
    const key = String(item || "").trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueValueOptions(options) {
  const seen = new Set();
  return (options || []).filter(([value]) => {
    const key = String(value || "").trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function constituencyOptionsForState(state, currentValue = "") {
  const options = constituencyOptionsByState[state] || [];
  const values = [currentValue, ...options, "Noch offen"].filter(Boolean);
  return uniqueViewList(values).map((value) => [value, value]);
}

function updateConstituencySelect(state) {
  const select = app.querySelector("[data-constituency-select]");
  if (!select) return;
  const currentValue = select.value;
  const options = constituencyOptionsForState(state, currentValue);
  select.innerHTML = options.map(([value, label]) => `<option value="${escapeAttribute(value)}" ${value === currentValue ? "selected" : ""}>${escapeHtml(label)}</option>`).join("");
}

function learningSummary(learning) {
  if (!learning || !learning.eventCount) return "Noch keine Rückmeldungen gespeichert.";
  return `${learning.eventCount} Rückmeldungen gespeichert. Die Priorisierung ändern sie derzeit nicht.`;
}

function pushPermissionState() {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

function browserPushSupported() {
  return Boolean("serviceWorker" in navigator && "PushManager" in window && "Notification" in window);
}

function pushEnabledKey() {
  return `${pushEnabledStorageKey}:${activePoliticianId}:${previewMode ? "preview" : "live"}`;
}

async function loadPushConfig() {
  const context = privateAccessContext();
  if (!privateAccessIsCurrent(context)) throw privateAccessChanged();
  const configResponse = await fetchWithTimeout(`/api/push/public-key?${apiScopeQuery()}`);
  const config = configResponse.ok ? await configResponse.json() : null;
  if (!privateAccessIsCurrent(context)) throw privateAccessChanged();
  pushConfig = config;
  return pushConfig;
}

function applicationServerKeyMatches(subscription, desiredKey) {
  const current = subscription && subscription.options && subscription.options.applicationServerKey;
  if (!current) return false;
  const a = new Uint8Array(current);
  const b = desiredKey instanceof Uint8Array ? desiredKey : new Uint8Array(desiredKey);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function ensurePushSubscription(options = {}) {
  const { prompt = true } = options;
  if (!browserPushSupported()) {
    throw new Error("Push wird auf diesem Gerät nicht unterstützt");
  }
  await loadPushConfig();
  if (!pushConfig?.enabled || !pushConfig.publicKey) {
    throw new Error("Push ist serverseitig noch nicht konfiguriert");
  }
  const permission = Notification.permission === "granted"
    ? "granted"
    : prompt
      ? await Notification.requestPermission()
      : Notification.permission;
  if (permission !== "granted") {
    throw new Error("Benachrichtigungen nicht aktiviert");
  }
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const desiredKey = urlBase64ToUint8Array(pushConfig.publicKey);
  let existing = await registration.pushManager.getSubscription();
  // Bestehendes Abo nur weiterverwenden, wenn es mit dem aktuellen VAPID-Key
  // erstellt wurde. Nach einem Key-Wechsel sonst dauerhaft 403 -> neu abonnieren.
  if (existing && !applicationServerKeyMatches(existing, desiredKey)) {
    try { await existing.unsubscribe(); } catch (error) { /* altes Abo ignorieren */ }
    existing = null;
  }
  const subscription = existing || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: desiredKey
  });
  const response = await fetchWithTimeout(`/api/push/subscribe?${apiScopeQuery()}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription })
  });
  if (!response.ok) throw new Error(`Push subscribe failed: ${response.status}`);
  const result = await response.json().catch(() => ({}));
  pushConfig = {
    ...(pushConfig || {}),
    subscriptionCount: Math.max(1, Number(pushConfig?.subscriptionCount || 0)),
    latestReason: ""
  };
  if (opsStatus?.store?.push) {
    opsStatus.store.push.subscriptions = Math.max(1, Number(opsStatus.store.push.subscriptions || 0));
    opsStatus.store.push.latestReason = "";
  }
  try {
    window.localStorage.setItem(pushEnabledKey(), "1");
  } catch {
    // The browser permission is still valid even when localStorage is unavailable.
  }
  return result?.id ? { subscription, id: result.id } : subscription;
}

async function enablePushNotifications() {
  await ensurePushSubscription();
  showToast("Push aktiviert");
  render();
}

async function sendTestPush() {
  if (pushPermissionState() === "denied") {
    throw new Error("Benachrichtigungen sind im Browser blockiert");
  }
  await ensurePushSubscription();
  const response = await fetchWithTimeout(`/api/push/test?${apiScopeQuery()}`, { method: "POST" });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(text || `Push test failed: ${response.status}`);
  }
  const result = await response.json();
  if (result.skipped) {
    throw new Error(result.reason || "Kein Push gesendet");
  }
  if (opsStatus?.store?.push) {
    opsStatus.store.push.latestDelivered = Number(result.event?.delivered || 1);
    opsStatus.store.push.latestEventAt = result.event?.createdAt || new Date().toISOString();
    opsStatus.store.push.latestReason = "";
  }
  showToast("Test-Push gesendet");
}

function schedulePushAutoSync() {
  if (pushAutoSyncStarted || previewMode || !browserPushSupported()) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  pushAutoSyncStarted = true;
  window.setTimeout(() => {
    ensurePushSubscription({ prompt: false })
      .catch((error) => console.warn("Push auto sync skipped", error));
  }, 1200);
}

function urlBase64ToUint8Array(value) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}


// Mandatsebene fuer das Formular (Spiegel von config.parliamentTypeOf, nur Anzeige):
// explizites parliamentType -> politische_ebene -> legacy politicalLevel.
// Review-Fix: KEIN stiller Bundestag-Default mehr — bei unbekannter Ebene ""
// (das Formular zeigt dann "Bitte wählen" und persistiert erst eine BEWUSSTE
// Auswahl; vorher wurde 'Bundestag' beim ersten Speichern dauerhaft geraten,
// fuer kuenftige Landtags-Profile falsch). Spiegelbildlich zum Server
// (config.parliamentTypeOf liefert ebenfalls ehrlich "").
function profileParliamentType() {
  const explicit = String(profile && profile.parliamentType || "").toLowerCase();
  if (explicit.includes("landtag")) return "Landtag";
  if (explicit.includes("bundestag")) return "Bundestag";
  const ebene = String(profile && profile.politische_ebene || "").toLowerCase();
  if (ebene.includes("landtag")) return "Landtag";
  if (ebene.includes("bundestag")) return "Bundestag";
  const level = String(profile && profile.politicalLevel || "").toLowerCase();
  if (level.startsWith("land")) return "Landtag";
  if (level.startsWith("bund")) return "Bundestag";
  return "";
}

// Profil-Freigabestatus (Onboarding, Audit-Fix 2026-07): macht sichtbar, ob das
// Profil vollstaendig/einsatzbereit ist oder welche Pflichtangaben fehlen —
// fehlende Angaben duerfen nicht still zu schlechten Ergebnissen fuehren.
// Datenquelle: profil.profilValidierung (Server, validateProfile) — keine
// Client-Doppellogik.
function renderProfileReleaseStatus() {
  const val = profile && profile.profilValidierung;
  if (!val || !val.state) return "";
  const ready = val.state === "vollstaendig";
  const label = ready ? "Vollständig und einsatzbereit" : "Unvollständig — noch nicht freigegeben";
  const detail = ready
    ? "Alle Pflichtangaben vorhanden. Helmut kann dieses Mandat voll versorgen."
    : (Array.isArray(val.missingRequiredLabels) && val.missingRequiredLabels.length
        ? `Es fehlen: ${val.missingRequiredLabels.join(", ")}.`
        : String(val.reason || ""));
  return `
    <section class="profile-release ${ready ? "profile-release--ready" : "profile-release--open"}" aria-live="polite">
      <b>${escapeHtml(label)}</b>
      <p>${escapeHtml(detail)}</p>
    </section>`;
}

// Die drei Profilseiten speichern nur ihren eigenen Bereich. Ungespeicherte
// Angaben bleiben bei einem Rebuild erhalten, aber niemals beim Mandatswechsel.
function isProfileEditorView(view = currentView) {
  return ["profile-settings", "profile-topics", "profile-style"].includes(view);
}
function profileEditorSection() {
  return currentView === "profile-topics" ? "topics" : currentView === "profile-style" ? "style" : "mandate";
}
function profileEditorTopics(p = profile) {
  const priorities = p?.topicPriorities || {};
  return uniqueViewList(Array.isArray(p?.focusTopics) ? p.focusTopics
    : Object.keys(priorities).filter(t => Number(priorities[t]) >= 3));
}
function profileEditorInitial(section) {
  const list = value => Array.isArray(value) ? [...value] : value ? [value] : [];
  if (section === "topics") {
    const topics = profileEditorTopics();
    return { focusTopics: topics, topicPriorities: Object.fromEntries(topics.map(topic => [topic, Number(profile.topicPriorities?.[topic]) || 1])) };
  }
  if (section === "style") return { communicationStyle: profile.communicationStyle || "Sachlich",
    mainQuestion: profile.mainQuestion || "", publicPositions: list(profile.publicPositions),
    keyAudiences: list(profile.keyAudiences), riskTopics: list(profile.riskTopics),
    opportunityTopics: list(profile.opportunityTopics) };
  return { fullName: profile.fullName || "", party: profile.party || "", faction: profile.faction || "",
    parliamentType: profileParliamentType(), state: profile.state || "", constituency: profile.constituency || "",
    location: profile.location || "", committees: uniqueViewList(list(profile.committees).concat(profile.committee || [])) };
}
function profileEditorState() {
  const section = profileEditorSection();
  if (!profileEditorDraft || profileEditorDraft.id !== profile.id || profileEditorDraft.section !== section) {
    const values = profileEditorInitial(section);
    profileEditorDraft = { id: profile.id, section, values, baseline: JSON.stringify(values) };
  }
  return profileEditorDraft;
}
function profileEditorHasChanges() {
  return Boolean(profileEditorDraft && profileEditorDraft.id === profile?.id
    && JSON.stringify(profileEditorDraft.values) !== profileEditorDraft.baseline);
}
function allowProfileEditorLeave() {
  if (profileEditorSaving) { showToast("Ihr Profil wird gerade gespeichert."); return false; }
  if (profileEditorHasChanges() && !window.confirm("Ungespeicherte Änderungen verwerfen?")) return false;
  profileEditorDraft = null;
  return true;
}
function profileEditorReadForm(form) {
  if (!privateFormIsCurrent(form)) return;
  const draft = profileEditorState(), data = new FormData(form), value = key => String(data.get(key) || "").trim();
  if (draft.section === "mandate") {
    for (const key of ["fullName", "party", "faction", "parliamentType", "state", "constituency", "location"]) draft.values[key] = value(key);
    const selected = data.getAll("committees").map(String);
    // Die sichtbare alphabetische Liste darf den bisherigen Primaerausschuss
    // nicht nebenbei aendern. Neue Auswahlen kommen hinter den erhaltenen Bestand.
    draft.values.committees = [...draft.values.committees.filter(value => selected.includes(value)),
      ...selected.filter(value => !draft.values.committees.includes(value))];
  } else if (draft.section === "style") {
    draft.values.communicationStyle = value("communicationStyle");
    draft.values.mainQuestion = value("mainQuestion");
    for (const key of ["publicPositions", "keyAudiences", "riskTopics", "opportunityTopics"]) draft.values[key] = lines(value(key));
  } else {
    const priorities = {};
    for (const [key, val] of data) if (key.startsWith("topicPriority:")) priorities[key.slice(14)] = Number(val);
    draft.values = { focusTopics: Object.keys(priorities), topicPriorities: priorities };
  }
  const state = form.querySelector("[data-profile-change-status]");
  if (state) state.textContent = profileEditorHasChanges() ? "Ungespeicherte Änderungen" : "";
  const count = form.querySelector("[data-committee-count]");
  if (count) count.textContent = draft.values.committees?.length ? `${draft.values.committees.length} ausgewählt` : "Auswählen";
}
function profileEditorRow(name, label, value, options, attrs = "") {
  const control = options
    ? `<select name="${escapeAttribute(name)}" ${attrs}>${profileChoiceOptions(value, options, "Auswählen")}</select>`
    : `<input name="${escapeAttribute(name)}" value="${escapeAttribute(value)}" autocomplete="name" ${attrs}>`;
  return `<label class="profile-editor-row"><span>${escapeHtml(label)}</span>${control}</label>`;
}
function profileEditorGroup(label, content) {
  return `<section class="profile-editor-section"><h2>${escapeHtml(label)}</h2><div class="profile-editor-group">${content}</div></section>`;
}
function profileEditorArea(name, label, value, hint = "Ein Eintrag pro Zeile.") {
  return `<label class="profile-editor-area"><span>${escapeHtml(label)}</span><textarea name="${escapeAttribute(name)}" rows="3">${escapeHtml(Array.isArray(value) ? value.join("\n") : value || "")}</textarea><small>${escapeHtml(hint)}</small></label>`;
}
function profileEditorDisclosure(label, content, summary = "", attrs = "") {
  return `<details class="profile-editor-disclosure" ${attrs}><summary><span>${escapeHtml(label)}</span><span class="profile-editor-summary">${summary}<i aria-hidden="true">›</i></span></summary><div class="profile-editor-disclosed">${content}</div></details>`;
}
function profileCommitteeOptions(values) {
  return uniqueViewList([...(values || []), ...committeeOptions]).sort((a,b) => a.localeCompare(b, "de"));
}
function renderProfileMandateEditor(d) {
  const personal = profileEditorRow("fullName", "Name", d.fullName, null, 'required maxlength="160"')
    + profileEditorRow("party", "Partei", d.party, profilePartyOptions)
    + profileEditorRow("faction", "Fraktion", d.faction, profileFactionOptions)
    + profileEditorRow("parliamentType", "Mandat", d.parliamentType, ["Bundestag", "Landtag"], 'data-profile-level required');
  const region = profileEditorRow("state", "Bundesland", d.state, federalStateOptions, 'data-state-select')
    + profileEditorRow("constituency", "Wahlkreis", d.constituency, profileConstituencyOptions(d.parliamentType, d.state, d.constituency), 'data-constituency-select')
    + profileEditorRow("location", "Ort", d.location, locationOptionsForState(d.state), 'data-location-select');
  const committees = profileCommitteeOptions(d.committees).map(value => `<label class="profile-editor-check"><input type="checkbox" name="committees" value="${escapeAttribute(value)}" ${d.committees.includes(value) ? "checked" : ""}><span>${escapeHtml(value)}</span></label>`).join("");
  return profileEditorGroup("Über Sie", personal) + profileEditorGroup("Region", region)
    + profileEditorGroup("Fachliche Arbeit", profileEditorDisclosure("Ausschüsse", committees,
      `<span data-committee-count>${d.committees.length ? `${d.committees.length} ausgewählt` : "Auswählen"}</span>`))
    + '<p class="profile-editor-help" data-profile-catalog-status role="status"></p>';
}
function profilePriorityLabel(value) {
  return Number(value) >= 4 ? "Sehr wichtig" : Number(value) >= 3 ? "Wichtig" : "Normal";
}
function renderProfileTopicsEditor(d) {
  const rows = d.focusTopics.map(topic => {
    const n = Number(d.topicPriorities[topic]) || 1;
    // Altwerte2/4 bleiben unangetastet, bis eine bewusste Auswahl erfolgt.
    const options = [[n === 2 ? 2 : 1,"Normal"],[3,"Wichtig"],[n === 4 ? 4 : 5,"Sehr wichtig"]];
    return `<label class="profile-editor-row profile-editor-topic"><span>${escapeHtml(topic)}</span><select name="topicPriority:${escapeAttribute(topic)}" aria-label="Priorität für ${escapeAttribute(topic)}" data-profile-topic-priority>${options.map(([v,label]) => `<option value="${v}" ${n === v ? "selected" : ""}>${label}</option>`).join("")}<option value="0">Thema entfernen</option></select></label>`;
  }).join("");
  const available = uniqueViewList([...priorityTopics, ...Object.keys(profile.topicPriorities || {}), ...(profile.focusTopics || []), ...(profile.reportingTopics || [])]).filter(topic => !d.focusTopics.includes(topic));
  const picker = available.map(topic => `<button type="button" data-profile-add-topic="${escapeAttribute(topic)}">${escapeHtml(topic)}<span aria-hidden="true">＋</span></button>`).join("");
  return `<div class="profile-editor-lead"><h2>Was ist Ihnen wichtig?</h2><p>Wählen Sie Ihre wichtigsten Themen.</p></div>
    ${rows ? `<div class="profile-editor-group">${rows}</div>` : '<p class="profile-editor-empty">Noch keine Schwerpunkte ausgewählt.</p>'}
    ${available.length ? `<details class="profile-topic-picker"><summary>＋ Thema hinzufügen</summary><div>${picker}</div></details>` : ""}
    <p class="profile-editor-note">Für Themenauswahl und Briefings.</p>
    <p class="profile-editor-help">Je wichtiger ein passendes Thema, desto höher seine Gewichtung. Neue Quellen fließen im nächsten regulären Lauf ein.</p>`;
}
function renderProfileStyleEditor(d) {
  const styles = uniqueViewList(["Sachlich", "Lösungsorientiert", "Vermittelnd", d.communicationStyle]);
  const tone = styles.map(style => `<label class="profile-editor-check profile-editor-tone"><span>${escapeHtml(style)}</span><input type="radio" name="communicationStyle" value="${escapeAttribute(style)}" ${style === d.communicationStyle ? "checked" : ""}></label>`).join("");
  const other = profileEditorArea("mainQuestion", "Leitfrage", d.mainQuestion, "Eigene Notiz für die redaktionelle Prüfung.")
    + profileEditorArea("riskTopics", "Sensible Themen", d.riskTopics)
    + profileEditorArea("opportunityTopics", "Chancen", d.opportunityTopics);
  return '<p class="profile-editor-subtitle">Der gewählte Ton gilt für neue Bürotexte. Persönliche Angaben bleiben als Notizen im Profil.</p>' + profileEditorGroup("Ton", tone)
    + profileEditorGroup("Optional",
      profileEditorDisclosure("Eigene Positionen", profileEditorArea("publicPositions", "Eigene Positionen", d.publicPositions), d.publicPositions.length ? "Hinterlegt" : "")
      + profileEditorDisclosure("Zielgruppen", profileEditorArea("keyAudiences", "Zielgruppen", d.keyAudiences), d.keyAudiences.length ? "Hinterlegt" : "")
      + profileEditorDisclosure("Weitere Hinweise", other))
    + '<p class="profile-editor-help">Nur ergänzen, was Helmut wissen soll.</p>';
}
function renderProfileSettingsView() {
  const draft = profileEditorState(), d = draft.values;
  const title = { mandate:"Mandat", topics:"Schwerpunkte", style:"Schreibstil" }[draft.section];
  return `<form id="profileForm" class="profile-editor" data-profile-section="${draft.section}" aria-label="${title} bearbeiten">
    <div class="profile-editor-toolbar"><button type="button" data-view="settings" class="profile-editor-back">${uiIcon("back")}Profil</button><button type="submit" class="profile-editor-done" ${profileEditorSaving ? "disabled" : ""}>${profileEditorSaving ? "Speichern…" : "Fertig"}</button></div>
    <h1>${title}</h1>
    ${draft.section === "mandate" ? renderProfileMandateEditor(d) : draft.section === "topics" ? renderProfileTopicsEditor(d) : renderProfileStyleEditor(d)}
    <p class="profile-editor-change-status" data-profile-change-status aria-live="polite">${profileEditorHasChanges() ? "Ungespeicherte Änderungen" : ""}</p>
    <p class="profile-editor-error" data-profile-save-error role="alert"></p>
  </form>`;
}
function profileChoiceOptions(value, options, placeholder = "Auswählen") {
  const current = String(value || "");
  const entries = uniqueViewList([current, ...(options || [])]).filter(Boolean);
  return `<option value="" ${current ? "" : "selected"}>${escapeHtml(placeholder)}</option>`
    + entries.map(option => `<option value="${escapeAttribute(option)}" ${option === current ? "selected" : ""}>${escapeHtml(option)}</option>`).join("");
}
function locationOptionsForState(state) { return profileLocationsByState?.[state] || []; }
function profileConstituencyOptions(level, state, current = "") {
  const choices = profileConstituencies?.[level]?.[state] || [];
  return uniqueViewList([current, ...choices, "Kein Wahlkreis (Landesliste)"]);
}
async function loadProfileCatalogs() {
  if (profileLocationsByState && profileConstituencies) return;
  if (!profileCatalogRequest) profileCatalogRequest = (async () => {
    const [places, districts] = await Promise.all([
      fetchWithTimeout("/assets/profil-orte-20260930.json"), fetchWithTimeout("/assets/profil-wahlkreise.json")]);
    if (!places.ok || !districts.ok) throw new Error("Auswahllisten konnten nicht geladen werden.");
    const [placeData, districtData] = await Promise.all([places.json(), districts.json()]);
    if (!federalStateOptions.every(s => Array.isArray(placeData.locationsByState?.[s]) && placeData.locationsByState[s].length
      && Array.isArray(districtData.constituencies?.Bundestag?.[s]) && districtData.constituencies.Bundestag[s].length
      && Array.isArray(districtData.constituencies?.Landtag?.[s]) && districtData.constituencies.Landtag[s].length)) throw new Error("Auswahllisten sind unvollständig.");
    profileLocationsByState = placeData.locationsByState;
    profileConstituencies = districtData.constituencies;
  })().finally(() => { profileCatalogRequest = null; });
  return profileCatalogRequest;
}
function syncProfileRegionLists(form, reset = false) {
  const state = form.elements.state.value, level = form.elements.parliamentType.value;
  for (const [name, options] of [["constituency", profileConstituencyOptions(level, state)], ["location", locationOptionsForState(state)]]) {
    const select = form.elements[name];
    // Ein bewusster Ebenen-/Landwechsel verlangt eine neue passende Auswahl.
    const value = reset ? "" : select.value;
    select.innerHTML = profileChoiceOptions(value, options, state ? "Auswählen" : "Zuerst Bundesland wählen");
    select.disabled = profileEditorSaving || !state || (name === "constituency" && !level);
  }
}
function lockProfileEditor(form) {
  form.querySelectorAll("input, select, textarea, button").forEach(control => { control.disabled = true; });
}
function bindProfileEditor(form) {
  if (profileEditorSaving) lockProfileEditor(form);
  form.addEventListener("input", () => profileEditorReadForm(form));
  form.addEventListener("change", event => {
    if (event.target.matches("[data-state-select], [data-profile-level]")) syncProfileRegionLists(form, true);
    profileEditorReadForm(form);
    if (event.target.matches("[data-profile-topic-priority]") && event.target.value === "0") {
      const topic = event.target.name.slice(14);
      delete profileEditorDraft.values.topicPriorities[topic];
      profileEditorDraft.values.focusTopics = profileEditorDraft.values.focusTopics.filter(t => t !== topic);
      render();
    }
  });
  form.querySelectorAll("[data-profile-add-topic]").forEach(button => button.addEventListener("click", () => {
    if (!privateFormIsCurrent(form)) return;
    profileEditorReadForm(form);
    const topic = button.dataset.profileAddTopic;
    profileEditorDraft.values.focusTopics.push(topic);
    profileEditorDraft.values.topicPriorities[topic] = 3;
    render();
    const select = [...app.querySelectorAll("[data-profile-topic-priority]")].find(el => el.name === `topicPriority:${topic}`);
    select?.focus();
  }));
  form.addEventListener("submit", event => { event.preventDefault(); saveProfileFromForm(form); });
  if (form.dataset.profileSection === "mandate") {
    syncProfileRegionLists(form);
    const context = privateAccessContext();
    loadProfileCatalogs().then(() => {
      if (privateAccessIsCurrent(context) && app.contains(form)) syncProfileRegionLists(form);
    }).catch(() => {
      if (!privateAccessIsCurrent(context) || !app.contains(form)) return;
      form.querySelector("[data-profile-catalog-status]").innerHTML = 'Auswahllisten gerade nicht erreichbar. <button type="button" data-profile-retry-catalog>Erneut versuchen</button>';
      form.querySelector("[data-profile-retry-catalog]").addEventListener("click", () => {
        loadProfileCatalogs().then(() => {
          if (!privateAccessIsCurrent(context) || !app.contains(form)) return;
          syncProfileRegionLists(form); form.querySelector("[data-profile-catalog-status]").textContent = "";
        }).catch(() => showToast("Auswahllisten konnten nicht geladen werden."));
      });
    });
  }
}

function profileChoiceSelect(name, label, value, options, attrs = "") {
  return `<label class="profile-field"><span>${escapeHtml(label)}</span><select name="${escapeAttribute(name)}" ${attrs}>${profileChoiceOptions(value, options)}</select></label>`;
}

function profileSelect(name, label, value, options) {
  return `
    <label class="profile-field">
      <span>${escapeHtml(label)}</span>
      <select name="${escapeHtml(name)}">
        ${options.map((option) => `<option value="${escapeAttribute(option)}" ${option === value ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}
      </select>
    </label>
  `;
}

function profileValueSelect(name, label, value, options) {
  return `
    <label class="profile-field">
      <span>${escapeHtml(label)}</span>
      <select name="${escapeHtml(name)}">
        ${options.map(([optionValue, optionLabel]) => `<option value="${escapeAttribute(optionValue)}" ${optionValue === value ? "selected" : ""}>${escapeHtml(optionLabel)}</option>`).join("")}
      </select>
    </label>
  `;
}

function profileSelectWithAttrs(name, label, value, options, attrs = "") {
  const normalizedValue = value || options[0] || "";
  const cleanOptions = uniqueViewList([normalizedValue, ...options]).filter(Boolean);
  return `
    <label class="profile-field">
      <span>${escapeHtml(label)}</span>
      <select name="${escapeHtml(name)}" ${attrs}>
        ${cleanOptions.map((option) => `<option value="${escapeAttribute(option)}" ${option === normalizedValue ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}
      </select>
    </label>
  `;
}

function profileValueSelectWithAttrs(name, label, value, options, attrs = "") {
  const normalizedValue = value || options[0]?.[0] || "";
  const cleanOptions = uniqueValueOptions([[normalizedValue, normalizedValue], ...options]);
  return `
    <label class="profile-field">
      <span>${escapeHtml(label)}</span>
      <select name="${escapeHtml(name)}" ${attrs}>
        ${cleanOptions.map(([optionValue, optionLabel]) => `<option value="${escapeAttribute(optionValue)}" ${optionValue === normalizedValue ? "selected" : ""}>${escapeHtml(optionLabel)}</option>`).join("")}
      </select>
    </label>
  `;
}

function profileField(name, label, value) {
  return `
    <label class="profile-field">
      <span>${escapeHtml(label)}</span>
      <input name="${escapeHtml(name)}" value="${escapeHtml(value || "")}" />
    </label>
  `;
}

function profileArea(name, label, value) {
  const text = Array.isArray(value) ? value.join("\n") : value || "";
  return `
    <label class="profile-field wide">
      <span>${escapeHtml(label)}</span>
      <textarea name="${escapeHtml(name)}" rows="4">${escapeHtml(text)}</textarea>
    </label>
  `;
}

function checkboxGroup(name, selectedValues, options) {
  const selected = new Set((selectedValues || []).filter(Boolean));
  return `
    <div class="choice-grid">
      ${options.map((option) => `
        <label class="choice-pill">
          <input type="checkbox" name="${escapeAttribute(name)}" value="${escapeAttribute(option)}" ${selected.has(option) ? "checked" : ""} />
          <span>${escapeHtml(option)}</span>
        </label>
      `).join("")}
    </div>
  `;
}

function radioGroup(name, value, options) {
  return `
    <div class="choice-grid compact">
      ${options.map((option) => `
        <label class="choice-pill">
          <input type="radio" name="${escapeAttribute(name)}" value="${escapeAttribute(option)}" ${option === value ? "checked" : ""} />
          <span>${escapeHtml(option)}</span>
        </label>
      `).join("")}
    </div>
  `;
}

function radioValueGroup(name, value, options) {
  return `
    <div class="choice-grid compact">
      ${options.map(([optionValue, optionLabel]) => `
        <label class="choice-pill">
          <input type="radio" name="${escapeAttribute(name)}" value="${escapeAttribute(optionValue)}" ${optionValue === value ? "checked" : ""} />
          <span>${escapeHtml(optionLabel)}</span>
        </label>
      `).join("")}
    </div>
  `;
}

function priorityControl(topic, value) {
  return `
    <label class="priority-row">
      <span>${escapeHtml(topic)}</span>
      <input type="range" min="1" max="5" step="1" name="topicPriority:${escapeAttribute(topic)}" value="${escapeAttribute(String(value))}" />
      <b>${escapeHtml(String(value))}</b>
    </label>
  `;
}

function inferTopicPriority(topic) {
  const focus = new Set((profile.focusTopics || []).map((entry) => entry.toLowerCase()));
  return focus.has(topic.toLowerCase()) ? 4 : 2;
}

function selectedDecision() {
  return decisions.find((decision) => decision.id === selectedDecisionId) || helmutBriefings.find((decision) => decision.id === selectedDecisionId) || decisions[0] || {
    id: "",
    signalId: "",
    title: "Noch kein Briefing",
    priorityLabel: "Profil",
    priorityType: "ignore",
    summary: "Für dieses Mandat liegt noch keine eigene politische Lage vor.",
    action: "Vervollständige das Mandatsprofil und starte danach ein neues Briefing.",
    statement: "",
    whyNow: "",
    whyItMatters: "",
    inaction: "",
    sources: []
  };
}

async function apiSend(method, path, body) {
  const generation = privateAccessGeneration;
  const options = { method, headers: { "Content-Type": "application/json" } };
  if (body !== undefined) options.body = JSON.stringify(body);
  const res = await fetchWithTimeout(path, options);
  let json = null;
  try {
    json = await res.json();
  } catch {}
  if (generation !== privateAccessGeneration) throw privateAccessChanged();
  return { ok: res.ok, status: res.status, json };
}

function bindAccountActions() {
  bindPasswordToggles(app);
  app.querySelectorAll("[data-logout]").forEach((button) => button.addEventListener("click", () => logout()));
  app.querySelectorAll("[data-password-change]").forEach((row) => row.addEventListener("click", () => requestPasswordChange(row)));
  app.querySelectorAll("[data-profile-switch]").forEach((select) => select.addEventListener("change", (event) => switchPolitician(event.target.value)));

  const dailyForm = app.querySelector("#dailyInputForm");
  if (dailyForm) {
    dailyForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const err = app.querySelector("#dailyInputError");
      if (err) err.textContent = "";
      const fd = new FormData(dailyForm);
      const body = {
        title: fd.get("title"),
        datetime: fd.get("datetime"),
        context: fd.get("context"),
        goal: fd.get("goal"),
        desiredPrep: fd.get("desiredPrep")
      };
      const res = await apiSend("POST", `/api/daily-inputs?${apiScopeQuery()}`, body);
      if (!res.ok) {
        if (err) err.textContent = res.json?.error || "Konnte nicht gespeichert werden.";
        return;
      }
      dailyInputsLoaded = false;
      await ensureViewData("daily-input");
      showToast("Eingetragen");
    });
  }

  app.querySelectorAll("[data-remove-daily-input]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.removeDailyInput;
      const res = await apiSend("DELETE", `/api/daily-inputs/${encodeURIComponent(id)}?${apiScopeQuery()}`);
      if (res.ok) {
        dailyInputsLoaded = false;
        await ensureViewData("daily-input");
      }
    });
  });

  const createUserForm = app.querySelector("#createUserForm");
  if (createUserForm) {
    createUserForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const err = app.querySelector("#createUserError");
      if (err) err.textContent = "";
      const fd = new FormData(createUserForm);
      // Invite-Flow (§6): nur Vorname, Nachname, E-Mail, Rolle — KEIN Passwort.
      // Die Person setzt es selbst über den Einladungs-Link. Die politische
      // Profilkonfiguration (Partei, Ausschuss, Wahlkreis, ...) gehört nicht in
      // die Zugangserstellung — sie erfolgt im Onboarding bzw. in der Profil-
      // bearbeitung. Der Server akzeptiert diese Felder weiterhin optional
      // (andere Aufrufer/Altpfade); dieses Formular sendet sie schlicht nicht mehr.
      const fullName = [fd.get("firstName"), fd.get("lastName")].map((v) => String(v || "").trim()).filter(Boolean).join(" ");
      const body = { name: fullName, email: fd.get("email"), role: fd.get("role") };
      const res = await apiSend("POST", `/api/admin/users?${apiScopeQuery()}`, body);
      if (!res.ok) {
        if (err) err.textContent = res.json?.error || "Konnte nicht angelegt werden.";
        return;
      }
      // Einladungs-Link fuer den Kopierweg merken (uebersteht das Re-Rendern).
      if (res.json?.inviteUrl) {
        admLastInvite = { email: res.json.email, url: res.json.inviteUrl, purpose: "invite", mailSent: Boolean(res.json.mail?.sent) };
      }
      await admAfterMutation();
      showToast(res.json?.inviteUrl ? "Nutzer eingeladen — Link oben kopieren" : "Nutzer angelegt");
    });
  }

  // --- Mehrmandantenfaehigkeit Phase 4: Admin-Profilverwaltung (Aktionen) ---
  // Testbriefing (Trockenrechnung, 0 KI): zeigt, ob das Profil gerade Inhalte bekaeme.
  app.querySelectorAll("[data-profile-test-briefing]").forEach((button) => {
    button.addEventListener("click", async () => {
      const pid = button.dataset.profileTestBriefing;
      button.disabled = true;
      const prev = button.textContent;
      button.textContent = "Prüfe …";
      const res = await apiSend("POST", `/api/admin/profile/${encodeURIComponent(pid)}/test-briefing?${apiScopeQuery()}`, {});
      button.disabled = false;
      button.textContent = prev;
      if (res.ok && res.json) {
        showToast(`${res.json.zustand}: ${res.json.hinweis}`);
      } else {
        showToast("Testbriefing fehlgeschlagen.");
      }
    });
  });

  // Bearbeiten aufklappen.
  app.querySelectorAll("[data-profile-edit]").forEach((button) => {
    button.addEventListener("click", () => {
      const pid = button.dataset.profileEdit;
      const editor = app.querySelector(`[data-profile-editor="${pid}"]`);
      if (editor) editor.hidden = !editor.hidden;
    });
  });

  // Aktiv/Inaktiv umschalten (Profil-Ebene, unabhaengig vom Login).
  app.querySelectorAll("[data-profile-toggle-active]").forEach((button) => {
    button.addEventListener("click", async () => {
      const pid = button.dataset.profileToggleActive;
      const active = button.dataset.active === "1";
      const res = await apiSend("POST", `/api/admin/profile/${encodeURIComponent(pid)}?${apiScopeQuery()}`, { profileActive: !active });
      if (res.ok) {
        await admAfterMutation();
        showToast(active ? "Profil deaktiviert." : "Profil aktiviert.");
      } else {
        showToast("Konnte Status nicht ändern.");
      }
    });
  });

  // Speichern (KI-Budget, Onboarding-Status). Euro -> Cent; leer/0 -> Standard.
  app.querySelectorAll("[data-profile-save]").forEach((button) => {
    button.addEventListener("click", async () => {
      const pid = button.dataset.profileSave;
      const card = app.querySelector(`[data-profile-card="${pid}"]`);
      const msg = card ? card.querySelector(`[data-profile-msg="${pid}"]`) : null;
      const getField = (name) => card ? card.querySelector(`[data-edit-field="${name}"]`) : null;
      const eurToCent = (v) => {
        const s = String(v == null ? "" : v).trim();
        if (s === "") return 0; // 0 = Standard (Server setzt auf null)
        const num = Number(s.replace(",", "."));
        if (!Number.isFinite(num) || num < 0) return null; // ungueltig -> Validierung meldet fehlerhaft
        return Math.round(num * 100);
      };
      const body = {
        aiBudgetDailyCents: eurToCent(getField("aiBudgetDailyEur") && getField("aiBudgetDailyEur").value),
        aiBudgetMonthlyCents: eurToCent(getField("aiBudgetMonthlyEur") && getField("aiBudgetMonthlyEur").value),
        onboardingStatus: getField("onboardingStatus") && getField("onboardingStatus").value
      };
      if (msg) msg.textContent = "Wird gespeichert …";
      const res = await apiSend("POST", `/api/admin/profile/${encodeURIComponent(pid)}?${apiScopeQuery()}`, body);
      if (res.ok) {
        await admAfterMutation();
        showToast("Profil gespeichert.");
      } else if (msg) {
        msg.textContent = res.json?.error || "Speichern fehlgeschlagen.";
      }
    });
  });

  app.querySelectorAll("[data-toggle-user]").forEach((button) => {
    let confirmTimer = null;
    button.addEventListener("click", async () => {
      const id = button.dataset.toggleUser;
      const active = button.dataset.active === "1";
      if (active && !button.classList.contains("btn-confirm")) {
        button.classList.add("btn-confirm");
        button.textContent = "Wirklich?";
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          button.classList.remove("btn-confirm");
          button.textContent = "Deaktivieren";
        }, 3000);
        return;
      }
      clearTimeout(confirmTimer);
      button.classList.remove("btn-confirm");
      const res = await apiSend("PATCH", `/api/admin/users/${encodeURIComponent(id)}?${apiScopeQuery()}`, { active: !active });
      if (res.ok) {
        await admAfterMutation();
      }
    });
  });

  app.querySelectorAll("[data-billing-user]").forEach((input) => {
    input.addEventListener("change", async () => {
      const id = input.dataset.billingUser;
      const value = input.value || null;
      const res = await apiSend("PATCH", `/api/admin/users/${encodeURIComponent(id)}?${apiScopeQuery()}`, { paidUntil: value });
      if (res.ok) {
        await admAfterMutation();
        showToast(value ? `Bezahlt bis ${new Date(value).toLocaleDateString("de-DE")} gesetzt.` : "Abo-Datum entfernt.");
      }
    });
  });

  app.querySelectorAll("[data-admin-user-edit]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.adminUserEdit;
      if (expandedAdminUsers.has(id)) expandedAdminUsers.delete(id);
      else expandedAdminUsers.add(id);
      render();
    });
  });

  app.querySelectorAll("[data-customer-form]").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const id = form.dataset.customerForm;
      const err = app.querySelector(`[data-customer-error="${id}"]`);
      if (err) err.textContent = "";
      const fd = new FormData(form);
      const priceRaw = String(fd.get("pricePerMonth") || "").trim();
      const body = {
        status: fd.get("status"),
        customer: {
          pricePerMonth: priceRaw === "" ? null : Number(priceRaw),
          startDate: fd.get("startDate") || null,
          trialUntil: fd.get("trialUntil") || null,
          nextInvoice: fd.get("nextInvoice") || null,
          paymentStatus: fd.get("paymentStatus"),
          internalNote: String(fd.get("internalNote") || "")
        }
      };
      const submitButton = form.querySelector('button[type="submit"]');
      if (submitButton) { submitButton.disabled = true; submitButton.textContent = "Speichert…"; }
      try {
        const res = await apiSend("PATCH", `/api/admin/users/${encodeURIComponent(id)}?${apiScopeQuery()}`, body);
        if (!res.ok) {
          if (err) err.textContent = res.json?.error || "Speichern fehlgeschlagen.";
          return;
        }
        expandedAdminUsers.delete(id);
        await admAfterMutation();
        showToast("Gespeichert");
      } catch (error) {
        if (err) err.textContent = "Netzwerkfehler.";
      } finally {
        if (submitButton) { submitButton.disabled = false; submitButton.textContent = "Speichern"; }
      }
    });
  });

  app.querySelectorAll("[data-feedback-done]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.feedbackDone;
      button.disabled = true;
      try {
        const res = await apiSend("PATCH", `/api/admin/feedback/${encodeURIComponent(id)}?${apiScopeQuery()}`, { done: true });
        if (res.ok) {
          await admAfterMutation();
          showToast("Als erledigt markiert");
        } else {
          button.disabled = false;
          showToast("Fehler beim Speichern");
        }
      } catch (error) {
        button.disabled = false;
        showToast("Netzwerkfehler");
      }
    });
  });

  // Zugangslink erstellen (§6): ersetzt das alte admin-seitige Passwort-Setzen.
  // Der Server entscheidet den Zweck (Invite ohne Passwort / Reset mit Passwort).
  async function admCreateAccessLink(userId, errEl) {
    const res = await apiSend("POST", `/api/admin/users/${encodeURIComponent(userId)}/invite?${apiScopeQuery()}`, {});
    if (!res.ok) {
      const message = res.json?.error || "Link konnte nicht erstellt werden.";
      if (errEl) errEl.textContent = message; else showToast(message);
      return;
    }
    const users = admData.overview?.users || [];
    const target = users.find((user) => user.id === userId);
    admLastInvite = {
      email: target?.email || "",
      url: res.json.inviteUrl,
      purpose: res.json.purpose || "invite",
      mailSent: Boolean(res.json.mail?.sent)
    };
    await admAfterMutation();
    showToast("Zugangslink erstellt — oben kopieren");
  }

  const accessLinkForm = app.querySelector("#accessLinkForm");
  if (accessLinkForm) {
    accessLinkForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const err = app.querySelector("#accessLinkError");
      if (err) err.textContent = "";
      const fd = new FormData(accessLinkForm);
      await admCreateAccessLink(String(fd.get("userId") || ""), err);
    });
  }

  app.querySelectorAll("[data-admin-user-invite]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await admCreateAccessLink(button.dataset.adminUserInvite, null);
      } finally {
        // Bei Erfolg wurde laengst neu gerendert — bei Fehlern darf der Knopf
        // nicht dauerhaft tot bleiben (sonst ist "erneut senden" ausgesperrt).
        button.disabled = false;
      }
    });
  });

  const inviteCopyButton = app.querySelector("[data-adm-invite-copy]");
  if (inviteCopyButton) {
    inviteCopyButton.addEventListener("click", () => copyText(admLastInvite?.url || "", "Link konnte nicht kopiert werden"));
  }
  const inviteDismissButton = app.querySelector("[data-adm-invite-dismiss]");
  if (inviteDismissButton) {
    inviteDismissButton.addEventListener("click", () => {
      admLastInvite = null;
      render();
    });
  }

  const assignForm = app.querySelector("#assignForm");
  if (assignForm) {
    assignForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const err = app.querySelector("#assignError");
      if (err) err.textContent = "";
      const fd = new FormData(assignForm);
      const body = { userId: fd.get("userId"), politicianId: fd.get("politicianId") };
      if (!body.userId) {
        if (err) err.textContent = "Keine Referent:in vorhanden.";
        return;
      }
      const res = await apiSend("POST", `/api/admin/assignments?${apiScopeQuery()}`, body);
      if (!res.ok) {
        if (err) err.textContent = res.json?.error || "Zuweisung fehlgeschlagen.";
        return;
      }
      await admAfterMutation();
      showToast("Zugewiesen");
    });
  }

  app.querySelectorAll("[data-remove-assignment]").forEach((button) => {
    button.addEventListener("click", async () => {
      const body = { userId: button.dataset.user, politicianId: button.dataset.mandate };
      const res = await apiSend("DELETE", `/api/admin/assignments?${apiScopeQuery()}`, body);
      if (res.ok) {
        await admAfterMutation();
      }
    });
  });
}

function bindActions() {
  bindPrivateFormScopes();
  // Existing settings rows support Enter/Space; native buttons keep their
  // native keyboard behavior. No additional request handlers are introduced.
  app.querySelectorAll('.stg-row[role="button"], .stg-profile-row[role="button"]').forEach(row => {
    row.tabIndex = 0;
    row.addEventListener("keydown", event => {
      if (event.target === row && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        row.click();
      }
    });
  });
  app.querySelectorAll("[data-ui-lage-expand]").forEach(button => {
    button.addEventListener("click", () => {
      uiLageExpanded = !uiLageExpanded;
      if (!uiLageExpanded) uiLageSelectedId = "";
      render();
      app.querySelector("[data-ui-lage-expand]")?.focus({ preventScroll: true });
    });
  });
  // Master/detail selection is purely local; both viewport sizes use the same data.
  app.querySelectorAll("[data-ui-lage-select]").forEach(button => {
    button.addEventListener("click", () => {
      const listScroll = app.querySelector(".ui-page")?.scrollTop || 0;
      rememberLageHistory(button.dataset.uiLageSelect);
      uiLageSelectedId = button.dataset.uiLageSelect;
      uiLageDetailOpen = true;
      render();
      const mobile = window.matchMedia && window.matchMedia("(max-width: 767px)").matches;
      if (mobile) {
        app.querySelector(".ui-page")?.scrollTo({ top: 0 });
        app.querySelector(".ui-mobile-back")?.focus({ preventScroll: true });
      } else {
        // Kein animierter Ruecklauf vom Seitenanfang beim DOM-Neuaufbau.
        app.querySelector(".ui-page")?.scrollTo({ top: listScroll, behavior: "instant" });
        app.querySelector(".ui-lage-detail")?.scrollTo({ top: 0, behavior: "instant" });
        Array.from(app.querySelectorAll("[data-ui-lage-select]")).find(el => el.dataset.uiLageSelect === uiLageSelectedId)?.focus({ preventScroll: true });
      }
    });
  });
  app.querySelectorAll("[data-ui-lage-back]").forEach(button => {
    button.addEventListener("click", () => {
      if (lageHistoryEntry()?.kind === "detail") { window.history.back(); return; }
      uiLageDetailOpen = false;
      render();
      Array.from(app.querySelectorAll("[data-ui-lage-select]")).find(el => el.dataset.uiLageSelect === uiLageSelectedId)?.focus({ preventScroll: true });
    });
  });
  // Interne Sprung-Anker (Statuskacheln & Handlungsbedarf-Hinweise): NUR sanftes
  // Scrollen zum Zielabschnitt + kurzer, dezenter Flash. Es wird NIE eine Aktion
  // ausgelöst (kein Pipeline-/Understanding-Lauf, kein Lock-Lösen, keine Recovery,
  // kein LLM). Das native <a href="#…"> funktioniert auch ohne dieses JS.
  app.querySelectorAll("[data-admin-jump]").forEach((el) => {
    el.addEventListener("click", (event) => {
      // DEFENSIV: Ein Klick, der aus einem echten Aktions-Control stammt (Recovery-/
      // Pending-Button), darf NIE als Sprung behandelt werden — die echte Aktion hat
      // Vorrang. (Buttons liegen ohnehin außerhalb der Sprung-Anker; dies ist ein Riegel
      // gegen künftige Verschachtelung.)
      if (event.target.closest && event.target.closest("[data-recovery-action], [data-pending-diagnose]")) return;
      const id = el.getAttribute("data-admin-jump");
      const target = id ? document.getElementById(id) : null;
      if (!target) return; // ohne Ziel: normales Anker-Verhalten
      event.preventDefault();
      // Nur beim Sprung zum Recovery-Bereich dessen Detailblock aufklappen (reine UI,
      // KEINE Aktion). Andere Ziele zeigen bereits ihren verdichteten Kopf.
      try {
        if (id === "admin-recovery") {
          target.querySelectorAll("details.admin-details").forEach((d) => { d.open = true; });
          adminRecoveryDetailsOpen = true; // über den nächsten Re-Render hinaus offen halten
        } else if (target.tagName === "DETAILS") target.open = true;
      } catch (_) { /* rein optisch, nie kritisch */ }
      try { target.scrollIntoView({ behavior: "smooth", block: "start" }); }
      catch (_) { try { target.scrollIntoView(); } catch (__) { /* ignore */ } }
      target.classList.add("admin-jump-flash");
      window.setTimeout(() => { try { target.classList.remove("admin-jump-flash"); } catch (_) { /* ignore */ } }, 1600);
    });
  });

  // Begriffs-Erklärungen: Tippen toggelt das Popover (Desktop zeigt es zusätzlich per
  // Hover/Fokus via CSS). REINE Anzeige — keine Aktion, kein Netzwerk. Am rechten Rand
  // klappt das Popover nach links, damit es nicht aus dem Bild läuft.
  const closeAllAdminInfo = () => app.querySelectorAll('.admin-info-btn[aria-expanded="true"]').forEach((b) => {
    b.setAttribute("aria-expanded", "false");
    if (b.nextElementSibling) b.nextElementSibling.classList.remove("admin-info-pop--flip");
  });
  app.querySelectorAll("[data-admin-info]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const wasOpen = btn.getAttribute("aria-expanded") === "true";
      closeAllAdminInfo();
      if (!wasOpen) {
        btn.setAttribute("aria-expanded", "true");
        const pop = btn.nextElementSibling;
        if (pop) {
          try {
            const r = btn.getBoundingClientRect();
            const vw = window.innerWidth || document.documentElement.clientWidth || 0;
            pop.classList.toggle("admin-info-pop--flip", vw > 0 && r.left > vw * 0.5);
          } catch (_) { /* Positionierung optional */ }
        }
      }
    });
  });
  if (!adminInfoGlobalBound) {
    adminInfoGlobalBound = true;
    document.addEventListener("click", () => { try { closeAllAdminInfoGlobal(); } catch (_) {} });
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") { try { closeAllAdminInfoGlobal(); } catch (_) {} } });
  }

  app.querySelectorAll("[data-reload-admin]").forEach((button) => {
    button.addEventListener("click", () => {
      Object.keys(admErrors).forEach((k) => { delete admErrors[k]; });
      ensureAdminSection(admSection, { force: true });
    });
  });

  // Admin-Neuaufbau: Bereichs-Navigation, Aktualisieren, Tabellen, DSGVO, Backfill.
  if (currentView === "admin") {
    try { bindAdmActions(); } catch (error) { console.warn("Admin bindings failed", error); }
  }

  // Pipeline-Recovery-Aktionen: laufen NUR nach bewusstem Klick (kein Auto-Run).
  // Serverseitig admin-gegatet + CSRF (fetchWithTimeout setzt den Token).
  app.querySelectorAll("[data-recovery-action]").forEach((button) => {
    button.addEventListener("click", () => { runRecoveryAction(button.dataset.recoveryAction); });
  });
  app.querySelectorAll("[data-pending-diagnose]").forEach((button) => {
    button.addEventListener("click", () => { runPendingDiagnose(); });
  });
  // Offen-Zustand des Recovery-Panels an das manuelle Auf-/Zuklappen koppeln, damit er
  // über Re-Renders erhalten bleibt (verhindert das Zuklappen/„Springen" bei jeder Aktion).
  const recDetails = app.querySelector("#admin-recovery details.admin-details");
  if (recDetails) recDetails.addEventListener("toggle", () => { adminRecoveryDetailsOpen = recDetails.open; });

  if (isAccountMode()) {
    try {
      bindAccountActions();
      bindOnboarding();
    } catch (error) {
      console.warn("Account actions binding failed", error);
    }
  }
  app.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.view !== currentView && !allowProfileEditorLeave()) return;
      officeFormatTarget = null;
      if (button.dataset.view === "office") { officeBriefingTarget = null; selectedOfficeDraft = null; }
      if (vsheetEl) closeVorgangSheet(true); // Detail-Sheet bei Navigation schließen
      if (lageHistoryEntry()) writeLageHistory({ kind: "view", view: button.dataset.view, scrollTop: 0 });
      currentView = button.dataset.view;
      uiLageDetailOpen = false;
      persistView(currentView);
      navOpen = false;
      updatesOpen = false;
      if (currentView === "office" || currentView === "office-detail" || currentView === "tasks") markOfficeSeen();
      if (currentView === "helmut") { markHelmutSeen(); startHelmutThinking(); }
      else stopHelmutTyping();
      render();
      app.querySelector(".ui-page")?.scrollTo({ top: 0 });
      ensureViewData(currentView);
    });
  });

  // Radar-Interaktionen (Segmente, Filter, Alle-anzeigen, Refresh) — scoped auf
  // #radar2-root, aktualisiert partiell ohne Ganzseiten-Rebuild (kein Scroll-Sprung).
  bindRadarActions();

  app.querySelectorAll("[data-theme-set]").forEach((button) => {
    button.addEventListener("click", () => setThemePref(button.dataset.themeSet));
  });

  app.querySelectorAll("[data-feedback-type]").forEach((button) => {
    button.addEventListener("click", async () => {
      const widget = button.closest("[data-feedback-widget]");
      const body = {
        type: button.dataset.feedbackType,
        area: button.dataset.feedbackArea || "Allgemein",
        topic: button.dataset.feedbackTopic || ""
      };
      if (widget) widget.querySelectorAll(".feedback-chip").forEach((b) => { b.disabled = true; });
      try {
        const res = await apiSend("POST", `/api/feedback?${apiScopeQuery()}`, body);
        if (res.ok) {
          if (widget) widget.innerHTML = `<p class="feedback-widget-thanks">Danke für Ihr Feedback.</p>`;
          showToast("Danke für Ihr Feedback");
        } else {
          if (widget) widget.querySelectorAll(".feedback-chip").forEach((b) => { b.disabled = false; });
          showToast("Feedback nicht gespeichert");
        }
      } catch (error) {
        if (widget) widget.querySelectorAll(".feedback-chip").forEach((b) => { b.disabled = false; });
        showToast("Netzwerkfehler");
      }
    });
  });

  app.querySelectorAll("[data-assess-id]").forEach((button) => {
    button.addEventListener("click", () => assessParliamentItem(button.dataset.assessId));
  });

  app.querySelectorAll("[data-collapse]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.collapse;
      if (expandedSections.has(id)) expandedSections.delete(id);
      else expandedSections.add(id);
      render();
    });
  });

  app.querySelectorAll("[data-lage-done]").forEach((button) => {
    button.addEventListener("click", async () => {
      const decision = decisions.find((entry) => entry.id === button.dataset.lageDone);
      if (previewMode) { showToast("Vorschau: Rückmeldung nicht gespeichert"); return; }
      button.disabled = true;
      const saved = await logDecisionInteraction("done", decision);
      button.disabled = false;
      if (!saved) { showToast("Rückmeldung nicht gespeichert"); return; }
      if (decision) { decision.status = "done"; decision.feedback = "done"; }
      render();
      showToast("Als erledigt gespeichert");
    });
  });

  app.querySelectorAll("[data-lage-ignore]").forEach((button) => {
    button.addEventListener("click", async () => {
      const decision = decisions.find((entry) => entry.id === button.dataset.lageIgnore);
      if (previewMode) { showToast("Vorschau: Rückmeldung nicht gespeichert"); return; }
      button.disabled = true;
      const saved = await logDecisionInteraction("ignored", decision);
      button.disabled = false;
      if (!saved) { showToast("Rückmeldung nicht gespeichert"); return; }
      if (decision) { decision.status = "ignored"; decision.feedback = "ignored"; }
      render();
      showToast("Als nicht relevant gespeichert");
    });
  });

  // Deck-Entscheidung: ausschließlich über die drei runden Buttons. Swipe entscheidet
  // NIE (keine versehentlichen Entscheidungen). Ruhige Erledigen-Geste + Auto-Advance
  // via patchCarousel (kein globales render bis zum State-Wechsel).
  bindDeckDecide(app);

  app.querySelectorAll("[data-helmut-howto-dismiss]").forEach((button) => {
    button.addEventListener("click", () => {
      try { localStorage.setItem("helmut:howtoSeen", "1"); } catch { /* Speicher gesperrt */ }
      helmutHowtoForceOpen = false;
      render();
    });
  });

  app.querySelectorAll("[data-helmut-howto-show]").forEach((button) => {
    button.addEventListener("click", () => {
      helmutHowtoForceOpen = true;
      render();
    });
  });

  app.querySelectorAll("[data-helmut-jump]").forEach((button) => {
    button.addEventListener("click", () => helmutJumpToBucket(button.dataset.helmutJump));
  });

  app.querySelectorAll("[data-lage-delegate]").forEach((button) => {
    button.addEventListener("click", async () => {
      const decision = decisions.find((entry) => entry.id === button.dataset.lageDelegate);
      if (!decision || previewMode) { if (previewMode) showToast("Vorschau: nicht delegiert"); return; }
      try {
        const res = await fetchWithTimeout(`/api/tasks?${apiScopeQuery()}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: decision.title,
            description: compactText(chiefRecommendationText(decision), 220),
            priority: "high",
            assignee: "Büro",
            status: "open"
          })
        });
        if (!res.ok) throw new Error("Delegation not confirmed");
        const saved = await res.json();
        if (!saved?.id) throw new Error("Saved task missing");
        tasks = [saved, ...tasks.filter((t) => t.id !== saved.id)];
        logDecisionInteraction("delegated", decision);
        showToast("An Büro delegiert");
      } catch (error) {
        showToast("Konnte nicht delegiert werden");
      }
    });
  });

  app.querySelectorAll("[data-office-copy-fallback]").forEach((button) => {
    button.addEventListener("click", () => shareOfficeDraft(true));
  });
  app.querySelectorAll("[data-office-share]").forEach((button) => {
    button.addEventListener("click", () => shareOfficeDraft());
  });
  app.querySelectorAll("[data-office-generate]").forEach((button) => {
    button.addEventListener("click", () => generateSelectedOfficeDraft({ userInitiated: true }));
  });
  app.querySelectorAll("[data-office-choose]").forEach((button) => {
    button.addEventListener("click", () => {
      if (selectedOfficeDraft) openOfficeFormatChoice(selectedOfficeDraft.decision);
    });
  });
  app.querySelectorAll("[data-office-format-close]").forEach((button) => {
    button.addEventListener("click", closeOfficeFormatChoice);
  });
  app.querySelectorAll("[data-office-format-sheet]").forEach((sheet) => {
    sheet.addEventListener("cancel", (event) => { event.preventDefault(); closeOfficeFormatChoice(); });
    sheet.addEventListener("click", (event) => {
      if (event.target !== sheet) return;
      const rect = sheet.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeOfficeFormatChoice();
    });
  });
  app.querySelectorAll("[data-office-create]").forEach((button) => {
    button.addEventListener("click", () => {
      const decision = officeFormatDecision();
      const format = activeOfficeFormats(decision).find((f) => f.id === button.dataset.officeCreate);
      if (!decision || !format || officeDraftsGenerating) return;
      selectedOfficeDraft = uiOfficeSelection(decision, format);
      officeFormatTarget = null;
      currentView = "office-detail";
      persistView("office");
      render();
      app.querySelector(".ui-page")?.scrollTo({ top: 0 });
      generateSelectedOfficeDraft({ userInitiated: true });
    });
  });

  app.querySelectorAll("[data-office-open]").forEach((card) => {
    const open = () => {
      let cardDecision;
      try { cardDecision = JSON.parse(card.dataset.officeDecision || "{}"); } catch (_) { cardDecision = {}; }
      const decision = officeDecisions().find((d) => d.id === cardDecision.id
        && decisionEntityId(d, "knowledgeObjectId", "knowledge_object_id") === cardDecision.knowledgeObjectId
        && decisionEntityId(d, "vorgangId", "vorgang_id") === cardDecision.vorgangId);
      if (!decision) {
        showToast("Dieser Entwurf ist nicht mehr eindeutig zugeordnet.");
        return;
      }
      officeBriefingTarget = null;
      const existing = officeExistingDrafts(decision)[0];
      if (!existing) { openOfficeFormatChoice(decision); return; }
      selectedOfficeDraft = uiOfficeSelection(decision, existing.format);
      currentView = "office-detail";
      render();
      app.querySelector(".ui-page")?.scrollTo({ top: 0 });
    };
    card.addEventListener("click", open);
  });

  app.querySelectorAll("[data-office-back]").forEach((btn) => {
    btn.addEventListener("click", () => {
      officeBriefingTarget = null;
      officeFormatTarget = null;
      selectedOfficeDraft = null;
      currentView = "office";
      render();
      app.querySelector(".ui-page")?.scrollTo({ top: 0 });
    });
  });

  app.querySelectorAll("[data-briefing-office]").forEach((button) => {
    button.addEventListener("click", openOfficeForBriefing);
  });
  app.querySelectorAll("[data-lage-office]").forEach(button => {
    button.addEventListener("click", () => {
      const vorgang = lageVisibleVorgaenge(lageData()).find(v => String(v.vorgangId || v.id) === button.dataset.lageOffice);
      openOfficeForDecision(lageOfficeDecision(vorgang));
    });
  });
  app.querySelectorAll("[data-office-more]").forEach(details => {
    details.addEventListener("toggle", () => { officeTopicsExpanded = details.open; });
  });

  app.querySelectorAll("[data-menu]").forEach((button) => {
    button.addEventListener("click", () => {
      navOpen = !navOpen;
      updatesOpen = false;
      render();
    });
  });

  app.querySelectorAll("[data-updates]").forEach((button) => {
    button.addEventListener("click", () => {
      const shouldOpen = !updatesOpen;
      updatesOpen = shouldOpen;
      navOpen = false;
      if (shouldOpen) markUpdatesSeen();
      render();
    });
  });

  app.querySelectorAll("[data-close-updates]").forEach((button) => {
    button.addEventListener("click", () => {
      updatesOpen = false;
      render();
    });
  });

  app.querySelectorAll("[data-updates-layer]").forEach((layer) => {
    layer.addEventListener("click", (event) => {
      if (event.target === layer) {
        updatesOpen = false;
        render();
      }
    });
  });

  const stateSelect = app.querySelector("[data-state-select]");
  if (stateSelect && !stateSelect.closest(".profile-editor")) {
    stateSelect.addEventListener("change", () => updateConstituencySelect(stateSelect.value));
  }

  app.querySelectorAll("[data-close-handoff]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedTaskHandoffId = "";
      render();
    });
  });

  app.querySelectorAll("[data-handoff-layer]").forEach((layer) => {
    layer.addEventListener("click", (event) => {
      if (event.target === layer) {
        selectedTaskHandoffId = "";
        render();
      }
    });
  });

  bindDetailOpen(app);

  app.querySelectorAll("[data-vorgang]").forEach((button) => {
    // Ganze Eintraege (role=button) sind antippbar; Links/Knoepfe darin behalten
    // ihre eigene Aktion (Quelle oeffnet im neuen Tab, kein zusaetzlicher Sprung).
    if (button.tagName !== "BUTTON") {
      button.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); button.click(); }
      });
    }
    button.addEventListener("click", (event) => {
      const inner = event && event.target && event.target.closest ? event.target.closest("a, button") : null;
      if (button.tagName !== "BUTTON" && inner && inner !== button) return;
      if (button.hasAttribute("data-lage-verweis")) {
        zeigeLageVorgang(button.dataset.vorgang);
        return;
      }
      selectedVorgangId = button.dataset.vorgang;
      detailOriginView = (currentView === "vorgang") ? detailOriginView : currentView;
      currentView = "vorgang";
      navOpen = false;
      updatesOpen = false;
      render();
      window.scrollTo({ top: 0, behavior: "auto" });
    });
  });

  bindCarousel();
  bindLageCarousel();

  app.querySelectorAll("[data-communication]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedDecisionId = button.dataset.communication;
      selectedCommunicationChannel = recommendedInitialChannel(selectedDecision());
      communicationContextTitle = "";
      generatedStatement = selectedDecision().statement;
      generatedStatementSource = "";
      currentView = "communication";
      render();
    });
  });

  app.querySelectorAll("[data-quick-communication]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedDecisionId = button.dataset.quickCommunication;
      selectedCommunicationChannel = button.dataset.quickChannel || recommendedInitialChannel(selectedDecision());
      communicationContextTitle = "";
      generatedStatement = channelFallbackStatement(selectedDecision(), selectedCommunicationChannel);
      generatedStatementSource = "regel";
      currentView = "communication";
      render();
    });
  });

  app.querySelectorAll("[data-channel]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedCommunicationChannel = button.dataset.channel || "press";
      generatedStatement = channelFallbackStatement(selectedDecision(), selectedCommunicationChannel);
      generatedStatementSource = "regel";
      render();
    });
  });

  app.querySelectorAll("[data-use-variant]").forEach((button) => {
    button.addEventListener("click", () => {
      generatedStatement = button.dataset.variantText || generatedStatement;
      generatedStatementSource = "regel";
      showToast(`${button.dataset.useVariant || "Variante"} übernommen`);
      render();
    });
  });

  app.querySelectorAll("[data-meeting-brief], [data-meeting-speech], [data-meeting-questions], [data-meeting-line]").forEach((button) => {
    button.addEventListener("click", () => {
      const meetingId = button.dataset.meetingBrief || button.dataset.meetingSpeech || button.dataset.meetingQuestions || button.dataset.meetingLine;
      const meeting = meetingPreparations().find((entry) => entry.id === meetingId);
      if (!meeting) return;
      selectedDecisionId = decisions[0]?.id || "";
      communicationContextTitle = meeting.terminTitel;
      selectedCommunicationChannel = button.dataset.meetingSpeech || button.dataset.meetingLine ? "internal_line" : button.dataset.meetingQuestions ? "committee_question" : "press";
      generatedStatement = meetingDraftText(meeting, button.dataset.meetingSpeech ? "speech" : button.dataset.meetingQuestions ? "questions" : button.dataset.meetingLine ? "line" : "briefing");
      currentView = "communication";
      render();
    });
  });

  app.querySelectorAll("[data-copy]").forEach((button) => {
    button.addEventListener("click", () => {
      const source = app.querySelector(`[data-copy-source="${button.dataset.copy}"]`);
      copyText(source?.textContent?.trim() || "", "Text bereit");
      logDecisionInteraction("communication_copied", selectedDecision());
    });
  });

  app.querySelectorAll("[data-task-copy]").forEach((button) => {
    button.addEventListener("click", () => {
      const task = tasks.find((entry) => entry.id === button.dataset.taskCopy);
      if (!task) return;
      selectedTaskHandoffId = task.id;
      render();
    });
  });

  app.querySelectorAll("[data-task-mail]").forEach((button) => {
    button.addEventListener("click", () => {
      const task = tasks.find((entry) => entry.id === button.dataset.taskMail);
      const decision = decisions.find((entry) => entry.signalId === task?.sourceSignalId || entry.taskTemplate?.id === task?.id);
      logDecisionInteraction("task_mail_opened", decision, { taskId: task?.id });
      window.setTimeout(() => {
        selectedTaskHandoffId = "";
        render();
      }, 250);
    });
  });

  app.querySelectorAll("[data-task-share]").forEach((button) => {
    button.addEventListener("click", async () => {
      const task = tasks.find((entry) => entry.id === button.dataset.taskShare);
      if (!task) return;
      const method = button.dataset.taskShareMethod || "share";
      await shareTaskViaMethod(task, method);
      const decision = decisions.find((entry) => entry.signalId === task.sourceSignalId || entry.taskTemplate?.id === task.id);
      logDecisionInteraction(`task_${method}_shared`, decision, { taskId: task.id });
      selectedTaskHandoffId = "";
      render();
    });
  });

  app.querySelectorAll("[data-task-copy-text]").forEach((button) => {
    button.addEventListener("click", () => {
      const task = tasks.find((entry) => entry.id === button.dataset.taskCopyText);
      if (!task) return;
      copyText(taskShareText(task), "Auftrag bereit");
      const decision = decisions.find((entry) => entry.signalId === task.sourceSignalId || entry.taskTemplate?.id === task.id);
      logDecisionInteraction("task_copied", decision, { taskId: task.id });
      selectedTaskHandoffId = "";
      render();
    });
  });

  app.querySelectorAll("[data-feedback]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (previewMode) { showToast("Vorschau: Rückmeldung nicht gespeichert"); return; }
      const decision = decisions.find((entry) => entry.id === button.dataset.feedbackId);
      const type = button.dataset.feedback === "ignored" ? "ignored"
        : button.dataset.feedback === "later" ? "snoozed"
          : button.dataset.feedback === "done" ? "done"
          : "marked_relevant";
      button.disabled = true;
      const saved = await logDecisionInteraction(type, decision);
      button.disabled = false;
      if (!saved) { showToast("Rückmeldung nicht gespeichert"); return; }
      if (decision) {
        decision.feedback = type;
        decision.status = type === "ignored" ? "ignored" : type === "snoozed" ? "snoozed" : type === "done" ? "done" : "relevant";
      }
      button.closest(".learning-actions")?.querySelectorAll("[data-feedback]").forEach((entry) => entry.classList.remove("is-active"));
      button.classList.add("is-active");
      showToast(type === "ignored" ? "Als nicht relevant gespeichert" : type === "snoozed" ? "Für später vermerkt" : type === "done" ? "Als erledigt gespeichert" : "Als relevant gespeichert");
    });
  });

  app.querySelectorAll(".helmut-detail").forEach((detail) => {
    detail.addEventListener("toggle", () => {
      if (detail.open) {
        app.querySelectorAll(".helmut-detail").forEach((other) => {
          if (other !== detail) other.removeAttribute("open");
        });
      }
    });
  });

  app.querySelectorAll("[data-run-crawl]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (previewMode) {
        showToast("Vorschau: kein Quellenlauf gestartet");
        return;
      }
      const originalText = button.textContent;
      button.disabled = true;
      button.textContent = "Prüft...";
      try {
        const response = await fetchWithTimeout(`/api/pipeline/run?${apiScopeQuery()}`);
        if (!response.ok) throw new Error(`Pilot check failed: ${response.status}`);
        const result = await response.json();
        showToast(result.ok === false ? "Prüfung nicht abgeschlossen – letzter Stand bleibt sichtbar" : result.skippedReason ? "Letzter Lauf wird genutzt" : "Helmut ist aktualisiert");
        await loadBriefing();
      } catch (error) {
        console.error(error);
        button.disabled = false;
        button.textContent = originalText;
        showToast("Prüfung konnte nicht gestartet werden");
        render();
      }
    });
  });

  app.querySelectorAll("[data-radar-search]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (previewMode) { showToast("Vorschau: kein Quellenlauf gestartet"); return; }
      const originalText = button.textContent;
      button.disabled = true;
      button.textContent = "Prüft …";
      try {
        const response = await fetchWithTimeout(`/api/pipeline/run?${apiScopeQuery()}`);
        if (!response.ok) throw new Error(`Search failed: ${response.status}`);
        const result = await response.json();
        button.textContent = result.ok === false ? "Prüfung nicht abgeschlossen." : result.skippedReason ? "Gerade erst geprüft – letzter Lauf gilt." : "Quellen geprüft.";
        window.setTimeout(() => { button.disabled = false; button.textContent = originalText; }, 2600);
        await loadBriefing();
      } catch {
        button.textContent = "Prüfung konnte nicht gestartet werden.";
        window.setTimeout(() => { button.disabled = false; button.textContent = originalText; }, 2600);
      }
    });
  });

  app.querySelectorAll("[data-run-lage-check]").forEach((button) => {
    button.addEventListener("click", async () => {
      if (previewMode) {
        showToast("Vorschau: kein Lage-Check gestartet");
        return;
      }
      const originalText = button.textContent;
      button.disabled = true;
      button.textContent = "Prüft...";
      try {
        const response = await fetchWithTimeout(`/api/lage/check?${apiScopeQuery()}`);
        if (!response.ok) throw new Error(`Lage check failed: ${response.status}`);
        const result = await response.json();
        showToast(result.ok === false ? "Lage-Check nicht abgeschlossen – letzter Stand bleibt sichtbar" : result.skippedReason ? "Letzter Lage-Check wird genutzt" : result.status === "changed" ? "Neue Lage erkannt" : "Priorität stabil");
        await loadBriefing();
      } catch (error) {
        console.error(error);
        button.disabled = false;
        button.textContent = originalText;
        showToast("Lage-Check konnte nicht gestartet werden");
        render();
      }
    });
  });

  app.querySelectorAll("[data-privacy-export]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      const originalText = button.textContent;
      button.textContent = "Exportiert...";
      try {
        await exportPrivacyData();
        showToast("Export erstellt");
      } catch (error) {
        console.error(error);
        showToast("Export konnte nicht erstellt werden");
      } finally {
        button.disabled = false;
        button.textContent = originalText;
      }
    });
  });

  app.querySelectorAll("[data-privacy-delete]").forEach((button) => {
    button.addEventListener("click", async () => {
      const confirmation = window.prompt("Zum Löschen dieses Profils DELETE eingeben.");
      if (confirmation !== "DELETE") return;
      button.disabled = true;
      const originalText = button.textContent;
      button.textContent = "Löscht...";
      try {
        const result = await deletePrivacyData();
        // EHRLICHKEIT (Review-Fix): Der Server meldet Teilfehler über ok:false
        // (z. B. V3-Tabellen oder Konto-Daten nicht gelöscht). Das darf NICHT
        // als Erfolg angezeigt werden — sonst glaubt der Nutzer an eine
        // vollständige Löschung, während Daten zurückbleiben (Art. 17).
        if (result && result.ok === false) {
          showToast(privacyDeleteStatus(result) ||
            "Löschung nur TEILWEISE erfolgreich — es sind noch Daten vorhanden. Bitte den Administrator informieren.");
          button.disabled = false;
          button.textContent = "Löschung wiederholen";
          return;
        }
        showToast("Daten gelöscht");
        window.location.reload();
      } catch (error) {
        console.error(error);
        showToast("Daten konnten nicht gelöscht werden");
        button.disabled = false;
        button.textContent = originalText;
      }
    });
  });

  app.querySelectorAll("[data-enable-push]").forEach((el) => {
    el.addEventListener("click", async (e) => {
      e.preventDefault();
      el.disabled = true;
      try {
        await enablePushNotifications();
      } catch (error) {
        console.error(error);
        showToast("Push konnte nicht aktiviert werden");
      } finally {
        el.disabled = false;
        render();
      }
    });
  });

  app.querySelectorAll("[data-test-push]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      const originalText = button.textContent;
      button.textContent = "Sendet...";
      try {
        await sendTestPush();
      } catch (error) {
        console.error(error);
        showToast("Test-Push nicht gesendet");
      } finally {
        button.disabled = false;
        button.textContent = originalText;
      }
    });
  });

  app.querySelectorAll("[data-notif-toggle]").forEach((el) => {
    el.addEventListener("change", async () => {
      const category = el.dataset.notifToggle;
      const enabled = el.checked;
      try {
        const res = await apiSend("PATCH", `/api/user/notification-settings?${apiScopeQuery()}`, { [category]: enabled });
        if (res.ok) {
          if (currentUser) {
            currentUser.notificationSettings = { ...(currentUser.notificationSettings || {}), [category]: enabled };
          }
          showToast("Gespeichert");
        } else {
          el.checked = !enabled;
          showToast("Fehler beim Speichern");
        }
      } catch {
        el.checked = !enabled;
        showToast("Fehler beim Speichern");
      }
    });
  });

  app.querySelectorAll("[data-generate]").forEach((button) => {
    button.addEventListener("click", async () => {
      const input = `Erstelle ${communicationChannelLabel(selectedCommunicationChannel)} zu ${selectedDecision().title}.`;
      button.disabled = true;
      button.textContent = "Erstellt...";
      try {
        const result = await generateStatementWithBackend(input, selectedDecision(), selectedCommunicationChannel);
        generatedStatement = result.text;
        // PRODUKTWAHRHEIT (Audit-Fix 2026-07): regelbasierte Fallbacks nie als
        // erfolgreichen KI-Entwurf melden — der Nutzer könnte einen generischen
        // Platzhaltertext sonst ungeprüft veröffentlichen.
        generatedStatementSource = result.aiEnabled ? "ki" : "regel";
        showToast(result.aiEnabled
          ? `KI-Entwurf erstellt: ${result.channelLabel || "Text"}`
          : "KI nicht verfügbar — regelbasierter Entwurf eingesetzt");
      } catch (error) {
        console.error(error);
        generatedStatement = generateStatement(input, selectedDecision(), selectedCommunicationChannel);
        generatedStatementSource = "fehler";
        showToast("KI nicht erreichbar — regelbasierter Entwurf eingesetzt");
      }
      render();
    });
  });

  app.querySelectorAll("[data-shorten]").forEach((button) => {
    button.addEventListener("click", () => {
      generatedStatement = shortenStatement(generatedStatement || selectedDecision().statement);
      render();
    });
  });

  app.querySelectorAll("[data-warmer]").forEach((button) => {
    button.addEventListener("click", () => {
      generatedStatement = `${selectedDecision().statement} Entscheidend ist, dass Politik hier nicht zuschaut, sondern gute Arbeit konkret durchsetzt.`;
      render();
    });
  });

  const profileForm = app.querySelector("#profileForm");
  if (profileForm) bindProfileEditor(profileForm);

  const noteForm = app.querySelector("#noteForm");
  if (noteForm) {
    noteForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (previewMode) {
        showToast("Vorschau: Notiz nicht gespeichert");
        return;
      }
      const text = new FormData(noteForm).get("text");
      if (!String(text || "").trim()) return;
      try {
        const response = await fetchWithTimeout(`/api/notes?${apiScopeQuery()}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            type: "note",
            recommendation_id: selectedDecision()?.id || "",
            political_item_id: selectedDecision()?.topic || ""
          })
        });
        if (!response.ok) throw new Error("Note save failed");
        notes.unshift(await response.json());
        await logDecisionInteraction("note_created", selectedDecision(), { noteLength: String(text || "").length });
        showToast("Notiz gespeichert");
        render();
      } catch (error) {
        console.error(error);
        showToast("Notiz konnte nicht gespeichert werden");
      }
    });
  }
}

function startHelmutThinking() {
  if (!shouldStartHelmutFlow()) {
    helmutThinking = false;
    stopHelmutTyping();
    render();
    return;
  }
  markHelmutFlowStarted();
  helmutThinking = true;
  stopHelmutTyping();
  if (helmutThinkingTimer) window.clearTimeout(helmutThinkingTimer);
  helmutThinkingTimer = window.setTimeout(() => {
    helmutThinking = false;
    helmutThinkingTimer = null;
    // Nach dem ruhigen Intro-Ring direkt den V3-Stand zeigen (KEINE Typing-Animation
    // mit berechneten Ersatztexten mehr — der Stand kommt rein aus currentHelmutState).
    if (currentView === "helmut") render();
  }, 1400);
}

function shouldStartHelmutFlow() {
  try {
    const lastStartedAt = Number(window.localStorage.getItem(helmutFlowCooldownKey()) || 0);
    return !lastStartedAt || Date.now() - lastStartedAt > helmutFlowCooldownMs;
  } catch {
    return true;
  }
}

function markHelmutFlowStarted() {
  try {
    window.localStorage.setItem(helmutFlowCooldownKey(), String(Date.now()));
  } catch (error) {
    console.warn("Helmut flow cooldown not saved", error);
  }
}

function helmutFlowCooldownKey() {
  return `${helmutFlowCooldownPrefix}:${activePoliticianId}:${previewMode ? "preview" : "live"}`;
}

function stopHelmutTyping() {
  helmutTypingActive = false;
  helmutTypedText = "";
  helmutTypingFullText = "";
  if (helmutTypingTimer) {
    window.clearInterval(helmutTypingTimer);
    helmutTypingTimer = null;
  }
}

async function saveProfileFromForm(form) {
  if (!privateFormIsCurrent(form)) { showToast("Bitte den Mandatswechsel abwarten oder die Ansicht neu laden."); return; }
  if (profileEditorSaving) return;
  if (previewMode) { showToast("Vorschau: Profil nicht gespeichert"); return; }
  profileEditorReadForm(form);
  if (!profileEditorHasChanges()) {
    profileEditorDraft = null; currentView = "settings"; persistView(currentView); render(); return;
  }
  const context = privateAccessContext(), targetId = profile.id, section = profileEditorDraft.section;
  const revision = ++profileSaveRevision;
  const payload = { ...profileEditorDraft.values };
  if (section === "mandate") payload.regionalInterests = [payload.state, payload.constituency, payload.location].filter(Boolean);
  profileEditorSaving = true;
  const done = form.querySelector('[type="submit"]');
  lockProfileEditor(form); done.textContent = "Speichern…";
  form.querySelector("[data-profile-save-error]").textContent = "";
  try {
    const response = await fetchWithTimeout(`/api/profile/current?${apiScopeQuery({ politicianId: targetId })}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, id: targetId })
    });
    if (!response.ok) throw new Error("Profile save failed");
    const savedProfile = await response.json();
    if (!privateAccessIsCurrent(context)) return;
    if (savedProfile?.id !== targetId) throw new Error("Profilantwort passt nicht zum Formular");
    profile = savedProfile;
    profileEditorDraft = null; profileEditorSaving = false;
    clearCachedStartPayload();
    currentView = "settings"; persistView(currentView);
    const val = profile.profilValidierung;
    if (val?.state === "vollstaendig") showToast("Profil gespeichert — vollständig und einsatzbereit");
    else if (val?.missingRequiredLabels?.length) showToast(`Gespeichert — noch offen: ${val.missingRequiredLabels.slice(0, 3).join(", ")}`);
    else showToast("Profil gespeichert");
    render();
    // Vorhandenes Wissen neu einordnen, ohne Quellenlauf oder Büro-KI zu starten.
    // Ein fehlgeschlagener Folgeabruf macht einen bestätigten Save nicht rückgängig.
    refreshAfterProfileSave(context, targetId, revision);
  } catch (error) {
    console.error(error);
    if (!privateAccessIsCurrent(context)) return;
    profileEditorSaving = false;
    render();
    const retry = app.querySelector("#profileForm");
    if (retry) {
      retry.querySelector('[type="submit"]').textContent = "Erneut speichern";
      retry.querySelector("[data-profile-save-error]").textContent = "Profil konnte nicht gespeichert werden. Ihre Änderungen bleiben erhalten.";
    }
    showToast("Profil konnte nicht gespeichert werden");
  }
}
async function refreshAfterProfileSave(context, targetId, revision) {
  try {
    const response = await fetchWithTimeout(`/api/app/start?${apiScopeQuery({ politicianId: targetId })}`);
    if (!response.ok) throw new Error("Neue Einordnung nicht geladen");
    const next = await response.json();
    if (!privateAccessIsCurrent(context) || revision !== profileSaveRevision || profileEditorHasChanges() || profileEditorSaving) return;
    if (next.profile?.id !== targetId) throw new Error("Profilantwort passt nicht zum Mandat");
    profileEditorDraft = null;
    applyStartPayload(next, context.generation); saveCachedStartPayload(next); render();
  } catch (error) {
    if (privateAccessIsCurrent(context) && revision === profileSaveRevision) showToast("Profil gespeichert. Neue Einordnung konnte noch nicht geladen werden.");
  }
}

async function exportPrivacyData() {
  const response = await fetchWithTimeout(`/api/privacy/export?${apiScopeQuery()}`);
  if (!response.ok) throw new Error(`Privacy export failed: ${response.status}`);
  const payload = await response.json();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const date = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `helmut-datenauskunft-${activePoliticianId}-${date}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function privacyDeleteStatus(result) {
  switch (result?.loeschstatus) {
    case "wartet-auf-mandatsarbeit":
      return "Die Sperre ist aktiv. Sobald die laufenden Aufträge beendet sind, kann die Löschung fortgesetzt werden.";
    case "quellenbesitz-unklar":
    case "quellenherkunft-der-ablagen-offen":
    case "geteilte-analysen-der-quellen-offen":
      return "Die Löschung wartet auf die Klärung gemeinsam genutzter Quellen. Bitte den Administrator informieren.";
    case "mandatsloeschung-nicht-freigegeben":
      return "Die Mandatslöschung ist für diese Umgebung noch gesperrt.";
    default:
      return null;
  }
}

async function deletePrivacyData() {
  const response = await fetchWithTimeout(`/api/privacy/delete?${apiScopeQuery()}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: "DELETE" })
  });
  if (!response.ok) throw new Error(`Privacy delete failed: ${response.status}`);
  return response.json();
}

function lines(value) {
  return String(value || "").split(/\n|,/).map((entry) => entry.trim()).filter(Boolean);
}

function generateStatement(input, decision, channel = selectedCommunicationChannel) {
  return channelFallbackStatement(decision, channel);
}

function isValidDraft(text) {
  return Boolean(text) && !String(text).includes("kein belastbarer Kommunikationsvorschlag");
}

async function generateStatementWithBackend(input, decision, channel = selectedCommunicationChannel, options = {}) {
  const context = privateAccessContext();
  if (!privateAccessIsCurrent(context)) throw privateAccessChanged();
  const response = await fetchWithTimeout(`/api/communication/generate?${apiScopeQuery()}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: input,
      channel,
      office: options.office === true,
      ...(options.office === true ? { userInitiated: options.userInitiated === true } : {}),
      decision
    })
  // Quellenaufloesung, Modellaufruf und Kostenabschluss gehoeren zu EINEM
  // Entwurf. Der allgemeine Lesetimeout von 12s kann vor dessen Antwort enden.
  // Keine automatische Wiederholung: der erste Aufruf kann bereits Geld kosten.
  }, options.office === true ? 60000 : 12000);
  if (!response.ok) throw new Error(`Communication API failed: ${response.status}`);
  const result = await response.json();
  if (!privateAccessIsCurrent(context)) throw privateAccessChanged();
  return {
    ...result,
    aiEnabled: Boolean(result.aiEnabled),
    channelLabel: result.channelLabel,
    text: options.office === true ? String(result.text || "") : result.text || generateStatement(input, decision, channel)
  };
}

function recommendedInitialChannel(decision) {
  const text = `${decision?.recommendedChannel || ""} ${decision?.actionType || ""} ${decision?.action_type || ""}`.toLowerCase();
  if (text.includes("linkedin")) return "linkedin";
  if (text.includes("instagram")) return "instagram";
  if (text.includes("social") || text.includes("x ") || text.includes("twitter")) return "x";
  if (text.includes("ausschuss")) return "committee_question";
  if (text.includes("presse")) return "press";
  return "press";
}

function communicationChannelLabel(channel) {
  return Object.fromEntries(communicationChannels)[channel] || "Presse";
}

function communicationChannelHint(channel) {
  return ({
    press: "Länger, für Presse oder Website. Vor Veröffentlichung prüfen.",
    linkedin: "Fachlich, sichtbar, mit politischem Gewinn.",
    x: "Kurz, pointiert, ohne Thread.",
    instagram: "Nahbarer, weniger Fachsprache.",
    committee_question: "Präzise Kontrollfragen für den Ausschuss.",
    citizen_dialogue: "Verständlich für Bürgerinnen und Bürger.",
    internal_line: "Kurze Linie für Büro und Team."
  })[channel] || "Kanal passend zur Empfehlung.";
}

function channelFallbackStatement(decision, channel) {
  const base = String(decision.statement || decision.suggestedStatement || "Dazu liegt aktuell kein belastbarer Kommunikationsvorschlag vor.").trim();
  const action = String(decision.action || decision.recommendedAction || decision.recommended_action || "").trim();
  const topic = decision.title || decision.topic || "dieses Thema";
  if (channel === "x") return shortenStatement(`${base} ${action}`.trim()).slice(0, 240);
  if (channel === "committee_question") {
    return [
      `Welche konkreten Schritte plant die Bundesregierung bei ${topic}?`,
      "Wie werden Kontrolle, soziale Wirkung und Umsetzung abgesichert?",
      "Wann liegen belastbare Zahlen und ein Zeitplan vor?"
    ].join("\n");
  }
  if (channel === "internal_line") {
    return [
      `- Thema: ${topic}`,
      `- Linie: ${base}`,
      `- Nächster Schritt: ${action || "Position fachlich vorbereiten."}`,
      "- Quellenbasis prüfen.",
      "- Freigabe für öffentliche Kommunikation vorbereiten."
    ].join("\n");
  }
  if (channel === "citizen_dialogue") return `${base} Mir ist wichtig, dass Politik hier konkret im Alltag wirkt: bei guter Arbeit, sozialer Sicherheit und fairen Chancen.`;
  if (channel === "instagram") return `${base}\n\nPolitik muss konkret besser machen, was Menschen jeden Tag betrifft.`;
  if (channel === "linkedin") return `${base}\n\nEntscheidend ist die konkrete Wirkung: bessere Arbeitsbedingungen, soziale Sicherheit und eine Umsetzung, die kontrollierbar ist.`;
  return `${base} ${action}`.trim();
}

function shortenStatement(value) {
  return String(value).split(".").filter(Boolean).slice(0, 2).map((part) => `${part.trim()}.`).join(" ");
}

function priorityLabelForDecision(item) {
  if (item.decision === "Ignorieren") return "Ignorieren";
  if (item.decision === "Beobachten") return "Intern vorbereiten";
  if (item.classification === "risk" || item.riskLevel === "Hoch") return "Risiko";
  if (item.classification === "opportunity" && (item.finalScore >= 70 || item.priority >= 70)) return "Chance";
  return "Öffentlich reagieren";
}

function priorityTypeForDecision(item) {
  if (item.decision === "Ignorieren") return "ignore";
  if (item.decision === "Beobachten") return "watch";
  if (item.classification === "risk" || item.riskLevel === "Hoch") return "risk";
  if (item.classification === "opportunity" && (item.finalScore >= 70 || item.priority >= 70)) return "chance";
  return "action";
}

function twoSentenceSummary(value) {
  const sentences = String(value || "").split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.slice(0, 2).join(" ");
}

function headlineClass(value) {
  const length = String(value || "").length;
  if (length >= 24) return "fit-title fit-title-xl";
  if (length >= 18) return "fit-title fit-title-lg";
  return "fit-title";
}

function actionableOfficeTaskCount() {
  const draftCount = officeDecisions().reduce((count, decision) => count + officeExistingDrafts(decision).length, 0);
  if (!draftCount) return 0;
  const seenAt = getSeenOfficeTimestamp();
  const briefingTs = new Date(briefing?.generatedAt || briefing?.date || 0).getTime();
  return briefingTs > seenAt ? draftCount : 0;
}

function markOfficeSeen() {
  try {
    window.localStorage.setItem(officeSeenStorageKeyForProfile(), String(Date.now()));
  } catch (error) {
    console.warn("Office seen state not saved", error);
  }
}

function getSeenOfficeTimestamp() {
  try {
    return Number(window.localStorage.getItem(officeSeenStorageKeyForProfile()) || 0);
  } catch {
    return 0;
  }
}

function officeSeenStorageKeyForProfile() {
  return `${officeSeenStorageKey}:${activePoliticianId}`;
}

function helmutSeenStorageKeyForProfile() {
  return `${helmutSeenStorageKey}:${activePoliticianId}`;
}

function helmutAssessmentTimestamp() {
  const ts = briefing?.helmutAssessment?.generatedAt || briefing?.helmutAssessment?.time;
  if (!ts) return 0;
  const parsed = new Date(ts).getTime();
  if (!Number.isNaN(parsed) && parsed > 1000000000000) return parsed;
  return briefing?.generatedAt ? new Date(briefing.generatedAt).getTime() : 0;
}

function getSeenHelmutTimestamp() {
  try {
    return Number(window.localStorage.getItem(helmutSeenStorageKeyForProfile()) || 0);
  } catch {
    return 0;
  }
}

function hasNewHelmutAssessment() {
  const ts = helmutAssessmentTimestamp();
  if (!ts) return false;
  return ts > getSeenHelmutTimestamp();
}

function markHelmutSeen() {
  try {
    window.localStorage.setItem(helmutSeenStorageKeyForProfile(), String(helmutAssessmentTimestamp() || Date.now()));
  } catch (error) {
    console.warn("Helmut seen state not saved", error);
  }
}

function hasUnreadUpdates() {
  const latest = latestUpdateTimestamp();
  if (!latest) return false;
  return latest > getSeenUpdateTimestamp();
}

function latestUpdateTimestamp() {
  const timestamps = [];
  (briefing?.personMentions || []).forEach((item) => {
    if (isFreshUpdate(item)) timestamps.push(itemTimestamp(item));
  });
  if (briefing?.status === "Aktuell" && Number(briefing?.newSignals || 0) > 0) {
    timestamps.push(itemTimestamp({ publishedAt: briefing.generatedAt || briefing.date }));
  }
  return Math.max(0, ...timestamps.filter(Boolean));
}

function itemTimestamp(item) {
  const date = new Date(item?.retrievedAt || item?.createdAt || item?.created_at || item?.updatedAt || item?.updated_at || item?.publishedAt || "");
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function getSeenUpdateTimestamp() {
  try {
    return Number(window.localStorage.getItem(updateSeenStorageKey) || 0);
  } catch {
    return 0;
  }
}

function markUpdatesSeen() {
  if (previewMode) return;
  const latest = latestUpdateTimestamp();
  if (!latest) return;
  try {
    window.localStorage.setItem(updateSeenStorageKey, String(latest));
  } catch {
    // localStorage can be unavailable in private or restricted browser modes.
  }
}

function isFreshUpdate(item) {
  const timestamp = itemTimestamp(item);
  if (!timestamp) return false;
  return Date.now() - timestamp <= 24 * 60 * 60 * 1000;
}

function notificationItems() {
  const preparedNotifications = (briefing?.notifications || []).slice(0, 5).map((item) => ({
    type: notificationTone(item.type),
    label: notificationTypeLabel(item.type),
    title: item.title,
    summary: item.message,
    meta: priorityNotificationLabel(item.priority),
    receivedAt: item.createdAt,
    decisionId: item.relatedItemId
  }));

  const mentionItems = (briefing?.personMentions || []).filter(isFreshUpdate).slice(0, 4).map((item) => ({
    type: "mention",
    label: "Neue Erwähnung",
    title: item.title || "Erwähnung",
    summary: twoSentenceSummary(item.content || item.excerpt || "Neue namentliche Erwähnung gefunden."),
    meta: `${item.sourceName || "Quelle"} · ${formatBriefingDate(item.publishedAt || item.retrievedAt)}`,
    receivedAt: item.retrievedAt || item.createdAt || item.created_at || item.updatedAt || item.updated_at || item.publishedAt,
    href: sourceHref(item)
  }));

  const decisionItems = briefing?.status === "Aktuell"
    ? decisions.slice(0, 3).map((decision) => ({
      type: decision.priorityType,
      label: decision.priorityLabel,
      title: decision.title,
      summary: decision.summary,
      meta: sourceLine(decision),
      receivedAt: decision.created_at || decision.createdAt || decision.updated_at || decision.updatedAt || briefing.generatedAt || briefing.date,
      decisionId: decision.id
    }))
    : [];

  return [...preparedNotifications, ...mentionItems, ...decisionItems]
    .filter((item, index, items) => items.findIndex((entry) => `${entry.label}-${entry.title}` === `${item.label}-${item.title}`) === index)
    .slice(0, 5);
}

function notificationTone(type) {
  if (["risk_detected", "reaction_recommended", "meeting_starts_soon", "office_handoff_recommended"].includes(type)) return "risk";
  if (["opportunity_detected", "meeting_prep_ready"].includes(type)) return "chance";
  return "watch";
}

function notificationTypeLabel(type) {
  return ({
    daily_briefing_ready: "Tagesbriefing",
    reaction_recommended: "Reaktion empfohlen",
    meeting_prep_ready: "Terminvorbereitung",
    meeting_starts_soon: "Termin bald",
    opportunity_detected: "Chance erkannt",
    risk_detected: "Risiko erkannt",
    office_handoff_recommended: "Büro-Übergabe"
  })[type] || "Update";
}

function priorityNotificationLabel(priority) {
  return ({ high: "Hohe Priorität", medium: "Mittlere Priorität", low: "Niedrige Priorität" })[priority] || "Priorität";
}

function taskShareText(task) {
  const articleSource = taskArticleSource(task);
  const sourceUrl = articleSource?.url || "";
  const sourceName = articleSource?.source?.sourceName || task.primarySource?.sourceName || "";
  const assignee = task.assignee || recommendedTaskAssignee(task);
  const questions = taskBriefQuestions(task);
  const sourceLines = sourceName || sourceUrl
    ? [
      "",
      "Quelle:",
      sourceName || "",
      sourceUrl ? `Direkter Artikel: ${sourceUrl}` : "Direkter Artikellink liegt in Helmut noch nicht belastbar vor."
    ]
    : [];
  return trimEmailLines([
    "Hallo zusammen,",
    "",
    `bitte prüft mir bis ${formatDueDate(task.dueDate)} kurz folgende Lage:`,
    "",
    `Thema: ${shortTaskTitle(task)}`,
    `Zuständig: ${assignee}`,
    "",
    "Bitte klären:",
    ...questions.map((question) => `- ${question}`),
    "",
    "Bitte als kurze Rückmeldung:",
    "- Müssen wir reagieren?",
    "- Wenn ja: mit welcher Linie?",
    "- Wenn nein: was beobachten wir weiter?",
    "",
    `Ziel: ${teamBenefitText(task)}`,
    "",
    task.riskIfIgnored ? `Warum wichtig: ${toTeamRiskText(task.riskIfIgnored)}` : "",
    ...sourceLines,
    "",
    "Danke"
  ]).join("\n");
}

function activeOfficeFormats(decision) {
  // Existing formats remain available on demand; preferences never fan out model calls.
  // Legacy politicalLevel may be blankProfile's "Bund" default. It cannot
  // establish a parliamentary jurisdiction for a Büro question.
  const levels = new Set([profile?.parliamentType, profile?.politische_ebene]
    .filter(v => typeof v === "string").map(v => v.trim().toLowerCase())
    .filter(v => ["bundestag", "landtag"].includes(v)));
  const parliamentType = levels.size === 1 ? (levels.has("landtag") ? "Landtag" : "Bundestag") : "";
  return OFFICE_FORMATS.filter((f) => !["rede", "intern"].includes(f.id) && (f.id !== "anfrage" || Boolean(parliamentType
    && (parliamentType !== "Landtag" || String(profile?.state || profile?.bundesland || "").trim())
    && decision?.bueroAusschuesse?.length)));
}

function officeDraftCacheKey() {
  return `helmut:officeDrafts:v2:${activePoliticianId}`;
}

function officeDraftKey(decision, format) {
  return `${decisionEntityId(decision, "vorgangId", "vorgang_id") || decision.id || "0"}:${decisionEntityId(decision, "knowledgeObjectId", "knowledge_object_id")}:${format.id}`;
}

function officeDraftProfileContext(p = profile) {
  const keys = ["fullName", "party", "faction", "committee", "committees", "committeeUnknown",
    "constituency", "state", "bundesland", "location", "focusTopics", "topicPriorities",
    "communicationStyle", "noGoTopics", "mainQuestion", "governmentRole", "regierungsrolle",
    "publicPositions", "keyAudiences", "riskTopics", "opportunityTopics", "parliamentType", "politische_ebene"];
  const context = Object.fromEntries(keys.filter(key => p?.[key] !== undefined).map(key => [key, p[key]]));
  const deputies = p?.deputyCommittees ?? p?.stellvertretende_ausschuesse;
  if (Array.isArray(deputies) && deputies.length) context.deputyCommittees = deputies;
  return context;
}

function officeDraftBinding(decision, format) {
  const day = (value) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(date) : "";
  };
  return JSON.stringify({ version: 4, profile: officeDraftProfileContext(),
    briefingDay: day(briefing?.generatedAt || briefing?.date || ""), useDay: day(Date.now()),
    decision, format: format.id });
}

function officeDraftEntry(decision, format) {
  const entry = officeDrafts[officeDraftKey(decision, format)];
  const binding = officeDraftBinding(decision, format);
  const age = Date.now() - Number(entry?.createdAt);
  return entry && entry.binding === binding && entry.source === "ki"
    && Number.isFinite(age) && age >= 0 && age < 24 * 60 * 60 * 1000
    && isValidDraft(entry.text) && String(entry.text).trim() ? entry : null;
}

function loadOfficeDraftCache() {
  if (!privateAccess || !profile?.id || profile.id !== activePoliticianId) return;
  try {
    const cached = JSON.parse(localStorage.getItem(officeDraftCacheKey()) || "null");
    if (cached && typeof cached === "object" && !Array.isArray(cached)) officeDrafts = { ...cached, ...officeDrafts };
  } catch (_) { /* A missing or invalid cache never supplies a finished draft. */ }
}

function officeDraftText(value) {
  if (typeof value === "string") return value;
  return String((value && value.text) || "");
}
function officeDraftProvenance(value) {
  if (value && typeof value === "object" && (value.source === "ki" || value.source === "regel")) return value.source;
  return "";
}
function draftProvenanceLabel(source, hasValidDraft) {
  if (!hasValidDraft) return "Noch kein KI-Entwurf";
  if (source === "ki") return "KI-Entwurf · vor Veröffentlichung prüfen";
  if (source === "regel") return "Regelbasierter Entwurf · KI war nicht verfügbar";
  return "Entwurf · vor Veröffentlichung prüfen";
}

async function generateSelectedOfficeDraft({ userInitiated = false } = {}) {
  // A selected topic, a cache miss or a render is never consent to spend.
  // Every paid draft requires a separate explicit create/retry action.
  if (userInitiated !== true) return;
  const context = privateAccessContext();
  if (!privateAccessIsCurrent(context) || previewMode || !selectedOfficeDraft) return;
  const { decision, format } = selectedOfficeDraft;
  if (!officeDecisions().some((d) => officeDraftBinding(d, format) === officeDraftBinding(decision, format))
    || !activeOfficeFormats(decision).some((f) => f.id === format.id)) return;
  loadOfficeDraftCache();
  if (officeDraftEntry(decision, format)) return;
  const key = officeDraftKey(decision, format);
  if (!officeCreationReady(decision)) {
    officeDraftErrors[key] = "quellenbasis-fehlt";
    render();
    return;
  }
  if (officeDraftsGenerating) return;
  const binding = officeDraftBinding(decision, format);
  const cacheKey = officeDraftCacheKey();
  const stillAssigned = () => privateAccessIsCurrent(context) && cacheKey === officeDraftCacheKey()
    && officeDecisions().some((current) => officeDraftBinding(current, format) === binding);
  officeDraftsGenerating = true;
  officeDraftGeneratingKey = key;
  delete officeDraftErrors[key];
  render();
  try {
    const result = await generateStatementWithBackend(`Bereiten Sie das Format ${format.label} zum belegten Anlass vor.`, decision, format.channel || "press", { office: true, userInitiated: true });
    if (!stillAssigned()) return;
    if (result.aiEnabled && result.bueroQuellenbindung !== decision.bueroQuellenbindung) {
      officeDraftErrors[key] = "anlass-nicht-verfuegbar";
      return;
    }
    if (!result.aiEnabled || result.degraded || !isValidDraft(result.text) || !String(result.text || "").trim()) {
      const safeReasons = new Set(["quellenbasis-fehlt", "anlass-nicht-verfuegbar", "zustaendigkeit-offen", "budget-erschoepft", "entwurf-nicht-freigegeben", "entwurf-nicht-beauftragt", "kostenpruefung-fehlgeschlagen", "format-unbekannt"]);
      officeDraftErrors[key] = safeReasons.has(result.fallbackReason) ? result.fallbackReason : "ki-fehler";
      return;
    }
    officeDrafts[key] = { text: result.text, source: "ki", binding, createdAt: Date.now() };
    delete officeDraftErrors[key];
    try { localStorage.setItem(cacheKey, JSON.stringify(officeDrafts)); } catch (_) {}
  } catch (_) {
    if (stillAssigned()) officeDraftErrors[key] = "ki-fehler";
  } finally {
    if (privateAccessIsCurrent(context)) {
      officeDraftsGenerating = false;
      officeDraftGeneratingKey = "";
      render();
      // Never queue another draft after a response, even if selection changed.
    }
  }
}

async function shareOfficeDraft(clipboardOnly = false) {
  const context = privateAccessContext();
  if (!privateAccessIsCurrent(context) || !selectedOfficeDraft) return;
  const { decision, format } = selectedOfficeDraft;
  if (!officeDecisions().some((d) => officeDraftBinding(d, format) === officeDraftBinding(decision, format))) return;
  const entry = officeDraftEntry(decision, format);
  if (!entry) return;
  const text = entry.text;
  if (!clipboardOnly && typeof navigator.share === "function") {
    try {
      await navigator.share({ title: decision.title, text });
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      if (!privateAccessIsCurrent(context)) return;
      showToast("Teilen ist hier nicht möglich. Übernehmen Sie den Text in die Zwischenablage.");
      officeShareFallbackKey = officeDraftKey(decision, format);
      render();
      return;
    }
  }
  await copyText(text, "Kopieren nicht möglich – markieren Sie den Text bitte manuell.");
}

function preferredOfficeHandoffMethod() {
  return normalizeOfficeHandoffMethod(profile?.officeHandoffMethod);
}

function normalizeOfficeHandoffMethod(value, fallback = "share") {
  const normalized = String(value || "").trim().toLowerCase();
  if (officeHandoffMethods.some(([method]) => method === normalized)) return normalized;
  const fallbackValue = String(fallback || "").trim().toLowerCase();
  return officeHandoffMethods.some(([method]) => method === fallbackValue) ? fallbackValue : "share";
}

function officeHandoffMethodLabel(method) {
  return officeHandoffMethods.find(([value]) => value === normalizeOfficeHandoffMethod(method))?.[1] || "Teilen";
}

async function shareTaskViaMethod(task, method = "share") {
  const normalizedMethod = officeHandoffMethods.some(([value]) => value === method) ? method : "share";
  if (normalizedMethod === "whatsapp") {
    await openExternalShareUrl(`https://wa.me/?text=${encodeURIComponent(taskShareText(task))}`, task, "WhatsApp geöffnet. Falls nicht: Auftrag wurde kopiert.");
    return;
  }
  if (normalizedMethod === "telegram") {
    const source = taskArticleSource(task);
    const sourceUrl = source?.url || "";
    await openExternalShareUrl(`https://t.me/share/url?url=${encodeURIComponent(sourceUrl)}&text=${encodeURIComponent(taskShareText(task))}`, task, "Telegram geöffnet. Falls nicht: Auftrag wurde kopiert.");
    return;
  }
  await shareTaskNative(task, normalizedMethod);
}

async function openExternalShareUrl(url, task, message) {
  window.open(url, "_blank", "noopener,noreferrer");
  await copyText(taskShareText(task), "Auftrag bereit");
  showToast(message);
}

async function shareTaskNative(task, method = "share") {
  const title = `Büroauftrag: ${shortTaskTitle(task)}`;
  const text = taskShareText(task);
  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      showToast("Teilen geöffnet");
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }
  await copyText(text, "Auftrag bereit");
  showToast("Auftrag kopiert. In der gewünschten App einfügen.");
}

function taskMailtoHref(task) {
  if (!isActionableOfficeTask(task)) return "";
  const subject = `Bürobitte: ${shortTaskTitle(task)}`;
  const body = taskShareText(task);
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function taskArticleSource(task) {
  const sources = [task.primarySource, ...(task.sources || [])].filter(Boolean);
  for (const source of sources) {
    const url = directArticleHref(source);
    if (url) return { source, url };
  }
  return null;
}

function directArticleHref(source) {
  const candidates = [source?.itemUrl, source?.url].filter(Boolean);
  return candidates.find((url) => isDirectArticleHref(url, source)) || "";
}

function teamBenefitText(task) {
  const benefit = String(task.politicalBenefit || "").trim();
  if (!benefit) return "Wir brauchen eine schnelle Einschätzung, ob Sie dazu heute sprechfähig sein sollten.";
  return benefit
    .replace(/^Du kannst\b/i, "Wir können")
    .replace(/^Du hältst\b/i, "Wir halten")
    .replace(/\bdeine\b/gi, "unsere")
    .replace(/\bdu\b/gi, "wir")
    .replace(/\bdich\b/gi, "uns")
    .replace(/\bdir\b/gi, "uns");
}

function toTeamRiskText(value) {
  return String(value || "")
    .replace(/^Wenn du nicht reagierst,?\s*/i, "Wenn wir keine Linie vorbereiten, ")
    .replace(/^Wenn du nicht reagierst\b/i, "Wenn wir keine Linie vorbereiten")
    .replace(/\bdu\b/gi, "wir")
    .replace(/\bdich\b/gi, "uns")
    .replace(/\bdeine\b/gi, "unsere")
    .replace(/\bdein\b/gi, "unser");
}

function taskBriefQuestions(task) {
  const text = `${task.title || ""} ${task.description || ""}`.toLowerCase();
  if (text.includes("wohngeld")) {
    return [
      "Was genau plant oder kritisiert die Bundesregierung beim Wohngeld?",
      "Welche soziale Wirkung hätte das für Menschen mit geringem Einkommen?",
      "Welche Linie passt für Arbeit und Soziales?",
      "Reaktion heute ja oder nein?"
    ];
  }
  if (text.includes("bürgergeld")) {
    return [
      "Was ist der konkrete Anlass der aktuellen Bürgergeld-Debatte?",
      "Welche Linie passt zu Beratung, guter Arbeit und Armutsvermeidung?",
      "Welche Frames sollten wir vermeiden?",
      "Brauchen wir heute ein kurzes Statement oder reicht interne Sprechfähigkeit?"
    ];
  }
  if (text.includes("pflege")) {
    return [
      "Was ist die neue Entwicklung in der Pflege?",
      "Welche Auswirkungen hat das auf Beschäftigte und soziale Sicherung?",
      "Welche Frage sollten wir fachlich stellen?",
      "Ist eine öffentliche Reaktion sinnvoll?"
    ];
  }
  if (text.includes("arbeitszeit")) {
    return [
      "Was ist der konkrete Vorschlag oder Kritikpunkt beim Arbeitszeitgesetz?",
      "Welche Schutzrechte wären betroffen?",
      "Welche Linie passt für Arbeit und Soziales?",
      "Welche Formulierung ist pressefähig?"
    ];
  }
  return [
    "Was ist der konkrete politische Anlass?",
    "Warum betrifft das Ihren Ausschuss oder Ihr Profil?",
    "Welche Linie sollten wir vorbereiten?",
    "Reaktion heute ja oder nein?"
  ];
}

function trimEmailLines(lines) {
  const cleaned = lines.map((line) => line == null ? "" : String(line).trimEnd());
  while (cleaned[0] === "") cleaned.shift();
  while (cleaned[cleaned.length - 1] === "") cleaned.pop();
  return cleaned;
}

function mergeTasks(defaultTasks, persistedTasks) {
  const bySource = new Map(defaultTasks.map((task) => [task.sourceSignalId || task.id, task]));
  persistedTasks.forEach((task) => {
    bySource.set(task.sourceSignalId || task.id, { ...(bySource.get(task.sourceSignalId || task.id) || {}), ...task });
  });
  return Array.from(bySource.values()).sort((a, b) => {
    if (a.status === "done" && b.status !== "done") return 1;
    if (b.status === "done" && a.status !== "done") return -1;
    const priorityWeight = { high: 0, medium: 1, low: 2 };
    return (priorityWeight[a.priority] ?? 1) - (priorityWeight[b.priority] ?? 1) || new Date(a.dueDate) - new Date(b.dueDate);
  });
}

function sourceLine(item) {
  const sources = item.sources || [];
  const primary = item.primarySource || sources[0];
  if (!primary) return "Quelle hinterlegt";
  const confidence = `${confidenceAdjective(item.confidence || primary.confidence)} Sicherheit`;
  const retrievedAt = primary.retrievedAt || item.retrievedAt;
  const publishedAt = primary.publishedAt || item.publishedAt;
  const found = retrievedAt ? `gefunden ${sourceTimeLabel(retrievedAt)}` : sourceTimeLabel(publishedAt);
  if (sources.length > 1) {
    const names = sources.map((source) => source.sourceName).filter(Boolean).slice(0, 3).join(", ");
    return `Quellen: ${names} · ${sources.length} Signale · ${found} · ${confidence}`;
  }
  return `Quelle: ${primary.sourceName || "Quelle"} · ${found} · ${confidence}`;
}

function sourceTimeLabel(dateString) {
  const date = new Date(dateString || "");
  if (Number.isNaN(date.getTime())) return "Zeitpunkt offen";
  const nowBerlin = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  const dateBerlin = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
  const time = formatBerlinTimeOnly(date);
  if (dateBerlin === nowBerlin) return `heute ${time}`;
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

// Fund-Datum (Ersterfassung) ehrlich als "Erfasst am …" — NIE als
// Veroeffentlichungsdatum. Getrennt von publishedAt, damit Aktualitaet nicht
// vorgetaeuscht wird.
function erfasstAmLabel(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return `Erfasst am ${new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "long", year: "numeric" }).format(d)}`;
  } catch { return ""; }
}

function sourceExcerpt(item) {
  const source = primarySource(item) || item.primarySource || item.sources?.[0] || {};
  return source.excerpt || item.excerpt || item.summary || "";
}

function sourceLink(item) {
  const source = primarySource(item);
  const url = sourceHref(source || item);
  if (!url) return "";
  return withSourceNotice(`<a class="source-pill" href="${escapeAttribute(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceLinkLabel(source || item))}</a>`, source || item, url);
}

// Der Server liefert beleggebundene Herkunftsangaben. Keine Ableitung aus Namen,
// keine neue Quellenbewertung. Originaldaten sind ein separater Link neben dem
// Artikel: niemals einen zweiten Anker in einen bestehenden Artikelanker setzen.
function sourceNoticeHref(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.username || url.password || url.port) return "";
    return ["dip.bundestag.de", "bundespuls.de", "eur-lex.europa.eu", "creativecommons.org"].includes(url.hostname)
      ? url.href : "";
  } catch (_) { return ""; }
}

function irightsSourceNoticeUrl(value, original = false) {
  if (typeof value !== "string" || value.length > 600) return "";
  try {
    const url = new URL(String(value || ""));
    const host = original ? "open-educational-resources.de" : "irights.info";
    const path = original ? /^\/[a-z0-9-]+\/$/ : /^\/artikel\/[a-z0-9-]+\/[1-9][0-9]*$/;
    return url.protocol === "https:" && url.hostname === host && !url.username && !url.password
      && !url.port && !url.search && !url.hash && path.test(url.pathname) ? url.href : "";
  } catch (_) { return ""; }
}

function destatisSourceNoticeUrl(value) {
  if (typeof value !== "string" || value.length > 600) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ["www.destatis.de", "destatis.de"].includes(url.hostname)
      && !url.username && !url.password && !url.port && !url.search && !url.hash
      && /^\/DE\/Presse\/Pressemitteilungen\/.+\.html$/.test(url.pathname) ? url.href : "";
  } catch (_) { return ""; }
}

function regierungGovdataNoticeUrl(value) {
  if (typeof value !== "string" || value.length > 550) return "";
  return /^https:\/\/(?:www\.)?bundesregierung\.de\/breg-de\/aktuelles\/[a-z0-9-]+-[1-9]\d{5,9}$/u.test(value) ? value : "";
}

const FACHPUBLIKATIONEN_HINWEISE = Object.freeze({
  "fach-rki-johm-14611": { original: "https://doi.org/10.25646/14611", lizenz: "https://creativecommons.org/licenses/by/4.0/" },
  "fach-bibb-qube-21168": { original: "https://www.bibb.de/dienst/publikationen/de/21168", lizenz: "https://creativecommons.org/licenses/by-sa/4.0/" }
});

function boundSourceNotice(source, articleHref) {
  const notice = source && source.sourceNotice;
  if (!notice || typeof notice !== "object" || typeof notice.text !== "string" || !notice.text.trim()) return null;
  if (Object.hasOwn(FACHPUBLIKATIONEN_HINWEISE, notice.sourceId)) {
    const beleg = FACHPUBLIKATIONEN_HINWEISE[notice.sourceId];
    const canonical = beleg.original.replace("https://www.", "https://");
    if (notice.scope !== "licensed_abstract_excerpt" || notice.articleUrl !== articleHref
      || (articleHref !== beleg.original && articleHref !== canonical) || notice.originalUrl !== beleg.original
      || notice.licenseUrl !== beleg.lizenz || typeof notice.articleTitle !== "string" || !notice.articleTitle.trim()
      || notice.articleTitle.length > 300 || typeof notice.changes !== "string" || !notice.changes.trim()
      || [source.sourceId, source.source_id].filter(v => v != null).some(v => v !== notice.sourceId)
      || (notice.sourceId === "fach-rki-johm-14611" ? !Number.isFinite(Date.parse(notice.publishedAt)) : notice.publishedAt !== null)
      || [source.publishedAt, source.published_at].filter(v => v != null && v !== "")
        .some(v => Date.parse(v) !== Date.parse(notice.publishedAt))) return null;
    return notice;
  }
  if (notice.sourceId === "bundesregierung-presse-govdata-rss") {
    const article = regierungGovdataNoticeUrl(notice.articleUrl), original = regierungGovdataNoticeUrl(notice.originalUrl);
    const ohneWww = url => url.replace("https://www.", "https://");
    if (!article || article !== articleHref || !original || ohneWww(article) !== ohneWww(original)
      || [source.sourceId, source.source_id].filter(v => v != null).some(v => v !== notice.sourceId)
      || !["licensed_rss_excerpt", "title_link_metadata"].includes(notice.scope)
      || notice.licenseUrl !== "https://www.govdata.de/ckan/api/3/action/package_show?id=bundesregierung--pressemitteilungen"
      || typeof notice.articleTitle !== "string" || !notice.articleTitle.trim() || notice.articleTitle.length > 300
      || !Number.isFinite(Date.parse(notice.publishedAt))
      || [source.publishedAt, source.published_at].filter(v => v != null)
        .some(v => Date.parse(v) !== Date.parse(notice.publishedAt))) return null;
    return notice;
  }
  if (notice.sourceId === "fach-irights-rss") {
    const article = irightsSourceNoticeUrl(notice.articleUrl);
    const licensed = notice.scope === "licensed_rss_excerpt";
    if (!article || article !== articleHref || (source.sourceId && source.sourceId !== notice.sourceId)
      || typeof notice.articleTitle !== "string" || !notice.articleTitle || notice.articleTitle.length > 300
      || !["licensed_rss_excerpt", "title_link_metadata"].includes(notice.scope)
      || (licensed ? !irightsSourceNoticeUrl(notice.originalUrl, true)
        || notice.licenseUrl !== "https://creativecommons.org/licenses/by/4.0/deed.de"
        || !Number.isFinite(Date.parse(notice.publishedAt))
        : notice.originalUrl !== article || notice.licenseUrl != null)
      || [source.publishedAt, source.published_at].filter(v => v != null)
        .some(v => Date.parse(v) !== Date.parse(notice.publishedAt))) return null;
    return notice;
  }
  if (notice.sourceId === "fach-destatis-aktuell-rss") {
    const article = destatisSourceNoticeUrl(notice.articleUrl), original = destatisSourceNoticeUrl(notice.originalUrl);
    // Nur die vorhandene www-Kanonisierung derselben Pressemitteilung zulassen.
    // Die allgemeine Linkfreigabe anderer Herkunftshinweise bleibt unveraendert.
    if (!article || article !== articleHref || !original
      || article.replace("https://www.destatis.de/", "https://destatis.de/")
        !== original.replace("https://www.destatis.de/", "https://destatis.de/")
      || [source.sourceId, source.source_id].filter(v => v != null).some(v => v !== notice.sourceId)
      || notice.scope !== "licensed_rss_excerpt"
      || typeof notice.articleTitle !== "string" || !notice.articleTitle.trim() || notice.articleTitle.length > 300
      || notice.licenseUrl !== "https://www.destatis.de/DE/Service/Impressum/_inhalt.html"
      || !Number.isFinite(Date.parse(notice.publishedAt))
      || [source.publishedAt, source.published_at].filter(v => v != null)
        .some(v => Date.parse(v) !== Date.parse(notice.publishedAt))
      || typeof notice.changes !== "string" || !notice.changes.trim()) return null;
    return notice;
  }
  const host = { "bundespuls-vorgaenge-rss": "bundespuls.de", "eurlex-amtsblatt-l-rss": "eur-lex.europa.eu" }[notice.sourceId];
  // Die Quellenangabe gehört nur zum angezeigten Artikel; ein kopierter Hinweis
  // darf weder eine andere Quelle noch einen bloßen Feedlink umetikettieren.
  try {
    const article = new URL(notice.articleUrl);
    const shown = new URL(articleHref);
    if (!host || article.hostname !== host || !sourceNoticeHref(article.href)
      || shown.href !== article.href || (source.sourceId && source.sourceId !== notice.sourceId)) return null;
  } catch (_) { return null; }
  return notice;
}

function bundespulsPublicationUnknown(source, articleHref) {
  return !source?.publishedAt && !source?.published_at
    && boundSourceNotice(source, articleHref)?.sourceId === "bundespuls-vorgaenge-rss";
}

function renderSourceNotice(source, articleHref = source && (source.itemUrl || source.url || source.sourceUrl || source.href)) {
  const notice = boundSourceNotice(source, articleHref);
  if (!notice) return "";
  const original = Object.hasOwn(FACHPUBLIKATIONEN_HINWEISE, notice.sourceId) ? notice.originalUrl
    : notice.sourceId === "fach-irights-rss"
    ? irightsSourceNoticeUrl(notice.originalUrl, notice.scope === "licensed_rss_excerpt")
    : notice.sourceId === "bundesregierung-presse-govdata-rss" ? regierungGovdataNoticeUrl(notice.originalUrl)
    : notice.sourceId === "fach-destatis-aktuell-rss" ? destatisSourceNoticeUrl(notice.originalUrl) : sourceNoticeHref(notice.originalUrl);
  const license = ["fach-destatis-aktuell-rss", "bundesregierung-presse-govdata-rss"].includes(notice.sourceId)
    ? notice.licenseUrl : sourceNoticeHref(notice.licenseUrl);
  const changes = typeof notice.changes === "string" ? notice.changes.trim() : "";
  const originalLabel = typeof notice.originalLabel === "string" && notice.originalLabel.trim() ? notice.originalLabel : "Originalquelle";
  const date = bundespulsPublicationUnknown(source, articleHref) ? " Veröffentlichungsdatum unbekannt." : "";
  return `<p class="source-notice">${escapeHtml(notice.text)}${original ? ` <a href="${escapeAttribute(original)}" target="_blank" rel="noopener noreferrer">${escapeHtml(originalLabel)}</a>.` : ""}${changes ? ` <span>${escapeHtml(changes)}</span>` : ""}${date}${license ? ` <a href="${escapeAttribute(license)}" target="_blank" rel="noopener noreferrer">Nutzungshinweis</a>.` : ""}</p>`;
}

function withSourceNotice(markup, source, articleHref) {
  const notice = renderSourceNotice(source, articleHref);
  const dip = renderDipBeratungsstand(source, articleHref);
  return notice || dip ? `<div class="source-with-notice">${markup}${notice}${dip}</div>` : markup;
}

function renderDipBeratungsstand(source, articleHref) {
  return renderDipBeratungsstandKern(source,articleHref)
    + renderDipFraktionsaktivitaet(source?.dipFraktionsaktivitaet, articleHref)
    + renderDipAbstimmungen(source?.dipAbstimmungen, articleHref)
    + (source?.parlamentsDokumentUrl === articleHref ? renderParlamentsOriginale(source.parlamentsBelege) : "");
}

function renderDipAbstimmungen(belege, articleHref) {
  const drs = /^https:\/\/dserver\.bundestag\.de\/btd\/21\/(\d{3})\/21(\d{5,7})\.pdf$/.exec(articleHref);
  if (!drs || !drs[2].startsWith(drs[1]) || !Array.isArray(belege) || belege.length > 3) return "";
  const nummer = "21/" + Number(drs[2]);
  return belege.flatMap(b => {
    const pdf = /^https:\/\/www\.bundestag\.de\/resource\/blob\/[1-9]\d{0,14}\/(\d{8})_([1-9]\d{0,2})\.pdf$/.exec(b?.originalUrl);
    if (!pdf || b.dokumentUrl !== articleHref || b.dokumentnummer !== nummer
        || !/^\d{4}-\d{2}-\d{2}$/.test(b.datum) || b.datum.replaceAll("-", "") !== pdf[1]
        || b.abstimmungsnummer !== Number(pdf[2]) || !Number.isInteger(b.sitzung) || b.sitzung < 1
        || (b.buchstabe !== null && !/^[a-z]$/.test(b.buchstabe || ""))) return [];
    const { ja, nein, enthaltungen, abgegeben, nichtAbgegeben, ungueltig } = b.stimmen || {};
    if (![ja, nein, enthaltungen, abgegeben, nichtAbgegeben, ungueltig].every(n => Number.isInteger(n) && n >= 0)
        || !abgegeben || ja + nein + enthaltungen + ungueltig !== abgegeben || abgegeben + nichtAbgegeben > 1000) return [];
    const datum = b.datum.split("-").reverse().join(".");
    const bezug = "BT-Drs. " + nummer + (b.buchstabe ? " Buchstabe " + b.buchstabe : "");
    return [`<p class="source-notice" data-dip-abstimmung>${escapeHtml(bezug)} · ${datum}. ${ja} Ja, ${nein} Nein, ${enthaltungen} Enthaltungen${ungueltig ? ", " + ungueltig + " ungültig" : ""}. <a href="${escapeAttribute(b.originalUrl)}" target="_blank" rel="noopener noreferrer">Endgültiges Ergebnis · Deutscher Bundestag</a></p>`];
  }).join("");
}

function renderDipFraktionsaktivitaet(beleg, articleHref) {
  if (beleg?.originalUrl !== articleHref || typeof articleHref !== "string"
      || !/^https:\/\/dserver\.bundestag\.de\/btd\/21\/\d{3}\/21\d{5,7}\.pdf$/.test(articleHref)
      || !/^21\/[1-9]\d{0,6}$/.test(beleg?.dokumentnummer || "") || beleg.dokumentbezeichnung !== "BT-Drs."
      || beleg.dipUrl !== "https://dip.bundestag.de/"
      || !Array.isArray(beleg.fraktionen) || !beleg.fraktionen.length || beleg.fraktionen.length > 10
      || !beleg.fraktionen.every(f => typeof f?.name === "string" && f.name.length > 0 && f.name.length <= 120)) return "";
  const fraktionen = beleg.fraktionen.map(f => f.name).join(", ");
  return `<p class="source-notice" data-dip-fraktionsaktivitaet>Einbringende Fraktionen: ${escapeHtml(fraktionen)}. `
    + `<a href="${escapeAttribute(articleHref)}" target="_blank" rel="noopener noreferrer">BT-Drs. ${escapeHtml(beleg.dokumentnummer)}</a>. `
    + `Quelle: Deutscher Bundestag/Bundesrat – DIP. <a href="https://dip.bundestag.de/" target="_blank" rel="noopener noreferrer">Originaldaten kostenlos bei DIP</a>. `
    + `Strukturierte Metadaten für die Anzeige ausgewählt und Fraktionen zugeordnet.</p>`;
}
function renderParlamentsKontext(kontext) {
  if (kontext?.version !== 1 || kontext.coverage !== "partial" || !Array.isArray(kontext.belege) || kontext.belege.length > 5) return "";
  if (kontext.ebene === "land") return renderLandesParlamentsKontext(kontext);
  // Hintergrundwissen zum Mandat, keine Meldung: als geschlossene Zeile am Ende (Design 07.12.2026); Inhalt unverändert.
  return `<section class="ui-source-details" data-parlamentskontext>${renderCustomerDisclosure("Amtliche parlamentarische Grundlagen", `<p>Begrenzter Quellenstand für Ihr Mandat; keine Zuordnung zu einer bestimmten Meldung.</p><p>Quelle: Deutscher Bundestag. Strukturierte Angaben ausgewählt und gegliedert. Planungsangaben; Durchführung, Beschlüsse und spätere Änderungen sind nicht bestätigt. Kein persönlicher Anwesenheits- oder Handlungsauftrag.</p>${renderParlamentsOriginale(kontext.belege, true)}`)}</section>`;
}
function renderLandesParlamentsKontext(kontext) {
  const land = kontext.land === "berlin" ? "Berlin" : kontext.land === "brandenburg" ? "Brandenburg" : "";
  if (!land) return "";
  const arte = {
    landesregierung: "Mitteilung der Landesregierung", pressemitteilung: "Parlamentsmitteilung",
    drucksache: "Drucksache (PDF)", anfragedokument: "Dokument zu einer schriftlichen Anfrage (PDF)",
    plenarprotokoll: "Plenarprotokoll (PDF)", ausschussprotokoll: "Ausschussprotokoll (PDF)",
    terminverweis: "Amtlicher Terminverweis", beschlussverzeichnis: "Amtliches Gesetzesverzeichnis"
  };
  const hoste = land === "Berlin" ? ["berlin.de", "parlament-berlin.de", "pardok.parlament-berlin.de"]
    : ["landtag.brandenburg.de", "parlamentsdokumentation.brandenburg.de"];
  const tagAnzeige = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value.split("-").reverse().join(".") : "";
  const uhrAnzeige = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || "") ? value + " Uhr" : "";
  const original = value => {
    if (typeof value !== "string" || value.length > 700) return null;
    let url;
    try { url = new URL(value); } catch { return null; }
    const bezifferteSeite = /^\?skip=(0|[1-9]\d{0,5})$/.exec(url.search);
    const verzeichnis = land === "Brandenburg" && url.hostname.replace(/^www\./, "") === "landtag.brandenburg.de"
      && url.pathname === "/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257"
      && bezifferteSeite && Number(bezifferteSeite[1]) % 12 === 0;
    return url.protocol === "https:" && !url.username && !url.password && !url.port && (!url.search || verzeichnis) && !url.hash
      && hoste.includes(url.hostname.replace(/^www\./, "")) ? url.href : null;
  };
  const referenz = (href, label) => `<a href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
  const status = { "im-plenum-behandelt": "Im Plenum behandelt", "im-ausschuss-behandelt": "Im Ausschuss behandelt" };
  const belege = kontext.belege.map(beleg => {
    if (beleg?.art === "kommunales-amtsblatt" && land === "Brandenburg") {
      const link = /^https:\/\/www\.stadt-brandenburg\.de\/fileadmin\/pdf\/10\/Buero_SVV\/Amtsblatt\/(20\d{2})\/Amtsblatt_(\d{1,3})_(\d{2})\.pdf$/.exec(beleg.originalUrl);
      const publikation = tagAnzeige(beleg.publikationstag);
      if (!link || link[1] !== beleg.ausgabejahr || link[1].slice(2) !== link[3] || !publikation
          || !beleg.publikationstag.startsWith(link[1]) || !/^[1-9]\d{0,2}$/.test(beleg.ausgabenummer)
          || Number(link[2]) !== Number(beleg.ausgabenummer) || !Array.isArray(beleg.kommunaleBeschluesse)
          || beleg.kommunaleBeschluesse.length > 12) return "";
      const beschluesse = beleg.kommunaleBeschluesse.flatMap(b => {
        const tag = tagAnzeige(b?.sitzungstag);
        return tag && b.sitzungstag <= beleg.publikationstag && /^[1-9]\d{0,5}\/20\d{2}$/.test(b?.nummer || "")
          ? [`<li>Öffentliche Sitzung am ${tag} · Beschluss ${b.nummer}</li>`] : [];
      });
      if (!beschluesse.length) return "";
      return `<li data-parlamentsbeleg data-kommunales-amtsblatt>${referenz(beleg.originalUrl,
        "Amtsblatt Brandenburg an der Havel · " + beleg.ausgabenummer + "/" + beleg.ausgabejahr)} · Veröffentlichung ${publikation}<ul>${beschluesse.join("")}</ul></li>`;
    }
    if (beleg?.art === "sitzungsverlauf" && land === "Berlin") {
      const tag = tagAnzeige(beleg.tag);
      const ticker = "https://www.parlament-berlin.de/mediathek/parlament-live/liveticker-hauptausschuss";
      const kalender = "https://www.parlament-berlin.de/appointments_com_utf8.xml";
      const geplant = uhrAnzeige(beleg.geplant), begonnen = uhrAnzeige(beleg.begonnen), beendet = uhrAnzeige(beleg.beendet);
      if (!tag || beleg.originalUrl !== ticker || beleg.kalenderUrl !== kalender || beleg.gremium !== "Hauptausschuss"
          || typeof beleg.sitzungsnummer !== "string" || !/^[1-9]\d{0,3}$/.test(beleg.sitzungsnummer)
          || !geplant || (!begonnen && !beendet) || (beendet && beendet < (begonnen || geplant))) return "";
      const zeiten = ["Angesetzt " + geplant, begonnen && "Begonnen " + begonnen, beendet && "Beendet " + beendet].filter(Boolean);
      const titel = `Hauptausschuss · Sitzung ${beleg.sitzungsnummer} · ${tag}`;
      return `<li data-parlamentsbeleg data-hauptausschuss-verlauf>${escapeHtml(titel + " · " + zeiten.join(" · "))} · ${referenz(ticker, "Zeiten laut amtlichem Liveticker")} · ${referenz(kalender, "Amtlicher Ausschusskalender")}</li>`;
    }
    const url = original(beleg?.originalUrl);
    if (!url || !Object.hasOwn(arte, beleg.art)) return "";
    const publikation = tagAnzeige(beleg.publikationstag), dokument = tagAnzeige(beleg.dokumentdatum);
    const nummer = /^V-\d{1,12}$/.test(beleg.vorgang?.nummer || "") ? beleg.vorgang.nummer : "";
    const wp8Datensatz = "https://www.parlamentsdokumentation.brandenburg.de/opendata/exportWP8.xml";
    const wp8 = land === "Brandenburg" && beleg.wp8?.datensatzUrl === wp8Datensatz
      && /^https:\/\/www\.parlamentsdokumentation\.brandenburg\.de\/starweb\/LBB\/ELVIS\/parladoku\/w8\/(?:drs|plpr|apr)\//.test(url);
    const dokumentnummer = wp8 && /^8\/[1-9]\d{0,7}$/.test(beleg.dokumentnummer || "") ? beleg.dokumentnummer : "";
    const angaben = [publikation && "Veröffentlichung " + publikation, dokument && "Dokumentdatum " + dokument,
      nummer && [beleg.vorgang.typ, nummer].filter(Boolean).join(" "),
      Object.hasOwn(status, beleg.beratungsstand) && status[beleg.beratungsstand]].filter(Boolean);
    const termine = (Array.isArray(beleg.termine) ? beleg.termine : []).slice(0, 12).flatMap(termin => {
      const href = original(termin?.originalUrl), fundstelle = original(termin?.fundstelleUrl);
      const tag = tagAnzeige(termin?.tag), zeit = uhrAnzeige(termin?.uhrzeit);
      if (!href || !fundstelle || !tag || !zeit || termin.typ !== "sitzungsbeginn" || termin.stand !== "angekuendigt") return [];
      const gremium = typeof termin.gremium === "string" && termin.gremium.length <= 130 ? " · " + termin.gremium : "";
      const beschriftung = `Sitzungsbeginn · ${tag}, ${zeit}${gremium}`;
      return [href === url ? escapeHtml(beschriftung) : referenz(href, beschriftung)];
    });
    const fristen = (Array.isArray(beleg.fristen) ? beleg.fristen : []).slice(0, 10).flatMap(frist => {
      const href = original(frist?.originalUrl), tag = tagAnzeige(frist?.tag);
      if (!href || !tag || frist.art !== "einreichung-aenderungsantraege" || !/^\d{1,2}\/\d{1,8}$/.test(frist.nummer || "")) return [];
      const zeit = uhrAnzeige(frist.uhrzeit);
      const beschriftung = `Fristbitte für Änderungsanträge laut Entwurf zu Drs. ${frist.nummer} · ${tag}${zeit ? ", " + zeit : ""}`;
      return [href === url ? escapeHtml(beschriftung) : referenz(href, beschriftung)];
    });
    const beschluesse = (Array.isArray(beleg.beschluesse) ? beleg.beschluesse : []).slice(0, 10).flatMap(beschluss => {
      const tag = tagAnzeige(beschluss?.tag), href = original(beschluss?.originalUrl);
      if (!href || !tag || beschluss.art !== "gesetz-beschlossen" || !Array.isArray(beschluss.drucksachen)) return [];
      const drs = beschluss.drucksachen.slice(0, 12).flatMap(d => {
        const ziel = original(d?.url);
        return ziel && /^8\/\d{1,8}$/.test(d.nummer || "") ? [referenz(ziel, "Drs. " + d.nummer)] : [];
      });
      if (!drs.length) return [];
      const { verkuendungsdatum, gvbl, originalUrl: verkuendungsUrl } = beschluss.verkuendung || {};
      const tagVerkuendung = tagAnzeige(verkuendungsdatum);
      const verkuendung = [];
      if (land === "Brandenburg" && tagVerkuendung && ["I", "II"].includes(gvbl?.teil) && typeof gvbl.nummer === "string"
        && /^\d{4}$/.test(gvbl.jahr || "") && /^[1-9]\d{0,3}$/.test(gvbl.nummer || "")) {
        const label = `Verkündet am ${tagVerkuendung} · GVBl. ${gvbl.teil}/${gvbl.jahr}/Nr. ${gvbl.nummer}`;
        const amtlichesZiel = "https://bravors.brandenburg.de/fm/76/GVBl_I_19_2026.pdf";
        const originalBelegt = gvbl.teil === "I" && gvbl.jahr === "2026" && gvbl.nummer === "19"
          && verkuendungsdatum === "2026-06-22" && verkuendungsUrl === amtlichesZiel;
        verkuendung.push(originalBelegt ? referenz(amtlichesZiel, label) : escapeHtml(label));
      }
      return ["Gesetz beschlossen am " + escapeHtml(tag) + " · " + drs.join(", "), ...verkuendung];
    });
    const p = beleg.pardok;
    const pardokHinweis = land === "Berlin" && beleg.art === "drucksache"
      && /^https:\/\/pardok\.parlament-berlin\.de\/starweb\/adis\/citat\/VT\/20\/DruckSachen\/d20-\d{1,8}\.pdf$/.test(url)
      && /^https:\/\/pardok\.parlament-berlin\.de\/api\/v1\/drucksache\/D-\d{1,10}$/.test(p?.datensatzUrl || "")
      && p.lizenzUrl === "https://www.govdata.de/dl-de/by-2-0"
      ? ["Parlamentsdokumentation, Abgeordnetenhaus von Berlin · " + referenz(p.datensatzUrl, "PARDOK-Datensatz")
        + " · " + referenz(p.lizenzUrl, "dl-de/by-2-0") + " · Metadaten ausgewählt."] : [];
    const wp8Hinweis = wp8 ? ["Parlamentsdokumentation, Landtag Brandenburg · "
      + referenz(wp8Datensatz, "WP8-Metadaten") + (beleg.wp8.begrenzt === true ? " · Umfang begrenzt." : ".")] : [];
    const details = [...termine, ...fristen, ...beschluesse, ...pardokHinweis, ...wp8Hinweis];
    const zeilen = details.length ? `<ul>${details.map(zeile => `<li>${zeile}</li>`).join("")}</ul>` : "";
    const label = dokumentnummer ? `${arte[beleg.art]} · ${dokumentnummer}` : arte[beleg.art];
    return `<li data-parlamentsbeleg${wp8 ? " data-wp8-serienbeleg" : ""}>${referenz(url, label)}${angaben.length ? " · " + escapeHtml(angaben.join(" · ")) : ""}${zeilen}</li>`;
  }).join("");
  if (!belege) return "";
  return `<section class="ui-source-details" data-parlamentskontext>${renderCustomerDisclosure("Amtliche Landesbelege · " + land, `<p>Ausgewählte amtliche Fakten und Originale. Angekündigte Sitzungstermine geben den veröffentlichten Planungsstand wieder.</p><ul>${belege}</ul>`)}</section>`;
}

function renderParlamentsOriginale(belege, gemeinsamerHinweis = false) {
  if (!Array.isArray(belege) || belege.length > 5) return "";
  const datum = (v,zeit=false) => {
    if (!v) return "nicht belegt";
    const d = new Date(zeit ? v : String(v).slice(0,10)+"T12:00:00Z");
    if (!Number.isFinite(d.getTime())) return "nicht belegt";
    return new Intl.DateTimeFormat("de-DE",{ dateStyle:"medium",...(zeit ? { timeStyle:"short" } : {}),timeZone:"Europe/Berlin" }).format(d);
  };
  const link = v => {
    try { const u=new URL(v); return u.protocol==="https:" && u.hostname==="www.bundestag.de" && !u.username && !u.password && !u.port && !u.search && !u.hash
      && /^\/resource\/blob\/\d+\/[^/]+\.(pdf|ics)$/i.test(u.pathname) ? u.href : ""; } catch { return ""; }
  };
  return belege.map(b => {
    if (b?.version !== 1 && b?.gelesenAm !== null || !["Hauptausschuss","Stellvertretung","Bundestagsmandat"].includes(b?.rolle)
      || !Array.isArray(b.originale) || b.originale.length > 8 || !Array.isArray(b.sitzungen) || b.sitzungen.length > 12 || !Array.isArray(b.termine) || b.termine.length > 3) return "";
    const lesezeit = b.gelesenAm ? `Beobachtung: ${datum(b.gelesenAm,true)}. ${b.aktuell ? "" : "Kein aktueller Stand bestätigt."}` : "Kein gespeicherter Originalstand bestätigt.";
    const meetings = b.sitzungen.map(m => {
      const offen = m.stand !== "geplant" || m.konflikte?.length;
      const name = offen ? "Sitzungszuordnung ungeklärt" : `Sitzung ${String(m.kennung).split("|")[0]}`;
      const tops = (Array.isArray(m.tops) ? m.tops : []).slice(0,8).map(t => {
        const fristen=(Array.isArray(t.fristen)?t.fristen:[]).slice(0,30).map(f =>
          `${f.art} ${datum(f.zeitpunkt || f.tag,Boolean(f.zeitpunkt))} (${f.status === "abgelaufen" ? "abgelaufen" : f.status === "unbestaetigt" ? "nicht aktuell bestätigt" : "laut Plan"})`).join("; ");
        return `<li>${escapeHtml(`TOP ${t.nummer}${fristen ? "; "+fristen : ""}`)}</li>`;
      }).join("");
      return `<li>${escapeHtml(`${name}; geplanter Beginn: ${m.beginn ? datum(m.beginn,true) : "nicht eindeutig bestätigt"}.`)}${tops ? `<ul>${tops}</ul>` : ""}${offen ? " Widerspruch oder unvollständige Fassung; keine aktuelle TOP-Zuordnung bestätigt." : ""}</li>`;
    }).join("");
    const wochen=b.termine.map(t=>`<li>${escapeHtml(`Sitzungswoche ${datum(t.von)} bis vor ${datum(t.bisExklusiv)} (Ende exklusiv); ${t.status}. Keine konkrete Sitzungs- oder Anwesenheitszuordnung.`)}</li>`).join("");
    const originale=b.originale.map(o=>{
      const url=link(o.url);if(!url)return "";
      const einzel=b.sitzungen.some(m=>m.konflikte?.length) ? (o.sitzungen||[]).slice(0,12).map(m=>
        `Original nennt Sitzung ${m.nummer}, ${datum(m.beginn||m.tag,Boolean(m.beginn))}.`).join(" ") : "";
      return `<p><a href="${escapeAttribute(url)}" target="_blank" rel="noopener noreferrer">Amtlicher Originalbeleg</a>${o.veroeffentlicht ? ` · Veröffentlichung ${escapeHtml(datum(o.veroeffentlicht))}` : ""}${o.fassungsdatum ? ` · Dokumentstand ${escapeHtml(datum(o.fassungsdatum))}` : ""}${einzel ? `<br>${escapeHtml(einzel)} Zusammenführung ungeklärt.` : ""}</p>`;
    }).join("");
    return `<details class="source-notice" data-parlamentsbeleg><summary>${escapeHtml(`${b.name} · ${b.rolle}${b.dokumentnummer ? " · Drucksache "+b.dokumentnummer : ""}`)}</summary><p>${gemeinsamerHinweis ? "" : "Quelle: Deutscher Bundestag. Strukturierte Angaben ausgewählt und gegliedert. "}${escapeHtml(lesezeit)}</p>${b.sitzungszuordnung === "unbekannt" ? "<p>Gemeinsames Plenarprogramm: Zuordnung dieser Drucksache zu einem einzelnen Sitzungstag oder TOP nicht bestätigt.</p>" : ""}<ul>${meetings}${wochen}</ul>${originale}${gemeinsamerHinweis ? "" : `<p>Planungsangaben; Durchführung, Beschlüsse und spätere Änderungen sind nicht bestätigt. Kein persönlicher Anwesenheits- oder Handlungsauftrag.</p>`}</details>`;
  }).join("");
}
function renderDipBeratungsstandKern(source, articleHref) {
  const values=source?.dipBeratungsstaende;
  if (!Array.isArray(values) || values.length>20) return "";
  const pdf=value=>{
    try { const u=new URL(value); return u.protocol==="https:" && u.hostname==="dserver.bundestag.de"
      && !u.username && !u.password && !u.port && !u.search && /^\/(?:bt[dp]|br[dp])\/\d{2}\/.+\.pdf$/.test(u.pathname) ? u.href : ""; }
    catch { return ""; }
  };
  if (!values.length) return source.dipDokumentUrl===articleHref && pdf(articleHref)
    ? '<p class="source-notice" data-dip-beratungsstand>Aktueller Beratungsstand unbekannt: Eine amtliche Vorgangszuordnung ist zu diesem Dokument noch nicht belegt.</p>' : "";
  return values.map(s=>{
    if (s?.version!==1 || !/^[1-9]\d{0,11}$/.test(s.vorgangId||"") || s.artikelUrl!==articleHref
      || s.originalUrl!==`https://dip.bundestag.de/vorgang/-/${s.vorgangId}` || s.folgestand!=="unbekannt"
      || typeof s.titel!=="string" || typeof s.stand!=="string" || !Array.isArray(s.schritte) || s.schritte.length>12
      || s.gelesenAm!==null && (typeof s.gelesenAm !== "string" || !Number.isFinite(Date.parse(s.gelesenAm)))) return "";
    const read=s.gelesenAm ? ` Zuletzt abgerufen: ${s.gelesenAm}.` : " Kein gespeicherter Abrufbeleg vorhanden.";
    const dates=[s.dokumentdatum ? `Dokumentstand: ${s.dokumentdatum}` : "",
      s.aktualisiert ? `DIP-Aktualisierung: ${s.aktualisiert}` : ""].filter(Boolean).join(" · ");
    const verkuendungen = Array.isArray(s.verkuendungen) && s.verkuendungen.length <= 4 && s.gelesenAm
      ? s.verkuendungen.map(v => {
        const datum = v?.verkuendungsdatum;
        if (typeof datum !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(datum)
          || datum < "2025-03-25" || datum > s.gelesenAm.slice(0, 10)
          || new Date(datum).toJSON()?.slice(0, 10) !== datum || v.jahrgang !== datum.slice(0, 4)
          || typeof v.heftnummer !== "string" || !/^[1-9]\d{0,7}$/.test(v.heftnummer)) return "";
        const fundstelle = v.jahrgang + "/" + v.heftnummer;
        const pfade = ["/bgbl/1/" + fundstelle + "/VO.html", "/eli/bund/BGBl_1/" + fundstelle, "/eli/bund/bgbl-1/" + fundstelle];
        if (!pfade.some(pfad => v.originalUrl === "https://recht.bund.de" + pfad
          || v.originalUrl === "https://www.recht.bund.de" + pfad)) return "";
        return `<p>Verkündet am ${escapeHtml(datum)} · <a href="${escapeAttribute(v.originalUrl)}" target="_blank" rel="noopener noreferrer">BGBl. I ${escapeHtml(v.jahrgang)} Nr. ${escapeHtml(v.heftnummer)}</a></p>`;
      }).join("") : "";
    const details=s.schritte.map(p=>{
      const url=pdf(p.originalUrl);
      if (!url || !/^\d{4}-\d\d-\d\d$/.test(p.datum||"") || typeof p.phase!=="string"
        || !["BT","BR"].includes(p.zuordnung) || !["Drucksache","Plenarprotokoll"].includes(p.dokumentart)
        || typeof p.fortsetzung!=="boolean" || typeof p.nachtrag!=="boolean"
        || !Array.isArray(p.beschluesse) || !Array.isArray(p.ueberweisungen)) return "";
      const labels={beschlusstenor:"Beschluss",dokumentnummer:"Vorlage",seite:"Seite",abstimmungsart:"Abstimmungsart",
        abstimm_ergebnis_bemerkung:"Abstimmungsergebnis",grundlage:"Grundlage",mehrheit:"Mehrheit"};
      const b=p.beschluesse.map(v=>Object.entries(v).filter(([k,x])=>Object.hasOwn(labels,k) && x!==null)
        .map(([k,v])=>`${labels[k]}: ${String(v)}`).join("; "));
      const u=p.ueberweisungen.map(v=>`${v.ausschuss} (${v.ausschuss_kuerzel}), ${v.federfuehrung===true ? "mit Federführung" : "ohne Federführung"}${v.ueberweisungsart ? `; ${v.ueberweisungsart}` : ""}`);
      const kontext=[p.zuordnung==="BT" ? "Deutscher Bundestag" : "Bundesrat",p.dokumentart,
        p.fortsetzung ? "Fortsetzung" : "",p.nachtrag ? "Nachtrag" : ""].filter(Boolean).join(" · ");
      return `<p>${escapeHtml(`${p.datum}: ${kontext}; ${p.phase}; ${p.dokumentnummer}`)} <a href="${escapeAttribute(url)}" target="_blank" rel="noopener noreferrer">Originalbeleg</a>${[...b,...u].map(v=>`<br>${escapeHtml(v)}`).join("")}</p>`;
    }).join("");
    return `<div class="source-notice" data-dip-beratungsstand><p>Quelle: Deutscher Bundestag/Bundesrat – DIP. <a href="${escapeAttribute(s.originalUrl)}" target="_blank" rel="noopener noreferrer">DIP-Vorgang ${escapeHtml(s.vorgangId)} · Originaldaten kostenlos</a>. Strukturierte Angaben für diese Anzeige ausgewählt und gegliedert.</p>${escapeHtml(s.titel)}<p>Beratungsstand laut DIP: ${escapeHtml(s.stand)}.${escapeHtml(read)} ${escapeHtml(dates)}</p>${verkuendungen}<p>Spätere Änderungen sind nicht bestätigt.</p>${s.positionenVollstaendig===false ? '<p>Der Verfahrensverlauf ist nicht vollständig belegt.</p>' : ""}${details ? `<details><summary>Belegte Verfahrensschritte</summary>${details}</details>` : ""}</div>`;
  }).join("");
}

function renderSourceBasis(item) {
  const sources = (item.sources || []).filter((source) => Boolean(sourceHref(source)));
  if (!sources.length) return "";
  return `
    <section class="source-basis">
      <h2>Quellenbasis</h2>
      ${sources.slice(0, 12).map((source) => {
        const href = sourceHref(source);
        const date = bundespulsPublicationUnknown(source, href)
          ? (source.retrievedAt ? `Abgerufen ${sourceTimeLabel(source.retrievedAt)}` : "Veröffentlichungsdatum unbekannt")
          : source.publishedAt
            ? sourceTimeLabel(source.publishedAt)
            : (source.retrievedAt ? erfasstAmLabel(source.retrievedAt) : "Zeitpunkt offen");
        return withSourceNotice(`
        <a class="source-row" href="${escapeAttribute(href)}" target="_blank" rel="noopener noreferrer">
          <div>
            <span>${escapeHtml(source.sourceName || "Quelle")}</span>
            <p>${escapeHtml(source.excerpt || source.relevanceReason || "Quelle wurde für diese Empfehlung herangezogen.")}</p>
            <small>${escapeHtml(date)} · Direkter Artikellink.</small>
          </div>
          <small>${escapeHtml(confidenceAdjective(source.confidence))} Sicherheit</small>
        </a>
      `, source, href);
      }).join("")}
    </section>
  `;
}

function primarySource(item) {
  if (item.primarySource || item.sources?.[0]) return item.primarySource || item.sources?.[0];
  if (item.sourceName || item.url || item.sourceUrl) {
    return {
      sourceName: item.sourceName,
      sourceId: item.sourceId,
      itemUrl: item.url,
      sourceUrl: item.sourceUrl,
      sourceNotice: item.sourceNotice,
      publishedAt: item.publishedAt || item.published_at,
      confidence: item.confidence
    };
  }
  return null;
}

function sourceHref(source) {
  const candidates = [source?.itemUrl, source?.url].filter(Boolean);
  return candidates.find((url) => isDirectArticleHref(url, source)) || "";
}

function hasPreciseSource(item) {
  if (!item) return false;
  if (sourceHref(item)) return true;
  const sources = [item.primarySource, ...(item.sources || [])].filter(Boolean);
  return sources.some((source) => Boolean(sourceHref(source)));
}

function sourceLinkLabel(source) {
  return "Artikel öffnen";
}

function isDirectArticleHref(url, source = {}) {
  // Quellenpflicht-Sprint 2026-08-22: nur https zaehlt als echte oeffnende Quelle
  // (vorher auch http). Klartext-http-Quellen kommen in den Daten nicht vor;
  // eine Quelle ohne https-URL verschwindet ehrlich statt unsicher zu verlinken.
  if (!/^https:\/\//i.test(String(url || ""))) return false;
  if (String(url).includes("example.local") || isGoogleArticleProxy(url)) return false;
  if (source?.linkType && source.linkType !== "direct") return false;
  if (Object.hasOwn(FACHPUBLIKATIONEN_HINWEISE, source.sourceNotice?.sourceId) && boundSourceNotice(source, url)) return true;
  return !isLikelyPublisherHomepage(url, source);
}

function isGoogleArticleProxy(url) {
  try {
    const parsed = new URL(String(url || ""));
    return parsed.hostname.includes("google.");
  } catch {
    return false;
  }
}

function isLikelyPublisherHomepage(url, source = {}) {
  try {
    const parsed = new URL(String(url || ""));
    const path = parsed.pathname.replace(/\/+$/, "");
    if (!path || path === "/" || path.split("/").filter(Boolean).length === 0) return true;
    if (source?.sourceUrl) {
      const sourceUrl = new URL(String(source.sourceUrl));
      return parsed.hostname === sourceUrl.hostname && parsed.pathname.replace(/\/+$/, "") === sourceUrl.pathname.replace(/\/+$/, "");
    }
    return false;
  } catch {
    return false;
  }
}

function confidenceLabel(confidence) {
  return ({ high: "hoch", medium: "mittel", low: "niedrig" })[confidence] || "mittel";
}

function confidenceAdjective(confidence) {
  return ({ high: "hohe", medium: "mittlere", low: "niedrige" })[confidence] || "mittlere";
}

function priorityLabel(priority) {
  return ({ high: "Hoch", medium: "Mittel", low: "Niedrig" })[priority] || "Mittel";
}

function formatDueDate(dateString) {
  // Wie die Schwesterfunktionen (formatBriefingDate/-DeadlineDate): NIE ein rohes
  // "Invalid Date" ausliefern. Diese Ausgabe landet in kopierbaren Büro-Texten und
  // E-Mails ("Bitte bis ${formatDueDate(...)} ..."), wo ein fehlendes/ungültiges
  // Fälligkeitsdatum sonst als "Invalid Date" beim Pilotnutzer sichtbar würde.
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "zeitnah";
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit"
  }).format(date);
}

function formatLastLogin(isoDate) {
  if (!isoDate) return "Noch nie";
  const d = new Date(isoDate);
  const diffDays = Math.floor((Date.now() - d) / 86400000);
  if (diffDays === 0) return "Heute";
  if (diffDays === 1) return "Gestern";
  if (diffDays < 7) return `Vor ${diffDays} Tagen`;
  return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatBriefingDate(dateString) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "Heute";
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "long",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function formatBerlinNow() {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date());
}

// Status-Pille nach Design: „Aktuell · 07:12 Uhr“; mobil nur die Uhrzeit
// (Status und „Uhr“ bleiben für Screenreader lesbar, nur visuell verborgen).
function renderBerlinClockLabel(statusLabel) {
  return `<span class="ui-status-label">${escapeHtml(statusLabel)} · </span><span class="ui-status-time">${escapeHtml(formatBerlinNow())}</span><span class="ui-status-unit"> Uhr</span>${["helmut", "briefing", "radar"].includes(currentView) ? '<span> · Berlin</span>' : ""}`;
}

function formatBerlinTimeOnly(date = new Date()) {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function berlinHour(date = new Date()) {
  const hour = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date).find((part) => part.type === "hour")?.value;
  return Number(hour || 0);
}

function timeGreeting(firstName = "") {
  const hour = berlinHour();
  const name = String(firstName || "").trim();
  const suffix = name ? `, ${name}` : "";
  if (hour >= 5 && hour < 11) return `Guten Morgen${suffix}.`;
  if (hour >= 11 && hour < 17) return `Guten Tag${suffix}.`;
  return `Guten Abend${suffix}.`;
}

function updateBerlinClock() {
  document.querySelectorAll("[data-berlin-clock]").forEach((element) => {
    element.innerHTML = renderBerlinClockLabel(displayStatusLabel());
  });
  // Live-Flow (Block 5): Rollt der Berliner Kalendertag um, während die App
  // durchgehend sichtbar bleibt (kein visibilitychange), würde die relative
  // Frische ("Zuletzt aktualisiert: heute" / "Neueste Quelle heute") fälschlich
  // weiter "heute" behaupten. Genau EINMAL neu rendern, wenn der Tag wechselt —
  // die Zeitstempel bleiben unangetastet, nur ihr relatives Label wird neu berechnet.
  const berlinDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  if (lastRenderedBerlinDay === null) { lastRenderedBerlinDay = berlinDay; return; }
  if (berlinDay !== lastRenderedBerlinDay && !briefingRefreshing) {
    lastRenderedBerlinDay = berlinDay; // VOR render() setzen -> render() ruft updateBerlinClock erneut, kein Loop
    render();
  }
}

function startBerlinClock() {
  if (berlinClockTimer) return;
  berlinClockTimer = window.setInterval(updateBerlinClock, 30 * 1000);
}

async function copyText(text, fallbackMessage) {
  // 1) Moderne Clipboard-API. 2) execCommand-Fallback (ältere/unsichere Kontexte,
  // abgelehnte Permission). Nur bei WIRKLICHEM Erfolg "Kopiert" melden — sonst
  // eine ehrliche Fehlermeldung statt eines falschen Erfolgs.
  try {
    await navigator.clipboard.writeText(text);
    showToast("Kopiert");
    return true;
  } catch (_) { /* Fallback versuchen */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = String(text);
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand && document.execCommand("copy");
    document.body.removeChild(ta);
    if (ok) { showToast("Kopiert"); return true; }
  } catch (_) { /* endgültig fehlgeschlagen */ }
  showToast(fallbackMessage || "Kopieren nicht möglich – bitte manuell markieren.");
  return false;
}

function showToast(message) {
  if (!toast?.classList) return;
  toast.textContent = message;
  toast.classList.add("visible");
  window.setTimeout(() => toast.classList.remove("visible"), 1600);
}

async function logInteraction(interaction) {
  if (previewMode || !profile) return false;
  try {
    const response = await fetchWithTimeout(`/api/interactions?${apiScopeQuery()}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ politicianId: profile.id, ...interaction })
    });
    if (!response.ok) return false;
    const saved = await response.json();
    return Boolean(saved && saved.id);
  } catch (error) {
    console.warn("Interaction not saved", error);
    return false;
  }
}

async function logDecisionInteraction(type, decision, extra = {}) {
  if (!decision) return false;
  return logInteraction({
    type,
    signalId: decision.signalId || decision.id || "",
    recommendationId: decision.id || "",
    politicalItemId: decision.topic || decision.title || "",
    topic: decision.topic || decision.title || "",
    title: decision.title || "",
    sourceName: decision.primarySource?.sourceName || decision.sources?.[0]?.sourceName || "",
    metadata: {
      priority: decision.priorityLabel || decision.decision || "",
      score: decision.relevanceScore || decision.finalScore || decision.totalScore || decision.priority || "",
      actionType: decision.actionType || "",
      channel: selectedCommunicationChannel || "",
      ...extra
    },
    ...extra
  });
}

function sanitizePoliticianId(value) {
  // Leerer/ungueltiger Wert bleibt leer — es gibt KEIN eingebautes Ersatzmandat.
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Zuletzt vom Server bestaetigtes Mandat (nur Komfort fuer lokale Cache-/
// Einstellungs-Schluessel ueber Reloads hinweg; niemals eine Berechtigung).
const lastPoliticianIdStorageKey = "helmut:lastPoliticianId";
function lastKnownPoliticianId() {
  try {
    return sanitizePoliticianId(window.localStorage.getItem(lastPoliticianIdStorageKey) || "");
  } catch {
    return "";
  }
}
function rememberPoliticianId(id) {
  try {
    if (id) window.localStorage.setItem(lastPoliticianIdStorageKey, id);
  } catch {
    // localStorage kann in privaten/restriktiven Modi fehlen.
  }
}

function isPreviewModeParam(params) {
  const value = String(params.get("preview") || "").toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

function apiScopeQuery(extra = {}) {
  // Ohne bekanntes Mandat KEIN leerer politicianId-Parameter: der Server loest
  // den Kontext aus Session bzw. seiner Pilot-Konfiguration auf.
  const params = new URLSearchParams(activePoliticianId ? { politicianId: activePoliticianId, ...extra } : { ...extra });
  if (previewMode) params.set("preview", "1");
  return params.toString();
}

function displayStatusLabel() {
  if (currentView === "radar" && !previewMode) {
    const state = briefing?.currentRadarState;
    const disruption = radarDisruption(state);
    if (disruption) return disruption.kind === "stoerung" ? "Radar-Ladefehler" : disruption.title;
    if (state?.status === "stale" || state?.anzeige?.status === "stale" || state?.emptyState?.kind === "stale") return "Radarstand veraltet";
    return state?.quality?.sourcesLoaded === true ? "Gespeicherter Radarstand" : "Quellenprüfung offen";
  }
  // Ohne geladenes Briefing NIE "Aktuell" behaupten (das war ein latenter unehrlicher
  // Default). Der Kopf-Status kommt sonst aus briefing.status, das serverseitig aus der
  // echten Frische (currentHelmutState) abgeleitet wird — siehe decorateBriefingFreshness.
  return previewMode ? "Vorschau" : (briefing?.status || "Wird geladen");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttribute(value) {
  return escapeHtml(value);
}

// SICHERHEIT: nur echte http(s)-URLs durchlassen, bevor ein Wert in href/src landet —
// HTML-Escaping allein verhindert kein "javascript:"/"data:"-URI in einem Attribut.
function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ""));
}

// Service Worker bei jedem Laden registrieren (unabhaengig von Push). Ohne
// registrierten SW mit fetch-Handler bietet Chrome/Brave keinen Installieren-Dialog
// an. Die spaetere Push-Registrierung nutzt dieselbe Registrierung weiter.
// UPDATE-ERKENNUNG (Review-Fix): Installierte PWAs/offene Tabs blieben nach
// einem Deploy unbegrenzt auf der alten client.js — es gab keinerlei
// Update-Pruefung. Jetzt: registration.update() beim Sichtbarwerden der App
// (Standard-Muster; laedt die neue sw.js-Version, deren Precache-Rotation die
// frischen Assets zieht) + einmaliger stiller Reload bei SW-Wechsel, damit die
// neue Version ohne Nutzeraktion aktiv wird. Reload nur bei verstecktem oder
// frisch sichtbarem Dokument-Zustand und nur EINMAL (Schutz vor Reload-Schleife).
let swReloadedOnce = false;
function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const doRegister = () => {
    navigator.serviceWorker.register("/sw.js").then((registration) => {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
          registration.update().catch(() => { /* offline etc. — naechstes Mal */ });
        }
      });
    }).catch((error) => {
      console.warn("Service-Worker-Registrierung fehlgeschlagen", error);
    });
    // sw.js nutzt skipWaiting+clients.claim -> controllerchange feuert sofort.
    // NIE mitten in der Nutzung neu laden (koennte eine Eingabe zerstoeren):
    // sofortiger Reload nur bei verstecktem Tab; sonst beim naechsten
    // Verstecken. Ohne Verstecken greift die neue Version beim naechsten
    // regulaeren Laden — der Precache ist dann bereits frisch.
    let swUpdatePending = false;
    const reloadForNewSw = () => {
      if (swReloadedOnce) return;
      swReloadedOnce = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (document.visibilityState === "hidden") reloadForNewSw();
      else swUpdatePending = true;
    });
    document.addEventListener("visibilitychange", () => {
      if (swUpdatePending && document.visibilityState === "hidden") reloadForNewSw();
    });
  };
  if (document.readyState === "complete") doRegister();
  else window.addEventListener("load", doRegister, { once: true });
}
registerServiceWorker();

// --- Eigener In-App "Installieren"-Button ------------------------------------
// Chrome/Brave feuern beforeinstallprompt, wenn die PWA installierbar ist. Wir
// fangen es ab und bieten einen eigenen, zum Design passenden Button an. Das
// Banner haengt an <body> (ausserhalb von #app), damit Re-Renders es nicht loeschen.
let deferredInstallPrompt = null;

function isStandaloneDisplay() {
  return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)
    || window.navigator.standalone === true;
}
function isIosDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent || "");
}
function removeInstallBanner() {
  const el = document.getElementById("helmutInstallBanner");
  if (el) el.remove();
}
function installDismissed() {
  try { return sessionStorage.getItem("helmut:install-dismissed") === "1"; } catch { return false; }
}
function dismissInstall() {
  try { sessionStorage.setItem("helmut:install-dismissed", "1"); } catch { /* egal */ }
  removeInstallBanner();
}
function buildInstallBanner(inner) {
  if (document.getElementById("helmutInstallBanner")) return null;
  const bar = document.createElement("div");
  bar.id = "helmutInstallBanner";
  bar.className = "install-banner";
  bar.innerHTML = inner;
  document.body.appendChild(bar);
  const close = document.getElementById("helmutInstallClose");
  if (close) close.addEventListener("click", dismissInstall);
  return bar;
}
function showInstallBanner() {
  if (isStandaloneDisplay() || installDismissed() || previewMode) return;
  buildInstallBanner(`
    <div class="install-banner__mark">H</div>
    <div class="install-banner__text">
      <strong>Helmut installieren</strong>
      <span>Als App öffnen – ohne Browserleiste, mit eigenem Icon.</span>
    </div>
    <button type="button" class="install-banner__cta" id="helmutInstallCta">Installieren</button>
    <button type="button" class="install-banner__close" id="helmutInstallClose" aria-label="Schließen">×</button>
  `);
  const cta = document.getElementById("helmutInstallCta");
  if (cta) cta.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    removeInstallBanner();
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch { /* egal */ }
    deferredInstallPrompt = null;
  });
}
function maybeShowIosInstallHint() {
  // iOS feuert kein beforeinstallprompt -> dezenter Hinweis auf den Teilen-Weg.
  if (!isIosDevice() || isStandaloneDisplay() || installDismissed() || previewMode) return;
  buildInstallBanner(`
    <div class="install-banner__mark">H</div>
    <div class="install-banner__text">
      <strong>Helmut zum Home-Bildschirm</strong>
      <span>In Safari: Teilen&nbsp;⬆️ &rarr; „Zum Home-Bildschirm".</span>
    </div>
    <button type="button" class="install-banner__close" id="helmutInstallClose" aria-label="Schließen">×</button>
  `);
}
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  showInstallBanner();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  removeInstallBanner();
});
if (typeof window !== "undefined") {
  window.addEventListener("load", () => { setTimeout(maybeShowIosInstallHint, 2500); }, { once: true });
}

// --- App-Icon-Badge loeschen, sobald die App offen/sichtbar ist: direkt via
// navigator.clearAppBadge und zusaetzlich den Service-Worker-Zaehler zuruecksetzen.
function clearAppIconBadge() {
  try {
    if ("clearAppBadge" in navigator) navigator.clearAppBadge().catch(() => {});
  } catch { /* nicht unterstuetzt */ }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.ready
      .then((reg) => reg.active && reg.active.postMessage("clear-badge"))
      .catch(() => {});
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") clearAppIconBadge();
  });
}

// Live-Flow (Block 5): Bei RÜCKKEHR in die (installierte) App die Lage/Briefing
// still auffrischen. Ohne das blieb ein zurückkehrender Nutzer unbegrenzt auf dem
// boot-alten Stand hängen und die Frische-Zeile fror am Boot ein (behauptete nach
// Mitternacht fälschlich "heute"). /api/app/start ist der günstige Read-Pfad
// (P1-7 cacheOnly: DB-Reads, kein Live-LLM, keine Writes). Guards gegen Refresh-
// Stürme: nichts während previewMode / laufendem Refresh, und
// höchstens ein Auffrischen pro foregroundRefreshMinMs. Ein Fehlschlag bleibt still
// (der zuletzt geladene Stand bleibt sichtbar) — kein Boot-Fehlerdialog.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (previewMode || briefingRefreshing) return;
    if (Date.now() - lastBriefingLoadAt < foregroundRefreshMinMs) return;
    if (currentView === "radar" && privateAccess) {
      void ensureViewData("radar");
      return;
    }
    // void: hält die Zeile davon ab, mit "loadBriefing()" zu beginnen (die Test-Boot-
    // Erkennung strippt sonst hier statt am echten Boot-Aufruf) — und macht das
    // Fire-and-forget explizit; Fehler bleiben still (siehe .catch).
    void loadBriefing().catch((error) => console.warn("Foreground-Refresh fehlgeschlagen", error && error.message));
  });
}

function renderStartFailure(error) {
  invalidatePrivateAccess();
    console.error(error);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      // Kein Netz -> elegante Offline-Ansicht im Helmut-Design statt Fehlermeldung.
      app.innerHTML = `
        <section class="loading-card offline-card">
          <div class="loading-logo"><span>H</span></div>
          <h1>Ich hab gerade keine Verbindung</h1>
          <p>Ohne Netz ist Ihre aktuelle Lage nicht erreichbar. Sobald Sie wieder online sind, ist Helmut wieder für Sie da.</p>
          <button class="primary-button" type="button" onclick="window.location.reload()">Nochmal versuchen</button>
        </section>
      `;
      window.addEventListener("online", () => window.location.reload(), { once: true });
    } else {
      app.innerHTML = `
        <section class="loading-card">
          <div class="loading-logo"><span>H</span></div>
          <p>Helmut</p>
          <h1>${error?.code === "AUTH_UNAVAILABLE" ? "Helmut ist gerade nicht erreichbar." : "Briefing konnte nicht geladen werden."}</h1>
          ${error?.code === "AUTH_UNAVAILABLE" ? "<p>Die Verbindung zum Server oder zur Datenbank ist gestört. Bitte versuche es später erneut.</p>" : ""}
          <button class="primary-button" type="button" onclick="window.location.reload()">Neu laden</button>
        </section>
      `;
      showToast(error?.code === "AUTH_UNAVAILABLE" ? "Anmeldung derzeit nicht erreichbar" : "Briefing konnte nicht geladen werden");
    }
    hideStartupSplash();
}

if (typeof window !== "undefined") {
  window.matchMedia?.(CUSTOMER_COMPACT_QUERY)?.addEventListener?.("change", () => {
    if (["helmut", "briefing", "radar"].includes(currentView)) render();
  });
}

loadBriefing()
  .then((loaded) => { if (loaded) schedulePushAutoSync(); })
  .then(() => clearAppIconBadge())
  .catch(renderStartFailure);

