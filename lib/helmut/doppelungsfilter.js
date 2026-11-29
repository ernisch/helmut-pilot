"use strict";

// FAST-DUPLIKAT-FILTER (Betreiberentscheidung 29.11.2026): Dieselbe Meldung aus mehreren
// Quellen soll nur EINMAL ausgewertet werden. Der exakte Duplikatfilter (gleicher Inhalt,
// gleiche Kennung) existiert bereits; dieser Filter erkennt zusaetzlich fast gleiche
// Meldungen (gleiche Geschichte, anderer Verlag, anderer Titelzusatz).
//
// Konservativ: zusammengefasst wird nur bei sehr hoher Titeldeckung UND aehnlichem Text
// am selben Tag. Im Zweifel bleiben die Artikel getrennt. Kein Modellaufruf.

const MIN_TOKENS = 4;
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

// Deckung statt Jaccard: ein angehaengter Verlagsname (" - Tagesschau") soll die
// Erkennung nicht verhindern, ein voellig anderer Text aber schon.
function deckung(a, b) {
  if (!a.size || !b.size) return 0;
  let schnitt = 0;
  for (const wort of a) if (b.has(wort)) schnitt += 1;
  return schnitt / Math.min(a.size, b.size);
}

function tag(datum) {
  const ms = Date.parse(datum);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;
}

// liste: [{ id, titel, text, datum }] -> { behalten, verworfen }
// Der erste Eintrag einer Gruppe bleibt; weitere fast gleiche Meldungen fallen weg.
function filtere(liste, opts = {}) {
  const eintraege = Array.isArray(liste) ? liste.filter(x => x && typeof x.id === "string") : [];
  const behalten = [];
  const verworfen = [];
  const gesehen = [];
  for (const eintrag of eintraege) {
    const titel = titelToken(eintrag.titel);
    const text = token(eintrag.text);
    const tagEintrag = tag(eintrag.datum);
    if (titel.size < MIN_TOKENS) { behalten.push(eintrag); gesehen.push({ eintrag, titel, text, tag: tagEintrag }); continue; }
    const doppelt = gesehen.some((vorher) => {
      if (vorher.tag && tagEintrag && vorher.tag !== tagEintrag) return false;
      const titelDeckung = deckung(titel, vorher.titel);
      if (titelDeckung < SCHWELLE_TITEL) return false;
      if (!text.size || !vorher.text.size) return titelDeckung >= SCHWELLE_TITEL_OHNE_TEXT;
      return deckung(text, vorher.text) >= SCHWELLE_TEXT;
    });
    if (doppelt) { verworfen.push(eintrag); continue; }
    behalten.push(eintrag);
    gesehen.push({ eintrag, titel, text, tag: tagEintrag });
  }
  return { behalten, verworfen };
}

module.exports = { filtere, token, titelToken, deckung, MIN_TOKENS, SCHWELLE_TITEL, SCHWELLE_TEXT };
