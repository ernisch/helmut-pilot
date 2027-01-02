-- Durable, per-mandate barrier. Applying this migration does not retire any mandate.
begin;
set local lock_timeout = '2s';

create schema helmut_loeschschutz;
revoke all on schema helmut_loeschschutz from public, anon, authenticated, service_role;

create table helmut_loeschschutz.sperren (
  mandat_hash bytea primary key,
  vollzogen_at timestamptz
);

create table helmut_loeschschutz.ausfuehrungen (
  ausfuehrung uuid not null,
  mandat_hash bytea not null,
  job_id uuid not null,
  besitzer text not null,
  primary key (ausfuehrung,mandat_hash)
);
create index on helmut_loeschschutz.ausfuehrungen (mandat_hash);

create function helmut_loeschschutz.schluessel(mandat text)
returns bytea language sql immutable strict set search_path = pg_catalog
as $$ select sha256(convert_to(mandat, 'UTF8')) $$;

create function helmut_loeschschutz.sperrschluessel(mandat text)
returns bigint language sql immutable strict set search_path = pg_catalog
as $$ select hashtextextended(mandat, 16351212) $$;

-- Ordinary work of a mandate (writes, enqueue, claim, start, usage rows) takes this key SHARED and never excludes other
-- work. Only the deletion functions take it EXCLUSIVE, as their first lock, so no transaction upgrades shared to exclusive.
-- PostgreSQL queues: once a deletion waits, new try-locks fail (55P03) instead of overtaking it. Writers cannot starve it.
create function helmut_loeschschutz.gesperrt(mandat text)
returns boolean language plpgsql set search_path = pg_catalog as $$
begin
  if current_setting('transaction_isolation') not in ('read committed','read uncommitted') then
    raise exception using errcode = '25001', message = 'mandatsloeschung-isolation';
  end if;
  return exists (select from helmut_loeschschutz.sperren
                 where mandat_hash = helmut_loeschschutz.schluessel(mandat));
end $$;

-- The app stops waiting for an answer, the database does not. Without a limit of its own a deletion could take effect
-- after the app has already reported a failure. Each limit is therefore shorter than the one of its caller.
create function helmut_loeschschutz.sperre_nehmen(mandat text,exklusiv boolean)
returns void language plpgsql set search_path = pg_catalog set lock_timeout = '3s' as $$
begin
  if exklusiv then perform pg_advisory_xact_lock(helmut_loeschschutz.sperrschluessel(mandat));
  else perform pg_advisory_xact_lock_shared(helmut_loeschschutz.sperrschluessel(mandat)); end if;
exception when lock_not_available then
  raise exception 'mandatsloeschung-frist';
end $$;

-- Last step of a function: too late means rollback, nothing remains.
create function helmut_loeschschutz.frist_wahren(beginn timestamptz,frist interval)
returns void language plpgsql set search_path = pg_catalog as $$
begin
  if clock_timestamp() > beginn + frist then raise exception 'mandatsloeschung-frist'; end if;
end $$;

create function helmut_loeschschutz.mandat(tenant text, payload jsonb)
returns text language sql immutable set search_path = pg_catalog
as $$ select coalesce(nullif(tenant, ''), nullif(payload->>'mandatsId', '')) $$;

create table helmut_loeschschutz.entfernte_rohdokumente (id text primary key);
create table helmut_loeschschutz.entfernte_auftraege (job_id uuid primary key);

-- Both current and historical personal source IDs can be rooted in the
-- plain mandate ID or in a retrieval alias. Never decide ownership by name.
create function helmut_loeschschutz.personenreferenzen(quelle text)
returns setof text language sql immutable strict set search_path = pg_catalog as $$
  select distinct left(alias,n-1)
  from (select quelle alias union select substring(quelle from 4) where quelle like 'rp-%') wege
  cross join lateral generate_series(2,length(alias)-4) n
  where substring(alias from n for 5) = '-news'
    and (length(alias)=n+4 or substring(alias from n+5 for 1)='-')
$$;

create function helmut_loeschschutz.fremde_personenreferenz(quelle text,mandat text)
returns boolean language sql set search_path = pg_catalog as $$
  select exists (select from helmut_loeschschutz.personenreferenzen(quelle) refs(id) where refs.id<>mandat
    and (exists (select from public.profiles p where p.id=refs.id) or helmut_loeschschutz.gesperrt(refs.id)))
$$;

-- Current personal sources are generated as "<profile.id>-news". Give a
-- present canonical profile (or its explicit tombstone) precedence for new
-- writes and claims. Historic purge candidates still use all legacy aliases
-- and suspend the purge when a second actual owner cannot be excluded.
create function helmut_loeschschutz.personenreferenz_aktuell(quelle text)
returns setof text language sql set search_path = pg_catalog as $$
  with exakt as (select left(quelle,-5) mandat where quelle like '%-news'
    and (exists (select from public.profiles p where p.id=left(quelle,-5))
      or helmut_loeschschutz.gesperrt(left(quelle,-5))))
  select mandat from exakt
  union all
  select helmut_loeschschutz.personenreferenzen(quelle) where not exists (select from exakt)
$$;

create index helmut_mandatsloeschung_rohstand_schluessel
  on public.helmut_store ((right(id,139)))
  where id ~ '-rohstand-[a-f0-9]{64}-[a-f0-9]{64}$';

-- Runs inside every write, enqueue and claim of an analysis job. Each document ID is looked up on its own through the two
-- indexes. OFFSET 0 keeps the planner from joining the whole of helmut_store instead: it expects 100 IDs per job, and with
-- fresh statistics one full scan looked cheaper than 100 lookups (1.2 s per job in Production on 2027-01-02).
-- The plan does not depend on the IDs, so it is made once per connection.
create function helmut_loeschschutz.rohmandate(typ text, payload jsonb)
returns setof text language plpgsql set search_path = pg_catalog set plan_cache_mode = force_generic_plan as $$
begin
  if typ is distinct from 'document_understanding' or jsonb_typeof(payload->'dokumentIds') is distinct from 'array' then
    return;
  end if;
  return query
    select distinct m from jsonb_array_elements_text(payload->'dokumentIds') r(id)
    cross join lateral (
      select d.source_id from public.raw_documents d where d.id=r.id and d.source_type='person'
      union all
      select s.data->'dokument'->>'source_id' from public.helmut_store s
      where right(s.id,139) = '-rohstand-' || substring(r.id from 4) || '-' || (payload->'quellenstaende'->>r.id)
        and s.id ~ '-rohstand-[a-f0-9]{64}-[a-f0-9]{64}$'
        and s.data->'dokument'->>'source_type'='person' and s.data->'dokument'->>'id'=r.id
      offset 0
    ) quellen
    cross join lateral helmut_loeschschutz.personenreferenz_aktuell(quellen.source_id) m;
end $$;

-- Same strings as the jsonb operator "?" accepts, so that removed documents are looked up by key, not read in full.
create function helmut_loeschschutz.dokumentkennungen(wert jsonb)
returns setof text language sql immutable set search_path = pg_catalog as $$
  select e#>>'{}' from jsonb_array_elements(case jsonb_typeof(wert) when 'array' then wert
    when 'object' then (select jsonb_agg(k) from jsonb_object_keys(wert) k)
    when 'string' then jsonb_build_array(wert) end) e
  where jsonb_typeof(e)='string'
$$;

-- Job row triggers cover both enqueue variants, both normal claims and the
-- separate due-source claim without changing their order or selection policy.
create function helmut_loeschschutz.auftrag_schuetzen()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  direkt text := helmut_loeschschutz.mandat(new.tenant_id, new.payload);
  mandat text;
  claim boolean := false;
begin
  if tg_op = 'UPDATE' then
    claim := new.status = 'laeuft' and
      (old.status <> 'laeuft' or old.lease_owner is distinct from new.lease_owner
        or old.attempts is distinct from new.attempts);
  end if;
  if nullif(new.tenant_id,'') is not null and nullif(new.payload->>'mandatsId', '') is not null
      and new.tenant_id <> new.payload->>'mandatsId' then
    raise exception using errcode = '23514', message = 'mandatsbindung-abweichend';
  end if;
  if tg_op = 'INSERT' or claim then
    for mandat in
      select id from (select direkt id union select helmut_loeschschutz.rohmandate(new.job_type,new.payload)) refs
      where id is not null order by id
    loop
      if not pg_try_advisory_xact_lock_shared(helmut_loeschschutz.sperrschluessel(mandat)) then
        if claim then return null; end if;
        raise exception using errcode = '55P03', message = 'mandatsloeschung-sperrkonflikt';
      end if;
      if helmut_loeschschutz.gesperrt(mandat) then
        if claim then return null; end if;
        -- A shared analysis with an affected input must never be treated as
        -- a deleted mandate job by the caller.
        if direkt = mandat then raise exception 'mandatsloeschung-gesperrt'; end if;
        raise exception 'analyse-eingang-mandatsgesperrt';
      end if;
    end loop;
    if new.job_type = 'document_understanding' and exists (
        select from helmut_loeschschutz.dokumentkennungen(new.payload->'dokumentIds') k
        where exists (select from helmut_loeschschutz.entfernte_rohdokumente r where r.id = k offset 0) and not exists (
          select from public.raw_documents d where d.id = k and d.source_type is distinct from 'person' offset 0)) then
      if claim then return null; end if;
      raise exception 'analyse-eingang-mandatsgesperrt';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.status = 'wartend' and (
      helmut_loeschschutz.gesperrt(direkt) or (new.job_type='document_understanding' and exists (
        select from helmut_loeschschutz.rohmandate(new.job_type,new.payload) m
        where helmut_loeschschutz.gesperrt(m)))) then
    new.status := 'fehlgeschlagen';
    new.finished_at := clock_timestamp();
    new.last_error := 'mandatsloeschung';
    new.lease_expires_at := null;
    new.lease_owner := null;
  end if;
  if direkt is null and jsonb_typeof(new.payload->'beispielMandate') = 'array' then
    -- Samples do not contribute to shared source identity. Stop collecting
    -- them. On updates keep only samples already in the current locked row.
    if tg_op = 'INSERT' then
      new.payload := new.payload - 'beispielMandate';
    else
      new.payload := jsonb_set(new.payload,'{beispielMandate}',(
        select coalesce(jsonb_agg(id order by nr),'[]'::jsonb)
        from jsonb_array_elements_text(new.payload->'beispielMandate') with ordinality as x(id,nr)
        where old.payload->'beispielMandate' ? id and not helmut_loeschschutz.gesperrt(id)
      ));
    end if;
  end if;
  return new;
end $$;

create trigger helmut_mandatsloeschung_auftrag
before insert or update on public.helmut_jobs
for each row execute function helmut_loeschschutz.auftrag_schuetzen();

-- The original by-id routine assumes its UPDATE always returns a row.
-- Keep it and its lease contract, and translate trigger suppression explicitly.
alter function public.helmut_claim_job_by_id(uuid,text,bigint) set schema helmut_loeschschutz;
create function public.helmut_claim_job_by_id(p_job_id uuid,p_owner text,p_lease_ms bigint default 300000)
returns table(uebernommen boolean,grund text,id uuid,job_type text,tenant_id text,
              payload jsonb,attempts integer,max_attempts integer,lease_expires_at timestamptz)
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if exists (select from helmut_loeschschutz.entfernte_auftraege e where e.job_id = p_job_id) then
    return query select false,'bereits-geloescht'::text,p_job_id,null::text,null::text,
                        null::jsonb,null::integer,null::integer,null::timestamptz;
    return;
  end if;
  return query
    select case when r.id is null and r.uebernommen then false else r.uebernommen end,
           case when r.id is null and r.uebernommen then 'gesperrt' else r.grund end,
           r.id, r.job_type, r.tenant_id, r.payload, r.attempts, r.max_attempts, r.lease_expires_at
    from helmut_loeschschutz.helmut_claim_job_by_id(p_job_id,p_owner,p_lease_ms) r;
end $$;
revoke all on function public.helmut_claim_job_by_id(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.helmut_claim_job_by_id(uuid,text,bigint) to service_role;

create function public.helmut_mandatsarbeit_start(p_job uuid,p_besitzer text,p_ausfuehrung uuid,p_mandat text,p_versuch integer)
returns text language plpgsql security definer set search_path = pg_catalog as $$
declare
  beginn constant timestamptz := clock_timestamp();
  job public.helmut_jobs%rowtype;
  mandat text;
  mandate text[];
begin
  if p_job is null or p_ausfuehrung is null or nullif(p_besitzer, '') is null or coalesce(p_versuch,0) < 1 then
    raise exception 'mandatsarbeit-parameter';
  end if;
  select * into job from public.helmut_jobs j where j.id = p_job and j.status = 'laeuft'
    and j.lease_owner = p_besitzer and j.attempts = p_versuch and j.lease_expires_at > clock_timestamp();
  if not found or helmut_loeschschutz.mandat(job.tenant_id,job.payload) is distinct from p_mandat then
    return 'lease-unbestaetigt';
  end if;
  select array(select id from (select p_mandat id union
    select helmut_loeschschutz.rohmandate(job.job_type,job.payload)) refs where id is not null order by id)
    into mandate;
  if cardinality(mandate) = 0 then return 'geteilt'; end if;
  foreach mandat in array mandate loop
    perform helmut_loeschschutz.sperre_nehmen(mandat,false);
    if helmut_loeschschutz.gesperrt(mandat) then
      return case when p_mandat = mandat then 'gesperrt' else 'analyse-eingang-mandatsgesperrt' end;
    end if;
  end loop;
  if not exists (select from public.helmut_jobs j where j.id = p_job and j.status = 'laeuft'
      and j.lease_owner = p_besitzer and j.attempts = p_versuch and j.lease_expires_at > clock_timestamp()) then
    return 'lease-unbestaetigt';
  end if;
  insert into helmut_loeschschutz.ausfuehrungen
    select p_ausfuehrung,helmut_loeschschutz.schluessel(id),p_job,p_besitzer from unnest(mandate) id;
  perform helmut_loeschschutz.frist_wahren(beginn,'4s');
  return 'begonnen';
end $$;

create function public.helmut_mandatsarbeit_ende(p_job uuid,p_besitzer text,p_ausfuehrung uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog as $$
begin
  delete from helmut_loeschschutz.ausfuehrungen
  where ausfuehrung = p_ausfuehrung and job_id = p_job and besitzer = p_besitzer;
  return found;
end $$;

create function public.helmut_mandatsloeschung_sperren(p_mandat text,p_store text)
returns text language plpgsql security definer set search_path = pg_catalog as $$
declare
  beginn constant timestamptz := clock_timestamp();
  konflikt text;
  roh_ids text[];
begin
  if nullif(btrim(p_mandat), '') is null or length(p_mandat) > 200 then
    raise exception 'mandatsloeschung-kennung-ungueltig';
  end if;
  if p_store is null or p_store !~ '^[a-zA-Z0-9_-]{1,100}$' or strpos(p_store,'-p-') > 0 then
    raise exception 'mandatsloeschung-store-ungueltig';
  end if;
  perform helmut_loeschschutz.sperre_nehmen(p_mandat,true);
  roh_ids := helmut_loeschschutz.persoenliche_roh_ids(p_mandat);
  konflikt := helmut_loeschschutz.quellenkonflikt(p_mandat,roh_ids,
    helmut_loeschschutz.persoenliche_fassungen(p_mandat,p_store),p_store);
  if konflikt is not null then return konflikt; end if;
  insert into helmut_loeschschutz.sperren (mandat_hash)
  values (helmut_loeschschutz.schluessel(p_mandat)) on conflict do nothing;
  -- Remove blocked waiting jobs from every priority scan. Already running
  -- leases are left to their owners. Their actual work is still accounted for.
  update public.helmut_jobs j set status = 'wartend' where j.status = 'wartend' and (
    j.tenant_id = p_mandat or (nullif(j.tenant_id,'') is null and j.payload->>'mandatsId' = p_mandat)
    or (j.job_type='document_understanding' and j.payload->'dokumentIds' ?| roh_ids
      and j.payload->'dokumentIds' <@ to_jsonb(roh_ids)));
  perform helmut_loeschschutz.frist_wahren(beginn,'7s');
  return 'gesperrt';
end $$;

create function public.helmut_mandatsloeschung_gesperrte(p_mandate text[])
returns text[] language sql security definer set search_path = pg_catalog as $$
  select coalesce(array_agg(id order by id),'{}'::text[])
  from (select distinct id from unnest(p_mandate) as p(id)) m
  where helmut_loeschschutz.gesperrt(id)
$$;

create function helmut_loeschschutz.warteschlange(p_mandat text, p_purge boolean default false)
returns jsonb language plpgsql security invoker set search_path = pg_catalog as $$
declare
  laufend integer;
  geloescht integer;
  dlq integer;
  ziel uuid[];
begin
  if nullif(btrim(p_mandat), '') is null then raise exception 'mandatsloeschung-kennung-fehlt'; end if;
  perform helmut_loeschschutz.sperre_nehmen(p_mandat,true);
  if not helmut_loeschschutz.gesperrt(p_mandat) then return jsonb_build_object('status','nicht-gesperrt'); end if;
  select count(*) into laufend from helmut_loeschschutz.ausfuehrungen
    where mandat_hash = helmut_loeschschutz.schluessel(p_mandat);
  -- Never treat an expired lease as proof that a handler has actually stopped.
  if laufend > 0 or exists (select from public.helmut_jobs j
      where j.status = 'laeuft' and (j.tenant_id = p_mandat
        or (nullif(j.tenant_id,'') is null and j.payload->>'mandatsId' = p_mandat)
        or p_mandat in (select helmut_loeschschutz.rohmandate(j.job_type,j.payload)))) then
    return jsonb_build_object('status','wartet');
  end if;
  if not p_purge then return jsonb_build_object('status','bereit'); end if;
  select array(select j.id from public.helmut_jobs j
    where j.tenant_id = p_mandat or (nullif(j.tenant_id,'') is null and j.payload->>'mandatsId' = p_mandat)
    order by j.id for update) into ziel;
  delete from public.helmut_quellen_dlq where job_id = any(ziel);
  get diagnostics dlq = row_count;
  delete from public.helmut_jobs where id = any(ziel);
  get diagnostics geloescht = row_count;
  if exists (select from public.helmut_job_outbox where job_id = any(ziel))
      or exists (select from public.helmut_quellen_dlq where job_id = any(ziel))
      or exists (select from public.helmut_jobs where id = any(ziel)) then
    raise exception 'mandatsloeschung-queue-rest';
  end if;
  return jsonb_build_object('status','bereinigt','auftraege',geloescht,'quarantaene',dlq);
end $$;

create function public.helmut_mandatsloeschung_warteschlange(p_mandat text)
returns jsonb language sql security definer set search_path = pg_catalog
as $$ select helmut_loeschschutz.warteschlange(p_mandat,false) $$;

create function helmut_loeschschutz.bestehe_schreibfreigabe(mandat text)
returns void language plpgsql set search_path = pg_catalog as $$
begin
  if nullif(mandat,'') is null then return; end if;
  if not pg_try_advisory_xact_lock_shared(helmut_loeschschutz.sperrschluessel(mandat)) then
    raise exception using errcode = '55P03', message = 'mandatsloeschung-sperrkonflikt';
  end if;
  if helmut_loeschschutz.gesperrt(mandat) then
    raise exception using errcode = 'P0001', message = 'mandatsloeschung-gesperrt';
  end if;
end $$;

create function helmut_loeschschutz.plan_bereinigen(alt jsonb, mandat text)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
  auftraege jsonb;
  vorher_cursor integer := (alt->>'cursor')::integer;
  cursor_neu integer;
  tagesplan jsonb := alt->'tagesplan';
begin
  -- Keep the order and original due dates of every other job. Cursor positions
  -- already passed stay passed even when an earlier private job is removed.
  select coalesce(jsonb_agg(case when item->'payload'->'beispielMandate' ? mandat
      then jsonb_set(item,'{payload,beispielMandate}',(item->'payload'->'beispielMandate') - mandat)
      else item end order by nr),'[]'::jsonb),
      count(*) filter (where nr <= vorher_cursor)
    into auftraege,cursor_neu
    from jsonb_array_elements(alt->'auftraege') with ordinality as p(item,nr)
    where helmut_loeschschutz.mandat(item->>'tenantId',item->'payload') is distinct from mandat;
  if tagesplan->'zuteilung' ? mandat then
    tagesplan := jsonb_set(tagesplan,'{zuteilung}',(tagesplan->'zuteilung') - mandat);
  end if;
  if tagesplan->'reihenfolge' ? mandat then
    tagesplan := jsonb_set(tagesplan,'{reihenfolge}',(tagesplan->'reihenfolge') - mandat);
  end if;
  if auftraege = alt->'auftraege' and tagesplan = alt->'tagesplan' then return alt; end if;
  return alt || jsonb_build_object('auftraege',auftraege,'tagesplan',tagesplan,'cursor',cursor_neu,
    'zustand',case when cursor_neu = jsonb_array_length(auftraege) then 'fertig' else 'offen' end,
    'manifestHash',encode(sha256(convert_to(public.helmut_quellenfassung_json(
      jsonb_build_array(alt->'tag',auftraege,tagesplan)), 'UTF8')),'hex'));
end $$;

create function helmut_loeschschutz.privater_schreiber()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  row_data jsonb := to_jsonb(new);
  mandat text;
begin
  if tg_table_name = 'raw_documents' then
    if row_data->>'source_type' = 'person' then
      for mandat in select helmut_loeschschutz.personenreferenz_aktuell(row_data->>'source_id') order by 1
      loop
        perform helmut_loeschschutz.bestehe_schreibfreigabe(mandat);
      end loop;
    end if;
  else
    perform helmut_loeschschutz.bestehe_schreibfreigabe(row_data->>tg_argv[0]);
  end if;
  return new;
end $$;

create function helmut_loeschschutz.mandatstabellen()
returns text[] language sql immutable set search_path = pg_catalog as $$
  select array['mandate_profiles','briefings','decisions','matching_results','matching_runs',
    'profile_embeddings','office_outputs','matching_weights','topic_memory','interactions','user_notes',
    'daily_tasks','communication_drafts','political_items','personalized_recommendations','priority_changes']
$$;

do $$
declare name text;
begin
  foreach name in array helmut_loeschschutz.mandatstabellen()
  loop
    execute format('create trigger helmut_mandatsloeschung_schreiber before insert or update on public.%I
      for each row execute function helmut_loeschschutz.privater_schreiber(%L)',name,'user_id');
  end loop;
end $$;

create trigger helmut_mandatsloeschung_schreiber before insert or update on public.profiles
for each row execute function helmut_loeschschutz.privater_schreiber('id');
create trigger helmut_mandatsloeschung_schreiber before insert or update on public.raw_documents
for each row execute function helmut_loeschschutz.privater_schreiber('');

create function helmut_loeschschutz.kosten_schuetzen()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  daten jsonb := to_jsonb(new);
  mandat text;
  feld text;
  felder constant text[] := array['tenant_id','profile_id','politician_id','user_id'];
begin
  for mandat in select distinct daten->>k from unnest(felder) k where daten->>k is not null order by 1
  loop
    perform pg_advisory_xact_lock_shared(helmut_loeschschutz.sperrschluessel(mandat));
    if helmut_loeschschutz.gesperrt(mandat) then
      foreach feld in array felder loop
        if daten->>feld = mandat then new := jsonb_populate_record(new,jsonb_build_object(feld,null)); end if;
      end loop;
      new := jsonb_populate_record(new,'{"run_id":null,"error":null}'::jsonb);
    end if;
  end loop;
  return new;
end $$;

create function helmut_loeschschutz.kosten_entkoppeln(mandat text)
returns boolean language plpgsql set search_path = pg_catalog as $$
declare
  setze text;
  filter text;
  rest boolean;
begin
  -- The W-2 columns are additive and may be absent from an older deployment.
  select string_agg(case when attname in ('error','run_id') then format('%I=null',attname)
    else format('%1$I=nullif(%1$I,$1)',attname) end, ','),
    string_agg(format('%I=$1',attname),' or ') filter (where attname not in ('error','run_id'))
    into setze,filter
    from pg_attribute where attrelid='public.llm_usage'::regclass and not attisdropped
      and attname in ('tenant_id','profile_id','politician_id','user_id','error','run_id');
  if filter is null then raise exception 'mandatsloeschung-kostenschema'; end if;
  execute 'update public.llm_usage set ' || setze || ' where ' || filter using mandat;
  execute 'select exists (select from public.llm_usage where ' || filter || ')' into rest using mandat;
  return not rest;
end $$;
create trigger helmut_mandatsloeschung_kosten before insert or update on public.llm_usage
for each row execute function helmut_loeschschutz.kosten_schuetzen();

create function helmut_loeschschutz.plan_mandate(plan jsonb)
returns setof text language sql set search_path = pg_catalog as $$
  select refs.id from (
    select helmut_loeschschutz.mandat(j->>'tenantId',j->'payload') id
      from jsonb_array_elements(plan->'auftraege') j
    union select jsonb_object_keys(nullif(plan->'tagesplan'->'zuteilung','null'::jsonb))
    union select jsonb_array_elements_text(i->'payload'->'beispielMandate')
      from jsonb_array_elements(plan->'auftraege') i
    union select jsonb_array_elements_text(plan->'tagesplan'->'reihenfolge')
  ) refs where refs.id is not null
$$;

create function helmut_loeschschutz.blob_eigentuemer(item jsonb)
returns setof text language sql immutable set search_path = pg_catalog as $$
  select distinct id from unnest(array[item->>'politicianId',item->>'profileId',item->>'user_id']) id
  where nullif(id,'') is not null
$$;

create function helmut_loeschschutz.blob_personenquelle(item jsonb)
returns text language sql immutable set search_path = pg_catalog as $$
  select case when item->>'sourceType'='person' or item->>'sourceType' is null then item->>'sourceId' end
$$;

-- An unchanged entry is found by hash. Only the others need the containment test, which reads the whole old array each time.
create function helmut_loeschschutz.eintraege(liste jsonb)
returns setof jsonb language sql immutable set search_path = pg_catalog as $$
  select jsonb_array_elements(case when jsonb_typeof(liste)='array' then liste end)
$$;

create function helmut_loeschschutz.storeschuetzen()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  mandat text;
  daten_vorher jsonb := '{}'::jsonb;
  neu jsonb;
  alt jsonb;
  eintrag jsonb;
begin
  if tg_op = 'UPDATE' then daten_vorher := old.data; end if;
  if strpos(new.id,'-p-') > 0 then
    perform helmut_loeschschutz.bestehe_schreibfreigabe(substring(new.id from strpos(new.id,'-p-')+3));
    return new;
  end if;
  if new.id ~ '-quellenplan-[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    -- Cursor-only changes carry no new data. Removal can shorten the array
    -- and strip a sample without changing any other mandate's allocation.
    if new.data->'auftraege' is not distinct from daten_vorher->'auftraege'
        and new.data->'tagesplan' is not distinct from daten_vorher->'tagesplan' then
      return new;
    end if;
    for mandat in select id from
        helmut_loeschschutz.plan_mandate(new.data) id
        except select id from helmut_loeschschutz.plan_mandate(daten_vorher) id
        order by id
    loop
      perform helmut_loeschschutz.bestehe_schreibfreigabe(mandat);
    end loop;
    return new;
  end if;
  if new.id ~ '-rohstand-[a-f0-9]{64}-[a-f0-9]{64}$' then
    if new.data->'dokument'->>'source_type' = 'person' then
      for mandat in select helmut_loeschschutz.personenreferenz_aktuell(new.data->'dokument'->>'source_id') order by 1
      loop
        perform helmut_loeschschutz.bestehe_schreibfreigabe(mandat);
      end loop;
    end if;
    return new;
  end if;
  if new.id like '%-auth' then
    foreach mandat in array array['users','assignments','dailyInputs','auditEvents','systemErrors'] loop
      if new.data->mandat is distinct from daten_vorher->mandat then
        for eintrag in select item from jsonb_array_elements(new.data->mandat) item
          where case when item in (select helmut_loeschschutz.eintraege(daten_vorher->mandat)) then false
            else not coalesce(daten_vorher->mandat @> jsonb_build_array(item),false) end
        loop
          if eintrag->>'politicianId' is not null then
            perform helmut_loeschschutz.bestehe_schreibfreigabe(eintrag->>'politicianId');
          elsif mandat = 'systemErrors' and eintrag->>'scope' = 'pipeline' then
            perform helmut_loeschschutz.bestehe_schreibfreigabe(eintrag->>'userId');
          end if;
        end loop;
      end if;
    end loop;
    return new;
  end if;
  foreach mandat in array array['profiles','mandateProfiles'] loop
    if new.data->mandat is distinct from daten_vorher->mandat then
      for neu in select jsonb_build_object('id',k,'wert',v) from jsonb_each(new.data->mandat) as s(k,v)
        where v is distinct from daten_vorher->mandat->k
      loop
        perform helmut_loeschschutz.bestehe_schreibfreigabe(neu->>'id');
      end loop;
    end if;
  end loop;
  neu := new.data->'rawItems';
  alt := daten_vorher->'rawItems';
  if neu is distinct from alt then
    for eintrag in select item from jsonb_array_elements(neu) item
      where (item ?| array['politicianId','profileId','user_id']
        or item->>'sourceType' = 'person' or item->>'sourceId' like '%-news%')
        and case when item in (select helmut_loeschschutz.eintraege(alt)) then false
          else not coalesce(alt @> jsonb_build_array(item),false) end
    loop
      for mandat in select id from (
        select helmut_loeschschutz.blob_eigentuemer(eintrag) id
        union
        select helmut_loeschschutz.personenreferenz_aktuell(helmut_loeschschutz.blob_personenquelle(eintrag))
      ) bezug order by id
      loop
        perform helmut_loeschschutz.bestehe_schreibfreigabe(mandat);
      end loop;
    end loop;
  end if;
  return new;
end $$;

create trigger helmut_mandatsloeschung_storeschutz before insert or update of data on public.helmut_store
for each row execute function helmut_loeschschutz.storeschuetzen();

-- Plans are re-bound by the canonical digest in the same transaction. Source
-- acquisition and the allocated budget of fellow mandates are left in place.
create function helmut_loeschschutz.persoenliche_roh_ids(mandat text)
returns text[] language sql set search_path = pg_catalog as $$
  select array(select r.id from public.raw_documents r
    where r.source_type='person' and mandat in (select helmut_loeschschutz.personenreferenzen(r.source_id)) order by r.id)
$$;

create function helmut_loeschschutz.persoenliche_fassungen(mandat text, store text)
returns text[] language sql set search_path = pg_catalog as $$
  select array(select s.id from public.helmut_store s
    where s.id ~ ('^' || store || '-rohstand-[a-f0-9]{64}-[a-f0-9]{64}$')
      and s.data->'dokument'->>'source_type'='person'
      and mandat in (select helmut_loeschschutz.personenreferenzen(s.data->'dokument'->>'source_id')) order by s.id)
$$;

create function helmut_loeschschutz.quellenkonflikt(mandat text, roh_ids text[], fassungen text[], store text)
returns text language plpgsql set search_path = pg_catalog as $$
begin
  if exists (select from public.raw_documents where id=any(roh_ids)
        and helmut_loeschschutz.fremde_personenreferenz(source_id,mandat))
      or exists (select from public.helmut_store where id=any(fassungen)
        and helmut_loeschschutz.fremde_personenreferenz(data->'dokument'->>'source_id',mandat)) then
    return 'quellenbesitz-unklar';
  end if;
  if exists (select from public.helmut_store s, lateral jsonb_array_elements(s.data->'rawItems') i
      where s.id=store and (
        (mandat in (select helmut_loeschschutz.blob_eigentuemer(i)) and
          exists (select from helmut_loeschschutz.blob_eigentuemer(i) as id where id<>mandat))
        or (mandat in (select helmut_loeschschutz.personenreferenzen(helmut_loeschschutz.blob_personenquelle(i))) and
          (exists (select from helmut_loeschschutz.blob_eigentuemer(i) as id where id<>mandat)
            or helmut_loeschschutz.fremde_personenreferenz(helmut_loeschschutz.blob_personenquelle(i),mandat))))) then
    return 'quellenbesitz-unklar';
  end if;
  if exists (select from public.ko_document_links where raw_document_id = any(roh_ids))
      or exists (select from public.helmut_ko_quellenfassungen where raw_source_version_id = any(fassungen))
      or exists (select from public.helmut_store s where s.id ~ ('^' || store || '-rohstand-[a-f0-9]{64}-[a-f0-9]{64}$')
        and s.data->'dokument'->>'id'=any(roh_ids) and not s.id=any(fassungen)) then
    return 'quellenherkunft-der-ablagen-offen';
  end if;
  if exists (select from public.helmut_jobs j where j.job_type='document_understanding'
      and j.payload->'dokumentIds' ?| roh_ids and
        (not j.payload->'dokumentIds' <@ to_jsonb(roh_ids) or
         coalesce(helmut_loeschschutz.mandat(j.tenant_id,j.payload),mandat) <> mandat))
      or exists (select from public.helmut_jobs j join public.helmut_store s on s.id=any(fassungen)
         where j.job_type='document_understanding' and j.payload->'dokumentIds' ? (s.data->'dokument'->>'id')
           and not s.data->'dokument'->>'id'=any(roh_ids)
           and (j.payload->'quellenstaende'->>(s.data->'dokument'->>'id') is null
             or j.payload->'quellenstaende'->>(s.data->'dokument'->>'id') = s.data->>'quellenHash')) then
    return 'geteilte-analysen-der-quellen-offen';
  end if;
  return null;
end $$;

create function public.helmut_mandatsloeschung_plaene(p_mandat text,p_store text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  anzahl integer;
  konflikt text;
begin
  if p_store is null or p_store !~ '^[a-zA-Z0-9_-]{1,100}$' or strpos(p_store,'-p-') > 0 then
    raise exception 'mandatsloeschung-store-ungueltig';
  end if;
  perform helmut_loeschschutz.sperre_nehmen(p_mandat,true);
  if not helmut_loeschschutz.gesperrt(p_mandat) then return jsonb_build_object('status','nicht-gesperrt'); end if;
  konflikt := helmut_loeschschutz.quellenkonflikt(p_mandat,helmut_loeschschutz.persoenliche_roh_ids(p_mandat),
    helmut_loeschschutz.persoenliche_fassungen(p_mandat,p_store),p_store);
  if konflikt is not null then return jsonb_build_object('status',konflikt); end if;
  update public.helmut_store s set data = helmut_loeschschutz.plan_bereinigen(s.data,p_mandat)
    where s.id ~ ('^' || p_store || '-quellenplan-[0-9]{4}-[0-9]{2}-[0-9]{2}$')
      and s.data is distinct from helmut_loeschschutz.plan_bereinigen(s.data,p_mandat);
  get diagnostics anzahl = row_count;
  if exists (select from public.helmut_store s
      where s.id ~ ('^' || p_store || '-quellenplan-[0-9]{4}-[0-9]{2}-[0-9]{2}$')
        and s.data is distinct from helmut_loeschschutz.plan_bereinigen(s.data,p_mandat)) then
    raise exception 'mandatsloeschung-planrest';
  end if;
  return jsonb_build_object('status','bereinigt','plaene',anzahl);
end $$;

revoke all on function public.helmut_mandatsloeschung_plaene(text,text) from public,anon,authenticated;
grant execute on function public.helmut_mandatsloeschung_plaene(text,text) to service_role;

create function helmut_loeschschutz.quellenablage_schuetzen()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  daten jsonb := to_jsonb(new);
  job text;
  quelle text;
  mandat text;
  entfernt boolean;
  existiert boolean;
begin
  if tg_table_name = 'source_crawl_telemetry' then
    job := daten->>'run_id';
    quelle := daten->>'source_id';
  else
    job := substring(new.id from '-quellenfaelligkeit-([a-f0-9-]{36})$');
  end if;
  if job ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
    select exists (select from helmut_loeschschutz.entfernte_auftraege where job_id = job::uuid),
      j.id is not null, helmut_loeschschutz.mandat(j.tenant_id,j.payload)
      into entfernt,existiert,mandat
      from (values (job::uuid)) bindung(id) left join public.helmut_jobs j on j.id=bindung.id;
    if entfernt then raise exception 'mandatsloeschung-gesperrt'; end if;
    if tg_table_name = 'helmut_store' and not existiert then
      raise exception 'quellenbeleg-auftrag-fehlt';
    end if;
  end if;
  perform helmut_loeschschutz.bestehe_schreibfreigabe(mandat);
  if mandat is null and daten->>'source_category' = 'profil' then
    for mandat in select helmut_loeschschutz.personenreferenz_aktuell(quelle) order by 1 loop
      perform helmut_loeschschutz.bestehe_schreibfreigabe(mandat);
    end loop;
  end if;
  return new;
end $$;

create trigger helmut_mandatsloeschung_quellenzeiten
before insert or update on public.source_crawl_telemetry
for each row execute function helmut_loeschschutz.quellenablage_schuetzen();
create trigger helmut_mandatsloeschung_quellenbeleg
before insert or update on public.helmut_store
for each row when (new.id ~ '-quellenfaelligkeit-[a-f0-9-]{36}$')
execute function helmut_loeschschutz.quellenablage_schuetzen();

create function public.helmut_mandatsloeschung_vollzug(p_mandat text,p_store text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  jobs uuid[];
  analyse_jobs uuid[];
  queue jsonb;
  roh_ids text[];
  fassungen text[];
  dat jsonb;
  tabelle text;
  rest boolean;
  konflikt text;
begin
  -- Same transaction for exact queue rows, their receipts and the cost readback.
  if p_store is null or p_store !~ '^[a-zA-Z0-9_-]{1,100}$' or strpos(p_store,'-p-') > 0 then
    raise exception 'mandatsloeschung-store-ungueltig';
  end if;
  perform helmut_loeschschutz.sperre_nehmen(p_mandat,true);
  queue := helmut_loeschschutz.warteschlange(p_mandat,false);
  if queue->>'status' <> 'bereit' then return queue; end if;
  if exists (select from public.helmut_store where id = p_store || '-p-' || p_mandat)
      or exists (select from public.profiles where id = p_mandat) then
    return jsonb_build_object('status','mandatsdaten-verblieben');
  end if;
  foreach tabelle in array helmut_loeschschutz.mandatstabellen() loop
    execute format('select exists (select from public.%I where user_id = $1)',tabelle) into rest using p_mandat;
    if rest then return jsonb_build_object('status','mandatsdaten-verblieben'); end if;
  end loop;
  select s.data into dat from public.helmut_store s where s.id=p_store for update;
  if dat->'profiles' ? p_mandat or dat->'mandateProfiles' ? p_mandat then
    return jsonb_build_object('status','mandatsdaten-verblieben');
  end if;

  roh_ids := helmut_loeschschutz.persoenliche_roh_ids(p_mandat);
  fassungen := helmut_loeschschutz.persoenliche_fassungen(p_mandat,p_store);
  perform 1 from public.raw_documents where id=any(roh_ids) order by id for update;
  perform 1 from public.helmut_store where id=any(fassungen) order by id for update;
  -- Keep independently archived sources and shared evidence byte-for-byte.
  -- Unresolved mixed provenance is detected before profile removal and again here.
  konflikt := helmut_loeschschutz.quellenkonflikt(p_mandat,roh_ids,fassungen,p_store);
  if konflikt is not null then return jsonb_build_object('status',konflikt); end if;
  update public.helmut_store s set data = jsonb_set(s.data,'{rawItems}',(
    select coalesce(jsonb_agg(item order by nr),'[]'::jsonb)
    from jsonb_array_elements(s.data->'rawItems') with ordinality as x(item,nr)
    where p_mandat not in (select helmut_loeschschutz.blob_eigentuemer(item))
      and p_mandat not in (select helmut_loeschschutz.personenreferenzen(helmut_loeschschutz.blob_personenquelle(item)))
  )) where s.id=p_store and exists (
    select from jsonb_array_elements(s.data->'rawItems') item
    where p_mandat in (select helmut_loeschschutz.blob_eigentuemer(item))
      or p_mandat in (select helmut_loeschschutz.personenreferenzen(helmut_loeschschutz.blob_personenquelle(item)))
  );
  select array(select j.id from public.helmut_jobs j where j.job_type='document_understanding'
    and j.payload->'dokumentIds' ?| roh_ids and j.payload->'dokumentIds' <@ to_jsonb(roh_ids)
    and coalesce(helmut_loeschschutz.mandat(j.tenant_id,j.payload),p_mandat) = p_mandat
    order by j.id for update) into analyse_jobs;
  insert into helmut_loeschschutz.entfernte_rohdokumente select unnest(roh_ids) on conflict do nothing;
  delete from public.helmut_store where id=any(fassungen);

  select array(select j.id from public.helmut_jobs j where j.tenant_id = p_mandat
    or (nullif(j.tenant_id,'') is null and j.payload->>'mandatsId' = p_mandat) order by j.id for update) into jobs;
  jobs := jobs || analyse_jobs;
  insert into helmut_loeschschutz.entfernte_auftraege select unnest(jobs) on conflict do nothing;
  delete from public.helmut_store where id = any(array(
    select p_store || '-quellenfaelligkeit-' || id from unnest(jobs) id));
  delete from public.source_crawl_telemetry where
    (source_category='profil' and p_mandat in (select helmut_loeschschutz.personenreferenzen(source_id))
      and not helmut_loeschschutz.fremde_personenreferenz(source_id,p_mandat))
    or (run_id = any(jobs::text[]) and source_category='profil');

  -- Shared source requests remain queued. Older jobs may carry a sample of
  -- requesting mandates, which is not part of the actual request identity.
  update public.helmut_jobs j set payload = jsonb_set(payload,'{beispielMandate}',(payload->'beispielMandate') - p_mandat)
    where j.tenant_id is null and j.payload->'beispielMandate' ? p_mandat;

  if not helmut_loeschschutz.kosten_entkoppeln(p_mandat) then
    raise exception 'mandatsloeschung-kostenrest';
  end if;
  queue := helmut_loeschschutz.warteschlange(p_mandat,true);
  if queue->>'status' <> 'bereinigt' then raise exception 'mandatsloeschung-queue-nicht-bereit'; end if;
  delete from public.helmut_quellen_dlq where job_id=any(analyse_jobs);
  delete from public.helmut_jobs where id=any(analyse_jobs);
  delete from public.raw_documents where id=any(roh_ids);
  if exists (select from public.helmut_jobs j where id=any(jobs)
      or helmut_loeschschutz.mandat(j.tenant_id,j.payload)=p_mandat)
      or exists (select from public.helmut_quellen_dlq where job_id=any(jobs))
      or exists (select from public.helmut_job_outbox where job_id=any(jobs))
      or exists (select from public.helmut_store s where s.id=any(fassungen)
        or s.id=any(array(select p_store || '-quellenfaelligkeit-' || id from unnest(jobs) id)))
      or cardinality(helmut_loeschschutz.persoenliche_roh_ids(p_mandat)) > 0
      or cardinality(helmut_loeschschutz.persoenliche_fassungen(p_mandat,p_store)) > 0
      or exists (select from public.source_crawl_telemetry where source_category='profil' and run_id=any(jobs::text[]))
      or exists (select from public.helmut_store s where s.id=p_store and exists (
        select from jsonb_array_elements(s.data->'rawItems') item
        where p_mandat in (select helmut_loeschschutz.blob_eigentuemer(item))
          or p_mandat in (select helmut_loeschschutz.personenreferenzen(helmut_loeschschutz.blob_personenquelle(item)))))
      or exists (select from public.helmut_store s where s.id ~ ('^' || p_store || '-quellenplan-[0-9]{4}-[0-9]{2}-[0-9]{2}$')
        and s.data is distinct from helmut_loeschschutz.plan_bereinigen(s.data,p_mandat)) then
    raise exception 'mandatsloeschung-gegenlesen-rest';
  end if;
  update helmut_loeschschutz.sperren set vollzogen_at=coalesce(vollzogen_at,clock_timestamp())
    where mandat_hash=helmut_loeschschutz.schluessel(p_mandat);
  return queue || jsonb_build_object('status','vollzogen');
end $$;

revoke all on function public.helmut_mandatsloeschung_vollzug(text,text) from public,anon,authenticated;
grant execute on function public.helmut_mandatsloeschung_vollzug(text,text) to service_role;
revoke all on all functions in schema helmut_loeschschutz from public,anon,authenticated,service_role;
revoke all on function public.helmut_mandatsarbeit_start(uuid,text,uuid,text,integer),
  public.helmut_mandatsarbeit_ende(uuid,text,uuid),public.helmut_mandatsloeschung_sperren(text,text),
  public.helmut_mandatsloeschung_gesperrte(text[]),public.helmut_mandatsloeschung_warteschlange(text)
  from public,anon,authenticated;
grant execute on function public.helmut_mandatsarbeit_start(uuid,text,uuid,text,integer),
  public.helmut_mandatsarbeit_ende(uuid,text,uuid),public.helmut_mandatsloeschung_sperren(text,text),
  public.helmut_mandatsloeschung_gesperrte(text[]),public.helmut_mandatsloeschung_warteschlange(text)
  to service_role;

-- The old REST table stays readable through schema-cache refresh. Publish this
-- marker atomically with the database contract so a stale cache cannot allow
-- the legacy customer deletion while the migration is in effect.
insert into public.helmut_store(id,data)
values ('helmut-mandatsloeschung-vertrag-v1','{"version":1}'::jsonb);
commit;
