"use strict";

// Gliedert den ganzen amtlichen Text einer Bundestagsdrucksache in belegbare Teile: Forderungen und Fragen mit
// Nummer, Antworten mit der Frage, zu der sie gehören, Abschnitte und Regelungen, jeweils mit Seite, soweit die
// amtlichen Seitenköpfe sie hergeben. Reine Textarbeit: kein Abruf, kein Modell. Was sich nicht eindeutig zuordnen
// lässt, entfällt; es wird nichts ergänzt.
const K = require("./drucksachen-karte");

const MIN_ZEICHEN = 200;
const KOPF_ERSTE = /Deutscher Bundestag\s+Drucksache\s+(\d[\d ]{0,2}\/[\d ]{1,8}?)\s+\d{2}\.\s*Wahlperiode(?:\s+\d{2}\.\s?\d{2}\.\s?\d{4})?/gu;
const KOPF_GERADE = /Drucksache\s+(\d[\d ]{0,2}\/[\d ]{1,8}?)\s*[–-]\s*(\d{1,4})\s*[–-]\s*Deutscher Bundestag\s*[–-]\s*\d{2}\.\s*Wahlperiode/gu;
const KOPF_UNGERADE = /Deutscher Bundestag\s*[–-]\s*\d{2}\.\s*Wahlperiode\s*[–-]\s*(\d{1,4})\s*[–-]\s*Drucksache\s+(\d[\d ]{0,2}\/\d{1,5})/gu;
const BEIWERK = /Vorabfassung\s*[-–]\s*wird durch die lektorierte (?:Version|Fassung) ersetzt\.?|Gesamtherstellung:[^\n]*|Vertrieb:[^\n]*ISSN[^\n]*|ISSN 0722-8333/gu;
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
const ANLAGE = /\n[ \t]*(?:Anlage(?:[ \t]+\d+)?[ \t]*(?:\n|zu )|Stellungnahme des (?:Nationalen Normenkontrollrates|Bundesrates)|Gegenäußerung der Bundesregierung)/u;

const buchstaben = text => (text.match(/\p{L}/gu) || []).length;
const lueckenlos = nr => nr.length > 2 && nr.every((n, i) => Number(n) === Number(nr[0]) + i);
const schluss = nr => lueckenlos(nr) ? `${nr[0]} bis ${nr.at(-1)}` : [nr.slice(0, -1).join(", "), nr.at(-1)].filter(Boolean).join(" und ");

/** Seitenköpfe herauslösen. Ohne lückenlose Zählung ab Seite 1 bleibt die Seite offen. */
function seitenweise(roh, nummer) {
  const koepfe = [];
  for (const [muster, nr, seite] of [[KOPF_ERSTE, 1, null], [KOPF_GERADE, 1, 2], [KOPF_UNGERADE, 2, 1]])
    for (const m of roh.matchAll(muster)) koepfe.push({ ab: m.index, bis: m.index + m[0].length, nummer: m[nr].replace(/ /gu, ""), seite: seite ? Number(m[seite]) : 1 });
  koepfe.sort((a, b) => a.ab - b.ab);
  if (koepfe.some(k => k.nummer !== nummer)) return null;
  let text = "", ab = 0;
  const grenzen = [];
  for (const k of koepfe) {
    if (k.ab < ab) return null;
    text += roh.slice(ab, k.ab).replace(/[ \t]+$/u, "") + "\n";
    grenzen.push({ ab: text.length, seite: k.seite });
    ab = k.bis;
  }
  text += roh.slice(ab);
  // Steht der Kopf am Seitenende statt am Anfang, wäre jede Zuordnung um eine Seite falsch.
  const sicher = koepfe.length > 0 && koepfe[0].ab < 300 && koepfe.every((k, i) => k.seite === i + 1);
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

// Der nächste Punkt einer fortlaufenden Liste: am Zeilenanfang oder nach einem Satzzeichen, nie ein Datum.
const punkt = (nr, davor = ".?!:)“”") => new RegExp(`(?:(?:^|\\n)[ \\t]*|(?<=[${davor}][ \\t]))(?:Frage[ \\t]+)?${nr}[ ]?[.)](?!\\d)\\s+(?!${MONAT}(?!\\p{L}))`, "gu");
const letzter = (muster, text) => [...text.matchAll(muster)].at(-1) || null;

// Ab dem Fragezeichen: Nachfragen, Klammerzusätze und „Bitte …“ gehören noch zur Frage.
function frageEnde(text, ab) {
  let ende = ab + 1;
  for (;;) {
    const rest = text.slice(ende, ende + 700);
    const zusatz = /^[“”")]*\s*(?:\([^()]{0,400}\)\s*[.?]?|\(?Bitte [^.?!]{5,250}[.!]\)?)/u.exec(rest);
    if (zusatz) { ende += zusatz[0].length; continue; }
    const weiter = /^[“”")]*\s*((?:[a-z]\)\s+)?[^.!?]{3,500}\?)/u.exec(rest);
    if (!weiter || /\n\s*\d{1,3}\s?[.)]\s/u.test(weiter[0]) || /^[“”")]*\s*\d{1,3}\s?[.)]\s/u.test(weiter[0])) return ende;
    ende += weiter[0].length;
  }
}

/** Fortlaufend nummerierte Fragen ab 1 mit dem Text bis zur nächsten Frage. */
function fragen(text) {
  const funde = [];
  let naechste = 1, ab = 0;
  while (naechste < 1000) {
    const q = text.indexOf("?", ab);
    if (q < 0) break;
    const fenster = text.slice(ab, q);
    let treffer = letzter(punkt(naechste), fenster), nr = naechste;
    // Eine Aufforderung ohne Fragezeichen trägt ebenfalls eine Nummer. Ihre Grenze zur Antwort ist unklar.
    for (let k = 1; k <= 3; k++) {
      const spaeter = letzter(punkt(naechste + k), fenster);
      if (!spaeter || (treffer && spaeter.index <= treffer.index)) continue;
      if (treffer) funde.push({ nr, ab: ab + treffer.index, ungeklaert: true });
      treffer = spaeter; nr = naechste + k;
    }
    if (!treffer) { ab = q + 1; continue; }
    const start = ab + treffer.index + treffer[0].length, ende = frageEnde(text, q);
    funde.push({ nr, ab: ab + treffer.index, start, ende });
    naechste = nr + 1; ab = ende;
  }
  return funde.map((f, i) => ({ ...f, bis: funde[i + 1]?.ab ?? text.length }));
}

const GEMEINSAM = /^\s*(?:Die|Zu den) Fragen\s+(\d{1,3}[a-z]?(?:\s*(?:,|und|bis|–|-)\s*\d{1,3}[a-z]?)+)[^.]{0,200}?beantwortet\.\s*/u;
function gemeinsam(antwort) {
  const m = GEMEINSAM.exec(antwort);
  if (!m) return null;
  const nummern = [];
  for (const teil of m[1].matchAll(/(bis|–|-)?\s*(\d{1,3})[a-z]?/gu)) {
    const n = Number(teil[2]), vorher = nummern.at(-1);
    if (teil[1] && vorher) for (let k = vorher + 1; k < n && k - vorher < 200; k++) nummern.push(k);
    if (n !== vorher) nummern.push(n);
  }
  return { nummern, laenge: m[0].length };
}

// Unterfragen, die erst nach einer Teilantwort folgen („b) Wie viele …?“), wechseln erneut den Sprecher.
function teilantworten(text, ab, bis, nr) {
  const teile = [], muster = /\n[ \t]*([a-z])\)\s+([^?]{5,600}\?)/gu, bereich = text.slice(ab, bis);
  let stand = { ziffer: String(nr), frage: null, ab };
  for (const m of bereich.matchAll(muster)) {
    if (/[.!]\s+\p{Lu}/u.test(m[2])) continue;
    const start = ab + m.index;
    teile.push({ ...stand, bis: start });
    const fragezeichen = start + m[0].length - 1, ende = Math.min(frageEnde(text, fragezeichen), bis);
    stand = { ziffer: `${nr}${m[1]}`, frage: { ab: start, bis: ende }, ab: ende };
  }
  return [...teile, { ...stand, bis }];
}

function antworten(text, basis) {
  const teile = [];
  let offen = [];
  const frageTeil = (ziffer, ab, bis) => ({ art: "frage", ziffern: [ziffer], abschnitt: "Frage", sprecher: "Fragesteller", ab: basis + ab, text: text.slice(ab, bis) });
  for (const f of fragen(text)) {
    if (f.ungeklaert) { offen = []; continue; }
    offen.push(frageTeil(String(f.nr), f.start, f.ende));
    if (text.slice(f.ende, f.bis).trim().length < 2) continue;
    for (const t of teilantworten(text, f.ende, f.bis, f.nr)) {
      const gruppe = t.frage ? [frageTeil(t.ziffer, t.frage.ab, t.frage.bis)] : offen;
      let antwort = text.slice(t.ab, t.bis), ab = t.ab;
      const mehrere = gemeinsam(antwort);
      if (mehrere) { antwort = antwort.slice(mehrere.laenge); ab += mehrere.laenge; }
      // Ohne ausdrückliche gemeinsame Beantwortung gehört die Antwort nur zur letzten Frage.
      const zu = t.frage ? gruppe : gruppe.filter((g, i) => i === gruppe.length - 1 || mehrere?.nummern.includes(Number(g.ziffern[0])));
      if (!antwort.trim()) { teile.push(...gruppe); continue; }
      teile.push(...gruppe, { art: "antwort", ziffern: zu.flatMap(g => g.ziffern), zu, abschnitt: "Antwort", sprecher: "Bundesregierung", ab: basis + ab, text: antwort });
    }
    offen = [];
  }
  return [...teile, ...offen];
}

const bereich = (text, von, bis, ab = 0) => {
  const m = von.exec(text.slice(ab));
  if (!m) return null;
  const start = ab + m.index + m[0].length, rest = text.slice(start);
  const ende = Math.min(...[].concat(bis || []).map(b => rest.search(b)).filter(i => i >= 0), rest.length);
  return { ab: start, bis: start + ende, text: rest.slice(0, ende) };
};
const abschnitt = (fund, name, mehr = {}) => fund && fund.text.trim() ? [{ art: "abschnitt", ziffern: [], abschnitt: name, ab: fund.ab, text: fund.text, ...mehr }] : [];

function forderungen(fund) {
  const punkte = [];
  for (let n = 1, ab = 0; ; n++) {
    const muster = punkt(n, ";.,:"), rest = fund.text.slice(ab);
    // „Nummer\n2. Halbsatz“: Vor einem Listenpunkt endet der vorige mit Satzzeichen, „und“ oder „sowie“.
    const m = [...rest.matchAll(muster)].find(t => n === 1 ? !rest.slice(0, t.index).trim() : /(?:[;.,:]|(?<!\p{L})(?:und|sowie|oder))\s*$/u.test(rest.slice(0, t.index)));
    if (!m) break;
    punkte.push({ nr: n, ab: ab + m.index, start: ab + m.index + m[0].length });
    ab = punkte.at(-1).start;
  }
  if (!punkte.length) return abschnitt(fund, "Forderung", { art: "forderung" });
  return punkte.map((p, i) => ({ art: "forderung", ziffern: [String(p.nr)], abschnitt: "Forderung", ab: fund.ab + p.start,
    text: fund.text.slice(p.start, punkte[i + 1]?.ab).replace(/[,;]?\s*(?:und|sowie|oder)?\s*$/u, m => /;/u.test(m) ? ";" : "").replace(/(?<![.;!?])$/u, ";") }));
}

const AUFFORDERUNG = /(?:fordert|ersucht)\s+die\s+Bundesregierung[^:.]{0,160}?\sauf\s*,?\s*:?/u;
function antrag(text) {
  const grund = bereich(text, BEGRUENDUNG), ende = grund ? grund.ab : text.length, haupt = text.slice(0, ende);
  const feststellung = bereich(haupt, /Der\s+(?:Deutsche\s+)?Bundestag\s+wolle\s+beschließen:\s*(?:I\.\s*)?(?:Der\s+(?:Deutsche\s+)?Bundestag\s+stellt\s+fest:?)?/u,
    [/(?:^|\n|(?<=[.] ))\s*II\.\s/u, /Der\s+(?:Deutsche\s+)?Bundestag\s+fordert/u, UNTERSCHRIFT]);
  // Die förmliche Aufforderung steht vor einer Liste; dieselben Worte im Fließtext der Feststellung zählen nicht.
  const formel = [...haupt.matchAll(new RegExp(AUFFORDERUNG.source, "gu"))];
  const start = formel.find(m => /^\s*1\s?\.\s/u.test(haupt.slice(m.index + m[0].length))) || formel.find(m => m.index >= (feststellung?.bis ?? 0));
  const liste = start && { ab: start.index + start[0].length, text: haupt.slice(start.index + start[0].length).split(UNTERSCHRIFT)[0].split(/\n\s*Begründung/u)[0] };
  return [...abschnitt(feststellung, "Feststellung"), ...(liste ? forderungen(liste) : []), ...abschnitt(grund && bereich(text, BEGRUENDUNG, [UNTERSCHRIFT, ANLAGE]), "Begründung")];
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
    const ab = m.index + m[0].length, benannt = name(m);
    // Die Überschrift der Regelung ist kein Satz und gehört nicht vor ihren ersten.
    const text = fund.text.slice(ab, marken[i + 1]?.index).replace(/^\s*[^\n]{1,160}(?<![.!?;:,])\n(?=[ \t]*(?:\p{Lu}|\(\d))/u, "\n");
    return text.trim() ? [{ art: "regelung", ziffern: [], abschnitt: benannt, ab: fund.ab + ab, text }] : [];
  });
}
function gesetzentwurf(text) {
  const grund = bereich(text, BEGRUENDUNG, [ANLAGE]), ende = grund ? grund.ab : text.length;
  const erster = /\n[ \t]*Artikel\s+1[ \t]*\n/u.exec(text.slice(0, ende)), recht = erster && { ab: erster.index, text: text.slice(erster.index, ende) };
  let artikel = "";
  const regelungen = recht ? gegliedert(recht, /\n[ \t]*(Artikel|§)\s+(\d{1,3}[a-z]?)[ \t]*(?=\n)/gu, m => {
    if (m[1] === "Artikel") return artikel = `Artikel ${m[2]}`;
    return `${artikel ? artikel + " " : ""}§ ${m[2]}`;
  }) : [];
  if (!grund) return [...vorblatt(text), ...regelungen];
  const einzeln = gegliedert(grund, /\n[ \t]*Zu\s+(Artikel|§|Nummer|Buchstabe)\s+(\d{1,3}[a-z]?|[a-z]{1,2})(?:[ \t]*\([^()\n]{1,120}\))?[ \t]*(?=\n)/gu, (() => {
    const stand = {};
    return m => {
      const ebenen = ["Artikel", "§", "Nummer", "Buchstabe"], tiefe = ebenen.indexOf(m[1]);
      ebenen.slice(tiefe).forEach(e => delete stand[e]);
      stand[m[1]] = m[2];
      return "Begründung zu " + ebenen.filter(e => stand[e]).map(e => `${e} ${stand[e]}`).join(" ");
    };
  })());
  const allgemein = { ...grund, text: grund.text.slice(0, einzeln.length ? einzeln[0].ab - grund.ab : undefined).replace(/\n[ \t]*B\.\s*Besonderer Teil[\s\S]*$/u, "").replace(/^\s*A\.\s*Allgemeiner Teil/u, m => " ".repeat(m.length)) };
  return [...vorblatt(text), ...regelungen, ...abschnitt(allgemein, "Begründung"), ...einzeln];
}

function beschlussempfehlung(text) {
  // Mehrere Vorlagen in einem Dokument: Die Zuordnung der Abschnitte wäre nicht eindeutig.
  if (/(?<!\p{L})Zu Buchstabe [ab]\b/u.test(text)) return [];
  return [...vorblatt(text), ...abschnitt(bereich(text, /\n\s*Beschlussempfehlung\s*\n\s*(?=Der\s+Bundestag\s+wolle\s+beschließen)/u, [UNTERSCHRIFT]), "Beschlussempfehlung")];
}

function antwort(text) {
  const von = FRAGESTELLER.exec(text), reg = REGIERUNG.exec(text);
  const start = Math.max(von ? von.index + von[0].length : 0, reg ? reg.index + reg[0].length : 0), rest = text.slice(start);
  const ende = rest.search(ANLAGE), teile = antworten(ende < 0 ? rest : rest.slice(0, ende), start);
  const erste = teile[0]?.ab ?? text.length;
  return [...(von ? abschnitt({ ab: von.index + von[0].length, text: text.slice(von.index + von[0].length, reg && reg.index > von.index ? reg.index : erste) }, "Vorbemerkung der Fragesteller", { sprecher: "Fragesteller" }) : []),
    ...(reg ? abschnitt({ ab: reg.index + reg[0].length, text: text.slice(reg.index + reg[0].length, erste) }, "Vorbemerkung der Bundesregierung", { sprecher: "Bundesregierung" }) : []), ...teile];
}

function anfrage(text, titel) {
  const fund = K.nachTitel(text, titel);
  if (!fund) return [];
  const start = text.length - fund.rest.length, teile = antworten(fund.rest.split(UNTERSCHRIFT)[0], start).filter(t => t.art === "frage");
  const vor = text.slice(start, teile[0]?.ab).replace(FRAGESTELLER, m => " ".repeat(m.length)).replace(/Wir fragen die Bundesregierung:?\s*(?:1\s?[.)]\s*)?$/u, "").replace(/\n\s*1\s?[.)]\s*$/u, "");
  return [...abschnitt({ ab: start, text: vor }, "Vorbemerkung der Fragesteller", { sprecher: "Fragesteller" }), ...teile];
}

const ARTEN = { Antrag: antrag, Entschließungsantrag: antrag, Gesetzentwurf: gesetzentwurf, "Beschlussempfehlung und Bericht": beschlussempfehlung,
  Beschlussempfehlung: beschlussempfehlung, Antwort: antwort, "Kleine Anfrage": anfrage, "Große Anfrage": anfrage };

// Seite einer Textstelle: gesucht wird nur nach Buchstaben und Ziffern, weil Umbruch und Silbentrennung abweichen.
function seitensucher(text, grenzen) {
  const zeichen = [], stellen = [];
  for (let i = 0; i < text.length; i++) if (/[\p{L}\p{N}]/u.test(text[i])) { zeichen.push(text[i].toLowerCase()); stellen.push(i); }
  const folge = zeichen.join("");
  return (ab, stueck) => {
    let lo = 0, hi = stellen.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (stellen[m] < ab) lo = m + 1; else hi = m; }
    const gesucht = (stueck.slice(0, 200).toLowerCase().match(/[\p{L}\p{N}]/gu) || []).slice(0, 60).join("");
    const fund = gesucht.length >= 8 ? folge.indexOf(gesucht, lo) : -1;
    return fund < 0 || fund - lo > 200000 ? null : grenzen.filter(g => g.ab <= stellen[fund]).at(-1)?.seite ?? null;
  };
}

function fundstelle(nummer, teil, seite) {
  const wo = teil.art === "antwort" ? `Antwort auf ${teil.ziffern.length > 1 ? "die Fragen" : "Frage"} ${schluss(teil.ziffern)}`
    : [teil.abschnitt, teil.ziffern[0]].filter(Boolean).join(" ");
  return [`BT-Drs. ${nummer}`, wo, seite && `Seite ${seite}`].filter(Boolean).join(", ");
}

/** Gliederung des ganzen Textes oder `{ ok: false, grund }`. `felder` sind die gebundenen DIP-Angaben. */
function gliedere({ nummer, felder, text }) {
  const art = felder?.dokumenttyp || "", nein = grund => ({ ok: false, grund });
  if (!Object.hasOwn(ARTEN, art)) return nein("dokumentart-ohne-gliederung");
  const roh = String(text || "").normalize("NFC").replace(/\r\n?/gu, "\n").replace(/\u00ad/gu, "").replace(/[\u00a0\u2000-\u200a\u202f]/gu, " ").replace(BEIWERK, " ")
    .replace(/ +/gu, " ").replace(/\t+/gu, "\t").replace(/ ?\n ?/gu, "\n").replace(/\n{3,}/gu, "\n\n");
  const sichtbar = roh.replace(/\s/gu, "").length;
  // Gescannt oder leer: kaum Buchstaben. Beschädigt: Ersatzzeichen oder Zeichensalat.
  if (buchstaben(roh) < MIN_ZEICHEN) return nein("text-leer-oder-gescannt");
  if (buchstaben(roh) < sichtbar * 0.5 || (roh.match(/[\uFFFD\u0000-\u0008]/gu) || []).length > sichtbar * 0.005) return nein("text-beschaedigt");
  const s = seitenweise(roh, nummer);
  if (!s) return nein("text-anderer-drucksache");
  if (!s.koepfe && !K.nachTitel(s.text.slice(0, 3000), felder.originaltitel)) return nein("text-nicht-zugeordnet");
  const urheber = (felder.urheber || []).map(u => u.titel || u.bezeichnung).filter(Boolean).join(", ") || "Urheber der Drucksache";
  const teile = ARTEN[art](s.text, felder.originaltitel);
  // Antworten verweisen auf ihre Frage; die Teile bleiben deshalb dieselben Objekte.
  for (const t of teile) t.sprecher ||= urheber;
  if (!teile.length) return nein("aufbau-nicht-erkannt");
  return { ok: true, nummer, art, titel: felder.originaltitel, urheber, zeichen: roh.length, seiten: s.seiten, teile,
    seite: s.seiten ? seitensucher(s.text, s.grenzen) : () => null };
}

module.exports = { gliedere, ohneTabellen, fundstelle };
