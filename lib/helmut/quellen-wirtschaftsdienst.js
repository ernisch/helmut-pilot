"use strict";

const { hash } = require("./briefing-speicher");
const { isDeepStrictEqual } = require("node:util");

const ID = "fach-wirtschaftsdienst-rss";
const PATH_ID = `rp-${ID}`;
const HOST = "reference-global.com";
const URL_RSS = `https://${HOST}/2/rss/journal/WD`;
const NAME = "Wirtschaftsdienst (ZBW)";
const VERLAG = "ZBW – Leibniz-Informationszentrum Wirtschaft";
const LIZENZ = "https://creativecommons.org/licenses/by/4.0";
const ORIGINAL_MAX = 20;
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

const ohneVersteckteInhalte = html => html.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
const sichtbarGebunden = ({ a }) => !Object.hasOwn(a, "hidden") && (!Object.hasOwn(a, "style") || a.style === "outline:none")
  && a["aria-hidden"]?.toLowerCase() !== "true" && !a.class?.split(/\s+/).includes("hidden");

function artikelLizenz(url, kopf, dokument, title, doi) {
  const { attrs, bloecke } = require("./artikelkontext-gewinnung");
  const { plain } = require("./quellen-auszug");
  const sichtbar = ohneVersteckteInhalte(dokument);
  try {
    const canonical = [...ohneVersteckteInhalte(kopf).matchAll(/<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
      .map(m => attrs(m[0])).filter(a => a.rel === "canonical");
    if (canonical.length !== 1 || canonical[0].href !== url) return null;
    const ohneVorlagen = dokument.replace(/<(template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
    const strukturdaten = [...ohneVorlagen.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
      .filter(m => attrs(`<script${m[1]}>`).type === "application/ld+json")
      .map(m => JSON.parse(m[2])).filter(j => j?.["@type"] === "ScholarlyArticle");
    if (strukturdaten.length !== 1) return null;
    const [artikel] = strukturdaten;
    if (artikel.url !== url || artikel.identifier?.propertyID !== "doi" || artikel.identifier.value !== doi
      || plain(artikel.headline) !== plain(title) || artikel.isPartOf?.issn !== "1613-978X"
      || artikel.isAccessibleForFree !== true) return null;
    const autoren = Array.isArray(artikel.author) ? artikel.author.map(a => plain(a?.name)) : null;
    const jahr = /^20[2-9][0-9]$/.test(doi.slice(11, 15)) ? doi.slice(11, 15) : null;
    if (!lizenzGueltig({ autoren, jahr, url: LIZENZ }, doi)) return null;

    // Das Rechtefeld muss im sichtbaren Artikelcontainer auf dessen
    // Überschrift folgen. CC-Links in Navigation, Empfehlungen oder Skripten
    // zählen dort ebenso wenig wie die Rechtezeile eines anderen Autors.
    const haupt = bloecke(sichtbar, "div", a => a.id === "main-content");
    if (haupt.length !== 1 || !sichtbarGebunden(haupt[0])) return null;
    const ueberschriften = bloecke(haupt[0].inhalt, "h1");
    if (ueberschriften.length !== 1 || !sichtbarGebunden(ueberschriften[0])
      || plain(ueberschriften[0].inhalt) !== plain(title)) return null;
    const felder = bloecke(haupt[0].inhalt, "div", a => a.class === "text-neutral-20 leading-relaxed");
    const rechte = felder.filter(f => plain(f.inhalt).includes("This work is licensed under"));
    if (rechte.length !== 1 || !sichtbarGebunden(rechte[0]) || rechte[0].start <= ueberschriften[0].start) return null;
    const sperren = ["article", "div", "section", "aside", "footer"].flatMap(tag =>
      bloecke(haupt[0].inhalt, tag, a => ["aside", "footer"].includes(tag) || !sichtbarGebunden({ a })));
    if (sperren.some(b => [rechte[0], ueberschriften[0]].some(feld => b.start < feld.start
      && b.start + b.html.length > feld.start))) return null;
    const absatz = /^\s*<p>([^<]*)<br\s*\/?>\s*This work is licensed under the\s*<a\b([^<>]*)>\s*Creative Commons Attribution 4\.0 License\s*<\/a>\.\s*<\/p>\s*$/i.exec(rechte[0].inhalt);
    if (!absatz || plain(absatz[1]) !== plain(`© ${jahr} ${autoren.join(", ")}, published by ${VERLAG}`)) return null;
    const link = attrs(`<a${absatz[2]}>`);
    if (!sichtbarGebunden({ a: link }) || (link.href !== LIZENZ && link.href !== LIZENZ + "/")) return null;
    return { autoren, jahr, url: LIZENZ };
  } catch { return null; }
}

function lizenzGueltig(lizenz, doi) {
  if (!lizenz || !Array.isArray(lizenz.autoren) || lizenz.autoren.length > 30
    || lizenz.autoren.some(a => typeof a !== "string" || !a || a.length > 150
      || require("./quellen-auszug").plain(a) !== a)) return false;
  return isDeepStrictEqual(lizenz, { autoren: lizenz.autoren, jahr: doi.slice(11, 15), url: LIZENZ });
}

function original(url, html) {
  if (!artikelUrl(url) || typeof html !== "string") return null;
  const E = require("./quellen-auszug");
  const { attrs, bloecke } = require("./artikelkontext-gewinnung");
  const dokument = html.replace(/<!--[\s\S]*?-->/g, "");
  const metaFelder = new Map();
  let kopf;
  try {
    const koepfe = bloecke(dokument, "head");
    if (koepfe.length !== 1) return null;
    kopf = koepfe[0].inhalt;
    const erwartet = new Set(["citation_title", "citation_publication_date", "citation_abstract",
      "og:url", "citation_doi", "dc.title", "dc.description", "robots"]);
    for (const [tag] of ohneVersteckteInhalte(kopf).matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
      const a = attrs(tag), name = (a.name || a.property || "").toLowerCase();
      if (!erwartet.has(name)) continue;
      if (metaFelder.has(name)) return null;
      metaFelder.set(name, a.content || "");
    }
  } catch { return null; }
  const meta = name => metaFelder.get(name) || "";
  const title = meta("citation_title");
  const date = meta("citation_publication_date");
  // Das Verlagssystem maskiert in citation_abstract die Absatz-Tags
  // zusätzlich zur Maskierung des Meta-Attributs.
  const abstract = meta("citation_abstract");
  const text = E.plain(/^&lt;p&gt;([\s\S]+)&lt;\/p&gt;$/.exec(abstract)?.[1] ?? abstract);
  const doi = new URL(url).pathname.slice(9);
  // Feedtexte und Feedzeit bleiben außen vor; die Abstract-Metadaten
  // werden erst durch die gebundene Rechtezeile dieses Artikels zugelassen.
  if (!title || meta("og:url") !== url || meta("citation_doi") !== doi
    || E.plain(meta("dc.title")) !== E.plain(title) || !/^20[2-9][0-9]\/[0-9]{2}\/[0-9]{2}$/.test(date)
    || !text || text !== E.plain(meta("dc.description")) || text.length > 2000
    || E.stoertext(text) || /\b(?:nosnippet|noindex|noai)\b/i.test(meta("robots"))) return null;
  const lizenz = artikelLizenz(url, kopf, dokument, title, doi);
  if (!lizenz) return null;
  const datum = date.replaceAll("/", "-");
  const publishedAt = new Date(datum + "T00:00:00.000Z");
  if (!Number.isFinite(publishedAt.getTime()) || publishedAt.toISOString().slice(0, 10) !== datum) return null;
  const content = E.satzpraefix(text, 480);
  return content ? { title, url, publishedAt: publishedAt.toISOString(), content, wirtschaftsdienstLizenz: lizenz } : null;
}

function beleg(title, url, publishedAt, excerpt, lizenz) {
  if (typeof title !== "string" || !title || title.length > 300 || !artikelUrl(url)
    || !Number.isFinite(Date.parse(publishedAt)) || typeof excerpt !== "string" || !excerpt || excerpt.length > 480
    || !lizenzGueltig(lizenz, new URL(url).pathname.slice(9))) return null;
  const nachweis = { version: 2, sourceId: ID, scope: "licensed_abstract_excerpt", feedUrl: URL_RSS, articleUrl: url,
    publishedAt: new Date(publishedAt).toISOString(), titleHash: hash(title), excerptHash: hash(excerpt), lizenz };
  return { ...nachweis, belegHash: hash(nachweis) };
}

function lese(value) {
  const m = value.parlamentsdatenHerkunft || value.raw?.parlamentsdatenHerkunft;
  if (!m || value.parlamentsdatenHerkunft && value.raw?.parlamentsdatenHerkunft
    && !isDeepStrictEqual(value.parlamentsdatenHerkunft, value.raw.parlamentsdatenHerkunft)) return null;
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => id !== ID)) return null;
  const excerpt = value.summary ?? require("./dedup").sourceExcerpt(value);
  const erwartung = beleg(value.title, value.url || value.canonical_url, value.publishedAt || value.published_at, excerpt, m.lizenz);
  return erwartung && isDeepStrictEqual(m, erwartung) ? erwartung : null;
}

function originalListe(urls) {
  return Array.isArray(urls) && urls.length <= ORIGINAL_MAX && new Set(urls).size === urls.length && urls.every(artikelUrl);
}

function fortsetzungsstand(bindung, offen, ergebnis) {
  const stand = { bindung, offen, ergebnis };
  return { ...stand, hash: hash(stand) };
}

function fortsetzungGueltig(stand) {
  const e = stand?.ergebnis;
  const rohId = /^rd-[0-9a-f]{64}$/;
  return /^[a-f0-9]{64}$/.test(stand?.bindung || "")
    && originalListe(stand?.offen)
    && ["teilweise", "rohfassungen", "keine-funde", "abruf-unbestaetigt"].includes(e?.art)
    && Array.isArray(e.rohIds) && e.rohIds.length <= ORIGINAL_MAX && e.rohIds.every(id => rohId.test(id))
    && (stand.offen.length > 0 || (["teilweise", "rohfassungen"].includes(e.art) && e.rohIds.length > 0))
    && Array.isArray(e.analyse) && e.analyse.length <= ORIGINAL_MAX && e.analyse.every(a =>
      e.rohIds.includes(a?.rohId) && /^[0-9a-f]{64}$/.test(a.stand)
      && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(a.jobId))
    && isDeepStrictEqual(e, { art: e.art, rohIds: e.rohIds, analyse: e.analyse })
    && isDeepStrictEqual(stand, fortsetzungsstand(stand.bindung, stand.offen, e));
}

function leseEingangsfehler(stand, diagnose) {
  if (diagnose === undefined) return [];
  if (!stand || !diagnose || Object.keys(diagnose).length !== 2 || diagnose.fortsetzungsHash !== stand.hash
    || !require("./quellen-faelligkeit").pruefeEingangsfehler({
      art: stand.ergebnis?.art, eingangsfehler: diagnose.belege }, ORIGINAL_MAX)) return null;
  return diagnose.belege;
}

module.exports = { QUELLE, PATH_ID, HOST, ORIGINAL_MAX, beansprucht, istFeed, katalogFreigegeben, artikelUrl,
  original, beleg, lese, originalListe, fortsetzungsstand, fortsetzungGueltig, leseEingangsfehler };
