"use strict";

// Geschlossene Herkunftsmetadaten für die erlaubten Titel-/Linkfeeds.
// Keine unkontrollierten Raw-Felder, redaktionellen Texte oder fremden Links.
const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { PARLAMENTSDATEN_QUELLEN, BUNDESPULS_SOURCE_ID, BMG_SOURCE_ID, parlamentsdatenFeed } = require("./quellenarchitektur/seeds/parlamentsdaten-quellen");
const { publikationsdatum } = require("./quellen-zeitvertrag");
const niDrucksachen = require("./quellen-niedersachsen-drucksache");
const hash = title => crypto.createHash("sha256").update(title).digest("hex");
const BOT_USER_AGENT = "HelmutBot/1.0 (+https://www.mithelmut.de/impressum.html)";
const BEWERTUNGSZAHL = Symbol("parlamentsdaten-unabhaengige-belege");

function artikelKennung(sourceId, url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash) return null;
    if (sourceId === BUNDESPULS_SOURCE_ID) {
      const m = /^\/vorgang\/([1-9][0-9]{0,11})$/.exec(u.pathname);
      return u.hostname === "bundespuls.de" && !u.search && m ? { kind: "DIP-Vorgang", value: m[1] } : null;
    }
    if (sourceId === BMG_SOURCE_ID) {
      const m = /^\/([a-z0-9]+(?:-[a-z0-9]+)+)$/.exec(u.pathname);
      return u.hostname === "www.bundesgesundheitsministerium.de" && !u.search && m
        && !["leichte-sprache", "erklaerung-zur-barrierefreiheit"].includes(m[1])
        ? { kind: "BMG-Meldung", value: m[1] } : null;
    }
    const celex = u.searchParams.get("uri");
    return sourceId === "eurlex-amtsblatt-l-rss" && u.hostname === "eur-lex.europa.eu"
      && /^\/legal-content\/(?:AUTO|[A-Z]{2,3})\/(?:TXT\/)?$/.test(u.pathname)
      && /^CELEX:[A-Z0-9():.\/-]{1,80}$/.test(celex || "")
      ? { kind: "CELEX", value: celex.slice(6) } : null;
  } catch { return null; }
}

function baueParlamentsdatenHerkunft(source, articleUrl, title, titleTruncated = false, cellar, publishedAt) {
  const feed = parlamentsdatenFeed(source);
  const identifier = feed && artikelKennung(feed.id, articleUrl);
  if (!feed || !identifier || typeof title !== "string" || !title || title.length > 300) return null;
  const publicationTime = feed.id === BMG_SOURCE_ID ? publikationsdatum(publishedAt)?.iso : null;
  if (feed.id === BMG_SOURCE_ID && (!publicationTime || titleTruncated === true)) return null;
  if (cellar !== undefined && (feed.id !== "eurlex-amtsblatt-l-rss"
    || !require("./quellen-eurlex-cellar").validiereHerkunft(cellar, articleUrl, publishedAt))) return null;
  const documentNumber = /\b(?:Drucksache|Drs\.)\s+(\d{1,3}\/\d{1,7})\b/i.exec(title)?.[1];
  return {
    version: cellar === undefined ? 1 : 2, sourceId: feed.id, feedUrl: feed.url, articleUrl,
    titleHash: hash(title), titleTruncated: titleTruncated === true,
    scope: "title_link_metadata", evidenceRole: feed.evidenceRole, identifier,
    ...(feed.id === BMG_SOURCE_ID ? { publicationTime } : {}),
    ...(documentNumber ? { documentReference: { kind: "Drucksache", number: documentNumber } } : {}),
    ...(cellar === undefined ? {} : { retrieval: { method: "cellar-sparql",
      endpoint: require("./quellen-eurlex-cellar").ENDPOINT, ...cellar } })
  };
}

function leseParlamentsdatenHerkunft(value = {}) {
  if (niDrucksachen.beansprucht(value)) return niDrucksachen.lese(value);
  const metadata = value.parlamentsdatenHerkunft || value.raw?.parlamentsdatenHerkunft;
  if (metadata?.version === 3) return require("./quellen-eurlex-auszug").read(value);
  if (!metadata || typeof metadata !== "object") return null;
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  const urls = [value.url, value.canonical_url].filter(Boolean);
  const canonical = require("./dedup").canonicalizeUrl;
  if (!ids.length || ids.some(id => id !== metadata.sourceId)
    || !urls.length || urls.some(url => canonical(url) !== canonical(metadata.articleUrl))) return null;
  if (metadata.sourceId === BMG_SOURCE_ID) {
    const dates = [value.publishedAt, value.published_at].filter(date => date != null);
    // Der bestehende Canonicalizer entfernt www. Der Original-Link bleibt exakt
    // amtlich gebunden; canonical_url muss exakt dessen erzeugte Projektion sein.
    if (urls.some(url => url !== metadata.articleUrl && url !== canonical(metadata.articleUrl))
      || !dates.length || dates.some(date => publikationsdatum(date)?.iso !== metadata.publicationTime)) return null;
  }
  const expected = baueParlamentsdatenHerkunft({ id: metadata.sourceId, url: metadata.feedUrl },
    metadata.articleUrl, value.title, metadata.titleTruncated,
    metadata.version === 2 ? Object.fromEntries(["workUri", "officialJournalUri", "celex", "publicationDate"]
      .map(key => [key, metadata.retrieval?.[key]])) : undefined, value.publishedAt || value.published_at);
  return expected && isDeepStrictEqual(metadata, expected) ? expected : null;
}

function istParlamentsdatenDokument(value = {}) {
  // Auch ein beschädigter/fehlender Herkunftsbeleg erweitert den erlaubten Umfang
  // einer bekannten Quelle nicht auf Artikelvolltext.
  return niDrucksachen.beansprucht(value) || [value.sourceId, value.source_id, value.primary_source_id,
    value.parlamentsdatenHerkunft?.sourceId, value.raw?.parlamentsdatenHerkunft?.sourceId]
    .some(id => PARLAMENTSDATEN_QUELLEN.some(source => source.id === id));
}

function istBundespulsBeleg(value = {}) {
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  const urls = [value.url, value.canonical_url].filter(Boolean);
  return ids.length > 0 && ids.every(id => id === BUNDESPULS_SOURCE_ID)
    && urls.length > 0 && urls.every(url => artikelKennung(BUNDESPULS_SOURCE_ID, url));
}

// Nur eine lesende Bewertungsprojektion. source_document_count bleibt die echte
// Dokumentzahl; der Symbolwert kann weder in JSON noch in eine DB-Zeile gelangen.
function bewertungsprojektion(ko, documents = []) {
  const docs = Array.isArray(documents) ? documents : [];
  const legal = docs.map(leseParlamentsdatenHerkunft);
  const versions = new Set(legal.filter(m => m?.version === 3).map(m => m.identifier.value));
  const seen = new Set(); let duplicates = 0;
  for (const m of legal) if (m?.sourceId === "eurlex-amtsblatt-l-rss" && versions.has(m.identifier.value)) {
    if (seen.has(m.identifier.value)) duplicates++; else seen.add(m.identifier.value);
  }
  // Eine Metadatenzeile und ihr spaeter belegter Originalauszug sind derselbe
  // amtliche Beleg. Historische Zeilen und echte Dokumentzahl bleiben erhalten.
  const count = new Set(docs.filter(istBundespulsBeleg).map(doc => doc.id || doc.url || doc.canonical_url)).size + duplicates;
  if (!count) return ko;
  return { ...ko, [BEWERTUNGSZAHL]: Math.max(0, Math.max(Number(ko.source_document_count) || 0, docs.length) - count) };
}
function unabhaengigeBelegzahl(ko, fallback) {
  return ko && Object.hasOwn(ko, BEWERTUNGSZAHL) ? ko[BEWERTUNGSZAHL] : fallback;
}

function parlamentsdatenQuellenhinweis(value) {
  if (niDrucksachen.beansprucht(value)) return niDrucksachen.hinweis(value);
  const metadata = leseParlamentsdatenHerkunft(value);
  if (!metadata) return null;
  if (metadata.version === 3) return require("./quellen-eurlex-auszug").notice(value);
  const bundespuls = metadata.sourceId === BUNDESPULS_SOURCE_ID;
  const bmg = metadata.sourceId === BMG_SOURCE_ID;
  const feed = PARLAMENTSDATEN_QUELLEN.find(source => source.id === metadata.sourceId);
  return {
    sourceId: metadata.sourceId, articleUrl: metadata.articleUrl,
    text: bundespuls
      ? `Quelle: Deutscher Bundestag/Bundesrat – DIP. Aufbereitung: Bundespuls. DIP-Vorgang ${metadata.identifier.value}.${metadata.documentReference ? ` Titel nennt Drucksache ${metadata.documentReference.number}.` : ""}`
      : bmg ? "Bundesministerium für Gesundheit (BMG). Nur Titel, Original-Link und Publikationsdatum."
      : `EUR-Lex — Amt für Veröffentlichungen der Europäischen Union. CELEX ${metadata.identifier.value}.`,
    originalUrl: bundespuls ? "https://dip.bundestag.de" : metadata.articleUrl,
    originalLabel: bundespuls ? "Originaldaten kostenlos bei DIP" : bmg ? "Original beim Bundesministerium für Gesundheit" : "Original kostenlos bei EUR-Lex",
    licenseUrl: feed.usagePolicy.evidenceUrls[bundespuls ? 3 : bmg ? 1 : 0],
    changes: `Nur Titelmetadaten übernommen${metadata.titleTruncated ? "; Titel gekürzt" : ""}.`
  };
}

function quellenhinweisFelder(value, displayedUrl) {
  const sourceNotice = parlamentsdatenQuellenhinweis(value);
  if (sourceNotice && displayedUrl) {
    const canonical = require("./dedup").canonicalizeUrl;
    if (canonical(displayedUrl) !== canonical(sourceNotice.articleUrl)) return {};
    sourceNotice.articleUrl = displayedUrl;
  }
  return sourceNotice ? { sourceNotice } : {};
}

module.exports = { BOT_USER_AGENT, artikelKennung, baueParlamentsdatenHerkunft,
  leseParlamentsdatenHerkunft, istParlamentsdatenDokument, parlamentsdatenQuellenhinweis, quellenhinweisFelder,
  istBundespulsBeleg, bewertungsprojektion, unabhaengigeBelegzahl };
