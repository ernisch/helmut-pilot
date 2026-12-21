"use strict";

// Eindeutige Anzeigen, Sammelseiten und verbandsinterne Entscheidungen
// können vor der Inhaltsbeschaffung abgeschlossen werden.
const { istPaginierteSammlung } = require("./quellen-inhaltstyp");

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

const DFB_BUNDESTAG = /\bdfb[\s\p{Dash_Punctuation}]+bundestag\b/giu;
const VERBANDSENTSCHEIDUNG = /\bdfb\b.{0,30}\b(?:beschlie(?:ßt|sst)|beschloss|entscheidet|verabschiedet)\b/iu;
const LIGABETRIEB = /\bregionallig(?:a|en)\b/iu;
const OEFFENTLICHER_BEZUG = /sportpoliti|sport[a-z]*ausschuss|\babgeordnete|\bbundestags|\b(?:bezirks|kreis|stadt|gemeinde)rat\b|\bkreistag\b|\bkommunal|ministerium|minister(?:in)?\b|\bkoalition\b|förder|finanzierung|haushaltsmittel|\bwahlkreis\b/iu;
const OEFFENTLICHE_MITTEL = /\bsteuergeld|\bsteuermittel|\bsteuerfinanziert|\b(?:bundes|landes)mittel|öffentliche[rnms]?\s+(?:geld(?:er)?|mittel)/iu;
const OEFFENTLICHE_TRAEGER = [
  /\b(?:Stadt|Gemeinde|Landkreis|Bezirk|Land|Freistaat)\s+\p{Lu}[\p{L}-]+/u,
  /\b(?:bund|länder|kommunen?|landkreis(?:e|en)?)\b[^.!?]{0,40}\b(?:bezahlt|zahlen|finanziert|finanzieren|übernimmt|übernehmen|bewilligt|bewilligen)\b/iu
];

function ohneVerbandstag(text) {
  return text.replace(DFB_BUNDESTAG, " ");
}

function nichtPolitischerGrund({ title = "", summary = "", url, source_authoritative, source_category } = {}) {
  const titel = String(title || "").trim();
  if (!titel) return null;
  if (istPaginierteSammlung(url, titel)) return "sammelseite";
  const gesamt = `${titel} ${String(summary || "")}`;
  if (!POLITISCHE_AUSNAHMEN.some(muster => muster.test(gesamt))
    && SIGNALE.some(muster => muster.test(titel))) return "stellenanzeige";
  if (source_authoritative === true || source_category === "offiziell") return null;
  if (!LIGABETRIEB.test(titel) || (ohneVerbandstag(titel) === titel && !VERBANDSENTSCHEIDUNG.test(titel))) return null;
  const ohneVerband = `${ohneVerbandstag(titel)} ${ohneVerbandstag(String(summary || ""))}`;
  if (POLITISCHE_AUSNAHMEN.some(muster => muster.test(ohneVerband))
    || OEFFENTLICHER_BEZUG.test(ohneVerband) || OEFFENTLICHE_MITTEL.test(ohneVerband)
    || OEFFENTLICHE_TRAEGER.some(muster => muster.test(ohneVerband))) return null;
  return "verbandsintern";
}

function istNichtPolitisch(dokument) {
  return nichtPolitischerGrund(dokument) !== null;
}

module.exports = { istNichtPolitisch, nichtPolitischerGrund, ohneVerbandstag, SIGNALE, POLITISCHE_AUSNAHMEN };
