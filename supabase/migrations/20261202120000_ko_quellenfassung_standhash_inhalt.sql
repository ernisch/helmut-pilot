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
-- Drei Formen werden geprueft; eine vierte, unbekannte Form wird weiterhin
-- abgelehnt (Integritaetsschutz unveraendert).
--
-- KORREKTUR 02.12.2026 (F14): Die erste Fassung dieser Migration serialisierte
-- eine LEERE inhaltliche Auswahl als JSONB-`null` (`'null'::jsonb`). JS erzeugt
-- dafuer aber SQL-NULL (`inhaltlicherRaw()`), deshalb passte der neu berechnete
-- Stand fuer jedes Dokument OHNE inhaltliche raw-Felder nicht mehr zu seinem
-- Archivbeleg — `quellenstand-bindung` (281 Dokumente in einem Lauf). Die leere
-- Auswahl wird jetzt als SQL-NULL erzeugt; die JSONB-`null`-Form bleibt als
-- zweite Altform gueltig, damit bereits geschriebene Zeilen lesbar bleiben.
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

-- ── SELBSTTEST GEGEN DIE JS-WAHRHEIT (F14, fail-closed) ────────────────────────────────
-- Belegter Schaden 02.12.2026: Die erste Fassung dieser Migration erzeugte fuer eine
-- LEERE inhaltliche Auswahl ein JSONB-`null`, JS aber SQL-NULL. Ergebnis: 281 Dokumente
-- scheiterten mit `quellenstand-bindung`, ohne dass ein Test das vorher zeigte.
--
-- Der folgende Vergleich kann in der Datenbank nur EINE Seite pruefen. Deshalb steht der
-- erwartete Wert hier als Konstante: er ist mit `roh-quellenstaende.standHash()` fuer ein
-- Dokument OHNE inhaltliche raw-Felder berechnet. Weicht die SQL-Berechnung ab, bricht
-- die GESAMTE Migration in ihrer Transaktion — kein halber Zustand, keine stille Abweichung.
do $$
declare
  d jsonb := ('{"id":"rd-' || repeat('a', 64) || '",'
    || '"url":"https://example.invalid/selbsttest",'
    || '"canonical_url":"https://example.invalid/selbsttest",'
    || '"title":"Selbsttest","summary":"Inhalt",'
    || '"published_at":"2026-12-02T00:00:00.000Z",'
    || '"source_name":"Beispielamt","raw":{"sourcePriority":95}}')::jsonb;
  -- Erwartung aus lib/helmut/roh-quellenstaende.js standHash() (Node, 02.12.2026).
  erwartet constant text := '0d174a6fb80682cf565d4efd40862286eb62d3f637b22fcbf7c38cbb20bfbac3';
  datum text; inhaltliche_raw jsonb; stand text;
begin
  datum := case when d->>'published_at' is null then null else
    to_char((d->>'published_at')::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end;
  select case when count(*) = 0 then null
    else jsonb_object_agg(e.key, e.value order by e.key collate "C") end
    into inhaltliche_raw
    from jsonb_each(coalesce(d->'raw', '{}'::jsonb)) as e
    where e.key in ('helmutDipQuellfelder','helmutPardokBeleg','parlamentsdatenHerkunft','sachsenMedienservice');
  stand := encode(sha256(convert_to(public.helmut_quellenfassung_json(jsonb_build_array(
    d->'id',d->'url',d->'canonical_url',d->'title',d->'summary',datum,d->'source_name',inhaltliche_raw)), 'UTF8')), 'hex');
  if stand is distinct from erwartet then
    raise exception 'standhash-selbsttest-abweichend: SQL % statt JS %', stand, erwartet;
  end if;
end $$;

commit;
