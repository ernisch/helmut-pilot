-- Quellenabbau Schritt H: Die alten, ausgeschalteten Google-Wege verschwinden aus der Datenbank.
-- Gespeicherte Dokumente, Fundstellen, Nachweise, Herausgeber und Pakete bleiben.
-- Ohne jeden Google-Weg (leere oder neu aufgebaute Datenbank) passiert nichts. Gibt es Google-Wege, müssen alle Zahlen
-- exakt stimmen (Production, lesend gezählt am 02.01.2027). Jede Abweichung bricht ab, dann ist nichts geändert.
-- Die betroffenen Zeilen liegen danach in public.google_wege_archiv (Rückweg: rollback_20270102041700_google_wege_entfernen.sql).
-- Anwenden nur mit Freigabe, nach frischer Sicherung, 08:00 bis 18:00 UTC zwischen Minute 22 und 40, nie während der Morgenkette.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = public;

do $migration$
declare n bigint; kinder text; z record; v record; geloescht bigint; zuordnungen bigint;
begin
  if to_regclass('public.retrieval_paths') is null then return; end if; -- eigene Abfrage: die nächste braucht die Tabelle
  if not exists (select 1 from public.retrieval_paths r where r.method = 'googlenews_search' or r.publisher_id = 'aggregator-google-news' or concat_ws(' ', r.url, r.query) ilike '%news.google.%') then
    raise notice 'google-loeschen: keine Google-Wege, nichts zu tun';
    return;
  end if;

  create temporary table erwartet (tabelle text primary key, anzahl bigint not null) on commit drop;
  insert into erwartet values
    ('retrieval_paths', 165),
    ('package_paths', 195),
    ('path_expected_levels', 10),
    ('path_expected_geographies', 10),
    ('path_expected_topics', 0),
    ('path_expected_entities', 0),
    ('quellenrechte_sperre_20261230', 146);

  create temporary table liste (id text primary key) on commit drop;
  insert into liste (id) values
    ('rp-ausschuss-arbeit-soziales'), ('rp-bb-ausschuesse'), ('rp-bb-landesfraktionen'), ('rp-be-landesparlament'),
    ('rp-bb-landesregierung'), ('rp-bb-ministerien'), ('rp-bb-regionale-leitmedien-lr'), ('rp-bb-regionale_leitmedien'),
    ('rp-be-landesfraktionen'), ('rp-be-person_pilot'), ('rp-be-staatskanzlei'), ('rp-bundle-ausschuss-arbeit-soziales'),
    ('rp-bundle-ausschuss-arbeitsmarkt'), ('rp-bundle-ausschuss-arbeitszeit'), ('rp-bundle-ausschuss-armut'), ('rp-bundle-ausschuss-ausbildung'),
    ('rp-bundle-ausschuss-ausschuss-anhoerung'), ('rp-bundle-ausschuss-bmas-vorhaben'), ('rp-bundle-ausschuss-buergergeld'), ('rp-bundle-ausschuss-bundesregierung-vorhaben'),
    ('rp-bundle-ausschuss-gewerkschaften'), ('rp-bundle-ausschuss-grundsicherung'), ('rp-bundle-ausschuss-haushalt-soziales'), ('rp-bundle-ausschuss-inklusion'),
    ('rp-bundle-ausschuss-lohnentwicklung'), ('rp-bundle-ausschuss-migration-arbeit'), ('rp-bundle-ausschuss-mindestlohn'), ('rp-bundle-ausschuss-opposition-linie'),
    ('rp-bundle-ausschuss-ost-west-lohn'), ('rp-bundle-ausschuss-pflege'), ('rp-bundle-ausschuss-rente'), ('rp-bundle-ausschuss-sozialstaat'),
    ('rp-bundle-ausschuss-sozialversicherung'), ('rp-bundle-ausschuss-tarifbindung'), ('rp-bundle-ausschuss-tariftreue'), ('rp-bundle-ausschuss-wohnungslosigkeit'),
    ('rp-committee-auswaertiges'), ('rp-committee-bau-wohnen'), ('rp-committee-bildung'), ('rp-committee-digitales'),
    ('rp-committee-entwicklung'), ('rp-committee-europa'), ('rp-committee-familie'), ('rp-committee-finanzen'),
    ('rp-committee-gesundheit'), ('rp-committee-haushalt'), ('rp-committee-inneres'), ('rp-committee-klima-umwelt'),
    ('rp-committee-kultur-medien'), ('rp-committee-landwirtschaft'), ('rp-committee-menschenrechte'), ('rp-committee-petitionen'),
    ('rp-committee-recht'), ('rp-committee-sport'), ('rp-committee-tourismus'), ('rp-committee-verkehr'),
    ('rp-committee-verteidigung'), ('rp-committee-wahlpruefung'), ('rp-committee-wirtschaft'), ('rp-dgb'),
    ('rp-die-linke'), ('rp-fraction-afd'), ('rp-fraction-bsw'), ('rp-fraction-cdu-csu'),
    ('rp-fraction-fdp'), ('rp-fraction-gruene'), ('rp-fraction-linke'), ('rp-fraction-spd'),
    ('rp-fraction-ssw'), ('rp-general-bundeskabinett'), ('rp-general-bundesregierung-vorhaben'), ('rp-general-bundestag-plenum'),
    ('rp-general-hib'), ('rp-general-koalition'), ('rp-institution-bmas-forschungsberichte'), ('rp-institution-boeckler'),
    ('rp-institution-bundesagentur-statistik'), ('rp-institution-bundesrechnungshof-soziales'), ('rp-institution-deutscher-verein'), ('rp-institution-eurofound-deutschland'),
    ('rp-institution-ilo-deutschland'), ('rp-institution-minijob-zentrale'), ('rp-institution-oecd-arbeit'), ('rp-institution-wsi'),
    ('rp-institution-zoll-finanzkontrolle'), ('rp-nds-landesregierung'), ('rp-nds-landtag'), ('rp-news-arbeitsagentur'),
    ('rp-news-ard'), ('rp-news-bda'), ('rp-news-bdi'), ('rp-news-braunschweiger-zeitung'),
    ('rp-news-bundesgesundheitsministerium-pflege'), ('rp-news-bundesrat-soziales'), ('rp-news-caritas'), ('rp-news-cducsu-fraktion-arbeit'),
    ('rp-news-destatis-soziales'), ('rp-news-deutsche-rentenversicherung'), ('rp-news-diakonie'), ('rp-news-faz'),
    ('rp-news-handelsblatt'), ('rp-news-haz'), ('rp-news-iab'), ('rp-news-ig-metall'),
    ('rp-news-ndr'), ('rp-news-ntv'), ('rp-news-paritaet'), ('rp-news-politico'),
    ('rp-news-regionalheute'), ('rp-news-rnd'), ('rp-news-salzgitter-zeitung'), ('rp-news-sozialverband-deutschland'),
    ('rp-news-sozialverband-vdk'), ('rp-news-spd-fraktion-arbeit'), ('rp-news-spiegel'), ('rp-news-sueddeutsche'),
    ('rp-news-table-media'), ('rp-news-tagesspiegel'), ('rp-news-taz'), ('rp-news-verdi'),
    ('rp-news-welt'), ('rp-news-wirtschaftswoche'), ('rp-news-zdfheute'), ('rp-news-zdh'),
    ('rp-news-zeit'), ('rp-partei-afd-originalsuche'), ('rp-partei-bsw-originalsuche'), ('rp-partei-cdu-originalsuche'),
    ('rp-partei-csu-originalsuche'), ('rp-partei-fdp-originalsuche'), ('rp-partei-freie-waehler-originalsuche'), ('rp-partei-gruene-originalsuche'),
    ('rp-partei-linke-originalsuche'), ('rp-partei-spd-originalsuche'), ('rp-partei-ssw-originalsuche'), ('rp-process-anhoerung-sozialausschuss'),
    ('rp-process-bundeskabinett-sozialpolitik'), ('rp-process-bundesrat-sozialpolitik'), ('rp-process-bundestag-tagesordnung-soziales'), ('rp-process-eckpunkte-arbeit-soziales'),
    ('rp-process-gesetzentwurf-arbeit-soziales'), ('rp-process-hib-arbeit-soziales'), ('rp-radar-arbeitsmarkt'), ('rp-radar-arbeitszeit'),
    ('rp-radar-armut'), ('rp-radar-ausschuss-arbeit-soziales'), ('rp-radar-bmas-vorhaben'), ('rp-radar-buergergeld'),
    ('rp-radar-mindestlohn'), ('rp-radar-pflege'), ('rp-radar-rente'), ('rp-radar-tariftreue'),
    ('rp-region-braunschweig-arbeit-soziales'), ('rp-region-niedersachsen-arbeit-soziales'), ('rp-region-salzgitter-arbeit-soziales'), ('rp-region-wolfenbuttel-arbeit-soziales'),
    ('rp-signal-arbeitslosigkeit'), ('rp-signal-armutsbericht'), ('rp-signal-lohnentwicklung'), ('rp-signal-medienkritik-buergergeld'),
    ('rp-signal-mindestlohnkommission'), ('rp-signal-pflegekrise'), ('rp-signal-rentenstreit'), ('rp-signal-sozialhaushalt'),
    ('rp-signal-tarifflucht');
  if (select md5(string_agg(id, ',' order by id collate "C")) from liste) <> '46cfc0f3ad29cb3ce4dcf83f05b4d5fa'
    then raise exception 'google-loeschen: Liste weicht ab'; end if;

  -- Ab hier ändert niemand mehr Wege, Zuordnungen oder Aufträge, bis alles fertig ist.
  lock table public.retrieval_paths, public.package_paths, public.path_expected_levels, public.path_expected_geographies,
    public.path_expected_topics, public.path_expected_entities, public.quellenrechte_sperre_20261230, public.helmut_jobs in share row exclusive mode;

  create temporary table vorher on commit drop as
  select (select count(*) from public.retrieval_paths) as wege, (select count(*) from public.package_paths) as zuordnungen,
    (select count(*) from public.publishers) as herausgeber, (select count(*) from public.source_packages) as pakete,
    (select count(*) from public.raw_documents) as dokumente, (select count(*) from public.document_findings) as fundstellen,
    (select md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.retrieval_paths r where r.id not in (select id from liste)) as uebrige_wege;

  if to_regclass('public.google_wege_archiv') is not null then raise exception 'google-loeschen: Archiv besteht schon, schon ausgeführt?'; end if;
  select count(*) into n from public.retrieval_paths r join liste l on l.id = r.id where r.status <> 'paused' or r.activation_mode <> 'manual';
  if n > 0 then raise exception 'google-loeschen: % Wege sind nicht ausgeschaltet', n; end if;
  select count(*) into n from public.retrieval_paths r join liste l on l.id = r.id
    where r.method <> 'googlenews_search' or r.url is null or r.url not like 'https://news.google.com/%';
  if n > 0 then raise exception 'google-loeschen: % Wege der Liste sind kein Google-Weg mehr', n; end if;
  select count(*) into n from public.retrieval_paths r where (r.method = 'googlenews_search' or r.publisher_id = 'aggregator-google-news' or concat_ws(' ', r.url, r.query) ilike '%news.google.%') and r.id not in (select id from liste);
  if n > 0 then raise exception 'google-loeschen: % Google-Wege stehen nicht in der Liste', n; end if;
  select count(*) into n from public.helmut_jobs j where j.status in ('wartend', 'laeuft') and (j.payload->'quelle'->>'retrievalPathId' in (select id from liste) or 'rp-' || (j.payload->'quelle'->>'id') in (select id from liste)
      or (j.payload->'quelle')::text ilike '%news.google.%');
  if n > 0 then raise exception 'google-loeschen: % offene Aufträge', n; end if;
  -- Hängt inzwischen eine weitere Tabelle an den Wegen, würde sie still mitgelöscht.
  select string_agg(conrelid::regclass::text, ',' order by conrelid::regclass::text collate "C") into kinder
    from pg_constraint where contype = 'f' and confrelid = 'public.retrieval_paths'::regclass;
  if kinder is distinct from 'package_paths,path_expected_entities,path_expected_geographies,path_expected_levels,path_expected_topics,quellenrechte_sperre_20261230'
    then raise exception 'google-loeschen: unerwartete Verweise auf Abrufwege: %', kinder; end if;

  -- Sicherung der betroffenen Zeilen, ohne Fremdschlüssel, damit nichts sie mitlöscht.
  create table public.google_wege_archiv (
    tabelle text not null, zeile jsonb not null, archiviert_am timestamptz not null default now(), primary key (tabelle, zeile));
  alter table public.google_wege_archiv enable row level security;
  alter table public.google_wege_archiv force row level security;
  revoke all on public.google_wege_archiv from public, anon, authenticated, service_role;
  insert into public.google_wege_archiv (tabelle, zeile)
    select 'retrieval_paths', to_jsonb(t) from public.retrieval_paths t join liste l on l.id = t.id
    union all select 'package_paths', to_jsonb(t) from public.package_paths t join liste l on l.id = t.retrieval_path_id
    union all select 'path_expected_levels', to_jsonb(t) from public.path_expected_levels t join liste l on l.id = t.retrieval_path_id
    union all select 'path_expected_geographies', to_jsonb(t) from public.path_expected_geographies t join liste l on l.id = t.retrieval_path_id
    union all select 'path_expected_topics', to_jsonb(t) from public.path_expected_topics t join liste l on l.id = t.retrieval_path_id
    union all select 'path_expected_entities', to_jsonb(t) from public.path_expected_entities t join liste l on l.id = t.retrieval_path_id
    union all select 'quellenrechte_sperre_20261230', to_jsonb(t) from public.quellenrechte_sperre_20261230 t join liste l on l.id = t.path_id;

  for z in select e.tabelle, e.anzahl as soll, count(a.zeile) as ist from erwartet e
      left join public.google_wege_archiv a on a.tabelle = e.tabelle group by 1, 2 order by 1 loop
    if z.soll <> z.ist then raise exception 'google-loeschen: % hat % statt % Zeilen', z.tabelle, z.ist, z.soll; end if;
  end loop;

  delete from public.retrieval_paths r using liste l where l.id = r.id;

  select * into v from vorher;
  select anzahl into geloescht from erwartet where tabelle = 'retrieval_paths';
  select anzahl into zuordnungen from erwartet where tabelle = 'package_paths';
  if (select count(*) from public.retrieval_paths) <> v.wege - geloescht
    or (select count(*) from public.package_paths) <> v.zuordnungen - zuordnungen
    or (select count(*) from public.publishers) <> v.herausgeber or (select count(*) from public.source_packages) <> v.pakete
    or (select count(*) from public.raw_documents) < v.dokumente or (select count(*) from public.document_findings) < v.fundstellen
    or (select md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.retrieval_paths r) <> v.uebrige_wege
    or exists (select 1 from public.retrieval_paths r where (r.method = 'googlenews_search' or r.publisher_id = 'aggregator-google-news' or concat_ws(' ', r.url, r.query) ilike '%news.google.%'))
    or exists (select 1 from public.package_paths p join liste l on l.id = p.retrieval_path_id)
    then raise exception 'google-loeschen: Ergebnis weicht ab'; end if;
end $migration$;
commit;
