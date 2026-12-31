-- Entfernt den Abrufweg des IAB-Forums. Schon gespeicherte Beiträge bleiben mit Quelle und Lizenzhinweis erhalten.
begin;

delete from public.retrieval_paths where id = 'rp-fach-iab-forum-rss';
delete from public.publishers p
where p.id = 'publisher-iab-forum.de' and not exists (select 1 from public.retrieval_paths r where r.publisher_id = p.id);

commit;
