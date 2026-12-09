#!/usr/bin/env node
"use strict";
// Entfernt die deaktivierten synthetischen Testkonten aus dem Auth-Store.
// Standard ist ein reiner Trockenlauf (nur lesen). Ausfuehren nur bewusst:
//   HELMUT_BESTAETIGUNG=synthetik-konten-entfernen node scripts/synthetik-konten-entfernen.js --ausfuehren
// Zugangsdaten kommen ausschliesslich aus process.env (Betreiberumgebung), nie aus Dateien.
const B = require("../lib/helmut/synthetik-konten-bereinigung");

async function main(argv, env, deps = {}) {
  const storage = deps.storage || require("../lib/helmut/storage");
  const store = await storage.readAuthStore();
  const p = B.plane(store);
  console.log(`Konten gesamt: ${p.gesamt}, synthetisch und deaktiviert: ${p.ids.length}, bleiben: ${p.bleiben}`);
  if (!argv.includes("--ausfuehren")) { console.log("Trockenlauf: nichts geaendert."); return 0; }
  if (env.HELMUT_BESTAETIGUNG !== "synthetik-konten-entfernen") {
    console.error("Abbruch: HELMUT_BESTAETIGUNG fehlt oder ist falsch."); return 2;
  }
  let entfernt = 0;
  await storage.mutateAuthStore(s => {
    const plan = B.plane(s);
    B.entferne(s, plan.ids);
    entfernt = plan.ids.length;
    return s;
  });
  const danach = B.plane(await storage.readAuthStore());
  console.log(`Entfernt: ${entfernt}. Danach gesamt: ${danach.gesamt}, synthetisch uebrig: ${danach.ids.length}`);
  return danach.ids.length === 0 ? 0 : 1;
}

if (require.main === module) main(process.argv.slice(2), process.env).then(c => process.exit(c),
  e => { console.error(e && e.message ? e.message : e); process.exit(1); });
module.exports = { main };
