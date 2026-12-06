-- Speicherlast der Betriebsmetriken und Prefix-Lesen (06.12.2026)
--
-- BEFUND (Supabase, 06.12.2026, rein lesend belegt):
--   * `helmut_job_metrics` schrieb je Aufruf ~27 MB Temp und las ~400 MB Temp;
--     Mittel 576 ms, 4 Aufrufe in 26 Minuten = 110 MB Temp geschrieben.
--     Ursache: `basis as (select * from public.helmut_jobs)` wird rund 20-mal
--     referenziert; PostgreSQL materialisiert den CTE je Referenz erneut.
--   * `helmut_store` (20.184 Zeilen, 56 MB Nutzdaten) wurde 66-mal voll
--     durchsucht (1,42 Mio. gelesene Zeilen in 26 Minuten). Die Produktleser
--     filtern mit `id=like.<prefix>*`; die PK ist unter ICU-Kollation fuer
--     LIKE-Praefixe unbrauchbar (en_US.UTF-8, locprovider='i'). Ein Umbau auf
--     `id >= / <` waere unter dieser Kollation fachlich falsch und wuerde still
--     nichts liefern.
--
-- WAS DIESE MIGRATION TUT:
--   1. Additiver btree-Index `helmut_store (id text_pattern_ops)`: macht
--      `id LIKE 'praefix%'` indexfaehig, ohne das LIKE im Code zu aendern.
--      Rund 5 MB; keine Daten-, Spalten- oder Policy-Aenderung.
--   2. `helmut_job_metrics` als EIN Durchlauf mit FILTER-Aggregaten ueber
--      `helmut_jobs` plus zwei jsonb_object_agg. Ergebnis auf Echtdaten
--      zeilengleich zu allen 20 Spalten der Vorfassung geprueft; kein Temp.
--
-- WAS SIE NICHT TUT: keine Kapazitaets-, Tarif-, Budget- oder
-- Konfigurationsaenderung; kein Backfill; keine Aenderung an Auftraegen,
-- Rechten oder Daten.
--
-- Rollback: rollback_20261206213500_metrics_ein_pass.sql (gleiches Verzeichnis).
begin;

-- Kein langes Warten auf fremde Transaktionen; bei Kollision bricht die
-- gesamte Migration sauber ab (kein Teilstand).
set local lock_timeout = '2s';

-- 1) Prefix-Lesen ohne Kollationsabhaengigkeit.
create index if not exists helmut_store_id_prefix_idx
  on public.helmut_store (id text_pattern_ops);

-- 2) Betriebsmetriken in einem Durchlauf (gleiche Spalten, gleiche Werte).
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
security invoker
set search_path = public, pg_temp
as $$
  select
    -- Wartende ARBEIT ohne Nur-Titel-Zeilen (die stehen in `nur_titel`).
    count(*) filter (where status = 'wartend'
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'),
    count(*) filter (where status = 'laeuft'),
    count(*) filter (where status = 'erledigt'
      and finished_at >= now() - (greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute')),
    -- Rohe Bestandsgroesse: jede Zeile mit Status `fehlgeschlagen`.
    count(*) filter (where status = 'fehlgeschlagen'),
    -- Betriebsgroesse: nur ECHTE Fehler, die Versuche sind erschoepft.
    count(*) filter (where status = 'fehlgeschlagen' and attempts >= max_attempts
      and public.helmut_abschluss_klasse(last_error) = 'fehler'),
    coalesce(sum(greatest(attempts - 1, 0)), 0),
    count(*) filter (where status = 'laeuft' and lease_expires_at > now()),
    coalesce(max(extract(epoch from (now() - due_at))) filter (where status = 'wartend'
      and due_at <= now()
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'), 0),
    -- Vorfassung lieferte bei leerem Fenster NULL (GROUP BY ohne Zeile); das
    -- bleibt so, damit die Kundenausgabe nicht still von 0 abweicht.
    case when count(*) filter (where status = 'erledigt'
                and finished_at >= now() - (greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute')) = 0
      then null
      else round((count(*) filter (where status = 'erledigt'
                and finished_at >= now() - (greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute')))::numeric
                 / greatest(extract(epoch from
                     (greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute')) / 3600.0, 0.0001), 2)
    end,
    round((avg(extract(epoch from (finished_at - first_claimed_at)))
            filter (where status = 'erledigt' and finished_at is not null
              and first_claimed_at is not null))::numeric, 3),
    (select coalesce(jsonb_object_agg(job_type, n), '{}'::jsonb)
       from (select job_type, count(*) as n from public.helmut_jobs group by job_type) t),
    (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
       from (select status, count(*) as n from public.helmut_jobs group by status) t),
    count(distinct tenant_id) filter (where tenant_id is not null
      and status in ('wartend', 'laeuft')
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'
      and first_due_at <= now() - interval '24 hours'),
    coalesce(max(extract(epoch from (now() - first_due_at))) filter (where tenant_id is not null
      and status in ('wartend', 'laeuft')
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'), 0),
    coalesce(max(greatest(extract(epoch from
              (now() - greatest(created_at, first_due_at))), 0)) filter (where status in ('wartend', 'laeuft')
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'), 0),
    coalesce(max(greatest(extract(epoch from
              (now() - greatest(created_at, first_due_at))), 0)) filter (where tenant_id is not null
      and status in ('wartend', 'laeuft')
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'), 0),
    count(distinct tenant_id) filter (where tenant_id is not null
      and status in ('wartend', 'laeuft')
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'
      and greatest(created_at, first_due_at) <= now() - interval '24 hours'),
    -- Abschlussarten (alle Zeilen, nicht nur das Zeitfenster).
    count(*) filter (where status = 'fehlgeschlagen'
      and public.helmut_abschluss_klasse(last_error) = 'gewollt'),
    count(*) filter (where status = 'fehlgeschlagen'
      and public.helmut_abschluss_klasse(last_error) = 'abseits'),
    -- Nur-Titel-Zeilen (sichtbar, aber keine offene Arbeit).
    count(*) filter (where status = 'wartend'
      and coalesce(last_error, '') ~* '^(zurueckgestellt:\s*)?titel-only(:|$)')
  from public.helmut_jobs;
$$;

comment on function public.helmut_job_metrics(integer) is
  'Betriebskennzahlen der Warteschlange (rein lesend, nur Zaehler/Zeitspannen, keine Nutzdaten). '
  'Seit 2026-12-06 in EINEM Tabellendurchlauf mit FILTER-Aggregaten; Werte und Spalten '
  'unveraendert zur Vorfassung, ohne Temp-Materialisierung. '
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
