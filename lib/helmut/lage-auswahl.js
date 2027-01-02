"use strict";

// Welche Vorgänge bekommen einen der begrenzten Plätze der Lage? Die Liste kommt fertig geordnet an
// (Fachpriorität, dann Aktualität). Hier wird nur ausgewählt, nie umsortiert. Kein Abruf, kein Modell.
const F = require("./briefing-frische");

// Höchstens ein Drittel der Plätze ist für Neues reserviert. Die oberen zwei Drittel der Fachordnung bleiben damit immer stehen.
const reserve = grenze => Math.floor(grenze / 3);

/**
 * Neu heißt: seit Beginn des gestrigen Berliner Tages erschienen, montags seit Freitag. Die Lage entsteht morgens, die
 * Mitteilung des Tages stammt meist vom letzten Werktag. Ganze Tage statt 24 Stunden, damit die Auswahl im Lauf des Tages
 * gleich bleibt. DIP liefert Dokumente erst Tage nach ihrem Datum. Dort zählt der vorhandene Vertrag `neuErfasst`.
 */
function istNeu(ko, docs, profile, jetzt) {
  const heute = F.berlinTagKey(jetzt);
  if (!heute) return false;
  const montag = new Date(`${heute}T12:00:00Z`).getUTCDay() === 1;
  const seit = F.berlinTagVerschieben(heute, montag ? -3 : -1), von = F.berlinZeitpunkt(seit, 0, 0);
  if (!von) return false;
  const bis = new Date(jetzt).getTime();
  if ((docs || []).some(d => require("./dip-quellfelder").neuErfasst(d, von.getTime(), bis, profile))) return true;
  // Derselbe Zeitvertrag wie für den Lagetext: nur belegte, nicht künftige Veröffentlichungen zählen.
  return require("./lage-quellenbeleg").baueEingabe([ko], { [ko.vorgang_id]: docs || [] }, jetzt, process.env, null, { metadatenVorauswahl: true })
    .some(v => v.quellenbelege.some(q => F.berlinTagKey(q.veroeffentlichtAm) >= seit));
}

/**
 * Schon vor dem Laden erkennbar ohne Text: Der Auszug ist gelesen und leer, oder der Beitrag darf nur mit Überschrift erscheinen.
 * Maßgeblich ist die Anzeigeregel je Beitrag mit seiner Fundquelle. Die Adresse allein täuscht: Mitteilungen der Bundesregierung
 * kommen über den freien Datensatz mit Text, obwohl ihre Internetseite nur die Überschrift freigibt.
 */
function ohneText(docs) {
  const { beitragsrecht } = require("./quellenrechte-anzeige"), { beansprucht } = require("./quellen-fachpublikationen");
  return Boolean(docs?.length) && docs.every(d => !d.dip_quellfelder && !beansprucht(d)
    && ((Object.hasOwn(d, "summary") && !String(d.summary || "").trim()) || beitragsrecht(d) !== "frei"));
}

/**
 * Steht die Drucksache heute auf der amtlichen Tagesordnung eines eigenen Ausschusses oder des Plenums, oder endet heute eine
 * Frist des eigenen Ausschusses? Gilt den ganzen Tag, auch nach Sitzungsbeginn. Widersprüchliche Stände zählen nicht.
 */
function hatTerminHeute(docs, jetzt) {
  const istHeute = zeit => Boolean(zeit) && F.berlinTagKey(zeit) === F.berlinTagKey(jetzt);
  return (docs || []).some(d => (d?.parlamentsBelege || []).some(b => b.rolle && (
    (b.art === "plenum" && (b.plenarTermine || []).some(t => istHeute(t.beginn)))
    || (b.art === "ausschuss" && b.sitzungen.some(s => s.stand === "geplant" && !s.konflikte.length && (istHeute(s.beginn)
      || (s.tops || []).some(t => t.fristen.some(f => f.tag === F.berlinTagKey(jetzt)))))))));
}

/** Vor dem Laden der vollen Quellen: die ersten Plätze und dazu Neues von weiter hinten. Verdrängt noch nichts. */
function vorauswahl(liste, grenze, neu) {
  const vorn = liste.slice(0, grenze);
  return vorn.concat(liste.slice(grenze).filter(neu).slice(0, reserve(grenze)));
}

/** Endgültige Plätze. Heutige Termine und Neues sind gesetzt, den Rest füllt die Fachordnung. */
function waehle(liste, grenze, { neu, termin = () => false }) {
  if (liste.length <= grenze) return liste;
  const neue = liste.filter(neu).slice(0, reserve(grenze));
  const gesetzt = new Set([...neue, ...liste.filter(x => termin(x) && !neue.includes(x)).slice(0, grenze - neue.length)]);
  for (const x of liste) {
    if (gesetzt.size >= grenze) break;
    gesetzt.add(x);
  }
  return liste.filter(x => gesetzt.has(x));
}

module.exports = { istNeu, ohneText, hatTerminHeute, vorauswahl, waehle };
