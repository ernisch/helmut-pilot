-- Rollback der beleggebundenen Wiedervorlage (05.12.2026)
-- Die Funktion ist neu; der Rueckweg entfernt sie vollstaendig. Keine Daten-,
-- Tabellen- oder Spaltenaenderung. Bereits wiedervorgelegte Auftraege bleiben
-- gueltig (status/attempts/last_error sind regulaere Warteschlangenfelder).
begin;

drop function if exists public.helmut_jobs_wiedervorlage_belegt(text[], integer, integer, integer, text[], boolean);

commit;
