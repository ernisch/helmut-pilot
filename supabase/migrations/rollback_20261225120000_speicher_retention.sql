-- Helmut — ROLLBACK zu 20261225120000_speicher_retention.sql
-- ============================================================================
-- Entfernt die Retention-Funktionen und den Abschluss-RPC sowie die beiden
-- additiven Abschluss-Spalten. Bestehende Fachfunktionen/-daten bleiben
-- unangetastet; ein Rollback verwirft lediglich die neuen Abschlussmetadaten.
begin;

drop function if exists public.helmut_vorgang_abschliessen(text, text, timestamptz);
drop function if exists public.helmut_retention_bereinigen(text, boolean, integer, timestamptz);
drop function if exists public.helmut_retention_uebersicht(timestamptz);
drop function if exists public.helmut_retention_kandidaten(text, timestamptz, integer);

alter table public.knowledge_objects
  drop column if exists abschluss_beleg,
  drop column if exists abgeschlossen_am;

commit;

-- Nachpruefung (lesend):
--   select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public' and p.proname like 'helmut_retention_%';   -- 0
--   select count(*) from information_schema.columns
--    where table_schema='public' and table_name='knowledge_objects'
--      and column_name in ('abgeschlossen_am','abschluss_beleg');        -- 0
