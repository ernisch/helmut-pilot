"use strict";

// Retention-Konkurrenz auf vollständigem Schema (psql-Sitzungen, service_role;
// synthetisch, kein Production; ohne lokale PostgreSQL ehrlicher Skip).

const { spawn } = require("node:child_process");
const P = require("./retention-pruefstand");

const cfg = P.konfiguration();
const PFLICHT = process.env.HELMUT_REQUIRE_PG === "1"
  || (process.env.CI === "true" && process.env.HELMUT_OFFLINE_TEST !== "1");
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`); }
  else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}
function abschnitt(t) { console.log(`\n== ${t} ==`); }
function warte(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function lit(v) { return "'" + String(v).replaceAll("'", "''") + "'"; }
const rid = (n) => "rd-" + String(n).padStart(64, "0");

async function warteBis(bedingung, timeoutMs = 6000, label = "bedingung") {
  const ende = Date.now() + timeoutMs;
  while (Date.now() < ende) {
    let ok = false;
    try { ok = await bedingung(); } catch { ok = false; }
    if (ok) return true;
    await warte(25);
  }
  throw Error(`zeitueberschreitung:${label}`);
}

async function main() {
  console.log("Helmut — Retention Konkurrenz/Mehrsitzungen auf vollständigem Schema");
  if (!cfg) {
    if (PFLICHT) {
      console.error("\nFEHLSCHLAG Retention-Konkurrenztest: HELMUT_TEST_PG_HOST ist nicht gesetzt.");
      console.error("Pflichtlauf (HELMUT_REQUIRE_PG=1/CI) ohne erreichbare PostgreSQL ist fail-closed.");
      process.exitCode = 1;
      return;
    }
    console.log("  OFFEN Retention-Konkurrenztest — HELMUT_TEST_PG_HOST ist nicht gesetzt.");
    console.log(`\nPASS ${pass}  FAIL ${fail}  OFFEN 1`);
    return;
  }
  const db = P.neueKennung("helmut_retention_konkurrenz");
  const env = { PATH: process.env.PATH, LANG: "C", TZ: "UTC", ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) };
  const basisArgs = ["-X", "-q", "-w", "-h", cfg.host, "-p", String(cfg.port), "-U", cfg.user,
    "-d", db, "-tA", "-v", "ON_ERROR_STOP=1", "-P", "pager=off"];
  const sql = (text) => P.psql(cfg, db, text);
  const zahl = (text) => Number(sql(text));
  const sqlString = (text) => sql(text);
  let angelegt = false;
  const sitzungen = new Set();

  function oeffneSitzung() {
    const child = spawn("psql", basisArgs, { stdio: ["pipe", "pipe", "pipe"], env });
    let out = "", err = "", exited = false, seq = 0;
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const exitPromise = new Promise((resolve) => child.on("close", (code) => {
      exited = true; resolve({ code, out: out.trim(), err: err.trim() });
    }));
    const sitzung = {
      async sende(text, timeoutMs = 6000) {
        const marker = `__S${++seq}__`;
        out = ""; err = "";
        child.stdin.write(`${text};\nselect '${marker}';\n`);
        await warteBis(() => out.includes(marker) || exited, timeoutMs, `sitzung:${text.slice(0, 40)}`);
        if (!out.includes(marker)) throw Error(`sitzung-fehler:${err || out}`);
        return out.slice(0, out.indexOf(marker)).trim();
      },
      async schliessen() {
        if (exited) return exitPromise;
        try { child.stdin.write("\\q\n"); } catch { /* ignore */ }
        const r = await Promise.race([exitPromise, warte(2000).then(() => null)]);
        if (!r) { try { child.kill("SIGTERM"); } catch { /* ignore */ } }
        return exitPromise;
      },
      get exited() { return exited; },
      get err() { return err; }
    };
    sitzungen.add(sitzung);
    return sitzung;
  }

  function starteBefehl(text) {
    const child = spawn("psql", basisArgs.concat(["-c", text]), { stdio: ["ignore", "pipe", "pipe"], env });
    let out = "", err = "", done = false;
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const promise = new Promise((resolve) => child.on("close", (code) => {
      done = true; resolve({ code, out: out.trim(), err: err.trim() });
    }));
    return { promise, get done() { return done; }, get out() { return out; }, get err() { return err; } };
  }

  async function dienst(text, timeoutMs = 15000) {
    return P.psql(cfg, db, `begin; set local role service_role; ${text}; commit;`, { timeout: timeoutMs });
  }
  async function dienstFehler(text) {
    const r = await starteBefehl(`begin; set local role service_role; ${text}; commit;`).promise;
    return r;
  }
  async function warteAufSperre(muster) {
    await warteBis(() => zahl(`select count(*) from pg_stat_activity
      where datname = current_database() and state = 'active'
        and wait_event_type = 'Lock'
        and query ilike ${lit("%" + muster + "%")}`) > 0, 6000, `sperre:${muster}`);
  }
  async function legeKoAn(id, vorgang, { alterTage = 120, geschlossen = true, status = "neu" } = {}) {
    sql(`insert into public.knowledge_objects(id,vorgang_id,status,understanding_status,created_at,updated_at)
      values (${lit(id)},${lit(vorgang)},${lit(status)},'complete',
        now()-interval '${alterTage} days', now()-interval '${alterTage} days');`);
    if (geschlossen) {
      const beleg = "Beleg " + vorgang;
      await dienst(`select public.helmut_vorgang_abschliessen(${lit(vorgang)}, ${lit(beleg)})`);
      await dienst(`select public.helmut_vorgang_abschluss_korrigieren(${lit(vorgang)}, ${lit(beleg)},
        now()-interval '${alterTage} days', 'Synthetischer Nachweis')`);
    }
  }

  try {
    await P.datenbankAnlegen(cfg, db);
    angelegt = true;
    const JETZT = sql("select now()::text");
    const vor = (tage) => `(${lit(JETZT)}::timestamptz - interval '${tage} days')`;

    abschnitt("1 · Vollständiges Schema: Schutzfälle und echtes service_role");
    await legeKoAn("ko-voll-alt", "vg-voll-alt");
    await legeKoAn("ko-voll-matching", "vg-voll-matching");
    sql(`insert into public.matching_results(id, knowledge_object_id)
      values ('mr-voll-geschuetzt','ko-voll-matching');`);
    await legeKoAn("ko-voll-gebunden", "vg-voll-gebunden");
    sql(`insert into public.decisions(id, knowledge_object_id) values ('dec-voll','ko-voll-gebunden');
      insert into public.topic_memory(id, knowledge_object_id) values ('tm-voll','ko-voll-gebunden');
      insert into public.interactions(id, knowledge_object_id) values ('int-voll','ko-voll-gebunden');
      insert into public.office_outputs(id, knowledge_object_id, channel, content)
        values ('oo-voll','ko-voll-gebunden','mail','Test');`);
    await legeKoAn("ko-voll-link", "vg-voll-link", { geschlossen: false });
    sql(`insert into public.raw_documents(id, created_at)
      values (${lit(rid(1001))}, now()-interval '40 days'),
             (${lit(rid(1002))}, now()-interval '40 days');
      insert into public.ko_document_links(knowledge_object_id, raw_document_id)
        values ('ko-voll-link', ${lit(rid(1002))});`);
    const koLauf = await dienst("select geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 50)");
    const rawLauf = await dienst("select geloescht from public.helmut_retention_bereinigen('raw_documents', false, 50)");
    check("Vollständiges Schema als service_role: nur freier alter Vorgang gelöscht",
      koLauf === "1" && zahl("select count(*) from public.knowledge_objects where id='ko-voll-alt'") === 0
      && zahl("select count(*) from public.knowledge_objects where id in ('ko-voll-matching','ko-voll-gebunden','ko-voll-link')") === 3,
      `ko=${koLauf}`);
    check("matching_results und weitere Nutzerbindungen schützen samt Kindern",
      zahl("select count(*) from public.matching_results where id='mr-voll-geschuetzt' and knowledge_object_id='ko-voll-matching'") === 1
      && zahl("select count(*) from public.decisions where id='dec-voll'") === 1
      && zahl("select count(*) from public.topic_memory where id='tm-voll'") === 1
      && zahl("select count(*) from public.interactions where id='int-voll'") === 1
      && zahl("select count(*) from public.office_outputs where id='oo-voll'") === 1);
    check("Vollständiges Schema: verlinktes Rohdokument bleibt, freies altes wird gelöscht",
      rawLauf === "1"
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(1001))}`) === 0
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(1002))}`) === 1
      && zahl(`select count(*) from public.ko_document_links where raw_document_id=${lit(rid(1002))}`) === 1,
      `raw=${rawLauf}`);

    abschnitt("2 · Konkurrenz: Zielzeilen-Updates gegen Retention");
    await legeKoAn("ko-race-update", "vg-race-update");
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende("update public.knowledge_objects set status='neu' where id='ko-race-update'");
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 50)");
      await warteAufSperre("helmut_retention_bereinigen");
      check("Parallele KO-Aktualisierung blockiert die Retention bis zum Commit", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Nach Commit der KO-Aktualisierung wird der aktive Vorgang nicht gelöscht",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl("select count(*) from public.knowledge_objects where id='ko-race-update' and status='neu'") === 1,
        JSON.stringify(ar));
    }
    await legeKoAn("ko-race-delete-update", "vg-race-delete-update");
    {
      const a = oeffneSitzung();
      await a.sende("set role service_role");
      await a.sende("begin");
      const vor = await a.sende("select geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 50)");
      const b = starteBefehl("set role service_role; update public.knowledge_objects set status='neu' where id='ko-race-delete-update'");
      await warteAufSperre("update public.knowledge_objects");
      check("KO-Update wartet auf die Retention-Sperre", vor.trim() === "1" && !b.done);
      await a.sende("commit");
      await a.schliessen();
      const br = await b.promise;
      check("Nach Retention-Commit wird kein gelöschtes KO wieder aktiviert",
        br.code === 0 && zahl("select count(*) from public.knowledge_objects where id='ko-race-delete-update'") === 0,
        JSON.stringify(br));
    }
    sql(`insert into public.helmut_verstehen_reservierungen
      (vorgang_id,zustand,artikel_inhalt,artikel_archiviert_am,verworfene_artikelinhalte,created_at,updated_at)
      values ('rv-race-edit','fertig','alter text',now()-interval '40 days','{"verworfen"}'::text[],
        now()-interval '40 days',now()-interval '40 days');`);
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`update public.helmut_verstehen_reservierungen set zustand='reserviert',
        artikel_inhalt='neuer aktiver text', artikel_archiviert_am=now(), updated_at=now()
        where vorgang_id='rv-race-edit'`);
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('verstehen_artikelinhalte', false, 50)");
      const ar = await a.promise;
      await b.sende("commit");
      await b.schliessen();
      check("Gesperrte/aktive Reservierungszeile wird per SKIP LOCKED übersprungen und nicht geleert",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl(`select count(*) from public.helmut_verstehen_reservierungen where vorgang_id='rv-race-edit'
          and zustand='reserviert' and artikel_inhalt='neuer aktiver text'
          and verworfene_artikelinhalte='{"verworfen"}'::text[]`) === 1,
        JSON.stringify(ar));
    }
    sql(`insert into public.raw_documents(id, created_at) values (${lit(rid(2001))}, now()-interval '40 days');`);
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`update public.raw_documents set created_at=now() where id=${lit(rid(2001))}`);
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('raw_documents', false, 50)");
      await warteAufSperre("helmut_retention_bereinigen");
      check("Paralleles Raw-Document-Update blockiert die Retention", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Nach Commit des Updates ist das Rohdokument zu jung und bleibt erhalten",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl(`select count(*) from public.raw_documents where id=${lit(rid(2001))}
          and created_at > now()-interval '1 minute'`) === 1,
        JSON.stringify(ar));
    }

    abschnitt("3 · Konkurrenz: parallele Link-/Job-/Reservierungs-/Bindungs-Inserts");
    sql(`insert into public.raw_documents(id, created_at) values (${lit(rid(3001))}, now()-interval '40 days');`);
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`insert into public.ko_document_links(knowledge_object_id,raw_document_id)
        values ('ko-voll-link', ${lit(rid(3001))})`);
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('raw_documents', false, 50)");
      await warteAufSperre("helmut_retention_bereinigen");
      check("Paralleler Link-Insert blockiert die Rohdokument-Retention", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Nach Link-Commit bleibt das gebundene Rohdokument erhalten",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl(`select count(*) from public.raw_documents where id=${lit(rid(3001))}`) === 1
        && zahl(`select count(*) from public.ko_document_links where knowledge_object_id='ko-voll-link'
          and raw_document_id=${lit(rid(3001))}`) === 1,
        JSON.stringify(ar));
    }
    sql(`insert into public.raw_documents(id, created_at) values (${lit(rid(3002))}, now()-interval '40 days');`);
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`insert into public.helmut_jobs(id,job_type,idempotency_key,freshness_window,payload,status)
        values ('00000000-0000-4000-8000-000000003002','document_understanding','race-job-3002','race',
          ${lit(JSON.stringify({ dokumentIds: [rid(3002)] }))}::jsonb,'wartend')`);
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('raw_documents', false, 50)");
      await warteAufSperre("helmut_retention_bereinigen");
      check("Paralleler Job-Insert blockiert die Rohdokument-Retention", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Nach Job-Commit bleibt das in offenem Auftrag referenzierte Rohdokument erhalten",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl(`select count(*) from public.raw_documents where id=${lit(rid(3002))}`) === 1
        && zahl("select count(*) from public.helmut_jobs where idempotency_key='race-job-3002'") === 1,
        JSON.stringify(ar));
    }
    await legeKoAn("ko-race-reserv", "vg-race-reserv");
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`insert into public.helmut_verstehen_reservierungen(vorgang_id,zustand)
        values ('vg-race-reserv','reserviert')`);
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 50)");
      await warteAufSperre("helmut_retention_bereinigen");
      check("Paralleler Reservierungs-Insert blockiert die KO-Retention", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Nach Reservierungs-Commit bleibt der Vorgang samt Reservierung erhalten",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl("select count(*) from public.knowledge_objects where id='ko-race-reserv'") === 1
        && zahl("select count(*) from public.helmut_verstehen_reservierungen where vorgang_id='vg-race-reserv'") === 1,
        JSON.stringify(ar));
    }
    await legeKoAn("ko-race-binding", "vg-race-binding");
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`insert into public.matching_results(id,knowledge_object_id)
        values ('mr-race-binding','ko-race-binding')`);
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 50)");
      await warteAufSperre("helmut_retention_bereinigen");
      check("Paralleler matching_results-Insert blockiert die KO-Retention", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Nach matching_results-Commit bleibt das gebundene KO erhalten",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl("select count(*) from public.knowledge_objects where id='ko-race-binding'") === 1
        && zahl("select count(*) from public.matching_results where id='mr-race-binding'") === 1,
        JSON.stringify(ar));
    }
    await legeKoAn("ko-race-fassung", "vg-race-fassung");
    const hFassung = "b".repeat(64);
    sql(`insert into public.raw_documents(id, created_at)
      values (${lit(rid(4001))}, now()-interval '40 days');
      insert into public.helmut_store(id, data, updated_at)
        values ('main-rohstand-${rid(4001).slice(3)}-${hFassung}', '{}'::jsonb, now()-interval '40 days');
      insert into public.ko_document_links(knowledge_object_id, raw_document_id)
        values ('ko-race-fassung', ${lit(rid(4001))});`);
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`insert into public.helmut_ko_quellenfassungen
        (knowledge_object_id,ko_version,raw_document_id,raw_source_version_id,
         raw_source_version_sha256,quellen_count,manifest_sha256)
        values ('ko-race-fassung',1,${lit(rid(4001))},
          'main-rohstand-${rid(4001).slice(3)}-${hFassung}',
          ${lit("a".repeat(64))},1,${lit("c".repeat(64))})`);
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_retention_bereinigen('knowledge_objects', false, 50)");
      await warteAufSperre("helmut_retention_bereinigen");
      check("Paralleler Quellenfassungs-Insert (FK auf Link) blockiert die KO-Retention", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Nach Quellenfassungs-Commit bleibt der Vorgang samt Fassung erhalten",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl("select count(*) from public.knowledge_objects where id='ko-race-fassung'") === 1
        && zahl("select count(*) from public.helmut_ko_quellenfassungen where knowledge_object_id='ko-race-fassung'") === 1,
        JSON.stringify(ar));
    }

    abschnitt("4 · Konkurrenz und Rückdatierung beim Abschluss-RPC");
    await legeKoAn("ko-race-close", "vg-race-close", { geschlossen: false });
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`insert into public.helmut_verstehen_reservierungen(vorgang_id,zustand)
        values ('vg-race-close','reserviert')`);
      const a = starteBefehl(`set role service_role; select * from public.helmut_vorgang_abschliessen(
        'vg-race-close','Beleg')`);
      await warteAufSperre("helmut_vorgang_abschliessen");
      check("Abschluss-RPC wartet auf parallele Reservierung", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Abschluss-RPC verweigert nach Reservierungs-Commit atomar",
        ar.code !== 0 && /aktive-reservierung/.test(ar.err)
        && zahl(`select count(*) from public.knowledge_objects where id='ko-race-close'
          and status='neu' and abgeschlossen_am is null`) === 1
        && zahl("select count(*) from public.helmut_verstehen_reservierungen where vorgang_id='vg-race-close'") === 1,
        JSON.stringify(ar));
    }
    await legeKoAn("ko-race-korr", "vg-race-korr");
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende(`insert into public.helmut_verstehen_reservierungen(vorgang_id,zustand)
        values ('vg-race-korr','reserviert')`);
      const a = starteBefehl(`set role service_role; select * from public.helmut_vorgang_abschluss_korrigieren(
        'vg-race-korr','Beleg', now()-interval '50 days', 'Korrektur')`);
      await warteAufSperre("helmut_vorgang_abschluss_korrigieren");
      check("Korrektur-RPC wartet auf parallele Reservierung", !a.done);
      await b.sende("commit");
      await b.schliessen();
      const ar = await a.promise;
      check("Korrektur-RPC verweigert nach Reservierungs-Commit atomar",
        ar.code !== 0 && /aktive-reservierung/.test(ar.err)
        && zahl(`select count(*) from public.knowledge_objects where id='ko-race-korr'
          and abgeschlossen_am < now()-interval '39 days' and abschluss_korrektur_grund='Synthetischer Nachweis'`) === 1,
        JSON.stringify(ar));
    }
    await legeKoAn("ko-race-close2", "vg-race-close2", { geschlossen: false });
    {
      const a = oeffneSitzung();
      await a.sende("set role service_role");
      await a.sende("begin");
      const geschlossen = await a.sende(`select geaenderte_zeilen from public.helmut_vorgang_abschliessen(
        'vg-race-close2','Beleg')`);
      const b = starteBefehl(`set role service_role; insert into public.helmut_verstehen_reservierungen(vorgang_id,zustand)
        values ('vg-race-close2','reserviert')`);
      await warteAufSperre("insert into public.helmut_verstehen_reservierungen");
      check("Reservierungs-Insert wartet auf laufenden Abschluss-RPC",
        geschlossen.trim() === "1" && !b.done);
      await a.sende("commit");
      await a.schliessen();
      const br = await b.promise;
      check("Nach Abschluss-Commit gelingt die Reservierung als klarer Serialisierungsfall",
        br.code === 0
        && zahl("select count(*) from public.knowledge_objects where id='ko-race-close2' and status='abgeschlossen'") === 1
        && zahl("select count(*) from public.helmut_verstehen_reservierungen where vorgang_id='vg-race-close2'") === 1,
        JSON.stringify(br));
    }
    await legeKoAn("ko-race-korr-final", "vg-race-korr-final");
    const rueck = await dienstFehler(`select * from public.helmut_vorgang_abschliessen(
      'vg-race-korr-final','Beleg', now()-interval '50 days')`);
    check("Vollständiges Schema: regelmäßiger RPC verweigert Rückdatierung",
      rueck.code !== 0 && /rueckdatierung-nur-korrektur/.test(rueck.err));
    const korr = await dienstFehler(`select * from public.helmut_vorgang_abschluss_korrigieren(
      'vg-race-korr-final','Korrigierter Beleg', now()-interval '50 days', 'Nachweis nachgetragen')`);
    check("Vollständiges Schema: ausdrückliche Korrektur mit Begründung setzt historischen Zeitpunkt",
      korr.code === 0
      && zahl(`select count(*) from public.knowledge_objects where id='ko-race-korr-final'
        and abgeschlossen_am < now()-interval '49 days' and abschluss_beleg='Korrigierter Beleg'
        and abschluss_korrektur_grund='Nachweis nachgetragen'
        and abschluss_korrigiert_am is not null`) === 1,
      JSON.stringify(korr));

    abschnitt("5 · Konkurrenz: Status-/Friständerung an helmut_jobs während helmut_jobs_bereinigen");
    sql(`insert into public.helmut_jobs
      (id,job_type,idempotency_key,freshness_window,payload,status,finished_at,created_at,updated_at,due_at,first_due_at)
      values
      ('00000000-0000-4000-8000-000000005001','source_fetch','race-job-status-5001','race','{}'::jsonb,
        'erledigt',now()-interval '20 days',now()-interval '20 days',now()-interval '20 days',
        now()-interval '20 days',now()-interval '20 days'),
      ('00000000-0000-4000-8000-000000005002','source_fetch','race-job-frist-5002','race','{}'::jsonb,
        'erledigt',now()-interval '20 days',now()-interval '20 days',now()-interval '20 days',
        now()-interval '20 days',now()-interval '20 days');`);
    {
      const b = oeffneSitzung();
      await b.sende("set role service_role");
      await b.sende("begin");
      await b.sende("update public.helmut_jobs set status='fehlgeschlagen' where id='00000000-0000-4000-8000-000000005001'");
      await b.sende("update public.helmut_jobs set finished_at=now() where id='00000000-0000-4000-8000-000000005002'");
      const a = starteBefehl("set role service_role; select geloescht from public.helmut_jobs_bereinigen(14, false, 50)");
      const ar = await a.promise;
      await b.sende("commit");
      await b.schliessen();
      check("Gesperrte Status-/Friständerung wird per SKIP LOCKED übersprungen und nicht gelöscht",
        ar.code === 0 && ar.out.trim() === "0"
        && zahl(`select count(*) from public.helmut_jobs where id='00000000-0000-4000-8000-000000005001' and status='fehlgeschlagen'`) === 1
        && zahl(`select count(*) from public.helmut_jobs where id='00000000-0000-4000-8000-000000005002'
          and status='erledigt' and finished_at > now()-interval '2 minutes'`) === 1,
        JSON.stringify(ar));
    }
    sql(`insert into public.helmut_jobs
      (id,job_type,idempotency_key,freshness_window,payload,status,finished_at,created_at,updated_at,due_at,first_due_at)
      values ('00000000-0000-4000-8000-000000005003','source_fetch','race-job-status-5003','race','{}'::jsonb,
        'erledigt',now()-interval '20 days',now()-interval '20 days',now()-interval '20 days',
        now()-interval '20 days',now()-interval '20 days');`);
    {
      const a = oeffneSitzung();
      await a.sende("set role service_role");
      await a.sende("begin");
      const vor = await a.sende("select geloescht from public.helmut_jobs_bereinigen(14, false, 50)");
      const b = starteBefehl("set role service_role; update public.helmut_jobs set status='fehlgeschlagen' where id='00000000-0000-4000-8000-000000005003'");
      await warteAufSperre("update public.helmut_jobs");
      check("Status-/Friständerung wartet auf laufende Auftragsbereinigung", vor.trim() === "1" && !b.done);
      await a.sende("commit");
      await a.schliessen();
      const br = await b.promise;
      check("Nach Bereinigungs-Commit wird der gelöschte Auftrag nicht wieder aktiv",
        br.code === 0 && zahl("select count(*) from public.helmut_jobs where id='00000000-0000-4000-8000-000000005003'") === 0,
        JSON.stringify(br));
    }

    abschnitt("6 · Grenzfälle 89/90/91, 29/30/31, 364/365/366 (Schema, service_role)");
    sql(`insert into public.briefings(id,user_id,slot,generated_at,created_at) values
      ('bf-grenze-89',null,'test',${vor(89)},${vor(89)}),
      ('bf-grenze-90',null,'test',${vor(90)},${vor(90)}),
      ('bf-grenze-91',null,'test',${vor(91)},${vor(91)});
      insert into public.raw_documents(id,created_at) values
      (${lit(rid(6001))},${vor(29)}),(${lit(rid(6002))},${vor(30)}),(${lit(rid(6003))},${vor(31)});
      insert into public.source_crawl_telemetry(created_at) values
      (${vor(29)}),(${vor(30)}),(${vor(31)});
      insert into public.llm_usage(id,created_at) values
      ('grenze-364',${vor(364)}),('grenze-365',${vor(365)}),('grenze-366',${vor(366)});`);
    for (const tage of [89, 90, 91]) {
      const id = `ko-grenze-${tage}`, vorgang = `vg-${id}`, beleg = `Beleg ${vorgang}`;
      sql(`insert into public.knowledge_objects(id,vorgang_id,status,understanding_status,created_at,updated_at)
        values (${lit(id)},${lit(vorgang)},'neu','complete',${vor(400)},${vor(400)});`);
      await dienst(`select public.helmut_vorgang_abschliessen(${lit(vorgang)},${lit(beleg)})`);
      await dienst(`select public.helmut_vorgang_abschluss_korrigieren(${lit(vorgang)},${lit(beleg)},${vor(tage)},'Grenzfall')`);
    }
    const grenzBereinigen = (klasse) =>
      dienst(`select geloescht from public.helmut_retention_bereinigen(${lit(klasse)},false,50,${lit(JETZT)})`);
    const koGrenz = await grenzBereinigen("knowledge_objects");
    const bfGrenz = await grenzBereinigen("briefings");
    const rawGrenz = await grenzBereinigen("raw_documents");
    const telGrenz = await grenzBereinigen("source_crawl_telemetry");
    const llmGrenz = await grenzBereinigen("llm_usage");
    check("Grenzen 89/90/91, 29/30/31, 364/365/366: nur die alten 91/31/366 löschen",
      Number(koGrenz) >= 1 && bfGrenz === "1" && rawGrenz === "1" && telGrenz === "1" && llmGrenz === "1"
      && zahl("select count(*) from public.knowledge_objects where id in ('ko-grenze-89','ko-grenze-90')") === 2
      && zahl("select count(*) from public.knowledge_objects where id='ko-grenze-91'") === 0
      && zahl("select count(*) from public.briefings where id in ('bf-grenze-89','bf-grenze-90')") === 2
      && zahl("select count(*) from public.briefings where id='bf-grenze-91'") === 0
      && zahl(`select count(*) from public.raw_documents where id in (${lit(rid(6001))},${lit(rid(6002))})`) === 2
      && zahl(`select count(*) from public.raw_documents where id=${lit(rid(6003))}`) === 0
      && zahl(`select count(*) from public.source_crawl_telemetry where created_at >= ${vor(30)}`) === 2
      && zahl("select count(*) from public.llm_usage where id in ('grenze-364','grenze-365')") === 2
      && zahl("select count(*) from public.llm_usage where id='grenze-366'") === 0,
      JSON.stringify({ ko: koGrenz, bf: bfGrenz, raw: rawGrenz, tel: telGrenz, llm: llmGrenz }));

    console.log(`\nPASS ${pass}  FAIL ${fail}`);
    if (fail > 0) process.exitCode = 1;
  } finally {
    for (const s of [...sitzungen]) {
      try { await s.schliessen(); } catch { /* best effort */ }
    }
    if (angelegt) P.datenbankEntfernen(cfg, db);
  }
}

main().catch((error) => {
  console.error("TESTLAUF-FEHLER Retention-Konkurrenz:", String(error && (error.stderr || error.message) || error).slice(0, 1200));
  process.exitCode = 1;
});
