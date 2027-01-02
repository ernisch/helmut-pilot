"use strict";
// Echter Morgenhandler, Resolver, Fairness, Quittung und Paketmaterialisierer.
// Nur Speichertransport, Uhr, Briefingbau und Zustellung sind lokale Attrappen.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { briefingLaufGesperrt, ausgabeAntwort } = require("./hetzner-app-direkt");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const S = require("../lib/helmut/storage");
const F = require("../lib/helmut/cron-fairness");
const B = require("../lib/helmut/briefing-speicher");
const L = require("../lib/helmut/briefing-lauf");
const E = require("../lib/helmut/lage-quellenbeleg");
const Q = require("../lib/helmut/lage-textqualitaet");
const T = require("../lib/helmut/tenant-context");
const day = "2026-09-17", startMs = Date.parse(day + "T05:00:00Z");
const serverPath = path.join(__dirname, "../server.js"), source = fs.readFileSync(serverPath, "utf8");
const start = source.indexOf('  if (url.pathname === "/api/cron/morning-briefing") {');
const end = source.indexOf('  if (url.pathname === "/api/cron/pipeline") {', start);
const ws = source.indexOf("async function runCronForTenants("), we = source.indexOf("\n}\n", ws) + 3;
const ks = source.indexOf("function paketKandidateneingang(");
const ke = source.indexOf("\nconst AUSSAGEN_DATEN", ks);
assert(start > 0 && end > start && ws > 0 && ks > 0 && ke > ks);
const script = new vm.Script(source.slice(ws, we) + source.slice(ks, ke)
  + "\n(async () => {\n" + source.slice(start, end) + "\n})()");
const clone = value => structuredClone(value);
const clean = value => JSON.parse(JSON.stringify(value));
const profile = { id: "local-a", committees: ["Bildung"] };
const primaryItem = { id: "vg-test", sourceIds: ["rd-fixture"], sourceUrl: "https://example.org/kita" };
const briefing = { available: true, items: [{ title: "Kita Beratung" }],
  currentHelmutState: { profileId: profile.id, status: "fresh", qualityStatus: "valid",
    items: [primaryItem], primaryVorgangId: primaryItem.id, primaryItem,
    tagesAnlass: { art: "neue-quelle", documentIds: ["rd-fixture"],
      text: "Synthetischer Tagesanlass nur für den Speichertest." } }, currentRadarState: {} };
function lage(id) {
  const quellen = [{ vorgang_id: "vg-test", quellenbelege: [
    { quelle_id: "q-test", titel: "Das Kabinett beraet ueber Kita Standards.", auszug: "", url: "https://example.org/kita" },
    { quelle_id: "q-other", titel: "Ein Verband legt einen Vorschlag zur Lehrerausbildung vor.", auszug: "", url: "https://example.org/lehrer" }
  ] }];
  const paragraphs = quellen[0].quellenbelege.map(q => ({ text: q.titel, vorgang_ids: ["vg-test"] }));
  const review = { vergleiche: [{ erster_absatz: 0, zweiter_absatz: 1, eigenstaendige_sachverhalte: true,
    pruefbegruendung: "Kita Standards und Lehrerausbildung sind eigenstaendige Sachverhalte." }],
    pruefungen: paragraphs.map((_, absatz) => ({ absatz, quelle_id: quellen[0].quellenbelege[absatz].quelle_id,
      belegfeld: "titel", vollstaendig_belegt: true, themenrein: true, profilbezug: true,
      textart: "konkreter_sachverhalt", pruefbegruendung: "Konkrete Beratung mit Bezug zum Bildungsausschuss." })) };
  const checked = Q.pruefe(paragraphs, quellen, review);
  assert.equal(checked.ok, true);
  return { id: `bf-${id}-lage-${day}`, user_id: id, slot: "lage", generated_at: day + "T06:00:00Z",
    payload: { ...checked, paragraphs: checked.paragraphs, qualitaet: checked.qualitaet, quellen,
      quellenVersion: E.VERSION, quellenHash: E.hashEingabe(quellen), koSetHash: "a".repeat(32) } };
}
function state() { return { rows: new Map(), fairness: {}, writes: [], pushes: [], telemetry: [], starts: [] }; }
async function run(profiles = [profile], options = {}) {
  const saved = options.saved || state(); let now = options.nowMs || startMs; const calls = [];
  const kandidateneingaenge = new Map();
  const st = {
    assertTenant: S.assertTenant,
    getBriefingFenstergrundlage: async (id, tag) => {
      const row = saved.rows.get(`bf-${id}-${B.SLOT}-${tag}`);
      return row ? { id: row.id, user_id: row.user_id, slot: row.slot,
        generated_at: row.generated_at, briefing: clone(row.payload.briefing), inhaltHash: row.payload.inhaltHash,
        profilHash: row.payload.profilHash, erzeugtAm: row.payload.erzeugtAm } : null;
    },
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, tag) => {
      if (options.readError && slot === B.SLOT) throw new Error("offline-read-error");
      const row = saved.rows.get(`bf-${id}-${slot}-${tag}`);
      if (options.noReadback && slot === B.SLOT && row) return null;
      if (options.foreignReadback && slot === B.SLOT && row) return { ...clone(row), user_id: "foreign" };
      return clone(row || null);
    },
    insertRenderedBriefingV3: async row => {
      if (options.writeError) throw new Error("offline-write-error");
      if (saved.rows.has(row.id)) return { saved: false, reason: "existing-result" };
      saved.rows.set(row.id, clone(row)); saved.writes.push(row.slot); return { saved: true };
    },
    ergaenzeUnvollstaendigesBriefing: async (before, after) => {
      if (options.casConflict) throw new Error("briefing-ergaenzung-konflikt-oder-unklar");
      assert.deepEqual(saved.rows.get(before.id), before); assert.equal(before.payload.pruefung.strukturellVollstaendig, false);
      assert.deepEqual(after.payload.vorherigerStand, before);
      saved.rows.set(after.id, clone(after)); saved.writes.push(after.slot); return { saved: true };
    },
    saveRenderedBriefingV3: async row => {
      saved.writes.push(row.slot);
      if (!options.receiptError) saved.rows.set(row.id, clone(row));
      return { saved: true };
    }
  };
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const context = vm.createContext({
    require: createRequire(serverPath), Date: Clock, console: options.konsole || { log() {}, warn() {}, error() {} },
    releaseWartung: require("../lib/helmut/release-wartung"), ...require("../lib/helmut/redact"),
    request: {}, response: {}, url: new URL("http://localhost/api/cron/morning-briefing" + (options.query || "")),
    authorizeCron: () => true, handleAsync: (_r, fn) => fn(), storageModul: st,
    koScanLimit: 500, listKnowledgeObjects: async () => assert.fail("Kandidatenbau ist hier ersetzt"),
    briefingFrische: { ...require("../lib/helmut/briefing-frische"), vertragAktiv: () => options.contract !== false }, briefingLauf: L,
    quellenTagesbetrieb: require("../lib/helmut/quellen-tagesbetrieb"),
    withTimeout: (p, ms, label) => {
      // Nur fuer den Regressionstest: einen ECHTEN Zeitlimit-Abbruch nachstellen,
      // ohne die Attrappen-Promise zu beenden (wie Promise.race im Original).
      if ((options.timeoutBuild && label === "cron-briefing-build")
        || (options.timeoutLage && label === "morgen-lage-ansicht"))
        return Promise.reject(new Error(`Timeout nach ${ms}ms: ${label}`));
      return p;
    }, sendBriefingReadyPush: async b => {
      saved.pushes.push(clone(b));
      if (options.pushError) throw new Error("offline-push-error");
      return options.pushResult || { skipped: true };
    }, istPushPersistenzfehler: require("../lib/helmut/push").istPushPersistenzfehler,
    tenantContext: { resolveCronTenants: () => T.resolveCronTenants({ listProfiles: async () => {
      if (options.listError) throw new Error("offline-list-error"); return profiles;
    } }) },
    activeProfile: async id => options.currentProfiles?.[id] || profiles.find(p => p.id === id),
    validateProfile: p => ({ disabled: !T.isActiveMandate(p) }),
    buildV3Briefing: async (p, _id, opts) => {
      assert.equal(typeof opts.leseKandidaten, "function");
      kandidateneingaenge.set(p.id, opts);
      calls.push(p.id); now += options.advanceMs || 0;
      // Der reale Store wirft bei einem Supabase-Ausfall genau diese Form.
      if (options.buildStoreError) throw new Error("Supabase storage failed (521): edge unavailable");
      if (options.buildMessage) throw new Error(options.buildMessage);
      if (options.buildError === true || options.buildError === p.id) throw new Error("offline-build-error");
      const b = clone(options.briefing || briefing); b.currentHelmutState.profileId = p.id; return b; },
    buildLageBriefing: async (p, opts) => {
      assert.equal(opts.cacheOnly, true);
      assert.equal(opts.leseKandidaten, kandidateneingaenge.get(p.id).leseKandidaten);
      assert.equal(opts.leseQuellen, kandidateneingaenge.get(p.id).leseQuellen);
      return B.lageAusgabe(saved.rows.get(`bf-${p.id}-lage-${day}`)?.payload)
        || { available: false, paragraphs: [], vorgaenge: [] };
    },
    cronFairness: { ...F, fairnessEnabled: () => options.fairness !== false,
      runTenantsFairly: args => F.runTenantsFairly({ ...args, now: () => now }) },
    readCronFairnessState: async () => ({ ok: !options.fairnessError, state: clone(saved.fairness) }),
    saveCronFairnessState: async patch => { saved.fairness = F.mergeState(saved.fairness, clean(patch), { nowMs: now });
      return { ok: true, state: clone(saved.fairness) }; },
    accounts: { recordSystemError: async () => {} }, helmutRunId: () => options.runId || "morning-local",
    // Speicherschutz deterministisch: im Offline-Lauf wird NIE vertagt, es sei denn ein
    // Test setzt eine Vertagung ausdruecklich. Die echte Messung ist umgebungsabhaengig
    // und hat in einem Test nichts zu suchen.
    speicherSchutz: options.speicherSchutz || { VERTAGUNGSGRUND: "speicherdruck",
      pruefe: () => ({ erlaubt: true, vertagen: false, grund: "speicher-frei" }) },
    helmutExecLocation: () => "local", recordProcessRun: async entry => {
      const auth = { processRuns: [] };
      return S.recordProcessRun(entry, { relationalAktiv: true, readAuth: async () => auth, writeAuth: async () => {},
        insertRelational: async row => { saved.telemetry.push(clone(row)); } });
    },
    // Der Startbeleg hat eine eigene Ablage: er darf die Endquittung nicht verdraengen
    // (die Tests unten pruefen `telemetry[0]` als Abschluss des Laufs).
    recordProcessRunStart: async entry => {
      const auth = { processRuns: [] };
      return S.recordProcessRunStart(entry, { relationalAktiv: true, readAuth: async () => auth, writeAuth: async () => {},
        insertRelational: async row => { saved.starts.push(clone(row)); } });
    }
  });
  return { response: clean(await script.runInContext(context)), saved, calls, now };
}
let passed = 0;
const filter = process.argv.find(v => v.startsWith("--filter="))?.slice("--filter=".length);
async function test(name, fn) {
  // Bei einer ausdruecklichen Einzelfallauswahl keine historischen
  // Kapazitaetsfaelle nebenbei starten; deren Nachweise bleiben gueltig.
  if (filter && /\b(?:100|500)\b/.test(name)) return;
  if (filter && !new RegExp(filter).test(name)) return;
  await fn(); passed++; console.log("PASS " + name);
}
(async () => {
  await test("Protokoll des Morgenlaufs nennt Ausgang, aber weder Mandat noch Fehlertext", async () => {
    const zeilen = [], schreibe = (...w) => zeilen.push(w.join(" "));
    const r = await run([profile], { buildMessage: `Profil ${profile.id} (a@beispiel.example): Haltung zur Rente`,
      receiptError: true, konsole: { log: schreibe, warn: schreibe, error: schreibe } });
    const text = zeilen.join("\n");
    assert.match(text, /BAUFEHLER mandat=k-[0-9a-f]{10} reason=build-error fehler=unknown/);
    assert.match(text, /FRISCHEBELEG NICHT PERSISTIERT mandat=k-[0-9a-f]{10} /);
    assert.match(text, /\/fairness\] geplant=k-[0-9a-f]{10} begonnen=k-[0-9a-f]{10} /);
    for (const spur of [profile.id, "beispiel.example", "Haltung", "Rente"]) assert(!text.includes(spur), spur + ": " + text);
    assert(JSON.stringify(r.response).includes("Haltung zur Rente"), "Die geschuetzte Mandatsantwort behaelt den Text");
  });
  await test("Ganztags-Lage beurteilt Quellen am Berliner Redaktionsschluss", async () => {
    const { run: lageLauf } = require("./lage-cron-testhilfe");
    const nowMs = Date.parse("2026-11-19T05:55:20Z");
    const quellenBis = Date.parse("2026-11-19T05:45:00Z");
    let abfrage;
    const r = await lageLauf([profile], { nowMs, query: "betrieb=24h", leseVersorgung: async args => {
      abfrage = args;
      return { version: 1, zustand: args.quellenBis === quellenBis ? "kein-bekannter-rueckstand" : "offen" };
    } });
    assert.equal(abfrage?.mandat, profile.id);
    assert.equal(abfrage?.jetztMs, nowMs);
    assert.equal(abfrage?.quellenBis, quellenBis);
    assert.equal(r.response.vollstaendig, true);
  });
  await test("Morgenlauf speichert ein Paket und zaehlt fehlende Lage nicht als Vollversorgung", async () => {
    const r = await run();
    assert(r.saved.rows.has(`bf-${profile.id}-${B.SLOT}-${day}`));
    assert.equal(r.response.frischevertrag.belegt, 0);
    assert.equal(r.response.frischevertrag.unvollstaendig, 1);
    assert.equal(r.saved.rows.get(L.laufId(profile.id, day)).payload.status, L.STATUS_INCOMPLETE);
    assert.equal(r.saved.pushes.length, 0);
    assert.equal(r.response.versorgung.paketeGespeichert, 1);
    assert.equal(r.response.versorgung.vollstaendigePakete, 0);
    assert.equal(r.response.versorgung.fehlt, 1);
    assert.equal(r.saved.telemetry[0].status, "partial");
    assert.equal(r.response.ok, false, "ein unvollstaendiges Morgenpaket ist kein erfolgreicher Gesamtabschluss");
    assert.equal(r.response.status, "partial");
    assert.equal(r.response.vollstaendig, false);
    assert.equal(r.response.reason, "morgenversorgung-unvollstaendig");
  });
  await test("Spaeter gespeicherte Lage ergaenzt dasselbe Paket ohne zweiten Push", async () => {
    const first = await run(), before = clone(first.saved.rows.get(`bf-${profile.id}-${B.SLOT}-${day}`));
    const l = lage(profile.id); first.saved.rows.set(l.id, l);
    const second = await run([profile], { saved: first.saved, nowMs: startMs + 3600000, runId: "second" });
    assert.equal(second.response.versorgung.vollstaendig, true);
    assert.equal(second.response.versorgung.versorgt, 1);
    assert.equal(second.saved.telemetry.at(-1).status, "success");
    assert.equal(second.response.ok, true);
    assert.equal(second.response.status, "success");
    assert.equal(second.response.vollstaendig, true);
    assert.equal(second.response.reason, undefined);
    const row = second.saved.rows.get(before.id);
    assert.deepEqual(row.payload.vorherigerStand, before);
    assert.equal(row.payload.pruefung.bestanden, false);
    assert.equal(second.response.versorgung.fachlicheAbnahme, "offen");
    assert.equal(second.saved.pushes.length, 1);
    assert.equal(second.saved.writes.filter(s => s === L.SLOT_ERFOLG).length, 2);
    const receipt = second.saved.rows.get(L.laufId(profile.id, day)).payload;
    const A = require("../lib/helmut/briefing-ausgabebeleg");
    assert.equal(A.quittiert(receipt, row), true);
    assert.equal(A.quittiert(receipt, before), false, "derselbe Briefinginhalt bindet keine andere Lageversion");
    const writes = second.saved.writes.length;
    const third = await run([profile], { saved: second.saved, nowMs: startMs + 7200000, runId: "third" });
    assert.equal(third.response.versorgung.vollstaendig, true);
    assert.equal(third.saved.writes.length, writes);
    assert.equal(third.saved.pushes.length, 1);
  });
  await test("Quittung und Push folgen dem gespeicherten Inhalt bei eingefrorenem vollstaendigem Paket", async () => {
    const saved = state(), l = lage(profile.id); saved.rows.set(l.id, l);
    const first = await run([profile], { saved });
    const different = { ...briefing, currentHelmutState: { tagesAnlass: { art: "neue-quelle", documentIds: ["rd-fixture"], text: "Synthetischer Tagesanlass nur für den Speichertest." }, primaryVorgangId: "vg-new" } };
    assert.notEqual(L.inhaltsSignatur(briefing), L.inhaltsSignatur(different));
    const second = await run([profile], { saved, briefing: different, nowMs: startMs + 3600000, runId: "second" });
    assert.equal(second.response.frischevertrag.wiederholungen, 1);
    assert.equal(saved.pushes.length, 1);
    assert.equal(second.response.versorgung.versorgt, 1);
    assert.equal(saved.rows.get(`bf-${profile.id}-${B.SLOT}-${day}`).payload.briefing.currentHelmutState.primaryVorgangId, "vg-test");
  });
  await test("Alte Quittung ohne Inhaltsbindung blockiert nicht und wird mit echtem Beleg erneuert", async () => {
    // Der Fensterbeleg ist ein Relevanzfilter, keine Auslieferungssperre. Eine
    // historische Quittung ohne Inhaltsbindung darf den Morgenlauf deshalb nicht
    // scheitern lassen. Sie wird NICHT als Fensterbeweis verwendet, sondern durch
    // einen neuen, gegen das tatsaechlich gespeicherte Paket geprueften Beleg ersetzt.
    const first = await run(), id = L.laufId(profile.id, day);
    const packetId = `bf-${profile.id}-${B.SLOT}-${day}`;
    delete first.saved.rows.get(id).payload.ausgabeBeleg;
    const before = clone(first.saved.rows.get(id));
    assert.equal(before.payload.ausgabeBeleg, undefined);
    const second = await run([profile], { saved: first.saved, nowMs: startMs + 3600000, runId: "beleg-upgrade" });
    const upgraded = second.saved.rows.get(id);
    assert.notDeepEqual(upgraded, before, "die ungebundene Altquittung bleibt nicht als Fensterbeweis stehen");
    const A = require("../lib/helmut/briefing-ausgabebeleg");
    assert.equal(upgraded.payload.status, L.STATUS_INCOMPLETE);
    assert.equal(upgraded.payload.ausgabeBeleg?.version, 2);
    assert.equal(A.quittiert(upgraded.payload, second.saved.rows.get(packetId)), true, "der neue Beleg bindet das echte Paket");
    assert.equal(second.response.frischevertrag.belegt, 0);
    assert.equal(second.saved.pushes.length, 0);
  });
  for (const mode of ["writeError", "readError", "noReadback", "foreignReadback"]) {
    await test("Paketfehler ist weder Erfolgsquittung noch Zustellung: " + mode, async () => {
      const r = await run([profile], { [mode]: true });
      assert.equal(r.response.versorgung.versorgt, 0);
      assert.equal(r.response.versorgung.paketeGespeichert, 0);
      assert.equal(r.response.frischevertrag.belegt, 0);
      assert.equal(r.saved.telemetry[0].status, "failed");
      assert.equal(r.saved.telemetry[0].failed_count, 1);
      assert.equal(r.response.ok, false);
      assert.equal(r.response.status, "failed");
      assert.equal(r.response.vollstaendig, false);
      assert(!r.saved.rows.has(`bf-${profile.id}-${L.SLOT_ERFOLG}-${day}`));
      assert.equal(r.saved.pushes.length, 0);
    });
  }
  await test("Konflikt bei Ergaenzung erhaelt den alten Stand und meldet keinen Erfolg", async () => {
    const first = await run(), id = `bf-${profile.id}-${B.SLOT}-${day}`, before = clone(first.saved.rows.get(id));
    const l = lage(profile.id); first.saved.rows.set(l.id, l);
    const second = await run([profile], { saved: first.saved, casConflict: true, nowMs: startMs + 3600000 });
    assert.equal(second.response.versorgung.versorgt, 0);
    assert.equal(second.response.frischevertrag.belegt, 0);
    assert.equal(second.saved.telemetry.at(-1).status, "failed");
    assert.deepEqual(second.saved.rows.get(id), before);
    assert.equal(second.saved.pushes.length, 0);
  });
  await test("Parallele Quittungen publizieren atomar genau eine Paketversion und behalten den Vorbeleg", async () => {
    const { saved } = await run(), id = L.laufId(profile.id, day), before = clone(saved.rows.get(id));
    const old = saved.rows.get(before.payload.ausgabeBeleg.paketId);
    const newer = clone(old), late = new Date(startMs + 31 * 60000);
    newer.generated_at = newer.payload.erzeugtAm = late.toISOString();
    newer.payload.vorherigerStand = old;
    saved.rows.set(newer.id, newer);
    const A = require("../lib/helmut/briefing-ausgabebeleg");
    assert.equal(A.quittiert(before.payload, newer), false);
    let arrivals = 0, unblock;
    const waiting = new Promise(resolve => { unblock = resolve; });
    const storage = {
      listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (owner, slot, dayKey) => clone(saved.rows.get(`bf-${owner}-${slot}-${dayKey}`) || null),
      saveRenderedBriefingV3: row => S.saveRenderedBriefingV3(row, {
        bereit: true, lese: storage.getRenderedBriefingV3, request: async (url, opts) => {
          const filters = new URL(url, "https://local.invalid").searchParams;
          assert.equal(opts.method, "PATCH");
          assert.equal(filters.get("id"), `eq.${id}`);
          assert.equal(filters.get("user_id"), `eq.${profile.id}`);
          assert.equal(filters.get("slot"), `eq.${L.SLOT_ERFOLG}`);
          assert.equal(filters.get("generated_at"), `eq.${before.generated_at}`);
          if (++arrivals === 2) unblock();
          await waiting;
          if (`eq.${saved.rows.get(id).generated_at}` !== filters.get("generated_at")) return [];
          const committed = { ...clone(before), ...JSON.parse(opts.body) };
          saved.rows.set(id, committed);
          return [clone(committed)];
        }
      })
    };
    const publish = seconds => L.schreibeQuittung(storage, L.quittung({ tenantId: profile.id, berlinTag: day,
      status: L.STATUS_INCOMPLETE, erzeugtAm: new Date(late.getTime() + seconds * 1000),
      signatur: L.inhaltsSignatur(newer.payload.briefing), ausgabeBeleg: A.ausPaket(newer, 2) }));
    const results = await Promise.all([publish(1), publish(2)]);
    assert.equal(results.filter(r => r.verifiziert).length, 1);
    const current = L.ausZeile(saved.rows.get(id));
    assert.deepEqual(current.vorherigeQuittung, before.payload);
    assert.equal(A.quittiert(current, newer), true);
    assert(Date.parse(current.erzeugtAm) > startMs + 30 * 60000, "eine spaete Quittung behaelt ihre tatsaechliche Zeit");
    assert.equal(A.quittiert(current, old), false);
  });
  await test("Unbestaetigte Quittung bleibt trotz vollstaendig gespeichertem Paket fehlgeschlagen", async () => {
    const saved = state(), l = lage(profile.id); saved.rows.set(l.id, l);
    const r = await run([profile], { saved, receiptError: true });
    assert.equal(r.response.versorgung.vollstaendigePakete, 1);
    assert.equal(r.response.frischevertrag.belegt, 0);
    assert.equal(r.response.versorgung.versorgt, 0);
    assert.equal(r.saved.telemetry[0].status, "failed");
    assert.equal(r.response.fairness.erfolgreich.length, 0);
    assert.equal(r.saved.pushes.length, 0);
  });
  await test("Leeres Briefing bleibt ein gespeicherter Leerstand ohne Vollversorgung", async () => {
    const r = await run([profile], { briefing: { available: false, items: [], currentHelmutState: { tagesAnlass: { art: "neue-quelle", documentIds: ["rd-fixture"], text: "Synthetischer Tagesanlass nur für den Speichertest." },}, currentRadarState: {} } });
    assert.equal(r.response.versorgung.paketeGespeichert, 1);
    assert.equal(r.response.versorgung.vollstaendigePakete, 0);
    assert.equal(r.saved.telemetry[0].status, "partial");
  });
  await test("Alte Quellenversion wird nicht durch ein gespeichertes strukturelles Gruen akzeptiert", async () => {
    const saved = state(), l = lage(profile.id); saved.rows.set(l.id, l);
    await run([profile], { saved });
    const row = saved.rows.get(`bf-${profile.id}-${B.SLOT}-${day}`);
    row.payload.lage.quellenVersion = E.VERSION - 1;
    row.payload.quellenStand = require("../lib/helmut/tagespaket-auslieferung").quellenStand(row.payload);
    row.payload.inhaltHash = B.inhaltHash(row.payload);
    const before = clone(row);
    const r = await run([profile], { saved, nowMs: startMs + 3600000 });
    assert.equal(r.response.versorgung.vollstaendigePakete, 0, "die alte Quellenversion gilt nicht als vollstaendig");
    // Ein unbeweisbares Fenster sperrt die Auslieferung nicht mehr (Relevanzfilter
    // statt Sperre); der Lauf bleibt wegen der alten Quellenversion ehrlich partial.
    assert.equal(r.saved.telemetry.at(-1).status, "partial");
    assert.equal(r.response.ok, false);
    assert.equal(r.response.status, "partial");
    assert.deepEqual(saved.rows.get(row.id), before, "Kein automatisches Umschreiben vollstaendiger Altbelege");
  });
  await test("500 aktive Profile behalten den vollen Nenner bei Zeitende und gespeicherter Fortsetzung", async () => {
    const profiles = Array.from({ length: 500 }, (_, i) => ({ ...profile, id: `local-${String(i).padStart(3, "0")}` }));
    profiles.push({ id: "inactive", aktiv: false }, { id: "deleted", deletedAt: day });
    const first = await run(profiles, { advanceMs: 20000 });
    assert.equal(first.response.versorgung.ziel, 500);
    assert(first.calls.length > 0 && first.calls.length < 500);
    assert.equal(first.response.versorgung.paketeGespeichert, first.calls.length);
    assert.equal(first.response.versorgung.fehlt, 500);
    assert.equal(first.saved.telemetry[0].status, "partial");
    assert.equal(first.response.ok, false);
    assert.equal(first.response.status, "partial");
    assert.equal(first.response.vollstaendig, false);
    const second = await run(profiles, { saved: first.saved, nowMs: first.now + 1000, advanceMs: 20000, runId: "second" });
    assert(second.calls.every(id => !first.calls.includes(id)));
    assert.equal(second.response.versorgung.ziel, 500);
  });
  await test("500 vollstaendige gespeicherte Pakete ergeben ausschliesslich technischen Erfolg", async () => {
    const profiles = Array.from({ length: 500 }, (_, i) => ({ ...profile, id: `local-${String(i).padStart(3, "0")}` }));
    const saved = state(); for (const p of profiles) { const l = lage(p.id); saved.rows.set(l.id, l); }
    const r = await run(profiles, { saved });
    assert.equal(r.response.versorgung.versorgt, 500);
    assert.equal(r.saved.telemetry[0].processed_count, 500);
    assert.equal(r.saved.telemetry[0].failed_count, 0);
    assert.equal(r.saved.telemetry[0].deferred_count, 0);
    assert.equal(r.response.versorgung.quittungen, 500);
    assert.equal(r.response.versorgung.paketeGespeichert, 500);
    assert.equal(r.response.versorgung.vollstaendig, true);
    assert.equal(r.response.ok, true);
    assert.equal(r.response.status, "success");
    assert.equal(r.response.vollstaendig, true);
    assert.equal(r.response.versorgung.fachlicheAbnahme, "offen");
    assert.equal(r.saved.telemetry[0].status, "success");
  });
  for (const mode of ["fairnessError", "fairness"]) {
    await test("Keine Facharbeit ohne bestaetigte Fortsetzung: " + mode, async () => {
      const r = await run([profile], { [mode]: mode === "fairness" ? false : true });
      assert.equal(r.calls.length, 0); assert.equal(r.saved.writes.length, 0);
      assert.equal(r.saved.telemetry[0].status, "failed");
    });
  }
  await test("Listenfehler ist kein erfolgreicher Leerlauf; Deaktivierung startet keinen Bau", async () => {
    const r = await run([profile], { listError: true });
    assert.equal(r.saved.telemetry[0].status, "failed");
    assert.equal(r.response.versorgung.vollstaendig, false);
    assert.equal(r.response.ok, false);
    assert.equal(r.response.status, "failed");
    assert.equal(r.response.reason, "mandanten-liste-nicht-ladbar", "der urspruengliche Fehlergrund bleibt erhalten");
    const empty = await run([{ ...profile, aktiv: false }]);
    assert.equal(empty.saved.telemetry[0].status, "success"); assert.equal(empty.calls.length, 0);
    assert.equal(empty.response.ok, true);
    assert.equal(empty.response.status, "success");
    assert.equal(empty.response.vollstaendig, true);
    const changed = await run([profile], { currentProfiles: { [profile.id]: { ...profile, aktiv: false } } });
    assert.equal(changed.calls.length, 0); assert.equal(changed.response.versorgung.vollstaendig, false);
  });
  await test("Baufehler traegt den echten Grund: Speicherstoerung statt build-timeout", async () => {
    // Belegt 06.12.2026: ein 34-Sekunden-Lauf mit Supabase-521 wurde als
    // "build-timeout" gemeldet (Limit 60 s). Jeder Grund wird jetzt korrekt benannt.
    const store = await run([profile], { buildStoreError: true });
    assert.equal(store.response.results[0].reason, "store-error");
    assert.equal(store.response.results[0].ok, false);
    assert.equal(store.response.results[0].bounded, true);
    // Der echte Text muss in der Mandatsantwort stehen, nicht nur ein Sammellabel.
    assert.ok(String(store.response.results[0].fehler).startsWith("Supabase storage failed (521)"));
    const generic = await run([profile], { buildError: true });
    assert.equal(generic.response.results[0].reason, "build-error");
    assert.equal(generic.response.results[0].ok, false);
    assert.equal(generic.response.results[0].fehler, "offline-build-error");
    // Betriebsbefund 06.12.2026: die Fehlerquittung trug nur das Sammellabel
    // "build-error". Der echte Grund muss in der Ablage selbst stehen, sonst ist
    // ein Baufehler spaeter nicht von einem Quellenstand-Problem zu trennen.
    const fehlerQuittung = generic.saved.rows.get(`bf-${profile.id}-morgenlage-fehler-${day}`);
    assert.ok(fehlerQuittung, "Fehlerquittung muss geschrieben werden");
    assert.equal(fehlerQuittung.payload.status, "fehler");
    assert.equal(fehlerQuittung.payload.grund, "build-error: offline-build-error");
    const storeQuittung = store.saved.rows.get(`bf-${profile.id}-morgenlage-fehler-${day}`);
    assert.ok(String(storeQuittung?.payload.grund || "").startsWith("store-error: Supabase storage failed (521)"),
      String(storeQuittung?.payload.grund));
    const timeout = await run([profile], { timeoutBuild: true });
    assert.equal(timeout.response.results[0].reason, "build-timeout");
    assert.equal(timeout.response.results[0].ok, false);
    // Keiner der drei Faelle darf ein Paket oder eine falsche Abnahme erzeugen.
    for (const r of [store, generic, timeout]) {
      assert.equal(r.response.frischevertrag.belegt, 0);
      assert.equal(r.response.versorgung.paketeGespeichert, 0);
    }
  });
  await test("Baufehler sperrt mit eigener Fehlerquittung den zweiten echten Morgenslot nicht", async () => {
    const zweites = { ...profile, id: "local-b" };
    const morgen = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-morgen-folgeslot-"));
    const opts = { nowMs: Date.parse(day + "T05:10:00Z"), query: "?betrieb=24h" };
    try {
      const first = await run([profile, zweites], { ...opts, buildError: profile.id });
      assert.equal(first.response.ok, false);
      assert.equal(first.response.status, "partial");
      assert.equal(first.response.vollstaendig, false);
      assert.equal(first.response.versorgung.paketeGespeichert, 1);
      assert.equal(first.saved.telemetry[0].failed_count, 1);
      assert(first.saved.rows.has(`bf-${profile.id}-${L.SLOT_FEHLER}-${day}`));
      assert(!first.saved.rows.has(`bf-${profile.id}-${B.SLOT}-${day}`));
      assert.equal(first.saved.pushes.length, 0);
      const trigger = await briefingLaufGesperrt("morgen", morgen, () => ausgabeAntwort(200, first.response));
      assert.equal(trigger.ausgabeAbgeschlossen, true);
      assert.equal(trigger.teilOderFehler, true);
      let second;
      await briefingLaufGesperrt("morgen", morgen, async () => {
        second = await run([profile, zweites], { ...opts, nowMs: opts.nowMs + 600000,
          runId: "morning-local-2", saved: first.saved });
        return ausgabeAntwort(200, second.response);
      });
      assert.equal(second.response.versorgung.paketeGespeichert, 2);
      assert.equal(second.response.ausgabeAbgeschlossen, true);
      assert.equal(second.saved.pushes.length, 0, "beide ungeprüften Morgenpakete bleiben ohne Fertigmeldung");
    } finally { fs.rmSync(morgen, { recursive: true, force: true }); }
  });
  function mitLage(options) {
    const saved = state(), l = lage(profile.id);
    saved.rows.set(l.id, l);
    return { ...options, saved };
  }
  await test("Baufehler braucht aktuelle Fehlerquittung; offene Ausgänge halten den Trigger gesperrt", async () => {
    const alt = await run([profile], { buildError: true });
    assert.equal(alt.response.ausgabeAbgeschlossen, true);
    for (const options of [{ timeoutBuild: true }, { writeError: true }, { noReadback: true }, mitLage({ pushError: true }),
      { buildError: true, receiptError: true, saved: alt.saved, runId: "morning-local-2", nowMs: startMs + 600000 }]) {
      const r = await run([profile], options);
      assert.equal(ausgabeAntwort(200, r.response).ausgabeAbgeschlossen, false, JSON.stringify(Object.keys(options)));
    }
  });
  await test("Offener Lage-Leseausgang und unklare Push-Abos halten bei gespeichertem Paket den Trigger gesperrt", async () => {
    const read = await run([profile], { timeoutLage: true });
    assert.equal(read.response.results[0].reason, "lage-leseausgang-unklar");
    assert.equal(read.response.versorgung.paketeGespeichert, 1);
    assert.equal(read.saved.pushes.length, 0);
    assert.equal(ausgabeAntwort(200, read.response).ausgabeAbgeschlossen, false);
    for (const status of [0, 503]) {
      const r = await run([profile], mitLage({ pushResult: { ok: true, results: [{ ok: true, status: 201 }, { ok: false, status }] } }));
      assert.equal(r.response.results[0].reason, "push-ausgang-unklar");
      assert.equal(r.response.versorgung.paketeGespeichert, 1);
      assert.equal(ausgabeAntwort(200, r.response).ausgabeAbgeschlossen, false);
    }
    for (const result of [{ ok: false, status: 410 }, { ok: false, status: 0, gesperrt: true }]) {
      const r = await run([profile], mitLage({ pushResult: { ok: false, results: [result] } }));
      assert.equal(ausgabeAntwort(200, r.response).ausgabeAbgeschlossen, true, JSON.stringify(result));
    }
  });
  await test("Push-Persistenzfehler hält den Morgenabschluss offen und wird als Fehlschlag gebucht", async () => {
    for (const pushResult of [
      { ok: false, skipped: false, reason: "push-quittung-nicht-persistiert",
        grund: "STORE_WRITE_CONFLICT", transportOk: true, results: [{ ok: true, status: 201 }] },
      { ok: false, skipped: true, reason: "push-versuch-nicht-reserviert", grund: "STORE_WRITE_CONFLICT" }
    ]) {
      const r = await run([profile], mitLage({ pushResult }));
      assert.equal(r.response.results[0].reason, pushResult.reason);
      assert.equal(r.response.results[0].ok, false);
      assert.equal(r.response.results[0].bounded, true);
      assert.equal(r.response.versorgung.paketeGespeichert, 1);
      assert.equal(ausgabeAntwort(200, r.response).ausgabeAbgeschlossen, false, pushResult.reason);
      assert.equal(r.response.fairness.erfolgreich.length, 0, pushResult.reason);
      assert.equal(r.saved.pushes.length, 1);
    }
  });
  await test("Baufehler und ausgeschalteter Frischevertrag erzeugen keine falsche Abnahme", async () => {
    const failed = await run([profile], { buildError: true });
    assert.equal(failed.response.frischevertrag.belegt, 0);
    assert.equal(failed.saved.telemetry[0].status, "failed");
    const push = await run([profile], mitLage({ pushError: true }));
    assert.equal(push.response.results[0].reason, "push-timeout");
    assert.equal(push.response.results[0].ok, false);
    assert.equal(push.response.results[0].bounded, true);
    assert.equal(push.response.fairness.erfolgreich.length, 0);
    assert.equal(push.saved.telemetry[0].failed_count, 1);
    const off = await run([profile], { contract: false });
    assert.equal(off.response.frischevertrag.vertrag, "not-aus");
    assert.equal(off.response.frischevertrag.nichtPersistiert, 0);
    assert.equal(off.response.versorgung.vollstaendig, false);
    assert.equal(off.response.ok, false, "ein gespeichertes Teilpaket bleibt auch bei abgeschaltetem Frischevertrag unvollständig");
    assert.equal(off.response.status, "partial");
    assert.equal(off.response.vollstaendig, false);
    assert.equal(off.saved.writes.filter(s => s === L.SLOT_ERFOLG || s === L.SLOT_FEHLER).length, 0);
  });
  await test("Tageswechsel waehrend des Baus schreibt kein Paket fuer einen fremden Tag", async () => {
    const r = await run([profile], { nowMs: Date.parse(day + "T21:59:50Z"), advanceMs: 20000 });
    assert.equal(r.response.versorgung.paketeGespeichert, 0);
    assert.equal(r.saved.writes.filter(s => s === B.SLOT).length, 0);
    assert.equal(r.saved.telemetry[0].status, "failed");
  });
  // Betriebsbefund 2026-12-06: der 07:20-Termin hinterliess keine Zeile. Ein hart
  // abgebrochener Lauf war von einem nie zugestellten Termin nicht unterscheidbar.
  // Der Startbeleg macht die Zustellung sichtbar, ohne die Endquittung zu ersetzen.
  await test("Laufstart hinterlaesst einen sichtbaren running-Beleg mit derselben Laufkennung", async () => {
    const r = await run();
    assert.equal(r.saved.starts.length, 1);
    assert.equal(r.saved.starts[0].process, "briefing-morning");
    assert.equal(r.saved.starts[0].status, "running");
    assert.equal(r.saved.starts[0].finished_at, null);
    assert.equal(r.saved.starts[0].run_id, r.saved.telemetry[0].run_id,
      "Start und Abschluss belegen denselben Lauf");
  });
  // Ausserhalb beider Berliner Ausgabefenster wird bewusst uebersprungen — aber
  // sichtbar: am 06.12. war der Skip sonst ein stilles Nichts.
  await test("Termin ausserhalb des Ausgabefensters quittiert sichtbar blocked statt zu schweigen", async () => {
    const r = await run([], { query: "?betrieb=24h" });
    assert.equal(r.response.uebersprungen, true);
    assert.equal(r.response.grund, "kein-berliner-ausgabefenster");
    assert.equal(r.saved.starts.length, 1);
    assert.equal(r.saved.starts[0].status, "running");
    assert.equal(r.saved.telemetry.length, 1, "genau eine Quittung, kein stiller Ausfall");
    assert.equal(r.saved.telemetry[0].status, "blocked");
    assert.equal(r.saved.telemetry[0].reason, "kein-berliner-ausgabefenster");
    assert.equal(r.saved.telemetry[0].run_id, r.saved.starts[0].run_id);
    assert.equal(r.saved.pushes.length, 0);
  });
  // Absturzpraevention 08.12.2026: unter Speicherdruck beginnt das Mandat KEINE schwere
  // Arbeit. Der Skip ist ehrlich (kein Versuch, kein Fehler, keine Quittung), und der
  // naechste Lauf nimmt das Mandat automatisch wieder auf.
  await test("Speicherdruck vertagt das Mandat ehrlich und schreibt nichts", async () => {
    const gemessen = { heapUsedMb: 1800, heapGrenzeMb: 2048, heapAnteil: 0.879, rssMb: 1900 };
    const vertagt = { VERTAGUNGSGRUND: "speicherdruck",
      pruefe: () => ({ erlaubt: false, vertagen: true, grund: "speicherdruck",
        detail: "heap-0.879", messwert: gemessen }) };
    const r = await run([profile], { speicherSchutz: vertagt });
    assert.equal(r.response.results.length, 1);
    assert.equal(r.response.results[0].politicianId, profile.id);
    assert.equal(r.response.results[0].skipped, true);
    assert.equal(r.response.results[0].reason, "speicherdruck");
    assert.equal(r.response.results[0].vertagt, true);
    assert.equal(r.saved.writes.length, 0, "keine schwere Arbeit: kein Briefing geschrieben");
    assert.equal(r.saved.pushes.length, 0, "kein Push fuer ein nicht erzeugtes Briefing");
    assert.equal(r.response.versorgung.fehlt, 1, "Vertagung ist ein fehlender, kein erfolgreicher Beleg");
    assert.equal(r.response.frischevertrag.belegt, 0);
    // Kein Versuchsvermerk: das Mandat bleibt im naechsten Lauf vorn (Wiederaufnahme).
    const buch = r.saved.fairness?.crons?.["morning-briefing"];
    assert(!buch || !buch[profile.id], "vertagtes Mandat gilt NICHT als versucht");
    assert.equal(r.saved.fairness.laeufe["morning-briefing"].ausgaenge[profile.id], "speicherdruck",
      "Laufprotokoll weist die Vertagung getrennt aus");
    assert.equal(r.response.fairness.speicherdruck[0], profile.id);
    assert.equal(r.saved.telemetry[0].status, "partial");
  });
  console.log(`${passed} PASS, 0 FAIL`);
})().catch(e => { console.error(e); process.exitCode = 1; });
