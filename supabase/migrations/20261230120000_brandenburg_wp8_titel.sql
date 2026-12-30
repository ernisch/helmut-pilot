-- Schmale vorwaerts gerichtete Folgemigration fuer den WP8-Leser: nimmt den
-- dokumentarischen Titel in die Projektion auf, ohne die bereits eingecheckte
-- Erstmigration 20261212190000 zu veraendern. Bestehende Signatur, Mandanten-
-- und Hashbindung bleiben unveraendert. Alte Zeilen ohne Titel-Schluessel
-- behalten ihre exakte Rohform und Quittungsbindung; neue Zeilen tragen
-- `titel` ausdruecklich (Text 1..500 oder null).
begin;

create or replace function helmut_authz.brandenburg_wp8_serienstaende(p_mandate_id text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with neueste as (
    select r.id,r.url,r.canonical_url,r.source_id,r.source_name,r.source_type,r.document_type,r.link_type,
      r.content_hash,r.title,r.retrieved_at,r.wahlperiode,r.published_at,r.summary,
      r.raw->'helmutBrandenburgWp8Serienstand' as stand
    from public.raw_documents r
    where helmut_authz.can_access(p_mandate_id, false)
      and exists (select 1 from public.mandate_profiles p where p.user_id = p_mandate_id
        and lower(p.politische_ebene) = 'landtag' and lower(btrim(p.bundesland)) in ('brandenburg', 'bb')
        and coalesce(p.profil_extras->>'wahlperiode', '8') ~ '^0*8$')
      and r.source_id = 'bb-plenum'
      and r.url = 'https://www.parlamentsdokumentation.brandenburg.de/opendata/exportWP8.xml'
      and r.retrieved_at <= statement_timestamp()
    order by r.retrieved_at desc, r.id limit 2
  ), geprueft as (
    select n.id,n.retrieved_at,n.stand,jsonb_build_object(
      'id', n.id, 'url', n.url, 'canonical_url', n.url, 'source_id', n.source_id,
      'source_name', n.source_name, 'source_type', n.source_type, 'document_type', n.document_type,
      'link_type', n.link_type, 'title', n.title, 'published_at', null, 'retrieved_at', n.retrieved_at,
      'wahlperiode', '8', 'content_hash', n.content_hash,
      'raw', jsonb_build_object('helmutBrandenburgWp8Serienstand', jsonb_build_object(
        'version', 1, 'originalUrl', n.url, 'wahlperiode', '8',
        'abgerufenAm', n.stand->>'abgerufenAm', 'seit', n.stand->>'seit',
        'dokumente', d.dokumente, 'begrenzt', n.stand->'begrenzt', 'belegHash', n.content_hash))
    ) as zeile
    from neueste n cross join lateral (
      select coalesce(jsonb_agg(
        case when doc->'titel' is null then jsonb_build_object(
          'vorgangsnummer', doc->>'vorgangsnummer', 'vorgangstyp', doc->>'vorgangstyp',
          'dokumentart', doc->>'dokumentart', 'dokumentnummer', doc->>'dokumentnummer',
          'dokumentdatum', doc->>'dokumentdatum', 'originalUrl', doc->>'originalUrl',
          'beratungsstand', doc->>'beratungsstand')
        else jsonb_build_object(
          'vorgangsnummer', doc->>'vorgangsnummer', 'vorgangstyp', doc->>'vorgangstyp',
          'dokumentart', doc->>'dokumentart', 'dokumentnummer', doc->>'dokumentnummer',
          'titel', doc->>'titel', 'dokumentdatum', doc->>'dokumentdatum',
          'originalUrl', doc->>'originalUrl', 'beratungsstand', doc->>'beratungsstand')
        end
        order by bezeichnung.tag desc, fach.schluessel collate pg_catalog."C"), '[]'::jsonb) as dokumente,
        count(distinct fach.schluessel) as fachkennungen
      from jsonb_array_elements(case when jsonb_typeof(n.stand->'dokumente') = 'array'
        then case when jsonb_array_length(n.stand->'dokumente') <= 60 then n.stand->'dokumente' else '[]'::jsonb end
        else '[]'::jsonb end) as quelle(doc)
      cross join lateral (select doc->>'originalUrl' as original, doc->>'dokumentart' as art,
        doc->>'dokumentnummer' as nummer, doc->>'dokumentdatum' as tag) as bezeichnung
      cross join lateral (select (doc->>'vorgangsnummer') || '|' || bezeichnung.art || '|'
        || case when bezeichnung.art = 'ausschussprotokoll' then bezeichnung.original else bezeichnung.nummer end as schluessel) fach
      where doc->>'vorgangsnummer' ~ '^V-[1-9][0-9]{0,11}$'
        and (doc->'vorgangstyp' = 'null'::jsonb or doc->>'vorgangstyp' in ('Anfrage','Antrag','Debatte','Gesetzgebung','Sonstiges'))
        and bezeichnung.tag ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(bezeichnung.tag, 'date')
        and bezeichnung.tag between (n.stand->>'seit') and to_char(n.retrieved_at at time zone 'Europe/Berlin', 'YYYY-MM-DD')
        and (bezeichnung.nummer ~ '^8/[1-9][0-9]{0,7}$'
          or (bezeichnung.art = 'ausschussprotokoll' and doc->'dokumentnummer' = 'null'::jsonb))
        and (doc->'titel' is null
          or doc->'titel' = 'null'::jsonb
          or (jsonb_typeof(doc->'titel') = 'string'
            and char_length(doc->>'titel') between 1 and 500
            and doc->>'titel' = btrim(doc->>'titel')))
        and (doc->'beratungsstand' = 'null'::jsonb
          or (bezeichnung.art = 'plenarprotokoll' and doc->>'beratungsstand' = 'im-plenum-behandelt')
          or (bezeichnung.art = 'ausschussprotokoll' and doc->>'beratungsstand' = 'im-ausschuss-behandelt'))
        and case bezeichnung.art
          when 'drucksache' then
            bezeichnung.original ~ '^https://www[.]parlamentsdokumentation[.]brandenburg[.]de/starweb/LBB/ELVIS/parladoku/w8/drs/(ab_[0-9]{1,8}/)?[0-9]{1,8}[.]pdf$'
            and ltrim(substring(bezeichnung.original from '/([0-9]+)[.]pdf$'), '0') = split_part(bezeichnung.nummer, '/', 2)
          when 'plenarprotokoll' then
            bezeichnung.original ~ '^https://www[.]parlamentsdokumentation[.]brandenburg[.]de/starweb/LBB/ELVIS/parladoku/w8/plpr/(ab_[0-9]{1,8}/)?[0-9]{1,8}[.]pdf$'
            and ltrim(substring(bezeichnung.original from '/([0-9]+)[.]pdf$'), '0') = split_part(bezeichnung.nummer, '/', 2)
          when 'ausschussprotokoll' then
            bezeichnung.original ~ '^https://www[.]parlamentsdokumentation[.]brandenburg[.]de/starweb/LBB/ELVIS/parladoku/w8/apr/(ab_[0-9]{1,8}/)?[A-Za-z0-9_-]{1,120}[.]pdf$'
            and (bezeichnung.nummer is null or (bezeichnung.original ~ '/[0-9]{1,8}[.]pdf$'
              and ltrim(substring(bezeichnung.original from '/([0-9]+)[.]pdf$'), '0') = split_part(bezeichnung.nummer, '/', 2)))
          else false end
    ) d
    where n.url = n.canonical_url and n.source_name = 'Parlamentsdokumentation, Landtag Brandenburg'
      and n.title = 'Brandenburg – Parlamentsdokumente WP8' and n.link_type = 'direct'
      and n.document_type = 'brandenburg-wp8-serienstand' and n.source_type = 'parliament'
      and n.wahlperiode::text = '8' and n.published_at is null and n.summary is null
      and n.content_hash ~ '^[a-f0-9]{64}$' and n.id = 'rd-' || n.content_hash
      and n.stand->>'belegHash' = n.content_hash and n.stand->'version' = '1'::jsonb
      and n.stand->>'originalUrl' = n.url and n.stand->'wahlperiode' = '"8"'::jsonb
      and n.stand->>'abgerufenAm' = to_char(n.retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      and n.stand->>'seit' = to_char((n.retrieved_at at time zone 'Europe/Berlin')::date - 6, 'YYYY-MM-DD')
      and jsonb_typeof(n.stand->'begrenzt') = 'boolean'
      and (n.stand->'begrenzt' = 'false'::jsonb or jsonb_array_length(d.dokumente) = 60)
      and jsonb_array_length(d.dokumente) = d.fachkennungen
  ), geschlossen as (
    select * from geprueft
    where stand = zeile->'raw'->'helmutBrandenburgWp8Serienstand'
      and encode(sha256(convert_to(public.helmut_quellenfassung_json(
      (zeile->'raw'->'helmutBrandenburgWp8Serienstand') - 'belegHash'), 'UTF8')), 'hex') = zeile->>'content_hash'
  )
  select case when count(*) = (select count(*) from neueste) and count(*) = count(distinct g.retrieved_at)
    then coalesce(jsonb_agg(g.zeile order by g.retrieved_at desc, g.id), '[]'::jsonb)
    else '[]'::jsonb end from geschlossen g;
$$;

create or replace function public.op03_brandenburg_wp8_serienstaende(p_mandate_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select helmut_authz.brandenburg_wp8_serienstaende(p_mandate_id) $$;

revoke all on function helmut_authz.brandenburg_wp8_serienstaende(text), public.op03_brandenburg_wp8_serienstaende(text)
  from public, anon, authenticated, service_role;
grant execute on function helmut_authz.brandenburg_wp8_serienstaende(text), public.op03_brandenburg_wp8_serienstaende(text)
  to authenticated;

commit;
