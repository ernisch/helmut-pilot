"use strict";

// Retention an lokaler PostgreSQL (synthetisch).

const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PG = {
  host: process.env.HELMUT_TEST_PG_HOST || "",
  port: process.env.HELMUT_TEST_PG_PORT || "5433",
  user: process.env.HELMUT_TEST_PG_USER || "helmut",
  passwort: process.env.PGPASSWORD || "helmut"
};
const DB = `helmut_retention_db_${process.pid}_${Date.now().toString(36)}`;
const DB_OHNE = `${DB}_ohne`;
const PFLICHT = process.env.HELMUT_REQUIRE_PG === "1"
  || (process.env.CI === "true" && process.env.HELMUT_OFFLINE_TEST !== "1");
let pass = 0, fail = 0, offen = 0;
function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}
function abschnitt(t) { console.log(`\n== ${t} ==`); }
function lit(v) { return "'" + String(v).replaceAll("'", "''") + "'"; }
function psql(sql, db = DB, { datei = null, timeout = 60000, erwarteFehler = false } = {}) {
  const args = ["-X", "-q", "-w", "-h", PG.host, "-p", String(PG.port), "-U", PG.user,
    "-d", db, "-tA", "-v", "ON_ERROR_STOP=1"];
  if (datei) args.push("-f", datei); else args.push("-c", sql);
  try {
    return execFileSync("psql", args, {
      encoding: "utf8", timeout,
      env: { PATH: process.env.PATH, LANG: process.env.LANG || "C", TZ: "UTC",
        PGCONNECT_TIMEOUT: "3", ...(PG.passwort ? { PGPASSWORD: PG.passwort } : {}) },
      maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch (error) {
    if (erwarteFehler) return { fehler: String(error.stderr || error.message || "") };
    throw error;
  }
}
const zahl = (sql, db = DB) => Number(psql(sql, db));

function psqlStderr(sql, db = DB) {
  const args = ["-X", "-q", "-w", "-h", PG.host, "-p", String(PG.port), "-U", PG.user,
    "-d", db, "-tA", "-v", "ON_ERROR_STOP=1", "-c", sql];
  const r = spawnSync("psql", args, {
    encoding: "utf8", timeout: 60000, maxBuffer: 16 * 1024 * 1024,
    env: { PATH: process.env.PATH, LANG: process.env.LANG || "C", TZ: "UTC",
      PGCONNECT_TIMEOUT: "3", ...(PG.passwort ? { PGPASSWORD: PG.passwort } : {}) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  if (r.status !== 0) throw Error(String(r.stderr || "psql-stderr-fehlgeschlagen"));
  return { out: String(r.stdout || "").trim(), err: String(r.stderr || "").trim() };
}

function voraussetzungFehlt(text) {
  if (PFLICHT) {
    console.error(`\nFEHLSCHLAG Retention-Datenbanktest: ${text}`);
    console.error("Pflichtlauf (HELMUT_REQUIRE_PG=1/CI) ohne erreichbare PostgreSQL ist fail-closed.");
    process.exit(1);
  }
  offen += 1;
  console.log(`  OFFEN Retention-Datenbanktest — ${text}`);
  console.log(`  Anleitung: HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT=<port> HELMUT_TEST_PG_USER=postgres node scripts/lokal.js -- node scripts/retention-datenbank-test.js`);
  console.log(`\nPASS ${pass}  FAIL ${fail}  OFFEN ${offen}`);
  process.exit(0);
}

async function main() {
  console.log("Helmut — Retention an isolierter PostgreSQL");
  if (!PG.host) voraussetzungFehlt("HELMUT_TEST_PG_HOST ist nicht gesetzt.");

  psql(`
    do $$ begin
      if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
    end $$;
  `, "postgres");
  psql(`drop database if exists ${DB} with (force);`, "postgres");
  psql(`create database ${DB};`, "postgres");
  let angelegt = true, angelegtOhne = false;
  try {
    psql(`
      create table public.helmut_store (
        id text primary key,
        data jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default now()
      );
      create table public.raw_documents (
        id text primary key, created_at timestamptz not null default now()
      );
      create table public.knowledge_objects (
        id text primary key, vorgang_id text not null, status text not null default 'neu',
        understanding_status text not null default 'complete',
        created_at timestamptz not null default now(), updated_at timestamptz not null default now()
      );
      create table public.ko_document_links (
        knowledge_object_id text not null references public.knowledge_objects(id) on delete cascade,
        raw_document_id text not null references public.raw_documents(id) on delete cascade,
        created_at timestamptz not null default now(),
        primary key (knowledge_object_id, raw_document_id)
      );
      create table public.ko_relations (
        from_ko_id text not null references public.knowledge_objects(id) on delete cascade,
        to_ko_id text not null references public.knowledge_objects(id) on delete cascade,
        relation_type text not null,
        created_at timestamptz not null default now(),
        primary key (from_ko_id, to_ko_id, relation_type)
      );
      create table public.document_findings (
        raw_document_id text not null references public.raw_documents(id) on delete cascade,
        source_id text not null default 's', original_url text not null default 'u',
        primary key (raw_document_id, source_id, original_url)
      );
      create table public.briefings (
        id text primary key, user_id text, slot text, generated_at timestamptz,
        payload jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
      );
      create table public.source_crawl_telemetry (
        id bigint generated always as identity primary key, created_at timestamptz not null default now()
      );
      create table public.gate_shadow_events (
        id bigint generated always as identity primary key, created_at timestamptz not null default now()
      );
      create table public.process_runs (
        run_id text not null, process text not null, status text not null default 'success',
        finished_at timestamptz, created_at timestamptz not null default now(),
        primary key (run_id, process)
      );
      create table public.crawl_runs (
        id bigint generated always as identity primary key, created_at timestamptz not null default now()
      );
      create table public.llm_usage (
        id text primary key, created_at timestamptz not null default now()
      );
      create table public.helmut_verstehen_reservierungen (
        vorgang_id text primary key, zustand text not null default 'offen',
        artikel_inhalt text, artikel_archiviert_am timestamptz,
        verworfene_artikelinhalte text[] not null default '{}',
        created_at timestamptz not null default now(), updated_at timestamptz not null default now()
      );
      create table public.decisions (
        id text primary key, knowledge_object_id text references public.knowledge_objects(id) on delete cascade
      );
      create table public.topic_memory (
        id text primary key, knowledge_object_id text references public.knowledge_objects(id) on delete set null
      );
      create table public.interactions (
        id text primary key, knowledge_object_id text references public.knowledge_objects(id) on delete set null
      );
      create table public.office_outputs (
        id text primary key, knowledge_object_id text references public.knowledge_objects(id) on delete set null
      );
      create table public.matching_results (
        id text primary key, knowledge_object_id text references public.knowledge_objects(id) on delete cascade
      );
      create table public.helmut_jobs (
        id uuid primary key default gen_random_uuid(),
        job_type text not null, idempotency_key text not null unique, freshness_window text not null default 'x',
        payload jsonb not null default '{}'::jsonb, status text not null default 'wartend',
        attempts integer not null default 0, max_attempts integer not null default 5,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
        due_at timestamptz not null default now(), first_due_at timestamptz not null default now(),
        lease_owner text, lease_expires_at timestamptz, last_error text, finished_at timestamptz,
        tenant_id text, priority smallint not null default 100, first_claimed_at timestamptz
      );
      create table public.helmut_job_outbox (
        id uuid primary key default gen_random_uuid(),
        job_id uuid not null references public.helmut_jobs(id) on delete cascade,
        status text not null default 'bestaetigt', updated_at timestamptz not null default now()
      );
      create table public.helmut_ko_quellenfassungen (
        knowledge_object_id text not null, ko_version integer not null, raw_document_id text not null,
        raw_source_version_id text not null references public.helmut_store(id),
        raw_source_version_sha256 text not null, quellen_count integer not null default 1,
        manifest_sha256 text not null default repeat('a',64), created_at timestamptz not null default now(),
        primary key (knowledge_object_id, ko_version, raw_document_id),
        foreign key (knowledge_object_id, raw_document_id)
          references public.ko_document_links(knowledge_object_id, raw_document_id)
      );
      grant usage on schema public to service_role, anon, authenticated;
      grant select, insert, update, delete on all tables in schema public to service_role;
      grant execute on all functions in schema public to service_role;
      alter table public.raw_documents enable row level security;
      alter table public.knowledge_objects enable row level security;
      alter table public.briefings enable row level security;
      alter table public.helmut_store enable row level security;
    `);

    psql(null, DB, { datei: path.join(ROOT, "supabase", "migrations", "20260808_jobqueue_bereinigung.sql") });
    const migration = path.join(ROOT, "supabase", "migrations", "20261225120000_speicher_retention.sql");
    const rollback = path.join(ROOT, "supabase", "migrations", "rollback_20261225120000_speicher_retention.sql");
    psql(null, DB, { datei: migration });

    abschnitt("1 · Migration, Rechte, Rollback");
    check("1.1 Drei Retention-Funktionen + Abschluss-/Korrektur-RPC + vier Abschluss-Spalten angelegt",
      zahl("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'helmut_retention_%'") === 3
      && zahl("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='helmut_vorgang_abschliessen'") === 1
      && zahl("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname='helmut_vorgang_abschluss_korrigieren'") === 1
      && zahl("select count(*) from information_schema.columns where table_schema='public' and table_name='knowledge_objects' and column_name in ('abgeschlossen_am','abschluss_beleg','abschluss_korrigiert_am','abschluss_korrektur_grund')") === 4);
    check("1.2 SECURITY INVOKER und nur service_role berechtigt",
      psql(`select bool_and(not prosecdef
        and has_function_privilege('service_role', oid, 'execute')
        and not has_function_privilege('anon', oid, 'execute')
        and not has_function_privilege('authenticated', oid, 'execute'))
        from pg_proc where pronamespace='public'::regnamespace
          and (proname like 'helmut_retention_%' or proname in ('helmut_vorgang_abschliessen','helmut_vorgang_abschluss_korrigieren'));`) === "t");
    check("1.3 Wiederholte Anwendung ist harmlos", (() => {
      try { psql(null, DB, { datei: migration }); return true; } catch { return false; }
    })());
    psql(null, DB, { datei: rollback });
    check("1.4 Rollback entfernt Funktionen/RPC/Abschluss-Spalten, nicht die Tabellen",
      zahl("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'helmut_retention_%'") === 0
      && zahl("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('helmut_vorgang_abschliessen','helmut_vorgang_abschluss_korrigieren')") === 0
      && zahl("select count(*) from information_schema.columns where table_schema='public' and table_name='knowledge_objects' and column_name in ('abgeschlossen_am','abschluss_beleg','abschluss_korrigiert_am','abschluss_korrektur_grund')") === 0
      && zahl("select count(*) from information_schema.tables where table_name='raw_documents'") === 1);
    psql(null, DB, { datei: rollback });
    check("1.5 Rollback ist wiederholbar", true);
    psql(null, DB, { datei: migration });
    check("1.6 Erneute Anwendung nach Rollback erfolgreich",
      zahl("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'helmut_retention_%'") === 3
      && zahl("select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('helmut_vorgang_abschliessen','helmut_vorgang_abschluss_korrigieren')") === 2);

    const JETZT = psql("select now()::text");
    const vor = (tage) => `(${lit(JETZT)}::timestamptz - interval '${tage} days')`;
    const rid = (n) => "rd-" + String(n).padStart(64, "0");
    const hid = (n) => String(n).padStart(64, "0");
    const roh = (n, hash) => `main-rohstand-${hid(n)}-${hash}`;
    const hA = "a".repeat(64), hB = "b".repeat(64);
    const hC = "c".repeat(64), hD = "d".repeat(64);
    const insKo = (id, vorgang, status, us, alterTage) => psql(`insert into public.knowledge_objects
      (id, vorgang_id, status, understanding_status, created_at, updated_at)
      values (${lit(id)}, ${lit(vorgang)}, ${lit(status)}, ${lit(us)},
        now() - interval '${alterTage} days', now() - interval '${alterTage} days');`);
    const schliesseAktuell = (vorgang, beleg = "Beleg " + vorgang) =>
      psql(`select geaenderte_zeilen||'|'||status||'|'||abschluss_beleg from public.helmut_vorgang_abschliessen(
        ${lit(vorgang)}, ${lit(beleg)});`);
    const korrigiereViaRpc = (vorgang, alterTage, beleg = "Beleg " + vorgang,
      grund = "Historischer Abschlussnachweis") =>
      psql(`select geaenderte_zeilen||'|'||status||'|'||abschluss_beleg from public.helmut_vorgang_abschluss_korrigieren(
        ${lit(vorgang)}, ${lit(beleg)}, now() - interval '${alterTage} days', ${lit(grund)});`);
    const schliesseViaRpc = (vorgang, alterTage, beleg = "Beleg " + vorgang) => {
      const regulaer = schliesseAktuell(vorgang, beleg);
      if (!/^[1-9]\d*\|abgeschlossen\|/.test(regulaer)) return regulaer;
      return korrigiereViaRpc(vorgang, alterTage, beleg);
    };
    const schliesseExakt = (vorgang, tage, beleg = "Beleg " + vorgang) => {
      const regulaer = schliesseAktuell(vorgang, beleg);
      if (!/^[1-9]\d*\|abgeschlossen\|/.test(regulaer)) return regulaer;
      return psql(`select geaenderte_zeilen||'|'||status||'|'||abschluss_beleg from public.helmut_vorgang_abschluss_korrigieren(
        ${lit(vorgang)}, ${lit(beleg)}, ${vor(tage)}, 'Historischer Abschlussnachweis');`);
    };

    abschnitt("2 · Datenbestand aufbauen");
    psql(`insert into public.source_crawl_telemetry(created_at)
      values (${vor(29)}), (${vor(30)}), (${vor(31)});
      insert into public.source_crawl_telemetry(created_at)
      select ${vor(40)} from generate_series(1, 10) i;`);
    psql(`insert into public.gate_shadow_events(created_at)
      values (${vor(29)}), (${vor(30)}), (${vor(31)});
      insert into public.gate_shadow_events(created_at)
      select ${vor(40)} from generate_series(1, 5) i;`);
    psql(`insert into public.process_runs(run_id, process, status, finished_at, created_at)
      values
      ('grenze-29','p','success', ${vor(29)}, ${vor(29)}),
      ('grenze-30','p','success', ${vor(30)}, ${vor(30)}),
      ('grenze-31','p','success', ${vor(31)}, ${vor(31)});
      insert into public.process_runs(run_id, process, status, finished_at, created_at)
      select 'alt-'||i, 'p', 'success', ${vor(40)}, ${vor(40)} from generate_series(1, 5) i;
      insert into public.process_runs(run_id, process, status, finished_at, created_at)
        values ('alt-running','p','running', null, ${vor(100)});
      insert into public.process_runs(run_id, process, status, finished_at, created_at)
        values ('frisch','p','success', ${vor(1)}, ${vor(1)});`);
    psql(`insert into public.crawl_runs(created_at)
      values (${vor(29)}), (${vor(30)}), (${vor(31)});
      insert into public.crawl_runs(created_at)
      select ${vor(40)} from generate_series(1, 4) i;`);
    psql(`insert into public.llm_usage(id, created_at) values
      ('alt-400', ${vor(400)}), ('alt-366', ${vor(366)}),
      ('frisch-364', ${vor(364)}), ('frisch-365', ${vor(365)});`);

    psql(`insert into public.briefings(id, user_id, slot, generated_at, created_at) values
      ('bf-89-a', 'mandat-a', 'mandatsbriefing', ${vor(89)}, ${vor(89)}),
      ('bf-90-a', 'mandat-a', 'mandatsbriefing', ${vor(90)}, ${vor(90)}),
      ('bf-91-a', 'mandat-a', 'mandatsbriefing', ${vor(91)}, ${vor(91)}),
      ('bf-91-b', 'mandat-b', 'mandatsbriefing', ${vor(91)}, ${vor(91)}),
      ('bf-frisch-a', 'mandat-a', 'mandatsbriefing', ${vor(2)}, ${vor(2)}),
      ('bf-frisch-b', 'mandat-b', 'mandatsbriefing', ${vor(5)}, ${vor(5)});`);

    psql(`insert into public.helmut_verstehen_reservierungen
      (vorgang_id, zustand, artikel_inhalt, artikel_archiviert_am, verworfene_artikelinhalte, updated_at) values
      ('rv-fertig-alt','fertig','alter artikeltext', ${vor(40)}, '{"verworfen"}', ${vor(40)}),
      ('rv-aufgegeben-alt','aufgegeben','alter text 2', ${vor(40)}, '{}', ${vor(40)}),
      ('rv-unbekannt-alt','unbekannt','benoetigter text', ${vor(200)}, '{"verworfen"}', ${vor(200)}),
      ('rv-offen-alt','offen','offener text', ${vor(200)}, '{}', ${vor(200)}),
      ('rv-reserviert-alt','reserviert','reservierter text', ${vor(200)}, '{}', ${vor(200)}),
      ('rv-fertig-frisch','fertig','frischer text', ${vor(1)}, '{}', ${vor(1)});`);

    for (const [n, alter] of [[1, 40], [2, 40], [3, 40], [4, 10], [5, 40], [6, 40], [7, 40], [8, 40], [9, 40], [10, 40]]) {
      psql(`insert into public.raw_documents(id, created_at) values (${lit(rid(n))}, ${vor(alter)});`);
    }
    psql(`insert into public.raw_documents(id, created_at) values
      (${lit(rid(20))}, ${vor(29)}),
      (${lit(rid(21))}, ${vor(30)}),
      (${lit(rid(22))}, ${vor(31)});`);
    psql(`insert into public.document_findings(raw_document_id) values (${lit(rid(1))}), (${lit(rid(5))});`);
    insKo("ko-old", "vg-old", "neu", "complete", 120);
    const regulaerOld = schliesseAktuell("vg-old", "Beleg vg-old");
    const korrekturOld = korrigiereViaRpc("vg-old", 120, "Beleg vg-old");
    check("2.2 Regulärer Abschluss + ausdrückliche Rückdatierung setzen Status/Zeitpunkt/Beleg",
      /^1\|abgeschlossen\|Beleg vg-old$/.test(regulaerOld)
      && /^1\|abgeschlossen\|Beleg vg-old$/.test(korrekturOld)
      && zahl(`select count(*) from public.knowledge_objects where id='ko-old'
        and status='abgeschlossen' and abgeschlossen_am < now()-interval '119 days'
        and abschluss_beleg='Beleg vg-old' and abschluss_korrigiert_am is not null
        and abschluss_korrektur_grund='Historischer Abschlussnachweis'`) === 1);
    psql(`insert into public.ko_document_links(knowledge_object_id, raw_document_id)
      values ('ko-old', ${lit(rid(1))});`);
    insKo("ko-aktiv-alt", "vg-aktiv", "neu", "complete", 400);
    psql(`insert into public.ko_document_links(knowledge_object_id, raw_document_id)
      values ('ko-aktiv-alt', ${lit(rid(2))});`);
    insKo("ko-pending-alt", "vg-pending", "pending", "pending", 400);
    psql(`insert into public.knowledge_objects
      (id, vorgang_id, status, understanding_status, created_at, updated_at, abgeschlossen_am, abschluss_beleg)
      values ('ko-failed-alt','vg-failed','abgeschlossen','failed',
        now()-interval '400 days', now()-interval '400 days', now()-interval '400 days', 'Altbeleg');`);
    insKo("ko-frisch-zu", "vg-frisch-zu", "neu", "complete", 10);
    check("2.3 Frischer Abschluss über RPC dokumentiert",
      /^1\|abgeschlossen\|Beleg vg-frisch-zu$/.test(schliesseViaRpc("vg-frisch-zu", 10)));
    insKo("ko-familie-a", "vg-familie", "neu", "complete", 400);
    schliesseViaRpc("vg-familie", 400);
    insKo("ko-familie-b", "vg-familie", "neu", "complete", 400);
    insKo("ko-nutzerbindung", "vg-nutzer", "neu", "complete", 400);
    schliesseViaRpc("vg-nutzer", 400);
    psql(`insert into public.decisions(id, knowledge_object_id) values ('dec-1','ko-nutzerbindung');`);
    insKo("ko-relation", "vg-rel", "neu", "complete", 400);
    schliesseViaRpc("vg-rel", 400);
    psql(`insert into public.ko_relations(from_ko_id, to_ko_id, relation_type)
      values ('ko-aktiv-alt','ko-relation','related');`);
    insKo("ko-geschuetzt", "vg-geschuetzt", "neu", "complete", 400);
    schliesseViaRpc("vg-geschuetzt", 400);
    psql(`insert into public.helmut_store(id, data, updated_at) values
      (${lit(roh(6, hA))}, '{"version":1}'::jsonb, now() - interval '400 days');`);
    psql(`insert into public.ko_document_links(knowledge_object_id, raw_document_id)
      values ('ko-geschuetzt', ${lit(rid(6))});`);
    psql(`insert into public.helmut_ko_quellenfassungen
      (knowledge_object_id, ko_version, raw_document_id, raw_source_version_id,
       raw_source_version_sha256, quellen_count, manifest_sha256)
      values ('ko-geschuetzt', 1, ${lit(rid(6))}, ${lit(roh(6, hA))}, ${lit(hB)}, 1, ${lit(hB)});`);
    insKo("ko-matching-geschuetzt", "vg-matching", "neu", "complete", 400);
    schliesseViaRpc("vg-matching", 400);
    psql(`insert into public.matching_results(id, knowledge_object_id)
      values ('mr-geschuetzt','ko-matching-geschuetzt');`);
    insKo("ko-old2", "vg-old2", "neu", "complete", 120);
    schliesseViaRpc("vg-old2", 120);
    psql(`insert into public.ko_document_links(knowledge_object_id, raw_document_id)
      values ('ko-old2', ${lit(rid(7))});`);
    insKo("ko-dipbeleg-geschuetzt", "vg-dipbeleg-geschuetzt", "neu", "complete", 40);
    schliesseExakt("vg-dipbeleg-geschuetzt", 40,
      `automatik:dip-amtlich-v1|vorgang=777;beleg=${hC};gelesen=2025-01-01T00:00:00.000Z;grund=beratungsstand:Verkündet`);
    insKo("ko-rpc-test", "vg-rpc-test", "neu", "complete", 120);
    check("2.4 RPC idempotent: erster Abschlusszeitpunkt und Beleg bleiben erhalten",
      /^1\|abgeschlossen\|Erster Beleg$/.test(schliesseViaRpc("vg-rpc-test", 120, "Erster Beleg"))
      && /^1\|abgeschlossen\|Erster Beleg$/.test(
        psql(`select geaenderte_zeilen||'|'||status||'|'||abschluss_beleg
          from public.helmut_vorgang_abschliessen('vg-rpc-test', 'Zweiter Beleg', now());`)
      )
      && zahl(`select count(*) from public.knowledge_objects where id='ko-rpc-test'
        and abgeschlossen_am < now()-interval '119 days' and abschluss_korrigiert_am is not null`) === 1);
    const leerBeleg = psql("select * from public.helmut_vorgang_abschliessen('vg-rpc-test', '   ');", DB, { erwarteFehler: true });
    check("2.5 RPC verweigert fehlenden Beleg", /beleg-erforderlich/.test(leerBeleg.fehler || ""));
    insKo("ko-rpc-backdate", "vg-rpc-backdate", "neu", "complete", 5);
    const rueck = psql(`select * from public.helmut_vorgang_abschliessen(
      'vg-rpc-backdate', 'Beleg', now() - interval '40 days');`, DB, { erwarteFehler: true });
    check("2.5a Regulärer Abschluss verweigert Rückdatierung",
      /rueckdatierung-nur-korrektur/.test(rueck.fehler || "")
      && zahl("select count(*) from public.knowledge_objects where id='ko-rpc-backdate' and status='neu'") === 1);
    const zukunft = psql(`select * from public.helmut_vorgang_abschliessen(
      'vg-rpc-backdate', 'Beleg', now() + interval '1 hour');`, DB, { erwarteFehler: true });
    check("2.5b Regulärer Abschluss verweigert Zukunft",
      /zeitpunkt-in-zukunft/.test(zukunft.fehler || ""));
    const vorAbschluss = psql(`select * from public.helmut_vorgang_abschluss_korrigieren(
      'vg-rpc-backdate', 'Beleg', now() - interval '40 days', 'Korrektur');`, DB, { erwarteFehler: true });
    check("2.5c Korrektur verlangt bereits belegten Abschluss",
      /nicht-abgeschlossen/.test(vorAbschluss.fehler || ""));
    check("2.5d Regulärer Abschluss setzt aktuellen Zeitpunkt ohne Korrekturfelder",
      /^1\|abgeschlossen\|Beleg$/.test(schliesseAktuell("vg-rpc-backdate", "Beleg"))
      && zahl(`select count(*) from public.knowledge_objects where id='ko-rpc-backdate'
        and abgeschlossen_am > now()-interval '2 minutes'
        and abschluss_korrigiert_am is null and abschluss_korrektur_grund is null`) === 1);
    const leerGrund = psql(`select * from public.helmut_vorgang_abschluss_korrigieren(
      'vg-rpc-backdate', 'Korrigierter Beleg', now() - interval '40 days', '   ');`, DB, { erwarteFehler: true });
    check("2.5e Korrektur verlangt Begründung",
      /begruendung-erforderlich/.test(leerGrund.fehler || ""));
    check("2.5f Ausdrückliche Korrektur datiert mit Begründung/Beleg zurück",
      /^1\|abgeschlossen\|Korrigierter Beleg$/.test(
        korrigiereViaRpc("vg-rpc-backdate", 120, "Korrigierter Beleg", "Amtlicher Nachweis nachgetragen")
      )
      && zahl(`select count(*) from public.knowledge_objects where id='ko-rpc-backdate'
        and abgeschlossen_am < now()-interval '119 days'
        and abschluss_beleg='Korrigierter Beleg'
        and abschluss_korrektur_grund='Amtlicher Nachweis nachgetragen'
        and abschluss_korrigiert_am is not null`) === 1);
    insKo("ko-rpc-aktiv", "vg-rpc-aktiv", "neu", "complete", 40);
    psql(`insert into public.helmut_verstehen_reservierungen(vorgang_id, zustand, updated_at)
      values ('vg-rpc-aktiv', 'reserviert', now());`);
    const aktiv = psql("select * from public.helmut_vorgang_abschliessen('vg-rpc-aktiv', 'Beleg');", DB, { erwarteFehler: true });
    const aktivKorrektur = psql(`select * from public.helmut_vorgang_abschluss_korrigieren(
      'vg-rpc-aktiv', 'Beleg', now() - interval '1 day', 'Korrektur');`, DB, { erwarteFehler: true });
    check("2.6 RPC verweigert Abschluss/Korrektur bei aktiver Reservierung",
      /aktive-reservierung/.test(aktiv.fehler || "")
      && /aktive-reservierung/.test(aktivKorrektur.fehler || "")
      && zahl("select count(*) from public.knowledge_objects where id='ko-rpc-aktiv' and status='neu' and abgeschlossen_am is null") === 1);
    insKo("ko-ohne-zeit", "vg-ohne-zeit", "abgeschlossen", "complete", 400);
    for (const tage of [89, 90, 91]) {
      insKo(`ko-grenze-${tage}`, `vg-grenze-${tage}`, "neu", "complete", 400);
      schliesseExakt(`vg-grenze-${tage}`, tage);
    }
    insKo("ko-grenze-reserviert", "vg-grenze-reserviert", "neu", "complete", 400);
    schliesseExakt("vg-grenze-reserviert", 120);
    psql(`insert into public.helmut_verstehen_reservierungen(vorgang_id, zustand, updated_at)
      values ('vg-grenze-reserviert', 'offen', now());`);
    psql(`insert into public.helmut_jobs(id, job_type, idempotency_key, payload, status, due_at, first_due_at)
      values ('00000000-0000-4000-8000-000000000001', 'document_understanding', 'offener-job',
        ${lit(JSON.stringify({ dokumentIds: [rid(9)] }))}::jsonb, 'wartend', now(), now());`);
    psql(`insert into public.helmut_jobs(id, job_type, idempotency_key, status, finished_at, created_at, due_at, first_due_at, attempts, max_attempts, last_error)
      values
      ('00000000-0000-4000-8000-000000000010','source_fetch','alt-erledigt','erledigt', now() - interval '20 days', now() - interval '20 days', now() - interval '20 days', now() - interval '20 days', 1, 3, null),
      ('00000000-0000-4000-8000-000000000011','source_fetch','alt-erledigt-2','erledigt', now() - interval '16 days', now() - interval '16 days', now() - interval '16 days', now() - interval '16 days', 1, 3, null),
      ('00000000-0000-4000-8000-000000000012','source_fetch','alt-fehler','fehlgeschlagen', now() - interval '40 days', now() - interval '40 days', now() - interval '40 days', now() - interval '40 days', 3, 3, 'echt'),
      ('00000000-0000-4000-8000-000000000013','source_fetch','alt-wartend','wartend', null, now() - interval '40 days', now() - interval '40 days', now() - interval '40 days', 0, 3, null),
      ('00000000-0000-4000-8000-000000000014','source_fetch','alt-laeuft','laeuft', null, now() - interval '40 days', now() - interval '40 days', now() - interval '40 days', 1, 3, null),
      ('00000000-0000-4000-8000-000000000015','source_fetch','frisch-erledigt','erledigt', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days', now() - interval '2 days', 1, 3, null);`);
    psql(`insert into public.helmut_job_outbox(job_id) values
      ('00000000-0000-4000-8000-000000000010'), ('00000000-0000-4000-8000-000000000012');`);

    psql(`insert into public.helmut_store(id, data, updated_at) values
      (${lit(roh(10, hA))}, '{"version":1}'::jsonb, now() - interval '40 days'),
      (${lit(roh(4, hA))}, '{"version":1}'::jsonb, now() - interval '40 days'),
      ('main-quellenplan-2026-01-01', '{"zustand":"fertig"}'::jsonb, now() - interval '8 days'),
      ('main-quellenplan-2026-01-02', '{"zustand":"offen"}'::jsonb, now() - interval '8 days'),
      ('main-quellenplan-2026-12-24', '{"zustand":"fertig"}'::jsonb, now() - interval '1 day'),
      ('main-dipstand-123-' || ${lit(hA)}, '{"gelesenAm":"2026-01-01T00:00:00Z"}'::jsonb, now() - interval '40 days'),
      ('main-dipstand-123-' || ${lit(hB)}, '{"gelesenAm":"2026-02-01T00:00:00Z"}'::jsonb, now() - interval '5 days'),
      ('main-dipstand-456-' || ${lit(hA)}, '{"gelesenAm":"2025-01-01T00:00:00Z"}'::jsonb, now() - interval '400 days'),
      ('main-dipstand-777-' || ${lit(hC)}, '{"gelesenAm":"2025-01-01T00:00:00Z"}'::jsonb, now() - interval '40 days'),
      ('main-dipstand-777-' || ${lit(hD)}, '{"gelesenAm":"2026-02-01T00:00:00Z"}'::jsonb, now() - interval '5 days'),
      ('main-dipverkuendung-123-' || ${lit(hA)}, '{}'::jsonb, now() - interval '40 days'),
      ('main-dipverkuendung-123-' || ${lit(hB)}, '{}'::jsonb, now() - interval '40 days'),
      ('main-dipverkuendung-777-' || ${lit(hC)}, '{}'::jsonb, now() - interval '40 days'),
      ('main-dipverkuendung-999-' || ${lit(hA)}, '{}'::jsonb, now() - interval '40 days'),
      ('main-bt-terminstand-' || ${lit(hA)}, '{"sourceId":"bt-1","retrievedAt":"2026-01-01T00:00:00Z"}'::jsonb, now() - interval '40 days'),
      ('main-bt-terminstand-' || ${lit(hB)}, '{"sourceId":"bt-1","retrievedAt":"2026-02-01T00:00:00Z"}'::jsonb, now() - interval '5 days'),
      ('main-bt-terminstand-' || ${lit(hA.replaceAll('a','c'))}, '{"sourceId":"bt-2","retrievedAt":"2025-01-01T00:00:00Z"}'::jsonb, now() - interval '400 days'),
      ('main-bt-terminstand-' || ${lit(hA.replaceAll('a','f'))}, '{"sourceId":"bt-4","retrievedAt":"2026-03-01T00:00:00Z"}'::jsonb, now() - interval '40 days'),
      ('main-bt-terminstand-' || ${lit(hA.replaceAll('a','0'))}, '{"sourceId":"bt-4","retrievedAt":"2026-03-01T00:00:00Z"}'::jsonb, now() - interval '40 days'),
      ('main-bt-terminstand-' || ${lit(hA.replaceAll('a','9'))}, '{"sourceId":"bt-4","retrievedAt":"2025-01-01T00:00:00Z"}'::jsonb, now() - interval '40 days'),
      ('main-bt-originalteil-' || ${lit(hA)} || '-' || ${lit(hB)}, '{"sourceId":"bt-2"}'::jsonb, now() - interval '8 days'),
      ('main-bt-originalteil-' || ${lit(hB)} || '-' || ${lit(hA)}, '{"sourceId":"bt-3"}'::jsonb, now() - interval '8 days'),
      ('main-bt-listennachweis-' || ${lit(hA)}, '{}'::jsonb, now() - interval '40 days'),
      ('main-bt-listennachweis-' || ${lit(hB)}, '{}'::jsonb, now() - interval '40 days'),
      ('main-quellenfaelligkeit-00000000-0000-4000-8000-000000000101', '{"ergebnis":{"rohIds":[]}}'::jsonb, now() - interval '40 days'),
      ('main-quellenfaelligkeit-00000000-0000-4000-8000-000000000012', '{"ergebnis":{"rohIds":[]}}'::jsonb, now() - interval '40 days'),
      ('main-quellenfaelligkeit-00000000-0000-4000-8000-000000000102', ${lit(JSON.stringify({ ergebnis: { rohIds: [rid(4)] } }))}::jsonb, now() - interval '40 days'),
      (${lit("main-artikelkontext-" + hA)}, ${lit(JSON.stringify({ zustand: "belegt", beleg: { dokumentId: rid(108) } }))}::jsonb, now() - interval '40 days'),
      (${lit("main-artikelkontext-" + hB)}, ${lit(JSON.stringify({ zustand: "belegt", beleg: { dokumentId: rid(4) } }))}::jsonb, now() - interval '40 days'),
      ('main-artikelkontext-' || ${lit(hA.replaceAll('a','d'))}, '{"zustand":"luecke","reason":"test"}'::jsonb, now() - interval '40 days'),
      ('main-artikelkontext-' || ${lit(hB.replaceAll('b','e'))}, '{"zustand":"reserviert"}'::jsonb, now() - interval '40 days');`);
    psql(`insert into public.helmut_jobs(id, job_type, idempotency_key, payload, status, due_at, first_due_at)
      values ('00000000-0000-4000-8000-000000000020', 'source_fetch', 'bt-offen',
        '{"quelle":{"id":"bt-3"}}'::jsonb, 'laeuft', now(), now());`);

    const vorher = {
      telemetrie: zahl("select count(*) from public.source_crawl_telemetry"),
      gate: zahl("select count(*) from public.gate_shadow_events"),
      prozess: zahl("select count(*) from public.process_runs"),
      crawl: zahl("select count(*) from public.crawl_runs"),
      briefings: zahl("select count(*) from public.briefings"),
      llm: zahl("select count(*) from public.llm_usage"),
      kos: zahl("select count(*) from public.knowledge_objects"),
      raws: zahl("select count(*) from public.raw_documents"),
      store: zahl("select count(*) from public.helmut_store"),
      jobs: zahl("select count(*) from public.helmut_jobs"),
      outbox: zahl("select count(*) from public.helmut_job_outbox"),
      reserv: zahl("select count(*) from public.helmut_verstehen_reservierungen")
    };
    check("2.1 Synthetischer Bestand angelegt",
      vorher.telemetrie === 13 && vorher.gate === 8 && vorher.raws >= 13 && vorher.jobs >= 7);

    abschnitt("3 · Trockenlauf ist Standard und rein lesend");
    const uebersicht = psql(`select klasse||'|'||kandidaten from public.helmut_retention_uebersicht(${lit(JETZT)}) order by klasse;`);
    const karten = Object.fromEntries(uebersicht.split("\n").filter(Boolean).map((z) => z.split("|")));
    check("3.1 Vorschau nennt erwartete Kandidatenzahlen",
      Number(karten.source_crawl_telemetry) === 11 && Number(karten.gate_shadow_events) === 6
      && Number(karten.process_runs) === 6 && Number(karten.crawl_runs) === 5
      && Number(karten.briefings) === 2 && Number(karten.llm_usage) === 2
      && Number(karten.knowledge_objects) === 5
      && Number(karten.helmut_store_quellenplan) === 1
      && Number(karten.helmut_store_rohstand) === 0,
      JSON.stringify(karten));
    check("3.2 Vorschau enthält keine Inhalte", !/alter artikeltext/.test(uebersicht));
    let geloeschtTrocken = 0;
    for (const klasse of ["source_crawl_telemetry", "gate_shadow_events", "process_runs", "crawl_runs",
      "briefings", "llm_usage", "verstehen_artikelinhalte", "knowledge_objects", "raw_documents",
      "helmut_store_quellenplan", "helmut_store_rohstand", "helmut_store_dipstand",
      "helmut_store_dipverkuendung", "helmut_store_bt_terminstand", "helmut_store_bt_originalteil",
      "helmut_store_bt_listennachweis", "helmut_store_quellenfaelligkeit", "helmut_store_artikelkontext"]) {
      const r = psql(`select trockenlauf||'|'||geloescht from public.helmut_retention_bereinigen(${lit(klasse)});`).split("|");
      if (r[0] !== "t" && r[0] !== "true") check(`3.3 Trockenlauf ${klasse}`, false, r.join("|"));
      geloeschtTrocken += Number(r[1]);
    }
    check("3.3 Alle 18 Klassen standardmäßig Trockenlauf, 0 gelöscht", geloeschtTrocken === 0);
    const nachTrocken = Object.fromEntries(Object.keys(vorher).map((k) => [k, null]));
    nachTrocken.telemetrie = zahl("select count(*) from public.source_crawl_telemetry");
    nachTrocken.gate = zahl("select count(*) from public.gate_shadow_events");
    nachTrocken.kos = zahl("select count(*) from public.knowledge_objects");
    nachTrocken.raws = zahl("select count(*) from public.raw_documents");
    nachTrocken.store = zahl("select count(*) from public.helmut_store");
    check("3.4 Trockenlauf hat nichts verändert",
      nachTrocken.telemetrie === vorher.telemetrie && nachTrocken.gate === vorher.gate
      && nachTrocken.kos === vorher.kos && nachTrocken.raws === vorher.raws
      && nachTrocken.store === vorher.store);

    abschnitt("4 · Transaktionsabbruch (Rollback) verliert/ändert nichts");
    psql(`begin;
      select public.helmut_retention_bereinigen('source_crawl_telemetry', false, 5, ${lit(JETZT)});
      rollback;`);
    check("4.1 Abbruch mitten im Lauf rollt den Batch vollständig zurück",
      zahl("select count(*) from public.source_crawl_telemetry") === vorher.telemetrie);
    const unbekannt = psql("select public.helmut_retention_bereinigen('gibt_es_nicht', false, 5);", DB, { erwarteFehler: true });
    check("4.2 Unbekannte Klasse bricht ab", /unbekannte-klasse/.test(unbekannt.fehler || ""));

    abschnitt("5 · Atomare Bereinigung mit Batchgrenze");
    const b1 = psql(`select geloescht from public.helmut_retention_bereinigen('source_crawl_telemetry', false, 2, ${lit(JETZT)});`);
    check("5.1 Batchgrenze 2 wird eingehalten", Number(b1) === 2 && Number(b1) <= 2);
    const klassen = ["source_crawl_telemetry", "gate_shadow_events", "process_runs", "crawl_runs",
      "briefings", "llm_usage", "verstehen_artikelinhalte", "knowledge_objects", "raw_documents",
      "helmut_store_quellenplan", "helmut_store_rohstand", "helmut_store_dipstand",
      "helmut_store_dipverkuendung", "helmut_store_bt_terminstand", "helmut_store_bt_originalteil",
      "helmut_store_bt_listennachweis", "helmut_store_quellenfaelligkeit", "helmut_store_artikelkontext"];
    let gesamt = 0;
    for (const klasse of klassen) {
      for (let runde = 0; runde < 20; runde += 1) {
        const g = Number(psql(`select geloescht from public.helmut_retention_bereinigen(${lit(klasse)}, false, 50, ${lit(JETZT)});`));
        gesamt += g;
        if (g < 50) break;
        if (runde === 19) check(`5.2 Batchschleife ${klasse}`, false, "nicht beendet");
      }
    }
    for (let runde = 0; runde < 10; runde += 1) {
      const g = Number(psql("select geloescht from public.helmut_jobs_bereinigen(14, false, 50);"));
      gesamt += g;
      if (g === 0) break;
    }
    check("5.3 Es wurden Zeilen kontrolliert gelöscht", gesamt > 30, `gelöscht=${gesamt}`);

    abschnitt("6 · Schutz und Vollständigkeit der Fachdaten");
    check("6.1 Telemetrie nur über 30 Tage gelöscht",
      zahl("select count(*) from public.source_crawl_telemetry") === 2
      && zahl("select count(*) from public.gate_shadow_events") === 2
      && zahl("select count(*) from public.crawl_runs") === 2
      && zahl("select count(*) from public.process_runs where run_id like 'alt-%'") === 1
      && zahl("select count(*) from public.process_runs where run_id='frisch'") === 1);
    check("6.1a Telemetrie-Grenzfälle: 29/30 Tage bleiben, 31 Tage wird gelöscht",
      zahl(`select count(*) from public.source_crawl_telemetry where created_at >= ${vor(30)}`) === 2
      && zahl(`select count(*) from public.gate_shadow_events where created_at >= ${vor(30)}`) === 2
      && zahl(`select count(*) from public.crawl_runs where created_at >= ${vor(30)}`) === 2
      && zahl("select count(*) from public.process_runs where run_id in ('grenze-29','grenze-30')") === 2
      && zahl("select count(*) from public.process_runs where run_id='grenze-31'") === 0);
    check("6.2 Laufender process_run bleibt",
      zahl("select count(*) from public.process_runs where run_id='alt-running' and status='running'") === 1);
    check("6.3 Briefings-Grenzfälle: 89/90 Tage bleiben, 91 Tage wird gelöscht",
      zahl("select count(*) from public.briefings") === 4
      && zahl("select count(*) from public.briefings where id in ('bf-89-a','bf-90-a','bf-frisch-a','bf-frisch-b')") === 4
      && zahl("select count(*) from public.briefings where id in ('bf-91-a','bf-91-b')") === 0);
    check("6.4 llm_usage-Grenzfälle: 364/365 Tage bleiben, 366/400 Tage wird gelöscht",
      zahl("select count(*) from public.llm_usage") === 2
      && zahl("select count(*) from public.llm_usage where id in ('frisch-364','frisch-365')") === 2
      && zahl("select count(*) from public.llm_usage where id in ('alt-366','alt-400')") === 0);
    check("6.5 Artikelinhalte terminaler Reservierungen geleert",
      psql("select count(*) from public.helmut_verstehen_reservierungen where vorgang_id in ('rv-fertig-alt','rv-aufgegeben-alt') and artikel_inhalt is null") === "2"
      && psql("select count(*) from public.helmut_verstehen_reservierungen where vorgang_id='rv-fertig-alt' and verworfene_artikelinhalte = '{\"verworfen\"}'::text[]") === "1");
    check("6.6 Unbekannte/offene/reservierte/frische Reservierungen unverändert",
      psql("select count(*) from public.helmut_verstehen_reservierungen where vorgang_id in ('rv-unbekannt-alt','rv-offen-alt','rv-reserviert-alt','rv-fertig-frisch') and artikel_inhalt is not null") === "4");

    check("6.7 Alter abgeschlossener Vorgang samt Quelle/Findings gelöscht",
      zahl("select count(*) from public.knowledge_objects where id='ko-old'") === 0
      && zahl("select count(*) from public.knowledge_objects where id='ko-old2'") === 0
      && zahl("select count(*) from public.knowledge_objects where id='ko-rpc-test'") === 0
      && zahl("select count(*) from public.knowledge_objects where id='ko-rpc-backdate'") === 0
      && zahl("select count(*) from public.knowledge_objects where id='ko-grenze-91'") === 0
      && zahl(`select count(*) from public.raw_documents where id in (${lit(rid(1))},${lit(rid(7))})`) === 0
      && zahl(`select count(*) from public.document_findings where raw_document_id=${lit(rid(1))}`) === 0);
    check("6.7b KO-Grenzfälle 89/90 Tage bleiben erhalten",
      zahl("select count(*) from public.knowledge_objects where id in ('ko-grenze-89','ko-grenze-90')") === 2);
    check("6.8 Aktiver alter Vorgang und verknüpftes Rohdokument bleiben",
      zahl("select count(*) from public.knowledge_objects where id='ko-aktiv-alt'") === 1
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(2))}`) === 1);
    check("6.9 Pending/failed/frisch/Nutzerbindung/Relation/Familie bleiben",
      zahl("select count(*) from public.knowledge_objects where id in ('ko-pending-alt','ko-failed-alt','ko-frisch-zu','ko-nutzerbindung','ko-relation','ko-familie-a','ko-familie-b')") === 7);
    check("6.9b Status ohne Abschlusszeitpunkt/Beleg bleibt geschützt",
      zahl("select count(*) from public.knowledge_objects where id='ko-ohne-zeit'") === 1
      && zahl("select count(*) from public.knowledge_objects where id='ko-rpc-aktiv' and status='neu'") === 1
      && zahl("select count(*) from public.knowledge_objects where id='ko-grenze-reserviert'") === 1);
    check("6.9c matching_results schützt KO und bleibt erhalten",
      zahl("select count(*) from public.knowledge_objects where id='ko-matching-geschuetzt'") === 1
      && zahl("select count(*) from public.matching_results where id='mr-geschuetzt'") === 1);
    check("6.10 Geschützter Vorgang mit Quellenfassung bleibt vollständig",
      zahl("select count(*) from public.knowledge_objects where id='ko-geschuetzt'") === 1
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(6))}`) === 1
      && zahl(`select count(*) from public.helmut_ko_quellenfassungen where knowledge_object_id='ko-geschuetzt'`) === 1
      && zahl(`select count(*) from public.helmut_store where id=${lit(roh(6, hA))}`) === 1);
    check("6.11 Rohdokument eines offenen Auftrags bleibt",
      zahl(`select count(*) from public.raw_documents where id=${lit(rid(9))}`) === 1
      && zahl(`select count(*) from public.knowledge_objects where id='ko-aktiv-alt'`) === 1);
    check("6.12 Altes ungebundenes Rohdokument gelöscht, frisches bleibt",
      zahl(`select count(*) from public.raw_documents where id=${lit(rid(8))}`) === 0
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(4))}`) === 1);
    check("6.12a Rohdokument-Grenzfälle: 29/30 Tage bleiben, 31 Tage wird gelöscht",
      zahl(`select count(*) from public.raw_documents where id=${lit(rid(20))}`) === 1
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(21))}`) === 1
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(22))}`) === 0);
    check("6.13 Queue: alte erledigte + Outbox gelöscht, Fehler/wartend/laufend/frisch bleiben",
      zahl("select count(*) from public.helmut_jobs where idempotency_key in ('alt-erledigt','alt-erledigt-2')") === 0
      && zahl("select count(*) from public.helmut_jobs where idempotency_key in ('alt-fehler','alt-wartend','alt-laeuft','frisch-erledigt','offener-job','bt-offen')") === 6
      && zahl("select count(*) from public.helmut_job_outbox where job_id='00000000-0000-4000-8000-000000000010'") === 0
      && zahl("select count(*) from public.helmut_job_outbox where job_id='00000000-0000-4000-8000-000000000012'") === 1);

    const store = (id) => zahl(`select count(*) from public.helmut_store where id=${lit(id)}`);
    check("6.14 Quellenplan: fertig alt weg, offen und frisch bleiben",
      store("main-quellenplan-2026-01-01") === 0 && store("main-quellenplan-2026-01-02") === 1
      && store("main-quellenplan-2026-12-24") === 1);
    check("6.15 Rohstand: unreferenziert alt weg, Referenz/FK und frisches Rohdokument geschützt",
      store(roh(10, hA)) === 0 && store(roh(6, hA)) === 1 && store(roh(4, hA)) === 1);
    check("6.16 DIP: überholter Stand weg, jüngster/letzter und Zusatz bleiben",
      store(`main-dipstand-123-${hA}`) === 0 && store(`main-dipstand-123-${hB}`) === 1
      && store(`main-dipstand-456-${hA}`) === 1 && store(`main-dipverkuendung-123-${hA}`) === 0
      && store(`main-dipverkuendung-123-${hB}`) === 1
      && store(`main-dipverkuendung-999-${hA}`) === 0);
    check("6.16b Abschlussbeleg schützt referenzierte DIP-Basis und Verkündungszusatz",
      store(`main-dipstand-777-${hC}`) === 1 && store(`main-dipstand-777-${hD}`) === 1
      && store(`main-dipverkuendung-777-${hC}`) === 1
      && zahl(`select count(*) from public.knowledge_objects where id='ko-dipbeleg-geschuetzt'`) === 1);
    check("6.17 Bundestagstermine: überholter Stand weg, jüngster/letzter bleiben",
      store(`main-bt-terminstand-${hA}`) === 0 && store(`main-bt-terminstand-${hB}`) === 1
      && store(`main-bt-terminstand-${hA.replaceAll("a", "c")}`) === 1
      && store(`main-bt-terminstand-${hA.replaceAll("a", "f")}`) === 1
      && store(`main-bt-terminstand-${hA.replaceAll("a", "0")}`) === 1
      && store(`main-bt-terminstand-${hA.replaceAll("a", "9")}`) === 0);
    check("6.18 Originalteil: alter Teil ohne offenen Auftrag weg, mit offenem Auftrag bleibt",
      store(`main-bt-originalteil-${hA}-${hB}`) === 0
      && store(`main-bt-originalteil-${hB}-${hA}`) === 1);
    check("6.19 Listennachweis: verwaist weg, mit zugehörigem Stand bleibt",
      store(`main-bt-listennachweis-${hA}`) === 0 && store(`main-bt-listennachweis-${hB}`) === 1);
    check("6.20 Quellenfälligkeit: ohne Auftrag/Rohdokument weg, mit Auftrag oder Rohdokument bleibt",
      store("main-quellenfaelligkeit-00000000-0000-4000-8000-000000000101") === 0
      && store("main-quellenfaelligkeit-00000000-0000-4000-8000-000000000012") === 1
      && store("main-quellenfaelligkeit-00000000-0000-4000-8000-000000000102") === 1);
    check("6.21 Artikelkontext: belegter ohne Rohdokument weg, gebunden/negativ/reserviert bleibt",
      store(`main-artikelkontext-${hA}`) === 0 && store(`main-artikelkontext-${hB}`) === 1
      && store(`main-artikelkontext-${hA.replaceAll("a", "d")}`) === 1
      && store(`main-artikelkontext-${hB.replaceAll("b", "e")}`) === 1);

    abschnitt("7 · Idempotenz und Wiederholung");
    const nachlauf = Object.fromEntries(["source_crawl_telemetry", "gate_shadow_events", "process_runs",
      "crawl_runs", "briefings", "llm_usage", "verstehen_artikelinhalte", "knowledge_objects",
      "raw_documents", "helmut_store_quellenplan", "helmut_store_rohstand", "helmut_store_dipstand",
      "helmut_store_dipverkuendung", "helmut_store_bt_terminstand", "helmut_store_bt_originalteil",
      "helmut_store_bt_listennachweis", "helmut_store_quellenfaelligkeit", "helmut_store_artikelkontext"]
      .map((k) => [k, Number(psql(`select geloescht from public.helmut_retention_bereinigen(${lit(k)}, false, 50, ${lit(JETZT)});`))]));
    check("7.1 Zweiter Lauf löscht nichts mehr",
      Object.values(nachlauf).every((n) => n === 0), JSON.stringify(nachlauf));
    check("7.2 Queue-Wiederholung löscht nichts mehr",
      Number(psql("select geloescht from public.helmut_jobs_bereinigen(14, false, 50);")) === 0);

    abschnitt("7b · KO-Batchgrenze zerschneidet keine Familie/Relation");
    insKo("ko-batch-paar-a", "vg-batch-paar-a", "neu", "complete", 120);
    schliesseViaRpc("vg-batch-paar-a", 120);
    insKo("ko-batch-paar-b", "vg-batch-paar-b", "neu", "complete", 120);
    schliesseViaRpc("vg-batch-paar-b", 120);
    psql(`insert into public.ko_relations(from_ko_id, to_ko_id, relation_type)
      values ('ko-batch-paar-a','ko-batch-paar-b','related');`);
    check("7b.1 Kandidatenlimit 1 liefert das vollständige Relationspaar",
      zahl(`select count(*) from public.helmut_retention_kandidaten('knowledge_objects', ${lit(JETZT)}, 1)`) === 2);
    check("7b.2 Bereinigung mit max_zeilen=1 löscht das Paar atomar (geloescht=2)",
      psql(`select kandidaten||'|'||geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 1, ${lit(JETZT)})`) === "2|2"
      && zahl("select count(*) from public.knowledge_objects where id in ('ko-batch-paar-a','ko-batch-paar-b')") === 0);
    insKo("ko-batch-familie-a", "vg-batch-familie", "neu", "complete", 120);
    insKo("ko-batch-familie-b", "vg-batch-familie", "neu", "complete", 120);
    schliesseViaRpc("vg-batch-familie", 120);
    check("7b.3 Kandidatenlimit 1 liefert die vollständige Vorgangsfamilie",
      zahl(`select count(*) from public.helmut_retention_kandidaten('knowledge_objects', ${lit(JETZT)}, 1)`) === 2);
    check("7b.4 Bereinigung mit max_zeilen=1 löscht die Familie atomar (geloescht=2)",
      psql(`select kandidaten||'|'||geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 1, ${lit(JETZT)})`) === "2|2"
      && zahl("select count(*) from public.knowledge_objects where id in ('ko-batch-familie-a','ko-batch-familie-b')") === 0);
    check("7b.5 Danach ist die Klasse erschöpft (0 Kandidaten, 0 gelöscht)",
      psql(`select kandidaten||'|'||geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 1, ${lit(JETZT)})`) === "0|0");

    abschnitt("8 · Mandantentrennung und Datenschutz");
    check("8.1 Alte Briefings beider Mandanten nur nach Frist gelöscht, frische getrennt erhalten",
      zahl("select count(*) from public.briefings where user_id='mandat-a'") === 3
      && zahl("select count(*) from public.briefings where user_id='mandat-b'") === 1);
    check("8.2 Funktionen nur für service_role ausführbar",
      psql(`select bool_and(has_function_privilege('service_role', oid, 'execute')
        and not has_function_privilege('anon', oid, 'execute')
        and not has_function_privilege('authenticated', oid, 'execute'))
        from pg_proc where pronamespace='public'::regnamespace
          and (proname like 'helmut_retention_%' or proname in ('helmut_vorgang_abschliessen','helmut_vorgang_abschluss_korrigieren'));`) === "t");
    check("8.3 Keine Retention-Funktion ist SECURITY DEFINER",
      psql("select bool_and(not prosecdef) from pg_proc where pronamespace='public'::regnamespace and (proname like 'helmut_retention_%' or proname in ('helmut_vorgang_abschliessen','helmut_vorgang_abschluss_korrigieren'));") === "t");

    abschnitt("9 · Optionale Tabelle public.crawl_runs fehlt");
    psql(`create database ${DB_OHNE} template ${DB};`, "postgres");
    angelegtOhne = true;
    psql("drop table public.crawl_runs;", DB_OHNE);
    check("9.1 Schema ohne crawl_runs angelegt (Tabelle fehlt)",
      psql("select to_regclass('public.crawl_runs') is null;", DB_OHNE) === "t");
    psql(`insert into public.source_crawl_telemetry(created_at) values
      (${vor(31)}), (${vor(31)}), (${vor(1)});`, DB_OHNE);
    const uebersichtOhne = psql(`select klasse||'|'||kandidaten from public.helmut_retention_uebersicht(${lit(JETZT)}) order by klasse;`, DB_OHNE);
    const kartenOhne = Object.fromEntries(uebersichtOhne.split("\n").filter(Boolean).map((z) => z.split("|")));
    check("9.2 Übersicht zählt crawl_runs mit 0 und andere Klassen normal",
      Object.keys(kartenOhne).length === 18 && Number(kartenOhne.crawl_runs) === 0
      && Number(kartenOhne.source_crawl_telemetry) === 2, JSON.stringify(kartenOhne));
    const hKand = psqlStderr("select * from public.helmut_retention_kandidaten('crawl_runs');", DB_OHNE);
    const hBatch = psqlStderr("select trockenlauf||'|'||kandidaten||'|'||geloescht from public.helmut_retention_bereinigen('crawl_runs', false, 50);", DB_OHNE);
    check("9.3 Hinweis bei fehlender Tabelle, Batch liefert 0/0 ohne Fehler",
      /klasse crawl_runs uebersprungen \(public\.crawl_runs fehlt\)/.test(hKand.err)
      && /klasse crawl_runs uebersprungen \(public\.crawl_runs fehlt\)/.test(hBatch.err)
      && /^(f|false)\|0\|0$/.test(hBatch.out) && hKand.out === "");
    let trockenFehler = 0, trockenGeloescht = 0;
    for (const klasse of klassen) {
      const r = psql(`select trockenlauf||'|'||geloescht from public.helmut_retention_bereinigen(${lit(klasse)});`, DB_OHNE).split("|");
      if (r[0] !== "t" && r[0] !== "true") trockenFehler += 1;
      trockenGeloescht += Number(r[1]);
    }
    check("9.4 Trockenlauf aller 18 Klassen scheitert ohne crawl_runs nicht und löscht nichts",
      trockenFehler === 0 && trockenGeloescht === 0);
    const ohneLauf = Object.fromEntries(klassen.map((k) => [k,
      Number(psql(`select geloescht from public.helmut_retention_bereinigen(${lit(k)}, false, 50, ${lit(JETZT)});`, DB_OHNE))]));
    check("9.5 Batch aller 18 Klassen läuft weiter; andere Klasse löscht, crawl_runs bleibt 0",
      ohneLauf.source_crawl_telemetry === 2 && ohneLauf.crawl_runs === 0
      && zahl(`select count(*) from public.source_crawl_telemetry where created_at < ${vor(30)}`, DB_OHNE) === 0);
    psql("create table public.crawl_runs (id bigint primary key);", DB_OHNE);
    const kaputtK = psql("select * from public.helmut_retention_kandidaten('crawl_runs');", DB_OHNE, { erwarteFehler: true });
    const kaputtB = psql("select * from public.helmut_retention_bereinigen('crawl_runs', false, 50);", DB_OHNE, { erwarteFehler: true });
    check("9.6 Vorhandene kaputte Tabelle wird nicht still übersprungen",
      /created_at/.test(kaputtK.fehler || "") && /created_at/.test(kaputtB.fehler || ""));

    console.log(`\nPASS ${pass}  FAIL ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    if (angelegtOhne) {
      try { psql(`drop database if exists ${DB_OHNE} with (force);`, "postgres"); } catch { /* best effort */ }
    }
    if (angelegt) {
      try { psql(`drop database if exists ${DB} with (force);`, "postgres"); } catch { /* best effort */ }
    }
  }
}

main().catch((error) => {
  console.error("TESTLAUF-FEHLER Retention-Datenbank:", String(error.stderr || error.message || error).slice(0, 800));
  process.exitCode = 1;
});
