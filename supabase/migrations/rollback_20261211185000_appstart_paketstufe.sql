begin;
drop function if exists public.helmut_appstart_paketstufe(text, date, text, integer);
notify pgrst, 'reload schema';
commit;
