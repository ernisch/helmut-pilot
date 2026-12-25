-- Helmut — dauerhafte Speicher-/Retention-Bereinigung (Zielregeln 25.12.2026)
-- ============================================================================
-- FREIGABEPFLICHTIG: Diese Migration wird in Production NICHT automatisch
-- angewendet (CLAUDE.md §5). Sie ergänzt ausschließlich lesende Kandidaten-
-- auswahl, eine gated, batchweise Bereinigung, vier additive Abschluss-/
-- Korrektur-Spalten, den regulären Abschluss-RPC und den ausdrücklichen
-- Korrektur-RPC sowie eine gehärtete Fassung von helmut_jobs_bereinigen
-- (direkte Zielzeilenbedingung im DELETE). Es wird KEINE Zeile gelöscht und
-- KEINE bestehende Spalte/Tabelle verändert.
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
--   * Ausführungsmodus: globale Advisory-Sperre gegen parallele Retention-
--     Läufe, Tabellen-/Referenzsperren gegen Phantom-Inserts, Kandidaten-
--     Zeilen mit FOR UPDATE SKIP LOCKED, danach erneute Prüfung der
--     Invarianten unmittelbar in der Zielzeile (DELETE/UPDATE). KOs werden
--     vor Rohdokumenten bereinigt; Rohdokumente nur ohne jeden KO-Link und
--     ohne offenen Auftrag; Archiv-/Quellenbelege nur ohne erhaltenes
--     Rohdokument und ohne geschützte KO-Quellenfassung.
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
  add column if not exists abschluss_beleg text,
  add column if not exists abschluss_korrigiert_am timestamptz,
  add column if not exists abschluss_korrektur_grund text;

comment on column public.knowledge_objects.abgeschlossen_am is
  'Belegter Abschlusszeitpunkt eines politischen Vorgangs; nur über helmut_vorgang_abschliessen (regulärer Pfad) oder idempotent fortgeschrieben. Retention löscht abgeschlossene Vorgänge erst 30 Tage nach diesem Zeitpunkt.';
comment on column public.knowledge_objects.abschluss_beleg is
  'Beleg für den Abschluss (z. B. amtliches Dokument, DIP-Stand, Betreiberentscheidung). Pflicht zusammen mit abgeschlossen_am.';
comment on column public.knowledge_objects.abschluss_korrigiert_am is
  'Zeitpunkt der letzten ausdrücklichen Rückdatierungs-Korrektur (nur über helmut_vorgang_abschluss_korrigieren).';
comment on column public.knowledge_objects.abschluss_korrektur_grund is
  'Pflicht-Begründung der ausdrücklichen Abschluss-Korrektur; regelmäßiger Abschluss setzt beides nicht.';

-- Liefert ausschließlich Kennungen (Text) der aktuellen Bereinigungskandidaten
-- einer Klasse. Rein lesend (STABLE). Ohne p_limit alle Kandidaten (für die
-- Vorschau); mit p_limit bis zur Grenze in fester Reihenfolge. KO-Familien und
-- -Relationskomponenten werden dabei vollständig gebildet und nie zerschnitten;
-- die letzte Komponente kann die Grenze überschreiten (atomare Einheit).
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
  v_seeds text[] := '{}'::text[];
  v_gesehen text[] := '{}'::text[];
  v_ergebnis text[] := '{}'::text[];
  v_queue text[] := '{}'::text[];
  v_comp text[] := '{}'::text[];
  v_cur text;
  v_nb text;
  v_vorgang text;
  v_gueltig_comp boolean;
  v_seed record;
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
    -- Basis-Menge: nur belegt abgeschlossene, ungebundene KOs. Familien- und
    -- Relationskomponenten werden darunter VOLLSTÄNDIG gebildet (auch über
    -- nicht berechtigte Nachbarn), bevor das Batch-Limit greift. Eine
    -- Komponente wird nur zurückgegeben, wenn ALLE ihre Mitglieder in der
    -- Basis-Menge liegen; eine Komponente wird nie zerschnitten. Die letzte
    -- zurückgegebene Komponente darf die Batchgrenze überschreiten, damit
    -- auch max_zeilen=1 oder eine große Familie/Relation fortschreitet.
    select coalesce(array_agg(k.id order by k.id), '{}'::text[])
      into v_seeds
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
       and not exists (select 1 from public.matching_results m where m.knowledge_object_id = k.id);

    v_gesehen := '{}'::text[];
    v_ergebnis := '{}'::text[];
    for v_seed in select unnest(v_seeds) as id order by 1 loop
      exit when cardinality(v_ergebnis) >= v_limit;
      if v_seed.id = any(v_gesehen) then continue; end if;
      v_queue := array[v_seed.id];
      v_comp := '{}'::text[];
      v_gueltig_comp := true;
      while cardinality(v_queue) > 0 loop
        v_cur := v_queue[1];
        v_queue := v_queue[2:];
        if v_cur = any(v_gesehen) then continue; end if;
        v_gesehen := array_append(v_gesehen, v_cur);
        if v_cur = any(v_seeds) then
          v_comp := array_append(v_comp, v_cur);
        else
          v_gueltig_comp := false;
        end if;
        select k.vorgang_id into v_vorgang
          from public.knowledge_objects k where k.id = v_cur;
        if v_vorgang is not null then
          for v_nb in
            select k2.id from public.knowledge_objects k2 where k2.vorgang_id = v_vorgang
          loop
            if not (v_nb = any(v_gesehen)) and not (v_nb = any(v_queue)) then
              v_queue := array_append(v_queue, v_nb);
            end if;
            if not (v_nb = any(v_seeds)) then v_gueltig_comp := false; end if;
          end loop;
        end if;
        for v_nb in
          select case when rel.from_ko_id = v_cur then rel.to_ko_id else rel.from_ko_id end
            from public.ko_relations rel
           where rel.from_ko_id = v_cur or rel.to_ko_id = v_cur
        loop
          if not (v_nb = any(v_gesehen)) and not (v_nb = any(v_queue)) then
            v_queue := array_append(v_queue, v_nb);
          end if;
          if not (v_nb = any(v_seeds)) then v_gueltig_comp := false; end if;
        end loop;
      end loop;
      if v_gueltig_comp then
        v_ergebnis := v_ergebnis || v_comp;
      end if;
    end loop;
    return query select t.id from unnest(v_ergebnis) as t(id) order by t.id;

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
         and not exists (select 1 from public.helmut_ko_quellenfassungen q where q.raw_document_id = r.id)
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
-- Ausführung sperrt zuerst die Schutz-Referenztabellen (gegen Phantom-Inserts),
-- dann die Kandidatenzeilen mit FOR UPDATE SKIP LOCKED. Erst danach werden die
-- Invarianten erneut geprüft und jede Zielzeile im DELETE/UPDATE selbst
-- bedingt (keine ungeprüfte ID-Liste aus einem Snapshot).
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
  v_grenze7 timestamptz := coalesce(p_jetzt, now()) - interval '7 days';
  v_grenze14 timestamptz := coalesce(p_jetzt, now()) - interval '14 days';
  v_grenze30 timestamptz := coalesce(p_jetzt, now()) - interval '30 days';
  v_grenze365 timestamptz := coalesce(p_jetzt, now()) - interval '365 days';
  v_betroffen bigint;
  v_geloescht bigint := 0;
  v_batch text[] := '{}'::text[];
  v_gueltig text[] := '{}'::text[];
  v_naechste text[] := '{}'::text[];
  v_rec record;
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

  -- Nur ein Retention-Ausführungslauf gleichzeitig. Unsere eigenen Sperren
  -- sind kurze, transaktionsgebundene Tabellen-/Zeilensperren; die
  -- Schutzbedingungen bleiben zusätzlich direkt im DELETE/UPDATE.
  perform set_config('lock_timeout', '2s', true);
  perform pg_advisory_xact_lock(7420261225::bigint);

  if p_klasse = 'source_crawl_telemetry' then
    lock table public.source_crawl_telemetry in share mode;
    with kandidaten as materialized (
      select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k
    ), auswahl as materialized (
      select t.id
        from public.source_crawl_telemetry t
        join kandidaten k on k.id = t.id::text
       order by t.created_at asc, t.id asc
       for update of t skip locked
    ), geloescht as (
      delete from public.source_crawl_telemetry t
       using auswahl a
       where t.id = a.id
         and t.created_at < v_grenze14
      returning 1
    )
    select (select count(*) from kandidaten), (select count(*) from geloescht)
      into v_betroffen, v_geloescht;

  elsif p_klasse = 'gate_shadow_events' then
    lock table public.gate_shadow_events in share mode;
    with kandidaten as materialized (
      select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k
    ), auswahl as materialized (
      select g.id
        from public.gate_shadow_events g
        join kandidaten k on k.id = g.id::text
       order by g.created_at asc, g.id asc
       for update of g skip locked
    ), geloescht as (
      delete from public.gate_shadow_events g
       using auswahl a
       where g.id = a.id
         and g.created_at < v_grenze14
      returning 1
    )
    select (select count(*) from kandidaten), (select count(*) from geloescht)
      into v_betroffen, v_geloescht;

  elsif p_klasse = 'process_runs' then
    lock table public.process_runs in share mode;
    with kandidaten as materialized (
      select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k
    ), auswahl as materialized (
      select p.run_id, p.process
        from public.process_runs p
        join kandidaten k on k.id = jsonb_build_array(p.run_id, p.process)::text
       order by coalesce(p.finished_at, p.created_at) asc, p.run_id asc, p.process asc
       for update of p skip locked
    ), geloescht as (
      delete from public.process_runs p
       using auswahl a
       where p.run_id = a.run_id
         and p.process = a.process
         and p.status <> 'running'
         and coalesce(p.finished_at, p.created_at) < v_grenze14
      returning 1
    )
    select (select count(*) from kandidaten), (select count(*) from geloescht)
      into v_betroffen, v_geloescht;

  elsif p_klasse = 'crawl_runs' then
    lock table public.crawl_runs in share mode;
    with kandidaten as materialized (
      select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k
    ), auswahl as materialized (
      select c.id
        from public.crawl_runs c
        join kandidaten k on k.id = c.id::text
       order by c.created_at asc, c.id asc
       for update of c skip locked
    ), geloescht as (
      delete from public.crawl_runs c
       using auswahl a
       where c.id = a.id
         and c.created_at < v_grenze14
      returning 1
    )
    select (select count(*) from kandidaten), (select count(*) from geloescht)
      into v_betroffen, v_geloescht;

  elsif p_klasse = 'briefings' then
    lock table public.briefings in share mode;
    with kandidaten as materialized (
      select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k
    ), auswahl as materialized (
      select b.id
        from public.briefings b
        join kandidaten k on k.id = b.id
       order by coalesce(b.generated_at, b.created_at) asc, b.id asc
       for update of b skip locked
    ), geloescht as (
      delete from public.briefings b
       using auswahl a
       where b.id = a.id
         and coalesce(b.generated_at, b.created_at) < v_grenze30
      returning 1
    )
    select (select count(*) from kandidaten), (select count(*) from geloescht)
      into v_betroffen, v_geloescht;

  elsif p_klasse = 'llm_usage' then
    lock table public.llm_usage in share mode;
    with kandidaten as materialized (
      select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k
    ), auswahl as materialized (
      select u.id
        from public.llm_usage u
        join kandidaten k on k.id = u.id
       order by u.created_at asc, u.id asc
       for update of u skip locked
    ), geloescht as (
      delete from public.llm_usage u
       using auswahl a
       where u.id = a.id
         and u.created_at < v_grenze365
      returning 1
    )
    select (select count(*) from kandidaten), (select count(*) from geloescht)
      into v_betroffen, v_geloescht;

  elsif p_klasse = 'verstehen_artikelinhalte' then
    -- Keine Tabellensperre auf den Reservierungen: der aktive Verstehens-CAS
    -- bleibt für andere Vorgänge schreibfähig. Die Kandidatenzeile selbst
    -- wird mit FOR UPDATE SKIP LOCKED gesperrt; Zustand/Alter/Inhalt stehen
    -- danach nochmals direkt im UPDATE. verworfene_artikelinhalte bleibt als
    -- dauerhafte Fingerabdruck-Sperre gegen erneute bezahlte Aufrufe erhalten.
    with kandidaten as materialized (
      select k.id from public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) k
    ), auswahl as materialized (
      select r.vorgang_id
        from public.helmut_verstehen_reservierungen r
        join kandidaten k on k.id = r.vorgang_id
       order by r.updated_at asc, r.vorgang_id asc
       for update of r skip locked
    ), geaendert as (
      update public.helmut_verstehen_reservierungen r
         set artikel_inhalt = null,
             artikel_archiviert_am = null
       where r.vorgang_id in (select a.vorgang_id from auswahl a)
         and r.zustand in ('fertig', 'aufgegeben')
         and r.updated_at < v_grenze30
         and r.artikel_inhalt is not null
      returning 1
    )
    select (select count(*) from kandidaten), (select count(*) from geaendert)
      into v_betroffen, v_geloescht;

  elsif p_klasse = 'knowledge_objects' then
    -- Schutz-Referenztabellen gegen parallele Inserts sperren. Auf
    -- helmut_ko_quellenfassungen ist für service_role bewusst nur SELECT/INSERT
    -- erlaubt; der Schutz läuft stattdessen über die FK-belegten
    -- ko_document_links-Zeilen (FOR UPDATE unten) und die erneute Prüfung.
    lock table public.decisions in share mode;
    lock table public.helmut_verstehen_reservierungen in share mode;
    lock table public.interactions in share mode;
    lock table public.knowledge_objects in share mode;
    lock table public.ko_document_links in share mode;
    lock table public.ko_relations in share mode;
    lock table public.matching_results in share mode;
    lock table public.office_outputs in share mode;
    lock table public.topic_memory in share mode;

    v_batch := '{}'::text[];
    for v_rec in
      select k.id
        from public.knowledge_objects k
        join public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) c
          on c.id = k.id
       order by k.id
       for update of k skip locked
    loop
      v_batch := array_append(v_batch, v_rec.id);
    end loop;
    v_betroffen := cardinality(v_batch);

    -- In-flight-Quellenfassungen halten FOR KEY SHARE auf ihren Link-Zeilen.
    -- Erst nach dem Sperren aller Links der Kandidaten ist die erneute
    -- Fassungs-/Link-Prüfung belastbar; neue Links blockiert die Tabellensperre.
    if cardinality(v_batch) > 0 then
      perform 1
        from public.ko_document_links l
       where l.knowledge_object_id = any(v_batch)
       for update;
    end if;

    select coalesce(array_agg(k.id order by k.id), '{}'::text[])
      into v_gueltig
      from public.knowledge_objects k
     where k.id = any(v_batch)
       and k.status = 'abgeschlossen'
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
       and not exists (select 1 from public.matching_results m where m.knowledge_object_id = k.id)
       and not exists (select 1 from public.knowledge_objects o
                        where o.vorgang_id = k.vorgang_id
                          and o.id <> k.id
                          and not (o.id = any(v_batch)))
       and not exists (select 1 from public.ko_relations rel
                        where (rel.from_ko_id = k.id or rel.to_ko_id = k.id)
                          and not ((case when rel.from_ko_id = k.id then rel.to_ko_id else rel.from_ko_id end) = any(v_batch)));

    -- Vorgangsfamilien und Relationskomponenten nur gemeinsam löschen: fällt
    -- ein Geschwister/eine Relation aus der gültigen Menge, wird konservativ
    -- weiter ausgeschlossen, bis die Menge stabil ist.
    loop
      select coalesce(array_agg(g.id order by g.id), '{}'::text[])
        into v_naechste
        from unnest(v_gueltig) as g(id)
       where not exists (
               select 1
                 from public.knowledge_objects o
                 join public.knowledge_objects k on k.id = g.id
                where o.vorgang_id = k.vorgang_id
                  and o.id <> g.id
                  and not (o.id = any(v_gueltig)))
         and not exists (
               select 1 from public.ko_relations rel
                where (rel.from_ko_id = g.id or rel.to_ko_id = g.id)
                  and not ((case when rel.from_ko_id = g.id then rel.to_ko_id else rel.from_ko_id end) = any(v_gueltig)));
      exit when cardinality(v_naechste) = cardinality(v_gueltig);
      v_gueltig := v_naechste;
    end loop;

    if cardinality(v_gueltig) > 0 then
      delete from public.knowledge_objects k
       where k.id = any(v_gueltig)
         and k.status = 'abgeschlossen'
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
         and not exists (select 1 from public.matching_results m where m.knowledge_object_id = k.id)
         and not exists (select 1 from public.knowledge_objects o
                          where o.vorgang_id = k.vorgang_id
                            and o.id <> k.id
                            and not (o.id = any(v_gueltig)))
         and not exists (select 1 from public.ko_relations rel
                          where (rel.from_ko_id = k.id or rel.to_ko_id = k.id)
                            and not ((case when rel.from_ko_id = k.id then rel.to_ko_id else rel.from_ko_id end) = any(v_gueltig)));
      get diagnostics v_geloescht = row_count;
    end if;

  elsif p_klasse = 'raw_documents' then
    -- Tabellen-/Referenzsperren gegen parallele Link-, Fassungs- und
    -- Job-Inserts; anschließend Kandidatenzeilen sperren und alle Bedingungen
    -- direkt im DELETE erneut prüfen.
    lock table public.helmut_jobs in share mode;
    lock table public.ko_document_links in share mode;
    lock table public.raw_documents in share mode;

    v_batch := '{}'::text[];
    for v_rec in
      select r.id
        from public.raw_documents r
        join public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) c
          on c.id = r.id
       order by r.created_at asc, r.id asc
       for update of r skip locked
    loop
      v_batch := array_append(v_batch, v_rec.id);
    end loop;
    v_betroffen := cardinality(v_batch);

    if cardinality(v_batch) > 0 then
      with offene as materialized (
        select j.payload::text as text
          from public.helmut_jobs j
         where j.status in ('wartend', 'laeuft')
           and position('rd-' in j.payload::text) > 0
      )
      delete from public.raw_documents r
       where r.id = any(v_batch)
         and r.created_at < v_grenze30
         and not exists (select 1 from public.ko_document_links l
                          where l.raw_document_id = r.id)
         and not exists (select 1 from public.helmut_ko_quellenfassungen q
                          where q.raw_document_id = r.id)
         and not exists (select 1 from offene o where position(r.id in o.text) > 0);
      get diagnostics v_geloescht = row_count;
    end if;

  elsif p_klasse in (
    'helmut_store_quellenplan','helmut_store_rohstand','helmut_store_dipstand',
    'helmut_store_dipverkuendung','helmut_store_bt_terminstand','helmut_store_bt_originalteil',
    'helmut_store_bt_listennachweis','helmut_store_quellenfaelligkeit','helmut_store_artikelkontext'
  ) then
    -- Schutz-Referenztabellen zuerst, dann helmut_store, dann Kandidaten.
    if p_klasse in ('helmut_store_rohstand','helmut_store_quellenfaelligkeit','helmut_store_artikelkontext') then
      lock table public.helmut_jobs in share mode;
    elsif p_klasse = 'helmut_store_bt_originalteil' then
      lock table public.helmut_jobs in share mode;
    end if;
    lock table public.helmut_store in share mode;
    if p_klasse = 'helmut_store_rohstand' then
      lock table public.raw_documents in share mode;
    elsif p_klasse in ('helmut_store_quellenfaelligkeit','helmut_store_artikelkontext') then
      lock table public.raw_documents in share mode;
    end if;

    v_batch := '{}'::text[];
    for v_rec in
      select s.id
        from public.helmut_store s
        join public.helmut_retention_kandidaten(p_klasse, v_jetzt, v_max) c
          on c.id = s.id
       order by s.id
       for update of s skip locked
    loop
      v_batch := array_append(v_batch, v_rec.id);
    end loop;
    v_betroffen := cardinality(v_batch);

    if cardinality(v_batch) > 0 then
      if p_klasse = 'helmut_store_quellenplan' then
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-quellenplan-[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           and s.updated_at < v_grenze7
           and s.data->>'zustand' = 'fertig';
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_rohstand' then
        with offene as materialized (
          select j.payload::text as text
            from public.helmut_jobs j
           where j.status in ('wartend', 'laeuft')
             and position('rd-' in j.payload::text) > 0
        )
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-rohstand-[a-f0-9]{64}-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and not exists (select 1 from public.helmut_ko_quellenfassungen q
                            where q.raw_source_version_id = s.id)
           and not exists (
                 select 1 from public.raw_documents r
                  where r.id = 'rd-' || substring(s.id from '-rohstand-([a-f0-9]{64})-[a-f0-9]{64}$'))
           and not exists (
                 select 1 from offene o
                  where position(('rd-' || substring(s.id from '-rohstand-([a-f0-9]{64})-[a-f0-9]{64}$')) in o.text) > 0);
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_dipstand' then
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-dipstand-[1-9][0-9]{0,11}-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and s.data->>'gelesenAm' is not null
           and exists (
                 select 1 from public.helmut_store n
                  where n.id ~ '-dipstand-[1-9][0-9]{0,11}-[a-f0-9]{64}$'
                    and starts_with(n.id, regexp_replace(s.id, '-[a-f0-9]{64}$', '') || '-')
                    and n.id <> s.id
                    and n.data->>'gelesenAm' >= s.data->>'gelesenAm'
                    and (n.data->>'gelesenAm' > s.data->>'gelesenAm' or n.id > s.id));
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_dipverkuendung' then
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-dipverkuendung-[1-9][0-9]{0,11}-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and not exists (
                 select 1 from public.helmut_store b
                  where b.id = replace(s.id, '-dipverkuendung-', '-dipstand-'));
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_bt_terminstand' then
        -- Nur strikt ältere Stände sind überholt; alle Stände mit dem jüngsten
        -- retrievedAt (auch widersprüchliche standHash-Werte) bleiben erhalten.
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-bt-terminstand-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and s.data->>'sourceId' is not null
           and s.data->>'retrievedAt' is not null
           and exists (
                 select 1 from public.helmut_store n
                  where n.id ~ '-bt-terminstand-[a-f0-9]{64}$'
                    and regexp_replace(n.id, '-bt-terminstand-[a-f0-9]{64}$', '')
                      = regexp_replace(s.id, '-bt-terminstand-[a-f0-9]{64}$', '')
                    and n.data->>'sourceId' = s.data->>'sourceId'
                    and n.data->>'retrievedAt' > s.data->>'retrievedAt');
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_bt_originalteil' then
        with offene_quellen as materialized (
          select distinct j.payload->'quelle'->>'id' as quelle_id
            from public.helmut_jobs j
           where j.status in ('wartend', 'laeuft')
             and j.job_type = 'source_fetch'
             and j.payload->'quelle'->>'id' is not null
        )
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-bt-originalteil-[a-f0-9]{64}-[a-f0-9]{64}$'
           and s.updated_at < v_grenze7
           and not exists (
                 select 1 from offene_quellen oq
                  where oq.quelle_id = s.data->>'sourceId');
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_bt_listennachweis' then
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-bt-listennachweis-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and not exists (
                 select 1 from public.helmut_store t
                  where t.id = replace(s.id, '-bt-listennachweis-', '-bt-terminstand-'));
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_quellenfaelligkeit' then
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-quellenfaelligkeit-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
           and s.updated_at < v_grenze30
           and not exists (
                 select 1 from public.helmut_jobs j
                  where j.id::text = substring(s.id from '-quellenfaelligkeit-([a-f0-9-]{36})$'))
           and not exists (
                 select 1
                   from jsonb_array_elements_text(coalesce(s.data->'ergebnis'->'rohIds', '[]'::jsonb)) rid
                   join public.raw_documents r on r.id = rid);
        get diagnostics v_geloescht = row_count;

      elsif p_klasse = 'helmut_store_artikelkontext' then
        with offene as materialized (
          select j.payload::text as text
            from public.helmut_jobs j
           where j.status in ('wartend', 'laeuft')
        )
        delete from public.helmut_store s
         where s.id = any(v_batch)
           and s.id ~ '-artikelkontext-[a-f0-9]{64}$'
           and s.updated_at < v_grenze30
           and s.data->>'zustand' = 'belegt'
           and s.data->'beleg'->>'dokumentId' is not null
           and not exists (
                 select 1 from public.raw_documents r
                  where r.id = s.data->'beleg'->>'dokumentId')
           and not exists (
                 select 1 from offene o
                  where position((s.data->'beleg'->>'dokumentId') in o.text) > 0);
        get diagnostics v_geloescht = row_count;
      end if;
    end if;
  end if;

  -- v_betroffen ist die Zahl der in DIESEM Batch tatsächlich gesperrten/
  -- betrachteten Kandidaten; v_geloescht die Zahl der gelöschten/geleerten.
  -- Sind Kandidaten gesperrt/wegen Komponenten nicht löschbar, ist
  -- v_betroffen > v_geloescht und der Lauf meldet ehrlich "nicht fertig".
  return query select false, p_klasse, v_betroffen, v_geloescht, v_jetzt;
end $$;

comment on function public.helmut_retention_bereinigen(text, boolean, integer, timestamptz) is
  'Retention: batchweise, atomare Bereinigung je Datenklasse. STANDARD IST TROCKENLAUF. Löscht nur überalterte und nach aktuellen Invarianten freie Zeilen, höchstens p_max_zeilen (max 5000) je Aufruf.';

-- Regulärer, belegter Abschluss eines politischen Vorgangs mit Abschlusszeitpunkt.
-- Wird von der Admin-Verwaltung (/api/admin/vorgang-abschliessen) über
-- storage.schliesseVorgangAb aufgerufen; nie automatisch durch ein Modell.
-- Der regelmäßige Pfad akzeptiert nur die aktuelle Zeit (max. ±5 Minuten
-- Uhrendrift); jede weitergehende Rückdatierung ist ausschließlich über den
-- ausdrücklichen Korrektur-RPC mit Begründung zulässig.
create or replace function public.helmut_vorgang_abschliessen(
  p_vorgang_id text,
  p_beleg text,
  p_abgeschlossen_am timestamptz default null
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
  v_am timestamptz := now();
  v_rows integer := 0;
begin
  if v_vorgang = '' or length(v_vorgang) > 200 or v_vorgang ~ '[[:cntrl:]]' then
    raise exception 'helmut_vorgang_abschliessen: vorgang-ungueltig';
  end if;
  if v_beleg = '' or length(v_beleg) > 500 or v_beleg ~ '[[:cntrl:]]' then
    raise exception 'helmut_vorgang_abschliessen: beleg-erforderlich';
  end if;
  if p_abgeschlossen_am is not null then
    if p_abgeschlossen_am > now() + interval '5 minutes' then
      raise exception 'helmut_vorgang_abschliessen: zeitpunkt-in-zukunft';
    end if;
    if p_abgeschlossen_am < now() - interval '5 minutes' then
      raise exception 'helmut_vorgang_abschliessen: rueckdatierung-nur-korrektur';
    end if;
    v_am := p_abgeschlossen_am;
  end if;

  perform set_config('lock_timeout', '2s', true);
  -- Reservationen tabellenweit gegen nebenläufige Reservierung/Übernahme sperren;
  -- die Prüfung und der KO-Update sind damit eine atomare Einheit.
  lock table public.helmut_verstehen_reservierungen in share mode;
  if exists (
    select 1 from public.helmut_verstehen_reservierungen rv
     where rv.vorgang_id = v_vorgang
       and rv.zustand in ('offen', 'reserviert', 'modell-laeuft')
  ) then
    raise exception 'helmut_vorgang_abschliessen: aktive-reservierung';
  end if;
  perform 1
    from public.knowledge_objects k
   where k.vorgang_id = v_vorgang
   for update;

  update public.knowledge_objects k
     set status = 'abgeschlossen',
         abgeschlossen_am = case
           when k.status = 'abgeschlossen' and k.abgeschlossen_am is not null
             then k.abgeschlossen_am else v_am end,
         abschluss_beleg = case
           when k.status = 'abgeschlossen' and k.abgeschlossen_am is not null
             then coalesce(nullif(btrim(k.abschluss_beleg), ''), v_beleg)
           else v_beleg end,
         abschluss_korrigiert_am = case
           when k.status = 'abgeschlossen' and k.abgeschlossen_am is not null
             then k.abschluss_korrigiert_am else null end,
         abschluss_korrektur_grund = case
           when k.status = 'abgeschlossen' and k.abgeschlossen_am is not null
             then k.abschluss_korrektur_grund else null end,
         updated_at = now()
   where k.vorgang_id = v_vorgang
     and k.understanding_status = 'complete'
     and not exists (
       select 1 from public.helmut_verstehen_reservierungen rv
        where rv.vorgang_id = v_vorgang
          and rv.zustand in ('offen', 'reserviert', 'modell-laeuft'));
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    if exists (
      select 1 from public.helmut_verstehen_reservierungen rv
       where rv.vorgang_id = v_vorgang
         and rv.zustand in ('offen', 'reserviert', 'modell-laeuft')
    ) then
      raise exception 'helmut_vorgang_abschliessen: aktive-reservierung';
    end if;
    raise exception 'helmut_vorgang_abschliessen: kein-verstandener-vorgang';
  end if;
  return query
    select v_vorgang, v_rows, 'abgeschlossen'::text,
           (select max(k.abgeschlossen_am) from public.knowledge_objects k where k.vorgang_id = v_vorgang),
           (select max(k.abschluss_beleg) from public.knowledge_objects k where k.vorgang_id = v_vorgang);
end $$;

comment on function public.helmut_vorgang_abschliessen(text, text, timestamptz) is
  'Belegter Abschluss eines politischen Vorgangs: setzt status=abgeschlossen mit aktuellem Abschlusszeitpunkt und Pflicht-Beleg; atomar gegen Reservierungen gesperrt, idempotent (erster Abschlusszeitpunkt wird erhalten); Rückdatierung nur über helmut_vorgang_abschluss_korrigieren.';

-- Ausdrückliches Korrekturverfahren für historische Abschlusszeitpunkte. Nur
-- für bereits belegt abgeschlossene Vorgänge, mit Pflicht-Begründung und
-- atomarer Reservierungssperre; hinterlässt Zeitpunkt und Begründung der
-- Korrektur. Wird von der Admin-Verwaltung über
-- storage.korrigiereVorgangsabschluss / /api/admin/vorgang-abschluss-korrigieren
-- aufgerufen.
create or replace function public.helmut_vorgang_abschluss_korrigieren(
  p_vorgang_id text,
  p_beleg text,
  p_abgeschlossen_am timestamptz,
  p_begruendung text
)
returns table(
  vorgang_id text,
  geaenderte_zeilen integer,
  status text,
  abgeschlossen_am timestamptz,
  abschluss_beleg text,
  abschluss_korrigiert_am timestamptz,
  abschluss_korrektur_grund text
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_vorgang text := btrim(coalesce(p_vorgang_id, ''));
  v_beleg text := btrim(coalesce(p_beleg, ''));
  v_grund text := btrim(coalesce(p_begruendung, ''));
  v_korr timestamptz := now();
  v_rows integer := 0;
begin
  if v_vorgang = '' or length(v_vorgang) > 200 or v_vorgang ~ '[[:cntrl:]]' then
    raise exception 'helmut_vorgang_abschluss_korrigieren: vorgang-ungueltig';
  end if;
  if v_beleg = '' or length(v_beleg) > 500 or v_beleg ~ '[[:cntrl:]]' then
    raise exception 'helmut_vorgang_abschluss_korrigieren: beleg-erforderlich';
  end if;
  if v_grund = '' or length(v_grund) > 500 or v_grund ~ '[[:cntrl:]]' then
    raise exception 'helmut_vorgang_abschluss_korrigieren: begruendung-erforderlich';
  end if;
  if p_abgeschlossen_am is null then
    raise exception 'helmut_vorgang_abschluss_korrigieren: zeitpunkt-erforderlich';
  end if;
  if p_abgeschlossen_am > now() + interval '5 minutes' then
    raise exception 'helmut_vorgang_abschluss_korrigieren: zeitpunkt-in-zukunft';
  end if;

  perform set_config('lock_timeout', '2s', true);
  lock table public.helmut_verstehen_reservierungen in share mode;
  if exists (
    select 1 from public.helmut_verstehen_reservierungen rv
     where rv.vorgang_id = v_vorgang
       and rv.zustand in ('offen', 'reserviert', 'modell-laeuft')
  ) then
    raise exception 'helmut_vorgang_abschluss_korrigieren: aktive-reservierung';
  end if;
  perform 1
    from public.knowledge_objects k
   where k.vorgang_id = v_vorgang
   for update;
  if not exists (
    select 1 from public.knowledge_objects k
     where k.vorgang_id = v_vorgang
       and k.understanding_status = 'complete'
       and k.status = 'abgeschlossen'
       and k.abgeschlossen_am is not null
  ) then
    raise exception 'helmut_vorgang_abschluss_korrigieren: nicht-abgeschlossen';
  end if;

  update public.knowledge_objects k
     set abgeschlossen_am = p_abgeschlossen_am,
         abschluss_beleg = v_beleg,
         abschluss_korrigiert_am = v_korr,
         abschluss_korrektur_grund = v_grund,
         updated_at = now()
   where k.vorgang_id = v_vorgang
     and k.understanding_status = 'complete'
     and k.status = 'abgeschlossen'
     and k.abgeschlossen_am is not null
     and not exists (
       select 1 from public.helmut_verstehen_reservierungen rv
        where rv.vorgang_id = v_vorgang
          and rv.zustand in ('offen', 'reserviert', 'modell-laeuft'));
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'helmut_vorgang_abschluss_korrigieren: korrektur-nicht-moeglich';
  end if;
  return query
    select v_vorgang, v_rows, 'abgeschlossen'::text,
           p_abgeschlossen_am, v_beleg, v_korr, v_grund;
end $$;

comment on function public.helmut_vorgang_abschluss_korrigieren(text, text, timestamptz, text) is
  'Ausdrückliche Rückdatierungs-Korrektur eines bereits belegt abgeschlossenen Vorgangs mit Pflicht-Begründung; atomar gegen Reservierungen gesperrt, hinterlässt Korrekturzeitpunkt/-grund.';

-- Bestehende Auftragsbereinigung mit direkt im DELETE erneut geprüfter
-- Zielzeilenbedingung (Status erledigt + Frist) statt reiner ID-Liste. Die
-- Kandidaten werden weiterhin mit FOR UPDATE SKIP LOCKED gesperrt.
create or replace function public.helmut_jobs_bereinigen(
  p_aelter_als_tage integer default 14,
  p_trockenlauf     boolean default true,
  p_max_zeilen      integer default 5000
)
returns table(
  trockenlauf boolean,
  betroffen   bigint,
  geloescht   bigint,
  geschuetzt  bigint,
  grenze      timestamptz
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_grenze timestamptz := now() - (greatest(coalesce(p_aelter_als_tage, 14), 1) * interval '1 day');
  v_max    integer     := greatest(coalesce(p_max_zeilen, 5000), 1);
  v_betroffen bigint;
  v_geschuetzt bigint;
  v_geloescht bigint := 0;
begin
  select count(*) into v_betroffen
    from public.helmut_jobs j
   where j.status = 'erledigt' and j.finished_at < v_grenze;

  select count(*) into v_geschuetzt
    from public.helmut_jobs j
   where j.status in ('wartend', 'laeuft', 'fehlgeschlagen')
      or (j.status = 'erledigt' and j.finished_at >= v_grenze);

  if coalesce(p_trockenlauf, true) then
    return query select true, v_betroffen, 0::bigint, v_geschuetzt, v_grenze;
    return;
  end if;

  perform set_config('lock_timeout', '2s', true);
  with auswahl as materialized (
    select j.id
      from public.helmut_jobs j
     where j.status = 'erledigt' and j.finished_at < v_grenze
     order by j.finished_at asc, j.id asc
     for update of j skip locked
     limit v_max
  )
  delete from public.helmut_jobs j
   using auswahl a
   where j.id = a.id
     and j.status = 'erledigt'
     and j.finished_at < v_grenze;
  get diagnostics v_geloescht = row_count;

  return query select false, v_betroffen, v_geloescht, v_geschuetzt, v_grenze;
end;
$$;

revoke all on function public.helmut_retention_kandidaten(text, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.helmut_retention_uebersicht(timestamptz) from public, anon, authenticated;
revoke all on function public.helmut_retention_bereinigen(text, boolean, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.helmut_vorgang_abschliessen(text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.helmut_vorgang_abschluss_korrigieren(text, text, timestamptz, text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.helmut_retention_kandidaten(text, timestamptz, integer) to service_role';
    execute 'grant execute on function public.helmut_retention_uebersicht(timestamptz) to service_role';
    execute 'grant execute on function public.helmut_retention_bereinigen(text, boolean, integer, timestamptz) to service_role';
    execute 'grant execute on function public.helmut_vorgang_abschliessen(text, text, timestamptz) to service_role';
    execute 'grant execute on function public.helmut_vorgang_abschluss_korrigieren(text, text, timestamptz, text) to service_role';
  end if;
end $$;

notify pgrst, 'reload schema';
commit;

-- Nachpruefung (lesend):
--   select * from public.helmut_retention_uebersicht();
--   select * from public.helmut_retention_bereinigen('source_crawl_telemetry');            -- Trockenlauf
--   select * from public.helmut_retention_bereinigen('source_crawl_telemetry', false, 500); -- löscht wirklich
--   select * from public.helmut_vorgang_abschliessen('vg-…', 'Beleg (z. B. amtliche Drucksache/Quelle)');
--   select * from public.helmut_vorgang_abschluss_korrigieren('vg-…', 'Beleg', '2026-01-31T00:00:00Z', 'Begründung der historischen Korrektur');
