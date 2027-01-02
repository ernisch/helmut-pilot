"use strict";

// Plenarreden ergänzen den Tag, sie verdrängen nichts (Regel vom 02.01.2027):
// Die Lage zeigt höchstens eine Rede, und zwar die jüngste eigene des Mandats. Alle anderen stehen nur im Radar.
// Eine Rede zählt nie als Neues, Frist, Termin oder Regierungsmeldung und wird erst nach anderer Arbeit ausgewertet.
// Rein: kein Abruf, kein Modell. Ohne Reden im Bestand liefert jede Funktion ihre Eingabe unverändert zurück.

// Nach aller neuen Tagesarbeit (35 bis 60), vor dem alten Rückstand (80).
const PRIORITAET = 70, PRIORITAET_AMTLICH = 35;
// Reden dürfen nur laufen, solange mindestens dieser Anteil des Tagesrahmens noch frei ist.
const FREI_MINDESTENS = 0.5;
const ADRESSE = /^https:\/\/dip\.bundestag\.de\/aktivit(?:%C3%A4|ä)t\/-\/[1-9]\d*$/iu;

const istRedeAdresse = url => ADRESSE.test(String(url || ""));
// Nur dip-reden.js erzeugt diese Adresse. Sie gilt auch, wenn der Einzelbeleg gerade nicht lesbar ist.
const istRede = d => istRedeAdresse(d?.canonical_url || d?.url);
const hatRede = docs => (docs || []).some(istRede);
// Am Vorgang selbst ist nur die Hauptquelle bekannt. Das genügt zum Hintanstellen, nicht zum Ausschließen.
const istRedeVorgang = ko => istRedeAdresse(ko?.best_source_url);

function istEigene(d, profile) {
  const { namensschluessel } = require("./dip-bezug"), name = namensschluessel(profile?.fullName);
  const rede = istRede(d) && require("./dip-quellfelder").lese(d)?.rede;
  return Boolean(name && rede) && namensschluessel(rede.redner) === name;
}

const EIGENER_BEZUG = Object.freeze({ satz: "Das ist Ihre eigene Rede im Bundestag.",
  belege: Object.freeze([Object.freeze({ art: "eigene-rede", text: "Ihre eigene Rede" })]) });

/** Gespeicherte Karten und Absätze tragen keinen Einzelbeleg mehr. Dort nennt der amtliche Titel die Person. */
function istEigeneQuelle(q, profile) {
  const { namensschluessel } = require("./dip-bezug"), name = namensschluessel(profile?.fullName);
  const redner = /^Rede von ([^(:]{3,120}?)(?: \([^()]*\))? im Bundestag[:,]/u.exec(q?.title || q?.titel || "")?.[1];
  return Boolean(name && redner && istRede(q)) && namensschluessel(redner) === name;
}

const ANREDE = /^(?:(?:Sehr (?:geehrte|verehrte)|Geehrte|Verehrte|Werte|Liebe|Guten (?:Morgen|Tag|Abend)|(?:Frau|Herr) (?:Bundestags|Alters|Vize)?[Pp]räsident|Meine (?:sehr )?(?:geehrten |verehrten |lieben )?(?:Damen|Kolleg|Herren))[^.?!]{0,160}!|(?:Vielen|Herzlichen|Besten) Dank[^.?!]{0,60}[.!])$/u;
/** Eine Rede beginnt mit Gruß und Dank. Der Auszug zeigt ihren ersten Satz zur Sache. */
const ohneAnrede = saetze => {
  const beginn = saetze.findIndex(s => !ANREDE.test(s));
  return beginn < 0 ? [] : saetze.slice(beginn);
};

/**
 * Jüngste fremde Rede eines Vorgangs zu einem Profilthema, als Beobachtung für den Radar. Belegt sind nur Person und Tag.
 * Der Zeitraum ist derselbe wie für die Auswertung amtlicher Dokumente.
 */
function radarBeleg(docs, profile, jetzt) {
  if (!hatRede(docs)) return null;
  const Q = require("./dip-quellfelder"), { dokumentPasstZumMandat } = require("./dip"), T = require("./artikel-tagesrelevanz");
  const ende = new Date(jetzt).getTime(), dauer = T.fensterTage(PRIORITAET_AMTLICH) * 86400000;
  const [treffer] = docs.filter(istRede).map(dokument => ({ dokument, beleg: Q.lese(dokument), am: zeit([dokument]) }))
    .filter(x => x.beleg?.rede && x.am <= ende && ende - x.am <= dauer && !istEigene(x.dokument, profile) && dokumentPasstZumMandat(x.beleg, profile))
    .sort((a, b) => b.am - a.am);
  return treffer ? { dokument: treffer.dokument, datum: new Date(treffer.am).toISOString(),
    satz: `${treffer.beleg.rede.redner} hat am ${treffer.beleg.datum.split("-").reverse().join(".")} im Bundestag dazu gesprochen. Eine Resonanz ist nicht belegt.` } : null;
}

/** Quellen ohne Reden. Besteht ein Vorgang nur aus Reden, bleibt nichts übrig. */
const ohneReden = docs => hatRede(docs) ? docs.filter(d => !istRede(d)) : docs;
const nurReden = docs => hatRede(docs) && docs.every(istRede);

/** Quellen eines Vorgangs für die Lage: alles außer Reden. Ein reiner Redenvorgang behält nur die eigenen. */
const fuerLage = (docs, profile) => nurReden(docs) ? docs.filter(d => istEigene(d, profile)) : ohneReden(docs);

/** Für das Briefing: Redenvorgänge entfallen, gemischte Vorgänge verlieren nur die Rede. */
function fuerBriefing({ decisions, kosById, knowledgeObjects, sourcesByVorgang }) {
  if (!Object.values(sourcesByVorgang || {}).some(hatRede)
    && ![...(knowledgeObjects || []), ...(kosById instanceof Map ? kosById.values() : Object.values(kosById || {}))].some(istRedeVorgang))
    return { decisions, kosById, knowledgeObjects, sourcesByVorgang };
  const weg = ko => {
    const docs = sourcesByVorgang?.[ko?.vorgang_id];
    return docs?.length ? nurReden(docs) : istRedeVorgang(ko);
  };
  const eintraege = (kosById instanceof Map ? [...kosById] : Object.entries(kosById || {})).filter(([, ko]) => !weg(ko));
  const bleibt = new Set(eintraege.map(([id]) => id));
  return {
    decisions: (decisions || []).filter(d => bleibt.has(d?.knowledge_object_id)),
    kosById: kosById instanceof Map ? new Map(eintraege) : Object.fromEntries(eintraege),
    knowledgeObjects: Array.isArray(knowledgeObjects) ? knowledgeObjects.filter(ko => !weg(ko)) : knowledgeObjects,
    sourcesByVorgang: Object.fromEntries(Object.entries(sourcesByVorgang || {}).map(([id, docs]) => [id, ohneReden(docs)]))
  };
}

/** Bewertung mit Obergrenze: Redenvorgänge kommen zusätzlich und nehmen keinem anderen Vorgang den Platz. */
function bewerteGetrennt(kos, bewerte, grenze) {
  const reden = kos.filter(istRedeVorgang);
  return reden.length ? [...bewerte(kos.filter(ko => !istRedeVorgang(ko)), grenze), ...bewerte(reden, Math.floor(grenze / 2))] : bewerte(kos, grenze);
}

const zeit = docs => Math.max(0, ...(docs || []).map(d => Date.parse(d?.published_at || d?.publishedAt || "") || 0));
const ansEnde = karten => {
  const istKarte = k => nurReden(k?.sources);
  return karten.some(istKarte) ? [...karten.filter(k => !istKarte(k)), ...karten.filter(istKarte)] : karten;
};

/** Vergleich für die Radarlisten: Reden stehen hinten und fallen an der Obergrenze zuerst weg. */
const redeZuletzt = (a, b) => Number(istRedeAdresse(a?.sourceUrl)) - Number(istRedeAdresse(b?.sourceUrl));

/**
 * Setzt höchstens eine eigene Rede ans Ende der fertigen Auswahl. Ist kein Platz frei, weicht nur der letzte
 * gewöhnliche Vorgang, und auch das nur für eine neue Rede. Geschützte Vorgänge bleiben immer stehen.
 */
function setzeEin(auswahl, reden, { grenze, belegt = 0, zeit, neu, geschuetzt }) {
  const rede = [...reden].sort((a, b) => zeit(b) - zeit(a))[0];
  if (!rede) return auswahl;
  if (auswahl.length + belegt < grenze) return [...auswahl, rede];
  if (belegt || !neu(rede)) return auswahl;
  const weicht = auswahl.findLastIndex(ko => !geschuetzt(ko));
  return weicht < 0 ? auswahl : [...auswahl.filter((_, i) => i !== weicht), rede];
}

/**
 * Darf jetzt eine Rede ausgewertet werden? Aufrufe und Betrag müssen beide mindestens zur Hälfte frei sein.
 * Ein nicht lesbarer Stand heißt warten: Eine Rede ist nie eilig.
 */
function darfAuswerten({ zaehler, betrieb = null, tagesbetragUsd = null }) {
  if (zaehler?.ok !== true) return false;
  if (zaehler.limit !== null && !(zaehler.remaining >= zaehler.limit * FREI_MINDESTENS)) return false;
  return tagesbetragUsd === null || (betrieb?.verfuegbar === true
    && betrieb.abgerechnetUsd + betrieb.offenUsd <= tagesbetragUsd * (1 - FREI_MINDESTENS));
}

module.exports = { PRIORITAET, istRede, istRedeVorgang, hatRede, nurReden, istEigene, istEigeneQuelle, ohneAnrede, EIGENER_BEZUG, radarBeleg, ohneReden, fuerLage, fuerBriefing,
  bewerteGetrennt, zeit, ansEnde, redeZuletzt, setzeEin, darfAuswerten };
