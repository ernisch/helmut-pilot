"use strict";

// Erkennt offensichtlich NICHT-politische Meldungen – ausschliesslich anhand eindeutiger
// Stellenanzeigen-Signale im TITEL. Keine Themen-, Personen-, Orts- oder Stimmungsfilter:
// ein politischer Text mit dem Wort "Stelle" bleibt politisch.
//
// ANLASS (29.11.2026): Ein Diakonie-Feed lieferte "Pflegefachkraft (m/w/d)" als
// Nachrichten. Solche Treffer kosten einen Modellaufruf und liefern keinen politischen
// Inhalt. Der Filter ist bewusst eng: nur was ohne Zweifel eine Anzeige ist, faellt raus.
//
// NICHT VERDRAHTET (Stand 30.11.2026): Der Aufruf erfolgt zusammen mit dem Hauptfix
// (Vorauswahl vor der bezahlten Auswertung). Diese Datei ist rein und testbar.

const SIGNALE = [
  // Geschlechts-/Diversitaetszusatz, wie er praktisch nur in Anzeigen vorkommt.
  /\b(?:m|w|x|f)\s*\/\s*(?:m|w|x|f)\s*\/\s*(?:d|x|f)\b/iu,
  /\b(?:jobangebot|stellenangebot|stellenanzeige|stellenausschreibung)\b/iu,
  /^\s*(?:job|stelle|stellen|karriere)\s*:/iu,
  // Nur die eindeutige Teambildungs-Floskel. Ein blosses "wir suchen" ist politisch
  // mehrdeutig ("Wir suchen einen Kompromiss") und darf nie filtern.
  /\bzur verst(?:ä|ae)rkung (?:unseres|des) teams\b/iu,
  /\b(?:bewerbungen (?:an|bitte)|bewerben sie sich|jetzt bewerben)\b/iu
];

// Politische Begriffe, die eine Anzeige nicht automatisch ausschliessen: Wer ueber
// Mindestlohn, Tarif oder Arbeitsmarkt berichtet, ist politisch – auch wenn ein
// Anzeigen-Signal im Titel steht (z. B. "Mindestlohn: Wir suchen neue Regeln").
const POLITISCHE_AUSNAHMEN = [
  /\b(?:mindestlohn|tarif(?:bindung|vertrag|abschluss)?|arbeitsmarkt|arbeitslos(?:igkeit)?|besch(?:ä|ae)ftigung|leiharbeit|werkvertr(?:ä|ae)ge|stellenabbau|stellenplan|personal(?:politik|mangel)?|fachkr(?:ä|ae)ftemangel)\b/iu,
  /\b(?:bundestag|landtag|abgeordnetenhaus|ausschuss|fraktion|regierung|gesetz(?:entwurf)?)\b/iu
];

function istNichtPolitisch({ title = "", summary = "" } = {}) {
  const titel = String(title || "").trim();
  if (!titel) return false;
  const gesamt = `${titel} ${String(summary || "")}`;
  if (POLITISCHE_AUSNAHMEN.some(muster => muster.test(gesamt))) return false;
  return SIGNALE.some(muster => muster.test(titel));
}

module.exports = { istNichtPolitisch, SIGNALE, POLITISCHE_AUSNAHMEN };
