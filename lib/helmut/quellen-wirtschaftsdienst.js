"use strict";

const { hash } = require("./briefing-speicher");
const { isDeepStrictEqual } = require("node:util");

const ID = "fach-wirtschaftsdienst-rss";
const PATH_ID = `rp-${ID}`;
const HOST = "reference-global.com";
const URL_RSS = `https://${HOST}/2/rss/journal/WD`;
const NAME = "Wirtschaftsdienst (ZBW)";
const PAKETE = ["fach-wirtschaft-energie", "arbeit-und-soziales"];

const QUELLE = {
  id: ID, name: NAME, url: URL_RSS, crawlMethod: "rss", type: "media", evidenceRole: "journalistic",
  priority: 80, maxItems: 20, active: false, preparedOnly: true, packageKeys: PAKETE,
  coverageClasses: ["fachmedien"], rightsReviewRequired: false,
  usagePolicy: { status: "metadata_only", scope: "title_link_and_author_abstract", commercialUseApproved: true,
    metadataLicense: "CC0-1.0", fullTextAllowed: false, imagesAllowed: false, aiTrainingAllowed: false,
    note: "ZBW-Metadaten einschliesslich Abstract nach Abschnitt 2.3. Kein Volltext aus der CC-BY-Lizenz.",
    evidenceUrls: ["https://journals.sub.uni-hamburg.de/hup1/wirtschaftsdienst/lizenzvereinbarung",
      "https://reference-global.com/journal/WD"] }
};

function beansprucht(q = {}) {
  return [q.id, q.sourceId, q.source_id, q.primary_source_id].includes(ID)
    || [q.retrievalPathId, q.raw?.retrievalPathId].includes(PATH_ID)
    || q.parlamentsdatenHerkunft?.sourceId === ID || q.raw?.parlamentsdatenHerkunft?.sourceId === ID;
}

function istFeed(q) {
  return q?.id === ID && q.retrievalPathId === PATH_ID && q.crawlMethod === "rss" && q.url === URL_RSS
    && (q.rssUrls == null || Array.isArray(q.rssUrls))
    && [q.rssUrl, ...(q.rssUrls || [])].filter(Boolean).every(url => url === URL_RSS);
}

function katalogFreigegeben(path, paket) {
  return PAKETE.includes(paket) && path.id === PATH_ID && path.legacy_source_id === ID
    && path.publisher_id === "publisher-reference-global.com" && path.method === "rss"
    && path.parser === "rss-regex" && path.url === URL_RSS && path.activation_mode === "auto";
}

function artikelUrl(url) {
  return typeof url === "string" && /^https:\/\/reference-global\.com\/article\/10\.2478\/wd-20[2-9][0-9]-[0-9]{4}$/.test(url);
}

function original(url, html, leseMeta) {
  if (!artikelUrl(url)) return null;
  const E = require("./quellen-auszug");
  const meta = name => leseMeta(html, name);
  const title = meta("citation_title");
  const date = meta("citation_publication_date");
  const text = E.plain(meta("citation_abstract"));
  // Der Feed-Kanal trägt einen Rechtevorbehalt. Eintragstext und Feedzeit
  // werden daher nicht übernommen. Die Originalseite muss die CC-Lizenz
  // zeigen und DOI, Titel und Abstract in ihren Artikelmetadaten binden.
  const lizenz = /<a\b[^>]*href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/?"[^>]*title="Attribution 4\.0"/i.test(html);
  if (!lizenz || !title || meta("og:url") !== url || meta("citation_doi") !== new URL(url).pathname.slice(9)
    || E.plain(meta("dc.title")) !== E.plain(title) || !/^20[2-9][0-9]\/[0-9]{2}\/[0-9]{2}$/.test(date)
    || !text || text !== E.plain(meta("dc.description")) || text.length > 2000
    || E.stoertext(text) || /\b(?:nosnippet|noindex|noai)\b/i.test(meta("robots"))) return null;
  const datum = date.replaceAll("/", "-");
  const publishedAt = new Date(datum + "T00:00:00.000Z");
  if (!Number.isFinite(publishedAt.getTime()) || publishedAt.toISOString().slice(0, 10) !== datum) return null;
  const content = E.satzpraefix(text, 480);
  return content ? { title, url, publishedAt: publishedAt.toISOString(), content } : null;
}

function beleg(title, url, publishedAt, excerpt) {
  if (typeof title !== "string" || !title || title.length > 300 || !artikelUrl(url)
    || !Number.isFinite(Date.parse(publishedAt)) || typeof excerpt !== "string" || !excerpt || excerpt.length > 480) return null;
  return { version: 1, sourceId: ID, scope: "licensed_abstract_excerpt", feedUrl: URL_RSS, articleUrl: url,
    publishedAt: new Date(publishedAt).toISOString(), titleHash: hash(title), excerptHash: hash(excerpt) };
}

function lese(value) {
  const m = value.parlamentsdatenHerkunft || value.raw?.parlamentsdatenHerkunft;
  if (!m || value.parlamentsdatenHerkunft && value.raw?.parlamentsdatenHerkunft
    && !isDeepStrictEqual(value.parlamentsdatenHerkunft, value.raw.parlamentsdatenHerkunft)) return null;
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => id !== ID)) return null;
  const excerpt = value.summary ?? require("./dedup").sourceExcerpt(value);
  const erwartung = beleg(value.title, value.url || value.canonical_url, value.publishedAt || value.published_at, excerpt);
  return erwartung && isDeepStrictEqual(m, erwartung) ? erwartung : null;
}

module.exports = { QUELLE, PATH_ID, HOST, beansprucht, istFeed, katalogFreigegeben, artikelUrl, original, beleg, lese };
