"use strict";

const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const Destatis = require("./quellen-destatis-rss-stand");
const { quellenhinweisFelder } = require("./quellen-hinweis");

const SHA256 = /^[a-f0-9]{64}$/;
const dokumentKennung = /^rd-[a-f0-9]{64}$/;
const objekt = value => Boolean(value && typeof value === "object" && !Array.isArray(value));

// Der Aufrufer bindet das Item an das verifizierte Tagespaket und liest den
// SQL-Beleg mit Benutzer-JWT auf demselben Mandat und Vorgang. Der Helfer
// erhält aus der DB einen Digest und Herkunftsdaten, keinen neuen Quellentext.
function pruefe(input) {
  if (!objekt(input)) return false;
  const { mandateId, officeItem, beleg } = input;
  const quelle = officeItem?.primarySource;
  const gelistet = officeItem?.sources?.[0];
  const text = quelle?.excerpt;
  if (typeof mandateId !== "string" || !mandateId || !objekt(beleg)
      || beleg.mandateId !== mandateId || typeof officeItem?.vorgangId !== "string" || !officeItem.vorgangId
      || beleg.vorgangId !== officeItem.vorgangId
      || beleg.knowledgeObjectId !== officeItem.knowledgeObjectId
      || officeItem.knowledgeObjectId !== "ko-" + officeItem.vorgangId
      || !["Sofort reagieren", "Beobachten"].includes(officeItem.decision)
      || typeof officeItem.bueroQuellenbindung !== "string" || !SHA256.test(officeItem.bueroQuellenbindung)) return false;

  if (beleg.source_id !== Destatis.SOURCE_ID || beleg.source_type !== "official"
      || beleg.source_name !== Destatis.NAME || typeof beleg.id !== "string" || !dokumentKennung.test(beleg.id)
      || beleg.id !== "rd-" + beleg.content_hash || quelle?.documentId !== beleg.id
      || typeof beleg.url !== "string" || quelle.url !== beleg.url || quelle.title !== beleg.title
      || [quelle.name, quelle.sourceName].some(name => name != null && name !== Destatis.NAME)
      || quelle.linkType !== "direct" || typeof text !== "string" || text.length < 60 || text.length > Destatis.MAX
      || officeItem.summary !== text || typeof beleg.excerptSha256 !== "string" || !SHA256.test(beleg.excerptSha256)
      || createHash("sha256").update(text, "utf8").digest("hex") !== beleg.excerptSha256
      || typeof beleg.published_at !== "string" || !Number.isFinite(Date.parse(beleg.published_at))
      || typeof quelle.publishedAt !== "string" || Date.parse(quelle.publishedAt) !== Date.parse(beleg.published_at)
      || !objekt(beleg.raw) || Object.keys(beleg.raw).length !== 1 || !objekt(beleg.raw.parlamentsdatenHerkunft)) return false;

  // Die freigegebene Einzelquelle ist zugleich der gesamte spätere Prompt-Beleg.
  // Browser-/Paketprojektionen dürfen die Dokument-ID in dieser Kopie weglassen.
  if (!Array.isArray(officeItem.sources) || officeItem.sources.length !== 1
      || gelistet?.url !== quelle.url || gelistet.excerpt !== text || gelistet.linkType !== "direct"
      || gelistet.title !== quelle.title || gelistet.publishedAt !== quelle.publishedAt
      || gelistet.name !== quelle.name || gelistet.sourceName !== quelle.sourceName
      || (gelistet.documentId != null && gelistet.documentId !== beleg.id)
      || !isDeepStrictEqual(gelistet.sourceNotice, quelle.sourceNotice)) return false;

  try {
    const dokument = {
      id: beleg.id, source_id: beleg.source_id, source_type: beleg.source_type, source_name: beleg.source_name,
      url: beleg.url, canonical_url: beleg.canonical_url, title: beleg.title, published_at: beleg.published_at,
      content_hash: beleg.content_hash, raw: beleg.raw, summary: text
    };
    const hinweis = quellenhinweisFelder(dokument, quelle.url).sourceNotice;
    return Boolean(hinweis && isDeepStrictEqual(quelle.sourceNotice, hinweis));
  } catch {
    return false;
  }
}

module.exports = { pruefe };
