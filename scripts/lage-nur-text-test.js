"use strict";

// Lage zeigt nur Vorgaenge mit echtem Inhalt; Titel-only-Karten bleiben im Radar.
// Fuehrt die ECHTE renderLageViewInhalt() aus client.js in einem vm-Kontext aus.
// Kein Netz, keine KI, keine Datenbank.

const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.join(__dirname, "..");

function loadClient() {
  let code = fs.readFileSync(path.join(root, "client.js"), "utf8");
  code = code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__lageTest = {
    setBriefing: (b) => { briefing = b; },
    briefingVerweis: (item) => lageVorgangZumBriefing(item),
    sichtbar: () => lageVisibleVorgaenge(lageData()),
    kurz: () => lageKurzfassung(lageVisibleVorgaenge(lageData())),
    render: () => renderLageViewInhalt()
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
  return sandbox.__lageTest;
}

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); }
  else { fail += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

const HINWEIS_TITEL = "Artikelauszug fehlt; nur Quellentitel verfügbar.";
const HINWEIS_KEIN = "Keine nutzbaren Quellentexte für eine Zusammenfassung.";

function karte(i, text, opts = {}) {
  return {
    id: `v${i}`, vorgangId: `v${i}`, anzeigeId: `v${i}`,
    title: `Titel ${i}`, displayTitle: `Titel ${i}`,
    displaySummary: text, summary: { wasIstPassiert: text, warumWichtig: "", werIstBetroffen: "" },
    displayCategory: opts.category || "Politik", status: "neu", empfehlung: "", whyRelevant: "",
    relevanz: opts.relevanz || null,
    sources: [{ name: "Quelle", type: opts.type || "Medien",
      url: `https://www.beispiel-nachrichten.de/artikel-${i}`, quelleId: `q${i}` }],
    sourceCount: 1, chronologie: [], documents: [], policyField: "", parteien: [], ausschuesse: [],
    ministerien: [], mentionedPeople: [], mentionedParties: [], mentionedCommittees: [], mentionedMinistries: []
  };
}
function briefingMit(vorgaenge) {
  return { engine: "v3", lageBriefing: { available: true, demo: false, generatedAt: "2026-11-30T07:20:00Z",
    paragraphs: [], vorgaenge, latestUpdatedAt: "2026-11-30T07:20:00Z" } };
}

const api = loadClient();
check("client.js laedt im vm (Lage-Boot ohne Browser)", Boolean(api && api.render));

// 1) Jede Karte nur mit Titel und ohne Artikeltext verschwindet — unabhaengig
//    von der Herkunft. Nur Karten mit echtem Text bleiben.
const gemischt = [
  karte(1, "Der Bundestag beriet in erster Lesung über den Gesetzentwurf.", { relevanz: { satz: "Betrifft Ihren Ausschuss." } }),
  karte(2, HINWEIS_TITEL),
  karte(3, HINWEIS_KEIN),
  karte(8, HINWEIS_TITEL, { type: "Bundestag" }),
  karte(9, HINWEIS_TITEL, { type: "Offiziell" })
];
api.setBriefing(briefingMit(gemischt));
check("1a Topf: 5 Karten rein, nur die Karte mit Text bleibt",
  api.sichtbar().length === 1, JSON.stringify(api.sichtbar().map(v => v.id)));
check("1b Medien-Titel-only tauchen nicht im HTML auf",
  !api.render().includes("Titel 2") && !api.render().includes("Titel 3"));
check("1c Karte mit Text bleibt im HTML", api.render().includes("Titel 1"));
check("1d auch amtliche Titel ohne Text erscheinen nicht in der Lage",
  !api.render().includes("Titel 8") && !api.render().includes("Titel 9"));
check("1d2 kein wiederholter Hinweissatz auf sichtbaren Titel-Karten",
  !api.render().includes(HINWEIS_TITEL) && !api.render().includes(HINWEIS_KEIN));

// 1e) Fehlt `type` (Cache-/Speicherpfad), ist die Herkunft unerheblich:
//     ohne Artikeltext erscheint die Karte nicht.
const ohneArtAmtlich = karte(10, HINWEIS_TITEL);
delete ohneArtAmtlich.sources[0].type;
ohneArtAmtlich.sources[0].url = "https://dserver.bundestag.de/btd/21/0001.pdf";
api.setBriefing(briefingMit([ohneArtAmtlich]));
check("1e fehlende Quellenart: Titel-Karte erscheint ebenfalls nicht", api.sichtbar().length === 0,
  JSON.stringify(api.sichtbar().map(v => v.id)));
const ohneArtMedien = karte(20, HINWEIS_TITEL);
delete ohneArtMedien.sources[0].type;
api.setBriefing(briefingMit([ohneArtMedien]));
check("1f fehlende Quellenart + Medien-Host wird ausgeblendet", api.sichtbar().length === 0,
  JSON.stringify(api.sichtbar().map(v => v.id)));
api.setBriefing(briefingMit(gemischt));
const verweis = api.briefingVerweis({ id: "v8" });
check("1d3 kein Briefing-Verweis auf eine Karte, die nicht in der Lage steht",
  verweis === null, JSON.stringify(verweis && { t: verweis.displayTitle }));
api.setBriefing(briefingMit(gemischt));

// 2) Kurze Kopfzeile nennt Zahl und Mandatsbezug.
const kurz = api.kurz();
check("2a Kopfzeile nennt genau 1 Thema", kurz.titel === "Heute 1 Thema.", JSON.stringify(kurz));
check("2b Kopfzeile nennt den Profilbezug", kurz.text === "1 mit Bezug zu Ihrem Profil.", JSON.stringify(kurz));
check("2c Kopfzeile steht im HTML und nutzt die Sie-Form",
  api.render().includes("Heute 1 Thema.") && api.render().includes("1 mit Bezug zu Ihrem Profil."));

// 3) Ohne Mandatsbezug bleibt die Aussage ehrlich.
api.setBriefing(briefingMit([karte(4, "Ein Sachstand ohne Mandatsbezug."), karte(5, "Noch ein Sachstand.")]));
check("3a zwei Themen ohne Mandatsbezug", api.kurz().titel === "Heute 2 Themen."
  && api.kurz().text === "Für diese Themen ist hier kein Mandatsbezug ausgewiesen.", JSON.stringify(api.kurz()));

// 4) Nur Titel-Karten: ehrlicher Leerzustand mit Verweis aufs Radar.
api.setBriefing(briefingMit([karte(6, HINWEIS_TITEL), karte(7, HINWEIS_TITEL)]));
const leer = api.render();
check("4a keine Karte sichtbar", api.sichtbar().length === 0);
check("4b Kopfzeile sagt ehrlich, dass nichts Belastbares da ist",
  leer.includes("Heute kein Thema mit belastbarem Inhalt."));
check("4c Kopfzeile verweist auf das Radar",
  leer.includes("Die Meldungen des Tages finden Sie im Radar."));
check("4d keine falsche Trefferzahl im HTML", !leer.includes("Heute 1 Thema.") && !leer.includes("Heute 2 Themen."));

// 5) Herkunft ist unerheblich: Partei, Verband, Fraktion, Web und gemischte
//    Herkunft (z. B. eine Medienmeldung, die zusaetzlich als "Partei" getaggt
//    ist) erscheinen ohne Artikeltext nicht — sonst stehen leere Ueberschriften
//    in der Lage.
api.setBriefing(briefingMit([
  karte(11, HINWEIS_TITEL, { type: "Partei" }),
  karte(12, HINWEIS_TITEL, { type: "Verband" }),
  karte(13, HINWEIS_TITEL, { type: "Web" }),
  karte(19, HINWEIS_TITEL, { type: "Fraktion" })
]));
check("5a Partei/Verband/Fraktion/Web ohne Text erscheinen nicht in der Lage",
  api.sichtbar().length === 0, JSON.stringify(api.sichtbar().map(v => v.id)));
check("5b die Karten stehen nicht im HTML",
  !api.render().includes("Titel 11") && !api.render().includes("Titel 12") && !api.render().includes("Titel 13"));
const gemischtHerkunft = karte(14, HINWEIS_TITEL, { type: "Medien" });
gemischtHerkunft.sources.push({ name: "Zweitquelle", type: "Partei", url: "https://www.beispiel-partei.de/a14" });
api.setBriefing(briefingMit([gemischtHerkunft]));
check("5c gemischte Herkunft ohne Text (Medien + Partei) erscheint nicht",
  api.sichtbar().length === 0, JSON.stringify(api.sichtbar().map(v => v.id)));
const amtlichGemischt = karte(15, HINWEIS_TITEL, { type: "Medien" });
amtlichGemischt.sources.push({ name: "Bundestag", type: "Bundestag", url: "https://www.bundestag.de/dokumente/v15" });
api.setBriefing(briefingMit([amtlichGemischt]));
check("5d auch mit amtlichem Beleg: ohne Text keine Karte", api.sichtbar().length === 0);
// 5e) Auch Regierung, Parlament und Behoerde ohne Text erscheinen nicht.
api.setBriefing(briefingMit([
  karte(16, HINWEIS_TITEL, { type: "Regierung" }),
  karte(17, HINWEIS_TITEL, { type: "Parlament" }),
  karte(18, HINWEIS_TITEL, { type: "Behoerde" })
]));
check("5e Regierung, Parlament und Behoerde ohne Text erscheinen nicht",
  api.sichtbar().length === 0, JSON.stringify(api.sichtbar().map(v => v.id)));

const teil = briefingMit([karte(21, "Belastbarer Sachstand zur Beratung.")]);
teil.lageBriefing.pendingNarrative = true;
teil.paketStatus = { zustand: "teilweise", vollstaendig: false, fehler: ["lage-text-fehlt"] };
api.setBriefing(teil);
const teilHtml = api.render();
check("Quittierte Teilfassung nennt die fehlende Lageeinordnung und behält belegte Karten",
  teilHtml.includes("Die geprüfte Lageeinordnung ist noch nicht verfügbar.") && teilHtml.includes("Titel 21"));
api.setBriefing({ ...teil, paketStatus: undefined });
check("Normales Laden ohne Teilpaket meldet keine bestätigte Lagelücke",
  !api.render().includes("Die geprüfte Lageeinordnung ist noch nicht verfügbar."));

console.log(`\nERGEBNIS: ${pass} PASS / ${fail} FAIL`);
if (fail) process.exitCode = 1;
