"use strict";

// Messhilfe des App-Starts: nur Zahlen, nur im Kontext, kein Einfluss auf Ergebnis oder Fehlerpfad.
process.env.HELMUT_STORAGE_BACKEND = "supabase";
process.env.SUPABASE_URL = "https://example.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-test-key";
const assert = require("node:assert/strict");
const Z = require("../lib/helmut/db-zaehler");
const storage = require("../lib/helmut/storage");
const original = globalThis.fetch;
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("PASS " + name); } catch (e) { failed++; console.log("FAIL " + name + "\n" + e.stack); }
}
globalThis.fetch = async url => {
  await new Promise(r => setTimeout(r, 20));
  if (String(url).includes("fehler")) return { ok: false, status: 500, statusText: "x", text: async () => "{}" };
  return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify([{ id: 1 }]) };
};
(async () => {
  await test("Zaehler bucht Anzahl, Warte- und Netzzeit nur im Kontext, Format nur Namen und Zahlen", async () => {
    const z = Z.neu();
    const r = await Z.mitZaehler(z, () => Promise.all([1, 2, 3].map(() => storage.supabaseRequest("/rest/v1/briefings?id=eq.x"))));
    assert.deepEqual(r, [[{ id: 1 }], [{ id: 1 }], [{ id: 1 }]]);
    assert.equal(z.anzahl, 3); assert(z.netzMs >= 3 * 15); assert(z.wartenMs >= 0);
    assert(Z.serverTiming(z).every(v => /^db-(anzahl|warten|netz);dur=\d+$/.test(v)));
    await storage.supabaseRequest("/rest/v1/briefings?id=eq.y");
    assert.equal(z.anzahl, 3, "ausserhalb des Kontexts wird nichts gebucht");
  });
  await test("Fehlerantworten werden gezaehlt und bleiben Fehler", async () => {
    const z = Z.neu();
    await assert.rejects(Z.mitZaehler(z, () => storage.supabaseRequest("/rest/v1/fehler")), /Supabase storage failed \(500\)/);
    assert.equal(z.anzahl, 1);
  });
  globalThis.fetch = original;
  console.log(`${passed} PASS, ${failed} FAIL`);
  if (failed) process.exit(1);
})();
