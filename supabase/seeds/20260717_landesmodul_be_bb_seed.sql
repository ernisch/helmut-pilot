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
  ('publisher-berlin.de', 'Land Berlin — Landespressedienst', 'berlin.de', 'government', 'official_primary', 'unbekannt', 'active', 'government-berlin-senat')
on conflict (id) do nothing;


-- 3) Abrufwege (18) — INAKTIV: needs_review + manual
insert into public.retrieval_paths (id, publisher_id, legacy_source_id, name, method, url, query, parser, priority, status, activation_mode, is_critical, max_items) values
  ('rp-be-plenum', 'publisher-parlament-berlin.de', 'be-plenum', 'Abgeordnetenhaus von Berlin (PARDOK) — plenum', 'api', 'https://pardok.parlament-berlin.de/api/v1/plenarprotokoll', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-ausschuesse', 'publisher-parlament-berlin.de', 'be-ausschuesse', 'Abgeordnetenhaus von Berlin (PARDOK) — ausschuesse', 'api', 'https://pardok.parlament-berlin.de/api/v1/ausschussprotokolle', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-drucksachen', 'publisher-parlament-berlin.de', 'be-drucksachen', 'Abgeordnetenhaus von Berlin (PARDOK) — drucksachen', 'api', 'https://pardok.parlament-berlin.de/api/v1/drucksache', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-gesetzgebung', 'publisher-parlament-berlin.de', 'be-gesetzgebung', 'Abgeordnetenhaus / Land Berlin (PARDOK) — gesetzgebung', 'api', 'https://pardok.parlament-berlin.de/api/v1/vorgang', null, 'pardok-api', 60, 'needs_review', 'manual', true, 16),
  ('rp-be-landesregierung', 'publisher-berlin.de', 'be-landesregierung', 'Land Berlin — Landespressedienst — landesregierung', 'rss', 'https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1', null, 'rss-regex', 60, 'needs_review', 'manual', true, 16)
on conflict (id) do nothing;


-- 4) Paket <-> Abrufweg (Landespakete berlin-basis/brandenburg-basis + Partei-Pakete die-linke-berlin/die-linke-brandenburg)
delete from public.package_paths
 where retrieval_path_id in ('rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung')
   and (package_id, retrieval_path_id) not in (
    ('pkg-berlin-basis', 'rp-be-plenum'),
    ('pkg-berlin-basis', 'rp-be-ausschuesse'),
    ('pkg-berlin-basis', 'rp-be-drucksachen'),
    ('pkg-berlin-basis', 'rp-be-gesetzgebung'),
    ('pkg-berlin-basis', 'rp-be-landesregierung')
   );

insert into public.package_paths (package_id, retrieval_path_id) values
  ('pkg-berlin-basis', 'rp-be-plenum'),
  ('pkg-berlin-basis', 'rp-be-ausschuesse'),
  ('pkg-berlin-basis', 'rp-be-drucksachen'),
  ('pkg-berlin-basis', 'rp-be-gesetzgebung'),
  ('pkg-berlin-basis', 'rp-be-landesregierung')
on conflict (package_id, retrieval_path_id) do nothing;


-- 5) Erwartete politische Ebene (land) je Abrufweg
insert into public.path_expected_levels (retrieval_path_id, level) values
  ('rp-be-plenum', 'land'),
  ('rp-be-ausschuesse', 'land'),
  ('rp-be-drucksachen', 'land'),
  ('rp-be-gesetzgebung', 'land'),
  ('rp-be-landesregierung', 'land')
on conflict (retrieval_path_id, level) do nothing;


-- 6) Erwartete Geografie je Abrufweg
insert into public.path_expected_geographies (retrieval_path_id, geography_id) values
  ('rp-be-plenum', 'geo-land-berlin'),
  ('rp-be-ausschuesse', 'geo-land-berlin'),
  ('rp-be-drucksachen', 'geo-land-berlin'),
  ('rp-be-gesetzgebung', 'geo-land-berlin'),
  ('rp-be-landesregierung', 'geo-land-berlin')
on conflict (retrieval_path_id, geography_id) do nothing;


-- Integritaets-Selbstpruefung: 0 aktive BE/BB-Wege nach der Eintragung.
-- (erwartet: 0 Zeilen)
-- select id, status, activation_mode from public.retrieval_paths
--   where id in ('rp-be-plenum', 'rp-be-ausschuesse', 'rp-be-drucksachen', 'rp-be-gesetzgebung', 'rp-be-landesregierung')
--   and (status <> 'needs_review' or activation_mode <> 'manual');

commit;
notify pgrst, 'reload schema';
