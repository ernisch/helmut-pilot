-- Pausiert die fünf Terminwege des Bundestags wieder, so wie 20261230210000_quellenrechte_sperre.sql sie hinterlassen hat.
-- Der Status zählt nicht mit, weil der erste erfolgreiche Abruf ihn ändert. Vorwerte und gespeicherte Belege bleiben.
begin;

do $$
declare
  wege constant text[] := array['rp-bt-termine-arbeit-soziales', 'rp-bt-termine-wirtschaft-energie',
    'rp-bt-termine-digitales', 'rp-bt-termine-plenum', 'rp-bt-termine-sitzungswochen'];
begin
  if to_regclass('public.quellenrechte_sperre_20261230') is null then return; end if;

  update public.retrieval_paths r
  set status = 'paused', activation_mode = 'manual'
  from public.quellenrechte_sperre_20261230 s
  where s.path_id = r.id and r.id = any(wege) and r.status not in ('paused', 'archived')
    and (r.publisher_id, r.method, r.url, r.query, r.parser) is not distinct from
      (s.vorher->>'publisher_id', s.vorher->>'method', s.vorher->>'url', s.vorher->>'query', s.vorher->>'parser');

  if exists (select 1 from public.quellenrechte_sperre_20261230 s join public.retrieval_paths r on r.id = s.path_id
      where r.id = any(wege) and r.status not in ('paused', 'archived')) then
    raise exception 'bundestag-termine-weg-abweichend';
  end if;
end $$;

commit;
