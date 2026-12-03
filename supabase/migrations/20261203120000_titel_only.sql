-- Nur-Titel-Kategorie (03.12.2026)
-- ============================================================================
-- Textlose Artikel (RSS liefert nur die Ueberschrift und es gibt keinen
-- Versorgungsweg) sind KEIN Betriebsfehler und KEINE offene Analysearbeit. Sie
-- bleiben als Rohdokument im Radar sichtbar und werden mit Grund
-- `titel-only: artikeltext-fehlt` fuer sieben Tage nachgeschaut.
--
-- ABGRENZUNG (verbindlich): "Nur Titel" gilt nur fuer strukturell nicht lesbare
-- Dokumente — kein direkter Artikel-Link oder kein freigegebener Host. Darf
-- HELMUT einen Artikel lesen (z.B. Bundestag mit freigegebenem Host), fehlt aber
-- gerade der Text, ist das "Textbeschaffung offen" und bleibt im kurzen Takt.
-- Diese Unterscheidung trifft die Pipeline (scalable-pipeline.js `versorgbar`),
-- nicht diese Kennzahlenfunktion; sie zaehlt nur das Ergebnis.
--
-- WICHTIG: Beim Zurueckstellen speichert die Warteschlange den Grund als
-- `last_error = "zurueckgestellt: " + grund` (storage.js). Die gespeicherte
-- Form ist deshalb `zurueckgestellt: titel-only: artikeltext-fehlt`. Die Muster
-- erlauben das Praefix optional, damit sowohl die gespeicherte Zurueckstellung
-- als auch eine rohe Fehlerform erkannt wird.
--
-- Bisher zaehlte `helmut_job_metrics` jede Zeile mit `status='wartend'` als
-- wartende Arbeit. Damit erschienen mehrere hundert Nur-Titel-Artikel als
-- offener Rueckstand, obwohl niemand sie verarbeiten kann.
--
-- WAS DIESE MIGRATION TUT:
--   1. `helmut_abschluss_klasse` kennt die vierte Klasse `titel`
--      (Muster `titel-only`, optional mit `zurueckgestellt: `-Praefix).
--   2. `helmut_job_metrics` zaehlt `wartend` ohne Nur-Titel-Zeilen und weist
--      sie in der neuen Spalte `nur_titel` getrennt aus. Die Mandatsmetriken
--      bleiben inhaltlich unveraendert (`wartend` + `laeuft`), nur ohne
--      Nur-Titel-Zeilen.
--
-- WAS SIE NICHT TUT: keine Tabellen-, Spalten-, Index-, Policy- oder
-- Datenveraenderung; kein Backfill; keine Aenderung an Auftraegen.
--
-- Rollback: rollback_20261203120000_titel_only.sql (gleiches Verzeichnis).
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
    when coalesce(btrim(p_text, E' \t\r\n'), '') ~* '^(zurueckgestellt:\s*)?titel-only(:|$)'
      then 'titel'
    when coalesce(btrim(p_text, E' \t\r\n'), '') ~* '^artikel-abseits(:|$)'
      then 'abseits'
    else 'fehler'
  end;
$$;

comment on function public.helmut_abschluss_klasse(text) is
  'Abschlussart eines Warteschlangen-Auftrags aus last_error: gewollt (planmaessig '
  'entfallen), titel (nur Ueberschrift, kein Text, Radar-only, kein Fehler), abseits '
  '(belegt abgeschlossen, Qualitaetssignal) oder fehler (echt). Gleiche Regeln wie '
  'lib/helmut/quellen-abschluss.js; Musterabgleich und DB-Nachweis sichern beide '
  'Fassungen gegeneinander ab.';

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
  -- ── WARTEZEIT-Sicht (2026-08-12), unveraendert ────────────────────────────
  aeltester_offener_s             numeric,
  max_mandatswartezeit_s          numeric,
  ueberfaellige_mandate_wartezeit bigint,
  -- ── Abschlussarten (F3, 2026-12-02), unveraendert ─────────────────────────
  gewollt_geschlossen    bigint,
  abseits_geschlossen    bigint,
  -- ── NEU 2026-12-03: Nur-Titel (Radar-only, keine offene Arbeit) ───────────
  nur_titel              bigint
)
language sql
security invoker
set search_path = public, pg_temp
as $$
  with fenster as (select now() - (greatest(coalesce(p_seit_minuten, 1440), 1) * interval '1 minute') as ab),
  basis as (select * from public.helmut_jobs),
  -- Offene Arbeit ohne Nur-Titel-Zeilen. `wartend` UND `laeuft` wie in der
  -- Vorfassung; Nur-Titel-Auftraege sind immer `wartend` (sie werden vertagt,
  -- nie als `laeuft` gefuehrt), der Filter ist bei `laeuft` daher neutral.
  offen as (select * from basis
    where status in ('wartend', 'laeuft')
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)')
  select
    -- Wartende ARBEIT ohne Nur-Titel-Zeilen (die stehen in `nur_titel`).
    (select count(*) from basis where status = 'wartend'
      and coalesce(last_error, '') !~* '^(zurueckgestellt:\s*)?titel-only(:|$)'),
    (select count(*) from basis where status = 'laeuft'),
    (select count(*) from basis, fenster where status = 'erledigt' and finished_at >= fenster.ab),
    -- Rohe Bestandsgroesse: jede Zeile mit Status `fehlgeschlagen`. Sie bleibt
    -- absichtlich ungefiltert; wer Betriebsfehler will, liest `endgueltig_fehler`.
    (select count(*) from basis where status = 'fehlgeschlagen'),
    -- Betriebsgroesse: nur ECHTE Fehler, die Versuche sind erschoepft.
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
    -- Abschlussarten (alle Zeilen, nicht nur das Zeitfenster).
    (select count(*) from basis
      where status = 'fehlgeschlagen' and public.helmut_abschluss_klasse(last_error) = 'gewollt'),
    (select count(*) from basis
      where status = 'fehlgeschlagen' and public.helmut_abschluss_klasse(last_error) = 'abseits'),
    -- NEU: Nur-Titel-Zeilen (sichtbar, aber keine offene Arbeit).
    (select count(*) from basis where status = 'wartend'
      and coalesce(last_error, '') ~* '^(zurueckgestellt:\s*)?titel-only(:|$)')
$$;

comment on function public.helmut_job_metrics(integer) is
  'Betriebskennzahlen der Warteschlange (rein lesend, nur Zaehler/Zeitspannen, keine Nutzdaten). '
  'wartend zaehlt seit 2026-12-03 ohne Nur-Titel-Zeilen; diese stehen in nur_titel. '
  'endgueltig_fehler zaehlt nur ECHTE Fehler; gewollt_geschlossen und abseits_geschlossen '
  'weisen die bewusst beendeten bzw. belegt abgeschlossenen Auftraege getrennt aus. '
  'fehlgeschlagen_gesamt bleibt die rohe Bestandsgroesse ueber alle Status-Zeilen.';

-- Rechte identisch zur Vorfassung wiederherstellen (DROP nimmt sie mit).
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
