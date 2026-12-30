-- Stellt die Abrufwege auf den Stand vor 20261230210000 zurück. Spätere Änderungen an denselben Wegen gehen dabei verloren.
-- Die Rechteliste im Code gilt unabhängig davon weiter.
begin;

update public.retrieval_paths r
set status = s.vorher->>'status', activation_mode = s.vorher->>'activation_mode', publisher_id = s.vorher->>'publisher_id',
    method = s.vorher->>'method', url = s.vorher->>'url', query = s.vorher->>'query', parser = s.vorher->>'parser'
from public.quellenrechte_sperre_20261230 s
where s.path_id = r.id;

delete from public.publishers p
where p.id = 'aggregator-gdelt' and not exists (select 1 from public.retrieval_paths r where r.publisher_id = p.id);

drop table public.quellenrechte_sperre_20261230;

commit;
