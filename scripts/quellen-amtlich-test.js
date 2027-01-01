"use strict";
// EU-Vertretung, Bundesgesetzblatt Teil I, Amt für Statistik Berlin-Brandenburg: Aufbau wie im Original vom 31.12.2026,
// Inhalte erfunden und gekürzt. Kein Netz.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), https = require("node:https");
const { EventEmitter } = require("node:events"), { PassThrough } = require("node:stream");
const Q = require("../lib/helmut/quellen-amtlich"), C = require("../lib/helmut/crawler"), D = require("../lib/helmut/dedup");
const H = require("../lib/helmut/quellen-hinweis"), R = require("../lib/helmut/quellenrechte"), M = require("../lib/helmut/quellenarchitektur/source-mode");
const { planDedupWrites } = require("../lib/helmut/quellenarchitektur/dedup-global");
const { buildFullModel } = require("../lib/helmut/quellenarchitektur"), { v1Sources } = require("../lib/helmut/sources");
const { EU, BGBL, STAT } = Q, JETZT = new Date("2026-12-31T06:00:00Z");
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("PASS " + name); };

const modell = buildFullModel(), nachId = new Map(v1Sources.map(s => [s.id, s]));
const aktiverWeg = a => ({ ...modell.retrievalPaths.find(p => p.id === a.PATH_ID), status: "needs_review", activation_mode: "auto" });
const quelle = a => M.toCrawlerSource(aktiverWeg(a), nachId);
async function lauf(a, antworten, q = quelle(a), now = JETZT, ablage = async () => []) {
  const abrufe = [], warn = console.warn, warnungen = [], beobachtung = {}; console.warn = z => warnungen.push(z);
  try {
    const items = await C.crawlSource(q, { now: () => now, abrufBeobachtung: beobachtung, leseQuellenbeitraege: ablage, fetchUrl: async (url, _tiefe, o = {}) => {
      R.pruefeAbruf(url, { artikelseite: Boolean(o.allowedHost) }); abrufe.push(url);
      const w = antworten[url];
      if (w instanceof Error) throw w;
      if (w === undefined) throw new Error("unerwarteter Abruf " + url);
      return typeof w === "string" ? { status: 200, statusCode: 200, finalUrl: url, headers: {}, body: w } : w;
    } });
    return { items, abrufe, warnungen, teilausfall: beobachtung.teilausfall === true, rows: items.map(D.toRawDocumentRow) };
  } finally { console.warn = warn; }
}

// ── Beispiele ──
const euAdresse = (kurz, tag = "2026-12-23") => `https://${EU.HOST}/nachrichten-und-veranstaltungen/pressemitteilungen/${kurz}-${tag}_de`;
const euFeed = eintraege => `<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>Vertretung in Deutschland</title>${eintraege.map(([url, titel, datum = "Wed, 23 Dec 2026 00:00:00 +0100"]) =>
  `<item><title>${titel}</title><link>${url}</link><guid>${url}</guid><description>&lt;p&gt;ANRISS aus dem Feed.&lt;/p&gt;</description><pubDate>${datum}</pubDate></item>`).join("")}</channel></rss>`;
const EU_TEXT = "Die erfundene Beispielverordnung soll nach diesem Testtext Behörden in allen Mitgliedstaaten entlasten.";
const euSeite = (url, { recht = '<a href="https://commission.europa.eu/legal-notice_de" class="ecl-link">Rechtlicher Hinweis</a>', koerper = "", rahmen = 'article dir="ltr"' } = {}) =>
  `<html><head><link rel="canonical" href="${url}" /></head><body><main><h1 class="ecl-page-header__title"><span>Beispiel</span></h1>
  <${rahmen}><div class="ecl"><figure><img src="x.jpg"><figcaption><p>FREMDES_BILD mit einer Unterschrift, die nicht übernommen werden darf.</p></figcaption></figure>
  <p>${EU_TEXT}<br><br>Der zweite Absatz nennt die <a href="/x">Regeln der EU</a> . Er bleibt ebenfalls erhalten und ist lang genug.</p>${koerper}
  <p>Pressekontakt: KONTAKTNAME Beispiel, Telefon 000. Dieser Absatz ist lang genug für den Auszug und darf trotzdem nicht hinein.</p>
  <p>NACH_KONTAKT Auch dieser Absatz ist lang genug für den Auszug und darf trotzdem nicht hinein.</p></div></article></main><footer>${recht}</footer></body></html>`;

const bgblAdresse = nr => `https://www.recht.bund.de/eli/bund/bgbl-1/2026/${nr}`;
const bgblItem = (nr, tag, mehr = {}) => {
  const f = { titel: `Verordnung Nummer ${nr} zur Prüfung erfundener Beispiele`, kurz: "", ressort: "Bundesministerium der Beispiele", gebiet: "Beispielrecht; Prüfrecht", link: bgblAdresse(nr),
    stelle: `BGBl. 2026 I Nr. ${nr} vom ${tag.split("-").reverse().join(".")}`, ...mehr };
  return `<item><title>${f.titel}</title><link>${f.link}</link><pubDate>${tag}</pubDate><description></description><meta:shortTitle>${f.kurz}</meta:shortTitle><meta:typ>Verordnung</meta:typ>
  <meta:initiant>${f.ressort}</meta:initiant><meta:fundstelle>${f.stelle}</meta:fundstelle><meta:sachgebiet>${f.gebiet}</meta:sachgebiet></item>`;
};
const bgblFeed = items => `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:meta="http://www.recht.bund.de/meta"><channel><title>BGBl. I</title>${items.join("\n")}</channel></rss>`;

const statPfad = kurz => `/presse/2026/${kurz}`, statAdresse = kurz => `https://www.${STAT.HOST}${statPfad(kurz)}`;
const statEintrag = (kurz, titel, { datum = "21.12.2026", art = "Pressemitteilung" } = {}) => `<article class="afs-item-result border-bottom"><div><span class="font-weight-600">${datum}</span>
  <span class="font-weight-light text-uppercase ps-3">${art}</span></div><a href="${statPfad(kurz)}"><h4 class="h5">${titel}<span>: </span>Berlin und Brandenburg</h4></a><p class="teaser-text mb-lg-0">ANRISS</p></article>`;
const statListe = eintraege => `<html><body><h2>Presse</h2>${eintraege.join("")}</body></html>`;
const STAT_TEXT = "In den erfundenen Beispielbetrieben der Region arbeiteten nach diesem Testtext 1,3 Tausend Menschen.";
const STAT_LIZENZ = '<p>Diese Seite steht unter einer <a href="http://creativecommons.org/licenses/by/3.0/de/">Creative Commons Namensnennung 3.0 Deutschland Lizenz</a> 2023</p>';
const statSeite = (kurz, { lizenz = STAT_LIZENZ, koerper = "", kopf = "pm-header-section" } = {}) =>
  `<html><head><link rel="canonical" href="${statAdresse(kurz)}"/></head><body><section class="afs-section ${kopf}"><h2>Beispiel</h2><p><strong>KOPFZEILE, die lang genug ist und nicht in den Auszug gehört, weil sie nur wiederholt.</strong></p></section>
  <section class="afs-section bg-white"><p><strong>${STAT_TEXT}</strong></p><p><strong>Zwischenüberschrift ohne Satzende</strong></p>${koerper}
  <table><caption>DATENTABELLE</caption><tr><td><p>Dieser Tabellentext ist lang genug und darf trotzdem nicht in den Auszug hinein.</p></td></tr></table>
  <div class="afs-contact-card"><p>KONTAKTNAME Beispiel, Pressestelle, Telefon 000. Dieser Absatz ist lang genug für den Auszug.</p></div></section>
  <h3>Ähnliche Pressemitteilungen</h3><footer>${lizenz}</footer></body></html>`;

(async () => {
  // ── EU ──
  const e1 = euAdresse("beispielverordnung-entlastet"), e2 = euAdresse("zweite-meldung", "2026-12-22");
  await test("EU: Auszug mit Quelle, Lizenz und Link, ohne Bild, Kontakt und Feedanriss", async () => {
    const { rows: [row], abrufe, items } = await lauf(EU, { [EU.URL]: euFeed([[e1, "Beispielverordnung entlastet"]]), [e1]: euSeite(e1) });
    A.deepEqual(abrufe, [EU.URL, e1]);
    A.equal(row.summary, `${EU_TEXT} Der zweite Absatz nennt die Regeln der EU. Er bleibt ebenfalls erhalten und ist lang genug.`);
    A.equal(row.url, e1); A.equal(row.source_id, EU.ID); A.equal(row.published_at, "2026-12-22T23:00:00.000Z");
    A.equal(row.raw.parlamentsdatenHerkunft.licenseUrl, EU.LIZENZ); A.equal(items[0].imageUrl, null);
    A(!/FREMDES|KONTAKT|ANRISS/.test(JSON.stringify([row, items])));
  });
  await test("EU: Fehlender Rechtehinweis und geändertes Format sind Störungen, kein stilles Nichts", async () => {
    for (const fall of [{ recht: "" }, { rahmen: 'article class="neu"' }])
      await A.rejects(lauf(EU, { [EU.URL]: euFeed([[e1, "Beispiel"]]), [e1]: euSeite(e1, fall) }), /rechtehinweis-fehlt|seitenformat-unbekannt/);
    // Trifft es nur eine von zwei Seiten, bleibt von ihr die Überschrift, und die Störung steht im Protokoll.
    const { rows, warnungen } = await lauf(EU, { [EU.URL]: euFeed([[e1, "Beispiel eins"], [e2, "Beispiel zwei"]]), [e1]: euSeite(e1), [e2]: euSeite(e2, { recht: "" }) });
    A.deepEqual(rows.map(r => Boolean(r.summary)), [true, false]); A.match(warnungen.join(), /1 von 2 Meldungen gestört: eu-vertretung-rechtehinweis-fehlt/);
  });
  await test("EU: Abweichender Rechtehinweis auf der Seite lässt nur Überschrift, Datum und Link", async () => {
    for (const koerper of ["<p>© Beispielagentur 2026, dieser Text gehört einem Dritten und ist kein Text der Kommission.</p>", "<p>Nachdruck nur mit Genehmigung des erfundenen Beispielverlags in Berlin gestattet.</p>",
      '<p>Lizenz: <a href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a></p>']) {
      const { rows: [row] } = await lauf(EU, { [EU.URL]: euFeed([[e1, "Beispielverordnung"]]), [e1]: euSeite(e1, { koerper }) });
      A.equal(row.summary, null); A.equal(row.title, "Beispielverordnung"); A.equal(row.raw.parlamentsdatenHerkunft.scope, "title_link_metadata");
    }
  });
  await test("EU: Ausfall, leerer, fremder und veralteter Feed sind Störungen; eine ausgefallene Seite kommt später", async () => {
    await A.rejects(lauf(EU, { [EU.URL]: new Error("HTTP 500") }), /HTTP 500/);
    await A.rejects(lauf(EU, { [EU.URL]: "<html><body>Wartung</body></html>" }), /Ungültige RSS-Antwort/);
    await A.rejects(lauf(EU, { [EU.URL]: euFeed([]) }), /liste-leer/);
    await A.rejects(lauf(EU, { [EU.URL]: euFeed([["https://commission.europa.eu/news/x_de", "Fremd"]]) }), /eintraege-unbekannt/);
    await A.rejects(lauf(EU, { [EU.URL]: euFeed([[e1, "Alt", "Mon, 02 Nov 2026 00:00:00 +0100"]]) }), /liste-veraltet/);
    A.deepEqual((await lauf(EU, { [EU.URL]: euFeed([[e1, "Drei Wochen alt", "Thu, 10 Dec 2026 00:00:00 +0100"]]) })).items, []); // lesbar, aber nichts Neues
    const antworten = { [EU.URL]: euFeed([[e1, "Eins"], [e2, "Zwei"]]), [e1]: euSeite(e1) };
    for (const ausfall of [new Error("HTTP 503"), { status: 503, finalUrl: e2, body: "" }, { status: 200, finalUrl: e1, body: euSeite(e1) }])
      A.deepEqual((await lauf(EU, { ...antworten, [e2]: ausfall })).rows.map(r => r.url), [e1]);
    await A.rejects(lauf(EU, { ...antworten, [e1]: new Error("HTTP 503"), [e2]: new Error("HTTP 503") }), /503/);
  });

  // ── Bundesgesetzblatt ──
  await test("Bundesgesetzblatt: nur Titel, Fundstelle, Ressort, Sachgebiet und Link, genau ein Abruf", async () => {
    const { rows: [row], abrufe, items } = await lauf(BGBL, { [BGBL.URL]: bgblFeed([bgblItem("438a", "2026-12-30")]) });
    A.deepEqual(abrufe, [BGBL.URL]); A.equal(row.summary, null);
    A.equal(row.title, "Verordnung Nummer 438a zur Prüfung erfundener Beispiele (BGBl. 2026 I Nr. 438a)");
    A.equal(row.url, bgblAdresse("438a")); A.equal(row.published_at, "2026-12-30T00:00:00.000Z"); A.equal(items[0].content, items[0].title);
    A.deepEqual(row.raw.parlamentsdatenHerkunft.fakten, { fundstelle: "BGBl. 2026 I Nr. 438a", ressort: "Bundesministerium der Beispiele", sachgebiet: "Beispielrecht; Prüfrecht", titelGekuerzt: false });
    A.equal(row.raw.parlamentsdatenHerkunft.licenseUrl, undefined);
  });
  await test("Bundesgesetzblatt: Der Erstabruf spielt nie den Bestand von 500 Einträgen ein", async () => {
    const tag = i => new Date(Date.parse("2026-12-30T00:00:00Z") - i * 86400000).toISOString().slice(0, 10);
    const bestand = Array.from({ length: 500 }, (_, i) => bgblItem(500 - i, tag(Math.floor(i / 2))));
    const ruhig = await lauf(BGBL, { [BGBL.URL]: bgblFeed(bestand) });
    A(ruhig.rows.length <= 14 && ruhig.rows.length >= 12, String(ruhig.rows.length));
    A(ruhig.rows.every(r => JETZT - Date.parse(r.published_at) <= 7 * 86400000)); A.deepEqual(ruhig.warnungen, []);
    const voll = await lauf(BGBL, { [BGBL.URL]: bgblFeed(Array.from({ length: 500 }, (_, i) => bgblItem(500 - i, "2026-12-30"))) });
    A.equal(voll.rows.length, 20); A.match(voll.warnungen.join(), /Mehr als 20 Einträge/);
  });
  await test("Bundesgesetzblatt: Ein überlanger Titel bleibt sichtbar und ist als gekürzt gekennzeichnet", async () => {
    const titel = "Gesetz zur Durchführung einer erfundenen Richtlinie über " + "sehr lange Beispiele und ".repeat(14) + "Schluss";
    const { rows } = await lauf(BGBL, { [BGBL.URL]: bgblFeed([bgblItem("7", "2026-12-30", { titel, kurz: "Beispielgesetz" }), bgblItem("6", "2026-12-30", { titel })]) });
    A.equal(rows.length, 2);
    for (const r of rows) { A(r.title.length <= 300); A.match(r.title, / … \(BGBl\. 2026 I Nr\. [67]\)$/); A.match(H.quellenhinweisFelder(r, r.url).sourceNotice.changes, /Amtlicher Titel gekürzt/); }
    A.match(rows[0].title, /^Beispielgesetz: Gesetz zur/);
  });
  await test("Bundesgesetzblatt: Unlesbarer Feed ist eine Störung, ein einzelner unklarer Eintrag wird gemeldet", async () => {
    for (const [body, grund] of [["<html>Wartung</html>", /feed-ungueltig/], [bgblFeed([]), /liste-leer/], ["", /feed-ungueltig/], [bgblFeed(["<item><title>offen</title>"]), /feed-ungueltig/],
      [bgblFeed([bgblItem("1", "2026-12-30", { stelle: "neu" })]), /eintraege-unbekannt/], [bgblFeed([bgblItem("1", "2026-10-01")]), /liste-veraltet/]])
      await A.rejects(lauf(BGBL, { [BGBL.URL]: body }), grund);
    await A.rejects(lauf(BGBL, { [BGBL.URL]: { status: 200, finalUrl: "https://www.recht.bund.de/wartung", body: bgblFeed([bgblItem("1", "2026-12-30")]) } }), /nicht-bestaetigt/);
    const { rows, warnungen } = await lauf(BGBL, { [BGBL.URL]: bgblFeed([bgblItem("2", "2026-12-30"), bgblItem("1", "2026-12-30", { stelle: "BGBl. 2026 I Nr. 1 vom 01.01.2026" }), bgblItem("3", "2026-12-30", { link: bgblAdresse("4") })]) });
    A.deepEqual(rows.map(r => r.url), [bgblAdresse("2")]); A.match(warnungen.join(), /1 von 3 Einträgen nicht lesbar/);
  });

  // ── Amt für Statistik ──
  const s1 = "160-Beispielbetriebe-2026", s2 = "159-beispielbetriebe-2026-brandenburg";
  await test("Statistik: Auszug nur aus Pressemitteilungen, ohne Tabelle, Kopf und Kontakt", async () => {
    const { rows, abrufe } = await lauf(STAT, { [STAT.URL]: statListe([statEintrag(s1, "Beispielbetriebe"), statEintrag("158-bericht", "Bericht", { art: "Statistischer Bericht" })]),
      [statAdresse(s1) + "/"]: statSeite(s1) });
    A.deepEqual(abrufe, [STAT.URL, statAdresse(s1) + "/"]); A.equal(rows.length, 1);
    A.equal(rows[0].summary, STAT_TEXT); A.equal(rows[0].title, "Beispielbetriebe: Berlin und Brandenburg"); A.equal(rows[0].url, statAdresse(s1));
    A.equal(rows[0].published_at.slice(0, 10), "2026-12-21"); A.equal(rows[0].raw.parlamentsdatenHerkunft.licenseUrl, STAT.LIZENZ);
    A(!/TABELLE|KOPF|KONTAKT|ANRISS/.test(JSON.stringify(rows)));
  });
  await test("Statistik: Abweichender Hinweis lässt nur Überschrift und Link, fehlender Hinweis ist eine Störung", async () => {
    const liste = statListe([statEintrag(s1, "Beispielbetriebe")]), seite = statAdresse(s1) + "/";
    const { rows: [row] } = await lauf(STAT, { [STAT.URL]: liste, [seite]: statSeite(s1, { koerper: "<p>Copyright Beispielinstitut, dieser Text darf nur dort gelesen werden und nirgends sonst.</p>" }) });
    A.equal(row.summary, null); A.equal(row.raw.parlamentsdatenHerkunft.scope, "title_link_metadata");
    await A.rejects(lauf(STAT, { [STAT.URL]: liste, [seite]: statSeite(s1, { lizenz: "" }) }), /rechtehinweis-fehlt/);
    await A.rejects(lauf(STAT, { [STAT.URL]: liste, [seite]: statSeite(s1, { kopf: "neu" }) }), /seitenformat-unbekannt/);
    for (const [body, grund] of [["<html>Wartung</html>", /liste-leer/], [statListe([statEintrag(s1, "Alt", { datum: "01.10.2026" })]), /liste-veraltet/], [statListe([statEintrag(s1, "Ohne Datum", { datum: "" })]), /eintraege-unbekannt/]])
      await A.rejects(lauf(STAT, { [STAT.URL]: body }), grund);
  });
  await test("Fast gleiche Titel bleiben zwei Dokumente, dieselbe Meldung bleibt eins", async () => {
    const stat = await lauf(STAT, { [STAT.URL]: statListe([statEintrag(s1, "Beispielbetriebe im dritten Quartal in Berlin"), statEintrag(s2, "Beispielbetriebe im dritten Quartal in Brandenburg")]),
      [statAdresse(s1) + "/"]: statSeite(s1), [statAdresse(s2) + "/"]: statSeite(s2) });
    const bgbl = await lauf(BGBL, { [BGBL.URL]: bgblFeed([bgblItem("438", "2026-12-30"), bgblItem("438a", "2026-12-30")]) });
    for (const { items } of [stat, bgbl]) {
      const erst = planDedupWrites(items, []); A.equal(erst.persists.length, 2);
      const bestand = erst.persists.map(p => ({ id: p.id, content_fingerprint: p.content_fingerprint, canonical_target_url: p.canonical_url }));
      A.equal(planDedupWrites(items, bestand).persists.length, 0);
    }
  });

  // ── Gemeinsames ──
  await test("Rechtegrenzen: Auf jedem Host ist nur der belegte Teil offen", () => {
    const frei = [EU.URL, e1, euAdresse("meldung", "2026-12-14-0"), STAT.URL, statAdresse(s1), statAdresse(s1) + "/"];
    for (const url of frei) { A.equal(R.recht(url).nutzung, "frei", url); R.pruefeAbruf(url, { artikelseite: true }); }
    A.equal(R.recht(BGBL.URL).nutzung, "titel"); R.pruefeAbruf(BGBL.URL); A.throws(() => R.pruefeAbruf(BGBL.URL, { artikelseite: true }));
    for (const url of [`https://${EU.HOST}/`, `https://${EU.HOST}/index_de`, `https://${EU.HOST}/node/3/rss_de`, `https://${EU.HOST}/system/files/2026-12/bericht.pdf`, e1 + "?x=1", e1.replace("_de", "_en"),
      bgblAdresse("438"), "https://www.recht.bund.de/bgbl/1/2026/438/regelungstext.pdf", "https://www.recht.bund.de/rss/feeds/rss_bgbl-2.xml", BGBL.URL + "?x=1", "https://www.recht.bund.de/",
      `https://www.${STAT.HOST}/`, `https://www.${STAT.HOST}/a-i-3-j`, `https://www.${STAT.HOST}/presse/pressemitteilungen`, `https://www.${STAT.HOST}/sitemap.xml`, `https://download.${STAT.HOST}/x/bericht.xlsx`,
      statAdresse(s1) + "/?x=1", STAT.URL + "../impressum/"]) {
      A.equal(R.recht(url).nutzung, "nein", url); A.throws(() => R.pruefeAbruf(url), url);
    }
    // Die Regeln der anderen EU-Quellen sind unverändert.
    A.equal(R.recht("https://eur-lex.europa.eu/x").schluessel, "eur-lex.europa.eu"); A.equal(R.recht("https://ec.europa.eu/x").schluessel, "ec.europa.eu");
    A.equal(R.recht("https://commission.europa.eu/x").nutzung, "nein");
    for (const a of Q.ANBIETER) A.equal(R.quelleGesperrt(quelle(a)), null);
    // Andere Schreibweisen desselben Rechners öffnen nichts: Merkmal und Abstand hängen am selben Hostnamen wie die Freigabe.
    for (const [url, host] of [[e1, EU.HOST], [statAdresse(s1), "www." + STAT.HOST]])
      for (const anders of [host + ".", host.toUpperCase(), host.toUpperCase() + ".", host + ":443", host + ".:443", host.replace("r", "%72"), "www." + host.replace("www.", "") + "."]) {
        const adresse = url.replace(host, anders), r = R.recht(adresse);
        A.deepEqual([r.nutzung, r.nurMitVermerk], ["frei", true], adresse); A.throws(() => R.pruefeAbruf(adresse, { artikelseite: true, ohneVermerkpruefung: true }), /quellenrechte-gesperrt/, adresse);
      }
    for (const anders of ["www.recht.bund.de.", "WWW.RECHT.BUND.DE", "recht.bund.de.:443"]) A.equal(R.abrufabstand(`https://${anders}/x`)?.ms, 30000, anders);
    for (const anders of [EU.HOST + "..", EU.HOST + ".angreifer.de", "x@" + EU.HOST, EU.HOST + ":8443"]) A.equal(R.recht(e1.replace(EU.HOST, anders)).nutzung, "nein", anders);
    // Nur der eigene Weg prüft den Rechtehinweis der Seite. Jeder andere Leser, etwa nach einem Suchtreffer, bekommt keinen Text.
    for (const url of [e1, statAdresse(s1), statAdresse(s1) + "/"]) {
      A.equal(R.recht(url).nurMitVermerk, true, url); A.throws(() => R.pruefeAbruf(url, { artikelseite: true, ohneVermerkpruefung: true }), /quellenrechte-gesperrt/);
    }
  });
  await test("Abrufabstand: 30 Sekunden bei recht.bund.de vor jedem echten Abruf, bei den anderen beiden keiner", async () => {
    A.deepEqual(R.abrufabstand(BGBL.URL), { host: "recht.bund.de", ms: 30000 });
    for (const a of [EU, STAT]) A.equal(R.abrufabstand(a.URL), null);
    let uhr = JETZT.getTime(); const get = https.get, abrufe = [];
    https.get = (url, _opts, cb) => {
      const req = new EventEmitter(); req.setTimeout = () => req; req.destroy = () => req; const abruf = { url: String(url), start: uhr }; abrufe.push(abruf);
      setImmediate(() => { uhr += 1500; abruf.ende = uhr;
        cb(Object.assign(new PassThrough(), { statusCode: 200, headers: {} }).end(bgblFeed([bgblItem("438", "2026-12-30")]))); });
      return req;
    };
    try {
      const deps = { env: {}, now: () => uhr, sleep: async ms => { uhr += ms; } };
      const laeufe = await Promise.all([C.crawlSource(quelle(BGBL), deps), C.crawlSource(quelle(BGBL), deps)]);
      A.deepEqual(laeufe.map(l => l.length), [1, 1]); A.deepEqual(abrufe.map(x => x.url), [BGBL.URL, BGBL.URL]);
      A(abrufe[1].start - abrufe[0].ende >= 30000, String(abrufe[1].start - abrufe[0].ende));
    } finally { https.get = get; }
  });
  await test("Abrufabstand: Auch wiederholte Fehlversuche beim Bundesgesetzblatt halten 30 Sekunden, im Prozess und in der Warteschlange", async () => {
    let uhr = JETZT.getTime() + 86400000; const get = https.get, still = console.error, abrufe = [], antworten = [503, "abbruch", 404, 200]; console.error = () => {};
    https.get = (url, _opts, cb) => {
      const req = new EventEmitter(); req.setTimeout = () => req; req.destroy = () => req;
      const abruf = { start: uhr }, antwort = antworten[abrufe.length]; abrufe.push(abruf);
      setImmediate(() => { uhr += 1500; abruf.ende = uhr;
        if (antwort === "abbruch") return req.emit("error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
        cb(Object.assign(new PassThrough(), { statusCode: antwort, headers: {} }).end(bgblFeed([bgblItem("438", "2026-12-30")]))); });
      return req;
    };
    try {
      const deps = { env: {}, now: () => uhr, sleep: async ms => { uhr += ms; } };
      for (let i = 0; i < 3; i++) await A.rejects(C.crawlSource(quelle(BGBL), deps));
      A.equal((await C.crawlSource(quelle(BGBL), deps)).length, 1); A.equal(abrufe.length, 4);
      abrufe.slice(1).forEach((x, i) => A(x.start - abrufe[i].ende >= 30000, String(x.start - abrufe[i].ende)));
    } finally { https.get = get; console.error = still; }
    // Ein anderer Prozess kennt diese Uhr nicht. Dort hält die Wartezeit des Auftrags den Abstand, auch bei einem endgültigen Fehler.
    const P = require("../lib/helmut/scalable-pipeline");
    const warte = async (a, fehler, attempts) => { let dauer = null;
      await P.fuehreAuftragAus({ auftrag: { id: "a-" + attempts, job_type: "source_fetch", tenant_id: null, attempts, max_attempts: 5, payload: { art: "geteilt", quelle: quelle(a) } }, besitzer: "w", restzeitMs: 200000, leaseMs: 300000,
        deps: { env: {}, now: () => uhr, handler: { source_fetch: async () => { throw new Error(fehler); } }, finish: async o => { A.equal(o.ok, false); dauer = o.retryDelayMs; return { verfuegbar: true, uebernommen: true, neuerStatus: "wartend" }; } } });
      return dauer; };
    for (const [fehler, versuch] of [["HTTP 503", 1], ["HTTP 503", 2], ["HTTP 503", 4], ["quellenrechte-gesperrt: x", 1], ["HTTP 503", 5]])
      A(await warte(BGBL, fehler, versuch) >= 30000, `${fehler}, Versuch ${versuch}`);
    A.equal(await warte(EU, "HTTP 503", 5), 0); // Ohne verlangten Abstand bleibt der letzte Fehlversuch ohne Wartezeit.
  });
  await test("Der Auszug endet nie mitten in einem Zitat", async () => {
    const satz = "Dieser erfundene Satz füllt den Auszug mit Text und trägt sonst keine Aussage. ";
    for (const [auf, zu] of [["„", "“"], ["„", "”"], ["&quot;", "&quot;"]]) {
      const fall = async vorlauf => (await lauf(EU, { [EU.URL]: euFeed([[e1, "Beispiel"]]), [e1]: euSeite(e1, { koerper: `<p>${satz.repeat(vorlauf)}Die Sprecherin sagte ${auf}Erster Satz des Zitats. Zweiter Satz des Zitats.${zu} Danach folgt noch ein Satz ohne Zitat.</p>` }) })).rows[0].summary;
      A.match(await fall(1), /Zweiter Satz des Zitats\.[“”"] Danach folgt noch ein Satz ohne Zitat\.$/); // Ein vollständiges Zitat bleibt.
      const lang = await Promise.all([...Array(14).keys()].map(fall));
      for (const text of lang) { A.equal((text.match(/Erster Satz/g) || []).length, (text.match(/Zitats\.[“”"]/g) || []).length); A.match(text, /[.!?][“”"]?$/); }
    }
    A(Q.ohneOffenesZitat("Ein Satz davor. Sie sagte: „Offen bleibt es.") === "Ein Satz davor.");
  });
  await test("Teilausfall: Fehlt der Text einer frischen Meldung, gilt der Abruf als unvollständig, eine alte Lücke steht nur im Protokoll", async () => {
    const alt = euAdresse("alte-meldung", "2026-12-22"), frisch = euAdresse("frische-meldung", "2026-12-30"), DATUM = "Wed, 30 Dec 2026 00:00:00 +0100";
    const feed = euFeed([[frisch, "Frisch", DATUM], [alt, "Alt"]]);
    const gut = { [EU.URL]: feed, [frisch]: euSeite(frisch), [alt]: euSeite(alt) };
    A.equal((await lauf(EU, gut)).teilausfall, false);
    for (const ausfall of [new Error("HTTP 503"), euSeite(frisch, { recht: "" })]) A.equal((await lauf(EU, { ...gut, [frisch]: ausfall })).teilausfall, true);
    const alteLuecke = await lauf(EU, { ...gut, [alt]: new Error("HTTP 503") });
    A.equal(alteLuecke.teilausfall, false); A.match(alteLuecke.warnungen.join(), /1 von 2 Meldungen gestört/);
    // Ein abweichender Rechtehinweis ist geprüft und keine Störung.
    A.equal((await lauf(EU, { ...gut, [frisch]: euSeite(frisch, { koerper: '<p>Lizenz: <a href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a></p>' }) })).teilausfall, false);
  });
  await test("Bekannte Meldungen: nach dem Tagesfenster nicht täglich neu laden, Korrekturen weiter erkennen", async () => {
    const s1 = "401-2026", STUNDE = 3600000, TAG = 24 * STUNDE;
    for (const [a, url, liste, seite] of [
      [EU, e1, titel => euFeed([[e1, titel]]), koerper => euSeite(e1, { koerper })],
      [STAT, statAdresse(s1), titel => statListe([statEintrag(s1, titel, { datum: "23.12.2026" })]), koerper => statSeite(s1, { koerper })]]) {
      const abruf = a.abrufUrl(url), alt = { [a.URL]: liste("Beispiel"), [abruf]: seite("") }, neu = { ...alt, [abruf]: seite("<p>KORREKTUR Dieser Satz kam später hinzu und ist lang genug für den Auszug.</p>") };
      const erst = await lauf(a, alt, quelle(a), new Date("2026-12-23T06:00:00Z")), [gespeichert] = erst.rows;
      A(gespeichert.summary && gespeichert.url === url);
      const fragen = [], ablage = rows => async (q, urls) => { fragen.push([q.id, urls]); return rows; };
      const am = (tag, antworten, rows = [gespeichert]) => lauf(a, antworten, quelle(a), new Date(Date.parse(gespeichert.published_at) + tag * TAG + 7 * STUNDE), ablage(rows));
      // Im Tagesfenster und am siebten Tag wird gelesen, eine Korrektur kommt an.
      for (const tag of [0, 1, 2, 7]) {
        const r = await am(tag, neu);
        A.deepEqual(r.abrufe, [a.URL, abruf], `${a.KURZ} Tag ${tag}`); A.match(r.rows[0].summary, /KORREKTUR/);
      }
      A.deepEqual(fragen, [], "Ohne ältere Meldung wird die Ablage nicht gelesen");
      // Danach reicht die Liste, und das Ergebnis ist genau das gespeicherte Dokument mit Lizenz und Herkunft.
      for (const tag of [4, 5, 6, 8, 12]) {
        const r = await am(tag, neu);
        A.deepEqual(r.abrufe, [a.URL], `${a.KURZ} Tag ${tag}`); A.equal(r.teilausfall, false);
        for (const k of ["url", "title", "summary", "published_at", "content_hash"]) A.deepEqual(r.rows[0][k], gespeichert[k], k);
        A.deepEqual(r.rows[0].raw.parlamentsdatenHerkunft, gespeichert.raw.parlamentsdatenHerkunft);
      }
      A.deepEqual(fragen[0], [a.ID, [url]]);
      // Im Zweifel laden: neue Überschrift, fehlender Auszug, veränderte oder fremde Zeile, leere Ablage.
      A.deepEqual((await am(5, { ...neu, [a.URL]: liste("Beispiel, korrigiert") })).abrufe, [a.URL, abruf]);
      for (const rows of [[], [{ ...gespeichert, summary: null }], [{ ...gespeichert, summary: gespeichert.summary + " x" }], [{ ...gespeichert, source_id: "fremd" }],
        [{ ...gespeichert, summary: "veränderte neueste Fassung" }, gespeichert]])
        A.deepEqual((await am(5, neu, rows)).abrufe, [a.URL, abruf]);
      const ohne = await lauf(a, neu, quelle(a), new Date(Date.parse(gespeichert.published_at) + 5 * TAG + 7 * STUNDE), async () => { throw Error("Ablage weg"); });
      A.deepEqual(ohne.abrufe, [a.URL, abruf]); A.match(ohne.warnungen.join(), /Ablage nicht lesbar/);
    }
    // Eine gestörte frische Seite bleibt neben einer bekannten Meldung als Teilausfall sichtbar.
    const e3 = euAdresse("dritte-meldung", "2026-12-30"), feed = euFeed([[e3, "Neu", "Wed, 30 Dec 2026 00:00:00 +0100"], [e1, "Beispiel"]]);
    const [bekannt] = (await lauf(EU, { [EU.URL]: euFeed([[e1, "Beispiel"]]), [e1]: euSeite(e1) }, quelle(EU), new Date("2026-12-23T06:00:00Z"))).rows;
    const s = await lauf(EU, { [EU.URL]: feed, [e3]: new Error("HTTP 503") }, quelle(EU), new Date("2027-01-01T06:00:00Z"), async () => [bekannt]);
    A.deepEqual(s.rows.map(x => x.url), [e1]); A.equal(s.teilausfall, true);
  });
  await test("Fremde Feedadresse und veränderte Zeilen verlieren die Herkunft", async () => {
    for (const a of Q.ANBIETER) await A.rejects(lauf(a, {}, { ...quelle(a), url: "https://angreifer.example/feed" }), /feedidentitaet/);
    const { items: [item], rows: [row] } = await lauf(BGBL, { [BGBL.URL]: bgblFeed([bgblItem("438", "2026-12-30")]) });
    A(H.leseHerkunft(row)); const h = row.raw.parlamentsdatenHerkunft;
    for (const falsch of [{ title: "Anderer Titel (BGBl. 2026 I Nr. 438)" }, { url: bgblAdresse("437") }, { source_id: "andere" }, { summary: "Ein Text, den es nicht geben darf." },
      { raw: { ...row.raw, parlamentsdatenHerkunft: { ...h, fakten: { ...h.fakten, ressort: "Anderes Ressort" } } } }]) A.equal(H.leseHerkunft({ ...row, ...falsch }), null);
    A.throws(() => D.toRawDocumentRow({ ...item, title: "Anderer Titel" }), /herkunft/);
  });
  await test("Die Oberfläche nennt Quelle, Lizenz mit Link, Original und Kürzung", async () => {
    const code = fs.readFileSync(path.join(__dirname, "parlamentsdaten-quellen-ui-test.js"), "utf8");
    const start = code.indexOf("function loadClient("), ende = code.indexOf("\n}", start) + 2;
    const api = vm.runInNewContext(code.slice(start, ende) + "\nloadClient()", { root: path.resolve(__dirname, ".."), fs, vm, assert: A, console, path, URL, URLSearchParams, Intl, Date });
    const eu = (await lauf(EU, { [EU.URL]: euFeed([[e1, "Beispielverordnung"]]), [e1]: euSeite(e1) })).rows[0];
    const bgbl = (await lauf(BGBL, { [BGBL.URL]: bgblFeed([bgblItem("438", "2026-12-30")]) })).rows[0];
    const stat = (await lauf(STAT, { [STAT.URL]: statListe([statEintrag(s1, "Beispielbetriebe")]), [statAdresse(s1) + "/"]: statSeite(s1) })).rows[0];
    for (const [a, row, muster] of [[EU, eu, /© Europäische Union\. Quelle: Europäische Kommission, Vertretung in Deutschland: „Beispielverordnung“\. Lizenz: CC BY 4\.0\./],
      [BGBL, bgbl, /Quelle: Bundesgesetzblatt, BGBl\. 2026 I Nr\. 438\. Federführend: Bundesministerium der Beispiele\. Sachgebiet: Beispielrecht; Prüfrecht\./],
      [STAT, stat, /Quelle: Amt für Statistik Berlin-Brandenburg: „Beispielbetriebe: Berlin und Brandenburg“\. Lizenz: CC BY 3\.0 DE\./]]) {
      for (const url of new Set([row.url, row.canonical_url])) { // Die Vergleichsadresse steht ohne www.
        const { sourceNotice } = H.quellenhinweisFelder(row, url), zeige = mehr => api.renderSourceNotice({ sourceId: a.ID, url, sourceNotice: { ...sourceNotice, ...mehr } }, url);
        const html = zeige({}); A.match(html, muster); A(html.includes(`href="${row.url}"`));
        A.match(html, a.mitText ? /Gekürzter Auszug aus der Meldung\. Zusammenfassungen stammen von Helmut\./ : /Nur Titel, Fundstelle und Link übernommen\./);
        A.equal(html.includes("creativecommons"), a.mitText); if (a.mitText) A(html.includes(`href="${a.LIZENZ}"`));
        for (const falsch of [{ licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/" }, { originalUrl: "https://angreifer.example/x" }, { changes: "" }, { scope: "x" }]) A.equal(zeige(falsch), "");
      }
    }
  });
  await test("Katalog: vorbereitet im Code, mit denselben Werten in Migration und Rückweg", () => {
    const lies = name => fs.readFileSync(path.join(__dirname, "../supabase/migrations", name), "utf8");
    const vor = lies("20261231200000_amtliche_quellen.sql"), zurueck = lies("rollback_20261231200000_amtliche_quellen.sql");
    for (const a of Q.ANBIETER) {
      const weg = modell.retrievalPaths.find(p => p.id === a.PATH_ID), verlag = modell.publishers.find(p => p.id === weg.publisher_id);
      A.deepEqual([weg.status, weg.activation_mode, weg.priority, weg.is_critical, weg.max_items], ["paused", "manual", 80, false, a.MAX]);
      for (const wert of [weg.id, weg.legacy_source_id, weg.publisher_id, weg.name, weg.method, weg.url, weg.parser, verlag.name, verlag.canonical_domain, verlag.publisher_type, verlag.evidence_role])
        for (const sql of [vor, zurueck]) A(sql.includes(`'${wert}'`), wert);
      A(vor.includes(`'${verlag.canonical_domain}', '${verlag.publisher_type}', '${verlag.evidence_role}', '${verlag.trust}')`));
    }
    A(!/insert into public\.source_packages|update public\./.test(vor));
    A.match(vor, /'rp-amt-bgbl-1-rss'[^;]*?'rss-regex', 20, 'paused', 'manual'\)/);
  });
  await test("Zuordnung: Statistik läuft nur mit aktivem Regionalpaket und nur für Mandate aus Berlin oder Brandenburg", () => {
    const profil = (id, bundesland, wahlkreis) => ({ id, fullName: "Synthetische Person " + id, party: "SPD", profileActive: true, politische_ebene: "bundestag", bundesland, state: bundesland,
      ...(wahlkreis ? { wahlkreis, constituency: wahlkreis } : {}), focusTopics: ["Arbeit und Soziales"] });
    const plan = (profiles, regional) => M.buildRelationalCrawlPlan({ ...modell, legacySources: v1Sources, env: {}, profiles,
      retrievalPaths: modell.retrievalPaths.map(p => Q.ANBIETER.some(a => a.PATH_ID === p.id) ? { ...p, status: "needs_review", activation_mode: "auto" } : p),
      packages: modell.packages.map(p => /^regional-(?:berlin|brandenburg)$/.test(p.key) ? { ...p, status: regional } : p) });
    const laeuft = (p, a) => p.aktiv.some(w => w.id === a.PATH_ID);
    const berlin = profil("b", "Berlin"), brandenburg = profil("c", "Brandenburg"), bayern = profil("d", "Bayern");
    for (const p of [berlin, brandenburg]) {
      A.equal(laeuft(plan([p], "active"), STAT), true, p.bundesland); A.equal(laeuft(plan([p], "prepared"), STAT), false);
      A.equal(Q.profilGeeignet(STAT.PATH_ID, p), true);
    }
    A.equal(laeuft(plan([bayern], "active"), STAT), false);
    for (const a of [EU, BGBL]) A.equal(laeuft(plan([bayern], "prepared"), a), true, a.ID);
    // Im gemeinsamen Plan bekommt nur das Mandat aus der Region diese Quelle.
    const gemeinsam = plan([berlin, bayern], "active"), ids = p => M.planQuellenFuerProfil(gemeinsam, p).map(q => q.id);
    A(ids(berlin).includes(STAT.ID)); A(!ids(bayern).includes(STAT.ID)); A(ids(bayern).includes(BGBL.ID));
  });
  await test("Bundesgesetzblatt: Nach der Migration nicht aktiv und keine Versorgung, bis der Betreiber es eigens einschaltet", () => {
    const profil = { id: "x", fullName: "Synthetische Person X", party: "SPD", profileActive: true, politische_ebene: "bundestag", bundesland: "Berlin", state: "Berlin", focusTopics: ["Arbeit und Soziales"] };
    const wege = modell.retrievalPaths.map(p => p.id === EU.PATH_ID ? { ...p, status: "needs_review", activation_mode: "auto" } : p); // So legt die Migration sie an.
    const plan = M.buildRelationalCrawlPlan({ ...modell, retrievalPaths: wege, legacySources: v1Sources, env: {}, profiles: [profil] });
    A(plan.aktiv.some(w => w.id === EU.PATH_ID)); A(!plan.aktiv.some(w => w.id === BGBL.PATH_ID)); A(plan.ausgeschlossen.some(w => w.id === BGBL.PATH_ID));
    A(!M.planQuellenFuerProfil(plan, profil).some(q => q.id === BGBL.ID));
    A.equal(modell.retrievalPaths.find(p => p.id === BGBL.PATH_ID).rights_review_required, true); A.equal(BGBL.QUELLE.usagePolicy.commercialUseApproved, false);
  });
  await test("Abrufrhythmus: Feeds einmal am Morgen wie andere amtliche Feeds", () => {
    for (const a of [EU, BGBL]) A.equal(require("../lib/helmut/source-demand").amtlicheMorgenPrioritaet(quelle(a)), 50, a.ID);
  });
  console.log(`${n}/${n} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
