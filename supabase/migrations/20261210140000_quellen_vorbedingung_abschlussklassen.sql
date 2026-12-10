-- Wartende Nur-Titel-Zeilen und bewusst beendete Artikelauftraege
-- aus den Vorbedingungen herausnehmen. Laufende Analysen, Pflichtluecken,
-- Mandatsfilter, Funktionssignaturen und Ausfuehrungsrechte bleiben erhalten.
-- Rollback: rollback_20261210140000_quellen_vorbedingung_abschlussklassen.sql

begin;

create or replace function public.helmut_jobs_offen(
  p_fenster text[] default null,
  p_typen   text[] default null,
  p_mandat  text   default null
)
returns table(
  offen            bigint,
  wartend          bigint,
  laufend          bigint,
  fehlgeschlagen   bigint,
  erledigt         bigint
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select
    count(*) filter (where j.status in ('wartend','laeuft'))  as offen,
    count(*) filter (where j.status = 'wartend')              as wartend,
    count(*) filter (where j.status = 'laeuft')               as laufend,
    count(*) filter (where j.status = 'fehlgeschlagen')       as fehlgeschlagen,
    count(*) filter (where j.status = 'erledigt')             as erledigt
    from public.helmut_jobs j
   where (p_fenster is null or j.freshness_window = any(p_fenster))
     and (p_typen   is null or j.job_type = any(p_typen))
     and (
       nullif(btrim(p_mandat, E' \t\n\r\f\v'), '') is null
       or nullif(btrim(j.tenant_id, E' \t\n\r\f\v'), '') is null
       or btrim(j.tenant_id, E' \t\n\r\f\v') = btrim(p_mandat, E' \t\n\r\f\v')
     )
     -- Gleiche Abschlussklassen wie die globale Queue-Kennzahl.
     -- Laufende Arbeit und belegte Pflichtluecken bleiben sichtbar.
     and case
       when j.job_type = 'document_understanding' and j.status = 'wartend'
         then public.helmut_abschluss_klasse(j.last_error) <> 'titel'
       when j.job_type = 'document_understanding' and j.status = 'fehlgeschlagen'
         then public.helmut_abschluss_klasse(j.last_error) not in ('gewollt', 'titel')
       else true
     end;
$$;

create or replace function public.helmut_jobs_tagesstand(
  p_fenster text[] default null,
  p_typen   text[] default null,
  p_mandat  text   default null
)
returns table(
  offen            bigint,
  wartend          bigint,
  laufend          bigint,
  fehlgeschlagen   bigint,
  erledigt         bigint
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select
    count(*) filter (where j.status in ('wartend','laeuft'))  as offen,
    count(*) filter (where j.status = 'wartend')              as wartend,
    count(*) filter (where j.status = 'laeuft')               as laufend,
    count(*) filter (where j.status = 'fehlgeschlagen')       as fehlgeschlagen,
    count(*) filter (where j.status = 'erledigt')             as erledigt
    from public.helmut_jobs j
   where (p_fenster is null or coalesce(j.last_seen_window,j.freshness_window) = any(p_fenster))
     and (p_typen   is null or j.job_type = any(p_typen))
     and (
       nullif(btrim(p_mandat, E' \t\n\r\f\v'), '') is null
       or nullif(btrim(j.tenant_id, E' \t\n\r\f\v'), '') is null
       or btrim(j.tenant_id, E' \t\n\r\f\v') = btrim(p_mandat, E' \t\n\r\f\v')
     )
     -- Gleiche Abschlussklassen wie die globale Queue-Kennzahl.
     -- Laufende Arbeit und belegte Pflichtluecken bleiben sichtbar.
     and case
       when j.job_type = 'document_understanding' and j.status = 'wartend'
         then public.helmut_abschluss_klasse(j.last_error) <> 'titel'
       when j.job_type = 'document_understanding' and j.status = 'fehlgeschlagen'
         then public.helmut_abschluss_klasse(j.last_error) not in ('gewollt', 'titel')
       else true
     end;
$$;

commit;
