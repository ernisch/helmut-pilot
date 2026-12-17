begin;
set local lock_timeout = '2s';

create type public.helmut_auth_patch_argumente as (
  p_id json, p_expected_revision json, p_new_revision json, p_set jsonb, p_remove json
);
revoke all on type public.helmut_auth_patch_argumente from public, anon, authenticated;
grant usage on type public.helmut_auth_patch_argumente to service_role;

create function public.helmut_auth_cas_patch_v3(json) returns table(id text)
language plpgsql security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  felder constant text[] := array[
    'p_id', 'p_expected_revision', 'p_new_revision', 'p_set', 'p_remove'
  ];
  schluessel text[];
  a public.helmut_auth_patch_argumente;
begin
  if json_typeof($1) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;
  schluessel := array(select json_object_keys($1));
  if cardinality(schluessel) <> cardinality(felder) or not schluessel @> felder then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;

  a := json_populate_record(null::public.helmut_auth_patch_argumente, $1);
  if json_typeof(a.p_id) is distinct from 'string'
    or coalesce(json_typeof(a.p_expected_revision), 'null') not in ('null', 'string')
    or json_typeof(a.p_new_revision) is distinct from 'string'
    or json_typeof(a.p_remove) is distinct from 'array'
  then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;
  if exists (select 1 from json_array_elements(a.p_remove) as k(wert) where json_typeof(k.wert) <> 'string') then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;
  return query select r.id from public.helmut_auth_cas_patch_v2(
    a.p_id #>> '{}', a.p_expected_revision #>> '{}', (a.p_new_revision #>> '{}')::uuid,
    a.p_set, array(select json_array_elements_text(a.p_remove))
  ) as r;
end;
$$;
revoke all on function public.helmut_auth_cas_patch_v3(json) from public, anon, authenticated;
grant execute on function public.helmut_auth_cas_patch_v3(json) to service_role;
notify pgrst, 'reload schema';
commit;
