-- Erst nach Ausrollung des kompatiblen Lesers und gesondertem Production-GO.
-- Die neuen Spalten bleiben bis zum ersten v2-Patch NULL. Kein Backfill.
begin;
set local lock_timeout = '5s';
alter table public.helmut_store
  add column auth_cas_revision uuid,
  add column auth_llm_usage jsonb,
  add column auth_betriebskosten_budget jsonb;

create view public.helmut_auth_store_v2 with (security_invoker = true) as
  select s.id, s.data as cold_data,
    coalesce(s.auth_cas_revision::text, s.data->>'_authStoreRevision') as auth_revision,
    case when s.auth_cas_revision is null then s.data->'llmUsage' else s.auth_llm_usage end as llm_usage,
    case when s.auth_cas_revision is null then s.data->'betriebskostenBudget'
      else s.auth_betriebskosten_budget end as betriebskosten_budget,
    case when s.auth_cas_revision is null then s.data else
      s.data || jsonb_build_object('_authStoreRevision', s.auth_cas_revision::text)
      || case when s.auth_llm_usage is null then '{}'::jsonb
           else jsonb_build_object('llmUsage', s.auth_llm_usage) end
      || case when s.auth_betriebskosten_budget is null then '{}'::jsonb
           else jsonb_build_object('betriebskostenBudget', s.auth_betriebskosten_budget) end
    end as data
  from public.helmut_store s
  where right(s.id, 5) = '-auth';
revoke all on public.helmut_auth_store_v2 from public, anon, authenticated;
grant select on public.helmut_auth_store_v2 to service_role;

-- Alte Rohschreiber dürfen eine getrennte Zeile nicht mehr überschreiben.
-- Der Layoutmarker im Roh-JSON ist keine gültige v1-Revision. Der Trigger
-- schützt zusätzlich vor unbedingten Updates historischer Operationsskripte.
create function public.helmut_auth_guard_legacy_update_v2() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public
as $$
begin
  raise exception using errcode = '55000', message = 'auth-cas-patch: v2-lesestand-erforderlich';
end;
$$;
revoke all on function public.helmut_auth_guard_legacy_update_v2() from public, anon, authenticated;
create trigger helmut_auth_guard_legacy_update_v2 before update of data on public.helmut_store
  for each row when (old.auth_cas_revision is not null
    and new.auth_cas_revision is not distinct from old.auth_cas_revision)
  execute function public.helmut_auth_guard_legacy_update_v2();

create function public.helmut_auth_cas_patch_v2(
  p_id text, p_expected_revision text, p_new_revision uuid,
  p_set jsonb, p_remove text[]
) returns table(id text)
language plpgsql security invoker set search_path = pg_catalog, public
as $$
declare
  split_keys constant text[] := array['_authStoreRevision', 'llmUsage', 'betriebskostenBudget'];
  cold_set jsonb;
  cold_remove text[];
begin
  if p_id is null or length(p_id) not between 6 and 200 or right(p_id, 5) <> '-auth'
    or p_new_revision is null
    or (p_expected_revision is not null and lower(p_expected_revision) = p_new_revision::text)
    or (p_expected_revision is not null and p_expected_revision !~* '^[a-f0-9-]{36}$')
    or jsonb_typeof(p_set) is distinct from 'object'
    or p_set ? '_authStoreRevision' or p_remove is null
    or exists (select 1 from unnest(p_remove) k
      where k is null or k = '' or k = '_authStoreRevision' or p_set ? k)
  then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;
  cold_set := p_set - split_keys;
  cold_remove := array(select k from unnest(p_remove) k where not (k = any(split_keys)));

  -- Auch beim ersten Patch bleiben Revision und alle Teilwerte ein einziger CAS.
  -- Unveränderte Spaltenwerte behalten ihren TOAST-Verweis. SQL-NULL ist ein
  -- fehlender Schlüssel, JSON-null bleibt als vorhandener Wert erhalten.
  return query
    update public.helmut_store s
    set data = case
          when s.auth_cas_revision is null then (((s.data - cold_remove) || cold_set) - split_keys)
            || jsonb_build_object('_authStoreRevision', 'auth-store-v2')
          when cold_set <> '{}'::jsonb or cardinality(cold_remove) > 0 then (s.data - cold_remove) || cold_set
          else s.data end,
        auth_llm_usage = case
          when p_set ? 'llmUsage' then p_set->'llmUsage'
          when 'llmUsage' = any(p_remove) then null
          when s.auth_cas_revision is null then s.data->'llmUsage'
          else s.auth_llm_usage end,
        auth_betriebskosten_budget = case
          when p_set ? 'betriebskostenBudget' then p_set->'betriebskostenBudget'
          when 'betriebskostenBudget' = any(p_remove) then null
          when s.auth_cas_revision is null then s.data->'betriebskostenBudget'
          else s.auth_betriebskosten_budget end,
        auth_cas_revision = p_new_revision
    where s.id = p_id
      and (s.auth_cas_revision is not null or jsonb_typeof(s.data) = 'object')
      and coalesce(s.auth_cas_revision::text, s.data->>'_authStoreRevision') is not distinct from p_expected_revision
    returning s.id;
end;
$$;
revoke all on function public.helmut_auth_cas_patch_v2(text, text, uuid, jsonb, text[])
  from public, anon, authenticated;
grant execute on function public.helmut_auth_cas_patch_v2(text, text, uuid, jsonb, text[])
  to service_role;
notify pgrst, 'reload schema';
commit;
