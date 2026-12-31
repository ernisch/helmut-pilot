-- Rückweg zu 20261231150000_iab_forum_quelle.sql. Schon gespeicherte Beiträge bleiben mit Quelle und Lizenzhinweis erhalten.
-- Gelöscht wird nur der Weg mit genau den festen Werten, die die Vorwärtsmigration geschrieben hat.
-- Der Status zählt nicht mit: Schon der erste erfolgreiche Abruf stellt ihn von needs_review auf healthy.
-- Ein gleichnamiger Weg mit anderen Werten gehört nicht dieser Migration: Der Seed legt ihn pausiert und mit
-- activation_mode manual an, die Migration mit auto. Dasselbe gilt für einen von Hand geänderten Weg.
-- Dann bricht der Rückweg ab und ändert nichts. Stillschweigend bleibt nichts stehen und verschwindet nichts.
begin;

do $$
begin
  if exists (
    select 1 from public.retrieval_paths
    where id = 'rp-fach-iab-forum-rss' and (
      publisher_id is distinct from 'publisher-iab-forum.de' or legacy_source_id is distinct from 'fach-iab-forum-rss'
      or name is distinct from 'IAB-Forum' or method is distinct from 'rss' or url is distinct from 'https://iab-forum.de/feed/'
      or parser is distinct from 'rss-regex' or priority is distinct from 80 or activation_mode is distinct from 'auto'
      or is_critical is distinct from false or max_items is distinct from 10)
  ) then
    raise exception 'iab-forum-weg-abweichend: Der Weg stammt nicht unverändert aus dieser Migration und bleibt stehen.';
  end if;
end $$;

delete from public.retrieval_paths
where id = 'rp-fach-iab-forum-rss' and publisher_id = 'publisher-iab-forum.de' and legacy_source_id = 'fach-iab-forum-rss'
  and name = 'IAB-Forum' and method = 'rss' and url = 'https://iab-forum.de/feed/' and parser = 'rss-regex'
  and priority = 80 and activation_mode = 'auto' and is_critical = false and max_items = 10;

delete from public.publishers p
where p.id = 'publisher-iab-forum.de' and p.name = 'IAB-Forum' and p.canonical_domain = 'iab-forum.de'
  and not exists (select 1 from public.retrieval_paths r where r.publisher_id = p.id);

commit;
