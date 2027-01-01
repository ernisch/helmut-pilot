"use strict";

// Vergleicht denselben Stand unter zwei Node-Versionen (Workflow „Node 26 Vorschau“).
//   node scripts/ci-node-vergleich.js aufnehmen <suitenprotokoll> <ziel.json>
//   node scripts/ci-node-vergleich.js vergleichen <alt.json> <neu.json>
// Rot wird der Vergleich nur, wenn eine Suite unter der neuen Version durchfällt, die unter
// der alten besteht. Suiten, die unter beiden durchfallen, werden gezählt und genannt.
const fs = require("node:fs");

function suiten(protokoll) {
  const ergebnis = {};
  for (const [, stand, name] of protokoll.matchAll(/^(PASS|FAIL) {2}(\S+\.js) \(\d+ms/gm)) ergebnis[name] = stand;
  return ergebnis;
}

// Die Datums- und Zahlformen, in denen Helmut Texte ausgibt, samt beider Zeitumstellungen.
function darstellung() {
  const zeiten = ["2027-01-01T05:30:00Z", "2027-03-28T00:59:59Z", "2027-03-28T01:00:00Z", "2027-10-31T00:30:00Z", "2027-10-31T01:30:00Z"];
  const formen = [{ dateStyle: "full", timeStyle: "short" }, { dateStyle: "long" }, { dateStyle: "medium", timeStyle: "medium" },
    { dateStyle: "short", timeStyle: "long" }, { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" },
    { day: "numeric", month: "long", year: "numeric" }, { timeZoneName: "short", hour: "2-digit" }];
  const werte = {};
  for (const sprache of ["de-DE", "en-CA", "sv-SE", "en-US", "en-GB"]) for (const [i, form] of formen.entries()) for (const zeit of zeiten)
    werte[`${sprache} ${i} ${zeit}`] = new Date(zeit).toLocaleString(sprache, { timeZone: "Europe/Berlin", ...form });
  for (const [name, form] of Object.entries({ zahl: {}, euro: { style: "currency", currency: "EUR" }, prozent: { style: "percent", maximumFractionDigits: 1 } }))
    werte[name] = (1234567.891).toLocaleString("de-DE", form);
  werte.sortierung = ["Zoll", "Ähre", "ähnlich", "Apfel", "Öl", "ß", "ss", "Straße", "10", "9"].sort((a, b) => a.localeCompare(b, "de")).join(" ");
  return werte;
}

function vergleiche(alt, neu) {
  const namen = [...new Set([...Object.keys(alt.suiten), ...Object.keys(neu.suiten)])].sort();
  const mit = (a, b) => namen.filter(n => alt.suiten[n] === a && neu.suiten[n] === b);
  return {
    gleichGruen: mit("PASS", "PASS"), gleichRot: mit("FAIL", "FAIL"),
    nurNeuRot: mit("PASS", "FAIL"), nurAltRot: mit("FAIL", "PASS"),
    unvollstaendig: namen.filter(n => !alt.suiten[n] || !neu.suiten[n]),
    darstellung: Object.keys(alt.darstellung).filter(k => alt.darstellung[k] !== neu.darstellung[k])
      .map(k => `${k}: ${JSON.stringify(alt.darstellung[k])} → ${JSON.stringify(neu.darstellung[k])}`)
  };
}

function main([modus, a, b]) {
  if (modus === "aufnehmen") {
    const { node, v8, undici, openssl, icu, cldr, tz, zlib, modules } = process.versions;
    const aufnahme = { versionen: { node, v8, undici, openssl, icu, cldr, tz, zlib, modules },
      suiten: suiten(fs.readFileSync(a, "utf8")), darstellung: darstellung() };
    fs.writeFileSync(b, JSON.stringify(aufnahme, null, 1));
    console.log(JSON.stringify(aufnahme.versionen));
    return Object.keys(aufnahme.suiten).length ? 0 : 1;
  }
  if (modus !== "vergleichen") throw Error("aufruf-ungueltig");
  const alt = JSON.parse(fs.readFileSync(a, "utf8")), neu = JSON.parse(fs.readFileSync(b, "utf8"));
  const e = vergleiche(alt, neu);
  console.log(`Alt ${JSON.stringify(alt.versionen)}\nNeu ${JSON.stringify(neu.versionen)}`);
  console.log(`Unter beiden grün: ${e.gleichGruen.length}`);
  for (const [titel, liste] of [["Unter beiden rot", e.gleichRot], ["Nur neu rot", e.nurNeuRot], ["Nur alt rot", e.nurAltRot],
    ["Nur unter einer Version gelaufen", e.unvollstaendig], ["Andere Datums- oder Zahldarstellung", e.darstellung]]) {
    console.log(`${titel}: ${liste.length}`);
    for (const eintrag of liste) console.log(`  ${eintrag}`);
  }
  return e.nurNeuRot.length || e.unvollstaendig.length || !e.gleichGruen.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { suiten, vergleiche };
