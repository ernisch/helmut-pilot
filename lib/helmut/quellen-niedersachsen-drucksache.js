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

function parse(xml, abgerufenAm, source) {
  const markup = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|^\s*<\?xml[^?]*\?>/gu, "").trim();
  if (!/^<rss\b[^>]*>\s*<channel\b[^>]*>[\s\S]*<\/channel>\s*<\/rss>$/u.test(markup)
    || /<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(markup)) throw Error("niedersachsen-drucksachen-rss-ungueltig");
  const crawler = require("./crawler");
  const treffer = crawler.parseRssItems(xml, 60, false, { nurMetadaten: true }).filter(item => item.url === ORIGINAL);
  if (treffer.length !== 1 || treffer[0].title !== `Drucksachennummer ${NUMMER}`
    || publikationszeit(treffer[0].publishedAt) !== ZEIT) return null;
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
