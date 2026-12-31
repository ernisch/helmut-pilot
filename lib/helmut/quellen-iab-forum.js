"use strict";
// IAB-Forum: Feed des Instituts für Arbeitsmarkt- und Berufsforschung.
// Die Lizenz CC BY-SA 4.0 gilt laut https://iab-forum.de/nutzungsrechte/ nur, „sofern dort jeweils vermerkt“.
// Deshalb entscheidet der Vermerk auf der Artikelseite selbst: Mit Vermerk kommt ein Auszug, sonst nur Überschrift und Link.
const { hash } = require("./briefing-speicher");
const { isDeepStrictEqual } = require("node:util");

const ID = "fach-iab-forum-rss", PATH_ID = `rp-${ID}`, HOST = "iab-forum.de", URL_RSS = `https://${HOST}/feed/`;
const KUERZEL = "iab-forum", NAME = "IAB-Forum", LIZENZ = "https://creativecommons.org/licenses/by-sa/4.0/deed.de", PAKETE = ["arbeit-und-soziales"];
const LIZENZSATZ = "Diese Publikation ist unter folgender Creative-Commons-Lizenz veröffentlicht: "
  + "Namensnennung – Weitergabe unter gleichen Bedingungen 4.0 International (CC BY-SA 4.0): " + LIZENZ;
const ARTIKEL_MAX = 10, TEXT_MAX = 1200;

const QUELLE = {
  id: ID, name: NAME, url: URL_RSS, crawlMethod: "rss", type: "media", evidenceRole: "journalistic",
  priority: 80, maxItems: ARTIKEL_MAX, active: false, preparedOnly: true, packageKeys: PAKETE,
  coverageClasses: ["fachmedien"], rightsReviewRequired: false,
  usagePolicy: { status: "licensed_excerpt", scope: "title_link_and_licensed_excerpt", commercialUseApproved: true,
    textLicense: "CC-BY-SA-4.0", fullTextAllowed: false, imagesAllowed: false, aiTrainingAllowed: false,
    note: "Auszug nur mit Lizenzvermerk auf der Artikelseite, sonst Überschrift und Link. Bearbeitungen stehen unter CC BY-SA 4.0.",
    evidenceUrls: ["https://iab-forum.de/impressum/", "https://iab-forum.de/nutzungsrechte/"] }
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
    && path.publisher_id === `publisher-${HOST}` && path.method === "rss" && path.parser === "rss-regex"
    && path.url === URL_RSS && path.activation_mode === "auto";
}

const artikelUrl = url => typeof url === "string" && url.length <= 400
  && /^https:\/\/iab-forum\.de\/(?:en\/)?[a-z0-9]+(?:-[a-z0-9]+)+\/$/.test(url);

const istBeitrag = item => artikelUrl(item.url);

const autorenGueltig = a => Array.isArray(a) && a.length > 0 && a.length <= 20
  && a.every(n => typeof n === "string" && n.length > 2 && n.length <= 120 && require("./quellen-auszug").plain(n) === n);

// Liest Überschrift, Autoren und Textanfang einer Artikelseite. Ohne eindeutigen Lizenzvermerk: null.
function original(url, html) {
  if (!artikelUrl(url) || typeof html !== "string") return null;
  const { plain, satzpraefix, stoertext } = require("./quellen-auszug");
  const seite = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const canonical = seite.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) || [];
  const koepfe = [...seite.matchAll(/<h1\b[^>]*\bid="forum-title"[^>]*>([\s\S]*?)<\/h1>/gi)];
  const beginn = seite.split('<div class="single-content">');
  if (canonical.length !== 1 || !canonical[0].includes(`href="${url}"`) || koepfe.length !== 1 || beginn.length !== 2
    || beginn[0].length < koepfe[0].index) return null;
  const teile = beginn[1].split('<div id="lizenz">');
  const artikel = teile[0];
  // Leere Felder kommen vor. Jeder Vermerk muss genau die eine Lizenz nennen, und im Beitrag darf kein engerer stehen.
  const vermerke = teile.slice(1).map(v => v.slice(0, v.indexOf("</div>"))).filter(plain);
  if (!vermerke.length || vermerke.some(v => plain(v) !== LIZENZSATZ || !v.includes(`href="${LIZENZ}"`))
    || /creativecommons\.org\/licenses\/(?!by-sa\/4\.0)|all rights reserved|alle rechte vorbehalten|mit freundlicher genehmigung|nachdruck/i.test(artikel)
    || /<meta\b[^>]*name=["']robots["'][^>]*(?:noindex|nosnippet|noai)/i.test(seite)) return null;
  const title = plain(koepfe[0][1]);
  const autoren = [...new Set([...beginn[0].slice(koepfe[0].index)
    .matchAll(/<a\b[^>]*href="https:\/\/iab-forum\.de\/autor\/[^"]+"[^>]*>([^<]+)<\/a>/gi)].map(m => plain(m[1])))];
  if (!title || title.length > 300 || !autorenGueltig(autoren)) return null;
  // Nur Fließtext: Kästen, Bilder, Tabellen und Bildnachweise bleiben draußen, weil sie andere Rechteinhaber haben können.
  let text = artikel.replace(/<(figure|table|aside|blockquote)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  for (let vorher = ""; vorher !== text;) { vorher = text; text = text.replace(/<div\b[^>]*>(?:(?!<div\b)[\s\S])*?<\/div>/gi, ""); }
  const absaetze = [...text.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => plain(m[1]))
    .filter(p => p.length >= 60 && !/^(?:Bild|Foto|Quelle|DOI|Abbildung|Tabelle)\b/.test(p));
  const content = satzpraefix(absaetze.join(" "), TEXT_MAX);
  return content && content.length >= 60 && !stoertext(content) ? { title, content, autoren } : null;
}

// Ein Beitrag mit Lizenzvermerk trägt den Auszug, jeder andere nur Überschrift, Datum und Link.
function artikel(item, html) {
  const o = original(item.url, html);
  return o ? { title: o.title, url: item.url, publishedAt: item.publishedAt, content: o.content, iabAutoren: o.autoren }
    : { title: item.title, url: item.url, publishedAt: item.publishedAt, content: item.title };
}

function beleg(title, url, publishedAt, excerpt, autoren) {
  if (typeof title !== "string" || !title || title.length > 300 || !artikelUrl(url) || !Number.isFinite(Date.parse(publishedAt))) return null;
  const mitText = excerpt != null || autoren != null;
  if (mitText && (typeof excerpt !== "string" || !excerpt || excerpt.length > TEXT_MAX || !autorenGueltig(autoren))) return null;
  const nachweis = { version: 1, sourceId: ID, scope: mitText ? "licensed_abstract_excerpt" : "title_link_metadata", feedUrl: URL_RSS,
    articleUrl: url, publishedAt: new Date(publishedAt).toISOString(), titleHash: hash(title),
    ...(mitText ? { excerptHash: hash(excerpt), autoren, licenseUrl: LIZENZ } : {}) };
  return { ...nachweis, belegHash: hash(nachweis) };
}

function lese(value = {}) {
  const m = value.parlamentsdatenHerkunft || value.raw?.parlamentsdatenHerkunft;
  if (!m || value.parlamentsdatenHerkunft && value.raw?.parlamentsdatenHerkunft
    && !isDeepStrictEqual(value.parlamentsdatenHerkunft, value.raw.parlamentsdatenHerkunft)) return null;
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => id !== ID)) return null;
  const adresse = String(value.url || value.canonical_url || "").replace(/\/?$/, "/");
  const erwartung = beleg(value.title, adresse, value.publishedAt || value.published_at,
    value.summary ?? require("./dedup").sourceExcerpt(value), m.autoren);
  return erwartung && isDeepStrictEqual(m, erwartung) ? erwartung : null;
}

// Sichtbarer Hinweis. Die Weitergabe unter gleichen Bedingungen gilt auch für eine Zusammenfassung, die den Text bearbeitet.
function hinweis(value) {
  const m = lese(value);
  if (!m) return null;
  const basis = { sourceId: ID, scope: m.scope, articleTitle: value.title, articleUrl: m.articleUrl, originalUrl: m.articleUrl,
    originalLabel: "Beitrag im IAB-Forum", publishedAt: m.publishedAt };
  return m.scope === "title_link_metadata"
    ? { ...basis, text: "Quelle: IAB-Forum, Institut für Arbeitsmarkt- und Berufsforschung.", changes: "Nur Überschrift und Link übernommen." }
    : { ...basis, licenseUrl: LIZENZ,
      text: `Quelle: ${m.autoren.join(", ")}: „${value.title}“, IAB-Forum. Lizenz: CC BY-SA 4.0.`,
      changes: "Auszug aus dem Beitrag. Zusammenfassungen von Helmut sind Bearbeitungen und stehen ebenfalls unter CC BY-SA 4.0." };
}

module.exports = { QUELLE, ID, PATH_ID, HOST, KUERZEL, FEED_MAX: ARTIKEL_MAX, ARTIKEL_MAX, beansprucht, istFeed, katalogFreigegeben, artikelUrl, istBeitrag, original, artikel, beleg, lese, hinweis };
