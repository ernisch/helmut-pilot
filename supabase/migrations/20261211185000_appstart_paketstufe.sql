-- Lesepfad fuer eine bereits vollstaendig gepruefte, physisch unveraenderte
-- Tageszeile. Kein Schreibzugriff, kein neuer oeffentlicher Zugriff.
begin;

create function public.helmut_appstart_paketstufe(
  p_user_id text, p_tag date, p_revision text default null, p_tiefe integer default null
)
returns table(revision text, ganz boolean, kopfzeit timestamptz, kopfhash text, paket jsonb)
language plpgsql stable security invoker
set search_path = pg_catalog, public
as $$
declare
  zeile record;
  stufe jsonb;
begin
  if p_user_id is null or p_user_id = '' or p_tag is null
    or (p_revision is null) <> (p_tiefe is null)
    or (p_tiefe is not null and p_tiefe not between 1 and 32) then
    raise exception 'appstart-paketstufe-eingabe' using errcode = '22023';
  end if;

  select b.id, b.user_id, b.slot, b.generated_at, b.created_at, b.payload,
    concat(pg_postmaster_start_time(), '/', b.tableoid, '/', b.xmin, '/', b.ctid) as zeilenrevision
  into zeile
  from public.briefings b
  where b.id = 'bf-' || p_user_id || '-mandatsbriefing-' || to_char(p_tag, 'YYYY-MM-DD')
    and b.user_id = p_user_id and b.slot = 'mandatsbriefing';
  if not found then return; end if;

  revision := zeile.zeilenrevision;
  ganz := p_revision is distinct from revision;
  kopfzeit := zeile.generated_at;
  kopfhash := zeile.payload->>'inhaltHash';
  if ganz then
    paket := jsonb_build_object('id', zeile.id, 'user_id', zeile.user_id, 'slot', zeile.slot,
      'generated_at', kopfzeit, 'created_at', zeile.created_at, 'payload', zeile.payload);
  else
    -- Ein strikter JSONPath steigt genau einmal bis zur bestätigten Stufe ab.
    -- Keine ->-Kaskade ueber immer neue Kopien der kompletten Teilbaeume.
    stufe := jsonb_path_query_first(zeile.payload,
      ('strict $' || repeat('.vorherigerStand.payload', p_tiefe - 1) || '.vorherigerStand')::jsonpath,
      '{}'::jsonb, true);
    if jsonb_typeof(stufe) = 'object' and jsonb_typeof(stufe->'payload') = 'object' then
      paket := jsonb_set(stufe, '{payload}', (stufe->'payload') - 'vorherigerStand');
    end if;
  end if;
  return next;
end;
$$;

revoke all on function public.helmut_appstart_paketstufe(text, date, text, integer) from public, anon, authenticated;
grant execute on function public.helmut_appstart_paketstufe(text, date, text, integer) to service_role;
notify pgrst, 'reload schema';
commit;
