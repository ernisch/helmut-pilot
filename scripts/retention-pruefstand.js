"use strict";

// Lokaler Prüfstands-Helfer für Retention-Datenbanktests und Speichermessung.
// Nutzt ausschließlich die vorhandene PostgreSQL-Werkzeugkette (psql) und eine
// kurzlebige, zufällig benannte synthetische Datenbank. Keine Production-Zugriffe.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const MIGRATION_DIR = path.join(ROOT, "supabase", "migrations");

function konfiguration() {
  const host = process.env.HELMUT_TEST_PG_HOST || "";
  if (!host) return null;
  return {
    host,
    port: String(process.env.HELMUT_TEST_PG_PORT || "5433"),
    user: process.env.HELMUT_TEST_PG_USER || "postgres",
    passwort: process.env.PGPASSWORD || ""
  };
}

function psql(cfg, db, sql, { datei = null, timeout = 300000, role = null } = {}) {
  const args = ["-X", "-q", "-h", cfg.host, "-p", cfg.port, "-U", cfg.user,
    "-d", db, "-tA", "-v", "ON_ERROR_STOP=1"];
  if (role) args.push("-c", `set role ${role}`);
  if (datei) args.push("-f", datei); else args.push("-c", sql);
  return execFileSync("psql", args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: { PATH: process.env.PATH, LANG: process.env.LANG || "C", TZ: "UTC",
      ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) },
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

function migrationsListe() {
  // Dieselbe kanonische Liste wie der lokale Quellenprüfstand; danach alle
  // neueren Vorwärtsmigrationen mit 14-stelligem Zeitstempel.
  const quelle = fs.readFileSync(path.join(ROOT, "scripts", "quellen-pruefstand-datenbank.js"), "utf8");
  const m = /const MIGRATIONEN = Object\.freeze\(\[([\s\S]*?)\]\);/m.exec(quelle);
  if (!m) throw Error("migrationsliste-nicht-gefunden");
  const liste = [...m[1].matchAll(/"([^"]+\.sql)"/g)].map((x) => x[1]);
  const letzte = liste[liste.length - 1];
  const neuere = fs.readdirSync(MIGRATION_DIR)
    .filter((n) => /^\d{14}_[a-z0-9_]+\.sql$/.test(n) && n > letzte)
    .sort();
  return [...liste, ...neuere];
}

async function datenbankAnlegen(cfg, db, { vorMigration = null } = {}) {
  psql(cfg, "postgres", `drop database if exists ${db} with (force);`);
  psql(cfg, "postgres", `create database ${db};`);
  // Die Vollschema-Migrationen prüfen an mehreren Stellen den Rolleneigentümer
  // `postgres` (CI verbindet als Superuser `helmut`). Rolle bei Bedarf anlegen
  // und Schema/Migrationen unter dieser Rolle anwenden; lokal mit
  // HELMUT_TEST_PG_USER=postgres ist das erwartungsgemäß ein No-Op.
  psql(cfg, "postgres", `do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'postgres') then
      create role postgres superuser nologin;
    end if;
  end $$;`);
  psql(cfg, db, `
    do $$ begin
      if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
    end $$;
    grant usage on schema public to service_role;
    alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
    alter default privileges in schema public grant usage, select on sequences to service_role;
    alter default privileges in schema public grant execute on functions to service_role;
    create schema auth;
    grant usage on schema auth to authenticated, service_role;
    create function auth.jwt() returns jsonb language sql stable as $jwt$
      select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
    $jwt$;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key, user_id uuid not null references auth.users(id),
      created_at timestamptz, updated_at timestamptz, not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $uid$
      select nullif(auth.jwt() ->> 'sub', '')::uuid
    $uid$;
  `, { role: "postgres" });
  // CI-PostgreSQL bringt kein pgvector mit. Für die Retention sind nur die
  // relationalen Tabellen/Constraints relevant; der Vektor-Teil aus schema.sql
  // wird dann durch einen jsonb-Stub ersetzt, damit derselbe vollständige
  // Schema-/Migrationspfad ohne stillen Skip laufen kann. Lokal mit pgvector
  // bleibt schema.sql unverändert.
  const hatVektor = process.env.HELMUT_RETENTION_TEST_OHNE_PGVECTOR === "1"
    ? "f"
    : psql(cfg, db, "select exists(select 1 from pg_available_extensions where name='vector')");
  const schemaPfad = path.join(ROOT, "supabase", "schema.sql");
  if (hatVektor === "t") {
    psql(cfg, db, null, { datei: schemaPfad, role: "postgres" });
  } else {
    let basis = fs.readFileSync(schemaPfad, "utf8");
    basis = basis.replace(/create extension if not exists vector;/g,
      "-- pgvector unavailable: relational retention test uses jsonb stub");
    basis = basis.replace(/embedding vector\(256\)/g, "embedding jsonb");
    basis = basis.replace(/create index if not exists knowledge_objects_embedding_idx[\s\S]*?;\n/g,
      "-- ivfflat index unavailable without pgvector\n");
    basis = basis.replace(/create or replace function public\.match_knowledge_objects\([\s\S]*?\n\$\$;\n/g,
      "-- match_knowledge_objects unavailable without pgvector (not used by retention)\n");
    const tmp = path.join(os.tmpdir(), `${db}-schema-ohne-pgvector.sql`);
    fs.writeFileSync(tmp, basis);
    try {
      psql(cfg, db, null, { datei: tmp, role: "postgres" });
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    }
  }
  for (const datei of migrationsListe()) {
    try {
      if (vorMigration) vorMigration(datei);
      psql(cfg, db, null, { datei: path.join(MIGRATION_DIR, datei), role: "postgres" });
    } catch (error) {
      const stderr = String(error.stderr || "");
      const zeile = stderr.split("\n").find((z) => z.startsWith("ERROR:")) || stderr.slice(0, 200);
      throw Error(`migration-fehler:${datei}:${zeile}`);
    }
  }
  psql(cfg, db, `insert into public.helmut_store(id, data)
    values ('main-auth', '{"users":[],"sessions":[]}'::jsonb) on conflict (id) do nothing;`);
}

function datenbankEntfernen(cfg, db) {
  try { psql(cfg, "postgres", `drop database if exists ${db} with (force);`); } catch { /* best effort */ }
}

function neueKennung(prefix = "helmut_retention_test") {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

function groesseBytes(datei) {
  try {
    const info = fs.lstatSync(datei);
    if (info.isSymbolicLink()) return 0;
    if (!info.isDirectory()) return info.size;
    let summe = 0;
    for (const name of fs.readdirSync(datei)) summe += groesseBytes(path.join(datei, name));
    return summe;
  } catch { return 0; }
}

function messung(cfg, db) {
  const dbBytes = Number(psql(cfg, db, "select pg_database_size(current_database())"));
  const relationen = psql(cfg, db, `
    select coalesce(sum(case when c.relkind in ('r','p','m') then pg_relation_size(c.oid) else 0 end), 0),
           coalesce(sum(case when c.relkind = 'i' then pg_relation_size(c.oid) else 0 end), 0),
           coalesce(sum(case when c.relkind in ('r','p') then pg_total_relation_size(c.oid) else 0 end), 0)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public';`).split("|").map(Number);
  const tabellenBytes = relationen[0];
  const indexBytes = relationen[1];
  const gesamtBytes = relationen[2];
  const tabellen = Number(psql(cfg, db, `
    select count(*) from pg_stat_user_tables;`));
  const zeilen = Number(psql(cfg, db, `
    select coalesce(sum(n_live_tup), 0) from pg_stat_user_tables;`));
  const toteZeilen = Number(psql(cfg, db, `
    select coalesce(sum(n_dead_tup), 0) from pg_stat_user_tables;`));
  const datenVerzeichnis = psql(cfg, db, "show data_directory");
  const walBytes = groesseBytes(path.join(datenVerzeichnis, "pg_wal"));
  const datenBytes = groesseBytes(path.join(datenVerzeichnis, "base"));
  return {
    dbBytes,
    tabellenBytes,
    indexBytes,
    toastBytes: Math.max(0, gesamtBytes - tabellenBytes - indexBytes),
    relationenGesamtBytes: gesamtBytes,
    tabellenAnzahl: tabellen,
    liveTupel: zeilen,
    deadTupel: toteZeilen,
    walBytes,
    datenverzeichnisBytes: datenBytes
  };
}

function vacuum(cfg, db, { full = false } = {}) {
  if (full) {
    psql(cfg, db, "vacuum (full, analyze);", { timeout: 10 * 60 * 1000 });
  } else {
    psql(cfg, db, "vacuum (analyze);", { timeout: 5 * 60 * 1000 });
  }
  psql(cfg, db, "checkpoint;");
}

module.exports = {
  ROOT, konfiguration, psql, migrationsListe, datenbankAnlegen, datenbankEntfernen,
  neueKennung, messung, vacuum
};
