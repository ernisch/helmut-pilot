"use strict";

const { isDeepStrictEqual } = require("node:util");
const { publikationszeit } = require("./quellen-publikationszeit");
const { BUND_EINTEILUNG, BUND_WAHLKREISNAMEN } = require("./quellenarchitektur/seeds/regionale-originale");

const ID = "ni-landtag-drucksachen";
const HOST = "landtag-niedersachsen.de";
const URL = `https://www.${HOST}/rss/drucksachen.xml`;
const HERAUSGEBER = "Niedersächsischer Landtag";
const NUMMER = "19/12425";
const ORIGINAL = `https://www.${HOST}/drucksachen/drucksachen_19_12500/12001-12500/19-12425.pdf`;
const TITEL = `Kleine Anfrage ${NUMMER} zur kinderärztlichen Versorgung in Salzgitter-Bad`;
const ZEIT = "2026-12-21T08:03:51.000Z";
const WAHLKREIS = `${BUND_EINTEILUNG}/bund-99/land-3/wahlkreis-49.html`;

// Die Amtsdrucksache belegt Anfrage und Ort. Der RSS-Titel belegt nur die Nummer.
// Die Wahlkreiseinteilung belegt Salzgitter selbst, nicht beliebige Ortsnennungen im Feed.
function beleg() {
  return {
    version: 1, sourceId: ID, feedUrl: URL, articleUrl: ORIGINAL, scope: "title_link_metadata",
    evidenceRole: "official_primary", publicationTime: ZEIT,
    documentReference: { kind: "Kleine Anfrage", number: NUMMER },
    regionalbezug: { nummer: 49, name: BUND_WAHLKREISNAMEN[49], originalUrl: WAHLKREIS }
  };
}

function quelle(source) {
  return source?.id === ID && source.retrievalPathId === `rp-${ID}` && source.type === "parliament"
    && source.crawlMethod === "rss" && source.url === URL && (source.rssUrl == null || source.rssUrl === URL)
    && (source.rssUrls == null || Array.isArray(source.rssUrls) && source.rssUrls.every(url => url === URL));
}

const rssKinder = (knoten, name) => knoten.children.filter(kind => kind.ns === "" && kind.local === name);
function itemFeld(item, name) {
  const felder = rssKinder(item, name);
  return felder.length === 1 && !felder[0].children.length ? felder[0].parts.join("").trim() : null;
}

function parse(xml, abgerufenAm, source) {
  let wurzel;
  try { wurzel = require("./quellen-eurlex-original").leseXmlStruktur(xml, 128 * 1024); }
  catch (error) { throw Error("niedersachsen-drucksachen-rss-ungueltig", { cause: error }); }
  const kanaele = rssKinder(wurzel, "channel");
  if (wurzel.ns !== "" || wurzel.local !== "rss" || kanaele.length !== 1)
    throw Error("niedersachsen-drucksachen-rss-ungueltig");
  const treffer = rssKinder(kanaele[0], "item").slice(0, 60).filter(item => itemFeld(item, "link") === ORIGINAL);
  if (treffer.length !== 1 || itemFeld(treffer[0], "title") !== `Drucksachennummer ${NUMMER}`
    || publikationszeit(itemFeld(treffer[0], "pubDate")) !== ZEIT) return null;
  const crawler = require("./crawler");
  const raw = crawler.normalizeRawItem({ title: TITEL, url: ORIGINAL, publishedAt: ZEIT }, { ...source, name: HERAUSGEBER });
  return raw && { ...raw, content: "", excerpt: "", retrievedAt: abgerufenAm, parlamentsdatenHerkunft: beleg() };
}

function vorliegendeBelege(value) {
  return [value.parlamentsdatenHerkunft, value.raw?.parlamentsdatenHerkunft].filter(m => m != null);
}

function beansprucht(value = {}) {
  return [value.sourceId, value.source_id, value.primary_source_id].includes(ID)
    || vorliegendeBelege(value).some(m => m.sourceId === ID);
}

function lese(value) {
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  const urls = [value.url, value.canonical_url].filter(Boolean);
  const daten = [value.publishedAt, value.published_at].filter(datum => datum != null);
  const belege = vorliegendeBelege(value);
  const erwartet = beleg(), kanonisch = require("./dedup").canonicalizeUrl(ORIGINAL);
  return ids.length && ids.every(id => id === ID) && value.title === TITEL
    && urls.length && urls.every(url => url === ORIGINAL || url === kanonisch)
    && daten.length && daten.every(datum => publikationszeit(datum) === ZEIT)
    && belege.length && belege.every(m => isDeepStrictEqual(m, erwartet)) ? erwartet : null;
}

function hinweis(value) {
  return lese(value) && { sourceId: ID, articleUrl: ORIGINAL, originalUrl: ORIGINAL,
    originalLabel: "Originaldrucksache beim Niedersächsischen Landtag",
    text: `${HERAUSGEBER}, Drucksache ${NUMMER}, Kleine Anfrage zur schriftlichen Beantwortung.`,
    licenseUrl: `https://www.${HOST}/impressum/`, changes: "Sachlicher Metadatentitel. Das verlinkte Original bleibt unverändert." };
}

module.exports = { ID, HOST, URL, quelle, parse, beansprucht, lese, hinweis };
