"use strict";

// Einheitliche Trennung von aktuell handlungsbeduerftigen Fehlern und
// historischen, extern blockierten oder bewusst gesperrten Faellen.
//
// GRUNDLAGE (Production, rein lesend am 24.12.2026):
// - Alle 2.575 endgueltigen Fehler und alle 665 dauerhaft blockierten Auftraege
//   endeten vor dem Release von #1841 (24.12.2026 22:40 Berlin = 21:40 UTC).
//   Seither kam kein neuer endgueltiger Fehler der Klasse `fehler` hinzu.
// - 296 der 339 `unbekannt`-Reservierungen tragen `validierung-fehlgeschlagen`
//   (belegt empfangene und verworfene Modellantwort), 28 einen benannten
//   Modellfehler, 6 einen Speicherfehler und 9 einen Absturz. Keine davon hat
//   ein Ergebnis; sie sind historisch gesperrt und bleiben sichtbar.
// - 12 wartende Auftraege sind Herausgeberrechte (`herausgeber-nicht-freigegeben`),
//   2 sind `titel-only: mandatsthema-nicht-erkannt`. Beides ist keine
//   handlungsbeduerftige Warteschlangenarbeit.
//
// Der Stichtag ist die Grenze des dokumentierten Fixstands, nicht eine
// Alarmdaempfung: neue Zeilen danach werden weiterhin als aktuell gemeldet.
// Die Zahlen bleiben getrennt sichtbar; nichts wird geloescht oder umgeschrieben.
const HISTORISCHER_STAND_BIS = "2026-12-24T21:40:00.000Z";

const EXTERN_BLOCKIERT = Object.freeze([
  /^(?:zurueckgestellt:\s*)?artikelkontext-offen:\s*herausgeber-nicht-freigegeben$/i,
  /^(?:zurueckgestellt:\s*)?artikel-abseits:\s*herausgeber-nicht-freigegeben$/i,
  /^(?:zurueckgestellt:\s*)?artikel-abseits:\s*pdf-ohne-freigabe$/i
]);

// Gesperrte oder belegt verworfene Analysefaelle: sichtbar, aber ohne
// automatische Handlung und kein neuer Warteschlangenfehler.
const GESPERRTE_ANALYSE = Object.freeze([
  /^artikel-pruefung-fehlgeschlagen:\s*vorgang-gesperrt\b/i,
  /^artikel-pruefung-fehlgeschlagen:\s*skipped-failed\b/i,
  /^modellausgang-unbekannt:/i
]);

const VERWORFENE_GRUENDE = new Set([
  "validierung-fehlgeschlagen",
  "ki-antwort-nicht-verwertbar",
  "aktualisierung-ungueltig"
]);

function vorHistorischemStand(zeit) {
  const t = Date.parse(zeit || "");
  return Number.isFinite(t) && t < Date.parse(HISTORISCHER_STAND_BIS);
}

function istExternBlockiert(text) {
  const t = String(text == null ? "" : text).trim();
  return EXTERN_BLOCKIERT.some(muster => muster.test(t));
}

function istGesperrteAnalyse(text) {
  const t = String(text == null ? "" : text).trim();
  return GESPERRTE_ANALYSE.some(muster => muster.test(t));
}

// Ein belegt verworfener Modellausgang ist kein ungeklaerter Ausgang.
// Die Gruende werden wertfrei als feste Klassen zusammengefasst.
function klassifiziereUnbekanntenGrund(grund) {
  const text = String(grund == null ? "" : grund).trim();
  if (VERWORFENE_GRUENDE.has(text)) return "verworfen";
  if (text.startsWith("modellfehler:")) return "modellfehler";
  if (text.startsWith("speicherfehler:")) return "speicherfehler";
  if (text === "absturz-nach-modellstart") return "absturz";
  return "sonstig";
}

module.exports = {
  HISTORISCHER_STAND_BIS,
  VERWORFENE_GRUENDE,
  vorHistorischemStand,
  istExternBlockiert,
  istGesperrteAnalyse,
  klassifiziereUnbekanntenGrund
};
