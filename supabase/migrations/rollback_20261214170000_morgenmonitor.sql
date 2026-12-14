begin;
set local lock_timeout = '5s';
-- Das Journal bleibt erhalten, damit ein Rollback die Tages- und
-- Periodengrenzen bei erneuter Freigabe nicht zurücksetzt.
drop function if exists public.helmut_morgenmonitor_lesen(uuid, text);
drop function if exists public.helmut_morgenmonitor_reservieren();
drop function if exists helmut_morgenmonitor.zeitpunkt(text);
drop function if exists helmut_morgenmonitor.reservieren(timestamptz);
commit;
