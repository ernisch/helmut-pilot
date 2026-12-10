"use strict";

// Deterministischer Anzeigetitel aus bereits gespeicherten, belegten Feldern.
// Kein Modell, kein Netz, keine neuen Daten: nur Normalisieren und sauberes
// Kuerzen an Klausel-/Wortgrenzen. Bevorzugt den vorhandenen, redaktionell
// geprueften display_title; erst danach folgen echte Ueberschriften und
// Saetze aus demselben Vorgang. Eine gekuerzte Fassung ist immer ein
// zusammenhaengender Anfang des Ausgangstextes, nie eine Erfindung.
const { zeitgebundenerText } = require("./briefing-relativzeit");

const TITEL_MAX = 80;
const TITEL_MIN = 24;
// Ein Titel darf nicht auf einem Funktionswort enden. Die Liste entspricht
// bewusst der bestehenden Client-Regel (LAGE_TRAILING_FUNCTION_WORDS), damit
// Server- und UI-Kuerzung nicht auseinanderlaufen.
const SCHWACHES_ENDE = /\s+(?:der|die|das|den|dem|des|dessen|deren|ein|eine|einen|einer|einem|eines|und|oder|aber|sowie|bzw|zur|zum|zu|fuer|für|mit|von|vom|im|in|gegen|ohne|ueber|über|unter|zwischen|ist|sind|war|waren|wird|werden|hat|haben|kann|koennen|können|soll|sollen|muss|muessen|müssen|will|wollen|moechte|möchte|darf|duerfen|dürfen)$/iu;
const ABKUERZUNG = /(?:^|\s)(?:Dr|Prof|Nr|Abs|Art|Str|ca|bzw|usw|etc|Mio|Mrd)\.$/iu;

function clean(value) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
}

function grosserAnfang(text) {
  return text.replace(/^([a-zäöüß])/u, (c) => c.toUpperCase());
}

// Erste Satzgrenze wie im bestehenden Briefingvertrag; ohne Satzzeichen bleibt
// der ganze Text erhalten (keine erfundene Grenze).
function ersterSatz(text) {
  const s = clean(text);
  if (!s) return "";
  return s.split(/(?<=[.!?])\s/u)[0] || s;
}

function grenze(text, min, max) {
  const re = /[.!?:;–—,]/gu;
  let treffer;
  while ((treffer = re.exec(text))) {
    if (treffer.index > max) break;
    if (treffer.index < min) continue;
    if (text[treffer.index] === "." && ABKUERZUNG.test(text.slice(Math.max(0, treffer.index - 8), treffer.index))) continue;
    // Ein Punkt nach einer Ziffer ist Datum/Ordinalzahl ("vom 7. bis 11."),
    // keine Satzgrenze. Sonst bliebe ein Titel wie "... vom 7" stehen.
    if (text[treffer.index] === "." && /\d$/u.test(text.slice(0, treffer.index))) continue;
    return treffer.index;
  }
  return -1;
}

// Funktionswoerter koennen nach dem ersten Schnitt erneut am Ende stehen
// ("... Offensivwaffen fuer den" -> "... fuer"). Deshalb wiederholen, bis
// sich nichts mehr aendert. Nur die gekuerzte Fassung wird so bereinigt;
// ein kurzer, grammatisch korrekter Titel (z. B. mit trennbarem "zu") bleibt.
function ohneSchwachesEnde(head) {
  let vorher;
  do {
    vorher = head;
    head = head.replace(SCHWACHES_ENDE, "").replace(/[\s,;:–—-]+$/u, "").trim();
  } while (head !== vorher);
  return head;
}

// Kuerzt einen belegten Titel auf ein lesbares Mass. Gibt "" zurueck, wenn
// keine saubere Grenze gefunden wird; der Aufrufer faellt dann auf den
// naechsten belegten Kandidaten zurueck, statt ein Satzfragment zu zeigen.
function kurztitel(raw, max = TITEL_MAX) {
  let text = clean(raw).replace(/\s*(?:\.{3,}|…)\s*$/u, "").trim();
  if (!text) return "";
  if (text.length <= max) return grosserAnfang(text.replace(/[\s,;:–—-]+$/u, "").trim());

  const schnitt = grenze(text, TITEL_MIN, max);
  let head = schnitt > 0 ? text.slice(0, schnitt).replace(/[\s,;:–—-]+$/u, "").trim() : "";
  if (head.length < TITEL_MIN) {
    head = text.slice(0, max).replace(/\s+\S*$/u, "").trim();
    head = head.replace(/[\s,;:–—-]+$/u, "").trim();
  }
  head = ohneSchwachesEnde(head);
  return head.length >= TITEL_MIN ? grosserAnfang(head) : "";
}

function humanizeVorgang(vorgangId) {
  const raw = String(vorgangId || "").replace(/^(vg|ko)[-_]/iu, "").replace(/[-_]+/gu, " ").trim();
  if (!raw) return "";
  return grosserAnfang(raw.replace(/\b\w/gu, (c) => c.toUpperCase()));
}

// Reihenfolge: gespeicherter Anzeigetitel -> Vorgangs-Ueberschrift ->
// Ueberschrift der Primaerquelle -> erster Satz der Sachzusammenfassung ->
// lesbare Vorgangskennung. Jeder Kandidat wird nur gekuerzt, nie ergaenzt.
function anzeigeTitel(ko = {}, primarySource = null, now = new Date(),
  sources = primarySource ? [primarySource] : []) {
  if (ko.sachbeleg) return ko.sachbeleg.titel;
  const kandidaten = [
    kurztitel(ko.display_title),
    kurztitel(ko.headline),
    kurztitel(primarySource && primarySource.title),
    kurztitel(ersterSatz(ko.display_summary)),
    kurztitel(ersterSatz(ko.was_ist_passiert)),
    humanizeVorgang(ko.vorgang_id)
  ];
  return kandidaten.map((text) => zeitgebundenerText(text, sources, now)).find(Boolean) || "Politischer Vorgang";
}

module.exports = { TITEL_MAX, TITEL_MIN, kurztitel, ersterSatz, anzeigeTitel };
