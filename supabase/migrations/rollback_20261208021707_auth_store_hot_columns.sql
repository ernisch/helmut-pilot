-- Gesondertes Betriebs-GO. Der Rückweg führt die aktuellen Daten zusammen.
-- Die vorherige v1-Funktion und ihre Rechte bleiben erhalten.
begin;
set local lock_timeout = '5s';
lock table public.helmut_store in access exclusive mode;

update public.helmut_store s
set data = v.data, auth_cas_revision = null
from public.helmut_auth_store_v2 v
where s.id = v.id and s.auth_cas_revision is not null;

drop function public.helmut_auth_cas_patch_v2(text, text, uuid, jsonb, text[]);
drop view public.helmut_auth_store_v2;
drop trigger helmut_auth_guard_legacy_update_v2 on public.helmut_store;
drop function public.helmut_auth_guard_legacy_update_v2();
alter table public.helmut_store
  drop column auth_cas_revision,
  drop column auth_llm_usage,
  drop column auth_betriebskosten_budget;
notify pgrst, 'reload schema';
commit;
