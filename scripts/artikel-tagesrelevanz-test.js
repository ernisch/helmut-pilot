"use strict";

// Nur neue Eingangsfaelle, vorhandene synthetische Artikelformen und echter
// Quellenhandler. Kein historischer Mengenlauf, Netz, Modell oder Datenbank.
const A = require("node:assert/strict"), crypto = require("node:crypto");
const P = require("../lib/helmut/scalable-pipeline"), D = require("../lib/helmut/dedup"),
  R = require("../lib/helmut/roh-quellenstaende"), T = require("../lib/helmut/artikel-tagesrelevanz"),
  F = require("../lib/helmut/briefing-frische"), B = require("../lib/helmut/bundestag-artikelstand"),
  C = require("../lib/helmut/crawler"), S = require("../lib/helmut/source-demand");
const now = Date.parse("2026-11-14T04:00:00Z"), env = { HELMUT_SCALABLE_PIPELINE: "on" };
const args = process.argv.slice(2), nurOffene = args.length === 1 && args[0] === "--nur-offene";
A(args.length === 0 || nurOffene, "Unbekannte Auswahl darf keine Fachgruppen auslassen");
const bereitsBestanden = new Set([
  "Archiv bleibt vollstaendig gespeichert, nur geeigneter ausgewahlter Nachbar erhaelt Tagesauftrag",
  "Wiederabruf promotet historischen Bestand nicht und dupliziert keine aktuelle kostenpflichtige Arbeit",
  "Bestehender Vierzehntagehorizont bleibt unveraendert und nimmt keine Zukunft oder Abruffrische an"
]);
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
// Dieselben erfundenen Ausschussartikel wie in der Artikelkernfixture.
const item = (thema, datum) => ({ title: `Synthetischer Ausschussbericht ${thema}`,
  url: `https://example.invalid/${thema}`, sourceName: "Synthetische amtliche Quelle",
  sourceType: "official", content: "Der synthetische Ausschuss beriet einen Entwurf.",
  publishedAt: datum, retrievedAt: new Date(now).toISOString() });
const aktuell = item("arbeit", "2026-11-13T02:00:00Z"), alt = item("soziales", "2006-06-11T12:00:00Z"),
  ausserhalbAuswahl = item("umwelt", "2026-11-13T03:00:00Z");
function welt({ roh = [aktuell, alt], geladen = [aktuell, alt, ausserhalbAuswahl], art = "geteilt", modern = true } = {}) {
  const w = { archiv: new Map(), versionen: new Map(), jobs: [], calls: [], forbidden: [] };
  const fail = name => () => { w.forbidden.push(name); throw Error("Verboten: " + name); };
  w.source = { id: "synthetische-quelle", freshnessWindow: "2026-11-14T00Z",
    payload: { art, quelle: { id: "synthetisch" } } };
  w.deps = { env: modern ? env : {}, now: () => now, hardeningConfig: () => ({ enabled: false }),
    crawlAllSources: async () => ({ rawItems: roh, results: [{ ok: true, items: geladen }] }),
    persistRohdokumente: async items => {
      const rows = items.map(D.toRawDocumentRow), neu = rows.filter(r => !w.archiv.has(r.id));
      for (const row of rows) {
        if (!w.archiv.has(row.id)) w.archiv.set(row.id, structuredClone(row));
        w.versionen.set(R.standHash(row), structuredClone(row));
      }
      return { ok: true, neuIds: neu.map(r => r.id), bestaetigteIds: rows.map(r => r.id),
        quellenstaende: Object.fromEntries(rows.map(r => [r.id, R.standHash(r)])),
        quellenversionen: rows.map(r => ({ id: r.id, stand: R.standHash(r) })), fundstellenBestaetigt: true };
    }, enqueue: async job => {
      w.calls.push(structuredClone(job));
      const existing = w.jobs.find(j => j.idempotencyKey === job.idempotencyKey);
      if (existing) { existing.last_seen_window = job.freshnessWindow; return { verfuegbar: true, id: existing.id, neu: false }; }
      const saved = { ...structuredClone(job), last_seen_window: job.freshnessWindow, id: "job-" + w.jobs.length }; w.jobs.push(saved);
      return { verfuegbar: true, id: saved.id, neu: true };
    }, ladeRohdokumente: fail("Korpus"), ladeRohdokumentStaende: async (ids, staende) => {
      A.equal(ids.length, 1); const row = w.versionen.get(staende[ids[0]]);
      return row ? [structuredClone(row)] : [];
    },
    eagerUnderstanding: fail("Modell"), budget: { reserviere: fail("Modellreservierung") } };
  if (art === "person-archiv") {
    const S = require("../lib/helmut/scheduler");
    const profil = { id: "fixture-archiv", fullName: "Mara Beispiel", parliamentType: "Bundestag",
      party: "SPD", faction: "SPD", committees: ["Ausschuss für Arbeit und Soziales"], focusTopics: ["Rente"] };
    const quelle = S.personNewsSource(profil), feed = quelle.rssUrls[1];
    const pfadId = "rp-" + quelle.id;
    w.source.tenantId = profil.id;
    w.source.payload.quelle = { ...quelle, rssUrl: feed, rssUrls: [feed] };
    w.deps.leseQuellenprofil = async id => id === profil.id ? profil : null;
    w.deps.lesePersonenkatalog = async () => ({
      packages: [{ id: "pkg-fixture", key: "profil-" + profil.id, status: "active" }],
      packagePaths: [{ package_id: "pkg-fixture", retrieval_path_id: pfadId }],
      retrievalPaths: [{ id: pfadId, legacy_source_id: quelle.id,
        publisher_id: "aggregator-google-news", status: "healthy", activation_mode: "auto",
        method: "googlenews_search", url: quelle.rssUrl }]
    });
  }
  w.run = () => P.HANDLER.source_fetch(w.source, w.deps, { auftragsDeadlineMs: now + 120000 });
  return w;
}
let count = 0;
async function test(name, fn) {
  if (nurOffene && bereitsBestanden.has(name)) return;
  await fn(); count++; console.log("PASS " + name);
}
(async () => {
  if (nurOffene) console.log("WIEDERVERWENDET, NICHT ERNEUT AUSGEFUEHRT: erste drei Fachgruppen aus CI43537245306 am43282d1b.");
  await test("Archiv bleibt vollstaendig gespeichert, nur geeigneter ausgewahlter Nachbar erhaelt Tagesauftrag", async () => {
    const w = welt(), r = await w.run(), row = D.toRawDocumentRow(aktuell);
    A.equal(w.archiv.size, 3); A.equal(r.rohitems, 3); A.equal(r.bestaetigtOhneTagesauftrag, 2);
    A.equal(r.verstehensAuftraege, 1); A.equal(w.jobs.length, 1);
    A.deepEqual(w.jobs[0].payload, { dokumentIds: [row.id], quellenstaende: { [row.id]: R.standHash(row) } });
    A.equal(w.jobs[0].freshnessWindow, "2026-11-14T00Z"); A.equal(w.jobs[0].tenantId, null);
    A.deepEqual(w.forbidden, []);
  });
  await test("Nur der frueh eingeplante, exakt gebundene Morgenbericht uebernimmt die Analyseprioritaet", async () => {
    const { v1Sources } = require("../lib/helmut/sources");
    for (const id of ["deutschlandfunk-politik", "tagesschau-politik"]) {
      const feed = { ...v1Sources.find(s => s.id === id), retrievalPathId: "rp-" + id };
      for (const [quelle, priority, erwartet] of [
        [feed, 55, 55],
        [feed, 100, 60],
        [{ ...feed, retrievalPathId: "rp-fremd" }, 55, 60]
      ]) {
        const w = welt({ roh: [aktuell], geladen: [aktuell] });
        w.source.priority = priority;
        w.source.payload.quelle = quelle;
        // Der simulierte Novemberlauf liegt vor der späteren Rechtepause.
        // Auch die Rechteprüfung muss dieselbe virtuelle Uhr verwenden.
        const echteUhr = Date.now;
        try { Date.now = () => now; await w.run(); } finally { Date.now = echteUhr; }
        A.equal(w.jobs.length, 1);
        A.equal(w.jobs[0].priority, erwartet);
        A.deepEqual(w.forbidden, []);
      }
      const pausiert = welt({ roh: [aktuell], geladen: [aktuell] });
      pausiert.source.payload.quelle = feed;
      const echteUhr = Date.now;
      let ergebnis;
      try { Date.now = () => Date.parse(feed.rechtePauseSeit); ergebnis = await pausiert.run(); }
      finally { Date.now = echteUhr; }
      A.equal(ergebnis.grund, "quellenrechte-pausiert");
      A.equal(pausiert.jobs.length, 0);
    }
  });
  await test("Wiederabruf promotet historischen Bestand nicht und dupliziert keine aktuelle kostenpflichtige Arbeit", async () => {
    const roh = [alt], geladen = [alt], w = welt({ roh, geladen, art: "person-archiv" });
    w.source.freshnessWindow = "2026-11-13T00Z"; await w.run();
    const old = w.jobs[0], before = structuredClone(old);
    roh.push(aktuell); geladen.push(aktuell);
    w.source.payload = { art: "geteilt", quelle: { id: "synthetisch" } };
    w.source.tenantId = null;
    w.source.freshnessWindow = "2026-11-14T00Z";
    await w.run(); const archiv = JSON.stringify([...w.archiv]); await w.run();
    A.deepEqual(old, before); A.equal(w.jobs.length, 2); A.equal(w.calls.length, 3);
    A(w.calls.slice(1).every(j => !j.payload.dokumentIds.includes(old.payload.dokumentIds[0])));
    A.equal(JSON.stringify([...w.archiv]), archiv); A.deepEqual(w.forbidden, []);
  });
  await test("Gleicher Abruf dupliziert keinen Artikelauftrag, neuer Inhalt erhält neuen Versionsauftrag", async () => {
    const roh = [structuredClone(aktuell)], geladen = [roh[0]], w = welt({ roh, geladen });
    await w.run(); await w.run();
    A.equal(w.archiv.size, 1); A.equal(w.jobs.length, 1); A.equal(w.calls.length, 2);
    const neu = { ...roh[0], content: "Der Ausschuss hat den Bericht nach einer zusätzlichen Beratung beschlossen." };
    roh[0] = neu; geladen[0] = neu;
    await w.run();
    A.equal(w.archiv.size, 1); A.equal(w.jobs.length, 2); A.equal(w.calls.length, 3);
    A.notEqual(w.jobs[0].idempotencyKey, w.jobs[1].idempotencyKey);
    A.deepEqual(w.forbidden, []);
  });
  await test("Bestehender Vierzehntagehorizont bleibt unveraendert und nimmt keine Zukunft oder Abruffrische an", async () => {
    const beginn = now - F.relevanzTage(env) * 86400000;
    const check = (publishedAt, extra = {}, config = env) => T.pruefe({ ...aktuell, publishedAt, ...extra }, { jetztMs: now, env: config }).geeignet;
    A.equal(check(new Date(beginn).toISOString()), true); A.equal(check(new Date(beginn - 1).toISOString()), false);
    A.equal(check(new Date(now + 1).toISOString()), false); A.equal(check(undefined), false);
    A.equal(check("2026-02-30T00:00:00Z"), false); A.equal(check("2026-11-13T02:00:00"), false);
    A.equal(check(aktuell.publishedAt, { published_at: "2026-11-12T02:00:00Z" }), false);
    A.equal(check("2026-11-12T02:00:00Z", {}, { ...env, HELMUT_BRIEFING_RELEVANZ_TAGE: "1" }), false);
    A.equal(check("2006-06-11T12:00:00Z"), false);
  });
  await test("Gebundener Artikelstand behaelt ganzen Berliner Tag und faellt bei Widerspruch nie auf Zeitstempel zurueck", async () => {
    const url = D.canonicalizeUrl("https://www.bundestag.de/dokumente/textarchiv/2026/kw39-synthetische-beispielreform-1234567");
    const stand = tag => {
      const s = { version: B.VERSION, herkunft: B.HERKUNFT, url, titel: aktuell.title,
        publikationstag: tag, absatzHash: sha("synthetischer Leitabsatz") };
      s.standHash = B.standHashFuer(s);
      return { id: "rd-" + s.standHash, url, title: s.titel, published_at: null,
        raw: { helmutBundestagArtikelstand: s } };
    };
    A.equal(T.pruefe(stand("2026-11-13"), { jetztMs: now, env }).geeignet, true);
    A.equal(T.pruefe(stand("2026-10-01"), { jetztMs: now, env }).geeignet, false);
    A.equal(T.pruefe(stand("2026-11-14"), { jetztMs: now, env }).geeignet, false);
    A.equal(P.relevanzAbschluss([stand("2026-11-14")], { jetztMs: now, env }), false);
    A.equal(P.relevanzAbschluss([stand("2026-10-01")], { jetztMs: now, env }), false);
    const bad = stand("2026-10-01"); bad.publishedAt = aktuell.publishedAt;
    A.equal(T.pruefe(bad, { jetztMs: now, env }).geeignet, false);
    A.equal(T.pruefe({ publishedAt: "2026-11-13" }, { jetztMs: now, env }).geeignet, true);
    A.equal(T.pruefe({ publishedAt: "2026-11-14" }, { jetztMs: now, env }).geeignet, false);
  });
  await test("Explizite Archivquelle und Legacyverarbeitung behalten ihre bisherige Einreihung", async () => {
    for (const args of [{ art: "person-archiv" }, { modern: false }]) {
      const w = welt(args), r = await w.run();
      A.equal(r.bestaetigtOhneTagesauftrag, undefined);
      A(w.calls.some(j => j.payload.dokumentIds.includes(D.toRawDocumentRow(alt).id)));
      A(w.calls.some(j => j.payload.dokumentIds.includes(D.toRawDocumentRow(ausserhalbAuswahl).id)));
    }
  });
  await test("Nur bestaetigte Kandidatenversionen werden eingereiht, unklarer Enqueueausgang bleibt Fehler", async () => {
    const w = welt(), persist = w.deps.persistRohdokumente;
    w.deps.persistRohdokumente = async items => { const p = await persist(items); p.bestaetigteIds = [D.toRawDocumentRow(alt).id]; return p; };
    A.equal((await w.run()).verstehensAuftraege, 0); A.equal(w.calls.length, 0);
    const bad = welt(); bad.deps.enqueue = async () => ({ verfuegbar: false });
    await A.rejects(bad.run(), /verstehen-nicht-eingereiht/);
    const hash = welt(), persistHash = hash.deps.persistRohdokumente;
    hash.deps.persistRohdokumente = async items => { const p = await persistHash(items);
      p.quellenversionen.find(v => v.id === D.toRawDocumentRow(aktuell).id).stand = "ungueltig"; return p; };
    await A.rejects(hash.run(), /verstehen-nicht-eingereiht/);
    const partial = welt({ roh: [aktuell, ausserhalbAuswahl] }), read = partial.deps.ladeRohdokumentStaende;
    partial.deps.ladeRohdokumentStaende = async (ids, hashes) => {
      if (ids[0] === D.toRawDocumentRow(aktuell).id) throw Error("Lesung unbekannt");
      return read(ids, hashes);
    };
    await A.rejects(partial.run(), /verstehen-nicht-eingereiht/);
    A.equal(partial.calls.length, 1); A.deepEqual(partial.calls[0].payload.dokumentIds, [D.toRawDocumentRow(ausserhalbAuswahl).id]);
    const ohneStand = welt();
    ohneStand.deps.ladeRohdokumentStaende = async () => { throw Error("quellenstand-metadatenabweichung"); };
    await A.rejects(ohneStand.run(), /tageskandidat-version-fehlt/); A.deepEqual(ohneStand.calls, []);
  });
  await test("Reine Archivfunde oder leere Auswahl erzeugen keinen versteckten Tagesauftrag", async () => {
    for (const roh of [[alt], []]) {
      const w = welt({ roh, geladen: [alt] }), r = await w.run();
      A.equal(w.archiv.size, 1); A.equal(r.verstehensAuftraege, 0); A.deepEqual(w.calls, []); A.deepEqual(w.forbidden, []);
    }
  });
  await test("Gleiche URL bindet nur den passenden frischen Quellenstand und bewahrt langen RSS-Inhalt", async () => {
    const historisch = { ...alt, url: aktuell.url }, fremd = { ...aktuell, title: "Abweichende synthetische Metadaten" };
    const w = welt({ roh: [aktuell], geladen: [historisch, aktuell, fremd] });
    w.deps.ladeRohdokumentStaende = (ids, hashes) => require("../lib/helmut/storage").ladeRohdokumentStaende(ids, hashes, {
      ladeAktuell: async () => [D.toRawDocumentRow(aktuell)],
      request: async endpoint => {
        const id = new URL(endpoint, "https://fixture.invalid").searchParams.get("id").slice(3);
        const quellenHash = id.slice(-64), dokument = w.versionen.get(quellenHash);
        return dokument ? [{ id, data: { version: 1, quellenHash, dokument } }] : [];
      }
    });
    await w.run();
    A.equal(D.toRawDocumentRow(historisch).id, D.toRawDocumentRow(aktuell).id);
    const verstanden = w.calls.filter(c => !c.payload.artikelFehler);
    A.equal(verstanden.length, 1);
    A.equal(verstanden[0].payload.quellenstaende[D.toRawDocumentRow(aktuell).id], R.standHash(D.toRawDocumentRow(aktuell)));
    // Regel-A-Verfeinerung: abweichende Titel (historisch/fremd) bleiben ehrlich terminal.
    A.equal(w.calls.filter(c => c.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 2);
    const text = "Der synthetische Ausschuss beriet den Entwurf und hoerte dazu mehrere sachkundige Fachleute an. ".repeat(8);
    const lang = { ...aktuell, content: text }, long = welt({ roh: [lang], geladen: [lang] });
    const persist = long.deps.persistRohdokumente;
    long.deps.persistRohdokumente = async items => {
      const p = await persist(items), row = { ...D.toRawDocumentRow(lang), summary: text.trim() }, hash = R.standHash(row);
      long.versionen.set(hash, row); p.quellenstaende[row.id] = hash; p.quellenversionen = [{ id: row.id, stand: hash }]; return p;
    };
    A.equal((await long.run()).verstehensAuftraege, 1);
    const bad = { ...D.toRawDocumentRow(lang), summary: "Ein anderer vollstaendiger Originaltext ueber eine fremde Beratung mit widersprechendem Sachverhalt." };
    A.equal(T.versionPasst({ item: lang, row: D.toRawDocumentRow(lang) }, bad, { jetztMs: now, env }), false);
    const aliasItem = { ...aktuell, url: "https://www.dgb.de/bericht", sourceName: "DGB", content: "",
      title: "Synthetischer Bericht - DGB - Deutscher Gewerkschaftsbund" };
    const aliasRow = D.toRawDocumentRow(aliasItem), aliasStand = { ...aliasRow,
      source_name: "Deutscher Gewerkschaftsbund | DGB", title: "Synthetischer Bericht - Deutscher Gewerkschaftsbund | DGB" };
    A.equal(T.versionPasst({ item: aliasItem, row: aliasRow }, aliasStand, { jetztMs: now, env }), true);
  });
  await test("Gezielte Versionslesungen bleiben sequentiell und starten nach Ablauf keine Einreihung", async () => {
    const w = welt({ roh: [aktuell, ausserhalbAuswahl] }), read = w.deps.ladeRohdokumentStaende;
    let clock = now, active = 0, max = 0, reads = 0;
    w.deps.now = () => clock;
    w.deps.ladeRohdokumentStaende = async (...args) => {
      active++; max = Math.max(max, active); reads++;
      const rows = await read(...args); active--; clock = now + 120000; return rows;
    };
    const r = await w.run(); A.equal(r.zurueckgestellt, true); A.equal(r.zeitbudgetErschoepft, true);
    A.equal(reads, 1); A.equal(max, 1); A.deepEqual(w.calls, []);
  });
  await test("Relevanzfenster: Tagesnachricht 72 Stunden, amtliche Arbeit 14 Tage", async () => {
    A.deepEqual([35, 40, 50].map(T.fensterTage), [14, 14, 14]);
    A.deepEqual([60, 80, undefined].map(T.fensterTage), [3, 3, 3]);
    const doc = { title: "Synthetische Meldung", summary: "Synthetischer Text", publishedAt: "2026-11-20T10:00:00Z" };
    const zeitpunkt = Date.parse("2026-11-25T10:00:00Z"); // fuenf Tage spaeter
    A.equal(T.pruefe(doc, { jetztMs: zeitpunkt, tage: 3 }).geeignet, false);
    A.equal(T.pruefe(doc, { jetztMs: zeitpunkt, tage: 14 }).geeignet, true);
  });
  await test("Relevanzabschluss: bestaetigt zu alt schliesst, unbestaetigt und frisch nicht", async () => {
    const P = require("../lib/helmut/scalable-pipeline");
    const jetztMs = Date.parse("2026-11-25T10:00:00Z");
    const alt = { title: "x", summary: "y", publishedAt: "2026-11-01T10:00:00Z" };    // 24 Tage
    const frisch = { title: "x", summary: "y", publishedAt: "2026-11-24T10:00:00Z" }; // 1 Tag
    const unbestaetigt = { title: "x", summary: "y" };
    A.equal(P.relevanzAbschluss([alt], { jetztMs, prioritaet: 60 }), true);
    A.equal(P.relevanzAbschluss([alt], { jetztMs, prioritaet: 40 }), true);
    A.equal(P.relevanzAbschluss([frisch], { jetztMs, prioritaet: 60 }), false);
    A.equal(P.relevanzAbschluss([unbestaetigt], { jetztMs, prioritaet: 60 }), false);
    A.equal(P.relevanzAbschluss([alt, frisch], { jetztMs, prioritaet: 60 }), false);
    // Legacy-Buendel (Prioritaet 80) aus amtlicher Quelle: 5 Tage bleiben zulaessig.
    A.equal(P.relevanzAbschluss([{ ...alt, publishedAt: "2026-11-20T10:00:00Z", source_id: "bmas" }],
      { jetztMs, prioritaet: 80 }), false);
    A.equal(P.relevanzAbschluss([{ ...alt, source_id: "bmas" }], { jetztMs, prioritaet: 80 }), true);
    // Unbekannte Quelle bleibt Tagesnachricht.
    A.equal(P.relevanzAbschluss([{ ...alt, source_id: "unbekannt" }], { jetztMs, prioritaet: 80 }), true);
  });
  await test("Relevanzabschluss wartet auf laufende und kuenftige Tage und prueft jedes Dokument einzeln", async () => {
    const jetztMs = Date.parse("2026-11-25T10:00:00Z");
    const alt = { publishedAt: "2026-11-01T10:00:00Z" };
    const pruefen = (...dokumente) => P.relevanzAbschluss(dokumente, { jetztMs, prioritaet: 80 });
    A.equal(pruefen({ publishedAt: "2026-11-25T10:00:01Z" }), false);
    A.equal(pruefen({ publishedAt: "2026-11-25" }), false);
    A.equal(pruefen({ publishedAt: "2026-11-26" }), false);
    A.equal(pruefen({ publishedAt: "2026-11-22" }), false); // Randtag ueberschneidet noch das Fenster
    A.equal(pruefen({ publishedAt: " 2026-11-22 " }), false);
    const vorabend = "2026-11-21T19:00:00-05:00";
    A.equal(pruefen({ publishedAt: vorabend, published_at: "2026-11-22" }), false);
    A.equal(pruefen({ publishedAt: "2026-11-22", published_at: vorabend }), false);
    A.equal(pruefen({ publishedAt: "2026-11-21" }), true);
    A.equal(pruefen({ source_id: "bmas", created_at: alt.publishedAt }), false);
    const amtlich = { source_id: "bmas", publishedAt: "2026-11-20T10:00:00Z" };
    A.equal(pruefen(alt, amtlich), false);
    A.equal(pruefen(amtlich, alt), false);
    A.equal(pruefen(alt, { ...amtlich, publishedAt: alt.publishedAt }), true);
  });
  await test("Warteobergrenze folgt dem Relevanzfenster: 50 h Medien wird zurueckgestellt, 73 h Medien ist nicht-mehr-relevant", async () => {
    const P = require("../lib/helmut/scalable-pipeline");
    const jetztMs = Date.parse("2026-11-30T10:00:00Z");
    const lauf = async (dokument, alterH, extra = {}) => {
      let ergebnis = null, fehler = null;
      try {
        ergebnis = await P.HANDLER.document_understanding({ id: "j-fenster", priority: 80,
          payload: { dokumente: [dokument] }, createdAt: new Date(jetztMs - alterH * 3600000).toISOString() },
        { now: () => jetztMs, verstehenKonkurrenz: () => false,
          eagerUnderstanding: async () => ({ skipped: true, reason: "understanding-locked" }), ...extra });
      } catch (e) { fehler = e.message; }
      return { ergebnis, fehler };
    };
    // Der Kontextpfad oeffnet nur bei einem VERFOLGTEN Tagesartikel. Kein Prozessschalter
    // setzen: der Test laeuft mit der echten Umgebung des lokalen Runners.
    const medien50 = { id: "rd-medien50", title: "Synthetische Meldung", summary: "Synthetischer Text",
      source_id: "news-spiegel", publishedAt: "2026-11-30T08:00:00Z" };
    const r50 = await lauf(medien50, 50);
    A.equal(r50.fehler, null);
    A.equal(r50.ergebnis.zurueckgestellt, true);
    A.match(r50.ergebnis.grund, /understanding-locked/);
    // Amtlicher Auftrag (Prioritaet 35-50): 14 Tage. Nach 50 h ebenfalls zurueckgestellt.
    const amtlich50 = { id: "rd-amtlich50", title: "Synthetische Drucksache", summary: "Synthetischer Text",
      source_id: "dip", published_at: "2026-11-30T08:00:00Z" };
    const ra50 = await lauf(amtlich50, 50);
    A.equal(ra50.fehler, null);
    A.equal(ra50.ergebnis.zurueckgestellt, true);
    // Medienartikel nach 73 h: Fenster belegt abgelaufen, der Auftrag endet in der bestehenden
    // ehrlichen Klasse als bewusst geschlossen — nicht als Fehler.
    const medien73 = { ...medien50, id: "rd-medien73", publishedAt: "2026-11-27T01:00:00Z" };
    const r73 = await lauf(medien73, 73);
    A.match(r73.fehler || "", /^nicht-mehr-relevant: verstehen-uebersprungen .*ausserhalb-relevanzfensters$/);
    A.equal(require("../lib/helmut/quellen-abschluss").istGewolltGeschlossen(r73.fehler), true);
    A.equal(P.istEndgueltig(r73.fehler), true);
    // Erst deutlich nach dem Fenster (72 h + Warteobergrenze 48 h) waere selbst ein nicht belegbar
    // abgelaufener Medienauftrag "dauerhaft" — hier ist das Fenster belegt, es bleibt bei nicht-mehr-relevant.
    const r73b = await lauf({ ...medien73, id: "rd-medien73b", publishedAt: null }, 73);
    A.equal(r73b.fehler, null);
    A.equal(r73b.ergebnis.zurueckgestellt, true);
    // Die Frist ist fail closed: ohne belegte Quelle gilt das laengere amtliche Fenster.
    const AMTLICH = T.TAGE_AMTLICH * 86400000, MEDIEN = T.TAGE_TAGESNACHRICHT * 86400000;
    A.equal(P.artikelFristen([], 80).fensterMs, AMTLICH);
    A.equal(P.artikelFristen([{ source_id: "unbekannt" }], 80).fensterMs, AMTLICH);
    A.equal(P.artikelFristen([{ source_id: "news-spiegel" }], 80).fensterMs, MEDIEN);
    A.equal(P.artikelFristen([{ source_id: "dip" }], 80).fensterMs, AMTLICH);
    A.equal(P.artikelFristen([{ source_id: "news-spiegel" }], 40).fensterMs, AMTLICH);
    // Fenster und Aufgabe-Obergrenze der echten Auftragsfristen.
    A.deepEqual(P.artikelFristen([medien50], 80),
      { fensterMs: MEDIEN, aufgabeMs: MEDIEN + P.BUDGET_MAX_WARTE_MS });
    A.deepEqual(P.artikelFristen([amtlich50], 80),
      { fensterMs: AMTLICH, aufgabeMs: AMTLICH + P.BUDGET_MAX_WARTE_MS });
    // Die unveraenderte Budgetfrist gilt weiter fuer die Projektion.
    A.equal(P.BUDGET_MAX_WARTE_MS, 48 * 3600000);
  });
  await test("Aufraeumen schliesst nur bestaetigt abgelaufene Auftraege, nie amtliche oder unbekannte", async () => {
    const Auf = require("../lib/helmut/relevanz-aufraeumen");
    const jetztMs = Date.parse("2026-11-29T12:00:00Z");
    const job = (id, priority, due, dokumentIds) => ({ id, priority, first_due_at: due, payload: { dokumentIds } });
    const jobs = [
      job("j-alt-media", 60, "2026-11-20T00:00:00Z", ["rd-media"]),
      job("j-amtlich", 40, "2026-11-20T00:00:00Z", ["rd-amt"]),
      job("j-legacy-amt", 80, "2026-11-20T00:00:00Z", ["rd-bmas"]),
      job("j-frisch", 60, "2026-11-28T00:00:00Z", ["rd-neu"]),
      job("j-gemischt", 80, "2026-11-20T00:00:00Z", ["rd-media", "rd-amt"]),
      job("j-unbekannt", 60, "2026-11-20T00:00:00Z", ["rd-fehlt"]),
      job("j-neue-quelle", 60, "2026-11-20T00:00:00Z", ["rd-neuquelle"]),
      job("j-ohne-quelle", 60, "2026-11-20T00:00:00Z", ["rd-ohne"]),
      job("j-leer", 60, "2026-11-20T00:00:00Z", []),
      job("j-ungueltig", 60, "kein-datum", ["rd-media"]),
      job("j-uralt", 60, "2026-11-01T00:00:00Z", ["rd-amt"])
    ];
    for (let i = 0; i < 60; i += 1) jobs.push(job(`j-v${i}`, 60, "2026-11-28T00:00:00Z", [`rd-v${i}`]));
    const calls = [];
    const request = async (pfad, opts = {}) => {
      calls.push({ pfad, method: opts.method || "GET", body: opts.body });
      if (pfad.includes("select=count")) return [{ count: 2 }];
      if (pfad.startsWith("/rest/v1/helmut_jobs?select=")) {
        const m = pfad.match(/limit=(\d+)/), n = m ? Number(m[1]) : jobs.length;
        return jobs.slice(0, n);
      }
      if (pfad.startsWith("/rest/v1/raw_documents")) {
        const ids = (pfad.match(/id=in\.\((.*?)\)/) || ["", ""])[1].split(",").map(x => x.replace(/"/g, ""));
        return ids.map(id => ({
          id, source_id: id === "rd-media" || id === "rd-neu" ? "dgb"
            : id === "rd-amt" || id === "rd-bmas" ? "bmas"
              : id === "rd-neuquelle" ? "voellig-neue-quelle"
                : id === "rd-ohne" ? null : "dgb"
        })).filter(row => !row.id.startsWith("rd-fehlt"));
      }
      if (opts.method === "PATCH") {
        const ids = (pfad.match(/id=in\.\((.*?)\)/) || ["", ""])[1].split(",").map(x => x.replace(/"/g, ""));
        return ids.map(id => ({ id }));
      }
      return null;
    };
    const r = await Auf.lauf({ request, jetztMs, limit: 1000 });
    A.equal(r.geschlossen, 2);
    const patch = calls.find(c => c.method === "PATCH");
    A(patch.pfad.includes("j-alt-media") && patch.pfad.includes("j-uralt"));
    A(patch.pfad.includes("status=eq.wartend"));
    A(!patch.pfad.includes("j-gemischt") && !patch.pfad.includes("j-unbekannt") && !patch.pfad.includes("j-ohne-quelle"));
    A(!patch.pfad.includes("j-neue-quelle") && !patch.pfad.includes("j-leer") && !patch.pfad.includes("j-ungueltig") && !patch.pfad.includes("j-amtlich"));
    A.equal(JSON.parse(patch.body).status, "fehlgeschlagen");
    A.equal(JSON.parse(patch.body).last_error, "nicht-mehr-relevant: ausserhalb-des-relevanzfensters");
    A(calls.some(c => c.pfad.includes("limit=200")));
    A.equal(calls.filter(c => c.pfad.startsWith("/rest/v1/raw_documents")).length, 2);
    A.equal((await Auf.lauf({ request: async (pfad) => pfad.includes("select=count") ? [{ count: 0 }] : [], jetztMs })).geschlossen, 0);
    await A.rejects(Auf.lauf({ request: null }), /aufraeumen-anfrage-fehlt/);
  });
  await test("Google-News-Themenseiten gelten beim Aufraeumen als Medien, nicht als amtlich", async () => {
    const Auf = require("../lib/helmut/relevanz-aufraeumen");
    const jetztMs = Date.parse("2026-11-29T12:00:00Z");
    const jobs = [
      { id: "j-news-alt", priority: 80, first_due_at: "2026-11-26T00:00:00Z", payload: { dokumentIds: ["rd-news"] } },
      { id: "j-news-frisch", priority: 80, first_due_at: "2026-11-29T06:00:00Z", payload: { dokumentIds: ["rd-news-frisch"] } },
      { id: "j-amtlich", priority: 80, first_due_at: "2026-11-20T00:00:00Z", payload: { dokumentIds: ["rd-bmas"] } }
    ];
    const patched = [];
    const request = async (pfad, opts = {}) => {
      if (pfad.includes("select=count")) return [{ count: 0 }];
      if (pfad.startsWith("/rest/v1/helmut_jobs?select=")) return jobs;
      if (pfad.startsWith("/rest/v1/raw_documents")) return [
        { id: "rd-news", source_id: "cem-ince-news-themen-medien" },
        { id: "rd-news-frisch", source_id: "cem-ince-news-region" },
        { id: "rd-bmas", source_id: "bmas" }];
      if (opts.method === "PATCH") {
        const ids = (pfad.match(/id=in\.\((.*?)\)/) || ["", ""])[1].split(",").map(x => x.replace(/"/g, ""));
        patched.push(...ids);
        return ids.map(id => ({ id }));
      }
      return null;
    };
    A.equal((await Auf.lauf({ request, jetztMs, limit: 100, profilIds: ["cem-ince"] })).geschlossen, 1);
    A.deepEqual(patched, ["j-news-alt"], "Nur die abgelaufene Themenseite wird geschlossen");
    patched.length = 0;
    A.equal((await Auf.lauf({ request, jetztMs, limit: 100 })).geschlossen, 0,
      "Ohne Profilkennung bleibt die konservative 14-Tage-Regel");
    A.equal(patched.length, 0);
    A.equal(Auf.istProfilNewsquelle("cem-ince-news-themen-medien", ["cem-ince"]), true);
    A.equal(Auf.istProfilNewsquelle("rp-cem-ince-news", ["cem-ince"]), true);
    A.equal(Auf.istProfilNewsquelle("rp-cem-ince-news-themen", ["cem-ince"]), true);
    A.equal(Auf.istProfilNewsquelle("cem-ince-news-themen-medien", ["cem"]), false,
      "Ein kuerzerer Profilpraefix darf fremde Themenseiten nicht treffen");
    A.equal(Auf.istProfilNewsquelle("cem-ince-presse", ["cem-ince"]), false);
  });
  await test("Aufnahme-Obergrenze schliesst die aeltesten unwichtigsten Auftraege", async () => {
    const Auf = require("../lib/helmut/relevanz-aufraeumen");
    const jetztMs = Date.parse("2026-11-29T12:00:00Z");
    const patches = [], pfade = [];
    const request = async (pfad, opts = {}) => {
      pfade.push(pfad);
      if (pfad.includes("select=count")) return [{ count: 300 }];
      if (pfad.includes("order=priority.desc")) return Array.from({ length: 50 }, (_, i) => ({ id: "alt-" + i }));
      // Ein frischer Auftrag, der NICHT abgelaufen ist: die Obergrenze muss trotzdem laufen.
      if (pfad.startsWith("/rest/v1/helmut_jobs?select=id,priority")) return [
        { id: "j-frisch", priority: 60, first_due_at: "2026-11-29T00:00:00Z", payload: { dokumentIds: ["rd-neu"] } }];
      if (pfad.startsWith("/rest/v1/raw_documents")) return [{ id: "rd-neu", source_id: "dgb" }];
      if (opts.method === "PATCH") {
        patches.push({ pfad, body: JSON.parse(opts.body) });
        const ids = (pfad.match(/id=in\.\((.*?)\)/) || ["", ""])[1].split(",").map(x => x.replace(/"/g, ""));
        return ids.map(id => ({ id }));
      }
      return [];
    };
    const r = await Auf.lauf({ request, jetztMs, limit: 50, cap: 100 });
    A.equal(r.wartend, 300);
    A.equal(r.obergrenzeGeschlossen, 50);
    A.equal(r.geschlossen, 0);
    A.equal(patches.length, 1);
    A.equal(patches[0].body.last_error, "nicht-aufgenommen: warteschlangen-obergrenze");
    A(patches[0].pfad.includes("status=eq.wartend"));
    A(pfade.some(pfad => pfad.includes("order=priority.desc,first_due_at.asc")));
    const ok = await Auf.lauf({ request: async (pfad) => pfad.includes("select=count") ? [{ count: 100 }] : [], jetztMs, cap: 100 });
    A.equal(ok.obergrenzeGeschlossen, 0);
    await A.rejects(Auf.lauf({ request: async (pfad) => pfad.includes("select=count") ? [] : [], jetztMs }),
      /aufraeumen-zaehlung-unlesbar/);
  });
  await test("Doppelungsfilter fasst nur fast gleiche Meldungen zusammen", async () => {
    const F = require("../lib/helmut/doppelungsfilter");
    const tag = "2026-11-29T08:00:00Z";
    const a = { id: "a", titel: "Mindestlohn steigt 2027 deutlich - Tagesschau", text: "Die Regierung einigt sich auf einen hoeheren Mindestlohn ab 2027.", datum: tag };
    const b = { id: "b", titel: "Mindestlohn steigt 2027 deutlich - ZDF heute", text: "Die Regierung einigt sich auf einen hoeheren Mindestlohn ab 2027.", datum: tag };
    const c = { id: "c", titel: "Mindestlohn Debatte im Bundestag - ZDF", text: "Der Bundestag debattiert ueber die Mindestlohnkommission.", datum: tag };
    const d = { id: "d", titel: "Mindestlohn steigt 2027 deutlich - Tagesschau", text: "Die Regierung einigt sich auf einen hoeheren Mindestlohn ab 2027.", datum: "2026-11-28T08:00:00Z" };
    const e = { id: "e", titel: a.titel, text: "Ein voellig anderer Sachverhalt zur Rente und zu Beitraegen.", datum: tag };
    const f = { id: "f", titel: a.titel, text: a.text, datum: null };
    A.deepEqual(F.filtere([a, b, c, d, e, f]).behalten.map(x => x.id), ["a", "c", "d", "e", "f"]);
    A.deepEqual(F.filtere([a, b]).verworfen.map(x => x.id), ["b"]);
    A.deepEqual(F.filtere([{ ...a, text: "" }, { ...b, text: "" }]).verworfen.map(x => x.id), ["b"]);
    A.deepEqual(F.filtere([{ id: "x", titel: "Krise", text: "" }, { id: "y", titel: "Krise", text: "" }]).verworfen, []);
  });
  await test("Doppelte Meldung erzeugt genau einen Analyseauftrag und keinen Fehler", async () => {
    const titel = "Synthetischer Ausschussbericht Arbeit und Soziales heute";
    const text = "Der synthetische Ausschuss beriet den Entwurf und hoerte Fachleute an.";
    const a = { title: titel, url: "https://example.invalid/doppelt-a", sourceName: "Synthetische Quelle A",
      sourceType: "media", content: text, publishedAt: "2026-11-13T02:00:00Z", retrievedAt: new Date(now).toISOString() };
    const b = { ...a, title: titel + " - Quelle B", url: "https://example.invalid/doppelt-b",
      sourceName: "Synthetische Quelle B" };
    const w = welt({ roh: [a, b], geladen: [a, b] });
    const r = await w.run();
    A.equal(r.ok, true);
    A.equal(r.zusammengefasst, 1);
    A.equal(r.verstehensAuftraege, 1);
    A.equal(w.jobs.length, 1);
    A.deepEqual(w.forbidden, []);
  });
  await test("Medien-Dublette behält den belegten Direkttext vor der Titelfundstelle", async () => {
    const titel = "Synthetische Regierung legt neuen Entwurf zur Wohnungsförderung vor";
    const text = "Die Förderung soll Menschen mit niedrigen Einkommen beim Bezug einer bezahlbaren Wohnung helfen.";
    const datum = "2026-11-13T02:00:00Z";
    const basis = { title: titel, sourceName: "Synthetisches Medium", sourceType: "media",
      publishedAt: datum, retrievedAt: new Date(now).toISOString() };
    const direkt = { ...basis, url: "https://example.invalid/belegter-bericht", linkType: "direct", summary: text };
    const direktId = D.toRawDocumentRow(direkt).id;
    const fund = Array.from({ length: 32 }, (_, i) => ({ ...basis, title: titel + " - Zweiter Feed",
      url: "https://example.invalid/fundstelle-" + i, linkType: "publisher" }))
      .find(d => D.toRawDocumentRow(d).id < direktId);
    A(fund, "Titelfundstelle muss in der bisherigen Kennungsreihenfolge zuerst stehen");
    const w = welt({ roh: [fund, direkt], geladen: [fund, direkt] });
    const r = await w.run();
    A.equal(r.zusammengefasst, 1);
    A.equal(w.archiv.size, 2);
    A.deepEqual(w.jobs.map(job => job.payload.dokumentIds), [[direktId]]);
    A.deepEqual(w.forbidden, []);
  });
  await test("Bei historischer Linkart zählt nur heute exakt beobachteter Direkttext", async () => {
    const titel = "Synthetische Regierung legt neuen Entwurf zur Wohnungsförderung vor";
    const text = "Die Förderung soll Menschen mit niedrigen Einkommen beim Bezug einer bezahlbaren Wohnung helfen.";
    const basis = { title: titel, sourceName: "Synthetisches Medium", sourceType: "media",
      publishedAt: "2026-11-13T02:00:00Z", retrievedAt: new Date(now).toISOString() };
    const direkt = { ...basis, url: "https://example.invalid/belegter-bericht", linkType: "direct", summary: text };
    const direktId = D.toRawDocumentRow(direkt).id;
    const fund = Array.from({ length: 32 }, (_, i) => ({ ...basis, title: titel + " - Zweiter Feed",
      url: "https://example.invalid/fundstelle-" + i, linkType: "publisher" }))
      .find(d => D.toRawDocumentRow(d).id < direktId);
    A(fund);
    const archiv = { ...direkt, linkType: "publisher" };
    A.equal(R.standHash(D.toRawDocumentRow(archiv)), R.standHash(D.toRawDocumentRow(direkt)));
    for (const [beobachtet, erwartet] of [[direkt, direktId], [{ ...direkt, summary: null }, D.toRawDocumentRow(fund).id]]) {
      const w = welt({ roh: [fund, beobachtet], geladen: [fund, archiv] });
      const r = await w.run();
      A.equal(r.zusammengefasst, 1);
      A.deepEqual(w.jobs.map(job => job.payload.dokumentIds), [[erwartet]]);
      A.deepEqual(w.forbidden, []);
    }
  });
  await test("Ein verworfener Titel verdrängt keinen anderen belegten Direkttext", async () => {
    const basis = { title: "Synthetische Regierung legt neuen Entwurf zur Stadtplanung vor",
      sourceName: "Synthetisches Medium", sourceType: "media", publishedAt: "2026-11-13T02:00:00Z",
      retrievedAt: new Date(now).toISOString() };
    const [a, b, c, d] = Array.from({ length: 4 }, (_, i) => ({ ...basis, url: "https://example.invalid/stadtplanung-" + i }))
      .sort((links, rechts) => D.toRawDocumentRow(links).id.localeCompare(D.toRawDocumentRow(rechts).id));
    const fund = { ...a, linkType: "publisher" };
    const boden = { ...b, linkType: "direct",
      summary: "Kommunen sollen erstmals ein Vorkaufsrecht für brachliegende Grundstücke in Innenstädten bekommen." };
    const verkehr = { ...c, linkType: "direct",
      summary: "Künftig legen regionale Verkehrsverbünde eigenständig die Taktung und Haltepunkte neuer Buslinien fest." };
    const dublette = { ...d, linkType: "direct", summary: boden.summary };
    const roh = [fund, boden, verkehr, dublette];
    const w = welt({ roh, geladen: roh });
    const r = await w.run();
    A.equal(r.zusammengefasst, 2);
    A.deepEqual(w.jobs.flatMap(job => job.payload.dokumentIds).sort(),
      [D.toRawDocumentRow(boden).id, D.toRawDocumentRow(verkehr).id].sort());
    A.deepEqual(w.forbidden, []);
  });
  await test("Doppelungsfilter kann eine schwache Fassung derselben Artikel-ID verwerfen", async () => {
    const basis = { title: "Synthetische Regierung legt neuen Entwurf zur Stadtplanung vor",
      url: "https://example.invalid/gleiche-artikel-id", sourceName: "Synthetisches Medium",
      sourceType: "media", publishedAt: "2026-11-13T02:00:00Z", retrievedAt: new Date(now).toISOString() };
    const fund = { ...basis, linkType: "publisher" };
    const direkt = { ...basis, linkType: "direct",
      summary: "Der Entwurf räumt Gemeinden mehr Zeit für die Planung neuer Wohnungen und öffentlicher Flächen ein." };
    const bevorzugt = D.toRawDocumentRow(direkt);
    A.equal(D.toRawDocumentRow(fund).id, bevorzugt.id);
    const w = welt({ roh: [fund, direkt], geladen: [fund, direkt] });
    const r = await w.run();
    A.equal(r.zusammengefasst, 1);
    A.deepEqual(w.jobs.map(job => job.payload.quellenstaende), [{ [bevorzugt.id]: R.standHash(bevorzugt) }]);
    A.deepEqual(w.forbidden, []);
  });
  await test("Amtlicher Feed ohne Datum nutzt die belegte Ersterfassung und erfindet kein Publikationsdatum", async () => {
    const zeit = { jetztMs: now, tage: 14 };
    const frisch = T.pruefe({ source_id: "bt-fach-arbeit-soziales-rss", created_at: "2026-11-12T10:00:00Z" }, zeit);
    A.equal(frisch.geeignet, true);
    A.equal(frisch.grund, "amtlich-ersterfassung-fenster");
    // Kein Datumsfeld im Ergebnis: der fehlende Publikationstag bleibt fehlend.
    A.deepEqual(Object.keys(frisch).sort(), ["geeignet", "grund"]);
    const alt = T.pruefe({ source_id: "bt-fach-arbeit-soziales-rss", created_at: "2026-10-01T10:00:00Z" }, zeit);
    A.equal(alt.geeignet, false);
    A.equal(alt.grund, "amtlich-ersterfassung-fenster");
  });
  await test("Nicht amtlicher Feed ohne Datum bleibt ungeeignet", async () => {
    const r = T.pruefe({ source_id: "fach-lto-rss", created_at: "2026-11-12T10:00:00Z" }, { jetztMs: now, tage: 14 });
    A.equal(r.geeignet, false);
    A.equal(r.grund, "publikationsdatum-nicht-bestaetigt");
  });
  await test("Amtliche Bundesfeeds behalten 14 Tage und die Morgenprioritaet, Partei und Fachmedien nicht", async () => {
    const Q = require("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen").ZUSAETZLICHE_QUELLEN;
    const amtlich = Q.find(q => q.id === "bt-fach-arbeit-soziales-rss");
    A.equal(T.fensterTageFuerDokument({ source_id: amtlich.id }, 80), 14);
    A.equal(T.fensterTageFuerDokument({ source_id: "fach-rki-rss" }, 80), 14);
    A.equal(T.fensterTageFuerDokument({ source_id: "fach-lto-rss" }, 80), 3);
    A.equal(T.fensterTageFuerDokument({ source_id: "unbekannt" }, 80), 3);
    A.equal(S.amtlicheMorgenPrioritaet({ id: amtlich.id, url: amtlich.url, crawlMethod: "rss" }), 50);
    A.equal(S.amtlicheMorgenPrioritaet({ id: amtlich.id, url: "https://example.invalid/fremd.rss", crawlMethod: "rss" }), null);
    A.equal(S.amtlicheMorgenPrioritaet({ id: "fach-lto-rss", url: "https://www.lto.de/rss", crawlMethod: "rss" }), null);
    A.equal(S.amtlicheMorgenPrioritaet({ id: "fach-dlf-wirtschaft-rss", url: "https://www.deutschlandfunk.de/wirtschaft.rss", crawlMethod: "rss" }), null);
    A.equal(S.amtlicheMorgenPrioritaet({ id: "partei-spd-direkt-rss", url: "https://www.spd.de/feed", crawlMethod: "rss" }), null);
  });
  await test("Relative RSS-Links werden nur gegen die Feed-Adresse aufgeloest", async () => {
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>`
      + `<item><title>Relativ</title><link>/beschluesse/8082/</link></item>`
      + `<item><title>Absolut</title><link>https://example.invalid/absolut</link></item>`
      + `<item><title>Kennung</title><guid>urn:uuid:1234</guid></item>`
      + `<item><title>Fremd</title><link>//evil.example/x</link></item>`
      + `<item><title>Backslash</title><link>/\\evil.example/x</link></item>`
      + `</channel></rss>`;
    const items = await C.parseRssFeed("https://www.g-ba.de/letzte-aenderungen/rss.xml", 20, true,
      { fetchUrl: async () => ({ body: xml }) });
    A.equal(items[0].url, "https://www.g-ba.de/beschluesse/8082/");
    A.equal(items[1].url, "https://example.invalid/absolut");
    A.equal(items[2].url, "urn:uuid:1234");
    A.equal(items[3].url, "//evil.example/x");
    A.equal(items[4].url, "/\\evil.example/x");
    // Eine undatierte amtliche Zeile behaelt published_at leer.
    const row = D.toRawDocumentRow({ title: "Ausschussbericht ohne Datum",
      url: "https://www.bundestag.de/presse/ausschussbericht-ohne-datum",
      sourceId: "bt-fach-arbeit-soziales-rss", sourceName: "Ausschuss Arbeit und Soziales",
      sourceType: "committee", linkType: "direct", retrievedAt: "2026-11-12T10:00:00Z",
      content: "Der Ausschuss hat den Entwurf beraten." });
    A.equal(row.published_at, null);
  });
  A.equal(count, nurOffene ? 25 : 28);
  console.log(`${count}/${count} ${nurOffene ? "noch offene" : "neue"} Artikel-Tagesrelevanzgruppen bestanden; keine Modelle Datenbank oder alten Tests.`);
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
