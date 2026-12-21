"use strict";

// Nur neue Gegenfaelle der Tagesfortsetzung; keine DB, Modelle oder alten Mengenfaelle.
const A = require("node:assert/strict"), Q = require("../lib/helmut/quellen-automatik");
const ENV = { HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SOURCE_MODE: "on" };
const day = "2026-11-13", now = Date.parse(day + "T04:00:00Z");
function welt() {
  const w = { plan: { zustand: "fertig", cursor: 1, auftraege: [{}] }, reads: [], alt: [], abrufbelege: [],
    offen: [{ id: "heute-gut" }], faellig: [{ id: "heute-gut", attempts: 0, max_attempts: 3 }], fehler: [],
    run: { runId: "synthetischer-slot", process: "warteschlange-crawl", status: "partial",
      startedAt: day + "T03:15:00Z", finishedAt: day + "T03:19:00Z",
      fehlerklasse: "auftraege-endgueltig-fehlgeschlagen", reason: null,
      zielmenge: 46, processed: 3, deferred: 39, fehlgeschlagen: 2, wiederholt: 2, leaseVerloren: 0 } };
  w.deps = {
    leseLaeufe: async o => o.process === "warteschlange-crawl" ? [w.run] : [],
    journal: { lesen: async tag => { A.equal(tag, day); return w.plan; },
      offene: async ({ bisTag }) => { A.equal(bisTag, "2026-11-12"); return { plaene: w.alt, weitereVorhanden: false }; } },
    request: async (url, options) => {
      A.equal(options, undefined); w.reads.push(url);
      if (url.startsWith("/rest/v1/helmut_anbieter_fenster")) return [
        { schluessel: "quellenarbeit|fenster", verbraucht: 1 },
        { schluessel: "quellenarbeit|slot|03:15", verbraucht: 1 } ];
      if (url.startsWith("/rest/v1/source_crawl_telemetry?")) {
        A.match(url, /run_id=eq.einzelabruf&planned_process=eq.source_fetch/);
        A.match(url, /order=started_at.asc&limit=4$/);
        return w.abrufbelege;
      }
      const decoded = decodeURIComponent(url);
      A.match(decoded, /last_seen_window.gte.2026-11-13/);
      A.match(decoded, /last_seen_window.lt.2026-11-14/);
      A.match(decoded, /last_seen_window.is.null,freshness_window.gte.2026-11-13/);
      A.match(decoded, /freshness_window.lt.2026-11-14/);
      A.ok(!decoded.includes("select=*") && !decoded.includes("payload"));
      if (url.includes("status=eq.fehlgeschlagen")) return w.fehler;
      return url.includes("select=id,attempts,max_attempts") ? w.faellig : w.offen;
    }
  };
  w.pruefe = env => Q.pruefe({ env: env || ENV, now: () => now, deps: w.deps });
  return w;
}
let pass = 0;
async function test(name, fn) { await fn(); pass++; console.log("PASS " + name); }
(async () => {
  await test("bestaetigter isolierter Terminalfehler laesst brauchbare Tagesarbeit fortschreiten", async () => {
    const w = welt(); w.fehler = [{ id: "heute-einzelproblem" }];
    A.equal((await w.pruefe()).grund, "automatik-restarbeit");
  });
  await test("drei belegte Verbindungsabbrüche sperren den modellfreien Profilnachlauf nicht", async () => {
    const w = welt();
    w.faellig = [{ ...w.faellig[0], job_type: "briefing_materialization", tenant_id: "m1",
      idempotency_key: "briefing_materialization|m1|profil|" + "a".repeat(64) }];
    w.fehler = [{ id: "einzelabruf", job_type: "source_fetch", tenant_id: null, last_error: "read ECONNRESET",
      attempts: 3, max_attempts: 3, first_claimed_at: day + "T03:15:00Z", finished_at: day + "T03:18:00Z" }];
    const abrufe = [15, 16, 17].map(minute => ({ source_id: "fach-rki-rss", status: "error", error_code: "connection",
      started_at: `${day}T03:${minute}:01Z`, finished_at: `${day}T03:${minute}:02Z`, found_documents: 0, new_documents: 0 }));
    const pruefen = () => Q.pruefe({ env: ENV, now: () => Date.parse(day + "T08:00:00Z"), deps: w.deps, ganztags: true });
    w.abrufbelege = abrufe;
    A.equal((await pruefen()).grund, "automatik-profilnachlauf");
    for (const abweichung of [[], abrufe.slice(1), [abrufe[0], abrufe[0], abrufe[2]],
      [...abrufe.slice(0, 2), { ...abrufe[2], new_documents: 1 }],
      [...abrufe.slice(0, 2), { ...abrufe[2], error_code: "unknown" }]]) {
      w.abrufbelege = abweichung;
      A.equal((await pruefen()).grund, "automatik-startfehler");
    }
    w.abrufbelege = abrufe;
    w.fehler.push({ id: "zweiter-unbekannter-fehler" });
    A.equal((await pruefen()).grund, "automatik-startfehler");
  });
  await test("Null gute Abschluesse mit vollstaendig bestaetigter Einzeljobbilanz ist kein globaler Crash", async () => {
    const w = welt(); Object.assign(w.run, { fehlerklasse: "lease-ohne-fortschritt", zielmenge: 21,
      processed: 0, deferred: 19, fehlgeschlagen: 1, wiederholt: 1 });
    A.equal((await w.pruefe()).erlaubt, true);
  });
  await test("Crash Transportfehler verlorene Leases und unbekannte Bilanz bleiben gesperrt", async () => {
    for (const change of [r => { r.status = "running"; }, r => { r.status = "timeout"; },
      r => { r.fehlerklasse = "warteschlange-nicht-verfuegbar"; },
      r => { r.reason = "warteschlange-nicht-verfuegbar"; }, r => { r.zielmenge = 6; },
      r => { r.leaseVerloren = 1; }, r => { r.deferred = null; }, r => { r.finishedAt = null; }]) {
      const w = welt(); change(w.run); A.equal((await w.pruefe()).erlaubt, false);
    }
  });
  await test("gescheiterter Spiegelabgleich mit vollstaendiger Bilanz sperrt den Tag nicht", async () => {
    // Production-Beleg 30.11.2026 10:15 UTC: failed + blob-spiegel + vollstaendige Zaehler.
    const w = welt(); Object.assign(w.run, { status: "failed",
      fehlerklasse: "warteschlange-nicht-verfuegbar", reason: "blob-spiegel-fehlgeschlagen",
      zielmenge: 7, processed: 5, deferred: 0, fehlgeschlagen: 0, wiederholt: 2, leaseVerloren: 0 });
    w.offen = [{ id: "heute-gut" }]; w.faellig = [{ id: "heute-gut", attempts: 0, max_attempts: 3 }];
    A.equal((await w.pruefe()).grund, "automatik-restarbeit");
  });
  await test("Spiegelabgleich bleibt gesperrt ohne vollstaendige Bilanz oder bei Leaseverlust", async () => {
    for (const change of [r => { r.zielmenge = 8; }, r => { r.leaseVerloren = 1; },
      r => { r.deferred = null; }, r => { r.status = "running"; }]) {
      const w = welt(); Object.assign(w.run, { status: "failed",
        fehlerklasse: "warteschlange-nicht-verfuegbar", reason: "blob-spiegel-fehlgeschlagen",
        zielmenge: 7, processed: 5, deferred: 0, fehlgeschlagen: 0, wiederholt: 2, leaseVerloren: 0 });
      change(w.run); A.equal((await w.pruefe()).erlaubt, false);
    }
  });
  await test("nur offene Altmanifeste und fällige Quellen sind historische Taktgeber", async () => {
    const w = welt(); Object.assign(w.run, { status: "success", fehlerklasse: null });
    w.offen = []; w.faellig = [];
    A.equal((await w.pruefe()).grund, "automatik-erledigt");
    A.equal(w.reads.filter(s => s.startsWith("/rest/v1/helmut_jobs")).length, 3);
    A.ok(w.reads.every(s => !s.includes("finished_at=")));
    A.match(decodeURIComponent(w.reads.find(s => s.includes("select=id,attempts"))), /job_type.in.\(source_fetch,document_understanding\)/);
    w.alt = [{ tag: "2026-11-12", zustand: "offen" }];
    A.equal((await w.pruefe()).grund, "automatik-restarbeit");
    w.alt = [];
    w.offen = w.faellig = [{ id: "gestern", attempts: 0, max_attempts: 5 }];
    A.equal((await w.pruefe()).grund, "automatik-restarbeit");
    w.run.status = "partial";
    Object.assign(w.run, { fehlerklasse: "lease-ohne-fortschritt", zielmenge: 3,
      processed: 0, deferred: 3, fehlgeschlagen: 0, wiederholt: 0 });
    A.equal((await w.pruefe()).erlaubt, true);
  });
  await test("heutiger offener Plancursor darf ohne Lesen historischer Plaene fortgesetzt werden", async () => {
    const w = welt(); w.plan = { zustand: "offen", cursor: 0, auftraege: [{}] };
    w.deps.journal.offene = async () => A.fail("Heutigen Cursor direkt fortsetzen");
    A.equal((await w.pruefe()).grund, "automatik-restarbeit");
    A.equal(w.reads.length, 1);
  });
  await test("ohne gute faellige Arbeit bleibt heutiger Fehler sichtbar statt falschem Erledigt", async () => {
    const w = welt(); w.offen = []; w.faellig = []; w.fehler = [{ id: "heute-einzelproblem" }];
    A.equal((await w.pruefe()).grund, "automatik-startfehler");
  });
  await test("spaetere Faelligkeit und deaktivierter Quellenmodus werden respektiert", async () => {
    const w = welt(); w.faellig = [];
    A.equal((await w.pruefe()).grund, "automatik-wartet");
    await w.pruefe({ ...ENV, HELMUT_SOURCE_MODE: "off" });
    const query = decodeURIComponent(w.reads.find(s => s.includes("select=id,attempts,max_attempts") && !s.includes("source_fetch")));
    A.ok(query.includes("document_understanding") && !query.includes("source_fetch"));
  });
  console.log(`${pass}/${pass} neue Tagesfortsetzungsgruppen bestanden; keine externen Aufrufe.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
