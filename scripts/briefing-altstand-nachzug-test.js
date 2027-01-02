"use strict";

// Reiner Lese-Nachzug fuer gespeicherte Briefings von vor dem Anzeigetitel-
// Adapter: Kurztitel aus gespeicherten Belegfeldern, neuer belegter Kopf nur
// bei Versorgungsstand "offen". Keine Entscheidungen/Scores/Daten aendern sich;
// kein Modell, kein Netz, keine Schreibzugriffe.
const A = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const N = require("../lib/helmut/briefing-altstand-nachzug");

const now = new Date("2026-12-04T14:10:00Z");
const quelle = { title: "Folgen des Urteils des Bundesarbeitsgerichts zur Beitragspflicht von Betrieben der Rohr- und Kanaltechnik",
  url: "https://example.invalid/dokument", publishedAt: "2026-12-03T00:00:00Z" };
const karte = { id: "item-1", vorgangId: "vg-1", decision: "Sofort reagieren", finalScore: 74,
  title: "Die AfD-Fraktion hat im Bundestag eine Kleine Anfrage zu den Folgen eines Urteils eingebracht.",
  summary: "Die AfD-Fraktion hat im Bundestag eine Kleine Anfrage zu den Folgen eines Urteils eingebracht.",
  primarySource: quelle, sources: [quelle] };
const leer = { mentions: [], dynamics: [], articles: [], environment: { party: [], committees: [], constituency: [] } };
const zustand = (extra = {}) => ({ status: "empty",
  emptyState: { kind: "gap", headline: N.ALTER_KOPF, detail: "Für Quellen im aktuellen Briefingfenster ist die fachliche Zuordnung noch nicht bestätigt." },
  versorgung: { version: 1, zustand: "offen" }, ...extra });

function paket(extra = {}) {
  return { available: true, items: [structuredClone(karte)],
    personalizedRecommendations: [structuredClone(karte)],
    currentHelmutState: zustand(),
    executiveSummary: "Kein belegter Hauptvorgang verfügbar.",
    helmutAssessment: { assessment: "Kein belegter Hauptvorgang verfügbar.", greeting: "Guten Tag." },
    ...extra };
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("fehlender Anzeigetitel wird aus der gespeicherten Primaerquelle belegt", () => {
  const out = N.nachzug(paket(), now);
  A.equal(out.items[0].displayTitle, "Folgen des Urteils des Bundesarbeitsgerichts zur Beitragspflicht von Betrieben");
  A.ok(out.items[0].displayTitle.length <= 80);
  A.ok(quelle.title.startsWith(out.items[0].displayTitle));
  A.equal(out.personalizedRecommendations[0].displayTitle, out.items[0].displayTitle);
  A.deepEqual(out.aktuellerLesestand, { gespeicherterStandVeraltet: false, reinLesend: true,
    anzeigetitelNachgezogen: true });
});

test("vorhandener Anzeigetitel und vorhandener Kopf bleiben unveraendert", () => {
  const mitTitel = paket({ items: [{ ...structuredClone(karte), displayTitle: "Belegter Kurztitel" }],
    personalizedRecommendations: [], currentHelmutState: { status: "empty",
      emptyState: { kind: "gap", headline: "Kein neuer Tagesanlass — Stand in der Lage" },
      versorgung: { version: 1, zustand: "offen" } } });
  const vorher = JSON.stringify(mitTitel);
  A.equal(N.nachzug(mitTitel, now), mitTitel);
  A.equal(JSON.stringify(mitTitel), vorher);
});

test("belegter Stand 'offen' ersetzt den alten Fachstatuskopf und die Leermeldung", () => {
  const out = N.nachzug(paket(), now);
  A.equal(out.currentHelmutState.emptyState.headline, N.NEUER_KOPF);
  A.equal(out.currentHelmutState.emptyState.detail, N.NEUER_DETAIL);
  A.equal(out.currentHelmutState.emptyState.kind, "gap");
  A.equal(out.currentHelmutState.versorgung.zustand, "offen");
  A.equal(out.executiveSummary, "Kein neuer Tagesanlass. Belegter Stand: "
    + "Folgen des Urteils des Bundesarbeitsgerichts zur Beitragspflicht von Betrieben.");
  A.equal(out.helmutAssessment.assessment, out.executiveSummary);
  A.equal(out.helmutAssessment.greeting, "Guten Tag.");
  A.equal(out.items[0].decision, "Sofort reagieren");
  A.equal(out.items[0].finalScore, 74);
});

test("Versorgungsstand 'unbekannt' behauptet keinen Tagesstand", () => {
  const out = N.nachzug(paket({ currentHelmutState: zustand({ versorgung: { version: 1, zustand: "unbekannt" } }) }), now);
  A.equal(out.currentHelmutState.emptyState.headline, N.ALTER_KOPF);
  A.equal(out.executiveSummary, "Kein belegter Hauptvorgang verfügbar.");
  A.ok(out.items[0].displayTitle);
});

test("ohne bewerteten Vorgang bleibt der alte Kopf erhalten", () => {
  const ohne = paket({ items: [{ ...structuredClone(karte), decision: "Ignorieren" }],
    personalizedRecommendations: [] });
  const out = N.nachzug(ohne, now);
  A.equal(out.currentHelmutState.emptyState.headline, N.ALTER_KOPF);
  A.ok(out.items[0].displayTitle);
});

test("Paket ohne Karten bleibt unveraendert", () => {
  const ohne = { reason: "tagespaket-fehlt" };
  A.equal(N.nachzug(ohne, now), ohne);
});

test("App-Lesepfad wendet den Nachzug an, ohne den frischen Bau zu starten", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = source.indexOf("async function latestBriefingPayload(");
  const end = source.indexOf("\n// opts.slot", start);
  A.ok(start > 0 && end > start);
  const radar = { lese: async () => [], ergaenze: (briefing) => ({ ...briefing, currentRadarState: structuredClone(leer) }) };
  const sandbox = {
    url: new URL("https://local.invalid/api/briefing"), previewMode: false, compact: true, storageModul: {},
    v3StoreReady: () => true, quellenTagesbetrieb: { zeiten: () => ({ frist: 0, redaktionsschluss: 1 }) },
    withTimeout: (versprechen) => versprechen, prepareBriefingResponse: (wert) => wert,
    radarVeroeffentlichungen: radar,
    buildV3Briefing: () => A.fail("Kein frischer Bau im App-Lesepfad"),
    buildLageBriefing: () => A.fail("Keine frische Lage im App-Lesepfad"),
    require: (name) => {
      if (name === "./lib/helmut/tagespaket-auslieferung") return { lese: async () => ({ briefing: paket(), frischeKontext: null }) };
      if (name === "./lib/helmut/radar-veroeffentlichungen") return radar;
      if (name === "./lib/helmut/parlamentsbelege-produkt") return { ergaenzeAusgabe: async (b) => b };
      if (name === "./lib/helmut/briefing-altstand-nachzug") return N;
      throw new Error("Unerwartetes Modul: " + name);
    }
  };
  const fn = vm.runInNewContext(source.slice(start, end) + "\nlatestBriefingPayload", sandbox);
  const out = await fn({ politicianId: "synthetisch-start", profile: { id: "synthetisch-start" }, compact: true });
  A.equal(out.items[0].displayTitle, "Folgen des Urteils des Bundesarbeitsgerichts zur Beitragspflicht von Betrieben");
  A.equal(out.currentHelmutState.emptyState.headline, N.NEUER_KOPF);
  A.equal(out.aktuellerLesestand.anzeigetitelNachgezogen, true);
});

test("Tagesansichten-Neuaufbau laeuft nur auf Wunsch, nicht im App-Start", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = source.indexOf("async function latestBriefingPayload("), end = source.indexOf("\n// opts.slot", start);
  const baue = async tagesansichten => {
    let gebaut = 0, lageGebaut = 0;
    const geteilterLeser = async () => ({ alle: [], verstanden: [] });
    const radar = { lese: async () => [], ergaenze: b => b };
    const sandbox = { url: new URL("https://local.invalid/api/briefing"), previewMode: false, compact: true, storageModul: {},
      v3StoreReady: () => true, quellenTagesbetrieb: { zeiten: () => ({ frist: 0, redaktionsschluss: 1 }) },
      withTimeout: p => p, prepareBriefingResponse: w => w, radarVeroeffentlichungen: radar,
      paketKandidateneingang: mandat => {
        A.equal(mandat, "synthetisch-start");
        return { leseKandidaten: geteilterLeser };
      },
      buildV3Briefing: () => A.fail("Tagesradar darf kein Briefing aufbauen"),
      buildTagesradar: async (_profile, _mandat, opts) => { A.equal(opts.leseKandidaten, geteilterLeser); gebaut++; return null; },
      buildLageBriefing: async (_profile, opts) => { A.equal(opts.leseKandidaten, geteilterLeser); lageGebaut++; return null; },
      require: name => {
        if (name === "./lib/helmut/tagespaket-auslieferung") return { lese: async () => ({ briefing: { ...paket(), redaktionsschluss: new Date(1).toISOString() }, frischeKontext: null }),
          aktualisiereTagesansichten: s => s };
        if (name === "./lib/helmut/radar-veroeffentlichungen") return radar;
        if (name === "./lib/helmut/parlamentsbelege-produkt") return { brauchtStaende: () => false, ergaenzeAusgabe: async b => b };
        if (name === "./lib/helmut/briefing-altstand-nachzug") return N;
        throw new Error("Unerwartetes Modul: " + name);
      } };
    const fn = vm.runInNewContext(source.slice(start, end) + "\nlatestBriefingPayload", sandbox);
    await fn({ politicianId: "synthetisch-start", profile: { id: "synthetisch-start" }, compact: true, ...(tagesansichten === undefined ? {} : { tagesansichten }) });
    return { gebaut, lageGebaut };
  };
  A.deepEqual(await baue(undefined), { gebaut: 1, lageGebaut: 1 });
  A.deepEqual(await baue(false), { gebaut: 0, lageGebaut: 0 });
});

test("Lage wartet nicht auf laufende Rohbeleglesung anderer Ansichten", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const start = source.indexOf("function paketKandidateneingang("), end = source.indexOf("\nconst AUSSAGEN_DATEN", start);
  let angefangen, belegt;
  const liest = new Promise(resolve => { angefangen = resolve; });
  const wartet = new Promise(resolve => { belegt = resolve; });
  const leser = vm.runInNewContext(source.slice(start, end) + "\npaketKandidateneingang", {
    require: () => require("../lib/helmut/publication-eligibility"),
    koScanLimit: 500, listKnowledgeObjects: async () => [],
    storageModul: {
      getPruefSourcesByVorgaenge: () => { angefangen(); return wartet; },
      bereiteVorgangsquellenAuf: async docs => docs,
      bereitePruefquellenAuf: async docs => docs
    }
  })("synthetisch-start");
  const policy = require("../lib/helmut/publication-eligibility").current();
  const kandidaten = [{ id: "ko-a", vorgang_id: "a" }, { id: "ko-b", vorgang_id: "b" }];
  const briefing = leser.leseQuellen("synthetisch-start", kandidaten, policy);
  await liest;
  const status = await Promise.race([
    leser.leseQuellen("synthetisch-start", kandidaten.slice(0, 1), policy, true)
      .then(result => Object.keys(result).length ? "belegt" : "einzelleser"),
    new Promise(resolve => { setImmediate(() => resolve("wartet")); })
  ]);
  belegt({ a: [quelle], b: [] });
  await briefing;
  A.equal(status, "einzelleser");
  const eingang = await leser.leseQuellen("synthetisch-start", kandidaten.slice(0, 1), policy, true);
  A.equal(eingang.a[0].url, quelle.url);
});

test("Radar behält einen gebundenen Vorgang bei einer fehlerhaften Begleitquelle oder einem fehlenden Lesestapel", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "lib", "helmut", "storage.js"), "utf8");
  const start = source.indexOf("async function getPruefSourcesByVorgaengeIntern(");
  const end = source.indexOf("\nasync function bereitePruefquellenAuf", start);
  const kandidaten = Array.from({ length: 26 }, (_, i) => ({ vorgang_id: "vg-" + i }));
  const gebunden = { id: "rd-a", title: "Belegter Artikel", url: "https://example.invalid/artikel" };
  let stapel = 0;
  const lese = vm.runInNewContext(source.slice(start, end) + "\ngetPruefSourcesByVorgaengeIntern", {
    require: name => require("../lib/helmut/" + name.slice(2)), v3StoreReady: () => true, pruefquellenSelect: () => "id",
    koQuellenRequest: async () => ++stapel % 2 === 0 ? Promise.reject(Error("Stapel nicht lesbar"))
      : [{ id: "ko-vg-0", vorgang_id: "vg-0", ko_document_links: [
        { knowledge_object_id: "ko-vg-0", raw_document_id: gebunden.id, raw_documents: gebunden }
      ] }, { id: "ko-vg-1", vorgang_id: "vg-1", ko_document_links: [{ raw_document_id: "fehler" }] }]
  });
  const teilstand = await lese(kandidaten, undefined, { ohneAufbereitung: true, teilstand: true });
  A.deepEqual(Object.keys(teilstand), ["vg-0"]);
  A.equal(teilstand["vg-0"][0], gebunden);
  await A.rejects(lese(kandidaten, undefined, { ohneAufbereitung: true }));
});

test("Die unabhängige Radaraktualisierung prüft den Mandatswechsel vor der Übernahme", async () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "client.js"), "utf8");
  const start = source.indexOf("function radarKartenSchluessel(");
  const end = source.indexOf("\nasync function fetchWithTimeout", start);
  const kontext = { generation: 1, mandateId: "radar-mandat" };
  let aktuell = true, renders = 0, abrufe = 0;
  const alterStand = { profileId: "radar-mandat", generatedAt: "alt" };
  const aktuellerStand = { profileId: "radar-mandat", generatedAt: "neu", anzeige: { articles: [quelle] } };
  const leererStand = { profileId: "radar-mandat", status: "empty" };
  let radarAntwort = aktuellerStand;
  const sandbox = { privateAccessContext: () => kontext, privateAccessIsCurrent: () => aktuell,
    previewMode: false, radarTagesabruf: null, briefing: { currentRadarState: alterStand }, currentView: "radar",
    apiScopeQuery: () => "politicianId=radar-mandat", radarStateHasContent: s => s?.articles?.length > 0,
    radarVerarbeitungHeute: state => state?.generatedAt === "heute" ? state.verarbeitung : null,
    rerenderRadar: () => { renders++; }, isProfileEditorView: () => false,
    fetchWithTimeout: async url => {
      abrufe++;
      A.match(url, /aktuell=1&politicianId=radar-mandat$/);
      return { ok: true, json: async () => ({ currentRadarState: radarAntwort }) };
    } };
  const lade = vm.runInNewContext(source.slice(start, end) + "\nensureViewData", sandbox);
  await lade("radar", { radarAktualisieren: false });
  A.equal(abrufe, 0, "Wiederhergestellte Ansicht öffnet keinen neuen Korpusabruf");
  const wartend = lade("radar");
  aktuell = false;
  await wartend;
  A.equal(sandbox.briefing.currentRadarState, alterStand);
  aktuell = true;
  kontext.generation++;
  await lade("radar");
  await lade("radar");
  A.equal(sandbox.briefing.currentRadarState, aktuellerStand);
  A.equal(abrufe, 2);
  A.equal(renders, 1);
  kontext.generation++;
  radarAntwort = leererStand;
  await lade("radar");
  A.equal(sandbox.briefing.currentRadarState, leererStand, "Bestätigt leer kann eine bisherige Karte entfernen");
  kontext.generation++;
  radarAntwort = null;
  await lade("radar");
  A.equal(sandbox.briefing.currentRadarState, leererStand, "Technischer Ausfall ersetzt den Stand nicht");

  const teilversorgung = { version: 1, tag: "2026-12-20", zustand: "teilweise" };
  const tagespaket = { ...alterStand, generatedAt: "heute", verarbeitung: teilversorgung };
  radarAntwort = { ...aktuellerStand, generatedAt: "heute", status: "stale" };
  sandbox.briefing.currentRadarState = tagespaket;
  kontext.generation++;
  await lade("radar");
  A.equal(sandbox.briefing.currentRadarState.anzeige, radarAntwort.anzeige);
  A.deepEqual({ ...sandbox.briefing.currentRadarState.verarbeitung }, { ...teilversorgung, bezug: "tagespaket" });
  A.equal(sandbox.briefing.currentRadarState.status, "stale");

  for (const bisher of [
    { ...tagespaket, verarbeitung: { ...teilversorgung, zustand: "geprueft" } },
    { ...tagespaket, generatedAt: "gestern" },
    { ...tagespaket, profileId: "anderes-mandat" }
  ]) {
    sandbox.briefing.currentRadarState = bisher;
    kontext.generation++;
    await lade("radar");
    A.equal(sandbox.briefing.currentRadarState, radarAntwort, "Nur die Teilversorgung des heutigen eigenen Pakets darf übernommen werden");
  }
  radarAntwort = { ...radarAntwort, verarbeitung: { ...teilversorgung, zustand: "geprueft" } };
  sandbox.briefing.currentRadarState = tagespaket;
  kontext.generation++;
  await lade("radar");
  A.equal(sandbox.briefing.currentRadarState, radarAntwort, "Ein eigener Beleg des neuen Stands hat Vorrang");
});

(async () => {
  for (const { name, fn } of tests) {
    await fn();
    console.log("PASS " + name);
  }
  console.log(`${tests.length}/${tests.length} Altstand-Nachzug-Faelle erfolgreich`);
})().catch(error => { console.error(error); process.exitCode = 1; });
