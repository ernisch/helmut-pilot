-- Nimmt die Tagesordnungen von 20 weiteren Bundestagsausschüssen auf, auf demselben Abrufweg wie rp-bt-termine-arbeit-soziales.
-- Grundlage: docs/betrieb/quellenrechte-20261230.md, docs/betrieb/bundestag-faktenbetrieb-20261118.md. Anwendung nur mit Freigabe des Betreibers.
-- Reihenfolge: erst der Code mit denselben Kennungen, dann dieses SQL. Danach ruft der Tagesplan nur Ausschüsse ab, in denen ein aktives Mandat sitzt.
-- Jeder Weg hat ein eigenes kleines Paket. Die vorbereiteten Fachpakete (pkg-fach-*) und ihre übrigen Quellen bleiben unverändert.
-- Wiederholbar: Eigene, unveränderte Zeilen bleiben. Der Status eines Wegs zählt nicht mit, der erste Abruf ändert ihn. Abweichendes bricht alles ab.
-- Ein leerer Katalog bleibt leer.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create temporary table bt_ausschusswege (quelle text primary key, name text, url text) on commit drop;
insert into bt_ausschusswege values
  ('bt-termine-wahlpruefung-immunitaet-geschaeftsordnung', 'Wahlprüfung, Immunität und Geschäftsordnung', 'https://www.bundestag.de/ausschuesse/geschaeftsordnung/tagesordnungen'),
  ('bt-termine-auswaertiges', 'Auswärtiges', 'https://www.bundestag.de/ausschuesse/a03_auswaertiges/tagesordnungen'),
  ('bt-termine-inneres-heimat', 'Inneres', 'https://www.bundestag.de/ausschuesse/inneres/tagesordnungen'),
  ('bt-termine-sport-ehrenamt', 'Sport und Ehrenamt', 'https://www.bundestag.de/ausschuesse/sport_und_ehrenamt/tagesordnungen'),
  ('bt-termine-recht-verbraucherschutz', 'Recht und Verbraucherschutz', 'https://www.bundestag.de/ausschuesse/recht-verbraucherschutz/tagesordnungen'),
  ('bt-termine-finanzen', 'Finanzen', 'https://www.bundestag.de/ausschuesse/a07_finanzen/wp21_a07_Tagesordnung'),
  ('bt-termine-haushalt', 'Haushalt', 'https://www.bundestag.de/ausschuesse/a08_haushalt/tagesordnungen'),
  ('bt-termine-landwirtschaft-ernaehrung-heimat', 'Landwirtschaft, Ernährung und Heimat', 'https://www.bundestag.de/ausschuesse/Landwirtschaft/wp21_a10_Tagesordnungen'),
  ('bt-termine-verteidigung', 'Verteidigung', 'https://www.bundestag.de/ausschuesse/verteidigung/tagesordnungen'),
  ('bt-termine-bildung-familie-senioren-frauen-jugend', 'Bildung, Familie, Senioren, Frauen und Jugend', 'https://www.bundestag.de/ausschuesse/a13_Bildung-Familie-Senioren-Frauen-und-Jugend/tagesordnungen'),
  ('bt-termine-gesundheit', 'Gesundheit', 'https://www.bundestag.de/ausschuesse/gesundheit/tagesordnungen'),
  ('bt-termine-verkehr', 'Verkehr', 'https://www.bundestag.de/ausschuesse/verkehr/tagesordnungen'),
  ('bt-termine-umwelt-klimaschutz-naturschutz-nukleare-sicherheit', 'Umwelt, Klimaschutz, Naturschutz und nukleare Sicherheit', 'https://www.bundestag.de/ausschuesse/umwelt/tagesordnungen'),
  ('bt-termine-menschenrechte-humanitaere-hilfe', 'Menschenrechte und humanitäre Hilfe', 'https://www.bundestag.de/ausschuesse/a17_menschenrechte/tagesordnungen'),
  ('bt-termine-forschung-technologie-raumfahrt', 'Forschung, Technologie, Raumfahrt und Technikfolgenabschätzung', 'https://www.bundestag.de/ausschuesse/forschung/tagesordnungen'),
  ('bt-termine-wirtschaftliche-zusammenarbeit-entwicklung', 'Wirtschaftliche Zusammenarbeit und Entwicklung', 'https://www.bundestag.de/ausschuesse/entwicklung/tagesordnungen'),
  ('bt-termine-europaeische-union', 'Angelegenheiten der Europäischen Union', 'https://www.bundestag.de/ausschuesse/europa/tagesordnungen'),
  ('bt-termine-kultur-medien', 'Kultur und Medien', 'https://www.bundestag.de/ausschuesse/a22_kultur/tagesordnungen'),
  ('bt-termine-tourismus', 'Tourismus', 'https://www.bundestag.de/ausschuesse/a20_tourismus/tagesordnungen'),
  ('bt-termine-wohnen-stadtentwicklung-bauwesen-kommunen', 'Wohnen, Stadtentwicklung, Bauwesen und Kommunen', 'https://www.bundestag.de/ausschuesse/a24_wohnen/Tagesordnungen');

do $$
begin
  if exists (select 1 from public.source_packages) and not exists (
    select 1 from public.publishers where id = 'publisher-bundestag.de' and canonical_domain = 'bundestag.de'
      and publisher_type = 'parliament' and evidence_role = 'official_primary' and lifecycle_status = 'active'
  ) then
    raise exception 'bt-ausschusswege-herausgeber: Der Herausgeber Bundestag fehlt oder hat andere Werte. Nichts geändert.';
  end if;
  if exists (
    select 1 from public.source_packages p join bt_ausschusswege w on p.id = 'pkg-' || w.quelle or p.key = w.quelle
    where (p.id, p.key, p.name, p.status, p.is_base, p.political_level, p.geography_id, p.required_classes)
        is distinct from ('pkg-' || w.quelle, w.quelle, 'Tagesordnungen: ' || w.name, 'active', false, 'bund', 'geo-bund', '{}'::text[])
  ) or exists (
    select 1 from public.retrieval_paths r join bt_ausschusswege w on r.id = 'rp-' || w.quelle or r.legacy_source_id = w.quelle or r.url = w.url
    where (r.id, r.legacy_source_id, r.publisher_id, r.name, r.method, r.url, r.query, r.parser, r.activation_mode, r.represents_type, r.priority, r.is_critical, r.max_items)
        is distinct from ('rp-' || w.quelle, w.quelle, 'publisher-bundestag.de', w.name || ': Tagesordnungen', 'structured_download', w.url, null::text, 'bundestag-termine-v2', 'auto', 'parliament', 60, false, null::integer)
  ) or exists (
    select 1 from public.package_paths v join bt_ausschusswege w on v.package_id = 'pkg-' || w.quelle or v.retrieval_path_id = 'rp-' || w.quelle
    where v.package_id <> 'pkg-' || w.quelle or v.retrieval_path_id <> 'rp-' || w.quelle
  ) then
    raise exception 'bt-ausschusswege-abweichend: Ein Paket, Weg oder eine Verknüpfung hat schon andere Werte. Nichts geändert.';
  end if;
end $$;

insert into public.source_packages (id, key, name, purpose, status, is_base, political_level, geography_id, required_classes)
select 'pkg-' || w.quelle, w.quelle, 'Tagesordnungen: ' || w.name,
  'Amtliche Tagesordnungen dieses Bundestagsausschusses, nur für ordentliche und stellvertretende Mitglieder.',
  'active', false, 'bund', 'geo-bund', '{}'::text[]
from bt_ausschusswege w
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.retrieval_paths (id, legacy_source_id, publisher_id, name, method, url, parser, status, activation_mode, represents_type)
select 'rp-' || w.quelle, w.quelle, 'publisher-bundestag.de', w.name || ': Tagesordnungen', 'structured_download', w.url,
  'bundestag-termine-v2', 'needs_review', 'auto', 'parliament'
from bt_ausschusswege w
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.package_paths (package_id, retrieval_path_id)
select 'pkg-' || w.quelle, 'rp-' || w.quelle from bt_ausschusswege w
where exists (select 1 from public.source_packages)
on conflict do nothing;

do $$
begin
  if exists (select 1 from public.source_packages) and (
    select count(*) from bt_ausschusswege w
    join public.source_packages p on p.id = 'pkg-' || w.quelle and p.status = 'active'
    join public.package_paths v on v.package_id = p.id
    join public.retrieval_paths r on r.id = v.retrieval_path_id and r.id = 'rp-' || w.quelle and r.url = w.url
  ) <> 20 or exists (
    select 1 from public.source_packages p join bt_ausschusswege w on p.id = 'pkg-' || w.quelle or p.key = w.quelle
    where (p.id, p.key, p.name, p.status, p.is_base, p.political_level, p.geography_id, p.required_classes)
        is distinct from ('pkg-' || w.quelle, w.quelle, 'Tagesordnungen: ' || w.name, 'active', false, 'bund', 'geo-bund', '{}'::text[])
  ) or exists (
    select 1 from public.retrieval_paths r join bt_ausschusswege w on r.id = 'rp-' || w.quelle or r.legacy_source_id = w.quelle or r.url = w.url
    where (r.id, r.legacy_source_id, r.publisher_id, r.name, r.method, r.url, r.query, r.parser, r.activation_mode, r.represents_type, r.priority, r.is_critical, r.max_items)
        is distinct from ('rp-' || w.quelle, w.quelle, 'publisher-bundestag.de', w.name || ': Tagesordnungen', 'structured_download', w.url, null::text, 'bundestag-termine-v2', 'auto', 'parliament', 60, false, null::integer)
  ) or exists (
    select 1 from public.package_paths v join bt_ausschusswege w on v.package_id = 'pkg-' || w.quelle or v.retrieval_path_id = 'rp-' || w.quelle
    where v.package_id <> 'pkg-' || w.quelle or v.retrieval_path_id <> 'rp-' || w.quelle
  ) then
    raise exception 'bt-ausschusswege-nachwert: Der Endstand stimmt nicht. Nichts geändert.';
  end if;
end $$;

commit;
