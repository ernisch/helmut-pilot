"use strict";

const A = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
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

function welt({ land = false, bundFeed = null, bundBeleg = null } = {}) {
  const profil = { id: land ? "land-mandat" : "bund-mandat", parliamentType: land ? "Landtag" : "Bundestag",
    ...(land ? { state: "Berlin", listenmandat: true } : {}) };
  const paket = land ? "berlin-basis" : "bund-basis";
  const pk = { id: `pkg-${paket}`, key: paket, status: "active" };
  const katalog = { packages: [pk], packagePaths: [], retrievalPaths: [], publishers: [] };
  const jobs = [{ jobType: "mandate_projection", idempotencyKey: `projektion|${profil.id}`,
    freshnessWindow: "2026-12-15T00Z", dueAt: iso(schnitt - 30 * 60000), tenantId: profil.id, payload: { mandatsId: profil.id } }], rows = [], belege = [], queries = [];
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
    abruf(pfad("regierung", ["regierung_bund"]));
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
      if (url.pathname === "/rest/v1/helmut_store") return belege.filter(r => match("id").has(r.id));
      if (jobType === "eq.document_understanding") return [];
      A.fail("Nur erwartete lokale Lesezugriffe");
    } };
  const lese = (optionen = {}) => V.lese({ profil, mandat: profil.id, jetztMs: now, quellenBis: schnitt, env, deps, ...optionen });
  return { profil, katalog, pfad, abruf, jobs, rows, belege, lese, deps, queries, presse, ersatz, projektionszeilen };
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

test("15. Dezember: bestätigtes Feedbündel deckt Parlamentsmeldungen ab", async () => {
  const quittung = { art: "keine-funde", rohIds: [], analyse: [], rssBuendelBestaetigt: true };
  const passend = welt({ bundFeed: wege => wege, bundBeleg: quittung });
  passend.abruf(passend.presse);
  A.deepEqual(await passend.lese(), { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] });
  const fremd = welt({ bundFeed: wege => [wege[0], "https://example.invalid/fremder-feed"], bundBeleg: quittung });
  fremd.abruf(fremd.presse);
  A.deepEqual((await fremd.lese()).informationsluecken, ["Parlamentsmeldungen (Bund Basis)"]);
});

test("Ein nicht bestätigter Teil eines Feedbündels bleibt als Quellenlücke sichtbar", async () => {
  const bundestag = require("../lib/helmut/sources").v1Sources.find(q => q.id === "bundestag");
  const hib = bundestag.rssUrls.find(url => url.endsWith("/hib.rss"));
  const presse = bundestag.rssUrls.find(url => url.endsWith("/pressemitteilungen.rss"));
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
      A.equal(url, presse, "Keine ungebundene Webseite abrufen");
      return { status: 200, body: rss };
    }
  });
  A.deepEqual(new Set(abrufe), new Set([hib, presse]));
  A.equal(teil.ok, true, "Der belegte Inhalt der Pressemitteilungen bleibt erhalten");
  A.equal(teil.items.length, 1);
  A.notEqual(teil.rssBuendelBestaetigt, true);
  const { results: [voll] } = await C.crawlAllSources([{ ...bundestag, active: true }], {
    fetchUrl: async url => {
      A([hib, presse].includes(url));
      return { status: 200, body: rss };
    }
  });
  A.equal(voll.rssBuendelBestaetigt, true);
  A.equal(voll.items.length, 1, "Derselbe Artikel aus beiden Feeds bleibt einmalig");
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
    const bereiche = Q.planFuerMandat({ parliamentType: "Landtag", state: land.bundesland, listenmandat: true }, w.katalog);
    A(bereiche.some(b => b.name.startsWith("Landtagsdrucksachen")), land.bundesland);
    A(bereiche.every(b => b.pfade.length === 0));
    A(!bereiche.some(b => /Bund Basis/.test(b.name)));
  }
});

test("Ein global quittierter Hauptausschussabruf zählt nur für berechtigte Mandate", async () => {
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

test("Ein Berliner Plenarprotokoll ersetzt keinen amtlichen Plenartermin", async () => {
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
  A.deepEqual((await w.lese()).informationsluecken, ["Amtliche Plenartermine (Berlin Basis)"]);
  const terminpfad = w.pfad(kalender.sourceId, ["plenum"], "official_primary", { url: kalender.url,
    publisher_id: "publisher-parlament-berlin.de", method: "structured_download", parser: "landesfakten" });
  w.abruf(terminpfad, { ergebnis });
  A.equal((await w.lese()).zustand, "kein-bekannter-rueckstand");
});

test("Der amtliche HIB-Fachfeed belegt Ausschussarbeit und Parlamentsvorgänge für Arbeit und Soziales", () => {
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

  const doi = "10.2478/wd-2026-0999", url = `https://reference-global.com/article/${doi}`;
  const abstract = "Der Prüfartikel erläutert die Folgen neuer Investitionen für die Energieversorgung und die Beschäftigung.";
  const title = "Synthetische Analyse zur Investitionspolitik";
  const xml = `<rss version="2.0"><channel><copyright>All rights reserved</copyright><item>
    <title>Fremder Feedtext</title><link>${url}</link><description>Gesperrter Text.</description>
    <pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
  const html = `<link rel="canonical" href="${url}"><meta property="og:url" content="${url}">
    <meta name="citation_doi" content="${doi}"><meta name="citation_title" content="${title}">
    <meta name="dc.title" content="${title}"><meta name="citation_publication_date" content="2026/12/13">
    <meta name="dc.description" content="${abstract}"><meta name="citation_abstract" content="${abstract}">
    <a href="https://creativecommons.org/licenses/by/4.0" title="Attribution 4.0">Lizenz</a>`;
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
  A.equal(row.published_at, "2026-12-13T00:00:00.000Z");
  A.equal(row.summary, abstract);
  A(W.lese(row));
  A.equal(W.lese({ ...row, summary: "Fremder Text" }), null);
  A.equal((await pruefe(html.replace("/licenses/by/", "/licenses/by-nc/"))).successfulSources, 0);
  A.equal((await pruefe(html.replace("citation_doi", "ungebundene_doi"))).successfulSources, 0);
  A.equal((await pruefe(html, { ...quelle, rssUrl: "https://example.invalid/rss" })).successfulSources, 0);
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

test("Verifizierte produktive Sonderwege bleiben trotz Altschema korrekt eingeordnet", () => {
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
