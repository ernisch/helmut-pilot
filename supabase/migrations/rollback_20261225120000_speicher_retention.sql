-- Helmut — ROLLBACK zu 20261225120000_speicher_retention.sql
-- ============================================================================
-- Entfernt ausschließlich die drei Retention-Funktionen. Keine Daten werden
-- geändert oder gelöscht; bestehende Tabellen, Indizes und Fachfunktionen
-- bleiben unangetastet. Idempotent.
begin;

drop function if exists public.helmut_retention_bereinigen(text, boolean, integer, timestamptz);
drop function if exists public.helmut_retention_uebersicht(timestamptz);
drop function if exists public.helmut_retention_kandidaten(text, timestamptz, integer);

commit;

-- Nachpruefung (lesend):
--   select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public' and p.proname like 'helmut_retention_%';   -- 0
