"use strict";

// Produktionsquittungen vom 18.12.2026, 07:10 und 07:48 Berlin.
// Belegte Zustände mit synthetischen Inhalten, kein Modell- oder Artikelreplay.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const B = require("../lib/helmut/briefing-speicher");
const F = require("../lib/helmut/briefing-frische");
const L = require("../lib/helmut/briefing-lauf");
const A = require("../lib/helmut/briefing-ausgabebeleg");
const S = require("../lib/helmut/storage");
const D = require("../lib/helmut/tagespaket-auslieferung");
const M = require("../lib/helmut/morgenversorgung");
const nachzug = require("../lib/helmut/paket-nachzug");
const beispiel = require("./fixtures/profilhash-integration");

const tag = "2026-12-18";
const zeit = uhr => new Date(`${tag}T${uhr}+01:00`);
const luecken = Array.from({ length: 13 }, (_, index) => `Testbereich ${index + 1}`);

function ladeTeilstandUi(jetztMs) {
  const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [jetztMs])); }
    static now() { return jetztMs; }
  }
  const noop = () => {}, node = () => ({ classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    style: {}, dataset: {}, addEventListener: noop, removeEventListener: noop, querySelector: () => null,
    querySelectorAll: () => [], appendChild: noop, setAttribute: noop, getAttribute: () => null,
    removeAttribute: noop, focus: noop, blur: noop, click: noop, closest: () => null, contains: () => false,
    insertAdjacentHTML: noop, scrollIntoView: noop, getBoundingClientRect: () => ({ top: 0, left: 0 }),
    innerHTML: "", textContent: "", value: "", offsetParent: null });
  const store = { getItem: () => null, setItem: noop, removeItem: noop, clear: noop };
  const context = { console, Intl, Date: TestDate, URL, URLSearchParams, setTimeout: () => 0, clearTimeout: noop,
    setInterval: () => 0, clearInterval: noop, requestAnimationFrame: () => 0, cancelAnimationFrame: noop,
    document: { querySelector: node, querySelectorAll: () => [], getElementById: node, createElement: node,
      createDocumentFragment: node, body: node(), documentElement: node(), addEventListener: noop,
      removeEventListener: noop, cookie: "", visibilityState: "visible", hidden: false },
    navigator: { userAgent: "offline-ui", language: "de-DE", onLine: true, sendBeacon: noop },
    localStorage: store, sessionStorage: store,
    location: { search: "", href: "http://localhost/", pathname: "/", hash: "", origin: "http://localhost" },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    fetch: () => { throw Error("Kein Netz im Render-Test"); }, getComputedStyle: () => ({ getPropertyValue: () => "" }),
    performance: { now: () => 0 }, addEventListener: noop, removeEventListener: noop, scrollTo: noop };
  context.window = context; context.self = context; context.globalThis = context;
  let code = fs.readFileSync(path.join(__dirname, "..", "client.js"), "utf8");
  code = code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__teilstandUi={set({briefing:b,profile:p,activePoliticianId:id}){briefing=b;profile=p;activePoliticianId=id;},
    absaetze:state=>briefingTeilstandAbsaetze(state),render:state=>renderBriefingTeilstand(state),
    renderBriefing:state=>renderHstandStateCard(state)};`;
  vm.runInNewContext(code, context, { filename: "client.js" });
  return context.__teilstandUi;
}

async function ladeLageTeilstandTest() {
  const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
  const datei = path.join(__dirname, "lage-teilstand-test.js");
  const quelltext = fs.readFileSync(datei, "utf8");
  const ende = quelltext.indexOf("\nasync function main()");
  assert.ok(ende > 0);
  const hilfe = new Module(datei, module);
  hilfe.filename = datei; hilfe.paths = module.paths;
  hilfe._compile(quelltext.slice(0, ende) + "\nmodule.exports={fixture};", datei);
  return hilfe.exports.fixture({ packageNow: false });
}

async function teilstandBestand(briefing) {
  const f = await ladeLageTeilstandTest();
  const { profile, day, now, storage, view } = f;
  f.rows.set(`bf-${profile.id}-lage-${day}`, null);
  const paket = await M.speicherePaket({ profile, userId: profile.id, tag: day, briefing,
    lageAnsicht: view, storage, now });
  assert.equal(paket.beleg.vollstaendig, false);
  const rid = L.laufId(profile.id, day);
  const q = L.quittung({ tenantId: profile.id, berlinTag: day, status: L.STATUS_INCOMPLETE,
    erzeugtAm: now, fensterStart: `${day}T04:45:00Z`,
    signatur: L.inhaltsSignatur(paket.zeile.payload.briefing), ausgabeBeleg: A.ausPaket(paket.zeile, 2) });
  delete q.ausgabeBeleg;
  q.teilAusgabeBeleg = A.ausPaket(paket.zeile, 2);
  f.rows.set(rid, { id: rid, user_id: profile.id, slot: L.SLOT_ERFOLG, generated_at: q.erzeugtAm, payload: q });
  f.storage.saveRenderedBriefingV3 = (entry, opts) => S.saveRenderedBriefingV3(entry, {
    ...opts, bereit: true, lese: f.storage.getRenderedBriefingV3,
    request: async (url, options) => {
      const vorher = f.rows.get(rid);
      const neu = { ...vorher, ...JSON.parse(options.body) };
      f.rows.set(neu.id, neu);
      return [neu];
    }
  });
  return { ...f, paket, rid };
}

function neueVolltextLage(f) {
  const neuVoll = structuredClone(f.full);
  neuVoll.payload.koSetHash = "d".repeat(32);
  neuVoll.generated_at = neuVoll.payload.generatedAt = new Date(f.now.getTime() + 600000).toISOString();
  assert.equal(require("../lib/helmut/lage-quellenbeleg").gespeicherterTextGueltig(neuVoll.payload), true);
  const neuAnsicht = B.lageAusgabe(neuVoll.payload);
  assert.equal(neuAnsicht.paragraphs.length, 2);
  f.rows.set(`bf-${f.profile.id}-lage-${f.day}`, neuVoll);
  return { neuVoll, neuAnsicht };
}

test("18.12.2026: Die eingeschränkte Quellenabdeckung ist vor Redaktionsschluss erkennbar", () => {
  const { abdeckungAusProzesslauf } = require("../lib/helmut/quellenarchitektur/cron-abdeckung");
  const { zeiten } = require("../lib/helmut/quellen-tagesbetrieb");
  const ende = zeit("06:30:37");
  const stand = abdeckungAusProzesslauf({ process: "quellen-abdeckung", status: "partial",
    reason: "eingeschraenkt", finishedAt: ende.toISOString(),
    ergebnisse: { offeneFaelligeAbrufbelege: 15, fehlendeAbrufwege: 0 } });
  assert.equal(stand.status, "eingeschraenkt");
  assert.equal(stand.summary.offeneFaelligeAbrufbelege, 15);
  assert.equal(stand.summary.fehlendeAbrufwege, 0);
  assert.ok(Date.parse(stand.erhobenAm) < zeiten(ende.getTime()).redaktionsschluss);
});

test("18.12.2026: Nachholung bringt bestätigte Inhalte ohne falsche Erfolgsquittung", async () => {
  const { profile } = beispiel;
  const { text } = beispiel.fixture();
  const briefing = structuredClone(beispiel.briefing);
  briefing.currentHelmutState = { profileId: profile.id, status: "empty", emptyState: { kind: "gap" },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    versorgung: { version: 1, zustand: "offen", informationsluecken: luecken, artikelLuecken: 20 } };
  const lageAnsicht = B.lageAusgabe(text.payload);
  const quelle = lageAnsicht.paragraphs[0].sources[0];
  const radarTitel = "Älterer belegter Radarhinweis";
  briefing.currentRadarState = { status: "stale", lastUpdated: quelle.publishedAt,
    mentions: [{ title: radarTitel, sourceUrl: quelle.url, publishedAt: quelle.publishedAt }] };
  const rows = new Map([[`bf-${profile.id}-lage-${tag}`, text]]);
  const receiptId = L.laufId(profile.id, tag);
  let quittungsschreibvorgaenge = 0;
  const store = {
    assertTenant: S.assertTenant,
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, day) => structuredClone(rows.get(`bf-${id}-${slot}-${day}`) || null),
    insertRenderedBriefingV3: async row => { rows.set(row.id, structuredClone(row)); return { saved: true }; },
    ergaenzeUnvollstaendigesBriefing: async (vorher, row) => {
      assert.deepEqual(vorher, rows.get(vorher.id));
      rows.set(row.id, structuredClone(row)); return { saved: true };
    },
    saveRenderedBriefingV3: (entry, opts) => S.saveRenderedBriefingV3(entry, {
      ...opts, bereit: true, lese: store.getRenderedBriefingV3,
      request: async (url, options) => {
        const vorher = rows.get(receiptId);
        const filter = new URL(url, "https://local.invalid").searchParams;
        assert.equal(filter.get("generated_at"), `eq.${vorher.generated_at}`);
        assert.equal(options.method, "PATCH");
        const neu = { ...vorher, ...JSON.parse(options.body) };
        rows.set(neu.id, neu);
        quittungsschreibvorgaenge++;
        return [neu];
      }
    })
  };
  const paket = await M.speicherePaket({ profile, userId: profile.id, tag, briefing, lageAnsicht, storage: store,
    now: zeit("07:10:18") });
  assert.equal(paket.beleg.vollstaendig, false);
  function quittung(status, row, uhr) {
    return L.quittung({ tenantId: profile.id, berlinTag: tag, status, erzeugtAm: zeit(uhr),
      fensterStart: "2026-12-17T15:00:00Z", signatur: L.inhaltsSignatur(row.payload.briefing),
      ausgabeBeleg: A.ausPaket(row, 2) });
  }
  const alt = quittung(L.STATUS_ERFOLG, paket.zeile, "07:10:19");
  rows.set(receiptId, { id: receiptId, user_id: profile.id, slot: L.SLOT_ERFOLG, generated_at: alt.erzeugtAm, payload: alt });
  const lese = now => D.lese({ userId: profile.id, profile, now, storage: store });
  assert.equal((await lese(zeit("07:20:00"))).frischeKontext.lauf.status, L.STATUS_INCOMPLETE);

  const neu = structuredClone(briefing);
  neu.currentHelmutState.versorgung.informationsluecken.pop();
  const teilfassung = await M.speicherePaket({ profile, userId: profile.id, tag, briefing: neu,
    lageAnsicht, storage: store, now: zeit("07:48:55") });
  const falschesGruen = await L.schreibeQuittung(store, quittung(L.STATUS_ERFOLG, teilfassung.zeile, "07:48:56"));
  assert.equal(falschesGruen.verifiziert, false);
  assert.equal(falschesGruen.fehler, "v3-store-error");
  assert.equal(quittungsschreibvorgaenge, 0);

  const nachgeholt = await nachzug.nachziehen({ now: () => zeit("07:48:56"), storage: store,
    ladeProfile: async () => [profile], deps: { isActiveMandate: () => true },
    quellenBis: zeit("06:45:00").getTime(), buildBriefing: () => assert.fail("Vorhandene Teilfassung noch einmal gebaut") });
  assert.equal(nachgeholt.teilstandVeroeffentlicht, 1);
  assert.equal(nachgeholt.aufgewertet, 0);
  assert.equal(nachgeholt.gruende["nicht-vollstaendig"], 1);
  assert.equal(quittungsschreibvorgaenge, 1);
  const quittiert = rows.get(receiptId).payload;
  assert.equal(quittiert.status, L.STATUS_INCOMPLETE);
  assert.equal(Object.hasOwn(quittiert, "ausgabeBeleg"), false);
  assert.deepEqual(quittiert.teilAusgabeBeleg, A.ausPaket(teilfassung.zeile, 2));

  const ausgabe = await lese(zeit("07:49:00"));
  assert.equal(ausgabe.briefing.paketStatus.vollstaendig, false);
  assert.equal(ausgabe.briefing.paketStatus.quittungGebunden, true);
  assert.equal(ausgabe.briefing.currentHelmutState.tagesAnlass, null);
  assert.deepEqual(ausgabe.briefing.currentHelmutState.items, []);
  assert.equal(ausgabe.briefing.currentHelmutState.versorgung.informationsluecken.length, 12);
  assert.equal(ausgabe.briefing.currentRadarState.status, "stale");
  assert.equal(ausgabe.briefing.lageBriefing.paragraphs.length, lageAnsicht.paragraphs.length);
  assert.ok(ausgabe.briefing.lageBriefing.paragraphs.length > 0);
  assert.equal(F.beurteileFrische(ausgabe.frischeKontext).grund, F.GRUND.LAUF_UNVOLLSTAENDIG);
  const kunden = require("../server").__prepareBriefingResponse(ausgabe.briefing,
    { frischeKontext: ausgabe.frischeKontext, compact: true });
  const { html } = require("./lib/briefing-ansichten")(kunden, zeit("07:49:00").toISOString(), profile);
  assert.match(html.briefing, /data-ui-stand/);
  assert.doesNotMatch(html.briefing, /vorläufig|teilweise|unvollständig/i);
  assert.doesNotMatch(html.briefing, /\bui-briefing-hero\b/);
  assert.ok(html.briefing.includes(lageAnsicht.paragraphs[0].text));
  assert.ok(html.lage.includes(lageAnsicht.paragraphs[0].text));
  assert.ok(html.lage.includes(quelle.url));
  assert.ok(html.radar.includes(radarTitel));
  assert.match(html.radar, /Neueste Quelle vom /);
  assert.match(html.radar, /data-radar-stand>Stand: heute, 07:4\d Uhr/);
  assert.doesNotMatch(html.radar, /teilweise|erforderlichen Quellen/i);

  // Der Vorgänger kennt ausschließlich das Feld ausgabeBeleg. Sein ungebundener
  // Lesepfad muss den Teilstand auch nach einer Rücknahme ausliefern können.
  delete quittiert.teilAusgabeBeleg;
  const rueckweg = (await lese(zeit("07:49:01"))).briefing;
  assert.equal(rueckweg.paketStatus.quittungGebunden, false);
  assert.equal(rueckweg.paketStatus.vollstaendig, false);
  assert.deepEqual(rueckweg.lageBriefing.paragraphs, ausgabe.briefing.lageBriefing.paragraphs);

  // Im ersten Quellenfenster auf dem neuen Release gab es keine neue
  // Paketfassung. Die alte Erfolgsquittung blieb exakt an den Teilstand gebunden.
  const historisch = quittung(L.STATUS_ERFOLG, teilfassung.zeile, "07:48:56");
  rows.set(receiptId, { ...rows.get(receiptId), generated_at: historisch.erzeugtAm, payload: historisch });
  const vorher = structuredClone(rows.get(teilfassung.zeile.id));
  const folgefenster = { storage: store, ladeProfile: async () => [profile],
    quellenBis: zeit("06:45:00").getTime(), deps: { isActiveMandate: () => true },
    buildBriefing: async () => neu, buildLage: async () => lageAnsicht };
  const berichtigt = await nachzug.nachziehen({ ...folgefenster, now: () => zeit("11:15:40") });
  assert.equal(berichtigt.teilstandVeroeffentlicht, 1);
  assert.equal(berichtigt.aufgewertet, 0);
  assert.deepEqual(rows.get(teilfassung.zeile.id), vorher);
  const beleg = rows.get(receiptId).payload;
  assert.equal(beleg.status, L.STATUS_INCOMPLETE);
  assert.deepEqual(beleg.teilAusgabeBeleg, A.ausPaket(vorher, 2));
  assert.deepEqual(beleg.vorherigeQuittung, historisch);
  const teilansicht = (await lese(zeit("11:15:41"))).briefing;
  assert.equal(teilansicht.paketStatus.vollstaendig, false);
  assert.equal(teilansicht.paketStatus.quittungGebunden, true);
  assert.deepEqual(teilansicht.lageBriefing.paragraphs, ausgabe.briefing.lageBriefing.paragraphs);
  assert.deepEqual(teilansicht.currentRadarState, ausgabe.briefing.currentRadarState);
  assert.equal((await nachzug.nachziehen({ ...folgefenster, now: () => zeit("11:30:40") })).teilstandVeroeffentlicht, 0);
  assert.equal(quittungsschreibvorgaenge, 2);
});

test("Belegte Ruhelage ohne neue Vorgänge besteht, eine leere Tagespriorität bleibt unvollständig", () => {
  const { text } = beispiel.fixture();
  const lage = text.payload;
  const stand = { status: "empty", emptyState: { kind: "quiet" }, items: [],
    versorgung: { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] } };
  const briefing = { available: false, items: [], currentHelmutState: stand, currentRadarState: {} };
  assert.equal(B.pruefeInhalt(briefing, lage).strukturellVollstaendig, true);
  stand.versorgung.informationsluecken = luecken;
  assert.ok(B.pruefeInhalt(briefing, lage).fehler.includes("quellenversorgung-unvollstaendig"));
  briefing.available = true;
  briefing.items = beispiel.briefing.items;
  briefing.currentHelmutState = { status: "fresh", tagesAnlass: beispiel.briefing.currentHelmutState.tagesAnlass };
  assert.ok(B.pruefeInhalt(briefing, lage).fehler.includes("briefing-ohne-sichtbaren-vorgang"));
  briefing.items = beispiel.briefing.items.slice(0, 1);
  briefing.currentHelmutState = beispiel.briefing.currentHelmutState;
  assert.equal(B.pruefeInhalt(briefing, lage).strukturellVollstaendig, true);
});

test("Erholte Quellenversorgung wird auch ohne Tagesanlass als gebundener Teilstand veröffentlicht", async () => {
  const { profile, day } = beispiel;
  const { text } = beispiel.fixture();
  text.payload.generatedAt = new Date(`${day}T04:50:00Z`).toISOString();
  const briefing = structuredClone(beispiel.briefing);
  briefing.items = briefing.items.map((item, index) => ({ ...item,
    title: `Synthetische Information ${index + 1}`, summary: `Belegter Synthetiktext ${index + 1}` }));
  briefing.currentHelmutState = { profileId: profile.id, status: "empty",
    emptyState: { kind: "gap", headline: "Abdeckung des Morgenbriefings offen",
      detail: "Die Abdeckung der mandatsrelevanten Informationsbereiche konnte nicht vollständig bestätigt werden." },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    versorgung: { version: 1, zustand: "offen", informationsluecken: ["Testbereich 1", "Testbereich 2"], artikelLuecken: 7 } };
  const lageAnsicht = B.lageAusgabe(text.payload);
  const quelle = lageAnsicht.paragraphs[0].sources[0];
  briefing.currentRadarState = { status: "stale", lastUpdated: quelle.publishedAt,
    mentions: [{ title: "Älterer belegter Radarhinweis", sourceUrl: quelle.url, publishedAt: quelle.publishedAt }] };
  const tag = day, rows = new Map([[`bf-${profile.id}-lage-${tag}`, text]]);
  const receiptId = L.laufId(profile.id, tag), neuZeit = new Date(`${tag}T07:00:00Z`);
  let quittungsschreibvorgaenge = 0;
  const store = {
    assertTenant: S.assertTenant,
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, date) => structuredClone(rows.get(`bf-${id}-${slot}-${date}`) || null),
    insertRenderedBriefingV3: async row => { rows.set(row.id, structuredClone(row)); return { saved: true }; },
    ergaenzeUnvollstaendigesBriefing: async (vorher, row) => {
      assert.deepEqual(vorher, rows.get(vorher.id));
      rows.set(row.id, structuredClone(row)); return { saved: true };
    },
    getBriefingFenstergrundlage: async (userId, date) => {
      const row = rows.get(`bf-${userId}-mandatsbriefing-${date}`);
      return row ? { id: row.id, user_id: row.user_id, slot: row.slot, generated_at: row.generated_at,
        briefing: row.payload.briefing, inhaltHash: row.payload.inhaltHash,
        erzeugtAm: row.payload.erzeugtAm, profilHash: row.payload.profilHash } : null;
    },
    saveRenderedBriefingV3: (entry, opts) => S.saveRenderedBriefingV3(entry, {
      ...opts, bereit: true, lese: store.getRenderedBriefingV3,
      request: async (url, options) => {
        const vorher = rows.get(receiptId);
        const neu = { ...vorher, ...JSON.parse(options.body) };
        rows.set(neu.id, neu);
        quittungsschreibvorgaenge += 1;
        return [neu];
      }
    })
  };
  const paket = await M.speicherePaket({ profile, userId: profile.id, tag, briefing, lageAnsicht,
    storage: store, now: new Date(`${tag}T05:10:18Z`) });
  assert.equal(paket.beleg.vollstaendig, false);
  const q = L.quittung({ tenantId: profile.id, berlinTag: tag, status: L.STATUS_INCOMPLETE,
    erzeugtAm: new Date(`${tag}T05:10:19Z`), fensterStart: `${tag}T04:45:00Z`,
    signatur: L.inhaltsSignatur(paket.zeile.payload.briefing), ausgabeBeleg: A.ausPaket(paket.zeile, 2) });
  delete q.ausgabeBeleg;
  q.teilAusgabeBeleg = A.ausPaket(paket.zeile, 2);
  rows.set(receiptId, { id: receiptId, user_id: profile.id, slot: L.SLOT_ERFOLG,
    generated_at: q.erzeugtAm, payload: q });
  const vorher = (await D.lese({ userId: profile.id, profile, now: new Date(`${tag}T05:11:00Z`),
    storage: store })).briefing;
  assert.equal(vorher.currentHelmutState.versorgung.zustand, "offen");

  const neu = structuredClone(briefing);
  neu.currentHelmutState.versorgung = { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] };
  neu.currentHelmutState.emptyState = { kind: "gap", headline: "Fachliche Einordnung noch offen",
    detail: "Für Quellen im aktuellen Briefingfenster ist die fachliche Zuordnung noch nicht bestätigt." };
  const quellenBis = require("../lib/helmut/quellen-tagesbetrieb").zeiten(neuZeit.getTime()).redaktionsschluss;
  const bericht = await nachzug.nachziehen({ now: () => neuZeit, storage: store,
    ladeProfile: async () => [profile], quellenBis,
    deps: { isActiveMandate: () => true, leseVersorgung: async () => neu.currentHelmutState.versorgung },
    buildBriefing: async () => neu, buildLage: async () => lageAnsicht });

  assert.equal(bericht.teilstandVeroeffentlicht, 1);
  assert.equal(quittungsschreibvorgaenge, 1);
  const gelesen = await D.lese({ userId: profile.id, profile, now: new Date(`${tag}T07:00:30Z`), storage: store });
  const nachher = gelesen.briefing;
  assert.deepEqual(nachher.currentHelmutState.versorgung, neu.currentHelmutState.versorgung);
  assert.equal(nachher.currentHelmutState.emptyState.headline, "Fachliche Einordnung noch offen");
  assert.equal(nachher.paketStatus.vollstaendig, false);
  assert.equal(nachher.paketStatus.quittungGebunden, true);
  assert.ok(nachher.paketStatus.fehler.includes("briefing-ohne-tagesanlass"));
  assert.ok(!nachher.paketStatus.fehler.includes("quellenversorgung-unvollstaendig"));
  assert.equal(nachher.vorlaeufigerBriefingstand?.zustand, "vorlaeufig");
  assert.equal(nachher.vorlaeufigerBriefingstand?.quellenversorgung, "kein-bekannter-rueckstand");
  assert.equal(nachher.vorlaeufigerBriefingstand?.quittungGebunden, true);
  assert.equal(nachher.vorlaeufigerBriefingstand?.absaetze.length, 2);
  const sichtbar = require("../server").__decorateBriefingFreshness(nachher, gelesen.frischeKontext);
  assert.notEqual(sichtbar.currentHelmutState.staleState, true);
  const ui = ladeTeilstandUi(new Date(`${tag}T07:01:00Z`).getTime());
  ui.set({ briefing: sichtbar, profile, activePoliticianId: profile.id });
  const absaetze = ui.absaetze(sichtbar.currentHelmutState);
  assert.equal(absaetze.length, 2, "gepruefte Lage-Absaetze bleiben nach bestaetigter Versorgung sichtbar");
  const html = ui.render(sichtbar.currentHelmutState);
  assert.match(html, /data-ui-briefing-teilstand/);
  assert.ok(absaetze.every(p => html.includes(p.text)));
});

test("Erholter Lage-Volltext mit neuer Quellenbindung ersetzt den gebundenen Teilstand im Paketnachzug", async () => {
  const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
  const datei = path.join(__dirname, "lage-teilstand-test.js");
  const quelltext = fs.readFileSync(datei, "utf8");
  const ende = quelltext.indexOf("\nasync function main()");
  assert.ok(ende > 0);
  const hilfe = new Module(datei, module);
  hilfe.filename = datei; hilfe.paths = module.paths;
  hilfe._compile(quelltext.slice(0, ende) + "\nmodule.exports={fixture};", datei);
  const f = await hilfe.exports.fixture({ packageNow: false });
  const { profile, day, now, storage, view } = f;
  const briefing = structuredClone(f.briefing);
  briefing.currentHelmutState = { profileId: profile.id, status: "empty",
    emptyState: { kind: "gap", headline: "Abdeckung des Morgenbriefings offen" },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    versorgung: { version: 1, zustand: "offen", informationsluecken: ["Testbereich 1"] } };
  briefing.currentRadarState = { status: "stale", anzeige: { status: "stale", dynamics: [] } };
  f.rows.set(`bf-${profile.id}-lage-${day}`, null);
  const paket = await M.speicherePaket({ profile, userId: profile.id, tag: day, briefing,
    lageAnsicht: view, storage, now });
  assert.equal(paket.beleg.vollstaendig, false);
  const rid = L.laufId(profile.id, day);
  const q = L.quittung({ tenantId: profile.id, berlinTag: day, status: L.STATUS_INCOMPLETE,
    erzeugtAm: now, fensterStart: `${day}T04:45:00Z`,
    signatur: L.inhaltsSignatur(paket.zeile.payload.briefing), ausgabeBeleg: A.ausPaket(paket.zeile, 2) });
  delete q.ausgabeBeleg;
  q.teilAusgabeBeleg = A.ausPaket(paket.zeile, 2);
  f.rows.set(rid, { id: rid, user_id: profile.id, slot: L.SLOT_ERFOLG, generated_at: q.erzeugtAm, payload: q });
  f.storage.saveRenderedBriefingV3 = (entry, opts) => S.saveRenderedBriefingV3(entry, {
    ...opts, bereit: true, lese: f.storage.getRenderedBriefingV3,
    request: async (url, options) => {
      const vorher = f.rows.get(rid);
      const neu = { ...vorher, ...JSON.parse(options.body) };
      f.rows.set(neu.id, neu);
      return [neu];
    }
  });
  const vorher = (await D.lese({ userId: profile.id, profile, now: new Date(now.getTime() + 1000),
    storage })).briefing.lageBriefing;
  assert.equal(vorher.paragraphs.length, 1);
  assert.equal(vorher.teilstand.vollstaendig, false);
  const neuVoll = structuredClone(f.full);
  neuVoll.payload.koSetHash = "d".repeat(32);
  neuVoll.generated_at = neuVoll.payload.generatedAt = new Date(now.getTime() + 600000).toISOString();
  assert.equal(require("../lib/helmut/lage-quellenbeleg").gespeicherterTextGueltig(neuVoll.payload), true);
  const neuAnsicht = B.lageAusgabe(neuVoll.payload);
  assert.equal(neuAnsicht.paragraphs.length, 2);
  f.rows.set(`bf-${profile.id}-lage-${day}`, neuVoll);
  const zeit = new Date(now.getTime() + 3600000);
  const quellenBis = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
  const neuBriefing = structuredClone(briefing);
  neuBriefing.currentHelmutState.versorgung = { version: 1, zustand: "offen", informationsluecken: ["Testbereich 1"] };
  const bericht = await nachzug.nachziehen({ now: () => zeit, storage,
    ladeProfile: async () => [profile], quellenBis,
    deps: { isActiveMandate: () => true,
      leseVersorgung: async () => neuBriefing.currentHelmutState.versorgung },
    buildBriefing: async () => neuBriefing, buildLage: async () => neuAnsicht });
  assert.equal(bericht.teilstandVeroeffentlicht, 1);
  const nachher = (await D.lese({ userId: profile.id, profile,
    now: new Date(zeit.getTime() + 1000), storage })).briefing;
  assert.equal(nachher.lageBriefing.paragraphs.length, 2);
  assert.equal(nachher.lageBriefing.teilstand, undefined);
  assert.equal(nachher.paketStatus.vollstaendig, false);
  assert.equal(nachher.paketStatus.quittungGebunden, true);
});

test("Vollstaendiger Nachzug mit neuem Tagesanlass und Lage-Volltext hat Vorrang vor der Teilfassung", async () => {
  const { profile } = beispiel;
  const altBriefing = structuredClone(beispiel.briefing);
  altBriefing.currentHelmutState = { profileId: profile.id, status: "empty",
    emptyState: { kind: "gap", headline: "Abdeckung des Morgenbriefings offen" },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    versorgung: { version: 1, zustand: "offen", informationsluecken: ["Testbereich 1"] } };
  altBriefing.currentRadarState = { status: "stale", anzeige: { status: "stale", dynamics: [] } };
  const f = await teilstandBestand(altBriefing);
  const { day, now, storage, rows, rid } = f;
  const vorher = (await D.lese({ userId: profile.id, profile, now: new Date(now.getTime() + 1000),
    storage })).briefing.lageBriefing;
  assert.equal(vorher.teilstand.vollstaendig, false);
  const { neuVoll, neuAnsicht } = neueVolltextLage(f);
  const neuBriefing = structuredClone(f.briefing);
  neuBriefing.currentHelmutState = { ...structuredClone(beispiel.briefing.currentHelmutState),
    profileId: profile.id,
    versorgung: { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] } };
  assert.equal(B.pruefeInhalt(neuBriefing, neuVoll.payload, neuAnsicht).strukturellVollstaendig, true);
  const zeit = new Date(now.getTime() + 3600000);
  const quellenBis = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
  const bericht = await nachzug.nachziehen({ now: () => zeit, storage,
    ladeProfile: async () => [profile], quellenBis,
    deps: { isActiveMandate: () => true,
      leseVersorgung: async () => neuBriefing.currentHelmutState.versorgung },
    buildBriefing: async () => neuBriefing, buildLage: async () => neuAnsicht });
  assert.equal(bericht.aufgewertet, 1);
  assert.equal(bericht.teilstandVeroeffentlicht, 0);
  assert.equal(rows.get(rid).payload.status, L.STATUS_ERFOLG);
  const nachher = (await D.lese({ userId: profile.id, profile,
    now: new Date(zeit.getTime() + 1000), storage })).briefing;
  assert.equal(rows.get(f.paket.zeile.id).payload.pruefung.strukturellVollstaendig, true);
  assert.equal(nachher.paketStatus.kategorien.lage, "vollstaendig");
  assert.equal(nachher.paketStatus.fehler.includes("lage-teilstand"), false);
  assert.equal(nachher.paketStatus.fehler.includes("briefing-ohne-tagesanlass"), false);
  assert.equal(nachher.lageBriefing.paragraphs.length, 2);
  assert.equal(nachher.lageBriefing.teilstand, undefined);
  assert.ok(rows.get(f.paket.zeile.id).payload.briefing.currentHelmutState.tagesAnlass?.documentIds?.length,
    "der frische Tagesanlass bleibt im vollstaendigen Paket erhalten");
});

test("Informationsstatus uebernimmt nur zusammen mit belegter Karte und richtigem Fenster", async () => {
  const { profile } = beispiel;
  const altBriefing = structuredClone(beispiel.briefing);
  altBriefing.currentHelmutState = { profileId: profile.id, status: "empty",
    emptyState: { kind: "gap", headline: "Abdeckung des Morgenbriefings offen" },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    versorgung: { version: 1, zustand: "offen", informationsluecken: ["Testbereich 1"] } };
  altBriefing.currentRadarState = { status: "stale", anzeige: { status: "stale", dynamics: [] } };
  const f = await teilstandBestand(altBriefing);
  const { day, now, storage } = f;
  const infoZeit = new Date(`${day}T07:00:00Z`);
  const beleg = f.full.payload.quellen[0].quellenbelege[0];
  const artikel = { title: beleg.titel, url: beleg.url, publishedAt: beleg.veroeffentlichtAm };
  const infoBriefing = structuredClone(f.briefing);
  infoBriefing.items = [...infoBriefing.items, { vorgangId: "vg-synth-3", id: "vg-synth-3",
    primarySource: artikel, decision: "Beobachten", aktuellerInformationsbeleg: true,
    title: "Neue belegte Information", summary: "Belegte synthetische Zusammenfassung.",
    whyItMatters: "Die Meldung betrifft Ihren Ausschuss." }];
  infoBriefing.currentHelmutState = { profileId: profile.id, status: "empty",
    emptyState: { kind: "information", headline: "Aktuelle Informationen für Ihr Mandat" },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    generatedAt: infoZeit.toISOString(), informationsfensterStart: `${day}T00:00:00Z`,
    versorgung: { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] } };
  assert.equal(B.istInformationsbriefing(infoBriefing), true);
  const zeit = new Date(now.getTime() + 3600000);
  const quellenBis = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
  const bericht = await nachzug.nachziehen({ now: () => zeit, storage,
    ladeProfile: async () => [profile], quellenBis,
    deps: { isActiveMandate: () => true,
      leseVersorgung: async () => infoBriefing.currentHelmutState.versorgung },
    buildBriefing: async () => infoBriefing, buildLage: async () => f.view });
  assert.equal(bericht.teilstandVeroeffentlicht, 1);
  const nachher = (await D.lese({ userId: profile.id, profile,
    now: new Date(zeit.getTime() + 1000), storage })).briefing;
  assert.equal(nachher.currentHelmutState.emptyState.kind, "information");
  assert.equal(nachher.currentHelmutState.informationsfensterStart, `${day}T00:00:00Z`);
  assert.equal(B.istInformationsbriefing(nachher), true, "Informationsstatus braucht die belegte Karte im Fenster");
  assert.equal(nachher.paketStatus.vollstaendig, false);
  assert.equal(nachher.paketStatus.quittungGebunden, true);
});

test("Lage-Ersatz verlangt eine bestaetigte Lagezeile und laesst den Teilstand sonst ungenullt", async () => {
  const { profile } = beispiel;
  const altBriefing = structuredClone(beispiel.briefing);
  altBriefing.currentHelmutState = { profileId: profile.id, status: "empty",
    emptyState: { kind: "gap", headline: "Abdeckung des Morgenbriefings offen" },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    versorgung: { version: 1, zustand: "offen", informationsluecken: ["Testbereich 1"] } };
  altBriefing.currentRadarState = { status: "stale", anzeige: { status: "stale", dynamics: [] } };
  const f = await teilstandBestand(altBriefing);
  const { profile: p, day, now, storage, rows } = f;
  const vorher = (await D.lese({ userId: p.id, profile: p, now: new Date(now.getTime() + 1000),
    storage })).briefing;
  assert.equal(vorher.lageBriefing.paragraphs.length, 1);
  assert.equal(vorher.lageBriefing.teilstand.vollstaendig, false);
  const { neuAnsicht } = neueVolltextLage(f);
  rows.set(`bf-${p.id}-lage-${day}`, null);
  const neuBriefing = structuredClone(altBriefing);
  neuBriefing.currentHelmutState = { ...altBriefing.currentHelmutState,
    emptyState: { kind: "gap", headline: "Fachliche Einordnung noch offen",
      detail: "Fuer Quellen im aktuellen Briefingfenster ist die fachliche Zuordnung noch nicht bestaetigt." },
    versorgung: { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] } };
  const zeit = new Date(now.getTime() + 3600000);
  const quellenBis = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
  await nachzug.nachziehen({ now: () => zeit, storage, ladeProfile: async () => [p], quellenBis,
    deps: { isActiveMandate: () => true,
      leseVersorgung: async () => neuBriefing.currentHelmutState.versorgung },
    buildBriefing: async () => neuBriefing, buildLage: async () => neuAnsicht });
  const zeile = rows.get(`bf-${p.id}-mandatsbriefing-${day}`);
  assert.ok(zeile.payload.lage, "Teilstand darf bei fehlender bestaetigter Lagezeile nicht genullt werden");
  assert.equal(Object.hasOwn(zeile.payload.lage, "provenienz"), true);
  const nachher = (await D.lese({ userId: p.id, profile: p, now: new Date(zeit.getTime() + 1000),
    storage })).briefing;
  assert.equal(nachher.lageBriefing.paragraphs.length, 1);
  assert.equal(nachher.lageBriefing.teilstand.vollstaendig, false);
});

test("Lage-Ersatz reicht die bestaetigte Lagezeile als erwarteteLage weiter und bricht bei paralleler Aenderung ab", async () => {
  const { profile } = beispiel;
  const altBriefing = structuredClone(beispiel.briefing);
  altBriefing.currentHelmutState = { profileId: profile.id, status: "empty",
    emptyState: { kind: "gap", headline: "Abdeckung des Morgenbriefings offen" },
    primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    versorgung: { version: 1, zustand: "offen", informationsluecken: ["Testbereich 1"] } };
  altBriefing.currentRadarState = { status: "stale", anzeige: { status: "stale", dynamics: [] } };
  const f = await teilstandBestand(altBriefing);
  const { profile: p, day, now, storage, rows } = f;
  const { neuVoll, neuAnsicht } = neueVolltextLage(f);
  const parallel = structuredClone(neuVoll);
  parallel.generated_at = parallel.payload.generatedAt = new Date(now.getTime() + 700000).toISOString();
  const vorherZeile = structuredClone(rows.get(`bf-${p.id}-mandatsbriefing-${day}`));
  const neuBriefing = structuredClone(altBriefing);
  neuBriefing.currentHelmutState = { ...altBriefing.currentHelmutState,
    emptyState: { kind: "gap", headline: "Fachliche Einordnung noch offen",
      detail: "Fuer Quellen im aktuellen Briefingfenster ist die fachliche Zuordnung noch nicht bestaetigt." },
    versorgung: { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] } };
  const zeit = new Date(now.getTime() + 3600000);
  const quellenBis = require("../lib/helmut/quellen-tagesbetrieb").zeiten(zeit.getTime()).redaktionsschluss;
  let erwartet = null, aufrufe = 0;
  const bericht = await nachzug.nachziehen({ now: () => zeit, storage, ladeProfile: async () => [p], quellenBis,
    deps: { isActiveMandate: () => true,
      leseVersorgung: async () => neuBriefing.currentHelmutState.versorgung },
    buildBriefing: async () => neuBriefing, buildLage: async () => neuAnsicht,
    speicherePaket: async args => {
      aufrufe += 1;
      erwartet = args.erwarteteLage;
      rows.set(`bf-${p.id}-lage-${day}`, parallel);
      return M.speicherePaket(args);
    } });
  assert.equal(aufrufe, 1);
  assert.ok(erwartet, "bestaetigte Lagezeile muss als erwarteteLage an den Speicher gehen");
  assert.equal(erwartet.payload.generatedAt, neuVoll.payload.generatedAt);
  assert.equal(bericht.gruende["briefing-lage-zwischenzeitlich-geaendert"], 1);
  assert.deepEqual(rows.get(`bf-${p.id}-mandatsbriefing-${day}`), vorherZeile);
});
