-- Nimmt die Pressemitteilungen der Bundesregierung aus der offenen Datei (GovData, dl-de/by-2-0) als Textquelle auf.
-- Grundlage: lib/helmut/quellen-bundesregierung-govdata.js, docs/betrieb/quellenrechte-20261230.md. Anwendung nur mit Freigabe des Betreibers
-- und erst nach dem Ausrollen des zugehörigen Programmstands: Ohne ihn scheitert eine Mitteilung, die der RSS-Feed schon kannte.
-- Der RSS-Weg rp-bundesregierung bleibt unverändert. Er liefert weiter Überschriften, auch zu Artikeln, die in der Datei nicht stehen.
-- Wiederholbar: Der eigene, unveränderte Weg bleibt. Ein gleichnamiger Weg mit anderen Werten bricht alles ab, ebenso ein anderer Herausgeber.
-- Ein leerer Katalog bleibt leer. Fehlt nur bund-basis, bricht der Fremdschlüssel alles ab.
begin;

do $$
begin
  if exists (
    select 1 from public.retrieval_paths r where r.id = 'rp-bundesregierung-presse-govdata-rss'
      and (r.publisher_id, r.legacy_source_id, r.name, r.method, r.url, r.parser, r.priority, r.activation_mode, r.is_critical, r.max_items)
        is distinct from ('publisher-bundesregierung.de', 'bundesregierung-presse-govdata-rss', 'Presse- und Informationsamt der Bundesregierung', 'rss',
          'https://www.bundesregierung.de/service/opendata/breg-de/pressemitteilungen-1584990.xml', 'rss-regex', 80, 'auto', false, 12)
  ) or (exists (select 1 from public.source_packages) and not exists (
    select 1 from public.publishers p where p.id = 'publisher-bundesregierung.de' and p.canonical_domain = 'bundesregierung.de'
      and p.evidence_role = 'official_primary')
  ) then
    raise exception 'bundesregierung-mitteilungen-abweichend: Der Weg oder der Herausgeber hat andere Werte.';
  end if;
end $$;

insert into public.retrieval_paths (id, publisher_id, legacy_source_id, name, method, url, parser, priority, status, activation_mode, is_critical, max_items)
select 'rp-bundesregierung-presse-govdata-rss', 'publisher-bundesregierung.de', 'bundesregierung-presse-govdata-rss',
  'Presse- und Informationsamt der Bundesregierung', 'rss', 'https://www.bundesregierung.de/service/opendata/breg-de/pressemitteilungen-1584990.xml',
  'rss-regex', 80, 'needs_review', 'auto', false, 12
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.package_paths (package_id, retrieval_path_id)
select 'pkg-bund-basis', 'rp-bundesregierung-presse-govdata-rss'
where exists (select 1 from public.source_packages)
on conflict do nothing;

commit;
