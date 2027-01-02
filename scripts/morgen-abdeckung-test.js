"use strict";

require("./fixtures/abbau-e-altbestand").landeswegeImKandidatenstand(); // Testdaten: Landeswege, die Schritt E aus dem Katalog nahm.
const A = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const V = require("../lib/helmut/quellen-versorgungsstand");
const Q = require("../lib/helmut/morgen-abdeckung");
const F = require("../lib/helmut/quellen-faelligkeit");
const { hash } = require("../lib/helmut/briefing-speicher");
const BT = require("../lib/helmut/quellen-bundestag-termine");
const { zeiten } = require("../lib/helmut/quellen-tagesbetrieb");
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" };
const now = Date.parse("2026-12-15T06:10:00Z"), schnitt = zeiten(now).redaktionsschluss;
const iso = ms => new Date(ms).toISOString();
const { toCrawlerSource } = require("../lib/helmut/quellenarchitektur/source-mode");
const Rechte = require("../lib/helmut/quellenrechte"), { darfLiefern, nurTitel } = Rechte;
// Für Tests der Zuordnung: Nimmt für einzelne Anbieter eine Erlaubnis an, die es heute nicht gibt. Alles andere entscheidet die echte Liste.
const erlaube = (t, ...hosts) => t.mock.method(Rechte, "darfLiefern", q => darfLiefern(q)
  || [q?.rssUrl, ...(q?.rssUrls || []), q?.url].filter(Boolean).some(u => hosts.includes(new URL(u).hostname.replace(/^www\./, ""))));

// Die zwei Wege, die „Mitteilungen der Bundesregierung“ nur gemeinsam tragen, mit ihren echten Adressen und Rechten.
const BREG = Object.fromEntries(require("../lib/helmut/quellenarchitektur").buildFullModel().retrievalPaths
  .filter(p => /^rp-bundesregierung(-presse-govdata-rss)?$/.test(p.id)).map(p => [p.id === "rp-bundesregierung" ? "rss" : "datei", p]));
const BREG_TEXTE = "Mitteilungen der Bundesregierung (Bund Basis): Texte der Pressemitteilungen";
const BREG_REST = "Mitteilungen der Bundesregierung (Bund Basis): übrige Meldungen, nur Überschriften";

function welt({ land = false, bundFeed = null, bundBeleg = null } = {}) {
  const profil = { id: land ? "land-mandat" : "bund-mandat", parliamentType: land ? "Landtag" : "Bundestag",
    ...(land ? { state: "Berlin", listenmandat: true } : {}) };
  const paket = land ? "berlin-basis" : "bund-basis";
  const pk = { id: `pkg-${paket}`, key: paket, status: "active" };
  const katalog = { packages: [pk], packagePaths: [], retrievalPaths: [], publishers: [] };
  const jobs = [{ jobType: "mandate_projection", idempotencyKey: `projektion|${profil.id}`,
    freshnessWindow: "2026-12-15T00Z", dueAt: iso(schnitt - 30 * 60000), tenantId: profil.id, payload: { mandatsId: profil.id } }], rows = [], belege = [], analysen = [], queries = [];
  const auftragsBeleg = (row, ergebnis, zeit) => {
    const basis = { version: 1, bindung: F.quellbindung({ id: row.id, tenantId: row.tenant_id,
      firstDueAt: row.first_due_at, payload: row.payload }), bestaetigtAm: iso(zeit), ergebnis };
    return { ...basis, belegHash: hash(basis) };
  };
  const pfad = (id, klassen, rolle = "official_primary", opts = {}) => {
    const entry = { id: `rp-${id}`, legacy_source_id: id, url: `https://${id}.example/feed`,
      method: "rss", publisher_id: `pub-${id}`, status: "healthy", activation_mode: "auto", ...opts,
      coverage_classes: klassen };
    katalog.retrievalPaths.push(entry);
    katalog.packagePaths.push({ retrieval_path_id: entry.id, package_id: pk.id });
    katalog.publishers.push({ id: entry.publisher_id, evidence_role: rolle });
    return entry;
  };
  function abruf(entry, { faellig = schnitt - 3600000, gelesen = faellig + 60000, status = "erledigt",
    ergebnis = null, abrufquelle = null } = {}) {
    const quelle = abrufquelle || (entry.id === "rp-dip" ? { id: "dip", retrievalPathId: entry.id, crawlMethod: "dip", url: entry.url }
      : toCrawlerSource(entry));
    const job = { jobType: "source_fetch", idempotencyKey: `${entry.id}|${faellig}`, dueAt: iso(faellig),
      tenantId: null, priority: 40, payload: { quelle } };
    jobs.push(job);
    const row = { id: randomUUID(), idempotency_key: job.idempotencyKey, status, first_due_at: job.dueAt,
      finished_at: status === "erledigt" ? iso(gelesen + 1000) : null, tenant_id: null, payload: job.payload };
    const sha = "e".repeat(64);
    const result = ergebnis || (entry.method === "structured_download" ? { art: "terminstand", standHash: sha, belegHash: sha }
      : { art: "keine-funde", rohIds: [], analyse: [] });
    const beleg = { id: F.speicher({ storeId: "main" }).id(row.id), data: auftragsBeleg(row, result, gelesen) };
    rows.push(row); belege.push(beleg);
    return { job, row, beleg };
  }
  if (land) {
    abruf(pfad("berlin-parlament", ["landesparlament", "plenum", "plenartermine", "ausschuesse", "ausschusstermine",
      "drucksachen", "schriftliche_anfragen", "gesetzgebung"]));
    abruf(pfad("berlin-senat", ["landesregierung", "ministerien"]));
  } else {
    if (!bundFeed) abruf(pfad("bundestag-nachrichten", ["parlament_bund"]));
    else {
      const weg = pfad("bundestag", ["parlament_bund"], "official_primary", {
        url: "https://www.bundestag.de/static/appdata/includes/rss/hib.rss", parser: "rss-regex"
      });
      const legacy = require("../lib/helmut/sources").v1Sources.find(q => q.id === "bundestag");
      abruf(weg, { ergebnis: bundBeleg, abrufquelle: { ...legacy, retrievalPathId: weg.id,
        rssUrls: bundFeed(legacy.rssUrls), rssUrl: null } });
    }
    for (const { legacy_source_id, url, parser } of Object.values(BREG)) abruf(pfad(legacy_source_id, ["regierung_bund"], "official_primary", { url, parser }));
    abruf(pfad("dip", ["parlamentsdokumentation"], "official_primary", { method: "api", url: "https://search.dip.bundestag.de/api/v1" }));
    for (const q of BT.QUELLEN.filter(q => q.art !== "ausschuss")) abruf(pfad(q.id, [], "official_primary",
      { url: q.url, method: q.crawlMethod, publisher_id: "publisher-bundestag.de", status: "needs_review" }));
  }
  const presseklasse = land ? "oer_landesberichterstattung" : "leitmedien_bund";
  const presse = pfad("presse", [presseklasse], "journalistic");
  const ersatz = pfad("ersatz", [presseklasse], "journalistic");
  // Berlin-Listenmandate beziehen den Landesstand aus dem dafür zugeordneten Paket.
  if (land) {
    katalog.packages.push({ id: "pkg-regional-berlin", key: "regional-berlin", status: "active" });
    for (const p of [presse, ersatz]) katalog.packagePaths.push({ retrieval_path_id: p.id, package_id: "pkg-regional-berlin" });
  }
  const sperren = [];
  const planungsrest = { lesen: async tag => ({ zustand: "fertig", auftraege: jobs.filter(j => j.dueAt.startsWith(tag)) }) };
  const projektionsauftrag = jobs[0];
  const projektionszeilen = [{ idempotency_key: projektionsauftrag.idempotencyKey, tenant_id: profil.id,
    first_due_at: projektionsauftrag.dueAt, freshness_window: projektionsauftrag.freshnessWindow,
    status: "erledigt", finished_at: iso(schnitt), payload: projektionsauftrag.payload }];
  const deps = { planungsrest, leseQuellenkatalog: async () => katalog, request: async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      const jobType = url.searchParams.get("job_type");
      const match = k => new Set(JSON.parse("[" + url.searchParams.get(k).slice(4, -1) + "]"));
      queries.push(endpoint);
      if (jobType === "eq.source_fetch") {
        A.equal(url.searchParams.get("tenant_id"), "is.null");
        return rows.filter(r => r.tenant_id === null && match("idempotency_key").has(r.idempotency_key));
      }
      if (jobType === "eq.mandate_projection") {
        A.equal(url.searchParams.get("tenant_id"), `eq.${profil.id}`);
        A.deepEqual([...match("idempotency_key")], [projektionsauftrag.idempotencyKey]);
        return projektionszeilen;
      }
      if (url.pathname === "/rest/v1/ko_document_links") return sperren.filter(s => match("raw_document_id").has(s.rohId))
        .map(s => ({ raw_document_id: s.rohId, knowledge_objects: { vorgang_id: s.vorgang } }));
      if (url.pathname === "/rest/v1/helmut_verstehen_reservierungen") {
        A.equal(url.searchParams.get("zustand"), "eq.unbekannt");
        if (sperren.lesefehler) throw Error("synthetischer Lesefehler");
        return sperren.filter(s => match("vorgang_id").has(s.vorgang) && s.zustand !== "fertig")
          .map(s => ({ vorgang_id: s.vorgang, letzter_grund: s.grund }));
      }
      if (url.pathname === "/rest/v1/helmut_store") return belege.filter(r => match("id").has(r.id));
      if (jobType === "eq.document_understanding") return analysen.filter(r => match("id").has(r.id));
      A.fail("Nur erwartete lokale Lesezugriffe");
    } };
  const lese = (optionen = {}) => V.lese({ profil, mandat: profil.id, jetztMs: now, quellenBis: schnitt, env, deps, ...optionen });
  return { profil, katalog, pfad, abruf, jobs, rows, belege, analysen, lese, deps, queries, presse, ersatz, projektionszeilen, sperren };
}

for (const land of [false, true]) test(`${land ? "Landtag" : "Bundestag"}: bestätigter gleichwertiger Weg trägt bei 503, Timeout oder fehlender Quittung`, async () => {
  for (const status of ["wartend", "laeuft", "fehlgeschlagen", "erledigt"]) {
    const w = welt({ land });
    const { beleg } = w.abruf(w.presse, { status });
    beleg.data.belegHash = "defekt";
    w.abruf(w.ersatz);
    const fremd = w.pfad("nur-anderes-mandat", ["parlamentsdokumentation"]);
    const { job } = w.abruf(fremd, { status: "wartend" });
    job.tenantId = "anderes-mandat";
    A.deepEqual(await w.lese(), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
    A(!w.queries.some(q => q.includes(fremd.id)));
  }
});

test("15. Dezember: bestätigtes Feedbündel deckt Parlamentsmeldungen ab", async t => {
  erlaube(t, "bundestag.de");
  const quittung = { art: "keine-funde", rohIds: [], analyse: [], rssBuendelBestaetigt: true };
  const passend = welt({ bundFeed: wege => wege, bundBeleg: quittung });
  passend.abruf(passend.presse);
  A.deepEqual(await passend.lese(), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
  const fremd = welt({ bundFeed: wege => [wege[0], "https://example.invalid/fremder-feed"], bundBeleg: quittung });
  fremd.abruf(fremd.presse);
  A.deepEqual((await fremd.lese()).informationsluecken, ["Parlamentsmeldungen (Bund Basis)"]);
});

test("Ein nicht bestätigter Teil eines Feedbündels bleibt als Quellenlücke sichtbar", async t => {
  erlaube(t, "bundestag.de");
  const bundestag = require("../lib/helmut/sources").v1Sources.find(q => q.id === "bundestag");
  const hib = bundestag.rssUrls.find(url => url.endsWith("/hib.rss"));
  const presse = bundestag.rssUrls.find(url => url.endsWith("/pressemitteilungen.rss"));
  const plenum = bundestag.rssUrls.find(url => url.endsWith("/aktuellethemen.rss"));
  const rss = '<rss version="2.0"><channel><item><title>Parlament berät einen Entwurf</title>'
    + '<link>https://www.bundestag.de/presse/pressemitteilungen/prueffall-1000100</link>'
    + '<description>Der Bundestag kündigt eine öffentliche Beratung zu einem Gesetzentwurf an.</description>'
    + '<pubDate>Tue, 15 Dec 2026 01:03:00 GMT</pubDate></item></channel></rss>';
  const C = require("../lib/helmut/crawler");
  const abrufe = [];
  const { results: [teil] } = await C.crawlAllSources([{ ...bundestag, active: true }], {
    fetchUrl: async url => {
      abrufe.push(url);
      if (url === hib) throw Error("Synthetischer HIB-Abruf 503");
      A([presse, plenum].includes(url), "Keine ungebundene Webseite abrufen");
      return { status: 200, body: rss };
    }
  });
  A.deepEqual(new Set(abrufe), new Set([hib, presse, plenum]));
  A.equal(teil.ok, true, "Der belegte Inhalt der Pressemitteilungen bleibt erhalten");
  A.equal(teil.items.length, 1);
  A.notEqual(teil.rssBuendelBestaetigt, true);
  const { results: [voll] } = await C.crawlAllSources([{ ...bundestag, active: true }], {
    fetchUrl: async url => {
      A([hib, presse, plenum].includes(url));
      return { status: 200, body: rss };
    }
  });
  A.equal(voll.rssBuendelBestaetigt, true);
  A.equal(voll.items.length, 1, "Derselbe Artikel aus allen Feeds bleibt einmalig");
  const w = welt({ bundFeed: wege => wege, bundBeleg: { art: "rohfassungen",
    rohIds: ["rd-" + "e".repeat(64)], analyse: [] } });
  w.abruf(w.presse);
  A.deepEqual((await w.lese()).informationsluecken, ["Parlamentsmeldungen (Bund Basis)"]);
});

test("Vorabendbeleg ist nur im Morgenfenster und ohne fällige neuere Gegenprobe tragfähig", async () => {
  const w = welt();
  w.abruf(w.presse, { faellig: Date.parse("2026-12-14T20:00:00Z") });
  w.abruf(w.ersatz, { faellig: Date.parse("2026-12-14T05:10:00Z") });
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
  w.abruf(w.presse, { status: "fehlgeschlagen" });
  A.deepEqual((await w.lese()).informationsluecken, ["Bundespolitische Berichterstattung (Bund Basis)"]);
});

test("Ein Ergebnis nach Schnitt wird nur beim regulären Nachzug berücksichtigt", async () => {
  const w = welt();
  w.abruf(w.presse, { gelesen: schnitt + 60_000 });
  A.equal((await w.lese()).zustand, "offen");
  A.equal((await w.lese({ nachlieferungen: true })).zustand, "kein-bekannter-rueckstand");
});

test("Pressetreffer, fremde Landesquellen und unfreigegebene Wege ersetzen keine Plenartagesordnung", async () => {
  const w = welt();
  w.abruf(w.presse);
  w.abruf(w.ersatz);
  w.rows.find(r => r.payload.quelle.id === "bt-termine-plenum").status = "fehlgeschlagen";
  w.abruf(w.pfad("fremdes-plenum", ["plenum"], "journalistic"));
  w.abruf(w.pfad("gesperrt", ["plenum"], "official_primary", { rights_review_required: true }));
  A.deepEqual((await w.lese()).informationsluecken, ["Plenartagesordnungen (Bund Basis)"]);
});

test("Katalog-, Analyse- und Projektionsstörungen ergeben kein falsches Grün", async () => {
  const w = welt({ land: true });
  const rohId = "rd-" + "a".repeat(64);
  w.abruf(w.presse, { ergebnis: { art: "rohfassungen", rohIds: [rohId], analyse: [{ rohId, jobId: randomUUID(), stand: "b".repeat(64) }] } });
  A.equal((await w.lese()).zustand, "unbekannt");
  w.projektionszeilen[0].status = "wartend";
  A((await w.lese()).informationsluecken.includes("Mandatsbezogene Auswertung"));
  w.deps.leseQuellenkatalog = async () => { throw Error("503"); };
  A.deepEqual(await w.lese(), { version: 1, zustand: "unbekannt", informationsluecken: [] });
  A.equal((await w.lese({ mandat: "anderes-mandat" })).zustand, "unbekannt");
});

test("Morgenansicht erhält bestätigte Artikellücken neben einer unabhängigen Quellenlücke", async () => {
  const w = welt();
  const { einzelArtikelAuftrag } = require("../lib/helmut/scalable-pipeline");
  const bindungen = ["artikel-pruefung-fehlgeschlagen: skipped-failed", "titel-only: nur-ueberschrift", null].map((grund, i) => {
    const rohId = "rd-" + String(i).repeat(64), stand = "b".repeat(64), jobId = randomUUID();
    const auftrag = einzelArtikelAuftrag({ id: rohId, stand });
    w.analysen.push({ id: jobId, job_type: "document_understanding", tenant_id: null,
      status: grund ? "fehlgeschlagen" : "erledigt", finished_at: iso(schnitt), last_error: grund,
      idempotency_key: auftrag.idempotencyKey, payload: auftrag.payload });
    return { rohId, stand, jobId };
  });
  w.abruf(w.presse, { ergebnis: { art: "rohfassungen", rohIds: bindungen.map(b => b.rohId), analyse: bindungen } });
  w.rows.find(r => r.payload.quelle.id === "bt-termine-plenum").status = "fehlgeschlagen";
  const stand = await w.lese();
  A.equal(stand.zustand, "offen");
  A.deepEqual(stand.informationsluecken.sort(), ["Plenartagesordnungen (Bund Basis)", "Bundespolitische Berichterstattung (Bund Basis)"].sort());
  A.equal(stand.artikelLuecken, 1);
  const { toBriefingContractV3 } = require("../lib/helmut/briefingContract");
  const paket = toBriefingContractV3({ profile: w.profil, now: new Date(now), versorgung: stand });
  const html = require("./lib/briefing-ansichten")(paket, iso(now), w.profil).html.briefing;
  // Der Kunde sieht nur den Stand (24.12.2026); Anzahl und Namen bleiben im Paket fuer die Verwaltung.
  A.doesNotMatch(html, /Pflichtquellen|ausgewertet werden|Plenartagesordnungen/);
  A.equal(paket.currentHelmutState.versorgung.artikelLuecken, 1);
  A.ok(paket.currentHelmutState.versorgung.informationsluecken.some(n => n.includes("Plenartagesordnungen")));
  for (const ende of [null, "ungültig", iso(now + 1000)]) {
    w.analysen[0].finished_at = ende;
    const offen = await w.lese();
    A.equal(offen.zustand, "unbekannt");
    A.equal(offen.artikelLuecken, undefined);
  }
  w.analysen[0].finished_at = iso(schnitt);
  w.analysen[0].payload = { ...w.analysen[0].payload, quellenstaende: {} };
  const ungebunden = await w.lese();
  A.equal(ungebunden.zustand, "unbekannt");
  A.equal(ungebunden.artikelLuecken, undefined);
});

test("Ein vollständig bestätigter Ersatz deckt die Klasse trotz gescheiterter Parallellektüre", async () => {
  const w = welt();
  const { einzelArtikelAuftrag } = require("../lib/helmut/scalable-pipeline");
  for (const [weg, zeichen, status] of [[w.presse, "a", "fehlgeschlagen"], [w.ersatz, "b", "erledigt"]]) {
    const rohId = "rd-" + zeichen.repeat(64), stand = "c".repeat(64), jobId = randomUUID();
    const auftrag = einzelArtikelAuftrag({ id: rohId, stand });
    w.analysen.push({ id: jobId, job_type: "document_understanding", tenant_id: null, status,
      finished_at: iso(schnitt), last_error: status === "fehlgeschlagen" ? "artikel-pruefung-fehlgeschlagen: skipped-failed" : null,
      idempotency_key: auftrag.idempotencyKey, payload: auftrag.payload });
    w.abruf(weg, { ergebnis: { art: "rohfassungen", rohIds: [rohId], analyse: [{ rohId, jobId, stand }] } });
  }
  const luecke = { version: 1, zustand: "offen", informationsluecken: ["Bundespolitische Berichterstattung (Bund Basis)"], artikelLuecken: 1 };
  A.deepEqual(await w.lese({ nachlieferungen: true }), { ...luecke, verarbeitungBeendet: true });
  w.analysen[1].payload.quellenRestDokumentIds = [];
  A.deepEqual(await w.lese({ nachlieferungen: true }),
    { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
  w.analysen[1].status = "laeuft";
  A.deepEqual(await w.lese({ nachlieferungen: true }), luecke);
});

// 22.12.2026: Ein einzeln gesperrter Artikel macht nicht den ganzen Bereich zur Luecke. Haengt aber
// irgendetwas oder ueberwiegen die Ausfaelle, bleibt der Bereich offen.
function presseMitArtikeln(gruende, w = welt(), weg = w.presse, start = 0) {
  const { einzelArtikelAuftrag } = require("../lib/helmut/scalable-pipeline");
  const bindungen = gruende.map((grund, i) => {
    const rohId = "rd-" + (start + i).toString(16).padStart(64, "0"), stand = "b".repeat(64), jobId = randomUUID();
    const auftrag = einzelArtikelAuftrag({ id: rohId, stand });
    const wartet = /^zurueckgestellt:/.test(grund || "");
    w.analysen.push({ id: jobId, job_type: "document_understanding", tenant_id: null,
      status: !grund ? "erledigt" : wartet ? "wartend" : "fehlgeschlagen", finished_at: wartet ? null : iso(schnitt),
      last_error: grund, idempotency_key: auftrag.idempotencyKey,
      payload: { ...auftrag.payload, ...(grund ? {} : { quellenRestDokumentIds: [] }) } });
    return { rohId, stand, jobId };
  });
  w.abruf(weg, { ergebnis: { art: "rohfassungen", rohIds: bindungen.map(b => b.rohId), analyse: bindungen } });
  return w;
}
const PRESSE = "Bundespolitische Berichterstattung (Bund Basis)";
const fertig = n => Array(n).fill(null);
const VERWORFEN = "artikel-pruefung-fehlgeschlagen: modellantwort-verworfen [quellenbeleg-parteien]";
const HAENGT = "zurueckgestellt: verstehen-uebersprungen: artikel-verarbeitung-offen";

function laufenderVorabendartikel(w) {
  const rohId = "rd-" + "e".repeat(64), stand = "c".repeat(64), jobId = randomUUID();
  const auftrag = require("../lib/helmut/scalable-pipeline").einzelArtikelAuftrag({ id: rohId, stand });
  w.analysen.push({ id: jobId, job_type: "document_understanding", tenant_id: null, status: "laeuft",
    finished_at: null, idempotency_key: auftrag.idempotencyKey, payload: auftrag.payload });
  w.abruf(w.ersatz, { faellig: Date.parse("2026-12-14T20:00:00Z"),
    ergebnis: { art: "rohfassungen", rohIds: [rohId], analyse: [{ rohId, stand, jobId }] } });
}

test("Unlesbarer Vorabendplan bestätigt keine Vollversorgung", async () => {
  const w = welt();
  w.abruf(w.presse);
  laufenderVorabendartikel(w);
  const lesen = w.deps.planungsrest.lesen;
  A.equal((await w.lese()).zustand, "offen", "laufender gebundener Vorabendartikel bleibt offen");
  w.deps.planungsrest.lesen = async tag => { if (tag === "2026-12-14") throw Error("synthetischer Lesefehler"); return lesen(tag); };
  const unklar = await w.lese();
  A.equal(unklar.zustand, "unbekannt");
  A.equal(Q.vollversorgungBestaetigt(unklar), false);
  w.deps.planungsrest.lesen = async tag => tag === "2026-12-14" ? null : lesen(tag);
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
});

test("Vorabend-Lesefehler sperrt im Morgenhandler die Pushfreigabe und erhält das Teilpaket", async () => {
  const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
  const datei = path.join(__dirname, "morgen-paketnachweis-test.js");
  const quelltext = fs.readFileSync(datei, "utf8"), ende = quelltext.indexOf("\nlet passed = 0;");
  A(ende > 0);
  const hilfe = new Module(datei, module); hilfe.filename = datei; hilfe.paths = module.paths;
  hilfe._compile(quelltext.slice(0, ende) + "\nmodule.exports = { run, state, lage, profile, briefing };", datei);
  const { run, state, lage, profile, briefing } = hilfe.exports;
  const w = welt();
  laufenderVorabendartikel(w);
  const lesen = w.deps.planungsrest.lesen;
  const offen = await w.lese();
  A.equal(offen.zustand, "offen");
  w.abruf(w.presse);
  w.deps.planungsrest.lesen = async tag => { if (tag === "2026-12-14") throw Error("synthetischer Lesefehler"); return lesen(tag); };
  const unbekannt = await w.lese();
  w.deps.planungsrest.lesen = async tag => tag === "2026-12-14" ? null : lesen(tag);
  const fehlend = await w.lese();
  const gesundWelt = welt(); gesundWelt.abruf(gesundWelt.presse);
  const gesund = await gesundWelt.lese();
  for (const [signal, sollPush] of [[offen, 0], [unbekannt, 0], [fehlend, 1], [gesund, 1]]) {
    const saved = state(), l = lage(profile.id); saved.rows.set(l.id, l);
    const ausgabe = structuredClone(briefing); ausgabe.currentHelmutState.versorgung = signal;
    const ergebnis = await run([profile], { saved, briefing: ausgabe });
    A.equal(saved.pushes.length, sollPush);
    A.equal(ergebnis.response.vollstaendig, sollPush === 1);
    A([...saved.rows.values()].some(row => row.slot === "mandatsbriefing" && row.payload?.briefing?.available), "belegtes Paket bleibt lesbar");
  }
});

test("Vorabend-Lesefehler bestätigt keinen technischen Abschluss", async () => {
  const w = presseMitArtikeln([...fertig(2), VERWORFEN]);
  const vorabend = w.abruf(w.ersatz, { faellig: Date.parse("2026-12-14T20:00:00Z"), status: "wartend" });
  const lesen = w.deps.planungsrest.lesen;
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "lesbarer wartender Vorabendweg");
  w.deps.planungsrest.lesen = async tag => {
    if (tag === "2026-12-14") throw Error("synthetischer Lesefehler");
    return lesen(tag);
  };
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "unbekannter Vorabendplan");
  w.deps.planungsrest.lesen = async tag => tag === "2026-12-14" ? null : lesen(tag);
  A.equal((await w.lese()).verarbeitungBeendet, true, "bestätigt fehlender Vorabendplan");
  A.equal(vorabend.row.status, "wartend");
});

test("Technischer Abschluss bei Artikellücke verlangt quittierte Wege und beendete Arbeit", async () => {
  const w = presseMitArtikeln([...fertig(2), VERWORFEN]);
  A.equal((await w.lese()).verarbeitungBeendet, true, "terminaler Analysefehler nach bestätigtem Abruf");
  const quelle = w.rows.find(row => row.payload.quelle.id === "bt-termine-plenum");
  quelle.status = "wartend";
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "unbestätigter Abruf");
  quelle.status = "erledigt";
  const ende = quelle.finished_at;
  quelle.finished_at = iso(now + 1000);
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "Abschlusszeit in der Zukunft");
  quelle.finished_at = ende;
  const quittung = w.belege.find(b => b.id.endsWith(quelle.id));
  const hashVorher = quittung.data.belegHash;
  quittung.data.belegHash = "defekt";
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "ungültige Quellenquittung");
  quittung.data.belegHash = hashVorher;
  w.analysen[0].status = "laeuft";
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "laufende Analyse");
  w.analysen[0].status = "wartend";
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "wartende Analyse");
  w.analysen[0].status = "erledigt";
  w.projektionszeilen[0].status = "wartend";
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "ausstehende Mandatsprojektion");
  w.projektionszeilen[0].status = "erledigt";
  w.deps.planungsrest.lesen = async tag => ({ zustand: "laufend", cursor: w.jobs.length,
    auftraege: w.jobs.filter(j => j.dueAt.startsWith(tag)) });
  A.notEqual((await w.lese()).verarbeitungBeendet, true, "nicht abgeschlossener Plan");
});

test("Eine noch wartende Plenarrede ist keine Lücke der Morgenabdeckung, andere wartende Arbeit schon", async () => {
  const grund = "analyse-wartet-auf-tagesbetrieb";
  for (const [aenderung, offen] of [[{ status: "wartend", priority: 70, last_error: grund }, false], [{ status: "wartend", priority: 70, last_error: null }, false],
    [{ status: "wartend", priority: 60, last_error: grund }, true], [{ status: "fehlgeschlagen", priority: 70, last_error: VERWORFEN }, true]]) {
    const w = presseMitArtikeln(fertig(2));
    Object.assign(w.analysen[0], aenderung);
    const stand = await w.lese();
    A.equal(stand.zustand, offen ? "offen" : "kein-bekannter-rueckstand", JSON.stringify(aenderung));
  }
});

test("Einzeln gesperrte Artikel bleiben Artikellücken, der ausgewertete Bereich gilt als versorgt", async () => {
  for (const grund of [VERWORFEN, "artikel-pruefung-fehlgeschlagen: skipped-failed | zuvor: analyse-wartet-auf-tagesbetrieb",
    "artikel-pruefung-fehlgeschlagen: vorgang-gesperrt [validierung-fehlgeschlagen]"]) {
    const w = presseMitArtikeln([...fertig(18), grund]);
    const stand = await w.lese();
    A.deepEqual(stand, { version: 1, zustand: "offen", informationsluecken: [], artikelLuecken: 1, verarbeitungBeendet: true }, grund);
    A.equal(Q.hatRueckstand(stand), true);
    A.equal(Q.vollversorgungBestaetigt(stand), false);
  }
  const w = presseMitArtikeln([...fertig(4), VERWORFEN, VERWORFEN]);
  const stand = await w.lese();
  A.deepEqual([stand.informationsluecken, stand.artikelLuecken], [[], 2]);
  const { toBriefingContractV3 } = require("../lib/helmut/briefingContract");
  const paket = toBriefingContractV3({ profile: w.profil, now: new Date(now), versorgung: stand });
  const html = require("./lib/briefing-ansichten")(paket, iso(now), w.profil).html.briefing;
  A.equal(paket.currentHelmutState.versorgung.artikelLuecken, 2);
  A.doesNotMatch(html, /Pflichtquellen|ausgewertet werden|nicht bestätigt|Geprüfter Stand fehlt/);
});

test("Nennt der Auftrag nur einen unklaren Ausgang, entscheidet der Sperreintrag des Vorgangs", async () => {
  const UNKLAR = "modellausgang-unbekannt: artikel bleibt durch CAS gesperrt";
  const rohId = n => "rd-" + n.toString(16).padStart(64, "0");
  const verworfen = { vorgang: "vg-a", grund: "validierung-fehlgeschlagen" };
  for (const [name, sperren, bereiche] of [
    ["verworfene Antwort belegt", [verworfen], []],
    ["frühere Fassung fertig, aktuelle verworfen", [{ vorgang: "vg-alt", zustand: "fertig" }, verworfen], []],
    ["Speicherfehler", [{ vorgang: "vg-a", grund: "speichern-abgewehrt:ko-quellenfassung-standhash-abweichend" }], [PRESSE]],
    ["verworfen und Zeitüberschreitung", [verworfen, { vorgang: "vg-b", grund: "modellfehler:timeout" }], [PRESSE]],
    ["Sperreintrag fertig", [{ vorgang: "vg-a", zustand: "fertig" }], [PRESSE]],
    ["kein Beleg", [], [PRESSE]]
  ]) {
    const w = presseMitArtikeln([...fertig(18), UNKLAR]);
    w.sperren.push(...sperren.map(s => ({ ...s, rohId: rohId(18) })));
    A.deepEqual(await w.lese(), { version: 1, zustand: "offen", informationsluecken: bereiche, artikelLuecken: 1, verarbeitungBeendet: true }, name);
  }
  const gestoert = presseMitArtikeln([...fertig(18), UNKLAR]);
  gestoert.sperren.push({ ...verworfen, rohId: rohId(18) });
  gestoert.sperren.lesefehler = true;
  A.deepEqual((await gestoert.lese()).informationsluecken, [PRESSE], "Lesefehler");
  // Zwoelf alte Artikel fertig, alle neuen am Speichern gescheitert: Stoerung, kein Einzelfall.
  const stoerung = presseMitArtikeln([...fertig(12), ...Array(6).fill(UNKLAR)]);
  for (let i = 12; i < 18; i++) stoerung.sperren.push({ rohId: rohId(i), vorgang: "vg-" + i, grund: "speicherfehler:unbekannt" });
  A.deepEqual((await stoerung.lese()).informationsluecken, [PRESSE], "Störung");
});

test("Gescheiterte Artikel aller Wege eines versorgten Bereichs werden gezählt", async () => {
  const w = presseMitArtikeln([...fertig(18), VERWORFEN]);
  presseMitArtikeln(Array(5).fill(VERWORFEN), w, w.ersatz, 100);
  A.deepEqual(await w.lese(), { version: 1, zustand: "offen", informationsluecken: [], artikelLuecken: 6, verarbeitungBeendet: true });
});

test("Hängende neue Artikel, überwiegende Ausfälle und andere Fehler halten den Bereich offen", async () => {
  for (const [name, gruende] of Object.entries({
    "DIP 21.12.2026: 11 von 18 fertig, 7 hängen": [...fertig(11), ...Array(7).fill(HAENGT)],
    "ein hängender Artikel neben einem gesperrten": [...fertig(18), VERWORFEN, HAENGT],
    "zu wenige fertige Artikel": [...fertig(3), VERWORFEN, VERWORFEN],
    "nur gesperrte Artikel": [VERWORFEN],
    "endgültig übersprungen": [...fertig(18), "verstehen-uebersprungen-dauerhaft: artikel-verarbeitung-offen seit 30 h"],
    "unklarer Ausgang, auch nach Speicher- oder Fassungsfehler": [...fertig(18), "modellausgang-unbekannt: artikel bleibt durch CAS gesperrt"],
    "unklarer Ausgang als frühere Ursache": [...fertig(18), "artikel-pruefung-fehlgeschlagen: skipped-failed | zuvor: modellausgang-unbekannt: artikel bleibt durch CAS gesperrt"],
    "Speicherfehler": [...fertig(18), "artikel-pruefung-fehlgeschlagen: skipped-store"],
    "Rechtebefund": [...fertig(18), "artikelkontext-offen: rechte-ungeklaert"]
  })) {
    const stand = await presseMitArtikeln(gruende).lese();
    A.deepEqual([stand.zustand, stand.informationsluecken], ["offen", [PRESSE]], name);
  }
});

test("Ein Leerabruf ersetzt einen gebundenen Artikelfehler nicht", async () => {
  const w = welt();
  const { einzelArtikelAuftrag } = require("../lib/helmut/scalable-pipeline");
  const rohId = "rd-" + "a".repeat(64), stand = "b".repeat(64), jobId = randomUUID();
  const grund = "quellenstand-nicht-bestaetigt";
  const auftrag = einzelArtikelAuftrag({ id: rohId, stand, payload: { artikelFehler: grund } });
  const diagnose = { id: jobId, job_type: "document_understanding", tenant_id: null,
    status: "fehlgeschlagen", finished_at: iso(schnitt), last_error: "artikel-eingangsfehler: " + grund,
    idempotency_key: auftrag.idempotencyKey + "|eingangsfehler", payload: auftrag.payload };
  w.analysen.push(diagnose);
  w.abruf(w.presse, { ergebnis: { art: "teilweise", rohIds: [], analyse: [],
    eingangsfehler: [{ rohId, jobId, stand, grund }] } });
  w.abruf(w.ersatz);
  A.deepEqual(await w.lese({ nachlieferungen: true }),
    { version: 1, zustand: "offen", informationsluecken: ["Bundespolitische Berichterstattung (Bund Basis)"], artikelLuecken: 1 });
  diagnose.status = "erledigt";
  A.deepEqual(await w.lese({ nachlieferungen: true }), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
  diagnose.idempotency_key = auftrag.idempotencyKey;
  A.equal((await w.lese({ nachlieferungen: true })).zustand, "unbekannt");
  diagnose.idempotency_key += "|eingangsfehler";
  diagnose.payload = { ...auftrag.payload, artikelFehler: "dip-quellfelder-nicht-bestaetigt" };
  A.equal((await w.lese({ nachlieferungen: true })).zustand, "unbekannt");
});

test("Überschriften ersetzen keinen Text und halten einen Textbereich nicht offen", async t => {
  const recht = t.mock.method(Rechte, "nurTitel", q => /presse\.example/.test(q.url) || nurTitel(q));
  const mitText = (...args) => { const w = presseMitArtikeln([HAENGT, HAENGT]); w.abruf(w.ersatz, ...args); return w; };
  A.deepEqual(await mitText().lese(), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
  // Gegenproben: Die Textquelle fällt aus, fehlt im Plan, ist pausiert oder hat selbst offene Artikel. Überschriften helfen dann nie.
  for (const status of ["wartend", "laeuft", "fehlgeschlagen"])
    A.deepEqual((await mitText({ status }).lese()).informationsluecken, [PRESSE], status);
  for (const titel of [[HAENGT], [null], []]) {
    A.deepEqual((await presseMitArtikeln(titel).lese()).informationsluecken, [PRESSE], "Textquelle fehlt im Plan");
    const pausiert = presseMitArtikeln(titel);
    pausiert.ersatz.status = "paused";
    A.deepEqual((await pausiert.lese()).informationsluecken, [PRESSE], "Textquelle pausiert");
  }
  const offen = presseMitArtikeln([HAENGT]);
  presseMitArtikeln([HAENGT], offen, offen.ersatz, 100);
  A.deepEqual((await offen.lese()).informationsluecken, [PRESSE], "Textquelle mit offenem Artikel");
  recht.mock.mockImplementation(nurTitel);
  A.deepEqual((await mitText().lese()).informationsluecken, [PRESSE], "Ein Leerabruf ersetzt keinen lesbaren Artikel");
  // Darf der ganze Bereich nur Überschriften liefern, belegt ihn der Abruf. Der Name sagt es, ein Ausfall bleibt eine Lücke.
  recht.mock.mockImplementation(q => /(presse|ersatz)\.example/.test(q.url) || nurTitel(q));
  A.deepEqual((await presseMitArtikeln([HAENGT]).lese()).informationsluecken, []);
  const aus = welt();
  aus.abruf(aus.presse, { status: "fehlgeschlagen" });
  A.deepEqual((await aus.lese()).informationsluecken, [PRESSE + ", nur Überschriften"]);
});

// Welt ohne Abrufe der Bundesregierung; jeder Fall setzt beide Wege selbst.
function bregWelt({ rss, datei }) {
  const w = welt(), ids = Object.values(BREG).map(p => p.id);
  w.abruf(w.presse);
  for (const liste of [w.jobs, w.rows, w.belege]) {
    const weg = liste === w.belege ? null : x => x.payload?.quelle && ids.includes(x.payload.quelle.retrievalPathId);
    if (weg) for (let i = liste.length; i--;) if (weg(liste[i])) liste.splice(i, 1);
  }
  for (const [art, fall] of Object.entries({ rss, datei })) {
    const pfad = w.katalog.retrievalPaths.find(p => p.id === BREG[art].id);
    if (fall === "fehlt im Plan") continue;
    if (fall === "aus dem Katalog") w.katalog.retrievalPaths.splice(w.katalog.retrievalPaths.indexOf(pfad), 1);
    else if (fall === "pausiert") { w.abruf(pfad); pfad.status = "paused"; }
    else if (Array.isArray(fall)) presseMitArtikeln(fall, w, pfad, art === "rss" ? 0 : 500);
    else w.abruf(pfad, fall);
  }
  return w;
}
const AUSFAELLE = { "503": { status: "fehlgeschlagen" }, wartet: { status: "wartend" }, "unbestätigt": { ergebnis: { art: "abruf-unbestaetigt", rohIds: [], analyse: [] } },
  "fehlt im Plan": "fehlt im Plan", pausiert: "pausiert", "aus dem Katalog": "aus dem Katalog" };

test("Ein Bereich mit zwei nötigen Wegen ist nur mit beiden gedeckt und nennt den fehlenden Teil", async () => {
  for (const [name, fall] of Object.entries({ "beide ohne neue Meldung": { rss: {}, datei: {} }, "ungelesene Überschriften": { rss: [HAENGT, HAENGT], datei: {} },
    "Überschriften und gelesener Text": { rss: [HAENGT], datei: [null] } }))
    A.deepEqual(await bregWelt(fall).lese(), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] }, name);
  for (const [name, aus] of Object.entries(AUSFAELLE)) {
    for (const rss of [{}, [HAENGT, HAENGT], [null]]) {
      const stand = await bregWelt({ rss, datei: aus }).lese();
      A.deepEqual([stand.zustand, stand.informationsluecken], ["offen", [BREG_TEXTE]], `Datei ${name}`);
    }
    for (const datei of [{}, [null]]) {
      const stand = await bregWelt({ rss: aus, datei }).lese();
      A.deepEqual([stand.zustand, stand.informationsluecken], ["offen", [BREG_REST]], `RSS ${name}`);
    }
    A.deepEqual((await bregWelt({ rss: aus, datei: aus }).lese()).informationsluecken, [BREG_TEXTE, BREG_REST], `beide ${name}`);
  }
  // Ein hängender Artikel der Textdatei ist lesbar und bleibt deshalb eine Lücke.
  A.deepEqual((await bregWelt({ rss: [HAENGT], datei: [HAENGT] }).lese()).informationsluecken, [BREG_TEXTE]);
});

test("Werden Rechte bei laufendem Bestand verschärft, folgt die Pflicht ohne falsches Grün", async t => {
  const titel = t.mock.method(Rechte, "nurTitel", () => false), liefern = t.mock.method(Rechte, "darfLiefern", darfLiefern);
  const bedarf = w => Q.bedarfFuerMandat(w.profil, w.katalog), host = (q, art) => (q?.rssUrl || q?.url) === BREG[art].url;
  // Vorher frei: Der hängende Artikel des Feeds ist lesbar und hält den Teil offen. Derselbe Bestand nach der Verschärfung auf „titel“:
  const w = bregWelt({ rss: [HAENGT], datei: [null] });
  A.deepEqual((await w.lese()).informationsluecken, [BREG_REST.replace(", nur Überschriften", "")]);
  titel.mock.mockImplementation(nurTitel);
  A.deepEqual((await w.lese()).informationsluecken, []);
  A.deepEqual(bedarf(w).pflicht.filter(b => b.nurUeberschriften).map(b => b.name), [BREG_REST]);
  // Verliert auch die Datei ihr Textrecht, heißt ihr Teil ebenfalls „nur Überschriften“.
  titel.mock.mockImplementation(q => host(q, "datei") || nurTitel(q));
  A.deepEqual(bedarf(w).pflicht.filter(b => b.nurUeberschriften).map(b => b.name), [BREG_TEXTE + ", nur Überschriften", BREG_REST]);
  titel.mock.mockImplementation(nurTitel);
  // Ganz gesperrt: Der Teil wechselt in die Liste ohne Erlaubnis. Alte Aufträge zählen nicht mehr, der andere Teil bleibt Pflicht.
  liefern.mock.mockImplementation(q => !host(q, "datei") && darfLiefern(q));
  const gesperrt = bregWelt({ rss: {}, datei: { status: "wartend" } });
  A.deepEqual((await gesperrt.lese()).informationsluecken, []);
  A(bedarf(gesperrt).nichtAbgedeckt.includes(BREG_TEXTE));
  A.deepEqual((await bregWelt({ rss: { status: "fehlgeschlagen" }, datei: [null] }).lese()).informationsluecken, [BREG_REST]);
  // Verliert ein bereits gelesener Weg sein Textrecht und fällt die übrige Textquelle aus, tragen die alten Erfolge nicht.
  liefern.mock.mockImplementation(darfLiefern);
  const presse = presseMitArtikeln([null, null]);
  A.deepEqual((await presse.lese()).informationsluecken, []);
  titel.mock.mockImplementation(q => /presse\.example/.test(q.url) || nurTitel(q));
  A.deepEqual((await presse.lese()).informationsluecken, [PRESSE]);
});

test("Ein eingereihter Projektionsauftrag ohne persistierten Abschluss bleibt offen", async () => {
  const w = welt();
  w.abruf(w.presse);
  const [zeile] = w.projektionszeilen.splice(0);
  A.deepEqual(await w.lese(), { version: 1, zustand: "offen", informationsluecken: ["Mandatsbezogene Auswertung"] });
  w.projektionszeilen.push({ ...zeile, tenant_id: "fremdes-mandat" });
  A.equal((await w.lese()).zustand, "unbekannt");
  w.projektionszeilen[0] = { ...zeile, finished_at: iso(now + 1000) };
  A.equal((await w.lese()).zustand, "unbekannt");
  w.projektionszeilen[0] = zeile;
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
});

test("Vorbereitete Landesmodule melden konkrete Lücken für jedes Land", () => {
  const w = welt();
  for (const land of require("../lib/helmut/quellenarchitektur/seeds/landesmodule-deutschland").LANDESMODULE) {
    const profil = { parliamentType: "Landtag", state: land.bundesland, listenmandat: true };
    const { pflicht, nichtAbgedeckt } = Q.bedarfFuerMandat(profil, w.katalog);
    const alle = [...pflicht.map(b => b.name), ...nichtAbgedeckt];
    A(alle.some(name => name.startsWith("Landtagsdrucksachen")), land.bundesland);
    A(pflicht.every(b => b.pfade.length === 0));
    A(!alle.some(name => /Bund Basis/.test(name)));
    A.equal(new Set(alle).size, alle.length, "Kein Bereich steht in beiden Listen");
    // Ohne einen einzigen erlaubten Bereich gibt es keinen Plan, also nie einen vollständigen Stand.
    A.equal(Q.planFuerMandat(profil, w.katalog) === null, pflicht.length === 0, land.bundesland);
  }
});

test("Ein global quittierter Hauptausschussabruf zählt nur für berechtigte Mandate", async t => {
  erlaube(t, "parlament-berlin.de");
  const w = welt({ land: true });
  const hauptausschuss = require("../lib/helmut/berlin-hauptausschuss-verlauf");
  const { serienWeg } = require("../lib/helmut/landesfakten-abruf");
  const parlament = w.katalog.retrievalPaths.find(p => p.id === "rp-berlin-parlament");
  parlament.coverage_classes = parlament.coverage_classes.filter(klasse => klasse !== "ausschuesse");
  const pfad = w.pfad(hauptausschuss.SOURCE_ID, ["ausschuesse"], "official_primary", {
    url: hauptausschuss.URL, publisher_id: "publisher-" + new URL(hauptausschuss.URL).hostname.replace(/^www\./, ""),
    method: "html", parser: "landesfakten"
  });
  const belegHash = "a".repeat(64);
  const { job } = w.abruf(pfad, { ergebnis: { art: "faktenstand", belegHash, rohId: `rd-${belegHash}` } });
  A(serienWeg(job.payload.quelle));
  w.abruf(w.presse);
  w.profil.wahlperiode = 20;
  w.profil.committees = ["Ausschuss für Gesundheit"];
  A.deepEqual((await w.lese()).informationsluecken, ["Ausschussunterlagen (Berlin Basis)"]);
  A(!w.queries.some(q => q.includes(pfad.id)));
  w.profil.committees = ["Hauptausschuss"];
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
  pfad.parser = "unbestaetigt";
  A.deepEqual((await w.lese()).informationsluecken, ["Ausschussunterlagen (Berlin Basis)"]);
  parlament.coverage_classes.push("ausschuesse");
  A.deepEqual(await w.lese(), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
});

test("Ein Berliner Plenarprotokoll ersetzt keinen amtlichen Plenartermin", async t => {
  erlaube(t, "parlament-berlin.de");
  const w = welt({ land: true });
  const parlament = w.katalog.retrievalPaths.find(p => p.id === "rp-berlin-parlament");
  parlament.coverage_classes = parlament.coverage_classes.filter(klasse => !["plenum", "plenartermine"].includes(klasse));
  const protokoll = require("../lib/helmut/berlin-pardok-serienstand").QUELLEN.find(q => q.endpunkt === "plenarprotokoll");
  const kalender = require("../lib/helmut/berlin-sitzungskalender").QUELLEN.find(q => q.art === "plenum");
  const pfad = w.pfad(protokoll.id, ["plenum"], "official_primary", { id: protokoll.pathId, url: protokoll.url,
    publisher_id: "publisher-parlament-berlin.de", method: "api", parser: "pardok-api" });
  const belegHash = "a".repeat(64);
  const ergebnis = { art: "faktenstand", belegHash, rohId: `rd-${belegHash}` };
  w.abruf(pfad, { ergebnis });
  w.abruf(w.presse);
  const terminpfad = w.pfad(kalender.sourceId, ["plenum"], "official_primary", { url: kalender.url,
    publisher_id: "publisher-parlament-berlin.de", method: "structured_download", parser: "landesfakten" });
  A.deepEqual((await w.lese()).informationsluecken, ["Amtliche Plenartermine (Berlin Basis)"]);
  w.abruf(terminpfad, { ergebnis });
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
});

test("Der amtliche HIB-Fachfeed belegt Ausschussarbeit und Parlamentsvorgänge für Arbeit und Soziales", t => {
  erlaube(t, "bundestag.de");
  const w = welt();
  const key = "arbeit-und-soziales";
  const arbeit = { id: `pkg-${key}`, key, status: "active" };
  w.katalog.packages.push(arbeit);
  const fach = "Arbeit und Soziales";
  const pfad = w.pfad("bt-fach-arbeit-soziales-rss", [], "official_primary", {
    url: "https://www.bundestag.de/static/appdata/includes/rss/arbeitsoziales.rss",
    parser: "rss-regex", publisher_id: "publisher-bundestag.de"
  });
  w.katalog.packagePaths.push({ package_id: arbeit.id, retrieval_path_id: pfad.id });
  const { job } = w.abruf(pfad);
  const belegteBereiche = ["Fachbezogene Parlamentsvorgänge", "Zuständige Ausschüsse"];
  for (const bindung of [{ committee: fach }, { deputyCommittees: [fach] }, { focusTopics: ["Arbeitsförderung", "Arbeitsmarkt"] }]) {
    const plan = Q.planFuerMandat({ ...w.profil, ...bindung }, w.katalog);
    const wege = Q.faelligeWege(plan, w.jobs, schnitt, schnitt - 7200000);
    for (const bereich of belegteBereiche)
      A.deepEqual(wege.find(b => b.name === `${bereich} (${fach})`).wege, [job.idempotencyKey]);
    A.deepEqual(wege.find(b => b.name === `Fachberichterstattung (${fach})`).wege, []);
    A(!wege.find(b => b.name.startsWith("Parlamentarische Vorgänge und Drucksachen")).wege.includes(job.idempotencyKey));
  }
  pfad.url = "https://news.google.com/rss/search?q=Arbeitsförderung";
  const fremd = Q.planFuerMandat({ ...w.profil, committee: fach }, w.katalog);
  A.deepEqual(fremd.find(b => b.name.startsWith("Fachbezogene Parlamentsvorgänge")).pfade, []);
});

function wirtschaftsdienstOriginal(nummer, title, abstract, autor = "Mara Beispiel") {
  const doi = `10.2478/wd-2026-${nummer}`, url = `https://reference-global.com/article/${doi}`;
  const rechte = `<div class="text-neutral-20 leading-relaxed"><p>© 2026 ${autor}, published by ZBW – Leibniz-Informationszentrum Wirtschaft<br/>This work is licensed under the <a href="https://creativecommons.org/licenses/by/4.0">Creative Commons Attribution 4.0 License</a>.</p></div>`;
  const daten = { "@type": "ScholarlyArticle", url, identifier: { propertyID: "doi", value: doi },
    headline: title, isPartOf: { issn: "1613-978X" }, isAccessibleForFree: true, author: [{ name: autor }] };
  const html = `<head><link rel="canonical" href="${url}"><meta property="og:url" content="${url}">
    <meta name="citation_doi" content="${doi}"><meta name="citation_title" content="${title}">
    <meta name="dc.title" content="${title}"><meta name="citation_publication_date" content="2026/12/14">
    <meta name="dc.description" content="${abstract}"><meta name="citation_abstract" content="${abstract}">
    <script type="application/ld+json">${JSON.stringify(daten)}</script></head>
    <div id="main-content"><h1>${title}</h1>${rechte}</div>`;
  return { url, html, rechte };
}

function wirtschaftsdienstRSS(urls) {
  return `<rss version="2.0"><channel><copyright>All rights reserved</copyright>${urls.map(url =>
    `<item><title>Fremder Feedtext</title><link>${url}</link><description>Gesperrter Text.</description>
      <pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate></item>`).join("")}</channel></rss>`;
}

test("Wirtschaftsdienst deckt Wirtschafts- und Sozialpolitik aus einmal beschafften Originalmetadaten ab", async () => {
  const W = require("../lib/helmut/quellen-wirtschaftsdienst");
  const C = require("../lib/helmut/crawler"), D = require("../lib/helmut/dedup");
  const w = welt();
  const model = require("../lib/helmut/quellenarchitektur").buildFullModel();
  const weg = model.retrievalPaths.find(p => p.id === W.PATH_ID);
  A.equal(weg.activation_mode, "manual");
  const pfad = { ...weg, status: "needs_review", activation_mode: "auto" };
  w.katalog.retrievalPaths.push(pfad);
  for (const key of ["fach-wirtschaft-energie", "arbeit-und-soziales", "fach-digitales-staatsmodernisierung"])
    w.katalog.packages.push({ id: `pkg-${key}`, key, status: "active" });
  w.katalog.packagePaths.push(...model.packagePaths.filter(p => p.retrieval_path_id === W.PATH_ID));
  const quelle = toCrawlerSource(pfad);
  const { job } = w.abruf(pfad);
  const fachbereich = plan => plan.find(b => b.name.startsWith("Fachberichterstattung"));
  for (const fach of ["Wirtschaft und Energie", "Arbeit und Soziales"]) {
    const plan = Q.planFuerMandat({ ...w.profil, deputyCommittees: [fach] }, w.katalog);
    A.deepEqual(fachbereich(Q.faelligeWege(plan, w.jobs, schnitt, schnitt - 7200000)).wege, [job.idempotencyKey]);
  }
  const digital = Q.planFuerMandat({ ...w.profil, committees: ["Digitales und Staatsmodernisierung"] }, w.katalog);
  A.deepEqual(fachbereich(digital).pfade, []);

  const abstract = "Der Prüfartikel erläutert die Folgen neuer Investitionen für die Energieversorgung und die Beschäftigung.";
  const title = "Synthetische Analyse zur Investitionspolitik";
  const { url, html, rechte } = wirtschaftsdienstOriginal("0999", title, abstract);
  const xml = wirtschaftsdienstRSS([url]);
  const pruefe = (antwort, aberQuelle = quelle) => C.crawlAllSources([aberQuelle], {
    fetchUrl: async (ziel, _, opts) => {
      A.equal(opts.allowedHost, "reference-global.com");
      A([W.QUELLE.url, url].includes(ziel));
      return { status: 200, finalUrl: ziel, body: ziel === url ? antwort : xml };
    }
  });
  const result = await pruefe(html);
  A.equal(result.successfulSources, 1);
  A.equal(result.rawItems.length, 1);
  const row = D.toRawDocumentRow(result.rawItems[0]);
  A.equal(row.title, title);
  A.equal(row.published_at, "2026-12-14T00:00:00.000Z");
  A.equal(row.summary, abstract);
  A(W.lese(row));
  A.equal(W.lese({ ...row, summary: "Fremder Text" }), null);
  A.equal((await pruefe(html.replace("/licenses/by/", "/licenses/by-nc/"))).successfulSources, 0);
  A.equal((await pruefe(html.replace("citation_doi", "ungebundene_doi"))).successfulSources, 0);
  for (const fremd of [
    html.replace(rechte, "") + `<footer>${rechte}</footer>`,
    html.replace(rechte, `<script>${JSON.stringify(rechte)}</script>`),
    html.replace(rechte, rechte.replace("Mara Beispiel", "Fremder Urheber")),
    html.replace(rechte, rechte + rechte),
    html.replace(rechte, rechte.replace("<div ", "<div hidden ")),
    html.replace(rechte, `<section hidden>${rechte}</section>`),
    html.replace('rel="canonical"', 'rel="anderer-Artikel"'),
    html.replace(`<meta name="dc.description" content="${abstract}">`, ""),
    html.replace(`<meta name="dc.description" content="${abstract}">`,
      `<!-- <meta name="dc.description" content="${abstract}"> -->`),
    html.replace(`<meta name="dc.description" content="${abstract}">`,
      `<template><meta name="dc.description" content="${abstract}"></template>`),
    html.replace(`<meta name="dc.description" content="${abstract}">`, "")
      + `<meta name="dc.description" content="${abstract}">`
  ]) A.equal((await pruefe(fremd)).successfulSources, 0);
  const kopie = structuredClone(row);
  kopie.raw.parlamentsdatenHerkunft.lizenz.autoren = ["Fremder Urheber"];
  A.equal(W.lese(kopie), null);
  A.equal((await pruefe(html, { ...quelle, rssUrl: "https://example.invalid/rss" })).successfulSources, 0);
});

test("Wirtschaftsdienst speichert erfolgreiche Artikel und holt nur offene Originale im selben Queue-Auftrag nach", async () => {
  const W = require("../lib/helmut/quellen-wirtschaftsdienst");
  const C = require("../lib/helmut/crawler"), D = require("../lib/helmut/dedup");
  const P = require("../lib/helmut/scalable-pipeline"), R = require("../lib/helmut/roh-quellenstaende");
  const S = require("../lib/helmut/storage");
  const erfolgreich = wirtschaftsdienstOriginal("0901", "Kommunen investieren in neue Energienetze",
    "Der erste Artikel untersucht die Finanzierung von Netzanschlüssen in den beteiligten Kommunen.");
  const offen = wirtschaftsdienstOriginal("0902", "Berufliche Weiterbildung nach langer Arbeitslosigkeit",
    "Eine Studie untersucht die Teilnahme nach längerer Arbeitslosigkeit und den Zugang zu beruflicher Qualifizierung.");
  const dritter = wirtschaftsdienstOriginal("0903", "Altersvorsorge für Beschäftigte in kleinen Unternehmen",
    "Der dritte Artikel vergleicht die Entwicklung der Altersvorsorge in kleinen und großen Unternehmen.");
  const originale = [erfolgreich, offen, dritter];
  const quelle = { ...W.QUELLE, retrievalPathId: W.PATH_ID, active: true };
  const id = randomUUID(), owner = "fixture-worker";
  const auftrag = { id, job_type: "source_fetch", tenant_id: null, attempts: 1, max_attempts: 5,
    first_due_at: iso(now), freshness_window: "2026-12-15T00Z", payload: { art: "geteilt", quelle } };
  const gelesen = [], rohdokumente = new Map(), jobs = new Map(), abschluss = [];
  const fehler = { id: "rd-" + "b".repeat(64), stand: "c".repeat(64), grund: "quellenstand-nicht-bestaetigt" };
  let momentan = now, quittung = null, abrufzustand = "http-503", schreibfehler = false, quittungsausfall = true;
  let verlorenePatchAntwort = false, fortsetzungGegengelesen = false;
  const belege = F.speicher({ storeId: "main", now: () => momentan, request: async (url, opts) => {
    if (!opts) return quittung ? [quittung] : [];
    A.equal(quittung, null);
    if (quittungsausfall) throw Error("Quittung nicht angekommen");
    quittung = JSON.parse(opts.body);
    return [quittung];
  } });
  const deps = { env, now: () => momentan, handler: P.HANDLER, quellenbelegSpeicher: () => belege,
    klassen: { belege: async () => ({ erlaubt: true, slot: "offline" }), gebeFrei: async () => {} },
    crawlAllSources: (quellen, optionen) => C.crawlAllSources(quellen, { ...optionen,
      fetchUrl: async url => {
        gelesen.push(url);
        if (url === W.QUELLE.url) {
          A.equal(gelesen.filter(ziel => ziel === W.QUELLE.url).length, 1, "Fortsetzung liest den inzwischen anderen Feed nie erneut");
          A.equal(abrufzustand, "http-503");
          return { status: 200, finalUrl: url, body: wirtschaftsdienstRSS(originale.map(a => a.url)) };
        }
        // Der Snapshot ist schon vor dem ersten HTTP-Original dauerhaft bestätigt.
        A(auftrag.payload.wirtschaftsdienstFortsetzung.offen.includes(url));
        if (url === offen.url && abrufzustand === "http-503")
          throw Object.assign(Error("HTTP 503"), { statusCode: 503, retryAfterMs: 120000 });
        if (url === offen.url && abrufzustand === "kaputtes-html") return null;
        return { status: 200, finalUrl: url, body: originale.find(a => a.url === url).html };
      }
    }),
    persistRohdokumente: async items => {
      const zeilen = items.map(D.toRawDocumentRow);
      const neuIds = zeilen.filter(z => !rohdokumente.has(z.id)).map(z => z.id);
      for (const z of zeilen) rohdokumente.set(z.id, z);
      return { ok: true, neuIds, bestaetigteIds: zeilen.map(z => z.id),
        quellenstaende: Object.fromEntries(zeilen.map(z => [z.id, R.standHash(z)])),
        ...(abrufzustand === "http-503" ? { artikelFehler: [fehler] } : {}) };
    },
    ladeRohdokumentStaende: async ([id]) => [rohdokumente.get(id)],
    enqueue: async job => {
      const neu = !jobs.has(job.idempotencyKey);
      if (neu) jobs.set(job.idempotencyKey, randomUUID());
      return { verfuegbar: true, neu, id: jobs.get(job.idempotencyKey) };
    },
    fortschritt: async (schreiben) => {
      A.equal(schreiben.jobType, "source_fetch");
      A.equal(schreiben.owner, owner);
      A.deepEqual(schreiben.vorher, auftrag.payload);
      const result = await S.jobQueueFortschritt(schreiben, { request: async (url, req) => {
        const query = new URL(url, "https://local.invalid").searchParams;
        A.equal(query.get("job_type"), "eq.source_fetch");
        A.equal(query.get("tenant_id"), "is.null");
        A.equal(query.get("lease_owner"), "eq." + owner);
        A.equal(query.get("status"), "eq.laeuft");
        A(query.get("lease_expires_at").startsWith("gt."));
        const vor = auftrag.payload.wirtschaftsdienstFortsetzung;
        if (vor) A.equal(query.get("payload->wirtschaftsdienstFortsetzung->>hash"), "eq." + vor.hash);
        else A.equal(query.get("payload->wirtschaftsdienstFortsetzung"), "is.null");
        if (req.method !== "PATCH") {
          A(verlorenePatchAntwort);
          fortsetzungGegengelesen = true;
          return [{ id, payload: auftrag.payload }];
        }
        if (schreibfehler) return [];
        auftrag.payload = JSON.parse(req.body).payload;
        if (!verlorenePatchAntwort && auftrag.payload.wirtschaftsdienstFortsetzung.offen.length === 1) {
          verlorenePatchAntwort = true;
          throw Error("PATCH-Antwort verloren");
        }
        return [{ id }];
      } });
      // Erste Negativprobe: fehlende CAS-Übernahme des Plans startet kein Original.
      if (schreibfehler) A.equal(result.uebernommen, false);
      return result;
    },
    finish: async args => {
      abschluss.push(args);
      return { verfuegbar: true, uebernommen: true, neuerStatus: args.ok ? "erledigt" : "wartend" };
    }
  };
  const storageUrl = process.env.SUPABASE_URL, storageKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_URL = "http://127.0.0.1:55321";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "local-only-fake";
  try {
    const ausfuehren = () => P.fuehreAuftragAus({ auftrag, besitzer: owner, restzeitMs: 120000, leaseMs: 300000, deps });
    schreibfehler = true;
    const ohneBestaetigtenPlan = await ausfuehren();
    A.equal(ohneBestaetigtenPlan.ausgang, "wiederholt");
    A.deepEqual(gelesen, [W.QUELLE.url]);
    A.equal(rohdokumente.size, 0);
    A.equal(quittung, null);
    A.equal(auftrag.payload.wirtschaftsdienstFortsetzung, undefined);

    schreibfehler = false;
    abschluss.length = 0;
    gelesen.length = 0;
    const erster = await ausfuehren();
    A.equal(erster.ausgang, "wiederholt");
    A.equal(abschluss[0].error, "wirtschaftsdienst-originalabruf-offen");
    A(abschluss[0].retryDelayMs >= 120000);
    A.equal(rohdokumente.size, 2);
    A.equal(jobs.size, 3);
    A.deepEqual(auftrag.payload.wirtschaftsdienstFortsetzung.offen, [offen.url]);
    A.equal(auftrag.payload.wirtschaftsdienstFortsetzung.ergebnis.analyse.length, 2);
    A(W.fortsetzungGueltig(auftrag.payload.wirtschaftsdienstFortsetzung));
    A.equal(auftrag.payload.wirtschaftsdienstFortsetzung.ergebnis.eingangsfehler, undefined);
    const beleg = auftrag.payload.wirtschaftsdienstEingangsfehler;
    A.equal(beleg.fortsetzungsHash, auftrag.payload.wirtschaftsdienstFortsetzung.hash);
    A.deepEqual(beleg.belege, [{ rohId: fehler.id, stand: fehler.stand, grund: fehler.grund, jobId: [...jobs.values()].at(-1) }]);
    A(fortsetzungGegengelesen);
    A.equal(quittung, null);
    const vor = [...jobs.entries()];
    momentan += abschluss[0].retryDelayMs;
    auftrag.attempts++;
    abrufzustand = "kaputtes-html";
    gelesen.length = 0;
    const zweiter = await ausfuehren();
    A.equal(zweiter.ausgang, "wiederholt");
    A.deepEqual(gelesen, [offen.url]);
    A.deepEqual([...jobs.entries()], vor);
    A.equal(quittung, null);

    momentan += abschluss.at(-1).retryDelayMs;
    auftrag.attempts++;
    abrufzustand = "ok";
    gelesen.length = 0;
    const dritterVersuch = await ausfuehren();
    A.equal(dritterVersuch.ausgang, "wiederholt");
    A.deepEqual(gelesen, [offen.url]);
    A.equal(rohdokumente.size, 3);
    A.equal(jobs.size, 4);
    A.deepEqual([...jobs.entries()].slice(0, 3), vor);
    A.deepEqual(auftrag.payload.wirtschaftsdienstFortsetzung.offen, []);
    A.equal(quittung, null);

    momentan += abschluss.at(-1).retryDelayMs;
    auftrag.attempts++;
    quittungsausfall = false;
    gelesen.length = 0;
    const vierterVersuch = await ausfuehren();
    A.equal(vierterVersuch.ausgang, "erledigt");
    A.deepEqual(gelesen, []);
    A.equal(jobs.size, 4);
    A(quittung && F.belegGueltig(quittung.data, { id, tenantId: null, firstDueAt: iso(now), payload: auftrag.payload }));
    A.equal(quittung.data.ergebnis.art, "teilweise");
    A.deepEqual(quittung.data.ergebnis.eingangsfehler, beleg.belege);
    A.equal(quittung.data.ergebnis.analyse.length, 3);
    A.deepEqual(new Set(quittung.data.ergebnis.rohIds), new Set(rohdokumente.keys()));
  } finally {
    if (storageUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = storageUrl;
    if (storageKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = storageKey;
  }
});

test("Bereits geplante amtliche Ausschussfeeds decken vorbereitete Fachpakete gezielt ab", t => {
  erlaube(t, "bundestag.de");
  const w = welt();
  const model = require("../lib/helmut/quellenarchitektur").buildFullModel();
  const fach = "Ausschuss für Gesundheit";
  const paket = { id: "pkg-fach-gesundheit", key: "fach-gesundheit", status: "prepared" };
  const id = "rp-bt-fach-gesundheit-rss";
  const { legacy_source_id, publisher_id, url, method, parser } = model.retrievalPaths.find(p => p.id === id);
  const weg = { id, legacy_source_id, publisher_id, url, method, parser, status: "healthy", activation_mode: "always_on" };
  const presse = w.pfad("fachpresse", ["fachmedien"], "journalistic", { activation_mode: "always_on" });
  w.katalog.packages.push(paket);
  w.katalog.retrievalPaths.push(weg);
  w.katalog.publishers.push(...model.publishers.filter(p => p.id === weg.publisher_id));
  w.katalog.packagePaths.push(...[weg.id, presse.id].map(retrieval_path_id => ({ package_id: paket.id, retrieval_path_id })));
  const plan = () => Q.planFuerMandat({ ...w.profil, committees: [], deputyCommittees: [fach] }, w.katalog);
  const fachPfade = label => plan().find(b => b.name === `${label} (${fach})`).pfade;
  A.deepEqual(fachPfade("Zuständige Ausschüsse"), [weg]);
  A.deepEqual(fachPfade("Fachberichterstattung"), []);

  const original = weg.url;
  weg.url = "https://www.bundestag.de/static/appdata/includes/rss/familie.rss";
  A.deepEqual(fachPfade("Zuständige Ausschüsse"), []);
  weg.url = original;
  weg.rights_review_required = true;
  A.deepEqual(fachPfade("Zuständige Ausschüsse"), []);
  delete weg.rights_review_required;
  weg.activation_mode = "auto";
  A.deepEqual(fachPfade("Zuständige Ausschüsse"), []);
  weg.activation_mode = "always_on";
  paket.status = "paused";
  A.deepEqual(fachPfade("Zuständige Ausschüsse"), []);
});

test("Freigegebener iRights-Abruf deckt Digitales für Haupt- und Stellvertretungsmandate ab", async () => {
  const w = welt();
  const key = "fach-digitales-staatsmodernisierung";
  const digital = { id: `pkg-${key}`, key, status: "active" };
  w.katalog.packages.push(digital);
  const fach = "Digitales und Staatsmodernisierung";
  const profil = { ...w.profil, committees: [fach] };
  const vertretung = { ...w.profil, id: "vertretung", deputyCommittees: [fach] };
  const pfad = w.pfad("fach-irights-rss", ["fachmedien"], "journalistic", {
    url: "https://irights.info/feed", publisher_id: "publisher-irights.info", status: "needs_review"
  });
  const link = { package_id: digital.id, retrieval_path_id: pfad.id };
  w.katalog.packagePaths.push(link);
  const { job } = w.abruf(pfad);
  const fachbereich = bereiche => bereiche.find(b => b.name.startsWith("Fachberichterstattung"));
  for (const p of [profil, vertretung]) {
    const plan = Q.planFuerMandat(p, w.katalog);
    A.deepEqual(fachbereich(plan).pfade, [pfad]);
    A.deepEqual(fachbereich(Q.faelligeWege(plan, w.jobs, schnitt, schnitt - 7200000)).wege, [job.idempotencyKey]);
  }
  A.equal(fachbereich(Q.planFuerMandat(w.profil, w.katalog)), undefined);
  for (const variante of [{ status: "paused" }, { activation_mode: "manual" },
    { url: "https://irights.info/andere-quelle" }, { publisher_id: "fremder-herausgeber" },
    { rights_review_required: true }, { metadata: { rights_review_required: true } }]) {
    const original = { ...pfad };
    Object.assign(pfad, variante);
    A.deepEqual(fachbereich(Q.planFuerMandat(profil, w.katalog)).pfade, []);
    for (const feld of Object.keys(variante)) delete pfad[feld];
    Object.assign(pfad, original);
  }
  w.katalog.packagePaths.pop();
  A.deepEqual(fachbereich(Q.planFuerMandat(profil, w.katalog)).pfade, []);
});

test("Verifizierte produktive Sonderwege bleiben trotz Altschema korrekt eingeordnet", t => {
  erlaube(t, "berlin.de", "landtag.brandenburg.de", "parlamentsdokumentation.brandenburg.de");
  t.mock.method(Rechte, "nurTitel", () => false);
  const { BERLIN_LPD_FEED, BRANDENBURG_LANDTAG_PRESSE: bb } = require("../lib/helmut/quellenarchitektur/source-mode");
  const w = welt({ land: true });
  const berlin = w.pfad("be-landesregierung", [], "official_primary", {
    url: BERLIN_LPD_FEED.url, publisher_id: BERLIN_LPD_FEED.publisherId });
  A(Q.planFuerMandat(w.profil, w.katalog).find(b => b.name.startsWith("Mitteilungen der Landesregierung"))
    .pfade.includes(berlin));
  const brb = w.pfad(bb.legacySourceId, [], "official_primary", { url: bb.url, publisher_id: bb.publisherId });
  w.katalog.packages.push({ id: "pkg-brandenburg-basis", key: "brandenburg-basis", status: "active" });
  w.katalog.packagePaths.push({ package_id: "pkg-brandenburg-basis", retrieval_path_id: brb.id });
  const { job } = w.abruf(brb);
  A.equal(job.payload.quelle.retrievalPathId, undefined);
  const abdeckung = Q.planFuerMandat({ ...w.profil, state: "Brandenburg" }, w.katalog);
  const wege = Q.faelligeWege(abdeckung, w.jobs, schnitt, schnitt - 3600000);
  A.deepEqual(wege.find(b => b.name.startsWith("Landtagsmeldungen")).wege, [job.idempotencyKey]);
  A.deepEqual(wege.find(b => b.name.startsWith("Landtagsdrucksachen")).wege, []);
});

// DIP und die Fachausschüsse: Production führt den einen DIP-Abruf nur unter Bund Basis.
function fachwelt({ ausschuesse = null, art = null, status = "erledigt", dip = {} } = {}) {
  const w = welt();
  w.abruf(w.presse);
  Object.assign(w.profil, { committee: "Ausschuss für Arbeit und Soziales", focusTopics: ["Pflege"] });
  w.katalog.packages.push({ id: "pkg-arbeit-und-soziales", key: "arbeit-und-soziales", status: "active" },
    { id: "pkg-fach-gesundheit", key: "fach-gesundheit", status: "prepared" });
  const pfad = w.katalog.retrievalPaths.find(p => p.id === "rp-dip");
  Object.assign(pfad, { parser: "dip-json", publisher_id: "publisher-dip.bundestag.de", activation_mode: "always_on" }, dip);
  w.katalog.publishers.push({ id: "publisher-dip.bundestag.de", evidence_role: "official_primary" });
  for (const liste of [w.jobs, w.rows, w.belege]) for (let i = liste.length - 1; i >= 0; i--) {
    const x = liste[i], quelle = x.payload?.quelle?.id;
    if (quelle === "dip" || (x.data && !w.rows.some(r => x.id.endsWith(r.id)))) liste.splice(i, 1);
  }
  w.abruf(pfad, { status, ergebnis: { art: art || "keine-funde", rohIds: [], analyse: [], ...(ausschuesse ? { dipAusschuesse: ausschuesse.map(a =>
    typeof a === "string" ? { ausschuss: a, geliefert: 2, ueberwiesen: 2 } : a) } : {}) } });
  return w;
}
const fachluecken = async w => (await w.lese()).informationsluecken.filter(n => /Zuständige Ausschüsse|Fachbezogene/.test(n));
const VORGAENGE = "Fachbezogene Parlamentsvorgänge (Arbeit und Soziales)";
const AUSSCHUESSE = ["Zuständige Ausschüsse (Arbeit und Soziales)", "Zuständige Ausschüsse (Ausschuss für Gesundheit)"];

test("DIP trägt nur die Fachvorgänge und nur mit allen überwiesenen Drucksachen des Ausschusses", async t => {
  erlaube(t, "bundestag.de");
  const lauf = async ausschuesse => (await fachluecken(fachwelt({ ausschuesse }))).sort();
  const offen = [VORGAENGE, ...AUSSCHUESSE].sort();
  A.deepEqual(await lauf(["arbeit-soziales", "gesundheit"]), [...AUSSCHUESSE].sort(), "Zuständige Ausschüsse bleiben Lücke");
  A.deepEqual(await lauf([{ ausschuss: "arbeit-soziales", geliefert: 0, ueberwiesen: 0 }]), [...AUSSCHUESSE].sort(), "Nichts überwiesen ist belegt");
  A.deepEqual(await lauf([{ ausschuss: "arbeit-soziales", geliefert: 4, ueberwiesen: 9 }]), offen);
  A.deepEqual(await lauf(["gesundheit"]), offen, "Fremder Ausschuss");
  A.deepEqual(await lauf(null), offen, "Ohne Quittung");
  const nurSchwerpunkt = fachwelt({ ausschuesse: ["arbeit-soziales"] });
  Object.assign(nurSchwerpunkt.profil, { committee: "", focusTopics: ["Rente"] });
  A((await fachluecken(nurSchwerpunkt)).includes(VORGAENGE), "Die Quittung eines anderen Mandats trägt keinen bloßen Schwerpunkt");
});

test("DIP ersetzt weder Tagesordnung noch Kurzmeldung, Ministerium oder Fachpresse", async t => {
  erlaube(t, "bundestag.de", "bmas.de");
  const w = fachwelt({ ausschuesse: ["arbeit-soziales", "gesundheit"] });
  for (const p of w.katalog.retrievalPaths) if (p.id === "rp-bundestag-nachrichten") p.status = "paused";
  const offen = (await w.lese()).informationsluecken;
  for (const name of ["Parlamentsmeldungen (Bund Basis)", "Ausschusstagesordnungen (Arbeit und Soziales)",
    "Mitteilungen der zuständigen Ministerien (Arbeit und Soziales)", "Fachberichterstattung (Arbeit und Soziales)"])
    A(offen.includes(name), name);
  const ohneErlaubnis = "Fachberichterstattung (Ausschuss für Gesundheit)";
  A(!offen.includes(ohneErlaubnis) && Q.bedarfFuerMandat(w.profil, w.katalog).nichtAbgedeckt.includes(ohneErlaubnis));
});

test("Pausiertes, fremdes oder gescheitertes DIP zählt nie", async t => {
  erlaube(t, "bundestag.de");
  const quittung = ["arbeit-soziales", "gesundheit"];
  for (const dip of [{ status: "paused" }, { activation_mode: "manual" }, { url: "https://search.dip.bundestag.de.example/api/v1" },
    { publisher_id: "publisher-fremd" }])
    A.equal((await fachluecken(fachwelt({ ausschuesse: quittung, dip }))).length, 3, JSON.stringify(dip));
  for (const status of ["wartend", "laeuft", "fehlgeschlagen"])
    A.equal((await fachluecken(fachwelt({ ausschuesse: quittung, status }))).length, 3, status);
  A.equal((await fachluecken(fachwelt({ ausschuesse: quittung, art: "abruf-unbestaetigt" }))).length, 3);
  const ohneBund = fachwelt({ ausschuesse: quittung });
  ohneBund.katalog.packages.find(p => p.key === "bund-basis").status = "prepared";
  A.equal((await fachluecken(ohneBund)).length, 3);
});

// Abbauschritt F: Pflicht ist nur, was eine erlaubte Quelle liefern kann. Katalog, Rechteliste und Terminwege sind hier die echten.
function echterKatalog(aendere = p => p) {
  const modell = require("../lib/helmut/quellenarchitektur/paket-vollstaendigkeit").buildCompletenessModel();
  const termine = BT.QUELLEN.map(q => ({ id: q.retrievalPathId, legacy_source_id: q.id, url: q.url, method: q.crawlMethod,
    publisher_id: "publisher-bundestag.de", evidence_role: "official_primary" }));
  return { packages: modell.packages.map(p => ({ ...p, status: "active" })), publishers: modell.publishers,
    retrievalPaths: [...modell.paths, ...termine].map(p => aendere({ ...p, status: "healthy", activation_mode: p.id === "rp-dip" ? "always_on" : "auto" })).filter(Boolean),
    packagePaths: [...modell.packagePaths, ...BT.QUELLEN.map(q => ({ package_id: q.packageId, retrieval_path_id: q.retrievalPathId }))] };
}
const fachprofil = { id: "synthetik", parliamentType: "Bundestag", state: "Niedersachsen", constituency: "Beispielregion",
  committees: ["Arbeit und Soziales"], deputyCommittees: ["Wirtschaft und Energie", "Digitales und Staatsmodernisierung"] };
const PFLICHT = ["Ausschusstagesordnungen (Arbeit und Soziales)", "Ausschusstagesordnungen (Ausschuss für Digitales und Staatsmodernisierung)",
  "Ausschusstagesordnungen (Ausschuss für Wirtschaft und Energie)", "Fachberichterstattung (Arbeit und Soziales)",
  "Fachberichterstattung (Ausschuss für Digitales und Staatsmodernisierung)", "Fachberichterstattung (Ausschuss für Wirtschaft und Energie)",
  "Fachbezogene Parlamentsvorgänge (Arbeit und Soziales)", BREG_TEXTE, BREG_REST,
  "Parlamentarische Vorgänge und Drucksachen (Bund Basis)", "Plenartagesordnungen (Bund Basis)", "Sitzungskalender (Bund Basis)"];

test("Pflicht ist genau, was eine erlaubte Quelle liefern kann; der Rest steht getrennt", () => {
  const { pflicht, nichtAbgedeckt } = Q.bedarfFuerMandat(fachprofil, echterKatalog());
  A.deepEqual(pflicht.map(b => b.name).sort(), PFLICHT);
  for (const b of pflicht) A(b.pfade.length > 0 && b.pfade.every(p => darfLiefern(toCrawlerSource(p) || p)), `${b.name}: ${b.pfade.map(p => p.id)}`);
  for (const name of ["Parlamentsmeldungen (Bund Basis)", "Bundespolitische Berichterstattung (Bund Basis)", "Zuständige Ausschüsse (Arbeit und Soziales)",
    "Mitteilungen der zuständigen Ministerien (Arbeit und Soziales)"]) A(nichtAbgedeckt.includes(name), name);
  A(nichtAbgedeckt.some(name => name.startsWith("Berichterstattung aus dem Wahlkreis")));
  A(!pflicht.some(b => nichtAbgedeckt.includes(b.name)));
});

test("Eine erlaubte Quelle bleibt Pflicht, auch ausgeschaltet, zur Prüfung gesperrt oder ganz aus dem Katalog genommen", () => {
  const ids = new Set(["rp-bundesregierung", "rp-bundesregierung-presse-govdata-rss", "rp-dip", ...BT.QUELLEN.map(q => q.retrievalPathId)]);
  for (const [fall, aendere] of Object.entries({
    pausiert: p => ({ ...p, status: "paused" }), manuell: p => ({ ...p, activation_mode: "manual" }),
    rechtepruefung: p => p.id === "rp-dip" ? { ...p, status: "paused" } : { ...p, rights_review_required: true }, defekt: p => ({ ...p, status: "broken" }), entfernt: () => null })) {
    const { pflicht } = Q.bedarfFuerMandat(fachprofil, echterKatalog(p => ids.has(p.id) ? aendere(p) : p));
    A.deepEqual(pflicht.map(b => b.name).sort(), PFLICHT, fall);
    A.deepEqual(pflicht.filter(b => !b.pfade.length).map(b => b.name).sort(), PFLICHT.filter(n => !n.startsWith("Fachberichterstattung")), fall);
  }
  const ohnePakete = echterKatalog();
  ohnePakete.packages = ohnePakete.packages.map(p => ({ ...p, status: "prepared" }));
  A.deepEqual(Q.bedarfFuerMandat(fachprofil, ohnePakete).pflicht.map(b => b.name).sort(), PFLICHT, "vorbereitete Pakete");
});

test("Eine neue Erlaubnis macht den Bereich von selbst wieder zur Pflicht, ein Entzug nimmt ihn heraus", t => {
  const katalog = echterKatalog(), namen = () => Q.planFuerMandat(fachprofil, katalog).map(b => b.name);
  const NEU = "Mitteilungen der zuständigen Ministerien (Arbeit und Soziales)";
  A(!namen().includes(NEU));
  const mock = erlaube(t, "bmas.de");
  A(namen().includes(NEU));
  A(!Q.bedarfFuerMandat(fachprofil, katalog).nichtAbgedeckt.includes(NEU));
  mock.mock.mockImplementation(q => darfLiefern(q) && !/bundesregierung\.de/.test(q.rssUrl || q.url || ""));
  A(!namen().some(name => name.startsWith("Mitteilungen der Bundesregierung")));
  A(Q.bedarfFuerMandat(fachprofil, katalog).nichtAbgedeckt.includes("Mitteilungen der Bundesregierung (Bund Basis)"));
});

test("Ohne erlaubten Bereich, ohne Katalog und bei Lesefehler bleibt der Stand unbekannt", async () => {
  const w = welt();
  A.equal(Q.planFuerMandat({ id: "x", parliamentType: "Landtag", state: "Bremen", constituency: "X" }, echterKatalog()), null);
  A.equal(Q.planFuerMandat(fachprofil, { packages: [], packagePaths: [], retrievalPaths: [], publishers: [] }), null);
  A.equal(Q.bedarfFuerMandat(fachprofil, null), null);
  Object.assign(w.profil, { parliamentType: "Landtag", state: "Bremen", listenmandat: true });
  const ohne = await w.lese();
  A.equal(ohne.zustand, "unbekannt"); A.equal(Q.vollversorgungBestaetigt(ohne), false);
});

test("Fällt eine erlaubte Pflichtquelle aus, bleibt der Morgenstand offen", async () => {
  const w = welt();
  w.abruf(w.presse);
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
  w.rows.find(r => r.payload.quelle.id === "dip").status = "fehlgeschlagen";
  const stand = await w.lese();
  A.deepEqual([stand.zustand, stand.informationsluecken], ["offen", ["Parlamentarische Vorgänge und Drucksachen (Bund Basis)"]]);
  A.equal(Q.vollversorgungBestaetigt(stand), false); A.equal(Q.hatRueckstand(stand), true);
});
