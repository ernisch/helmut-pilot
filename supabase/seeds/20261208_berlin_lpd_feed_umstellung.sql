-- Helmut — Berlin Paket B · Production-Umstellung rp-be-landesregierung auf den amtlichen LPD-Feed
-- FREIGABEPFLICHTIG: mutiert Production-Daten. NICHT ausgefuehrt. Einzeln ausfuehren.
-- Rollback: 20261208_berlin_lpd_feed_umstellung_rollback.sql
--
-- Belegter Production-Ist (lesend, 08.12.2026): rp-be-landesregierung = method html,
-- url https://www.berlin.de/presse/, parser berlin-senatsquellen-kette-v1, status healthy,
-- activation_mode auto, max_items 16, last_success_at NULL (Weg war nie erfolgreich).
-- rp-be-staatskanzlei (googlenews_search, needs_review/manual) bleibt UNBERUEHRT.
-- Es aendert sich NUR Methode, Adresse und Parser-Metadatum EINER Zeile; Status und Modus bleiben.
-- Die Klassenzuordnung (covers) liegt nicht in der Datenbank, sondern im Seed-Code.

begin;

do $$
declare ist record;
begin
  select method, url, status, activation_mode into ist from public.retrieval_paths where id = 'rp-be-landesregierung';
  if not found then
    raise exception 'VORBEDINGUNG VERLETZT: rp-be-landesregierung fehlt';
  end if;
  if ist.method <> 'html' or ist.url <> 'https://www.berlin.de/presse/' then
    raise exception 'VORBEDINGUNG VERLETZT: unerwarteter Ist-Stand (method %, url %)', ist.method, ist.url;
  end if;
  if ist.status <> 'healthy' or ist.activation_mode <> 'auto' then
    raise exception 'VORBEDINGUNG VERLETZT: Weg ist nicht healthy/auto (ist: %/%)', ist.status, ist.activation_mode;
  end if;
end $$;

update public.retrieval_paths
   set method = 'rss',
       url = 'https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1',
       parser = 'berlin-lpd-feed-v1',
       updated_at = now()
 where id = 'rp-be-landesregierung'
   and method = 'html'
   and url = 'https://www.berlin.de/presse/';

do $$
declare ist int;
begin
  select count(*) into ist from public.retrieval_paths
   where id = 'rp-be-landesregierung' and method = 'rss'
     and url = 'https://www.berlin.de/presse/pressemitteilungen/index/feed?page=1'
     and status = 'healthy' and activation_mode = 'auto';
  if ist <> 1 then
    raise exception 'NACHBEDINGUNG VERLETZT: Umstellung nicht vollstaendig (ist: %)', ist;
  end if;
end $$;

commit;
