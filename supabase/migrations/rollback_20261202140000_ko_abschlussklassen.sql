-- ROLLBACK zu 20261202140000_ko_abschlussklassen.sql
-- ============================================================================
-- Stellt `public.helmut_job_metrics(integer)` inhaltlich gleich in der Fassung aus
-- 20260812_jobqueue_altersmessung.sql wieder her (17 Spalten, ohne
-- Abschlussklassen) und entfernt die neue Hilfsfunktion
-- `public.helmut_abschluss_klasse(text)`. Spalten, Formeln und Funktionskommentar
-- sind identisch; nur die Inline-Kommentare der Vorwaertsmigration fehlen.
--
-- FOLGE: `endgueltig_fehler` zaehlt wieder alle erschoepften Fehlschlaege,
-- einschliesslich der bewusst geschlossenen Auftraege (Befund F3 kehrt zurueck).
-- Das ist gewollt sichtbar und wird nicht verschwiegen.
--
-- Idempotent: laeuft auch, wenn 20261202140000 nie angewendet wurde.
begin;

drop function if exists public.helmut_abschluss_klasse(text);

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
  ueberfaellige_mandate_wartezeit bigint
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
    (select count(*) from basis where status = 'fehlgeschlagen' and attempts >= max_attempts),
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
        and greatest(created_at, first_due_at) <= now() - interval '24 hours');
$$;

comment on function public.helmut_job_metrics(integer) is
  'Betriebskennzahlen der Warteschlange (rein lesend, nur Zaehler/Zeitspannen, keine Nutzdaten). '
  'ZWEI ALTERSBEGRIFFE: aeltester_faelliger_s/max_mandatsalter_s/ueberfaellige_mandate messen den '
  'FAELLIGKEITSRUECKSTAND (now - first_due_at bzw. due_at) und koennen durch ein historisches '
  'Quelldatum sofort gross sein; aeltester_offener_s/max_mandatswartezeit_s/ueberfaellige_mandate_wartezeit '
  'messen die TATSAECHLICHE WARTEZEIT ab greatest(created_at, first_due_at). Die Betriebsgrenzen '
  'beziehen sich seit 2026-08-12 auf die Wartezeit.';

revoke all on function public.helmut_job_metrics(integer) from public, anon, authenticated;

commit;
