-- Nimmt den Feed des IAB-Forums als Quelle für Arbeit und Soziales auf.
-- Grundlage: lib/helmut/quellen-iab-forum.js, docs/betrieb/quellenrechte-20261230.md. Anwendung nur mit Freigabe des Betreibers.
-- Ein schon vorhandener Weg bricht alles ab, damit der Rückweg nie fremde Zeilen löscht.
-- Ein leerer Katalog bleibt leer. Fehlt nur das Fachpaket, bricht der Fremdschlüssel alles ab.
begin;

insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, trust, lifecycle_status)
select 'publisher-iab-forum.de', 'IAB-Forum', 'iab-forum.de', 'media', 'journalistic', 'unbekannt', 'active'
where exists (select 1 from public.source_packages);

insert into public.retrieval_paths (id, publisher_id, legacy_source_id, name, method, url, parser, priority, status, activation_mode, is_critical, max_items)
select 'rp-fach-iab-forum-rss', 'publisher-iab-forum.de', 'fach-iab-forum-rss', 'IAB-Forum', 'rss', 'https://iab-forum.de/feed/',
  'rss-regex', 80, 'needs_review', 'auto', false, 10
where exists (select 1 from public.source_packages);

insert into public.package_paths (package_id, retrieval_path_id)
select 'pkg-arbeit-und-soziales', 'rp-fach-iab-forum-rss'
where exists (select 1 from public.source_packages);

commit;
