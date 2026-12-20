-- Erst die kompatible bisherige Worker-Revision wiederherstellen.
-- Gebundene Versionen, Archive und CAS-Quittungen bleiben erhalten.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
drop function public.helmut_verstehen_speichere_mit_direktfassung(text,text,bigint,jsonb,text,jsonb,jsonb);
drop function public.helmut_amtliche_direktfassung_bestand(text);
notify pgrst, 'reload schema';
commit;
