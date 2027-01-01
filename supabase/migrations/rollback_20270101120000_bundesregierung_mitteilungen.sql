-- Rückweg zu 20270101120000_bundesregierung_mitteilungen.sql. Schon gespeicherte Mitteilungen bleiben mit Quelle und Lizenzhinweis erhalten.
-- Gelöscht wird nur der Weg mit genau den festen Werten der Vorwärtsmigration. Seine Paketzuordnung geht mit ihm. Der Herausgeber bleibt.
-- Der Status zählt nicht mit: Schon der erste erfolgreiche Abruf stellt ihn von needs_review auf healthy.
-- Ein gleichnamiger Weg mit anderen Werten, etwa aus dem Seed (activation_mode manual), bricht den Rückweg ab. Dann ändert sich nichts.
begin;

do $$
begin
  if exists (
    select 1 from public.retrieval_paths r where r.id = 'rp-bundesregierung-presse-govdata-rss'
      and (r.publisher_id, r.legacy_source_id, r.name, r.method, r.url, r.parser, r.priority, r.activation_mode, r.is_critical, r.max_items)
        is distinct from ('publisher-bundesregierung.de', 'bundesregierung-presse-govdata-rss', 'Presse- und Informationsamt der Bundesregierung', 'rss',
          'https://www.bundesregierung.de/service/opendata/breg-de/pressemitteilungen-1584990.xml', 'rss-regex', 80, 'auto', false, 12)
  ) then
    raise exception 'bundesregierung-mitteilungen-abweichend: Der Weg stammt nicht unverändert aus dieser Migration und bleibt stehen.';
  end if;
end $$;

delete from public.retrieval_paths where id = 'rp-bundesregierung-presse-govdata-rss';

commit;
