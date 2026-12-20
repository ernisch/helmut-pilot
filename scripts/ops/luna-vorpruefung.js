"use strict";

// Liest das vorhandene Geldbuch und prüft den neuen Kopf vollständig im Speicher.
// Schreiben und Modellversand existieren in diesem Operator nicht.
const B = require("../../lib/helmut/betriebskosten-budget");
const luna = require("../../lib/helmut/azure-luna");

async function pruefe({ storage = require("../../lib/helmut/storage"), now = () => new Date() } = {}) {
  const gelesen = await storage.readAuthStore({ strict: true, fields: [B.KEY] });
  const zeitpunkt = now().toISOString();
  const alt = gelesen?.[B.KEY];
  const neu = B.lunaBuchVorbereiten(alt, zeitpunkt);
  const stand = B.pruefeBuch(neu, neu.contract);
  return {
    zeitpunkt, vorigerVertrag: alt.contractHash, lunaVertrag: neu.contractHash,
    tagesdeckelUsd: neu.contract.dailyLimitUsd, gesamtdeckelUsd: neu.contract.totalLimitUsd,
    gebundenMicroUsd: stand.total, buchungen: Object.keys(neu.calls).length,
    ungeklaert: Object.values(neu.calls).filter(call => call.status === "ungeklaert").length,
    reserveBei8000AusgabetokenMicroUsd: luna.kostenMicroUsd(luna.MAX_INPUT_TOKENS, 8_000),
    geschrieben: false
  };
}

if (require.main === module) {
  if (process.argv.length !== 2) {
    console.error("luna-vorpruefung-erwartet-keine-argumente");
    process.exitCode = 1;
  } else {
    pruefe().then(ergebnis => console.log(JSON.stringify(ergebnis)), error => {
      console.error(/^betriebskosten-[a-z0-9-]+$/.test(error?.reason || "") ? error.reason : "luna-vorpruefung-fehlgeschlagen");
      process.exitCode = 1;
    });
  }
}

module.exports = { pruefe };
