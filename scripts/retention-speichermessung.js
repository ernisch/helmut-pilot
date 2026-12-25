"use strict";

// Lokale Speichermessung für die Retention (synthetische Daten, keine Production).
// Erzeugt eine kurzlebige Datenbank mit produktionsähnlichen Zeilenmengen,
// misst Tabellen/Index/TOAST/WAL/DB vor und nach der Bereinigung, prüft die
// Wiederverwendbarkeit über VACUUM/pg_freespace und simuliert 90 Tage mit
// gleichbleibender Nutzerzahl (Tageszugänge + täglicher Retention-Lauf).
//
// Aufruf (nur lokaler Prüfstand):
//   HELMUT_TEST_PG_HOST=127.0.0.1 HELMUT_TEST_PG_PORT=<port> HELMUT_TEST_PG_USER=postgres \
//     node scripts/lokal.js -- node scripts/retention-speichermessung.js
// Optionale Verkleinerung für schnelle Zwischenläufe: HELMUT_MESSUNG_FAKTOR=0.05

const P = require("./retention-pruefstand");

const FAKTOR = (() => {
  const n = Number(process.env.HELMUT_MESSUNG_FAKTOR || "1");
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : 1;
})();
const n = (wert) => Math.max(1, Math.round(wert * FAKTOR));
const SQL_KLASSEN = [
  "source_crawl_telemetry", "gate_shadow_events", "process_runs", "crawl_runs",
  "briefings", "llm_usage", "verstehen_artikelinhalte", "knowledge_objects", "raw_documents",
  "helmut_store_quellenplan", "helmut_store_rohstand", "helmut_store_dipstand",
  "helmut_store_dipverkuendung", "helmut_store_bt_terminstand", "helmut_store_bt_originalteil",
  "helmut_store_bt_listennachweis", "helmut_store_quellenfaelligkeit", "helmut_store_artikelkontext"
];
const KB = 1024;
const json = (v) => JSON.stringify(v);

function seed(cfg, db) {
  const t = `now()`;
  const hex = (expr) => `lpad(to_hex(${expr}),64,'0')`;
  const aktiveLinks = Math.min(n(2000), n(16000), n(35000));
  const alteLinks = Math.min(n(3000), n(4000), n(35000) - aktiveLinks);
  // Telemetrie / Protokolle
  P.psql(cfg, db, `
    insert into public.profiles(id, email, name) values
      ('mandat-a', 'a@example.invalid', 'Mandat A'),
      ('mandat-b', 'b@example.invalid', 'Mandat B')
      on conflict (id) do nothing;
    insert into public.source_crawl_telemetry(created_at)
      select ${t} - make_interval(days => 15 + (i % 75)) from generate_series(1, ${n(90000)}) i;
    insert into public.source_crawl_telemetry(created_at)
      select ${t} - make_interval(days => 1 + (i % 13)) from generate_series(1, ${n(10000)}) i;
    insert into public.gate_shadow_events(created_at, gate_decision, raw_document_id)
      select ${t} - make_interval(days => 15 + (i % 80)), 'parken', 'rd-x'
        from generate_series(1, ${n(130000)}) i;
    insert into public.gate_shadow_events(created_at, gate_decision, raw_document_id)
      select ${t} - make_interval(days => 1 + (i % 13)), 'parken', 'rd-x'
        from generate_series(1, ${n(21281)}) i;
    insert into public.process_runs(run_id, process, status, started_at, finished_at, created_at)
      select 'alt-'||i, 'warteschlange-crawl', 'success', ${t} - make_interval(days => 15 + (i % 70)),
        ${t} - make_interval(days => 15 + (i % 70)), ${t} - make_interval(days => 15 + (i % 70))
        from generate_series(1, ${n(5000)}) i;
    insert into public.process_runs(run_id, process, status, started_at, finished_at, created_at)
      select 'neu-'||i, 'warteschlange-crawl', 'success', ${t} - make_interval(days => 1 + (i % 13)),
        ${t} - make_interval(days => 1 + (i % 13)), ${t} - make_interval(days => 1 + (i % 13))
        from generate_series(1, ${n(1000)}) i;
    insert into public.process_runs(run_id, process, status, created_at)
      values ('laufend-alt','warteschlange-crawl','running', ${t} - interval '100 days');
    insert into public.crawl_runs(created_at)
      select ${t} - make_interval(days => 15 + (i % 60)) from generate_series(1, ${n(800)}) i;
    insert into public.crawl_runs(created_at)
      select ${t} - make_interval(days => 1 + (i % 13)) from generate_series(1, ${n(200)}) i;
    insert into public.llm_usage(id, created_at)
      select 'llm-alt-'||i, ${t} - make_interval(days => 370 + (i % 200)) from generate_series(1, ${n(400)}) i;
    insert into public.llm_usage(id, created_at)
      select 'llm-neu-'||i, ${t} - make_interval(days => 1 + (i % 300)) from generate_series(1, ${n(1600)}) i;
    insert into public.briefings(id, user_id, slot, generated_at, created_at, payload)
      select 'bf-alt-'||i, case when i % 2 = 0 then 'mandat-a' else 'mandat-b' end,
        'mandatsbriefing', ${t} - make_interval(days => 31 + (i % 40)),
        ${t} - make_interval(days => 31 + (i % 40)), '{}'::jsonb
        from generate_series(1, ${n(250)}) i;
    insert into public.briefings(id, user_id, slot, generated_at, created_at, payload)
      select 'bf-neu-'||i, case when i % 2 = 0 then 'mandat-a' else 'mandat-b' end,
        'mandatsbriefing', ${t} - make_interval(days => 1 + (i % 29)),
        ${t} - make_interval(days => 1 + (i % 29)), '{}'::jsonb
        from generate_series(1, ${n(83)}) i;
  `);
  // Rohdokumente (50k) inkl. Textgrößen; KOs (20k) und Verknüpfungen.
  P.psql(cfg, db, `
    insert into public.raw_documents(id, title, summary, url, source_id, raw, created_at, retrieved_at)
      select 'rd-' || ${hex("i")}, 'Synthetischer Titel ' || i,
        repeat('A', 800) || ' synthetischer Auszug ' || i,
        'https://example.invalid/artikel/' || i, 'synthetisch',
        jsonb_build_object('text', repeat('B', 600), 'originalUrl', 'https://example.invalid/' || i),
        case when i <= 35000 then ${t} - make_interval(days => 31 + (i % 140))
             else ${t} - make_interval(days => 1 + (i % 29)) end,
        case when i <= 35000 then ${t} - make_interval(days => 31 + (i % 140))
             else ${t} - make_interval(days => 1 + (i % 29)) end
      from generate_series(1, ${n(50000)}) i;
    insert into public.document_findings(raw_document_id, source_id, original_url, found_at, created_at)
      select 'rd-' || ${hex("i")}, 'synthetisch', 'https://example.invalid/f/' || i,
        ${t} - make_interval(days => 40), ${t} - make_interval(days => 40)
      from generate_series(1, ${n(10000)}) i;
    insert into public.knowledge_objects
      (id, vorgang_id, ko_version, headline, was_ist_passiert, warum_wichtig, status,
       understanding_status, created_at, updated_at)
      select 'ko-aktiv-' || i, 'vg-aktiv-' || i, 1, 'Synthetischer Vorgang ' || i,
        repeat('C', 700) || ' ' || i, repeat('D', 300), 'neu', 'complete',
        ${t} - make_interval(days => 30 + (i % 300)), ${t} - make_interval(days => 30 + (i % 300))
      from generate_series(1, ${n(16000)}) i;
    insert into public.knowledge_objects
      (id, vorgang_id, ko_version, headline, was_ist_passiert, warum_wichtig, status,
       understanding_status, created_at, updated_at, abgeschlossen_am, abschluss_beleg)
      select 'ko-alt-' || i, 'vg-alt-' || i, 1, 'Synthetisch abgeschlossen ' || i,
        repeat('E', 600) || ' ' || i, repeat('F', 200), 'abgeschlossen', 'complete',
        ${t} - make_interval(days => 31 + (i % 160)), ${t} - make_interval(days => 31 + (i % 160)),
        ${t} - make_interval(days => 31 + (i % 160)), 'Synthetischer Abschlussbeleg'
      from generate_series(1, ${n(4000)}) i;
    insert into public.ko_document_links(knowledge_object_id, raw_document_id)
      select 'ko-aktiv-' || i, 'rd-' || ${hex("i")} from generate_series(1, ${aktiveLinks}) i;
    insert into public.ko_document_links(knowledge_object_id, raw_document_id)
      select 'ko-alt-' || j, 'rd-' || ${hex("(" + aktiveLinks + " + j)")}
        from generate_series(1, ${Math.max(0, alteLinks)}) j;
  `);
  // Queue + Outbox (45k Jobs, 40k+ Outbox)
  P.psql(cfg, db, `
    insert into public.helmut_jobs
      (id, job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
       created_at, updated_at, due_at, first_due_at, finished_at)
      select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'source_fetch',
        'alt-job-' || i, 'alt', '{}'::jsonb, 'erledigt', 1, 3,
        ${t} - make_interval(days => 15 + (i % 30)), ${t} - make_interval(days => 15 + (i % 30)),
        ${t} - make_interval(days => 15 + (i % 30)), ${t} - make_interval(days => 15 + (i % 30)),
        ${t} - make_interval(days => 15 + (i % 30))
      from generate_series(1, ${n(40000)}) i;
    insert into public.helmut_job_outbox(job_id, status)
      select ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, 'bestaetigt'
      from generate_series(1, ${n(40000)}) i;
    insert into public.helmut_jobs
      (id, job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
       created_at, updated_at, due_at, first_due_at, finished_at)
      select ('00000000-0000-4000-8000-' || lpad((100000 + i)::text, 12, '0'))::uuid, 'source_fetch',
        'neu-job-' || i, 'neu', '{}'::jsonb, 'erledigt', 1, 3,
        ${t} - make_interval(days => 1 + (i % 13)), ${t} - make_interval(days => 1 + (i % 13)),
        ${t} - make_interval(days => 1 + (i % 13)), ${t} - make_interval(days => 1 + (i % 13)),
        ${t} - make_interval(days => 1 + (i % 13))
      from generate_series(1, ${n(4400)}) i;
    insert into public.helmut_jobs
      (id, job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
       created_at, updated_at, due_at, first_due_at, last_error)
      select ('00000000-0000-4000-8000-' || lpad((200000 + i)::text, 12, '0'))::uuid, 'source_fetch',
        'fehler-job-' || i, 'alt', '{}'::jsonb, 'fehlgeschlagen', 3, 3,
        ${t} - make_interval(days => 40), ${t} - make_interval(days => 40),
        ${t} - make_interval(days => 40), ${t} - make_interval(days => 40), 'synthetisch'
      from generate_series(1, ${n(100)}) i;
    insert into public.helmut_jobs
      (id, job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
       created_at, updated_at, due_at, first_due_at, last_error)
      select ('00000000-0000-4000-8000-' || lpad((300000 + i)::text, 12, '0'))::uuid, 'source_fetch',
        'wartend-job-' || i, 'alt', '{}'::jsonb, 'wartend', 0, 3,
        ${t} - make_interval(days => 30), ${t} - make_interval(days => 30),
        ${t} - make_interval(days => 30), ${t} - make_interval(days => 30), null
      from generate_series(1, ${n(400)}) i;
    insert into public.helmut_jobs
      (id, job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
       created_at, updated_at, due_at, first_due_at, lease_owner, lease_expires_at)
      select ('00000000-0000-4000-8000-' || lpad((400000 + i)::text, 12, '0'))::uuid, 'source_fetch',
        'laufend-job-' || i, 'alt', '{}'::jsonb, 'laeuft', 1, 3,
        ${t} - make_interval(days => 30), ${t} - make_interval(days => 30),
        ${t} - make_interval(days => 30), ${t} - make_interval(days => 30), 'worker', ${t} + interval '5 minutes'
      from generate_series(1, ${n(100)}) i;
  `);
  // helmut_store-Snapshots (produktionsnahe Verteilung)
  P.psql(cfg, db, `
    insert into public.helmut_store(id, data, updated_at)
      select 'main-rohstand-' || ${hex("(60000 + i)")} || '-' || repeat('a',64),
        jsonb_build_object('version', 1, 'dokument', jsonb_build_object('id', 'rd-' || ${hex("(60000 + i)")},
          'title', 'Alt', 'summary', repeat('G', 800))),
        ${t} - make_interval(days => 31 + (i % 200))
      from generate_series(1, ${n(27100)}) i;
    insert into public.helmut_store(id, data, updated_at)
      select 'main-rohstand-' || ${hex("(100000 + i)")} || '-' || repeat('b',64),
        jsonb_build_object('version', 1), ${t} - make_interval(days => 45)
      from generate_series(1, ${n(100)}) i;
    insert into public.raw_documents(id, title, summary, raw, created_at, retrieved_at)
      select 'rd-' || ${hex("(100000 + i)")}, 'Geschützt ' || i, repeat('H', 400),
        '{}'::jsonb, ${t} - make_interval(days => 45), ${t} - make_interval(days => 45)
      from generate_series(1, ${n(100)}) i;
    insert into public.knowledge_objects
      (id, vorgang_id, status, understanding_status, created_at, updated_at)
      select 'ko-quelle-' || i, 'vg-quelle-' || i, 'neu', 'complete',
        ${t} - make_interval(days => 45), ${t} - make_interval(days => 45)
      from generate_series(1, ${n(100)}) i;
    insert into public.ko_document_links(knowledge_object_id, raw_document_id)
      select 'ko-quelle-' || i, 'rd-' || ${hex("(100000 + i)")}
      from generate_series(1, ${n(100)}) i;
    insert into public.helmut_ko_quellenfassungen
      (knowledge_object_id, ko_version, raw_document_id, raw_source_version_id,
       raw_source_version_sha256, quellen_count, manifest_sha256)
      select 'ko-quelle-' || i, 1, 'rd-' || ${hex("(100000 + i)")},
        'main-rohstand-' || ${hex("(100000 + i)")} || '-' || repeat('b',64),
        repeat('c',64), 1, repeat('c',64)
      from generate_series(1, ${n(100)}) i;
    insert into public.helmut_store(id, data, updated_at)
      select 'main-quellenfaelligkeit-00000000-0000-4000-8000-' || lpad(i::text, 12, '0'),
        '{"ergebnis":{"rohIds":[]}}'::jsonb, ${t} - make_interval(days => 40)
      from generate_series(1, ${n(6600)}) i;
    insert into public.helmut_store(id, data, updated_at)
      select 'main-quellenplan-' || to_char(('2024-06-01'::date + (i - 1)), 'YYYY-MM-DD'),
        '{"zustand":"fertig"}'::jsonb, ${t} - make_interval(days => 8)
      from generate_series(1, ${n(500)}) i;
    insert into public.helmut_store(id, data, updated_at)
      select 'main-dipstand-' || (1000 + (i % 100)) || '-' || ${hex("(200000 + i)")},
        jsonb_build_object('gelesenAm', '2026-01-01T00:00:00Z'), ${t} - make_interval(days => 40)
      from generate_series(1, ${n(500)}) i;
    insert into public.helmut_store(id, data, updated_at)
      select 'main-bt-terminstand-' || ${hex("(300000 + i)")},
        jsonb_build_object('sourceId', 'bt-' || (i % 5), 'retrievedAt', '2026-01-01T00:00:00Z'),
        ${t} - make_interval(days => 40)
      from generate_series(1, ${n(300)}) i;
    insert into public.helmut_store(id, data, updated_at)
      select 'main-artikelkontext-' || ${hex("(400000 + i)")},
        jsonb_build_object('zustand', 'belegt', 'beleg', jsonb_build_object('dokumentId', 'rd-' || ${hex("(500000 + i)")})),
        ${t} - make_interval(days => 40)
      from generate_series(1, ${n(400)}) i;
  `);
  // Reservierungs-Artikelinhalte (terminal alt vs. unbekannt geschützt)
  P.psql(cfg, db, `
    insert into public.helmut_verstehen_reservierungen
      (vorgang_id, zustand, artikel_inhalt, artikel_archiviert_am, verworfene_artikelinhalte, updated_at)
      select 'vg-res-fertig-' || i, 'fertig', repeat('I', 2000), ${t} - make_interval(days => 45), '{}', ${t} - make_interval(days => 45)
        from generate_series(1, ${n(500)}) i;
    insert into public.helmut_verstehen_reservierungen
      (vorgang_id, zustand, artikel_inhalt, artikel_archiviert_am, verworfene_artikelinhalte, updated_at)
      select 'vg-res-unbekannt-' || i, 'unbekannt', repeat('J', 2000), ${t} - make_interval(days => 45), '{}', ${t} - make_interval(days => 45)
        from generate_series(1, ${n(100)}) i;
  `);
}

function uebersicht(cfg, db) {
  const rows = P.psql(cfg, db, "select klasse||'|'||kandidaten from public.helmut_retention_uebersicht() order by klasse;");
  const jobs = P.psql(cfg, db, "select loeschbar||'|'||geschuetzt_wartend||'|'||geschuetzt_laufend||'|'||geschuetzt_fehler||'|'||zu_jung||'|'||gesamt from public.helmut_jobs_bereinigung_vorschau(14);").split("|").map(Number);
  return {
    klassen: Object.fromEntries(rows.split("\n").filter(Boolean).map((z) => {
      const [k, v] = z.split("|"); return [k, Number(v)];
    })),
    erledigteAuftraege: { loeschbar: jobs[0], wartend: jobs[1], laufend: jobs[2], fehler: jobs[3], zuJung: jobs[4], gesamt: jobs[5] }
  };
}

function bereinige(cfg, db, { maxZeilen = 1000, jetztSql = "now()" } = {}) {
  const geloescht = {};
  // Erst erledigte Aufträge (14 Tage), damit danach die über 30 Tage alten
  // auftragsgebundenen Quellenquittungen ohne Auftrag freigegeben sind.
  let jobs = 0;
  for (let runde = 0; runde < 2000; runde += 1) {
    const wert = Number(P.psql(cfg, db, `select geloescht from public.helmut_jobs_bereinigen(14, false, 5000);`));
    jobs += wert;
    if (wert < 5000) break;
  }
  geloescht.erledigte_auftraege = jobs;
  for (const klasse of SQL_KLASSEN) {
    let summe = 0;
    for (let runde = 0; runde < 2000; runde += 1) {
      const wert = Number(P.psql(cfg, db,
        `select geloescht from public.helmut_retention_bereinigen('${klasse}', false, ${maxZeilen}, ${jetztSql});`));
      summe += wert;
      if (wert < maxZeilen) break;
    }
    geloescht[klasse] = summe;
  }
  return geloescht;
}

function topTabellen(cfg, db) {
  return P.psql(cfg, db, `
    select c.relname || '|' || pg_size_pretty(pg_total_relation_size(c.oid)) || '|' || pg_total_relation_size(c.oid)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r','p')
     order by pg_total_relation_size(c.oid) desc limit 12;`)
    .split("\n").filter(Boolean)
    .map((z) => { const [name, pretty, bytes] = z.split("|"); return { name, pretty, bytes: Number(bytes) }; });
}

function simuliereTage(cfg, db, startTag, tage) {
  // Tägliche Synthetik mit gleichbleibender Nutzerzahl; Bereinigung nutzt die
  // echten SQL-Funktionen mit virtuellem p_jetzt. Die Queue-Bereinigung bildet
  // die bestehende Funktion mit demselben Predikat unter virtuellem p_jetzt ab
  // (die Produktionsfunktion verwendet now(); sie ist separat getestet).
  const script = `
    do $$
    declare
      d integer;
      v_klasse integer;
      v_now timestamptz;
      v_geloescht bigint;
      v_k bigint;
    begin
      for d in ${startTag}..${startTag + tage - 1} loop
        v_now := now() + make_interval(days => d);
        insert into public.source_crawl_telemetry(created_at)
          select v_now - (i % 60) * interval '1 minute' from generate_series(1, ${n(700)}) i;
        insert into public.gate_shadow_events(created_at, gate_decision, raw_document_id)
          select v_now - (i % 60) * interval '1 minute', 'parken', 'rd-x' from generate_series(1, ${n(1500)}) i;
        insert into public.process_runs(run_id, process, status, started_at, finished_at, created_at)
          select 'sim-' || d || '-' || i, 'warteschlange-crawl', 'success', v_now, v_now, v_now
            from generate_series(1, ${n(70)}) i;
        insert into public.crawl_runs(created_at)
          select v_now from generate_series(1, ${n(15)}) i;
        insert into public.briefings(id, user_id, slot, generated_at, created_at, payload)
          select 'sim-bf-' || d || '-' || i, case when i % 2 = 0 then 'mandat-a' else 'mandat-b' end,
            'mandatsbriefing', v_now, v_now, '{}'::jsonb from generate_series(1, ${n(4)}) i;
        insert into public.llm_usage(id, created_at)
          select 'sim-llm-' || d || '-' || i, v_now from generate_series(1, ${n(15)}) i;
        insert into public.raw_documents(id, title, summary, raw, created_at, retrieved_at)
          select 'rd-' || lpad(to_hex(1000000 + d * 1000 + i), 64, '0'), 'Sim ' || d || '-' || i,
            repeat('K', 800), jsonb_build_object('text', repeat('L', 600)), v_now, v_now
          from generate_series(1, ${n(100)}) i;
        insert into public.helmut_store(id, data, updated_at)
          select 'main-rohstand-' || lpad(to_hex(1000000 + d * 1000 + i), 64, '0') || '-' || repeat('d',64),
            jsonb_build_object('version',1,'dokument',jsonb_build_object('summary', repeat('M', 800))), v_now
          from generate_series(1, ${n(100)}) i;
        insert into public.helmut_store(id, data, updated_at)
          select 'main-quellenplan-' || to_char((v_now at time zone 'UTC')::date, 'YYYY-MM-DD'),
            '{"zustand":"fertig"}'::jsonb, v_now
          from generate_series(1, 1) i;
        insert into public.knowledge_objects
          (id, vorgang_id, status, understanding_status, created_at, updated_at, headline, was_ist_passiert,
           abgeschlossen_am, abschluss_beleg)
          select 'sim-ko-' || d || '-' || i, 'sim-vg-' || d || '-' || i, 'abgeschlossen', 'complete',
            v_now, v_now, 'Sim ' || d || '-' || i, repeat('N', 700), v_now, 'Simulationsbeleg'
          from generate_series(1, ${n(60)}) i;
        insert into public.helmut_jobs
          (id, job_type, idempotency_key, freshness_window, payload, status, attempts, max_attempts,
           created_at, updated_at, due_at, first_due_at, finished_at)
          select ('10000000-0000-4000-8000-' || lpad((d * 10000 + i)::text, 12, '0'))::uuid, 'source_fetch',
            'sim-job-' || d || '-' || i, 'sim', '{}'::jsonb, 'erledigt', 1, 3, v_now, v_now, v_now, v_now, v_now
          from generate_series(1, ${n(150)}) i;
        insert into public.helmut_job_outbox(job_id, status)
          select ('10000000-0000-4000-8000-' || lpad((d * 10000 + i)::text, 12, '0'))::uuid, 'bestaetigt'
          from generate_series(1, ${n(150)}) i;
        insert into public.helmut_verstehen_reservierungen
          (vorgang_id, zustand, artikel_inhalt, artikel_archiviert_am, updated_at)
          select 'sim-res-' || d || '-' || i, 'fertig', repeat('O', 2000), v_now, v_now
          from generate_series(1, ${n(20)}) i;
        -- Täglicher Retention-Lauf (Produktfunktionen mit virtuellem Zeitpunkt)
        for v_klasse in 1..array_length(array[${SQL_KLASSEN.map((k) => `'${k}'`).join(",")}], 1) loop
          v_k := 0;
          loop
            select geloescht into v_geloescht
              from public.helmut_retention_bereinigen(
                (array[${SQL_KLASSEN.map((k) => `'${k}'`).join(",")}])[v_klasse], false, 5000, v_now);
            v_k := v_k + coalesce(v_geloescht, 0);
            exit when coalesce(v_geloescht, 0) < 5000;
          end loop;
        end loop;
        -- Queue-Predikat der bestehenden Funktion (Status erledigt, 14 Tage) unter virtuellem now
        delete from public.helmut_jobs
          where status = 'erledigt' and finished_at < v_now - interval '14 days';
      end loop;
    end $$;
  `;
  P.psql(cfg, db, script, { timeout: 10 * 60 * 1000 });
}

async function main() {
  const cfg = P.konfiguration();
  if (!cfg) {
    console.error("OFFEN: HELMUT_TEST_PG_HOST fehlt; lokale Retention-Speichermessung nur gegen isolierte lokale PostgreSQL.");
    process.exit(2);
  }
  const db = P.neueKennung("helmut_retention_messung");
  const bericht = { faktor: FAKTOR, datenbank: db, zeit: new Date().toISOString() };
  let angelegt = false;
  try {
    console.error("Lege synthetische Messdatenbank an und wende Schema/Migrationen an …");
    P.datenbankAnlegen(cfg, db);
    angelegt = true;
    console.error(`Seed (Faktor ${FAKTOR}) …`);
    const t0 = Date.now();
    seed(cfg, db);
    bericht.seedMs = Date.now() - t0;
    console.error(`Seed fertig in ${bericht.seedMs} ms; VACUUM/ANALYZE …`);
    P.vacuum(cfg, db);
    console.error("Messe Vorher-Stand …");
    bericht.vorher = P.messung(cfg, db);
    bericht.vorher.topTabellen = topTabellen(cfg, db);
    bericht.vorschau = uebersicht(cfg, db);
    console.error(`Vorschau fertig; bereinige …`);
    bericht.dryrunGeloescht = 0;
    // Trockenlauf über alle Klassen (Standard) darf nichts ändern
    for (const klasse of SQL_KLASSEN) {
      P.psql(cfg, db, `select * from public.helmut_retention_bereinigen('${klasse}');`);
    }
    bericht.nachTrocken = { dbBytes: Number(P.psql(cfg, db, "select pg_database_size(current_database())")) };
    console.error("Bereinige in kleinen Batches (max 1000) …");
    const tb = Date.now();
    bericht.geloescht = bereinige(cfg, db, { maxZeilen: 1000 });
    bericht.bereinigungMs = Date.now() - tb;
    console.error(`Bereinigung fertig in ${bericht.bereinigungMs} ms; VACUUM/ANALYZE …`);
    bericht.nachBereinigungVorVacuum = P.messung(cfg, db);
    P.vacuum(cfg, db);
    bericht.nachBereinigung = P.messung(cfg, db);
    bericht.nachBereinigung.topTabellen = topTabellen(cfg, db);
    console.error("Wiederverwendbarkeitsprobe …");
    // Wiederverwendbarkeitsprobe: dieselbe Menge frischer Telemetriezeilen in
    // die freigewordenen Seiten einfügen; Dateigröße darf deutlich weniger
    // wachsen als die eingefügte Nutzmenge.
    const vorProbe = P.messung(cfg, db);
    const heapVor = Number(P.psql(cfg, db, "select pg_relation_size('public.gate_shadow_events');"));
    const relationsVor = Number(P.psql(cfg, db, "select pg_total_relation_size('public.gate_shadow_events');"));
    P.psql(cfg, db, `insert into public.gate_shadow_events(created_at, gate_decision, raw_document_id)
      select now() - (i % 60) * interval '1 minute', 'parken', 'rd-x'
        from generate_series(1, ${n(20000)}) i;`);
    P.psql(cfg, db, "vacuum (analyze) public.gate_shadow_events;");
    P.psql(cfg, db, "checkpoint;");
    const heapNach = Number(P.psql(cfg, db, "select pg_relation_size('public.gate_shadow_events');"));
    const relationsNach = Number(P.psql(cfg, db, "select pg_total_relation_size('public.gate_shadow_events');"));
    P.psql(cfg, db, `create table public.__retention_probe (like public.gate_shadow_events including all);
      insert into public.__retention_probe(created_at, gate_decision, raw_document_id)
        select now() - (i % 60) * interval '1 minute', 'parken', 'rd-x'
          from generate_series(1, ${n(20000)}) i;`);
    const probeHeapBytes = Number(P.psql(cfg, db, "select pg_relation_size('public.__retention_probe');"));
    const probeBytes = Number(P.psql(cfg, db, "select pg_total_relation_size('public.__retention_probe');"));
    P.psql(cfg, db, "drop table public.__retention_probe;");
    bericht.wiederverwendung = {
      probeZeilen: n(20000),
      heapBytesVorher: heapVor,
      heapBytesNachher: heapNach,
      heapWachstumBytes: heapNach - heapVor,
      relationBytesVorher: relationsVor,
      relationBytesNachher: relationsNach,
      wachstumBytes: relationsNach - relationsVor,
      neueTabelleHeapBytes: probeHeapBytes,
      neueTabelleVergleichBytes: probeBytes,
      dbBytesVorher: vorProbe.dbBytes,
      dbBytesNachher: P.messung(cfg, db).dbBytes
    };
    console.error("Simuliere 90 Tage gleichbleibenden Betrieb …");
    bericht.langzeit = [];
    P.vacuum(cfg, db);
    bericht.langzeit.push({ tag: 0, ...P.messung(cfg, db) });
    for (const [start, tage] of [[1, 30], [31, 30], [61, 30]]) {
      simuliereTage(cfg, db, start, tage);
      P.vacuum(cfg, db);
      bericht.langzeit.push({ tag: start + tage - 1, ...P.messung(cfg, db) });
    }
    // Optionale einmalige physische Rückgewinnung (nicht der tägliche Automatikpfad):
    // VACUUM (FULL) sperrt die Tabellen und rewritet sie; hier nur zur Messung,
    // wie viel der belegten Dateigröße nach der Bereinigung physisch frei wird.
    console.error("Messe optionale physische Rückgewinnung per VACUUM (FULL) …");
    const vorVoll = P.messung(cfg, db);
    P.vacuum(cfg, db, { full: true });
    bericht.vollVacuum = { vorher: vorVoll, nachher: P.messung(cfg, db) };
    bericht.ende = new Date().toISOString();
    console.log(JSON.stringify(bericht, null, 2));
  } finally {
    if (angelegt && process.env.HELMUT_MESSUNG_BEHALTEN !== "1") {
      P.datenbankEntfernen(cfg, db);
    }
  }
}

main().catch((error) => {
  console.error("Messung fehlgeschlagen:", String(error.stderr || error.message || error).slice(0, 1200));
  process.exitCode = 1;
});
