"use strict";
// DIW Wochenbericht: Rubrikfilter, Lizenzvermerk je Beitrag, Adressen, Herkunft, sichtbarer Hinweis, Ausfälle. Alle Seiten sind erfunden, kein Netz.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), https = require("node:https");
const { EventEmitter } = require("node:events"), { PassThrough } = require("node:stream");
const I = require("../lib/helmut/quellen-diw-wochenbericht"), C = require("../lib/helmut/crawler"), D = require("../lib/helmut/dedup");
const H = require("../lib/helmut/quellen-hinweis"), Q = require("../lib/helmut/quellenrechte"), M = require("../lib/helmut/quellenarchitektur/source-mode");
const { buildFullModel } = require("../lib/helmut/quellenarchitektur"), { v1Sources } = require("../lib/helmut/sources");
const LIZENZ = "https://creativecommons.org/licenses/by/4.0/", BASIS = "https://www.diw.de", FEED = I.QUELLE.url;
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("PASS " + name); };

const pfad = (nummer, heft = "2026_52_1", kurz = "beispielmieten_steigen_weiter", rubrik = "wochenberichte") => `/de/diw_01.c.${nummer}.de/publikationen/${rubrik}/${heft}/${kurz}.html`;
const eins = BASIS + pfad(9000001), zwei = BASIS + pfad(9000002, "2026_51_4", "beispielschulden__kommentar");
const vermerk = (link = LIZENZ, satz = "Die Publikation ist gemäß der Creative-Commons-Lizenz CC-BY-4.0 nachnutzbar:") =>
  `${satz} <a class="library_info_link" href="${link}">${link}</a>`;
const TEXT = "Die Beispielmieten sind im Jahr 2026 nach einer erfundenen Auswertung um drei Prozent gestiegen.";
const abschnitt = (inhalt, klasse = "text_block") => `<section class="${klasse}"><div class="container"><div class="col-12">${inhalt}</div></div></section>`;
const zusammenfassung = abschnitt(`<div id="abstract"><h3>Abstract</h3><p>${TEXT} Der Neubau reicht in diesem erfundenen Beispiel nicht aus, um die Nachfrage zu decken.</p></div>`, "text_block collapsible");
const seite = (url, { titel = "Beispielmieten steigen weiter", heft = "DIW Wochenbericht 52/53 / 2026, S. 859-869", namen = '<a class="info_link" href="/de/x.html">Mara A. Beispiel</a>, Jan Muster-Probe',
  lizenz = vermerk(), koerper = zusammenfassung, og = url, kopf = "" } = {}) => `<!-- Vorlage --><!doctype html><html><head><meta property="og:url" content="${og}">${kopf}</head><body>
  <header><h1 class="header_text">${titel}</h1></header>
  <div class="info_block" id="ab_1"><div class="col"><p>
    <p>${heft}</p> <p><p>${namen}</p></p> <p><p><a class="info_download text_btn" href="/documents/x.pdf"><i>get_app</i>Download</a> (PDF 0.96 MB)</p></p> </p></div></div>
  ${abschnitt(`<ul><li>Stichpunkt</li></ul><div class="row text_block_img"><p>FREMDE_BILDUNTERSCHRIFT, die nicht übernommen werden darf und lang genug für einen Absatz ist.</p></div>
    <blockquote><p>FREMDES_ZITAT, das nicht übernommen werden darf und ebenfalls lang genug für einen Absatz ist.</p></blockquote>`)}
  ${koerper}${abschnitt("<p>KASTENTEXT mit fremder Datenquelle, der nicht übernommen werden darf und lang genug für einen Absatz ist.</p>", "text_block collapsible")}
  <section class="keywords"><p>Themen: Wohnen</p></section>
  <section class="library_info"><p>DOI: <a href="https://doi.org/10.0000/beispiel">https://doi.org/10.0000/beispiel</a><br>${lizenz}</p></section></body></html>`;
const kommentar = { titel: "Beispielschulden? Kommentar", heft: "DIW Wochenbericht 51 / 2026, S. 856", namen: "Kim Vorlage",
  koerper: abschnitt("<p>Die erfundene Zentralbank hebt in diesem Beispiel die Zinsen an und erklärt ihre Entscheidung ausführlich.</p><p>Ein zweiter Absatz ergänzt den ersten Gedanken um eine weitere erfundene Aussage.</p>") };

// Aufbau wie im echten Feed: relative Adressen, Rubrik in category, Kommentare ohne Zusammenfassung.
const feed = eintraege => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" ><channel><title>Publikationen des DIW Berlin</title>${eintraege.map(([link, titel, rubrik = "DIW Wochenbericht", mehr = ""]) =>
  `<item><title>${titel}</title><link>${link}</link><category>${rubrik}</category>${mehr}<description><![CDATA[Zusammenfassung: FEEDTEXT darf nicht übernommen werden.<br />]]></description>
  <author>Feed Autorin</author><pubDate>Tue, 22 Dec 2026 09:00:00 +0200</pubDate></item>`).join("")}</channel></rss>`;
const zweiFeed = feed([[pfad(9000001), "Beispielmieten steigen weiter"], [zwei.slice(BASIS.length), "Beispielschulden?: Kommentar"]]);

const quelle = () => M.toCrawlerSource({ id: I.PATH_ID, legacy_source_id: I.ID, publisher_id: "publisher-diw.de", method: "rss", parser: "rss-regex",
  url: FEED, name: "DIW Wochenbericht", status: "needs_review", activation_mode: "auto", max_items: 10 }, new Map(v1Sources.map(s => [s.id, s])));
async function lauf(antworten, q = quelle(), mehr = {}) {
  const abrufe = [], items = await C.crawlSource(q, { ...mehr, fetchUrl: async (url, _tiefe, o = {}) => {
    Q.pruefeAbruf(url, { artikelseite: Boolean(o.allowedHost) }); abrufe.push(url);
    const a = antworten[url];
    if (a instanceof Error) throw a;
    if (a === undefined) throw new Error("unerwarteter Abruf " + url);
    return typeof a === "string" ? { status: 200, statusCode: 200, finalUrl: url, headers: {}, body: a } : a;
  } });
  return { abrufe, items };
}
async function leise(fn) {
  const warn = console.warn, zeilen = []; console.warn = z => zeilen.push(z);
  try { await fn(zeilen); } finally { console.warn = warn; }
}

// Der echte Abrufweg mit nachgestelltem Netz und einer Uhr, die nur durch Warten und Antworten weiterläuft.
const DAUER = 1500;
let uhr = Date.parse("2026-12-23T06:00:00Z");
async function netz(seiten, fn) {
  const get = https.get, abrufe = []; let laufend = 0;
  uhr += 60000; // Der letzte Abruf des vorigen Falls liegt lange zurück.
  https.get = (url, _optionen, fertig) => {
    const req = new EventEmitter(); req.destroy = () => {}; req.setTimeout = () => req;
    A.equal(laufend++, 0, "nie zwei Abrufe zugleich"); const abruf = { url: String(url), start: uhr }; abrufe.push(abruf);
    setImmediate(() => { uhr += DAUER; abruf.ende = uhr; laufend--;
      const a = seiten[url] ?? { status: 404 }, res = new PassThrough(); res.statusCode = a.status || 200;
      res.headers = { "content-type": "text/html", ...(a.location ? { location: a.location } : {}) };
      fertig(res); res.complete = true; res.end(typeof a === "string" ? a : ""); });
    return req;
  };
  try { await fn({ abrufe, deps: { env: {}, now: () => uhr, sleep: async ms => { uhr += ms; } } }); } finally { https.get = get; }
}
// Speicher und Warteschlange des Quellenauftrags im Kleinen. `vor` übernimmt die Ablage eines früheren Tages.
async function mitStore(fn) {
  const alt = [process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY];
  process.env.SUPABASE_URL = "http://127.0.0.1:55321"; process.env.SUPABASE_SERVICE_ROLE_KEY = "local-only-fake";
  try { return await fn(); } finally { ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].forEach((k, i) => { if (alt[i] === undefined) delete process.env[k]; else process.env[k] = alt[i]; }); }
}
function auftragswelt(vor = null) {
  const P = require("../lib/helmut/scalable-pipeline"), R = require("../lib/helmut/roh-quellenstaende"), { randomUUID } = require("node:crypto");
  const S = require("../lib/helmut/quellen-abrufstand"), ablage = vor ? vor.ablage : new Map(), jobs = vor ? vor.jobs : new Map();
  const auftrag = { id: randomUUID(), job_type: "source_fetch", tenant_id: null, attempts: 1, max_attempts: 5, first_due_at: new Date(uhr).toISOString(),
    freshness_window: new Date(uhr).toISOString().slice(0, 10) + "T00Z", payload: { art: "geteilt", quelle: quelle() } };
  const w = { ablage, jobs, auftrag, quittungen: [], vertagt: [] };
  const deps = { env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" }, now: () => uhr, handler: P.HANDLER, hardeningConfig: () => ({ enabled: false }),
    klassen: { belege: async () => ({ erlaubt: true, slot: "offline" }), gebeFrei: async () => {} },
    quellenbelegSpeicher: () => ({ lesen: async () => null, sichern: async (_a, ergebnis) => { w.quittungen.push({ ergebnis }); } }),
    crawlAllSources: (quellen, o) => C.crawlAllSources(quellen, { ...o, sleep: async ms => { uhr += ms; } }),
    leseQuellenbeitraege: async (q, urls) => { A.equal(q.id, I.ID); return [...ablage.values()].filter(r => urls.includes(r.url)); },
    persistRohdokumente: async items => { const rows = items.map(D.toRawDocumentRow), neuIds = rows.filter(r => !ablage.has(r.id)).map(r => r.id);
      for (const r of rows) if (!ablage.has(r.id)) ablage.set(r.id, r);
      return { ok: true, neuIds, bestaetigteIds: rows.map(r => r.id), quellenstaende: Object.fromEntries(rows.map(r => [r.id, R.standHash(ablage.get(r.id))])) }; },
    ladeRohdokumentStaende: async ([id]) => [ablage.get(id)],
    enqueue: async job => { const neu = !jobs.has(job.idempotencyKey); if (neu) jobs.set(job.idempotencyKey, randomUUID()); return { verfuegbar: true, neu, id: jobs.get(job.idempotencyKey) }; },
    fortschritt: async o => { A.equal(o.jobType, "source_fetch"); A.deepEqual(o.vorher, auftrag.payload); A(S.uebergangGueltig(o.vorher, o.payload)); auftrag.payload = structuredClone(o.payload); return { verfuegbar: true, uebernommen: true }; },
    zurueckstellen: async o => { w.vertagt.push(o); A(o.delayMs >= 20000); return { verfuegbar: true, uebernommen: true, neueFaelligkeit: new Date(uhr + o.delayMs).toISOString() }; },
    finish: async o => { w.fehler = o.error; A(o.ok || o.retryDelayMs >= 20000); return { verfuegbar: true, uebernommen: true, neuerStatus: o.ok ? "erledigt" : "wartend" }; } };
  w.lauf = restzeitMs => P.fuehreAuftragAus({ auftrag, besitzer: "w", restzeitMs, leaseMs: 300000, deps });
  return w;
}
const abstandGeprueft = abrufe => abrufe.slice(1).forEach((a, i) => A(a.start - abrufe[i].ende >= 20000, `${a.url}: ${a.start - abrufe[i].ende} ms`));

(async () => {
  await test("Beitrag mit Vermerk kommt mit Zusammenfassung, Autoren, Heft und Lizenz an, die relative Adresse wird ergänzt", async () => {
    const { items, abrufe } = await lauf({ [FEED]: zweiFeed, [eins]: seite(eins), [zwei]: seite(zwei, kommentar) });
    A.deepEqual(abrufe, [FEED, eins, zwei]); A.equal(items.length, 2);
    const [row, zweite] = items.map(D.toRawDocumentRow);
    A.equal(row.summary, `${TEXT} Der Neubau reicht in diesem erfundenen Beispiel nicht aus, um die Nachfrage zu decken.`);
    A.equal(row.source_id, I.ID); A.equal(row.url, eins); A.equal(row.published_at, "2026-12-22T07:00:00.000Z");
    const m = row.raw.parlamentsdatenHerkunft;
    A.deepEqual([m.autoren, m.heft, m.licenseUrl], [["Mara A. Beispiel", "Jan Muster-Probe"], "DIW Wochenbericht 52/53 / 2026, S. 859-869", LIZENZ]);
    // Ein Kommentar hat keine Zusammenfassung. Dann zählt der Anfang des Beitrags.
    A.match(zweite.summary, /^Die erfundene Zentralbank .* Aussage\.$/); A.equal(zweite.title, "Beispielschulden? Kommentar");
    A(!/FREMD|KASTENTEXT|FEEDTEXT|Feed Autorin|Download/.test(JSON.stringify([row, zweite, items])));
    A(items.every(i => i.imageUrl === null));
  });
  await test("Der echte Abrufweg nimmt Feed und Beitragsseite an und hält zwischen allen Abrufen 20 Sekunden Abstand", async () => {
    const seiten = { [FEED]: zweiFeed, [eins]: seite(eins), [zwei]: seite(zwei, kommentar), [BASIS + "/robots.txt"]: "User-agent: *" };
    await netz(seiten, async ({ abrufe, deps }) => {
      A.equal((await C.crawlSource(quelle(), deps)).length, 2);
      A.deepEqual(abrufe.map(a => a.url), [FEED, eins, zwei]); abstandGeprueft(abrufe);
      // Der Abstand gilt für den Host, also auch für einen zweiten Lauf, einen anderen Leser und gleichzeitige Aufrufe.
      await Promise.all([C.crawlSource(quelle(), deps), C.fetchUrl("https://www.diw.de/robots.txt", 0, deps)]);
      A.equal(abrufe.length, 7); abstandGeprueft(abrufe);
      // Ohne diesen Anbieter keine Wartezeit.
      const vorher = uhr; seiten["https://iab-forum.de/feed/"] = zweiFeed;
      await C.fetchUrl("https://iab-forum.de/feed/", 0, deps); A.equal(uhr - vorher, DAUER);
      // Eine Weiterleitung wäre ein zweiter Abruf ohne Abstand.
      seiten[eins] = { status: 302, location: zwei };
      await A.rejects(C.fetchUrl(eins, 0, deps), /abrufabstand-weiterleitung/); A.equal(abrufe.at(-1).url, eins);
    });
    A.deepEqual(Q.abrufabstand("https://diw.de/x"), { host: "diw.de", ms: 20000 }); A.equal(Q.abrufabstand("https://iab-forum.de/feed/"), null);
    A.equal(Q.abrufabstand("https://nichtdiw.de/"), null);
  });
  await test("Das Warten auf den Abstand endet mit dem Abbruch des Auftrags", async () => {
    await netz({ [FEED]: zweiFeed }, async ({ abrufe }) => {
      const signal = AbortSignal.timeout(20), start = Date.now(), deps = { env: {}, abbruchSignal: signal };
      await C.fetchUrl(FEED, 0, { env: {}, now: () => uhr, sleep: async ms => { uhr += ms; } });
      await A.rejects(C.fetchUrl(FEED, 0, deps)); A.equal(abrufe.length, 1); A(Date.now() - start < 5000);
    });
  });
  await test("Nur die Rubrik „DIW Wochenbericht“ mit passender Adresse wird abgerufen", async () => {
    const fremd = [[pfad(9000003, "2026_0132", "beispiel", "diw_aktuell"), "Aktuell", "DIW aktuell"], [pfad(9000004, "2026_1719", "beispiel", "soepsurveypapers"), "SOEP", "SOEP Survey Papers"],
      [pfad(9000005), "Falsche Rubrik", "Zeitungs- und Blogbeiträge"], [pfad(9000006), "Zwei Rubriken", "DIW Wochenbericht", "<category>DIW aktuell</category>"],
      [pfad(9000007, "2026_0132", "beispiel", "diw_aktuell"), "Falsche Adresse"], ["https://www.diw.de.fremd.example" + pfad(9000008), "Fremder Host"],
      [pfad(9000009, "2026_52_1", "../../../suche"), "Verzeichniswechsel"]];
    const { abrufe, items } = await lauf({ [FEED]: feed([...fremd, [pfad(9000001), "Beispielmieten steigen weiter"]]), [eins]: seite(eins) });
    A.deepEqual(abrufe, [FEED, eins]); A.equal(items.length, 1);
    await A.rejects(lauf({ [FEED]: feed(fremd) }), /diw-wochenbericht-artikeladressen-unbekannt/);
  });
  await test("Andere Rubriken am Anfang verdrängen keinen Beitrag, und nach allen Läufen sind es genau die zehn neuesten", async () => {
    const viele = [...Array(20)].map((_, i) => [pfad(8000000 + i, "2026_0001", "x", "diw_aktuell"), "Aktuell", "DIW aktuell"]);
    const berichte = [...Array(12)].map((_, i) => [pfad(9100000 + i), "Bericht " + i]);
    const antworten = { [FEED]: feed([...viele, ...berichte]), ...Object.fromEntries(berichte.map(([p]) => [BASIS + p, seite(BASIS + p)])) };
    const ablage = [], alle = [];
    for (let l = 0; l < 6; l++) await leise(async () => {
      const { abrufe, items } = await lauf(antworten, quelle(), { leseQuellenbeitraege: async () => ablage });
      A.equal(abrufe.shift(), FEED); A.equal(abrufe.length, l < 5 ? I.JE_LAUF : 0); alle.push(...abrufe);
      if (l < 5) ablage.push(...items.map(D.toRawDocumentRow));
      // Zuletzt kommt alles aus der Ablage, mit denselben Kennungen wie beim ersten Abruf.
      else A.deepEqual(new Set(items.map(i => D.toRawDocumentRow(i).id)), new Set(ablage.map(r => r.id)));
    });
    A.deepEqual(alle, berichte.slice(0, 10).map(([p]) => BASIS + p));
  });
  await test("Ohne eindeutigen Vermerk wird der Beitrag ganz ausgelassen", async () => {
    const faelle = { fehlt: { lizenz: "" }, "nur Satz ohne Link": { lizenz: `Die Publikation ist gemäß der Creative-Commons-Lizenz CC-BY-4.0 nachnutzbar: ${LIZENZ}` },
      enger: { lizenz: vermerk("https://creativecommons.org/licenses/by-nc/4.0/") }, "anderer Satz": { lizenz: vermerk(LIZENZ, "Nicht nachnutzbar:") },
      Einschränkung: { lizenz: vermerk() + " Ausgenommen sind die Texte." }, "zweite Lizenz im Text": { koerper: zusammenfassung + abschnitt('<p><a href="https://creativecommons.org/licenses/by-nd/4.0/">Kasten</a></p>') },
      "Vermerk nur im Beitrag": { lizenz: "", koerper: zusammenfassung + abschnitt(`<p>${vermerk()}</p>`) }, "Vermerk nur im Kommentar": { lizenz: `<!-- ${vermerk()} -->` },
      "fremde Rechte": { koerper: abschnitt("<p>Dieser Beitrag erscheint hier mit freundlicher Genehmigung des erfundenen Beispielverlags aus Musterstadt.</p>") },
      "andere Seite": { og: zwei }, "ohne Autoren": { namen: '<a class="info_download" href="/x.pdf">Download</a> (PDF 1 MB)' }, "anderes Heft": { heft: "DIW Wochenbericht 51 / 2026, S. 1-2" },
      "andere Reihe": { heft: "DIW aktuell 52 / 2026" }, gesperrt: { kopf: '<meta name="robots" content="noindex">' } };
    for (const [name, fall] of Object.entries(faelle)) await leise(async zeilen => {
      A.equal(I.original(eins, seite(eins, fall)), null, name);
      const { items } = await lauf({ [FEED]: zweiFeed, [eins]: seite(eins, fall), [zwei]: seite(zwei, kommentar) });
      A.deepEqual(items.map(i => i.url), [zwei], name); A.match(zeilen[0], /1 von 2 Beiträgen ohne bestätigten Lizenzvermerk ausgelassen/, name);
    });
    await leise(() => A.rejects(lauf({ [FEED]: zweiFeed, [eins]: seite(eins, { lizenz: "" }), [zwei]: "<html><body>Neues Layout</body></html>" }), /lizenzvermerk-unbestaetigt/));
  });
  await test("Langer Text endet mit einem ganzen Satz", () => {
    const o = I.original(eins, seite(eins, { koerper: abschnitt(`<p>${"Dieser erfundene Satz füllt den Beitrag für die Prüfung der Länge. ".repeat(40)}</p>`) }));
    A(o.content.length <= 1200 && o.content.length > 900 && o.content.endsWith("."));
  });
  await test("Ausfälle bleiben sichtbar, ein leerer Feed ist keiner", async () => {
    await leise(async zeilen => {
      for (const ausfall of [new Error("HTTP 503"), { status: 503, finalUrl: zwei, body: "" }, { status: 200, finalUrl: eins, body: seite(eins) }])
        A.deepEqual((await lauf({ [FEED]: zweiFeed, [eins]: seite(eins), [zwei]: ausfall })).items.map(i => i.url), [eins]);
      A.equal(zeilen.length, 3); A.match(zeilen[0], /1 von 2 Beiträgen nicht abrufbar/);
      await A.rejects(lauf({ [FEED]: zweiFeed, [eins]: new Error("HTTP 503"), [zwei]: new Error("HTTP 503") }), /503/);
    });
    await A.rejects(lauf({ [FEED]: new Error("HTTP 500") }), /HTTP 500/);
    await A.rejects(lauf({ [FEED]: "<html><body>Wartung</body></html>" }), /Ungültige RSS-Antwort/);
    A.deepEqual((await lauf({ [FEED]: feed([]) })).items, []);
    await A.rejects(lauf({}, { ...quelle(), url: BASIS + "/de/rss_news.xml" }), /diw-wochenbericht-feedidentitaet/);
  });
  await test("Rechteliste: frei sind nur Feed und Beiträge des Wochenberichts, der Rest von diw.de ist ausdrücklich gesperrt", () => {
    A.match(Q.recht(FEED).grund, /CC BY 4\.0/); A.equal(Q.quelleGesperrt(quelle()), null);
    for (const frei of [FEED, eins, zwei, BASIS + pfad(9000010, "2026_40_2", "gasspeicher_im_winter_2026/27__beispiel")]) {
      A.equal(Q.recht(frei).nutzung, "frei", frei); Q.pruefeAbruf(frei, { artikelseite: true });
    }
    for (const gesperrt of [BASIS + "/", BASIS + "/de", BASIS + "/de/diw_01.c.9000020.de/beispiel_pressemitteilung.html", BASIS + pfad(9000021, "2026_0132", "beispiel", "diw_aktuell"),
      BASIS + pfad(9000022, "2026_1719", "beispiel", "soepsurveypapers"), BASIS + "/de/diw_01.c.620271.de/publikationen/soeppapers.html", BASIS + "/suche_soep", BASIS + "/suche?q=miete",
      BASIS + "/de/diw_01.c.623806.de/seiten/impressum.html", BASIS + "/documents/publikationen/73/diw_01.c.9000001.de/26-52-1.pdf", BASIS + pfad(9000023, "2026_52", "heft"), eins + "?pic=1", FEED + "?x=1",
      BASIS + "/de/rss_news.xml", BASIS + pfad(9000024).replace("/de/", "/en/"), eins.replace("beispielmieten", "%2e%2e%2fsuche"), "https://soep.diw.de/de/rss_publications.xml"]) {
      A.equal(Q.recht(gesperrt).nutzung, "nein", gesperrt); A.throws(() => Q.pruefeAbruf(gesperrt), gesperrt); A(Q.ausdruecklichGesperrt(gesperrt), gesperrt);
    }
    A.equal(Q.recht("https://www.diw.de.fremd.evil/de/rss_publications.xml").nutzung, "nein");
  });
  await test("Veränderter Text, Titel, Autor oder Heft verliert die Herkunft und wird nicht gespeichert", async () => {
    const { items: [item] } = await lauf({ [FEED]: feed([[pfad(9000001), "Beispielmieten steigen weiter"]]), [eins]: seite(eins) });
    const row = D.toRawDocumentRow(item), m = row.raw.parlamentsdatenHerkunft;
    A(H.leseHerkunft(row)); A(H.istNurFeedDokument(row));
    for (const falsch of [{ summary: "Ein anderer Text, der nicht aus dem Beitrag stammt." }, { title: "Anderer Titel" }, { url: zwei }, { source_id: "andere" },
      { raw: { ...row.raw, parlamentsdatenHerkunft: { ...m, autoren: ["Fremd Person"] } } }, { raw: { ...row.raw, parlamentsdatenHerkunft: { ...m, heft: "DIW Wochenbericht 52 / 2026" } } }])
      A.equal(H.leseHerkunft({ ...row, ...falsch }), null);
    A.throws(() => D.toRawDocumentRow({ ...item, title: "Anderer Titel" }), /herkunft/);
  });
  await test("Die Oberfläche nennt Autoren, Titel, Heft, DIW Berlin, Lizenz, Original und Änderung", async () => {
    const { items } = await lauf({ [FEED]: feed([[pfad(9000001), "Beispielmieten steigen weiter"]]), [eins]: seite(eins) });
    const row = D.toRawDocumentRow(items[0]), code = fs.readFileSync(path.join(__dirname, "parlamentsdaten-quellen-ui-test.js"), "utf8");
    const start = code.indexOf("function loadClient("), ende = code.indexOf("\n}", start) + 2;
    A(start > 0 && ende > start);
    const api = vm.runInNewContext(code.slice(start, ende) + "\nloadClient()", { root: path.resolve(__dirname, ".."), fs, vm, assert: A, console, path, URL, URLSearchParams, Intl, Date });
    A.equal(row.canonical_url, eins.replace("www.", ""));
    for (const url of [row.url, row.canonical_url]) {
      const { sourceNotice: notice } = H.quellenhinweisFelder(row, url), zeige = mehr => api.renderSourceNotice({ sourceId: I.ID, url, sourceNotice: { ...notice, ...mehr } }, url);
      A.match(zeige(), /Mara A\. Beispiel, Jan Muster-Probe: „Beispielmieten steigen weiter“, DIW Wochenbericht 52\/53 \/ 2026, S\. 859-869, DIW Berlin\. Lizenz: CC BY 4\.0\./);
      A.match(zeige(), /Gekürzter Auszug aus dem Beitrag\. Zusammenfassungen stammen von Helmut und nicht vom DIW Berlin\./);
      A(zeige().includes(`href="${LIZENZ}"`) && zeige().includes(`href="${eins}"`));
      for (const falsch of [{ licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/" }, { originalUrl: zwei }, { originalUrl: "https://angreifer.example/" }, { changes: "" }, { scope: "title_link_metadata" }])
        A.equal(zeige(falsch), "");
    }
  });
  await test("Teilausfall: Fallen alle Berichte aus und nur ein Kommentar kommt durch, ist der Abruf nicht gesund", async () => {
    await netz({ [FEED]: zweiFeed, [eins]: "<html><body>Neues Layout</body></html>", [zwei]: seite(zwei, kommentar) }, async () => leise(async () => {
      const w = auftragswelt(); A.equal((await w.lauf(80000)).ausgang, "erledigt"); A.equal(w.quittungen[0].ergebnis.art, "teilweise");
    }));
  });
  await test("Ein früher gelesener Beitrag, den die Ablage nicht bestätigt, macht den Abruf unvollständig", async () => {
    const adressen = [0, 1, 2].map(i => pfad(9300000 + i)), u = i => BASIS + adressen[i];
    await netz({ [FEED]: feed(adressen.map(p => [p, "Bericht"])), ...Object.fromEntries(adressen.map((_, i) => [u(i), seite(u(i))])) }, async ({ abrufe }) => leise(async () => {
      const w = auftragswelt(); A.equal((await w.lauf(80000)).ausgang, "zurueckgestellt");
      for (const [id, r] of w.ablage) if (r.url === u(0)) w.ablage.delete(id);
      uhr += 120000; A.equal((await w.lauf(80000)).ausgang, "erledigt");
      A.deepEqual(abrufe.map(a => a.url), [FEED, u(0), u(1), FEED, u(2)]); A.equal(w.quittungen[0].ergebnis.art, "teilweise");
    }));
  });
  await test("Quellenauftrag: jeder Lauf bleibt in Zeitgrenze und Abstand, holt den Rest später nach und verliert keinen Beitrag", async () => {
    const adressen = [...Array(10)].map((_, i) => pfad(9200000 + i, "2026_52_1", `bericht_${i}`)), u = i => BASIS + adressen[i];
    const seiten = { [FEED]: feed(adressen.map((p, i) => [p, "Bericht " + i])), ...Object.fromEntries(adressen.map((_, i) => [u(i), seite(u(i), { titel: "Bericht " + i })])) };
    // Der vierte Beitrag ist gestört, der siebte trägt keinen Vermerk. Beide dürfen die übrigen nicht aufhalten.
    seiten[u(3)] = { status: 503 }; seiten[u(6)] = seite(u(6), { lizenz: "" });
    await netz(seiten, async ({ abrufe }) => leise(async () => {
      const w = auftragswelt(), tag = [];
      for (let l = 1; l <= 5; l++) {
        const beginn = uhr, vorher = abrufe.length, { ausgang } = await w.lauf(80000);
        tag.push(ausgang); A(uhr - beginn <= 60000, `Lauf ${l}: ${uhr - beginn} ms`);
        A.equal(abrufe.length - vorher, 3); A.equal(w.auftrag.attempts, 1);
        // Solange Beiträge fehlen, gibt es keine Quittung.
        A.equal(w.quittungen.length, l < 5 ? 0 : 1);
        uhr += 30 * 60000;
      }
      A.deepEqual(tag, ["zurueckgestellt", "zurueckgestellt", "zurueckgestellt", "zurueckgestellt", "erledigt"]);
      abstandGeprueft(abrufe);
      const beitraege = abrufe.map(a => a.url).filter(url => url !== FEED);
      A.deepEqual(beitraege, adressen.map((_, i) => u(i)), "jeder Beitrag genau einmal");
      A.deepEqual(new Set([...w.ablage.values()].map(r => r.url)), new Set([0, 1, 2, 4, 5, 7, 8, 9].map(u)));
      A.equal(w.jobs.size, 8);
      // Teilausfall: Zwei frische Beiträge fehlen. Der Beleg nennt den Abruf unvollständig statt gesund.
      const [{ ergebnis }] = w.quittungen; A.equal(ergebnis.art, "teilweise"); A.equal(ergebnis.rohIds.length, 8);
      // Der nächste Auftrag: nur die zwei fehlenden werden noch einmal versucht.
      seiten[u(3)] = seite(u(3), { titel: "Bericht 3" });
      const w2 = auftragswelt(w), vorher = abrufe.length; A.equal((await w2.lauf(80000)).ausgang, "erledigt");
      A.deepEqual(abrufe.slice(vorher).map(a => a.url), [FEED, u(3), u(6)]); A.equal(w2.quittungen[0].ergebnis.rohIds.length, 9);
      // Ruhiger Tag: Der Beitrag ohne Vermerk ist älter als das Tagesfenster. Kein Fehlalarm.
      uhr += 4 * 86400000;
      const w3 = auftragswelt(w); A.equal((await w3.lauf(80000)).ausgang, "erledigt"); A.equal(w3.quittungen[0].ergebnis.art, "rohfassungen");
    }));
  });
  await test("Reicht die Zeit nicht für Feed und einen Beitrag, wird nichts abgerufen und kein Versuch verbraucht", async () => {
    await netz({ [FEED]: zweiFeed, [eins]: seite(eins), [zwei]: seite(zwei, kommentar) }, async ({ abrufe }) => leise(async () => {
      const w = auftragswelt();
      A.equal((await w.lauf(50000)).ausgang, "zurueckgestellt"); A.equal(abrufe.length, 0); A.equal(w.quittungen.length, 0);
      A.match(w.vertagt[0].grund, /abrufabstand-zeitfenster/);
      // Ein knapperes Fenster trägt einen Beitrag, der zweite folgt.
      A.equal((await w.lauf(65000)).ausgang, "zurueckgestellt"); A.deepEqual(abrufe.map(a => a.url), [FEED, eins]);
      uhr += 120000; A.equal((await w.lauf(65000)).ausgang, "erledigt"); A.deepEqual(abrufe.slice(2).map(a => a.url), [FEED, zwei]);
      A.equal(w.quittungen[0].ergebnis.art, "rohfassungen"); A.equal(w.quittungen[0].ergebnis.rohIds.length, 2);
    }));
  });
  await test("Der Zwischenstand wird nur bedingt geschrieben und kann nichts anderes am Auftrag ändern", async () => {
    const S = require("../lib/helmut/quellen-abrufstand"), { jobQueueFortschritt } = require("../lib/helmut/storage");
    const vorher = { art: "geteilt", quelle: quelle(), abrufFortsetzung: S.erstelle({ [eins]: "uebernommen" }) };
    const neu = stand => ({ ...vorher, abrufFortsetzung: S.erstelle(stand) }), gut = neu({ [eins]: "uebernommen", [zwei]: "gescheitert" });
    A(S.uebergangGueltig(vorher, gut));
    for (const falsch of [neu({ [zwei]: "uebernommen" }), neu({ [eins]: "gescheitert" }), neu({ [eins]: "uebernommen", [BASIS + "/suche"]: "uebernommen" }),
      neu({ [eins]: "uebernommen", [zwei]: "egal" }), { ...gut, art: "person-aktuell" }, { ...gut, quelle: { ...quelle(), name: "Anders" } },
      { ...gut, abrufFortsetzung: { ...gut.abrufFortsetzung, hash: "0".repeat(64) } }]) A.equal(S.uebergangGueltig(vorher, falsch), false);
    const id = "00000000-0000-4000-8000-000000000001", schreibe = (payload, request) => mitStore(() => jobQueueFortschritt({ id, owner: "w", jobType: "source_fetch", vorher, payload }, { request }));
    const anfragen = [];
    A.equal((await schreibe(gut, async (url, o) => { anfragen.push([url, o.method]); return [{ id }]; })).uebernommen, true);
    A(anfragen[0][0].includes("payload->abrufFortsetzung->>hash=eq." + vorher.abrufFortsetzung.hash) && anfragen[0][0].includes("lease_owner=eq.w"));
    // Hat inzwischen jemand anderes geschrieben, trifft die Bedingung keine Zeile.
    A.equal((await schreibe(gut, async () => [])).uebernommen, false);
    // Verlorene Antwort: nur nachlesen, nie blind wiederholen.
    A.equal((await schreibe(gut, async (_url, o) => { if (o.method === "PATCH") throw Error("weg"); return [{ id, payload: gut }]; })).uebernommen, true);
    A.equal((await schreibe({ ...gut, art: "x" }, async () => A.fail("kein Schreibversuch"))).verfuegbar, false);
  });
  await test("Die Ablage wird mit Quelle und Adresse gefragt, ein Lesefehler bleibt ein Fehler, veränderte Zeilen zählen nicht", async () => {
    const { leseQuellenbeitraege } = require("../lib/helmut/storage"), { items } = await lauf({ [FEED]: zweiFeed, [eins]: seite(eins), [zwei]: seite(zwei, kommentar) });
    const row = D.toRawDocumentRow(items[0]), holen = globalThis.fetch, v3 = process.env.HELMUT_V3_STORE, anfragen = [];
    // So antwortet die Datenbank: Zeit mit Zonenangabe, Herkunft als eigenes Feld statt in raw.
    const zeile = { source_id: row.source_id, title: row.title, url: row.url, canonical_url: row.canonical_url, summary: row.summary,
      published_at: "2026-12-22T07:00:00+00:00", parlamentsdatenHerkunft: row.raw.parlamentsdatenHerkunft };
    let antwort = () => new Response(JSON.stringify([zeile]), { status: 200, headers: { "content-type": "application/json" } });
    globalThis.fetch = async url => { anfragen.push(decodeURIComponent(String(url))); return antwort(); };
    process.env.HELMUT_V3_STORE = "on";
    try {
      await mitStore(async () => {
        A.deepEqual(await leseQuellenbeitraege(quelle(), [eins, zwei]), [zeile]);
        A(anfragen.length === 1 && anfragen[0].includes(`source_id=eq.${I.ID}&url=in.("${eins}","${zwei}")`));
        antwort = () => new Response("kaputt", { status: 400 }); await A.rejects(leseQuellenbeitraege(quelle(), [eins]));
      });
    } finally { globalThis.fetch = holen; if (v3 === undefined) delete process.env.HELMUT_V3_STORE; else process.env.HELMUT_V3_STORE = v3; }
    const mit = async z => { const r = await lauf({ [FEED]: feed([[pfad(9000001), "Beispielmieten steigen weiter"]]), [eins]: seite(eins) }, quelle(), { leseQuellenbeitraege: async () => [z] });
      return [r.abrufe.length, D.toRawDocumentRow(r.items[0])]; };
    const [ohneAbruf, gelesen] = await mit(zeile); A.equal(ohneAbruf, 1);
    A.deepEqual({ ...gelesen, retrieved_at: 0 }, { ...row, retrieved_at: 0 });
    A.equal((await mit({ ...zeile, summary: "Verändert." }))[0], 2);
  });
  await test("Im Katalog vorbereitet, durch die Migration mit denselben Werten aktiv, Zuordnung nur über Themen und Pakete", () => {
    const modell = buildFullModel(), weg = modell.retrievalPaths.find(p => p.id === I.PATH_ID), verlag = modell.publishers.find(p => p.id === weg.publisher_id);
    A.deepEqual([weg.status, weg.activation_mode], ["paused", "manual"]);
    A.deepEqual(modell.packagePaths.filter(p => p.retrieval_path_id === weg.id).map(p => p.package_id), I.PAKETE.map(p => "pkg-" + p));
    const { resolveFachpakete } = require("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
    for (const thema of ["Soziales", "Rente", "Arbeitsmarkt", "Familie", "Wohnen", "Steuerpolitik", "Wirtschaftspolitik"]) A(resolveFachpakete({ focusTopics: [thema] }).some(p => I.PAKETE.includes(p)), thema);
    A(!resolveFachpakete({ focusTopics: ["Verteidigung"] }).some(p => I.PAKETE.includes(p)));
    const lies = name => fs.readFileSync(path.join(__dirname, "../supabase/migrations", name), "utf8"), NAME = "20261231190000_diw_wochenbericht_quelle.sql";
    const vor = lies(NAME), zurueck = lies("rollback_" + NAME);
    for (const wert of [weg.id, weg.legacy_source_id, weg.url, weg.parser, weg.name, verlag.id, verlag.canonical_domain, verlag.publisher_type, verlag.evidence_role])
      for (const sql of [vor, zurueck]) A(sql.includes(`'${wert}'`), wert);
    for (const p of I.PAKETE) A(vor.includes(`'pkg-${p}'`), p);
    A(!/source_packages/.test(zurueck));
    const aktiv = { ...weg, status: "needs_review", activation_mode: "auto" };
    for (const p of I.PAKETE) { A.equal(I.katalogFreigegeben(aktiv, p), true); A.equal(I.katalogFreigegeben(weg, p), false); }
    A.equal(I.katalogFreigegeben(aktiv, "fach-verteidigung"), false);
    const plan = M.buildRelationalCrawlPlan({ ...modell, retrievalPaths: modell.retrievalPaths.map(p => p.id === weg.id ? { ...aktiv, activation_mode: "always_on" } : p), profiles: [], legacySources: v1Sources, env: {} });
    A(plan.aktiv.some(p => p.id === weg.id));
    A.equal(require("../lib/helmut/source-demand").berichtsquelleAmMorgen(quelle()), true);
  });
  console.log(`${n}/${n} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
