"use strict";

// Aus dem vorhandenen lokalen Paketcache. Keine Projektabhängigkeit und kein
// Netzwerk. Aufruf: node scripts/lokal.js -- node scripts/morgenmonitor-pgverify.js /pfad/zu/pglite
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require(path.resolve(process.argv[2]));
const db = new PGlite();
const files = path.join(__dirname, "../supabase/migrations");
const migration = fs.readFileSync(path.join(files, "20261214170000_morgenmonitor.sql"), "utf8");
const rollback = fs.readFileSync(path.join(files, "rollback_20261214170000_morgenmonitor.sql"), "utf8");

async function get(sql, args = []) {
  const { rows } = await db.query(sql, args);
  return Object.values(rows[0])[0];
}

async function pruefe() {
  // Minimale vertragsgleiche Testtabellen für die bestehenden Lesequellen.
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.helmut_store (id text primary key, data jsonb);
    create table public.mandate_profiles (user_id text primary key, aktiv boolean, geloescht_at timestamptz);
    create table public.briefings (id text primary key, user_id text, slot text, generated_at timestamptz, payload jsonb);
    create table public.process_runs (run_id text, process text, status text, started_at timestamptz,
      finished_at timestamptz, target_count integer, processed_count integer, failed_count integer,
      deferred_count integer, location text, reason text, error_class text);
    create function public.helmut_job_metrics(integer) returns table(wartend bigint, laufend bigint,
      aktive_leases bigint, endgueltig_fehler bigint, erledigt_im_zeitraum bigint,
      aeltester_faelliger_s numeric, max_mandatsalter_s numeric, aeltester_offener_s numeric,
      max_mandatswartezeit_s numeric, ueberfaellige_mandate_wartezeit bigint)
      language sql as $$ select 0::bigint,0::bigint,0::bigint,0::bigint,0::bigint,
        0::numeric,0::numeric,0::numeric,0::numeric,0::bigint $$;
    create function public.helmut_jobs_blockiert(integer) returns table(blockiert bigint)
      language sql as $$ select 0::bigint $$;
    create function public.helmut_verstehen_kennzahlen() returns table(zustand text, anzahl bigint)
      language sql as $$ select 'fertig'::text,1::bigint $$;
  `);
  await db.exec(migration);
  assert.equal(await get("select has_function_privilege('anon', 'public.helmut_morgenmonitor_reservieren()', 'execute')"), false);
  assert.equal(await get("select has_function_privilege('authenticated', 'public.helmut_morgenmonitor_lesen(uuid,text)', 'execute')"), false);
  assert.equal(await get("select has_schema_privilege('service_role', 'helmut_morgenmonitor', 'usage')"), false);
  assert.equal(await get("select has_function_privilege('service_role', 'public.helmut_morgenmonitor_lesen(uuid,text)', 'execute')"), true);
  console.log("PASS RPC-Rechte und privates Journal");

  const reserviere = zeit => get("select helmut_morgenmonitor.reservieren($1)", [zeit]);
  const fenster = (von, bis) => db.query(
    "insert into helmut_morgenmonitor.perioden values (tstzrange($1, $2, '[)'))", [von, bis]);
  await fenster("2026-03-01T06:00:00Z", "2026-04-02T18:00:00Z");
  await assert.rejects(() => fenster("2026-03-31T12:00:00Z", "2026-04-30T12:00:00Z"), { code: "23P01" });
  await fenster("2026-04-02T18:00:00Z", "2026-05-02T18:00:00Z");
  await fenster("2026-09-26T05:30:00Z", "2026-10-28T05:30:00Z");
  assert.equal((await reserviere("2026-03-01T06:29:59Z")).status, "vor-frist");
  assert.equal((await reserviere("2026-03-01T06:30:00Z")).status, "reserviert");
  assert.equal((await reserviere("2026-03-01T22:59:59Z")).status, "tageslimit");
  assert.equal((await reserviere("2026-03-29T05:29:59Z")).status, "vor-frist");
  assert.equal((await reserviere("2026-10-25T06:29:59Z")).status, "vor-frist");
  assert.equal((await reserviere("2026-10-25T06:30:00Z")).status, "reserviert");
  for (let d = 2; d <= 32; d++) {
    const zeit = new Date(Date.UTC(2026, 2, d, 7)).toISOString();
    assert.equal((await reserviere(zeit)).status, "reserviert", zeit);
  }
  assert.equal((await reserviere("2026-04-02T07:00:00Z")).status, "periodenlimit");
  assert.equal((await reserviere("2026-04-02T18:00:00Z")).status, "reserviert");
  assert.equal((await reserviere("2026-05-02T19:00:00Z")).status, "keine-periode");
  await fenster("2026-11-02T12:00:00Z", "2026-12-02T12:00:00Z");
  await fenster("2026-12-02T12:00:00Z", "2027-01-02T12:00:00Z");
  assert.equal((await reserviere("2026-12-02T11:59:59Z")).status, "reserviert");
  assert.equal((await reserviere("2026-12-02T12:00:00Z")).status, "tageslimit");
  console.log("PASS Berliner Tag, Sommer-/Winterzeit, 32/33, Periodenwechsel und Sperre ohne Periode");

  // Der private Testaufruf nutzt eine feste Uhr. Für das Lese-RPC wird ein
  // eigener Beleg an der echten lokalen Datenbankuhr erzeugt.
  await db.exec("truncate helmut_morgenmonitor.abrufe, helmut_morgenmonitor.perioden");
  const token = await get(`
    with p as (
      insert into helmut_morgenmonitor.perioden values (
        tstzrange(statement_timestamp() - interval '1 day', statement_timestamp() + interval '30 days', '[)'))
      returning fenster
    )
    insert into helmut_morgenmonitor.abrufe (berlin_tag, periode, nummer, angenommen_am)
      select (statement_timestamp() at time zone 'Europe/Berlin')::date, p.fenster, 1, statement_timestamp()
      from p returning reservierung
  `);
  await db.exec(`
    insert into public.mandate_profiles values ('synthetisch-a', true, null), ('synthetisch-b', false, null);
    insert into public.helmut_store values ('synthetisch-auth', jsonb_build_object('systemErrors',
      jsonb_build_array(jsonb_build_object('scope', 'server', 'createdAt',
        to_char((now() - interval '2 seconds') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'message', repeat('privat', 100000)))));
  `);
  const lese = id => get("select public.helmut_morgenmonitor_lesen($1, 'synthetisch-auth')", [id]);
  const snap = await lese(token);
  assert.equal(snap.status, "ok", JSON.stringify(snap));
  assert.equal(snap.morgen.mandate, 1);
  assert.equal(snap.morgen.fehlt, 1);
  assert.equal(snap.serverfehler, true);
  assert.ok(Buffer.byteLength(JSON.stringify(snap)) < 4096);
  assert.doesNotMatch(JSON.stringify(snap), /privat|synthetisch/);
  assert.equal((await lese(token)).status, "keine-reservierung");
  // Absichtlich synthetische Paket- und Quittungsdaten für die Produktionsprojektion.
  await db.exec(`
    delete from helmut_morgenmonitor.abrufe;
    with zeit as (
      select (now() at time zone 'Europe/Berlin')::date as tag,
        date_trunc('milliseconds', now() - interval '10 seconds') as t
    ), paket as (
      select 'bf-synthetisch-a-mandatsbriefing-' || tag as id, tag, t,
        to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as zeit
      from zeit
    )
    insert into public.briefings
      select id, 'synthetisch-a', 'mandatsbriefing', t, jsonb_build_object(
        'mandat', 'synthetisch-a', 'tag', tag, 'erzeugtAm', zeit,
        'inhaltHash', repeat('a',64), 'profilHash', repeat('b',64),
        'briefing', '{"currentHelmutState":{"versorgung":{"version":1,"zustand":"offen"}}}'::jsonb) from paket
      union all
      select 'bf-synthetisch-a-morgenlage-' || tag, 'synthetisch-a', 'morgenlage', t,
        jsonb_build_object('tenantId', 'synthetisch-a', 'berlinTag', tag, 'vertragVersion', 1,
          'status', 'erfolg', 'erzeugtAm', zeit, 'ausgabeBeleg', jsonb_build_object(
            'version', 2, 'mandat', 'synthetisch-a', 'tag', tag, 'paketId', id,
            'paketHash', repeat('a',64), 'profilHash', repeat('b',64), 'paketErzeugtAm', zeit)) from paket;
    insert into public.process_runs (run_id, process, status, started_at, finished_at, target_count,
      processed_count, failed_count, deferred_count)
      values ('nur-test','briefing-morning','success',now() - interval '18 seconds',now() - interval '9 seconds',1,1,0,0);
  `);
  async function aktuellerBeleg() {
    return get(`insert into helmut_morgenmonitor.abrufe (berlin_tag, periode, nummer, angenommen_am)
      select (now() at time zone 'Europe/Berlin')::date, fenster, 1, now() from helmut_morgenmonitor.perioden
      returning reservierung`);
  }
  async function quittungUnbestimmt() {
    await db.exec("delete from helmut_morgenmonitor.abrufe");
    const befund = (await lese(await aktuellerBeleg())).morgen;
    assert.equal(befund.ungebunden, 1);
    assert.equal(befund.quellenBestaetigt, 0);
  }
  await quittungUnbestimmt();
  await db.exec(`
    update public.briefings set payload = payload ||
      jsonb_build_object('quellenStand', jsonb_build_object('briefingHash', repeat('c', 64)))
      where slot = 'mandatsbriefing';
    update public.briefings set payload = jsonb_set(payload, '{ausgabeBeleg,briefingHash}', to_jsonb(repeat('d', 64)))
      where slot = 'morgenlage';
  `);
  await quittungUnbestimmt();
  await db.exec(`
    update public.briefings set generated_at = generated_at - interval '1 second',
      payload = jsonb_set(payload, '{ausgabeBeleg,briefingHash}', to_jsonb(repeat('c', 64)))
      where slot = 'morgenlage';
  `);
  await quittungUnbestimmt();
  console.log("PASS Fehlender und falscher Briefinghash sowie abweichende Quittungszeit sperren die Bindung");
  await db.exec(`
    delete from helmut_morgenmonitor.abrufe;
    update public.briefings set generated_at = generated_at + interval '1 second' where slot = 'morgenlage';
  `);
  const gebundenerToken = await aktuellerBeleg();
  const gebunden = (await lese(gebundenerToken)).morgen;
  assert.equal(gebunden.fehlt, 0);
  assert.equal(gebunden.ungebunden, 0);
  assert.equal(gebunden.quellenOffen, 1);
  assert.equal(gebunden.vollstaendigerLauf, true);
  await db.exec(`
    delete from helmut_morgenmonitor.abrufe;
    update public.briefings set user_id = 'synthetisch-b' where slot = 'morgenlage';
  `);
  const falscherToken = await aktuellerBeleg();
  const fremd = (await lese(falscherToken)).morgen;
  assert.equal(fremd.ungebunden, 1);
  assert.equal(fremd.quellenOffen, 0);
  assert.equal(fremd.quellenBestaetigt, 0);
  console.log("PASS Paketbindung und Quellenlücke mit Mandantentrennung");
  const belege = await get("select count(*) from helmut_morgenmonitor.abrufe");
  await db.exec(rollback);
  await db.exec(migration);
  assert.equal(await get("select count(*) from helmut_morgenmonitor.abrufe"), belege);
  assert.equal((await lese(falscherToken)).status, "keine-reservierung");
  console.log("PASS kompakter Snapshot, einmaliger Token und Rollback mit erhaltenem Journal");
}

pruefe().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => db.close());
