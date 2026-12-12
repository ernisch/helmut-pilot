"use strict";

const assert = require("node:assert/strict");
const K = require("../../lib/helmut/berlin-sitzungskalender");
const { berlinTagKey } = require("../../lib/helmut/briefing-frische");
const { toRawDocumentRow } = require("../../lib/helmut/dedup");
const { crawlSource } = require("../../lib/helmut/crawler");
const { ABRUFMETHODE } = require("../../lib/helmut/landesfakten-abruf");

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
  const rohstaende = [berlin, bb, kalender, frist, beschluss];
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
    psql(`update public.mandate_profiles set politische_ebene='landtag', bundesland=${literal(land)}
      where user_id='op03-bestand-a'`);
    const checked = await auth.getAuthContext({ headers: { cookie } });
    await runtime.withRequest(async () => {
      runtime.bindRequest(checked.op03);
      const sourceRows = await storage.getLandesOriginalverweise(mandate, [id, alternative]);
      assert.deepEqual(Object.keys(sourceRows), [id]);
      assert(sourceRows[id].every(row => !Object.hasOwn(row, "summary") && !Object.hasOwn(row, "raw")));
      const profile = await storage.getProfile(mandate);
      const visible = { lageBriefing: { vorgaenge: [{ vorgangId: id, sources: docs.map(d => ({ id: d.id, url: d.url })) }] } };
      const context = (await ergaenzeAusgabe(visible, profile)).lageBriefing.parlamentsKontext;
      assert.equal(context.land, land.toLowerCase());
      if (land === "Berlin") {
        assert(context.belege.some(b => b.originalUrl === berlin.url && b.beratungsstand === "im-plenum-behandelt"
          && b.vorgang?.nummer === "V-460244" && b.dokumentdatum === "2026-10-29"));
        assert(context.belege.some(b => b.originalUrl === kalender.url && b.termine?.[0]?.uhrzeit === "10:00"));
        psql(`update public.raw_documents set canonical_url = ${literal(K.QUELLEN[1].url)}
          where id = ${literal(kalender.id)};`);
        assert.deepEqual(await storage.getBerlinSitzungsstaende(mandate), []);
        psql(`update public.raw_documents set canonical_url = ${literal(kalender.canonical_url)}
          where id = ${literal(kalender.id)};`);
      } else {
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
  console.log("PASS OP 03: scoped Berliner Vorgangs-/Kalenderdaten und Brandenburger Sitzungsbeginn, Entwurfsfrist und tatsächlicher Gesetzesbeschluss.");
}

module.exports = { pruefeOp03Landesfakten };
