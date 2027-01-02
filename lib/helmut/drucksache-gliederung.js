"use strict";

// Gliedert den ganzen amtlichen Text einer Bundestagsdrucksache in belegbare Teile: Forderungen und Fragen mit
// Nummer, Antworten mit der Frage, zu der sie gehören, Abschnitte und Regelungen, mit Seite nur, wenn die amtlichen
// Seitenköpfe sie eindeutig hergeben. Reine Textarbeit: kein Abruf, kein Modell.
// ANTWORTEN DER BUNDESREGIERUNG: Im Text einer Antwort ist nicht erkennbar, wo die Frage endet und die Regierung spricht.
// Maßgeblich ist deshalb der Wortlaut der beantworteten Anfrage: Jede Frage muss in der Antwort wörtlich und genau einmal
// stehen. Was dazwischen steht, ist Regierungstext. Fehlt eine Frage oder bleibt ein Zweifel, wird das ganze Dokument
// nicht gegliedert; dann gilt der gespeicherte Auszug. Eine Teilübernahme gibt es nicht.
const K = require("./drucksachen-karte");

const MIN_ZEICHEN = 200;
const KOPF_ERSTE = /Deutscher Bundestag\s+Drucksache\s+(\d[\d ]{0,2}\/[\d ]{1,8}?)\s+\d{2}\.\s*Wahlperiode(?:\s+\d{2}\.\s?\d{2}\.\s?\d{4})?/gu;
const KOPF_GERADE = /Drucksache\s+(\d[\d ]{0,2}\/[\d ]{1,8}?)\s*[–-]\s*(\d{1,4})\s*[–-]\s*Deutscher Bundestag\s*[–-]\s*\d{2}\.\s*Wahlperiode/gu;
const KOPF_UNGERADE = /Deutscher Bundestag\s*[–-]\s*\d{2}\.\s*Wahlperiode\s*[–-]\s*(\d{1,4})\s*[–-]\s*Drucksache\s+(\d[\d ]{0,2}\/\d{1,5})/gu;
// Jede Wiederholung ist begrenzt, damit ungünstiger Text die Laufzeit nicht quadratisch wachsen lässt.
const BEIWERK = /Vorabfassung\s{0,5}[-–]\s{0,5}wird durch die lektorierte (?:Version|Fassung) ersetzt\.?|Gesamtherstellung: H\.[^\n]{0,300}|Vertrieb: Bundesanzeiger[^\n]{0,300}|ISSN 0722-8333/gu;
const UEBERMITTLUNG = /Die\s{1,3}Antwort\s{1,3}wurde\s{1,3}namens\s{1,3}der\s{1,3}Bundesregierung\s[^?!]{5,400}?\sübermittelt\.\s{1,5}Die\s{1,3}Drucksache\s{1,3}enthält\s{1,3}zusätzlich[^.?!]{0,60}\sden\s{1,3}Fragetext\./gu;
const MONAT = "(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Quartal|Halbjahr|Lesung|Senat|Halbsatz|Alternative)";

// Überschriften stehen in der amtlichen Fassung gesperrt, in der Textfassung auch normal. Normal gesetzt zählen sie nur
// am Zeilenanfang; mitten im Satz ist dieselbe Wortfolge eine Erwähnung.
const ueberschrift = text => {
  const zeichen = [...text.replace(/ /gu, "")];
  return new RegExp(`(?:(?:^|\\n)[ \\t]*${zeichen.join("\\s*")}|${zeichen.join("\\s+")})(?:\\s*i\\s*n\\s*n\\s*e\\s*n(?:\\s+und\\s+Fragesteller)?)?(?=\\s*:?\\s*(?:\\n|\\p{Lu}|„|\\d))\\s*:?`, "u");
};
const FRAGESTELLER = ueberschrift("Vorbemerkung der Fragesteller");
const REGIERUNG = ueberschrift("Vorbemerkung der Bundesregierung");
const BEGRUENDUNG = /(?:^|\n)[ \t]*B\s*e\s*g\s*r\s*ü\s*n\s*d\s*u\s*n\s*g[ \t]*:?[ \t]*(?=\n|\p{Lu})|(?<=[.!?;] )Begründung:? (?=\p{Lu})/u;
const UNTERSCHRIFT = /(?<!\p{L})Berlin, den\s+\d/u;
// Stellungnahmen anderer Verfassungsorgane und des Normenkontrollrates sind nie Text des Urhebers, auch gesperrt gesetzt und hinter „Anlage 2“.
const gesperrt = wort => [...wort].join("[ \\t]?");
const FREMDE_STELLUNGNAHME = `(?:(?:${["Stellungnahme", "Gegenäußerung", "Gegenäusserung", "Äußerung", "Äusserung", "Auffassung"].map(gesperrt).join("|")})\\s+(?:${gesperrt("des")}|${gesperrt("der")})\\s+(?:${["Nationalen", "Bundesrates", "Bundesregierung"].map(gesperrt).join("|")})`
  // Ohne Überschrift beginnt sie mit einem festen Satz: „Der Bundesrat hat … wie folgt Stellung genommen:“.
  + "|(?:Der\\s+Bundesrat\\s+hat|Die\\s+Bundesregierung\\s+(?:nimmt|äußert\\s+sich))(?!\\p{L})[^:]{0,300}?(?:Stellung|wie\\s+folgt)[^.:\\n]{0,20}:)";
// „Anlage 1 (zu Frage 1)“, „A n l a g e n“, „Anlage zur Kleinen Anfrage“. Fließtext wie „Anlagen zur Erzeugung“ oder „Anlage zu
// entnehmen“ ist keine Überschrift, solange er mitten im Satz umbricht.
const WORT_ANLAGE = "(?:A[ \\t]?n[ \\t]?l[ \\t]?a[ \\t]?g[ \\t]?e(?:[ \\t]?n)?|Anhang|Anhänge)(?![\\p{L}-])(?:[ \\t]*(?:\\d{1,3}|[IVX]{1,5}|[A-Z])(?![\\p{L}\\d])(?:[ \\t]*(?:bis|und|,|–)[ \\t]*\\d{1,3})*)?[ \\t]*";
const BEZUG_ANLAGE = "zu[rm]?[ \\t]+(?:(?:de[nr]|die)[ \\t]+)?(?:Antwort|Frage|Kleinen|Großen|Drucksache|Bundestagsdrucksache)";
const ANLAGE = new RegExp(`\\n[ \\t]*(?:${WORT_ANLAGE}(?=\\n|$|[:(]|${BEZUG_ANLAGE})|(?:${WORT_ANLAGE})?${FREMDE_STELLUNGNAHME})`, "u");
// Nach einem Satzende beginnt mit dem Wort eine Überschrift, außer der Satz läuft erkennbar weiter („Anlagen werden …“).
const ANLAGE_NACH_SATZ = new RegExp(`(?<=[.!?:;)“”"][ \\t]{0,5})\\n\\s*${WORT_ANLAGE}(?=\\n|$|[^\\p{Ll}\\s]|zu[rm]?[ \\t]+(?:(?:de[nr]|die)[ \\t]+)?[\\p{Lu}\\d])`, "u");
const UEBERSICHT = /\n[ \t]*(?:Übersicht|Tabelle|Aufstellung|Auflistung|Liste|Statistik)(?:[ \t]+\d{1,3})?[ \t]*\(?zu[ \t]+(?:den[ \t]+)?Fragen?[ \t]+(\d{1,3})/gu;
/** Beginn eines Anlagenteils: `ab` sicher hinter einem Satzende, `offen` bei Zweifel, sonst null. */
function anlagenteil(text, eigene) {
  const fremd = [...text.matchAll(UEBERSICHT)].find(m => !eigene.includes(m[1]));
  const alle = [ANLAGE.exec(text), ANLAGE_NACH_SATZ.exec(text), fremd].filter(Boolean).map(m => m.index);
  if (!alle.length) return null;
  const ab = Math.min(...alle);
  return { ab, offen: !/[.!?:;)“”"]\s*$/u.test(text.slice(Math.max(0, ab - 40), ab)) };
}

const buchstaben = text => (text.match(/\p{L}/gu) || []).length;
const KENNUNG = /^(\d+)([a-z]?)$/u;
/** „1 bis 8 und 16“, „16 und 16a“: Nur ganze Fragen werden zu einem Bereich zusammengezogen. */
function schluss(ziffern) {
  const teile = [];
  for (let i = 0; i < ziffern.length; i++) {
    let j = i;
    while (/^\d+$/u.test(ziffern[j]) && ziffern[j + 1] === String(Number(ziffern[j]) + 1)) j++;
    if (j - i < 2) { teile.push(ziffern[i]); continue; }
    teile.push(`${ziffern[i]} bis ${ziffern[j]}`); i = j;
  }
  return [teile.slice(0, -1).join(", "), teile.at(-1)].filter(Boolean).join(" und ");
}

/** Seitenköpfe herauslösen. Die Seite bleibt offen, sobald nicht sicher ist, dass jeder Kopf seine Seite eröffnet. */
function seitenweise(roh, nummer) {
  const koepfe = [];
  for (const [muster, nr, seite] of [[KOPF_ERSTE, 1, null], [KOPF_GERADE, 1, 2], [KOPF_UNGERADE, 2, 1]])
    for (const m of roh.matchAll(muster)) koepfe.push({ ab: m.index, bis: m.index + m[0].length, nummer: m[nr].replace(/ /gu, ""), seite: seite ? Number(m[seite]) : 1 });
  koepfe.sort((a, b) => a.ab - b.ab);
  if (koepfe.some(k => k.nummer !== nummer)) return null;
  const stuecke = [], grenzen = [];
  let ab = 0, laenge = 0;
  const dazu = s => { stuecke.push(s); laenge += s.length; };
  for (const k of koepfe) {
    if (k.ab < ab) return null;
    dazu(roh.slice(ab, k.ab).replace(/(?<![ \t])[ \t]+$/u, "") + "\n");
    grenzen.push({ ab: laenge, seite: k.seite });
    ab = k.bis;
  }
  dazu(roh.slice(ab));
  const text = stuecke.join("");
  // Der PDF-Leser liefert den Kopf mal am Anfang, mal am Ende seiner Seite, auch gemischt. Am Ende stünde nach dem
  // letzten Kopf nichts mehr, und ein Abschnitt zwischen zwei Köpfen umfasste zwei Seiten.
  const umfang = grenzen.map((g, i) => buchstaben(text.slice(g.ab, grenzen[i + 1]?.ab))), mitte = [...umfang].sort((a, b) => a - b)[umfang.length >> 1];
  const sicher = koepfe.length > 0 && koepfe[0].ab < 300 && koepfe.every((k, i) => k.seite === i + 1)
    && umfang.every(n => n >= 40 && n <= 1.7 * mitte);
  return { text, koepfe: koepfe.length, seiten: sicher ? koepfe.length : null, grenzen: sicher ? grenzen : [] };
}

// Tabellenzeilen verlieren im Fließtext ihre Spalten. Eine Zahl ohne Spalte wäre ein falscher Beleg, deshalb
// entfallen sie ganz und trennen den Text davor vom Text danach.
const TAUSENDER = /(?<![\d.,])\d{1,3}(?: \d{3})+(?!\d)/gu;
const ZAHLENREIHE = /(?:^|\s)[–-]?\d[\d.]*(?:,\d+)?\s?%?(?:\s+(?:[–-]?\d[\d.]*(?:,\d+)?\s?%?|[–-])){2,}\s*$/u;
const EINE_ZAHL = /^[\p{Lu}\d][^.!?;:]{0,60}\s\d[\d.,]*\s?%?$/u;
function ohneTabellen(text) {
  const zeilen = text.split("\n"), ganz = zeilen.map(z => z.replace(TAUSENDER, n => n.replace(/ /gu, "")).trim());
  const schwach = ganz.map(z => EINE_ZAHL.test(z));
  const weg = ganz.map((z, i) => ZAHLENREIHE.test(z) || (zeilen[i].match(/\S\t+(?=\S)/gu) || []).length >= 2
    || /^(?:Tabelle|Abbildung|Übersicht)\s+\d+\b/u.test(z)
    || (schwach[i] && [[-2, -1], [-1, 1], [1, 2]].some(([a, b]) => schwach[i + a] && schwach[i + b])));
  const teile = [[]];
  zeilen.forEach((z, i) => { if (!weg[i]) teile.at(-1).push(z); else if (teile.at(-1).length) teile.push([]); });
  return { teile: teile.map(t => t.join("\n")).filter(t => t.trim()), tabelle: weg.some(Boolean) };
}

// Buchstaben und Ziffern ohne Umbruch, Trennstrich und Satzzeichen, samt Fundort im Text. Hochgestellte Ziffern zählen gleich.
function folge(text) {
  const stuecke = [], stellen = new Int32Array(text.length);
  let n = 0;
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    let wort = m[0].toLowerCase();
    if (wort.length !== m[0].length) wort = m[0];
    stuecke.push(/^[\u0000-\u024f]+$/u.test(wort) && !/[²³¹]/u.test(wort) ? wort : [...wort].map(z => { const k = z.normalize("NFKC"); return k.length === z.length ? k : z; }).join(""));
    for (let i = 0; i < m[0].length; i++) stellen[n++] = m.index + i;
  }
  return { f: stuecke.join(""), stellen, n };
}
const nurFolge = text => folge(text).f;
// Nach „z. B.“ oder „bzw.“ beginnt kein Satz: Wörter mitten aus einer Frage darf die Regierung aufgreifen.
const satzfolgen = text => text.split(/(?<!(?<!\p{L})(?:[Bb]zw|[Vv]gl|Abs|Art|ggf|sog|usw|etc|insb|inkl|Mio|Mrd|Drs|bspw|Ziff)\.)(?<=(?:\p{L}{3}|[\d)%“”"])[.!?][“”")]?)\s+(?=[\p{Lu}\d„(])/u).map(s => nurFolge(s).replace(/^\d+/u, "")).filter(s => s.length >= 40);
/** Prüft, ob ein Text einen Satz der Anfrage wiedergibt, auch in Anführung oder mit Einleitung. Es zählen die ersten 40 Buchstaben. */
function zitate(anfrage, titel) {
  // Der erste Satz folgt auf Titel oder Überschrift und hat davor kein Satzende.
  const kopf = anfrage.slice(0, 6000), ab = FRAGESTELLER.exec(kopf), erster = [ab && kopf.slice(ab.index + ab[0].length), K.nachTitel(kopf, titel)?.rest].filter(Boolean);
  const anfaenge = new Set([...satzfolgen(anfrage), ...erster.flatMap(t => satzfolgen(t.slice(0, 1500)).slice(0, 1))].map(s => s.slice(0, 40)));
  return text => { const f = nurFolge(text); for (let i = 0; i + 40 <= f.length; i++) if (anfaenge.has(f.slice(i, i + 40))) return true; return false; };
}

// Zeile, die wie eine Fußnote beginnt. Mengen, Regelungsverweise und fortgesetzte Aufzählungen sind keine.
const NOTE = /(?:^|\n)[ \t]*(\d{1,2})\)?[ \t]?(?=[\p{Lu}„(])(?!(?:Prozent|Euro|Cent|Mio|Mrd|Million|Milliarde|Tausend|Jahre?|Monat|Woche|Tage?|Stunde|Minute|Uhr|Tonne|Kilo|Meter|Hektar|[kMGT]?Wh?\b|MW|GW|CO|Satz|Absatz|Unterabsatz|Nummer|Nr|Buchstabe|Halbsatz|Artikel|Abs)(?!\p{Ll}{9}))/gu;
const KEINE_NOTE_NACH = /(?:§|Absatz|Abs\.|Satz|Nummer|Nr\.|Artikel|Art\.|Buchstabe|Kapitel|Tabelle|Abbildung|Fragen?|Seite|S\.|und|bis|oder|sowie|[,–-])\s*$/u;
// Sternchen und hochgestellte Ziffern am Zeilenanfang, „1 vgl. …“.
const NOTENZEICHEN = /(?:^|\n)[ \t]*(?:\*{1,3}\)?[ \t]*(?!innen|in(?!\p{L}))(?=[\p{L}„(])|[¹²³⁴-⁹]+\)?[ \t]*(?=\S)|\d{1,2}\)?[ \t]+(?:[Vv]gl|[Ss]iehe|[Ss]\.|[Ee]bd|[Aa]bruf|https?|www)(?!\p{L}))/u;
const noten = text => [...text.matchAll(NOTE)].filter(m => !KEINE_NOTE_NACH.test(text.slice(Math.max(0, m.index - 20), m.index))).map(m => Number(m[1]));

const EINLEITUNG = /(?:^|\n)[^.!?:\n]{0,160}(?:\n[^.!?:\n]{0,160})?(?:[Ww]ir\s+fragen|fragen\s+wir)[^:.?!]{0,120}Bundesregierung[^:.?!]{0,80}:/gu;
const UNTERFRAGE = /(?:^|\n)[ \t]*\(?([a-z])\)[ \t]+/gu;
/**
 * Fragenkatalog einer Anfrage: Fragen lückenlos ab 1, jede Nummer genau einmal, mit ihren Unterfragen, sonst null.
 * Eine Nummer zählt nur am Zeilenanfang nach einem Satzende; „im\n13. Bericht“ ist keine Frage.
 */
function fragenliste(text) {
  const haupt = text.split(UNTERSCHRIFT)[0], einleitung = [...haupt.matchAll(EINLEITUNG)].at(-1);
  const von = einleitung ? einleitung.index + einleitung[0].length : 0, funde = [];
  for (const m of haupt.slice(von).matchAll(new RegExp(`(?:^|\\n)[ \\t]*(\\d{1,3}) ?[.)](?=\\s)\\s*(?!${MONAT}(?!\\p{L}))`, "gu"))) {
    const ab = von + m.index, nr = Number(m[1]);
    if (!/[.?!:)“”"]\s*$/u.test(haupt.slice(Math.max(0, ab - 12), ab))) continue;
    if (!funde.length && nr !== 1) continue;
    if (nr !== funde.length + 1) return null;
    funde.push({ nr, ab, start: ab + m[0].length });
  }
  const fragen = funde.map((fund, i) => {
    const text = haupt.slice(fund.start, funde[i + 1]?.ab), marken = [...text.matchAll(UNTERFRAGE)], teile = [];
    if (!text.includes("?") || buchstaben(text) < 15 || marken.some((m, k) => m[1].charCodeAt(0) !== 97 + k)) return null;
    const stamm = text.slice(0, marken[0]?.index);
    if (buchstaben(stamm)) teile.push({ ziffer: String(fund.nr), text: stamm });
    marken.forEach((m, k) => teile.push({ ziffer: `${fund.nr}${m[1]}`, text: text.slice(m.index + m[0].length, marken[k + 1]?.index) }));
    return { nr: fund.nr, ab: fund.start, text, teile };
  });
  return fragen.length && fragen.every(Boolean) ? { fragen, vorEnde: einleitung?.index ?? funde[0].ab } : null;
}

/** Fundort jeder Frage und Unterfrage in der Antwort, in Dokumentreihenfolge, oder null. */
function verorte(text, fragen) {
  const { f, stellen, n } = folge(text), funde = [];
  for (const frage of fragen) {
    let ende = -1;
    for (const [i, teil] of frage.teile.entries()) {
      const schluessel = `${i ? "" : frage.nr}${teil.ziffer.replace(/^\d+/u, "")}${nurFolge(teil.text)}`;
      let ab = f.indexOf(schluessel, Math.max(0, ende));
      if (!i) {
        if (schluessel.length < 15) return null;
        const treffer = [];
        for (; ab >= 0 && treffer.length < 2; ab = f.indexOf(schluessel, ab + 1)) if (/(?:^|\n)[ \t]*$/u.test(text.slice(Math.max(0, stellen[ab] - 8), stellen[ab]))) treffer.push(ab);
        if (treffer.length !== 1) return null;
        ab = treffer[0];
      }
      if (ab < 0) return null;
      ende = ab + schluessel.length;
      funde.push({ nr: frage.nr, ziffer: teil.ziffer, fAb: ab, fBis: ende, ab: stellen[ab], bis: stellen[ende - 1] + 1 });
    }
  }
  funde.sort((a, b) => a.fAb - b.fAb);
  // Fragen dürfen umgestellt sein, aber nicht ineinander liegen.
  const reihe = funde.map(x => x.nr).filter((nr, i, alle) => nr !== alle[i - 1]);
  return funde.some((x, i) => funde[i + 1] && x.fBis > funde[i + 1].fAb) || new Set(reihe).size !== reihe.length ? null : { funde, ende: n };
}

const GEMEINSAM = /^\s*(?:Die|Zu den)\s+Fragen\s+(\d[\d\sa-z,–-]{0,200}?)\s+(?:werden|wird)(?!\p{L})[^.]{0,250}?beantwortet\s?\.\s*/u;
// „Aufgrund des Sachzusammenhangs werden die Fragen 1 bis 3 gemeinsam beantwortet.“
const GEMEINSAM_WEGEN = /^\s*(?:Aufgrund|Auf\s?grund|Wegen)\s[^.?!]{1,120}?\swerden\s+die\s+Fragen\s+(\d[\d\sa-z,–-]{0,200}?)\s+(?:gemeinsam|zusammen)(?!\p{L})[^.]{0,120}?beantwortet\s?\.\s*/u;
// Jede andere Ansage, etwa „Die Beantwortung erfolgt gemeinsam mit Frage 3“, ist nicht sicher auflösbar.
const ANSAGE = /(?:gemeinsam|zusammen(?:gefasst)?|Zusammenhang)[^.?!]{0,120}?\sFragen?\s+\d|Fragen?\s+\d[^.?!]{0,160}?\s(?:gemeinsam|zusammen(?:gefasst|hängend)?)\s[^.?!]{0,60}?beantwort/u;
/** Ausdrücklich gemeinsam beantwortete Fragen: `fest` ist genannt, `auch` darf dabei sein. Unklares ergibt null. */
function genannteFragen(liste, fragen) {
  const alle = fragen.flatMap(f => f.teile.map(t => t.ziffer)), fest = new Set(), auch = new Set();
  const erste = (nr, b) => alle.indexOf(b ? nr + b : alle.find(z => KENNUNG.exec(z)[1] === nr));
  const letzte = (nr, b) => b ? alle.indexOf(nr + b) : alle.findLastIndex(z => KENNUNG.exec(z)[1] === nr);
  if (liste.replace(/\d{1,3} ?[a-z]?(?!\p{L})|(?<!\p{L})(?:[a-z]|und|sowie|bis)(?!\p{L})|[\s,–-]/gu, "")) return null;
  let nr = null, von = null, bereich = false;
  for (const m of liste.matchAll(/(bis|–|-)|(?:(\d{1,3}) ?)?((?<!\p{L})[a-z](?!\p{L}))|(\d{1,3})/gu)) {
    if (m[1]) { if (!von) return null; bereich = true; continue; }
    const b = m[3] || "";
    nr = m[2] || m[4] || nr;
    if (!nr) return null;
    const ab = bereich ? erste(...von) : erste(nr, b), bis = letzte(nr, b);
    if (ab < 0 || bis < ab) return null;
    if (bereich || b) alle.slice(ab, bis + 1).forEach(z => fest.add(z));
    else { fest.add(alle[ab]); alle.slice(ab, bis + 1).forEach(z => auch.add(z)); }
    von = [nr, b]; bereich = false;
  }
  return bereich ? null : { fest, auch };
}

/** Fragen und Antworten oder null, sobald eine Zuordnung nicht eindeutig ist. */
function antworten(text, katalog, anfrage, titel) {
  const ort = verorte(text, katalog.fragen);
  if (!ort) return null;
  const { funde } = ort, zitiert = zitate(anfrage, titel), mitNoten = noten(text).includes(1), teile = [], letzte = katalog.fragen.length;
  const zusatz = new RegExp(`(?:^|\\n)[ \\t]*${letzte + 1} ?[.)]\\s+\\p{Lu}`, "u"), davorPunkt = new RegExp(`(?:^|\\n)[ \\t]*${letzte} ?[.)]\\s`, "u");
  const stamm = new Map(katalog.fragen.filter(f => f.teile[0].ziffer === String(f.nr)).map(f => [f.nr, f.teile[0].text]));
  let offen = [];
  for (const [i, fund] of funde.entries()) {
    const naechster = funde[i + 1];
    // Hinter der Frage stehen nur noch ihre Satzzeichen; die Antwort beginnt in einer neuen Zeile.
    const zeichen = /^[^\p{L}\p{N}\n]*/u.exec(text.slice(fund.bis, fund.bis + 40))[0], ab = fund.bis + zeichen.length;
    offen.push({ ...fund, bis: ab });
    if (naechster && fund.fBis === naechster.fAb) {
      // Steht zwischen zwei Fragen nur „–“, ist die Antwort leer und nicht gemeinsam.
      if (/\n\s*[^\p{L}\p{N}\s(]/u.test(text.slice(fund.bis, naechster.ab))) return null;
      continue;
    }
    let antwort = text.slice(ab, naechster?.ab);
    const anlage = anlagenteil(antwort, offen.map(o => String(o.nr)));
    if (anlage && (naechster || anlage.offen)) return null;
    if (anlage) antwort = antwort.slice(0, anlage.ab);
    if (!/[.?!)]/u.test(zeichen) || !/^\s*\n/u.test(antwort) || !/\p{L}/u.test(antwort)) return null;
    const ansage = GEMEINSAM.exec(antwort) || GEMEINSAM_WEGEN.exec(antwort), inhalt = antwort.slice(ansage ? ansage[0].length : 0), zu = offen.map(o => o.ziffer);
    if (ansage) {
      const genannt = genannteFragen(ansage[1], katalog.fragen);
      if (!genannt || [...genannt.fest].some(z => !zu.includes(z)) || zu.some(z => !genannt.fest.has(z) && !genannt.auch.has(z))) return null;
    } else if (/^\s*(?:Die|Zu den)\s+(?:Fragen|Antworten)\s[^.]{0,300}beantwortet/u.test(antwort)) return null;
    if (ANSAGE.test(inhalt.slice(0, 600)) || (zusatz.test(inhalt) && !davorPunkt.test(inhalt))) return null;
    // Im Regierungstext steht keine Frage, kein Satz aus der Anfrage, kein Seitenkopf und keine Fußnote.
    if (!/\p{L}/u.test(inhalt) || /\?(?=[\s“”")]|$)/u.test(inhalt) || /Deutscher\s+Bundestag\s*[–-]\s*\d{1,2}\.\s*Wahlperiode/u.test(inhalt)
      || zitiert(inhalt) || NOTENZEICHEN.test(inhalt) || (mitNoten && noten(inhalt).length)) return null;
    const fragen = [...new Set(offen.map(o => o.nr))].map(nr => {
      const eigene = offen.filter(o => o.nr === nr), ganz = eigene.length === katalog.fragen[nr - 1].teile.length;
      const wortlaut = text.slice(eigene[0].ab, eigene.at(-1).bis).replace(/^\d{1,3} ?[.)]\s*/u, "");
      // „b) Wenn nein, warum nicht?“ ist ohne den Anfang der Frage nicht verständlich.
      const anfang = eigene[0].ziffer !== String(nr) && stamm.get(nr);
      return { art: "frage", ziffern: ganz ? [String(nr)] : eigene.map(o => o.ziffer), abschnitt: "Frage", sprecher: "Fragesteller", ab: eigene[0].ab, text: anfang ? `${anfang.trim()}\n${wortlaut}` : wortlaut };
    });
    teile.push(...fragen, { art: "antwort", ziffern: fragen.flatMap(f => f.ziffern), zu: fragen, abschnitt: "Antwort", sprecher: "Bundesregierung", ab: ab + (ansage ? ansage[0].length : 0), text: inhalt });
    offen = [];
  }
  return offen.length ? null : teile;
}

const bereich = (text, von, bis, ab = 0) => {
  const m = von.exec(text.slice(ab));
  if (!m) return null;
  const start = ab + m.index + m[0].length, rest = text.slice(start);
  const ende = Math.min(...[].concat(bis || []).map(b => rest.search(b)).filter(i => i >= 0), rest.length);
  return { ab: start, bis: start + ende, text: rest.slice(0, ende) };
};
const abschnitt = (fund, name, mehr = {}) => fund && fund.text.trim() ? [{ art: "abschnitt", ziffern: [], abschnitt: name, ab: fund.ab, text: fund.text, ...mehr }] : [];

const PUNKT = new RegExp(`(?:(?:^|\\n)[ \\t]*|(?<=[;.,:][ \\t]))(\\d{1,3}) ?[.)](?!\\d)(?=\\s)(?!\\s+${MONAT}(?!\\p{L}))`, "gu");
const NEUE_ZEILE = /(?<=[.;!?…][)”“"]?)[ \t]*\n\s*(?:\d+\s+)?\p{Lu}[^]*/u;
const KOPFWORT = /(?<!\p{L})(?:aufgefordert|ersucht|gebeten|aufzufordern|auf)\s*[,:]\s*(?:\n|$)|:\s*$|\n\s*1 ?[.)]\s/u;
function forderungen(fund) {
  const punkte = [], text = fund.text;
  for (const m of text.matchAll(PUNKT)) {
    if (Number(m[1]) !== punkte.length + 1) continue;
    // „Nummer\n2. Halbsatz“: Vor einem Listenpunkt endet der vorige mit Satzzeichen, „und“ oder „sowie“.
    const davor = text.slice(Math.max(0, m.index - 40), m.index);
    if (punkte.length ? !/(?:[;.,:]|(?<!\p{L})(?:und|sowie|oder))\s*$/u.test(davor) : m.index > 40 || davor.trim()) continue;
    punkte.push({ ab: m.index, start: m.index + m[0].length });
  }
  if (!punkte.length) return abschnitt(fund, "Forderung", { art: "forderung" });
  // Ab einem fremden Listenkopf ist offen, wer gemeint ist: Ab dort gibt es keine Forderung an die Regierung mehr. Kopf ist, was
  // nach dem Satzende in neuer Zeile beginnt, und jeder Punkt, der auf ein Kopfwort oder anders als der erste auf ein Komma endet.
  const roh = punkte.map((p, i) => text.slice(p.start, punkte[i + 1]?.ab)), komma = /,\s*$/u;
  const unklar = (r, i) => KOPFWORT.test(r) || (i < roh.length - 1 && komma.test(r) && !komma.test(roh[0]));
  const fremd = roh.findIndex((r, i) => NEUE_ZEILE.test(r) || unklar(r, i));
  return roh.slice(0, fremd < 0 ? roh.length : fremd + 1).map(r => r.split(NEUE_ZEILE)[0]).flatMap((r, i) => unklar(r, i) ? [] : [{ art: "forderung", ziffern: [String(i + 1)], abschnitt: "Forderung", ab: fund.ab + punkte[i].start,
    text: r.trim().replace(/[,;]?\s{0,5}(?<!\p{L})(?:und|sowie|oder)$|[,;]$/u, "").replace(/(?<![.;!?])$/u, ";") }]);
}

const AUFFORDERUNG = /(?:fordert|ersucht)\s+die\s+Bundesregierung([^:.]{0,160}?)\sauf\s*,?\s*:?/u;
// „… fordert die Bundesregierung und die Länder auf“: Wer was tun soll, ist offen. Dann gibt es keine Forderung an die Regierung.
const MITADRESSAT = /(?<!\p{L})(?:und|sowie|als\s+auch)\s+(?:(?:die|den|das|alle)\s+)?\p{Lu}/u;
// Hier endet die Liste: nächste römische Ziffer oder nächster Beschluss, etwa an die Länder.
const LISTENENDE = /(?:^|\n|(?<=[.;] ))\s*(?:[IVX]{1,4}\.\s+\p{Lu}|(?:[IVX]{1,4}\.\s+)?Der\s+(?:Deutsche\s+)?Bundestag\s+\p{Ll})/u;
function antrag(text) {
  const grund = bereich(text, BEGRUENDUNG), ende = grund ? grund.ab : text.length, haupt = text.slice(0, ende);
  const feststellung = bereich(haupt, /Der\s+(?:Deutsche\s+)?Bundestag\s+wolle\s+beschließen:\s*(?:I\.\s*)?(?:Der\s+(?:Deutsche\s+)?Bundestag\s+stellt\s+fest:?)?/u,
    [/(?:^|\n|(?<=[.] ))\s*II\.\s/u, /Der\s+(?:Deutsche\s+)?Bundestag\s+fordert/u, UNTERSCHRIFT]);
  // Die förmliche Aufforderung steht vor einer Liste; dieselben Worte im Fließtext der Feststellung zählen nicht.
  const formel = [...haupt.matchAll(new RegExp(AUFFORDERUNG.source, "gu"))];
  const start = formel.find(m => /^\s*1\s?\.\s/u.test(haupt.slice(m.index + m[0].length))) || formel.find(m => m.index >= (feststellung?.bis ?? 0));
  const liste = start && { ab: start.index + start[0].length, text: haupt.slice(start.index + start[0].length).split(UNTERSCHRIFT)[0].split(/\n\s*Begründung/u)[0].split(LISTENENDE)[0] };
  return [...abschnitt(feststellung, "Feststellung"), ...(liste && !MITADRESSAT.test(start[1]) ? forderungen(liste) : []), ...abschnitt(grund && bereich(text, BEGRUENDUNG, [UNTERSCHRIFT, ANLAGE]), "Begründung")];
}

const BUCHSTABE = b => `(?:^|\\n|(?<=[.!?;] ))[ \\t]*${b}\\.\\s+`;
const vorblatt = text => {
  const weiter = ["B", "C", "D", "E", "F", "G"].map(b => new RegExp(BUCHSTABE(b) + "\\p{Lu}", "u"));
  const schlussVorblatt = [/\n\s*(?:Entwurf eines |Beschlussempfehlung\s*(?:\n|Der )|Der Bundestag wolle|Artikel 1\s*\n|Bundesrepublik Deutschland)/u, KOPF_ERSTE];
  return [["A", "Problem(?:\\s+und\\s+Ziel)?", "Problem", 0], ["B", "Lösung(?:;\\s*Nutzen)?", "Lösung", 1], ["D", "(?:Haushaltsausgaben ohne Erfüllungsaufwand|Kosten)", "Kosten", 3],
    ["E", "Erfüllungsaufwand", "Erfüllungsaufwand", 4], ["F", "Weitere Kosten", "Weitere Kosten", 5]].flatMap(([b, titel, name, i]) =>
    abschnitt(bereich(text, new RegExp(BUCHSTABE(b) + titel + "(?!\\p{L})\\s*", "u"), [...weiter.slice(i), ...schlussVorblatt.map(m => new RegExp(m.source, "u"))]), name));
};

// Regelungen: „Artikel 2“ und „§ 4“ stehen allein in einer Zeile. Verweise im Satz zählen nicht.
function gegliedert(fund, muster, name) {
  const marken = [...fund.text.matchAll(muster)];
  return marken.flatMap((m, i) => {
    // Auch eine leere Ebene zählt für den Namen der folgenden.
    const ab = m.index + m[0].length, stueck = fund.text.slice(ab, marken[i + 1]?.index), benannt = name(m, stueck);
    // Die Überschrift der Regelung ist kein Satz und gehört nicht vor ihren ersten.
    const text = stueck.replace(/^\s*[^\n]{1,160}(?<![.!?;:,])\n(?=[ \t]*(?:\p{Lu}|\(\d))/u, "\n");
    return text.trim() ? [{ art: "regelung", ziffern: [], abschnitt: benannt, ab: fund.ab + ab, text }] : [];
  });
}
// „Zu Absatz 1 Satz 3 Nummer 1“, „Zu Nummer 1 und Nummer 2“, „Zu § 4 (Vorstand)“; die Klammer darf umbrechen.
const EBENE = "(?:Artikel|Abschnitt|§§?|Absatz|Satz|Nummer|Buchstabe|Doppelbuchstabe)", WERT = "(?:\\d{1,3}[a-z]?|[a-z]{1,2})(?![\\p{L}\\d])";
const ZU = new RegExp(`\\n[ \\t]*Zu[ \\t]+(?:den[ \\t]+)?(${EBENE})(?:n|en)?[ \\t]+(${WERT})((?:[ \\t]+(?:und|bis|${EBENE}|${WERT})|,[ \\t]*${WERT}){0,8})[ \\t]*(?:\\((?:[^()]|\\([^()]{0,80}\\)){1,250}\\))?[ \\t]*:?[ \\t]*(?=\\n)`, "gu");
/**
 * Fundstelle einer Begründung. Ob Paragrafen in Nummern stehen oder umgekehrt, sagt nur die Reihenfolge: Kehrt eine Ebene
 * wieder, endet alles, was seither unter ihr stand. „Zu Nummer 12“ nach „Zu Nummer 11“, „Zu § 42b“ gehört nicht zu § 42b.
 */
function begruendungsname() {
  let stand = [];
  return ([, ebene, wert, weiter]) => {
    const da = stand.findIndex(e => e.ebene === ebene);
    if (ebene === "Artikel") stand = [];
    else if (da >= 0) stand = stand.slice(0, da);
    // Eine Zählung unter einem Paragrafen beginnt bei 1; sonst zählt die Nummer den Artikel weiter.
    else if (ebene === "Nummer" && wert !== "1") stand = stand.filter(e => e.ebene === "Artikel");
    stand.push({ ebene, text: `${ebene} ${wert}${weiter.replace(/\s+/gu, " ")}` });
    return "Begründung zu " + stand.map(e => e.text).join(" ");
  };
}
function gesetzentwurf(text) {
  const grund = bereich(text, BEGRUENDUNG, [ANLAGE]), ende = grund ? grund.ab : text.length;
  const erster = /\n[ \t]*Artikel\s+1[ \t]*\n/u.exec(text.slice(0, ende)), recht = erster && { ab: erster.index, text: text.slice(erster.index, ende) };
  if (recht && !grund) recht.text = recht.text.split(new RegExp(`\\n[ \\t]*(?:${WORT_ANLAGE})?${FREMDE_STELLUNGNAHME}`, "u"))[0];
  let artikel = "", aendert = false;
  const regelungen = recht ? gegliedert(recht, /\n[ \t]*(Artikel|§)\s+(\d{1,3}[a-z]?)[ \t]*(?=\n)/gu, (m, stueck) => {
    if (m[1] === "Artikel") { aendert = /^\s*(?:Weitere\s+)?(?:Folgeä|Ä)nderung/u.test(stueck); return artikel = `Artikel ${m[2]}`; }
    // In einem Änderungsartikel ist „§ 42b“ eingefügter Text eines anderen Gesetzes, danach folgen wieder Änderungsbefehle.
    return aendert ? artikel : `${artikel ? artikel + " " : ""}§ ${m[2]}`;
  }) : [];
  if (!grund) return [...vorblatt(text), ...regelungen];
  const einzeln = gegliedert(grund, ZU, begruendungsname());
  const allgemein = { ...grund, text: grund.text.slice(0, einzeln.length ? einzeln[0].ab - grund.ab : undefined).replace(/\n[ \t]*B\.\s*Besonderer Teil[\s\S]*$/u, "").replace(/^\s*A\.\s*Allgemeiner Teil/u, m => " ".repeat(m.length)) };
  return [...vorblatt(text), ...regelungen, ...abschnitt(allgemein, "Begründung"), ...einzeln];
}

function beschlussempfehlung(text) {
  // Das Vorblatt gibt die Vorlage wieder, oft einen abgelehnten Antrag. Als Text des Ausschusses wäre es falsch zugeschrieben.
  // Mehrere Vorlagen in einem Dokument: Die Zuordnung der Abschnitte wäre nicht eindeutig.
  if (/(?<!\p{L})Zu Buchstabe [ab]\b/u.test(text)) return [];
  return [...abschnitt(bereich(text, /\n\s*Beschlussempfehlung\s*\n\s*(?=Der\s+Bundestag\s+wolle\s+beschließen)/u, [UNTERSCHRIFT]), "Beschlussempfehlung")];
}

function antwort(text, titel, anfrage) {
  const katalog = anfrage && fragenliste(anfrage), teile = katalog && antworten(text, katalog, anfrage, titel);
  if (!teile) return null;
  // Die Vorbemerkungen zählen nur, wenn die der Fragesteller vollständig mit der Anfrage übereinstimmt.
  const erste = teile[0].ab, kopf = text.slice(0, erste), von = FRAGESTELLER.exec(kopf), reg = REGIERUNG.exec(kopf);
  if (!von || (reg && reg.index < von.index)) return teile;
  const start = von.index + von[0].length, gefragt = kopf.slice(start, reg ? reg.index : undefined), wortlaut = nurFolge(gefragt.replace(EINLEITUNG, ""));
  if (wortlaut.length < 40 || !nurFolge(anfrage.slice(0, katalog.vorEnde)).endsWith(wortlaut)) return teile;
  const regierung = reg ? kopf.slice(reg.index + reg[0].length) : "";
  return [...abschnitt({ ab: start, text: gefragt }, "Vorbemerkung der Fragesteller", { sprecher: "Fragesteller" }),
    ...(reg && !zitate(anfrage, titel)(regierung) && !NOTENZEICHEN.test(regierung) && !anlagenteil(regierung, []) ? abschnitt({ ab: reg.index + reg[0].length, text: regierung }, "Vorbemerkung der Bundesregierung", { sprecher: "Bundesregierung" }) : []), ...teile];
}

function anfrage(text, titel) {
  const fund = K.nachTitel(text, titel), katalog = fund && fragenliste(fund.rest);
  if (!katalog) return null;
  const start = text.length - fund.rest.length;
  return [...abschnitt({ ab: start, text: fund.rest.slice(0, katalog.vorEnde).replace(FRAGESTELLER, m => " ".repeat(m.length)) }, "Vorbemerkung der Fragesteller", { sprecher: "Fragesteller" }),
    ...katalog.fragen.map(f => ({ art: "frage", ziffern: [String(f.nr)], abschnitt: "Frage", sprecher: "Fragesteller", ab: start + f.ab, text: f.text }))];
}

const ARTEN = { Antrag: antrag, Entschließungsantrag: antrag, Gesetzentwurf: gesetzentwurf, "Beschlussempfehlung und Bericht": beschlussempfehlung,
  Beschlussempfehlung: beschlussempfehlung, Antwort: antwort, "Kleine Anfrage": anfrage, "Große Anfrage": anfrage };

// Seite einer Textstelle: gesucht wird nur nach Buchstaben und Ziffern, weil Umbruch und Silbentrennung abweichen.
function seitensucher(text, grenzen) {
  let letzter = null;
  return (teil, stueck) => {
    if (letzter?.teil !== teil) letzter = { teil, ...folge(text.slice(teil.ab, teil.ab + teil.text.length + 400)) };
    const gesucht = nurFolge(stueck.slice(0, 200)).slice(0, 60), fund = gesucht.length >= 8 ? letzter.f.indexOf(gesucht) : -1;
    return fund < 0 || letzter.f.indexOf(gesucht, fund + 1) >= 0 ? null : grenzen.filter(g => g.ab <= teil.ab + letzter.stellen[fund]).at(-1)?.seite ?? null;
  };
}

function fundstelle(nummer, teil, seite) {
  const wo = teil.art === "antwort" ? `Antwort auf ${teil.ziffern.length > 1 ? "die Fragen" : "Frage"} ${schluss(teil.ziffern)}`
    : teil.art === "frage" ? `${teil.ziffern.length > 1 ? "Fragen" : "Frage"} ${schluss(teil.ziffern)}` : [teil.abschnitt, teil.ziffern[0]].filter(Boolean).join(" ");
  return [`BT-Drs. ${nummer}`, wo, seite && `Seite ${seite}`].filter(Boolean).join(", ");
}

const bereinigt = text => String(text || "").normalize("NFC").replace(/\r\n?/gu, "\n").replace(/\u00ad/gu, "").replace(/[\u00a0\u2000-\u200a\u202f]/gu, " ").replace(BEIWERK, " ").replace(UEBERMITTLUNG, "\n")
  .replace(/ +/gu, " ").replace(/\t+/gu, "\t").replace(/ ?\n ?/gu, "\n").replace(/\n{3,}/gu, "\n\n");

/** Nummer der Anfrage, auf die eine Antwort der Bundesregierung antwortet, oder null. Sie steht vor dem Titel. */
function anfrageNummer(text) {
  const m = /(?:^|\n)Antwort\s+der Bundesregierung\s+auf die (?:Kleine|Große) Anfrage [\s\S]{5,1500}?\n ?[–-] Drucksache (\d{2}\/\d{1,5}) [–-]/u.exec(bereinigt(String(text || "").slice(0, 4000)));
  return m ? m[1] : null;
}

/**
 * Gliederung des ganzen Textes oder `{ ok: false, grund }`. `felder` sind die gebundenen DIP-Angaben, `anfrage` ist bei
 * Antworten `{ nummer, text }` der beantworteten Anfrage.
 */
function gliedere({ nummer, felder, text, anfrage: gefragt = null }) {
  const art = felder?.dokumenttyp || "", nein = grund => ({ ok: false, grund });
  if (!Object.hasOwn(ARTEN, art)) return nein("dokumentart-ohne-gliederung");
  const roh = bereinigt(text), sichtbar = roh.replace(/\s/gu, "").length, lesbar = buchstaben(roh);
  // Gescannt oder leer: kaum Buchstaben. Beschädigt: Ersatzzeichen oder Zeichensalat.
  if (lesbar < MIN_ZEICHEN) return nein("text-leer-oder-gescannt");
  if (lesbar < sichtbar * 0.5 || (roh.match(/[\uFFFD\u0000-\u0008]/gu) || []).length > sichtbar * 0.005) return nein("text-beschaedigt");
  const s = seitenweise(roh, nummer);
  if (!s) return nein("text-anderer-drucksache");
  if (!s.koepfe && !K.nachTitel(s.text.slice(0, 3000), felder.originaltitel)) return nein("text-nicht-zugeordnet");
  let vorlage = null;
  if (art === "Antwort") {
    vorlage = gefragt && gefragt.nummer === anfrageNummer(text) && seitenweise(bereinigt(gefragt.text), gefragt.nummer);
    if (!vorlage?.koepfe) return nein("anfrage-nicht-zugeordnet");
  }
  const urheber = (felder.urheber || []).map(u => u.titel || u.bezeichnung).filter(Boolean).join(", ") || "Urheber der Drucksache";
  let teile = ARTEN[art](s.text, felder.originaltitel, vorlage?.text);
  if (!teile) return nein(art === "Antwort" ? "fragen-und-antworten-nicht-eindeutig" : "fragen-nicht-eindeutig");
  // Eine Fußnote steht im ausgelesenen Text mitten im Satz. Der betroffene Teil entfällt ganz.
  const mitNoten = noten(s.text).includes(1);
  teile = teile.filter(t => t.zu || t.art === "frage" || !(NOTENZEICHEN.test(t.text) || (mitNoten && noten(t.text).length)));
  for (const t of teile) t.sprecher ||= urheber;
  if (!teile.length) return nein("aufbau-nicht-erkannt");
  return { ok: true, nummer, art, titel: felder.originaltitel, urheber, zeichen: roh.length, seiten: s.seiten, teile,
    seite: s.seiten ? seitensucher(s.text, s.grenzen) : () => null };
}

module.exports = { gliedere, anfrageNummer, ohneTabellen, fundstelle };
