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
  console.log(`quellen-lesecode-entfernt-test: ${faelle.length} Wege ohne Abruf gesperrt — OK`);
})().catch(error => { console.error(error); process.exitCode = 1; });
