-- Gemeinsame, öffentliche WP20-Fakten. Sitzungsrechte gelten auch für diese Projektion.
begin;
create or replace function helmut_authz.berlin_pardok_serienstaende(p_mandate_id text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with wege(id, endpunkt, titel) as (values
    ('be-drucksachen', 'drucksache', 'PARDOK – Drucksachen'), ('be-plenum', 'plenarprotokoll', 'PARDOK – Plenarprotokolle'),
    ('be-ausschuesse', 'ausschussprotokolle', 'PARDOK – Ausschussprotokolle'), ('be-gesetzgebung', 'vorgang', 'PARDOK – Vorgänge')),
  erlaubt as (
    select p.user_id from public.mandate_profiles p
    where p.user_id = p_mandate_id and helmut_authz.can_access(p_mandate_id, false)
      and lower(p.politische_ebene) = 'landtag' and lower(btrim(p.bundesland)) in ('berlin','be')
      and coalesce(p.profil_extras->>'wahlperiode', '20') ~ '^0*20$'
  ), neueste as (
    select n.* from erlaubt cross join wege w cross join lateral (
      select r.id,r.url,r.canonical_url,r.source_id,r.source_name,r.source_type,r.document_type,r.link_type,
        r.content_hash,r.title,r.retrieved_at,r.wahlperiode,r.published_at,r.summary,
        w.endpunkt,w.titel,r.raw->'helmutBerlinPardokSerienstand' as stand
      from public.raw_documents r
      where r.source_id = w.id and r.url = 'https://pardok.parlament-berlin.de/api/v1/' || w.endpunkt
        and r.retrieved_at <= statement_timestamp()
      order by r.retrieved_at desc, r.id limit 2
    ) n
  ), geprueft as (
  select n.source_id,n.retrieved_at,n.id,jsonb_build_object(
    'id', n.id, 'url', n.url, 'canonical_url', n.url, 'source_id', n.source_id, 'source_type', n.source_type,
    'source_name', n.source_name, 'link_type', n.link_type, 'document_type', n.document_type,
    'title', n.title, 'published_at', null,
    'retrieved_at', n.retrieved_at, 'wahlperiode', '20', 'content_hash', n.content_hash,
    'raw', jsonb_build_object('helmutBerlinPardokSerienstand', jsonb_build_object(
      'version', 1, 'apiUrl', n.url, 'endpunkt', n.endpunkt,
      'wahlperiode', '20', 'seit', n.stand->>'seit', 'limit', n.stand->'limit', 'seitenAnzahl', n.stand->'seitenAnzahl',
      'abgerufenAm', n.stand->>'abgerufenAm', 'numFound', n.stand->'numFound', 'belegHash', n.content_hash,
      'nutzung', jsonb_build_object('bereitsteller', 'Parlamentsdokumentation, Abgeordnetenhaus von Berlin',
        'lizenz', 'dl-de/by-2-0', 'lizenzUrl', 'https://www.govdata.de/dl-de/by-2-0',
        'quelladresse', n.url, 'bearbeitung', 'Metadaten ausgewählt und als Serienstand zusammengefasst.'),
      'dokumente', d.dokumente))
  ) as zeile
  from neueste n cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', doc->'id', 'datum', doc->'datum', 'dokumentart', doc->'dokumentart',
      'dokumentnummer', doc->'dokumentnummer', 'vorgangsnummer', doc->'vorgangsnummer',
      'beratungsstand', doc->'beratungsstand', 'datensatzUrl', doc->'datensatzUrl',
      'originalUrl', doc->'originalUrl', 'dokumentbeleg', doc->'dokumentbeleg')
      order by pos), '[]'::jsonb) as dokumente
    from jsonb_array_elements(case when jsonb_typeof(n.stand->'dokumente') = 'array'
      then case when jsonb_array_length(n.stand->'dokumente') <= 60 then n.stand->'dokumente' else '[]'::jsonb end
      else '[]'::jsonb end) with ordinality as quelle(doc, pos)
    where doc->>'id' ~ '^[DV]-[0-9]{1,10}$' and doc->>'datum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and doc->>'datensatzUrl' = n.url || '/' || (doc->>'id')
      and (doc->'originalUrl' = 'null'::jsonb
        or doc->>'originalUrl' ~ '^https://pardok\.parlament-berlin\.de/starweb/adis/citat/VT/20/DruckSachen/d20-[0-9]{1,8}\.pdf$')
      and (doc->'dokumentart' = 'null'::jsonb or doc->>'dokumentart' in ('D','P','A'))
      and (doc->'dokumentnummer' = 'null'::jsonb or doc->>'dokumentnummer' ~ '^[0-9]{1,8}([/-][0-9]{1,8})?$')
      and (doc->'vorgangsnummer' = 'null'::jsonb or doc->>'vorgangsnummer' ~ '^V-[0-9]{1,10}$')
      and (doc->'beratungsstand' = 'null'::jsonb or doc->>'beratungsstand' in ('Behandlung im Plenum','Behandlung im Ausschuss'))
      and doc->>'dokumentbeleg' in ('api_verlinkt','fehlend','beschraenkt','nicht_anwendbar')
  ) d
  where n.url = n.canonical_url and n.source_type = 'parliament' and n.document_type = 'pardok-serienstand'
    and n.source_name = 'Parlamentsdokumentation, Abgeordnetenhaus von Berlin' and n.link_type = 'direct'
    and n.wahlperiode::text = '20' and n.title = n.titel and n.published_at is null and n.summary is null
    and n.content_hash ~ '^[a-f0-9]{64}$' and n.id = 'rd-' || n.content_hash
    and n.content_hash = n.stand->>'belegHash' and n.url = n.stand->>'apiUrl' and n.stand->>'wahlperiode' = '20'
    and n.stand->'version' = '1'::jsonb and n.stand->>'endpunkt' = n.endpunkt
    and n.stand->>'seit' ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    and jsonb_typeof(n.stand->'limit') = 'number' and n.stand->>'limit' ~ '^([1-9]|1[0-9]|20)$'
    and jsonb_typeof(n.stand->'seitenAnzahl') = 'number' and n.stand->>'seitenAnzahl' ~ '^[1-3]$'
    and jsonb_typeof(n.stand->'numFound') = 'number' and n.stand->>'numFound' ~ '^([0-9]|[1-5][0-9]|60)$'
    and n.stand->>'abgerufenAm' = to_char(n.retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    and case when jsonb_typeof(n.stand->'dokumente') = 'array' then jsonb_array_length(n.stand->'dokumente')
      else -1 end = jsonb_array_length(d.dokumente)
  ), geschlossen as (
    select * from geprueft
    where encode(sha256(convert_to(public.helmut_quellenfassung_json(
      (zeile->'raw'->'helmutBerlinPardokSerienstand') - 'belegHash'), 'UTF8')), 'hex') = zeile->>'content_hash'
  )
  select coalesce(jsonb_agg(g.zeile order by g.source_id, g.retrieved_at desc, g.id), '[]'::jsonb)
  from geschlossen g
  where (select count(*) from geschlossen v where v.source_id = g.source_id)
    = (select count(*) from neueste n where n.source_id = g.source_id);
$$;

create or replace function public.op03_berlin_pardok_serienstaende(p_mandate_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select helmut_authz.berlin_pardok_serienstaende(p_mandate_id) $$;
revoke all on function helmut_authz.berlin_pardok_serienstaende(text), public.op03_berlin_pardok_serienstaende(text)
  from public, anon, authenticated, service_role;
grant execute on function helmut_authz.berlin_pardok_serienstaende(text), public.op03_berlin_pardok_serienstaende(text)
  to authenticated;

commit;
