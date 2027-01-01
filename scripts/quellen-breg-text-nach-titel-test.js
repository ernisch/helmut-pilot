"use strict";

// Zwei Wege liefern dieselbe Mitteilung der Bundesregierung: der RSS-Feed nur mit Überschrift (keine Textfreigabe), die offene
// Datei auf GovData später mit Text. Ausgewertet werden muss die Textfassung, genau einmal und ohne Eingangsfehler.
// Echter Abruf-, Speicher- und Auftragspfad gegen eine lokale PostgREST-Attrappe. Alle Texte sind erfunden.
const A = require("node:assert/strict"), http = require("node:http"), { randomUUID } = require("node:crypto");
Object.assign(process.env, { SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "nur-lokale-attrappe",
  HELMUT_V3_STORE: "1", HELMUT_STORAGE_BACKEND: "supabase", HELMUT_STORE_CACHE_MS: "0", HELMUT_SUPABASE_TIMEOUT_MS: "3000",
  HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on" });
const S = require("../lib/helmut/storage"), D = require("../lib/helmut/dedup"), C = require("../lib/helmut/crawler");
const P = require("../lib/helmut/scalable-pipeline"), B = require("../lib/helmut/quellenstand-bindung");
const G = require("../lib/helmut/quellen-bundesregierung-govdata"), H = require("../lib/helmut/quellen-hinweis");

const STUNDE = 3600000, JETZT = Date.now(), iso = ms => new Date(ms).toISOString();
const ENV = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_SOURCE_MODE: "on", HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "",
  HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" };
const TEXT = "Das Bundeskabinett hat die Förderung der Beispielregionen verlängert. Die Mittel stehen ab dem Frühjahr bereit und werden jährlich überprüft.";
const adresse = nr => `https://www.bundesregierung.de/breg-de/aktuelles/beispielregionen-${nr}`;
const RSS = { ...require("../lib/helmut/sources").v1Sources.find(q => q.id === "bundesregierung"), retrievalPathId: "rp-bundesregierung" };
const DATEN = { ...G.QUELLE, retrievalPathId: "rp-" + G.ID };
const datum = ms => new Date(ms).toUTCString();
const rssFeed = (...m) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Bundesregierung kompakt</title>${m.map(([nr, titel, ms]) =>
  `<item><title>${titel}</title><link>${adresse(nr)}</link><description>${TEXT}</description><pubDate>${datum(ms)}</pubDate></item>`).join("")}</channel></rss>`;
const xmlDatei = (...m) => `<?xml version="1.0" encoding="UTF-8"?><items>${m.map(([nr, titel, ms, text = TEXT]) =>
  `<item><title>${titel}</title><link>${adresse(nr).replace("https://www.bundesregierung.de", "")}</link><pubDate>${datum(ms)}</pubDate><text><![CDATA[<p>${text}</p>]]></text></item>`).join("")}</items>`;

// jsonb: kürzere Schlüssel zuerst, dann bytweise. Unabhängig vom Prüfling geschrieben.
const jsonb = v => Array.isArray(v) ? v.map(jsonb) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map(k => [k, jsonb(v[k])])) : v;
const zeitstempel = v => v == null ? v : iso(Date.parse(v)).replace(/(?:\.000)?Z$/, "+00:00");
const alsZeile = z => ({ ...z, ...(z.raw ? { raw: jsonb(z.raw) } : {}), published_at: zeitstempel(z.published_at), retrieved_at: zeitstempel(z.retrieved_at) });
const db = { roh: new Map(), archiv: new Map(), jobs: [], patches: 0, verliere: null };
const passt = (z, [k, f]) => f === "is.null" ? z[k] == null : f === "not.is.null" ? z[k] != null
  : f.startsWith("gte.") ? Date.parse(z[k]) >= Date.parse(f.slice(4))
    : f === "eq." + (z[k] && typeof z[k] === "object" ? JSON.stringify(z[k]) : z[k]);
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const url = new URL(req.url, "http://127.0.0.1"), q = url.searchParams, tabelle = url.pathname.replace("/rest/v1/", "");
    const filter = [...q].filter(([k]) => !["select", "order", "limit", "on_conflict"].includes(k));
    const antwort = (code, wert) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(wert)); };
    if (tabelle === "raw_documents" && req.method === "POST") {
      const neu = [JSON.parse(body)].flat().filter(z => !db.roh.has(z.id));
      for (const z of neu) db.roh.set(z.id, alsZeile(z));
      return antwort(201, neu.map(z => ({ id: z.id })));
    }
    if (tabelle === "raw_documents" && req.method === "GET") return antwort(200, (q.get("id").match(/rd-[a-f0-9]{64}/g) || [])
      .map(id => db.roh.get(id)).filter(Boolean).map(({ raw, ...z }) => ["*", "id,raw"].includes(q.get("select")) ? { ...z, raw }
        : { ...z, quellenabrufpfad: raw?.retrievalPathId ?? null, dip_quellfelder: raw?.helmutDipQuellfelder ?? null }));
    if (tabelle === "raw_documents" && req.method === "PATCH") {
      const alt = db.roh.get(q.get("id").slice(3)), ok = alt && filter.every(f => passt(alt, f));
      if (ok) { db.patches++; db.roh.set(alt.id, alsZeile({ ...alt, ...JSON.parse(body) })); }
      return antwort(200, ok ? [{ id: alt.id }] : []);
    }
    if (tabelle === "helmut_store" && req.method === "GET") {
      const id = (q.get("id") || "").replace(/^eq\./, "");
      return antwort(200, db.archiv.has(id) ? [{ id, data: db.archiv.get(id) }] : []);
    }
    if (tabelle === "helmut_store" && req.method === "POST") {
      const z = JSON.parse(body);
      if (db.verliere?.(z)) return antwort(400, { message: "abgewiesen" });
      db.archiv.set(z.id, jsonb(z.data));
      return antwort(201, [{ id: z.id, data: db.archiv.get(z.id) }]);
    }
    if (tabelle === "helmut_jobs") {
      const treffer = db.jobs.filter(z => filter.every(f => passt(z, f)));
      if (req.method === "PATCH") for (const z of treffer) Object.assign(z, JSON.parse(body), { updated_at: iso(JETZT + ++db.patches) });
      return antwort(200, treffer);
    }
    return antwort(200, []);
  });
});
const leere = () => { db.roh.clear(); db.archiv.clear(); db.jobs = []; db.patches = 0; db.verliere = null; };
const leereJobs = () => { db.jobs = []; };
const speichere = (...items) => S.persistiereRohdokumenteWarteschlange(items, { tagesauswahl: true });
const jobZeile = (job, mehr = {}) => ({ id: randomUUID(), job_type: job.jobType, tenant_id: null, idempotency_key: job.idempotencyKey, payload: job.payload,
  status: "wartend", last_error: null, attempts: 0, max_attempts: job.maxAttempts ?? 3, priority: job.priority ?? 80, finished_at: null, due_at: iso(JETZT),
  created_at: iso(JETZT), updated_at: iso(JETZT), lease_owner: null, lease_expires_at: null, quellen_prioritaet_tag: null,
  freshness_window: null, last_seen_window: null, ...mehr });
const enqueue = async job => {
  const alt = db.jobs.find(z => z.idempotency_key === job.idempotencyKey);
  if (!alt) db.jobs.push(jobZeile(job));
  return { verfuegbar: true, id: (alt || db.jobs.at(-1)).id, neu: !alt };
};
async function lauf(quelle, body, abrufMs = JETZT) {
  const items = (await C.crawlSource(quelle, { fetchUrl: async url => ({ body, finalUrl: url }) }))
    .map(item => ({ ...item, retrievedAt: iso(abrufMs) }));
  return P.HANDLER.source_fetch({ id: randomUUID(), tenantId: null, freshnessWindow: iso(JETZT).slice(0, 10) + "T00Z", firstDueAt: iso(JETZT),
    payload: { art: "geteilt", quelle } }, { env: ENV, now: Date.now, request: S.supabaseRequest, enqueue,
    klassen: { belege: async () => ({ erlaubt: true, slot: "s" }), gebeFrei: async () => {} }, listFullProfiles: async () => [], hardeningConfig: () => ({}),
    crawlAllSources: async () => ({ rawItems: items, results: [{ sourceId: quelle.id, ok: true, status: "ok", items }] }),
    persistRohdokumente: S.persistiereRohdokumenteWarteschlange, ladeRohdokumentStaende: S.ladeRohdokumentStaende
  }, { auftragsDeadlineMs: Date.now() + 120000 });
}
const tests = [], test = (name, fn) => tests.push([name, fn]);
const NR = 2467001, TITEL = "Beispielregionen gestärkt", ERSCHIENEN = JETZT - 5 * STUNDE;
const rssLauf = (titel = TITEL, abruf = JETZT - 4 * STUNDE, ms = ERSCHIENEN) => lauf(RSS, rssFeed([NR, titel, ms]), abruf);
const dateiLauf = (text = TEXT, abruf = JETZT - 3 * STUNDE, titel = TITEL) => lauf(DATEN, xmlDatei([NR, titel, ERSCHIENEN, text]), abruf);
const zeile = () => [...db.roh.values()][0], fehler = () => db.jobs.filter(j => j.payload.artikelFehler);

test("Zuerst die Überschrift, dann der Text: Die Textfassung wird ausgewertet, ohne Eingangsfehler", async () => {
  leere(); const erster = (await rssLauf()).abrufErgebnis;
  A.deepEqual([zeile().source_id, zeile().summary], ["bundesregierung", null]);
  const zweiter = (await dateiLauf()).abrufErgebnis, id = zeile().id;
  A.deepEqual([db.roh.size, zweiter.art, zweiter.eingangsfehler, fehler().length], [1, "rohfassungen", undefined, 0]);
  A.deepEqual([zeile().source_id, zeile().raw.retrievalPathId, zeile().summary], [G.ID, "rp-" + G.ID, TEXT]);
  A.equal(H.quellenhinweis(zeile()).scope, "licensed_rss_excerpt", "Lizenzbeleg und Spalten passen zusammen");
  const { stand } = zweiter.analyse[0]; A.notEqual(stand, erster.analyse[0].stand);
  A.equal((await S.ladeRohdokumentStaende([id], { [id]: stand }))[0].summary, TEXT);
  // Der alte Auftrag zur Überschrift endet ohne Auswertung. Es bleibt genau ein Auftrag mit Text.
  await A.rejects(P.HANDLER.document_understanding(P.einzelArtikelAuftrag({ id, stand: erster.analyse[0].stand }), { env: { ...ENV, HELMUT_VERSTEHEN_CAS: "on" },
    now: Date.now, ladeRohdokumente: async () => [], ladeRohdokumentStaende: S.ladeRohdokumentStaende }, {}), /^Error: nicht-mehr-relevant/);
});

test("Jeder weitere Abruf beider Wege nutzt denselben Auftrag", async () => {
  leere(); await rssLauf(); const { jobId } = (await dateiLauf()).abrufErgebnis.analyse[0], jobs = db.jobs.length, patches = db.patches;
  for (const r of [await dateiLauf(TEXT, JETZT - 2 * STUNDE), await rssLauf(TITEL, JETZT - STUNDE)]) {
    A.equal(r.abrufErgebnis.art, "rohfassungen"); A.deepEqual(r.abrufErgebnis.analyse.map(a => a.jobId), [jobId]);
  }
  A.deepEqual([db.jobs.length, db.patches, zeile().summary], [jobs, patches, TEXT]);
});

test("Zuerst der Text, dann die Überschrift: Die Textfassung bleibt stehen", async () => {
  leere(); const { jobId } = (await dateiLauf()).abrufErgebnis.analyse[0];
  const r = (await rssLauf(TITEL, JETZT - STUNDE)).abrufErgebnis;
  A.deepEqual([r.art, r.analyse.map(a => a.jobId), db.jobs.length, db.patches, zeile().source_id], ["rohfassungen", [jobId], 1, 0, G.ID]);
  // Nennt der RSS-Feed eine andere Überschrift, ist auch das kein Fehler und ändert den Text nicht.
  A.equal((await rssLauf("Mehr Geld für Regionen", JETZT, ERSCHIENEN + STUNDE)).abrufErgebnis.art, "rohfassungen");
  A.deepEqual([fehler().length, zeile().title, zeile().summary], [0, TITEL, TEXT]);
});

test("Ein älterer RSS-Stand mit Kurztext weicht der freigegebenen Textfassung", async () => {
  leere(); const alt = D.toRawDocumentRow({ title: TITEL, url: adresse(NR), content: "Ein früher gespeicherter Anreißer aus dem Feed nennt die Beispielregionen, den Beschluss und den Zeitplan.",
    sourceId: "bundesregierung", sourceName: "Bundesregierung", sourceType: "ministry", linkType: "direct", retrievalPathId: "rp-bundesregierung",
    publishedAt: iso(ERSCHIENEN), retrievedAt: iso(JETZT - 4 * STUNDE) });
  A.ok(alt.summary); db.roh.set(alt.id, alsZeile(alt));
  A.equal((await dateiLauf()).abrufErgebnis.art, "rohfassungen"); A.deepEqual([fehler().length, zeile().source_id, zeile().summary], [0, G.ID, TEXT]);
});

test("Eine spätere Korrektur in der Datei wird gelesen, auch mit neuer Überschrift", async () => {
  leere(); const erste = (await dateiLauf()).abrufErgebnis.analyse[0];
  const text = (await dateiLauf(TEXT + " Ergänzt wurde der Zeitplan.", JETZT - 2 * STUNDE)).abrufErgebnis;
  A.equal(text.art, "rohfassungen"); A.notEqual(text.analyse[0].stand, erste.stand);
  const titel = (await dateiLauf(TEXT + " Ergänzt wurde der Zeitplan.", JETZT - STUNDE, TITEL + " und ergänzt")).abrufErgebnis;
  A.equal(titel.art, "rohfassungen"); A.deepEqual([fehler().length, zeile().title], [0, TITEL + " und ergänzt"]);
});

test("Gezeigter und ausgewerteter Stand sind derselbe, auch wenn die Datei nur Text oder Datum korrigiert", async () => {
  const betrag = zahl => `Die Förderung der Beispielregionen steigt im kommenden Jahr auf ${zahl} Millionen Euro.`;
  const lies = (zahl, abruf, ms) => lauf(DATEN, xmlDatei([NR, TITEL, ms, betrag(zahl)]), abruf);
  for (const [name, zahl, ms] of [["Text", 40, ERSCHIENEN], ["Datum später", 10, ERSCHIENEN + STUNDE], ["Datum früher", 10, ERSCHIENEN - STUNDE], ["beides", 40, ERSCHIENEN + STUNDE]]) {
    leere(); const erste = (await lies(10, JETZT - 3 * STUNDE, ERSCHIENEN)).abrufErgebnis.analyse[0];
    const { art, analyse } = (await lies(zahl, JETZT - 2 * STUNDE, ms)).abrufErgebnis, id = zeile().id;
    A.deepEqual([art, fehler().length, db.jobs.length], ["rohfassungen", 0, 2], name);
    const [gelesen] = await S.ladeRohdokumentStaende([id], { [id]: analyse[0].stand });
    for (const doc of [zeile(), gelesen]) { // Zeile = Anzeige in Lage, Briefing und Vorgang
      A.deepEqual([doc.summary, Date.parse(doc.published_at)], [betrag(zahl), Math.floor(ms / 1000) * 1000], name);
      A.equal(H.quellenhinweis(doc).scope, "licensed_rss_excerpt", name);
    }
    // Der überholte Auftrag wird nicht mehr ausgewertet.
    await A.rejects(S.ladeRohdokumentStaende([id], { [id]: erste.stand }), /quellenstand-metadatenabweichung/, name);
    const patches = db.patches; await lies(zahl, JETZT - STUNDE, ms);
    A.deepEqual([db.jobs.length, db.patches], [2, patches], name + ": unverändert gelesen kostet nichts");
  }
});

test("Ein jüngerer RSS-Stand mit anderer Überschrift weicht der nachhängenden Datei nicht", async () => {
  for (const kurztext of [null, "Ein früher gespeicherter Anreißer aus dem Feed nennt die Beispielregionen, den Beschluss und den Zeitplan."]) {
    leere(); const rss = (await rssLauf("Neuer Zuschnitt der Beispielregionen", JETZT - 4 * STUNDE, ERSCHIENEN + STUNDE)).abrufErgebnis.analyse[0];
    if (kurztext) { db.roh.set(zeile().id, { ...zeile(), summary: kurztext }); leereJobs(); }
    const datei = (await dateiLauf()).abrufErgebnis;
    A.deepEqual([zeile().source_id, zeile().title, zeile().summary, fehler().length], ["bundesregierung", "Neuer Zuschnitt der Beispielregionen", kurztext, 0]);
    A.equal(datei.art, "rohfassungen"); A.equal(datei.eingangsfehler, undefined); A.equal(db.jobs.length, 1, "kein Auftrag für den überholten Text");
    if (!kurztext) A.deepEqual(datei.analyse.map(a => a.jobId), [rss.jobId]);
    // Zieht die Datei nach, gilt ihr Text.
    await lauf(DATEN, xmlDatei([NR, "Neuer Zuschnitt der Beispielregionen", ERSCHIENEN + STUNDE]), JETZT - STUNDE);
    A.deepEqual([zeile().source_id, zeile().summary, fehler().length], [G.ID, TEXT, 0]);
  }
  // Gleiche Überschrift ist dieselbe Mitteilung, auch wenn der Feed ein späteres Datum nennt.
  leere(); await rssLauf(TITEL, JETZT - 4 * STUNDE, ERSCHIENEN + STUNDE); await dateiLauf();
  A.deepEqual([zeile().source_id, zeile().summary, fehler().length], [G.ID, TEXT, 0]);
});

test("Gegenprobe: Ohne gültigen Lizenzbeleg, von fremder Quelle oder als ältere Lesung löst nichts ab", async () => {
  leere(); await dateiLauf(); const neu = zeile(); leere(); await rssLauf(); const alt = zeile();
  const loest = (n, a) => B.loestGespeicherteFassungAb({ ...neu, ...n }, { ...alt, summary: "Alter Kurztext aus dem Feed.", ...a });
  A.equal(loest({}, {}), true);
  for (const [name, n, a] of [["fremde Quelle alt", {}, { source_id: "bmas" }], ["fremde Quelle neu", { source_id: "probe" }, {}], ["falscher Weg", { raw: {} }, {}],
    ["ohne Text", { summary: null }, {}], ["andere Adresse", {}, { url: adresse(2467002) }], ["später gefunden", {}, { retrieved_at: iso(JETZT) }]])
    A.equal(loest(n, a), false, name);
  A.equal(B.loestGespeicherteFassungAb({ ...alt, retrieved_at: iso(JETZT) }, neu), false, "RSS löst die Datei nie ab");
  // 15 Minuten sind die belegte Feed-Toleranz. Erst danach macht eine andere Überschrift den Dateitext überholt.
  const andererTitel = minuten => loest({}, { title: "Neuer Zuschnitt der Beispielregionen", published_at: iso(Date.parse(neu.published_at) + minuten * 60000) });
  A.equal(andererTitel(15), true, "anderer Titel, 15 Minuten"); A.equal(andererTitel(16), false, "anderer Titel, 16 Minuten");
  // Ein veränderter Beleg kommt gar nicht erst in die Ablage.
  const [item] = await C.crawlSource(DATEN, { fetchUrl: async url => ({ body: xmlDatei([NR, TITEL, ERSCHIENEN]), finalUrl: url }) });
  await A.rejects(async () => S.persistiereRohdokumenteWarteschlange([{ ...item, content: "Ein untergeschobener Text ohne passenden Beleg zu den Beispielregionen.", summary: undefined }], { tagesauswahl: true }),
    /parlamentsdaten-herkunft/);
});

(async () => {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${server.address().port}`;
  let rot = 0;
  for (const [name, fn] of tests) try { await fn(); console.log("PASS " + name); } catch (error) { rot++; console.log("FAIL " + name + "\n" + (error.stack || error)); }
  await new Promise(r => server.close(r));
  console.log(`${tests.length - rot} von ${tests.length} Tests bestanden`);
  process.exit(rot ? 1 : 0);
})();
