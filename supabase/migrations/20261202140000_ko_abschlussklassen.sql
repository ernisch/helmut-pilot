-- Abschlussklassen der Warteschlange — eine zentrale Wahrheit statt vieler Zaehler.
-- ============================================================================
-- Befund F3 (02.12.2026): Die Betriebsanzeige meldete 268 "fehlgeschlagene"
-- Auftraege. Davon sind nur ein Teil echte Fehler. Bewusst geschlossene
-- Auftraege (`nicht-mehr-relevant`, `nicht-aufgenommen: warteschlangen-
-- obergrenze`) und belegte Qualitaetsabschluesse (`artikel-abseits`) stehen
-- technisch ebenfalls als `status = 'fehlgeschlagen'` in `helmut_jobs` — der
-- Vier-Werte-Vertrag der Tabelle (`wartend/laeuft/erledigt/fehlgeschlagen`)
-- wird bewusst nicht aufgeweicht.
--
-- Die Pipeline trennt diese Faelle in der Laufquittung schon korrekt
-- (`scalable-pipeline.js`: `gewolltGeschlossen` vs. `endgueltigFehlgeschlagen`).
-- Falsch war ausschliesslich die zentrale Kennzahlenfunktion: `helmut_job_metrics`
-- zaehlte JEDE `fehlgeschlagen`-Zeile als Betriebsfehler. Diese Funktion speist
-- Betriebsstatus, Motor-Gesundheit, WhatsApp-Bot und Admin — ein Fix hier wirkt
-- an allen Stellen zugleich.
--
-- WAS DIESE MIGRATION TUT:
--   1. Neue immutable Funktion `public.helmut_abschluss_klasse(text)` mit den
--      drei Klassen `gewollt` / `abseits` / `fehler`. Sie ist die SQL-Seite
--      derselben Regeln wie `lib/helmut/quellen-abschluss.js`; geprueft wird der
--      Musterabgleich im JS-Test und die Semantik in
--      scripts/jobqueue-alter-datenbank-test.js Abschnitt 6.
--   2. Ersetzt `public.helmut_job_metrics(integer)` (DROP + CREATE, weil der
--      Rueckgabetyp erweitert wird):
--        * Die 14 bisherigen Spalten bleiben nach Name, Typ und Reihenfolge.
--        * Die drei Wartezeit-Spalten aus 20260812 bleiben unveraendert.
--        * NEU `gewollt_geschlossen` und `abseits_geschlossen` (sichtbar, nicht
--          versteckt).
--        * `endgueltig_fehler` zaehlt ab jetzt nur noch `fehler` — die Groesse,
--          die Betriebsschwellen ausloest. `foreground`-Absprachen bleiben:
--          `fehlgeschlagen_gesamt` bleibt die rohe Bestandsgroesse.
--
-- WAS SIE NICHT TUT: keine Tabellen-, Spalten-, Index-, Policy- oder
-- Datenveraenderung; kein Backfill; kein neuer Status; keine Aenderung an
-- Auftraegen. Rein lesende Kennzahlenfunktion.
--
-- Rollback: rollback_20261202140000_ko_abschlussklassen.sql (gleiches Verzeichnis).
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
  -- ── WARTEZEIT-Sicht (2026-08-12), unveraendert ────────────────────────────
  aeltester_offener_s             numeric,
  max_mandatswartezeit_s          numeric,
  ueberfaellige_mandate_wartezeit bigint,
  -- ── NEU 2026-12-02: Abschlussarten (Befund F3) ────────────────────────────
  -- Planmaessig entfallene Auftraege. Kein Fehler, keine Betriebsblockade.
  gewollt_geschlossen    bigint,
  -- Belegt abgeschlossen, aber Qualitaetssignal (kein bestaetigtes Artikelziel).
  -- Nicht als Fehler gezaehlt, aber sichtbar — kein stilles Gruen.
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
    -- NEU: Abschlussarten (alle Zeilen, nicht nur das Zeitfenster).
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
