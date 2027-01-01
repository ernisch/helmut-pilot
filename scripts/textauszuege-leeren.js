#!/usr/bin/env node
"use strict";
// Textauszüge von Anbietern ohne dokumentierte Textfreigabe leeren (Datensparsamkeit). Regel und Bereiche: lib/helmut/textauszuege-leeren.js
//
//   Probelauf (Standard, liest und zählt nur):  node scripts/textauszuege-leeren.js [--bereich=<Bereich>]
//   Ernstfall (freigabepflichtig, Production):  HELMUT_TEXTAUSZUEGE_LEEREN=on node scripts/textauszuege-leeren.js --bereich=dokumente --schreiben --max=200
//   Bereiche: vorgaenge (zählt nur, zuerst ausführen), briefings, zwischenspeicher, fassungen, artikelkontext, dokumente
//
// Geleerter Text ist NICHT wiederherstellbar. Es wird keine Kopie angelegt.
// Exit: 0 fertig, 2 nicht erlaubt oder falsch aufgerufen, 4 Grenze oder Konflikt (erneut starten), 1 Fehler.
const L = require("../lib/helmut/textauszuege-leeren");

function lies(argv, env) {
  const wert = {};
  for (const a of argv) {
    const t = /^--(bereich|max|block)=(.+)$/.exec(a);
    if (a === "--schreiben") wert.schreiben = true;
    else if (t && t[1] === "bereich") wert.bereich = t[2];
    else if (t) wert[t[1]] = Number(t[2]);
    else throw Error("Unbekannte Angabe: " + a.slice(0, 40));
  }
  if (wert.bereich && !L.BEREICHE.includes(wert.bereich)) throw Error("--bereich muss eines sein von: " + L.BEREICHE.join(", "));
  if (wert.schreiben && L.NUR_ZAEHLEN.includes(wert.bereich)) throw Error("Der Bereich " + wert.bereich + " zählt nur.");
  if (wert.schreiben && env.HELMUT_TEXTAUSZUEGE_LEEREN !== "on") throw Error("--schreiben verlangt zusätzlich HELMUT_TEXTAUSZUEGE_LEEREN=on (freigabepflichtig).");
  if (wert.schreiben && (!wert.bereich || !wert.max)) throw Error("--schreiben verlangt --bereich und --max.");
  return { ...wert, storeId: env.HELMUT_SUPABASE_STORE_ID || "main" };
}

async function main(argv = process.argv.slice(2), env = process.env, melde = console.log) {
  let auftrag;
  try { auftrag = lies(argv, env); } catch (error) { melde("ABBRUCH: " + error.message); return 2; }
  const storage = require("../lib/helmut/storage");
  if (!storage.v3StoreReady()) { melde("ABBRUCH: Die Datenbank ist nicht eingerichtet. Es wurde nichts gelesen oder geändert."); return 2; }
  const lauf = () => L.fuehreAus(auftrag, { request: storage.supabaseRequest, storage });
  try {
    const bericht = auftrag.schreiben ? await require("../lib/helmut/release-wartung").arbeiten("textauszuege", lauf) : await lauf();
    melde(JSON.stringify(bericht, null, 2));
    melde(auftrag.schreiben ? "Geleerter Text ist nicht wiederherstellbar." : "PROBELAUF: nichts geändert.");
    return bericht.fertig ? 0 : 4;
  } catch (error) {
    if (error?.bericht) melde(JSON.stringify(error.bericht, null, 2));
    melde("ABBRUCH: " + String(error?.message || "unbekannt").slice(0, 200));
    return 1;
  }
}

module.exports = { main };
if (require.main === module) main().then(code => { process.exitCode = code; });
