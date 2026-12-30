"use strict";

// Datenschutz — Aufbewahrung/Löschung: sicherer TROCKENLAUF und gated Ausführung.
// ============================================================================
// STANDARD IST DER TROCKENLAUF. Ohne --execute wird NICHTS gelöscht. Die
// Ausführung läuft ausschließlich über die atomaren, batchweisen RPC-Funktionen
// der Migration 20261225120000_speicher_retention.sql (plus die bestehende
// helmut_jobs_bereinigen-Funktion für erledigte Aufträge). Der frühere
// ungesicherte ID-Listen-Löschpfad ist deaktiviert.
//
//   node scripts/retention-dryrun.js
//   node scripts/retention-dryrun.js --execute --max-zeilen=500
//
// --execute verlangt zusätzlich HELMUT_RETENTION_EXECUTE=on und den V3-Store.
// Die automatische tägliche Bereinigung ist davon getrennt und braucht
// zusätzlich HELMUT_RETENTION_AUTO=on; beide Schalter sind standardmäßig AUS.

const storage = require("../lib/helmut/storage");
const { retentionExecuteEnabled } = require("../lib/helmut/retention");
const lauf = require("../lib/helmut/retention-lauf");
const wartung = require("../lib/helmut/release-wartung");

function argNum(name, fallback) {
  const treffer = process.argv.find((a) => a.startsWith(`--${name}=`));
  return treffer ? Number(treffer.split("=")[1]) : fallback;
}

async function main() {
  const execute = process.argv.includes("--execute");
  const maxZeilen = argNum("max-zeilen", lauf.STANDARD_MAX_ZEILEN);
  if (!Number.isSafeInteger(maxZeilen) || maxZeilen < 1 || maxZeilen > 5000) {
    console.error("ABBRUCH: --max-zeilen muss eine ganze Zahl zwischen 1 und 5000 sein.");
    process.exit(2);
  }
  if (!execute) {
    try {
      const bericht = await lauf.trockenlauf({ jetztMs: Date.now() });
      console.log(JSON.stringify(bericht, null, 2));
      console.log("\n(TROCKENLAUF — keine Löschung. Ausführung nur mit --execute + HELMUT_RETENTION_EXECUTE=on; freigabepflichtig.)");
      return;
    } catch (error) {
      console.log(JSON.stringify({
        dryRun: true, available: false,
        reason: (error && (error.message || error.name)) || "trockenlauf-nicht-verfuegbar",
        hinweis: "Kein stilles Grün: Schema/Verbindung/Retention-RPCs sind nicht bestätigt; es wurde nichts gelöscht."
      }, null, 2));
      process.exit(2);
    }
  }
  if (!storage.v3StoreReady()) {
    console.error("ABBRUCH: --execute erfordert HELMUT_V3_STORE=1 + Supabase (v3StoreReady=false).");
    process.exit(2);
  }
  if (!retentionExecuteEnabled()) {
    console.error("ABBRUCH: --execute erfordert zusätzlich HELMUT_RETENTION_EXECUTE=on (freigabepflichtig).");
    process.exit(2);
  }
  try {
    const ergebnis = await wartung.arbeiten("retention-direkt", () => lauf.fuehreAus({
      trockenlauf: false, maxZeilen, jetztMs: Date.now()
    }));
    if (ergebnis.skipped) {
      console.error(`ABBRUCH: Ausführung nicht erlaubt (${ergebnis.reason || "unbekannt"}).`);
      process.exit(3);
    }
    console.log(JSON.stringify({ dryRun: false, ...ergebnis }, null, 2));
    if (ergebnis.fertig !== true) {
      console.error("HINWEIS: Batch-/Zeitgrenze erreicht; erneuter Aufruf setzt idempotent fort.");
      process.exit(4);
    }
  } catch (error) {
    console.error("ABBRUCH: Retention sicher beendet:",
      String((error && (error.klasse ? `${error.klasse}: ` : "") + (error.message || error.name)) || "unbekannt").slice(0, 300));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fehler:", err && err.message ? String(err.message).slice(0, 300) : "unbekannt");
  process.exit(1);
});
