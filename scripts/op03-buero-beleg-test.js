"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const Destatis = require("../lib/helmut/quellen-destatis-rss-stand");
const { ZUSAETZLICHE_QUELLEN } = require("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
const { pruefe } = require("../lib/helmut/op03-buero-beleg");

const quelle = ZUSAETZLICHE_QUELLEN.find(q => q.id === Destatis.SOURCE_ID);
const sha256 = value => createHash("sha256").update(value, "utf8").digest("hex");
const text = "Die fiktive Erhebung beschreibt, wie Beschäftigte ihre Arbeitszeit im Modellversuch über mehrere Wochen verteilt haben.";
const item = {
  title: "Fiktiver Modellversuch zur Arbeitszeit",
  url: "https://www.destatis.de/DE/Presse/Pressemitteilungen/2026/12/PD26_TEST.html",
  publishedAt: "2026-12-11T07:00:00.000Z",
  content: text
};
const herkunft = Destatis.build(quelle, item);
assert(herkunft, "Synthetische Daten erfüllen den vorhandenen Destatis-RSS-Vertrag");
const dokument = {
  id: "rd-" + herkunft.standHash, source_id: Destatis.SOURCE_ID, source_type: "official", source_name: Destatis.NAME,
  url: item.url, canonical_url: item.url.replace("www.", ""), title: item.title, published_at: item.publishedAt,
  content_hash: herkunft.standHash, raw: { parlamentsdatenHerkunft: herkunft }, summary: text
};
const hinweis = Destatis.notice(dokument);
const belegQuelle = {
  documentId: dokument.id, url: item.url, name: Destatis.NAME, title: item.title,
  publishedAt: item.publishedAt, linkType: "direct",
  excerpt: text, sourceNotice: hinweis
};
const { summary, ...projektion } = dokument;
const fixture = {
  mandateId: "synthetisches-mandat",
  officeItem: {
    vorgangId: "vorgang-a", knowledgeObjectId: "ko-vorgang-a", decision: "Beobachten", bueroQuellenbindung: "a".repeat(64),
    primarySource: belegQuelle, sources: [belegQuelle], summary: text
  },
  beleg: {
    ...projektion, published_at: "2026-12-11T07:00:00+00:00", excerptSha256: sha256(summary),
    mandateId: "synthetisches-mandat", vorgangId: "vorgang-a", knowledgeObjectId: "ko-vorgang-a"
  }
};

assert.equal(pruefe(null), false, "Fehlende Eingabe hält den Beleg geschlossen");
assert.equal(pruefe(fixture), true, "Exakter aktueller Auszug mit Publikations- und Herkunftsbindung");
assert.equal(Object.hasOwn(fixture.beleg, "summary"), false, "Die DB-Projektion überträgt keinen neuen Text");
const ohneAbschrift = structuredClone(fixture);
ohneAbschrift.officeItem.sources = [{ ...belegQuelle, documentId: undefined }];
assert.equal(pruefe(ohneAbschrift), true, "Die Dokument-ID der bestätigten Primärquelle genügt");

const abweichungen = [
  ["abweichendes Mandat", x => { x.beleg.mandateId = "anderes-mandat"; }],
  ["abweichender Vorgang", x => { x.beleg.vorgangId = "vorgang-b"; }],
  ["abweichende KO-Bindung", x => { x.beleg.knowledgeObjectId = "ko-vorgang-b"; }],
  ["fehlende Dokumentbindung", x => { delete x.officeItem.primarySource.documentId; }],
  ["abweichende Original-URL", x => { x.beleg.url = x.beleg.url.replace("TEST", "ANDERS"); }],
  ["abweichendes Publikationsdatum", x => { x.beleg.published_at = "2026-12-10T07:00:00Z"; }],
  ["abw. Titel in der Quellenliste", x => {
    x.officeItem.sources = [{ ...x.officeItem.primarySource, title: "Fiktiver Zweittitel" }];
  }],
  ["abw. Zeitung in der Primärquelle", x => { x.officeItem.primarySource.sourceName = "Fiktives Medium"; }],
  ["abw. Veröffentlichungszeit in der Quellenliste", x => {
    x.officeItem.sources = [{ ...x.officeItem.primarySource, publishedAt: "2026-12-12T07:00:00.000Z" }];
  }],
  ["abweichender Textdigest", x => { x.beleg.excerptSha256 = "0".repeat(64); }],
  ["fehlende Attribution", x => { delete x.officeItem.primarySource.sourceNotice; }],
  ["Metadaten ohne Textrecht", x => { x.beleg.raw.parlamentsdatenHerkunft.scope = "title_link_metadata"; }],
  ["nicht verifizierte Textquelle", x => { x.beleg.source_id = "be-landtag-pardok-wp20"; }],
  ["nicht-öffentliche Rohfelder", x => { x.beleg.raw.fremderInhalt = "synthetischer gesperrter Wert"; }],
  ["mehrere Prompt-Quellen", x => { x.officeItem.sources.push({ ...belegQuelle }); }]
];
for (const [label, change] of abweichungen) {
  const candidate = structuredClone(fixture);
  change(candidate);
  assert.equal(pruefe(candidate), false, label);
}

const geteilterAuszug = structuredClone(fixture);
const andererText = "Die fiktive Erhebung beschreibt, wie Unternehmen während eines Modellversuchs ihre Produktionsplanung verändert haben.";
geteilterAuszug.officeItem.summary = andererText;
geteilterAuszug.officeItem.primarySource.excerpt = andererText;
geteilterAuszug.beleg.excerptSha256 = sha256(andererText);
assert.equal(pruefe(geteilterAuszug), false, "Gleiche URL und DB-Digest ersetzen keine artikelgebundene Lizenz-/Versionsprüfung");
console.log(`PASS OP 03 Büro: zwei gültige Projektionen und ${abweichungen.length + 2} geschlossene Fälle`);
