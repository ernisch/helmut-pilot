"use strict";

// Radar zeigt keine Themen doppelt, die bereits in der Lage stehen:
// Lage entscheidet, Radar ist der Rest. Fuehrt die ECHTE renderRadarView() aus
// client.js in einem vm-Kontext (Browser-Stubs) aus. KEIN Netz, KEINE KI.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.join(__dirname, "..");

function loadClient() {
  let code = fs.readFileSync(path.join(root, "client.js"), "utf8");
  code = code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__radarDupTest = {
    render: () => renderRadarView(),
    setBriefing: (b) => { briefing = b; },
    setSignalsExpanded: (v) => { radarSignalsExpanded = v; },
    setFilter: (v) => { radarFilter = v; }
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
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  sandbox.window.addEventListener = noop; sandbox.window.removeEventListener = noop; sandbox.window.scrollTo = noop;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "client.js" });
  if (!sandbox.__radarDupTest) throw new Error("Radar-Test-Hook nicht gesetzt");
  return sandbox.__radarDupTest;
}

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

// Öffnender Radar-Artikel (https, kein Proxy, kein Homepage-Pfad).
function article(id, vorgangId, title, relationTypes) {
  return { id: `radar-article-${id}`, vorgangId, title, sourceName: "Quelle", sourceCategory: "Medien",
    sourceUrl: `https://q.example/artikel/${id}`, linkType: "direct",
    publishedAt: "2026-11-30T06:00:00Z", thumbnailUrl: null, shortSummary: "Kurz.",
    relationTypes: relationTypes || ["media"] };
}

// Sichtbare Lage-Karte mit echtem Quellenbeleg (lageHasSource, kein Ausblenden).
function lageCard(vorgangId) {
  return { id: `lage-${vorgangId}`, vorgangId, anzeigeId: `lage-${vorgangId}`,
    displayTitle: `Lage ${vorgangId}`, displaySummary: "Belegter Sachstand.",
    summary: { wasIstPassiert: "Belegter Sachstand.", warumWichtig: "", werIstBetroffen: "" },
    sources: [{ name: "Quelle", type: "Bundestag", url: `https://www.bundestag.de/dokumente/${vorgangId}` }],
    chronologie: [], documents: [] };
}

function radarState(articles) {
  return { generatedAt: "2026-11-30T08:00:00Z", lastUpdated: "2026-11-30T06:00:00Z", status: "fresh", profileId: "u1",
    summary: { line1: "Belegte Hinweise aus Ihrem Umfeld." }, mentions: [],
    environment: { party: [], constituency: [], committees: [] }, dynamics: [],
    articles, quality: { status: "fresh", sourcesLoaded: true } };
}

const api = loadClient();
check("client.js lädt im vm (Radar-Boot ohne Browser)", Boolean(api && api.render));

// a) 3 Artikel, 2 davon stehen in der Lage: nur der dritte erscheint, Zeile nennt 2.
api.setBriefing({
  currentRadarState: radarState([
    article("A", "lage-1", "RADARARTIKEL-A", ["party"]),
    article("B", "lage-2", "RADARARTIKEL-B", ["party"]),
    article("C", "radar-only-1", "RADARARTIKEL-C", ["media"])
  ]),
  lageBriefing: { vorgaenge: [lageCard("lage-1"), lageCard("lage-2")] }
});
const aHtml = api.render();
check("a1 nur der Artikel ohne Lage-Doppelung bleibt sichtbar",
  aHtml.includes("RADARARTIKEL-C") && !aHtml.includes("RADARARTIKEL-A") && !aHtml.includes("RADARARTIKEL-B"));
check("a2 Zeile nennt genau 2 Themen aus der Lage", aHtml.includes("2 Themen stehen in Ihrer Lage."));
check("a3 Filter-Chips beziehen sich auf die verbleibende Menge",
  aHtml.includes('data-radar-filter="all"') && aHtml.includes('data-radar-filter="media"')
  && !aHtml.includes('data-radar-filter="party"'));

// b) N=1: Singularzeile.
api.setBriefing({
  currentRadarState: radarState([
    article("D", "lage-3", "RADARARTIKEL-D", ["party"]),
    article("E", "radar-only-2", "RADARARTIKEL-E", ["media"])
  ]),
  lageBriefing: { vorgaenge: [lageCard("lage-3")] }
});
const bHtml = api.render();
check("b1 Singularzeile bei genau einem Lagethema",
  bHtml.includes("1 Thema steht in Ihrer Lage.") && !bHtml.includes("Themen stehen in Ihrer Lage."));
check("b2 der verbleibende Artikel bleibt sichtbar",
  bHtml.includes("RADARARTIKEL-E") && !bHtml.includes("RADARARTIKEL-D"));

// c) Keine Lage bzw. keine Überschneidung: Zeile fehlt, alle Artikel sichtbar.
api.setBriefing({ currentRadarState: radarState([
  article("F", "rahmen-1", "RADARARTIKEL-F"),
  article("G", "rahmen-2", "RADARARTIKEL-G"),
  article("H", "rahmen-3", "RADARARTIKEL-H")
]) });
const cHtml = api.render();
check("c1 ohne Lage keine Hinweiszeile",
  !cHtml.includes("in Ihrer Lage") && !cHtml.includes("data-radar-lage-hinweis"));
check("c2 alle Artikel bleiben sichtbar",
  cHtml.includes("RADARARTIKEL-F") && cHtml.includes("RADARARTIKEL-G") && cHtml.includes("RADARARTIKEL-H"));

api.setBriefing({
  currentRadarState: radarState([article("I", "rahmen-4", "RADARARTIKEL-I")]),
  lageBriefing: { vorgaenge: [lageCard("fremd-1")] }
});
const cFremdHtml = api.render();
check("c3 Lage ohne Überschneidung lässt alle Artikel sichtbar und ohne Zeile",
  cFremdHtml.includes("RADARARTIKEL-I") && !cFremdHtml.includes("in Ihrer Lage"));

// d) Nach dem Filter bleibt nichts übrig: Leerzustand + Zeile, kein Artikeltitel.
api.setBriefing({
  currentRadarState: radarState([article("J", "lage-4", "RADARARTIKEL-J", ["media"])]),
  lageBriefing: { vorgaenge: [lageCard("lage-4")] }
});
const dHtml = api.render();
check("d1 Leerzustand statt Artikelliste", dHtml.includes("radar2-empty"));
check("d2 die Hinweiszeile bleibt sichtbar", dHtml.includes("1 Thema steht in Ihrer Lage."));
check("d3 kein Artikeltitel im HTML", !dHtml.includes("RADARARTIKEL-J"));

// e) Aufgeklappt: Duplikate bleiben auch dann draußen, Zeile bleibt sichtbar.
api.setBriefing({
  currentRadarState: radarState([
    article("K", "lage-7", "RADARARTIKEL-K", ["party"]),
    article("L", "radar-only-5", "RADARARTIKEL-L", ["media"])
  ]),
  lageBriefing: { vorgaenge: [lageCard("lage-7")] }
});
api.setSignalsExpanded(true);
const eHtml = api.render();
check("e1 aufgeklappt bleibt das Lagethema draußen", !eHtml.includes("RADARARTIKEL-K"));
check("e2 aufgeklappt bleibt der uebrige Artikel sichtbar", eHtml.includes("RADARARTIKEL-L"));
check("e3 aufgeklappt bleibt die Hinweiszeile sichtbar",
  eHtml.includes("1 Thema steht in Ihrer Lage."));
api.setSignalsExpanded(false);

// f) Zaehler und Kartenbudget zaehlen die ausgeblendeten Artikel NICHT mit.
api.setBriefing({
  currentRadarState: radarState([
    article("M1", "lage-8", "RADARARTIKEL-M1", ["party"]),
    article("M2", "lage-9", "RADARARTIKEL-M2", ["party"]),
    article("N1", "radar-only-6", "RADARARTIKEL-N1", ["media"]),
    article("N2", "radar-only-7", "RADARARTIKEL-N2", ["media"]),
    article("N3", "radar-only-8", "RADARARTIKEL-N3", ["media"]),
    article("N4", "radar-only-9", "RADARARTIKEL-N4", ["media"])
  ]),
  lageBriefing: { vorgaenge: [lageCard("lage-8"), lageCard("lage-9")] }
});
const fHtml = api.render();
check("f1 Alle-Signale-Zaehler nennt nur die verbleibenden 4",
  fHtml.includes("Alle Hinweise anzeigen (4)") && !fHtml.includes("Alle Hinweise anzeigen (6)"));

console.log(`\n${passed}/${passed + failed} Radar-ohne-Doppelung-Assertions erfolgreich.`);
if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exitCode = 1; }
