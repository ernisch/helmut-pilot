"use strict";

// Was eine Karte in Lage und Briefing mindestens tragen muss: einen echten Titel und lesbaren
// Text. Reine Textarbeit am vorhandenen Beleg: kein Abruf, kein Modell, nichts wird ergänzt.
const Q = require("./quellen-auszug");

const PLATZHALTER = "Quellenhinweis";
const NUR_TITEL = new Set(["Artikelauszug fehlt; nur Quellentitel verfügbar.", "Keine nutzbaren Quellentexte für eine Zusammenfassung."]);
const AMTS_PDF = /^https:\/\/(?:dserver|www)\.bundestag\.de\/.+\.pdf$/iu;
const PLENARPROTOKOLL = /^https:\/\/dserver\.bundestag\.de\/btp\/(\d{2})\/\1(\d{3})\.pdf$/u;
// Kopfzeile einer Bundesratsdrucksache: Nummer, Datum und Kürzel der beteiligten Ausschüsse.
const BUNDESRATSKOPF = /B ?u ?n ?d ?e ?s ?r ?a ?t\s+Drucksache\s+\d+(?:\/\d+)+(?:\s*\([^)]{1,40}\))?\s+\d{2}\.\d{2}\.\d{2,4}\s+(?:\p{Lu}[\p{L}]{0,3}\s+-\s+)*/gu;
// Urheber, Ressort und Dokumentkopf einer Bundestagsdrucksache vor dem eigentlichen Text.
const BUNDESTAGSKOPF = /^.{0,300}?Deutscher Bundestag Drucksache \d{1,2}\/\d{1,6} \d{2}\. ?Wahlperiode(?: \d{2}\. ?\d{2}\. ?\d{4})? /u;
const GLIEDERUNGSENDE = /[:;]\s*(?:[IVX]{1,4}|\d{1,2}|\p{L})[.)]?$/u;

// Amtliche PDF tragen Seitenköpfe, Trennstriche und zerrissene Überschriften im Text.
const amtstext = (url, text) => AMTS_PDF.test(String(url || ""))
  ? require("./drucksachen-karte").lesbar(Q.plain(text).replace(BUNDESRATSKOPF, " ")).replace(BUNDESTAGSKOPF, "") : text;
const istTextrest = satz => GLIEDERUNGSENDE.test(String(satz || "").trim());

// Der Feed, der ein Plenarprotokoll verlinkt, ist nicht dessen Herausgeber.
function quellname(url) {
  const protokoll = PLENARPROTOKOLL.exec(String(url || ""));
  return protokoll ? `Deutscher Bundestag – Plenarprotokoll ${protokoll[1]}/${Number(protokoll[2])}` : null;
}

const titelVon = karte => String(karte?.displayTitle || karte?.title || "").trim();
function textVon(karte) {
  const text = Q.plain(karte?.displaySummary || (typeof karte?.summary === "string" ? karte.summary : karte?.summary?.wasIstPassiert));
  return NUR_TITEL.has(text) ? "" : text;
}
const hatText = karte => Boolean(textVon(karte));
const ohneTitel = karte => !titelVon(karte) || titelVon(karte) === PLATZHALTER;
const norm = text => text.toLocaleLowerCase("de").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Karten mit Inhalt zuerst, die Reihenfolge darin bleibt. */
const inhaltZuerst = (liste, hatInhalt) => [...liste.filter(hatInhalt), ...liste.filter(x => !hatInhalt(x))];

/**
 * Anzeigeordnung: ohne Titel keine Karte, Inhalt vor bloßer Überschrift, wortgleiche Karten nur
 * einmal. Die erste Karte bleibt und nennt auch die Quellen der wortgleichen. Ähnliche Karten
 * bleiben getrennt. Ohne Änderung kommt dieselbe Liste zurück.
 */
function ordne(karten) {
  const mitInhalt = karten.filter(k => hatText(k) || !ohneTitel(k)), einmalig = new Map();
  for (const karte of inhaltZuerst(mitInhalt, hatText)) {
    const schluessel = `${norm(titelVon(karte))}|${norm(textVon(karte))}`, erste = einmalig.get(schluessel);
    if (!erste) { einmalig.set(schluessel, karte); continue; }
    const bekannt = new Set((erste.sources || []).map(q => q.url));
    const sources = [...(erste.sources || []), ...(karte.sources || []).filter(q => !bekannt.has(q.url))];
    einmalig.set(schluessel, { ...erste, sources, ...(Object.hasOwn(erste, "sourceCount") ? { sourceCount: sources.length } : {}) });
  }
  const neu = [...einmalig.values()];
  return neu.length === karten.length && neu.every((k, i) => k === karten[i]) ? karten : neu;
}

module.exports = { PLATZHALTER, amtstext, istTextrest, quellname, hatText, inhaltZuerst, ordne };
