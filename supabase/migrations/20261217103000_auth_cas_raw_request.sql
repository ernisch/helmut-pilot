-- Additiver Transport für große CAS-Anfragen. Den neuen Anwendungsstand erst
-- nach freigegebener Migration und bestätigtem PostgREST-Schemacache ausrollen.
begin;
set local lock_timeout = '2s';

-- Das unbenannte JSON-Argument nimmt den Body direkt an. json_populate_record
-- dekodiert genau einen skalaren Datensatz, ohne den PostgREST-Record-Scan.
create type public.helmut_auth_patch_argumente as (
  p_id text, p_expected_revision text, p_new_revision uuid, p_set jsonb, p_remove text[]
);
revoke all on type public.helmut_auth_patch_argumente from public, anon, authenticated;
grant usage on type public.helmut_auth_patch_argumente to service_role;
create function public.helmut_auth_cas_patch_v3(json) returns table(id text)
language plpgsql security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  a public.helmut_auth_patch_argumente;
begin
  if json_typeof($1) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;
  if (select count(*) from json_object_keys($1)) <> 5
    or json_typeof($1->'p_id') is distinct from 'string'
    or coalesce(json_typeof($1->'p_expected_revision'), '') not in ('null', 'string')
    or json_typeof($1->'p_new_revision') is distinct from 'string'
    or json_typeof($1->'p_remove') is distinct from 'array'
  then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;
  if exists (select 1 from json_array_elements($1->'p_remove') as k(wert) where json_typeof(k.wert) <> 'string') then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;
  a := json_populate_record(null::public.helmut_auth_patch_argumente, $1);
  return query select r.id from public.helmut_auth_cas_patch_v2(
    a.p_id, a.p_expected_revision, a.p_new_revision, a.p_set, a.p_remove
  ) as r;
end;
$$;
revoke all on function public.helmut_auth_cas_patch_v3(json) from public, anon, authenticated;
grant execute on function public.helmut_auth_cas_patch_v3(json) to service_role;
notify pgrst, 'reload schema';
commit;
