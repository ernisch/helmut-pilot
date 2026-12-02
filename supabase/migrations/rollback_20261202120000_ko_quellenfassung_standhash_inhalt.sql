-- Rollback zu 20261202120000_ko_quellenfassung_standhash_inhalt.sql
-- Stellt die Stand-Hash-Pruefung wieder auf die reine Altform (volle raw-Projektion) zurueck.
-- ACHTUNG: Nach dem Rollback sind Rohstaende mit dem neuen inhaltlichen Hash nicht mehr
-- lesbar. Nur anwenden, wenn der Code ebenfalls zurueckgerollt wird.
begin;

create or replace function public.helmut_quellenfassung_dokument(roh_id text, archiv_id text, vollhash text, a jsonb)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, public as $$
declare d jsonb := a->'dokument'; parts text[]; stand text; datum text;
begin
  parts := regexp_match(archiv_id, '^([A-Za-z0-9_-]{1,100})-rohstand-([a-f0-9]{64})-([a-f0-9]{64})$');
  if parts is null or position('-p-' in parts[1]) > 0
    or vollhash is null or vollhash !~ '^[a-f0-9]{64}$'
    or roh_id is distinct from 'rd-' || parts[2]
    or a is null or a->'version' is distinct from '1'::jsonb
    or jsonb_typeof(d) is distinct from 'object'
    or d->>'id' is distinct from roh_id or a->>'quellenHash' is distinct from parts[3]
    or encode(sha256(convert_to(public.helmut_quellenfassung_json(a), 'UTF8')), 'hex') is distinct from vollhash
    then raise exception 'ko-quellenfassung-archiv-abweichend'; end if;
  datum := case when d->>'published_at' is null then null else
    to_char((d->>'published_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end;
  stand := encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
    d->'id',d->'url',d->'canonical_url',d->'title',d->'summary',datum,d->'source_name',d->'raw')), 'UTF8')), 'hex');
  if stand is distinct from parts[3] then raise exception 'ko-quellenfassung-standhash-abweichend'; end if;
  return d;
end $$;

commit;
