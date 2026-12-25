"use strict";

// Retention-Orchestrator (synthetische Mocks, ohne Netz/DB): Trockenlauf, Batches,
// Schalter, Zeitbudget, Abbruch, Alarm.

const assert = require("node:assert/strict");
const L = require("../lib/helmut/retention-lauf");
const R = require("../lib/helmut/retention");

let passed = 0;
function check(name, bedingung, detail = "") {
  if (bedingung) { passed += 1; console.log(`PASS  ${name}`); }
  else { console.error(`FAIL  ${name}${detail ? " — " + detail : ""}`); process.exitCode = 1; }
}

function fakeStorage(overrides = {}) {
  const calls = [];
  const authStand = { systemErrors: [], processRuns: [], llmUsage: [], testKostenAuftrag: null };
  const base = {
    async helmutRetentionUebersicht(opts) {
      calls.push({ typ: "uebersicht", opts });
      return [
        { klasse: "raw_documents", kandidaten: 2, alterTage: 30 },
        { klasse: "knowledge_objects", kandidaten: 1, alterTage: 30 }
      ];
    },
    async helmutJobsBereinigungVorschau(tage) {
      calls.push({ typ: "vorschau", tage });
      return { loeschbar: 3, geschuetztWartend: 4, geschuetztLaufend: 1,
        geschuetztFehler: 2, zuJung: 5, gesamt: 15 };
    },
    async helmutRetentionBereinigen(opts) {
      calls.push({ typ: "sql", opts });
      const rest = overrides.rest ? overrides.rest(opts) : 0;
      return { trockenlauf: opts.trockenlauf !== false, klasse: opts.klasse,
        kandidaten: rest, geloescht: opts.trockenlauf === false ? Math.min(rest, opts.maxZeilen) : 0,
        grenze: null };
    },
    async helmutJobsBereinigen(opts) {
      calls.push({ typ: "jobs", opts });
      return { trockenlauf: opts.trockenlauf !== false, betroffen: 0, geloescht: 0, geschuetzt: 7, grenze: null };
    },
    async readAuthStore(opts) {
      calls.push({ typ: "auth-read", opts });
      return { systemErrors: [...authStand.systemErrors], processRuns: [...authStand.processRuns],
        llmUsage: [...authStand.llmUsage], testKostenAuftrag: authStand.testKostenAuftrag };
    },
    async mutateAuthStore(change, opts) {
      calls.push({ typ: "auth-write", opts });
      change(authStand);
      return {};
    },
    authStand,
    calls
  };
  return { ...base, ...overrides };
}

(async () => {
  {
    const storage = fakeStorage();
    const bericht = await L.trockenlauf({ jetztMs: Date.UTC(2026, 11, 25, 1, 0), deps: { storage } });
    check("Trockenlauf liefert Kandidaten je Klasse und Queue",
      bericht.trockenlauf === true && bericht.klassen.length === 4
      && bericht.klassen.find((k) => k.klasse === "raw_documents").kandidaten === 2
      && bericht.klassen.find((k) => k.klasse === "erledigte_auftraege").kandidaten === 3
      && bericht.summe.kandidaten === 6 && bericht.summe.geloescht === 0);
    check("Trockenlauf ruft keine Löschfunktion", storage.calls.every((c) => c.typ !== "sql" && c.typ !== "jobs"));
  }
  {
    let fehler = null;
    try {
      await L.trockenlauf({ deps: { storage: { async helmutRetentionUebersicht() { return [{ klasse: "x" }]; },
        async helmutJobsBereinigungVorschau() { return { loeschbar: 0 }; } } } });
    } catch (e) { fehler = e; }
    check("Trockenlauf fail closed bei unerwarteter Antwort", fehler && /unerwartet/.test(fehler.message));
  }

  {
    const storage = fakeStorage();
    const r = await L.fuehreAus({ trockenlauf: false, deps: { storage }, env: {} });
    check("Execute ohne HELMUT_RETENTION_EXECUTE wird übersprungen",
      r.skipped === true && r.reason === "disabled" && storage.calls.length === 0);
  }

  {
    const rest = { raw_documents: 1200, knowledge_objects: 300 };
    const storage = fakeStorage({
      async helmutRetentionBereinigen(opts) {
        storage.calls.push({ typ: "sql", opts });
        const vorher = rest[opts.klasse] ?? 0;
        const g = opts.trockenlauf === false ? Math.min(vorher, opts.maxZeilen) : 0;
        if (opts.trockenlauf === false) rest[opts.klasse] = vorher - g;
        return { trockenlauf: opts.trockenlauf !== false, klasse: opts.klasse,
          kandidaten: opts.trockenlauf === false ? Math.min(vorher, opts.maxZeilen) : vorher,
          geloescht: g, grenze: null };
      }
    });
    const env = { HELMUT_RETENTION_EXECUTE: "on" };
    const r = await L.fuehreAus({
      trockenlauf: false, maxZeilen: 500, deps: { storage, now: () => 1000 }, env,
      klassen: ["knowledge_objects", "raw_documents"]
    });
    const sqlCalls = storage.calls.filter((c) => c.typ === "sql");
    check("Batchgrenze wird je Aufruf eingehalten", sqlCalls.every((c) => c.opts.maxZeilen === 500));
    check("Ausführung meldet Kandidaten und gelöschte Summe",
      r.fertig === true && r.summe.kandidaten === 1500 && r.summe.geloescht === 1500,
      JSON.stringify(r.summe));
    check("Reihenfolge bleibt KO vor Rohdokument",
      sqlCalls[0].opts.klasse === "knowledge_objects" && sqlCalls.some((c) => c.opts.klasse === "raw_documents"));
  }
  {
    let n = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async (opts) => {
        n += 1;
        return n === 1
          ? { trockenlauf: false, klasse: opts.klasse, kandidaten: 2, geloescht: 2, grenze: null }
          : { trockenlauf: false, klasse: opts.klasse, kandidaten: 0, geloescht: 0, grenze: null };
      }
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxZeilen: 1, klassen: ["knowledge_objects"],
      deps: { storage, now: () => 1000 }, env: { HELMUT_RETENTION_EXECUTE: "on" }
    });
    check("Komponente > maxZeilen=1 wird atomar gelöscht und Lauf wird fertig",
      r.fertig === true && r.summe.geloescht === 2 && r.summe.kandidaten === 2 && n === 2,
      JSON.stringify({ fertig: r.fertig, summe: r.summe, n }));
  }
  {
    let n = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async (opts) => {
        n += 1;
        return { trockenlauf: false, klasse: opts.klasse, kandidaten: 2, geloescht: 0, grenze: null };
      }
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxZeilen: 1, klassen: ["knowledge_objects"],
      deps: { storage, now: () => 1000 }, env: { HELMUT_RETENTION_EXECUTE: "on" }
    });
    check("0 gelöscht bei vorhandenen Kandidaten wird nicht als fertig gemeldet",
      r.fertig === false && r.grund === "nicht-fortschritt" && n === 1,
      JSON.stringify({ fertig: r.fertig, grund: r.grund, n }));
  }
  {
    let gesendeteTimeout = null;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async (opts) => {
        gesendeteTimeout = opts.timeoutMs;
        return { trockenlauf: false, klasse: opts.klasse, kandidaten: 0, geloescht: 0, grenze: null };
      }
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxZeilen: 500, deadlineMs: 1500, klassen: ["raw_documents"],
      jetztMs: 1000, deps: { storage, now: () => 1000 }, env: { HELMUT_RETENTION_EXECUTE: "on" }
    });
    check("RPC-Timeout wird auf das verbleibende Zeitbudget begrenzt",
      Number.isFinite(gesendeteTimeout) && gesendeteTimeout > 0 && gesendeteTimeout <= 500,
      String(gesendeteTimeout));
    check("Lauf innerhalb des Budgets bleibt fertig", r.fertig === true);
  }
  {
    let uhr = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async () => {
        const e = new Error("Supabase storage timed out after 100ms: /rest/v1/rpc/helmut_retention_bereinigen");
        e.name = "AbortError";
        throw e;
      }
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxZeilen: 500, deadlineMs: 100, klassen: ["raw_documents"],
      jetztMs: 0, deps: { storage, now: () => (uhr++ < 2 ? 0 : 100) }, env: { HELMUT_RETENTION_EXECUTE: "on" }
    });
    check("Budget-Timeout am Fensterende ist Teil-Stopp, kein Fehler",
      r.fertig === false && r.grund === "zeit-oder-batchgrenze");
  }
  {
    let uhr = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async () => {
        throw new Error('duplicate key value violates unique constraint "retention_probe"');
      }
    });
    let fehler = null;
    try {
      await L.fuehreAus({
        trockenlauf: false, maxZeilen: 500, deadlineMs: 100, klassen: ["raw_documents"],
        jetztMs: 0, deps: { storage, now: () => (uhr++ < 2 ? 0 : 100) }, env: { HELMUT_RETENTION_EXECUTE: "on" }
      });
    } catch (e) { fehler = e; }
    check("SQL-/Constraintfehler nach Budgetende wird nicht als Zeitstopp verschluckt",
      Boolean(fehler) && /violates unique constraint/.test(fehler.message)
      && /raw_documents/.test(String(fehler.klasse || "")));
  }
  {
    let uhr = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async () => {
        throw new Error("transaction aborted due to serialization failure");
      }
    });
    let fehler = null;
    try {
      await L.fuehreAus({
        trockenlauf: false, maxZeilen: 500, deadlineMs: 100, klassen: ["raw_documents"],
        jetztMs: 0, deps: { storage, now: () => (uhr++ < 2 ? 0 : 100) }, env: { HELMUT_RETENTION_EXECUTE: "on" }
      });
    } catch (e) { fehler = e; }
    check("Allgemeiner Abbruch/Fehler mit Wort 'aborted' wird geworfen",
      Boolean(fehler) && /serialization failure/.test(fehler.message));
  }
  {
    let uhr = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async () => {
        const e = new Error("Supabase storage timed out after 50ms: /rest/v1/rpc/helmut_retention_bereinigen");
        throw e;
      }
    });
    let fehler = null;
    try {
      await L.fuehreAus({
        trockenlauf: false, maxZeilen: 500, deadlineMs: 10000, klassen: ["raw_documents"],
        jetztMs: 0, deps: { storage, now: () => (uhr++ < 2 ? 0 : 50) }, env: { HELMUT_RETENTION_EXECUTE: "on" }
      });
    } catch (e) { fehler = e; }
    check("Timeout vor dem Budgetende ist ein echter Fehler (kein Teil-Stopp)",
      Boolean(fehler) && /timed out after 50ms/.test(fehler.message));
  }
  {
    let uhr = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async () => {
        throw new Error("Supabase storage timed out after 100ms: /rest/v1/rpc/helmut_retention_bereinigen");
      }
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxZeilen: 500, deadlineMs: 100, klassen: ["raw_documents"],
      jetztMs: 0, deps: { storage, now: () => (uhr++ < 2 ? 0 : 100) }, env: { HELMUT_RETENTION_EXECUTE: "on" }
    });
    check("Nachweislicher Storage-Timeout am Budgetende ist Teil-Stopp",
      r.fertig === false && r.grund === "zeit-oder-batchgrenze");
  }
  {
    let n = 0, uhrAufrufe = 0;
    const storage = fakeStorage({
      helmutRetentionBereinigen: async (opts) => {
        n += 1;
        return { trockenlauf: false, klasse: opts.klasse, kandidaten: 500, geloescht: n === 1 ? 500 : 0, grenze: null };
      }
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxZeilen: 500, deadlineMs: 100, klassen: ["raw_documents"],
      deps: { storage, now: () => (uhrAufrufe++ < 2 ? 0 : 100) }, env: { HELMUT_RETENTION_EXECUTE: "on" }
    });
    check("Zeitbudget bricht ehrlich ab (fertig deutlich false)", r.fertig === false && r.grund === "zeit-oder-batchgrenze");
    check("Zeitbudget verhindert weitere Batches", n === 1);
  }

  {
    const bearbeitet = [];
    const storage = fakeStorage({
      helmutRetentionBereinigen: async (opts) => {
        bearbeitet.push(opts.klasse);
        if (opts.klasse === "knowledge_objects") {
          const e = new Error("token=SUPERSECRET untersuchung politischer inhalt");
          e.name = "RetentionDbError";
          throw e;
        }
        return { trockenlauf: false, klasse: opts.klasse, kandidaten: 0, geloescht: 0, grenze: null };
      },
      helmutJobsBereinigen: async (opts) => ({ trockenlauf: false, betroffen: 0, geloescht: 0, geschuetzt: 0, grenze: null })
    });
    let gemeldet = null, webhook = null;
    const jetzt = Date.UTC(2026, 11, 25, 1, 0);
    const r = await L.autoLauf({
      jetztMs: jetzt, deadlineMs: jetzt + 60000,
      env: { HELMUT_RETENTION_AUTO: "on", HELMUT_RETENTION_EXECUTE: "on" },
      deps: {
        storage,
        now: () => jetzt,
        recordSystemError: async (e) => { gemeldet = e; },
        deliverWebhook: async (bericht) => { webhook = bericht; return { sent: true }; }
      },
      log: () => {}
    });
    check("Fehler im Batch bricht sicheren Lauf ab", r.versucht === true && r.ok === false);
    check("Nach dem Fehler wird keine weitere Klasse bearbeitet",
      bearbeitet.includes("knowledge_objects") && !bearbeitet.includes("raw_documents"));
    check("Serverfehler-Meldung enthält keine Rohdaten/Secrets",
      gemeldet && gemeldet.scope === "server"
      && /^speicher-retention-fehlgeschlagen:[a-z_]+:[A-Za-z0-9-]+$/.test(gemeldet.message)
      && !/SUPERSECRET|politischer/.test(gemeldet.message), JSON.stringify(gemeldet));
    check("Monitoring-Webhook erhält nur festen Text und Befundcode",
      webhook && webhook.ok === false && webhook.healthBlockers.includes("speicher-retention-fehler")
      && !/SUPERSECRET|politischer/.test(JSON.stringify(webhook)));
  }

  {
    const storage = fakeStorage();
    const r1 = await L.autoLauf({ jetztMs: Date.UTC(2026, 11, 25, 1, 0), env: {}, deps: { storage } });
    check("Automation default AUS", r1.versucht === false && r1.grund === "auto-aus");
    const r2 = await L.autoLauf({ jetztMs: Date.UTC(2026, 11, 25, 6, 0),
      env: { HELMUT_RETENTION_AUTO: "on", HELMUT_RETENTION_EXECUTE: "on" }, deps: { storage } });
    check("Automation im Morgenfenster AUS", r2.versucht === false && r2.grund === "ausserhalb-nachtfenster");
    check("automation ohne Execute AUS", L.autoErlaubt({ HELMUT_RETENTION_AUTO: "on" }, Date.UTC(2026, 11, 25, 1, 0)) === false);
    check("automation mit beiden Schaltern im Fenster erlaubt",
      L.autoErlaubt({ HELMUT_RETENTION_AUTO: "on", HELMUT_RETENTION_EXECUTE: "on" },
        Date.UTC(2026, 11, 25, 1, 0)) === true);
    const storageOk = fakeStorage({
      helmutRetentionBereinigen: async (opts) => ({ trockenlauf: false, klasse: opts.klasse,
        kandidaten: 0, geloescht: 0, grenze: null }),
      helmutJobsBereinigen: async (opts) => ({ trockenlauf: false, betroffen: 0, geloescht: 0, geschuetzt: 0, grenze: null })
    });
    const r3 = await L.autoLauf({ jetztMs: Date.UTC(2026, 11, 25, 1, 0), deadlineMs: Date.UTC(2026, 11, 25, 1, 1),
      env: { HELMUT_RETENTION_AUTO: "on", HELMUT_RETENTION_EXECUTE: "on" },
      deps: { storage: storageOk, now: () => Date.UTC(2026, 11, 25, 1, 0) }, log: () => {} });
    check("Automation führt im Fenster einen ehrlichen Lauf aus", r3.versucht === true && r3.ok === true
      && r3.ergebnis.trockenlauf === false && r3.ergebnis.fertig === true);
  }

  {
    for (const wert of [0, -1, 5001, 1.5, "x"]) {
      let fehler = false;
      try { L.normalisiereMaxZeilen(wert); } catch { fehler = true; }
      check("Ungültige Batchgröße abgelehnt: " + String(wert), fehler);
    }
    check("Standard-Batchgröße 500", L.normalisiereMaxZeilen(undefined) === 500);
  }

  {
    const { betreibe } = require("../worker");
    const alteUmgebung = {
      HELMUT_RETENTION_AUTO: process.env.HELMUT_RETENTION_AUTO,
      HELMUT_RETENTION_EXECUTE: process.env.HELMUT_RETENTION_EXECUTE
    };
    const laufWorker = async (times, retention) => {
      let index = 0;
      const controller = new AbortController();
      await betreibe({
        signal: controller.signal,
        jetzt: () => times[Math.min(index, times.length - 1)],
        lauf: async () => ({}),
        pause: async () => { index += 1; if (index >= times.length) controller.abort(); },
        log: () => {},
        retention
      });
    };
    try {
      delete process.env.HELMUT_RETENTION_AUTO;
      delete process.env.HELMUT_RETENTION_EXECUTE;
      const aufrufeAus = [];
      await laufWorker([Date.UTC(2026, 11, 25, 1, 10), Date.UTC(2026, 11, 25, 1, 11)],
        async () => { aufrufeAus.push(1); return { versucht: false, grund: "auto-aus" }; });
      check("Worker: Automation default AUS (kein Aufruf)", aufrufeAus.length === 0);
      process.env.HELMUT_RETENTION_AUTO = "on";
      process.env.HELMUT_RETENTION_EXECUTE = "on";
      const naechte = [];
      const deadlines = [];
      await laufWorker([Date.UTC(2026, 11, 25, 1, 10), Date.UTC(2026, 11, 25, 1, 11),
        Date.UTC(2026, 11, 25, 6, 10)],
      async ({ jetztMs, deadlineMs }) => {
        naechte.push(jetztMs); deadlines.push(deadlineMs);
        return { versucht: true, ok: true, tag: "2026-12-25", ergebnis: { fertig: true } };
      });
      check("Worker: genau ein Lauf im Nachtfenster, kein Lauf am Morgen", naechte.length === 1,
        `Aufrufe=${naechte.length}`);
      const knapp = [];
      await laufWorker([Date.UTC(2026, 11, 25, 1, 14, 30), Date.UTC(2026, 11, 25, 1, 14, 40)],
      async ({ jetztMs, deadlineMs }) => {
        knapp.push({ jetztMs, deadlineMs });
        return { versucht: true, ok: true, tag: "2026-12-25", ergebnis: { fertig: true } };
      });
      check("Worker: Budget endet vor dem nächsten Quellen-Slot",
        knapp.length === 1 && knapp[0].deadlineMs <= Date.UTC(2026, 11, 25, 1, 15, 0) - 1000,
        JSON.stringify(knapp));
      const ende = [];
      await laufWorker([Date.UTC(2026, 11, 25, 2, 59, 30), Date.UTC(2026, 11, 25, 2, 59, 40)],
      async ({ jetztMs, deadlineMs }) => {
        ende.push({ jetztMs, deadlineMs });
        return { versucht: true, ok: true, tag: "2026-12-25", ergebnis: { fertig: true } };
      });
      check("Worker: Budget endet am Nachtfenster (04:00 Berlin)",
        ende.length === 1 && ende[0].deadlineMs <= Date.UTC(2026, 11, 25, 3, 0, 0),
        JSON.stringify(ende));
      const teil = [];
      let runde = 0;
      await laufWorker([Date.UTC(2026, 11, 25, 1, 10), Date.UTC(2026, 11, 25, 1, 11),
        Date.UTC(2026, 11, 25, 1, 12)],
      async () => {
        teil.push(1);
        runde += 1;
        return { versucht: true, ok: true, tag: "2026-12-25", ergebnis: { fertig: runde >= 2 } };
      });
      check("Worker: unfertiger Nachtlauf wird im nächsten Tick fortgesetzt", teil.length === 2,
        `Aufrufe=${teil.length}`);
    } finally {
      for (const [name, wert] of Object.entries(alteUmgebung)) {
        if (wert === undefined) delete process.env[name];
        else process.env[name] = wert;
      }
    }
  }

  {
    const jetzt = Date.UTC(2026, 11, 25, 1, 0);
    const iso = (tage) => new Date(jetzt - tage * 86400000).toISOString();
    const verlauf = {
      systemErrors: [
        { id: "se-alt", createdAt: iso(8) },
        { id: "se-frisch", createdAt: iso(2) },
        { id: "se-unbekannt" }
      ],
      processRuns: [
        { runId: "pr-alt", startedAt: iso(31), createdAt: iso(31) },
        { runId: "pr-grenze-30", startedAt: iso(30), createdAt: iso(30) },
        { runId: "pr-frisch", startedAt: iso(3), createdAt: iso(3) },
        { runId: "pr-unbekannt" }
      ],
      llmUsage: [
        { id: "kosten-364", createdAt: iso(364) },
        { id: "kosten-365", createdAt: iso(365) },
        { id: "kosten-366", createdAt: iso(366) },
        { id: "kosten-alt", createdAt: iso(400) },
        { id: "kosten-unbekannt" }
      ],
      testKostenAuftrag: { sentinel: "unveraendert" }
    };
    const plan = L.planeAuthLogs(verlauf, jetzt);
    check("Auth-Protokolle: alte Einträge erkannt, unbekannte/frische geschützt",
      plan.anzahl === 4
      && plan.systemErrors.some((e) => e.id === "se-frisch") && plan.systemErrors.some((e) => e.id === "se-unbekannt")
      && plan.processRuns.some((e) => e.runId === "pr-grenze-30")
      && plan.processRuns.some((e) => e.runId === "pr-frisch") && plan.processRuns.some((e) => e.runId === "pr-unbekannt"));
    const llmIds = plan.llmUsage.map((e) => e.id);
    check("llmUsage-Grenzen: 364/365/ohne Zeit bleiben, 366/400 werden entfernt",
      llmIds.length === 3 && ["kosten-364", "kosten-365", "kosten-unbekannt"].every((id) => llmIds.includes(id))
      && !llmIds.includes("kosten-366") && !llmIds.includes("kosten-alt"), JSON.stringify(llmIds));
    const storage = fakeStorage();
    storage.authStand.systemErrors = structuredClone(verlauf.systemErrors);
    storage.authStand.processRuns = structuredClone(verlauf.processRuns);
    storage.authStand.llmUsage = structuredClone(verlauf.llmUsage);
    storage.authStand.testKostenAuftrag = structuredClone(verlauf.testKostenAuftrag);
    const trocken = await L.fuehreAus({
      trockenlauf: true, klassen: [L.AUTH_LOG_KLASSE], jetztMs: jetzt, deps: { storage, now: () => jetzt }
    });
    check("Auth-Protokolle: Trockenlauf zählt nur und ändert nichts",
      trocken.klassen[0].kandidaten === 4 && storage.authStand.systemErrors.length === 3
      && storage.authStand.llmUsage.length === 5
      && !storage.calls.some((c) => c.typ === "auth-write"));
    const lauf = await L.fuehreAus({
      trockenlauf: false, klassen: [L.AUTH_LOG_KLASSE], jetztMs: jetzt,
      env: { HELMUT_RETENTION_EXECUTE: "on" }, deps: { storage, now: () => jetzt }
    });
    check("Auth-Protokolle: Ausführung entfernt nur alte Einträge über CAS",
      lauf.summe.geloescht === 4 && storage.authStand.systemErrors.length === 2
      && storage.authStand.processRuns.length === 3 && storage.authStand.llmUsage.length === 3
      && storage.authStand.llmUsage.every((e) => e.id !== "kosten-366" && e.id !== "kosten-alt")
      && JSON.stringify(storage.authStand.testKostenAuftrag) === JSON.stringify(verlauf.testKostenAuftrag)
      && storage.calls.some((c) => c.typ === "auth-write"
        && ["systemErrors", "processRuns", "llmUsage", "testKostenAuftrag"].every((f) => c.opts.fields.includes(f)))
      && storage.calls.filter((c) => c.typ === "auth-read").every((c) => c.opts.fields.includes("llmUsage")),
      JSON.stringify({ summe: lauf.summe, stand: storage.authStand }));
    const nochmal = await L.fuehreAus({
      trockenlauf: false, klassen: [L.AUTH_LOG_KLASSE], jetztMs: jetzt,
      env: { HELMUT_RETENTION_EXECUTE: "on" }, deps: { storage, now: () => jetzt }
    });
    check("Auth-Protokolle: Wiederholung löscht nichts mehr", nochmal.summe.geloescht === 0);
  }

  console.log(`\n${passed} Retention-Lauf-Prüfungen erfolgreich.`);
  if (process.exitCode) process.exit(process.exitCode);
})();
