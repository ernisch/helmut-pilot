"use strict";
// Nur synthetische Quellen, echte isolierte PG17/PostgREST12.2.3, kein Modell.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const net = require("node:net");
const { once } = require("node:events");
const { execFileSync, spawn } = require("node:child_process");
const R = require("../lib/helmut/roh-quellenstaende");
const B = require("../lib/helmut/ko-quellenfassung");
const literal = x => "'" + String(x).replace(/'/g, "''") + "'";
const json = x => literal(JSON.stringify(x)) + "::jsonb";
const pause = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  assert.equal(process.env.HELMUT_TEST_PG_HOST, "127.0.0.1");
  assert.match(process.env.HELMUT_TEST_PG_PORT || "", /^\d+$/);
  const user = process.env.HELMUT_TEST_PG_USER || "postgres";
  assert.match(user, /^[a-z_][a-z0-9_]*$/);
  const db = "helmut_quellenfassung_" + crypto.randomBytes(8).toString("hex");
  const port = process.env.HELMUT_TEST_PG_PORT;
  const password = process.env.PGPASSWORD || "helmut";
  const binary = process.env.HELMUT_TEST_POSTGREST_BIN || "/tmp/postgrest";
  assert.match(execFileSync(binary, ["--version"], { encoding: "utf8" }), /\b12\.2\.3\b/);
  const psql = (sql, name = db) => execFileSync("psql", ["-X", "-h", "127.0.0.1", "-p", port,
    "-U", user, "-d", name, "-tA", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8",
    env: { PATH: process.env.PATH, LANG: "C.UTF-8", PGPASSWORD: password, PGCONNECT_TIMEOUT: "3",
      PGOPTIONS: "-c statement_timeout=10000 -c lock_timeout=3000" }, timeout: 15000,
    stdio: ["pipe", "pipe", "pipe"] }).trim();
  assert.equal(Number(psql("show server_version;", "postgres").split(".")[0]), 17);
  const migration = fs.readFileSync("supabase/migrations/20261127131039_ko_quellenfassungen.sql", "utf8");
  const rollback = fs.readFileSync("supabase/migrations/rollback_20261127131039_ko_quellenfassungen.sql", "utf8");
  // F9 (02.12.2026): Stand-Hash bindet nur noch Inhalt; rueckwaertskompatibel zur Altform.
  const migrationStandhash = fs.readFileSync("supabase/migrations/20261202120000_ko_quellenfassung_standhash_inhalt.sql", "utf8");
  // 22.12.2026: Die Datenbank nimmt zusaetzlich den Stand-Hash in der gespeicherten Schluesselreihenfolge an.
  const EINE_FORMEL = "20261222170500_ko_quellenfassung_eine_formel.sql";
  const migrationEineFormel = fs.readFileSync("supabase/migrations/" + EINE_FORMEL, "utf8");
  const rollbackEineFormel = fs.readFileSync("supabase/migrations/rollback_" + EINE_FORMEL, "utf8");
  let api, gateway, created = false, passed = 0;
  const only=process.argv.find(a=>a.startsWith("--only="))?.slice(7);
  if(only && !["Nachholung","Schreibvertrag","BReg-Erstbindung","Amtliche-Direktfassung"].includes(only))throw Error("Unbekannte native Testauswahl");
  const test = async (name, fn) => { if(only && !name.includes(only))return; await fn(); console.log(`PASS ${++passed} ${name}`); };
  try {
    psql(`create database ${db}`, "postgres"); created = true;
    // Rollen werden im lokalen CI-Cluster bereits bereitgestellt; keine globalen Rollen anlegen.
    psql(`create table public.knowledge_objects(id text primary key, vorgang_id text,ko_version integer not null default 1,
      status text, understanding_status text, source_document_count integer, headline text, classification_confidence jsonb);
      create table public.raw_documents(id text primary key, canonical_url text,content_hash text,cluster_id text,
        title text,summary text,url text,source_name text,source_id text,source_type text,confidence text,
        link_type text,published_at timestamptz,retrieved_at timestamptz,document_type text,wahlperiode text,
        raw jsonb,created_at timestamptz default now(),content_fingerprint text,publisher_id text,
        canonical_target_url text,finding_count integer);
      create table public.helmut_store(id text primary key,data jsonb not null,updated_at timestamptz default now());
      create table public.ko_document_links(knowledge_object_id text references public.knowledge_objects(id),
        raw_document_id text references public.raw_documents(id),created_at timestamptz default now(),
        primary key(knowledge_object_id,raw_document_id));
      alter table public.knowledge_objects enable row level security;
      alter table public.raw_documents enable row level security;
      alter table public.helmut_store enable row level security;
      alter table public.ko_document_links enable row level security;
      create policy fixture_dienst on public.knowledge_objects to service_role using (true) with check (true);
      create policy fixture_dienst on public.raw_documents to service_role using (true) with check (true);
      create policy fixture_dienst on public.helmut_store to service_role using (true) with check (true);
      create policy fixture_dienst on public.ko_document_links to service_role using (true) with check (true);
      grant usage on schema public to service_role;
      grant select,insert,update on public.knowledge_objects,public.raw_documents,public.helmut_store,public.ko_document_links to service_role;`);
    const rights = () => psql(`select c.relname,c.relrowsecurity,coalesce(c.relacl::text,'')
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname in ('raw_documents','ko_document_links','knowledge_objects','helmut_store') order by c.relname;`);
    const oldRights = rights();
    psql(migration);
    psql(migrationStandhash);
    psql(fs.readFileSync("supabase/migrations/20260715_dedup_findings.sql", "utf8"));
    psql("grant select,insert on public.document_findings to service_role;");
    // Reale Form: Die Herkunftsfelder sind verschachtelt, ihre Schluessel NICHT alphabetisch.
    // Wie im Betrieb liest die App die Zeile zuerst aus jsonb und bildet dann den Stand-Hash
    // (`bindeArchiv`). jsonb ordnet nach Schluessellaenge, die alte Nachrechnung alphabetisch.
    // Ein neues Feld in INHALTLICHE_RAW_FELDER ist damit automatisch mitgeprueft.
    const verschachtelt = { version: 2, scope: "title_link_metadata", bindung: { url: "https://example.invalid/a", id: "9", art: "Drucksache" },
      retrieval: { method: "cellar", celex: "3", am: "2026-12-20" }, urheber: ["Zweiter", "Erster"] };
    const ausJsonb = wert => JSON.parse(psql(`select ${json(wert)};`));
    const herkunftsfall = (feld, i) => {
      const dokument = B.bindeArchiv({ id: "rd-" + crypto.createHash("sha256").update(feld).digest("hex"), url: "https://example.invalid/" + i,
        canonical_url: "https://example.invalid/" + i, title: "Synthetischer Vorgang", summary: "Text", source_name: "Beispielamt",
        published_at: "2026-12-20T07:00:00.000Z", raw: ausJsonb({ sourcePriority: 95, [feld]: verschachtelt }) });
      const { [B.FELD]: beleg, ...inhalt } = dokument;
      const archiv = { version: 1, quellenHash: beleg.id.slice(-64), dokument: inhalt };
      return { feld, archiv, sql: (a = archiv, sha256 = beleg.sha256) => `select public.helmut_quellenfassung_dokument(${literal(inhalt.id)},${literal(beleg.id)},${literal(sha256)},${json(a)})->>'title';` };
    };
    const herkunft = R.INHALTLICHE_RAW_FELDER.map(herkunftsfall);
    const abgewiesen = (sql, muster) => assert.throws(() => psql(sql), e => muster.test(String(e.stderr)));
    await test("Verschachtelte Herkunftsfelder: alte Nachrechnung weist sie ab, die neue Fassung nimmt sie an, veraenderter Inhalt bleibt gesperrt", async () => {
      assert.ok(herkunft.length >= 4);
      const alleAngenommen = () => { for (const f of herkunft) assert.equal(psql(f.sql()), "Synthetischer Vorgang", f.feld); };
      const alleAbgewiesen = () => { for (const f of herkunft) abgewiesen(f.sql(), /standhash-abweichend/); };
      alleAbgewiesen();
      psql(migrationEineFormel); alleAngenommen();
      psql(rollbackEineFormel); alleAbgewiesen();
      psql(migrationEineFormel); alleAngenommen();
      for (const f of herkunft) {
        for (const aendere of [a => { a.dokument.title = "Anders"; }, a => { a.dokument.summary = "Anders"; },
          a => { a.dokument.published_at = "2026-12-21T07:00:00.000Z"; }, a => { a.dokument.raw[f.feld].retrieval.celex = "4"; },
          a => { a.quellenHash = "c".repeat(64); }, a => { a.dokument.id = "rd-" + "c".repeat(64); }]) {
          const fremd = structuredClone(f.archiv); aendere(fremd);
          abgewiesen(f.sql(fremd), /archiv-abweichend/);
        }
        // Auch mit neu berechnetem Volldigest bleibt ein veraenderter Inhalt am Stand-Hash haengen.
        for (const aendere of [d => { d.title = "Anders"; }, d => { d.raw[f.feld].retrieval.celex = "4"; },
          d => { d.raw[f.feld].urheber.reverse(); }]) {
          const fremd = structuredClone(f.archiv); aendere(fremd.dokument);
          abgewiesen(f.sql(fremd, B.digest(fremd)), /standhash-abweichend/);
        }
      }
    });
    await test("Migration ist datenneutral; RLS/Altberechtigungen bleiben gleich und neue Schnittstellen sind service-only/invoker", async () => {
      assert.equal(rights(), oldRights);
      assert.equal(psql("select has_table_privilege('service_role','public.helmut_ko_quellenfassungen','UPDATE,DELETE');"),"f");
      assert.equal(psql("select count(*) from public.ko_document_links;"), "0");
      assert.equal(psql(`select bool_and(not p.prosecdef) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and (p.proname like 'helmut_%quellen%' or p.proname='raw_documents')`), "t");
      assert.equal(psql(`select bool_and(not has_table_privilege(r,'public.helmut_ko_quellen','select'))
        from unnest(array['anon','authenticated']) r;`), "t");
      assert.equal(psql(`select bool_and(not has_function_privilege(r,p.oid,'execute')) from pg_proc p
        join pg_namespace n on n.oid=p.pronamespace cross join unnest(array['anon','authenticated']) r
        where n.nspname='public' and (p.proname like 'helmut_%quellen%' or p.proname='raw_documents');`), "t");
    });
    await test("App-/Lagecaller reichen typisierte Quellenfassungsfehler durch; erfolgreiche Legacy-Leere behaelt Fallback", async () => {
      const vm = require("node:vm");
      const serverSource = fs.readFileSync("server.js","utf8");
      const a = serverSource.indexOf("async function loadSourcesByVorgang(kos)");
      const b = serverSource.indexOf("\nasync function loadPruefSourcesByVorgang",a);
      const failure = Object.assign(new Error("Quellenfassung UNKNOWN"),{code:"KO_QUELLENFASSUNG_UNAVAILABLE"});
      let single = 0;
      const load = vm.runInNewContext(serverSource.slice(a,b)+";loadSourcesByVorgang",{
        storageModul:{getPruefSourcesByVorgaenge:async()=>{throw failure;}},
        getSourcesForVorgang:async()=>{single++;return[];}
      });
      await assert.rejects(load([{vorgang_id:"alt1"}]),e=>e===failure); assert.equal(single,0);
      const lageSource = fs.readFileSync("lib/helmut/lage.js","utf8");
      const c=lageSource.indexOf("async function loadSourcesForVorgaenge(");
      const d=lageSource.indexOf("\nfunction ",c);
      const lageLoad=vm.runInNewContext(lageSource.slice(c,d)+"\n;loadSourcesForVorgaenge",{hostFromUrl:()=>"example.invalid"});
      const ko={id:"ko-alt1",vorgang_id:"alt1",best_source_url:"https://example.invalid/belegt"};
      await assert.rejects(lageLoad({getSourcesForVorgang:async()=>{throw failure;}},[ko]),e=>e===failure);
      const legacy = await lageLoad({getSourcesForVorgang:async()=>[]},[ko]);
      assert.equal(legacy.alt1[0].url,ko.best_source_url);
      const nurVorhandenePaketbelege = { leseQuellen: async () => ({}) };
      const teilbarerLeser = await lageLoad({getSourcesForVorgang:async()=>[]}, [ko], nurVorhandenePaketbelege);
      assert.equal(teilbarerLeser.alt1[0].url, ko.best_source_url);
      await assert.rejects(lageLoad({getSourcesForVorgang:async()=>{throw failure;}}, [ko],
        nurVorhandenePaketbelege), e => e === failure);
    });
    const listener = net.createServer(); listener.listen(0, "127.0.0.1"); await once(listener, "listening");
    const apiPort = listener.address().port; await new Promise(r => listener.close(r));
    const secret = crypto.randomBytes(32).toString("hex");
    const jwt = role => {
      const a = [{ alg: "HS256", typ: "JWT" }, { role, exp: Math.floor(Date.now()/1000)+600 }]
        .map(x => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".");
      return a + "." + crypto.createHmac("sha256", secret).update(a).digest("base64url");
    };
    const token = jwt("service_role");
    api = spawn(binary, [], { env: { PATH: process.env.PATH,
      PGRST_DB_URI: `postgresql://${user}:${encodeURIComponent(password)}@127.0.0.1:${port}/${db}`,
      PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: secret,
      PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: String(apiPort), PGRST_DB_POOL: "1", PGRST_LOG_LEVEL: "crit"
    }, stdio: ["ignore", "ignore", "ignore"] });
    const rest = async (path, options = {}, auth = token) => {
      const response = await fetch(`http://127.0.0.1:${apiPort}${path}`, { ...options,
        headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json", ...options.headers },
        signal: AbortSignal.timeout(5000), redirect: "error" });
      const text = await response.text();
      return { status: response.status, ok: response.ok, value: text ? JSON.parse(text) : null };
    };
    let casVorbereitet = false;
    const casFixture = () => {
      if (casVorbereitet) return;
      psql(fs.readFileSync("supabase/migrations/20260814180000_verstehen_cas.sql", "utf8"));
      psql(`create policy fixture_dienst on public.helmut_verstehen_reservierungen
        to service_role using (true) with check (true);`);
      casVorbereitet = true;
    };
    let ready = false;
    for (let i=0;i<100;i++) {
      try { if ((await rest("/helmut_ko_quellen?limit=0")).ok) { ready=true; break; } } catch {}
      await pause(100);
    }
    assert.ok(ready, "Lokaler PostgREST-Start");
    gateway = await require("./fixtures/z3-plattform").starteDatenbankTor({ postgrestPort: apiPort });
    process.env.SUPABASE_URL = gateway.url; process.env.SUPABASE_SERVICE_ROLE_KEY = token;
    process.env.HELMUT_V3_STORE = "1"; process.env.HELMUT_BRIEFING_RELEVANZ_TAGE = "14";
    const storage = require("../lib/helmut/storage");
    const id = "rd-" + "a".repeat(64);
    const old = { id, title: "Synthetischer Aprilstand", url: "https://example.invalid/quellenfassung",
      canonical_url: "https://example.invalid/quellenfassung", summary: "Synthetischer historischer Quelleninhalt.",
      published_at: "2026-04-17T07:00:00.000Z", source_id: "synthetischer-ursprung", source_name: "Beispielamt",
      source_type: "ministry", retrieved_at: "2026-08-20T04:01:43.145Z", raw: { sourcePriority: 95 } };
    const current = { ...old, title: "Synthetischer Novemberstand", summary: "Neuer synthetischer Quelleninhalt.",
      published_at: "2026-11-25T08:30:00.000Z", retrieved_at: "2026-11-26T00:01:28.560Z" };
    const archive = d => ({ version:1, quellenHash:R.standHash(d), dokument:d });
    const oldBound = B.bindeArchiv(old), currentBound = B.bindeArchiv(current);
    const archiveInsert = d => psql(`insert into public.helmut_store(id,data)
      values(${literal(B.bindeArchiv(d).helmutQuellenfassung.id)},${json(archive(d))});`);
    psql(`insert into public.raw_documents select (jsonb_populate_record(null::public.raw_documents,${json(old)})).*;
      insert into public.knowledge_objects(id,vorgang_id) values ('ko-alt1','alt1'),('ko-alt2','alt2'),('ko-neu','neu'),('ko-legacy','legacy');
      insert into public.ko_document_links(knowledge_object_id,raw_document_id) values ('ko-alt1',${literal(id)}),('ko-alt2',${literal(id)}),('ko-legacy',${literal(id)});`);
    await test("NULL-Bindung liefert exakt dieselbe sparsame PostgREST-Projektion wie der Alt-FK", async () => {
      const select = "knowledge_object_id,raw_documents(id,title,summary,url,published_at,source_id)";
      assert.deepEqual((await rest("/helmut_ko_quellen?knowledge_object_id=eq.ko-alt1&select="+select)).value,
        (await rest("/ko_document_links?knowledge_object_id=eq.ko-alt1&select="+select)).value);
      assert.equal(Object.hasOwn((await storage.listKoDocuments("ko-alt1"))[0], B.FELD), false);
    });
    archiveInsert(old); archiveInsert(current);
    const initialize = (ko,d) => {
      const row = B.link(ko,B.bindeArchiv(d)), manifest = B.manifest([row]);
      psql(`insert into public.helmut_ko_quellenfassungen(knowledge_object_id,ko_version,raw_document_id,
        raw_source_version_id,raw_source_version_sha256,quellen_count,manifest_sha256)
        values(${literal(ko)},1,${literal(d.id)},${literal(row.raw_source_version_id)},${literal(row.raw_source_version_sha256)},1,${literal(B.digest(manifest))});`);
    };
    // Entspricht nur dem separat GO-pflichtigen ersten Bestandssnapshot.
    initialize("ko-alt1",old); initialize("ko-alt2",old);
    psql(`update public.raw_documents set title=${literal(current.title)},summary=${literal(current.summary)},
      published_at=${literal(current.published_at)},retrieved_at=${literal(current.retrieved_at)} where id=${literal(id)};`);
    await test("Native Archivlesung; ungeschuetzter Link bleibt Legacy, Altlinks April und kanonischer Leser November", async () => {
      const loaded = await storage.ladeRohdokumentStaende([id], { [id]:R.standHash(current) });
      assert.deepEqual(loaded[0].helmutQuellenfassung, currentBound.helmutQuellenfassung);
      assert.equal((await storage.saveKoDocumentLinks("ko-neu", loaded)).saved, 1);
      assert.equal((await storage.getRawDocumentsByIds([id]))[0].title, current.title);
      for (const ko of ["ko-alt1","ko-alt2"]) {
        const d = (await storage.listKoDocuments(ko))[0]; assert.equal(d.title,old.title);
        assert.deepEqual(d.helmutQuellenfassung,oldBound.helmutQuellenfassung);
      }
      assert.equal((await storage.listKoDocuments("ko-neu"))[0].title,current.title);
      assert.equal(Object.hasOwn((await storage.listKoDocuments("ko-neu"))[0],B.FELD),false);
    });
    await test("Vorgang, Pruefquellen, gebundene Lage und Identitaetsleser verwenden denselben gebundenen Stand", async () => {
      const docs = await storage.getSourcesForVorgang("alt1"); assert.equal(docs[0].title,old.title);
      assert.equal((await storage.getSourcesForVorgang("alt1",{lageKoId:"ko-alt1",lageQuellen:docs}))[0].title,old.title);
      const review = await storage.getPruefSourcesByVorgaenge([{vorgang_id:"alt1"},{vorgang_id:"neu"}]);
      assert.deepEqual(review.alt1, docs, "Paketleser liefert dieselben gebundenen Standardbelege wie der Einzelleser");
      assert.deepEqual(review.neu, await storage.getSourcesForVorgang("neu"));
      assert.equal(review.alt1[0].title,old.title); assert.equal(review.neu[0].title,current.title);
      const identities = await storage.getPublicationSourceIdentities([{id:"ko-alt1"}]);
      assert.equal(identities["ko-alt1"][0].url,old.url);
    });
    await test("Heutiges Lagefenster schliesst historische Aprilquellen aus; historisches Aprilfenster behaelt sie", async () => {
      const ids = ["ko-alt1","ko-alt2","ko-neu","ko-legacy"];
      const today = await storage.listAktuelleLageQuellen(ids,new Date("2026-11-27T12:00:00Z"));
      assert.deepEqual(today.map(r=>r.knowledge_object_id).sort(),["ko-legacy","ko-neu"]);
      const then = await storage.listAktuelleLageQuellen(ids,new Date("2026-04-18T12:00:00Z"));
      assert.deepEqual(then.map(r=>r.knowledge_object_id).sort(),["ko-alt1","ko-alt2"]);
    });
    await test("Schreibvertrag: Einzel- und Bulk-Linkwriter erfinden keine Lektuere und ersetzen keine bestehende Bindung", async () => {
      await storage.saveKoDocumentLinks("ko-alt1", [currentBound]);
      await storage.saveKoDocumentLinks("ko-alt2", [current]);
      assert.equal((await storage.listKoDocuments("ko-alt1"))[0].title,old.title);
      assert.equal((await storage.listKoDocuments("ko-alt2"))[0].title,old.title);
      const result = await storage.savePendingKnowledgeObjectsBulk([{vorgangId:"bulk",dokumente:[currentBound]}]);
      assert.equal(result.fehlgeschlagen,0);
      assert.equal((await storage.listKoDocuments("ko-bulk"))[0].title,current.title);
      const id2 = "rd-"+"b".repeat(64), other = {...current,id:id2,url:"https://example.invalid/zweite"};
      const mixed = await storage.saveKoDocumentLinks("ko-neu",[oldBound,other]);
      assert.equal(mixed.saved,2);
      assert.equal((await storage.listKoDocuments("ko-neu"))[0].title,current.title);
      assert.equal(psql("select to_regclass('public.helmut_quellen_lektuere') is null;"),"t");
    });
    await test("Schreibvertrag: Geschuetzte KO v1→v2: Vorlink unveraendert; fehlender Satz UNKNOWN; v2 November und historische v1 April", async () => {
      await storage.saveKoDocumentLinks("ko-alt1",[currentBound]);
      assert.equal((await storage.listKoDocuments("ko-alt1"))[0].title,old.title);
      psql("update public.knowledge_objects set ko_version=2,source_document_count=1 where id='ko-alt1';");
      await assert.rejects(storage.listKoDocuments("ko-alt1"));
      assert.equal((await storage.listKoDocuments("ko-alt1",40,{koVersion:1}))[0].title,old.title);
      const stale = await storage.saveKoDocumentLinks("ko-alt1",[currentBound],{koVersion:1});
      assert.equal(stale.skipped,true);
      assert.equal(psql("select count(*) from public.helmut_ko_quellenfassungen where knowledge_object_id='ko-alt1';"),"1");
      assert.equal((await storage.saveKoDocumentLinks("ko-alt1",[currentBound],{koVersion:2})).saved,1);
      assert.equal((await storage.listKoDocuments("ko-alt1"))[0].title,current.title);
      assert.equal((await storage.listKoDocuments("ko-alt1",40,{koVersion:1}))[0].title,old.title);
      assert.equal((await storage.saveKoDocumentLinks("ko-alt1",[currentBound],{koVersion:2})).saved,1);
      const conflict = await storage.saveKoDocumentLinks("ko-alt1",[oldBound],{koVersion:2});
      assert.equal(conflict.skipped,true);
      assert.equal((await storage.listKoDocuments("ko-alt1"))[0].title,current.title);
      const missingProof = await storage.saveKoDocumentLinks("ko-alt1",[current],{koVersion:2});
      assert.equal(missingProof.skipped,true);
      psql("update public.knowledge_objects set ko_version=1 where id='ko-alt1';");
    });
    await test("Schreibvertrag Nachholung: Vollsatzanzahl prueft KO-v2; positive Teilquittung und komplettes technisches Manifest bleiben getrennt",async()=>{
      const other={...current,id:"rd-"+"d".repeat(64),url:"https://example.invalid/vollsatz-zwei"};
      archiveInsert(other);
      psql(`insert into public.raw_documents select (jsonb_populate_record(null::public.raw_documents,${json(other)})).*;`);
      psql("update public.knowledge_objects set ko_version=3,source_document_count=2 where id='ko-alt1';");
      const partial=await storage.saveKoDocumentLinks("ko-alt1",[currentBound],{koVersion:3});
      assert.equal(partial.skipped,true);
      assert.equal(psql("select count(*) from public.helmut_ko_quellenfassungen where knowledge_object_id='ko-alt1' and ko_version=3;"),"0");
      await assert.rejects(storage.listKoDocuments("ko-alt1"),e=>e.code==="KO_QUELLENFASSUNG_UNAVAILABLE");
      const full=[currentBound,B.bindeArchiv(other)];
      assert.equal((await storage.saveKoDocumentLinks("ko-neu",[currentBound],{koVersion:1,quellenFassungDokumente:full})).saved,1);
      assert.equal((await storage.listKoDocuments("ko-neu")).length,only?1:2,"ungeschuetzter positiver Linkfilter bleibt unveraendert");
      const result=await storage.saveKoDocumentLinks("ko-alt1",[currentBound],{koVersion:3,quellenFassungDokumente:full});
      assert.equal(result.saved,1,"nur positive Teilmenge quittieren");
      assert.equal((await storage.listKoDocuments("ko-alt1")).length,2,"vollstaendige technische Fassung");
      assert.equal((await storage.saveKoDocumentLinks("ko-alt1",[currentBound],{koVersion:3})).saved,1);
      const conflict=await storage.saveKoDocumentLinks("ko-alt1",[oldBound],{koVersion:3});assert.equal(conflict.skipped,true);
      assert.equal(psql("select to_regclass('public.helmut_quellen_lektuere') is null;"),"t");
      psql("update public.knowledge_objects set ko_version=1 where id='ko-alt1';");
    });
    const linkSet = b => {
      const rows = [{raw_document_id:id,raw_source_version_id:b.id,raw_source_version_sha256:b.sha256}];
      psql(`update public.helmut_ko_quellenfassungen set raw_source_version_id=${literal(b.id)},
        raw_source_version_sha256=${literal(b.sha256)},manifest_sha256=${literal(B.digest(B.manifest(rows)))}
        where knowledge_object_id='ko-alt1' and ko_version=1;`);
    };
    const resetArchive = () => { psql(`update public.helmut_store set data=${json(archive(old))}
      where id=${literal(oldBound.helmutQuellenfassung.id)};`); linkSet(oldBound.helmutQuellenfassung); };
    const mustFail = async (message = /ko-quellenfassung/) => {
      const response = await rest("/helmut_ko_quellen?knowledge_object_id=eq.ko-alt1&select=raw_documents(id,title)");
      assert.equal(response.ok,false); assert.match(response.value.message,message);
      await assert.rejects(storage.getSourcesForVorgang("alt1"),e=>e.code==="KO_QUELLENFASSUNG_UNAVAILABLE");
      await assert.rejects(storage.listAktuelleLageQuellen(["ko-alt1"],new Date("2026-11-27T12:00:00Z")));
    };
    await test("Teilweiser oder manipulierter Versionssatz bleibt UNKNOWN und ist nicht nachtraeglich umbindbar", async () => {
      psql("update public.helmut_ko_quellenfassungen set quellen_count=2 where knowledge_object_id='ko-alt1' and ko_version=1;");
      await mustFail(/manifest-unvollstaendig/);
      psql("update public.helmut_ko_quellenfassungen set quellen_count=1 where knowledge_object_id='ko-alt1' and ko_version=1;");
      psql("update public.helmut_ko_quellenfassungen set manifest_sha256=repeat('0',64) where knowledge_object_id='ko-alt1' and ko_version=1;");
      await mustFail(/manifest-unvollstaendig/); resetArchive();
    });
    await test("Vollarchivdigest faengt source_id-Tamper ab, obwohl historischer Standhash gleich bleibt", async () => {
      const tampered = {...old,source_id:"fremder-ursprung"}; assert.equal(R.standHash(tampered),R.standHash(old));
      psql(`update public.helmut_store set data=${json(archive(tampered))} where id=${literal(oldBound.helmutQuellenfassung.id)};`);
      await mustFail(/archiv-abweichend/); resetArchive();
    });
    await test("Falsche Archiv-Raw-ID und falscher Standhash bleiben auch mit passendem Vollarchivdigest gesperrt", async () => {
      for (const d of [{...old,id:"rd-"+"c".repeat(64)},{...old,summary:"Manipulierter Text"}]) {
        const data = {...archive(old),dokument:d};
        psql(`update public.helmut_store set data=${json(data)} where id=${literal(oldBound.helmutQuellenfassung.id)};`);
        linkSet({...oldBound.helmutQuellenfassung,sha256:B.digest(data)}); await mustFail(); resetArchive();
      }
    });
    await test("Leere inhaltliche Auswahl hat in JS und SQL denselben Stand (F14: SQL-NULL statt JSONB-null)", async () => {
      // `old` traegt nur `raw.sourcePriority` — keine inhaltlichen raw-Felder. Genau dieser
      // Fall brach die Bindung: SQL serialisierte ein JSONB-`null`, JS ein SQL-NULL.
      // Geprueft wird ueber die echte Lesekette: Archivbeleg und aktueller Stand muessen
      // fuer dieses Dokument zusammenpassen, sonst wirft `ladeRohdokumentStaende`.
      assert.equal(typeof R.standHash(old), "string");
      const loaded = await storage.ladeRohdokumentStaende([id], { [id]: R.standHash(current) });
      assert.equal(loaded[0].id, id);
    });
    await test("Fehlendes Archiv, unpaarige Bindung und fremde Pointerkennung haben keinen kanonischen Fallback", async () => {
      psql(`alter table public.helmut_store disable trigger all;
        delete from public.helmut_store where id=${literal(oldBound.helmutQuellenfassung.id)};
        alter table public.helmut_store enable trigger all;`);
      await mustFail(); archiveInsert(old);
      assert.throws(()=>psql("update public.helmut_ko_quellenfassungen set raw_source_version_sha256=null where knowledge_object_id='ko-alt1';"));
      assert.throws(()=>linkSet({...oldBound.helmutQuellenfassung,id:currentBound.helmutQuellenfassung.id.replace('a'.repeat(64),'b'.repeat(64))}));
      const response = await rest("/helmut_ko_quellen?select=raw_documents(id)",{},jwt("authenticated"));
      assert.equal(response.ok,false);
    });
    await test("Fehlende Archiv-Leserechte liefern UNKNOWN/Lesefehler; bestehende Bindung verhindert Schema-Rollback", async () => {
      psql("revoke select on public.helmut_store from service_role;");
      await mustFail(/permission denied/); psql("grant select on public.helmut_store to service_role;");
      assert.throws(()=>psql(rollback),/Command failed/);
      assert.equal(psql("select count(*) from public.helmut_ko_quellen;"),"6");
    });
    await test("SQL-Snapshot bleibt beim konkurrierenden atomaren Raw/Pointerwechsel kohärent", async () => {
      // Nur synthetischer Claim-freier Wechsel im isolierten Test. Der Leser muss
      // immer den gebundenen Aprilstand sehen, nie Raw-November mit Altmetadaten.
      const commit = `begin; update public.knowledge_objects set ko_version=2,source_document_count=1 where id='ko-alt1';
        update public.raw_documents set title=${literal(current.title)},summary=${literal(current.summary)},published_at=${literal(current.published_at)} where id=${literal(id)}; commit;`;
      const requests = Array.from({length:5},()=>rest("/helmut_ko_quellen?knowledge_object_id=eq.ko-alt1&select=raw_documents(title,published_at)"));
      psql(commit);
      for(const response of await Promise.all(requests)) {
        assert.equal(response.ok,true); const d=response.value[0].raw_documents;
        assert.ok((d.title===old.title && d.published_at.startsWith("2026-04-17"))
          || (d.title===current.title && d.published_at.startsWith("2026-11-25")));
      }
    });
    await test("BReg-Erstbindung: CAS, Originalarchiv und Kundenleser bleiben atomar; Rückweg erhält die Belege", async () => {
      casFixture();
      const vorschrift = "public.helmut_ko_quellen_verknuepfe(jsonb,jsonb,jsonb)";
      const funktionsstand = () => psql(`select oid,proacl,prosecdef from pg_proc where oid='${vorschrift}'::regprocedure;`);
      const vorherigeFunktion = funktionsstand();
      const zeit = stunden => psql(`select to_char((now() at time zone 'UTC') - interval '${stunden} hours','YYYY-MM-DD"T"HH24:MI:SS"Z"');`);
      function fall(kennung, aenderung = {}, archivstand = R.standHashMitRaw) {
        const url = `https://www.bundesregierung.de/breg-de/aktuelles/synthetische-arbeitsvermittlung-${kennung}`;
        const vorher = { ...old, id: "rd-" + crypto.createHash("sha256").update(url).digest("hex"),
          url, canonical_url: url.replace("www.", ""), link_type: "direct", summary: null,
          source_id: "process-gesetzentwurf-arbeit-soziales", source_name: "bundesregierung.de", published_at: zeit(48) };
        const nachher = { ...vorher, source_id: "bundesregierung", source_name: "Bundesregierung", published_at: zeit(2),
          title: "Synthetische amtliche Neufassung",
          summary: "Der Bundestag hat den synthetischen Entwurf über eine schnellere Arbeitsvermittlung gebilligt.",
          raw: { retrievalPathId: "rp-bundesregierung" }, ...aenderung };
        const ko = "ko-breg-" + kennung, vorgang = "breg-" + kennung;
        psql(`insert into public.raw_documents select (jsonb_populate_record(null::public.raw_documents,${json(vorher)})).*;
          insert into public.knowledge_objects(id,vorgang_id,source_document_count,headline) values
            (${literal(ko)},${literal(vorgang)},1,'Altstand');
          insert into public.ko_document_links(raw_document_id,knowledge_object_id) values (${literal(vorher.id)},${literal(ko)});
          insert into public.helmut_verstehen_reservierungen(vorgang_id,besitzer,fencing,lease_bis,zustand)
            values (${literal(vorgang)},'lokal',3,now()+interval '1 hour','modell-laeuft');`);
        const stand = archivstand(nachher);
        const gebunden = B.bindeArchiv(nachher, "main", stand);
        const datei = { version: 1, quellenHash: stand, dokument: nachher };
        psql(`insert into public.helmut_store(id,data) values (${literal(gebunden[B.FELD].id)},${json(datei)});`);
        const summary = typeof nachher.summary === "string" ? nachher.summary : JSON.stringify(nachher.summary);
        const link = { ...B.link(ko, gebunden), breg_originalauszug_sha256: crypto.createHash("sha256").update(summary).digest("hex") };
        return { vorher, nachher, link, stand, ko, vorgang };
      }
      const korrekt = fall("2440901");
      const fremd = fall("2440902", { raw: { retrievalPathId: "rp-fremd" } });
      const ungueltig = fall("2440903", { published_at: "2026-12-11Tdefekt" }, R.standHash);
      const keinText = fall("2440904", { summary: { text: "Kein amtlicher Originalauszug. ".repeat(5) } });
      const zweiteQuelle = {
        ...old, id: "rd-" + "7".repeat(64), title: "Belegter Altbericht zur Arbeitsvermittlung",
        url: "https://example.invalid/zweiter-altbericht", canonical_url: "https://example.invalid/zweiter-altbericht"
      };
      const dritteQuelle = {
        ...zweiteQuelle, id: "rd-" + "8".repeat(64), title: "Bereits archivierter Altbericht",
        url: "https://example.invalid/dritter-altbericht", canonical_url: "https://example.invalid/dritter-altbericht"
      };
      const altesArchiv = { ...dritteQuelle, retrieved_at: "2026-08-19T04:01:43.145Z" };
      assert.equal(R.standHash(altesArchiv), R.standHash(dritteQuelle));
      archiveInsert(altesArchiv);
      psql(`insert into public.raw_documents select (jsonb_populate_record(null::public.raw_documents,${json(zweiteQuelle)})).*;
        insert into public.raw_documents select (jsonb_populate_record(null::public.raw_documents,${json(dritteQuelle)})).*;
        insert into public.ko_document_links(raw_document_id,knowledge_object_id) values
          (${literal(zweiteQuelle.id)},${literal(korrekt.ko)}),(${literal(dritteQuelle.id)},${literal(korrekt.ko)});
        update public.knowledge_objects set source_document_count=3 where id=${literal(korrekt.ko)};`);
      const alteQuelle = (await storage.listKoDocuments(korrekt.ko)).find(d => d.id === zweiteQuelle.id);
      const bereitsArchiviert = (await storage.listKoDocuments(korrekt.ko)).find(d => d.id === dritteQuelle.id);
      assert.equal(Object.hasOwn(alteQuelle, B.FELD), false);
      await assert.rejects(storage.bindeBregAltquellen(korrekt.ko, 1, [{ ...alteQuelle, title: "Abweichung" }]),
        /breg-altquelle-abweichend/);
      const altquellen = await storage.bindeBregAltquellen(korrekt.ko, 1, [alteQuelle, bereitsArchiviert]);
      assert.deepEqual(altquellen[1][B.FELD], B.bindeArchiv(altesArchiv)[B.FELD]);
      assert.equal(altquellen[1].retrieved_at, altesArchiv.retrieved_at);
      korrekt.altLinks = altquellen.map(d => B.link(korrekt.ko, d));
      const { understandUpdate } = require("../lib/helmut/understanding");
      const neu = { ...korrekt.nachher, bregOriginalNachSuchfund: true };
      let modellstarts = 0;
      const abgewiesen = await understandUpdate({ documents: [neu] }, {
        bindeBregAltquellen: storage.bindeBregAltquellen,
        requestUnderstanding: () => { modellstarts++; throw Error("Der Test darf kein Modell starten"); }
      }, {
        vorgangId: korrekt.vorgang, neueDocs: [neu],
        existing: { id: korrekt.ko, ko_version: 1, source_document_count: 2 },
        alleDocs: [neu, { ...alteQuelle, title: "Abweichung" }]
      });
      assert.equal(abgewiesen.reason, "breg-altquellen-nicht-bestaetigt");
      assert.equal(modellstarts, 0);
      const speichern = ({ ko, vorgang, link, altLinks = [] }, aenderung = {}, auth = token, version = 2) => rest("/rpc/helmut_verstehen_speichere_mit_breg_fassung",
        { method: "POST", body: JSON.stringify({ p_vorgang_id: vorgang, p_besitzer: "lokal", p_fencing: version + 1,
          p_ko: { id: ko, vorgang_id: vorgang, ko_version: version, source_document_count: 1 + altLinks.length, headline: "Neufassung" },
          p_ergebnis_hash: "a".repeat(64), p_links: [{ ...link, ...aenderung }, ...altLinks] }) }, auth);
      const lesen = ({ vorgang, vorher }) => storage.getPruefSourcesByVorgaenge([{ vorgang_id: vorgang }])
        .then(r => r[vorgang].find(d => d.id === vorher.id));
      const casStand = ({ vorgang }) => psql(`select k.ko_version,k.headline,r.zustand from public.knowledge_objects k
        join public.helmut_verstehen_reservierungen r using(vorgang_id) where k.vorgang_id=${literal(vorgang)};`);
      assert.equal((await lesen(korrekt)).title, korrekt.vorher.title);
      await assert.rejects(storage.ladeRohdokumentStaende([korrekt.vorher.id], { [korrekt.vorher.id]: korrekt.stand }), e =>
        storage.leseRohdokumentKonfliktBeleg(e)?.dokument[B.FELD].id === korrekt.link.raw_source_version_id);
      psql(fs.readFileSync("supabase/migrations/20261211110000_ko_breg_originalfassung.sql", "utf8"));
      assert.equal(funktionsstand(), vorherigeFunktion);
      const signatur = "public.helmut_verstehen_speichere_mit_breg_fassung(text,text,bigint,jsonb,text,jsonb)";
      assert.equal(psql(`select has_function_privilege('service_role','${signatur}','execute'),
        has_function_privilege('authenticated','${signatur}','execute'),prosecdef from pg_proc where oid='${signatur}'::regprocedure;`), "t|f|f");
      for (let versuch = 0; versuch < 20; versuch++) {
        const probe = await speichern(fremd);
        if (probe.value?.code !== "PGRST202") break;
        await pause(100);
      }
      // Beide Eingangsfassungen laufen durch den realen Rohspeicher. Die
      // synthetische Analyse ersetzt nur das Modell und die KO-Aufbereitung.
      const fund = { url: "https://www.bundesregierung.de/breg-de/aktuelles/synthetische-arbeitsvermittlung-2440910",
        title: "Älterer Suchfund", sourceId: "process-gesetzentwurf-arbeit-soziales",
        sourceName: "bundesregierung.de", sourceType: "ministry", linkType: "direct",
        publishedAt: zeit(72), retrievedAt: zeit(71) };
      const ersteFassung = { ...fund, title: "Erste Fassung der Arbeitsvermittlung", sourceId: "bundesregierung",
        sourceName: "Bundesregierung", retrievalPathId: "rp-bundesregierung",
        publishedAt: zeit(2), retrievedAt: zeit(1),
        content: "Die Bundesregierung hat einen Entwurf zur Unterstützung von Arbeitsuchenden veröffentlicht." };
      const original = { ...ersteFassung, title: "Synthetische Arbeitsvermittlung", retrievedAt: zeit(0.5),
        content: "Die Bundesregierung hat einen Entwurf zur Unterstützung von Arbeitsuchenden veröffentlicht. Die Jobcenter sollen die Beratung ausbauen." };
      const { HANDLER, istEndgueltig } = require("../lib/helmut/scalable-pipeline");
      const { toRawDocumentRow } = require("../lib/helmut/dedup");
      const analyseDeps = {
        env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_VERSTEHEN_CAS: "on" },
        ladeRohdokumente: () => assert.fail("Analyse darf nur den gebundenen Archivstand lesen"),
        ladeRohdokumentStaende: storage.ladeRohdokumentStaende
      };
      const analysiereStand = (id, version, eagerUnderstanding) => HANDLER.document_understanding({
        id, priority: 50, payload: { dokumentIds: [version.id], quellenstaende: { [version.id]: version.stand } }
      }, { ...analyseDeps, eagerUnderstanding }, { auftragsDeadlineMs: Date.now() + 120000 });
      const vorherKern = process.env.HELMUT_SCALABLE_PIPELINE;
      process.env.HELMUT_SCALABLE_PIPELINE = "on";
      let rohAlt, rohErste, rohNeu;
      try {
        rohAlt = await storage.persistiereRohdokumenteWarteschlange([fund]);
        assert.equal(rohAlt.ok, true);
        const [alterStand] = rohAlt.quellenversionen;
        const leseAltauftrag = () => analysiereStand("synthetische-suchanalyse", alterStand, dokumente => {
          assert.equal(dokumente[0].summary, null);
          throw Error("Suchanalyse erreicht");
        });
        await assert.rejects(leseAltauftrag, /^Error: Suchanalyse erreicht$/);
        archiveInsert(toRawDocumentRow({ ...original, title: "Fund über einen fremden Weg",
          retrievalPathId: "rp-fremd" }));
        await assert.rejects(leseAltauftrag, /^Error: Suchanalyse erreicht$/);
        archiveInsert(toRawDocumentRow({ ...original, title: "Älterer Originalbericht", publishedAt: zeit(73) }));
        await assert.rejects(leseAltauftrag, /^Error: Suchanalyse erreicht$/);
        rohErste = await storage.persistiereRohdokumenteWarteschlange([ersteFassung]);
        assert.equal(rohErste.ok, true);
        const [ersterRssStand] = rohErste.quellenversionen;
        const leseErstenRssAuftrag = () => analysiereStand("synthetische-erste-rss-analyse", ersterRssStand, dokumente => {
          assert.equal(dokumente[0].summary, ersteFassung.content);
          throw Error("Erste RSS-Analyse erreicht");
        });
        await assert.rejects(leseErstenRssAuftrag, /^Error: Erste RSS-Analyse erreicht$/);
        rohNeu = await storage.persistiereRohdokumenteWarteschlange([original]);
        await assert.rejects(leseErstenRssAuftrag, e =>
          e.message === "nicht-mehr-relevant: amtliche-regierungsfassung" && istEndgueltig(e.message),
        "Die ältere RSS-Fassung mit demselben Publikationsdatum darf die Analyse nicht mehr erreichen");
        await assert.rejects(leseAltauftrag, e =>
          e.message === "nicht-mehr-relevant: amtliche-regierungsfassung" && istEndgueltig(e.message),
        "Der vorgemerkte Altauftrag muss vor Inhaltsabruf und Analyse enden");
        const kabinettsUrl = fund.url.replace("2440910", "2440911");
        const kabinett = await storage.persistiereRohdokumenteWarteschlange([
          { ...fund, url: kabinettsUrl, sourceId: "general-bundeskabinett" }
        ]);
        assert.equal(kabinett.ok, true);
        assert.equal((await storage.persistiereRohdokumenteWarteschlange([{ ...original, url: kabinettsUrl }])).ok, true);
        const [kabinettRoh] = await storage.getRawDocumentsByIds(kabinett.bestaetigteIds);
        assert.equal(kabinettRoh.source_id, original.sourceId, "Andere Suchwege behalten die generische Fortschreibung");
      } finally {
        if (vorherKern === undefined) delete process.env.HELMUT_SCALABLE_PIPELINE;
        else process.env.HELMUT_SCALABLE_PIPELINE = vorherKern;
      }
      assert.equal(rohAlt.ok && rohNeu.ok, true, JSON.stringify({ rohAlt, rohNeu }));
      const [version] = rohNeu.quellenversionen;
      assert.equal(rohAlt.quellenversionen.length, 1);
      assert.equal(rohNeu.quellenversionen.length, 1);
      assert.equal(version.id, rohAlt.quellenversionen[0].id);
      assert.notEqual(version.stand, rohAlt.quellenversionen[0].stand);
      const ko = { id: "ko-breg-erstbindung-rss", vorgang_id: "breg-erstbindung-rss",
        ko_version: 1, source_document_count: 1, headline: original.title };
      psql(`insert into public.helmut_verstehen_reservierungen(vorgang_id,besitzer,fencing,lease_bis,zustand)
        values (${literal(ko.vorgang_id)},'lokal',3,now()+interval '1 hour','modell-laeuft');`);
      const analyse = await analysiereStand("synthetische-rss-analyse", version, async dokumente => {
          assert.equal(dokumente.length, 1);
          assert.equal(dokumente[0].summary, original.content);
          const gespeichert = await storage.verstehenSpeichere({
            vorgangId: ko.vorgang_id, besitzer: "lokal", fencing: 3, ko, ergebnisHash: "a".repeat(64),
            ...(dokumente[0].bregOriginalNachSuchfund ? { dokumente } : {})
          });
          assert.equal(gespeichert.gespeichert, true, JSON.stringify(gespeichert));
          return { processed: 1, counts: { saved: 1 }, results: [{ status: "saved", promptDokumentIds: [version.id] }] };
      });
      assert.equal(analyse.ok, true, JSON.stringify(analyse));
      assert.equal(casStand({ vorgang: ko.vorgang_id }), "1|Synthetische Arbeitsvermittlung|fertig");
      const originalArchiv = `main-rohstand-${version.id.slice(3)}-${version.stand}`;
      assert.equal(psql(`select f.raw_source_version_id from public.helmut_ko_quellenfassungen f
        join public.helmut_ko_quellenmanifeste m using (knowledge_object_id,ko_version)
        where f.knowledge_object_id=${literal(ko.id)} and f.raw_document_id=${literal(version.id)} and m.vollstaendig;`),
      originalArchiv, "Eine erledigte Regierungsanalyse braucht die exakte atomare Fassungsverknüpfung");
      assert.deepEqual((await storage.getRawDocumentsByIds([version.id])).map(d => [d.source_id, d.summary]),
        [[fund.sourceId, null]]);
      const altArchiv = `main-rohstand-${version.id.slice(3)}-${rohAlt.quellenversionen[0].stand}`;
      const erstesRssArchiv = `main-rohstand-${version.id.slice(3)}-${rohErste.quellenversionen[0].stand}`;
      assert.equal(psql(`select count(*) from public.helmut_store where id in
        (${literal(altArchiv)},${literal(erstesRssArchiv)},${literal(originalArchiv)});`), "3");
      assert.equal((await lesen({ vorgang: ko.vorgang_id, vorher: { id: version.id } })).summary, original.content);

      assert.equal((await speichern(korrekt, {}, jwt("authenticated"))).ok, false);
      const einzeln = await rest("/rpc/helmut_ko_quellen_verknuepfe", { method: "POST",
        body: JSON.stringify({ p_links: [korrekt.link], p_versionen: { [korrekt.ko]: 1 } }) });
      assert.equal(einzeln.value, 1);
      assert.equal((await lesen(korrekt)).title, korrekt.vorher.title);
      for (const fall of [fremd, ungueltig, keinText]) {
        assert.match((await speichern(fall)).value.message, /breg-quellenfassung-original-nicht-bestaetigt/);
        assert.equal(casStand(fall), "1|Altstand|modell-laeuft");
        assert.equal((await lesen(fall)).title, fall.vorher.title);
      }
      assert.match((await speichern(korrekt, { raw_source_version_sha256: "b".repeat(64) })).value.message, /archiv-abweichend/);
      assert.equal(casStand(korrekt), "1|Altstand|modell-laeuft");
      assert.equal((await lesen(korrekt)).title, korrekt.vorher.title);
      assert.equal((await speichern(korrekt)).value, "gespeichert");
      assert.equal(casStand(korrekt), "2|Neufassung|fertig");
      assert.equal((await speichern(korrekt)).value, "zustand-fertig");
      const quelle = await lesen(korrekt);
      assert.equal(quelle.title, korrekt.nachher.title);
      assert.equal(quelle.summary, korrekt.nachher.summary);
      assert.equal(Date.parse(quelle.published_at), Date.parse(korrekt.nachher.published_at));
      assert.equal((await storage.listKoDocuments(korrekt.ko)).find(d => d.id === zweiteQuelle.id)?.title, zweiteQuelle.title);
      assert.equal((await storage.listKoDocuments(korrekt.ko)).find(d => d.id === dritteQuelle.id)?.title, dritteQuelle.title);
      assert.equal((await storage.getRawDocumentsByIds([korrekt.vorher.id]))[0].title, korrekt.vorher.title);

      psql(`update public.helmut_verstehen_reservierungen set besitzer='lokal', fencing=4,
        lease_bis=now()+interval '1 hour', zustand='modell-laeuft' where vorgang_id=${literal(korrekt.vorgang)};`);
      const falsch = await speichern(korrekt, { breg_originalauszug_sha256: "b".repeat(64) }, token, 3);
      assert.match(falsch.value.message, /breg-quellenfassung-original-nicht-bestaetigt/);
      assert.equal(casStand(korrekt), "2|Neufassung|modell-laeuft");
      assert.equal((await lesen(korrekt)).title, korrekt.nachher.title);
      assert.equal((await speichern(korrekt, {}, token, 3)).value, "gespeichert");
      assert.equal(casStand(korrekt), "3|Neufassung|fertig");

      psql(fs.readFileSync("supabase/migrations/rollback_20261211110000_ko_breg_originalfassung.sql", "utf8"));
      assert.equal(funktionsstand(), vorherigeFunktion);
      assert.equal((await lesen(korrekt)).title, korrekt.nachher.title);
      assert.equal((await speichern(korrekt)).ok, false);
      assert.equal(rights(), oldRights);
    });
    await test("Amtliche-Direktfassung: eindeutiger Altvorgang, archivierter Originalbeleg, CAS und Leser", async () => {
      casFixture();
      const names = "20261220110500_ko_amtliche_direktfassung.sql";
      const apply = name => psql(fs.readFileSync("supabase/migrations/" + name, "utf8"));
      apply("20261211110000_ko_breg_originalfassung.sql");
      apply("20261218145100_verstehen_neue_artikelfassung.sql");
      const hilfe = "public.helmut_ko_quellen_verknuepfe(jsonb,jsonb,jsonb)";
      const funktionsstand = () => psql(`select oid,proacl,prosecdef,md5(pg_get_functiondef(oid))
        from pg_proc where oid='${hilfe}'::regprocedure;`);
      const vorher = funktionsstand();
      apply(names);
      const zeit = tage => psql(`select to_char((now() at time zone 'UTC') - interval '${tage} days','YYYY-MM-DD"T"HH24:MI:SS"Z"');`);
      const url = "https://www.bundesregierung.de/breg-de/aktuelles/synthetische-direktfassung-2450999";
      const rohId = "rd-" + crypto.createHash("sha256").update(url.replace("www.", "")).digest("hex");
      const doc = { ...old, id: rohId, url, canonical_url: url.replace("www.", ""), link_type: "direct",
        title: "Synthetische Reform der Berufsausbildung",
        summary: "Die Bundesregierung hat ein Programm für die bessere Berufsausbildung im Kabinett verabschiedet.",
        source_id: "bundesregierung", source_name: "Bundesregierung", published_at: zeit(43),
        retrieved_at: zeit(42), raw: { retrievalPathId: "rp-bundesregierung" } };
      const neu = { ...doc, published_at: zeit(1), retrieved_at: zeit(1) };
      archiveInsert(doc); archiveInsert(neu);
      psql(`insert into public.raw_documents select (jsonb_populate_record(null::public.raw_documents,${json(doc)})).*;
        insert into public.knowledge_objects(id,vorgang_id,source_document_count,headline,understanding_status,status)
          values ('ko-vg-direkt','vg-direkt',1,'Voriger Stand','complete','neu'),
            ('ko-vg-suchfund','vg-suchfund',15,'Suchfund','complete','neu');
        insert into public.ko_document_links(raw_document_id,knowledge_object_id) values
          (${literal(rohId)},'ko-vg-suchfund'),(${literal(rohId)},'ko-vg-direkt');
        insert into public.helmut_verstehen_reservierungen(vorgang_id,besitzer,fencing,lease_bis,zustand)
          values ('vg-direkt','lokal',3,now()+interval '1 hour','modell-laeuft');`);
      const rpc = (name, body, auth = token) => rest("/rpc/" + name,
        { method: "POST", body: JSON.stringify(body) }, auth);
      const suche = "helmut_amtliche_direktfassung_bestand";
      const writer = "helmut_verstehen_speichere_mit_direktfassung";
      for (let i = 0; i < 20; i++) {
        if ((await rpc(suche, { p_roh_id: rohId })).ok) break;
        await pause(100);
      }
      assert.deepEqual(await storage.findeAmtlicheDirektfassung(rohId), { ko_id: "ko-vg-direkt", vorgang_id: "vg-direkt", ko_version: 1 });
      assert.equal((await rpc(suche, { p_roh_id: rohId }, jwt("anon"))).ok, false);
      assert.equal((await rpc(suche, { p_roh_id: rohId }, jwt("authenticated"))).ok, false);
      const text = "Der Bundesrat hat der synthetischen Verordnung zur Berufsausbildung zugestimmt."
        + "\n\nDie ergänzende Finanzierung wird noch im Ausschuss beraten.";
      const abschnitte = require("../lib/helmut/artikel-abschnitte");
      const bundle = abschnitte.segmentiere(text, { maxZeichen: 100 });
      assert.equal(bundle.count, 2);
      const H = require("../lib/helmut/quellen-lektuerebeleg");
      const lektuere = (version, q) => ({ version: 2, vorgangId: "vg-direkt", koVersion: version, quellen: [q],
        belegHash: H.hash([2, "vg-direkt", version, [q]]) });
      const abschnittsLektuere = (artikel, i) => {
        const { absaetze, zwischenTexte, abschnitte: _teile, ...gewinnung } = artikel.gewinnung;
        const hashFuerAbschnitt = n => {
          const piece = abschnitte.waehle(bundle, n);
          const prompt = { ...artikel, text: piece.text, textHash: piece.textHash, gewinnung: { ...gewinnung, abschnitt: piece } };
          return H.hash([prompt, piece]);
        };
        return { dokumentId: rohId, hashVersion: 2, quellenHash: H.hash(rohId),
          textstandHash: hashFuerAbschnitt(i), abschnitt: { index: i, count: bundle.count, bundleHash: bundle.bundleHash },
          geleseneAbschnitte: Array.from({ length: i + 1 }, (_, n) => hashFuerAbschnitt(n)) };
      };
      const hash = value => crypto.createHash("sha256").update(value).digest("hex");
      const quellenHash = require("../lib/helmut/artikelkontext").quellenstandHash(neu);
      const textHash = hash(text);
      const cacheKey = hash(JSON.stringify(["artikelkontext-einstieg-v2", rohId, quellenHash]));
      const save = {
        p_vorgang_id: "vg-direkt", p_besitzer: "lokal", p_fencing: 3, p_ergebnis_hash: "e".repeat(64),
        p_ko: { id: "ko-vg-direkt", vorgang_id: "vg-direkt", ko_version: 2, source_document_count: 1,
          headline: "Bestaetigte Neufassung", understanding_status: "complete", classification_confidence: {
            helmut_direktfassung_text_sha256: textHash, helmut_quellen_lektuere: { quellen: [{ dokumentId: rohId }] }
          } },
        p_links: [B.link("ko-vg-direkt", B.bindeArchiv(neu))],
        p_direkt: { alt: B.link("ko-vg-direkt", B.bindeArchiv(doc)), quellen_hash: quellenHash, text_hash: textHash }
      };
      const reserviertesArchiv = link => {
        psql(`update public.helmut_verstehen_reservierungen r
          set artikel_inhalt=public.helmut_verstehen_artikelinhalt(s.data->'dokument'),artikel_archiviert_am=s.updated_at
          from public.helmut_store s where r.vorgang_id='vg-direkt' and s.id=${literal(link.raw_source_version_id)};`);
      };
      reserviertesArchiv(save.p_links[0]);
      const stand = () => psql(`select k.ko_version,r.zustand,(select count(*) from public.helmut_ko_quellenfassungen
        where knowledge_object_id=k.id) from public.knowledge_objects k join public.helmut_verstehen_reservierungen r
        using(vorgang_id) where k.id='ko-vg-direkt';`);
      assert.equal((await rpc(writer, save, jwt("authenticated"))).ok, false);
      assert.match((await rpc(writer, save)).value.message, /originalbeleg-fehlt/);
      assert.equal(stand(), "1|modell-laeuft|0");
      const huelle = schluessel => ({ version: 1, schluessel, versuchId: "20d8d45c-de3e-45c6-8039-ca31520de24e",
        reserviertAm: "2026-01-03T08:00:00.000Z", abgeschlossenAm: "2026-01-03T08:00:01.000Z" });
      const cache = { ...huelle(cacheKey), zustand: "belegt", beleg: { version: 2, herkunft: "strukturierter-originalartikel",
        dokumentId: rohId, artikelUrl: url, artikelTitel: neu.title, quellenHash, text, textHash,
        gewinnung: { verfahren: "artikelabschnitte-v4", datumsFeld: "datetime",
          originalDatum: doc.published_at, artikelTextHash: textHash, abschnitte: bundle } } };
      const cacheId = "main-artikelkontext-" + cacheKey;
      psql(`insert into public.helmut_store(id,data) values (${literal(cacheId)},${json(cache)});`);
      assert.match((await rpc(writer, save)).value.message, /originalbeleg-fehlt/);
      cache.beleg.gewinnung.originalDatum = neu.published_at;
      save.p_ko.classification_confidence.helmut_quellen_lektuere = lektuere(2, abschnittsLektuere(cache.beleg, 0));
      psql(`update public.helmut_store set data=${json(cache)} where id=${literal(cacheId)};
        update public.knowledge_objects set source_document_count=1 where id='ko-vg-suchfund';`);
      await assert.rejects(storage.findeAmtlicheDirektfassung(rohId), /mehrdeutig/);
      assert.match((await rpc(writer, save)).value.message, /bestand-veraltet/);
      psql("update public.knowledge_objects set source_document_count=15 where id='ko-vg-suchfund';");
      psql("update public.knowledge_objects set status='ausgeschlossen' where id='ko-vg-direkt';");
      assert.equal(await storage.findeAmtlicheDirektfassung(rohId), null);
      assert.match((await rpc(writer, save)).value.message, /bestand-veraltet/);
      assert.equal(stand(), "1|modell-laeuft|0");
      psql("update public.knowledge_objects set status='neu' where id='ko-vg-direkt';");
      const stale = { ...save, p_fencing: 2 };
      assert.equal((await rpc(writer, stale)).value, "fencing-veraltet");
      const wrong = { ...save, p_links: [{ ...save.p_links[0], raw_source_version_sha256: "f".repeat(64) }] };
      assert.match((await rpc(writer, wrong)).value.message, /archiv-abweichend/);
      assert.equal(stand(), "1|modell-laeuft|0");
      reserviertesArchiv(save.p_direkt.alt);
      assert.match((await rpc(writer, save)).value.message, /reservierungsarchiv/);
      reserviertesArchiv(save.p_links[0]);
      const unbewiesen = structuredClone(save);
      unbewiesen.p_ko.classification_confidence.helmut_quellen_lektuere = { quellen: [{ dokumentId: rohId }] };
      assert.match((await rpc(writer, unbewiesen)).value.message, /lektuere-fehlt/);
      const gleichzeitig = await Promise.all([rpc(writer, save), rpc(writer, save)]);
      assert.deepEqual(gleichzeitig.map(r => r.value).sort(), ["gespeichert", "zustand-fertig"]);
      assert.equal(stand(), "2|fertig|2");
      psql(`update public.helmut_verstehen_reservierungen set besitzer='lokal', fencing=4,
        lease_bis=now()+interval '1 hour', zustand='modell-laeuft' where vorgang_id='vg-direkt';`);
      const folge = structuredClone(save);
      folge.p_fencing = 4;
      folge.p_ko.ko_version = 3;
      folge.p_direkt.alt = folge.p_links[0];
      const zweiter = abschnittsLektuere(cache.beleg, 1);
      const falsch = { ...zweiter, textstandHash: "e".repeat(64),
        geleseneAbschnitte: [zweiter.geleseneAbschnitte[0], "e".repeat(64)] };
      folge.p_ko.classification_confidence.helmut_quellen_lektuere = lektuere(3, falsch);
      assert.match((await rpc(writer, folge)).value.message, /lesetext/);
      assert.equal(stand(), "2|modell-laeuft|2");
      folge.p_ko.classification_confidence.helmut_quellen_lektuere = lektuere(3, zweiter);
      assert.equal((await rpc(writer, folge)).value, "gespeichert");
      assert.equal(stand(), "3|fertig|3");
      const feed = { ...neu, published_at: zeit(0.5), retrieved_at: zeit(0.5),
        summary: "Die Abgeordneten genehmigten zusätzliche Ausbildungsmittel. Der Bundesrat hat dem neuen Finanzierungskonzept zugestimmt." };
      assert.equal(require("../lib/helmut/quellenstand-bindung").amtlicherNeuerFeedtext(feed, neu), true);
      archiveInsert(feed);
      const feedQuellenHash = require("../lib/helmut/artikelkontext").quellenstandHash(feed);
      const feedTextHash = hash(feed.summary);
      const feedKey = hash(JSON.stringify(["artikelkontext-einstieg-v2", rohId, feedQuellenHash]));
      const feedCacheId = "main-artikelkontext-" + feedKey;
      psql(`update public.helmut_verstehen_reservierungen set besitzer='lokal', fencing=5,
        lease_bis=now()+interval '1 hour', zustand='modell-laeuft' where vorgang_id='vg-direkt';`);
      const feedSave = structuredClone(save);
      feedSave.p_fencing = 5;
      feedSave.p_ko.ko_version = 4;
      feedSave.p_ko.classification_confidence.helmut_direktfassung_text_sha256 = feedTextHash;
      feedSave.p_links = [B.link("ko-vg-direkt", B.bindeArchiv(feed))];
      feedSave.p_direkt = { alt: save.p_links[0], quellen_hash: feedQuellenHash, text_hash: feedTextHash, feed: true };
      feedSave.p_ko.classification_confidence.helmut_quellen_lektuere = lektuere(4, {
        dokumentId: rohId, hashVersion: 2, quellenHash: H.hash(rohId), textstandHash: H.hash(null)
      });
      reserviertesArchiv(feedSave.p_links[0]);
      psql(`insert into public.helmut_store(id,data) values (${literal(feedCacheId)},'{"zustand":"luecke","reason":"artikeldatum-abweichend"}');`);
      assert.match((await rpc(writer, feedSave)).value.message, /feedbeleg-fehlt/);
      assert.equal(stand(), "3|modell-laeuft|3");
      psql(`update public.helmut_store set data='{"zustand":"luecke","reason":"amtliche-originalseite-ohne-datum"}'
        where id=${literal(feedCacheId)};`);
      assert.match((await rpc(writer, feedSave)).value.message, /feedbeleg-fehlt/);
      const negative = { ...huelle(feedKey), zustand: "luecke", reason: "amtliche-originalseite-ohne-datum" };
      psql(`update public.helmut_store set data=${json(negative)} where id=${literal(feedCacheId)};`);
      const falscheProjektion = { ...feedSave, p_direkt: { ...feedSave.p_direkt, quellen_hash: quellenHash } };
      assert.match((await rpc(writer, falscheProjektion)).value.message, /quellprojektion/);
      assert.equal((await rpc(writer, feedSave)).value, "gespeichert");
      assert.equal(stand(), "4|fertig|4");
      const leseDatum = async () => {
        const kunden = await storage.getPruefSourcesByVorgaenge([{ vorgang_id: "vg-direkt" }]);
        assert.equal(kunden["vg-direkt"].length, 1);
        assert.deepEqual(kunden["vg-direkt"], await storage.getSourcesForVorgang("vg-direkt"));
        assert.equal(Date.parse(kunden["vg-direkt"][0].published_at), Date.parse(feed.published_at));
        const ko = feedSave.p_ko;
        const quellen = kunden["vg-direkt"];
        const briefing = require("../lib/helmut/briefingContract").buildSources(ko, quellen);
        const lage = await storage.listAktuelleLageQuellen([ko.id], new Date());
        const decision = { knowledge_object_id: ko.id, score: 80 };
        const radar = require("../lib/helmut/radarState").buildCurrentRadarState({
          profile: { id: "lokales-fiktives-mandat" }, decisions: [decision, decision], kosById: { [ko.id]: ko },
          sourcesByVorgang: kunden, now: new Date(feed.published_at)
        });
        assert.equal(briefing.length, 1);
        assert.equal(Date.parse(briefing[0].publishedAt), Date.parse(feed.published_at));
        assert.equal(lage.length, 1);
        assert.equal(lage[0].raw_documents.id, rohId);
        assert.equal(Date.parse(lage[0].raw_documents.published_at), Date.parse(feed.published_at));
        assert.equal(radar.articles.length, 1);
        assert.equal(Date.parse(radar.articles[0].publishedAt), Date.parse(feed.published_at));
        assert.equal(Date.parse((await storage.listKoDocuments("ko-vg-direkt"))[0].published_at), Date.parse(feed.published_at));
        assert.equal(Date.parse((await storage.listKoDocuments("ko-vg-suchfund"))[0].published_at), Date.parse(doc.published_at));
        assert.equal(Date.parse((await storage.getRawDocumentsByIds([rohId]))[0].published_at), Date.parse(doc.published_at));
      };
      await leseDatum();
      apply("rollback_" + names);
      assert.equal(funktionsstand(), vorher);
      assert.equal(stand(), "4|fertig|4");
      assert.equal(rights(), oldRights);
      await leseDatum();
      apply("rollback_20261218145100_verstehen_neue_artikelfassung.sql");
      apply("rollback_20261211110000_ko_breg_originalfassung.sql");
    });
    await test("Verstehens-CAS: nur belegte Neufassung nach Ablehnung; unklarer Aufruf bleibt gesperrt", async () => {
      const migration = "20261218145100_verstehen_neue_artikelfassung.sql";
      const ladeMigration = name => fs.readFileSync(`supabase/migrations/${name}`, "utf8");
      const archiv = d => {
        const l = B.link(null, B.bindeArchiv(d));
        return { roh_id: l.raw_document_id, archiv_id: l.raw_source_version_id,
          archiv_sha256: l.raw_source_version_sha256 };
      };
      const alt = archiv(old), neu = archiv(current);
      const gleicherAuszug = { ...old, published_at: current.published_at };
      archiveInsert(gleicherAuszug);
      psql(`update public.helmut_store set updated_at=now()-interval '2 hours' where id=${literal(alt.archiv_id)};`);
      const eingabe = n => crypto.createHash("sha256").update(`eingabe-${n}`).digest("hex");
      const v = (vorgangId, n, besitzer, artikelfassung) => storage.verstehenReserviere({
        vorgangId, eingabeHash: eingabe(n), besitzer, artikelfassung });
      const inhalt = (vorgangId, n, besitzer, a = neu) => v(vorgangId, n, besitzer, { ...a, neufassung_erforderlich: true });
      const erwartet = (r, erlaubt, grund) => assert.deepEqual([r.verfuegbar, r.erlaubt, r.grund], [true, erlaubt, grund]);
      const altSperre = (vorgangId, grund, ja = true) => psql(`insert into public.helmut_verstehen_reservierungen
        (vorgang_id, eingabe_hash, zustand, letzter_grund, fencing, ki_aufrufe, updated_at)
        values (${literal(vorgangId)}, ${literal(eingabe(1))}, 'unbekannt', ${literal(grund)}, 1, ${ja ? 1 : 0}, now()-interval '1 hour');`);
      const fremdRoh = { ...old, id: "rd-" + "f".repeat(64) };
      archiveInsert(fremdRoh);
      psql(`insert into public.raw_documents select (jsonb_populate_record(null::public.raw_documents,${json(fremdRoh)})).*;
        insert into public.knowledge_objects(id,vorgang_id) values
          ('ko-verworfen-altlink','vg-verworfen'),('ko-ohne-vorgaenger','vg-ohne-vorgaenger');
        insert into public.ko_document_links(knowledge_object_id,raw_document_id,created_at) values
          ('ko-verworfen-altlink',${literal(old.id)},now()-interval '2 hours'),
          ('ko-ohne-vorgaenger',${literal(fremdRoh.id)},now()-interval '2 hours');`);
      altSperre("vg-verworfen", "validierung-fehlgeschlagen");
      altSperre("vg-ohne-vorgaenger", "validierung-fehlgeschlagen");
      altSperre("vg-ohne-altlink", "validierung-fehlgeschlagen");
      altSperre("vg-unklar", "zeitueberschreitung");
      altSperre("vg-ohne-start", "validierung-fehlgeschlagen", false);

      erwartet(await v("vg-verworfen", 2, "jetzt"), false, "ausgang-unbekannt");
      psql(ladeMigration(migration));
      await pause(250);
      const signatur = "public.helmut_verstehen_reserviere(text,text,text,bigint,jsonb)";
      assert.equal(psql(`select has_function_privilege('authenticated','${signatur}','execute');`), "f");
      erwartet(await inhalt("vg-unklar", 2, "jetzt"), false, "ausgang-unbekannt");
      erwartet(await inhalt("vg-ohne-start", 2, "jetzt"), false, "ausgang-unbekannt");
      erwartet(await inhalt("vg-ohne-sperrbeleg", 2, "jetzt"), false, "neufassung-nicht-freigegeben");
      erwartet(await inhalt("vg-verworfen", 1, "jetzt"), false, "antwort-verworfen");
      erwartet(await inhalt("vg-verworfen", 2, "jetzt", alt), false, "antwort-verworfen");
      erwartet(await inhalt("vg-verworfen", 2, "jetzt", archiv(gleicherAuszug)), false, "antwort-verworfen");
      erwartet(await inhalt("vg-verworfen", 2, "jetzt", archiv(fremdRoh)), false, "antwort-verworfen");
      erwartet(await inhalt("vg-ohne-vorgaenger", 2, "jetzt", archiv(fremdRoh)), false, "antwort-verworfen");
      erwartet(await inhalt("vg-ohne-altlink", 2, "jetzt"), false, "antwort-verworfen");

      const ersteFassung = await v("vg-gebundene-ablehnung", 1, "erstverstehen", alt);
      erwartet(ersteFassung, true, "uebernommen");
      const ersteLease = { vorgangId: "vg-gebundene-ablehnung", besitzer: "erstverstehen", fencing: ersteFassung.fencing };
      assert.equal((await storage.verstehenModellstart(ersteLease)).ok, true);
      assert.equal((await storage.verstehenAusgangUnbekannt({ ...ersteLease, grund: "validierung-fehlgeschlagen" })).blockiert, true);
      erwartet(await inhalt("vg-gebundene-ablehnung", 2, "jetzt", archiv(fremdRoh)), false, "antwort-verworfen");
      erwartet(await inhalt("vg-gebundene-ablehnung", 2, "jetzt"), true, "uebernommen");
      assert.equal((await inhalt("vg-verworfen", 2, "jetzt", { ...neu, archiv_sha256: "b".repeat(64) })).erlaubt, false);

      const naechste = await Promise.all([inhalt("vg-verworfen", 2, "w1"), inhalt("vg-verworfen", 2, "w2")]);
      assert.equal(naechste.filter(r => r.erlaubt).length, 1);
      const index = naechste.findIndex(r => r.erlaubt);
      erwartet(naechste[index], true, "uebernommen");
      assert.equal(naechste[index].fencing, 2);
      assert.equal((await storage.verstehenModellstart({ vorgangId: "vg-verworfen", besitzer: "alt", fencing: 1 })).ok, false);
      const lease = { vorgangId: "vg-verworfen", besitzer: index === 0 ? "w1" : "w2", fencing: 2 };
      assert.equal((await storage.verstehenModellstart(lease)).ok, true);
      assert.equal((await storage.verstehenModellstart(lease)).ok, false);
      assert.equal((await storage.verstehenSchreibrecht({ ...lease, fencing: 1 })).ok, false);
      assert.equal((await storage.verstehenAbschluss({ ...lease, ergebnisHash: "geprueft" })).ok, true);
      erwartet(await inhalt("vg-verworfen", 2, "jetzt"), false, "bereits-fertig");
      erwartet(await v("vg-verworfen", 1, "jetzt"), false, "antwort-verworfen");
      assert.equal(psql("select ki_aufrufe from public.helmut_verstehen_reservierungen where vorgang_id='vg-unklar';"), "1");
      assert.equal(psql("select ki_aufrufe from public.helmut_verstehen_reservierungen where vorgang_id='vg-verworfen';"), "2");

      const fassungC = { ...current, title: "Synthetische Folgefassung", summary: "Geänderter belegter Artikelinhalt." };
      const abrufvarianteC = { ...fassungC, published_at: "2026-11-26T08:30:00.000Z" };
      const archivC = archiv(fassungC);
      archiveInsert(fassungC);
      psql(`update public.helmut_store set updated_at=now()-interval '30 minutes' where id=${literal(archivC.archiv_id)};
        insert into public.knowledge_objects(id,vorgang_id) values ('ko-rollback-artikel','vg-rollback-artikel');
        insert into public.ko_document_links(knowledge_object_id,raw_document_id,created_at)
          values ('ko-rollback-artikel',${literal(old.id)},now()-interval '2 hours');`);
      const vorRollback = await v("vg-rollback-artikel", 1, "gebunden", alt);
      erwartet(vorRollback, true, "uebernommen");
      const gebundeneLease = { vorgangId: "vg-rollback-artikel", besitzer: "gebunden", fencing: vorRollback.fencing };
      assert.equal((await storage.verstehenModellstart(gebundeneLease)).ok, true);
      assert.equal((await storage.verstehenAbschluss({ ...gebundeneLease, ergebnisHash: "geprueft" })).ok, true);

      psql(ladeMigration(`rollback_${migration}`));
      await pause(250);
      erwartet(await v("vg-verworfen", 1, "jetzt"), false, "ausgang-unbekannt");
      erwartet(await v("vg-unklar", 2, "jetzt"), false, "ausgang-unbekannt");
      const imRollback = await v("vg-rollback-artikel", 2, "altlauf");
      erwartet(imRollback, true, "uebernommen");
      const alteLease = { vorgangId: "vg-rollback-artikel", besitzer: "altlauf", fencing: imRollback.fencing };
      assert.equal((await storage.verstehenModellstart(alteLease)).ok, true);
      assert.equal((await storage.verstehenAusgangUnbekannt({ ...alteLease, grund: "validierung-fehlgeschlagen" })).blockiert, true);

      psql(ladeMigration(migration));
      await pause(250);
      erwartet(await v("vg-verworfen", 1, "jetzt"), false, "antwort-verworfen");
      const archivVariante = archiv(abrufvarianteC);
      archiveInsert(abrufvarianteC);
      psql(`update public.helmut_store set updated_at=now()+interval '1 second' where id=${literal(archivVariante.archiv_id)};`);
      erwartet(await inhalt("vg-rollback-artikel", 3, "jetzt", archivVariante), false, "antwort-verworfen");
      assert.equal(psql("select ki_aufrufe from public.helmut_verstehen_reservierungen where vorgang_id='vg-rollback-artikel';"), "2");
    });
    await test("Schema-Rollback ohne gesetzte Pointer entfernt nur neue Schnittstellen und bewahrt Altbestand", async () => {
      psql("delete from public.helmut_ko_quellenfassungen;");
      const count = psql("select count(*) from public.ko_document_links;"); psql(rollback);
      assert.equal(psql("select count(*) from public.ko_document_links;"),count);
      assert.equal(psql("select to_regclass('public.helmut_ko_quellen') is null;"),"t");
    });
    console.log(`ERGEBNIS ${passed}/${passed} Quellenfassungsgruppen, keine Provider-/Productionaufrufe`);
  } finally {
    if (gateway) await gateway.stoppe();
    if (api && api.exitCode===null) { const done=once(api,"exit"); api.kill("SIGTERM"); await done; }
    if (created) psql(`drop database ${db} with (force);`,"postgres");
  }
}
main().catch(error=>{ console.error(error.stack); process.exitCode=1; });
