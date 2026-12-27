"use strict";

// Automatischer belegter KO-Abschluss: Schalter, Nachtfenster, Batch-/Zeitgrenzen,
// fail-closed Antworten, Fehlermeldung und Worker-Verdrahtung (synthetische Mocks,
// ohne Netz/DB).

const assert = require("node:assert/strict");
const L = require("../lib/helmut/ko-abschluss-lauf");

let passed = 0;
function check(name, bedingung, detail = "") {
  if (bedingung) { passed += 1; console.log(`PASS  ${name}`); }
  else { console.error(`FAIL  ${name}${detail ? " — " + detail : ""}`); process.exitCode = 1; }
}

function antwort(vorgangIds, { trockenlauf = false } = {}) {
  return {
    trockenlauf,
    kandidaten: vorgangIds.length,
    abgeschlossen: trockenlauf ? 0 : vorgangIds.length,
    vorgaenge: vorgangIds.map((id) => ({
      vorgangId: id,
      geaenderteZeilen: trockenlauf ? 0 : 1,
      abschlussBeleg: `automatik:dip-amtlich-v1|vorgang=${id};beleg=${"a".repeat(64)};gelesen=2026-12-25T00:30:00.000Z;grund=beratungsstand:Beantwortet`,
      regel: L.REGEL
    }))
  };
}

function fakeStorage(handler) {
  const calls = [];
  return {
    calls,
    async helmutKoAutomatischAbschliessen(opts) {
      calls.push(opts);
      return handler ? handler(opts, calls.length) : antwort([], { trockenlauf: opts.trockenlauf === true });
    }
  };
}

(async () => {
  {
    check("Default AUS", !L.autoEnabled({}) && !L.autoEnabled({ HELMUT_KO_ABSCHLUSS_AUTO: "off" }));
    check("Schalter an erkannt", L.autoEnabled({ HELMUT_KO_ABSCHLUSS_AUTO: "on" })
      && L.autoEnabled({ HELMUT_KO_ABSCHLUSS_AUTO: " true " }));
  }
  {
    const env = { HELMUT_KO_ABSCHLUSS_AUTO: "on" };
    const aus = L.fenster(Date.UTC(2026, 11, 25, 0, 29), env);
    const an = L.fenster(Date.UTC(2026, 11, 25, 0, 30), env);
    const ende = L.fenster(Date.UTC(2026, 11, 25, 2, 59), env);
    const nach = L.fenster(Date.UTC(2026, 11, 25, 3, 0), env);
    const ohneFlag = L.fenster(Date.UTC(2026, 11, 25, 1, 0), {});
    check("Nachtfenster 01:30-04:00 Berlin, ohne Schalter aus",
      !aus.aktiv && an.aktiv && ende.aktiv && !nach.aktiv && !ohneFlag.aktiv
      && an.grund === "nachtfenster" && ohneFlag.grund === "auto-aus"
      && an.endeMs === Date.UTC(2026, 11, 25, 3, 0));
  }
  {
    check("Batchgroesse: Default 25, Grenzen 1..100, Ungueltiges fail closed",
      L.normalisiereMaxVorgaenge(undefined) === 25
      && L.normalisiereMaxVorgaenge(1) === 1
      && L.normalisiereMaxVorgaenge(100) === 100);
    for (const wert of [0, -1, 101, 1.5, "x", {}]) {
      assert.throws(() => L.normalisiereMaxVorgaenge(wert), /batchgroesse/);
    }
    check("Ungueltige Batchgroessen abgelehnt", true);
  }
  {
    const storage = fakeStorage((opts) => antwort(["vg-a", "vg-b"], { trockenlauf: opts.trockenlauf }));
    const r = await L.fuehreAus({ jetztMs: Date.UTC(2026, 11, 25, 0, 30), deps: { storage } });
    check("Trockenlauf ist Default und ruft RPC nur lesend",
      r.trockenlauf === true && r.dryRun === true && r.fertig === true
      && r.kandidaten === 2 && r.abgeschlossen === 0
      && storage.calls.length === 1 && storage.calls[0].trockenlauf === true
      && storage.calls[0].maxVorgaenge === 25);
  }
  {
    const storage = require("../lib/helmut/storage");
    let fehlerGroesse = null, fehlerStore = null;
    try { await storage.helmutKoAutomatischAbschliessen({ maxVorgaenge: 101 }); }
    catch (e) { fehlerGroesse = e; }
    try { await storage.helmutKoAutomatischAbschliessen({ storeId: "boese id" }); }
    catch (e) { fehlerStore = e; }
    check("Storage-Wrapper: ungueltige Batch-/Store-Parameter fail closed vor jedem RPC",
      fehlerGroesse && /max-vorgaenge/.test(fehlerGroesse.message)
      && fehlerStore && /store-ungueltig/.test(fehlerStore.message)
      && typeof storage.helmutKoAutomatischAbschliessen === "function");
  }
  {
    const keys = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "HELMUT_SUPABASE_STORE_ID",
      "HELMUT_STORAGE_BACKEND"];
    const alt = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    const altFetch = globalThis.fetch;
    Object.assign(process.env, {
      SUPABASE_URL: "https://storage.invalid", SUPABASE_SERVICE_ROLE_KEY: "test-key",
      HELMUT_SUPABASE_STORE_ID: "main", HELMUT_STORAGE_BACKEND: "supabase"
    });
    const storage = require("../lib/helmut/storage");
    try {
      const abgelehnt = [];
      for (const body of [null, "", "null"]) {
        globalThis.fetch = async () => new Response(body, { status: body === null ? 204 : 200 });
        let fehler = null;
        try { await storage.helmutKoAutomatischAbschliessen({ trockenlauf: true }); }
        catch (e) { fehler = e; }
        abgelehnt.push(Boolean(fehler && /unerwartet/.test(fehler.message)));
      }
      globalThis.fetch = async () => new Response("[]", { status: 200 });
      const leer = await storage.helmutKoAutomatischAbschliessen({ trockenlauf: true });
      check("Storage-Wrapper: HTTP 204/leer/JSON-null abgelehnt, [] bleibt gueltiges Leerresultat",
        abgelehnt.every(Boolean) && Array.isArray(leer.vorgaenge) && leer.vorgaenge.length === 0
        && leer.kandidaten === 0 && leer.trockenlauf === true, JSON.stringify(abgelehnt));
    } finally {
      globalThis.fetch = altFetch;
      for (const k of keys) {
        if (alt[k] === undefined) delete process.env[k];
        else process.env[k] = alt[k];
      }
    }
  }
  {
    const storage = fakeStorage(() => antwort(["vg-a"]));
    const r = await L.fuehreAus({ trockenlauf: false, deps: { storage }, env: {} });
    check("Ausfuehren ohne Schalter wird uebersprungen (kein RPC)",
      r.skipped === true && r.reason === "disabled" && storage.calls.length === 0);
  }
  {
    const storage = fakeStorage((opts, n) => opts.trockenlauf
      ? antwort(["vg-a"], { trockenlauf: true })
      : n === 1 ? antwort(["vg-a", "vg-b"], { trockenlauf: false })
        : antwort(["vg-c"], { trockenlauf: false }));
    const r = await L.fuehreAus({
      trockenlauf: false, maxVorgaenge: 2, jetztMs: Date.UTC(2026, 11, 25, 0, 30),
      deps: { storage, now: () => Date.UTC(2026, 11, 25, 0, 31) },
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" }
    });
    check("Batchgrenze je Aufruf, Fortsetzung bis zur Teilmenge, keine Doppel-IDs",
      r.fertig === true && r.batches === 2 && r.kandidaten === 3 && r.abgeschlossen === 3
      && storage.calls.length === 2 && storage.calls.every((c) => c.maxVorgaenge === 2)
      && new Set(r.vorgaenge.map((v) => v.vorgangId)).size === 3);
  }
  {
    let n = 0;
    const storage = fakeStorage((opts) => {
      n += 1;
      return antwort([`vg-${n}`], { trockenlauf: opts.trockenlauf });
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxVorgaenge: 1, jetztMs: Date.UTC(2026, 11, 25, 0, 30),
      deps: { storage, now: () => Date.UTC(2026, 11, 25, 0, 31) },
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" }
    });
    check("Harte Batchobergrenze je Lauf (4) und ehrliches fertig:false",
      r.fertig === false && r.batches === L.MAX_BATCHES_JE_LAUF
      && storage.calls.length === L.MAX_BATCHES_JE_LAUF && r.abgeschlossen === L.MAX_BATCHES_JE_LAUF
      && /zeit-oder-batchgrenze/.test(r.grund || ""));
  }
  {
    let clock = Date.UTC(2026, 11, 25, 0, 30);
    const storage = fakeStorage((opts) => {
      clock += 600;
      return antwort(["vg-a"], { trockenlauf: opts.trockenlauf });
    });
    const r = await L.fuehreAus({
      trockenlauf: false, maxVorgaenge: 1, jetztMs: clock, deadlineMs: clock + 500,
      deps: { storage, now: () => clock },
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" }
    });
    check("Zeitbudget beendet Lauf als Teil-Stopp ohne falsches fertig",
      r.fertig === false && r.abgeschlossen === 1 && /zeit-oder-batchgrenze/.test(r.grund || ""));
  }
  {
    const storage = fakeStorage(() => {
      throw Error("Supabase storage timed out after 100ms: /rest/v1/rpc/helmut_ko_automatisch_abschliessen");
    });
    const jetzt = Date.UTC(2026, 11, 25, 0, 30);
    const r = await L.fuehreAus({
      trockenlauf: false, jetztMs: jetzt, deadlineMs: jetzt + 300,
      deps: { storage, now: () => jetzt + 100 },
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" }
    });
    check("Nachweislicher Budget-Timeout ist Teil-Stopp",
      r.fertig === false && r.abgeschlossen === 0 && /zeit-oder-batchgrenze/.test(r.grund || ""));
  }
  {
    const storage = fakeStorage(() => { throw Error("duplicate key value violates unique constraint"); });
    let fehler = null;
    try {
      await L.fuehreAus({
        trockenlauf: false, deps: { storage }, env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" }
      });
    } catch (e) { fehler = e; }
    check("Echte SQL-/Constraint-Fehler werden geworfen (kein stiller Erfolg)",
      fehler && /duplicate key/.test(fehler.message));
  }
  {
    const kaputt = fakeStorage(() => ({
      trockenlauf: false, kandidaten: 2, abgeschlossen: 1,
      vorgaenge: [{ vorgangId: "vg-a", geaenderteZeilen: 1,
        abschlussBeleg: "automatik:dip-amtlich-v1|vorgang=vg-a;beleg=" + "a".repeat(64),
        regel: L.REGEL }]
    }));
    let fehler = null;
    try {
      await L.fuehreAus({ trockenlauf: false, deps: { storage: kaputt }, env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" } });
    } catch (e) { fehler = e; }
    check("Unerwartete RPC-Antwort bricht fail closed ab", fehler && /unerwartet/.test(fehler.message));
  }
  {
    const storage = fakeStorage(() => antwort(["vg-a"], { trockenlauf: false }));
    const r = await L.autoLauf({ jetztMs: Date.UTC(2026, 11, 25, 0, 30), env: {}, deps: { storage } });
    check("autoLauf: Default AUS, kein RPC-Aufruf",
      r.versucht === false && r.grund === "auto-aus" && storage.calls.length === 0);
  }
  {
    const storage = fakeStorage(() => antwort(["vg-a"], { trockenlauf: false }));
    const r = await L.autoLauf({
      jetztMs: Date.UTC(2026, 11, 25, 12, 0), env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" }, deps: { storage }
    });
    check("autoLauf: ausserhalb Nachtfenster kein RPC-Aufruf",
      r.versucht === false && /ausserhalb/.test(r.grund || "") && storage.calls.length === 0);
  }
  {
    const storage = fakeStorage((opts) => antwort(["vg-a"], { trockenlauf: opts.trockenlauf }));
    const logs = [];
    const r = await L.autoLauf({
      jetztMs: Date.UTC(2026, 11, 25, 0, 30),
      deadlineMs: Date.UTC(2026, 11, 25, 0, 30) + 60000,
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" },
      deps: { storage, now: () => Date.UTC(2026, 11, 25, 0, 30) },
      log: (zeile) => logs.push(JSON.parse(zeile))
    });
    check("autoLauf: fuehrt im Nachtfenster aus und protokolliert sicher",
      r.versucht === true && r.ok === true && r.tag === "2026-12-25"
      && storage.calls.length === 1 && storage.calls[0].trockenlauf === false
      && logs.length === 1 && logs[0].ereignis === "ko-abschluss"
      && logs[0].abgeschlossen === 1 && logs[0].regel === L.REGEL);
  }
  {
    const storage = fakeStorage(() => { throw Error("boom mit geheimem text"); });
    const fehler = [];
    const logs = [];
    const r = await L.autoLauf({
      jetztMs: Date.UTC(2026, 11, 25, 0, 30),
      deadlineMs: Date.UTC(2026, 11, 25, 0, 30) + 60000,
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" },
      deps: { storage, now: () => Date.UTC(2026, 11, 25, 0, 30),
        recordSystemError: async (wert) => { fehler.push(wert); } },
      log: (zeile) => logs.push(JSON.parse(zeile))
    });
    check("autoLauf: Fehler wird sicher gemeldet, ohne Inhalt/Stack im Log",
      r.versucht === true && r.ok === false && r.tag === "2026-12-25"
      && fehler.length === 1 && fehler[0].path === "worker/ko-abschluss"
      && /^ko-abschluss-fehlgeschlagen:[A-Za-z0-9-]+$/.test(fehler[0].message)
      && logs.length === 2 && logs[0].ereignis === "ko-abschluss-fehler"
      && logs[0].gemeldet === false && logs[1].gemeldet === true
      && !JSON.stringify(logs).includes("geheim"));
  }
  {
    const storage = fakeStorage(() => { throw Error("sperrzeitlimit"); });
    const jetzt = Date.UTC(2026, 11, 25, 0, 30);
    let uhr = jetzt, recorderAufrufe = 0;
    const logs = [];
    const beginn = Date.now();
    const r = await L.autoLauf({
      jetztMs: jetzt, deadlineMs: jetzt + 40,
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" },
      deps: { storage, now: () => uhr,
        recordSystemError: () => { recorderAufrufe += 1; return new Promise(() => {}); } },
      log: (zeile) => logs.push(JSON.parse(zeile))
    });
    check("autoLauf: Fehler sofort geloggt, persistente Meldung nur bis Restbudget",
      r.versucht === true && r.ok === false
      && r.meldung.systemError.ok === false && r.meldung.systemError.fehlerklasse === "zeitbudget"
      && recorderAufrufe === 1 && logs.length === 1 && logs[0].gemeldet === false
      && logs[0].ereignis === "ko-abschluss-fehler" && Date.now() - beginn < 1000);
  }
  {
    const storage = fakeStorage(() => { uhr += 500; throw Error("sperrzeitlimit"); });
    const jetzt = Date.UTC(2026, 11, 25, 0, 30);
    let uhr = jetzt, recorderAufrufe = 0;
    const logs = [];
    const r = await L.autoLauf({
      jetztMs: jetzt, deadlineMs: jetzt + 40,
      env: { HELMUT_KO_ABSCHLUSS_AUTO: "on" },
      deps: { storage, now: () => uhr,
        recordSystemError: async () => { recorderAufrufe += 1; } },
      log: (zeile) => logs.push(JSON.parse(zeile))
    });
    check("autoLauf: erschoepftes Budget startet keine persistente Meldung",
      r.versucht === true && r.ok === false && recorderAufrufe === 0
      && r.meldung.systemError.ok === false && r.meldung.systemError.fehlerklasse === "zeitbudget"
      && logs.length === 1 && logs[0].ereignis === "ko-abschluss-fehler" && logs[0].gemeldet === false);
  }
  {
    const alte = process.env.HELMUT_KO_ABSCHLUSS_AUTO;
    delete process.env.HELMUT_KO_ABSCHLUSS_AUTO;
    try {
      const { betreibe } = require("../worker");
      const laufWorker = async (times, koAbschluss, pauseFn) => {
        let index = 0;
        const controller = new AbortController();
        await betreibe({
          signal: controller.signal,
          jetzt: () => times[Math.min(index, times.length - 1)],
          lauf: async () => ({}),
          pause: pauseFn || (async () => { index += 1; if (index >= times.length) controller.abort(); }),
          log: () => {},
          retention: async () => ({ versucht: false }),
          koAbschluss
        });
      };
      let aufrufe = 0;
      await laufWorker([Date.UTC(2026, 11, 25, 0, 40), Date.UTC(2026, 11, 25, 0, 41)],
        async () => { aufrufe += 1; return { versucht: false, grund: "auto-aus" }; });
      check("Worker: KO-Abschluss default AUS (kein Aufruf)", aufrufe === 0);

      process.env.HELMUT_KO_ABSCHLUSS_AUTO = "on";
      const naechte = [];
      await laufWorker([Date.UTC(2026, 11, 25, 0, 40), Date.UTC(2026, 11, 25, 0, 41),
        Date.UTC(2026, 11, 25, 6, 10)],
      async ({ jetztMs, deadlineMs }) => {
        naechte.push({ jetztMs, deadlineMs });
        return { versucht: true, ok: true, tag: "2026-12-25", ergebnis: { fertig: true } };
      });
      check("Worker: genau ein Lauf im Nachtfenster, kein Lauf am Morgen",
        naechte.length === 1 && naechte[0].deadlineMs <= Date.UTC(2026, 11, 25, 0, 45, 0) - 1000);

      const teile = [];
      let index = 0;
      const controller = new AbortController();
      await betreibe({
        signal: controller.signal,
        jetzt: () => Date.UTC(2026, 11, 25, 0, 40),
        lauf: async () => ({}),
        pause: async () => { index += 1; if (index >= 3) controller.abort(); },
        log: () => {},
        retention: async () => ({ versucht: false }),
        koAbschluss: async () => {
          teile.push(index);
          return { versucht: true, ok: true, tag: "2026-12-25", ergebnis: { fertig: false } };
        }
      });
      check("Worker: unfertiger Lauf wird im selben Nachtfenster fortgesetzt",
        teile.length >= 2, `Aufrufe=${teile.length}`);
    } finally {
      if (alte === undefined) delete process.env.HELMUT_KO_ABSCHLUSS_AUTO;
      else process.env.HELMUT_KO_ABSCHLUSS_AUTO = alte;
    }
  }
  console.log(`\nPASS ${passed}  FAIL ${process.exitCode ? 1 : 0}`);
})();
