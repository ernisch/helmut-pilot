-- Vor dem Datenbankrückweg alle Anwendungsdienste auf den v2-Aufrufer wechseln.
-- Keine Konten-, Nutzungs- oder Budgetdaten verändern.
begin;
set local lock_timeout = '2s';
drop function public.helmut_auth_cas_patch_v3(json);
drop type public.helmut_auth_patch_argumente;
notify pgrst, 'reload schema';
commit;
