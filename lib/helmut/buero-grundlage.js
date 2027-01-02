"use strict";

// Mehr Text für einen Büroentwurf, nur aus amtlichen Bundestagsdrucksachen und Plenarreden aus DIP.
// Gelesen wird ausschließlich bereits gespeicherter Text, erst wenn jemand einen Entwurf beauftragt.
// Tagespaket und Quellenbindung bleiben unverändert: Der gebundene Auszug steht weiter vorn, die
// Absätze kommen daneben. Kein Abruf, kein Modell. Jede Unklarheit ergibt null, dann gilt wie bisher nur der Auszug.
// Mit HELMUT_DRUCKSACHEN_VOLLTEXT=on liest der Entwurf zuerst das ganze Dokument (drucksache-volltext.js) und nimmt
// daraus die passenden Abschnitte mit Fundstelle, bei gleicher Obergrenze. Gelingt das nicht, gilt der Weg oben mit Hinweis.
const Dip = require("./dip-quellfelder");
const K = require("./drucksachen-karte");
const Q = require("./quellen-auszug");
const { protokollGrund } = require("./redact");

// Obergrenze je Entwurf, der gebundene Auszug zählt mit.
const MAX_ZEICHEN = 6000;
const ABSATZ_ZEICHEN = 600;
const ZEITGRENZE_MS = 2000;
const RD = /^rd-[a-f0-9]{64}$/;
const REDE = /^https:\/\/dip\.bundestag\.de\/aktivit%C3%A4t\/-\/[1-9]\d{0,14}$/u;

// Maßgeblich bleibt die Rechteliste. Andere freie Quellen und Bundesratsdrucksachen sind hier nicht gemeint.
const erlaubt = url => Boolean(K.drucksache(url) || REDE.test(String(url || "")))
  && require("./quellenrechte").recht(url).nutzung === "frei";

const FRAGESTELLER = { von: K.FRAGESTELLER, abschnitt: "Vorbemerkung der Fragesteller", sprecher: "Fragesteller", bis: K.FRAGETEIL };
const BEGRUENDUNG = { von: /(?<!\p{L})Begründung:? (?=\p{Lu})/u, abschnitt: "Begründung" };
const KOSTEN = { von: /(?<!\p{L})[DE]\. (?:Kosten|Haushaltsausgaben ohne Erfüllungsaufwand|Erfüllungsaufwand) /u, abschnitt: "Kosten",
  bis: /(?<!\p{L})[EF]\. \p{Lu}|(?<!\p{L})Beschlussempfehlung (?=Der (?:Deutsche )?Bundestag wolle)/u };
const loesung = { von: /(?<!\p{L})B\. Lösung(?:; Nutzen)? /u, abschnitt: "Lösung", bis: /(?<!\p{L})C\. Alternativen/u };
const problem = { von: /(?<!\p{L})A\. Problem(?: und Ziel)? /u, abschnitt: "Problem", bis: /(?<!\p{L})B\. Lösung/u };
const ANTRAG = [
  { von: /Der (?:Deutsche )?Bundestag wolle beschließen: (?:I\. )?(?:Der (?:Deutsche )?Bundestag stellt fest:? )?/u, abschnitt: "Feststellung",
    bis: /(?<!\p{L})II\. |Der (?:Deutsche )?Bundestag fordert/u },
  { von: /Der (?:Deutsche )?Bundestag fordert die Bundesregierung[^:.]{0,160}? auf,?:? /u, abschnitt: "Forderung", bis: BEGRUENDUNG.von },
  BEGRUENDUNG];
// Nur Dokumentarten mit bekanntem Aufbau. In Regierungsantworten wechseln Frage und Antwort ab der
// ersten Frage den Sprecher; dieser Teil bleibt weg.
const AUFBAU = {
  Antrag: ANTRAG, Entschließungsantrag: ANTRAG,
  Gesetzentwurf: [problem, loesung, KOSTEN],
  "Beschlussempfehlung und Bericht": [problem, loesung, KOSTEN],
  Antwort: [FRAGESTELLER, { von: K.REGIERUNG, abschnitt: "Vorbemerkung der Bundesregierung", sprecher: "Bundesregierung", bis: K.FRAGETEIL }]
};
const GEWICHT = { Forderung: 6, Fragen: 4, Lösung: 4, Kosten: 4, Begründung: 3, Problem: 3 };
const ZAHL = /\d[\d.,]*\s*(?:%|Prozent|Euro|€|Mio|Mrd|Million|Milliarde)|\d{1,3}(?:[. ]\d{3})+/u;
const FRIST = /(?<!\p{L})(?:bis (?:zum|Ende|spätestens)|spätestens|innerhalb|Frist|ab dem|zum \d{1,2}\.|in Kraft)(?!\p{L})/u;
// Nach einer ausgelassenen Stelle fehlt diesen Satzanfängen ihr Bezug.
const BEZUG = /^(?:[a-z]\) |(?:(?:Statt|Trotz|Nach|Mit|Durch|Bei|In) )?(?:Dies|Diese[mnrs]?|dies|diese[mnrs]?|Dort|Dabei|Damit|Dadurch|Daher|Deshalb|Dafür|Dagegen|Dazu|Darüber|Davon|Er|Sie|Es|Ihre?|Seine?|Zugleich|Zudem|Auch|Jedoch|Denn|Sonst|Andernfalls|Ersteres?|Letztere)(?!\p{L}))/u;

// Kopf der ersten Seite. Der PDF-Leser liefert ihn oft erst am Seitenende, mitten im Satz.
const KOPF = /Deutscher Bundestag Drucksache ([\d ]{1,4}\/[\d ]{1,8}?) \d{2}\. ?Wahlperiode(?: \d{2}\. ?\d{2}\. ?\d{4})?/gu;
const einreihig = text => K.lesbar(text)
  // Fundstellen im Netz zerreißen jeden Satz; als Klammerzusatz entfallen sie samt Klammer.
  .replace(/\s*\([^()]*(?:https?:|www\.)[^()]*\)/gu, "").replace(/\s+/gu, " ").trim();

const schneide = (text, von, bis) => {
  const start = von.exec(text);
  if (!start) return null;
  const rest = text.slice(start.index + start[0].length), ende = bis ? rest.search(bis) : -1;
  // Hinter Ort und Datum stehen nur noch Unterschriften.
  return (ende < 0 ? rest : rest.slice(0, ende)).split(/(?<!\p{L})Berlin, den /u)[0].trim();
};

function abschnitte(text, art, titel) {
  if (/Anfrage$/u.test(art)) {
    const rest = K.nachTitel(text, titel)?.rest.replace(new RegExp(`^${K.FRAGESTELLER.source}`, "u"), "").trim();
    if (!rest) return [];
    const ab = rest.search(K.FRAGETEIL);
    return [{ abschnitt: FRAGESTELLER.abschnitt, sprecher: "Fragesteller", text: ab < 0 ? rest : rest.slice(0, ab) },
      ...(ab < 0 || !/^(?:Wir fragen| ?1 ?\.)/u.test(rest.slice(ab)) ? [] : [{ abschnitt: "Fragen", sprecher: "Fragesteller",
        text: rest.slice(ab).replace(/^Wir fragen die Bundesregierung:? /u, "").split(/(?<!\p{L})Berlin, den /u)[0] }])];
  }
  // Mehrere Vorlagen in einem Dokument: Die Zuordnung der Absätze wäre nicht eindeutig.
  if (/(?<!\p{L})Zu Buchstabe [ab]\b/u.test(text)) return [];
  return (AUFBAU[art] || []).flatMap(({ von, bis, ...rest }) => {
    const teil = schneide(text, von, bis);
    return teil ? [{ ...rest, text: teil }] : [];
  });
}

// Nummerierte Forderungen und Fragen sind je Punkt eine Einheit, auch wenn sie mit Semikolon enden.
const einheiten = ({ abschnitt, text }) => ["Forderung", "Fragen"].includes(abschnitt)
  ? text.split(/(?<=;) (?=(?:\d{1,2}\.|[a-z]\)) )|(?<=[?.]) (?=\d{1,2}\. \p{Lu})/u).flatMap(Q.saetze) : Q.saetze(text);
const klammernOffen = satz => {
  const ohneBuchstaben = satz.replace(/(?<!\p{L})[a-z]\)/gu, "");
  return (ohneBuchstaben.match(/\(/gu) || []).length !== (ohneBuchstaben.match(/\)/gu) || []).length;
};

// Zusammenhängende ganze Sätze. Ein unlesbarer oder ungeklärt belasteter Satz beendet den Absatz.
// Ohne `quelle` stammt der Satz wörtlich aus dem gerade gelesenen ganzen Dokument und ist dort selbst belegt.
function absaetzeAus(teil, quelle) {
  const S = require("./briefing-sachbelege"), out = [];
  let offen = [], luecke = false, vorher = null;
  // `vorher`: der Absatz, an den dieser lückenlos anschließt.
  const fertig = () => {
    const text = offen.join(" ");
    offen = [];
    if (text.length < 40) { vorher = null; return; }
    out.push({ ...teil, text, vorher });
    vorher = out.at(-1);
  };
  for (const roh of einheiten(teil)) {
    const satz = roh.trim();
    if (!satz) continue;
    if (!/[.!?;][“”"'’»)]*$/u.test(satz) || klammernOffen(satz) || K.UNSAUBER.test(satz) || (luecke && BEZUG.test(satz)) || (quelle && !S.kritischerLageAbsatzBelegt(satz, quelle))) {
      fertig(); vorher = null; luecke = true; continue;
    }
    luecke = false;
    if (offen.length && offen.join(" ").length + satz.length + 1 > ABSATZ_ZEICHEN) fertig();
    offen.push(satz);
  }
  fertig();
  return out;
}

const wert = a => (GEWICHT[a.abschnitt] || 2) + (ZAHL.test(a.text) ? 2 : 0) + (FRIST.test(a.text) ? 2 : 0);

/** Passende Absätze eines gespeicherten Dokuments in Dokumentreihenfolge oder []. */
function waehle({ dokument, text, belegt = 0 }) {
  const felder = Dip.lese(dokument);
  if (!felder || !erlaubt(dokument.url)) return [];
  const roh = einreihig(text), nummer = K.drucksache(dokument.url), inhalt = roh.replace(KOPF, " ").replace(/\s+/gu, " ").trim();
  let teile;
  if (nummer) {
    // Der Text muss dieses Dokument sein: Nennt ein Seitenkopf die Nummer, entscheidet sie, sonst der Titel am Anfang.
    const koepfe = [...roh.matchAll(KOPF)].map(m => m[1].replace(/ /gu, ""));
    if (koepfe.length ? koepfe.some(k => k !== nummer) : !K.nachTitel(inhalt.slice(0, 1500), felder.originaltitel)) return [];
    const urheber = (felder.urheber || []).map(u => u.titel || u.bezeichnung).filter(Boolean).join(", ");
    teile = abschnitte(inhalt, felder.dokumenttyp || "", felder.originaltitel).map(t => ({ sprecher: urheber || "Urheber der Drucksache", ...t }));
  } else {
    if (!felder.rede) return [];
    teile = [{ abschnitt: "Rede im Plenum", sprecher: [felder.rede.redner, felder.rede.rolle && `(${felder.rede.rolle})`].filter(Boolean).join(" "), text: inhalt }];
  }
  const quelle = { titel: felder.originaltitel, auszug: inhalt, url: dokument.url };
  const alle = teile.flatMap(teil => absaetzeAus(teil, quelle)), gewaehlt = new Set();
  let rest = MAX_ZEICHEN - belegt;
  // Reicht der Platz nicht, gehen Forderungen, Zahlen und Fristen vor; gelesen wird in Dokumentreihenfolge.
  for (const a of [...alle].sort((x, y) => wert(y) - wert(x))) if (a.text.length < rest) { gewaehlt.add(a); rest -= a.text.length + 1; }
  const ausgabe = [];
  let davor = null;
  for (const a of alle) {
    const anschluss = a.vorher && a.vorher === davor;
    if (!gewaehlt.has(a) || (a.vorher && !anschluss && BEZUG.test(a.text))) continue;
    if (anschluss) ausgabe.at(-1).text += " " + a.text;
    else ausgabe.push({ abschnitt: a.abschnitt, sprecher: a.sprecher, text: a.text });
    davor = a;
  }
  return ausgabe;
}

const JE_TEIL = 3;
const FRAGE_ZEICHEN = 900;
const GEWICHT_TEIL = { forderung: 6, antwort: 4, regelung: 1 };
// Wo die Regierung nichts weiß oder ausweicht, setzt eine weiterführende Anfrage an.
const OHNE_ANTWORT = /(?:liegen|liegt|hat|verfügt)[^.]{0,80}(?:keine|nicht)[^.]{0,40}(?:Erkenntnis|Kenntnis|Daten|Angaben|Informationen|Statistik|vor)|nicht (?:gesondert |statistisch )?(?:erfasst|erhoben)/u;
const FUELLWORT = new Set(["ausschuss", "deutscher", "bundestag", "politik", "sowie", "fragen", "angelegenheiten"]);

// Themen und Land des Mandats ordnen nur die Auswahl im öffentlichen Dokument. Sie verlassen den Server nicht.
function stichwoerter(profil = {}) {
  const felder = [profil.committees, profil.committee, profil.ausschuesse, profil.deputyCommittees, profil.stellvertretende_ausschuesse,
    profil.focusTopics, profil.reportingTopics, profil.state || profil.bundesland].flat().filter(v => typeof v === "string");
  return [...new Set(felder.flatMap(v => v.toLocaleLowerCase("de").match(/[\p{L}]{5,}/gu) || []))].filter(w => !FUELLWORT.has(w)).slice(0, 60);
}

/** Passende Abschnitte eines gegliederten Dokuments mit Fundstelle, in Dokumentreihenfolge. Eine Antwort steht nie ohne ihre Frage. */
function waehleAbschnitte({ gliederung, belegt = 0, kanal = "", profil = {} }) {
  const { ohneTabellen, fundstelle } = require("./drucksache-gliederung");
  const worte = stichwoerter(profil), alle = [], fragen = new Map();
  let tabelle = false;
  for (const teil of gliederung.teile) {
    if (teil.art === "frage") {
      const text = einreihig(teil.text);
      fragen.set(teil, text.length > FRAGE_ZEICHEN || K.UNSAUBER.test(text) ? null : { teil, abschnitt: `Frage ${teil.ziffern.join(", ")}`, sprecher: teil.sprecher, text });
      if (gliederung.art !== "Antwort" && fragen.get(teil)) alle.push({ ...fragen.get(teil), vorher: null, wert: 4, zu: [] });
      continue;
    }
    const ohne = ohneTabellen(teil.text), zu = (teil.zu || []).map(f => fragen.get(f));
    tabelle ||= ohne.tabelle;
    // Eine unlesbare Frage nähme der Antwort ihren Gegenstand.
    if (zu.some(f => !f)) continue;
    const name = teil.art === "antwort" ? `Antwort auf Frage ${teil.ziffern.join(", ")}` : [teil.abschnitt, teil.ziffern[0]].filter(Boolean).join(" ");
    for (const [i, stueck] of ohne.teile.entries()) for (const a of absaetzeAus({ abschnitt: teil.abschnitt, sprecher: teil.sprecher, text: einreihig(stueck) }, null)) {
      // Hinter einer ausgelassenen Tabelle fehlt einem Rückbezug sein Gegenstand.
      if (i > 0 && !a.vorher && (BEZUG.test(a.text) || /^\p{Ll}/u.test(a.text))) continue;
      const klein = a.text.toLocaleLowerCase("de"), inhalt = `${klein} ${zu.map(f => f.text.toLocaleLowerCase("de")).join(" ")}`;
      alle.push({ teil, abschnitt: name, sprecher: a.sprecher, text: a.text, roh: a, vorher: a.vorher, zu,
        wert: (GEWICHT_TEIL[teil.art] ?? GEWICHT[teil.abschnitt] ?? 2) + (ZAHL.test(a.text) ? 2 : 0) + (FRIST.test(a.text) ? 2 : 0)
          + 2 * Math.min(3, worte.filter(w => inhalt.includes(w)).length) + (kanal === "kleine_anfrage" && teil.art === "antwort" && OHNE_ANTWORT.test(a.text) ? 3 : 0) });
    }
  }
  const gewaehlt = new Set(), gefragt = new Set(), jeTeil = new Map();
  let rest = MAX_ZEICHEN - belegt;
  for (const a of [...alle].sort((x, y) => y.wert - x.wert)) {
    const neueFragen = a.zu.filter(f => !gefragt.has(f)), kosten = a.text.length + 1 + neueFragen.reduce((n, f) => n + f.text.length + 1, 0);
    if (kosten >= rest || (jeTeil.get(a.teil) || 0) >= JE_TEIL) continue;
    // Beginnt der Absatz mit einem Rückbezug, muss sein Vorgänger dabei sein.
    if (a.vorher && BEZUG.test(a.text) && ![...gewaehlt].some(g => g.roh === a.vorher)) continue;
    gewaehlt.add(a); neueFragen.forEach(f => gefragt.add(f)); rest -= kosten; jeTeil.set(a.teil, (jeTeil.get(a.teil) || 0) + 1);
  }
  const absaetze = [], gestellt = new Set();
  const ausgabe = ({ teil, abschnitt, sprecher, text }) => ({ abschnitt, sprecher, text, fundstelle: fundstelle(gliederung.nummer, teil, gliederung.seite(teil, text)) });
  let davor = null;
  for (const a of alle) {
    if (!gewaehlt.has(a)) continue;
    for (const f of a.zu) if (!gestellt.has(f)) { gestellt.add(f); absaetze.push(ausgabe(f)); davor = null; }
    const neu = ausgabe(a);
    if (davor && a.vorher && a.vorher === davor.roh && absaetze.at(-1).fundstelle === neu.fundstelle) absaetze.at(-1).text += " " + a.text;
    else absaetze.push(neu);
    davor = a;
  }
  return { absaetze, tabelle };
}

/**
 * Lädt die Absätze zur gebundenen Quelle eines Büroanlasses. `items` stammen aus dem Briefing, das der Server
 * gerade für dieses Mandat gebaut hat; aus der Anfrage des Browsers kommt keine Dokumentkennung.
 */
async function lade({ decision, items, storage, zeitgrenzeMs = ZEITGRENZE_MS, kanal = "", profil = {}, env = process.env, volltext = require("./drucksache-volltext") }) {
  const ziel = decision?.primarySource;
  if (!ziel || !erlaubt(ziel.url)) return null;
  // Mit Volltextweg ist jede Lücke sichtbar: Der Entwurf erfährt, dass er nur den Auszug kennt.
  const ganzGewollt = volltext.aktiv(env) && Boolean(K.drucksache(ziel.url));
  const nurAuszug = ganzGewollt ? { url: ziel.url, absaetze: [], umfang: "auszug" } : null;
  const treffer = (items || []).filter(i => i?.vorgangId === decision.vorgangId && i.knowledgeObjectId === decision.knowledgeObjectId);
  const quelle = treffer.length === 1 ? treffer[0].sources?.find(q => q?.url === ziel.url) : null, beleg = quelle?.dipDokumentbeleg;
  if (!RD.test(beleg?.documentId || "") || beleg.url !== ziel.url || quelle.title !== ziel.title) return nurAuszug;
  let uhr;
  const gebunden = async ablage => {
    const docs = await ablage.getRawDocumentsByIds([beleg.documentId], { requireArray: true });
    const dokument = docs.length === 1 && docs[0].id === beleg.documentId ? docs[0] : null;
    return dokument && dokument.url === ziel.url && Dip.lese(dokument)?.hash === beleg.quellfelderHash ? dokument : null;
  };
  const lesen = async () => {
    const ablage = storage || require("./storage"), O = require("./originaltexte");
    const dokument = await gebunden(ablage);
    if (!dokument) return null;
    const absaetze = waehle({ dokument, text: await O.gelesenerText(dokument, O.belegleser(ablage)), belegt: String(ziel.excerpt || "").length });
    return absaetze.length ? { url: ziel.url, absaetze } : null;
  };
  const begrenzt = async arbeit => {
    try {
      return await Promise.race([arbeit(), new Promise(fertig => { uhr = setTimeout(fertig, zeitgrenzeMs, null); })]);
    } catch {
      console.warn("[buero-grundlage] Gespeicherter Originaltext nicht lesbar; der Entwurf nutzt nur den Auszug");
      return null;
    } finally { clearTimeout(uhr); }
  };
  if (!ganzGewollt) return begrenzt(lesen);
  const dokument = await begrenzt(() => gebunden(storage || require("./storage")));
  const ganz = dokument ? await volltext.gliederung({ dokument, env }) : { ok: false, grund: "dokument-nicht-gebunden" };
  if (ganz.ok) {
    const { absaetze, tabelle } = waehleAbschnitte({ gliederung: ganz, belegt: String(ziel.excerpt || "").length, kanal, profil });
    if (absaetze.length) return { url: ziel.url, absaetze, umfang: "volltext", tabelle };
  }
  console.warn(`[buero-grundlage] Nur Auszug: ${protokollGrund(ganz.ok ? "keine-passenden-abschnitte" : ganz.grund)}`);
  return { ...nurAuszug, ...(dokument ? await begrenzt(lesen) : null) };
}

module.exports = { MAX_ZEICHEN, erlaubt, waehle, waehleAbschnitte, lade };
