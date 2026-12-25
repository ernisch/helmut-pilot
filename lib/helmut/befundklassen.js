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
// 25.12.2026: Bis hierher konnte ein belegter Anbieter-HTTP-Fehler (z. B. Azure
// HTTP 500) im Kostenabschluss als `betriebskosten-abschluss-unbestaetigt`
// erscheinen. Der Fix erhaelt die Anbieterklasse. Production hat nach dem
// 24.12.-Stichtag genau eine solche Altzeile (updated_at 2026-12-25T16:30:45.113386Z,
// vg-beschäftigungsentwicklun-20261225-512807); nur bis einschliesslich dieses
// belegten Stands gilt die maskierte Altform als historisch.
const KOSTENABSCHLUSS_ALT_BIS = "2026-12-25T16:30:45.113386Z";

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
const KOSTENABSCHLUSS_GRUND = "modellfehler:betriebskosten-abschluss-unbestaetigt";
// Nur 429 und 5xx sind belegte Anbieter-/Transportfehler; andere 4xx (z. B. 400)
// bleiben als echte technische Unklarheit sichtbar und alarmieren weiter.
const ANBIETER_HTTP_GRUND = /^modellfehler:(?:Azure|OpenAI) HTTP (?:429|5\d{2})$/;

function vorHistorischemStand(zeit) {
  const t = Date.parse(zeit || "");
  return Number.isFinite(t) && t < Date.parse(HISTORISCHER_STAND_BIS);
}

function istAltKostenabschluss(grund, zeit) {
  const t = Date.parse(zeit || "");
  return String(grund == null ? "" : grund).trim() === KOSTENABSCHLUSS_GRUND
    && Number.isFinite(t) && t <= Date.parse(KOSTENABSCHLUSS_ALT_BIS);
}

function istBelegterAnbieterHttpFehler(grund) {
  return ANBIETER_HTTP_GRUND.test(String(grund == null ? "" : grund).trim());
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
  if (istBelegterAnbieterHttpFehler(text)) return "anbieterfehler";
  if (text.startsWith("modellfehler:")) return "modellfehler";
  if (text.startsWith("speicherfehler:")) return "speicherfehler";
  if (text === "absturz-nach-modellstart") return "absturz";
  return "sonstig";
}

// Fasst die `unbekannt`-Reservierungen fuer Health Watch und Motor-Health
// zusammen: sichtbar bleibt alles, als aktuell gilt aber nur, was nach dem
// historischen Stand liegt und weder belegt verworfen noch ein belegter
// Anbieter-HTTP-Fehler ist.
function fasseUnbekannteAusgaengeZusammen(rows) {
  const gruppen = { verworfen: 0, anbieterfehler: 0, modellfehler: 0, speicherfehler: 0, absturz: 0, sonstig: 0 };
  let aktuell = 0, altbestand = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    const klasse = klassifiziereUnbekanntenGrund(row?.letzter_grund);
    gruppen[klasse] += 1;
    if (klasse === "verworfen") continue;
    if (vorHistorischemStand(row?.updated_at) || istAltKostenabschluss(row?.letzter_grund, row?.updated_at)) {
      altbestand += 1;
      continue;
    }
    if (klasse === "anbieterfehler") continue;
    aktuell += 1;
  }
  return { gesamt: Array.isArray(rows) ? rows.length : 0, aktuell, altbestand, ...gruppen };
}

module.exports = {
  HISTORISCHER_STAND_BIS,
  KOSTENABSCHLUSS_ALT_BIS,
  VERWORFENE_GRUENDE,
  vorHistorischemStand,
  istAltKostenabschluss,
  istBelegterAnbieterHttpFehler,
  istExternBlockiert,
  istGesperrteAnalyse,
  klassifiziereUnbekanntenGrund,
  fasseUnbekannteAusgaengeZusammen
};
