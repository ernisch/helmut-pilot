begin;
set local lock_timeout = '2s';
set local statement_timeout = '20s';
drop function if exists public.helmut_quellenfaelligkeiten_leseseite(timestamptz, uuid);
drop index if exists public.helmut_jobs_quellenabschluss_lesezeit_idx;
notify pgrst, 'reload schema';
commit;
