-- helmut_job_metrics: Fehlertexte einmal einordnen statt je Zeile (02.01.2027).
-- NICHT ANGEWENDET. Anwendung auf Production nur nach gesonderter Freigabe.
--
-- Befund (Production, nur gelesen): teuerste Abfrage, 2.860 Aufrufe in 12 Tagen zu je 409 ms.
-- Sie ordnet rund 12.600 fehlgeschlagene Zeilen einzeln ein und prüft dazu alle 48.000 Zeilen auf das
-- Titelmerkmal. Es gibt nur rund 160 verschiedene Fehlertexte. PostgreSQL kann die
-- Einordnungsfunktion wegen ihres festen search_path nicht in die Abfrage einbetten.
--
-- Dieselben 20 Spalten und Werte. Kein Index, keine Daten-, Rechte- oder Tabellenänderung.
-- Rückweg: rollback_20270102150000_job_metrics_fehltexte.sql
begin;
set local lock_timeout = '2s';

create or replace function public.helmut_job_metrics(p_seit_minuten integer default 1440)
returns table(
  wartend                bigint,
  laufend                bigint,
  erledigt_im_zeitraum   bigint,
  fehlgeschlagen_gesamt  bigint,
  endgueltig_fehler      bigint,
  wiederholungen         bigint,
  aktive_leases          bigint,
  aeltester_faelliger_s  numeric,
  durchsatz_pro_stunde   numeric,
  mittlere_dauer_s       numeric,
  nach_typ               jsonb,
  nach_status            jsonb,
  ueberfaellige_mandate  bigint,
  max_mandatsalter_s     numeric,
  -- ── WARTEZEIT-Sicht (2026-08-12), unveraendert ────────────────────────────
  aeltester_offener_s             numeric,
  max_mandatswartezeit_s          numeric,
  ueberfaellige_mandate_wartezeit bigint,
  -- ── Abschlussarten (F3, 2026-12-02), unveraendert ─────────────────────────
  gewollt_geschlossen    bigint,
  abseits_geschlossen    bigint,
  -- ── Nur-Titel (Radar-only, keine offene Arbeit) ───────────────────────────
  nur_titel              bigint
)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with fenster as (
    select greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute' as dauer
  ), fehltexte as materialized (
    -- Jeder verschiedene Fehlertext wird einmal eingeordnet, nicht jede Zeile.
    select t.fehltext, public.helmut_abschluss_klasse(t.fehltext) as klasse
    from (select distinct coalesce(last_error, '') as fehltext
      from public.helmut_jobs where status = 'fehlgeschlagen') t
  ), je_typ_status as materialized (
    select j.job_type, j.status, count(*) as anzahl,
      count(*) filter (where j.status = 'wartend' and not n.nur_titel) as wartend,
      count(*) filter (where j.status = 'erledigt' and j.finished_at >= now() - f.dauer) as erledigt,
      coalesce(sum(greatest(j.attempts - 1, 0)), 0) as wiederholt,
      count(*) filter (where j.status = 'laeuft' and j.lease_expires_at > now()) as leases,
      min(j.due_at) filter (where j.status = 'wartend' and j.due_at <= now() and not n.nur_titel) as erste_faelligkeit,
      sum(extract(epoch from (j.finished_at - j.first_claimed_at)))
        filter (where j.status = 'erledigt') as laufzeit,
      count(*) filter (where j.status = 'erledigt' and j.finished_at is not null and j.first_claimed_at is not null) as laufzeiten,
      min(j.first_due_at) filter (where j.tenant_id is not null and j.status in ('wartend', 'laeuft')
        and not n.nur_titel) as erste_mandatsfrist,
      min(greatest(j.created_at, j.first_due_at))
        filter (where j.status in ('wartend', 'laeuft') and not n.nur_titel) as erster_offener,
      min(greatest(j.created_at, j.first_due_at))
        filter (where j.tenant_id is not null and j.status in ('wartend', 'laeuft') and not n.nur_titel) as erster_offener_mandat,
      count(*) filter (where j.status = 'fehlgeschlagen' and j.attempts >= j.max_attempts and a.klasse = 'fehler') as fehler,
      count(*) filter (where a.klasse = 'gewollt') as gewollt,
      count(*) filter (where a.klasse = 'abseits') as abseits
    from public.helmut_jobs j
    cross join fenster f
    -- Nur offene Aufträge fragen nach dem Titelmerkmal.
    cross join lateral (select j.status in ('wartend', 'laeuft')
      and coalesce(j.last_error, '') ~* '^(zurueckgestellt:\s*)?titel-only(:|$)' as nur_titel) n
    left join fehltexte a on j.status = 'fehlgeschlagen' and a.fehltext = coalesce(j.last_error, '')
    group by j.job_type, j.status
  ), je_ueberfaelliges_mandat as (
    -- Nur alte offene Aufträge gruppieren. Der alte COUNT(DISTINCT) ließ den
    -- Plan über den Gesamtbestand nach tenant_id sortieren.
    select tenant_id, bool_or(greatest(created_at, first_due_at) <= now() - interval '24 hours') as lange_wartend
    from public.helmut_jobs
    where tenant_id is not null and status in ('wartend', 'laeuft')
      and first_due_at <= now() - interval '24 hours'
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'
    group by tenant_id
  ), mandatszahlen as (
    select count(*) as ueberfaellig, count(*) filter (where lange_wartend) as lange_wartend
    from je_ueberfaelliges_mandat
  )
  select
    coalesce(sum(g.wartend), 0)::bigint,
    coalesce(sum(g.anzahl) filter (where g.status = 'laeuft'), 0)::bigint,
    coalesce(sum(g.erledigt), 0)::bigint,
    coalesce(sum(g.anzahl) filter (where g.status = 'fehlgeschlagen'), 0)::bigint,
    coalesce(sum(g.fehler), 0)::bigint,
    coalesce(sum(g.wiederholt), 0)::bigint,
    coalesce(sum(g.leases), 0)::bigint,
    coalesce(extract(epoch from (now() - min(g.erste_faelligkeit))), 0),
    round(nullif(sum(g.erledigt), 0)
      / greatest(extract(epoch from (select dauer from fenster)) / 3600.0, 0.0001), 2),
    round(sum(g.laufzeit) / nullif(sum(g.laufzeiten), 0), 3),
    (select coalesce(jsonb_object_agg(job_type, n), '{}'::jsonb)
      from (select job_type, sum(anzahl) as n from je_typ_status group by job_type) t),
    (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, sum(anzahl) as n from je_typ_status group by status) t),
    (select ueberfaellig from mandatszahlen),
    coalesce(extract(epoch from (now() - min(g.erste_mandatsfrist))), 0),
    greatest(extract(epoch from (now() - min(g.erster_offener))), 0),
    greatest(extract(epoch from (now() - min(g.erster_offener_mandat))), 0),
    (select lange_wartend from mandatszahlen),
    coalesce(sum(g.gewollt), 0)::bigint,
    coalesce(sum(g.abseits), 0)::bigint,
    coalesce(sum(g.anzahl - g.wartend) filter (where g.status = 'wartend'), 0)::bigint
  from je_typ_status g
$$;

comment on function public.helmut_job_metrics(integer) is
  'Aktuelle Queue-Kennzahlen aus einem SQL-Snapshot. Kleine Gruppen je Typ/Status; überfällige Mandate separat aus offenen Aufträgen.';
revoke all on function public.helmut_job_metrics(integer) from public, anon, authenticated;
grant execute on function public.helmut_job_metrics(integer) to service_role;

commit;
