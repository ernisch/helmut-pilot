"use strict";

// Welche nicht belegten Jahreszahlen eine Frage der Kleinen Anfrage nennen darf. Positivprinzip:
// Nur einfache Mengen- und Verlaufsfragen dürfen vergangene, nur Planungsfragen künftige Jahre nennen, und nur,
// wenn jedes übrige Wort bekannt und unverfänglich ist. So kann keine Frage ein erfundenes Ereignis, einen
// Beschluss oder eine Zusage mit einer Jahreszahl voraussetzen. Im Zweifel bleibt die Jahreszahl belegpflichtig.
const { saetze } = require("./quellen-auszug");

const liste = text => new Set(text.split(/\s+/u).filter(Boolean));
const JAHR = "(?:19|20)\\d\\d(?:/\\d\\d(?:\\d\\d)?)?";
const MONAT = "(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember)";
// Stichtag, „in den letzten 5 Jahren“ und Zeiträume mit Jahreszahl. Ein Jahr ohne Einleitung zählt nicht
// vor einem Hauptwort: „der 2019 Bäume“ ist eine Menge.
const STICHTAG = new RegExp(`(?<!\\p{L})(?:jeweils )?zum (?:Stichtag )?(?:\\d{1,2}\\. ?${MONAT} |\\d{1,2}\\.\\d{1,2}\\.)((?:19|20)\\d\\d)(?!\\d)`, "gu");
const RUECKBLICK = /(?<!\p{L})in den (?:letzten|vergangenen) \d{1,2} (?:Jahren|Monaten)(?!\p{L})/gu;
const EINLEITUNG = "(?:(?:jeweils )?(?:(?:bis|seit|ab|zwischen|von)(?: (?:zum|dem|den|Ende|Anfang|Mitte|einschließlich|spätestens))*(?: (?:\\p{L}+j|J)ahr(?:en?)?)?"
  + "|(?:im|in den|in|für das|für die|für|je|des|der) (?:(?:\\p{L}+j|J)ahr(?:e[ns]?|s)?|(?:\\p{Lu}\\p{Ll}*h|H)aushalts?)|für|in))";
const REIHE = `${JAHR}(?:(?:, | und | oder | sowie | bis |[-–/])${JAHR})*(?![\\d\\p{L}])`;
const ZEITRAUM = new RegExp(`(?<!\\p{L})${EINLEITUNG} ${REIHE}|(?<![\\d\\p{L}.,/])(?:jeweils )?${REIHE}(?! \\p{Lu})`, "gu");

const NACH = /(?<!\p{L})nach (?:(?:ihrer )?Kenntnis(?: (?:der (?:Bundes|Landes|Staats)regierung|des Senats))?|(?:Bundesl|L)ändern|Jahren|Bezirken|Geschlecht|Altersgruppen)(?!\p{L})/gu;
const MENGE = /^(?:Wie (?:hoch|oft|häufig|groß) (?=(?:ist|sind|war|waren|lag|lagen|wird|werden|wurde|wurden)(?!\p{L}))|Wie (?:hat|haben|entwickelte|entwickelten) sich |\(?Bitte )/u;
// Das Gezählte selbst ist frei, die Antwort kann null sein. „weitere“ setzt schon etwas voraus.
const GEZAEHLT = /^Wie viel(?:e)? (?:(?!weitere|der|die|diese)\p{Ll}+e )*\p{Lu}[\p{L}-]*(?= )/u;
const PLANKOPF = /^(?:Welche[rsnm]? |In welcher Höhe |Plant |Planen |Beabsichtigt )/u;
const PLAN = /(?<!\p{L})(?:[Pp]lant|[Pp]lanen|geplant|vorgesehen|eingeplant|veranschlagt|[Bb]eabsichtigt)(?!\p{L})/u;

const WORTE = liste(`der die das den dem des ein eine einen einer und oder es sich in im am an auf für zur zum pro je jeweils insgesamt
  bundesweit deutschlandweit jährlich durchschnittlich gab gibt ist sind war waren wird werden wurde wurden hat haben lag lagen liegt liegen betrug betrugen beträgt betragen
  entfielen entfallen standen stehen bereit plant planen beabsichtigt ein gestellt beantragt bewilligt genehmigt erteilt abgelehnt bearbeitet eingegangen gemeldet erfasst
  registriert gezählt ausgezahlt gezahlt ausgegeben verausgabt abgerufen aufgewendet bereitgestellt gefördert finanziert geplant vorgesehen eingeplant veranschlagt besetzt
  unbesetzt offen beschäftigt tätig gebaut errichtet fertiggestellt geschaffen gepflanzt eröffnet geschlossen behandelt versorgt durchgeführt vergeben entwickelt verändert
  gesamten gesamte jährlichen jährliche durchschnittlichen durchschnittliche einzelnen jeweiligen öffentlichen öffentliche ambulanten ambulante stationären stationäre
  aufschlüsseln angeben auflisten darstellen zu bereitzustellen aufzustocken auszubauen einzuplanen erhöhen verdoppeln finanzieren fördern schaffen`);
const SACHEN = liste(`Zahl Zahlen Anzahl Anteil Anteile Höhe Ausgaben Einnahmen Kosten Mittel Mitteln Haushaltsmittel Fördermittel Bundesmittel Landesmittel Investitionen
  Stellen Personalstellen Planstellen Maßnahmen Schritte Bundesregierung Landesregierung Staatsregierung Senat Senats Bund Bundes Land Landes Länder Ländern Bundesländer
  Bundesländern Kommunen Bezirke Bezirken Deutschland Jahr Jahre Jahren Haushalt Bundeshaushalt Landeshaushalt Durchschnitt Fälle Anträge Euro Prozent`);
// Auch wenn das Wort im Beleg steht: Zu einem Ereignis, Beschluss oder Versprechen gehört die belegte Jahreszahl.
const EREIGNIS = /kürz|streich|schließ|abschaff|einführ|erhöh|senk|beend|aufheb|aufhebung|verschärf|einstellung|ankündig|angekündigt|verabschied|änderung|reform|skandal|leck|krise|welle|unfall|unglück|panne|affäre|beschl|gesetz|novelle|verbot|stopp|abbau|ausfall|ausfälle|rücktritt|urteil|zusage|versprech|versprich|verspr|garant|katastroph|anschlag|insolvenz|pleite|streik|einbruch|einbrüche|wegfall|scheiter|scheitern|verlust|schaden|schäden|fehler|versagen|vereinbar|vertrag|abkommen|strategie|ziel|frist|start|gipfel|wahl|angriff|protest|rückgang|rückgäng|einsparung/iu;

function unverfaenglich(text, belegt) {
  const bekannt = wort => SACHEN.has(wort)
    || (!EREIGNIS.test(wort) && wort.length > 3 && belegt.includes(wort.toLocaleLowerCase("de").replace(/(?<=.{4})(?:e[ns]?|[ns])$/u, "")));
  let davor = "", vorletztes = "", frei = false;
  for (const [wort] of text.matchAll(/[\p{L}\d][\p{L}\d-]*/gu)) {
    if (/^\p{Lu}/u.test(wort)) {
      // Ohne Artikel nach „in“, „pro“, „je“ und hinter „Zahl der“ nennt das Wort nur einen Bereich.
      const bereich = ["in", "pro", "je"].includes(davor) || (davor === "der" && /^(?:Zahl|Anzahl|Anteil)$/u.test(vorletztes)) || (frei && ["und", "oder"].includes(davor));
      if (!bekannt(wort) && !(bereich && !EREIGNIS.test(wort))) return false;
      frei = bereich;
    } else if (!WORTE.has(wort) && !/^\d/u.test(wort)) return false;
    vorletztes = davor; davor = wort;
  }
  return true;
}

/** Nimmt erlaubte Jahreszahlen aus einer Frage heraus; alles Übrige bleibt stehen und ist belegpflichtig. */
function ohneZeitraum(frage, belegtext, heute) {
  const belegt = String(belegtext || "").toLocaleLowerCase("de");
  return saetze(frage).flatMap(s => s.split(/(?<=(?:19|20)\d\d\.)\s+(?=\p{Lu})/u)).map(roh => {
    const satz = roh.trim(), bitte = /^\(?Bitte /u.test(satz);
    const gezaehlt = GEZAEHLT.exec(satz), menge = gezaehlt || MENGE.exec(satz), planung = PLAN.test(satz) && (menge || PLANKOPF.test(satz));
    if (!(menge || planung) || !(bitte || /\?[)“”"]*$/u.test(satz))) return roh;
    const jahre = text => [...text.matchAll(/(?:19|20)\d\d/gu)].map(m => Number(m[0]));
    const erlaubt = text => jahre(text).every(j => (menge && j <= heute) || (planung && !bitte && j >= heute));
    const ersetze = (text, immer) => text.replace(STICHTAG, t => immer || (menge && erlaubt(t)) ? " " : t)
      .replace(RUECKBLICK, t => immer || menge ? " " : t).replace(ZEITRAUM, t => immer || erlaubt(t) ? " " : t);
    const kopf = (menge || PLANKOPF.exec(satz))[0];
    // „Plant die Bundesregierung, die Mittel bis 2030 aufzustocken?“ ist der einzige erlaubte Nachsatz.
    let rest = ersetze(satz.slice(kopf.length).replace(NACH, " "), true);
    if (/^(?:Plant|Planen|Beabsichtigt) /u.test(kopf)) rest = rest.replace(",", " ");
    if (/[,;:–—„“"»«()]/u.test(rest.replace(/[?.)“”"\s]+$/u, "")) || !unverfaenglich(rest, belegt)) return roh;
    return ersetze(satz, false);
  }).join(" ");
}

module.exports = { ohneZeitraum };
