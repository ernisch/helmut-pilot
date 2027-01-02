"use strict";

const assert = require("node:assert/strict");
const { execFile, execFileSync, spawn } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { mitAusfuehrungsnachweis, altpfadVerfuegbar } = require("../lib/helmut/mandatsloeschung");
const { erzeugePlanungsrest } = require("../lib/helmut/quellen-planungsrest");

const bin = process.env.HELMUT_OP01_PG_BIN;
const ci = !bin && process.env.HELMUT_TEST_PG_HOST === "127.0.0.1"
  && process.env.HELMUT_TEST_PG_PORT === "5433" && process.env.HELMUT_TEST_PG_USER === "helmut";
if (!ci && (!bin || !path.isAbsolute(bin))) {
  throw Error("Abnahme benötigt lokale PostgreSQL-Binaries oder die vorhandene isolierte CI-Datenbank.");
}
const repo = path.join(__dirname, "..");
const migration = "20261212144000_mandatsjobs_loeschvollzug.sql";
const testMandat = "synthetisch-loeschen";
const nachbar = "synthetisch-behalten";
const tag = new Date().toISOString().slice(0, 10);
const root = ci ? null : mkdtempSync("/tmp/helmut-loeschtest-");
const cluster = root ? path.join(root, "cluster") : null;
const env = { PATH: process.env.PATH || "/usr/bin:/bin", LC_ALL: "C",
  ...(ci ? { PGPASSWORD: process.env.PGPASSWORD } : {}) };
const db = ci ? "helmut_t_loesch_" + randomUUID().replaceAll("-", "") : "postgres";
let gestartet = false;
let dbErzeugt = false;
let checks = 0;
const quote = v => v == null ? "null" : "'" + String(v).replaceAll("'", "''") + "'";
const json = v => quote(JSON.stringify(v)) + "::jsonb";
const postgresArgs = ["-XqAt", "-h", ci ? "127.0.0.1" : root, "-p", ci ? "5433" : "54632",
  "-U", ci ? "helmut" : "pgtest", "-v", "ON_ERROR_STOP=1"];
const psqlArgs = [...postgresArgs, "-d", db];
const binary = name => ci ? name : path.join(bin, name);
function native(name, args) {
  return execFileSync(binary(name), args, {
    cwd: repo, env, timeout: 35000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}
function sql(text) { return native("psql", [...psqlArgs, "-c", text]); }
function datei(file) { return native("psql", [...psqlArgs, "-f", file]); }
function pruefe(name, fn) {
  fn();
  checks += 1;
  console.log("PASS " + name);
}
function job(tenant, key, payload, typ = "source_fetch") {
  return sql("select id from public.helmut_enqueue_job_mit_outbox(" +
    [quote(typ), quote(key), quote(tag + "T00Z"), json(payload), "now() - interval '1 minute'",
      "80::smallint", "3", quote(tenant), "1"].join(",") + ")");
}
function rpc(name, args) {
  const serialized = Object.entries(args).map(([k, v]) => k + "=>" + quote(v)).join(",");
  const response = sql("select to_jsonb(public." + name + "(" + serialized + "))");
  return [JSON.parse(response)];
}
function barrier(halten = "select pg_advisory_xact_lock(hashtextextended(" + quote(testMandat) + ",16351212));") {
  const child = spawn(binary("psql"), psqlArgs, { cwd: repo, env, stdio: ["pipe", "pipe", "pipe"] });
  const result = new Promise((resolve, reject) => {
    child.once("error", reject);
    let fehler = "";
    child.stderr.on("data", data => { fehler += data; });
    child.once("exit", code => code === 0 ? resolve() : reject(Error(fehler)));
  });
  const bereit = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Zweite Sitzung hat die Sperre nicht bestätigt.")), 3000);
    child.once("exit", () => { clearTimeout(timer); reject(Error("Sperrsitzung endete vor dem Nachweis.")); });
    child.stdout.on("data", data => {
      if (String(data).includes("LOCK_READY")) { clearTimeout(timer); resolve(); }
    });
  });
  child.stdin.write("begin; " + halten + "\n\\echo LOCK_READY\n");
  return { bereit, result, schliessen: () => child.stdin.end("commit;\n") };
}

// Gewöhnliche Arbeit desselben Mandats schließt sich nicht gegenseitig aus. Nur die Löschung schließt alles andere aus.
async function parallelesSchreiben() {
  const mandat = "synthetisch-parallel", m = quote(mandat);
  const paket = id => "insert into public.briefings(id,user_id,slot,generated_at,payload) values (" + quote(id) + "," + m + ",'lage',now(),'{}');";
  const kosten = id => "insert into public.llm_usage(id,politician_id,user_id,estimated_cost) values (" + quote(id) + "," + m + "," + m + ",0);";
  const schreibe = text => native("psql", [...psqlArgs, "-v", "VERBOSITY=verbose", "-c", text]);
  const sperren = "select public.helmut_mandatsloeschung_sperren(" + m + ",'main');";
  const gesperrt = () => sql("select helmut_loeschschutz.gesperrt(" + m + ")");
  const frist = "set lock_timeout='1500ms'; ";
  sql("insert into public.profiles(id,name) values (" + m + ",'Synthetische Person')");
  const auftrag = job(mandat, "test-parallel", { mandatsId: mandat }), lauf = randomUUID();
  const beginnen = "select public.helmut_mandatsarbeit_start(" + [quote(auftrag), "'parallel'", quote(lauf), m, "1"].join(",") + ");";

  let offen = barrier(paket("bf-a"));
  try {
    await offen.bereit;
    pruefe("Während ein Schreibvorgang offen ist, gelingen Schreiben, Einreihen, Claim, Start und Kostenzeile desselben Mandats", () => {
      schreibe(paket("bf-b"));
      job(mandat, "test-parallel-zwei", { mandatsId: mandat });
      assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(auftrag) + ",'parallel',300000)"), "t");
      assert.match(schreibe(frist + beginnen), /begonnen$/);
      schreibe(frist + kosten("kosten-parallel-a"));
    });
  } finally { offen.schliessen(); await offen.result; }
  for (const [name, halten] of [["Arbeitsstart", beginnen.replace(lauf, randomUUID())], ["Kostenzeile", kosten("kosten-parallel-b")]]) {
    offen = barrier(halten);
    try {
      await offen.bereit;
      pruefe("Ein offener Vorgang „" + name + "“ weist keinen Schreibvorgang desselben Mandats ab", () => schreibe(paket("bf-" + name)));
    } finally { offen.schliessen(); await offen.result; }
  }

  // Der Arbeitsstart hat die Sperre schon, sein Nachweis wartet aber länger, als die App zuhört (5 Sekunden).
  offen = barrier("lock table helmut_loeschschutz.ausfuehrungen in share mode;");
  await offen.bereit;
  const nachFrist = randomUUID();
  const spaeterStart = new Promise(fertig => execFile(binary("psql"), [...psqlArgs, "-c", beginnen.replace(lauf, nachFrist)], { cwd: repo, env }, (fehler, aus, err) => fertig(aus + err)));
  await new Promise(weiter => setTimeout(weiter, 4300));
  offen.schliessen(); await offen.result;
  const startmeldung = await spaeterStart;
  pruefe("Wird ein Arbeitsstart erst nach seiner Frist fertig, hinterlässt er keinen Ausführungsnachweis", () => {
    assert.match(startmeldung, /mandatsloeschung-frist/);
    assert.equal(sql("select count(*) from helmut_loeschschutz.ausfuehrungen where ausfuehrung=" + quote(nachFrist)), "0");
  });

  // Die Sperre ist frei, aber ein wartender Auftrag des Mandats ist noch in Arbeit, bis die App nicht mehr zuhört.
  offen = barrier("select 1 from public.helmut_jobs where idempotency_key='test-parallel-zwei' for update;");
  await offen.bereit;
  const spaet = new Promise(fertig => execFile(binary("psql"), [...psqlArgs, "-c", sperren], { cwd: repo, env }, (fehler, aus, err) => fertig(err)));
  await new Promise(weiter => setTimeout(weiter, 7300));
  offen.schliessen(); await offen.result;
  const meldung = await spaet;
  pruefe("Wird die Löschung erst nach der Frist der App fertig, macht sie alles rückgängig", () => {
    assert.match(meldung, /mandatsloeschung-frist/);
    assert.equal(gesperrt(), "f");
  });

  offen = barrier(paket("bf-c"));
  let loeschung;
  try {
    await offen.bereit;
    // Ohne Frist des Aufrufers: Die App hört nach ihrer Frist auf zu warten, die Datenbank muss vorher von selbst aufgeben.
    pruefe("Die Löschung überholt keinen offenen Schreibvorgang. Sie gibt vor der App auf und setzt keine Sperre", () => {
      const beginn = Date.now();
      assert.throws(() => schreibe(sperren), /P0001: mandatsloeschung-frist/);
      assert(Date.now() - beginn < 5000);
      assert.equal(gesperrt(), "f");
    });
    loeschung = barrier(sperren);
    loeschung.bereit.catch(() => {});
    const wartet = () => sql("select count(*) from pg_locks where locktype='advisory' and mode='ExclusiveLock' and not granted and database=(select oid from pg_database where datname=current_database())");
    for (let i = 0; i < 40 && wartet() !== "1"; i++) await new Promise(weiter => setTimeout(weiter, 50));
    pruefe("Wartet eine Löschung, überholt sie kein neuer Schreibvorgang. Andere Mandate schreiben weiter", () => {
      assert.equal(wartet(), "1");
      assert.throws(() => schreibe(paket("bf-d")), /55P03: mandatsloeschung-sperrkonflikt/);
      schreibe("insert into public.helmut_store(id,data) values ('main-p-synthetisch-anderes','{}')");
      assert.equal(gesperrt(), "f");
    });
  } finally { offen.schliessen(); await offen.result; }
  try {
    await loeschung.bereit;
    pruefe("Danach läuft die Löschung an. Bis zu ihrem Ende wird Schreiben abgewiesen", () => {
      assert.throws(() => schreibe(paket("bf-e")), /55P03: mandatsloeschung-sperrkonflikt/);
    });
    pruefe("Ein Arbeitsstart gibt währenddessen vor der App auf und hinterlässt keinen Ausführungsnachweis", () => {
      const spaeter = randomUUID();
      assert.throws(() => schreibe(beginnen.replace(lauf, spaeter)), /P0001: mandatsloeschung-frist/);
      assert.equal(sql("select count(*) from helmut_loeschschutz.ausfuehrungen where ausfuehrung=" + quote(spaeter)), "0");
    });
  } finally { loeschung.schliessen(); await loeschung.result; }
  pruefe("Nach der Löschsperre ist jedes Schreiben und Wiederanlegen endgültig abgewiesen, das vorher Gespeicherte ist sichtbar", () => {
    assert.equal(gesperrt(), "t");
    for (const text of [paket("bf-f"), "update public.profiles set name='Neu' where id=" + m, "insert into public.helmut_store(id,data) values (" + quote("main-p-" + mandat) + ",'{}')"])
      assert.throws(() => schreibe(text), /P0001: mandatsloeschung-gesperrt/);
    assert.throws(() => job(mandat, "test-parallel-drei", {}), /mandatsloeschung-gesperrt/);
    assert.deepEqual(sql("select id from public.briefings where user_id=" + m).split("\n").sort(), ["bf-Arbeitsstart", "bf-Kostenzeile", "bf-a", "bf-b", "bf-c"]);
  });
  sql("delete from helmut_loeschschutz.ausfuehrungen where mandat_hash=helmut_loeschschutz.schluessel(" + m + ")");
  sql("update public.helmut_jobs set status='fehlgeschlagen' where tenant_id=" + m);
  sql("delete from public.briefings where user_id=" + m + "; delete from public.profiles where id=" + m);
  pruefe("Vollzug nach parallelem Schreiben hinterlässt nichts, auch das Profil lässt sich nicht neu anlegen", () => {
    assert.equal(rpc("helmut_mandatsloeschung_vollzug", { p_mandat: mandat, p_store: "main" })[0].status, "vollzogen");
    assert.equal(sql("select count(*) from public.helmut_jobs where tenant_id=" + m), "0");
    assert.throws(() => schreibe("insert into public.profiles(id,name) values (" + m + ",'Neu')"), /P0001: mandatsloeschung-gesperrt/);
  });
  sql("delete from public.llm_usage where id like 'kosten-parallel-%'; delete from public.helmut_store where id='main-p-synthetisch-anderes'");
}

// Am 02.01.2027 dauerte in Production jeder Schreibvorgang an einem Analyseauftrag 1,2 Sekunden: Der Schutz las den ganzen
// Speicher statt einer Zeile, aber erst mit frischer Statistik. Gezählt werden deshalb die Vollscans, nicht die Zeit.
function normalbetriebOhneVollscan() {
  const zeilen = 6000, kennung = n => "encode(sha256(convert_to('d'||(" + n + "),'UTF8')),'hex')";
  const fassung = n => "encode(sha256(convert_to('q'||(" + n + "),'UTF8')),'hex')";
  const versteckt = "synthetisch-verdeckt", leser = versteckt + "-news";
  // Jede 30. Fassung ist persönlich, die Rohzeile dahinter aber amtlich: Nur der Speicher kennt dann das Mandat.
  sql("insert into public.raw_documents(id,source_id,source_type) select 'rd-'||" + kennung("g") + ",'amt','amtlich' from generate_series(1," + zeilen + ") g;" +
    "insert into public.helmut_store(id,data) select 'main-rohstand-'||" + kennung("g") + "||'-'||" + fassung("g") + ",jsonb_build_object('quellenHash'," + fassung("g") +
    ",'dokument',jsonb_build_object('id','rd-'||" + kennung("g") + ",'source_id',case when g%30=0 then " + quote(leser) + " else 'amt' end," +
    "'source_type',case when g%30=0 then 'person' else 'amtlich' end,'text',repeat(" + kennung("g") + ",16))) from generate_series(1," + zeilen + ") g;" +
    "insert into helmut_loeschschutz.entfernte_rohdokumente select 'rd-'||" + kennung("-g") + " from generate_series(1," + zeilen + ") g");
  const payload = n => "(select jsonb_build_object('dokumentIds',jsonb_build_array('rd-'||" + kennung(n) + "),'quellenstaende',jsonb_build_object('rd-'||" +
    kennung(n) + "," + fassung(n) + ")))";
  const einreihen = (key, n) => "select public.helmut_enqueue_job_mit_outbox('document_understanding'," + quote(key) + "," + quote(tag + "T00Z") + "," +
    payload(n) + ",now() - interval '1 minute',80::smallint,3,null,1);";
  for (let n = 1; n <= 8; n++) sql(einreihen("test-scan-" + n, n * 30));
  const ids = sql("select id from public.helmut_jobs where idempotency_key like 'test-scan-%' order by idempotency_key").split("\n");
  const tabellen = ["helmut_store", "raw_documents"].map(name => "'public." + name + "'::regclass")
    .concat("'helmut_loeschschutz.entfernte_rohdokumente'::regclass").join(",");
  const scans = "select 'SCANS='||coalesce(sum(seq_scan),0) from pg_stat_xact_all_tables where relid in (" + tabellen + ");";
  const zaehle = (einstellung, befehle) => {
    const werte = [...sql("begin; " + einstellung + scans + befehle + scans + "rollback").matchAll(/SCANS=(\d+)/g)].map(m => Number(m[1]));
    assert.equal(werte.length, 2);
    return werte[1] - werte[0];
  };
  const arbeit = {
    "Auftrag ändern": "update public.helmut_jobs set status='wartend',last_error=null where id=" + quote(ids[0]) + ";",
    "Einzelclaim und Arbeitsstart": "select * from public.helmut_claim_job_by_id(" + quote(ids[1]) + ",'scan',300000);" +
      "select public.helmut_mandatsarbeit_start(" + quote(ids[1]) + ",'scan'," + quote(randomUUID()) + ",null,1);",
    "Sammelclaim": "select id from public.helmut_claim_tagesarbeit('scan',5,300000,array['document_understanding']);",
    "Einreihen": einreihen("test-scan-neu", 900),
    "Rohfassung und Rohzeile": "insert into public.helmut_store(id,data) values ('main-rohstand-'||" + kennung("0") + "||'-'||" + fassung("0") +
      "," + json({ dokument: { source_type: "person", source_id: leser } }) + ") on conflict (id) do update set data=excluded.data;" +
      "insert into public.raw_documents(id,source_id,source_type) values ('rd-'||" + kennung("0") + "," + quote(leser) + ",'person') on conflict (id) do update set title='x';"
  };
  const messen = (stand, einstellung = "") => pruefe("Normalbetrieb liest weder Speicher noch Rohzeilen vollständig: " + stand, () => {
    assert.deepEqual(Object.fromEntries(Object.entries(arbeit).map(([name, befehle]) => [name, zaehle(einstellung, befehle)])),
      Object.fromEntries(Object.keys(arbeit).map(name => [name, 0])));
  });
  messen("vor der ersten Statistik");
  sql("analyze public.helmut_store; analyze public.raw_documents; analyze public.helmut_jobs; analyze helmut_loeschschutz.entfernte_rohdokumente");
  messen("mit frischer Statistik");
  messen("mit allgemeinem Plan", "set local plan_cache_mode='force_generic_plan';");
  messen("mit Einzelplan", "set local plan_cache_mode='force_custom_plan';");
  pruefe("Gegenprobe: Ein echter Vollscan wird gezählt", () =>
    assert.equal(zaehle("", "select count(*) from public.helmut_store where data='1';"), 1));

  sql("insert into helmut_loeschschutz.sperren(mandat_hash) values (helmut_loeschschutz.schluessel(" + quote(versteckt) + "))");
  pruefe("Der Schutz erkennt das gesperrte Mandat weiter allein an der gespeicherten Fassung", () => {
    assert.throws(() => sql(einreihen("test-scan-gesperrt", 900)), /analyse-eingang-mandatsgesperrt/);
    sql(einreihen("test-scan-frei", 901));
    assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(ids[1]) + ",'scan',300000)"), "f");
    sql("update public.helmut_jobs set status='wartend' where id=" + quote(ids[0]));
    assert.equal(sql("select status||' '||last_error from public.helmut_jobs where id=" + quote(ids[0])), "fehlgeschlagen mandatsloeschung");
  });
  pruefe("Ein endgültig entferntes Rohdokument bleibt gesperrt, als Liste und als einzelner Wert", () => {
    for (const form of ["jsonb_build_array('rd-'||" + kennung("1") + ",'rd-'||" + kennung("-7") + ")", "to_jsonb('rd-'||" + kennung("-7") + ")"]) {
      assert.throws(() => sql("insert into public.helmut_jobs(job_type,idempotency_key,freshness_window,payload) values " +
        "('document_understanding','test-scan-entfernt','x',jsonb_build_object('dokumentIds'," + form + "))"), /analyse-eingang-mandatsgesperrt/);
    }
  });
}

// Alte Einträge eines gesperrten Mandats dürfen mitgeschrieben werden, neue nicht. Auch ein gekürzter alter Eintrag ist kein neuer.
function alteEintraegeBleibenSchreibbar() {
  const alt = { id: "alt", politicianId: testMandat, text: "x" }, amtlich = { id: "amt", politicianId: nachbar };
  const setzen = (id, feld, liste) => sql("update public.helmut_store set data=jsonb_set(data,'{" + feld + "}'," + json(liste) + ") where id=" + quote(id));
  sql("insert into public.helmut_store(id,data) values ('test-auth','{}') on conflict do nothing");
  for (const [id, feld] of [["test-auth", "auditEvents"], ["main", "rawItems"]]) {
    sql("alter table public.helmut_store disable trigger helmut_mandatsloeschung_storeschutz");
    setzen(id, feld, [alt]);
    sql("alter table public.helmut_store enable trigger helmut_mandatsloeschung_storeschutz");
    pruefe("Nur ein neuer Eintrag eines gesperrten Mandats wird abgewiesen: " + feld, () => {
      setzen(id, feld, [amtlich, alt]);
      assert.throws(() => setzen(id, feld, [amtlich, alt, { ...alt, id: "neu" }]), /mandatsloeschung-gesperrt/);
      assert.throws(() => setzen(id, feld, [amtlich, { ...alt, text: "y" }]), /mandatsloeschung-gesperrt/);
      setzen(id, feld, [{ id: "alt", politicianId: testMandat }]);
      setzen(id, feld, []);
    });
  }
}

async function main() {
  if (ci) {
    native("psql", [...postgresArgs, "-d", "postgres", "-c", "create database " + db]);
    dbErzeugt = true;
  } else {
    native("initdb", ["-D", cluster, "-U", "pgtest", "-A", "trust", "--no-locale", "-E", "UTF8"]);
    native("pg_ctl", ["-D", cluster, "-l", path.join(root, "postgres.log"), "-o", "-h '' -k " + root + " -p 54632", "-w", "start"]);
    gestartet = true;
  }
  sql("do $$ begin " + ["anon", "authenticated", "service_role"].map(role =>
    "if not exists (select from pg_roles where rolname=" + quote(role) + ") then create role " + role + " nologin; end if;"
  ).join(" ") + " end $$;");
  sql("create schema auth; create function auth.jwt() returns jsonb language sql stable as " +
    quote("select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb"));
  if (ci) {
    // The existing CI service has PostgreSQL without pgvector. Only the
    // profile_embeddings owner field is relevant to this trigger contract.
    const basis = readFileSync(path.join(repo, "supabase/schema.sql"), "utf8");
    const vector = basis.indexOf("create extension if not exists vector;");
    assert(vector > 0);
    const matching = basis.indexOf("create table if not exists public.matching_results", vector);
    const vectorRpc = basis.indexOf("-- pgvector-Suche als RPC", matching);
    assert(matching > vector && vectorRpc > matching);
    sql(basis.slice(0, vector) +
      "create table public.profile_embeddings(user_id text primary key references public.profiles(id));" +
      basis.slice(matching, vectorRpc));
  } else {
    datei("supabase/schema.sql");
  }
  for (const name of ["20260712_tenant_rls_policies.sql", "20260728_matching_audit.sql", "20260808_scalable_job_queue.sql", "20260813090000_jobqueue_outbox.sql",
    "20260813090100_verteilte_grenzen.sql", "20260814090000_queue_verbraucher.sql",
    "20260809_jobqueue_wiedervorlage.sql", "20261113165614_frische_tagesarbeit.sql",
    "20261119091317_quellenfaelligkeit_claim.sql", "20261123110000_quellen_dlq.sql", "20260718_source_crawl_telemetry.sql", "20261127131039_ko_quellenfassungen.sql"]) {
    datei("supabase/migrations/" + name);
  }

  sql("insert into public.llm_usage(id,politician_id,user_id,estimated_cost,error) values " +
    "('kosten-eigen'," + quote(testMandat) + "," + quote(testMandat) + ",0.75,'detail')," +
    "('kosten-fremd'," + quote(nachbar) + "," + quote(nachbar) + ",1.25,null)");
  const erster = job(testMandat, "test-aktiv", { mandatsId: testMandat });
  const geplant = job(testMandat, "test-geplant", { mandatsId: testMandat });
  sql("update public.helmut_jobs set tenant_id='' where id=" + quote(geplant));
  const nachbarJob = job(nachbar, "test-nachbar", { mandatsId: nachbar });
  const geteilt = job(null, "test-geteilt", { art: "geteilt", beispielMandate: [testMandat, nachbar] });
  const alterFehler = job(testMandat, "test-quarantaene", { mandatsId: testMandat });
  sql("update public.helmut_jobs set status='fehlgeschlagen' where id=" + quote(alterFehler));
  pruefe("Altstand reproduziert: ein geplantes Mandat ohne Profil kann beansprucht werden", () => {
    assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(erster) + ",'worker',300000)"), "t");
  });

  const restLesen = async (url, opts) => {
    assert.equal(url, "/rest/v1/helmut_store?id=in.(main,helmut-mandatsloeschung-vertrag-v1)&select=id");
    assert.equal(opts.cache, "no-store");
    return JSON.parse(sql("select coalesce(jsonb_agg(jsonb_build_object('id',id)),'[]') " +
      "from public.helmut_store where id in ('main','helmut-mandatsloeschung-vertrag-v1')"));
  };
  assert.equal(await altpfadVerfuegbar("main", restLesen), true);
  datei("supabase/migrations/" + migration);
  assert.equal(await altpfadVerfuegbar("main", restLesen), false);
  datei("supabase/migrations/rollback_" + migration);
  assert.equal(await altpfadVerfuegbar("main", restLesen), true);
  datei("supabase/migrations/" + migration);
  assert.equal(await altpfadVerfuegbar("main", restLesen), false);
  assert.equal(await altpfadVerfuegbar("main", async () => []), false);
  await assert.rejects(altpfadVerfuegbar("main", async () => { throw Error("HTTP 404"); }), /HTTP 404/);
  pruefe("Atomare Datenbankkennung erlaubt den Altpfad nur vor Aktivierung des neuen DB-Vertrags", () => {});
  pruefe("Migration und unbenutzter Rückweg. RPC nur für Dienstrolle", () => {
    assert.equal(sql("select has_function_privilege('authenticated','public.helmut_mandatsloeschung_vollzug(text,text)','execute')," +
      "has_function_privilege('anon','public.helmut_mandatsarbeit_start(uuid,text,uuid,text,integer)','execute')," +
      "has_function_privilege('service_role','public.helmut_mandatsloeschung_vollzug(text,text)','execute')"), "f|f|t");
  });

  let weiter;
  const handlerAusgang = new Promise(resolve => { weiter = resolve; });
  let gestartetPrivat = false;
  const arbeit = mitAusfuehrungsnachweis({ auftrag: { id: erster, job_type: "source_fetch", tenant_id: testMandat, attempts: 1 },
    besitzer: "worker", deps: { env: { HELMUT_MANDATSLOESCHUNG_V1: "true" }, mandatsloeschungRpc: rpc } },
  async () => { gestartetPrivat = true; return handlerAusgang; });
  await Promise.resolve();
  pruefe("Ausführungsnachweis bindet den tatsächlichen Handler", () => assert.equal(gestartetPrivat, true));

  const zweite = barrier();
  try {
    await zweite.bereit;
    pruefe("Zwei Sitzungen. Sperrkonflikt blockiert Einreihung und Einzelclaim, fremder Claim bleibt möglich", () => {
      assert.throws(() => job(testMandat, "test-konflikt", {}), /mandatsloeschung-sperrkonflikt/);
      assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(geplant) + ",'fremd',300000)"), "f");
      assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(nachbarJob) + ",'fremd',300000)"), "t");
    });
  } finally { zweite.schliessen(); await zweite.result; }

  await parallelesSchreiben();

  const arbeitZeitgrenze = Promise.race([arbeit, Promise.resolve("Zeitgrenze")]);
  assert.equal(await arbeitZeitgrenze, "Zeitgrenze");
  assert.equal(sql("select public.helmut_mandatsloeschung_sperren(" + quote(testMandat) + ",'main')"), "gesperrt");
  sql("update public.helmut_jobs set status='wartend',lease_owner=null,lease_expires_at=null where id=" + quote(erster));
  pruefe("Aufrufer-Timeout und verlorene Lease gelten nicht als Drain", () => {
    assert.equal(rpc("helmut_mandatsloeschung_warteschlange", { p_mandat: testMandat })[0].status, "wartet");
  });
  pruefe("Direktes Einreihen und beide Claims verarbeiten gesperrte Jobs nicht", () => {
    assert.throws(() => job(testMandat, "test-neu", {}), /mandatsloeschung-gesperrt/);
    assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(geplant) + ",'blocked',300000)"), "f");
    const claims = sql("select id from public.helmut_claim_tagesarbeit('sammler',20,300000,null)");
    assert(!claims.includes(geplant));
    assert(!claims.includes(erster));
    assert(claims.includes(geteilt));
  });
  pruefe("Später relationaler Write und verspähteter Blob-Flush scheitern auch ohne Job-Lease", () => {
    assert.throws(() => sql("insert into public.helmut_store(id,data) values (" + quote("main-p-" + testMandat) + ",'{}')"), /mandatsloeschung-gesperrt/);
    assert.throws(() => sql("update public.helmut_store set data=jsonb_set(data,'{rawItems}'," +
      json([{ sourceId: testMandat + "-news", sourceType: "person" }]) + ") where id='main'"), /mandatsloeschung-gesperrt/);
  });
  weiter("tatsächlich fertig");
  assert.equal(await arbeit, "tatsächlich fertig");

  // Create a historic plan before applying its retirement. Bypass no trigger:
  // the test owner can temporarily undo the not-yet-executed test retirement.
  sql("delete from helmut_loeschschutz.sperren where mandat_hash=helmut_loeschschutz.schluessel(" + quote(testMandat) + ")");
  const rootPlan = "main-quellenplan-" + tag;
  const planReader = () => erzeugePlanungsrest({ storeId: "main", request: async () => {
    const text = sql("select row_to_json(s) from (select id,data from public.helmut_store where id=" + quote(rootPlan) + ") s");
    return text ? [JSON.parse(text)] : [];
  } });
  const auftraege = [
    { tenantId: testMandat, idempotencyKey: "fertig-eigener", payload: { mandatsId: testMandat } },
    { tenantId: nachbar, idempotencyKey: "fertig-fremder", payload: { mandatsId: nachbar }, dueAt: "ursprung" },
    { tenantId: null, idempotencyKey: "offen-geteilt", payload: { beispielMandate: [nachbar,testMandat] } }
  ];
  const tagesplan = { reihenfolge: [testMandat,nachbar], zuteilung: { [testMandat]: { notwendig: 1 }, [nachbar]: { notwendig: 2 } } };
  const manifestHash = sql("select encode(sha256(convert_to(public.helmut_quellenfassung_json(" +
    json([tag,auftraege,tagesplan]) + "),'UTF8')),'hex')");
  sql("insert into public.helmut_store(id,data) values (" + quote(rootPlan) + "," +
    json({ version: 1, tag, auftraege, tagesplan, cursor: 2, zustand: "offen", manifestHash }) + ")");
  await planReader().lesen(tag);
  sql("select public.helmut_mandatsloeschung_sperren(" + quote(testMandat) + ",'main')");
  assert.equal(rpc("helmut_mandatsloeschung_plaene", { p_mandat: testMandat, p_store: "main" })[0].status, "bereinigt");
  const plan = await planReader().lesen(tag);
  pruefe("Manifest bereinigt, neu gebunden und Cursor fremder Arbeit unverändert", () => {
    assert.equal(plan.cursor, 1);
    assert.deepEqual(plan.auftraege, [auftraege[1], { ...auftraege[2], payload: { beispielMandate: [nachbar] } }]);
    assert.deepEqual(plan.tagesplan.zuteilung, { [nachbar]: { notwendig: 2 } });
  });

  sql("insert into public.llm_usage(id,politician_id,user_id,estimated_cost,error) values " +
    "('kosten-nachlauf'," + quote(testMandat) + "," + quote(testMandat) + ",0.10,'nachlaufdetail')");
  const [vollzug] = rpc("helmut_mandatsloeschung_vollzug", { p_mandat: testMandat, p_store: "main" });
  pruefe("Eigene Queue, Outbox und DLQ entfernt. Fremde Arbeit und Kostensummen bleiben", () => {
    assert.equal(vollzug.status, "vollzogen");
    assert.equal(vollzug.auftraege, 3);
    assert.equal(vollzug.quarantaene, 3);
    assert.equal(sql("select count(*) from public.helmut_jobs"), "2");
    assert.equal(sql("select count(*) from public.helmut_job_outbox"), "2");
    assert.equal(sql("select count(*) from public.helmut_quellen_dlq"), "0");
    assert.equal(sql("select sum(estimated_cost) from public.llm_usage"), "2.10");
    assert.equal(sql("select bool_and(user_id is null and error is null) from public.llm_usage where id in ('kosten-eigen','kosten-nachlauf')"), "t");
    assert.equal(sql("select payload->'beispielMandate' from public.helmut_jobs where id=" + quote(geteilt)), JSON.stringify([nachbar]));
  });
  pruefe("Wiederholung idempotent, Wiederanlage und spätere Nachlaufbelege bleiben gesperrt", () => {
    assert.equal(rpc("helmut_mandatsloeschung_vollzug", { p_mandat: testMandat, p_store: "main" })[0].auftraege, 0);
    assert.throws(() => sql("insert into public.helmut_store(id,data) values (" + quote("main-quellenfaelligkeit-" + erster) + ",'{}')"), /mandatsloeschung-gesperrt/);
    assert.throws(() => sql("insert into public.helmut_store(id,data) values (" + quote("main-p-" + testMandat) + ",'{}')"), /mandatsloeschung-gesperrt/);
    assert.equal(sql("select grund from public.helmut_claim_tagesauftrag(" + quote(erster) + ",'alt-signal',300000)"), "bereits-geloescht");
    assert.throws(() => datei("supabase/migrations/rollback_" + migration), /Rueckbau verweigert/);
  });
  sql("alter table public.llm_usage drop column tenant_id, drop column profile_id");
  pruefe("Kosten-Trigger bleibt beim älteren tatsächlichen Spaltensatz schreibfähig", () => {
    sql("insert into public.llm_usage(id,politician_id,user_id,estimated_cost) values ('alt-schema'," +
      quote(testMandat) + "," + quote(testMandat) + ",0.20)");
    assert.equal(sql("select user_id is null and estimated_cost=0.20 from public.llm_usage where id='alt-schema'"), "t");
  });
  const privat = "synthetisch-quellperson";
  const rdPrivat = "rd-" + "a".repeat(64), rdGeteilt = "rd-" + "b".repeat(64);
  sql("insert into public.raw_documents(id,source_id,source_type) values " +
    "(" + quote(rdPrivat) + "," + quote("rp-" + privat + "-news-alt") + ",'person'),(" + quote(rdGeteilt) + ",'parlament','amtlich')");
  const beides = job(null, "test-analysen-gemischt", { dokumentIds: [rdPrivat,rdGeteilt] }, "document_understanding");
  const nurPrivat = job(null, "test-analysen-privat", { dokumentIds: [rdPrivat] }, "document_understanding");
  const explizitFremd = job(nachbar, "test-analysen-fremdbindung", { dokumentIds: [rdPrivat] }, "document_understanding");
  pruefe("Gemischte Analyse bleibt bytegleich und blockiert die endgültige Löschzusage", () => {
    assert.equal(rpc("helmut_mandatsloeschung_sperren", { p_mandat: privat, p_store: "main" })[0],
      "geteilte-analysen-der-quellen-offen");
    assert.deepEqual(JSON.parse(sql("select payload from public.helmut_jobs where id=" + quote(beides))),
      { dokumentIds: [rdPrivat,rdGeteilt] });
  });
  // Der Fall, den die Wiederholung in `storage-transport.js` abdeckt: Die Löschung prüft und lehnt ab, das Mandat bleibt.
  const pruefung = barrier("select public.helmut_mandatsloeschung_sperren(" + quote(privat) + ",'main');");
  const schreibePrivat = () => native("psql", [...psqlArgs, "-v", "VERBOSITY=verbose", "-c",
    "insert into public.helmut_store(id,data) values (" + quote("main-p-" + privat) + ",'{}')"]);
  try {
    await pruefung.bereit;
    pruefe("Während einer Löschprüfung, die am Ende nicht sperrt, erhält ein Schreibvorgang 55P03", () =>
      assert.throws(schreibePrivat, /55P03: mandatsloeschung-sperrkonflikt/));
  } finally { pruefung.schliessen(); await pruefung.result; }
  pruefe("Danach gelingt derselbe Schreibvorgang, er darf also nicht verloren gehen", schreibePrivat);
  sql("delete from public.helmut_store where id=" + quote("main-p-" + privat));
  // An isolated fixture removes the mixed case before exercising the pure derivative.
  sql("delete from public.helmut_jobs where id=" + quote(beides));
  pruefe("Explizit fremder Analyseauftrag wird aufgrund eines gemeinsamen Eingangs nicht entfernt", () => {
    assert.equal(rpc("helmut_mandatsloeschung_sperren", { p_mandat: privat, p_store: "main" })[0],
      "geteilte-analysen-der-quellen-offen");
    assert.equal(sql("select tenant_id from public.helmut_jobs where id=" + quote(explizitFremd)), nachbar);
  });
  sql("delete from public.helmut_jobs where id=" + quote(explizitFremd));
  assert.equal(sql("select public.helmut_mandatsloeschung_sperren(" + quote(privat) + ",'main')"), "gesperrt");
  pruefe("Eindeutig eigene Analyse und Rohzeile entfallen, amtliches Original bleibt unabhängig", () => {
    assert.equal(rpc("helmut_mandatsloeschung_vollzug", { p_mandat: privat, p_store: "main" })[0].status, "vollzogen");
    assert.equal(sql("select count(*) from public.helmut_jobs where id=" + quote(nurPrivat)), "0");
    assert.equal(sql("select id from public.raw_documents"), rdGeteilt);
    assert.throws(() => job(null, "test-analysen-altzustellung", { dokumentIds: [rdPrivat] }, "document_understanding"),
      /analyse-eingang-mandatsgesperrt/);
  });
  const historisch = "synthetisch-historisch";
  const hashRoh = "b".repeat(64), hashAlt = "c".repeat(64);
  const altFassung = "main-rohstand-" + hashRoh + "-" + hashAlt;
  const historischesDokument = { id: rdGeteilt, source_id: historisch + "-news", source_type: "person" };
  sql("insert into public.helmut_store(id,data) values (" + quote(altFassung) + "," +
    json({ dokument: historischesDokument, quellenHash: hashAlt }) + ")");
  const altJob = job(null, "test-archiv-abhaengig",
    { dokumentIds: [rdGeteilt], quellenstaende: { [rdGeteilt]: hashAlt } }, "document_understanding");
  const rohVorher = sql("select source_id from public.raw_documents where id=" + quote(rdGeteilt));
  pruefe("Archivierte Personenfassung hinter öffentlicher kanonischer Quelle wird erkannt", () => {
    assert.equal(rpc("helmut_mandatsloeschung_sperren", { p_mandat: historisch, p_store: "main" })[0],
      "geteilte-analysen-der-quellen-offen");
    assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(altJob) + ",'alt',300000)"), "t");
    assert.equal(sql("select source_id from public.raw_documents where id=" + quote(rdGeteilt)), rohVorher);
  });
  const unklar = "synthetisch-widerspruch";
  const widerspruch = { politicianId: nachbar, profileId: unklar, sourceId: "amtlich" };
  sql("update public.helmut_store set data=jsonb_set(data,'{rawItems}'," + json([widerspruch]) + ") where id='main'");
  pruefe("Widersprüchliche Besitzfelder bleiben erhalten und sperren den Vollzug", () => {
    assert.equal(rpc("helmut_mandatsloeschung_sperren", { p_mandat: unklar, p_store: "main" })[0], "quellenbesitz-unklar");
    assert.deepEqual(JSON.parse(sql("select data->'rawItems' from public.helmut_store where id='main'")), [widerspruch]);
    assert.equal(sql("select public.helmut_mandatsloeschung_warteschlange(" + quote(unklar) + ")->>'status'"), "nicht-gesperrt");
  });
  const neuerNachbar = testMandat + "-news-team";
  pruefe("Kanonische neue Personenquelle eines unabhängigen Mandats bleibt schreibfähig", () => {
    sql("insert into public.profiles(id,name) values (" + quote(neuerNachbar) + ",'Synthetische neue Person')");
    sql("insert into public.raw_documents(id,source_id,source_type) values ('rd-" + "d".repeat(64) + "'," +
      quote(neuerNachbar + "-news") + ",'person')");
    assert.equal(sql("select count(*) from public.raw_documents where source_id=" + quote(neuerNachbar + "-news")), "1");
  });

  const zeitMandat = "synthetisch-starttimeout";
  const spaeterJob = job(zeitMandat, "test-zeitgrenze", { mandatsId: zeitMandat });
  assert.equal(sql("select uebernommen from public.helmut_claim_tagesauftrag(" + quote(spaeterJob) + ",'zeit',300000)"), "t");
  let antwortFreigeben;
  const nachZeit = new Promise(resolve => { antwortFreigeben = resolve; });
  let endeEmpfangen;
  const registrierungFertig = new Promise(resolve => { endeEmpfangen = resolve; });
  let handlerStarts = 0;
  const pipeline = require("../lib/helmut/scalable-pipeline");
  await pipeline.fuehreAuftragAus({ auftrag: { id: spaeterJob, job_type: "source_fetch",
    tenant_id: zeitMandat, attempts: 1, max_attempts: 3 },
  besitzer: "zeit", restzeitMs: 1000, deps: {
    env: { HELMUT_MANDATSLOESCHUNG_V1: "true" }, now: Date.now,
    handler: { source_fetch: async () => { handlerStarts++; return { ok: true }; } },
    finish: async () => ({ verfuegbar: true, uebernommen: true, neuerStatus: "wartend" }),
    mandatsloeschungRpc: async (name, args) => {
      const result = rpc(name, args);
      if (name === "helmut_mandatsarbeit_start") await nachZeit;
      else endeEmpfangen();
      return result;
    }
  } });
  antwortFreigeben();
  await registrierungFertig;
  pruefe("Nach einem Timeout startet auch bei bestätigtem Vorflug kein Fachhandler mehr", () => {
    assert.equal(handlerStarts, 0);
    assert.equal(sql("select count(*) from helmut_loeschschutz.ausfuehrungen where job_id=" + quote(spaeterJob)), "0");
  });
  normalbetriebOhneVollscan();
  alteEintraegeBleibenSchreibbar();
  console.log(checks + " native Abnahmefälle bestanden");
}

main().catch(error => {
  console.error(error.stderr?.toString("utf8") || error);
  process.exitCode = 1;
}).finally(() => {
  if (dbErzeugt) native("psql", [...postgresArgs, "-d", "postgres", "-c", "drop database " + db]);
  if (gestartet) native("pg_ctl", ["-D", cluster, "-m", "fast", "-w", "stop"]);
  if (root) rmSync(root, { force: true, recursive: true });
});
