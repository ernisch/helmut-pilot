"use strict";

// Render-Test des Radar-Tabs: fuehrt die ECHTE renderRadarView() aus client.js in einem
// vm-Kontext (Browser-Stubs) aus und prueft das erzeugte HTML. KEIN Netz, KEINE KI.
// Geprueft: Über-dich zeigt nur die uebergebenen Erwaehnungen, Artikeluebersicht ist auf
// 5 begrenzt mit echtem "Alle anzeigen", Dynamik-Leerzustand ist ehrlich, Umfeld-Label
// dimensionsgenau, keine Kosten/LLM/Demo im Markup.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { buildCurrentRadarState } = require("../lib/helmut/radarState");
const root = path.join(__dirname, "..");

function loadClient(now) {
  let code = fs.readFileSync(path.join(root, "client.js"), "utf8");
  code = code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__radarTest = {
    render: () => renderRadarView(),
    lageLink: (item) => radarLageVerweis(item),
    briefingLageLink: (item) => briefingLageVerweis(item),
    additionalContext: (item) => radarAdditionalContext(item),
    topbar: () => { currentView = "radar"; return renderTopbar(); },
    setBriefing: (b) => { briefing = b; },
    setSignalsExpanded: (v) => { radarSignalsExpanded = v; },
    setFilter: (v) => { radarFilter = v; },
    setSegment: (v) => { radarSegment = v; },
    sourceDate: (v) => radarTime(v),
    kopfDatum: (v) => radarKopfDatum(v),
    esc: (s) => escapeHtml(s)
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
    console, Intl, Date: now ? class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return Date.parse(now); }
    } : Date, Math, JSON, Number, String, Boolean, Array, Object, RegExp, Set, Map, Promise,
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
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  sandbox.window.addEventListener = noop; sandbox.window.removeEventListener = noop; sandbox.window.scrollTo = noop;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "client.js" });
  if (!sandbox.__radarTest) throw new Error("Radar-Test-Hook nicht gesetzt");
  return sandbox.__radarTest;
}

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

const api = loadClient();
check("client.js lädt im vm (Radar-Boot ohne Browser)", Boolean(api && api.render));

// Vollständiger currentRadarState (wie der Server-Adapter ihn baut).
function art(i) {
  return { id: `radar-article-vA${i}`, vorgangId: `vA${i}`, title: `Testartikel-${i}`,
    sourceName: "Quelle", sourceCategory: "Medien", sourceUrl: `https://q.de/a${i}`, linkType: "direct",
    publishedAt: "2026-07-11T06:00:00Z", thumbnailUrl: null, shortSummary: "Kurz.", relationTypes: ["party", "media"] };
}
const state = {
  generatedAt: "2026-07-11T09:32:00Z", lastUpdated: "2026-07-11T06:00:00Z", status: "fresh", profileId: "u1",
  summary: { line1: "Heute wurdest du einmal erwähnt.", line2: "In deinem politischen Umfeld gibt es 1 neues Signal.", text: "…" },
  mentions: [{ id: "radar-mention-vM1", vorgangId: "vM1", title: "Mustermann fordert Reform", sourceName: "Tagesspiegel",
    sourceCategory: "Medien", sourceUrl: "https://t.de/m1", linkType: "direct", publishedAt: "2026-07-11T06:00:00Z",
    thumbnailUrl: null, summary: "…", mentionType: "criticism", mentionLabel: "Kritik", mentionTone: "critical", evidence: "…", confidence: "high" }],
  environment: {
    party: [{ id: "radar-env-party-vP1", vorgangId: "vP1", title: "Fraktion beschließt Linie", sourceName: "Quelle",
      sourceCategory: "Partei", sourceUrl: "https://q.de/p1", linkType: null, publishedAt: "2026-07-11T05:00:00Z",
      thumbnailUrl: null, summary: "…", relationType: "party", relationLabel: "Betrifft deine Partei", relevanceEvidence: "CDU" }],
    constituency: [], committees: []
  },
  dynamics: [],
  articles: Array.from({ length: 8 }, (_, i) => art(i + 1)),
  quality: { status: "fresh", reason: null, lastUpdated: "2026-07-11T06:00:00Z", mentionsFound: 1, environmentMatched: 1, dynamicsDetected: 0, articleCount: 8, sourcesLoaded: true, hasThumbnails: false, thumbnailsAvailable: false }
};
const dipUrl = n => `https://dserver.bundestag.de/btd/21/088/210885${n}.pdf`;
api.setBriefing({ engine: "v3", currentRadarState: { ...state, environment: {}, articles: [], mentions: [1, 2].map(n => ({
  ...state.mentions[0], id: "m" + n, sourceUrl: dipUrl(n), dipBeratungsstaende: [{ version: 1, vorgangId: "34226" + n, artikelUrl: dipUrl(n),
    originalUrl: `https://dip.bundestag.de/vorgang/-/34226${n}`, folgestand: "unbekannt", titel: "Testvorgang", stand: "Überwiesen",
    schritte: [], gelesenAm: n === 1 ? null : "2026-07-11T05:00:00.000Z", positionenVollstaendig: true }] })) } });
const dipRadar = api.render(), dipAnzahl = text => dipRadar.split(text).length - 1;
check("Zwei DIP-Karten: jede mit eigenem Stand, der allgemeine Vorbehalt einmal je Seite",
  dipAnzahl("Beratungsstand laut DIP: Überwiesen.") === 2 && dipAnzahl("Spätere Änderungen sind nicht bestätigt.") === 1
  && dipAnzahl("Deutscher Bundestag/Bundesrat – DIP") === 2);
const dipKarten = dipRadar.split("data-dip-beratungsstand").slice(1);
check("Der fehlende Abrufbeleg steht in Kurzform nur an der betroffenen DIP-Karte",
  dipAnzahl("Kein gespeicherter Abrufbeleg") === 1 && dipAnzahl("Ohne genannte Abrufzeit") === 0
  && dipKarten[0].includes("Kein gespeicherter Abrufbeleg.") && dipKarten[1].includes("Zuletzt abgerufen: 11.07.2026, 07:00 Uhr."));
api.setBriefing({ engine: "v3", currentRadarState: state });

// 1) Radar rendert (nicht Leerzustand).
const html = api.render();
check("Radar rendert den Stand (.radar2, nicht leer)", html.includes("radar2") && html.includes("Radar"));
check("Bestehende Radar-Zusammenfassung verwendet Sie-Form", html.includes("wurden Sie") && !html.includes("wurdest du"));
// Betreiberentscheidung 24.12.2026: Kunden sehen nur den Stand; Lücken und Fehler stehen in der Verwaltung.
const OHNE_LUECKENHINWEIS = /teilweise|unvollständig|Teilversorgung|Quellenprüfung|Quellenabdeckung|nicht belegt|nicht bestätigt|nicht ladbar|Datenlücke|Datengrundlage|Scoring|Störung|veraltet/i;
for (const [label, patch] of [
  ["Fehler", { status: "error", available: false }],
  ["Veraltet", { status: "stale" }],
  ["Unbestaetigt", { quality: { sourcesLoaded: false } }]
]) {
  api.setBriefing({ status: "Aktuell", currentRadarState: { ...state, ...patch } });
  const header = api.topbar();
  check(`Radar-Topbar ${label} erbt kein falsches Briefing-Aktuell`, !header.includes("ui-status--fresh") && !header.includes("Aktuell") && !OHNE_LUECKENHINWEIS.test(header.replace(/<[^>]+>/g, " ")));
}
api.setBriefing({ currentRadarState: { ...state, mentions: [{ ...state.mentions[0], beobachtungsBeleg: { art: "eigenerwaehnung" }, evidence: "Die Quelle nennt deinen Namen." }] } });
check("Generierter Radar-Zuordnungshinweis wird zur Sie-Form", api.render().includes("Die Quelle nennt Ihren Namen."));
api.setBriefing({ engine: "v3", currentRadarState: state });

// Eine datumsgenaue Quelle darf nicht durchUTC-Normalisierung zu einer
// behaupteten Veroeffentlichung um02:00 werden. Echter Renderer, kein Regex-Patch.
const dateApi = loadClient("2026-09-25T12:00:00Z");
const dateLabel = dateApi.sourceDate("2026-09-25T00:00:00Z");
check("Radar nennt den vollstaendigen Kalendertag statt einer erfundenen Uhrzeit",
  /25.*Sept.*2026/.test(dateLabel) && !/\d{2}:\d{2}/.test(dateLabel), dateLabel);
check("Auch Quellen mit Uhrzeit bleiben im datumsgenauen Radarvertrag",
  dateApi.sourceDate("2026-09-25T10:57:00Z") === dateLabel);
check("Radardatum folgt dem Berliner Kalendertag",
  dateApi.sourceDate("2026-09-24T23:00:00Z") === dateLabel);
check("Historische Quellen behalten ihr Jahr", /2025/.test(dateApi.sourceDate("2025-09-25T00:00:00Z")));
check("Fehlende oder ungueltige Quelldaten bleiben leer",
  [null, "", "kein-datum"].every(v => dateApi.sourceDate(v) === "" && dateApi.kopfDatum(v) === ""));
dateApi.setBriefing({ engine: "v3", currentRadarState: { ...state,
  lastUpdated: "2026-09-25T00:00:00Z", articles: [], dynamics: [],
  environment: { party: [], constituency: [], committees: [] },
  mentions: [{ ...state.mentions[0], publishedAt: "2026-09-25T00:00:00Z" }] } });
const dateHtml = dateApi.render();
check("Ganzer Radar zeigt Datum und heutigem Quellenstand ohne02:00",
  dateHtml.includes(dateLabel) && dateHtml.includes("Neueste Quelle von heute")
    && !dateHtml.includes("02:00") && dateHtml.includes("https://t.de/m1"));

// Produktionsmuster 18.12.: der Reader liefert ein juengeres Maximum als die
// drei Links in der Erstansicht. Die Datumsrelation ist erhalten, die Inhalte sind synthetisch.
const incident = loadClient("2026-12-18T12:00:00Z");
const aelterDatum = "2026-12-16T08:00:00Z";
const gesternDatum = "2026-12-17T08:00:00Z";
const aktuellDatum = "2026-12-18T08:00:00Z";
const aelter = incident.sourceDate(aelterDatum);
const gestern = incident.sourceDate(gesternDatum);
const aktuell = incident.sourceDate(aktuellDatum);
const alteSignale = [1, 2, 3].map(i => ({ ...art(i), lastUpdatedAt: aelterDatum }));
const juengeresSignal = { ...art(4), lastUpdatedAt: gesternDatum };
const radarIncident = { ...state, lastUpdated: aktuellDatum, mentions: [], articles: [],
  dynamics: [...alteSignale, juengeresSignal],
  environment: { party: [{ ...art(0), publishedAt: aelterDatum }], constituency: [{ ...art(5), publishedAt: aktuellDatum }], committees: [] } };
const incidentBriefing = { currentRadarState: radarIncident };
incident.setBriefing(incidentBriefing);
const erstansicht = incident.render();
check("Incident: Kopf belegt den 16.12. mit den drei angezeigten Signalquellen",
  erstansicht.includes("Neueste Quelle vom 16. Dezember.<")
    && !erstansicht.includes("Neueste Quelle von heute") && !erstansicht.includes(aktuell) && !erstansicht.includes("radar2-status--fresh")
    && [0, 1, 2].every(i => erstansicht.includes(`href="https://q.de/a${i}"`))
    && !erstansicht.includes('href="https://q.de/a4"'));
incident.setSignalsExpanded(true);
const aufgeklappt = incident.render();
check("Aufklappen aktualisiert die Standzeile mit der sichtbaren Signalquelle vom 17.12.",
  aufgeklappt.includes("Neueste Quelle vom 17. Dezember.<")
    && !aufgeklappt.includes("Neueste Quelle von heute") && !aufgeklappt.includes(aktuell) && aufgeklappt.includes('href="https://q.de/a4"'));
incident.setSignalsExpanded(false);
incident.setSegment("constituency");
const wahlkreis = incident.render();
check("Segmentwechsel aktualisiert den Quellenstand zusammen mit dem sichtbaren Wahlkreishinweis",
  wahlkreis.includes("Neueste Quelle von heute")
    && wahlkreis.includes("radar2-status--fresh") && wahlkreis.includes('href="https://q.de/a5"'));
const termin = { ...art(5), publishedAt: null, terminTag: "2026-12-18",
  beobachtungsBeleg: { art: "wahlkreis-termin" } };
incident.setBriefing({ currentRadarState: { ...radarIncident, dynamics: [juengeresSignal],
  environment: { ...radarIncident.environment, constituency: [termin] } } });
const terminAnsicht = incident.render();
check("Heutiger Kalendertermin bleibt verlinkt; den Kopf belegt die Publikation vom 17.12.",
  terminAnsicht.includes("Termin am " + aktuell) && terminAnsicht.includes('href="https://q.de/a5"')
    && terminAnsicht.includes("Neueste Quelle vom 17. Dezember.<") && !terminAnsicht.includes("Neueste Quelle von heute")
    && !terminAnsicht.includes("radar2-status--fresh"));
for (const kategorie of ["mentions", "dynamics", "articles"]) {
  incident.setBriefing({ currentRadarState: { ...radarIncident, status: "stale", dynamics: [],
    [kategorie]: [termin], environment: {} } });
  const ansicht = incident.render();
  check(`Gespeicherter Kalenderlink bleibt als Termin sichtbar (${kategorie})`,
    ansicht.includes("Termin am " + aktuell) && ansicht.includes('href="https://q.de/a5"')
      && !ansicht.includes("data-radar-stand") && !ansicht.includes("radar2-status--fresh"));
}
incident.setSegment("party");
incident.setBriefing({ currentRadarState: { ...radarIncident,
  dynamics: [], articles: [
    { ...art(6), publishedAt: aelterDatum, relationTypes: ["media"] },
    { ...art(7), publishedAt: aktuellDatum, relationTypes: ["party"] }
  ] } });
incident.setFilter("media");
const gefiltert = incident.render();
check("Der Artikelfilter entfernt die juengere Quelle auch aus dem Kopf",
  gefiltert.includes("Neueste Quelle vom 16. Dezember.<") && !gefiltert.includes('href="https://q.de/a7"'));
incident.setFilter("all");
incident.setBriefing({ currentRadarState: { ...radarIncident, dynamics: [], environment: {}, articles: [
  { ...art(8), publishedAt: "ungültig" }, { ...art(9), sourceUrl: "https://q.de/", publishedAt: aktuellDatum }
] } });
const undatiert = incident.render();
check("Karten ohne Datum und nicht oeffnende Quellen erzeugen keinen datierten Kopf",
  !undatiert.includes("data-radar-stand") && !undatiert.includes("Neueste Quelle v")
    && undatiert.includes('href="https://q.de/a8"') && !undatiert.includes('href="https://q.de/"'));

// 2) Über dich zeigt die echte Erwähnung.
check("Über dich zeigt die übergebene Erwähnung", html.includes("Mustermann fordert Reform"));
check("Über dich zeigt kein fremdes/erfundenes Item", !html.includes("Bremen führt Fußfesseln"));

// 3) Gemeinsame Erstansicht: drei Signale über die sichtbaren Bereiche.
const shownDefault = [1,2,3,4,5,6,7,8].filter((i) => html.includes(`Testartikel-${i}`));
check("Radar zeigt insgesamt drei Signale: eine Erwaehnung, ein Umfeldhinweis, ein Artikel", shownDefault.length === 1, `sichtbar=${shownDefault.join(",")}`);
check("Gemeinsames Aufklappen macht alle zehn Signale erreichbar", /Alle Hinweise anzeigen \(10\)/.test(html));

// 4) Aufgeklappt zeigt alle 8.
api.setSignalsExpanded(true);
const htmlAll = api.render();
const shownAll = [1,2,3,4,5,6,7,8].filter((i) => htmlAll.includes(`Testartikel-${i}`));
check("Aufgeklappt: alle 8 Artikel sichtbar (echte erweiterte Liste, kein Fake)", shownAll.length === 8);
check("Aufgeklappt: 'Weniger anzeigen' erscheint", /Weniger anzeigen/.test(htmlAll));
api.setSignalsExpanded(false);

// 5) Ohne Entwicklung entfällt der Abschnitt; es wird nichts erfunden.
check("Dynamik leer -> kein leerer Abschnitt", !api.render().includes("Beobachtete Entwicklungen"));

// 6) Umfeld-Label dimensionsgenau.
check("Umfeld zeigt dimensionsgenaues Label 'Betrifft deine Partei'", api.render().includes("Betrifft Ihre Partei"));

// 7) Sicherheit: keine Kosten/Token/LLM/Demo im Markup, kein Client-Fetch im Render.
const blob = api.render();
check("Keine Kosten-/Token-/LLM-Felder im Radar-Markup", !/estimatedcost|prompttokens|totaltokens|llm_usage|costestimate/i.test(blob));
check("Keine Demo-Marker im Radar-Markup", !/demo-artikel|beispielartikel|lorem ipsum/i.test(blob));

// 8) Quellenmarke: Monogramm ohne Bilddaten (kein erfundenes Logo/Bild, kein <img/hotlink).
const badgeMatch = blob.match(/<span class="radar2-badge[^"]*"[^>]*>[^<]*<\/span>/);
check("Quelleninitiale ist ein Monogramm (radar2-badge, kein Bild/Hotlink)",
  Boolean(badgeMatch) && !/<img/i.test(badgeMatch[0]) && !/style="[^"]*--radar-badge/i.test(blob));
check("Kein bunter Per-Quelle-Avatar mehr (kein --radar-badge Inline-Style)", !/--radar-badge/.test(blob));

// 9) Auch das gewählte Umfeldsegment teilt die drei Erstplätze.
function envItem(i) {
  return { id: `radar-env-party-vP${i}`, vorgangId: `vP${i}`, title: `Parteisignal-${i}`, sourceName: "Quelle",
    sourceCategory: "Partei", sourceUrl: `https://q.de/p${i}`, linkType: null, publishedAt: "2026-07-11T05:00:00Z",
    thumbnailUrl: null, summary: "…", relationType: "party", relationLabel: "Betrifft deine Partei", relevanceEvidence: "CDU" };
}
const envState = JSON.parse(JSON.stringify(state));
envState.environment.party = Array.from({ length: 5 }, (_, i) => envItem(i + 1));
api.setBriefing({ engine: "v3", currentRadarState: envState });
api.setSegment("party"); api.setSignalsExpanded(false);
const envHtml = api.render();
const envShown = [1,2,3,4,5].filter((i) => envHtml.includes(`Parteisignal-${i}`));
check("Erwaehnung und zwei Umfeldhinweise teilen die Grenze von drei", envShown.length === 2, `sichtbar=${envShown.join(",")}`);
check("Gemeinsames Aufklappen nennt die vierzehn vorhandenen Signale", /Alle Hinweise anzeigen \(14\)/.test(envHtml));
api.setSignalsExpanded(true);
const envHtmlAll = api.render();
check("Umfeld aufgeklappt: alle 5 Einträge sichtbar (echte erweiterte Liste)",
  [1,2,3,4,5].every((i) => envHtmlAll.includes(`Parteisignal-${i}`)));
api.setSignalsExpanded(false);

// 10) Nur Bereiche mit Inhalt bekommen einen Reiter; ohne Inhalt entfällt „Ihr Umfeld“ (01.01.2027).
const emptyPartyState = JSON.parse(JSON.stringify(state));
emptyPartyState.environment.party = [];
emptyPartyState.environment.constituency = [{ id: "e-c1", vorgangId: "vc1", title: "Konkreter Wahlkreisvorgang", sourceName: "Regionalquelle", sourceCategory: "Regionale Medien", sourceUrl: "https://q.de/c1", linkType: "direct", publishedAt: "2026-07-11T05:00:00Z", thumbnailUrl: null, summary: "…", relationType: "constituency", relationLabel: "Betrifft deinen Wahlkreis", relevanceEvidence: "Salzgitter-Wolfenbüttel" }];
api.setBriefing({ engine: "v3", currentRadarState: emptyPartyState });
api.setSegment("party");
const emptyPartyHtml = api.render();
const reiter = html => [...html.matchAll(/data-radar-segment="([a-z]+)"/g)].map(m => m[1]).join();
check("Leeres Partei-Segment -> der gefüllte Wahlkreis steht sofort da",
  reiter(emptyPartyHtml) === "constituency" && emptyPartyHtml.includes("Konkreter Wahlkreisvorgang"));
check("Die Gesamtzahl zählt den gezeigten Bereich mit", /Alle Hinweise anzeigen \(10\)/.test(emptyPartyHtml));
const vollePlaetze = { ...emptyPartyState, mentions: [1, 2, 3].map(i => ({ ...state.mentions[0], id: "m" + i, sourceUrl: `https://t.de/v${i}` })) };
api.setBriefing({ engine: "v3", currentRadarState: vollePlaetze });
check("Ein nur gekapptes Umfeld behält Reiter und Verweis",
  reiter(api.render()) === "constituency" && api.render().includes("Weitere belegte Hinweise finden Sie unter"));

// 11) Stoerungswahrheit im Radar-Leerzustand (Audit-Folgebranch): store-error/
//     keine-vorgaenge duerfen NICHT wie ein ruhiger Tag aussehen; "keine-treffer"
//     bleibt der echte ruhige Tag. Der Grund kommt aus quality.reason (Server-Sentinel).
function emptyStateWith(reason) {
  return {
    generatedAt: "2026-07-11T09:32:00Z", lastUpdated: null, status: "empty", profileId: "u1",
    summary: { line1: "Heute gibt es keine neuen relevanten Signale in deinem politischen Umfeld.", line2: "", text: "…" },
    mentions: [], environment: { party: [], constituency: [], committees: [] }, dynamics: [], articles: [],
    quality: { status: "empty", reason, lastUpdated: null, mentionsFound: 0, environmentMatched: 0,
      dynamicsDetected: 0, articleCount: 0, sourcesLoaded: false, hasThumbnails: false, thumbnailsAvailable: false }
  };
}
api.setBriefing({ engine: "v3", currentRadarState: emptyStateWith("store-error") });
const htmlStoerung = api.render();
check("Störung: store-error -> ruhiger Hinweis ohne Fehlertext und ohne behauptete Ruhe",
  htmlStoerung.includes("Ihr Radar ist gerade nicht verfügbar.") && !OHNE_LUECKENHINWEIS.test(htmlStoerung.replace(/<[^>]+>/g, " "))
  && htmlStoerung.includes('data-empty-kind="stoerung"')
  && !htmlStoerung.includes("keine neuen relevanten Signale"));
api.setBriefing({ engine: "v3", currentRadarState: emptyStateWith("v3-store-disabled") });
check("Störung: v3-store-disabled wird ebenfalls als Störung gezeigt",
  api.render().includes('data-empty-kind="stoerung"'));

api.setBriefing({ engine: "v3", currentRadarState: emptyStateWith("tagespaket-fehlt") });
const htmlOhnePaket = api.render();
check("Vor dem Tagespaket steht nur, dass der Radar noch erstellt wird",
  htmlOhnePaket.includes("Ihr Radar für heute wird noch erstellt.") && !/Quellen geprüft|noch offen/.test(htmlOhnePaket) && htmlOhnePaket.includes('data-empty-kind="datenluecke"')
  && !htmlOhnePaket.includes("nicht verfügbar"));

api.setBriefing({ engine: "v3", currentRadarState: emptyStateWith("keine-vorgaenge") });
const htmlGap = api.render();
check("Keine Daten: keine-vorgaenge behauptet keinen ruhigen Tag",
  htmlGap.includes("Ihr Radar ist gerade nicht verfügbar.") && htmlGap.includes('data-empty-kind="datenluecke"')
  && !htmlGap.includes("keine neuen relevanten Signale"));

api.setBriefing({ engine: "v3", currentRadarState: emptyStateWith("keine-treffer") });
const htmlQuiet = api.render();
check("Leere Trefferliste spricht nur über diesen Radar, nie über die Nachrichtenlage",
  htmlQuiet.includes("In diesem Radar gibt es keine neuen Hinweise.") && htmlQuiet.includes('data-empty-kind="unknown"')
  && !htmlQuiet.includes("keine neuen relevanten Signale"));

// Auch ein Scoring Leerzustand darf einen bestaetigten technischen Fehler nicht verdecken.
const esState = emptyStateWith("store-error");
esState.emptyState = { kind: "gap", headline: "Scoring-Headline", detail: "Scoring-Detail" };
api.setBriefing({ engine: "v3", currentRadarState: esState });
const htmlEs = api.render();
check("Technischer Fehler hat Vorrang vor Scoring Leertext",
  htmlEs.includes("Ihr Radar ist gerade nicht verfügbar.") && htmlEs.includes('data-empty-kind="stoerung"')
  && !htmlEs.includes("Scoring-Headline"));

// Der Radar liest den vorhandenen Startvertrag; er bietet keinen manuellen
// Aktualisierungsauftrag und keine zugehoerige Rechercheerklaerung mehr an.
api.setBriefing({ engine: "v3", currentRadarState: state });
const ohneRefresh = api.render();
check("Radar hat keinen manuellen Refreshknopf oder dessen Hinweis",
  !/data-radar-refresh|radar2-refresh(?:[\s"])|radar-refresh-purpose|Stand neu laden|Radarstand neu laden/.test(ohneRefresh)
  && !ohneRefresh.includes("Startet keine Quellenrecherche oder neue Auswertung."));
check("Der Stand bleibt ohne Refreshknopf sichtbar, ohne Hinweis auf Versorgungsgrenzen",
  /data-radar-stand>Stand: /.test(ohneRefresh) && ohneRefresh.includes("Neueste Quelle v")
  && !OHNE_LUECKENHINWEIS.test(ohneRefresh.replace(/<[^>]+>/g, " ")));

// Technische Metadaten duerfen durch die serverseitige Anzeigeauswahl nicht
// verloren gehen; Readerzeit ist kein Quellenpruefbeleg.
const blankDisplay = { status: "empty", lastUpdated: null, mentions: [], dynamics: [], articles: [],
  environment: { party: [], constituency: [], committees: [] },
  summary: { line1: "In dieser Radaransicht werden derzeit keine zugeordneten Signale angezeigt." } };
api.setBriefing({ currentRadarState: { ...state, anzeige: blankDisplay } });
const displayEmpty = api.render();
const leerSatz = "In diesem Radar gibt es keine neuen Hinweise.", keineErwaehnung = "In diesem Radar gibt es keine Artikel über Sie.";
check("Anzeige ohne Signale behaelt vorhandene Quellengrundlage",
  displayEmpty.includes('data-empty-kind="quiet"') && displayEmpty.includes(leerSatz));
check("Leeransicht behauptet keine vollstaendige Pruefung oder Abwesenheit von Erwaehnungen",
  !/letzten 7 Tagen|vollständig geprüft|alle Quellen/i.test(displayEmpty)
  && !OHNE_LUECKENHINWEIS.test(displayEmpty.replace(/<[^>]+>/g, " ")));
check("Eine blosse Lesezeit wird nie als Stand ausgegeben",
  !displayEmpty.includes("data-radar-stand") && !displayEmpty.includes("Neueste Quelle v"));
api.setBriefing({ currentRadarState: { ...state, available: false,
  anzeige: { ...blankDisplay, status: "fresh", lastUpdated: state.lastUpdated, mentions: state.mentions } } });
const failedDisplay = api.render();
check("Technischer Ausfall laesst belegte Hinweise stehen, ohne Fehlertext und ohne Frischezeichen",
  !OHNE_LUECKENHINWEIS.test(failedDisplay.replace(/<[^>]+>/g, " ")) && failedDisplay.includes("Mustermann fordert Reform") && !failedDisplay.includes("radar2-status--fresh"));
api.setBriefing({ currentRadarState: { ...emptyStateWith(null), anzeige: blankDisplay } });
check("Unbestaetigte Quellen bleiben trotz generierter Anzeige unbekannt",
  api.render().includes('data-empty-kind="unknown"') && api.render().includes(leerSatz));
api.setBriefing({ currentRadarState: null });
check("Fehlender Radarvertrag ist keine Entwarnung",
  api.render().includes(leerSatz) && !api.render().includes("Heute gibt es keine neuen relevanten Signale"));
api.setBriefing({ currentRadarState: { ...emptyStateWith(null), generatedAt: "kein-datum" } });
check("Ungueltige Erstellungszeit wird nicht angezeigt",
  !api.render().includes("Ansicht erstellt:") && !api.render().includes("Invalid Date"));
const confirmedEmpty = emptyStateWith("keine-treffer");
confirmedEmpty.quality.sourcesLoaded = true;
api.setBriefing({ currentRadarState: confirmedEmpty });
check("Bestaetigte leere Datengrundlage hat eigenen Zustand ohne globale Entwarnung",
  api.render().includes('data-empty-kind="quiet"') && api.render().includes(leerSatz)
  && !api.render().includes("Heute gibt es keine neuen relevanten Signale"));

const namenApi = loadClient("2026-07-11T12:00:00Z");
const aktualisierterTeilstand = { ...state, status: "stale", generatedAt: "2026-07-11T11:00:00Z",
  verarbeitung: { version: 1, tag: "2026-07-11", zustand: "teilweise", bezug: "tagespaket" } };
namenApi.setBriefing({ currentRadarState: aktualisierterTeilstand });
const teilversorgung = namenApi.render();
check("Teilversorgung bleibt beim Kunden unsichtbar und wird nicht als geprüft ausgegeben",
  teilversorgung.includes("Neueste Quelle v")
  && !OHNE_LUECKENHINWEIS.test(teilversorgung.replace(/<[^>]+>/g, " "))
  && !teilversorgung.includes("Noch nicht alle Quellen sind ausgewertet.")
  && !teilversorgung.includes("Die erforderlichen Quellen wurden für diesen Stand geprüft."));
namenApi.setBriefing({ currentRadarState: { ...aktualisierterTeilstand,
  verarbeitung: { ...aktualisierterTeilstand.verarbeitung, tag: "2026-07-10" } } });
check("Ein neuer Radarzeitstempel macht die Teilversorgung vom Vortag nicht zu einem heutigen Beleg",
  !namenApi.render().includes("Das heutige Tagespaket weist Teilversorgung aus."));
namenApi.setBriefing({ currentRadarState: { ...confirmedEmpty, generatedAt: aktualisierterTeilstand.generatedAt,
  emptyState: { kind: "quiet" }, verarbeitung: { version: 1, tag: "2026-07-10", zustand: "geprueft" } } });
check("Ein fremder Berliner Quittungstag belegt keine heutige Ruhe",
  !namenApi.render().includes("Die erforderlichen Quellen wurden für diesen Stand geprüft.")
  && !namenApi.render().includes("Keine belegten Hinweise im geprüften Zeitraum"));

const keineArtikel = "In den ausgewerteten Quellen wurden in den letzten 7 Tagen keine Artikel über Sie gefunden.";
const artikel = { id: "rd-namenssuche", title: "Neue Regeln für kommunale Anträge",
  summary: "Gemeinden beantragen Zuschüsse künftig digital und legen der zuständigen Behörde die Betriebskosten sowie einen Zeitplan vor.",
  url: "https://example.invalid/kommunale-antraege", published_at: "2026-07-09T11:00:00Z" };
function radarMitArtikel(docs, fullName = "Deniz Inal") {
  const vorgang = { id: "ko-namenssuche", vorgang_id: "vg-namenssuche", status: "neu", understanding_status: "complete" };
  return buildCurrentRadarState({ profile: { id: "u1", fullName }, now: new Date(confirmedEmpty.generatedAt),
    knowledgeObjects: [vorgang], sourcesByVorgang: { [vorgang.vorgang_id]: docs } });
}
const suchstand = radarMitArtikel([artikel]);
check("Vollständig leerer Radar bewahrt belegte Suche ohne Artikel zum Profil",
  suchstand.status === "empty" && suchstand.quality.namenssucheOhneTreffer === true);
for (const radar of [suchstand, { ...state, generatedAt: suchstand.generatedAt, mentions: [],
  quality: { ...state.quality, namenssucheOhneTreffer: suchstand.quality.namenssucheOhneTreffer } }]) {
  namenApi.setBriefing({ currentRadarState: radar });
  check("Aktuelle leere Namenssuche erscheint als einzelner Satz",
    namenApi.render().split(keineArtikel).length === 2 && namenApi.render().includes("Über Sie")
    && !namenApi.render().includes(leerSatz));
}
for (const radar of [emptyStateWith("store-error"), confirmedEmpty,
  radarMitArtikel([]), radarMitArtikel([artikel], "Deniz"),
  radarMitArtikel([{ ...artikel, published_at: "2026-06-30T11:00:00Z" }]),
  radarMitArtikel([{ ...artikel, summary: "" }]),
  { ...suchstand, generatedAt: "2026-07-10T09:32:00Z" },
  { ...suchstand, generatedAt: "2026-07-11T13:00:00Z" },
  { ...suchstand, emptyState: { kind: "gap" } }]) {
  namenApi.setBriefing({ currentRadarState: radar });
  const html = namenApi.render();
  check("Unbestätigte Namenssuche behauptet keine Trefferlosigkeit und nennt keine Lücke",
    !html.includes(keineArtikel) && !OHNE_LUECKENHINWEIS.test(html.replace(/<[^>]+>/g, " ")));
}
const radarMitTreffer = radarMitArtikel([{ ...artikel, title: "Deniz Inal schlägt Änderungen vor" }]);
namenApi.setBriefing({ currentRadarState: radarMitTreffer });
const trefferHtml = namenApi.render();
check("Belegter Treffer erscheint ohne Leerhinweis",
  trefferHtml.includes("Deniz Inal schlägt Änderungen vor")
  && !trefferHtml.includes(keineErwaehnung) && !trefferHtml.includes(keineArtikel));

const staleEmpty = { ...confirmedEmpty, emptyState: { kind: "stale" } };
api.setBriefing({ currentRadarState: staleEmpty });
const staleEmptyHtml = api.render();
check("Veralteter Leerstand bleibt maschinenlesbar unterscheidbar, ohne Hinweis für den Kunden",
  staleEmptyHtml.includes('data-empty-kind="stale"') && staleEmptyHtml.includes(leerSatz)
  && !OHNE_LUECKENHINWEIS.test(staleEmptyHtml.replace(/<[^>]+>/g, " ")));
check("Leerer Radar: ein Leersatz, keine leeren Abschnitte",
  !staleEmptyHtml.includes("Ihr Umfeld") && !staleEmptyHtml.includes("data-radar-segment")
  && !staleEmptyHtml.includes("radar2-empty") && !staleEmptyHtml.includes("radar2-row-title"));
api.setBriefing({ currentRadarState: { ...staleEmpty, available: false, status: "error" } });
check("Technischer Fehler hat auch gegenueber veraltetem Leerstand Vorrang",
  api.render().includes('data-empty-kind="stoerung"') && !api.render().includes('data-empty-kind="stale"'));
api.setBriefing({ currentRadarState: state });
const reloadHtml = api.render();
check("Ein heutiges Quelldatum wird nicht als heute durchgefuehrte Pruefung ausgegeben",
  !/heute (?:geprüft|recherchiert)|Quellen heute geprüft/i.test(reloadHtml));

api.setBriefing({ currentRadarState: { ...state, mentions: [], articles: [], dynamics: [],
  environment: { party: [], constituency: [], committees: [] },
  emptyState: { kind: "gap", detail: "Für dein Mandat fehlen Quellen." } } });
check("Ein gelieferter Lückenhinweis erreicht den Kunden nicht", !/fehlen Quellen/.test(api.render()) && api.render().includes(leerSatz));
api.setBriefing({ currentRadarState: state });

const sourceHint = { vorgangId: "vg-sammel", anzeigeId: "vg-sammel:quelle:a", quellenhinweis: true,
  sources: [{ url: "https://example.org/quelle/a" }] };
api.setBriefing({ lageBriefing: { vorgaenge: [sourceHint] } });
check("Radar verweist nicht auf den falschen Restartikel einer aufgeteilten Sammelkarte",
  api.lageLink({ vorgangId: "vg-sammel" }) === "");
check("Briefing verweist nicht auf einen Quellenhinweis ohne seinen Sachstand",
  api.briefingLageLink({ id: "vg-sammel" }) === "");
api.setBriefing({ lageBriefing: { vorgaenge: [sourceHint, { ...sourceHint, anzeigeId: undefined, quellenhinweis: false }] } });
check("Verweis bevorzugt den vorhandenen echten Sachstand", api.lageLink({ vorgangId: "vg-sammel" }).includes('data-radar-lage="vg-sammel"'));
check("Ein alleiniger Fachbezug wird sichtbar benannt", api.additionalContext({ relationTypes: ["subject"] }).includes("Ihr Fachthema"));

const immutableRadar = JSON.stringify(state);
api.setBriefing({ currentRadarState: state }); api.setSignalsExpanded(false);
check("Produktvertrag: hoechstens drei Karten ueber alle sichtbaren Radarbereiche", (api.render().match(/class="radar2-(?:card|row)(?: |")/g) || []).length === 3);
api.setSignalsExpanded(true); api.render();
check("Radar-Aufklappen aendert keine gelieferten Inhalte oder Quellen", JSON.stringify(state) === immutableRadar);
api.setSignalsExpanded(false);

const quelleAusDerFraktion = "https://www.dielinkebt.de/presse/pressemitteilungen/detail/synthetischer-fachbericht/";
const meldungOhneVorgang = { id: "radar-veroeffentlichung-rd-lokal", documentId: "rd-lokal",
  sourceUrl: quelleAusDerFraktion, sourceName: "Beispiel-Fraktion", title: "Synthetischer Fraktionsbericht",
  publishedAt: "2026-11-24T13:00:00Z", relationType: "faction", relationLabel: "Veröffentlichung der Fraktion",
  evidence: "Die Fraktion hat diese Meldung auf ihrer Website veröffentlicht.",
  beobachtungsBeleg: { art: "eigene-veroeffentlichung", documentIds: ["rd-lokal"] } };
const leererRadar = { ...state, mentions: [], dynamics: [], articles: [],
  environment: { party: [], constituency: [], committees: [] } };
const mitMeldung = require("../lib/helmut/radar-veroeffentlichungen").ergaenze(
  { currentRadarState: leererRadar }, [meldungOhneVorgang], new Date("2026-11-25T09:00:00Z"));
api.setSegment("party");
api.setBriefing(mitMeldung);
const veroeffentlichungHtml = api.render();
check("Belegte Fraktionsveröffentlichung erscheint trotz leerem Vorgangsbestand mit Originaltitel und Link",
  veroeffentlichungHtml.includes("Synthetischer Fraktionsbericht")
  && veroeffentlichungHtml.includes("Veröffentlichung der Fraktion")
  && veroeffentlichungHtml.includes(quelleAusDerFraktion)
  && !veroeffentlichungHtml.includes("data-radar-lage="));

const umfeldMeldungen = [
  { ...meldungOhneVorgang, id: "regional", documentId: "rd-regional", segment: "constituency",
    title: "Synthetischer Bericht aus Wolfenbüttel", sourceUrl: "https://example.invalid/wolfenbuettel/bericht",
    relationType: "constituency", relationLabel: "Meldung aus dem Wahlkreis" },
  { ...meldungOhneVorgang, id: "ausschuss", documentId: "rd-ausschuss", segment: "committees",
    title: "Amtliche Unterlage des Ausschusses für Wirtschaft und Energie",
    sourceUrl: "https://www.bundestag.de/resource/blob/999999/fixture.pdf",
    relationType: "committee", relationLabel: "Stellvertretung im Ausschuss" }
];
api.setBriefing(require("../lib/helmut/radar-veroeffentlichungen").ergaenze(
  { currentRadarState: leererRadar }, umfeldMeldungen, new Date("2026-11-25T09:00:00Z")));
for (const meldung of umfeldMeldungen) {
  api.setSegment(meldung.segment);
  const html = api.render();
  check(`Originale öffnen im passenden Reiter ${meldung.segment}`,
    html.includes(meldung.title) && html.includes(meldung.sourceUrl) && html.includes(meldung.relationLabel)
    && umfeldMeldungen.filter(other => other.segment !== meldung.segment).every(other => !html.includes(other.title)));
}

console.log(`\n${passed}/${passed + failed} Radar-UI-Assertions erfolgreich.`);
if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exitCode = 1; }
