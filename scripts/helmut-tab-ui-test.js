"use strict";

// Helmut V3 — Rendertest des Helmut-Tabs.
// Fuehrt die ECHTE Render-Funktion renderHelmutStandView() aus client.js in einem
// vm-Kontext (mit Browser-Stubs) aus und prueft das erzeugte HTML. Die Eingabe ist
// die ECHTE Ausgabe des V3-Adapters buildCurrentHelmutState -> testet Adapter + UI.
//
// Warum vm statt echtem Browser: In dieser Sandbox stuerzt der Chromium-Renderer beim
// vollstaendigen App-DOM ab (Umgebungsproblem). renderHelmutStandView ist eine reine
// String-Funktion (keine DOM-Mutation) -> im vm exakt und stabil pruefbar.
//
// Geprueft:
//   - App-Code laedt, Helmut-Tab rendert einen nativ belegten Pruefanlass
//   - rendert mit leerem currentHelmutState (neutraler Leerzustand, kein Crash)
//   - Original, Mandatsbezug und unbekannter Vollzug bleiben sichtbar
//   - unbelegte Kommunikation/Handlung/Risiko-/Chancenwerte werden nicht erzwungen
//   - status/staleState/qualityStatus werden angezeigt
//   - Mobil-Reihenfolge (DOM-Reihenfolge = Flex-Column-Reihenfolge): Vorschlag zuerst
//   - KEINE Kostenwerte im Markup, KEINE Personen-Logik/Partei im Leerzustand, KEINE LLM-Calls

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const contract = require(path.join(root, "lib", "helmut", "briefingContract"));

// --- client.js im vm laden (Browser-Globals gestubbt, Auto-Boot entfernt) ----
function loadClient() {
  let code = fs.readFileSync(path.join(root, "client.js"), "utf8");
  // Auto-Boot-Aufruf(e) am Ende entfernen (kein Netz/keine Timer im Test).
  code = code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  // Test-Hook im SELBEN Scope anhaengen (Zugriff auf `briefing`-let + Render-Funktion).
  code += `\n;globalThis.__helmutTest = {
    render: () => renderHelmutStandView(),
    hero: (state) => renderUiBriefingHero(state),
    lageSheet: (v) => vsheetContentHtml(v),
    lageView: () => renderLageView(),
    mandateContext: () => renderUiMandateContext(),
    setProfile: (p, activeId) => { profile = p; if (activeId !== undefined) activePoliticianId = activeId; },
    setBriefing: (b) => { briefing = b; },
    sie: (s) => uiSieText(s),
    esc: (s) => escapeHtml(s),
    themePref: () => getThemePref()
  };`;

  const noop = () => {};
  const fakeNode = () => ({
    classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    style: {}, dataset: {}, addEventListener: noop, removeEventListener: noop,
    querySelector: () => null, querySelectorAll: () => [], appendChild: noop,
    setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
    focus: noop, blur: noop, click: noop, closest: () => null, contains: () => false,
    insertAdjacentHTML: noop, scrollIntoView: noop, getBoundingClientRect: () => ({ top: 0, left: 0 }),
    set innerHTML(_v) {}, get innerHTML() { return ""; }, textContent: "", value: "", offsetParent: null
  });
  const storage = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop };
  const doc = {
    querySelector: () => fakeNode(), querySelectorAll: () => [], getElementById: () => fakeNode(),
    createElement: () => fakeNode(), createDocumentFragment: () => fakeNode(),
    body: fakeNode(), documentElement: fakeNode(), addEventListener: noop, removeEventListener: noop,
    cookie: "", visibilityState: "visible", hidden: false
  };
  const sandbox = {
    console, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, RegExp, Set, Map, Promise,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, URL, URLSearchParams,
    setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop, queueMicrotask: (f) => Promise.resolve().then(f),
    document: doc,
    navigator: { userAgent: "node-test", serviceWorker: undefined, language: "de-DE", onLine: true, sendBeacon: noop },
    localStorage: storage, sessionStorage: storage,
    location: { search: "", href: "http://localhost/", pathname: "/", hash: "", origin: "http://localhost" },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }),
    fetch: () => Promise.reject(new Error("no-net-in-test")),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    performance: { now: () => 0 },
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    btoa: (s) => Buffer.from(s, "binary").toString("base64")
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.window.removeEventListener = noop;
  sandbox.window.scrollTo = noop;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "client.js" });
  if (!sandbox.__helmutTest) throw new Error("Test-Hook nicht gesetzt — client.js Boot fehlgeschlagen");
  return {
    ...sandbox.__helmutTest,
    themeWithoutHost: () => {
      let hostnameReads = 0;
      Object.defineProperty(sandbox.location, "hostname", { get() { hostnameReads++; return "preview.example.invalid"; } });
      return { value: sandbox.__helmutTest.themePref(), hostnameReads };
    }
  };
}

// --- Echte V3-Daten (fiktiv) -> echter Adapter -> UI -------------------------
const NOW = new Date("2026-07-07T08:30:00Z");
const profile = { id: "u-1", tenantId: "t-1", firstName: "Test", party: "SPD",
  committee: "Ausschuss für Arbeit und Soziales", focusTopics: ["Fördermittel"] };
// Deklarierte Original-Fiktionen fuer die nativen positiven Anlasspfade.
const arbeitsOriginal = "Bei der ersten Beratung des Arbeitszeitentwurfs wurden Nachbesserungen für die weitere parlamentarische Beratung angekündigt.";
const foerderOriginal = "Für die weitere parlamentarische Beratung der Fördermittel wurden Nachbesserungen angekündigt.";
const koPrimary = {
  id: "ko-vg-1", vorgang_id: "vg-1", status: "neu", understanding_status: "complete",
  display_title: "Gesetzentwurf zur Regelung von Arbeitszeit", was_ist_passiert: arbeitsOriginal, warum_wichtig: "Betrifft viele.",
  why_relevant: "Die Debatte gewinnt an Dynamik und beruehrt Wahlkreis und Ausschussarbeit.",
  recommendation: "Heute nicht oeffentlich zuspitzen. Intern abstimmen. Linie vorbereiten.",
  ausschuesse: ["Arbeit & Soziales"], policy_field: ["Gesetzgebung"], parteien: ["Koalition"], tags: ["Arbeitszeit"],
  risiken: ["Uneinheitliche Aussagen"], chancen: ["Profilierung"], zeitdruck: "hoch",
  confidence_score: 85, source_document_count: 18,
  risk_of_no_action: "Wenn bis heute Nachmittag keine gemeinsame Linie steht, steigt das Risiko uneinheitlicher Aussagen.",
  opportunity_summary: "Soziale Entlastung frueh glaubwuerdig besetzen.",
  risk_level: "high", opportunity_level: "high",
  recommended_communication_struct: { communicationLine: "Wir beobachten die Entwicklung genau.", recommendedChannel: "press", recommendedFormat: "pressRelease", suggestedOutputs: ["statement", "qa"] },
  action_items_struct: [
    { title: "Bis 14:00 Linie intern abstimmen", description: "", dueHint: "bis 14:00", priority: "high", actionType: "alignInternally" },
    { title: "Kurzes Q&A vorbereiten", description: "", dueHint: "", priority: "medium", actionType: "prepareQA" },
    { title: "Monitoring starten", description: "", dueHint: "", priority: "low", actionType: "monitor" }
  ],
  updated_at: "2026-07-07T07:45:00Z",
  // Quellenpflicht (2026-08-22): ohne oeffnende Quelle traegt kein Vorgang den Stand.
  best_source_url: "https://beispiel.de/politik/arbeitszeit-1", best_link_type: "direct"
};
const koRelated = {
  id: "ko-vg-2", vorgang_id: "vg-2", status: "neu", understanding_status: "complete",
  display_title: "Laender fordern mehr Foerdermittel", was_ist_passiert: foerderOriginal, warum_wichtig: "Mittel fuer Kommunen.",
  why_relevant: "Chance fuer deinen Wahlkreis.", ausschuesse: ["Kommunales"], tags: ["Foerderung"],
  zeitdruck: "mittel", confidence_score: 70, source_document_count: 4, updated_at: "2026-07-06T09:00:00Z",
  // Quellenpflicht (2026-08-22): ohne oeffnende Quelle traegt kein Vorgang den Stand.
  best_source_url: "https://beispiel.de/politik/foerdermittel-2", best_link_type: "direct"
};
const sources = {
  "vg-1": [{ id: "rd-a", title:koPrimary.display_title, summary:arbeitsOriginal, url: koPrimary.best_source_url, published_at: "2026-07-07T07:45:00Z" }, { id: "rd-b", url: "https://beispiel.de/politik/weiterer-beleg", published_at: "2026-07-06T10:00:00Z" }],
  "vg-2": [{ id: "rd-c", title:koRelated.display_title, summary:foerderOriginal, url: koRelated.best_source_url, published_at: "2026-07-07T07:00:00Z" }]
};
const decisions = [
  { knowledge_object_id: "ko-vg-1", vorgang_id: "vg-1", score: 88, decision: "Sofort reagieren", priority_type: "risk", risk: "Uneinheitliche Aussagen", chance: "Profilierung", matched_features: [] },
  { knowledge_object_id: "ko-vg-2", vorgang_id: "vg-2", score: 62, decision: "Sofort reagieren", priority_type: "chance", risk: "", chance: "Foerdermittel", matched_features: [] }
];
const kosById = { "ko-vg-1": koPrimary, "ko-vg-2": koRelated };

const fullState = contract.buildCurrentHelmutState({ profile, decisions, kosById, sourcesByVorgang: sources, now: NOW });
const emptyState = contract.buildCurrentHelmutState({ profile, decisions: [], kosById: {}, sourcesByVorgang: {}, now: NOW });
const staleSources = { "vg-1": [{ id:"rd-alt-frist", url:koPrimary.best_source_url,
  published_at:"2026-01-01T00:00:00Z", summary:"Die Einreichungsfrist für Stellungnahmen zum Arbeitszeitentwurf im Ausschuss für Arbeit und Soziales endet am 07.07.2026; Unterlagen können beim Ausschuss eingereicht werden." }] };
const staleState = contract.buildCurrentHelmutState({
  profile, kosById: { "ko-vg-1": { ...koPrimary, updated_at: "2026-01-01T00:00:00Z", deadline:"2026-07-07T00:00:00Z" } },
  decisions: [decisions[0]], sourcesByVorgang: staleSources, now: NOW
});

function briefingWith(state) {
  return { engine: "v3", generatedAt: NOW.toISOString(), currentHelmutState: state };
}

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

let api;
try { api = loadClient(); }
catch (e) { console.error("FAIL  client.js im vm laden:", e && e.message); process.exit(1); }
check("client.js laedt im vm (Boot ohne echten Browser)", Boolean(api && api.render));
const theme = api.themeWithoutHost();
check("Ohne Themenwahl gilt die Systemeinstellung unabhängig vom Host",
  theme.value === "system" && theme.hostnameReads === 0);

// === 1) Nativ belegter Pruefanlass; keine vorgetaeuschte Vollabnahme ===
api.setBriefing(briefingWith(fullState));
const html = api.render();

check("Voll: rendert den Stand (.hstand), nicht den Leerzustand",
  /class="hstand"/.test(html) && !/hstand--state/.test(html));
check("Neuer Kopf: persönliches Briefing",
  html.includes("Ihr Briefing. Was jetzt Ihre Aufmerksamkeit braucht.") && !html.includes("Dein aktueller Stabschefstand"));
check("Briefing: Mandatsbezug und Quellenanlass stehen beim belegten Pruefschritt",
  html.includes("Warum das wichtig ist"));
check("Unbelegte Risiko-/Chancenbadges werden nicht aus globalen KO-Feldern erzeugt",
  !/hstand-level--risk|hstand-level--chance/.test(html));
check("Sektionsmarke bleibt am tatsaechlich belegten Stand sichtbar",
  (html.match(/hstand-kico/g) || []).length >= 1);
check("Ohne belegte Kommunikation keine Format-Vorschlaege",
  !html.includes("hstand-comms-formats-label"));
{
  const commsBlock = (html.match(/hstand-comms"[\s\S]*?<\/section>/) || [""])[0];
  check("Ohne Kommunikationsbeleg wird keine Pressemeldung empfohlen", commsBlock === "");
}
{
  // Den Hero ohne die separat gerenderten ausfuehrlichen Quelldetails pruefen.
  const prop = api.hero(fullState);
  const chipN = (prop.match(/<span class="hstand-chip /g) || []).length;
  check("Vorbereitungsanlass zeigt hoechstens drei Chips und keine unbelegte hohe Dringlichkeit",
    chipN <= 3 && !prop.includes("Hohe Dringlichkeit") && !prop.includes(">Arbeitszeit<"), `chips=${chipN}`);
}
check("Ohne belegten Kommunikationsauftrag keine Output-Chips", !html.includes('hstand-chip--out'));
check("Feinschliff: Quellenstand ist auch mobil als Quelle beschriftet",
  html.includes("hstand-mk-short") && html.includes(">Quelle<") && html.includes(">Quellenstand<"));
check("Pruefanlass zeigt die aus dem Original abgeleitete begrenzte Empfehlung",
  html.includes("Möglicher nächster Schritt") && html.includes("ob die angekündigten Nachbesserungen inzwischen vorliegen"));
check("Voll: Tagesanlass sichtbar, Lage-Einordnung nicht kopiert",
  html.includes("Ankündigung vom 2026-07-07") && html.includes("nicht bestätigt") && !html.includes("Die Debatte gewinnt an Dynamik"));
check("Pruefanlass erfindet kein Risiko bei Nichtreaktion", !html.includes("Wenn Sie nichts tun") && !html.includes("Risiko bei Nichtreaktion"));
check("Pruefanlass erfindet keine hohe Chance", !/hstand-chance/.test(html));
check("Pruefanlass erzeugt keine unbelegte Presse-/Formatanweisung",
  !html.includes("Empfohlene Kommunikation") && !html.includes("Pressemitteilung"));
check("Pruefanlass erzeugt keine persoenliche 14-Uhr-Aufgabe", !html.includes("Bis 14:00 Linie intern abstimmen"));
const stepCount = (html.match(/class="hstand-step"/g) || []).length;
check("Ohne belegte Einzelpflicht keine Aufgabenliste", stepCount === 0, `n=${stepCount}`);
check("Belegter Vorgang zaehlt die eine Originalquelle statt behaupteter18",
  html.includes("Aktueller Vorgang") && html.includes("Arbeitszeit") && fullState.primaryItem.sourceCount === 1
    && fullState.qualityStatus === "partial" && !html.includes(">18<"));
const relCount = (html.match(/class="hstand-rel"/g) || []).length;
check("Voll: keine Vorgangskarten im Briefing (die Lage fuehrt die Liste)", relCount === 0, `n=${relCount}`);
check("Quellen-Fusszeile bestaetigt keine behaupteten18 Quellen", !html.includes("18 Quellen") && html.includes("1 Quelle"));
// Betreiberentscheidung 24.12.2026: Der Kopf zeigt nur den Stand, nie einen Grad der Vollständigkeit.
const STATUSWORT = />(?:Aktuell|Nicht aktuell|Teilweise|Unvollständig|Vorläufiger Stand|Kein aktueller Stand)</;
check("Voll: Kopf zeigt genau eine Stand-Zeile und kein Statuswort", (html.match(/data-ui-stand/g) || []).length === 1 && !STATUSWORT.test(html));

// Ein belegter Tagesanlass braucht keine gespeicherte Handlungsempfehlung.
// Beide echten Adapterpfade muessen den Anlass bis zur sichtbaren UI erhalten.
const ohneEmpfehlungInput = { profile, decisions: [decisions[0]],
  kosById: { "ko-vg-1": { ...koPrimary, recommendation: "", handlungsempfehlung: "" } },
  sourcesByVorgang: sources, now: NOW };
for (const [name, state] of [
  ["buildCurrentHelmutState", contract.buildCurrentHelmutState(ohneEmpfehlungInput)],
  ["toBriefingContractV3", contract.toBriefingContractV3(ohneEmpfehlungInput).currentHelmutState]
]) {
  check(`${name}: echter Tagesanlass und Primaervorgang trotz leerer Empfehlung`,
    Boolean(state.primaryItem && state.whyItMatters) && state.recommendation === state.tagesAnlass.recommendation);
  api.setBriefing(briefingWith(state));
  const ohneEmpfehlungHtml = api.render();
  const hero = api.hero(state);
  check(`${name}: gespeicherter Anlass wird als Warum heute relevant angezeigt`,
    ohneEmpfehlungHtml.includes("Warum das wichtig ist")
    && hero.includes(api.esc(api.sie(state.whyItMatters))));
  check(`${name}: aus Original gewonnene Pruefempfehlung ist keine automatische Bueroaufforderung`,
    !/data-briefing-office|Ihr nächster Schritt|Entwurf im Büro öffnen|Begründung:|KI-Empfehlung/.test(hero)
    && !hero.includes("Prüfen Sie die Einordnung und Quellen zu diesem Vorgang."));
  const ohneWarum = api.hero({ ...state, whyItMatters: "" });
  check(`${name}: leeres Warum erzeugt keinen Relevanzplatzhalter`,
    !/Warum heute relevant|Warum das wichtig ist|Begründung:|ui-recommendation-why/.test(ohneWarum));
}
api.setBriefing(briefingWith(fullState));

// Mobil-Reihenfolge = DOM-Reihenfolge (Flex-Column): Aktueller Vorgang zuerst
// (der aktuelle Vorgang/Thema muss ganz oben stehen), danach Vorschlag ->
// Warum -> Risiko/Chance -> ... -> Quellen.
const idx = (s) => html.indexOf(s);
check("Mobil-Reihenfolge: Hauptvorgang mit nächstem Schritt, Kontext und Quellen",
  idx("ui-briefing-hero") >= 0 && idx("ui-briefing-hero") < idx("Möglicher nächster Schritt") &&
  idx("Möglicher nächster Schritt") < idx("Warum das wichtig ist") &&
  idx("Warum das wichtig ist") < idx("Beleg für die Vorbereitung") &&
  idx("Beleg für die Vorbereitung") < html.lastIndexOf("1 Quelle"));

// KEINE Kostenwerte im Markup.
check("Voll: KEINE Kostenwerte/Token im Markup",
  !/cost|estimat|token|pipelineStep|€\s?\d|\$\d/i.test(html),
  (html.match(/cost|estimat|token/i) || []).slice(0, 1).join(""));

// === 2) Stale-Zustand ===
api.setBriefing(briefingWith(staleState));
const htmlStale = api.render();
check("Stale: Kopf zeigt nur den Stand und nie „heute“",
  htmlStale.includes("data-ui-stand") && !STATUSWORT.test(htmlStale) && !htmlStale.includes("Stand: heute"));
check("Stale: Inhalt bleibt sichtbar (Vorschlag rendert weiter)",
  htmlStale.includes("Möglicher nächster Schritt"));

// === 2a) Kopf-Chip: Slot-Name NUR bei frischem Stand, sonst 'Letzter Stand' ===
// Der Slot-NAME (z. B. „Mittagsbriefing") kommt aus der aktuellen Uhrzeit. Bei einem
// ALTEN Datenstand darf er nicht mit dem alten Datum vermischt werden — das wirkt falsch.
// Frisch -> Slot-Name; stale -> „Letzter Stand · <Datum>" (ehrlich, keine Vermischung).
const freshMidday = contract.buildCurrentHelmutState({ profile, decisions, kosById, sourcesByVorgang: sources, now: NOW, briefingType: "midday" });
api.setBriefing(briefingWith(freshMidday));
const htmlFreshMidday = api.render();
check("Kopf: Quellenstand statt eines aus der Abrufzeit abgeleiteten Slot-Namens",
  freshMidday.status === "fresh" && htmlFreshMidday.includes("Quellenstand:") && !htmlFreshMidday.includes("Mittagsbriefing"));

const staleMidday = contract.buildCurrentHelmutState({
  profile, kosById: { "ko-vg-1": { ...koPrimary, updated_at: "2026-01-01T00:00:00Z", deadline:"2026-07-07T00:00:00Z" } },
  decisions: [decisions[0]], sourcesByVorgang: staleSources, now: NOW, briefingType: "midday"
});
api.setBriefing(briefingWith(staleMidday));
const htmlStaleMidday = api.render();
check("Kopf: alter Quellenstand bleibt als Quellenstand erkennbar",
  staleMidday.status === "stale" && htmlStaleMidday.includes("Quellenstand:") && !htmlStaleMidday.includes("Mittagsbriefing"));
check("Kopf: stale Stand mischt KEINEN aktuellen Slot-Namen mit altem Datum",
  !/Mittagsbriefing|Morgenbriefing|Abendlage|Tagesbriefing/.test(htmlStaleMidday));

// === 2b) Erhaltener historischer Legacy-Fall, keine neue Productionaussage ===
// Der aktuelle Produktvertrag verlangt einen Original-/Mandatsauftrag.
// Globale Alt-KO-Empfehlungen allein erzeugen deshalb keine Tagesprioritaet.
const koOld = {
  id: "ko-old-1", vorgang_id: "vg-old-1", status: "neu", understanding_status: "complete",
  display_title: "Antrag zur Anpassung der Ausschussarbeit",
  was_ist_passiert: "Ein Antrag wurde eingebracht.",
  warum_wichtig: "Betrifft die Ausschussarbeit des Mandats.",
  handlungsempfehlung: "Intern kurz abstimmen und die Linie festhalten.",
  ausschuesse: ["Arbeit & Soziales"], zeitdruck: "mittel",
  source_document_count: 3, updated_at: NOW.toISOString(),
  // Quellenpflicht (2026-08-22): ohne oeffnende Quelle traegt kein Vorgang den Stand.
  best_source_url: "https://beispiel.de/politik/antrag-old-1", best_link_type: "direct"
};
const oldState = contract.buildCurrentHelmutState({
  profile, kosById: { "ko-old-1": koOld },
  decisions: [{ knowledge_object_id: "ko-old-1", vorgang_id: "vg-old-1", score: 72, decision: "Sofort reagieren", priority_type: "risk", risk: "", chance: "", matched_features: [] }],
  sourcesByVorgang: { "vg-old-1": [{ id:"rd-old", url:koOld.best_source_url, published_at:NOW.toISOString() }] }, now: NOW
});
check("Legacy-KO ohne Originalauszug belegt keinen persoenlichen Tagesauftrag",
  oldState.status === "empty" && oldState.primaryItem === null);
check("Alte globale Handlungsempfehlung wird nicht zum unbelegten Tagesauftrag", oldState.recommendation === "");
api.setBriefing(briefingWith(oldState));
const htmlOld = api.render();
check("Legacy-KO erhaelt ehrlichen Leerzustand", /hstand--state/.test(htmlOld));
check("Legacy-KO erfindet keinen Vorschlag", !htmlOld.includes("ui-hero-next") && !htmlOld.includes("Intern kurz abstimmen"));
check("Legacy-KO behauptet weder Ruhe noch Lücke", htmlOld.includes("Ihr Briefing steht bereit.")
  && !/Ruhelage|noch offen|nichts Neues/i.test(htmlOld));
check("Prod-Repro: leere Stabschef-Sektionen entfallen sauber (kein Risiko/Chance/Kommunikation erfunden)",
  !/hstand-risk|hstand-chance|hstand-comms|hstand-actions/.test(htmlOld));

// === 3) Leerer Zustand ===
api.setBriefing(briefingWith(emptyState));
const htmlEmpty = api.render();
check("Leer: neutraler Leerzustand (.hstand--state), kein Crash",
  /hstand--state/.test(htmlEmpty) && htmlEmpty.includes("Ihr Briefing steht bereit."));
check("Leer: kein Vorschlags-Fließtext (keine erfundenen Motor-Inhalte)",
  !htmlEmpty.includes("ui-hero-next"));
check("Leer: KEINE hartkodierte Partei / keine Personen-Logik",
  !/cem|ince|\bSPD\b|\bCDU\b|Gr[üu]ne|\bLinke\b|\bAfD\b|\bFDP\b/i.test(htmlEmpty));

// === 4) currentHelmutState fehlt ganz ===
api.setBriefing({ engine: "v3" });
const htmlNone = api.render();
check("Fehlt: neutraler technischer Leerzustand ohne Crash",
  /hstand--state/.test(htmlNone) && !STATUSWORT.test(htmlNone) && !htmlNone.includes("Stand: heute"));

// === 5) Error-Zustand ===
api.setBriefing(briefingWith({ ...fullState, status: "error", errorState: true }));
const htmlErr = api.render();
check("Error: ehrlicher Fehlerzustand",
  /hstand-state-card--error/.test(htmlErr) && htmlErr.includes("Ihr Briefing ist gerade nicht verfügbar.") && !htmlErr.includes("keine neuen Vorgänge"));

// === 6) XSS/Escaping — kein roher HTML-Durchgriff aus Motor-Text ===
api.setBriefing(briefingWith({ ...fullState, recommendation: "<img src=x onerror=alert(1)>", primaryItem: fullState.primaryItem }));
const htmlXss = api.render();
check("Sicherheit: Motor-Text wird escaped (kein rohes <img> im Markup)",
  !htmlXss.includes("<img src=x") && htmlXss.includes("&lt;img"));

// === 7) Review-Fixture (geschützter Abnahme-Modus) ===
const reviewFixture = require("../lib/helmut/reviewFixture");
check("Review: Default ohne explizites Flag ist aus", reviewFixture.reviewFixtureEnabled({}) === false);
check("Review: explizite lokale Abnahme bleibt möglich",
  reviewFixture.reviewFixtureEnabled({ HELMUT_REVIEW_FIXTURE: "1" }) === true);
for (const flag of ["1", "true", "on", "yes"]) {
  const freigabe = { HELMUT_REVIEW_FIXTURE: flag };
  check(`Review: NODE_ENV=production sperrt das Flag ${flag}`,
    reviewFixture.reviewFixtureEnabled({ ...freigabe, NODE_ENV: "production" }) === false);
  check(`Review: der Hetzner-Ausführungsort sperrt das Flag ${flag} unabhängig von NODE_ENV`,
    reviewFixture.reviewFixtureEnabled({ ...freigabe, HELMUT_EXEC_LOCATION: "hetzner-de" }) === false);
}
// Feste Mittags-Referenz (Europe/Berlin) statt Wall-Clock: buildReviewFixture setzt
// now-relative Zeitstempel (Primär-KO updated_at = now-45min). Der Tages-Frische-Guard
// (toBriefingContractV3) vergleicht deren Berlin-Kalendertag gegen `now` — bei einem
// Suite-Lauf kurz nach Berlin-Mitternacht kippt "now-45min" auf den Vortag und der
// Status würde fälschlich "stale". Mittags 12:00 Berlin hält Primär-KO und now am selben Tag.
const REVIEW_NOW = new Date("2026-07-15T10:00:00Z"); // 12:00 Europe/Berlin
const fx = reviewFixture.buildReviewFixture(REVIEW_NOW);
// Nur diese deklarierte Testkopie erhaelt einen wirklichen synthetischen
// Originalanlass; die produktive Review-Fixture und ihre Inertsperre bleiben.
fx.profile.focusTopics = ["Arbeitszeit"];
Object.assign(fx.sourcesByVorgang["vg-review-1"][0], { summary:arbeitsOriginal,
  title:"Synthetische Beratung des Arbeitszeitentwurfs", source_name:"Synthetische Quelle",
  url:"https://example.test/arbeitszeit-review",canonical_url:"https://example.test/arbeitszeit-review" });
const fxBriefing = contract.toBriefingContractV3({ profile: fx.profile, decisions: fx.decisions, kosById: fx.kosById, sourcesByVorgang: fx.sourcesByVorgang, now: REVIEW_NOW });
const fxState = fxBriefing.currentHelmutState;
check("Review: nativer belegter Pruefanlass bleibt partial", fxState.status === "fresh" && fxState.qualityStatus === "partial");
check("Review: Originalbeleg vorhanden; keine erfundenen Risiken und Handlungspflichten",
  Boolean(fxState.recommendation) && Boolean(fxState.whyItMatters) && Boolean(fxState.tagesAnlass?.beleg?.documentId)
  && !fxState.riskOfNoAction && !fxState.opportunitySummary && fxState.actionItems.length === 0
  && fxState.primaryItem && fxState.primaryItem.sourceCount === 1 && fxState.sourceIds.length >= 1
  && Boolean(fxState.sourcesSummary.lastUpdated));
api.setBriefing(fxBriefing);
const fxHtml = api.render();
check("Review: rendert den vollen Stand (kein Leerzustand)",
  /class="hstand"/.test(fxHtml) && !/hstand--state/.test(fxHtml) && fxHtml.includes("Ankündigung vom 2026-07-15") && fxHtml.includes("nicht bestätigt"));
check("Review: KEINE Kostenwerte im gerenderten Review-Stand",
  !/cost|estimat|token|pipelineStep|€\s?\d|\$\d/i.test(fxHtml));
check("Review: keine hartkodierte Partei / keine Personen-Logik im Fixture",
  !/\bcem\b|ince(?!Last)|\bSPD\b|\bCDU\b|\bAfD\b|\bFDP\b|Gr[üu]ne/i.test(JSON.stringify(fx).replace(/changedSinceLastVisit/g, "")));

const geteilterVorgang = {
  id: fxState.primaryItem.id, vorgangId: fxState.primaryItem.id,
  title: fxState.primaryItem.title, displayTitle: fxState.primaryItem.displayTitle,
  displaySummary: "Die belegten Fakten gehoeren in die Lage.",
  whyRelevant: fxState.whyItMatters, recommendation: fxState.recommendation,
  sources: [{ name: "Testquelle", url: fxState.primaryItem.sourceUrl }]
};
api.setBriefing({ ...fxBriefing, lageBriefing: { available: true, vorgaenge: [geteilterVorgang] } });
const getrennt = api.render();
const lageAnsicht = api.lageView(), lageSheet = api.lageSheet(geteilterVorgang);
check("Geteiltes Thema: Empfehlung bleibt im Briefing", getrennt.includes("ui-briefing-hero") && getrennt.includes("Möglicher nächster Schritt"));
check("Lage Liste und Detail wiederholen keine Empfehlung", lageAnsicht.includes("ui-vorgang-row")
  && !lageAnsicht.includes(fxState.recommendation.split(".")[0])
  && !lageSheet.includes('class="vsheet-reco"') && !lageSheet.includes(fxState.recommendation));
check("Briefing verweist auf genau den vorhandenen Lage Vorgang", getrennt.includes(`data-vorgang="${geteilterVorgang.id}"`));
check("Briefing behaelt die Einordnung neben der Empfehlung auch bei Lagebezug",
  getrennt.includes('class="ui-recommendation-why"') && getrennt.includes(api.esc(api.sie(fxState.whyItMatters)))
  && lageSheet.includes("Zusätzliche Einordnung"));
check("Lage Detail verlinkt die Empfehlung statt sie zu kopieren", lageSheet.includes('data-view="helmut"')
  && lageSheet.includes("Empfehlung im Briefing öffnen"));
api.setBriefing(fxBriefing);
check("Ohne zugehoerige Lage bleibt Einordnung im Briefing erhalten", api.render().includes('class="ui-recommendation-why"'));
check("Fremder Vorgang bekommt keinen irrefuehrenden Briefing Verweis", !api.lageSheet({ ...geteilterVorgang,
  id: "vg-fremd", vorgangId: "vg-fremd" }).includes('data-view="helmut"'));

// Exakter, nativ belegter Titelabriss: fehlendes displayTitle aktivierte frueher
// eine 72-Zeichen-Kuerzung (entfernt, 31.12.2026). Der Quellentitel ist ein eigener, anderer Text.
const pflegeTitel = "Bundesregierung betont Rolle niedrigschwelliger Hilfe bei Pflegeversorgung";
// Kein falsches Gruen: „Aktuell“ steht im Lagekopf nur ueber einer vollstaendigen Lage von heute.
const lageAktuell = lage => { api.setBriefing({ status: "Aktuell", lageBriefing: lage }); return /data-lage-stand>Stand: heute|ui-lage-status--fresh|>Aktuell</.test(api.lageView()); };
const lageVorgang = { id: "vg-status", vorgangId: "vg-status", title: "Synthetischer Vorgang", displaySummary: "Synthetische Angabe.",
  sources: [{ name: "Testquelle", title: "Synthetische Quelle", url: "https://example.org/status" }] };
check("Lagekopf behauptet ohne belegte Erstellungszeit nie einen heutigen Stand",
  !lageAktuell({ available: true, vorgaenge: [lageVorgang] })
  && !lageAktuell({ available: true, vorgaenge: [] })
  && !lageAktuell({ available: true, vorgaenge: [lageVorgang], vomVortag: { tag: "2026-12-21" } })
  && !lageAktuell({ available: true, vorgaenge: [lageVorgang], teilstand: { version: 1 } })
  && !lageAktuell({ available: true, vorgaenge: [lageVorgang], qualitaet: { datumZurueckgehalten: 1 } })
  && !lageAktuell({ available: true, vorgaenge: [lageVorgang], qualitaet: { absatzZurueckgehalten: 1 } }));

const pflegeQuelle = "Niedrigschwellige Hilfe für Personen mit Pflegebedarf";
const pflegeVorgang = { id: "vg-titel-mobil", vorgangId: "vg-titel-mobil", title: pflegeTitel,
  displayTitle: "", status: "neu", displaySummary: "Vorhandene Pflege-Zusammenfassung.",
  sources: [{ name: "Testquelle", title: pflegeQuelle, url: "https://example.org/pflegeversorgung" }] };
api.setBriefing({ lageBriefing: { available: true, vorgaenge: [pflegeVorgang] } });
const pflegeListe = api.lageView();
const pflegeZeile = (pflegeListe.match(/class="ui-row-title"[^>]*>([\s\S]*?)<\/span>/) || [])[1];
check("Exakter mobiler Titelbefund: Liste behaelt Pflegeversorgung statt Abbruch nach bei",
  pflegeZeile === pflegeTitel);
check("Lage zeigt vorhandenen Vorgangsstatus ohne Behauptung neuer Quellen",
  pflegeListe.includes("Vorgangsstatus: Neu") && !pflegeListe.includes("Neu seit dem letzten Besuch"));
const pflegeDetail = api.lageSheet(pflegeVorgang);
const quellenZeit = api.lageSheet({ ...pflegeVorgang, sources: [{ ...pflegeVorgang.sources[0], publishedAt: "2026-11-08T10:30:00Z" }] });
check("Quellenzeit ohne Praezisionsbeleg wird als Kalendertag statt als rohe ISO ausgegeben", quellenZeit.includes("8. November 2026")
  && !quellenZeit.includes("11:30") && !quellenZeit.includes("2026-11-08T10:30:00Z"));
const quellenTag = api.lageSheet({ ...pflegeVorgang, sources: [{ ...pflegeVorgang.sources[0], publishedAt: "2026-11-08" }] });
check("Datumsgenaue Quelle bekommt keine erfundene Uhrzeit", !quellenTag.includes("01:00") && !quellenTag.includes("00:00"));
const normalisierterTag = api.lageSheet({ ...pflegeVorgang, sources: [{ ...pflegeVorgang.sources[0], publishedAt: "2026-09-25T00:00:00Z" }] });
check("Auch ISO-normalisierter Publikationstag erfindet keine Berliner 02 Uhr", !normalisierterTag.includes("02:00") && normalisierterTag.includes("25. September 2026"));

check("Lage Detail erhaelt beide vorhandenen Titel ohne erfundene Vervollstaendigung",
  pflegeDetail.includes(pflegeTitel) && pflegeDetail.includes(pflegeQuelle));
check("Lage Detail behauptet kein „Neu“ ohne belegten Zeitpunkt; ein belegter Abschluss bleibt sichtbar",
  !/Vorgangsstatus|\bNeu\b/.test(pflegeDetail)
  && /class="vsheet-metaline">[^<]*Abgeschlossen</.test(api.lageSheet({ ...pflegeVorgang, status: "abgeschlossen" })));

{
  const url = "https://dserver.bundestag.de/btd/21/088/2108859.pdf";
  const stand = s => ({ version: 1, vorgangId: "342265", artikelUrl: url, originalUrl: "https://dip.bundestag.de/vorgang/-/342265",
    folgestand: "unbekannt", titel: "Testvorgang", stand: s, schritte: [], gelesenAm: null, positionenVollstaendig: false });
  const blatt = staende => api.lageSheet({ ...pflegeVorgang, sources: [{ name: "DIP Bundestag", title: "T", url, dipBeratungsstaende: staende }] }).split('<details class="vsheet-weitere">');
  const [offen, zu] = blatt([stand("unbekannt")]);
  check("Lage Detail: DIP-Einschränkung bleibt offen, die vollständigen Angaben liegen unter „Weitere Angaben“",
    offen.includes("Beratungsstand unbekannt. Spätere Änderungen sind nicht bestätigt.") && !offen.includes("data-dip-beratungsstand")
    && ["data-dip-beratungsstand", "Kein gespeicherter Abrufbeleg vorhanden", "Verfahrensverlauf ist nicht vollständig belegt", "DIP-Vorgang 342265"].every(t => zu.includes(t)));
  check("Lage Detail: bekannter und fehlender Beratungsstand werden offen benannt",
    blatt([stand("Überwiesen")])[0].includes("Beratungsstand: Überwiesen. Spätere Änderungen sind nicht bestätigt.")
    && blatt([{ ...stand("Überwiesen"), gelesenAm: "2027-01-02T05:00:00.000Z" }])[0].includes("Beratungsstand: Überwiesen (gelesen am 02.01.2027, 06:00 Uhr). Spätere")
    && blatt([])[0].includes("Spätere Änderungen") === false);

  // Briefing 01.01.2027: Vorbehalte und Profilblock standen mehrfach auf einer Seite.
  const hauptvorgang = { id: "vg-dip", vorgangId: "vg-dip", title: "Testvorgang", sourceName: "DIP Bundestag", sourceUrl: url, sourceCount: 1,
    dipBeratungsstaende: [stand("unbekannt")] };
  api.setBriefing({ currentHelmutState: { status: "fresh", primaryItem: hauptvorgang, items: [hauptvorgang] } });
  const seite = api.render(), wieOft = text => seite.split(text).length - 1;
  check("Briefing: allgemeine DIP-Vorbehalte stehen einmal am Seitenende, der eigene Stand einmal am Vorgang",
    wieOft("Spätere Änderungen sind nicht bestätigt.") === 1 && wieOft("data-dip-seitenhinweis") === 1
    && wieOft("Beratungsstand laut DIP: unbekannt. Verlauf unvollständig.") === 1 && wieOft("DIP-Vorgang 342265") === 1);
  check("Briefing: das Mandatsprofil steht genau einmal", wieOft("ui-mandate-context") === 1);
  api.setBriefing({ currentHelmutState: { status: "fresh", primaryItem: { ...hauptvorgang, dipBeratungsstaende: undefined }, items: [] } });
  check("Briefing ohne DIP-Angaben trägt keinen DIP-Hinweis", !api.render().includes("data-dip-seitenhinweis"));
}

const profilbezug = require("../lib/helmut/lage-profilbezug");
for (const [ebene, mandat, sachverhalt, grund] of [
  ["Bund", { parliamentType: "Bundestag", committees: ["Ausschuss für Arbeit und Soziales"] },
    "Der Bundestag berät das Rentengesetz.", "fällt in das Fachgebiet des Ausschusses für Arbeit und Soziales."],
  ["Berlin", { parliamentType: "Landtag", state: "Berlin", reportingTopics: ["Pflege"] },
    "Berlin stärkt die Pflegeversorgung.", "betrifft Ihre Fachaufgabe „Pflege“."],
  ["Brandenburg", { parliamentType: "Landtag", state: "Brandenburg", constituency: "Potsdam" },
    "Potsdam eröffnet eine Beratungsstelle.", "betrifft Ihren Wahlkreis „Potsdam“."]
]) {
  const persoenlich = profilbezug.bewerte({ headline: sachverhalt }, mandat).erklaerung;
  const v = { ...pflegeVorgang, id: `vg-synthetisch-${ebene}`, vorgangId: `vg-synthetisch-${ebene}`,
    title: sachverhalt, relevanz: persoenlich };
  api.setBriefing({ lageBriefing: { available: true, vorgaenge: [v] } });
  check(`Synthetik ${ebene}: Liste zeigt den konkreten persoenlichen Bezug`,
    Boolean(persoenlich) && api.lageView().includes('class="ui-row-relevance"')
    && api.lageView().includes(api.esc(api.sie(persoenlich.satz))) && persoenlich.satz.endsWith(grund));
}
const ohnePersoenlich = { ...pflegeVorgang, policyField: "Gesundheitsausschuss", relevanz: null };
api.setBriefing({ lageBriefing: { available: true, vorgaenge: [ohnePersoenlich] } });
check("Sachkategorie ersetzt keinen fehlenden persoenlichen Mandatsbezug",
  !api.lageView().includes('class="ui-row-relevance"'));

for (const [mandat, parlament] of [
  [{ parliamentType: "Bundestag", state: "Berlin" }, "Bundestag"],
  [{ parliamentType: "Landtag", state: "Berlin" }, "Abgeordnetenhaus Berlin"],
  [{ politicalLevel: "Land", bundesland: "Brandenburg" }, "Landtag Brandenburg"],
  [{ state: "Berlin" }, "Mandatsebene nicht hinterlegt"]
]) {
  api.setProfile(mandat);
  check(`Mandatskontext: ${parlament} aus vorhandenen Feldern`,
    api.mandateContext().includes(`Mandat: ${parlament}</summary>`));
}
api.setProfile({ parliamentType: "Bundestag", reportingTopics: ["Pflegeberichterstattung"],
  focusTopics: ["Gesundheitsversorgung"], committees: ["Gesundheitsausschuss"],
  deputyCommittees: ["Haushaltsausschuss"], constituency: "Synthetischer Wahlkreis" });
const mandatHtml = api.mandateContext();
for (const [label, wert] of [["Fachzuständigkeit", "Pflegeberichterstattung"],
  ["Schwerpunkte", "Gesundheitsversorgung"], ["Ausschussmitgliedschaft", "Gesundheitsausschuss"],
  ["Stellvertretung im Ausschuss", "Haushaltsausschuss"], ["Wahlkreis", "Synthetischer Wahlkreis"]]) {
  check(`Mandatskontext trennt ${label}`, mandatHtml.includes(`<dt>${label}</dt><dd>${wert}</dd>`));
}
api.setProfile({});
check("Mandatskontext kennzeichnet fehlende Fachzustaendigkeit ausdruecklich",
  api.mandateContext().includes('<dt>Fachzuständigkeit</dt><dd>Nicht hinterlegt</dd>'));
api.setProfile(profile, profile.id);

api.setBriefing({ lageBriefing: { available: true, fromCache: true, qualitaet: { version: 1 }, vorgaenge: [pflegeVorgang], paragraphs: [
  { text: "Zugeordneter gespeicherter Lageabsatz.", vorgangIds: [pflegeVorgang.id],
    relevanz: { satz: "Der Vorgang betrifft Ihr Fachgebiet Pflege." },
    sources: pflegeVorgang.sources.map((s,i) => ({ ...s, quelleId: "q-geprueft-" + i })) },
  { text: "FREMDER_ABSATZ", vorgangIds: ["vg-fremd"],
    relevanz: { satz: "Fremder Bezug." },
    sources: pflegeVorgang.sources.map((s,i) => ({ ...s, quelleId: "q-fremd-" + i })) }
] } });
check("Lagekopf zählt den belegten Mandatsbezug des zugeordneten Detailabsatzes",
  api.lageView().includes("1 mit Bezug zu Ihrem Profil.")
  && !api.lageView().includes("kein Mandatsbezug ausgewiesen"));
const quellenDetail = api.lageSheet({ ...pflegeVorgang, whyRelevant: "Zusaetzliche politische Bedeutung." });
check("Originalquellen stehen vor zusaetzlicher Einordnung", quellenDetail.indexOf("Originalquellen")
  < quellenDetail.indexOf("Zusätzliche Einordnung"));
check("Lageabsatz bleibt als Einordnung erkennbar und ist vorgangsgebunden",
  quellenDetail.includes("Zugeordneter gespeicherter Lageabsatz.") && quellenDetail.includes("kein Originalauszug")
  && !quellenDetail.includes("FREMDER_ABSATZ"));
check("Kartenquellen werden nicht als Aussageauszuege ausgegeben",
  quellenDetail.includes("Zu einzelnen Aussagen werden hier keine Originalauszüge gezeigt.") && quellenDetail.includes(pflegeQuelle));

// Ruhiger Tag (06.11.2026): ohne belegten Tagesanlass bleibt das Briefing ehrlich
// leer. Laufende Lage-Themen werden NICHT als Briefing-Liste gezeigt, sondern nur
// gezählt und über die Lage erreichbar gemacht.
const { quietIntegrationPayload,pendingQuietIntegrationPayload } = require("./fixtures/ui-integration-contracts");
function quietRender(change = () => {}, payload = quietIntegrationPayload) {
  const b = payload().briefing;
  change(b);
  api.setBriefing(b);
  return { b, html: api.render() };
}
for (const [label, payload] of [["Ruhelage", quietIntegrationPayload], ["Cache-Miss", pendingQuietIntegrationPayload]]) {
  const quiet = quietRender(() => {}, payload);
  check(`${label}: ehrlicher Leerzustand statt Lage-Liste`,
    quiet.html.includes("Ihr Briefing steht bereit.")
    && !quiet.html.includes("data-briefing-overview") && !quiet.html.includes("data-briefing-paragraph")
    && !quiet.html.includes("data-briefing-existing-item"));
  check(`${label}: keine Lage-Texte im Briefing`,
    (quiet.b.lageBriefing.paragraphs || []).every(p => !quiet.html.includes(api.esc(p.text)))
    && quiet.b.lageBriefing.vorgaenge.every(v => !v.displaySummary || !quiet.html.includes(api.esc(v.displaySummary))));
  check(`${label}: Anzahl laufender Lage-Themen und Weg zur Lage`,
    /In der Lage laufen \d+ Themen weiter\./.test(quiet.html) && /data-view="briefing"[^>]*>Zur Lage</.test(quiet.html));
  check(`${label}: aktueller Kopf bleibt kurz, Erklaerung steht in der Leerkarte`,
    (quiet.html.match(/data-ui-stand/g) || []).length === 1 && !STATUSWORT.test(quiet.html));
  // Der neutrale Satz behauptet keine vollständige Nachrichtenlage.
  check(`${label}: ein Satz, ohne „nichts Neues“ zu behaupten`,
    (quiet.html.match(/class="hstand-state-title">Ihr Briefing steht bereit\./g) || []).length === 1
    && !/nichts Neues|Tagespriorität|hstand-state-details/.test(quiet.html));
  check(`${label}: gespeicherte Laufzeit statt HTTP-Projektionszeit im Kopf`,
    quiet.html.includes("06:15") && !quiet.html.includes("15:37"));
  check(`${label}: keine erfundene Priorität oder Empfehlung`,
    !/ui-briefing-hero|ui-hero-next|Heute entscheidend|Was du jetzt tun solltest|data-ui-jump/.test(quiet.html));
}

for (const [name, change] of [
  ["Frischevertrag fehlt", b => { delete b.currentHelmutState.frischeVertrag; }],
  ["Frischevertrag nicht aktuell", b => { Object.assign(b.currentHelmutState.frischeVertrag,{aktuell:false,grundText:"Synthetischer heutiger Lauf fehlt."}); }],
  ["veralteter Zustand", b => { b.currentHelmutState.status="stale"; b.currentHelmutState.staleState=true; }],
  ["Datenstand nicht von heute", b => { b.currentHelmutState.datenstandVonHeute=false; }],
  ["Datenlücke", b => { b.currentHelmutState.emptyState={kind:"gap"}; }],
  ["Fehler", b => { b.currentHelmutState.status="error"; b.currentHelmutState.errorState=true; }],
]) {
  const result=quietRender(change);
  check(`Ruhelage Schutz: ${name} wird nicht als ruhiger aktueller Tag gezeigt`,
    !result.html.includes("hstand-state-card--quiet") && !result.html.includes("Keine neue Tagespriorität"));
  if (name === "Frischevertrag nicht aktuell") check("Ruhelage Schutz: fehlender Lauf wird dem Kunden nicht erklärt und nicht als aktuell gezeigt",
    !result.html.includes("Synthetischer heutiger Lauf fehlt.") && !STATUSWORT.test(result.html));
  if (name === "Fehler") check("Ruhelage Schutz: Fehler bleibt sichtbar",result.html.includes("hstand-state-card--error"));
}
const quietNoLage=quietRender(b=>{delete b.lageBriefing;}).html;
check("Ruhelage ohne Lage: ehrlicher Leerzustand ohne erfundene Themenzahl",
  !STATUSWORT.test(quietNoLage) && !/In der Lage laufen|Zur Lage<|ui-briefing-hero/.test(quietNoLage));

api.setBriefing({ currentHelmutState: { status: "empty", primaryItem: null,
  emptyState: { kind: "gap", headline: "Dein Briefing", detail: "Für dein Mandat fehlen Quellen." } },
  lageBriefing: { vorgaenge: [], emptyState: { kind: "gap", detail: "Für dein Mandat fehlen Quellen." } } });
check("Ein gelieferter Hinweis auf fehlende Quellen erreicht den Kunden nicht",
  !/fehlen Quellen/.test(api.render()) && !/fehlen Quellen/.test(api.lageView()));

// STAND STATT LEER (Betreiberentscheidung 01.12.2026): Im Lueckenzustand nennt
// das Briefing den vorhandenen Stand und verweist auf die Lage.
const standLage = { available: true, vorgaenge: [
  { id: "lp-1", vorgangId: "lp-1", displayTitle: "Lage Eins", displaySummary: "Sachstand.",
    summary: { wasIstPassiert: "Sachstand." },
    sources: [{ name: "Bundestag", type: "Bundestag", url: "https://www.bundestag.de/dokumente/lp-1" }] },
  { id: "lp-2", vorgangId: "lp-2", displayTitle: "Lage Zwei", displaySummary: "Sachstand.",
    summary: { wasIstPassiert: "Sachstand." },
    sources: [{ name: "Bundestag", type: "Bundestag", url: "https://www.bundestag.de/dokumente/lp-2" }] }
] };
api.setBriefing({ currentHelmutState: { status: "empty", primaryItem: null,
  emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass — Stand in der Lage",
    detail: "Belegte Vorgänge liegen vor; ein neuer Tagesanlass ist daraus nicht belegt." },
  versorgung: { version: 1, zustand: "offen" } }, lageBriefing: standLage });
const standHtml = api.render();
check("Lueckenzustand nennt den vorhandenen Stand und verweist auf die Lage",
  standHtml.includes("In der Lage laufen 2 Themen weiter.")
  && /data-view="briefing"[^>]*>Zur Lage</.test(standHtml)
  && !standHtml.includes("hstand-state-card--quiet") && !standHtml.includes("Keine neue Tagespriorität"));
// Nur belegte Vorgaenge zaehlen: ohne oeffnende Quelle und reine Titelkarten nicht.
api.setBriefing({ currentHelmutState: { status: "empty", primaryItem: null,
  emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass — Stand in der Lage",
    detail: "Belegte Vorgänge liegen vor." }, versorgung: { version: 1, zustand: "offen" } },
  lageBriefing: { available: true, vorgaenge: [
    standLage.vorgaenge[0],
    { id: "lp-3", vorgangId: "lp-3", displayTitle: "Ohne Quelle", displaySummary: "Sachstand.",
      summary: { wasIstPassiert: "Sachstand." }, sources: [] },
    { id: "lp-4", vorgangId: "lp-4", displayTitle: "Nur Titel",
      displaySummary: "Artikelauszug fehlt; nur Quellentitel verfügbar.",
      summary: { wasIstPassiert: "Artikelauszug fehlt; nur Quellentitel verfügbar." },
      sources: [{ name: "Bundestag", type: "Bundestag", url: "https://www.bundestag.de/dokumente/lp-4" }] }
  ] } });
const belegtHtml = api.render();
check("Stand-Zeile zaehlt nur Vorgaenge mit Quelle und echtem Inhalt",
  belegtHtml.includes("In der Lage läuft 1 Thema weiter.")
  && !belegtHtml.includes("Ohne Quelle") && !belegtHtml.includes("Nur Titel,"));
check("Stand-Zeile escapt Titel", (() => {
  api.setBriefing({ currentHelmutState: { status: "empty", primaryItem: null,
    emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass", detail: "Belegte Vorgänge liegen vor." },
    versorgung: { version: 1, zustand: "offen" } },
    lageBriefing: { available: true, vorgaenge: [{ id: "lp-9", vorgangId: "lp-9",
      displayTitle: "<img src=x onerror=alert(1)>", displaySummary: "Sachstand.",
      summary: { wasIstPassiert: "Sachstand." },
      sources: [{ name: "Bundestag", type: "Bundestag", url: "https://www.bundestag.de/dokumente/lp-9" }] }] } });
  const h = api.render() + api.lageView();
  return h.includes("&lt;img") && !h.includes("<img src=x onerror");
})());
// Genaue Leerbeschriftung (Betreiberentscheidung 01.12.2026).
api.setBriefing({ currentHelmutState: { status: "empty", primaryItem: null,
  emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass — Stand in der Lage", detail: "Belegte Vorgänge liegen vor." },
  versorgung: { version: 1, zustand: "offen" } }, lageBriefing: standLage });
const gapLabelHtml = api.render();
api.setBriefing({ available: false, reason: "keine-vorgaenge", paketStatus: { zustand: "teilweise" },
  currentHelmutState: { status: "empty", primaryItem: null, emptyState: { kind: "gap" } } });
const teilpaketLeer = api.render();
check("Lesbares Teilpaket ohne Vorgaenge behaelt neutralen Leerstand",
  teilpaketLeer.includes('data-empty-kind="gap"') && !teilpaketLeer.includes("Ihr Briefing ist gerade nicht verfügbar."));
api.setBriefing({ available: false, reason: "tagespaket-nicht-bestaetigt", paketStatus: { zustand: "fehlt" },
  currentHelmutState: { status: "empty", primaryItem: null, emptyState: { kind: "gap" } } });
const nichtLesbar = api.render();
check("PostgREST 503: unbestaetigtes Tagespaket uebersteuert fachlichen Leerzustand",
  nichtLesbar.includes("Ihr Briefing ist gerade nicht verfügbar.") && !nichtLesbar.includes("Ihr Briefing steht bereit."));
api.setBriefing({ available: false, reason: "tagespaket-fehlt", paketStatus: { zustand: "fehlt" },
  currentHelmutState: { status: "empty", primaryItem: null, emptyState: { kind: "gap" } } });
check("Fehlendes Tagespaket behaelt den eigenen Hinweis", api.render().includes("Ihr Briefing für heute wird noch erstellt."));
check("Leerbeschriftung: eine Luecke bleibt maschinenlesbar, der Kunde liest nichts davon",
  gapLabelHtml.includes('data-empty-kind="gap"') && !/unvollständig|Tagesanlass|Belegte Vorgänge liegen vor/.test(gapLabelHtml) && !STATUSWORT.test(gapLabelHtml));
api.setBriefing({ currentHelmutState: { status: "empty", primaryItem: null },
  lageBriefing: { available: true, vorgaenge: [] } });
check("Leerbeschriftung: ohne belegten Stand steht keiner da",
  !api.render().includes("data-ui-stand"));
api.setBriefing({ currentHelmutState: { status: "empty", primaryItem: null,
  emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass — Stand in der Lage",
    detail: "Belegte Vorgänge liegen vor; ein neuer Tagesanlass ist daraus nicht belegt." },
  versorgung: { version: 1, zustand: "offen" } }, lageBriefing: { available: true, vorgaenge: [] } });
check("Ohne belegte Lage erfindet der Lueckenzustand keine Themenzahl",
  !api.render().includes("In der Lage stehen"));

// Die Radarspalte muss dieselbe geprüfte Anzeige zusammenfassen wie der Radartab.
// Rohzuordnungen können historische oder mangels Beleg zurückgehaltene Treffer sein.
const rawRadarSummary = { line1: "ROH_ERWAEHNUNG", line2: "ROH_SIGNAL" };
const projectedRadarSummary = { line1: "In dieser Radaransicht werden derzeit keine zugeordneten Signale angezeigt.", line2: "" };
const radarColumnBriefing = {
  ...briefingWith({ ...fullState, status: "stale", staleState: true,
    frischeVertrag: { aktuell: false, grundText: "Die zugrunde liegenden Daten sind nicht ausreichend aktuell." } }),
  currentRadarState: { status: "stale", summary: rawRadarSummary,
    anzeige: { status: "empty", summary: projectedRadarSummary } }
};
api.setBriefing(radarColumnBriefing);
const projectedColumn = api.render();
check("Briefing-Radarspalte zeigt den geprüften Leerstand statt historischer Rohsignale",
  projectedColumn.includes(projectedRadarSummary.line1.replace("Signale", "Hinweise"))
  && !projectedColumn.includes("ROH_ERWAEHNUNG") && !projectedColumn.includes("ROH_SIGNAL"));
check("Veralteter Stand behält belegten Auftrag und wird nicht als heutiger gezeigt",
  projectedColumn.includes(fullState.primaryItem.displayTitle)
  && projectedColumn.includes(fullState.recommendation)
  && !projectedColumn.includes("Stand: heute") && !projectedColumn.includes("nicht ausreichend aktuell") && !STATUSWORT.test(projectedColumn));
api.setBriefing({ ...radarColumnBriefing, currentRadarState: {
  ...radarColumnBriefing.currentRadarState,
  anzeige: { status: "stale", summary: { line1: "ANZEIGE_QUELLENSTAND", line2: "ANZEIGE_BEOBACHTUNG" } }
} });
const visibleColumn = api.render();
check("Briefing-Radarspalte übernimmt beide Zeilen der sichtbaren Signale",
  visibleColumn.includes("ANZEIGE_QUELLENSTAND") && visibleColumn.includes("ANZEIGE_BEOBACHTUNG")
  && !visibleColumn.includes("ROH_ERWAEHNUNG") && !visibleColumn.includes("ROH_SIGNAL"));
api.setBriefing({ ...radarColumnBriefing, currentRadarState: {
  ...radarColumnBriefing.currentRadarState, anzeige: { status: "empty" }
} });
check("Vorhandene Projektion ohne Zusammenfassung fällt nicht auf Rohsignale zurück",
  !api.render().includes("ROH_ERWAEHNUNG"));
api.setBriefing({ ...radarColumnBriefing, currentRadarState: { summary: rawRadarSummary } });
check("Altvertrag ohne Radarprojektion bleibt lesbar", api.render().includes("ROH_ERWAEHNUNG"));
api.setBriefing({ ...radarColumnBriefing, currentRadarState: {
  ...radarColumnBriefing.currentRadarState, available: false
} });
check("Technische Nichtverfügbarkeit unterdrückt auch eine vorhandene Radarprojektion",
  !api.render().includes(projectedRadarSummary.line1));

// Product contract v1.1: one primary plus two, shared across freshness groups.
const bounded = { ...fullState, primaryItem: { ...fullState.primaryItem, id: "limit-primary" },
  items: ["neu", "weiterhin_relevant", "hintergrund", "undatiert"].flatMap((frischeKlasse, g) =>
    Array.from({ length: 3 }, (_, i) => ({ id: `limit-${g}-${i}`, title: `Prioritaet ${g}-${i}`, frischeKlasse }))) };
api.setBriefing({ currentHelmutState: bounded });
const limitedHtml = api.render();
// Produktvertrag ab 30.11.2026 (Betreiberentscheidung): Das Briefing briefet als
// Text, die Lage fuehrt ALLE Vorgaenge. Damit erscheint kein Vorgang doppelt.
check("Produktvertrag: Briefing rendert keine Folgeprioritaeten als Karten",
  (limitedHtml.match(/class="hstand-rel(?: |")/g) || []).length === 0);
check("Produktvertrag: auch bei vielen Vorgaengen keine Kartenliste im Briefing",
  !limitedHtml.includes("Danach wichtig"));
api.setBriefing({ currentHelmutState: { ...bounded, items: [bounded.primaryItem, bounded.items[0]] } });
check("Produktvertrag: Primaervorgang wird im Briefing nicht als Karte wiederholt",
  (api.render().match(/class="hstand-rel(?: |")/g) || []).length === 0);
// Verweis auf die Lage, sobald eine Lage mit sichtbaren Vorgaengen vorliegt.
api.setBriefing({ currentHelmutState: { ...bounded, items: [] },
  lageBriefing: { available: true, vorgaenge: [
    { id: "lp-1", vorgangId: "lp-1", displayTitle: "Lage Eins", displaySummary: "Sachstand.",
      summary: { wasIstPassiert: "Sachstand." },
      sources: [{ name: "Bundestag", type: "Bundestag", url: "https://www.bundestag.de/dokumente/lp-1" }] },
    { id: "lp-2", vorgangId: "lp-2", displayTitle: "Lage Zwei", displaySummary: "Sachstand.",
      summary: { wasIstPassiert: "Sachstand." },
      sources: [{ name: "Bundestag", type: "Bundestag", url: "https://www.bundestag.de/dokumente/lp-2" }] }
  ] } });
const lageHinweisHtml = api.render();
check("Produktvertrag: Briefing verweist auf die Lage statt sie zu wiederholen",
  /<button[^>]*data-view="lage"[^>]*data-briefing-lage-hinweis[^>]*>Alle 2 Vorgänge in der Lage/.test(lageHinweisHtml)
    && !lageHinweisHtml.includes("Lage Eins"));
check("Sie Form auch bei invertierter persoenlicher Ansprache", api.sie("Was kannst du tun? Bist du vorbereitet?") === "Was können Sie tun? Sind Sie vorbereitet?");
// Quellenzahlen („60 von 70 geliefert“) stehen seit 24.12.2026 nur noch in der Verwaltung.
api.setBriefing({ currentHelmutState: { ...fullState, versorgung: { version: 1, zustand: "offen",
  abrufabdeckung: { geplant: 70, bestaetigt: 45, geliefert: 60 }, informationsluecken: ["Synthetischer Bereich"] } } });
check("Briefing nennt weder Quellenzahlen noch Namen fehlender Bereiche",
  !/fälligen|von 70|Synthetischer Bereich/.test(api.render()));
// Amtlicher Termin: am wichtigsten Vorgang und an jeder weiteren Karte, nur künftig, aktuell belegt und mit amtlichem Link.
{
  const in2Tagen = new Date(Date.now() + 2 * 864e5).toISOString(), ebenGelesen = new Date(Date.now() - 36e5).toISOString();
  const termin = { beginn: in2Tagen, gelesenAm: ebenGelesen, url: "https://www.bundestag.de/resource/blob/9048/TO-48.pdf",
    text: "Mittwoch, 13.01., 9:30 Uhr: Ausschuss für Arbeit und Soziales berät Drucksache 21/1234 (TOP 3)", beleg: "laut amtlicher Tagesordnung, gelesen am 12.01." };
  const html = mehr => api.hero({ ...fullState, primaryItem: { ...fullState.primaryItem, naechsterTermin: { ...termin, ...mehr } } });
  check("Hauptvorgang: Termin steht sichtbar vor dem Aufklapper, mit Link zur Tagesordnung",
    html().indexOf(termin.text) > 0 && html().indexOf(termin.text) < html().indexOf("<details") && html().includes(`href="${termin.url}"`));
  check("Der Termin nennt Grundlage und Lesetag", html().includes(`${termin.text}, laut amtlicher Tagesordnung, gelesen am 12.01. <a`));
  for (const [name, mehr] of [["ohne Angabe der Grundlage", { beleg: null }], ["Lesezeit in der Zukunft", { gelesenAm: in2Tagen }], ["begonnene Sitzung", { beginn: new Date(Date.now() - 1000).toISOString() }], ["Stand älter als ein Tag", { gelesenAm: new Date(Date.now() - 25 * 36e5).toISOString() }],
    ["fremde Adresse", { url: "https://www.bundestag.de.example.test/resource/blob/9048/TO-48.pdf" }], ["ohne Lesezeit", { gelesenAm: null }], ["fremde Adresse zum neuen Beginn", { beginnUrl: "https://example.test/a.pdf" }]])
    check(`Kein Termin auf der Karte: ${name}`, !html(mehr).includes("data-naechster-termin"));
  const mitteilung = "https://www.bundestag.de/resource/blob/9049/TO-48-1.pdf";
  check("Ein geänderter Beginn verlinkt Tagesordnung und Mitteilung", [termin.url, mitteilung].every(u => html({ beginnUrl: mitteilung }).includes(`href="${u}"`)) && !html().includes("neuen Beginn"));
  const quelle = { name: "DIP Bundestag", url: "https://dserver.bundestag.de/btd/21/012/2101234.pdf", publishedAt: ebenGelesen };
  api.setBriefing({ currentHelmutState: { ...fullState, items: [] }, items: [{ id: "item-vg-t", vorgangId: "vg-t", decision: "Beobachten", finalScore: 50, title: "Beispielrente stärken",
    summary: "Die Fraktion fordert eine Stärkung der Beispielrente.", url: quelle.url, linkType: "direct", sources: [quelle], primarySource: quelle, naechsterTermin: termin }] });
  check("Weitere Karte nennt den Termin genau einmal", api.render().split(termin.text).length === 2);
}
console.log(`\n${passed}/${passed + failed} Helmut-Tab-UI-Assertions erfolgreich.`);
if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exit(1); }

