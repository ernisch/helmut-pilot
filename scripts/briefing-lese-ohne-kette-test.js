"use strict";

// Speicherleser der Tageszeile: Die Auslieferung liest die Paketfelder ohne `payload.vorherigerStand`
// (5,7 von 6,4 MB, 12-28 s Ladezeit am 08.12.2026). Nur der Transport ist ein deterministischer Ersatz.
process.env.HELMUT_STORAGE_BACKEND = "supabase";
process.env.HELMUT_V3_STORE = "1";
process.env.SUPABASE_URL = "https://example.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-test-key";
const assert = require("node:assert/strict");
const storage = require("../lib/helmut/storage");
const original = globalThis.fetch;
const urls = [];
let ohneLage = false;
const PAKET = { version: 1, mandat: "m-1", tag: "2026-12-08", profilHash: "a".repeat(64), profilHashVersion: 2,
  briefing: { items: [] }, lage: { quellen: [] }, lageAnsicht: { vorgaenge: [] }, pruefung: { fehler: [] },
  erzeugtAm: "2026-12-08T06:10:00.000Z", quellenStand: { x: 1 }, inhaltHash: "b".repeat(64) };
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("PASS " + name); } catch (e) { failed++; console.log("FAIL " + name + "\n" + e.stack); }
}
globalThis.fetch = async url => {
  const u = new URL(url); urls.push(u);
  const select = u.searchParams.get("select");
  const body = select === "*" ? [{ id: "bf-m-1-mandatsbriefing-2026-12-08", user_id: "m-1", slot: "mandatsbriefing",
    generated_at: "2026-12-08T06:10:00+00:00", created_at: "2026-12-08T06:10:01+00:00", payload: { ...PAKET, vorherigerStand: { gross: true } } }]
    : [{ id: "bf-m-1-mandatsbriefing-2026-12-08", user_id: "m-1", slot: "mandatsbriefing",
      generated_at: "2026-12-08T06:10:00+00:00", created_at: "2026-12-08T06:10:01+00:00",
      payload: Object.fromEntries(Object.entries(PAKET).map(([k, v]) =>
        [k, (k === "lage" && ohneLage) || (k === "lageAnsicht" && process.env.OHNE_ANSICHT) ? null : v])) }];
  const text = JSON.stringify(body);
  return { ok: true, status: 200, statusText: "OK", headers: { get: () => null }, text: async () => text, json: async () => body };
};
(async () => {
  await test("ohneKette projiziert feste Paketfelder, nie vorherigerStand, und baut dieselbe Nutzlast", async () => {
    const row = await storage.getRenderedBriefingV3("m-1", "mandatsbriefing", "2026-12-08", { strict: true, ohneKette: true });
    const select = urls.at(-1).searchParams.get("select");
    assert.equal(urls.at(-1).pathname, "/rest/v1/helmut_briefing_kurzzeilen");
    assert.equal(select, "id,user_id,slot,generated_at,created_at,payload");
    assert.equal(urls.at(-1).searchParams.get("user_id"), "eq.m-1");
    assert.deepEqual(row.payload, PAKET);
    assert.equal(row.ohneKette, true); assert.equal(Object.keys(row).includes("ohneKette"), false);
  });
  await test("Ohne Option bleibt der volle Lesevorgang unveraendert", async () => {
    const row = await storage.getRenderedBriefingV3("m-1", "mandatsbriefing", "2026-12-08", { strict: true });
    assert.equal(urls.at(-1).pathname, "/rest/v1/briefings");
    assert.equal(urls.at(-1).searchParams.get("select"), "*");
    assert.deepEqual(row.payload.vorherigerStand, { gross: true }); assert.equal(row.ohneKette, undefined);
  });
  await test("Fehlendes optionales Feld (JSON null) wird nicht als Feld erfunden", async () => {
    process.env.OHNE_ANSICHT = "1";
    try {
      const row = await storage.getRenderedBriefingV3("m-1", "mandatsbriefing", "2026-12-08", { strict: true, ohneKette: true });
      assert.equal(Object.hasOwn(row.payload, "lageAnsicht"), false);
    } finally { delete process.env.OHNE_ANSICHT; }
  });
  await test("Fremdmandant wird auch in der Projektion abgewiesen", async () => {
    await assert.rejects(storage.getRenderedBriefingV3("m-2", "mandatsbriefing", "2026-12-08", { strict: true, ohneKette: true }));
  });
  await test("Teilpaket behält ausdrücklich gespeicherte null-Lage und denselben Inhaltshash", async () => {
    ohneLage = true;
    try {
      const row = await storage.getRenderedBriefingV3("m-1", "mandatsbriefing", "2026-12-08", { strict: true, ohneKette: true });
      assert.deepEqual(row.payload, { ...PAKET, lage: null });
      const { inhaltHash } = require("../lib/helmut/briefing-speicher");
      assert.equal(inhaltHash(row.payload), inhaltHash({ ...PAKET, lage: null }));
    } finally { ohneLage = false; }
  });
  globalThis.fetch = original;
  console.log(`${passed} PASS, ${failed} FAIL`);
  if (failed) process.exit(1);
})();
