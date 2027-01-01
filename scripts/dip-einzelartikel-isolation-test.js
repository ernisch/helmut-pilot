"use strict";

// Neue enge DIP-Isolationsfaelle mit der vorhandenen synthetischen DIP-Drucksache
// und dem bestehenden Speichertreiber. Keine Adapterfehlerursache behauptet;
// kein HTTP, echter Speicher, Modell oder historischer Mengenlauf.
const A = require("node:assert/strict");
const rechteOeffnen = require("./fixtures/quellenrechte-offen"), rechteSchliessen = rechteOeffnen(); // Der Ablauf wird geprüft, nicht die Rechte einzelner Anbieter.
const P = require("../lib/helmut/scalable-pipeline");
const DIP = require("../lib/helmut/dip");
const S = require("../lib/helmut/scheduler");
const Q = require("../lib/helmut/dip-quellfelder");
const D = require("../lib/helmut/dedup");
const R = require("../lib/helmut/roh-quellenstaende");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");
const now = Date.parse("2026-11-13T04:00:00Z");
const profile = { id: "queue-offline", name: "Synthetischer Queue Test", party: "SPD", parliamentType: "Bundestag",
  state: "Niedersachsen", focusTopics: ["Arbeit", "Soziales"], profileActive: true };
const env = { HELMUT_SCALABLE_PIPELINE: "on", DIP_API_KEY: "declared-offline-only" };
const source = { id: "synthetische-dip-quelle", tenantId: profile.id, freshnessWindow: "2026-11-13T00Z",
  payload: { mandatsId: profile.id, quelle: { id: "dip", retrievalPathId: "rp-dip",
    url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" } } };
const katalog = { retrievalPaths: [{ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
  method: "api", parser: "dip-json", url: "https://search.dip.bundestag.de/api/v1", status: "healthy", activation_mode: "always_on" }] };
// Dieselbe fiktive Ausgangsdrucksache wie quellen-inhaltsversorgung-queue-test.js.
function dokument(id = 990010, kaputt = false) {
  const doc = DIP.normalizeDrucksache({ id, titel: "Pruefung des Mindestlohns und der sozialen Beratung",
    datum: "2026-11-08", drucksachetyp: "Antwort", dokumentart: "Drucksache",
    urheber: [{ titel: "Bundesregierung" }], ressort: [{ titel: "Bundesministerium fuer Arbeit" }],
    fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/099/21${id}.pdf` } });
  if (kaputt) doc.dipQuellfelder.hash = "0".repeat(64);
  return doc;
}
function welt(docs = [dokument(990010, true), dokument(990011), dokument(990012)]) {
  const q = erzeugeSpeicherWarteschlange({ now: () => now });
  const w = { q, docs, persisted: new Map(), persistCalls: 0, freed: 0, forbidden: [] };
  const fail = name => () => { w.forbidden.push(name); throw Error("Verbotener Zugriff: " + name); };
  w.deps = { env, now: () => now,
    klassen: { belege: async () => ({ erlaubt: true, slot: "synthetischer-slot" }), gebeFrei: async () => { w.freed++; } },
    listFullProfiles: async () => [profile], leseDipKatalog: async () => katalog,
    dipQueueDocuments: async () => w.docs, dipDocToRawItem: (doc, beiAblehnung) => S.dipDocToRawItem(doc, { primary: true, beiAblehnung }),
    persistRohdokumente: async items => {
      w.persistCalls++; const neuIds = [], rows = items.map(item => {
        A(Q.lese(item), "Nur unveraendert bestaetigte DIP-Dokumente duerfen persistiert werden");
        const row = D.toRawDocumentRow(item);
        if (!w.persisted.has(row.id)) { w.persisted.set(row.id, row); neuIds.push(row.id); }
        return row;
      });
      return { ok: true, neuIds, bestaetigteIds: rows.map(r => r.id),
        quellenstaende: Object.fromEntries(rows.map(r => [r.id, R.standHash(r)])), fundstellenBestaetigt: true };
    },
    enqueue: q.enqueue, ladeRohdokumente: fail("Rohdaten"),
    ladeRohdokumentStaende: async (ids, staende) => ids.map(id => {
      const row = w.persisted.get(id); A(row, "Nur bestaetigte Einzelversion nachlesen");
      A.equal(R.standHash(row), staende[id]); return structuredClone(row);
    }),
    eagerUnderstanding: fail("Modell"), budget: { reserviere: fail("Reservierung") }
  };
  w.run = (auftrag = source) => P.HANDLER.source_fetch(auftrag, w.deps, { auftragsDeadlineMs: now + 120000 });
  return w;
}
// Bezugs- und Textlisten antworten hier leer; diese Fälle prüfen den Drucksachenweg.
const nurDrucksachen = antwort => async (url, options) => new URL(url).pathname === "/api/v1/drucksache" ? antwort(url, options)
  : new Response(JSON.stringify({ numFound: 0, documents: [] }), { headers: { "content-type": "application/json" } });
let count = 0;
async function test(name, fn) { await fn(); count++; console.log("PASS " + name); }
(async () => {
  await test("Heute amtlich beobachtete Drucksache erhält einen priorisierten, versionsgebundenen Analyseauftrag", async () => {
    const datum = "2026-11-13";
    const w = welt([DIP.normalizeDrucksache({ id: 990019, titel: "Mindestlohn und soziale Beratung", datum,
      drucksachetyp: "Antrag", fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/099/2109900.pdf" } })]);
    const gelesen = w.deps.dipDocToRawItem;
    w.deps.dipDocToRawItem = doc => ({ ...gelesen(doc), retrievedAt: new Date(now).toISOString() });
    const laden = w.deps.ladeRohdokumentStaende;
    w.deps.ladeRohdokumentStaende = async (...args) => (await laden(...args))
      .map(row => ({ ...row, published_at: datum + "T00:00:00+00:00" }));
    const geteilt = { ...source, tenantId: null, payload: { quelle: source.payload.quelle, art: "dip-geteilt" } };
    const r = await w.run(geteilt);
    const jobs = w.q.alle();
    A.equal(jobs.length, 1);
    A.equal(jobs[0].priority, 35);
    A.equal(jobs[0].tenant_id, null);
    const rohId = jobs[0].payload.dokumentIds[0];
    A.equal(jobs[0].payload.quellenstaende[rohId], R.standHash(w.persisted.get(rohId)));
    A.deepEqual(r.abrufErgebnis.analyse, [{ rohId, stand: jobs[0].payload.quellenstaende[rohId], jobId: jobs[0].id }]);
    await w.run(geteilt);
    A.equal(w.q.groesse(), 1);
    const artikel = w.deps.dipDocToRawItem(w.docs[0]);
    const tagesrelevanz = require("../lib/helmut/artikel-tagesrelevanz");
    for (const retrievedAt of [undefined, "2026-11-13", new Date(now + 1000).toISOString(), "2026-11-12T10:00:00Z"])
      A.equal(tagesrelevanz.pruefe({ ...artikel, retrievedAt }, { jetztMs: now }).geeignet, false);
    const q = require("../lib/helmut/lage-quellenbeleg").baueEingabe([{ vorgang_id: "vg-fixture" }],
      { "vg-fixture": [w.persisted.get(rohId)] }, new Date(now))[0].quellenbelege[0];
    A.equal(q.documentId, rohId);
    A.equal(q.veroeffentlichtAm, datum);
    A.equal(q.dokumentangaben.ereignisdatum, null);
  });
  await test("Defektes erstes DIP-Dokument blockiert zwei bestaetigte Nachbarn nicht", async () => {
    const w = welt(), r = await w.run(), jobs = w.q.alle();
    A.equal(w.persisted.size, 2); A.equal(r.gespeichert, 2); A.equal(r.teilfehler, 1);
    A.equal(r.vollstaendig, false); A.equal(r.grund, "artikel-eingangsfehler");
    A.equal(r.abgewieseneDipArtikel[0].dipDokumentId, "990010");
    A.equal(r.abgewieseneDipArtikel[0].status, "abgewiesen");
    A.equal(jobs.filter(j => !j.payload.artikelFehler).length, 2);
    const bad = jobs.find(j => j.payload.artikelFehler);
    A.equal(bad.payload.artikelFehler, "dip-quellfelder-nicht-bestaetigt");
    A.deepEqual(bad.payload.dipFehlerdiagnose, { version: 1, phase: "bindung",
      feld: "hash", grund: "hashabweichung", reproduktion: {} });
    A.equal(bad.payload.dipDokumentId, "990010"); A.equal(bad.max_attempts, 1);
    A(jobs.every(j => j.tenant_id === null));
    A(!JSON.stringify(bad.payload).includes("Bundesregierung"));
    A(!JSON.stringify(bad.payload).includes("declared-offline-only"));
    A(JSON.stringify(bad.payload).length < 500); A.equal(w.freed, 1); A.deepEqual(w.forbidden, []);
  });
  await test("DIP-Eingangsfehler endet nach einem Versuch sichtbar ohne Rohdaten oder Modell", async () => {
    const w = welt([dokument(990010, true)]), r = await w.run();
    A.equal(r.vollstaendig, false); A.equal(w.persistCalls, 0);
    const claimed = await w.q.claim({ owner: "synthetisch", limit: 1, types: ["document_understanding"] });
    const job = claimed.auftraege[0];
    const result = await P.fuehreAuftragAus({ auftrag: job, besitzer: "synthetisch", deps: {
      ...w.deps, handler: P.HANDLER, finish: w.q.finish, extendLease: w.q.extendLease
    } });
    A.equal(result.ausgang, "endgueltig-fehlgeschlagen");
    A.equal(w.q.hole(job.id).status, "fehlgeschlagen");
    A.match(w.q.hole(job.id).last_error, /artikel-eingangsfehler: dip-quellfelder-nicht-bestaetigt/);
    A.deepEqual(w.forbidden, []);
  });
  await test("Wiederholung und spaeter bestaetigte DIP-Version bleiben getrennt idempotent", async () => {
    const w = welt(); await w.run(); const before = w.q.alle().map(j => j.idempotency_key).sort();
    const again = await w.run(); A.equal(again.gespeichert, 0);
    A.deepEqual(w.q.alle().map(j => j.idempotency_key).sort(), before);
    w.docs[0] = dokument(990010); const recovered = await w.run();
    A.equal(recovered.teilfehler, undefined); A.equal(w.persisted.size, 3); A.equal(w.q.groesse(), 4);
    const bad = w.q.alle().find(j => j.payload.artikelFehler);
    A(w.q.alle().some(j => !j.payload.artikelFehler && j.payload.dokumentIds[0] === bad.payload.dokumentIds[0]));
    A.deepEqual(w.forbidden, []);
  });
  await test("Einzelner DIP-Abbildungsfehler behaelt brauchbare Nachbarn und Fehlerkennung", async () => {
    const w = welt([dokument(990010), dokument(990011)]), convert = w.deps.dipDocToRawItem;
    w.deps.dipDocToRawItem = doc => { if (doc.id === "990010") throw Error("synthetischer Abbildungsfehler"); return convert(doc); };
    const r = await w.run(); A.equal(w.persisted.size, 1); A.equal(r.teilfehler, 1);
    A.equal(r.abgewieseneDipArtikel[0].dipDokumentId, "990010"); A.equal(w.q.groesse(), 2);
  });
  await test("Zwoelf abgewiesene DIP-Dokumente ergeben zwoelf begrenzte Fehlerstatus ohne Persistenz", async () => {
    const w = welt(Array.from({ length: 12 }, (_, i) => dokument(990010 + i, true))), r = await w.run();
    A.equal(r.teilfehler, 12); A.equal(r.vollstaendig, false); A.equal(w.persistCalls, 0);
    A.equal(w.q.groesse(), 12); A(w.q.alle().every(j => j.payload.artikelFehler && j.max_attempts === 1));
    A.equal(new Set(w.q.alle().map(j => j.idempotency_key)).size, 12); A.deepEqual(w.forbidden, []);
  });
  await test("Ungeklaerter DIP-Fehlerstatusabschluss meldet keinen vollstaendigen Quellenerfolg", async () => {
    const w = welt(), enqueue = w.deps.enqueue;
    w.deps.enqueue = j => j.payload.artikelFehler ? Promise.reject(Error("unbekannter Schreibausgang")) : enqueue(j);
    await A.rejects(w.run(), /verstehen-nicht-eingereiht: 1/);
    A.equal(w.persisted.size, 2); A.equal(w.q.groesse(), 2); A.equal(w.freed, 1);
  });
  await test("DIP-Metadatenfehler verdeckt keinen unbekannten Persistenzausgang brauchbarer Nachbarn", async () => {
    const w = welt(); w.deps.persistRohdokumente = async () => ({ ok: false, bestaetigteIds: [], grund: "synthetischer Timeout" });
    await A.rejects(w.run(), /persistenz-fehlgeschlagen-oder-unbekannt/);
    A.equal(w.q.groesse(), 0); A.equal(w.freed, 1);
  });
  await test("DIP Queueclient speichert die konkrete Ablehnung ohne Feldwerte oder Zugangsdaten", async () => {
    const basis = { titel: "Synthetische Drucksache zur Arbeit", datum: "2026-11-08" };
    const geheim = "synthetisch-nie-in-der-quittung";
    const docs = [
      { ...basis, id: 990020 },
      { ...basis, id: 990021, ressort: [{ titel: geheim, federfuehrend: geheim }] },
      { ...basis, id: 990022, urheber: Array.from({ length: 21 }, () => ({ titel: geheim })) },
      { ...basis, id: 990023, fundstelle: { pdf_url: `https://${geheim}@dip.bundestag.de/` } },
      { ...basis, id: 990024, vorgangsbezug: [1, 1].map(id => ({ id, titel: geheim, vorgangstyp: "Antrag" })) },
      { id: 990025, ressort: [{ titel: geheim }] }
    ];
    const w = welt([]);
    w.deps.dipQueueDocuments = (ziel, opts) => DIP.getQueueDocuments(ziel, {
      ...opts,
      // Keine Nebenlesung aus der Produktionsumgebung.
      env: { ...opts.env, DIP_API_KEY: geheim, HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" },
      anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }),
        melde: async () => ({ verfuegbar: true }) },
      fetch: nurDrucksachen(async (url, options) => {
        A.equal(options.headers.Authorization, "ApiKey " + geheim);
        return new Response(JSON.stringify({ documents: docs }), { headers: { "content-type": "application/json" } });
      })
    });
    const result = await w.run();
    A.equal(result.teilfehler, 5);
    A.equal(w.persisted.size, 1);
    const jobs = w.q.alle().filter(j => j.payload.artikelFehler);
    const belege = Object.fromEntries(jobs.map(j => [j.payload.dipDokumentId, j.payload.dipFehlerdiagnose]));
    A.deepEqual(belege, {
      990021: { version: 1, phase: "normalisierung", feld: "ressort[0].federfuehrend",
        grund: "boolean-erwartet", reproduktion: { typ: "string" } },
      990022: { version: 1, phase: "normalisierung", feld: "urheber",
        grund: "liste-zu-lang", reproduktion: { typ: "array", laenge: 21, grenze: 20 } },
      990023: { version: 1, phase: "normalisierung", feld: "fundstelle.pdf_url",
        grund: "amtliche-https-adresse-erwartet", reproduktion: { typ: "string" } },
      990024: { version: 1, phase: "normalisierung", feld: "vorgangsbezug[1].id",
        grund: "vorgangskennung-doppelt", reproduktion: { typ: "number" } },
      990025: { version: 1, phase: "normalisierung", feld: "titel",
        grund: "titel-fehlt", reproduktion: { typ: "undefined" } }
    });
    const nochmal = await w.run();
    A.equal(nochmal.teilfehler, 5);
    A.equal(w.q.alle().length, 6);
    A(!JSON.stringify({ jobs, result, nochmal }).includes(geheim));
    A(jobs.every(j => j.max_attempts === 1 && j.tenant_id === null));
    A.deepEqual(w.forbidden, []);
  });
  await test("DIP berichtet überzählige verworfene Listeneinträge als begrenzten Sammelbeleg", async () => {
    const zeit = now + 60 * 60000;
    const docs = await DIP.getQueueDocuments([profile], {
      env: { ...env, HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" },
      now: () => zeit, deadlineMs: zeit + 60000,
      anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }),
        melde: async () => ({ verfuegbar: true }) },
      fetch: nurDrucksachen(async () => new Response(JSON.stringify({
        documents: Array.from({ length: 14 }, (_, i) => ({ id: 990100 + i }))
      }), { headers: { "content-type": "application/json" } }))
    });
    A.equal(docs.length, 0);
    const belege = DIP.ausgelasseneQueueEingaenge(docs);
    A.equal(belege.length, 13);
    A.deepEqual(belege.at(-1), { diagnose: { version: 1, phase: "normalisierung", feld: "antwort.documents",
      grund: "diagnosegrenze", reproduktion: { weitere: 2, grenze: 12 } } });
  });
  await test("DIP Termin-Nachladung protokolliert verworfene Titel und Drucksachennummern", async () => {
    const S = require("../lib/helmut/storage"), T = require("../lib/helmut/parlamentsbelege-produkt");
    const originalRequest = S.supabaseRequest, originalStaende = T.leseStaende;
    const zeit = now + 2 * 60 * 60000;
    let aufrufe = 0, stellen = 0;
    S.supabaseRequest = async () => [];
    T.leseStaende = async () => { stellen++; return [{ stand: { meetings: [{ tops: [{ references: ["21/3025", "21/3026"] }] }] } }]; };
    const lauf = () => DIP.getQueueDocuments([profile], {
        env: { ...env, HELMUT_ANBIETER_STEUERUNG: "on" }, now: () => zeit, deadlineMs: zeit + 60000,
        anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }),
          melde: async () => ({ verfuegbar: true }) },
        fetch: nurDrucksachen(async url => {
          aufrufe++;
          const nummer = new URL(url).searchParams.get("f.dokumentnummer");
          const doc = !nummer ? { id: 990030, titel: "Synthetische Drucksache zur Arbeit", datum: "2026-11-08" }
            : { id: nummer === "21/3025" ? 990031 : 990032,
              fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/030/2103025.pdf" },
              vorgangsbezug: [{ id: "123", titel: "Synthetischer Vorgang", vorgangstyp: "Antrag" }] };
          return new Response(JSON.stringify({ documents: [doc] }), { headers: { "content-type": "application/json" } });
        })
      });
    try {
      // Ohne Rechte an den Tagesordnungen: nur die normale Liste, kein Nachladen.
      rechteSchliessen();
      const Q = require("../lib/helmut/quellenrechte"), echt = Q.quelleGesperrt;
      A(require("../lib/helmut/quellen-bundestag-termine").QUELLEN.every(q => echt(q) === null), "der Faktenweg ist belegt");
      try { Q.quelleGesperrt = () => "quellenrechte-gesperrt: Testfall"; await lauf(); } finally { Q.quelleGesperrt = echt; }
      A.equal(aufrufe, 1); A.equal(stellen, 0);
      rechteOeffnen(); // Die Liste kommt jetzt aus dem Zwischenspeicher, dazu kommen zwei nachgeladene Drucksachen.
      const docs = await lauf();
      A.deepEqual(docs.map(d => d.id), ["990030"]);
      A.equal(aufrufe, 3);
      A.deepEqual(DIP.ausgelasseneQueueEingaenge(docs).map(e => [e.dipDokumentId, e.diagnose]), [
        ["990031", { version: 1, phase: "terminnachladung", feld: "titel", grund: "titel-fehlt",
          reproduktion: { typ: "undefined" } }],
        ["990032", { version: 1, phase: "terminnachladung", feld: "fundstelle.pdf_url",
          grund: "drucksachennummer-nicht-bestaetigt", reproduktion: {} }]
      ]);
    } finally { S.supabaseRequest = originalRequest; T.leseStaende = originalStaende; }
  });
  await test("Geteilter Morgenauftrag bindet die nachgeladene Drucksache mit mehreren Vorgängen auch beim Retry", async () => {
    const storage = require("../lib/helmut/storage"), termine = require("../lib/helmut/parlamentsbelege-produkt");
    const originalRequest = storage.supabaseRequest, originalStaende = termine.leseStaende;
    const basis = Array.from({ length: 12 }, (_, i) => ({
      id: 990100 + i, titel: "Synthetische Drucksache zur Arbeit " + i, datum: "2026-11-13"
    }));
    const termin = { ...basis[0], id: 990200, datum: "2026-11-12",
      fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/030/2103025.pdf" },
      vorgangsbezug: [{ id: "123", titel: "Synthetischer Vorgang", vorgangstyp: "Antrag" },
        { id: "124", titel: "Weiterer amtlicher Vorgang", vorgangstyp: "Gesetzgebung" }] };
    const w = welt([]);
    const geteilt = { ...source, tenantId: null, payload: { quelle: source.payload.quelle, art: "dip-geteilt" } };
    const zeit = now + 3 * 3600000;
    let gespeichert = false, basisAbrufe = 0, terminAbrufe = 0;
    storage.supabaseRequest = async () => gespeichert ? [...w.persisted.values()].filter(d => d.url === termin.fundstelle.pdf_url)
      : [{ url: termin.fundstelle.pdf_url, source_id: "dip" }];
    termine.leseStaende = async () => [{ stand: { meetings: [{ tops: [{ references: ["21/3025"] }] }] } }];
    try {
      w.deps.dipQueueDocuments = (ziel, opts) => DIP.getQueueDocuments(ziel, {
        ...opts, now: () => zeit, deadlineMs: zeit + 60000,
        env: { ...opts.env, HELMUT_ANBIETER_STEUERUNG: "on" },
        anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }),
          melde: async () => ({ verfuegbar: true }) },
        fetch: nurDrucksachen(async url => {
          const nummer = new URL(url).searchParams.get("f.dokumentnummer");
          if (nummer) { A.equal(nummer, "21/3025"); terminAbrufe++; } else basisAbrufe++;
          return new Response(JSON.stringify({ documents: nummer ? [termin] : basis }),
            { headers: { "content-type": "application/json" } });
        })
      });
      const persist = w.deps.persistRohdokumente;
      w.deps.persistRohdokumente = async () => { throw Error("synthetische persistenz vor dem Schreiben fehlgeschlagen"); };
      await A.rejects(w.run(geteilt), /vor dem Schreiben/);
      A.equal(w.persisted.size, 0);
      w.deps.persistRohdokumente = persist;
      const ergebnis = await w.run(geteilt);
      A.equal(ergebnis.abrufErgebnis.art, "rohfassungen");
      A.equal(w.persisted.size, 13);
      const nachgeladen = [...w.persisted.values()].find(row => row.url === termin.fundstelle.pdf_url);
      A.deepEqual(Q.lese(nachgeladen)?.vorgangsbezug, termin.vorgangsbezug);
      A(ergebnis.abrufErgebnis.analyse.some(b => b.rohId === nachgeladen.id && b.stand === R.standHash(nachgeladen)));
      A.equal(basisAbrufe, 1);
      A.equal(terminAbrufe, 2);
      gespeichert = true;
      await w.run(geteilt);
      A.equal(terminAbrufe, 2, "Bereits vorhandene Termin-Drucksache wird nicht erneut geladen");
      A.deepEqual(w.forbidden, []);
      // Grenze: 12 Titeltreffer, 24 überwiesene und 6 persönliche Drucksachen, zweimal 6 Reden, 8 Termin-Drucksachen.
      const B = require("../lib/helmut/dip-bezug"), grenze = 12 + B.UEBERWEISUNGEN_JE_PROFIL + B.JE_PROFIL + 12 + 8;
      A.equal(grenze, 62);
      w.deps.dipQueueDocuments = async () => Array.from({ length: grenze + 1 }, (_, i) => dokument(991000 + i));
      await A.rejects(w.run(geteilt), /dip-eingang-ungueltig/);
    } finally { storage.supabaseRequest = originalRequest; termine.leseStaende = originalStaende; }
  });
  await test("Regulärer DIP-Queue-Einstieg erreicht aktuelles Plenum auch bei acht offenen Ausschussreferenzen", async () => {
    const storage = require("../lib/helmut/storage"), termine = require("../lib/helmut/parlamentsbelege-produkt");
    const N = require("../lib/helmut/dip-terminnachladung");
    const originalRequest = storage.supabaseRequest, originalStaende = termine.leseStaende;
    const zeit = Date.parse("2026-12-18T07:30:00+01:00");
    const ausschuss = Array.from({ length: 8 }, (_, i) => "21/" + (5000 + i));
    const nachgeladen = [];
    storage.supabaseRequest = async () => [];
    termine.leseStaende = async () => [
      { stand: { meetings: [{ tops: [{ references: ausschuss }] }] } },
      { stand: { art: "plenum", retrievedAt: new Date(zeit).toISOString(),
        documents: [{ meetings: [{ day: "2026-12-18" }], references: ["21/9887"] }] } }
    ];
    try {
      const docs = await DIP.getQueueDocuments([profile], {
        env: { ...env, HELMUT_ANBIETER_STEUERUNG: "on" }, now: () => zeit, deadlineMs: zeit + 60000,
        anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }),
          melde: async () => ({ verfuegbar: true }) },
        fetch: nurDrucksachen(async url => {
          const nummer = new URL(url).searchParams.get("f.dokumentnummer");
          if (nummer) nachgeladen.push(nummer);
          const documents = nummer ? [{ id: 992000 + nachgeladen.length, titel: "Synthetische Drucksache",
            datum: "2026-12-15", fundstelle: { pdf_url: N.drucksachenUrl(nummer) },
            vorgangsbezug: [{ id: "123", titel: "Synthetischer Vorgang", vorgangstyp: "Antrag" }] }] : [];
          return new Response(JSON.stringify({ documents }), { headers: { "content-type": "application/json" } });
        })
      });
      A.deepEqual(nachgeladen, [...ausschuss.slice(0, 7), "21/9887"]);
      A.equal(docs.length, N.MAX);
      A(docs.some(d => d.url === N.drucksachenUrl("21/9887")));
    } finally { storage.supabaseRequest = originalRequest; termine.leseStaende = originalStaende; }
  });
  await test("DIP geht nach verworfener Seite weiter und liest die teilweise Antwort bei Wiederaufnahme frisch", async () => {
    const zeit = now + 4 * 3600000;
    const belege = [{ id: 990210, titel: "Synthetische Drucksache zur Arbeit", datum: "2026-11-13" },
      { id: 990211, titel: "Synthetische Drucksache zu Arbeit und sozialer Beratung", datum: "2026-11-13" }];
    const cursorAbrufe = [];
    let korrigiert = false;
    const abrufen = () => DIP.getQueueDocuments([profile], {
      env: { ...env, HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" },
      now: () => zeit, deadlineMs: zeit + 60000,
      anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }),
        melde: async () => ({ verfuegbar: true }) },
      fetch: nurDrucksachen(async url => {
        const cursor = new URL(url).searchParams.get("cursor");
        cursorAbrufe.push(cursor);
        const doc = !cursor && !korrigiert ? { id: belege[0].id } : belege[cursor ? 1 : 0];
        return new Response(JSON.stringify({ documents: [doc], cursor: "seite-zwei" }),
          { headers: { "content-type": "application/json" } });
      })
    });
    const teilweise = await abrufen();
    A.deepEqual(teilweise.map(d => d.id), ["990211"]);
    A.equal(DIP.ausgelasseneQueueEingaenge(teilweise)[0]?.diagnose.grund, "titel-fehlt");
    korrigiert = true;
    const voll = await abrufen();
    A.deepEqual(voll.map(d => d.id), ["990210", "990211"]);
    A.deepEqual(DIP.ausgelasseneQueueEingaenge(voll), []);
    A.deepEqual(cursorAbrufe, [null, "seite-zwei", null, "seite-zwei"]);
  });
  await test("DIP teilt den Basiscache nur innerhalb desselben amtlichen Datumsfensters und derselben Wahlperiode", async () => {
    let zeit = Date.parse("2026-11-13T23:50:00Z");
    const abfragen = [];
    const abrufen = periode => DIP.getQueueDocuments([profile], {
      env: { ...env, DIP_WAHLPERIODE: periode, HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" },
      now: () => zeit, deadlineMs: zeit + 60000,
      anbieterDeps: { reserviere: async () => ({ verfuegbar: true, erlaubt: true }),
        melde: async () => ({ verfuegbar: true }) },
      fetch: nurDrucksachen(async url => {
        const parameter = new URL(url).searchParams;
        abfragen.push([parameter.get("f.wahlperiode"), parameter.get("f.datum.start")]);
        const documents = [{ id: 990219 + abfragen.length, titel: "Synthetische Drucksache zur Arbeit",
          datum: new Date(zeit).toISOString().slice(0, 10) }];
        return new Response(JSON.stringify({ documents }), { headers: { "content-type": "application/json" } });
      })
    });
    A.equal((await abrufen("21"))[0]?.id, "990220");
    A.equal((await abrufen("21"))[0]?.id, "990220");
    zeit = Date.parse("2026-11-14T00:01:00Z");
    A.equal((await abrufen("21"))[0]?.id, "990221");
    A.equal((await abrufen("22"))[0]?.id, "990222");
    A.deepEqual(abfragen, [["21", "2026-10-23"], ["21", "2026-10-24"], ["22", "2026-10-24"]]);
  });
  await test("DIP gebundene Listen akzeptieren null und verwerfen explizites undefined", async () => {
    const doc = DIP.normalizeDrucksache({ id: 990040, titel: "Synthetische Drucksache zur Arbeit", datum: "2026-11-08" });
    const row = S.dipDocToRawItem(doc);
    A(Q.lese(row));
    for (const feld of ["urheber", "ressort"]) {
      let diagnose;
      A.equal(Q.lese({ ...row, dipQuellfelder: { ...row.dipQuellfelder, [feld]: undefined } },
        befund => { diagnose = befund; }), null);
      A.deepEqual(diagnose, { version: 1, phase: "bindung", feld, grund: "liste-erwartet", reproduktion: { typ: "undefined" } });
    }
  });
  await test("DIP Abbildungs- und Bindungsdiagnose lassen fremden Text aus", async () => {
    const w = welt([dokument(990010), dokument(990011)]);
    const convert = w.deps.dipDocToRawItem;
    const fremd = "synthetisch-nie-in-der-diagnose";
    w.deps.dipDocToRawItem = (doc, beiAblehnung) => {
      if (doc.id === "990010") throw Error(fremd);
      return { ...convert(doc, beiAblehnung), title: fremd };
    };
    A.equal((await w.run()).teilfehler, 2);
    const payloads = w.q.alle().map(j => j.payload);
    A.deepEqual(payloads.map(p => p.dipFehlerdiagnose), [
      { version: 1, phase: "abbildung", feld: "dokument", grund: "abbildung-fehlgeschlagen", reproduktion: {} },
      { version: 1, phase: "bindung", feld: "bindung.titel", grund: "bindungsabweichung", reproduktion: {} }
    ]);
    A(!JSON.stringify(payloads).includes(fremd));
    A.equal(w.persistCalls, 0);
    A.deepEqual(w.forbidden, []);
  });
  await test("Ohne modernen Kern bleibt die vorhandene strenge DIP-Stapelgrenze bestehen", async () => {
    const w = welt(); w.deps.env = { ...env, HELMUT_SCALABLE_PIPELINE: "off" };
    await A.rejects(w.run(), /dip-quellfelder-nicht-bestaetigt/);
    A.equal(w.persistCalls, 0); A.equal(w.q.groesse(), 0); A.equal(w.freed, 1);
  });
  console.log(`${count}/${count} neue DIP-Einzelartikel-Isolationsfaelle bestanden; keine externen Aufrufe.`);
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
