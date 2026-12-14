"use strict";
// Isolated historical positive/negative runtime contract; no Production configuration change.
// Live empty-cron start rejection remains checked by pre500-cron-pause-test.js.
const historicalVercelPath = require.resolve("../lib/helmut/zeitplan.json");
require(historicalVercelPath);
require.cache[historicalVercelPath].exports = { ...require(historicalVercelPath),
  crons: structuredClone(require("./fixtures/scheduled-crons-before-pre500-pause.json")) };


const assert = require("node:assert/strict");
const T = require("../lib/helmut/testkohorte-textnachlauf");
const D = require("../lib/helmut/testkohorte-direkt500");
const S = require("../lib/helmut/storage");
const P = require("../lib/helmut/provisioning");
const { baueKohorte } = require("../lib/helmut/test-kohorte-500");
const { welt, kopie, SHA } = require("./fixtures/direkt500");
const { payload: belegterText } = require("./fixtures/lage-beleg");
let passed = 0;
async function test(name, fn) { await fn(); console.log("PASS " + name); passed++; }
const start = "2026-09-08T17:00:00.000Z";

function fixture() {
  const w = welt();
  const s = w.snapshot();
  for (const spec of baueKohorte().slice(20)) {
    const p = P.buildProfile(spec, { aktiv: true });
    s.mandate.push({ user_id: p.id, ...S.toMandateProfileRow(p), created_at: start, updated_at: start });
    s.identitaeten.push({ id: p.id, name: p.fullName, email: spec.email });
    s.auth.users.push({ id: "konto-" + p.id, politicianId: p.id, email: spec.email,
      name: p.fullName, role: "abgeordneter", active: false });
  }
  s.mandate.sort((a, b) => a.user_id.localeCompare(b.user_id));
  s.identitaeten.sort((a, b) => a.id.localeCompare(b.id));
  assert.equal(D.pruefeSnapshot(s, "aktivierung").aktiv, 500);
  const config = { production: true, commit: SHA, storageSupabase: true, v3Bereit: true,
    profileRelational: true, profileExclusive: true, retentionGueltig: true, retention: 36,
    kommunikationGesperrt: true, kohortenQuellenGesperrt: true, tagesdeckel: 2416,
    understandingReserve: 702, vorrangreserveReal: 200, atomicLock: true, narrativQueue: false,
    modell: "gpt-5-mini", azure: true, testKosten: { version: 2, aktiv: true, limitUsd: 4, maxManualCalls: null, maxWindowMs: null, unbekanntBleibtReserviert: true } };
  const h = { s, config, clock: Date.parse(start), stepMs: 10, calls: [], rows: [], locks: [], leases: [],
    orphans: [], outbox: [], events: [], runs: [], receipts: [], counter: 1, fault: null };
  s.auth.llmUsage = [{ createdAt: start, model: "gpt-5-mini", estimatedCost: 0.01 }];
  h.jobs = s.mandate.filter(m => m.aktiv).map(m => ({ tenant_id: m.user_id, status: "erledigt", due_at: start }));
  for (const m of s.mandate.filter(m => m.aktiv).slice(0, 22)) h.rows.push({ id: `bf-${m.user_id}-lage-2026-09-08`,
    user_id: m.user_id, slot: "lage", generated_at: "2026-09-08T05:45:00.000Z",
    payload: belegterText() });
  const storage = {
    fromMandateProfileRow: S.fromMandateProfileRow,
    acquirePipelineLock: async (name) => { h.locks.push({ job_name: name }); return true; },
    releasePipelineLock: async (name) => { h.locks = h.locks.filter(l => l.job_name !== name); },
    getRenderedBriefingV3: async (id, slot, day, opts) => {
      assert.equal(slot, "lage"); assert.equal(day, "2026-09-08"); assert.equal(opts.strict, true);
      return kopie(h.rows.find(r => r.user_id === id) || null);
    },
    schreibeWarteschlangenLaufquittung: async (entry) => S.schreibeWarteschlangenLaufquittung(entry, {
      bereit: true, insertRelational: async row => {
        h.receipts.push(kopie(row));
        h.runs = row.status === "running" ? [{ run_id: row.run_id }] : [];
      }
    })
  };
  h.args = { commit: SHA, runId: "nachlauf500-123456789", confirmation: T.CONFIRM,
    config: () => config, deps: { storage, now: () => new Date(h.clock),
      // Der Controller testet hier den Ablauf mit bereits gepruefter Eingabe.
      // Der echte Aussagenvertrag wird separat ohne diese Attrappe geprueft.
      pruefeBriefing: async () => ({ bereit: true, eingabeHash: "a".repeat(64), lageEingabe: { fixture: true } }),
      get: async path => {
        if (h.fault) throw new Error(h.fault);
        const u = new URL("https://example.invalid/" + path), table = u.pathname.slice(1);
        if (table === "briefings") {
          const ids = JSON.parse("[" + u.searchParams.get("user_id").slice(4, -1) + "]");
          assert(ids.length <= 50); assert(path.length < 4096);
          assert.equal(u.searchParams.get("slot"), "eq.lage");
          assert.equal(u.searchParams.get("id"), "like.*-lage-2026-09-08");
          assert.equal(u.searchParams.get("limit"), "51");
          return kopie(h.rows.filter(r => ids.includes(r.user_id)));
        }
        if (table === "mandate_profiles") {
          const id = u.searchParams.get("user_id")?.slice(3);
          return kopie(id ? s.mandate.filter(m => m.user_id === id) : s.mandate);
        }
        if (table === "profiles") {
          const id = u.searchParams.get("id")?.slice(3);
          return kopie(id ? s.identitaeten.filter(p => p.id === id) : s.identitaeten);
        }
        if (table === "helmut_store") {
          if ((u.searchParams.get("id") || "").includes("testfenster-null500-")) return h.fenster ? [kopie(h.fenster)] : [];
          if (u.searchParams.get("select").includes("pushEvents")) return [{ id: "main-auth", pushEvents: h.events, auditEvents: [] }];
          return [{ data: kopie(u.searchParams.get("id") === "eq.main-auth" ? s.auth : s.main) }];
        }
        if (table === "pipeline_locks") return kopie(h.locks);
        if (table === "helmut_job_outbox") return kopie(h.outbox);
        if (table === "helmut_jobs") {
          if (u.searchParams.has("job_type")) return kopie(h.jobs);
          return kopie(u.searchParams.has("or") ? h.orphans : h.leases);
        }
        if (table === "process_runs" && u.searchParams.has("reason"))
          return kopie(h.receipts.filter(r => r.reason === "nachlauf-zeitbudget"));
        if (table === "process_runs") return kopie(u.searchParams.has("commit_ref")
          ? h.receipts.filter(r => r.commit_ref === SHA && r.status !== "running")
          : u.searchParams.has("status") ? h.runs : h.receipts.filter(r => r.run_id === h.args.runId));
        if (table === "llm_budget_counters") return [{ used: h.counter }];
        throw new Error("Unerwarteter Pfad " + path);
      },
      build: async (p, opts) => {
        assert.equal(p.id, opts.politicianId); assert.equal(opts.missingOnly, true);
        assert.equal(opts.force, undefined); assert.equal(opts.cacheOnly, undefined);
        await opts.beforeGenerate(p.id);
        h.calls.push(p.id); h.clock += h.stepMs;
        h.counter++; s.auth.llmUsage.push({ createdAt: new Date(h.clock).toISOString(), model: "gpt-5-mini", estimatedCost: 0.001 });
        const row = { id: `bf-${p.id}-lage-2026-09-08`, user_id: p.id, slot: "lage",
          generated_at: new Date(h.clock).toISOString(), payload: belegterText() };
        const oldIndex = h.rows.findIndex(r => r.user_id === p.id);
        if (oldIndex >= 0) {
          assert.equal(opts.repairIncomplete, true);
          row.payload.vorherigerStand = kopie(h.rows[oldIndex]); h.rows[oldIndex] = row;
        } else h.rows.push(row);
        return { available: true, fromCache: false, paragraphs: row.payload.paragraphs };
      }
    } };
  return h;
}

function bindeFenster(h, version = 1) {
  if (version === 2) {
    h.s.mandate = h.s.mandate.filter(m => m.aktiv);
    h.s.identitaeten = h.s.identitaeten.filter(p => h.s.mandate.some(m => m.user_id === p.id) || p.id === "admin-fixture");
    h.s.auth.users = h.s.auth.users.filter(u => u.active || u.politicianId.startsWith("test-kohorte-"));
  }
  const N = require("../lib/helmut/testfenster-null500");
  const ids = h.s.mandate.filter(m => m.aktiv).map(m => m.user_id).sort();
  const ausserhalb = h.s.mandate.filter(m => !m.aktiv).map(m => m.user_id).sort();
  const laufId = "00000000-0000-4000-8000-000000000459";
  const manifest = N.pruefeManifest({ version, laufId, ids, ausserhalb, zielHash: D.hash(ids),
    productionCommit: SHA, vorflugAm: "2026-09-08T16:59:00.000Z", startBis: "2026-09-08T17:00:00.000Z",
    endeAm: "2026-09-08T18:00:00.000Z", maxKostenMikroUsd: 4000000, bestaetigung: N.FREIGABE,
    grundlinie: Object.fromEntries(["profile", "identitaeten", "auth", "main"].map(k => [k, "a".repeat(64)])) });
  h.fenster = { id: N.PREFIX + laufId, data: { manifest, zustand: "aktiv", bestaetigtAktiv: 500,
    aktiviertAm: "2026-09-08T16:59:15.000Z" } };
  h.args.testfensterId = laufId;
  return h;
}

(async () => {
  await test("Bereinigte500 werden nur mit aktiver Version2 vollstaendig bedient", async () => {
    const h = bindeFenster(fixture(), 2); h.rows = [];
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.gespeichert, 500);
    assert.deepEqual([...h.calls].sort(), h.fenster.data.manifest.ids);
    const kaputt = bindeFenster(fixture(), 2); delete kaputt.args.testfensterId;
    assert.equal((await T.ausfuehren(kaputt.args)).ok, false); assert.equal(kaputt.calls.length, 0);
  });
  await test("Beendetes Testfenster sperrt selbst500 weiterhin aktive Profile vor Modell und Schreibquittung", async () => {
    const h = bindeFenster(fixture());
    Object.assign(h.fenster.data, { zustand: "beendet", beendetAm: start, deaktiviert: 500 });
    const r = await T.ausfuehren(h.args);
    assert.equal(h.calls.length, 0, "Ein beendetes Testfenster darf keine Modellfreigabe liefern");
    assert.equal(h.receipts.length, 0); assert.equal(r.ok, false);
    assert.equal(r.grund, "nachlauf-testfenster-nicht-aktiv");
  });
  await test("Gueltiges Fenster versorgt dieselben500 synthetisch und bindet die Antwort an sein Manifest", async () => {
    const h = bindeFenster(fixture()); h.rows = [];
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.gespeichert, 500);
    assert.deepEqual([...h.calls].sort(), h.fenster.data.manifest.ids);
    assert.deepEqual(r.testfenster, { id: h.args.testfensterId,
      manifestHash: D.hash(h.fenster.data.manifest), zielHash: D.hash([...h.calls].sort()),
      endeAm: h.fenster.data.manifest.endeAm });
    assert.equal(r.funktionsnachweis500, false);
  });
  await test("Neue Quittung ist ohne UUID nicht umgehbar; Frist, Commit und exakte Auswahl sperren vor Schreiben", async () => {
    for (const change of [h => delete h.args.testfensterId, h => h.args.testfensterId = "",
      h => h.fenster = null, h => h.fenster.data.manifest.productionCommit = "f".repeat(40),
      h => h.fenster.data.manifest.endeAm = start,
      h => { const ziel = h.s.mandate.find(m => m.aktiv && !m.user_id.startsWith("test-kohorte-"));
        const fremd = h.s.mandate.find(m => !m.aktiv); ziel.aktiv = false; fremd.aktiv = true; }]) {
      const h = bindeFenster(fixture()); change(h);
      const r = await T.ausfuehren(h.args);
      assert.equal(r.ok, false); assert.match(r.grund, /^nachlauf-testfenster-/);
      assert.equal(h.calls.length, 0); assert.equal(h.receipts.length, 0);
      assert.equal(h.counter, 1); assert.equal(h.locks.length, 0);
    }
  });
  await test("Testende zwischen Entwurf und Review oder Speicherung gibt keinen zweiten Modellschritt frei", async () => {
    for (const phase of ["review", "save"]) {
      const h = bindeFenster(fixture()); let nachEnde = 0;
      h.args.deps.build = async (p, opts) => {
        await opts.beforeGenerate(p.id); h.calls.push(p.id);
        h.counter++; h.s.auth.llmUsage.push({ createdAt: start, model: "gpt-5-mini", estimatedCost: 0.001 });
        Object.assign(h.fenster.data, { zustand: "beendet", beendetAm: start, deaktiviert: 500 });
        if (phase === "review") await opts.beforeGenerate(p.id); else await opts.beforeSave(p.id);
        nachEnde++; throw new Error("Unzulaessig nach Testende");
      };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.grund, "nachlauf-testfenster-nicht-aktiv"); assert.equal(r.ok, false);
      assert.equal(h.calls.length, 1); assert.equal(nachEnde, 0);
      assert.equal(r.freigegebeneModelle, 1); assert.equal(r.gespeichert, 0);
      assert.equal(h.receipts.at(-1).status, "failed"); assert.equal(h.locks.length, 0);
    }
  });
  await test("Fensterende und gelesene Fristverlaengerung stoppen auch ohne neue Endquittung", async () => {
    for (const phase of ["zeit", "manifest"]) {
      const h = bindeFenster(fixture()); let freigegeben = 0;
      h.args.deps.build = async (p, opts) => {
        if (phase === "zeit") h.clock = Date.parse(h.fenster.data.manifest.endeAm);
        else h.fenster.data.manifest.endeAm = "2026-09-08T19:00:00.000Z";
        await opts.beforeGenerate(p.id); freigegeben++; return { available: false };
      };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.ok, false); assert.equal(r.grund, phase === "zeit"
        ? "nachlauf-testfenster-geschlossen" : "nachlauf-testfenster-veraendert");
      assert.equal(freigegeben, 0); assert.equal(r.freigegebeneModelle, 0);
    }
  });
  await test("Zu kurze Restfrist wird nicht mit dem vierminuetigen Handlerbudget verlaengert", async () => {
    const h = bindeFenster(fixture()); h.fenster.data.manifest.endeAm = "2026-09-08T17:01:00.000Z";
    const r = await T.ausfuehren(h.args);
    assert.equal(h.calls.length, 0); assert.equal(r.gespeichert, 0);
    assert(r.results.some(x => x.grund === "zeitbudget")); assert.equal(r.funktionsnachweis500, false);
  });
  await test("Fehlende oder negative Briefingpruefung stoppt vor Generator, Ticket und Materialisierung", async () => {
    for (const pruefe of [undefined, async () => ({ bereit: false })]) {
      const h = fixture(), vorher = kopie(h.rows); let materialisiert = 0;
      h.args.deps.pruefeBriefing = pruefe;
      h.args.deps.materialisiereBriefing = async () => { materialisiert++; };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.ok, false); assert.equal(r.grund, "nachlauf-briefing-aussagenpruefung-fehlt");
      assert.equal(h.calls.length, 0); assert.equal(h.counter, 1); assert.equal(materialisiert, 0);
      assert.deepEqual(h.rows, vorher); assert.equal(r.freigegebeneModelle, 0);
      assert.equal(r.results.length, 500); assert(r.results.every(x => !x.gespeichert));
    }
  });
  await test("Zwischen Vorflug und Modell veraenderte Briefingbindung stoppt ohne Ticket", async () => {
    const h = fixture(); let checks = 0;
    h.args.deps.pruefeBriefing = async () => ({ bereit: ++checks === 1,
      eingabeHash: "a".repeat(64), lageEingabe: { fixture: true } });
    const r = await T.ausfuehren(h.args);
    assert.equal(r.grund, "nachlauf-briefing-aussagenpruefung-fehlt");
    assert.equal(checks, 2); assert.equal(h.calls.length, 0); assert.equal(r.freigegebeneModelle, 0);
  });
  await test("Anderes positives Urteil darf die erste Eingabe vor Modell oder Speicherung nicht ersetzen", async () => {
    for (const phase of ["modell", "speicherung"]) {
      const h = fixture(); let checks = 0, gespeichert = 0;
      h.args.deps.pruefeBriefing = async () => ({ bereit: true,
        eingabeHash: (++checks === 1 ? "a" : "b").repeat(64), lageEingabe: { fixture: true } });
      h.args.deps.build = async (p, opts) => {
        assert.deepEqual(opts.briefingEingabe, { fixture: true });
        if (phase === "modell") await opts.beforeGenerate(p.id);
        else await opts.beforeSave(p.id);
        gespeichert++; return { available: false };
      };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.grund, "nachlauf-briefing-aussagenpruefung-fehlt");
      assert.equal(gespeichert, 0); assert.equal(h.counter, 1);
    }
  });
  await test("Profil oder Identitaetsaenderung nach Modellfreigabe sperrt die Speicherung", async () => {
    for (const table of ["mandate", "identitaeten"]) {
      const h = fixture(); let gespeichert = false;
      h.args.deps.build = async (p, opts) => {
        await opts.beforeGenerate(p.id);
        const row = h.s[table].find(r => (r.user_id || r.id) === p.id);
        row.name = "Inzwischen geaendert";
        await opts.beforeSave(p.id);
        gespeichert = true; return { available: false };
      };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.grund, "nachlauf-zielprofil-veraendert");
      assert.equal(gespeichert, false); assert.equal(h.counter, 1);
    }
  });
  await test("Nur feste Ablaufgruende duerfen eine private Diagnose verlassen", async () => {
    for (const grund of ["nachlauf-vorige-ergebnisse-unlesbar", "nachlauf-kostenstopp",
      "nachlauf-textfehler-ai-text-source-support", "nachlauf-textfehler-ai-provider-http-503"]) {
      assert.equal(T.istSichererLaufgrund(grund), true, grund);
    }
    assert.equal(T.istSichererLaufgrund("GEHEIMER_FEHLERTEXT"), false);
  });
  await test("Ungepruefte Alttexte werden gezielt mit vollstaendiger Historie repariert", async () => {
    const h = fixture(); delete h.rows[0].payload.qualitaet;
    const before = kopie(h.rows[0]);
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.gespeichert, 479);
    assert.equal(r.results.filter(x => x.repariert).length, 1);
    assert.deepEqual(h.rows.find(x => x.id === before.id).payload.vorherigerStand, before);
    assert.equal(h.rows.length, 500);
  });
  await test("500 Zielprofile, vorhandene 22 geschuetzt, 478 lokale Textsimulationen und echte Quittung", async () => {
    const h = fixture(), baseline = D.hash(h.s), texts = kopie(h.rows);
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.gespeichert, 478);
    assert.equal(r.results.length, 500); assert.equal(new Set(h.calls).size, 478);
    assert.deepEqual(r.projektionsbeleg, { gesamt: 500, erledigt: 500,
      erledigtUndFaellig: 500, wartend: 0, laufend: 0, fehlgeschlagen: 0 });
    assert.equal(r.funktionsnachweis500, false); assert.equal(h.locks.length, 0);
    assert(texts.every(x => D.hash(h.rows.find(y => y.id === x.id)) === D.hash(x)));
    const q = h.receipts.at(-1);
    assert.equal(q.status, "success"); assert.equal(q.processed_count, 478); assert.equal(q.failed_count, 0);
    // Kostenring darf wachsen; Profile, Identitaeten und Konten bleiben identisch.
    h.s.auth.llmUsage = [{ createdAt: start, model: "gpt-5-mini", estimatedCost: 0.01 }];
    assert.equal(D.hash(h.s), baseline);
  });
  await test("Arbeitsauswahl laesst den gesamten Praefix auch ohne Modell oder Materialisierung aus", async () => {
    for (const arbeitsbeginn of [27, 500]) {
      const h = fixture(), vorher = kopie(h.rows), materialisiert = [];
      const ids = h.s.mandate.filter(m => m.aktiv).map(m => m.user_id).sort();
      const erlaubt = new Set(ids.slice(arbeitsbeginn - 1));
      h.config.textnachlaufArbeitsauswahlVersion = 1;
      h.args.arbeitsbeginn = String(arbeitsbeginn);
      h.args.deps.materialisiereBriefing = async (p, id) => {
        assert(erlaubt.has(id)); materialisiert.push(id); return { gespeichert: true };
      };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.arbeitsbeginn, arbeitsbeginn); assert.equal(r.ausgewaehlteMandate, erlaubt.size);
      assert.equal(r.results.length, 500); assert.equal(h.calls.length, erlaubt.size);
      assert(h.calls.every(id => erlaubt.has(id))); assert.equal(materialisiert.length, erlaubt.size);
      assert(vorher.every(v => D.hash(h.rows.find(n => n.id === v.id)) === D.hash(v)));
      const ausgelassen = r.results.filter(x => !erlaubt.has(x.userId));
      assert.equal(ausgelassen.length, arbeitsbeginn - 1);
      assert(ausgelassen.every(x => x.gestartet === false && x.grund === "ausserhalb-arbeitsauswahl"
        && x.gespeichert === undefined && x.lageVorhanden === undefined && x.briefing === undefined));
      const q = h.receipts.at(-1);
      assert.equal(q.telemetrie.mandatsErgebnisse.length, 500);
      assert.equal(q.telemetrie.mandatsErgebnisse.filter(x => x.grund === "ausserhalb-arbeitsauswahl").length,
        arbeitsbeginn - 1);
      assert.equal(r.funktionsnachweis500, false);
    }
  });
  await test("Arbeitsauswahl bleibt bei Providerabbruch in allen 500 Einzelquittungen erhalten", async () => {
    const h = fixture(); h.config.textnachlaufArbeitsauswahlVersion = 1; h.args.arbeitsbeginn = 27;
    h.args.deps.build = async (p, opts) => { await opts.beforeGenerate(p.id);
      h.calls.push(p.id); throw Error("lokal simulierter unbekannter Providerabschluss"); };
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, false); assert.equal(h.calls.length, 1);
    assert.equal(r.results.length, 500);
    assert.equal(r.results.filter(x => x.grund === "ausserhalb-arbeitsauswahl").length, 26);
    assert.equal(h.receipts.at(-1).telemetrie.mandatsErgebnisse.filter(x => x.grund === "ausserhalb-arbeitsauswahl").length, 26);
    assert.equal(r.automatischeWiederholung, false);
  });
  await test("Ungueltige oder nicht deployte Arbeitsauswahl schreibt nichts", async () => {
    for (const arbeitsbeginn of [0, 501, 1.5, "027", "27 ", "", null, false, {}, 27]) {
      const h = fixture(); h.args.arbeitsbeginn = arbeitsbeginn;
      const r = await T.ausfuehren(h.args);
      assert.equal(r.grund, arbeitsbeginn === 27 ? "nachlauf-arbeitsauswahl-nicht-deployt" : "nachlauf-arbeitsbeginn-ungueltig");
      assert.equal(h.calls.length, 0); assert.equal(h.receipts.length, 0); assert.equal(h.locks.length, 0);
    }
  });
  await test("Manueller Fehlstellenlauf darf vor dem regulaeren Morgen beginnen", async () => {
    const h = fixture(); h.clock = Date.parse("2026-09-08T02:00:00.000Z");
    h.s.auth.llmUsage[0].createdAt = "2026-09-08T01:00:00.000Z";
    h.jobs.forEach(j => { j.status = "wartend"; j.due_at = start; });
    h.rows.forEach(r => { r.generated_at = "2026-09-08T01:00:00.000Z"; });
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.gespeichert, 478);
    assert(h.jobs.every(j => j.due_at === start), "Keine Faelligkeit vorgezogen");
  });
  await test("Zeitgrenze endet mit ehrlicher Teilmenge, nie automatischer Fortsetzung", async () => {
    const h = fixture(); h.stepMs = 20000;
    const r = await T.ausfuehren(h.args);
    assert(r.ok); assert(r.gespeichert > 0 && r.gespeichert < 478);
    assert(r.results.some(x => x.grund === "zeitbudget")); assert.equal(r.automatischeWiederholung, false);
  });
  await test("Echter Zeitstopp nach Teilfortschritt liefert dem Controller alle 500 Einzelbelege", async () => {
    const h = fixture(), build = h.args.deps.build;
    const before = kopie(h.rows);
    let attempts = 0, posts = 0, response;
    h.args.deps.build = async (p, opts) => {
      attempts++;
      if (attempts === 1) return build(p, opts);
      await opts.beforeGenerate(p.id);
      h.counter++;
      h.s.auth.llmUsage.push({ createdAt: new Date(h.clock).toISOString(), model: "gpt-5-mini", estimatedCost: 0.001 });
      if (attempts === 2) return { available: false, reason: "ai-text-source-support" };
      h.clock = Date.parse(start) + T.BUDGET_MS - T.RESERVE_MS;
      await opts.beforeGenerate(p.id); // Zeitstopp zwischen bezahltem Entwurf und Review.
      throw new Error("Das Review darf nach Zeitstopp nicht starten");
    };
    const G = require("./github-direkt500");
    const r = await G.ausfuehren({ vorgang: "textnachlauf", scharf: true,
      env: { ...require("./fixtures/direkt500").env("textnachlauf"),
        GITHUB_RUN_ID: "123456789", GITHUB_RUN_ATTEMPT: "1" },
      now: h.args.deps.now,
      fetchFn: async (url, init) => {
        const u = new URL(url);
        if (u.pathname === "/api/cron/testnachweis-status") return { status: 200, json: async () => ({
          ...h.config, ok: true, schemaVersion: 1, reinLesend: true, textnachlaufVersion: 2 }) };
        if (u.pathname === "/api/cron/lage-briefing") {
          assert.equal(init.method, "POST"); posts++;
          response = await T.ausfuehren(h.args);
          return { status: 200, json: async () => kopie(response) };
        }
        if (u.pathname.endsWith("/process_runs")) return { status: 200,
          json: async () => kopie(h.receipts.filter(x => x.status !== "running")) };
        assert.equal(init.method, "GET");
        return { status: 200, json: async () => h.args.deps.get(u.pathname.split("/").pop() + u.search) };
      } });
    assert.equal(posts, 1); assert.equal(attempts, 3);
    assert.equal(response.grund, "nachlauf-zeitbudget");
    assert.equal(response.results.length, 500, "HTTP muss denselben vollstaendigen Zielbeleg wie die Datenbank liefern");
    assert.equal(new Set(response.results.map(x => x.userId)).size, 500);
    assert.equal(response.results.filter(x => x.gespeichert).length, 1);
    assert.equal(response.results.filter(x => x.grund === "nachlauf-zeitbudget").length, 1);
    assert.equal(response.results.filter(x => x.grund === "nicht-erreicht-nach-abbruch" && x.gestartet === false).length, 497);
    const receipt = h.receipts.at(-1);
    for (const row of response.results) {
      const q = receipt.telemetrie.mandatsErgebnisse.find(x => x.mandatHash === D.hash(row.userId));
      assert(q); assert.equal(q.gestartet, row.gestartet === true);
      assert.equal(q.grund, row.grund || "gespeichert");
    }
    assert.equal(receipt.failed_count, 2); assert.equal(receipt.processed_count, 1);
    assert.equal(r.ok, false); assert.equal(r.zustandUnbekannt, false, JSON.stringify(r));
    assert.equal(r.serverBefund.unabhaengigBestaetigt, true);
    assert.equal(r.automatischeWiederholung, false); assert.equal(r.funktionsnachweis500, false);
    assert(before.every(old => D.hash(h.rows.find(x => x.id === old.id)) === D.hash(old)));
    assert.equal(h.locks.length, 0);
  });
  await test("Nur beendeter Zeitstopp reicht den eigenen Entwurf auch nach Codekorrektur weiter", async () => {
    const h = fixture(), build = h.args.deps.build;
    const target = h.s.mandate.filter(m=>m.aktiv && !h.rows.some(r=>r.user_id===m.user_id)).at(-1).user_id;
    h.stepMs = 80000; // Ohne Vorrang wird dieser bezahlte Entwurf im kurzen Fenster nie erreicht.
    const old = {run_id:"nachlauf500-555555555",commit_ref:"b".repeat(40),status:"failed",reason:"nachlauf-zeitbudget",
      finished_at:new Date(h.clock-1000).toISOString(),telemetrie:{mandatsErgebnisse:[{
        mandatHash:D.hash(target),gestartet:true,grund:"nachlauf-zeitbudget"}]}};
    h.receipts.push(old);
    let candidates = 0;
    h.args.deps.build = async (p,opts) => {
      if(p.id===target){assert.equal(opts.fortsetzenNachZeitbudget,old.run_id);candidates++;}
      else assert.equal(opts.fortsetzenNachZeitbudget,undefined);
      return build(p,opts);
    };
    assert.equal((await T.ausfuehren(h.args)).ok,true);assert.equal(candidates,1);
    assert.equal(h.calls[0],target,"Vorhandener bezahlter Entwurf kommt vor neuen Entwuerfen");
    const bad = fixture();bad.receipts.push({...old,finished_at:null});
    assert.equal((await T.ausfuehren(bad.args)).grund,"nachlauf-vorige-ergebnisse-unlesbar");
    assert.equal(bad.calls.length,0);
  });
  await test("Fortsetzung erreicht fehlende Texte bevor alte Briefingleser das Zeitfenster verbrauchen", async () => {
    const h = fixture(), vorhanden = new Set(h.rows.map(r => r.user_id));
    const events = [], build = h.args.deps.build;
    h.args.deps.build = async (...args) => { events.push("modell"); return build(...args); };
    h.args.deps.materialisiereBriefing = async (_p, id) => {
      events.push(vorhanden.has(id) ? "cache" : "neues-briefing"); h.clock += 20000;
      return { gespeichert: true };
    };
    const r = await T.ausfuehren(h.args);
    assert(r.ok); assert.equal(events[0], "modell"); assert(r.gespeichert > 0);
    assert.equal(r.results.length, 500); assert(r.gespeichert < 478);
  });
  await test("Unlesbare, doppelte oder fremde Textzeilen sperren die erste Generierung", async () => {
    for (const bad of [{}, [null], [{ id: "fremd", user_id: "fremd" }], "duplicate"]) {
      const h = fixture(), get = h.args.deps.get;
      h.args.deps.get = async path => {
        const rows = await get(path);
        if (!path.startsWith("briefings?")) return rows;
        return bad === "duplicate" && rows.length ? [rows[0], rows[0]] : bad === "duplicate" ? rows : bad;
      };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.grund, "nachlauf-textbestand-unlesbar");
      assert.equal(h.calls.length, 0); assert.equal(h.receipts.length, 0);
    }
  });
  await test("Spaetere Projektionen bleiben unveraendert sichtbar und sperren den Lage Text nicht", async () => {
    const h = fixture(); h.jobs.forEach(j => { j.status = "wartend"; j.due_at = "2026-09-08T20:00:00Z"; });
    const r = await T.ausfuehren(h.args);
    assert(r.ok); assert.equal(h.calls.length, 478);
    assert.deepEqual(r.projektionsbeleg, { gesamt: 500, erledigt: 0,
      erledigtUndFaellig: 0, wartend: 500, laufend: 0, fehlgeschlagen: 0 });
  });
  await test("Konfiguration, Freigabe, UTC Wechsel und Cronkonkurrenz sperren vor Schreiben", async () => {
    for (const change of [h => h.config.kommunikationGesperrt = false, h => h.config.narrativQueue = true,
      h => h.config.vorrangreserveReal = 199, h => h.args.confirmation = "ja",
      h => h.clock = Date.parse("2026-09-08T23:59:00Z"), h => h.clock = Date.parse("2026-09-08T17:28:00Z")]) {
      const h = fixture(); change(h); const r = await T.ausfuehren(h.args);
      assert.equal(r.ok, false); assert.equal(h.calls.length, 0); assert.equal(h.receipts.length, 0);
    }
  });
  await test("Unlesbarer Stand, unbekannte Kosten, Reservierungsluecke, fremde Leases und Versand stoppen", async () => {
    for (const change of [h => h.fault = "timeout", h => h.s.auth.llmUsage[0].estimatedCost = null,
      h => h.counter = 2, h => h.locks.push({ job_name: "fremd" }), h => h.leases.push({ id: "x" }),
      h => h.orphans.push({ id: "x" }), h => h.outbox.push({ id: "x" }), h => h.events.push({ createdAt: start }),
      h => h.runs.push({ run_id: "fremder-lauf" }), h => h.s.auth.llmUsage[0].estimatedCost = 7]) {
      const h = fixture(); change(h); const r = await T.ausfuehren(h.args);
      assert.equal(r.ok, false); assert.equal(h.calls.length, 0); assert.equal(h.receipts.length, 0);
    }
  });
  await test("Kostenkontrolle deckt fehlende Usage nur mit eigener Reserve und allen atomaren Tickets", async () => {
    const B = require("../lib/helmut/testkosten-budget"), day = start.slice(0, 10);
    const auth = { llmUsage: Array.from({ length: 254 }, (_, i) => ({ createdAt: start,
      model: "gpt-5-mini", estimatedCost: i ? 0.001 : null })), testKostenTage: { [day]: {
      version: B.VERSION, day, tarif: B.konfiguration().tarif, limit: B.LIMIT_MICRO_USD,
      baseline: 0, spent: 253000, manualCalls: 0, manualUntil: null, frozen: null,
      calls: Object.fromEntries(Array.from({ length: 255 }, (_, i) => ["ticket-" + i,
        { status: i < 2 ? "ungeklaert" : "abgerechnet", reserved: 212000, maxOutputTokens: 3000,
          manual: false, createdAt: start, ...(i < 2 ? {} : { cost: 1000 }) }])) } } };
    const vorher = JSON.stringify(auth), k = T.pruefeKosten(auth, 255, day);
    assert.equal(k.reservierungsluecke, 1); assert.equal(k.unbekannteKosten, 1);
    assert.equal(k.offeneReserveUsd, 0.424); assert.equal(k.unbekannteVollstaendigReserviert, true);
    assert.equal(JSON.stringify(auth), vorher);
    for (const defekt of ["reserve", "ticket", "belegueberhang", "buchfehlt"]) {
      const a = kopie(auth), t = a.testKostenTage[day];
      if (defekt === "reserve") { Object.assign(t.calls["ticket-1"], { status: "abgerechnet", cost: 1000 }); t.spent += 1000; }
      if (defekt === "ticket") { delete t.calls["ticket-2"]; t.spent -= 1000; }
      if (defekt === "belegueberhang") a.llmUsage.push(kopie(a.llmUsage[1]), kopie(a.llmUsage[1]));
      if (defekt === "buchfehlt") delete a.testKostenTage;
      const before = JSON.stringify(a);
      assert.throws(() => T.pruefeKosten(a, 255, day), /nachlauf-kosten-unklar/, defekt);
      assert.equal(JSON.stringify(a), before);
    }
    const h = fixture(); h.s.auth.llmUsage = auth.llmUsage; h.s.auth.testKostenTage = auth.testKostenTage;
    h.counter = 255; h.config.testKosten.version = 1;
    const r = await T.ausfuehren(h.args);
    assert.equal(r.grund, "nachlauf-konfiguration-abweichend");
    assert.equal(h.calls.length, 0); assert.equal(h.receipts.length, 0);
  });
  await test("Neue Kostenluecke nach erstem Modell sperrt den zweiten ohne Wiederholung", async () => {
    const h = fixture(), build = h.args.deps.build;
    h.args.deps.build = async (...args) => { const r = await build(...args); h.counter++; return r; };
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, false); assert.equal(r.grund, "nachlauf-kosten-unklar");
    assert.equal(h.calls.length, 1); assert.equal(r.gespeichert, 1); assert.equal(h.receipts.at(-1).status, "failed");
  });
  await test("Gespeicherter Text bleibt nach Briefingfehler einzeln quittiert, fehlende Arbeit wird nicht wiederholt", async () => {
    const h = fixture();
    h.args.deps.materialisiereBriefing = async () => {
      throw new Error("speicher-gestoert");
    };
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, false); assert.equal(r.gespeichert, 1); assert.equal(h.calls.length, 1);
    const result = r.results.find(x => x.gespeichert);
    assert.equal(result.userId, h.calls[0]); assert.equal(result.grund, "nachlauf-netz-speicher-oder-antwortfehler");
    const receipt = require("../lib/helmut/blob-relational").relationalRowToProcessRun(h.receipts.at(-1));
    const einzel = receipt.mandatsErgebnisse.find(x => x.mandatHash === D.hash(result.userId));
    assert.equal(einzel.lageGespeichert, true); assert.equal(einzel.briefingGespeichert, false);
    assert.equal(receipt.mandatsErgebnisse.length, 500);
    assert.equal(h.rows.filter(x => x.user_id === result.userId).length, 1);
  });
  await test("Modellfehler stoppt, ein fehlender Quellennachweis bleibt ehrlich offen", async () => {
    for (const reason of ["ai-unavailable", "no-current-sources"]) {
      const h = fixture(); let calls = 0;
      h.args.deps.build = async () => { calls++; return { available: false, reason }; };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.gespeichert, 0);
      assert.equal(r.ok, reason === "no-current-sources");
      assert.equal(calls, reason === "no-current-sources" ? 478 : 1);
    }
  });
  await test("Nichtmodell-Stopps werden fest klassifiziert und verraten keinen freien Fehlertext", async () => {
    for (const [reason, erwartet] of [["store-error", "nachlauf-speicherfehler"],
      ["generating", "nachlauf-mandat-bereits-aktiv"], ["budget", "nachlauf-kostenstopp"],
      ["GEHEIMER_SPEICHERTEXT", "nachlauf-textfehler-unbekannt"]]) {
      const h = fixture(); let builds = 0;
      h.args.deps.build = async () => { builds++; return { available: false, reason }; };
      const r = await T.ausfuehren(h.args);
      assert.equal(builds, 1); assert.equal(r.ok, false); assert.equal(r.grund, erwartet);
      assert.equal(r.gespeichert, 0); assert.equal(h.receipts.at(-1).status, "failed");
      assert.equal(h.receipts.at(-1).reason, erwartet); assert.equal(h.receipts.at(-1).failed_count, 1);
      assert(!JSON.stringify({ r, receipts: h.receipts }).includes("GEHEIMER"));
    }
  });
  await test("Bereits verwendete Laufkennung erzeugt keinen zweiten Lauf", async () => {
    const h = fixture(); h.receipts.push({ run_id: h.args.runId });
    const r = await T.ausfuehren(h.args);
    assert.equal(r.grund, "nachlauf-kennung-bereits-verwendet"); assert.equal(h.calls.length, 0); assert.equal(h.locks.length, 0);
  });
  await test("Quellenablehnung laesst andere Mandate weiterarbeiten und bleibt im Gesamtergebnis rot", async () => {
    const h = fixture(), build = h.args.deps.build; let abgelehnt;
    h.args.deps.build = async (p, opts) => {
      if (!abgelehnt) { abgelehnt = p.id; await opts.beforeGenerate(p.id);
        return { available: false, reason: "ai-text-source-support",
          diagnose: { absatz: 1, fehler: ["profilbezug-fehlt", "GEHEIMER_TEXT"] } }; }
      return build(p, opts);
    };
    const r = await T.ausfuehren(h.args);
    assert.equal(r.ok, false); assert.equal(r.grund, "nachlauf-qualitaetsfehler");
    assert.equal(r.qualitaetsfehler, 1); assert.equal(r.gespeichert, 477);
    assert.equal(r.results.length, 500); assert.equal(h.receipts.at(-1).failed_count, 1);
    const q = h.receipts.at(-1).telemetrie.mandatsErgebnisse.find(x => x.mandatHash === D.hash(abgelehnt));
    assert.deepEqual(q.diagnose, { absatz: 1, fehler: ["profilbezug-fehlt"] });
    assert(!JSON.stringify(h.receipts).includes("GEHEIMER"));
    // Neue manuelle Laufkennung: bestaetigte Ablehnung desselben Commits nicht
    // erneut generieren, auch wenn sie jetzt ganz vorne im Fehlbestand liegt.
    h.args.runId = "nachlauf500-987654321";
    h.args.deps.build = async () => { throw new Error("Abgelehntes Mandat darf nicht erneut zum Modell"); };
    const next = await T.ausfuehren(h.args);
    assert.equal(next.grund, "nachlauf-qualitaetsfehler"); assert.equal(next.gespeichert, 0);
    assert.equal(next.results.find(x => x.userId === abgelehnt).bereitsAbgelehnt, true);
  });
  await test("Geaenderte Profile und gespeicherte Texte schlagen die Nachkontrolle fehl", async () => {
    for (const type of ["profile", "text"]) {
      const h = fixture(), build = h.args.deps.build;
      h.args.deps.build = async (...args) => { const r = await build(...args); h.stepMs = 240000;
        if (type === "profile") h.s.mandate[0].updated_at = "veraendert";
        else h.rows[0].payload.paragraphs[0].text = "veraendert";
        return r;
      };
      const r = await T.ausfuehren(h.args);
      assert.equal(r.ok, false); assert.match(r.grund, /verae?ndert/);
    }
  });
  await test("Konfiguration akzeptiert die neue3/6-Politik und die alte2/4-Regel, sperrt aber unbekannte Paare", async () => {
    const basis = () => ({ ...fixture().config, testKosten: { version: 3, aktiv: true, limitUsd: 6,
      maxManualCalls: null, maxWindowMs: null, unbekanntBleibtReserviert: true } });
    assert.doesNotThrow(() => T.pruefeConfig(basis(), SHA));
    assert.doesNotThrow(() => T.pruefeConfig({ ...basis(), testKosten: { version: 2, aktiv: true, limitUsd: 4,
      maxManualCalls: null, maxWindowMs: null, unbekanntBleibtReserviert: true } }, SHA));
    for (const testKosten of [{ version: 2, aktiv: true, limitUsd: 6 }, { version: 3, aktiv: true, limitUsd: 4 },
      { version: 2, aktiv: true, limitUsd: 5 }, { version: 3, aktiv: false, limitUsd: 6, maxManualCalls: null,
        maxWindowMs: null, unbekanntBleibtReserviert: true }])
      assert.throws(() => T.pruefeConfig({ ...basis(), testKosten }, SHA), /nachlauf-konfiguration-abweichend/);
  });
  console.log(`${passed}/${passed} Textnachlauf Testgruppen bestanden. Alle Modellantworten waren lokale Fixtures.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
