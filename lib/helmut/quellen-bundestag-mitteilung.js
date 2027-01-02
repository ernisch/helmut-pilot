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

// Vermerk vor dem ersten TOP zur ganzen Sitzung. Teile, andere Sitzungen, Bedingungen und Verneinungen zählen nicht.
const ENDE = "(?!\\p{L}|,| (?:die|eine) | (?:nicht|Nicht|NICHT)(?!\\p{L}))";
const FAELLT = "(?:entfällt|fällt (?:(?:heute|leider) )?aus|findet (?:leider )?nicht statt|(?:wird|ist|wurde) (?:(?:heute|leider) )?abgesagt)";

// Änderung der Sitzung: Jedes dieser Wörter nimmt den Termin, ohne eine Absage zu behaupten. Er bleibt nur, wenn es allein um den
// Raum geht oder genau die Kopfzeit genannt ist und danach keine andere Uhrzeit und kein anderer Tag folgt.
const WANDEL = /(?<!\p{L})(?:(?:vor)?(?:verschoben|verlegt)|vorgezogen|verschieb(?:t|en) sich|(?:Termin|Sitzungs)(?:verschiebung|verlegung|änderung)|(?:beginnt|Beginn(?: ist)?) (?:jetzt|nun)|neue[rn]? (?:Sitzungs)?(?:beginn|termin|tag)|(?:Sitzungs)?beginn(?:(?![.!?] ).){0,60}?geändert)(?!\p{L})/giu;
const RAUM = "(?:in|auf) (?:(?:den |das )?(?:(?:(?:Sitzungs)?[Ss]aal|Sitzungsraum|[Rr]aum) )?(?:PLH )?(?:E|\\d)\\.\\d{3}(?: im Paul-Löbe-Haus)?|das Paul-Löbe-Haus)";
// Ein Wandel, der nur einen Tagesordnungspunkt oder eine andere Sitzungsnummer betrifft.
const NUR_PUNKT = /(?<!\p{L})(?:TOPs?|Tagesordnungspunkte?s?|Punkte?s?) \d+[a-z]?(?:(?!Sitzung|Ausschuss)[^.!?]){0,60}$/u;
const SITZUNG_NR = /(\d+)\. Sitzung(?:(?!Sitzung|\p{L}{3}[.!?] )[^!?]){0,120}$/u;
const WOCHENTAG = "(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag)";
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const BERLIN = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "long", day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" });

// Nennt der Text eine andere Uhrzeit oder einen anderen Tag als den Beginn laut Kopf?
function andererZeitpunkt(text, k) {
  return [...text.matchAll(/(?<![\d.:])(?:(\d{1,2})(?:[.:](\d{2}))? ?Uhr|(\d{1,2}):(\d{2}))/gu)].some(m => `${Number(m[1] ?? m[3])}:${m[2] || m[4] || "00"}` !== `${Number(k.hour)}:${k.minute}`)
    || [...text.matchAll(new RegExp(`(?<!\\d)(\\d{1,2})\\. ?(${MONATE.join("|")}|\\d{1,2}\\.)`, "gu"))]
      .some(([, tag, monat]) => Number(tag) !== Number(k.day) || (parseInt(monat, 10) || MONATE.indexOf(monat) + 1) !== Number(k.month))
    || [...text.matchAll(new RegExp(WOCHENTAG, "gu"))].some(([tag]) => tag !== k.weekday)
    || /(?<!\p{L})(?:morgen|übermorgen|nächsten? Woche)(?!\p{L})/iu.test(text);
}
/**
 * Ändert der Text Tag oder Uhrzeit der Sitzung, oder lässt er das offen? `beginn` ist der Beginn laut Kopf oder Liste.
 * In der Terminliste steht kein Satz, dort darf das Subjekt fehlen.
 */
function terminWandel(text, nummer, beginn, liste = false) {
  const k = beginn ? Object.fromEntries(BERLIN.formatToParts(new Date(beginn)).map(p => [p.type, p.value])) : {};
  const uhr = `0?${Number(k.hour)}${k.minute === "00" ? "(?:[.:]00)?" : `[.:]${k.minute}`} Uhr`;
  const subjekt = `(?:Die (?:${Number(nummer)}\\. )?Sitzung|Der (?:Sitzungs)?[Bb]eginn(?: der Sitzung)?) (?:wird|wurde|ist) `;
  const zeit = `(?:von \\d{1,2}(?:[.:]\\d{2})? Uhr )?auf ${uhr}`, wort = "(?:verschoben|verlegt)";
  const harmlos = [...text.matchAll(new RegExp(`(?<!\\p{L})(?:(?:${subjekt})${liste ? "?" : ""}(?:${RAUM} ${wort}|${wort} (?:${RAUM}|${zeit})|${zeit}(?: ${RAUM})? ${wort}(?: ${RAUM})?|${zeit} geändert)`
    + `|(?:Neuer (?:Sitzungs)?[Bb]eginn|Beginn jetzt):? (?:um )?${uhr})(?=[.!]|$)`, "gu"))];
  return [...text.matchAll(WANDEL)].some(m => {
    const davor = text.slice(0, m.index), andere = SITZUNG_NR.exec(davor)?.[1];
    if (/(?<!\p{L})nicht $/iu.test(davor) || NUR_PUNKT.test(davor) || andere && andere !== String(Number(nummer))) return false;
    const h = harmlos.find(h => h.index <= m.index && m.index < h.index + h[0].length);
    return !h || andererZeitpunkt(text.slice(h.index + h[0].length), k);
  });
}

// Eine Absage allein in ihrer Zeile. Mit Subjekt darf davor kein offener Satz, kein Tagesordnungspunkt und keine andere Sitzung
// stehen. Ohne Subjekt ("ENTFÄLLT") zählt sie nur nach einer Zeile des Kopfes, die nichts anderes bezeichnet.
const ABGESAGT = "(?:entfällt|entfallen|abgesagt|fällt aus|findet nicht statt)";
const RAND = "[–—\\-(* ]*", SCHLUSS = "[–—\\-)*!. ]*";
const MIT_SUBJEKT = new RegExp(`^${RAND}(?:Die )?(?:Sitzung|(?:öffentliche )?Anhörung):?(?: (?:ist|muss|wird|wurde))? ${ABGESAGT}${SCHLUSS}$`, "iu");
const OHNE_SUBJEKT = new RegExp(`^${RAND}(?:entfällt|entfallen|abgesagt)${SCHLUSS}$`, "iu");
const KOPFZEILE = new RegExp(`(?:^Mitteilung|Tagesordnung|ausschuss|^Ausschuss für .+)$|^Sitzungssaal|^Berlin, den |^(?:am )?${WOCHENTAG}, .*Uhr$`, "u");
function stempel(zeilen, i, nummer) {
  const zeile = ohneSperrung(zeilen[i]), davor = zeilen[i - 1] || "", danach = zeilen[i + 1] || "";
  if (/^(?:\p{Ll}|(?:NICHT|Nicht)(?!\p{L}))/u.test(danach)) return false;
  if (OHNE_SUBJEKT.test(zeile)) return (!i || KOPFZEILE.test(davor)) && !/^(?:Der|Die|Das)(?!\p{L})/u.test(danach);
  const andere = /(\d+)\. Sitzung/u.exec(davor)?.[1];
  return MIT_SUBJEKT.test(zeile) && !/(?:(?<!\p{L})(?:der|die|das|des|zur|zum|gemeinsame|öffentliche[nr]?)|[,-])$/u.test(davor)
    && !/Tagesordnungspunkt|(?<!\p{L})(?:TOPs?|Punkte?)(?!\p{L})/u.test(davor) && (!andere || andere === String(Number(nummer)));
}
function sitzungFaellt(kopf, nummer, beginn) {
  // Mit der eigenen Sitzungsnummer dürfen Ausschuss und Termin dazwischenstehen.
  const eigene = `Die ${Number(nummer)}\\. Sitzung (?:(?!statt|Anmeldung|Teil|Anhörung|punkt|TOP)(?:[^.!]|(?<=\\d)\\.)){0,160}?`;
  const satz = new RegExp(`(?<!\\p{L})(?:(?:Die Sitzung (?:des Ausschusses )?|${eigene}(?<= ))${FAELLT}${ENDE}|Der Ausschuss tagt (?:erst|nicht(?![-\\u00ad\\s]*öffentlich(?!\\p{L}| erst)))(?!\\p{L}))`, "u");
  return Object.values(spalten(kopf)).some(zeilen => {
    const text = glatt(zeilen);
    return enthaelt(satz, text) || [text, ohneTrennung(text), ohneSperrung(text)].some(t => terminWandel(t, nummer, beginn))
      || zeilen.some((_, i) => stempel(zeilen, i, nummer));
  });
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
module.exports = { lies, absetzung, sitzungFaellt, terminWandel };
