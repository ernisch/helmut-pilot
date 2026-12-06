-- Rollback der Speicherlast-Migration (06.12.2026)
-- Stellt die Fassung aus 20261203120000_titel_only.sql wieder her und entfernt
-- den additiven Prefix-Index. Keine Daten werden angefasst; der Index ist rein
-- additiv, sein Entfernen kostet nur die Abfragegeschwindigkeit.
begin;

set local lock_timeout = '2s';

drop index if exists public.helmut_store_id_prefix_idx;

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
  abseits_geschlossen    bigint,
  nur_titel              bigint
)
language sql
security invoker
set search_path = public, pg_temp
as $$
  with fenster as (select now() - (greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute') as ab),
  basis as (select * from public.helmut_jobs),
  offen as (select * from basis
    where status in ('wartend', 'laeuft')
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)')
  select
    (select count(*) from basis where status = 'wartend'
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'),
    (select count(*) from basis where status = 'laeuft'),
    (select count(*) from basis, fenster where status = 'erledigt' and finished_at >= fenster.ab),
    (select count(*) from basis where status = 'fehlgeschlagen'),
    (select count(*) from basis
      where status = 'fehlgeschlagen' and attempts >= max_attempts
        and public.helmut_abschluss_klasse(last_error) = 'fehler'),
    (select coalesce(sum(greatest(attempts - 1, 0)), 0) from basis),
    (select count(*) from basis where status = 'laeuft' and lease_expires_at > now()),
    (select coalesce(max(extract(epoch from (now() - due_at))), 0)
       from basis where status = 'wartend' and due_at <= now()
         and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'),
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
    (select count(distinct tenant_id) from offen
      where tenant_id is not null
        and first_due_at <= now() - interval '24 hours'),
    (select coalesce(max(extract(epoch from (now() - first_due_at))), 0) from offen
      where tenant_id is not null),
    (select coalesce(max(greatest(extract(epoch from
              (now() - greatest(created_at, first_due_at))), 0)), 0)
       from offen),
    (select coalesce(max(greatest(extract(epoch from
              (now() - greatest(created_at, first_due_at))), 0)), 0)
       from offen where tenant_id is not null),
    (select count(distinct tenant_id) from offen
      where tenant_id is not null
        and greatest(created_at, first_due_at) <= now() - interval '24 hours'),
    (select count(*) from basis
      where status = 'fehlgeschlagen' and public.helmut_abschluss_klasse(last_error) = 'gewollt'),
    (select count(*) from basis
      where status = 'fehlgeschlagen' and public.helmut_abschluss_klasse(last_error) = 'abseits'),
    (select count(*) from basis where status = 'wartend'
      and coalesce(last_error, '') ~* '^(zurueckgestellt:\s*)?titel-only(:|$)');
$$;

comment on function public.helmut_job_metrics(integer) is
  'Betriebskennzahlen der Warteschlange (rein lesend, nur Zaehler/Zeitspannen, keine Nutzdaten). '
  'wartend zaehlt seit 2026-12-03 ohne Nur-Titel-Zeilen; diese stehen in nur_titel. '
  'endgueltig_fehler zaehlt nur ECHTE Fehler; gewollt_geschlossen und abseits_geschlossen '
  'weisen die bewusst beendeten bzw. belegt abgeschlossenen Auftraege getrennt aus. '
  'fehlgeschlagen_gesamt bleibt die rohe Bestandsgroesse ueber alle Status-Zeilen.';

revoke all on function public.helmut_job_metrics(integer) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.helmut_job_metrics(integer) to service_role';
  end if;
end $$;

commit;
