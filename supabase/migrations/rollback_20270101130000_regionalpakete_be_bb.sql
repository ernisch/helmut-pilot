-- Rückweg zu 20270101130000_regionalpakete_be_bb.sql. Entfernt nur die beiden eigenen, unveränderten Pakete samt Verknüpfung zum Amt für Statistik.
-- Der Weg selbst bleibt und wird ohne Paket nicht mehr abgerufen. Hat ein Paket andere Werte oder weitere Wege, bricht alles ab. Wiederholbar.
begin;

create temporary table regionalpakete (id text, key text, name text, geography_id text) on commit drop;
insert into regionalpakete values
  ('pkg-regional-berlin', 'regional-berlin', 'Regional Berlin', 'geo-land-berlin'),
  ('pkg-regional-brandenburg', 'regional-brandenburg', 'Regional Brandenburg', 'geo-land-brandenburg');

do $$
begin
  if exists (
    select 1 from public.source_packages p join regionalpakete r on r.id = p.id or r.key = p.key
    where (p.id, p.key, p.name, p.geography_id, p.status, p.is_base, p.political_level, p.required_classes)
      is distinct from (r.id, r.key, r.name, r.geography_id, 'active', false, 'land',
        array['landesparlament','landesregierung','regionale_leitmedien','oer_landesberichterstattung','wahlkreismedien','regionalquellen']::text[])
  ) or exists (
    select 1 from public.package_paths v join regionalpakete r on r.id = v.package_id
    where v.retrieval_path_id <> 'rp-amt-statistik-bbb-presse'
  ) then
    raise exception 'regionalpakete-abweichend: Ein Paket hat andere Werte oder weitere Wege.';
  end if;
end $$;

delete from public.package_paths v using regionalpakete r
where v.package_id = r.id and v.retrieval_path_id = 'rp-amt-statistik-bbb-presse';
delete from public.source_packages p using regionalpakete r where p.id = r.id;

commit;
