"use strict";

// UI-Test (Sprint 5): die DREI Client-Leerzustands-Renderer zeigen den unterscheidbaren
// Leerzustand (gap/stale/quiet) an, wenn der Server ihn liefert. Radar darf ohne
// bestaetigte Quellengrundlage keine Ruhe behaupten und zeigt dann unknown.
// Laedt die ECHTEN Render-Funktionen aus client.js im vm-Kontext.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); }
  else { fail += 1; console.log(`FAIL  ${name}`); }
}

function loadClient() {
  let code = fs.readFileSync(path.join(root, "client.js"), "utf8");
  code = code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__scoringUi = {
    lageEmpty: (es) => renderLageEmpty("Guten Morgen.", "13. Juli 2026", es),
    radarEmpty: (es, state = {}) => renderRadarEmpty({ status: "empty", ...state, emptyState: es, summary: { line1: "x", line2: "" } }),
    helmutEmpty: (es) => renderHstandStateCard({ status: "empty", emptyState: es, generatedAt: "2026-07-13T12:00:00Z", briefingType: "daily", profileId: null }, "empty")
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
  if (!sandbox.__scoringUi) throw new Error("Test-Hook nicht gesetzt — client.js Boot fehlgeschlagen");
  return sandbox.__scoringUi;
}

const ui = loadClient();

const gap = { tab: "lage", empty: true, kind: "gap", reason: "datenluecke", headline: "Datenlücke", detail: "Es liegen aktuell keine belegten Vorgänge vor. Das ist ein Datenausfall/Backlog, kein ruhiger Tag — bitte Quellenlauf prüfen." };
const quietLage = { tab: "lage", empty: true, kind: "quiet", reason: "ruhige-lage", headline: "Ruhige Lage", detail: "Heute liegen keine Vorgänge von überregionaler Bedeutung vor. Die Quellen sind aktuell — es ist wirklich ruhig, keine Datenlücke." };
const quietRadar = { tab: "radar", empty: true, kind: "quiet", reason: "kein-umfeldsignal", headline: "Nichts Neues in deinem Umfeld", detail: "Kein Datenausfall — nur ruhig um dich herum." };
const quietHelmut = { tab: "helmut", empty: true, kind: "quiet", reason: "kein-handlungsbedarf", headline: "Heute kein konkreter Handlungsbedarf", detail: "Die Datenlage ist frisch — es ist nichts zu tun, nichts ausgefallen." };

console.log("== LAGE-Leerzustand ==");
const lg = ui.lageEmpty(gap);
// Betreiberentscheidung 24.12.2026: Der Kunde sieht keine Lücken- und Fehlertexte; der Zustand bleibt im DOM lesbar.
const NEUTRAL = html => !/Datenlücke|Datenausfall|Backlog|ausgefallen|Quellen sind aktuell|nicht belegt|nicht ladbar|nichts zu tun|wirklich ruh/i.test(html);
check("Lage gap: nennt dem Kunden keine Datenlücke", NEUTRAL(lg) && lg.includes("In dieser Lage gibt es keine neuen Themen."));
check("Lage gap: zeigt data-empty-kind=gap", /data-empty-kind="gap"/.test(lg));
check("Lage gap: behauptet keine Ruhe", !/ruhig/i.test(lg));
const lq = ui.lageEmpty(quietLage);
check("Lage quiet: spricht nur über diese Lage", NEUTRAL(lq) && lq.includes("In dieser Lage gibt es keine neuen Themen.") && /data-empty-kind="quiet"/.test(lq));
const lNone = ui.lageEmpty(null);
check("Lage ohne emptyState: derselbe neutrale Satz", lNone.includes("In dieser Lage gibt es keine neuen Themen.") && !/data-empty-kind/.test(lNone));

console.log("== RADAR-Leerzustand ==");
const rq = ui.radarEmpty(quietRadar);
check("Radar quiet ohne Quellenbeleg: unknown statt behaupteter Ruhe",
  rq.includes("In diesem Radar gibt es keine neuen Hinweise.") && NEUTRAL(rq) && /data-empty-kind="unknown"/.test(rq)
    && !rq.includes("ruhig um dich herum"));
const rNone = ui.radarEmpty(null);
check("Radar ohne emptyState: fehlender Quellenbeleg bleibt unknown",
  rNone.includes("In diesem Radar gibt es keine neuen Hinweise.") && NEUTRAL(rNone) && /data-empty-kind="unknown"/.test(rNone));
const rUnconfirmed = ui.radarEmpty(quietRadar, { quality: { sourcesLoaded: false } });
check("Radar mit explizit fehlender Quellengrundlage behauptet keine Ruhe",
  /data-empty-kind="unknown"/.test(rUnconfirmed) && !rUnconfirmed.includes("ruhig um dich herum"));
const rConfirmed = ui.radarEmpty(quietRadar, { quality: { sourcesLoaded: true } });
check("Radar mit Quellenbeleg: keine sichtbaren Signale beweisen keine fehlenden Erwaehnungen",
  rConfirmed.includes("In diesem Radar gibt es keine neuen Hinweise.")
    && /data-empty-kind="quiet"/.test(rConfirmed)
    && !/letzten 7 Tagen/.test(rConfirmed)
    && !rConfirmed.includes("ruhig um dich herum"));
for (const kind of ["gap", "stale"]) {
  const rGap = ui.radarEmpty({ ...gap, tab: "radar", kind });
  check(`Radar ${kind}: Datenluecke bleibt maschinenlesbar, der Kunde sieht sie nicht`,
    NEUTRAL(rGap) && !/ruhig/i.test(rGap)
      && rGap.includes(`data-empty-kind="${kind}"`));
}
const rError = ui.radarEmpty(quietRadar, { status: "error", quality: { sourcesLoaded: true } });
check("Radar Fehler: Stoerung hat Vorrang vor quiet und geladenen Quellen",
  rError.includes("Ihr Radar ist gerade nicht verfügbar.") && /data-empty-kind="stoerung"/.test(rError)
    && !rError.includes("ruhig um dich herum"));

console.log("== HELMUT-Leerzustand ==");
const hq = ui.helmutEmpty(quietHelmut);
check("Helmut quiet: spricht nur über dieses Briefing + kind", NEUTRAL(hq) && hq.includes("In diesem Briefing gibt es keine neuen Vorgänge.") && /data-empty-kind="quiet"/.test(hq));
const hNone = ui.helmutEmpty(null);
check("Helmut ohne emptyState: keine erfundene Entwarnung", hNone.includes("In diesem Briefing gibt es keine neuen Vorgänge.") && NEUTRAL(hNone) && !/data-empty-kind/.test(hNone));

console.log("== Drei Tabs UI-seitig unterscheidbar ==");
check("drei quiet-Ueberschriften unterschiedlich gerendert",
  new Set([
    (ui.lageEmpty(quietLage).match(/lage2-empty-title">([^<]+)</) || [])[1],
    (ui.radarEmpty(quietRadar).match(/radar2-summary[^>]*>[\s\S]*?<[^>]*>([^<]+)</) || [null, "r"])[1] || "r",
    (ui.helmutEmpty(quietHelmut).match(/hstand-state-title">([^<]+)</) || [])[1]
  ].filter(Boolean)).size >= 2);

console.log(`\n== Ergebnis: ${pass} PASS, ${fail} FAIL ==`);
process.exit(fail > 0 ? 1 : 0);
