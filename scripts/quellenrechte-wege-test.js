"use strict";
// Jeder Abrufweg, den die Migration 20261230210000 aktiv lässt, läuft hier durch den echten Crawler bis zur Rechteschranke.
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
  await test("Die Migration lässt genau die geprüften Wege aktiv", () => {
    const block = SQL.match(/insert into quellenrechte_frei \(path_id, host\) values\n([\s\S]*?);/)[1];
    const zeilen = [...block.matchAll(/\('([^']+)', '([^']+)'\)/g)].map(m => [m[1], m[2]]);
    A.deepEqual(zeilen, WEGE.bleibend.map(w => [w[0], new URL(w[4]).hostname.replace(/^www\./, "")]));
    for (const [id] of WEGE.scheiternd) A(!zeilen.some(z => z[0] === id), id);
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
    for (const weg of WEGE.scheiternd) A.match(Q.quelleGesperrt(quelle(weg)) || "", /quellenrechte-gesperrt/, weg[0]);
    for (const id of ["rp-be-landesregierung", "rp-bb-landesparlament"]) {
      const { abgerufen, gesperrt } = await rufeAb(WEGE.scheiternd.find(w => w[0] === id));
      A.equal(gesperrt.length, 1, id); A.deepEqual(abgerufen, [], id);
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
  await test("Fehlt durch die Sperre ein Pflichtbereich, nennt ihn das Briefing als Lücke", () => {
    const modell = require("../lib/helmut/quellenarchitektur").buildFullModel(), frei = new Set(WEGE.bleibend.map(w => w[0]));
    const bereiche = require("../lib/helmut/morgen-abdeckung").planFuerMandat({ parliamentType: "Bundestag", state: "Niedersachsen", committees: ["Arbeit und Soziales"] }, {
      ...modell, packages: modell.packages.map(p => ({ ...p, status: "active" })),
      retrievalPaths: modell.retrievalPaths.map(p => ({ ...p, status: frei.has(p.id) ? "healthy" : "paused", activation_mode: frei.has(p.id) ? "auto" : "manual" }))
    });
    const leer = bereiche.filter(b => !b.pfade.length).map(b => b.name);
    for (const name of ["Parlamentsmeldungen (Bund Basis)", "Plenartagesordnungen (Bund Basis)", "Sitzungskalender (Bund Basis)"]) A(leer.includes(name), name);
    A(!leer.includes("Parlamentarische Vorgänge und Drucksachen (Bund Basis)"), "DIP deckt die Drucksachen ab");
  });
  console.log(`${n}/${n} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
