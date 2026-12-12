"use strict";

const { createHash } = require("node:crypto");
const { kanonischeArtikelUrl, tagDesWerts, istUtcIso } = require("./brandenburg-landtag-presseartikelstand");

const ROHFELD = "helmutBrandenburgSitzungsstand";
const HASH = /^[a-f0-9]{64}$/;
const UHRZEIT = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const ARTIKELPFAD = /^https:\/\/landtag\.brandenburg\.de\/de\/meldungen\/termine_des_landtages_brandenburg_[^/]+\/\d+$/;
const TERMINPFAD = /^https:\/\/(?:www\.)?landtag\.brandenburg\.de\/de\/termine\/[a-z\d._()-]+\/\d{1,10}$/i;

function terminkennung(url) {
  return typeof url === "string" && TERMINPFAD.test(url) ? url.slice(url.lastIndexOf("/") + 1) : null;
}

function belegHash(stand) {
  const { artikelstandHash, fundstelleUrl, publikationszeitpunktUtc, termine } = stand;
  return createHash("sha256").update(JSON.stringify([ROHFELD, artikelstandHash, fundstelleUrl,
    publikationszeitpunktUtc, termine.map(({ typ, tag, uhrzeit, originalUrl, stand: status }) =>
      [typ, tag, uhrzeit, originalUrl, status])])).digest("hex");
}

function leseSitzungsstand(stand, { id, url }) {
  if (!stand || stand.version !== 1 || Object.keys(stand).length !== 6
      || !HASH.test(stand.artikelstandHash || "") || id !== "rd-" + stand.artikelstandHash
      || !ARTIKELPFAD.test(stand.fundstelleUrl || "") || stand.fundstelleUrl !== kanonischeArtikelUrl(url)
      || !istUtcIso(stand.publikationszeitpunktUtc) || !Array.isArray(stand.termine)
      || stand.termine.length < 1 || stand.termine.length > 40) return null;
  const ids = new Set();
  for (const termin of stand.termine) {
    const kennung = terminkennung(termin?.originalUrl);
    if (!kennung || ids.has(kennung) || Object.keys(termin).length !== 5 || termin.typ !== "sitzungsbeginn"
        || !["angekuendigt", "abgesagt", "unklar"].includes(termin.stand)
        || (termin.stand === "angekuendigt" ? !tagDesWerts(termin.tag) || !UHRZEIT.test(termin.uhrzeit || "")
          : termin.tag !== null || termin.uhrzeit !== null)) return null;
    ids.add(kennung);
  }
  return stand.belegHash === belegHash(stand) ? stand : null;
}

function sitzungsstandAusArtikel(artikelstand, termine) {
  if (!termine.length) return null;
  const basis = { version: 1, artikelstandHash: artikelstand.standHash, fundstelleUrl: artikelstand.url,
    publikationszeitpunktUtc: artikelstand.publikationszeitpunktUtc, termine };
  return leseSitzungsstand({ ...basis, belegHash: belegHash(basis) },
    { id: "rd-" + artikelstand.standHash, url: artikelstand.url });
}

module.exports = { ROHFELD, terminkennung, sitzungsstandAusArtikel, leseSitzungsstand };
