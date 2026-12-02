-- Stand-Hash bindet nur noch INHALT, nicht den Fundweg.
-- ============================================================================
-- Befund F9 (02.12.2026): `standHash` nahm `source_name` und die volle
-- `raw`-Projektion auf. `retrievalPathId` wechselte bei 74 % der
-- Mehrfachversionen, `sourcePriority` bei 42 %, `originalUrl` bei 21 % —
-- derselbe Artikel galt als neue Fassung und blockierte im fail-closed
-- Fassungskonflikt (171 Analysen/Tag).
--
-- Die JS-Seite (lib/helmut/roh-quellenstaende.js) hasht jetzt nur noch
-- id, url, canonical_url, title, summary, normalisiertes published_at,
-- source_name und die INHALTLICHEN raw-Belege:
--   helmutDipQuellfelder, helmutPardokBeleg, parlamentsdatenHerkunft,
--   sachsenMedienservice
--
-- RUECKWAERTSKOMPATIBEL: Archivzeilen mit dem ALTEN Hash bleiben gueltig.
-- Beide Formen werden geprueft; eine dritte, unbekannte Form wird weiterhin
-- abgelehnt (Integritaetsschutz unveraendert).
begin;

create or replace function public.helmut_quellenfassung_dokument(roh_id text, archiv_id text, vollhash text, a jsonb)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog, public as $$
declare d jsonb := a->'dokument'; parts text[]; stand text; stand_alt text; datum text; inhaltliche_raw jsonb;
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
  -- Nur inhaltliche Belege; leere Auswahl wird zu JSON null (wie in JS).
  inhaltliche_raw := (
    select coalesce(jsonb_object_agg(e.key, e.value), 'null'::jsonb)
    from jsonb_each(coalesce(d->'raw', '{}'::jsonb)) as e
    where e.key in ('helmutDipQuellfelder','helmutPardokBeleg','parlamentsdatenHerkunft','sachsenMedienservice')
  );
  stand := encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
    d->'id',d->'url',d->'canonical_url',d->'title',d->'summary',datum,d->'source_name',inhaltliche_raw)), 'UTF8')), 'hex');
  -- Altform (vor 02.12.2026): volle raw-Projektion. Bleibt fuer Bestandszeilen gueltig.
  stand_alt := encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
    d->'id',d->'url',d->'canonical_url',d->'title',d->'summary',datum,d->'source_name',d->'raw')), 'UTF8')), 'hex');
  if stand is distinct from parts[3] and stand_alt is distinct from parts[3] then
    raise exception 'ko-quellenfassung-standhash-abweichend'; end if;
  return d;
end $$;

commit;
