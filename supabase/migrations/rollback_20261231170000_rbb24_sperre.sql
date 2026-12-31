-- Stellt rp-rbb24-politik auf den Stand vor 20261231170000 zurück und entfernt nur dessen Vorwert.
-- Die Rechteliste im Code gilt unabhängig davon weiter und verhindert jeden Abruf.
begin;

do $$
begin
  if to_regclass('public.quellenrechte_sperre_20261230') is null then return; end if;

  update public.retrieval_paths r
  set status = s.vorher->>'status', activation_mode = s.vorher->>'activation_mode'
  from public.quellenrechte_sperre_20261230 s
  where s.path_id = r.id and r.id = 'rp-rbb24-politik' and s.vorher->>'migration' = '20261231170000'
    and r.status = 'paused' and r.activation_mode = 'manual';

  delete from public.quellenrechte_sperre_20261230
  where path_id = 'rp-rbb24-politik' and vorher->>'migration' = '20261231170000';
end $$;

commit;
