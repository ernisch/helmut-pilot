"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const B = require("../../lib/helmut/betriebskosten-budget");

async function lauf({ auftrag, schreiben, abrechnen = false, modellvergleich = false, env = process.env,
  storage = require("../../lib/helmut/storage") }) {
  assert.equal(env.HELMUT_STORAGE_BACKEND, "supabase");
  assert.equal(env.HELMUT_AUTH_PATCH_V1, "on");
  assert.match(env.HELMUT_COMMIT_SHA || "", /^[a-f0-9]{40}$/);
  const c = B.vertrag(env);
  assert.equal(c.dailyLimitUsd, 2);
  assert.equal(c.totalLimitUsd, 60);
  assert.equal(env.HELMUT_EXEC_LOCATION, "hetzner-de");
  assert.match(c.route.responsesUrl, /^https:\/\/helmut-resource\.(?:openai\.azure\.com|services\.ai\.azure\.com)\/openai\/v1\/responses$/);
  if (modellvergleich && schreiben) {
    // Der erste Release schafft nur einen lesekompatiblen Rückfallstand.
    throw Object.assign(new Error("Kompatibler Rückfallstand muss vor der Schreibfreigabe nachgewiesen sein"),
      { reason: "betriebskosten-modellvergleich-leserphase" });
  }
  const feld = { strict: true, fields: [B.KEY] };
  const vorher = (await storage.readAuthStore(feld))?.[B.KEY];
  B.pruefeBuch(vorher, c);
  const spur = modellvergleich ? "modellvergleich" : "redaktionsAbnahme";
  if (!schreiben) return { reserve: vorher[spur] || null, revision: env.HELMUT_COMMIT_SHA };
  assert(auftrag, "Einmaliger Abnahmeauftrag erforderlich");
  const buchen = !modellvergleich ? B.redaktionsreserveBuchen
    : abrechnen ? B.modellvergleichAbschliessen : B.modellvergleichBuchen;
  const geschrieben = await buchen(auftrag, { storage, env });
  const nachher = (await storage.readAuthStore(feld))?.[B.KEY];
  B.pruefeBuch(nachher, c);
  assert.deepEqual(nachher[spur], geschrieben, "Reserve ist nach dem Schreiben nicht bestätigt");
  return { reserve: nachher[spur], revision: env.HELMUT_COMMIT_SHA };
}

if (require.main === module) {
  (async () => {
    const [modus, ...rest] = process.argv.slice(2);
    assert(rest.length === 0 && ["stand", "einmalig-buchen", "vergleich-stand", "vergleich-buchen", "vergleich-abrechnen"].includes(modus),
      "Aufruf: redaktionsreserve.js stand | einmalig-buchen | vergleich-stand | vergleich-buchen | vergleich-abrechnen");
    const modellvergleich = modus.startsWith("vergleich-");
    const abrechnen = modus === "vergleich-abrechnen";
    const schreiben = ["einmalig-buchen", "vergleich-buchen", "vergleich-abrechnen"].includes(modus);
    const auftragBytes = schreiben ? readFileSync(0) : Buffer.alloc(0);
    assert(auftragBytes.length <= 2048, "Abnahmeauftrag zu groß");
    const r = await lauf({ auftrag: schreiben ? JSON.parse(auftragBytes) : null, schreiben, abrechnen, modellvergleich });
    console.log(JSON.stringify(r));
  })().catch(error => {
    const grund = /^betriebskosten-[a-z0-9-]+$/.test(error?.reason || "") ? error.reason : "redaktionsreserve-operator-unbestaetigt";
    console.error(grund);
    process.exitCode = 1;
  });
}

module.exports = { lauf };
