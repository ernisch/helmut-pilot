-- Rollback des Landesmodul-PREPARED-Seeds (Berlin/Brandenburg). Loescht die eingefuegten
-- BE/BB-Abrufwege + Zuordnungen (eindeutige Ids). Herausgeber/Entitaeten werden GUARDED
-- geloescht: NUR wenn sie danach von KEINEM Abrufweg/Herausgeber mehr referenziert werden.
-- Das schuetzt bereits vorher vorhandene, geteilte Herausgeber (z. B. publisher-tagesspiegel.de,
-- von Bundeswegen referenziert) vor versehentlicher Loeschung (on delete cascade!).
-- Beruehrt KEINE Bundeswege und keine Basis-Daten.
begin;
delete from public.path_expected_geographies where retrieval_path_id in ('rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung');
delete from public.path_expected_levels where retrieval_path_id in ('rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung');
delete from public.package_paths where retrieval_path_id in ('rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung');
delete from public.retrieval_paths where id in ('rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung');
-- Herausgeber nur loeschen, wenn KEIN (auch kein Bundes-) Abrufweg sie mehr referenziert:
delete from public.publishers p where p.id in ('publisher-parlament-berlin.de', 'publisher-berlin.de')
  and not exists (select 1 from public.retrieval_paths rp where rp.publisher_id = p.id);
-- Entitaeten nur loeschen, wenn KEIN Herausgeber sie mehr referenziert:
delete from public.political_entities e where e.id in ('party-linke-berlin', 'group-agh-linke', 'party-linke-brandenburg')
  and not exists (select 1 from public.publishers pu where pu.entity_id = e.id);
commit;
notify pgrst, 'reload schema';
