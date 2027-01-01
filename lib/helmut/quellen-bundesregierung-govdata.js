"use strict";

const { isDeepStrictEqual } = require("node:util");
const { hash } = require("./quellen-lektuerebeleg");
const { publikationsdatum } = require("./quellen-zeitvertrag");

const ID = "bundesregierung-presse-govdata-rss";
const URL_XML = "https://www.bundesregierung.de/service/opendata/breg-de/pressemitteilungen-1584990.xml";
const LIZENZBELEG = "https://www.govdata.de/ckan/api/3/action/package_show?id=bundesregierung--pressemitteilungen";
// Im Original gelesen am 01.01.2027: Der Datensatz steht unter dl-de/by-2-0, die Datei selbst ist als amtliches Werk markiert.
const LIZENZ = "Datenlizenz Deutschland – Namensnennung – Version 2.0 (www.govdata.de/dl-de/by-2-0)";
// Dieselbe Grenze wie bei den anderen freien Quellen. Mit 240 Zeichen blieben 107 von 640 Mitteilungen ohne ganzen Satz.
const TEXT_MAX = 1200;
const NAME = "Presse- und Informationsamt der Bundesregierung";
const QUELLE = Object.freeze({
  id: ID, name: NAME, url: URL_XML, crawlMethod: "rss", type: "ministry", evidenceRole: "official_primary",
  priority: 80, maxItems: 12, active: false, preparedOnly: true, packageKeys: ["bund-basis"],
  // Trägt den Teil „Texte der Pressemitteilungen“, der RSS-Feed den Teil „übrige Meldungen“. Der Bereich braucht beide (morgen-abdeckung.js, TEILE).
  coverageClasses: ["regierung_bund"], rightsReviewRequired: false,
  usagePolicy: { scope: "standard_rss_text_excerpts", status: "text_excerpts_only", commercialUseApproved: true,
    fullTextAllowed: false, imagesAllowed: false, aiTrainingAllowed: false, attributionRequired: true,
    attribution: NAME, evidenceUrls: [LIZENZBELEG] }
});

function istQuelle(q = {}) {
  const wege = [q.url, q.rssUrl, ...(Array.isArray(q.rssUrls) ? q.rssUrls : [])].filter(Boolean);
  return q.id === ID && q.crawlMethod === "rss" && (q.rssUrls == null || Array.isArray(q.rssUrls))
    && (q.retrievalPathId == null || q.retrievalPathId === `rp-${ID}`)
    && wege.length > 0 && wege.every(weg => weg === URL_XML);
}

function originalAdresse(adresse) {
  return typeof adresse === "string" && adresse.length <= 550
    // Namen mit Sonderzeichen stehen kodiert in der Adresse („p%C3%A9gard“). Erlaubt sind nur gültige Zwei-Byte-Zeichen, kein Pfadzeichen.
    && /^https:\/\/www\.bundesregierung\.de\/breg-de\/aktuelles\/(?:[a-z0-9-]|%(?:C[2-9A-F]|D[0-9A-F])%[89AB][0-9A-F])+-[1-9]\d{5,9}$/u.test(adresse);
}

function excerpt(text, title) {
  const E = require("./quellen-auszug");
  const original = E.plain(text);
  const sonderrechte = /©|copyright|alle rechte vorbehalten|all rights reserved|cc[ -]by(?:[ -]sa)?[ -]n[cd]|vervielfältigung nur|nur\s+(?:für|fuer)\s+(?:(?:den|die|das)\s+)?(?:privat|nicht[ -]?kommerziell)|nicht[ -]?kommerziell\w*\s+(?:zwecke|nutzung|verwendung|gebrauch)/iu;
  if (sonderrechte.test(original)) return null;
  const praefix = E.satzpraefix(original, Math.min(TEXT_MAX, original.length));
  return E.hatOriginalinhalt({ title, summary: praefix }) ? praefix : null;
}

function proof({ url, title, zeit, text, quelltextHash }) {
  if (!originalAdresse(url) || typeof title !== "string" || !title.trim() || title.length > 300 || !zeit) return null;
  if (text ? !/^[a-f0-9]{64}$/u.test(quelltextHash || "") : quelltextHash !== null) return null;
  return { version: 1, sourceId: ID, feedUrl: URL_XML, articleUrl: url, articleTitle: title,
    publishedAt: zeit, scope: text ? "licensed_rss_excerpt" : "title_link_metadata",
    excerptHash: text ? hash(text) : null, quelltextHash };
}

function baue(q, item) {
  if (!istQuelle(q)) return null;
  const quelltext = require("./quellen-auszug").plain(item.content);
  const text = excerpt(quelltext, item.title);
  const beleg = proof({ url: item.url, title: item.title, zeit: publikationsdatum(item.publishedAt)?.iso,
    text, quelltextHash: text ? hash(quelltext) : null });
  return beleg ? { beleg, text } : null;
}

function claims(d = {}) {
  return [d?.sourceId, d?.source_id, d?.primary_source_id, d?.parlamentsdatenHerkunft?.sourceId,
    d?.raw?.parlamentsdatenHerkunft?.sourceId].includes(ID);
}

function lese(d = {}) {
  const gespeicherte = [d.parlamentsdatenHerkunft, d.raw?.parlamentsdatenHerkunft].filter(Boolean);
  const beleg = gespeicherte[0];
  if (!beleg || gespeicherte.some(wert => !isDeepStrictEqual(wert, beleg))) return null;
  const ids = [d.sourceId, d.source_id, d.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => id !== ID) || !originalAdresse(d.url)
    || d.canonical_url && d.canonical_url !== require("./dedup").canonicalizeUrl(d.url)) return null;
  const zeit = [d.publishedAt, d.published_at].filter(Boolean).map(datum => publikationsdatum(datum)?.iso);
  if (!zeit.length || zeit.some(wert => !wert || wert !== zeit[0])) return null;
  const text = d.summary || d.content || null;
  if (text && excerpt(text, d.title) !== text) return null;
  const soll = proof({ url: d.url, title: d.title, zeit: zeit[0], text, quelltextHash: beleg.quelltextHash });
  return isDeepStrictEqual(soll, beleg) ? { beleg: soll, text } : null;
}

function hinweis(d, angezeigteUrl) {
  const fund = lese(d);
  if (!fund) return null;
  const { beleg } = fund;
  if (angezeigteUrl && ![beleg.articleUrl, require("./dedup").canonicalizeUrl(beleg.articleUrl)].includes(angezeigteUrl)) return null;
  return { sourceId: beleg.sourceId, scope: beleg.scope, articleTitle: beleg.articleTitle, publishedAt: beleg.publishedAt,
    articleUrl: angezeigteUrl || beleg.articleUrl, originalUrl: beleg.articleUrl,
    originalLabel: "Original der Bundesregierung", licenseUrl: LIZENZBELEG, text: NAME,
    changes: (fund.text ? "Gekürzter Auszug aus der amtlichen XML-Fassung. Zusammenfassungen stammen von Helmut."
      : "Titel und Originalverweis aus der amtlichen XML-Fassung.") + ` Lizenz: ${LIZENZ}.` };
}

function belegtGleicheFassung(kanonisch, fundstelle) {
  if (kanonisch.source_id !== "bundesregierung" || kanonisch.source_name !== "Bundesregierung"
    || kanonisch.source_type !== "ministry" || kanonisch.title !== fundstelle.title
    || [kanonisch.raw?.retrievalPathId, kanonisch.quellenabrufpfad].filter(Boolean)
      .some(pfad => pfad !== "rp-bundesregierung")) return false;
  const fund = lese(fundstelle);
  if (!fund || publikationsdatum(kanonisch.published_at)?.iso !== fund.beleg.publishedAt) return false;
  const alterText = require("./quellen-auszug").plain(kanonisch.summary);
  // Ein identischer Einstieg kann eine spätere Korrektur verdecken.
  return fund.text === null || (alterText === fund.text || alterText.startsWith(fund.text + " "))
    && hash(alterText) === fund.beleg.quelltextHash;
}

module.exports = { ID, URL_XML, QUELLE, TEXT_MAX, istQuelle, originalAdresse, baue, claims, lese, hinweis, belegtGleicheFassung };
