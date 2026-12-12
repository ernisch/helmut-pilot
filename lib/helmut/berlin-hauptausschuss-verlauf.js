"use strict";

const { berlinTagKey, berlinTagVerschieben } = require("./briefing-frische");
const { istUtcIso, tagDesWerts } = require("./brandenburg-landtag-presseartikelstand");
const { plain } = require("./quellen-auszug");
const { hash } = require("./quellen-bundestag-termine");

const SOURCE_ID = "be-hauptausschuss-verlauf";
const HOST = "parlament-berlin.de";
const URL = "https://www." + HOST + "/mediathek/parlament-live/liveticker-hauptausschuss";
const ROHFELD = "helmutBerlinHauptausschussVerlauf";
const DOKUMENTTYP = "berlin-hauptausschuss-verlauf";
const SOURCE_NAME = "Abgeordnetenhaus Berlin";
const TITEL = "Berliner Hauptausschuss – Sitzungsverlauf";
const GREMIUM = "Hauptausschuss";
const WAHLBEGINN = "2026-10-29";
const MAX_HTML_BYTES = 512 * 1024;
const MAX_KOPF_ZEICHEN = 8192;
const MAX_ALTER_TAGE = 14;

const WOCHENTAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const SITZUNGSNUMMER = /^[1-9]\d{0,3}$/;
const ZEIT = /^([01]\d|2[0-3]):[0-5]\d$/;
const STANDFELDER = ["version", "originalUrl", "wahlperiode", "gremium", "sitzungsnummer", "tag",
  "geplant", "begonnen", "beendet", "abgerufenAm", "belegHash"];
const LOCALE_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hourCycle: "h23",
  hour: "2-digit", minute: "2-digit" });

const fehler = grund => { throw new Error("berlin-hauptausschuss-verlauf-" + grund); };
const exakt = (wert, felder) => wert && typeof wert === "object" && !Array.isArray(wert)
  && Object.keys(wert).length === felder.length && felder.every(feld => Object.hasOwn(wert, feld));
const musterExakt = (muster, wert) => typeof wert === "string" && muster.exec(wert)?.[0] === wert;

function htmlKopf(html) {
  if (typeof html !== "string" || !html.length || Buffer.byteLength(html) > MAX_HTML_BYTES) fehler("html-groesse");
  const sichtbar = html.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  if (/<!--|<(?:script|style|template|noscript)\b/i.test(sichtbar)) fehler("html-struktur");
  const haupt = [...sichtbar.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/gi)];
  if (haupt.length !== 1) fehler("hauptbereich");
  const seite = haupt[0][1];
  const ueberschriften = [...seite.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)];
  const [titel, sitzung, bis] = ueberschriften;
  if (!titel || titel[1] !== "1" || plain(titel[2]) !== "Liveticker Hauptausschuss"
      || ueberschriften.filter(h => h[1] === "1").length !== 1 || !sitzung || sitzung[1] !== "2"
      || !bis || bis[1] !== "3" || plain(bis[2]) !== "Tagesordnung") fehler("ueberschriften");
  const nummer = /^Liveticker zur ([1-9]\d{0,3})\. Sitzung$/.exec(plain(sitzung[2]))?.[1];
  if (!nummer) fehler("sitzungsnummer");
  const kopf = seite.slice(sitzung.index + sitzung[0].length, bis.index);
  if (kopf.length > MAX_KOPF_ZEICHEN || /<(?:table|ol|ul|aside|nav|iframe|form)\b/i.test(kopf)
      || /<[a-z][^>]*\s(?:hidden\b|aria-hidden\s*=\s*["']?true\b)/i.test(kopf)) fehler("kopfstruktur");
  const zeilen = [...kopf.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)]
    .flatMap(([, absatz]) => absatz.split(/<br\s*\/?>/gi).map(plain)).filter(Boolean);
  return { nummer, zeilen };
}

function marker(zeilen, anfang, muster) {
  const passende = zeilen.filter(zeile => anfang.test(zeile));
  if (!passende.length) return null;
  const wert = passende.length === 1 && muster.exec(passende[0]);
  if (!wert) fehler("marker-konflikt");
  return wert;
}

function sitzungsdaten({ nummer, zeilen }) {
  const termin = marker(zeilen, /^(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag)(?:,|\s)|^\d{1,2}\.\d{1,2}\./,
    /^(\p{L}+), (\d{2})\.(\d{2})\.(\d{4})(?: (\d{2}:\d{2}) Uhr)?$/u);
  if (!termin) fehler("sitzungsdatum");
  const [, wochentag, tagImMonat, monat, jahr, geplant = null] = termin;
  const tag = tagDesWerts(`${jahr}-${monat}-${tagImMonat}`);
  if (!tag || WOCHENTAGE[new Date(`${tag}T12:00:00Z`).getUTCDay()] !== wochentag) fehler("sitzungsdatum");
  const begonnen = marker(zeilen, /^Beginn der Sitzung\b/i, /^Beginn der Sitzung: (\d{2}:\d{2}) Uhr$/)?.[1] || null;
  const beendet = marker(zeilen, /^Sitzung beendet\b/i, /^Sitzung beendet \(seit (\d{2}:\d{2})(?: Uhr)?\)$/)?.[1] || null;
  return { sitzungsnummer: nummer, tag, geplant, begonnen, beendet };
}

function zeitGueltig({ tag, geplant, begonnen, beendet, abgerufenAm }) {
  if (!tagDesWerts(tag) || tag < WAHLBEGINN || !istUtcIso(abgerufenAm)) return false;
  const beobachtet = new Date(abgerufenAm);
  const heute = berlinTagKey(beobachtet);
  if (!heute || tag > heute || tag < berlinTagVerschieben(heute, -MAX_ALTER_TAGE)
      || (!begonnen && !beendet) || [geplant, begonnen, beendet].some(wert => wert !== null && !musterExakt(ZEIT, wert))) return false;
  // Das Original benennt die Statuszeit ohne zweites Kalenderdatum. Eine über
  // Mitternacht widersprüchliche Reihenfolge erhält daher keinen Stand.
  if (beendet && (begonnen || geplant) && beendet < (begonnen || geplant)) return false;
  return tag !== heute || [begonnen, beendet].every(wert => wert === null || wert <= LOCALE_TIME.format(beobachtet));
}

function leseStand(row) {
  const stand = row?.raw?.[ROHFELD];
  if (!exakt(stand, STANDFELDER) || stand.version !== 1 || stand.originalUrl !== URL || stand.wahlperiode !== "20"
      || stand.gremium !== GREMIUM || !musterExakt(SITZUNGSNUMMER, stand.sitzungsnummer) || !zeitGueltig(stand)
      || row.source_id !== SOURCE_ID || row.source_name !== SOURCE_NAME || row.source_type !== "parliament"
      || row.url !== URL || row.canonical_url !== URL || row.title !== TITEL || row.document_type !== DOKUMENTTYP
      || row.link_type !== "direct" || row.wahlperiode !== "20" || row.published_at !== null || row.summary != null
      || Date.parse(row.retrieved_at) !== Date.parse(stand.abgerufenAm)
      || row.id !== `rd-${stand.belegHash}` || row.content_hash !== stand.belegHash) return null;
  const { belegHash, ...basis } = stand;
  return belegHash === hash(basis) ? stand : null;
}

function verlaufRohdokument({ url, html, abgerufenAm } = {}) {
  if (url !== URL || !istUtcIso(abgerufenAm)) fehler("anfrage");
  const daten = sitzungsdaten(htmlKopf(html));
  const basis = { version: 1, originalUrl: URL, wahlperiode: "20", gremium: GREMIUM, ...daten, abgerufenAm };
  if (!zeitGueltig(basis)) fehler("zeit-oder-fassung");
  const belegHash = hash(basis);
  return { id: `rd-${belegHash}`, content_hash: belegHash, url, canonical_url: url, title: TITEL,
    source_id: SOURCE_ID, source_name: SOURCE_NAME, source_type: "parliament", document_type: DOKUMENTTYP,
    wahlperiode: "20", published_at: null, retrieved_at: abgerufenAm, link_type: "direct",
    raw: { [ROHFELD]: { ...basis, belegHash } } };
}

module.exports = { SOURCE_ID, HOST, URL, ROHFELD, DOKUMENTTYP, SOURCE_NAME, TITEL, MAX_HTML_BYTES, MAX_ALTER_TAGE,
  verlaufRohdokument, leseStand };
