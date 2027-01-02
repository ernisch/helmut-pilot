-- Rückweg zu 20270102210000_bundestag_ausschuss_tagesordnungen.sql. Entfernt nur die 20 eigenen Wege, Pakete und Verknüpfungen mit genau den eigenen Werten.
-- Der Status der Wege zählt nicht mit, der erste Abruf ändert ihn. Hat etwas andere Werte, bricht alles ab. Wiederholbar.
-- Gespeicherte Terminstände in helmut_store bleiben. Ohne Weg zeigt die App sie nicht mehr an. Die fünf älteren Wege bt-termine-* bleiben unberührt.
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
    raise exception 'bt-ausschusswege-abweichend: Ein Paket, Weg oder eine Verknüpfung hat andere Werte. Nichts geändert.';
  end if;
end $$;

delete from public.package_paths v using bt_ausschusswege w where v.package_id = 'pkg-' || w.quelle and v.retrieval_path_id = 'rp-' || w.quelle;
delete from public.retrieval_paths r using bt_ausschusswege w where r.id = 'rp-' || w.quelle;
delete from public.source_packages p using bt_ausschusswege w where p.id = 'pkg-' || w.quelle;

do $$
begin
  if exists (select 1 from public.retrieval_paths r join bt_ausschusswege w on r.id = 'rp-' || w.quelle)
    or exists (select 1 from public.source_packages p join bt_ausschusswege w on p.id = 'pkg-' || w.quelle) then
    raise exception 'bt-ausschusswege-nachwert: Es sind eigene Zeilen übrig. Nichts geändert.';
  end if;
end $$;

commit;
