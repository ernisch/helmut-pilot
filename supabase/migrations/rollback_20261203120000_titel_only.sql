-- Rollback der Nur-Titel-Kategorie (03.12.2026)
-- Stellt die F3-Fassung (20261202140000_ko_abschlussklassen.sql) wieder her:
-- `wartend` enthaelt wieder alle wartenden Zeilen, die Spalte `nur_titel` und
-- die Klasse `titel` entfallen.
begin;

create or replace function public.helmut_abschluss_klasse(p_text text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when coalesce(btrim(p_text, E' \t\r\n'), '') ~* '^(nicht-mehr-relevant(:|$)|nicht-aufgenommen: warteschlangen-obergrenze(:|$))'
      then 'gewollt'
    when coalesce(btrim(p_text, E' \t\r\n'), '') ~* '^artikel-abseits(:|$)'
      then 'abseits'
    else 'fehler'
  end;
$$;

comment on function public.helmut_abschluss_klasse(text) is
  'Abschlussart eines Warteschlangen-Auftrags aus last_error: gewollt (planmaessig '
  'entfallen), abseits (belegt abgeschlossen, Qualitaetssignal) oder fehler (echt). '
  'Gleiche Regeln wie lib/helmut/quellen-abschluss.js; Musterabgleich und DB-Nachweis '
  'sichern beide Fassungen gegeneinander ab.';

drop function if exists public.helmut_job_metrics(integer);

create function public.helmut_job_metrics(p_seit_minuten integer default 1440)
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
  aeltester_offener_s             numeric,
  max_mandatswartezeit_s          numeric,
  ueberfaellige_mandate_wartezeit bigint,
  gewollt_geschlossen    bigint,
  abseits_geschlossen    bigint
)
language sql
security invoker
set search_path = public, pg_temp
as $$
  with fenster as (select now() - (greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute') as ab),
  basis as (select * from public.helmut_jobs)
  select
    (select count(*) from basis where status = 'wartend'),
    (select count(*) from basis where status = 'laeuft'),
    (select count(*) from basis, fenster where status = 'erledigt' and finished_at >= fenster.ab),
    (select count(*) from basis where status = 'fehlgeschlagen'),
    (select count(*) from basis
      where status = 'fehlgeschlagen' and attempts >= max_attempts
        and public.helmut_abschluss_klasse(last_error) = 'fehler'),
    (select coalesce(sum(greatest(attempts - 1, 0)), 0) from basis),
    (select count(*) from basis where status = 'laeuft' and lease_expires_at > now()),
    (select coalesce(max(extract(epoch from (now() - due_at))), 0)
       from basis where status = 'wartend' and due_at <= now()),
    (select round(count(*)::numeric
                  / greatest(extract(epoch from (now() - fenster.ab)) / 3600.0, 0.0001), 2)
       from basis, fenster where status = 'erledigt' and finished_at >= fenster.ab
       group by fenster.ab),
    (select round(avg(extract(epoch from (finished_at - first_claimed_at)))::numeric, 3)
       from basis where status = 'erledigt' and finished_at is not null and first_claimed_at is not null),
    (select coalesce(jsonb_object_agg(job_type, n), '{}'::jsonb)
       from (select job_type, count(*) as n from basis group by job_type) t),
    (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
       from (select status, count(*) as n from basis group by status) t),
    (select count(distinct tenant_id) from basis
      where tenant_id is not null and status in ('wartend', 'laeuft')
        and first_due_at <= now() - interval '24 hours'),
    (select coalesce(max(extract(epoch from (now() - first_due_at))), 0) from basis
      where tenant_id is not null and status in ('wartend', 'laeuft')),
    (select coalesce(max(greatest(extract(epoch from
              (now() - greatest(created_at, first_due_at))), 0)), 0)
       from basis where status in ('wartend', 'laeuft')),
    (select coalesce(max(greatest(extract(epoch from
              (now() - greatest(created_at, first_due_at))), 0)), 0)
       from basis where tenant_id is not null and status in ('wartend', 'laeuft')),
    (select count(distinct tenant_id) from basis
      where tenant_id is not null and status in ('wartend', 'laeuft')
        and greatest(created_at, first_due_at) <= now() - interval '24 hours'),
    (select count(*) from basis
      where status = 'fehlgeschlagen' and public.helmut_abschluss_klasse(last_error) = 'gewollt'),
    (select count(*) from basis
      where status = 'fehlgeschlagen' and public.helmut_abschluss_klasse(last_error) = 'abseits');
$$;

comment on function public.helmut_job_metrics(integer) is
  'Betriebskennzahlen der Warteschlange (rein lesend, nur Zaehler/Zeitspannen, keine Nutzdaten). '
  'endgueltig_fehler zaehlt seit 2026-12-02 nur ECHTE Fehler (Versuche erschoepft, Klasse '
  '"fehler"); gewollt_geschlossen und abseits_geschlossen weisen die bewusst beendeten bzw. '
  'belegt abgeschlossenen Auftraege getrennt aus. fehlgeschlagen_gesamt bleibt die rohe '
  'Bestandsgroesse ueber alle Status-Zeilen.';

revoke all on function public.helmut_abschluss_klasse(text) from public, anon, authenticated;
revoke all on function public.helmut_job_metrics(integer) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.helmut_abschluss_klasse(text) to service_role';
    execute 'grant execute on function public.helmut_job_metrics(integer) to service_role';
  end if;
end $$;

commit;
