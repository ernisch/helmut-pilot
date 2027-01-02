"use strict";
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const A = require("node:assert/strict"), Q = require("../lib/helmut/quellenrechte"), C = require("../lib/helmut/crawler");
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("PASS " + name); };
(async () => {
  await test("Gesperrte und ungeprüfte Anbieter werden vor dem Netz gestoppt", async () => {
    for (const url of ["https://news.google.com/rss/search?q=x", "https://www.bundestag.de/static/appdata/includes/rss/hib.rss",
      "https://www.tagesspiegel.de/feed.xml", "https://www.unbekannte-zeitung.de/feed", "https://www.spd.de/aktuelles/feed.rss", "kein-link"]) {
      A.throws(() => Q.pruefeAbruf(url), /quellenrechte-gesperrt/, url);
      await A.rejects(C.fetchUrl(url), /quellenrechte-gesperrt/, url);
    }
  });
  await test("Freigaben gelten nur für den genannten Host und Pfad", () => {
    A.equal(Q.recht("https://search.dip.bundestag.de/api/v1/vorgang").nutzung, "frei");
    A.equal(Q.recht("https://dserver.bundestag.de/btd/21/001/2100100.pdf").nutzung, "frei");
    A.equal(Q.recht("https://www.bundestag.de/ajax/filterlist/de/parlament/plenum/abstimmung/liste/462112-462112").nutzung, "frei");
    A.equal(Q.recht("https://www.bundestag.de/resource/blob/1012345/20261218_1.pdf").nutzung, "frei");
    A.equal(Q.recht("https://www.bundestag.de/resource/blob/1/tagesordnung.pdf").nutzung, "nein");
    A.equal(Q.recht("https://www.bundesregierung.de/service/opendata/breg-de/a.xml").nutzung, "frei");
    A.equal(Q.recht("https://www.bundesregierung.de/breg-de/aktuelles").nutzung, "titel");
    A.equal(Q.recht("https://pardok.parlament-berlin.de/x").nutzung, "frei");
    A.equal(Q.recht("https://www.parlament-berlin.de/rss/anfragen").nutzung, "nein");
    A.equal(Q.recht("https://edoc.rki.de/x").nutzung, "titel");
    A.equal(Q.recht("https://edoc.rki.de/server/oai/request?verb=ListRecords").nutzung, "titel");
    A.equal(Q.recht("https://reference-global.com/article/10.2478/wd-2026-0123").nutzung, "frei");
    A.equal(Q.recht("https://reference-global.com/journal/ANDERE").nutzung, "nein");
    for (const u of ["https://www.bundestag.de/ajax/filterlist/de/parlament/plenum/abstimmung/..%2f..%2fpresse/hib",
      "https://www.bundestag.de/ajax/filterlist/de/parlament/plenum/abstimmung/..;/hib", "ftp://www.destatis.de/a", "https://a:b@www.destatis.de/a"]) A.equal(Q.recht(u).nutzung, "nein", u);
    A.equal(Q.recht("https://www.bundesregierung.de/service/opendata/..%2f..%2faktuelles").nutzung, "titel");
    A.equal(Q.recht("https://destatis.de.angreifer.de/").nutzung, "nein");
    A.equal(Q.recht("https://nichtdestatis.de/").nutzung, "nein");
    A.equal(Q.recht("https://angreifer.de/bundesregierung.de/service/opendata/").nutzung, "nein");
  });
  await test("robots.txt ist nur bei Anbietern mit freien Inhalten lesbar", () => {
    A.equal(Q.recht("https://www.bundestag.de/robots.txt").nutzung, "frei");
    for (const u of ["https://news.google.com/robots.txt", "https://www.tagesspiegel.de/robots.txt",
      "https://www.bundestag.de/robots.txt?x=1", "https://fremd.bundestag.de/robots.txt"]) A.equal(Q.recht(u).nutzung, "nein", u);
  });
  await test("Testadressen sind im echten Betrieb gesperrt", () => {
    const alt = process.env.HELMUT_LOKALER_SCHUTZ;
    A.equal(Q.recht("https://fixture.example/a").nutzung, "frei");
    try { delete process.env.HELMUT_LOKALER_SCHUTZ;
      for (const url of ["https://fixture.example/a", "http://127.0.0.1/a", "http://localhost/a"]) A.equal(Q.recht(url).nutzung, "nein", url);
      process.env.HELMUT_LOKALER_SCHUTZ = alt; const node = process.env.NODE_ENV;
      try { process.env.NODE_ENV = "production"; A.equal(Q.recht("http://localhost/a").nutzung, "nein"); }
      finally { if (node === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = node; }
    } finally { process.env.HELMUT_LOKALER_SCHUTZ = alt; }
  });
  await test("Artikelseiten gibt es nur bei freier Lizenz", () => {
    Q.pruefeAbruf("https://www.destatis.de/DE/Presse/a.html", { artikelseite: true });
    A.throws(() => Q.pruefeAbruf("https://www.dji.de/politik/a.html", { artikelseite: true }), /quellenrechte-gesperrt/);
  });
  await test("Von Anbietern ohne Textfreigabe bleiben nur Überschrift, Datum und Link", async () => {
    const feed = "https://www.dji.de/news-rss.xml", link = "https://www.dji.de/beispiel-antrag-zur-rente";
    const xml = `<rss><channel><item><title>Beispielantrag zur Rente</title><link>${link}</link>`
      + `<description>Geschützter Einleitungstext des Instituts mit vielen Einzelheiten.</description>`
      + `<pubDate>${new Date(Date.now() - 3600000).toUTCString()}</pubDate></item></channel></rss>`;
    const abrufe = [];
    const { rawItems } = await C.crawlAllSources([{ id: "fixture-dji", name: "Beispielinstitut", type: "media", active: true,
      crawlMethod: "rss", url: "https://www.dji.de/", rssUrl: feed, rssUrls: [feed] }],
    { fetchUrl: async u => { abrufe.push(u); return { body: u === feed ? xml : "<html><p>Geschützter Einleitungstext</p></html>", headers: {}, statusCode: 200 }; } });
    A.equal(rawItems.length, 1);
    A.equal(rawItems[0].title, "Beispielantrag zur Rente"); A.equal(rawItems[0].url, link);
    A(!JSON.stringify(rawItems[0]).includes("Einleitungstext")); A.equal(rawItems[0].imageUrl, null);
    A.deepEqual(abrufe, [feed], "keine Artikelseite");
  });
  await test("Personenquellen, gemischte Feeds und fremde Links geben weder Text noch Bild noch Autor preis", async () => {
    const zeit = new Date(Date.now() - 3600000).toUTCString(), abrufe = [];
    const xml = link => `<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><item><title>Mara Beispiel zur Rente</title><link>${link}</link><dc:creator>Autorin Geheim</dc:creator>`
      + `<description>Geschützter Einleitungstext mit vielen Einzelheiten.</description><enclosure url="https://www.dji.de/b.jpg" type="image/jpeg" length="1"/><pubDate>${zeit}</pubDate></item></channel></rss>`;
    const lauf = async (quelle, link) => (await C.crawlAllSources([{ id: "fixture", name: "Beispielquelle", active: true, crawlMethod: "rss", ...quelle }],
      { fetchUrl: async u => { abrufe.push(u); return { body: /feed/.test(u) ? xml(link) : '<meta property="og:image" content="https://www.dji.de/bild.jpg">', headers: {}, statusCode: 200 }; } })).rawItems;
    const titel = "https://www.dji.de/feed.xml", frei = "https://fixture.example/feed.xml";
    for (const [q, link] of [[{ type: "person", queryTerms: ["Mara Beispiel"], url: titel, rssUrl: titel, rssUrls: [titel] }, "https://www.dji.de/a"],
      [{ type: "media", url: frei, rssUrl: frei, rssUrls: [frei, titel] }, "https://www.dji.de/a"], [{ type: "media", url: frei, rssUrl: frei, rssUrls: [frei] }, "https://www.dji.de/a"]]) {
      const items = await lauf(q, link); A(items.length >= 1);
      for (const x of items) { A(!/Einleitungstext|Geheim/.test(JSON.stringify(x))); A(!x.imageUrl); }
    }
    A(!abrufe.some(u => u.endsWith("/a")), "keine Artikelseite");
    A((await lauf({ type: "media", url: frei, rssUrl: frei, rssUrls: [frei] }, "https://fixture.example/a"))[0].content.includes("Einleitungstext"));
  });
  await test("rbb24 ist gesperrt, und fremde Feeds geben Texte gesperrter Anbieter nicht weiter", () => {
    const feed = "https://www.rbb24.de/politik/index.xml/feed=rss.xml", frei = "https://irights.info/feed";
    for (const url of [feed, "https://www.rbb24.de/berlin/index.xml/feed=rss.xml", "https://rbb24.de/", "https://www.rbb-online.de/", "https://www.inforadio.de/"]) {
      A.equal(Q.recht(url).nutzung, "nein", url); A.throws(() => Q.pruefeAbruf(url), /quellenrechte-gesperrt/, url);
      A(Q.ausdruecklichGesperrt(url), url + " erscheint auch nicht über GDELT");
      A.equal(Q.nurTitel({ rssUrl: frei }, url), true, url);
    }
    A.match(Q.quelleGesperrt({ id: "rbb24-politik", crawlMethod: "rss", rssUrl: feed, rssUrls: [feed] }), /quellenrechte-gesperrt: rbb24\.de/);
    A.equal(Q.nurTitel({ rssUrl: frei }, "https://irights.info/artikel/a"), false);
    // Ein Anbieter außerhalb der Liste ist ebenfalls nicht freigegeben. Eine Lizenz mit Vermerk gilt nur auf ihrem eigenen Weg.
    for (const url of ["https://www.unbekannte-zeitung.de/a", "https://iab-forum.de/ein-beispiel-beitrag/"]) A.equal(Q.nurTitel({ rssUrl: frei }, url), true, url);
  });
  await test("Die Regel für Verweise trifft weder eigene Beiträge noch DIP, Reden, IAB-Forum oder öffentliche Aufträge", () => {
    const iab = require("../lib/helmut/quellen-iab-forum"), auftraege = require("../lib/helmut/quellen-oeffentliche-auftraege"), dip = { id: "dip", crawlMethod: "dip", url: "https://search.dip.bundestag.de/api/v1" };
    const auftrag = "https://oeffentlichevergabe.de/ui/de/search/details?noticeId=00000000-0000-0000-0000-000000000000", beitrag = "https://iab-forum.de/ein-beispiel-beitrag/";
    A(auftraege.artikelUrl(auftrag)); A(iab.artikelUrl(beitrag));
    for (const [quelle, url] of [[iab.QUELLE, beitrag], [auftraege.quelle(75), auftrag], [dip, "https://dserver.bundestag.de/btd/21/001/2100100.pdf"],
      [dip, "https://dip.bundestag.de/aktivit%C3%A4t/-/1"], [{ url: "https://www.bundestag.de/parlament/plenum/abstimmung/liste" }, "https://www.bundestag.de/resource/blob/1012345/20261218_1.pdf"]])
      A.equal(Q.nurTitel(quelle, url), false, url);
    A.equal(Q.nurTitel(iab.QUELLE, "https://www.spd.de/a"), true);
    A.equal(Q.recht("https://iab-forum.de/feed/").nutzung, "frei"); A.equal(Q.recht("https://iab-forum.de/").nutzung, "nein");
    A.equal(Q.recht(auftraege.tagesadresse("2026-12-30")).nutzung, "frei");
  });
  await test("Gesperrte Katalogquellen sind aus und werden auch aus alten Aufträgen nicht abgerufen", async () => {
    const { v1Sources } = require("../lib/helmut/sources"), P = require("../lib/helmut/scalable-pipeline");
    for (const s of v1Sources) {
      const verboten = [s.rssUrl, ...(s.rssUrls || [])].filter(Boolean).some(u => Q.recht(u).nutzung === "nein");
      if (verboten) A(s.active === false && s.rechtePause === true, s.id);
    }
    A(!v1Sources.some(s => s.active && /news\.google/.test(JSON.stringify(s))));
    const quelle = v1Sources.find(s => s.id === "bundestag");
    const r = await P.HANDLER.source_fetch({ id: "alt", payload: { art: "geteilt", quelle } }, { crawlAllSources: async () => { throw new Error("kein Abruf erlaubt"); } }, {});
    A.equal(r.grund, "quellenrechte-pausiert");
    // Suchen für ein Mandat stehen nicht im Katalog.
    const suche = "https://news.google.com/rss/search?q=%22Mara%20Beispiel%22%20when%3A7d";
    const m = await P.HANDLER.source_fetch({ id: "alt-2", payload: { art: "geteilt", quelle: { id: "fixture-suche", crawlMethod: "googlenews", url: suche, rssUrl: suche, rssUrls: [suche] } } },
      { crawlAllSources: async () => { throw new Error("kein Abruf erlaubt"); } }, {});
    A.equal(m.grund, "quellenrechte-pausiert");
  });
  await test("Der PARDOK-Abruf prüft Rechte vor dem Netz", async () => {
    for (const url of ["https://www.parlamentsdokumentation.brandenburg.de/a.xml", "https://news.google.com/rss"]) await A.rejects(C.fetchPardokText(url), /quellenrechte-gesperrt/);
  });
  await test("Die Website der FDP ist gesperrt, auch wenn andere Parteien Überschriften erlauben", () => {
    for (const url of ["https://www.fdp.de/pressemitteilungen", "https://fdp.de/rss.xml"]) {
      A.equal(Q.recht(url).nutzung, "nein", url); A.throws(() => Q.pruefeAbruf(url), /quellenrechte-gesperrt: fdp\.de/);
    }
    A(Q.ausdruecklichGesperrt("https://www.fdp.de/pressemitteilungen"));
  });
  await test("Eine Freigabe gilt nicht für einen anderen Dienst auf eigenem Port", () => {
    A.equal(Q.recht("https://www.destatis.de:443/x").nutzung, "frei");
    for (const url of ["https://www.destatis.de:8443/x", "http://search.dip.bundestag.de:8080/api/v1"]) A.equal(Q.recht(url).nutzung, "nein", url);
  });
  await test("Google News wird auf keinem Weg abgerufen, die Prüfung steht vor dem Netz", async () => {
    const https = require("node:https"), original = [https.request, https.get];
    let netz = 0;
    https.request = https.get = () => { netz++; throw new Error("kein Netz erlaubt"); };
    try {
      await A.rejects(C.fetchUrl("https://news.google.com/rss/search?q=x", 0, { env: {} }), /quellenrechte-gesperrt: news\.google\.com/);
      await A.rejects(C.fetchPardokText("https://news.google.com/rss/search?q=x", {}, 0, { env: {} }), /quellenrechte-gesperrt: news\.google\.com/);
    } finally { [https.request, https.get] = original; }
    A.equal(netz, 0); A.equal(C.postForm, undefined);
  });
  await test("Eine gespeicherte Pause überdauert die Freigabe im Katalog nicht, eine Sperre lässt sich nicht wegspeichern", () => {
    const { mergeSources } = require("../lib/helmut/storage");
    const lauf = gespeichert => mergeSources([gespeichert]).find(s => s.id === gespeichert.id);
    const frei = lauf({ id: "bundesregierung", active: false, rechtePause: true, rechtePauseSeit: "2026-12-01T00:00:00Z" });
    A.equal(frei.active, true); A.notEqual(frei.rechtePause, true); A.equal(frei.rechtePauseSeit, undefined);
    A.equal(lauf({ id: "bundesregierung", active: false }).active, false, "eine Abschaltung von Hand bleibt");
    const gesperrt = lauf({ id: "bundestag", active: true, rechtePause: false });
    A.equal(gesperrt.active, false); A.equal(gesperrt.rechtePause, true);
  });
  await test("Das Impressum nennt GDELT mit Link", async () => {
    const { NENNUNG } = require("../lib/helmut/gdelt-suche");
    let status = 0, html = "";
    await require("../server")({ method: "GET", url: "/impressum", headers: { host: "localhost" }, socket: {}, on() {} },
      { setHeader() {}, getHeader() {}, on() {}, once() {}, writeHead(s) { status = s; }, end(b) { html = String(b); } });
    A.equal(status, 200); A(html.includes(`href="${NENNUNG.url}"`)); A.match(html, /GDELT Project/);
  });
  console.log(`${n}/${n} bestanden`);
  process.exit(0);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
