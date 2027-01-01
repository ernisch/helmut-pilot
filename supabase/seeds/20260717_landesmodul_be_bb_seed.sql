-- Helmut — Landesmodule Berlin/Brandenburg · PREPARED-Seed (generiert, idempotent, NICHT-destruktiv).
-- Generiert von scripts/generate-landesmodul-seed.js. NICHT von Hand editieren.
-- Voraussetzung: 20260713_source_architecture.sql ist angewendet (Tabellen + Basis-Seed vorhanden).
-- ALLE Abrufwege: status='needs_review', activation_mode='manual' -> technisch INAKTIV. FREIGABEPFLICHTIG.
begin;

-- 1) Politische Entitaeten (nur neue Landesverbaende/Fraktion/Person)
insert into public.political_entities (id, entity_type, name, canonical_key, level, geography_id) values
  ('party-linke-berlin', 'party', 'Die Linke Berlin', 'linke', 'land', 'geo-land-berlin'),
  ('group-agh-linke', 'parliamentary_group', 'Linksfraktion Berlin (Abgeordnetenhaus)', 'linke', 'land', 'geo-land-berlin'),
  ('party-linke-brandenburg', 'party', 'Die Linke Brandenburg', 'linke', 'land', 'geo-land-brandenburg')
on conflict (id) do nothing;


-- 2) Herausgeber (14)
insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, trust, lifecycle_status, entity_id) values
  ('publisher-parlament-berlin.de', 'Abgeordnetenhaus von Berlin', 'parlament-berlin.de', 'parliament', 'official_primary', 'unbekannt', 'active', 'parliament-berlin-agh'),
  ('publisher-berlin.de', 'Land Berlin — Landespressedienst', 'berlin.de', 'government', 'official_primary', 'unbekannt', 'active', 'government-berlin-senat'),
  ('publisher-tagesspiegel.de', 'Der Tagesspiegel', 'tagesspiegel.de', 'media', 'journalistic', 'unbekannt', 'active', null),
  ('publisher-rbb24.de', 'rbb24 (Rundfunk Berlin-Brandenburg)', 'rbb24.de', 'media', 'journalistic', 'unbekannt', 'active', null),
  ('publisher-dielinke.berlin', 'Die Linke Berlin', 'dielinke.berlin', 'party', 'direct_interest', 'unbekannt', 'active', 'party-linke-berlin'),
  ('publisher-linksfraktion.berlin', 'Linksfraktion Berlin (Abgeordnetenhaus)', 'linksfraktion.berlin', 'parliamentary_group', 'direct_interest', 'unbekannt', 'active', 'group-agh-linke'),
  ('publisher-parlamentsdokumentation.brandenburg.de', 'Landtag Brandenburg — Parlamentsdokumentation (parldok)', 'parlamentsdokumentation.brandenburg.de', 'parliament', 'official_primary', 'unbekannt', 'active', 'parliament-brandenburg-landtag'),
  ('publisher-dielinke-brandenburg.de', 'Die Linke Brandenburg', 'dielinke-brandenburg.de', 'party', 'direct_interest', 'unbekannt', 'active', 'party-linke-brandenburg')
on conflict (id) do nothing;


-- 3) Abrufwege (18) — INAKTIV: needs_review + manual
insert into public.retrieval_paths (id, publisher_id, legacy_source_id, name, method, url, query, parser, priority, status, activation_mode, is_critical, max_items) values
  ('rp-be-landesparlament', 'publisher-parlament-berlin.de', 'be-landesparlament', 'Abgeordnetenhaus von Berlin — landesparlament', 'rss', 'https://www.parlament-berlin.de/rss/meldungen', null, 'rss-regex', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-plenum', 'publisher-parlament-berlin.de', 'be-plenum', 'Abgeordnetenhaus von Berlin (PARDOK) — plenum', 'api', 'https://pardok.parlament-berlin.de/api/v1/plenarprotokoll', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-ausschuesse', 'publisher-parlament-berlin.de', 'be-ausschuesse', 'Abgeordnetenhaus von Berlin (PARDOK) — ausschuesse', 'api', 'https://pardok.parlament-berlin.de/api/v1/ausschussprotokolle', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-drucksachen', 'publisher-parlament-berlin.de', 'be-drucksachen', 'Abgeordnetenhaus von Berlin (PARDOK) — drucksachen', 'api', 'https://pardok.parlament-berlin.de/api/v1/drucksache', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-gesetzgebung', 'publisher-parlament-berlin.de', 'be-gesetzgebung', 'Abgeordnetenhaus / Land Berlin (PARDOK) — gesetzgebung', 'api', 'https://pardok.parlament-berlin.de/api/v1/vorgang', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-landesregierung', 'publisher-berlin.de', 'be-landesregierung', 'Land Berlin — Landespressedienst — landesregierung', 'rss', 'https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1', null, 'rss-regex', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-regionale_leitmedien', 'publisher-tagesspiegel.de', 'be-regionale_leitmedien', 'Tagesspiegel — regionale_leitmedien', 'rss', 'https://www.tagesspiegel.de/contentexport/feed/berlin', null, 'rss-regex', 60, 'needs_review', 'manual', false, 16),
  ('rp-rbb24-politik', 'publisher-rbb24.de', 'rbb24-politik', 'rbb24 (Rundfunk Berlin-Brandenburg) — oer_landesberichterstattung', 'rss', 'https://www.rbb24.de/politik/index.xml/feed=rss.xml', null, 'rss-regex', 60, 'needs_review', 'manual', false, 16),
  ('rp-be-partei_pilot', 'publisher-dielinke.berlin', 'be-partei_pilot', 'Die Linke Berlin — partei_pilot', 'rss', 'https://www.dielinke.berlin/presse/feed.rss', null, 'rss-regex', 60, 'needs_review', 'manual', false, 16),
  ('rp-be-fraktion_pilot', 'publisher-linksfraktion.berlin', 'be-fraktion_pilot', 'Linksfraktion Berlin (Abgeordnetenhaus) — fraktion_pilot', 'rss', 'https://www.linksfraktion.berlin/aktuelles/presse/feed.rss', null, 'rss-regex', 60, 'needs_review', 'manual', false, 16),
  ('rp-bb-plenum', 'publisher-parlamentsdokumentation.brandenburg.de', 'bb-plenum', 'Landtag Brandenburg (parldok) — plenum', 'structured_download', 'https://www.parlamentsdokumentation.brandenburg.de/opendata/exportWP8.xml', null, 'pardok-xml', 60, 'needs_review', 'manual', true, 16),
  ('rp-bb-partei_pilot', 'publisher-dielinke-brandenburg.de', 'bb-partei_pilot', 'Die Linke Brandenburg — partei_pilot', 'rss', 'https://www.dielinke-brandenburg.de/nc/politik/aktuell/feed.rss', null, 'rss-regex', 60, 'needs_review', 'manual', false, 16)
on conflict (id) do nothing;


-- 4) Paket <-> Abrufweg (Landespakete berlin-basis/brandenburg-basis + Partei-Pakete die-linke-berlin/die-linke-brandenburg)
delete from public.package_paths
 where retrieval_path_id in ('rp-be-landesparlament', 'rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung', 'rp-be-regionale_leitmedien', 'rp-rbb24-politik', 'rp-be-partei_pilot', 'rp-be-fraktion_pilot', 'rp-bb-plenum', 'rp-bb-partei_pilot')
   and (package_id, retrieval_path_id) not in (
    ('pkg-berlin-basis', 'rp-be-landesparlament'),
    ('pkg-berlin-basis', 'rp-be-plenum'),
    ('pkg-berlin-basis', 'rp-be-ausschuesse'),
    ('pkg-berlin-basis', 'rp-be-drucksachen'),
    ('pkg-berlin-basis', 'rp-be-gesetzgebung'),
    ('pkg-berlin-basis', 'rp-be-landesregierung'),
    ('pkg-berlin-basis', 'rp-be-regionale_leitmedien'),
    ('pkg-berlin-basis', 'rp-rbb24-politik'),
    ('pkg-die-linke-berlin', 'rp-be-partei_pilot'),
    ('pkg-die-linke-berlin', 'rp-be-fraktion_pilot'),
    ('pkg-brandenburg-basis', 'rp-bb-plenum'),
    ('pkg-brandenburg-basis', 'rp-rbb24-politik'),
    ('pkg-die-linke-brandenburg', 'rp-bb-partei_pilot')
   );

insert into public.package_paths (package_id, retrieval_path_id) values
  ('pkg-berlin-basis', 'rp-be-landesparlament'),
  ('pkg-berlin-basis', 'rp-be-plenum'),
  ('pkg-berlin-basis', 'rp-be-ausschuesse'),
  ('pkg-berlin-basis', 'rp-be-drucksachen'),
  ('pkg-berlin-basis', 'rp-be-gesetzgebung'),
  ('pkg-berlin-basis', 'rp-be-landesregierung'),
  ('pkg-berlin-basis', 'rp-be-regionale_leitmedien'),
  ('pkg-berlin-basis', 'rp-rbb24-politik'),
  ('pkg-die-linke-berlin', 'rp-be-partei_pilot'),
  ('pkg-die-linke-berlin', 'rp-be-fraktion_pilot'),
  ('pkg-brandenburg-basis', 'rp-bb-plenum'),
  ('pkg-brandenburg-basis', 'rp-rbb24-politik'),
  ('pkg-die-linke-brandenburg', 'rp-bb-partei_pilot')
on conflict (package_id, retrieval_path_id) do nothing;


-- 5) Erwartete politische Ebene (land) je Abrufweg
insert into public.path_expected_levels (retrieval_path_id, level) values
  ('rp-be-landesparlament', 'land'),
  ('rp-be-plenum', 'land'),
  ('rp-be-ausschuesse', 'land'),
  ('rp-be-drucksachen', 'land'),
  ('rp-be-gesetzgebung', 'land'),
  ('rp-be-landesregierung', 'land'),
  ('rp-be-regionale_leitmedien', 'land'),
  ('rp-rbb24-politik', 'land'),
  ('rp-be-partei_pilot', 'land'),
  ('rp-be-fraktion_pilot', 'land'),
  ('rp-bb-plenum', 'land'),
  ('rp-bb-partei_pilot', 'land')
on conflict (retrieval_path_id, level) do nothing;


-- 6) Erwartete Geografie je Abrufweg
insert into public.path_expected_geographies (retrieval_path_id, geography_id) values
  ('rp-be-landesparlament', 'geo-land-berlin'),
  ('rp-be-plenum', 'geo-land-berlin'),
  ('rp-be-ausschuesse', 'geo-land-berlin'),
  ('rp-be-drucksachen', 'geo-land-berlin'),
  ('rp-be-gesetzgebung', 'geo-land-berlin'),
  ('rp-be-landesregierung', 'geo-land-berlin'),
  ('rp-be-regionale_leitmedien', 'geo-land-berlin'),
  ('rp-rbb24-politik', 'geo-land-berlin'),
  ('rp-be-partei_pilot', 'geo-land-berlin'),
  ('rp-be-fraktion_pilot', 'geo-land-berlin'),
  ('rp-bb-plenum', 'geo-land-brandenburg'),
  ('rp-rbb24-politik', 'geo-land-brandenburg'),
  ('rp-bb-partei_pilot', 'geo-land-brandenburg')
on conflict (retrieval_path_id, geography_id) do nothing;


-- Integritaets-Selbstpruefung: 0 aktive BE/BB-Wege nach der Eintragung.
-- (erwartet: 0 Zeilen)
-- select id, status, activation_mode from public.retrieval_paths
--   where id in ('rp-be-landesparlament', 'rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung', 'rp-be-regionale_leitmedien', 'rp-rbb24-politik', 'rp-be-partei_pilot', 'rp-be-fraktion_pilot', 'rp-bb-plenum', 'rp-bb-partei_pilot')
--   and (status <> 'needs_review' or activation_mode <> 'manual');

commit;
notify pgrst, 'reload schema';
