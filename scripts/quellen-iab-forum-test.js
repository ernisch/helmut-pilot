"use strict";
// IAB-Forum: Feed, Lizenzvermerk je Beitrag, Herkunft, sichtbarer Hinweis, Ausfälle. Alle Seiten sind erfunden, kein Netz.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const I = require("../lib/helmut/quellen-iab-forum"), C = require("../lib/helmut/crawler"), D = require("../lib/helmut/dedup");
const H = require("../lib/helmut/quellen-hinweis"), Q = require("../lib/helmut/quellenrechte"), M = require("../lib/helmut/quellenarchitektur/source-mode");
const { buildFullModel } = require("../lib/helmut/quellenarchitektur"), { v1Sources } = require("../lib/helmut/sources");
const LIZENZ = "https://creativecommons.org/licenses/by-sa/4.0/deed.de";
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("PASS " + name); };

const vermerk = (link = LIZENZ, kurz = "CC BY-SA 4.0") => `<div id="lizenz">
  <p>&nbsp;</p>
  <p>
  Diese Publikation ist unter folgender Creative-Commons-Lizenz veröffentlicht: Namensnennung – Weitergabe unter gleichen Bedingungen 4.0 International (${kurz}): <a href="${link}" target="_blank">${link}</a>
</div>`;
const TEXT = "Die Zahl der Beispielbetriebe ist im Jahr 2026 nach einer erfundenen Auswertung um drei Prozent gestiegen.";
const seite = (url, { titel = "Beispielbetriebe wachsen", autoren = ["Mara Beispiel", "Jan Muster"], lizenz = vermerk(), koerper = "", canonical = url } = {}) =>
  `<html><head><link rel="canonical" href="${canonical}" /></head><body>
  <h1 class="blog-head h1" id="forum-title">${titel} </h1>
  <p>${autoren.map(a => `<a href="https://iab-forum.de/autor/x/">${a}</a>`).join(" , ")}</p>
  <div role="article"><div class="single-content"><picture><img alt="Bild"></picture>
  <p class="teaser">${TEXT}<span id="more-1"></span></p>
  <div class="kasten"><div><p>FREMDER_KASTENTEXT mit eigener Quelle, der nicht übernommen werden darf und lang genug ist.</p></div></div>
  <figure><p>FREMDE_BILDUNTERSCHRIFT, die ebenfalls nicht übernommen werden darf und lang genug ist.</p></figure>
  <p>Ein <a class="glossaryLink" data-cmtooltip="&lt;div&gt;GLOSSAR&lt;/div&gt;">Betrieb</a> ist hier ein Beispiel f&uuml;r die Pr&uuml;fung des Auszugs aus dem Beitrag.</p>
  ${koerper}<p>Bild: Beispielagentur/stock.example, dieser Bildnachweis ist kein Teil des Beitrags.</p>
  ${lizenz}</div></div><aside>Andere Beiträge</aside></body></html>`;
const adresse = kurz => `https://iab-forum.de/${kurz}/`;
const feed = eintraege => `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>IAB-Forum</title>${eintraege.map(([url, titel]) =>
  `<item><title>${titel}</title><link>${url}</link><dc:creator><![CDATA[Dr. Redaktion Einstellerin]]></dc:creator><pubDate>Mon, 28 Dec 2026 09:30:08 +0000</pubDate>
  <description><![CDATA[<p>FEEDTEXT <a class="moretag" href="${url}">ganzen Artikel lesen...</a></p>]]></description></item>`).join("")}</channel></rss>`;

const quelle = () => M.toCrawlerSource({ id: I.PATH_ID, legacy_source_id: I.ID, publisher_id: "publisher-iab-forum.de", method: "rss", parser: "rss-regex",
  url: I.QUELLE.url, name: "IAB-Forum", status: "needs_review", activation_mode: "auto", max_items: 10 }, new Map(v1Sources.map(s => [s.id, s])));
async function lauf(antworten, q = quelle()) {
  const abrufe = [], items = await C.crawlSource(q, { fetchUrl: async (url, _tiefe, o = {}) => {
    Q.pruefeAbruf(url, { artikelseite: Boolean(o.allowedHost) }); abrufe.push(url);
    const a = antworten[url];
    if (a instanceof Error) throw a;
    if (a === undefined) throw new Error("unerwarteter Abruf " + url);
    return typeof a === "string" ? { status: 200, statusCode: 200, finalUrl: url, headers: {}, body: a } : a;
  } });
  return { abrufe, items };
}
const eins = adresse("beispielbetriebe-wachsen"), zwei = adresse("beispiel-ohne-vermerk"), FEED = I.QUELLE.url;

(async () => {
  await test("Beitrag mit Lizenzvermerk kommt mit Auszug, Autoren und Lizenz an", async () => {
    const { items, abrufe } = await lauf({ [FEED]: feed([[eins, "Beispielbetriebe wachsen"]]), [eins]: seite(eins) });
    A.deepEqual(abrufe, [FEED, eins]); A.equal(items.length, 1);
    const row = D.toRawDocumentRow(items[0]);
    A.equal(row.summary, `${TEXT} Ein Betrieb ist hier ein Beispiel für die Prüfung des Auszugs aus dem Beitrag.`);
    A.equal(row.source_id, I.ID); A.equal(row.url, eins); A.equal(row.published_at, "2026-12-28T09:30:08.000Z");
    A.deepEqual(row.raw.parlamentsdatenHerkunft.autoren, ["Mara Beispiel", "Jan Muster"]);
    A.equal(row.raw.parlamentsdatenHerkunft.licenseUrl, LIZENZ);
    A(!/FREMD|FEEDTEXT|GLOSSAR|Einstellerin|Bild:/.test(JSON.stringify([row, items[0]])));
    A.equal(items[0].imageUrl, null);
  });
  await test("Ohne passenden Vermerk bleiben nur Überschrift, Datum und Link", async () => {
    const faelle = { ohne: { lizenz: "" }, leer: { lizenz: '<div id="lizenz"><p>&nbsp;</p></div>' },
      enger: { lizenz: vermerk("https://creativecommons.org/licenses/by-nc-sa/4.0/deed.de", "CC BY-NC-SA 4.0") },
      "nur-link-enger": { lizenz: vermerk("https://creativecommons.org/licenses/by-nc-sa/4.0/deed.de") },
      widerspruch: { lizenz: vermerk() + vermerk("https://creativecommons.org/licenses/by-nd/4.0/deed.de", "CC BY-ND 4.0") },
      nachdruck: { koerper: "<p>Nachdruck mit freundlicher Genehmigung des Beispielverlags.</p>" },
      "ohne-autoren": { autoren: [] }, "andere-seite": { canonical: "https://iab-forum.de/ganz-anderer-beitrag/" } };
    for (const [name, fall] of Object.entries(faelle)) {
      const { items } = await lauf({ [FEED]: feed([[zwei, "Beispiel ohne Vermerk"]]), [zwei]: seite(zwei, fall) });
      const row = D.toRawDocumentRow(items[0]);
      A.equal(row.title, "Beispiel ohne Vermerk", name); A.equal(row.summary, null, name);
      A.equal(row.raw.parlamentsdatenHerkunft.scope, "title_link_metadata", name);
      A(!JSON.stringify([row, items[0]]).includes("Beispielbetriebe ist"), name);
    }
    // Ein leeres Feld neben dem gültigen Vermerk kommt auf der echten Seite vor und schadet nicht.
    A(I.original(eins, seite(eins, { lizenz: '<div id="lizenz"><p>&nbsp;</p></div>' + vermerk() })));
  });
  await test("Unbekanntes Seitenformat liefert keinen erfundenen Text", async () => {
    const { items } = await lauf({ [FEED]: feed([[eins, "Beispielbetriebe wachsen"]]), [eins]: "<html><body><p>Neues Layout</p></body></html>" });
    A.equal(D.toRawDocumentRow(items[0]).summary, null);
  });
  await test("Langer Text endet mit einem ganzen Satz", () => {
    // 01.01.2027: „&sect;“ stand als Zeichencode im Text der echten Artikelseite.
    const recht = I.original(eins, seite(eins, { koerper: "<p>Die erfundene Regel nach &sect;&nbsp;16e SGB&nbsp;II gilt ab 10&nbsp;&euro; f&uuml;r alle&hellip; &lt;b&gt; bleibt Text.</p>" }));
    A(recht.content.includes("nach § 16e SGB II gilt ab 10 € für alle… &lt;b&gt; bleibt Text."), recht.content);
    const o = I.original(eins, seite(eins, { koerper: `<p>${"Dieser erfundene Satz füllt den Beitrag für die Prüfung der Länge. ".repeat(40)}</p>` }));
    A(o.content.length <= 1200 && o.content.length > 900 && o.content.endsWith("."));
  });
  await test("Fällt ein Beitrag aus, bleiben die anderen; der nächste Lauf holt ihn nach", async () => {
    const warn = console.warn, zeilen = []; console.warn = z => zeilen.push(z);
    try {
      const f = feed([[eins, "Beispielbetriebe wachsen"], [zwei, "Beispiel zwei"]]);
      for (const ausfall of [new Error("HTTP 503"), { status: 503, finalUrl: zwei, body: "" }, { status: 200, finalUrl: eins, body: seite(eins) }])
        A.deepEqual((await lauf({ [FEED]: f, [eins]: seite(eins), [zwei]: ausfall })).items.map(i => i.url), [eins]);
      A.equal(zeilen.length, 3); A.match(zeilen[0], /1 von 2 Beiträgen nicht abrufbar/);
      A.equal((await lauf({ [FEED]: f, [eins]: seite(eins), [zwei]: seite(zwei) })).items.length, 2);
      await A.rejects(lauf({ [FEED]: f, [eins]: new Error("HTTP 503"), [zwei]: new Error("HTTP 503") }), /503/);
    } finally { console.warn = warn; }
  });
  await test("Ausfall, leerer Feed und fremdes Format des Feeds", async () => {
    await A.rejects(lauf({ [FEED]: new Error("HTTP 500") }), /HTTP 500/);
    A.deepEqual((await lauf({ [FEED]: feed([]) })).items, []);
    await A.rejects(lauf({ [FEED]: "<html><body>Wartung</body></html>" }), /Ungültige RSS-Antwort/);
    await A.rejects(lauf({ [FEED]: feed([["https://anderer-anbieter.example/x-y/", "Fremd"]]) }), /artikeladressen-unbekannt/);
  });
  await test("Nur die feste Feedadresse wird abgerufen, und die Rechteliste nennt den Beleg", async () => {
    await A.rejects(lauf({}, { ...quelle(), url: "https://iab-forum.de/category/x/feed/" }), /feedidentitaet/);
    A.equal(Q.recht(FEED).nutzung, "frei"); A.match(Q.recht(FEED).grund, /CC BY-SA 4\.0/); A.equal(Q.quelleGesperrt(quelle()), null);
    A.equal(Q.recht("https://iab-forum.de.angreifer.example.net.evil/").nutzung, "nein");
    // Frei sind nur der Feed und einzelne Beitragsseiten. Alles andere auf demselben Host bleibt gesperrt.
    for (const frei of ["https://iab-forum.de/ein-beitrag-zum-arbeitsmarkt/", "https://iab-forum.de/en/an-article-on-labour/", "https://www.iab-forum.de/feed/"]) {
      A.equal(Q.recht(frei).nutzung, "frei", frei); Q.pruefeAbruf(frei, { artikelseite: true });
    }
    for (const gesperrt of ["https://iab-forum.de/", "https://iab-forum.de/category/arbeitsmarkt/feed/", "https://iab-forum.de/feed/?paged=2", "https://iab-forum.de/wp-json/wp/v2/posts",
      "https://iab-forum.de/wp-content/uploads/2026/12/bericht.pdf", "https://iab-forum.de/ein-beitrag-zum-arbeitsmarkt/?s=x", "https://iab-forum.de/tag/ein-thema/", "https://daten.iab-forum.de/feed/"]) {
      A.equal(Q.recht(gesperrt).nutzung, "nein", gesperrt); A.throws(() => Q.pruefeAbruf(gesperrt, { artikelseite: true }), gesperrt);
    }
  });
  await test("Veränderter Text, Titel oder Autor verliert die Herkunft und wird nicht gespeichert", async () => {
    const { items: [item] } = await lauf({ [FEED]: feed([[eins, "Beispielbetriebe wachsen"]]), [eins]: seite(eins) });
    const row = D.toRawDocumentRow(item);
    A(H.leseHerkunft(row));
    for (const falsch of [{ summary: "Ein anderer Text, der nicht aus dem Beitrag stammt." }, { title: "Anderer Titel" }, { url: zwei }, { source_id: "andere" },
      { raw: { ...row.raw, parlamentsdatenHerkunft: { ...row.raw.parlamentsdatenHerkunft, autoren: ["Fremd Person"] } } }])
      A.equal(H.leseHerkunft({ ...row, ...falsch }), null);
    A.throws(() => D.toRawDocumentRow({ ...item, title: "Anderer Titel" }), /herkunft/);
  });
  await test("Die Oberfläche nennt Autoren, Lizenz, Änderung und die Auflage für Zusammenfassungen", async () => {
    const { items } = await lauf({ [FEED]: feed([[eins, "Beispielbetriebe wachsen"], [zwei, "Beispiel ohne Vermerk"]]), [eins]: seite(eins), [zwei]: seite(zwei, { lizenz: "" }) });
    const rows = items.map(D.toRawDocumentRow), code = fs.readFileSync(path.join(__dirname, "parlamentsdaten-quellen-ui-test.js"), "utf8");
    const start = code.indexOf("function loadClient("), ende = code.indexOf("\n}", start) + 2;
    A(start > 0 && ende > start);
    const api = vm.runInNewContext(code.slice(start, ende) + "\nloadClient()", { root: path.resolve(__dirname, ".."), fs, vm, assert: A, console, path, URL, URLSearchParams, Intl, Date });
    const zeige = (row, url = row.url) => { const { sourceNotice } = H.quellenhinweisFelder(row, url); return [sourceNotice, api.renderSourceNotice({ sourceId: I.ID, url, sourceNotice }, url)]; };
    for (const url of [rows[0].url, rows[0].canonical_url]) {
      const [notice, html] = zeige(rows[0], url);
      A.match(html, /Mara Beispiel, Jan Muster: „Beispielbetriebe wachsen“, IAB-Forum\. Lizenz: CC BY-SA 4\.0\./);
      A.match(html, /Zusammenfassungen von Helmut sind Bearbeitungen und stehen ebenfalls unter CC BY-SA 4\.0/);
      A(html.includes(`href="${LIZENZ}"`) && html.includes(`href="${eins}"`));
      for (const falsch of [{ licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/" }, { originalUrl: "https://angreifer.example/x-y/" }, { changes: "" }, { scope: "x" }])
        A.equal(api.renderSourceNotice({ sourceId: I.ID, url, sourceNotice: { ...notice, ...falsch } }, url), "");
    }
    const [, ohne] = zeige(rows[1]);
    A.match(ohne, /Nur Überschrift und Link übernommen/); A(!ohne.includes("creativecommons"));
  });
  await test("Im Katalog vorbereitet, durch die Migration mit denselben Werten aktiv", () => {
    const modell = buildFullModel(), weg = modell.retrievalPaths.find(p => p.id === I.PATH_ID), verlag = modell.publishers.find(p => p.id === weg.publisher_id);
    A.deepEqual([weg.status, weg.activation_mode], ["paused", "manual"]);
    A.deepEqual(modell.packagePaths.filter(p => p.retrieval_path_id === weg.id).map(p => p.package_id), ["pkg-arbeit-und-soziales"]);
    const sql = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261231150000_iab_forum_quelle.sql"), "utf8");
    for (const wert of [weg.id, weg.legacy_source_id, weg.url, weg.parser, verlag.id, verlag.canonical_domain, verlag.publisher_type, verlag.evidence_role]) A(sql.includes(`'${wert}'`), wert);
    const aktiv = { ...weg, status: "needs_review", activation_mode: "auto" };
    A.equal(I.katalogFreigegeben(aktiv, "arbeit-und-soziales"), true); A.equal(I.katalogFreigegeben(weg, "arbeit-und-soziales"), false);
    const plan = M.buildRelationalCrawlPlan({ ...modell, retrievalPaths: modell.retrievalPaths.map(p => p.id === weg.id ? { ...aktiv, activation_mode: "always_on" } : p), profiles: [], legacySources: v1Sources, env: {} });
    A(plan.aktiv.some(p => p.id === weg.id));
    A.equal(require("../lib/helmut/source-demand").berichtsquelleAmMorgen?.(quelle()) ?? true, true);
  });
  console.log(`${n}/${n} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
