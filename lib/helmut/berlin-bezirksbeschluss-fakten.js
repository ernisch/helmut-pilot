"use strict";

const { tagDesWerts } = require("./brandenburg-landtag-presseartikelstand");

const PFAD = "/ba-treptow-koepenick/politik-und-verwaltung/bezirksamt/beschluesse/";
const KATALOG = "https://daten.berlin.de/datensaetze/simple_search_wwwberlindebatreptowkoepenickpolitikundverwaltungbezirksamtbeschluessesimplesearch";
const DATENSTAND = "2026-09-17";
const HERAUSGEBER = "Bezirksamt Treptow-Köpenick, Büro des Bezirksbürgermeisters";
const LIZENZ = "https://opendefinition.org/licenses/cc-by/";
const ORIGINAL = new RegExp(`^https://(?:www\\.)?berlin\\.de${PFAD}artikel\\.[1-9]\\d{0,9}\\.php$`);

function bezirksbeschlussAdresse() {
  return `https://www.berlin.de${PFAD}simple-search/index.php/index/index.json?jahr=2026&order=ba_sitzung+DESC&page=1`;
}

// Die offizielle erste Seite des katalogisierten Bestands. Sitzungstag und
// Beschlussnummer bezeichnen Verwaltungsbeschlüsse des Bezirksamts.
function leseBezirksamtsbeschluesse({ finalUrl, status, json } = {}) {
  if (finalUrl !== bezirksbeschlussAdresse() || status !== 200 || json?.messages?.success !== true
    || !Number.isSafeInteger(json.results?.count) || json.results.count < 0 || json.results.items_per_page !== 20
    || !Array.isArray(json.index) || json.index.length !== Math.min(20, json.results.count)) return null;
  const ids = new Set(), nummern = new Set(), beschluesse = [];
  for (const zeile of json.index) {
    const tag = tagDesWerts(zeile?.ba_sitzung);
    if (!tag || zeile?.jahr !== "2026" || !tag.startsWith("2026-") || tag > DATENSTAND
      || !Number.isSafeInteger(zeile.id) || zeile.id <= 0 || ids.has(zeile.id)
      || typeof zeile.beschlussnummer !== "string" || !/^[1-9]\d{0,5}\/26$/.test(zeile.beschlussnummer)
      || nummern.has(zeile.beschlussnummer) || typeof zeile.link !== "string" || !ORIGINAL.test(zeile.link)
      || (beschluesse.length && tag > beschluesse.at(-1).sitzungstag)) return null;
    ids.add(zeile.id);
    nummern.add(zeile.beschlussnummer);
    beschluesse.push({ art: "bezirksamtsbeschluss", bezirk: "Treptow-Köpenick", sitzungstag: tag,
      beschlussnummer: zeile.beschlussnummer, originalUrl: zeile.link.replace("https://berlin.de/", "https://www.berlin.de/") });
  }
  return { beschluesse, datensatzUrl: KATALOG, datenstand: DATENSTAND, seite: 1, ergebnisseGesamt: json.results.count,
    quellenvermerk: `${HERAUSGEBER}, Bezirksamtsbeschlüsse, ${KATALOG}, CC BY (${LIZENZ}). Metadaten ausgewählt.` };
}

module.exports = { bezirksbeschlussAdresse, leseBezirksamtsbeschluesse };
