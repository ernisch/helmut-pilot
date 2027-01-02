"use strict";

// Abbauplan Schritt D: Kein Codeweg ruft Google News auf. Geprüft an den echten Wegen, mit offener Rechteliste, damit die
// Gegenprobe den Code trifft und nicht nur die Sperre. Jede Netzanfrage wird abgefangen. Ohne Modell, Datenbank, Production.
const A = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), https = require("node:https");
const { spawnSync } = require("node:child_process");
const { EventEmitter } = require("node:events"), { PassThrough } = require("node:stream");
const C = require("../lib/helmut/crawler"), P = require("../lib/helmut/scalable-pipeline");
const Rechte = require("../lib/helmut/quellenrechte"), T = require("../lib/helmut/source-telemetry");
const { altwege, altquelle } = require("./fixtures/google-altbestand");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");
const rechteOffen = require("./fixtures/quellenrechte-offen");

const ROOT = path.join(__dirname, "..");
const JETZT = Date.parse("2027-01-02T03:30:00Z");
const ENV = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_JOB_DISPATCH_MODE: "off" };
const ALTSCHALTER = ["HELMUT_GOOGLE_HARDENING", "HELMUT_GOOGLE_CONCURRENCY", "HELMUT_GOOGLE_MIN_SPACING_MS", "HELMUT_GOOGLE_RETRY_MAX",
  "HELMUT_GOOGLE_RETRY_BASE_MS", "HELMUT_GOOGLE_RETRY_CAP_MS", "HELMUT_GOOGLE_RETRY_AFTER_CAP_MS", "HELMUT_GOOGLE_RETRY_BUDGET",
  "HELMUT_GOOGLE_BREAKER_MIN_OBSERVATIONS", "HELMUT_GOOGLE_BREAKER_FAILURE_RATIO", "HELMUT_GOOGLE_BREAKER_MEMORY_MS",
  "HELMUT_GOOGLE_COOLDOWN_MS", "HELMUT_FULL_CRAWL_MIN_SPACING_MS", "HELMUT_GOOGLE_NEWS_MAX_ITEMS", "HELMUT_ANBIETER_GOOGLE_MINUTE",
  "HELMUT_ANBIETER_GOOGLE_TAG"];
const google = u => /(^|[/.@])news\.google\./i.test(String(u));
const feed = q => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=de&gl=DE&ceid=DE:de`;
const weg = (id, rssUrls, mehr = {}) => ({ id, name: id, retrievalPathId: "rp-" + id, type: "media", category: "probe", active: true,
  crawlMethod: "rss", url: rssUrls[0], rssUrl: rssUrls[0], rssUrls, ...mehr });
const tests = [], test = (name, lauf) => tests.push([name, lauf]);

// Fängt http, https und fetch ab und nennt alle angefragten Adressen. Die Antwort ist ein leerer Feed.
async function mitNetz(lauf, body = "<rss><channel></channel></rss>") {
  const alt = [http.get, http.request, https.get, https.request, globalThis.fetch], rufe = [];
  const anfrage = (ziel, ...rest) => {
    rufe.push(typeof ziel === "string" || ziel instanceof URL ? String(ziel) : `https://${ziel.hostname || ziel.host}${ziel.path || ""}`);
    const req = new EventEmitter(), callback = rest.find(r => typeof r === "function");
    Object.assign(req, { write() {}, end() {}, setTimeout() {}, destroy() {} });
    queueMicrotask(() => { const res = new PassThrough(); Object.assign(res, { statusCode: 200, headers: {}, complete: true });
      if (callback) callback(res); else req.emit("response", res); res.end(body); });
    return req;
  };
  http.get = http.request = https.get = https.request = anfrage;
  globalThis.fetch = async ziel => { rufe.push(String(ziel?.url || ziel)); return new Response(body); };
  try { await lauf(rufe); return rufe; }
  finally { [http.get, http.request, https.get, https.request, globalThis.fetch] = alt; }
}
// Öffnet Rechteliste und letzte Netzschranke. Danach hält nur noch der Code selbst Google fern.
async function offen(lauf) {
  const zurueck = rechteOffen(), pruefeAbruf = Rechte.pruefeAbruf;
  Rechte.pruefeAbruf = () => Rechte.recht();
  try { return await lauf(); } finally { Rechte.pruefeAbruf = pruefeAbruf; zurueck(); }
}

test("Der Crawler ruft keinen der alten Google-Wege ab, auch nicht mit offener Rechteliste", async () => {
  const person = "Mara Beispiel";
  const quellen = [...altwege.map(w => ({ ...altquelle(w.id), active: true })),
    weg("gemischt-vorn", [feed("a"), "https://verlag.invalid/rss"]), weg("gemischt-hinten", ["https://verlag.invalid/rss", feed("a")]),
    weg("nur-seite", [], { url: "https://news.google.com/search?q=a", rssUrl: undefined, rssUrls: undefined }),
    weg("nur-html", [], { url: "https://news.google.com/search?q=a", rssUrl: undefined, rssUrls: undefined, crawlMethod: "html" }),
    weg("person", [feed(`"${person}" when:7d`), feed(`"${person}" when:3m`)], { type: "person", queryTerms: [person] })];
  A(quellen.length >= 164);
  await offen(async () => {
    const rufe = await mitNetz(async () => {
      const r = await C.crawlAllSources(quellen);
      A.equal(r.results.length, quellen.length);
      for (const q of r.results) { A.equal(q.ok, false, q.sourceId); A.match(q.error, /quellenrechte-gesperrt: news\.google\.com/); A.equal(T.classifyCrawlError(q.error), "rights-blocked"); }
    });
    A.deepEqual(rufe, []);
  });
});

test("Gegenprobe zur Gegenprobe: Derselbe Aufbau bemerkt einen echten Abruf, eine Google-Seitenadresse bleibt ungelesen", async () => {
  await offen(async () => {
    const rufe = await mitNetz(() => C.crawlAllSources([weg("erlaubt", ["https://verlag.invalid/rss"], { url: "https://news.google.com/search?q=a" })]));
    A.deepEqual(rufe, ["https://verlag.invalid/rss"]);
    A((await mitNetz(() => C.fetchUrl("https://news.google.com/rss/search?q=a", 0, { env: {} }))).some(google), "die Falle fängt Google");
  });
});

test("Ein Google-Link in einem erlaubten Feed wird nicht verfolgt", async () => {
  const body = `<rss><channel><item><title>Synthetische Nachricht zum Haushalt</title><link>https://news.google.com/rss/articles/CBMi_x?oc=5</link>`
    + `<pubDate>Fri, 01 Jan 2027 06:00:00 GMT</pubDate></item></channel></rss>`;
  await offen(async () => {
    const rufe = await mitNetz(async () => {
      const r = await C.crawlAllSources([weg("erlaubt", ["https://verlag.invalid/rss"])]);
      A.equal(r.results[0].ok, true); A(!r.rawItems.some(i => google(i.url)), "keine Google-Adresse als Artikel");
    }, body);
    A.deepEqual(rufe, ["https://verlag.invalid/rss"]);
  });
});

// Ein wartender Auftrag durch den echten Auftragskern.
async function auftrag(payload, tenantId = null) {
  let zeit = JETZT - 86400000;
  const queue = erzeugeSpeicherWarteschlange({ now: () => zeit }), verboten = name => async () => A.fail(name);
  const { id } = await queue.enqueue({ jobType: "source_fetch", idempotencyKey: "alt|" + payload.quelle.id + payload.art, tenantId,
    dueAt: new Date(zeit).toISOString(), freshnessWindow: "2027-01-01T00Z", maxAttempts: 5, payload });
  zeit = JETZT;
  const deps = { env: ENV, now: () => zeit, handler: P.HANDLER, klassen: {}, crawlAllSources: verboten("Abruf"),
    leseHeutigenQuellenplan: verboten("Tagesplan"), leseQuellenprofil: verboten("Profil"), lesePersonenkatalog: verboten("Katalog"),
    persistRohdokumente: verboten("Dokument"), enqueue: verboten("Folgeauftrag"), quellenbelegSpeicher: () => ({ lesen: async () => null, sichern: verboten("Quittung") }),
    extendLease: queue.extendLease, zurueckstellen: verboten("Vertagung"), finish: queue.finish };
  const claim = await queue.claim({ owner: "probe", limit: 1, leaseMs: 120000 });
  const r = await P.fuehreAuftragAus({ auftrag: claim.auftraege[0], deps, besitzer: "probe", restzeitMs: 60000 });
  zeit += 7 * 86400000;
  return { r, zeile: queue._zeilen.get(id), nochmal: (await queue.claim({ owner: "probe", limit: 1, leaseMs: 120000 })).auftraege.length };
}

test("Jeder Altauftrag endet beim ersten Mal endgültig: kein Abruf, keine Vertagung, kein Fehler, keine Wiederkehr", async () => {
  const person = "Mara Beispiel", p = fenster => ({ ...require("./fixtures/altes-personenarchiv")("mandat-x", person), rssUrl: feed(`"${person}" when:${fenster}`), rssUrls: [feed(`"${person}" when:${fenster}`)], active: true });
  const faelle = [...altwege.map(w => [{ art: "geteilt", quelle: { ...altquelle(w.id), active: true } }, null]),
    [{ art: "person-aktuell", quelle: p("7d") }, "mandat-x"], [{ art: "person-archiv", quelle: p("3m") }, "mandat-x"],
    [{ art: "geteilt", quelle: weg("gemischt", ["https://www.bundesrat.de/rss", feed("a")]) }, null]];
  const rufe = await mitNetz(async () => {
    for (const [payload, tenant] of faelle) {
      const { r, zeile, nochmal } = await auftrag(payload, tenant);
      A.equal(r.ausgang, "erledigt", payload.quelle.id); A.equal(zeile.status, "erledigt"); A.equal(zeile.last_error ?? null, null);
      A.equal(r.bilanz.zurueckgestellt, 0); A.equal(r.bilanz.endgueltigFehlgeschlagen, 0); A.equal(nochmal, 0);
    }
  });
  A.deepEqual(rufe, []);
});

test("Der Programmtext enthält keinen Google-Abruf mehr, nur benannte Leser alter Daten", () => {
  const dateien = ["server.js", "worker.js", "client.js", "sw.js"];
  for (const verz of ["lib", "api", "lambda"]) for (const d of fs.readdirSync(path.join(ROOT, verz), { recursive: true })) if (/\.m?js$/.test(d)) dateien.push(path.join(verz, d));
  const quelltext = dateien.map(d => [d, fs.readFileSync(path.join(ROOT, d), "utf8")]);
  A(quelltext.length > 100);
  // Nur noch die Fundstelle gespeicherter Dokumente wird verglichen (Abbauplan Schritt I).
  A.deepEqual(quelltext.filter(([, t]) => /https?:\/\/news\.google/.test(t)).map(([d]) => d).sort(),
    ["lib/helmut/radar-veroeffentlichungen.js"]);
  for (const [d, t] of quelltext) A(!/DotsSplashUi|resolveArticleUrl|createGoogleNewsGate|googleHardeningConfig|postForm|HELMUT_SUCHWEGAUSZUEGE\b(?!_HOSTS)|process\.env\.HELMUT_(GOOGLE|ANBIETER_GOOGLE)/.test(t), d);
  for (const s of ALTSCHALTER) for (const [d, t] of quelltext) A(!t.includes(s), `${d}: ${s}`);
});

test("Alte Schalter, gesetzt, leer oder unbrauchbar, verhindern keinen Start und ändern keine Grenze", () => {
  const probe = `const s=require("./lib/helmut/anbieter-steuerung"),g=require("./lib/helmut/quellen-abrufgrenze");
    for (const m of ["crawler","scheduler","scalable-pipeline","worker-betrieb","storage"]) require("./lib/helmut/"+m);
    console.log(JSON.stringify([s.STANDARD_GRENZEN,g.sharedPathWindowMs(),g.sharedFetchLedger()!==null]));`;
  const basis = Object.fromEntries(Object.entries(process.env).filter(([k]) => !ALTSCHALTER.includes(k) && !k.startsWith("HELMUT_SHARED_PATH")));
  const ausgaben = [null, "", "off", "kaputt", "-1", "9"].map(wert => {
    const r = spawnSync(process.execPath, ["-e", probe], { cwd: ROOT, encoding: "utf8",
      env: { ...basis, ...(wert === null ? {} : Object.fromEntries(ALTSCHALTER.map(s => [s, wert]))) } });
    A.equal(r.status, 0, r.stderr); return r.stdout.trim().split("\n").at(-1);
  });
  A.equal(new Set(ausgaben).size, 1, ausgaben.join("\n")); A.match(ausgaben[0], /900000,true\]$/);
});

test("Die Personensuche liest den öffentlichen Namen aus der GDELT-Zeile; eine zurückgekehrte Google-Zeile öffnet sie nicht", () => {
  const S = require("../lib/helmut/oeffentliche-suchbegriffe"), M = require("../lib/helmut/quellenarchitektur/model");
  const { personalPackageKeyFor } = require("../lib/helmut/quellenarchitektur/profile-packages");
  const zeile = (method, publisher_id, url) => ({ packages: [{ id: "p", key: personalPackageKeyFor("mandat-x"), status: "active" }],
    packagePaths: [{ package_id: "p", retrieval_path_id: "rp-mandat-x-news" }],
    retrievalPaths: [{ id: "rp-mandat-x-news", legacy_source_id: "mandat-x-news", status: "needs_review", activation_mode: "auto", method, publisher_id, url }] });
  const gdelt = require("../lib/helmut/gdelt-suche");
  A.equal(S.katalogPersonenname("mandat-x", zeile("googlenews_search", M.GOOGLE_NEWS_PUBLISHER_ID, feed('"Mara Beispiel" when:7d'))), "");
  A.equal(S.katalogPersonenname("mandat-x", zeile("rss", M.GDELT_PUBLISHER_ID, feed('"Mara Beispiel" when:7d'))), "", "Google-Adresse unter GDELT-Kennung");
  A.equal(S.katalogPersonenname("mandat-x", zeile("rss", M.GDELT_PUBLISHER_ID, gdelt.suchadresse('"Mara Beispiel"'))), "Mara Beispiel");
  const neu = require("../lib/helmut/scheduler").personNewsSource({ id: "mandat-x", fullName: "Mara Beispiel" });
  A(gdelt.istGdeltQuelle(neu)); A(!google(JSON.stringify(neu)));
});

(async () => {
  let fehler = 0;
  for (const [name, lauf] of tests) {
    try { await lauf(); console.log("ok - " + name); } catch (error) { fehler++; console.error("NICHT OK - " + name + "\n", error); }
  }
  console.log(`${tests.length - fehler}/${tests.length} Gegenproben: kein Abruf von Google News`);
  if (fehler) process.exitCode = 1;
})();
