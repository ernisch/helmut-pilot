"use strict";
// Echter lokaler Server und echte Automatikentscheidung, nur die Ablage/Arbeit ersetzt.
const assert = require("node:assert/strict"), http = require("node:http"), crypto = require("node:crypto");
Object.assign(process.env, { HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on",
  HELMUT_JOB_DISPATCH_MODE: "off", HELMUT_KLASSEN_GRENZEN: "on", HELMUT_QUELLEN_FENSTER_TAG: "8",
  HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16", CRON_SECRET: "lokale-automatik",
  SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "lokale-claim-attrappe",
  HELMUT_SOURCE_MODE: "off", HELMUT_OFFLINE_TEST: "1" });
const storage = require("../lib/helmut/storage"), pipeline = require("../lib/helmut/scalable-pipeline");
const handler = require("../server");
let now = Date.parse("2026-11-11T03:00:00Z"), leaseBis = 0, workers = 0, plans = 0, reservierungen = 0, fail = false, fertig = false, readsFail = false;
let counts = new Map(), runs = new Map(), zeitrest = false, workerUnbekannt = false, stapelrest = null, claimUnbekannt = false;
let claimProbe = null, patchAufrufe = 0;
const arbeitsmarker = new Map();
let arbeitsaufnahmeBlockiert = false;
const restore = [];
function replace(obj, key, fn) { const old = obj[key]; restore.push(() => obj[key] = old); obj[key] = fn; }
let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log("PASS " + name); }
function reset() {
  now = Date.parse("2026-11-11T03:00:00Z");
  leaseBis = workers = plans = reservierungen = patchAufrufe = 0;
  fail = fertig = readsFail = zeitrest = workerUnbekannt = claimUnbekannt = false;
  stapelrest = claimProbe = null;
  counts = new Map();
  runs = new Map();
  arbeitsmarker.clear();
  arbeitsaufnahmeBlockiert = false;
}
async function main() {
  replace(Date, "now", () => now);
  replace(globalThis, "fetch", async () => assert.fail("kein externer Fachaufruf"));
  replace(require("../lib/helmut/tenant-context"), "resolveActiveTenant", async () => assert.fail("kein Profilread vor Zulassung"));
  replace(require("../lib/helmut/worker-betrieb"), "readiness", async () => ({ bereit: true }));
  replace(pipeline, "klassenAdapter", () => ({ belege: async (_, o) => {
    if (leaseBis > now) return { erlaubt: false }; leaseBis = now + o.ttlMs; return { erlaubt: true, slot: "local" };
  }, gebeFrei: async () => { leaseBis = 0; } }));
  const anbieterReserviere = storage.anbieterReserviere;
  replace(storage, "anbieterReserviere", async o => {
    reservierungen++; const n = counts.get(o.schluessel) || 0;
    if (n + o.menge > o.grenzeTag) return { verfuegbar: true, erlaubt: false, grund: "tagesgrenze" };
    counts.set(o.schluessel, n + o.menge); return { verfuegbar: true, erlaubt: true };
  });
  replace(storage, "listProcessRunsRelational", async o => [...runs.values()].filter(r => r.process === o.process));
  const schreibeQuittung = storage.schreibeWarteschlangenLaufquittung;
  const setzePlanungFort = pipeline.setzePlanungFort;
  replace(storage, "schreibeWarteschlangenLaufquittung", async r => {
    runs.set(r.runId, { ...r, finishedAt: r.finishedAt ? new Date(now).toISOString() : null }); return { ok: true };
  });
  replace(storage, "supabaseRequest", async (url, o) => {
    if (url === "/rest/v1/rpc/helmut_betriebsarbeit_beginne") {
      assert.equal(o.method, "POST");
      const { p_weg } = JSON.parse(o.body);
      assert.ok(["legacy-cron", "quellenworker"].includes(p_weg));
      if (arbeitsaufnahmeBlockiert) return [];
      const kennung = crypto.randomUUID(), token = crypto.randomUUID();
      arbeitsmarker.set(kennung, { p_weg, token });
      return [{ kennung, token }];
    }
    if (url === "/rest/v1/rpc/helmut_betriebsarbeit_beende") {
      assert.equal(o.method, "POST");
      const { p_weg, p_kennung, p_token } = JSON.parse(o.body);
      assert.deepEqual(arbeitsmarker.get(p_kennung), { p_weg, token: p_token });
      return arbeitsmarker.delete(p_kennung);
    }
    assert.equal(o, undefined); if (readsFail) throw Error("Leseausfall");
    if (url.startsWith("/rest/v1/helmut_anbieter_fenster?")) {
      return [...counts].filter(([k]) => k === "quellenarbeit|fenster" || k.startsWith("quellenarbeit|slot|"))
        .map(([schluessel, verbraucht]) => ({ schluessel, verbraucht }));
    }
    if (url.startsWith("/rest/v1/helmut_jobs?")) {
      const offeneAuftraege = url.includes("status=in.(wartend,laeuft)") || url.includes("select=id,attempts,max_attempts");
      return (stapelrest === "bestaetigt" || claimProbe === "knapp") && offeneAuftraege
        ? [{ id: "synthetischer-abruf", attempts: 0, max_attempts: 5 }] : [];
    }
    assert.ok(url.startsWith("/rest/v1/helmut_store?"), url);
    if (!fertig || url.includes("zustand=eq.offen") && !zeitrest) return [];
    const data = { version: 1, tag: "2026-11-11", cursor: 0,
      auftraege: zeitrest ? [{ idempotencyKey: "synthetischer-planrest" }] : [], tagesplan: null, zustand: zeitrest ? "offen" : "fertig" };
    data.manifestHash = crypto.createHash("sha256").update(JSON.stringify([data.tag, data.auftraege, null])).digest("hex");
    return [{ id: "main-quellenplan-2026-11-11", data }];
  });
  replace(pipeline, "setzePlanungFort", async () => { plans++; fertig = true; return {
    ok: !fail && !zeitrest, neuGeplant: plans === 1, ausstehend: fail || zeitrest ? 1 : 0, geplant: 0, neu: zeitrest ? 1 : 0,
    grund: fail ? "planung-einreihung-nicht-bestaetigt" : zeitrest ? "planung-zeitbudget" : null, tagesplan: { plaetze: 1 } }; });
  replace(pipeline, "wiedervorlage", async () => ({ wiedervorgelegt: 0 }));
  const arbeite = pipeline.arbeite;
  replace(pipeline, "arbeite", async o => {
    const content = o.types?.includes("document_understanding"); if (content) workers++;
    if (content && claimProbe && plans === 1) {
      const deadlineMs = now + (claimProbe === "knapp" ? 6050 : 8000);
      return arbeite({ ...o, stapel: 1, deps: { ...o.deps,
        claim: args => storage.jobQueueClaimPlanfenster({ ...args, deadlineMs, fensterTag: "2026-11-11",
          rpc: async () => { now += 2000; return []; },
          request: async (_, opts) => {
            if (opts.method !== "PATCH") {
              now += 4000;
              return [{ id: "synthetische-analyse", job_type: "document_understanding", attempts: 0, max_attempts: 5,
                status: "wartend", priority: 40, tenant_id: null, freshness_window: "2026-11-11T16Z",
                last_seen_window: null, quellen_prioritaet_tag: null, payload: { dokumentIds: ["rd-synthetisch"] },
                due_at: "2026-11-11T00:00:00.000Z", created_at: "2026-11-11T00:00:00.000Z" }];
            }
            patchAufrufe++;
            const antwortMs = claimProbe === "knapp" ? 100 : 2100;
            now += Math.min(antwortMs, opts.timeoutMs);
            if (antwortMs > opts.timeoutMs) throw Error("synthetischer-patch-timeout");
            assert.fail("Kein bestätigter PATCH in diesen Fällen");
          } }),
        handler: { document_understanding: async () => assert.fail("Kein Auftrag wurde bestätigt") }
      } });
    }
    const bilanz = { verfuegbar: true, erledigt: 0, reserviert: 0, wiederholt: 0, zurueckgestellt: 0, stapelrestZurueckgegeben: 0,
      endgueltigFehlgeschlagen: 0, leaseVerloren: 0,
      nichtUebernommen: content && workerUnbekannt ? 1 : 0, zurueckstellungNichtVerfuegbar: 0, stapelrestNichtZurueckgegeben: 0 };
    if (content && claimUnbekannt) Object.assign(bilanz, { verfuegbar: false, reserviert: 1, erledigt: 1,
      claimAusgangUnbestaetigt: 1, grund: "claim-ausgang-unbestaetigt" });
    if (content && stapelrest && plans === 1) {
      const bestaetigt = stapelrest === "bestaetigt";
      Object.assign(bilanz, { reserviert: 277, erledigt: 15, wiederholt: 3, zurueckgestellt: 257,
        endgueltigFehlgeschlagen: 1, stapelrestZurueckgegeben: bestaetigt ? 1 : 0,
        stapelrestNichtZurueckgegeben: bestaetigt ? 0 : 1 });
    }
    return bilanz;
  });
  replace(require("../lib/helmut/quellenarchitektur/cron-abdeckung"), "runQuellenCronMitAbdeckung", async fn => fn());
  const server = http.createServer(handler);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const request = () => new Promise((resolve, reject) => {
    http.get({ hostname: "127.0.0.1", port: server.address().port, path: "/api/cron/crawl?arbeitsfenster=1",
      headers: { authorization: "Bearer lokale-automatik" } }, res => {
      let body = ""; res.on("data", b => body += b); res.on("end", () => { assert.equal(res.statusCode, 200); resolve(JSON.parse(body)); });
    }).on("error", reject);
  });
  try {
    await check("echte Route startet einmal; sieben leere Folgetermine reservieren und quittieren nichts", async () => {
      assert.equal((await request()).ok, true);
      const ersteQuittungen = structuredClone([...runs]);
      assert.equal(ersteQuittungen.length, 1);
      assert.equal(ersteQuittungen[0][1].status, "success");
      for (let i = 0; i < 7; i++) {
        now += 15 * 60000;
        assert.equal((await request()).grund, "automatik-erledigt");
        assert.deepEqual([...runs], ersteQuittungen, "Kein neuer Prozessbeleg im Leerlauf");
        assert.equal(leaseBis, 0, "Das übersprungene Fenster gibt die Lease frei");
      }
      assert.equal(plans, 1); assert.equal(workers, 1); assert.equal(reservierungen, 3);
    });
    await check("echter Planungsfehler stoppt Folgefenster ohne Zaehlerreset oder Wiederplanung", async () => {
      reset(); fail = true; assert.equal((await request()).ok, false);
      for (let i = 0; i < 7; i++) { now += 15 * 60000; assert.equal((await request()).grund, "automatik-startfehler"); }
      assert.equal(plans, 1); assert.equal(counts.get("quellenarbeit|fenster"), 1); assert.equal(reservierungen, 3);
    });
    await check("Ausfall des Bedarfslesers stoppt echte Route vor Reserve/Planung/Worker", async () => {
      reset(); readsFail = true; assert.equal((await request()).grund, "automatik-unbekannt");
      assert.equal(plans + workers + reservierungen, 0);
    });
    await check("echter Quittungsschreiber: fortsetzbarer Zeitrest darf weiterlaufen", async () => {
      reset(); zeitrest = true; await request();
      const r = [...runs.values()][0];
      assert.equal(r.status, "partial"); assert.equal(r.reason, "planung-zeitbudget-fortsetzbar");
      now += 15 * 60000; await request(); assert.equal(plans, 2);
    });
    await check("Zeitrest mit unbekanntem Workerabschluss wird nicht als fortsetzbar quittiert", async () => {
      reset(); zeitrest = workerUnbekannt = true; await request();
      assert.equal([...runs.values()][0].status, "failed");
      now += 15 * 60000; assert.equal((await request()).grund, "automatik-startfehler"); assert.equal(plans, 1);
    });
    await check("bestaetigter Stapelrest schliesst die Teilbilanz und laesst faellige Arbeit fortsetzen", async () => {
      reset(); stapelrest = "bestaetigt"; await request();
      const r = [...runs.values()][0];
      assert.equal(r.status, "partial");
      assert.equal(r.fehlerklasse, "auftraege-endgueltig-fehlgeschlagen");
      assert.equal(r.zielmenge, 277);
      assert.equal(r.deferred, 258);
      assert.equal(r.processed + r.deferred + r.fehlgeschlagen + r.wiederholt, r.zielmenge);
      now += 15 * 60000; await request();
      assert.equal(plans, 2);
      assert.equal(counts.get("quellenarbeit|fenster"), 2);
    });
    await check("unbestaetigter Stapelrest bleibt ausserhalb der Vertagungen und sperrt den Folgestart", async () => {
      reset(); stapelrest = "unbestaetigt"; await request();
      assert.equal([...runs.values()][0].deferred, 257);
      now += 15 * 60000;
      assert.equal((await request()).grund, "automatik-startfehler");
      assert.equal(plans, 1);
      assert.equal(counts.get("quellenarbeit|fenster"), 1);
    });
    await check("unklarer Teilclaim quittiert bestätigte Arbeit ohne Erfolgsmeldung", async () => {
      reset(); claimUnbekannt = true;
      assert.equal((await request()).ok, false);
      const r = [...runs.values()][0];
      assert.equal(r.status, "partial");
      assert.equal(r.fehlerklasse, "claim-ausgang-unbestaetigt");
      assert.equal(r.reason, "claim-ausgang-unbestaetigt");
      assert.equal(r.zielmenge, 1);
      assert.equal(r.processed, 1);
    });
    await check("50 ms Claim-Rest lassen das Folgefenster zu, ein echter PATCH-Timeout sperrt es", async () => {
      for (const [probe, status, patches] of [["knapp", "success", 0], ["timeout", "partial", 1]]) {
        reset(); claimProbe = probe;
        await request();
        const quittung = [...runs.values()][0];
        now = Date.parse("2026-11-11T03:15:00Z");
        const folge = await request();
        assert.equal(quittung.status, status, JSON.stringify({ probe, reason: quittung.reason, folge: folge.grund }));
        assert.equal(patchAufrufe, patches);
        if (probe === "knapp") {
          assert.equal(folge.ok, true);
          assert.equal(plans, 2);
        } else {
          assert.equal(quittung.reason, "claim-ausgang-unbestaetigt");
          assert.equal(folge.grund, "automatik-startfehler");
          assert.equal(plans, 1);
        }
      }
    });
    const { quellenlauf } = require("../worker");
    const { relationalRowToProcessRun } = require("../lib/helmut/blob-relational");
    const utcTag = ms => new Date(ms).toISOString().slice(0, 10);
    let kontenNachUtc, alteKontenUnlesbar;
    const kontenAm = tag => {
      if (!kontenNachUtc.has(tag)) kontenNachUtc.set(tag, new Map());
      return kontenNachUtc.get(tag);
    };
    replace(storage, "anbieterReserviere", anbieterReserviere);
    let katalog, fehlerBeiAbschluss, manifest, manifestWrites, enqueues, katalogReads, nebenarbeit, manifestOffen;
    const aktivesProfil = { id: "synthetisch-katalog", parliamentType: "Bundestag", profileActive: true };
    const rss = { id: "rp-bundesregierung", legacy_source_id: "bundesregierung",
      name: "Synthetische Bundesquelle", url: "https://www.bundesregierung.de/rss",
      method: "rss", status: "healthy", activation_mode: "always_on", priority: 100, is_critical: true };
    Object.assign(process.env, { HELMUT_SOURCE_MODE: "on", HELMUT_CRAWL_EXECUTOR: "hetzner",
      HELMUT_EXEC_LOCATION: "hetzner-de", HELMUT_STORAGE_BACKEND: "supabase", HELMUT_DIP_PRIMARY: "off" });
    replace(storage, "listFullProfiles", async () => [aktivesProfil]);
    replace(storage, "schreibeWarteschlangenLaufquittung", async r => {
      if (fehlerBeiAbschluss && r.finishedAt) return { ok: false };
      return schreibeQuittung({ ...r, finishedAt: r.finishedAt ? new Date(now).toISOString() : null }, {
        bereit: true, insertRelational: async zeile => runs.set(r.runId, relationalRowToProcessRun(zeile))
      });
    });
    const restLesen = storage.supabaseRequest;
    replace(storage, "supabaseRequest", async (weg, opts) => {
      if (weg.startsWith("/rest/v1/helmut_anbieter_fenster?")) {
        assert.equal(opts, undefined);
        const q = new URL(weg, "http://127.0.0.1:9").searchParams;
        const tag = /^eq\.(\d{4}-\d{2}-\d{2})T00:00:00Z$/.exec(q.get("fenster_start"))?.[1];
        assert.ok(tag);
        if (alteKontenUnlesbar && tag !== utcTag(now)) throw Error("synthetischer Leseausfall am alten UTC-Tag");
        const filter = q.get("schluessel");
        const keys = filter?.replace(/^in\.\(|\)$/g, "").split(",");
        return [...kontenAm(tag)].filter(([k]) => keys ? keys.includes(k)
          : k === "quellenarbeit|fenster" || k.startsWith("quellenarbeit|slot|"))
          .map(([schluessel, verbraucht]) => ({ schluessel, verbraucht }));
      }
      if (weg.startsWith("/rest/v1/helmut_store?")) {
        if (opts?.method === "POST") {
          manifestWrites++;
          if (!manifestOffen) manifest = JSON.parse(opts.body);
          return [];
        }
        return manifest && weg.includes("id=eq." + manifest.id) ? [structuredClone(manifest)] : [];
      }
      if (weg === "/rest/v1/rpc/helmut_quellenplan_cursor_cas") {
        const { p_id, p_expected, p_next_cursor } = JSON.parse(opts.body);
        assert.equal(p_id, manifest.id);
        assert.deepEqual(JSON.parse(p_expected), manifest.data);
        manifest.data.cursor = p_next_cursor;
        if (p_next_cursor === manifest.data.auftraege.length) manifest.data.zustand = "fertig";
        return true;
      }
      return restLesen(weg, opts);
    });
    replace(globalThis, "fetch", async (url, opts) => {
      assert.equal(new URL(url).origin, "http://127.0.0.1:9");
      const weg = new URL(url).pathname;
      if (weg === "/rest/v1/rpc/helmut_anbieter_reserviere") {
        assert.equal(opts.method, "POST");
        const { p_schluessel, p_menge, p_grenze_tag, p_grenze_minute } = JSON.parse(opts.body);
        assert.equal(p_grenze_minute, 0);
        const konten = kontenAm(utcTag(now)), vor = konten.get(p_schluessel) || 0;
        reservierungen++;
        if (vor + p_menge > p_grenze_tag) return Response.json([{ erlaubt: false, grund: "tagesgrenze" }]);
        konten.set(p_schluessel, vor + p_menge);
        return Response.json([{ erlaubt: true }]);
      }
      assert.equal(opts?.method ?? "GET", "GET");
      if (weg === "/rest/v1/source_packages" && katalog === "503+Abort")
        throw new DOMException("synthetische Frist", "AbortError");
      if (weg === "/rest/v1/retrieval_paths") {
        katalogReads++;
        if (katalog === "503+Abort") return Response.json({}, { status: 503 });
        if (katalog === "frist") { now += 60001; return Response.json({}, { status: 503 }); }
        if (Number.isInteger(katalog)) return Response.json({}, { status: katalog });
        if (katalog === "abort") throw new DOMException("synthetische Frist", "AbortError");
        return Response.json(katalog === "leer" ? [] : katalog === "ungültig" ? { ungültig: true } :
          katalog === "gesperrt" ? [{ ...rss, status: "paused" }, { ...rss, id: "rp-manuell", activation_mode: "manual" }] : [rss]);
      }
      assert.ok(["/rest/v1/publishers", "/rest/v1/source_packages", "/rest/v1/package_paths",
        "/rest/v1/geographies", "/rest/v1/helmut_store"].includes(weg), weg);
      return Response.json([]);
    });
    replace(pipeline, "setzePlanungFort", async o => {
      plans++;
      return setzePlanungFort({ ...o, deps: { enqueue: async job => {
        enqueues.push(job.idempotencyKey);
        return { verfuegbar: true, neu: true };
      } } });
    });
    replace(pipeline, "betriebsstatus", async () => ({ zustand: "synthetisch" }));
    replace(pipeline, "wiedervorlageBelegt", async () => { nebenarbeit++; return { verfuegbar: true }; });
    replace(require("../lib/helmut/paket-nachzug"), "nachziehen", async () => { nebenarbeit++; return {}; });
    replace(require("../lib/helmut/originaltexte"), "nachlesen", async () => { nebenarbeit++; return {}; });
    const starteTag = (antwort, zeit = "2026-12-27T23:00:00Z") => {
      reset(); now = Date.parse(zeit); katalog = antwort;
      manifest = null; manifestWrites = katalogReads = nebenarbeit = 0; enqueues = [];
      fehlerBeiAbschluss = manifestOffen = alteKontenUnlesbar = false;
      kontenNachUtc = new Map();
    };
    const naechsterSlot = () => { now += 15 * 60000; };
    const ersterFehler = async () => {
      const result = await quellenlauf();
      assert.equal(result.ok, false);
      const quittung = [...runs.values()].at(-1);
      assert.equal(quittung.status, "failed");
      assert.equal(quittung.fehlerklasse, "planung-fehlgeschlagen");
      assert.equal(manifestWrites, 0);
      assert.deepEqual(enqueues, []);
      return quittung;
    };

    await check("Fehlende Aufnahmequittung sperrt Hetzner-Worker vor Planung und Abruf", async () => {
      starteTag("gültig");
      arbeitsaufnahmeBlockiert = true;
      await assert.rejects(quellenlauf(), { code: "betriebsarbeit-nicht-begonnen" });
      assert.equal(plans + workers + reservierungen + katalogReads, 0);
    });

    await check("Hetzner-Katalog-503: reguläres Folgefenster erholt sich über die gespeicherte Fehlquittung", async () => {
      starteTag(503);
      const quittung = await ersterFehler();
      katalog = "gültig";
      assert.equal((await quellenlauf()).grund, "arbeitsfenster-belegt-oder-unbekannt", "Die Lease bleibt im selben Slot aktiv");
      assert.equal((await require("../lib/helmut/quellen-automatik").pruefe({ ganztags: true })).grund,
        "automatik-startfehler", "Auch das Fachgate würde denselben Slot sperren");
      assert.equal(katalogReads, 1);
      naechsterSlot();
      const folge = await quellenlauf();
      assert.equal(folge.ok, true, JSON.stringify({ ersteQuittung: quittung.reason, folge: folge.grund }));
      assert.equal(quittung.reason, "quellenplan-abrufwege-http-503");
      assert.equal(quittung.zielmenge, 0);
      assert.equal(quittung.neuGeplant, 0);
      assert.equal(arbeitsmarker.size, 0, "Bestätigte Endquittungen und Nichtstarts lösen ihre Marker");
      assert.equal(manifestWrites, 1);
      assert.equal(manifest.data.zustand, "fertig");
      assert.ok(enqueues.length > 0);
      assert.equal(new Set(enqueues).size, enqueues.length);
      naechsterSlot();
      assert.equal((await quellenlauf()).grund, "automatik-erledigt");
      assert.equal(manifestWrites, 1);
      assert.equal(katalogReads, 2);
    });
    await check("Zweiter Katalog-503 erschöpft den Bogen auch beim UTC-Tageswechsel", async () => {
      starteTag(503, "2026-12-27T23:45:00Z");
      const erster = await ersterFehler();
      assert.equal(erster.reason, "quellenplan-abrufwege-http-503");
      assert.equal(nebenarbeit, 0);
      naechsterSlot(); // Neue UTC-Reservierungszeilen, gleicher Berliner Betriebstag.
      const zweiter = await quellenlauf();
      assert.equal(zweiter.lauftelemetrie.ende, true);
      assert.equal([...runs.values()][1].reason, erster.reason);
      assert.equal(nebenarbeit, 0);
      assert.equal(workers, 0);
      assert.equal(manifestWrites, 0);
      assert.deepEqual(enqueues, []);
      katalog = "gültig"; naechsterSlot();
      assert.equal((await quellenlauf()).grund, "automatik-startfehler");
      assert.equal(katalogReads, 2);
      assert.equal(reservierungen, 6);
    });
    await check("Neustart ohne bestätigte Endquittung bleibt auch im nächsten Slot gesperrt", async () => {
      starteTag(503); fehlerBeiAbschluss = true;
      const result = await quellenlauf();
      assert.equal(result.lauftelemetrie.ende, false);
      assert.equal([...runs.values()][0].status, "running");
      assert.equal(arbeitsmarker.size, 1, "Unbestätigtes Ende hält den ursprünglichen Marker");
      assert.equal(nebenarbeit, 0);
      fehlerBeiAbschluss = false; katalog = "gültig"; naechsterSlot();
      assert.equal((await quellenlauf()).grund, "automatik-unbekannt");
      assert.equal(arbeitsmarker.size, 1, "Der belegte Nichtstart im Folgeslot löst nur seinen eigenen Marker");
      assert.equal(katalogReads, 1);
      assert.equal(manifestWrites, 0);
      assert.deepEqual(enqueues, []);
    });
    await check("Leere, ungültige, gesperrte Daten, 403 und Fristen bleiben harte Planfehler", async () => {
      for (const antwort of ["leer", "ungültig", "gesperrt", 403, "abort", "503+Abort", "frist"]) {
        starteTag(antwort);
        const quittung = await ersterFehler();
        assert.equal(quittung.reason, "quellenplan-relational-nicht-bestaetigt", String(antwort));
        katalog = "gültig"; naechsterSlot();
        assert.equal((await quellenlauf()).grund, "automatik-startfehler", String(antwort));
        assert.equal(katalogReads, 1);
        assert.equal(reservierungen, 3);
      }
    });
    await check("Ein unbestätigter Manifest-Write im erlaubten Folgeslot bleibt gesperrt", async () => {
      starteTag(503); await ersterFehler();
      manifestOffen = true; katalog = "gültig"; naechsterSlot();
      const folge = await quellenlauf();
      assert.equal(folge.ok, false);
      assert.equal(folge.planung.grund, "planung-fehler");
      assert.equal(manifestWrites, 1);
      assert.deepEqual(enqueues, []);
      naechsterSlot();
      assert.equal((await quellenlauf()).grund, "automatik-startfehler");
      assert.equal(katalogReads, 2);
    });
    await check("Am UTC-Wechsel bleibt eine gebuchte Folgechance ohne Startquittung verbraucht", async () => {
      starteTag(503, "2026-12-27T23:30:00Z"); // 00:30 Berlin
      const erster = await ersterFehler();
      assert.equal(erster.reason, "quellenplan-abrufwege-http-503");
      naechsterSlot(); // 00:45 Berlin: wirkliche Fensterzulassung und alle drei Reservierungen.
      const abbruch = Error("synthetischer Prozessabbruch vor Startquittung");
      const { fuehreAus } = require("../lib/helmut/quellen-arbeitsfenster");
      await assert.rejects(fuehreAus({ ganztags: true, arbeit: async () => { throw abbruch; } }), error => error === abbruch);
      assert.equal(kontenAm("2026-12-27").get("quellenarbeit|slot|23:45"), 1);
      assert.equal(kontenAm("2026-12-27").get("quellenarbeit|fenster"), 2);
      assert.equal(kontenAm("2026-12-27").get("quellenarbeit|reservierte-sekunden"), 600);
      assert.equal(runs.size, 1);
      assert.equal(katalogReads, 1);
      katalog = "gültig"; naechsterSlot(); // 01:00 Berlin: neues UTC-Konto, gleicher Betriebstag.
      const folge = await quellenlauf();
      assert.equal(folge.grund, "automatik-unbekannt", JSON.stringify({ ok: folge.ok, manifestWrites, reservierungen }));
      assert.equal(reservierungen, 6);
      assert.equal(katalogReads, 1);
      assert.equal(manifestWrites, 0);
    });
    await check("Ohne Folgebuchung darf 01:00 starten; Buchungen des alten Berliner Tages zählen nicht", async () => {
      starteTag("gültig", "2026-12-27T22:45:00Z"); // 23:45 am vorherigen Berliner Tag, dasselbe UTC-Konto.
      assert.equal((await quellenlauf()).ok, true);
      assert.equal(kontenAm("2026-12-27").get("quellenarbeit|slot|22:45"), 1);
      manifestWrites = 0; enqueues = [];
      katalog = 503; now = Date.parse("2026-12-27T23:30:00Z");
      const erster = await ersterFehler();
      assert.equal(erster.reason, "quellenplan-abrufwege-http-503");
      assert.equal(kontenAm("2026-12-27").get("quellenarbeit|fenster"), 2);
      katalog = "gültig"; now = Date.parse("2026-12-28T00:00:00Z");
      assert.equal((await quellenlauf()).ok, true);
      assert.equal(manifestWrites, 1);
      assert.equal(manifest.data.tag, "2026-12-28");
      assert.equal(kontenAm("2026-12-28").get("quellenarbeit|fenster"), 1);
      naechsterSlot();
      assert.equal((await quellenlauf()).grund, "automatik-erledigt");
      assert.equal(kontenAm("2026-12-28").get("quellenarbeit|fenster"), 1);
      assert.equal(manifestWrites, 1);
    });
    await check("Unlesbares Vortagskonto und fehlender Erstslotbeleg sperren die Folgechance", async () => {
      for (const fehlenderBeleg of ["Lesefehler", "Erstslot"]) {
        starteTag(503, "2026-12-27T23:30:00Z"); await ersterFehler();
        if (fehlenderBeleg === "Lesefehler") alteKontenUnlesbar = true;
        else kontenAm("2026-12-27").delete("quellenarbeit|slot|23:30");
        katalog = "gültig"; now = Date.parse("2026-12-28T00:00:00Z");
        assert.equal((await quellenlauf()).grund, "automatik-unbekannt", fehlenderBeleg);
        assert.equal(reservierungen, 3);
        assert.equal(katalogReads, 1);
        assert.equal(manifestWrites, 0);
      }
    });
    console.log(`PASS ${passed}/${passed} echte Quellenautomatik-Route`);
  } finally { await new Promise(r => server.close(r)); for (const f of restore.reverse()) f(); }
}
main().catch(e => { console.error(e.stack); process.exitCode = 1; });
