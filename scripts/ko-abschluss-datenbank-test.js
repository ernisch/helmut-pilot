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
    await P.datenbankAnlegen(cfg, db);
    angelegt = true;
    const migration = path.join(P.ROOT, "supabase", "migrations", "20261225235500_ko_automatischer_abschluss.sql");
    const rollback = path.join(P.ROOT, "supabase", "migrations", "rollback_20261225235500_ko_automatischer_abschluss.sql");

    abschnitt("1 · Migration, Rechte, Idempotenz");
    check("1.1 Funktionen, Spalte und service_role-Rechte angelegt",
      zahl(`select count(*) from pg_proc where pronamespace='public'::regnamespace
        and proname in ('helmut_ko_automatisch_abschliessen','helmut_ko_dip_abschlussbeleg',
          'helmut_ko_dip_quellfelder_hash_v2','helmut_ko_quellenfassung_sperre')`) === 4
      && zahl(`select count(*) from information_schema.columns where table_schema='public'
        and table_name='knowledge_objects' and column_name='abschluss_automatik'`) === 1
      && zahl(`select count(*) from pg_trigger where tgrelid='public.helmut_ko_quellenfassungen'::regclass
        and tgname='helmut_ko_quellenfassung_sperre' and not tgisinternal`) === 1
      && psql(`select bool_and(not p.prosecdef
          and has_function_privilege('service_role', p.oid, 'execute')
          and not has_function_privilege('anon', p.oid, 'execute')
          and not has_function_privilege('authenticated', p.oid, 'execute'))
        from pg_proc p where p.pronamespace='public'::regnamespace
          and p.proname in ('helmut_ko_automatisch_abschliessen','helmut_ko_dip_abschlussbeleg',
            'helmut_ko_dip_quellfelder_hash_v2','helmut_ko_quellenfassung_sperre')`) === "t");
    let wiederholt = false;
    try { psql(null, { datei: migration }); wiederholt = true; } catch { wiederholt = false; }
    check("1.2 Erneute Anwendung der Migration ist harmlos", wiederholt);
    const eingabeFehler = [];
    for (const [sqlText, muster] of [
      ["select * from public.helmut_ko_automatisch_abschliessen(true, 0, 'main')", /max-vorgaenge/],
      ["select * from public.helmut_ko_automatisch_abschliessen(true, 101, 'main')", /max-vorgaenge/],
      ["select * from public.helmut_ko_automatisch_abschliessen(true, 25, 'boese id')", /store-id-ungueltig/]
    ]) {
      const r = psqlFehler(sqlText, { role: "service_role" });
      eingabeFehler.push(muster.test(r.fehler || ""));
    }
    check("1.3 Ungueltige Batch-/Store-Parameter werden fail closed abgelehnt", eingabeFehler.every(Boolean));
    {
      const qProbe = dipQuellfelder([{ id: "341001", titel: "Probe", vorgangstyp: "Kleine Anfrage" }]);
      const qFremd = { ...qProbe, originaltitel: "Manipuliert" };
      check("1.4 SQL-Hash entspricht der festen JS-Feldreihenfolge und erkennt Manipulation",
        psql(`select public.helmut_ko_dip_quellfelder_hash_v2(${jsonb(qProbe)});`) === qProbe.hash
        && psql(`select public.helmut_ko_dip_quellfelder_hash_v2(${jsonb(qFremd)});`) !== qProbe.hash);
    }
    check("1.5 Alle drei Fassungs-RPCs nehmen die Shared-Advisory-Sperre direkt zuerst; keine ungesperrten Zwischenfunktionen",
      psql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
        and p.proname in ('helmut_ko_quellen_verknuepfe','helmut_verstehen_speichere_mit_direktfassung',
          'helmut_verstehen_speichere_mit_breg_fassung')
        and not p.prosecdef and position('pg_advisory_xact_lock_shared(7420261227' in p.prosrc) > 0`) === "3"
      && psql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
        and p.proname like '%_ohne_sperre'`) === "0"
      && psql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
        and p.prosrc ilike '%insert into public.helmut_ko_quellenfassungen%'
        and position('pg_advisory_xact_lock_shared(7420261227' in p.prosrc) = 0`) === "0"
      && psql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
        and p.proname in ('helmut_verstehen_speichere_mit_breg_fassung')`) === "1");

    abschnitt("2 · Schutzfälle und kein Abschluss allein wegen Alters");
    const neg = [];
    neg.push(familie("neg-laufend", {
      raw: dipRaw("neg-laufend", [{ id: "342001", titel: "Laufend", vorgangstyp: "Kleine Anfrage" }]),
      stand: standFuer("342001", { beratungsstand: "Noch nicht beantwortet" })
    }).vorgang);
    neg.push(familie("neg-kein-dip", {}).vorgang);
    neg.push(familie("neg-pending", {
      koOpt: { status: "pending", us: "pending" },
      raw: dipRaw("neg-pending", [{ id: "342002", titel: "Pending", vorgangstyp: "Kleine Anfrage" }]),
      stand: standFuer("342002")
    }).vorgang);
    neg.push(familie("neg-failed", {
      koOpt: { us: "failed" },
      raw: dipRaw("neg-failed", [{ id: "342003", titel: "Failed", vorgangstyp: "Kleine Anfrage" }]),
      stand: standFuer("342003")
    }).vorgang);
    neg.push(familie("neg-familie", {
      koOpt: { status: "pending", us: "pending" },
      ko2: { status: "neu", us: "complete" },
      raw: dipRaw("neg-familie", [{ id: "342004", titel: "Familie", vorgangstyp: "Kleine Anfrage" }]),
      stand: standFuer("342004")
    }).vorgang);
    neg.push(familie("neg-ausgeschlossen", {
      koOpt: { status: "ausgeschlossen", us: "complete" },
      raw: dipRaw("neg-ausgeschlossen", [{ id: "342005", titel: "Ausgeschlossen", vorgangstyp: "Kleine Anfrage" }]),
      stand: standFuer("342005")
    }).vorgang);
    neg.push(familie("neg-frist", {
      koOpt: { deadline: new Date(Date.now() + 86400000).toISOString() },
      raw: dipRaw("neg-frist", [{ id: "342006", titel: "Frist", vorgangstyp: "Kleine Anfrage" }]),
      stand: standFuer("342006")
    }).vorgang);
    for (const [vorgang, zustand, dipId] of [
      ["neg-reserviert", "reserviert", "342007"], ["neg-unbekannt", "unbekannt", "342008"]
    ]) {
      const f = familie(vorgang, {
        raw: dipRaw(vorgang, [{ id: dipId, titel: vorgang, vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer(dipId)
      });
      psql(`insert into public.helmut_verstehen_reservierungen(vorgang_id, zustand) values (${lit(vorgang)}, ${lit(zustand)});`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-offener-job", {
        raw: dipRaw("neg-offener-job", [{ id: "342009", titel: "Job", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342009")
      });
      psql(`insert into public.helmut_jobs(job_type, idempotency_key, freshness_window, payload, status)
        values ('document_understanding', 'neg-offen-1', 'neg', ${jsonb({ vorgangId: f.vorgang })}, 'wartend');`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-laufender-job", {
        raw: dipRaw("neg-laufender-job", [{ id: "342010", titel: "Job laeuft", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342010")
      });
      psql(`insert into public.helmut_jobs(job_type, idempotency_key, freshness_window, payload, status,
          attempts, lease_owner, lease_expires_at, first_claimed_at)
        values ('source_fetch', 'neg-offen-2', 'neg', ${jsonb({ rawDocumentId: f.rawId })}, 'laeuft',
          1, 'test', now() + interval '5 minutes', now());`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-fehlgeschlagener-job", {
        raw: dipRaw("neg-fehlgeschlagener-job", [{ id: "342028", titel: "Job fehlgeschlagen", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342028")
      });
      psql(`insert into public.helmut_jobs(job_type, idempotency_key, freshness_window, payload, status,
          attempts, finished_at)
        values ('document_understanding', 'neg-fehler-1', 'neg', ${jsonb({ vorgangId: f.vorgang })},
          'fehlgeschlagen', 5, now());`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-bindung-decisions", {
        raw: dipRaw("neg-bindung-decisions", [{ id: "342011", titel: "Decision", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342011")
      });
      psql(`insert into public.decisions(id, knowledge_object_id) values ('dec-neg-1', ${lit(f.koId)});`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-bindung-decision-vorgang", {
        raw: dipRaw("neg-bindung-decision-vorgang", [{ id: "342012", titel: "Decision Vorgang", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342012", { beratungsstand: "Beantwortet" })
      });
      psql(`insert into public.decisions(id, vorgang_id) values ('dec-neg-2', ${lit(f.vorgang)});`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-bindung-topic", {
        raw: dipRaw("neg-bindung-topic", [{ id: "342013", titel: "Topic", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342013")
      });
      psql(`insert into public.topic_memory(id, vorgang_id) values ('top-neg-1', ${lit(f.vorgang)});`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-bindung-interaction", {
        raw: dipRaw("neg-bindung-interaction", [{ id: "342014", titel: "Interaktion", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342014")
      });
      psql(`insert into public.interactions(id, knowledge_object_id) values ('int-neg-1', ${lit(f.koId)});`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-bindung-office", {
        raw: dipRaw("neg-bindung-office", [{ id: "342015", titel: "Office", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342015")
      });
      psql(`insert into public.office_outputs(id, knowledge_object_id, channel, content)
        values ('off-neg-1', ${lit(f.koId)}, 'mail', 'synthetisch');`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-bindung-matching", {
        raw: dipRaw("neg-bindung-matching", [{ id: "342016", titel: "Matching", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342016")
      });
      psql(`insert into public.matching_results(id, knowledge_object_id, vorgang_id)
        values ('mat-neg-1', ${lit(f.koId)}, ${lit(f.vorgang)});`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-quellenfassung", {
        raw: dipRaw("neg-quellenfassung", [{ id: "342017", titel: "Quellenfassung", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342017")
      });
      const rohId = f.rawId;
      const archivId = `main-rohstand-${rohId.slice(3)}-${h64("archiv-neg")}`;
      psql(`insert into public.helmut_store(id, data) values (${lit(archivId)}, ${jsonb({ version: 1 })});`);
      psql(`insert into public.helmut_ko_quellenfassungen
        (knowledge_object_id, ko_version, raw_document_id, raw_source_version_id,
         raw_source_version_sha256, quellen_count, manifest_sha256)
        values (${lit(f.koId)}, 1, ${lit(rohId)}, ${lit(archivId)}, ${lit(h64("man"))}, 1, ${lit(h64("man"))});`);
      neg.push(f.vorgang);
    }
    {
      insertKo("ko-aktiver-nachbar", "vg-aktiver-nachbar", { status: "pending", us: "pending" });
      const f = familie("neg-relation", {
        raw: dipRaw("neg-relation", [{ id: "342018", titel: "Relation", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342018")
      });
      psql(`insert into public.ko_relations(from_ko_id, to_ko_id, relation_type)
        values (${lit(f.koId)}, 'ko-aktiver-nachbar', 'related');`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-kaputter-beleg", {
        raw: dipRaw("neg-kaputter-beleg", [{ id: "342019", titel: "Kaputt", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342019", { hashOverride: "f".repeat(64) })
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-zukunft", {
        raw: dipRaw("neg-zukunft", [{ id: "342020", titel: "Zukunft", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342020", { gelesenAm: new Date(Date.now() + 3600000).toISOString() })
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-falsche-quelle", {
        raw: dipRaw("neg-dip-falsche-quelle", [{ id: "342030", titel: "Fremdquelle", vorgangstyp: "Kleine Anfrage" }],
          { sourceId: "rss" }),
        stand: standFuer("342030")
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-manipulierter-hash", {
        raw: dipRaw("neg-dip-manipulierter-hash", [{ id: "342031", titel: "Hash", vorgangstyp: "Kleine Anfrage" }],
          { hashOverride: "0".repeat(64) }),
        stand: standFuer("342031")
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-manipulierte-bindung", {
        raw: dipRaw("neg-dip-manipulierte-bindung", [{ id: "342032", titel: "Bindung", vorgangstyp: "Kleine Anfrage" }],
          { mutate: (data) => { data.bindung.titel = "Fremder Titel"; } }),
        stand: standFuer("342032")
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-fremdes-feld", {
        raw: dipRaw("neg-dip-fremdes-feld", [{ id: "342033", titel: "Feld", vorgangstyp: "Kleine Anfrage" }],
          { mutate: (data) => { data.zusatz = "fremd"; } }),
        stand: standFuer("342033")
      });
      neg.push(f.vorgang);
    }
    {
      const st = standFuer("342021", { type: "Gesetzgebung", beratungsstand: "Verkündet" });
      const addon = addonData(st, "342021", [{
        verkuendungsdatum: tag, jahrgang: tag.slice(0, 4), heftnummer: "1",
        originalUrl: `https://www.recht.bund.de/bgbl/1/${tag.slice(0, 4)}/1/VO.html`
      }]);
      addon.data.verkuendungen[0].heftnummer = "2";
      const f = familie("neg-verkuendung-kaputt", {
        raw: dipRaw("neg-verkuendung-kaputt", [{ id: "342021", titel: "Verkündung kaputt", vorgangstyp: "Gesetzgebung" }]),
        stand: st, extraStore: [addon]
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-ohne-bezug", {
        raw: dipRaw("neg-dip-ohne-bezug", [], { version: 1 }),
        stand: standFuer("342022")
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-mehrere-dip", {
        raw: dipRaw("neg-mehrere-dip", [
          { id: "342023", titel: "Terminal", vorgangstyp: "Kleine Anfrage" },
          { id: "342024", titel: "Laufend", vorgangstyp: "Kleine Anfrage" }
        ]),
        stand: standFuer("342023"),
        extraStore: [standFuer("342024", { beratungsstand: "Noch nicht beantwortet" })]
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-falscher-store", {
        raw: dipRaw("neg-dip-falscher-store", [{ id: "342025", titel: "Store", vorgangstyp: "Kleine Anfrage" }])
      });
      const st = standFuer("342025", { beratungsstand: "Beantwortet" });
      psql(`insert into public.helmut_store(id, data) values
        (${lit(`anderer-dipstand-342025-${st.hash}`)}, ${jsonb(st.data)});`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-manuell-abgeschlossen", {
        raw: dipRaw("neg-manuell-abgeschlossen", [{ id: "342026", titel: "Manuell", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342026")
      });
      psql(`select * from public.helmut_vorgang_abschliessen(${lit(f.vorgang)}, 'Manueller Beleg');`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-wiedereroeffnet", {
        koOpt: { status: "neu" },
        raw: dipRaw("neg-wiedereroeffnet", [{ id: "342027", titel: "Reopen", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342027")
      });
      psql(`update public.knowledge_objects set abgeschlossen_am = now() - interval '5 days',
        abschluss_beleg = 'Alter Beleg' where id = ${lit(f.koId)};`);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-typ-widerspruch", {
        raw: dipRaw("neg-dip-typ-widerspruch", [{ id: "342034", titel: "Typ", vorgangstyp: "Antrag" }]),
        stand: standFuer("342034", { type: "Kleine Anfrage", beratungsstand: "Beantwortet" })
      });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-dip-typ-mehrdeutig", {
        raw: dipRaw("neg-dip-typ-mehrdeutig-a", [{ id: "342035", titel: "Typ A", vorgangstyp: "Antrag" }]),
        stand: standFuer("342035", { type: "Kleine Anfrage", beratungsstand: "Beantwortet" })
      });
      const rawB = dipRaw("neg-dip-typ-mehrdeutig-b",
        [{ id: "342035", titel: "Typ B", vorgangstyp: "Kleine Anfrage" }]);
      insertRaw(rawB);
      link(f.koId, rawB.id);
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-ko-ohne-dip", {
        raw: dipRaw("neg-ko-ohne-dip", [{ id: "342036", titel: "Nur ein DIP", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342036")
      });
      insertKo("ko-neg-ko-ohne-dip-b", f.vorgang, { status: "neu", us: "complete", tage: 400 });
      neg.push(f.vorgang);
    }
    {
      const f = familie("neg-ko-rss", {
        raw: dipRaw("neg-ko-rss", [{ id: "342037", titel: "DIP", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("342037")
      });
      insertKo("ko-neg-ko-rss-b", f.vorgang, { status: "neu", us: "complete", tage: 400 });
      const rss = {
        id: rid("neg-ko-rss-rss"), source_id: "rss", source_type: "rss",
        title: "RSS", url: "https://example.invalid/rss", canonical_url: "https://example.invalid/rss",
        document_type: "Artikel", published_at: DIP_PUBLISHED_AT, raw: {}
      };
      insertRaw(rss);
      link("ko-neg-ko-rss-b", rss.id);
      neg.push(f.vorgang);
    }
    {
      const stAlt = standFuer("342038");
      const stNeu = standFuer("342038", { beratungsstand: "Noch nicht beantwortet",
        gelesenAm: new Date(Date.now() - 1800000).toISOString() });
      const f = familie("neg-dip-neuere-laenge", {
        raw: dipRaw("neg-dip-neuere-laenge",
          [{ id: "342038", titel: "Neuere Laenge", vorgangstyp: "Kleine Anfrage" }]),
        stand: stAlt,
        extraStore: [{ id: `main-dipstand-342038-${"a".repeat(63)}`, data: stNeu.data }]
      });
      neg.push(f.vorgang);
    }
    {
      const stAlt = standFuer("342039");
      const stNeu = standFuer("342039", { beratungsstand: "Noch nicht beantwortet",
        gelesenAm: new Date(Date.now() - 1800000).toISOString() });
      const f = familie("neg-dip-neuere-suffix", {
        raw: dipRaw("neg-dip-neuere-suffix",
          [{ id: "342039", titel: "Neuere Suffix", vorgangstyp: "Kleine Anfrage" }]),
        stand: stAlt,
        extraStore: [{ id: `main-dipstand-342039-${"g".repeat(64)}`, data: stNeu.data }]
      });
      neg.push(f.vorgang);
    }

    const vorher = zahl(`select count(*) from public.knowledge_objects where status='abgeschlossen'`);
    const dry = await rpc(true, 100);
    check("2.1 Trockenlauf meldet keinen geschützten/aktiven/unklaren Vorgang und schreibt nichts",
      dry.length === 0
      && zahl(`select count(*) from public.knowledge_objects where status='abgeschlossen'`) === vorher
      && neg.every((v) => geschlossen(v) === 0));
    const exec = await rpc(false, 100);
    check("2.2 Ausfuehren schliesst keinen der Schutzfälle (auch nicht 400 Tage alten Bestand)",
      exec.length === 0 && neg.every((v) => geschlossen(v) === 0)
      && zahl(`select count(*) from public.knowledge_objects where status='abgeschlossen'`) === vorher);

    abschnitt("3 · Gueltige amtliche Endbelege und Admin-Semantik");
    {
      const f = familie("pos-beantwortet", {
        raw: dipRaw("pos-beantwortet", [{ id: "343001", titel: "Antwort", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("343001", { beratungsstand: "Beantwortet" })
      });
      const trocken = await rpc(true, 100);
      check("3.1 Trockenlauf meldet den belegten Vorgang mit Beweis, ohne zu schreiben",
        trocken.length === 1 && trocken[0].trockenlauf === true
        && trocken[0].vorgang_id === f.vorgang && trocken[0].geaenderte_zeilen === 0
        && trocken[0].regel === REGEL
        && /^automatik:dip-amtlich-v1\|vorgang=343001;beleg=[a-f0-9]{64};gelesen=.*;grund=beratungsstand:Beantwortet$/
          .test(trocken[0].abschluss_beleg)
        && aktiv(f.vorgang) === 1);
      const lauf = await rpc(false, 100);
      check("3.2 Ausfuehren setzt Status, aktuellen Zeitpunkt, Beleg und Automatik-Kennzeichnung",
        lauf.length === 1 && lauf[0].vorgang_id === f.vorgang && lauf[0].geaenderte_zeilen === 1
        && zahl(`select count(*) from public.knowledge_objects where id=${lit(f.koId)}
          and status='abgeschlossen' and abschluss_automatik=${lit(REGEL)}
          and abschluss_beleg=${lit(lauf[0].abschluss_beleg)}
          and abschluss_korrigiert_am is null and abschluss_korrektur_grund is null
          and abgeschlossen_am > now() - interval '2 minutes'`) === 1);
      const nochmal = await rpc(false, 100);
      check("3.3 Wiederholung ist idempotent (keine Doppelabschluesse, Beleg/Zeit unveraendert)",
        nochmal.length === 0 && zahl(`select count(*) from public.knowledge_objects
          where id=${lit(f.koId)} and abschluss_beleg=${lit(lauf[0].abschluss_beleg)}
            and abschluss_automatik=${lit(REGEL)}`) === 1);
      psql(`select * from public.helmut_vorgang_abschliessen(${lit(f.vorgang)}, 'Zweiter manueller Beleg');`);
      check("3.4 Manueller Abschluss-RPC ueberschreibt den automatischen Beleg nicht",
        zahl(`select count(*) from public.knowledge_objects where id=${lit(f.koId)}
          and abschluss_beleg=${lit(lauf[0].abschluss_beleg)}
          and abschluss_automatik=${lit(REGEL)}`) === 1);
      psql(`select * from public.helmut_vorgang_abschluss_korrigieren(
        ${lit(f.vorgang)}, 'Korrigierter Beleg', now() - interval '10 days', 'Amtlicher Nachweis');`);
      check("3.5 Ausdrueckliche Rueckdatierungs-Korrektur setzt Korrekturfelder und erhaelt das Automatikfeld",
        zahl(`select count(*) from public.knowledge_objects where id=${lit(f.koId)}
          and abschluss_beleg='Korrigierter Beleg'
          and abgeschlossen_am < now() - interval '9 days'
          and abschluss_korrigiert_am is not null
          and abschluss_korrektur_grund='Amtlicher Nachweis'
          and abschluss_automatik=${lit(REGEL)}`) === 1);
    }
    {
      const st = standFuer("343002", { type: "Gesetzgebung", beratungsstand: "Überwiesen" });
      const addon = addonData(st, "343002", [{
        verkuendungsdatum: tag, jahrgang: tag.slice(0, 4), heftnummer: "7",
        originalUrl: `https://www.recht.bund.de/eli/bund/BGBl_1/${tag.slice(0, 4)}/7`
      }]);
      const f = familie("pos-verkuendung", {
        koOpt: { status: "update", tage: 200 },
        raw: dipRaw("pos-verkuendung", [{ id: "343002", titel: "Gesetz", vorgangstyp: "Gesetzgebung" }]),
        stand: st, extraStore: [addon]
      });
      const lauf = await rpc(false, 100);
      check("3.6 Gueltiger BGBl-Verkündungsbeleg schliesst WP21-Gesetzgebung",
        lauf.length === 1 && lauf[0].vorgang_id === f.vorgang
        && lauf[0].abschluss_beleg.includes(`grund=verkuendung:${tag}:${tag.slice(0, 4)}/7`)
        && geschlossen(f.vorgang) === 1);
    }
    {
      const f = familie("pos-verkuendet-ohne-addon", {
        raw: dipRaw("pos-verkuendet-ohne-addon", [{ id: "343003", titel: "Verkündet", vorgangstyp: "Gesetzgebung" }]),
        stand: standFuer("343003", { type: "Gesetzgebung", beratungsstand: "Verkündet" })
      });
      const lauf = await rpc(false, 100);
      check("3.7 Expliziter DIP-Beratungsstand Verkündet ist belegt",
        lauf.length === 1 && lauf[0].vorgang_id === f.vorgang
        && lauf[0].abschluss_beleg.includes("grund=beratungsstand:Verkündet")
        && geschlossen(f.vorgang) === 1);
    }
    {
      const f = familie("pos-familie", {
        ko2: { status: "neu", us: "complete", tage: 400 },
        raw: dipRaw("pos-familie", [{ id: "343004", titel: "Familie", vorgangstyp: "Antrag" }]),
        stand: standFuer("343004", { type: "Antrag", beratungsstand: "Abgeschlossen" })
      });
      const lauf = await rpc(false, 100);
      check("3.8 Vorgangsfamilie wird gemeinsam atomar abgeschlossen",
        lauf.length === 1 && lauf[0].vorgang_id === f.vorgang && lauf[0].geaenderte_zeilen === 2
        && zahl(`select count(*) from public.knowledge_objects where vorgang_id=${lit(f.vorgang)}
          and status='abgeschlossen' and abschluss_automatik=${lit(REGEL)}`) === 2);
    }
    {
      const f = familie("pos-manuell", {
        raw: dipRaw("pos-manuell", [{ id: "343005", titel: "Manuell", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("343005")
      });
      psql(`select * from public.helmut_vorgang_abschliessen(${lit(f.vorgang)}, 'Manuell');`);
      const trocken = await rpc(true, 100);
      const lauf = await rpc(false, 100);
      check("3.9 Manueller Abschluss setzt keine Automatik-Kennzeichnung und bleibt unangetastet",
        trocken.length === 0 && lauf.length === 0
        && zahl(`select count(*) from public.knowledge_objects where id=${lit(f.koId)}
          and status='abgeschlossen' and abschluss_beleg='Manuell'
          and abschluss_automatik is null`) === 1);
    }
    {
      const f = familie("pos-dokumentdatum-null", {
        raw: dipRaw("pos-dokumentdatum-null",
          [{ id: "343006", titel: "Ohne Datum", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("343006", { beratungsstand: "Beantwortet", dokumentdatum: null })
      });
      const lauf = await rpc(false, 100);
      check("3.10 Kanonisches JSON-null im optionalen Dokumentdatum bleibt gueltiger Endbeleg",
        lauf.length === 1 && lauf[0].vorgang_id === f.vorgang
        && lauf[0].abschluss_beleg.includes("grund=beratungsstand:Beantwortet")
        && geschlossen(f.vorgang) === 1);
    }

    abschnitt("4 · Batchgrenzen und Determinismus");
    {
      const fam = [];
      for (const n of [1, 2, 3]) {
        const name = `pos-batch-${n}`;
        const dipId = `34400${n}`;
        fam.push(familie(name, {
          raw: dipRaw(name, [{ id: dipId, titel: name, vorgangstyp: "Kleine Anfrage" }]),
          stand: standFuer(dipId)
        }).vorgang);
      }
      const d = await rpc(true, 2);
      const e1 = await rpc(false, 2);
      const erwartet = [...fam.slice(0, 2)].sort();
      check("4.1 p_max_vorgaenge begrenzt trocken und ausfuehrend deterministisch",
        d.length === 2 && e1.length === 2
        && e1.map((r) => r.vorgang_id).sort().join(",") === erwartet.join(",")
        && fam.slice(0, 2).every((v) => geschlossen(v) === 1) && aktiv(fam[2]) === 1);
      const e2 = await rpc(false, 2);
      const e3 = await rpc(false, 2);
      check("4.2 Folgebatch schliesst den Rest, danach 0",
        e2.length === 1 && e2[0].vorgang_id === fam[2] && e3.length === 0
        && fam.every((v) => geschlossen(v) === 1));
    }

    abschnitt("5 · Atomaritaet und Nebenlaeufigkeit");
    {
      const fA = familie("pos-rollback-a", {
        raw: dipRaw("pos-rollback-a", [{ id: "345001", titel: "RB A", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("345001")
      }).vorgang;
      const fB = familie("pos-rollback-b", {
        raw: dipRaw("pos-rollback-b", [{ id: "345002", titel: "RB B", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("345002")
      }).vorgang;
      psql(`create or replace function public.test_ko_rb_block() returns trigger language plpgsql as $$
        begin
          if new.vorgang_id = ${lit(fB)} then raise exception 'synthetischer-rollback'; end if;
          return new;
        end $$;
        create trigger test_ko_rb_block before update on public.knowledge_objects
          for each row execute function public.test_ko_rb_block();`);
      const r = psqlFehler(`select * from public.helmut_ko_automatisch_abschliessen(false, 100, 'main');`,
        { role: "service_role" });
      psql(`drop trigger if exists test_ko_rb_block on public.knowledge_objects;
        drop function if exists public.test_ko_rb_block();`);
      check("5.1 Fehler mitten im Batch rollt den gesamten Batch zurueck",
        /synthetischer-rollback/.test(r.fehler || "") && aktiv(fA) === 1 && aktiv(fB) === 1
        && geschlossen(fA) === 0 && geschlossen(fB) === 0);
      const lauf = await rpc(false, 100);
      check("5.2 Nach Ende der Stoerung werden beide Familien abgeschlossen",
        lauf.length === 2 && geschlossen(fA) === 1 && geschlossen(fB) === 1);
    }
    {
      const f = familie("pos-konkurrenz", {
        raw: dipRaw("pos-konkurrenz", [{ id: "346001", titel: "Konkurrenz", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("346001")
      }).vorgang;
      const env = { PATH: process.env.PATH, LANG: "C", TZ: "UTC",
        ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) };
      const sqlText = `set role service_role; select count(*)::text from public.helmut_ko_automatisch_abschliessen(false, 100, 'main');`;
      const [a, b] = await Promise.all([
        startePsql(env, sqlText).promise,
        startePsql(env, sqlText).promise
      ]);
      const summe = (a.code === 0 ? Number(a.out) : NaN) + (b.code === 0 ? Number(b.out) : NaN);
      check("5.3 Zwei gleichzeitige Laeufe schliessen genau einmal (advisory Sperre, keine Doppel)",
        a.code === 0 && b.code === 0 && summe === 1 && geschlossen(f) === 1,
        `codes=${a.code}/${b.code} out=${a.out}/${b.out} err=${a.err}/${b.err}`);
    }
    {
      const f = familie("pos-quellenfassung-race", {
        raw: dipRaw("pos-quellenfassung-race", [{ id: "346002", titel: "Quellenfassung Race", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("346002")
      });
      const archivId = `main-rohstand-${f.rawId.slice(3)}-${h64("archiv-race")}`;
      psql(`insert into public.helmut_store(id, data) values (${lit(archivId)}, ${jsonb({ version: 1 })});`);
      const env = { PATH: process.env.PATH, LANG: "C", TZ: "UTC",
        ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) };
      const sitzung = oeffneSitzung(env);
      await sitzung.sende(`begin; set local role service_role;
        insert into public.helmut_ko_quellenfassungen
          (knowledge_object_id, ko_version, raw_document_id, raw_source_version_id,
           raw_source_version_sha256, quellen_count, manifest_sha256)
        values (${lit(f.koId)}, 1, ${lit(f.rawId)}, ${lit(archivId)}, ${lit(h64("man"))}, 1, ${lit(h64("man"))})`);
      const lauf = startePsql(env,
        `set role service_role; select count(*)::text from public.helmut_ko_automatisch_abschliessen(false, 100, 'main');`);
      await new Promise((resolve) => setTimeout(resolve, 500));
      check("5.4 Lauf wartet auf offene Quellenfassungs-Transaktion (Advisory-Lock)",
        lauf.done === false);
      await sitzung.sende("commit");
      const r = await lauf.promise;
      await sitzung.schliessen();
      check("5.5 Danach wird der Vorgang wegen vorhandener Quellenfassung nicht abgeschlossen",
        r.code === 0 && r.out === "0" && aktiv(f.vorgang) === 1 && geschlossen(f.vorgang) === 0);
    }
    {
      const vgW = "vg-writer-lock";
      const koW = `ko-${vgW}`;
      const rohW = rid("writer-lock-raw");
      const urlW = "https://example.invalid/writer-lock";
      const pubW = DIP_PUBLISHED_AT;
      insertKo(koW, vgW, { status: "neu", us: "complete", tage: 10 });
      psql(`update public.knowledge_objects set ko_version=2, source_document_count=1 where id=${lit(koW)};`);
      psql(`insert into public.raw_documents(id, source_id, source_type, title, url, canonical_url,
          document_type, published_at, raw)
        values (${lit(rohW)}, 'synthetic', 'ministry', 'Writer Titel', ${lit(urlW)}, ${lit(urlW)},
          'Dokument', ${lit(pubW)}::timestamptz, '{}'::jsonb);`);
      link(koW, rohW);
      const standHashW = psql(`select encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
          ${lit(rohW)}, ${lit(urlW)}, ${lit(urlW)}, 'Writer Titel', 'Writer Text',
          to_char(${lit(pubW)}::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'Quelle', '{}'::jsonb)), 'UTF8')), 'hex');`);
      const archivIdW = `main-rohstand-${rohW.slice(3)}-${standHashW}`;
      const archivDataW = JSON.parse(psql(`select jsonb_build_object(
          'version', 1, 'quellenHash', ${lit(standHashW)},
          'dokument', jsonb_build_object(
            'id', ${lit(rohW)}, 'url', ${lit(urlW)}, 'canonical_url', ${lit(urlW)},
            'title', 'Writer Titel', 'summary', 'Writer Text',
            'published_at', ${lit(pubW)}::timestamptz, 'source_name', 'Quelle', 'raw', '{}'::jsonb))::text;`));
      const vollHashW = psql(`select encode(sha256(convert_to(public.helmut_quellenfassung_json(${jsonb(archivDataW)}), 'UTF8')), 'hex');`);
      psql(`insert into public.helmut_store(id, data) values (${lit(archivIdW)}, ${jsonb(archivDataW)});`);
      const manifestW = [{ raw_document_id: rohW, raw_source_version_id: archivIdW,
        raw_source_version_sha256: vollHashW }];
      const manifestHashW = psql(`select encode(sha256(convert_to(public.helmut_quellenfassung_json(${jsonb(manifestW)}), 'UTF8')), 'hex');`);
      psql(`insert into public.helmut_ko_quellenfassungen
        (knowledge_object_id, ko_version, raw_document_id, raw_source_version_id,
         raw_source_version_sha256, quellen_count, manifest_sha256)
        values (${lit(koW)}, 1, ${lit(rohW)}, ${lit(archivIdW)}, ${lit(vollHashW)}, 1, ${lit(manifestHashW)});`);
      const fAuto = familie("pos-writer-auto", {
        raw: dipRaw("pos-writer-auto", [{ id: "347001", titel: "Writer Auto", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("347001")
      });
      psql(`create or replace function public.test_quellenfassung_delay() returns trigger language plpgsql as $$
        begin
          if new.knowledge_object_id = ${lit(koW)} and new.ko_version = 2 then perform pg_sleep(1.5); end if;
          return new;
        end $$;
        create trigger aaa_test_quellenfassung_delay before insert on public.helmut_ko_quellenfassungen
          for each row execute function public.test_quellenfassung_delay();`);
      const env = { PATH: process.env.PATH, LANG: "C", TZ: "UTC",
        ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) };
      const linksW = [{ knowledge_object_id: koW, raw_document_id: rohW,
        raw_source_version_id: archivIdW, raw_source_version_sha256: vollHashW }];
      const schreiber = startePsql(env,
        `set role service_role; select public.helmut_ko_quellen_verknuepfe(${jsonb(linksW)}, ${jsonb({ [koW]: 2 })}, ${jsonb(linksW)});`);
      let schlaeft = false;
      const ende = Date.now() + 8000;
      while (Date.now() < ende) {
        if (Number(psql(`select count(*) from pg_stat_activity
          where query ilike '%helmut_ko_quellen_verknuepfe%' and wait_event='PgSleep'
            and pid <> pg_backend_pid()`)) > 0) {
          schlaeft = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const autoLauf = startePsql(env,
        `set role service_role; select count(*)::text from public.helmut_ko_automatisch_abschliessen(false, 100, 'main');`);
      const [wr, ar] = await Promise.all([schreiber.promise, autoLauf.promise]);
      psql(`drop trigger if exists aaa_test_quellenfassung_delay on public.helmut_ko_quellenfassungen;
        drop function if exists public.test_quellenfassung_delay();`);
      check("5.6 Kein Deadlock mit realem Fassungs-Schreiber (erst Tabellen-DML, dann Fassungs-Insert)",
        schlaeft && wr.code === 0 && ar.code === 0 && !/deadlock/i.test(`${wr.err} ${ar.err}`)
        && zahl(`select count(*) from public.helmut_ko_quellenfassungen
          where knowledge_object_id=${lit(koW)} and ko_version=2`) === 1
        && geschlossen(fAuto.vorgang) === 1,
        `schreibt=${wr.code}/${wr.out}/${wr.err} automatik=${ar.code}/${ar.out}/${ar.err} sleep=${schlaeft}`);
    }
    {
      const vgK = "vg-breg-writer";
      const koK = `ko-${vgK}`;
      const rawK = rid("breg-writer-raw");
      const urlK = "https://www.bundesregierung.de/breg-de/aktuelles/synthetischer-test-123456";
      const canonicalK = "https://bundesregierung.de/breg-de/aktuelles/synthetischer-test-123456";
      const bregPub = new Date(Date.now() - 7200000).toISOString();
      const bregArchivPub = new Date(Date.now() - 3600000).toISOString();
      const bregTitle = "Synthetischer BReg-Originaltext";
      const bregSummary = "Synthetischer BReg-Originalauszug fuer den Nebenlaeufigkeitstest, ausreichend lang.";
      psql(`insert into public.raw_documents(id, source_id, source_name, source_type, link_type,
          title, summary, url, canonical_url, published_at, raw)
        values (${lit(rawK)}, 'process-gesetzentwurf-arbeit-soziales', 'bundesregierung.de',
          'ministry', 'direct', ${lit(bregTitle)}, '', ${lit(urlK)}, ${lit(canonicalK)},
          ${lit(bregPub)}::timestamptz, '{}'::jsonb);`);
      const dK = {
        id: rawK, url: urlK, canonical_url: canonicalK, title: bregTitle, summary: bregSummary,
        published_at: bregArchivPub, source_name: "Bundesregierung", source_id: "bundesregierung",
        source_type: "ministry", link_type: "direct", raw: { retrievalPathId: "rp-bundesregierung" }
      };
      const standHashK = psql(`select encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
          ${lit(dK.id)}, ${lit(dK.url)}, ${lit(dK.canonical_url)}, ${lit(dK.title)}, ${lit(dK.summary)},
          to_char(${lit(dK.published_at)}::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          ${lit(dK.source_name)}, ${jsonb(dK.raw)})), 'UTF8')), 'hex');`);
      const archivK = { version: 1, quellenHash: standHashK, dokument: dK };
      const archivIdK = `main-rohstand-${rawK.slice(3)}-${standHashK}`;
      const vollHashK = psql(`select encode(sha256(convert_to(public.helmut_quellenfassung_json(${jsonb(archivK)}), 'UTF8')), 'hex');`);
      psql(`insert into public.helmut_store(id, data) values (${lit(archivIdK)}, ${jsonb(archivK)});`);
      const bregSha = crypto.createHash("sha256").update(bregSummary, "utf8").digest("hex");
      const pKo = {
        id: koK, vorgang_id: vgK, ko_version: 1, status: "neu",
        understanding_status: "complete", source_document_count: 1, headline: "BReg Test"
      };
      const pLinks = [{ knowledge_object_id: koK, raw_document_id: rawK,
        raw_source_version_id: archivIdK, raw_source_version_sha256: vollHashK,
        breg_originalauszug_sha256: bregSha }];
      psql(`insert into public.helmut_verstehen_reservierungen
        (vorgang_id, besitzer, fencing, lease_bis, zustand, ergebnis_hash)
        values (${lit(vgK)}, 'tester', 1, now() + interval '5 minutes', 'modell-laeuft', null);`);
      const fAutoK = familie("pos-breg-auto", {
        raw: dipRaw("pos-breg-auto", [{ id: "348001", titel: "BReg Auto", vorgangstyp: "Kleine Anfrage" }]),
        stand: standFuer("348001")
      });
      psql(`create or replace function public.test_breg_delay() returns trigger language plpgsql as $$
        begin
          if new.vorgang_id = ${lit(vgK)} and new.zustand = 'fertig' then perform pg_sleep(1.5); end if;
          return new;
        end $$;
        create trigger aaa_test_breg_delay after update on public.helmut_verstehen_reservierungen
          for each row execute function public.test_breg_delay();`);
      const env = { PATH: process.env.PATH, LANG: "C", TZ: "UTC",
        ...(cfg.passwort ? { PGPASSWORD: cfg.passwort } : {}) };
      const schreiberK = startePsql(env,
        `set role service_role; select public.helmut_verstehen_speichere_mit_breg_fassung(
          ${lit(vgK)}, 'tester', 1, ${jsonb(pKo)}, ${lit(h64("breg-result"))}, ${jsonb(pLinks)});`);
      let schlaeftK = false;
      const endeK = Date.now() + 8000;
      while (Date.now() < endeK) {
        if (Number(psql(`select count(*) from pg_stat_activity
          where query ilike '%helmut_verstehen_speichere_mit_breg_fassung%' and wait_event='PgSleep'
            and pid <> pg_backend_pid()`)) > 0) {
          schlaeftK = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const autoLaufK = startePsql(env,
        `set role service_role; select count(*)::text from public.helmut_ko_automatisch_abschliessen(false, 100, 'main');`);
      const [wrK, arK] = await Promise.all([schreiberK.promise, autoLaufK.promise]);
      psql(`drop trigger if exists aaa_test_breg_delay on public.helmut_verstehen_reservierungen;
        drop function if exists public.test_breg_delay();`);
      check("5.7 Kein Deadlock mit realem BReg-Fassungs-Schreiber (CAS-DML vor Shared-Lock)",
        schlaeftK && wrK.code === 0 && arK.code === 0 && !/deadlock/i.test(`${wrK.err} ${arK.err}`)
        && wrK.out === "gespeichert" && arK.out === "1"
        && zahl(`select count(*) from public.helmut_ko_quellenfassungen
          where knowledge_object_id=${lit(koK)} and ko_version=1`) === 1
        && geschlossen(fAutoK.vorgang) === 1,
        `breg=${wrK.code}/${wrK.out}/${wrK.err} automatik=${arK.code}/${arK.out}/${arK.err} sleep=${schlaeftK}`);
    }

    abschnitt("6 · Rollback und Wiederanwendung");
    {
      const vorRollback = zahl(`select count(*) from public.knowledge_objects where status='abgeschlossen' and abschluss_automatik=${lit(REGEL)}`);
      psql(null, { datei: rollback });
      const einmal = zahl(`select count(*) from pg_proc where pronamespace='public'::regnamespace
        and proname in ('helmut_ko_automatisch_abschliessen','helmut_ko_dip_abschlussbeleg',
          'helmut_ko_dip_quellfelder_hash_v2','helmut_ko_quellenfassung_sperre')`) === 0
        && zahl(`select count(*) from pg_proc where pronamespace='public'::regnamespace
          and proname like '%_ohne_sperre'`) === 0
        && psql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
          and p.proname in ('helmut_ko_quellen_verknuepfe','helmut_verstehen_speichere_mit_direktfassung',
            'helmut_verstehen_speichere_mit_breg_fassung')
          and position('7420261227' in p.prosrc) = 0`) === "3"
        && zahl(`select count(*) from pg_trigger where tgrelid='public.helmut_ko_quellenfassungen'::regclass
          and tgname='helmut_ko_quellenfassung_sperre' and not tgisinternal`) === 0
        && zahl(`select count(*) from information_schema.columns where table_schema='public'
          and table_name='knowledge_objects' and column_name='abschluss_automatik'`) === 0;
      let nochmal = false;
      try { psql(null, { datei: rollback }); nochmal = true; } catch { nochmal = false; }
      check("6.1 Rollback entfernt Automatikfunktionen/-spalte, laesst Abschlussdaten und Retention-RPCs bestehen",
        einmal && nochmal
        && zahl(`select count(*) from public.knowledge_objects where status='abgeschlossen'
          and btrim(coalesce(abschluss_beleg,''))<>''`) >= vorRollback
        && zahl(`select count(*) from pg_proc where pronamespace='public'::regnamespace
          and proname in ('helmut_vorgang_abschliessen','helmut_vorgang_abschluss_korrigieren')`) === 2);
      let reapply = false;
      try { psql(null, { datei: migration }); reapply = true; } catch { reapply = false; }
      check("6.2 Erneute Anwendung nach Rollback erfolgreich",
        reapply && zahl(`select count(*) from pg_proc where pronamespace='public'::regnamespace
          and proname in ('helmut_ko_automatisch_abschliessen','helmut_ko_dip_abschlussbeleg',
            'helmut_ko_dip_quellfelder_hash_v2','helmut_ko_quellenfassung_sperre')`) === 4
        && zahl(`select count(*) from pg_proc where pronamespace='public'::regnamespace
          and proname like '%_ohne_sperre'`) === 0
        && psql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
          and p.proname in ('helmut_ko_quellen_verknuepfe','helmut_verstehen_speichere_mit_direktfassung',
            'helmut_verstehen_speichere_mit_breg_fassung')
          and not p.prosecdef and position('pg_advisory_xact_lock_shared(7420261227' in p.prosrc) > 0`) === "3"
        && zahl(`select count(*) from pg_trigger where tgrelid='public.helmut_ko_quellenfassungen'::regclass
          and tgname='helmut_ko_quellenfassung_sperre' and not tgisinternal`) === 1
        && zahl(`select count(*) from information_schema.columns where table_schema='public'
          and table_name='knowledge_objects' and column_name='abschluss_automatik'`) === 1);
    }
  } finally {
    if (angelegt) P.datenbankEntfernen(cfg, db);
  }
  console.log(`\nPASS ${pass}  FAIL ${fail}`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
