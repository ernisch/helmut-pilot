-- Helmut — dauerhafte Speicher-/Retention-Bereinigung (Zielregeln 25.12.2026)
-- ============================================================================
-- FREIGABEPFLICHTIG: Diese Migration wird in Production NICHT automatisch
-- angewendet (CLAUDE.md §5). Sie ergänzt ausschließlich lesende Kandidaten-
-- auswahl, eine gated, batchweise Bereinigung und den regulären, belegten
-- Abschluss-Pfad für politische Vorgänge (zwei additive Spalten + RPC). Es wird
-- KEINE Zeile gelöscht und KEINE bestehende Spalte/Tabelle verändert.
--
-- ZIELE (Betreiberauftrag 25.12.2026):
--   Technische Protokolle 14 Tage · erledigte technische Aufträge 14 Tage ·
--   temporäre Zwischenspeicher 7 Tage · Rohdokumente/PDF-Inhalte 30 Tage ·
--   Briefings 30 Tage · abgeschlossene politische Vorgänge 30 Tage nach
--   Abschluss · aktive politische Vorgänge unbegrenzt · Quellenbelege solange
--   für erhaltene Inhalte erforderlich · Kostenbelege 365 Tage.
--
-- SICHERHEIT:
--   * STANDARD IST TROCKENLAUF (p_trockenlauf := true).
--   * Jede Klasse läuft in EINER Transaktion und löscht höchstens
--     p_max_zeilen (Standard 500, hart 1..5000) je Aufruf.
--   * Die Abhängigkeiten werden im selben DELETE/UPDATE-Statement unmittelbar
--     vor der Änderung geprüft (bedingter Delete, keine Vorab-Leseliste).
--     KOs werden vor Rohdokumenten bereinigt; Rohdokumente nur ohne jeden
--     KO-Link und ohne offenen Auftrag; Archiv-/Quellenbelege nur ohne
--     erhaltenes Rohdokument und ohne geschützte KO-Quellenfassung.
--   * Nicht gelöscht werden: aktive/wartende/laufende oder fehlgeschlagene
--     Aufträge, aktive/pending/gesperrte Vorgänge, KOs mit geschützter
--     Quellenfassung oder Nutzerbindung, offene Reservierungen, laufende
--     Laufzeilen, offene Quellenpläne und alle unbekannten Tabellen.
--   * SECURITY INVOKER, service_role-only; anon/authenticated gesperrt.
--
-- Rollback: rollback_20261225120000_speicher_retention.sql
-- Voraussetzung: bestehendes Schema einschließlich helmut_store,
-- helmut_jobs, helmut_ko_quellenfassungen, helmut_verstehen_reservierungen,
-- ko_document_links, ko_relations, decisions, topic_memory, interactions,
-- office_outputs, briefings, source_crawl_telemetry, gate_shadow_events,
-- process_runs, crawl_runs, llm_usage.
begin;

set local lock_timeout = '2s';

-- Belegter Abschluss politischer Vorgänge über den regulären Pfad. Die Frist
-- (30 Tage) hängt am Abschlusszeitpunkt, nicht an einem beliebigen updated_at;
-- ohne Zeitpunkt und Beleg wird kein KO automatisch als abgeschlossen gewertet.
alter table public.knowledge_objects
  add column if not exists abgeschlossen_am timestamptz,
  add column if not exists abschluss_beleg text;

comment on column public.knowledge_objects.abgeschlossen_am is
  'Belegter Abschlusszeitpunkt eines politischen Vorgangs; nur über helmut_vorgang_abschliessen (regulärer Pfad) oder idempotent fortgeschrieben. Retention löscht abgeschlossene Vorgänge erst 30 Tage nach diesem Zeitpunkt.';
comment on column public.knowledge_objects.abschluss_beleg is
  'Beleg für den Abschluss (z. B. amtliches Dokument, DIP-Stand, Betreiberentscheidung). Pflicht zusammen mit abgeschlossen_am.';

-- Liefert ausschließlich Kennungen (Text) der aktuellen Bereinigungskandidaten
-- einer Klasse. Rein lesend (STABLE). Ohne p_limit alle Kandidaten (für die
-- Vorschau); mit p_limit nur die ersten p_limit in fester Reihenfolge.
create or replace function public.helmut_retention_kandidaten(
  p_klasse text,
  p_jetzt timestamptz default now(),
  p_limit integer default null
)
returns table(id text)
language plpgsql
stable
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_jetzt timestamptz := coalesce(p_jetzt, now());
  v_limit integer := case
    when p_limit is null then 2147483647
    when p_limit < 1 then 0
    else least(p_limit, 5000)
  end;
  v_grenze14 timestamptz := coalesce(p_jetzt, now()) - interval '14 days';
  v_grenze30 timestamptz := coalesce(p_jetzt, now()) - interval '30 days';
  v_grenze7  timestamptz := coalesce(p_jetzt, now()) - interval '7 days';
  v_grenze365 timestamptz := coalesce(p_jetzt, now()) - interval '365 days';
begin
  if p_klasse is null then
    return;
  end if;

  if p_klasse = 'source_crawl_telemetry' then
    return query
      select t.id::text
        from public.source_crawl_telemetry t
       where t.created_at < v_grenze14
       order by t.created_at asc, t.id asc
       limit v_limit;

  elsif p_klasse = 'gate_shadow_events' then
    return query
      select g.id::text
        from public.gate_shadow_events g
       where g.created_at < v_grenze14
       order by g.created_at asc, g.id asc
       limit v_limit;

  elsif p_klasse = 'process_runs' then
    return query
      select jsonb_build_array(p.run_id, p.process)::text
        from public.process_runs p
       where p.status <> 'running'
         and coalesce(p.finished_at, p.created_at) < v_grenze14
       order by coalesce(p.finished_at, p.created_at) asc, p.run_id asc, p.process asc
       limit v_limit;

  elsif p_klasse = 'crawl_runs' then
    return query
      select c.id::text
        from public.crawl_runs c
       where c.created_at < v_grenze14
       order by c.created_at asc, c.id asc
       limit v_limit;

  elsif p_klasse = 'briefings' then
    return query
      select b.id
        from public.briefings b
       where coalesce(b.generated_at, b.created_at) < v_grenze30
       order by coalesce(b.generated_at, b.created_at) asc, b.id asc
       limit v_limit;

  elsif p_klasse = 'llm_usage' then
    return query
      select u.id
        from public.llm_usage u
       where u.created_at < v_grenze365
       order by u.created_at asc, u.id asc
       limit v_limit;

  elsif p_klasse = 'verstehen_artikelinhalte' then
    return query
      select r.vorgang_id
        from public.helmut_verstehen_reservierungen r
       where r.zustand in ('fertig', 'aufgegeben')
         and r.updated_at < v_grenze30
         and r.artikel_inhalt is not null
       order by r.updated_at asc, r.vorgang_id asc
       limit v_limit;

  elsif p_klasse = 'knowledge_objects' then
    -- Nur ausdrücklich abgeschlossene Vorgänge nach 30 Tagen. Aktiv/pending/
    -- failed, geschützte Quellenfassungen, Nutzerbindungen, offene CAS-Läufe
    -- und Vorgangsfamilien mit noch aktiven Geschwistern bleiben erhalten.
    return query
      with kandidaten as (
        select k.id, k.vorgang_id
          from public.knowledge_objects k
         where k.status = 'abgeschlossen'
           and k.understanding_status = 'complete'
           and k.abgeschlossen_am is not null
           and k.abgeschlossen_am < v_grenze30
           and k.abschluss_beleg is not null
           and btrim(k.abschluss_beleg) <> ''
           and not exists (select 1 from public.helmut_ko_quellenfassungen q
                            where q.knowledge_object_id = k.id)
           and not exists (select 1 from public.helmut_verstehen_reservierungen rv
                            where rv.vorgang_id = k.vorgang_id
                              and rv.zustand in ('offen', 'reserviert', 'modell-laeuft'))
           and not exists (select 1 from public.decisions d where d.knowledge_object_id = k.id)
           and not exists (select 1 from public.topic_memory t where t.knowledge_object_id = k.id)
           and not exists (select 1 from public.interactions i where i.knowledge_object_id = k.id)
           and not exists (select 1 from public.office_outputs o where o.knowledge_object_id = k.id)
      )
      select e.id
        from kandidaten e
       where not exists (
               select 1 from public.knowledge_objects o
                where o.vorgang_id = e.vorgang_id
                  and o.id <> e.id
                  and not exists (select 1 from kandidaten c where c.id = o.id))
         and not exists (
               select 1 from public.ko_relations rel
                where (rel.from_ko_id = e.id or rel.to_ko_id = e.id)
                  and not (rel.from_ko_id in (select c.id from kandidaten c)
                       and rel.to_ko_id in (select c.id from kandidaten c)))
       order by e.id
       limit v_limit;

  elsif p_klasse = 'raw_documents' then
    -- Nur über 30 Tage alte Dokumente ohne JEDEN KO-Link und ohne Bezug in
    -- offenen/laufenden Aufträgen. document_findings/ko_document_links würden
    -- per CASCADE mitgelöscht; deshalb ist "kein Link" Pflicht.
    return query
      with offene as materialized (
        select j.payload::text as text
          from public.helmut_jobs j
         where j.status in ('wartend', 'laeuft')
           and position('rd-' in j.payload::text) > 0
      )
      select r.id
        from public.raw_documents r
       where r.created_at < v_grenze30
         and not exists (select 1 from public.ko_document_links l where l.raw_document_id = r.id)
         and not exists (select 1 from offene o where position(r.id in o.text) > 0)
       order by r.created_at asc, r.id asc
       limit v_limit;

  elsif p_klasse = 'helmut_store_quellenplan' then
    return query
      select s.id
        from public.helmut_store s
       where s.id ~ '-quellenplan-[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         and s.updated_at < v_grenze7
         and s.data->>'zustand' = 'fertig'
       order by s.updated_at asc, s.id asc
       limit v_limit;

  elsif p_klasse = 'helmut_store_rohstand' then
    return query
      with offene as materialized (
        select j.payload::text as text
          from public.helmut_jobs j
         where j.status in ('wartend', 'laeuft')
           and position('rd-' in j.payload::text) > 0
      ), roh as (
        select s.id, s.updated_at,
               'rd-' || substring(s.id from '-rohstand-([a-f0-9]{64})-[a-f0-9]{64}$') as rohdoc
          from public.helmut_store s
         where s.id ~ '-rohstand-[a-f0-9]{64}-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and not exists (select 1 from public.helmut_ko_quellenfassungen q
                            where q.raw_source_version_id = s.id)
           and not exists (
                 select 1 from public.raw_documents r
                  where r.id = 'rd-' || substring(s.id from '-rohstand-([a-f0-9]{64})-[a-f0-9]{64}$'))
      )
      select r.id
        from roh r
       where not exists (select 1 from offene o where position(r.rohdoc in o.text) > 0)
       order by r.updated_at asc, r.id asc
       limit v_limit;

  elsif p_klasse = 'helmut_store_dipstand' then
    return query
      with alt as (
        select s.id, s.data->>'gelesenAm' as gelesen,
               regexp_replace(s.id, '-[a-f0-9]{64}$', '') as praefix
          from public.helmut_store s
         where s.id ~ '-dipstand-[1-9][0-9]{0,11}-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and s.data->>'gelesenAm' is not null
      )
      select a.id
        from alt a
       where exists (
               select 1 from public.helmut_store n
                where n.id ~ '-dipstand-[1-9][0-9]{0,11}-[a-f0-9]{64}$'
                  and starts_with(n.id, a.praefix || '-')
                  and n.id <> a.id
                  and n.data->>'gelesenAm' >= a.gelesen
                  and (n.data->>'gelesenAm' > a.gelesen or n.id > a.id))
       order by a.id
       limit v_limit;

  elsif p_klasse = 'helmut_store_dipverkuendung' then
    return query
      select s.id
        from public.helmut_store s
       where s.id ~ '-dipverkuendung-[1-9][0-9]{0,11}-[a-f0-9]{64}$'
         and s.updated_at < v_grenze30
         and not exists (
               select 1 from public.helmut_store b
                where b.id = replace(s.id, '-dipverkuendung-', '-dipstand-'))
       order by s.updated_at asc, s.id asc
       limit v_limit;

  elsif p_klasse = 'helmut_store_bt_terminstand' then
    return query
      with alt as (
        select s.id, s.data->>'sourceId' as source_id, s.data->>'retrievedAt' as retrieved,
               regexp_replace(s.id, '-bt-terminstand-[a-f0-9]{64}$', '') as praefix
          from public.helmut_store s
         where s.id ~ '-bt-terminstand-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and s.data->>'sourceId' is not null
           and s.data->>'retrievedAt' is not null
      ), neueste as (
        select regexp_replace(s.id, '-bt-terminstand-[a-f0-9]{64}$', '') as praefix,
               s.data->>'sourceId' as source_id,
               max(s.data->>'retrievedAt') as retrieved
          from public.helmut_store s
         where s.id ~ '-bt-terminstand-[a-f0-9]{64}$'
           and s.data->>'sourceId' is not null
           and s.data->>'retrievedAt' is not null
         group by 1, 2
      )
      select a.id
        from alt a
        join neueste n on n.praefix = a.praefix and n.source_id = a.source_id
       -- Nur strikt ältere Stände sind überholt. Alle Stände mit dem jüngsten
       -- retrievedAt (auch widersprüchliche standHash-Werte) bleiben gemeinsam
       -- erhalten, damit der Konfliktleser die Quelle weiter verwerfen kann.
       where a.retrieved < n.retrieved
       order by a.id
       limit v_limit;

  elsif p_klasse = 'helmut_store_bt_originalteil' then
    return query
      select s.id
        from public.helmut_store s
       where s.id ~ '-bt-originalteil-[a-f0-9]{64}-[a-f0-9]{64}$'
         and s.updated_at < v_grenze7
         and not exists (
               select 1 from public.helmut_jobs j
                where j.status in ('wartend', 'laeuft')
                  and j.job_type = 'source_fetch'
                  and j.payload->'quelle'->>'id' = s.data->>'sourceId')
       order by s.updated_at asc, s.id asc
       limit v_limit;

  elsif p_klasse = 'helmut_store_bt_listennachweis' then
    return query
      select s.id
        from public.helmut_store s
       where s.id ~ '-bt-listennachweis-[a-f0-9]{64}$'
         and s.updated_at < v_grenze30
         and not exists (
               select 1 from public.helmut_store t
                where t.id = replace(s.id, '-bt-listennachweis-', '-bt-terminstand-'))
       order by s.updated_at asc, s.id asc
       limit v_limit;

  elsif p_klasse = 'helmut_store_quellenfaelligkeit' then
    return query
      select s.id
        from public.helmut_store s
       where s.id ~ '-quellenfaelligkeit-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
         and s.updated_at < v_grenze30
         and not exists (
               select 1 from public.helmut_jobs j
                where j.id::text = substring(s.id from '-quellenfaelligkeit-([a-f0-9-]{36})$'))
         and not exists (
               select 1
                 from jsonb_array_elements_text(coalesce(s.data->'ergebnis'->'rohIds', '[]'::jsonb)) rid
                 join public.raw_documents r on r.id = rid)
       order by s.updated_at asc, s.id asc
       limit v_limit;

  elsif p_klasse = 'helmut_store_artikelkontext' then
    return query
      select s.id
        from public.helmut_store s
       where s.id ~ '-artikelkontext-[a-f0-9]{64}$'
         and s.updated_at < v_grenze30
         and s.data->>'zustand' = 'belegt'
         and s.data->'beleg'->>'dokumentId' is not null
         and not exists (
               select 1 from public.raw_documents r
                where r.id = s.data->'beleg'->>'dokumentId')
         and not exists (
               select 1 from public.helmut_jobs j
                where j.status in ('wartend', 'laeuft')
                  and position(s.data->'beleg'->>'dokumentId' in j.payload::text) > 0)
       order by s.updated_at asc, s.id asc
       limit v_limit;

  else
    raise exception 'helmut_retention: unbekannte-klasse';
  end if;
end $$;

comment on function public.helmut_retention_kandidaten(text, timestamptz, integer) is
  'Retention: rein lesende Kandidatenkennungen je Datenklasse mit aktuellen Schutzinvarianten. Keine Inhalte.';

-- Rein lesende Übersicht für Trockenlauf, Vorflug und Betriebsanzeige.
create or replace function public.helmut_retention_uebersicht(
  p_jetzt timestamptz default now()
)
returns table(klasse text, kandidaten bigint, alter_tage integer)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select k.klasse,
         (select count(*) from public.helmut_retention_kandidaten(k.klasse, coalesce(p_jetzt, now()), null))::bigint,
         k.alter_tage
    from (values
      ('source_crawl_telemetry', 14),
      ('gate_shadow_events', 14),
      ('process_runs', 14),
      ('crawl_runs', 14),
      ('briefings', 30),
      ('llm_usage', 365),
      ('verstehen_artikelinhalte', 30),
      ('knowledge_objects', 30),
      ('raw_documents', 30),
      ('helmut_store_quellenplan', 7),
      ('helmut_store_rohstand', 30),
      ('helmut_store_dipstand', 30),
      ('helmut_store_dipverkuendung', 30),
      ('helmut_store_bt_terminstand', 30),
      ('helmut_store_bt_originalteil', 7),
      ('helmut_store_bt_listennachweis', 30),
      ('helmut_store_quellenfaelligkeit', 30),
      ('helmut_store_artikelkontext', 30)
    ) as k(klasse, alter_tage)
   order by k.klasse;
$$;

comment on function public.helmut_retention_uebersicht(timestamptz) is
  'Retention: rein lesende Vorschau der Kandidatenzahlen je Datenklasse. Ändert nichts.';

-- Gated, batchweise Bereinigung. STANDARD IST TROCKENLAUF.
create or replace function public.helmut_retention_bereinigen(
  p_klasse text,
  p_trockenlauf boolean default true,
  p_max_zeilen integer default 500,
  p_jetzt timestamptz default now()
)
returns table(
  trockenlauf boolean,
  klasse text,
  kandidaten bigint,
  geloescht bigint,
  grenze timestamptz
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_trocken boolean := coalesce(p_trockenlauf, true);
  v_max integer := least(greatest(coalesce(p_max_zeilen, 500), 1), 5000);
  v_jetzt timestamptz := coalesce(p_jetzt, now());
  v_betroffen bigint;
  v_geloescht bigint := 0;
begin
  if p_klasse is null then
    raise exception 'helmut_retention: klasse-fehlt';
  end if;
  if p_klasse not in (
    'source_crawl_telemetry','gate_shadow_events','process_runs','crawl_runs',
    'briefings','llm_usage','verstehen_artikelinhalte','knowledge_objects','raw_documents',
    'helmut_store_quellenplan','helmut_store_rohstand','helmut_store_dipstand',
    'helmut_store_dipverkuendung','helmut_store_bt_terminstand','helmut_store_bt_originalteil',
    'helmut_store_bt_listennachweis','helmut_store_quellenfaelligkeit','helmut_store_artikelkontext'
  ) then
    raise exception 'helmut_retention: unbekannte-klasse';
  end if;

  if v_trocken then
    select count(*) into v_betroffen
      from public.helmut_retention_kandidaten(p_klasse, v_jetzt, null);
    return query select true, p_klasse, v_betroffen, 0::bigint, v_jetzt;
    return;
  end if;

  if p_klasse = 'source_crawl_telemetry' then
    delete from public.source_crawl_telemetry t
     using (select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k) ids
     where t.id::text = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'gate_shadow_events' then
    delete from public.gate_shadow_events g
     using (select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k) ids
     where g.id::text = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'process_runs' then
    delete from public.process_runs p
     using (select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k) ids
     where jsonb_build_array(p.run_id, p.process)::text = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'crawl_runs' then
    delete from public.crawl_runs c
     using (select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k) ids
     where c.id::text = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'briefings' then
    delete from public.briefings b
     using (select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k) ids
     where b.id = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'llm_usage' then
    delete from public.llm_usage u
     using (select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k) ids
     where u.id = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'verstehen_artikelinhalte' then
    -- Zustand/Alter/Inhalt direkt an der Zielzeile erneut prüfen: eine parallele
    -- Reservierung, die die Zeile gerade von fertig auf aktiv umstellt, darf
    -- nicht geleert werden. verworfene_artikelinhalte bleibt als dauerhafte
    -- Fingerabdruck-Sperre gegen erneute bezahlte Aufrufe erhalten.
    update public.helmut_verstehen_reservierungen r
       set artikel_inhalt = null,
           artikel_archiviert_am = null
     where r.vorgang_id in (select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k)
       and r.zustand in ('fertig', 'aufgegeben')
       and r.updated_at < v_jetzt - interval '30 days'
       and r.artikel_inhalt is not null;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'knowledge_objects' then
    delete from public.knowledge_objects k
     using (select c.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) c) ids
     where k.id = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'raw_documents' then
    delete from public.raw_documents r
     using (select c.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) c) ids
     where r.id = ids.id;
    get diagnostics v_geloescht = row_count;

  elsif p_klasse = 'helmut_store_quellenplan'
     or p_klasse = 'helmut_store_rohstand'
     or p_klasse = 'helmut_store_dipstand'
     or p_klasse = 'helmut_store_dipverkuendung'
     or p_klasse = 'helmut_store_bt_terminstand'
     or p_klasse = 'helmut_store_bt_originalteil'
     or p_klasse = 'helmut_store_bt_listennachweis'
     or p_klasse = 'helmut_store_quellenfaelligkeit'
     or p_klasse = 'helmut_store_artikelkontext' then
    delete from public.helmut_store s
     using (select c.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) c) ids
     where s.id = ids.id;
    get diagnostics v_geloescht = row_count;
  end if;

  -- Im Ausführungsmodus ist v_betroffen die Zahl der in DIESEM Batch
  -- ausgewählten/gelöschten Kandidaten (keine teure Vollzählung je Batch).
  v_betroffen := v_geloescht;
  return query select false, p_klasse, v_betroffen, v_geloescht, v_jetzt;
end $$;

comment on function public.helmut_retention_bereinigen(text, boolean, integer, timestamptz) is
  'Retention: batchweise, atomare Bereinigung je Datenklasse. STANDARD IST TROCKENLAUF. Löscht nur überalterte und nach aktuellen Invarianten freie Zeilen, höchstens p_max_zeilen (max 5000) je Aufruf.';

-- Regulärer, belegter Abschluss eines politischen Vorgangs mit Abschlusszeitpunkt.
-- Wird von der Admin-Verwaltung (/api/admin/vorgang-abschliessen) über
-- storage.schliesseVorgangAb aufgerufen; nie automatisch durch ein Modell.
create or replace function public.helmut_vorgang_abschliessen(
  p_vorgang_id text,
  p_beleg text,
  p_abgeschlossen_am timestamptz default now()
)
returns table(
  vorgang_id text,
  geaenderte_zeilen integer,
  status text,
  abgeschlossen_am timestamptz,
  abschluss_beleg text
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_vorgang text := btrim(coalesce(p_vorgang_id, ''));
  v_beleg text := btrim(coalesce(p_beleg, ''));
  v_am timestamptz := coalesce(p_abgeschlossen_am, now());
  v_rows integer := 0;
begin
  if v_vorgang = '' or length(v_vorgang) > 200 or v_vorgang ~ '[[:cntrl:]]' then
    raise exception 'helmut_vorgang_abschliessen: vorgang-ungueltig';
  end if;
  if v_beleg = '' or length(v_beleg) > 500 or v_beleg ~ '[[:cntrl:]]' then
    raise exception 'helmut_vorgang_abschliessen: beleg-erforderlich';
  end if;
  if v_am > now() + interval '5 minutes' then
    raise exception 'helmut_vorgang_abschliessen: zeitpunkt-in-zukunft';
  end if;
  if exists (
    select 1 from public.helmut_verstehen_reservierungen rv
     where rv.vorgang_id = v_vorgang
       and rv.zustand in ('offen', 'reserviert', 'modell-laeuft')
  ) then
    raise exception 'helmut_vorgang_abschliessen: aktive-reservierung';
  end if;
  update public.knowledge_objects k
     set status = 'abgeschlossen',
         abgeschlossen_am = case
           when k.status = 'abgeschlossen' and k.abgeschlossen_am is not null
             then k.abgeschlossen_am else v_am end,
         abschluss_beleg = case
           when k.status = 'abgeschlossen' and k.abgeschlossen_am is not null
             then coalesce(nullif(btrim(k.abschluss_beleg), ''), v_beleg)
           else v_beleg end,
         updated_at = now()
   where k.vorgang_id = v_vorgang
     and k.understanding_status = 'complete';
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'helmut_vorgang_abschliessen: kein-verstandener-vorgang';
  end if;
  return query
    select v_vorgang, v_rows, 'abgeschlossen'::text,
           (select max(k.abgeschlossen_am) from public.knowledge_objects k where k.vorgang_id = v_vorgang),
           (select max(k.abschluss_beleg) from public.knowledge_objects k where k.vorgang_id = v_vorgang);
end $$;

comment on function public.helmut_vorgang_abschliessen(text, text, timestamptz) is
  'Belegter Abschluss eines politischen Vorgangs: setzt status=abgeschlossen mit Abschlusszeitpunkt und Pflicht-Beleg; idempotent (erster Abschlusszeitpunkt wird erhalten), verweigert bei aktiver Reservierung/penden/failed.';

revoke all on function public.helmut_retention_kandidaten(text, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.helmut_retention_uebersicht(timestamptz) from public, anon, authenticated;
revoke all on function public.helmut_retention_bereinigen(text, boolean, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.helmut_vorgang_abschliessen(text, text, timestamptz) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.helmut_retention_kandidaten(text, timestamptz, integer) to service_role';
    execute 'grant execute on function public.helmut_retention_uebersicht(timestamptz) to service_role';
    execute 'grant execute on function public.helmut_retention_bereinigen(text, boolean, integer, timestamptz) to service_role';
    execute 'grant execute on function public.helmut_vorgang_abschliessen(text, text, timestamptz) to service_role';
  end if;
end $$;

notify pgrst, 'reload schema';
commit;

-- Nachpruefung (lesend):
--   select * from public.helmut_retention_uebersicht();
--   select * from public.helmut_retention_bereinigen('source_crawl_telemetry');            -- Trockenlauf
--   select * from public.helmut_retention_bereinigen('source_crawl_telemetry', false, 500); -- löscht wirklich
--   select * from public.helmut_vorgang_abschliessen('vg-…', 'Beleg (z. B. amtliche Drucksache/Quelle)');
