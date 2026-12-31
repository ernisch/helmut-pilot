"use strict";
// Zwischenstand eines Quellenauftrags, der wegen des Abrufabstands (quellenrechte.ABRUFABSTAND_MS) mehrere Läufe braucht.
// Er liegt im Auftrag selbst und wird nur bedingt geschrieben: Der Hash bindet den gelesenen Stand (Compare-and-Set).
const { hash } = require("./briefing-speicher");
const { isDeepStrictEqual } = require("node:util");

const BEFUNDE = ["uebernommen", "ausgelassen", "gescheitert"];
const anbieterFuer = quelle => [require("./quellen-diw-wochenbericht")].find(a => a.istFeed(quelle)) || null;
const erstelle = stand => ({ stand, hash: hash(stand) });

function gueltig(fortsetzung, quelle) {
  const anbieter = anbieterFuer(quelle), stand = fortsetzung?.stand;
  if (!anbieter || !stand || typeof stand !== "object" || Array.isArray(stand)) return false;
  const eintraege = Object.entries(stand);
  return eintraege.length <= anbieter.FEED_MAX && eintraege.every(([url, befund]) => anbieter.artikelUrl(url) && BEFUNDE.includes(befund))
    && isDeepStrictEqual(fortsetzung, erstelle(stand));
}

// Ein Schreibvorgang darf nur Befunde ergänzen, keinen löschen oder ändern und sonst nichts am Auftrag anfassen.
function uebergangGueltig(vorher, payload) {
  const { abrufFortsetzung: alt, ...basis } = vorher, { abrufFortsetzung: neu, ...neueBasis } = payload;
  return basis.art === "geteilt" && isDeepStrictEqual(basis, neueBasis) && gueltig(neu, basis.quelle)
    && (alt === undefined || (gueltig(alt, basis.quelle) && Object.entries(alt.stand).every(([url, befund]) => neu.stand[url] === befund)));
}

module.exports = { anbieterFuer, erstelle, gueltig, uebergangGueltig };
