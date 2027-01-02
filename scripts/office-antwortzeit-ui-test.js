"use strict";

// Echte Clientfunktionen, ausschliesslich synthetische Fetch-Antworten und eine
// virtuelle Uhr. Kein Browser, Server, Datenbankzugriff oder bezahlter Modellcall.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../client.js"), "utf8");
function clientFunction(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, "m"));
  assert(start >= 0, `Echte Clientfunktion fehlt: ${name}`);
  const end = source.indexOf("\n}", start);
  assert(end > start, `Funktionsende fehlt: ${name}`);
  return source.slice(start, end + 2);
}
const functions = ["loadBriefing", "fetchAuthState", "resolveAllowedActiveId", "userRole",
  "ladeFehlendenRadarzusatz", "radarKartenSchluessel", "ensureViewData", "radarVerarbeitungHeute",
  "privateAccessContext", "privateAccessIsCurrent", "privateAccessChanged",
  "isPrivateApi", "assertPrivateMutationAllowed", "bindPrivateResponseBody", "guardPrivateResponse",
  "fetchWithTimeout", "prepareRequestOptions", "needsCsrfToken", "getCsrfToken",
  "decisionEntityId", "isValidDraft", "generateStatementWithBackend", "officeDraftCacheKey",
  "officeDraftKey", "officeDraftProfileContext", "officeDraftBinding", "officeDraftEntryBinding", "officeDraftEntry", "loadOfficeDraftCache",
  "uiOfficeSelection", "draftProvenanceLabel", "officeCardStatus", "officeDraftFailure", "officePruefpause", "renderOfficeDraftDetail",
  "officeCreationReady", "confirmOfficeDraftForegroundAccess", "recheckOfficeDraftOnForeground",
  "generateSelectedOfficeDraft", "shareOfficeDraft", "kiMerkmal", "mitKiHinweis"];
const currentCode = functions.map(clientFunction).join("\n");
const officeTimeout = /},\s*options\.office\s*===\s*true\s*\?\s*60000\s*:\s*12000\s*\);/;
assert(officeTimeout.test(clientFunction("generateStatementWithBackend")), "Buero erwartet ausdruecklich 60s, andere Kommunikation weiterhin 12s");
// Negativkontrolle: Nur im VM-Quelltext zur alten 12s-Standardeinstellung
// zurueckkehren. Die Produktdatei wird weder geaendert noch neu geschrieben.
const baselineCode = currentCode.replace(officeTimeout, "});");
const foregroundStart = source.indexOf("// Live-Flow (Block 5): Bei RÜCKKEHR");
const foregroundEnd = source.indexOf("function renderStartFailure", foregroundStart);
assert(foregroundStart >= 0 && foregroundEnd > foregroundStart, "Echter Foreground-Handler fehlt");
const flush = () => new Promise(resolve => setImmediate(resolve));
const TEXT = "Synthetischer quellengebundener Bueroauftrag, nur fuer diese Offlinepruefung.";

function fixture(latencyMs, baseline = false) {
  const origin = Date.parse("2026-11-11T08:00:00.000Z");
  let elapsed = 0, timerId = 0, timers = [], completed = 0;
  const requests = [], saved = [], shared = [], copied = [], views = [], radarViews = [];
  const decision = { id: "rec-offline", vorgangId: "vorgang-offline", knowledgeObjectId: "ko-offline",
    title: "Synthetischer Anlass", decision: "Beobachten",
    bueroQuellenbindung: "a".repeat(64),
    sources: [{ url: "https://example.test/original", summary: "Synthetischer Originalauszug fuer diesen Anlass." }] };
  const format = { id: "intern", label: "Bueroauftrag", channel: "internal_line" };
  const schedule = (callback, delay) => {
    const id = ++timerId; timers.push({ id, at: elapsed + Number(delay), callback }); return id;
  };
  class VirtualDate extends Date {
    constructor(...args) { super(...(args.length ? args : [origin + elapsed])); }
    static now() { return origin + elapsed; }
  }
  const response = payload => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }),
    json: async () => structuredClone(payload), clone() { return response(payload); } });
  const stalledBodyResponse = (payload, signal) => {
    const base = response(payload);
    base.json = () => new Promise((resolve, reject) => {
      // Ohne Abortsignal bleibt der haengende Antwortkoerper unbegrenzt offen;
      // nur ein bis nach der JSON-Auswertung aktiver AbortController beendet ihn.
      if (!signal) return;
      const fail = () => {
        const error = new Error("Antwortkoerper abgebrochen");
        error.name = "AbortError";
        reject(error);
      };
      if (signal?.aborted) { fail(); return; }
      signal?.addEventListener?.("abort", fail, { once: true });
    });
    return base;
  };
  const authUser = { id: "synthetischer-nutzer", role: "abgeordneter", politicianId: "tenant-offline" };
  const session = { authenticated: true, user: authUser, allowedPoliticians: ["tenant-offline"] };
  const visibilityListeners = [];
  const s = { URL, URLSearchParams, Headers, AbortController, Intl, Date: VirtualDate, Promise, Error, Proxy, Reflect, Set, Map,
    JSON, String, Number, Boolean, Array, Object, console,
    privateAccess: true, privateAccessGeneration: 1, mandateSwitchPending: false,
    activePoliticianId: "tenant-offline", profile: { id: "tenant-offline", communicationStyle: "sachlich" },
    briefing: { generatedAt: "2026-11-11T06:00:00.000Z" }, authState: session, currentUser: authUser,
    sessionResponse: session, sessionDelay: 0, sessionError: null,
    briefingRefreshing: false, lastBriefingLoadAt: origin - 61000, foregroundRefreshMinMs: 60000,
    profileEditorSaving: false, profileEditorHasChanges: () => false,
    sanitizePoliticianId: id => id, lastKnownPoliticianId: () => s.activePoliticianId,
    isPreviewModeParam: () => false,
    appStartCacheKey: () => "synthetischer-altschlüssel", clearCachedStartPayload: () => "synthetischer-altschlüssel",
    // Synthetischer Startstand, derselbe Profil-/Belegstand bei jeder Antwort.
    applyStartPayload: ({ profile, briefing }) => {
      s.profile = profile; s.briefing = briefing;
      if (s.startDecisions) s.decisions = s.startDecisions;
    },
    clearPrivateMandateState: () => {
      s.profile = null; s.briefing = null; s.decisions = [];
      s.officeDrafts = {}; s.officeDraftErrors = {}; s.officeDraftErrorBindings = {};
      s.officeDraftsGenerating = false; s.officeDraftGeneratingKey = ""; s.officeShareFallbackKey = "";
      s.selectedOfficeDraft = null; s.officeBriefingTarget = null; s.officeFormatTarget = null;
      s.officeTopicPool = []; s.officeTopicsExpanded = false;
    },
    restorePersistedView: () => {}, isProfileEditorView: () => false,
    radarTagesabruf: null, radarResponse: null,
    rerenderRadar: () => radarViews.push(s.briefing.currentRadarState),
    document: { visibilityState: "visible", addEventListener: (type, fn) => {
      if (type === "visibilitychange") visibilityListeners.push(fn);
    } },
    selectedCommunicationChannel: "press", csrfTokenPromise: null, csrfTokenGeneration: -1,
    csrfStall: false, csrfBodyStall: false, startBodyStall: false, startDecisions: null,
    previewMode: false, currentView: "office-detail", decisions: [decision],
    selectedOfficeDraft: { decision, format, text: "" }, officeDrafts: {}, officeDraftErrors: {}, officeDraftErrorBindings: {}, officePruefausfall: { zahl: 0, seit: 0 },
    officeDraftsGenerating: false, officeDraftForegroundCheck: null, officeDraftGeneratingKey: "", officeShareFallbackKey: "",
    window: { location: { href: "https://app.example.test/", search: "" }, setTimeout: schedule,
      clearTimeout: id => { timers = timers.filter(timer => timer.id !== id); } },
    localStorage: { getItem: () => null, setItem: (key, value) => saved.push({ key, value }) },
    navigator: { share: async value => { shared.push(value); } },
    copyText: async text => copied.push(text), showToast: () => {},
    apiScopeQuery: () => `politicianId=${s.activePoliticianId}`,
    officeDecisions: () => s.decisions, activeOfficeFormats: () => [format],
    recommendedOfficeFormat: () => ({ format, reason: "Synthetischer Pruefauftrag" }),
    officeDraftSources: d => d.sources || [], renderOfficeDraftSources: () => "",
    sourceHref: source => source.url,
    uiIcon: () => "", escapeHtml: value => String(value), escapeAttribute: value => String(value),
    communicationError: null,
    fetch: (url, options = {}) => {
      const requestUrl = new URL(url, s.window.location.href);
      const pathname = requestUrl.pathname;
      const method = options.method || "GET"; requests.push({ pathname, method, mandateId: requestUrl.searchParams.get("politicianId") });
      if (pathname === "/api/security/csrf" && method === "GET") {
        if (s.csrfStall) return new Promise(() => {});
        if (s.csrfBodyStall) return Promise.resolve(stalledBodyResponse({ token: "offline-csrf" }, options.signal));
        return Promise.resolve(response({ token: "offline-csrf" }));
      }
      if (pathname === "/api/auth/session" && method === "GET") {
        assert.equal(options.cache, "no-store");
        const session = structuredClone(s.sessionResponse);
        const error = s.sessionError;
        const reply = (resolve, reject) => {
          if (error) reject(error);
          else if (session === null) resolve({ ...response(""), headers: new Headers({ "content-type": "text/html" }) });
          else resolve(response(session));
        };
        if (s.sessionDelay) return new Promise((resolve, reject) => schedule(() => reply(resolve, reject), s.sessionDelay));
        return new Promise(reply);
      }
      if (pathname === "/api/app/start" && method === "GET") {
        if (s.startBodyStall) {
          return Promise.resolve(stalledBodyResponse({ profile: s.startProfile || s.profile, briefing: s.briefing }, options.signal));
        }
        return Promise.resolve(response({ profile: s.startProfile || s.profile, briefing: s.briefing }));
      }
      if (pathname === "/api/radar/archive" && method === "GET") {
        assert.equal(requestUrl.searchParams.get("aktuell"), "1");
        assert.equal(requestUrl.searchParams.get("politicianId"), s.activePoliticianId);
        return Promise.resolve(response({ currentRadarState: s.radarResponse }));
      }
      assert.equal(pathname, "/api/communication/generate", "Kein ungemockter Netzwerkweg");
      assert.equal(method, "POST");
      if (JSON.parse(options.body).office) assert.equal(JSON.parse(options.body).userInitiated, true);
      assert.equal(options.headers.get("X-CSRF-Token"), "offline-csrf");
      const error = s.communicationError;
      return new Promise((resolve, reject) => schedule(() => { ++completed;
        if (error) reject(error);
        else resolve(response({ aiEnabled: true, degraded: false, text: TEXT, channel: format.channel,
          bueroQuellenbindung: decision.bueroQuellenbindung }));
      }, latencyMs));
    }
  };
  // Nur der Renderadapter ist reduziert: dieselbe echte Cacheauswahl und echte
  // Detailfunktion zeigen den vom asynchronen Generator erreichten Zustand.
  s.render = () => {
    if (s.selectedOfficeDraft) s.selectedOfficeDraft = s.uiOfficeSelection(s.selectedOfficeDraft.decision, s.selectedOfficeDraft.format);
    views.push(s.renderOfficeDraftDetail());
  };
  const showAccessState = state => {
    s.privateAccess = false; ++s.privateAccessGeneration;
    s.selectedOfficeDraft = null; s.officeDrafts = {}; s.officeDraftsGenerating = false;
    views.push(state);
  };
  s.invalidatePrivateAccess = () => {
    showAccessState("Zugriff zurückgesetzt");
    s.activePoliticianId = ""; s.currentUser = null; s.profile = null; s.decisions = [];
  };
  s.renderLogin = () => showAccessState("Anmeldung");
  s.renderPilotAccess = () => showAccessState("Pilotzugang");
  s.renderNoMandateState = () => showAccessState("Kein Mandat");
  s.renderStartFailure = () => showAccessState("Sitzungsprüfung fehlgeschlagen");
  vm.createContext(s); vm.runInContext(baseline ? baselineCode : currentCode, s, { filename: "client.js:office-antwortzeit" });
  vm.runInContext(source.slice(foregroundStart, foregroundEnd), s, { filename: "client.js:visibilitychange" });
  return { s, decision, format, requests, saved, shared, copied, views, radarViews,
    postCount: () => requests.filter(r => r.method === "POST").length,
    completed: () => completed,
    returnToTab() {
      for (const state of ["hidden", "visible"]) {
        s.document.visibilityState = state;
        for (const listener of visibilityListeners) listener();
      }
    },
    async start() { const pending = s.generateSelectedOfficeDraft({ userInitiated: true }); await flush(); return { pending }; },
    async advance(to) {
      assert(to >= elapsed, "Virtuelle Zeit laeuft nur vorwaerts");
      await flush();
      while (timers.some(timer => timer.at <= to)) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const timer = timers.shift(); elapsed = timer.at; timer.callback(); await flush();
      }
      elapsed = to; await flush();
    }
  };
}
function noPublishedDraft(f) {
  assert.equal(Object.keys(f.s.officeDrafts).length, 0);
  assert.equal(f.saved.length, 0);
  assert(!f.views.some(html => html.includes("data-office-share") || html.includes("Von KI erstellt")));
  assert.equal(f.shared.length, 0); assert.equal(f.copied.length, 0);
}
let passed = 0;
async function test(name, body) { await body(); ++passed; console.log(`PASS ${name}`); }
(async () => {
  await test("Auswahl, Rendern und ein impliziter Aufruf starten keinen kostenpflichtigen Entwurf", async () => {
    const f = fixture(3000);
    f.s.render();
    await f.s.generateSelectedOfficeDraft();
    await f.s.generateSelectedOfficeDraft({ userInitiated: false });
    await f.advance(10000);
    assert.equal(f.postCount(), 0); noPublishedDraft(f);
  });
  await test("Briefing-Refresh während laufender Büroerzeugung verwirft den Entwurf nicht", async () => {
    const f = fixture(15000), { pending } = await f.start();
    await f.advance(1000);
    const refresh = f.s.loadBriefing();
    await f.advance(2000);
    assert.equal(f.postCount(), 1);
    assert.equal(f.s.officeDraftsGenerating, true);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Wird vorbereitet");
    await f.advance(15001);
    await Promise.all([pending, refresh]);
    assert.equal(f.s.officeDraftEntry(f.decision, f.format)?.text, TEXT);
    assert.equal(f.saved.length, 1);
    assert.equal(f.postCount(), 1);
    assert.equal(f.s.officeDraftsGenerating, false);
    assert(f.views.at(-1).includes(TEXT));
  });
  await test("Refresh mit Logout im zweiten Tab gibt laufenden Entwurf erst nach Sitzungsprüfung frei", async () => {
    const f = fixture(15000), { pending } = await f.start();
    await f.advance(12000);
    f.s.sessionResponse = { authenticated: false };
    f.s.sessionDelay = 4000;
    const refresh = f.s.loadBriefing();
    await f.advance(15001);
    assert.equal(f.postCount(), 1);
    assert.equal(f.saved.length, 0);
    assert.equal(Object.keys(f.s.officeDrafts).length, 0);
    assert.equal(f.s.officeDraftsGenerating, true);
    assert(f.views.at(-1).includes("wird vorbereitet"));
    await f.advance(16001);
    await Promise.all([pending, refresh]);
    assert.equal(f.views.at(-1), "Anmeldung");
    assert.equal(f.s.officeDraftsGenerating, false);
    noPublishedDraft(f);
    assert.equal(f.postCount(), 1);
  });
  await test("Refresh mit anderem Konto oder anderer Rolle gibt laufenden Entwurf nicht frei", async () => {
    for (const [label, buildSession] of [
      ["Konto", session => ({ ...session, user: { ...session.user, id: "synthetischer-anderer" } })],
      ["Rolle", session => ({ ...session, user: { ...session.user, role: "referent" },
        profiles: [{ id: "tenant-offline" }] })]
    ]) {
      const f = fixture(15000), { pending } = await f.start();
      await f.advance(12000);
      f.s.sessionResponse = buildSession(structuredClone(f.s.sessionResponse));
      f.s.sessionDelay = 4000;
      const refresh = f.s.loadBriefing();
      await f.advance(15001);
      assert.equal(f.saved.length, 0, label);
      assert.equal(Object.keys(f.s.officeDrafts).length, 0, label);
      assert.equal(f.s.officeDraftsGenerating, true, label);
      await f.advance(16001);
      await Promise.all([pending, refresh]);
      assert.equal(f.saved.length, 0, label);
      assert.equal(Object.keys(f.s.officeDrafts).length, 0, label);
      assert.equal(f.s.officeDraftsGenerating, false, label);
      noPublishedDraft(f);
      assert.equal(f.postCount(), 1, label);
    }
  });
  await test("Refresh waehrend Bueroauftrags A uebernimmt Mandat B und gibt B frei", async () => {
    const f = fixture(15000);
    const bDecision = { ...f.decision, id: "rec-offline-b", vorgangId: "vorgang-offline-b",
      knowledgeObjectId: "ko-offline-b", title: "Synthetischer Anlass B" };
    const b = { id: "tenant-b", communicationStyle: "sachlich" };
    const base = structuredClone(f.s.sessionResponse);
    const { pending } = await f.start();
    await f.advance(1000);
    f.s.sessionResponse = { ...base,
      user: { ...base.user, politicianId: b.id },
      allowedPoliticians: [b.id], profiles: [b] };
    f.s.startProfile = b;
    f.s.startDecisions = [bDecision];
    const refresh = f.s.loadBriefing();
    await f.advance(1001);
    assert.equal(f.s.profile?.id, b.id);
    assert.equal(f.s.activePoliticianId, b.id);
    assert.equal(f.s.officeDraftsGenerating, false);
    assert.equal(f.s.selectedOfficeDraft, null);
    assert.equal(f.s.decisions.length, 1);
    assert.equal(f.s.decisions[0].id, bDecision.id);
    await f.advance(15001);
    await Promise.all([pending, refresh]);
    noPublishedDraft(f);
    assert.equal(f.postCount(), 1);
    assert.equal(f.s.officeDraftsGenerating, false);
    f.s.selectedOfficeDraft = f.s.uiOfficeSelection(bDecision, f.format);
    const retry = await f.start();
    await f.advance(30002);
    await retry.pending;
    assert.equal(f.postCount(), 2);
    assert.equal(f.saved.length, 1);
    assert.equal(f.s.officeDraftEntry(bDecision, f.format)?.text, TEXT);
    assert(f.views.at(-1).includes(TEXT));
  });
  await test("Hängender CSRF-Abruf führt nach Frist zu sichtbarem Fehler und keinem POST", async () => {
    const f = fixture(1000);
    f.s.csrfStall = true;
    const { pending } = await f.start();
    await f.advance(12001);
    await pending;
    assert.equal(f.postCount(), 0);
    assert.equal(f.s.officeDraftsGenerating, false);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Erstellung fehlgeschlagen");
    assert(f.views.at(-1).includes("Der Entwurf konnte nicht erstellt werden"));
    assert(f.views.at(-1).includes("data-office-generate"));
    noPublishedDraft(f);
    f.s.csrfStall = false;
    const retry = await f.start();
    await f.advance(13002);
    await retry.pending;
    assert.equal(f.postCount(), 1);
    assert.equal(f.saved.length, 1);
    assert(f.views.at(-1).includes(TEXT));
  });
  await test("Hängender CSRF-Antwortkörper wird nach Frist abgebrochen und erneut versucht", async () => {
    const f = fixture(1000);
    f.s.csrfBodyStall = true;
    const { pending } = await f.start();
    await f.advance(12001);
    let settled = false;
    pending.then(() => { settled = true; }, () => { settled = true; });
    await flush();
    assert.equal(settled, true, "CSRF-Antwortkörper muss nach Ablauf der Frist abbrechen");
    await pending;
    assert.equal(f.postCount(), 0);
    assert.equal(f.s.officeDraftsGenerating, false);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Erstellung fehlgeschlagen");
    assert(f.views.at(-1).includes("Der Entwurf konnte nicht erstellt werden"));
    assert(f.views.at(-1).includes("data-office-generate"));
    noPublishedDraft(f);
    f.s.csrfBodyStall = false;
    const retry = await f.start();
    await f.advance(13002);
    await retry.pending;
    assert.equal(f.postCount(), 1);
    assert.equal(f.saved.length, 1);
    assert(f.views.at(-1).includes(TEXT));
  });
  await test("Hängender App-Start-Antwortkörper blockiert den bezahlten Entwurf nicht dauerhaft", async () => {
    const f = fixture(3000);
    const { pending } = await f.start();
    await f.advance(2000);
    f.s.startBodyStall = true;
    const refresh = f.s.loadBriefing().then(() => null, error => error);
    await f.advance(3000);
    let settled = false;
    pending.then(() => { settled = true; }, () => { settled = true; });
    await flush();
    assert.equal(settled, false);
    assert.equal(f.s.officeDraftsGenerating, true);
    assert.equal(f.saved.length, 0);
    await f.advance(27001);
    await flush();
    assert.equal(settled, true, "App-Start-Frist muss den Antwortkörper nach 25s abbrechen");
    await pending;
    const refreshError = await refresh;
    assert.equal(refreshError?.name, "AbortError");
    assert.equal(f.s.officeDraftsGenerating, false);
    assert.equal(f.saved.length, 1);
    assert.equal(f.s.officeDraftEntry(f.decision, f.format)?.text, TEXT);
    assert.equal(f.postCount(), 1);
    assert(f.views.at(-1).includes(TEXT));
  });
  await test("Negativkontrolle: Alter 12s-Client verwirft die erfolgreiche 15s-Antwort", async () => {
    const f = fixture(15000, true), { pending } = await f.start();
    await f.advance(12001); await pending;
    assert.equal(f.s.officeDraftErrors[f.s.officeDraftKey(f.decision, f.format)], "ki-fehler");
    await f.advance(15001);
    assert.equal(f.completed(), 1); assert.equal(f.postCount(), 1); noPublishedDraft(f);
  });
  for (const latency of [3000, 15000, 59999]) await test(`Bueroerfolg nach ${latency}ms wird genau einmal angezeigt und gespeichert`, async () => {
    const f = fixture(latency), { pending } = await f.start();
    const during = Math.min(12001, latency - 1); await f.advance(during);
    assert.equal(f.postCount(), 1); assert.equal(f.s.officeDraftsGenerating, true);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Wird vorbereitet");
    await f.s.generateSelectedOfficeDraft({ userInitiated: true }); await f.s.generateSelectedOfficeDraft({ userInitiated: true });
    assert.equal(f.postCount(), 1, "Weitere Klicks starten waehrend der Wartezeit keinen zweiten kostenpflichtigen Auftrag");
    await f.advance(latency + 1); await pending;
    assert.equal(f.completed(), 1); assert.equal(f.postCount(), 1);
    assert.equal(f.s.officeDraftEntry(f.decision, f.format).text, TEXT); assert.equal(f.saved.length, 1);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Entwurf bereit");
    assert(f.views.at(-1).includes("data-office-share"));
    await f.s.shareOfficeDraft(); assert.equal(f.shared.length, 1); assert.equal(f.shared[0].text, `${TEXT}\n\nMit KI erstellt (Helmut), bitte prüfen.`);
    await f.s.generateSelectedOfficeDraft({ userInitiated: true });
    assert.equal(f.postCount(), 1, "Vorhandenen Entwurf erneut oeffnen kostet keinen weiteren Auftrag");
  });
  for (const [name, change, expectedView] of [
    ["Logout im zweiten Tab", f => { f.s.sessionResponse = { authenticated: false }; }, "Anmeldung"],
    ["anderes Konto", f => { f.s.sessionResponse = { ...f.s.authState, user: { ...f.s.currentUser, id: "anderes-konto" } }; }, "Anmeldung"],
    ["Mandatsentzug", f => { f.s.sessionResponse = { ...f.s.authState, allowedPoliticians: [] }; }, "Kein Mandat"],
    ["Sitzungsabruf ausgefallen", f => { f.s.sessionError = new Error("synthetisch nicht erreichbar"); }, "Sitzungsprüfung fehlgeschlagen"]
  ]) await test(`Tab-Rückkehr mit ${name} gibt erfolgreiche Altantwort nicht frei`, async () => {
    const f = fixture(15000), { pending } = await f.start();
    await f.advance(13000);
    f.s.sessionDelay = 4000;
    change(f);
    f.returnToTab();
    await f.advance(15001);
    assert.equal(f.completed(), 1);
    noPublishedDraft(f);
    await f.advance(17001); await pending;
    noPublishedDraft(f);
    assert.equal(f.views.at(-1), expectedView);
    assert.equal(f.postCount(), 1);
    assert.equal(f.requests.filter(r => r.pathname === "/api/auth/session").length, 1);
  });
  await test("Zweite Rückkehr während einer offenen Sitzungsprüfung sperrt Altantwort nach Logout", async () => {
    const f = fixture(15000), { pending } = await f.start();
    await f.advance(13000);
    f.s.sessionDelay = 4000;
    f.returnToTab();
    await f.advance(14000);
    f.s.sessionResponse = { authenticated: false };
    f.returnToTab();
    await f.advance(17001);
    noPublishedDraft(f);
    assert.equal(f.requests.filter(r => r.pathname === "/api/auth/session").length, 2);
    await f.advance(21001); await pending;
    noPublishedDraft(f);
    assert.equal(f.views.at(-1), "Anmeldung");
    assert.equal(f.postCount(), 1);
  });
  await test("Entzug von Mandat A lädt verbleibendes Mandat B über den normalen Startpfad", async () => {
    const f = fixture(15000);
    const a = { id: "tenant-offline" }, b = { id: "tenant-b" };
    f.s.currentUser = { ...f.s.currentUser, role: "referent", politicianId: null };
    f.s.authState = { authenticated: true, user: f.s.currentUser, allowedPoliticians: [a.id, b.id], profiles: [a, b] };
    f.s.window.location.search = `?politicianId=${a.id}`;
    const { pending } = await f.start();
    await f.advance(13000);
    f.s.sessionResponse = { ...f.s.authState, allowedPoliticians: [b.id], profiles: [b] };
    f.s.startProfile = b;
    f.returnToTab();
    await f.advance(15001); await pending;
    noPublishedDraft(f);
    assert.equal(f.s.profile?.id, b.id);
    assert.equal(f.s.activePoliticianId, b.id);
    assert.deepEqual(f.requests.filter(r => r.pathname === "/api/app/start").map(r => r.mandateId), [b.id]);
    assert(!f.views.includes("Kein Mandat"));
    assert.equal(f.postCount(), 1);
  });
  await test("Tab-Rückkehr beim laufenden Büroentwurf: ein POST, sichtbare Wartezeit und anschließend der Entwurf", async () => {
    const f = fixture(15000), { pending } = await f.start();
    await f.advance(13000);
    const binding = f.s.officeDraftBinding(f.decision, f.format);
    f.s.sessionDelay = 4000;
    f.returnToTab(); f.returnToTab(); f.returnToTab();
    await flush();
    assert.equal(f.s.officeDraftBinding(f.decision, f.format), binding);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Wird vorbereitet");
    assert(!f.views.at(-1).includes("data-office-generate"));
    const repeated = f.s.generateSelectedOfficeDraft({ userInitiated: true });
    await flush();
    assert.equal(f.postCount(), 1);
    assert.equal(f.requests.filter(r => r.pathname === "/api/auth/session").length, 1);
    await f.advance(15001);
    assert.equal(f.completed(), 1);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Wird vorbereitet");
    noPublishedDraft(f);
    await f.advance(17001);
    noPublishedDraft(f);
    assert.equal(f.requests.filter(r => r.pathname === "/api/auth/session").length, 2);
    await f.advance(21001); await Promise.all([pending, repeated]);
    assert.equal(f.saved.length, 1);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Entwurf bereit");
    assert(f.views.at(-1).includes(TEXT));
    f.returnToTab();
    await f.advance(25002);
    assert.equal(f.requests.filter(r => r.pathname === "/api/app/start").length, 1, "Nächste Rückkehr lädt wieder");
    assert(f.views.at(-1).includes(TEXT));
    assert.equal(f.postCount(), 1);
    assert.equal(f.shared.length + f.copied.length, 0);
  });
  await test("Erneute Tab-Rückkehr nach bestätigter Sitzung erkennt späteren Logout", async () => {
    const f = fixture(15000), { pending } = await f.start();
    await f.advance(1000);
    f.returnToTab();
    await f.advance(2000);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Wird vorbereitet");
    f.s.sessionResponse = { authenticated: false };
    f.returnToTab();
    await f.advance(15001); await pending;
    noPublishedDraft(f);
    assert.equal(f.views.at(-1), "Anmeldung");
    assert.equal(f.requests.filter(r => r.pathname === "/api/auth/session").length, 2);
    assert.equal(f.postCount(), 1);
  });
  for (const [access, staysInRadar] of [[true, true], [false, true], [true, false]]) {
    await test(`Fälliger Radar beim Büroentwurf: Zugriff ${access}, Radar offen ${staysInRadar}`, async () => {
      const f = fixture(15000), { pending } = await f.start();
      const signal = { id: "radar-synthetisch", title: "Neuer synthetischer Radarhinweis" };
      f.s.radarResponse = { profileId: f.s.activePoliticianId, articles: [signal] };
      f.s.radarTagesabruf = { generation: f.s.privateAccessGeneration, angefragtAm: f.s.Date.now() - 59500 };
      f.s.currentView = "radar";
      await f.s.ensureViewData("radar");
      const radarRequests = () => f.requests.filter(r => r.pathname === "/api/radar/archive").length;
      assert.equal(radarRequests(), 0, "Beim Wechsel in den Radar ist der Abruf noch gedrosselt");
      await f.advance(1000);
      f.s.sessionDelay = 4000;
      if (!access) f.s.sessionResponse = { authenticated: false };
      f.returnToTab();
      await f.advance(2000);
      assert.equal(radarRequests(), 0, "Radar wartet auf die Sitzungsprüfung");
      if (!staysInRadar) f.s.currentView = "office-detail";
      await f.advance(5001);
      assert.equal(radarRequests(), access && staysInRadar ? 1 : 0);
      if (access && staysInRadar) {
        assert.deepEqual(f.radarViews.at(-1)?.articles, [signal]);
        assert.equal(f.s.officeCardStatus(f.decision, f.format), "Wird vorbereitet");
      }
      await f.advance(15001); await pending;
      assert.equal(f.postCount(), 1);
      assert.equal(f.requests.filter(r => r.pathname === "/api/app/start").length, 0);
      if (access) {
        assert.equal(f.saved.length, 1);
        assert.equal(f.s.officeDraftEntry(f.decision, f.format).text, TEXT);
      } else {
        noPublishedDraft(f);
        assert.equal(f.views.at(-1), "Anmeldung");
      }
    });
  }
  for (const sameMandate of [true, false]) await test(`Pilotzugang bestätigt Mandat beim Büroentwurf: ${sameMandate}`, async () => {
    const f = fixture(15000), { pending } = await f.start();
    f.s.authState = null; f.s.sessionResponse = null;
    if (!sameMandate) f.s.startProfile = { id: "anderes-mandat" };
    f.returnToTab();
    await f.advance(15001); await pending;
    assert.equal(f.requests.filter(r => r.pathname === "/api/app/start").length, 1);
    assert.equal(f.postCount(), 1);
    if (sameMandate) {
      assert.equal(f.saved.length, 1);
      assert(f.views.at(-1).includes(TEXT));
    } else {
      noPublishedDraft(f);
      assert.equal(f.views.at(-1), "Pilotzugang");
    }
  });
  await test("Abgebrochene Antwort: kein automatischer Retry, ausdrücklicher neuer Versuch bleibt möglich", async () => {
    const f = fixture(1000);
    f.s.communicationError = Object.assign(new Error("synthetischer Abbruch"), { name: "AbortError" });
    const { pending } = await f.start();
    f.returnToTab();
    await f.advance(1001); await pending;
    assert.equal(f.postCount(), 1);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Erstellung fehlgeschlagen");
    assert(f.views.at(-1).includes("data-office-generate"));
    noPublishedDraft(f);
    f.s.communicationError = null;
    const retry = await f.start();
    await f.advance(2002); await retry.pending;
    assert.equal(f.postCount(), 2);
    assert.equal(f.saved.length, 1);
    assert(f.views.at(-1).includes(TEXT));
  });
  await test("Ein Auswahlwechsel waehrend der Antwort reiht keinen zweiten Entwurf ein", async () => {
    const f = fixture(15000), { pending } = await f.start();
    const other = { ...f.format, id: "presse", label: "Statement", channel: "press" };
    f.s.activeOfficeFormats = () => [f.format, other];
    f.s.selectedOfficeDraft = { decision: f.decision, format: other, text: "" };
    await f.advance(15001); await pending; await f.advance(100000);
    assert.equal(f.postCount(), 1); assert.equal(f.completed(), 1);
    assert.equal(f.s.officeDraftEntry(f.decision, other), null);
  });
  await test("Nach 60s ehrlicher Fehler; spaeterer Erfolg erzeugt weder Fertigmeldung noch automatischen Retry", async () => {
    const f = fixture(61000), { pending } = await f.start();
    await f.advance(60001); await pending;
    assert.equal(f.postCount(), 1); assert.equal(f.s.officeDraftsGenerating, false);
    assert.equal(f.s.officeCardStatus(f.decision, f.format), "Erstellung fehlgeschlagen");
    assert(f.views.at(-1).includes("Der Entwurf konnte nicht erstellt werden"));
    assert(f.views.at(-1).includes("data-office-generate"));
    await f.s.shareOfficeDraft(); noPublishedDraft(f);
    await f.advance(120000);
    assert.equal(f.completed(), 1); assert.equal(f.postCount(), 1); noPublishedDraft(f);
  });
  const changes = [
    ["Profilinhalt", f => { f.s.profile = { ...f.s.profile, communicationStyle: "anderer synthetischer Stil" }; }],
    ["Mandant", f => { ++f.s.privateAccessGeneration; f.s.activePoliticianId = "tenant-other";
      f.s.profile = { id: "tenant-other" }; f.s.selectedOfficeDraft = null; f.s.decisions = []; }],
    ["Sitzung", f => { ++f.s.privateAccessGeneration; f.s.privateAccess = false; f.s.selectedOfficeDraft = null; }],
    ["Anlassinhalt", f => { f.s.decisions = [{ ...f.decision, title: "Geaenderter synthetischer Sachstand" }];
      f.s.selectedOfficeDraft = { decision: f.s.decisions[0], format: f.format, text: "" }; }],
    ["Quellenfassung bei gleicher URL", f => {
      f.s.decisions = [{ ...f.decision, bueroQuellenbindung: "b".repeat(64),
        sources: [{ ...f.decision.sources[0], summary: "Neue synthetische Quellenfassung." }] }];
      f.s.selectedOfficeDraft = { decision: f.s.decisions[0], format: f.format, text: "" };
    }],
    ["Anlass entfaellt", f => { f.s.decisions = []; f.s.selectedOfficeDraft = null; }]
  ];
  for (const [name, change] of changes) await test(`${name} wechselt waehrend 15s-Wartezeit: kein alter oder fremder Text`, async () => {
    const f = fixture(15000), { pending } = await f.start();
    await f.advance(13000); f.returnToTab(); change(f); await f.advance(15001); await pending;
    assert.equal(f.completed(), 1); assert.equal(f.postCount(), 1);
    assert.equal(Object.keys(f.s.officeDraftErrors).length, 0);
    await f.s.shareOfficeDraft(); noPublishedDraft(f);
  });
  await test("Andere Kommunikation behaelt 12s und startet bei Timeout keinen zweiten Auftrag", async () => {
    const f = fixture(15000);
    const pending = f.s.generateStatementWithBackend("Synthetischer Prompt", f.decision, "press", { office: false });
    const outcome = pending.then(() => ({ ok: true }), error => ({ error }));
    await f.advance(12001);
    assert.match((await outcome).error.message, /Zeitüberschreitung/);
    await f.advance(15001); assert.equal(f.completed(), 1); assert.equal(f.postCount(), 1); noPublishedDraft(f);
  });
  await test("Entfernter Anlass zeigt im Detail nur Verfuegbarkeitshinweis und Rueckweg", async () => {
    const f = fixture(1000);
    f.s.officeDraftErrors[f.s.officeDraftKey(f.decision, f.format)] = "anlass-nicht-verfuegbar";
    f.s.selectedOfficeDraft = f.s.uiOfficeSelection(f.decision, f.format);
    const html = f.s.renderOfficeDraftDetail();
    assert(html.includes("Dieses Thema ist nicht mehr verfügbar. Deshalb gibt es dazu keinen Entwurf."));
    assert(html.includes("data-office-back"));
    assert(!html.includes("data-office-generate"));
    assert(!html.includes("data-office-choose"));
    assert(!html.includes("buero-detail-sources"));
    assert(!html.includes(f.decision.sources[0].url));
  });
  console.log(`${passed}/${passed} Buero-Antwortzeit-UI-Gruppen bestanden. Nur virtuelle Zeit, kein externes Netz.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
