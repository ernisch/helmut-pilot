"use strict";

// Welche Vorgänge werden geladen, bekommen einen der begrenzten Plätze und stehen vorn? Eine Regel für Vorauswahl, Platzwahl
// und Briefing (`anlass`): Was heute oder morgen beraten wird, eine laufende Frist hat oder neu ist, kommt vor allem anderen.
// Ohne Anlass bleibt die Fachordnung (Fachpriorität, dann Aktualität). Kein Abruf, kein Modell.
const F = require("./briefing-frische");

// Nur die bundesweiten gesetzlichen Feiertage. Ostersonntag nach der gregorianischen Formel (Meeus).
function feiertag(tag) {
  const d = new Date(`${tag}T12:00:00Z`), j = d.getUTCFullYear();
  if (["01-01", "05-01", "10-03", "12-25", "12-26"].includes(tag.slice(5))) return true;
  const a = j % 19, b = Math.floor(j / 100), c = j % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  const ostern = Date.UTC(j, Math.floor(n / 31) - 1, (n % 31) + 1, 12);
  // Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag
  return [-2, 1, 39, 50].includes(Math.round((d.getTime() - ostern) / 86400000));
}

/** Gestern, montags Freitag. Ist das ein Feiertag, weiter zurück bis zum Werktag davor. */
function letzterWerktag(heute) {
  const wochentag = tag => new Date(`${tag}T12:00:00Z`).getUTCDay();
  let tag = F.berlinTagVerschieben(heute, wochentag(heute) === 1 ? -3 : -1), verschoben = false;
  while (feiertag(tag) || (verschoben && [0, 6].includes(wochentag(tag)))) {
    tag = F.berlinTagVerschieben(tag, -1);
    verschoben = true;
  }
  return tag;
}

/**
 * Neu heißt: seit Beginn des gestrigen Berliner Tages erschienen, montags seit Freitag, nach Feiertagen seit dem Werktag davor. Die Lage entsteht morgens, die
 * Mitteilung des Tages stammt meist vom letzten Werktag. Ganze Tage statt 24 Stunden, damit die Auswahl im Lauf des Tages
 * gleich bleibt. DIP liefert Dokumente erst Tage nach ihrem Datum. Dort zählt der vorhandene Vertrag `neuErfasst`.
 */
function istNeu(ko, docs, profile, jetzt) {
  const heute = F.berlinTagKey(jetzt);
  if (!heute) return false;
  const seit = letzterWerktag(heute), von = F.berlinZeitpunkt(seit, 0, 0);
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
const hatTerminHeute = (docs, jetzt) => hatTerminAm(docs, F.berlinTagKey(jetzt));
function hatTerminAm(docs, tag) {
  const istHeute = zeit => Boolean(zeit) && F.berlinTagKey(zeit) === tag;
  return (docs || []).some(d => (d?.parlamentsBelege || []).some(b => b.rolle && (
    (b.art === "plenum" && (b.plenarTermine || []).some(t => istHeute(t.beginn)))
    || (b.art === "ausschuss" && b.sitzungen.some(s => s.stand === "geplant" && !s.konflikte.length && (istHeute(s.beginn)
      || (s.tops || []).some(t => t.fristen.some(f => f.tag === tag))))))));
}

// Nahe Termine und Fristen gehen vor Neuem, Neues geht vor Fristen in ferner Zukunft.
const NAH_TAGE = 14;
/**
 * Warum gehört dieser Vorgang heute nach vorn? Rang nach Nähe, kleiner ist dringender: heute 0, morgen 1, Frist in Tagen,
 * danach Neues mit lesbarem Text, zuletzt ferne Fristen. `null` heißt: kein Anlass.
 */
function anlass(ko, docs, profile, jetzt, mitText) {
  const heute = F.berlinTagKey(jetzt);
  if (!heute) return null;
  if (hatTerminAm(docs, heute)) return 0;
  const frist = /^\d{4}-\d{2}-\d{2}/.test(ko?.deadline || "") ? F.berlinTagKey(ko.deadline) : null;
  const tage = frist ? Math.round((Date.parse(frist) - Date.parse(heute)) / 86400000) : -1;
  if (tage === 0) return 0;
  if (tage === 1 || hatTerminAm(docs, F.berlinTagVerschieben(heute, 1))) return 1;
  if (tage > 0 && tage <= NAH_TAGE) return tage;
  if (mitText && istNeu(ko, docs, profile, jetzt)) return NAH_TAGE + 1;
  return tage > 0 ? tage + 1 : null;
}

// Ein Tag mit vielen Mitteilungen verdrängt nicht die laufenden Vorgänge, ein Tag mit vielen Terminen nicht alles Neue.
const NEU_HOECHSTENS = 5, NEU_MINDESTENS = 2;
/**
 * Die Reihenfolge für begrenzte Plätze: nahe Termine und Fristen, bis zu fünf neue, ferne Fristen, alle anderen mit Text,
 * weitere neue, bloße Überschriften. Füllen Termine und Fristen alle Plätze, bleiben zwei für Neues. Bei gleichem Rang
 * bleibt die Reihenfolge der Liste.
 */
function ordne(liste, rang, grenze, { hatText = () => true, hoechstens = NEU_HOECHSTENS, mindestens = NEU_MINDESTENS } = {}) {
  const neuRang = NAH_TAGE + 1, gruppe = pruefe => liste.filter(x => rang(x) !== null && pruefe(rang(x))).sort((a, b) => rang(a) - rang(b));
  const nah = gruppe(r => r < neuRang), neu = gruppe(r => r === neuRang), fern = gruppe(r => r > neuRang);
  const andere = liste.filter(x => rang(x) === null), termine = grenze - Math.min(mindestens, neu.length);
  return [...nah.slice(0, termine), ...neu.slice(0, hoechstens), ...nah.slice(termine), ...fern,
    ...andere.filter(hatText), ...neu.slice(hoechstens), ...andere.filter(x => !hatText(x))];
}

/** Wie viele Plätze stehen Vorgängen mit Anlass fest zu? Neue über der Obergrenze zählen nicht. */
function gesetzt(liste, rang) {
  const raenge = liste.map(rang).filter(r => r !== null), neue = raenge.filter(r => r === NAH_TAGE + 1).length;
  return raenge.length - Math.max(0, neue - NEU_HOECHSTENS);
}

/**
 * Termine je Drucksache aus den gespeicherten Terminständen, bevor die vollen Quellen geladen sind. Gelesen wird nur, was eine
 * Tagesordnung nennt. Die Vorauswahl darf zu viel laden. Ob der Termin gilt, entscheiden danach die geladenen Quellen.
 */
function termineVorab(staende, profile, jetzt) {
  const P = require("./parlamentsbelege-produkt"), gelesen = new Map();
  const genannt = new Set((staende || []).flatMap(r => r.stand?.documents || []).flatMap(d => d.references || []));
  return urls => [...new Set(urls.map(P.drucksacheAusUrl))].filter(nr => genannt.has(nr)).map(nr => {
    if (!gelesen.has(nr)) gelesen.set(nr, { parlamentsBelege: P.standbelege(staende, nr, profile, jetzt) });
    return gelesen.get(nr);
  });
}

/**
 * Vor dem Laden der vollen Quellen: dieselbe Reihenfolge, ein Drittel mehr als Plätze. Ob Neues lesbaren Text hat, steht
 * erst danach fest. Deshalb kommen davon einige mehr mit.
 */
function vorauswahl(liste, grenze, rang) {
  const laden = grenze + Math.floor(grenze / 3);
  return ordne(liste, rang, laden, { hoechstens: 8, mindestens: 4 }).slice(0, laden);
}

module.exports = { istNeu, ohneText, hatTerminHeute, anlass, ordne, gesetzt, termineVorab, vorauswahl };
