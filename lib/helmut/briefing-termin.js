"use strict";

// Kommende Termine aus dem Text einer Quelle. Ein Datum zählt nur im Zusammenhang mit Anhörung, Frist,
// Beratung, Abstimmung oder Sitzung. Zwei Fragen, eine Regel: `naechsterTermin` nennt dem Büro einen
// Tag und verlangt dafür Eindeutigkeit. `hatKommendenTermin` hält einen Vorgang dringend; dort gilt im Zweifel ja.
const Q = require("./quellen-auszug");
const { berlinTagKey } = require("./briefing-frische");

// Termine in weiter Ferne sind kein Anlass für heute.
const VORSCHAU_MS = 60 * 86400000;
const MONATE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const DATUM = new RegExp(`(?<![\\d.])(\\d{1,2})\\.\\s?(?:(\\d{1,2})\\.(?:\\s?(20\\d{2})|(\\d{2})(?!\\s?Uhr))?|\\s*(${MONATE.join("|")})(?!\\p{L})(?:\\s+(20\\d{2}))?)(?!\\d)`, "giu");
const ARTEN = [["Anhörung", /Anhörung/u], ["Fachgespräch", /Fachgespräch/u],
  ["Frist", /(?<!\p{L})Frist(?!\p{L})|\p{L}frist(?!\p{L})|(?<!\p{L})Stellungnahmen?(?!\p{L})[^.]{0,80}(?<!\p{L})bis(?!\p{L})/u],
  ["Abstimmung", /Abstimmung|(?<!\p{L})(?:abgestimmt|abstimmen|stimmt)(?!\p{L})/u], ["Lesung", /(?<!\p{L})Lesung/u],
  ["Beratung", /(?<!\p{L})(?:Beratung|berät|beraten|debattiert)/u], ["Sitzung", /[Ss]itzung(?!s)|(?<!\p{L})tagt(?!\p{L})/u],
  ["", /(?<!\p{L})Termine?(?!\p{L})/u]];
// Nach „am 20.01.2027.“ beginnt hier ein neuer Satz. Die gemeinsame Satztrennung lässt beide vorsichtshalber zusammen.
const NACH_JAHR = /(?<=(?<!\d)\d{4}\.)\s+(?=[A-ZÄÖÜ])/u;
const ABGESAGT = /(?<!\p{L})(?:abgesagt|abgesetzt|aufgehoben|entfällt|entfallen)(?!\p{L})/iu;
const VERLEGT = /(?<!\p{L})(?:verschoben|vertagt|verlegt)(?!\p{L})/iu;
const GELTUNG = /(?<!\p{L})(?:in Kraft|Inkrafttreten|gilt|gelten|ab dem)(?!\p{L})/iu;
const SPANNE = /\d\.\s?(?:und|bis|[–/-])\s?\d{1,2}\.\s/u; // „am 12. und 13. Januar“ nennt keinen einzelnen Tag
const NACH_TAGESWORT = /(?:(?<!\p{L})(?:am|bis|zum|den|dem|vom|ab)|,)\s$/iu; // trennt „am 20.1.“ von der Gliederung „3.2.“
const VERNEINT = /(?<!\p{L})(?:nicht|kein\p{L}*)(?!\p{L})/iu;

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
    const arten = ARTEN.filter(([, muster]) => muster.test(satz)).map(([art]) => art);
    const daten = [...satz.matchAll(DATUM)], tage = daten.filter(m => {
      if (!m[3] && !m[4] && !m[5] && !NACH_TAGESWORT.test(satz.slice(0, m.index))) return false;
      const davor = satz.slice(0, m.index).split(/[,;]/u).at(-1), danach = satz.slice(m.index + m[0].length).split(/[,;]/u)[0];
      return !GELTUNG.test(`${davor} ${danach}`);
    }).map(m => tagAus(m, bezug)).filter(Boolean);
    return arten.length && tage.length ? [{ satz, arten: arten.filter(Boolean), tage, daten: daten.length,
      abgesagt: ABGESAGT.test(`${satz} ${saetze[i + 1] || ""}`) }] : [];
  });
}
const fenster = now => { const heute = berlinTagKey(now), ende = berlinTagKey(new Date(now.getTime() + VORSCHAU_MS)); return tag => tag >= heute && tag <= ende; };

/** Frühester kommender Termin, den ein Satz der Quelle mit genau einem Datum nennt, sonst null. */
function naechsterTermin(text, now, bezug) {
  const klar = Q.plain(text || ""), kommt = fenster(now);
  if (!bezug || ABGESAGT.test(klar) || VERLEGT.test(klar)) return null;
  const fund = terminsaetze(klar, bezug).filter(s => s.daten === 1 && kommt(s.tage[0]) && !GELTUNG.test(s.satz) && !VERNEINT.test(s.satz) && !SPANNE.test(s.satz))
    .sort((a, b) => a.tage[0].localeCompare(b.tage[0]))[0];
  if (!fund) return null;
  const tag = fund.tage[0], art = fund.arten.length === 1 ? fund.arten[0] : null;
  return { tag, art, satz: `Nächster Termin laut Quelle: ${art ? `${art} am ` : ""}${tag.split("-").reverse().join(".")}.` };
}

/** Nennt die Quelle einen nicht abgesagten kommenden Termin? Mehrere Daten in einem Satz genügen. */
const hatKommendenTermin = (text, now, bezug) => terminsaetze(text, bezug || berlinTagKey(now)).some(s => !s.abgesagt && s.tage.some(fenster(now)));

module.exports = { naechsterTermin, hatKommendenTermin };
