-- Nimmt drei amtliche Quellen auf: EU-Kommission, Vertretung in Deutschland; Bundesgesetzblatt Teil I (nur Titel und Link);
-- Pressemitteilungen des Amtes für Statistik Berlin-Brandenburg.
-- Grundlage: lib/helmut/quellen-amtlich.js, docs/betrieb/quellenrechte-20261230.md. Anwendung nur mit Freigabe des Betreibers.
-- Wiederholbar: Eigene, unveränderte Zeilen bleiben, fehlende kommen dazu. Ein Weg oder Herausgeber mit anderen Werten bricht alles ab.
-- Ein leerer Katalog bleibt leer. Fehlt nur bund-basis, bricht der Fremdschlüssel alles ab.
-- Pakete legt diese Migration nicht an und schaltet keine ein. Gibt es regional-berlin oder regional-brandenburg noch nicht,
-- bleibt der Weg des Amtes für Statistik ohne Paket und wird nicht abgerufen. Nach dem Anlegen dieses SQL noch einmal ausführen.
-- Das Bundesgesetzblatt kommt ausgeschaltet dazu (paused/manual), weil die geschäftliche Nutzung nicht ausdrücklich erlaubt ist.
-- Einschalten ist eine eigene Entscheidung des Betreibers. Hat er es getan, lässt eine Wiederholung dieses SQL den Weg eingeschaltet.
begin;

create temporary table amtliche_wege (id text, publisher_id text, legacy_source_id text, name text, method text, url text, parser text, max_items integer,
  status text, activation_mode text)
  on commit drop;
insert into amtliche_wege values
  ('rp-amt-eu-vertretung-rss', 'publisher-germany.representation.ec.europa.eu', 'amt-eu-vertretung-rss',
    'Europäische Kommission, Vertretung in Deutschland', 'rss', 'https://germany.representation.ec.europa.eu/node/2/rss_de', 'rss-regex', 10, 'needs_review', 'auto'),
  ('rp-amt-bgbl-1-rss', 'publisher-recht.bund.de', 'amt-bgbl-1-rss',
    'Bundesgesetzblatt Teil I', 'rss', 'https://www.recht.bund.de/rss/feeds/rss_bgbl-1.xml', 'rss-regex', 20, 'paused', 'manual'),
  ('rp-amt-statistik-bbb-presse', 'publisher-statistik-berlin-brandenburg.de', 'amt-statistik-bbb-presse',
    'Amt für Statistik Berlin-Brandenburg', 'html', 'https://www.statistik-berlin-brandenburg.de/presse/', 'html-scrape', 10, 'needs_review', 'auto');

create temporary table amtliche_herausgeber (id text, name text, canonical_domain text, publisher_type text, evidence_role text, trust text)
  on commit drop;
insert into amtliche_herausgeber values
  ('publisher-germany.representation.ec.europa.eu', 'Europäische Kommission, Vertretung in Deutschland', 'germany.representation.ec.europa.eu', 'authority', 'official_primary', 'hoch'),
  ('publisher-recht.bund.de', 'Bundesgesetzblatt', 'recht.bund.de', 'authority', 'official_primary', 'hoch'),
  ('publisher-statistik-berlin-brandenburg.de', 'Amt für Statistik Berlin-Brandenburg', 'statistik-berlin-brandenburg.de', 'statistical_office', 'data_source', 'hoch');

do $$
begin
  if exists (
    select 1 from public.retrieval_paths r join amtliche_wege w on w.id = r.id
    where (r.publisher_id, r.legacy_source_id, r.name, r.method, r.url, r.parser, r.max_items, r.priority, r.is_critical)
      is distinct from (w.publisher_id, w.legacy_source_id, w.name, w.method, w.url, w.parser, w.max_items, 80, false)
      or r.activation_mode is distinct from w.activation_mode and not (w.id = 'rp-amt-bgbl-1-rss' and r.activation_mode is not distinct from 'auto')
  ) or exists (
    select 1 from public.publishers p join amtliche_herausgeber h on h.id = p.id or h.canonical_domain = p.canonical_domain
    where (p.id, p.name, p.canonical_domain, p.publisher_type, p.evidence_role)
      is distinct from (h.id, h.name, h.canonical_domain, h.publisher_type, h.evidence_role)
  ) then
    raise exception 'amtliche-quellen-abweichend: Ein gleichnamiger Weg oder Herausgeber hat andere Werte.';
  end if;
end $$;

insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, trust, lifecycle_status)
select h.id, h.name, h.canonical_domain, h.publisher_type, h.evidence_role, h.trust, 'active' from amtliche_herausgeber h
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.retrieval_paths (id, publisher_id, legacy_source_id, name, method, url, parser, priority, status, activation_mode, is_critical, max_items)
select w.id, w.publisher_id, w.legacy_source_id, w.name, w.method, w.url, w.parser, 80, w.status, w.activation_mode, false, w.max_items from amtliche_wege w
where exists (select 1 from public.source_packages)
on conflict (id) do nothing;

insert into public.package_paths (package_id, retrieval_path_id)
select 'pkg-bund-basis', w.id from amtliche_wege w
where w.id in ('rp-amt-eu-vertretung-rss', 'rp-amt-bgbl-1-rss') and exists (select 1 from public.source_packages)
on conflict do nothing;

insert into public.package_paths (package_id, retrieval_path_id)
select p.id, 'rp-amt-statistik-bbb-presse' from public.source_packages p
where p.id in ('pkg-regional-berlin', 'pkg-regional-brandenburg')
on conflict do nothing;

commit;
