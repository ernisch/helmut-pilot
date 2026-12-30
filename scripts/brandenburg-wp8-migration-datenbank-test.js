"use strict";

// Brandenburg WP8: reiner SQL-Vertragstest der Leser-Migrationen auf isolierter
// PostgreSQL 17. Kein GoTrue, kein PostgREST, kein HTTP, kein Modell, keine
// Produktion. Die Autorisierungsidentitaet wird fuer den SQL-Vertrag sauber
// durch eine synthetische `helmut_authz.can_access`-Funktion nachgebildet; es
// wird ausdruecklich kein echter GoTrue-/Auth-Lauf behauptet.
//
// Aufruf ueber scripts/lokal.js mit vorhandener isolierter PostgreSQL:
//   HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT=5433 HELMUT_TEST_PG_USER=postgres \
//   PGPASSWORD=... PATH=<pg-bin>:$PATH \
//   node scripts/lokal.js -- node scripts/brandenburg-wp8-migration-datenbank-test.js
// Alternativ ist ein lokaler Unix-Socket-Pfad als HELMUT_TEST_PG_HOST zulaessig.
// Fehlt die isolierte PostgreSQL, wird die konkrete fehlende Voraussetzung
// benannt (kein pauschaler GoTrue-Hinweis).

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const WP8 = require("../lib/helmut/brandenburg-wp8-serienstand");
const { hash } = require("../lib/helmut/quellen-bundestag-termine");
const { berlinTagKey } = require("../lib/helmut/briefing-frische");
const MIGRATIONS = path.join(ROOT, "supabase/migrations");
const ORIG_NAME = "20261212190000_brandenburg_wp8_lesepfad.sql";
const FWD_NAME = "20261230120000_brandenburg_wp8_titel.sql";
const ROLLBACK_NAME = "rollback_20261230120000_brandenburg_wp8_titel.sql";
const ORIG_SHA256 = "996ce6e2810fdde1a5843ec703401a74e19dbe106b5fcaf117bf05f2f55cb3b6";
const PG = {
  host: process.env.HELMUT_TEST_PG_HOST || "",
  port: process.env.HELMUT_TEST_PG_PORT || "5432",
  user: process.env.HELMUT_TEST_PG_USER || "postgres",
  passwort: process.env.PGPASSWORD || ""
};
const PFLICHT = process.env.HELMUT_REQUIRE_PG === "1"
  || (process.env.CI === "true" && process.env.HELMUT_OFFLINE_TEST !== "1");
let pass = 0;
let fail = 0;

function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log("  PASS  " + name);
  } catch (error) {
    fail += 1;
    console.log("  FAIL  " + name + " — " + (error && error.message ? error.message : String(error)));
    throw error;
  }
}
const lit = value => "'" + String(value).replaceAll("'", "''") + "'";

function lokaleVerbindung() {
  if (/^(?:127\.0\.0\.1|localhost|::1)$/.test(PG.host)) return true;
  return path.isAbsolute(PG.host)
    && (PG.host.startsWith("/tmp/") || PG.host.startsWith("/private/tmp/"));
}

function voraussetzungFehlt(text) {
  if (PFLICHT) {
    console.error("FEHLSCHLAG Brandenburg-WP8-SQL-Vertrag: " + text);
    process.exit(1);
  }
  console.log("OFFEN Brandenburg-WP8-SQL-Vertrag — " + text);
  console.log("Konkrete Voraussetzung: erreichbare isolierte PostgreSQL 17 mit HELMUT_TEST_PG_HOST, "
    + "HELMUT_TEST_PG_PORT, HELMUT_TEST_PG_USER (optional PGPASSWORD) und psql im PATH. "
    + "GoTrue ist fuer diesen reinen SQL-Vertrag nicht erforderlich.");
  console.log(`PASS ${pass}  FAIL ${fail}  OFFEN 1`);
  process.exit(0);
}

function psql(db, sql) {
  return execFileSync("psql", ["-X", "-q", "-w", "-h", PG.host, "-p", String(PG.port),
    "-U", PG.user, "-d", db, "-tA", "-v", "ON_ERROR_STOP=1"], {
    input: sql, encoding: "utf8", timeout: 30000,
    env: { PATH: process.env.PATH, LANG: "C", TZ: "UTC", PGCONNECT_TIMEOUT: "3",
      ...(PG.passwort ? { PGPASSWORD: PG.passwort } : {}) },
    maxBuffer: 16 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"]
  }).trim();
}
const psqlDatei = (db, name) => psql(db, fs.readFileSync(path.join(MIGRATIONS, name), "utf8"));
const rpc = (db, mandate) => JSON.parse(psql(db,
  `select public.op03_brandenburg_wp8_serienstaende(${lit(mandate)})::text;`));

function hashFunktion() {
  const datei = fs.readFileSync(path.join(MIGRATIONS, "20261127131039_ko_quellenfassungen.sql"), "utf8");
  const start = datei.indexOf("create function public.helmut_quellenfassung_json");
  const ende = datei.indexOf("$$;", start);
  assert.ok(start >= 0 && ende > start, "helmut_quellenfassung_json nicht gefunden");
  return datei.slice(start, ende + 3);
}

function bootstrap(db) {
  psql(db, `
    do $$ begin
      if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
    end $$;
    create schema helmut_authz;
    -- Synthetische Autorisierungsidentitaet fuer den reinen SQL-Vertrag (kein GoTrue).
    create function helmut_authz.can_access(p_mandate_id text, p_schreiben boolean)
      returns boolean language sql stable security definer set search_path = '' as $$
        select not coalesce(p_schreiben, false)
          and p_mandate_id in ('fixture-wp8', 'fixture-wp8b', 'fixture-wp7', 'fixture-berlin')
      $$;
    create table public.mandate_profiles (
      user_id text primary key, politische_ebene text, bundesland text,
      profil_extras jsonb not null default '{}'::jsonb);
    create table public.raw_documents (
      id text primary key, marker text, url text, canonical_url text, source_id text, source_type text,
      source_name text, title text, summary text, content_hash text, link_type text,
      cluster_id text, confidence text, document_type text,
      published_at timestamptz, retrieved_at timestamptz, wahlperiode text,
      raw jsonb not null default '{}', finding_count integer not null default 1);
    ${hashFunktion()}
    insert into public.mandate_profiles(user_id, politische_ebene, bundesland, profil_extras) values
      ('fixture-wp8', 'Landtag', 'Brandenburg', '{"wahlperiode":8}'::jsonb),
      ('fixture-wp8b', 'Landtag', 'Brandenburg', '{"wahlperiode":8}'::jsonb),
      ('fixture-wp7', 'Landtag', 'Brandenburg', '{"wahlperiode":7}'::jsonb),
      ('fixture-berlin', 'Landtag', 'Berlin', '{"wahlperiode":8}'::jsonb),
      ('fixture-fremd', 'Landtag', 'Brandenburg', '{"wahlperiode":8}'::jsonb);
  `);
}

function xmlText(s) {
  return String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function xmlFor(datum, titel, nr) {
  return '<?xml version="1.0" encoding="utf-8" ?>'
    + `<Export aktualisiert="${datum}T02:24:18"><Vorgang><VNr>V-${nr}</VNr>`
    + '<VTypL>Gesetzgebung</VTypL>'
    + `<Dokument><Wp>8</Wp><DHerk>BRA</DHerk><DokArt>Drs</DokArt><DokNr>08/${nr}</DokNr>`
    + `<DokDat>${datum.split("-").reverse().join(".")}</DokDat>`
    + `${titel == null ? "" : `<Titel>${xmlText(titel)}</Titel>`}`
    + `<LokURL>https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2700/${nr}.pdf</LokURL>`
    + "</Dokument></Vorgang></Export>";
}
function rowFor({ abgerufenAm, titel, nr }) {
  const tag = berlinTagKey(new Date(abgerufenAm));
  const row = WP8.serienRohdokument({ url: WP8.URL, abgerufenAm, xml: xmlFor(tag, titel, nr) });
  return { ...row, finding_count: 1 };
}
function legacyFrom(row) {
  const legacy = structuredClone(row);
  const stand = legacy.raw[WP8.ROHFELD];
  const { belegHash, ...basis } = stand;
  basis.dokumente = basis.dokumente.map(({ titel, ...dokument }) => dokument);
  const legacyHash = hash(basis);
  legacy.id = `rd-${legacyHash}`;
  legacy.content_hash = legacyHash;
  legacy.raw[WP8.ROHFELD] = { ...basis, belegHash: legacyHash };
  return legacy;
}
function insertRow(db, row) {
  psql(db, `insert into public.raw_documents select * from jsonb_populate_record(null::public.raw_documents,
    ${lit(JSON.stringify(row))}::jsonb);`);
}
function assertZeile(erhalten, original, titel) {
  assert.equal(erhalten.id, original.id, "ID erhalten");
  assert.equal(erhalten.content_hash, original.content_hash, "content_hash erhalten");
  assert.equal(erhalten.retrieved_at === original.retrieved_at
    || Date.parse(erhalten.retrieved_at) === Date.parse(original.retrieved_at), true, "retrieved_at erhalten");
  assert.deepEqual(erhalten.raw[WP8.ROHFELD], original.raw[WP8.ROHFELD], "Originalrohform und Hash erhalten");
  const stand = WP8.leseStand(erhalten);
  assert.ok(stand, "JS-Validator akzeptiert Zeile");
  assert.equal(stand.dokumente.length, 1);
  if (titel === undefined) {
    assert.equal(Object.hasOwn(stand.dokumente[0], "titel"), false, "Altform ohne titel-Schluessel");
  } else {
    assert.equal(Object.hasOwn(stand.dokumente[0], "titel"), true, "Neue Form mit titel-Schluessel");
    assert.equal(stand.dokumente[0].titel, titel);
  }
}
function assertVertrag(db, phase) {
  assert.equal(psql(db, `select (
      to_regprocedure('public.op03_brandenburg_wp8_serienstaende(text)') is not null
      and to_regprocedure('helmut_authz.brandenburg_wp8_serienstaende(text)') is not null
      and pg_get_function_result('public.op03_brandenburg_wp8_serienstaende(text)'::regprocedure) = 'jsonb'
      and has_function_privilege('authenticated', 'public.op03_brandenburg_wp8_serienstaende(text)', 'EXECUTE')
      and has_function_privilege('authenticated', 'helmut_authz.brandenburg_wp8_serienstaende(text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.op03_brandenburg_wp8_serienstaende(text)', 'EXECUTE')
      and not has_function_privilege('service_role', 'public.op03_brandenburg_wp8_serienstaende(text)', 'EXECUTE')
    )::text;`), "true", `Signatur/Rechte ${phase}`);
  assert.deepEqual(rpc(db, "fixture-fremd"), [], `Mandantengrenze ${phase}`);
  assert.deepEqual(rpc(db, "fixture-wp7"), [], `WP7-Ausschluss ${phase}`);
  assert.deepEqual(rpc(db, "fixture-berlin"), [], `Berlin-Ausschluss ${phase}`);
}
function cleanupDb(db) {
  try { psql("postgres", `drop database if exists ${db} with (force);`); } catch { /* best effort */ }
}

async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv", "Nur ueber scripts/lokal.js starten");
  console.log("Helmut — Brandenburg WP8 reiner SQL-Vertrag (isoliertes PostgreSQL, ohne GoTrue)");
  if (!PG.host) return voraussetzungFehlt("HELMUT_TEST_PG_HOST ist nicht gesetzt.");
  if (!lokaleVerbindung()) throw Error("HELMUT_TEST_PG_HOST muss lokal (127.0.0.1/localhost/::1 oder /tmp-Socket) sein");
  const psqlVersion = spawnSync("psql", ["--version"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  if (psqlVersion.status !== 0) return voraussetzungFehlt("psql ist nicht im PATH erreichbar.");
  try { psql("postgres", "select 1;"); }
  catch (error) {
    return voraussetzungFehlt("isolierte PostgreSQL unter " + PG.host + ":" + PG.port
      + " ist nicht erreichbar (" + String(error.stderr || error.message || "unbekannt").split("\n")[0].slice(0, 160) + ").");
  }

  const origDatei = fs.readFileSync(path.join(MIGRATIONS, ORIG_NAME));
  assert.equal(crypto.createHash("sha256").update(origDatei).digest("hex"), ORIG_SHA256,
    "20261212190000 muss bytegleich zur eingecheckten main-Fassung sein");
  assert.ok(ORIG_NAME < FWD_NAME, "Migrationsfolge: Erstmigration vor Titel-Folgemigration");

  const jetzt = Date.now();
  const legacyRow = legacyFrom(rowFor({ abgerufenAm: new Date(jetzt - 7200000).toISOString(),
    titel: "Alt ohne Titel", nr: "2701" }));
  const neuTitel = "Prüfung & Änderung – Titel mit Ümlaut";
  const neuRow = rowFor({ abgerufenAm: new Date(jetzt - 3600000).toISOString(), titel: neuTitel, nr: "2702" });
  const neuOhneTitelRow = rowFor({ abgerufenAm: new Date(jetzt - 1800000).toISOString(), titel: null, nr: "2703" });
  assert.ok(WP8.leseStand(legacyRow) && WP8.leseStand(neuRow) && WP8.leseStand(neuOhneTitelRow),
    "JS akzeptiert Alt-, Neu- und Neu-ohne-Titel-Zeile");

  const suffix = crypto.randomBytes(4).toString("hex");
  const freshDb = "helmut_wp8_migration_fresh_" + suffix;
  const upgradeDb = "helmut_wp8_migration_upgrade_" + suffix;
  try {
    cleanupDb(freshDb);
    cleanupDb(upgradeDb);
    psql("postgres", `create database ${freshDb}; create database ${upgradeDb};`);
    bootstrap(freshDb);
    bootstrap(upgradeDb);

    // A) Erstinstallation: Erstmigration + Titel-Folgemigration.
    psqlDatei(freshDb, ORIG_NAME);
    psqlDatei(freshDb, FWD_NAME);
    psqlDatei(freshDb, FWD_NAME); // wiederholte Anwendung bleibt idempotent
    assertVertrag(freshDb, "Erstinstallation");

    check("Erstinstallation: alter Stand ohne Titel allein", () => {
      insertRow(freshDb, legacyRow);
      const gelesen = rpc(freshDb, "fixture-wp8");
      assert.equal(gelesen.length, 1);
      assertZeile(gelesen[0], legacyRow, undefined);
    });
    check("Erstinstallation: neuer Stand mit Titel allein", () => {
      psql(freshDb, `delete from public.raw_documents where id = ${lit(legacyRow.id)};`);
      insertRow(freshDb, neuRow);
      const gelesen = rpc(freshDb, "fixture-wp8");
      assert.equal(gelesen.length, 1);
      assertZeile(gelesen[0], neuRow, neuTitel);
    });
    check("Erstinstallation: alter und neuer Stand zusammen — voller gültiger Satz, Form/Hash je Zeile", () => {
      insertRow(freshDb, legacyRow);
      const gelesen = rpc(freshDb, "fixture-wp8");
      assert.equal(gelesen.length, 2);
      assertZeile(gelesen[0], neuRow, neuTitel);
      assertZeile(gelesen[1], legacyRow, undefined);
      for (const mandate of ["fixture-wp8b"]) {
        const weiterer = rpc(freshDb, mandate);
        assert.equal(weiterer.length, 2);
        assertZeile(weiterer[0], neuRow, neuTitel);
        assertZeile(weiterer[1], legacyRow, undefined);
      }
      assertVertrag(freshDb, "Mischstand");
    });
    check("Erstinstallation: neue Form mit titel=null bleibt erhalten", () => {
      psql(freshDb, `delete from public.raw_documents;`);
      insertRow(freshDb, neuOhneTitelRow);
      const gelesen = rpc(freshDb, "fixture-wp8");
      assert.equal(gelesen.length, 1);
      assertZeile(gelesen[0], neuOhneTitelRow, null);
      assert.equal(Object.hasOwn(gelesen[0].raw[WP8.ROHFELD].dokumente[0], "titel"), true);
    });

    // B) Upgrade: Erstmigration vorhanden, Altzeile geschrieben, dann Folgemigration
    // und Rückweg; danach Mischstand mit neuer Titelzeile.
    psqlDatei(upgradeDb, ORIG_NAME);
    insertRow(upgradeDb, legacyRow);
    check("Upgrade: Altmigration liest Altzeile vor der Folgemigration", () => {
      const gelesen = rpc(upgradeDb, "fixture-wp8");
      assert.equal(gelesen.length, 1);
      assertZeile(gelesen[0], legacyRow, undefined);
    });
    psqlDatei(upgradeDb, FWD_NAME);
    check("Upgrade: Altzeile bleibt nach der Folgemigration erhalten", () => {
      const gelesen = rpc(upgradeDb, "fixture-wp8");
      assert.equal(gelesen.length, 1);
      assertZeile(gelesen[0], legacyRow, undefined);
    });
    psqlDatei(upgradeDb, ROLLBACK_NAME);
    check("Rückweg: Altzeile bleibt mit alter Funktion und Rechten lesbar", () => {
      const gelesen = rpc(upgradeDb, "fixture-wp8");
      assert.equal(gelesen.length, 1);
      assertZeile(gelesen[0], legacyRow, undefined);
      assertVertrag(upgradeDb, "Rückweg");
    });
    psqlDatei(upgradeDb, FWD_NAME);
    insertRow(upgradeDb, neuRow);
    check("Upgrade + erneute Folgemigration: Mischstand aus Alt- und Titelzeile vollständig", () => {
      const gelesen = rpc(upgradeDb, "fixture-wp8");
      assert.equal(gelesen.length, 2);
      assertZeile(gelesen[0], neuRow, neuTitel);
      assertZeile(gelesen[1], legacyRow, undefined);
      assertVertrag(upgradeDb, "Mischstand");
    });
    psqlDatei(upgradeDb, ROLLBACK_NAME);
    check("Rückweg bei gemischtem Bestand sperrt geschlossen (kein falscher Beleg)", () => {
      assert.deepEqual(rpc(upgradeDb, "fixture-wp8"), []);
    });
    psqlDatei(upgradeDb, FWD_NAME);
    check("Erneute Folgemigration stellt den vollen Mischstand wieder her", () => {
      const gelesen = rpc(upgradeDb, "fixture-wp8");
      assert.equal(gelesen.length, 2);
      assertZeile(gelesen[0], neuRow, neuTitel);
      assertZeile(gelesen[1], legacyRow, undefined);
      assertVertrag(upgradeDb, "Wiederherstellung");
    });
    console.log(`PASS ${pass}  FAIL ${fail}  (reiner SQL-Vertrag ohne GoTrue/PostgREST/Netz/Modell)`);
  } finally {
    cleanupDb(freshDb);
    cleanupDb(upgradeDb);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
