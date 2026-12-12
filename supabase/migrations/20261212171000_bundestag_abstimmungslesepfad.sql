-- Gemeinsame amtliche Abstimmungssummen für ein eigenes Bundestagsmandat.
begin;
create or replace function helmut_authz.bundestag_abstimmungsstaende(p_mandate_id text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with neueste as (
    select r.id,r.url,r.canonical_url,r.source_id,r.source_name,r.source_type,r.document_type,r.link_type,
      r.title,r.retrieved_at,r.published_at,r.summary,r.content_hash,r.raw->'helmutBundestagAbstimmungsstand' as stand
    from public.raw_documents r
    where helmut_authz.can_access(p_mandate_id, false)
      and exists (select 1 from public.mandate_profiles p
        where p.user_id = p_mandate_id and lower(p.politische_ebene) = 'bundestag'
          and coalesce(p.profil_extras->>'wahlperiode', '21') ~ '^0*21$')
      and r.source_id = 'bundestag-abstimmungslisten'
      and r.url = 'https://www.bundestag.de/ajax/filterlist/de/parlament/plenum/abstimmung/liste/462112-462112'
      and r.retrieved_at <= statement_timestamp()
    order by r.retrieved_at desc, r.id limit 2
  ), geprueft as (
  select n.id,n.retrieved_at,jsonb_build_object(
      'id', n.id, 'url', n.url, 'canonical_url', n.url, 'source_id', n.source_id, 'source_name', n.source_name,
      'source_type', n.source_type, 'document_type', n.document_type, 'link_type', n.link_type, 'title', n.title,
      'published_at', null, 'retrieved_at', n.retrieved_at, 'content_hash', n.content_hash,
      'raw', jsonb_build_object('helmutBundestagAbstimmungsstand', jsonb_build_object(
        'version', n.stand->'version', 'indexUrl', 'https://www.bundestag.de/parlament/plenum/abstimmung/liste',
        'listenUrl', n.url, 'abgerufenAm', n.stand->>'abgerufenAm', 'listenHash', n.stand->>'listenHash',
        'belegHash', n.content_hash, 'gekappt', n.stand->'gekappt', 'originale', o.daten,
        'abstimmungen', a.daten, 'luecken', l.daten))
    ) as zeile
  from neueste n cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('url', x->'url', 'datum', x->'datum',
      'abstimmungsnummer', x->'abstimmungsnummer') order by i), '[]'::jsonb) as daten
    from jsonb_array_elements(case when jsonb_typeof(n.stand->'originale') = 'array'
      then case when jsonb_array_length(n.stand->'originale') <= 6 then n.stand->'originale' else '[]'::jsonb end
      else '[]'::jsonb end) with ordinality as original(x, i)
    where x->>'url' ~ '^https://www\.bundestag\.de/resource/blob/[0-9]{1,15}/[0-9]{8}_[1-9][0-9]{0,2}\.pdf$'
      and x->>'datum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and x->>'abstimmungsnummer' ~ '^[1-9][0-9]{0,2}$'
  ) o cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('datum', x->'datum', 'abstimmungsnummer', x->'abstimmungsnummer',
      'originalUrl', x->'originalUrl', 'sha256', x->'sha256', 'grund', x->'grund') order by i), '[]'::jsonb) as daten
    from jsonb_array_elements(case when jsonb_typeof(n.stand->'luecken') = 'array'
      then case when jsonb_array_length(n.stand->'luecken') <= 66 then n.stand->'luecken' else '[]'::jsonb end
      else '[]'::jsonb end) with ordinality as luecke(x, i)
    where x->>'grund' in ('pdf-format','listenformat','zukuenftiges-datum','pdf-verweis','mehrdeutiger-pdf-verweis')
      and (x->'datum' = 'null'::jsonb or x->>'datum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
      and (x->'abstimmungsnummer' = 'null'::jsonb or x->>'abstimmungsnummer' ~ '^[1-9][0-9]{0,2}$')
      and (x->'sha256' = 'null'::jsonb or x->>'sha256' ~ '^[a-f0-9]{64}$')
      and (x->'originalUrl' = 'null'::jsonb or exists (
        select 1 from jsonb_array_elements(o.daten) b where b->>'url' = x->>'originalUrl'))
  ) l cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('quelle', 'Deutscher Bundestag', 'originalUrl', x->'originalUrl',
      'sha256', x->'sha256', 'datum', x->'datum', 'sitzung', x->'sitzung', 'abstimmungsnummer', x->'abstimmungsnummer',
      'beginn', x->'beginn', 'ende', x->'ende', 'zeitzone', 'Europe/Berlin', 'drucksachen', drs.daten,
      'stimmen', jsonb_build_object('abgegeben', s->'abgegeben', 'nichtAbgegeben', s->'nichtAbgegeben',
        'ja', s->'ja', 'nein', s->'nein', 'enthaltungen', s->'enthaltungen', 'ungueltig', s->'ungueltig'))
      order by i), '[]'::jsonb) as daten
    from jsonb_array_elements(case when jsonb_typeof(n.stand->'abstimmungen') = 'array'
      then case when jsonb_array_length(n.stand->'abstimmungen') <= 6 then n.stand->'abstimmungen' else '[]'::jsonb end
      else '[]'::jsonb end) with ordinality as abstimmung(x, i)
    cross join lateral (select x->'stimmen' as s) stimmzettel
    cross join lateral (
      select coalesce(jsonb_agg(jsonb_build_object('nummer', d->'nummer')
        || case when d ? 'buchstabe' then jsonb_build_object('buchstabe', d->'buchstabe') else '{}'::jsonb end
        order by position), '[]'::jsonb) as daten
      from jsonb_array_elements(case when jsonb_typeof(x->'drucksachen') = 'array'
        then case when jsonb_array_length(x->'drucksachen') <= 12 then x->'drucksachen' else '[]'::jsonb end
        else '[]'::jsonb end) with ordinality as druck(d, position)
      where d->>'nummer' ~ '^[0-9]{1,2}/[1-9][0-9]{0,6}$' and (not (d ? 'buchstabe') or d->>'buchstabe' ~ '^[a-z]$')
    ) drs
    where x->>'sha256' ~ '^[a-f0-9]{64}$' and x->>'datum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and x->>'sitzung' ~ '^[1-9][0-9]{0,3}$' and x->>'abstimmungsnummer' ~ '^[1-9][0-9]{0,2}$'
      and x->>'beginn' ~ '^[0-9]{2}:[0-9]{2}$' and x->>'ende' ~ '^[0-9]{2}:[0-9]{2}$'
      and not exists (select 1 from unnest(array['abgegeben','nichtAbgegeben','ja','nein','enthaltungen','ungueltig']) k
        where coalesce(s->>k, '') !~ '^[0-9]{1,4}$')
      and exists (select 1 from jsonb_array_elements(o.daten) b where b->>'url' = x->>'originalUrl')
  ) a
  where n.source_name = 'Deutscher Bundestag' and n.source_type = 'parliament' and n.document_type = 'bundestag_abstimmungsstand'
    and n.link_type = 'direct' and n.title = 'Namentliche Abstimmungen des Deutschen Bundestages'
    and n.published_at is null and n.summary is null
    and replace(n.url, 'https://www.', 'https://') = replace(n.canonical_url, 'https://www.', 'https://')
    and n.stand->'version' = '1'::jsonb and n.content_hash ~ '^[a-f0-9]{64}$'
    and n.id = 'rd-' || n.content_hash and n.content_hash = n.stand->>'belegHash'
    and n.stand->>'listenHash' ~ '^[a-f0-9]{64}$'
    and n.stand->>'abgerufenAm' = to_char(n.retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    and jsonb_typeof(n.stand->'gekappt') = 'boolean'
    and case when jsonb_typeof(n.stand->'originale') = 'array' then jsonb_array_length(n.stand->'originale')
      else -1 end = jsonb_array_length(o.daten)
    and case when jsonb_typeof(n.stand->'abstimmungen') = 'array' then jsonb_array_length(n.stand->'abstimmungen')
      else -1 end = jsonb_array_length(a.daten)
    and case when jsonb_typeof(n.stand->'luecken') = 'array' then jsonb_array_length(n.stand->'luecken')
      else -1 end = jsonb_array_length(l.daten)
  ), geschlossen as (
    select * from geprueft
    where encode(sha256(convert_to(public.helmut_quellenfassung_json(
      (zeile->'raw'->'helmutBundestagAbstimmungsstand') - 'belegHash'), 'UTF8')), 'hex') = zeile->>'content_hash'
  )
  select case when count(*) = (select count(*) from neueste) then
    coalesce(jsonb_agg(g.zeile order by g.retrieved_at desc, g.id), '[]'::jsonb)
    else '[]'::jsonb end from geschlossen g;
$$;

create or replace function public.op03_bundestag_abstimmungsstaende(p_mandate_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select helmut_authz.bundestag_abstimmungsstaende(p_mandate_id) $$;
revoke all on function helmut_authz.bundestag_abstimmungsstaende(text), public.op03_bundestag_abstimmungsstaende(text)
  from public, anon, authenticated, service_role;
grant execute on function helmut_authz.bundestag_abstimmungsstaende(text), public.op03_bundestag_abstimmungsstaende(text)
  to authenticated;

commit;
