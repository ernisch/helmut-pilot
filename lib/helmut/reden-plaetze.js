"use strict";

// Plenarreden ergänzen den Tag, sie verdrängen nichts (Regel vom 02.01.2027):
// Die Lage zeigt höchstens eine Rede, und zwar die jüngste eigene des Mandats. Alle anderen stehen nur im Radar.
// Eine Rede zählt nie als Neues, Frist, Termin oder Regierungsmeldung und wird erst nach anderer Arbeit ausgewertet.
// Rein: kein Abruf, kein Modell. Ohne Reden im Bestand liefert jede Funktion ihre Eingabe unverändert zurück.

// Nach aller neuen Tagesarbeit (35 bis 60), vor dem alten Rückstand (80).
const PRIORITAET = 70, PRIORITAET_AMTLICH = 35;
// Reden dürfen den Tagesverbrauch am Tagesende höchstens auf diesen Anteil bringen, vorher nur auf den der Uhrzeit.
const ANTEIL_HOECHSTENS = 0.5;
const ADRESSE = /^https:\/\/dip\.bundestag\.de\/aktivit(?:%C3%A4|ä)t\/-\/[1-9]\d*$/iu;

const istRedeAdresse = url => ADRESSE.test(String(url || ""));
// Nur dip-reden.js erzeugt diese Adresse. Sie gilt auch, wenn der Einzelbeleg gerade nicht lesbar ist.
const istRede = d => istRedeAdresse(d?.canonical_url || d?.url);
const hatRede = docs => (docs || []).some(istRede);
// Am Vorgang selbst ist nur die Hauptquelle bekannt. Das genügt zum Hintanstellen, nicht zum Ausschließen.
const istRedeVorgang = ko => istRedeAdresse(ko?.best_source_url);

// Ein Name allein belegt keine Person. Eigen ist eine Rede nur, wenn DIP ihre Personenkennung dem einzigen
// Bundestagsmitglied dieses Namens zuordnet und das Mandat ein Bundestagsmandat dieses Namens ist. Sonst ist sie fremd.
function gehoert(rede, profile) {
  const { namensschluessel } = require("./dip-bezug"), name = namensschluessel(profile?.fullName);
  return Boolean(name && rede?.mitgliedId && require("./dip").mandatZulaessig(profile)) && namensschluessel(rede.redner) === name;
}
const istEigene = (d, profile) => istRede(d) && gehoert(require("./dip-quellfelder").redebeleg(d).redeLautDIP, profile);
/** Gespeicherte Quellen tragen denselben Beleg als `redeLautDIP`. Ein Titel allein genügt nie. */
const istEigeneQuelle = (q, profile) => istRede(q) && gehoert(q.redeLautDIP || q.dokumentangaben?.redeLautDIP, profile);
/** Die Rede einer gleichnamigen, ungeklärten oder nicht belegten Person ist keine Nennung des Mandats. */
function ohneGleichnamige(docs, profile) {
  if (!hatRede(docs)) return docs;
  const { namensschluessel } = require("./dip-bezug"), name = namensschluessel(profile?.fullName);
  return docs.filter(d => {
    if (!istRede(d) || istEigene(d, profile)) return true;
    const redner = require("./dip-quellfelder").lese(d)?.rede?.redner;
    return Boolean(redner) && namensschluessel(redner) !== name;
  });
}

const EIGENER_BEZUG = Object.freeze({ satz: "Das ist Ihre eigene Rede im Bundestag.",
  belege: Object.freeze([Object.freeze({ art: "eigene-rede", text: "Ihre eigene Rede" })]) });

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
 * Darf jetzt eine Rede ausgewertet werden? Der Tagesrahmen beginnt um 00:00 UTC neu, also vor der Morgenarbeit. Deshalb
 * wächst der Anteil mit der Uhrzeit: Um 05:15 UTC liegt die Grenze bei 11 Prozent, am Tagesende bei der Hälfte.
 * Verglichen wird der gesamte Verbrauch des Tages, Aufrufe und Betrag getrennt.
 * Ein nicht lesbarer Stand heißt warten: Eine Rede ist nie eilig.
 */
function darfAuswerten({ zaehler, betrieb = null, tagesbetragUsd = null } = {}, jetztMs) {
  if (zaehler?.ok !== true || !Number.isFinite(jetztMs)) return false;
  const anteil = ANTEIL_HOECHSTENS * (jetztMs % 86400000) / 86400000;
  if (zaehler.limit !== null && !(zaehler.remaining >= zaehler.limit * (1 - anteil))) return false;
  return tagesbetragUsd === null || (betrieb?.verfuegbar === true
    && betrieb.abgerechnetUsd + betrieb.offenUsd <= tagesbetragUsd * anteil);
}

module.exports = { PRIORITAET, istRede, istRedeVorgang, hatRede, nurReden, gehoert, istEigene, istEigeneQuelle, ohneGleichnamige, ohneAnrede, EIGENER_BEZUG, radarBeleg, ohneReden, fuerLage, fuerBriefing,
  bewerteGetrennt, zeit, ansEnde, redeZuletzt, setzeEin, darfAuswerten };
