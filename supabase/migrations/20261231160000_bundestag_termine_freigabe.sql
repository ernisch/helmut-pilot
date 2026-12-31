-- Schaltet die fünf Terminwege des Bundestags wieder ein, die 20261230210000_quellenrechte_sperre.sql pausiert hat.
-- Grundlage: docs/betrieb/bundestag-faktenbetrieb-20261118.md. Erlaubt sind nur Tatsachen (Termine, Nummern, Link).
-- Die Vorwerte stehen in quellenrechte_sperre_20261230. Ohne diese Tabelle oder ohne die Wege ändert sich nichts.
-- Eine Wiederholung ändert nichts. Reihenfolge: erst der Code mit dem Faktenweg, dann diese Migration.
begin;

do $$
declare
  wege constant text[] := array['rp-bt-termine-arbeit-soziales', 'rp-bt-termine-wirtschaft-energie',
    'rp-bt-termine-digitales', 'rp-bt-termine-plenum', 'rp-bt-termine-sitzungswochen'];
begin
  if to_regclass('public.quellenrechte_sperre_20261230') is null then return; end if;

  -- Nur ein Weg genau im Zustand der Sperre und sonst mit unveränderten Werten.
  update public.retrieval_paths r
  set status = s.vorher->>'status', activation_mode = s.vorher->>'activation_mode'
  from public.quellenrechte_sperre_20261230 s
  where s.path_id = r.id and r.id = any(wege)
    and r.status = 'paused' and r.activation_mode = 'manual' and r.method = 'structured_download'
    and (r.publisher_id, r.method, r.url, r.query, r.parser) is not distinct from
      (s.vorher->>'publisher_id', s.vorher->>'method', s.vorher->>'url', s.vorher->>'query', s.vorher->>'parser');

  if exists (select 1 from public.quellenrechte_sperre_20261230 s join public.retrieval_paths r on r.id = s.path_id
      where r.id = any(wege) and r.status = 'paused') then
    raise exception 'bundestag-termine-weg-abweichend';
  end if;
end $$;

commit;
