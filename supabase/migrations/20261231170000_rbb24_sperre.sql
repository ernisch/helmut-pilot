-- Pausiert den Abrufweg rp-rbb24-politik, den 20261230210000_quellenrechte_sperre.sql noch aktiv ließ.
-- Grund: Der Feed erlaubt nur nicht kommerzielle Angebote und verbietet das Archivieren (docs/betrieb/quellenrechte-20261230.md).
-- Der Vorwert kommt in dieselbe Tabelle wie bei der Sperre. Eine Wiederholung oder ein leerer Katalog ändert nichts.
begin;

do $$
begin
  if not exists (select 1 from public.retrieval_paths where id = 'rp-rbb24-politik' and status not in ('paused', 'archived')) then return; end if;
  if to_regclass('public.quellenrechte_sperre_20261230') is null then raise exception 'quellenrechte-sperre-fehlt'; end if;

  -- Die Marke unterscheidet diesen Vorwert von denen der ersten Sperre. Deren Rückweg liest sie nicht.
  insert into public.quellenrechte_sperre_20261230 (path_id, vorher)
  select r.id, jsonb_build_object('status', r.status, 'activation_mode', r.activation_mode, 'publisher_id', r.publisher_id,
    'method', r.method, 'url', r.url, 'query', r.query, 'parser', r.parser, 'migration', '20261231170000')
  from public.retrieval_paths r
  where r.id = 'rp-rbb24-politik'
  on conflict (path_id) do nothing;

  update public.retrieval_paths set status = 'paused', activation_mode = 'manual'
  where id = 'rp-rbb24-politik' and status not in ('paused', 'archived');
end $$;

commit;
