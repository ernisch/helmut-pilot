"use strict";

// Der nächste amtliche Termin eines Vorgangs für die Briefingkarte. Die Zuordnung läuft nur über die Drucksachennummer
// mit Wahlperiode, die wörtlich in der Tagesordnung steht. Mehrdeutig, abgesagt, geändert, veraltet oder vorbei: kein Termin.
// Die Karte zeigt Tatsachen und den Link zum Original, keine Empfehlung. Kein Modell, kein Abruf.
const P = require("./parlamentsbelege-produkt");
const Dip = require("./dip-quellfelder");

const ZEIT = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "2-digit", month: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function zeitText(beginn) {
  const t = Object.fromEntries(ZEIT.formatToParts(new Date(beginn)).map(p => [p.type, p.value]));
  return `${t.weekday}, ${t.day}.${t.month}., ${Number(t.hour)}:${t.minute} Uhr`;
}

// Worauf sich die Angabe stützt: der letzte bestätigte Abruf. Aus dem PDF-Text erkennt der Leser nur bekannte Formulierungen zur ganzen Sitzung vor dem ersten TOP.
const gelesenText = gelesenAm => `laut amtlicher Tagesordnung, gelesen am ${new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit" }).format(new Date(gelesenAm))}`;

// Drucksachen des Vorgangs laut DIP. Gehören seine Dokumente zu mehreren amtlichen Vorgängen, ist die Zuordnung offen.
function drucksachen(docs) {
  const belegt = (docs || []).filter(d => d && !d.publishedAtConflict).map(d => ({ nr: P.drucksache(d), vorgaenge: Dip.lese(d)?.vorgangsbezug || [] }))
    .filter(d => d.nr);
  return new Set(belegt.flatMap(d => d.vorgaenge.map(v => v.id))).size === 1 ? [...new Set(belegt.map(d => d.nr))].sort() : [];
}

const RANG = { Hauptausschuss: 0, Stellvertretung: 1, Bundestagsmandat: 2 };
function termine(belege, jetzt) {
  return belege.filter(b => b.aktuell).flatMap(b => {
    const basis = { art: b.art, rolle: b.rolle, drucksache: b.dokumentnummer, standHash: b.standHash, gelesenAm: b.gelesenAm, beleg: gelesenText(b.gelesenAm) };
    if (b.art === "plenum") return P.sitzungenMitOriginal(b, b.plenarTermine, jetzt).map(s => ({ ...basis, gremium: "Plenum des Bundestages",
      sitzung: s.nummer, top: null, beginn: s.beginn, url: s.url,
      text: `${zeitText(s.beginn)}: Beginn der ${s.nummer}. Sitzung des Bundestages, Drucksache ${b.dokumentnummer} steht auf der Tagesordnung` }));
    const gremium = `Ausschuss für ${b.name}`;
    const mitTop = P.ausschussSitzungen(b, jetzt).map(({ sitzung, top, original }) => ({ sitzung: sitzung.kennung.split("|")[0], top: top.nummer,
      beginn: sitzung.beginn, url: original.url, ...(sitzung.beginnOriginal ? { beginnUrl: sitzung.beginnOriginal.url } : {}) }));
    const ohneTop = P.sitzungenMitOriginal(b, b.sitzungenOhneTop, jetzt).map(s => ({ sitzung: s.nummer, top: null, beginn: s.beginn, url: s.url }));
    return [...mitTop, ...ohneTop].map(t => ({ ...basis, gremium, ...t,
      text: `${zeitText(t.beginn)}: ${gremium}${/^\d/.test(t.top || "") ? ` berät Drucksache ${b.dokumentnummer} (TOP ${t.top})`
        : `, Drucksache ${b.dokumentnummer} steht auf der Tagesordnung`}` }));
  });
}
// Der früheste Termin. Bei gleichem Beginn steht der eigene Ausschuss vor dem Plenum.
function naechster(belege, nummern, now) {
  const [erster] = termine(belege, new Date(now).getTime()).sort((a, b) => Date.parse(a.beginn) - Date.parse(b.beginn)
    || RANG[a.rolle] - RANG[b.rolle] || a.drucksache.localeCompare(b.drucksache, "de", { numeric: true }));
  return erster ? { version: 1, ...erster, drucksachen: nummern } : null;
}

/** Nächster Termin aus den Quellen eines Vorgangs, denen der Terminstand bereits beiliegt. */
function naechsterTermin(docs, profile, now) {
  const nummern = drucksachen(docs);
  if (!nummern.length) return null;
  const gebunden = P.fuerMandat({ v: docs.filter(d => nummern.includes(P.drucksache(d))) }, profile, now).v;
  return naechster(gebunden.flatMap(d => d.parlamentsBelege || []), nummern, now);
}

/**
 * Ein Briefing vom Morgen wird den ganzen Tag gelesen. Jeder gespeicherte Termin wird gegen den aktuellen Terminstand
 * neu bestimmt: Absage, Verlegung und Zeitablauf wirken sofort, ohne Beleg entfällt er. Ändert `ausgabe`.
 */
async function aktualisiere(ausgabe, profile, now, leseStaende) {
  const stellen = new Set();
  (function suche(wert) {
    if (!wert || typeof wert !== "object") return;
    if (wert.naechsterTermin) stellen.add(wert);
    for (const [key, v] of Object.entries(wert)) if (!["naechsterTermin", "vorherigerStand", "sources"].includes(key)) suche(v);
  })(ausgabe);
  if (!stellen.size) return;
  let staende = [];
  try { staende = await leseStaende(); } catch { /* Ohne Terminstand kein Termin. */ }
  for (const stelle of stellen) {
    const nummern = (Array.isArray(stelle.naechsterTermin.drucksachen) ? stelle.naechsterTermin.drucksachen : []).filter(nr => /^\d{1,2}\/[1-9]\d{0,6}$/.test(nr));
    const termin = naechster(nummern.flatMap(nr => P.standbelege(staende, nr, profile, now)), nummern, now);
    if (termin) stelle.naechsterTermin = termin; else delete stelle.naechsterTermin;
  }
}

module.exports = { naechsterTermin, aktualisiere };
