"use strict";
// Textauszüge leeren gegen echte PostgreSQL 17 und PostgREST 12.2.3, über denselben Datenbankzugang wie im Betrieb. Nur erfundene Inhalte.
// Lokal: HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT=5450 HELMUT_TEST_POSTGREST_BIN=<postgrest> \
//   node scripts/lokal.js -- node scripts/textauszuege-leeren-datenbank-test.js
// In der Pflichtprüfung läuft er am Ende von quellenrechte-sperre-datenbank-test.js.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), net = require("node:net");
const { once } = require("node:events"), { execFileSync, spawn } = require("node:child_process");
const L = require("../lib/helmut/textauszuege-leeren"), R = require("../lib/helmut/roh-quellenstaende");
const PG = { port: process.env.HELMUT_TEST_PG_PORT || "5432", user: process.env.HELMUT_TEST_PG_USER || "postgres", passwort: process.env.PGPASSWORD || "helmut" };
const POSTGREST = process.env.HELMUT_TEST_POSTGREST_BIN || "/tmp/postgrest";
const lit = x => x == null ? "null" : "'" + String(x).replaceAll("'", "''") + "'";
const sha = x => crypto.createHash("sha256").update(x).digest("hex"), rd = n => "rd-" + sha("dokument-" + n);
const migration = name => fs.readFileSync(path.join(__dirname, "../supabase/migrations", name), "utf8");

async function lauf() {
  A.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv"); A.equal(process.env.HELMUT_TEST_PG_HOST, "127.0.0.1");
  const db = "helmut_textauszuege_" + crypto.randomBytes(6).toString("hex"), alteUmgebung = { ...process.env };
  const psql = (sql, name = db) => execFileSync("psql", ["-X", "-q", "-w", "-h", "127.0.0.1", "-p", PG.port, "-U", PG.user, "-d", name, "-tA", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8", timeout: 20000, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH, LANG: "C.UTF-8", TZ: "UTC", PGPASSWORD: PG.passwort, PGCONNECT_TIMEOUT: "3" } }).trim();
  let api, tor, pass = 0;
  const test = async (name, fn) => { await fn(); pass++; console.log("  PASS  " + name); };
  psql(`create database ${db};`, "postgres");
  try {
    psql(`do $$ declare r text; begin foreach r in array array['anon','authenticated','service_role'] loop
        if not exists (select from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if; end loop; end $$;
      create table public.knowledge_objects(id text primary key, vorgang_id text, ko_version integer not null default 1, status text, understanding_status text,
        source_document_count integer, headline text, classification_confidence jsonb);
      create table public.raw_documents(id text primary key, canonical_url text, content_hash text, cluster_id text, title text, summary text, url text, source_name text,
        source_id text, source_type text, confidence text, link_type text, published_at timestamptz, retrieved_at timestamptz, document_type text, wahlperiode text,
        raw jsonb, created_at timestamptz default now(), content_fingerprint text, publisher_id text, canonical_target_url text, finding_count integer);
      create table public.helmut_store(id text primary key, data jsonb not null, updated_at timestamptz default now());
      create table public.ko_document_links(knowledge_object_id text references public.knowledge_objects(id), raw_document_id text references public.raw_documents(id),
        created_at timestamptz default now(), primary key(knowledge_object_id, raw_document_id));`);
    for (const m of ["20261127131039_ko_quellenfassungen.sql", "20260715_dedup_findings.sql", "20260808_scalable_job_queue.sql"]) psql(migration(m));
    psql(`grant usage on schema public to service_role; grant select, insert, update, delete on all tables in schema public to service_role;
      revoke update, delete on public.helmut_ko_quellenfassungen from service_role; alter role service_role bypassrls;`);

    // ── Bestand ──
    const gesperrt = "https://www.spd.de/aktuelles/", lang = ('100 % "Sonder_zeichen" \\ * & + ä\n'.repeat(60) + "Ende").slice(0, 1280);
    const doks = [
      { n: "kurz", url: gesperrt + "kurz", summary: "Kurzer erfundener Auszug (mit, Zeichen)." }, { n: "lang", url: gesperrt + "lang", summary: lang },
      { n: "titel", url: "https://www.dji.de/a", summary: "Erfundener Auszug eines Titelanbieters.", published_at: null },
      { n: "frei", url: "https://irights.info/artikel/a", summary: "Freier erfundener Text." },
      { n: "fundstelle", url: gesperrt + "fundstelle", summary: "Auch über einen freien Weg gefunden." },
      { n: "auftrag", url: gesperrt + "auftrag", summary: "Gehört zu einem offenen Auftrag." },
      { n: "leer", url: gesperrt + "leer", summary: null }
    ].map(d => ({ id: rd(d.n), canonical_url: d.url, content_hash: sha(d.url), content_fingerprint: sha("f" + d.url), title: "Erfundene Überschrift " + d.n, source_id: "quelle-" + d.n,
      source_name: "Beispiel", source_type: "media", link_type: "direct", confidence: "hoch", published_at: "2026-11-01T07:30:00.123Z", retrieved_at: "2026-11-01T08:00:00.456Z",
      raw: { sourcePriority: 1 }, ...d }));
    const setze = d => psql(`insert into public.raw_documents(id,url,canonical_url,content_hash,content_fingerprint,title,summary,source_id,source_name,source_type,link_type,confidence,published_at,retrieved_at,raw)
      values (${[d.id, d.url, d.canonical_url, d.content_hash, d.content_fingerprint, d.title, d.summary, d.source_id, d.source_name, d.source_type, d.link_type, d.confidence, d.published_at, d.retrieved_at, JSON.stringify(d.raw)].map(lit).join(",")});`);
    doks.forEach(setze);
    const nach = Object.fromEntries(doks.map(d => [d.n, d]));
    for (const d of doks) psql(`insert into public.document_findings(raw_document_id,source_id,original_url) values (${lit(d.id)},${lit(d.source_id)},${lit(d.url)});`);
    psql(`insert into public.document_findings(raw_document_id,source_id,original_url) values (${lit(rd("fundstelle"))},'fach-irights-rss','https://irights.info/artikel/b');
      insert into public.helmut_jobs(job_type,idempotency_key,freshness_window,status,payload) values ('document_understanding','test-1','test','wartend',${lit(JSON.stringify({ dokumentIds: [rd("auftrag")] }))});
      insert into public.knowledge_objects(id,vorgang_id) values ('ko-1','v-1'); insert into public.ko_document_links(knowledge_object_id,raw_document_id) values ('ko-1',${lit(rd("kurz"))});`);
    const archivId = (d, speicher = "main") => `${speicher}-rohstand-${d.id.slice(3)}-${R.standHash(d)}`;
    const ablage = (id, data) => psql(`insert into public.helmut_store(id,data) values (${lit(id)},${lit(JSON.stringify(data))});`);
    const archiv = (d, speicher) => { const { n, ...dokument } = d; ablage(archivId(d, speicher), { version: 1, quellenHash: R.standHash(d), dokument }); return archivId(d, speicher); };
    const ALT = { kurz: archiv(nach.kurz), lang: archiv(nach.lang), frei: archiv(nach.frei), auftrag: archiv(nach.auftrag), fremd: archiv(nach.kurz, "anderer") };
    const gebunden = archiv({ ...nach.kurz, summary: "Gebundene erfundene Fassung." }), spaet = archiv({ ...nach.lang, summary: "Wird erst im Lauf gebunden." });
    let fassung = 0;
    const binde = (version, dok) => psql(`set session_replication_role = replica; insert into public.helmut_ko_quellenfassungen select (jsonb_populate_record(null::public.helmut_ko_quellenfassungen,
        ${lit(JSON.stringify({ knowledge_object_id: "ko-1", ko_version: ++fassung, quellen_count: 1, manifest_sha256: "0".repeat(64), raw_document_id: dok, raw_source_version_id: version, raw_source_version_sha256: "0".repeat(64), created_at: "2026-11-02T00:00:00Z" }))}::jsonb)).*;`);
    binde(gebunden, rd("kurz"));
    const kontext = k => "main-artikelkontext-" + sha(k);
    ablage(kontext("text"), { zustand: "belegt", beleg: { dokumentId: rd("lang"), text: "Erfundener Artikeltext" } });
    ablage(kontext("seite"), { zustand: "belegt", original: { dokumentId: rd("fehlt"), finalUrl: gesperrt + "weg", gzip: "AAAA" } });
    ablage(kontext("frei"), { zustand: "belegt", beleg: { dokumentId: rd("frei"), text: "Freier Artikeltext" } });
    ablage(kontext("offen"), { zustand: "reserviert", versuchId: "x" });
    ablage("main-p-mandat-artikelkontext-" + sha("text"), { zustand: "belegt", beleg: { dokumentId: rd("lang"), text: "Mandatszeile" } });

    // ── Zugang wie im Betrieb ──
    const horcher = net.createServer(); horcher.listen(0, "127.0.0.1"); await once(horcher, "listening");
    const apiPort = horcher.address().port; await new Promise(f => horcher.close(f));
    const geheim = crypto.randomBytes(32).toString("hex"), b64 = x => Buffer.from(JSON.stringify(x)).toString("base64url");
    const kopf = b64({ alg: "HS256", typ: "JWT" }) + "." + b64({ role: "service_role", exp: Math.floor(Date.now() / 1000) + 600 });
    const token = kopf + "." + crypto.createHmac("sha256", geheim).update(kopf).digest("base64url");
    api = spawn(POSTGREST, [], { stdio: "ignore", env: { PATH: process.env.PATH, PGRST_DB_URI: `postgresql://${PG.user}:${encodeURIComponent(PG.passwort)}@127.0.0.1:${PG.port}/${db}`,
      PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: geheim, PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: String(apiPort), PGRST_DB_POOL: "2", PGRST_LOG_LEVEL: "crit" } });
    tor = await require("./fixtures/z3-plattform").starteDatenbankTor({ postgrestPort: apiPort });
    const zugang = { SUPABASE_URL: tor.url, SUPABASE_SERVICE_ROLE_KEY: token, HELMUT_V3_STORE: "1", HELMUT_STORAGE_BACKEND: "supabase", HELMUT_QUELLEN_ARBEITSFENSTER: "on" };
    Object.assign(process.env, zugang);
    const storage = require("../lib/helmut/storage"), request = storage.supabaseRequest;
    for (let i = 0, da = false; !da; i++) {
      try { await request("/rest/v1/raw_documents?select=id&limit=1"); da = true; } catch (e) { if (i > 80) throw e; await new Promise(f => setTimeout(f, 100)); }
    }
    A.equal(storage.v3StoreReady(), true);
    const alles = () => psql(`select md5(string_agg(t,'|' order by t)) from (select to_jsonb(r)::text t from public.raw_documents r union all select to_jsonb(s)::text from public.helmut_store s
      union all select to_jsonb(f)::text from public.document_findings f union all select to_jsonb(l)::text from public.ko_document_links l union all select to_jsonb(j)::text from public.helmut_jobs j
      union all select to_jsonb(k)::text from public.knowledge_objects k union all select to_jsonb(q)::text from public.helmut_ko_quellenfassungen q) x;`);
    const ohneText = () => psql("select md5(string_agg((to_jsonb(r) - 'summary')::text,'|' order by id)) from public.raw_documents r;");
    const text = n => psql(`select coalesce(summary,'<leer>') from public.raw_documents where id = ${lit(rd(n))};`);
    const gibt = id => psql(`select count(*) from public.helmut_store where id = ${lit(id)};`) === "1";
    const starte = async (args, env = {}) => { // Der echte Aufruf mit Schaltern, Meldungen und Rückgabewert.
      let aus = "";
      const code = await require("./textauszuege-leeren").main(args, { ...process.env, ...env }, x => { aus += x + "\n"; });
      return { code, aus };
    };

    await test("Probelauf zählt alle Bereiche und verändert keine einzige Zeile", async () => {
      const vorher = alles(), d = await L.fuehreAus({}, { request }), f = await L.fuehreAus({ bereich: "fassungen" }, { request }), k = await L.fuehreAus({ bereich: "artikelkontext" }, { request });
      A.deepEqual([d.gelesen, d.betroffen, d.betroffenLang, d.freigegeben, d.freieFundstelle, d.offenerAuftrag, d.fertig], [6, 3, 1, 1, 1, 1, true]);
      A.deepEqual([f.gelesen, f.betroffen, f.gebunden, f.freigegeben, f.offenerAuftrag], [6, 3, 1, 1, 1]);
      A.deepEqual([k.gelesen, k.betroffen, k.freigegeben], [3, 2, 1]);
      const cli = await starte([]); A.equal(cli.code, 0, cli.aus); A.match(cli.aus, /PROBELAUF: nichts geändert/); A.doesNotMatch(cli.aus, /rd-|spd|Erfunden/);
      A.equal((await starte(["--schreiben", "--bereich=dokumente", "--max=10"])).code, 2, "ohne Umgebungsvariable kein Schreiben");
      A.equal(alles(), vorher);
    });
    await test("Zwischenzeitlich geänderte Zeilen bleiben stehen und kommen im nächsten Lauf dran", async () => {
      let geaendert = false;
      const dazwischen = async (u, o) => {
        if (o?.method === "PATCH" && !geaendert) { geaendert = true; psql(`update public.raw_documents set summary = 'Neuer erfundener Stand' where summary is not null and url like '%spd.de%' or id = ${lit(rd("titel"))};`); }
        return request(u, o);
      };
      const b = await L.fuehreAus({ schreiben: true, max: 10 }, { request: dazwischen });
      A.deepEqual([b.betroffen, b.geschrieben, b.konflikte, b.fertig], [3, 0, 3, false]); A.equal(text("kurz"), "Neuer erfundener Stand");
      for (const n of ["kurz", "lang", "titel", "fundstelle", "auftrag"]) psql(`update public.raw_documents set summary = ${lit(nach[n].summary)} where id = ${lit(rd(n))};`);
    });
    await test("Eine Mandatslöschung oder ein anderer Datenbankfehler stoppt den Lauf und meldet den Zwischenstand", async () => {
      psql(`create function public.stopp() returns trigger language plpgsql as $$ begin raise exception 'mandatsloeschung-gesperrt'; end $$; create trigger stopp before update on public.raw_documents for each row execute function public.stopp();`);
      const r = await starte(["--schreiben", "--bereich=dokumente", "--max=10"], { HELMUT_TEXTAUSZUEGE_LEEREN: "on" });
      A.equal(r.code, 1); A.match(r.aus, /"geschrieben": 0/); A.match(r.aus, /ABBRUCH/); psql("drop trigger stopp on public.raw_documents; drop function public.stopp();");
    });
    await test("Der Ernstfall leert nur den Text, in Blöcken bis zur Obergrenze, und ist wiederholbar", async () => {
      const gleich = ohneText(), jobs = psql("select count(*) from public.helmut_jobs;");
      const erster = await starte(["--schreiben", "--bereich=dokumente", "--max=2", "--block=1"], { HELMUT_TEXTAUSZUEGE_LEEREN: "on" });
      A.equal(erster.code, 4, erster.aus); A.match(erster.aus, /"geschrieben": 2/); A.match(erster.aus, /nicht wiederherstellbar/);
      const zweiter = await starte(["--schreiben", "--bereich=dokumente", "--max=10"], { HELMUT_TEXTAUSZUEGE_LEEREN: "on" }); A.equal(zweiter.code, 0, zweiter.aus); A.match(zweiter.aus, /"geschrieben": 1/);
      A.deepEqual(["kurz", "lang", "titel"].map(text), ["<leer>", "<leer>", "<leer>"]);
      for (const n of ["frei", "fundstelle", "auftrag"]) A.equal(text(n), nach[n].summary);
      const vorher = alles(), dritter = await L.fuehreAus({ schreiben: true, max: 10 }, { request });
      A.deepEqual([dritter.betroffen, dritter.geschrieben, dritter.fertig], [0, 0, true]); A.equal(alles(), vorher);
      A.equal(ohneText(), gleich, "Überschrift, Datum, Link, Quelle und Kennungen unverändert"); A.equal(psql("select count(*) from public.helmut_jobs;"), jobs, "kein neuer Auftrag");
      A.equal(psql("select count(*) from public.ko_document_links;"), "1");
    });
    await test("Ein Auftrag auf die frühere Fassung liest sie weiter, ohne Fassungskonflikt", async () => {
      const { n, ...d } = nach.kurz, [gelesen] = await storage.ladeRohdokumentStaende([d.id], { [d.id]: R.standHash(d) });
      A.equal(gelesen.summary, d.summary); A.equal(gelesen.id, d.id);
    });
    await test("Archivkopien: gebundene, offene, freie und fremde bleiben, auch bei Bindung während des Laufs", async () => {
      let ab = false;
      const b = await L.fuehreAus({ bereich: "fassungen", schreiben: true, max: 10 }, { request: async (u, o) => { if (o?.method === "DELETE" && !ab) { ab = true; binde(spaet, rd("lang")); } return request(u, o); } });
      A.deepEqual([b.geschrieben, b.gebunden, b.konflikte, b.fertig], [2, 2, 0, true]);
      A.deepEqual([ALT.kurz, ALT.lang, ALT.frei, ALT.auftrag, ALT.fremd, gebunden, spaet].map(gibt), [false, false, true, true, true, true, true]);
    });
    await test("Artikeltexte: nur die betroffenen Zeilen entfallen, Mandatszeilen werden nie gelesen", async () => {
      const b = await L.fuehreAus({ bereich: "artikelkontext", schreiben: true, max: 10 }, { request }); A.deepEqual([b.geschrieben, b.fertig], [2, true]);
      A.deepEqual(["text", "seite", "frei", "offen"].map(k => gibt(kontext(k))), [false, false, true, true]); A(gibt("main-p-mandat-artikelkontext-" + sha("text")));
    });
    await test("Ein erneuter Fund bringt den Text nicht zurück", async () => {
      // So liefert der heutige Abruf einen Eintrag ohne Textfreigabe: Überschrift, Datum, Link.
      const url = gesperrt + "erneut", item = { title: "Erfundene Überschrift erneut", url, sourceUrl: gesperrt, sourceId: "quelle-erneut", sourceName: "Beispiel", sourceType: "media", linkType: "direct",
        content: "Erfundene Überschrift erneut", excerpt: "Erfundene Überschrift erneut", publishedAt: "2026-11-01T07:30:00.000Z", retrievedAt: "2026-11-01T08:00:00.000Z", confidence: "hoch", raw: {} };
      const zeile = require("../lib/helmut/dedup").toRawDocumentRow(item); A(!zeile.summary);
      await storage.persistiereRohdokumenteWarteschlange([{ ...item, content: "Erfundene Überschrift erneut. Ein früher mitgespeicherter erfundener Auszug mit weiteren Angaben." }]);
      const lies = () => psql(`select coalesce(summary,'') from public.raw_documents where id = ${lit(zeile.id)};`);
      A.match(lies(), /früher mitgespeicherter/); await L.fuehreAus({ schreiben: true, max: 10 }, { request }); await L.fuehreAus({ bereich: "fassungen", schreiben: true, max: 10 }, { request }); A.equal(lies(), "");
      const erneut = await storage.persistiereRohdokumenteWarteschlange([{ ...item, retrievedAt: "2026-11-02T08:00:00.000Z" }]);
      A.equal(erneut.ok, true); A.equal(lies(), "");
      A.equal(psql(`select count(*) from public.helmut_store where data->'dokument'->>'id' = ${lit(zeile.id)} and coalesce(data->'dokument'->>'summary','') <> '';`), "0", "auch das Archiv enthält keinen Text");
    });
    await test("Eine früher ungekürzt gespeicherte Presse-Überschrift bleibt bei erneutem Fund unverändert und stört den Abruf nicht", async () => {
      const lang = "Erfundene lange Überschrift ".repeat(8).trim(), item = { url: "https://taz.de/a", sourceUrl: "https://taz.de", sourceId: "presse", sourceName: "taz.de", sourceType: "media", linkType: "direct",
        publishedAt: "2026-11-01T07:30:00.000Z", retrievedAt: "2026-11-01T08:00:00.000Z", confidence: "mittel", raw: {} }, kurz = require("../lib/helmut/gdelt-suche").kurzeUeberschrift(lang);
      A.equal((await storage.persistiereRohdokumenteWarteschlange([{ ...item, title: lang, content: lang }])).ok, true);
      const lies = () => psql("select to_jsonb(r)::text from public.raw_documents r where url = 'https://taz.de/a';"), vorher = lies(); A(JSON.parse(vorher).title.length > 160);
      const erneut = await storage.persistiereRohdokumenteWarteschlange([{ ...item, title: kurz, content: kurz, retrievedAt: "2026-11-02T08:00:00.000Z" }]);
      A.deepEqual([erneut.ok, erneut.neuIds.length, erneut.artikelFehler?.length || 0], [true, 0, 0]); A.equal(lies(), vorher);
    });
  } finally {
    for (const k of Object.keys(process.env)) if (!Object.hasOwn(alteUmgebung, k)) delete process.env[k];
    Object.assign(process.env, alteUmgebung);
    if (tor) await tor.stoppe();
    if (api && api.exitCode === null) { const ende = once(api, "exit"); api.kill("SIGTERM"); await ende; }
    psql(`drop database if exists ${db} with (force);`, "postgres");
  }
  return pass;
}

module.exports = { lauf, verfuegbar: () => fs.existsSync(POSTGREST) };
if (require.main === module) lauf().then(n => console.log(`PASS ${n}  FAIL 0`), e => { console.error(e); process.exitCode = 1; });
