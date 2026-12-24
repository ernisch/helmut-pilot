"use strict";

// Pilot-Readiness Block 5 — "Lage Frische und Live Flow".
// Testet die zwei bestätigten, adversarial verifizierten Befunde + ihre Fixes:
//
// BEFUND 1 (Lage-Frische): Die einzige Frische-Zeile der Lage kam nur aus dem
//   Artikel-Publikationsdatum (lageFreshnessLabel) — das kann Wochen zurückliegen,
//   widersprach dem Kopf-"Aktuell" und verschwand still, wenn keine Quelle ein
//   parsbares Datum trug. FIX: eine EHRLICHE, getrennte primäre Zeile "Zuletzt
//   aktualisiert: heute, HH:MM" aus der echten Analysezeit (Server:
//   getLatestCompleteKnowledgeObjectAt -> lageBriefing.latestUpdatedAt). Die
//   Quellen-Aktualität bleibt eine ZWEITE, klar getrennt beschriftete Zeile.
//
// Live-Flow: gespeicherte Ergebnisse bei App-Rueckkehr gedrosselt nachladen.
// Der manuelle Quellen-/Verarbeitungslauf wurde auf Betreiberwunsch entfernt.
// Tageswechsel-Rerender (updateBerlinClock) haelt relative Zeitlabels ehrlich.
//
// Reiner vm-Test (keine echte KI, kein Netz — fetch/Timer gestubbt).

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

// ── Struktur-Guards (billig, fangen Regressionen im Quelltext) ───────────────
check("Quelle: kein manueller Refresh-Renderer, Handler oder Pipeline-Start im Client",
  !/renderRefreshButton|data-refresh-helmut|startPipelineRun/.test(clientSource));
check("Quelle: Foreground-Refresh-Handler vorhanden (visibilitychange -> loadBriefing, gedrosselt)",
  clientSource.includes("foregroundRefreshMinMs") &&
  /visibilityState !== "visible"[\s\S]*?loadBriefing\(\)\.catch/.test(clientSource));
check("Quelle: loadBriefing hat Re-Entrancy-Guard + Drossel-Stempel (try/finally)",
  /async function loadBriefing\([^)]*\)\s*\{[\s\S]*?briefingRefreshing = true;[\s\S]*?finally\s*\{[\s\S]*?briefingRefreshing = false;[\s\S]*?lastBriefingLoadAt = Date\.now\(\);/.test(clientSource));
check("Quelle: Tageswechsel-Rerender in updateBerlinClock (relative Frische bleibt ehrlich)",
  /function updateBerlinClock[\s\S]*?lastRenderedBerlinDay[\s\S]*?render\(\);/.test(clientSource));

// ── client.js im vm laden (Browser-Globals gestubbt, Auto-Boot entfernt) ─────
function loadClient() {
  // Auto-Boot entfernen (kein Netz/keine Timer). Der Foreground-/Badge-Handler und
  // registerServiceWorker liegen VOR dem Boot-Aufruf und bleiben erhalten.
  let code = clientSource.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__b5 = {
    lageChecked: (iso) => lageCheckedLabel(iso),
    lageFresh: (v) => lageFreshnessLabel(v),
    setBriefing: (b) => { briefing = b; },
    setProfile: (p) => { profile = p; },
    setView: (v) => { currentView = v; },
    renderLage: () => renderLageView(),
    hstandHeader: (state) => renderHstandHeader(state),
    standView: () => renderHelmutStandView(),
    stubLageDeps: () => { lageVisibleVorgaenge = (d) => (d && d.vorgaenge) || []; renderVorgangCard = () => "<div class='vc'></div>"; },
    stubLoad: () => { loadBriefing = async () => { globalThis.__loadCalls = (globalThis.__loadCalls || 0) + 1; }; },
    loadCalls: () => globalThis.__loadCalls || 0,
    stubRadarRefresh: () => {
      privateAccess = true;
      ensureViewData = async (view) => { globalThis.__foregroundRadarView = view; };
    },
    foregroundRadarView: () => globalThis.__foregroundRadarView,
    setRefreshing: (b) => { briefingRefreshing = b; },
    getRefreshing: () => briefingRefreshing,
    setLastLoad: (t) => { lastBriefingLoadAt = t; },
    setPreview: (b) => { previewMode = b; },
    setRender: (fn) => { render = fn; },
    setRenderedDay: (d) => { lastRenderedBerlinDay = d; },
    getRenderedDay: () => lastRenderedBerlinDay,
    updateClock: () => updateBerlinClock(),
    fireVisibility: (state) => { globalThis.__doc.visibilityState = state; globalThis.__fire("visibilitychange"); }
  };`;

  const noop = () => {};
  const fakeNode = () => ({ classList: { toggle: noop, add: noop, remove: noop, contains: () => false }, style: {}, dataset: {},
    addEventListener: noop, removeEventListener: noop, querySelector: () => null, querySelectorAll: () => [], appendChild: noop,
    setAttribute: noop, getAttribute: () => null, removeAttribute: noop, focus: noop, blur: noop, click: noop, closest: () => null,
    contains: () => false, insertAdjacentHTML: noop, scrollIntoView: noop, getBoundingClientRect: () => ({ top: 0, left: 0 }),
    set innerHTML(_v) {}, get innerHTML() { return ""; }, textContent: "", value: "", offsetParent: null });
  const storage = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop };
  // Dokument mit ECHTER Listener-Erfassung, damit visibilitychange feuerbar ist.
  const listeners = {};
  const doc = {
    querySelector: () => fakeNode(), querySelectorAll: () => [], getElementById: () => fakeNode(),
    createElement: () => fakeNode(), createDocumentFragment: () => fakeNode(), body: fakeNode(), documentElement: fakeNode(),
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); }, removeEventListener: noop,
    cookie: "", visibilityState: "visible", hidden: false, readyState: "complete"
  };
  const sandbox = {
    console, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, RegExp, Set, Map, Promise,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, URL, URLSearchParams,
    setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop, queueMicrotask: (f) => Promise.resolve().then(f),
    document: doc,
    navigator: { userAgent: "node-test", language: "de-DE", onLine: true, sendBeacon: noop }, // KEIN serviceWorker -> registerServiceWorker() kehrt früh zurück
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
  sandbox.__doc = doc;
  sandbox.__fire = (type) => (listeners[type] || []).forEach((fn) => { try { fn(); } catch (_) { /* handler-intern egal */ } });
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "client.js" });
  if (!sandbox.__b5) throw new Error("Test-Hook nicht gesetzt — client.js Boot fehlgeschlagen");
  return sandbox.__b5;
}

let t;
try { t = loadClient(); }
catch (e) { console.error("FAIL  client.js im vm laden:", e && e.message); process.exit(1); }
check("client.js lädt im vm (Boot ohne echten Browser)", Boolean(t && t.renderLage));

// ═══ TEIL 1 — Lage-Frische: ehrliche Analysezeit ════════════════════════════
const nowIso = new Date().toISOString();
const OLD_ISO = "2025-06-22T07:00:00Z";

// 1a) lageCheckedLabel: heute / alt / ungültig
{
  const today = t.lageChecked(nowIso);
  check("Lage-Frische: heutige Analysezeit -> 'Neueste Auswertung: heute, HH:MM Uhr.'",
    /^Neueste Auswertung: heute, \d{2}:\d{2} Uhr\.$/.test(today), today);
  const old = t.lageChecked(OLD_ISO);
  check("Lage-Frische: alte Analysezeit -> datierte Zeile (NICHT 'heute')",
    /^Neueste Auswertung: \d+\. \w+, \d{2}:\d{2} Uhr\.$/.test(old) && !old.includes("heute"), old);
  const yest = t.lageChecked(new Date(Date.now() - 26 * 3600 * 1000).toISOString());
  check("Lage-Frische: ~gestern -> honest label, niemals 'heute'", Boolean(yest) && !yest.includes("heute"), yest);
  check("Lage-Frische: fehlende/ungültige Analysezeit -> '' (kein Crash, kein Fake)",
    t.lageChecked(null) === "" && t.lageChecked("") === "" && t.lageChecked("kaputt") === "");
}

// 1b) renderLageView-Komposition
t.setProfile({ id: "test-politician-one", fullName: "Test Politician One" });
t.setView("briefing");
t.stubLageDeps();

// Der Kern-Widerspruch: Lage HEUTE geprüft, aber die Quelle ist Wochen alt.
function lageBriefing(latestUpdatedAt, pub) {
  return { available: true, demo: false, latestUpdatedAt, vorgaenge: [{ vorgangId: "vg-1", sources: pub ? [{ publishedAt: pub }] : [] }] };
}

{
  t.setBriefing({ lageBriefing: lageBriefing(nowIso, OLD_ISO), currentHelmutState: { status: "fresh" } });
  const html = t.renderLage();
  check("Lage-Frische: ohne belegte Erstellungszeit wird weder Quelle noch Auswertung zum Stand",
    /data-lage-stand>Stand: nicht bekannt</.test(html), (html.match(/data-lage-stand>[^<]*/) || [""])[0]);
  check("Lage-Frische: das Alter der neuesten Quelle steht unter „Details“",
    /<details class="ui-lage-details"><summary>Details<\/summary><p>Neueste Quelle vom 22\. Juni\.<\/p>/.test(html));
  check("Lage-Frische: die Analysezeit steht GETRENNT und beschriftet unter „Details“",
    /<details class="ui-lage-details">[\s\S]*?<p data-lage-auswertung>Neueste Auswertung: heute, \d{2}:\d{2} Uhr\.<\/p>/.test(html));
  check("Lage-Frische: KEIN Widerspruch — die frische Lage behauptet NICHT 'Neueste Quelle heute' für eine wochenalte Quelle",
    !html.includes("Neueste Quelle heute"));
  check("Lage-Frische: die Analysezeit bleibt von der alten Quellenzeit getrennt",
    html.includes("Neueste Auswertung: heute"));
}

// Fallback: keine Analysezeit -> Quellen-Aktualität tritt an ihre Stelle (kein stilles Verschwinden)
{
  t.setBriefing({ lageBriefing: lageBriefing(null, nowIso), currentHelmutState: { status: "fresh" } });
  const html = t.renderLage();
  check("Lage-Frische: auch eine heutige Quelle ersetzt den Stand nicht, sie steht unter „Details“",
    /data-lage-stand>Stand: nicht bekannt</.test(html) && /<p>Neueste Quelle heute, \d{2}:\d{2} Uhr\.<\/p>/.test(html));
  check("Lage-Frische: im Fallback KEINE doppelte Quellenzeile (nur eine Frische-Zeile)",
    (html.match(/Neueste (?:Quelle|Auswertung)/g) || []).length === 1);
}

// Beide fehlen -> die Lage rendert und sagt offen, dass der Stand nicht bekannt ist
{
  t.setBriefing({ lageBriefing: lageBriefing(null, null), currentHelmutState: { status: "fresh" } });
  const html = t.renderLage();
  check("Lage-Frische: ganz ohne Zeitstempel rendert die Lage ohne Crash und ohne erfundene Frische",
    html.includes("ui-lage-workspace") && html.includes("Stand: nicht bekannt") && !html.includes("Neueste Auswertung"));
}

// ═══ TEIL 2 — Briefing ohne manuellen Refresh ═════════════════════════════
const freshState = {
  status: "fresh", staleState: false, qualityStatus: "valid", briefingType: "daily",
  primaryItem: { title: "Vorgang", sourceCount: 3 }, recommendation: "Beobachten.", whyItMatters: "Wichtig.",
  generatedAt: nowIso, sourcesSummary: { lastUpdated: nowIso }, contextChips: [], actionItems: [], sourceIds: ["a"]
};
{
  const header = t.hstandHeader(freshState);
  check("Briefing-Kopf zeigt keinen Aktualisierungsknopf oder Ersatzknopf",
    !header.includes("<button") && !header.includes("data-refresh-helmut"));
  const stand = t.standView();
  check("Briefing-Ansicht enthaelt keinen manuellen Refresh",
    !stand.includes("data-refresh-helmut") && !stand.includes("Einschätzung neu prüfen"));
}

// ═══ TEIL 3 — Live-Flow: gedrosselter Foreground-Refresh ════════════════════
t.stubLoad(); // loadBriefing zählt nur noch Aufrufe (kein echtes Netz)
t.setPreview(false); t.setRefreshing(false);

function fireAndCount(setup) {
  const before = t.loadCalls();
  setup();
  t.fireVisibility("visible");
  return t.loadCalls() - before;
}
{
  check("Live-Flow: Rückkehr (visible) nach Ablauf der Drossel -> genau EIN Refresh",
    fireAndCount(() => t.setLastLoad(Date.now() - 5 * 60 * 1000)) === 1);
  check("Live-Flow: erneutes Sichtbarwerden INNERHALB der Drossel -> KEIN weiterer Refresh",
    fireAndCount(() => t.setLastLoad(Date.now())) === 0);
  check("Live-Flow: KEIN Refresh, während bereits ein Ladevorgang läuft (Re-Entrancy-Guard)",
    fireAndCount(() => { t.setLastLoad(0); t.setRefreshing(true); }) === 0);
  t.setRefreshing(false);
  check("Live-Flow: KEIN Refresh im Vorschau-Modus",
    fireAndCount(() => { t.setLastLoad(0); t.setPreview(true); }) === 0);
  t.setPreview(false);
  check("Live-Flow: KEIN Refresh, wenn die App in den Hintergrund geht (hidden)",
    (() => { const b = t.loadCalls(); t.setLastLoad(0); t.fireVisibility("hidden"); return t.loadCalls() - b; })() === 0);
}

t.stubRadarRefresh();
check("Live-Flow: Rückkehr im Radar aktualisiert die Fachansicht ohne Wechsel auf das gespeicherte Paket",
  fireAndCount(() => { t.setView("radar"); t.setLastLoad(0); }) === 0 && t.foregroundRadarView() === "radar");
t.setView("briefing");

// ═══ TEIL 4 — Live-Flow: Tageswechsel-Rerender (relative Frische bleibt ehrlich) ═
{
  let renders = 0;
  t.setRender(() => { renders += 1; });
  t.setRefreshing(false);

  t.setRenderedDay(null);
  t.updateClock();
  check("Tageswechsel: erste Messung initialisiert nur den Tag (kein Rerender)",
    renders === 0 && typeof t.getRenderedDay() === "string");

  t.setRenderedDay("2000-01-01"); // simulierter alter Render-Tag
  t.updateClock();
  check("Tageswechsel: geänderter Berliner Kalendertag -> genau EIN Rerender",
    renders === 1 && t.getRenderedDay() !== "2000-01-01");

  const dayNow = t.getRenderedDay();
  t.updateClock();
  check("Tageswechsel: gleicher Tag -> kein weiterer Rerender (keine Endlosschleife)",
    renders === 1 && t.getRenderedDay() === dayNow);
}

// ═══ TEIL 5 — Auswertungszeit aus dem echten Speicherleser ════════════════
async function pruefeAuswertungszeit() {
  const assert = require("node:assert/strict"), S = require("../lib/helmut/storage");
  const U = require("../lib/helmut/understanding"), F = require("../lib/helmut/briefing-frische");
  const alt = "2020-01-01T05:00:00.000Z", now = new Date();
  const queries = [];
  const speicher = rows => async (endpoint, options = {}) => {
    const url = new URL(endpoint, "https://offline.invalid");
    assert.equal(url.pathname, "/rest/v1/knowledge_objects");
    if (options.method === "PATCH") {
      const patch = JSON.parse(options.body);
      assert(!Object.hasOwn(patch, "updated_at"), "Anreicherung darf die Auswertungszeit nicht setzen");
      Object.assign(rows.find(r => "eq." + r.id === url.searchParams.get("id")), patch);
      return null;
    }
    queries.push(endpoint);
    const field = url.searchParams.get("select");
    assert(["created_at", "updated_at"].includes(field));
    assert.equal(url.searchParams.get("understanding_status"), "eq.complete");
    assert.equal(url.searchParams.get(field), "not.is.null");
    assert.equal(url.searchParams.get("order"), field + ".desc");
    assert.equal(url.searchParams.get("limit"), "1");
    return rows.filter(r => r.understanding_status === "complete" && r[field] != null)
      .sort((a, b) => Date.parse(b[field]) - Date.parse(a[field])).slice(0, 1).map(r => ({ [field]: r[field] }));
  };
  const lauf = { vertragVersion: F.VERTRAG_VERSION, berlinTag: F.berlinTagKey(now),
    status: "erfolg", erzeugtAm: now.toISOString() };
  const urteil = stamp => F.beurteileFrische({ jetzt: now, lauf, datenstandIso: stamp });
  const bestand = { id: "ko-vg-auswertungszeit", vorgang_id: "vg-auswertungszeit", ko_version: 1, created_at: alt };
  // Der echte Assembler liefert updated_at, aber keinen neuen created_at-Wert.
  const auswertung = U.assembleKnowledgeObject({}, { documents: [] }, bestand.vorgang_id,
    { understanding_status: "complete", koVersion: 2, bestand });
  assert.equal(auswertung.created_at, undefined);
  const neu = { ...bestand, ...auswertung };
  const stamp = await S.getLatestCompleteKnowledgeObjectAt({ request: speicher([neu]) });
  check("Speicher-Frische: neues Verstehen eines alten Vorgangs verwendet die echte Auswertungszeit",
    stamp === neu.updated_at && urteil(stamp).aktuell && !urteil(neu.created_at).aktuell);
  check("Speicher-Frische: beide Zeitspitzen werden begrenzt und nur fuer complete gelesen", queries.length === 2);

  const legacy = { id: "ko-legacy", understanding_status: "complete", created_at: now.toISOString(), updated_at: null };
  const frueher = { id: "ko-frueher", understanding_status: "complete", created_at: alt, updated_at: alt };
  check("Speicher-Frische: neue Legacy-Zeile ohne updated_at verliert nicht gegen einen aelteren Updatewert",
    await S.getLatestCompleteKnowledgeObjectAt({ request: speicher([legacy, frueher]) }) === legacy.created_at);
  const pending = { id: "ko-offen", understanding_status: "pending", created_at: now.toISOString(), updated_at: now.toISOString() };
  const failedKo = { ...pending, id: "ko-fehler", understanding_status: "failed" };
  check("Speicher-Frische: neue pending- und Fehlerzeilen machen alten complete-Bestand nicht aktuell",
    await S.getLatestCompleteKnowledgeObjectAt({ request: speicher([frueher, pending, failedKo]) }) === alt);
  check("Speicher-Frische: alte Legacy-Zeile ohne Update bleibt alt, kein Abrufzeit-Fallback",
    await S.getLatestCompleteKnowledgeObjectAt({ request: speicher([{ ...frueher, updated_at: null, generatedAt: now.toISOString() }]) }) === alt);

  // Echten bestehenden Anreicherungswriter mit lokalem Speichertransport ausfuehren.
  // Keine DB-Attrappe, die aus jedem PATCH eine neue Analysezeit macht.
  const rows = [{ ...frueher, tags: [] }], request = speicher(rows);
  const storageSource = fs.readFileSync(path.join(root, "lib/helmut/storage.js"), "utf8");
  const start = storageSource.indexOf("async function saveKnowledgeObjectEnrichment("), end = storageSource.indexOf("\n}\n", start) + 2;
  assert(start > 0 && end > start);
  const enrich = vm.runInNewContext(storageSource.slice(start, end) + "\nsaveKnowledgeObjectEnrichment",
    { v3StoreReady: () => true, supabaseRequest: request });
  await enrich(frueher.id, { tags: ["Neue Klassifikation"] });
  const nachAnreicherung = await S.getLatestCompleteKnowledgeObjectAt({ request });
  check("Speicher-Frische: reine echte Klassifikationsanreicherung erzeugt keinen neuen Auswertungsstand",
    rows[0].tags[0] === "Neue Klassifikation" && nachAnreicherung === alt && !urteil(nachAnreicherung).aktuell);
  check("Speicher-Frische: leere Antwort ergibt unbekannten Datenstand",
    await S.getLatestCompleteKnowledgeObjectAt({ request: speicher([]) }) === null);
  check("Speicher-Frische: ungueltige gespeicherte Zeitpunkte erzeugen keinen aktuellen Stand",
    await S.getLatestCompleteKnowledgeObjectAt({ request: speicher([{ ...frueher, created_at: "ungueltig", updated_at: "ungueltig" }]) }) === null);
  for (const [label, row] of [["ungueltigem Updatewert", { updated_at: "ungueltig" }],
    ["unerwartetem Nullwert", { updated_at: null }], ["falschem Antwortfeld", { created_at: now.toISOString() }]]) {
    check(`Speicher-Frische: frische Erstellungszeit verdeckt keine Teilantwort mit ${label}`,
      await S.getLatestCompleteKnowledgeObjectAt({ request: async endpoint => endpoint.includes("select=updated_at")
        ? [row] : [{ created_at: now.toISOString() }] }) === null);
  }
  check("Speicher-Frische: Fehler einer Teilabfrage erlaubt keinen scheinbar sicheren Ersatz",
    await S.getLatestCompleteKnowledgeObjectAt({ request: async endpoint => {
      if (endpoint.includes("select=updated_at")) throw Error("offline-read-error");
      return [{ created_at: now.toISOString() }];
    } }) === null);
  check("Speicher-Frische: fehlerhafte Transportantwort bleibt unbekannt",
    await S.getLatestCompleteKnowledgeObjectAt({ request: async () => ({ created_at: now.toISOString() }) }) === null);
}
pruefeAuswertungszeit().then(() => {
  console.log(`\n${passed}/${passed + failed} Block-5 (Lage-Frische & Live-Flow)-Assertions erfolgreich.`);
  if (failed > 0) { console.error(`FEHLGESCHLAGEN: ${failed}`); process.exitCode = 1; }
}).catch(error => { console.error(error); process.exitCode = 1; });
