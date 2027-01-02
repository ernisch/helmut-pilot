"use strict";

require("./fixtures/abbau-e-altbestand").landeswegeImKandidatenstand(); // Testdaten: Landeswege, die Schritt E aus dem Katalog nahm.
require("./fixtures/quellenrechte-offen")(); // Der Ablauf wird geprüft, nicht die Rechte einzelner Anbieter.
const assert = require("node:assert/strict");
const { crawlSource } = require("../lib/helmut/crawler");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const A = require("../lib/helmut/landesfakten-abruf");
const kalender = require("../lib/helmut/berlin-sitzungskalender");
const fristen = require("../lib/helmut/brandenburg-landtag-vorgangsfrist");
const beschluesse = require("../lib/helmut/brandenburg-landtag-beschlussstand");
const havel = require("../lib/helmut/brandenburg-havel-amtsblatt");
const { havel: havelFixture, bundestag: btFixture, wp8: wp8Fixture } = require("./fixtures/amtliche-serien");
const wp8 = require("../lib/helmut/brandenburg-wp8-serienstand");
const B = require("../lib/helmut/bundestag-abstimmungslisten");
const pardokSerie = require("../lib/helmut/berlin-pardok-serienstand");
const { buildFullModel } = require("../lib/helmut/quellenarchitektur");
const { buildLandesmodulSeed } = require("../lib/helmut/quellenarchitektur/seeds/landesmodule-quellen");
const { buildRelationalCrawlPlan, planQuellenFuerProfil } = require("../lib/helmut/quellenarchitektur/source-mode");
const { kompiliereQuellenbedarf } = require("../lib/helmut/source-demand");
const { HANDLER } = require("../lib/helmut/scalable-pipeline");
const { hash } = require("../lib/helmut/quellen-bundestag-termine");

const abgerufenAm = "2026-06-22T10:00:00.000Z";
const env = { ...process.env, HELMUT_OP03_LOCAL: "1", HELMUT_AUTH_MODE: "accounts" };
const drs = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2600/2624.pdf";
const quelle = (id, url) => ({ id, url, type: "parliament", crawlMethod: A.ABRUFMETHODE });

function kalendervorlage(q) {
  const werte = { Termin_ID: "7510", committee_name: q.art === "plenum" ? "Plenum" : "Ausschuss für Inneres",
    wahlperiode: "20", date_time: "2026-11-18 10:00:00", date_time_end: "2026-11-18 13:15:00",
    title: "Synthetische Sitzung", updated: "2026-06-21 08:00:00" };
  const felder = Object.entries(werte).map(([name, value]) => `<field name="${name}">${value}</field>`).join("");
  return `<?xml version="1.0"?><resultset statement="CALL GetAppointmentsForNewsMLG2(${q.sqlId})" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
    <row>${felder}<field name="address" xsi:nil="true" /><field name="capacity" xsi:nil="true" /></row></resultset>`;
}

function html(url, inhalt) {
  return `<!doctype html><html lang="de"><head><link rel="canonical" href="${url}"></head>
    <body><main class="col-lg">${inhalt}</main></body></html>`;
}

const entlarvenderText = "Synthetischer Auszug zur Rohtextkontrolle";
const agenda = html(A.AGENDA_URL, `<h6>Tagesordnung</h6><h6>Entwurf der Tagesordnung</h6>
  <p><strong>3. ${entlarvenderText}</strong><br />Gesetzentwurf – Drucksache <a href="${drs}">8/2624</a></p>
  <p>(Um Einreichung von Änderungsanträgen wird bis zum 05.06.2026 gebeten.)</p><h6>Beschreibung</h6>`);
const verzeichnis = html(A.BESCHLUSS_URL.split("?")[0], `<h1>Beschlossene Gesetze der 8. Wahlperiode</h1>
    <div class="table-responsive my-4"><table><thead><tr><th><abbr>lfd. Nr.</abbr></th><th>Gesetz</th></tr></thead><tbody>
      <tr><td>30</td><td><strong>${entlarvenderText}</strong><br>
      <span class="icon-calendar d-block my-1">Verkündung: 22.06.2026 | Beschluss: 17.06.2026</span>
      <a class="download parldoc" href="${drs}">8/2624</a></td></tr>
    </tbody></table></div>
    <nav class="pagination-wrapper" aria-label="In den Ergebnissen blättern"><ul class="pagination">
    <li class="page-item active" aria-current="page"><a class="page-link" href="#">2</a></li>
    </ul></nav>`);

async function pruefeSerienauftrag() {
  const H = require("../lib/helmut/berlin-hauptausschuss-verlauf");
  const D = require("../lib/helmut/dedup");
  const katalog = buildFullModel();
  const landesmodul = buildLandesmodulSeed();
  const pardokPfade = landesmodul.retrievalPaths.filter(p => A.pardokKennung(p.id));
  assert.equal(pardokPfade.length, 4);
  assert(pardokPfade.every(p => p.status === "needs_review" && p.activation_mode === "manual" && A.serienQuelle(p)));
  assert(!katalog.retrievalPaths.some(p => A.pardokKennung(p.id)), "PARDOK bleibt im bestehenden Landesmodul-Seed");
  const wp8Seed = landesmodul.retrievalPaths.find(p => A.wp8Kennung(p.id));
  assert.equal(wp8Seed.method, "opendata_xml");
  // Der bestehende SQL-Generator speichert opendata_xml als structured_download.
  const wp8Pfad = { ...wp8Seed, method: "structured_download" };
  assert.equal(wp8Pfad.status, "needs_review");
  assert.equal(A.serienQuelle(wp8Pfad).url, wp8.URL);
  assert.equal(A.serienQuelle({ ...wp8Pfad, url: wp8.URL.replace("WP8", "WP7") }), null);
  katalog.retrievalPaths.push(...pardokPfade, wp8Pfad);
  katalog.packagePaths.push(...landesmodul.packagePaths.filter(p => A.pardokKennung(p.retrieval_path_id) || A.wp8Kennung(p.retrieval_path_id)));
  const serienEnv = { HELMUT_SOURCE_MODE: "on", HELMUT_LANDESMODULE: "berlin,brandenburg",
    HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on", HELMUT_PARDOK_API_KEY: "nur-synthetischer-schluessel" };
  const profiles = [
    { id: "fixture-berlin-a", fullName: "Synthetisches Berlin A", party: "SPD", faction: "SPD",
      profileActive: true, parliamentType: "Landtag", state: "Berlin", wahlperiode: 20, committees: ["Hauptausschuss"] },
    { id: "fixture-berlin-b", fullName: "Synthetisches Berlin B", party: "CDU", faction: "CDU",
      profileActive: true, parliamentType: "Landtag", state: "Berlin", wahlperiode: 20, committees: ["Hauptausschuss"] },
    { id: "fixture-brandenburg", fullName: "Synthetisches Brandenburg", party: "SPD", faction: "SPD",
      profileActive: true, parliamentType: "Landtag", state: "Brandenburg", wahlperiode: 8, committees: ["Finanzen"] }
  ];
  const havelProfil = { ...profiles[2], id: "fixture-havel", constituency: "Brandenburg an der Havel II", wahlperiode: 8 };
  profiles.push(havelProfil);
  const bundProfile = ["Bündnis 90/Die Grünen", "SPD", "CDU", "Die Linke"].map((party, index) => ({
    id: "fixture-bund-" + index, fullName: "Synthetischer Bund " + index, party,
    faction: party === "CDU" ? "CDU/CSU" : party, profileActive: true, parliamentType: "Bundestag",
    state: "Brandenburg", wahlperiode: 21, committees: ["Finanzen"]
  }));
  profiles.push(...bundProfile);
  const serienPfade = katalog.retrievalPaths.filter(p => A.serienKennung(p.id));
  assert.equal(serienPfade.length, 11);
  assert(serienPfade.every(p => p.activation_mode === "manual"
    && p.status === (A.pardokKennung(p.id) || A.wp8Kennung(p.id) ? "needs_review" : "paused")));
  const plan = () => buildRelationalCrawlPlan({ ...katalog, profiles, env: serienEnv });
  assert(!plan().aktiv.some(p => A.serienKennung(p.id)));
  const pardokQuelle = pardokSerie.QUELLEN.find(q => q.endpunkt === "drucksache");
  serienPfade.filter(p => p.method !== "api" || p.id === pardokQuelle.pathId)
    .forEach(p => Object.assign(p, { status: "healthy", activation_mode: "auto", rights_review_required: false }));
  const basis = katalog.packages.filter(p => ["berlin-basis", "brandenburg-basis", "regional-brandenburg"].includes(p.key));
  katalog.packages = katalog.packages.map(p => basis.includes(p) ? { ...p, status: "active" } : p);
  const landesQuellen = plan().aktiv.filter(p => A.serienKennung(p.id)).map(p => p.source);
  assert.equal(landesQuellen.length, 8);
  const now = () => Date.parse("2026-12-12T10:00:00.000Z");
  const bedarf = await kompiliereQuellenbedarf({ profile: profiles, jetztMs: now(), env: serienEnv,
    quellenFuerProfil: p => planQuellenFuerProfil(plan(), p).filter(q => A.serienKennung(q.id)) });
  assert.equal(bedarf.auftraege.length, 8);
  assert(bedarf.auftraege.every(j => j.tenantId === null));
  assert.equal(bedarf.auftraege.filter(j => j.payload.angefordertVon === 2).length, 6);
  assert.equal(bedarf.auftraege.find(j => j.payload.quelle.id === havel.SOURCE_ID).payload.angefordertVon, 1);
  assert.equal(bedarf.auftraege.find(j => j.payload.quelle.id === B.SOURCE_ID).payload.angefordertVon, 4);
  assert(!planQuellenFuerProfil(plan(), profiles[2]).some(q => q.id === havel.SOURCE_ID));

  const aufgezeichnet = [];
  const quelleAus = job => job.payload.quelle;
  const queueZeile = (job, suffix) => ({ ...job, id: "30000000-0000-4000-8000-00000000000" + suffix,
    firstDueAt: "2026-12-12T00:00:00.000Z", attempts: 1 });
  const plenumJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === kalender.QUELLEN[0].sourceId), "1");
  const beschlussJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === beschluesse.SOURCE_ID), "2");
  const havelJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === havel.SOURCE_ID), "7");
  const wp8Job = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === wp8.SOURCE_ID), "B");
  assert.equal(wp8Job.payload.angefordertVon, 2);
  assert.equal(bedarf.auftraege.filter(j => quelleAus(j).id === wp8.SOURCE_ID).length, 1);
  assert(!planQuellenFuerProfil(plan(), { ...profiles[2], wahlperiode: 7 }).some(q => q.id === wp8.SOURCE_ID));
  // Einmal je Berliner Tag: der vorhandene 24h-Tagesplan bindet den geteilten
  // WP8-Auftrag an den Berliner Tag. Zwei gleichzeitige berechtigte Mandate und
  // wiederholte Planung am selben Tag ergeben genau einen Auftrag; der Folgetag
  // erhält einen neuen Tagesauftrag. Kein Quellenabruf, kein Manifest-RPC.
  const P = require("../lib/helmut/scalable-pipeline");
  const journalHash = require("../lib/helmut/briefing-speicher").hash;
  const tagesManifeste = new Map(), geteilteAuftraege = new Map();
  const tagesJournal = {
    lesen: async tag => tagesManifeste.has(tag) ? structuredClone(tagesManifeste.get(tag)) : null,
    sichereManifest: async (tag, m) => {
      if (!tagesManifeste.has(tag)) tagesManifeste.set(tag, structuredClone({ version: 1, tag,
        auftraege: m.auftraege, tagesplan: m.tagesplan, cursor: 0,
        manifestHash: journalHash([tag, m.auftraege, m.tagesplan]),
        zustand: m.auftraege.length ? "offen" : "fertig" }));
      return structuredClone(tagesManifeste.get(tag));
    },
    bewegeCursor: async (tag, m, next) => {
      const aktuell = tagesManifeste.get(tag);
      if (!aktuell || aktuell.manifestHash !== m.manifestHash || next !== m.cursor + 1)
        throw Error("tagesjournal-cursor");
      aktuell.cursor = Math.max(aktuell.cursor, next);
      aktuell.zustand = aktuell.cursor === aktuell.auftraege.length ? "fertig" : "offen";
      return structuredClone(aktuell);
    }
  };
  const tagesPlanung = async zeitIso => {
    const jetzt = Date.parse(zeitIso);
    return P.planeArbeit({ jetztMs: jetzt, env: serienEnv, ganztags: true, deps: {
      now: () => jetzt, listFullProfiles: async () => profiles,
      quellenFuerProfil: p => planQuellenFuerProfil(plan(), p).filter(q => A.serienKennung(q.id)),
      planungsrest: tagesJournal,
      enqueue: async job => {
        const neu = !geteilteAuftraege.has(job.idempotencyKey);
        geteilteAuftraege.set(job.idempotencyKey, job);
        return { verfuegbar: true, neu, vorhanden: !neu };
      }
    } });
  };
  await Promise.all([tagesPlanung("2026-12-12T02:05:00.000Z"), tagesPlanung("2026-12-12T02:05:00.000Z")]);
  const wp8TagEins = () => [...geteilteAuftraege.values()].filter(j => j.payload?.quelle?.id === wp8.SOURCE_ID);
  assert.equal(wp8TagEins().length, 1);
  assert.equal(wp8TagEins()[0].tenantId, null);
  assert.equal(wp8TagEins()[0].payload.angefordertVon, 2);
  assert.match(wp8TagEins()[0].idempotencyKey, /\|plan-2026-12-12$/);
  await tagesPlanung("2026-12-12T15:30:00.000Z");
  assert.equal(wp8TagEins().length, 1);
  assert.equal(tagesManifeste.get("2026-12-12").auftraege.filter(j => j.payload?.quelle?.id === wp8.SOURCE_ID).length, 1);
  await tagesPlanung("2026-12-13T02:05:00.000Z");
  assert.equal(wp8TagEins().length, 2);
  assert.equal(new Set(wp8TagEins().map(j => j.idempotencyKey)).size, 2);
  assert.match(wp8TagEins().find(j => j.idempotencyKey !== wp8TagEins()[0].idempotencyKey).idempotencyKey, /\|plan-2026-12-13$/);
  const pardokJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === pardokQuelle.id), "9");
  const abstimmungsJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === B.SOURCE_ID), "A");
  const quittungen = new Map();
  const F = require("../lib/helmut/quellen-faelligkeit");
  const robotsBerlin = "User-agent: *\nDisallow: /opendata/\n";
  let havelZeile, pardokZeile, abstimmungsZeile, wp8Zeile;
  const deps = {
    env: serienEnv, now, leseLandesfaktenKatalog: async () => katalog, listFullProfiles: async () => profiles,
    leseLandesfaktenAbrufpause: async () => null,
    quellenbelegSpeicher: options => F.speicher({ ...options, storeId: "test",
      request: async (target, req) => {
        if (req?.method === "POST") {
          const row = JSON.parse(req.body);
          quittungen.set(row.id, row);
          return [row];
        }
        const id = new URL(target, "http://127.0.0.1").searchParams.get("id").slice(3);
        return quittungen.has(id) ? [quittungen.get(id)] : [];
      }
    }),
    enqueue: async () => assert.fail("Keine Modellaufträge aus Faktenständen"),
    reserviereBundestagOriginal: async () => { aufgezeichnet.push("quote"); return { geprueft: true, erlaubt: true }; },
    bundestagTermineFetch: async (target, redirect, optionen) => {
      assert.equal(redirect, 0);
      assert.equal(optionen.bundestagFakten, true);
      aufgezeichnet.push(target);
      const url = new URL(target);
      const isBerlin = url.hostname === "www.parlament-berlin.de";
      if (url.hostname === "www." + wp8.HOST) {
        const antworten = new Map([[new URL("/robots.txt", wp8.URL).href, "User-agent: *\nAllow: /opendata/\nDisallow: /\n"],
          [wp8.URL, wp8Fixture.xml("2026-12-11")]]);
        assert(antworten.has(target));
        assert.equal(optionen.allowedHost, wp8.HOST);
        if (target === wp8.URL) assert.equal(optionen.maxBytes, wp8.MAX_XML_BYTES);
        return { status: 200, finalUrl: target, bytes: Buffer.from(antworten.get(target)) };
      }
      if (url.hostname === "www.bundestag.de") {
        // Dieselbe Schranke wie im echten Abruf: Die Übersichtsseite ist gesperrt, die offene Liste frei.
        require("../lib/helmut/quellenrechte").pruefeAbruf(target, { artikelseite: Boolean(optionen.allowedHost) });
        const testAntworten = new Map([
          ["https://www.bundestag.de/robots.txt", Buffer.from("User-agent: *\nDisallow: /xml/\n")],
          [B.INDEX_URL, Buffer.from(btFixture.index)], [B.LISTEN_URL, Buffer.from(btFixture.liste)],
          [btFixture.url, btFixture.pdf()]
        ]);
        assert(testAntworten.has(target));
        return { status: 200, finalUrl: target, bytes: testAntworten.get(target) };
      }
      if (url.hostname === "pardok.parlament-berlin.de") {
        if (url.pathname === "/robots.txt") {
          assert.equal(optionen.extraHeaders, undefined);
          return { status: 200, finalUrl: target, bytes: Buffer.from("User-agent: *\nDisallow: /starweb/\n") };
        }
        assert.equal(optionen.extraHeaders?.["X-API-Key"], serienEnv.HELMUT_PARDOK_API_KEY);
        assert.equal(url.searchParams.get("f.volltext_anzeigen"), "false");
        assert.equal(url.searchParams.get("f.wahlperiode"), "20");
        assert.equal(url.searchParams.get("f.aktualisiert.start"), "2026-12-05");
        const folgendeSeite = url.searchParams.has("cursor");
        const nummer = folgendeSeite ? "112" : "111";
        const body = { numFound: 2, cursor: folgendeSeite ? "" : "weiter", documents: [{
          id: [{ main: "D-460" + nummer }], wahlperiode: [{ main: "20" }], datum: "2026.12.09",
          dokumentart: [{ main: "D" }], dokumentnummer: [{ main: nummer }],
          titel: [{ t: entlarvenderText }], volltext: [{ text: entlarvenderText }],
          vorgangsbezug: [{ main: "V-460042" }],
          pdf_url: [{ main: `https://pardok.parlament-berlin.de/starweb/adis/citat/VT/20/DruckSachen/d20-${nummer}.pdf` }]
        }] };
        return { status: 200, finalUrl: target, bytes: Buffer.from(JSON.stringify(body)) };
      }
      if (url.hostname === "www.stadt-brandenburg.de") {
        const bytes = target === havelFixture.url ? havelFixture.pdf()
          : Buffer.from(target === havel.INDEX_URL ? havelFixture.index : "User-agent: *\nDisallow: /rathaus/stadtverordnete/termine-vorlagen/\n");
        return { status: 200, finalUrl: target, bytes };
      }
      const text = url.pathname === "/robots.txt" ? (isBerlin ? robotsBerlin : "template not found")
        : isBerlin ? kalendervorlage(kalender.QUELLEN[0])
          : verzeichnis.replace('href="#">2</a>', 'href="#">1</a>');
      return { status: 200, finalUrl: target, bytes: Buffer.from(text) };
    },
    persistRohdokumente: async rows => {
      const [row] = rows.map(toRawDocumentRow);
      assert.equal(row.published_at, null);
      assert.equal(row.summary, null);
      assert(!JSON.stringify(row).includes(entlarvenderText));
      if (row.source_id === havel.SOURCE_ID) havelZeile = row;
      if (row.source_id === pardokQuelle.id) pardokZeile = row;
      if (row.source_id === wp8.SOURCE_ID) wp8Zeile = row;
      if (row.source_id === B.SOURCE_ID) abstimmungsZeile = row;
      aufgezeichnet.push("speicher");
      return { ok: true, fundstellenBestaetigt: true, bestaetigteIds: [row.id] };
    }
  };
  const run = (job, overrides) => HANDLER.source_fetch(job, { ...deps, ...overrides }, {
    auftragsDeadlineMs: now() + 45000
  });
  const ok = await run(plenumJob);
  assert.equal(ok.abrufErgebnis.art, "faktenstand");
  assert.equal(ok.abrufErgebnis.rohId, "rd-" + ok.abrufErgebnis.belegHash);
  assert.deepEqual(aufgezeichnet.splice(0), [
    "https://www.parlament-berlin.de/robots.txt", "quote", quelleAus(plenumJob).url, "speicher"
  ]);
  assert.deepEqual(await run({ ...plenumJob, attempts: 2 }), { ok: true });
  assert.deepEqual(aufgezeichnet, []);
  const verlaufJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === H.SOURCE_ID), "8");
  const html = `<main><h1>Liveticker Hauptausschuss</h1><h2>Liveticker zur 3. Sitzung</h2>
    <p>Mittwoch, 09.12.2026 10:00 Uhr<br>Synthetischer Begleittext</p><p>Beginn der Sitzung: 10:05 Uhr</p>
    <p>Sitzung beendet (seit 12:18)</p><h3>Tagesordnung</h3></main>`;
  assert.equal((await run(verlaufJob, { listFullProfiles: async () => [profiles[2]] })).grund,
    "landesfakten-katalog-oder-mandat-nicht-freigegeben");
  assert.deepEqual(aufgezeichnet, []);
  const verlaufResultat = await run(verlaufJob, {
    bundestagTermineFetch: async url => {
      aufgezeichnet.push(url);
      assert([H.URL, new URL("/robots.txt", H.URL).href].includes(url));
      return { status: 200, finalUrl: url, bytes: Buffer.from(url === H.URL ? html : robotsBerlin) };
    },
    persistRohdokumente: async rows => {
      const [row] = rows.map(D.toRawDocumentRow);
      assert.equal(H.leseStand(row).beendet, "12:18");
      assert(!JSON.stringify(row).includes("Synthetischer Begleittext"));
      aufgezeichnet.push("speicher");
      return { ok: true, fundstellenBestaetigt: true, bestaetigteIds: [row.id] };
    }
  });
  assert.equal(verlaufResultat.abrufErgebnis.art, "faktenstand");
  assert.deepEqual(aufgezeichnet.splice(0), [new URL("/robots.txt", H.URL).href, "quote", H.URL, "speicher"]);
  const stop = await run(beschlussJob);
  assert.equal(stop.grund, "landesfakten-zugriff-nicht-bestaetigt");
  assert.deepEqual(aufgezeichnet.splice(0), ["https://www.landtag.brandenburg.de/robots.txt"]);
  const havelRobots = "https://www.stadt-brandenburg.de/robots.txt";
  assert.equal((await run(havelJob, { listFullProfiles: async () => [profiles[2]] })).grund,
    "landesfakten-katalog-oder-mandat-nicht-freigegeben");
  assert.deepEqual(aufgezeichnet, []);
  const havelErgebnis = await run(havelJob);
  assert.equal(havelErgebnis.abrufErgebnis.rohId, havelZeile.id);
  assert.deepEqual(aufgezeichnet.splice(0), [havelRobots, "quote", havel.INDEX_URL, "quote", havelFixture.url, "speicher"]);
  assert.deepEqual(havel.leseAmtsblattstand(havelZeile).beschluesse, [{ sitzungstag: "2026-11-25", nummer: "207/2026" }]);
  const produkt = require("../lib/helmut/parlamentsbelege-produkt");
  const briefing = { lageBriefing: { vorgaenge: [] } };
  const wp8Ergebnis = await run(wp8Job);
  assert.equal(wp8Ergebnis.abrufErgebnis.rohId, wp8Zeile.id);
  assert.deepEqual(aufgezeichnet.splice(0), [new URL("/robots.txt", wp8.URL).href, "quote", wp8.URL, "speicher"]);
  assert.deepEqual(await run({ ...wp8Job, attempts: 2 }), { ok: true });
  assert.deepEqual(aufgezeichnet, []);
  const wp8Row = toRawDocumentRow(wp8Zeile);
  assert.equal(wp8Row.canonical_url, wp8.URL);
  assert.equal(wp8.leseStand(wp8Row).dokumente[0].dokumentnummer, "8/2701");
  assert.equal(wp8.leseStand(wp8Row).dokumente[0].titel, "Synthetischer Text");
  const wp8Leser = zeilen => async endpoint => {
    const query = new URL(endpoint, "https://fixture.invalid").searchParams;
    assert.equal(query.get("source_id"), "eq.bb-plenum");
    assert.equal(query.get("url"), "eq." + wp8.URL);
    assert.equal(query.get("limit"), "2");
    return zeilen.map(row => ({ ...row, stand: row.raw[wp8.ROHFELD] }));
  };
  const wp8Kunde = await produkt.ergaenzeAusgabe(briefing, profiles[2], { now, storage: { supabaseRequest: wp8Leser([wp8Row]) } });
  const wp8Anzeige = wp8Kunde.lageBriefing.parlamentsKontext.belege[0];
  assert.equal(wp8Anzeige.originalUrl, wp8Fixture.original);
  assert.equal(wp8Anzeige.dokumentnummer, "8/2701");
  assert.equal(wp8Anzeige.titel, "Synthetischer Text");
  assert.equal(wp8Anzeige.wp8.datensatzUrl, wp8.URL);
  const wp8Defekt = await produkt.ergaenzeAusgabe(wp8Kunde, profiles[2], { now,
    storage: { supabaseRequest: wp8Leser([{ ...wp8Row, content_hash: "0".repeat(64) }, wp8Row]) } });
  assert.equal(wp8Defekt.lageBriefing.parlamentsKontext, undefined);
  const wp8Frueh = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T08:00:00.000Z",
    xml: wp8Fixture.xml("2026-12-11").replace("Synthetischer Text", "Frueherer Titel") }));
  const wp8Spaet = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T09:00:00.000Z",
    xml: wp8Fixture.xml("2026-12-11").replace("Synthetischer Text", "Neuer Titel") }));
  const wp8Geaendert = await produkt.ergaenzeAusgabe(briefing, profiles[2], { now,
    storage: { supabaseRequest: wp8Leser([wp8Frueh, wp8Spaet]) } });
  assert.equal(wp8Geaendert.lageBriefing.parlamentsKontext.belege[0].titel, "Neuer Titel");
  const wp8Leer = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T09:30:00.000Z",
    xml: wp8Fixture.xml("2026-12-11").replace(/<Vorgang>[\s\S]*<\/Vorgang>/, "") }));
  assert.equal((await produkt.ergaenzeAusgabe(briefing, profiles[2], { now,
    storage: { supabaseRequest: wp8Leser([wp8Frueh, wp8Leer]) } })).lageBriefing?.parlamentsKontext, undefined);
  // Isolierter delete-Hinweis vs. Mehrdeutigkeit mit Vollrecord: Der Reader nutzt
  // ausschließlich den jüngsten gültigen Stand. Ein Vollrecord bleibt trotz
  // gleichzeitigem Stub sichtbar; ein isolierter Stub erzeugt keine
  // Rücknahmekennzeichnung und greift nicht auf den älteren Stand zurück.
  const wp8DokXml = ({ nr, titel }) => `<Dokument><Wp>8</Wp><DHerk>BRA</DHerk><DokArt>Drs</DokArt><DokNr>08/${nr}</DokNr>`
    + `<DokDat>11.12.2026</DokDat><Titel>${titel}</Titel>`
    + `<LokURL>https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2700/${nr}.pdf</LokURL></Dokument>`;
  const wp8VorgangXml = (nr, ...dokumente) => `<Vorgang><VNr>V-${nr}</VNr><VTypL>Gesetzgebung</VTypL>${dokumente.join("")}</Vorgang>`;
  const wp8ExportXml = (...vorgaenge) => `<?xml version="1.0" encoding="utf-8" ?><Export aktualisiert="2026-12-11T02:24:18">${vorgaenge.join("")}</Export>`;
  const wp8StubXml = nr => `<Vorgang><VNr>V-${nr}</VNr><VFunktion>delete</VFunktion></Vorgang>`;
  const wp8Eins = wp8VorgangXml(430001, wp8DokXml({ nr: 2701, titel: "Vorgang Eins" }));
  const wp8Zwei = wp8VorgangXml(430002, wp8DokXml({ nr: 2702, titel: "Vorgang Zwei" }));
  const wp8AltPaar = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T08:00:00.000Z",
    xml: wp8ExportXml(wp8Eins, wp8Zwei) }));
  const wp8NurZwei = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T09:00:00.000Z",
    xml: wp8ExportXml(wp8Zwei) }));
  const wp8Isoliert = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T09:10:00.000Z",
    xml: wp8ExportXml(wp8StubXml(430001), wp8Zwei) }));
  const wp8Mehrdeutig = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T09:20:00.000Z",
    xml: wp8ExportXml(wp8StubXml(430001), wp8Eins, wp8Zwei) }));
  const wp8NurStub = toRawDocumentRow(wp8.serienRohdokument({ url: wp8.URL, abgerufenAm: "2026-12-12T09:30:00.000Z",
    xml: wp8ExportXml(wp8StubXml(430001)) }));
  const wp8Belege = rows => produkt.ergaenzeAusgabe(briefing, profiles[2], { now,
    storage: { supabaseRequest: wp8Leser(rows) } });
  const wp8Abwesenheit = await wp8Belege([wp8AltPaar, wp8NurZwei]);
  const wp8Stub = await wp8Belege([wp8AltPaar, wp8Isoliert]);
  assert.deepEqual(wp8Abwesenheit.lageBriefing.parlamentsKontext.belege.map(b => [b.dokumentnummer, b.titel]),
    [["8/2702", "Vorgang Zwei"]]);
  assert.deepEqual(wp8Stub.lageBriefing.parlamentsKontext.belege.map(b => [b.dokumentnummer, b.titel]),
    [["8/2702", "Vorgang Zwei"]]);
  assert(!JSON.stringify(wp8Stub).match(/geloescht|widerruf|ruecknahme|zurueckgenommen/i));
  const wp8Doppelt = await wp8Belege([wp8AltPaar, wp8Mehrdeutig]);
  assert.deepEqual(wp8Doppelt.lageBriefing.parlamentsKontext.belege.map(b => [b.dokumentnummer, b.titel]),
    [["8/2701", "Vorgang Eins"], ["8/2702", "Vorgang Zwei"]]);
  assert.equal((await wp8Belege([wp8AltPaar, wp8NurStub])).lageBriefing?.parlamentsKontext, undefined);
  // Alter Stand ohne Titel, neuer Stand mit Titel und beide gemeinsam: beide
  // Quittungen bleiben gültig; der jüngste Stand bleibt die Ausgabe.
  const wp8AltLegacy = (() => {
    const legacy = structuredClone(wp8AltPaar);
    const stand = legacy.raw[wp8.ROHFELD];
    const { belegHash: altHash, ...basis } = stand;
    basis.dokumente = basis.dokumente.map(({ titel, ...dokument }) => dokument);
    const legacyHash = hash(basis);
    legacy.id = `rd-${legacyHash}`;
    legacy.content_hash = legacyHash;
    legacy.raw[wp8.ROHFELD] = { ...basis, belegHash: legacyHash };
    return legacy;
  })();
  const wp8AltBelege = await wp8Belege([wp8AltLegacy]);
  assert.deepEqual(wp8AltBelege.lageBriefing.parlamentsKontext.belege.map(b => b.dokumentnummer), ["8/2701", "8/2702"]);
  assert(wp8AltBelege.lageBriefing.parlamentsKontext.belege.every(b => !Object.hasOwn(b, "titel")));
  const wp8NeuBelege = await wp8Belege([wp8NurZwei]);
  assert.deepEqual(wp8NeuBelege.lageBriefing.parlamentsKontext.belege.map(b => [b.dokumentnummer, b.titel]),
    [["8/2702", "Vorgang Zwei"]]);
  const wp8MischBelege = await wp8Belege([wp8AltLegacy, wp8NurZwei]);
  assert.deepEqual(wp8MischBelege.lageBriefing.parlamentsKontext.belege.map(b => [b.dokumentnummer, b.titel]),
    [["8/2702", "Vorgang Zwei"]]);
  const vorherigerWp8Stand = wp8Zeile;
  aufgezeichnet.length = 0;
  const wp8AusfallJob = queueZeile(wp8Job, "C");
  await assert.rejects(() => run(wp8AusfallJob, {
    bundestagTermineFetch: async target => {
      aufgezeichnet.push(target);
      if (target === new URL("/robots.txt", wp8.URL).href)
        return { status: 200, finalUrl: target, bytes: Buffer.from("User-agent: *\nAllow: /opendata/\nDisallow: /\n") };
      return { status: 503, finalUrl: target, bytes: Buffer.from("Wartung") };
    }
  }), /original-ungueltig/);
  assert.deepEqual(aufgezeichnet, [new URL("/robots.txt", wp8.URL).href, "quote", wp8.URL]);
  const wp8AusfallWiederholung = await run({ ...wp8AusfallJob, attempts: 2 });
  assert.equal(wp8AusfallWiederholung.grund, "landesfakten-quittung-unbekannt");
  assert.equal(wp8AusfallWiederholung.bundestagAbrufpauseMs, 24 * 3600000);
  assert.deepEqual(aufgezeichnet, [new URL("/robots.txt", wp8.URL).href, "quote", wp8.URL]);
  assert.equal(wp8Zeile, vorherigerWp8Stand);
  aufgezeichnet.length = 0;
  const havelLegacyLeser = zeilen => async endpoint => {
    const query = new URL(endpoint, "https://fixture.invalid").searchParams;
    assert.equal(query.get("source_id"), "eq.bb-havel-amtsblatt");
    assert.equal(query.get("limit"), "2");
    assert(!query.has("source_type"));
    return zeilen.map(row => ({ ...row, landes_havel_amtsblatt: row.raw[havel.ROHFELD] }));
  };
  const ausgabe = await produkt.ergaenzeAusgabe(briefing, havelProfil, { now,
    storage: { supabaseRequest: havelLegacyLeser([havelZeile]) }
  });
  assert.deepEqual(ausgabe.lageBriefing.parlamentsKontext.belege, [{
    art: "kommunales-amtsblatt", originalUrl: havelFixture.url, publikationstag: havelFixture.tag,
    ausgabenummer: "31", ausgabejahr: "2026", kommunaleBeschluesse: [{ sitzungstag: "2026-11-25", nummer: "207/2026" }]
  }]);
  assert.equal((await produkt.ergaenzeAusgabe(ausgabe, profiles[2], { now,
    storage: { supabaseRequest: () => assert.fail("Kein Fremdabruf") }
  })).lageBriefing.parlamentsKontext, undefined);
  assert.equal((await produkt.ergaenzeAusgabe(briefing, havelProfil, { now,
    storage: { supabaseRequest: havelLegacyLeser([{ ...havelZeile, source_type: "media" }, havelZeile]) }
  })).lageBriefing.parlamentsKontext, undefined);
  const darfNichtPdf = await run(queueZeile(havelJob, "8"), { bundestagTermineFetch: async (target, redirect, optionen) => {
    if (target !== havelRobots) return deps.bundestagTermineFetch(target, redirect, optionen);
    aufgezeichnet.push(target);
    return { status: 200, finalUrl: target, bytes: Buffer.from("User-agent: *\nDisallow: /fileadmin/pdf/\n") };
  } });
  assert.equal(darfNichtPdf.grund, "landesfakten-zugriff-nicht-bestaetigt");
  assert.deepEqual(aufgezeichnet.splice(0), [havelRobots, "quote", havel.INDEX_URL]);
  const ohnePardokSchluessel = await run(pardokJob, { env: { ...serienEnv, HELMUT_PARDOK_API_KEY: undefined } });
  assert.equal(ohnePardokSchluessel.grund, "berlin-pardok-api-schluessel-fehlt");
  assert.deepEqual(aufgezeichnet, []);
  const pardokErgebnis = await run(pardokJob);
  assert.equal(pardokErgebnis.abrufErgebnis.rohId, pardokZeile.id);
  const pardokGespeichert = pardokSerie.lesePardokStand(pardokZeile);
  assert.deepEqual(pardokGespeichert.dokumente.map(d => d.dokumentnummer), ["111", "112"]);
  const abfolge = aufgezeichnet.splice(0);
  assert.equal(abfolge[0], "https://pardok.parlament-berlin.de/robots.txt");
  assert.equal(abfolge.filter(x => x === "quote").length, 2);
  assert.equal(abfolge.at(-1), "speicher");
  const pardokLegacyLeser = zeilen => async endpoint => {
    const query = new URL(endpoint, "https://fixture.invalid").searchParams;
    const q = pardokSerie.QUELLEN.find(q => "eq." + q.id === query.get("source_id"));
    assert.equal(query.get("url"), "eq." + q.url);
    assert(!query.has("source_type") && !query.has("document_type"));
    return q.id === pardokQuelle.id ? zeilen.map(row => ({ ...row, stand: row.raw[pardokSerie.ROHFELD] })) : [];
  };
  const pardokAusgabe = await produkt.ergaenzeAusgabe(briefing, profiles[0], { now,
    storage: { supabaseRequest: pardokLegacyLeser([pardokZeile]) }
  });
  assert.equal(pardokAusgabe.lageBriefing.parlamentsKontext.belege.length, 2);
  assert.equal((await produkt.ergaenzeAusgabe(briefing, profiles[0], { now,
    storage: { supabaseRequest: pardokLegacyLeser([{ ...pardokZeile, document_type: "abweichend" }, pardokZeile]) }
  })).lageBriefing.parlamentsKontext, undefined);
  const abstimmungsErgebnis = await run(abstimmungsJob);
  assert.equal(abstimmungsErgebnis.abrufErgebnis.rohId, abstimmungsZeile.id);
  assert.deepEqual(aufgezeichnet.splice(0), ["https://www.bundestag.de/robots.txt",
    "quote", B.LISTEN_URL, "quote", btFixture.url, "speicher"]);
  const bundesstand = B.leseAbstimmungsstand(abstimmungsZeile);
  assert.equal(bundesstand.abstimmungen[0].stimmen.ja, 356);
  assert.deepEqual(bundesstand.abstimmungen[0].drucksachen, [{ nummer: "21/7570" }]);
  const dip = require("../lib/helmut/dip").normalizeDrucksache({
    id: "99007570", titel: "Synthetische Drucksache", datum: "2026-12-08", drucksachetyp: "Antrag", dokumentart: "Drucksache",
    wahlperiode: 21, fundstelle: { pdf_url: "https://dserver.bundestag.de/btd/21/075/2107570.pdf" },
    vorgangsbezug: [{ id: "99000", titel: "Synthetischer Vorgang", vorgangstyp: "Antrag" }]
  });
  const dipDok = toRawDocumentRow(require("../lib/helmut/scheduler").dipDocToRawItem(dip));
  const bundBriefing = { lageBriefing: { vorgaenge: [{ vorgangId: "bund-serie",
    sources: [{ documentId: dipDok.id, name: "DIP", url: dipDok.url }] }] } };
  const bundAusgabe = zeilen => produkt.ergaenzeAusgabe(bundBriefing, bundProfile[0], { now, storage: {
    getPruefSourcesByVorgaenge: async () => ({ "bund-serie": [dipDok] }),
    supabaseRequest: async endpoint => {
      const query = new URL(endpoint, "https://fixture.invalid").searchParams;
      assert.equal(query.get("url"), "eq." + B.LISTEN_URL);
      assert(!query.has("source_type") && !query.has("document_type"));
      return zeilen.map(row => ({ ...row, stand: row.raw[B.ROHFELD] }));
    }
  } });
  assert.equal((await bundAusgabe([abstimmungsZeile])).lageBriefing.vorgaenge[0].sources[0].dipAbstimmungen[0].stimmen.ja, 356);
  assert.equal((await bundAusgabe([{ ...abstimmungsZeile, source_type: "media" }, abstimmungsZeile]))
    .lageBriefing.vorgaenge[0].sources[0].dipAbstimmungen, undefined);
  const altAusgabe = await produkt.ergaenzeAusgabe({ aktuellerBeleg: { dipAbstimmungen: [{ datum: "2026-12-09" }] } },
    bundProfile[0], { now, storage: {} });
  assert.equal(altAusgabe.aktuellerBeleg.dipAbstimmungen, undefined);
  const ohneMandat = await run(plenumJob, { listFullProfiles: async () => [profiles.at(-1)] });
  assert.equal(ohneMandat.grund, "landesfakten-katalog-oder-mandat-nicht-freigegeben");
  assert.deepEqual(aufgezeichnet, []);
  const rechtePfad = serienPfade.find(p => p.id === quelleAus(plenumJob).retrievalPathId);
  rechtePfad.rights_review_required = true;
  assert.equal((await run(plenumJob)).grund, "landesfakten-katalog-oder-mandat-nicht-freigegeben");
  rechtePfad.rights_review_required = false;
  assert.deepEqual(aufgezeichnet, []);
  const ohneQuittung = queueZeile(plenumJob, "3");
  await assert.rejects(() => run(ohneQuittung, { persistRohdokumente: async () => ({ ok: true }) }),
    /speicherausgang-unbekannt/);
  aufgezeichnet.length = 0;
  assert.equal((await run({ ...ohneQuittung, attempts: 2 })).grund, "landesfakten-quittung-unbekannt");
  assert.deepEqual(aufgezeichnet, []);
  await assert.rejects(() => run({ ...plenumJob, id: "" }), /quittungsbindung-fehlt/);
  const rate = await run(queueZeile(plenumJob, "4"), { bundestagTermineFetch: async () => {
    throw Object.assign(new Error("synthetische 429"), { statusCode: 429, retryAfterMs: 120000 });
  } });
  assert(rate.bundestagAbrufpauseMs >= 120000);
  const pausierterFolgeauftrag = await run(queueZeile(plenumJob, "6"), {
    leseLandesfaktenAbrufpause: async (id, zeit) => {
      assert.equal(id, quelleAus(plenumJob).id);
      assert.equal(zeit, now());
      return rate;
    }
  });
  assert.equal(pausierterFolgeauftrag, rate);
  assert.deepEqual(aufgezeichnet, []);
  let laufzeit = now();
  await assert.rejects(() => run(queueZeile(plenumJob, "5"), { now: () => laufzeit,
    persistRohdokumente: async () => { laufzeit += 45000; throw new Error("Verspätete Speicherantwort"); }
  }), /speicherausgang-unbekannt/);
  console.log("PASS Serienauftrag: Katalog, Mandatsgate, gemeinsamer Plan, Robots, Quote, bestätigte Ablage und kein Modellauftrag");
}

async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  const faelle = [
    ...kalender.QUELLEN.map(q => [quelle(q.sourceId, q.url), kalendervorlage(q), kalender.berlinStand]),
    [quelle(fristen.SOURCE_ID, A.AGENDA_URL), agenda, fristen.leseVorgangsfristen],
    [quelle(beschluesse.SOURCE_ID, A.BESCHLUSS_URL), verzeichnis, beschluesse.leseBeschlussstand],
    [quelle(fristen.SOURCE_ID, A.AGENDA_URL.replace("/45272", "/45273")),
      agenda.replace("/45272", "/45273"), fristen.leseVorgangsfristen],
    [quelle(beschluesse.SOURCE_ID, A.BESCHLUSS_URL.replace("skip=12", "skip=24")),
      verzeichnis.replace('href="#">2</a>', 'href="#">3</a>'), beschluesse.leseBeschlussstand]
  ];
  for (const [source, text, lese] of faelle) {
    let aufrufe = 0;
    const rows = await crawlSource(source, { env, landesfaktenLokal: true, now: () => Date.parse(abgerufenAm),
      fetchUrl: async (target, redirect, optionen) => {
        aufrufe++;
        assert.equal(target, source.url);
        assert.equal(optionen.allowedHost, new URL(target).hostname.replace(/^www\./, ""));
        assert.equal(redirect, 0);
        assert.equal(optionen.binary, true);
        assert(optionen.maxBytes <= 1024 * 1024);
        return { status: 200, finalUrl: target, bytes: Buffer.from(text) };
      } });
    assert.equal(aufrufe, 1);
    assert.equal(rows.length, 1);
    const [row] = rows;
    const gespeichert = toRawDocumentRow(row);
    assert.equal(gespeichert.url, source.url);
    assert.equal(gespeichert.published_at, null);
    assert.equal(gespeichert.id, row.id);
    assert.equal(lese(gespeichert)?.abgerufenAm, abgerufenAm);
    assert(!JSON.stringify(row).includes(entlarvenderText));
  }
  const [erlaubt] = faelle[0];
  const netz = () => assert.fail("Kein Abruf bei ungültiger Quelle");
  for (const source of [
    { ...erlaubt, id: "fremde-quelle" },
    { ...erlaubt, type: "government" },
    { ...erlaubt, url: kalender.QUELLEN[1].url },
    { ...erlaubt, url: "https://www.parlament-berlin.de/opendata/pardok-wp20.xml" },
    quelle(fristen.SOURCE_ID, "https://www.parlamentsdokumentation.brandenburg.de/exportWP8.xml"),
    quelle(fristen.SOURCE_ID, A.AGENDA_URL + "?fremd=1"),
    quelle(beschluesse.SOURCE_ID, A.BESCHLUSS_URL.replace("skip=12", "skip=13"))
  ]) await assert.rejects(() => crawlSource(source, { env, landesfaktenLokal: true, fetchUrl: netz }), /quellweg-ungueltig/);
  for (const gesperrt of [{ ...env, HELMUT_OP03_LOCAL: "0" }, { ...env, NODE_ENV: "production" }, { ...env, VERCEL: "1" }])
    await assert.rejects(() => crawlSource(erlaubt, { env: gesperrt, landesfaktenLokal: true, fetchUrl: netz }), /nur-op03-lokal/);
  await assert.rejects(() => crawlSource(erlaubt, { env, fetchUrl: netz }), /nur-op03-lokal/);
  await assert.rejects(() => crawlSource(erlaubt, { env, landesfaktenLokal: true,
    deadlineMs: Date.now() + 10_000 }), /quellweg-ungueltig/);
  for (const antwort of [
    { status: 302, finalUrl: erlaubt.url, bytes: Buffer.from("Umleitung") },
    { status: 200, finalUrl: kalender.QUELLEN[1].url, bytes: Buffer.from("Umleitung") },
    { status: 200, finalUrl: erlaubt.url, bytes: Buffer.alloc(1024 * 1024 + 1) },
    { status: 200, finalUrl: erlaubt.url, bytes: Buffer.from([255]) }
  ]) await assert.rejects(() => crawlSource(erlaubt, {
    env, landesfaktenLokal: true, fetchUrl: async () => antwort
  }), /original-ungueltig/);
  for (const headers of [{ "x-robots-tag": "noai" }, { "tdm-reservation": "1" }])
    await assert.rejects(() => crawlSource(erlaubt, { env, landesfaktenLokal: true,
      fetchUrl: async () => ({ status: 200, finalUrl: erlaubt.url, headers, bytes: Buffer.from(faelle[0][1]) })
    }), /nutzungsvorbehalt/);
  console.log("PASS Berliner XML und Brandenburger Originalfamilien: geschlossene Rohzeilen, explizite Einzelabrufe und gesperrte Fremdwege");
  await pruefeSerienauftrag();
}

main().catch(error => { console.error(error); process.exitCode = 1; });
