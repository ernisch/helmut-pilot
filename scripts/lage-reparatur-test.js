"use strict";
const assert = require("node:assert/strict");
const { mock } = require("node:test");
// Regressionszeit: Der eine Stunde alte Bestand stammt bereits vom Vortag
// in Berlin. Ein heute bezahlter Entwurf muss trotzdem unter HEUTE liegen.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-10T22:30:00Z") });
const Q = require("../lib/helmut/lage-quellenbeleg");
const { payload } = require("./fixtures/lage-beleg");
const lage = require("../lib/helmut/lage");
const storage = require("../lib/helmut/storage");
const ai = require("../lib/helmut/ai");
const safety = require("../lib/helmut/sourceSafety");
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log("PASS " + name); }
const copy = structuredClone;
(async () => {
  await test("Wiederverwendung braucht Quellenpaket, Pruefung und exakte Belegstellen", () => {
    assert(Q.gespeicherterTextGueltig(payload()));
    for (const change of [p => delete p.qualitaet, p => delete p.quellen, p => p.quellenHash = "falsch",
      p => p.paragraphs.pop(), p => p.paragraphs[0].belegstellen[0].text = "Nicht belegte Behauptung",
      p => p.paragraphs[1].text = p.paragraphs[0].text]) {
      const p = payload(); change(p); assert.equal(Q.gespeicherterTextGueltig(p), false);
    }
  });
  await test("Nur Reparatur eines defekten Texts mit vollstaendiger identischer Historie ist erlaubt", () => {
    const before = { id: "bf-test-lage-2026-09-09", user_id: "test", slot: "lage",
      generated_at: "2026-09-09T05:45:00Z", payload: { paragraphs: [{ text: "Alter Text" }] } };
    const after = { ...before, generated_at: "2026-09-09T12:00:00Z", payload: { ...payload(), vorherigerStand: before } };
    assert(Q.bestandErhalten(before, copy(before))); assert(Q.bestandErhalten(before, after));
    for (const change of [a => delete a.payload.vorherigerStand, a => a.user_id = "fremd",
      a => a.generated_at = before.generated_at, a => a.payload.vorherigerStand.payload.paragraphs[0].text = "Verlust",
      a => delete a.payload.qualitaet]) {
      const a = copy(after); change(a); assert.equal(Q.bestandErhalten(before, a), false);
    }
    const validBefore = { ...before, payload: payload() };
    assert.equal(Q.bestandErhalten(validBefore, { ...after, payload: { ...payload(), vorherigerStand: validBefore } }), false);
  });
  const names = ["v3StoreReady", "listAktuelleLageQuellen", "listKnowledgeObjects", "listMatchingResults", "getSourcesForVorgang",
    "getRenderedBriefingV3", "saveRenderedBriefingV3", "insertRenderedBriefingV3", "getLageEntwurfsbeleg", "acquirePipelineLock", "releasePipelineLock", "canSpendLlmForTenant"];
  const prior = Object.fromEntries(names.map(n => [n, storage[n]]));
  const generate = ai.generateLageBriefing, guard = safety.guardKnowledgeObject;
  const id = "test-reparatur", day = require("../lib/helmut/briefing-frische").berlinTagKey(new Date());
  const before = { id: `bf-${id}-lage-${day}`, user_id: id, slot: "lage",
    generated_at: new Date(Date.now() - 3600000).toISOString(), payload: { paragraphs: [{ text: "Ungepruefter Alttext" }] } };
  let row, calls, gates, saves, sourceInputs;
  storage.v3StoreReady = () => true;
  storage.listKnowledgeObjects = async () => [{ id: "ko-beleg", vorgang_id: "vg-beleg", understanding_status: "complete",
    status: "neu", headline: "Beratung zum Bundeshaushalt", was_ist_passiert: "Quellenbericht zur Beratung des Bundeshaushalts", updated_at: before.generated_at,
    best_source_url: "https://example.org/haushalt" }];
  storage.listMatchingResults = async () => [{ knowledge_object_id: "ko-beleg" }];
  // Der echte Reparaturpfad braucht zwei Belege desselben Ereignisses.
  // Die allgemeine Hash-/Historienfixture oben enthaelt zwei getrennte Themen.
  storage.getSourcesForVorgang = async () => [
    { title: "Bundestag beraet den Haushalt", url: "https://example.org/haushalt" },
    { title: "Bundestag diskutiert den Haushalt", url: "https://example.org/haushalt-beratung" }
  ].map(q => ({ ...q, summary: q.title + ". Die Beratung betrifft die Ausgaben des kommenden Jahres und die Planung der einzelnen Ministerien.", source_name: "Testquelle", published_at: before.generated_at }));
  storage.listAktuelleLageQuellen = require("./fixtures/lage-quellenmetadaten")(() => storage.listKnowledgeObjects(),
    vg => storage.getSourcesForVorgang(vg));
  storage.getRenderedBriefingV3 = async () => copy(row);
  storage.acquirePipelineLock = async () => true;
  storage.releasePipelineLock = async () => {};
  storage.canSpendLlmForTenant = async () => ({ allowed: true });
  storage.insertRenderedBriefingV3 = async () => { throw new Error("Vorhandene Zeile darf nicht neu eingefuegt werden"); };
  storage.saveRenderedBriefingV3 = async (entry, options) => {
    saves++; assert.deepEqual(options.expectedLage, row);
    assert.deepEqual(entry.payload.vorherigerStand, row); row = copy(entry); return { saved: true };
  };
  safety.guardKnowledgeObject = () => ({ status: "ok" });
  ai.generateLageBriefing = async sources => {
    calls++; sourceInputs = copy(sources);
    return { paragraphs: sources[0].quellenbelege.map(q => ({ text: q.titel + ".", vorgang_ids: ["vg-beleg"],
      quellen_ids: [q.quelle_id], belegstellen: [{ quelle_id: q.quelle_id, text: q.titel }] })),
      qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION } };
  };
  const run = () => lage.buildLageBriefing({ id, committees: ["Haushalt"] }, { missingOnly: true, repairIncomplete: true,
    beforeGenerate: async owner => { assert.equal(owner, id); gates++; } });
  try {
    await test("Echter Lagepfad repariert ungeprueften Bestand bedingt und behaelt volle Historie", async () => {
      row = copy(before); calls = gates = saves = 0;
      const r = await run(); assert.equal(r.available, true, JSON.stringify(r)); assert.equal(r.fromCache, false);
      assert.equal(calls, 1); assert.equal(gates, 1); assert.equal(saves, 1);
      assert.deepEqual(row.payload.vorherigerStand, before); assert(Q.gespeicherterTextGueltig(row.payload));
    });
    await test("Erneuter Reparaturabschnitt bezahlt denselben gueltigen Text nicht erneut", async () => {
      const r = await run(); assert.equal(r.reason, "existing-result"); assert.equal(calls, 1); assert.equal(saves, 1);
    });
    await test("Echter Lagepfad uebergibt denselben privaten Entwurf und prueft nur den verbleibenden Modellaufruf", async () => {
      const fixtureGenerate = ai.generateLageBriefing;
      const fortsetzungsProfil = { id, committees: ["Haushalt"] };
      const antwort = {paragraphs:sourceInputs[0].quellenbelege.map(q=>({text:q.titel,vorgang_ids:["vg-beleg"],
        quelle_id:q.quelle_id,mandatsbezug:{feld:"ausschuss",wert:"Haushalt"}}))};
      const oldRun = "nachlauf500-777777777", newRun = "nachlauf500-888888888";
      const entry = require("../lib/helmut/lage-entwurfsbeleg").baue({userId:id,runId:oldRun,phase:"entwurf",
        antwort,quellen:sourceInputs,profile:fortsetzungsProfil,now:new Date()});
      storage.getLageEntwurfsbeleg = async (owner,key) => {
        assert.equal(owner,id);return key===entry.id ? entry : null;
      };
      row=copy(before);calls=gates=saves=0;
      ai.generateLageBriefing = async (sources,_profile,meta) => {
        assert.deepEqual(meta.gespeicherterEntwurf,antwort);
        await meta.beforeReview();
        return fixtureGenerate(sources);
      };
      const result = await lage.buildLageBriefing(fortsetzungsProfil,{missingOnly:true,repairIncomplete:true,costRunId:newRun,
        fortsetzenNachZeitbudget:oldRun,beforeGenerate:async owner=>{assert.equal(owner,id);gates++;}});
      assert.equal(result.available,true,JSON.stringify(result));assert.equal(calls,1);assert.equal(gates,1);
      assert.equal(saves,1);assert.deepEqual(row.payload.vorherigerStand,before);
    });
    await test("Alter Entwurf ohne aktuellen Dokumentvertrag bleibt Beleg, wird aber nicht blind weiterverwendet", async () => {
      const profil = { id, committees: ["Haushalt"] }, oldRun = "nachlauf500-666666666", newRun = "nachlauf500-999999999";
      const veraltet = { paragraphs: sourceInputs[0].quellenbelege.map(q => ({ text: q.titel,
        vorgang_ids: ["vg-beleg"] })) };
      const entry = require("../lib/helmut/lage-entwurfsbeleg").baue({ userId: id, runId: oldRun,
        phase: "entwurf", antwort: veraltet, quellen: sourceInputs, profile: profil, now: new Date() });
      storage.getLageEntwurfsbeleg = async (owner, key) => { assert.equal(owner, id); return key === entry.id ? entry : null; };
      row = copy(before); calls = gates = saves = 0;
      ai.generateLageBriefing = async (sources, _profile, meta) => {
        calls++; assert.equal(meta.gespeicherterEntwurf, undefined);
        return { paragraphs: sources[0].quellenbelege.map(q => ({ text: q.titel + ".", vorgang_ids: ["vg-beleg"],
          quellen_ids: [q.quelle_id], belegstellen: [{ quelle_id: q.quelle_id, text: q.titel }] })),
          qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION } };
      };
      const result = await lage.buildLageBriefing(profil, { missingOnly: true, repairIncomplete: true,
        costRunId: newRun, fortsetzenNachZeitbudget: oldRun,
        beforeGenerate: async owner => { assert.equal(owner, id); gates++; } });
      assert.equal(result.available, true, JSON.stringify(result)); assert.equal(calls, 1); assert.equal(gates, 1);
      assert.equal(saves, 1); assert.equal(entry.payload.antwort.paragraphs[0].quelle_id, undefined);
    });
    await test("Qualitaetsablehnung behaelt Alttext unveraendert", async () => {
      row = copy(before);
      ai.generateLageBriefing = async () => { calls++; const e = new Error("ai-text-source-support");
        e.code = "LAGE_AI_FAILURE"; e.grund = "ai-text-source-support"; throw e; };
      const r = await run(); assert.equal(r.reason, "ai-text-source-support"); assert.deepEqual(row, before);
    });
    await test("Schreibkonflikt nach Generierung meldet Fehler statt Erfolg", async () => {
      row = copy(before);
      ai.generateLageBriefing = async sources => ({ paragraphs: sources[0].quellenbelege.map(q => ({
        text: q.titel + ".", vorgang_ids: ["vg-beleg"], quellen_ids: [q.quelle_id],
        belegstellen: [{ quelle_id: q.quelle_id, text: q.titel }]
      })), qualitaet: { version: require("../lib/helmut/lage-textqualitaet").VERSION } });
      storage.saveRenderedBriefingV3 = async () => ({ saved: false, reason: "conflict" });
      assert.equal((await run()).reason, "store-error"); assert.deepEqual(row, before);
    });
  } finally { Object.assign(storage, prior); ai.generateLageBriefing = generate; safety.guardKnowledgeObject = guard; }
  console.log(`${passed}/${passed} Reparaturpruefungen bestanden`);
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => mock.timers.reset());
