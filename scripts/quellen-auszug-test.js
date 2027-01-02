"use strict";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const E = require("../lib/helmut/quellen-auszug");
const D = require("../lib/helmut/dedup");
const G = require("./github-quellenkontext-500");
const title = "Parlament beraet kommunale Pflegeangebote";
const summary = "Der Ausschuss hoert am Dienstag Fachleute zur Finanzierung der Beratungsstellen an. Die Beratung betrifft Angebote in den Gemeinden.";
const raw = { title, url: "https://example.org/politik/pflege", publishedAt: "2026-09-10T21:00:00Z", content: summary };
const document = { ...D.toRawDocumentRow(raw), summary: null };
const html = (desc = summary) => `<link rel="canonical" href="${raw.url}"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">`;
let pass = 0;
async function test(name, fn) { await fn(); pass++; console.log("PASS " + name); }
async function main() {
  await test("Originalmetadaten bleiben wortgetreu und an Artikel gebunden", () => {
    const r = E.fromHtml(document, { body: html(), finalUrl: raw.url });
    assert.equal(r.ok, true); assert.equal(r.summary, summary);
    assert.equal(E.fromHtml(document, { body: html(), finalUrl: raw.url + "/fremd" }).ok, false);
    assert.equal(E.fromHtml(document, { body: html().replace(raw.url, "https://example.org/anderes"), finalUrl: raw.url }).ok, false);
    assert.equal(E.fromHtml(document, { body: html().replace(title, "Neuigkeiten auf unserem Nachrichtenportal"), finalUrl: raw.url }).ok, false);
  });
  await test("Metadatenauszug übernimmt weder Bezahlvorschau noch Titel eines primären Videoformats", () => {
    const data = { "@type": "NewsArticle", headline: title, mainEntityOfPage: raw.url, isAccessibleForFree: false };
    for (const [metadaten, reason] of [
      [`<script type="application/ld+json">${JSON.stringify(data)}</script>`, "bezahlschranke"],
      ['<meta property="article:content_tier" content="locked">', "bezahlschranke"],
      ['<meta property="og:type" content="video.other">', "inhalt-video"],
      ['<meta property="og:type" content="video.other"><meta property="article:content_tier" content="locked">', "bezahlschranke"],
      ['<meta property="og:type" content="podcast"><meta name="robots" content="nosnippet">', "original-metadaten-gesperrt"],
      ['<meta property="og:type" content="article"><meta property="og:type" content="video.other">', "inhalt-format-widerspruch"],
      ['<meta property="og:type" content="podcast"><meta property="og:type" content="video.other">', "inhalt-format-widerspruch"],
      ['<meta property="og:type" content="video.other"><meta property="og:type" content="video.episode">', "inhalt-video"]
    ]) {
      const body = `<html><head>${html()}${metadaten}</head><body></body></html>`;
      assert.deepEqual(E.fromHtml(document, { body, finalUrl: raw.url }), { ok: false, reason });
    }
    const meta = '<meta itemprop="isAccessibleForFree" content="false">';
    const body = `<html><head>${html()}</head><body><article>${meta}<p>${summary}</p></article></body></html>`;
    assert.deepEqual(E.fromHtml(document, { body, finalUrl: raw.url }), { ok: false, reason: "bezahlschranke" });
    const begleitet = body.replace(meta, `<div itemscope itemtype="https://schema.org/VideoObject">${meta}</div>`);
    assert.equal(E.fromHtml(document, { body: begleitet, finalUrl: raw.url }).ok, true);
    const mitMikrodaten = (typ, ueberschrift = title) => `<html><head>${html()}<meta property="og:type" content="${typ}"></head>
      <body><article itemscope itemtype="https://schema.org/NewsArticle"><h1 itemprop="name">${ueberschrift}</h1>
      <meta itemprop="isAccessibleForFree" content="true"><time itemprop="datePublished" datetime="${raw.publishedAt}"></time>
      <div itemprop="articleBody"><p>${summary}</p></div></article></body></html>`;
    assert.equal(E.fromHtml(document, { body: mitMikrodaten("article"), finalUrl: raw.url }).ok, true);
    assert.deepEqual(E.fromHtml(document, { body: mitMikrodaten("video.other"), finalUrl: raw.url }),
      { ok: false, reason: "inhalt-format-widerspruch" });
    assert.deepEqual(E.fromHtml(document, { body: mitMikrodaten("video.other", "Andere verlinkte Meldung"), finalUrl: raw.url }),
      { ok: false, reason: "inhalt-video" });
    const podcast = { "@type": "WebPage", url: raw.url, mainEntity: { "@type": "PodcastEpisode" } };
    const folge = `<html><head>${html()}<script type="application/ld+json">${JSON.stringify(podcast)}</script></head></html>`;
    assert.deepEqual(E.fromHtml(document, { body: folge, finalUrl: raw.url }), { ok: false, reason: "inhalt-podcast" });
    const mitEmpfehlung = folge.replace("</head>", `<script type="application/ld+json">${JSON.stringify({
      "@type": "NewsArticle", mainEntityOfPage: "https://example.org/politik/anderer-artikel"
    })}</script></head>`);
    assert.deepEqual(E.fromHtml(document, { body: mitEmpfehlung, finalUrl: raw.url }), { ok: false, reason: "inhalt-podcast" });
    const gesperrteEntitaet = { "@type": "WebPage", url: raw.url, mainEntity: data };
    const gesperrterArtikel = `<html><head>${html()}<script type="application/ld+json">${JSON.stringify(gesperrteEntitaet)}</script></head></html>`;
    assert.deepEqual(E.fromHtml(document, { body: gesperrterArtikel, finalUrl: raw.url }), { ok: false, reason: "bezahlschranke" });
    const mitVideoKopf = entitaet => `<html><head>${html()}<meta property="og:type" content="video.other">
      <script type="application/ld+json">${JSON.stringify(entitaet)}</script></head></html>`;
    for (const [entitaet, reason] of [
      [data, "bezahlschranke"],
      [{ ...data, isAccessibleForFree: true }, "inhalt-format-widerspruch"],
      [{ ...gesperrteEntitaet, mainEntity: { ...data, isAccessibleForFree: true } }, "inhalt-format-widerspruch"],
      [{ ...data, mainEntityOfPage: "https://example.org/anderes" }, "inhalt-video"]
    ]) {
      assert.deepEqual(E.fromHtml(document, { body: mitVideoKopf(entitaet), finalUrl: raw.url }), { ok: false, reason });
    }
    const uneindeutig = `<html><head>${html()}<script type="application/ld+json">{</script>
      <script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`;
    assert.deepEqual(E.fromHtml(document, { body: uneindeutig, finalUrl: raw.url }),
      { ok: false, reason: "strukturierte-daten-ungueltig" });
  });
  await test("Kein Volltextfallback, Titelduplikat, Logintext oder abgeschnittener Satz", () => {
    assert.equal(E.fromHtml(document, { body: `<title>${title}</title><main>${summary}</main>`, finalUrl: raw.url }).ok, false);
    assert.equal(E.excerpt(title, title), null);
    assert.equal(E.excerpt("Das Bundesministerium für wirtschaftliche Zusammenarbeit und Entwicklung ist zuständig für die deutsche Entwicklungspolitik.", title), null);
    assert.equal(E.excerpt("Bitte aktivieren Sie JavaScript und akzeptieren Sie unsere Cookies fuer die Anzeige der vollstaendigen Inhalte.", title), null);
    assert.equal(E.excerpt("Wort ".repeat(80), title), null);
    assert.equal(E.excerpt(summary + " Ein langer Folgesatz " + "wiederholt ".repeat(50), title), summary);
    assert.equal(E.plain("Fachleute &amp; Kommunen &#x2013; &#252;ber &quot;Pflege&quot;"), 'Fachleute & Kommunen – über "Pflege"');
  });
  await test("Rohspiegel nur mit identischer Kennung, Titel und Publikationszeit", () => {
    assert.equal(E.fromMirror(document, [raw]).summary, summary);
    for (const patch of [{ url: raw.url + "/anderes" }, { publishedAt: "2026-09-09T21:00:00Z" }, { title: "Anderes Thema mit fremden Aussagen" }])
      assert.equal(E.fromMirror(document, [{ ...raw, ...patch }]).ok, false);
  });
  await test("Kurze Wortabbrueche und Ellipsen liefern keinen vermeintlichen ganzen Satz", () => {
    const fragment = "Die regionale Kommission untersucht gemeinsam mit den Kommunen die Finanzier";
    for (const value of [fragment, fragment + "...", fragment + "…", fragment + ","]) {
      assert(value.length < E.MAX);
      assert.equal(E.excerpt(value, title), null);
      assert.equal(E.fromHtml(document, { body: html(value), finalUrl: raw.url }).ok, false);
      assert.equal(E.fromMirror(document, [{ ...raw, content: value }]).ok, false);
    }
  });
  await test("Ganze Originalsaetze bleiben vor kurzem Folgeabbruch erhalten", () => {
    for (const tail of [" Anschliessend soll", " Ein Gespraech", " Mit Prof. Dr.", " Weitere Details folg..."]) {
      assert((summary + tail).length < E.MAX);
      assert.equal(E.excerpt(summary + tail, title), summary);
    }
    const value = "Dr. Beispiel erlaeutert der Kommission am 12. September die Finanzierung der kommunalen Beratungsangebote.";
    assert.equal(E.excerpt(value, title), value);
    assert.equal(E.excerpt(value + " Die Expertin Prof. Dr.", title), value);
    const zitat = 'Der Ausschuss fragt: „Welche Mittel benoetigen die kommunalen Beratungsstellen?“';
    assert.equal(E.excerpt(zitat, title), zitat);
  });
  await test("RSS Speichergrenze erzeugt keinen neuen Satz oder Wortabbruch", () => {
    const lang = summary + " Die nachfolgende Beratung untersucht " + "weitere Einzelheiten ".repeat(20);
    assert.equal(D.sourceExcerpt({ title, content: lang }), summary);
    assert.equal(D.sourceExcerpt({ title, content: "Ein offener langer Satz " + "weitere Einzelheiten ".repeat(30) }), null);
    const kurz = "Kommunale Beratungsangebote im Ueberblick";
    assert.equal(D.sourceExcerpt({ title, content: kurz }), kurz);
    assert.equal(D.toRawDocumentRow({ ...raw, content: lang }).summary, summary);
  });
  await test("Bedingtes Schreiben erhaelt Altmetadaten und bindet Identitaet", () => {
    const before = { ...document, raw: { erhalten: { wert: 7 } }, content_hash: "hash", canonical_url: raw.url };
    const after = G.plannedAfter(before, { ok: true, summary, origin: "artikel-metadaten" }, { tag: "2026-09-10" });
    assert.deepEqual(after.raw.erhalten, before.raw.erhalten);
    assert.equal(before.summary, null); assert.equal(after.summary, summary);
    for (const k of Object.keys(before).filter(k => !["raw", "summary"].includes(k))) assert.deepEqual(after[k], before[k]);
    const q = new URLSearchParams(G.casQuery(before));
    assert.equal(q.get("raw"), 'eq.{"erhalten":{"wert":7}}');
    assert.equal(q.get("summary"), "is.null"); assert.equal(q.get("url"), "eq." + raw.url);
    assert.equal(q.get("title"), "eq." + title); assert.equal(q.get("content_hash"), "eq.hash");
    assert.throws(() => G.plannedAfter({ ...before, summary: "bestehend" }, { ok: true, summary }, {}));
    assert.throws(() => G.casQuery({ ...before, raw: undefined }));
    assert.throws(() => G.plannedAfter({ ...before, raw: ["Altwert"] }, { ok: true, summary }, {}));
    const previous = { tag: "2026-09-09", status: "artikelabruf-nicht-bestaetigt" };
    const retry = G.plannedAfter({ ...before, raw: { ...before.raw, helmutQuellenkontext: previous } },
      { ok: true, summary }, { tag: "2026-09-10" });
    assert.deepEqual(retry.raw.helmutQuellenkontext.vorherigerVersuch, previous);
  });
  await test("Artikelziel sperrt lokale Adressen und Zugangsparameter", () => {
    for (const url of ["http://example.org/a", "https://127.0.0.1/a", "https://[::1]/a", "https://metadata.internal/a", "https://name:pass@example.org/a", "https://example.org:444/a"])
      assert.equal(G.publisherHost(url), null);
    assert.equal(G.publisherHost("https://www.example.org/a"), "example.org");
  });
  await test("Echter Crawler verweigert fremden Redirect vor zweiter Netzstelle", async () => {
    // Reiner Transportstub. Keine Verbindung, keine Erlaubnis des lokalen Guards.
    const https = require("node:https"), original = https.get;
    let calls = 0;
    https.get = (url, opts, callback) => {
      calls++;
      const req = new EventEmitter(); req.destroy = error => req.emit("error", error);
      queueMicrotask(() => callback(Object.assign(new EventEmitter(), { statusCode: 302,
        headers: { location: "https://anderes.example.org/a" }, complete: true, resume() {}, destroy() {} })));
      return req;
    };
    try {
      await assert.rejects(require("../lib/helmut/crawler").fetchUrl(raw.url, 0, { allowedHost: "example.org", env: {} }), /quellenkontext-hostwechsel/);
      assert.equal(calls, 1);
    } finally { https.get = original; }
  });
  await test("Gesamtabbruch bleibt trotz Anbieterumschliessung wirksam", async () => {
    const https = require("node:https"), original = https.get;
    const provider = require("../lib/helmut/anbieter-steuerung");
    const reserve = provider.reserviere, melde = provider.melde;
    let destroyed = 0;
    https.get = () => {
      const req = new EventEmitter();
      req.destroy = error => { destroyed++; req.emit("error", error); req.emit("close"); };
      return req;
    };
    provider.reserviere = async () => ({ erlaubt: true }); provider.melde = async () => ({});
    try {
      const stop = new AbortController();
      const pending = require("../lib/helmut/crawler").fetchUrl(raw.url, 0,
        { allowedHost: "example.org", env: { HELMUT_ANBIETER_STEUERUNG: "on" }, abbruchSignal: stop.signal });
      setImmediate(() => stop.abort());
      await assert.rejects(pending, error => error === stop.signal.reason && error.name === "AbortError");
      assert.equal(destroyed, 1);
    } finally { https.get = original; provider.reserviere = reserve; provider.melde = melde; }
  });
  await test("Gespeicherter Suchwegauszug mit Google-Fundstelle bleibt lesbar, prüfbar und ohne Google-Link in der Karte", pruefeAltenSuchwegauszug);
  console.log(`${pass}/${pass} Quellenpruefgruppen bestanden`);
}
// Bestand aus der Zeit der Google-Suchwege (bis 02.01.2027): Der Auszug ist gespeichert, sein Abrufcode ist entfernt.
async function pruefeAltenSuchwegauszug() {
  const http = require("node:http"), { once } = require("node:events");
  const storage = require("../lib/helmut/storage"), lage = require("../lib/helmut/lage");
  const render = require("./lib/briefing-ansichten");
  const now = new Date("2026-11-07T12:00:00Z");
  const titel = "Synthetischer Ausschuss beraet kommunale Angebote";
  const url = "https://www.ndr.de/nachrichten/info/synthetischer-testartikel.html";
  const fund = "https://news.google.com/rss/articles/synthetic";
  const auszug = "Der synthetische Ausschuss hoert am Dienstag Fachleute zur Finanzierung der Beratungsstellen an. Die Beratung betrifft Angebote in den Gemeinden.";
  const eingabe = D.toRawDocumentRow({ id: "x", title: titel, url, originalUrl: fund, content: titel, summary: null,
    sourceName: "NDR", sourceType: "ministry", linkType: "direct", publishedAt: "2026-11-05T12:00:00Z" });
  assert.equal(eingabe.raw.originalUrl, fund); assert.equal(eingabe.url, url);
  const beleg = { version: 1, status: "ergaenzt", methode: "original-metadaten", herkunft: "originalseite",
    auszugHash: require("node:crypto").createHash("sha256").update(auszug).digest("hex") };
  const zeile = { ...eingabe, summary: auszug, raw: { ...eingabe.raw, helmutQuellenkontext: beleg } };
  const neu = D.toRawDocumentRow({ title: "Landtag beraet Naturschutz", url: url + "-neu", originalUrl: fund + "-neu",
    sourceName: "NDR", linkType: "direct", publishedAt: "2026-11-05T12:00:00Z" });
  const geschrieben = [], anfragen = []; let keineListe = false;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://127.0.0.1"); let antwort = keineListe ? { unerwartet: true } : [];
    anfragen.push(req.method + " " + u.pathname + (u.searchParams.has("id") ? "?id" : ""));
    if (req.method === "POST") {
      let body = ""; for await (const teil of req) body += teil;
      if (u.pathname.endsWith("/raw_documents")) for (const d of JSON.parse(body)) { geschrieben.push(d); antwort.push({ id: d.id }); }
    } else if (u.pathname.endsWith("/helmut_ko_quellen")) {
      const { raw, ...d } = zeile;
      antwort = [{ raw_document_id: d.id, raw_documents: { ...d, quellenauszug_beleg: raw.helmutQuellenkontext } }];
    }
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(antwort));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const env = { SUPABASE_URL: "http://127.0.0.1:" + server.address().port, SUPABASE_SERVICE_ROLE_KEY: "rein-lokaler-testwert",
    HELMUT_V3_STORE: "1", HELMUT_SUCHWEGAUSZUEGE: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "www.ndr.de" };
  const vorher = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    const docs = await storage.listKoDocuments("ko-synthetisch");
    assert.equal(docs.length, 1); assert.equal(docs[0].summary, auszug); assert(!Object.hasOwn(docs[0], "raw"));
    const prompt = require("../lib/helmut/understanding").buildUnderstandingPrompt({ documents: docs });
    assert(prompt.includes(auszug)); assert(!prompt.includes("news.google"));
    const ko = { id: "ko-synthetisch", headline: titel, display_title: titel, display_summary: auszug, was_ist_passiert: auszug,
      warum_wichtig: "Synthetischer Test", confidence_score: 70, parteien: [], ausschuesse: [], ministerien: [] };
    const karte = lage.koToVorgangCard(ko, docs, now);
    assert.equal(karte.displaySummary, auszug); assert.equal(karte.sources[0].url, url);
    const html = render({ currentHelmutState: { status: "empty" }, currentRadarState: {},
      lageBriefing: { available: true, vorgaenge: [karte] } }, now.toISOString()).html.lage;
    assert(html.includes(auszug)); assert(html.includes(url)); assert(!html.includes("news.google"));
    // Der alte Schalter löst weder Zusatzlesung noch Auszug aus.
    anfragen.length = 0;
    const gespeichert = await storage.persistRawDocumentsDeduped([neu]);
    assert.equal(gespeichert.persisted, 1); assert(!Object.hasOwn(gespeichert, "metadatenAuszug"));
    assert.equal(geschrieben.length, 1); assert(!geschrieben[0].summary); assert(!geschrieben[0].raw?.helmutQuellenkontext, JSON.stringify(geschrieben[0]));
    assert(!anfragen.includes("GET /rest/v1/raw_documents?id"), anfragen.join("\n"));
    // Der exakte Bestandsleser bleibt für andere Aufrufer streng: Eine Antwort ohne Liste gilt als unbekannt.
    keineListe = true;
    await assert.rejects(() => storage.getRawDocumentsByIds([neu.id], { requireArray: true }), /leseantwort-ungueltig/);
  } finally {
    for (const [k, wert] of Object.entries(vorher)) { if (wert === undefined) delete process.env[k]; else process.env[k] = wert; }
    await new Promise(fertig => server.close(fertig));
  }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
