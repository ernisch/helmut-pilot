-- Rollback zu 20261222170500_ko_quellenfassung_eine_formel.sql
-- Stellt die Pruefung aus 20261202120000 wortgleich wieder her.
-- ACHTUNG: Artikel mit verschachtelten Herkunftsfeldern (DIP, EUR-Lex, Destatis, ...)
-- werden danach wieder abgewiesen. Es gehen keine Daten verloren.
begin;

create or replace function public.helmut_quellenfassung_dokument(roh_id text, archiv_id text, vollhash text, a jsonb)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, public as $$
declare d jsonb := a->'dokument'; parts text[]; stand text; stand_alt text; stand_jsonnull text; datum text; inhaltliche_raw jsonb;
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
  -- Nur inhaltliche Belege. Leere Auswahl muss SQL-NULL werden, denn
  -- `inhaltlicherRaw()` in lib/helmut/roh-quellenstaende.js gibt fuer eine leere
  -- Auswahl ebenfalls `null` zurueck. Ein JSONB-`null` waere nicht dasselbe.
  select case when count(*) = 0 then null
    else jsonb_object_agg(e.key, e.value order by e.key collate "C") end
    into inhaltliche_raw
    from jsonb_each(coalesce(d->'raw', '{}'::jsonb)) as e
    where e.key in ('helmutDipQuellfelder','helmutPardokBeleg','parlamentsdatenHerkunft','sachsenMedienservice');
  stand := encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
    d->'id',d->'url',d->'canonical_url',d->'title',d->'summary',datum,d->'source_name',inhaltliche_raw)), 'UTF8')), 'hex');
  -- Altform (vor 02.12.2026): volle raw-Projektion. Bleibt fuer Bestandszeilen gueltig.
  stand_alt := encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
    d->'id',d->'url',d->'canonical_url',d->'title',d->'summary',datum,d->'source_name',d->'raw')), 'UTF8')), 'hex');
  -- Altform 2 (Fassung 02.12.2026, wenige Stunden aktiv): die leere Auswahl wurde als
  -- JSONB-`null` serialisiert (`'null'::jsonb` statt SQL-NULL). Der JS-Stand passte dadurch
  -- nicht mehr zu seinem Archivbeleg — `quellenstand-bindung` fuer Dokumente ohne
  -- inhaltliche raw-Felder. Bleibt fuer die in dieser Zeit geschriebenen Zeilen gueltig.
  stand_jsonnull := encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
    d->'id',d->'url',d->'canonical_url',d->'title',d->'summary',datum,d->'source_name',
    coalesce(inhaltliche_raw, 'null'::jsonb))), 'UTF8')), 'hex');
  if stand is distinct from parts[3] and stand_alt is distinct from parts[3]
    and stand_jsonnull is distinct from parts[3] then
    raise exception 'ko-quellenfassung-standhash-abweichend'; end if;
  return d;
end $$;

drop function if exists public.helmut_quellenfassung_json_gespeichert(jsonb);

commit;
