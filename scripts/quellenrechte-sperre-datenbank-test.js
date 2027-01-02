"use strict";
// Führt Migration und Rückweg der Quellenrechte, des IAB-Forums und des DIW Wochenberichts auf einer isolierten PostgreSQL wirklich aus. Kein Netz, keine Produktion.
// Aufruf: HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT=5433 HELMUT_TEST_PG_USER=postgres \
//   node scripts/lokal.js -- node scripts/quellenrechte-sperre-datenbank-test.js
// Ohne PostgreSQL endet der Lauf mit OFFEN, in der Pflichtprüfung (HELMUT_REQUIRE_PG=1) mit Fehler.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { execFileSync, spawnSync } = require("node:child_process");
const WEGE = require("./fixtures/quellenrechte-wege.json"), { recht } = require("../lib/helmut/quellenrechte");
const ORDNER = path.join(__dirname, "../supabase/migrations"), NAME = "20261230210000_quellenrechte_sperre.sql", IAB = "20261231150000_iab_forum_quelle.sql",
  AMT = "20261231200000_amtliche_quellen.sql", DIW = "20261231190000_diw_wochenbericht_quelle.sql", BREG = "20270101120000_bundesregierung_mitteilungen.sql";
const lies = name => fs.readFileSync(path.join(ORDNER, name), "utf8");
const PG = { host: process.env.HELMUT_TEST_PG_HOST || "", port: process.env.HELMUT_TEST_PG_PORT || "5432", user: process.env.HELMUT_TEST_PG_USER || "postgres" };
const lit = wert => wert === null ? "null" : "'" + String(wert).replaceAll("'", "''") + "'";
const RBB = "20261231170000_rbb24_sperre.sql", FREIGABE = "20261231160000_bundestag_termine_freigabe.sql", TERMINE = require("../lib/helmut/quellen-bundestag-termine").QUELLEN
  .filter(q => q.packageId !== "pkg-" + q.id); // Die übrigen Ausschüsse prüft bundestag-ausschuss-tagesordnungen-datenbank-test.js.
let pass = 0;
const check = (name, fn) => { fn(); pass++; console.log("  PASS  " + name); };

function psql(db, sql) {
  return execFileSync("psql", ["-X", "-q", "-w", "-h", PG.host, "-p", PG.port, "-U", PG.user, "-d", db, "-tA", "-v", "ON_ERROR_STOP=1"], {
    input: sql, encoding: "utf8", timeout: 30000, stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: process.env.PATH, LANG: "C", TZ: "UTC", PGCONNECT_TIMEOUT: "3", PGCLIENTENCODING: "UTF8", ...(process.env.PGPASSWORD ? { PGPASSWORD: process.env.PGPASSWORD } : {}) }
  }).trim();
}

// Die beteiligten Tabellen kommen aus der echten Architekturmigration, nicht aus einer Nachbildung.
function tabellen() {
  const sql = lies("20260713_source_architecture.sql");
  return ["political_entities", "publishers", "retrieval_paths", "source_packages", "package_paths"].map(name => {
    const start = sql.indexOf(`create table if not exists public.${name} (`), ende = sql.indexOf("\n);", start);
    A(start >= 0 && ende > start, name);
    return sql.slice(start, ende + 3).replace(/^\s*(?!publisher_id|entity_id)\w+\s+text\s+references public\.(?!publishers|political_entities)\w+\(id\)[^\n]*\n/gm, "");
  }).join("\n") + "\ncreate unique index uq_publishers_domain on public.publishers(canonical_domain) where canonical_domain is not null;";
}

const weg = (id, url, mehr = {}) => ({ id, publisher_id: "publisher-alt", method: "rss", url, query: null, parser: "rss-regex", status: "needs_review", activation_mode: "auto", represents_type: null, ...mehr });
const google = (id, q, mehr = {}) => weg(id, `https://news.google.com/rss/search?q=${q}&hl=de&gl=DE&ceid=DE:de`, { method: "googlenews_search", ...mehr });
const BESTAND = [
  ...[...WEGE.bleibend, ...WEGE.nachgesperrt].map(([id, , method, parser, url]) => weg(id, url, { method, parser })),
  ...WEGE.scheiternd.map(([id, , method, parser, url]) => weg(id, url, { method, parser })),
  ...TERMINE.map(q => weg(q.retrievalPathId, q.url, { method: "structured_download", parser: "bundestag-termine-v2" })),
  google("rp-thema", "%22Rente%22%20when%3A7d", { query: "Rente" }),
  weg("rp-bundestag", "https://www.bundestag.de/feed.rss"), weg("rp-gross", "HTTPS://WWW.SPD.DE/feed.rss"),
  weg("rp-unbekannt", "https://www.unbekannte-zeitung.de/feed"), weg("rp-ohne-adresse", null),
  weg("rp-schon-aus", "https://www.fdp.de/feed", { status: "paused", activation_mode: "manual" }),
  google("rp-schon-archiviert", "%22x%22", { status: "archived" }),
  google("rp-fixture-a-news", "%22Mara%20Beispiel%22", { represents_type: "person" }),
  google("rp-fixture-b-news", `%22${encodeURIComponent("Özlem Beispiel-Ärmel")}%22`, { represents_type: "person" }),
  google("rp-fixture-c-news", "%22Jörg%20Beispiel%22"),
  google("rp-fixture-e-news", "%22Nora%20Beispiel%22%20when%3A7d")
];
const PERSONEN = ["rp-fixture-a-news", "rp-fixture-b-news", "rp-fixture-c-news", "rp-fixture-e-news"];
const SPALTEN = ["id", "publisher_id", "method", "url", "query", "parser", "status", "activation_mode", "represents_type"];
const fuege = w => `insert into public.retrieval_paths (${SPALTEN.join(",")}) values (${SPALTEN.map(s => lit(w[s])).join(",")});`;
const stand = db => JSON.parse(psql(db, `select json_object_agg(id, to_jsonb(r) - 'created_at' - 'updated_at') from public.retrieval_paths r;`));
const fehlt = db => psql(db, "select to_regclass('public.quellenrechte_sperre_20261230') is null;") === "t";

function neueDatenbank(db, wege) {
  psql("postgres", `create database ${db};`);
  psql(db, `do $$ begin
      if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    end $$;
    ${tabellen()}
    insert into public.publishers (id, name, publisher_type, evidence_role) values ('publisher-alt', 'Bestand', 'media', 'journalistic');
    ${wege.map(fuege).join("\n")}`);
}

function offen(text) {
  if (process.env.HELMUT_REQUIRE_PG === "1") { console.error("FEHLSCHLAG Quellenrechte-Migration: " + text); process.exit(1); }
  console.log("OFFEN Quellenrechte-Migration: " + text + " Das SQL wurde nicht ausgeführt.");
  process.exit(0);
}

function main() {
  A.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv", "Nur über scripts/lokal.js starten");
  tabellen(); // Struktur auch ohne Datenbank prüfen.
  if (!PG.host) return offen("HELMUT_TEST_PG_HOST ist nicht gesetzt.");
  A(/^(?:127\.0\.0\.1|localhost|::1|\/(?:private\/)?tmp\/.*)$/.test(PG.host), "Nur eine lokale PostgreSQL ist erlaubt");
  if (spawnSync("psql", ["--version"]).status !== 0) return offen("psql ist nicht vorhanden.");
  const marke = crypto.randomBytes(4).toString("hex"), haupt = "helmut_rechte_" + marke, abbruch = "helmut_rechte_abbruch_" + marke, iab = "helmut_rechte_iab_" + marke, diw = "helmut_rechte_diw_" + marke, amt = "helmut_rechte_amt_" + marke, breg = "helmut_rechte_breg_" + marke;
  try {
    neueDatenbank(haupt, BESTAND);
    const vorher = stand(haupt);
    psql(haupt, lies(NAME));
    const nachher = stand(haupt), aktiv = Object.values(nachher).filter(r => !["paused", "archived"].includes(r.status));
    check("Aktiv bleiben nur die geprüften Wege und die Personensuche", () =>
      A.deepEqual(aktiv.map(r => r.id).sort(), [...WEGE.bleibend.map(w => w[0]), "rp-rbb24-politik", ...PERSONEN].sort()));
    check("Geprüfte und schon ausgeschaltete Wege bleiben unverändert", () => {
      for (const id of [...WEGE.bleibend.map(w => w[0]), "rp-rbb24-politik", "rp-schon-aus", "rp-schon-archiviert"]) A.deepEqual(nachher[id], vorher[id], id);
    });
    check("Alle anderen Wege sind pausiert", () => {
      for (const id of [...WEGE.scheiternd.map(w => w[0]), "rp-thema", "rp-bundestag", "rp-gross", "rp-unbekannt", "rp-ohne-adresse", ...TERMINE.map(q => q.retrievalPathId)])
        A.deepEqual([nachher[id].status, nachher[id].activation_mode], ["paused", "manual"], id);
    });
    check("Personensuche wechselt mit gleichem Namen zu GDELT, auch mit Umlaut am Anfang", () => {
      for (const id of PERSONEN) {
        A.equal(nachher[id].publisher_id, "aggregator-gdelt"); A.equal(nachher[id].method, "rss"); A.equal(nachher[id].status, "needs_review");
        A.equal(new URL(nachher[id].url).searchParams.get("q"), new URL(vorher[id].url).searchParams.get("q").replace(/ when:7d$/, ""), id);
        A.equal(recht(nachher[id].url).nutzung, "frei");
      }
    });
    check("Vorwerte sind für Kunden nicht lesbar", () => {
      A.equal(psql(haupt, "select relrowsecurity from pg_class where oid = 'public.quellenrechte_sperre_20261230'::regclass;"), "t");
      A.equal(psql(haupt, "select has_table_privilege('anon', 'public.quellenrechte_sperre_20261230', 'select') or has_table_privilege('authenticated', 'public.quellenrechte_sperre_20261230', 'select');"), "f");
    });
    check("Eine zweite Anwendung scheitert und ändert nichts", () => {
      A.throws(() => psql(haupt, lies(NAME)), error => /already exists/.test(String(error.stderr)));
      A.deepEqual(stand(haupt), nachher);
    });
    const mitTerminen = { ...nachher, ...Object.fromEntries(TERMINE.map(q => [q.retrievalPathId, vorher[q.retrievalPathId]])) };
    check("Die Terminfreigabe schaltet genau die fünf Wege wieder ein, auch bei Wiederholung", () => {
      A.equal(TERMINE.length, 5);
      for (let i = 0; i < 2; i++) { psql(haupt, lies(FREIGABE)); A.deepEqual(stand(haupt), mitTerminen); }
    });
    check("Ihr Rückweg pausiert genau diese fünf wieder, auch nach einem erfolgreichen Abruf", () => {
      psql(haupt, "update public.retrieval_paths set status = 'healthy' where id = 'rp-bt-termine-plenum';");
      for (let i = 0; i < 2; i++) { psql(haupt, lies("rollback_" + FREIGABE)); A.deepEqual(stand(haupt), nachher); }
    });
    check("Ein Terminweg mit fremder Adresse bricht die Freigabe ohne Spuren ab", () => {
      const adresse = url => psql(haupt, `update public.retrieval_paths set url = ${lit(url)} where id = 'rp-bt-termine-plenum';`);
      adresse("https://www.bundestag.de/presse/hib");
      const davor = stand(haupt);
      A.throws(() => psql(haupt, lies(FREIGABE)), error => /bundestag-termine-weg-abweichend/.test(String(error.stderr)));
      A.deepEqual(stand(haupt), davor);
      adresse(vorher["rp-bt-termine-plenum"].url);
    });
    check("Die Nachsperre pausiert genau rbb24, ihr Rückweg stellt genau rbb24 wieder her, beides auch bei Wiederholung", () => {
      const gesperrt = { ...nachher, "rp-rbb24-politik": { ...nachher["rp-rbb24-politik"], status: "paused", activation_mode: "manual" } };
      const vorwerte = () => psql(haupt, "select count(*) from public.quellenrechte_sperre_20261230;"), anzahl = vorwerte();
      for (let i = 0; i < 2; i++) { psql(haupt, lies(RBB)); A.deepEqual(stand(haupt), gesperrt); A.equal(vorwerte(), String(Number(anzahl) + 1)); }
      for (let i = 0; i < 2; i++) { psql(haupt, lies("rollback_" + RBB)); A.deepEqual(stand(haupt), nachher); A.equal(vorwerte(), anzahl); }
    });
    psql(haupt, lies(FREIGABE) + lies(RBB)); // Der Rückweg der Sperre muss auch danach den Bestand von vorher ergeben.
    check("Mit dem Personenweg verschwindet auch sein Vorwert", () => {
      psql(haupt, "delete from public.retrieval_paths where id = 'rp-fixture-c-news';");
      A.equal(psql(haupt, "select count(*) from public.quellenrechte_sperre_20261230 where path_id = 'rp-fixture-c-news';"), "0");
    });
    psql(haupt, lies("rollback_" + NAME));
    check("Der Rückweg stellt den Bestand exakt wieder her", () => {
      const { "rp-fixture-c-news": _geloescht, ...erwartet } = vorher;
      A.deepEqual(stand(haupt), erwartet); A(fehlt(haupt));
      A.equal(psql(haupt, "select count(*) from public.publishers where id = 'aggregator-gdelt';"), "0");
    });

    check("Ohne Sperre oder auf leerem Katalog ändern Terminfreigabe und Nachsperre nichts", () => {
      const davor = stand(haupt);
      A.throws(() => psql(haupt, lies(RBB)), error => /quellenrechte-sperre-fehlt/.test(String(error.stderr)));
      psql(haupt, lies("rollback_" + RBB)); A.deepEqual(stand(haupt), davor);
      for (const name of [FREIGABE, "rollback_" + FREIGABE]) { psql(haupt, lies(name)); A.deepEqual(stand(haupt), davor); }
      psql(haupt, "delete from public.retrieval_paths;" + lies(NAME));
      for (const name of [FREIGABE, "rollback_" + FREIGABE, RBB, "rollback_" + RBB]) psql(haupt, lies(name));
      A.equal(psql(haupt, "select count(*) from public.retrieval_paths;"), "0");
    });

    // Ein Personenweg, dessen Adresse nicht genau einen Namen trägt, darf nicht still ausfallen.
    neueDatenbank(abbruch, [...BESTAND, google("rp-fixture-d-news", "Mara%20Beispiel")]);
    const davor = stand(abbruch);
    check("Eine nicht umstellbare Personensuche bricht alles ab, ohne Spuren", () => {
      A.throws(() => psql(abbruch, lies(NAME)), error => /personensuche-nicht-umgestellt/.test(String(error.stderr)));
      A.deepEqual(stand(abbruch), davor); A(fehlt(abbruch));
    });
    check("Ein geprüfter Weg mit fremder Adresse wird pausiert", () => {
      psql(abbruch, "delete from public.retrieval_paths where id = 'rp-fixture-d-news'; update public.retrieval_paths set url = 'https://www.unbekannte-zeitung.de/feed' where id = 'rp-fach-dji-rss';");
      psql(abbruch, lies(NAME));
      A.equal(stand(abbruch)["rp-fach-dji-rss"].status, "paused");
    });

    // IAB-Forum: nach der Sperre angewendet kommt genau ein Weg dazu, der Rückweg nimmt genau ihn wieder weg.
    neueDatenbank(iab, BESTAND);
    psql(iab, lies(NAME));
    const ohneIab = stand(iab), zuordnung = () => psql(iab, "select package_id || ' ' || retrieval_path_id from public.package_paths;");
    const verlage = () => psql(iab, "select count(*) from public.publishers where id = 'publisher-iab-forum.de';");
    check("Ein leerer Katalog bleibt leer", () => { psql(iab, lies(IAB)); A.deepEqual(stand(iab), ohneIab); A.equal(verlage(), "0"); });
    psql(iab, "insert into public.source_packages (id, key, name, status) values ('pkg-anderes', 'anderes', 'Anderes', 'active');");
    check("Ohne das Fachpaket bricht die Aufnahme des IAB-Forums ohne Spuren ab", () => {
      A.throws(() => psql(iab, lies(IAB)), error => /foreign key/.test(String(error.stderr)));
      A.deepEqual(stand(iab), ohneIab); A.equal(verlage(), "0");
    });
    psql(iab, "insert into public.source_packages (id, key, name, status) values ('pkg-arbeit-und-soziales', 'arbeit-und-soziales', 'Arbeit und Soziales', 'active');" + lies(IAB));
    check("Das IAB-Forum kommt als ein aktiver Weg mit freier Lizenz dazu", () => {
      const { "rp-fach-iab-forum-rss": neu, ...rest } = stand(iab);
      A.deepEqual(rest, ohneIab); A.equal(zuordnung(), "pkg-arbeit-und-soziales rp-fach-iab-forum-rss");
      A.equal(require("../lib/helmut/quellen-iab-forum").katalogFreigegeben(neu, "arbeit-und-soziales"), true); A.equal(neu.status, "needs_review"); A.equal(recht(neu.url).nutzung, "frei");
    });
    check("Eine zweite Aufnahme scheitert, der Rückweg entfernt genau den neuen Weg", () => {
      A.throws(() => psql(iab, lies(IAB)), error => /duplicate key/.test(String(error.stderr)));
      // Der erste erfolgreiche Abruf stellt den Status um. Der Rückweg muss den Weg trotzdem finden.
      psql(iab, "update public.retrieval_paths set status = 'healthy', last_success_at = now() where id = 'rp-fach-iab-forum-rss';");
      psql(iab, lies("rollback_" + IAB));
      A.deepEqual(stand(iab), ohneIab); A.equal(zuordnung(), ""); A.equal(verlage(), "0");
    });
    check("Der Rückweg lässt einen gleichnamigen Weg anderer Herkunft stehen und bricht sichtbar ab", () => {
      const wege = () => psql(iab, "select count(*) from public.retrieval_paths where id = 'rp-fach-iab-forum-rss';");
      // So legt der Seed den Weg an: gleiche Kennung und Adresse, aber pausiert und nur von Hand einschaltbar.
      psql(iab, `insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, trust, lifecycle_status)
        values ('publisher-iab-forum.de', 'IAB-Forum', 'iab-forum.de', 'media', 'journalistic', 'unbekannt', 'active');
        insert into public.retrieval_paths (id, publisher_id, legacy_source_id, name, method, url, parser, priority, status, activation_mode, max_items)
        values ('rp-fach-iab-forum-rss', 'publisher-iab-forum.de', 'fach-iab-forum-rss', 'IAB-Forum', 'rss', 'https://iab-forum.de/feed/', 'rss-regex', 80, 'paused', 'manual', 10);
        insert into public.package_paths (package_id, retrieval_path_id) values ('pkg-arbeit-und-soziales', 'rp-fach-iab-forum-rss');`);
      const vorher = stand(iab);
      A.throws(() => psql(iab, lies("rollback_" + IAB)), error => /iab-forum-weg-abweichend/.test(String(error.stderr)));
      A.deepEqual(stand(iab), vorher); A.equal(wege(), "1"); A.equal(verlage(), "1"); A.equal(zuordnung(), "pkg-arbeit-und-soziales rp-fach-iab-forum-rss");
    });
    neueDatenbank(amt, BESTAND);
    psql(amt, lies(NAME));
    const ohneAmt = stand(amt), amtWege = ["rp-amt-bgbl-1-rss", "rp-amt-eu-vertretung-rss", "rp-amt-statistik-bbb-presse"];
    const amtPakete = () => psql(amt, "select string_agg(package_id || ' ' || retrieval_path_id, ',' order by package_id, retrieval_path_id) from public.package_paths;").split(",").filter(Boolean);
    const amtVerlage = () => psql(amt, "select count(*) from public.publishers where id in ('publisher-germany.representation.ec.europa.eu', 'publisher-recht.bund.de', 'publisher-statistik-berlin-brandenburg.de');");
    const amtPaket = (id, status) => `insert into public.source_packages (id, key, name, status) values ('pkg-${id}', '${id}', '${id}', '${status}');`;
    const BUND = ["pkg-bund-basis rp-amt-bgbl-1-rss", "pkg-bund-basis rp-amt-eu-vertretung-rss"];
    const REGION = ["pkg-regional-berlin rp-amt-statistik-bbb-presse", "pkg-regional-brandenburg rp-amt-statistik-bbb-presse"];
    check("Amtliche Quellen: Ein leerer Katalog bleibt leer, auch der Rückweg läuft dort ohne Fehler", () => {
      psql(amt, lies(AMT)); psql(amt, lies("rollback_" + AMT)); A.deepEqual(stand(amt), ohneAmt); A.equal(amtVerlage(), "0");
    });
    check("Amtliche Quellen: Ohne bund-basis bricht die Aufnahme ohne Spuren ab", () => {
      psql(amt, amtPaket("anderes", "active"));
      A.throws(() => psql(amt, lies(AMT)), error => /foreign key/.test(String(error.stderr)));
      A.deepEqual(stand(amt), ohneAmt); A.equal(amtVerlage(), "0");
    });
    check("Amtliche Quellen: Drei Wege kommen dazu, zweimal ausgeführt ändert nichts, Regionalpakete kommen später nach", () => {
      psql(amt, amtPaket("bund-basis", "active") + lies(AMT));
      const nachher = stand(amt), neu = Object.keys(nachher).filter(id => !ohneAmt[id]).sort();
      A.deepEqual(neu, amtWege); A.deepEqual(amtPakete(), BUND); A.equal(amtVerlage(), "3");
      for (const id of neu) {
        const quelle = require("../lib/helmut/quellen-amtlich").ANBIETER.find(a => a.PATH_ID === id);
        A.deepEqual([nachher[id].url, nachher[id].method, nachher[id].max_items, nachher[id].status, nachher[id].activation_mode], [quelle.URL, quelle.METHODE, quelle.MAX, ...(quelle.mitText ? ["needs_review", "auto"] : ["paused", "manual"])]);
        A.equal(recht(nachher[id].url).nutzung, quelle.mitText ? "frei" : "titel");
      }
      psql(amt, "update public.retrieval_paths set status = 'healthy' where id = 'rp-amt-eu-vertretung-rss';");
      const vorher = stand(amt);
      psql(amt, lies(AMT)); A.deepEqual(stand(amt), vorher); A.deepEqual(amtPakete(), BUND);
      psql(amt, amtPaket("regional-berlin", "active") + amtPaket("regional-brandenburg", "active") + lies(AMT));
      A.deepEqual(stand(amt), vorher); A.deepEqual(amtPakete(), [...BUND, ...REGION]);
    });
    check("Amtliche Quellen: Der Rückweg entfernt genau die eigenen Zeilen und ist wiederholbar", () => {
      psql(amt, lies("rollback_" + AMT)); psql(amt, lies("rollback_" + AMT));
      A.deepEqual(stand(amt), ohneAmt); A.deepEqual(amtPakete(), []); A.equal(amtVerlage(), "0");
    });
    check("Amtliche Quellen: Das Bundesgesetzblatt ist nach der Aufnahme nicht aktiv; nur ein eigenes SQL schaltet es ein, und das bleibt", () => {
      const { isPathActive } = require("../lib/helmut/quellenarchitektur/model"), id = "rp-amt-bgbl-1-rss";
      psql(amt, lies(AMT));
      A.equal(isPathActive(stand(amt)[id], ["pkg-bund-basis"]), false); A.equal(isPathActive(stand(amt)["rp-amt-eu-vertretung-rss"], ["pkg-bund-basis"]), true);
      psql(amt, lies(AMT)); A.equal(stand(amt)[id].status, "paused");
      psql(amt, `update public.retrieval_paths set status = 'needs_review', activation_mode = 'auto' where id = '${id}';`);
      const vorher = stand(amt); psql(amt, lies(AMT)); A.deepEqual(stand(amt), vorher); A.equal(isPathActive(vorher[id], ["pkg-bund-basis"]), true);
      psql(amt, lies("rollback_" + AMT)); A.deepEqual(stand(amt), ohneAmt); A.equal(amtVerlage(), "0");
      psql(amt, lies(AMT) + `update public.retrieval_paths set activation_mode = 'always_on' where id = '${id}';`);
      for (const sql of [lies(AMT), lies("rollback_" + AMT)]) A.throws(() => psql(amt, sql), error => /amtliche-quellen-abweichend/.test(String(error.stderr)));
      psql(amt, `update public.retrieval_paths set activation_mode = 'manual' where id = '${id}';` + lies("rollback_" + AMT)); A.deepEqual(stand(amt), ohneAmt);
    });
    check("Amtliche Quellen: Ein von Hand geänderter Weg stoppt beide Richtungen und bleibt stehen", () => {
      psql(amt, lies(AMT) + "update public.retrieval_paths set activation_mode = 'manual' where id = 'rp-amt-eu-vertretung-rss';");
      const vorher = stand(amt), pakete = amtPakete();
      for (const sql of [lies(AMT), lies("rollback_" + AMT)]) A.throws(() => psql(amt, sql), error => /amtliche-quellen-abweichend/.test(String(error.stderr)));
      A.deepEqual(stand(amt), vorher); A.deepEqual(amtPakete(), pakete); A.equal(amtVerlage(), "3");
    });

    // Mitteilungen der Bundesregierung: ein Weg an bund-basis, der vorhandene RSS-Weg und der Herausgeber bleiben.
    neueDatenbank(breg, BESTAND);
    psql(breg, lies(NAME));
    const ohneBreg = stand(breg), G = require("../lib/helmut/quellen-bundesregierung-govdata"), BREG_ID = "rp-" + G.ID;
    const bregPakete = () => psql(breg, "select coalesce(string_agg(package_id || ' ' || retrieval_path_id, ','), '') from public.package_paths;");
    const bregVerlag = () => psql(breg, "select count(*) from public.publishers where id = 'publisher-bundesregierung.de';");
    const abweichend = error => /bundesregierung-mitteilungen-abweichend/.test(String(error.stderr));
    check("Bundesregierung: Ein leerer Katalog bleibt leer, auch der Rückweg läuft dort ohne Fehler", () => {
      psql(breg, lies(BREG)); psql(breg, lies("rollback_" + BREG)); A.deepEqual(stand(breg), ohneBreg);
    });
    check("Bundesregierung: Ohne den amtlichen Herausgeber oder ohne bund-basis bricht die Aufnahme ohne Spuren ab", () => {
      psql(breg, amtPaket("anderes", "active")); A.throws(() => psql(breg, lies(BREG)), abweichend);
      psql(breg, "insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, trust) values ('publisher-bundesregierung.de', 'Bundesregierung', 'bundesregierung.de', 'government', 'official_primary', 'hoch');");
      A.throws(() => psql(breg, lies(BREG)), error => /foreign key/.test(String(error.stderr)));
      A.deepEqual(stand(breg), ohneBreg); A.equal(bregPakete(), "");
    });
    check("Bundesregierung: Genau ein Weg kommt dazu, zweimal ausgeführt ändert nichts", () => {
      psql(breg, amtPaket("bund-basis", "active") + lies(BREG));
      const { [BREG_ID]: neu, ...rest } = stand(breg);
      A.deepEqual(rest, ohneBreg); A.deepEqual([neu.status, neu.activation_mode, neu.max_items, recht(neu.url).nutzung], ["needs_review", "auto", G.QUELLE.maxItems, "frei"]);
      A.equal(G.istQuelle(require("../lib/helmut/quellenarchitektur/source-mode").toCrawlerSource(neu)), true); A.equal(bregPakete(), "pkg-bund-basis " + BREG_ID);
      psql(breg, `update public.retrieval_paths set status = 'healthy' where id = '${BREG_ID}';`);
      const vorher = stand(breg); psql(breg, lies(BREG)); A.deepEqual(stand(breg), vorher); A.equal(bregPakete(), "pkg-bund-basis " + BREG_ID);
    });
    check("Bundesregierung: Der Rückweg entfernt genau den eigenen Weg, auch beim zweiten Mal; der Herausgeber bleibt", () => {
      for (let i = 0; i < 2; i++) { psql(breg, lies("rollback_" + BREG)); A.deepEqual(stand(breg), ohneBreg); A.equal(bregPakete(), ""); A.equal(bregVerlag(), "1"); }
    });
    check("Bundesregierung: Ein von Hand geänderter Weg stoppt beide Richtungen und bleibt stehen", () => {
      psql(breg, lies(BREG) + `update public.retrieval_paths set activation_mode = 'manual' where id = '${BREG_ID}';`);
      const vorher = stand(breg);
      for (const sql of [lies(BREG), lies("rollback_" + BREG)]) A.throws(() => psql(breg, sql), abweichend);
      A.deepEqual(stand(breg), vorher); A.equal(bregPakete(), "pkg-bund-basis " + BREG_ID);
    });

    // DIW Wochenbericht: dieselbe Reihenfolge, aber fünf Pakete und eine wiederholbare Aufnahme.
    const W = require("../lib/helmut/quellen-diw-wochenbericht");
    neueDatenbank(diw, BESTAND);
    psql(diw, lies(NAME));
    const ohneDiw = stand(diw), pakete = () => psql(diw, "select coalesce(string_agg(package_id, ' ' order by package_id collate \"C\"), '') from public.package_paths where retrieval_path_id = 'rp-fach-diw-wochenbericht-rss';");
    const diwVerlag = () => psql(diw, "select count(*) from public.publishers where canonical_domain = 'diw.de';");
    const paket = key => `insert into public.source_packages (id, key, name, status) values ('pkg-${key}', '${key}', '${key}', 'active');`;
    check("DIW: Ein leerer Katalog bleibt bei Aufnahme und Rückweg leer", () => {
      psql(diw, lies(DIW)); A.deepEqual(stand(diw), ohneDiw); A.equal(diwVerlag(), "0");
      psql(diw, lies("rollback_" + DIW)); A.deepEqual(stand(diw), ohneDiw);
    });
    psql(diw, W.PAKETE.slice(1).map(paket).join("\n"));
    check("DIW: Fehlt eines der fünf Pakete, bricht die Aufnahme ohne Spuren ab", () => {
      A.throws(() => psql(diw, lies(DIW)), error => /foreign key/.test(String(error.stderr)));
      A.deepEqual(stand(diw), ohneDiw); A.equal(diwVerlag(), "0"); A.equal(pakete(), "");
    });
    psql(diw, paket(W.PAKETE[0]) + lies(DIW));
    check("DIW: Der Weg kommt aktiv mit allen fünf Paketen dazu, eine zweite Aufnahme ändert nichts", () => {
      const { [W.PATH_ID]: neu, ...rest } = stand(diw);
      A.deepEqual(rest, ohneDiw); A.equal(neu.status, "needs_review"); A.equal(recht(neu.url).nutzung, "frei");
      for (const key of W.PAKETE) A.equal(W.katalogFreigegeben(neu, key), true, key);
      A.equal(pakete(), W.PAKETE.map(key => "pkg-" + key).sort().join(" "));
      psql(diw, `update public.retrieval_paths set status = 'healthy', last_success_at = now() where id = '${W.PATH_ID}';`);
      const vorher = stand(diw);
      psql(diw, lies(DIW)); A.deepEqual(stand(diw), vorher); A.equal(diwVerlag(), "1"); A.equal(pakete().split(" ").length, 5);
    });
    check("DIW: Der Rückweg entfernt genau den eigenen Weg, auch nach dem ersten Abruf und beim zweiten Mal", () => {
      for (let i = 0; i < 2; i++) { psql(diw, lies("rollback_" + DIW)); A.deepEqual(stand(diw), ohneDiw); A.equal(pakete(), ""); A.equal(diwVerlag(), "0"); }
    });
    check("DIW: Ein fremder Herausgeber mit derselben Domain stoppt die Aufnahme und bleibt beim Rückweg stehen", () => {
      psql(diw, "insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role) values ('publisher-fremd', 'Fremd', 'diw.de', 'authority', 'data_source');");
      A.throws(() => psql(diw, lies(DIW)), error => /diw-wochenbericht-bestand-abweichend/.test(String(error.stderr)));
      psql(diw, lies("rollback_" + DIW)); A.deepEqual(stand(diw), ohneDiw); A.equal(diwVerlag(), "1");
      psql(diw, "delete from public.publishers where id = 'publisher-fremd';");
    });
    check("DIW: Ein geänderter Weg stoppt Aufnahme und Rückweg sichtbar und bleibt stehen", () => {
      psql(diw, lies(DIW) + `update public.retrieval_paths set activation_mode = 'manual', status = 'paused' where id = '${W.PATH_ID}';`);
      const vorher = stand(diw);
      A.throws(() => psql(diw, lies(DIW)), error => /diw-wochenbericht-bestand-abweichend/.test(String(error.stderr)));
      A.throws(() => psql(diw, lies("rollback_" + DIW)), error => /diw-wochenbericht-weg-abweichend/.test(String(error.stderr)));
      A.deepEqual(stand(diw), vorher); A.equal(pakete().split(" ").length, 5); A.equal(diwVerlag(), "1");
    });

    // Regionalpakete Berlin und Brandenburg: eigene Datenbank mit Geografie, weil tabellen() diese Spalte weglässt.
    const reg = "helmut_rechte_reg_" + marke, REG = "20270101130000_regionalpakete_be_bb.sql", STAT_ID = "rp-amt-statistik-bbb-presse";
    try {
      neueDatenbank(reg, BESTAND);
      psql(reg, lies(NAME) + "create table public.geographies (id text primary key); alter table public.source_packages add geography_id text references public.geographies(id) on delete set null;");
      const { PACKAGE_DEFINITIONS } = require("../lib/helmut/quellenarchitektur/seeds/packages");
      const regPakete = () => JSON.parse(psql(reg, "select coalesce(json_agg(to_jsonb(p) - 'created_at' - 'updated_at' order by id), '[]') from public.source_packages p where id like 'pkg-regional-%';"));
      const regWege = () => psql(reg, "select coalesce(string_agg(package_id || ' ' || retrieval_path_id, ',' order by package_id), '') from public.package_paths where package_id like 'pkg-regional-%';");
      const soll = PACKAGE_DEFINITIONS.filter(p => /^regional-(?:berlin|brandenburg)$/.test(p.key)).sort((a, b) => a.id < b.id ? -1 : 1)
        .map(({ id, key, name, purpose, is_base, political_level, geography_id, required_classes }) => ({ id, key, name, purpose, status: "active", is_base, political_level, geography_id, required_classes }));
      const verknuepft = soll.map(p => p.id + " " + STAT_ID).join(","), ab = error => /regionalpakete-abweichend/.test(String(error.stderr)), leer = stand(reg);
      A.equal(soll.length, 2);
      check("Regionalpakete: Ein leerer Katalog bleibt leer, auch der Rückweg läuft dort ohne Fehler", () => {
        psql(reg, lies(REG)); psql(reg, lies("rollback_" + REG)); A.deepEqual(regPakete(), []); A.deepEqual(stand(reg), leer);
      });
      check("Regionalpakete: Ohne die Geografie bricht die Aufnahme ohne Spuren ab", () => {
        psql(reg, paket("bund-basis")); A.throws(() => psql(reg, lies(REG)), error => /foreign key/.test(String(error.stderr))); A.deepEqual(regPakete(), []);
        psql(reg, "insert into public.geographies values ('geo-land-berlin'), ('geo-land-brandenburg');");
      });
      check("Regionalpakete vor den amtlichen Quellen: Genau zwei aktive Pakete, der Weg kommt mit jener Migration dazu", () => {
        for (let i = 0; i < 2; i++) { psql(reg, lies(REG)); A.deepEqual(regPakete(), soll); A.equal(regWege(), ""); A.deepEqual(stand(reg), leer); }
        psql(reg, lies(AMT)); A.equal(regWege(), verknuepft);
        const wege = stand(reg); psql(reg, lies(REG)); A.deepEqual(stand(reg), wege); A.deepEqual(regPakete(), soll); A.equal(regWege(), verknuepft);
      });
      check("Regionalpakete: Der Rückweg entfernt nur die Pakete, auch beim zweiten Mal; der Weg bleibt", () => {
        const wege = stand(reg); A(wege[STAT_ID]);
        for (let i = 0; i < 2; i++) { psql(reg, lies("rollback_" + REG)); A.deepEqual(regPakete(), []); A.equal(regWege(), ""); A.deepEqual(stand(reg), wege); }
        A.equal(psql(reg, "select count(*) from public.source_packages where id = 'pkg-bund-basis';"), "1");
      });
      check("Regionalpakete nach den amtlichen Quellen: derselbe Endstand, kein Weg ändert sich", () => {
        const wege = stand(reg); psql(reg, lies(REG)); A.deepEqual(regPakete(), soll); A.equal(regWege(), verknuepft); A.deepEqual(stand(reg), wege);
      });
      check("Regionalpakete: Ein Weg mit anderer Adresse wird nicht verknüpft", () => {
        psql(reg, lies("rollback_" + REG) + `update public.retrieval_paths set url = 'https://example.org/' where id = '${STAT_ID}';` + lies(REG));
        A.equal(regWege(), ""); A.deepEqual(regPakete(), soll);
        psql(reg, `update public.retrieval_paths set url = 'https://www.statistik-berlin-brandenburg.de/presse/' where id = '${STAT_ID}';` + lies(REG)); A.equal(regWege(), verknuepft);
      });
      check("Regionalpakete: Andere Werte stoppen beide Richtungen, ein fremder Weg stoppt den Rückweg", () => {
        for (const [hin, her] of [["status = 'prepared'", "status = 'active'"], ["id = 'pkg-fremd'", "id = 'pkg-regional-berlin'"]]) {
          psql(reg, `delete from public.package_paths where package_id = 'pkg-regional-berlin'; update public.source_packages set ${hin} where key = 'regional-berlin';`);
          const vorher = psql(reg, "select json_agg(p order by id) from public.source_packages p;");
          for (const sql of [lies(REG), lies("rollback_" + REG)]) A.throws(() => psql(reg, sql), ab);
          A.equal(psql(reg, "select json_agg(p order by id) from public.source_packages p;"), vorher);
          psql(reg, `update public.source_packages set ${her} where key = 'regional-berlin';`);
        }
        psql(reg, "insert into public.package_paths values ('pkg-regional-brandenburg', 'rp-bundestag');");
        A.throws(() => psql(reg, lies("rollback_" + REG)), ab); A.deepEqual(regPakete(), soll);
      });
    } finally { try { psql("postgres", `drop database if exists ${reg} with (force);`); } catch { /* Aufräumen nach Möglichkeit */ } }
    return true;
  } finally {
    for (const db of [haupt, abbruch, iab, diw, amt, breg]) try { psql("postgres", `drop database if exists ${db} with (force);`); } catch { /* Aufräumen nach Möglichkeit */ }
  }
}

// Derselbe Pflichtschritt prüft das Leeren gespeicherter Textauszüge. Es braucht zusätzlich PostgREST.
async function textauszuege() {
  const T = require("./textauszuege-leeren-datenbank-test");
  if (T.verfuegbar() || process.env.HELMUT_REQUIRE_PG === "1") pass += await T.lauf();
  else console.log("  OFFEN Textauszüge leeren: PostgREST ist nicht vorhanden (HELMUT_TEST_POSTGREST_BIN).");
}
if (main()) Promise.resolve().then(() => { pass += require("./bundestag-ausschuss-tagesordnungen-datenbank-test").lauf(); }).then(textauszuege).then(() => console.log(`PASS ${pass}  FAIL 0`), e => { console.error(e); process.exitCode = 1; });
