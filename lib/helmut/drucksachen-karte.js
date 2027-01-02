"use strict";

// Kartentext aus dem amtlichen Originaltext einer Bundestagsdrucksache. Reine
// Textarbeit: kein Abruf, kein Modell, keine Wertung. Kopf, Datum und Urheber stammen
// aus den gebundenen DIP-Feldern, alles Weitere wörtlich aus dem Dokument und mit
// Zuschreibung. Passt ein Dokument nicht zum bekannten Aufbau, entsteht kein Text.
const Q = require("./quellen-auszug");
const Dip = require("./dip-quellfelder");

const URL_MUSTER = /^https:\/\/dserver\.bundestag\.de\/btd\/(\d{2})\/(\d{3})\/(\d{2})(\d{5})\.pdf$/u;
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
// Der PDF-Leser liefert gesperrt gesetzte Überschriften mit Leerzeichen zwischen den Buchstaben.
// Nur sie trennen die Sprecher; dieselben Wörter im Fließtext sind eine bloße Erwähnung.
const gesperrt = text => [...text.replace(/ /gu, "")].join("\\s+");
const FRAGESTELLER = new RegExp(gesperrt("Vorbemerkung der Fragesteller") + "(?:\\s+i\\s+n\\s+n\\s+e\\s+n)?", "u");
const REGIERUNG = new RegExp(gesperrt("Vorbemerkung der Bundesregierung"), "u");
// „Bund- und Länder“, „Voll- statt Teilzeit“: Hier ist der Bindestrich echt. Vor einer Präposition
// gilt das nur nach einem Wortteil mit großem Anfang, sonst ist es ein Umbruch („da- mit“).
const BINDEWORT = new Set("und oder bzw sowie beziehungsweise als wie noch bis statt anstatt sondern ebenso aber".split(" "));
const PRAEPOSITION = new Set("auf aus bei durch für gegen gegenüber in im mit nach ohne über um unter vom von vor zu zum zur zwischen".split(" "));
const ADVERBTEIL = /^(?:Da|Dar|Dem|Durch|Hier|Hin|Her|Wo|Wor|War|Vor|Mit|So|Über|Gegen|Hinter|Neben|Zu|Auf|An|Ab|Aus|Nach|Um|Unter)$/u;
// Nach „ - “ stehen diese Wörter für sich: Gedankenstrich, kein Umbruch. Er bleibt stehen
// und beendet den Auszug als unklare Stelle.
const EIGENWORT = new Set("auch nur etwa insbesondere also darunter ob wenn weil sogar nicht sind wird werden wurde wurden".split(" "));
function umbruch(ganz, links, luecke, ziffer, rechts) {
  if (BINDEWORT.has(rechts) || (PRAEPOSITION.has(rechts) && /^\p{Lu}/u.test(links) && !ADVERBTEIL.test(links))) return ziffer ? ganz : `${links}- `;
  return luecke && EIGENWORT.has(rechts) ? ganz : links;
}

function drucksache(url) {
  const m = URL_MUSTER.exec(String(url || ""));
  return m && m[1] === m[3] && m[4].startsWith(m[2].slice(0, 3)) ? `${m[1]}/${Number(m[4])}` : null;
}

function datumslang(tag) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/u.exec(String(tag || ""));
  return m && MONATE[Number(m[2]) - 1] ? `${Number(m[3])}. ${MONATE[Number(m[2]) - 1]} ${m[1]}` : null;
}

// Nur Satz- und Seitenumbruch des PDF: Seitenköpfe, Vorabvermerk, Silbentrennung.
function lesbar(text) {
  return Q.plain(text)
    .replace(/Vorabfassung\s*[-–]\s*wird durch die lektorierte (?:Version|Fassung) ersetzt\.?/gu, " ")
    .replace(/Drucksache\s+[\d ]{2,4}\/[\d ]{1,9}–\s*(?:[\dIVXL]+)\s*–\s*Deutscher Bundestag\s*–\s*[\d ]{2,4}\.\s*Wahlperiode/gu, " ")
    .replace(/Deutscher Bundestag\s*–\s*[\d ]{2,4}\.\s*Wahlperiode\s*–\s*(?:[\dIVXL]+)\s*–\s*Drucksache\s+[\d ]{2,4}\/\s?\d{1,5}/gu, " ")
    // Fußnote der ersten Seite einer Regierungsantwort; sie steht mitten im laufenden Satz.
    .replace(/Die Antwort wurde namens der Bundesregierung mit Schreiben .{5,200}? übermittelt\.\s*Die Drucksache enthält zusätzlich.{0,40}?den Fragetext\./gsu, " ")
    .replace(/\s+/gu, " ")
    .replace(/(\p{L}*\p{Ll})( ?)- (\d{1,2} )?(?=(\p{Ll}+))/gu, umbruch)
    .replace(/([\p{L}\d]) - (?=(?:und|oder|bzw|sowie|beziehungsweise)\b)/gu, "$1- ")
    .replace(/(\p{L}) ?- (?=\p{Lu})/gu, "$1-")
    .trim();
}

const UNSAUBER = /\p{L} - \p{L}|\bwww\b|https?:|(?:(?<!\p{L})\p{L} ){4,}|\uFFFD/u;
const OFFENES_ENDE = /(?:^|[\s(„])(?:vgl|sog|ggf|max|mind|einschl|insb|bspw|inkl|exkl|lfd|Drs|BT-Drs|Az|Tz|Rn|Kap|Ziff|Buchst)\.$/u;
const zahl = (text, muster) => (text.match(muster) || []).length;

// Zusammenhängende ganze Sätze ab dem Anfang des Abschnitts. Ein unlesbarer oder
// abgebrochener Satz beendet den Auszug; nichts wird übersprungen oder ergänzt.
function auszug(text, max) {
  let grenze = Math.min(max, text.length);
  while (grenze >= 60) {
    const teil = Q.satzpraefix(text, grenze);
    if (!teil || teil.length < 60) return "";
    const stoerung = UNSAUBER.exec(teil);
    if (stoerung) { grenze = Math.min(stoerung.index, teil.length - 1); continue; }
    if (OFFENES_ENDE.test(teil) || zahl(teil, /\(/gu) !== zahl(teil, /\)/gu)
      || zahl(teil, /„/gu) !== zahl(teil, /[“”]/gu)) { grenze = teil.length - 1; continue; }
    return teil.trim();
  }
  return "";
}

// Fundstelle des Titels unabhängig von Umbruch, Bindestrich und Satzzeichen.
function nachTitel(text, titel) {
  const zeichen = [], stellen = [];
  for (let i = 0; i < text.length; i++) if (/[\p{L}\p{N}]/u.test(text[i])) { zeichen.push(text[i].toLowerCase()); stellen.push(i); }
  const gesucht = (String(titel || "").toLowerCase().match(/[\p{L}\p{N}]/gu) || []).join("");
  const fund = gesucht.length >= 8 ? zeichen.join("").indexOf(gesucht) : -1;
  if (fund < 0) return null;
  return { start: stellen[fund], rest: text.slice(stellen[fund + gesucht.length - 1] + 1).replace(/^[\s.)“”"»–-]+/u, "") };
}

const zwischen = (text, von, bis) => {
  const start = von.exec(text);
  if (!start) return null;
  const rest = text.slice(start.index + start[0].length);
  const ende = bis?.exec(rest);
  return { text: (ende ? rest.slice(0, ende.index) : rest).trim(), vollstaendig: Boolean(ende) };
};
const absatz = (einleitung, text, max) => {
  const teil = auszug(text || "", max);
  return teil ? `${einleitung} ${teil}` : "";
};

// Ab der ersten Frage wechseln in Regierungsantworten Frage und Antwort den Sprecher.
const NUMMER = n => `(?<![\\p{L}\\p{N}]) ?${n} ?\\.(?!\\d|\\s*(?:${MONATE.join("|")}|Quartal|Halbjahr|Lesung|Senat|Ausschuss)\\b)\\s*`;
// Eine nicht gesperrt gesetzte Regierungsüberschrift beendet den Text der Fragesteller ebenfalls.
const FRAGETEIL = new RegExp(`${NUMMER(1)}|Vorbemerkung der Bundesregierung:? (?=\\p{Lu})|\\?|Wir fragen die Bundesregierung|(?<!\\p{L})(?:Frage|Fragen|Zu Frage|Zu den Fragen) 1\\b`, "u");
const vorFragen = text => { const i = (text || "").search(FRAGETEIL); return i < 0 ? text || "" : text.slice(0, i); };

function ersteFrage(text) {
  const m = /Wir fragen die Bundesregierung:?\s*1\.\s+([^?]{20,700}\?|[^?]{20,700}\([^()]*\)\s*\?)/u.exec(text);
  if (!m) return "";
  // Bearbeitungshinweise in Klammern („bitte nach Geschlecht …“) gehören nicht zur Frage.
  const frage = m[1].replace(/\s*\(bitte [^()]*\)/giu, "").replace(/\s+\?$/u, "?").trim();
  // Endet Frage 1 ohne Fragezeichen, reicht der Fund in Frage 2 hinein.
  return frage.length <= 420 && !new RegExp(NUMMER(2), "u").test(frage) && !UNSAUBER.test(frage) && zahl(frage, /\(/gu) === zahl(frage, /\)/gu)
    ? `Erste Frage an die Bundesregierung: ${frage}` : "";
}

// Nur der förmliche Beschlussteil mit nummerierter Liste, bis Semikolon oder Punkt 2. Unterpunkte
// oder ein im Auszug abgeschnittener Punkt ergeben keine Forderung.
const FORDERUNG = new RegExp("(?<![„“”\"»«‚‘] ?)Der (?:Deutsche )?Bundestag fordert die Bundesregierung"
  + "(?: im Rahmen der (?:zur Verfügung stehenden|verfügbaren|vorhandenen) Haushaltsmittel)? auf,?:? ?1 ?\\. "
  + `([^;]{30,320}?)(?:;|(?<=[.,] |[ ,.]und |[ ,.]sowie )${NUMMER(2)})`, "u");
function ersteForderung(text) {
  // Nach dem Beschlussteil zitieren Anträge oft fremde Forderungen. „Begründung der Verbände“
  // ist keine Überschrift, „Begründung Die …“ schon.
  const beschluss = text.split(/Berlin, den |(?<!\p{L})Begründung(?! \p{Ll}|\p{L})/u)[0];
  const fund = FORDERUNG.exec(beschluss), davor = fund ? beschluss.slice(0, fund.index) : "";
  // Ein noch offenes Anführungszeichen davor: Die Formel gehört zu einem Zitat.
  if (!fund || zahl(davor, /„/gu) > zahl(davor, /[“”]/gu)) return "";
  const punkt = fund[1].trim().replace(/[.,]?(?: und| sowie)?$/u, "");
  // „der 1. und 2. Stufe“, „Satz 1, 2. Halbsatz“ oder „Buchstabe a, 2. Alternative“: Die Zahl
  // gehört zum Satz, nicht zur Liste.
  if (!punkt || UNSAUBER.test(punkt) || /(?:\d\.?|(?<!\p{L})\p{L})$/u.test(punkt) || /(?<!\p{L})[a-z]\)|[:,;] ?[–•]|:$/u.test(punkt) || zahl(punkt, /\(/gu) !== zahl(punkt, /\)/gu)
    || zahl(punkt, /„/gu) !== zahl(punkt, /[“”]/gu)) return "";
  return `Erste Forderung an die Bundesregierung: ${punkt}.`;
}

const ARTEN = {
  "Kleine Anfrage": anfrage, "Große Anfrage": anfrage,
  Antwort: text => {
    const regierung = zwischen(text, REGIERUNG, null);
    const teil = regierung && absatz("Die Bundesregierung schreibt:", vorFragen(regierung.text), 700);
    if (teil) return [teil];
    const frage = zwischen(text, FRAGESTELLER, REGIERUNG);
    return [absatz("Vorbemerkung der Fragesteller:", vorFragen(frage?.text), 700)];
  },
  Antrag: text => {
    const befund = zwischen(text, /Der (?:Deutsche )?Bundestag wolle beschließen:\s*(?:I\.\s*)?(?:Der (?:Deutsche )?Bundestag stellt fest:)?/u,
      /\bII\.\s|Der (?:Deutsche )?Bundestag fordert/u);
    const gefordert = ersteForderung(text);
    return [absatz("Im Antrag heißt es:", befund?.text, 600), gefordert];
  },
  Gesetzentwurf: text => [
    absatz("Problem und Ziel laut Entwurf:", zwischen(text, /\bA\.\s+Problem(?: und Ziel)?\s/u, /\bB\.\s+Lösung/u)?.text, 600),
    absatz("Lösung laut Entwurf:", zwischen(text, /\bB\.\s+Lösung(?:; Nutzen)?\s/u, /\bC\.\s+Alternativen/u)?.text, 500)
  ],
  "Beschlussempfehlung und Bericht": text => {
    const problem = zwischen(text, /\bA\.\s+Problem(?: und Ziel)?\s/u, /\bB\.\s+Lösung|\bZu Buchstabe b\b/u)?.text || "";
    const mehrere = /^Zu Buchstabe a\b/u.test(problem);
    const loesung = zwischen(text, /\bB\.\s+Lösung\s/u, /\bC\.\s+Alternativen/u);
    // Das Votum ist die Empfehlung des Ausschusses, noch kein Beschluss des Bundestags.
    // Bei mehreren Vorlagen in einem Dokument wäre die Zuordnung nicht eindeutig.
    const votum = !mehrere && loesung?.vollstaendig
      && /(?:Einstimmige |Unveränderte )?(?:Annahme|Ablehnung)\s[^.;:]{0,160}\b(?:mit den Stimmen|einstimmig)\b[^.;:]{0,300}\./u.exec(loesung.text)?.[0];
    return [votum && !UNSAUBER.test(votum) ? `Empfehlung des Ausschusses an den Bundestag: ${votum}` : "",
      absatz(mehrere ? "Worum es in der ersten von mehreren Vorlagen geht:" : "Worum es geht:", problem.replace(/^Zu Buchstabe a\s+/u, ""), 600)];
  }
};

function anfrage(text, titel) {
  const fund = nachTitel(text, titel);
  if (!fund) return [];
  const rest = fund.rest.replace(new RegExp(`^${FRAGESTELLER.source}`, "u"), "").trim();
  return [absatz("Die Fragesteller schreiben:", vorFragen(rest), 700), ersteFrage(rest)];
}

function urheberschaft(felder) {
  // DIP setzt `einbringer` bei Bundestagsdrucksachen durchweg auf false; Urheber bleiben sie trotzdem.
  const alle = felder.urheber || [], einbringer = alle.filter(u => u.einbringer === true);
  const namen = (einbringer.length ? einbringer : alle).map(u => u.titel || u.bezeichnung).filter(Boolean);
  const genitiv = namen.map(n => /^(?:Fraktion|Gruppe) /u.test(n) ? `der ${n}` : n === "Bundesregierung" ? "der Bundesregierung" : null);
  if (namen.length && genitiv.every(Boolean)) return { genitiv: ` ${genitiv.join(" und ")}`, zusatz: "" };
  return { genitiv: "", zusatz: namen.length === 1 && /ausschuss(?!\p{L})/iu.test(namen[0]) ? `, ${namen[0]}` : "" };
}

function name(value) {
  return String(value || "").normalize("NFC").replace(/(?<!\p{L})(?:Prof|Dr|Dres|Dipl(?:-\p{L}+)?|h|c|med|jur|phil)\.\s*/gu, "")
    .replace(/\s+/gu, " ").trim().toLocaleLowerCase("de");
}

// Namentlich genannte Abgeordnete zwischen Dokumentart und Titel, nicht in zitierten Vorlagen.
// Nur der volle Name zählt; „weiterer Abgeordneter“ belegt niemanden. Gemeinsame Vorlagen
// mehrerer Fraktionen tragen mehrere Listen.
const UNTERZEICHNET = /^Deutscher Bundestag Drucksache [\d ]{1,4}\/[\d ]{1,8}? \d{2}\. ?Wahlperiode \d{2}\. ?\d{2}\. ?\d{4} (?:Kleine Anfrage|Große Anfrage|Antrag|Gesetzentwurf) der Abgeordneten /u;
function mitgezeichnet(inhalt, profile, titel) {
  const kopf = inhalt.slice(0, nachTitel(inhalt, titel)?.start ?? 0);
  // Steht eine zweite Vorlage im Abschnitt, wurde der Titel erst im Fließtext gefunden. Weitere
  // Namenslisten eines echten Kopfes schließen mit „sowie“, „und“ oder Komma an.
  if (!UNTERZEICHNET.test(kopf) || /(?<!(?:sowie|und|,) )(?:der|des|von|dem|den) Abgeordneten /u.test(kopf.replace(UNTERZEICHNET, ""))
    || zahl(kopf, /(?:[Aa]nfragen?|[Aa]ntr[aä]ge?s?|[Gg]esetzentw[uü]rfe?s?) (?:der|von) /gu) !== 1) return false;
  const listen = [...kopf.matchAll(/der Abgeordneten (.+?)(?= und der (?:Fraktion|Gruppe)(?!\p{L})| sowie der Abgeordneten |,? (?:und )?weiterer Abgeordneter|$)/gu)];
  const genannt = new Set(listen.flatMap(m => m[1].split(/,| und /u)).map(name).filter(Boolean));
  const eigene = [profile?.fullName, profile?.name, ...(Array.isArray(profile?.nameVariants) ? profile.nameVariants : [])]
    .map(name).filter(n => /^\S+\s+\S/u.test(n));
  return eigene.some(n => genannt.has(n));
}

const EIGEN = { "Kleine Anfrage": "diese Kleine Anfrage", "Große Anfrage": "diese Große Anfrage",
  Antrag: "diesen Antrag", Gesetzentwurf: "diesen Gesetzentwurf" };

// Der gespeicherte amtliche Stand gehört nur dann zur Karte, wenn dieselbe Anfrage
// darin als Verfahrensschritt steht. Ohne Lesetag erscheint er nicht.
function antwortstand(staende, url) {
  const treffer = (Array.isArray(staende) ? staende : []).filter(s => ["Noch nicht beantwortet", "Beantwortet"].includes(s?.stand)
    && Array.isArray(s.schritte) && s.schritte.some(x => x?.originalUrl === url));
  const tag = treffer.length === 1 && Number.isFinite(Date.parse(treffer[0].gelesenAm || ""))
    ? datumslang(require("./briefing-frische").berlinTagKey(new Date(treffer[0].gelesenAm))) : null;
  return tag ? ` Stand im Bundestag am ${tag}: ${treffer[0].stand === "Beantwortet" ? "beantwortet" : "noch nicht beantwortet"}.` : "";
}

/** Kartentext einer Drucksache oder null. `text` ist der amtliche Originalauszug. */
function lies({ dokument, text, profile = null, staende = null }) {
  const felder = Dip.lese(dokument), nummer = drucksache(dokument?.url);
  const baue = felder && nummer && Object.hasOwn(ARTEN, felder.dokumenttyp || "") ? ARTEN[felder.dokumenttyp] : null;
  const datum = datumslang(felder?.datum);
  if (!baue || !datum) return null;
  const inhalt = lesbar(text);
  // Der Auszug muss dieses Dokument sein: Nummer im Dokumentkopf und in der Adresse.
  const kopf = /^Deutscher Bundestag Drucksache ([\d ]{1,4})\/([\d ]{1,8}?)(?= \d{2}\. ?Wahlperiode)/u.exec(inhalt);
  if (!kopf || `${kopf[1]}/${kopf[2]}`.replace(/ /gu, "") !== nummer) return null;
  const absaetze = baue(inhalt, felder.originaltitel).filter(Boolean);
  const quelle = { titel: felder.originaltitel, auszug: inhalt, url: dokument.url };
  if (!absaetze.length || !absaetze.every(a => require("./briefing-sachbelege").kritischerLageAbsatzBelegt(a, quelle))) return null;
  const { genitiv, zusatz } = urheberschaft(felder);
  const istAnfrage = /Anfrage$/u.test(felder.dokumenttyp);
  // Der Auszug endet oft vor den Einzelantworten. Das wird gesagt, nicht überspielt.
  const ohneAntwort = felder.dokumenttyp === "Antwort" && !absaetze[0].startsWith("Die Bundesregierung schreibt:");
  return { absaetze: [`${felder.dokumenttyp}${genitiv} vom ${datum} (Drucksache ${nummer})${zusatz}.${istAnfrage ? antwortstand(staende, dokument.url) : ""}`,
    ...absaetze, ...(ohneAntwort ? ["Die Antworten im Einzelnen stehen im verlinkten Dokument."] : [])],
  eigen: EIGEN[felder.dokumenttyp] && mitgezeichnet(inhalt, profile, felder.originaltitel) ? `Sie haben ${EIGEN[felder.dokumenttyp]} mitgezeichnet.` : "" };
}

const lesbareArt = dokument => Object.hasOwn(ARTEN, Dip.lese(dokument)?.dokumenttyp || "");

module.exports = { lies, lesbareArt, lesbar, drucksache, mitgezeichnet, nachTitel, FRAGESTELLER, REGIERUNG, FRAGETEIL, UNSAUBER };
