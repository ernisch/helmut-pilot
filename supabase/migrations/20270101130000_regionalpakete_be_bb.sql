-- Legt die Regionalpakete regional-berlin und regional-brandenburg an, Werte wie im Seed, aber aktiv.
-- Grundlage: lib/helmut/quellenarchitektur/seeds/packages.js, docs/betrieb/quellenrechte-20261230.md. Anwendung nur mit Freigabe des Betreibers.
-- Aktiv, weil ein vorbereitetes Paket keinen Abruf auslöst. Einziger Weg ist die freie Quelle des Amtes für Statistik Berlin-Brandenburg.
-- Reihenfolge mit 20261231200000_amtliche_quellen.sql beliebig: Gibt es den Weg schon, verknüpft ihn dieses SQL, sonst jenes.
-- Wege ändert dieses SQL nicht und schaltet keinen ein. Das Amtsblatt der Stadt Brandenburg an der Havel bleibt außen vor (Rechte offen).
-- Wiederholbar: Eigene, unveränderte Pakete bleiben. Ein Paket mit anderen Werten bricht alles ab. Ein leerer Katalog bleibt leer.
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
  ) then
    raise exception 'regionalpakete-abweichend: Ein gleichnamiges Paket hat andere Werte.';
  end if;
end $$;

insert into public.source_packages (id, key, name, purpose, status, is_base, political_level, geography_id, required_classes)
select r.id, r.key, r.name,
  'Regionale Versorgung für belegte Wahlkreise und explizite Listenregionen. Amtliche Gebietsoriginale sind verfügbar; lokale Aktualitätswege bleiben prüfpflichtig.',
  'active', false, 'land', r.geography_id,
  array['landesparlament','landesregierung','regionale_leitmedien','oer_landesberichterstattung','wahlkreismedien','regionalquellen']::text[]
from regionalpakete r
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.package_paths (package_id, retrieval_path_id)
select p.id, w.id from public.source_packages p
join regionalpakete r on r.id = p.id
join public.retrieval_paths w on w.id = 'rp-amt-statistik-bbb-presse' and w.url = 'https://www.statistik-berlin-brandenburg.de/presse/'
on conflict do nothing;

commit;
