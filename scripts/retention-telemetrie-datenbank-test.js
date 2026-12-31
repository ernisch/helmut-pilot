"use strict";

// Echter PostgreSQL-Test. Der Starter kontrolliert nur in der synthetischen
// SSD-Instanz die DB-Uhr. Der Anwendungs-RPC erhält niemals einen Zeitwert.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const H = require("./retention-pruefstand");

const konfig = H.konfiguration();
const privateSchema = "helmut_telemetrie_retention";
const quelle = "synthetisch-amtlich";
const job = "12340000-0000-4000-8000-000000000001";
const up = "20261228145500_telemetrie_retention_einzelautomatik.sql";
const uhr = process.env.HELMUT_TEST_RETENTION_UHR;
const deployRolle = "helmut_telemetrie_deploy";
const revision = "a".repeat(40);
const instanz = "b".repeat(64);

function verschluesseltesAbbild(daten, ziel) {
  const schluessel = crypto.randomBytes(32);
  const nonce = crypto.randomBytes(12);
  const encrypt = crypto.createCipheriv("aes-256-gcm", schluessel, nonce);
  const geheim = Buffer.concat([encrypt.update(daten, "utf8"), encrypt.final()]);
  fs.writeFileSync(ziel, Buffer.concat([nonce, encrypt.getAuthTag(), geheim]), { mode: 0o600, flag: "wx" });
  return () => {
    const bytes = fs.readFileSync(ziel);
    const decrypt = crypto.createDecipheriv("aes-256-gcm", schluessel, bytes.subarray(0, 12));
    decrypt.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decrypt.update(bytes.subarray(28)), decrypt.final()]).toString("utf8");
  };
}

async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  assert.equal(konfig?.host, "127.0.0.1");
  assert.ok(path.isAbsolute(uhr || "") && fs.realpathSync(uhr) === uhr);
  assert.ok(uhr.startsWith(fs.realpathSync(H.ROOT) + "/.helmut-lokal/"));
  const pruefbereich = fs.mkdtempSync(path.join(path.dirname(uhr), "telemetrie."));
  const db = H.neueKennung();
  const restore = H.neueKennung("helmut_telemetrie_restore");
  const psql = (s, options) => H.psql(konfig, db, s, options);
  const asRole = (role, s) => psql(s, { role });
  let pass = 0;
  const belegt = text => { pass += 1; console.log("PASS " + text); };
  const zeit = (s, datenbank = db) => {
    // libfaketime liest auch im Hintergrund. Atomar ersetzen, damit es
    // während des Uhrwechsels keinen leeren Zwischenstand sieht.
    const naechsteZeit = path.join(pruefbereich, "uhr");
    const modus = fs.statSync(uhr).mode & 0o777;
    fs.writeFileSync(naechsteZeit, s + "\n", { mode: modus, flag: "wx" });
    fs.chmodSync(naechsteZeit, modus);
    fs.renameSync(naechsteZeit, uhr);
    assert.equal(H.psql(konfig, datenbank,
      "select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD HH24:MI:SS')"), s);
  };
  const reserviere = () => psql(`select grund, ticket from ${privateSchema}.reserviere()`);
  const ticket = () => {
    const [grund, wert] = reserviere().split("|");
    assert.equal(grund, "reserviert");
    assert.match(wert, /^[0-9a-f-]{36}$/);
    return wert;
  };
  const ausfuehren = wert => psql(`select * from ${privateSchema}.ausfuehren('${wert}'::uuid)`);
  const deployReservierung = `select * from public.helmut_telemetrie_deploy_reservieren('${revision}','${instanz}');`;
  const deployAusfuehrung = (wert, sha = revision, bindung = instanz) =>
    `select * from public.helmut_telemetrie_deploy_ausfuehren('${wert}','${sha}','${bindung}');`;
  const deploySperre = "select public.helmut_telemetrie_deploy_sperren();";
  const deployTicket = () => {
    const [grund, wert] = asRole(deployRolle, deployReservierung).split("|");
    assert.equal(grund, "reserviert");
    assert.match(wert, /^[0-9a-f-]{36}$/);
    return wert;
  };
  const start = weg => asRole("service_role", `select * from public.helmut_betriebsarbeit_beginne('${weg}')`);
  const arbeitBeenden = (weg, zugang, falscherToken) => {
    const [kennung, token] = zugang.split("|");
    assert.match(kennung, /^[0-9a-f-]{36}$/);
    assert.match(token, /^[0-9a-f-]{36}$/);
    return asRole("service_role",
      `select public.helmut_betriebsarbeit_beende('${weg}','${kennung}','${falscherToken || token}')`);
  };
  const dienstSperre = () => {
    assert.equal(asRole("service_role", "select grund from public.helmut_telemetrie_retention_reserviere()"),
      "deckung-unbestaetigt");
    assert.equal(asRole("service_role",
      "select * from public.helmut_telemetrie_retention_ausfuehren(gen_random_uuid())"), "deckung-unbestaetigt|0");
  };
  const altesStartrecht = () => {
    const [acquired, token] = asRole("service_role",
      "select * from public.helmut_acquire_pipeline_lock('synthetisch-legacy-wechsel', 60000)").split("|");
    assert.equal(acquired, "t");
    assert.match(token, /^[0-9a-f-]{36}$/);
    return () => assert.equal(asRole("service_role",
      `select public.helmut_release_pipeline_lock('synthetisch-legacy-wechsel','${token}')`), "t");
  };
  const nebenverbindung = () => spawn("psql", [
    "-X", "-q", "-h", konfig.host, "-p", konfig.port, "-U", konfig.user, "-d", db,
    "-tA", "-v", "ON_ERROR_STOP=1"
  ], { env: { PATH: process.env.PATH, PGPASSWORD: konfig.passwort }, stdio: ["pipe", "pipe", "pipe"] });
  const quittung = (child, abgeschlossen, marker) => new Promise((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(Error("Synthetische Transaktionsquittung fehlt")), 5000);
    child.stdout.on("data", chunk => {
      text += chunk;
      if (text.includes(marker)) { clearTimeout(timer); resolve(text); }
    });
    abgeschlossen.then(() => {
      clearTimeout(timer);
      reject(Error("Synthetische Transaktion vor Quittung beendet"));
    }, reject);
  });

  try {
    // Vor jedem DB-Schreibvorgang muss die lokale Prüfuhr zwei Werte nachweislich
    // an denselben Server liefern. Ein versehentlich erreichbarer normaler PG scheitert.
    zeit("2026-12-27 08:00:00", "postgres");
    zeit("2026-12-28 09:00:00", "postgres");
    let altenLaufBeenden;
    await H.datenbankAnlegen(konfig, db, { vorMigration(datei) {
      if (datei !== up) return;
      assert.equal(psql("select to_regprocedure('public.helmut_betriebsarbeit_beginne(text)') is null"), "t");
      altenLaufBeenden = altesStartrecht();
    } });
    assert.equal(typeof altenLaufBeenden, "function");
    dienstSperre();
    // Der Altprozess behält während des additiven Schritts seine echte bisherige
    // Reservierung. Ein neuer Aufrufer kann sich im Mischstand normal registrieren.
    const neueAusgabe = start("ausgabe");
    dienstSperre();
    assert.equal(psql(`select count(*) from ${privateSchema}.tageslauf`), "0");
    altenLaufBeenden();
    assert.equal(arbeitBeenden("ausgabe", neueAusgabe), "t");
    const neuerAltlaufBeenden = altesStartrecht();
    neuerAltlaufBeenden();
    dienstSperre();
    belegt("Alt-Reservierung bleibt über additives Up und bei gemischten Starts nutzbar; Dienst-RPC bleibt auch ohne Marker geschlossen");

    assert.equal(psql(`
      select not has_function_privilege('authenticated', 'public.helmut_telemetrie_retention_reserviere()', 'execute')
        and not has_function_privilege('anon', 'public.helmut_telemetrie_retention_ausfuehren(uuid)', 'execute')
        and not has_schema_privilege('service_role', '${privateSchema}', 'usage')
        and not has_table_privilege('service_role', '${privateSchema}.tageslauf', 'insert,update,delete')
    `), "t");
    for (const role of ["anon", "authenticated", "service_role"]) {
      assert.equal(psql(`select not pg_has_role('${role}','${deployRolle}','member')
        and not has_function_privilege('${role}','public.helmut_telemetrie_deploy_sperren()','execute')
        and not has_function_privilege('${role}','public.helmut_telemetrie_deploy_reservieren(text,text)','execute')
        and not has_function_privilege('${role}','public.helmut_telemetrie_deploy_ausfuehren(uuid,text,text)','execute')`), "t");
    }
    assert.equal(psql(`select not rolcanlogin and not rolbypassrls
      and not has_table_privilege(oid,'public.source_crawl_telemetry','select,delete')
      and not has_schema_privilege(oid,'${privateSchema}','usage')
      from pg_roles where rolname='${deployRolle}'`), "t");
    belegt("Öffentliche Dienst-RPC bleibt bei unbelegter Laufdeckung geschlossen und private Helfer bleiben unzugänglich");

    // Ab hier nur der nicht freigegebene DB-Kern als lokaler Eigentümer.
    zeit("2026-12-28 08:59:59");
    assert.equal(reserviere(), "ausserhalb-fenster|");
    zeit("2026-12-28 11:00:00");
    assert.equal(reserviere(), "ausserhalb-fenster|");
    zeit("2026-07-14 08:00:00");
    assert.equal(psql(`select ${privateSchema}.berliner_fenster(clock_timestamp())`), "2026-07-14");
    zeit("2026-07-14 07:59:59");
    assert.equal(reserviere(), "ausserhalb-fenster|");
    zeit("2026-12-27 23:00:00");
    assert.equal(reserviere(), "ausserhalb-fenster|");
    assert.equal(psql(`select (clock_timestamp() at time zone 'Europe/Berlin')::date`), "2026-12-28");
    zeit("2026-12-28 09:00:00");
    belegt("DB-Uhr: Winter, Sommer, Berliner Tag sowie inklusive 10:00 und exklusive 12:00");

    const vorher = psql("select count(*) from public.source_crawl_telemetry");
    const konkurrierendeZustaende = [
      ["insert into public.helmut_klassen_slots(klasse, owner, belegt_bis) values ('worker-drain','synthetisch',now()+interval '1 minute')",
        "delete from public.helmut_klassen_slots where owner='synthetisch'"],
      ["insert into public.pipeline_locks(job_name, expires_at) values ('synthetisch',now()+interval '1 minute')",
        "delete from public.pipeline_locks where job_name='synthetisch'"],
      ["insert into public.process_runs(run_id,process,status) values ('synthetisch','briefing-morning','running')",
        "delete from public.process_runs where run_id='synthetisch'"],
      ["insert into public.helmut_jobs(job_type,idempotency_key,freshness_window) values ('source_fetch','synthetisch-offen','synth')",
        "delete from public.helmut_jobs where idempotency_key='synthetisch-offen'"],
      ["insert into public.helmut_verstehen_reservierungen(vorgang_id,zustand) values ('synthetisch','unbekannt')",
        "delete from public.helmut_verstehen_reservierungen where vorgang_id='synthetisch'"],
      ["insert into public.llm_reservations(result_key,day,scope,expires_at) values ('synthetisch','2026-12-28','global',now()-interval '1 minute')",
        "delete from public.llm_reservations where result_key='synthetisch'"],
      ["update public.helmut_store set data=data || '{\"processRuns\":[{\"status\":\"running\"}]}' where id='main-auth'",
        "update public.helmut_store set data=data - 'processRuns' where id='main-auth'"]
    ];
    for (const [aktiviere, beende] of konkurrierendeZustaende) {
      psql(aktiviere);
      assert.equal(reserviere(), "verarbeitung-aktiv|");
      psql(beende);
    }
    assert.equal(psql("select count(*) from public.source_crawl_telemetry"), vorher);
    assert.equal(psql(`select count(*) from ${privateSchema}.tageslauf`), "0");
    belegt("Worker-Slot, Pipeline-Lease, Prozess, Analyse, ungeklärte Kosten und Legacy-Aktivität sperren vor Reservierung");

    const blockierer = nebenverbindung();
    const ende = once(blockierer, "exit");
    try {
      blockierer.stderr.resume();
      const bereit = quittung(blockierer, ende, "TEST_LOCK");
      blockierer.stdin.write("begin; lock table public.helmut_job_outbox in row exclusive mode;\n\\echo TEST_LOCK\n");
      await bereit;
      assert.equal(reserviere(), "verarbeitung-aktiv|");
    } finally {
      blockierer.stdin.end("rollback;\n");
      await ende;
    }
    assert.equal(psql(`begin isolation level repeatable read; select grund from ${privateSchema}.reserviere(); rollback`),
      "verarbeitung-aktiv");
    belegt("Offene Outbox-Transaktion und unzulässiger Transaktionssnapshot sperren ohne Vorabzähl-Rennen");

    psql(`insert into public.helmut_jobs(id,job_type,idempotency_key,freshness_window,status,finished_at,payload)
      values ('${job}','source_fetch','synthetisch-amtlich','synthetisch','erledigt',now()-interval '31 days',
        '{"quelle":{"id":"${quelle}","category":"offiziell","type":"official"}}')`);
    psql(`insert into public.source_crawl_telemetry(created_at,run_id,source_id,source_category,planned_process,started_at,finished_at)
      select clock_timestamp()-age, run_id, '${quelle}', klasse, 'source_fetch', now()-interval '32 days', now()-interval '32 days'
      from (values (interval '720 hours 1 microsecond','${job}','offiziell'),
        (interval '720 hours 2 microseconds','${job}','offiziell'),
        (interval '720 hours','${job}','offiziell'),
        (interval '720 hours -1 microsecond','${job}','offiziell'),
        (interval '32 days','${job}','profil'),
        (interval '32 days','unbekannt','offiziell')) f(age,run_id,klasse)`);
    const ziel = "created_at = clock_timestamp() - interval '720 hours 2 microseconds'";
    const original = psql(`select to_jsonb(t) from public.source_crawl_telemetry t where ${ziel}`);
    assert.equal(typeof JSON.parse(original).id, "number");
    const ruecklesen = verschluesseltesAbbild(original, path.join(pruefbereich, "einzelzeile.aes-gcm"));
    assert.equal(ruecklesen(), original);

    const parallel = () => {
      const child = nebenverbindung();
      let text = "";
      child.stdout.on("data", chunk => { text += chunk; });
      child.stderr.resume();
      const beendet = once(child, "exit");
      child.stdin.end(`set role ${deployRolle};\n${deployReservierung}\n`);
      return beendet.then(([code]) => { assert.equal(code, 0); return text.trim(); });
    };
    const alleteilnehmer = await Promise.all([parallel(), parallel()]);
    assert.equal(alleteilnehmer.filter(r => r.startsWith("reserviert|")).length, 1);
    assert.match(alleteilnehmer.find(r => !r.startsWith("reserviert|")), /^(verarbeitung-aktiv|bereits-reserviert)\|$/);
    const einmal = alleteilnehmer.find(r => r.startsWith("reserviert|")).split("|")[1];
    assert.equal(reserviere(), "bereits-reserviert|");
    assert.equal(asRole(deployRolle, deployAusfuehrung(crypto.randomUUID())), "ticket-unwirksam|0");
    assert.equal(asRole(deployRolle, deployAusfuehrung(einmal, "c".repeat(40))), "ticket-unwirksam|0");
    assert.equal(asRole(deployRolle, deployAusfuehrung(einmal, revision, "c".repeat(64))), "ticket-unwirksam|0");
    assert.equal(asRole(deployRolle, deployAusfuehrung(einmal)), "geloescht|1");
    assert.equal(asRole(deployRolle, deployAusfuehrung(einmal)), "ticket-unwirksam|0");
    assert.equal(psql(`select count(*) from public.source_crawl_telemetry where ${ziel}`), "0");
    assert.equal(psql("select count(*) from public.source_crawl_telemetry"), "5");
    assert.equal(psql("select count(*) from public.source_crawl_telemetry where created_at >= clock_timestamp()-interval '720 hours'"), "2");
    assert.equal(psql("select count(*) from public.helmut_jobs"), "1");
    belegt("Parallele Reservierung, erneute Verbindung und Wiederholung: einmal 1; exakt 30 Tage, jüngere und geschützte Zeilen bleiben");

    H.psql(konfig, "postgres", `create database ${restore}`);
    const re = (s, opts) => H.psql(konfig, restore, s, opts);
    re(null, { datei: path.join(H.ROOT,"supabase/migrations/20260718_source_crawl_telemetry.sql") });
    const sequenz = () => re("select last_value,is_called from public.source_crawl_telemetry_id_seq");
    const vorherSeq = sequenz();
    const text = ruecklesen().replaceAll("'", "''");
    re(`insert into public.source_crawl_telemetry overriding system value
       select * from jsonb_populate_record(null::public.source_crawl_telemetry, '${text}'::jsonb)`);
    assert.equal(re("select to_jsonb(t) from public.source_crawl_telemetry t"), original);
    assert.equal(sequenz(), vorherSeq);
    assert.equal(re(`
      select relrowsecurity and not has_table_privilege('anon',oid,'select')
        and not has_table_privilege('authenticated',oid,'select')
      from pg_class where oid='public.source_crawl_telemetry'::regclass
    `), "t");
    belegt("Synthetische AES-256-GCM-Einzelzeile authentifiziert, in leerer DB echt restauriert, RLS/Identität/Zeit/Sequenz erhalten");

    zeit("2026-12-29 10:59:59");
    const spaet = ticket();
    const commit = nebenverbindung();
    const commitBeendet = once(commit, "exit");
    let commitFehler = "";
    commit.stderr.on("data", chunk => { commitFehler += chunk; });
    try {
      const geschrieben = quittung(commit, commitBeendet, "TEST_DELETE");
      commit.stdin.write(`begin; select * from ${privateSchema}.ausfuehren('${spaet}'::uuid);\n\\echo TEST_DELETE\n`);
      assert.match(await geschrieben, /^geloescht\|1/m);
      zeit("2026-12-29 11:00:00");
      commit.stdin.end("commit;\n");
      assert.notEqual((await commitBeendet)[0], 0);
      assert.match(commitFehler, /telemetrie-retention-fenster-verlassen/);
    } finally {
      if (!commit.stdin.destroyed && !commit.stdin.writableEnded) commit.stdin.end("rollback;\n");
      await commitBeendet;
    }
    assert.equal(psql("select count(*) from public.source_crawl_telemetry"), "5");
    zeit("2026-12-29 11:00:00");
    assert.equal(ausfuehren(spaet), "ausserhalb-fenster|0");
    zeit("2026-12-30 09:00:00");
    assert.equal(ausfuehren(spaet), "ticket-unwirksam|0");
    const abgebrochen = ticket();
    psql(`begin; select * from ${privateSchema}.ausfuehren('${abgebrochen}'::uuid); rollback`);
    assert.equal(psql("select count(*) from public.source_crawl_telemetry"), "5");
    assert.equal(reserviere(), "bereits-reserviert|");
    assert.equal(psql(`select count(*) from ${privateSchema}.tageslauf where geloescht=1`), "1");
    belegt("Um 12:00 sperren Einstieg und verzögerter Commit; falscher Tag und Abbruch lassen keine zweite Tagesreservierung zu");

    // Code zuerst zurück. Der Altaufruf funktioniert vor und nach dem SQL-Down.
    const nachCodeRueckweg = altesStartrecht();
    dienstSperre();
    nachCodeRueckweg();
    psql(null, { datei: path.join(H.ROOT, "supabase/migrations", "rollback_" + up) });
    const nachSqlRueckwegBeenden = altesStartrecht();
    nachSqlRueckwegBeenden();
    assert.equal(psql(`select (select count(*) from ${privateSchema}.tageslauf where geloescht=1) = 1
      and to_regprocedure('public.helmut_telemetrie_retention_reserviere()') is null
      and to_regprocedure('public.helmut_retention_bereinigen(text,boolean,integer,timestamptz)') is not null`), "t");
    psql(null, { datei: path.join(H.ROOT, "supabase/migrations", up) });
    dienstSperre();
    assert.equal(reserviere(), "bereits-reserviert|");
    belegt("SQL-Rückweg erhält manuellen RPC und Tagesquittung; Wiederinstallation eröffnet kein zweites Tageskontingent");

    zeit("2027-01-02 09:00:00");
    assert.equal(psql(`
      select not has_function_privilege('anon','public.helmut_betriebsarbeit_beginne(text)','execute')
        and not has_function_privilege('authenticated','public.helmut_betriebsarbeit_beende(text,uuid,uuid)','execute')
    `), "t");
    const gebunden = ticket();
    const ausgabe = start("ausgabe");
    const legacy = start("legacy-cron");
    assert.equal(reserviere(), "verarbeitung-aktiv|");
    assert.equal(ausfuehren(gebunden), "verarbeitung-aktiv|0");
    assert.equal(arbeitBeenden("ausgabe", ausgabe, "12340000-0000-4000-8000-000000000001"), "f");
    assert.equal(arbeitBeenden("legacy-cron", ausgabe), "f");
    assert.equal(arbeitBeenden("ausgabe", ausgabe), "t");
    assert.equal(reserviere(), "verarbeitung-aktiv|");
    assert.equal(arbeitBeenden("legacy-cron", legacy), "t");
    belegt("Ausgabe und Legacy können sich überlappen; Retention wartet auf beide bestätigten, tokengebundenen Enden");

    const transaktion = nebenverbindung();
    const gestoppt = once(transaktion, "exit");
    try {
      transaktion.stderr.resume();
      const erhalten = quittung(transaktion, gestoppt, "TEST_RETENTION");
      transaktion.stdin.write(`begin; select * from ${privateSchema}.ausfuehren('${gebunden}');\n\\echo TEST_RETENTION\n`);
      assert.match(await erhalten, /^geloescht\|1/m);
      assert.equal(start("ausgabe"), "");
      assert.equal(start("legacy-cron"), "");
    } finally {
      transaktion.stdin.end("rollback;\n");
      assert.equal((await gestoppt)[0], 0);
    }
    assert.equal(psql("select count(*) from public.source_crawl_telemetry"), "5");
    const worker = start("quellenworker");
    zeit("2027-01-03 09:00:00");
    assert.equal(reserviere(), "verarbeitung-aktiv|");
    assert.equal(arbeitBeenden("quellenworker", worker), "t");
    assert.ok(ticket());
    belegt("Retention hält Arbeitsaufnahme atomar ab; unquittierter Marker überlebt Verbindung und nächsten Berliner Tag");

    psql("alter table public.pipeline_locks rename to pipeline_locks_ausfall");
    try {
      assert.throws(() => start("ausgabe"));
      assert.throws(reserviere);
      assert.throws(() => asRole("authenticated", "select * from public.helmut_betriebsarbeit_beginne('ausgabe')"));
    } finally {
      psql("alter table public.pipeline_locks_ausfall rename to pipeline_locks");
    }
    belegt("Fehlender Sperrkatalog startet weder Verarbeitung noch Retention");

    psql(`delete from public.source_crawl_telemetry where source_id = '${quelle}'`);
    zeit("2027-01-04 09:00:00");
    assert.equal(ausfuehren(ticket()), "kein-sicherer-kandidat|0");
    // Ein Zeitstempel für die ganze Seite. Die passende Zeile kommt erst danach,
    // und ein Fortsetzen nur nach Zeit würde auch sie dauerhaft überspringen.
    psql(`insert into public.source_crawl_telemetry(created_at,run_id,source_id,source_category,planned_process,started_at,finished_at)
      select '2026-11-29T09:00:00Z', '${job}', '${quelle}', 'offiziell', 'global',
        '2026-11-26T08:00:00Z','2026-11-26T08:01:00Z' from generate_series(1,64);
      insert into public.source_crawl_telemetry(created_at,run_id,source_id,source_category,planned_process,started_at,finished_at)
      values ('2026-11-29T09:00:00Z','${job}','${quelle}','offiziell','source_fetch',
        '2026-11-26T08:00:00Z','2026-11-26T08:01:00Z');`);
    zeit("2027-01-05 09:00:00");
    const ersteSeite = ticket();
    assert.equal(ausfuehren(ersteSeite), "kein-sicherer-kandidat|0");
    assert.equal(ausfuehren(ersteSeite), "ticket-unwirksam|0");
    assert.equal(psql("select count(*) from public.source_crawl_telemetry"), "65");

    zeit("2027-01-06 09:00:00");
    const seiteAbbruch = ticket();
    assert.equal(psql(`begin; select * from ${privateSchema}.ausfuehren('${seiteAbbruch}'); rollback`), "geloescht|1");
    assert.equal(psql("select count(*) from public.source_crawl_telemetry"), "65");
    zeit("2027-01-07 09:00:00");
    assert.equal(ausfuehren(ticket()), "geloescht|1");
    assert.equal(psql("select count(*) from public.source_crawl_telemetry where planned_process='global'"), "64");
    assert.equal(psql("select count(*) from public.source_crawl_telemetry where planned_process='source_fetch'"), "0");
    belegt("Die begrenzte Suche erreicht die passende 65. Zeile trotz Zeitgleichheit und abgebrochenem Folgelauf");

    zeit("2027-01-08 09:00:00");
    const vorWechsel = deployTicket();
    zeit("2027-01-08 09:01:00");
    assert.equal(asRole(deployRolle, deployAusfuehrung(vorWechsel)), "ticket-unwirksam|0");
    zeit("2027-01-08 11:00:00");
    assert.equal(asRole(deployRolle, deploySperre), "t");
    zeit("2027-01-08 09:00:00");
    assert.equal(asRole(deployRolle, deployAusfuehrung(vorWechsel)), "ticket-unwirksam|0");
    const alt = altesStartrecht();
    alt();
    assert.equal(asRole(deployRolle, deployReservierung), "bereits-reserviert|");
    belegt("Widerruf vor Altstart sperrt auch ein verspätetes gültiges Ticket, Tageskontingent bleibt belegt");

    zeit("2027-01-09 09:00:00");
    const vorAbbruch = deployTicket();
    const lauf = nebenverbindung();
    const endeAbbruch = once(lauf, "exit");
    try {
      lauf.stderr.resume();
      const offen = quittung(lauf, endeAbbruch, "TEST_DEPLOY_OFFEN");
      lauf.stdin.write(`set role ${deployRolle};\nbegin;\n${deployAusfuehrung(vorAbbruch)}\n\\echo TEST_DEPLOY_OFFEN\n`);
      assert.match(await offen, /^kein-sicherer-kandidat\|0/m);
      assert.equal(asRole(deployRolle, deploySperre), "f");
      assert.equal(start("ausgabe"), "");
    } finally {
      // EOF ohne Commit simuliert einen getrennten abgebrochenen DB-Client.
      lauf.stdin.end();
      assert.equal((await endeAbbruch)[0], 0);
    }
    assert.equal(asRole(deployRolle, deploySperre), "t");
    assert.equal(asRole(deployRolle, deployAusfuehrung(vorAbbruch)), "ticket-unwirksam|0");
    const nachAbbruch = altesStartrecht();
    nachAbbruch();
    belegt("Offene Ausführung sperrt Arbeitsaufnahme und Wechselquittung; Verbindungsabbruch und Widerruf geben den Rückweg frei");
  } finally {
    H.datenbankEntfernen(konfig, restore);
    H.datenbankEntfernen(konfig, db);
    fs.rmSync(pruefbereich, { recursive: true, force: true });
  }
  console.log(`PASS ${pass}  FAIL 0`);
}

main().catch(error => {
  // Nur synthetische Assertions/Fehler; Subprozessargumente und SQL nie ausgeben.
  const zeile = String(error.stderr || "").split("\n").find(s => s.startsWith("ERROR:"));
  console.error(zeile || error.message, String(error.stack || "").split("\n").find(s => s.includes(__filename)));
  process.exitCode = 1;
});
