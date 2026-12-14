-- Additive Schreib- und Lesepfade. Bestehende Daten und Altpfade bleiben nutzbar.
begin;
set local lock_timeout = '2s';

-- Das unbenannte JSONB-Argument nimmt den HTTP-Body direkt an. Einen grossen
-- PostgREST-PATCH über json_to_record und RETURNING * braucht dieser CAS nicht.
create function public.helmut_briefing_nachfolger(jsonb)
returns table(id text, user_id text)
language sql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
  update public.briefings b
  set generated_at = ($1->>'generated_at')::timestamptz,
      payload = $1->'payload'
  where b.id = $1->>'id'
    and b.user_id = $1->>'user_id'
    and b.slot = 'mandatsbriefing'
    and b.generated_at = ($1->>'expected_at')::timestamptz
    and b.payload->>'inhaltHash' = $1->>'expected_hash'
    and $1->>'expected_hash' ~ '^[0-9a-f]{64}$'
    and ($1->>'generated_at')::timestamptz > b.generated_at
    and jsonb_typeof($1->'payload') = 'object'
  returning b.id, b.user_id
$$;

-- Die aktuelle Fassung bleibt voll prüfbar, ihre eingebettete Historie wird
-- nicht an Sammelleser übertragen. Bedingtes Rücklesen bleibt Sache des Aufrufers.
create view public.helmut_briefing_kurzzeilen with (security_invoker = true) as
select id, user_id, slot, generated_at, created_at,
  case when slot = 'mandatsbriefing' and jsonb_typeof(payload) = 'object'
       then payload - 'vorherigerStand' else payload end as payload,
  case when slot = 'mandatsbriefing' and jsonb_typeof(payload) = 'object'
       then payload ? 'vorherigerStand' else false end as hat_vorgaenger
from public.briefings;

-- Je Vorgang exakt den Kandidaten des bisherigen Einzellesers wählen. Auch
-- leere oder defekte neueste Stände rechtfertigen keinen Zugriff auf Altstände.
-- Die Textgrenzen nutzen den vorhandenen Index mit text_pattern_ops. Der
-- Punkt ist der exklusive Nachfolger des letzten Bindestrichs im Präfix.
create function public.helmut_dip_juengste_staende(p_store_id text, p_vorgang_ids text[])
returns table(vorgang_id text, id text, data jsonb)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select v.id, stand.id, stand.data
  from (select distinct id from unnest(p_vorgang_ids) as u(id)) v
  cross join lateral (
    select s.id, s.data from public.helmut_store s
    where s.id ~>=~ (p_store_id || '-dipstand-' || v.id || '-')
      and s.id ~<~ (p_store_id || '-dipstand-' || v.id || '.')
    order by s.data->>'gelesenAm' desc, s.id desc
    limit 1
  ) stand
  where cardinality(p_vorgang_ids) between 1 and 12
    and p_store_id ~ '^[a-zA-Z0-9_-]{1,100}$' and strpos(p_store_id, '-p-') = 0
    and v.id ~ '^[1-9][0-9]{0,11}$'
$$;

-- Ein Präfix-Scan statt eines Scans je freigegebener Quelle. Die Rangbildung
-- nimmt nur Kennungen und Zeiten mit, die Nutzdaten werden erst danach geladen.
create function public.helmut_bt_juengste_terminstaende(p_store_id text, p_quellen text[])
returns table(source_id text, rang bigint, id text, data jsonb)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with kandidaten as (
    select s.id, s.data->>'sourceId' as source_id,
      row_number() over (partition by s.data->>'sourceId' order by s.data->>'retrievedAt' desc, s.id desc) as rang
    from public.helmut_store s
    where cardinality(p_quellen) between 1 and 5
      and p_store_id ~ '^[a-zA-Z0-9_-]{1,100}$' and strpos(p_store_id, '-p-') = 0
      and s.id ~>=~ (p_store_id || '-bt-terminstand-')
      and s.id ~<~ (p_store_id || '-bt-terminstand.')
      and s.data->>'sourceId' = any(p_quellen)
  )
  select k.source_id, k.rang, s.id, s.data
  from kandidaten k join public.helmut_store s on s.id = k.id
  where k.rang <= 2
$$;

revoke all on function public.helmut_briefing_nachfolger(jsonb),
  public.helmut_dip_juengste_staende(text, text[]),
  public.helmut_bt_juengste_terminstaende(text, text[])
  from public, anon, authenticated;
grant execute on function public.helmut_briefing_nachfolger(jsonb),
  public.helmut_dip_juengste_staende(text, text[]),
  public.helmut_bt_juengste_terminstaende(text, text[])
  to service_role;
revoke all on public.helmut_briefing_kurzzeilen from public, anon, authenticated;
grant select on public.helmut_briefing_kurzzeilen to service_role;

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
    cross join lateral (select coalesce(j.last_error, '') ~* '^(zurueckgestellt:\s*)?titel-only(:|$)' as nur_titel) n
    cross join lateral (select case when j.status = 'fehlgeschlagen' then public.helmut_abschluss_klasse(j.last_error) end as klasse) a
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
