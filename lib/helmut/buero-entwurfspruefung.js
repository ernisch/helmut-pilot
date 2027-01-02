"use strict";

// Prüft einen fertigen Büroentwurf gegen genau die Belege, die auch die KI gelesen hat: Titel, Auszug und
// Absätze. Zahlen samt Einheit, Daten und wörtliche Zitate ab vier Wörtern müssen dort stehen. Sonstige
// ausgeschriebene Zahlen, Namen und Sachaussagen erkennt diese Prüfung nicht; dafür bleiben der Auftrag an
// die KI und der Mensch zuständig.
const { saetze } = require("./quellen-auszug");
const { ohneZeitraum } = require("./buero-fragezeitraum");

const ZAHLWORT = { zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12 };
const MONATE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const MONAT = `(?:${MONATE.join("|")})(?!\\p{L})`;
const GLIEDERUNG = `[ \\t]*(?:\\*\\*|__)?(?:Frage[ \\t]+)?(\\d{1,2})[.):](?:\\*\\*|__)?[ \\t]+(?!${MONAT})`;
const REDEANWEISUNG = /[ \t]*[([](?:kurze |lange |kleine )?(?:pause|applaus|beifall|geste|betont|lauter|leiser|lächelt|atmet)[^)\]\n]{0,60}[)\]]/giu;

// Gleichwertige Schreibweisen: geschützte Leerzeichen, Gedankenstriche, „10 000“ und „10.000“, „2027/28“ und
// „2027/2028“. „21/4567“ und „2019/1937“ sind keine Jahresspannen und bleiben unberührt.
const schreibweise = text => String(text || "").replace(/\u00ad|\d\uFE0F?\u20E3/gu, "").replace(/\s+/gu, " ")
  .replace(/[‐‑]/gu, "-").replace(/ ?[‒–—―−] ?| - /gu, "-")
  .replace(/(?<![\d.,])\d{1,3}(?:[. ]\d{3})+(?![\d])/gu, zahl => zahl.replace(/[. ]/gu, ""))
  .replace(/(?<!\d)((?:19|20)\d\d)([/-])(\d\d)(?![\d-])/gu, (ganz, jahr, strich, kurz) =>
    (Number(jahr) + 1) % 100 === Number(kurz) ? `${jahr}${strich}${Number(jahr) + 1}` : ganz);
const wortlaut = text => schreibweise(String(text || "").normalize("NFKC")).toLocaleLowerCase("de").replace(/[‘’‚‛`´]/gu, "'").trim();

const GROESSE = [[/^(?:tsd|tausend)/iu, 1e3], [/^mi(?:o(?!\p{L})|llion)/iu, 1e6], [/^(?:mrd|milliarde)/iu, 1e9], [/^billion/iu, 1e12]];
const EINHEIT = [["prozent", /^(?:%|prozent(?!punkt)|v\. ?h\.)/iu], ["prozentpunkt", /^prozentpunkt/iu], ["euro", /^(?:€|euro|eur(?!\p{L}))/iu],
  ["dollar", /^(?:us-dollar|dollar|\$)/iu], ["cent", /^cent(?!\p{L})/iu], ["uhr", /^uhr(?!\p{L})/iu],
  ["jahr", /^(?:jahr(?:e|en|es|s)?(?!\p{L})|jährig)/iu], ["monat", /^(?:monat(?:e|en|s)?(?!\p{L})|monatig)/iu],
  ["woche", /^(?:wochen?(?!\p{L})|wöchig)/iu], ["tag", /^(?:tag(?:e|en|es|s)?(?!\p{L})|tägig)/iu],
  ["stunde", /^stunden?(?!\p{L})/iu], ["minute", /^minuten?(?!\p{L})/iu], ["km", /^(?:kilometern?|km)(?!\p{L})/iu],
  ["hektar", /^hektar(?!\p{L})/iu], ["tonne", /^(?:tonnen?|t)(?!\p{L})/u], ["kg", /^(?:kilogramm|kg)(?!\p{L})/iu],
  ["kwh", /^kwh(?!\p{L})/iu], ["mwh", /^mwh(?!\p{L})/iu], ["gwh", /^gwh(?!\p{L})/iu], ["twh", /^twh(?!\p{L})/iu],
  ["mw", /^(?:megawatt|mw)(?!\p{L})/iu], ["gw", /^(?:gigawatt|gw)(?!\p{L})/iu]];
const PERSONEN = /^(?:Mensch|Person|Bürger|Beschäftigt|Versichert|Kind|Patient|Betroffen|Haushalt)/u;
const ZAHLWOERTER = Object.keys(ZAHLWORT).join("|");
const gerundet = wert => Math.round(wert * 1000) / 1000;

/** Kalendertage und Mengen eines Textes. Ein Tag wird herausgelöst, damit „12.“ nicht „12 Prozent“ belegt. */
function angaben(quelltext, { alleZahlwoerter }) {
  const tage = [];
  const tag = (d, monat, jahr = "") => { tage.push({ tag: `${Number(d)}.${monat}`, jahr: jahr.length === 2 ? `20${jahr}` : jahr }); return " ¤ "; };
  const monat = name => MONATE.indexOf(name.toLocaleLowerCase("de")) + 1;
  const text = schreibweise(quelltext).replace(/Bündnis ?90|(?<!\p{L})B ?90(?=\/)|(?<!\p{L})CO[2₂](?!\d)/giu, "")
    .replace(new RegExp(`(?<!\\d)(\\d{1,2})\\.(?=(?: (?:und|bis|oder) |[-/])\\d{1,2}\\. ?(${MONAT})(?: (\\d{4}))?)`, "giu"), (_, d, m, j) => tag(d, monat(m), j))
    .replace(new RegExp(`(?<!\\d)(\\d{1,2})\\. ?(${MONAT})(?: (\\d{4})(?!\\d))?`, "giu"), (_, d, m, j) => tag(d, monat(m), j))
    .replace(/(?<![\d.])(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])\.(\d{4}|\d{2})?(?!\d)/gu, (_, d, m, j) => tag(d, Number(m), j))
    .replace(/(?<!\d)(\d{4})-(0[1-9]|1[0-2])-(\d{2})(?!\d)/gu, (_, j, m, d) => tag(d, Number(m), j))
    .replace(/(\d)[.:]00(?= Uhr)/gu, "$1")
    // Im Entwurf zählen ausgeschriebene Zahlen nur vor Geld, Anteilen und Größenordnungen.
    .replace(new RegExp(`(?<!\\p{L})(${ZAHLWOERTER})(?!\\p{L})${alleZahlwoerter ? "" : "(?=[ -](?:prozent|euro|tausend|million|milliarde|billion))"}`, "giu"), wort => ZAHLWORT[wort.toLocaleLowerCase("de")])
    .replace(/(?<!\p{L})eine(?=[ -](?:million|milliarde|billion)(?!\p{L}))/giu, "1");
  const mengen = [...text.matchAll(/\d+(?:[.,]\d+)*/gu)].map(m => {
    let rest = text.slice(m.index + m[0].length).replace(/^[ -]/u, "");
    const faktor = GROESSE.find(([muster]) => muster.test(rest))?.[1] || 1;
    if (faktor > 1) rest = rest.replace(/^\p{L}+\.?[ -]?/u, "");
    const davor = /(?:€|EUR|(\$)) ?$/u.exec(text.slice(0, m.index));
    const einheit = EINHEIT.find(([, muster]) => muster.test(rest))?.[0] || (davor ? davor[1] ? "dollar" : "euro" : "");
    // „20.30“ besteht aus mehreren Zahlen; die Tausendertrennung ist hier bereits entfernt.
    const teile = m[0].split(".").map(z => gerundet(Number(z.split(",").slice(0, 2).join(".")) * faktor));
    return { start: m.index, ende: m.index + m[0].length, faktor, einheit, teile,
      jahreszahl: !einheit && faktor === 1 && /^(?:19|20)\d\d$/u.test(m[0]),
      hauptwort: !einheit && (faktor > 1 ? PERSONEN : /^\p{Lu}\p{Ll}/u).test(rest) && /^[ -]/u.test(text.slice(m.index + m[0].length)) };
  });
  // „von 12 auf 15 Prozent“, „2 bis 3 Millionen Euro“: Die erste Zahl teilt Einheit und Größenordnung.
  for (let i = mengen.length - 2; i >= 0; i--) {
    const a = mengen[i], b = mengen[i + 1];
    if (a.einheit || a.jahreszahl || a.hauptwort || a.teile.length > 1 || (!b.einheit && b.faktor === 1)
      || !/^ ?(?:(?:Tausend|Mio\.?|Millionen|Mrd\.?|Milliarden) )?(?:bis(?: zu)?|auf|und|oder|sowie|-|\/|,)(?: (?:rund|etwa|gut|knapp|fast|über|unter))? ?$/iu.test(text.slice(a.ende, b.start))) continue;
    a.einheit = b.einheit;
    if (a.faktor === 1 && b.faktor > 1) a.alternativ = gerundet(a.teile[0] * b.faktor);
  }
  return { tage, mengen };
}

function berlinerTag(wert) {
  const datum = new Date(wert || NaN);
  return Number.isFinite(datum.getTime()) ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin",
    day: "numeric", month: "numeric", year: "numeric" }).format(datum) : "";
}

// Eine Nummer zählt nur als Gliederung, wenn sie eine Folge ab 1 fortsetzt. „31. März“ am Zeilenanfang ist ein Datum.
function ohneGliederung(text) {
  let naechste = 1;
  return text.split("\n").map(zeile => {
    const m = new RegExp(`^${GLIEDERUNG}`, "iu").exec(zeile), nummer = m && Number(m[1]);
    if (!m || (nummer !== 1 && nummer !== naechste)) return zeile;
    naechste = nummer + 1;
    return zeile.slice(m[0].length);
  }).join("\n");
}

const belegstellen = (belege, titel) => [titel, ...belege.flatMap(b => [b.title, b.excerpt, ...(b.absaetze || []).map(a => a.text),
  b.sourceName, berlinerTag(b.publishedAt)])].filter(Boolean);

// Fundstellen ganzer Dokumente („BT-Drs. 21/1234, Antwort auf Frage 7, Seite 9“). Ihre Ziffern belegen keine Menge. Erkannt
// werden auch „(Antwort auf Frage 7 der Bundestagsdrucksache 21/1234)“ und „(BT-Drs. 21/1234, S. 9)“; führt ein Verweis zu
// keinem gelieferten Abschnitt, wird der Entwurf nicht ausgegeben. Ohne Fundstellen in den Belegen bleibt jede Prüfung unverändert.
const stellenAus = belege => belege.flatMap(b => b.absaetze || []).filter(a => a.fundstelle);
const ZIFFERN = "\\d{1,3}[a-z]?(?![\\p{L}\\d/])(?:\\s*(?:,|und|sowie|bis|-|–)\\s*\\d{1,3}[a-z]?(?![\\p{L}\\d/]))*";
const ANTWORT_AUF = "Antwort(?:en)?(?:\\s+der\\s+Bundesregierung)?\\s+(?:auf|zu)\\s+(?:die\\s+|den\\s+|der\\s+)?";
const ORT = `(?:(?:${ANTWORT_AUF})?(?:Fragen?|Forderung(?:en)?)\\s+(?:Nr\\.\\s*|Nummer\\s+)?${ZIFFERN}|(?:Seiten?|S\\.)\\s*\\d{1,4})`;
const VERWEISE = new RegExp(`(?<!\\p{L})(?:${ORT}[,;]?\\s+(?:(?:in|aus|auf|von)\\s+)?(?:der\\s+|die\\s+)?)*(?:BT-Drs\\.|BT-Drucksache|Bundestags-?[Dd]rucksache|Drucksache|Drs\\.)\\s*\\d+/\\d+(?:[,;:]?\\s+\\(?${ORT})*`
  + `|(?<!\\p{L})${ANTWORT_AUF}Fragen?\\s+${ZIFFERN}`, "gu");
const WEITERER_ORT = /^[,;:]?\s*\(?(?:Artikel|§|Begründung|Vorbemerkung|Seiten?|S\.|Fragen?|Antwort|Forderung|Nummer|Nr\.|Ziffer|Abschnitt)(?!\p{L})/u;

/** „1 bis 8 und 16“ und „3 bis 3b“ als einzelne Kennungen. */
function kennungen(liste) {
  const alle = [];
  let bis = false;
  for (const m of liste.matchAll(/(bis|-|–)|(\d{1,3})([a-z]?)/gu)) {
    if (m[1]) { bis = true; continue; }
    const [nr, b] = [Number(m[2]), m[3]], [, vor, vorB] = /^(\d+)([a-z]?)$/u.exec(alle.at(-1) || "") || [];
    if (bis && vor !== undefined) {
      if (b && Number(vor) === nr) for (let c = (vorB || "`").charCodeAt(0) + 1; c < b.charCodeAt(0); c++) alle.push(nr + String.fromCharCode(c));
      else for (let n = Number(vor) + 1; n < nr; n++) alle.push(String(n));
    }
    alle.push(nr + b); bis = false;
  }
  return alle;
}
function ort(text) {
  const wo = new RegExp(`(Antwort[^\\d]{0,60}?)?(Fragen?|Forderung(?:en)?)\\s+(?:Nr\\.\\s*|Nummer\\s+)?(${ZIFFERN})`, "u").exec(text);
  return { drucksache: /(\d+\/\d+)/u.exec(text)?.[1], seite: /(?:Seiten?|S\.)\s*(\d+)/u.exec(text)?.[1], antwort: Boolean(wo?.[1]),
    art: wo?.[2].slice(0, 5), ziffern: wo ? kennungen(wo[3]) : [] };
}
/** Abschnitte, auf die ein Verweis zeigt. Jede genannte Angabe muss stimmen. */
function ziel(verweis, absaetze) {
  const v = ort(verweis);
  return absaetze.filter(a => { const o = ort(a.fundstelle);
    return (!v.drucksache || v.drucksache === o.drucksache) && (!v.seite || v.seite === o.seite) && (!v.antwort || o.antwort)
      && (!v.art || (v.art === o.art && v.ziffern.every(z => o.ziffern.includes(z)))); });
}

const MARKE = /[\uE000-\uF8FF]/gu;
/** Ersetzt Fundstellen durch Marken; `ziele` nimmt je Marke die gemeinten Abschnitte auf. Ein unklarer Verweis ergibt null. */
function mitMarken(text, absaetze, ziele) {
  let klar = true;
  const marke = treffer => { ziele.push(treffer); return String.fromCharCode(0xE000 + ziele.length - 1); };
  const genau = [...new Set(absaetze.map(a => a.fundstelle))].sort((a, b) => b.length - a.length);
  let aus = genau.reduce((t, form) => t.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&").replace(/ /gu, "\\s+") + "(?![\\p{L}\\d])", "gu"),
    (m, ab, ganz) => WEITERER_ORT.test(ganz.slice(ab + m.length)) ? m : marke(absaetze.filter(a => a.fundstelle === form))), text);
  aus = aus.replace(VERWEISE, (m, ab, ganz) => {
    const treffer = ziel(m, absaetze), fremd = /^[\p{L}.-]+\s*(\d+\/\d+)$/u.exec(m)?.[1];
    // Eine andere Drucksache, die ein Abschnitt selbst nennt, ist Inhalt und kein Verweis.
    if (!treffer.length && fremd && absaetze.some(a => a.text.includes(fremd))) return m;
    if (!treffer.length || WEITERER_ORT.test(ganz.slice(ab + m.length))) klar = false;
    return marke(treffer);
  });
  return klar ? aus : null;
}
// „Es sind 42. (BT-Drs. …)“: Eine alleinstehende Fundstelle gehört zum Satz davor.
const markierteSaetze = text => text.split("\n").flatMap(z => saetze(z.replace(/([.!?])(\s*\(?[\uE000-\uF8FF]\)?)/gu, "$2$1")));

// Wem schreibt ein Satz seine Aussage zu? In Antworten wechseln Fragesteller und Bundesregierung; eine Angabe der einen
// Seite darf nie als Angabe der anderen erscheinen. Im Zweifel gilt die strengere Lesart.
// Kabinett, Ministerien, Ministerinnen und Kanzleramt sprechen für die Bundesregierung, Stellen der Länder nicht.
const WER = "(?:(?:Bundesr|R)egierung|(?:Bundesk|K)abinetts?|(?!Landes)\\p{Lu}\\p{L}*ministeri(?:ums?|en)|Ministeri(?:ums?|en)|(?!Landes)\\p{Lu}\\p{L}*minister(?:s|in|innen|n)?|Minister(?:s|in|innen|n)?|(?:Bundesk|K)anzler(?:s|in|amts?|amtes)?|(?:\\p{Lu}\\p{L}*s)?[Ss]taatssekretär(?:s|in|e|en|innen)?|(?:Bundesr|R)essorts?|Regierungssprecher(?:s|in)?|Bund(?=\\s+(?:nennt|beziffert|zählt|meldet|räumt|gibt\\s+an|spricht|bestätigt|erklärt)(?!\\p{L}))|(?<=(?:[Ll]aut|Angaben des)\\s)Bund(?:es)?|BM[A-Z][A-Za-z]{0,5})";
const REGIERUNG = new RegExp(`(?<!\\p{L})${WER}(?!\\p{L})`, "u");
const ANGABE = new RegExp(`(?<!\\p{L})(?:(?:Angaben?|Auskunft|Aussagen?|Mitteilung|Antwort(?:en)?|Darstellung|Auffassung|Einschätzung|Zahlen|Daten)\\s+(?:de[rs]|von)\\s+${WER}|[Ll]aut\\s+(?:de[rsmn]\\s+)?${WER}`
  + `|${WER}\\s+(?:zufolge|(?:selbst\\s+)?(?:nennt|nannte|beziffert|bezifferte|gibt|gab|spricht|sprach|sagt|sagte|erklärt|erklärte|teilt|teilte|räumt|räumte|bestätigt|bestätigte|verweist|verwies|antwortet|antwortete|schreibt|schrieb|berichtet|berichtete)))(?!\\p{L})`, "u");
const VERWEIS_FRAGE = /(?<!\p{L})Fragestell(?:er|end)/u;
/** Regierungstext ohne die Sätze, in denen die Regierung nur die Fragesteller wiedergibt. */
const eigeneWorte = a => a.sprecher === "Bundesregierung" && VERWEIS_FRAGE.test(a.text) ? saetze(a.text).filter(s => !VERWEIS_FRAGE.test(s)).join(" ") : a.text;
const FORTSETZUNG = /^(?:Sie|Ihre?[nrms]?|Demnach|Danach|Dabei|Dies|Das|So|Konkret|Insgesamt)(?!\p{L})/u;
function zuschreibung(satz, davor, beideSeiten) {
  const frage = /\?[“”")\s]*$/u.test(satz.replace(MARKE, ""));
  if (ANGABE.test(satz) || (beideSeiten && !frage && REGIERUNG.test(satz))) return "Bundesregierung";
  if (!beideSeiten || frage) return null;
  if (VERWEIS_FRAGE.test(satz)) return "Fragesteller";
  return FORTSETZUNG.test(satz.trim()) ? davor : null;
}

// „plant keine Kürzung“ belegt nicht „plant eine Kürzung“. Verglichen wird mit dem wortnächsten Satz der Fundstelle.
const VERNEINT = /(?<!\p{L})(?:kein\p{L}*|nicht(?!\s+nur(?!\p{L}))|nichts|nie(?:mals|mand\p{L}*)?|weder|ohne|nein|verneint\p{L}*|lehnte?n?|abgelehnt|verzichtet\p{L}*|ausgeschlossen)(?!\p{L})/iu;
const OHNE_INHALT = new Set(("bundesregierung regierung nach eine einer einem einen eines keine keinen keiner keinem keines diese dieser dieses diesem diesen wird werden wurde wurden sind waren haben hatte hatten sich "
  + "nicht auch sowie oder aber über unter zwischen damit dass welche welcher welches welchen viele angaben kenntnis antwort frage fragen drucksache insgesamt derzeit bereits wenn falls warum").split(" "));
// „Der Bericht fehlt“ sagt dasselbe wie „liegt nicht vor“; „fehlt nicht“ hebt sich auf.
const FEHLT = /(?<!\p{L})(?:fehl(?:t|en|te|ten|end\p{L}*)|ausgeblieben)(?!\p{L})/iu;
const verneint = satz => VERNEINT.test(satz) !== FEHLT.test(satz);
const zahlen = satz => (satz.match(/\d+(?:[ .,]\d+)*/gu) || []).map(z => z.replace(/\D/gu, ""));
const inhalte = satz => new Set((satz.toLocaleLowerCase("de").match(/\p{L}{4,}/gu) || []).filter(w => !OHNE_INHALT.has(w)).map(w => w.slice(0, 4)));
/**
 * Gilt die Verneinung eines Quellsatzes für die Aussage des Entwurfs? Nicht, wenn dieser nur den bejahten Teil aufgreift:
 * den Hauptsatz vor „da/weil/während …“ oder einen eigenen Hauptsatz, der mit genau den Zahlen des Entwurfs beginnt.
 */
function quelleVerneint(quelle, satz, eigen) {
  if (!verneint(quelle)) return false;
  const gleich = t => [...inhalte(t)].filter(w => eigen.has(w)).length, alle = gleich(quelle);
  const vorn = /^(.{30,}?), (?:da|weil|während|wohingegen|obwohl) /u.exec(quelle)?.[1];
  if (vorn && !verneint(vorn) && gleich(vorn) === alle) return false;
  const genannt = zahlen(satz), ab = quelle.search(/(?<=, )\d/u), hinten = ab > 0 ? quelle.slice(ab) : "";
  return !(genannt.length && hinten.length >= 40 && !verneint(hinten) && !/(?<!\p{L})(?:noch|oder)(?!\p{L})|(?:\szu\s|\p{Ll}zu)\p{Ll}+n(?=\s*(?:[,;.]|$))/u.test(hinten)
    && genannt.every(z => zahlen(hinten).includes(z)) && gleich(hinten) >= 2 && gleich(hinten) > gleich(quelle.slice(0, ab)));
}
// Forderung und Wertung: „darf nicht allein lassen“ beschreibt keine Auskunft.
const WERTUNG = /(?<!\p{L})(?:darf|dürfen|dürfte\p{L}*|muss|müssen|müsste\p{L}*|soll\p{L}*|kann|können|könnte\p{L}*|genügt|reicht)(?!\p{L})/iu;
function verneinungPasst(satz, texte, mitFundstelle) {
  const nurUmkehr = !mitFundstelle || /\?[“”")\s]*$/u.test(satz), eigen = inhalte(satz);
  const nein = verneint(satz.replace(/(?<!\p{L})(?:(?:wenn|falls)\s+(?:nein|nicht)|warum\s+nicht)(?!\p{L})/giu, " "));
  const nah = texte.flatMap(saetze).map(s => ({ gleich: [...inhalte(s)].filter(w => eigen.has(w)).length, nein: quelleVerneint(s, satz, eigen) })).filter(s => s.gleich);
  const beste = Math.max(0, ...nah.map(s => s.gleich)), halt = beste >= Math.max(1, Math.ceil(eigen.size / 2));
  // Fragen und Sätze ohne Fundstelle dürfen Neues sagen; sie dürfen nur eine verneinte Auskunft nicht umkehren.
  const ja = nah.some(s => s.gleich === beste && !s.nein), nur = nah.every(s => s.gleich < beste || !s.nein);
  // Umgekehrt darf ein Aussagesatz eine bejahte Auskunft nicht verneinen.
  if (nurUmkehr) return !halt || (nein ? /\?[“”")\s]*$/u.test(satz) || WERTUNG.test(satz) || OHNE_KENNTNIS.test(satz) || beste < 3 || !nur : ja);
  return nah.filter(s => !halt || s.gleich === beste).every(s => s.nein === nein);
}

// Auch ohne Zahl oder Zitat: Trägt ein Satz vor allem Worte der anderen Seite, ist die Zuschreibung falsch. „Dazu liegen der
// Bundesregierung keine Erkenntnisse vor“ nennt zwangsläufig die Worte der Frage und bleibt erlaubt.
const OHNE_KENNTNIS = /(?<!\p{L})(?:kein\p{L}*|nicht)(?!\p{L})[^.]{0,80}?(?<!\p{L})(?:Erkenntniss?e?n?|Kenntniss?e?|Daten|Zahlen|Angaben|Informationen|Berechnungen|bekannt|erfasst|beantwort\p{L}*)(?!\p{L})/iu;
function worteDerAnderen(satz, eigene, andere) {
  const worte = inhalte(satz), naehe = texte => Math.max(0, ...texte.flatMap(saetze).map(s => [...inhalte(s)].filter(w => worte.has(w)).length));
  const fremd = naehe(andere);
  return !OHNE_KENNTNIS.test(satz) && fremd >= 3 && fremd >= worte.size / 2 && fremd > naehe(eigene);
}

/** Prüft Text und Zuordnung: Was ein Satz einer Fundstelle oder einer Seite zuschreibt, muss genau dort stehen. */
function belegtMitStellen(text, zuPruefen, { grundlage, neutral, absaetze }, jetzt) {
  if (!absaetze.length) return belegt(text, zuPruefen, grundlage, jetzt);
  const ziele = [], markiert = mitMarken(text, absaetze, ziele), pruefung = mitMarken(zuPruefen, absaetze, ziele), ohne = t => t.replace(MARKE, "");
  if (markiert === null || pruefung === null || !belegt(ohne(markiert), ohne(pruefung), grundlage, jetzt)) return false;
  const beideSeiten = absaetze.some(a => a.sprecher === "Bundesregierung") && absaetze.some(a => a.sprecher === "Fragesteller");
  let seite = null;
  return markierteSaetze(pruefung).every(satz => {
    const marken = satz.match(MARKE) || [], dort = marken.length ? marken.flatMap(m => ziele[m.charCodeAt(0) - 0xE000]) : absaetze, rein = ohne(satz);
    seite = zuschreibung(satz, seite, beideSeiten);
    const erlaubt = (seite ? dort.filter(a => a.sprecher === seite) : dort).map(VERWEIS_FRAGE.test(rein) ? a => a.text : eigeneWorte);
    if (seite && (!belegt(rein, rein, [...erlaubt, ...neutral], jetzt)
      || worteDerAnderen(rein, absaetze.filter(a => a.sprecher === seite).map(a => a.text), absaetze.filter(a => a.sprecher && a.sprecher !== seite).map(a => a.text)))) return false;
    return marken.length ? erlaubt.length > 0 && belegt(rein, rein, erlaubt, jetzt) && verneinungPasst(rein, erlaubt, true) : !seite || verneinungPasst(rein, erlaubt, false);
  });
}

/** Fundstellen, an denen Zahlen mit Einheit, Daten oder Zitate des Entwurfs stehen, je Angabe die erste. */
function fundstellen({ text, belege = [] }) {
  const absaetze = stellenAus(belege).map(a => ({ ...a, angaben: angaben(eigeneWorte(a), { alleZahlwoerter: true }), wortlaut: wortlaut(eigeneWorte(a)) })), ziele = [], funde = new Set();
  const beideSeiten = absaetze.some(a => a.sprecher === "Bundesregierung") && absaetze.some(a => a.sprecher === "Fragesteller");
  const markiert = ohneGliederung(mitMarken(String(text || ""), absaetze, ziele) ?? "");
  let seite = null;
  for (const satz of markierteSaetze(markiert)) {
    const marken = satz.match(MARKE) || [], dort = marken.length ? marken.flatMap(m => ziele[m.charCodeAt(0) - 0xE000]) : absaetze;
    seite = zuschreibung(satz, seite, beideSeiten);
    const moeglich = seite ? dort.filter(a => a.sprecher === seite) : dort, entwurf = angaben(satz.replace(MARKE, ""), { alleZahlwoerter: false });
    const merke = passt => { const a = moeglich.find(passt); if (a) funde.add(a); };
    // Was der Entwurf selbst nennt, steht zuerst fest.
    for (const m of marken) if (new Set(ziele[m.charCodeAt(0) - 0xE000].map(a => a.fundstelle)).size === 1) funde.add(ziele[m.charCodeAt(0) - 0xE000][0]);
    for (const { tag } of entwurf.tage) merke(a => a.angaben.tage.some(t => t.tag === tag));
    for (const m of entwurf.mengen) if (m.einheit || m.hauptwort || m.faktor > 1)
      merke(a => a.angaben.mengen.some(n => n.einheit === m.einheit && [...n.teile, n.alternativ].includes(m.teile[0])));
    for (const z of satz.matchAll(/[„“”"»«]([^„“”"»«]{1,600})[“”"«»]/gu)) {
      const zitat = wortlaut(z[1]).replace(/[.,!?…]+$/u, "");
      if (zitat.split(" ").length >= 4) merke(a => a.wortlaut.includes(zitat));
    }
  }
  return [...new Set(absaetze.filter(a => funde.has(a)).map(a => a.fundstelle))].slice(0, 6);
}

function belegt(text, zuPruefen, grundlage, jetzt) {
  const werte = new Set(), paare = new Set(), tage = new Map();
  const merke = (wert, einheit) => { werte.add(wert); paare.add(`${wert}|${einheit}`); };
  const merkeTag = ({ tag, jahr }) => tage.set(tag, (tage.get(tag) || new Set()).add(jahr));
  for (const { tage: daten, mengen } of grundlage.map(stelle => angaben(stelle, { alleZahlwoerter: true }))) {
    for (const d of daten) { merkeTag(d); if (d.jahr) merke(Number(d.jahr), ""); }
    for (const m of mengen) for (const wert of [...m.teile, m.alternativ].filter(w => w !== undefined)) merke(wert, m.einheit);
  }
  // Das heutige Datum darf im Entwurf stehen; die Jahreszahl allein ist damit noch nicht belegt.
  for (const { tag, jahr } of angaben(berlinerTag(jetzt), {}).tage) { merkeTag({ tag, jahr }); }

  const entwurf = angaben(ohneGliederung(zuPruefen), { alleZahlwoerter: false });
  const tagOk = ({ tag, jahr }) => {
    const jahre = tage.get(tag);
    return Boolean(jahre) && (!jahr || jahre.has(jahr) || ([...jahre].every(j => !j) && werte.has(Number(jahr))));
  };
  // Steht „1.000“ im Beleg nur als Eurobetrag, belegt es weder „1.000 Menschen“ noch „1.000 Prozent“.
  const mengeOk = m => m.einheit ? [m.teile[0], m.alternativ].some(w => paare.has(`${w}|${m.einheit}`))
    : m.hauptwort || m.jahreszahl ? paare.has(`${m.teile[0]}|`) : m.teile.every(w => werte.has(w));
  if (!entwurf.tage.every(tagOk) || !entwurf.mengen.every(mengeOk)) return false;

  // Kurze Anführungen sind Titel oder Begriffe; ab vier Wörtern ist es ein Zitat. Es darf nicht über zwei Belegstellen laufen.
  const stellen = grundlage.map(wortlaut);
  return [...text.matchAll(/[„“"»«]([^„“”"»«]{1,600})[“”"«»]/gu)].map(m => wortlaut(m[1]).replace(/[.,!?…]+$/u, ""))
    .every(zitat => zitat.split(" ").length < 4 || stellen.some(stelle => stelle.includes(zitat)));
}

// Verweise auf andere Fragen. Nach dem Weglassen liefen sie ins Leere oder träfen die falsche Nummer.
const VERWEIS = new RegExp("(?<!\\p{L})(?:fragen?[ -]*(?:(?:nr\\.?|nummer) *)?\\d"
  + "|(?:vorherig|vorig|vorstehend|vorangehend|vorangegangen|vorhergehend|vorgenannt|obig|erstgenannt|letztgenannt|erste|letzte|zweite|dritte|vierte|fünfte|sechste|siebte|achte)\\p{L}* +fragen?(?!\\p{L})"
  + "|siehe +(?:oben|unten|zu|nr|nummer|ziffer|\\d)"
  + "|oben +(?:genannt|erfragt|erwähnt|aufgeführt)"
  + "|(?:in|zu|unter|aus) +(?:nummer|nr\\.?|ziffer|punkt) *[1-8](?!\\d))", "iu");

// Rückbezüge ohne Nummer. Sie zählen nur für die Frage direkt nach einer weggelassenen; im Zweifel entfällt sie.
// „diese Bundesregierung“ und „in dieser Wahlperiode“ beziehen sich auf nichts Vorheriges.
const RUECKBEZUG = new RegExp("(?<!\\p{L})(?:(?:eben)?dies(?:e[rsnm]?)?(?!\\p{L})(?! +(?:bundesregierung|landesregierung|staatsregierung|senats?|wahlperiode|legislaturperiode|jahr)(?!\\p{L}))"
  + "|(?:da|hier)(?:von|raus|rauf|ran|rin|rüber|runter|rum|für|zu|bei|mit|nach|gegen)(?!\\p{L})|diesbezüglich|derartig|solche[rsnm]?(?!\\p{L})|jene[rsnm]?(?!\\p{L})"
  + "|(?:wenn|falls|sofern) +(?:ja|nein|nicht|so)(?!\\p{L})|(?:vor|oben)?genannt|erwähnt|beschrieben|zuvor|obige)", "iu");
const FUERWORT = /(?<!\p{L})(?:er|sie|es|ihn|ihm|ihnen)(?!\p{L})/giu;
const OHNE_BEZUG = /(?<!\p{L})(?:(?:gibt|gab|gäbe|trifft|handelt|bedarf) +es|es +(?:gibt|gab))(?!\p{L})/giu;
const KEIN_BEZUGSWORT = /(?<!\p{L})(?:Bundesregierung|Landesregierung|Staatsregierung|Senats?|Kenntnis)(?!\p{L})/gu;

// „er“, „sie“ oder „es“, ohne dass die Frage vorher selbst ein Hauptwort nennt, auf das es sich beziehen kann.
function rueckbezug(frage) {
  if (RUECKBEZUG.test(frage)) return true;
  const text = frage.replace(OHNE_BEZUG, " ");
  // Satzanfänge sind großgeschrieben, aber keine Hauptwörter.
  return [...text.matchAll(FUERWORT)].some(m => !/\p{Lu}\p{Ll}/u.test(text.slice(0, m.index)
    .replace(/(^|[.?!:)\n])\s*\p{Lu}\p{L}*/gu, "$1").replace(KEIN_BEZUGSWORT, "")));
}

/**
 * Zerlegt in Vorbemerkung und 5 bis 8 fortlaufend nummerierte Fragen, auch wenn alles in einer Zeile steht.
 * `mindestens` ist nur für die Nachprüfung eines gekürzten Entwurfs kleiner als 5.
 */
function kleineAnfrage(roh, grundlage, jetzt, mindestens = 5) {
  const text = roh.replace(/\*\*|__/gu, ""), stellen = [];
  for (let n = 1, ab = 0; ; n++) {
    const muster = new RegExp(`(?:\\n|${n === 1 ? "[.:?]" : "[.?)]"}[ \\t]+)[ \\t]*${n}[.)][ \\t]+(?!${MONAT})(?=\\S)`, "iu");
    const m = muster.exec(text.slice(ab));
    if (!m) break;
    // Das Satzzeichen vor der Nummer gehört noch zum vorherigen Teil.
    const start = ab + m.index + (m[0][0] === "\n" ? 0 : 1);
    stellen.push({ start, text: ab + m.index + m[0].length });
    ab = stellen.at(-1).text;
  }
  const kopf = text.slice(0, stellen[0]?.start ?? 0).trim();
  if (stellen.length < mindestens || stellen.length > 8 || !kopf) return null;
  const fragen = stellen.map((s, i) => text.slice(s.text, stellen[i + 1]?.start).trim());
  const frageOk = frage => {
    const ende = frage.lastIndexOf("?");
    if (ende < 0 || new RegExp(`\\n${GLIEDERUNG}`, "iu").test(frage)) return false;
    // Ein Satz nach der Frage ist üblich, etwa „Bitte nach Ländern aufschlüsseln.“
    const danach = frage.slice(ende + 1).replace(/^[)“”"\s]+/u, "").trim();
    return danach.length <= 200 && !danach.includes("\n") && saetze(danach).length === 1;
  };
  if (!fragen.every(frageOk)) return null;
  // Jahreszahlen in reinen Mengen- und Planungsfragen sind kein Beleg schuldig; überall sonst bleiben sie stehen.
  const heute = Number(berlinerTag(jetzt).split(".")[2]);
  const nummeriert = liste => liste.map((frage, i) => `${i + 1}. ${frage}`).join("\n");
  const ohneJahre = frage => ohneZeitraum(frage, grundlage.join("\n"), heute);
  return { kopf, fragen, nummeriert, ohneJahre,
    text: `${kopf}\n${nummeriert(fragen)}`, zuPruefen: `${kopf}\n${nummeriert(fragen.map(ohneJahre))}` };
}

// Fallen nur einzelne Fragen durch, bleiben die übrigen. Die Vorbemerkung muss selbst bestehen, mindestens
// 4 Fragen müssen bleiben, kein Teil darf auf eine andere Frage verweisen, und der neu nummerierte Entwurf
// wird noch einmal vollständig geprüft. Eine Frage mit Rückbezug direkt nach einer weggelassenen entfällt mit.
function gekuerzteAnfrage(anfrage, basis, jetzt) {
  const { grundlage, absaetze } = basis, { kopf, fragen, nummeriert, ohneJahre } = anfrage, nichts = { text: "", weggelassen: 0 };
  let davorWeg = false;
  const bleiben = fragen.filter(frage => {
    davorWeg = !belegtMitStellen(nummeriert([frage]), nummeriert([ohneJahre(frage)]), basis, jetzt) || (davorWeg && rueckbezug(frage));
    return !davorWeg;
  });
  const weggelassen = fragen.length - bleiben.length;
  if (!weggelassen || bleiben.length < 4 || !belegtMitStellen(kopf, kopf, basis, jetzt)
    || [kopf, ...fragen].some(teil => VERWEIS.test(mitMarken(teil, absaetze, []) ?? teil))) return nichts;
  const kurz = kleineAnfrage(`${kopf}\n${nummeriert(bleiben)}`, grundlage, jetzt, 4);
  return kurz && kurz.fragen.length === bleiben.length && belegtMitStellen(kurz.text, kurz.zuPruefen, basis, jetzt)
    ? { text: kurz.text, weggelassen } : nichts;
}

/**
 * `text` ist der verwendbare Text oder "", wenn er nicht ausgegeben werden darf.
 * `weggelassen` zählt die Fragen einer Kleinen Anfrage, die ohne Beleg herausgenommen wurden.
 */
function pruefeMitHinweis({ kanal, text, belege = [], titel = "", jetzt = new Date() }) {
  let entwurf = String(text || "").trim(), anfrage = null;
  const nichts = { text: "", weggelassen: 0 }, grundlage = belegstellen(belege, titel);
  // Titel, Quelle und Datum gehören keiner Seite.
  const basis = { grundlage, absaetze: stellenAus(belege), neutral: belegstellen(belege.map(({ title, sourceName, publishedAt }) => ({ title, sourceName, publishedAt })), titel) };
  if (kanal === "rede") {
    entwurf = entwurf.replace(REDEANWEISUNG, "").trim();
    // Rund 130 Wörter sind eine Minute; ab 200 ist es keine kurze Rede mehr.
    if (entwurf.split(/\s+/u).length > 200) return nichts;
  }
  if (kanal === "kleine_anfrage") {
    anfrage = kleineAnfrage(entwurf, grundlage, jetzt);
    entwurf = anfrage?.text || "";
  }
  if (!entwurf || (["rede", "kleine_anfrage"].includes(kanal) && /\[[^\]\n]*\]/u.test(entwurf))) return nichts;
  if (belegtMitStellen(entwurf, anfrage?.zuPruefen ?? entwurf, basis, jetzt)) return { text: entwurf, weggelassen: 0 };
  return anfrage ? gekuerzteAnfrage(anfrage, basis, jetzt) : nichts;
}

const pruefe = angaben => pruefeMitHinweis(angaben).text;

module.exports = { pruefe, pruefeMitHinweis, fundstellen };
