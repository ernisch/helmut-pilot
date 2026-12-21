"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crawlAllSources } = require("../lib/helmut/crawler");
const { buildCatalog } = require("../lib/helmut/quellenarchitektur/catalog");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const F = require("../lib/helmut/quellen-fachpublikationen");
const Q = require("../lib/helmut/quellen-hinweis");

const [rki, bibb] = F.QUELLEN;
const text = "Die Auswertung beschreibt Ergebnisse einer Untersuchung und grenzt die zugrunde liegende Methode ein.";
const beispiele = [
  [rki, `<GetRecord><record><header><identifier>oai:edoc.rki.de:176904/14172</identifier>
    <setSpec>col_176904_46</setSpec></header><metadata>
    <dc:identifier>${rki.original}</dc:identifier><dc:rights>${rki.lizenz}</dc:rights>
    <dc:date>2026-12-16</dc:date><dc:title>Beispielstudie</dc:title>
    <dc:creator>Anna Beispiel</dc:creator><dc:description>Hintergrund: ${text}</dc:description>
    </metadata></record></GetRecord>`, "2026-12-16"],
  [bibb, `<link rel="canonical" href="${bibb.original}">
    <h1 id="pubTitle">Beispielprojektion</h1>
    ${["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta"].map((name, i) =>
      `<a href="/dienst/publikationen/de/suche?autor=_author:${i + 1}"><span>${name}</span></a>`).join("")}
    <h2>Abstract</h2><p>${text}</p>
    <a href="https://doi.org/${bibb.doi}">DOI</a>
    <dt>Verlag</dt><dd>Bundesinstitut für Berufsbildung (BIBB)</dd>
    <dt>Lizenz</dt><dd><a href="${bibb.lizenz}">CC BY-SA 4.0</a></dd>`, null]
];

for (const [quelle, seite, tag] of beispiele) {
  test(`${quelle.id} prüft die exakte Fassung, Attribution und Lizenz im normalen Abrufpfad`, async () => {
    const weg = buildCatalog().retrievalPaths.find(p => p.legacy_source_id === quelle.id);
    assert.deepEqual([weg.status, weg.activation_mode, quelle.active], ["paused", "manual", false]);
    const source = { ...quelle, active: true, retrievalPathId: weg.id };
    const lauf = async (q, body, finalUrl = quelle.url) => (await crawlAllSources([q], {
      fetchUrl: async (url, depth, options) => {
        assert.equal(url, quelle.url);
        assert.equal(depth, 0);
        assert.equal(options.fachpublikation, true);
        return { status: 200, body, finalUrl };
      }
    })).results[0];
    const gueltig = await lauf(source, seite);
    assert.equal(gueltig.ok, true, gueltig.error);
    assert.equal(gueltig.items.length, 1);
    const roh = toRawDocumentRow(gueltig.items[0]);
    assert.ok(roh.summary.includes(text));
    assert.equal(roh.published_at?.slice(0, 10) ?? null, tag);
    assert.equal(Q.quellenhinweis(roh).licenseUrl, quelle.lizenz);
    assert.ok(Q.quellenhinweisFelder(roh, roh.canonical_url).sourceNotice);
    const unveraendert = await lauf(source, seite + "<!-- Abruf von einem späteren Zeitpunkt -->");
    assert.deepEqual(toRawDocumentRow(unveraendert.items[0]).raw.parlamentsdatenHerkunft, roh.raw.parlamentsdatenHerkunft);
    const QText = require("../lib/helmut/quellen-auszug");
    assert.equal(QText.geleseneQuelle(roh).summary, roh.summary);
    assert.equal(QText.geleseneQuelle({ ...roh, summary: roh.summary + " Zusatz." }).summary, null);
    assert.equal(F.belegt({ ...roh, summary: roh.summary + " Zusatz." }), null);
    assert.equal((await lauf(source, seite.replace(quelle.lizenz, "https://creativecommons.org/licenses/by-nc/4.0/"))).ok, false);
    assert.equal((await lauf(source, seite, "https://example.invalid/andere-fassung")).ok, false);
  });
}
