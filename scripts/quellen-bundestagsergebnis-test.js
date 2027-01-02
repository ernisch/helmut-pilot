"use strict";

// Plenarseiten des Bundestags: Das Ergebnis löst die Ankündigung derselben Adresse ab.
// Anlass: Am 19.12.2026 lag das Ergebnis einer Abstimmung im Archiv, gezeigt wurde nur die
// Ankündigung. Alle Texte sind erfunden. Kein Netz, kein Modell, lokale PostgREST-Attrappe.
const A = require("node:assert/strict"), http = require("node:http");
Object.assign(process.env, { SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "nur-lokale-attrappe",
  HELMUT_V3_STORE: "1", HELMUT_STORAGE_BACKEND: "supabase", HELMUT_STORE_CACHE_MS: "0", HELMUT_SUPABASE_TIMEOUT_MS: "3000",
  HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on" });
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const S = require("../lib/helmut/storage"), D = require("../lib/helmut/dedup"), R = require("../lib/helmut/roh-quellenstaende");
const P = require("../lib/helmut/scalable-pipeline"), U = require("../lib/helmut/understanding"), B = require("../lib/helmut/briefing-sachbelege");
const { neuereBundestagsseite } = require("../lib/helmut/quellenstand-bindung");

const SEITE = "https://www.bundestag.de/dokumente/textarchiv/2026/kw51-de-beispielrente-1000001";
const JETZT = Date.parse("2026-12-19T00:05:00Z");
const REDEN = Array.from({ length: 14 }, (_, n) => `Rednerin ${n + 1} erläuterte in der Aussprache ausführlich die Haltung ihrer Fraktion zu den vorgelegten Anträgen.`).join(" ");
const VORHER = `Der Bundestag stimmt am Freitag, 18. Dezember 2026, über mehrere Anträge der Beispielfraktion zur Rente ab. ${REDEN}`;
const TITELSATZ = "In jeweils namentlicher Abstimmung wurden die Anträge der Beispielfraktion mit den Titeln „Keine weitere Erhöhung der Beispielgrenze“ (21/1(Dokument, öffnet ein neues Fenster)), „Beispielrente für langjährig Versicherte erhalten“ (21/2) sowie „Beispielteilzeit weiterhin ermöglichen“ (21/3) im Anschluss an die Debatte abgelehnt.";
const NACHHER = `Der Bundestag hat sich am Freitag, 18. Dezember 2026, mit der Rentenpolitik befasst. ${TITELSATZ} ${REDEN}`;
const ankuendigung = (mehr = {}) => ({ title: "Anträge zur Rentenpolitik werden abgestimmt", url: SEITE, linkType: "direct", summary: VORHER,
  content: VORHER, sourceId: "bt-fach-wahlpruefung-rss", sourceName: "Bundestag Ausschuss", sourceType: "bundestag",
  retrievalPathId: "rp-bt-fach-wahlpruefung-rss", publishedAt: null, retrievedAt: "2026-12-16T23:16:00Z", ...mehr });
const ergebnis = (mehr = {}) => ({ ...ankuendigung(), title: "Oppositionsanträge zur Rentenpolitik abgelehnt", summary: NACHHER, content: NACHHER,
  sourceId: "bundestag", sourceName: "Bundestag", retrievalPathId: "rp-bundestag", publishedAt: "2026-12-18T09:10:00Z",
  retrievedAt: "2026-12-19T00:01:00Z", ...mehr });
const ID = D.toRawDocumentRow(ankuendigung()).id;

const db = { roh: new Map(), archiv: new Map(), vorPatch: null, patches: 0 };
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const url = new URL(req.url, "http://127.0.0.1"), q = url.searchParams, tabelle = url.pathname.replace("/rest/v1/", "");
    const antwort = (code, wert) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(wert == null ? "" : JSON.stringify(wert)); };
    if (tabelle === "raw_documents" && req.method === "POST") {
      const neu = [JSON.parse(body)].flat().filter(z => !db.roh.has(z.id));
      for (const z of neu) db.roh.set(z.id, z);
      return antwort(201, neu.map(z => ({ id: z.id })));
    }
    if (tabelle === "raw_documents" && req.method === "GET")
      return antwort(200, (q.get("id").match(/rd-[a-f0-9]{64}/g) || []).map(id => db.roh.get(id)).filter(Boolean));
    if (tabelle === "raw_documents" && req.method === "PATCH") {
      db.vorPatch?.(); db.patches++;
      const id = q.get("id").slice(3), alt = db.roh.get(id);
      const passt = alt && [...q].every(([k, v]) => k === "select" || (v === "is.null" ? alt[k] == null : v === "not.is.null" ? alt[k] != null
        : v === "eq." + (k === "raw" ? JSON.stringify(alt[k]) : alt[k])));
      if (passt) db.roh.set(id, { ...alt, ...JSON.parse(body) });
      return antwort(200, passt ? [{ id }] : []);
    }
    if (tabelle === "helmut_store" && req.method === "GET") {
      const id = q.get("id").replace(/^eq\./, "");
      return antwort(200, db.archiv.has(id) ? [{ id, data: db.archiv.get(id) }] : []);
    }
    if (tabelle === "helmut_store" && req.method === "POST") {
      const z = JSON.parse(body);
      if (db.archiv.has(z.id)) return antwort(409, { message: "duplicate" });
      db.archiv.set(z.id, z.data);
      return antwort(201, null);
    }
    return antwort(200, []);
  });
});
const leere = () => { db.roh.clear(); db.archiv.clear(); db.vorPatch = null; db.patches = 0; };
const speichere = (...items) => S.persistiereRohdokumenteWarteschlange(items, { tagesauswahl: true });

const tests = [], test = (name, fn) => tests.push([name, fn]);

test("Der Plenarfeed des Bundestags wird abgerufen und liefert Datum und vollen Text", async () => {
  const bundestag = require("../lib/helmut/sources").v1Sources.find(q => q.id === "bundestag");
  const feed = `<rss version="2.0"><channel><item><title>Oppositionsanträge zur Rentenpolitik abgelehnt</title><link>${SEITE}</link>`
    + `<description><![CDATA[${NACHHER}]]></description><pubDate>Fri, 18 Dec 2026 10:10:00 +0100</pubDate></item></channel></rss>`;
  const { results: [r] } = await require("../lib/helmut/crawler").crawlAllSources([{ ...bundestag, active: true, retrievalPathId: "rp-bundestag" }],
    { fetchUrl: async url => ({ status: 200, body: url.endsWith("/aktuellethemen.rss") ? feed : '<rss version="2.0"><channel></channel></rss>' }) });
  A.equal(r.items.length, 1); A.equal(r.rssBuendelBestaetigt, true);
  const row = D.toRawDocumentRow(r.items[0]);
  A.equal(row.id, ID); A.equal(new Date(row.published_at).toISOString(), "2026-12-18T09:10:00.000Z"); A.ok(row.summary.length > 1400);
});

test("Das Ergebnis löst die Ankündigung ab, beide Fassungen bleiben im Archiv", async () => {
  leere();
  const vorher = await speichere(ankuendigung()), altStand = vorher.quellenstaende[ID];
  let archiviert = false;
  db.vorPatch = () => { archiviert = [...db.archiv.values()].some(z => JSON.stringify(z).includes("Rentenpolitik abgelehnt")); };
  const nachher = await speichere(ergebnis()), neuStand = nachher.quellenstaende[ID], row = db.roh.get(ID);
  A.equal(archiviert, true, "neue Fassung liegt vor dem Schreiben im Archiv");
  A.equal(nachher.ok, true, JSON.stringify(nachher)); A.notEqual(neuStand, altStand); A.equal(db.roh.size, 1); A.equal(db.patches, 1);
  A.deepEqual([row.title, row.summary, row.published_at, row.source_id, row.raw.retrievalPathId],
    ["Oppositionsanträge zur Rentenpolitik abgelehnt", NACHHER, "2026-12-18T09:10:00Z", "bundestag", "rp-bundestag"]);
  A.equal((await S.ladeRohdokumentStaende([ID], { [ID]: neuStand }))[0].title, row.title);
  A.equal((await R.erzeuge({ request: async url => { const id = new URL(url, "http://x").searchParams.get("id").slice(3);
    return db.archiv.has(id) ? [{ id, data: db.archiv.get(id) }] : []; }, storeId: "main" }).lesen(ID, altStand)).title, ankuendigung().title);
  // Derselbe Feed am nächsten Tag schreibt nichts mehr um.
  A.equal((await speichere(ergebnis({ retrievedAt: "2026-12-20T00:01:00Z" }))).quellenstaende[ID], neuStand); A.equal(db.patches, 1);
});

// Archivierte Fassungen des Feeds aus 2026: Ankündigung und Beschluss trugen denselben Zeitstempel,
// andere Ankündigungen einen nach dem Abruf.
test("Ein Ergebnis ohne neues Datum kommt an, unveränderte Seiten werden nicht neu geschrieben", async () => {
  const frueh = "2026-12-18T00:01:00Z", tag = "2026-12-18T09:10:00Z";
  for (const datum of [tag, "2026-12-18T23:55:00Z"]) {
    leere(); await speichere(ergebnis({ title: ankuendigung().title, summary: VORHER, content: VORHER, publishedAt: datum, retrievedAt: frueh }));
    const out = await speichere(ergebnis());
    A.equal(out.ok, true, datum); A.equal(db.patches, 1); A.equal(db.roh.get(ID).title, ergebnis().title); A.equal(db.roh.get(ID).published_at, tag);
    await speichere(ergebnis({ retrievedAt: "2026-12-20T00:01:00Z" })); A.equal(db.patches, 1);
    // Eine spätere Textkorrektur unter gleicher Überschrift und gleichem Datum zählt ebenfalls.
    const korrektur = NACHHER.replace("befasst.", "ausführlich befasst.");
    await speichere(ergebnis({ summary: korrektur, content: korrektur, retrievedAt: "2026-12-21T00:01:00Z" })); A.equal(db.roh.get(ID).summary, korrektur);
  }
});

test("Hat ein anderer Lauf die Zeile inzwischen geändert, wird nichts überschrieben und der Fehler gemeldet", async () => {
  leere(); await speichere(ankuendigung());
  db.vorPatch = () => db.roh.set(ID, { ...db.roh.get(ID), retrieved_at: "2026-12-18T23:59:00Z" });
  const out = await speichere(ergebnis());
  A.equal(out.ok, false); A.equal(out.quellenstaende[ID], undefined); A.equal(out.artikelFehler[0].id, ID);
  A.equal(db.roh.get(ID).title, ankuendigung().title);
});

test("Nur der spätere, datierte Feed des Bundestags löst eine Fassung ab", () => {
  const neu = D.toRawDocumentRow(ergebnis()), alt = D.toRawDocumentRow(ankuendigung()), z = (o, mehr) => ({ ...o, ...mehr });
  A.equal(neuereBundestagsseite(neu, alt), true);
  A.equal(neuereBundestagsseite(neu, z(alt, { published_at: "2026-12-16T09:00:00Z" })), true);
  A.equal(neuereBundestagsseite(neu, z(alt, { published_at: "2026-12-18T12:00:00Z", summary: null })), true);
  A.equal(neuereBundestagsseite(neu, z(alt, { published_at: neu.published_at })), true);
  A.equal(neuereBundestagsseite(neu, z(alt, { published_at: "2026-12-18T12:00:00Z" })), true, "Datum nach dem Abruf");
  for (const [name, n, a] of [["unveränderter Inhalt", neu, z(neu, { retrieved_at: "2026-12-18T12:00:00Z" })],
    ["neuere gespeicherte Fassung", neu, z(alt, { published_at: "2026-12-18T12:00:00Z", retrieved_at: "2026-12-18T23:00:00Z" })],
    ["ohne Datum", z(neu, { published_at: null }), alt], ["Datum in der Zukunft", z(neu, { published_at: "2026-12-20T09:00:00Z" }), alt],
    ["früher gelesen", z(neu, { retrieved_at: "2026-12-15T00:00:00Z", published_at: "2026-12-14T00:00:00Z" }), alt],
    ["ohne Text", z(neu, { summary: null }), alt], ["andere Quelle", z(neu, { source_id: "bt-fach-wahlpruefung-rss" }), alt],
    ["fremder Weg", z(neu, { raw: { retrievalPathId: "rp-fremd" } }), alt], ["fremder Name", z(neu, { source_name: "Beispielzeitung" }), alt],
    ["Suchtreffer", neu, z(alt, { link_type: "search" })], ["andere Adresse", z(neu, { url: SEITE + "2" }), alt],
    ["keine Plenarseite", ...[neu, alt].map(o => z(o, { url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1", canonical_url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1" }))]])
    A.equal(neuereBundestagsseite(n, a), false, name);
});

test("Der Quellenabruf reiht genau das Ergebnis zur Auswertung ein", async () => {
  leere(); await speichere(ankuendigung());
  const auftraege = [], items = [ergebnis()];
  const out = await P.HANDLER.source_fetch({ id: "abruf", freshnessWindow: "2026-12-19T00Z", payload: { art: "geteilt", quelle: { id: "fixture-bundestag" } } }, {
    env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" }, now: () => JETZT, hardeningConfig: () => ({ enabled: false }),
    crawlAllSources: async () => ({ rawItems: structuredClone(items), results: [{ ok: true, items: structuredClone(items) }] }),
    persistRohdokumente: rohitems => S.persistiereRohdokumenteWarteschlange(rohitems, { tagesauswahl: true }),
    ladeRohdokumentStaende: (ids, staende) => S.ladeRohdokumentStaende(ids, staende), klassen: { belege: async () => ({ erlaubt: true, slot: "t" }), gebeFrei: async () => {} },
    enqueue: async job => { auftraege.push(job); return { verfuegbar: true, id: "job-" + auftraege.length, neu: true }; }
  }, { auftragsDeadlineMs: JETZT + 120000 });
  A.equal(out.abrufErgebnis.art, "rohfassungen", JSON.stringify(out)); A.equal(auftraege.length, 1);
  A.deepEqual(auftraege[0].payload.quellenstaende, { [ID]: R.standHash(db.roh.get(ID)) }); A.equal(auftraege[0].payload.artikelFehler, undefined);
});

test("Der bisherige Eintrag wird fortgeschrieben, auch wenn die neue Überschrift anders lautet", async () => {
  const alt = D.toRawDocumentRow(ankuendigung()), neu = D.toRawDocumentRow(ergebnis());
  const ko = { id: "ko-vg-ankuendigung", vorgang_id: "vg-ankuendigung", ko_version: 3, source_document_count: 1, headline: alt.title,
    status: "neu", understanding_status: "complete", updated_at: alt.retrieved_at };
  const deps = (mehr = {}) => ({ listVorgangCandidates: async () => [], getExisting: async () => null, listVorgangDocuments: async () => [neu],
    getExistingStreng: async id => id === ko.vorgang_id ? ko : null,
    findeAmtlicheDirektfassung: async id => id === ID ? { ko_id: ko.id, vorgang_id: ko.vorgang_id, ko_version: 3 } : null, ...mehr });
  const [cluster] = U.clusterRawDocuments([neu]);
  const treffer = await U.resolveVorgang(cluster, deps());
  A.equal(treffer.resolution, "bestand", JSON.stringify(treffer.spuren)); A.equal(treffer.existing.id, ko.id);
  A.equal((await U.resolveVorgang(cluster, deps({ findeAmtlicheDirektfassung: async () => null }))).resolution, "neu");
  const stoerung = await U.resolveVorgang(cluster, deps({ findeAmtlicheDirektfassung: async () => { throw Error("Leseweg gestört"); } }));
  A.equal(stoerung.resolution, "bestand-lesefehler"); A.equal(stoerung.begruendung, "bundestagsseite-lesefehler");
  A.equal((await U.resolveVorgang(cluster, deps({ findeAmtlicheDirektfassung: async () => { throw Error("amtliche-direktfassung-bestand-mehrdeutig"); } }))).resolution, "neu");
  // Auch die eigene Seite einer Behörde bleibt mit neuem Titel derselbe Eintrag.
  const behoerde = { sourceId: "fach-beispiel-rss", sourceName: "Beispielamt", sourceType: "official", retrievalPathId: "rp-fach-beispiel-rss", url: "https://www.beispielamt.example/bericht" };
  const bericht = D.toRawDocumentRow(ergebnis({ ...behoerde, title: "Beispielbericht 51/2026" }));
  const amt = await U.resolveVorgang(U.clusterRawDocuments([bericht])[0], deps({ listVorgangDocuments: async () => [D.toRawDocumentRow(ankuendigung(behoerde))],
    findeAmtlicheDirektfassung: async id => id === bericht.id ? { ko_id: ko.id, vorgang_id: ko.vorgang_id, ko_version: 3 } : null }));
  A.equal(amt.resolution, "bestand", JSON.stringify(amt.spuren)); A.equal(amt.existing.id, ko.id);
  // Andere Quellen fragen den zusätzlichen Leseweg nicht.
  const fremd = D.toRawDocumentRow(ergebnis({ url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1000002" }));
  A.equal((await U.resolveVorgang(U.clusterRawDocuments([fremd])[0], deps({ findeAmtlicheDirektfassung: async () => A.fail("nicht fragen") }))).resolution, "neu");
});

// Ein liegen gebliebener Auftrag trägt den Stand der Ankündigung. Läuft er erst nach dem Ergebnis, darf er es nicht überschreiben.
test("Ein alter Auftrag zur Ankündigung überschreibt das gespeicherte Ergebnis nicht", async () => {
  const lauf = async stand => { let gelesen = null, grund = null;
    try { await P.HANDLER.document_understanding({ id: "auftrag", priority: 40, createdAt: "2026-12-19T00:02:00Z", freshnessWindow: "2026-12-19T00Z",
      payload: { dokumentIds: [ID], quellenstaende: { [ID]: stand } } }, { now: () => Date.parse("2026-12-19T00:10:00Z"),
      env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_VERSTEHEN_CAS: "on" },
      ladeRohdokumente: S.getRawDocumentsByIds, ladeRohdokumentStaende: S.ladeRohdokumentStaende,
      eagerUnderstanding: async docs => { gelesen = docs[0].summary; throw Error("modellgrenze"); } }, {});
    } catch (error) { grund = error.message; }
    return { gelesen, grund }; };
  const e = ergebnis();
  for (const [fall, alt] of [["nur der Text ist neu", {}], ["neue Überschrift", { title: ankuendigung().title }], ["neues Datum", { publishedAt: "2026-12-17T09:10:00Z" }]]) {
    leere(); await speichere(ergebnis({ summary: VORHER, content: VORHER, retrievedAt: "2026-12-18T10:00:00Z", ...alt }));
    const alterStand = R.standHash(db.roh.get(ID));
    A.equal((await lauf(alterStand)).gelesen, VORHER, fall + ": ohne Ergebnis wird die Ankündigung ausgewertet");
    await speichere(e); A.equal(db.roh.get(ID).summary, e.summary, fall);
    A.deepEqual(await lauf(alterStand), { gelesen: null, grund: "nicht-mehr-relevant: neuere-bundestagsseite" }, fall);
    A.equal((await lauf(R.standHash(db.roh.get(ID)))).gelesen, e.summary, fall + ": der neue Auftrag liest das Ergebnis");
  }
  // Der Abschluss ist gewollt: kein Betriebsfehler, keine Wiederholung.
  A.equal(P.istEndgueltig("nicht-mehr-relevant: neuere-bundestagsseite"), true);
  A.equal(require("../lib/helmut/quellen-abschluss").abschlussKlasse("nicht-mehr-relevant: neuere-bundestagsseite"), "gewollt");
});

test("Dieselbe Seite bleibt derselbe Vorgang, auch bei anderer Wortwahl und Wochen später", async () => {
  const neu = D.toRawDocumentRow(ergebnis()), [cluster] = U.clusterRawDocuments([neu]);
  const ko = (n, mehr = {}) => ({ id: `ko-vg-${n}`, vorgang_id: `vg-${n}`, ko_version: 1, source_document_count: 1, headline: "Beispiel", status: "neu",
    understanding_status: "complete", updated_at: `2026-12-1${n % 9}T00:00:00Z`, ...mehr });
  const seite = ko("seite", { updated_at: "2026-01-01T00:00:00Z" }), gelesen = [];
  const loese = bestand => { gelesen.length = 0; return U.resolveVorgang(cluster, { getExisting: async () => null,
    findVorgangCandidates: async () => Array.from({ length: 9 }, (_, n) => ko(n)), getExistingStreng: async id => id === "vg-seite" ? seite : null,
    listVorgangDocuments: async id => { gelesen.push(id); return id === seite.id ? bestand : []; }, hatVorgangDokumentLink: async () => false,
    findeAmtlicheDirektfassung: async () => ({ ko_id: seite.id, vorgang_id: "vg-seite", ko_version: 1 }) }); };
  const kurz = D.toRawDocumentRow(ankuendigung({ title: "Debatte am Freitag", summary: "Im Plenum steht am Vormittag eine Aussprache an.", content: "" }));
  const lange = D.toRawDocumentRow(ankuendigung({ publishedAt: "2026-11-20T09:00:00Z", retrievedAt: "2026-11-21T00:01:00Z" }));
  for (const alt of [kurz, lange]) {
    A.equal(alt.id, ID);
    const out = await loese([alt]);
    A.deepEqual([out.resolution, out.vorgangId, out.begruendung], ["bestand", "vg-seite", "dokumente:gleiche-bundestagsseite"], alt.title);
    A.equal(gelesen[0], seite.id, "der gebundene Eintrag wird vor allen anderen geprüft");
  }
  // Trägt der Eintrag inzwischen eine andere Seite, zählt wieder nur der Inhalt.
  const fremd = await loese([{ ...kurz, id: "rd-" + "a".repeat(64), url: SEITE + "2", canonical_url: SEITE + "2" }]);
  A.notEqual(fremd.vorgangId === "vg-seite" && fremd.resolution === "bestand", true);
});

test("Die Karte beginnt am Seitenanfang und nennt das Ergebnis auch bei langen Sätzen", () => {
  const row = D.toRawDocumentRow(ergebnis()), beleg = B.original([row], {}, new Date("2026-12-19T06:00:00Z"));
  A.ok(beleg.text.startsWith("Der Bundestag hat sich am Freitag, 18. Dezember 2026,")); A.ok(beleg.text.includes("(21/1), „Beispielrente"));
  A.ok(beleg.text.includes("im Anschluss an die Debatte abgelehnt.")); A.ok(beleg.text.length <= 600, String(beleg.text.length));
  const kurzeSaetze = "Der Bundestag hat den Antrag am Freitag abgelehnt. Die Beispielfraktion stimmte dafür. Die übrigen Fraktionen stimmten dagegen. Der Ausschuss hatte die Ablehnung empfohlen.";
  A.equal(B.original([D.toRawDocumentRow(ergebnis({ summary: kurzeSaetze, content: kurzeSaetze }))], {}, new Date("2026-12-19T06:00:00Z")).text, kurzeSaetze);
  const q = { name: "Bundestag", title: row.title, url: row.url, linkType: "direct", publishedAt: row.published_at, summary: row.summary };
  const karte = { id: "i", vorgangId: "v", decision: "Beobachten", finalScore: 60, title: row.title, displayTitle: row.title, summary: beleg.text,
    whyItMatters: "", url: row.url, primarySource: q, sources: [q] };
  A.equal(B.briefingsAusgabe({ engine: "v3", sachbelegVersion: 1, lageBriefing: { paragraphs: [], vorgaenge: [] }, items: [karte] }, new Date(JETZT)).items[0].summary, beleg.text);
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
