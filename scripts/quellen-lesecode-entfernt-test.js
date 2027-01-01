"use strict";

// Quellenabbau Schritt G: Wege mit entferntem Lesecode enden als Quellenfehler, ohne jeden Abruf und ohne Rückfall
// auf den allgemeinen Feed- oder Seitenabruf. Auch bei geöffneter Rechteliste.
require("./fixtures/quellenrechte-offen")();
const assert = require("node:assert/strict");
const crawler = require("../lib/helmut/crawler");
const SM = require("../lib/helmut/quellenarchitektur/source-mode");
const sachsen = require("../lib/helmut/sachsen-medienservice");

const feed = "https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1";
const faelle = [
  { id: "be-landesregierung", type: "government", url: "https://www.berlin.de/presse/", crawlMethod: SM.BERLIN_SENATSQUELLEN.crawlMethod },
  { id: "be-landesregierung", type: "government", url: feed, rssUrl: feed, crawlMethod: SM.BERLIN_LPD_FEED.crawlMethod },
  { id: "bb-landesparlament", type: "parliament", url: SM.BRANDENBURG_LANDTAG_PRESSE.url, crawlMethod: SM.BRANDENBURG_LANDTAG_PRESSE.crawlMethod },
  { id: "bb-landesparlament", type: "parliament", url: SM.BRANDENBURG_LANDTAG_PRESSE.url, rssUrl: SM.BRANDENBURG_LANDTAG_PRESSE.url, crawlMethod: "rss" },
  { id: sachsen.SOURCE_ID, type: "government", url: sachsen.SOURCE_URL, crawlMethod: "structured_download" }
];

(async () => {
  for (const source of faelle) {
    let abrufe = 0;
    await assert.rejects(crawler.crawlSource({ ...source, name: "Synthetisch", active: true },
      { fetchUrl: async () => { abrufe++; return { status: 200, body: "", finalUrl: source.url }; } }), /^Error: lesecode-entfernt$/);
    assert.equal(abrufe, 0, source.crawlMethod + " darf nichts abrufen");
  }
  // Die Zuordnung des Senatswegs bleibt an Herausgeber, Kennung und Adresse gebunden.
  const S = SM.BERLIN_SENATSQUELLEN;
  const weg = { id: S.pathId, legacy_source_id: S.legacySourceId, publisher_id: S.publisherId, method: S.method, url: S.urls[0] };
  assert.equal(SM.istBerlinerSenatsregierungPath(weg), true);
  for (const fremd of [{ publisher_id: "publisher-fremd" }, { id: "rp-fremd" }, { legacy_source_id: "fremd" },
    { method: "rss" }, { url: "https://www.berlin.de/fremd/" }, { represents_type: "media" }]) {
    assert.equal(SM.istBerlinerSenatsregierungPath({ ...weg, ...fremd }), false, JSON.stringify(fremd));
  }
  console.log(`quellen-lesecode-entfernt-test: ${faelle.length} Wege ohne Abruf gesperrt — OK`);
})().catch(error => { console.error(error); process.exitCode = 1; });
