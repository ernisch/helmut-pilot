"use strict";

// Helmut — Offline-Test fuer den PARDOK-Dispatch in lib/helmut/crawler.js (Teil A, 30.11.2026).
// Kein Netz: der Abruf wird injiziert. Geprueft werden Identitaetsbindung, Schluesselpflicht,
// Cursor-Lauf, Seitenpruefung und die Uebergabe des Schluessels als einziger Zusatzheader.

const assert = require("assert");
const C = require("../lib/helmut/crawler");

const QUELLE = Object.freeze({
  id: "be-plenum",
  name: "Abgeordnetenhaus von Berlin",
  type: "parliament",
  url: "https://pardok.parlament-berlin.de/api/v1/drucksache",
  crawlMethod: "berlin_pardok_api",
  priority: 60
});

const PDF = "https://pardok.parlament-berlin.de/starweb/adis/citat/VT/20/DruckSachen/";
const FETCH_QUELLE = "https://pardok.parlament-berlin.de/api/v1/drucksache";

function dokument(nr, titel, text) {
  return {
    typ: [{ main: "DOKDBE" }], dokumentart: [{ main: "D" }],
    dokumentnummer: [{ main: String(nr) }], id: [{ main: "D-" + nr }],
    titel: [{ main: "", t: titel }], wahlperiode: [{ main: "20" }], datum: "2026.11.24",
    pdf_url: [{ main: `${PDF}d20-${nr}.pdf` }], volltext: [{ text }]
  };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const crawl = (quelle, deps) => C.crawlSource(quelle, { uebernehmePardokMetadaten: async () => {}, ...deps });

function mitSchluessel(fn) {
  return async () => {
    process.env.HELMUT_PARDOK_API_KEY = "test-schluessel";
    try { await fn(); } finally { delete process.env.HELMUT_PARDOK_API_KEY; }
  };
}

test("zwei Dokumente liefern nur WP20-Metadaten an den lokalen Faktenleser",
  mitSchluessel(async () => {
    const gesehen = [];
    let daten;
    const rows = await crawl(QUELLE, {
      uebernehmePardokMetadaten: async paket => { daten = paket; },
      fetchUrl: async (url, depth, opts) => {
        gesehen.push({ url, opts });
        return { status: 200, finalUrl: url, body: JSON.stringify({
          numFound: 2, cursor: "",
          documents: [dokument("460810", "Integrationspolitik", "Der Senat berichtet."),
            dokument("460802", "Expo 2035", "Antrag der Fraktion.")]
        }) };
      }
    });
    assert.deepStrictEqual(rows, []);
    assert.strictEqual(daten.dokumente.length, 2);
    assert.strictEqual(daten.vollstaendig, true);
    assert.ok(daten.dokumente[0].originalUrl.startsWith(PDF));
    assert.strictEqual(daten.dokumente[0].datum, "2026-11-24");
    assert.ok(!JSON.stringify(daten).match(/Integrationspolitik|Der Senat berichtet|Expo 2035|Antrag der Fraktion/));
    assert.strictEqual(gesehen.length, 1);
    assert.strictEqual(gesehen[0].opts.allowedHost, "pardok.parlament-berlin.de");
    assert.strictEqual(gesehen[0].opts.extraHeaders["X-API-Key"], "test-schluessel");
    assert.ok(gesehen[0].url.startsWith(FETCH_QUELLE + "?limit=50"));
    const url = new URL(gesehen[0].url);
    assert.deepStrictEqual(url.searchParams.getAll("f.wahlperiode"), ["20"]);
    assert.deepStrictEqual(url.searchParams.getAll("f.volltext_anzeigen"), ["false"]);
  }));

test("ohne Schluessel kein Abruf", async () => {
  delete process.env.HELMUT_PARDOK_API_KEY;
  let gerufen = false;
  await assert.rejects(
    () => C.crawlSource(QUELLE, { fetchUrl: async () => { gerufen = true; return {}; } }),
    /berlin-pardok-api-schluessel-fehlt/);
  assert.strictEqual(gerufen, false);
});

test("falscher Quellentyp bricht vor jedem Abruf ab", mitSchluessel(async () => {
  let gerufen = false;
  await assert.rejects(
    () => C.crawlSource({ ...QUELLE, type: "media" },
      { fetchUrl: async () => { gerufen = true; return {}; } }),
    /berlin-pardok-api-dispatch-ungueltig/);
  assert.strictEqual(gerufen, false);
}));

test("fremde Adresse bricht vor jedem Abruf ab", mitSchluessel(async () => {
  await assert.rejects(
    () => C.crawlSource({ ...QUELLE, url: "https://example.org/api/v1/drucksache" },
      { fetchUrl: async () => ({}) }),
    /berlin-pardok-api-dispatch-ungueltig/);
}));

test("fehlerhafte Seite bricht den ganzen Lauf ab (kein Teilergebnis)", mitSchluessel(async () => {
  let uebernommen = false;
  await assert.rejects(
    () => crawl(QUELLE, {
      uebernehmePardokMetadaten: async () => { uebernommen = true; },
      fetchUrl: async (url) => ({ status: 200, finalUrl: url, body: JSON.stringify({ numFound: 1, documents: [] }) })
    }),
    /huelle-unerwartet/);
  assert.strictEqual(uebernommen, false);
}));

test("Cursor wird gefolgt, doppelte Kennungen werden nicht doppelt uebernommen",
  mitSchluessel(async () => {
    let ruf = 0;
    let daten;
    const rows = await crawl(QUELLE, {
      uebernehmePardokMetadaten: async paket => { daten = paket; },
      fetchUrl: async (url) => {
        ruf += 1;
        const ersterLauf = ruf === 1;
        return { status: 200, finalUrl: url, body: JSON.stringify({
          numFound: 2, cursor: ersterLauf ? "weiter" : "",
          documents: [dokument("460810", "Integrationspolitik", "Text."),
            ...(ersterLauf ? [] : [dokument("460802", "Expo 2035", "Text.")])]
        }) };
      }
    });
    assert.strictEqual(ruf, 2);
    assert.deepStrictEqual(rows, []);
    assert.strictEqual(daten.dokumente.length, 2);
  }));

test("ueberlieferter Wasserstand geht als Zeitfilter in die Adresse", mitSchluessel(async () => {
  let adresse = "";
  await crawl(QUELLE, {
    pardokSeit: "2026-12-01",
    fetchUrl: async (url) => {
      adresse = url;
      return { status: 200, finalUrl: url, body: JSON.stringify({ numFound: 1, cursor: "",
        documents: [dokument("460810", "Integrationspolitik", "Text.")] }) };
    }
  });
  assert.ok(adresse.includes("f.aktualisiert.start=2026-12-01"), adresse);
}));

test("ohne Wasserstand gilt ein kurzes Rueckblickfenster (7 Tage)", mitSchluessel(async () => {
  let adresse = "";
  await crawl(QUELLE, {
    now: () => Date.parse("2026-12-10T12:00:00Z"),
    fetchUrl: async (url) => {
      adresse = url;
      return { status: 200, finalUrl: url, body: JSON.stringify({ numFound: 1, cursor: "",
        documents: [dokument("460810", "Integrationspolitik", "Text.")] }) };
    }
  });
  assert.ok(adresse.includes("f.aktualisiert.start=2026-12-03"), adresse);
}));

test("ungueltiger Wasserstand bricht vor jedem Abruf ab", mitSchluessel(async () => {
  let gerufen = false;
  await assert.rejects(
    () => crawl(QUELLE, {
      pardokSeit: "01.12.2026",
      fetchUrl: async () => { gerufen = true; return {}; }
    }),
    /berlin-pardok-api-seit-ungueltig/);
  assert.strictEqual(gerufen, false);
}));

test("Schlüssel ohne lokalen Faktenleser löst keinen Abruf aus", mitSchluessel(async () => {
  let gerufen = false;
  await assert.rejects(() => C.crawlSource(QUELLE, { fetchUrl: async () => { gerufen = true; } }), /faktenpfad-fehlt/);
  assert.strictEqual(gerufen, false);
}));

test("abweichende Antwortadresse und fremde Wahlperiode werden nie übergeben", mitSchluessel(async () => {
  let uebernommen = false;
  const uebernehmePardokMetadaten = async () => { uebernommen = true; };
  await assert.rejects(() => crawl(QUELLE, { uebernehmePardokMetadaten,
    fetchUrl: async url => ({ status: 200, finalUrl: `${url}&f.wahlperiode=19` }) }), /antwortadresse-ungueltig/);
  const wp19 = { ...dokument("460810", "WP19", ""), wahlperiode: [{ main: "19" }] };
  await assert.rejects(() => crawl(QUELLE, { uebernehmePardokMetadaten,
    fetchUrl: async url => ({ status: 200, finalUrl: url,
      body: JSON.stringify({ numFound: 1, cursor: "", documents: [wp19] }) }) }), /wahlperiode-fremd/);
  assert.strictEqual(uebernommen, false);
}));

(async () => {
  let fehler = 0;
  for (const t of tests) {
    try { await t.fn(); console.log("ok   " + t.name); }
    catch (e) { fehler += 1; console.log("FAIL " + t.name + " -> " + e.message); }
  }
  console.log(`\n${tests.length - fehler}/${tests.length} bestanden`);
  process.exit(fehler === 0 ? 0 : 1);
})();
