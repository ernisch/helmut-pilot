"use strict";

// Kleine isolierte Fortsetzung: vorhandene Originalfixtures, keine Netz-/Modellaufrufe.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
process.env.HELMUT_VORBEDINGUNG_WARTE_MS = "10000";
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const P = require("../lib/helmut/scalable-pipeline"), D = require("../lib/helmut/dedup");
const C = require("../lib/helmut/crawler");
const G = require("../lib/helmut/artikelkontext-gewinnung");
const start = Date.parse("2026-11-09T04:00:00Z");
const profile = { id: "queue-offline", name: "Synthetischer Queue Test", party: "SPD", parliamentType: "Bundestag",
  state: "Niedersachsen", focusTopics: ["Arbeit", "Soziales"], profileActive: true };
const contract = { version: 1, profileId: profile.id, startsAt: "2026-11-05T00:00:00.000Z", dailyLimitUsd: 1, totalLimitUsd: 30,
  route: { provider: "azure", responsesUrl: "https://offline.openai.azure.com/openai/v1/responses", model: "gpt-5-mini" } };
const env = { HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "www.dgb.de,www.radio-hannover.de",
  HELMUT_UNDERSTANDING_JOB_BUDGET_MS: "120000", HELMUT_BETRIEBSKOSTENVERTRAG_JSON: JSON.stringify(contract) };
const feed = C.parseRssItems(fs.readFileSync(path.join(__dirname, "fixtures/quelleninhalt-20261107/dgb-google.xml"), "utf8"))[0];
const docs = [
  { ...D.toRawDocumentRow(C.normalizeRawItem({ ...feed, originalUrl: feed.url,
    url: "https://www.dgb.de/service/weiterer-service/tarifmeldungen/tarifmeldung/dritte-tarifrunde-im-gebaeudereiniger-handwerk-endet-ohne-ergebnis/" },
  { id: "dgb", name: "DGB", type: "association", url: "https://news.google.com/rss/search?q=site:dgb.de" })), source_name: "DGB" },
  D.toRawDocumentRow({ title: "Sozialverband warnt vor Altersarmut in Niedersachsen - Radio Hannover", sourceName: "Radio Hannover", sourceType: "media",
    url: "https://www.radio-hannover.de/hannover-news/sozialverband-warnt-vor-altersarmut-in-niedersachsen", publishedAt: "2026-11-06T11:11:24Z" })
];
const job = { id: "queue-offline-job", idempotencyKey: "queue-offline-key", createdAt: new Date(start).toISOString(),
  payload: { dokumentIds: docs.map(d => d.id) } };
const understanding = P.HANDLER.document_understanding;
function deps(extra = {}) { return { env, now: () => start, listFullProfiles: async () => [profile],
  klassen: { belege: async () => ({ erlaubt: true, slot: "synthetische-klassengrenze" }), gebeFrei: async () => {} },
  ladeRohdokumente: async () => docs, verstehenKonkurrenz: () => false,
  ...extra }; }
const result = (documents, offen = false) => ({ dokumente: documents, fortsetzungOffen: offen,
  artikelkontextVersorgung: Object.assign(async () => ({ angefordert: false }), { nurBestand: true }) });
let count = 0;
async function test(name, fn) { await fn(); count++; console.log("PASS " + name); }
(async () => {
  await test("Künftige amtliche Neufassung wartet vor Originalversorgung und Modellbudget", async () => {
    const d = { ...docs[0], amtlicheDirektNachfolge: true, published_at: new Date(start + 600000).toISOString() };
    const lauf = { ...job, priority: 40, payload: { dokumentIds: [d.id],
      quellenstaende: { [d.id]: require("../lib/helmut/roh-quellenstaende").standHash(d) } } };
    const result = await understanding(lauf, deps({
      env: { ...env, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" },
      ladeRohdokumentStaende: async () => [d],
      vorbereiteGespeicherteInhalte: async () => assert.fail("Kein Originalabruf vor Veröffentlichung"),
      eagerUnderstanding: async () => assert.fail("Kein Modell vor Veröffentlichung"),
      budget: { reserviere: async () => assert.fail("Kein Budget vor Veröffentlichung") }
    }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(result.zurueckgestellt, true);
    assert.equal(result.grund, "amtliche-direktfassung-noch-nicht-publiziert");
  });
  await test("Bereits geladene Eingabe ausserhalb Kandidatenauswahl bleibt dauerhaft eingereiht", async () => {
    const jobs = [], erhalten = [];
    const r = await P.HANDLER.source_fetch({ id: "cap-offline", payload: { quelle: { id: "quelle" } } }, {
      hardeningConfig: () => ({ enabled: false }),
      crawlAllSources: async () => ({ rawItems: docs.slice(0, 1), results: [{ ok: true, items: docs }] }),
      persistRohdokumente: async rows => { erhalten.push(...rows); return { ok: true, neuIds: rows.map(d => d.id), bestaetigteIds: rows.map(d => d.id) }; },
      enqueue: async j => { jobs.push(j); return { verfuegbar: true, neu: true }; }
    });
    assert.equal(r.rohitems, 2); assert.equal(r.sofortKandidaten, 1);
    assert.deepEqual(erhalten, docs); assert.deepEqual(jobs[0].payload.dokumentIds, docs.map(d => d.id).sort());
  });
  await test("Persistiert, Enqueuefehler, Wiederholung: vorhandene IDs erneut einreihen ohne Neuzaehler", async () => {
    let persisted = false, fail = true; const seen = [];
    const d = { hardeningConfig: () => ({ enabled: false }), crawlAllSources: async () => ({ rawItems: docs, results: [{ ok: true }] }),
      persistRohdokumente: async () => { const neuIds = persisted ? [] : docs.map(d => d.id); persisted = true;
        return { ok: true, neuIds, bestaetigteIds: docs.map(d => d.id), vorhandene: docs.length - neuIds.length }; },
      enqueue: async input => { seen.push(input); return { verfuegbar: !fail, neu: !fail }; } };
    const sourceJob = { id: "source-offline", payload: { quelle: { id: "fixture-source" } } };
    await assert.rejects(P.HANDLER.source_fetch(sourceJob, d), /verstehen-nicht-eingereiht/);
    fail = false; const r = await P.HANDLER.source_fetch(sourceJob, d);
    assert.equal(r.neueRohdokumente, 0); assert.equal(r.gespeichert, 0); assert.equal(r.bereitsVorhanden, 2);
    assert.equal(r.verstehensAuftraege, 1); assert.deepEqual(seen[0], seen[1]); assert.equal(seen[1].tenantId, null);
  });
  await test("Teilvorbereitung bleibt offen; zweiter Slot nutzt Fixturebeleg und verarbeitet nur Rest", async () => {
    let clock = start, phase = 0, reservations = 0; const receipts = new Map(), understood = new Set(), budgets = [];
    const d = deps({ now: () => clock,
      budget: { reserviere: async arg => { assert.equal(arg.mandatsId, null); reservations++; return { erlaubt: true }; }, melde: async () => {} },
      vorbereiteGespeicherteInhalte: async input => {
        assert.deepEqual(input.profile, [profile]); assert.equal(input.deadlineMs, clock + 120000);
        const index = phase++, doc = docs[index];
        const body = fs.readFileSync(path.join(__dirname, "fixtures/inhaltsversorgung-20261108", index ? "radio-hannover.html" : "dgb-artikel.html"), "utf8");
        const r = G.gewinneArtikelEinstieg(doc, { body, finalUrl: doc.url, gelesenAm: new Date(clock).toISOString() });
        assert.equal(r.ok, true, r.reason); receipts.set(doc.id, r.beleg);
        clock += 15000;
        return { dokumente: docs, fortsetzungOffen: index === 0,
          befund: docs.map(d => ({ id: d.id, status: receipts.has(d.id) ? "belegt" : "luecke" })),
          artikelkontextVersorgung: Object.assign(async selected => ({ angefordert: true, ok: receipts.has(selected[0].id),
            beleg: receipts.get(selected[0].id) }), { nurBestand: true }) };
      },
      eagerUnderstanding: async (documents, opts) => {
        budgets.push(opts.budgetMs); assert.equal(opts.betriebskostenProfileId, profile.id);
        assert.equal(opts.zweiterVersuch, true, "Der Regelbetrieb fragt nach verworfener Antwort einmal nach");
        let processed = 0, deferred = 0; const results = [];
        for (const doc of documents) {
          if (understood.has(doc.id)) continue;
          const r = await opts.artikelkontextVersorgung([doc]);
          if (!r.ok) { deferred++; continue; }
          assert.ok(r.beleg.text.length > 600); understood.add(doc.id); processed++;
          results.push({ status: "saved", promptDokumentIds: [doc.id] });
        }
        return { processed, deferred, results };
      } });
    let r = await understanding(job, d, { auftragsDeadlineMs: clock + 120000 });
    assert.equal(r.zurueckgestellt, true); assert.equal(r.ok, false); assert.equal(understood.size, 1);
    assert.deepEqual(r.fortschrittPayload.quellenRestDokumentIds, [docs[1].id]);
    r = await understanding({ ...job, payload: r.fortschrittPayload }, d, { auftragsDeadlineMs: clock + 120000 });
    assert.equal(r.ok, true); assert.equal(understood.size, 2); assert.equal(receipts.size, 2);
    assert.deepEqual(budgets, [105000, 105000]); assert.equal(reservations, 2);
  });
  await test("Abweichende Profilbindung vertagt auch den letzten Versuch vor Beschaffung und Modell", async () => {
    for (const profiles of [[{ ...profile, id: "anderes-profil" }], [profile, { ...profile, id: "zweites-profil" }], [{ ...profile, profileActive: false }]]) {
      let vertagt = 0;
      const doc = docs[0];
      const d = deps({ env: { ...env, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" }, handler: P.HANDLER,
        ladeRohdokumentStaende: async () => [doc],
        listFullProfiles: async () => profiles,
        vorbereiteGespeicherteInhalte: async () => assert.fail("Beschaffung gesperrt"),
        eagerUnderstanding: async () => assert.fail("Modell gesperrt"),
        finish: async () => assert.fail("Kein Fehlversuch bei abweichender Profilbindung"),
        zurueckstellen: async args => {
          assert.equal(args.grund, "betriebskosten-profilbindung-abweichend");
          assert.ok(args.delayMs > 5 * 60000);
          vertagt++;
          return { verfuegbar: true, uebernommen: true };
        } });
      const r = await P.fuehreAuftragAus({ auftrag: { id: job.id, job_type: "document_understanding",
        payload: { dokumentIds: [doc.id], quellenstaende: { [doc.id]: "a".repeat(64) } },
        attempts: 3, max_attempts: 3 }, deps: d, besitzer: "queue-test", leaseMs: 300000 });
      assert.equal(r.ausgang, "zurueckgestellt");
      assert.equal(vertagt, 1);
    }
  });
  await test("Keine Restzeit nach Beschaffung reserviert weder Jobbudget noch Modell", async () => {
    let clock = start;
    const r = await understanding(job, deps({ now: () => clock,
      vorbereiteGespeicherteInhalte: async () => { clock += 120001; return { ...result(docs), befund: docs.map(d => ({ id: d.id, status: "belegt" })) }; },
      budget: { reserviere: async () => { throw Error("Budget unzulaessig"); } },
      eagerUnderstanding: async () => { throw Error("Modell unzulaessig"); } }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.zurueckgestellt, true);
  });
  await test("Teilweise verstandener Altpfad und Zeitbudgetausgang bleiben in bestehender Queue", async () => {
    for (const ergebnis of [{ processed: 1, deferred: 1 }, { processed: 1, counts: { "skipped-zeitbudget": 1 } }]) {
      const r = await understanding(job, deps({ env: {}, eagerUnderstanding: async () => ergebnis }));
      assert.equal(r.ok, false); assert.equal(r.zurueckgestellt, true);
    }
  });
  await test("Zurueckstellung nennt den belegten Befundgrund statt nur artikelkontext-offen", async () => {
    const begruendet = await understanding(job, deps({
      vorbereiteGespeicherteInhalte: async () => ({ dokumente: [],
        befund: docs.map(d => ({ id: d.id, status: "nicht-ausgewaehlt", reason: "kein-vorlaeufiger-bezug" })),
        artikelkontextVersorgung: Object.assign(async () => ({ angefordert: false }), { nurBestand: true }) }),
      eagerUnderstanding: async () => assert.fail("ohne Text kein Modell") }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(begruendet.zurueckgestellt, true);
    assert.equal(begruendet.grund, "artikelkontext-offen: kein-vorlaeufiger-bezug");
    const ohneBefund = await understanding(job, deps({
      vorbereiteGespeicherteInhalte: async () => ({ dokumente: [], befund: [],
        artikelkontextVersorgung: Object.assign(async () => ({ angefordert: false }), { nurBestand: true }) }),
      eagerUnderstanding: async () => assert.fail("ohne Text kein Modell") }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(ohneBefund.grund, "artikelkontext-offen: befund-ohne-grund");
  });
  await test("Spaeter Artikelausgang nennt seinen Ergebnisgrund statt nur artikel-verarbeitung-offen", async () => {
    const r = await understanding(job, deps({
      vorbereiteGespeicherteInhalte: async () => ({ dokumente: docs,
        befund: docs.map(d => ({ id: d.id, status: "belegt" })),
        artikelkontextVersorgung: Object.assign(async () => ({ angefordert: false }), { nurBestand: true }) }),
      eagerUnderstanding: async () => ({ skipped: true, reason: "artikel-verarbeitung-offen",
        processed: docs.length, counts: { "skipped-store": docs.length },
        results: docs.map(() => ({ status: "skipped-store", reason: "quellenverknuepfung-nicht-bestaetigt" })) }) }),
    { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.zurueckgestellt, true);
    assert.equal(r.grund, "verstehen-uebersprungen: artikel-verarbeitung-offen: quellenverknuepfung-nicht-bestaetigt");
  });
  await test("Weist die Datenbank den Analysestart ab, bleibt ihr fester Code sichtbar, ihr Rohtext nicht", async () => {
    const roh = message => "vertrag-nicht-pruefbar:Supabase storage failed (400): "
      + JSON.stringify({ code: "P0001", details: "GEHEIM", hint: null, message });
    for (const [reason, code] of [
      [roh("ko-quellenfassung-standhash-abweichend"), "ko-quellenfassung-standhash-abweichend"],
      ["modellstart-abgelehnt:" + roh("anderer Fehler"), "vertrag-nicht-pruefbar"]]) {
      const r = await understanding(job, deps({
        vorbereiteGespeicherteInhalte: async () => ({ dokumente: docs,
          befund: docs.map(d => ({ id: d.id, status: "belegt" })),
          artikelkontextVersorgung: Object.assign(async () => ({ angefordert: false }), { nurBestand: true }) }),
        eagerUnderstanding: async () => ({ skipped: true, reason: "artikel-verarbeitung-offen",
          processed: docs.length, counts: { "skipped-cluster-belegt": docs.length },
          results: docs.map(() => ({ status: "skipped-cluster-belegt", reason })) }) }),
      { auftragsDeadlineMs: start + 120000 });
      assert.equal(r.zurueckgestellt, true);
      assert.equal(r.grund, "verstehen-uebersprungen: artikel-verarbeitung-offen: " + code);
    }
  });
  await test("Negativer Beleg bleibt offen; wiederholter Bestand startet kein Modell", async () => {
    let bestaende = 0, callbacks = 0;
    const d = deps({ vorbereiteGespeicherteInhalte: async () => { bestaende++; return {
      ...result(docs), artikelkontextVersorgung: async () => { callbacks++; return { angefordert: true, ok: false, reason: "negativer-beleg" }; }
    }; }, eagerUnderstanding: async (documents, opts) => {
      const r = await opts.artikelkontextVersorgung(documents); assert.equal(r.ok, false);
      return { processed: 1, counts: { "skipped-artikelkontext": 1 } };
    } });
    for (let i = 0; i < 2; i++) assert.equal((await understanding(job, d, { auftragsDeadlineMs: start + 120000 })).zurueckgestellt, true);
    assert.equal(bestaende, 2); assert.equal(callbacks, 0, "Kein bereiter Artikel: Understanding wird gar nicht betreten");
  });
  await test("Auch vor dem Modell vertagte Inhalte behalten vorhandene endliche Wartefrist", async () => {
    await assert.rejects(understanding({ ...job, createdAt: "2020-01-01T00:00:00Z" }, deps({
      vorbereiteGespeicherteInhalte: async () => result([]) }), { auftragsDeadlineMs: start + 120000 }), /verstehen-uebersprungen-dauerhaft/);
  });
  await test("Belegter Slotrestmangel macht einen historischen Analyseauftrag nicht terminal", async () => {
    const doc = docs[0], buchungen = [];
    const alt = { ...P.einzelArtikelAuftrag({ id: doc.id, stand: "a".repeat(64) }),
      id: job.id, createdAt: "2026-11-04T00:00:00.000Z" };
    const r = await understanding(alt, deps({
      env: { ...env, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" },
      ladeRohdokumentStaende: async () => [doc],
      vorbereiteGespeicherteInhalte: async () => ({ ...result([doc]), befund: [{ id: doc.id, status: "belegt" }] }),
      budget: { reserviere: async () => ({ erlaubt: true }), melde: async b => buchungen.push(b.ungenutzt) },
      eagerUnderstanding: async () => ({ processed: 0, restzeitVorErstemClusterErschoepft: true })
    }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.grund, "analyse-slotrest-erschoepft");
    assert.equal(r.zeitbudgetErschoepft, true);
    assert.deepEqual(buchungen, [true]);
  });
  await test("Bestaetigte Originalgrenze vertagt den Einzelartikel bis zur Freigabe statt pauschal", async () => {
    const doc = docs[0], wiederFaelligMs = Date.parse("2026-11-10T00:00:00.000Z");
    const row = { id: job.id, job_type: "document_understanding", created_at: job.createdAt,
      payload: { dokumentIds: [doc.id], quellenstaende: { [doc.id]: "a".repeat(64) } } };
    let clock = start, vertagungen = 0;
    const d = deps({ env: { ...env, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" },
      handler: P.HANDLER, now: () => clock, ladeRohdokumentStaende: async () => [doc],
      vorbereiteGespeicherteInhalte: async () => {
        clock += 2500;
        return { ...result([]), befund: [{ id: doc.id, status: "vertagt", reason: "original-tagesgrenze", wiederFaelligMs }] };
      },
      budget: { reserviere: async () => assert.fail("Kein Modellbudget ohne Originalbeleg") },
      eagerUnderstanding: async () => assert.fail("Keine Analyse ohne Originalbeleg"),
      finish: async () => assert.fail("Vertagung darf den Job nicht abschliessen"),
      zurueckstellen: async args => {
        vertagungen++;
        assert.equal(args.grund, "original-tagesgrenze");
        assert.equal(clock + args.delayMs, wiederFaelligMs);
        return { verfuegbar: true, uebernommen: true };
      } });
    const r = await P.fuehreAuftragAus({ auftrag: row, deps: d, besitzer: "queue-test", leaseMs: 300000 });
    assert.equal(r.ausgang, "zurueckgestellt");
    assert.equal(vertagungen, 1);
  });
  await test("Ein vorhandener Link und ein abgeschlossener Vorgang quittieren keine offene Pflichtlektüre", async () => {
    const doc = docs[0];
    const alt = { ...P.einzelArtikelAuftrag({ id: doc.id, stand: "a".repeat(64) }), id: job.id, createdAt: "2026-12-08T00:00:00.000Z" };
    const lauf = async ergebnisRest => {
      let modell = 0;
      const r = await understanding(alt, deps({
        env: { ...env, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" },
        ladeRohdokumentStaende: async () => [doc],
        vorbereiteGespeicherteInhalte: async () => ({ ...result([doc]), befund: [{ id: doc.id, status: "belegt" }] }),
        budget: { reserviere: async () => ({ erlaubt: true }), melde: async () => {} },
        eagerUnderstanding: async () => { modell++; return { skipped: false, processed: 1,
          counts: { "skipped-bestandslesefehler": 1 }, results: [{ vorgangId: "vg-x", status: "skipped-bestandslesefehler",
            reason: "bestandslesefehler", documents: 1, ...ergebnisRest }] }; }
      }), { auftragsDeadlineMs: start + 120000 });
      return { r, modell };
    };
    const konflikt = { begruendung: "artikel-bestandszuordnung-konflikt", lesefehler: "artikel-bereits-zugeordnet" };
    for (const rest of [{ ...konflikt, bestandStatus: "complete" }, { ...konflikt, bestandStatus: "pending" }, { ...konflikt },
      { ...konflikt, begruendung: "bundestags-sitzungskonflikt", bestandStatus: "complete" },
      { begruendung: "bestandslesefehler", lesefehler: "StorageReadError", bestandStatus: "complete" },
      { begruendung: "artikel-bestandszuordnung-nicht-pruefbar", lesefehler: "x", bestandStatus: "complete" }]) {
      const offen = await lauf(rest);
      assert.equal(offen.r.ok, false, JSON.stringify(rest)); assert.equal(offen.r.zurueckgestellt, true);
      assert.equal(offen.r.grund, `verstehen-uebersprungen: artikel-verarbeitung-offen: ${rest.begruendung}`);
    }
    const zulässig = await lauf({ ...konflikt, zuordnungsgrund: "bestand-mehrere-ereignisse" });
    assert.match(zulässig.r.grund, /artikel-bestandszuordnung-konflikt \(bestand-mehrere-ereignisse\)$/);
    const unbekannt = await lauf({ ...konflikt, zuordnungsgrund: "privater-beispielwert" });
    assert.match(unbekannt.r.grund, /artikel-bestandszuordnung-konflikt$/);
  });
  await test("KI-Fehlergrund des ersten Versuchs ueberlebt CAS-Sperre und Parken (08.12.2026)", async () => {
    const doc = docs[0];
    const basis = { ...P.einzelArtikelAuftrag({ id: doc.id, stand: "a".repeat(64) }), id: job.id, createdAt: "2026-12-08T00:00:00.000Z" };
    const lauf = (lastError, ergebnis) => understanding({ ...basis, lastError }, deps({
      env: { ...env, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" },
      ladeRohdokumentStaende: async () => [doc],
      vorbereiteGespeicherteInhalte: async () => ({ ...result([doc]), befund: [{ id: doc.id, status: "belegt" }] }),
      budget: { reserviere: async () => ({ erlaubt: true }), melde: async () => {} },
      eagerUnderstanding: async () => ergebnis }), { auftragsDeadlineMs: start + 120000 });
    const unbekannt = { processed: 1, counts: { "skipped-ausgang-unbekannt": 1 },
      results: [{ status: "skipped-ausgang-unbekannt", ausgang: "unbekannt" }] };
    const geparkt = { processed: 1, counts: { "skipped-failed": 1 }, results: [{ status: "skipped-failed" }] };
    const gesperrtNachValidierung = { ...unbekannt, results: [{ ...unbekannt.results[0], vorherigeValidierungVerworfen: true }] };
    await assert.rejects(lauf(null, gesperrtNachValidierung),
      { message: "artikel-pruefung-fehlgeschlagen: vorgang-gesperrt [validierung-fehlgeschlagen]" });
    await assert.rejects(lauf(null, { ...gesperrtNachValidierung,
      counts: { "skipped-ausgang-unbekannt": 2 }, results: [...gesperrtNachValidierung.results, ...unbekannt.results] }),
      { message: "modellausgang-unbekannt: artikel bleibt durch CAS gesperrt" });
    const ersteValidierung = { processed: 1, counts: { "skipped-invalid": 1 }, results: [{
      status: "skipped-invalid", ausgang: "unbekannt", errors: ["quellenbeleg-mentioned_people", "privater Modellinhalt"]
    }] };
    const erstgrund = "artikel-pruefung-fehlgeschlagen: modellantwort-verworfen [quellenbeleg-mentioned_people]";
    await assert.rejects(lauf(null, ersteValidierung), { message: erstgrund });
    await assert.rejects(lauf(erstgrund, unbekannt), {
      message: erstgrund
    });
    await assert.rejects(lauf(erstgrund, geparkt), { message: erstgrund });
    const abweisungOhneDetail = { ...ersteValidierung, results: [{ ...ersteValidierung.results[0], errors: [] }] };
    await assert.rejects(lauf(null, abweisungOhneDetail),
      { message: "artikel-pruefung-fehlgeschlagen: modellantwort-verworfen" });
    const gemischt = { processed: 2, counts: { "skipped-invalid": 1, "skipped-ausgang-unbekannt": 1 },
      results: [...ersteValidierung.results, ...unbekannt.results] };
    await assert.rejects(lauf(null, gemischt), /^Error: modellausgang-unbekannt:/);
    // 1. Wiederholung: konkreter Grund des ersten Versuchs wird getragen.
    await assert.rejects(lauf("ki-aufruf-zeitueberschreitung nach 60000 ms", unbekannt),
      /^Error: modellausgang-unbekannt: artikel bleibt durch CAS gesperrt \| zuvor: ki-aufruf-zeitueberschreitung nach 60000 ms$/);
    // 2. Wiederholung: derselbe Grund bleibt, wird nicht verdoppelt und nicht durch die Allgemeinmeldung ersetzt.
    await assert.rejects(lauf("modellausgang-unbekannt: artikel bleibt durch CAS gesperrt | zuvor: ki-aufruf-zeitueberschreitung nach 60000 ms", unbekannt),
      /^Error: modellausgang-unbekannt: artikel bleibt durch CAS gesperrt \| zuvor: ki-aufruf-zeitueberschreitung nach 60000 ms$/);
    // Der geparkte Vorgang darf die Quarantaene eines offenen Modellausgangs
    // nicht in einen allgemeinen Artikelpruefungsfehler umetikettieren.
    const gesperrt = "modellausgang-unbekannt: artikel bleibt durch CAS gesperrt | zuvor: ki-aufruf-zeitueberschreitung";
    await assert.rejects(lauf(gesperrt, geparkt), { message: gesperrt });
    await assert.rejects(lauf("modellausgang-unbekannt: quellenbeleg-ausschuesse", geparkt),
      { message: "modellausgang-unbekannt: quellenbeleg-ausschuesse" });
    await assert.rejects(lauf("artikel-pruefung-fehlgeschlagen: skipped-failed | zuvor: modellausgang-unbekannt: quellenbeleg-ausschuesse", geparkt),
      { message: "modellausgang-unbekannt: quellenbeleg-ausschuesse" });
    // Parken nach ungueltiger Antwort traegt den Grund ebenso.
    await assert.rejects(lauf("verstehen-validierung: schema-feld-fehlt", geparkt),
      /^Error: artikel-pruefung-fehlgeschlagen: skipped-failed \| zuvor: verstehen-validierung: schema-feld-fehlt$/);
    // Ohne frueheren Grund oder nur mit Allgemeinmeldung entsteht kein leerer Zusatz.
    await assert.rejects(lauf(null, unbekannt), /^Error: modellausgang-unbekannt: artikel bleibt durch CAS gesperrt$/);
    await assert.rejects(lauf("modellausgang-unbekannt: artikel bleibt durch CAS gesperrt", unbekannt),
      /^Error: modellausgang-unbekannt: artikel bleibt durch CAS gesperrt$/);
  });
  await test("Gefilterte Quellenluecke verschwindet nicht hinter erfolgreicher Teilmenge", async () => {
    const r = await understanding(job, deps({ vorbereiteGespeicherteInhalte: async () => ({ ...result([docs[0]]),
      befund: [{ id: docs[1].id, status: "luecke", reason: "quellensichtbarkeit-fehlt" }] }),
    eagerUnderstanding: async () => ({ processed: 1, deferred: 0 }) }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.ok, false); assert.equal(r.zurueckgestellt, true);
  });
  await test("Ausgeschalteter Inhaltsweg behaelt Defaultbudget und benoetigt keine Profillesung", async () => {
    const r = await understanding(job, deps({ env: {}, listFullProfiles: async () => { throw Error("nicht lesen"); },
      eagerUnderstanding: async (_, opts) => { assert.equal(opts.budgetMs, 60000); assert.equal(opts.betriebskostenProfileId, undefined);
        return { processed: 2, deferred: 0 }; } }));
    assert.equal(r.ok, true);
  });
  await test("13 Dokumente: echter Worker speichert 12/1-Rest vor Defer und schliesst erst danach ab", async () => {
    const sourceDocs = Array.from({ length: 13 }, (_, i) => D.toRawDocumentRow({ title: `Isolierte Quellenmeldung Nummer ${i}`,
      sourceName: "Isolierte Redaktion", sourceType: "media", url: `https://fixture.invalid/quelle-${i}`,
      summary: "Die Beratung zur gesetzlichen Absicherung betrifft zahlreiche Beschäftigte und kommunale Einrichtungen. Ein Beschluss wird in der nächsten Sitzung erwartet." }));
    let row = { id: "queue-dreizehn", job_type: "document_understanding", created_at: new Date(start).toISOString(),
      payload: { dokumentIds: sourceDocs.map(d => d.id) }, attempts: 1, max_attempts: 3 };
    let calls = 0, deferred = 0, finished = 0, writes = 0;
    const d = deps({ handler: P.HANDLER, ladeRohdokumente: async () => sourceDocs,
      vorbereiteGespeicherteInhalte: async () => result(sourceDocs),
      eagerUnderstanding: async (documents, opts) => {
        assert.equal(documents.length, 13); calls++;
        const selected = opts.quellenRestDokumentIds.slice(0, 12);
        assert.equal(selected.length, calls === 1 ? 12 : 1);
        return { processed: 1, deferred: 0, results: [{ status: calls === 1 ? "saved" : "updated", promptDokumentIds: selected }] };
      },
      fortschritt: async args => {
        assert.equal(args.owner, "queue-test"); assert.deepEqual(args.vorher, row.payload);
        row = { ...row, payload: structuredClone(args.payload) }; writes++;
        return { verfuegbar: true, uebernommen: true };
      },
      zurueckstellen: async () => { deferred++; assert.equal(row.payload.quellenRestDokumentIds.length, 1);
        return { verfuegbar: true, uebernommen: true }; },
      finish: async args => { finished++; assert.equal(args.ok, true); assert.equal(row.payload.quellenRestDokumentIds.length, 0);
        return { verfuegbar: true, uebernommen: true }; }
    });
    assert.equal((await P.fuehreAuftragAus({ auftrag: row, deps: d, besitzer: "queue-test", leaseMs: 300000 })).ausgang, "zurueckgestellt");
    assert.equal(finished, 0);
    assert.equal((await P.fuehreAuftragAus({ auftrag: row, deps: d, besitzer: "queue-test", leaseMs: 300000 })).ausgang, "erledigt");
    assert.deepEqual([calls, writes, deferred, finished], [2, 2, 1, 1]);
  });
  await test("Complete/duplicate ist kein Lesen; nur bestaetigter exakter CAS-Replay heilt Save-vor-Payload-Absturz", async () => {
    const ready = { ...docs[0], summary: "Die Gewerkschaft fordert verbindliche Tarife für alle Beschäftigten und bessere soziale Absicherung. Die nächste Verhandlungsrunde beginnt im November." };
    const oneJob = { ...job, payload: { dokumentIds: [ready.id] } };
    for (const r of [{ status: "complete", promptDokumentIds: [ready.id] }, { status: "duplicate", promptDokumentIds: [ready.id] },
      { status: "duplicate", begruendung: "eingabe-bereits-verstanden", promptDokumentIds: [ready.id] }]) {
      const out = await understanding(oneJob, deps({ ladeRohdokumente: async () => [ready],
        vorbereiteGespeicherteInhalte: async () => result([ready]), eagerUnderstanding: async () => ({ processed: 1, results: [r] })
      }), { auftragsDeadlineMs: start + 120000 });
      assert.equal(out.zurueckgestellt, true); assert.equal(out.fortschrittPayload, undefined);
    }
    const out = await understanding(oneJob, deps({ ladeRohdokumente: async () => [ready],
      vorbereiteGespeicherteInhalte: async () => result([ready]), eagerUnderstanding: async () => ({ processed: 1,
        results: [{ status: "duplicate", begruendung: "eingabe-bereits-verstanden", promptBereitsGespeichert: true, promptDokumentIds: [ready.id] }] })
    }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(out.ok, true); assert.deepEqual(out.fortschrittPayload.quellenRestDokumentIds, []);
  });
  await test("Unbestaetigter Fortschrittswrite beendet und vertagt den Job nicht falsch", async () => {
    let finish = 0, defer = 0;
    const r = await P.fuehreAuftragAus({ auftrag: { id: "patch-unbekannt", job_type: "document_understanding", payload: { dokumentIds: [docs[0].id] } },
      besitzer: "test", deps: { now: () => start, handler: { document_understanding: async () => ({ ok: false, zurueckgestellt: true,
        fortschrittPayload: { dokumentIds: [docs[0].id], quellenRestDokumentIds: [] } }) },
      fortschritt: async () => ({ verfuegbar: true, uebernommen: false }),
      finish: async () => { finish++; }, zurueckstellen: async () => { defer++; } } });
    assert.equal(r.ausgang, "fortschritt-nicht-uebernommen"); assert.equal(finish + defer, 0);
  });
  await test("Regulaere Tagesplanung liest keinen historischen Pendingbestand vor dem heutigen Quellenbedarf", async () => {
    const jobs = [];
    for (const day of [start, start + 86400000]) {
      let enqueued = 0;
      const r = await P.planeArbeit({ jetztMs: day, env: { ...env, HELMUT_SCALABLE_PIPELINE: "on" }, deps: {
        listFullProfiles: async () => [profile], zaehlePendingVerarbeitbar: async () => assert.fail("kein historischer Pendingzaehler"),
        listPendingKnowledgeObjects: async () => assert.fail("kein historischer Pendingread"),
        listKoDocuments: async () => assert.fail("kein historischer Dokumentread"),
        enqueue: async input => { enqueued++; jobs.push(input); return { verfuegbar: true, neu: true }; },
        sourceDemand: { kompiliereQuellenbedarf: async () => { assert.equal(enqueued, 0); return { auftraege: [], statistik: {} }; },
          planeMandatsarbeit: () => ({ auftraege: [] }) }
      } });
      assert.equal(r.ok, true); assert.equal(Object.hasOwn(r, "pendingIngress"), false);
    }
    assert.deepEqual(jobs, []);
  });
  await test("Bestehender Speicheradapter schreibt Fortschritt nur mit Payload-, Besitzer-, Status- und Lease-CAS", async () => {
    const S = require("../lib/helmut/storage");
    const beforeEnv = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
    process.env.SUPABASE_URL = "http://127.0.0.1:1"; process.env.SUPABASE_SERVICE_ROLE_KEY = "isolierte-attrappe";
    try {
      const id = "11111111-2222-4333-8444-555555555555", previous = { dokumentIds: docs.map(d => d.id) };
      const next = { ...previous, quellenRestDokumentIds: [docs[1].id] };
      for (const change of [{}, { owner: "fremd" }, { payload: next }, { status: "wartend" }, { lease: "2000-01-01T00:00:00Z" }]) {
        const row = { owner: "test", payload: previous, status: "laeuft", lease: "2099-01-01T00:00:00Z", ...change };
        let writes = 0;
        const r = await S.jobQueueFortschritt({ id, owner: "test", vorher: previous, payload: next }, { request: async (endpoint, opts) => {
          const q = new URL(endpoint, "https://local.invalid").searchParams;
          assert.equal(q.get("id"), "eq." + id); assert.equal(q.get("job_type"), "eq.document_understanding");
          assert.equal(opts.method, "PATCH"); assert.equal(opts.headers.Prefer, "return=representation");
          const match = q.get("lease_owner") === "eq." + row.owner && q.get("status") === "eq." + row.status
            && Date.parse(row.lease) > Date.parse(q.get("lease_expires_at").slice(3))
            && JSON.stringify(row.payload) === JSON.stringify(JSON.parse(q.get("payload").slice(3)));
          if (!match) return [];
          assert.deepEqual(JSON.parse(opts.body).payload, next); writes++; return [{ id }];
        } });
        assert.equal(r.uebernommen, Object.keys(change).length === 0); assert.equal(writes, r.uebernommen ? 1 : 0);
      }
    } finally {
      if (beforeEnv.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = beforeEnv.url;
      if (beforeEnv.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = beforeEnv.key;
    }
  });
  await test("Negative Cacheluecke/Hostblock parkt eine Stunde ohne Leerlaufpolling oder Modell", async () => {
    for (const reason of ["http-status", "herausgeber-nicht-freigegeben", "anbietergrenze"]) {
      let clock = start, due = start, sleeps = 0, prepared = 0;
      const row = { id: "negative-cache", job_type: "document_understanding", payload: job.payload,
        created_at: new Date(start).toISOString(), attempts: 1 };
      const r = await P.arbeite({ env: { ...env, HELMUT_SCALABLE_PIPELINE: "on" }, budgetMs: 240000,
        leaseMs: 300000, stapel: 1, leerlaufWarteMs: 10000, deps: deps({ now: () => clock, budget: null,
          claim: async () => ({ verfuegbar: true, auftraege: clock >= due ? [row] : [] }),
          vorbereiteGespeicherteInhalte: async () => { prepared++; return { ...result(docs),
            befund: docs.map(d => ({ id: d.id, status: "luecke", reason })) }; },
          zurueckstellen: async args => { assert.equal(args.delayMs, 3600000); due = clock + args.delayMs;
            return { verfuegbar: true, uebernommen: true }; },
          schlafe: async ms => { sleeps++; clock += ms; },
          eagerUnderstanding: async () => { throw Error("Modell ohne Inhalt"); }, finish: async () => { throw Error("Kein Abschluss"); }
        }) });
      assert.equal(r.zurueckgestellt, 1); assert.equal(r.kurzZurueckgestellt, 0);
      assert.equal(r.leerlaufWarten, 0); assert.equal(sleeps, 0); assert.equal(prepared, 1);
    }
  });
  await test("Bezahlschranke bleibt eine belegte Versorgungslücke und verbraucht keinen weiteren Slot", async () => {
    const doc = docs[0], row = { id: "bezahlschranke", job_type: "document_understanding",
      payload: { dokumentIds: [doc.id] }, created_at: new Date(start).toISOString(), attempts: 1 };
    let prepared = 0, due = start;
    const woche = 7 * 24 * 60 * 60 * 1000;
    const r = await P.arbeite({ env: { ...env, HELMUT_SCALABLE_PIPELINE: "on" }, budgetMs: 240000,
      leaseMs: 300000, stapel: 1, deps: deps({
        claim: async () => ({ verfuegbar: true, auftraege: start >= due ? [row] : [] }),
        ladeRohdokumente: async () => [doc],
        vorbereiteGespeicherteInhalte: async () => { prepared++; return { ...result([doc]),
          befund: [{ id: doc.id, status: "luecke", reason: "bezahlschranke" }] }; },
        zurueckstellen: async ({ delayMs, grund }) => {
          assert.equal(delayMs, woche);
          assert.equal(grund, "artikelkontext-offen: bezahlschranke");
          assert.equal(require("../lib/helmut/quellen-abschluss").abschlussKlasse("zurueckgestellt: " + grund), "fehler");
          due = start + delayMs;
          return { verfuegbar: true, uebernommen: true };
        },
        eagerUnderstanding: async () => { assert.fail("Modell ohne Inhalt"); },
        finish: async () => { assert.fail("Fehlerabschluss statt Wartezeit"); }
      }) });
    assert.equal(r.zurueckgestellt, 1);
    assert.equal(r.kurzZurueckgestellt, 0);
    assert.equal(prepared, 1);
  });
  await test("Restzeit vor Quellenbindung verbraucht keinen Fehlversuch und beendet den Slot ohne erneuten Claim", async () => {
    const Anschluss = require("../lib/helmut/quellen-inhaltsversorgung-anschluss");
    for (const alter of [0, 72 * 3600000]) {
      let claims = 0, prepared = 0;
      const deferred = [];
      const row = { id: "quellenbindung-slotende", job_type: "document_understanding", payload: job.payload,
        created_at: new Date(start - alter).toISOString(), attempts: 3, max_attempts: 3 };
      const r = await P.arbeite({ env: { ...env, HELMUT_SCALABLE_PIPELINE: "on" }, budgetMs: 25000,
        leaseMs: 300000, stapel: 2, leerlaufWarteMs: 10000, deps: deps({
          budget: { reserviere: async () => assert.fail("Kein Budget bei Slotende") },
          claim: async () => { claims++; assert.equal(claims, 1); return { verfuegbar: true,
            auftraege: [row, { ...row, id: "unbegonnener-stapelrest" }] }; },
          vorbereiteGespeicherteInhalte: async input => { prepared++;
            return Anschluss.vorbereiteGespeicherteInhalte(input, {
              leseKatalog: async () => assert.fail("Keine Quellenlesung nach Restzeitwache")
            }); },
          zurueckstellen: async args => { deferred.push(args); return { verfuegbar: true, uebernommen: true }; },
          eagerUnderstanding: async () => assert.fail("Kein Modell bei Slotende"),
          finish: async () => assert.fail("Slotende ist kein Abschluss/Fehlversuch"),
          schlafe: async () => assert.fail("Kein Leerlauf nach Slotende")
        }) });
      assert.equal(prepared, 1); assert.equal(claims, 1);
      assert.equal(r.endgueltigFehlgeschlagen, 0); assert.equal(r.wiederholt, 0);
      assert.equal(r.zurueckgestellt, 1); assert.equal(r.stapelrestZurueckgegeben, 1);
      assert.deepEqual(deferred.map(d => d.grund), ["artikelkontext-zeitbudget", "zeitbudget-des-laufs-erschoepft"]);
    }
    await assert.rejects(understanding(job, deps({ vorbereiteGespeicherteInhalte: async () => {
      throw Error("quellenbestand-defekt");
    } }), { auftragsDeadlineMs: start + 120000 }), /quellenbestand-defekt/);
  });
  await test("Kurze Fortsetzung wartet virtuell 10 Sekunden und endet innerhalb vorhandenen Slotbudgets", async () => {
    let clock = start, due = start, done = false, calls = 0, sleeps = 0;
    const row = { id: "short-rest", job_type: "document_understanding", payload: {} };
    const r = await P.arbeite({ env: { HELMUT_SCALABLE_PIPELINE: "on" }, budgetMs: 35000, leaseMs: 300000,
      stapel: 1, leerlaufWarteMs: 10000, deps: { now: () => clock, budget: null,
        klassen: { belege: async () => ({ erlaubt: true, slot: "synthetische-fortsetzung" }), gebeFrei: async () => {} },
        claim: async () => ({ verfuegbar: true, auftraege: !done && clock >= due ? [row] : [] }),
        handler: { document_understanding: async () => ++calls === 1
          ? { ok: false, zurueckgestellt: true, grund: "echte-restfortsetzung" } : { ok: true } },
        zurueckstellen: async args => { assert.equal(args.delayMs, 10000); due = clock + args.delayMs;
          return { verfuegbar: true, uebernommen: true }; },
        finish: async () => { done = true; return { verfuegbar: true, uebernommen: true }; },
        schlafe: async ms => { sleeps++; clock += ms; }
      } });
    assert.equal(r.erledigt, 1); assert.equal(calls, 2); assert.ok(sleeps >= 1 && sleeps <= 3); assert.ok(clock - start < 35000);
  });
  await test("Alter Analyseauftrag im Slotrest verbraucht weder Versuch noch nächsten Quellenauftrag", async () => {
    const envFenster = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" };
    const analyse = { id: "alter-analyseauftrag", job_type: "document_understanding", attempts: 3,
      max_attempts: 3, created_at: new Date(start - 72 * 3600000).toISOString() };
    const abruf = { id: "unabhaengiger-abruf", job_type: "source_fetch" };
    let zeit = start, abrufe = 0, claims = 0;
    const r = await P.arbeite({ env: envFenster, budgetMs: 120000, stapel: 2,
      types: ["document_understanding", "source_fetch"], deps: deps({ env: envFenster, now: () => zeit,
        claim: async ({ types }) => {
          if (++claims === 1) {
            assert.deepEqual(types, ["document_understanding", "source_fetch"]);
            zeit += 85000;
            return { verfuegbar: true, auftraege: [analyse, abruf] };
          }
          assert.deepEqual(types, ["source_fetch"]);
          return { verfuegbar: true, auftraege: [] };
        },
        handler: { document_understanding: async () => assert.fail("Für Modellarbeit fehlt die Restzeit"),
          source_fetch: async () => { abrufe++; return { ok: true }; } },
        zurueckstellen: async ({ id, grund }) => {
          assert.equal(id, analyse.id);
          assert.equal(grund, "zeitbudget-des-laufs-erschoepft");
          return { verfuegbar: true, uebernommen: true };
        },
        finish: async ({ id }) => {
          assert.equal(id, abruf.id);
          return { verfuegbar: true, uebernommen: true };
        }
      }) });
    assert.equal(r.erledigt, 1);
    assert.equal(r.stapelrestZurueckgegeben, 1);
    assert.equal(r.endgueltigFehlgeschlagen, 0);
    assert.equal(abrufe, 1);
    assert.equal(claims, 2);
  });
  await test("Inneres Budgetnein nach aeusserer Freigabe benutzt die bestehende Stundenpause", async () => {
    const ready = { ...docs[0], summary: "Die Gewerkschaft fordert verbindliche Tarife für alle Beschäftigten und bessere soziale Absicherung. Die nächste Verhandlungsrunde beginnt im November." };
    let released = false;
    const out = await understanding({ ...job, payload: { dokumentIds: [ready.id] } }, deps({
      ladeRohdokumente: async () => [ready], vorbereiteGespeicherteInhalte: async () => result([ready]),
      budget: { reserviere: async () => ({ erlaubt: true }), melde: async r => { released = r.ungenutzt; } },
      eagerUnderstanding: async () => ({ processed: 1, counts: { "skipped-budget": 1 } })
    }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(out.zurueckgestellt, true); assert.equal(out.langeWarten, true); assert.equal(released, true);
  });
  await test("Nur bestätigte erschöpfte Tageszahl wartet bis zum UTC-Tageswechsel", async () => {
    const doc = docs[0];
    const row = { id: job.id, job_type: "document_understanding", created_at: job.createdAt,
      payload: { dokumentIds: [doc.id], quellenstaende: { [doc.id]: "a".repeat(64) } } };
    for (const reason of ["daily-llm-budget-reached", "betriebskosten-grenze-erreicht", "budget-grund-unbekannt"]) {
      const d = deps({ env: { ...env, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" },
        handler: P.HANDLER, ladeRohdokumentStaende: async () => [doc],
        vorbereiteGespeicherteInhalte: async () => ({ ...result([doc]), befund: [{ id: doc.id, status: "vorhanden" }] }),
        eagerUnderstanding: async () => ({ processed: 1, counts: { "skipped-budget": 1 },
          results: [{ status: "skipped-budget", reason }] }),
        zurueckstellen: async args => {
          assert.equal(args.grund, "verstehen-uebersprungen: budget-nicht-verfuegbar");
          assert.equal(args.delayMs, reason === "daily-llm-budget-reached"
            ? Date.parse("2026-11-10T00:00:00Z") - start : P.BUDGET_WARTE_MS);
          return { verfuegbar: true, uebernommen: true };
        },
        finish: async () => assert.fail("Budgetgrenze bleibt eine Vertagung") });
      const r = await P.fuehreAuftragAus({ auftrag: row, deps: d, besitzer: "queue-test", leaseMs: 300000 });
      assert.equal(r.ausgang, "zurueckgestellt");
    }
  });
  await test("Echte Kontingentfortsetzung bleibt kurz; fremde Kontext-ID erweitert niemals Jobfortschritt", async () => {
    const out = await understanding(job, deps({ vorbereiteGespeicherteInhalte: async () => ({ ...result(docs),
      befund: docs.map(d => ({ id: d.id, status: "vertagt", reason: "laufgrenze" })) }),
      eagerUnderstanding: async () => { throw Error("Keine bereitgestellte Quelle"); }
    }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(out.langeWarten, false);
    const ready = { ...docs[0], summary: "Die Gewerkschaft fordert verbindliche Tarife für alle Beschäftigten und bessere soziale Absicherung. Die nächste Verhandlungsrunde beginnt im November." };
    const r = await understanding({ ...job, payload: { dokumentIds: [ready.id] } }, deps({
      ladeRohdokumente: async () => [ready], vorbereiteGespeicherteInhalte: async () => result([ready]),
      eagerUnderstanding: async () => ({ processed: 1, results: [{ status: "updated", promptDokumentIds: [docs[1].id, ready.id] }] })
    }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.ok, true); assert.deepEqual(r.fortschrittPayload, { dokumentIds: [ready.id], quellenRestDokumentIds: [] });
  });
  await test("36 geladene Artikel bleiben in mehreren versionsgebundenen Portionen erhalten", async () => {
    const items = Array.from({ length: 36 }, (_, n) => ({ ...docs[0], id: "rd-" + (n + 1).toString(16).padStart(64, "0") }));
    const hashes = Object.fromEntries(items.map((d, n) => [d.id, String(n % 10).repeat(64)]));
    const jobs = [];
    const d = { hardeningConfig: () => ({ enabled: false }),
      crawlAllSources: async () => ({ rawItems: items.slice(0, 25), results: [{ ok: true, items }] }),
      persistRohdokumente: async () => ({ ok: true, neuIds: [], bestaetigteIds: items.map(x => x.id), quellenstaende: hashes }),
      enqueue: async j => { jobs.push(j); return { verfuegbar: true, neu: true }; } };
    await P.HANDLER.source_fetch({ id: "version-batches", payload: { quelle: { id: "q" } } }, d);
    assert.deepEqual(jobs.map(j => j.payload.dokumentIds.length), [25, 11]);
    assert.equal(new Set(jobs.flatMap(j => j.payload.dokumentIds)).size, 36);
    assert(jobs.every(j => j.payload.dokumentIds.every(id => j.payload.quellenstaende[id] === hashes[id])));
    const vorher = jobs.map(j => j.idempotencyKey); jobs.length = 0;
    hashes[items[0].id] = "a".repeat(64);
    await P.HANDLER.source_fetch({ id: "changed-version", payload: { quelle: { id: "q" } } }, d);
    assert.notEqual(jobs[0].idempotencyKey, vorher[0]); assert.equal(jobs[1].idempotencyKey, vorher[1]);
  });
  await test("Amtlicher Wiederfund nach UTC-Mitternacht erbt nur den bestätigten Planfensterbezug", async () => {
    const jetzt = Date.parse("2026-12-26T03:30:00Z");
    const quelle = require("../lib/helmut/sources").v1Sources.find(s => s.id === "bundesregierung");
    const item = { sourceId: quelle.id, url: "https://www.bundesregierung.de/breg-de/aktuelles/test-wiederfund-1000001",
      title: "Testmeldung zum Förderprogramm", content: "Die Testmeldung dokumentiert den neuen Beschluss des Ministeriums.",
      publishedAt: "2026-12-25T12:00:00Z", retrievedAt: new Date(jetzt).toISOString(), linkType: "direct" };
    const dokument = D.toRawDocumentRow(item);
    const stand = require("../lib/helmut/roh-quellenstaende").standHash(dokument);
    const abruf = P.normalisiereAuftrag({ id: "00000000-0000-4000-8000-000000000001",
      job_type: "source_fetch", idempotency_key: "amtlicher-wiederfund", tenant_id: null,
      priority: 50, first_due_at: "2026-12-26T00:00:00Z", freshness_window: "2026-12-25T16Z",
      payload: { art: "geteilt", quelle } });
    const planjob = { ...abruf, dueAt: abruf.firstDueAt };
    for (const bestaetigt of [true, false]) {
      let einreihungen = 0;
      const ergebnis = await P.HANDLER.source_fetch(abruf, deps({
        env: { ...env, HELMUT_SCALABLE_PIPELINE: "on" }, ganztags: true, now: () => jetzt,
        hardeningConfig: () => ({ enabled: false }),
        crawlAllSources: async () => ({ rawItems: [item], results: [{ ok: true, items: [item] }] }),
        persistRohdokumente: async () => ({ ok: true, neuIds: [], bestaetigteIds: [dokument.id],
          quellenstaende: { [dokument.id]: stand } }),
        ladeRohdokumentStaende: async () => [dokument],
        leseHeutigenQuellenplan: async tag => {
          assert.equal(tag, "2026-12-26");
          return { tag, tagesplan: { tag: "2026-12-25" }, auftraege: bestaetigt ? [planjob] : [] };
        },
        enqueue: async (job, optionen) => {
          einreihungen++;
          assert.equal(job.freshnessWindow, "2026-12-25T16Z");
          assert.equal(job.priority, 50);
          assert.equal(optionen.planfensterTag, bestaetigt ? "2026-12-25" : undefined);
          assert.equal(optionen.morgenplanTag, bestaetigt ? "2026-12-26" : undefined);
          const id = "00000000-0000-4000-8000-000000000002";
          const zeile = { id, status: "wartend", tenant_id: null, job_type: job.jobType,
            idempotency_key: job.idempotencyKey, payload: job.payload, priority: 80, attempts: 2,
            freshness_window: "2026-12-24T16Z", last_seen_window: job.freshnessWindow,
            quellen_prioritaet_tag: "2026-12-24", updated_at: "2026-12-26T00:15:00Z" };
          const antwort = await require("../lib/helmut/artikel-warteschlange").bestaetigePlanprioritaet(
            job, { id, neu: false, verfuegbar: true }, optionen, { request: async (pfad, opts) => {
              assert.equal(bestaetigt, true);
              if (!opts.method) return [zeile];
              assert.equal(opts.method, "PATCH");
              const filter = new URL(pfad, "http://localhost").searchParams;
              assert.equal(filter.get("last_seen_window"), "eq.2026-12-25T16Z");
              assert.equal(filter.get("quellen_prioritaet_tag"), "eq.2026-12-24");
              const aenderung = JSON.parse(opts.body);
              assert.deepEqual(aenderung, { priority: 50, quellen_prioritaet_tag: "2026-12-25",
                payload: { ...job.payload, morgenplanTag: "2026-12-26" } });
              Object.assign(zeile, aenderung);
              return [zeile];
            } });
          assert.equal(zeile.priority, bestaetigt ? 50 : 80);
          assert.equal(zeile.attempts, 2);
          return antwort;
        }
      }), { auftragsDeadlineMs: jetzt + 120000 });
      assert.equal(ergebnis.ok, true);
      assert.equal(einreihungen, 1);
    }
  });
  await test("Unterbrochene Tagesplanung setzt bestaetigten Rest fort ohne erneute Quellenplanung", async () => {
    let plan = null, clock = 0, kompiliert = 0;
    const seen = new Set();
    const journal = { lesen: async () => plan,
      offene: async () => ({ plaene: plan?.zustand === "offen" ? [plan] : [], weitereVorhanden: false }),
      sichereManifest: async (tag, data) => (plan = { ...data, tag, cursor: 0, zustand: "offen" }),
      bewegeCursor: async (tag, vor, next) => (plan = { ...plan, cursor: next,
        zustand: next === plan.auftraege.length ? "fertig" : "offen" }) };
    const jobs = Array.from({ length: 36 }, (_, n) => ({ jobType: "source_fetch", idempotencyKey: "resume-" + n,
      dueAt: new Date(start).toISOString(), payload: { quelle: { id: "q" + n } } }));
    const dep = { planungsrest: journal, now: () => clock, listFullProfiles: async () => [],
      sourceDemand: { kompiliereQuellenbedarf: async () => { kompiliert++; return { auftraege: jobs, statistik: {} }; },
        planeMandatsarbeit: () => ({ auftraege: [], fenster: "2026-11-09T00Z" }) },
      enqueue: async j => { const neu = !seen.has(j.idempotencyKey); seen.add(j.idempotencyKey); clock++; return { verfuegbar: true, neu }; } };
    const e = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_JOB_DISPATCH_MODE: "off" };
    const first = await P.setzePlanungFort({ env: e, deps: dep, jetztMs: start, darfNeuPlanen: true, planungsDeadlineMs: 13 });
    assert.equal(first.ausstehend, 23); assert.equal(seen.size, 13);
    const next = await P.setzePlanungFort({ env: e, deps: dep, jetztMs: start + 900000, darfNeuPlanen: true, planungsDeadlineMs: 100 });
    assert.equal(next.ok, true); assert.equal(plan.cursor, 36); assert.equal(seen.size, 36); assert.equal(kompiliert, 1);
    await P.setzePlanungFort({ env: e, deps: dep, jetztMs: start + 1800000, darfNeuPlanen: true, planungsDeadlineMs: 150 });
    assert.equal(kompiliert, 1); assert.equal(seen.size, 36);
  });
  await test("Abschnittsrest ist kurze fortsetzbare Arbeit und bestaetigt das Dokument erst nach dem letzten Teil", async () => {
    const doc = { ...docs[0], summary: Array.from({ length: 200 }, (_, n) => `Die Tarifparteien beraten Thema ${n} und vereinbaren konkrete Schritte zur weiteren sozialen Absicherung.`).join(" ") };
    const B = require("../lib/helmut/artikel-abschnitte"), bundle = B.segmentiere(doc.summary);
    let payload = { dokumentIds: [doc.id] };
    for (let index = 0; index < bundle.count; index++) {
      const r = await understanding({ ...job, payload }, deps({ env: { ...env, HELMUT_QUELLEN_ARBEITSFENSTER: "on" },
        ladeRohdokumente: async () => [doc], vorbereiteGespeicherteInhalte: async () => result([doc]),
        eagerUnderstanding: async (_rows, opts) => {
          assert.equal(opts.quellenAbschnitte[doc.id] || 0, index);
          return { processed: 1, results: [{ status: "updated", promptDokumentIds: [doc.id], promptAbschnitte: { [doc.id]: B.waehle(bundle, index) } }] };
        }
      }), { auftragsDeadlineMs: start + 120000 });
      payload = r.fortschrittPayload;
      if (index + 1 < bundle.count) { assert.equal(r.zurueckgestellt, true); assert.equal(r.langeWarten, false);
        assert.equal(payload.quellenAbschnitte[doc.id], index + 1); assert.deepEqual(payload.quellenRestDokumentIds, [doc.id]); }
      else { assert.equal(r.ok, true); assert.deepEqual(payload.quellenRestDokumentIds, []); }
    }
  });
  await test("Linkfehler nach CAS-Save und beim kostenlosen Replay behalten Rest bis zur bestaetigten Herkunft", async () => {
    const U = require("../lib/helmut/understanding"), V = require("../lib/helmut/verstehen-vertrag");
    const linkNow = Date.now(), linkDeadline = linkNow + 120000;
    const ready = D.toRawDocumentRow({ title: "Ausschuss vertagt Foerderprogramm", sourceName: "Isolierte Redaktion", sourceType: "media",
      url: "https://fixture.invalid/foerderprogramm", publishedAt: "2026-11-09T04:00:00Z",
      summary: "Der Ausschuss vertagt die Beratung zum Förderprogramm. Die Mitglieder wollen zunächst weitere Unterlagen zur sozialen Absicherung prüfen." });
    const answer = { headline: "Test", was_ist_passiert: "x", warum_wichtig: "y", wer_ist_betroffen: "z",
      parteien: [], ausschuesse: [], ministerien: [], risiken: [], chancen: [], zeitdruck: "mittel",
      handlungsempfehlung: "a", confidence_score: 70, display_title: "Ausschuss vertagt Foerderprogramm",
      display_summary: "s", why_relevant: "w", recommendation: "r", display_category: "Haushalt" };
    for (const failure of ["throw", "skipped"]) {
      const world = { calls: 0, saved: null, links: [], broken: true, unexpected: false, stale: false, cas: "offen", inputHash: null,
        nextUpdate: false, marker: null, clearFencings: [] };
      const storage = {
        verstehenReserviere: async ({ eingabeHash }) => {
          if (world.saved && !world.nextUpdate) {
            assert.equal(eingabeHash, world.inputHash, "Replay bindet dieselbe gespeicherte Eingabe");
            return { verfuegbar: true, erlaubt: false, grund: "bereits-fertig", zustand: "fertig", fencing: 1 };
          }
          world.inputHash = eingabeHash;
          const fencing = world.nextUpdate ? 2 : 1; world.nextUpdate = false;
          return { verfuegbar: true, erlaubt: true, zustand: "reserviert", fencing, versuche: 1 };
        },
        verstehenModellstart: async () => ({ verfuegbar: true, ok: true }),
        verstehenSchreibrecht: async () => ({ verfuegbar: true, ok: true }),
        verstehenSpeichere: async ({ ko }) => { world.saved = structuredClone(ko); world.cas = "fertig";
          return { verfuegbar: true, ergebnis: "gespeichert" }; },
        verstehenAusgangUnbekannt: async () => { world.cas = "unbekannt"; return { verfuegbar: true, blockiert: true, ergebnis: "unbekannt" }; },
        verstehenFreigabe: async () => { throw Error("Kein erneuter Modellversuch"); },
        verstehenVormerkungLese: async () => ({ verfuegbar: true,
          eintraege: world.marker ? { [world.saved.vorgang_id]: world.marker.fehlversuche } : {} }),
        verstehenVormerkungErhoehe: async () => { throw Error("Linkfehler erzeugt keinen Modellretry"); },
        verstehenVormerkungLoese: async ({ vorgangId, fencing }) => {
          assert.equal(vorgangId, world.saved.vorgang_id); world.clearFencings.push(fencing);
          if (world.marker && world.marker.letzte_fencing <= fencing) world.marker = null;
          return { verfuegbar: true, ok: true };
        }
      };
      const inner = { enabled: () => true, aiEnabled: () => true,
        acquireLock: async () => ({ granted: true }), releaseLock: async () => {}, clusterWache: null,
        verstehenVertrag: () => V.baueVertrag({ besitzer: "queue-link-fixture", deps: { erzwingeAktiv: true, speicher: storage } }),
        getExisting: async () => world.stale ? null : world.saved,
        getExistingStreng: async () => world.stale ? null : world.saved,
        findVorgangCandidates: async () => [], listVorgangDocuments: async () => world.links,
        listPending: async () => [], canSpend: async () => ({ allowed: true }),
        requestUnderstanding: async () => { world.calls++; return structuredClone(answer); },
        save: async () => { throw Error("Nur CAS-Speicherweg"); },
        saveSources: async (_id, rows) => {
          if (world.unexpected) return Object.defineProperty({}, "saved", { get() { throw Error("unlesbare-linkquittung"); } });
          if (world.broken) { if (failure === "throw") throw Error("isolierter-linkfehler");
            return { skipped: true, reason: "v3-store-error", saved: 0 }; }
          world.links = [...new Map([...world.links, ...rows].map(d => [d.id, d])).values()];
          return { saved: rows.length };
        },
        markFailed: async () => { throw Error("Gueltige Fixtureantwort"); }, savePending: async () => ({ saved: true }),
        readUpdateRetries: async () => ({}), writeUpdateRetries: async () => ({ saved: true }),
        modelName: () => "gpt-5-mini", logSkip: () => {}, gateMode: () => "off"
      };
      let engine;
      const d = deps({ env: { HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "fixture.invalid" },
        now: () => linkNow,
        ladeRohdokumente: async () => [ready], vorbereiteGespeicherteInhalte: async () => result([ready]),
        eagerUnderstanding: async (rows, opts) => { engine = await U.runUnderstandingShadow(rows, { ...inner, ...opts }); return engine; } });
      let current = { ...job, createdAt: new Date(linkNow).toISOString(), payload: { dokumentIds: [ready.id] } };
      const first = await understanding(current, d, { auftragsDeadlineMs: linkDeadline });
      assert.equal(engine.results[0].status, "skipped-store");
      assert.equal(engine.results[0].promptDokumentIds, undefined);
      assert.equal(first.ok, false); assert.equal(first.zurueckgestellt, true);
      assert.equal(first.fortschrittPayload, undefined); assert.equal(world.links.length, 0);
      assert.equal(world.saved.understanding_status, "complete"); assert.equal(world.cas, "fertig"); assert.equal(world.calls, 1);
      // Ein fremder Lauf darf zwischen Bestandslesung und CAS fertig werden.
      // Auch dieser CAS-Replay muss Links bestaetigen, bevor er Rest quittiert.
      world.stale = true;
      const replay = await understanding(current, d, { auftragsDeadlineMs: linkDeadline });
      assert.equal(engine.results[0].status, "skipped-store");
      assert.equal(engine.results[0].promptBereitsGespeichert, undefined);
      assert.equal(replay.ok, false); assert.equal(replay.fortschrittPayload, undefined); assert.equal(world.calls, 1);
      // Auch eine unerwartete Ausnahme ausserhalb des Sourcewrite-Catchs
      // darf nicht durch den Replay-Catch zu einer Erfolgsquittung werden.
      world.unexpected = true;
      const unreadableReceipt = await understanding(current, d, { auftragsDeadlineMs: linkDeadline });
      assert.equal(engine.results[0].status, "skipped-store");
      assert.equal(engine.results[0].promptBereitsGespeichert, undefined);
      assert.equal(unreadableReceipt.ok, false); assert.equal(unreadableReceipt.fortschrittPayload, undefined);
      assert.equal(world.calls, 1); world.unexpected = false;
      world.broken = false;
      const recovered = await understanding(current, d, { auftragsDeadlineMs: linkDeadline });
      assert.equal(recovered.ok, true); assert.deepEqual(recovered.fortschrittPayload.quellenRestDokumentIds, []);
      assert.equal(engine.results[0].promptBereitsGespeichert, true); assert.equal(world.calls, 1);
      assert.deepEqual(world.links.map(d => d.id), [ready.id]);
      // Der reguläre Complete-/Lektuere-Replay bestaetigt denselben Link ebenfalls kostenlos.
      world.stale = false; world.broken = true;
      const existingBlocked = await understanding(current, d, { auftragsDeadlineMs: linkDeadline });
      assert.equal(existingBlocked.ok, false); assert.equal(existingBlocked.fortschrittPayload, undefined);
      world.broken = false;
      const existingRecovered = await understanding(current, d, { auftragsDeadlineMs: linkDeadline });
      assert.equal(existingRecovered.ok, true); assert.equal(world.calls, 1);
      assert.deepEqual(existingRecovered.fortschrittPayload.quellenRestDokumentIds, []);
      // Ein tatsaechlich gespeicherter UPDATE mit alter Vormerkung2 beendet
      // diese Modellarbeit auch bei einem nachfolgenden Linkwritefehler.
      const next = D.toRawDocumentRow({ ...ready, id: undefined, content_hash: undefined,
        url: "https://fixture.invalid/foerderprogramm-fortsetzung", canonical_url: undefined,
        title: "Ausschuss beraet weitere Foerdermittel", summary: "Der Ausschuss berät weitere Fördermittel für die soziale Absicherung. Die Mitglieder haben dafür zusätzliche Unterlagen zur Prüfung erhalten." });
      assert.notEqual(next.id, ready.id);
      world.marker = { fehlversuche: 2, letzte_fencing: 1 }; world.nextUpdate = true; world.broken = true;
      const updateDeps = { ...d, ladeRohdokumente: async () => [ready, next],
        vorbereiteGespeicherteInhalte: async () => result([ready, next]),
        eagerUnderstanding: async (rows, opts) => {
          const updated = await U.understandUpdate({ documents: rows, anchors: [] }, { ...inner, ...opts }, {
            vorgangId: world.saved.vorgang_id, existing: world.saved, neueDocs: [next], alleDocs: rows, spur: {}, neueAnker: [],
            vertrag: inner.verstehenVertrag(), quellenRestDokumentIds: opts.quellenRestDokumentIds, deadlineMs: opts.deadlineMs });
          engine = { processed: 1, results: [updated], counts: { [updated.status]: 1 } }; return engine;
        } };
      const updateJob = { ...current, payload: { dokumentIds: [ready.id, next.id], quellenRestDokumentIds: [next.id] } };
      const updateBlocked = await understanding(updateJob, updateDeps, { auftragsDeadlineMs: linkDeadline });
      assert.equal(engine.results[0].status, "skipped-store"); assert.equal(updateBlocked.ok, false);
      assert.equal(updateBlocked.fortschrittPayload, undefined); assert.equal(world.saved.ko_version, 2);
      assert.equal(world.cas, "fertig"); assert.equal(world.calls, 2);
      assert.equal(world.marker, null, "Bestaetigter Modellupdate loest alte Vormerkung trotz Linkfehler auf");
      assert.deepEqual(world.clearFencings, [2], "Aufloesen nutzt den bestaetigten aktuellen CAS-Fencingwert");
      world.broken = false;
      const updateRecovered = await understanding(updateJob, updateDeps, { auftragsDeadlineMs: linkDeadline });
      assert.equal(updateRecovered.ok, true); assert.equal(engine.results[0].promptBereitsGespeichert, true);
      assert.deepEqual(updateRecovered.fortschrittPayload.quellenRestDokumentIds, []);
      assert.equal(world.marker, null); assert.equal(world.calls, 2, "Update-Linkerholung startet kein zweites Modell");
      const afterUpdate = await U.duplikatBrauchtAufruf(inner, null, world.saved.vorgang_id, inner.verstehenVertrag());
      assert.equal(afterUpdate.aufruf, false, "Keine alte Vormerkung fordert spaeter eine unnoetige Modellwiederholung");
    }
  });
  const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler"), Q = require("../lib/helmut/dip-quellfelder");
  const katalog = { retrievalPaths: [{ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
    method: "api", parser: "dip-json", url: "https://search.dip.bundestag.de/api/v1", status: "healthy", activation_mode: "always_on" }], packages: [], packagePaths: [] };
  const original = { id: 990010, titel: "Pruefung des Mindestlohns und der sozialen Beratung", datum: "2026-11-08", aktualisiert: "2026-11-09",
    drucksachetyp: "Antwort", dokumentart: "Drucksache", urheber: [{ titel: "Bundesregierung" }], ressort: [{ titel: "Bundesministerium fuer Arbeit" }],
    fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/099/2109910.pdf" } };
  const dipJob = { id: "dip-offline", tenantId: profile.id, payload: { mandatsId: profile.id,
    quelle: { id: "dip", retrievalPathId: "rp-dip", url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" } } };
  const dipEnv = { ...env, DIP_API_KEY: "declared-offline-only", HELMUT_ANBIETER_STEUERUNG: "on" };
  const dipDeps = extra => ({ env: dipEnv, now: () => start, listFullProfiles: async () => [profile], leseDipKatalog: async () => katalog,
    dipDocToRawItem: doc => S.dipDocToRawItem(doc, { primary: true }), ...extra });
  await test("DIP bildet einen mandantenneutralen Sourcejob; andere Wege bleiben identisch", async () => {
    const plans = [];
    const termin = require("../lib/helmut/quellen-bundestag-termine").QUELLEN[0];
    const bmas = require("../lib/helmut/sources").v1Sources.find(s => s.id === "bmas");
    const google = { id: "offizielle-suche", type: "official", active: true,
      rssUrl: "https://news.google.com/rss/search?q=amtlich" };
    const person = { id: "personenradar", type: "person", active: true,
      rssUrl: "https://news.google.com/rss/search?q=person" };
    for (const active of [false, true]) {
      let manifest = null; const jobs = [];
      const journal = { lesen: async () => manifest, sichereManifest: async (tag, data) => (manifest = { tag, ...data, cursor: 0, zustand: "offen" }),
        bewegeCursor: async (_tag, before, cursor) => (manifest = { ...before, cursor, zustand: cursor === before.auftraege.length ? "fertig" : "offen" }) };
      const r = await P.planeArbeit({ jetztMs: start, env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on",
        ...(active ? { DIP_API_KEY: "declared-offline-only" } : {}) }, deps: {
        listFullProfiles: async () => [{ ...profile, parliamentType: "Bundestag" }], planungsrest: journal,
        quellenFuerProfil: async () => [person, google, bmas, termin],
        enqueue: async j => { jobs.push(j); return { verfuegbar: true, neu: true }; }
      } });
      assert.equal(r.ok, true); assert.equal(manifest.cursor, jobs.length); plans.push(jobs);
    }
    const added = plans[1].filter(j => j.payload.quelle?.crawlMethod === "dip");
    assert.equal(added.length, 1); assert.equal(added[0].jobType, "source_fetch");
    assert.equal(added[0].tenantId, null); assert.equal(added[0].payload.art, "dip-geteilt");
    assert(!JSON.stringify(added).includes("declared-offline-only"));
    assert.deepEqual(plans[1].filter(j => j.payload.quelle?.crawlMethod !== "dip"), plans[0]);
    const sourceJobs = plans[1].filter(j => j.jobType === "source_fetch");
    assert.deepEqual(sourceJobs.map(j => j.payload.quelle.id), ["dip", termin.id, bmas.id, person.id, google.id]);
    assert.deepEqual(sourceJobs.map(j => j.priority), [35, 40, 50, 60, 100]);
    assert(sourceJobs.slice(0, 3).every(j => j.dueAt === "2026-11-09T03:00:00.000Z"));
    assert(sourceJobs.filter(j => [termin.id, bmas.id, google.id].includes(j.payload.quelle.id)).every(j => j.tenantId === null));
  });
  await test("Eingebundene Leit- und Fachmedien sind mandatsübergreifend einmal vor Redaktionsschluss fällig", async () => {
    const { v1Sources } = require("../lib/helmut/sources");
    const medien = ["tagesschau-politik", "deutschlandfunk-politik"].map(id =>
      ({ ...v1Sources.find(s => s.id === id), active: true, retrievalPathId: `rp-${id}` }));
    const iRights = { id: "fach-irights-rss", retrievalPathId: "rp-fach-irights-rss", type: "media",
      crawlMethod: "rss", rssUrl: "https://irights.info/feed", active: true };
    const fremd = { ...iRights, id: "fach-irights-kopie", retrievalPathId: "rp-fach-irights-kopie",
      rssUrl: "https://anderer-verlag.example/feed" };
    const morgen = Date.parse("2026-12-18T00:00:00Z");
    const jobs = [];
    const result = await P.planeArbeit({ jetztMs: morgen, ganztags: true,
      env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" }, deps: {
        listFullProfiles: async () => [profile, { ...profile, id: "zweites-mandat" }],
        quellenFuerProfil: async () => [...medien, iRights, fremd],
        planungsrest: { lesen: async () => null,
          sichereManifest: async (tag, data) => ({ tag, ...data, cursor: 0, zustand: "offen" }),
          bewegeCursor: async (_tag, before, cursor) => ({ ...before, cursor, zustand: "offen" }) },
        enqueue: async j => { jobs.push(j); return { verfuegbar: true, neu: true }; }
      } });
    assert.equal(result.ok, true);
    const abrufe = jobs.filter(j => j.jobType === "source_fetch");
    assert.equal(abrufe.length, 4);
    for (const quelle of [...medien, iRights]) {
      const zuQuelle = abrufe.filter(j => j.payload.quelle.id === quelle.id);
      assert.equal(zuQuelle.length, 1);
      assert.equal(zuQuelle[0].tenantId, null);
      assert.equal(zuQuelle[0].dueAt, new Date(morgen).toISOString());
      assert.equal(zuQuelle[0].priority, 55);
    }
    assert.equal(abrufe.find(j => j.payload.quelle.id === fremd.id).priority, 100);
  });
  await test("DIP Sourcejob erhaelt Datums-/Quellfelder, Fundstellenweg und gemeinsame Persistenz/Understanding", async () => {
    const accepted = [], queued = [];
    const normalized = DIP.normalizeDrucksache(original);
    const r = await P.HANDLER.source_fetch(dipJob, dipDeps({ dipQueueDocuments: async () => [normalized],
      persistRohdokumente: async items => { accepted.push(...items); const ids = items.map(x => D.toRawDocumentRow(x).id);
        return { ok: true, neuIds: ids, bestaetigteIds: ids }; }, enqueue: async j => { queued.push(j); return { verfuegbar: true, neu: true }; }
    }), { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.ok, true); assert.equal(accepted.length, 1); assert.equal(accepted[0].retrievalPathId, "rp-dip");
    assert.equal(accepted[0].publishedAt, original.datum); assert(Q.lese(accepted[0]));
    assert.equal(queued[0].jobType, "document_understanding"); assert.equal(queued[0].tenantId, null);
    assert.equal(queued[0].payload.dokumentIds.length, 1);
    // Neueste Tagesarbeit vor dem Rueckstand (Betreiberentscheidung 29.11.2026): ein frisch
    // abgerufener Artikel darf nicht hinter dem alten Rueckstand (Prioritaet 80) warten,
    // bleibt aber hinter dem amtlichen/Termin-Bereich 35-50 (Morgen-Pflichtphase).
    assert.equal(queued[0].priority, 60);
    const Quellenbedarf = require("../lib/helmut/source-demand"), Termine = require("../lib/helmut/quellen-bundestag-termine");
    assert(Termine.QUELLEN.map(Quellenbedarf.amtlicheMorgenPrioritaet).every(p => Number.isInteger(p) && p < queued[0].priority));
    // Amtliche Primaerquelle (50) bleibt vor der frischen Tagesnachricht (60).
    const AmtlicheQuelle = require("../lib/helmut/sources").v1Sources.find(s => s.id === "bmas");
    assert.equal(Quellenbedarf.amtlicheMorgenPrioritaet(AmtlicheQuelle), 50);
    assert(50 < queued[0].priority);
    const undated = S.dipDocToRawItem(DIP.normalizeDrucksache({ ...original, datum: undefined }), { primary: true });
    assert.equal(undated.publishedAt, null); assert.equal(Q.lese(undated).datum, null);
  });
  await test("DIP Admission, Profil, Kosten und Restzeit sperren VOR dem Abruf", async () => {
    let calls = 0;
    const d = dipDeps({ dipQueueDocuments: async () => { calls++; throw Error("nicht erreichen"); } });
    assert.equal((await P.HANDLER.source_fetch(dipJob, { ...d, leseDipKatalog: async () => ({ ...katalog,
      retrievalPaths: [{ ...katalog.retrievalPaths[0], status: "paused" }] }) }, { auftragsDeadlineMs: start + 120000 })).zurueckgestellt, true);
    assert.equal((await P.HANDLER.source_fetch(dipJob, { ...d, listFullProfiles: async () => [{ ...profile, profileActive: false }] },
      { auftragsDeadlineMs: start + 120000 })).zurueckgestellt, true);
    assert.equal((await P.HANDLER.source_fetch(dipJob, { ...d, listFullProfiles: async () => [{ ...profile, parliamentType: "Landtag" }] },
      { auftragsDeadlineMs: start + 120000 })).zurueckgestellt, true);
    assert.equal((await P.HANDLER.source_fetch(dipJob, d, { auftragsDeadlineMs: start + 20000 })).zurueckgestellt, true);
    await assert.rejects(P.HANDLER.source_fetch({ ...dipJob, tenantId: "fremd" }, d, { auftragsDeadlineMs: start + 120000 }), /dip-auftrag/);
    await assert.rejects(P.HANDLER.source_fetch(dipJob, { ...d, listFullProfiles: async () => [profile, { ...profile, id: "fremd" }] },
      { auftragsDeadlineMs: start + 120000 }), /aktive-profile-abweichend/);
    assert.equal(calls, 0);
    let deferred = 0, finished = 0;
    for (const error of [Object.assign(new Error("dip-zeitbudget"), { code: "DIP_TIME_BUDGET" }),
      Object.assign(new Error("dip-lease-verloren"), { anbieterVertagung: { grund: "klassen-lease-verloren", wartenMs: 5000 } })]) {
      const r = await P.fuehreAuftragAus({ auftrag: { ...dipJob, job_type: "source_fetch", tenant_id: profile.id }, besitzer: "dip-offline", leaseMs: 300000,
        deps: { ...d, handler: P.HANDLER, dipQueueDocuments: async () => { throw error; },
          zurueckstellen: async () => { deferred++; return { verfuegbar: true, uebernommen: true }; }, finish: async () => { finished++; } } });
      assert.equal(r.ausgang, "zurueckgestellt"); assert.equal(r.bilanz.nachTyp.source_fetch.fehler, 0);
    }
    assert.equal(deferred, 2); assert.equal(finished, 0);
  });
  await test("DIP ohne Anbietersteuerung wird ohne Abruf oder verbrauchten Versuch vertagt", async () => {
    const vertagungen = [];
    const verbotenerAufruf = async () => assert.fail("DIP-Aufruf oder Abschluss ohne Anbietersteuerung");
    const r = await P.fuehreAuftragAus({
      auftrag: { ...dipJob, tenantId: null, tenant_id: null, job_type: "source_fetch", attempts: 3, max_attempts: 3,
        payload: { art: "dip-geteilt", quelle: dipJob.payload.quelle } },
      besitzer: "dip-offline", leaseMs: 300000,
      deps: dipDeps({
        env: { ...dipEnv, HELMUT_ANBIETER_STEUERUNG: "off" },
        handler: P.HANDLER,
        dipQueueDocuments: (ziel, optionen) => DIP.getQueueDocuments(ziel, { ...optionen, fetch: verbotenerAufruf }),
        zurueckstellen: async aufschub => {
          vertagungen.push(aufschub);
          return { verfuegbar: true, uebernommen: true };
        },
        finish: verbotenerAufruf
      })
    });
    assert.equal(r.ausgang, "zurueckgestellt");
    assert.equal(r.bilanz.nachTyp.source_fetch.fehler, 0);
    assert.deepEqual(vertagungen, [{
      id: dipJob.id, owner: "dip-offline", delayMs: 60 * 60000, grund: "dip-anbietersteuerung-nicht-aktiv"
    }]);
  });
  await test("DIP Metadaten gelangen nur mit konkretem echten Fund und aktuellem Profil in Inhaltsvorbereitung", async () => {
    const Anschluss = require("../lib/helmut/quellen-inhaltsversorgung-anschluss");
    const doc = D.toRawDocumentRow({ ...S.dipDocToRawItem(DIP.normalizeDrucksache(original), { primary: true }), retrievalPathId: "rp-dip" });
    const finding = { raw_document_id: doc.id, source_id: "dip", retrieval_path_id: "rp-dip", original_url: doc.url };
    const run = (d, f, p = profile, k = katalog) => Anschluss.vorbereiteGespeicherteInhalte({ auftrag: { vorbereitet: true, hosts: [] },
      dokumente: [d], profile: [p], laufId: "dip-offline", now: () => start, deadlineMs: start + 120000 }, {
      leseKatalog: async () => k, quellenFuerProfil: async () => [], request: async () => f });
    assert.equal((await run(doc, [finding])).dokumente.length, 1);
    assert.equal((await run(doc, [{ ...finding, original_url: "https://dserver.bundestag.de/fremd.pdf" }])).dokumente.length, 0);
    assert.equal((await run(doc, [{ ...finding, retrieval_path_id: null }])).dokumente.length, 0);
    assert.equal((await run({ ...doc, title: "Manipuliert" }, [finding])).dokumente.length, 0);
    assert.equal((await run(doc, [finding], { ...profile, committee: "Finanzen", focusTopics: ["Steuerrecht"] })).dokumente.length, 0);
    assert.equal((await run(doc, [finding], { ...profile, parliamentType: "Landtag" })).dokumente.length, 0);
    assert.equal((await run(doc, [finding], profile, { ...katalog, retrievalPaths: [{ ...katalog.retrievalPaths[0], status: "paused" }] })).dokumente.length, 0);
  });
  await test("DIP ohne erkanntes Mandatsthema wartet begruendet; Themenbezug im Originaltext bleibt erhalten", async () => {
    const Anschluss = require("../lib/helmut/quellen-inhaltsversorgung-anschluss");
    const fremd = { ...original, id: 990011, titel: "Zeit zu bleiben - Chancen schaffen", ressort: null,
      urheber: [{ titel: "Fraktion BÜNDNIS 90/DIE GRÜNEN" }], fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/099/2109902.pdf" } };
    const doc = D.toRawDocumentRow({ ...S.dipDocToRawItem(DIP.normalizeDrucksache(fremd), { primary: true }), retrievalPathId: "rp-dip" });
    const finding = { raw_document_id: doc.id, source_id: "dip", retrieval_path_id: "rp-dip", original_url: doc.url };
    const fuell = " Der Bundestag wolle beschliessen, das Aufenthaltsrecht zu reformieren.".repeat(6);
    const luecke = { ok: false, reason: "beleg-fehlt" };
    let gelesen = 0;
    const run = ({ ergebnis = luecke, funde = [finding], profile: ps = [profile], k = katalog, d = doc, lese } = {}) =>
      Anschluss.vorbereiteGespeicherteInhalte({ auftrag: { vorbereitet: true, hosts: [] }, dokumente: [d], profile: ps,
        laufId: "dip-offline", now: () => start, deadlineMs: start + 120000 }, {
        leseKatalog: async () => k, quellenFuerProfil: async () => [], request: async () => funde,
        leseOriginaltext: lese || (async () => { gelesen++; return { ergebnis }; }) });
    const text = t => ({ ok: true, beleg: { text: t } });
    const befund = r => r.befund.filter(b => b.id === doc.id).map(b => b.reason);
    const ohneThema = await run({ ergebnis: text("Mitarbeiter erarbeiten Vorschlaege." + fuell) });
    assert.equal(ohneThema.dokumente.length, 0);
    assert.deepEqual(befund(ohneThema), ["mandatsthema-nicht-erkannt"], "Wortinneres ist kein Themenbezug");
    for (const form of ["Arbeitsverbote", "Arbeiten", "Ar- beit", "ARBEIT"])
      assert.equal((await run({ ergebnis: text(form + " bestehen." + fuell) })).dokumente.length, 1, form);
    const mitThema = await run({ ergebnis: text("Zugang zu Arbeit und Sprache." + fuell) });
    assert.deepEqual(mitThema.dokumente.map(d => d.id), [doc.id]);
    assert.deepEqual(mitThema.herkunftJeDokument[doc.id], [profile.id]);
    const andere = { ...profile, id: "queue-anderes-thema", focusTopics: ["Steuerrecht"] };
    const getrennt = await run({ ergebnis: text("Zugang zu Arbeit und Sprache." + fuell), profile: [profile, andere] });
    assert.deepEqual(getrennt.herkunftJeDokument[doc.id], [profile.id], "Nur das passende Mandat sieht den Vorgang");
    assert.deepEqual(befund(await run()), ["themenpruefung-wartet-auf-text"]);
    assert.deepEqual(befund(await run({ lese: async () => { throw Error("speicher"); } })), ["themenpruefung-nicht-lesbar"]);
    // So meldet der echte Belegspeicher einen Datenbankfehler: als Befund, nicht als Wurf.
    assert.deepEqual(befund(await run({ ergebnis: { ok: false, reason: "belegstand-nicht-lesbar" } })), ["themenpruefung-nicht-lesbar"]);
    // Unbekannte Lesegruende sind ein Leseproblem, nie "kein Thema".
    for (const ergebnis of [
      { ok: false, reason: "dip-volltext-pdf-nicht-lesbar" },
      { ok: false, reason: "dip-volltext-zu-kurz" },
      { ok: false, reason: "belegstand-ungueltig" },
      { ok: false, reason: "abruf-ausgang-offen" },
      { ok: false },
      { ok: true, beleg: {} },
      { ok: true, beleg: { text: "   " } }
    ]) assert.deepEqual(befund(await run({ ergebnis })), ["themenpruefung-nicht-lesbar"], JSON.stringify(ergebnis));
    // Ohne belegte Bindung oder pruefbares Profil wird kein Text gelesen und nichts zum Thema behauptet.
    gelesen = 0;
    const sicher = { ergebnis: text(fuell) };
    for (const fall of [{ funde: [] }, { funde: [{ ...finding, original_url: "https://dserver.bundestag.de/fremd.pdf" }] },
      { k: { ...katalog, retrievalPaths: [{ ...katalog.retrievalPaths[0], status: "paused" }] } },
      { profile: [] }, { profile: [{ ...profile, parliamentType: "Landtag" }] }, { d: { ...doc, title: "Manipuliert" } }])
      assert.deepEqual(befund(await run({ ...sicher, ...fall })), ["quellensichtbarkeit-fehlt"], JSON.stringify(Object.keys(fall)));
    assert.equal(gelesen, 0);
    // Der ganze Weg durch den Auftrag: Nachschau in sieben Tagen, keine Luecke, kein Modell.
    const A = require("../lib/helmut/quellen-abschluss");
    const lauf = { ...job, id: "dip-thema", payload: { dokumentIds: [doc.id] } };
    const auftrag = vorbereitet => understanding(lauf, deps({ ladeRohdokumente: async () => [doc],
      vorbereiteGespeicherteInhalte: async () => vorbereitet,
      eagerUnderstanding: async () => assert.fail("Kein Modell ohne Mandatsthema") }), { auftragsDeadlineMs: start + 120000 });
    const mitBefund = reason => auftrag({ ...result([]), befund: [{ id: doc.id, status: "ausserhalb", reason }] });
    const nachschau = await auftrag(ohneThema);
    assert.equal(nachschau.grund, "titel-only: mandatsthema-nicht-erkannt");
    assert.equal(nachschau.zurueckgestellt, true); assert.equal(nachschau.wiederFaelligMs, start + 7 * 86400000);
    assert.equal(A.abschlussKlasse(nachschau.grund), "titel"); assert.equal(A.zaehltAlsArtikelLuecke(nachschau.grund), false);
    // Der Aufrufer muss die sieben Tage auch wirklich setzen (sonst stuendliche Wiedervorlage).
    const row = { id: "dip-thema", job_type: "document_understanding", payload: { dokumentIds: [doc.id] },
      created_at: new Date(start).toISOString(), attempts: 1 };
    let faellig = start, wartezeit = null;
    const betrieb = await P.arbeite({ env: { ...env, HELMUT_SCALABLE_PIPELINE: "on" }, budgetMs: 240000, leaseMs: 300000, stapel: 1,
      deps: deps({ budget: null, claim: async () => ({ verfuegbar: true, auftraege: start >= faellig ? [row] : [] }),
        ladeRohdokumente: async () => [doc], vorbereiteGespeicherteInhalte: async () => ohneThema,
        zurueckstellen: async ({ delayMs }) => { wartezeit = delayMs; faellig = start + delayMs; return { verfuegbar: true, uebernommen: true }; },
        eagerUnderstanding: async () => assert.fail("Kein Modell"), finish: async () => assert.fail("Kein endgueltiger Abschluss") }) });
    assert.equal(betrieb.zurueckgestellt, 1); assert.equal(wartezeit, 7 * 86400000);
    assert.equal(A.nachschauAbschluss(A.THEMA_OFFEN), A.THEMA_OFFEN, "Nach der Warteobergrenze bleibt der Grund erhalten");
    // Ein Auftrag jenseits der Aufgabenfrist endet in der Titel-Klasse: kein Fehler,
    // keine Luecke, kein Modell.
    const alt = { ...lauf, id: "dip-thema-alt", createdAt: new Date(start - 90 * 86400000).toISOString() };
    await assert.rejects(understanding(alt, deps({ ladeRohdokumente: async () => [doc],
      vorbereiteGespeicherteInhalte: async () => ohneThema,
      eagerUnderstanding: async () => assert.fail("Kein Modell") }), { auftragsDeadlineMs: start + 120000 }),
    error => error.message === A.THEMA_OFFEN && A.abschlussKlasse(error.message) === "titel"
      && A.zaehltAlsArtikelLuecke(error.message) === false);
    const wartet = await mitBefund("themenpruefung-wartet-auf-text");
    assert.equal(wartet.zurueckgestellt, true);
    assert.equal(wartet.grund, "artikelkontext-offen: themenpruefung-wartet-auf-text");
  });
  await test("DIP Queueclient nutzt Headerauth, Providerreserve und Zwoelferfilter; Fehler und echter Abort bleiben ehrlich", async () => {
    let calls = 0, reservations = 0, clock = start + 8 * 86400000;
    const bounds = { env: dipEnv, now: () => clock, deadlineMs: clock + 60000,
      anbieterDeps: { reserviere: async () => { reservations++; return { verfuegbar: true, erlaubt: true }; }, melde: async () => ({ verfuegbar: true }) },
      fetch: async (url, opts) => {
        calls++; assert(!url.includes("declared-offline-only")); assert(!url.includes("apikey"));
        assert.equal(opts.headers.Authorization, "ApiKey declared-offline-only"); assert.equal(opts.redirect, "error"); assert(opts.signal);
        return new Response(JSON.stringify({ documents: Array.from({ length: 15 }, (_, i) => ({ ...original, id: original.id + i })) }), { headers: { "content-type": "application/json" } });
      } };
    const docs = await DIP.getQueueDocuments(profile, bounds); assert.equal(docs.length, 12);
    // Drucksachen und zwei Textstapel (10 + 2), jeder mit eigener Anbieterreserve.
    assert.equal(calls, 3); assert.equal(reservations, 3); calls = 1;
    clock += 3600000;
    await assert.rejects(DIP.getQueueDocuments(profile, { ...bounds, env: { ...dipEnv, HELMUT_ANBIETER_STEUERUNG: "off" },
      deadlineMs: clock + 60000 }), /dip-anbietersteuerung-nicht-aktiv/);
    assert.equal(calls, 1);
    await assert.rejects(DIP.getQueueDocuments(profile, { ...bounds, deadlineMs: clock + 60000,
      anbieterDeps: { ...bounds.anbieterDeps, reserviere: async () => ({ verfuegbar: true, erlaubt: false, grund: "tagesgrenze" }) } }), /dip-anbietergrenze/);
    assert.equal(calls, 1);
    await assert.rejects(DIP.getQueueDocuments(profile, { ...bounds, deadlineMs: clock + 60000,
      fetch: async () => { throw new Error("https://secret.invalid/declared-offline-only"); } }), error => error.message === "dip-abruf-fehlgeschlagen");
    await assert.rejects(DIP.getQueueDocuments(profile, { ...bounds, env: { ...dipEnv, CRAWLER_TIMEOUT_MS: "5" }, deadlineMs: clock + 60000,
      fetch: async (_url, opts) => new Promise((_resolve, reject) => opts.signal.addEventListener("abort", () => reject(new Error("sensitive")), { once: true })) }), /dip-abruf-timeout/);
    const reports = [];
    await assert.rejects(DIP.getQueueDocuments(profile, { ...bounds, deadlineMs: clock + 60000,
      anbieterDeps: { ...bounds.anbieterDeps, melde: async data => { reports.push(data); return { verfuegbar: true }; } },
      fetch: async () => { throw Object.assign(new TypeError("fetch failed"), { cause: new Error("connect ECONNRESET declared-offline-only") }); }
    }), /dip-abruf-fehlgeschlagen/);
    assert.equal(reports.length, 1); assert.equal(reports[0].ok, false);
    assert(!JSON.stringify(reports).includes("declared-offline-only"));
    clock += 3600000;
    let intervalStarts = 0, intervalStops = 0, renewals = 0, pages = 0, tick;
    const leaseBounds = { ...bounds, deadlineMs: clock + 60000, slot: { id: "isolierter-slot" },
      klassen: { erneuere: async () => { renewals++; return { erneuert: true }; } },
      anbieterDeps: { ...bounds.anbieterDeps, setInterval: fn => { tick = fn; intervalStarts++; return "isolierter-timer"; },
        clearInterval: () => { intervalStops++; } },
      fetch: async url => { if (new URL(url).pathname !== "/api/v1/drucksache") return new Response(JSON.stringify({ documents: [] }), { headers: { "content-type": "application/json" } });
        await tick(); pages++; return new Response(JSON.stringify({ documents: [{ ...original, id: original.id + pages }],
        cursor: pages < 3 ? "declared-cursor-" + pages : null }), { headers: { "content-type": "application/json" } }); } };
    assert.equal((await DIP.getQueueDocuments(profile, leaseBounds)).length, 3);
    assert.equal(pages, 3); assert.equal(intervalStarts, 1); assert.equal(intervalStops, 1); assert.equal(renewals, 3);
    clock += 3600000;
    await assert.rejects(DIP.getQueueDocuments(profile, { ...leaseBounds, deadlineMs: clock + 60000,
      klassen: { erneuere: async () => ({ erneuert: false }) },
      fetch: async (_url, opts) => { await tick(); assert.equal(opts.signal.aborted, true); throw Error("sensitive"); }
    }), error => error.message === "dip-lease-verloren" && error.anbieterVertagung?.grund === "klassen-lease-verloren");
    const deadlineMs = clock + 60000;
    await assert.rejects(DIP.getQueueDocuments(profile, { ...bounds, deadlineMs,
      fetch: async () => { clock = deadlineMs + 1; return new Response(JSON.stringify({ documents: [original], cursor: "pending-next-page" }),
        { headers: { "content-type": "application/json" } }); }
    }), error => error.code === "DIP_TIME_BUDGET");
    clock += 3600000;
    await assert.rejects(DIP.getQueueDocuments(profile, { ...leaseBounds, deadlineMs: clock + 60000,
      klassen: { erneuere: async () => ({ erneuert: false }) },
      anbieterDeps: { ...leaseBounds.anbieterDeps, melde: async () => { await tick(); return { verfuegbar: true }; } },
      fetch: async () => new Response(JSON.stringify({ documents: [original] }), { headers: { "content-type": "application/json" } })
    }), error => error.anbieterVertagung?.grund === "klassen-lease-verloren");
    // Der letzte Seitenfehler darf den neuen Bestand nicht als Cache freigeben.
    let freshRequests = 0;
    await assert.rejects(DIP.getQueueDocuments(profile, { ...bounds, deadlineMs: clock + 5,
      fetch: async (_url, opts) => { freshRequests++; return new Promise((_resolve, reject) =>
        opts.signal.addEventListener("abort", () => reject(new Error("sensitive")), { once: true })); }
    }), error => error.code === "DIP_TIME_BUDGET");
    assert.equal(freshRequests, 1);
  });
  await test("F5: textlose Artikel werden sieben Tage nachgeschaut statt stuendlich", async () => {
    const textlos = { ...D.toRawDocumentRow({ title: "Nur Ueberschrift", sourceName: "Testquelle", sourceType: "media",
      url: "https://example.org/nur-titel", publishedAt: "2026-11-06T11:11:24Z" }), summary: "" };
    assert.equal(require("../lib/helmut/quellen-auszug").brauchtInhalt(textlos), true, "Fixture muss textlos sein");
    let vertagt = 0;
    const r = await understanding(
      { id: "textlos-job", payload: { dokumentIds: [textlos.id] }, createdAt: new Date(start).toISOString() },
      deps({ ladeRohdokumente: async () => [textlos],
        vorbereiteGespeicherteInhalte: async () => ({ ...result([textlos]),
          befund: [{ id: textlos.id, status: "luecke", reason: "keine-artikelabsaetze" }] }),
        zurueckstellen: async () => { vertagt++; return { verfuegbar: true, uebernommen: true }; },
        eagerUnderstanding: async () => { throw Error("Modell ohne Text"); },
        finish: async () => { throw Error("Kein Abschluss"); } }),
      { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.zurueckgestellt, true);
    assert.equal(r.grund, "titel-only: artikeltext-fehlt");
    assert.equal(r.wiederFaelligMs, start + 7 * 24 * 60 * 60 * 1000);
    assert.equal(vertagt, 0, "Die Frist setzt der Aufrufer, nicht der Handler");
  });
  await test("Amtlicher G-BA-Feed liefert einen vollständigen Satz mit ausgeschriebenem Fristdatum", async () => {
    const E = require("../lib/helmut/quellen-auszug");
    const inhalt = require("../lib/helmut/quellen-inhaltsversorgung-anschluss");
    const summary = "Die Nutzenbewertung ist veröffentlicht, die schriftliche Stellungnahme endet am 22. Dezember 2026.";
    const doc = D.toRawDocumentRow({ title: "Synthetische Nutzenbewertung zum Beispielverfahren",
      sourceId: "fach-g-ba-rss", sourceName: "Gemeinsamer Bundesausschuss", linkType: "direct",
      url: "https://www.g-ba.de/bewertungsverfahren/nutzenbewertung/123456/", summary });
    assert.equal(E.brauchtInhalt(doc), false);
    assert.equal(E.brauchtInhalt({ ...doc, summary: summary.replace("22. Dezember", "31. Februar") }), true);
    assert.equal(E.brauchtInhalt({ ...doc, summary: summary.replace("22. Dezember 2026.", "2026...") }), true);
    assert.equal(E.brauchtInhalt({ ...doc, source_id: "suchweg" }), true);
    assert.equal(E.brauchtInhalt({ ...doc, url: "https://www.g-ba.de/service/fachnews/123/" }), true);
    assert.equal(E.satzpraefix(summary, summary.length, { kalenderdatumAmSatzende: true }), "");
    let lesungen = 0;
    const out = await inhalt.vorbereiteGlobaleInhalte({ auftrag: { vorbereitet: true, hosts: [] },
      beobachtet: [doc], neu: [doc], profile: [profile], herkuenfte: { herkunftJeDokument: { [doc.id]: [profile.id] } },
      laufId: "gba-frist-offline", deadlineMs: start + 120000, now: () => start, persistenzOk: true },
    { leseDokumente: async () => { lesungen++; return []; } });
    assert.deepEqual(out.dokumente.map(d => d.summary), [summary]);
    assert.equal(lesungen, 0);
    assert.deepEqual(out.befund, []);
  });
  await test("Nur-Titel ist kein Freibrief: lesbarer Bundestagsartikel ohne Text bleibt Textbeschaffung offen", async () => {
    // Der Kern der 4-Kategorien-Regel: kein Text ist erst dann "Nur Titel", wenn es
    // strukturell keinen Versorgungsweg gibt. Ein direkter Link auf einem
    // freigegebenen Host (hier Bundestag) ist beschaffbar und muss im kurzen Takt
    // bleiben — sonst verstecken wir einen echten Abruffehler als Nur-Titel.
    const bt = { ...D.toRawDocumentRow({ title: "Bundestag: Haushalt beschlossen", sourceName: "Bundestag",
      sourceType: "bundestag", linkType: "direct",
      url: "https://www.bundestag.de/dokumente/textarchiv/2026/kw49-haushalt",
      publishedAt: "2026-11-06T11:11:24Z" }), summary: "" };
    assert.equal(require("../lib/helmut/quellen-auszug").brauchtInhalt(bt), true, "Fixture muss textlos sein");
    const r = await understanding(
      { id: "bundestag-textlos-job", payload: { dokumentIds: [bt.id] }, createdAt: new Date(start).toISOString() },
      deps({ env: { ...env, HELMUT_SUCHWEGAUSZUEGE_HOSTS: "www.dgb.de,www.radio-hannover.de,www.bundestag.de" },
        ladeRohdokumente: async () => [bt],
        vorbereiteGespeicherteInhalte: async () => ({ ...result([bt]),
          befund: [{ id: bt.id, status: "luecke", reason: "keine-artikelabsaetze" }] }),
        eagerUnderstanding: async () => { throw Error("Modell ohne Text"); },
        finish: async () => { throw Error("Kein Abschluss"); } }),
      { auftragsDeadlineMs: start + 120000 });
    assert.equal(r.zurueckgestellt, true);
    assert(r.grund.startsWith("artikelkontext-offen"),
      "beschaffbarer Artikel darf nicht als Nur-Titel geparkt werden");
    // Der belegte Befundgrund steht seit 03.12.2026 im Grund (hier: keine-artikelabsaetze).
    assert.match(r.grund, /^artikelkontext-offen: keine-artikelabsaetze$/);
    assert.equal(r.wiederFaelligMs, undefined, "kein 7-Tage-Parken fuer beschaffbare Artikel");
  });
  await test("Belegte Medien erscheinen als Nur-Titel; eine Textlücke bleibt offen", async () => {
    // Bundestag-Mediathek-Links (videoid) sind keine Artikel. Sie duerfen nicht als
    // Textbeschaffung offen endlos abgerufen werden, sondern sind Nur-Titel (Radar).
    const video = { ...D.toRawDocumentRow({ title: "Ausschuss live", sourceName: "Ausschuss", sourceType: "committee",
      linkType: "direct", url: "https://www.bundestag.de/mediathek?videoid=7668832&mod=mediathek",
      publishedAt: "2026-11-06T11:11:24Z" }), summary: "" };
    assert.equal(require("../lib/helmut/quellen-auszug").brauchtInhalt(video), true, "Fixture muss textlos sein");
    for (const [reason, grund] of [
      ["inhalt-video", "titel-only: inhalt-video"], ["inhalt-podcast", "titel-only: inhalt-podcast"],
      ["inhalt-werbung", "titel-only: inhalt-werbung"],
      ["inhalt-format-widerspruch", "artikelkontext-offen: inhalt-format-widerspruch"],
      ["inhalt-transkript", "artikelkontext-offen: inhalt-transkript"],
      ["pdf-ohne-freigabe", "artikelkontext-offen: pdf-ohne-freigabe"]
    ]) {
      const r = await understanding(
      { id: "mediathek-job", payload: { dokumentIds: [video.id] }, createdAt: new Date(start).toISOString() },
      deps({ env: { ...env, HELMUT_SUCHWEGAUSZUEGE_HOSTS: "www.dgb.de,www.radio-hannover.de,www.bundestag.de" },
        ladeRohdokumente: async () => [video],
        vorbereiteGespeicherteInhalte: async () => ({ ...result([video]),
          befund: [{ id: video.id, status: "luecke", reason }] }),
        eagerUnderstanding: async () => { throw Error("Modell ohne Text"); },
        finish: async () => { throw Error("Kein Abschluss"); } }),
      { auftragsDeadlineMs: start + 120000 });
      assert.equal(r.zurueckgestellt, true);
      assert.equal(r.grund, grund);
      assert.equal(r.wiederFaelligMs, start + 7 * 24 * 60 * 60 * 1000);
    }
  });
  await test("Nach der Warteobergrenze bleiben Medien, belegte Luecken und unbekannte Gruende getrennt", async () => {
    const doc = { ...docs[0], published_at: null };
    for (const [reason, abschluss] of [
      ["inhalt-video", "titel-only: inhalt-video"],
      ["bezahlschranke", "artikel-abseits: bezahlschranke"],
      ["inhalt-format-widerspruch", "artikel-abseits: inhalt-format-widerspruch"],
      ["inhaltstyp", "verstehen-uebersprungen-dauerhaft: artikelkontext-offen: inhaltstyp"]
    ]) {
      await assert.rejects(understanding({
        id: "alter-formatbefund", payload: { dokumentIds: [doc.id] },
        createdAt: new Date(start - 90 * 24 * 60 * 60 * 1000).toISOString()
      }, deps({ ladeRohdokumente: async () => [doc],
        vorbereiteGespeicherteInhalte: async () => ({ ...result([doc]),
          befund: [{ id: doc.id, status: "luecke", reason }] }),
        eagerUnderstanding: async () => { assert.fail("Modell ohne Inhalt"); }
      }), { auftragsDeadlineMs: start + 120000 }), { message: abschluss });
    }
  });
  await test("Ein vor der Rechtepause geplanter Direktfeed endet auch mit alten Aktivwerten vor dem Abruf", async () => {
    for (const id of ["deutschlandfunk-politik", "tagesschau-politik"]) {
      const { rechtePause, rechtePauseSeit, ...quelle } = require("../lib/helmut/sources").v1Sources.find(q => q.id === id);
      assert.equal(rechtePause, true);
      const alt = { id: "geplanter-direktfeed", tenantId: null, firstDueAt: new Date(start).toISOString(), attempts: 1,
        payload: { art: "geteilt", quelle: { ...quelle, active: true, retrievalPathId: `rp-${id}` } } };
      const jetzt = Date.now;
      try {
        Date.now = () => Date.parse(rechtePauseSeit);
        const ausgang = await P.HANDLER.source_fetch(alt, {
          crawlAllSources: async () => { assert.fail("Pausierte Quelle abgerufen"); }
        });
        assert.deepEqual(ausgang, { ok: true, uebersprungen: true, grund: "quellenrechte-pausiert" });
        assert.equal(ausgang.abrufErgebnis, undefined);
      } finally { Date.now = jetzt; }
    }
  });
  await test("Fehlende Herausgeberfreigabe bleibt als belegte Rechte- und Textluecke sichtbar", async () => {
    const doc = { ...docs[0], published_at: null, link_type: "direct", url: "https://example.org/politik/artikel" };
    const input = befund => deps({ ladeRohdokumente: async () => [doc],
      vorbereiteGespeicherteInhalte: async () => ({ ...result([doc]),
        befund: [{ id: doc.id, status: "luecke", reason: befund }] }),
      eagerUnderstanding: async () => { assert.fail("Modell ohne Inhalt"); }
    });
    const auftrag = { id: "veraltete-rechteluecke", payload: { dokumentIds: [doc.id] } };
    const kontext = { auftragsDeadlineMs: start + 120000 };
    const jung = await understanding({ ...auftrag, createdAt: new Date(start).toISOString() },
      input("herausgeber-nicht-freigegeben"), kontext);
    assert.equal(jung.grund, "artikelkontext-offen: herausgeber-nicht-freigegeben");
    const alt = { ...auftrag, createdAt: new Date(start - 90 * 24 * 60 * 60 * 1000).toISOString() };
    await assert.rejects(understanding(alt, input("herausgeber-nicht-freigegeben"), kontext),
      { message: "artikel-abseits: herausgeber-nicht-freigegeben" });
    await assert.rejects(understanding(alt, input("quelle-nicht-gebunden"), kontext),
      { message: "verstehen-uebersprungen-dauerhaft: titel-only: artikeltext-fehlt" });
  });
  await test("Entparkte und reaktivierte Altartikel behalten den Tag ihres Beobachtungsfensters als Prioritaetstag", async () => {
    const D = require("../lib/helmut/dedup"), R = require("../lib/helmut/roh-quellenstaende");
    const Queue = require("../lib/helmut/artikel-warteschlange");
    const jetztMs = Date.parse("2026-12-30T00:15:34Z");
    const testEnv = { ...env, HELMUT_SOURCE_MODE: "on", HELMUT_ARTIKELKONTEXT: "on",
      HELMUT_SUCHWEGAUSZUEGE_HOSTS: "amt.example.org" };
    const dokument = (name) => D.toRawDocumentRow({ sourceId: "queue-probe", sourceName: "Isolierte Fachquelle",
      url: `https://amt.example.org/meldungen/${name}.html`, title: `Sachverhalt ${name}`,
      content: "Die parlamentarische Arbeitsgruppe veröffentlichte einen ausführlichen Bericht zur Finanzierung der beruflichen Ausbildung.",
      publishedAt: "2026-12-29T12:00:00Z", retrievedAt: "2026-12-29T16:00:00Z", linkType: "direct" });
    const auftrag = (d, priority = 80) => P.einzelArtikelAuftrag({ id: d.id, stand: R.standHash(d),
      fenster: "2026-12-28T16Z", priority });
    const zeile = (d, extra) => ({ id: extra.id, job_type: "document_understanding", tenant_id: null,
      idempotency_key: auftrag(d).idempotencyKey, status: extra.status || "wartend",
      freshness_window: "2026-12-28T16Z", last_seen_window: "2026-12-29T16Z",
      priority: 80, attempts: 1, max_attempts: 3, created_at: "2026-12-29T00:15:34Z",
      updated_at: "2026-12-29T16:00:00Z", due_at: "2026-12-30T00:15:34Z",
      finished_at: extra.finished_at || null, lease_owner: null, lease_expires_at: null,
      last_error: extra.last_error || null, quellen_prioritaet_tag: "2026-12-28",
      payload: { ...auftrag(d).payload, ...(extra.payload || {}) } });
    const entparktDoc = dokument("entparkt");
    const reaktiviertDoc = dokument("reaktiviert");
    const wartend = zeile(entparktDoc, { id: "00000000-0000-4000-8000-000000000021",
      last_error: "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben" });
    const fehlgrund = "artikel-abseits: herausgeber-nicht-freigegeben";
    const fehlgeschlagen = zeile(reaktiviertDoc, { id: "00000000-0000-4000-8000-000000000022",
      status: "fehlgeschlagen", last_error: fehlgrund, finished_at: "2026-12-29T12:00:00Z",
      payload: { artikelWartebeleg: { version: 1, grund: fehlgrund, geprueftAm: "2026-12-29T12:00:00Z",
        regelstand: "alter-regelstand" } } });
    const dokumente = new Map([[entparktDoc.id, entparktDoc], [reaktiviertDoc.id, reaktiviertDoc]]);
    const request = async (pfad, optionen = {}) => {
      const u = new URL(pfad, "http://127.0.0.1:9");
      if (optionen.method === "PATCH") {
        const id = (u.searchParams.get("id") || "").replace(/^eq\./, "");
        const row = [wartend, fehlgeschlagen].find(z => z.id === id);
        assert(row, `Unbekannte Zeile im PATCH: ${id}`);
        Object.assign(row, JSON.parse(optionen.body));
        return [{ ...row }];
      }
      if (u.searchParams.get("status") === "eq.wartend") return [{ ...wartend }];
      if (u.searchParams.get("status") === "eq.fehlgeschlagen") return [{ ...fehlgeschlagen }];
      assert.fail("Unerwartete Leseabfrage im Artikeltest");
    };
    const io = { request, leseDokument: ({ id }) => [dokumente.get(id)],
      leseBestand: async () => ({ ok: true }) };
    const saldo = await Queue.beruhigeAltbestand({ env: testEnv, jetztMs }, io);
    assert.equal(saldo.entparkt, 1);
    assert.equal(saldo.reaktiviert, 1);
    assert.equal(wartend.status, "wartend");
    assert.equal(wartend.last_error, null);
    assert.equal(fehlgeschlagen.status, "wartend");
    assert.equal(wartend.quellen_prioritaet_tag, "2026-12-29",
      "Entparkung darf den heutigen Tag nicht auf ein Altfenster schreiben");
    assert.equal(fehlgeschlagen.quellen_prioritaet_tag, "2026-12-29",
      "Reaktivierung darf den heutigen Tag nicht auf ein Altfenster schreiben");
  });
  console.log(`${count}/${count} Queue-Inhaltsversorgung PASS`);
})().catch(error => { console.error(error); process.exitCode = 1; });
