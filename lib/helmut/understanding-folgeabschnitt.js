"use strict";

// Reine Zusammenfuehrung fuer lange Originale, die in Abschnitten gelesen werden.
// Kein Modell, Speicher oder Abruf.
//
// Anlass (Production 23.12.2026): Eine Bundestagsseite mit zwei Abschnitten trug nach
// Teil 2 nur noch dessen Nebenantrag als Ueberschrift, Kurzfassung und Beteiligte. Der
// Kern aus Teil 1 war ueberschrieben. Ein Folgeabschnitt kennt den Anfang nicht und kann
// deshalb nicht entscheiden, worum es im ganzen Dokument geht. Er ergaenzt nur Akteure
// und Orte. Als gelesen gilt er weiterhin erst nach eigener gepruefter Antwort.
const fachthemen = require("./understanding-fachthemen");
const { leseQuellenLektuere } = require("./quellen-lektuerebeleg");

// Aussagen ueber den ganzen Vorgang: bleiben beim Stand, der den Anfang gelesen hat. Die
// politische Ebene steht bewusst nicht hier: dafuer gelten Gedaechtnis und Konfliktsperre
// des normalen Zusammensetzens.
const KERNFELDER = Object.freeze([
  "headline", "was_ist_passiert", "warum_wichtig", "wer_ist_betroffen", "handlungsempfehlung",
  "risiken", "chancen", "zeitdruck", "confidence_score", "event_type",
  "display_title", "display_summary", "why_relevant", "recommendation", "display_category",
  "risk_of_no_action", "opportunity_summary", "recommended_communication", "action_items",
  "risk_level", "opportunity_level", "recommended_communication_struct", "action_items_struct"
]);
const AKTEURSFELDER = Object.freeze(["parteien", "ausschuesse", "ministerien", "mentioned_people", "mentioned_mps",
  "mentioned_parties", "mentioned_committees", "mentioned_ministries", "mentioned_locations", "mentioned_organizations"]);

const text = value => typeof value === "string" && value.trim().length > 0;
const gleich = value => String(value).normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();

// Nur wahr, wenn das Modell ausser einem spaeteren Abschnitt nichts Neues bekommt. Jede
// ungelesene Quelle und jeder neue Anfang fuehren weiterhin zu einer vollen Neufassung.
function nurFolgeabschnitt(bestand, eingabe, istBestaetigt) {
  if (!eingabe?.quellenRest || bestand?.understanding_status !== "complete"
    || !text(bestand.headline) || !text(bestand.was_ist_passiert)) return false;
  const gelesen = leseQuellenLektuere(bestand);
  let folge = false;
  for (const q of eingabe.quellen) {
    if (istBestaetigt(q)) continue;
    const alt = gelesen.find(b => b.dokumentId === q.dokumentId && b.quellenHash === q.quellenHash);
    if (!q.abschnitt || q.abschnitt.index < 1 || alt?.abschnitt?.bundleHash !== q.abschnitt.bundleHash
      || alt.geleseneAbschnitte?.length !== q.abschnitt.index) return false;
    folge = true;
  }
  return folge;
}

function ergaenzeListe(alt, neu) {
  const liste = Array.isArray(alt) ? [...alt] : [];
  const bekannt = new Set(liste.map(gleich));
  for (const wert of Array.isArray(neu) ? neu : []) {
    if (bekannt.has(gleich(wert))) continue;
    bekannt.add(gleich(wert)); liste.push(wert);
  }
  return liste;
}

// Die gepruefte Antwort zum Folgeabschnitt, bereit fuer das normale Zusammensetzen.
function fuehreAntwortZusammen(bestand, antwort) {
  const out = { ...antwort };
  for (const feld of KERNFELDER) out[feld] = structuredClone(bestand[feld]);
  for (const feld of AKTEURSFELDER) out[feld] = ergaenzeListe(bestand[feld], antwort[feld]);
  return out;
}

// Themen und Fachgebiet gehoeren zum Kern. Ihre Belege zeigen auf den gelesenen Anfang und
// lassen sich am Folgeabschnitt nicht erneut pruefen, deshalb wird der Nachweis uebernommen.
function behalteThemen(bestand, ko) {
  const themen = fachthemen.fuerNeueVersion(bestand, ko.ko_version);
  if (themen) {
    ko.tags = [...bestand.tags];
    ko.classification_confidence = { ...(ko.classification_confidence || {}), [fachthemen.FELD]: themen };
  }
  if (Array.isArray(bestand.policy_field) && bestand.policy_field.length) ko.policy_field = [...bestand.policy_field];
  const original = bestand.classification_confidence?.helmut_fachgebiet_original;
  if (original) ko.classification_confidence = { ...(ko.classification_confidence || {}), helmut_fachgebiet_original: structuredClone(original) };
  const vektor = require("./matching").computeFeatureVectorForKnowledgeObject(ko);
  if (Array.isArray(vektor) && vektor.length) ko.embedding = vektor;
  return ko;
}

module.exports = { KERNFELDER, AKTEURSFELDER, nurFolgeabschnitt, fuehreAntwortZusammen, behalteThemen };
