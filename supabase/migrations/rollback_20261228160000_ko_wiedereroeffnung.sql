-- Stoppt nur den neuen Zugang. Audit und Spurwache bleiben absichtlich erhalten:
-- sonst könnten bereits wiedergeöffnete Vorgänge ihre historischen Belege verlieren.
begin;
drop function if exists public.helmut_ko_gezielt_wiedereroeffnen(text,jsonb,text,text,text);
notify pgrst, 'reload schema';
commit;
