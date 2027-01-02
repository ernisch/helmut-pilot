"use strict";

// Kennzeichnung KI-erzeugter Texte. Der Client fuehrt dieselbe Zeile und dieselbe Kennung (scripts/ki-kennzeichnung-test.js vergleicht).
const crypto = require("node:crypto");

const HINWEIS = "Mit KI erstellt (Helmut), bitte prüfen.";
// IPTC-Kennung fuer vollstaendig von einem Modell erzeugte Inhalte.
const DIGITAL_SOURCE_TYPE = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";

// Felder der Datenauskunft, in denen Modelltext stehen kann. Notizen, Aufgaben, Profil und Quellen gehoeren nicht dazu.
const AUSKUNFT_FELDER = ["briefings", "personalizedRecommendations", "communicationDrafts", "topicMemory",
  "v3Tabellen.tabellen.briefings", "v3Tabellen.tabellen.personalized_recommendations",
  "v3Tabellen.tabellen.communication_drafts", "v3Tabellen.tabellen.topic_memory", "v3Tabellen.tabellen.office_outputs"];

function kennzeichneAuskunft(auskunft) {
  const entwuerfe = auskunft?.v3Tabellen?.tabellen?.office_outputs;
  const ergebnis = { ...auskunft, kiKennzeichnung: { hinweis: HINWEIS, digitalSourceType: DIGITAL_SOURCE_TYPE,
    felderMitKiText: AUSKUNFT_FELDER } };
  // Jede Zeile dieser Tabelle ist ein einzelner Modelltext.
  if (Array.isArray(entwuerfe)) ergebnis.v3Tabellen = { ...auskunft.v3Tabellen, tabellen: { ...auskunft.v3Tabellen.tabellen,
    office_outputs: entwuerfe.map(zeile => ({ ...zeile, digitalSourceType: DIGITAL_SOURCE_TYPE })) } };
  return ergebnis;
}

// Pruefwert eines erzeugten Textes. Hinweiszeile, Zeilenumbrueche und Leerraum zaehlen nicht, jede andere Aenderung schon.
function pruefwert(text) {
  const normal = String(text || "").normalize("NFKC").replace(/\s+/g, " ").trim();
  const ohneHinweis = normal.endsWith(HINWEIS) ? normal.slice(0, -HINWEIS.length).trim() : normal;
  return ohneHinweis ? `sha256:${crypto.createHash("sha256").update(ohneHinweis).digest("hex")}` : "";
}

module.exports = { HINWEIS, DIGITAL_SOURCE_TYPE, AUSKUNFT_FELDER, kennzeichneAuskunft, pruefwert };

// Nachpruefung: node lib/helmut/ki-kennzeichnung.js < text.txt, dann den Wert mit dem Protokoll „ki.text“ vergleichen.
if (require.main === module) console.log(pruefwert(require("node:fs").readFileSync(0, "utf8")));
