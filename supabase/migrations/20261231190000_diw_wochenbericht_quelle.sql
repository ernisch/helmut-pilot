-- Nimmt den Publikationsfeed des DIW Berlin als Quelle auf. Übernommen wird daraus nur die Rubrik „DIW Wochenbericht“.
-- Grundlage: lib/helmut/quellen-diw-wochenbericht.js, docs/betrieb/quellenrechte-20261230.md. Anwendung nur mit Freigabe des Betreibers.
-- Wiederholbar: Steht der Weg schon mit genau diesen Werten da, ändert sich nichts. Der Status zählt nicht mit, der erste Abruf stellt ihn um.
-- Steht unter derselben Kennung oder Domain etwas anderes, bricht alles ab, damit der Rückweg nie fremde Zeilen löscht.
-- Ein leerer Katalog bleibt leer. Fehlt nur eines der fünf Fachpakete, bricht der Fremdschlüssel alles ab.
begin;

do $$
begin
  if exists (
    select 1 from public.publishers
    where (id = 'publisher-diw.de' or canonical_domain = 'diw.de') and (
      id is distinct from 'publisher-diw.de' or name is distinct from 'DIW Wochenbericht' or canonical_domain is distinct from 'diw.de'
      or publisher_type is distinct from 'media' or evidence_role is distinct from 'journalistic')
  ) or exists (
    select 1 from public.retrieval_paths
    where id = 'rp-fach-diw-wochenbericht-rss' and (
      publisher_id is distinct from 'publisher-diw.de' or legacy_source_id is distinct from 'fach-diw-wochenbericht-rss'
      or name is distinct from 'DIW Wochenbericht' or method is distinct from 'rss'
      or url is distinct from 'https://www.diw.de/de/rss_publications.xml' or parser is distinct from 'rss-regex'
      or priority is distinct from 80 or activation_mode is distinct from 'auto' or is_critical is distinct from false
      or max_items is distinct from 10)
  ) then
    raise exception 'diw-wochenbericht-bestand-abweichend: Unter derselben Kennung oder Domain steht schon etwas anderes. Nichts geändert.';
  end if;
end $$;

insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, trust, lifecycle_status)
select 'publisher-diw.de', 'DIW Wochenbericht', 'diw.de', 'media', 'journalistic', 'unbekannt', 'active'
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.retrieval_paths (id, publisher_id, legacy_source_id, name, method, url, parser, priority, status, activation_mode, is_critical, max_items)
select 'rp-fach-diw-wochenbericht-rss', 'publisher-diw.de', 'fach-diw-wochenbericht-rss', 'DIW Wochenbericht', 'rss',
  'https://www.diw.de/de/rss_publications.xml', 'rss-regex', 80, 'needs_review', 'auto', false, 10
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.package_paths (package_id, retrieval_path_id)
select paket, 'rp-fach-diw-wochenbericht-rss'
from unnest(array['pkg-arbeit-und-soziales', 'pkg-fach-bildung-familie-senioren-frauen-jugend',
  'pkg-fach-wohnen-stadtentwicklung-bauwesen-kommunen', 'pkg-fach-finanzen', 'pkg-fach-wirtschaft-energie']) as paket
where exists (select 1 from public.source_packages)
on conflict do nothing;

commit;
