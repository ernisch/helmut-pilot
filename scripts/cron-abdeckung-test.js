"use strict";

// Echte HTTP-Abschlussblöcke + echte Dispatchfunktion aus server.js. Nur die
// externen Arbeitsschritte sind Stubs; Persistenz nutzt echte Sanitizer/Projektionen.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const audit = require("../lib/helmut/quellenarchitektur/cron-abdeckung");
const storage = require("../lib/helmut/storage");
const { relationalRowToProcessRun } = require("../lib/helmut/blob-relational");
const NOW = Date.parse("2026-11-06T12:00:00Z");
const serverSource = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
const dispatchStart = serverSource.indexOf("function cronSchwererPfad(");
const dispatchEnd = serverSource.indexOf("// OP-30 — SCHWERER CRON", dispatchStart);
const dispatchCode = serverSource.slice(dispatchStart, dispatchEnd);
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`PASS ${name}`); }

function fixture() {
  const calls = [], rows = new Map(), auth = { processRuns: [] };
  const store = {
    listSourceArchitectureRows: async () => { calls.push("catalog"); return { publishers: [], retrievalPaths: [], packages: [], packagePaths: [] }; },
    listFullProfiles: async () => { calls.push("profiles"); return []; },
    listSourceCrawlTelemetry: async ({ days, limit, deadlineAt }) => {
      calls.push("telemetry");
      assert.deepEqual({ days, limit }, { days: 14, limit: 2000 });
      assert(Number.isFinite(deadlineAt));
      return [];
    },
    listRawDocuments: async (opts) => { calls.push("documents"); assert.deepEqual(opts, { days: 30, limit: 800 }); return []; },
    recordProcessRun: async (entry) => {
      calls.push("save");
      return storage.recordProcessRun(entry, {
        relationalAktiv: true,
        insertRelational: async (row) => { rows.set(`${row.run_id}|${row.process}`, row); },
        mutateAuth: async (change) => { await change(auth); }
      });
    }
  };
  return { store, calls, rows, auth, deps: { storage: store, now: () => NOW } };
}

function routeBlock(cronName) {
  const start = serverSource.indexOf(`if (url.pathname === "/api/cron/${cronName}")`);
  const body = serverSource.indexOf("const result = await", start);
  const end = serverSource.indexOf(`console.log(\`[cron/${cronName}]`, body);
  assert(start > 0 && body > start && end > body, "realer Cron-Abschluss gefunden");
  return serverSource.slice(body, end);
}

async function runRoute(cronName, selected, f, fails = false) {
  const work = async (name) => {
    f.calls.push(`dispatch:${name}`);
    if (fails) throw new Error("synthetic-source-failure");
    return { ok: true, path: name };
  };
  const sandbox = {
    console, Date, t0: NOW, laufId: `fixture-${cronName}-${selected}`,
    require: (id) => {
      assert.equal(id, "./lib/helmut/quellenarchitektur/cron-abdeckung");
      return { runQuellenCronMitAbdeckung: (execute, opts) => audit.runQuellenCronMitAbdeckung(execute, opts, f.deps) };
    },
    scalablePipeline: { skalierbarerPfadAktiv: () => selected === "warteschlange" },
    cronGlobalphase: { waehleCronPfad: () => ({ pfad: selected, widerspruch: false }) },
    runCronUeberWarteschlange: () => work("warteschlange"),
    runCronForTenants: async (_, fn) => fn("synthetic-mandat"),
    runSourceCrawl: () => work("alt"),
    runCronMitGlobalerPhase: (_, opts) => work(opts.buendelung === "kontext" ? "kontext" : "globalphase"),
    withTimeout: (promise) => promise,
    markiereAeusseresCronTimeout: async () => ({ ok: true })
  };
  vm.createContext(sandbox);
  return vm.runInContext(`${dispatchCode}\n(async () => { ${routeBlock(cronName)} return result; })()`, sandbox);
}

(async () => {
  for (const cronName of ["crawl", "pipeline"]) for (const selected of ["warteschlange", "alt", "globalphase", "kontext"]) {
    await test(`${cronName}/${selected}: echter Dispatch, genau eine Prüfung, Prozessbeleg bleibt erhalten`, async () => {
      const f = fixture(); const result = await runRoute(cronName, selected, f);
      assert.equal(result.path, selected);
      assert.equal(f.calls.filter((c) => c.startsWith("dispatch:")).length, 1);
      for (const call of ["catalog", "profiles", "telemetry", "documents", "save"]) assert.equal(f.calls.filter((c) => c === call).length, 1);
      assert.equal(result.quellenAbdeckung.status, "ohne_aktiven_bedarf");
      assert.equal(result.quellenAbdeckung.persistenz.gespeichert, true);
      const row = [...f.rows.values()][0];
      assert.equal(row.process, "quellen-abdeckung");
      assert.equal(row.run_id, `fixture-${cronName}-${selected}`);
      assert.equal(row.reason, "ohne_aktiven_bedarf");
      const readBack = audit.abdeckungAusProzesslauf(relationalRowToProcessRun(row));
      assert.equal(readBack.erhobenAm, new Date(NOW).toISOString());
      assert.equal(readBack.status, result.quellenAbdeckung.status);
      assert.deepEqual(readBack.summary, result.quellenAbdeckung.summary);
      assert.deepEqual(readBack.findingCodes, result.quellenAbdeckung.findingCodes);
      assert.equal(f.auth.processRuns.length, 1);
    });
  }
  await test("Gleiche Laufkennung bleibt beim erneuten Abschluss idempotent", async () => {
    const f = fixture(); await runRoute("crawl", "warteschlange", f); await runRoute("crawl", "warteschlange", f);
    assert.equal(f.rows.size, 1); assert.equal(f.auth.processRuns.length, 1);
  });
  await test("Warnungsgruppen bleiben beim echten Quittungs-Roundtrip vollständig oder unbekannt", async () => {
    const f = fixture(), warnungenNachGrund = { beleg_lueckenhaft: 145, zugriffsrechte_ungeklaert: 1 };
    f.deps.buildReport = () => ({ status: "eingeschraenkt", erhobenAm: new Date(NOW).toISOString(),
      summary: { warnings: 146, omittedFindings: 241 }, warnungenNachGrund,
      findingCodes: Object.keys(warnungenNachGrund), findings: [{ code: "beleg_lueckenhaft", message: "synthetic-private" }] });
    const result = await runRoute("crawl", "warteschlange", f);
    const row = [...f.rows.values()][0];
    assert.deepEqual(result.quellenAbdeckung.warnungenNachGrund, warnungenNachGrund);
    assert.equal(result.quellenAbdeckung.summary.warnings, 146);
    assert.deepEqual(row.telemetrie.gruppen, { warnungen_v1: 1, ...warnungenNachGrund });
    assert(!JSON.stringify(row).includes("synthetic-private"));
    const readBack = relationalRowToProcessRun(row);
    assert.deepEqual(audit.abdeckungAusProzesslauf(readBack).warnungenNachGrund, warnungenNachGrund);
    assert.equal(audit.abdeckungAusProzesslauf({ ...readBack, gruppen: null }).warnungenNachGrund, null);
    assert.equal(audit.abdeckungAusProzesslauf({ ...readBack, gruppen: { warnungen_v1: 1, beleg_lueckenhaft: 145 } }).warnungenNachGrund, null);
    const altbeleg = { ...readBack, ergebnisse: { warnings: 1 }, gruppen: { synthetische_profilkennung: 1 } };
    assert.equal(audit.abdeckungAusProzesslauf(altbeleg).warnungenNachGrund, null);
    const fremdgruppe = { ...altbeleg, gruppen: { warnungen_v1: 1, synthetische_profilkennung: 1 } };
    assert.equal(audit.abdeckungAusProzesslauf(fremdgruppe).warnungenNachGrund, null);
  });
  await test("Eine gemessene Null bleibt von historischen Quittungen unterscheidbar", async () => {
    const f = fixture();
    await runRoute("crawl", "warteschlange", f);
    const readBack = relationalRowToProcessRun([...f.rows.values()][0]);
    assert.deepEqual(audit.abdeckungAusProzesslauf(readBack).warnungenNachGrund, {});
    assert.equal(audit.abdeckungAusProzesslauf({ ...readBack, gruppen: null }).warnungenNachGrund, null);
  });
  await test("Fehlgeschlagener Dispatch wird weiterhin geprüft und nicht zum erfolgreichen Quellenlauf umgedeutet", async () => {
    const f = fixture(); const r = await runRoute("crawl", "alt", f, true);
    assert.equal(r.ok, false); assert.equal(r.reason, "crawl-timeout");
    assert.equal(r.quellenAbdeckung.status, "unbekannt");
    assert(r.quellenAbdeckung.findingCodes.includes("quellenlauf_unvollstaendig"));
    assert.equal(f.calls.filter((c) => c === "save").length, 1);
  });
  await test("Eine bestätigte Morgen-Teilausgabe behält die gemessene Quellenabdeckung", async () => {
    const teilstand = { ok: false, status: "partial", ausgabeAbgeschlossen: true,
      vollstaendig: false, lauftelemetrie: { gespeichert: true } };
    async function pruefe(antwort, cronName = "morning-briefing") {
      const f = fixture();
      f.deps.buildReport = () => ({ status: "eingeschraenkt", erhobenAm: new Date(NOW).toISOString(),
        summary: { warnings: 1 }, warnungenNachGrund: { beleg_lueckenhaft: 1 },
        findingCodes: ["beleg_lueckenhaft"], findings: [] });
      const result = await audit.runQuellenCronMitAbdeckung(async () => antwort,
        { runId: "fixture-morgen-teilstand", cronName, deadlineAt: NOW + 10000 }, f.deps);
      return { result, row: [...f.rows.values()][0] };
    }
    const { result, row } = await pruefe(teilstand);
    assert.equal(result.ok, false);
    assert.equal(result.vollstaendig, false);
    assert.equal(result.quellenAbdeckung.status, "eingeschraenkt");
    assert.equal(row.status, "partial");
    assert.deepEqual(result.quellenAbdeckung.findingCodes, ["beleg_lueckenhaft"]);
    for (const [abweichung, cronName] of [
      [{ ausgabeAbgeschlossen: false }], [{ lauftelemetrie: { gespeichert: false } }],
      [{ bounded: true }], [{ status: "failed" }], [{}, "crawl"]
    ]) {
      const blockiert = await pruefe({ ...teilstand, ...abweichung }, cronName);
      assert.equal(blockiert.row.status, "blocked");
      assert(blockiert.result.quellenAbdeckung.findingCodes.includes("quellenlauf_unvollstaendig"));
    }
    const vollstand = { ...teilstand, ok: true, status: "success", vollstaendig: true };
    assert.equal((await pruefe(vollstand)).row.status, "partial");
    assert.equal((await pruefe({ ...vollstand, lauftelemetrie: { gespeichert: false } })).row.status, "blocked");
    assert.equal((await pruefe({ ...vollstand, ausgabeAbgeschlossen: false })).row.status, "blocked");
  });
  const opts = { runId: "fixture-budget", cronName: "crawl", deadlineAt: NOW + 10000 };
  await test("Quellenabschluss liest vorhandenen fassungsgleichen Originaltext ohne neuen Abruf", async () => {
    const f = fixture();
    const raw = { id: "rd-abdeckung", source_id: "medium", source_name: "Beispielmedium", link_type: "direct",
      title: "Kommunen beraten über Bahnanschluss", url: "https://example.org/politik/bahnanschluss",
      published_at: "2026-11-06T09:00:00.000Z", summary: null };
    const satz = "Die Vertreter der Gemeinden erörtern gemeinsam die Finanzierung einer zusätzlichen Zugverbindung.";
    const gelesenAm = "2026-11-06T10:00:00.000Z";
    const daten = { "@type": "NewsArticle", headline: raw.title, url: raw.url,
      datePublished: raw.published_at, articleBody: satz };
    const body = `<head><link rel="canonical" href="${raw.url}"><meta property="og:title" content="${raw.title}">
      <script type="application/ld+json">${JSON.stringify(daten)}</script></head><body><article><p>${satz}</p></article></body>`;
    const gewinnung = require("../lib/helmut/artikelkontext-gewinnung");
    const belege = require("../lib/helmut/artikelkontext-belegspeicher");
    const result = gewinnung.gewinneArtikelEinstieg(raw, { finalUrl: raw.url, body, gelesenAm });
    assert.equal(result.ok, true, result.reason);
    const { key } = belege.bereiteArtikelkontextVor(raw, { kontext: "einstieg" });
    const row = { id: `main-artikelkontext-${key}`, data: { version: 1, schluessel: key,
      versuchId: "12345678-1111-2222-3333-123456789012", reserviertAm: gelesenAm, abgeschlossenAm: gelesenAm,
      zustand: "belegt", beleg: result.beleg } };
    const pfad = { id: "rp-medium", legacy_source_id: "medium", expected_frequency: "weekly" };
    const neueFassung = { ...raw, source_id: "anderes-medium", retrieved_at: gelesenAm };
    const neuerKey = belege.bereiteArtikelkontextVor(neueFassung, { kontext: "einstieg" }).key;
    const altUnterNeuemKey = { id: `main-artikelkontext-${neuerKey}`, data: { ...row.data, schluessel: neuerKey } };
    const zweiterPfad = { ...pfad, id: "rp-anderes-medium", legacy_source_id: "anderes-medium" };
    const pkg = { id: "pkg-basis", key: "bund-basis", status: "active" };
    const catalog = { publishers: [], retrievalPaths: [pfad, zweiterPfad], packages: [pkg],
      packagePaths: [pfad, zweiterPfad].map(p => ({ package_id: pkg.id, retrieval_path_id: p.id })) };
    const profiles = [{ id: "fixture-mandat", name: "Testprofil", party: "Fraktionslos", parliamentType: "Bundestag" }];
    f.store.listRawDocuments = async () => [raw, neueFassung];
    f.store.artikelkontextSpeicher = () => belege.erzeugeBelegspeicher({ storeId: "main", request: async (endpoint, options) => {
      f.calls.push("artikelkontext");
      assert.match(endpoint, /^\/rest\/v1\/helmut_store\?id=in\.\(/);
      assert(options.timeoutMs > 0 && options.timeoutMs <= 2500);
      return [row, altUnterNeuemKey].filter(r => endpoint.includes(r.id));
    } });
    let report;
    f.deps.buildReport = ({ documents, now }) => {
      const { buildAbdeckungspruefung } = require("../lib/helmut/quellenarchitektur/abdeckungspruefung");
      return report = buildAbdeckungspruefung({ catalog, documents, now, profiles });
    };
    f.deps.leseFaelligkeiten = async () => ({ faelligkeiten: [], luecken: [] });
    const abschluss = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert.equal(report.paths[0].documents.missingExcerpt, 0);
    assert.equal(report.paths[1].documents.missingExcerpt, 1);
    assert.equal(abschluss.quellenAbdeckung.warnungenNachGrund.beleg_lueckenhaft, 1);
    assert.equal(f.calls.filter(call => call === "artikelkontext").length, 2);
    assert.equal(raw.summary, null);
  });
  await test("Unlesbarer Originalbeleg lässt die Inhaltslücke und ihr Leselimit sichtbar", async () => {
    const f = fixture();
    const dokument = { id: "rd-abdeckung", title: "Synthetische Überschrift", link_type: "direct",
      source_id: "medium", url: "https://example.org/politik/artikel", summary: null };
    f.store.listRawDocuments = async () => [dokument];
    f.store.artikelkontextSpeicher = () => ({ leseStapel: async () => { throw new Error("offline"); } });
    f.deps.leseFaelligkeiten = async () => ({ faelligkeiten: [], luecken: [] });
    f.deps.buildReport = inputs => {
      assert.deepEqual(inputs.documents, [dokument]);
      assert.equal(inputs.artikelbelegeVollstaendig, false);
      return require("../lib/helmut/quellenarchitektur/betriebsabdeckung").buildBetriebsabdeckung(inputs);
    };
    const abschluss = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert(abschluss.quellenAbdeckung.findingCodes.includes("artikelbelege_unvollstaendig"));
  });
  await test("Nach der absoluten Lesefrist eingetroffene Belege werden nicht übernommen", async () => {
    let jetzt = 100;
    const { erzeugeStapelLeser } = require("../lib/helmut/artikelkontext-belegspeicher");
    const leser = erzeugeStapelLeser({ leseStapel: async () => {
      jetzt = 160;
      return new Map([["ersatz", { zustand: "belegt" }]]);
    } }, { deadlineAt: 150, now: () => jetzt });
    await assert.rejects(leser.lesen("ersatz"), /zeitbudget/);
    assert.equal(leser.vollstaendig, false);
  });
  await test("Abrufbelege weisen fällige, künftige und historische Aufträge getrennt aus", async () => {
    const f = fixture();
    const faelligkeit = (offset, grund, aktuell = true, abruf = "offen") => ({
      aktuell, grund, abruf, urspruenglichFaelligAm: new Date(NOW + offset).toISOString()
    });
    f.deps.leseFaelligkeiten = async () => ({ zustand: "eingeschraenkt", planluecken: 0,
      faelligkeiten: [faelligkeit(5000, null), faelligkeit(0, "abruf_ausstehend"),
        faelligkeit(-5000, "abruf_endfehler", false), faelligkeit(-1000, null, true, "rohfassungen"),
        faelligkeit(-1000, null, true, "faktenstand"),
        faelligkeit(-1000, "analyse_nicht_belegt", true, "rohfassungen")],
      luecken: [{ grund: "abruf_ausstehend" }, { grund: "abruf_endfehler" }, { grund: "analyse_nicht_belegt" }] });
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    const report = r.quellenAbdeckung;
    assert.equal(report.status, "eingeschraenkt");
    assert.equal(report.summary.offeneAbrufbelege, 2);
    assert.equal(report.summary.offeneFaelligeAbrufbelege, 1);
    assert.equal(report.summary.offeneKuenftigeAbrufbelege, 1);
    assert.equal(report.summary.historischeOffeneAbrufbelege, 1);
    assert.equal(report.summary.faelligkeitsluecken, 3);
    const readBack = audit.abdeckungAusProzesslauf(relationalRowToProcessRun([...f.rows.values()][0]));
    assert.deepEqual(readBack.summary, report.summary);
    assert(readBack.findingCodes.includes("analyse_nicht_belegt"));
  });
  await test("Zweite Telemetrieseite belegt seltene Quellen ohne Anbietervertagungen als Versuch zu zählen", async () => {
    const f = fixture();
    const day = 86400000;
    const catalog = {
      publishers: [{ id: "amt", canonical_domain: "example.org", evidence_role: "official_primary" }],
      packages: [{ id: "basis", key: "bund-basis", status: "active", is_base: true }],
      retrievalPaths: ["quelle-a", "quelle-b"].map(id => ({
        id, publisher_id: "amt", url: `https://example.org/${id}`, method: "rss",
        activation_mode: "auto", status: "healthy", expected_frequency: "weekly"
      })),
      packagePaths: ["quelle-a", "quelle-b"].map(retrieval_path_id => ({ package_id: "basis", retrieval_path_id }))
    };
    const zeile = (source_id, alter, status = "ok") => ({
      source_id, status, created_at: new Date(NOW - alter).toISOString(),
      found_documents: status === "ok" ? 1 : 0, new_documents: 0, retry_count: 0,
      error_code: status === "provider-deferred" ? "provider-limit" : null
    });
    const abschluesse = [
      ...Array.from({ length: 996 }, (_, i) => zeile("haeufige-quelle", i * 1000)),
      zeile("quelle-a", day), zeile("quelle-b", day),
      zeile("quelle-a", 2 * day), zeile("quelle-b", 2 * day),
      zeile("quelle-a", 4 * day), zeile("quelle-b", 4 * day, "provider-deferred")
    ];
    f.store.listSourceArchitectureRows = async () => catalog;
    f.store.listFullProfiles = async () => [{ id: "fixture-mandat", name: "Testprofil", party: "Fraktionslos", parliamentType: "Bundestag" }];
    f.store.listSourceCrawlTelemetry = async ({ days, limit }) => {
      assert.equal(days, 14);
      return abschluesse.slice(0, limit);
    };
    f.deps.leseFaelligkeiten = async () => null;
    const { buildBetriebsabdeckung } = require("../lib/helmut/quellenarchitektur/betriebsabdeckung");
    let states;
    f.deps.buildReport = inputs => {
      const report = buildBetriebsabdeckung({ ...inputs, expectedCatalog: catalog, paketInventur: { pakete: [] } });
      states = report.paths.map(({ state }) => state);
      return report;
    };
    const result = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert.deepEqual(states, ["gesund", "unbekannt"]);
    assert.equal(result.quellenAbdeckung.summary.unknownPaths, 1);
  });
  await test("Telemetrieseiten überlappen bei gleichem Zeitstempel und neuem Eintrag nicht", async () => {
    const zeit = new Date(NOW - 1000).toISOString();
    const row = id => ({ id, created_at: zeit, source_id: `quelle-${id}` });
    const daten = Array.from({ length: 1002 }, (_, index) => row(1002 - index));
    const budgets = [];
    let jetzt = NOW;
    const ergebnis = await storage.listSourceCrawlTelemetry({ limit: 1002, deadlineAt: NOW + 100 }, {
      bereit: () => true, now: () => jetzt,
      lesen: async (url, { timeoutMs }) => {
        budgets.push(timeoutMs);
        const query = new URL(url, "http://localhost").searchParams;
        assert.equal(query.get("order"), "created_at.desc,id.desc");
        assert.equal(query.get("offset"), null);
        if (budgets.length === 1) {
          assert.equal(query.get("or"), null);
          const seite = daten.slice(0, 1000);
          daten.unshift(row(1003));
          jetzt += 30;
          return seite;
        }
        assert.equal(query.get("or"), `(created_at.lt.${zeit},and(created_at.eq.${zeit},id.lt.3))`);
        assert.equal(query.get("limit"), "2");
        return daten.filter(({ id }) => id < 3);
      }
    });
    assert.deepEqual(budgets, [100, 70]);
    assert.equal(ergebnis.length, 1002);
    assert.equal(new Set(ergebnis.map(r => r.source_id)).size, 1002);
    assert.deepEqual(ergebnis.at(-1), { created_at: zeit, source_id: "quelle-1" });
  });
  await test("Verfristete oder fehlerhafte Leseseiten ergeben keinen technischen Nachweis", async () => {
    const zeilen = Array.from({ length: 1000 }, (_, index) => ({
      id: 1001 - index, created_at: new Date(NOW - 1000).toISOString()
    }));
    for (const verfristet of [true, false]) {
      let jetzt = NOW, anfragen = 0;
      const ergebnis = await storage.listSourceCrawlTelemetry({ limit: 2000, deadlineAt: NOW + 100 }, {
        bereit: () => true, now: () => jetzt,
        lesen: async () => {
          anfragen++;
          if (anfragen === 2) return { unerwarteteAntwort: true };
          if (verfristet) jetzt += 100;
          return zeilen;
        }
      });
      assert.deepEqual(ergebnis, []);
      assert.equal(anfragen, verfristet ? 1 : 2);
    }
    const f = fixture();
    let jetzt = NOW;
    f.deps.now = () => jetzt;
    f.store.listSourceCrawlTelemetry = async ({ deadlineAt }) => { jetzt = deadlineAt; return []; };
    f.deps.leseFaelligkeiten = async () => { assert.fail("Nach der Lesefrist startet kein Fälligkeitsabgleich"); };
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert(r.quellenAbdeckung.findingCodes.includes("pruefung_zeitbudget"));
  });
  await test("Hetzner prüft nach der Queue bis zur bestehenden Frist mit Schreibreserve", async () => {
    const { mock } = require("node:test"), { einmal } = require("../worker");
    const arbeitsfenster = require("../lib/helmut/quellen-arbeitsfenster");
    const run = audit.runQuellenCronMitAbdeckung, f = fixture();
    const start = Date.UTC(2026, 10, 23, 5, 30);
    let zeit = start, frist;
    f.deps.now = () => zeit;
    f.deps.leseFaelligkeiten = async ({ deadlineAt }) => { frist = deadlineAt; return null; };
    mock.method(arbeitsfenster, "fuehreAus", ({ arbeit }) => arbeit({ startMs: start, freigabe: {} }));
    mock.method(audit, "runQuellenCronMitAbdeckung", (_, optionen) => run(async () => {
      zeit += 268000; // nach langem regulärem Quellenlauf verbleiben noch 22 s
      return { ok: true, arbeitsfenster: {}, lauf: { laufId: optionen.runId },
        lauftelemetrie: { ende: true, status: "success" }, verarbeitung: { erledigt: 1 } };
    }, optionen, f.deps));
    try {
      assert.equal(await einmal({ signal: new AbortController().signal, jetzt: () => start, log: () => {} }), true);
      assert.equal(frist, start + 290000 - 2500);
      assert.equal([...f.rows.values()][0].status, "success");
    } finally { mock.restoreAll(); }
  });
  await test("Unlesbare Profile erzeugen unbekannt statt keinen Bedarf", async () => {
    const f = fixture(); f.store.listFullProfiles = async () => { throw new Error("synthetic-read-failure"); };
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert.equal(r.quellenAbdeckung.status, "unbekannt");
    assert(r.quellenAbdeckung.findingCodes.includes("pruefung_lesefehler"));
    assert.equal([...f.rows.values()][0].status, "blocked");
  });
  await test("Fehlender relationaler Katalog wird niemals aus Seeds als Ist ersetzt", async () => {
    const f = fixture(); f.store.listSourceArchitectureRows = async () => null;
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert.equal(r.quellenAbdeckung.status, "unbekannt"); assert.equal(r.quellenAbdeckung.summary, null);
  });
  await test("Erschöpftes Lesebudget startet keine Datenlesung, nutzt nur verbleibende Quittungsreserve", async () => {
    const f = fixture();
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), { ...opts, deadlineAt: NOW + 300 }, f.deps);
    assert.deepEqual(f.calls, ["save"]);
    assert.equal(r.quellenAbdeckung.status, "unbekannt");
    assert(r.quellenAbdeckung.findingCodes.includes("pruefung_zeitbudget"));
  });
  await test("Komplett abgelaufener Slot behauptet keinen gespeicherten Prüflauf", async () => {
    const f = fixture();
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), { ...opts, deadlineAt: NOW }, f.deps);
    assert.deepEqual(f.calls, []);
    assert.equal(r.quellenAbdeckung.status, "unbekannt");
    assert.equal(r.quellenAbdeckung.persistenz.gespeichert, null);
  });
  await test("Zeitüberschreitung einer Leseanfrage bleibt bounded und startet keinen späten Prüfschreibzweig", async () => {
    const f = fixture(); f.store.listFullProfiles = () => new Promise(() => {});
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), { ...opts, maxReadMs: 100 }, f.deps);
    assert.equal(r.quellenAbdeckung.status, "unbekannt");
    assert(r.quellenAbdeckung.findingCodes.includes("pruefung_zeitbudget"));
    assert.equal(f.calls.filter((c) => c === "save").length, 1);
  });
  await test("Speicherfehler bleibt ausdrücklich sichtbar", async () => {
    const f = fixture(); f.store.recordProcessRun = async () => ({ ok: false, vollstaendig: false });
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert.equal(r.quellenAbdeckung.persistenz.gespeichert, false);
    assert.equal(r.quellenAbdeckung.persistenz.grund, "pruefung_speicherfehler");
  });
  await test("Ein vollständig ausgeführter Slot quittiert eine fehlende Abrufdefinition als Lücke", async () => {
    const f = fixture();
    f.deps.leseFaelligkeiten = async () => ({ zustand: "eingeschraenkt", planluecken: 1,
      luecken: [{ wegId: "rp-fixture", grund: "abrufdefinition_abweichend" }], faelligkeiten: [] });
    const r = await audit.runQuellenCronMitAbdeckung(async () => ({ ok: true }), opts, f.deps);
    assert.equal(r.quellenAbdeckung.summary.fehlendePlanpositionen, 1);
    assert.equal(r.quellenAbdeckung.summary.fehlendeAbrufwege, 1);
    assert(r.quellenAbdeckung.findingCodes.includes("abrufdefinition_abweichend"));
    assert(!JSON.stringify(r.quellenAbdeckung).includes("rp-fixture"));
  });
  await test("Prozessfilter wird vor dem relationalen Leselimit angewendet", async () => {
    let query;
    const rows = await storage.listProcessRuns({ process: "quellen-abdeckung", limit: 1 }, {
      relationalAktiv: true, readAuth: async () => ({ processRuns: [] }),
      listRelational: async (opts) => { query = opts; return []; }
    });
    assert.equal(query.process, "quellen-abdeckung"); assert.deepEqual(rows, []);
    const storageCode = fs.readFileSync(path.join(__dirname, "../lib/helmut/storage.js"), "utf8");
    assert(storageCode.includes("&process=eq.${encodeURIComponent(proc)}"));
  });
  await test("Admin liest den echten Prozessbeleg, Globalphase erzeugt keine zweite Prüfung", async () => {
    assert(serverSource.includes('listProcessRuns({ process: "quellen-abdeckung", limit: 1 })'));
    const scheduler = fs.readFileSync(path.join(__dirname, "../lib/helmut/scheduler.js"), "utf8");
    assert(!scheduler.includes("quellenAbdeckung"));
    assert.equal(audit.abdeckungAusProzesslauf({ process: "anderer-prozess" }), null);
  });
  console.log(`\n${passed}/${passed} Quellencron-Abdeckungsprüfungen bestanden.`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
