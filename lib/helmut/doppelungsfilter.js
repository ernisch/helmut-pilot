"use strict";

// FAST-DUPLIKAT-FILTER (Betreiberentscheidung 29.11.2026): Dieselbe Meldung aus mehreren
// Quellen soll nur EINMAL ausgewertet werden. Der exakte Duplikatfilter (gleicher Inhalt,
// gleiche Kennung) existiert bereits; dieser Filter erkennt zusaetzlich fast gleiche
// Meldungen (gleiche Geschichte, anderer Verlag, anderer Titelzusatz).
//
// Konservativ und beidseitig fail closed:
// * Aehnlichkeit wird symmetrisch (Jaccard) gemessen, nicht als einseitige Teildeckung.
// * Ohne bestaetigtes Datum auf BEIDEN Seiten wird nicht zusammengefasst.
// * Ohne Text muss der Titel praktisch identisch sein.
// * Titel unter MIN_TOKENS Woertern werden nie zusammengefasst.
// Kein Modellaufruf; die Rohdokumente bleiben erhalten.

const MIN_TOKENS = 4;
// Betreiberregel: Titeldeckung >= 0.9. Nach dem Entfernen des Verlagszusatzes
// erreichen identische Meldungen 1.0; 0.9 bleibt damit streng.
const SCHWELLE_TITEL = 0.9;
const SCHWELLE_TITEL_OHNE_TEXT = 0.95;
const SCHWELLE_TEXT = 0.5;

function token(text) {
  return new Set(String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9äöüß\s]/g, " ")
    .split(/\s+/)
    .filter(wort => wort.length >= 3));
}

// Google News und viele Feeds haengen " - Verlag" an. Dieser Zusatz wird fuer den
// Vergleich entfernt, wenn davor noch ein echter Titel steht (mind. MIN_TOKENS Woerter).
function titelToken(titel) {
  const text = String(titel || "");
  const schnitt = text.lastIndexOf(" - ");
  const basis = schnitt > 0 && token(text.slice(0, schnitt)).size >= MIN_TOKENS
    ? text.slice(0, schnitt) : text;
  return token(basis);
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let schnitt = 0;
  for (const wort of a) if (b.has(wort)) schnitt += 1;
  return schnitt / (a.size + b.size - schnitt);
}

function tag(datum) {
  const ms = Date.parse(datum);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}

// liste: [{ id, titel, text, datum }] -> { behalten, verworfen }
// Der erste Eintrag einer Gruppe bleibt; weitere fast gleiche Meldungen fallen weg.
function filtere(liste) {
  const eintraege = Array.isArray(liste) ? liste.filter(x => x && typeof x.id === "string") : [];
  const behalten = [];
  const verworfen = [];
  const gesehen = [];
  for (const eintrag of eintraege) {
    const titel = titelToken(eintrag.titel);
    const text = token(eintrag.text);
    const tagEintrag = tag(eintrag.datum);
    if (titel.size < MIN_TOKENS) { behalten.push(eintrag); continue; }
    const doppelt = gesehen.some((vorher) => {
      // Fail closed: ohne Datum auf beiden Seiten nicht zusammenfassen.
      if (!vorher.tag || !tagEintrag || vorher.tag !== tagEintrag) return false;
      const titelAehnlich = jaccard(titel, vorher.titel);
      if (titelAehnlich < SCHWELLE_TITEL) return false;
      if (!text.size || !vorher.text.size) return titelAehnlich >= SCHWELLE_TITEL_OHNE_TEXT;
      return jaccard(text, vorher.text) >= SCHWELLE_TEXT;
    });
    if (doppelt) { verworfen.push(eintrag); continue; }
    behalten.push(eintrag);
    gesehen.push({ titel, text, tag: tagEintrag });
  }
  return { behalten, verworfen };
}

module.exports = { filtere, token, titelToken, jaccard, MIN_TOKENS, SCHWELLE_TITEL, SCHWELLE_TEXT };
