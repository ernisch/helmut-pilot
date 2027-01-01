"use strict";

// Welche Vorgänge bekommen einen der begrenzten Plätze der Lage? Die Liste kommt fertig geordnet an
// (Fachpriorität, dann Aktualität). Hier wird nur ausgewählt, nie umsortiert. Kein Abruf, kein Modell.
const F = require("./briefing-frische");

// Höchstens ein Drittel der Plätze ist für Neues reserviert. Die oberen zwei Drittel der Fachordnung bleiben damit immer stehen.
const reserve = grenze => Math.floor(grenze / 3);

/**
 * Neu heißt: seit Beginn des gestrigen Berliner Tages erschienen. Die Lage entsteht morgens, die Mitteilung des
 * Tages stammt meist vom Vortag. Ganze Tage statt 24 Stunden, damit die Auswahl im Lauf des Tages gleich bleibt.
 * DIP liefert Dokumente erst Tage nach ihrem Datum. Dort zählt der vorhandene Vertrag `neuErfasst`.
 */
function istNeu(ko, docs, profile, jetzt) {
  const heute = F.berlinTagKey(jetzt), gestern = F.berlinTagVerschieben(heute, -1), von = F.berlinZeitpunkt(gestern, 0, 0);
  if (!von) return false;
  const bis = new Date(jetzt).getTime();
  if ((docs || []).some(d => require("./dip-quellfelder").neuErfasst(d, von.getTime(), bis, profile))) return true;
  // Derselbe Zeitvertrag wie für den Lagetext: nur belegte, nicht künftige Veröffentlichungen zählen.
  return require("./lage-quellenbeleg").baueEingabe([ko], { [ko.vorgang_id]: docs || [] }, jetzt, process.env, null, { metadatenVorauswahl: true })
    .some(v => v.quellenbelege.some(q => F.berlinTagKey(q.veroeffentlichtAm) >= gestern));
}

/** Steht die Drucksache heute auf der amtlichen Tagesordnung eines eigenen Ausschusses? Gilt den ganzen Tag, auch nach Sitzungsbeginn. */
function hatTerminHeute(docs, jetzt) {
  const heute = F.berlinTagKey(jetzt);
  return (docs || []).some(d => (d?.parlamentsBelege || []).some(b => b.art === "ausschuss" && b.rolle
    && b.sitzungen.some(s => s.stand === "geplant" && s.beginn && !s.konflikte.length && F.berlinTagKey(s.beginn) === heute)));
}

/** Vor dem Laden der vollen Quellen: die ersten Plätze und dazu Neues von weiter hinten. Verdrängt noch nichts. */
function vorauswahl(liste, grenze, neu) {
  const vorn = liste.slice(0, grenze);
  return vorn.concat(liste.slice(grenze).filter(neu).slice(0, reserve(grenze)));
}

/** Endgültige Plätze. Heutige Ausschusstermine und Neues sind gesetzt, den Rest füllt die Fachordnung. */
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

module.exports = { istNeu, hatTerminHeute, vorauswahl, waehle };
