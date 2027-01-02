"use strict";

// Liest "N. Änderungs-/Ergänzungsmitteilungen" der Ausschüsse nach dem Positivprinzip: Der ganze Text muss aus Mustern bestehen, die aus den
// aufgezeichneten amtlichen Mitteilungen und Tagesordnungen vom Dezember 2026 stammen. Bleibt etwas übrig, gilt sie als ungeklärte Änderung,
// und die Sitzung hat keinen Termin. Frei sind nur Titel und Namen einer Vorlage vor ihrer Drucksache. Dort hilft allein die Wortliste KEIN_TITEL.
const DATUM = "\\d{1,2}\\. ?(?:[A-Za-zäÄ]+|\\d{1,2}\\.) ?\\d{4}", UHR = "(\\d{1,2})[.:](\\d{2}) Uhr";
const AUSSCHUESSE = ["Auswärtiger Ausschuss", "Finanzausschuss", "Haushaltsausschuss", "Innenausschuss", "Verkehrsausschuss", "Verteidigungsausschuss",
  ...["Arbeit und Soziales", "Bildung, Familie, Senioren, Frauen und Jugend", "die Angelegenheiten der Europäischen Union", "Digitales und Staatsmodernisierung",
    "Forschung, Technologie, Raumfahrt und Technikfolgenabschätzung", "Gesundheit", "Kultur und Medien", "Landwirtschaft, Ernährung und Heimat",
    "Menschenrechte und humanitäre Hilfe", "Recht und Verbraucherschutz", "Tourismus", "Umwelt, Klimaschutz, Naturschutz und nukleare Sicherheit",
    "Wirtschaft und Energie", "Wohnen, Stadtentwicklung, Bauwesen und Kommunen"].map(n => `Ausschuss für ${n}`)];
const FRAKTION = "(?:der )?(?:CDU/CSU|SPD|AfD)|BÜNDNIS 90/DIE GRÜNEN|Die Linke";
const FRAKTIONEN = `der Fraktion(?:en)? (?:${FRAKTION})(?: und (?:${FRAKTION}))?`;
const ORT = "(?:Paul-Löbe-Haus|10557 Berlin, Konrad-Adenauer-Str\\. 1)", SAAL = "Sitzungssaal:? (?:PLH )?(?:E|\\d)\\.\\d{3}";

// Rechte Spalte: Geschäftszimmer, beteiligte Ausschüsse und Votenfrist. Andere Angaben stehen dort nicht.
const RECHTS = new RegExp([...AUSSCHUESSE, "Parlamentarischer Beirat für nachhaltige Entwicklung und Zukunftsfragen", "\\(mb(?: und § 96 GO)?\\)",
  "Federführend:", "Mitberatend:", "Gutachtlich:", `(?:Frist für die Abgabe der Voten|Voten angefordert für den|Votenfrist|Stellungnahmen bis): ${DATUM}(?: ?, ${UHR})?`,
  `Berlin, den ${DATUM}`, "Sekretariat", "Telefon: \\+49 30[ -]+227[ -]+\\d{5}", "E-Mail: [a-z.-]+@bundestag\\.de", "Sitzungssaal"]
  .map(muster => `(?<!\\S)${muster}(?!\\S)`).join("|"), "gu");
const KOPF = new RegExp("^\\d+\\. Wahlperiode (\\d+)\\. (?:Änderungs-/)?Ergänzungsmitteilung Die Tagesordnung der (\\d+)\\. Sitzung des Ausschusses für "
  + `(?:${AUSSCHUESSE.filter(a => a.startsWith("Ausschuss")).map(a => a.slice("Ausschuss für ".length)).join("|")}) am `
  + `(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag), de[mn] ${DATUM}, ${UHR}(?:,? (?:${ORT}|${SAAL}))* `
  + "wird um folgende[nr]? Tagesordnungspunkte? ergänzt(?: und (?:wird )?wie folgt geändert)?: ", "u");
const FUSS = /^[ \t]*\d+\. Wahlperiode(?:[ \t]+Tagesordnung)?[ \t]+Seite[ \t]+\d+[ \t]+von[ \t]+\d+[ \t]*$(?:\n[ \t]*(\d+)\. Sitzung[ \t]*$)?/gmu;
const BEGINN = new RegExp(`^Achtung: Der Sitzungsbeginn wird von ${UHR} auf ${UHR} geändert\\.? `, "u");
const VERSCHIEDENES = / Der bisherige Tagesordnungspunkt (\d+) – Verschiedenes – wird Tagesordnungspunkt (\d+)\.$/u;
const VORLAGE = new RegExp("^(?:Gesetzentwurf der Bundesregierung|Unterrichtung durch die Bundesregierung"
  + `|(?:Gesetzentwurf|Antrag) ${FRAKTIONEN}|(?:Gesetzentwurf|Antrag) der Abgeordneten (?<namen>.{3,200}?),? weiterer Abgeordneter und ${FRAKTIONEN})`
  + " (?<titel>.{3,600}?) (?:BT-)?Drucksachen? \\d{1,2}/\\d{1,7}(?: ?, ?\\d{1,2}/\\d{1,7})*"
  + "(?: Hierzu (?:wurde/wird|wurde|wird) verteilt:(?: \\d{2}\\(\\d+\\)[\\d-]+ (?:Entschließungsantrag|Gutachtliche Stellungnahme))+)?"
  + "(?: Beratung, Abschluss| Beratung, Kenntnisnahme| Beratung| Kenntnisnahme)?$", "u");

// "Der Ausschuss tagt nicht öffentlich." sagt nichts ab, auch mit Bindestrich oder über einen Zeilenumbruch.
const NICHT_OEFFENTLICH = "(?:nicht[-\\u00ad\\s]*)?öffentlich";

// Ein Vermerk, der einem Punkt die Beratung nimmt. Gesucht wird auch über Zeilenumbruch und Silbentrennung hinweg.
const VERMERK = new RegExp(/abgesetzt|abgesagt|entfäll|entfallen|vertagt|gestrichen|verschoben|zurück(?:ge)?(?:stellt|stellen|nommen|zogen)|von\s+der\s+Tagesordnung|(?:nicht|keine)\s+(?:\p{L}+\s+)?(?:beraten|behandelt|aufgerufen|Beratung|statt)|(?<!\p{L})fällt\s+(?:\p{L}+\s+){0,2}aus(?!\p{L})|(?<!\p{L})(?:Absetzung|Vertagung|Verlegung|Verschiebung)(?!\p{L})(?!\s+(?:für|von|der|des|eines|einer)\s+(?!(?:\p{L}+\s+)?(?:TOPs?|Tagesordnungspunkte?s?|Punkte?s?|Sitzung|Beratung|Vorlage|\d)))|(?<!\p{L})(?:verlegt\s+auf|verschieben\s+sich|Folgetag|kein\s+Aufruf|erst\s+ab\s+\d{1,2}(?:[.:h]\d{2})?\s*Uhr)(?!\p{L})/iu.source
  + `|(?<!\\p{L})Ausschuss\\s+tagt(?!\\p{L}|\\s+${NICHT_OEFFENTLICH}\\s*(?:[.!)]|$))`, "iu");
// Im Titel einer Vorlage steht nichts über Sitzung, Zeit oder Ablauf und kein ganzer Satz. Sonst ist er keiner.
const KEIN_TITEL = new RegExp([VERMERK.source, "Ausschuss\\s+tagt|absage|ersetzt|verlegt|vorgezogen|aufgehoben|geändert|berichtigt|korrigiert|neu gefasst|bisherig|stattdessen|erledigt|ausgefallen",
  "Sitzung|Tagesordnung|(?<!\\p{L})(?:TOPs?|Punkte?|Uhr|Beginn|beginnt|Beratung|Termin|Achtung|Hinweis|neue[mnrs]?\\s+(?:Ort|Raum|Saal|Tag|Zeit)|wird|wurde|Drucksachen?)(?!\\p{L})",
  `(?:Mon|Diens|Donners|Frei|Sams|Sonn)tag|Mittwoch|${DATUM}|\\d[.:h]\\d{2}(?!\\d)`, "(?<!\\p{L})(?!(?:Abs|Art|Str|Inc|Frhr)\\.)\\p{L}{3,}\\.(?=\\s|$)"].join("|"), "iu");

const glatt = zeilen => zeilen.join(" ").replace(/(?<!\S)f ü r(?!\S)/gu, "für").replace(/\s+/g, " ").trim();
// Der PDF-Leser trennt die rechte Spalte mit einem Tabulator. Getrennt gelesen bleiben Sätze und Namen über Zeilen hinweg ganz.
function spalten(text) {
  const links = [], rechts = [];
  for (const zeile of text.normalize("NFC").split(/[\n\f]+/)) {
    const [l, ...r] = zeile.split("\t");
    if (l.trim()) links.push(l.trim());
    if (r.join("").trim()) rechts.push(r.join(" ").trim());
  }
  return { links, rechts };
}
// Auch getrennt ("abge- setzt") oder gesperrt ("a b g e s e t z t") geschrieben bleibt ein Wort dasselbe.
const ohneTrennung = s => s.replace(/(\p{L})[-\u00ad] ?(?=\p{Ll})/gu, "$1");
const ohneSperrung = s => s.replace(/(?<!\p{L})(?:\p{L} ){3,}\p{L}(?!\p{L})/gu, w => w.replace(/ /g, ""));
const enthaelt = (muster, s) => [s, ohneTrennung(s), ohneSperrung(s)].some(t => muster.test(t));

/**
 * Nimmt ein Abschnitt der Tagesordnung etwas von der Beratung ("- abgesetzt -")? Dann nennt das Ergebnis die TOP-Nummern und
 * Drucksachen, die in ihm stehen, sonst `null`.
 */
function absetzung(abschnitt) {
  const texte = Object.values(spalten(abschnitt)).map(glatt);
  if (!texte.some(t => enthaelt(VERMERK, t))) return null;
  const punkte = texte.flatMap(t => [...t.matchAll(/(?<!\p{L})(?:(?:Tagesordnungsp|P)unkt(?:en?)?|TOPs?|Ziffern?|Nr\.) (\d+[a-z]?(?: ?(?:,|und|bis|-|–) ?\d+[a-z]?)*)/giu)])
    .flatMap(([, liste]) => [...liste.matchAll(/(\d+)[a-z]?(?: ?(?:bis|-|–) ?(\d+))?/gu)])
    .flatMap(([, von, bis]) => Array.from({ length: Math.min(Math.max((bis || von) - von, 0), 100) + 1 }, (_, i) => String(Number(von) + i)));
  const drucksachen = texte.flatMap(t => [...t.matchAll(/(?<!\d)(\d{1,2}) ?\/ ?(\d{1,7})(?!\d)/gu)]).map(([, wp, nr]) => `${wp}/${Number(nr)}`);
  return { punkte, drucksachen };
}

// Vermerk vor dem ersten TOP zur ganzen Sitzung. Teile, andere Sitzungen, Bedingungen und Saalwechsel zählen nicht.
const ENDE = "(?!\\p{L}|,| (?:die|eine) )";
// Nur der Raum ändert sich: Die Sitzung findet statt, wenn der Satz mit dem neuen Raum endet.
const NEUER_RAUM = " (?:in|auf) (?:(?:den |das )?(?:(?:(?:Sitzungs)?[Ss]aal|Sitzungsraum|[Rr]aum) )?(?:PLH )?(?:E|\\d)\\.\\d{3}(?: im Paul-Löbe-Haus)?"
  + "|das Paul-Löbe-Haus)(?:[.!]|$)";
const FAELLT = "(?:entfällt|fällt (?:(?:heute|leider) )?aus|findet (?:leider )?nicht statt|(?:wird|ist|wurde) (?:(?:heute|leider) )?abgesagt"
  + "|wird (?:(?:von \\d{1,2}(?:[.:]\\d{2})? Uhr )?auf (?:(?![Ss]aal|[Rr]aum|[Hh]aus)(?:[^.!]|(?<=\\d)\\.)){0,60}? )?(?:verschoben|verlegt)(?!" + NEUER_RAUM + "))";
// Steht ein solcher Vermerk allein in seiner Zeile, gilt er der ganzen Sitzung. Bricht dort nur ein Satz um oder
// steht davor ein Tagesordnungspunkt, gilt er nicht.
const STEMPEL = /^[–—\-(* ]*(?:(?:Sitzung|SITZUNG|Anhörung|ANHÖRUNG) (?:entfällt|ENTFÄLLT)|ENTFÄLLT)[–—\-)*!. ]*$/u;
const stehtAllein = (zeilen, i) => (!i || /(?:[.!?:)]|Uhr|\d{4}|Tagesordnung|Mitteilung)$/u.test(zeilen[i - 1])
  && !/Tagesordnungspunkt|(?<!\p{L})(?:TOPs?|Punkte?)(?!\p{L})/u.test(zeilen[i - 1])) && !/^\p{Ll}/u.test(zeilen[i + 1] || "");
// `uhr` ist der Beginn laut Kopf ("10:30"). Ein Satz, der genau auf ihn verschiebt, widerspricht ihm nicht.
function sitzungFaellt(kopf, nummer, uhr) {
  // Mit der eigenen Sitzungsnummer dürfen Ausschuss und Termin dazwischenstehen.
  const eigene = `Die ${Number(nummer)}\\. Sitzung (?:(?!statt|Anmeldung|Teil|Anhörung|punkt|TOP)(?:[^.!]|(?<=\\d)\\.)){0,160}?`;
  const [stunde, minute] = String(uhr || "").split(":");
  const schonImKopf = minute ? `(?!(?:von \\d{1,2}(?:[.:]\\d{2})? Uhr )?auf 0?${Number(stunde)}${minute === "00" ? "(?:[.:]00)?" : `[.:]${minute}`} Uhr (?:verschoben|verlegt)(?:[.!]|$))` : "";
  const faellt = FAELLT.replace("|wird ", () => `|wird ${schonImKopf}`);
  const satz = new RegExp(`(?<!\\p{L})(?:(?:Die Sitzung (?:des Ausschusses )?|${eigene}(?<= ))${faellt}${ENDE}|Der Ausschuss tagt (?:erst|nicht(?![-\\u00ad\\s]*öffentlich))(?!\\p{L}))`, "u");
  return Object.values(spalten(kopf)).some(zeilen => enthaelt(satz, glatt(zeilen))
    || zeilen.some((z, i) => /^[–—\-(* ]*abgesagt[–—\-)*! ]*$/iu.test(ohneSperrung(z))
      || STEMPEL.test(ohneSperrung(z)) && stehtAllein(zeilen, i)));
}

function vorlagen(block) {
  if (!/^a\) /u.test(block)) return [block];
  const teile = [];
  let rest = block;
  for (let i = 0; rest; i++) {
    const weiter = rest.indexOf(` ${String.fromCharCode(98 + i)}) `);
    teile.push((weiter < 0 ? rest : rest.slice(0, weiter)).slice(3));
    rest = weiter < 0 ? "" : rest.slice(weiter + 1);
  }
  return teile;
}
function vorlageBelegt(text) {
  const m = VORLAGE.exec(text);
  return Boolean(m) && ![m.groups.namen, m.groups.titel].some(frei => frei && enthaelt(KEIN_TITEL, frei));
}

/**
 * Liest eine Mitteilung vollständig. Ergebnis ist `null`, sobald etwas unerklärt bleibt, sonst ihre Nummer und,
 * nur beim ausdrücklichen Satz zum neuen Beginn, der bisherige Beginn als [Stunde, Minute].
 */
function lies(text) {
  const fusszeilen = [];
  const { links, rechts } = spalten(text.replace(FUSS, (_, sitzung) => { if (sitzung) fusszeilen.push(sitzung); return ""; }));
  if (glatt(rechts).replace(RECHTS, "").trim()) return null;
  if (/^(?:(?:Amtierender?|Stellvertretender?) )?Vorsitzender?$/u.test(links.at(-1)) && /^[\p{L}. -]{3,60}, MdB$/u.test(links.at(-2) || "")
    && !enthaelt(KEIN_TITEL, links.at(-2))) links.splice(-2);
  let rest = glatt(links);
  const kopf = KOPF.exec(rest);
  if (!kopf || fusszeilen.some(sitzung => sitzung !== kopf[2])) return null;
  rest = rest.slice(kopf[0].length);
  const beginn = BEGINN.exec(rest);
  rest = rest.slice(beginn?.[0].length || 0);
  const umnummeriert = VERSCHIEDENES.exec(rest);
  if (umnummeriert) rest = rest.slice(0, umnummeriert.index);
  const [davor, ...teile] = ` ${rest}`.split(/ Tagesordnungspunkt (\d+)(?: - (?:nicht ?)?öffentlich -)?(?= |$)/u);
  const nummern = teile.filter((_, i) => i % 2 === 0).map(Number), bloecke = teile.filter((_, i) => i % 2);
  if (davor.trim() || !nummern.length || nummern.some((n, i) => i && n !== nummern[i - 1] + 1)
    || umnummeriert && (Number(umnummeriert[1]) !== nummern[0] || Number(umnummeriert[2]) !== nummern.at(-1) + 1)
    || !bloecke.every(b => vorlagen(b.trim()).every(vorlageBelegt))) return null;
  const uhr = (m, i) => `${Number(m[i])}:${m[i + 1]}`;
  if (beginn && (uhr(beginn, 3) !== uhr(kopf, 3) || uhr(beginn, 1) === uhr(kopf, 3))) return null;
  return { nummer: Number(kopf[1]), vorher: beginn ? [beginn[1], beginn[2]] : null };
}
module.exports = { lies, absetzung, sitzungFaellt };
