"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { loeschdatum, ssdArbeitsordner } = require("./op01-sicherung");
const { nachlaufSql } = require("./op01-wiederanlaufschutz");

const bin = process.env.HELMUT_OP01_PG_BIN;
assert(path.isAbsolute(bin || ""), "HELMUT_OP01_PG_BIN ist der absolute Pfad zur vorhandenen PostgreSQL-Version");
assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
const testOrdner = process.env.HELMUT_OP01_TEST_ORDNER;
assert(testOrdner, "HELMUT_OP01_TEST_ORDNER muss auf einem verschluesselten SSD-Testimage liegen");
const root = fs.mkdtempSync(path.join(ssdArbeitsordner(testOrdner).ordner, "test-"));
const cluster = path.join(root, "pg");
const restoreOrdner = path.join(root, "restore");
const pruefBin = path.join(root, "bin");
const beleg = path.join(root, "temp-pfade");
const psqlArgs = ["-h", root, "-U", "postgres", "-d", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1"];
let laeuft = false;
let passed = 0;
const umgebung = { PATH: "/usr/bin:/bin", LANG: "C", TZ: "UTC", PGCONNECT_TIMEOUT: "5",
  TMPDIR: root, TMP: root, TEMP: root, HOME: root };
function native(name, args, input) {
  const result = spawnSync(path.join(bin, name), args, { cwd: root, env: umgebung, encoding: "utf8", input, timeout: 35000 });
  assert.equal(result.status, 0, name + " " + (result.error || result.stderr));
  return result.stdout.trim();
}
function sql(anweisungen) { return native("psql", psqlArgs, anweisungen); }
function cli(befehl, options, { fehler, env = process.env } = {}) {
  const restore = befehl === "wiederherstellen" || befehl === "nachlauf-pruefen";
  const werte = restore ? { arbeitsordner: restoreOrdner, ...options, "pg-bin": pruefBin } : options;
  const args = Object.entries(werte).flatMap(([name, wert]) => wert === undefined ? [] : ["--" + name, wert]);
  const result = spawnSync(process.execPath, [path.join(__dirname, "op01-sicherung.js"), befehl, ...args], {
    env, encoding: "utf8", timeout: 45000
  });
  assert.ifError(result.error);
  if (fehler) {
    assert.equal(result.status, 1, result.stdout || result.stderr);
    assert.match(result.stderr, fehler);
    assert.equal(result.stdout, "");
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function ok(name) { console.log("PASS " + name); passed++; }

function shellText(wert) { return "'" + wert.replaceAll("'", "'\\''") + "'"; }

try {
  fs.mkdirSync(restoreOrdner, { mode: 0o700 });
  fs.mkdirSync(pruefBin, { mode: 0o700 });
  for (const name of ["initdb", "pg_ctl", "psql", "pg_restore"]) {
    fs.writeFileSync(path.join(pruefBin, name), `#!/bin/sh
case "$PWD" in ${shellText(restoreOrdner)}/op01-*) ;; *) exit 61 ;; esac
[ "$PWD" = "$TMPDIR" ] && [ "$PWD" = "$TMP" ] && [ "$PWD" = "$TEMP" ] && [ "$PWD" = "$HOME" ] || exit 62
if [ ${name} = pg_restore ]; then
  [ -f "$PWD/pg/PG_VERSION" ] && [ -f "$PWD/pg.log" ] && [ -s "$PWD/sicherung" ] &&
    [ -S "$PWD/.s.PGSQL.5432" ] || exit 63
fi
printf '%s\\n' ${name} >> ${shellText(beleg)}
exec ${shellText(path.join(bin, name))} "$@"
`, { mode: 0o700 });
  }
  assert.equal(loeschdatum(new Date("2026-01-31T12:00:00Z")), "2026-04-30");
  assert.equal(loeschdatum(new Date("2026-03-30T22:30:00Z")), "2026-06-30");
  ok("Drei Kalendermonate in Berliner Zeit mit Monatsende");

  native("initdb", ["-D", cluster, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"]);
  native("pg_ctl", ["-D", cluster, "-l", path.join(root, "pg.log"), "-o",
    "-c listen_addresses= -c unix_socket_directories=" + root, "-w", "start"]);
  laeuft = true;
  sql("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;" +
    "create role op01_test_member nologin noinherit; grant authenticated to op01_test_member with inherit false;" +
    "create schema auth; create schema storage;" +
    "create function auth.jwt() returns jsonb language sql stable as $f$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $f$;" +
    "create table auth.users(id uuid primary key, banned_until timestamptz, encrypted_password text);" +
    "create table auth.sessions(id uuid primary key, user_id uuid references auth.users);" +
    "create schema helmut_loeschschutz; create table helmut_loeschschutz.sperren(mandat_hash bytea primary key);" +
    "create schema helmut_authz;" +
    "create table helmut_authz.accounts(account_id text primary key,auth_user_id uuid references auth.users," +
      "status text,revision bigint,sessions_valid_after timestamptz,updated_at timestamptz);" +
    "create table helmut_authz.memberships(account_id text references helmut_authz.accounts," +
      "mandate_id text,role text,active boolean,can_write boolean);" +
    "create schema op03_synthetisch; create table op03_synthetisch.ueberleitung(auth_id uuid references auth.users, revision integer);" +
    "create table storage.objects(id uuid primary key);");
  const supabase = path.join(__dirname, "../supabase");
  sql(fs.readFileSync(path.join(supabase, "schema.sql"), "utf8"));
  for (const migration of ["20260712_tenant_rls_policies.sql", "20260717_llm_budget_reservation.sql",
    "20260808_scalable_job_queue.sql", "20260809_jobqueue_wiedervorlage.sql", "20261112130226_auth_store_cas_patch_v1.sql",
    "20261123110000_quellen_dlq.sql", "20261208021707_auth_store_hot_columns.sql"]) {
    sql(fs.readFileSync(path.join(supabase, "migrations", migration), "utf8"));
  }
  sql("insert into public.profiles(id,name) values ('op01-a','Synthetisch A'),('op01-b','Synthetisch B');" +
    "update public.helmut_store set data=data || '{\"rawItems\":[{\"sourceId\":\"op01-a-news\"},{\"sourceId\":\"op01-a-news-x-news\"},{\"sourceId\":\"op01-a-news\",\"politicianId\":\"op01-b\"}]}' where id='main';" +
    "insert into public.briefings(id,user_id) values ('op01-a','op01-a'),('op01-b','op01-b');" +
    "insert into public.helmut_store(id,data) values ('main-auth','{\"users\":[{\"id\":\"konto-a\",\"politicianId\":\"op01-a\",\"passwordHash\":\"alt\"},{\"id\":\"konto-b\",\"politicianId\":\"op01-b\",\"passwordHash\":\"alt\"}],\"sessions\":[{\"id\":\"synthetisch\"}],\"passwordTokens\":[{\"id\":\"altlink\"}]}');" +
    "insert into public.helmut_store(id,data) values ('main-p-op01-a','{\"briefings\":[1]}');" +
    "select public.helmut_auth_cas_patch_v2('main-auth',null,gen_random_uuid(),' {\"betriebskostenBudget\":{\"ausgang\":\"UNKNOWN\"},\"llmUsage\":[{\"id\":\"auth-beleg-a\",\"politicianId\":\"op01-a\",\"totalTokens\":47,\"estimatedCost\":0.75,\"runId\":\"alter-lauf\",\"error\":\"detail\"},{\"id\":\"auth-beleg-tenant-a\",\"tenantId\":\"op01-a\",\"costIntentId\":\"kostenplan\",\"runId\":\"alter-lauf\"},{\"id\":\"auth-beleg-b\",\"politicianId\":\"op01-b\",\"error\":\"fremder-bestand\"}]}',array[]::text[]);" +
    "insert into public.helmut_store(id,data) values ('main-cron-fairness','{\"crons\":{\"crawl\":{\"op01-a\":{},\"op01-b\":{}}},\"laeufe\":{\"run\":{\"geplant\":[\"op01-a\",\"op01-b\"],\"blockiert\":[\"op01-a\"],\"ausgaenge\":{\"op01-a\":{},\"op01-b\":{}}}}}');" +
    "insert into auth.users(id,encrypted_password) values ('a0000000-0000-4000-8000-000000000001','synthetischer-altwert')," +
      "('a0000000-0000-4000-8000-000000000003','synthetischer-zweitwert');" +
    "insert into auth.sessions values ('a0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001');" +
    "insert into helmut_authz.accounts values ('konto-a','a0000000-0000-4000-8000-000000000001','active',2,now(),now())," +
      "('konto-b','a0000000-0000-4000-8000-000000000003','active',1,now(),now());" +
    "insert into helmut_authz.memberships values ('konto-a','op01-a','owner',true,true),('konto-b','op01-b','owner',true,true);" +
    "insert into op03_synthetisch.ueberleitung values ('a0000000-0000-4000-8000-000000000003',2);");

  const keyDir = path.join(root, "keys");
  const archiveDir = path.join(root, "backups");
  const copyDir = path.join(root, "copy");
  for (const dir of [keyDir, archiveDir, copyDir]) fs.mkdirSync(dir, { mode: 0o700 });
  const schluessel = path.join(keyDir, "key");
  const falscherSchluessel = path.join(keyDir, "anderer-key");
  const archiv = path.join(archiveDir, "beleg.hlb");
  const kopie = path.join(copyDir, "beleg.hlb");
  const optionen = { archiv, schluessel, cluster, db: "postgres", user: "postgres", "pg-bin": bin };
  const id = cli("schluessel", { schluessel }).schluessel;
  assert.equal(fs.statSync(schluessel).mode & 0o777, 0o600);
  cli("schluessel", { schluessel }, { fehler: /EEXIST/ });
  assert.equal(fs.statSync(schluessel).size, 32);
  ok("Schluessel ist privat und wird nie ueberschrieben");

  const tablespace = path.join(root, "tabellenablage");
  fs.mkdirSync(tablespace, { mode: 0o700 });
  sql("create tablespace op01_test_ablage location '" + tablespace + "'");
  sql("create table public.op01_test_ablage (id integer primary key) tablespace op01_test_ablage;" +
    "insert into public.op01_test_ablage values (1)");
  const quellQuittung = cli("sichern", optionen, { env: { ...process.env, PGOPTIONS: "-c statement_timeout=1" } });
  assert.equal(quellQuittung.schluessel, id);
  assert(quellQuittung.dumpBytes > 0 && quellQuittung.policies > 0);
  assert.equal(fs.statSync(archiv).mode & 0o777, 0o600);
  assert(!fs.readFileSync(archiv).includes(Buffer.from("Synthetisch A")));
  assert.equal(cli("pruefen", { archiv, schluessel }).sha256, quellQuittung.sha256);
  assert(Number.isFinite(Date.parse(quellQuittung.snapshotZeit)));
  assert(Date.parse(quellQuittung.snapshotZeit) <= Date.parse(quellQuittung.erstellt));
  ok("Konsistenter Dump mit Rollen und verschluesseltem, authentifiziertem Manifest");

  const falscherCluster = path.join(root, "cluster-attrappe");
  const socketZiel = path.join(root, "socket,attrappe");
  const socketAlias = path.join(root, "socket-alias");
  fs.mkdirSync(falscherCluster, { mode: 0o700 });
  fs.mkdirSync(socketZiel, { mode: 0o700 });
  fs.symlinkSync(socketZiel, socketAlias);
  fs.writeFileSync(path.join(falscherCluster, "postmaster.pid"),
    ["1", falscherCluster, "1", "5432", socketAlias, ""].join("\n"));
  cli("sichern", { ...optionen, cluster: falscherCluster }, { fehler: /Kanonischer PostgreSQL-Socket-Pfad/ });
  ok("Kanonischer Socket-Pfad kann keine libpq-Hostliste bilden");

  const kopieQuittung = cli("kopieren", { archiv, ziel: kopie, schluessel });
  assert.equal(kopieQuittung.sha256, quellQuittung.sha256);
  assert.equal(kopieQuittung.anderesDateisystem, false);
  cli("kopieren", { archiv, ziel: kopie, schluessel }, { fehler: /EEXIST/ });
  assert.equal(cli("pruefen", { archiv: kopie, schluessel }).sha256, quellQuittung.sha256);
  ok("Rueckgelesene Kopie und atomarer Schutz vor Ueberschreiben");

  const restoreEingabe = { archiv: kopie, schluessel };
  cli("wiederherstellen", { ...restoreEingabe, arbeitsordner: undefined }, { fehler: /--arbeitsordner fehlt/ });
  cli("wiederherstellen", { ...restoreEingabe, arbeitsordner: "." }, { fehler: /Absoluter Arbeitsordner/ });
  const ausbruch = path.join(root, "ausbruch");
  fs.symlinkSync(os.tmpdir(), ausbruch);
  cli("wiederherstellen", { ...restoreEingabe, arbeitsordner: ausbruch }, { fehler: /nicht nachweisbar/ });
  assert(!fs.existsSync(beleg));
  ok("Fehlende, relative und auf das Systemvolume umgeleitete Ziele starten keinen Restore");

  const restore = cli("wiederherstellen", restoreEingabe);
  assert.equal(restore.wiederhergestellt, true);
  assert.equal(restore.wiederfreigabe, false);
  assert.equal(restore.sha256, quellQuittung.sha256);
  assert(restore.tabellenGeprueft >= quellQuittung.tabellenPublic + 4);
  const aufrufe = new Set(fs.readFileSync(beleg, "utf8").trim().split("\n"));
  assert.deepEqual(aufrufe, new Set(["initdb", "pg_ctl", "psql", "pg_restore"]));
  assert.deepEqual(fs.readdirSync(restoreOrdner), []);
  ok("PostgreSQL-Prozesse, Socket, Log, PGDATA und Arbeitskopie lagen im verschluesselten Testimage");
  ok("Restore in zweitem Cluster mit RLS, App-Auth, GoTrue-Testbestand und synthetischem OP-03-Register");

  const nachlaufDir = path.join(root, "nachlauf");
  fs.mkdirSync(nachlaufDir, { mode: 0o700 });
  const protokoll = path.join(nachlaufDir, "eingabe.json");
  const journal = path.join(nachlaufDir, "journal.gcm");
  const stichtag = new Date().toISOString();
  const vorSnapshot = new Date(Date.parse(quellQuittung.snapshotZeit) - 1000).toISOString();
  fs.writeFileSync(protokoll, JSON.stringify({
    von: vorSnapshot,
    bis: stichtag,
    loeschungen: [{ mandat: "op01-a", zeit: stichtag }, { mandat: "op01-b", zeit: vorSnapshot }]
  }), { mode: 0o600 });
  const sealed = cli("nachlauf-siegeln", { archiv: kopie, schluessel, protokoll, journal });
  assert(!fs.readFileSync(journal).includes(Buffer.from("op01-a")));
  const verschachtelt = path.join(copyDir, "journalordner");
  fs.mkdirSync(verschachtelt, { mode: 0o700 });
  cli("nachlauf-siegeln", { archiv: kopie, schluessel, protokoll, journal: path.join(verschachtelt, "verboten") }, { fehler: /getrennte Ablage/ });
  const fehlerProtokoll = path.join(nachlaufDir, "ungueltig.json");
  fs.writeFileSync(fehlerProtokoll, "synthetischer-Klartext-darf-nicht-ausgegeben-werden", { mode: 0o600 });
  cli("nachlauf-siegeln", { archiv: kopie, schluessel, protokoll: fehlerProtokoll,
    journal: path.join(nachlaufDir, "ungueltig.gcm") }, { fehler: /^OP 01: Nachlaufprotokoll ist kein gueltiges JSON\n?$/ });
  const nachlauf = { archiv: kopie, "pg-bin": bin, schluessel, journal, "journal-sha256": sealed.journalSha256, stichtag };
  cli("nachlauf-pruefen", { ...nachlauf, "journal-sha256": "0".repeat(64) }, { fehler: /Pruefsumme/ });
  cli("nachlauf-pruefen", { ...nachlauf, stichtag: new Date(Date.parse(stichtag) - 1000).toISOString() }, { fehler: /Stichtag/ });
  const geschuetzt = cli("nachlauf-pruefen", nachlauf);
  assert.equal(geschuetzt.nachlauf.mandate, 1);
  assert.equal(geschuetzt.nachlauf.profileVerbleibend, 1);
  assert.equal(geschuetzt.nachlauf.rohobjekteVerbleibend, 2);
  assert.equal(geschuetzt.nachlauf.altzugangGesperrt, true);
  assert.equal(geschuetzt.nachlauf.mandatssperren, "nachgefuehrt");
  assert.equal(geschuetzt.nachlauf.loeschvollzug, "altbestand-teilnachweis");
  assert.equal(geschuetzt.wiederfreigabe, false);
  ok("Getrenntes Journal mit Hash und Stichtag bindet Loeschung und sperrt alte Zugaenge");

  sql("drop table helmut_loeschschutz.sperren; drop schema helmut_loeschschutz;");
  const altArchiv = path.join(archiveDir, "altschema.hlb");
  const altJournal = path.join(nachlaufDir, "altschema.gcm");
  cli("sichern", { ...optionen, archiv: altArchiv });
  const altStichtag = new Date().toISOString();
  fs.writeFileSync(protokoll, JSON.stringify({
    von: vorSnapshot, bis: altStichtag, loeschungen: [{ mandat: "op01-a", zeit: altStichtag }]
  }), { mode: 0o600 });
  const altBeleg = cli("nachlauf-siegeln", { archiv: altArchiv, schluessel, protokoll, journal: altJournal });
  const altGeprueft = cli("nachlauf-pruefen", { ...nachlauf, archiv: altArchiv, journal: altJournal,
    "journal-sha256": altBeleg.journalSha256, stichtag: altStichtag });
  assert.equal(altGeprueft.nachlauf.mandatssperren, "sperrschema-fehlt");
  assert.equal(altGeprueft.wiederfreigabe, false);
  ok("Altarchiv ohne Sperrschema bleibt isoliert und weist die fehlende Struktur aus");


  sql("update public.helmut_store set data=data || '{\"rawItems\":[{\"politicianId\":\"op01-a\",\"profileId\":\"op01-b\"}]}' where id='main';");
  const konfliktArchiv = path.join(archiveDir, "konflikt.hlb");
  const konfliktJournal = path.join(nachlaufDir, "konflikt.gcm");
  cli("sichern", { ...optionen, archiv: konfliktArchiv });
  const konfliktStichtag = new Date().toISOString();
  fs.writeFileSync(protokoll, JSON.stringify({
    von: vorSnapshot, bis: konfliktStichtag, loeschungen: [{ mandat: "op01-a", zeit: konfliktStichtag }]
  }), { mode: 0o600 });
  const konfliktBeleg = cli("nachlauf-siegeln", { archiv: konfliktArchiv, schluessel, protokoll, journal: konfliktJournal });
  cli("nachlauf-pruefen", { ...nachlauf, archiv: konfliktArchiv, journal: konfliktJournal,
    "journal-sha256": konfliktBeleg.journalSha256, stichtag: konfliktStichtag }, { fehler: /psql fehlgeschlagen/ });
  ok("Widerspruechliche Mandatsbindung sperrt den Nachlauf statt Daten eines zweiten Mandats zu loeschen");

  const zielDb = "op01_wiederherstellung";
  sql("create database " + zielDb + " template postgres");
  const zielSql = text => native("psql", [...psqlArgs, "-d", zielDb], text);
  for (const migration of [
    "20260718_source_crawl_telemetry.sql", "20260728_matching_audit.sql", "20260813090000_jobqueue_outbox.sql",
    "20260813090100_verteilte_grenzen.sql", "20260814090000_queue_verbraucher.sql", "20261113165614_frische_tagesarbeit.sql",
    "20261119091317_quellenfaelligkeit_claim.sql", "20261127131039_ko_quellenfassungen.sql"
  ]) {
    zielSql(fs.readFileSync(path.join(supabase, "migrations", migration), "utf8"));
  }
  zielSql("update public.helmut_store set data = jsonb_set(data,'{rawItems}','[]') where id='main';" +
    "insert into public.raw_documents(id,source_id,source_type) values " +
    "('rd-op01-privat','rp-op01-a-news-alt','person'),('rd-op01-amtlich','parlament','amtlich');" +
    "insert into public.llm_usage(id,politician_id,user_id,estimated_cost,error) values " +
    "('op01-kosten-a','op01-a','op01-a',0.75,'detail'),('op01-kosten-b','op01-b','op01-b',1.25,null);");
  const queue = (type, key, payload, tenant = "null") => zielSql("select id from public.helmut_enqueue_job_mit_outbox(" +
    "'" + type + "','" + key + "','2026-12-12T00Z','" + JSON.stringify(payload) + "',now(),80::smallint,3," + tenant + ",1)");
  const jobPrivat = queue("source_fetch", "op01-privat-job", { mandatsId: "op01-a" }, "'op01-a'");
  const jobGeteilt = queue("source_fetch", "op01-geteilt-job", { beispielMandate: ["op01-a", "op01-b"] });
  const jobGemischt = queue("document_understanding", "op01-gemischter-job", { dokumentIds: ["rd-op01-privat", "rd-op01-amtlich"] });
  const tag = "2026-12-12";
  const auftraege = [
    { tenantId: "op01-a", idempotencyKey: "op01-plan-privat", payload: { mandatsId: "op01-a" } },
    { tenantId: "op01-b", idempotencyKey: "op01-plan-fremd", payload: { mandatsId: "op01-b" } }
  ];
  const tagesplan = { reihenfolge: ["op01-a", "op01-b"], zuteilung: { "op01-a": {}, "op01-b": {} } };
  const manifestHash = zielSql("select encode(sha256(convert_to(public.helmut_quellenfassung_json('" +
    JSON.stringify([tag, auftraege, tagesplan]) + "'),'UTF8')),'hex')");
  zielSql("insert into public.helmut_store(id,data) values ('main-quellenplan-" + tag + "','" +
    JSON.stringify({ version: 1, tag, auftraege, tagesplan, cursor: 1, zustand: "offen", manifestHash }) + "')");
  zielSql(fs.readFileSync(path.join(supabase, "migrations", "20261212144000_mandatsjobs_loeschvollzug.sql"), "utf8"));
  const nachlaufJetzt = nachlaufSql({ mandate: ["op01-a"] });
  assert.throws(() => zielSql(nachlaufJetzt), /OP 01: Quellen- oder Sperrbindung nicht bestaetigt/);
  assert.equal(zielSql("select count(*) from public.profiles"), "2");
  assert.equal(zielSql("select count(*) from public.helmut_jobs where id='" + jobGemischt + "'"), "1");
  zielSql("delete from public.helmut_jobs where id='" + jobGemischt + "'");
  assert.equal(zielSql("select uebernommen from public.helmut_claim_tagesauftrag('" + jobPrivat + "','alter-worker',300000)"), "t");
  assert.throws(() => zielSql(nachlaufJetzt), /OP 01: Warteschlange nicht freigegeben/);
  assert.equal(zielSql("select count(*) from public.profiles"), "2");
  zielSql("update public.helmut_jobs set status='wartend',lease_owner=null,lease_expires_at=null where id='" + jobPrivat + "'");
  ok("Kanonischer Nachlauf sperrt bei gemischter Herkunft oder ungeklärtem laufenden Auftrag");

  const vollzugArchiv = path.join(archiveDir, "vollzug.hlb");
  const vollzugJournal = path.join(nachlaufDir, "vollzug.gcm");
  const sicherung = cli("sichern", { ...optionen, db: zielDb, archiv: vollzugArchiv });
  const vollzugStichtag = new Date().toISOString();
  fs.writeFileSync(protokoll, JSON.stringify({
    von: sicherung.snapshotZeit, bis: vollzugStichtag, loeschungen: [{ mandat: "op01-a", zeit: vollzugStichtag }]
  }), { mode: 0o600 });
  const vollzugSiegel = cli("nachlauf-siegeln", { archiv: vollzugArchiv, schluessel, protokoll, journal: vollzugJournal });
  const vollzugRestore = cli("nachlauf-pruefen", {
    ...nachlauf, archiv: vollzugArchiv, journal: vollzugJournal,
    "journal-sha256": vollzugSiegel.journalSha256, stichtag: vollzugStichtag
  });
  assert.equal(vollzugRestore.nachlauf.loeschvollzug, "vollzogen");
  assert.equal(vollzugRestore.wiederfreigabe, false);
  assert.equal(zielSql("select count(*) from public.profiles"), "2");
  ok("Verschlüsselter Restore mit echtem Löschschema quittiert den Nachlauf nur im zweiten Cluster");

  const vollzugNachweis = JSON.parse(zielSql(nachlaufJetzt));
  assert.equal(vollzugNachweis.loeschvollzug, "vollzogen");
  assert.equal(vollzugNachweis.wiederfreigabe, false);
  assert.equal(zielSql("select id from public.profiles"), "op01-b");
  assert.equal(zielSql("select id from public.raw_documents"), "rd-op01-amtlich");
  assert.equal(zielSql("select id from public.helmut_jobs"), jobGeteilt);
  assert.equal(zielSql("select payload->'beispielMandate' from public.helmut_jobs"), '["op01-b"]');
  assert.equal(zielSql("select job_id from public.helmut_job_outbox"), jobGeteilt);
  const planNachlauf = JSON.parse(zielSql("select data from public.helmut_store where id='main-quellenplan-" + tag + "'"));
  assert.deepEqual(planNachlauf.auftraege, [auftraege[1]]);
  assert.equal(planNachlauf.cursor, 0);
  assert.notEqual(planNachlauf.manifestHash, manifestHash);

  assert.equal(zielSql("select sum(estimated_cost) from public.llm_usage"), "2.00");
  assert.equal(zielSql("select politician_id is null and user_id is null and error is null from public.llm_usage where id='op01-kosten-a'"), "t");
  assert.equal(zielSql("select vollzogen_at is not null from helmut_loeschschutz.sperren where mandat_hash=helmut_loeschschutz.schluessel('op01-a')"), "t");
  assert.equal(zielSql("select count(*) from auth.sessions"), "0");
  assert.deepEqual(JSON.parse(zielSql("select llm_usage from public.helmut_auth_store_v2 where id='main-auth'")), [
    { id: "auth-beleg-a", totalTokens: 47, estimatedCost: 0.75 },
    { id: "auth-beleg-tenant-a", costIntentId: "kostenplan" },
    { id: "auth-beleg-b", politicianId: "op01-b", error: "fremder-bestand" }
  ]);
  assert.deepEqual(JSON.parse(zielSql("select betriebskosten_budget from public.helmut_auth_store_v2 where id='main-auth'")),
    { ausgang: "UNKNOWN" });

  assert.throws(() => zielSql("insert into public.profiles(id,name) values ('op01-a','zu spaet')"), /mandatsloeschung-gesperrt/);
  ok("Kanonischer Nachlauf entfernt Einzelmandat, private Quelle und Queue, erhält fremde Arbeit und Kosten");

  const manipuliert = path.join(archiveDir, "manipuliert.hlb");
  const bytes = fs.readFileSync(kopie);
  bytes[bytes.length - 4] ^= 1;
  fs.writeFileSync(manipuliert, bytes, { mode: 0o600 });
  cli("wiederherstellen", { archiv: manipuliert, "pg-bin": bin, schluessel }, { fehler: /authenticat/i });
  assert.deepEqual(fs.readdirSync(restoreOrdner), []);
  cli("schluessel", { schluessel: falscherSchluessel });
  cli("pruefen", { archiv, schluessel: falscherSchluessel }, { fehler: /manifest|authenticat/i });
  ok("Manipulierte Archive und ein fremder Schluessel sperren den Restore");

  const ungeeignet = path.join(archiveDir, "ungeeignet.hlb");
  sql("insert into storage.objects(id) values (gen_random_uuid())");
  cli("sichern", { ...optionen, archiv: ungeeignet }, { fehler: /Storage enthaelt Dateien/ });
  assert(!fs.existsSync(ungeeignet));
  ok("Storage-Objekte sperren ein unvollstaendiges reines Datenbankbackup");

  cli("loeschen", { archiv, schluessel, sha256: "0".repeat(64) }, { fehler: /Pruefsumme/ });
  cli("loeschen", { archiv, schluessel, sha256: quellQuittung.sha256 }, { fehler: /Loeschdatum/ });
  assert(fs.existsSync(archiv));
  ok("Vorzeitiges oder ungebundenes Loeschen gesperrt");

  const uhr = path.join(root, "fixture-uhr.cjs");
  fs.writeFileSync(uhr, 'const RealDate = Date; global.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [RealDate.UTC(2099, 0, 1)])); } };\n', { mode: 0o600 });
  const geloescht = cli("loeschen", { archiv: kopie, schluessel, sha256: kopieQuittung.sha256 }, {
    env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS + " --require " + uhr }
  });
  assert.equal(geloescht.geloescht, true);
  assert(!fs.existsSync(kopie));
  assert(fs.existsSync(archiv));
  ok("Faellige Loeschung erfasst nur die ausdruecklich gebundene synthetische Kopie");
  console.log(passed + "/" + passed + " OP-01-Pruefgruppen bestanden");
} finally {
  if (laeuft) native("pg_ctl", ["-D", cluster, "-m", "fast", "-w", "stop"]);
  fs.rmSync(root, { force: true, recursive: true });
}
