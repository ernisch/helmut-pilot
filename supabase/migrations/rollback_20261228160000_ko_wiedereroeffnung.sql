-- Stoppt nur den neuen Zugang. Audit und Spurwache bleiben absichtlich erhalten:
-- sonst könnten bereits wiedergeöffnete Vorgänge ihre historischen Belege verlieren.
begin;
drop function if exists public.helmut_ko_gezielt_wiedereroeffnen(text,jsonb,text,text,text);
drop function if exists helmut_authz.ko_wiedereroeffnung_vorschau(text,text,text,text);
drop function if exists helmut_authz.ko_wiedereroeffnung_kern(text,jsonb,text,text,text,boolean);
notify pgrst, 'reload schema';
commit;
