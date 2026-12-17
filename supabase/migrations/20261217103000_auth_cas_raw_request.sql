-- Additiver Transport für große CAS-Anfragen. Den neuen Anwendungsstand erst
-- nach freigegebener Migration und bestätigtem PostgREST-Schemacache ausrollen.
begin;
set local lock_timeout = '2s';

-- Das unbenannte Argument erhält den JSON-Body unmittelbar. Bei benannten
-- Argumenten materialisiert PostgREST den vollständigen Body in json_to_record.
-- Der Schreibschutz bleibt vollständig in der bestehenden atomaren Funktion.
create function public.helmut_auth_cas_patch_v3(jsonb) returns table(id text)
language plpgsql security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  felder constant text[] := array[
    'p_id', 'p_expected_revision', 'p_new_revision', 'p_set', 'p_remove'
  ];
begin
  if jsonb_typeof($1) is distinct from 'object'
    or not ($1 ?& felder)
    or $1 - felder <> '{}'::jsonb
    or jsonb_typeof($1->'p_id') is distinct from 'string'
    or jsonb_typeof($1->'p_expected_revision') not in ('null', 'string')
    or jsonb_typeof($1->'p_new_revision') is distinct from 'string'
    or jsonb_typeof($1->'p_remove') is distinct from 'array'
  then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;

  if exists (
    select 1 from jsonb_array_elements($1->'p_remove') as k(wert)
    where jsonb_typeof(k.wert) <> 'string'
  ) then
    raise exception using errcode = '22023', message = 'auth-cas-patch: argumente';
  end if;

  return query select r.id from public.helmut_auth_cas_patch_v2(
    $1->>'p_id', $1->>'p_expected_revision', ($1->>'p_new_revision')::uuid,
    $1->'p_set', array(select jsonb_array_elements_text($1->'p_remove'))
  ) as r;
end;
$$;
revoke all on function public.helmut_auth_cas_patch_v3(jsonb)
  from public, anon, authenticated;
grant execute on function public.helmut_auth_cas_patch_v3(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
