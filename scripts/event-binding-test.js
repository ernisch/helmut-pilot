"use strict";

// Guard gegen Event-Doppelbindung (Audit-Fix 2026-07).
// FRÜHERER FEHLER: render() ruft bindActions() bereits selbst auf; zusätzliche
// "render(); bindActions();"-Paare hängten allen NICHT ersetzten Elementen
// (Burger-Menü, Navigation, Aufklapper, Feedback-POSTs) einen weiteren Listener
// an — Aktionen feuerten doppelt/n-fach, Navigation wirkte tot.
// JETZT: nach render() gibt es kein zweites bindActions(). Der Karussell-Teilpatch
// (patchCarousel/bindCarousel/bindDeckDecide) hatte kein Ziel mehr im DOM und ist
// samt seiner Prüfungen entfernt (31.12.2026).
//
// Teil A: strukturelle Verbote im Quelltext (verhindert Rückfall).
// Teil B: client.js lädt im vm, und das globale bindActions() bindet tatsächlich.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "client.js"), "utf8");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

// ── Teil A: Struktur ────────────────────────────────────────────────────────
check("Kein 'render(); bindActions();' mehr (render bindet selbst)",
  !/render\(\);\s*bindActions\(\);/.test(source));
check("bindDetailOpen existiert genau einmal als gescopte Funktion",
  (source.match(/function bindDetailOpen\(/g) || []).length === 1);
check("bindActions nutzt bindDetailOpen(app) statt eigener data-detail-Schleife",
  source.includes("bindDetailOpen(app);"));

// ── Teil B: Laden und Binden im vm ──────────────────────────────────────────
function countingNode(tag) {
  const counts = Object.create(null);
  return {
    __listenerCounts: counts, tagName: tag || "DIV",
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    style: {}, dataset: {},
    addEventListener(type) { counts[type] = (counts[type] || 0) + 1; },
    removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [], appendChild() {},
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    focus() {}, blur() {}, click() {}, closest: () => null, contains: () => false,
    insertAdjacentHTML() {}, scrollIntoView() {}, getBoundingClientRect: () => ({ top: 0, left: 0 }),
    set innerHTML(_v) {}, get innerHTML() { return ""; }, textContent: "", value: "", offsetParent: null
  };
}

// App-Stub: liefert pro Selektor STABILE Knoten (simuliert persistentes DOM).
function makeDom() {
  const outside = new Map(); // Selektor -> [Knoten]
  const app = {
    ...countingNode("MAIN"),
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      if (!outside.has(sel)) outside.set(sel, [countingNode("BUTTON")]);
      return outside.get(sel);
    }
  };
  return { app, outside };
}

function loadClient(dom) {
  let code = source.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__ebTest = {
  bindAll: () => bindActions()
};`;
  const noop = () => {};
  const storage = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop };
  const doc = {
    // client.js holt sein Wurzelelement über document.querySelector("#app")
    // (client.js:147) — der Test injiziert hier den zählenden App-Stub.
    querySelector: (sel) => (sel === "#app" ? dom.app : countingNode()),
    querySelectorAll: () => [],
    getElementById: (id) => (id === "app" ? dom.app : countingNode()),
    createElement: () => countingNode(), createDocumentFragment: () => countingNode(),
    body: countingNode("BODY"), documentElement: countingNode("HTML"),
    addEventListener: noop, removeEventListener: noop,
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
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    __testApp: dom.app
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  sandbox.window.addEventListener = noop; sandbox.window.removeEventListener = noop; sandbox.window.scrollTo = noop;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "client.js" });
  return sandbox.__ebTest;
}

const dom = makeDom();
const api = loadClient(dom);
check("client.js lädt im vm (Binding-Hook gesetzt)", Boolean(api && api.bindAll));

function totalOutsideListeners() {
  let sum = 0;
  for (const nodes of dom.outside.values()) for (const n of nodes) {
    for (const k of Object.keys(n.__listenerCounts)) sum += n.__listenerCounts[k];
  }
  return sum;
}

// Einmal global binden (wie render() es tut).
api.bindAll();
const afterFirstBind = totalOutsideListeners();
check("Globales bindActions bindet Außen-Elemente (Basiszustand > 0)", afterFirstBind > 0, `sum=${afterFirstBind}`);

console.log(`\n${passed} PASS, ${failed} FAIL`);
process.exit(failed ? 1 : 0);
