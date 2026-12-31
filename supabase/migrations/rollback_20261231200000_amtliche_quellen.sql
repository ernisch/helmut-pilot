-- Rückweg zu 20261231200000_amtliche_quellen.sql. Schon gespeicherte Meldungen bleiben mit Quelle und Lizenzhinweis erhalten.
-- Gelöscht werden nur Wege mit genau den festen Werten der Vorwärtsmigration. Paketzuordnungen gehen mit ihrem Weg.
-- Der Status zählt nicht mit: Schon der erste erfolgreiche Abruf stellt ihn von needs_review auf healthy.
-- Ein gleichnamiger Weg mit anderen Werten, etwa aus dem Seed (activation_mode manual), bricht den Rückweg ab. Dann ändert sich nichts.
-- Das Bundesgesetzblatt darf der Betreiber inzwischen eingeschaltet haben (auto), auch dann geht der Weg mit.
begin;

create temporary table amtliche_wege (id text, publisher_id text, legacy_source_id text, name text, method text, url text, parser text, max_items integer,
  activation_mode text)
  on commit drop;
insert into amtliche_wege values
  ('rp-amt-eu-vertretung-rss', 'publisher-germany.representation.ec.europa.eu', 'amt-eu-vertretung-rss',
    'Europäische Kommission, Vertretung in Deutschland', 'rss', 'https://germany.representation.ec.europa.eu/node/2/rss_de', 'rss-regex', 10, 'auto'),
  ('rp-amt-bgbl-1-rss', 'publisher-recht.bund.de', 'amt-bgbl-1-rss',
    'Bundesgesetzblatt Teil I', 'rss', 'https://www.recht.bund.de/rss/feeds/rss_bgbl-1.xml', 'rss-regex', 20, 'manual'),
  ('rp-amt-statistik-bbb-presse', 'publisher-statistik-berlin-brandenburg.de', 'amt-statistik-bbb-presse',
    'Amt für Statistik Berlin-Brandenburg', 'html', 'https://www.statistik-berlin-brandenburg.de/presse/', 'html-scrape', 10, 'auto');

do $$
begin
  if exists (
    select 1 from public.retrieval_paths r join amtliche_wege w on w.id = r.id
    where (r.publisher_id, r.legacy_source_id, r.name, r.method, r.url, r.parser, r.max_items, r.priority, r.is_critical)
      is distinct from (w.publisher_id, w.legacy_source_id, w.name, w.method, w.url, w.parser, w.max_items, 80, false)
      or r.activation_mode is distinct from w.activation_mode and not (w.id = 'rp-amt-bgbl-1-rss' and r.activation_mode is not distinct from 'auto')
  ) then
    raise exception 'amtliche-quellen-abweichend: Ein Weg stammt nicht unverändert aus dieser Migration und bleibt stehen.';
  end if;
end $$;

delete from public.retrieval_paths r using amtliche_wege w where r.id = w.id;

delete from public.publishers p
where (p.id, p.name, p.canonical_domain, p.publisher_type, p.evidence_role) in (
    ('publisher-germany.representation.ec.europa.eu', 'Europäische Kommission, Vertretung in Deutschland', 'germany.representation.ec.europa.eu', 'authority', 'official_primary'),
    ('publisher-recht.bund.de', 'Bundesgesetzblatt', 'recht.bund.de', 'authority', 'official_primary'),
    ('publisher-statistik-berlin-brandenburg.de', 'Amt für Statistik Berlin-Brandenburg', 'statistik-berlin-brandenburg.de', 'statistical_office', 'data_source'))
  and not exists (select 1 from public.retrieval_paths r where r.publisher_id = p.id);

commit;
