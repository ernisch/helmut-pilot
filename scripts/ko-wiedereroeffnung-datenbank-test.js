"use strict";
// Ausschließlich synthetische, temporäre Datenbank im bestehenden Prüfstand.
const { spawn } = require("node:child_process");
const P = require("./retention-pruefstand");
const cfg = P.konfiguration();
const lit = (s) => "'" + String(s).replaceAll("'", "''") + "'";
let pass = 0, fail = 0;
function check(name, ok) { console.log((ok ? "PASS " : "FAIL ") + name); if (ok) pass++; else fail++; }
async function main() {
  if (!cfg) throw Error("isolierter PostgreSQL-Pruefstand fehlt");
  const db = P.neueKennung("helmut_ko_wieder");
  const sql = (s, role = null) => P.psql(cfg, db, s, { role });
  const failSql = (s, expected, role = "service_role") => { try { sql(s, role); return false; } catch (e) { return String(e.stderr || e.message || e).includes(expected); } };
  const binding = (v, actor="admin-test", session="a".repeat(64), role="service_role") =>
    sql(`begin read only; set local role ${role}; select bindung::text from helmut_authz.ko_wiedereroeffnung_vorschau(${lit(v)},${lit(actor)},${lit(session)},'synthetischer Grund'); commit`);
  const eventId = (v) => `('main-ko-wiedereroeffnung-' || encode(sha256(convert_to(${lit(v)},'UTF8')),'hex'))`;
  const token = "a".repeat(64);
  const call = (v,b,actor="admin-test",hash=token,reason="synthetischer Grund") =>
    `select * from public.helmut_ko_gezielt_wiedereroeffnen(${lit(v)},${lit(b)}::jsonb,${lit(actor)},${lit(hash)},${lit(reason)})`;
  const row = (id,v) => sql(`insert into public.knowledge_objects(id,vorgang_id,ko_version,status,understanding_status,
    headline,was_ist_passiert,abgeschlossen_am,abschluss_beleg,abschluss_automatik)
    values (${lit(id)},${lit(v)},3,'abgeschlossen','complete','synthetischer Titel','synthetischer Inhalt',
      '2026-01-02T03:04:05Z','synthetischer amtlicher Abschluss','dip-amtlich-endbeleg-v1')`);
  const pgArgs = ["-X","-q","-w","-h",cfg.host,"-p",cfg.port,"-U",cfg.user,"-d",db,"-tA","-v","ON_ERROR_STOP=1"];
  const pgEnv = { PATH: process.env.PATH, LANG: "C", TZ: "UTC", ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) };
  const runAsync = (statement) => new Promise((resolve) => {
    const child = spawn("psql", pgArgs.concat(["-c", statement]), { env: pgEnv, stdio: ["ignore","pipe","pipe"] });
    let out = "", err = ""; child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { err += d; });
    child.on("close", code => resolve({ code, out: out.trim(), err: err.trim() }));
  });
  const lockSession = () => {
    const child = spawn("psql", pgArgs, { env: pgEnv, stdio: ["pipe","pipe","pipe"] });
    let out = "", err = ""; child.stdout.on("data", d => { out += d; }); child.stderr.on("data", d => { err += d; });
    return { async send(text) { const marker = "__ready_" + Math.random().toString(16).slice(2);
      out = ""; child.stdin.write(text + ";\nselect '" + marker + "';\n"); const deadline = Date.now()+8000;
      while (!out.includes(marker)) { if (Date.now()>deadline) throw Error("sitzung-fehler:"+err); await new Promise(r=>setTimeout(r,20)); }
    }, async close() { child.stdin.end("\\q\n"); await new Promise(r=>child.on("close",r)); } };
  };
  let created = false;
  try {
    await P.datenbankAnlegen(cfg, db); created = true;
    sql(`update public.helmut_store set data=data || jsonb_build_object('users',jsonb_build_array(
      jsonb_build_object('id','admin-test','role','admin','active',true,'status','aktiv',
        'passwordHash','synthetisch','passwordSalt','synthetisch')),
      'sessions',jsonb_build_array(jsonb_build_object('userId','admin-test','tokenHash',${lit(token)},
        'expiresAt','2099-01-01T00:00:00.000Z'))) where id='main-auth'`);
    row("ko-a1","vg-a"); row("ko-a2","vg-a"); row("ko-b1","vg-b");
    sql(`insert into public.raw_documents(id,source_id,source_type,title,raw) values
      ('rd-wieder-test','synthetic','test','synthetischer Beleg','{}'::jsonb);
      insert into public.ko_document_links(knowledge_object_id,raw_document_id) values ('ko-a1','rd-wieder-test')`);
    const a = binding("vg-a"), b = binding("vg-b");
    const previewRow = JSON.parse(sql(`begin read only; set local role service_role; select row_to_json(v)::text from helmut_authz.ko_wiedereroeffnung_vorschau('vg-a','admin-test',${lit(token)},'synthetischer Grund') v; commit`));
    check("Vorschau nennt nur exaktes Ziel und Bindung", Object.keys(previewRow).sort().join(",") === "bindung,vorgang_id" && previewRow.vorgang_id === "vg-a" && JSON.stringify(previewRow.bindung) === JSON.stringify(JSON.parse(a)));
    check("Vorschau liefert nur undurchsichtige Bindung", Object.keys(JSON.parse(a)).join(",") === "bindung" && /^[a-f0-9]{64}$/.test(JSON.parse(a).bindung));
    check("Vorschau verweigert fremden Akteur und fehlende Sitzung", failSql("select * from helmut_authz.ko_wiedereroeffnung_vorschau('vg-a','fremd',"+lit(token)+",'Grund')", "akteur-nicht-befugt") && failSql("select * from helmut_authz.ko_wiedereroeffnung_vorschau('vg-a','admin-test',"+lit("b".repeat(64))+",'Grund')", "sitzung-unbestaetigt"));
    check("Vorschau verweigert anon und authenticated", failSql("select * from helmut_authz.ko_wiedereroeffnung_vorschau('vg-a','admin-test',"+lit(token)+",'Grund')", "permission denied", "anon") && failSql("select * from helmut_authz.ko_wiedereroeffnung_vorschau('vg-a','admin-test',"+lit(token)+",'Grund')", "permission denied", "authenticated"));
    const before = sql(`select jsonb_build_object('ko',(select jsonb_agg(to_jsonb(k)-'status' order by id)
       from public.knowledge_objects k where vorgang_id='vg-a'),
       'links',(select jsonb_agg(to_jsonb(l) order by knowledge_object_id) from public.ko_document_links l
       where knowledge_object_id in ('ko-a1','ko-a2')),
       'raw',(select to_jsonb(r) from public.raw_documents r where id='rd-wieder-test'))::text`);
    check("falsche Familie trotz gueltigem Abschluss fail closed", failSql(call("vg-b",a),"ziel-oder-abschluss-abweichung") && binding("vg-b") === b);
    sql("update public.raw_documents set title='synthetisch geaendert' where id='rd-wieder-test'");
    check("geaenderter Quelleninhalt verhindert veraltete Freigabe", failSql(call("vg-a",a),"ziel-oder-abschluss-abweichung"));
    sql("update public.raw_documents set title='synthetischer Beleg' where id='rd-wieder-test'");
    check("fehlendes Ziel und fehlende Abschlussbindung fail closed", failSql(call("vg-fehlt",a),"ziel-oder-abschluss-abweichung") && failSql(call("vg-a","[]"),"argumente"));
    check("falscher Akteur, Sitzung oder Grund fail closed", failSql(call("vg-a",a,"falsch"),"akteur-nicht-befugt") && failSql(call("vg-a",a,"admin-test","b".repeat(64)),"sitzung-unbestaetigt") && failSql(call("vg-a",a,"admin-test",token," "),"argumente"));
    // Review: Die Sitzung darf während des Wartens auf eine Zielzeile ablaufen.
    sql(`update public.helmut_store set data=jsonb_set(data,'{sessions,0,expiresAt}',to_jsonb((clock_timestamp()+interval '1.5 seconds')::text)) where id='main-auth'`);
    const expiresLock = lockSession();
    try {
      await expiresLock.send("begin; select id from public.knowledge_objects where id='ko-a1' for update");
      const waiting = runAsync("set role service_role; " + call("vg-a",a));
      const deadline = Date.now() + 1000;
      while (sql("select count(*) from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%helmut_ko_gezielt_wiedereroeffnen%' ") === "0") {
        if (Date.now() > deadline) throw Error("sitzungsprobe-keine-sperrwartezeit");
        await new Promise(r=>setTimeout(r,20));
      }
      await expiresLock.send("select pg_sleep(greatest(0,extract(epoch from ((select (data#>>'{sessions,0,expiresAt}')::timestamptz from public.helmut_store where id='main-auth')-clock_timestamp()))+0.05)); rollback");
      const expired = await waiting;
      check("Sitzungsablauf beim Warten verhindert Audit und Wiederöffnung", expired.code !== 0 && expired.err.includes("sitzung-unbestaetigt") && sql("select count(*) from public.knowledge_objects where vorgang_id='vg-a' and status='abgeschlossen'") === "2" && sql(`select count(*) from public.helmut_store where id=${eventId("vg-a")}`) === "0");
    } finally { await expiresLock.close(); }
    sql(`update public.helmut_store set data=jsonb_set(data,'{sessions,0,expiresAt}',to_jsonb('2099-01-01T00:00:00.000Z'::text)) where id='main-auth'`);
    // Review: Eine zu große Familie wird vor Zeilensperren und Aggregation abgewiesen.
    sql(`insert into public.knowledge_objects(id,vorgang_id,ko_version,status,understanding_status,abgeschlossen_am,abschluss_beleg)
      select 'ko-limit-'||n,'vg-limit',3,'abgeschlossen','complete',clock_timestamp(),'synthetisch' from generate_series(1,101) n`);
    const limitLock = lockSession();
    try {
      await limitLock.send("begin; select id from public.knowledge_objects where id='ko-limit-1' for update");
      const oversized = await runAsync("set role service_role; " + call("vg-limit",a));
      check("Familiengrenze greift vor Zeilensperren", oversized.code !== 0 && oversized.err.includes("ziel-oder-abschluss-abweichung") && !oversized.err.includes("lock timeout") && binding("vg-b") === b && sql("select count(*) from public.knowledge_objects where vorgang_id='vg-b' and status='abgeschlossen'") === "1");
      await limitLock.send("rollback");
    } finally { await limitLock.close(); }
    check("anon und authenticated haben kein Ausfuehrungsrecht", failSql(call("vg-a",a),"permission denied","anon") && failSql(call("vg-a",a),"permission denied","authenticated"));
    sql(`insert into public.helmut_verstehen_reservierungen(vorgang_id,zustand) values ('vg-a','reserviert')`);
    check("aktive Reservierung sperrt Wiedereroeffnung", failSql(call("vg-a",a),"schutz"));
    check("aktive Reservierung sperrt auch lesende Vorschau", failSql("begin read only; select * from helmut_authz.ko_wiedereroeffnung_vorschau('vg-a','admin-test',"+lit(token)+",'Grund'); commit", "schutz"));
    sql(`delete from public.helmut_verstehen_reservierungen where vorgang_id='vg-a'`);
    sql(`insert into public.matching_results(id,knowledge_object_id) values ('match-wieder','ko-a1')`);
    check("Nutzerbindung sperrt Wiedereroeffnung", failSql(call("vg-a",a),"schutz"));
    sql(`delete from public.matching_results where id='match-wieder'`);
    sql(`insert into public.ko_relations(from_ko_id,to_ko_id,relation_type) values ('ko-a1','ko-b1','related')`);
    check("Relation zu fremder Familie sperrt Wiedereroeffnung", failSql(call("vg-a",a),"schutz"));
    sql(`delete from public.ko_relations where from_ko_id='ko-a1' and to_ko_id='ko-b1'`);
    const hh = "b".repeat(64), ii = "c".repeat(64), rr = "rd-"+hh, ss = "main-rohstand-"+hh+"-"+ii;
    sql(`insert into public.raw_documents(id,source_id,source_type,raw) values (${lit(rr)},'synthetic','test','{}'::jsonb);
      insert into public.ko_document_links(knowledge_object_id,raw_document_id) values ('ko-a1',${lit(rr)});
      insert into public.helmut_store(id,data) values (${lit(ss)},'{}'::jsonb)`);
    const aMitFassung = binding("vg-a");
    sql(`insert into public.helmut_ko_quellenfassungen(knowledge_object_id,ko_version,raw_document_id,raw_source_version_id,
        raw_source_version_sha256,quellen_count,manifest_sha256) values ('ko-a1',3,${lit(rr)},${lit(ss)},${lit(ii)},1,${lit(ii)})`);
    check("geschuetzte Quellenfassung sperrt Wiedereroeffnung", failSql(call("vg-a",aMitFassung),"schutz"));
    sql(`delete from public.helmut_ko_quellenfassungen where knowledge_object_id='ko-a1' and raw_document_id=${lit(rr)};
      delete from public.ko_document_links where knowledge_object_id='ko-a1' and raw_document_id=${lit(rr)};
      delete from public.raw_documents where id=${lit(rr)}; delete from public.helmut_store where id=${lit(ss)}`);
    sql(`insert into public.helmut_jobs(job_type,idempotency_key,freshness_window,payload,status)
      values ('document_understanding','wieder-test-job','test','{"vorgangId":"vg-a"}'::jsonb,'wartend')`);
    check("offener Folgeauftrag sperrt Wiedereroeffnung", failSql(call("vg-a",a),"auftrag"));
    sql("delete from public.helmut_jobs where idempotency_key='wieder-test-job'");
    const lock = lockSession();
    try {
      await lock.send("begin; select id from public.knowledge_objects where id='ko-a1' for update");
      const blocked = await runAsync("set role service_role; " + call("vg-a",a));
      check("gesperrtes Ziel bricht ab und trifft keine falsche Familie", blocked.code !== 0 && blocked.err.includes("lock timeout") && binding("vg-b") === b);
      await lock.send("rollback");
    } finally { await lock.close(); }
    check("exakte Familie wird einmal wiedereroeffnet", sql(call("vg-a",a),"service_role").includes("vg-a|2|f"));
    const after = sql(`select jsonb_build_object('ko',(select jsonb_agg(to_jsonb(k)-'status' order by id)
       from public.knowledge_objects k where vorgang_id='vg-a'),
       'links',(select jsonb_agg(to_jsonb(l) order by knowledge_object_id) from public.ko_document_links l
       where knowledge_object_id in ('ko-a1','ko-a2')),
       'raw',(select to_jsonb(r) from public.raw_documents r where id='rd-wieder-test'))::text`);
    check("Inhalte, Versionen, Abschlussdaten und Links bytegleich", before === after);
    check("Audit bindet Akteur, Grund und alte Familie", sql(`select (data->>'akteur'='admin-test' and data->>'grund'='synthetischer Grund' and data->'abschluss'=${lit(a)}::jsonb and data ? 'zeitpunkt')::text from public.helmut_store where id=${eventId("vg-a")}`) === "true");
    sql("insert into public.helmut_store(id,data) values ('synthetic-ordinary','{}'::jsonb)");
    check("Auditkennung kann nicht durch Umbenennung angelegt werden",
      failSql("update public.helmut_store set id='main-ko-wiedereroeffnung-" + "f".repeat(64) + "' where id='synthetic-ordinary'", "audit-unveraenderlich"));
    sql("update public.helmut_store set data='{\"ok\":true}'::jsonb where id='synthetic-ordinary'", "service_role");
    sql("delete from public.helmut_store where id='synthetic-ordinary'", "service_role");
    check("Auditwache blockiert keine regulaere Store-Aenderung", sql("select count(*) from public.helmut_store where id='synthetic-ordinary'") === "0");
    check("Audit ist fuer Dienstrolle gegen Aenderung, Umbenennung und Loeschung geschuetzt",
      failSql(`update public.helmut_store set data='{}'::jsonb where id=${eventId("vg-a")}`,"audit-unveraenderlich")
      && failSql(`update public.helmut_store set id='synthetic-renamed' where id=${eventId("vg-a")}`,"audit-unveraenderlich")
      && failSql(`delete from public.helmut_store where id=${eventId("vg-a")}`,"audit-unveraenderlich"));
    const auditVorFremdrolle = sql(`select data::text from public.helmut_store where id=${eventId("vg-a")}`);
    const ohneMutation = (statement, role) => {
      try { return sql(statement + " returning id",role) === ""; }
      catch (err) { return /permission denied|row-level security/.test(String(err.stderr || err.message)); }
    };
    check("anon und authenticated koennen Audit nicht aendern, umbenennen oder loeschen",
      ["anon","authenticated"].every(role =>
        ohneMutation(`update public.helmut_store set data='{}'::jsonb where id=${eventId("vg-a")}`,role)
        && ohneMutation(`update public.helmut_store set id='synthetic-renamed' where id=${eventId("vg-a")}`,role)
        && ohneMutation(`delete from public.helmut_store where id=${eventId("vg-a")}`,role))
      && sql(`select data::text from public.helmut_store where id=${eventId("vg-a")}`) === auditVorFremdrolle);
    check("identische Wiederholung ist idempotent", sql(call("vg-a",a),"service_role").includes("vg-a|0|t"));
    check("abweichende Wiederholung und erneuter alter Abschluss fail closed", failSql(call("vg-a",a,"admin-test",token,"anderer Grund"),"wiederholung-abweichend") && failSql("select * from public.helmut_vorgang_abschliessen('vg-a','neuer Beleg')","historische-spur-geschuetzt"));
    check("fremde Familie bleibt unveraendert", binding("vg-b") === b);
    check("wiedereroeffnete Familie bleibt aus KO-Automatik ausgeschlossen", sql("select count(*) from public.helmut_ko_automatisch_abschliessen(true,100,'main') where vorgang_id='vg-a'", "service_role") === "0");
    row("ko-c","vg-c"); const c = binding("vg-c");
    const pair = await Promise.all([runAsync("set role service_role; " + call("vg-c",c)),
      runAsync("set role service_role; " + call("vg-c",c))]);
    check("konkurrierende Wiedereroeffnung genau einmal und idempotente Wiederholung",
      pair.every(x=>x.code===0) && pair.some(x=>x.out.includes("vg-c|1|f"))
      && pair.some(x=>x.out.includes("vg-c|0|t"))
      && sql(`select count(*) from public.helmut_store where id=${eventId("vg-c")}`) === "1");
    row("ko-d","vg-d"); const d = binding("vg-d");
    const correction = lockSession();
    try {
      await correction.send("begin; set local role service_role; select * from public.helmut_vorgang_abschluss_korrigieren('vg-d','neuer Abschlussbeleg',now(),'synthetische Korrektur')");
      const ongoing = runAsync("set role service_role; " + call("vg-d",d));
      const early = await Promise.race([ongoing.then(()=>true),new Promise(r=>setTimeout(()=>r(false),200))]);
      await correction.send("commit");
      const result = await ongoing;
      check("parallele Abschlusskorrektur verhindert veraltete Wiedereroeffnung", !early && result.code !== 0 && result.err.includes("ziel-oder-abschluss-abweichung")
        && sql("select status from public.knowledge_objects where id='ko-d'") === "abgeschlossen"
        && sql("select abschluss_beleg from public.knowledge_objects where id='ko-d'") === "neuer Abschlussbeleg");
    } finally { await correction.close(); }
    row("ko-e","vg-e"); const e = binding("vg-e");
    const closing = lockSession();
    try {
      await closing.send("begin; set local role service_role; select * from public.helmut_vorgang_abschliessen('vg-e','erneuter Abschluss')");
      const ongoing = runAsync("set role service_role; " + call("vg-e",e));
      const early = await Promise.race([ongoing.then(()=>true),new Promise(r=>setTimeout(()=>r(false),200))]);
      await closing.send("commit");
      const result = await ongoing;
      check("parallele regulaere Schliessung verhindert veraltete Wiedereroeffnung", !early && result.code !== 0
        && result.err.includes("ziel-oder-abschluss-abweichung")
        && sql("select status from public.knowledge_objects where id='ko-e'") === "abgeschlossen"
        && sql("select abschluss_beleg from public.knowledge_objects where id='ko-e'") === "synthetischer amtlicher Abschluss");
    } finally { await closing.close(); }
    row("ko-deleted","vg-deleted"); const deleted = binding("vg-deleted");
    sql("delete from public.knowledge_objects where id='ko-deleted'");
    check("bereits geloeschter Vorgang fail closed", failSql(call("vg-deleted",deleted),"ziel-oder-abschluss-abweichung"));
    const eventBefore = sql(`select data::text from public.helmut_store where id=${eventId("vg-a")}`);
    P.psql(cfg, db, null, { datei: require("node:path").join(P.ROOT,"supabase/migrations/rollback_20261228160000_ko_wiedereroeffnung.sql") });
    check("Rollback behaelt Audit und beide Spurwachen", sql(`select data::text from public.helmut_store where id=${eventId("vg-a")}`) === eventBefore
      && failSql(`delete from public.helmut_store where id=${eventId("vg-a")}`,"audit-unveraenderlich")
      && failSql("select * from public.helmut_vorgang_abschliessen('vg-a','ueberschreiben')","historische-spur-geschuetzt"));
    console.log(`PASS ${pass} FAIL ${fail}`);
    if (fail) process.exitCode = 1;
  } finally { if (created) P.datenbankEntfernen(cfg,db); }
}
main().catch(e => { console.error("FEHLER", e.message); process.exitCode=1; });
