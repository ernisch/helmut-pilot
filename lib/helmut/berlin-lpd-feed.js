"use strict";

// Helmut — strenger, rein lokaler Leser fuer den amtlichen RSS-Gesamtfeed der Berliner
// Landespressestelle (Presseportal des Landes Berlin, LPD).
// =============================================================================================
// BELEGTER ANLASS (30.11.2026, rein lesend): Der bisher gebundene Weg `rp-be-landesregierung`
// zeigt auf eine Google-News-Suche. Der amtliche Gesamtfeed antwortet mit HTTP 200 und
// aktuellen Meldungen, ABER nur in der Form
//   https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1…6
// (zehn Items je Seite, Teaser 340–450 Zeichen). Ohne `page` ist der Kanal leer, und der
// Parameter `institutions[]` sowie die Einzelfeeds der Haeuser liefern seit 2021 nur noch
// alte Eintraege (belegt: alle Links aus 2021). Beides wird deshalb hier ausgeschlossen.
//
// DER FEED MISCHT ALLE BEHOERDEN: Polizei ~35 %, Bezirksaemter ~30 %. Fuer die amtliche
// Regierungsebene zaehlt ausschliesslich der Linkpfad `/sen/…` (Senatsverwaltungen) und
// `/rbmskzl/…` (Regierender Buergermeister / Senatskanzlei). Alles andere wird verworfen —
// nicht als Fehler, sondern als bewusst nicht uebernommene Fremdmeldung.
//
// Dieser Leser ist REINE LOGIK: kein Netzwerk, keine Datei-, DB-, Modell- oder
// Productionwirkung. Fail closed: fremder Host, fremder Pfad, fehlende Pflichtfelder,
// doppelte Kennung, ungueltiges Datum oder zu grosser Body brechen ab.
//
// Der Leser bindet NICHT an den Artikel. Er liefert nur Fundstellen (Titel, Originaladresse,
// Publikationstag, Teaser); die Bindung an das amtliche Original prueft der Aufrufer.

const VERSION = "berlin-lpd-feed-v1";

const MAX_XML_BYTES = 1024 * 1024;
const MAX_ITEMS = 12;

// Feste Abrufadresse: genau diese Portalseite, ausschliesslich mit `page`.
const ANFRAGE_BASIS = "https://www.berlin.de/presse/pressemitteilungen/index/feed";
const HOSTS = new Set(["www.berlin.de", "berlin.de"]);
const FEED_PFAD = "/presse/pressemitteilungen/index/feed";

// Die einzigen Linkpfade, die als amtliche Regierungsebene gelten.
const SENATS_PFADE = Object.freeze(["/sen/", "/rbmskzl/"]);

// RFC 822 mit EXPLIZITEM numerischem Offset. Benannte Zonen sind nicht zulaessig.
const RFC_PUBDATE =
  /^(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat), (\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2}):?(\d{2})$/;

const MONATE = Object.freeze({
  Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6,
  Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12
});

function fordere(bedingung, grund) {
  if (!bedingung) throw new Error("berlin-lpd-feed-" + grund);
}

// --- Adressen ---------------------------------------------------------------------------------

function pruefeFeedAdresse(wert) {
  let url;
  try { url = new URL(String(wert)); } catch { return null; }
  if (url.protocol !== "https:") return null;
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  if (url.pathname !== FEED_PFAD) return null;
  if (url.hash) return null;
  const params = [...url.searchParams.keys()];
  if (params.length > 1 || (params.length === 1 && params[0] !== "page")) return null;
  if (params.length === 1) {
    const seite = url.searchParams.get("page");
    if (!/^\d{1,2}$/.test(String(seite)) || Number(seite) < 1) return null;
  }
  return url;
}

// Ist diese Artikeladresse eine amtliche Regierungsmeldung?
function istSenatsPfad(wert) {
  let url;
  try { url = new URL(String(wert)); } catch { return false; }
  if (url.protocol !== "https:") return false;
  if (!HOSTS.has(url.hostname.toLowerCase())) return false;
  return SENATS_PFADE.some((praefix) => url.pathname.startsWith(praefix));
}

// --- Datum ------------------------------------------------------------------------------------

function tagAusPubDate(wert) {
  const m = RFC_PUBDATE.exec(String(wert || "").trim());
  if (!m) return null;
  const tag = Number(m[1]);
  const monat = MONATE[m[2]];
  const jahr = Number(m[3]);
  const stunde = Number(m[4]);
  const minute = Number(m[5]);
  const sekunde = Number(m[6]);
  const offStunde = Number(m[8]);
  const offMinute = Number(m[9]);
  if (!Number.isFinite(jahr) || jahr < 1900 || jahr > 2100) return null;
  if (stunde > 23 || minute > 59 || sekunde > 60) return null;
  if (offStunde > 14 || offMinute > 59) return null;
  const probe = new Date(Date.UTC(jahr, monat - 1, tag));
  if (probe.getUTCFullYear() !== jahr || probe.getUTCMonth() !== monat - 1 || probe.getUTCDate() !== tag) return null;
  const pad = (n) => String(n).padStart(2, "0");
  return `${jahr}-${pad(monat)}-${pad(tag)}`;
}

// --- Sehr kleiner, strenger XML-Leser ----------------------------------------------------------
// Kein DOM-Paket, keine Regex-Elementgrenzen ueber die ganze Datei: Elemente werden ueber ihre
// eigene, passende schliessende Auszeichnung geschnitten; Verschachtelung ist verboten.

function entitaeten(text) {
  return String(text)
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function ohneCdata(text) {
  return String(text).replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");
}

// Genau ein Element `name` im Bereich; gibt seinen Inhalt zurueck oder null.
function feld(bereich, name) {
  const auf = `<${name}>`;
  const zu = `</${name}>`;
  let start = bereich.indexOf(auf);
  if (start < 0) {
    const aufAttr = new RegExp(`<${name}(?:\\s[^>]*)?>`, "i").exec(bereich);
    if (!aufAttr) return null;
    start = aufAttr.index;
    const ende = bereich.indexOf("</" + name + ">", start);
    if (ende < 0) return null;
    return bereich.slice(start + aufAttr[0].length, ende);
  }
  const ende = bereich.indexOf(zu, start);
  if (ende < 0) return null;
  // Eine zweite Instanz desselben Feldes im selben Item ist mehrdeutig.
  if (bereich.indexOf(auf, ende + zu.length) >= 0) throw new Error("berlin-lpd-feed-feld-mehrdeutig-" + name);
  return bereich.slice(start + auf.length, ende);
}

function bereiche(bereich, name) {
  const out = [];
  const auf = `<${name}>`;
  const zu = `</${name}>`;
  let i = 0;
  for (;;) {
    const start = bereich.indexOf(auf, i);
    if (start < 0) break;
    const ende = bereich.indexOf(zu, start);
    if (ende < 0) throw new Error("berlin-lpd-feed-item-nicht-geschlossen");
    out.push(bereich.slice(start + auf.length, ende));
    i = ende + zu.length;
  }
  return out;
}

// --- Hauptpruefung -----------------------------------------------------------------------------

function pruefeLpdFeed(eingabe) {
  fordere(eingabe && typeof eingabe === "object" && !Array.isArray(eingabe), "eingabe-ungueltig");
  const { url, finalUrl, http, xml } = eingabe;

  fordere(Number.isInteger(http) && http === 200, "http-nicht-ok");
  fordere(typeof xml === "string" && xml.length > 0, "xml-fehlt");
  fordere(Buffer.byteLength(xml, "utf8") <= MAX_XML_BYTES, "xml-zu-gross");
  fordere(!/<(?:script|style)\b/i.test(xml), "xml-skript");

  const anfrage = pruefeFeedAdresse(url);
  const final = pruefeFeedAdresse(finalUrl);
  fordere(anfrage, "anfrageadresse-ungueltig");
  fordere(final, "finaladresse-ungueltig");

  // Genau EIN Kanal; kein zweiter Feed im selben Body.
  const kanaele = bereiche(xml, "channel");
  fordere(kanaele.length === 1, "kanal-mehrdeutig-oder-fehlend");
  const kanal = kanaele[0];
  // Der Kanalkopf endet beim ersten <item>; sonst wuerde der Kanaltitel mit den Item-Titeln
  // verwechselt (mehrdeutig).
  const ersterItem = kanal.indexOf("<item>");
  const kopf = ersterItem < 0 ? kanal : kanal.slice(0, ersterItem);
  const kanalTitel = feld(kopf, "title");
  fordere(kanalTitel != null && ohneCdata(kanalTitel).trim().length > 0, "kanal-titel-fehlend");

  const itemBereiche = bereiche(kanal, "item");
  fordere(itemBereiche.length > 0 && itemBereiche.length <= MAX_ITEMS, "item-anzahl-ungueltig");

  const gesehen = new Set();
  const items = [];
  let verworfen = 0;

  for (const roh of itemBereiche) {
    const titel = feld(roh, "title");
    const link = feld(roh, "link");
    const pubDate = feld(roh, "pubDate");
    const beschreibung = feld(roh, "description");
    fordere(titel != null && link != null && pubDate != null, "item-pflichtfeld-fehlend");

    const titelText = entitaeten(ohneCdata(titel)).trim();
    const linkText = entitaeten(ohneCdata(link)).trim();
    fordere(titelText.length > 0, "item-titel-leer");
    fordere(linkText.length > 0, "item-link-leer");

    // Fremde oder unsichere Adressen sind ein Fehler, nicht eine Auslassung.
    const ziel = new URL(linkText);
    fordere(ziel.protocol === "https:", "item-link-nicht-https");
    fordere(HOSTS.has(ziel.hostname.toLowerCase()), "item-link-fremder-host");

    const publikationstag = tagAusPubDate(ohneCdata(pubDate));
    fordere(publikationstag !== null, "item-datum-ungueltig");
    fordere(!gesehen.has(linkText), "item-doppelt");
    gesehen.add(linkText);

    if (!istSenatsPfad(linkText)) { verworfen += 1; continue; }

    const teaser = entitaeten(ohneCdata(beschreibung == null ? "" : beschreibung))
      .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

    items.push(Object.freeze({
      url: linkText,
      titel: titelText,
      publikationstag,
      teaser
    }));
  }

  return Object.freeze({
    version: VERSION,
    kanal: entitaeten(ohneCdata(kanalTitel)).trim(),
    seite: anfrage.searchParams.has("page") ? Number(anfrage.searchParams.get("page")) : null,
    items: Object.freeze(items),
    verworfen
  });
}

module.exports = {
  VERSION, ANFRAGE_BASIS, MAX_ITEMS, SENATS_PFADE, FEED_PFAD,
  pruefeFeedAdresse, istSenatsPfad, tagAusPubDate, pruefeLpdFeed
};
