begin;

create or replace function helmut_authz.dip_procedure_state(p_id text, p_type text)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  prefix text := 'main-dipstand-' || p_id || '-';
  value jsonb;
  root jsonb;
  row_id text;
  read_at text;
  steps jsonb;
  total integer;
begin
  if p_id is null or p_id !~ '^[1-9][0-9]{0,11}$' then return null; end if;
  select s.id, s.data into row_id, value from public.helmut_store s
    where s.id like prefix || '%' order by s.data->>'gelesenAm' desc nulls first, s.id desc limit 1;
  if value is null or octet_length(value::text) > 160000
    or value->'version' is distinct from '1'::jsonb
    or row_id is distinct from prefix || (value->>'hash')
    or value->>'hash' is distinct from encode(sha256(convert_to(public.helmut_quellenfassung_json(value - 'hash'), 'UTF8')), 'hex')
    or jsonb_typeof(value->'positionen') is distinct from 'array'
    or jsonb_typeof(value->'positionenVollstaendig') is distinct from 'boolean' then return null;
  end if;
  root := value->'vorgang';
  read_at := value->>'gelesenAm';
  if root->>'id' is distinct from p_id or root->>'vorgangstyp' is distinct from p_type
    or root->'wahlperiode' is distinct from '21'::jsonb or root->>'typ' is distinct from 'Vorgang'
    or jsonb_typeof(root->'titel') is distinct from 'string' or length(root->>'titel') not between 1 and 2400
    or not (root ? 'beratungsstand')
    or jsonb_typeof(root->'beratungsstand') not in ('string', 'null') or length(root->>'beratungsstand') > 2400
    or coalesce(read_at, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    or not coalesce(pg_input_is_valid(read_at, 'timestamp with time zone'), false)
    or not coalesce(pg_input_is_valid(root->>'aktualisiert', 'timestamp with time zone'), false)
    or length(root->>'aktualisiert') > 60 or root->>'aktualisiert' !~ 'T'
    or jsonb_array_length(value->'positionen') > 12 then return null;
  end if;
  if to_char(read_at::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') <> read_at
    or read_at::timestamptz > statement_timestamp() or (root->>'aktualisiert')::timestamptz > read_at::timestamptz
    or (root->>'dokumentdatum' is not null and (not pg_input_is_valid(root->>'dokumentdatum', 'date')
      or root->>'dokumentdatum' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or root->>'dokumentdatum' > left(read_at, 10))) then return null;
  end if;
  select count(distinct step->>'id'), coalesce(jsonb_agg(jsonb_build_object(
    'id', step->'id', 'datum', step->'dokumentdatum', 'phase', step->'vorgangsposition',
    'zuordnung', step->'zuordnung', 'dokumentart', step->'dokumentart',
    'fortsetzung', step->'fortsetzung', 'nachtrag', step->'nachtrag',
    'originalUrl', fundstelle->'pdf_url', 'dokumentnummer', fundstelle->'dokumentnummer',
    'beschluesse', '[]'::jsonb, 'ueberweisungen', '[]'::jsonb) order by n), '[]'::jsonb)
    into total, steps
    from jsonb_array_elements(value->'positionen') with ordinality as p(step, n)
    cross join lateral (select step->'fundstelle' as fundstelle) f
    where step->>'id' ~ '^[1-9][0-9]{0,11}$' and step->>'vorgang_id' = p_id
      and step->>'zuordnung' in ('BT', 'BR') and step->>'dokumentart' in ('Drucksache', 'Plenarprotokoll')
      and step->>'dokumentdatum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and pg_input_is_valid(step->>'dokumentdatum', 'date')
      and step->>'dokumentdatum' <= coalesce(root->>'dokumentdatum', left(read_at, 10))
      and jsonb_typeof(step->'vorgangsposition') = 'string' and length(step->>'vorgangsposition') between 1 and 500
      and jsonb_typeof(step->'fortsetzung') = 'boolean' and jsonb_typeof(step->'nachtrag') = 'boolean'
      and fundstelle->>'herausgeber' = step->>'zuordnung' and fundstelle->>'dokumentart' = step->>'dokumentart'
      and fundstelle->>'datum' = step->>'dokumentdatum'
      and jsonb_typeof(fundstelle->'dokumentnummer') = 'string' and length(fundstelle->>'dokumentnummer') between 1 and 80
      and length(fundstelle->>'pdf_url') <= 500
      and fundstelle->>'pdf_url' ~ '^https://dserver[.]bundestag[.]de/(bt[dp]|br[dp])/[0-9]{2}/[A-Za-z0-9_./-]+[.]pdf(#[A-Za-z0-9._=~-]+)?$'
      and fundstelle->>'pdf_url' !~ '/[.]{1,2}/'
      and split_part(fundstelle->>'pdf_url', '/', 4) = lower(step->>'zuordnung') ||
        case when step->>'dokumentart' = 'Plenarprotokoll' then 'p' else 'd' end;
  if total <> jsonb_array_length(value->'positionen') or total <> jsonb_array_length(steps)
    or octet_length(steps::text) > 46000
    or (value->'positionenVollstaendig' = 'true'::jsonb and value->'anzahlPositionen' is distinct from to_jsonb(total))
    or (value->'positionenVollstaendig' = 'false'::jsonb and total <> 0) then return null;
  end if;
  return jsonb_build_object('titel', root->'titel', 'stand', coalesce(root->>'beratungsstand', 'unbekannt'),
    'dokumentdatum', root->'dokumentdatum', 'aktualisiert', root->'aktualisiert', 'gelesenAm', read_at,
    'positionenVollstaendig', value->'positionenVollstaendig', 'schritte', steps);
end
$$;
revoke all on function helmut_authz.dip_procedure_state(text, text) from public, anon, authenticated, service_role;

commit;
