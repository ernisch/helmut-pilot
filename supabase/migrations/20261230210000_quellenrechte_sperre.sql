-- Nur Abrufwege mit belegten Nutzungsrechten bleiben eingeplant. Alle anderen werden pausiert.
-- Grundlage: lib/helmut/quellenrechte.js, docs/betrieb/quellenrechte-20261230.md.
-- Die öffentliche Personensuche bleibt bestehen und wechselt zu GDELT.
-- Vorwerte stehen in quellenrechte_sperre_20261230, der Rückweg stellt sie exakt wieder her.
begin;

-- Ein Personenweg nennt einen Namen. Wird er mit seinem Mandat gelöscht, verschwindet auch der Vorwert.
create table public.quellenrechte_sperre_20261230 (
  path_id text primary key references public.retrieval_paths(id) on delete cascade,
  vorher jsonb not null
);
alter table public.quellenrechte_sperre_20261230 enable row level security;
revoke all on public.quellenrechte_sperre_20261230 from public, anon, authenticated;

-- Kennung und Anbieter müssen beide passen. scripts/quellenrechte-wege-test.js prüft jede Zeile gegen den echten Abrufweg.
create temporary table quellenrechte_frei (path_id text primary key, host text not null) on commit drop;
insert into quellenrechte_frei (path_id, host) values
  ('rp-bmg-meldungen-rss', 'bundesgesundheitsministerium.de'),
  ('rp-bundespuls-vorgaenge-rss', 'bundespuls.de'),
  ('rp-bundesregierung', 'bundesregierung.de'),
  ('rp-bundestag-abstimmungslisten', 'bundestag.de'),
  ('rp-dip', 'search.dip.bundestag.de'),
  ('rp-eurlex-amtsblatt-l-rss', 'eur-lex.europa.eu'),
  ('rp-fach-destatis-aktuell-rss', 'destatis.de'),
  ('rp-fach-dji-rss', 'dji.de'),
  ('rp-fach-g-ba-rss', 'g-ba.de'),
  ('rp-fach-irights-rss', 'irights.info'),
  ('rp-fach-rki-johm-14611', 'edoc.rki.de'),
  ('rp-fach-uba-rss', 'umweltbundesamt.de'),
  ('rp-fach-wirtschaftsdienst-rss', 'reference-global.com'),
  ('rp-rbb24-politik', 'rbb24.de');

insert into public.publishers (id, name, canonical_domain, publisher_type, evidence_role, trust, lifecycle_status)
values ('aggregator-gdelt', 'GDELT Project (Überschriftenliste)', 'gdeltproject.org', 'aggregator', 'aggregator', 'unbekannt', 'active')
on conflict (id) do nothing;

insert into public.quellenrechte_sperre_20261230 (path_id, vorher)
select r.id, jsonb_build_object('status', r.status, 'activation_mode', r.activation_mode, 'publisher_id', r.publisher_id,
  'method', r.method, 'url', r.url, 'query', r.query, 'parser', r.parser)
from public.retrieval_paths r
where r.status not in ('paused', 'archived')
  and not exists (select 1 from quellenrechte_frei f where f.path_id = r.id
    and f.host = regexp_replace(substring(lower(r.url) from '^https?://([^/:?#]+)'), '^www\.', ''));

-- Personensuche: gleicher Name, neue Suchadresse. Erlaubt ist genau ein Name in Anführungszeichen (%22),
-- auch mit Umlaut an erster Stelle. Ein angehängtes Zeitfenster (when:7d) entfällt, GDELT hat ein eigenes.
update public.retrieval_paths r
set publisher_id = 'aggregator-gdelt', method = 'rss', parser = 'rss-regex',
    url = 'https://data.gdeltproject.org/gdeltv3/gal/?q=' || n.name
from (
  select p.id, substring(p.url from '^https://news\.google\.com/rss/search\?(?:[^#]*&)?q=(%22(?:[^&#%]|%(?:[013-9A-Fa-f][0-9A-Fa-f]|2[013-9A-Fa-f]))+%22)(?:(?:%20|\+)when(?:%3[Aa]|:)[0-9]+d)?(?:&|$)') as name
  from public.quellenrechte_sperre_20261230 s join public.retrieval_paths p on p.id = s.path_id
  where p.id ~ '^rp-.+-news$'
) n
where n.id = r.id and n.name is not null;

update public.retrieval_paths r
set status = 'paused', activation_mode = 'manual'
from public.quellenrechte_sperre_20261230 s
where s.path_id = r.id and r.publisher_id <> 'aggregator-gdelt';

do $$
begin
  if exists (select 1 from public.quellenrechte_sperre_20261230 s join public.retrieval_paths r on r.id = s.path_id
      where s.path_id ~ '^rp-.+-news$' and r.publisher_id <> 'aggregator-gdelt') then
    raise exception 'personensuche-nicht-umgestellt';
  end if;
  if exists (select 1 from public.retrieval_paths where publisher_id = 'aggregator-gdelt'
      and (url is null or url !~ '^https://data\.gdeltproject\.org/gdeltv3/gal/\?q=%22.+%22$')) then
    raise exception 'personensuche-adresse-ungueltig';
  end if;
  if exists (select 1 from public.retrieval_paths r where r.status not in ('paused', 'archived')
      and r.publisher_id <> 'aggregator-gdelt' and not exists (select 1 from quellenrechte_frei f where f.path_id = r.id)) then
    raise exception 'quellenrechte-sperre-unvollstaendig';
  end if;
end $$;

commit;
