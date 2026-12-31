"use strict";
// DIW Wochenbericht: Beiträge der gleichnamigen Rubrik im Publikationsfeed des DIW Berlin.
// Alles andere auf diw.de braucht laut Impressum eine Zustimmung. Deshalb zählen Rubrik, Adresse und der Vermerk auf der Beitragsseite.
// Ohne Vermerk wird ein Beitrag ausgelassen und nicht auf Überschrift und Link gekürzt: Dann gilt das Impressum.
const { hash } = require("./briefing-speicher");
const { isDeepStrictEqual } = require("node:util");

const ID = "fach-diw-wochenbericht-rss", PATH_ID = `rp-${ID}`, HOST = "diw.de";
// Der Abruf vergleicht Hosts ohne www. Die Adressen selbst stehen beim DIW immer mit www.
const BASIS = `https://www.${HOST}`, URL_RSS = `${BASIS}/de/rss_publications.xml`;
const KUERZEL = "diw-wochenbericht", NAME = "DIW Wochenbericht", LIZENZ = "https://creativecommons.org/licenses/by/4.0/";
const LIZENZSATZ = `Die Publikation ist gemäß der Creative-Commons-Lizenz CC-BY-4.0 nachnutzbar: ${LIZENZ}`;
// Arbeit, Soziales und Rente; Familie; Wohnen; Steuern; Konjunktur. Welches Mandat welches Paket braucht, entscheidet die Themenlogik.
const PAKETE = ["arbeit-und-soziales", "fach-bildung-familie-senioren-frauen-jugend",
  "fach-wohnen-stadtentwicklung-bauwesen-kommunen", "fach-finanzen", "fach-wirtschaft-energie"];
// Der Feed mischt alle Rubriken. Erst nach dem Filter zählt die Obergrenze der Beiträge.
const FEED_MAX = 100, ARTIKEL_MAX = 10, TEXT_MAX = 1200;
// Die robots.txt verlangt 20 Sekunden zwischen zwei Abrufen (quellenrechte.ABRUFABSTAND_MS). Ein Quellenauftrag hat höchstens rund
// 60 Sekunden Netzzeit (worker-betrieb: Abrufphase 90 s, abzüglich Reserven). Feed und zwei Beiträge brauchen gut 40 Sekunden.
const JE_LAUF = 2;

const QUELLE = {
  id: ID, name: NAME, url: URL_RSS, crawlMethod: "rss", type: "media", evidenceRole: "journalistic",
  priority: 80, maxItems: ARTIKEL_MAX, active: false, preparedOnly: true, packageKeys: PAKETE,
  coverageClasses: ["fachmedien"], rightsReviewRequired: false,
  usagePolicy: { status: "licensed_excerpt", scope: "licensed_excerpt_only", commercialUseApproved: true,
    textLicense: "CC-BY-4.0", fullTextAllowed: false, imagesAllowed: false, aiTrainingAllowed: false,
    note: "Nur Rubrik DIW Wochenbericht und nur mit Lizenzvermerk auf der Beitragsseite. Alles andere auf diw.de bleibt gesperrt.",
    evidenceUrls: ["https://www.diw.de/de/diw_01.c.623806.de/seiten/impressum.html",
      "https://www.diw.de/de/diw_01.c.1029273.de/publikationen/wochenberichte/2026_51_4/frankreichs_schulden__europas_problem__kommentar.html"] }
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
    && path.publisher_id === "publisher-diw.de" && path.method === "rss" && path.parser === "rss-regex"
    && path.url === URL_RSS && path.activation_mode === "auto";
}

// Ein Schrägstrich im Titel („2026/27“) steht beim DIW auch in der Adresse.
const ADRESSE = /^https:\/\/www\.diw\.de\/de\/diw_01\.c\.\d{1,9}\.de\/publikationen\/wochenberichte\/(20\d{2})_(\d{1,2})_\d{1,2}\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)?\.html$/;
const artikelUrl = url => typeof url === "string" && url.length <= 400 && ADRESSE.test(url);
const istBeitrag = item => isDeepStrictEqual(item.rubriken, [NAME]) && artikelUrl(item.url);

const autorenGueltig = a => Array.isArray(a) && a.length > 0 && a.length <= 20
  && a.every(n => typeof n === "string" && n.length <= 120 && /^\p{L}[\p{L}\p{M}.'’-]*(?: [\p{L}\p{M}.'’-]+)+$/u.test(n));

// Die Heftangabe muss zu Jahr und Heft in der Adresse passen. Doppelhefte heißen „52/53“ und tragen in der Adresse die erste Nummer.
function heftGueltig(heft, url) {
  const h = typeof heft === "string" && /^DIW Wochenbericht (\d{1,2})(?:\/\d{1,2})? \/ (20\d{2})(?:, S\. \d{1,4}(?:[-–]\d{1,4})?)?$/.exec(heft);
  const a = ADRESSE.exec(url);
  return Boolean(h && a && h[2] === a[1] && Number(h[1]) === Number(a[2]));
}

// Liest Überschrift, Heft, Autoren und Textanfang einer Beitragsseite. Ohne eindeutigen Lizenzvermerk: null.
function original(url, html) {
  if (!artikelUrl(url) || typeof html !== "string") return null;
  const { plain, satzpraefix, stoertext } = require("./quellen-auszug");
  const seite = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const adressen = [...seite.matchAll(/<meta\b[^>]*\bproperty="og:url"[^>]*\bcontent="([^"]*)"/gi)].map(m => m[1]);
  const koepfe = [...seite.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
  const angaben = seite.split(/<div\b[^>]*\bclass="info_block"[^>]*>/i);
  const abschnitte = [...seite.matchAll(/<section\b([^>]*)>([\s\S]*?)<\/section>/gi)].map(m => ({ kopf: m[1], html: m[2] }));
  const vermerke = abschnitte.filter(a => /\bclass="library_info"/.test(a.kopf));
  if (!isDeepStrictEqual(adressen, [url]) || koepfe.length !== 1 || angaben.length !== 2 || vermerke.length !== 1) return null;
  // Der Vermerk muss wörtlich und mit Link dastehen, und nirgends darf eine andere Lizenz genannt sein.
  if (!plain(vermerke[0].html).endsWith(LIZENZSATZ) || !vermerke[0].html.includes(`href="${LIZENZ}"`)
    || /creativecommons\.org\/(?!licenses\/by\/4\.0\/)/i.test(seite)
    || /<meta\b[^>]*name=["']robots["'][^>]*(?:noindex|nosnippet|noai)/i.test(seite)) return null;
  const title = plain(koepfe[0][1]);
  const [heft, namen] = [...angaben[1].split(/<section\b/i)[0].matchAll(/<p>((?:(?!<\/?p>)[\s\S])+)<\/p>/gi)].map(m => plain(m[1])).filter(Boolean);
  const autoren = String(namen || "").split(/\s*,\s*/);
  if (!title || title.length > 300 || !heftGueltig(heft, url) || !autorenGueltig(autoren)) return null;
  // Die Zusammenfassung des DIW hat Vorrang, sonst der Anfang des Beitrags. Kästen, Abbildungen, Tabellen und Zitate bleiben
  // draußen, weil sie andere Rechteinhaber haben können.
  const absaetze = a => [...a.html.split(/<div\b[^>]*\btext_block_img\b/i)[0].replace(/<(figure|table|aside|blockquote)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => plain(m[1])).filter(p => p.length >= 60 && !/^(?:Bild|Foto|Quelle|Abbildung|Tabelle)\b/.test(p));
  const zusammenfassung = abschnitte.filter(a => /\bid="abstract"/.test(a.html));
  const text = [...zusammenfassung, ...abschnitte.filter(a => /\bclass="text_block"/.test(a.kopf))].map(absaetze).find(p => p.length) || [];
  const content = satzpraefix(text.join(" "), TEXT_MAX);
  if (!content || content.length < 60 || stoertext(content)
    || /alle rechte vorbehalten|all rights reserved|mit freundlicher genehmigung|nur mit (?:\S+ )?(?:genehmigung|zustimmung) des/i.test(text.join(" "))) return null;
  return { title, content, autoren, heft };
}

function artikel(item, html) {
  const o = original(item.url, html);
  return o && { title: o.title, url: item.url, publishedAt: item.publishedAt, content: o.content, diwAngaben: { autoren: o.autoren, heft: o.heft } };
}

// Ein gespeicherter Beitrag in derselben Form wie frisch gelesen. Ohne unveränderte Herkunft: null, dann wird er neu geholt.
function ausAblage(row) {
  const m = lese(row);
  return m && { title: row.title, url: m.articleUrl, publishedAt: m.publishedAt, content: row.summary, diwAngaben: { autoren: m.autoren, heft: m.heft } };
}

function beleg(title, url, publishedAt, excerpt, { autoren, heft } = {}) {
  if (typeof title !== "string" || !title || title.length > 300 || !artikelUrl(url) || !Number.isFinite(Date.parse(publishedAt))
    || typeof excerpt !== "string" || !excerpt || excerpt.length > TEXT_MAX || !autorenGueltig(autoren) || !heftGueltig(heft, url)) return null;
  const nachweis = { version: 1, sourceId: ID, scope: "licensed_abstract_excerpt", feedUrl: URL_RSS, articleUrl: url,
    publishedAt: new Date(publishedAt).toISOString(), titleHash: hash(title), excerptHash: hash(excerpt), autoren, heft, licenseUrl: LIZENZ };
  return { ...nachweis, belegHash: hash(nachweis) };
}

function lese(value = {}) {
  const m = value.parlamentsdatenHerkunft || value.raw?.parlamentsdatenHerkunft;
  if (!m || value.parlamentsdatenHerkunft && value.raw?.parlamentsdatenHerkunft
    && !isDeepStrictEqual(value.parlamentsdatenHerkunft, value.raw.parlamentsdatenHerkunft)) return null;
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => id !== ID)) return null;
  // Die gespeicherte Vergleichsadresse steht ohne www.
  const adresse = String(value.url || value.canonical_url || "").replace(/^https:\/\/diw\.de\//, `${BASIS}/`);
  const erwartung = beleg(value.title, adresse, value.publishedAt || value.published_at,
    value.summary ?? require("./dedup").sourceExcerpt(value), m);
  return erwartung && isDeepStrictEqual(m, erwartung) ? erwartung : null;
}

// Sichtbarer Hinweis nach CC BY 4.0, Abschnitt 3(a): Urheber, Titel, Heft, Herausgeber, Link, Lizenz und Änderung.
function hinweis(value) {
  const m = lese(value);
  return m && { sourceId: ID, scope: m.scope, articleTitle: value.title, articleUrl: m.articleUrl, originalUrl: m.articleUrl,
    originalLabel: "Beitrag beim DIW Berlin", publishedAt: m.publishedAt, licenseUrl: LIZENZ,
    text: `Quelle: ${m.autoren.join(", ")}: „${value.title}“, ${m.heft}, DIW Berlin. Lizenz: CC BY 4.0.`,
    changes: "Gekürzter Auszug aus dem Beitrag. Zusammenfassungen stammen von Helmut und nicht vom DIW Berlin." };
}

module.exports = { QUELLE, ID, PATH_ID, HOST, KUERZEL, PAKETE, FEED_MAX, ARTIKEL_MAX, JE_LAUF, beansprucht, istFeed, katalogFreigegeben,
  artikelUrl, istBeitrag, original, artikel, ausAblage, beleg, lese, hinweis };
