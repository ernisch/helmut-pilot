-- Die App-Dienstrolle bleibt gesperrt. Der Host-Zugang ist separat zu binden.
begin;

create schema if not exists helmut_telemetrie_retention;
revoke all on schema helmut_telemetrie_retention from public, anon, authenticated, service_role;

create table if not exists helmut_telemetrie_retention.tageslauf (
  tag date primary key,
  ticket uuid not null unique default gen_random_uuid(),
  reserviert_at timestamptz not null,
  abgeschlossen_at timestamptz,
  geloescht smallint not null default 0 check (geloescht in (0, 1)),
  suchstand_zeit timestamptz,
  suchstand_id bigint,
  check ((suchstand_zeit is null) = (suchstand_id is null))
);
alter table helmut_telemetrie_retention.tageslauf enable row level security;
revoke all on helmut_telemetrie_retention.tageslauf from public, anon, authenticated, service_role;
alter table helmut_telemetrie_retention.tageslauf
  add column if not exists deploy_revision text,
  add column if not exists deploy_instanz text,
  add column if not exists deploy_widerrufen_at timestamptz;

-- Eine Funktionsrolle ohne Login oder Datenrechte. Erst die separat
-- geprüfte, eng begrenzte Host-Identität darf Mitglied werden.
do $$
begin
  if not exists (select from pg_catalog.pg_roles where rolname = 'helmut_telemetrie_deploy') then
    create role helmut_telemetrie_deploy nologin noinherit;
  end if;
  if exists (select from pg_catalog.pg_roles where rolname = 'helmut_telemetrie_deploy'
      and (rolcanlogin or rolinherit or rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls))
    or pg_catalog.pg_has_role('service_role', 'helmut_telemetrie_deploy', 'member')
    or pg_catalog.pg_has_role('anon', 'helmut_telemetrie_deploy', 'member')
    or pg_catalog.pg_has_role('authenticated', 'helmut_telemetrie_deploy', 'member') then
    raise exception 'telemetrie-deploy-rolle-nicht-isoliert';
  end if;
end
$$;

create function helmut_telemetrie_retention.berliner_fenster(p_zeit timestamptz)
returns date language sql stable set search_path = pg_catalog as $$
  select case when berlin::time >= time '10:00' and berlin::time < time '12:00'
    then berlin::date end
  from (select p_zeit at time zone 'Europe/Berlin' as berlin) zeit
$$;

create function helmut_telemetrie_retention.schliesse_ausserhalb_fenster()
-- Der verzögerte Trigger läuft nach Rückkehr aus dem Definer-RPC. Der
-- Aufrufer erhält weiterhin keinen Zugriff auf das private Schema.
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if new.tag is distinct from helmut_telemetrie_retention.berliner_fenster(clock_timestamp()) then
    raise exception 'telemetrie-retention-fenster-verlassen';
  end if;
  return null;
end
$$;

create constraint trigger telemetrie_retention_fenster
  after insert or update of tag, ticket, reserviert_at, abgeschlossen_at, geloescht,
    suchstand_zeit, suchstand_id, deploy_revision, deploy_instanz on helmut_telemetrie_retention.tageslauf
  deferrable initially deferred for each row
  execute function helmut_telemetrie_retention.schliesse_ausserhalb_fenster();

-- Ein neuer App-/Worker-Stand registriert seine Arbeit unten. Alte oder
-- zurückgerollte Prozesse können noch ohne Registrierung arbeiten. Leere
-- Marker belegen ihre Abwesenheit nicht. Bis zu einer verbindlichen
-- Laufzeitbindung aller beteiligten Dienste bleibt die Dienst-RPC geschlossen.
create function helmut_telemetrie_retention.laufdeckung_bestaetigt()
returns boolean language sql stable set search_path = pg_catalog as $$
  select false
$$;

-- Vor externer Arbeit registrieren. Die Arbeitsmarker verwenden den vorhandenen
-- Sperrbestand, laufen aber bei Timeout, Prozessabbruch oder Neustart nie ab.
create function public.helmut_betriebsarbeit_beginne(p_weg text)
returns table(kennung uuid, token uuid)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_kennung uuid := gen_random_uuid();
  v_token uuid := gen_random_uuid();
begin
  if p_weg is null or p_weg not in ('ausgabe','legacy-cron','quellenworker','buero','fachlauf') then
    raise exception 'betriebsarbeit-unbekannter-weg';
  end if;
  if not pg_try_advisory_xact_lock_shared(7420261228::bigint) then
    return;
  end if;
  lock table public.pipeline_locks in row exclusive mode nowait;
  insert into public.pipeline_locks(job_name, expires_at, token)
    values ('betriebsarbeit:' || p_weg || ':' || v_kennung, 'infinity', v_token::text);
  return query select v_kennung, v_token;
exception when lock_not_available then
  return;
end
$$;

create function public.helmut_betriebsarbeit_beende(p_weg text, p_kennung uuid, p_token uuid)
returns boolean language sql security definer set search_path = pg_catalog as $$
  with entfernt as (
    delete from public.pipeline_locks where job_name = 'betriebsarbeit:' || p_weg || ':' || p_kennung
      and token = p_token::text and expires_at = 'infinity' returning 1
  ) select exists (select from entfernt)
$$;

-- SHARE hält auch neue Claims/Reservierungen bis zum Transaktionsende auf.
-- Keine Warteschlange aufbauen und keine alten TX-Snapshots als Beleg akzeptieren.
create function helmut_telemetrie_retention.datenbankruhe()
returns boolean language plpgsql set search_path = pg_catalog as $$
declare
  v_zeit timestamptz;
  v_auth jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or not pg_try_advisory_xact_lock(7420261228::bigint) -- Aufnahme neuer Betriebsarbeit
    or not pg_try_advisory_xact_lock(7420261225::bigint) -- ausdrückliche manuelle Retention
    or not pg_try_advisory_xact_lock(7420261226::bigint) -- KO-Abschluss
    or not pg_try_advisory_xact_lock(7420261227::bigint) then -- KO-/Analyse-Schutz
    return false;
  end if;

  lock table public.helmut_jobs, public.helmut_job_outbox, public.helmut_klassen_slots,
    public.pipeline_locks, public.process_runs, public.helmut_verstehen_reservierungen,
    public.llm_reservations, public.helmut_store in share mode nowait;
  lock table public.source_crawl_telemetry in share row exclusive mode nowait;
  v_zeit := clock_timestamp();
  select s.data into v_auth from public.helmut_store s where s.id = 'main-auth';
  if v_auth is null or jsonb_typeof(v_auth) <> 'object'
    or (v_auth ? 'pipelineLocks' and jsonb_typeof(v_auth->'pipelineLocks') <> 'object')
    or (v_auth ? 'processRuns' and jsonb_typeof(v_auth->'processRuns') <> 'array') then
    return false;
  end if;
  return not (
    exists (select from public.helmut_jobs
      where status = 'laeuft' or lease_expires_at is not null or (status = 'wartend' and due_at <= v_zeit))
    or exists (select from public.helmut_job_outbox where status = 'versendet')
    or exists (select from public.helmut_klassen_slots where belegt_bis >= v_zeit or belegt_bis is null)
    or exists (select from public.pipeline_locks where expires_at >= v_zeit or expires_at is null)
    or exists (select from public.process_runs where status = 'running' or finished_at is null)
    or exists (select from public.helmut_verstehen_reservierungen
      where zustand in ('reserviert', 'modell-laeuft', 'unbekannt') or lease_bis >= v_zeit)
    or exists (select from public.llm_reservations where status = 'reserviert')
    or exists (select from jsonb_each(coalesce(v_auth->'pipelineLocks', '{}'::jsonb)) lock
      where case when jsonb_typeof(lock.value->'expiresAt') = 'number'
        then (lock.value->>'expiresAt')::numeric >= extract(epoch from v_zeit) * 1000 else true end)
    or exists (select from jsonb_array_elements(coalesce(v_auth->'processRuns', '[]'::jsonb)) lauf
      where coalesce(lauf->>'status', '') not in ('ok', 'skipped', 'success', 'partial', 'failed', 'blocked', 'rolled_back'))
  );
exception when lock_not_available then
  return false;
end
$$;

create function helmut_telemetrie_retention.reserviere()
returns table(grund text, ticket uuid) language plpgsql set search_path = pg_catalog as $$
declare
  v_tag date := helmut_telemetrie_retention.berliner_fenster(clock_timestamp());
  v_zeit timestamptz;
  v_ticket uuid;
begin
  if v_tag is null then return query select 'ausserhalb-fenster', null::uuid; return; end if;
  if not helmut_telemetrie_retention.datenbankruhe() then
    return query select 'verarbeitung-aktiv', null::uuid; return;
  end if;
  v_zeit := clock_timestamp();
  if v_tag is distinct from helmut_telemetrie_retention.berliner_fenster(v_zeit) then
    return query select 'ausserhalb-fenster', null::uuid; return;
  end if;
  insert into helmut_telemetrie_retention.tageslauf as lauf(tag, reserviert_at) values (v_tag, v_zeit)
  on conflict (tag) do nothing returning lauf.ticket into v_ticket;
  return query select case when v_ticket is null then 'bereits-reserviert' else 'reserviert' end, v_ticket;
end
$$;

create function helmut_telemetrie_retention.ausfuehren(p_ticket uuid)
returns table(grund text, geloescht integer) language plpgsql set search_path = pg_catalog as $$
declare
  v_tag date := helmut_telemetrie_retention.berliner_fenster(clock_timestamp());
  v_zeit timestamptz;
  v_id bigint;
  v_ab_zeit timestamptz;
  v_ab_id bigint;
  v_weiter_zeit timestamptz;
  v_weiter_id bigint;
begin
  if v_tag is null then return query select 'ausserhalb-fenster', 0; return; end if;
  if not helmut_telemetrie_retention.datenbankruhe() then
    return query select 'verarbeitung-aktiv', 0; return;
  end if;
  v_zeit := clock_timestamp();
  if v_tag is distinct from helmut_telemetrie_retention.berliner_fenster(v_zeit) then
    return query select 'ausserhalb-fenster', 0; return;
  end if;
  update helmut_telemetrie_retention.tageslauf
    set abgeschlossen_at = v_zeit where tag = v_tag and ticket = p_ticket
    and abgeschlossen_at is null and reserviert_at <= v_zeit;
  if not found then return query select 'ticket-unwirksam', 0; return; end if;

  -- Keine unbekannten Nebeneffekte bei einem Schemawechsel. Die Sperre auf
  -- der Zieltabelle umfasst auch das Prüfen dieser Beziehungen/Trigger.
  if exists (select from pg_constraint where contype = 'f' and confrelid = 'public.source_crawl_telemetry'::regclass)
    or exists (select from pg_trigger where tgrelid = 'public.source_crawl_telemetry'::regclass
      and tgenabled <> 'D' and (tgtype & 8) <> 0)
    or exists (select from pg_rewrite where ev_class = 'public.source_crawl_telemetry'::regclass and ev_type = '4') then
    raise exception 'telemetrie-retention-unvertraeglicher-schemaeffekt';
  end if;

  -- Der letzte abgeschlossene Berliner Lauf trägt den Suchstand. Ein abgebrochener
  -- oder nur reservierter Tag verschiebt ihn nicht. Am Ende beginnt die Suche wieder
  -- von vorn, damit früher übersprungene Zeilen mit späterem Nachweis erneut geprüft werden.
  select l.suchstand_zeit, l.suchstand_id into v_ab_zeit, v_ab_id
  from helmut_telemetrie_retention.tageslauf l
  where l.tag < v_tag and l.abgeschlossen_at is not null
  order by l.tag desc limit 1;

  -- Der Altersindex begrenzt das Fenster. Die ID trennt Zeilen gleicher Zeit.
  -- Nur ein abgeschlossener globaler Auftrag derselben Quelle bindet die Zeile.
  with alt as materialized (
    select id, created_at, run_id, source_id, source_category, planned_process, started_at, finished_at
    from public.source_crawl_telemetry
    where created_at >= coalesce(v_ab_zeit, '-infinity'::timestamptz)
      and (v_ab_zeit is null or (created_at, id) > (v_ab_zeit, v_ab_id))
      and created_at < v_zeit - interval '720 hours' and isfinite(created_at)
    order by created_at, id limit 64
  ), kandidat as (
    select a.id from alt a
    join public.helmut_jobs j on j.id = case when a.run_id ~
        '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then a.run_id::uuid end
    where a.planned_process = 'source_fetch' and a.source_category = 'offiziell'
      and a.started_at <= a.finished_at and a.finished_at <= j.finished_at
      and j.job_type = 'source_fetch' and j.status = 'erledigt' and j.tenant_id is null
      and j.lease_owner is null and j.lease_expires_at is null
      and j.payload->'quelle'->>'id' = a.source_id
      and j.payload->'quelle'->>'category' = 'offiziell'
      and coalesce(j.payload->'quelle'->>'type', '') not in ('', 'person')
      and not (j.payload ?| array['politicianId','profileId','tenantId','user_id','mandat','beispielMandate'])
      and not (j.payload->'quelle' ?| array['politicianId','profileId','tenantId','user_id','mandat'])
    order by a.created_at, a.id limit 1
  ), entfernt as (
    delete from public.source_crawl_telemetry t using kandidat k
    where t.id = k.id and t.created_at < clock_timestamp() - interval '720 hours'
      and v_tag = helmut_telemetrie_retention.berliner_fenster(clock_timestamp())
    returning t.id, t.created_at
  ), seitenende as (
    select id, created_at from alt
    where (select count(*) from alt) = 64
    order by created_at desc, id desc limit 1
  )
  select e.id, coalesce(e.created_at, s.created_at), coalesce(e.id, s.id)
    into v_id, v_weiter_zeit, v_weiter_id
  from (select 1) basis
  left join entfernt e on true
  left join seitenende s on true;

  -- Bei einer Löschung hinter der gelöschten Zeile, sonst hinter der vollen
  -- Seite fortsetzen. Löschung und Suchstand werden gemeinsam festgeschrieben.
  update helmut_telemetrie_retention.tageslauf
    set geloescht = case when v_id is null then 0 else 1 end,
        suchstand_zeit = v_weiter_zeit, suchstand_id = v_weiter_id
    where tag = v_tag;

  if v_id is null then return query select 'kein-sicherer-kandidat', 0; return; end if;
  return query select 'geloescht', 1;
end
$$;

create function public.helmut_telemetrie_retention_reserviere()
returns table(grund text, ticket uuid)
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if not helmut_telemetrie_retention.laufdeckung_bestaetigt() then
    return query select 'deckung-unbestaetigt', null::uuid; return;
  end if;
  return query select r.grund, r.ticket from helmut_telemetrie_retention.reserviere() r;
end
$$;

create function public.helmut_telemetrie_retention_ausfuehren(p_ticket uuid)
returns table(grund text, geloescht integer)
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if not helmut_telemetrie_retention.laufdeckung_bestaetigt() then
    return query select 'deckung-unbestaetigt', 0; return;
  end if;
  return query select r.grund, r.geloescht from helmut_telemetrie_retention.ausfuehren(p_ticket) r;
end
$$;

-- Der Host hält deploy.lock über Beobachtung, beide Aufrufe und Quittung.
-- Auch ein brüchiger Transport kann den Wechsel erst nach bestätigtem
-- Entzug am gleichen Advisory Lock fortsetzen. Der Tagesstand bleibt.
create function public.helmut_telemetrie_deploy_sperren()
returns boolean language plpgsql security definer set search_path = pg_catalog as $$
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or not pg_try_advisory_xact_lock(7420261228::bigint) then return false; end if;
  update helmut_telemetrie_retention.tageslauf
    set deploy_widerrufen_at = clock_timestamp()
    where tag = (clock_timestamp() at time zone 'Europe/Berlin')::date
      and deploy_revision is not null and deploy_widerrufen_at is null and abgeschlossen_at is null;
  return true;
end
$$;

create function public.helmut_telemetrie_deploy_reservieren(p_revision text, p_instanz text)
returns table(grund text, ticket uuid) language plpgsql security definer set search_path = pg_catalog as $$
declare
  v_tag date := helmut_telemetrie_retention.berliner_fenster(clock_timestamp());
  v_grund text;
  v_ticket uuid;
begin
  if p_revision is null or p_revision !~ '^[0-9a-f]{40}$'
    or p_instanz is null or p_instanz !~ '^[0-9a-f]{64}$' then
    return query select 'deckung-unbestaetigt', null::uuid; return;
  end if;
  if v_tag is null then return query select 'ausserhalb-fenster', null::uuid; return; end if;
  if not pg_try_advisory_xact_lock(7420261228::bigint) then
    return query select 'verarbeitung-aktiv', null::uuid; return;
  end if;
  if exists (select from helmut_telemetrie_retention.tageslauf where tag = v_tag) then
    return query select 'bereits-reserviert', null::uuid; return;
  end if;
  select r.grund, r.ticket into strict v_grund, v_ticket from helmut_telemetrie_retention.reserviere() r;
  if v_ticket is not null then
    update helmut_telemetrie_retention.tageslauf l
      set deploy_revision = p_revision, deploy_instanz = p_instanz where l.ticket = v_ticket;
  end if;
  return query select v_grund, v_ticket;
end
$$;

create function public.helmut_telemetrie_deploy_ausfuehren(p_ticket uuid, p_revision text, p_instanz text)
returns table(grund text, geloescht integer) language plpgsql security definer set search_path = pg_catalog as $$
begin
  if not pg_try_advisory_xact_lock(7420261228::bigint) then
    return query select 'verarbeitung-aktiv', 0; return;
  end if;
  if not exists (select from helmut_telemetrie_retention.tageslauf
      where tag = helmut_telemetrie_retention.berliner_fenster(clock_timestamp()) and ticket = p_ticket
        and deploy_revision = p_revision and deploy_instanz = p_instanz and deploy_widerrufen_at is null
        and clock_timestamp() < reserviert_at + interval '1 minute') then
    return query select 'ticket-unwirksam', 0; return;
  end if;
  return query select r.grund, r.geloescht from helmut_telemetrie_retention.ausfuehren(p_ticket) r;
end
$$;

revoke all on function public.helmut_telemetrie_deploy_sperren(),
  public.helmut_telemetrie_deploy_reservieren(text, text),
  public.helmut_telemetrie_deploy_ausfuehren(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.helmut_telemetrie_deploy_sperren(),
  public.helmut_telemetrie_deploy_reservieren(text, text),
  public.helmut_telemetrie_deploy_ausfuehren(uuid, text, text) to helmut_telemetrie_deploy;

revoke all on all functions in schema helmut_telemetrie_retention from public, anon, authenticated, service_role;
revoke all on function public.helmut_telemetrie_retention_reserviere() from public, anon, authenticated, service_role;
revoke all on function public.helmut_telemetrie_retention_ausfuehren(uuid) from public, anon, authenticated, service_role;
grant execute on function public.helmut_telemetrie_retention_reserviere() to service_role;
grant execute on function public.helmut_telemetrie_retention_ausfuehren(uuid) to service_role;
revoke all on function public.helmut_betriebsarbeit_beginne(text) from public, anon, authenticated, service_role;
revoke all on function public.helmut_betriebsarbeit_beende(text, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.helmut_betriebsarbeit_beginne(text) to service_role;
grant execute on function public.helmut_betriebsarbeit_beende(text, uuid, uuid) to service_role;

commit;
