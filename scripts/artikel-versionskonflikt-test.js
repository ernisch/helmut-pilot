"use strict";

// Neue Interaktionsgrenzen: nativer Archivleser mit lokalem Transport, echter
// Source-/Diagnosehandler und vorhandener kleiner Queue-Treiber. Kein Kopieren
// der Readerlogik, SQL-/Lastnachweis, Netz, Modell oder Wiederholen alter Gruppen.
const A = require("node:assert/strict"), S = require("../lib/helmut/storage"),
  P = require("../lib/helmut/scalable-pipeline"), D = require("../lib/helmut/dedup"),
  R = require("../lib/helmut/roh-quellenstaende"), V = require("../lib/helmut/quellen-versorgungsstand");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");
const gebunden = require("../lib/helmut/ko-quellenfassung").bindeArchiv;
const now = Date.parse("2026-11-14T05:00:00Z"), heute = "2026-11-14T00Z";
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" };
const key = row => row.id + ":" + R.standHash(row);
const item = n => ({ title: `Synthetischer Ausschussbericht ${n}`,
  url: `https://example.invalid/bericht/${n}`, sourceName: "Synthetische amtliche Quelle", sourceType: "official",
  publishedAt: "2026-11-13T10:00:00Z", retrievedAt: new Date(now).toISOString(),
  content: "Der synthetische Ausschuss beriet einen Entwurf und hoerte mehrere sachkundige Fachleute zur Umsetzung der vorgeschlagenen Regeln an." });
function welt({ konflikte = 1, gute = 1, zeitlich = 0 } = {}) {
  const w = { items: [], kanonisch: new Map(), archiv: new Map(), forbidden: [], calls: [] };
  const fail = name => () => { w.forbidden.push(name); throw Error("Verboten: " + name); };
  for (let i = 0; i < konflikte + gute + zeitlich; i++) {
    const input = item(i), row = D.toRawDocumentRow(input);
    const canonical = i < konflikte ? { ...row, title: "Aelterer synthetischer Bericht " + i,
      source_name: "Synthetische alte Quelle", published_at: "2026-09-12T10:00:00Z", summary: null }
      : i < konflikte + zeitlich ? { ...row, published_at: "2026-09-12T10:00:00Z", summary: null }
      : row;
    w.items.push(input); w.kanonisch.set(row.id, structuredClone(canonical));
    w.archiv.set(key(canonical), structuredClone(canonical)); w.archiv.set(key(row), structuredClone(row));
  }
  w.q = erzeugeSpeicherWarteschlange({ now: () => now });
  w.readerDeps = { ladeAktuell: async ids => ids.map(id => w.kanonisch.get(id)).filter(Boolean).map(row => structuredClone(row)),
    ladeRoh: async id => structuredClone(w.kanonisch.get(id)?.raw ?? null),
    request: async (endpoint, options) => {
      A.equal(options, undefined, "Nativer Archivleser darf nur lesen");
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_store"); A.equal(url.searchParams.get("select"), "id,data,updated_at");
      const id = url.searchParams.get("id").slice(3), match = /-rohstand-([a-f0-9]{64})-([a-f0-9]{64})$/.exec(id);
      A(match, "Nur exakte Artikelversionen lesen");
      const row = w.archiv.get("rd-" + match[1] + ":" + match[2]);
      return row ? [{ id, updated_at: w.archivZeiten?.get(key(row)),
        data: { version: 1, quellenHash: match[2], dokument: structuredClone(row) } }] : [];
    } };
  w.native = (ids, hashes) => S.ladeRohdokumentStaende(ids, hashes, w.readerDeps);
  w.source = { id: "synthetischer-quellenauftrag", freshnessWindow: heute,
    payload: { art: "geteilt", quelle: { id: "synthetische-quelle" } } };
  w.deps = { env, now: () => now, hardeningConfig: () => ({ enabled: false }),
    crawlAllSources: async () => ({ rawItems: structuredClone(w.items), results: [{ ok: true, items: structuredClone(w.items) }] }),
    persistRohdokumente: async inputs => {
      const rows = inputs.map(D.toRawDocumentRow), ids = [...new Set(rows.map(r => r.id))];
      // Bereits bestaetigter lokaler Speicherzustand. Die echte Readerpruefung
      // bekommt separat alte Canonical-Metadaten und exakte Archivversionen.
      for (const row of rows) w.archiv.set(key(row), structuredClone(row));
      const versionen = [...w.archiv.values()].filter(r => ids.includes(r.id)).map(r => ({ id: r.id, stand: R.standHash(r) }));
      return { ok: true, neuIds: [], bestaetigteIds: ids, quellenversionen: versionen,
        quellenstaende: Object.fromEntries(rows.map(r => [r.id, R.standHash(r)])), fundstellenBestaetigt: true };
    }, ladeRohdokumentStaende: w.native, ladeRohdokumente: fail("Korpus"),
    eagerUnderstanding: fail("Modell"), budget: { reserviere: fail("Modellreservierung") },
    klassen: { belege: async () => ({ erlaubt: true, slot: "synthetisch" }), gebeFrei: async () => {} },
    enqueue: async job => { w.calls.push(structuredClone(job)); return w.q.enqueue(job); } };
  w.run = () => P.HANDLER.source_fetch(w.source, w.deps, { auftragsDeadlineMs: now + 120000 });
  w.diagnosen = () => w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-versionskonflikt");
  return w;
}
async function abschliessen(w) {
  const raw = (await w.q.claim({ owner: "synthetisch", limit: 1, types: ["document_understanding"] })).auftraege[0];
  return P.fuehreAuftragAus({ auftrag: raw, besitzer: "synthetisch", deps: { ...w.deps, handler: P.HANDLER,
    ladeRohdokumentStaende: () => A.fail("Diagnose darf keine Artikelarbeit starten"), finish: w.q.finish, extendLease: w.q.extendLease } });
}
let count = 0;
const only = process.argv.find(arg => arg.startsWith("--only="))?.slice(7);
// Die Uhr dieser Suite steht vor der Rechtesperre vom 30.12.2026. Geprüft wird hier nur, wie der Lauf
// vorhandene Belege verarbeitet. Die Sperre selbst prüft quellenrechte-test.js.
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
for (const q of require("../lib/helmut/sources").v1Sources) if (q.rechtePause) q.rechtePause = false;
require("../lib/helmut/quellenrechte").quelleGesperrt = () => null;

async function test(name, fn) { if (only && !name.includes(only)) return; await fn(); count++; console.log("PASS " + name); }
(async () => {
  await test("Belegte hib-Suchwege und typografische Titel bleiben eng an das amtliche Original gebunden", async () => {
    for (const [quelle, pfad, typografisch] of [["process-hib-arbeit-soziales", "rp-process-hib-arbeit-soziales", false],
      ["process-hib-arbeit-soziales", "rp-process-hib-arbeit-soziales", true], ["general-hib", "rp-general-hib", true]]) {
      const w = welt({ gute: 0 }), eingang = { ...w.items[0],
        title: 'Synthetischer Bericht zur "Vorsorge"',
        url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234",
        sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
        retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:06:00Z" };
      const amtlich = D.toRawDocumentRow(eingang), stand = R.standHash(amtlich);
      const fund = { ...amtlich, summary: null, source_id: quelle, source_name: "Deutscher Bundestag",
        title: (typografisch ? amtlich.title.replace('"Vorsorge"', "„Vorsorge“") : amtlich.title) + " - Deutscher Bundestag",
        published_at: "2026-11-13T10:16:10Z", quellenabrufpfad: pfad };
      delete fund.raw; // Tatsaechliche native Pfadprojektion, kein Rohobjekt.
      w.items = [eingang]; w.kanonisch.clear(); w.archiv.clear();
      w.kanonisch.set(amtlich.id, structuredClone(fund)); w.archiv.set(key(amtlich), structuredClone(amtlich));
      A.deepEqual(await w.native([amtlich.id], { [amtlich.id]: stand }), [gebunden(amtlich)]);
      const r = await w.run();
      A.equal(r.teilfehler, undefined); A.equal(r.abrufErgebnis.analyse.length, 1);
      A.equal(w.q.alle().length, 1); A.equal(w.q.alle()[0].payload.artikelFehler, undefined);
      A.deepEqual(w.kanonisch.get(amtlich.id), fund);
      // Der Suchindex mischt und vertauscht Anfuehrungszeichen (belegt 24.12.2026).
      for (const title of ['Synthetischer Bericht zur „Vorsorge" - Deutscher Bundestag', "Synthetischer Bericht zur “Vorsorge„ - Deutscher Bundestag"]) {
        w.kanonisch.set(amtlich.id, { ...fund, title });
        A.deepEqual(await w.native([amtlich.id], { [amtlich.id]: stand }), [gebunden(amtlich)]);
      }
      for (const diff of [{ source_id: "fremde-quelle" }, { quellenabrufpfad: "rp-fremd" },
        { source_id: quelle === "general-hib" ? "process-hib-arbeit-soziales" : "general-hib" },
        { title: "Synthetischer Bericht zur anderen Vorsorge - Deutscher Bundestag" },
        { title: 'Synthetischer Bericht zur "vorsorge" - Deutscher Bundestag' },
        { source_name: "Anderer Herausgeber" }, { link_type: "indirect" },
        { url: "https://example.invalid/1234" }, { published_at: "2026-11-13T10:22:00Z" }]) {
        w.kanonisch.set(amtlich.id, { ...fund, ...diff });
        await A.rejects(w.native([amtlich.id], { [amtlich.id]: stand }), /quellenstand-metadatenabweichung/);
      }
      A.deepEqual(w.forbidden, []);
    }
  });
  await test("HIB-Meldung und Ausschuss-RSS belegen dieselbe textlose amtliche Meldung", () => {
    const B = require("../lib/helmut/quellenstand-bindung"), id = "rd-" + "c".repeat(64);
    const url = "https://www.bundestag.de/presse/hib/kurzmeldungen-1243302";
    const hib = { id, title: "Kindergeldzahlungen werden regelmäßig überprüft - Deutscher Bundestag",
      summary: null, published_at: "2026-12-04T13:37:52+00:00", url,
      canonical_url: "https://bundestag.de/presse/hib/kurzmeldungen-1243302",
      source_id: "general-hib", source_name: "Deutscher Bundestag", source_type: "bundestag",
      quellenabrufpfad: "rp-general-hib", link_type: "direct" };
    const feed = { id, title: "Kindergeldzahlungen werden regelmäßig überprüft", summary: null,
      published_at: null, url, canonical_url: hib.canonical_url,
      source_id: "bt-fach-finanzen-rss", source_name: "Finanzausschuss — amtlicher RSS",
      source_type: "committee", quellenabrufpfad: "rp-bt-fach-finanzen-rss", link_type: "direct" };
    A.equal(B.amtlicherHibAusschussFeedstand(hib, feed), true);
    for (const [a, b] of [
      [{ ...hib, title: hib.title + " anders" }, feed],
      [{ ...hib, published_at: null }, feed],
      [{ ...hib, url: "https://example.invalid/" }, feed],
      [{ ...hib, source_id: "process-hib-arbeit-soziales" }, feed],
      [hib, { ...feed, title: "Andere Meldung" }],
      [hib, { ...feed, published_at: "2026-12-04T13:37:52+00:00" }],
      [hib, { ...feed, quellenabrufpfad: "rp-fremd" }],
      [hib, { ...feed, source_type: "media" }]])
      A.equal(B.amtlicherHibAusschussFeedstand(a, b), false);
  });
  await test("Textloser Verlagslink bindet nur den exakt gleichen Artikel ueber den belegten Herausgeberalias", () => {
    const B = require("../lib/helmut/quellenstand-bindung"), id = "rd-" + "d".repeat(64);
    const titel = "Verwirrung um Bericht: Finanzministerium: Bericht stimmt nicht an - n-tv.de";
    const katalog = { id, url: null, canonical_url: null, title: titel, summary: null,
      source_id: "news-ntv", source_name: "ntv", source_type: "media", link_type: "publisher",
      published_at: "2026-12-04T04:15:20.000Z" };
    const alias = { ...katalog, source_id: "committee-finanzen", source_name: "n-tv.de",
      source_type: "committee", published_at: "2026-12-04T04:15:20+00:00" };
    A.equal(B.gleicherStandMitVerlagsalias(katalog, alias), true);
    A.equal(B.gleicherStandMitVerlagsalias(alias, katalog), true);
    for (const diff of [{ title: "Anderer Artikel - n-tv.de" }, { id: "rd-" + "e".repeat(64) },
      { published_at: "2026-12-04T04:16:20.000Z" }, { summary: "Ein Auszug." },
      { url: "https://www.n-tv.de/artikel" }, { link_type: "direct" }])
      A.equal(B.gleicherStandMitVerlagsalias({ ...katalog, ...diff }, alias), false);
  });
  await test("Belegte Verlagsaliaspaare gleichen nur den eigenen Titelsuffix auf derselben Hostautoritaet ab", async () => {
    for (const [host, katalog, alias, suffix, aliasSuffix, quelle, typ] of [
      ["www.wiwo.de", "WirtschaftsWoche", "WiWo", " - WirtschaftsWoche", " - WiWo", "news-wirtschaftswoche", "media"],
      ["www.golem.de", "Golem.de", "Golem", " - Golem.de", " - Golem", "committee-digitales", "committee"],
      ["www.deutschlandfunk.de", "Deutschlandfunk Politik", "Deutschlandfunk", "", " - Deutschlandfunk", "deutschlandfunk-politik", "media"],
      ["www.rnd.de", "RND", "RND.de", " - RND.de", " - RND.de", "news-rnd", "media"],
      ["osthessen-news.de", "OSTHESSEN|NEWS", "Osthessen|News", " - OSTHESSEN|NEWS", " - Osthessen|News", "signal-armutsbericht", "association"]
    ]) for (const richtung of [false, true]) {
      const w = welt({ gute: 0 }), rumpf = "Synthetischer Bericht zum beschlossenen Entwurf";
      const eingang = { ...w.items[0], url: "https://" + host + "/synthetischer-bericht", linkType: "direct",
        title: rumpf + (richtung ? aliasSuffix : suffix), sourceName: richtung ? alias : katalog,
        sourceId: richtung ? "synthetische-suche" : quelle, sourceType: richtung ? "media" : typ };
      const row = D.toRawDocumentRow(eingang), stand = R.standHash(row);
      const kanonisch = { ...row, title: rumpf + (richtung ? suffix : aliasSuffix),
        source_name: richtung ? katalog : alias, source_id: richtung ? quelle : "synthetische-suche",
        source_type: richtung ? typ : "media" };
      w.items = [eingang]; w.kanonisch.clear(); w.archiv.clear();
      w.kanonisch.set(row.id, structuredClone(kanonisch)); w.archiv.set(key(row), structuredClone(row));
      A.deepEqual(await w.native([row.id], { [row.id]: stand }), [gebunden(row)]);
      const r = await w.run(); A.equal(r.teilfehler, undefined); A.equal(r.abrufErgebnis.analyse.length, 1);
      A.deepEqual(w.kanonisch.get(row.id), kanonisch);
      for (const diff of [{ title: "Anderer inhaltlicher Bericht" + (richtung ? suffix : aliasSuffix) },
        { source_name: "Fremder Verlag" }, { link_type: "indirect" },
        { url: "https://example.invalid/synthetischer-bericht" }, { canonical_url: "https://example.invalid/" }]) {
        w.kanonisch.set(row.id, { ...kanonisch, ...diff });
        let error; try { await w.native([row.id], { [row.id]: stand }); } catch (e) { error = e; }
        A.equal(error?.message, "quellenstand-metadatenabweichung");
        A.equal(S.leseRohdokumentKonfliktBeleg(error)?.inhaltlichAbweichend, true);
      }
      // Eine andere Publikationszeit bleibt ein Versionskonflikt. Regel A darf
      // lediglich die gebundene Archivfassung weiterreichen, keinen Text mischen.
      w.kanonisch.set(row.id, { ...kanonisch, published_at: "2026-11-13T12:15:00Z" });
      let zeitfehler; try { await w.native([row.id], { [row.id]: stand }); } catch (e) { zeitfehler = e; }
      A.equal(zeitfehler?.message, "quellenstand-metadatenabweichung");
      A.equal(S.leseRohdokumentKonfliktBeleg(zeitfehler)?.inhaltlichAbweichend, false);
      const bindung = require("../lib/helmut/quellenstand-bindung"), metadaten = bindung.gleicheBelegteVerlagsMetadaten;
      A.equal(bindung.gleicherStand(row, kanonisch), false, "Leseralias erweitert keine kanonische Textfortschreibung");
      for (const adresse of ["http://" + host + "/synthetischer-bericht",
        "https://" + host + ".example.invalid/synthetischer-bericht",
        "https://name@" + host + "/synthetischer-bericht", "https://" + host + ":8443/synthetischer-bericht"])
        A.equal(metadaten({ ...row, url: adresse }, { ...kanonisch, url: adresse }), false);
      A.equal(metadaten({ ...row, canonical_url: "https://example.invalid/" },
        { ...kanonisch, canonical_url: "https://example.invalid/" }), false);
      const fremdeId = "rd-" + "f".repeat(64);
      A.equal(metadaten(row, { ...kanonisch, id: fremdeId }), false);
      w.kanonisch.set(row.id, { ...kanonisch, id: fremdeId });
      await A.rejects(w.native([row.id], { [row.id]: stand }), /quellenstand-metadatenabweichung/);
      if (["www.rnd.de", "osthessen-news.de"].includes(host)) {
        // Die tatsaechlichen28Nov-Metadatenpaare haben keinen gespeicherten Text.
        // Ein lesbarer Alias erfindet weder Auszug noch Originalinhalt.
        const ohneText = { ...row, summary: null }, kanonischOhneText = { ...kanonisch, summary: null };
        const textloserStand = R.standHash(ohneText);
        w.kanonisch.set(row.id, kanonischOhneText); w.archiv.set(key(ohneText), ohneText);
        const [gelesen] = await w.native([row.id], { [row.id]: textloserStand });
        A.equal(gelesen.summary, null);
        A.equal(require("../lib/helmut/quellen-auszug").hatOriginalinhalt(gelesen), false);
        A.deepEqual(w.kanonisch.get(row.id), kanonischOhneText);
      }
      A.deepEqual(w.forbidden, []);
    }
  });
  await test("Native hib-Projektion erhaelt den belegten Archivstand ohne neue Metadaten-Ausnahme", async () => {
    const w = welt({ gute: 0 });
    const amtlichesItem = { ...w.items[0], url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234",
      sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:06:00Z" };
    const amtlich = D.toRawDocumentRow(amtlichesItem);
    const eingang = { ...amtlichesItem, content: null, summary: null,
      sourceId: "general-hib", sourceName: "Deutscher Bundestag", retrievalPathId: "rp-general-hib",
      title: `${amtlich.title} - Deutscher Bundestag`, publishedAt: "2026-11-13T10:10:34Z" };
    const fund = D.toRawDocumentRow(eingang), stand = R.standHash(fund);
    // Genau die Form des nativen getRawDocumentsByIds-Lesers: Pfadprojektion
    // statt raw, kein erfundener zweiter Quellenbeleg.
    const projection = { ...amtlich, quellenabrufpfad: amtlich.raw.retrievalPathId };
    delete projection.raw;
    w.items = [eingang]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(amtlich.id, structuredClone(projection));
    w.archiv.set(key(fund), structuredClone(fund));
    let konflikt;
    try { await w.native([fund.id], { [fund.id]: stand }); } catch (error) { konflikt = error; }
    A.equal(konflikt?.message, "quellenstand-metadatenabweichung");
    const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
    A.equal(beleg?.inhaltlichAbweichend, false, "Vorhandener hib-Vertrag gilt auch fuer die native Pfadprojektion");
    A.deepEqual(beleg.dokument, gebunden(fund)); A.equal(beleg.stand, stand);
    const r = await w.run();
    A.equal(r.abrufErgebnis.art, "rohfassungen"); A.equal(r.teilfehler, undefined);
    A.deepEqual(r.abrufErgebnis.analyse.map(a => [a.rohId, a.stand]), [[fund.id, stand]]);
    A.equal(w.q.alle().length, 1); A.equal(w.q.alle()[0].payload.artikelFehler, undefined);
    A.deepEqual(w.kanonisch.get(amtlich.id), projection); A.deepEqual(w.forbidden, []);

    const job = w.q.alle()[0]; let gelesen;
    const result = await P.HANDLER.document_understanding(job, {
      ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" },
      klassen: { belege: async () => ({ erlaubt: false }) },
      ladeRohdokumentStaende: async (...args) => { gelesen = args; return w.native(...args); }
    }, { auftragsDeadlineMs: now + 120000 });
    A.equal(result.grund, "klassengrenze-belegt: verstehen");
    A.deepEqual(gelesen, [[fund.id], { [fund.id]: stand }, { pruefeBregArchivNachfolge: true }]);
    for (const diff of [{ title: "Ein anderer Bericht" }, { source_name: "Anderer Herausgeber" },
      { quellenabrufpfad: "rp-fremd" }, { published_at: "2026-11-13T10:30:00Z" }]) {
      w.kanonisch.set(amtlich.id, { ...projection, ...diff });
      let error;
      try { await w.native([fund.id], { [fund.id]: stand }); } catch (e) { error = e; }
      A.equal(S.leseRohdokumentKonfliktBeleg(error)?.inhaltlichAbweichend, true);
      await A.rejects(P.HANDLER.document_understanding(job, {
        ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }
      }, { auftragsDeadlineMs: now + 120000 }), /quellenstand-metadatenabweichung/);
    }
    w.kanonisch.set(amtlich.id, projection);
    w.archiv.get(key(fund)).summary = "Nicht gebundener anderer Text";
    await A.rejects(w.native([fund.id], { [fund.id]: stand }), /quellenstand-bindung/);
    A.deepEqual(w.forbidden, []);
  });
  await test("HIB-Kurzmeldung: Amtlicher Ausschuss-RSS mit korrigierter Dokumentart bindet den erledigten kanonischen Stand", async () => {
    // Production 29.12. und 30.12.2026: Der Bundestag korrigiert auf derselben
    // unveraenderlichen HIB-Seite die vorangestellte Ressort-/Dokumentart
    // ("AntwortAufGroßeAnfrage" -> "Antwort"; "Antrag" -> "Antwort"). Der
    // amtliche Ausschuss-RSS ist nur Fundstelle des bereits erledigten
    // kanonischen Bundestagsstands; daraus darf kein unaufloesbarer
    // Eingangsfehler mit zwei Wiedervorlagen entstehen.
    const B = require("../lib/helmut/quellenstand-bindung");
    const url = "https://www.bundestag.de/presse/hib/kurzmeldungen-1000081";
    const titel = "Synthetische Meldung zu Visa im Härtefallverfahren";
    const auszug = art => `${art} Die fiktive Regierung hält die Beispielregelung für angemessen.`;
    const faelle = [
      ["Auswärtiges/AntwortAufGroßeAnfrage", "Auswärtiges/Antwort"],
      ["Verteidigung/Antrag", "Verteidigung/Antwort"]
    ];
    for (const [alt, neu] of faelle) {
      const w = welt({ gute: 0 });
      const kanonischItem = { ...w.items[0], url, title: titel,
        content: auszug(alt), sourceId: "bundestag", sourceName: "Bundestag",
        sourceType: "bundestag", linkType: "direct", retrievalPathId: "rp-bundestag",
        publishedAt: "2026-11-13T10:00:00Z" };
      const kanonisch = D.toRawDocumentRow(kanonischItem);
      const feedId = "bt-fach-auswaertiges-rss";
      const feedItem = { ...kanonischItem, sourceId: feedId,
        sourceName: "Auswärtiger Ausschuss — amtlicher RSS", sourceType: "committee",
        retrievalPathId: "rp-" + feedId, publishedAt: null, content: auszug(neu) };
      const feedRow = D.toRawDocumentRow(feedItem), feedStand = R.standHash(feedRow);
      A.notEqual(feedStand, R.standHash(kanonisch));
      // Native Leseprojektion wie getRawDocumentsByIds: Pfad statt raw.
      const projection = { ...kanonisch, quellenabrufpfad: kanonisch.raw.retrievalPathId };
      delete projection.raw;
      w.items = [feedItem]; w.kanonisch.clear(); w.archiv.clear();
      w.kanonisch.set(feedRow.id, structuredClone(projection));
      w.archiv.set(key(feedRow), structuredClone(feedRow));
      w.archiv.set(key(kanonisch), structuredClone(kanonisch));
      w.readerDeps.ladeRoh = async id => id === kanonisch.id ? structuredClone(kanonisch.raw) : null;

      let konflikt;
      try { await w.native([feedRow.id], { [feedRow.id]: feedStand }); } catch (e) { konflikt = e; }
      A.equal(konflikt?.message, "quellenstand-metadatenabweichung");
      const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
      A.equal(beleg.aussDublette, true, "Amtlicher Ausschuss-RSS bindet dieselbe HIB-Meldung");
      A.equal(beleg.kanonischerStand, R.standHash(kanonisch));
      A.equal(beleg.kanonischerStandAlt, R.standHashMitRaw(kanonisch));
      A.deepEqual(beleg.dokument, gebunden(feedRow));

      const kanonischerJob = P.einzelArtikelAuftrag({ id: kanonisch.id, stand: beleg.kanonischerStand });
      const kanonischerJobId = "11111111-1111-4111-8111-111111111111";
      w.deps.request = async endpoint => {
        const u = new URL(endpoint, "https://local.invalid");
        if (u.pathname !== "/rest/v1/helmut_jobs") A.fail("unerwarteter Pfad: " + u.pathname);
        const status = u.searchParams.get("status");
        if (u.searchParams.get("idempotency_key") !== "eq." + kanonischerJob.idempotencyKey) return [];
        if (status === "eq.erledigt") return [{ id: kanonischerJobId, job_type: "document_understanding",
          tenant_id: null, status: "erledigt", idempotency_key: kanonischerJob.idempotencyKey,
          finished_at: new Date(now - 60000).toISOString(), payload: structuredClone(kanonischerJob.payload) }];
        if (status === "in.(wartend,laeuft)") return [];
        A.fail("unerwartete Statusabfrage: " + status);
      };
      const r = await w.run();
      A.equal(r.ok, true); A.equal(r.abrufErgebnis.art, "rohfassungen");
      A.equal(r.teilfehler, undefined); A.equal(w.diagnosen().length, 0);
      A.deepEqual(r.abrufErgebnis.analyse, [{ rohId: feedRow.id, stand: beleg.kanonischerStand, jobId: kanonischerJobId }]);
      A.equal(w.q.alle().length, 0, "Kein Fehler- oder Zweitauftrag aus dem Feedstand");
      A.deepEqual(w.kanonisch.get(feedRow.id), projection);

      // Der bereits angelegte Eingangsfehler-Auftrag (Production) loest sich
      // ueber den bestehenden Reparaturpfad modellfrei auf.
      const diagnose = { id: "66666666-6666-4666-8666-666666666666", job_type: "document_understanding",
        payload: { dokumentIds: [feedRow.id], quellenstaende: { [feedRow.id]: feedStand },
          artikelFehler: "quellenstand-nicht-bestaetigt" } };
      const aufloesung = await P.HANDLER.document_understanding(diagnose, { ...w.deps,
        env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }, ladeRohdokumentStaende: w.native },
        { auftragsDeadlineMs: now + 120000 });
      A.equal(aufloesung.ok, true); A.equal(aufloesung.grund, "kanonischer-stand-bestaetigt");
      A.equal(aufloesung.kanonischerJobId, kanonischerJobId);
      A.deepEqual(w.forbidden, []);

      // Schutzgrenzen: echte Textabweichung, andere Quelle oder fremder Pfad
      // bleiben ein fail-closed Versionskonflikt.
      for (const [a, b] of [
        [{ ...kanonisch, quellenabrufpfad: "rp-bundestag" }, { ...feedRow, quellenabrufpfad: "rp-" + feedId,
          summary: auszug(neu).replace("angemessen", "unangemessen") }],
        [kanonisch, { ...feedRow, summary: auszug(alt) + " Zusatz." }],
        [kanonisch, { ...feedRow, title: "Andere synthetische Meldung" }],
        [kanonisch, { ...feedRow, source_id: "general-hib" }],
        [{ ...kanonisch, source_id: "general-hib", source_name: "Deutscher Bundestag", quellenabrufpfad: "rp-general-hib" },
          { ...feedRow, quellenabrufpfad: "rp-" + feedId }],
        [kanonisch, { ...feedRow, published_at: "2026-11-13T10:00:00Z" }],
        [{ ...kanonisch, quellenabrufpfad: "rp-bundestag",
          summary: "21/9082 liegt dem Ausschuss vor. Die fiktive Regierung nimmt Stellung." },
          { ...feedRow, quellenabrufpfad: "rp-" + feedId,
            summary: "21/9083 liegt dem Ausschuss vor. Die fiktive Regierung nimmt Stellung." }],
        [{ ...kanonisch, quellenabrufpfad: "rp-bundestag",
          summary: auszug("Auswärtiges/AntwortAufGroßeAnfrage") },
          { ...feedRow, quellenabrufpfad: "rp-" + feedId, summary: auszug("Verteidigung/Antwort") }]
      ]) A.equal(B.amtlicherHibAusschussFeedstand(a, b), false);
    }

    // Gegenprobe: Eine inhaltlich abweichende Fassung bleibt ehrlich gesperrt.
    const w = welt({ gute: 0 });
    const kanonischItem = { ...w.items[0], url, title: titel,
      content: auszug("Auswärtiges/AntwortAufGroßeAnfrage"), sourceId: "bundestag", sourceName: "Bundestag",
      sourceType: "bundestag", linkType: "direct", retrievalPathId: "rp-bundestag",
      publishedAt: "2026-11-13T10:00:00Z" };
    const kanonisch = D.toRawDocumentRow(kanonischItem);
    const feedId = "bt-fach-auswaertiges-rss";
    const feedItem = { ...kanonischItem, sourceId: feedId,
      sourceName: "Auswärtiger Ausschuss — amtlicher RSS", sourceType: "committee",
      retrievalPathId: "rp-" + feedId, publishedAt: null,
      content: "Auswärtiges/Antwort Die fiktive Regierung hält eine ganz andere Beispielregelung für angemessen." };
    const feedRow = D.toRawDocumentRow(feedItem);
    const projection = { ...kanonisch, quellenabrufpfad: "rp-bundestag" };
    delete projection.raw;
    w.items = [feedItem]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(feedRow.id, structuredClone(projection));
    w.archiv.set(key(feedRow), structuredClone(feedRow));
    let konflikt;
    try { await w.native([feedRow.id], { [feedRow.id]: R.standHash(feedRow) }); } catch (e) { konflikt = e; }
    A.equal(S.leseRohdokumentKonfliktBeleg(konflikt)?.aussDublette, false);
    const abruf = await w.run();
    A.equal(abruf.abrufErgebnis.art, "teilweise"); A.equal(abruf.teilfehler, 1);
    A.equal(w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 1);
    A.deepEqual(w.forbidden, []);
  });
  await test("Nativer Reader lehnt weiter ab und bindet nur echten vorhandenen Versionskonflikt privat", async () => {
    const w = welt({ gute: 0 }), row = D.toRawDocumentRow(w.items[0]);
    let error;
    try { await w.native([row.id], { [row.id]: R.standHash(row) }); } catch (e) { error = e; }
    A.equal(error?.message, "quellenstand-metadatenabweichung");
    const beleg = S.leseRohdokumentKonfliktBeleg(error);
    A.equal(beleg.id, row.id); A.equal(beleg.stand, R.standHash(row)); A.deepEqual(beleg.dokument, gebunden(row));
    A.equal(Object.getOwnPropertyDescriptor(error, "quellenstandKonflikt").enumerable, false);
    A.equal(error.quellenstandKonflikt, true);
    A(!JSON.stringify(error).includes(row.summary)); A(!String(error.stack).includes(row.summary));
    const fake = Error(error.message);
    Object.defineProperty(fake, "quellenstandKonflikt", { value: error.quellenstandKonflikt, enumerable: false });
    A.equal(S.leseRohdokumentKonfliktBeleg(fake), null);
    A.equal(S.leseRohdokumentKonfliktBeleg(JSON.parse(JSON.stringify(error))), null);
    beleg.id = "Fremde Kennung"; beleg.stand = "0".repeat(64); beleg.dokument.summary = "Manipulierter Text";
    A.equal(S.leseRohdokumentKonfliktBeleg(error).id, row.id);
    A.equal(S.leseRohdokumentKonfliktBeleg(error).stand, R.standHash(row));
    A.deepEqual(S.leseRohdokumentKonfliktBeleg(error).dokument, gebunden(row));
  });
  await test("Regel A: reiner Zeitstempel-Drift wird ueber die archivierte Fassung verstanden", async () => {
    const w = welt({ konflikte: 0, zeitlich: 4 }), before = JSON.stringify([...w.kanonisch]), r = await w.run();
    A.equal(r.ok, true); A.equal(r.abrufErgebnis.art, "rohfassungen");
    A.equal(r.teilfehler, undefined); A.equal(r.grund, undefined); A.equal(r.vollstaendig, undefined);
    A.equal(w.diagnosen().length, 0); A.equal(w.q.alle().filter(j => !j.payload.artikelFehler).length, 5);
    A.equal(JSON.stringify([...w.kanonisch]), before); A.deepEqual(w.forbidden, []);
  });
  await test("Regel A: bestätigter Direkttext behält Vorrang bei Zeitstempel-Drift", async () => {
    const w = welt({ konflikte: 0, gute: 0 });
    const basis = { ...item(0), title: "Synthetische Regierung legt neuen Entwurf zur Wohnungsförderung vor",
      sourceType: "media", content: null };
    const direkt = { ...basis, url: "https://example.invalid/regel-a-direkt", linkType: "direct",
      summary: "Die Förderung soll Menschen mit niedrigen Einkommen beim Bezug einer bezahlbaren Wohnung helfen." };
    const row = D.toRawDocumentRow(direkt);
    const fund = Array.from({ length: 32 }, (_, i) => ({ ...basis, linkType: "publisher",
      url: "https://example.invalid/regel-a-fundstelle-" + i }))
      .find(d => D.toRawDocumentRow(d).id < row.id);
    A(fund);
    const fundRow = D.toRawDocumentRow(fund);
    w.items = [fund, direkt];
    w.kanonisch.set(fundRow.id, fundRow);
    w.kanonisch.set(row.id, { ...row, published_at: "2026-11-12T23:00:00Z" });
    w.archiv.set(key(row), row);
    await A.rejects(w.native([row.id], { [row.id]: R.standHash(row) }), error => {
      A.deepEqual(S.leseRohdokumentKonfliktBeleg(error)?.dokument, gebunden(row));
      return true;
    });
    const r = await w.run();
    A.equal(r.zusammengefasst, 1);
    A.deepEqual(w.calls.map(job => job.payload.quellenstaende), [{ [row.id]: R.standHash(row) }]);
    A.deepEqual(w.forbidden, []);
  });
  await test("F10: gebundener Altform-Stand (vor F9) bleibt beim Zeitstempel-Drift bestaetigt", async () => {
    // Production 03.12.2026: Auftraege vom 30.11./01.12. tragen den Archivstand in
    // der ALTEN Hash-Formel. Die Archivleser akzeptieren beide Formen (F15), die
    // Konfliktpruefung bisher nur die neue -> Regel A griff nicht, der Artikel galt
    // faelschlich als inhaltlich abweichend.
    const w = welt({ konflikte: 0, gute: 1 }), row = D.toRawDocumentRow(w.items[0]);
    const altStand = R.standHashMitRaw(row);
    A.notEqual(altStand, R.standHash(row), "Altform muss sich von der neuen Form unterscheiden");
    w.kanonisch.set(row.id, { ...structuredClone(row), published_at: "2026-11-12T23:00:00Z" });
    w.archiv.clear(); w.archiv.set(row.id + ":" + altStand, structuredClone(row));
    const job = { ...P.einzelArtikelAuftrag({ id: row.id, stand: altStand }), id: "synthetischer-altform-auftrag" };
    let gelesen = null;
    const deps = { ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }, budget: null,
      eagerUnderstanding: async (docs) => { gelesen = docs;
        return { processed: 1, counts: { saved: 1 }, results: [{ status: "saved" }] }; } };
    const r = await P.HANDLER.document_understanding(job, deps, { auftragsDeadlineMs: now + 120000 });
    A.equal(r.ok, true);
    A.deepEqual(gelesen, [gebunden(row, "main", altStand)]);
    A.match(gelesen[0].helmutQuellenfassung.id, new RegExp("-" + altStand + "$"));
    A.deepEqual(w.forbidden, []);
  });
  await test("Archiv mit neuem belegtem Auszug braucht seine eigene Lektüre auch ohne Originalabruf", async () => {
    const w = welt({ konflikte: 0, gute: 0, zeitlich: 1 });
    const row = D.toRawDocumentRow(w.items[0]);
    const alt = w.kanonisch.get(row.id);
    alt.summary = "Ein anderer, älterer Auszug nennt ausschließlich den ursprünglichen Entwurf.";
    const job = { ...P.einzelArtikelAuftrag({ id: row.id, stand: R.standHash(row) }), id: "synthetischer-archivauftrag" };
    let ergebnis = { status: "duplicate" };
    const deps = { ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }, budget: null, eagerUnderstanding: async (docs, options) => {
      A.deepEqual(docs, [gebunden(row)]); A.deepEqual(options.quellenRestDokumentIds, [row.id]);
      A.equal(options.artikelkontextVersorgung, undefined);
      return { processed: 1, counts: { [ergebnis.status]: 1 }, results: [ergebnis] };
    } };
    const ausfuehren = () => P.HANDLER.document_understanding(job, deps, { auftragsDeadlineMs: now + 120000 });
    A.equal((await ausfuehren()).zurueckgestellt, true, "Ein alter Link beweist keinen neuen Textstand");
    ergebnis = { status: "duplicate", begruendung: "eingabe-bereits-verstanden",
      promptBereitsGespeichert: true, promptDokumentIds: [row.id] };
    const r = await ausfuehren();
    A.equal(r.ok, true); A.deepEqual(r.fortschrittPayload.quellenRestDokumentIds, []);
    A.equal(w.kanonisch.get(row.id).summary, alt.summary);
    A.deepEqual(w.forbidden, []);
  });
  await test("Regel A-Verfeinerung: abweichende NEUERE Verlagsfassung wird analysiert, alte Fassung bleibt im Archiv", async () => {
    const w = welt({ konflikte: 4, gute: 0 }), before = JSON.stringify([...w.kanonisch]), r = await w.run();
    A.equal(r.ok, true); A.equal(r.abrufErgebnis.art, "rohfassungen");
    A.equal(r.teilfehler, undefined); A.equal(r.vollstaendig, undefined); A.equal(r.grund, undefined);
    A.equal(w.diagnosen().length, 0);
    A.equal(w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 0);
    const jobs = w.q.alle().filter(j => !j.payload.artikelFehler);
    A.equal(jobs.length, 4);
    const erwartet = new Map(w.items.map(it => { const zeile = D.toRawDocumentRow(it); return [zeile.id, R.standHash(zeile)]; }));
    for (const j of jobs) for (const [id, stand] of Object.entries(j.payload.quellenstaende || {}))
      A.equal(stand, erwartet.get(id), "Es wird die NEUERE Fassung eingereiht, nicht die alte");
    A.equal(JSON.stringify([...w.kanonisch]), before); A.deepEqual(w.forbidden, []);
  });
  await test("Zwei abweichende neuere Versionen derselben ID: nur die juengste wird eingereiht", async () => {
    const w = welt({ konflikte: 1, gute: 0 });
    const id = D.toRawDocumentRow(w.items[0]).id;
    w.items.push({ ...w.items[0], title: "Noch juengere synthetische Variante", publishedAt: "2026-11-14T00:00:00Z" });
    const r = await w.run();
    A.equal(r.ok, true);
    const jobs = w.q.alle().filter(j => !j.payload.artikelFehler);
    A.equal(jobs.length, 1);
    const juengste = D.toRawDocumentRow({ ...w.items[0], title: "Noch juengere synthetische Variante",
      publishedAt: "2026-11-14T00:00:00Z" });
    A.equal(jobs[0].payload.quellenstaende[id], R.standHash(juengste));
    A.equal(w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 0);
  });
  await test("HIB-Metadatenkonflikt: Eine spaetere Suchzeit eines fremden Wegs erzeugt keinen normalen Analyseauftrag", async () => {
    const w = welt({ konflikte: 0, gute: 0 });
    const eingang = { ...item(0), title: "Synthetische Meldung zur Arbeitsvermittlung - Deutscher Bundestag",
      url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234", content: null,
      sourceId: "ausschuss-arbeit-soziales", sourceName: "Ausschuss Arbeit und Soziales", sourceType: "committee",
      retrievalPathId: "rp-ausschuss-arbeit-soziales", linkType: "direct", publishedAt: "2026-11-13T11:59:13Z" };
    const row = D.toRawDocumentRow(eingang);
    const kanonisch = { ...row, source_id: "process-hib-arbeit-soziales", source_name: "Deutscher Bundestag",
      source_type: "bundestag", published_at: "2026-11-13T11:43:41Z", quellenabrufpfad: "rp-process-hib-arbeit-soziales" };
    delete kanonisch.raw; // Native aktuelle Leseprojektion.
    w.items = [eingang];
    w.kanonisch.set(row.id, kanonisch);
    w.archiv.set(key(row), row);
    w.source.payload.quelle = { id: "fixture-fremder-weg", retrievalPathId: eingang.retrievalPathId };
    await A.rejects(w.native([row.id], { [row.id]: R.standHash(row) }), /quellenstand-metadatenabweichung/);
    const abruf = await w.run();
    A.equal(abruf.abrufErgebnis.art, "teilweise");
    A.deepEqual(abruf.abrufErgebnis.analyse, []);
    A.equal(w.calls.length, 1);
    const [diagnose] = w.q.alle();
    A.equal(diagnose.payload.artikelFehler, "quellenstand-nicht-bestaetigt");
    A.equal(w.calls[0].maxAttempts, 1);
    await A.rejects(P.HANDLER.document_understanding(diagnose, { ...w.deps, request: async () => [] },
      { auftragsDeadlineMs: now + 120000 }), /artikel-eingangsfehler: quellenstand-nicht-bestaetigt/);
    A.deepEqual(w.kanonisch.get(row.id), kanonisch);
    A.deepEqual(w.forbidden, []);
  });
  await test("Einreihung: Gleiche Zeit einer inhaltlich abweichenden Fassung bleibt eine Eingangslaecke", async () => {
    const w = welt({ konflikte: 1, gute: 0 });
    const row = D.toRawDocumentRow(w.items[0]);
    w.kanonisch.set(row.id, { ...w.kanonisch.get(row.id), published_at: row.published_at });
    const abruf = await w.run();
    A.equal(abruf.abrufErgebnis.art, "teilweise");
    A.equal(w.calls.length, 1);
    A.equal(w.calls[0].payload.artikelFehler, "quellenstand-nicht-bestaetigt");
    A.deepEqual(w.forbidden, []);
  });
  await test("Bekannte Verlagsnamen binden auf der exakten Originaladresse dieselbe Artikelfassung", async () => {
    for (const [host, quelle, name, alias, aliasImAbruf] of [
      ["www.n-tv.de", "news-ntv", "ntv", "n-tv.de", false],
      ["www.zeit.de", "news-zeit", "ZEIT Online", "DIE ZEIT", true],
      ["table.media", "news-table-media", "Table.Media", "Table.Briefings", false],
      ["table.media", "news-table-media", "Table.Media", "Table.Briefings", true]
    ]) {
      const w = welt({ gute: 0 });
      const eingang = { ...w.items[0], url: "https://" + host + "/synthetischer-bericht",
        sourceId: aliasImAbruf ? "thematische-suche" : quelle, sourceType: "media",
        sourceName: aliasImAbruf ? alias : name, linkType: "direct" };
      const row = D.toRawDocumentRow(eingang), stand = R.standHash(row);
      const kanonisch = { ...row, source_id: aliasImAbruf ? quelle : "thematische-suche",
        source_name: aliasImAbruf ? name : alias };
      w.items = [eingang]; w.kanonisch.set(row.id, kanonisch);
      const r = await w.run();
      A.equal(r.abrufErgebnis.art, "rohfassungen");
      A.equal(r.abrufErgebnis.analyse[0].stand, stand);
      A.deepEqual(await w.native([row.id], { [row.id]: stand }), [gebunden(row)]);
      A.deepEqual(w.kanonisch.get(row.id), kanonisch);

      if (host === "table.media") {
        // Das belegte Paar ist textlos und traegt auf beiden Seiten denselben
        // vollstaendigen Titel; der Leseralias erzeugt keinen Originalauszug.
        const ohneText = { ...row, title: row.title + " - Table.Briefings", summary: null };
        const kanonischOhneText = { ...kanonisch, title: ohneText.title, summary: null,
          published_at: "2026-11-13T10:00:00+00:00" };
        const textloserStand = R.standHash(ohneText);
        w.kanonisch.set(row.id, kanonischOhneText); w.archiv.set(key(ohneText), ohneText);
        const [gelesen] = await w.native([row.id], { [row.id]: textloserStand });
        A.equal(gelesen.summary, null);
        A.equal(require("../lib/helmut/quellen-auszug").hatOriginalinhalt(gelesen), false);
        A.deepEqual(w.kanonisch.get(row.id), kanonischOhneText);
      }

      for (const abweichung of [{ source_name: "Fremder Verlag" }, { title: "Anderer Bericht" },
        { url: "https://example.invalid/synthetischer-bericht" }, { canonical_url: "https://example.invalid/" },
        { link_type: "indirect" }, { published_at: "2026-11-12T10:00:00Z" }]) {
        w.kanonisch.set(row.id, { ...kanonisch, ...abweichung });
        await A.rejects(w.native([row.id], { [row.id]: stand }), /quellenstand-metadatenabweichung/);
      }
      const { gleicherStandMitVerlagsalias } = require("../lib/helmut/quellenstand-bindung");
      const website = { url: "https://example.invalid/bericht", canonical_url: "https://example.invalid/bericht" };
      A.equal(gleicherStandMitVerlagsalias({ ...row, ...website }, { ...kanonisch, ...website }), false);
      A.equal(gleicherStandMitVerlagsalias({ ...row, source_id: "suche-a" },
        { ...kanonisch, source_id: "suche-b" }), false);
    }
  });
  await test("Amtlicher hib Feedstand wird trotz zuerst gespeicherter Suchfundstelle verarbeitet", async () => {
    const w = welt({ gute: 0 });
    const eingang = { ...w.items[0], url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234",
      sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:06:00Z" };
    const amtlich = D.toRawDocumentRow(eingang);
    const fundstelle = { ...amtlich, source_id: "general-hib", source_name: "Deutscher Bundestag",
      quellenabrufpfad: "rp-general-hib", title: `${amtlich.title} - Deutscher Bundestag`,
      published_at: "2026-11-13T10:12:25Z", summary: null };
    A.equal(require("../lib/helmut/quellenstand-bindung").gleicherStand(amtlich, fundstelle), false);
    w.items = [eingang]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(amtlich.id, structuredClone(fundstelle));
    const r = await w.run();
    A.equal(r.abrufErgebnis.art, "rohfassungen");
    A.equal(w.diagnosen().length, 0); A.equal(r.abrufErgebnis.analyse.length, 1);
    const analyse = r.abrufErgebnis.analyse[0];
    A.equal(analyse.stand, R.standHash(amtlich));
    A.deepEqual(await w.native([amtlich.id], { [amtlich.id]: analyse.stand }), [gebunden(amtlich)]);
    A.deepEqual(w.kanonisch.get(amtlich.id), fundstelle);

    for (const abweichung of [{ quellenabrufpfad: null }, { source_id: "fremde-quelle" }, { link_type: "indirect" },
      { published_at: "2026-11-13T09:50:00Z" }, { published_at: "2026-11-13T10:22:00Z" },
      { published_at: "kein-datum" }, { url: "https://example.invalid/1234" }, { title: "Anderer Titel" }]) {
      w.kanonisch.set(amtlich.id, { ...fundstelle, ...abweichung });
      await A.rejects(w.native([amtlich.id], { [amtlich.id]: analyse.stand }), /quellenstand-metadatenabweichung/);
    }
  });
  await test("Amtliche Ausschuss-RSS-Dublette loest nur ueber einen erledigten kanonischen Analysejob", async () => {
    const w = welt({ gute: 0 });
    const kanonischItem = { ...w.items[0],
      url: "https://www.bundestag.de/presse/pressemitteilungen/ausschuss-bericht",
      sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:00:00Z" };
    const kanonisch = D.toRawDocumentRow(kanonischItem);
    const feedId = "bt-fach-wirtschaft-energie-rss";
    const feedItem = { ...kanonischItem, sourceId: feedId,
      sourceName: "Ausschuss fuer Wirtschaft und Energie — amtlicher RSS",
      sourceType: "committee", retrievalPathId: "rp-" + feedId, publishedAt: null };
    const feedRow = D.toRawDocumentRow(feedItem), feedStand = R.standHash(feedRow);
    w.items = [feedItem]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(feedRow.id, structuredClone(kanonisch));
    w.archiv.set(key(feedRow), structuredClone(feedRow));
    let konflikt;
    try { await w.native([feedRow.id], { [feedRow.id]: feedStand }); } catch (e) { konflikt = e; }
    A.equal(konflikt?.message, "quellenstand-metadatenabweichung");
    const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
    A.equal(beleg.inhaltlichAbweichend, true, "Der Feedstand bleibt ein Metadatenkonflikt");
    A.equal(beleg.aussDublette, true);
    A.equal(beleg.kanonischerStand, R.standHash(kanonisch));
    A.equal(beleg.kanonischerStandAlt, R.standHashMitRaw(kanonisch));
    A.deepEqual(beleg.dokument, gebunden(feedRow));

    const kanonischerJob = P.einzelArtikelAuftrag({ id: feedRow.id, stand: beleg.kanonischerStand });
    const kanonischeJobId = "11111111-1111-4111-8111-111111111111";
    const jobsStub = (sollJob, antwort, offenAntwort) => async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_jobs");
      const status = url.searchParams.get("status");
      if (!["eq.erledigt", "in.(wartend,laeuft)"].includes(status)) A.fail("unerwartete Statusabfrage: " + status);
      if (url.searchParams.get("idempotency_key") !== "eq." + sollJob.idempotencyKey) return [];
      return status === "eq.erledigt" ? antwort() : (offenAntwort ? offenAntwort() : []);
    };
    w.deps.request = jobsStub(kanonischerJob, () => [{ id: kanonischeJobId, job_type: "document_understanding", tenant_id: null,
      status: "erledigt", idempotency_key: kanonischerJob.idempotencyKey,
      finished_at: new Date(now - 60000).toISOString(), payload: structuredClone(kanonischerJob.payload) }]);
    const r = await w.run();
    A.equal(r.ok, true); A.equal(r.abrufErgebnis.art, "rohfassungen"); A.equal(r.teilfehler, undefined);
    A.deepEqual(r.abrufErgebnis.analyse, [{ rohId: feedRow.id, stand: beleg.kanonischerStand, jobId: kanonischeJobId }]);
    A.equal(w.q.alle().length, 0, "Kein neuer Artikeljob aus dem Feedstand");
    A.deepEqual(w.kanonisch.get(feedRow.id), kanonisch); A.deepEqual(w.forbidden, []);

    // Eine Fundstelle bindet den erledigten Job, das gleichzeitig gelieferte
    // Original liest dieselbe Queue-Kennung über den idempotenten Enqueue.
    const enqueue = w.deps.enqueue;
    w.deps.enqueue = async job => {
      A.equal(job.idempotencyKey, kanonischerJob.idempotencyKey);
      return { verfuegbar: true, neu: false, id: kanonischeJobId };
    };
    w.items = [feedItem, kanonischItem];
    const doppelt = await w.run();
    A.deepEqual(doppelt.abrufErgebnis.analyse, r.abrufErgebnis.analyse,
      "Identische Bindung erscheint nur einmal in derselben Abrufquittung");
    A.equal(w.q.alle().length, 0);
    w.items = [feedItem];
    w.deps.enqueue = enqueue;
    w.archiv.delete(key(kanonisch));

    // Altform vor F9: der erledigte Job traegt den kanonischen Stand mit vollem raw.
    const altStand = R.standHashMitRaw(kanonisch);
    A.notEqual(altStand, beleg.kanonischerStand);
    const altJob = P.einzelArtikelAuftrag({ id: feedRow.id, stand: altStand });
    const altJobId = "33333333-3333-4333-8333-333333333333";
    w.deps.request = jobsStub(altJob, () => [{ id: altJobId, job_type: "document_understanding", tenant_id: null,
      status: "erledigt", idempotency_key: altJob.idempotencyKey,
      finished_at: new Date(now - 60000).toISOString(), payload: structuredClone(altJob.payload) }]);
    const alt = await w.run();
    A.equal(alt.ok, true); A.equal(alt.abrufErgebnis.art, "rohfassungen"); A.equal(alt.teilfehler, undefined);
    A.deepEqual(alt.abrufErgebnis.analyse, [{ rohId: feedRow.id, stand: altStand, jobId: altJobId }]);
    A.equal(w.q.alle().length, 0, "Kein neuer Artikeljob aus dem Feedstand");
    A.deepEqual(w.forbidden, []);

    // Ohne erledigten kanonischen Job wird der belegte kanonische Stand
    // verifiziert neu eingereiht (Fix 06.12.2026) statt den Lauf zu verwerfen.
    w.deps.request = jobsStub(kanonischerJob, () => []);
    // Fail-closed, solange der kanonische Stand nicht archiviert lesbar ist.
    const ohneArchiv = await w.run();
    A.equal(ohneArchiv.abrufErgebnis.art, "teilweise"); A.equal(ohneArchiv.teilfehler, 1);
    A.equal(w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 1);
    // Mit archiviertem kanonischen Stand (Production 06.12.2026: 56 von 56)
    // wird GENAU dieser Stand eingereiht, nie der Feedstand.
    w.archiv.set(key(kanonisch), structuredClone(kanonisch));
    const mitArchiv = await w.run();
    A.equal(mitArchiv.ok, true); A.equal(mitArchiv.abrufErgebnis.art, "rohfassungen");
    A.equal(mitArchiv.teilfehler, undefined);
    const kanonischeJobs = w.q.alle().filter(j => j.payload.artikelFehler === undefined);
    A.equal(kanonischeJobs.length, 1, "Genau ein verifizierter kanonischer Artikeljob");
    A.deepEqual(kanonischeJobs[0].payload.quellenstaende, { [feedRow.id]: beleg.kanonischerStand });
    A.deepEqual(mitArchiv.abrufErgebnis.analyse,
      [{ rohId: feedRow.id, stand: beleg.kanonischerStand, jobId: kanonischeJobs[0].id }]);
    A.deepEqual(w.kanonisch.get(feedRow.id), kanonisch);

    // Jede inhaltliche oder Herausgeber-Abweichung sperrt die Dublette.
    for (const diff of [{ title: "Anderer Ausschussbericht" }, { summary: "Ein anderer Auszug." },
      { source_id: "dip" }, { source_type: "media" }, { source_name: "Anderer Herausgeber" },
      { raw: { ...kanonisch.raw, retrievalPathId: "rp-fremd" } },
      { url: "https://example.invalid/anders" }, { canonical_url: "https://example.invalid/" }]) {
      w.kanonisch.set(feedRow.id, { ...kanonisch, ...diff });
      let e; try { await w.native([feedRow.id], { [feedRow.id]: feedStand }); } catch (x) { e = x; }
      A.equal(S.leseRohdokumentKonfliktBeleg(e)?.aussDublette, false);
    }
    w.kanonisch.set(feedRow.id, structuredClone(kanonisch));
    for (const diff of [{ raw: { ...feedRow.raw, retrievalPathId: "rp-fremd" } },
      { source_type: "media" }, { source_name: "Ausschuss - amtlicher RSS" },
      { url: "https://example.invalid/anders" },
      { summary: "Ein anderer Auszug." }]) {
      const variante = { ...feedRow, ...diff }, varianteStand = R.standHash(variante);
      w.archiv.set(key(variante), structuredClone(variante));
      let e; try { await w.native([feedRow.id], { [feedRow.id]: varianteStand }); } catch (x) { e = x; }
      A.equal(S.leseRohdokumentKonfliktBeleg(e)?.aussDublette, false);
    }
    // Der Standhash ignoriert den Abrufpfad; die Variante mit "rp-fremd" teilt
    // deshalb den Archivschluessel des Original-Feedstands und ueberschreibt ihn.
    // Fuer die folgenden Faelle gilt wieder die belegte Fundstelle.
    w.archiv.set(key(feedRow), structuredClone(feedRow));
    // Production 06.12.2026: 27 von 56 Fehlern trugen auf BEIDEN Seiten kein
    // Veroeffentlichungsdatum. Ein beidseitig fehlendes Datum ist kein Widerspruch.
    w.kanonisch.set(feedRow.id, { ...kanonisch, published_at: null });
    let ohneDatum; try { await w.native([feedRow.id], { [feedRow.id]: feedStand }); } catch (x) { ohneDatum = x; }
    A.equal(S.leseRohdokumentKonfliktBeleg(ohneDatum)?.aussDublette, true);
    w.kanonisch.set(feedRow.id, structuredClone(kanonisch));
    // Ein bereits vorhandenes, exakt gleiches Feed-Datum bleibt dieselbe Meldung.
    const datiert = { ...feedRow, published_at: "2026-11-13T10:00:00Z" }, datiertStand = R.standHash(datiert);
    w.archiv.set(key(datiert), structuredClone(datiert));
    let mitDatum; try { await w.native([feedRow.id], { [feedRow.id]: datiertStand }); } catch (x) { mitDatum = x; }
    A.equal(S.leseRohdokumentKonfliktBeleg(mitDatum)?.aussDublette, true);

    // Der Feedstand selbst wird nie zum Modelltext.
    const feedJob = { ...P.einzelArtikelAuftrag({ id: feedRow.id, stand: feedStand }),
      id: "22222222-2222-4222-8222-222222222222" };
    await A.rejects(P.HANDLER.document_understanding(feedJob, {
      ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }
    }, { auftragsDeadlineMs: now + 120000 }), /quellenstand-metadatenabweichung/);
    A.deepEqual(w.forbidden, []);
  });
  await test("DIP-Drucksache als kanonischer Text loest textlose Ausschuss-RSS-Fundstelle nur ueber erledigten DIP-Job", async () => {
    const w = welt({ gute: 0 });
    const pdf = "https://dserver.bundestag.de/btd/21/095/2109519.pdf";
    const kanonischItem = { ...w.items[0],
      title: "Drucksache 21/9519: Synthetischer Entwurf zur inneren Sicherheit",
      url: pdf, sourceId: "dip", sourceName: "DIP Bundestag", sourceType: "bundestag",
      linkType: "direct", retrievalPathId: "rp-dip", publishedAt: "2026-12-01T09:00:00Z",
      content: "Der Entwurf regelt die Zusammenarbeit der Sicherheitsbehoerden und wird zur Beratung an die zustaendigen Ausschuesse ueberwiesen. " +
        "Die Sachverstaendigenanhoerung soll die praktischen Folgen fuer die Laender und Kommunen klaeren. " +
        "Stellungnahmen der beteiligten Verbaende werden im weiteren Verfahren beruecksichtigt." };
    const kanonisch = D.toRawDocumentRow(kanonischItem);
    A.match(kanonisch.id, /^rd-[a-f0-9]{64}$/);
    const feedId = "bt-fach-inneres-heimat-rss";
    const feedItem = { ...kanonischItem, title: "Synthetischer Feedtitel Inneres", sourceId: feedId,
      sourceName: "Ausschuss fuer Inneres und Heimat — amtlicher RSS", sourceType: "committee",
      retrievalPathId: "rp-" + feedId, publishedAt: null, content: undefined };
    const feedRow = D.toRawDocumentRow(feedItem), feedStand = R.standHash(feedRow);
    A.equal(feedRow.id, kanonisch.id); A.equal(feedRow.summary, null); A.equal(feedRow.published_at, null);
    w.items = [feedItem]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(feedRow.id, structuredClone(kanonisch));
    w.archiv.set(key(feedRow), structuredClone(feedRow));
    let konflikt;
    try { await w.native([feedRow.id], { [feedRow.id]: feedStand }); } catch (e) { konflikt = e; }
    A.equal(konflikt?.message, "quellenstand-metadatenabweichung");
    const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
    A.equal(beleg.aussDublette, true);
    A.equal(beleg.kanonischerStand, R.standHash(kanonisch));
    A.equal(beleg.kanonischerStandAlt, R.standHashMitRaw(kanonisch));
    A.deepEqual(beleg.dokument, gebunden(feedRow));

    const dipJob = P.einzelArtikelAuftrag({ id: feedRow.id, stand: beleg.kanonischerStand });
    const dipJobId = "44444444-4444-4444-8444-444444444444";
    const jobsStub = (sollJob, antwort) => async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_jobs");
      const status = url.searchParams.get("status");
      if (!["eq.erledigt", "in.(wartend,laeuft)"].includes(status)) A.fail("unerwartete Statusabfrage: " + status);
      if (url.searchParams.get("idempotency_key") !== "eq." + sollJob.idempotencyKey) return [];
      return status === "eq.erledigt" ? antwort() : [];
    };
    w.deps.request = jobsStub(dipJob, () => [{ id: dipJobId, job_type: "document_understanding", tenant_id: null,
      status: "erledigt", idempotency_key: dipJob.idempotencyKey,
      finished_at: new Date(now - 60000).toISOString(), payload: structuredClone(dipJob.payload) }]);
    const r = await w.run();
    A.equal(r.ok, true); A.equal(r.abrufErgebnis.art, "rohfassungen"); A.equal(r.teilfehler, undefined);
    A.deepEqual(r.abrufErgebnis.analyse, [{ rohId: feedRow.id, stand: beleg.kanonischerStand, jobId: dipJobId }]);
    A.equal(w.q.alle().length, 0, "Kein neuer Artikeljob aus dem Feedstand");
    A.deepEqual(w.kanonisch.get(feedRow.id), kanonisch); A.deepEqual(w.forbidden, []);

    // Auch der beim Einreihen gesetzte Eingangsfehler loest sich ueber genau
    // diesen erledigten kanonischen Job auf — ohne Modell und ohne Feedstand.
    const diagnose = { id: "66666666-6666-4666-8666-666666666666", job_type: "document_understanding",
      payload: { dokumentIds: [feedRow.id], quellenstaende: { [feedRow.id]: feedStand },
        artikelFehler: "quellenstand-nicht-bestaetigt" } };
    const aufloesung = await P.HANDLER.document_understanding(diagnose, { ...w.deps,
      env: { ...env, HELMUT_VERSTEHEN_CAS: "on" } }, { auftragsDeadlineMs: now + 120000 });
    A.equal(aufloesung.ok, true); A.equal(aufloesung.grund, "kanonischer-stand-bestaetigt");
    A.equal(aufloesung.kanonischerJobId, dipJobId);
    A.equal(w.q.alle().length, 0); A.deepEqual(w.forbidden, []);

    // Ohne erledigten DIP-Job bleibt die Luecke sichtbar.
    w.deps.request = jobsStub(dipJob, () => []);
    await A.rejects(P.HANDLER.document_understanding(diagnose, { ...w.deps,
      env: { ...env, HELMUT_VERSTEHEN_CAS: "on" } }, { auftragsDeadlineMs: now + 120000 }),
    /artikel-eingangsfehler: quellenstand-nicht-bestaetigt/);
    const offen = await w.run();
    A.equal(offen.abrufErgebnis.art, "teilweise"); A.equal(offen.teilfehler, 1);
    A.equal(w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 1);

    // Jede belegte Abweichung sperrt die DIP-Dublette.
    for (const diff of [{ url: "https://example.invalid/drucksache.pdf" },
      { canonical_url: "https://example.invalid/" }, { published_at: null }, { summary: null },
      { source_id: "media" }, { source_type: "media" }, { source_name: "Anderer Herausgeber" },
      { raw: { ...kanonisch.raw, retrievalPathId: "rp-fremd" } }]) {
      w.kanonisch.set(feedRow.id, { ...kanonisch, ...diff });
      let e; try { await w.native([feedRow.id], { [feedRow.id]: feedStand }); } catch (x) { e = x; }
      A.equal(S.leseRohdokumentKonfliktBeleg(e)?.aussDublette, false);
    }
    w.kanonisch.set(feedRow.id, structuredClone(kanonisch));
    for (const diff of [{ source_type: "media" }, { source_name: "Ausschuss - amtlicher RSS" },
      { published_at: "2026-12-01T09:00:00Z" }, { summary: "Ein anderer Auszug." },
      { url: "https://example.invalid/anders" }]) {
      const variante = { ...feedRow, ...diff }, varianteStand = R.standHash(variante);
      w.archiv.set(key(variante), structuredClone(variante));
      let e; try { await w.native([feedRow.id], { [feedRow.id]: varianteStand }); } catch (x) { e = x; }
      A.equal(S.leseRohdokumentKonfliktBeleg(e)?.aussDublette, false);
    }
    // Der Feedstand selbst wird nie zum Modelltext.
    const feedJob = { ...P.einzelArtikelAuftrag({ id: feedRow.id, stand: feedStand }),
      id: "55555555-5555-4555-8555-555555555555" };
    await A.rejects(P.HANDLER.document_understanding(feedJob, {
      ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }
    }, { auftragsDeadlineMs: now + 120000 }), /quellenstand-metadatenabweichung/);
    A.deepEqual(w.forbidden, []);
  });
  await test("Timing-Race: offener kanonischer Analysejob vertagt die Quittung statt sie zu versiegeln", async () => {
    const w = welt({ gute: 0 });
    const kanonischItem = { ...w.items[0],
      url: "https://www.bundestag.de/presse/pressemitteilungen/ausschuss-bericht",
      sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:00:00Z" };
    const kanonisch = D.toRawDocumentRow(kanonischItem);
    const feedId = "bt-fach-wirtschaft-energie-rss";
    const feedItem = { ...kanonischItem, sourceId: feedId,
      sourceName: "Ausschuss fuer Wirtschaft und Energie — amtlicher RSS",
      sourceType: "committee", retrievalPathId: "rp-" + feedId, publishedAt: null };
    const feedRow = D.toRawDocumentRow(feedItem), feedStand = R.standHash(feedRow);
    w.items = [feedItem]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(feedRow.id, structuredClone(kanonisch));
    w.archiv.set(key(feedRow), structuredClone(feedRow));
    let konflikt;
    try { await w.native([feedRow.id], { [feedRow.id]: feedStand }); } catch (e) { konflikt = e; }
    const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
    A.equal(beleg.aussDublette, true);
    const kanonischerJob = P.einzelArtikelAuftrag({ id: feedRow.id, stand: beleg.kanonischerStand });
    const jobsStub = (erledigt, offen) => async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_jobs");
      if (url.searchParams.get("idempotency_key") !== "eq." + kanonischerJob.idempotencyKey) return [];
      const status = url.searchParams.get("status");
      if (status === "eq.erledigt") return erledigt;
      if (status === "in.(wartend,laeuft)") return offen;
      A.fail("unerwartete Statusabfrage: " + status);
    };
    const offenerJob = [{ id: "99999999-9999-4999-8999-999999999999", status: "laeuft" }];
    // Ein LAUFENDER kanonischer Job vertagt den Abruf nie (09.12.2026): die Quittung
    // entsteht sofort und bindet den bestehenden Auftrag (kein Fehlerartefakt).
    w.deps.request = jobsStub([], offenerJob);
    const gebunden = await w.run();
    A.equal(gebunden.ok, true); A.equal(gebunden.zurueckgestellt, undefined);
    A.equal(gebunden.abrufErgebnis.art, "rohfassungen"); A.equal(gebunden.teilfehler, undefined);
    A.deepEqual(gebunden.abrufErgebnis.analyse, [{ rohId: feedRow.id, stand: beleg.kanonischerStand,
      jobId: offenerJob[0].id }]);
    A.equal(w.q.alle().length, 0, "kein Fehler- und kein Artikeljob");
    A.deepEqual(w.kanonisch.get(feedRow.id), kanonisch);
    // Der naechste Versuch findet den nun erledigten Job und bindet ihn sauber.
    w.deps.request = jobsStub([{ id: "11111111-1111-4111-8111-111111111111", job_type: "document_understanding",
      tenant_id: null, status: "erledigt", idempotency_key: kanonischerJob.idempotencyKey,
      finished_at: new Date(now - 60000).toISOString(), payload: structuredClone(kanonischerJob.payload) }], []);
    const fertig = await w.run();
    A.equal(fertig.ok, true); A.equal(fertig.abrufErgebnis.art, "rohfassungen"); A.equal(fertig.teilfehler, undefined);
    A.deepEqual(fertig.abrufErgebnis.analyse, [{ rohId: feedRow.id, stand: beleg.kanonischerStand,
      jobId: "11111111-1111-4111-8111-111111111111" }]);
    A.equal(w.q.alle().length, 0);
    // Ohne erledigten UND ohne offenen Job bleibt die Luecke ehrlich sichtbar (kein Endlosvertagen).
    w.deps.request = jobsStub([], []);
    const offen = await w.run();
    A.equal(offen.abrufErgebnis.art, "teilweise"); A.equal(offen.teilfehler, 1);
    A.equal(w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 1);
    A.deepEqual(w.forbidden, []);
  });
  await test("Offener Artikelauftrag vertagt den Feed nur bis zur Quellenfrist, danach ehrliche Quittung", async () => {
    // Befund 08.12.2026: Vier Pflicht-Feeds wurden von seit 01.12. offenen
    // Artikelkontexten in einer Stundenschleife hinter jede Frist geschoben
    // (`due_at` 14:00 UTC) und hatten am Morgen gar keine Quittung.
    const w = welt({ gute: 0 });
    const kanonischItem = { ...w.items[0],
      url: "https://www.bundestag.de/presse/pressemitteilungen/ausschuss-bericht",
      sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:00:00Z" };
    const kanonisch = D.toRawDocumentRow(kanonischItem);
    const feedItem = { ...kanonischItem, sourceId: "bt-fach-gesundheit-rss",
      sourceName: "Ausschuss fuer Gesundheit — amtlicher RSS",
      sourceType: "committee", retrievalPathId: "rp-bt-fach-gesundheit-rss", publishedAt: null };
    const feedRow = D.toRawDocumentRow(feedItem);
    w.items = [feedItem]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(feedRow.id, structuredClone(kanonisch));
    w.archiv.set(key(feedRow), structuredClone(feedRow));
    let konflikt;
    try { await w.native([feedRow.id], { [feedRow.id]: R.standHash(feedRow) }); } catch (e) { konflikt = e; }
    const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
    A.equal(beleg.aussDublette, true);
    const kanonischerJob = P.einzelArtikelAuftrag({ id: feedRow.id, stand: beleg.kanonischerStand });
    const jobsStub = offen => async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_jobs");
      if (url.searchParams.get("idempotency_key") !== "eq." + kanonischerJob.idempotencyKey) return [];
      const status = url.searchParams.get("status");
      if (status === "eq.erledigt") return [];
      if (status === "in.(wartend,laeuft)") return offen;
      A.fail("unerwartete Statusabfrage: " + status);
    };
    // Ein seit Tagen geparkter Artikelkontext, kein laufender Lauf.
    const geparkt = [{ id: "77777777-7777-4777-8777-777777777777", status: "wartend",
      last_error: "zurueckgestellt: verstehen-uebersprungen: artikelkontext-offen: originalinhalt-fehlt" }];
    w.deps.request = jobsStub(geparkt);
    // Ein haengender Artikelkontext vertagt den Feed weder vor noch nach der Frist
    // (09.12.2026): Quittung sofort, der Artikel bleibt in der Warteschlange sichtbar.
    for (const frist of [now + 45 * 60000, now - 15 * 60000]) {
      w.source.payload.faelligkeit = { frist: new Date(frist).toISOString() };
      const lauf = await w.run();
      A.equal(lauf.zurueckgestellt, undefined, "kein Vertagen, auch nicht vor der Frist");
      A.equal(lauf.ok, true);
      A.equal(lauf.abrufErgebnis.art, "rohfassungen");
      A.equal(lauf.teilfehler, undefined);
      A.equal(lauf.kanonischHaengend, 1);
      A.deepEqual(lauf.abrufErgebnis.analyse, []);
    }
    A.equal(w.q.alle().length, 0, "kein Fehler- und kein Artikeljob");
    A.deepEqual(w.forbidden, []);
  });
  await test("Regel A: archivierte Fassung wird als normaler Verstehensauftrag eingereiht statt als Diagnose", async () => {
    const w = welt({ konflikte: 0, zeitlich: 1, gute: 0 }); const r = await w.run();
    A.equal(r.ok, true); A.equal(r.verstehenNeu, 1);
    A.equal(w.diagnosen().length, 0); A.equal(w.q.alle().length, 1);
    A.equal(w.q.alle()[0].payload.artikelFehler, undefined);
    A.equal(w.q.alle()[0].payload.dokumentIds[0], D.toRawDocumentRow(w.items[0]).id);
    A.deepEqual(w.forbidden, []);
  });
  await test("Der Verstehensworker übernimmt eine belegte Archivfassung nur ohne belegten Vorsprung der Kanon-Zeile", async () => {
    const w = welt({ konflikte: 0, zeitlich: 1, gute: 0 });
    await w.run();
    const job = w.q.alle()[0], row = D.toRawDocumentRow(w.items[0]);
    let klassenpruefungen = 0;
    const verstehen = (deps = {}) => P.HANDLER.document_understanding(job, {
      ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" },
      klassen: { belege: async klasse => {
        A.equal(klasse, "verstehen");
        klassenpruefungen++;
        return { erlaubt: false };
      } },
      ...deps
    }, { auftragsDeadlineMs: now + 120000 });
    A.equal((await verstehen()).grund, "klassengrenze-belegt: verstehen");

    const canonical = w.kanonisch.get(row.id);
    // NEUERE FASSUNG GEWINNT: eine abweichende Kanon-Zeile mit AELTEREM Datum
    // sperrt die gebundene, spaetere Archivfassung nicht (Betreiberentscheidung
    // 01.12.2026, Production 05.12.2026).
    w.kanonisch.set(row.id, { ...canonical, title: "Anderer Artikel" });
    A.equal((await verstehen()).grund, "klassengrenze-belegt: verstehen");
    // Ohne belegten Vorsprung bleibt die inhaltliche Abweichung gesperrt.
    w.kanonisch.set(row.id, { ...canonical, title: "Anderer Artikel",
      published_at: row.published_at });
    await A.rejects(verstehen(), /quellenstand-metadatenabweichung/);
    w.kanonisch.set(row.id, canonical);

    w.archiv.delete(key(row));
    await A.rejects(verstehen(), /quellenstand-nicht-verfuegbar/);
    A.equal(klassenpruefungen, 2);
    A.deepEqual(w.forbidden, []);
  });
  await test("Fehlende Canonical Lesung Archivbindung oder gefaelschter Konflikt bleiben UNKNOWN", async () => {
    for (const art of ["missing", "read", "archive", "hash", "duplicate", "columns", "title-null", "title-empty", "date", "fake", "fake-persist"]) {
      const w = welt(), row = D.toRawDocumentRow(w.items[0]), native = w.native, lesen = w.readerDeps.ladeAktuell;
      if (art === "missing") w.kanonisch.delete(row.id);
      if (art === "read") w.readerDeps.ladeAktuell = ids => ids.includes(row.id) ? Promise.reject(Error("Unbekannte Lesung")) : lesen(ids);
      if (art === "archive" || art === "hash") {
        const request = w.readerDeps.request;
        w.readerDeps.request = async (...args) => {
          const rows = await request(...args);
          if (rows[0]?.data?.dokument?.id === row.id) {
            if (art === "archive") return [];
            rows[0].data.dokument.summary = "Anderer nicht bestaetigter Originaltext.";
          }
          return rows;
        };
      }
      if (art === "duplicate") w.readerDeps.ladeAktuell = async ids => {
        const rows = await lesen(ids); return ids.includes(row.id) ? [...rows, structuredClone(rows[0])] : rows;
      };
      if (art === "columns") delete w.kanonisch.get(row.id).title;
      if (art === "title-null") w.kanonisch.get(row.id).title = null;
      if (art === "title-empty") w.kanonisch.get(row.id).title = " ";
      if (art === "date") w.kanonisch.get(row.id).published_at = "kaputt";
      if (art === "fake") w.deps.ladeRohdokumentStaende = (ids, hashes) => {
        if (!ids.includes(row.id)) return native(ids, hashes);
        const error = Error("quellenstand-metadatenabweichung");
        Object.defineProperty(error, "quellenstandKonflikt", { value: { id: row.id, stand: R.standHash(row), dokument: row } });
        throw error;
      };
      // Der fruehere "text"-Fall (anderer persistierter Volltext fuer dieselbe ID) ist
      // unter der Verfeinerung keine UNKNOWN-Sperre mehr: eine inhaltliche Abweichung
      // wird ehrlich terminal quellenstand-nicht-bestaetigt (siehe eigener Test oben).
      if (art === "fake-persist") {
        const persist = w.deps.persistRohdokumente;
        w.deps.persistRohdokumente = async inputs => {
          const p = await persist(inputs);
          p.bestaetigteIds = p.bestaetigteIds.filter(id => id !== row.id);
          p.quellenversionen = p.quellenversionen.filter(v => v.id !== row.id);
          delete p.quellenstaende[row.id];
          p.artikelFehler = [{ id: row.id, stand: R.standHash(row), grund: "quellenstand-versionskonflikt" }];
          return p;
        };
      }
      await A.rejects(w.run(), /verstehen-nicht-eingereiht/);
      A.equal(w.diagnosen().length, 0); A.equal(w.q.alle().filter(j => !j.payload.artikelFehler).length, 1);
      A.deepEqual(w.forbidden, []);
    }
  });
  await test("Bestaetigter Konflikt verdeckt keinen zusaetzlichen unbekannten Speicherzustand", async () => {
    const w = welt({ konflikte: 0, zeitlich: 2 }), fehlend = D.toRawDocumentRow(w.items[1]); w.kanonisch.delete(fehlend.id);
    await A.rejects(w.run(), /verstehen-nicht-eingereiht/);
    A.equal(w.diagnosen().length, 0);
    A.equal(w.q.alle().filter(j => !j.payload.artikelFehler).length, 2);
  });
  await test("Brauchbare Version derselben ID wird verstanden, inkompatible Nebenvariante bleibt terminal", async () => {
    const w = welt({ konflikte: 0, gute: 1 }), row = D.toRawDocumentRow(w.items[0]);
    w.items.push({ ...w.items[0], title: "Aeltere synthetische Nebenvariante", publishedAt: "2026-11-12T10:00:00Z" });
    const r = await w.run();
    A.equal(r.teilfehler, 1); A.equal(w.diagnosen().length, 0);
    const gute = w.q.alle().filter(j => !j.payload.artikelFehler);
    A.equal(gute.length, 1);
    A.equal(gute[0].payload.quellenstaende[row.id], R.standHash(row));
    A.equal(w.q.alle().filter(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt").length, 1);
  });
  // Regression (05.12.2026): Die Altform-Abfrage in `ladeRohdokumentRaw` lief in
  // Production ueber `id=eq."<wert>"`. PostgREST wertet das als Literal INKLUSIVE
  // der Quotes und liefert `[]`; dadurch blieb `kanonischerStandAlt` null und
  // belegte Dubletten galten faelschlich als `kein-beleg`. Dieser Fall nutzt KEINEN
  // `ladeRoh`-Mock und erzwingt die bewaehrte Listenform `id=in.(...)`.
  await test("Altform-Ausschussbeleg laedt ueber id=in.(...) statt eq.-Quoting", async () => {
    const w = welt({ gute: 0 });
    const pdf = "https://dserver.bundestag.de/btd/21/095/2109519.pdf";
    const kanonischItem = { ...w.items[0],
      title: "Drucksache 21/9519: Synthetischer Entwurf zur inneren Sicherheit",
      url: pdf, sourceId: "dip", sourceName: "DIP Bundestag", sourceType: "bundestag",
      linkType: "direct", retrievalPathId: "rp-dip", publishedAt: "2026-12-01T09:00:00Z",
      content: "Der Entwurf regelt die Zusammenarbeit der Sicherheitsbehoerden und wird zur Beratung an die zustaendigen Ausschuesse ueberwiesen. " +
        "Die Sachverstaendigenanhoerung soll die praktischen Folgen fuer die Laender und Kommunen klaeren. " +
        "Stellungnahmen der beteiligten Verbaende werden im weiteren Verfahren beruecksichtigt." };
    const kanonisch = D.toRawDocumentRow(kanonischItem);
    const feedId = "bt-fach-inneres-heimat-rss";
    const feedItem = { ...kanonischItem, title: "Synthetischer Feedtitel Inneres", sourceId: feedId,
      sourceName: "Ausschuss fuer Inneres und Heimat — amtlicher RSS", sourceType: "committee",
      retrievalPathId: "rp-" + feedId, publishedAt: null, content: undefined };
    const feedRow = D.toRawDocumentRow(feedItem), feedStand = R.standHash(feedRow);
    A.equal(feedRow.id, kanonisch.id);
    const archiv = new Map([[key(feedRow), structuredClone(feedRow)]]);
    const gesehen = [];
    // Bewusst ohne `ladeRoh`: der echte `ladeRohdokumentRaw`-Pfad muss greifen.
    const readerDeps = {
      ladeAktuell: async ids => ids.includes(kanonisch.id) ? [structuredClone(kanonisch)] : [],
      request: async endpoint => {
        const url = new URL(endpoint, "https://local.invalid");
        if (url.pathname === "/rest/v1/helmut_store") {
          A.equal(url.searchParams.get("select"), "id,data,updated_at");
          const idParam = url.searchParams.get("id").slice(3),
            match = /-rohstand-([a-f0-9]{64})-([a-f0-9]{64})$/.exec(idParam);
          A(match, "Nur exakte Artikelversionen lesen");
          const row = archiv.get("rd-" + match[1] + ":" + match[2]);
          return row ? [{ id: idParam, data: { version: 1, quellenHash: match[2], dokument: structuredClone(row) } }] : [];
        }
        if (url.pathname === "/rest/v1/raw_documents") {
          A.equal(url.searchParams.get("select"), "id,raw");
          const filter = url.searchParams.get("id");
          gesehen.push(filter);
          A(filter.startsWith("in.("), "Altform-Abfrage MUSS die Listenform id=in.(...) nutzen");
          A(!filter.startsWith("eq."), "eq.-Quoting liefert in PostgREST immer []");
          A.equal(filter, 'in.("' + kanonisch.id + '")');
          return [{ id: kanonisch.id, raw: structuredClone(kanonisch.raw) }];
        }
        throw Error("unerwarteter Pfad: " + url.pathname + url.search);
      }
    };
    let konflikt;
    try { await S.ladeRohdokumentStaende([feedRow.id], { [feedRow.id]: feedStand }, readerDeps); } catch (e) { konflikt = e; }
    A.equal(konflikt?.message, "quellenstand-metadatenabweichung");
    const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
    A.equal(beleg.aussDublette, true);
    A.equal(beleg.kanonischerStand, R.standHash(kanonisch));
    A.equal(beleg.kanonischerStandAlt, R.standHashMitRaw(kanonisch), "Altform-Stand aus id=in.(...)-Abfrage");
    A.equal(gesehen.length, 1, "Genau eine Listenabfrage, keine eq.-Abfrage");
    A.deepEqual(w.forbidden, []);

    // End-to-End: der beim Einreihen gesetzte Eingangsfehler loest sich ueber den
    // erledigten Altform-Job auf, ohne Modell und ohne eq.-Abfrage.
    const altJob = P.einzelArtikelAuftrag({ id: feedRow.id, stand: beleg.kanonischerStandAlt });
    const altJobId = "55555555-5555-4555-8555-555555555555";
    const jobsStub = async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_jobs");
      const status = url.searchParams.get("status");
      if (url.searchParams.get("idempotency_key") !== "eq." + altJob.idempotencyKey) return [];
      return status === "eq.erledigt" ? [{ id: altJobId, job_type: "document_understanding", tenant_id: null,
        status: "erledigt", idempotency_key: altJob.idempotencyKey,
        finished_at: new Date(now - 60000).toISOString(), payload: structuredClone(altJob.payload) }] : [];
    };
    const diagnose = { id: "77777777-7777-4777-8777-777777777777", job_type: "document_understanding",
      payload: { dokumentIds: [feedRow.id], quellenstaende: { [feedRow.id]: feedStand },
        artikelFehler: "quellenstand-nicht-bestaetigt" } };
    const aufloesung = await P.HANDLER.document_understanding(diagnose, { ...w.deps, request: jobsStub,
      ladeRohdokumentStaende: (ids, hashes) => S.ladeRohdokumentStaende(ids, hashes, readerDeps),
      env: { ...env, HELMUT_VERSTEHEN_CAS: "on" } }, { auftragsDeadlineMs: now + 120000 });
    A.equal(aufloesung.ok, true); A.equal(aufloesung.grund, "kanonischer-stand-bestaetigt");
    A.equal(aufloesung.kanonischerJobId, altJobId);
    A.equal(aufloesung.kanonischerStand, beleg.kanonischerStandAlt);
    A.deepEqual(w.forbidden, []);
  });
  // Regel A (24.11.2026) hat den Diagnose-Auftrag `quellenstand-versionskonflikt`
  // ersetzt: die archivierte Fassung wird verstanden statt als Eingangsfehler
  // verworfen. Die früheren Diagnose-Pfade (ACK-Robustheit, getrennte Konfliktstände,
  // Wiederbeobachtungsfenster der Diagnose) entfallen damit.
  await test("Offener Artikel-Abschluss vertagt den Feed nur bis vor die Quellenfrist", async () => {
    // Befund 08.12.2026: vier Pflicht-Feeds wurden durch die volle Budgetwartezeit
    // (1 h) hinter den Redaktionsschluss (05:45 UTC) geschoben. Vor der Frist muss
    // die Wartezeit auf die halbe Restzeit begrenzt werden (nicht unter die kurze
    // Vorbedingungswarte, nicht ueber die Budgetwarte).
    const frist = "2026-12-08T05:45:00Z";
    const fristMs = Date.parse(frist);
    const erwartet = restMs => Math.min(P.BUDGET_WARTE_MS,
      Math.max(P.VORBEDINGUNG_WARTE_MS, Math.floor(restMs / 2)));
    // Weit vor der Frist (4 h): die volle Budgetwartezeit bleibt.
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelabschluss-noch-offen",
      frist, fristMs - 4 * 3600 * 1000), P.BUDGET_WARTE_MS);
    // Zehn Minuten vor dem Schluss: hoechstens die halbe Restzeit.
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelabschluss-noch-offen",
      frist, fristMs - 10 * 60 * 1000), erwartet(10 * 60 * 1000));
    // Eine Minute vor dem Schluss: die kurze Vorbedingungswarte als Untergrenze.
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelabschluss-noch-offen",
      frist, fristMs - 60 * 1000), erwartet(60 * 1000));
    // Nach der Frist oder bei anderem Grund/Typ: kein Eingriff (bisheriges Verhalten).
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelabschluss-noch-offen",
      frist, fristMs + 5 * 60 * 1000), null);
    A.equal(P.quellenAbschlussWarteMs("document_understanding", "artikelabschluss-noch-offen",
      frist, fristMs - 10 * 60 * 1000), null);
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "anbietergrenze", frist, fristMs - 10 * 60 * 1000), null);
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelabschluss-noch-offen",
      undefined, fristMs - 10 * 60 * 1000), null);
    // 08.12.2026: derselbe Zeitbezug gilt fuer den offenen Artikelkontext. Der
    // Bundestagsabruf wurde ab 00:01 UTC stuendlich zurueckgestellt und schloss
    // erst 08:45 UTC ab (Morgenfenster 06:30 UTC).
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelkontext-offen: originalinhalt-fehlt",
      frist, fristMs - 10 * 60 * 1000), erwartet(10 * 60 * 1000));
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelkontext-offen: befund-ohne-grund",
      frist, fristMs - 60 * 1000), erwartet(60 * 1000));
    // Andere Artikelgruende (eigenes Zeitbudget) bleiben beim alten Verhalten.
    A.equal(P.quellenAbschlussWarteMs("source_fetch", "artikelkontext-zeitbudget",
      frist, fristMs - 10 * 60 * 1000), null);
  });
  // Regression 08.12.2026: `getRawDocumentsByIds` projiziert nur Einzelfelder
  // aus `raw` und liefert `raw` selbst nicht mit. Wurde der kanonische Stand aus
  // dieser Projektion gebildet, traf er den archivierten Stand und den
  // erledigten Analysejob NIE (`quellenstand-nicht-bestaetigt`, drei Pflichtfeeds).
  await test("Kanonischer DIP-Stand wird auch ohne raw-Projektion aus dem Bestand gebildet", async () => {
    const w = welt({ gute: 0 });
    const pdf = "https://dserver.bundestag.de/btd/21/095/2109538.pdf";
    const kanonischItem = { ...w.items[0],
      title: "Drucksache 21/9538: Synthetischer Bericht zur Bewegungsfoerderung",
      url: pdf, sourceId: "dip", sourceName: "DIP Bundestag", sourceType: "bundestag",
      linkType: null, retrievalPathId: "rp-dip", publishedAt: "2026-12-02T00:00:00Z",
      content: "Der Bericht beschreibt Massnahmen zur Bewegungsfoerderung von Kindern und Jugendlichen. "
        + "Er nennt Ziele, Beteiligte und den Stand der Umsetzung in den Laendern. "
        + "Empfehlungen und offene Punkte werden getrennt dargestellt." };
    const kanonisch = D.toRawDocumentRow(kanonischItem);
    // Production traegt die amtlichen DIP-Quellfelder IM raw; `standHash` bindet
    // genau diese inhaltlichen Felder. Ohne sie waere die Projektion hashgleich.
    kanonisch.raw = { ...kanonisch.raw,
      helmutDipQuellfelder: { originaltitel: kanonisch.title, bindung: { titel: kanonisch.title } } };
    const feedId = "bt-fach-gesundheit-rss";
    const feedItem = { ...kanonischItem, title: "Ausschussbericht zur Bewegungsfoerderung",
      sourceId: feedId, sourceName: "Ausschuss fuer Gesundheit — amtlicher RSS", sourceType: "committee",
      linkType: "direct", retrievalPathId: "rp-" + feedId, publishedAt: null, content: undefined };
    const feedRow = D.toRawDocumentRow(feedItem), feedStand = R.standHash(feedRow);
    A.equal(feedRow.id, kanonisch.id);
    // Production-Projektion ohne `raw`, aber mit dem projizierten Abrufpfad
    // (`quellenbindung: true` in `getRawDocumentsByIds`).
    const projiziert = { ...structuredClone(kanonisch), quellenabrufpfad: kanonisch.raw.retrievalPathId };
    delete projiziert.raw;
    const archiv = new Map([[key(feedRow), structuredClone(feedRow)],
      [key(kanonisch), structuredClone(kanonisch)]]);
    const readerDeps = {
      ladeAktuell: async ids => ids.includes(kanonisch.id) ? [structuredClone(projiziert)] : [],
      request: async endpoint => {
        const url = new URL(endpoint, "https://local.invalid");
        if (url.pathname === "/rest/v1/helmut_store") {
          const idParam = url.searchParams.get("id").slice(3),
            match = /-rohstand-([a-f0-9]{64})-([a-f0-9]{64})$/.exec(idParam);
          A(match, "Nur exakte Artikelversionen lesen");
          const row = archiv.get("rd-" + match[1] + ":" + match[2]);
          return row ? [{ id: idParam, data: { version: 1, quellenHash: match[2], dokument: structuredClone(row) } }] : [];
        }
        if (url.pathname === "/rest/v1/raw_documents") {
          A.equal(url.searchParams.get("select"), "id,raw");
          A(url.searchParams.get("id").startsWith("in.("), "Listenform erwarten");
          return [{ id: kanonisch.id, raw: structuredClone(kanonisch.raw) }];
        }
        throw Error("unerwarteter Pfad: " + url.pathname);
      }
    };
    let konflikt;
    try { await S.ladeRohdokumentStaende([feedRow.id], { [feedRow.id]: feedStand }, readerDeps); } catch (e) { konflikt = e; }
    A.equal(konflikt?.message, "quellenstand-metadatenabweichung");
    const beleg = S.leseRohdokumentKonfliktBeleg(konflikt);
    A.equal(beleg.aussDublette, true);
    A.notEqual(R.standHash(projiziert), R.standHash(kanonisch), "Projektion ohne raw ist nachweislich ein anderer Stand");
    A.equal(beleg.kanonischerStand, R.standHash(kanonisch), "kanonischer Stand aus dem vollstaendigen raw");
    A.equal(beleg.kanonischerStandAlt, R.standHashMitRaw(kanonisch));
    // Der so gebildete Stand ist gegen das Archiv bestaetigbar (fail-closed bleibt).
    const gelesen = await S.ladeRohdokumentStaende([kanonisch.id],
      { [kanonisch.id]: beleg.kanonischerStand }, readerDeps);
    A.equal(gelesen.length, 1);
    A.equal(gelesen[0].id, kanonisch.id);
  });
  await test("HIB-Trennzeichen im amtlichen RSS bindet den erledigten Originalauftrag", async () => {
    const w = welt({ gute: 0 });
    const feedId = "bt-fach-landwirtschaft-ernaehrung-heimat-rss";
    const original = { ...w.items[0], title: "Beratung zur Wiederherstellungs\u00adverordnung",
      url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234", sourceId: "bundestag",
      sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:00:00Z" };
    const rss = { ...original, title: original.title.replace("\u00ad", "&shy;"),
      sourceId: feedId, sourceName: "Ausschuss für Landwirtschaft, Ernährung und Heimat — amtlicher RSS",
      sourceType: "committee", retrievalPathId: "rp-" + feedId, publishedAt: null };
    const row = D.toRawDocumentRow(original), fundstelle = D.toRawDocumentRow(rss);
    const stand = R.standHash(row);
    const job = P.einzelArtikelAuftrag({ id: row.id, stand });
    const jobId = "11111111-1111-4111-8111-111111111111";
    w.items = [rss]; w.kanonisch.clear(); w.archiv.clear();
    w.kanonisch.set(row.id, row);
    w.archiv.set(key(fundstelle), fundstelle);
    w.deps.request = async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_jobs");
      if (url.searchParams.get("idempotency_key") !== "eq." + job.idempotencyKey
        || url.searchParams.get("status") !== "eq.erledigt") return [];
      return [{ id: jobId, job_type: "document_understanding", tenant_id: null, status: "erledigt",
        idempotency_key: job.idempotencyKey, finished_at: new Date(now - 60000).toISOString(), payload: job.payload }];
    };
    const result = await w.run();
    A.equal(result.abrufErgebnis.art, "rohfassungen");
    A.deepEqual(result.abrufErgebnis.analyse, [{ rohId: row.id, stand, jobId }]);
    A.equal(w.q.alle().length, 0);
    A.deepEqual(w.forbidden, []);
    w.archiv.set(key(row), row);
    w.deps.request = async () => [];
    const enqueue = w.deps.enqueue;
    for (const scheitert of [
      () => ({ verfuegbar: false, grund: "synthetischer Queue-Fehler" }),
      () => { throw Error("synthetische fehlende Schreibbestätigung"); }
    ]) {
      w.deps.enqueue = async auftrag => auftrag.payload.artikelFehler ? enqueue(auftrag) : scheitert();
      await A.rejects(w.run(), /verstehen-nicht-eingereiht/);
      A.equal(w.q.alle().length, 0, "Temporärer Queue-Fehler erzeugt keinen dauerhaften Artikelfehler");
    }
    w.deps.enqueue = enqueue;
    const wiederaufnahme = await w.run();
    A.equal(wiederaufnahme.abrufErgebnis.art, "rohfassungen");
    const [analyse] = w.q.alle();
    A.equal(w.q.alle().length, 1);
    A.deepEqual(analyse.payload.quellenstaende, { [row.id]: stand });
    A.deepEqual(wiederaufnahme.abrufErgebnis.analyse, [{ rohId: row.id, stand, jobId: analyse.id }]);
    await w.run();
    A.equal(w.q.alle().length, 1);
  });
  await test("Wiederbeobachtete undatierte amtliche Fassungen behalten die belegte Ersterfassung", async () => {
    const quelle = require("../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen").ZUSAETZLICHE_QUELLEN
      .find(q => q.id === "bt-fach-arbeit-soziales-rss");
    const w = welt({ konflikte: 0, gute: 3 });
    w.source.payload.quelle = { id: quelle.id, url: quelle.url, crawlMethod: "rss" };
    w.items = w.items.map(i => ({ ...i, publishedAt: null, retrievedAt: new Date(now - 1000).toISOString(),
      sourceId: quelle.id, sourceName: quelle.name, sourceType: "committee" }));
    const rows = w.items.map(D.toRawDocumentRow);
    const erstgesehen = ["2026-10-25T10:00:00Z", "2026-11-02T10:00:00Z", rows[2].retrieved_at];
    w.archiv.clear();
    for (const [i, row] of rows.entries()) {
      const gespeichert = { ...row, retrieved_at: erstgesehen[i] };
      w.kanonisch.set(row.id, gespeichert);
      w.archiv.set(key(row), gespeichert);
    }
    // Ein bestehender unveränderlicher Stand behält seine erste Abrufzeit.
    w.deps.persistRohdokumente = async () => ({ ok: true, neuIds: [], bestaetigteIds: rows.map(r => r.id),
      quellenstaende: Object.fromEntries(rows.map(r => [r.id, R.standHash(r)])),
      quellenversionen: rows.map(r => ({ id: r.id, stand: R.standHash(r) })), fundstellenBestaetigt: true });
    for (const konfiguriert of ["30", "3"]) {
      w.deps.env = { ...w.deps.env, HELMUT_BRIEFING_RELEVANZ_TAGE: konfiguriert };
      w.calls.length = 0;
      const r = await w.run();
      A.equal(r.ok, true);
      A.equal(r.bestaetigtOhneTagesauftrag, 1);
      A.deepEqual(w.calls.map(j => j.payload.dokumentIds[0]).sort(), rows.slice(1).map(r => r.id).sort());
      A(w.calls.every(j => j.priority === 50 && !j.payload.artikelFehler));
    }

    w.archiv.delete(key(rows[0]));
    await A.rejects(w.run(), /tageskandidat-version-nicht-pruefbar/);
    w.archiv.set(key(rows[0]), { ...rows[0], retrieved_at: new Date(now + 1000).toISOString() });
    await A.rejects(w.run(), /tageskandidat-version-fehlt/);

    w.archiv.set(key(rows[0]), { ...rows[0], retrieved_at: erstgesehen[0] });
    const neuerKandidat = { ...w.items[0],
      content: "Der Ausschuss prüfte im neuen Stand eine weitere Vorlage zur Finanzierung und befragte Fachleute zu den Haushaltsfolgen." };
    const weitererStand = D.toRawDocumentRow(neuerKandidat);
    A.equal(weitererStand.id, rows[0].id);
    A.notEqual(key(weitererStand), key(rows[0]));
    w.items.push(neuerKandidat);
    rows.push(weitererStand);
    w.archiv.set(key(weitererStand), { ...weitererStand, retrieved_at: new Date(now + 1000).toISOString() });
    await A.rejects(w.run(), /tageskandidat-version-fehlt/);
  });
  await test("Undatierter Ausschuss-Feed macht nachweislich alte amtliche Originale nicht wieder aktuell", async () => {
    const w = welt({ gute: 0 });
    const feedId = "bt-fach-europaeische-union-rss";
    const original = { ...item(0), title: "Beleg einer früheren Ausschussberatung",
      url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234", sourceId: "bundestag",
      sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-10-25T10:00:00Z" };
    const row = D.toRawDocumentRow(original);
    const feed = { ...original, sourceId: feedId, sourceName: "Ausschuss — amtlicher RSS", sourceType: "committee",
      retrievalPathId: "rp-" + feedId, publishedAt: null };
    w.source.payload.quelle = { id: feedId };
    w.items = [feed]; w.kanonisch.set(row.id, row); w.archiv.set(key(row), row);
    const abruf = await w.run();
    A.equal(abruf.abrufErgebnis.art, "rohfassungen");
    A.deepEqual(abruf.abrufErgebnis.rohIds, [row.id]);
    A.deepEqual(abruf.abrufErgebnis.analyse, []);
    A.deepEqual(w.calls, []);
    w.archiv.delete(key(row));
    A.equal((await w.run()).abrufErgebnis.art, "teilweise", "Ohne bestätigten Archivstand bleibt die Lücke bestehen");
    w.archiv.set(key(row), row);
    w.calls.length = 0;
    // Ein abweichender Text bleibt eine eigene, unbestätigte Fassung.
    w.archiv.delete(key(D.toRawDocumentRow(feed)));
    w.items = [{ ...feed, title: "Andere Ausschussberatung", content: "Der Ausschuss hat später andere Sachverhalte beraten." }];
    const anders = await w.run();
    A.equal(anders.abrufErgebnis.art, "teilweise");
    A(w.calls.every(j => j.payload.artikelFehler === "quellenstand-nicht-bestaetigt"));

    const suchstand = D.toRawDocumentRow({ ...original, sourceId: "general-hib", sourceType: "bundestag",
      sourceName: "Deutscher Bundestag", retrievalPathId: "rp-general-hib", title: original.title + " - Deutscher Bundestag",
      content: undefined });
    w.calls.length = 0; w.kanonisch.set(row.id, suchstand); w.archiv.clear();
    w.archiv.set(key(suchstand), suchstand);
    w.items = [feed];
    const hibKonflikt = await w.run();
    A.equal(hibKonflikt.abrufErgebnis.art, "teilweise", "Alter Suchstand ohne Text bestätigt keinen belegpflichtigen neu gelieferten Auszug");
    A.deepEqual(hibKonflikt.abrufErgebnis.analyse, []);
    A.equal(w.calls.length, 1);
    A.equal(w.calls[0].payload.artikelFehler, "quellenstand-nicht-bestaetigt");

    // Derselbe Artikeltext ist schon jenseits der Tagesgrenze im Archiv
    // bestätigt. Eine jüngere Ablage desselben Auszugs genügt dafür nicht.
    const feedSchluessel = key(D.toRawDocumentRow(feed));
    for (const [zeit, art, anzahl] of [
      ["2026-10-30T04:59:59Z", "rohfassungen", 0],
      ["2026-10-31T05:00:00Z", "teilweise", 1],
      ["2026-11-13T04:59:59Z", "teilweise", 1]
    ]) {
      w.archivZeiten = new Map([[feedSchluessel, zeit]]);
      w.calls.length = 0;
      const r = await w.run();
      A.equal(r.abrufErgebnis.art, art);
      A.equal(w.calls.length, anzahl);
      A.deepEqual(r.abrufErgebnis.analyse, []);
      if (!anzahl) A.equal(r.bestaetigtOhneTagesauftrag, 1);
    }
    w.archivZeiten.clear();

    // Ein früherer Hauptfeedabruf hat den datierten Originaltext bereits
    // archiviert. Kanonisch steht weiterhin die textlose Suchprojektion.
    const amtlicherArchivstand = { ...row, published_at: "2026-10-25T09:53:00Z" };
    let datierteOriginale = [amtlicherArchivstand];
    w.deps.leseEindeutigeBundestagFassung = R.erzeuge({ storeId: "lokal_archiv", request: async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_store");
      A.equal(url.searchParams.get("id"), `like.lokal\\_archiv-rohstand-${row.id.slice(3)}-*`);
      A.equal(url.searchParams.get("data->dokument->>source_id"), "eq.bundestag");
      A.equal(url.searchParams.get("limit"), "5");
      return datierteOriginale.map(dokument => {
        const quellenHash = R.standHash(dokument);
        return { id: `lokal_archiv-rohstand-${row.id.slice(3)}-${quellenHash}`, data: { version: 1, quellenHash, dokument } };
      });
    } }).leseEindeutigeBundestagFassung;
    w.calls.length = 0;
    const archivErsatz = await w.run();
    A.equal(archivErsatz.abrufErgebnis.art, "rohfassungen");
    A.deepEqual(archivErsatz.abrufErgebnis.analyse, []);
    A.deepEqual(w.calls, []);

    for (const original of [
      [{ ...amtlicherArchivstand, summary: "Ein abweichender amtlicher Auszug" }],
      [amtlicherArchivstand, { ...amtlicherArchivstand, published_at: "2026-11-13T10:00:00Z" }]
    ]) {
      datierteOriginale = original; w.calls.length = 0;
      const ungeklaert = await w.run();
      A.equal(ungeklaert.abrufErgebnis.art, "teilweise");
      A.deepEqual(ungeklaert.abrufErgebnis.analyse, []);
      A.equal(w.calls.length, 1);
      A.equal(w.calls[0].payload.artikelFehler, "quellenstand-nicht-bestaetigt");
    }
  });
  for (const [sourceId, sourceType, sourceName] of [
    ["process-gesetzentwurf-arbeit-soziales", "ministry", "bundesregierung.de"],
    ["general-bundeskabinett", "ministry", "bundesregierung.de"],
    ["committee-digitales", "committee", "Bundesregierung"]
  ]) await test(`Bundesregierung: Original-RSS-Stand nach textlosem Suchfund ${sourceId}`, async () => {
    const w = welt({ konflikte: 0, gute: 0 });
    const original = { ...item(0), title: "Vermittlung in Arbeit stärken", sourceId: "bundesregierung",
      sourceName: "Bundesregierung", sourceType: "ministry", linkType: "direct", retrievalPathId: "rp-bundesregierung",
      url: "https://www.bundesregierung.de/breg-de/aktuelles/vermittlung-in-arbeit-1000001",
      content: "Der Bundestag hat dem synthetischen Gesetzentwurf zur Modernisierung der Arbeitsförderung zugestimmt. Das Vorhaben betrifft die Vermittlung in Arbeit." };
    const suche = { ...original, title: "Kabinett: Vermittlung wird moderner - bundesregierung.de",
      sourceId, sourceType, sourceName, retrievalPathId: undefined,
      publishedAt: "2026-07-15T08:00:00Z", content: undefined };
    const row = D.toRawDocumentRow(original), alt = D.toRawDocumentRow(suche);
    w.items = [original]; w.kanonisch.set(alt.id, alt);
    w.archiv.set(key(row), row); w.archiv.set(key(alt), alt);
    const stand = R.standHash(row);
    const schluesselEingaben = [];
    const hash = require("node:crypto").Hash.prototype;
    const update = hash.update;
    hash.update = function (wert, ...optionen) {
      if (wert === row.id || wert === `${row.id}:${stand}`) schluesselEingaben.push(wert);
      return update.call(this, wert, ...optionen);
    };
    let abruf;
    try { abruf = await w.run(); }
    finally { hash.update = update; }
    A.equal(abruf.abrufErgebnis.art, "rohfassungen");
    const [job] = w.q.alle();
    A.deepEqual(job.payload.quellenstaende, { [row.id]: stand });
    A.equal(job.idempotency_key, P.einzelArtikelAuftrag({ id: row.id, stand }).idempotencyKey);
    A.deepEqual(abruf.abrufErgebnis.analyse, [{ rohId: row.id, stand, jobId: job.id }]);
    A.deepEqual(schluesselEingaben, [row.id, `${row.id}:${stand}`],
      "Versionsgebundener Einzelauftrag berechnet nur seine beiden Schlüsselanteile");
    const gelesen = [];
    const verstehen = () => P.HANDLER.document_understanding(job, {
      ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }, budget: null,
      eagerUnderstanding: async (docs, options) => {
        gelesen.push(...docs);
        A.deepEqual(options.quellenRestDokumentIds, [row.id], "Die neue Fassung benötigt eigene Lektüre");
        return { processed: 1, counts: { saved: 1 }, results: [{ status: "saved",
          promptDokumentIds: [row.id] }] };
      }
    }, { auftragsDeadlineMs: now + 120000 });
    A.equal((await verstehen()).ok, true);
    A.deepEqual(gelesen, [{ ...gebunden(row), bregOriginalNachSuchfund: true }]);
    A.deepEqual(w.kanonisch.get(row.id), alt);
    for (const konflikt of [{ ...alt, summary: "Ein belegter älterer Originaltext bleibt geschützt." },
      { ...alt, source_id: "fremder-abruf" }, { ...alt, source_name: "Fremder Herausgeber" },
      { ...alt, source_type: "media" }, { ...alt, published_at: row.published_at }]) {
      w.kanonisch.set(row.id, konflikt);
      await A.rejects(verstehen(), /quellenstand-metadatenabweichung/);
    }
    A.deepEqual(w.forbidden, []);
  });
  await test("15. Dezember: amtlicher Regierungsartikel nach dynamischem Suchfund", async () => {
    const w = welt({ konflikte: 0, gute: 0 });
    const original = { ...item(0), title: "Jobcenter erproben digitale Vermittlung", sourceId: "bundesregierung",
      sourceName: "Bundesregierung", sourceType: "ministry", linkType: "direct", retrievalPathId: "rp-bundesregierung",
      url: "https://www.bundesregierung.de/breg-de/aktuelles/digitale-vermittlung-1000002",
      content: "Die Bundesregierung hat ein Programm für die Vermittlung in Arbeit beschlossen. Jobcenter erproben die digitale Beratung in ausgewählten Regionen." };
    const aktuell = D.toRawDocumentRow(original);
    const suchfund = D.toRawDocumentRow({ ...original, sourceId: "synthetisch-regierungs-vorhaben", sourceType: "media",
      sourceName: "bundesregierung.de", title: "Digitale Jobberatung - bundesregierung.de", retrievalPathId: undefined,
      publishedAt: "2025-09-11T08:00:00Z", content: undefined, originalUrl: "https://news.google.com/rss/articles/Suche_123?oc=5" });
    const alt = { ...suchfund, quellensuchlink: suchfund.raw.originalUrl };
    delete alt.raw;
    w.items = [original]; w.kanonisch.set(alt.id, alt); w.archiv.set(key(aktuell), aktuell);

    const r = await w.run();
    A.equal(r.abrufErgebnis.art, "rohfassungen");
    const [job] = w.q.alle();
    A.deepEqual(job.payload.quellenstaende, { [aktuell.id]: R.standHash(aktuell) });
    A.equal(job.payload.artikelFehler, undefined);
    const analyse = dokumente => {
      A.equal(dokumente.length, 1);
      A.equal(dokumente[0].summary, aktuell.summary);
      A.equal(dokumente[0].bregOriginalNachSuchfund, true);
      return { processed: 1, counts: { saved: 1 }, results: [{ status: "saved", promptDokumentIds: [aktuell.id] }] };
    };
    const ausfuehren = () => P.HANDLER.document_understanding(job, {
      ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }, budget: null,
      eagerUnderstanding: async dokumente => analyse(dokumente)
    }, { auftragsDeadlineMs: now + 120000 });
    await ausfuehren();
    A.deepEqual(w.kanonisch.get(aktuell.id), alt);
    for (const diff of [{ quellensuchlink: null }, { quellensuchlink: "https://news.google.com.example.org/rss/articles/Suche_123" },
      { title: "Abweichender Treffer" }, { source_name: "Unbekannter Herausgeber" }, { summary: "Vorhandener Text" }]) {
      w.kanonisch.set(aktuell.id, { ...alt, ...diff });
      await A.rejects(ausfuehren(), /quellenstand-metadatenabweichung/);
    }
    A.deepEqual(w.forbidden, []);
  });
  await test("15. Dezember: HIB-Indexzeit ersetzt keinen bestätigten Artikel", async () => {
    const w = welt({ konflikte: 0, gute: 0 });
    const original = { ...item(0), title: "Bericht über Beratung zur Digitalpolitik",
      url: "https://www.bundestag.de/presse/hib/kurzmeldungen-1234",
      sourceId: "bundestag", sourceName: "Bundestag", sourceType: "bundestag", linkType: "direct",
      retrievalPathId: "rp-bundestag", publishedAt: "2026-11-13T10:00:00Z" };
    const eingang = { ...original, title: original.title + " - Deutscher Bundestag", content: undefined,
      sourceId: "general-hib", sourceName: "Deutscher Bundestag", retrievalPathId: "rp-general-hib",
      publishedAt: "2026-11-13T10:17:02Z", originalUrl: "https://news.google.com/rss/articles/Hib_123?oc=5" };
    const amtlich = D.toRawDocumentRow(original), fund = D.toRawDocumentRow(eingang);
    const stand = R.standHash(amtlich);
    const erledigt = P.einzelArtikelAuftrag({ id: amtlich.id, stand });
    const jobId = "51515151-5151-4151-8151-515151515151";
    w.items = [eingang]; w.kanonisch.set(amtlich.id, amtlich); w.archiv.set(key(amtlich), amtlich);
    w.source.payload.quelle = { id: eingang.sourceId };
    w.deps.request = async endpoint => {
      const url = new URL(endpoint, "https://local.invalid");
      A.equal(url.pathname, "/rest/v1/helmut_jobs");
      if (url.searchParams.get("idempotency_key") !== "eq." + erledigt.idempotencyKey
        || url.searchParams.get("status") !== "eq.erledigt") return [];
      return [{ id: jobId, job_type: "document_understanding", tenant_id: null, status: "erledigt",
        idempotency_key: erledigt.idempotencyKey, finished_at: new Date(now - 60000).toISOString(),
        payload: structuredClone(erledigt.payload) }];
    };
    const r = await w.run();
    A.equal(r.abrufErgebnis.art, "rohfassungen");
    A.deepEqual(r.abrufErgebnis.analyse, [{ rohId: amtlich.id, stand, jobId }]);
    A.deepEqual(w.kanonisch.get(amtlich.id), amtlich);
    A.equal(w.q.alle().length, 0);
    const diagnose = { payload: { dokumentIds: [fund.id], quellenstaende: { [fund.id]: R.standHash(fund) },
      artikelFehler: "quellenstand-nicht-bestaetigt" } };
    const rest = await P.HANDLER.document_understanding(diagnose, {
      ...w.deps, env: { ...env, HELMUT_VERSTEHEN_CAS: "on" }
    }, { auftragsDeadlineMs: now + 120000 });
    A.equal(rest.kanonischerJobId, jobId);
    // Abweichender Text bleibt ein offener Fehler.
    w.archiv.delete(key(fund));
    w.items = [{ ...eingang, content: "Abweichender Text der Suchfundstelle." }];
    const konflikt = await w.run();
    A.equal(konflikt.abrufErgebnis.art, "teilweise");
    A.deepEqual(konflikt.abrufErgebnis.analyse, []);
    w.archiv.delete(key(D.toRawDocumentRow(w.items[0]))); w.q = erzeugeSpeicherWarteschlange({ now: () => now });
    // Gleiche Adresse und Überschrift ohne eigenen Text: derselbe Artikel, egal über welchen Suchlink.
    for (const originalUrl of [undefined, "https://news.google.com.example.org/rss/articles/Hib_123"]) {
      w.items = [{ ...eingang, originalUrl }];
      A.deepEqual((await w.run()).abrufErgebnis.analyse, [{ rohId: amtlich.id, stand, jobId }]);
    }
    A.equal(w.q.alle().length, 0);
    // Eine andere Überschrift gilt nie als gelesen und bekommt einen eigenen Auftrag.
    const neu = { ...eingang, title: "Überarbeiteter Bericht - Deutscher Bundestag" }, neuStand = R.standHash(D.toRawDocumentRow(neu));
    for (const k of [...w.archiv.keys()]) if (k !== key(amtlich)) w.archiv.delete(k);
    w.items = [neu]; w.calls.length = 0;
    const eigen = await w.run();
    A.equal(eigen.abrufErgebnis.art, "rohfassungen");
    A.deepEqual(eigen.abrufErgebnis.analyse.map(a => a.stand), [neuStand]);
    A.deepEqual(w.calls.map(c => [c.payload.quellenstaende[amtlich.id], c.payload.artikelFehler]), [[neuStand, undefined]]);
    A.deepEqual(w.forbidden, []);
  });
  await test("WirtschaftsWoche: textlose Suchdubletten mit verschiedenen Rubrikzeilen", async () => {
    const w = welt({ konflikte: 0, gute: 0 });
    const titel = 'Bundestag berät die synthetische Pflegevorlage - WirtschaftsWoche';
    const eins = { ...item(0), title: "Versorgung: " + titel, content: undefined, sourceType: "media",
      sourceName: "WirtschaftsWoche", sourceId: "news-wirtschaftswoche", retrievalPathId: "rp-news-wirtschaftswoche",
      linkType: "direct", url: "https://www.wiwo.de/politik/deutschland/synthetische-pflegevorlage/100276000.html",
      publishedAt: "2026-11-14T03:15:05Z" };
    const zwei = { ...eins, title: "Pflegereform: " + titel, sourceId: "signal-pflegekrise",
      retrievalPathId: "rp-signal-pflegekrise", publishedAt: "2026-11-14T03:20:47Z" };
    const bestand = D.toRawDocumentRow(eins), fund = D.toRawDocumentRow(zwei);
    w.items = [zwei]; w.kanonisch.set(bestand.id, bestand);
    w.archiv.set(key(bestand), bestand); w.archiv.set(key(fund), fund);
    const job = P.einzelArtikelAuftrag({ id: bestand.id, stand: R.standHash(bestand) });
    const jobId = "22222222-2222-4222-8222-222222222222";
    w.deps.request = async endpoint => {
      const request = new URL(endpoint, "https://local.invalid");
      A.equal(request.pathname, "/rest/v1/helmut_jobs");
      if (request.searchParams.get("idempotency_key") !== "eq." + job.idempotencyKey
        || request.searchParams.get("status") !== "in.(wartend,laeuft)") return [];
      return [{ id: jobId, job_type: "document_understanding", tenant_id: null, status: "wartend",
        idempotency_key: job.idempotencyKey, last_error: "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben",
        payload: job.payload }];
    };
    const r = await w.run();
    A.equal(r.abrufErgebnis.art, "rohfassungen");
    A.deepEqual(r.abrufErgebnis.analyse, [], "Die Rechte-Lücke ist kein Analyseerfolg");
    A.equal(r.kanonischHaengend, 1, "Der geparkte Originalauftrag bleibt erhalten");
    A.equal(w.q.alle().length, 0, "Kein zweiter Auftrag für die Fundstelle");
    A.deepEqual(w.kanonisch.get(bestand.id), bestand);
    const falsch = { ...zwei, title: "Pflegereform: Andere Drucksache - WirtschaftsWoche" };
    w.archiv.delete(key(fund)); w.items = [falsch]; w.calls.length = 0;
    const eigen = await w.run();
    A.equal(eigen.abrufErgebnis.art, "rohfassungen"); A.equal(eigen.kanonischHaengend, undefined);
    A.deepEqual(w.calls.map(c => [c.payload.quellenstaende[bestand.id], c.payload.artikelFehler]),
      [[R.standHash(D.toRawDocumentRow(falsch)), undefined]], "Andere Überschrift: eigener Auftrag, kein Eingangsfehler");
    A.deepEqual(w.forbidden, []);
  });
  await test("taz: belegter Verlagsalias erhält den geparkten Nur-Titel-Auftrag", async () => {
    const w = welt({ konflikte: 0, gute: 0 });
    const einstieg = { ...item(0), title: "Synthetische Meldung zur Rentenreform - taz.de",
      content: undefined, url: null, linkType: "publisher", sourceType: "media",
      sourceName: "taz", sourceId: "news-taz", retrievalPathId: "rp-news-taz" };
    const suchfund = { ...einstieg, sourceName: "taz.de", sourceId: "synthetische-themensuche",
      retrievalPathId: undefined, retrievedAt: new Date(now).toISOString() };
    const bestand = D.toRawDocumentRow(einstieg), fund = D.toRawDocumentRow(suchfund);
    A.equal(bestand.id, fund.id);
    w.items = [suchfund]; w.kanonisch.set(bestand.id, bestand);
    w.archiv.set(key(bestand), bestand); w.archiv.set(key(fund), fund);
    w.readerDeps.ladeAktuell = async ids => ids.map(id => {
      const { raw, ...zeile } = w.kanonisch.get(id);
      return { ...zeile, quellenabrufpfad: raw?.retrievalPathId };
    });
    const job = P.einzelArtikelAuftrag({ id: bestand.id, stand: R.standHash(bestand) });
    const jobId = "22222222-2222-4222-8222-222222222222";
    w.deps.request = async endpoint => {
      const request = new URL(endpoint, "https://local.invalid");
      A.equal(request.pathname, "/rest/v1/helmut_jobs");
      if (request.searchParams.get("idempotency_key") !== "eq." + job.idempotencyKey
        || request.searchParams.get("status") !== "in.(wartend,laeuft)") return [];
      return [{ id: jobId, status: "wartend", last_error: "zurueckgestellt: titel-only: artikeltext-fehlt" }];
    };
    const r = await w.run();
    A.equal(r.abrufErgebnis.art, "rohfassungen");
    A.deepEqual(r.abrufErgebnis.analyse, [], "Die Textlücke bleibt offen");
    A.equal(r.kanonischHaengend, 1);
    A.deepEqual(w.q.alle(), [], "Keine zusätzliche Analyse und kein neuer Fehlerauftrag");
    A.deepEqual(w.kanonisch.get(bestand.id), bestand);
    for (const [diff, dublette] of [[{ title: "Andere Überschrift - taz.de" }, false], [{ source_type: "person" }, false],
      [{ published_at: "2026-11-13T10:01:00Z" }, false], [{ url: "https://taz.de/andere-quelle" }, false],
      [{ source_type: "committee" }, true], [{ summary: "Eigenständiger Auszug" }, true]]) {
      w.kanonisch.set(bestand.id, { ...bestand, ...diff });
      await A.rejects(w.native([fund.id], { [fund.id]: R.standHash(fund) }), error =>
        error.message === "quellenstand-metadatenabweichung"
          && S.leseRohdokumentKonfliktBeleg(error)?.aussDublette === dublette);
    }
    A.deepEqual(w.forbidden, []);
  });
  await test("Textlose Suchvariante derselben Direktadresse behält den belegten Nur-Titel-Auftrag", async () => {
    for (const mitKatalogpfad of [true, false]) {
      const w = welt({ konflikte: 0, gute: 0 });
      const quelle = { id: mitKatalogpfad ? "process-gesetzentwurf-arbeit-soziales" : "synthetisch-news-themen-medien",
        ...(mitKatalogpfad ? { retrievalPathId: "rp-process-gesetzentwurf-arbeit-soziales" } : {}),
        type: mitKatalogpfad ? "ministry" : "media", crawlMethod: "rss", url: "https://news.google.com/rss/search?q=synthetisch" };
      w.source.payload.quelle = quelle;
      const ersterFund = { ...item(0), title: "Versorgung: Reform bleibt offen (Meinung) - Beispielverlag",
        content: undefined, url: "https://www.beispielverlag.de/politik/reform-38668642.html",
        originalUrl: "https://news.google.com/rss/articles/alter_Indexfund?oc=5", linkType: "direct",
        sourceId: quelle.id, retrievalPathId: quelle.retrievalPathId, sourceType: quelle.type, sourceName: "Beispielverlag" };
      const neuerFund = { ...ersterFund, title: "Bei der Reform der Versorgung ist wieder alles offen - Beispielverlag",
        originalUrl: mitKatalogpfad ? "https://news.google.com/rss/articles/neuer_Indexfund?oc=5" : ersterFund.originalUrl };
      const bestand = D.toRawDocumentRow(ersterFund), fund = D.toRawDocumentRow(neuerFund);
      A.equal(bestand.id, fund.id);
      A.notEqual(R.standHash(bestand), R.standHash(fund));
      w.items = [neuerFund];
      w.kanonisch.set(bestand.id, bestand);
      w.archiv.set(key(bestand), bestand);
      w.readerDeps.ladeAktuell = async ids => ids.map(id => {
        const { raw, ...zeile } = w.kanonisch.get(id);
        return { ...zeile, quellenabrufpfad: raw?.retrievalPathId };
      });
      const persistiere = w.deps.persistRohdokumente;
      w.deps.persistRohdokumente = async inputs => {
        const p = await persistiere(inputs);
        return { ...p, quellenversionen: p.quellenversionen.filter(v => v.stand === p.quellenstaende[v.id]) };
      };
      const job = P.einzelArtikelAuftrag({ id: bestand.id, stand: R.standHash(bestand) });
      const geparkt = { id: "22222222-2222-4222-8222-222222222222", job_type: "document_understanding",
        tenant_id: null, status: "wartend", idempotency_key: job.idempotencyKey, payload: job.payload,
        last_error: "zurueckgestellt: titel-only: artikeltext-fehlt" };
      const antwort = async endpoint => {
        const query = new URL(endpoint, "https://local.invalid").searchParams;
        if (query.get("idempotency_key") !== "eq." + job.idempotencyKey) return [];
        const status = query.get("status");
        if (status === "in.(wartend,laeuft)") return [geparkt];
        if (status !== "in.(wartend,fehlgeschlagen)") return [];
        return mitKatalogpfad ? [{ ...geparkt, status: "fehlgeschlagen", last_error: "titel-only: artikeltext-fehlt" }] : [geparkt];
      };
      w.deps.request = antwort;
      const Q = require("../lib/helmut/quellen-faelligkeit");
      const abruf = { ...w.source, id: "33333333-3333-4333-8333-333333333333", tenantId: null,
        firstDueAt: new Date(now - 60000).toISOString() };
      let quittung;
      const speicher = Q.speicher({ storeId: "fixture", now: () => now, request: async (_endpoint, options) => {
        A.equal(options?.method, "POST");
        A.equal(quittung, undefined);
        const zeile = JSON.parse(options.body);
        quittung = zeile.data;
        return [zeile];
      } });
      const r = await P.HANDLER.source_fetch(abruf, { ...w.deps, quellenbelegSpeicher: () => speicher },
        { auftragsDeadlineMs: now + 120000 });
      A.equal(r.abrufErgebnis.art, "rohfassungen", mitKatalogpfad ? "Registrierter Suchweg" : "Dynamische Themensuche");
      A(Q.belegGueltig(quittung, abruf));
      const { faelligkeiten } = require("../lib/helmut/quellenarchitektur/faelligkeitsabgleich").abgleichen({
        catalog: { retrievalPaths: [], packages: [], packagePaths: [] }, profiles: [], manifest: null,
        jobs: [{ id: abruf.id, idempotency_key: "synthetischer-abruf", tenant_id: null, status: "erledigt",
          priority: 90, first_due_at: abruf.firstDueAt, finished_at: new Date(now).toISOString(), payload: abruf.payload }],
        belege: new Map([[abruf.id, quittung]]), analyseJobs: [], ausgaben: new Map(), jetztMs: now, env });
      A.equal(faelligkeiten[0].abruf, "rohfassungen");
      A.equal(faelligkeiten[0].produkt, "ausstehend");
      A.equal(faelligkeiten[0].grund, "zuordnung_nicht_belegt");
      A.equal(r.kanonischHaengend, 1);
      A.deepEqual(r.abrufErgebnis.analyse, [], "Kein Analysebeleg für den abweichenden Suchtitel");
      A.deepEqual(w.calls, [], "Kein Diagnose- oder weiterer Analyseauftrag");
      A.deepEqual(w.kanonisch.get(bestand.id), bestand);
      A.deepEqual(w.archiv.get(key(fund)), fund, "Die Titelvariante bleibt unverändert im Archiv");
      await A.rejects(w.native([fund.id], { [fund.id]: R.standHash(fund) }), error => {
        const konflikt = S.leseRohdokumentKonfliktBeleg(error);
        return error.message === "quellenstand-metadatenabweichung" && konflikt?.inhaltlichAbweichend === true
          && konflikt.aussDublette === false && konflikt.kanonischerSuchstand === R.standHash(bestand);
      }, "Die Archivvariante bleibt für das Lesen einer Artikelfassung gesperrt");

      for (const diff of [{ published_at: "2026-11-13T10:01:00Z" }, { source_name: "Fremder Verlag" },
        { url: "https://www.beispielverlag.de/politik/andere-meldung.html" }, { link_type: "google_proxy" },
        { summary: "Ein eigenständiger Originalauszug darf weder verworfen noch einem älteren Titel zugeordnet werden." },
        { raw: { ...bestand.raw, originalUrl: "https://news.google.com.evil.invalid/rss/articles/alter_Indexfund" } },
        { raw: { ...bestand.raw, retrievalPathId: "rp-fremd" } },
        ...(!mitKatalogpfad ? [{ raw: { ...bestand.raw, originalUrl: "https://news.google.com/rss/articles/anderer_Indexfund?oc=5" } }] : [])]) {
        w.kanonisch.set(bestand.id, { ...bestand, ...diff });
        await A.rejects(w.native([fund.id], { [fund.id]: R.standHash(fund) }), error =>
          error.message === "quellenstand-metadatenabweichung"
            && S.leseRohdokumentKonfliktBeleg(error)?.kanonischerSuchstand === null);
      }
      w.kanonisch.set(bestand.id, bestand);
      for (const status of [null, { ...geparkt, status: "laeuft" },
        { ...geparkt, last_error: "zurueckgestellt: titel-only: inhalt-video" },
        { ...geparkt, status: "fehlgeschlagen", last_error: "titel-only: inhalt-video" },
        { ...geparkt, status: "fehlgeschlagen", last_error: "artikel-abseits: herausgeber-nicht-freigegeben" },
        { ...geparkt, payload: { ...geparkt.payload, quellenstaende: { [bestand.id]: R.standHash(fund) } } }]) {
        w.deps.request = async endpoint => (await antwort(endpoint)).length && status ? [status] : [];
        w.calls.length = 0;
        // Ohne passenden Nur-Titel-Auftrag bekommt die andere Überschrift einen eigenen Auftrag.
        const eigen = await w.run();
        A.equal(eigen.abrufErgebnis.art, "rohfassungen");
        A.deepEqual(eigen.abrufErgebnis.analyse.map(a => a.stand), [R.standHash(fund)]);
        A.deepEqual(w.calls.map(c => [c.payload.quellenstaende[fund.id], c.payload.artikelFehler]), [[R.standHash(fund), undefined]]);
      }
      w.deps.request = antwort;
      w.source.payload.quelle = { ...quelle, url: "https://www.beispielverlag.de/rss" };
      const fremderWeg = await w.run();
      A.equal(fremderWeg.kanonischHaengend, undefined, "Ein fremder Abrufweg darf keinen Titelauftrag übernehmen");
      A.deepEqual(fremderWeg.abrufErgebnis.analyse.map(a => a.stand), [R.standHash(fund)]);
      A.deepEqual(w.forbidden, []);
    }
  });
  if (!only) A.equal(count, 40);
  console.log(`${count}/${count} neue Artikel-Versionskonfliktgruppen bestanden; keine Modelle Datenbank oder alten Tests.`);
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
