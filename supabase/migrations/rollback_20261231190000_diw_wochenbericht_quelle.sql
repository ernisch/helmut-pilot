-- Rückweg zu 20261231190000_diw_wochenbericht_quelle.sql. Schon gespeicherte Beiträge bleiben mit Quelle und Lizenzhinweis erhalten.
-- Gelöscht wird nur der Weg mit genau den festen Werten der Vorwärtsmigration. Der Status zählt nicht mit: Der erste Abruf stellt ihn um.
-- Ein gleichnamiger Weg mit anderen Werten (der Seed legt ihn pausiert und mit activation_mode manual an) bleibt stehen,
-- dann bricht der Rückweg sichtbar ab und ändert nichts. Die Paketzuordnungen verschwinden mit dem Weg.
begin;

do $$
begin
  if exists (
    select 1 from public.retrieval_paths
    where id = 'rp-fach-diw-wochenbericht-rss' and (
      publisher_id is distinct from 'publisher-diw.de' or legacy_source_id is distinct from 'fach-diw-wochenbericht-rss'
      or name is distinct from 'DIW Wochenbericht' or method is distinct from 'rss'
      or url is distinct from 'https://www.diw.de/de/rss_publications.xml' or parser is distinct from 'rss-regex'
      or priority is distinct from 80 or activation_mode is distinct from 'auto' or is_critical is distinct from false
      or max_items is distinct from 10)
  ) then
    raise exception 'diw-wochenbericht-weg-abweichend: Der Weg stammt nicht unverändert aus dieser Migration und bleibt stehen.';
  end if;
end $$;

delete from public.retrieval_paths
where id = 'rp-fach-diw-wochenbericht-rss' and publisher_id = 'publisher-diw.de' and legacy_source_id = 'fach-diw-wochenbericht-rss'
  and name = 'DIW Wochenbericht' and method = 'rss' and url = 'https://www.diw.de/de/rss_publications.xml' and parser = 'rss-regex'
  and priority = 80 and activation_mode = 'auto' and is_critical = false and max_items = 10;

delete from public.publishers p
where p.id = 'publisher-diw.de' and p.name = 'DIW Wochenbericht' and p.canonical_domain = 'diw.de'
  and p.publisher_type = 'media' and p.evidence_role = 'journalistic' and p.trust = 'unbekannt' and p.lifecycle_status = 'active'
  and not exists (select 1 from public.retrieval_paths r where r.publisher_id = p.id);

commit;
