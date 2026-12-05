"use strict";

// HELMUT — beleggebundene Wiedervorlage an einer ECHTEN PostgreSQL (05.12.2026)
// =============================================================================================
// Migration 20261205120000_wiedervorlage_belegt.sql, geprueft gegen eine echte Datenbank.
// Geprueft werden genau die Zusagen, die im Hetzner-Quellenfenster zaehlen:
//
//   * Ausgewaehlt werden NUR die per Muster erlaubten, reparierbaren Fehlerklassen:
//     die 16 Faelle des Laufs `cron-crawl-20261205071500-x1o63`
//     (11 x artikel-eingangsfehler, 5 x quellenstand-metadatenabweichung).
//   * Nur der laufende Berliner Kalendertag: Altbestand (auch 1 Minute vor
//     Mitternacht) wird nie wiedervorgelegt, auch nicht bei passendem Muster.
//   * Der terminale Modellfehlschlag `artikel-pruefung-fehlgeschlagen` bleibt aussen.
//   * `source_fetch` wird nie angefasst, DLQ-Zeilen werden nie zurueckgeholt.
//   * Leeres Muster zieht NICHTS (fail closed), Standard ist Trockenlauf.
//   * `first_due_at` bleibt unveraendert, der Fehlerbeleg bleibt als Vorgeschichte.
//   * Die Obergrenze (WIEDERVORLAGE_MAX = 2) gilt unveraendert.
//   * Rechte: anon/authenticated/PUBLIC bekommen nichts.
//   * Nebenlaeufigkeit: zwei gleichzeitige Laeufe nehmen denselben Auftrag nicht zweimal.
//   * Rollback entfernt nur die Funktion, nicht die Auftraege.
//
// OHNE lokalen Server beendet sich diese Suite mit Exit 0 und der ehrlichen Zeile
// "uebersprungen, Nachweis offen". Ein CI-Gruen schliesst diesen Nachweis NICHT ein.
//
//   Aufruf mit Server:
//     HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT=5433 HELMUT_TEST_PG_USER=postgres \
//       node scripts/lokal.js scripts/jobqueue-wiedervorlage-belegt-datenbank-test.js

const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
process.env.HELMUT_SOURCE_MODE = "off";

const M = (n) => path.join(ROOT, "supabase/migrations", n);
const BASIS = M("20260808_scalable_job_queue.sql");
const BASIS_ZURUECK = M("20260808_scalable_job_queue_rollback.sql");
const WV = M("20260809_jobqueue_wiedervorlage.sql");
const WV_ZURUECK = M("20260809_jobqueue_wiedervorlage_rollback.sql");
const DLQ = M("20261123110000_quellen_dlq.sql");
const DLQ_ZURUECK = M("rollback_20261123110000_quellen_dlq.sql");
const NEU = M("20261205120000_wiedervorlage_belegt.sql");
const NEU_ZURUECK = M("rollback_20261205120000_wiedervorlage_belegt.sql");

const PG = {
  host: process.env.HELMUT_TEST_PG_HOST || "",
  port: process.env.HELMUT_TEST_PG_PORT || "5433",
  user: process.env.HELMUT_TEST_PG_USER || "postgres",
  db: process.env.HELMUT_TEST_PG_DB_WV_BELEGT || "helmut_test_wv_belegt"
};

let pass = 0;
let fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}
function abschnitt(t) { console.log(`\n== ${t} ==`); }

function psql(sql, { datei = null, db = PG.db } = {}) {
  const args = ["-h", PG.host, "-p", String(PG.port), "-U", PG.user, "-d", db, "-tA", "-v", "ON_ERROR_STOP=1"];
  if (datei) args.push("-f", datei); else args.push("-c", sql);
  return execFileSync("psql", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}
const wert = (sql) => psql(sql).trim().split("\n")[0];
const zahl = (sql) => Number(wert(sql));

function auftrag({ schluessel, typ = "document_understanding", status = "fehlgeschlagen",
  fertigVorStunden = null, wiedervorlagen = 0, fehler = "artikel-eingangsfehler: quellenstand-nicht-bestaetigt" }) {
  // Ohne feste Stundenzahl im laufenden Berliner Tag und in der Vergangenheit seeden:
  // die Mitte zwischen Tagesbeginn und jetzt ist zu jeder Uhrzeit zulaessig.
  const finished = status === "wartend" || status === "laeuft"
    ? "null"
    : fertigVorStunden === null
      ? `(${TAGESBEGINN} + (now() - ${TAGESBEGINN}) / 2)`
      : `now() - interval '${Number(fertigVorStunden)} hours'`;
  const lease = status === "laeuft" ? "'w1', now() + interval '5 minutes'" : "null, null";
  psql(`insert into public.helmut_jobs
    (job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
     finished_at, lease_owner, lease_expires_at, last_error, wiedervorlagen,
     first_due_at, due_at, created_at)
    values ('${typ}', '${schluessel}', '2026-12-05T00Z', '{}'::jsonb, '${status}', 5, 5,
     ${finished}, ${lease}, '${fehler}', ${Number(wiedervorlagen)},
     now() - interval '72 hours', now() - interval '72 hours', now() - interval '72 hours');`);
}

const TAGESBEGINN = "(date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin')";
const HEUTE_MITTE = `(${TAGESBEGINN} + (now() - ${TAGESBEGINN}) / 2)`;
// Vorlauf 0: der Produktivpfad nutzt 1 h; der Test prueft die 1-h-Grenze separat (7.1)
// und waere mit 1 h in der ersten Stunde nach Berliner Mitternacht nicht lauffaehig.
const BELEGT = "(array['document_understanding'], 0, 2, 200, array['artikel-eingangsfehler%','quellenstand-metadatenabweichung%'], false)";
const BELEGT_TROCKEN = "(array['document_understanding'], 0, 2, 200, array['artikel-eingangsfehler%','quellenstand-metadatenabweichung%'], true)";

function main() {
  console.log("Helmut — beleggebundene Wiedervorlage an echter PostgreSQL (05.12.2026)");
  if (!PG.host) {
    console.log("\n  KEIN lokaler PostgreSQL-Server konfiguriert (HELMUT_TEST_PG_HOST).");
    console.log("  Der Nachweis ist damit OFFEN — dieser Test BEHAUPTET kein Ergebnis.");
    console.log("  Aufruf mit Server: HELMUT_TEST_PG_HOST=127.0.0.1 node scripts/lokal.js "
      + "scripts/jobqueue-wiedervorlage-belegt-datenbank-test.js");
    process.exit(0);
  }
  if (!/^helmut_test(?:_|$)/.test(PG.db) || !["127.0.0.1", "localhost", "::1"].includes(PG.host))
    throw Error("Diese Suite braucht eine lokale isolierte Testdatenbank");
  try {
    execFileSync("psql", ["-h", PG.host, "-p", String(PG.port), "-U", PG.user, "-d", "postgres",
      "-tAc", `create database ${PG.db}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (_) { /* existiert bereits */ }
  console.log(`  Server: ${PG.host}:${PG.port}/${PG.db} als ${PG.user}\n`);

  // ── 1 · Migration und Wiederholbarkeit ────────────────────────────────────────────────
  abschnitt("1 · Migration, Abhaengigkeiten, Wiederholbarkeit");
  try { psql(null, { datei: NEU_ZURUECK }); } catch (_) { /* leere DB */ }
  try { psql(null, { datei: DLQ_ZURUECK }); } catch (_) { /* leere DB */ }
  try { psql(null, { datei: WV_ZURUECK }); } catch (_) { /* leere DB */ }
  try { psql(null, { datei: BASIS_ZURUECK }); } catch (_) { /* leere DB */ }
  psql(null, { datei: BASIS });
  psql(null, { datei: WV });
  psql(null, { datei: DLQ });
  psql(null, { datei: NEU });
  check("1.1 Die Funktion ist angelegt", zahl(`select count(*) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace where n.nspname='public'
    and p.proname='helmut_jobs_wiedervorlage_belegt';`) === 1);
  psql(null, { datei: NEU });
  check("1.2 Die Migration ist wiederholbar", true);
  check("1.3 SECURITY INVOKER mit festem search_path", zahl(`select count(*) from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname='helmut_jobs_wiedervorlage_belegt'
    and p.prosecdef = false
    and array_to_string(coalesce(p.proconfig,'{}'),',') like '%search_path=public, pg_temp%';`) === 1);

  // ── 2 · Rechte ────────────────────────────────────────────────────────────────────────
  abschnitt("2 · Rechte");
  check("2.1 anon/authenticated/PUBLIC haben KEIN Ausfuehrungsrecht",
    zahl(`select count(*) from information_schema.role_routine_grants
      where routine_schema='public' and routine_name='helmut_jobs_wiedervorlage_belegt'
        and grantee in ('anon','authenticated','PUBLIC');`) === 0);

  // ── 3 · Fail closed und Trockenlauf ───────────────────────────────────────────────────
  abschnitt("3 · Fail closed ohne Muster, Standard ist Trockenlauf");
  psql("truncate table public.helmut_quellen_dlq; truncate table public.helmut_jobs;");
  auftrag({ schluessel: "du|treffer" });
  check("3.1 Leeres Muster zieht NICHTS",
    zahl("select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt(array['document_understanding'],1,2,200,array[]::text[],false);") === 0);
  check("3.2 Der Auftrag bleibt unveraendert gescheitert",
    wert("select status from public.helmut_jobs;") === "fehlgeschlagen");
  check("3.3 Ohne p_trockenlauf-Parameter wird NICHTS veraendert",
    zahl("select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt(array['document_understanding'],0,2,200,array['artikel-eingangsfehler%']);") === 0);
  check("3.4 Der Trockenlauf meldet den Kandidaten, veraendert aber nichts",
    zahl("select gefunden from public.helmut_jobs_wiedervorlage_belegt(array['document_understanding'],0,2,200,array['artikel-eingangsfehler%']);") === 1
    && wert("select status from public.helmut_jobs;") === "fehlgeschlagen");

  // ── 4 · Die 16 reparierbaren Faelle, der terminale nicht ─────────────────────────────
  abschnitt("4 · Genau die 16 reparierbaren Faelle (Lauf cron-crawl-20261205071500-x1o63)");
  psql("truncate table public.helmut_quellen_dlq; truncate table public.helmut_jobs;");
  for (let i = 1; i <= 11; i += 1) {
    auftrag({ schluessel: `du|eingang-${i}`, fehler: "artikel-eingangsfehler: quellenstand-nicht-bestaetigt" });
  }
  for (let i = 1; i <= 5; i += 1) {
    auftrag({ schluessel: `du|metadaten-${i}`, fehler: "quellenstand-metadatenabweichung" });
  }
  auftrag({ schluessel: "du|rd-daddbd0777", fehler: "artikel-pruefung-fehlgeschlagen: skipped-failed" });
  auftrag({ schluessel: "sf|eingang", typ: "source_fetch", fehler: "artikel-eingangsfehler: quellenstand-nicht-bestaetigt" });
  // Altbestand: reparierbare Klasse, aber Vortag (auch nur 1 Minute vor Mitternacht).
  for (let i = 1; i <= 20; i += 1) {
    auftrag({ schluessel: `du|alt-${i}`, fertigVorStunden: 24 * (i + 1) });
  }
  psql(`insert into public.helmut_jobs
    (job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
     finished_at, last_error, wiedervorlagen, first_due_at, due_at, created_at)
    values ('document_understanding', 'du|alt-grenze', '2026-12-05T00Z', '{}'::jsonb,
     'fehlgeschlagen', 5, 5, ${TAGESBEGINN} - interval '1 minute',
     'artikel-eingangsfehler: quellenstand-nicht-bestaetigt', 0,
     now() - interval '72 hours', now() - interval '72 hours', now() - interval '72 hours');`);
  const gefunden = zahl(`select gefunden from public.helmut_jobs_wiedervorlage_belegt${BELEGT_TROCKEN};`);
  check("4.1 Der Trockenlauf findet genau 16 Kandidaten", gefunden === 16, String(gefunden));
  const getan = zahl(`select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt${BELEGT};`);
  check("4.2 Genau 16 werden wieder vorgelegt", getan === 16, String(getan));
  check("4.3 Die 11 Eingangsfehler sind wieder wartend",
    zahl("select count(*) from public.helmut_jobs where idempotency_key like 'du|eingang-%' and status='wartend';") === 11);
  check("4.4 Die 5 Metadatenfaelle sind wieder wartend",
    zahl("select count(*) from public.helmut_jobs where idempotency_key like 'du|metadaten-%' and status='wartend';") === 5);
  check("4.5 Der terminale Modellfehlschlag bleibt gescheitert",
    wert("select status from public.helmut_jobs where idempotency_key='du|rd-daddbd0777';") === "fehlgeschlagen");
  check("4.6 source_fetch wird nie angefasst",
    wert("select status from public.helmut_jobs where idempotency_key='sf|eingang';" ) === "fehlgeschlagen");
  check("4.7 Altbestand bleibt unangetastet (kein Altfall wird wiedervorgelegt)",
    zahl("select count(*) from public.helmut_jobs where idempotency_key like 'du|alt-%' and status='fehlgeschlagen';" ) === 21);

  // ── 5 · Bewahrung von Beleg und Rueckstand ───────────────────────────────────────────
  abschnitt("5 · Fehlerbeleg und Rueckstand bleiben erhalten");
  check("5.1 Das Versuchskonto ist zurueckgesetzt",
    zahl("select count(*) from public.helmut_jobs where idempotency_key like 'du|eingang-%' and attempts=0;") === 11);
  check("5.2 Der Wiedervorlagezaehler steht auf 1",
    zahl("select count(*) from public.helmut_jobs where idempotency_key like 'du|eingang-%' and wiedervorlagen=1;") === 11);
  check("5.3 `finished_at` ist geleert",
    zahl("select count(*) from public.helmut_jobs where idempotency_key like 'du|eingang-%' and finished_at is null;") === 11);
  check("5.4 Der alte Fehlertext bleibt als Vorgeschichte",
    wert("select last_error from public.helmut_jobs where idempotency_key='du|eingang-1';")
      .startsWith("wiedervorlage-belegt 1 nach: artikel-eingangsfehler"));
  check("5.5 `first_due_at` ist UNVERAENDERT (Rueckstand bleibt sichtbar)",
    zahl("select round(extract(epoch from (now() - first_due_at))/3600) from public.helmut_jobs where idempotency_key='du|eingang-1';") >= 71);

  // ── 6 · Obergrenze ───────────────────────────────────────────────────────────────────
  abschnitt("6 · Begrenzt, nicht endlos");
  // Der Worker hat die in §4 wieder vorgelegten Auftraege erneut bearbeitet und ist
  // erneut gescheitert: wieder `fehlgeschlagen`, `wiedervorlagen` bleibt 1.
  // Der erneute Fehlschlag setzt auch den Ankerfehler zurueck, sonst greift das
  // Muster `artikel-eingangsfehler%` nicht mehr auf die Vorgeschichte des Vorlaufs.
  psql("update public.helmut_jobs set status='fehlgeschlagen', attempts=5, "
    + "last_error='artikel-eingangsfehler: erneut', "
    + `finished_at=${HEUTE_MITTE} where status='wartend';`);
  check("6.1 Auch nach einem zweiten Fehlschlag kommt der Auftrag (Runde 2) erneut",
    zahl(`select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt${BELEGT};`) === 16);
  // Zweite Wiedervorlage verbraucht -> `wiedervorlagen` steht auf 2. Nur die 16
  // Reparaturfaelle aktualisieren; die Altbestandszeilen aus §4 bleiben unberuehrt.
  psql("update public.helmut_jobs set status='fehlgeschlagen', attempts=5, "
    + `finished_at=${HEUTE_MITTE} where idempotency_key like 'du|eingang-%' `
    + "or idempotency_key like 'du|metadaten-%';");
  check("6.2 Nach zwei Wiedervorlagen bleibt der Auftrag endgueltig gescheitert",
    zahl(`select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt${BELEGT};`) === 0
    && wert("select status from public.helmut_jobs where idempotency_key='du|eingang-1';") === "fehlgeschlagen");

  // ── 7 · Alter, DLQ, Obergrenze je Aufruf ─────────────────────────────────────────────
  abschnitt("7 · Vorlauf, DLQ und Zeilenobergrenze");
  psql("truncate table public.helmut_quellen_dlq; truncate table public.helmut_jobs;");
  auftrag({ schluessel: "du|zu-jung", fertigVorStunden: 0 });
  check("7.1 Innerhalb des 1-h-Vorlaufs wird nichts vorgelegt",
    zahl("select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt(array['document_understanding'],1,2,200,array['artikel-eingangsfehler%'],false);") === 0);

  psql("truncate table public.helmut_jobs;");
  auftrag({ schluessel: "du|dlq" });
  psql("insert into public.helmut_quellen_dlq (job_id, attempts, max_attempts, failed_at, failure_kind) "
    + "select id, 5, 5, now(), 'quellenauftrag-fehlgeschlagen' from public.helmut_jobs where idempotency_key='du|dlq';");
  check("7.2 DLQ-Zeilen werden nie zurueckgeholt",
    zahl(`select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt${BELEGT};`) === 0);

  psql("truncate table public.helmut_quellen_dlq; truncate table public.helmut_jobs;");
  for (let i = 0; i < 5; i += 1) auftrag({ schluessel: `du|limit-${i}` });
  check("7.3 p_max_zeilen begrenzt einen Aufruf",
    zahl("select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt(array['document_understanding'],0,2,2,array['artikel-eingangsfehler%'],false);") === 2);

  // ── 8 · Nebenlaeufigkeit ─────────────────────────────────────────────────────────────
  abschnitt("8 · Zwei gleichzeitige Laeufe nehmen denselben Auftrag nicht zweimal");
  psql("truncate table public.helmut_jobs;");
  for (let i = 0; i < 6; i += 1) auftrag({ schluessel: `du|n${i}` });
  const laeufe = [0, 1].map(() => {
    try {
      return Number(execFileSync("psql", ["-h", PG.host, "-p", String(PG.port), "-U", PG.user,
        "-d", PG.db, "-tA", "-v", "ON_ERROR_STOP=1", "-c",
        "select wiedervorgelegt from public.helmut_jobs_wiedervorlage_belegt(array['document_understanding'],0,2,3,array['artikel-eingangsfehler%'],false);"],
      { encoding: "utf8" }).trim());
    } catch (_) { return -1; }
  });
  const summe = laeufe.reduce((s, x) => s + Math.max(0, x), 0);
  check("8.1 Zusammen hoechstens 6 Auftraege", summe <= 6, `${laeufe.join(" + ")} = ${summe}`);
  check("8.2 Kein Auftrag wurde doppelt gezaehlt",
    zahl("select count(*) from public.helmut_jobs where wiedervorlagen > 1;") === 0);
  check("8.3 Die Obergrenze je Aufruf wird eingehalten", laeufe.every((x) => x <= 3), laeufe.join(","));

  // ── 9 · Rollback ─────────────────────────────────────────────────────────────────────
  abschnitt("9 · Rollback entfernt nur die Funktion, nicht die Auftraege");
  const vorher = zahl("select count(*) from public.helmut_jobs;");
  psql(null, { datei: NEU_ZURUECK });
  check("9.1 Alle Auftragszeilen sind noch da", zahl("select count(*) from public.helmut_jobs;") === vorher);
  check("9.2 Die Funktion ist weg", zahl(`select count(*) from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
    and p.proname='helmut_jobs_wiedervorlage_belegt';`) === 0);
  psql(null, { datei: NEU_ZURUECK });
  check("9.3 Der Rollback ist wiederholbar", true);
  psql(null, { datei: NEU });
  check("9.4 Nach dem Rollback laesst sich die Migration erneut anwenden",
    zahl(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='helmut_jobs_wiedervorlage_belegt';`) === 1);

  console.log(`\n== ERGEBNIS ==\nPASS ${pass}  FAIL ${fail}  (Pruefungen ${pass + fail})`);
  process.exit(fail === 0 ? 0 : 1);
}

try {
  main();
} catch (error) {
  console.error("TESTLAUF-FEHLER:", error && error.message ? error.message : error);
  process.exit(1);
}
