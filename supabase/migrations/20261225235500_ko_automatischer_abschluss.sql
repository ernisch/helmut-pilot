-- Automatischer belegter KO-Abschluss (25.12.2026), FREIGABEPFLICHTIG: additiv.
-- Setzt die Abschluss-Spalten aus 20261225120000_speicher_retention.sql und
-- public.helmut_quellenfassung_json(jsonb) aus 20261127131039 voraus.
--
-- GRUNDSAETZE: Kein Abschluss allein wegen Alters. Ein Vorgang wird nur dann
-- automatisch abgeschlossen, wenn ALLE KOs seiner Vorgangsfamilie vollstaendig
-- verstanden, nicht anderweitig geschuetzt und durch einen gueltigen amtlichen
-- DIP-Endbeleg belegt sind:
--   * gueltiger, hashgebundener DIP-Vorgangsstand (neuester Stand je Vorgang),
--   * ausdruecklicher DIP-Beratungsstand "Verkündet" oder "Abgeschlossen" bzw.
--     "Beantwortet" nur bei "Kleine Anfrage", ODER gueltiger BGBl-Verkündungsbeleg
--     (eigene addon-Zeile) bei WP21-Gesetzgebung,
--   * keine offene/aktive oder unbekannte Verstehens-Reservierung,
--   * keine offenen/laufenden Auftraege mit Bezug zu Vorgang, KO oder Rohdokument,
--   * keine Relation zu einem KO ausserhalb derselben Vorgangsfamilie,
--   * keine Nutzerbindung (decisions/topic_memory/interactions/office_outputs/
--     matching_results), keine geschuetzte KO-Quellenfassung, keine Frist,
--   * nicht bereits abgeschlossen/korrigiert, kein Pending/Failed/Ausgeschlossen.
-- Fehlende, unklare oder unlesbare Belege fuehren fail closed zum Nicht-Abschluss.
-- Die Regel ist deterministisch, begrenzt, batchfaehig und idempotent; der
-- Abschlusszeitpunkt ist die aktuelle Zeit (keine automatische Rueckdatierung).
--
-- Rollback: rollback_20261225235500_ko_automatischer_abschluss.sql (gleiches Verzeichnis).
begin;

set local lock_timeout = '2s';

-- Vorbedingungen fail closed pruefen (keine stille Teilfunktion ohne Basis).
do $$
begin
  if to_regprocedure('public.helmut_quellenfassung_json(jsonb)') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_quellenfassung_json fehlt (20261127131039)';
  end if;
  if to_regclass('public.helmut_ko_quellenfassungen') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_ko_quellenfassungen fehlt (20261127131039)';
  end if;
  if to_regprocedure('public.helmut_ko_quellen_verknuepfe(jsonb,jsonb,jsonb)') is null
     and to_regprocedure('public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb,jsonb,jsonb)') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_ko_quellen_verknuepfe fehlt (20261127131039)';
  end if;
  if to_regprocedure('public.helmut_verstehen_speichere_mit_direktfassung(text,text,bigint,jsonb,text,jsonb,jsonb)') is null
     and to_regprocedure('public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text,text,bigint,jsonb,text,jsonb,jsonb)') is null then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung helmut_verstehen_speichere_mit_direktfassung fehlt (20261220110500)';
  end if;
  if not exists (
    select 1
      from information_schema.columns c
     where c.table_schema = 'public'
       and c.table_name = 'knowledge_objects'
       and c.column_name in ('abgeschlossen_am', 'abschluss_beleg', 'abschluss_korrigiert_am', 'abschluss_korrektur_grund')
     group by c.table_name
    having count(*) = 4
  ) then
    raise exception 'helmut_ko_automatischer_abschluss: voraussetzung Abschluss-Spalten fehlen (20261225120000)';
  end if;
end $$;

alter table public.knowledge_objects
  add column if not exists abschluss_automatik text;

comment on column public.knowledge_objects.abschluss_automatik is
  'Automatik-Kennzeichnung des Abschlusses (z. B. dip-amtlich-endbeleg-v1); NULL bei manuellem Abschluss. Aendert die bestehende Admin-/Korrektur-Semantik nicht.';

-- Quellenfassungen sind append-only (service_role hat nur SELECT/INSERT). Ein
-- exklusiver Advisory-Lock im Automatiklauf und ein Shared-Lock je INSERT
-- serialisieren sie ohne Lockerung der Tabellenrechte wie eine SHARE-Tabellensperre.
create or replace function public.helmut_ko_quellenfassung_sperre()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  perform pg_advisory_xact_lock_shared(7420261227::bigint);
  return new;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.helmut_ko_quellenfassungen'::regclass
       and tgname = 'helmut_ko_quellenfassung_sperre'
       and not tgisinternal
  ) then
    create trigger helmut_ko_quellenfassung_sperre
      before insert on public.helmut_ko_quellenfassungen
      for each row execute function public.helmut_ko_quellenfassung_sperre();
  end if;
end $$;

-- Einheitliche Sperrreihenfolge gegen Deadlocks: Jeder Quellenfassungs-Schreiber
-- nimmt die Shared-Advisory-Sperre VOR seiner ersten geschuetzten Tabellen-/Zeilen-
-- sperre bzw. DML; der Automatiklauf nimmt die exklusive Sperre ebenfalls zuerst.
-- Die bisherigen Rumpfe bleiben unveraendert als interne Funktion erhalten.
do $$
begin
  if to_regprocedure('public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb,jsonb,jsonb)') is null then
    alter function public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb)
      rename to helmut_ko_quellen_verknuepfe_ohne_sperre;
  end if;
  if to_regprocedure('public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text,text,bigint,jsonb,text,jsonb,jsonb)') is null then
    alter function public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb)
      rename to helmut_verstehen_speichere_mit_direktfassung_ohne_sperre;
  end if;
end $$;

create or replace function public.helmut_ko_quellen_verknuepfe(
  p_links jsonb,
  p_versionen jsonb default '{}'::jsonb,
  p_fassungen jsonb default null
)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  perform pg_advisory_xact_lock_shared(7420261227::bigint);
  return public.helmut_ko_quellen_verknuepfe_ohne_sperre(p_links, p_versionen, p_fassungen);
end $$;

create or replace function public.helmut_verstehen_speichere_mit_direktfassung(
  p_vorgang_id text,
  p_besitzer text,
  p_fencing bigint,
  p_ko jsonb,
  p_ergebnis_hash text,
  p_links jsonb,
  p_direkt jsonb
)
returns text
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  perform pg_advisory_xact_lock_shared(7420261227::bigint);
  return public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(
    p_vorgang_id, p_besitzer, p_fencing, p_ko, p_ergebnis_hash, p_links, p_direkt);
end $$;

-- Exakter V2-Hash der DIP-Quellfelder in der festen JS-Feldreihenfolge
-- (dip-quellfelder.js: JSON.stringify(data), nicht alphabetisch sortiert).
create or replace function public.helmut_ko_dip_quellfelder_hash_v2(p_fields jsonb)
returns text
language sql
immutable
strict
security invoker
set search_path = pg_catalog
as $$
  with keys as (
    select * from unnest(array['version', 'herkunft', 'dokumentId', 'originaltitel', 'dokumenttyp',
      'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung'])
      with ordinality as x(key, n)
  ), serialized as (
    select k.key, k.n, case
      when k.key = 'bindung' then wrap.ordered
      when jsonb_typeof(p_fields->k.key) = 'array' then leaf.items
      else (p_fields->k.key)::text end as value
    from keys k
    cross join lateral (
      select '{' || string_agg(to_jsonb(f)::text || ':' || (p_fields->'bindung'->f)::text, ',' order by i) || '}' as ordered
      from unnest(array['titel', 'url', 'publikation', 'typ']) with ordinality as b(f, i)
      where k.key = 'bindung'
    ) wrap
    cross join lateral (
      select '[' || coalesce(string_agg(obj.value, ',' order by r.i), '') || ']' as items
      from jsonb_array_elements(case when jsonb_typeof(p_fields->k.key) = 'array'
        then p_fields->k.key else '[]'::jsonb end) with ordinality as r(item, i)
      cross join lateral (
        select '{' || string_agg(to_jsonb(f)::text || ':' || (r.item->f)::text, ',' order by j) || '}' as value
        from unnest(case k.key when 'urheber' then array['titel', 'bezeichnung', 'einbringer', 'rolle']
          when 'ressort' then array['titel', 'federfuehrend']
          when 'vorgangsbezug' then array['id', 'titel', 'vorgangstyp']
          else array[]::text[] end) with ordinality as members(f, j)
      ) obj
    ) leaf
  )
  select encode(sha256(convert_to('{' || string_agg(to_jsonb(key)::text || ':' || value, ',' order by n) || '}', 'UTF8')), 'hex')
  from serialized where (select count(value) from serialized) = 11;
$$;

-- Amtlicher DIP-Endbeleg eines Vorgangs, NULL = kein gueltiger, terminaler Beleg.
-- Nutzt ausschliesslich gespeicherte, hashgebundene Originalstaende; keine
-- Ableitung aus Titeln, Positionen oder Alter.
create or replace function public.helmut_ko_dip_abschlussbeleg(
  p_vorgang_id text,
  p_store_id text default 'main'
)
returns text
language plpgsql
stable
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_id text;
  v_stand jsonb;
  v_root jsonb;
  v_addon jsonb;
  v_item jsonb;
  v_gelesen_text text;
  v_gelesen timestamptz;
  v_stand_text text;
  v_typ text;
  v_wp integer;
  v_grund text := null;
  v_dates text := '';
  v_cnt integer;
  v_url text;
  v_fund text;
begin
  if p_store_id is null
     or p_store_id !~ '^[A-Za-z0-9_-]{1,100}$'
     or position('-p-' in p_store_id) > 0 then
    return null;
  end if;
  if p_vorgang_id is null
     or p_vorgang_id !~ '^[1-9][0-9]{0,11}$' then
    return null;
  end if;

  select s.id, s.data
    into v_id, v_stand
    from public.helmut_store s
   where starts_with(s.id, p_store_id || '-dipstand-' || p_vorgang_id || '-')
     and length(s.id) = length(p_store_id || '-dipstand-' || p_vorgang_id || '-') + 64
     and right(s.id, 64) ~ '^[a-f0-9]{64}$'
   order by s.data->>'gelesenAm' desc, s.id desc
   limit 1;
  if v_stand is null
     or jsonb_typeof(v_stand) is distinct from 'object'
     or v_stand->>'version' is distinct from '1'
     or v_stand->>'hash' is distinct from right(v_id, 64)
     or v_stand->>'hash' is null
     or v_stand->>'hash' !~ '^[a-f0-9]{64}$'
     or encode(sha256(convert_to(public.helmut_quellenfassung_json(v_stand - 'hash'), 'UTF8')), 'hex')
        is distinct from v_stand->>'hash' then
    return null;
  end if;

  if jsonb_typeof(v_stand->'gelesenAm') is distinct from 'string' then
    return null;
  end if;
  v_gelesen_text := v_stand->>'gelesenAm';
  if v_gelesen_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
     or not coalesce(pg_input_is_valid(v_gelesen_text, 'timestamp with time zone'), false) then
    return null;
  end if;
  v_gelesen := v_gelesen_text::timestamptz;
  if to_char(v_gelesen at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') is distinct from v_gelesen_text
     or v_gelesen > statement_timestamp() then
    return null;
  end if;

  v_root := v_stand->'vorgang';
  if jsonb_typeof(v_root) is distinct from 'object'
     or jsonb_typeof(v_root->'id') is distinct from 'string'
     or v_root->>'id' is distinct from p_vorgang_id
     or v_root->>'typ' is distinct from 'Vorgang'
     or jsonb_typeof(v_root->'titel') is distinct from 'string'
     or length(v_root->>'titel') not between 1 and 2400
     or jsonb_typeof(v_root->'vorgangstyp') is distinct from 'string'
     or length(v_root->>'vorgangstyp') not between 1 and 500
     or jsonb_typeof(v_root->'wahlperiode') is distinct from 'number'
     or (v_root->>'wahlperiode') !~ '^[1-9][0-9]{0,5}$'
     or not (v_root ? 'beratungsstand')
     or jsonb_typeof(v_root->'beratungsstand') not in ('string', 'null')
     or length(coalesce(v_root->>'beratungsstand', '')) > 2400
     or jsonb_typeof(v_root->'aktualisiert') is distinct from 'string'
     or length(v_root->>'aktualisiert') not between 1 and 60
     or position('T' in v_root->>'aktualisiert') = 0
     or not coalesce(pg_input_is_valid(v_root->>'aktualisiert', 'timestamp with time zone'), false) then
    return null;
  end if;
  if (v_root->>'aktualisiert')::timestamptz > v_gelesen then
    return null;
  end if;
  if v_root->'dokumentdatum' is not null then
    if jsonb_typeof(v_root->'dokumentdatum') is distinct from 'string'
       or (v_root->>'dokumentdatum') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or not coalesce(pg_input_is_valid(v_root->>'dokumentdatum', 'date'), false)
       or (v_root->>'dokumentdatum') > left(v_gelesen_text, 10) then
      return null;
    end if;
  end if;
  if jsonb_typeof(v_stand->'positionen') is distinct from 'array'
     or jsonb_array_length(v_stand->'positionen') > 12
     or jsonb_typeof(v_stand->'positionenVollstaendig') is distinct from 'boolean'
     or jsonb_typeof(v_stand->'anzahlPositionen') is distinct from 'number'
     or (v_stand->>'anzahlPositionen') !~ '^[0-9]{1,9}$' then
    return null;
  end if;

  v_stand_text := v_root->>'beratungsstand';
  v_typ := v_root->>'vorgangstyp';
  v_wp := (v_root->>'wahlperiode')::integer;

  -- Starker amtlicher Beleg: gueltige BGBl-Verkündung bei WP21-Gesetzgebung.
  if v_wp = 21 and v_typ = 'Gesetzgebung' then
    select s.data
      into v_addon
      from public.helmut_store s
     where s.id = p_store_id || '-dipverkuendung-' || p_vorgang_id || '-' || (v_stand->>'hash');
    if v_addon is not null then
      if jsonb_typeof(v_addon) is distinct from 'object'
         or (v_addon - array['version', 'basisHash', 'verkuendungen', 'hash']) <> '{}'::jsonb
         or v_addon->'version' is distinct from '1'::jsonb
         or v_addon->>'basisHash' is distinct from (v_stand->>'hash')
         or jsonb_typeof(v_addon->'hash') is distinct from 'string'
         or (v_addon->>'hash') !~ '^[a-f0-9]{64}$'
         or encode(sha256(convert_to(public.helmut_quellenfassung_json(v_addon - 'hash'), 'UTF8')), 'hex')
            is distinct from v_addon->>'hash'
         or jsonb_typeof(v_addon->'verkuendungen') is distinct from 'array'
         or jsonb_array_length(v_addon->'verkuendungen') not between 1 and 4 then
        return null;
      end if;
      select count(distinct (e->>'jahrgang', e->>'heftnummer'))
        into v_cnt
        from jsonb_array_elements(v_addon->'verkuendungen') e;
      if v_cnt <> jsonb_array_length(v_addon->'verkuendungen') then
        return null;
      end if;
      for v_item in select value from jsonb_array_elements(v_addon->'verkuendungen') loop
        if jsonb_typeof(v_item) is distinct from 'object'
           or (v_item - array['verkuendungsdatum', 'jahrgang', 'heftnummer', 'originalUrl']) <> '{}'::jsonb
           or jsonb_typeof(v_item->'verkuendungsdatum') is distinct from 'string'
           or (v_item->>'verkuendungsdatum') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           or not coalesce(pg_input_is_valid(v_item->>'verkuendungsdatum', 'date'), false)
           or (v_item->>'verkuendungsdatum') < '2025-03-25'
           or (v_item->>'verkuendungsdatum') > left(v_gelesen_text, 10)
           or jsonb_typeof(v_item->'jahrgang') is distinct from 'string'
           or (v_item->>'jahrgang') is distinct from left(v_item->>'verkuendungsdatum', 4)
           or jsonb_typeof(v_item->'heftnummer') is distinct from 'string'
           or (v_item->>'heftnummer') !~ '^[1-9][0-9]{0,7}$'
           or jsonb_typeof(v_item->'originalUrl') is distinct from 'string' then
          return null;
        end if;
        v_fund := (v_item->>'jahrgang') || '/' || (v_item->>'heftnummer');
        v_url := v_item->>'originalUrl';
        if v_url not in (
          'https://www.recht.bund.de/bgbl/1/' || v_fund || '/VO.html',
          'https://www.recht.bund.de/eli/bund/BGBl_1/' || v_fund,
          'https://www.recht.bund.de/eli/bund/bgbl-1/' || v_fund,
          'https://recht.bund.de/bgbl/1/' || v_fund || '/VO.html',
          'https://recht.bund.de/eli/bund/BGBl_1/' || v_fund,
          'https://recht.bund.de/eli/bund/bgbl-1/' || v_fund
        ) then
          return null;
        end if;
        v_dates := case when v_dates = '' then (v_item->>'verkuendungsdatum') || ':' || v_fund
          else v_dates || ',' || (v_item->>'verkuendungsdatum') || ':' || v_fund end;
      end loop;
      v_grund := 'verkuendung:' || v_dates;
    end if;
  end if;

  -- Enge, ausdrueckliche amtliche DIP-Beratungsstaende. Weitere Werte bleiben
  -- fail closed, bis sie als terminal belegt sind.
  if v_grund is null then
    if v_stand_text in ('Verkündet', 'Abgeschlossen') then
      v_grund := 'beratungsstand:' || v_stand_text;
    elsif v_stand_text = 'Beantwortet' and v_typ = 'Kleine Anfrage' then
      v_grund := 'beratungsstand:Beantwortet';
    end if;
  end if;
  if v_grund is null then
    return null;
  end if;

  return 'vorgang=' || p_vorgang_id
    || ';beleg=' || (v_stand->>'hash')
    || ';gelesen=' || v_gelesen_text
    || ';grund=' || v_grund;
end $$;

comment on function public.helmut_ko_dip_abschlussbeleg(text, text) is
  'Gueltiger amtlicher DIP-Endbeleg eines Vorgangs aus gespeicherten, hashgebundenen Staenden (Verkündung/BGBl oder enge beratungsstand-Allowlist); NULL sonst.';

-- Automatischer Abschluss: Standard ist Trockenlauf. Jeder Aufruf ist eine
-- Transaktion; Fehler rollen den gesamten Batch zurueck. p_max_vorgaenge begrenzt
-- die Zahl der Vorgangsfamilien je Aufruf (1..100).
create or replace function public.helmut_ko_automatisch_abschliessen(
  p_trockenlauf boolean default true,
  p_max_vorgaenge integer default 25,
  p_store_id text default 'main'
)
returns table(
  trockenlauf boolean,
  vorgang_id text,
  geaenderte_zeilen integer,
  abschluss_beleg text,
  regel text
)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_trocken boolean := coalesce(p_trockenlauf, true);
  v_max integer;
  v_store text := btrim(coalesce(p_store_id, ''));
  v_kandidaten text[];
  v_vid text;
  v_ko_ids text[];
  v_raw_ids text[];
  v_gesamt_ko integer;
  v_ergebnisse integer := 0;
  v_rows integer;
  v_rec record;
  v_raw record;
  v_ref jsonb;
  v_familie_ok boolean;
  v_dip_ids text[];
  v_dip_id text;
  v_beleg_teil text;
  v_belege text[];
  v_beleg text;
begin
  if p_max_vorgaenge is null or p_max_vorgaenge < 1 or p_max_vorgaenge > 100 then
    raise exception 'helmut_ko_automatisch_abschliessen: max-vorgaenge';
  end if;
  v_max := p_max_vorgaenge;
  if v_store = '' or v_store !~ '^[A-Za-z0-9_-]{1,100}$' or position('-p-' in v_store) > 0 then
    raise exception 'helmut_ko_automatisch_abschliessen: store-id-ungueltig';
  end if;

  if not v_trocken then
    perform set_config('lock_timeout', '2s', true);
    perform pg_advisory_xact_lock(7420261226::bigint);
    perform pg_advisory_xact_lock(7420261227::bigint);
    lock table public.helmut_verstehen_reservierungen in share mode;
    lock table public.ko_document_links in share mode;
    lock table public.ko_relations in share mode;
    lock table public.raw_documents in share mode;
    lock table public.helmut_store in share mode;
    lock table public.decisions in share mode;
    lock table public.topic_memory in share mode;
    lock table public.interactions in share mode;
    lock table public.office_outputs in share mode;
    lock table public.matching_results in share mode;
    lock table public.helmut_jobs in share mode;
    lock table public.knowledge_objects in share mode;
  end if;

  -- Nur Familien mit gueltigem DIP-Vorgangsbezug; alle KOs der Familie muessen
  -- die Basiskriterien erfuellen. Die tieferen Pruefungen folgen je Familie.
  select coalesce(array_agg(t.vorgang_id order by t.vorgang_id), '{}'::text[])
    into v_kandidaten
    from (
      select k.vorgang_id
        from public.knowledge_objects k
       where exists (
         select 1
           from public.ko_document_links l
           join public.raw_documents r on r.id = l.raw_document_id
          where l.knowledge_object_id = k.id
            and r.source_id = 'dip'
            and r.raw ? 'helmutDipQuellfelder'
            and jsonb_typeof(r.raw->'helmutDipQuellfelder') = 'object'
            and r.raw->'helmutDipQuellfelder'->>'version' = '2'
            and jsonb_typeof(r.raw->'helmutDipQuellfelder'->'vorgangsbezug') = 'array'
            and jsonb_array_length(r.raw->'helmutDipQuellfelder'->'vorgangsbezug') between 1 and 20
       )
       group by k.vorgang_id
      having bool_and(k.status in ('neu', 'update', 'beobachtung')
        and k.understanding_status = 'complete'
        and k.deadline is null
        and k.abgeschlossen_am is null
        and k.abschluss_beleg is null
        and k.abschluss_automatik is null
        and k.abschluss_korrigiert_am is null
        and k.abschluss_korrektur_grund is null)
    ) t;

  foreach v_vid in array v_kandidaten loop
    exit when v_ergebnisse >= v_max;

    v_ko_ids := '{}'::text[];
    if v_trocken then
      select coalesce(array_agg(k.id order by k.id), '{}'::text[])
        into v_ko_ids
        from public.knowledge_objects k
       where k.vorgang_id = v_vid;
    else
      for v_rec in
        select k.id
          from public.knowledge_objects k
         where k.vorgang_id = v_vid
         order by k.id
         for update of k skip locked
      loop
        v_ko_ids := array_append(v_ko_ids, v_rec.id);
      end loop;
    end if;
    if cardinality(v_ko_ids) = 0 then
      continue;
    end if;
    select count(*)
      into v_gesamt_ko
      from public.knowledge_objects k
     where k.vorgang_id = v_vid;
    if v_gesamt_ko <> cardinality(v_ko_ids) then
      continue;
    end if;

    if exists (
      select 1
        from public.knowledge_objects k
       where k.id = any(v_ko_ids)
         and (k.status not in ('neu', 'update', 'beobachtung')
           or k.understanding_status is distinct from 'complete'
           or k.deadline is not null
           or k.abgeschlossen_am is not null
           or k.abschluss_beleg is not null
           or k.abschluss_automatik is not null
           or k.abschluss_korrigiert_am is not null
           or k.abschluss_korrektur_grund is not null)
    ) then
      continue;
    end if;

    if exists (
      select 1
        from public.helmut_verstehen_reservierungen rv
       where rv.vorgang_id = v_vid
         and rv.zustand is distinct from 'fertig'
    ) then
      continue;
    end if;

    if exists (
      select 1
        from public.helmut_ko_quellenfassungen q
       where q.knowledge_object_id = any(v_ko_ids)
    ) then
      continue;
    end if;

    if exists (
         select 1 from public.decisions d
          where d.knowledge_object_id = any(v_ko_ids) or d.vorgang_id = v_vid
       )
       or exists (
         select 1 from public.topic_memory t
          where t.knowledge_object_id = any(v_ko_ids) or t.vorgang_id = v_vid
       )
       or exists (
         select 1 from public.interactions i
          where i.knowledge_object_id = any(v_ko_ids)
       )
       or exists (
         select 1 from public.office_outputs o
          where o.knowledge_object_id = any(v_ko_ids)
       )
       or exists (
         select 1 from public.matching_results m
          where m.knowledge_object_id = any(v_ko_ids) or m.vorgang_id = v_vid
       ) then
      continue;
    end if;

    if exists (
      select 1
        from public.ko_relations rel
       where (rel.from_ko_id = any(v_ko_ids) or rel.to_ko_id = any(v_ko_ids))
         and not (rel.from_ko_id = any(v_ko_ids) and rel.to_ko_id = any(v_ko_ids))
    ) then
      continue;
    end if;

    select coalesce(array_agg(distinct l.raw_document_id order by l.raw_document_id), '{}'::text[])
      into v_raw_ids
      from public.ko_document_links l
     where l.knowledge_object_id = any(v_ko_ids);

    if exists (
      select 1
        from public.helmut_jobs j
       where j.status <> 'erledigt'
         and (position(v_vid in j.payload::text) > 0
           or exists (
             select 1 from unnest(v_ko_ids) x(id)
              where position(x.id in j.payload::text) > 0
           )
           or exists (
             select 1 from unnest(v_raw_ids) x(id)
              where position(x.id in j.payload::text) > 0
           ))
    ) then
      continue;
    end if;

    -- Amtliche DIP-Bezuege: JEDES DIP-Dokument muss gueltige Vorgangsbezuege
    -- tragen; jeder referenzierte Vorgang braucht einen gueltigen Endbeleg.
    v_dip_ids := '{}'::text[];
    v_familie_ok := true;
    for v_raw in
      select r.id, r.source_id, r.raw->'helmutDipQuellfelder' as q,
             r.title, r.url, r.canonical_url, r.document_type, r.published_at
        from public.ko_document_links l
        join public.raw_documents r on r.id = l.raw_document_id
       where l.knowledge_object_id = any(v_ko_ids)
       order by r.id
    loop
      if v_raw.source_id = 'dip' or v_raw.q is not null then
        if v_raw.source_id is distinct from 'dip'
           or v_raw.q is null
           or jsonb_typeof(v_raw.q) is distinct from 'object'
           or not (v_raw.q ?& array['version', 'herkunft', 'dokumentId', 'originaltitel',
             'dokumenttyp', 'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung', 'hash'])
           or (v_raw.q - array['version', 'herkunft', 'dokumentId', 'originaltitel',
             'dokumenttyp', 'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung', 'hash'])
             <> '{}'::jsonb
           or v_raw.q->'version' is distinct from '2'::jsonb
           or v_raw.q->>'herkunft' is distinct from 'dip-api-drucksache'
           or jsonb_typeof(v_raw.q->'dokumentId') is distinct from 'string'
           or (v_raw.q->>'dokumentId') !~ '^[0-9]+$'
           or jsonb_typeof(v_raw.q->'originaltitel') is distinct from 'string'
           or length(v_raw.q->>'originaltitel') = 0
           or jsonb_typeof(v_raw.q->'dokumenttyp') not in ('string', 'null')
           or (jsonb_typeof(v_raw.q->'dokumenttyp') = 'string' and length(v_raw.q->>'dokumenttyp') > 80)
           or jsonb_typeof(v_raw.q->'dokumentart') not in ('string', 'null')
           or (jsonb_typeof(v_raw.q->'dokumentart') = 'string' and length(v_raw.q->>'dokumentart') > 80)
           or jsonb_typeof(v_raw.q->'datum') not in ('string', 'null')
           or jsonb_typeof(v_raw.q->'hash') is distinct from 'string'
           or (v_raw.q->>'hash') !~ '^[a-f0-9]{64}$'
           or (v_raw.q->>'hash') is distinct from public.helmut_ko_dip_quellfelder_hash_v2(v_raw.q)
           or jsonb_typeof(v_raw.q->'vorgangsbezug') is distinct from 'array'
           or jsonb_array_length(v_raw.q->'vorgangsbezug') not between 1 and 20
           or jsonb_typeof(v_raw.q->'bindung') is distinct from 'object'
           or not ((v_raw.q->'bindung') ?& array['titel', 'url', 'publikation', 'typ'])
           or ((v_raw.q->'bindung') - array['titel', 'url', 'publikation', 'typ']) <> '{}'::jsonb
           or v_raw.q->'bindung' is distinct from jsonb_build_object(
             'titel', coalesce(v_raw.title, ''),
             'url', coalesce(v_raw.url, v_raw.canonical_url),
             'publikation', case when v_raw.published_at is null then null
               else to_char(v_raw.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
             'typ', v_raw.document_type)
           or (v_raw.canonical_url is not null and v_raw.canonical_url is distinct from v_raw.url)
           or coalesce(v_raw.q->'bindung'->>'url', '') !~ '^https://(dip|dserver)[.]bundestag[.]de/[^[:space:]]+$'
           or (v_raw.published_at is null and v_raw.q->'datum' is distinct from 'null'::jsonb)
           or (v_raw.published_at is not null
             and v_raw.q->>'datum' is distinct from to_char(v_raw.published_at at time zone 'UTC', 'YYYY-MM-DD'))
           or not (
             v_raw.q->'urheber' = 'null'::jsonb
             or (jsonb_typeof(v_raw.q->'urheber') = 'array'
               and jsonb_array_length(v_raw.q->'urheber') <= 20
               and not exists (
                 select 1 from jsonb_array_elements(v_raw.q->'urheber') u
                  where jsonb_typeof(u) is distinct from 'object'
                    or not (u ?& array['titel', 'bezeichnung', 'einbringer', 'rolle'])
                    or (u - array['titel', 'bezeichnung', 'einbringer', 'rolle']) <> '{}'::jsonb
                    or jsonb_typeof(u->'titel') not in ('string', 'null')
                    or (jsonb_typeof(u->'titel') = 'string'
                      and (length(u->>'titel') = 0 or length(u->>'titel') > 160))
                    or jsonb_typeof(u->'bezeichnung') not in ('string', 'null')
                    or (jsonb_typeof(u->'bezeichnung') = 'string'
                      and (length(u->>'bezeichnung') = 0 or length(u->>'bezeichnung') > 160))
                    or coalesce(nullif(u->>'titel', ''), nullif(u->>'bezeichnung', '')) is null
                    or jsonb_typeof(u->'einbringer') not in ('boolean', 'null')
                    or jsonb_typeof(u->'rolle') not in ('string', 'null')
                    or (u->>'rolle' is not null and u->>'rolle' not in ('B', 'U'))
               ))
           )
           or not (
             v_raw.q->'ressort' = 'null'::jsonb
             or (jsonb_typeof(v_raw.q->'ressort') = 'array'
               and jsonb_array_length(v_raw.q->'ressort') <= 20
               and not exists (
                 select 1 from jsonb_array_elements(v_raw.q->'ressort') rr
                  where jsonb_typeof(rr) is distinct from 'object'
                    or not (rr ?& array['titel', 'federfuehrend'])
                    or (rr - array['titel', 'federfuehrend']) <> '{}'::jsonb
                    or jsonb_typeof(rr->'titel') is distinct from 'string'
                    or length(rr->>'titel') not between 1 and 160
                    or jsonb_typeof(rr->'federfuehrend') not in ('boolean', 'null')
               ))
           )
           or jsonb_array_length(v_raw.q->'vorgangsbezug') <> (
             select count(distinct x->>'id') from jsonb_array_elements(v_raw.q->'vorgangsbezug') x
           ) then
          v_familie_ok := false;
        else
          for v_ref in select value from jsonb_array_elements(v_raw.q->'vorgangsbezug') loop
            if jsonb_typeof(v_ref) is distinct from 'object'
               or not (v_ref ?& array['id', 'titel', 'vorgangstyp'])
               or (v_ref - array['id', 'titel', 'vorgangstyp']) <> '{}'::jsonb
               or jsonb_typeof(v_ref->'id') is distinct from 'string'
               or (v_ref->>'id') !~ '^[1-9][0-9]{0,11}$'
               or jsonb_typeof(v_ref->'titel') is distinct from 'string'
               or length(v_ref->>'titel') = 0
               or jsonb_typeof(v_ref->'vorgangstyp') is distinct from 'string'
               or length(v_ref->>'vorgangstyp') not between 1 and 120 then
              v_familie_ok := false;
              exit;
            end if;
            if not ((v_ref->>'id') = any(v_dip_ids)) then
              v_dip_ids := array_append(v_dip_ids, v_ref->>'id');
            end if;
          end loop;
        end if;
        if not v_familie_ok then
          exit;
        end if;
      end if;
    end loop;
    if not v_familie_ok or cardinality(v_dip_ids) = 0 then
      continue;
    end if;

    select coalesce(array_agg(d order by d), '{}'::text[])
      into v_dip_ids
      from unnest(v_dip_ids) d;
    v_belege := '{}'::text[];
    foreach v_dip_id in array v_dip_ids loop
      v_beleg_teil := public.helmut_ko_dip_abschlussbeleg(v_dip_id, v_store);
      if v_beleg_teil is null
         or length(v_beleg_teil) > 440
         or v_beleg_teil ~ '[[:cntrl:]]' then
        v_familie_ok := false;
        exit;
      end if;
      v_belege := array_append(v_belege, v_beleg_teil);
    end loop;
    if not v_familie_ok then
      continue;
    end if;
    v_beleg := 'automatik:dip-amtlich-v1|' || array_to_string(v_belege, '|');
    if length(v_beleg) > 500 or v_beleg ~ '[[:cntrl:]]' or btrim(v_beleg) = '' then
      continue;
    end if;

    if v_trocken then
      v_ergebnisse := v_ergebnisse + 1;
      return query select true, v_vid, 0, v_beleg, 'dip-amtlich-endbeleg-v1'::text;
      continue;
    end if;

    update public.knowledge_objects k
       set status = 'abgeschlossen',
           abgeschlossen_am = now(),
           abschluss_beleg = v_beleg,
           abschluss_automatik = 'dip-amtlich-endbeleg-v1',
           abschluss_korrigiert_am = null,
           abschluss_korrektur_grund = null,
           updated_at = now()
     where k.id = any(v_ko_ids)
       and k.status in ('neu', 'update', 'beobachtung')
       and k.understanding_status = 'complete'
       and k.deadline is null
       and k.abgeschlossen_am is null
       and k.abschluss_beleg is null
       and k.abschluss_automatik is null
       and k.abschluss_korrigiert_am is null
       and k.abschluss_korrektur_grund is null
       and not exists (
         select 1 from public.helmut_ko_quellenfassungen q
          where q.knowledge_object_id = k.id
       );
    get diagnostics v_rows = row_count;
    if v_rows <> cardinality(v_ko_ids) then
      raise exception 'helmut_ko_automatisch_abschliessen: familien-wettlauf';
    end if;
    v_ergebnisse := v_ergebnisse + 1;
    return query select false, v_vid, v_rows, v_beleg, 'dip-amtlich-endbeleg-v1'::text;
  end loop;
end $$;

comment on function public.helmut_ko_automatisch_abschliessen(boolean, integer, text) is
  'Automatischer belegter KO-Abschluss (Standard Trockenlauf): batchweise, atomar, idempotent, fail closed; setzt status=abgeschlossen nur mit gueltigem amtlichem DIP-Endbeleg und ohne offene/geschuetzte Bindungen. Keine Rueckdatierung.';

revoke all on function public.helmut_ko_quellenfassung_sperre() from public, anon, authenticated;
revoke all on function public.helmut_ko_dip_quellfelder_hash_v2(jsonb) from public, anon, authenticated;
revoke all on function public.helmut_ko_dip_abschlussbeleg(text, text) from public, anon, authenticated;
revoke all on function public.helmut_ko_automatisch_abschliessen(boolean, integer, text) from public, anon, authenticated;
revoke all on function public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text, text, bigint, jsonb, text, jsonb, jsonb) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.helmut_ko_quellenfassung_sperre() to service_role';
    execute 'grant execute on function public.helmut_ko_dip_quellfelder_hash_v2(jsonb) to service_role';
    execute 'grant execute on function public.helmut_ko_dip_abschlussbeleg(text, text) to service_role';
    execute 'grant execute on function public.helmut_ko_automatisch_abschliessen(boolean, integer, text) to service_role';
    execute 'grant execute on function public.helmut_ko_quellen_verknuepfe(jsonb, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.helmut_ko_quellen_verknuepfe_ohne_sperre(jsonb, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.helmut_verstehen_speichere_mit_direktfassung(text, text, bigint, jsonb, text, jsonb, jsonb) to service_role';
    execute 'grant execute on function public.helmut_verstehen_speichere_mit_direktfassung_ohne_sperre(text, text, bigint, jsonb, text, jsonb, jsonb) to service_role';
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
