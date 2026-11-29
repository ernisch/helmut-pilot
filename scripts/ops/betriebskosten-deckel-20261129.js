"use strict";

// KONTROLLIERTE ANHEBUNG DES GELDDECKELS (Betreiberentscheidung 29.11.2026).
//
// Aufruf im Worker-Container (Trockenlauf ist der Standard):
//   node scripts/ops/betriebskosten-deckel-20261129.js --daily 2 --total 60
//   node scripts/ops/betriebskosten-deckel-20261129.js --daily 2 --total 60 --apply
//
// Ablauf: altes Buch unter seinem eigenen Vertrag pruefen -> neuen Vertrag aus dem alten
// bauen (nur die zwei Deckel) -> Revision pruefen -> optional schreiben -> zuruecklesen
// und dieselben Werte erneut belegen. Es gibt keinen zweiten Schreibpfad und keinen
// Rueckfall auf andere Grenzen.
//
// Der Trockenlauf schreibt nichts und braucht deshalb keine Freigabe. `--apply` ist die
// eigentliche Aenderung und nur nach ausdruecklichem Betreiber-GO auszufuehren.
// Eine Senkung ist ein eigener Rueckweg und verlangt zusaetzlich `--allow-lower`; sie wird
// von `pruefeBuch` abgelehnt, sobald sie unter bereits gebuchten Verbrauch faellt.

const B = require("../../lib/helmut/betriebskosten-budget");
const D = require("../../lib/helmut/betriebskosten-deckel");

function zahlenwert(name, roh) {
  const n = Number(roh);
  if (!Number.isFinite(n) || n <= 0) throw Error(`argument-ungueltig: ${name}`);
  return n;
}

function parse(argv) {
  const args = { apply: false, heruntersetzen: false, dailyLimitUsd: null, totalLimitUsd: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--apply") args.apply = true;
    else if (a === "--allow-lower") args.heruntersetzen = true;
    else if (a === "--daily") args.dailyLimitUsd = zahlenwert("--daily", argv[++i]);
    else if (a === "--total") args.totalLimitUsd = zahlenwert("--total", argv[++i]);
    else throw Error(`argument-unbekannt: ${String(a).slice(0, 40)}`);
  }
  if (args.dailyLimitUsd === null || args.totalLimitUsd === null) throw Error("argument-fehlt: --daily/--total");
  if (args.totalLimitUsd < args.dailyLimitUsd) throw Error("argument-ungueltig: gesamt-kleiner-als-tag");
  return args;
}

async function lauf({ dailyLimitUsd, totalLimitUsd, apply = false, heruntersetzen = false, deps = {} } = {}) {
  const speicher = deps.storage || require("../../lib/helmut/storage");
  const jetzt = deps.now || (() => new Date());
  const gelesen = await speicher.readAuthStore({ strict: true, fields: [B.KEY] });
  const buch = gelesen && gelesen[B.KEY];
  if (!buch) throw Error("geldbuch-fehlt");
  const neuerVertrag = D.vertragMitDeckeln(buch.contract, { dailyLimitUsd, totalLimitUsd });
  const { bericht } = D.revisioniere(buch, neuerVertrag, { heruntersetzen });
  const ergebnis = { ...bericht, apply: Boolean(apply), zeitpunkt: jetzt().toISOString() };
  if (!apply) return { ...ergebnis, geschrieben: false };

  if (typeof speicher.mutateAuthStore !== "function") throw Error("speicher-nicht-schreibfaehig");
  const geschrieben = await speicher.mutateAuthStore(auth => {
    const geprueft = D.revisioniere(auth[B.KEY], neuerVertrag, { heruntersetzen });
    auth[B.KEY] = geprueft.book;
    return geprueft.bericht;
  });
  if (!geschrieben || geschrieben.neuerVertragshash !== bericht.neuerVertragshash) {
    throw Error("revision-nicht-bestaetigt");
  }

  // Ruecklesepruefung: derselbe Vertrag, dieselben Buchungen, derselbe Betrag.
  const nachher = await speicher.readAuthStore({ strict: true, fields: [B.KEY] });
  const neu = nachher && nachher[B.KEY];
  if (!neu) throw Error("ruecklesen-fehlt");
  const stand = B.pruefeBuch(neu, neuerVertrag);
  if (neu.contractHash !== bericht.neuerVertragshash
    || neu.contract.dailyLimitUsd !== dailyLimitUsd
    || neu.contract.totalLimitUsd !== totalLimitUsd
    || stand.total !== bericht.gebundenMicroUsd
    || Object.keys(neu.calls || {}).length !== bericht.buchungen) throw Error("ruecklesen-abweichend");
  return { ...ergebnis, geschrieben: true, rueckgelesen: true, rueckgelesenBound: stand.total };
}

async function main() {
  const args = parse(process.argv.slice(2));
  const backend = String(process.env.HELMUT_STORAGE_BACKEND || "").trim().toLowerCase();
  if (args.apply && backend !== "supabase") throw Error("apply-erfordert-supabase-speicher");
  const ergebnis = await lauf(args);
  console.log(JSON.stringify({ dienst: "gelddeckel", ...ergebnis }));
}

if (require.main === module) {
  main().catch(error => {
    console.error(JSON.stringify({ dienst: "gelddeckel", fehler: String(error?.message || "unbekannt").slice(0, 160) }));
    process.exitCode = 1;
  });
}

module.exports = { lauf, parse };
