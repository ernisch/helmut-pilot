"use strict";

// Automatischer belegter KO-Abschluss auf vollständigem Schema (isolierte lokale
// PostgreSQL 17, synthetische Daten, keine Production, kein Netz, kein Modell).
// Prüft Kriterien, Schutzfälle, fail-closed, Idempotenz, Batchgrenzen, Atomarität
// und Migration/Rollback/Rechte.

const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const P = require("./retention-pruefstand");
const { hash } = require("../lib/helmut/briefing-speicher");

const cfg = P.konfiguration();
const PFLICHT = process.env.HELMUT_REQUIRE_PG === "1"
  || (process.env.CI === "true" && process.env.HELMUT_OFFLINE_TEST !== "1");
const REGEL = "dip-amtlich-endbeleg-v1";
let pass = 0, fail = 0;

function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}
function abschnitt(t) { console.log(`\n== ${t} ==`); }
const lit = (v) => "'" + String(v).replaceAll("'", "''") + "'";
const jsonb = (v) => lit(JSON.stringify(v)) + "::jsonb";
const rid = (name) => "rd-" + crypto.createHash("sha256").update(String(name)).digest("hex");
const h64 = (name) => crypto.createHash("sha256").update(String(name)).digest("hex");
const GJ = "341001";
const DIP_TITLE = "Synthetischer DIP-Titel";
const DIP_URL = "https://dserver.bundestag.de/btd/21/099/2109901.pdf";
const DIP_DOC_TYPE = "Drucksache";
const DIP_PUBLISHED_AT = new Date(Date.now() - 7200000).toISOString().slice(0, 10) + "T00:00:00.000Z";

function standData({ id = GJ, type = "Kleine Anfrage", wp = 21, beratungsstand = "Beantwortet",
  gelesenAm, dokumentdatum = gelesenAm.slice(0, 10), hashOverride = null } = {}) {
  const body = {
    version: 1,
    vorgang: {
      id, typ: "Vorgang", titel: "Synthetischer Vorgang", vorgangstyp: type,
      wahlperiode: wp, beratungsstand,
      dokumentdatum, aktualisiert: gelesenAm
    },
    positionen: [], anzahlPositionen: 0, positionenVollstaendig: true, gelesenAm
  };
  const h = hashOverride || hash(body);
  return { id: `main-dipstand-${id}-${h}`, data: { ...body, hash: h }, hash: h };
}
function addonData(stand, id, verkuendungen) {
  const body = { version: 1, basisHash: stand.hash, verkuendungen };
  const h = hash(body);
  return { id: `main-dipverkuendung-${id}-${stand.hash}`, data: { ...body, hash: h } };
}
function dipQuellfelder(vorgangsbezug, { version = 2, title = DIP_TITLE, url = DIP_URL,
  documentType = DIP_DOC_TYPE, publishedAt = DIP_PUBLISHED_AT, mutate = null, hashOverride = null } = {}) {
  const data = {
    version,
    herkunft: "dip-api-drucksache",
    dokumentId: "990001",
    originaltitel: title,
    dokumenttyp: "Antwort",
    dokumentart: "Drucksache",
    urheber: [],
    ressort: [],
    datum: publishedAt.slice(0, 10),
    ...(version === 2 ? {
      vorgangsbezug: vorgangsbezug.map((ref) => ({
        id: String(ref.id), titel: ref.titel, vorgangstyp: ref.vorgangstyp
      }))
    } : {}),
    bindung: { titel: title, url, publikation: publishedAt, typ: documentType }
  };
  if (mutate) mutate(data);
  const h = hashOverride || crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
  return { ...data, hash: h };
}
function dipRaw(name, refs, opt = {}) {
  const version = opt.version == null ? 2 : opt.version;
  const sourceId = opt.sourceId || "dip";
  const title = opt.title || DIP_TITLE;
  const url = opt.url || DIP_URL;
  const documentType = opt.documentType || DIP_DOC_TYPE;
  const publishedAt = opt.publishedAt || DIP_PUBLISHED_AT;
  return {
    id: rid(name), source_id: sourceId, source_type: "bundestag", title, url,
    canonical_url: opt.canonicalUrl === undefined ? url : opt.canonicalUrl,
    document_type: documentType, published_at: publishedAt,
    raw: { helmutDipQuellfelder: dipQuellfelder(refs, {
      version, title, url, documentType, publishedAt, mutate: opt.mutate, hashOverride: opt.hashOverride
    }) }
  };
}

async function main() {
  console.log("Helmut — automatischer belegter KO-Abschluss an isolierter PostgreSQL");
  if (!cfg) {
    if (PFLICHT) {
      console.error("\nFEHLSCHLAG KO-Abschluss-Datenbanktest: HELMUT_TEST_PG_HOST ist nicht gesetzt.");
      console.error("Pflichtlauf (HELMUT_REQUIRE_PG=1/CI) ohne erreichbare PostgreSQL ist fail-closed.");
      process.exit(1);
    }
    console.log("  OFFEN KO-Abschluss-Datenbanktest — HELMUT_TEST_PG_HOST ist nicht gesetzt.");
    console.log(`\nPASS ${pass}  FAIL ${fail}  OFFEN 1`);
    return;
  }
  const db = P.neueKennung("helmut_ko_abschluss");
  let angelegt = false;
  const psql = (text, opt = {}) => P.psql(cfg, db, text, opt);
  const dienst = (text, opt = {}) => psql(text, { ...opt, role: "service_role" });
  const psqlFehler = (text, opt = {}) => {
    try { return { ok: true, out: psql(text, opt) }; }
    catch (error) { return { ok: false, fehler: String(error.stderr || error.message || error) }; }
  };
  const zahl = (text) => Number(psql(text));
  const gelesenAlt = new Date(Date.now() - 3600000).toISOString();
  const tag = gelesenAlt.slice(0, 10);

  const rpc = async (trocken, maxVorgaenge = 25, store = "main") => {
    const text = `select coalesce(json_agg(row_to_json(t)), '[]')::text
      from public.helmut_ko_automatisch_abschliessen(
        ${trocken ? "true" : "false"}, ${Number(maxVorgaenge)}, ${lit(store)}) t;`;
    return JSON.parse(dienst(text));
  };
  const psqlBasis = ["-X", "-q", "-w", "-h", cfg.host, "-p", String(cfg.port), "-U", cfg.user,
    "-d", db, "-tA", "-v", "ON_ERROR_STOP=1"];
  const startePsql = (env, sqlText) => {
    const child = spawn("psql", psqlBasis.concat(["-c", sqlText]), { stdio: ["ignore", "pipe", "pipe"], env });
    let out = "", err = "", done = false;
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const promise = new Promise((resolve) => child.on("close", (code) => {
      done = true;
      resolve({ code, out: out.trim(), err: err.trim() });
    }));
    return { promise, get done() { return done; }, get out() { return out.trim(); }, get err() { return err.trim(); } };
  };
  const oeffneSitzung = (env) => {
    const child = spawn("psql", psqlBasis, { stdio: ["pipe", "pipe", "pipe"], env });
    let out = "", err = "", seq = 0;
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const closed = new Promise((resolve) => child.on("close", () => resolve({ out: out.trim(), err: err.trim() })));
    return {
      async sende(text, timeoutMs = 8000) {
        const marker = `__S${++seq}__`;
        out = "";
        err = "";
        child.stdin.write(`${text};\nselect '${marker}';\n`);
        const ende = Date.now() + timeoutMs;
        while (!out.includes(marker)) {
          if (Date.now() > ende) throw Error(`sitzung-timeout:${err || out}`);
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return out.slice(0, out.indexOf(marker)).trim();
      },
      async schliessen() {
        try { child.stdin.write("\\q\n"); } catch { /* ignore */ }
        const r = await Promise.race([closed, new Promise((resolve) => setTimeout(() => resolve(null), 2000))]);
        if (!r) { try { child.kill("SIGTERM"); } catch { /* ignore */ } }
        return closed;
      }
    };
  };
  const insertStore = (zeile) => psql(
    `insert into public.helmut_store(id, data) values (${lit(zeile.id)}, ${jsonb(zeile.data)})`);
  const insertRaw = (r) => psql(
    `insert into public.raw_documents(id, source_id, source_type, title, url, canonical_url,
       document_type, published_at, raw) values
      (${lit(r.id)}, ${lit(r.source_id)}, ${lit(r.source_type)}, ${lit(r.title)}, ${lit(r.url)},
       ${r.canonical_url == null ? "null" : lit(r.canonical_url)}, ${lit(r.document_type)},
       ${lit(r.published_at)}::timestamptz, ${jsonb(r.raw)})`);
  const insertKo = (id, vorgang, opt = {}) => {
    const status = opt.status || "neu";
    const us = opt.us || "complete";
    const tage = opt.tage == null ? 400 : opt.tage;
    const spalten = ["id", "vorgang_id", "status", "understanding_status", "created_at", "updated_at"];
    const werte = [lit(id), lit(vorgang), lit(status), lit(us),
      `now() - interval '${tage} days'`, `now() - interval '${tage} days'`];
    if (Object.hasOwn(opt, "deadline")) {
      spalten.push("deadline");
      werte.push(opt.deadline == null ? "null" : `${lit(opt.deadline)}::timestamptz`);
    }
    if (Object.hasOwn(opt, "abgeschlossenAm")) {
      spalten.push("abgeschlossen_am", "abschluss_beleg", "abschluss_automatik");
      werte.push(opt.abgeschlossenAm == null ? "null" : `${lit(opt.abgeschlossenAm)}::timestamptz`,
        opt.abschlussBeleg == null ? "null" : lit(opt.abschlussBeleg),
        opt.abschlussAutomatik == null ? "null" : lit(opt.abschlussAutomatik));
    }
    psql(`insert into public.knowledge_objects(${spalten.join(",")}) values (${werte.join(",")});`);
  };
  const link = (koId, rawId) => psql(
    `insert into public.ko_document_links(knowledge_object_id, raw_document_id) values (${lit(koId)}, ${lit(rawId)});`);

  function familie(vorgang, { raw, koOpt = {}, ko2 = null, stand, extraStore = [] } = {}) {
    const ko1 = `ko-${vorgang}`;
    insertKo(ko1, vorgang, koOpt);
    if (stand) insertStore(stand);
    for (const extra of extraStore) insertStore(extra);
    if (raw) {
      insertRaw(raw);
      link(ko1, raw.id);
    }
    if (ko2) {
      insertKo(`ko-${vorgang}-b`, vorgang, ko2);
      if (raw) link(`ko-${vorgang}-b`, raw.id);
    }
    return { vorgang, koId: ko1, rawId: raw && raw.id };
  }
  const geschlossen = (vorgang) => zahl(`select count(*) from public.knowledge_objects
    where vorgang_id=${lit(vorgang)} and status='abgeschlossen'
      and abgeschlossen_am is not null and btrim(coalesce(abschluss_beleg,''))<>''
      and abschluss_automatik=${lit(REGEL)}`);
  const aktiv = (vorgang) => zahl(`select count(*) from public.knowledge_objects
    where vorgang_id=${lit(vorgang)} and status in ('neu','update','beobachtung')
      and abgeschlossen_am is null and abschluss_beleg is null and abschluss_automatik is null`);
  const standFuer = (id = GJ, opt = {}) => standData({ id, gelesenAm: gelesenAlt, ...opt });

  try {
    await P.datenbankAnlegen(cfg, db); angelegt = true;
    const env = { PATH: process.env.PATH, LANG: "C", TZ: "UTC", ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) };
    const a=gruppe("a-ziel", "349001"), b=gruppe("b-andere", "349002");
    function gruppe(v,id) { return familie(v,{raw:dipRaw(v,[{id,titel:v,vorgangstyp:"Kleine Anfrage"}]),stand:standFuer(id)}); }
    const eins=(v,t,e="null") => `select coalesce(json_agg(row_to_json(x)),'[]')::text from helmut_authz.ko_abschluss_einzelfall(${lit(v)},${t},${e}) x`;
    const preview=v=>JSON.parse(dienst(eins(v,'true')));
    const ausf=(v,e)=>JSON.parse(dienst(eins(v,'false',lit(e))));
    if (process.env.HELMUT_SNAPSHOT_ONLY === '1') {
      const token=preview(a.vorgang)[0].bindung;
      const sql=`begin isolation level repeatable read; select count(*) from public.knowledge_objects; select pg_sleep(2); set local role service_role; ${eins(a.vorgang,'false',lit(token))}; commit`;
      const pending=startePsql(env,sql);
      const deadline=Date.now()+1500;
      while (zahl("select count(*) from pg_stat_activity where datname=current_database() and wait_event='PgSleep' and query like '%helmut_authz.ko_abschluss_einzelfall%'")===0) {
        if(Date.now()>deadline) throw Error('snapshot-sitzung-nicht-bereit');
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      psql(`insert into public.decisions(id,vorgang_id) values ('snapshot-synthetisch',${lit(a.vorgang)})`);
      const result=await pending.promise;
      if(process.env.HELMUT_SNAPSHOT_EXPECT_BUG==='1') {
        check('ROT: alter Snapshot uebersieht bestaetigte Nutzerbindung',result.code===0 && geschlossen(a.vorgang)===1 && aktiv(b.vorgang)===1);
      } else {
        check('REPEATABLE READ verweigert trotz alter Vorschau und neuer Nutzerbindung',result.code!==0 && result.err.includes('transaktionsisolation') && aktiv(a.vorgang)===1 && aktiv(b.vorgang)===1);
        check('READ COMMITTED erkennt die neu bestaetigte Nutzerbindung',ausf(a.vorgang,token).length===0 && aktiv(a.vorgang)===1 && aktiv(b.vorgang)===1);
      }
    } else if (process.env.HELMUT_ALTAUFRUF_ONLY === '1') {
      const wrapper=psql("select pg_get_functiondef('public.helmut_ko_automatisch_abschliessen(boolean,integer,text)'::regprocedure)");
      const unbewiesen=familie('c-alt-ohne-beleg',{raw:dipRaw('c-alt-ohne-beleg',[{id:'349005',titel:'synthetisch',vorgangstyp:'Kleine Anfrage'}])});
      const altVorschau=await rpc(true,1);
      check('Altaufruf: neuer Wrapper und Trockenlauf ohne Mutation',wrapper.includes('ko_abschluss_kern') && altVorschau.length===1 && altVorschau[0].vorgang_id===a.vorgang && aktiv(a.vorgang)===1 && aktiv(b.vorgang)===1);
      const altSchreiben=await rpc(false,1);
      check('Altaufruf: nur belegte Familie wird geschlossen',altSchreiben.length===1 && altSchreiben[0].vorgang_id===a.vorgang && geschlossen(a.vorgang)===1 && aktiv(b.vorgang)===1 && aktiv(unbewiesen.vorgang)===1 && psql("select pg_get_functiondef('public.helmut_ko_automatisch_abschliessen(boolean,integer,text)'::regprocedure)")===wrapper);
      check('Altaufruf: fremde Rollen gesperrt',['anon','authenticated'].every(role=>!psqlFehler("select * from public.helmut_ko_automatisch_abschliessen(true,1,'main')",{role}).ok));
    } else if (process.env.HELMUT_ZIEL_BASELINE === '1') {
      const lock=oeffneSitzung(env);
      try {
        await lock.sende(`begin; select id from public.knowledge_objects where id=${lit(a.koId)} for update`);
        const result=await rpc(false,1);
        check('ROT: ungebundener Altpfad trifft bei gesperrtem Ziel andere Familie',result.length===1 && result[0].vorgang_id===b.vorgang && geschlossen(a.vorgang)===0 && geschlossen(b.vorgang)===1);
        await lock.sende('rollback');
      } finally { await lock.schliessen(); }
    } else {
      const pa=preview(a.vorgang),pb=preview(b.vorgang);
      check('Vorschau bindet exakte Familie und liefert nur Ziel/Bindung/Menge',pa.length===1 && pa[0].vorgang_id===a.vorgang && /^[a-f0-9]{64}$/.test(pa[0].bindung) && Object.keys(pa[0]).sort().join(',')==='bindung,geaenderte_zeilen,vorgang_id' && pa[0].geaenderte_zeilen===0 && pb.length===1 && aktiv(a.vorgang)===1 && aktiv(b.vorgang)===1);
      const token=pa[0].bindung;
      const wrong=psqlFehler(eins(b.vorgang,'false',lit(token)),{role:'service_role'});
      check('Falsche oder fehlende Ziel-ID und Bindung fail closed',!wrong.ok && ausf('nicht-vorhanden',token).length===0 && !psqlFehler(eins(a.vorgang,'false','null'),{role:'service_role'}).ok && aktiv(b.vorgang)===1);
      check('Fremde Rollen verweigert',['anon','authenticated'].every(role=>!psqlFehler(eins(a.vorgang,'true'),{role}).ok));
      psql(`update public.knowledge_objects set headline='synthetisch geaendert' where id=${lit(a.koId)}`);
      check('Geaenderte Familie verweigert alte Bindung',!psqlFehler(eins(a.vorgang,'false',lit(token)),{role:'service_role'}).ok && aktiv(a.vorgang)===1);
      psql(`update public.knowledge_objects set headline=null where id=${lit(a.koId)}`);
      const fresh=preview(a.vorgang)[0].bindung;
      const st=standFuer('349001');
      psql(`delete from public.helmut_store where id=${lit(st.id)}`);
      check('Fehlender amtlicher Endbeleg verhindert Abschluss',ausf(a.vorgang,fresh).length===0 && aktiv(a.vorgang)===1);
      insertStore(st);
      const changed=standFuer('349001',{beratungsstand:'In Beratung'});
      psql(`update public.helmut_store set data=${jsonb(changed.data)} where id=${lit(st.id)}`);
      check('Geaenderter Endbeleg verhindert Abschluss',ausf(a.vorgang,fresh).length===0 && aktiv(a.vorgang)===1);
      psql(`update public.helmut_store set data=${jsonb(st.data)} where id=${lit(st.id)}`);
      const wieder=gruppe('z-wieder','349003');
      psql(`update public.knowledge_objects set status='beobachtung', abgeschlossen_am=now(), abschluss_beleg='synthetische Abschlussspur', abschluss_automatik='dip-amtlich-endbeleg-v1' where id=${lit(wieder.koId)}`);
      check('Historische Abschlussspur sperrt erneuten automatischen Abschluss',preview(wieder.vorgang).length===0 && ausf(wieder.vorgang,token).length===0);
      const lock=oeffneSitzung(env);
      try {
        await lock.sende(`begin; select id from public.knowledge_objects where id=${lit(a.koId)} for update`);
        const blocked=await startePsql(env,`set role service_role; ${eins(a.vorgang,'false',lit(fresh))}`).promise;
        check('Gesperrtes Ziel trifft niemals zweite Familie',(blocked.code!==0 || JSON.parse(blocked.out).length===0) && aktiv(b.vorgang)===1 && geschlossen(a.vorgang)===0);
        await lock.sende('rollback');
      } finally { await lock.schliessen(); }
      const done=ausf(a.vorgang,fresh);
      check('Gueltiges Ziel schliesst genau diese Familie',done.length===1 && done[0].vorgang_id===a.vorgang && geschlossen(a.vorgang)===1 && aktiv(b.vorgang)===1);
      const bt=preview(b.vorgang)[0].bindung;
      const concurrent=`set role service_role; ${eins(b.vorgang,'false',lit(bt))}`;
      const parallel=await Promise.all([startePsql(env,concurrent).promise,startePsql(env,concurrent).promise]);
      check('Gleichzeitige Aufrufe schliessen Familie hoechstens einmal',parallel.every(x=>x.code===0) && parallel.reduce((n,x)=>n+JSON.parse(x.out).length,0)===1 && geschlossen(b.vorgang)===1);
      if (process.env.HELMUT_SKIP_ALT_RECHECK !== '1') {
      const wrapper=psql("select pg_get_functiondef('public.helmut_ko_automatisch_abschliessen(boolean,integer,text)'::regprocedure)");
      const legacy=gruppe('c-altaufruf','349004');
      const unbewiesen=familie('d-alt-ohne-beleg',{raw:dipRaw('d-alt-ohne-beleg',[{id:'349005',titel:'synthetisch',vorgangstyp:'Kleine Anfrage'}])});
      const oldPreview=await rpc(true,1);
      check('Altaufruf Trockenlauf unter neuem Wrapper ist lesend und zielgerecht',wrapper.includes('ko_abschluss_kern') && oldPreview.length===1 && oldPreview[0].vorgang_id===legacy.vorgang && aktiv(legacy.vorgang)===1 && aktiv(unbewiesen.vorgang)===1);
      const oldWrite=await rpc(false,1);
      check('Altaufruf unter neuem Wrapper schliesst nur belegte Familie',oldWrite.length===1 && oldWrite[0].vorgang_id===legacy.vorgang && geschlossen(legacy.vorgang)===1 && aktiv(unbewiesen.vorgang)===1 && psql("select pg_get_functiondef('public.helmut_ko_automatisch_abschliessen(boolean,integer,text)'::regprocedure)")===wrapper);
      check('Altaufruf bleibt fuer fremde Rollen gesperrt',['anon','authenticated'].every(role=>!psqlFehler("select * from public.helmut_ko_automatisch_abschliessen(true,1,'main')",{role}).ok));
      }
      P.psql(cfg,db,null,{datei:path.join(P.ROOT,'supabase/migrations/rollback_20261228210000_ko_abschluss_zielbindung.sql')});
      check('Rueckweg stellt alte Schnittstelle her und erhaelt Abschluesse',psql("select to_regprocedure('helmut_authz.ko_abschluss_einzelfall(text,boolean,text)') is null and to_regprocedure('helmut_authz.ko_abschluss_kern(boolean,integer,text,text,text)') is null")==='t' && Array.isArray(await rpc(true,1)) && geschlossen(a.vorgang)===1 && geschlossen(b.vorgang)===1);
    }
    console.log(`PASS ${pass}  FAIL ${fail}`); if(fail)process.exitCode=1;
  } finally { if(angelegt) P.datenbankEntfernen(cfg,db); }
}
main().catch(e=>{ console.error('FEHLER',e.message); process.exitCode=1; });
