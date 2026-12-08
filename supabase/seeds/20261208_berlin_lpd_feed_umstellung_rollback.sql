-- Rollback zu 20261208_berlin_lpd_feed_umstellung.sql: stellt den belegten Vorzustand wieder her
-- (Portal-Senatskette). Keine Datenloeschung; nur diese eine Zeile.
begin;

update public.retrieval_paths
   set method = 'html',
       url = 'https://www.berlin.de/presse/',
       parser = 'berlin-senatsquellen-kette-v1',
       updated_at = now()
 where id = 'rp-be-landesregierung'
   and method = 'rss'
   and url = 'https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1';

do $$
declare ist int;
begin
  select count(*) into ist from public.retrieval_paths
   where id = 'rp-be-landesregierung' and method = 'html' and url = 'https://www.berlin.de/presse/';
  if ist <> 1 then
    raise exception 'NACHBEDINGUNG VERLETZT: Rollback nicht vollstaendig (ist: %)', ist;
  end if;
end $$;

commit;
