"use strict";
// Öffentliche Aufträge aus dem Bekanntmachungsservice des Bundes, je Bundestagswahlkreis.
// Lizenz CC0 laut „4. Lizenz“ in https://oeffentlichevergabe.de/ui/de/publicationPolicy
// Der Wahlkreis kommt aus dem Profil, seine Orte aus der amtlichen Gemeindeliste (seeds/wahlkreis-orte.json).
// Namen von Menschen werden nicht übernommen: Bieter, Gewinner, Beschreibungen und Kontakte werden gar nicht erst gelesen.
const zlib = require("node:zlib"), { isDeepStrictEqual } = require("node:util");
const { hash } = require("./briefing-speicher");

const HOST = "oeffentlichevergabe.de", EXPORT = `https://${HOST}/api/notice-exports`, FORMAT = "csv.zip";
const ID = "oeffentliche-auftraege", NAME = "Bekanntmachungsservice des Bundes", LIZENZ = "https://creativecommons.org/publicdomain/zero/1.0/deed.de";
const QUELLEN_ID = new RegExp(`^${ID}-wk-([1-9]\\d{0,2})$`);
// Größe der Tagesdatei, gemessen am 31.12.2026 mit je einem Abruf: Mo 07.12. 0,07 MB, Di 08.12. 0,59 MB, Mi 09.12. 0,83 MB, Do 10.12. 0,75 MB,
// Fr 11.12. 0,74 MB, Di 22.12. 0,71 MB gepackt. Ausgepackt war der 22.12. 2,7 MB, also knapp das Vierfache.
// Die Grenzen lassen rund das Sechsfache des größten gemessenen Werktags zu. Eine größere Datei ist eine Störung und wird nicht gekürzt gelesen.
const TAGE = 3, MAX_ZIP = 5 * 1024 * 1024, MAX_ROH = 60 * 1024 * 1024, MAX_JE_WAHLKREIS = 12, MAX_WAHLKREISE = 3;
const NOTICE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ARTEN = { planning: "Vorinformation", consultation: "Markterkundung", competition: "Ausschreibung", "dir-awa-pre": "Geplante Direktvergabe", result: "Ergebnis eines Vergabeverfahrens" };
const LEISTUNGEN = { works: "Bauleistung", services: "Dienstleistung", supplies: "Lieferung" };

// ── Wahlkreis und Orte ─────────────────────────────────────────────────────────
const falte = wert => String(wert ?? "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const LAND_NUTS = { "01": "DEF", "02": "DE6", "03": "DE9", "04": "DE5", "05": "DEA", "06": "DE7", "07": "DEB", "08": "DE1", "09": "DE2",
  10: "DEC", 11: "DE3", 12: "DE4", 13: "DE8", 14: "DED", 15: "DEE", 16: "DEG" };
let tabelle = null;
function orte() {
  if (tabelle) return tabelle;
  const daten = require("./quellenarchitektur/seeds/wahlkreis-orte.json"), nachName = new Map(), nachPlz = new Map();
  const merke = (karte, key, wert) => karte.has(key) ? karte.get(key).push(wert) : karte.set(key, [wert]);
  const lese = (eintrag, wk) => {
    const [name, land, plz] = eintrag.split("|"), g = { land, plz, wk };
    merke(nachName, falte(name), g);
    if (land !== "11") merke(nachPlz, plz, wk);
  };
  for (const [wk, liste] of Object.entries(daten.wahlkreise)) for (const e of liste) lese(e, Number(wk));
  for (const e of daten.geteilt) lese(e, null); // Eine geteilte Stadt gehört ohne weitere Angabe zu keinem Wahlkreis.
  const berlin = new Map(Object.entries(daten.plzBerlin).flatMap(([wk, liste]) => liste.map(plz => [plz, Number(wk)])));
  for (const [plz, wk] of berlin) merke(nachPlz, plz, wk);
  const belegt = new Set([...Object.keys(daten.wahlkreise), ...Object.keys(daten.plzBerlin)].map(Number));
  return tabelle = { nachName, nachPlz, berlin, namen: daten.namen, belegt };
}

// Liefert die Wahlkreisnummer oder null. Im Zweifel null: Eine falsche Zuordnung ist schlechter als keine.
function wahlkreisFuerOrt({ ort = "", plz = "", nuts = "" } = {}) {
  const t = orte(), postleitzahl = /^\d{5}$/.test(String(plz).trim()) ? String(plz).trim() : "";
  const roh = String(ort).split(",")[0], name = falte(roh), land = /^DE[0-9A-G]/.test(nuts) ? nuts.slice(0, 3) : "";
  const einziger = liste => { const wk = new Set(liste); return wk.size === 1 ? [...wk][0] : null; };
  const passt = g => (!land || LAND_NUTS[g.land] === land) && (!postleitzahl || g.plz.slice(0, 2) === postleitzahl.slice(0, 2)
    || g.land === "11" && t.berlin.has(postleitzahl));
  if (name === "berlin" || name.startsWith("berlin ")) return land && land !== "DE3" ? null : t.berlin.get(postleitzahl) ?? null;
  const bekannt = t.nachName.get(name) || t.nachName.get(name.replace(/^(?:grosse kreisstadt|kreisfreie stadt|landeshauptstadt|hansestadt|stadt|gemeinde|markt) /, ""));
  if (bekannt) {
    const kandidaten = bekannt.filter(passt), genau = kandidaten.filter(g => postleitzahl && g.plz === postleitzahl);
    return einziger((genau.length ? genau : kandidaten).map(g => g.wk));
  }
  // Ein Ortsteil steht nicht in der Gemeindeliste. Dann entscheidet die Postleitzahl, wenn sie eindeutig ist.
  return postleitzahl && t.nachPlz.has(postleitzahl) ? einziger(t.nachPlz.get(postleitzahl)) : null;
}

// Wahlkreise eines Bundestagsprofils: die Nummer aus dem Profil, sonst eine Region, die genau wie ein Wahlkreis oder eine Gemeinde heißt.
function wahlkreiseFuerProfil(profil) {
  const { regionalerProfilbezug } = require("./quellenarchitektur/profile-packages");
  const { BUND_LAENDER } = require("./quellenarchitektur/seeds/regionale-originale");
  const bezug = regionalerProfilbezug(profil), grenzen = BUND_LAENDER[bezug.land];
  if (bezug.ebene !== "Bundestag" || !grenzen || ["land_offen", "wahlkreis_widerspruch", "wahlperiode_offen"].includes(bezug.status)) return [];
  if (bezug.wahlkreis?.nummer) return [bezug.wahlkreis.nummer];
  const [landId, von, bis] = grenzen, { namen, nachName } = orte(), ohneLand = text => falte(text).replace(/^berlin (?=.)/, "");
  const gefunden = new Set();
  for (const region of [bezug.listenmandat ? "" : profil.constituency || profil.wahlkreis || "", ...bezug.regionen]) {
    const gesucht = ohneLand(region);
    if (!gesucht) continue;
    let nr = Number(Object.keys(namen).find(n => n >= von && n <= bis && ohneLand(namen[n]) === gesucht)) || null;
    if (!nr) {
      const gleich = (nachName.get(gesucht) || []).filter(g => Number(g.land) === Number(landId));
      if (gleich.length === 1) nr = gleich[0].wk;
    }
    if (nr) gefunden.add(nr);
  }
  return [...gefunden].slice(0, MAX_WAHLKREISE);
}

// ── Quelle: eine je Wahlkreis, ohne Bezug zu einem Mandat. Mandate im selben Wahlkreis teilen sie. ─
const suchadresse = nr => `${EXPORT}?format=${FORMAT}&wahlkreis=${nr}`; // Interne Kennung, wird nie abgerufen.
function quelle(nr) {
  const url = suchadresse(nr);
  return { id: `${ID}-wk-${nr}`, name: NAME, type: "official", category: "regional", url, rssUrl: url, rssUrls: [url], crawlMethod: "rss",
    priority: 70, maxItems: MAX_JE_WAHLKREIS, active: true, queryTerms: [orte().namen[nr]] };
}
// Aus, solange der Betreiber die Quelle nicht ausdrücklich mit HELMUT_OEFFENTLICHE_AUFTRAEGE=on einschaltet.
const aktiv = (env = process.env) => String(env.HELMUT_OEFFENTLICHE_AUFTRAEGE ?? "").trim().toLowerCase() === "on";
const quellenFuerProfil = (profil, env = process.env) => aktiv(env)
  // Teilt sich ein Wahlkreis nur eine Großstadt mit anderen, fehlt die Zuordnung. Dann gibt es keine Quelle, die immer leer bliebe.
  ? wahlkreiseFuerProfil(profil).filter(nr => orte().belegt.has(nr)).map(quelle) : [];

const wegeVon = q => [q?.url, q?.rssUrl, ...(Array.isArray(q?.rssUrls) ? q.rssUrls : [])].filter(Boolean);
const beansprucht = (q = {}) => [q.id, q.sourceId, q.source_id, q.primary_source_id].some(id => typeof id === "string" && id.startsWith(ID + "-"))
  || [q, q.raw].some(x => x?.parlamentsdatenHerkunft?.sourceId === ID)
  || wegeVon(q).some(url => String(url).startsWith(EXPORT));
function wahlkreisDerQuelle(q) {
  const nr = Number(QUELLEN_ID.exec(q?.id || "")?.[1]);
  const wege = wegeVon(q);
  return nr && orte().namen[nr] && q.crawlMethod === "rss" && wege.length && wege.every(url => url === suchadresse(nr)) ? nr : null;
}

// ── Tagesdatei lesen ───────────────────────────────────────────────────────────
function entpacke(zip, namen) {
  const fehler = () => new Error("oeffentliche-auftraege-format-unbekannt");
  if (!Buffer.isBuffer(zip) || zip.length < 22 || zip.length > MAX_ZIP) throw fehler();
  const ende = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (ende < 0 || ende + 22 > zip.length) throw fehler();
  const dateien = {};
  let rest = MAX_ROH;
  try {
    for (let i = 0, p = zip.readUInt32LE(ende + 16); i < zip.readUInt16LE(ende + 10); i++) {
      if (zip.readUInt32LE(p) !== 0x02014b50) throw fehler();
      const art = zip.readUInt16LE(p + 10), gepackt = zip.readUInt32LE(p + 20), roh = zip.readUInt32LE(p + 24), n = zip.readUInt16LE(p + 28);
      const name = zip.toString("utf8", p + 46, p + 46 + n), kopf = zip.readUInt32LE(p + 42);
      if (namen.includes(name)) {
        if (dateien[name] !== undefined || ![0, 8].includes(art) || (rest -= roh) < 0 || zip.readUInt32LE(kopf) !== 0x04034b50) throw fehler();
        const start = kopf + 30 + zip.readUInt16LE(kopf + 26) + zip.readUInt16LE(kopf + 28), teil = zip.subarray(start, start + gepackt);
        const inhalt = art === 8 ? zlib.inflateRawSync(teil, { maxOutputLength: Math.max(1, roh) }) : teil;
        if (inhalt.length !== roh) throw fehler();
        dateien[name] = new TextDecoder("utf-8", { fatal: true }).decode(inhalt);
      }
      p += 46 + n + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    }
  } catch { throw fehler(); }
  if (namen.some(name => dateien[name] === undefined)) throw fehler();
  return dateien;
}

function leseCsv(text, spalten) {
  const zeilen = [];
  let zeile = [], feld = "", offen = false;
  const zeileFertig = () => { zeile.push(feld); feld = ""; if (zeile.length > 1 || zeile[0]) zeilen.push(zeile); zeile = []; };
  for (let i = 0; i < text.length; i++) {
    const z = text[i];
    if (offen) { if (z !== '"') feld += z; else if (text[i + 1] === '"') { feld += z; i++; } else offen = false; }
    else if (z === '"' && !feld) offen = true;
    else if (z === ",") { zeile.push(feld); feld = ""; }
    else if (z === "\n") zeileFertig();
    else if (z !== "\r") feld += z;
  }
  if (feld || zeile.length) zeileFertig();
  const kopf = zeilen.shift() || [], stelle = spalten.map(s => kopf.indexOf(s));
  if (offen || stelle.includes(-1) || zeilen.some(z => z.length !== kopf.length)) throw new Error("oeffentliche-auftraege-format-unbekannt");
  return zeilen.map(z => Object.fromEntries(spalten.map((s, i) => [s, z[stelle[i]].trim()])));
}

// Anrede, Namenszusatz, Mailadresse oder Telefonnummer deuten auf einen Menschen hin.
const PERSON = /@|\b(?:herrn?|frau|eheleute|ansprechpartner(?:in)?|sachbearbeiter(?:in)?|zu händen|inh\.|inhaber(?:in)?|rechtsanw[aä]lt(?:in)?|dipl\.?[- ]?ing)(?=[\s.:,]|$)|\bz\.\s?h(?:d)?\.|\b(?:dr|prof)\.\s*(?:[a-z]+\.\s*)*\p{Lu}|(?:tel|fax|telefon|mobil)\b[.:\s]*[+\d]|\+49/iu;
const ORGANISATION = /\b(?:gmbh|ggmbh|mbh|ag|kg|se|kdör|aör|gku|eg|aok|dak|land|e\.\s?v\.)(?=\W|$)|stadt|gemeinde|kreis|amt\b|ämter|ministerium|senat|bezirk|verband|anstalt|universität|hochschule|klinik|krankenhaus|stiftung|werke\b|betrieb|gesellschaft|genossenschaft|verwaltung|agentur|behörde|bundes|landes|institut|kammer|kasse|museum|vergabestelle|markt\b|feuerwehr|dienst|versicherung|präsidium|direktion|rundfunk|zentrum|jobcenter|region\b|freistaat/iu;
// ── Name des Auftraggebers ─────────────────────────────────────────────────────
// Im Feld des Auftraggebers steht manchmal ein Mensch: als Ansprechperson hinter der Behörde, mit oder ohne Trennzeichen.
// Ein Name lässt sich nicht sicher als Name erkennen. Geprüft wird deshalb umgekehrt: Gezeigt wird der Auftraggeber nur,
// wenn jedes Wort sicher zu einer Organisation gehört. Im Zweifel bleibt er ungenannt.

// Hier endet der Name der Organisation: „c/o“, „i. A.“, „vertreten durch“ oder ein Amtstitel. Dahinter steht oft ein Mensch.
const NAMENSENDE = /^(?:c\/o\b|(?:i|z)\.\s?(?:A|V|Hd?)\.|(?:(?:letztlich|diese)\s+)?(?:end|letzt)?vertr(?:eten|etend|\.)|(?:(?:der|die|den)\s+)?(?:(?:ober|verbands|samtgemeinde)?bürgermeister|landr[aä]t(?!samt)|geschäftsführer|vorstand|(?:verbands|amts)?vorsteher|amtsdirektor|ansprechperson))/iu;
// Wortenden, die eine Behörde, ein Unternehmen oder eine Einrichtung benennen: „Stadt“, „Landratsamt“, „Verkehrsbetriebe“.
const ORG_WORT = /(?:stadt|gemeinde|kreis|amt|ämter|ministerium|senat|bezirk|verband|anstalt|universität|hochschule|klinik|klinikum|krankenhaus|stiftung|werk|betrieb|gesellschaft|genossenschaft|verwaltung|agentur|behörde|institut|kammer|kasse|museum|vergabestelle|markt|feuerwehr|bundeswehr|dienst|versicherung|präsidium|direktion|rundfunk|zentrum|jobcenter|region|freistaat|republik|bundestag|landtag|kreistag|management|einkauf|magistrat|kreisausschuss|gemeindevorstand)(?:e|es|s|en|n)?$|^(?:land|bund)(?:es)?$/iu;
const RECHTSFORM = /^(?:g?gmbh|g?ag|mbh|a\.?ö\.?r\.?|k\.?d\.?ö\.?r\.?|e\.v\.|eg|ag|kg|se|gku|co\.?|&)$/iu;
const ABKUERZUNG = /^\p{Lu}{2,4}$/u;
// Kleingeschrieben zählen nur diese Wörter. Ein kleingeschriebener Name („max mustermann“) gehört nicht dazu.
const BINDEWORT = /^(?:für|zur|zum|des|der|die|das|dem|den|und|sowie|oder|von|vom|am|an|im|in|bei|auf|zu|mit|als)$/u;
const RICHTUNG = /^(?:Nord|Süd|Ost|West|Mitte|Nordwest|Nordost|Südwest|Südost)$/u;
// Eigenschaftswörter aus Namen von Behörden und Unternehmen. Sie zählen nur direkt vor einem erklärten Wort: „Deutsche Bahn“.
const EIGENSCHAFT = /^(?:deutsch|staatlich|kommunal|regional|zentral|städtisch|öffentlich|evangelisch|katholisch|technisch|medizinisch|allgemein|gemeinnützig|angewandt|sozial|ländlich|beruflich|international|bayerisch|sächsisch|hessisch|niedersächsisch|brandenburgisch|saarländisch|rheinisch|westfälisch|thüringisch|schwäbisch|fränkisch|badisch|norddeutsch|süddeutsch|mitteldeutsch|ostdeutsch|westdeutsch)(?:e|er|es|en|em)$/iu;
// Sachgebiete, wie sie in Namen von Behörden stehen: „Amt für Statistik“, „Landesbetrieb Straßenwesen“.
// Die Liste ist fest. Ein unbekanntes Hauptwort kann ein Nachname sein und macht den Auftraggeber ungenannt.
const SACHWORT = /^(?:Arbeit|Soziales|Finanzen|Gesundheit|Bildung|Wissenschaft|Forschung|Förderung|Wirtschaft|Energie|Technologie|Technik|Landwirtschaft|Ernährung|Umwelt|Natur|Klima|Verkehr|Mobilität|Logistik|Infrastruktur|Bau|Bauen|Wohnen|Hochbau|Tiefbau|Immobilien|Liegenschaften|Vermögen|Sicherheit|Inneres|Innern|Justiz|Recht|Kultur|Sport|Familie|Senioren|Frauen|Jugend|Schule|Schulen|Statistik|Digitalisierung|Integration|Migration|Vergabe|Beschaffung|Beschaffungen|Dienstleistungen|Bauleistungen|Ausrüstung|Nutzung|Information|Zusammenarbeit|Raumfahrt|Besoldung|Versorgung|Autobahn|Bahn|Flughafen|Hafen|Polizei|Steuern|Service|Netz|Netze)$/u;
const SACHWORT_ENDE = /^\p{Lu}\p{Ll}+(?:wesen|schutz|wirtschaft|entwicklung|forschung|bau|verkehr|technik|bildung|sicherheit|pflege|hilfe|versorgung|entsorgung|planung|förderung|ordnung|aufgaben|leistungen|medizin|kunde|physik|logistik|netze?|reinigung|sanierung|lagerung|bewertung|recycling)$/u;
const LAENDER = ["Deutschland", "Baden-Württemberg", "Bayern", "Berlin", "Brandenburg", "Bremen", "Hamburg", "Hessen", "Mecklenburg-Vorpommern",
  "Niedersachsen", "Nordrhein-Westfalen", "Rheinland-Pfalz", "Saarland", "Sachsen", "Sachsen-Anhalt", "Schleswig-Holstein", "Thüringen"];

// Amtliche Ortsnamen: Gemeinden und die Gebiete aus den Wahlkreisnamen. Nur sie gelten im Namen als Ort, auch mit Klammer oder Schrägstrich.
let ortsnamen = null;
function amtlicheOrtsnamen() {
  if (ortsnamen) return ortsnamen;
  const daten = require("./quellenarchitektur/seeds/wahlkreis-orte.json"), namen = new Set(), laender = new Set(LAENDER);
  for (const liste of [...Object.values(daten.wahlkreise), daten.geteilt]) for (const eintrag of liste) namen.add(eintrag.split("|")[0]);
  for (const wahlkreis of Object.values(daten.namen)) for (const teil of wahlkreis.split(" – ")) {
    const gebiet = teil.replace(/ (?:I|II|III|IV|V)$/, "");
    namen.add(gebiet).add(gebiet.replace(/^Berlin-/, ""));
  }
  // Je erstem Wort die Namen, die damit beginnen, der längste zuerst: „Frankfurt (Oder)“ vor „Frankfurt“.
  const jeAnfang = new Map();
  for (const name of [...namen, ...laender]) {
    const anfang = name.split(/[\s/(]/)[0];
    jeAnfang.set(anfang, [...(jeAnfang.get(anfang) || []), name]);
  }
  for (const liste of jeAnfang.values()) liste.sort((a, b) => b.length - a.length);
  return ortsnamen = { namen, laender, jeAnfang };
}
// Der amtliche Ortsname, mit dem der Text beginnt, oder null. Danach muss das Wort zu Ende sein.
function ortAmAnfang(text) {
  const anfang = /^[\p{L}\p{N}.'’-]+/u.exec(text)?.[0];
  return (amtlicheOrtsnamen().jeAnfang.get(anfang) || []).find(name => text.startsWith(name) && !/^[\p{L}\p{N}-]/u.test(text.slice(name.length))) || null;
}

// Zerlegt den Text in Wörter und amtliche Ortsnamen, bis zum ersten Trennzeichen oder Namensende.
// „ende“ ist die Stelle im Text, an der der Name aufhört.
function zerlegeAuftraggeber(text) {
  const teile = [];
  let stelle = 0, listenEnde = 0;
  while (stelle < text.length) {
    const rest = text.slice(stelle);
    if (NAMENSENDE.test(rest)) return { teile, ende: stelle, trenner: "namensende", danach: "" };
    // „Senatsverwaltung für A, B und C“: Die Aufzählung nach „für“ gehört zum Namen. Ihre Kommas trennen nichts ab.
    if (rest[0] === "," && stelle >= listenEnde && teile.some(t => t.wort === "für")) {
      const liste = /^(?:,\s*[\p{L}-]+)+\s+und\s+[\p{L}-]+/u.exec(rest);
      if (liste) listenEnde = stelle + liste[0].length;
    }
    if (rest[0] === "," && stelle < listenEnde) { stelle += /^,\s*/.exec(rest)[0].length; continue; }
    const ort = ortAmAnfang(rest), wort = ort || /^[\p{L}\p{N}.&+'’-]+/u.exec(rest)?.[0];
    // Ein Wort, das mit einem Strich beginnt, ist ein Gedankenstrich: „Kreis A - Bauamt“, „Kreis A -Bauamt“.
    // Ausnahme ist das verkürzte Wort nach einem Sachgebiet und „und“: „Materialforschung und -prüfung“.
    const ergaenzung = /^-\p{Ll}+$/u.test(wort || "") && /^(?:und|oder)$/.test(teile.at(-1)?.wort || "") && benenntSachgebiet(teile.at(-2)?.wort);
    if (!wort || wort.startsWith("-") && !ergaenzung)
      return { teile, ende: stelle, trenner: wort ? "-" : rest[0], danach: rest.slice(1).replace(/^-+/, "").trim() };
    teile.push({ wort, ort: Boolean(ort), ergaenzung });
    stelle += wort.length;
    if (text[stelle] === " ") stelle++;
  }
  return { teile, ende: text.length, trenner: "", danach: "" };
}

const benenntOrganisation = wort => typeof wort === "string" && ORG_WORT.test(wort.split("-").at(-1));
const benenntSachgebiet = wort => typeof wort === "string" && (SACHWORT.test(wort) || SACHWORT_ENDE.test(wort));

// Gehört dieses Wort sicher zum Namen einer Organisation? Jede Regel nennt Wörter, die kein Personenname sind.
function wortErklaert(teile, i) {
  const { wort, ort, ergaenzung } = teile[i], danach = teile[i + 1]?.wort;
  if (ort || ergaenzung) return true;
  if (/\d/.test(wort) || RECHTSFORM.test(wort) || ABKUERZUNG.test(wort) || BINDEWORT.test(wort) || RICHTUNG.test(wort)) return true;
  if (benenntOrganisation(wort) || benenntSachgebiet(wort)) return true;
  if (i === 0 && /^(?:Der|Die|Das)$/.test(wort)) return true;
  const { namen, laender } = amtlicheOrtsnamen();
  // Land im zweiten Fall: „Universität des Saarlandes“.
  if (laender.has(wort.replace(/e?s$/, ""))) return true;
  // Verkürztes Wort vor „und“: „Bau- und Liegenschaftsbetrieb“.
  if (/^\p{L}+-$/u.test(wort) && /^(?:und|oder|sowie)$/.test(danach || "")) return true;
  // Eigenschaftswort direkt vor einem erklärten Wort: „Deutscher Bundestag“, „Berliner Wasserbetriebe“, „Thüringer Landesamt“.
  const stamm = wort.slice(0, -2), vomOrt = /^\p{Lu}/u.test(wort) && wort.endsWith("er") && [stamm, stamm + "en"].some(o => namen.has(o) || laender.has(o));
  if (!EIGENSCHAFT.test(wort) && !vomOrt) return false;
  return benenntOrganisation(danach) || benenntSachgebiet(danach) || RECHTSFORM.test(danach || "") || EIGENSCHAFT.test(danach || "") && wortErklaert(teile, i + 1);
}

// Darf der Name trotz Trennzeichen bis dorthin gezeigt werden? Ein gekürzter Name wäre eine falsche Angabe.
function schnittErlaubt(teile, trenner, danach) {
  if (!trenner || trenner === "namensende") return true;
  if (trenner === ",") {
    // „Stadt A, B und C“: Die Aufzählung gehört zum Namen.
    if (/^(?:[\p{L}-]+\s*,\s*)*[\p{L}-]+\s+und\s/u.test(danach)) return false;
    // „Ministerium für A, ländliche Räume und C“: Nach „für“ kann jedes „und“ die Aufzählung fortsetzen.
    return !(teile.some(t => t.wort === "für") && /\sund\s/.test(danach));
  }
  // „Bundesagentur für Arbeit (BA)“: Eine Abkürzung am Ende ändert den Namen nicht. Jede andere Klammer kann ein Ortszusatz sein.
  if (trenner === "(") {
    const klammer = /^([^()]*)\)\s*$/.exec(danach)?.[1].trim() || "";
    return /^\p{Lu}\p{L}{1,5}$/u.test(klammer) && (klammer.match(/\p{Lu}/gu) || []).length >= 2;
  }
  // „Halle/Saale“, „Frankfurt [Oder]“: So schreibt man auch Ortszusätze.
  if (/[/\\[\]{}<>]/.test(trenner)) return false;
  // Ein einzelnes Wort hinter einem Strich oder Punkt gehört oft noch zum Namen: „Kasse A - Nord“.
  return /\S\s+\S/.test(danach);
}

function auftraggeberName(roh) {
  const text = String(roh ?? "").replace(/\s+/g, " ").trim().replace(/\be\. V\./g, "e.V.");
  const { teile, ende, trenner, danach } = zerlegeAuftraggeber(text), name = text.slice(0, ende).trim();
  const orte = teile.filter(t => t.ort && !amtlicheOrtsnamen().laender.has(t.wort)).length;
  // Endet der Name auf ein Bindewort, fehlt ihm das Ende: „Amt für“.
  const vollstaendig = teile.length > 0 && !BINDEWORT.test(teile.at(-1).wort);
  const sicher = vollstaendig && orte <= 1 && teile.every((_, i) => wortErklaert(teile, i)) && schnittErlaubt(teile, trenner, danach);
  return sicher && name.length > 2 && name.length <= 160 && !PERSON.test(name) && ORGANISATION.test(name) && !/rechtsanw|anwalts|notar/iu.test(name) ? name : "";
}

function leseTag(zip, tag) {
  const d = entpacke(zip, ["notice.csv", "purpose.csv", "placeOfPerformance.csv", "organisation.csv"]);
  const key = r => `${r.noticeIdentifier}|${r.noticeVersion}`, basis = ["noticeIdentifier", "noticeVersion"];
  const notices = leseCsv(d["notice.csv"], [...basis, "formType", "publicationDate"]);
  // Nur Angaben zur ganzen Bekanntmachung, nicht zu einzelnen Losen.
  const zweck = new Map(leseCsv(d["purpose.csv"], [...basis, "lotIdentifier", "mainNature", "title"]).filter(r => !r.lotIdentifier).map(r => [key(r), r]));
  const jeNotice = liste => { const m = new Map(); for (const r of liste) (m.get(key(r)) || m.set(key(r), []).get(key(r))).push(r); return m; };
  const erfuellung = jeNotice(leseCsv(d["placeOfPerformance.csv"], [...basis, "placePerformanceCity", "placePerformancePostCode", "placePerformanceCountrySubdivision", "placePerformanceCountryCode"]));
  // Bieter und Gewinner werden sofort verworfen. Sie können Einzelpersonen sein.
  const kaeufer = jeNotice(leseCsv(d["organisation.csv"], [...basis, "organisationName", "organisationCity", "organisationPostCode", "organisationCountrySubdivision",
    "organisationNaturalPerson", "organisationRole", "buyerLegalType"]).filter(r => r.organisationRole === "buyer"));
  const fertig = new Map();
  for (const n of notices) {
    const z = zweck.get(key(n)), titel = String(z?.title || "").replace(/\s+/g, " ").trim(), auftraggeber = kaeufer.get(key(n)) || [];
    if (!NOTICE_ID.test(n.noticeIdentifier) || !ARTEN[n.formType] || !Number.isFinite(Date.parse(n.publicationDate)) || !n.publicationDate.startsWith(tag)
      || titel.length < 5 || titel.length > 300 || PERSON.test(titel)
      || auftraggeber.some(a => !["", "false", "0", "no", "nein"].includes(a.organisationNaturalPerson.toLowerCase()))) continue;
    const plaetze = (erfuellung.get(key(n)) || []).filter(p => ["", "DEU", "DE"].includes(p.placePerformanceCountryCode))
      .map(p => ({ ort: p.placePerformanceCity, plz: p.placePerformancePostCode, nuts: p.placePerformanceCountrySubdivision }));
    // Ohne Ortsangabe zählt bei Städten und Gemeinden ihr Sitz. Der Text nennt ihn dann auch so.
    const genannt = plaetze.some(p => p.ort || p.plz);
    const basisOrte = genannt ? plaetze : auftraggeber.filter(a => a.buyerLegalType === "kommun-beh")
      .map(a => ({ ort: a.organisationCity, plz: a.organisationPostCode, nuts: a.organisationCountrySubdivision }));
    const je = new Map();
    for (const p of basisOrte) { const wk = wahlkreisFuerOrt(p); if (wk && !je.has(wk)) je.set(wk, p); }
    if (!je.size || je.size > MAX_WAHLKREISE) continue; // Ein Auftrag für viele Regionen ist keine Nachricht aus dem Wahlkreis.
    const namen = [...new Set(auftraggeber.map(a => auftraggeberName(a.organisationName)).filter(Boolean))].slice(0, 2);
    const ortstext = [...new Set([...je.values()].map(p => [/^\d{5}$/.test(p.plz) ? p.plz : "", PERSON.test(p.ort) || p.ort.length > 80 ? "" : p.ort.replace(/\s+/g, " ")]
      .filter(Boolean).join(" ")))].filter(Boolean).join(", ");
    const [jahr, monat, tagImMonat] = tag.split("-");
    const alt = fertig.get(n.noticeIdentifier);
    if (alt && Number(alt.version) >= Number(n.noticeVersion)) continue;
    fertig.set(n.noticeIdentifier, { id: n.noticeIdentifier, version: n.noticeVersion, tag, publishedAt: n.publicationDate, titel, wahlkreise: [...je.keys()],
      rang: (n.formType === "result" ? 10 : 0) + (Object.keys(LEISTUNGEN).indexOf(z.mainNature) + 1 || 4),
      text: `${ARTEN[n.formType]}${LEISTUNGEN[z.mainNature] ? `, ${LEISTUNGEN[z.mainNature]}` : ""}.${namen.length ? ` Auftraggeber: ${namen.join(" und ")}.` : ""}`
        + ` ${genannt ? "Ort der Ausführung" : "Sitz des Auftraggebers"}: ${ortstext}. Bekannt gemacht am ${tagImMonat}.${monat}.${jahr}.` });
  }
  return { anzahl: notices.length, eintraege: [...fertig.values()] };
}

// ── Laden: Jede Tagesdatei wird je Prozess höchstens einmal geholt ─────────────
const tageBis = (jetztMs, anzahl) => {
  const heute = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date(jetztMs));
  return Array.from({ length: anzahl }, (_, i) => new Date(Date.parse(heute + "T12:00:00Z") - (i + 1) * 86400000).toISOString().slice(0, 10));
};
const tagesadresse = tag => `${EXPORT}?pubDay=${tag}&format=${FORMAT}`;

function erstelleBestand() {
  const tage = new Map(), laeuft = new Map();
  const hole = async (tag, abruf) => {
    const url = tagesadresse(tag), antwort = await abruf(url, 0, { binary: true, maxBytes: MAX_ZIP, allowedHost: HOST });
    if (antwort?.status !== 200 || antwort.finalUrl !== url) throw new Error("oeffentliche-auftraege-antwort-unbestaetigt");
    tage.set(tag, leseTag(antwort.bytes, tag));
  };
  return {
    async lies(abruf, jetztMs = Date.now()) {
      const soll = tageBis(jetztMs, TAGE);
      for (const tag of tage.keys()) if (tag < soll.at(-1)) tage.delete(tag);
      for (const tag of soll) {
        if (tage.has(tag)) continue;
        if (!laeuft.has(tag)) laeuft.set(tag, hole(tag, abruf).finally(() => laeuft.delete(tag)));
        // Ohne den jüngsten Tag gibt es nichts Neues, das ist eine Störung. Ein älterer Tag war schon an der Reihe.
        try { await laeuft.get(tag); }
        catch (error) { if (tag === soll[0]) throw error; console.warn(`[oeffentliche-auftraege] ${tag} fehlt: ${error.message}`); }
      }
      const da = soll.map(tag => tage.get(tag)).filter(Boolean);
      // Drei Tage ohne eine einzige Bekanntmachung in ganz Deutschland gibt es nicht.
      if (!da.some(t => t.anzahl)) throw new Error("oeffentliche-auftraege-bestand-unplausibel");
      return da.flatMap(t => t.eintraege);
    }
  };
}
let gemeinsamerBestand = null;

async function rufeAb(q, { abruf, bestand = gemeinsamerBestand ||= erstelleBestand(), now, max = MAX_JE_WAHLKREIS }) {
  const nr = wahlkreisDerQuelle(q);
  if (!nr) throw new Error("oeffentliche-auftraege-quelle-ungueltig");
  const alle = await bestand.lies(abruf, typeof now === "function" ? now() : now || Date.now());
  return alle.filter(e => e.wahlkreise.includes(nr))
    .sort((a, b) => a.tag < b.tag ? 1 : a.tag > b.tag ? -1 : a.rang - b.rang || (a.id < b.id ? -1 : 1)).slice(0, Math.min(max, MAX_JE_WAHLKREIS))
    .map(e => ({ title: e.titel, url: artikelAdresse(e.id), publishedAt: e.publishedAt, content: e.text }));
}

// ── Herkunft und sichtbarer Hinweis ────────────────────────────────────────────
const artikelAdresse = id => `https://${HOST}/ui/de/search/details?noticeId=${id}`;
const artikelUrl = url => typeof url === "string" && NOTICE_ID.test(url.split("noticeId=")[1] || "") && url === artikelAdresse(url.split("noticeId=")[1]);

function beleg(title, url, publishedAt, excerpt) {
  if (typeof title !== "string" || !title || title.length > 300 || !artikelUrl(url) || !Number.isFinite(Date.parse(publishedAt))
    || typeof excerpt !== "string" || !excerpt || excerpt.length > 800) return null;
  const nachweis = { version: 1, sourceId: ID, scope: "licensed_abstract_excerpt", articleUrl: url, publishedAt: new Date(publishedAt).toISOString(),
    titleHash: hash(title), excerptHash: hash(excerpt), licenseUrl: LIZENZ };
  return { ...nachweis, belegHash: hash(nachweis) };
}

function lese(value = {}) {
  const m = value.parlamentsdatenHerkunft || value.raw?.parlamentsdatenHerkunft;
  if (!m || value.parlamentsdatenHerkunft && value.raw?.parlamentsdatenHerkunft
    && !isDeepStrictEqual(value.parlamentsdatenHerkunft, value.raw.parlamentsdatenHerkunft)) return null;
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => !QUELLEN_ID.test(id))) return null;
  const erwartung = beleg(value.title, value.url || value.canonical_url, value.publishedAt || value.published_at,
    value.summary ?? require("./dedup").sourceExcerpt(value));
  return erwartung && isDeepStrictEqual(m, erwartung) ? erwartung : null;
}

function hinweis(value) {
  const m = lese(value);
  return m && { sourceId: ID, scope: m.scope, articleTitle: value.title, articleUrl: m.articleUrl, originalUrl: m.articleUrl, originalLabel: "Bekanntmachung im Original",
    publishedAt: m.publishedAt, licenseUrl: LIZENZ, text: "Quelle: Bekanntmachungsservice des Bundes, oeffentlichevergabe.de. Lizenz: CC0.",
    changes: "Gekürzt auf Art, Auftraggeber, Ort und Datum. Zuordnung zum Wahlkreis durch Helmut mit Daten der Bundeswahlleiterin (© Die Bundeswahlleiterin, "
      + "Statistisches Bundesamt, Wiesbaden 2024, © Geobasis-DE / BKG 2024, Lizenz www.govdata.de/dl-de/by-2-0)." };
}

module.exports = { ID, HOST, EXPORT, NAME, LIZENZ, TAGE, MAX_JE_WAHLKREIS, aktiv, wahlkreisFuerOrt, wahlkreiseFuerProfil, quelle, quellenFuerProfil, beansprucht, wahlkreisDerQuelle,
  auftraggeberName, tagesadresse, tageBis, leseTag, erstelleBestand, rufeAb, artikelUrl, beleg, lese, hinweis };
