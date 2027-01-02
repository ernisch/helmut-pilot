"use strict";
// Führt Migration und Rückweg der Ausschuss-Tagesordnungen auf einer isolierten PostgreSQL wirklich aus. Kein Netz, keine Produktion, keine Personendaten.
// Lokal: HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT=5433 node scripts/lokal.js -- node scripts/bundestag-ausschuss-tagesordnungen-datenbank-test.js
// In der Pflichtprüfung läuft er am Ende von quellenrechte-sperre-datenbank-test.js.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const B = require("../lib/helmut/quellen-bundestag-termine"), M = require("../lib/helmut/quellenarchitektur/source-mode");
const NAME = "20270102210000_bundestag_ausschuss_tagesordnungen.sql", ALT = "'rp-bt-termine-arbeit-soziales'";
const lies = name => fs.readFileSync(path.join(__dirname, "../supabase/migrations", name), "utf8");
const NEU = B.QUELLEN.filter(q => q.packageId === "pkg-" + q.id);

function lauf() {
  A.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv", "Nur über scripts/lokal.js starten");
  A.equal(process.env.HELMUT_TEST_PG_HOST, "127.0.0.1", "Nur eine lokale PostgreSQL ist erlaubt");
  const db = "helmut_ausschuss_" + crypto.randomBytes(5).toString("hex"), leer = db + "_leer";
  const psql = (sql, name = db) => execFileSync("psql", ["-X", "-q", "-w", "-h", "127.0.0.1", "-p", process.env.HELMUT_TEST_PG_PORT || "5432",
    "-U", process.env.HELMUT_TEST_PG_USER || "postgres", "-d", name, "-tA", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", timeout: 30000, stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: process.env.PATH, LANG: "C", TZ: "UTC", PGCONNECT_TIMEOUT: "3", PGCLIENTENCODING: "UTF8", ...(process.env.PGPASSWORD ? { PGPASSWORD: process.env.PGPASSWORD } : {}) } }).trim();
  // Die echten Tabellen aus der Architekturmigration, samt Prüfregeln und Fremdschlüsseln.
  const architektur = lies("20260713_source_architecture.sql");
  const tabellen = ["geographies", "political_entities", "publishers", "retrieval_paths", "source_packages", "package_paths"].map(name => {
    const start = architektur.indexOf(`create table if not exists public.${name} (`), ende = architektur.indexOf("\n);", start);
    A(start >= 0 && ende > start, name);
    return architektur.slice(start, ende + 3);
  }).join("\n");
  const stand = () => JSON.parse(psql(`select json_build_object(
    'wege', (select json_object_agg(id, to_jsonb(r) - 'created_at' - 'updated_at') from public.retrieval_paths r),
    'pakete', (select json_object_agg(id, to_jsonb(p) - 'created_at' - 'updated_at') from public.source_packages p),
    'links', (select json_agg(package_id || '>' || retrieval_path_id order by package_id, retrieval_path_id) from public.package_paths));`));
  const scheitert = (sql, grund) => { const davor = stand(); A.throws(() => psql(sql), e => grund.test(String(e.stderr))); A.deepEqual(stand(), davor); };
  let pass = 0;
  const check = (name, fn) => { fn(); pass++; console.log("  PASS  " + name); };
  psql(`create database ${db};`, "postgres"); psql(`create database ${leer};`, "postgres");
  try {
    psql(tabellen + "\ninsert into public.geographies (id, name, level) values ('geo-bund', 'Bund', 'bund');");
    psql(`insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, lifecycle_status)
        values ('publisher-bundestag.de', 'Deutscher Bundestag', 'bundestag.de', 'parliament', 'official_primary', 'active');
      insert into public.source_packages (id, key, name, status, is_base, political_level, geography_id) values
        ('pkg-arbeit-und-soziales', 'arbeit-und-soziales', 'Arbeit und Soziales', 'active', false, 'bund', 'geo-bund'),
        ('pkg-fach-finanzen', 'fach-finanzen', 'Finanzausschuss', 'prepared', false, 'bund', 'geo-bund');
      insert into public.retrieval_paths (id, legacy_source_id, publisher_id, name, method, url, parser, status, activation_mode, represents_type)
        values (${ALT}, 'bt-termine-arbeit-soziales', 'publisher-bundestag.de', 'Arbeit und Soziales: Tagesordnungen', 'structured_download', '${B.QUELLEN[0].url}', 'bundestag-termine-v2', 'healthy', 'auto', 'parliament');
      insert into public.package_paths (package_id, retrieval_path_id) values ('pkg-arbeit-und-soziales', ${ALT});`);
    const vorher = stand();
    let nachher;
    check("Die Migration legt genau die Wege des Codes an und lässt den Bestand unverändert", () => {
      psql(lies(NAME)); nachher = stand();
      A.deepEqual(Object.keys(nachher.wege).sort(), [...Object.keys(vorher.wege), ...NEU.map(q => q.retrievalPathId)].sort());
      A.deepEqual(Object.keys(nachher.pakete).sort(), [...Object.keys(vorher.pakete), ...NEU.map(q => q.packageId)].sort());
      for (const art of ["wege", "pakete"]) for (const id of Object.keys(vorher[art])) A.deepEqual(nachher[art][id], vorher[art][id], id);
      A.equal(nachher.links.length, vorher.links.length + NEU.length);
    });
    check("Der echte Code erkennt jeden neuen Weg als freigegeben, geplant werden nur die Ausschüsse des Mandats", () => {
      const katalog = { retrievalPaths: Object.values(nachher.wege), packages: Object.values(nachher.pakete),
        packagePaths: nachher.links.map(l => ({ package_id: l.split(">")[0], retrieval_path_id: l.split(">")[1] })) };
      for (const q of NEU) A.equal(B.freigabe(M.toCrawlerSource(nachher.wege[q.retrievalPathId]), katalog), true, q.id);
      const profiles = [{ id: "fixture", name: "Synthetisches Mandat", parliamentType: "Bundestag", state: "Berlin", party: "Fraktionslos",
        committees: ["Finanzausschuss"], deputyCommittees: ["Ausschuss für Gesundheit"], focusTopics: ["Verkehr"] }];
      A.deepEqual(M.buildRelationalCrawlPlan({ ...katalog, profiles, legacySources: [], env: {} }).aktiv.map(p => p.id).sort(), ["rp-bt-termine-finanzen", "rp-bt-termine-gesundheit"]);
    });
    check("Eine Wiederholung ändert nichts, auch nach einem erfolgreichen Abruf", () => {
      psql("update public.retrieval_paths set status = 'healthy', last_success_at = '2027-01-03T02:00:00Z' where id = 'rp-bt-termine-finanzen';");
      const davor = stand(); psql(lies(NAME)); A.deepEqual(stand(), davor);
    });
    check("Abweichende Werte brechen Migration und Rückweg ohne Spuren ab", () => {
      for (const [hin, her] of [
        ["update public.retrieval_paths set url = 'https://www.bundestag.de/presse/hib' where id = 'rp-bt-termine-verkehr'", `update public.retrieval_paths set url = '${B.QUELLEN.find(q => q.key === "verkehr").url}' where id = 'rp-bt-termine-verkehr'`],
        ["update public.source_packages set status = 'prepared' where id = 'pkg-bt-termine-haushalt'", "update public.source_packages set status = 'active' where id = 'pkg-bt-termine-haushalt'"],
        ["insert into public.package_paths values ('pkg-fach-finanzen', 'rp-bt-termine-finanzen')", "delete from public.package_paths where package_id = 'pkg-fach-finanzen'"]
      ]) { psql(hin + ";"); for (const sql of [NAME, "rollback_" + NAME]) scheitert(lies(sql), /bt-ausschusswege-abweichend/); psql(her + ";"); }
    });
    check("Der Rückweg stellt genau den Bestand von vorher her, auch bei Wiederholung", () => {
      for (let i = 0; i < 2; i++) { psql(lies("rollback_" + NAME)); A.deepEqual(stand(), vorher); }
    });
    check("Ein fremder Weg mit derselben Adresse oder ein anderer Herausgeber bricht die Migration ab", () => {
      psql(`insert into public.retrieval_paths (id, publisher_id, method, url) values ('rp-fremd', 'publisher-bundestag.de', 'html', '${NEU[0].url}');`);
      scheitert(lies(NAME), /bt-ausschusswege-abweichend/); psql("delete from public.retrieval_paths where id = 'rp-fremd';");
      psql("update public.publishers set lifecycle_status = 'paused';"); scheitert(lies(NAME), /bt-ausschusswege-herausgeber/); psql("update public.publishers set lifecycle_status = 'active';");
    });
    check("Nach dem Rückweg führt eine erneute Anwendung zum selben Endstand", () => { psql(lies(NAME)); A.deepEqual(stand(), nachher); });
    check("Ein leerer Katalog bleibt leer", () => {
      psql(tabellen, leer);
      for (const sql of [NAME, "rollback_" + NAME]) { psql(lies(sql), leer); A.equal(psql("select (select count(*) from public.source_packages) + (select count(*) from public.retrieval_paths);", leer), "0"); }
    });
  } finally {
    for (const name of [db, leer]) psql(`drop database if exists ${name} with (force);`, "postgres");
  }
  return pass;
}
module.exports = { lauf };
if (require.main === module) {
  if (!process.env.HELMUT_TEST_PG_HOST && process.env.HELMUT_REQUIRE_PG !== "1") console.log("OFFEN Ausschuss-Tagesordnungen: HELMUT_TEST_PG_HOST ist nicht gesetzt. Das SQL wurde nicht ausgeführt.");
  else console.log(`PASS ${lauf()}  FAIL 0`);
}
