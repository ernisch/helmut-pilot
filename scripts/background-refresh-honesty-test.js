"use strict";

// Echter App-Start und Refresh mit synthetischen Antworten. Alte gespeicherte
// Startdaten werden gelöscht, während die Anzeige auf die Serverantwort wartet.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.join(__dirname, "..");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

const clientSource = fs.readFileSync(path.join(root, "client.js"), "utf8");
const cachePrefix = "helmut:lastStartPayload:v3:";
const mandateA = "test-politician-one";
const mandateB = "test-politician-two";
const keyFor = (id, mode = "live") => `${cachePrefix}${id}:${mode}`;
const payloadFor = id => ({ profile: { id, fullName: id }, briefing: { items: [] } });
const okResponse = payload => ({ ok: true, status: 200, json: async () => payload });
const flush = () => new Promise(resolve => setImmediate(resolve));

// ── Struktur-Guards ──────────────────────────────────────────────────────────
check("Quelle: unehrliche Meldung 'Helmut aktualisiert im Hintergrund' ist entfernt",
  !clientSource.includes("Helmut aktualisiert im Hintergrund"));

// ── Funktionaler Test im vm (echtes loadBriefing) ────────────────────────────
function loadClient() {
  let code = clientSource.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `
    var sessionResponse = null, toasts = [], renders = [], parliamentReads = 0;
    globalThis.__bg = {
      run: (opts) => loadBriefing(opts),
      switchTo: (id) => switchPolitician(id),
      logout: () => logout(),
      parliamentReads: () => parliamentReads,
      toasts: () => toasts.slice(),
      renders: () => renders.slice(),
      current: () => profile?.id || null,
      setSession: (session) => { sessionResponse = session; },
      setFetch: (fn) => { fetchWithTimeout = fn; },
      stub: () => {
        showToast = (m) => { toasts.push(String(m)); };
        fetchAuthState = async () => sessionResponse;
        restorePersistedView = () => {};
        render = () => { renders.push(profile?.id || null); };
        ensureViewData = async () => {};
        loadParliament = async () => { parliamentReads++; };
      }
    };`;

  const noop = () => {};
  const fakeNode = () => ({ classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, style: {}, dataset: {},
    addEventListener: noop, removeEventListener: noop, querySelector: () => null, querySelectorAll: () => [], appendChild: noop,
    setAttribute: noop, getAttribute: () => null, removeAttribute: noop, focus: noop, blur: noop, click: noop, closest: () => null,
    contains: () => false, insertAdjacentHTML: noop, scrollIntoView: noop, getBoundingClientRect: () => ({ top: 0, left: 0 }),
    set innerHTML(_v) {}, get innerHTML() { return ""; }, textContent: "", value: "", offsetParent: null });
  const contents = new Map(), cacheCalls = [], transport = [];
  function record(operation, key) {
    if (key.startsWith(cachePrefix)) cacheCalls.push([operation, key]);
  }
  const storage = {
    get length() { return contents.size; },
    key: index => [...contents.keys()][index],
    getItem: key => { record("read", key); return contents.get(key) ?? null; },
    setItem: (key, value) => { record("save", key); contents.set(key, value); },
    removeItem: key => { record("delete", key); contents.delete(key); }
  };
  const location = new URL(`http://localhost/?politicianId=${mandateA}`);
  const sandbox = {
    console: { ...console, error: noop }, AbortController, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, RegExp, Set, Map, Promise,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, URL, URLSearchParams,
    setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop, queueMicrotask: (f) => Promise.resolve().then(f),
    document: { querySelector: () => fakeNode(), querySelectorAll: () => [], getElementById: () => fakeNode(),
      createElement: () => fakeNode(), createDocumentFragment: () => fakeNode(), body: fakeNode(), documentElement: fakeNode(),
      addEventListener: noop, removeEventListener: noop, cookie: "", visibilityState: "visible", hidden: false },
    navigator: { userAgent: "node-test", language: "de-DE", onLine: true, sendBeacon: noop },
    localStorage: storage, sessionStorage: { getItem: () => null, setItem: noop },
    location,
    history: { replaceState: (_state, _title, url) => { location.href = url; } },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }),
    fetch: async (url, opts) => {
      if (url !== "/api/auth/logout" || opts?.method !== "POST") throw new Error("no-net-in-test");
      transport.push(url);
      return okResponse({});
    },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    performance: { now: () => 0 },
    atob: (s) => Buffer.from(s, "base64").toString("binary"),
    btoa: (s) => Buffer.from(s, "binary").toString("base64")
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  sandbox.window.addEventListener = noop; sandbox.window.removeEventListener = noop; sandbox.window.scrollTo = noop;
  location.reload = noop;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "client.js" });
  if (!sandbox.__bg) throw new Error("Test-Hook nicht gesetzt — client.js Boot fehlgeschlagen");
  sandbox.__bg.stub();
  return { ...sandbox.__bg, contents, cacheCalls, transport, location };
}

(async () => {
  const bg = loadClient();
  const oldKey = keyFor(mandateA);
  bg.contents.set(oldKey, JSON.stringify(payloadFor(mandateB)));
  let reply, timeout;
  bg.setFetch((_url, _options, limit) => {
    timeout = limit;
    return new Promise(resolve => { reply = resolve; });
  });
  const start = bg.run({ readOnly: true });
  await flush();
  check("Kaltstart löscht den Altschlüssel vor der Serverantwort und rendert ihn nicht",
    !bg.contents.has(oldKey) && bg.renders().length === 0 && bg.current() === null);
  reply(okResponse(payloadFor(mandateA)));
  check("Serverbestätigter Start rendert das richtige Mandat und behält die 25-Sekunden-Frist",
    await start === true && bg.current() === mandateA && bg.renders().join() === mandateA && timeout === 25000);
  const counts = Object.fromEntries(["read", "save", "delete"].map(operation =>
    [operation, bg.cacheCalls.filter(([type]) => type === operation).length]));
  check("Gleicher Altschlüssel: ein Löschen, kein Lesen oder Speichern",
    counts.delete === 1 && counts.read === 0 && counts.save === 0, JSON.stringify(counts));
  check("Read-only-Start lädt kein Parlament nach", bg.parliamentReads() === 0);

  const firstView = bg.renders().length;
  for (const [label, fetch] of [
    ["Transportfehler", async () => { throw new Error("offline"); }],
    ["HTTP 500", async () => ({ ok: false, status: 500 })],
    ["Abbruch", async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }],
    ["ungültiges JSON", async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("synthetisch"); } })]
  ]) {
    bg.setFetch(fetch);
    let rejected = false;
    try { await bg.run(); } catch { rejected = true; }
    check(`Refresh bei ${label} lässt die bisherige Ansicht stehen und meldet keinen Hintergrundfortschritt`,
      rejected && bg.current() === mandateA && bg.renders().length === firstView && bg.toasts().length === 0);
  }
  bg.setFetch(async () => okResponse(payloadFor(mandateA)));
  check("Nach Refresh-Fehler rendert ein späterer bestätigter Abruf", await bg.run() === true && bg.renders().length === firstView + 1);

  const failedStart = loadClient();
  failedStart.contents.set(oldKey, "alter Startstand");
  failedStart.setFetch(async () => { throw new Error("offline"); });
  await failedStart.run();
  check("Fehlgeschlagener Kaltstart löscht den Altschlüssel und übernimmt keinen Stand",
    !failedStart.contents.has(oldKey) && failedStart.renders().length === 0 && failedStart.current() === null);

  for (const [label, payload, resolvedKey] of [
    ["anderem Mandat", payloadFor(mandateB), keyFor(mandateB)],
    ["serverseitiger Vorschau", { ...payloadFor(mandateA), briefing: { items: [], previewMode: true } }, keyFor(mandateA, "preview")]
  ]) {
    const next = loadClient();
    next.contents.set(oldKey, "alter Startstand");
    next.contents.set(resolvedKey, "anderer alter Startstand");
    next.setFetch(async () => okResponse(payload));
    await next.run({ readOnly: true });
    check(`Start mit ${label} löscht beide Altschlüssel gezielt`,
      !next.contents.has(oldKey) && !next.contents.has(resolvedKey)
      && JSON.stringify(next.cacheCalls) === JSON.stringify([["delete", oldKey], ["delete", resolvedKey]])
      && next.current() === payload.profile.id);
  }

  let oldRefresh;
  bg.setSession({ authenticated: true, user: { role: "referent" },
    allowedPoliticians: [mandateA, mandateB], profiles: [{ id: mandateA }, { id: mandateB }] });
  bg.setFetch(url => url.includes(mandateB) ? okResponse(payloadFor(mandateB))
    : new Promise(resolve => { oldRefresh = resolve; }));
  const pending = bg.run();
  await flush();
  await bg.switchTo(mandateB);
  const beforeLateReply = bg.renders().length;
  oldRefresh(okResponse(payloadFor(mandateA)));
  await pending;
  check("Mandatswechsel: verspätete Antwort des alten Refreshs bleibt verworfen",
    bg.current() === mandateB && bg.renders().length === beforeLateReply);

  for (const logout of [false, true]) {
    const privateApp = loadClient();
    privateApp.setFetch(async () => okResponse(payloadFor(mandateA)));
    await privateApp.run();
    const privateKeys = [oldKey, keyFor(mandateB, "preview"), `helmut:officeDrafts:v2:${mandateA}`];
    for (const key of privateKeys) privateApp.contents.set(key, "synthetischer Altstand");
    privateApp.contents.set("helmut:theme", "dark");
    if (logout) await privateApp.logout();
    else {
      privateApp.setSession({ authenticated: false });
      await privateApp.run();
    }
    check(`${logout ? "Logout" : "Sitzungsverlust"} räumt private Schlüssel und Laufzeitstand auf`,
      privateApp.current() === null && privateKeys.every(key => !privateApp.contents.has(key))
      && privateApp.contents.get("helmut:theme") === "dark"
      && privateApp.transport.length === Number(logout));
  }

  console.log(`\n${passed}/${passed + failed} Hintergrund-Refresh-Ehrlichkeit-Assertions erfolgreich.`);
  if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exit(1); }
})().catch((e) => { console.error("TESTFEHLER", e); process.exit(1); });
