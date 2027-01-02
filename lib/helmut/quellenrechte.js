"use strict";
// Eine Stelle entscheidet, was Helmut von welchem Anbieter abrufen und speichern darf.
// Belege: Nutzungsbedingungen im Original gelesen am 30.12.2026 (docs/betrieb/quellenrechte-20261230.md).
//   frei  : Text darf geschäftlich genutzt werden, Quellenangabe nötig
//   titel : nur Überschrift, Datum und Link; kein Feedtext, kein Abruf der Artikelseite
//   nein  : kein Abruf, bis eine schriftliche Zustimmung vorliegt
// Ein Anbieter ohne Eintrag gilt als ungeprüft und wird nicht abgerufen.
const RECHTE = Object.freeze({
  // Amtliche Daten und freie Lizenzen
  "search.dip.bundestag.de": ["frei", "DIP-Nutzungsbedingungen, kommerziell erlaubt"],
  "dip.bundestag.de": ["frei", "DIP-Nutzungsbedingungen, kommerziell erlaubt"],
  "dserver.bundestag.de": ["frei", "Drucksachen und Protokolle aus DIP"],
  "bundestag.de/ajax/filterlist/de/parlament/plenum/abstimmung/": ["frei", "Open Data des Bundestags"],
  "bundestag.de/resource/blob/": ["frei", "Open Data des Bundestags, nur Abstimmungslisten",
    /^\/resource\/blob\/[1-9]\d{0,14}\/\d{8}_[1-9]\d{0,2}(?:[-_]xls)?\.(?:pdf|xlsx?)$/],
  "destatis.de": ["frei", "gewerbliche Nutzung mit Quellenangabe"],
  "eur-lex.europa.eu": ["frei", "Weiterverwendung auch kommerziell"],
  "publications.europa.eu": ["frei", "Originaltexte zu EUR-Lex"],
  "ec.europa.eu": ["frei", "CC BY 4.0"],
  "bundesregierung.de/service/opendata/": ["frei", "Open Data der Bundesregierung"],
  "bundespuls.de": ["frei", "CC BY 4.0, Daten aus DIP"],
  "edoc.rki.de/server/oai/request": ["frei", "Einzeldokument 14611, CC BY 4.0",
    /^\/server\/oai\/request\?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai%3Aedoc\.rki\.de%3A176904%2F14172$/],
  "bibb.de/dienst/publikationen/de/21168": ["frei", "Einzeldokument 21168, CC BY-SA 4.0", /^\/dienst\/publikationen\/de\/21168$/],
  "irights.info": ["frei", "CC BY 4.0"],
  "oeffentlichevergabe.de/api/notice-exports": ["frei", "CC0 laut Veröffentlichungsrichtlinie, Abschnitt 4"],
  // Die Lizenz gilt je Beitrag. Frei sind deshalb nur der Feed und einzelne Beitragsseiten, nicht der ganze Host.
  // `true` am Ende: Nur der eigene Quellenweg prüft den Vermerk auf der Seite. Jeder andere Leser bekommt den Text nicht.
  "iab-forum.de/": ["frei", "CC BY-SA 4.0, nur mit Vermerk am Beitrag", /^\/(?:feed\/|(?:en\/)?[a-z0-9]+(?:-[a-z0-9]+)+\/)$/, true],
  // Beim DIW ist nur der Wochenbericht frei, und auch der nur mit Vermerk am Beitrag. Der Feed nennt zusätzlich andere Rubriken.
  "diw.de/": ["frei", "nur DIW Wochenbericht, CC BY 4.0, nur mit Vermerk am Beitrag",
    /^\/de\/(?:rss_publications\.xml|diw_01\.c\.\d{1,9}\.de\/publikationen\/wochenberichte\/20\d{2}_\d{1,2}_\d{1,2}\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)?\.html)$/, true],
  // Amtliche Quellen vom 31.12.2026, Muster in quellen-amtlich.js. Der übrige Host bleibt jeweils gesperrt.
  // EU und Statistik tragen `true`, weil nur quellen-amtlich.js den Rechtehinweis der einzelnen Seite prüft.
  "germany.representation.ec.europa.eu/": ["frei", "CC BY 4.0, nur Feed und Pressemitteilungen der Vertretung",
    /^\/(?:node\/2\/rss_de|nachrichten-und-veranstaltungen\/pressemitteilungen\/[a-z0-9-]+-20\d{2}-\d{2}-\d{2}(?:-\d+)?_de)$/, true],
  "statistik-berlin-brandenburg.de/presse/": ["frei", "CC BY 3.0 DE laut Impressum, nur Pressemitteilungen",
    /^\/presse\/(?:20\d{2}\/\d{1,4}-[A-Za-z0-9_-]+\/?)?$/, true],
  "recht.bund.de/rss/feeds/rss_bgbl-1.xml": ["titel", "nur Titel und Fundstelle, Nutzungshinweise nicht gelesen",
    /^\/rss\/feeds\/rss_bgbl-1\.xml$/],
  "reference-global.com/": ["frei", "nur Wirtschaftsdienst, CC BY 4.0",
    /^\/(?:journal\/WD|2\/rss\/journal\/WD|article\/10\.2478\/wd-20[2-9]\d-\d{4})(?:$|[/?])/],
  "pardok.parlament-berlin.de": ["frei", "Datenlizenz Deutschland Namensnennung 2.0"],
  "data.gdeltproject.org": ["frei", "Datensatz frei mit Nennung und Link; Überschriften gehören den Medien"],
  // Keine Textfreigabe, aber auch kein Verbot von Verweisen
  "bundesregierung.de": ["titel", "Impressum ohne Textfreigabe"],
  "bundesgesundheitsministerium.de": ["titel", "nur unverändertes Zitat erlaubt"],
  "bundesrat.de": ["titel", "Texte kommerziell nur mit Genehmigung"],
  "dji.de": ["titel", "keine Regel genannt"],
  "g-ba.de": ["titel", "Verlinkung erlaubt, G-BA möchte darüber informiert werden"],
  "edoc.rki.de": ["titel", "Lizenz je Dokument verschieden"],
  "umweltbundesamt.de": ["titel", "Texte nicht kommerziell"],
  "bibb.de": ["titel", "Texte nur mit Zustimmung"],
  "berlin.de": ["titel", "nur im Rahmen der Gesetze"],
  "landtag.brandenburg.de": ["titel", "keine Textfreigabe"],
  "hessen.de": ["titel", "Pressemitteilungen mit Quelle erlaubt, Rest nicht"],
  "schleswig-holstein.de": ["titel", "Pressemitteilungen erlaubt, Rest nicht"],
  "bayern.landtag.de": ["titel", "Pressemitteilungen mit Quelle erlaubt, Rest nicht"],
  "medienservice.sachsen.de": ["titel", "keine Regel genannt"],
  // Rechte für geschäftliche Nutzung nicht belegt
  "news.google.com": ["nein", "nur privat und nicht kommerziell"],
  "germany.representation.ec.europa.eu": ["nein", "nur Feed und Pressemitteilungen freigegeben"],
  "statistik-berlin-brandenburg.de": ["nein", "nur Pressemitteilungen freigegeben"],
  "recht.bund.de": ["nein", "nur der Feed zum Bundesgesetzblatt Teil I, nur Titel"],
  // Meldungen und Texte. Sitzungstermine und Tagesordnungspunkte haben einen eigenen Faktenweg, siehe FAKTEN.
  "bundestag.de": ["nein", "Website nur für den privaten Gebrauch"],
  "tagesspiegel.de": ["nein", "Rechte nicht belegt"],
  "spd.de": ["nein", "jede Nutzung nur mit Zustimmung"],
  "cdu.de": ["nein", "Nutzung nur mit Zustimmung"],
  "swp-berlin.org": ["nein", "elektronische Verarbeitung nur mit Genehmigung"],
  "diw.de": ["nein", "Nutzung laut Impressum nur mit Zustimmung"],
  "rki.de": ["nein", "kommerziell nur mit Zustimmung"],
  "bmas.de": ["nein", "Texte nicht kommerziell"],
  "parlament-berlin.de": ["nein", "Website nur für den persönlichen Gebrauch"],
  "landtag-bw.de": ["nein", "kommerzielle Nutzung nicht gestattet"],
  "landtag-niedersachsen.de": ["nein", "nur mit Genehmigung"],
  "fdp.de": ["nein", "Inhalte der Website nur privat"],
  "dielinkebt.de": ["nein", "Texte nur privat oder journalistisch"],
  "landtag.nrw.de": ["nein", "Texte nur mit Zustimmung"],
  "tagesschau.de": ["nein", "nur privat und nicht kommerziell"],
  "deutschlandfunk.de": ["nein", "nur privat und nicht kommerziell"],
  "deutschlandfunkkultur.de": ["nein", "nur privat und nicht kommerziell"],
  "lto.de": ["nein", "nur nicht kommerziell"],
  "rbb24.de": ["nein", "Feed nur für nicht kommerzielle Angebote, keine Archivierung"],
  // Bedingungen noch nicht geprüft
  "csu.de": ["nein", "Rechte nicht belegt"],
  "rbb-online.de": ["nein", "weitere Seite des rbb, Rechte nicht belegt"],
  "inforadio.de": ["nein", "weitere Seite des rbb, Rechte nicht belegt"],
  "aerztezeitung.de": ["nein", "Rechte nicht belegt"],
  "linksfraktion.berlin": ["nein", "Rechte nicht belegt"],
  "dielinke.berlin": ["nein", "Rechte nicht belegt"],
  "dielinke-brandenburg.de": ["nein", "Rechte nicht belegt"],
  "parlamentsdokumentation.brandenburg.de": ["nein", "Rechte nicht belegt"]
});

// Einzige Lesart eines Hostnamens für alle Regeln dieser Datei: `HOST.` mit Punkt am Ende ist derselbe Rechner wie `host`.
const hostname = ziel => ziel.hostname.toLowerCase().replace(/\.$/, "");

// Abstand zwischen zwei Abrufen, den die robots.txt des Anbieters verlangt (Crawl-delay). Er gilt für den ganzen Host
// samt Unterseiten und wird vor jedem Netzabruf eingehalten (crawler.fetchUrl).
const ABRUFABSTAND_MS = Object.freeze({ "diw.de": 20000, "recht.bund.de": 30000 }); // robots.txt gelesen am 31.12.2026
function abrufabstand(url) {
  let host;
  try { host = hostname(new URL(String(url || ""))); } catch { return null; }
  const treffer = Object.entries(ABRUFABSTAND_MS).find(([h]) => host === h || host.endsWith("." + h));
  return treffer ? { host: treffer[0], ms: treffer[1] } : null;
}

const EINTRAEGE = Object.entries(RECHTE).map(([schluessel, [nutzung, grund, muster, nurMitVermerk]]) => {
  const strich = schluessel.indexOf("/");
  return { schluessel, host: strich < 0 ? schluessel : schluessel.slice(0, strich),
    anfang: strich < 0 ? "" : schluessel.slice(strich), muster, nutzung, grund, nurMitVermerk };
// Der genaueste Eintrag zuerst: längerer Pfad, dann längerer Hostname.
}).sort((a, b) => b.anfang.length - a.anfang.length || b.host.length - a.host.length);

function recht(url) {
  let ziel;
  try { ziel = new URL(String(url || "")); } catch { return { nutzung: "nein", grund: "Adresse ungültig", schluessel: null }; }
  if (!["http:", "https:"].includes(ziel.protocol) || ziel.username || ziel.password)
    return { nutzung: "nein", grund: "Adresse nicht zulässig", schluessel: null };
  const host = hostname(ziel);
  // Verdeckte Verzeichniswechsel könnten aus einem freien Pfad in einen gesperrten führen.
  const pfadEindeutig = !/%2f|%5c|%2e|%25|;/i.test(ziel.pathname);
  // Reservierte Testadressen (RFC 2606) und der eigene Rechner nur unter dem Schutzstarter scripts/lokal.js.
  if (process.env.HELMUT_LOKALER_SCHUTZ === "aktiv" && process.env.NODE_ENV !== "production"
    && /(?:^|\.)(?:example|invalid|test|localhost)$|(?:^|\.)example\.(?:com|org|net)$|^127\.0\.0\.1$|^\[::1\]$/.test(host))
    return { nutzung: "frei", grund: "Testadresse", schluessel: host };
  // Die Bedingungen gelten für die öffentliche Website, nicht für einen anderen Dienst auf einem eigenen Port.
  if (ziel.port) return { nutzung: "nein", grund: "Adresse nicht zulässig", schluessel: null };
  // Pfade gelten nur für den genannten Host mit und ohne www, nicht für beliebige Unterseiten anderer Hosts.
  // robots.txt nennt die Regeln für Programme. Lesbar ist sie nur dort, wo es auch etwas Freies abzurufen gibt.
  if (ziel.pathname === "/robots.txt" && !ziel.search
    && EINTRAEGE.some(e => e.nutzung === "frei" && host.replace(/^www\./, "") === e.host))
    return { nutzung: "frei", grund: "Regeln für Programme", schluessel: host };
  const treffer = EINTRAEGE.filter(e => e.anfang
    ? host.replace(/^www\./, "") === e.host && pfadEindeutig && ziel.pathname.startsWith(e.anfang)
      && (!e.muster || e.muster.test(ziel.pathname + ziel.search))
    : host === e.host || host.endsWith("." + e.host));
  const e = treffer[0];
  return e ? { nutzung: e.nutzung, grund: e.grund, schluessel: e.schluessel, ...(e.nurMitVermerk ? { nurMitVermerk: true } : {}) }
    : { nutzung: "nein", grund: "Nutzungsrechte nicht geprüft", schluessel: null };
}

// Reine Tatsachen wie Sitzungstermine und Tagesordnungspunkte sind nicht geschützt. Das hat der Bundestag schriftlich
// bestätigt (docs/betrieb/bundestag-faktenbetrieb-20261118.md). Die Freigabe hängt am Abrufweg, nicht an der Adresse:
// `recht` nennt dieselben Seiten weiter gesperrt, weil jeder andere Abruf ihren Text speichern würde.
const FAKTEN = Object.freeze({ nutzung: "fakten", grund: "nur Termine, Nummern und Link, kein Text", schluessel: "bundestag.de" });

// Letzte Schranke vor jedem Netzabruf, auch vor jeder Weiterleitung.
// `ohneVermerkpruefung`: Der Aufrufer prüft keinen Lizenzvermerk auf der Seite.
function pruefeAbruf(url, { artikelseite = false, faktenweg = null, ohneVermerkpruefung = false } = {}) {
  if (faktenweg && require("./quellen-bundestag-termine").faktenadresse(faktenweg, url)) return FAKTEN;
  const r = recht(url);
  if (r.nutzung === "nein" || (artikelseite && r.nutzung !== "frei") || (ohneVermerkpruefung && r.nurMitVermerk))
    throw Object.assign(new Error("quellenrechte-gesperrt: " + (r.schluessel || "ungeprüfter Anbieter")), { code: "QUELLENRECHTE_GESPERRT" });
  return r;
}

// Ohne Textfreigabe bleibt nur die Überschrift. Das gilt für jeden Feed der Quelle und für den Anbieter,
// auf den ein Eintrag verlinkt: Ein freier Feed gibt fremde Texte nicht frei, auch nicht die eines Anbieters, der nicht in der
// Liste steht oder dessen Freigabe einen Vermerk verlangt, den nur sein eigener Weg mitliefert.
function nurTitel(quelle = {}, artikelUrl = "") {
  const feeds = [quelle.rssUrl, ...(Array.isArray(quelle.rssUrls) ? quelle.rssUrls : [])].filter(Boolean);
  if (!feeds.length && quelle.url) feeds.push(quelle.url);
  if (feeds.some(u => recht(u).nutzung === "titel")) return true;
  const host = u => { try { return hostname(new URL(u)).replace(/^www\./, ""); } catch { return ""; } };
  const ziel = host(artikelUrl);
  if (!ziel || feeds.some(u => host(u) === ziel)) return false;
  // Eine Fachveröffentlichung steht einzeln im Katalog: freigegebene Daten, verlinkt auf ihre eigene Originaladresse.
  if (require("./quellen-fachpublikationen").QUELLEN.some(q => q.id === quelle.id && q.original === artikelUrl)) return false;
  const r = recht(artikelUrl);
  return r.nutzung !== "frei" || (Boolean(r.nurMitVermerk) && !feeds.some(u => recht(u).schluessel === r.schluessel));
}

// Ausdrücklich gesperrte Anbieter erscheinen auch nicht über einen Dritten wie GDELT.
const ausdruecklichGesperrt = url => { const r = recht(url); return r.nutzung === "nein" && r.schluessel !== null; };

// Diese Abrufarten lesen Originalseiten oder Originaldaten eines festen Anbieters und brauchen dafür die Textfreigabe.
const ORIGINALABRUF = new Set(["berlin_lpd_feed", "berlin_senatsquellen_kette", "brandenburg_landtag_presse_kette",
  "berlin_pardok_api", "structured_download", "landesfakten", "landesfakten-serie"]);

// Grund, aus dem eine Quelle gar nicht erst eingeplant wird, sonst null. Gleiche Regel wie `pruefeAbruf` vor dem Netz.
// Kennungen ohne Erlaubnis, deren Adresse allein frei wäre. Beim BIBB-Einzeldokument ist nur der Beleg des Datums
// gesperrt. Ein gespeicherter Datenbankweg trägt diesen Beleg nicht und gälte ohne diese Sperre als frei.
const GESPERRTE_KENNUNGEN = new Set(["fach-bibb-qube-21168"]);

function quelleGesperrt(quelle = {}) {
  if (GESPERRTE_KENNUNGEN.has(quelle.id)) return "quellenrechte-gesperrt: " + quelle.id;
  const A = require("./bundestag-abstimmungslisten");
  const adressen = quelle.id === A.SOURCE_ID ? [A.LISTEN_URL]
    : [...new Set([quelle.rssUrl, ...(Array.isArray(quelle.rssUrls) ? quelle.rssUrls : [])].filter(Boolean))];
  if (!adressen.length && quelle.url) adressen.push(quelle.url);
  // Nur die exakt gebundene Terminquelle, nicht eine andere Quelle mit derselben Adresse.
  const faktenweg = require("./quellen-bundestag-termine").quelle(quelle)?.id;
  try {
    for (const adresse of adressen) pruefeAbruf(adresse, { artikelseite: ORIGINALABRUF.has(quelle.crawlMethod), faktenweg });
    // Eine Fachpublikation liest zusätzlich die Mitteilung, die ihr Datum belegt. Ohne sie entsteht kein Beitrag.
    if (quelle.bekanntgabe) pruefeAbruf(quelle.bekanntgabe, { artikelseite: true });
  } catch (error) { return error.message; }
  return null;
}

// Ein Informationsbereich ist nur Pflicht, wenn ihn mindestens eine erlaubte Quelle liefern kann (morgen-abdeckung.js).
// Der Quellenprüfstand öffnet `quelleGesperrt` für seine simulierten Abrufe. Diese Frage beantwortet auch dort die echte Liste.
const darfLiefern = quelle => Boolean(quelle) && quelleGesperrt(quelle) === null;

module.exports = { RECHTE, abrufabstand, recht, pruefeAbruf, quelleGesperrt, darfLiefern, nurTitel, ausdruecklichGesperrt };
