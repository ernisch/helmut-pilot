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
// „A. Problem …“ oder „… A.“ ist Gliederung, „Antrag der Fraktion …“ und ein Inhaltsverzeichnis sind Kopf.
const GLIEDERUNG = /^(?:\p{Lu}|[IVX]{2,4})\. \p{Lu}|(?<!\p{L})(?:\p{Lu}|[IVX]{2,4})\.$|^Inhaltsverzeichnis|^(?:Antrag|Gesetzentwurf|(?:Kleine|Große) Anfrage|Antwort|Unterrichtung|Beschlussempfehlung|(?:Entschließungs|Änderungs)antrag)(?: und Bericht)? (?:der|des|von|durch) /u;
const istTextrest = (satz, drucksache = false) => {
  const text = String(satz || "").trim();
  return GLIEDERUNGSENDE.test(text) || (drucksache && GLIEDERUNG.test(text));
};

const ARTEN = ["Kleine Anfrage", "Große Anfrage", "Antwort", "Entschließungsantrag", "Änderungsantrag", "Antrag", "Gesetzentwurf",
  "Beschlussempfehlung und Bericht", "Beschlussempfehlung", "Unterrichtung"];
/** Dokumentart einer Parlamentsdrucksache aus DIP-Feldern, Dokumenttyp oder Dokumentkopf; "" wenn unbekannt, sonst null. */
function drucksachenart(q) {
  let felder = null;
  try { felder = require("./dip-quellfelder").lese(q); } catch { /* ungültige Felder belegen nichts */ }
  const typ = felder?.dokumenttyp || q?.document_type || q?.documentType || "";
  if (ARTEN.includes(typ)) return typ;
  if (!require("./drucksachen-karte").drucksache(q?.url || q?.canonical_url)) return null;
  const text = Q.plain(q.summary), rest = text.replace(BUNDESTAGSKOPF, "");
  const ausKopf = ARTEN.find(art => (rest !== text && rest.startsWith(art + " ")) || Q.plain(q.title).startsWith(art + " "));
  return ausKopf || (/^(?:.{0,300} )?Der (?:Deutsche )?Bundestag wolle beschlie(?:ß|ss)en:/u.test(text) ? "Antrag" : "");
}

// Der Verfahrensstand einer Drucksache ist ihre Dokumentart. Was in ihr über Beschlüsse steht, behauptet der Urheber.
const STAND = { Antrag: "antrag", Entschließungsantrag: "antrag", Änderungsantrag: "antrag", Gesetzentwurf: "antrag" };
const drucksachenstand = art => ({ stufen: STAND[art] ? [STAND[art]] : [],
  hinweis: STAND[art] ? art : art.startsWith("Beschlussempfehlung") ? "Ausschussempfehlung" : "" });

const ZUSCHREIBUNG = { Gesetzentwurf: "Im Gesetzentwurf heißt es:", "Kleine Anfrage": "Die Fragesteller schreiben:", "Große Anfrage": "Die Fragesteller schreiben:",
  "Beschlussempfehlung und Bericht": "In der Beschlussempfehlung heißt es:", Beschlussempfehlung: "In der Beschlussempfehlung heißt es:",
  "": "In der Drucksache heißt es:" };
/** Wer spricht, steht vor dem Satz. Eine Beschlussformel sagt es selbst, die Begründung danach (Stelle in `quelltext`) nicht. */
function zugeschrieben(text, art, quelltext = "") {
  const wer = ZUSCHREIBUNG[art] || (STAND[art] ? "Im Antrag heißt es:" : ""), saetze = Q.saetze(text);
  if (!text || !wer) return text;
  if (!/^Der (?:Deutsche )?Bundestag wolle /u.test(text)) return `${wer} ${text}`;
  const ab = quelltext.indexOf("Begründung:"), erster = ab < 0 ? -1 : saetze.findIndex(satz => quelltext.indexOf(satz) > ab);
  return erster < 0 ? text : [...saetze.slice(0, erster), wer, ...saetze.slice(erster)].join(" ");
}

/**
 * Sätze einer Drucksache ohne Kopf, Titel und Beschlussformel. Beginnt der Rest trotzdem mit
 * Kopfzeilen oder Gliederung, ist der Anfang unklar; dann bleibt es beim Titel.
 */
function drucksachensaetze(text, titel) {
  const saetze = Q.saetze(Q.satzpraefix(ohneRahmen(text, titel), 1800)).map(s => s.replace(/^Begründung:\s+/u, "")).filter(Boolean);
  return saetze.length && istTextrest(saetze[0], true) ? [] : saetze;
}
function ohneRahmen(text, titel) {
  const problem = /^.{0,700}?(?<!\p{L})A\. Problem(?: und Ziel)? (?=\p{Lu})/u.exec(text);
  if (problem) return text.slice(problem[0].length).split(/ B\. Lösung(?!\p{L})/u)[0];
  const formel = /(?<!\p{L})Der (?:Deutsche )?Bundestag wolle beschlie(?:ß|ss)en: (?:I\. )?(?:Der (?:Deutsche )?Bundestag stellt fest: )?/u.exec(text);
  if (formel) return text.slice(formel.index + (/I\. |fest: /u.test(formel[0]) ? formel[0].length : 0));
  const stelle = titel.length < 12 ? -1 : text.slice(0, 700).indexOf(titel);
  return stelle < 0 ? text : text.slice(stelle + titel.length).trim();
}

// Der Feed, der ein Plenarprotokoll verlinkt, ist nicht dessen Herausgeber.
function quellname(url) {
  const protokoll = PLENARPROTOKOLL.exec(String(url || ""));
  return protokoll ? `Deutscher Bundestag – Plenarprotokoll ${protokoll[1]}/${Number(protokoll[2])}` : null;
}

const norm = text => text.toLocaleLowerCase("de").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const titelVon = karte => String(karte?.displayTitle || karte?.title || "").trim();
function textVon(karte) {
  const text = Q.plain(karte?.displaySummary || (typeof karte?.summary === "string" ? karte.summary : karte?.summary?.wasIstPassiert));
  // Eine wiederholte Überschrift ist kein Inhalt.
  return NUR_TITEL.has(text) || norm(text) === norm(titelVon(karte)) ? "" : text;
}
const hatText = karte => Boolean(textVon(karte));
const ohneTitel = karte => !titelVon(karte) || titelVon(karte) === PLATZHALTER;

/** Karten mit Inhalt zuerst, die Reihenfolge darin bleibt. */
const inhaltZuerst = (liste, hatInhalt) => [...liste.filter(hatInhalt), ...liste.filter(x => !hatInhalt(x))];

/**
 * Anzeigeordnung: ohne Titel keine Karte, Inhalt vor bloßer Überschrift ohne Anlass (`anlassOhneText`, lage.js), wortgleiche Karten nur
 * einmal. Die erste Karte bleibt und nennt auch die Quellen der wortgleichen. Ähnliche Karten
 * bleiben getrennt, ebenso bloße Überschriften mit anderer Adresse und verschiedene Drucksachen.
 * Verschiedene Drucksachen mit gleicher Überschrift nennen ihre Nummer, sonst sähen sie doppelt aus.
 * Die Nummer stammt aus dem Beleg des gezeigten Textes; ist sie dort nicht eindeutig, entfällt sie.
 * Karten, auf die ein Lageabsatz verweist (`gebunden`: Vorgang und Adressen des Absatzes), bleiben immer. Ohne Änderung kommt dieselbe Liste zurück.
 */
function ordne(karten, gebunden = new Map()) {
  const adressen = k => (k.sources || []).map(q => q?.url).filter(Boolean);
  const nummern = k => adressen(k).map(require("./drucksachen-karte").drucksache).filter(Boolean);
  const gleich = (a, b) => {
    if (norm(titelVon(a)) !== norm(titelVon(b)) || norm(textVon(a)) !== norm(textVon(b))) return false;
    if (adressen(a).some(u => adressen(b).includes(u))) return true;
    return hatText(a) && !(nummern(a).length && nummern(b).length);
  };
  const neu = [];
  for (const karte of inhaltZuerst(karten.filter(k => hatText(k) || !ohneTitel(k)), k => hatText(k) || k.anlassOhneText === true)) {
    const stelle = neu.findIndex(k => gleich(k, karte)), erste = neu[stelle];
    const behalten = erste && gebunden.has(karte.vorgangId) ? karte : erste;
    if (!erste || (gebunden.has(erste.vorgangId) && gebunden.has(karte.vorgangId))) { neu.push(karte); continue; }
    const sources = [...(erste.sources || [])];
    for (const q of karte.sources || []) if (!sources.some(s => s.url === q.url)) sources.push(q);
    neu[stelle] = { ...behalten, sources, ...(Object.hasOwn(behalten, "sourceCount") ? { sourceCount: sources.length } : {}) };
  }
  const belegnummer = k => {
    const beleg = [gebunden.get(k.vorgangId), [k.primarySource?.url || k.url].filter(Boolean), adressen(k)].find(urls => urls?.length) || [];
    const gefunden = new Set(beleg.map(require("./drucksachen-karte").drucksache).filter(Boolean));
    return gefunden.size === 1 ? [...gefunden][0] : null;
  };
  const benannt = neu.map(k => {
    const nummer = belegnummer(k), feld = k.displayTitle ? "displayTitle" : "title";
    const verwechselbar = nummer && neu.some(a => a !== k && norm(titelVon(a)) === norm(titelVon(k)) && nummern(a).length && !nummern(a).includes(nummer));
    return verwechselbar ? { ...k, [feld]: `${titelVon(k)} (Drucksache ${nummer})` } : k;
  });
  return benannt.length === karten.length && benannt.every((k, i) => k === karten[i]) ? karten : benannt;
}

module.exports = { PLATZHALTER, amtstext, istTextrest, drucksachenart, drucksachenstand, drucksachensaetze, zugeschrieben, quellname, hatText, inhaltZuerst, ordne };
