"use strict";

// Amtlicher Medienservice Sachsen: nur noch Erkennen der Quelle und Lesen gespeicherter Metadaten.
// Der Abruf ist entfernt (Quellenabbau Schritt G); crawler.js sperrt die Quelle.
const SOURCE_ID = "sn-regierung-medienservice";
const HOST = "medienservice.sachsen.de";
const ORIGIN = "https://www.medienservice.sachsen.de";
const SOURCE_URL = `${ORIGIN}/medien/news/search.json?search%5Bfilter%5D%5B%5D=press_releases`;
const PARSER = "sachsen-medienservice-json-v1";
function isSachsenMedienservice(source = {}) {
  if (source.id === SOURCE_ID) return true;
  try {
    const u = new URL(source.url);
    return u.hostname.replace(/^www\./, "") === HOST && u.pathname === "/medien/news/search.json";
  } catch { return false; }
}

function articleUrl(value) {
  if (typeof value !== "string" || !/^(?:https:\/\/www\.medienservice\.sachsen\.de)?\/medien\/news\/[1-9]\d*$/.test(value)) {
    throw new Error("sachsen-medienservice-artikeladresse");
  }
  let u;
  try { u = new URL(value, ORIGIN); } catch { throw new Error("sachsen-medienservice-artikeladresse"); }
  if (u.origin !== ORIGIN || u.username || u.password || u.search || u.hash
    || !/^\/medien\/news\/[1-9]\d*$/.test(u.pathname)
    || !(value.startsWith("/medien/news/") || value.startsWith(ORIGIN + "/medien/news/"))) {
    throw new Error("sachsen-medienservice-artikeladresse");
  }
  return u.href;
}

function publicationDate(value) {
  const m = /^(\d{2})\.(\d{2})\.(\d{4}), (\d{2}):(\d{2}) Uhr$/.exec(value);
  if (!m) throw new Error("sachsen-medienservice-publikationsdatum");
  const [day, month, year, hour, minute] = m.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59) {
    throw new Error("sachsen-medienservice-publikationsdatum");
  }
  // Der Anbieter nennt keinen Offset. Kein Date.parse, kein Europe/Berlin erraten,
  // keine UTC-Mitternacht aus dem Kalendertag erzeugen, kein Abrufdatum einsetzen.
  return { original: value, day: `${m[3]}-${m[2]}-${m[1]}`, localTime: `${m[4]}:${m[5]}`, timeZone: null };
}

// Ein einziger enger Speichervertrag für Warteschlange und relationale Erfassung.
// Nur öffentliche Herausgeberorganisation und Datumstext, kein author/Roh-HTML.
function readSachsenMetadata(item = {}) {
  const metadata = item.sachsenMedienservice || item.raw?.sachsenMedienservice;
  if (!metadata) return null;
  const sourceIds = [item.sourceId, item.source_id, item.primary_source_id].filter(Boolean);
  if (!sourceIds.length || sourceIds.some((id) => id !== SOURCE_ID)
    || metadata.parser !== PARSER || metadata.sourceUrl !== SOURCE_URL
    || metadata.contentKind !== "headline_only" || metadata.articleUrl !== articleUrl(item.url)
    || item.publishedAt != null || item.published_at != null
    || typeof metadata.publisherName !== "string" || !metadata.publisherName
    || metadata.publisherName.length > 200 || /[<>\u0000-\u001f]/.test(metadata.publisherName)) {
    throw new Error("sachsen-medienservice-metadatenbindung");
  }
  const publication = publicationDate(metadata.publication?.original);
  if (metadata.publication.day !== publication.day || metadata.publication.localTime !== publication.localTime
    || metadata.publication.timeZone !== null) throw new Error("sachsen-medienservice-metadatenbindung");
  return { parser: PARSER, sourceUrl: SOURCE_URL, articleUrl: metadata.articleUrl,
    publisherName: metadata.publisherName, contentKind: "headline_only", publication };
}

module.exports = { SOURCE_ID, SOURCE_URL, HOST, PARSER, isSachsenMedienservice, readSachsenMetadata };
