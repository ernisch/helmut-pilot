"use strict";

const A = require("node:assert/strict");
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const Q = require("../lib/helmut/quellen-faelligkeit");
const P = require("../lib/helmut/scalable-pipeline");
const B = require("../lib/helmut/quellen-bundestag-termine");
const C = require("../lib/helmut/quellenarchitektur/faelligkeitsabgleich");
const { resolveArticleUrl, crawlAllSources, crawlSource } = require("../lib/helmut/crawler");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");
const jetzt = Date.parse("2026-11-19T03:30:00Z");
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on",
  HELMUT_JOB_DISPATCH_MODE: "off", DIP_API_KEY: "fixture" };
const profile = { id: "fixture-bund", name: "Testmandat Bund", fullName: "Testmandat Bund", party: "Fraktionslos",
  parliamentType: "Bundestag", focusTopics: ["Wirtschaft"], committees: ["Wirtschaft und Energie"] };
const id = "00000000-0000-4000-8000-000000000001", quelle = B.QUELLEN[1];
const due = "2026-11-19T03:00:00Z";
const inhalt = { art: "terminstand", belegHash: "a".repeat(64), standHash: "b".repeat(64) };
let n = 0;
async function test(name, fn) { await fn(); n++; console.log("PASS " + name); }

function vollerPlan(auftraege, tag = "2026-11-19") {
  return { version: 1, tag, auftraege, tagesplan: null, cursor: auftraege.length, zustand: "fertig",
    manifestHash: require("../lib/helmut/briefing-speicher").hash([tag, auftraege, null]) };
}

async function historischerQueueFall(plan, start = jetzt) {
  let zeit = Date.parse("2026-11-18T03:00:00Z");
  const queue = erzeugeSpeicherWarteschlange({ now: () => zeit });
  const feed = "https://fixture.invalid/alt/feed";
  const job = { jobType: "source_fetch", idempotencyKey: "source_fetch|geteilt|fixture-alt|2026-11-18T00Z",
    tenantId: null, dueAt: new Date(zeit).toISOString(), freshnessWindow: "2026-11-18T00Z", maxAttempts: 5,
    payload: { art: "geteilt", quelle: { id: "fixture-alt", retrievalPathId: "rp-fixture-alt", type: "media",
      category: "ausschuss", url: feed, rssUrl: feed, crawlMethod: "rss", active: true } } };
  const angelegt = await queue.enqueue(job);
  zeit = start;
  const abschluesse = [], nebenwirkungen = [];
  const verboten = name => async () => { nebenwirkungen.push(name); A.fail(name); };
  const deps = { env, now: () => zeit, handler: P.HANDLER, klassen: {},
    leseHeutigenQuellenplan: async () => plan, hardeningConfig: () => ({ enabled: false }),
    quellenbelegSpeicher: () => ({ lesen: async () => null, sichern: verboten("Quellenbeleg schreiben") }),
    crawlAllSources: verboten("Quellenabruf"), persistRohdokumente: verboten("Dokument schreiben"),
    runUnderstandingShadow: verboten("Modellaufruf"), enqueue: verboten("Auftrag anlegen"),
    buildV3Briefing: verboten("Publikation"),
    budget: new Proxy({}, { get: () => A.fail("Budgetzugriff") }),
    extendLease: queue.extendLease, zurueckstellen: queue.zurueckstellen,
    finish: async r => { abschluesse.push(structuredClone(r)); return queue.finish(r); } };
  return { queue, job, id: angelegt.id, deps, abschluesse, nebenwirkungen, setzeZeit: ms => { zeit = ms; },
    async ausfuehren(restzeitMs = 2000) {
      const claim = await queue.claim({ owner: "fixture-lebenszyklus", limit: 1, leaseMs: 120000 });
      A.equal(claim.auftraege.length, 1);
      return P.fuehreAuftragAus({ auftrag: claim.auftraege[0], deps, besitzer: "fixture-lebenszyklus", restzeitMs });
    } };
}

async function main() {
  await test("Bestätigter leerer RSS-Feed erzeugt weder zweiten Abruf noch Meldung", async () => {
    const url = "https://nachrichten.fixture.invalid/feeds/9.xml";
    const abrufe = [];
    const lauf = await crawlAllSources([{ id: "mess-feed", url, rssUrl: url, crawlMethod: "rss", active: true }], {
      fetchUrl: async adresse => {
        abrufe.push(adresse);
        return { status: 200, finalUrl: adresse, body: "<rss><channel></channel></rss>" };
      }
    });
    A.deepEqual(abrufe, [url]);
    A.equal(lauf.results[0].status, "empty");
    A.deepEqual(lauf.rawItems, []);
  });
  await test("Zwei bestätigte leere RSS-Feeds erzeugen keinen Startseitenartikel", async () => {
    // Zwei-Mandate-Prüfstand 29.12.2026: leere Feedantworten führten über den
    // HTML-Fallback zur undatierten Startseite als Rohfassung und Versorgungsbeleg.
    const start = "https://nachrichten.fixture.invalid/inland/";
    const feeds = [start + "feed-a.xml", start + "feed-b.xml"], abrufe = [];
    const lauf = await crawlAllSources([{ id: "mess-buendel", name: "Fixture", url: start,
      rssUrls: feeds, crawlMethod: "rss", active: true }], {
      fetchUrl: async adresse => {
        abrufe.push(adresse);
        return { status: 200, finalUrl: adresse, body: "<rss><channel></channel></rss>" };
      }
    });
    A.deepEqual(abrufe, feeds);
    A.equal(lauf.results[0].status, "empty");
    A.deepEqual(lauf.rawItems, []);
  });
  await test("Leerer Feed verdeckt keinen Fehler im zweiten Feed", async () => {
    const start = "https://nachrichten.fixture.invalid/inland/";
    const feeds = [start + "feed-a.xml", start + "feed-b.xml"], abrufe = [];
    await A.rejects(crawlSource({ id: "mess-buendel", name: "Fixture", url: start,
      rssUrls: feeds, crawlMethod: "rss", active: true }, { fetchUrl: async adresse => {
      abrufe.push(adresse);
      if (adresse === feeds[1]) throw Error("HTTP 503");
      return { status: 200, finalUrl: adresse, body: "<rss><channel></channel></rss>" };
    } }), /HTTP 503/);
    A.deepEqual(abrufe, [...feeds, start]);
  });
  await test("Regierungs- und HIB-Landwirtschaftsfeed ersetzen einen RSS-Fehler nie durch eine HTML-Meldung", async () => {
    const regierung = require("../lib/helmut/sources").v1Sources.find(q => q.id === "bundesregierung");
    const archiv = require("../lib/helmut/quellenarchitektur").buildFullModel();
    const pfad = archiv.retrievalPaths.find(p => p.id === "rp-bt-fach-landwirtschaft-ernaehrung-heimat-rss");
    const hib = require("../lib/helmut/quellenarchitektur/source-mode").toCrawlerSource(pfad, new Map());
    const html = '<html><head><title>Synthetische Einzelmeldung</title>'
      + '<meta property="article:published_time" content="2026-11-19T02:15:00Z">'
      + '<meta name="description" content="Diese einzelne Meldung belegt den amtlichen Feed nicht."></head></html>';
    for (const quelle of [regierung, hib]) {
      const { crawlSource } = require("../lib/helmut/crawler");
      for (const erstantwort of ["http", "html", "vertagt", "leer"]) {
        const abrufe = [];
        const f = () => crawlSource(quelle, { fetchUrl: async url => {
          abrufe.push(url);
          if (abrufe.length === 1 && erstantwort === "http") throw Error("HTTP 503");
          if (abrufe.length === 1 && erstantwort === "vertagt") throw Object.assign(Error("Anbieterpause"), {
            anbieterVertagung: { grund: "anbieterwartezeit", wartenMs: 120000 } });
          return { status: 200, finalUrl: url, body: erstantwort === "leer" ? "<rss><channel></channel></rss>" : html };
        } });
        if (erstantwort === "leer") A.deepEqual(await f(), []);
        else await A.rejects(f, error => erstantwort === "vertagt"
          ? error.anbieterVertagung?.wartenMs === 120000 : /HTTP 503|Ungültige RSS-Antwort/.test(error.message));
        A.deepEqual(abrufe, [quelle.rssUrl]);
      }
    }
  });
  await test("Fristen für Morgen, übrige Tagesarbeit und exaktes Archivfenster bleiben erhalten", () => {
    const frist = Q.fristen({ priority: 40 }, due);
    A.deepEqual(frist, { urspruenglichFaelligAm: "2026-11-19T03:00:00.000Z",
      frist: "2026-11-19T05:00:00.000Z", morgenbriefingFrist: "2026-11-19T05:15:00.000Z" });
    A.deepEqual(Q.fristen({ priority: 40 }, "2026-08-08T01:00:00.000Z"), {
      urspruenglichFaelligAm: "2026-08-08T01:00:00.000Z",
      frist: "2026-08-08T05:00:00.000Z", morgenbriefingFrist: "2026-08-08T05:15:00.000Z" });
    A.deepEqual(Q.fristen({ priority: 40, payload: { faelligkeit: frist } }, due, 1), frist);
    A.equal(Q.fristen({ priority: 100 }, due).frist, "2026-11-20T03:00:00.000Z");
    A.equal(Q.fristen({ priority: 300, payload: { art: "person-archiv" }, freshnessWindow: "2026-11-19T00Z" },
      due).frist, "2026-11-26T00:00:00.000Z");
  });
  await test("Persistierter Abruf wird nach abgebrochenem Queue-Abschluss exakt einmal nachgelesen", async () => {
    const rows = new Map();
    const S = Q.speicher({ storeId: "fixture", request: async (path, o) => {
      if (o?.method === "POST") {
        const row = JSON.parse(o.body);
        A(!rows.has(row.id)); rows.set(row.id, row); throw Error("antwort-verloren");
      }
      return [...rows.values()].filter(r => path.includes("id=eq." + r.id + "&"));
    } });
    const job = { id, job_type: "source_fetch", tenant_id: null,
      payload: { quelle: { id: "fixture-direkt", url: "https://quelle.example/feed", active: true } },
      first_due_at: due, max_attempts: 5, attempts: 1 };
    let fetches = 0, finishes = 0;
    const deps = { env, now: () => jetzt, klassen: {}, quellenbelegSpeicher: () => S,
      handler: P.HANDLER, hardeningConfig: () => ({ enabled: false }),
      crawlAllSources: async () => { fetches++; return { results: [{ ok: true, status: "empty", items: [] }] }; },
      finish: async () => (++finishes === 1 ? { verfuegbar: false } : { verfuegbar: true, uebernommen: true }) };
    A.equal((await P.fuehreAuftragAus({ auftrag: job, deps })).ausgang, "nicht-uebernommen");
    A.equal((await P.fuehreAuftragAus({ auftrag: { ...job, attempts: 2 }, deps })).ausgang, "erledigt");
    A.equal(fetches, 1); A.equal(rows.size, 1);
    await A.rejects(S.lesen({ id, tenantId: "fremd", firstDueAt: due, payload: job.payload }), /quellenbeleg-leseantwort/);
  });
  await test("Späte Belegschreibantwort startet nach der Auftragsfrist keinen Rücklesezugriff", async () => {
    let zeit = jetzt, lesungen = 0;
    const S = Q.speicher({ storeId: "fixture", now: () => zeit, deadlineMs: jetzt + 1000,
      request: async (_path, opts) => {
        if (opts?.method === "POST") { zeit += 1000; throw Error("Schreibantwort verspätet"); }
        lesungen++; return [];
      } });
    await A.rejects(S.sichern({ id, tenantId: null, firstDueAt: due, payload: { quelle } }, inhalt, jetzt), /quellenbeleg-zeitbudget/);
    A.equal(lesungen, 0);
  });
  await test("Historisches Jobpayload allein berechtigt weder Abruf noch Übertrag auf ein anderes Profil", async () => {
    const job = { id: "fixture-historisch", tenantId: profile.id, firstDueAt: "2026-11-18T03:00:00Z",
      payload: { quelle: { id: "fixture-aktiv", url: "https://daten.example/alter-fallback",
        rssUrl: "https://daten.example/feed", crawlMethod: "rss" } } };
    for (const variante of [
      { leseHeutigenQuellenplan: async () => ({ auftraege: [{ ...job, jobType: "source_fetch", tenantId: "fremd" }] }) },
      { leseHeutigenQuellenplan: async () => ({ auftraege: [{ ...job, jobType: "source_fetch",
        payload: { quelle: { ...job.payload.quelle, url: "https://daten.example/neuer-fallback" } } }] }) },
      { leseHeutigenQuellenplan: async () => ({ auftraege: [{ ...job, jobType: "source_fetch" }] }),
        leseQuellenprofil: async () => ({ ...profile, profileActive: false }) }
    ]) {
      const ausgang = await P.HANDLER.source_fetch(job, { ...variante, env, now: () => jetzt,
        crawlAllSources: async () => A.fail("gesperrter Altauftrag") }, { auftragsDeadlineMs: jetzt + 120000 });
      A.equal(ausgang.zurueckgestellt, true);
      A.equal(ausgang.bundestagAbrufpauseMs, 86400000);
    }
  });
  await test("Bestätigter alter Google-Feed läuft ohne überholten HTML-Ersatz weiter", async () => {
    const feed = "https://news.google.com/rss/search?q=fixture";
    const alt = { id: "fixture-google", retrievalPathId: "rp-fixture-google", type: "media", crawlMethod: "rss",
      url: "https://news.google.com/search?q=fixture", rssUrl: feed, active: true };
    const job = { id: "fixture-alt", tenantId: null, firstDueAt: "2026-11-18T03:00:00Z",
      payload: { art: "geteilt", quelle: alt } };
    const neu = { ...alt, url: feed };
    const abrufe = [];
    const deps = { env, now: () => jetzt, hardeningConfig: () => ({ enabled: false }),
      leseHeutigenQuellenplan: async () => ({ auftraege: [{ jobType: "source_fetch", tenantId: null,
        payload: { art: "geteilt", quelle: neu } }] }),
      crawlAllSources: (sources, opts) => crawlAllSources(sources, { ...opts, fetchUrl: async url => {
        abrufe.push(url); return { body: "<rss><channel></channel></rss>" };
      } }) };
    const lauf = () => P.HANDLER.source_fetch(job, deps, { auftragsDeadlineMs: jetzt + 120000 });
    // Mit den echten Rechten endet der alte Suchauftrag ohne Abruf. Der Ablauf darunter prüft nur die Planbindung.
    A.equal((await lauf()).grund, "quellenrechte-pausiert");
    A.deepEqual(abrufe, []);
    const zurueck = require("./fixtures/quellenrechte-offen")();
    A.equal((await lauf()).abrufErgebnis.art, "keine-funde");
    A.deepEqual(abrufe, [feed]);
    A.equal(job.payload.quelle.url, alt.url);
    neu.url = neu.rssUrl = `${feed}-anders`;
    A.equal((await lauf()).grund, "quellenbedarf-nicht-mehr-bestaetigt");
    zurueck();
    A.deepEqual(abrufe, [feed]);
    const fehlerAbrufe = [];
    const fehler = await crawlAllSources([{ ...alt, url: feed }], { fetchUrl: async url => {
      fehlerAbrufe.push(url); throw Error("Fixture-Abruffehler");
    } });
    A.equal(fehler.results[0].ok, false);
    A.deepEqual(fehlerAbrufe, [feed]);
  });
  await test("Bestätigt entfallener Altbedarf endet nativ nach fünf Fehlversuchen ohne Abruf oder Nebenmutation", async () => {
    const f = await historischerQueueFall(vollerPlan([]));
    const zukunft = { ...f.job, idempotencyKey: "fixture-zukunft", freshnessWindow: "2026-11-20T00Z",
      dueAt: "2026-11-20T03:00:00Z" };
    const zukuenftig = await f.queue.enqueue(zukunft);
    const vorher = structuredClone(f.queue._zeilen.get(zukuenftig.id));
    const altVorher = structuredClone(f.queue._zeilen.get(f.id));
    for (let versuch = 1; versuch <= 5; versuch++) {
      const r = await f.ausfuehren();
      A.equal(r.ausgang, versuch === 5 ? "endgueltig-fehlgeschlagen" : "wiederholt");
      A.match(r.fehler, /^quellenbedarf-entfallen:/);
      A.equal(r.bilanz.erledigt, 0); A.equal(r.bilanz.zurueckgestellt, 0);
      A.equal(f.queue._zeilen.get(f.id).attempts, versuch);
    }
    A.equal(f.queue._zeilen.get(f.id).status, "fehlgeschlagen");
    A.equal(f.queue._zeilen.get(f.id).max_attempts, altVorher.max_attempts);
    A.equal(f.queue._zeilen.get(f.id).first_due_at, altVorher.first_due_at);
    A.deepEqual(f.queue._zeilen.get(f.id).payload, altVorher.payload);
    A.deepEqual(f.queue._zeilen.get(zukuenftig.id), vorher);
    A.equal(f.abschluesse.length, 5);
    for (const r of f.abschluesse) { A.equal(r.ok, false); A.equal(r.retryDelayMs, 0); }
    A.deepEqual(f.nebenwirkungen, []);
    A.equal((await f.queue.claim({ owner: "fixture-danach", limit: 1 })).auftraege.length, 0);
    // Derselbe regulaere Compiler erzeugt spaeter einen eigenen Fensterschluessel.
    const D = require("../lib/helmut/source-demand");
    const quelle = f.job.payload.quelle;
    const plane = zeit => D.kompiliereQuellenbedarf({ profile: [profile], env, jetztMs: Date.parse(zeit),
      quellenFuerProfil: async () => [quelle] });
    const heute = (await plane("2026-11-19T03:30:00Z")).auftraege.find(j => j.payload.quelle?.id === quelle.id);
    const morgen = (await plane("2026-11-20T03:30:00Z")).auftraege.find(j => j.payload.quelle?.id === quelle.id);
    A(heute); A(morgen); A.notEqual(heute.idempotencyKey, morgen.idempotencyKey);
    A.equal((await f.queue.enqueue(morgen)).neu, true);
    A.equal(f.queue._zeilen.get(f.id).status, "fehlgeschlagen");
  });
  await test("Fehlender, offener, fremder oder unbestätigter Tagesplan verbraucht keine Altversuche", async () => {
    const anderer = { jobType: "source_fetch", idempotencyKey: "fixture-anderer", tenantId: null,
      payload: { art: "geteilt", quelle: { id: "andere-quelle", url: "https://fixture.invalid/anders", crawlMethod: "rss" } } };
    const fertig = vollerPlan([anderer]);
    const varianten = [null, { auftraege: [] }, { ...fertig, cursor: 0, zustand: "offen" },
      vollerPlan([anderer], "2026-11-18"), { ...fertig, cursor: "1" }, { ...fertig, cursor: -1 },
      { ...fertig, cursor: 2 }, { ...fertig, zustand: "offen" }, { ...fertig, manifestHash: "0".repeat(64) },
      { ...fertig, extra: true }, { ...fertig, auftraege: {} }, vollerPlan([anderer, anderer]),
      vollerPlan([{ jobType: "source_fetch" }])];
    for (const plan of varianten) {
      const f = await historischerQueueFall(plan);
      const r = await f.ausfuehren();
      A.equal(r.ausgang, "zurueckgestellt"); A.equal(r.grund, "quellenbedarf-nicht-mehr-bestaetigt");
      A.equal(f.queue._zeilen.get(f.id).attempts, 0); A.equal(f.queue._zeilen.get(f.id).status, "wartend");
      A.deepEqual(f.abschluesse, []); A.deepEqual(f.nebenwirkungen, []);
    }
    const f = await historischerQueueFall(fertig);
    f.deps.leseHeutigenQuellenplan = async () => { throw Error("Fixture-Erstfehler HTTP503"); };
    const r = await f.ausfuehren();
    A.equal(r.ausgang, "zurueckgestellt"); A.match(r.grund, /^quellenplan-lesefehler: Fixture-Erstfehler HTTP503$/);
    A.equal(f.queue._zeilen.get(f.id).attempts, 0);
    A.deepEqual(f.abschluesse, []); A.deepEqual(f.nebenwirkungen, []);
  });
  await test("Späte Planlesung und Berliner Tagwechsel bestätigen kein endgültiges Entfallen", async () => {
    for (const tagwechsel of [false, true]) {
      // Berliner Mitternacht vom 19. auf den 20.11.2026 (CET = UTC+1).
      const start = tagwechsel ? Date.parse("2026-11-19T22:59:59Z") : jetzt;
      const f = await historischerQueueFall(vollerPlan([]), start);
      f.deps.ganztags = true;
      f.deps.leseHeutigenQuellenplan = async () => { f.setzeZeit(start + (tagwechsel ? 1000 : 2000)); return vollerPlan([]); };
      const r = await f.ausfuehren();
      A.equal(r.ausgang, "zurueckgestellt");
      A.equal(r.grund, tagwechsel ? "quellenbedarf-nicht-mehr-bestaetigt" : "quellenabruf-zeitbudget");
      A.equal(f.queue._zeilen.get(f.id).attempts, 0);
      A.deepEqual(f.abschluesse, []); A.deepEqual(f.nebenwirkungen, []);
    }
  });
  await test("Vollständiger heutiger Plan erhält den bestätigten alten Google-Feed ohne HTML-Ersatz", async () => {
    const f = await historischerQueueFall(null);
    const feed = "https://news.google.com/rss/search?q=fixture-alt";
    const alt = f.queue._zeilen.get(f.id).payload.quelle;
    alt.url = "https://news.google.com/search?q=fixture-alt"; alt.rssUrl = feed;
    const neu = { ...alt, url: feed };
    f.deps.leseHeutigenQuellenplan = async () => vollerPlan([{ jobType: "source_fetch", idempotencyKey: "fixture-heute",
      tenantId: null, payload: { art: "geteilt", quelle: neu } }]);
    const abrufe = [];
    f.deps.crawlAllSources = async sources => { abrufe.push(...sources); return { results: [{ ok: true, status: "empty", items: [] }] }; };
    const zurueck = require("./fixtures/quellenrechte-offen")(); // Hier zählt nur die Planbindung, nicht die Rechte.
    const r = await f.ausfuehren(60000);
    zurueck();
    A.equal(r.ausgang, "erledigt"); A.equal(f.abschluesse.length, 1); A.equal(f.abschluesse[0].ok, true);
    A.equal(abrufe.length, 1); A.equal(abrufe[0].url, feed); A.equal(abrufe[0].rssUrl, feed);
    A.equal(f.queue._zeilen.get(f.id).payload.quelle.url, "https://news.google.com/search?q=fixture-alt");
    A.deepEqual(f.nebenwirkungen, []);
  });
  await test("Vollständiger Plan überträgt weder fremde Mandats- noch Quellen-, Weg- oder Nutzungsrechte", async () => {
    for (const aendere of [j => { j.tenantId = "fremdes-mandat"; },
      j => { j.payload.quelle.id = "fremde-quelle"; }, j => { j.payload.quelle.retrievalPathId = "rp-fremd"; },
      j => { j.payload.quelle.url = j.payload.quelle.rssUrl = "https://fixture.invalid/anderer-weg"; },
      j => { j.payload.quelle.eurlexExcerptApproved = true; }]) {
      const f = await historischerQueueFall(null);
      const j = { ...structuredClone(f.job), idempotencyKey: "fixture-heute" };
      aendere(j);
      f.deps.leseHeutigenQuellenplan = async () => vollerPlan([j]);
      const r = await f.ausfuehren();
      A.equal(r.ausgang, "wiederholt"); A.match(r.fehler, /^quellenbedarf-entfallen:/);
      A.equal(f.abschluesse[0].ok, false); A.equal(f.abschluesse[0].retryDelayMs, 0);
      A.deepEqual(f.nebenwirkungen, []);
    }
  });
  await test("DIP wird einmal gemeinsam geplant und Personensuchen behalten zwei getrennte Mandate", async () => {
    let manifest;
    const zweites = { ...profile, id: "fixture-bund-zwei", name: "Zweites Testmandat" };
    const S = require("../lib/helmut/scheduler");
    await P.planeArbeit({ env, jetztMs: jetzt, deps: { now: () => jetzt,
      listFullProfiles: async () => [profile, zweites],
      quellenFuerProfil: async p => [S.personNewsSource(p)],
      enqueue: async () => ({ verfuegbar: true, neu: true }),
      planungsrest: { lesen: async () => null, sichereManifest: async (_tag, m) => {
        manifest = m.auftraege; return { ...m, cursor: 0, zustand: "offen" };
      }, bewegeCursor: async (_tag, m, cursor) => ({ ...m, cursor, zustand: cursor === m.auftraege.length ? "fertig" : "offen" }) }
    } });
    const [dip, ...doppelte] = manifest.filter(j => j.payload.quelle?.id === "dip");
    A.equal(dip.tenantId, null); A.equal(doppelte.length, 0); A(!Object.hasOwn(dip.payload, "mandatsId"));
    A.deepEqual(new Set(manifest.filter(j => j.payload.art === "person-aktuell").map(j => j.tenantId)),
      new Set([profile.id, zweites.id]));
  });
  await test("Personenauftrag prüft den richtigen Profilbezug vor der Artikelsuche", async () => {
    const S = require("../lib/helmut/scheduler");
    const D = require("../lib/helmut/source-demand");
    const eigen = { ...profile, fullName: "Mara Beispiel" };
    const catalog = {
      packages: [{ id: "pkg-fixture", key: "profil-" + eigen.id, status: "active" }],
      packagePaths: [{ package_id: "pkg-fixture", retrieval_path_id: "rp-" + eigen.id + "-news" }],
      retrievalPaths: [{ id: "rp-" + eigen.id + "-news", legacy_source_id: eigen.id + "-news",
        publisher_id: "aggregator-gdelt", status: "needs_review", activation_mode: "auto",
        method: "rss", url: require("../lib/helmut/gdelt-suche").suchadresse('"Mara Beispiel"') }]
    };
    const plan = await D.kompiliereQuellenbedarf({ profile: [eigen], env, jetztMs: jetzt,
      quellenFuerProfil: async p => [S.personNewsSource(p)] });
    const geplant = plan.auftraege.find(j => j.payload.art === "person-aktuell");
    A(!Object.hasOwn(geplant.payload.quelle, "queryTerms"));
    const job = { id, tenant_id: eigen.id, job_type: "source_fetch", attempts: 1, first_due_at: due, payload: geplant.payload };
    const url = "https://fixture.example/politik/mandat", artikel = [
      { titel: "Mara Beispiel zur Infrastruktur", url, host: "fixture.example", zeit: jetzt - 3600000 },
      { titel: "Andere Person zur Infrastruktur", url: url + "-2", host: "fixture.example", zeit: jetzt - 3600000 }];
    const abrufe = [], gespeichert = [];
    let bestandGelesen = 0;
    const deps = { env, now: () => jetzt, klassen: {}, handler: P.HANDLER, googleOriginale: new Map(),
      leseQuellenprofil: async mandatsId => {
        A.equal(mandatsId, eigen.id); return { ...eigen, fullName: "Privater Vermerk" };
      },
      lesePersonenkatalog: async () => catalog,
      hardeningConfig: () => ({ enabled: false }), quellenbelegSpeicher: () => ({
        sichern: async (_auftrag, beleg) => { A.equal(beleg.art, "rohfassungen"); } }),
      crawlAllSources: (sources, opts) => crawlAllSources(sources, { ...opts,
        fetchUrl: async adresse => { abrufe.push(adresse); return { body: "" }; },
        gdeltBestand: { lies: async () => { bestandGelesen++; return { artikel }; } } }),
      persistRohdokumente: async items => {
        gespeichert.push(...items.map(item => item.url)); return { ok: true, bestaetigteIds: ["rd-" + "a".repeat(64)] };
      },
      finish: async r => { A.equal(r.ok, true, r.error); return { verfuegbar: true, uebernommen: true }; },
      zurueckstellen: async r => { A.equal(r.delayMs, 86400000); return { verfuegbar: true, uebernommen: true }; } };
    A.equal((await P.fuehreAuftragAus({ auftrag: job, deps })).ausgang, "erledigt");
    A.deepEqual(gespeichert, [url]);
    for (const profil of [null, { ...eigen, id: "anderes-mandat" }, { ...eigen, profileActive: false }]) {
      const abgewiesen = await P.fuehreAuftragAus({ auftrag: job, deps: { ...deps, leseQuellenprofil: async () => profil } });
      A.equal(abgewiesen.grund, "quellenmandat-nicht-mehr-aktiv");
    }
    const ohneKatalog = await P.fuehreAuftragAus({ auftrag: job,
      deps: { ...deps, lesePersonenkatalog: async () => ({ ...catalog, packagePaths: [] }) } });
    A.equal(ohneKatalog.grund, "personensuche-nicht-mehr-bestaetigt");
    // Alte Google-Aufträge aus der Warteschlange dürfen nichts mehr abrufen.
    const alt = require("./fixtures/altes-personenarchiv")(eigen.id, eigen.fullName);
    for (const [art, weg] of [["person-aktuell", alt.rssUrls[0]], ["person-archiv", alt.rssUrls[1]]]) {
      const altauftrag = { ...job, payload: { art, quelle: { ...alt, rssUrl: weg, rssUrls: [weg] } } };
      const r = await P.fuehreAuftragAus({ auftrag: altauftrag, deps: { ...deps,
        leseQuellenprofil: async () => A.fail("Profil gelesen"), persistRohdokumente: async () => A.fail("Dokument gespeichert") } });
      // Er endet, statt täglich neu zu warten: Seine Adresse ist gesperrt, kein Profilstand kann ihn wieder öffnen.
      A.equal(r.ausgang, "erledigt"); A.equal(r.bilanz.zurueckgestellt, 0);
    }
    A.equal(bestandGelesen, 1);
    A.deepEqual(abrufe, [], "kein Netzabruf, weder Google noch Artikelseite");
  });
  await test("Bestätigte Google-Auflösung teilt exakt eine Anfrage; ungeklärte Originale werden nicht zwischengespeichert", async () => {
    const googleOriginale = new Map();
    const google = "https://news.google.com/rss/articles/CBMi_beschreibungsfixture";
    let eingaenge = 0;
    const fetchUrl = async () => { eingaenge++; return { finalUrl: "https://example.org/politik/beleg", body: "" }; };
    A.deepEqual(await Promise.all([1, 2].map(() => resolveArticleUrl(google, "Beleg", { googleOriginale, fetchUrl }))),
      Array(2).fill("https://example.org/politik/beleg"));
    A.equal(eingaenge, 1);
    const unbekannt = async () => { eingaenge++; throw Error("fixture nicht verfügbar"); };
    for (let i = 0; i < 2; i++) A.equal(await resolveArticleUrl(google, "Abweichender Beleg", { googleOriginale, fetchUrl: unbekannt }), google);
    A.equal(eingaenge, 3); A.equal(googleOriginale.size, 1);
  });
  await test("Temporäre Bundestags-Zugangsseite bleibt ein nicht aufgelöster Google-Fund", async () => {
    const proxy = "https://news.google.com/rss/articles/CBMi_beschreibungsfixture";
    const zugang = "https://www.bundestag.de/presse/hib?enodia=synthetisch";
    const original = "https://www.bundestag.de/presse/hib/kurzmeldungen-1234567";
    const googleOriginale = new Map();
    const lese = async finalUrl => resolveArticleUrl(proxy, "Amtliche Meldung", {
      googleOriginale, fetchUrl: async () => ({ finalUrl, body: `<a href="${original}">Link auf der Zugangsseite</a>` })
    });
    A.equal(await lese(zugang), proxy);
    A.equal(googleOriginale.size, 0);
    A.equal(await lese(original), original);
    A.equal(googleOriginale.size, 1);
    const quelle = { id: "fixture-amtlich", name: "Fixture", crawlMethod: "html", url: original };
    const direkt = finalUrl => crawlSource(quelle, {
      fetchUrl: async () => ({ finalUrl, body: "<title>Amtliche Meldung</title><p>Lokaler Prüftext</p>" })
    });
    await A.rejects(direkt(zugang), /hinter Zugangsprüfung/);
    A.equal((await direkt(original))[0].url, original);
  });
  await test("Erneute öffentliche Google-Beobachtung verwendet nur die bestätigte Originaladresse", async () => {
    const feed = "https://news.google.com/rss/search?q=fixture", publisher = "https://fixture.example/";
    const proxy = "https://news.google.com/rss/articles/CBMi_fiktiver_link", original = `${publisher}politik/geprueft`;
    const title = "Fixture zum Haushalt", published = "Wed, 18 Nov 2026 10:00:00 GMT";
    const body = `<rss><channel><item><title>${title}</title><description>Fixture Erläuterung</description>`
      + `<pubDate>${published}</pubDate><link>${proxy}</link><source url="${publisher}">Fixture Zeitung</source></item></channel></rss>`;
    const source = { id: "fixture", retrievalPathId: "rp-fixture", name: "Fixture", type: "media", active: true,
      url: feed, rssUrl: feed, crawlMethod: "rss" };
    const beleg = { source_id: source.id, retrieval_path_id: source.retrievalPathId, original_url: proxy, found_at: "2026-11-18T17:00:00Z",
      raw_documents: { title, url: original, published_at: new Date(published).toISOString(), link_type: "direct" } };
    async function run(fundstellen, quelle = source, ziel = original) {
      const abrufe = [];
      let lesungen = 0;
      const r = await crawlAllSources([quelle], { now: () => jetzt, deadlineMs: jetzt + 1500,
        googleOriginale: new Map(),
        fetchUrl: async url => { abrufe.push(url); return url === feed ? { body } : { finalUrl: ziel, body: "" }; },
        leseGoogleArtikelfundstellen: async (_quelle, urls, { timeoutMs }) => {
          A.deepEqual(urls, [proxy]); A.equal(timeoutMs, 600); lesungen++;
          return fundstellen;
        } });
      return { abrufe, lesungen, result: r.results[0] };
    }
    const wieder = await run([beleg]);
    A.deepEqual(wieder.abrufe, [feed]); A.equal(wieder.lesungen, 1);
    A.equal(wieder.result.items[0].url, original); A.equal(wieder.result.items[0].originalUrl, proxy);
    A.equal(wieder.result.gespeicherteGoogleLinks, 1);
    for (const schlechte of [[{ ...beleg, source_id: "fremd" }], [{ ...beleg, retrieval_path_id: "rp-fremd" }],
      [{ ...beleg, retrieval_path_id: null }],
      [{ ...beleg, found_at: "2026-11-10T17:00:00Z" }], [{ ...beleg, raw_documents: { ...beleg.raw_documents, title: "Andere Fassung" } }],
      [beleg, { ...beleg, raw_documents: { ...beleg.raw_documents, url: `${publisher}politik/anders` } }]]) {
      const neu = await run(schlechte);
      A.deepEqual(neu.abrufe, [feed, proxy]); A.equal(neu.result.gespeicherteGoogleLinks, undefined);
    }
    const person = { ...source, type: "person", queryTerms: ["Haushalt"] };
    A.equal((await run([beleg], person)).lesungen, 0);
    const ohneOriginal = await run([beleg], person, proxy);
    A.deepEqual(ohneOriginal.abrufe, [feed, proxy]);
    A.equal(ohneOriginal.result.items[0].url, "");
    A.equal(ohneOriginal.result.items[0].originalUrl, proxy);
    const ohneBezug = await run([], { ...source, type: "person", queryTerms: ["Fiktiver Fremdname"] });
    A.deepEqual(ohneBezug.abrufe, [feed]); A.equal(ohneBezug.result.itemCount, 0);
    let posts = 0;
    await resolveArticleUrl(proxy, title, {
      fetchUrl: async () => ({ body: '<div data-n-a-id="ABC" data-n-a-ts="123" data-n-a-sg="SIG"></div>' }),
      postForm: async () => { posts++; return { body: "[]" }; }
    });
    A.equal(posts, 1);
  });
  await test("Lange Google-Fundstellenlisten bleiben vollständig und an den Abrufweg gebunden", async () => {
    const { leseGoogleArtikelfundstellen } = require("../lib/helmut/storage");
    const quelle = { id: "fixture", retrievalPathId: "rp-fixture", type: "media" };
    const urls = Array.from({ length: 12 }, (_, i) => `https://news.google.com/rss/articles/${"a".repeat(365)}_${i}?oc=5`);
    const werte = { HELMUT_V3_STORE: "1", SUPABASE_URL: "https://datenbank.fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture" };
    const vorher = Object.fromEntries(Object.keys(werte).map(key => [key, process.env[key]]));
    const fetchVorher = globalThis.fetch;
    const abrufe = [];
    let falscheBindung = false;
    try {
      Object.assign(process.env, werte);
      globalThis.fetch = async input => {
        const url = new URL(input);
        const gruppe = url.searchParams.get("original_url").slice(4, -1).split(",").map(JSON.parse);
        abrufe.push({ url, gruppe });
        return Response.json(gruppe.map(original_url => ({ original_url, source_id: quelle.id,
          retrieval_path_id: falscheBindung && original_url === urls[0] ? "rp-fremd" : quelle.retrievalPathId })));
      };
      const lesen = q => leseGoogleArtikelfundstellen(q, [...urls, urls[0], "https://fremd.fixture.invalid/a"], { jetztMs: jetzt, timeoutMs: 600 });
      A.deepEqual((await lesen(quelle)).map(row => row.original_url), urls);
      A.equal(abrufe.length, 2);
      A.deepEqual(abrufe.flatMap(a => a.gruppe), urls);
      for (const { url } of abrufe) {
        A.equal(url.hostname, "datenbank.fixture.invalid");
        A.equal(url.searchParams.get("source_id"), "eq.fixture");
        A.equal(url.searchParams.get("retrieval_path_id"), "eq.rp-fixture");
      }
      const letzterBlock = abrufe[1].gruppe;
      falscheBindung = true;
      A.deepEqual((await lesen(quelle)).map(row => row.original_url), letzterBlock);
      A.deepEqual(await lesen({ ...quelle, type: "person" }), []);
      A.equal(abrufe.length, 4);
    } finally {
      globalThis.fetch = fetchVorher;
      for (const [key, value] of Object.entries(vorher)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  await test("Wiederbeobachteter öffentlicher Google-Direktlink ergänzt nur seine fehlende Abrufweg-ID", async () => {
    const S = require("../lib/helmut/storage");
    const feed = "https://news.google.com/rss/search?q=fixture";
    const proxy = "https://news.google.com/rss/articles/CBMi_fiktiver_link?oc=5";
    const verlag = "https://verlag.fixture.invalid/", original = `${verlag}politik/geprueft`;
    const titel = "Fixture zum Haushalt", datum = "Wed, 18 Nov 2026 10:00:00 GMT";
    const quelle = { id: "fixture-google", retrievalPathId: "rp-fixture-google", name: "Fixture", type: "media",
      url: feed, crawlMethod: "rss", active: true };
    const rss = `<rss><channel><item><title>${titel}</title><pubDate>${datum}</pubDate><link>${proxy}</link>`
      + `<source url="${verlag}">Fixture Verlag</source></item></channel></rss>`;
    const werte = { HELMUT_V3_STORE: "1", HELMUT_QUELLEN_ARBEITSFENSTER: "on",
      SUPABASE_URL: "https://datenbank.fixture.invalid", SUPABASE_SERVICE_ROLE_KEY: "fixture" };
    const vorher = Object.fromEntries(Object.keys(werte).map(key => [key, process.env[key]]));
    const fetchVorher = globalThis.fetch, abrufe = [], bestand = new Map();
    let dokument, fundstellen, patchAnfragen = 0;
    const crawl = () => crawlAllSources([quelle], { now: () => jetzt, deadlineMs: jetzt + 1500,
      googleOriginale: new Map(), leseGoogleArtikelfundstellen: S.leseGoogleArtikelfundstellen,
      fetchUrl: async url => { abrufe.push(url); return url === feed ? { body: rss } : { finalUrl: original, body: "" }; } });
    try {
      Object.assign(process.env, werte);
      globalThis.fetch = async (input, { method, body } = {}) => {
        const url = new URL(input), query = url.searchParams;
        if (url.pathname === "/rest/v1/raw_documents") return Response.json(method === "POST" ? [] : [dokument]);
        if (url.pathname === "/rest/v1/helmut_store") {
          if (method === "POST") { const row = JSON.parse(body); bestand.set(row.id, row); return Response.json([row]); }
          const row = bestand.get(query.get("id").slice(3));
          return Response.json(row ? [row] : []);
        }
        A.equal(url.pathname, "/rest/v1/document_findings");
        if (method === "POST") {
          A.deepEqual(JSON.parse(body).map(f => f.retrieval_path_id), [quelle.retrievalPathId]);
          return new Response(null, { status: 204 }); // Kollision: Altbestand bleibt beim normalen Insert bestehen.
        }
        A.equal(query.get("source_id"), `eq.${quelle.id}`);
        if (method === "PATCH") {
          patchAnfragen++;
          A.equal(query.get("retrieval_path_id"), "is.null");
          A.equal(query.get("link_type"), "eq.direct");
          A.equal(query.get("or"), `(and(raw_document_id.eq.${dokument.id},original_url.eq."${proxy}"))`);
          const daten = JSON.parse(body);
          A.deepEqual(daten, { retrieval_path_id: quelle.retrievalPathId });
          const zeile = fundstellen.find(f => f.raw_document_id === dokument.id && f.retrieval_path_id === null);
          if (zeile) Object.assign(zeile, daten);
          return new Response(null, { status: 204 });
        }
        const rows = (fundstellen || []).filter(f => `eq.${f.retrieval_path_id}` === query.get("retrieval_path_id"));
        return Response.json(rows.map(f => ({ ...f, raw_documents: dokument })));
      };
      const erster = await crawl();
      A.deepEqual(abrufe.splice(0), [feed, proxy]);
      const item = erster.results[0].items[0];
      dokument = require("../lib/helmut/dedup").toRawDocumentRow(item);
      const alt = { raw_document_id: dokument.id, source_id: quelle.id, original_url: proxy, link_type: "direct",
        found_at: "2026-11-18T17:00:00Z", retrieval_path_id: null };
      fundstellen = [structuredClone(alt), { ...alt, raw_document_id: "rd-" + "a".repeat(64) }];
      const speichern = (i, q) => S.persistiereRohdokumenteWarteschlange([i], { googleFundstellenQuelle: q });
      A.equal((await speichern(item, { ...quelle, type: "person" })).ok, true);
      A.equal((await speichern({ ...item, sourceUrl: "https://fremd.fixture.invalid/" }, quelle)).ok, true);
      A.equal(patchAnfragen, 0);
      A.equal((await speichern(item, quelle)).ok, true);
      A.equal(patchAnfragen, 1);
      A.deepEqual(fundstellen[0], { ...alt, retrieval_path_id: quelle.retrievalPathId });
      A.equal(fundstellen[1].retrieval_path_id, null);
      const wieder = await crawl();
      A.deepEqual(abrufe, [feed]);
      A.equal(wieder.results[0].gespeicherteGoogleLinks, 1);
      A.equal(wieder.results[0].items[0].url, original);
    } finally {
      globalThis.fetch = fetchVorher;
      for (const [key, value] of Object.entries(vorher)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  await test("Bestätigte Rohfassung einmal lesen und neue Fassung nach Schreibantwort belegen", async () => {
    const { erzeuge, standHash } = require("../lib/helmut/roh-quellenstaende");
    const operationen = [], stand = new Map();
    const speicher = erzeuge({ storeId: "fixture", request: async (pfad, optionen) => {
      if (optionen?.method === "POST") {
        operationen.push("POST");
        const zeile = JSON.parse(optionen.body);
        stand.set(zeile.id, zeile);
        throw Error("Schreibantwort verloren");
      }
      operationen.push("GET");
      const id = new URL(pfad, "http://localhost").searchParams.get("id").slice(3);
      return stand.has(id) ? [stand.get(id)] : [];
    } });
    const artikel = { id: "rd-" + "a".repeat(64), url: "https://verlag.fixture.invalid/a", title: "Beratung", summary: "Erste Fassung" };
    const hash = await speicher.sichern(artikel);
    A.equal(hash, standHash(artikel));
    A.deepEqual(operationen.splice(0), ["GET", "POST", "GET"]);
    A.equal(await speicher.sichern({ ...artikel, retrieved_at: "2026-11-20T03:00:00Z" }), hash);
    A.deepEqual(operationen.splice(0), ["GET"]);
    const geaendert = { ...artikel, summary: "Zweite Fassung" };
    const neuerHash = await speicher.sichern(geaendert);
    A.notEqual(neuerHash, hash);
    A.deepEqual(operationen, ["GET", "POST", "GET"]);
    A.deepEqual(await speicher.lesen(artikel.id, hash), artikel);
    A.deepEqual(await speicher.lesen(artikel.id, neuerHash), geaendert);
  });
  await test("Abgleich findet fehlenden Katalogweg, verlorenes Enqueue und fremdes oder zu spätes Morgenpaket", async () => {
    const job = { id, idempotency_key: "pflicht", tenant_id: null, first_due_at: due, due_at: due,
      freshness_window: "2026-11-19T00Z", priority: 40, status: "erledigt", finished_at: "2026-11-19T04:33:00Z",
      payload: { art: "geteilt", quelle } };
    const binding = { id, tenantId: null, firstDueAt: due, payload: job.payload };
    const speicher = Q.speicher({ storeId: "fixture", request: async (_path, o) => [JSON.parse(o.body)] });
    const beleg = await speicher.sichern(binding, inhalt, jetzt);
    const planAuftrag = { jobType: "source_fetch", idempotencyKey: "pflicht", tenantId: null,
      freshnessWindow: job.freshness_window, dueAt: due, priority: 40, payload: job.payload };
    const catalog = { retrievalPaths: [{ id: quelle.retrievalPathId, legacy_source_id: quelle.id,
      url: quelle.url, method: quelle.crawlMethod, activation_mode: "always_on", status: "healthy" },
    { id: "rp-fehlt", url: "https://amt.example/feed", method: "rss", activation_mode: "always_on", status: "healthy" }],
    packages: [], packagePaths: [] };
    const proof = { ...inhalt, aktuell: true };
    const basis = { catalog, profiles: [profile], env, jetztMs: Date.parse("2026-11-19T06:00:00Z"),
      manifest: { cursor: 2, auftraege: [planAuftrag,
        { jobType: "source_fetch", idempotencyKey: "verloren", payload: { art: "geteilt" } }] },
      jobs: [job], analyseJobs: [], belege: new Map([[id, beleg]]) };
    const lage = { user_id: profile.id, payload: { amtlicheQuellenbelege: [proof] }, generated_at: "2026-11-19T04:58:00Z" };
    const ausgabe = { user_id: profile.id, payload: { briefing: { currentHelmutState: { tagesAnlass: { belege: [proof] } } } },
      generated_at: "2026-11-19T05:14:00Z" };
    const key = `2026-11-19|${profile.id}`;
    function abgleich(morgen, override) {
      return C.abgleichen({ ...basis, ...override, ausgaben: new Map([[key, morgen]]), lageAusgaben: new Map([[key, lage]]) });
    }
    const richtig = abgleich(ausgabe);
    A(richtig.luecken.some(l => l.wegId === "rp-fehlt" && l.grund === "abrufweg_nicht_eingeplant"));
    A(richtig.luecken.some(l => l.grund === "queue_eintrag_fehlt"));
    A.equal(richtig.faelligkeiten[0].produkt, "mandatspaket_belegt");
    A.equal(abgleich({ ...ausgabe, payload: { lageAnsicht: { parlamentsKontext: { belege: [proof] } } } }).faelligkeiten[0].grund,
      "zuordnung_nicht_belegt");
    A.equal(abgleich(ausgabe, { jetztMs: Date.parse("2026-11-20T06:00:00Z"), manifest: null }).faelligkeiten[0].grund, null);
    A(abgleich(ausgabe, { jobs: [{ ...job, tenant_id: "fremd" }] }).luecken.some(l => l.grund === "queue_auftrag_abweichend"));
    const fristManipuliert = { ...job, payload: { ...job.payload, faelligkeit: {
      urspruenglichFaelligAm: new Date(due).toISOString(), frist: "2026-11-20T05:00:00.000Z" } } };
    A.equal(abgleich(ausgabe, { jobs: [fristManipuliert] }).faelligkeiten[0].grund, "queue_auftrag_abweichend");
    A.equal(abgleich({ ...ausgabe, user_id: "fremd" }).faelligkeiten[0].grund, "zuordnung_nicht_belegt");
    A.equal(abgleich({ ...ausgabe, generated_at: "2026-11-19T05:15:01Z" }).faelligkeiten[0].grund, "morgenpaket_verspaetet");
    basis.belege.set(id, await speicher.sichern(binding, { ...inhalt, quellenkonflikt: true }, jetzt));
    const konflikt = abgleich(ausgabe).faelligkeiten[0];
    A.equal(konflikt.abruf, "teilweise");
    A.equal(konflikt.grund, "terminstand_quellenkonflikt");
    A.equal(konflikt.produkt, "ausstehend");
    basis.belege.clear();
    A.equal(abgleich(ausgabe).faelligkeiten[0].grund, "ergebnisbeleg_fehlt");
  });
  await test("Faktenstand ohne Auswertung ist bei vollständigem Morgenpaket belegt und keine Lücke", async () => {
    const weg = require("../lib/helmut/landesfakten-abruf").katalogQuellen().find(w => w.id === "bundestag-abstimmungslisten"), pfad = "rp-" + weg.id;
    const faktenquelle = { id: weg.id, retrievalPathId: pfad, url: weg.url, type: "parliament", crawlMethod: "landesfakten-serie" };
    const payload = { art: "geteilt", quelle: faktenquelle }, hash = "a".repeat(64);
    const job = { id, idempotency_key: "fakten", tenant_id: null, first_due_at: due, due_at: due, freshness_window: "2026-11-19T00Z",
      priority: 100, status: "erledigt", finished_at: "2026-11-19T04:33:00Z", payload };
    const beleg = await Q.speicher({ storeId: "fixture", request: async (_path, o) => [JSON.parse(o.body)] })
      .sichern({ id, tenantId: null, firstDueAt: due, payload }, { art: "faktenstand", rohId: "rd-" + hash, belegHash: hash }, jetzt);
    const ausgabe = { user_id: profile.id, payload: { briefing: { currentHelmutState: {} } }, generated_at: "2026-11-19T05:14:00Z" };
    const bericht = (ausgaben, mehr = {}) => C.abgleichen({ catalog: { retrievalPaths: [{ id: pfad, legacy_source_id: weg.id, url: weg.url,
      method: weg.crawlMethod, activation_mode: "always_on", status: "healthy" }], packages: [], packagePaths: [] },
    profiles: [profile], env, jetztMs: Date.parse("2026-11-19T06:00:00Z"), manifest: null, jobs: [{ ...job, ...mehr }], analyseJobs: [],
    belege: new Map([[id, beleg]]), ausgaben });
    // Mit und ohne fertiges Paket dasselbe Ergebnis. Vorher stürzte der Abgleich genau beim fertigen Paket ab.
    for (const ausgaben of [new Map([[`2026-11-19|${profile.id}`, ausgabe]]), new Map()]) {
      const [f] = bericht(ausgaben).faelligkeiten;
      A.deepEqual([f.abruf, f.produkt, f.grund], ["faktenstand", "faktenstand_gesichert", null]);
    }
    const spaet = bericht(new Map(), { finished_at: "2026-11-21T00:00:00Z" }).faelligkeiten[0];
    A.deepEqual([spaet.verspaetet, spaet.grund], [true, "frist_verfehlt"]);
  });
  await test("Abgleich prüft verdrängte Katalog-Personensuche anhand des Profilfeeds", () => {
    const profil = { ...profile, fullName: "Testmandat Bund" };
    const person = require("../lib/helmut/scheduler").personNewsSource(profil);
    const legacyUrl = person.rssUrl;
    const catalog = { retrievalPaths: [
      { id: "rp-" + person.id, legacy_source_id: person.id, method: "rss", url: legacyUrl,
        publisher_id: "aggregator-gdelt", represents_type: "person", activation_mode: "always_on", status: "healthy" },
      { id: "rp-fehlt", method: "rss", url: "https://amt.example/feed", activation_mode: "always_on", status: "healthy" }
    ], packages: [{ id: "pkg-fixture", key: "profil-" + profil.id, status: "active" }],
    packagePaths: [{ package_id: "pkg-fixture", retrieval_path_id: "rp-" + person.id }] };
    const auftraege = person.rssUrls.map((url, index) => ({
      jobType: "source_fetch", idempotencyKey: "personenfeed-" + index, tenantId: profil.id,
      payload: { art: index === 0 ? "person-aktuell" : "person-archiv", quelle: { ...person, rssUrl: url, rssUrls: [url] } }
    }));
    const bericht = (jobs, profiles = [profil]) => C.abgleichen({
      catalog, profiles, env, jetztMs: jetzt, manifest: { cursor: jobs.length, auftraege: jobs },
      jobs: [], belege: new Map(), analyseJobs: [], ausgaben: new Map()
    }).luecken;
    const luecken = bericht(auftraege);
    A(!luecken.some(l => l.wegId === "rp-" + person.id || l.grund === "personensuche_nicht_geplant"));
    A(luecken.some(l => l.wegId === "rp-fehlt" && l.grund === "abrufweg_nicht_eingeplant"));
    A(bericht(auftraege.map(j => ({ ...j, tenantId: "fremd" })))
      .some(l => l.wegId === "person-aktuell" && l.grund === "personensuche_nicht_geplant"));
    A(!bericht(auftraege, [{ ...profil, fullName: "Interner Vermerk" }])
      .some(l => l.grund === "personensuche_nicht_geplant"));
    A(!bericht(auftraege, [profil, { ...profil, id: "weiteres-mandat" }])
      .some(l => l.grund === "personensuche_nicht_geplant"));
  });
  await test("Nur ein belegter globaler Planungsstand unterscheidet Konfigwechsel von fehlender Sollposition", () => {
    const P = require("../lib/helmut/quellenarchitektur/planstand");
    const SM = require("../lib/helmut/quellenarchitektur/source-mode");
    const ruhigesProfil = { id: "fixture-planstand", party: "Fraktionslos", parliamentType: "Bundestag" };
    const pfad = { id: "rp-neuer-weg", legacy_source_id: "neuer-weg", method: "rss",
      url: "https://amt.example/neu.xml", activation_mode: "always_on", status: "healthy",
      created_at: "2026-12-29T22:00:00Z", updated_at: "2026-12-30T00:29:15Z" }; // 01:29 Berlin
    const katalog = { retrievalPaths: [pfad], packages: [], packagePaths: [], publishers: [] };
    const manifestMit = stand => ({ zustand: "fertig", cursor: 0, auftraege: [],
      tagesplan: stand ? { quellenstand: stand } : null });
    const abgleich = ({ stand = null, pfade = [pfad], profiles = [ruhigesProfil], manifest }) => C.abgleichen({
      catalog: { ...katalog, retrievalPaths: pfade }, profiles, manifest: manifest ?? manifestMit(stand),
      jobs: [], belege: new Map(), analyseJobs: [], ausgaben: new Map(), lageAusgaben: new Map(),
      dipOriginale: new Map(), jetztMs: Date.parse("2026-12-30T10:15:00Z"), env,
      manifestStandMs: Date.parse("2026-12-29T23:01:00Z")
    });
    const standFuer = (pfade, profiles = [ruhigesProfil]) => {
      const catalog = { ...katalog, retrievalPaths: pfade };
      return P.erstelle({ plan: SM.buildRelationalCrawlPlan({ ...catalog, profiles, env }),
        katalog: catalog, profiles });
    };
    const neu = abgleich({ stand: { version: P.VERSION, wege: {} } });
    A(!neu.luecken.some(l => l.wegId === "rp-neuer-weg"));
    // Gegenprobe: Pfad war im Planstand vorhanden. Sachfremdes updated_at nach
    // dem Plan (z. B. Anzeigefeld) darf die fehlende Sollposition nicht verdecken.
    const bestehenderWeg = { ...pfad, id: "rp-bestehender-weg", legacy_source_id: "bestehender-weg",
      url: "https://amt.example/bestehend.xml" };
    const standMitPfad = standFuer([bestehenderWeg]);
    A(P.gueltig(standMitPfad));
    A.equal(typeof standMitPfad.wege["rp-bestehender-weg"], "string");
    A(!Object.hasOwn(standMitPfad, "profile"));
    const gegenprobe = abgleich({ stand: standMitPfad, pfade: [{ ...bestehenderWeg,
      updated_at: "2026-12-30T01:40:00Z" }] });
    A(gegenprobe.luecken.some(l => l.wegId === "rp-bestehender-weg" && l.grund === "abrufweg_nicht_eingeplant"));
    A(!gegenprobe.uebergaenge.some(u => u.wegId === "rp-bestehender-weg"));
    A(neu.uebergaenge.some(u => u.wegId === "rp-neuer-weg" && u.grund === "katalogwechsel_nach_tagesplan"));
    // Relevante Wegänderung nach Plan (URL) ist dagegen als Übergang belegt.
    const geaendert = abgleich({ stand: standMitPfad,
      pfade: [{ ...bestehenderWeg, url: "https://amt.example/geaendert.xml", updated_at: "2026-12-30T01:40:00Z" }] });
    A(!geaendert.luecken.some(l => l.wegId === "rp-bestehender-weg" && l.grund === "abrufweg_nicht_eingeplant"));
    A(geaendert.uebergaenge.some(u => u.wegId === "rp-bestehender-weg" && u.grund === "katalogwechsel_nach_tagesplan"));
    // Kanonische Abrufidentität: reine Umsortierung der Google-News-Parameter
    // (hl/gl/ceid/q) ist keine relevante Änderung und darf eine fehlende
    // Planposition nicht verdecken; eine andere Suchdefinition schon.
    // Die Suchadresse selbst ist inzwischen ohne Rechte und wird sichtbar nicht eingeplant.
    const rechteZurueck = require("./fixtures/quellenrechte-offen")();
    const googleWeg = { id: "rp-google-pflicht", legacy_source_id: "google-pflicht",
      method: "googlenews_search", activation_mode: "always_on", status: "healthy",
      url: "https://news.google.com/rss/search?q=%22Wirtschaft%22&hl=de&gl=DE&ceid=DE:de",
      updated_at: "2026-12-30T00:29:00Z" };
    const standGoogle = standFuer([googleWeg]);
    A.equal(typeof standGoogle.wege["rp-google-pflicht"], "string");
    const umsortiert = abgleich({ stand: standGoogle, pfade: [{ ...googleWeg,
      url: "https://news.google.com/rss/search?hl=de&q=%22Wirtschaft%22&ceid=DE:de&gl=DE",
      updated_at: "2026-12-30T01:40:00Z" }] });
    A(umsortiert.luecken.some(l => l.wegId === "rp-google-pflicht" && l.grund === "abrufweg_nicht_eingeplant"));
    A(!umsortiert.uebergaenge.some(u => u.wegId === "rp-google-pflicht"));
    const neueSuche = abgleich({ stand: standGoogle, pfade: [{ ...googleWeg,
      url: "https://news.google.com/rss/search?q=%22Verteidigung%22&hl=de&gl=DE&ceid=DE:de",
      updated_at: "2026-12-30T01:40:00Z" }] });
    A(!neueSuche.luecken.some(l => l.wegId === "rp-google-pflicht" && l.grund === "abrufweg_nicht_eingeplant"));
    A(neueSuche.uebergaenge.some(u => u.wegId === "rp-google-pflicht" && u.grund === "katalogwechsel_nach_tagesplan"));
    rechteZurueck();
    const gesperrt = abgleich({ stand: standGoogle, pfade: [googleWeg] });
    A(gesperrt.uebergaenge.some(u => u.wegId === "rp-google-pflicht" && u.grund === "quellenrechte_gesperrt"));
    A(!gesperrt.luecken.some(l => l.wegId === "rp-google-pflicht"));
    // Ohne gueltigen Planstand bleibt die Luecke sichtbar (fail closed); alte
    // v1-Staende mit Profileintrag werden verworfen.
    for (const stand of [null, { version: 1, wege: {}, profile: { x: { mandate: [], person: [] } } },
      { version: P.VERSION, wege: { "rp-bestehender-weg": "neu" } },
      { version: P.VERSION, wege: {}, profile: {} }]) {
      A(abgleich({ stand, pfade: [bestehenderWeg] }).luecken
        .some(l => l.wegId === "rp-bestehender-weg" && l.grund === "abrufweg_nicht_eingeplant"));
    }
    // Auch das Altmanifest ohne quellenstand (Stand 30.12.) bleibt lesbar und
    // meldet die fehlende Sollposition, statt sie faelschlich auszublenden.
    const altesManifest = { zustand: "fertig", cursor: 0, auftraege: [], tagesplan: { tag: "2026-12-30" } };
    A(abgleich({ manifest: altesManifest, pfade: [bestehenderWeg] }).luecken
      .some(l => l.wegId === "rp-bestehender-weg" && l.grund === "abrufweg_nicht_eingeplant"));
    // Planstand bindet nur globale Wege; personen-/mandatsbezogene Pfade und
    // Profile bleiben draussen, damit keine Mandats-ID persistiert wird.
    const mandatId = "mandat-fixture-geheim-123";
    const privatProfil = { ...ruhigesProfil, id: mandatId };
    const globalNews = { id: "rp-regierung-news-rss", legacy_source_id: "regierung-news-rss",
      method: "rss", url: "https://regierung.example/feed.xml",
      activation_mode: "always_on", status: "healthy" };
    const privatWeg = { id: `rp-${mandatId}-news`, legacy_source_id: `${mandatId}-news`,
      method: "rss", represents_type: "person", activation_mode: "always_on", status: "healthy",
      url: `https://data.gdeltproject.org/gdeltv3/gal/?q=%22${mandatId}%22` };
    const privatKatalog = { ...katalog, retrievalPaths: [globalNews, privatWeg],
      packages: [{ id: "pkg-personal", key: "profil-" + mandatId, status: "active" }],
      packagePaths: [{ package_id: "pkg-personal", retrieval_path_id: privatWeg.id }] };
    const privatPlan = SM.buildRelationalCrawlPlan({ ...privatKatalog, profiles: [privatProfil], env });
    A(privatPlan.aktiv.some(a => a.id === privatWeg.id), "Fixture muss den persoenlichen Pfad aktiv enthalten");
    const privatStand = P.erstelle({ plan: privatPlan, katalog: privatKatalog, profiles: [privatProfil] });
    A(P.gueltig(privatStand));
    A(privatStand.wege[globalNews.id]);
    A(!Object.hasOwn(privatStand.wege, privatWeg.id));
    A(!Object.hasOwn(privatStand, "profile"));
    A(!JSON.stringify(privatStand).includes(mandatId));
    A.equal(P.istGlobalerWeg(globalNews, [mandatId]), true);
    A.equal(P.istGlobalerWeg(privatWeg, [mandatId]), false);
    // Auch ein bewusst ausgeschlossener Profil-Sachweg darf im Abgleich nicht
    // als angeblich neuer globaler Weg auftauchen.
    const sachWeg = { id: `rp-${mandatId}-news-themen-medien`,
      legacy_source_id: `${mandatId}-news-themen-medien`, method: "rss",
      activation_mode: "always_on", status: "healthy",
      url: `https://data.gdeltproject.org/gdeltv3/gal/?q=%22${mandatId}%22` };
    const sachKatalog = { ...katalog, retrievalPaths: [sachWeg] };
    const sachPlan = SM.buildRelationalCrawlPlan({ ...sachKatalog, profiles: [privatProfil], env });
    A(sachPlan.aktiv.some(a => a.id === sachWeg.id), "Fixture muss den Profil-Sachweg aktiv enthalten");
    const sachStand = P.erstelle({ plan: sachPlan, katalog: sachKatalog, profiles: [privatProfil] });
    A(P.gueltig(sachStand));
    A.deepEqual(sachStand.wege, {});
    const sachAbgleich = abgleich({ stand: sachStand, pfade: [sachWeg], profiles: [privatProfil] });
    // Der bisherige Bedarf bleibt fuer die Lueckenpruefung erhalten; nur die
    // Uebergangsausnahme ist fuer den ausgeschlossenen Weg gesperrt.
    A(sachAbgleich.luecken.some(l => l.wegId === sachWeg.id && l.grund === "abrufweg_nicht_eingeplant"));
    A(!sachAbgleich.uebergaenge.some(u => u.wegId === sachWeg.id));
    // Echter Bundestag-Weg mit und ohne Legacy-Anreicherung: der Planer nutzt
    // die Legacy-Quelle, der Leser die relationale Zeile. Beide muessen den
    // Fingerabdruck aus derselben relationalen Kataloggrundlage bilden, sonst
    // wird eine echte Planluecke als Katalogwechsel ausgeblendet.
    const { buildFullModel } = require("../lib/helmut/quellenarchitektur");
    const { v1Sources } = require("../lib/helmut/sources");
    // Der Weg ist seit der Rechtesperre pausiert. Für die Planprüfung zählt nur seine Form.
    const planZurueck = require("./fixtures/quellenrechte-offen")();
    const bundestagRow = { ...buildFullModel().retrievalPaths.find(p => p.id === "rp-bundestag"), status: "needs_review", activation_mode: "always_on" };
    const legacyQuelle = { ...v1Sources.find(s => s.id === "bundestag"), active: true, rechtePause: false };
    A(bundestagRow && legacyQuelle);
    // Kurze, auch deaktivierte Profilkennung darf keinen Teiltreffer auf einen
    // oeffentlichen Pflichtweg (rp-bundestag) bilden und dessen Bedarf entfernen.
    const kurzProfil = { id: "bund", party: "Fraktionslos", parliamentType: "Bundestag", profileActive: false };
    const aktivesProfil = { ...ruhigesProfil, id: "fixture-aktiv" };
    const kurzStand = standFuer([bundestagRow], [aktivesProfil]);
    A.equal(P.istGlobalerWeg({ ...bundestagRow,
      source: { id: "bundestag", crawlMethod: "rss", url: bundestagRow.url } }, ["bund"]), true);
    for (const stand of [null, kurzStand]) {
      const kurz = abgleich({ stand, pfade: [bundestagRow], profiles: [kurzProfil, aktivesProfil] });
      A(kurz.luecken.some(l => l.wegId === "rp-bundestag" && l.grund === "abrufweg_nicht_eingeplant"));
      A(!kurz.uebergaenge.some(u => u.wegId === "rp-bundestag"));
    }
    const bundestagKatalog = { ...katalog, retrievalPaths: [bundestagRow] };
    const planerPlan = SM.buildRelationalCrawlPlan({ ...bundestagKatalog, profiles: [ruhigesProfil],
      legacySources: [legacyQuelle], env });
    const planOhneLegacy = SM.buildRelationalCrawlPlan({ ...bundestagKatalog, profiles: [ruhigesProfil], env });
    A.equal(planerPlan.aktiv.length, 1);
    A.equal(planerPlan.aktiv[0].source.type, "bundestag");
    A.equal(planOhneLegacy.aktiv.length, 1);
    A.equal(planOhneLegacy.aktiv[0].source.type, "media");
    const planerStand = P.erstelle({ plan: planerPlan, katalog: bundestagKatalog, profiles: [ruhigesProfil] });
    const standOhneLegacy = P.erstelle({ plan: planOhneLegacy, katalog: bundestagKatalog, profiles: [ruhigesProfil] });
    A(P.gueltig(planerStand));
    A(P.gueltig(standOhneLegacy));
    A.equal(planerStand.wege["rp-bundestag"], standOhneLegacy.wege["rp-bundestag"]);
    for (const stand of [planerStand, standOhneLegacy]) {
      const legacyFall = abgleich({ stand, pfade: [bundestagRow] });
      A(legacyFall.luecken.some(l => l.wegId === "rp-bundestag" && l.grund === "abrufweg_nicht_eingeplant"));
      A(!legacyFall.uebergaenge.some(u => u.wegId === "rp-bundestag"));
    }
    // Unklare gemeinsame Herkunft (keine relationale Zeile beim Einfrieren)
    // darf die Planluecke nicht als neuen oder geaenderten Weg ausblenden.
    const unklarerStand = P.erstelle({ plan: planerPlan,
      katalog: { ...bundestagKatalog, retrievalPaths: [] }, profiles: [ruhigesProfil] });
    A(P.gueltig(unklarerStand));
    A.equal(unklarerStand.wege["rp-bundestag"], null);
    const unklar = abgleich({ stand: unklarerStand, pfade: [bundestagRow] });
    A(unklar.luecken.some(l => l.wegId === "rp-bundestag" && l.grund === "abrufweg_nicht_eingeplant"));
    A(!unklar.uebergaenge.some(u => u.wegId === "rp-bundestag"));
    planZurueck();
    // Ein gesperrter Personenweg wird gemeldet, seine Kennung nicht.
    const personGesperrt = abgleich({ stand: privatStand, pfade: [{ ...privatWeg, url: "https://news.google.com/rss/search?q=%22x%22" }], profiles: [privatProfil] });
    A(personGesperrt.uebergaenge.some(u => u.grund === "quellenrechte_gesperrt" && u.wegId === null));
    A(!JSON.stringify(personGesperrt.uebergaenge).includes(mandatId));
  });
  await test("Planbeleg bleibt bei Einreihungsfortsetzung und geändertem Speicherzeitstempel wirksam", async () => {
    const PS = require("../lib/helmut/quellenarchitektur/planstand");
    const J = require("../lib/helmut/quellen-planungsrest");
    const SM = require("../lib/helmut/quellenarchitektur/source-mode");
    const crypto = require("node:crypto");
    const { isDeepStrictEqual } = require("node:util");
    const kanon = v => Array.isArray(v) ? v.map(kanon)
      : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, kanon(v[k])])) : v;
    const digest = v => crypto.createHash("sha256").update(JSON.stringify(kanon(v))).digest("hex");
    const tag = "2026-12-30";
    const ruhigesProfil = { id: "fixture-einreihung", party: "Fraktionslos", parliamentType: "Bundestag" };
    const pfad = key => ({ id: `rp-${key}`, legacy_source_id: key, method: "rss",
      url: `https://amt.example/${key}.xml`, activation_mode: "always_on", status: "healthy",
      updated_at: "2026-12-30T00:29:00Z" });
    const vorhanden = { retrievalPaths: [pfad("alter-weg"), pfad("fehlender-weg"), pfad("zweiter-weg")],
      packages: [], packagePaths: [], publishers: [] };
    const plan = SM.buildRelationalCrawlPlan({ ...vorhanden, profiles: [ruhigesProfil], env });
    const stand = PS.erstelle({ plan, katalog: vorhanden, profiles: [ruhigesProfil] });
    A(PS.gueltig(stand));
    const quelle = key => plan.aktiv.find(a => a.id === `rp-${key}`).source;
    const job = (key, tenantId = null) => ({ jobType: "source_fetch", idempotencyKey: `job-${key}`,
      tenantId, payload: { art: tenantId ? "person-aktuell" : "geteilt", quelle: quelle(key) },
      dueAt: `${tag}T03:00:00Z` });
    const rows = new Map();
    const request = async (path, options = {}) => {
      const u = new URL(path, "http://isoliert.invalid"), method = options.method || "GET";
      if (u.pathname === "/rest/v1/rpc/helmut_quellenplan_cursor_cas" && method === "POST") {
        const { p_id, p_expected, p_next_cursor } = JSON.parse(options.body);
        const old = rows.get(p_id);
        const match = old && isDeepStrictEqual(old.data, JSON.parse(p_expected));
        if (match) rows.set(p_id, { id: p_id, data: { ...old.data, cursor: p_next_cursor,
          zustand: p_next_cursor === old.data.auftraege.length ? "fertig" : "offen" } });
        return [{ id: p_id, uebernommen: Boolean(match) }];
      }
      if (method === "POST") {
        const row = JSON.parse(options.body);
        if (rows.has(row.id)) throw Error("post-abgelehnt");
        rows.set(row.id, structuredClone(row));
        return [{ id: row.id }];
      }
      const rowId = (u.searchParams.getAll("id").find(x => x.startsWith("eq.")) || "").slice(3);
      if (rowId) return rows.has(rowId) ? [structuredClone(rows.get(rowId))] : [];
      return [];
    };
    const journal = J.erzeugePlanungsrest({ request, storeId: "isolierter-store" });
    // Manifest friert Auftraege und Planstand VOR dem Enqueue ein.
    const mandatsAuftrag = { jobType: "source_fetch", idempotencyKey: "job-entferntes-mandat",
      tenantId: "mandat-entfernt", dueAt: `${tag}T03:00:00Z`,
      payload: { art: "person-aktuell", quelle: { id: "mandat-entfernt-news", type: "person",
        crawlMethod: "rss", url: "https://news.example/mandat-entfernt",
        rssUrl: "https://news.example/mandat-entfernt",
        rssUrls: ["https://news.example/mandat-entfernt"] } } };
    const eingefroren = await journal.sichereManifest(tag, { tagesplan: { tag, quellenstand: stand },
      auftraege: [job("alter-weg"), mandatsAuftrag, job("zweiter-weg")] });
    const nachErstem = await journal.bewegeCursor(tag, eingefroren, 1);
    A.equal(nachErstem.cursor, 1);
    // Waehrend der unterbrochenen Einreihung wird ein neuer Weg aktiv.
    const jetztKatalog = { ...vorhanden, retrievalPaths: [...vorhanden.retrievalPaths, pfad("neuer-weg")] };
    // Mandatsloeschung bereinigt das Manifest wie helmut_mandatsloeschung_plaene:
    // der Auftrag des geloeschten Mandats faellt weg, der Cursor bleibt monoton,
    // tagesplan und eingefrorener Planstand bleiben unveraendert; der
    // Speicherzeitstempel (updated_at) wandert dagegen nach hinten.
    const row = [...rows.values()][0];
    const auftraege = row.data.auftraege.filter(j => j.tenantId !== "mandat-entfernt");
    const cursor = row.data.auftraege.slice(0, row.data.cursor).filter(j => j.tenantId !== "mandat-entfernt").length;
    row.data = { ...row.data, auftraege, cursor, zustand: cursor === auftraege.length ? "fertig" : "offen",
      manifestHash: digest([tag, auftraege, row.data.tagesplan]) };
    row.updated_at = "2026-12-30T01:48:14.000Z";
    const fortgesetzt = await journal.lesen(tag);
    A.equal(fortgesetzt.cursor, 1);
    A.equal(fortgesetzt.zustand, "offen");
    A.deepEqual(fortgesetzt.tagesplan.quellenstand, stand);
    const fertig = await journal.bewegeCursor(tag, fortgesetzt, 2);
    A.equal(fertig.zustand, "fertig");
    const bericht = C.abgleichen({ catalog: jetztKatalog, profiles: [ruhigesProfil], manifest: fertig,
      jobs: [], belege: new Map(), analyseJobs: [], ausgaben: new Map(), lageAusgaben: new Map(),
      dipOriginale: new Map(), jetztMs: Date.parse("2026-12-30T10:15:00Z"), env,
      manifestStandMs: Date.parse(row.updated_at) });
    const planluecke = id => bericht.luecken.some(l => l.wegId === id
      && ["abrufweg_nicht_eingeplant", "abrufdefinition_abweichend", "tagesmanifest_fehlt"].includes(l.grund));
    A(!planluecke("rp-neuer-weg"));
    A(!planluecke("rp-alter-weg"));
    A(!planluecke("rp-zweiter-weg"));
    A(bericht.luecken.some(l => l.wegId === "rp-fehlender-weg" && l.grund === "abrufweg_nicht_eingeplant"));
    A(!bericht.uebergaenge.some(u => u.wegId === "rp-fehlender-weg"));
    A(bericht.uebergaenge.some(u => u.wegId === "rp-neuer-weg" && u.grund === "katalogwechsel_nach_tagesplan"));
  });
  await test("Sachfremde Profiländerung und DIP-Zugang lösen keine falsche Ausblendung aus", () => {
    const PS = require("../lib/helmut/quellenarchitektur/planstand");
    const S = require("../lib/helmut/scheduler");
    const dip = require("../lib/helmut/dip");
    const vorProfil = { ...profile, fullName: "Testmandat Bund" };
    const person = S.personNewsSource(vorProfil);
    const legacyUrl = person.rssUrl;
    const katalog = { retrievalPaths: [
      { id: "rp-" + person.id, legacy_source_id: person.id, method: "rss", url: legacyUrl,
        publisher_id: "aggregator-gdelt", represents_type: "person", activation_mode: "always_on", status: "healthy" }
    ], packages: [{ id: "pkg-fixture", key: "profil-" + vorProfil.id, status: "active" }],
    packagePaths: [{ package_id: "pkg-fixture", retrieval_path_id: "rp-" + person.id }], publishers: [] };
    const stand = PS.erstelle({ plan: { aktiv: [] }, katalog, profiles: [vorProfil] });
    A(PS.gueltig(stand));
    A.deepEqual(stand.wege, {});
    const abgleich = (s, profiles = [vorProfil], catalog = katalog) => C.abgleichen({
      catalog, profiles, manifest: { zustand: "fertig", cursor: 0, auftraege: [],
        tagesplan: { quellenstand: s } },
      jobs: [], belege: new Map(), analyseJobs: [], ausgaben: new Map(), lageAusgaben: new Map(),
      dipOriginale: new Map(), jetztMs: Date.parse("2026-12-30T10:15:00Z"), env,
      manifestStandMs: Date.parse("2026-12-29T23:01:00Z")
    });
    const nachProfil = { ...vorProfil, updatedAt: "2026-12-30T00:48:14Z",
      communicationStyle: "persoenlich", localMedia: true };
    const suchDefs = S.mandateNewsSources(vorProfil);
    A(suchDefs.length >= 2);
    // Kommunikationsstil ändert nur updatedAt; ohne mandatsbezogenen Planbeleg
    // bleiben alle fehlenden Mandats-/Personensuchen sichtbar.
    const stil = abgleich(stand, [nachProfil]);
    A(stil.luecken.some(l => l.grund === "personensuche_nicht_geplant"));
    A.equal(stil.luecken.filter(l => l.grund === "mandatssuche_nicht_geplant").length, suchDefs.length);
    A(!stil.uebergaenge.some(u => u.grund === "profilkonfig_nach_tagesplan"));
    // DIP: fehlender Zugang wird vor der Übergangsausnahme sichtbar; mit Zugang
    // ist die nach Plan aktivierte rp-dip-Position ein belegter Übergang, bei
    // unverändertem Planstand und fehlendem Job eine fehlende Sollposition.
    const dipWeg = { id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
      method: "api", parser: "dip-json", url: "https://search.dip.bundestag.de/api/v1",
      status: "healthy", activation_mode: "always_on", updated_at: "2026-12-30T00:29:00Z" };
    const dipKatalog = { retrievalPaths: [dipWeg], packages: [], packagePaths: [], publishers: [] };
    A(dip.quellenwegAktiv(dipKatalog));
    const dipAbgleich = (standDip, dipEnv) => C.abgleichen({
      catalog: dipKatalog, profiles: [profile],
      manifest: { zustand: "fertig", cursor: 0, auftraege: [], tagesplan: { quellenstand: standDip } },
      jobs: [], belege: new Map(), analyseJobs: [], ausgaben: new Map(), lageAusgaben: new Map(),
      dipOriginale: new Map(), jetztMs: Date.parse("2026-12-30T10:15:00Z"), env: dipEnv,
      manifestStandMs: Date.parse("2026-12-29T23:01:00Z")
    });
    const leer = { version: PS.VERSION, wege: {} };
    const ohneZugang = dipAbgleich(leer, { ...env, DIP_API_KEY: "" });
    A(ohneZugang.luecken.some(l => l.wegId === "rp-dip" && l.grund === "dip_zugang_fehlt"));
    A(!ohneZugang.uebergaenge.some(u => u.wegId === "rp-dip"));
    const mitZugang = dipAbgleich(leer, env);
    A(mitZugang.uebergaenge.some(u => u.wegId === "rp-dip" && u.grund === "katalogwechsel_nach_tagesplan"));
    A(!mitZugang.luecken.some(l => l.wegId === "rp-dip"));
    const dipStand = PS.erstelle({ plan: { aktiv: [] }, katalog: dipKatalog, profiles: [profile] });
    A(PS.gueltig(dipStand));
    A.equal(typeof dipStand.wege["rp-dip"], "string");
    const ohneJob = dipAbgleich(dipStand, env);
    A(ohneJob.luecken.some(l => l.wegId === "rp-dip" && l.grund === "abrufweg_nicht_eingeplant"));
    const vorhandenOhneZugang = dipAbgleich(dipStand, { ...env, DIP_API_KEY: "" });
    A(vorhandenOhneZugang.luecken.some(l => l.wegId === "rp-dip" && l.grund === "dip_zugang_fehlt"));
  });
  await test("Leser spart Analyseabfragen für Teilabrufe; fehlende Abschlüsse bleiben sichtbar", async () => {
    const rohId = "rd-" + "a".repeat(64), stand = "b".repeat(64);
    const kennung = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
    const jobs = [1, 2].map(n => ({ id: kennung(n), idempotency_key: "quelle-" + n, tenant_id: null,
      first_due_at: due, finished_at: new Date(jetzt).toISOString(), priority: 100, status: "erledigt",
      payload: { art: "geteilt", quelle: { id: "fixture-rss", url: "https://quelle.example/feed" } } }));
    const journal = Q.speicher({ storeId: "offline", request: async (_path, o) => [JSON.parse(o.body)] });
    const belege = await Promise.all(jobs.map(async (job, i) => ({ id: journal.id(job.id),
      data: await journal.sichern({ id: job.id, tenantId: null, firstDueAt: due, payload: job.payload },
        { art: i === 0 ? "teilweise" : "rohfassungen", rohIds: [rohId], analyse: [{ rohId, stand, jobId: kennung(11 + i) }] },
        jetzt) })));
    let analyselesungen = 0, legacyLesungen = 0;
    const lese = rpcFehler => C.lese({ catalog: { retrievalPaths: [{ id: "rp-fixture" }], packages: [], packagePaths: [] },
      profiles: [], env: { ...env, HELMUT_SUPABASE_STORE_ID: "offline" }, jetztMs: jetzt, now: () => jetzt,
      deadlineAt: jetzt + 1000, storage: { supabaseRequest: async path => {
        const url = new URL(path, "http://localhost");
        const params = url.searchParams;
        if (url.pathname === "/rest/v1/rpc/helmut_quellenfaelligkeiten_leseseite") {
          A.equal(params.get("p_ab"), "2026-11-12T00:00:00.000Z");
          A.equal(params.get("limit"), "500");
          A.equal(params.get("order"), "id.asc");
          if (rpcFehler) throw rpcFehler;
          return jobs;
        }
        if (params.get("job_type") === "eq.source_fetch") { legacyLesungen++; return jobs; }
        if (params.get("job_type") === "eq.document_understanding") {
          analyselesungen++;
          A.equal(params.get("id"), `in.(${kennung(12)})`);
          A.equal(params.get("status"), "eq.erledigt");
          A.equal(params.get("tenant_id"), "is.null");
          return [];
        }
        if (path.includes("helmut_store?id=in.")) return belege;
        A(path.includes("helmut_store?id=eq.offline-quellenplan-")); return [];
      } } });
    const bericht = await lese();
    A.equal(analyselesungen, 1);
    A.equal(legacyLesungen, 0);
    A.deepEqual(bericht.faelligkeiten.map(f => f.grund), ["abruf_inhalt_unvollstaendig", "analyse_nicht_belegt"]);
    const fehlt = Error('Supabase storage failed (404): {"code":"PGRST202","message":"public.helmut_quellenfaelligkeiten_leseseite fehlt"}');
    A.deepEqual(await lese(fehlt), bericht);
    A.equal(legacyLesungen, 1);
    await A.rejects(lese(Error("Supabase storage failed (503): ueberlastet")), /503/);
    A.equal(legacyLesungen, 1);
  });
  await test("Quellenauftrag mit Fehlertext bricht den Fälligkeitsleser nicht mit unbekanntem Ausgang ab", async () => {
    const job = { id, idempotency_key: "gescheitert-mit-text", tenant_id: null, first_due_at: due, due_at: due,
      freshness_window: "2026-11-19T00Z", priority: 100, status: "fehlgeschlagen",
      finished_at: new Date(jetzt).toISOString(), last_error: "HTTP 503: synthetischer Endfehler",
      payload: { art: "geteilt", quelle } };
    const gelesen = [];
    const bericht = await C.lese({ catalog: { retrievalPaths: [{ id: "rp-fixture" }], packages: [], packagePaths: [] },
      profiles: [], env: { ...env, HELMUT_SUPABASE_STORE_ID: "offline" }, jetztMs: jetzt, now: () => jetzt,
      deadlineAt: jetzt + 1000, storage: { supabaseRequest: async path => {
        gelesen.push(path);
        const url = new URL(path, "http://localhost");
        if (url.pathname === "/rest/v1/rpc/helmut_quellenfaelligkeiten_leseseite") return [job];
        if (url.pathname.endsWith("/helmut_store")) return [];
        throw Error("unerwarteter Lesezugriff: " + path.slice(0, 80));
      } } });
    A.equal(bericht.zustand, "eingeschraenkt");
    A.equal(bericht.faelligkeiten.length, 1);
    A.equal(bericht.faelligkeiten[0].abruf, "fehlgeschlagen");
    A.equal(bericht.faelligkeiten[0].grund, "abruf_endfehler");
    A.equal(typeof bericht.faelligkeiten[0].blocker, "string");
    A(bericht.faelligkeiten[0].blocker.length > 0);
    A(gelesen.some(p => p.includes("quellenplan-2026-11-19")));
  });
  await test("Ein nachgeholter Quellenausfall ist keine offene Lücke mehr, ein laufender schon", async () => {
    const TAG = 86400000, weg = { id: "fixture-feed", url: "https://fixture.invalid/feed", rssUrl: "https://fixture.invalid/feed", crawlMethod: "rss" };
    const job = (nr, ms, status) => ({ id: id.slice(0, -1) + nr, idempotency_key: "abruf-" + nr, tenant_id: null, first_due_at: new Date(ms).toISOString(),
      due_at: new Date(ms).toISOString(), freshness_window: new Date(ms).toISOString().slice(0, 13) + "Z", priority: 100, status,
      finished_at: new Date(ms + 60000).toISOString(), last_error: status === "fehlgeschlagen" ? "HTTP 503" : null, payload: { art: "geteilt", quelle: weg } });
    const bericht = async jobs => {
      const belege = new Map();
      for (const j of jobs.filter(j => j.status === "erledigt"))
        await Q.speicher({ storeId: "fixture", request: async (_, { body }) => { const r = JSON.parse(body); belege.set(j.id, r.data); return [r]; } })
          .sichern({ id: j.id, tenantId: null, firstDueAt: j.first_due_at, payload: j.payload }, { art: "keine-funde", rohIds: [], analyse: [] }, Date.parse(j.finished_at));
      return C.abgleichen({ catalog: { retrievalPaths: [{ id: "rp-fixture" }], packages: [], packagePaths: [], publishers: [] }, profiles: [], manifest: null,
        jobs, belege, analyseJobs: [], ausgaben: new Map(), jetztMs: jetzt, env });
    };
    const ausfall = job(1, jetzt - 2 * TAG, "fehlgeschlagen"), erfolg = job(2, jetzt - TAG, "erledigt");
    const abruf = r => r.faelligkeiten.map(f => [f.abruf, f.grund]);
    A.deepEqual(abruf(await bericht([ausfall])), [["fehlgeschlagen", "abruf_endfehler"]]);
    const geheilt = await bericht([ausfall, erfolg]);
    A.deepEqual(abruf(geheilt), [["aufgeholt", null], ["keine-funde", null]]);
    A.deepEqual(geheilt.luecken, []);
    A.equal(geheilt.faelligkeiten[0].blocker, "HTTP 503");
    A.deepEqual(abruf(await bericht([ausfall, erfolg, job(3, jetzt - 3600000, "fehlgeschlagen")])).at(-1), ["fehlgeschlagen", "abruf_endfehler"]);
  });
  await test("Fälligkeitsleser bindet den Tagesplan an den Berliner Betriebstag", async () => {
    const gelesen = [];
    const jetztMs = Date.parse("2026-12-25T23:15:00Z");
    const bericht = await C.lese({ catalog: { retrievalPaths: [{ id: "rp-fixture" }], packages: [], packagePaths: [] },
      profiles: [], env: { ...env, HELMUT_SUPABASE_STORE_ID: "offline" }, jetztMs, now: () => jetztMs,
      deadlineAt: jetztMs + 2000, storage: { supabaseRequest: async path => {
        gelesen.push(path);
        if (path.includes("/rpc/helmut_quellenfaelligkeiten_leseseite")) return [];
        if (path.includes("helmut_store?id=eq.offline-quellenplan-")) return [];
        throw Error("unerwarteter Lesezugriff: " + path);
      } } });
    A.ok(gelesen.some(p => p.includes("helmut_store?id=eq.offline-quellenplan-2026-12-26")));
    A.ok(!gelesen.some(p => p.includes("offline-quellenplan-2026-12-25")));
    A.equal(bericht.zustand, "ohne_aktiven_bedarf");
  });
  await test("Eine Tagesquelle behält den Mandatsbeleg nach Tageswechsel und die verfehlte 24-Stunden-Frist", async () => {
    const dokument = "rd-" + "e".repeat(64), stand = "f".repeat(64);
    const jobId = "00000000-0000-4000-8000-000000000002";
    const job = { id, idempotency_key: "alt", tenant_id: profile.id, first_due_at: due, due_at: due,
      freshness_window: "2026-11-19T00Z", priority: 100, status: "erledigt", finished_at: "2026-11-20T03:15:00Z",
      payload: { art: "person-aktuell", quelle: { id: "fixture-rss", url: "https://quelle.example/feed" } } };
    const QStore = Q.speicher({ storeId: "fixture", request: async (_path, o) => [JSON.parse(o.body)] });
    const beleg = await QStore.sichern({ id, tenantId: profile.id, firstDueAt: due, payload: job.payload },
      { art: "rohfassungen", rohIds: [dokument], analyse: [{ rohId: dokument, stand, jobId }] },
      Date.parse("2026-11-20T03:10:00Z"));
    const schluessel = `2026-11-20|${profile.id}`;
    const paket = { user_id: profile.id, generated_at: "2026-11-20T05:14:00Z",
      payload: { briefing: { currentHelmutState: { primaryItem: { sourceIds: [dokument] } } } } };
    const ausgaben = new Map([[schluessel, paket]]);
    const analyseJob = { id: jobId, status: "erledigt", finished_at: "2026-11-20T03:20:00Z",
      payload: { quellenstaende: { [dokument]: stand } } };
    const basis = { catalog: { retrievalPaths: [], packages: [], packagePaths: [] }, profiles: [profile],
      manifest: null, jobs: [job], belege: new Map([[id, beleg]]), analyseJobs: [analyseJob],
      ausgaben, jetztMs: Date.parse("2026-11-20T06:00:00Z"), env };
    const r = C.abgleichen(basis);
    A.equal(r.faelligkeiten[0].produkt, "mandatspaket_belegt");
    A.equal(r.faelligkeiten[0].grund, "frist_verfehlt");
    A.equal(r.faelligkeiten[0].verspaetet, true);
    const nurRohdaten = { ...paket, payload: { briefing: { currentRadarState: {
      articles: [{ documentId: dokument }], anzeige: { articles: [] } } } } };
    A.equal(C.abgleichen({ ...basis, ausgaben: new Map([[schluessel, nurRohdaten]]) }).faelligkeiten[0].grund,
      "zuordnung_nicht_belegt");
    nurRohdaten.payload.briefing.currentRadarState.anzeige.mentions = [{ documentId: dokument }];
    A.equal(C.abgleichen({ ...basis, ausgaben: new Map([[schluessel, nurRohdaten]]) }).faelligkeiten[0].produkt,
      "mandatspaket_belegt");
    A.equal(C.abgleichen({ ...basis, analyseJobs: [{ ...analyseJob, finished_at: "2026-11-20T05:15:01Z" }] })
      .faelligkeiten[0].grund, "analyse_nach_ausgabe");
    A.equal(C.abgleichen({ ...basis, analyseJobs: [{ ...analyseJob, finished_at: null }] })
      .faelligkeiten[0].grund, "analyse_nicht_belegt");
    const weiteres = "rd-" + "b".repeat(64), weitererJob = "00000000-0000-4000-8000-000000000003";
    const { ergebnis } = beleg;
    const teilbeleg = await QStore.sichern({ id, tenantId: profile.id, firstDueAt: due, payload: job.payload },
      { ...ergebnis, rohIds: [...ergebnis.rohIds, weiteres], analyse: [...ergebnis.analyse, { rohId: weiteres, stand, jobId: weitererJob }] },
      Date.parse("2026-11-20T03:10:00Z"));
    const luecke = C.abgleichen({ ...basis, belege: new Map([[id, teilbeleg]]),
      analyseJobs: [...basis.analyseJobs, { ...analyseJob, id: weitererJob, payload: { quellenstaende: { [weiteres]: stand } } }] });
    A.equal(luecke.faelligkeiten[0].grund, "zuordnung_nicht_belegt");
  });
  await test("Eine analysierte amtliche Pflichtquelle belegt auch die Lage erst nach Analyseabschluss", async () => {
    const rohId = "rd-" + "c".repeat(64), stand = "d".repeat(64);
    const jobId = "00000000-0000-4000-8000-000000000004";
    const D = require("../lib/helmut/dip"), L = require("../lib/helmut/lage-quellenbeleg");
    const url = "https://dserver.bundestag.de/btd/21/099/2109900.pdf";
    const titel = "Antrag zur Beratung über Wirtschaftspolitik", auszug = "Bundesministerium für Wirtschaft und Energie";
    const original = D.normalizeDrucksache({ id: "990001", titel, datum: "2026-11-19",
      drucksachetyp: "Antrag", fundstelle: { pdf_url: url } }).dipQuellfelder;
    const job = { id, idempotency_key: "dip-pflicht", tenant_id: null, first_due_at: due, due_at: due,
      freshness_window: "2026-11-19T00Z", priority: 35, status: "erledigt", finished_at: "2026-11-19T04:33:00Z",
      payload: { art: "dip-geteilt", quelle: { id: "dip", retrievalPathId: "rp-dip", crawlMethod: "dip",
        url: "https://search.dip.bundestag.de/api/v1" } } };
    const qs = Q.speicher({ storeId: "fixture", request: async (_path, o) => [JSON.parse(o.body)] });
    const beleg = await qs.sichern({ id, tenantId: null, firstDueAt: due, payload: job.payload },
      { art: "rohfassungen", rohIds: [rohId], analyse: [{ rohId, stand, jobId }] },
      Date.parse("2026-11-19T04:31:00Z"));
    const key = `2026-11-19|${profile.id}`;
    const belegLink = { documentId: rohId, url, quellfelderHash: original.hash };
    const anlass = { art: "bevorstehender-schritt", documentIds: [rohId], recommendation: "Prüfen Sie die Drucksache.",
      profilbezug: { satz: "Der TOP betrifft Ihren Ausschuss.", belege: [{ art: "haupt" }] }, beleg: { documentId: rohId, url } };
    const paket = { user_id: profile.id, generated_at: "2026-11-19T05:10:00Z",
      payload: { briefing: { currentHelmutState: { primaryItem: { sourceUrl: url, dipDokumentbeleg: belegLink }, tagesAnlass: anlass } } } };
    const catalog = { retrievalPaths: [{ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
      method: "api", parser: "dip-json", url: job.payload.quelle.url, status: "healthy", activation_mode: "always_on" }],
      packages: [], packagePaths: [] };
    const land = { ...profile, id: "fixture-land", parliamentType: "Landtag", state: "Berlin" };
    const basis = { catalog, profiles: [profile, land], dipOriginale: new Map([[`${rohId}|${stand}`, original]]),
      manifest: null, jobs: [job], belege: new Map([[id, beleg]]), ausgaben: new Map([[key, paket]]),
      analyseJobs: [{ id: jobId, status: "erledigt", finished_at: "2026-11-19T04:40:00Z",
        payload: { quellenstaende: { [rohId]: stand } } }], jetztMs: Date.parse("2026-11-19T06:00:00Z"), env };
    const geplant = { jobType: "source_fetch", idempotencyKey: job.idempotency_key, dueAt: due,
      freshnessWindow: job.freshness_window, priority: job.priority, payload: job.payload };
    const direkt = C.abgleichen({ ...basis, manifest: { cursor: 1, auftraege: [geplant] } });
    A.equal(direkt.faelligkeiten[0].direktabruf, true);
    A.equal(direkt.faelligkeiten[0].abruf, "rohfassungen");
    A.equal(direkt.faelligkeiten[0].direktabrufBestaetigtAm, beleg.bestaetigtAm);
    A.equal(C.abgleichen({ ...basis, manifest: { cursor: 1, auftraege: [geplant] },
      jetztMs: Date.parse("2026-11-19T04:32:00Z") }).faelligkeiten[0].direktabrufBestaetigtAm, null);
    A.equal(C.abgleichen(basis).faelligkeiten[0].direktabruf, undefined);
    const quellen = [{ vorgang_id: "vg-fixture", quellenbelege: [{ quelle_id: "q-fixture", documentId: rohId,
      titel, auszug, url, dokumentangaben: { quellfelderHash: original.hash } }] }];
    function pruefeLage(generated_at, quelle_id = "q-fixture") {
      return C.abgleichen({ ...basis, lageAusgaben: new Map([[key, { user_id: profile.id, generated_at,
        payload: { paragraphs: [titel, auszug].map(text => ({ text,
          vorgang_ids: ["vg-fixture"], quellen_ids: [quelle_id], belegstellen: [{ quelle_id, text }] })),
        quellen, quellenHash: L.hashEingabe(quellen), quellenVersion: L.VERSION, koSetHash: "a".repeat(32),
        qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION } }
      }]]) }).faelligkeiten[0];
    }
    A.equal(pruefeLage("2026-11-19T04:39:59Z").grund, "lagefrist_nicht_belegt");
    A.equal(pruefeLage("2026-11-19T04:40:01Z").grund, null);
    A.equal(pruefeLage("2026-11-19T04:40:01Z", "andere-quelle").grund, "lagefrist_nicht_belegt");
    A.equal(pruefeLage("2026-11-19T05:00:01Z").grund, "lage_verspaetet");
    A.equal(C.abgleichen({ ...basis, dipOriginale: new Map() }).faelligkeiten[0].grund, "dip_original_nicht_belegt");
    const alt = structuredClone(paket);
    alt.payload.briefing.currentHelmutState.primaryItem.dipDokumentbeleg.quellfelderHash = "0".repeat(64);
    A.equal(C.abgleichen({ ...basis, ausgaben: new Map([[key, alt]]) }).faelligkeiten[0].grund, "zuordnung_nicht_belegt");
  });
  await test("Archivschlüssel behalten die erste exakt belegte Fälligkeit des Siebentagefensters", async () => {
    const start = "2026-11-19T00Z", morgen = "2026-11-20T03:10:00Z";
    const person = require("./fixtures/altes-personenarchiv")(profile.id, "Mara Beispiel");
    const archivFeed = person.rssUrls[1];
    const altQuelle = { ...person, name: "Mara Beispiel News-Suche",
      url: person.url.replace(/%20when%3A7d$/, ""), rssUrl: archivFeed, rssUrls: [archivFeed] };
    const auftrag = { jobType: "source_fetch", idempotencyKey: "archiv", tenantId: profile.id,
      priority: 300, freshnessWindow: start, dueAt: due,
      payload: { art: "person-archiv", quelle: altQuelle } };
    const erstmals = { ...auftrag, payload: { ...auftrag.payload, faelligkeit: Q.fristen(auftrag, due) } };
    const heute = { ...auftrag, dueAt: morgen, payload: { ...auftrag.payload,
      quelle: { ...altQuelle, name: person.name, url: person.url },
      faelligkeit: Q.fristen(auftrag, morgen) } };
    const job = { id, idempotency_key: "archiv", tenant_id: profile.id, first_due_at: due, due_at: due,
      freshness_window: start, priority: 300, status: "wartend", payload: erstmals.payload };
    const plan = a => ({ cursor: 1, auftraege: [a] });
    const basis = { catalog: { retrievalPaths: [], packages: [], packagePaths: [] }, profiles: [profile],
      belege: new Map(), analyseJobs: [], ausgaben: new Map(), env };
    const pruefe = (j, manifest, archivUrspruenge, zeit) => C.abgleichen({ ...basis,
      jobs: [j], manifest, archivUrspruenge, jetztMs: Date.parse(zeit) }).faelligkeiten[0];
    A.equal(pruefe({ ...job, first_due_at: "2026-11-19T00:01:00Z" }, plan(erstmals), new Map(), due).grund,
      "queue_auftrag_abweichend");
    A.equal(pruefe(job, plan(heute), new Map(), morgen).grund, "queue_auftrag_abweichend");
    const original = pruefe(job, plan(heute), new Map([[auftrag.idempotencyKey, erstmals]]), morgen);
    A.equal(original.grund, "abruf_ausstehend");
    A.equal(original.urspruenglichFaelligAm, "2026-11-19T03:00:00.000Z");
    A.equal(original.frist, "2026-11-26T00:00:00.000Z");

    // Beim Tageswechsel fehlt die Archivposition noch in der Queue. Das neue
    // Manifest kann zuerst eintreffen, ohne die ursprüngliche Fälligkeit zu verdrängen.
    const alterTag = "2026-11-19", neuerTag = "2026-11-20";
    const altPlan = { tag: alterTag, cursor: 0, auftraege: [erstmals], zustand: "offen" };
    const plaene = new Map([[alterTag, altPlan]]), queue = new Map();
    const journal = {
      lesen: async tag => plaene.get(tag) || null,
      offene: async ({ bisTag }) => ({ plaene: [...plaene.values()].filter(p => p.tag <= bisTag && p.zustand === "offen") }),
      sichereManifest: async (tag, daten) => {
        const plan = { ...daten, tag, cursor: 0, zustand: "offen" };
        plaene.set(tag, plan); return plan;
      },
      bewegeCursor: async (tag, plan, cursor) => {
        const naechster = { ...plan, cursor, zustand: cursor === plan.auftraege.length ? "fertig" : "offen" };
        plaene.set(tag, naechster); return naechster;
      }
    };
    const deps = { planungsrest: journal, listFullProfiles: async () => [],
      sourceDemand: { kompiliereQuellenbedarf: async () => ({ auftraege: [heute], statistik: {} }),
        planeMandatsarbeit: () => ({ auftraege: [], fenster: `${neuerTag}T00Z` }) },
      enqueue: async j => {
        const neu = !queue.has(j.idempotencyKey);
        if (neu) queue.set(j.idempotencyKey, j);
        return { verfuegbar: true, neu };
      } };
    const folgetag = { env: { ...env, DIP_API_KEY: "" }, deps, jetztMs: Date.parse(morgen), darfNeuPlanen: true };
    A.equal((await P.setzePlanungFort(folgetag)).ok, true);
    A.deepEqual(queue.get(auftrag.idempotencyKey), erstmals);
    A.equal(plaene.get(alterTag).cursor, 0);
    A.equal(plaene.get(neuerTag).auftraege[0].dueAt, morgen);
    A.equal((await P.setzePlanungFort(folgetag)).altrest.vorhanden, 1);
    A.equal(plaene.get(alterTag).zustand, "fertig");
    A.equal(queue.size, 1);
    for (const abweichung of [
      { url: "https://fixture.invalid/fremd" },
      { name: "Andere Beispiel News-Suche" },
      { rssUrls: [archivFeed, person.rssUrls[0]] }
    ]) {
      const fremd = { ...heute, payload: { ...heute.payload, quelle: { ...heute.payload.quelle, ...abweichung } } };
      const gebunden = { ...plaene.get(neuerTag), cursor: 0, zustand: "offen", auftraege: [fremd], manifestHash: "0".repeat(64) };
      plaene.set(neuerTag, gebunden);
      const ergebnis = await P.setzePlanungFort(folgetag);
      A.equal(ergebnis.grund, "planung-archivursprung-abweichend");
      A.equal(ergebnis.planreparaturHash, require("../lib/helmut/quellen-planungsrest").archivfehlerBindung(gebunden));
      A.equal(plaene.get(neuerTag).cursor, 0);
      A.equal(queue.size, 1);
    }
    plaene.set(neuerTag, { ...plaene.get(neuerTag), cursor: 0, zustand: "offen", auftraege: [heute] });
    for (const [fehler, grund] of [
      [Error("Supabase storage failed (503): synthetic"), "planung-archivtransport-fortsetzbar"],
      [Error("Supabase storage timed out after 1500ms: /rest/v1/helmut_store"), "planung-archivtransport-fortsetzbar"],
      [Error("Supabase storage failed (403): synthetic"), "planung-archivursprung-nicht-bestaetigt"],
      [Error("planungsrest-stand-ungueltig"), "planung-archivursprung-nicht-bestaetigt"]
    ]) {
      const leseAlt = { ...journal, lesen: async tag => {
        if (tag === alterTag) throw fehler;
        return journal.lesen(tag);
      } };
      const gestoppt = await P.setzePlanungFort({ ...folgetag, deps: { ...deps, planungsrest: leseAlt } });
      A.equal(gestoppt.grund, grund);
      A.equal(plaene.get(neuerTag).cursor, 0);
      A.equal(queue.size, 1);
    }
    const normalerTag = plaene.get(neuerTag);
    plaene.set(neuerTag, { ...normalerTag, auftraege: [heute,
      { ...heute, idempotencyKey: "archiv-aelter", freshnessWindow: "2026-11-18T00Z" }] });
    const gemischt = { ...journal, lesen: async tag => {
      if (tag === "2026-11-18") throw Error("Supabase storage failed (503): synthetic");
      if (tag === alterTag) {
        await new Promise(resolve => setImmediate(resolve));
        throw Error("Supabase storage failed (403): synthetic");
      }
      return journal.lesen(tag);
    } };
    A.equal((await P.setzePlanungFort({ ...folgetag, deps: { ...deps, planungsrest: gemischt } })).grund,
      "planung-archivursprung-nicht-bestaetigt");
    A.equal(plaene.get(neuerTag).cursor, 0);
    plaene.set(neuerTag, normalerTag);
    const wieder = await P.setzePlanungFort(folgetag);
    A.equal(wieder.vorhanden, 1);
    A.equal(plaene.get(neuerTag).cursor, 1);
    A.deepEqual(queue.get(auftrag.idempotencyKey), erstmals);
    A.equal(erstmals.payload.quelle.name, "Mara Beispiel News-Suche");
    A.equal(heute.payload.quelle.name, "Öffentliche Personennennungen");
    const wechsel = "2026-11-26";
    const naherPlan = { tag: wechsel, auftraege: [{ ...heute, idempotencyKey: "archiv-neu",
      freshnessWindow: `${wechsel}T00Z`, dueAt: `${wechsel}T03:00:00Z` }] };
    const urspruenge = await require("../lib/helmut/quellen-planungsrest").leseArchivUrspruenge(naherPlan,
      { lesen: async () => A.fail("Ein neues Archivfenster braucht keinen alten Manifestauftrag") });
    A.equal(urspruenge.size, 0);
  });
  await test("Belegstapel werden gleichzeitig gelesen, begrenzt und in der Reihenfolge der Stapel übernommen", async () => {
    let laufend = 0, hoechstens = 0; const gestartet = [];
    const antworten = await C.ladeGleichzeitig(Array.from({ length: 30 }, (_, i) => i), async (teil, nr) => {
      gestartet.push(nr); laufend++; hoechstens = Math.max(hoechstens, laufend);
      // Spätere Stapel antworten zuerst: die Reihenfolge darf trotzdem nicht kippen.
      await new Promise(fertig => setTimeout(fertig, 30 - teil));
      laufend--; return teil * 2;
    });
    A.deepEqual(antworten, Array.from({ length: 30 }, (_, i) => i * 2));
    A.deepEqual(gestartet, Array.from({ length: 30 }, (_, i) => i));
    A.ok(hoechstens > 1, "Stapel liefen nacheinander statt gleichzeitig");
    A.ok(hoechstens <= 6, `zu viele gleichzeitige Abrufe: ${hoechstens}`);
    A.deepEqual(await C.ladeGleichzeitig([], async () => A.fail("ohne Stapel kein Abruf")), []);
  });
  await test("Ein Fehler in einem Belegstapel bricht ab und startet keine weiteren Stapel", async () => {
    const gestartet = [];
    await A.rejects(C.ladeGleichzeitig(Array.from({ length: 30 }, (_, i) => i), async teil => {
      gestartet.push(teil);
      await new Promise(fertig => setTimeout(fertig, 5));
      if (teil === 2) throw Error("faelligkeitsabgleich-belegantwort");
      return teil;
    }), /faelligkeitsabgleich-belegantwort/);
    A.ok(gestartet.length <= 12, `nach dem Fehler liefen weitere Stapel an: ${gestartet.length}`);
  });
  console.log(`${n}/${n} Fälligkeitsgruppen bestanden`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
