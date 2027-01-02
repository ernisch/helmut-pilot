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
        source_document_count integer, headline text, display_summary text, was_ist_passiert text, classification_confidence jsonb);
      create table public.profiles(id text primary key);
      create table public.briefings(id text primary key, user_id text references public.profiles(id) on delete cascade, slot text, generated_at timestamptz, payload jsonb not null default '{}'::jsonb, created_at timestamptz not null default now());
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
      const cli = await starte([]); A.equal(cli.code, 0, cli.aus); A.match(cli.aus, /PROBELAUF: nichts geändert/); A.doesNotMatch(cli.aus, /rd-|Erfunden|Auszug /);
      // Zum Nachprüfen: Quellenkennung und Rechnername, nur Anzahlen. Im Ernstfall entfällt die Aufschlüsselung.
      A.deepEqual(d.aufschluesselung, { "quelle-kurz | spd.de": 1, "quelle-lang | spd.de": 1, "quelle-titel | dji.de": 1 });
      A.deepEqual(f.aufschluesselung, { "quelle-lang | spd.de": 2, "quelle-kurz | spd.de": 1 }); A.equal(k.aufschluesselung, undefined);
      A.equal((await starte(["--schreiben", "--bereich=dokumente", "--max=10"])).code, 2, "ohne Umgebungsvariable kein Schreiben");
      A.equal(alles(), vorher);
    });
    await test("Vorgänge werden nur gezählt: wortgleich, gleicher Anfang, und ob die Anzeige sie noch zeigt", async () => {
      const satz = "Ein erfundener Satz steht wörtlich im Auszug des Anbieters und ist lang genug.", anfang = lang.replace(/\s+/g, " ").slice(0, 90);
      psql(`update public.raw_documents set summary = ${lit("Vorweg. " + satz + " Danach.")} where id = ${lit(rd("kurz"))}; insert into public.knowledge_objects(id,vorgang_id,ko_version,was_ist_passiert,display_summary) values
        ('ko-wort','wort',1,${lit(satz)},null), ('ko-anfang','anfang',1,${lit(anfang + " und eigene Fortsetzung")},null), ('ko-eigen','eigen',1,'Eine eigene Zusammenfassung mit ausreichend vielen Zeichen.',null);
        insert into public.ko_document_links(knowledge_object_id,raw_document_id) values ('ko-wort',${lit(rd("kurz"))}), ('ko-anfang',${lit(rd("lang"))}), ('ko-eigen',${lit(rd("lang"))});`);
      const vorher = alles(), v = await L.fuehreAus({ bereich: "vorgaenge" }, { request, storage });
      A.deepEqual([v.gelesen, v.betroffen, v.wortgleich, v.gleicherAnfang, v.inAnzeige, v.fertig], [4, 2, 1, 1, 0, true]); A.equal(alles(), vorher);
      const r = await starte(["--schreiben", "--bereich=vorgaenge", "--max=5"], { HELMUT_TEXTAUSZUEGE_LEEREN: "on" }); A.equal(r.code, 2); A.match(r.aus, /zählt nur/);
      psql(`delete from public.ko_document_links where knowledge_object_id <> 'ko-1'; delete from public.knowledge_objects where id <> 'ko-1'; update public.raw_documents set summary = ${lit(nach.kurz.summary)} where id = ${lit(rd("kurz"))};`);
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
    await test("Ändert ein anderer Lauf nur die Prüfsumme, bleibt der Text stehen und zählt als Konflikt", async () => {
      for (const feld of ["content_hash", "content_fingerprint"]) {
        let geaendert = false;
        const b = await L.fuehreAus({ schreiben: true, max: 1, block: 1 }, { request: async (u, o) => {
          if (o?.method === "PATCH" && !geaendert) { geaendert = true; psql(`update public.raw_documents set ${feld} = 'anders-' || id where summary is not null;`); }
          return request(u, o);
        } });
        A.deepEqual([b.betroffen, b.geschrieben, b.konflikte, b.fertig], [3, 0, 3, false], feld);
        for (const n of ["kurz", "lang", "titel"]) A.equal(text(n), nach[n].summary);
        for (const d of doks) psql(`update public.raw_documents set ${feld} = ${lit(d[feld])} where id = ${lit(d.id)};`);
      }
    });
    await test("Ergänzt ein gleichzeitiger Abruf kurz vor dem Schreiben einen freien Weg, bleibt der Text", async () => {
      let leser = 0;
      const b = await L.fuehreAus({ schreiben: true, max: 10 }, { request: async (u, o) => {
        if (/document_findings/.test(u) && ++leser === 2) psql(`insert into public.document_findings(raw_document_id,source_id,original_url)
          select id,'fach-irights-rss','https://irights.info/artikel/neu' from public.raw_documents where id in (${["kurz", "lang", "titel"].map(n => lit(rd(n))).join(",")});`);
        return request(u, o);
      } });
      A.deepEqual([b.betroffen, b.betroffenLang, b.freieFundstelle, b.geschrieben, b.fertig], [0, 0, 4, 0, true]); A.equal(text("kurz"), nach.kurz.summary);
      psql("delete from public.document_findings where original_url = 'https://irights.info/artikel/neu';");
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
    await test("Alte Ausgaben: nur der Auszug geht, je Mandat, bedingt auf den gelesenen Stand, zweiter Lauf findet nichts", async () => {
      const B = require("../lib/helmut/briefing-speicher"), E = require("../lib/helmut/lage-quellenbeleg"), T = require("../lib/helmut/tagespaket-auslieferung"), F = require("../lib/helmut/briefing-frische");
      const heute = F.berlinTagKey(new Date()), tagVor = n => F.berlinTagVerschieben(heute, -n), zeit = n => F.berlinZeitpunkt(tagVor(n), 7, 0).toISOString();
      const quelle = (n, text) => ({ name: "Beispiel", title: "Überschrift " + n, summary: text, url: nach[n].url, publishedAt: "2026-11-01T07:30:00Z" });
      const lage = () => { const quellen = [{ vorgang_id: "vg-1", quellenbelege: [{ quelle_id: "q-1", titel: "Überschrift kurz", auszug: "Lageauszug gesperrt", url: nach.kurz.url }, { quelle_id: "q-2", titel: "Überschrift frei", auszug: "Lageauszug frei", url: nach.frei.url }] }];
        return { quellen, quellenHash: E.hashEingabe(quellen), paragraphs: [{ text: "Eigener Absatz", quellen_ids: ["q-1"], belegstellen: [{ quelle_id: "q-1", text: "Lageauszug gesperrt" }] }] }; };
      const ausgabe = (mandat, n, vorher = null) => {
        const payload = { version: 1, mandat, tag: tagVor(n), profilHash: "a".repeat(64), erzeugtAm: zeit(n), pruefung: {}, lage: lage(),
          briefing: { items: [{ vorgangId: "vg-1", summary: "Eigene Kurzfassung", url: nach.kurz.url, sources: [quelle("kurz", "Paketauszug gesperrt"), quelle("frei", "Paketauszug frei"), quelle("fundstelle", "Paketauszug fundstelle")] }] } };
        payload.quellenStand = T.quellenStand(payload); payload.inhaltHash = B.inhaltHash(payload); if (vorher) payload.vorherigerStand = vorher;
        return { id: `bf-${mandat}-mandatsbriefing-${tagVor(n)}`, user_id: mandat, slot: "mandatsbriefing", generated_at: zeit(n), payload };
      };
      const lege = r => psql(`insert into public.briefings(id,user_id,slot,generated_at,payload) values (${lit(r.id)},${lit(r.user_id)},${lit(r.slot)},${lit(r.generated_at)},${lit(JSON.stringify(r.payload))});`);
      psql("insert into public.profiles(id) values ('mandat-a'),('mandat-b');");
      const alt = ausgabe("mandat-a", 5, ausgabe("mandat-a", 5)), jung = ausgabe("mandat-a", 2);
      for (const r of [alt, jung, ausgabe("mandat-b", 3), { id: "bf-mandat-a-lage-" + tagVor(5), user_id: "mandat-a", slot: "lage", generated_at: zeit(5), payload: lage() },
        { id: "bf-mandat-a-morgenbriefing-erfolg-" + tagVor(5), user_id: "mandat-a", slot: "morgenbriefing-erfolg", generated_at: zeit(5), payload: { a: 1 } }]) lege(r);
      const zeilen = () => JSON.parse(psql("select json_agg(b order by id) from (select id,user_id,slot,generated_at,payload from public.briefings) b;")), finde = id => zeilen().find(z => z.id === id), stand = () => psql("select md5(string_agg(b::text,'|' order by id)) from public.briefings b;");
      const beleg = require("../lib/helmut/briefing-ausgabebeleg"), quittung = beleg.ausPaket(alt, 2), vorher = stand();
      const probe = await L.fuehreAus({ bereich: "briefings" }, { request, storage });
      A.deepEqual([probe.gelesen, probe.betroffen, probe.nochAnzeigbar, probe.fertig], [3, 3, 1, true]); A.equal(stand(), vorher);
      // Ein fremder Schreibvorgang zwischen Lesen und Schreiben gewinnt. Jeder Zugriff nennt genau ein Mandat.
      const gesehen = []; let dazwischen = true;
      const beobachtet = { ...storage, tenantRequest: async (u, mandat, o) => { A(u.includes("user_id=eq." + mandat), u); gesehen.push(mandat);
        if (o?.method === "PATCH" && dazwischen) { dazwischen = false; psql(`update public.briefings set payload = jsonb_set(payload,'{${u.includes("slot=eq.lage") ? "quellenHash" : "inhaltHash"}}','"neu"') where id = ${lit(new URLSearchParams(u.split("?")[1]).get("id").slice(3))};`); }
        return storage.tenantRequest(u, mandat, o); } };
      const erster = await L.fuehreAus({ bereich: "briefings", schreiben: true, max: 10 }, { request, storage: beobachtet });
      A.deepEqual([erster.betroffen, erster.geschrieben, erster.konflikte, erster.fertig], [3, 2, 1, false]); A.deepEqual(new Set(gesehen), new Set(["mandat-a", "mandat-b"]));
      psql(`delete from public.briefings where payload->>'inhaltHash' = 'neu' or payload->>'quellenHash' = 'neu';`);
      if (!finde(alt.id)) lege(alt); if (!finde("bf-mandat-a-lage-" + tagVor(5))) lege({ id: "bf-mandat-a-lage-" + tagVor(5), user_id: "mandat-a", slot: "lage", generated_at: zeit(5), payload: lage() });
      const r = await starte(["--schreiben", "--bereich=briefings", "--max=10"], { HELMUT_TEXTAUSZUEGE_LEEREN: "on" }); A.equal(r.code, 0, r.aus); A.doesNotMatch(r.aus, /mandat-|auszug /);
      const ende = stand(), zweiter = await L.fuehreAus({ bereich: "briefings", schreiben: true, max: 10 }, { request, storage });
      A.deepEqual([zweiter.betroffen, zweiter.auszuege, zweiter.geschrieben, zweiter.fertig], [0, 0, 0, true]); A.equal(stand(), ende);
      const neu = finde(alt.id), ohneJung = JSON.stringify(zeilen().filter(z => z.id !== jung.id));
      A(!/auszug gesperrt/.test(ohneJung)); for (const t of ["Paketauszug frei", "Paketauszug fundstelle", "Lageauszug frei", "Eigene Kurzfassung", "Eigener Absatz", "Überschrift kurz"]) A(ohneJung.includes(t), t);
      for (const z of [neu, neu.payload.vorherigerStand]) B.pruefeZeile(z, { userId: "mandat-a", day: tagVor(5), id: alt.id });
      A(beleg.passt(quittung, neu), "die Morgenquittung bleibt gebunden"); A.deepEqual(finde(jung.id).payload, jung.payload, "noch anzeigbare Tage bleiben unberührt");
      const l = finde("bf-mandat-a-lage-" + tagVor(5)).payload; A.equal(l.quellenHash, E.hashEingabe(l.quellen)); A.equal(l.paragraphs[0].belegstellen[0].text, "");
    });
    await test("Zwischenspeicher: nur über das vorhandene Compare-and-Set, ein gleichzeitiger Abruf gewinnt", async () => {
      const eintrag = (n, text) => ({ id: "i-" + n, hash: "h-" + n, title: "Überschrift " + n, url: nach[n].url, sourceId: nach[n].source_id, content: text, excerpt: text, summary: text, publishedAt: "2026-11-01T07:30:00Z" });
      ablage("main", { rawItems: [eintrag("kurz", "Speicherauszug gesperrt"), eintrag("frei", "Speicherauszug frei"), eintrag("fundstelle", "Speicherauszug fundstelle")], userNotes: [{ id: "n1", text: "bleibt", createdAt: "2026-11-01T07:30:00Z" }] });
      const roh = () => JSON.parse(psql("select data::text from public.helmut_store where id = 'main';"));
      const probe = await L.fuehreAus({ bereich: "zwischenspeicher" }, { request, storage }); A.deepEqual([probe.gelesen, probe.betroffen], [3, 1]);
      const gleichzeitig = { ...storage, writeStore: async s => { psql(`update public.helmut_store set data = jsonb_set(data,'{_storeRevision}','"${crypto.randomUUID()}"') where id = 'main';`); return storage.writeStore(s); } };
      const k = await L.fuehreAus({ bereich: "zwischenspeicher", schreiben: true, max: 10 }, { request, storage: gleichzeitig });
      A.deepEqual([k.geschrieben, k.konflikte, k.fertig], [0, 1, false]); A(JSON.stringify(roh()).includes("Speicherauszug gesperrt"));
      const r = await starte(["--schreiben", "--bereich=zwischenspeicher", "--max=10"], { HELMUT_TEXTAUSZUEGE_LEEREN: "on" }); A.equal(r.code, 0, r.aus);
      const items = Object.fromEntries(roh().rawItems.map(i => [i.id, i])), i = items["i-kurz"];
      A.deepEqual([i.content, i.excerpt, i.summary, i.title, i.hash, i.url], ["Überschrift kurz", "Überschrift kurz", "", "Überschrift kurz", "h-kurz", nach.kurz.url]);
      A.equal(items["i-frei"].content, "Speicherauszug frei"); A.equal(items["i-fundstelle"].content, "Speicherauszug fundstelle"); A.equal(roh().userNotes[0].text, "bleibt");
      const zweiter = await L.fuehreAus({ bereich: "zwischenspeicher", schreiben: true, max: 10 }, { request, storage }); A.deepEqual([zweiter.betroffen, zweiter.geschrieben, zweiter.fertig], [0, 0, true]);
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
