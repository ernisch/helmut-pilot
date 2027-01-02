"use strict";
// Jeder Abrufweg, den die Migrationen 20261230210000 und 20261231170000 aktiv lassen, läuft hier durch den echten Crawler bis zur Rechteschranke.
// Das Netz ist eine Attrappe, die Schranke ist dieselbe wie in crawler.fetchUrl. Entscheidend ist der Abrufweg, nicht nur die Adresse.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const Q = require("../lib/helmut/quellenrechte"), C = require("../lib/helmut/crawler"), M = require("../lib/helmut/quellenarchitektur/source-mode");
const { v1Sources } = require("../lib/helmut/sources"), WEGE = require("./fixtures/quellenrechte-wege.json");
const SQL = fs.readFileSync(path.join(__dirname, "../supabase/migrations/20261230210000_quellenrechte_sperre.sql"), "utf8");
const katalog = new Map(v1Sources.map(s => [s.id, s]));
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("PASS " + name); };
const pfad = ([id, publisher_id, method, parser, url]) => ({ id, publisher_id, method, parser, url, legacy_source_id: id.slice(3), status: "healthy", activation_mode: "auto" });
const quelle = weg => M.toCrawlerSource(pfad(weg), katalog);
const schranke = (url, o = {}) => Q.pruefeAbruf(url, { artikelseite: o.artikelkontext === true || Boolean(o.allowedHost) });

async function rufeAb(weg) {
  const abgerufen = [], gesperrt = [], ursprung = new URL(weg[4]).origin;
  const fetchUrl = async (url, _tiefe, optionen) => {
    try { schranke(url, optionen); } catch (error) { gesperrt.push(url); throw error; }
    abgerufen.push(url);
    const body = `<rss><channel><item><title>Beispiel zur Rente</title><link>${ursprung}/a</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
    return { status: 200, statusCode: 200, finalUrl: url, headers: {}, body, bytes: Buffer.from(body) };
  };
  await C.crawlAllSources([quelle(weg)], { fetchUrl });
  return { abgerufen, gesperrt };
}

(async () => {
  await test("Die Migrationen lassen genau die geprüften Wege aktiv", () => {
    const block = SQL.match(/insert into quellenrechte_frei \(path_id, host\) values\n([\s\S]*?);/)[1];
    const zeilen = [...block.matchAll(/\('([^']+)', '([^']+)'\)/g)].map(m => [m[1], m[2]]);
    A.deepEqual(zeilen, [...WEGE.bleibend, ...WEGE.nachgesperrt].map(w => [w[0], new URL(w[4]).hostname.replace(/^www\./, "")]));
    for (const [id] of WEGE.scheiternd) A(!zeilen.some(z => z[0] === id), id);
    A.deepEqual(WEGE.nachgesperrt.map(w => w[0]), ["rp-rbb24-politik"]);
  });
  await test("Kein bleibender Weg scheitert an der Rechteschranke", async () => {
    for (const weg of WEGE.bleibend) {
      A.equal(Q.quelleGesperrt(quelle(weg)), null, weg[0]);
      const { abgerufen, gesperrt } = await rufeAb(weg);
      A.deepEqual(gesperrt, [], weg[0]);
      // Die Abstimmungslisten brauchen einen gespeicherten Lauf. Ihr Abruf steht in landesfakten-abruf-test.js.
      if (weg[0] !== "rp-bundestag-abstimmungslisten") A(abgerufen.length > 0, weg[0]);
    }
  });
  await test("Folgeabrufe der bleibenden Wege sind frei", () => {
    const folgen = [["https://www.bundestag.de/ajax/filterlist/de/parlament/plenum/abstimmung/liste/462112-462112", "bundestag.de"],
      ["https://www.bundestag.de/resource/blob/1012345/20261218_1.pdf", "bundestag.de"],
      ["https://publications.europa.eu/webapi/rdf/sparql?query=x", "publications.europa.eu"],
      ["https://publications.europa.eu/resource/cellar/x.DEU.fmx4", "publications.europa.eu"],
      ["https://reference-global.com/2/rss/journal/WD", "reference-global.com"],
      ["https://reference-global.com/article/10.2478/wd-2026-0001", "reference-global.com"],
      [WEGE.bleibend.find(w => w[0] === "rp-fach-rki-johm-14611")[4], "edoc.rki.de"]];
    for (const [url, allowedHost] of folgen) A.doesNotThrow(() => schranke(url, { allowedHost }), url);
  });
  await test("Die pausierten Pressewege und die Einzelpublikation würden an der Schranke scheitern", async () => {
    for (const weg of [...WEGE.scheiternd, ...WEGE.nachgesperrt]) A.match(Q.quelleGesperrt(quelle(weg)) || "", /quellenrechte-gesperrt/, weg[0]);
    const { abgerufen, gesperrt } = await rufeAb(WEGE.nachgesperrt[0]);
    A(gesperrt.length >= 1); A.deepEqual(abgerufen, []);
    // Ohne Lesecode (Quellenabbau Schritt G) erreichen diese zwei Wege nicht einmal mehr die Schranke.
    for (const id of ["rp-be-landesregierung", "rp-bb-landesparlament"]) {
      const weg = WEGE.scheiternd.find(w => w[0] === id);
      let abrufe = 0;
      await A.rejects(C.crawlSource(quelle(weg), { fetchUrl: async () => { abrufe++; } }), /^Error: lesecode-entfernt$/, id);
      A.equal(abrufe, 0, id);
    }
    const { bekanntgabe } = require("../lib/helmut/quellen-fachpublikationen").QUELLEN.find(q => q.bekanntgabe);
    A.throws(() => schranke(bekanntgabe, { allowedHost: "bibb.de" }), /quellenrechte-gesperrt/);
  });
  await test("Ein noch aktiver Weg ohne Rechte wird nicht geplant und bleibt mit Grund sichtbar", () => {
    const wege = [WEGE.bleibend[0], ...WEGE.scheiternd, ["rp-alt", "publisher-x", "rss", "rss-regex", "https://www.unbekannte-zeitung.de/feed"]];
    const retrievalPaths = wege.map(w => ({ ...pfad(w), activation_mode: "always_on" }));
    const plan = M.buildRelationalCrawlPlan({ retrievalPaths, packages: [], packagePaths: [], profiles: [], legacySources: v1Sources, env: {} });
    A.deepEqual(plan.aktiv.map(p => p.id), [WEGE.bleibend[0][0]]);
    const gesperrt = plan.ausgeschlossen.filter(p => p.rechtesperre);
    A(gesperrt.length >= 2 && gesperrt.some(p => p.id === "rp-alt"));
    for (const p of gesperrt) A.match(p.grund, /^quellenrechte-gesperrt: /);
  });
  await test("Ohne erlaubte Quelle ist ein Bereich nicht abgedeckt; eine erlaubte, ausgeschaltete Quelle bleibt eine Lücke", () => {
    const modell = require("../lib/helmut/quellenarchitektur").buildFullModel(), frei = new Set(WEGE.bleibend.map(w => w[0]));
    const { pflicht: bereiche, nichtAbgedeckt } = require("../lib/helmut/morgen-abdeckung").bedarfFuerMandat({ parliamentType: "Bundestag", state: "Niedersachsen", committees: ["Arbeit und Soziales"] }, {
      ...modell, packages: modell.packages.map(p => ({ ...p, status: "active" })),
      retrievalPaths: modell.retrievalPaths.map(p => ({ ...p, status: frei.has(p.id) ? "healthy" : "paused", activation_mode: frei.has(p.id) ? "auto" : "manual" }))
    });
    const leer = bereiche.filter(b => !b.pfade.length).map(b => b.name);
    for (const name of ["Parlamentsmeldungen (Bund Basis)", "Bundespolitische Berichterstattung (Bund Basis)", "Mitteilungen der zuständigen Ministerien (Arbeit und Soziales)"]) {
      A(nichtAbgedeckt.includes(name), name); A(!bereiche.some(b => b.name === name), name);
    }
    for (const name of ["Plenartagesordnungen (Bund Basis)", "Sitzungskalender (Bund Basis)"]) A(leer.includes(name), name);
    A(!leer.includes("Parlamentarische Vorgänge und Drucksachen (Bund Basis)"), "DIP deckt die Drucksachen ab");
  });
  // Faktenweg des Bundestags: docs/betrieb/bundestag-faktenbetrieb-20261118.md, Migration 20261231160000.
  const B = require("../lib/helmut/quellen-bundestag-termine"), HOST = "https://www.bundestag.de";
  const terminweg = q => ({ ...pfad([q.retrievalPathId, "publisher-bundestag.de", q.crawlMethod, "bundestag-termine-v2", q.url]), status: "needs_review" });
  const katalogTermine = { retrievalPaths: B.QUELLEN.map(terminweg), packages: [...new Set(B.QUELLEN.map(q => q.packageId))].map(id => ({ id, status: "active" })),
    packagePaths: B.QUELLEN.map(q => ({ package_id: q.packageId, retrieval_path_id: q.retrievalPathId })) };
  const FAKTEN = { env: {}, binary: true, bundestagFakten: true, allowedHost: "bundestag.de" };
  // Ersetzt nur das Netz. Rechteschranke und Transport sind die echten.
  async function mitNetz(antwort, arbeit) {
    const https = require("node:https"), { EventEmitter } = require("node:events"), { PassThrough } = require("node:stream"), original = https.get, abrufe = [];
    https.get = (url, _optionen, fertig) => {
      const anfrage = new EventEmitter(); anfrage.destroy = e => { if (e) anfrage.emit("error", e); }; abrufe.push(String(url));
      queueMicrotask(() => { const r = new PassThrough(); r.statusCode = 200; r.headers = {}; r.complete = true; fertig(r); r.end(antwort(String(url))); });
      return anfrage;
    };
    try { return { ergebnis: await arbeit(), abrufe }; } finally { https.get = original; }
  }
  await test("Die fünf Terminwege laufen mit der echten Schranke von der Einstiegsseite bis zum Original und speichern keinen Text", async () => {
    A.equal(B.QUELLEN.length, 5);
    const ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:fixture\r\nDTSTART;VALUE=DATE:20270118\r\nDTEND;VALUE=DATE:20270123\r\nSUMMARY:Sitzungswoche Deutscher Bundestag\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    for (const q of B.QUELLEN) {
      A.equal(Q.quelleGesperrt(M.toCrawlerSource(terminweg(q), katalog)), null, q.id);
      const datei = { ausschuss: "fixture-to.pdf", plenum: "Tagesordnung-komplett.pdf", kalender: "fixture.ics" }[q.art];
      const original = `${HOST}/resource/blob/1/${datei}`, liste = B.amtlicheListenUrl(q);
      const link = `<table><tr><td>4. Januar 2027</td><td><a href="${original}">Tagesordnung der 50. Sitzung am Mittwoch, den 13. Januar 2027 - öffentlich</a></td></tr></table>`;
      const text = "Berlin, den 4. Januar 2027\nTagesordnung der 50. Sitzung am Mittwoch, dem 13. Januar 2027, 09:00 Uhr\nTagesordnungspunkt 1\nGeschützter Betrefftext Drucksache 21/1234";
      let stand;
      const { ergebnis, abrufe } = await mitNetz(url => url.endsWith("/robots.txt") ? "User-agent: *\nDisallow: /xml/" : url === original ? (q.art === "kalender" ? ics : "%PDF-fixture")
        : url === q.url && liste ? JSON.stringify({ endpoint: liste }) : link, () => B.aufnahme(q, { katalog: katalogTermine, deadlineMs: Date.now() + 20000,
        reserveOriginal: async () => ({ erlaubt: true, geprueft: true }), pdfText: async () => [text], fetchUrl: (url, tiefe, o) => C.fetchUrl(url, tiefe, { ...o, env: {} }),
        save: async s => { stand = s; return { ok: true, standHash: s.standHash, belegHash: s.belegHash }; } }));
      A.equal(ergebnis.ok, true, q.id);
      A.deepEqual(abrufe, [HOST + "/robots.txt", q.url, ...(liste ? [liste] : []), original], q.id);
      A(!/Betrefftext|Sitzungswoche Deutscher/.test(JSON.stringify(stand)), q.id); A(stand.documents.every(d => d.url === original && d.fullTextStored === false));
    }
  });
  await test("Außerhalb des Faktenwegs bleiben Meldungen, Feeds und Dateien von bundestag.de gesperrt", async () => {
    const [ausschuss] = B.QUELLEN, plenum = B.QUELLEN.find(q => q.art === "plenum"), kalender = B.QUELLEN.find(q => q.art === "kalender");
    const meldungen = [HOST + "/presse/hib/kurzmeldungen-1000001", HOST + "/dokumente/textarchiv/2026/kw50-beispiel-1000001", HOST + "/static/appdata/includes/rss/hib.rss",
      HOST + "/static/appdata/includes/rss/aktuellethemen.rss"], pdf = HOST + "/resource/blob/1/beliebig.pdf";
    const { abrufe } = await mitNetz(() => "Text", async () => {
      const gesperrt = async (url, o, name = url) => { await A.rejects(C.fetchUrl(url, 0, { env: {}, ...o }), /quellenrechte-gesperrt/, name); };
      // Ohne Faktenweg ist jede dieser Adressen zu, auch die der Terminwege selbst.
      for (const url of [...meldungen, pdf, ...B.QUELLEN.map(q => q.url), B.amtlicheListenUrl(ausschuss)]) {
        for (const o of [{}, { allowedHost: "bundestag.de" }, FAKTEN]) await gesperrt(url, o);
        A.equal(Q.recht(url).nutzung, "nein", url); A(Q.ausdruecklichGesperrt(url), url);
      }
      // Mit Faktenweg gelten nur die Adressen dieser einen Quelle.
      for (const q of B.QUELLEN) for (const url of [...meldungen, HOST + "/", HOST + "/resource/blob/1/bild.jpg", q.url + "?x=1", q.url + "/..%2fhib",
        "https://bundestag.de.angreifer.de/resource/blob/1/a.pdf", "http://www.bundestag.de/resource/blob/1/a.pdf"]) await gesperrt(url, { ...FAKTEN, faktenweg: q.id });
      for (const [q, url] of [[ausschuss, plenum.url], [ausschuss, B.amtlicheListenUrl(B.QUELLEN[1])], [plenum, pdf], [kalender, pdf], [{ id: "bundestag" }, pdf], [{ id: "bt-termine-neu" }, pdf]])
        await gesperrt(url, { ...FAKTEN, faktenweg: q.id }, q.id + " " + url);
      // Der Weg gilt nur mit seinem Transport, der Weiterleitungen und Nutzungsvorbehalte stoppt.
      for (const ohne of ["binary", "bundestagFakten", "allowedHost"]) await gesperrt(ausschuss.url, { ...FAKTEN, faktenweg: ausschuss.id, [ohne]: undefined }, ohne);
    });
    A.deepEqual(abrufe, [], "kein Netzabruf");
    // Eine andere Quelle erbt die Freigabe nicht über dieselbe Adresse, und der normale Crawler nimmt Terminwege nie an.
    for (const q of [{ id: "fixture" }, { crawlMethod: "rss" }, { rssUrl: meldungen[2] }, { url: meldungen[0] }]) A.match(Q.quelleGesperrt({ ...ausschuss, ...q }) || "", /quellenrechte-gesperrt/);
    await A.rejects(C.crawlSource({ ...ausschuss, active: true }, { fetchUrl: async () => A.fail("kein Abruf erlaubt") }), /nur-quellenauftrag/);
  });
  await test("Eingeschaltet stehen die fünf Terminwege im Plan und schließen ihre Lücken im Briefing, sonst keine", () => {
    const plan = M.buildRelationalCrawlPlan({ retrievalPaths: katalogTermine.retrievalPaths.map(p => ({ ...p, activation_mode: "always_on" })), packages: [], packagePaths: [], profiles: [], legacySources: v1Sources, env: {} });
    A.deepEqual(plan.aktiv.map(p => p.id).sort(), B.QUELLEN.map(q => q.retrievalPathId).sort());
    const modell = require("../lib/helmut/quellenarchitektur").buildFullModel();
    const leer = mitTerminen => require("../lib/helmut/morgen-abdeckung").planFuerMandat({ parliamentType: "Bundestag", state: "Niedersachsen", committees: ["Arbeit und Soziales"] }, {
      ...modell, packages: modell.packages.map(p => ({ ...p, status: "active" })), packagePaths: [...modell.packagePaths, ...katalogTermine.packagePaths],
      retrievalPaths: [...modell.retrievalPaths.map(p => ({ ...p, status: "paused", activation_mode: "manual" })),
        ...katalogTermine.retrievalPaths.map(p => mitTerminen ? p : { ...p, status: "paused", activation_mode: "manual" })]
    }).filter(b => !b.pfade.length).map(b => b.name);
    const vorher = leer(false), nachher = leer(true);
    A.deepEqual(vorher.filter(name => !nachher.includes(name)).map(name => name.split(" (")[0]).sort(), ["Ausschusstagesordnungen", "Plenartagesordnungen", "Sitzungskalender"]);
    A(nachher.includes("Parlamentarische Vorgänge und Drucksachen (Bund Basis)"), "DIP ist erlaubt und hier ausgeschaltet");
  });
  console.log(`${n}/${n} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
