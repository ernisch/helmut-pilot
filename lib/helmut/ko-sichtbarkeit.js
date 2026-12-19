"use strict";

// AUSGESCHLOSSENE KNOWLEDGE OBJECTS
//
// Ein Knowledge Object kann fachlich ausserhalb des Produkts liegen (belegt:
// Stellenanzeigen aus einem Diakonie-Feed, 29.11.2026). Es wird NICHT geloescht —
// der Nachweis bleibt erhalten — aber es darf in keiner Ausgabe erscheinen:
// weder Radar, Briefing, Lage noch als Tagesanlass.
//
// Der Zustand ist ausdruecklich KEIN "pending" (das heisst: noch nicht verstanden)
// und kein Fehler. Er ist eine bewusste administrative Aussonderung und wird
// jederzeit rueckgaengig gemacht, indem `status` wieder auf `neu` gesetzt wird.
const AUSGESCHLOSSEN = "ausgeschlossen";

function istAusgeschlossen(ko) {
  return Boolean(ko) && ko.status === AUSGESCHLOSSEN;
}

function istVerarbeitet(ko) {
  return Boolean(ko && ko.status !== "pending" && !istAusgeschlossen(ko)
    && ko.understanding_status === "complete");
}

function hatVerstandenenText(ko) {
  return istVerarbeitet(ko) && Boolean(ko.was_ist_passiert || ko.warum_wichtig);
}

module.exports = { AUSGESCHLOSSEN, istAusgeschlossen, istVerarbeitet, hatVerstandenenText };
