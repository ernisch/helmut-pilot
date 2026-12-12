-- Öffentliche kommunale Fakten für ein aktives, eigenes Brandenburger Mandat.
create or replace function helmut_authz.havel_amtsblattstaende(p_mandate_id text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with erlaubnis as (
    select p.user_id from public.mandate_profiles p
    where p.user_id = p_mandate_id and helmut_authz.can_access(p_mandate_id, false)
      and lower(p.politische_ebene) = 'landtag' and lower(btrim(p.bundesland)) in ('brandenburg', 'bb')
  ), neueste as (
    select r.id,r.url,r.canonical_url,r.source_id,r.source_type,r.content_hash,r.retrieved_at,
      r.raw->'helmutBrandenburgHavelAmtsblatt' as stand
    from public.raw_documents r
    where exists (select 1 from erlaubnis)
      and r.source_type = 'parliament' and r.source_id = 'bb-havel-amtsblatt'
      and r.retrieved_at <= statement_timestamp()
    order by r.retrieved_at desc, r.id
    limit 2
  )
  select case when count(*) = (select count(*) from neueste) then coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id, 'url', n.url, 'canonical_url', n.canonical_url, 'source_id', n.source_id,
    'source_type', n.source_type, 'content_hash', n.content_hash,
    'landes_havel_amtsblatt', jsonb_build_object('version', 1,
      'indexUrl', n.stand->>'indexUrl', 'originalUrl', n.url,
      'ausgabenummer', n.stand->>'ausgabenummer', 'ausgabejahr', n.stand->>'ausgabejahr',
      'veroeffentlichtAm', n.stand->>'veroeffentlichtAm', 'abgerufenAm', n.stand->>'abgerufenAm',
      'pdfSha256', n.stand->>'pdfSha256', 'belegHash', n.content_hash, 'beschluesse', b.beschluesse)
  ) order by n.retrieved_at desc, n.id), '[]'::jsonb) else '[]'::jsonb end
  from neueste n cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('sitzungstag', t->>'sitzungstag',
      'nummer', t->>'nummer') order by ordinal), '[]'::jsonb) as beschluesse
    from jsonb_array_elements(case when jsonb_typeof(n.stand->'beschluesse') = 'array'
      then case when jsonb_array_length(n.stand->'beschluesse') <= 40 then n.stand->'beschluesse'
        else '[]'::jsonb end else '[]'::jsonb end) with ordinality as tt(t, ordinal)
    where t->>'sitzungstag' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and t->>'nummer' ~ '^[1-9][0-9]{0,5}/20[0-9]{2}$'
  ) b
  where n.stand->'version' = '1'::jsonb and n.content_hash ~ '^[a-f0-9]{64}$'
    and n.id = 'rd-' || n.content_hash and n.content_hash = n.stand->>'belegHash'
    and n.stand->>'indexUrl' = 'https://www.stadt-brandenburg.de/rathaus/amtsblatt'
    and n.stand->>'originalUrl' = n.url
    and n.url ~ '^https://www\.stadt-brandenburg\.de/fileadmin/pdf/10/Buero_SVV/Amtsblatt/20[0-9]{2}/Amtsblatt_[0-9]{1,3}_[0-9]{2}\.pdf$'
    and (n.canonical_url is null or replace(n.canonical_url, 'https://www.', 'https://') = replace(n.url, 'https://www.', 'https://'))
    and n.stand->>'ausgabenummer' ~ '^[1-9][0-9]{0,2}$' and n.stand->>'ausgabejahr' ~ '^20[0-9]{2}$'
    and n.stand->>'veroeffentlichtAm' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and n.stand->>'abgerufenAm' = to_char(n.retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    and n.stand->>'pdfSha256' ~ '^[a-f0-9]{64}$'
    and case when jsonb_typeof(n.stand->'beschluesse') = 'array' then jsonb_array_length(n.stand->'beschluesse')
      else -1 end = jsonb_array_length(b.beschluesse)
    and jsonb_array_length(b.beschluesse) <= 40;
$$;

create or replace function public.op03_havel_amtsblattstaende(p_mandate_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select helmut_authz.havel_amtsblattstaende(p_mandate_id) $$;
revoke all on function helmut_authz.havel_amtsblattstaende(text), public.op03_havel_amtsblattstaende(text)
  from public, anon, authenticated, service_role;
grant execute on function helmut_authz.havel_amtsblattstaende(text), public.op03_havel_amtsblattstaende(text)
  to authenticated;
