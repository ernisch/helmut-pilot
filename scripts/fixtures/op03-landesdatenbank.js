"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const K = require("../../lib/helmut/berlin-sitzungskalender");
const H = require("../../lib/helmut/brandenburg-havel-amtsblatt");
const V = require("../../lib/helmut/berlin-hauptausschuss-verlauf");
const P = require("../../lib/helmut/berlin-pardok-serienstand");
const WP8 = require("../../lib/helmut/brandenburg-wp8-serienstand");
const { hash } = require("../../lib/helmut/quellen-bundestag-termine");
const API = require("../../lib/helmut/berlin-pardok-api");
const { berlinTagKey } = require("../../lib/helmut/briefing-frische");
const { toRawDocumentRow } = require("../../lib/helmut/dedup");
const { crawlSource } = require("../../lib/helmut/crawler");
const { ABRUFMETHODE } = require("../../lib/helmut/landesfakten-abruf");
const { havel: havelFixture, wp8: wp8Fixture } = require("./amtliche-serien");
const havelMigration = "20261212163000_havel_amtsblatt_lesepfad.sql";
const pardokMigration = "20261212165000_berlin_pardok_lesepfad.sql";
const wp8Migration = "20261212190000_brandenburg_wp8_lesepfad.sql";
const wp8TitelMigration = "20261230120000_brandenburg_wp8_titel.sql";
const verlaufMigration = "20261212201500_berlin_hauptausschuss_lesepfad.sql";
const serienMigrationen = [havelMigration, pardokMigration, wp8Migration, verlaufMigration, wp8TitelMigration];
const migrations = join(__dirname, "..", "..", "supabase", "migrations");

const literal = value => "'" + String(value).replaceAll("'", "''") + "'";

async function abrufAusFixture(id, url, original, abgerufenAm) {
  const [rohzeile] = await crawlSource({ id, url, type: "parliament", crawlMethod: ABRUFMETHODE }, {
    landesfaktenLokal: true,
    now: () => Date.parse(abgerufenAm),
    fetchUrl: async anfrage => {
      assert.equal(anfrage, url);
      return { status: 200, finalUrl: url, bytes: Buffer.from(original) };
    }
  });
  return toRawDocumentRow(rohzeile);
}

function kalenderAusFixture(now) {
  const jetzt = new Date(now.getTime() - 3_600_000);
  const morgen = berlinTagKey(new Date(now.getTime() + 86_400_000));
  const fields = { Termin_ID: "90210", committee_name: "Plenum", wahlperiode: "20",
    date_time: morgen + " 10:00:00", date_time_end: morgen + " 18:00:00", title: "Synthetische Sitzung",
    updated: berlinTagKey(jetzt) + " 00:01:00" };
  const entry = Object.entries(fields).map(([field, value]) => `<field name="${field}">${value}</field>`).join("");
  const xml = '<?xml version="1.0"?><resultset statement="CALL GetAppointmentsForNewsMLG2(7)"'
    + ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><row>' + entry
    + '<field name="address" xsi:nil="true" /><field name="capacity" xsi:nil="true" /></row></resultset>';
  return abrufAusFixture(K.QUELLEN[0].sourceId, K.QUELLEN[0].url, xml, jetzt.toISOString());
}

async function pruefeOp03Landesfakten({ psql, cookie }) {
  psql(`alter table public.mandate_profiles add column if not exists ausschuesse text[],
    add column if not exists stellvertretende_ausschuesse text[];`);
  for (const migration of serienMigrationen) psql(readFileSync(join(migrations, migration), "utf8"));
  psql("notify pgrst, 'reload schema';");
  const fixtures = require("../parlamentsbelege-produkt-test");
  const berlin = fixtures.berlinStandAusOriginal().find(doc => doc.raw.helmutPardokBeleg?.dokumenttyp === "Behandlung im Plenum");
  const bb = fixtures.brandenburgStandAusOriginal();
  const kalender = await kalenderAusFixture(new Date());
  const frist = await abrufAusFixture("bb-landtag-ausschuesse", fixtures.FRIST_TERMIN_URL,
    fixtures.fristFixtureHtml(), "2026-06-02T10:00:00.000Z");
  const fristAlias = fixtures.FRIST_TERMIN_URL.replace("www.", "");
  const fristLeer = await abrufAusFixture("bb-landtag-ausschuesse", fristAlias,
    fixtures.fristFixtureHtml({ mitBitte: false }).replace(fixtures.FRIST_TERMIN_URL, fristAlias), "2026-06-03T10:00:00.000Z");
  const beschluss = await abrufAusFixture("bb-landtag-beschlossene-gesetze", fixtures.BESCHLUSS_URL,
    fixtures.beschlussFixtureHtml(), "2026-06-22T10:00:00.000Z");
  const verzeichnis = beschluss.url.split("?")[0];
  const erstseite = fixtures.brandenburgBeschlussAusFixture({ url: verzeichnis });
  const ruecknahme = fixtures.brandenburgBeschlussAusFixture({
    url: verzeichnis.replace("www.", "") + "?skip=0", abgerufenAm: "2026-06-23T10:00:00.000Z", mitBeschluss: false
  });
  const drs = { id: "original-bb-frist-drs", url: fixtures.FRIST_DRUCKSACHE_URL,
    source_id: "bb-plenum", source_type: "parliament", raw: {}, finding_count: 1 };
  const fremdeDrs = { ...drs, id: "original-bb-ohne-beschluss", url: drs.url.replace("2624.pdf", "2625.pdf") };
  const mandate = "op03-bestand-a";
  const runtime = require("../../lib/helmut/op03-runtime");
  const storage = require("../../lib/helmut/storage");
  const auth = require("../../lib/helmut/auth");
  const { ergaenzeAusgabe } = require("../../lib/helmut/parlamentsbelege-produkt");
  const beobachtet = new Date(Date.now() - 3_600_000).toISOString();
  const sitzungsdatum = new Date(Date.now() - 86_400_000);
  const sitzungstag = berlinTagKey(sitzungsdatum);
  const wochentag = new Intl.DateTimeFormat("de-DE", { weekday: "long", timeZone: "Europe/Berlin" }).format(sitzungsdatum);
  const tagAnzeige = sitzungstag.split("-").reverse().join(".");
  const verlaufHtml = `<main><h1>Liveticker Hauptausschuss</h1><h2>Liveticker zur 3. Sitzung</h2>
    <p>${wochentag}, ${tagAnzeige} 10:00 Uhr</p><p>Beginn der Sitzung: 10:05 Uhr</p>
    <p>Sitzung beendet (seit 12:18)</p><h3>Tagesordnung</h3></main>`;
  const verlauf = await abrufAusFixture(V.SOURCE_ID, V.URL, verlaufHtml, beobachtet);
  assert.equal(V.leseStand(verlauf)?.beendet, "12:18");
  const kalenderQuelle = K.QUELLEN[1];
  const ausschussFelder = { Termin_ID: "90211", committee_name: "Hauptausschuss", wahlperiode: "20",
    date_time: sitzungstag + " 10:00:00", date_time_end: sitzungstag + " 18:00:00",
    title: "Synthetische Ausschusssitzung", updated: sitzungstag + " 00:01:00" };
  const ausschussXml = '<?xml version="1.0"?><resultset statement="CALL GetAppointmentsForNewsMLG2(8)"'
    + ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><row>'
    + Object.entries(ausschussFelder).map(([field, value]) => `<field name="${field}">${value}</field>`).join("")
    + '<field name="address" xsi:nil="true" /><field name="capacity" xsi:nil="true" /></row></resultset>';
  const ausschussKalender = await abrufAusFixture(kalenderQuelle.sourceId, kalenderQuelle.url, ausschussXml, beobachtet);
  const havel = toRawDocumentRow(await H.amtsblattRohdokument({
    ausgabe: H.neuesteAusgabe({ url: H.INDEX_URL, html: havelFixture.index, abgerufenAm: beobachtet }),
    url: havelFixture.url, bytes: havelFixture.pdf(), abgerufenAm: beobachtet
  }));
  const originalPardok = "https://pardok.parlament-berlin.de/starweb/adis/citat/VT/20/DruckSachen/d20-111.pdf";
  const pardok = P.QUELLEN.filter(q => ["drucksache", "plenarprotokoll"].includes(q.endpunkt)).map(weg => {
    const seit = beobachtet.slice(0, 10), limit = 20;
    const url = API.urlFuerMetadaten(weg.url, { seit, limit });
    const drucksache = weg.endpunkt === "drucksache";
    const doc = { id: [{ main: drucksache ? "D-460811" : "D-460812" }], wahlperiode: [{ main: "20" }],
      datum: drucksache ? "2026.12.09" : "2026.12.10", vorgangsbezug: [{ main: "V-460042" }],
      dokumentart: [{ main: drucksache ? "D" : "P" }], dokumentnummer: [{ main: drucksache ? "111" : "12" }],
      ...(drucksache ? { pdf_url: [{ main: originalPardok }] } : { drucksachentyp: [{ main: "Behandlung im Plenum" }] })
    };
    const metadaten = API.leseMetadatenWp20({ url, http: 200, json: { numFound: 1, cursor: "", documents: [doc] } });
    return toRawDocumentRow(P.pardokRohdokument({ url: weg.url, seit, limit, abgerufenAm: beobachtet,
      seiten: [{ url, metadaten }] }));
  });
  const wp8Roh = WP8.serienRohdokument({ url: WP8.URL, abgerufenAm: beobachtet,
    xml: wp8Fixture.xml(berlinTagKey(new Date(beobachtet))) });
  const wp8Row = toRawDocumentRow(wp8Roh);
  assert(WP8.leseStand(wp8Row));
  // Altzeile aus der Zeit vor der Titel-Folgemigration: gleiche Struktur ohne
  // `titel`-Schluessel, aber eigener unveraenderter Hash-/Quittungsbindung.
  const legacyAbgerufen = new Date(Date.parse(beobachtet) - 60000).toISOString();
  const legacyRoh = WP8.serienRohdokument({ url: WP8.URL, abgerufenAm: legacyAbgerufen,
    xml: wp8Fixture.xml(berlinTagKey(new Date(legacyAbgerufen))) });
  const legacyStand = structuredClone(legacyRoh.raw[WP8.ROHFELD]);
  const { belegHash: legacyAltHash, ...legacyBasis } = legacyStand;
  legacyBasis.dokumente = legacyBasis.dokumente.map(({ titel, ...dokument }) => dokument);
  const legacyHash = hash(legacyBasis);
  const legacyRow = { ...toRawDocumentRow(legacyRoh), id: "rd-" + legacyHash, content_hash: legacyHash, finding_count: 1,
    raw: { [WP8.ROHFELD]: { ...legacyBasis, belegHash: legacyHash } } };
  assert(WP8.leseStand(legacyRow));
  const rohstaende = [verlauf, ausschussKalender, berlin, bb, kalender, frist, beschluss, havel, wp8Roh, ...pardok];
  const gespeichert = await storage.persistiereRohdokumenteWarteschlange(rohstaende);
  assert.equal(gespeichert.ok, true, gespeichert.grund);
  assert.deepEqual(new Set(gespeichert.bestaetigteIds), new Set(rohstaende.map(d => d.id)));
  assert.equal(gespeichert.fundstellenBestaetigt, true);
  psql(`insert into public.raw_documents
      select * from jsonb_populate_recordset(null::public.raw_documents,
        ${literal(JSON.stringify([drs, fremdeDrs]))}::jsonb);
    insert into public.decisions (id, user_id, knowledge_object_id, vorgang_id) values
      ('be-entscheidung', 'op03-bestand-a', 'ko-land-be', 'land-be'),
      ('bb-entscheidung', 'op03-bestand-a', 'ko-land-bb', 'land-bb'),
      ('bb-entscheidung-ohne-beschluss', 'op03-bestand-a', 'ko-land-bb-ohne-beschluss', 'land-bb-ohne-beschluss');
    insert into public.ko_document_links values
      ('ko-land-be', ${literal(berlin.id)}), ('ko-land-bb', ${literal(bb.id)}),
      ('ko-land-bb', ${literal(frist.id)}), ('ko-land-bb', ${literal(drs.id)}),
      ('ko-land-bb', ${literal(beschluss.id)}),
      ('ko-land-bb-ohne-beschluss', ${literal(fremdeDrs.id)});`);

  for (const [land, id, alternative, docs] of [
    ["Berlin", "land-be", "land-bb", [berlin]],
    ["Brandenburg", "land-bb", "land-be", [bb, frist, drs, beschluss]]
  ]) {
    psql(`update public.mandate_profiles set politische_ebene='landtag', bundesland=${literal(land)},
      wahlkreis=${land === "Brandenburg" ? "'Brandenburg an der Havel II'" : "null"}
      where user_id='op03-bestand-a'`);
    psql(`update public.mandate_profiles set profil_extras = profil_extras
      || jsonb_build_object('wahlperiode', ${land === "Berlin" ? 20 : 8}),
      ausschuesse = '{}'::text[], stellvertretende_ausschuesse = ${land === "Berlin" ? "array['Hauptausschuss']" : "'{}'::text[]"}
      where user_id = 'op03-bestand-a';`);
    const checked = await auth.getAuthContext({ headers: { cookie } });
    await runtime.withRequest(async () => {
      runtime.bindRequest(checked.op03);
      const sourceRows = await storage.getLandesOriginalverweise(mandate, [id, alternative]);
      assert.deepEqual(Object.keys(sourceRows), [id]);
      assert(sourceRows[id].every(row => !Object.hasOwn(row, "summary") && !Object.hasOwn(row, "raw")));
      const profile = await storage.getProfile(mandate);
      const amtsblattRpc = id => storage.supabaseRequest("/rest/v1/rpc/op03_havel_amtsblattstaende", {
        method: "POST", body: JSON.stringify({ p_mandate_id: id })
      });
      const pardokRpc = id => storage.supabaseRequest("/rest/v1/rpc/op03_berlin_pardok_serienstaende", {
        method: "POST", body: JSON.stringify({ p_mandate_id: id })
      });
      const tickerRpc = id => storage.supabaseRequest("/rest/v1/rpc/op03_berlin_hauptausschuss_verlaeufe", {
        method: "POST", body: JSON.stringify({ p_mandate_id: id })
      });
      assert.deepEqual(await tickerRpc("op03-bestand-b"), []);
      assert.deepEqual(await amtsblattRpc("op03-bestand-b"), []);
      assert.deepEqual(await pardokRpc("op03-bestand-b"), []);
      const wp8Rpc = id => storage.supabaseRequest("/rest/v1/rpc/op03_brandenburg_wp8_serienstaende", {
        method: "POST", body: JSON.stringify({ p_mandate_id: id })
      });
      assert.deepEqual(await wp8Rpc("op03-bestand-b"), []);
      const visible = { lageBriefing: { vorgaenge: [{ vorgangId: id, sources: docs.map(d => ({ id: d.id, url: d.url })) }] } };
      const context = (await ergaenzeAusgabe(visible, profile)).lageBriefing.parlamentsKontext;
      assert.equal(context.land, land.toLowerCase());
      if (land === "Berlin") {
        const [ticker] = await tickerRpc(mandate);
        assert.equal(V.leseStand(ticker).begonnen, "10:05");
        const [sitzung] = context.belege.filter(b => b.art === "sitzungsverlauf");
        assert.deepEqual([sitzung.tag, sitzung.geplant, sitzung.begonnen, sitzung.beendet, sitzung.kalenderUrl],
          [sitzungstag, "10:00", "10:05", "12:18", kalenderQuelle.url]);
        psql("update public.mandate_profiles set stellvertretende_ausschuesse = '{}'::text[] where user_id = 'op03-bestand-a'");
        assert.deepEqual(await tickerRpc(mandate), []);
        psql("update public.mandate_profiles set ausschuesse = array['Hauptausschuss'] where user_id = 'op03-bestand-a'");
        const neuerFehlerTicker = { ...verlauf, id: "rd-" + "7".repeat(64), content_hash: "7".repeat(64),
          finding_count: 1, retrieved_at: new Date(Date.now() - 60000).toISOString() };
        psql(`insert into public.raw_documents select * from jsonb_populate_record(null::public.raw_documents,
          ${literal(JSON.stringify(neuerFehlerTicker))}::jsonb);`);
        assert.deepEqual(await tickerRpc(mandate), []);
        psql(`delete from public.raw_documents where id=${literal(neuerFehlerTicker.id)};`);
        assert.equal(psql("select has_function_privilege('anon', 'public.op03_berlin_hauptausschuss_verlaeufe(text)', 'EXECUTE')"
          + " or has_function_privilege('service_role', 'public.op03_berlin_hauptausschuss_verlaeufe(text)', 'EXECUTE')"), "f");
        assert.deepEqual(await amtsblattRpc(mandate), []);
        assert.deepEqual(await wp8Rpc(mandate), []);
        const belegePardok = await pardokRpc(mandate);
        assert.equal(belegePardok.length, 2);
        assert(belegePardok.every(r => P.lesePardokStand(r)));
        const druck = context.belege.find(b => b.originalUrl === originalPardok);
        assert.equal(druck?.beratungsstand, "im-plenum-behandelt");
        assert.equal(druck?.pardok.lizenzUrl, API.LIZENZ_URL);
        const fehlt = pardok.find(row => row.source_id === "be-drucksachen");
        const neuerFehler = { ...fehlt, id: "rd-" + "7".repeat(64), content_hash: "7".repeat(64), finding_count: 1,
          title: "Synthetische fehlerhafte Fassung", retrieved_at: new Date(Date.now() - 60000).toISOString(),
          raw: { [P.ROHFELD]: { ...fehlt.raw[P.ROHFELD], limit: { rohtext: "Synthetisch, nicht projizieren" } } } };
        psql(`insert into public.raw_documents select * from jsonb_populate_record(null::public.raw_documents,
          ${literal(JSON.stringify(neuerFehler))}::jsonb);`);
        assert.deepEqual((await pardokRpc(mandate)).map(row => row.source_id), ["be-plenum"]);
        psql(`delete from public.raw_documents where id=${literal(neuerFehler.id)};`);
        assert(context.belege.some(b => b.originalUrl === berlin.url && b.beratungsstand === "im-plenum-behandelt"
          && b.vorgang?.nummer === "V-460244" && b.dokumentdatum === "2026-10-29"));
        assert(context.belege.some(b => b.originalUrl === kalender.url && b.termine?.[0]?.uhrzeit === "10:00"));
        psql(`update public.raw_documents set canonical_url = ${literal(K.QUELLEN[1].url)}
          where id = ${literal(kalender.id)};`);
        assert.deepEqual((await storage.getBerlinSitzungsstaende(mandate)).map(row => row.id), [ausschussKalender.id]);
        psql(`update public.raw_documents set canonical_url = ${literal(kalender.canonical_url)}
          where id = ${literal(kalender.id)};`);
      } else {
        assert.deepEqual(await tickerRpc(mandate), []);
        assert.deepEqual(await pardokRpc(mandate), []);
        const wp8Lesebelege = await wp8Rpc(mandate);
        assert.deepEqual(wp8Lesebelege.map(row => row.id), [wp8Row.id]);
        assert.equal(WP8.leseStand(wp8Lesebelege[0]).dokumente[0].originalUrl, wp8Fixture.original);
        assert.equal(WP8.leseStand(wp8Lesebelege[0]).dokumente[0].titel, "Synthetischer Text");
        assert.equal(psql("select has_function_privilege('anon', 'public.op03_brandenburg_wp8_serienstaende(text)', 'EXECUTE')"
          + " or has_function_privilege('service_role', 'public.op03_brandenburg_wp8_serienstaende(text)', 'EXECUTE')"), "f");
        const profilExtras = psql("select profil_extras from public.mandate_profiles where user_id='op03-bestand-a'");
        psql("update public.mandate_profiles set profil_extras=jsonb_build_object('wahlperiode','7') where user_id='op03-bestand-a'");
        assert.deepEqual(await wp8Rpc(mandate), []);
        psql(`update public.mandate_profiles set profil_extras=${profilExtras ? literal(profilExtras) + "::jsonb" : "null"}
          where user_id='op03-bestand-a'`);
        const defekt = { ...wp8Row, id: "rd-" + "7".repeat(64), content_hash: "7".repeat(64), finding_count: 1,
          retrieved_at: new Date(Date.now() - 60000).toISOString() };
        psql(`insert into public.raw_documents select * from jsonb_populate_record(null::public.raw_documents,
          ${literal(JSON.stringify(defekt))}::jsonb);`);
        assert.deepEqual(await wp8Rpc(mandate), []);
        psql(`delete from public.raw_documents where id=${literal(defekt.id)};`);
        psql(`insert into public.raw_documents select * from jsonb_populate_record(null::public.raw_documents,
          ${literal(JSON.stringify(legacyRow))}::jsonb);`);
        const wp8AltUndNeu = await wp8Rpc(mandate);
        assert.deepEqual(wp8AltUndNeu.map(row => row.id), [wp8Row.id, legacyRow.id]);
        assert.equal(WP8.leseStand(wp8AltUndNeu[0]).dokumente[0].titel, "Synthetischer Text");
        assert(!Object.hasOwn(WP8.leseStand(wp8AltUndNeu[1]).dokumente[0], "titel"));
        psql(`delete from public.raw_documents where id=${literal(legacyRow.id)};`);
        const [havelBeleg] = await amtsblattRpc(mandate);
        assert.equal(havelBeleg.id, havel.id);
        assert.deepEqual(H.leseAmtsblattstand(havelBeleg).beschluesse, [{ sitzungstag: "2026-11-25", nummer: "207/2026" }]);
        assert(Object.hasOwn(havelBeleg, "landes_havel_amtsblatt") && !Object.hasOwn(havelBeleg, "raw"));
        const havelProfil = { ...profile, constituency: "Brandenburg an der Havel II", wahlperiode: 8 };
        const nurRegional = { lageBriefing: { vorgaenge: [] } };
        const ausgabe = await ergaenzeAusgabe(nurRegional, havelProfil);
        assert.deepEqual(ausgabe.lageBriefing.parlamentsKontext.belege.find(b => b.kommunaleBeschluesse).kommunaleBeschluesse,
          [{ sitzungstag: "2026-11-25", nummer: "207/2026" }]);
        const ausserhalb = await ergaenzeAusgabe(ausgabe, { ...havelProfil, constituency: "Potsdam I" });
        assert(ausserhalb.lageBriefing.parlamentsKontext.belege.some(b => b.originalUrl === wp8Fixture.original));
        assert(!ausserhalb.lageBriefing.parlamentsKontext.belege.some(b => b.kommunaleBeschluesse));
        psql("update public.mandate_profiles set wahlkreis='Potsdam I' where user_id='op03-bestand-a'");
        assert.deepEqual(await amtsblattRpc(mandate), []);
        psql("update public.mandate_profiles set wahlkreis='Brandenburg an der Havel II' where user_id='op03-bestand-a'");
        assert.equal(psql("select has_function_privilege('anon', 'public.op03_havel_amtsblattstaende(text)', 'EXECUTE')"
          + " or has_function_privilege('service_role', 'public.op03_havel_amtsblattstaende(text)', 'EXECUTE')"), "f");
        assert.deepEqual(await storage.getBerlinSitzungsstaende(mandate), []);
        assert(context.belege.some(b => b.termine?.some(t => t.originalUrl.endsWith("/46786")
          && t.tag === "2026-10-07" && t.uhrzeit === "11:00")));
        assert(context.belege.some(b => b.fristen?.some(f => f.nummer === "8/2624"
          && f.tag === "2026-06-05" && f.uhrzeit === null && f.fassung === "entwurf")));
        assert(context.belege.some(b => b.beschluesse?.some(f => f.art === "gesetz-beschlossen"
          && f.tag === "2026-06-17" && f.drucksachen.some(d => d.nummer === "8/2624")
          && f.verkuendung?.verkuendungsdatum === "2026-06-22" && f.verkuendung.gvbl.nummer === "19")));
        psql(`insert into public.raw_documents
          select * from jsonb_populate_record(null::public.raw_documents,
            ${literal(JSON.stringify({ ...fristLeer, finding_count: 1 }))}::jsonb);`);
        const ohneFrist = (await ergaenzeAusgabe(visible, profile)).lageBriefing.parlamentsKontext;
        assert(!ohneFrist.belege.some(b => b.fristen?.length), "Amtliche Leerfassung hebt die Fristbitte auf");
        psql(`insert into public.raw_documents
          select * from jsonb_populate_record(null::public.raw_documents,
            ${literal(JSON.stringify({ ...erstseite, finding_count: 1 }))}::jsonb);
          insert into public.decisions (id, user_id, knowledge_object_id, vorgang_id)
            values ('bb-erstseite', 'op03-bestand-a', 'ko-land-bb-erstseite', 'land-bb-erstseite');
          insert into public.ko_document_links values
            ('ko-land-bb-erstseite', ${literal(drs.id)});`);
        const erstseiteSichtbar = { lageBriefing: { vorgaenge: [{ vorgangId: "land-bb-erstseite",
          sources: [{ id: drs.id, url: drs.url }] }] } };
        const automatisch = (await ergaenzeAusgabe(erstseiteSichtbar, profile)).lageBriefing.parlamentsKontext;
        assert(automatisch?.belege.some(b => b.originalUrl === erstseite.url && b.beschluesse?.length));
        const ohneBeschluss = await storage.getLandesOriginalverweise(mandate, ["land-bb-ohne-beschluss"]);
        assert.deepEqual(ohneBeschluss["land-bb-ohne-beschluss"].map(row => row.id), [fremdeDrs.id]);
        psql(`insert into public.raw_documents
          select * from jsonb_populate_record(null::public.raw_documents,
            ${literal(JSON.stringify({ ...ruecknahme, finding_count: 1 }))}::jsonb);`);
        const zeilen = await storage.getLandesOriginalverweise(mandate, [id, "land-bb-erstseite"]);
        assert(!zeilen["land-bb-erstseite"].some(row => row.id === beschluss.id), "Eine andere Verzeichnisseite bleibt getrennt");
        assert(zeilen["land-bb-erstseite"].some(row => row.id === ruecknahme.id),
          "Die neuere Fassung unter der gleichwertigen URL muss vorliegen");
        const nachRuecknahme = (await ergaenzeAusgabe(erstseiteSichtbar, profile)).lageBriefing.parlamentsKontext;
        assert(!nachRuecknahme?.belege.some(b => b.beschluesse?.length));

        psql(`insert into public.raw_documents (id, url, source_id, source_type, raw)
            select 'bb-zusatz-' || n, ${literal(drs.url)}, 'bb-plenum', 'parliament', '{}'::jsonb
            from generate_series(1, 39) n;
          insert into public.ko_document_links select 'ko-land-bb-erstseite', 'bb-zusatz-' || n
            from generate_series(1, 39) n;`);
        const ueberlauf = await storage.getLandesOriginalverweise(mandate, [id, "land-bb-erstseite"]);
        assert.deepEqual(Object.keys(ueberlauf), [id], "Überlauf darf keine abgeschnittenen Belege ausgeben");
      }
    });
  }
  const legacyStaende = await storage.getBrandenburgBeschlussstaende(mandate, new Date().toISOString());
  assert.deepEqual(legacyStaende.map(row => row.id), [ruecknahme.id, erstseite.id]);
  for (const migration of [...serienMigrationen].reverse())
    psql(readFileSync(join(migrations, "rollback_" + migration), "utf8"));
  assert.equal(psql("select to_regprocedure('public.op03_havel_amtsblattstaende(text)') is null"), "t");
  assert.equal(psql("select to_regprocedure('public.op03_berlin_pardok_serienstaende(text)') is null"), "t");
  assert.equal(psql("select to_regprocedure('public.op03_brandenburg_wp8_serienstaende(text)') is null"), "t");
  assert.equal(psql("select to_regprocedure('public.op03_berlin_hauptausschuss_verlaeufe(text)') is null"), "t");
  console.log("PASS OP 03: Berliner Hauptausschuss-Sitzungsverlauf, PARDOK-Serienbelege und Kalenderdaten sowie Brandenburger WP8-Originalstand, Sitzungsbeginn, Entwurfsfrist, Gesetzesbeschluss und kommunales Amtsblatt.");
}

module.exports = { pruefeOp03Landesfakten };
