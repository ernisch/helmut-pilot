-- Helmut — ROLLBACK zu 20261225120000_speicher_retention.sql
-- ============================================================================
-- Entfernt die Retention-Funktionen, den Abschluss-RPC, den Korrektur-RPC
-- sowie die vier additiven Abschluss-/Korrektur-Spalten und stellt die
-- frühere Fassung von helmut_jobs_bereinigen wieder her. Bestehende
-- Fachfunktionen/-daten bleiben sonst unangetastet; ein Rollback verwirft
-- die neuen Abschluss-/Korrekturmetadaten.
begin;

drop function if exists public.helmut_vorgang_abschliessen(text, text, timestamptz);
drop function if exists public.helmut_vorgang_abschluss_korrigieren(text, text, timestamptz, text);
drop function if exists public.helmut_retention_bereinigen(text, boolean, integer, timestamptz);
drop function if exists public.helmut_retention_uebersicht(timestamptz);
drop function if exists public.helmut_retention_kandidaten(text, timestamptz, integer);

-- Frühere Fassung der bestehenden Auftragsbereinigung wiederherstellen
-- (Stand 20260808_jobqueue_bereinigung.sql; Rollback ist idempotent).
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
set search_path = public, pg_temp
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
  with kandidaten as (
    select j.id from public.helmut_jobs j
     where j.status = 'erledigt' and j.finished_at < v_grenze
     order by j.finished_at asc
     for update skip locked
     limit v_max
  )
  delete from public.helmut_jobs j using kandidaten k where j.id = k.id;
  get diagnostics v_geloescht = row_count;
  return query select false, v_betroffen, v_geloescht, v_geschuetzt, v_grenze;
end;
$$;

alter table public.knowledge_objects
  drop column if exists abschluss_korrektur_grund,
  drop column if exists abschluss_korrigiert_am,
  drop column if exists abschluss_beleg,
  drop column if exists abgeschlossen_am;

commit;

-- Nachpruefung (lesend):
--   select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public' and p.proname like 'helmut_retention_%';   -- 0
--   select count(*) from information_schema.columns
--    where table_schema='public' and table_name='knowledge_objects'
--      and column_name in ('abgeschlossen_am','abschluss_beleg',
--                          'abschluss_korrigiert_am','abschluss_korrektur_grund'); -- 0
