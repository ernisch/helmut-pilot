-- Rückweg zu 20270102041700_google_wege_entfernen.sql: spielt die gelöschten Zeilen genau so zurück, wie sie waren.
-- Die Wege bleiben ausgeschaltet. Danach entfällt das Archiv. Ohne Archiv (Vorwärtslauf ohne Google-Wege) bricht er ab
-- und ändert nichts. Nur mit Freigabe.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = public;
lock table public.retrieval_paths, public.package_paths, public.path_expected_levels, public.path_expected_geographies,
  public.path_expected_topics, public.path_expected_entities, public.quellenrechte_sperre_20261230 in share row exclusive mode;
do $vorher$
begin
  if to_regclass('public.google_wege_archiv') is null then raise exception 'google-rueckweg: kein Archiv'; end if;
  if not exists (select 1 from public.google_wege_archiv) then raise exception 'google-rueckweg: Archiv ist leer'; end if;
  if exists (select 1 from public.retrieval_paths r join public.google_wege_archiv a on a.tabelle = 'retrieval_paths' and a.zeile->>'id' = r.id)
    then raise exception 'google-rueckweg: Wege bestehen schon'; end if;
end $vorher$;
insert into public.retrieval_paths select (jsonb_populate_record(null::public.retrieval_paths, a.zeile)).* from public.google_wege_archiv a where a.tabelle = 'retrieval_paths';
insert into public.package_paths select (jsonb_populate_record(null::public.package_paths, a.zeile)).* from public.google_wege_archiv a where a.tabelle = 'package_paths';
insert into public.path_expected_levels select (jsonb_populate_record(null::public.path_expected_levels, a.zeile)).* from public.google_wege_archiv a where a.tabelle = 'path_expected_levels';
insert into public.path_expected_geographies select (jsonb_populate_record(null::public.path_expected_geographies, a.zeile)).* from public.google_wege_archiv a where a.tabelle = 'path_expected_geographies';
insert into public.path_expected_topics select (jsonb_populate_record(null::public.path_expected_topics, a.zeile)).* from public.google_wege_archiv a where a.tabelle = 'path_expected_topics';
insert into public.path_expected_entities select (jsonb_populate_record(null::public.path_expected_entities, a.zeile)).* from public.google_wege_archiv a where a.tabelle = 'path_expected_entities';
insert into public.quellenrechte_sperre_20261230 select (jsonb_populate_record(null::public.quellenrechte_sperre_20261230, a.zeile)).* from public.google_wege_archiv a where a.tabelle = 'quellenrechte_sperre_20261230';
do $danach$
declare n bigint;
begin
  select count(*) into n from public.google_wege_archiv a where not (
    a.tabelle = 'retrieval_paths' and exists (select 1 from public.retrieval_paths t where to_jsonb(t) = a.zeile)
    or
    a.tabelle = 'package_paths' and exists (select 1 from public.package_paths t where to_jsonb(t) = a.zeile)
    or
    a.tabelle = 'path_expected_levels' and exists (select 1 from public.path_expected_levels t where to_jsonb(t) = a.zeile)
    or
    a.tabelle = 'path_expected_geographies' and exists (select 1 from public.path_expected_geographies t where to_jsonb(t) = a.zeile)
    or
    a.tabelle = 'path_expected_topics' and exists (select 1 from public.path_expected_topics t where to_jsonb(t) = a.zeile)
    or
    a.tabelle = 'path_expected_entities' and exists (select 1 from public.path_expected_entities t where to_jsonb(t) = a.zeile)
    or
    a.tabelle = 'quellenrechte_sperre_20261230' and exists (select 1 from public.quellenrechte_sperre_20261230 t where to_jsonb(t) = a.zeile));
  if n > 0 then raise exception 'google-rueckweg: % Zeilen weichen ab', n; end if;
end $danach$;
-- Erst wenn alles zurück ist, entfällt das Archiv. Danach lässt sich die Migration wieder ausführen.
drop table public.google_wege_archiv;
commit;
