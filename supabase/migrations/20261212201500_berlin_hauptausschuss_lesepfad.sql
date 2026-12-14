-- Öffentliche Tickerbeobachtungen für bestätigte Hauptausschussmitglieder und Stellvertretungen.
-- WP20 im Rohformat bezeichnet den vorgesehenen Kalenderabgleich. Der
-- Ticker selbst bestätigt keine Wahlperiode. Kundenbelege entstehen erst aus
-- der Bindung an den neuesten gültigen amtlichen WP20-Ausschusskalender.
begin;

create or replace function helmut_authz.berlin_hauptausschuss_verlaeufe(p_mandate_id text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with neueste as (
    select r.id,r.url,r.canonical_url,r.source_id,r.source_name,r.source_type,r.document_type,r.link_type,
      r.content_hash,r.title,r.retrieved_at,r.wahlperiode,r.published_at,r.summary,
      r.raw->'helmutBerlinHauptausschussVerlauf' as stand
    from public.raw_documents r
    where helmut_authz.can_access(p_mandate_id, false)
      and exists (select 1 from public.mandate_profiles p where p.user_id = p_mandate_id
        and lower(p.politische_ebene) = 'landtag' and lower(btrim(p.bundesland)) in ('berlin', 'be')
        and p.profil_extras->>'wahlperiode' ~ '^0*20$'
        and exists (select 1 from unnest(coalesce(p.ausschuesse, '{}'::text[])
          || coalesce(p.stellvertretende_ausschuesse, '{}'::text[])) as gremien(name)
          where lower(btrim(gremien.name)) = 'hauptausschuss'))
      and r.source_id = 'be-hauptausschuss-verlauf'
      and r.url = 'https://www.parlament-berlin.de/mediathek/parlament-live/liveticker-hauptausschuss'
      and r.retrieved_at <= statement_timestamp()
    order by r.retrieved_at desc, r.id limit 2
  ), geprueft as (
    select n.id,n.retrieved_at,n.content_hash,jsonb_build_object(
      'id', n.id, 'url', n.url, 'canonical_url', n.url, 'source_id', n.source_id,
      'source_name', n.source_name, 'source_type', n.source_type, 'document_type', n.document_type,
      'link_type', n.link_type, 'title', n.title, 'published_at', null, 'retrieved_at', n.retrieved_at,
      'wahlperiode', '20', 'content_hash', n.content_hash,
      'raw', jsonb_build_object('helmutBerlinHauptausschussVerlauf', dto.daten)
    ) as zeile
    from neueste n cross join lateral (
      select n.stand->>'tag' as tag, n.stand->>'sitzungsnummer' as nummer,
        n.stand->>'geplant' as geplant, n.stand->>'begonnen' as begonnen, n.stand->>'beendet' as beendet,
        n.retrieved_at at time zone 'Europe/Berlin' as berlinzeit,
        to_char(n.retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as abgerufen
    ) f cross join lateral (
      select jsonb_build_object('version', 1, 'originalUrl', n.url, 'wahlperiode', '20',
        'gremium', 'Hauptausschuss', 'sitzungsnummer', f.nummer, 'tag', f.tag,
        'geplant', f.geplant, 'begonnen', f.begonnen, 'beendet', f.beendet,
        'abgerufenAm', f.abgerufen, 'belegHash', n.content_hash) as daten
    ) dto
    where n.url = n.canonical_url and n.source_name = 'Abgeordnetenhaus Berlin'
      and n.title = 'Berliner Hauptausschuss – Sitzungsverlauf' and n.link_type = 'direct'
      and n.document_type = 'berlin-hauptausschuss-verlauf' and n.source_type = 'parliament'
      and n.wahlperiode::text = '20' and n.published_at is null and n.summary is null
      and n.content_hash ~ '^[a-f0-9]{64}$' and n.id = 'rd-' || n.content_hash
      and n.stand = dto.daten
      and f.nummer ~ '^[1-9][0-9]{0,3}$'
      and f.tag ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(f.tag, 'date')
      and f.tag >= '2026-10-29'
      and f.tag between to_char(f.berlinzeit::date - 14, 'YYYY-MM-DD') and to_char(f.berlinzeit, 'YYYY-MM-DD')
      and (f.geplant is null or f.geplant ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      and (f.begonnen is null or f.begonnen ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      and (f.beendet is null or f.beendet ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      and coalesce(f.begonnen, f.beendet) is not null
      and (f.beendet is null or coalesce(f.begonnen, f.geplant) is null or f.beendet >= coalesce(f.begonnen, f.geplant))
      and (f.tag <> to_char(f.berlinzeit, 'YYYY-MM-DD') or greatest(f.begonnen, f.beendet) <= to_char(f.berlinzeit, 'HH24:MI'))
      and encode(sha256(convert_to(public.helmut_quellenfassung_json(dto.daten - 'belegHash'), 'UTF8')), 'hex') = n.content_hash
  )
  select case when count(*) = (select count(*) from neueste) and count(*) = count(distinct g.retrieved_at)
    then coalesce(jsonb_agg(g.zeile order by g.retrieved_at desc, g.id), '[]'::jsonb)
    else '[]'::jsonb end from geprueft g;
$$;

create or replace function public.op03_berlin_hauptausschuss_verlaeufe(p_mandate_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select helmut_authz.berlin_hauptausschuss_verlaeufe(p_mandate_id) $$;

revoke all on function helmut_authz.berlin_hauptausschuss_verlaeufe(text), public.op03_berlin_hauptausschuss_verlaeufe(text)
  from public, anon, authenticated, service_role;
grant execute on function helmut_authz.berlin_hauptausschuss_verlaeufe(text), public.op03_berlin_hauptausschuss_verlaeufe(text)
  to authenticated;

commit;
