"use strict";
// Test-local historical scheduling; production config is checked without overrides in pre500-cron-pause-test.
const legacyVercel = require("../lib/helmut/zeitplan.json");
require.cache[require.resolve("../lib/helmut/zeitplan.json")].exports = { ...legacyVercel,
  crons: require("./fixtures/scheduled-crons-before-pre500-pause.json") };
const A = require("node:assert/strict");
const fs = require("node:fs");
const G = require("./github-quellenvorlauf-500");
const D = require("../lib/helmut/testkohorte-direkt500");
const { bestand, auswahl } = require("./fixtures/quellenkontext-ruhe");
const Adapter = require("./github-direkt500");
const { env: direktEnv, JETZT, SHA } = require("./fixtures/direkt500");

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log("PASS " + name); }
const kopie = x => structuredClone(x);
const ZEIT = "2026-09-22T02:00:00.000Z";

function env() {
  return {
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_RUN_ID: "12345678901",
    HELMUT_TESTKOHORTE_QUELLEN: "",
    HELMUT_SOURCE_MODE: "on"
  };
}
function shared(id = "shared") {
  return { id, name: id, type: "rss", category: "neutral",
    url: "https://example.org/" + id + ".xml" };
}
function basisDeps(overrides = {}) {
  return {
    profileAusZeilen: (_p, m) => ({ id: m.user_id }),
    quellenFuerProfil: async () => [shared()],
    ...overrides
  };
}
function runtime(overrides = {}) {
  const s = bestand();
  let lock = false, handlerCalls = 0, snapshotCalls = 0, claimed = false, receipt = null;
  const deps = basisDeps({
    claimRun: async data => {
      if (claimed) return false;
      claimed = true; receipt = kopie(data); return true;
    },
    finishRun: async data => { receipt = kopie(data); return true; },
    handleSourceFetch: async (job, d) => {
      handlerCalls++;
      await d.enqueue({ jobType: "document_understanding", tenantId: null,
        idempotencyKey: "u-" + handlerCalls, payload: { dokumentIds: ["rd-" + handlerCalls] } });
      return { ok: true, neueRohdokumente: 1, bereitsVorhanden: 0, verstehenNeu: 1 };
    },
    acquireLock: async () => { if (lock) return false; lock = true; return true; },
    releaseLock: async () => { lock = false; },
    ...overrides.deps
  });
  const h = {
    s, deps,
    now: overrides.now || (() => new Date(ZEIT)),
    snapshot: overrides.snapshot || (async () => { snapshotCalls++; return kopie(s); }),
    pruefeBetrieb: overrides.pruefeBetrieb || (async () => {}),
    get handlerCalls() { return handlerCalls; },
    get snapshotCalls() { return snapshotCalls; },
    get locked() { return lock; },
    get claimed() { return claimed; },
    get receipt() { return receipt; }
  };
  return h;
}

(async () => {
  await test("Plan bindet exakt 500 inaktive Profile und dedupliziert geteilte Quellen", async () => {
    const s = bestand(), before = D.hash(s);
    const p = await G.bauePlan({ bestand: s, bestandsauswahl: auswahl, env: env(),
      now: () => new Date(ZEIT), deps: basisDeps() });
    A.equal(p.ziel.ids.length, 500);
    A.equal(p.profileMitQuellen, 500);
    A.equal(p.profileOhneQuellen.length, 0);
    A.equal(p.sourceFetch, 1);
    A.equal(p.geteilt, 1);
    A.equal(p.persoenlich, 0);
    A.equal(p.jobs[0].jobType, "source_fetch");
    A.equal(p.jobs[0].tenantId, null);
    A.match(p.planHash, /^[a-f0-9]{64}$/);
    A.equal(D.hash(s), before);
  });

  await test("Plan bleibt rein lesend und fuehrt keinen Abruf oder Modellschritt aus", async () => {
    const h = runtime();
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb,
      execute: false, deps: h.deps });
    A.equal(r.ok, true);
    A.equal(r.reinLesend, true);
    A.equal(r.ausgeloest, false);
    A.equal(r.modellaufrufe, 0);
    A.equal(r.understandingEingereiht, 0);
    A.equal(h.handlerCalls, 0);
    A.equal(h.locked, false);
  });

  await test("Synthetische Eigenquelle bleibt auch im Sonderweg fail closed gesperrt", async () => {
    const erster = D.ALLE_KENNUNGEN[0];
    await A.rejects(G.bauePlan({ bestand: bestand(), bestandsauswahl: auswahl, env: env(),
      now: () => new Date(ZEIT), deps: basisDeps({
        quellenFuerProfil: async p => p.id === erster
          ? [{ id: "person", type: "person", category: "profil",
              rssUrl: "https://example.org/person.xml" }]
          : [shared()]
      }) }), e => e instanceof D.DirektAbbruch
        && e.grund === "quellenvorlauf-synthetische-eigenquelle");
  });

  await test("Profil ohne planbare Quelle stoppt vor jedem Abruf", async () => {
    const erster = D.ALLE_KENNUNGEN[0];
    const h = runtime({ deps: {
      quellenFuerProfil: async p => p.id === erster ? [] : [shared()]
    } });
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, execute: false, deps: h.deps })
      .then(() => null, e => e);
    A(r instanceof D.DirektAbbruch);
    A.equal(r.grund, "quellenvorlauf-profil-ohne-quellen");
    A.equal(h.handlerCalls, 0);
  });

  await test("Mehr als 200 eindeutige Abrufe werden vor externer Arbeit abgelehnt", async () => {
    const fake = {
      kompiliereQuellenbedarf: async ({ profile, quellenFuerProfil }) => {
        for (const p of profile) await quellenFuerProfil(p);
        return {
          auftraege: Array.from({ length: 201 }, (_, i) => ({
            jobType: "source_fetch", idempotencyKey: "k" + i, freshnessWindow: "2026-09-22T00Z",
            tenantId: null, payload: { quelle: shared("s" + i) }
          })),
          fehlerhafteProfile: [],
          statistik: { profile: profile.length, profilePlaene: profile.length }
        };
      }
    };
    await A.rejects(G.bauePlan({ bestand: bestand(), bestandsauswahl: auswahl, env: env(),
      now: () => new Date(ZEIT), deps: basisDeps({ sourceDemand: fake }) }),
    e => e instanceof D.DirektAbbruch && e.grund === "quellenvorlauf-quellenumfang-abweichend");
  });

  await test("Scharfer Vorlauf nutzt source_fetch genau einmal und reiht Understanding nicht persistent ein", async () => {
    const h = runtime();
    const before = D.hash(h.s);
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb,
      execute: true, deps: h.deps });
    A.equal(r.ok, true, JSON.stringify(r));
    A.equal(r.reinLesend, false);
    A.equal(r.ausgeloest, true);
    A.equal(r.sourceFetchVersucht, 1);
    A.equal(r.sourceFetchBestaetigt, 1);
    A.equal(r.sourceFetchFehlgeschlagen, 0);
    A.equal(r.neueRohdokumente, 1);
    A.equal(r.understandingAuftraegeVorbereitet, 1);
    A.equal(r.understandingDokumente, 1);
    A.equal(r.understandingEingereiht, 0);
    A.equal(r.modellaufrufe, 0);
    A.equal(r.funktionsnachweis500, false);
    A.equal(r.quellenversorgung500, false);
    A.equal(h.handlerCalls, 1);
    A.equal(h.locked, false);
    A.equal(D.hash(h.s), before);
  });

  await test("Derselbe Einmalschluessel blockiert einen zweiten manuellen Dispatch vor dem Abruf", async () => {
    const h = runtime();
    const args = { bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb,
      execute: true, deps: h.deps };
    const first = await G.ausfuehren(args);
    A.equal(first.ok, true);
    const calls = h.handlerCalls;
    const second = await G.ausfuehren(args);
    A.equal(second.ok, false);
    A.equal(second.grund, "quellenvorlauf-bereits-verwendet");
    A.equal(h.handlerCalls, calls);
  });

  await test("Unklarer Abschlussbeleg bleibt unbekannt und darf nicht als Erfolg gelten", async () => {
    const h = runtime({ deps: { finishRun: async () => false } });
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb,
      execute: true, deps: h.deps });
    A.equal(r.ok, false);
    A.equal(r.zustandUnbekannt, true);
    A.equal(r.quittung, null);
    A.equal(h.handlerCalls, 1);
  });

  await test("Externer Abruffehler wird einmal bilanziert und nie wiederholt", async () => {
    const h = runtime({ deps: {
      handleSourceFetch: async () => { throw new Error("externer-timeout"); }
    } });
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb,
      execute: true, deps: h.deps });
    A.equal(r.ok, false);
    A.equal(r.sourceFetchVersucht, 1);
    A.equal(r.sourceFetchFehlgeschlagen, 1);
    A.equal(r.modellaufrufe, 0);
    A.equal(h.handlerCalls, 0);
    A.equal(h.locked, false);
  });

  await test("Unklarer Persistenzausgang stoppt die Serie sofort", async () => {
    let calls = 0;
    const h = runtime({ deps: {
      quellenFuerProfil: async p => [shared(p.id === D.ALLE_KENNUNGEN[0] ? "a" : "b")],
      handleSourceFetch: async () => {
        calls++;
        throw new Error("persistenz-fehlgeschlagen-oder-unbekannt");
      }
    } });
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb,
      execute: true, deps: h.deps });
    A.equal(r.ok, false);
    A.equal(calls, 1);
    A.equal(r.sourceFetchVersucht, 1);
    A.equal(h.locked, false);
  });

  await test("Zwischenzeitliche Profilaktivierung oder Schutzmutation stoppt", async () => {
    let n = 0;
    const h = runtime({ snapshot: async () => {
      n++;
      const s = bestand();
      if (n >= 2) s.mandate[0].aktiv = true;
      return s;
    } });
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb,
      execute: true, deps: h.deps });
    A.equal(r.ok, false);
    A.equal(h.handlerCalls, 0);
    A.equal(h.locked, false);
  });

  await test("Workflow trennt Quellen Plan und scharfen Lauf sichtbar", () => {
    const yml = fs.readFileSync(".github/workflows/500-direkt-ausbau.yml", "utf8");
    A(yml.includes("quellenvorlauf-plan, quellenvorlauf"));
    A(yml.includes('= "quellenvorlauf-plan"'));
    A(yml.includes("testkohorte-vorwaerts.js quellenvorlauf --ziel=500"));
    A(yml.includes('testkohorte-vorwaerts.js "$HELMUT_DIREKT_SCHRITT" --ziel=500 --scharf'));
  });

  // Der direkte Quellen Vorlauf braucht HELMUT_SOURCE_MODE=on. Der Wert darf
  // ausschliesslich in den beiden quellenvorlauf-Zweigen gesetzt werden, damit
  // kein anderer direkter 500er Schritt und kein workflow-/step-weites env ihn erhaelt.
  await test("Quellen-Vorlauf erhaelt HELMUT_SOURCE_MODE=on nur in seinen zwei Zweigen", () => {
    const quelle = fs.readFileSync(".github/workflows/500-direkt-ausbau.yml", "utf8");
    const zeilen = quelle.split("\n").map(z => z.trim())
      .filter(z => z.includes("node scripts/testkohorte-vorwaerts.js"));
    // 1 Planmodus: HELMUT_SOURCE_MODE=on, quellenvorlauf, ohne --scharf
    const plan = zeilen.filter(z => z.includes("quellenvorlauf --ziel=500") && !z.includes("--scharf"));
    A.equal(plan.length, 1, "genau ein Planzweig fuer quellenvorlauf erwartet");
    A(plan[0].includes("HELMUT_SOURCE_MODE=on"), "Planzweig setzt HELMUT_SOURCE_MODE=on nicht");
    // 5 Planmodus bleibt ohne --scharf (oben bereits durch die Filterung erzwungen)
    // 2 scharfer Vorlauf: HELMUT_SOURCE_MODE=on, mit --scharf
    const scharf = zeilen.filter(z => z.includes("quellenvorlauf --ziel=500 --scharf"));
    A.equal(scharf.length, 1, "genau ein scharfer Zweig fuer quellenvorlauf erwartet");
    A(scharf[0].includes("HELMUT_SOURCE_MODE=on"), "Scharfer Zweig setzt HELMUT_SOURCE_MODE=on nicht");
    // 3 andere direkte Schritte erhalten den Wert nicht
    A(zeilen.some(z => z.includes("vorpruefung --ziel=500") && !z.includes("HELMUT_SOURCE_MODE")),
      "Vorpruefung darf HELMUT_SOURCE_MODE nicht erhalten");
    const generisch = zeilen.filter(z => z.includes('"$HELMUT_DIREKT_SCHRITT" --ziel=500 --scharf'));
    A.equal(generisch.length, 1, "genau ein generischer Zweig erwartet");
    A(!generisch[0].includes("HELMUT_SOURCE_MODE"), "andere Schritte duerfen HELMUT_SOURCE_MODE nicht erhalten");
    A(!/^\s*HELMUT_SOURCE_MODE:/m.test(quelle), "HELMUT_SOURCE_MODE darf kein workflow-/step-weiter env-Eintrag sein");
  });

  // ── EINMALIGE FORTSETZUNG des teilweise fehlgeschlagenen Laufs (Run 35725341566) ──────────
  // Der Fortsetzungsmodus darf ausschliesslich die 38 damals fehlgeschlagenen Auftraege erneut
  // abrufen. Alle Pruefgruppen laufen OHNE Netz, ohne Modell und ohne Production — sie belegen
  // nur den fail-closed Vertrag. Die eingefrorene Restmenge stammt rein lesend aus dem Run-Log.
  const restJob = (idempotencyKey, tenantId = null) => ({ jobType: "source_fetch", tenantId,
    idempotencyKey, freshnessWindow: "2026-09-22T08Z", payload: { quelle: { id: "q-" + idempotencyKey } } });
  const restJobs = () => G.FORTSETZUNG.restKeys.map(k => restJob(k));
  const fortsetzungsPlan = jobs => ({ ziel: { zielHash: G.FORTSETZUNG.zielHash },
    planHash: G.FORTSETZUNG.planHash, jobs });
  async function fortsetzungsRuntime(overrides = {}) {
    const h = runtime(overrides);
    const real = await G.bauePlan({ bestand: h.s, bestandsauswahl: auswahl, env: env(), now: h.now, deps: h.deps });
    const plan = { ...real, jobs: restJobs(), sourceFetch: 38, geteilt: 38, persoenlich: 0 };
    return { h, plan, deps: { ...h.deps, bauePlan: async () => plan } };
  }

  await test("Fortsetzung friert exakt die 38 fehlgeschlagenen Auftraege ein", () => {
    A.equal(G.FORTSETZUNG.restAnzahl, 38);
    A.equal(G.FORTSETZUNG.restKeys.length, 38);
    A.equal(new Set(G.FORTSETZUNG.restKeys).size, 38, "Restmenge enthaelt Doppel");
    A.equal(D.hash([...G.FORTSETZUNG.restKeys].sort()), G.FORTSETZUNG.restHash,
      "RestHash passt nicht zur eingefrorenen Liste");
    A.equal(G.FORTSETZUNG.restKeys.filter(k => G.FORTSETZUNG.erfolgreichKeys.includes(k)).length, 0,
      "ein erfolgreicher Auftrag darf nicht in der Restmenge stehen");
    // Die Fortsetzung nutzt einen EIGENEN Schluessel; die verbrauchte Quittung bleibt unberuehrt.
    A.equal(G.FORTSETZUNG.key, "quellenvorlauf500-20260922-b");
    A.notEqual(G.FORTSETZUNG.key, G.RUN_KEY);
    A.equal(G.FORTSETZUNG.originalRunId, "35725341566");
  });

  await test("Fortsetzung laest nur die Restmenge zu und bindet sich an zielHash/planHash", () => {
    const alle = [...restJobs(), ...G.FORTSETZUNG.erfolgreichKeys.map(k => restJob(k))];
    const rest = G.pruefeFortsetzung(fortsetzungsPlan(alle));
    A.equal(rest.length, 38);
    A(rest.every(j => !G.FORTSETZUNG.erfolgreichKeys.includes(j.idempotencyKey)));
    // Abweichender Plan: STOPP vor jedem Abruf, kein stiller Wechsel auf einen neuen Plan.
    A.throws(() => G.pruefeFortsetzung({ ziel: { zielHash: "0".repeat(64) },
      planHash: G.FORTSETZUNG.planHash, jobs: restJobs() }),
      e => e.grund === "quellenvorlauf-fortsetzung-zielhash-abweichend");
    A.throws(() => G.pruefeFortsetzung({ ziel: { zielHash: G.FORTSETZUNG.zielHash },
      planHash: "0".repeat(64), jobs: restJobs() }),
      e => e.grund === "quellenvorlauf-fortsetzung-planhash-abweichend");
    // Fehlt auch nur einer der 38, ist die Restmenge nicht mehr die freigegebene.
    A.throws(() => G.pruefeFortsetzung(fortsetzungsPlan(restJobs().slice(1))),
      e => e.grund === "quellenvorlauf-fortsetzung-restmenge-abweichend");
  });

  await test("Kein bereits erfolgreicher Auftrag und kein fremder Auftrag wird abgerufen", () => {
    for (const k of G.FORTSETZUNG.erfolgreichKeys) {
      A.throws(() => G.pruefeRestauftrag(restJob(k)),
        e => e.grund === "quellenvorlauf-fortsetzung-erfolg-erneut", k);
    }
    A.throws(() => G.pruefeRestauftrag(restJob("source_fetch|geteilt|deadbeefdeadbeefdeadbeefdeadbeef|2026-09-22T08Z")),
      e => e.grund === "quellenvorlauf-fortsetzung-fremder-auftrag");
  });

  await test("Strukturierte Anbietervertagung wird honoriert, aber genau einmal begrenzt", async () => {
    const jetzt = () => new Date(ZEIT);
    const ende = jetzt().getTime() + 20 * 60 * 1000;
    let rufe = 0; const gewartet = [];
    const erst = async () => { rufe++;
      if (rufe === 1) { const e = new Error("anbietergrenze: minutengrenze");
        e.anbieterVertagung = { bereich: "google|news|quellenabruf", wartenMs: 1200, grund: "minutengrenze" }; throw e; }
      return { ok: true }; };
    const r = await G.versuchMitVertagung(erst, { aktiv: true, jetzt, ende, schlafe: async ms => { gewartet.push(ms); } });
    A.equal(r.ok, true);
    A.equal(r.zusatzversuch, true);
    A.equal(rufe, 2, "genau ein Zusatzversuch");
    A.deepEqual(gewartet, [1200], "es wird die STRUKTURIERTE wartenMs abgewartet");
  });

  await test("Zweite Vertagung desselben Auftrags endet als Fehler ohne weitere Wiederholung", async () => {
    const jetzt = () => new Date(ZEIT);
    const ende = jetzt().getTime() + 20 * 60 * 1000;
    let rufe = 0, gewartet = 0;
    const erst = async () => { rufe++; const e = new Error("anbietergrenze: minutengrenze");
      e.anbieterVertagung = { wartenMs: 1000, grund: "minutengrenze" }; throw e; };
    const r = await G.versuchMitVertagung(erst, { aktiv: true, jetzt, ende, schlafe: async () => { gewartet++; } });
    A.equal(r.ok, false);
    A.equal(r.zusatzversuch, true);
    A.equal(r.vertagung, true);
    A.equal(rufe, 2, "keine Warteschleife");
    A.equal(gewartet, 1, "nur ein Warten");
  });

  await test("Zeitbudget verhindert Warten, wenn die sichere Restzeit danach fehlt", async () => {
    const jetzt = () => new Date(ZEIT);
    const ende = jetzt().getTime() + 60 * 1000;      // nur 60 s Restzeit
    let rufe = 0, gewartet = 0;
    const erst = async () => { rufe++; const e = new Error("anbietergrenze: minutengrenze");
      e.anbieterVertagung = { wartenMs: 30000, grund: "minutengrenze" }; throw e; };
    const r = await G.versuchMitVertagung(erst, { aktiv: true, jetzt, ende, schlafe: async () => { gewartet++; } });
    A.equal(r.ok, false);
    A.equal(r.vertagung, true);
    A.equal(rufe, 1, "kein Zusatzversuch ohne Zeitreserve");
    A.equal(gewartet, 0, "kein Warten ohne Zeitreserve");
  });

  await test("Ausserhalb der Fortsetzung bleibt der Abruffehler unveraendert (kein Zusatzversuch)", async () => {
    let rufe = 0, gewartet = 0;
    const erst = async () => { rufe++; const e = new Error("echter Abruffehler");
      e.anbieterVertagung = { wartenMs: 1000, grund: "minutengrenze" }; throw e; };
    const r = await G.versuchMitVertagung(erst, { aktiv: false, jetzt: () => new Date(ZEIT),
      ende: Date.now() + 3600000, schlafe: async () => { gewartet++; } });
    A.equal(r.ok, false);
    A.equal(r.vertagung, false);
    A.equal(rufe, 1);
    A.equal(gewartet, 0);
    A.equal(r.fehler.message, "echter Abruffehler");
  });

  await test("Fortsetzung bindet den eigenen Quittungsschluessel, bleibt rein lesend im Planmodus", async () => {
    const { h, deps } = await fortsetzungsRuntime();
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb, execute: false,
      fortsetzung: true, deps });
    A.equal(r.reinLesend, true);
    A.equal(r.fortsetzung, true);
    A.equal(r.quittungsschluessel, G.FORTSETZUNG.key);
    A.equal(r.sourceFetchGeplant, 38);
    A.equal(h.handlerCalls, 0);
    A.equal(h.claimed, false);
    // Auch ueber die Umgebungsvariable (Workflowzweig) wird der Fortsetzungsmodus gewaehlt.
    const zweite = await fortsetzungsRuntime();
    const r2 = await G.ausfuehren({ bestand: zweite.h.s, bestandsauswahl: auswahl,
      env: { ...env(), HELMUT_QUELLENVORLAUF_FORTSETZUNG: "1" }, now: zweite.h.now,
      snapshot: zweite.h.snapshot, pruefeBetrieb: zweite.h.pruefeBetrieb, execute: false, deps: zweite.deps });
    A.equal(r2.fortsetzung, true);
    A.equal(r2.quittungsschluessel, G.FORTSETZUNG.key);
    A.equal(zweite.h.handlerCalls, 0);
  });

  await test("Fortsetzung stoppt vor jedem Abruf, sobald ein fremder Auftrag im Plan steht", async () => {
    const { h, plan, deps } = await fortsetzungsRuntime();
    const fremd = restJob("source_fetch|geteilt|deadbeefdeadbeefdeadbeefdeadbeef|2026-09-22T08Z");
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb, execute: true,
      fortsetzung: true, deps: { ...deps, bauePlan: async () => ({ ...plan, jobs: [fremd, ...restJobs()] }) } });
    A.equal(r.ok, false);
    A.equal(r.grund, "quellenvorlauf-fortsetzung-fremder-auftrag");
    A.equal(h.handlerCalls, 0, "kein Abruf vor dem Stopp");
  });

  await test("Fortsetzung fuehrt die 38 Restauftraege aus, ohne Modell- oder Understanding-Einreihung", async () => {
    const { h, deps } = await fortsetzungsRuntime();
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb, execute: true,
      fortsetzung: true, deps });
    A.equal(r.ok, true, JSON.stringify(r));
    A.equal(r.sourceFetchGeplant, 38);
    A.equal(r.sourceFetchVersucht, 38);
    A.equal(r.sourceFetchBestaetigt, 38);
    A.equal(r.sourceFetchFehlgeschlagen, 0);
    A.equal(r.modellaufrufe, 0);
    A.equal(r.understandingEingereiht, 0);
    A.equal(r.understandingAuftraegeVorbereitet, 38);
    A.equal(h.handlerCalls, 38);
    A.equal(r.quittung, G.FORTSETZUNG.key);
    // Start- UND Abschlussquittung tragen Schluessel und Zusatzbindung.
    A.equal(h.receipt.key, G.FORTSETZUNG.key);
    A.equal(h.receipt.originalRunId, G.FORTSETZUNG.originalRunId);
    A.equal(h.receipt.restAnzahl, 38);
    A.equal(h.receipt.restHash, G.FORTSETZUNG.restHash);
    A.equal(h.locked, false);
  });

  await test("Bereits verwendete Fortsetzungsquittung blockiert den zweiten Lauf vor dem Abruf", async () => {
    const { h, deps } = await fortsetzungsRuntime({ deps: { claimRun: async () => false } });
    const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl, env: env(),
      now: h.now, snapshot: h.snapshot, pruefeBetrieb: h.pruefeBetrieb, execute: true,
      fortsetzung: true, deps });
    A.equal(r.ok, false);
    A.equal(r.grund, "quellenvorlauf-bereits-verwendet");
    A.equal(h.handlerCalls, 0);
  });

  await test("Der normale Planpfad bleibt unveraendert (keine Fortsetzung, kein Restfenster)", async () => {
    const h = runtime();
    const p = await G.bauePlan({ bestand: h.s, bestandsauswahl: auswahl, env: env(), now: h.now, deps: h.deps });
    A.equal(p.fortsetzung, undefined);
    A.equal(p.sourceFetch, p.jobs.length);
    A.equal(p.jobs.length, 1);
  });

  await test("Fortsetzung veraendert keine Anbietergrenze und keinen anderen Workflow-Schritt", () => {
    // Die Google-Minutengrenze bleibt unveraendert bei 30 (keine Erhoehung, keine Umgehung).
    const ASt = require("../lib/helmut/anbieter-steuerung");
    A.deepEqual(ASt.grenzenFuer("google", {}), { minute: 30, tag: 0 });
    // Der Fortsetzungszweig nutzt denselben CLI-Vorgang `quellenvorlauf` (kein neues Direktziel).
    const yml = fs.readFileSync(".github/workflows/500-direkt-ausbau.yml", "utf8");
    A(yml.includes("quellenvorlauf-fortsetzung"), "Fortsetzungsmodus fehlt im Workflow");
    const z = yml.split("\n").map(s => s.trim());
    const i = z.findIndex(s => s === "export HELMUT_QUELLENVORLAUF_FORTSETZUNG=1");
    A(i > 0, "Fortsetzungsvariable wird nicht gesetzt");
    A(z[i - 1].includes('"$HELMUT_DIREKT_SCHRITT" = "quellenvorlauf-fortsetzung"'),
      "Fortsetzungsvariable darf nur im Fortsetzungszweig gesetzt werden: " + z[i - 1]);
    A(!/^\s*HELMUT_QUELLENVORLAUF_FORTSETZUNG:/m.test(yml), "kein workflow-/step-weites env");
  });

  await test("Echter Quellenhandler gibt Anbieterpause ohne Zusatzabruf ausserhalb der Fortsetzung weiter", async () => {
    // Die fruehere Textfixierung verbot auch die allgemeine Fehlerkorrektur vom
    // 12.11.2026. Tragend bleibt die Isolation: keine zweite Ausfuehrung und kein
    // Sonderlauf-Warten im normalen Pfad. Die Pausenmetadaten duerfen ankommen.
    const SP = require("../lib/helmut/scalable-pipeline");
    const vertagung = { grund: "minutengrenze", wartenMs: 1200, vorAbruf: true };
    let abrufe = 0, gewartet = 0, freigaben = 0;
    const deps = {
      hardeningConfig: () => ({ enabled: false }),
      crawlAllSources: async () => { abrufe++; return { results: [{ ok: false,
        error: "anbietergrenze: minutengrenze", anbieterVertagung: vertagung }] }; },
      klassen: { belege: async () => ({ erlaubt: true, slot: "slot-synthetisch" }),
        gebeFrei: async () => { freigaben++; } }
    };
    const r = await G.versuchMitVertagung(() => SP.HANDLER.source_fetch({
      id: "quelle-synthetisch", payload: { quelle: { id: "synthetisch", active: true } }
    }, deps), { aktiv: false, jetzt: () => new Date(ZEIT), ende: Date.now() + 3600000,
      schlafe: async () => { gewartet++; } });
    A.equal(r.ok, false); A.equal(r.vertagung, false);
    A.equal(abrufe, 1, "kein Zusatzabruf im normalen Handler");
    A.equal(gewartet, 0, "kein Sonderlauf-Warten ausserhalb der Fortsetzung");
    A.equal(freigaben, 1, "Klassenslot bleibt nicht belegt");
    A.deepEqual(r.fehler.anbieterVertagung, vertagung);
  });

  // ── SCHUTZVERTRAG DES QUELLEN-VORLAUFS (enge Projektion) ───────────────────────────────────
  // Der Vertrag schuetzt Identitaet, Zugriff und Fachinhalt. Reine Auth-Laufzeitmetadaten
  // duerfen sich waehrend eines Laufes legitim aendern (belegter Anlass: Run 35732896378).
  const projektionsHash = s => D.hash(D.quellenvorlaufSchutzprojektion(s));
  const mutiert = f => { const s = kopie(bestand()); f(s); return s; };

  await test("Schutzprojektion ignoriert reine Auth-Laufzeitdaten und laesst den Bestand unberuehrt", () => {
    const basis = bestand();
    A.equal(projektionsHash(kopie(basis)), projektionsHash(basis), "unveraenderter Bestand");
    const gruen = [
      ["_authStoreRevision", s => { s.auth._authStoreRevision = "11111111-1111-4111-8111-111111111111"; }],
      ["Session", s => { s.auth.sessions = [{ id: "s1", userId: "konto-bestand-0" }]; }],
      ["passwordTokens", s => { s.auth.passwordTokens = [{ id: "pt1" }]; }],
      ["lastSeenAt", s => { s.auth.users[0].lastSeenAt = "2026-09-22T13:33:52.000Z"; }],
      ["lastLoginAt", s => { s.auth.users[0].lastLoginAt = "2026-09-22T13:33:52.000Z"; }],
      ["loginCount/openCount", s => { s.auth.users[0].loginCount = 9; s.auth.users[0].openCount = 4; }],
      ["updatedAt (Konto)", s => { s.auth.users[0].updatedAt = "2026-09-22T13:33:52.000Z"; }],
      ["llmUsage", s => { s.auth.llmUsage = [{ id: "u1" }]; }],
      ["systemErrors/auditEvents", s => { s.auth.systemErrors = [{ id: "e1" }]; s.auth.auditEvents = [{ id: "a1" }]; }],
      ["pipelineLocks/processRuns/dailyInputs", s => { s.auth.pipelineLocks = { x: 1 }; s.auth.processRuns = [{ id: "pr1" }]; s.auth.dailyInputs = [{ id: "d1" }]; }],
      ["adminRecoveryLastRun/understandingRetries/updateRetries", s => { s.auth.adminRecoveryLastRun = { status: "running" }; s.auth.understandingRetries = { v1: 2 }; s.auth.updateRetries = { v2: 1 }; }],
      ["monitoringWebhookDelivery/sourceModeShadowLastRun/testKostenTage", s => { s.auth.monitoringWebhookDelivery = { at: "x" }; s.auth.sourceModeShadowLastRun = { at: "x" }; s.auth.testKostenTage = { "2026-09-22": { version: 2 } }; }],
      ["main.rawItems (kein Schutzgut des Vertrags)", s => { s.main.rawItems = [{ id: "rd-neu" }]; }],
      ["mandate.updated_at (technisches Laufzeitfeld)", s => { s.mandate[0].updated_at = "2026-09-22T13:33:52.000Z"; }]
    ];
    for (const [name, f] of gruen) A.equal(projektionsHash(mutiert(f)), projektionsHash(basis), name);
  });

  await test("Schutzprojektion erkennt weiterhin Identitaet, Zugriff und Fachinhalt", () => {
    const basis = bestand();
    const rot = [
      ["users[].active", s => { s.auth.users[0].active = !s.auth.users[0].active; }],
      ["users[].role", s => { s.auth.users[0].role = "admin"; }],
      ["users[].status", s => { s.auth.users[0].status = "gesperrt"; }],
      ["users[].email", s => { s.auth.users[0].email = "fremd@example.invalid"; }],
      ["users[].politicianId", s => { s.auth.users[0].politicianId = "anderes-mandat"; }],
      ["users[].name", s => { s.auth.users[0].name = "Anderer Name"; }],
      ["passwordHash", s => { s.auth.users[0].passwordHash = "00ff"; }],
      ["passwordSalt", s => { s.auth.users[0].passwordSalt = "00ff"; }],
      ["assignments", s => { s.auth.assignments = [{ id: "as1", userId: "konto-bestand-0", politicianId: "bestand-0", createdAt: "x" }]; }],
      ["mandate Fachinhalt", s => { s.mandate[0].partei = "SPD"; }],
      ["mandate aktiv", s => { s.mandate[0].aktiv = true; }],
      ["mandate geloescht_at", s => { s.mandate[0].geloescht_at = "2026-09-22T13:33:52.000Z"; }],
      ["Kohortenmandat Fachinhalt", s => { const m = s.mandate.find(x => x.user_id === D.ALLE_KENNUNGEN[0]); m.partei = "SPD"; }],
      ["profiles Identitaet", s => { s.identitaeten[0].name = "Neu"; }],
      ["profiles email", s => { s.identitaeten[0].email = "neu@example.invalid"; }],
      ["main.crawlRuns", s => { s.main.crawlRuns = [{ id: "neu" }]; }]
    ];
    for (const [name, f] of rot) A.notEqual(projektionsHash(mutiert(f)), projektionsHash(basis), name);
  });

  await test("Die 504/0-Invariante bleibt vorgeschaltet fail closed (auch bei aktiv-Aenderung)", () => {
    const aktiviert = kopie(bestand());
    aktiviert.mandate[0].aktiv = true;
    A.throws(() => D.pruefeSnapshot(aktiviert, "500-ruhend"),
      e => e instanceof D.DirektAbbruch && typeof e.grund === "string" && e.grund.length > 0);
    // Der unveraenderte Bestand besteht dieselbe Pruefung weiterhin.
    D.pruefeSnapshot(bestand(), "500-ruhend");
  });

  await test("Quellen-Vorlauf bleibt gruen bei fremder Auth-Aktivitaet, rot bei Zugriffsänderung", async () => {
    // (a) Waehrend des Laufs aendern sich NUR volatile Auth-Felder -> kein Abbruch.
    const a = await fortsetzungsRuntime();
    let n = 0;
    const snapshotVolatil = async () => {
      n += 1;
      const s = kopie(a.h.s);
      if (n > 1) {
        s.auth._authStoreRevision = "11111111-1111-4111-8111-111111111111";
        s.auth.sessions = [{ id: "s1", userId: "konto-bestand-0" }];
        s.auth.users[0].lastSeenAt = "2026-09-22T13:33:52.000Z";
        s.auth.users[0].openCount = 4;
        s.auth.llmUsage = [{ id: "u1" }];
        s.main.rawItems = [{ id: "rd-neu" }];
      }
      return s;
    };
    const r = await G.ausfuehren({ bestand: a.h.s, bestandsauswahl: auswahl, env: env(), now: a.h.now,
      snapshot: snapshotVolatil, pruefeBetrieb: a.h.pruefeBetrieb, execute: true,
      fortsetzung: true, deps: a.deps });
    A.equal(r.ok, true, JSON.stringify(r));
    A.equal(r.sourceFetchBestaetigt, 38);
    A.equal(r.modellaufrufe, 0);
    A.equal(r.understandingEingereiht, 0);

    // (b) Aendert sich ein Zugriffsrecht eines GESCHUETZTEN Kontos -> Abbruch wie bisher.
    //     `pruefeSnapshot` laesst diese Aenderung bewusst durch (nicht Teil des Kohorteninhalts);
    //     genau dafuer greift die Schutzprojektion.
    const b = await fortsetzungsRuntime();
    let m = 0;
    const snapshotRolle = async () => {
      m += 1;
      const s = kopie(b.h.s);
      if (m > 1) s.auth.users[0].role = "admin";
      return s;
    };
    const r2 = await G.ausfuehren({ bestand: b.h.s, bestandsauswahl: auswahl, env: env(), now: b.h.now,
      snapshot: snapshotRolle, pruefeBetrieb: b.h.pruefeBetrieb, execute: true,
      fortsetzung: true, deps: b.deps });
    A.equal(r2.ok, false);
    A.equal(r2.grund, "quellenvorlauf-schutzbestand-veraendert");
  });

  await test("Quellen-Vorlauf bleibt modellfrei, einreihungsfrei und ohne automatische Wiederholung", () => {
    const q = fs.readFileSync("scripts/github-quellenvorlauf-500.js", "utf8");
    A(/modellaufrufe: 0/.test(q));
    A(/understandingEingereiht: 0/.test(q));
    A(/automatischeWiederholung: false/.test(q));
    // Harte Grenzen unveraendert, und kein neuer Quellenabruf durch diesen Sprint.
    A.equal(G.MAX_MS, 20 * 60 * 1000);
    A.equal(G.MAX_SOURCE_FETCH, 200);
    A.equal(G.FORTSETZUNG.restAnzahl, 38);
    // `pruefeSnapshot` (allgemeiner Vertrag) bleibt unveraendert vorgeschaltet.
    A(/D\.pruefeSnapshot\(after, "500-ruhend"\)/.test(q));
  });

  // Die Allowlist der Direktziele darf nicht von den tatsaechlich geplanten
  // Vorgaengen abdriften: der Workflow ruft die CLI auf, und ein fehlender
  // Eintrag liess den Vorlauf in Production fail closed abbrechen.
  await test("CLI akzeptiert jeden geplanten Vorgang als Direktziel (kein Direktziel-Abbruch)", () => {
    const { spawnSync } = require("node:child_process");
    for (const w of ["vorpruefung", ...Object.keys(D.WORTE)]) {
      const r = spawnSync(process.execPath, ["scripts/testkohorte-vorwaerts.js", w, "--ziel=500"],
        { encoding: "utf8", env: { ...process.env, HELMUT_SOURCE_MODE: "off" } });
      A(!String(r.stderr || "").includes("Direktziel"),
        `CLI-Allowlist lehnt ${w} ab: ${String(r.stderr).slice(0, 120)}`);
    }
  });

  await test("500er Adapter trennt read only Plan und scharfen Quellen Vorlauf", async () => {
    const s = bestand();
    const config = {
      ok: true, schemaVersion: 1, reinLesend: true, production: true, commit: SHA,
      storageSupabase: true, v3Bereit: true, profileRelational: true, profileExclusive: true,
      retentionGueltig: true, retention: 36, kommunikationGesperrt: true,
      kohortenQuellenGesperrt: true, tagesdeckel: 2416, understandingReserve: 702, vorrangreserveReal: 200,
      testKosten: { version: 2, aktiv: true, limitUsd: 4, maxManualCalls: null,
        maxWindowMs: null, unbekanntBleibtReserviert: true }
    };
    const vars = { ...direktEnv("quellenvorlauf"), GITHUB_RUN_ATTEMPT: "1", GITHUB_RUN_ID: "12345678901",
      HELMUT_SOURCE_MODE: "on", HELMUT_QUELLENKONTEXT_BESTANDSPROFILE: JSON.stringify(auswahl) };
    const vorher = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
    const original = G.ausfuehren;
    let calls = 0;
    const antwort = body => ({ status: 200, json: async () => kopie(body) });
    const fetchFn = async (url, init) => {
      A.equal(init.method, "GET");
      const u = new URL(url), table = u.pathname.split("/").pop();
      if (table === "testnachweis-status") return antwort(config);
      if (table === "mandate_profiles") return antwort(s.mandate);
      if (table === "profiles") return antwort(s.identitaeten);
      if (table === "helmut_store") return antwort([{ data: u.searchParams.get("id") === "eq.main-auth" ? s.auth : s.main }]);
      if (table === "llm_budget_counters") return antwort([{ used: 0 }]);
      if (["pipeline_locks", "helmut_jobs", "helmut_job_outbox"].includes(table)) return antwort([]);
      throw new Error("Unerwarteter Adapterzugriff: " + table);
    };
    try {
      Object.assign(process.env, vars);
      delete process.env.HELMUT_TESTKOHORTE_CONFIRM;
      G.ausfuehren = async args => {
        calls++;
        A.deepEqual(args.bestandsauswahl, auswahl);
        A.equal(args.bestand.mandate.filter(m => m.aktiv).length, 0);
        A.equal(args.env.HELMUT_TESTLAUF_KOMMUNIKATION, "gesperrt");
        return { ok: true, reinLesend: !args.execute, execute: args.execute };
      };
      const plan = await Adapter.ausfuehren({ vorgang: "quellenvorlauf", scharf: false,
        env: process.env, fetchFn, now: () => new Date(JETZT) });
      A.equal(plan.ok, true); A.equal(plan.reinLesend, true); A.equal(calls, 1);

      const blockiert = await Adapter.ausfuehren({ vorgang: "quellenvorlauf", scharf: true,
        env: process.env, fetchFn, now: () => new Date(JETZT) });
      A.equal(blockiert.ok, false); A.equal(blockiert.grund, "direktfreigabe-fehlt"); A.equal(calls, 1);

      process.env.HELMUT_TESTKOHORTE_CONFIRM = D.WORTE.quellenvorlauf;
      const scharf = await Adapter.ausfuehren({ vorgang: "quellenvorlauf", scharf: true,
        env: process.env, fetchFn, now: () => new Date(JETZT) });
      A.equal(scharf.ok, true); A.equal(scharf.execute, true); A.equal(calls, 2);
    } finally {
      G.ausfuehren = original;
      for (const [k, v] of Object.entries(vorher)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
      for (const k of Object.keys(vars)) if (!(k in vorher)) delete process.env[k];
    }
  });

  await test("Wiederholungsversuch und aktivierte Kohortenquellen starten keinen Abruf", async () => {
    for (const patch of [{ GITHUB_RUN_ATTEMPT: "2" }, { HELMUT_TESTKOHORTE_QUELLEN: "aktiv" }]) {
      const h = runtime();
      const r = await G.ausfuehren({ bestand: h.s, bestandsauswahl: auswahl,
        env: { ...env(), ...patch }, now: h.now, snapshot: h.snapshot,
        pruefeBetrieb: h.pruefeBetrieb, execute: true, deps: h.deps })
        .then(x => x, e => ({ ok: false, grund: e.grund }));
      A.equal(r.ok, false);
      A.equal(h.handlerCalls, 0);
    }
  });

  console.log(`${passed}/${passed} Quellen-Vorlauf-Pruefgruppen bestanden; kein Netz, kein Modell, keine Productionwirkung.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
