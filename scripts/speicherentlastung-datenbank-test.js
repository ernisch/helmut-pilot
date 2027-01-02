"use strict";

// Echte Migrationspaare, ein synthetischer Datenbestand und die normalen REST-Aufrufer.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: warte } = require("node:timers/promises");
const { starteDatenbankTor } = require("./fixtures/z3-plattform");

const datum = "2026-01-03T07:00:00.000Z";
const neuerZeitpunkt = "2026-01-03T07:15:00.000Z";
const tag = "2026-01-03";
const hash = "a".repeat(64);
const lit = value => "'" + String(value).replace(/'/g, "''") + "'";
const json = value => lit(JSON.stringify(value)) + "::jsonb";
const migration = name => fs.readFileSync("supabase/migrations/" + name + ".sql", "utf8");

async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  assert.equal(process.env.HELMUT_TEST_PG_HOST, "127.0.0.1");
  const port = process.env.HELMUT_TEST_PG_PORT;
  const user = process.env.HELMUT_TEST_PG_USER || "postgres";
  const passwort = process.env.PGPASSWORD || "helmut";
  assert.match(port || "", /^\d{1,5}$/);
  assert.match(user, /^[a-z_][a-z0-9_]*$/);
  const db = "helmut_speichertest_" + crypto.randomBytes(8).toString("hex");
  const psql = (sql, name = db) => execFileSync("psql", ["-Xh", "127.0.0.1", "-p", port, "-U", user,
    "-d", name, "-tA", "-v", "ON_ERROR_STOP=1"], {
    input: sql, encoding: "utf8", timeout: 20000,
    env: { PATH: process.env.PATH, LANG: "C.UTF-8", PGPASSWORD: passwort, PGCONNECT_TIMEOUT: "3",
      PGOPTIONS: "-c statement_timeout=15000 -c lock_timeout=3000 -c work_mem=5MB" },
    stdio: ["pipe", "pipe", "pipe"]
  }).trim();
  assert.equal(Number(psql("show server_version;", "postgres").split(".")[0]), 17);
  let api, tor, angelegt = false;
  const name = "20261214235500_speicherentlastung";
  const leseseite = "20261216192600_quellenleseseite";
  const fehltexte = "20270102150000_job_metrics_fehltexte";
  try {
    psql(`create database ${db}`, "postgres");
    angelegt = true;
    psql(`
      create table public.briefings(id text primary key, user_id text, slot text, generated_at timestamptz,
        payload jsonb not null, created_at timestamptz not null default now());
      create index briefings_user_slot_idx on public.briefings(user_id, slot);
      create table public.helmut_store(id text primary key, data jsonb not null);
      create table public.helmut_jobs (
        id uuid primary key default gen_random_uuid(), job_type text not null, status text not null, tenant_id text,
        idempotency_key text, freshness_window text, priority smallint,
        due_at timestamptz not null, first_due_at timestamptz not null, created_at timestamptz not null,
        lease_expires_at timestamptz, first_claimed_at timestamptz, finished_at timestamptz,
        attempts integer not null, max_attempts integer not null, last_error text, payload jsonb not null default '{}');
      create index helmut_jobs_status_idx on public.helmut_jobs(status,job_type);
      create index helmut_jobs_tenant_idx on public.helmut_jobs(tenant_id) where tenant_id is not null;
      alter table public.briefings enable row level security;
      alter table public.helmut_store enable row level security;
      alter table public.helmut_jobs enable row level security;
      grant select,update on public.briefings to service_role;
      grant select on public.briefings to authenticated;
      create policy fixture_eigenes_briefing on public.briefings to authenticated
        using (user_id = (current_setting('request.jwt.claims', true)::jsonb->>'sub'));
      grant select on public.helmut_store, public.helmut_jobs to service_role;
      alter database ${db} set work_mem = '5MB';
    `);
    const klassendef = migration("20261202140000_ko_abschlussklassen");
    psql(klassendef.slice(klassendef.indexOf("create or replace function public.helmut_abschluss_klasse"),
      klassendef.indexOf("comment on function public.helmut_abschluss_klasse")));
    psql("grant execute on function public.helmut_abschluss_klasse(text) to service_role;");
    psql(migration("20261206213500_metrics_ein_pass"));
    psql(migration("20260713_source_architecture"));
    psql(`grant select on public.retrieval_paths,public.package_paths,public.source_packages to service_role;
      insert into public.publishers(id,name,publisher_type,evidence_role)
        values ('publisher-test','Beispielamt','official','official_primary');
      insert into public.retrieval_paths(id,publisher_id,method)
        values ('pfad-test','publisher-test','structured_download');
      insert into public.source_packages(id,key,name,status) values ('paket-test','test','Testpaket','active');
      insert into public.package_paths(package_id,retrieval_path_id) values ('paket-test','pfad-test');`);
    psql("alter function public.helmut_job_metrics(integer) rename to helmut_job_metrics_vorher;");
    psql(migration(name));
    psql(migration(leseseite));
    const funktionen = "proname in ('helmut_briefing_nachfolger','helmut_dip_juengste_staende','helmut_bt_juengste_terminstaende','helmut_job_metrics')";
    assert.equal(psql(`select count(*)=4 and bool_and(not prosecdef
      and not has_function_privilege('anon',oid,'execute')
      and not has_function_privilege('authenticated',oid,'execute')
      and has_function_privilege('service_role',oid,'execute'))
      from pg_proc where pronamespace='public'::regnamespace and ${funktionen};`), "t");
    assert.equal(psql(`select not has_table_privilege('anon','public.helmut_briefing_kurzzeilen','select')
      and not has_table_privilege('authenticated','public.helmut_briefing_kurzzeilen','select')
      and has_table_privilege('service_role','public.helmut_briefing_kurzzeilen','select')
      and not has_table_privilege('service_role','public.helmut_briefing_kurzzeilen','update')
      and (select reloptions @> array['security_invoker=true'] from pg_class where
        oid='public.helmut_briefing_kurzzeilen'::regclass);`), "t");
    console.log("PASS Migration und reine Dienstrollenrechte ohne SECURITY DEFINER");

    const vergleichen = () => assert.equal(psql(`
      select bool_and((select to_jsonb(v) from public.helmut_job_metrics_vorher(f) v)
                     = (select to_jsonb(n) from public.helmut_job_metrics(f) n))
      from unnest(array[null,-5,1,1440,10080]::integer[]) f;`), "t");
    vergleichen();
    psql(`insert into public.helmut_jobs(job_type,status,tenant_id,due_at,first_due_at,created_at,
        lease_expires_at,first_claimed_at,finished_at,attempts,max_attempts,last_error)
      select typ, s, t, now() + due, now() + first_due, now() + created,
        now() + lease, now() + claimed, now() + fin, a, 3, error
      from (values
        ('source_fetch','wartend','alpha','-3 days'::interval,'-4 days'::interval,'-3 days'::interval,
         null::interval,null::interval,null::interval,0,null::text),
        ('source_fetch','laeuft','alpha','-5 hours','-30 hours','-5 hours','2 minutes','-15 minutes',null,2,null),
        ('document_understanding','wartend','beta','2 days','-3 days','-3 hours',null,null,null,1,null),
        ('document_understanding','wartend','delta','-2 days','-2 days','-2 days',null,null,null,2,'Zurueckgestellt: titel-only:keine'),
        ('source_fetch','laeuft','beta','-1 hour','-1 hour','-1 hour','-1 minute','-2 minutes',null,2,null),
        ('source_fetch','wartend',null,'-3 hours','-5 days','-3 days',null,null,null,1,null),
        ('source_fetch','erledigt','beta','-1 day','-2 days','-2 days',null,'-4 minutes','-2 minutes',2,null),
        ('source_fetch','erledigt',null,'-5 days','-5 days','-6 days',null,'-5 days','-4 days',1,null),
        ('source_fetch','erledigt',null,'-1 hour','-1 hour','-1 hour',null,null,'-3 minutes',1,null),
        ('source_fetch','fehlgeschlagen','alpha','-1 day','-1 day','-1 day',null,null,'-20 minutes',3,'artikel-abseits:test'),
        ('source_fetch','fehlgeschlagen',null,'-1 day','-1 day','-1 day',null,null,'-20 minutes',3,'nicht-mehr-relevant:test'),
        ('source_fetch','fehlgeschlagen','delta','-1 day','-1 day','-1 day',null,null,'-20 minutes',3,'echt-fehlgeschlagen'),
        ('source_fetch','fehlgeschlagen','delta','-1 day','-1 day','-1 day',null,null,'-20 minutes',1,'noch-versuchbar')
      ) f(typ,s,t,due,first_due,created,lease,claimed,fin,a,error);`);
    vergleichen();
    const fassung = () => psql("select md5(prosrc) from pg_proc where oid='public.helmut_job_metrics(integer)'::regprocedure;");
    const ohneFehltexte = fassung();
    psql(migration(fehltexte));
    assert.notEqual(fassung(), ohneFehltexte);
    vergleichen();
    psql(`update public.helmut_jobs set last_error=null where last_error='echt-fehlgeschlagen';`);
    vergleichen(); // fehlender Fehlertext bleibt ein echter Fehler
    psql(`update public.helmut_jobs set last_error='echt-fehlgeschlagen' where status='fehlgeschlagen' and last_error is null;`);
    console.log("PASS Queue-Kennzahlen unverändert bei Leere, verschiedenen Zeitfenstern, Leases, Wiederholungen und Abschlussklassen");

    const alt = { id: `bf-synthetisch-a-mandatsbriefing-${tag}`, user_id: "synthetisch-a", slot: "mandatsbriefing",
      generated_at: datum, created_at: datum, payload: { inhaltHash: hash, pruefung: { strukturellVollstaendig: false } } };
    const fremd = { ...alt, id: `bf-synthetisch-b-mandatsbriefing-${tag}`, user_id: "synthetisch-b" };
    const morgen = { ...alt, id: `bf-synthetisch-a-morgenlage-${tag}`, slot: "morgenlage" };
    const mitHistorie = { ...alt, payload: { ...alt.payload, vorherigerStand: { payload: { historie: true } } } };
    psql(`insert into public.briefings
      select (jsonb_populate_record(null::public.briefings, v)).* from jsonb_array_elements(${json([mitHistorie, fremd, morgen])}) v;
      insert into public.helmut_store values
        ('main-dipstand-12-1','{"gelesenAm":"2026-01-01","probe":"alt"}'),
        ('main-dipstand-12-2','{"gelesenAm":"2026-01-02","probe":"neuer"}'),
        ('main-dipstand-12-3','{"gelesenAm":"2026-01-02","probe":"gleiches-datum"}'),
        ('main-dipstand-13-1','{"gelesenAm":"2025-01-01","probe":"vorgang13"}'),
        ('main-dipstand-120-1','{"gelesenAm":"2026-02-01"}'),
        ('main-bt-terminstand-1','{"sourceId":"sitzung1","retrievedAt":"2026-01-01"}'),
        ('main-bt-terminstand-2','{"sourceId":"sitzung1","retrievedAt":"2026-01-02"}'),
        ('main-bt-terminstand-3','{"sourceId":"sitzung1","retrievedAt":"2026-01-03"}'),
        ('main-bt-terminstand-4','{"sourceId":"sitzung2","retrievedAt":"2026-01-01"}'),
        ('fremd-bt-terminstand-5','{"sourceId":"sitzung1","retrievedAt":"2099-01-01"}');`);

    const listener = net.createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const apiPort = listener.address().port;
    await new Promise(resolve => listener.close(resolve));
    const secret = crypto.randomBytes(32).toString("hex");
    const jwt = (role, extra = {}) => {
      const encoded = [{ alg: "HS256", typ: "JWT" }, { role, ...extra, exp: Math.floor(Date.now() / 1000) + 600 }]
        .map(x => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".");
      return encoded + "." + crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
    };
    api = spawn(process.env.HELMUT_TEST_POSTGREST_BIN || "/tmp/postgrest", [], { env: {
      PATH: process.env.PATH, PGRST_DB_URI: `postgresql://${user}:${encodeURIComponent(passwort)}@127.0.0.1:${port}/${db}`,
      PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: secret,
      PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: String(apiPort), PGRST_DB_POOL: "2", PGRST_LOG_LEVEL: "crit"
    }, stdio: ["ignore", "ignore", "ignore"] });
    const rest = async (endpoint, role = "service_role", body) => {
      const r = await fetch(`http://127.0.0.1:${apiPort}${endpoint}`, {
        method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: "Bearer " + jwt(role), "Content-Type": "application/json" },
        signal: AbortSignal.timeout(6000), redirect: "error"
      });
      return { status: r.status, data: await r.json() };
    };
    let bereit;
    for (let i = 0; i < 50 && !bereit; i++) {
      try { bereit = (await rest("/briefings?limit=0")).status === 200; }
      catch { /* Nur Bereitschaft des lokalen Dienstes abwarten. */ }
      if (!bereit) await warte(100);
    }
    assert.ok(bereit, "isoliertes PostgREST erreichbar");
    tor = await starteDatenbankTor({ postgrestPort: apiPort });
    process.env.SUPABASE_URL = tor.url;
    process.env.SUPABASE_SERVICE_ROLE_KEY = jwt("service_role");
    process.env.HELMUT_STORAGE_BACKEND = "supabase";
    process.env.HELMUT_V3_STORE = "1";
    const S = require("../lib/helmut/storage");

    const zeilen = await S.getTagespaketZeilen(alt.user_id, tag);
    assert.equal(zeilen.paket?.id, alt.id);
    assert.equal(zeilen.paket?.payload.inhaltHash, hash);
    assert.equal(zeilen.paket?.payload.vorherigerStand, undefined);
    assert.equal(zeilen.paket?.ohneKette, true);
    assert.equal(zeilen.erfolg?.id, morgen.id);
    assert.equal(zeilen.fehler, null);
    assert.equal((await S.getTagespaketZeilen(fremd.user_id, tag)).paket.id, fremd.id);
    const liesEinzelzeile = (userId) => S.getRenderedBriefingV3(userId, alt.slot, tag, { ohneKette: true, strict: true });
    const einzelzeile = await liesEinzelzeile(alt.user_id);
    assert.deepEqual(einzelzeile, zeilen.paket);
    assert.equal(einzelzeile.ohneKette, true);
    assert.deepEqual((await S.getRenderedBriefingV3(alt.user_id, alt.slot, tag, { strict: true })).payload, mitHistorie.payload);
    console.log("PASS Kundenstart liest aktuellen Kopf und Quittungen neben vollständig erhaltener Historie");
    const op03 = require("../lib/helmut/op03-runtime");
    const envAlt = { HELMUT_OP03_LOCAL: process.env.HELMUT_OP03_LOCAL, HELMUT_AUTH_MODE: process.env.HELMUT_AUTH_MODE,
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY };
    try {
      Object.assign(process.env, { HELMUT_OP03_LOCAL: "1", HELMUT_AUTH_MODE: "accounts", SUPABASE_ANON_KEY: jwt("anon") });
      await op03.withRequest(async () => {
        op03.bindRequest({ accessToken: jwt("authenticated", { sub: alt.user_id }), mandates: [alt.user_id] });
        assert.deepEqual(await S.getTagespaketZeilen(alt.user_id, tag), zeilen);
        assert.deepEqual(await S.getTagespaketZeilen(fremd.user_id, tag), { paket:null, erfolg:null, fehler:null });
        assert.deepEqual(await liesEinzelzeile(alt.user_id), einzelzeile);
        assert.equal(await liesEinzelzeile(fremd.user_id), null);
      });
    } finally {
      for (const [k,v] of Object.entries(envAlt)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    console.log("PASS OP-03-Kundenstart behält eingeschränkte Mandatsrechte und nutzt die direkt projizierten Zeilen");

    const lesegrenze = "2026-01-03T00:00:00Z";
    psql(`insert into public.helmut_jobs(id,job_type,status,idempotency_key,first_due_at,due_at,created_at,finished_at,attempts,max_attempts)
      select ('00000000-0000-0000-0000-00000000000'||v.i)::uuid, v.typ,v.zustand,'probe-'||v.i, v.zuerst,v.zuerst,v.zuerst,v.ende,0,3
      from (values (0,'source_fetch','erledigt',timestamptz '2026-01-03',null::timestamptz),
        (1,'source_fetch','erledigt',timestamptz '2025-12-01',timestamptz '2026-01-03'),
        (2,'source_fetch','erledigt',timestamptz '2025-12-01',timestamptz '2025-12-02'),
        (3,'source_fetch','fehlgeschlagen',timestamptz '2025-12-01',timestamptz '2025-12-02'),
        (4,'document_understanding','wartend',timestamptz '2026-01-03',null::timestamptz)
      ) v(i,typ,zustand,zuerst,ende);`);
    const grund = `/rpc/helmut_quellenfaelligkeiten_leseseite?p_ab=${encodeURIComponent(lesegrenze)}&order=id.asc&limit=500`;
    for (const role of ["anon", "authenticated"]) assert.ok((await rest(grund, role)).status >= 400);
    const seite = await rest(grund);
    assert.equal(seite.status, 200);
    assert.deepEqual(seite.data.filter(j => j.idempotency_key?.startsWith("probe-")).map(j => j.idempotency_key),
      ["probe-0", "probe-1", "probe-3"]);
    const folgeseite = await rest(grund + "&p_nach=00000000-0000-0000-0000-000000000001");
    assert.equal(folgeseite.status, 200);
    assert.deepEqual(folgeseite.data.filter(j => j.idempotency_key?.startsWith("probe-")).map(j => j.idempotency_key), ["probe-3"]);
    console.log("PASS Quellenleseseite erhält Zeitgrenzen, Altfehler, Cursor und Dienstrollenbindung");

    const kurz = await S.listRenderedBriefingsV3ForTenants([alt.user_id], [alt.slot, morgen.slot], tag, { ohneKette: true });
    assert.equal(kurz.length, 2);
    const paket = kurz.find(r => r.slot === alt.slot);
    assert.deepEqual(paket.payload, alt.payload);
    assert.equal(paket.ohneKette, true);
    assert.equal(paket.hat_vorgaenger, undefined);
    assert.equal(kurz.find(r => r.slot === morgen.slot).ohneKette, undefined);
    const [ohneHistorie] = await S.listRenderedBriefingsV3ForTenants([fremd.user_id], [fremd.slot], tag, { ohneKette: true });
    assert.deepEqual(ohneHistorie.payload, fremd.payload);
    assert.equal(ohneHistorie.ohneKette, undefined);
    assert.deepEqual((await S.listRenderedBriefingsV3ForTenants([alt.user_id], [alt.slot], tag))[0].payload, mitHistorie.payload);
    const endpoint = "/rpc/helmut_briefing_nachfolger";
    const nachfolger = { ...mitHistorie, generated_at: neuerZeitpunkt,
      payload: { inhaltHash: "b".repeat(64), vorherigerStand: mitHistorie } };
    const body = { id: alt.id, user_id: alt.user_id, expected_at: datum,
      expected_hash: hash, generated_at: neuerZeitpunkt, payload: nachfolger.payload };
    for (const role of ["anon", "authenticated"]) {
      assert.ok((await rest(endpoint, role, body)).status >= 400);
      assert.ok((await rest("/helmut_briefing_kurzzeilen", role)).status >= 400);
    }
    for (const abweichend of [{user_id:fremd.user_id}, {id:morgen.id}, {expected_hash:"c".repeat(64)},
      {expected_at:neuerZeitpunkt}, {generated_at:datum}])
      assert.deepEqual(await rest(endpoint, "service_role", { ...body, ...abweichend }), { status:200, data:[] });
    const versuche = await Promise.allSettled([nachfolger, nachfolger]
      .map(zeile => S.ergaenzeUnvollstaendigesBriefing(mitHistorie, zeile)));
    assert.deepEqual(versuche.find(v => v.status === "fulfilled")?.value, { saved:true, id:alt.id });
    assert.match(versuche.find(v => v.status === "rejected")?.reason?.message || "", /konflikt-oder-unklar/);
    const gespeichert = await S.getRenderedBriefingV3(alt.user_id, alt.slot, tag, { strict:true });
    assert.deepEqual(gespeichert.payload, nachfolger.payload);
    assert.deepEqual((await S.getRenderedBriefingV3(fremd.user_id, fremd.slot, tag, { strict:true })).payload, fremd.payload);
    console.log("PASS Echte PostgREST-Quittung, paralleler CAS, Mandatsgrenze, alte Historie und Rollen");

    const dip = await rest("/rpc/helmut_dip_juengste_staende?p_store_id=main&p_vorgang_ids=%7B12,13,14%7D");
    assert.equal(dip.status,200);
    assert.deepEqual(Object.fromEntries(dip.data.map(r => [r.vorgang_id, r.id])),
      {"12":"main-dipstand-12-3","13":"main-dipstand-13-1"});
    const bt = await rest("/rpc/helmut_bt_juengste_terminstaende?p_store_id=main&p_quellen=%7Bsitzung1,sitzung2%7D");
    assert.equal(bt.status,200);
    assert.deepEqual(Object.fromEntries(bt.data.map(r => [r.source_id+r.rang,r.id])),
      {sitzung11:"main-bt-terminstand-3",sitzung12:"main-bt-terminstand-2",sitzung21:"main-bt-terminstand-4"});
    const katalog = await rest("/retrieval_paths?id=in.(pfad-test)&select=id,package_paths(package_id,source_packages(id,status))");
    assert.deepEqual(katalog, {status:200,data:[{id:"pfad-test",
      package_paths:[{package_id:"paket-test",source_packages:{id:"paket-test",status:"active"}}]}]});
    console.log("PASS Gebündelte GETs behalten je Kennung denselben neuesten Stand und verweigern fremde Präfixe");

    psql(`insert into public.helmut_jobs(job_type,status,tenant_id,due_at,first_due_at,created_at,
        lease_expires_at,first_claimed_at,finished_at,attempts,max_attempts,last_error,payload)
      select 'source_fetch',case when i%29=0 then 'wartend' else 'erledigt' end,
        case when i%3=0 then 'mandat-' || (i%37)::text end, now()-interval '2 days',now()-interval '3 days',now()-interval '3 days',
        null, now()-interval '2 hours',now()-interval '1 hour',1,3,null,jsonb_build_object('probe',repeat('x',480))
      from generate_series(1,40700) i;
      analyze public.helmut_jobs;`);
    const erklaere = funktion => {
      const [explain] = JSON.parse(psql(`explain (analyze,buffers,format json) select * from public.${funktion}(1440);`));
      return { temp:explain.Plan["Temp Written Blocks"] || 0, ms:explain["Execution Time"] };
    };
    const vorher = erklaere("helmut_job_metrics_vorher"), nachher = erklaere("helmut_job_metrics");
    assert.ok(nachher.temp <= vorher.temp, JSON.stringify({vorher,nachher}));
    psql("update public.helmut_jobs set status='fehlgeschlagen' where status='wartend';");
    assert.equal((await rest("/rpc/helmut_job_metrics?p_seit_minuten=1440")).data[0].wartend, 0);
    console.log("PASS Live-Kennzahl nach Commit; lokale SQL-Messung " + JSON.stringify({vorher,nachher}));

    await tor.stoppe(); tor = null;
    const beendet = once(api, "exit"); api.kill(); await beendet; api = null;
    psql(migration("rollback_" + leseseite));
    assert.equal(psql(`select to_regprocedure('public.helmut_quellenfaelligkeiten_leseseite(timestamptz,uuid)') is null
      and to_regclass('public.helmut_jobs_quellenabschluss_lesezeit_idx') is null
      and exists(select from public.helmut_jobs where idempotency_key='probe-3');`), "t");
    psql(migration("rollback_" + fehltexte));
    assert.equal(fassung(), ohneFehltexte);
    psql(migration("rollback_" + name));
    assert.equal(psql(`select to_regclass('public.helmut_briefing_kurzzeilen') is null
      and to_regprocedure('public.helmut_briefing_nachfolger(jsonb)') is null
      and to_regprocedure('public.helmut_dip_juengste_staende(text,text[])') is null
      and to_regprocedure('public.helmut_bt_juengste_terminstaende(text,text[])') is null;`), "t");
    assert.equal(psql(`select payload->>'inhaltHash' from public.briefings where id=${lit(alt.id)};`), "b".repeat(64));
    assert.equal(psql(`select (select to_jsonb(v) from public.helmut_job_metrics_vorher(1440) v)
                            = (select to_jsonb(n) from public.helmut_job_metrics(1440) n);`), "t");
    console.log("PASS Rückweg stellt alte Schnittstellen und Kennzahlen bei erhaltenen Schreibdaten wieder her");
  } finally {
    if (tor) await tor.stoppe();
    if (api && api.exitCode === null) { const ende = once(api, "exit"); api.kill(); await ende; }
    if (angelegt) psql(`drop database ${db} with (force);`, "postgres");
  }
}

main().catch(error => {
  console.error(error.stderr || "", error.stack);
  process.exitCode = 1;
});
