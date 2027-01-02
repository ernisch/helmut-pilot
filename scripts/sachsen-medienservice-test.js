"use strict";

// Der Abruf ist entfernt; geprüft werden Katalogzeile, gespeicherte Metadaten und beide Speicherprojektionen.
require("./fixtures/abbau-e-altbestand").sachsenImLaenderkatalog(); // Testdaten: Quelle, die Schritt E aus dem Katalog nahm.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const adapter = require("../lib/helmut/sachsen-medienservice");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const { mergeIntoDocuments } = require("../lib/helmut/quellenarchitektur/dedup-global");
const { LANDESQUELLEN } = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-deutschland");

const source = LANDESQUELLEN.find((s) => s.id === adapter.SOURCE_ID);

// So hat der frühere Abruf einen Beitrag abgelegt.
const url = "https://www.medienservice.sachsen.de/medien/news/1100988";
const metadata = { parser: adapter.PARSER, publisherName: "Sächsisches Staatsministerium des Innern", contentKind: "headline_only",
  sourceUrl: adapter.SOURCE_URL, articleUrl: url,
  publication: { original: "06.11.2026, 11:31 Uhr", day: "2026-11-06", localTime: "11:31", timeZone: null } };
const item = { title: "Gespeicherte Überschrift", url, publishedAt: null, sourceId: adapter.SOURCE_ID, sourceName: source.name,
  sachsenMedienservice: metadata };

async function main() {
  assert.equal(source.url, adapter.SOURCE_URL);
  assert.equal(source.active, false);
  assert.equal(source.preparedOnly, true);
  assert.equal(source.sourceVerification.dateVerified, false);
  assert.equal(source.sourceVerification.rights, "needs_review");

  // Beide echten Speicherprojektionen erhalten nur die geschlossenen Belegfelder.
  const enriched = { ...item, raw: { foreign: "nicht speichern" },
    sachsenMedienservice: { ...metadata, arbitrary: "nicht speichern" } };
  const row = toRawDocumentRow(enriched);
  const global = mergeIntoDocuments([enriched])[0];
  for (const stored of [row, global]) {
    assert.equal(stored.published_at, null);
    assert.deepEqual(stored.raw.sachsenMedienservice, metadata);
    assert.equal(stored.raw.foreign, undefined);
    assert.equal(stored.raw.sachsenMedienservice.arbitrary, undefined);
    assert.equal(stored.author, undefined);
    assert.equal(stored.content, undefined);
    assert.equal(stored.raw.sachsenMedienservice.contentKind, "headline_only");
  }
  assert.deepEqual(adapter.readSachsenMetadata(row), metadata);
  assert.deepEqual(adapter.readSachsenMetadata(global), metadata);
  assert.throws(() => toRawDocumentRow({ ...enriched, sourceId: "fremd" }), /metadatenbindung/);
  assert.throws(() => toRawDocumentRow({ ...enriched, publishedAt: "2026-11-06T00:00:00Z" }), /metadatenbindung/);
  assert.equal(toRawDocumentRow({ ...item, sachsenMedienservice: undefined, raw: { foreign: true } }).raw.foreign, undefined);
  console.log("Sachsen Medienservice: Metadatenbindung und beide Speicherprojektionen bestanden.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
