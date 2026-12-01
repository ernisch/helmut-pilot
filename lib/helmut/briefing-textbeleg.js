"use strict";

// ROLLENTRENNUNG (01.12.2026): Radar darf mit Titeln arbeiten, Briefing und Lage
// stehen nur auf Quellen mit echtem Text.
//
// WOZU: Am 30.11.2026 standen 45 von 57 Briefing-Karten nur auf Titeln. Ein Titel
// traegt keine Begruendung, keine Zahlen, keine Position — die Karte wird duenn.
// Mit echtem Text (Auszug aus dem Original) steigt die Sicherheit messbar
// (Konfidenz mit Text 79, nur Titel 47).
//
// REGEL: Eine Karte ist textbelegt, wenn mindestens eine ihrer Quellen einen
// Auszug hat, der deutlich laenger ist als der Titel (>= 120 Zeichen und
// mindestens 40 Zeichen mehr als der Titel). Ein Titel, der sich selbst als
// "Auszug" wiederholt, zaehlt NICHT.
//
// SCHUTZ: Faellt die Auswahl unter MIN_KARTEN textbelegte Karten, wird NICHT
// gefiltert (fallback). Ein leeres Briefing waere schlimmer als ein duennes;
// der Zustand wird im Ergebnis ehrlich ausgewiesen.
//
// SCHALTER: HELMUT_BRIEFING_NUR_TEXT. Nicht gesetzt = an. "off" = aus.

const MIN_TEXT = 120;
const ABSTAND = 40;
const MIN_KARTEN = 8;

function aktiv(env = process.env) {
  const wert = String(env.HELMUT_BRIEFING_NUR_TEXT ?? "").trim().toLowerCase();
  return !["off", "0", "false", "nein", "no"].includes(wert);
}

// Ein Quellenobjekt aus dem Briefing (`title`/`summary`) ODER aus der Lage
// (`titel`/`auszug`). Beide Formen bezeichnen dasselbe: Titel und gelesener Auszug.
function istTextbelegt(quelle = {}) {
  if (!quelle || typeof quelle !== "object") return false;
  const titel = String(quelle.title ?? quelle.titel ?? "").trim();
  const auszug = String(quelle.summary ?? quelle.auszug ?? "").trim();
  if (auszug.length < MIN_TEXT) return false;
  if (!titel) return true;
  if (auszug.length <= titel.length + ABSTAND) return false;
  // Titelwiederholung mit Trenner ("Titel — Titel") ist kein Text.
  const rest = norm(auszug).split(norm(titel)).join(" ").replace(/\s+/g, " ").trim();
  return rest.length >= MIN_TEXT;
}

function norm(wert) {
  return String(wert || "").toLocaleLowerCase("de").replace(/\s+/g, " ").trim();
}

// Eine Briefing-Karte traegt Text, wenn irgendeine ihrer Quellen ihn traegt.
// Quellen koennen das Ergebnis auch vorab tragen (`textbelegt`), damit Client-Payloads
// keinen Auszug mitschleppen muessen (Lage).
function karteHatText(karte = {}) {
  const quellen = Array.isArray(karte.sources) ? karte.sources : [];
  if (quellen.some((s) => s && (s.textbelegt === true || istTextbelegt(s)))) return true;
  return istTextbelegt(karte.primarySource || {});
}

// Waehlt die textbelegten Karten aus. Items und Empfehlungen laufen parallel;
// nur bei gleicher Laenge wird geschnitten, sonst bleibt alles unveraendert.
function anwenden({ items = [], recommendations = [] } = {}, env = process.env) {
  const liste = Array.isArray(items) ? items : [];
  const empfehlungen = Array.isArray(recommendations) ? recommendations : [];
  const karten = liste.length;
  const textIndizes = [];
  for (let i = 0; i < liste.length; i += 1) if (karteHatText(liste[i])) textIndizes.push(i);
  const mitText = textIndizes.length;
  const schalter = aktiv(env);
  const parallel = empfehlungen.length === karten;
  const anwendbar = schalter && parallel && mitText >= MIN_KARTEN && mitText < karten;
  const behalten = anwendbar ? textIndizes : liste.map((_, i) => i);
  return {
    aktiv: schalter,
    angewendet: anwendbar,
    fallback: schalter && !anwendbar && mitText < karten,
    karten,
    mitText,
    entfernt: karten - behalten.length,
    items: behalten.map((i) => liste[i]),
    recommendations: anwendbar ? textIndizes.map((i) => empfehlungen[i]) : empfehlungen
  };
}

module.exports = { VERSION: 1, aktiv, istTextbelegt, karteHatText, anwenden,
  MIN_TEXT, ABSTAND, MIN_KARTEN };
