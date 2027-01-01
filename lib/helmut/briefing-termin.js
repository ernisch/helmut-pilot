"use strict";

// Kommende Termine aus dem Text einer Quelle. Ein Datum zählt nur im Zusammenhang mit Anhörung, Frist,
// Beratung, Abstimmung oder Sitzung. Das hält einen Vorgang dringend, im Zweifel ja. Die Kundenausgabe
// nennt diesen Tag nicht: Freitext belegt nicht, dass er zu genau diesem Vorgang gehört.
const Q = require("./quellen-auszug");
const { berlinTagKey } = require("./briefing-frische");

// Termine in weiter Ferne sind kein Anlass für heute.
const VORSCHAU_MS = 60 * 86400000;
const MONATE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const DATUM = new RegExp(`(?<![\\d.])(\\d{1,2})\\.\\s?(?:(\\d{1,2})\\.(?:\\s?(20\\d{2})|(\\d{2})(?!\\s?Uhr))?|\\s*(${MONATE.join("|")})(?!\\p{L})(?:\\s+(20\\d{2}))?)(?!\\d)`, "giu");
const TERMINWORT = /Anhörung|Fachgespräch|Abstimmung|[Ss]itzung(?!s)|(?<!\p{L})(?:Frist|abgestimmt|abstimmen|stimmt|debattiert|tagt|Termine?)(?!\p{L})|\p{L}frist(?!\p{L})|(?<!\p{L})(?:Lesung|Beratung|berät|beraten)|(?<!\p{L})Stellungnahmen?(?!\p{L})[^.]{0,80}(?<!\p{L})bis(?!\p{L})/u;
// Nach „am 20.01.2027.“ beginnt hier ein neuer Satz. Die gemeinsame Satztrennung lässt beide vorsichtshalber zusammen.
const NACH_JAHR = /(?<=(?<!\d)\d{4}\.)\s+(?=[A-ZÄÖÜ])/u;
const ABGESAGT = /(?<!\p{L})(?:abgesagt|abgesetzt|aufgehoben|entfällt|entfallen)(?!\p{L})/iu;
const GELTUNG = /(?<!\p{L})(?:in Kraft|Inkrafttreten|gilt|gelten|ab dem)(?!\p{L})/iu;
const NACH_TAGESWORT = /(?:(?<!\p{L})(?:am|bis|zum|den|dem|vom|ab)|,)\s$/iu; // trennt „am 20.1.“ von der Gliederung „3.2.“

const zeit = tag => Date.parse(`${tag}T12:00:00Z`);
function kalendertag(jahr, monat, tag) {
  const iso = `${jahr}-${String(monat).padStart(2, "0")}-${String(tag).padStart(2, "0")}`;
  return Number.isFinite(zeit(iso)) && new Date(zeit(iso)).toISOString().slice(0, 10) === iso ? iso : null;
}
// Ohne Jahresangabe ist der Tag gemeint, der dem Dokumentdatum am nächsten liegt: auch über den Jahreswechsel.
function tagAus([, tag, nr, jahr, kurz, name, namensjahr], bezug) {
  const monat = nr ? Number(nr) : MONATE.indexOf(name.toLowerCase()) + 1;
  const genannt = Number(jahr || namensjahr || (kurz && `20${kurz}`));
  if (genannt) return kalendertag(genannt, monat, tag);
  const mitte = Number(bezug.slice(0, 4));
  return [mitte - 1, mitte, mitte + 1].map(j => kalendertag(j, monat, tag)).filter(Boolean)
    .sort((a, b) => Math.abs(zeit(a) - zeit(bezug)) - Math.abs(zeit(b) - zeit(bezug)))[0] || null;
}

/** Je Satz mit Terminwort: alle Daten außer denen, ab denen etwas nur gilt. */
function terminsaetze(text, bezug) {
  const saetze = Q.saetze(Q.plain(text || "")).flatMap(satz => satz.split(NACH_JAHR));
  return saetze.flatMap((satz, i) => {
    if (!TERMINWORT.test(satz)) return [];
    const tage = [...satz.matchAll(DATUM)].filter(m => {
      if (!m[3] && !m[4] && !m[5] && !NACH_TAGESWORT.test(satz.slice(0, m.index))) return false;
      const davor = satz.slice(0, m.index).split(/[,;]/u).at(-1), danach = satz.slice(m.index + m[0].length).split(/[,;]/u)[0];
      return !GELTUNG.test(`${davor} ${danach}`);
    }).map(m => tagAus(m, bezug)).filter(Boolean);
    return [{ tage, abgesagt: ABGESAGT.test(`${satz} ${saetze[i + 1] || ""}`) }];
  });
}
const fenster = now => { const heute = berlinTagKey(now), ende = berlinTagKey(new Date(now.getTime() + VORSCHAU_MS)); return tag => tag >= heute && tag <= ende; };

/** Nennt die Quelle einen nicht abgesagten kommenden Termin? Mehrere Daten in einem Satz genügen. */
const hatKommendenTermin = (text, now, bezug) => terminsaetze(text, bezug || berlinTagKey(now)).some(s => !s.abgesagt && s.tage.some(fenster(now)));

module.exports = { hatKommendenTermin };
