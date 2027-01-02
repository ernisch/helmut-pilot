"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crawlAllSources } = require("../lib/helmut/crawler");
const { buildCatalog } = require("../lib/helmut/quellenarchitektur/catalog");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const F = require("../lib/helmut/quellen-fachpublikationen");
const Q = require("../lib/helmut/quellen-hinweis");
const R = require("../lib/helmut/artikel-tagesrelevanz");
const D = require("../lib/helmut/source-demand");

const [rki, bibb] = F.QUELLEN;
// BIBB steht seit Abbauplan Schritt E nicht mehr im Katalog. Der Leser gespeicherter Beiträge bleibt geprüft.
require("../lib/helmut/sources").v1Sources.push({ ...bibb });
const text = "Die Auswertung beschreibt Ergebnisse einer Untersuchung und grenzt die zugrunde liegende Methode ein. ".repeat(16).trim();
const beispiele = [
  [rki, `<GetRecord><record><header><identifier>oai:edoc.rki.de:176904/14172</identifier>
    <setSpec>col_176904_46</setSpec></header><metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier>${rki.original}</dc:identifier><dc:rights>${rki.lizenz}</dc:rights>
    <dc:date>2026-12-16</dc:date><dc:title>Beispielstudie</dc:title>
    <dc:creator>Anna Beispiel</dc:creator><dc:description>Hintergrund: ${text}</dc:description>
    </oai_dc:dc></metadata></record></GetRecord>`, "2026-12-16"],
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
    const mitteilung = quelle.bekanntgabe && `<link rel="canonical" href="${quelle.bekanntgabe}">
      <h2 class="c-content-intro__subline">40/2026 | Bonn, 15.12.2026</h2>
      <p>Der BIBB-Report 5/2026 „Beispielprojektion. Untertitel“ steht kostenlos zur Verfügung: <a href="${quelle.original}">${quelle.original}</a></p>
      <p>NICHT_FREIGEGEBENER_PRESSETEXT</p>`;
    const lauf = async (q, body, finalUrl = quelle.url, bekanntgabe = mitteilung) => (await crawlAllSources([q], {
      fetchUrl: async (url, depth, options) => {
        assert.equal(depth, 0);
        assert.equal(options.fachpublikation, true);
        // Dieselbe Regel wie die echte Hostpruefung im Abruf: Vergleich ohne fuehrendes www.
        assert.equal(options.allowedHost, new URL(url).hostname.replace(/^www\./u, ""));
        if (quelle.bekanntgabe && url === quelle.bekanntgabe) return { status: 200, body: bekanntgabe, finalUrl: url };
        assert.equal(url, quelle.url);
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
    assert.ok(Q.quellenhinweisFelder({ ...roh, url: roh.canonical_url }, roh.canonical_url).sourceNotice);
    assert.equal(Q.quellenhinweis({ ...roh, url: `${roh.canonical_url}/anders` }), null);
    assert.equal(D.amtlicheMorgenPrioritaet(source), null);
    assert.equal(D.amtlicheArtikelPrioritaet(source), 50);
    assert.equal(D.amtlicheArtikelPrioritaet({ ...source, url: "https://example.invalid/anders" }), null);
    const fenster = { tage: 14, jetztMs: Date.parse("2026-12-21T17:00:00Z") };
    assert.equal(R.pruefe(gueltig.items[0], fenster).geeignet, true);
    assert.equal(R.pruefe(roh, fenster).geeignet, true);
    assert.equal(R.pruefe(roh, { ...fenster, jetztMs: Date.parse("2027-01-05T17:00:00Z") }).geeignet, false);
    const L = require("../lib/helmut/lage-quellenbeleg");
    const lageQuellen = doc => L.baueEingabe([{ vorgang_id: "vg-fach" }], { "vg-fach": [doc] }, new Date(fenster.jetztMs));
    assert.deepEqual(lageQuellen({ ...roh, summary: roh.summary + " Zusatz." }), []);
    if (tag) {
      assert(roh.summary.length > 1400);
      assert.equal(lageQuellen(roh)[0].quellenbelege[0].auszug, roh.summary);
      const { raw, summary, ...metadaten } = roh;
      const vorauswahl = doc => L.baueEingabe([{ vorgang_id: "vg-fach" }], { "vg-fach": [doc] }, new Date(fenster.jetztMs),
        {}, null, { metadatenVorauswahl: true });
      assert.equal(vorauswahl(metadaten)[0].quellenbelege[0].auszug, "");
      assert.deepEqual(lageQuellen(metadaten), []);
      assert.deepEqual(vorauswahl({ ...metadaten, url: `${roh.url}/anders` }), []);
    } else {
      assert.deepEqual(lageQuellen(roh), []);
    }
    if (mitteilung) {
      assert.equal(R.pruefe(roh, fenster).grund, "fachpublikation-bekanntgabe-fenster");
      assert(!JSON.stringify(roh).includes("NICHT_FREIGEGEBENER_PRESSETEXT"));
      assert.equal((await lauf(source, seite.replace(`<h2>Abstract</h2><p>${text}</p>`, ""))).ok, false);
      assert.equal((await lauf(source, seite, quelle.url, mitteilung.replace("15.12.2026", "16.12.2026"))).ok, false);
      assert.equal((await lauf(source, seite, quelle.url, mitteilung.replace(quelle.original, "https://example.invalid/bericht"))).ok, false);
    }
    const unveraendert = await lauf(source, tag ? `<OAI-PMH><responseDate>2026-12-26T12:00:00Z</responseDate>${seite}</OAI-PMH>`
      : seite + "<!-- Abruf von einem späteren Zeitpunkt -->");
    assert.deepEqual(toRawDocumentRow(unveraendert.items[0]).raw.parlamentsdatenHerkunft, roh.raw.parlamentsdatenHerkunft);
    const QText = require("../lib/helmut/quellen-auszug");
    assert.equal(QText.geleseneQuelle(roh).summary, roh.summary);
    assert.equal(QText.geleseneQuelle({ ...roh, summary: roh.summary + " Zusatz." }).summary, null);
    assert.equal(F.belegt({ ...roh, summary: roh.summary + " Zusatz." }), null);
    assert.equal((await lauf(source, seite.replace(quelle.lizenz, "https://creativecommons.org/licenses/by-nc/4.0/"))).ok, false);
    assert.equal((await lauf(source, seite, "https://example.invalid/andere-fassung")).ok, false);
  });
}

const rkiQuelle = { ...rki, retrievalPathId: `rp-${rki.id}` };
const rkiLesen = body => F.leseOriginal(rkiQuelle, async url => ({ status: 200, body, finalUrl: url }));
const rkiAboutRechte = lizenz => `<about><rights xmlns="http://www.openarchives.org/OAI/2.0/rights/">
  <rightsReference ref="${lizenz}"/></rights></about>`;

test("RKI akzeptiert Dublin-Core-Sprachattribute und belegte optionale OAI-Angaben", async () => {
  const [, seite] = beispiele[0];
  const provenance = `<about><provenance xmlns="http://www.openarchives.org/OAI/2.0/provenance"><originDescription harvestDate="2026-12-26T12:00:00Z" altered="false">
    <baseURL>https://edoc.rki.de/server/oai/request</baseURL><identifier>oai:edoc.rki.de:176904/14172</identifier>
    <datestamp>2026-12-17T10:15:18Z</datestamp><metadataNamespace>http://www.openarchives.org/OAI/2.0/oai_dc/</metadataNamespace>
    </originDescription></provenance></about>`;
  const original = await rkiLesen(seite);
  const mitSprache = seite.replace("<dc:title>", '<dc:subject xml:lang="de">Gesundheit</dc:subject><dc:title xml:lang="de">');
  const rechte = rkiAboutRechte(rki.lizenz);
  for (const about of ["", provenance, rechte, provenance + rechte]) {
    assert.deepEqual(await rkiLesen(mitSprache.replace("</metadata>", `</metadata>${about}`)), original);
  }
});

test("RKI sperrt Rechte und Abstract außerhalb der Metadaten desselben OAI-Datensatzes", async () => {
  const [, seite] = beispiele[0];
  const lizenz = `<dc:rights>${rki.lizenz}</dc:rights>`;
  const abstract = `<dc:description>Hintergrund: ${text}</dc:description>`;
  const fehlerhafteAntworten = [
    seite.replace(lizenz, "").replace("</metadata>", `</metadata><about>${lizenz}</about>`),
    seite.replace(lizenz, "").replace("</metadata>", `</metadata>${rkiAboutRechte(rki.lizenz)}`),
    seite.replace(abstract, "").replace("</metadata>", `</metadata><about>${abstract}</about>`),
    seite.replace("</metadata>", `</metadata>${rkiAboutRechte("https://creativecommons.org/licenses/by-nc/4.0/")}`),
    seite.replace("</metadata>", `</metadata><about><rights xmlns="http://www.openarchives.org/OAI/2.0/rights/"><rightsDefinition>
      <dc:rights xmlns:dc="http://purl.org/dc/elements/1.1/">Ungeklärter Rechtevorbehalt</dc:rights></rightsDefinition></rights></about>`),
    seite.replace(lizenz, "").replace("</GetRecord>", `<record><metadata>${lizenz}</metadata></record></GetRecord>`),
    seite.replace("</record>", `</record><record><about>${lizenz}</about></record>`),
    seite.replace(lizenz, `<foreign>${lizenz}</foreign>`),
    seite.replace(lizenz, `<!-- ${lizenz} -->`),
    seite.replace(lizenz, "")
  ];
  for (const body of fehlerhafteAntworten) {
    await assert.rejects(rkiLesen(body), { message: "fachpublikation-rechte-oder-inhalt-nicht-bestaetigt" });
  }
});
