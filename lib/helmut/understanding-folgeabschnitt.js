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
const { leseQuellenLektuere, hash } = require("./quellen-lektuerebeleg");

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
// Entscheidet nur ueber die Lektuere: der Bestand kann hier eine schmale Kandidatenzeile sein.
function nurFolgeabschnitt(bestand, eingabe, istBestaetigt) {
  if (!eingabe?.quellenRest || bestand?.understanding_status !== "complete") return false;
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

// Die Themensuche liefert Kandidaten ohne Inhaltsfelder. Uebernommen wird nur aus dem
// vollstaendigen, unveraenderten Eintrag; sonst null, nie eine Neufassung aus dem Teilstueck.
async function ladeKern(bestand, lade) {
  const voll = typeof lade === "function" ? await lade(bestand.vorgang_id) : null;
  if (!voll || voll.id !== bestand.id || voll.ko_version !== bestand.ko_version
    || voll.understanding_status !== "complete" || !text(voll.headline) || !text(voll.was_ist_passiert)
    || hash(leseQuellenLektuere(voll)) !== hash(leseQuellenLektuere(bestand))) return null;
  return voll;
}

// Der uebernommene Kern fuellt die Pflichtfelder. Deshalb wird die Antwort selbst geprueft,
// sonst gaelte ein Abschnitt nach einer leeren oder abgebrochenen Antwort als gelesen.
// Ein leerer Text ist erlaubt: nicht jeder Abschnitt enthaelt ein eigenes Ereignis.
function antwortFehler(antwort) {
  const fehler = (felder, passt) => felder.filter(f => !passt(antwort?.[f]))
    .map(f => `${antwort?.[f] === undefined ? "schema-pflichtfeld" : "schema-typ"}:${f}`);
  return [...fehler(["was_ist_passiert", "warum_wichtig", "wer_ist_betroffen", "handlungsempfehlung"], v => typeof v === "string"),
    ...fehler(["parteien", "ausschuesse", "ministerien", "risiken", "chancen"], Array.isArray)];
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
// Hatte der Anfang keine belegten Themen, bleibt das so: ein Nebenpunkt wird nicht Hauptthema.
function behalteThemen(bestand, ko) {
  const themen = fachthemen.fuerNeueVersion(bestand, ko.ko_version);
  ko.tags = themen ? [...bestand.tags] : [];
  ko.classification_confidence = { ...(ko.classification_confidence || {}),
    [fachthemen.FELD]: themen || fachthemen.pruefe({}, "", ko).nachweis };
  // Nicht uebergebene Felder laesst der Speicherweg unveraendert.
  if (Array.isArray(bestand.policy_field)) ko.policy_field = [...bestand.policy_field]; else delete ko.policy_field;
  const original = bestand.classification_confidence?.helmut_fachgebiet_original;
  if (original) ko.classification_confidence = { ...(ko.classification_confidence || {}), helmut_fachgebiet_original: structuredClone(original) };
  const vektor = require("./matching").computeFeatureVectorForKnowledgeObject(ko);
  if (Array.isArray(vektor) && vektor.length) ko.embedding = vektor;
  return ko;
}

module.exports = { KERNFELDER, AKTEURSFELDER, nurFolgeabschnitt, ladeKern, antwortFehler, fuehreAntwortZusammen, behalteThemen };
