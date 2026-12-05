-- Beleggebundene Wiedervorlage im Quellenarbeitsfenster (05.12.2026)
-- =============================================================================
-- BEFUND. Im produktiven Hetzner-Quellenfenster war die Wiedervorlage endgueltig
-- gescheiterter Auftraege ganz abgeschaltet (`quellen-warteschlangenlauf.js`:
-- `wiedervorlage-braucht-quellenbeleg`). Der Vercel-Cron ist nur ein MANUELLER
-- Rueckweg; Hetzner ist der produktive Quellenexecutor. Belegt am Lauf
-- `cron-crawl-20261205071500-x1o63`: von 17 `document_understanding`-Fehlschlaegen
-- waren 16 reparierbare, belegte Klassen — 11 `artikel-eingangsfehler:*`,
-- 5 `quellenstand-metadatenabweichung`. Nur 1 (`artikel-pruefung-fehlgeschlagen:
-- skipped-failed`) ist ein terminaler Modellfehlschlag und bleibt bewusst draussen.
--
-- WARUM NICHT `helmut_jobs_wiedervorlage`: jene universelle RPC zieht ALLE
-- Auftraege der uebergebenen Typen — inklusive `source_fetch` und terminaler
-- Modellfehlschlaege. Ein erneuter Modellaufruf waere eine ungewollte
-- Kostenwiederholung. Diese Variante nimmt ausschliesslich die per `p_muster`
-- ausdruecklich erlaubten, reparierbaren `last_error`-Klassen. Leeres Muster
-- zieht NICHTS (fail closed).
--
-- NUR AKTUELLE FEHLER (05.12.2026): Ohne Zeitgrenze zog die Auswahl 732 Auftraege,
-- davon 716 Altbestand bis 24.11. zurueck (belegt am 05.12.2026, 12:34 Berlin).
-- Deshalb gilt zusaetzlich `finished_at >= Beginn des laufenden Berliner
-- Kalendertags`. Damit bleiben genau die 16 heute gescheiterten, reparierbaren
-- Auftraege uebrig; Altbestand wird nicht erneut verarbeitet und loest keine
-- doppelten Modellkosten aus. Ehrliche Grenze: ein Fehlschlag kurz vor
-- Mitternacht faellt am Folgetag aus diesem Fenster (kein stilles Nachholen).
--
-- WAS SIE TUT: setzt ausgewaehlte `fehlgeschlagen`-Auftraege wieder auf `wartend`
-- (attempts=0, due_at=now()) und zaehlt `wiedervorlagen+1`. `first_due_at` bleibt
-- unveraendert (Rueckstandsmessung), der Fehlerbeleg bleibt als Vorgeschichte in
-- `last_error`. DLQ-Zeilen werden ausgeschlossen. Standard ist Trockenlauf.
--
-- FREIGABEPFLICHTIG: wird NICHT automatisch durch den Merge angewendet.
-- Idempotent. Keine Tabellen-/Spalten-/Datenveraenderung.
-- Rollback: rollback_20261205120000_wiedervorlage_belegt.sql
begin;
set local lock_timeout = '2s';

create or replace function public.helmut_jobs_wiedervorlage_belegt(
  p_typen               text[]  default array['document_understanding'],
  p_aelter_als_stunden  integer default 1,
  p_max_wiedervorlagen  integer default 2,
  p_max_zeilen          integer default 200,
  p_muster              text[]  default array[]::text[],
  p_trockenlauf         boolean default true
)
returns table(
  gefunden        bigint,
  wiedervorgelegt bigint,
  trockenlauf     boolean
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  -- 0 ist ausdruecklich erlaubt (nur fuer den belegten Trockenlauf/Test); der
  -- Produktivpfad uebergibt unveraendert 1 Stunde Vorlauf.
  v_grenze timestamptz := now() - (greatest(coalesce(p_aelter_als_stunden, 1), 0) * interval '1 hour');
  -- Beginn des laufenden Berliner Kalendertags (SQL-gleich zum JS-Spiegel).
  v_tagesbeginn timestamptz := date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin';
  v_max_wv integer     := greatest(coalesce(p_max_wiedervorlagen, 2), 0);
  v_max    integer     := greatest(coalesce(p_max_zeilen, 200), 1);
  v_muster text[]      := coalesce(p_muster, array[]::text[]);
  v_gefunden bigint;
  v_getan    bigint := 0;
begin
  -- Fail closed: ohne ausdrueckliches Muster wird nichts ausgewaehlt.
  if coalesce(array_length(v_muster, 1), 0) = 0 then
    return query select 0::bigint, 0::bigint, coalesce(p_trockenlauf, true);
    return;
  end if;

  select count(*) into v_gefunden
    from public.helmut_jobs j
   where j.status = 'fehlgeschlagen'
     and (p_typen is null or j.job_type = any(p_typen))
     and j.finished_at < v_grenze
     and j.finished_at >= v_tagesbeginn
     and j.wiedervorlagen < v_max_wv
     and j.last_error is not null
     and exists (select 1 from unnest(v_muster) as m where j.last_error ilike m)
     and not exists (select 1 from public.helmut_quellen_dlq d where d.job_id = j.id);

  if coalesce(p_trockenlauf, true) then
    return query select v_gefunden, 0::bigint, true;
    return;
  end if;

  with kandidaten as (
    select j.id
      from public.helmut_jobs j
     where j.status = 'fehlgeschlagen'
       and (p_typen is null or j.job_type = any(p_typen))
       and j.finished_at < v_grenze
       and j.finished_at >= v_tagesbeginn
       and j.wiedervorlagen < v_max_wv
       and j.last_error is not null
       and exists (select 1 from unnest(v_muster) as m where j.last_error ilike m)
       and not exists (select 1 from public.helmut_quellen_dlq d where d.job_id = j.id)
     order by j.finished_at asc
     limit v_max
     -- Nebenlaeufigkeitsfest wie der Claim: zwei gleichzeitige Wiedervorlagen
     -- duerfen denselben Auftrag nicht zweimal nehmen.
     for update skip locked
  )
  update public.helmut_jobs j
     set status           = 'wartend',
         attempts         = 0,
         due_at           = now(),
         -- `first_due_at` bleibt UNVERAENDERT (Rueckstandsmessung, Befund B2).
         finished_at      = null,
         lease_owner      = null,
         lease_expires_at = null,
         wiedervorlagen   = j.wiedervorlagen + 1,
         -- Der Fehlerbeleg bleibt als ausdruecklich gekennzeichnete Vorgeschichte.
         last_error       = 'wiedervorlage-belegt ' || (j.wiedervorlagen + 1)::text
                            || ' nach: ' || left(coalesce(j.last_error, 'unbekannt'), 180),
         updated_at       = now()
    from kandidaten k
   where j.id = k.id;

  get diagnostics v_getan = row_count;
  return query select v_gefunden, v_getan, false;
end;
$$;

comment on function public.helmut_jobs_wiedervorlage_belegt(text[], integer, integer, integer, text[], boolean) is
  'Beleggebundene Wiedervorlage (05.12.2026): legt ausschliesslich per p_muster erlaubte, '
  'reparierbare Fehlerklassen (artikel-eingangsfehler*, quellenstand-metadatenabweichung*) '
  'BEGRENZT oft wieder vor, und nur Fehlschlaege des laufenden Berliner Kalendertags '
  '(kein Altbestand). Kein Modellfehlschlag, keine DLQ-Zeile, kein Reset des '
  'Fehlerbelegs. Standard ist Trockenlauf.';

revoke all on function public.helmut_jobs_wiedervorlage_belegt(text[], integer, integer, integer, text[], boolean) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.helmut_jobs_wiedervorlage_belegt(text[], integer, integer, integer, text[], boolean) to service_role;
  end if;
end
$$;

commit;

-- Nachpruefung (lesend):
--   select * from public.helmut_jobs_wiedervorlage_belegt();  -- Trockenlauf, aendert nichts
