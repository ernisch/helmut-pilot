-- OP 03. Anwendung zuerst ausschließlich im isolierten GoTrue-Prüfstand.
begin;

create schema if not exists helmut_authz;
revoke all on schema helmut_authz from public, anon, authenticated;
grant usage on schema helmut_authz to authenticated, service_role;

create table if not exists helmut_authz.accounts (
  account_id text primary key check (length(btrim(account_id)) between 1 and 200),
  auth_user_id uuid not null unique references auth.users(id) on delete restrict,
  status text not null check (status in ('pending', 'active', 'suspended', 'legacy')),
  revision bigint not null check (revision > 0),
  sessions_valid_after timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists helmut_authz.memberships (
  account_id text not null references helmut_authz.accounts(account_id),
  mandate_id text not null check (length(btrim(mandate_id)) between 1 and 200),
  role text not null check (role in ('owner', 'delegate')),
  can_write boolean not null,
  valid_until timestamptz,
  active boolean not null,
  primary key (account_id, mandate_id),
  check (role <> 'delegate' or valid_until is not null)
);

create table if not exists helmut_authz.revoked_sessions (
  session_id uuid primary key,
  auth_user_id uuid not null,
  revoked_at timestamptz not null default now()
);

alter table helmut_authz.accounts enable row level security;
alter table helmut_authz.memberships enable row level security;
alter table helmut_authz.revoked_sessions enable row level security;
revoke all on all tables in schema helmut_authz from public, anon, authenticated;
grant select, insert, update on helmut_authz.accounts, helmut_authz.memberships to service_role;
grant select on helmut_authz.revoked_sessions to service_role;

-- PostgREST hat das Auth-Token bereits geprüft. Die Sitzungskennung kommt
-- ausschließlich aus dem signierten Anspruch dieser Anfrage.
create or replace function helmut_authz.claim_session_id()
returns uuid language sql stable set search_path = ''
as $$
  select case when id ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
              then id::uuid end
    from (select auth.jwt() ->> 'session_id' as id) claim;
$$;

create or replace function helmut_authz.session_account_id()
returns text language sql stable security definer set search_path = ''
as $$
  select a.account_id
    from helmut_authz.accounts a
    join auth.sessions s on s.id = helmut_authz.claim_session_id()
      and s.user_id = a.auth_user_id
    where a.auth_user_id = (select auth.uid())
      and a.status = 'active'
      and s.created_at >= a.sessions_valid_after
      and (s.not_after is null or s.not_after > statement_timestamp())
      and not exists (select 1 from helmut_authz.revoked_sessions r where r.session_id = s.id);
$$;

create or replace function helmut_authz.can_access(p_mandate_id text, p_write boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from helmut_authz.memberships m
      join public.mandate_profiles p on p.user_id = m.mandate_id
        and p.aktiv is true and p.geloescht_at is null
      where m.account_id = (select helmut_authz.session_account_id())
        and m.mandate_id = p_mandate_id
        and m.active
        and (m.valid_until is null or m.valid_until > statement_timestamp())
        and (not p_write or m.can_write)
  );
$$;

-- Die Hilfsfunktionen sind im nicht exponierten Schema. Die Policies
-- benötigen nur die Berechtigungsentscheidung, keinen Tabellenzugriff.
revoke all on function helmut_authz.claim_session_id(), helmut_authz.session_account_id(),
  helmut_authz.can_access(text, boolean) from public, anon, authenticated;
grant execute on function helmut_authz.can_access(text, boolean) to authenticated;

create or replace function public.op03_session_context()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('account_id', ident.account_id, 'mandates', coalesce(
    (select jsonb_agg(jsonb_build_object('mandate_id', m.mandate_id, 'role', m.role,
      'can_write', m.can_write, 'valid_until', m.valid_until) order by m.mandate_id)
       from helmut_authz.memberships m
       join public.mandate_profiles p on p.user_id = m.mandate_id
         and p.aktiv is true and p.geloescht_at is null
       where m.account_id = ident.account_id and m.active
         and (m.valid_until is null or m.valid_until > statement_timestamp())),
    '[]'::jsonb))
  from (select helmut_authz.session_account_id() as account_id) ident
  where ident.account_id is not null;
$$;

create or replace function public.op03_revoke_session()
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  sid uuid := helmut_authz.claim_session_id();
begin
  if uid is null or sid is null then
    return false;
  end if;
  insert into helmut_authz.revoked_sessions (session_id, auth_user_id)
    select s.id, s.user_id from auth.sessions s where s.id = sid and s.user_id = uid
    on conflict (session_id) do nothing;
  return exists (
    select 1 from helmut_authz.revoked_sessions where session_id = sid and auth_user_id = uid
  );
end;
$$;

-- Nur an die echte Sitzung gebundene Einstellungen im bestehenden Kontenspeicher.
-- Die komplette Array-Revision schützt gleichzeitig vor paralleler Profilpflege,
-- Sperren oder anderen Auth-Änderungen. Nach Konflikt folgt kein eigener Retry.
create or replace function public.op03_notification_settings(p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  allowed_keys constant text[] := array['briefing', 'lage', 'radar', 'crisis', 'opportunity', 'statement'];
  defaults constant jsonb := '{"briefing":true,"lage":true,"radar":true,"crisis":true,"opportunity":true,"statement":true}';
  account_key text := helmut_authz.session_account_id();
  binding helmut_authz.accounts%rowtype;
  existing jsonb;
  revision text;
  hot boolean := false;
  hot_columns integer;
  hot_view boolean := to_regclass('public.helmut_auth_store_v2') is not null;
  hot_rpc boolean := to_regprocedure('public.helmut_auth_cas_patch_v2(text,text,uuid,jsonb,text[])') is not null;
  user_entry jsonb;
  match_count integer;
  user_position integer;
  settings jsonb;
  users_next jsonb;
  response jsonb;
  changed integer;
begin
  if jsonb_typeof(p_patch) is distinct from 'object' or p_patch = '{}'::jsonb then
    raise exception using errcode = 'PT400', message = 'Benachrichtigungseinstellungen ungültig';
  end if;
  if exists (select 1 from jsonb_each(p_patch) entry
    where not (entry.key = any(allowed_keys)) or jsonb_typeof(entry.value) <> 'boolean') then
    raise exception using errcode = 'PT400', message = 'Benachrichtigungseinstellungen ungültig';
  end if;

  select * into binding from helmut_authz.accounts
    where account_id = account_key for update;
  if not found or binding.status <> 'active' or binding.auth_user_id is distinct from auth.uid() then
    raise exception using errcode = 'PT403', message = 'Kontozugang geschlossen';
  end if;

  select count(*) into hot_columns from pg_attribute
    where attrelid = 'public.helmut_store'::regclass and not attisdropped
      and attname in ('auth_cas_revision', 'auth_llm_usage', 'auth_betriebskosten_budget');
  if (hot_view or hot_rpc or hot_columns > 0) and not (hot_view and hot_rpc and hot_columns = 3) then
    raise exception using errcode = 'PT503', message = 'Kontenspeicherlayout unbestätigt';
  end if;
  if hot_view then
    select s.cold_data, s.auth_revision, raw.auth_cas_revision is not null
      into existing, revision, hot
      from public.helmut_auth_store_v2 s
      join public.helmut_store raw on raw.id = s.id
      where s.id = 'main-auth';
  else
    select s.data, s.data->>'_authStoreRevision' into existing, revision
      from public.helmut_store s where s.id = 'main-auth';
  end if;
  if jsonb_typeof(existing) is distinct from 'object'
      or jsonb_typeof(existing->'users') is distinct from 'array'
      or (revision is not null and revision !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
      or coalesce(hot, false) <> ((existing->>'_authStoreRevision' = 'auth-store-v2') is true)
      or (coalesce(hot, false) and revision is null) then
    raise exception using errcode = 'PT503', message = 'Kontenspeicherlesestand unbestätigt';
  end if;

  select count(*), min(pos)::integer - 1 into match_count, user_position
    from jsonb_array_elements(existing->'users') with ordinality as users(entry, pos)
    where entry->>'id' = account_key;
  if match_count <> 1 then
    raise exception using errcode = 'PT403', message = 'Kontozugang geschlossen';
  end if;
  user_entry := existing->'users'->user_position;
  if user_entry->'active' is distinct from 'true'::jsonb
      or not coalesce(user_entry->>'status' in ('aktiv', 'testphase', 'pausiert', 'eingeladen'), false)
      or user_entry#>>'{op03Transition,phase}' is distinct from 'gotrue'
      or user_entry#>>'{op03Transition,authUserId}' is distinct from binding.auth_user_id::text then
    raise exception using errcode = 'PT403', message = 'Kontozugang geschlossen';
  end if;
  settings := coalesce(user_entry->'notificationSettings', defaults);
  if jsonb_typeof(settings) is distinct from 'object' then
    raise exception using errcode = 'PT503', message = 'Benachrichtigungsstand unbestätigt';
  end if;
  if exists (select 1 from jsonb_each(settings) entry
    where entry.key = any(allowed_keys) and jsonb_typeof(entry.value) <> 'boolean') then
    raise exception using errcode = 'PT503', message = 'Benachrichtigungsstand unbestätigt';
  end if;

  settings := settings || p_patch;
  users_next := jsonb_set(existing->'users', array[user_position::text, 'notificationSettings'], settings);
  if not hot then
    if to_regprocedure('public.helmut_auth_cas_patch_v1(text,text,uuid,jsonb,text[])') is null then
      raise exception using errcode = 'PT503', message = 'Kontenspeicher-Schreibweg unbestätigt';
    end if;
    select count(*) into changed from public.helmut_auth_cas_patch_v1(
      'main-auth', revision, gen_random_uuid(), jsonb_build_object('users', users_next), array[]::text[]);
  else
    select count(*) into changed from public.helmut_auth_cas_patch_v2(
      'main-auth', revision, gen_random_uuid(), jsonb_build_object('users', users_next), array[]::text[]);
  end if;
  if changed <> 1 then
    raise exception using errcode = 'PT409', message = 'Kontostand hat sich geändert';
  end if;

  select jsonb_object_agg(entry.key, entry.value) into response
    from jsonb_each(defaults || settings) entry where entry.key = any(allowed_keys);
  return response;
end;
$$;

-- Nur die Notizeneingabe im bestehenden mandatsgebundenen Blob. Die
-- bestätigte serverseitige Revision ist nach dem Schreiben der neue Lesestand.
create or replace function public.op03_write_user_notes(
  p_mandate_id text, p_entries jsonb, p_expected_exists boolean, p_expected_revision text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  note_keys constant text[] := array[
    'id', 'user_id', 'recommendation_id', 'political_item_id', 'type', 'text', 'status', 'created_at', 'updated_at'];
  iso_utc constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$';
  account_key text := helmut_authz.session_account_id();
  row_key text := 'main-p-' || p_mandate_id;
  new_revision text := gen_random_uuid()::text;
  saved_key text;
  note jsonb;
begin
  if p_mandate_id is null or p_mandate_id <> btrim(p_mandate_id)
      or length(p_mandate_id) not between 1 and 200
      or p_expected_exists is null or (not p_expected_exists and p_expected_revision is not null)
      or (p_expected_revision is not null and p_expected_revision !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$') then
    raise exception using errcode = 'PT400', message = 'Notiz-Schreibauftrag ungültig';
  end if;
  if new_revision = lower(p_expected_revision) then
    raise exception using errcode = 'PT503', message = 'Neue Notizversion unbestätigt';
  end if;

  -- Status- und Mitgliedschaftsschreiber sperren dasselbe Konto. Das
  -- Mandatsprofil bleibt während des Schreibens aktiv und vorhanden.
  perform 1 from helmut_authz.accounts a
    where a.account_id = account_key and a.auth_user_id = auth.uid() and a.status = 'active' for share;
  if not found then
    raise exception using errcode = 'PT403', message = 'Notiz-Schreibzugang geschlossen';
  end if;
  perform 1 from public.mandate_profiles p
    where p.user_id = p_mandate_id and p.aktiv is true and p.geloescht_at is null for share;
  if not found or not helmut_authz.can_access(p_mandate_id, true) then
    raise exception using errcode = 'PT403', message = 'Notiz-Schreibzugang geschlossen';
  end if;

  if jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception using errcode = 'PT400', message = 'Notizliste ungültig';
  end if;
  if jsonb_array_length(p_entries) > 80 or octet_length(p_entries::text) > 1500000 then
    raise exception using errcode = 'PT400', message = 'Notizliste überschreitet die Größe';
  end if;
  for note in select entry from jsonb_array_elements(p_entries) entries(entry)
  loop
    if jsonb_typeof(note) is distinct from 'object' then
      raise exception using errcode = 'PT400', message = 'Notizeintrag ungültig';
    end if;
    if not (note ?& note_keys) or note - note_keys <> '{}'::jsonb then
      raise exception using errcode = 'PT400', message = 'Notizeintrag ungültig';
    end if;
    if exists (select 1 from jsonb_each(note) e where jsonb_typeof(e.value) <> 'string')
        or note->>'user_id' is distinct from p_mandate_id
        or length(btrim(note->>'id')) < 1 or length(note->>'id') > 200
        or length(note->>'recommendation_id') > 200 or length(note->>'political_item_id') > 200
        or length(btrim(note->>'type')) < 1 or length(note->>'type') > 64
        or length(btrim(note->>'status')) < 1 or length(note->>'status') > 64
        or length(note->>'text') > 4000
        or note->>'created_at' !~ iso_utc or note->>'updated_at' !~ iso_utc then
      raise exception using errcode = 'PT400', message = 'Notizeintrag ungültig';
    end if;
    begin
      if (note->>'updated_at')::timestamptz < (note->>'created_at')::timestamptz then
        raise exception using errcode = 'PT400', message = 'Notizzeitpunkt ungültig';
      end if;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception using errcode = 'PT400', message = 'Notizzeitpunkt ungültig';
    end;
  end loop;
  if (select count(distinct entry->>'id') from jsonb_array_elements(p_entries) entries(entry))
      <> jsonb_array_length(p_entries) then
    raise exception using errcode = 'PT400', message = 'Notizkennungen müssen eindeutig sein';
  end if;

  if p_expected_exists then
    update public.helmut_store s
      set data = s.data || jsonb_build_object('userNotes', p_entries, '_storeRevision', new_revision)
      where s.id = row_key and jsonb_typeof(s.data) = 'object'
        and (s.data->>'_storeRevision') is not distinct from p_expected_revision
      returning s.id into saved_key;
  else
    insert into public.helmut_store(id, data)
      values (row_key, jsonb_build_object('userNotes', p_entries, '_storeRevision', new_revision))
      on conflict (id) do nothing returning id into saved_key;
  end if;
  if saved_key is distinct from row_key then
    raise exception using errcode = 'PT409', message = 'Notizstand hat sich geändert';
  end if;
  return jsonb_build_object('id', saved_key, 'revision', new_revision);
end;
$$;

-- Ein berechtigter Zugriff auf zwei Mandate erlaubt keinen Besitzerwechsel
-- einer bestehenden Zeile. Gleichlautendes user_id beim Upsert bleibt zulässig.
create or replace function helmut_authz.guard_output_owner()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.user_id is distinct from old.user_id then
    raise exception using errcode = 'PT403', message = 'Mandatsbindung des Ergebnisses ist unveränderlich';
  end if;
  return new;
end;
$$;
revoke all on function helmut_authz.guard_output_owner() from public, anon, authenticated;

create or replace function public.op03_account_get(p_account_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select to_jsonb(a) from helmut_authz.accounts a where a.account_id = p_account_id;
$$;

create or replace function public.op03_memberships_get(p_account_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(m) - 'account_id' order by m.mandate_id), '[]'::jsonb)
    from helmut_authz.memberships m where m.account_id = p_account_id;
$$;

-- Jede tatsächliche Statusänderung bindet einen neuen Sitzungsstand. Die
-- Einmal-Sitzung aus dem Übergang erhält auch nach Aktivierung keinen Zugriff.
create or replace function public.op03_account_transition(
  p_account_id text, p_auth_user_id uuid, p_expected_revision bigint, p_status text
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  account helmut_authz.accounts%rowtype;
begin
  if p_expected_revision is null then
    if p_status is distinct from 'pending' then
      raise exception using errcode = 'PT409', message = 'Erstanlage braucht pending';
    end if;
    insert into helmut_authz.accounts
      (account_id, auth_user_id, status, revision, sessions_valid_after, updated_at)
      values (p_account_id, p_auth_user_id, p_status, 1, clock_timestamp(), clock_timestamp())
      on conflict do nothing returning * into account;
    if not found then
      raise exception using errcode = 'PT409', message = 'Identitätsbindung kollidiert';
    end if;
    return to_jsonb(account);
  end if;

  select * into account from helmut_authz.accounts where account_id = p_account_id for update;
  if not found or account.auth_user_id is distinct from p_auth_user_id
      or account.revision is distinct from p_expected_revision then
    raise exception using errcode = 'PT409', message = 'Kontostand hat sich geändert';
  end if;
  if account.status is not distinct from p_status then
    return to_jsonb(account);
  end if;
  if not coalesce(case account.status
    when 'pending' then p_status in ('active', 'suspended')
    when 'active' then p_status = 'suspended'
    when 'suspended' then p_status in ('pending', 'legacy')
    when 'legacy' then p_status = 'pending'
    end, false) then
    raise exception using errcode = 'PT409', message = 'Kontostufe erlaubt diesen Übergang nicht';
  end if;
  update helmut_authz.accounts set status = p_status, revision = revision + 1,
    sessions_valid_after = greatest(sessions_valid_after, clock_timestamp()), updated_at = clock_timestamp()
    where account_id = p_account_id returning * into account;
  return to_jsonb(account);
end;
$$;

create or replace function public.op03_membership_set(
  p_account_id text, p_mandate_id text, p_role text, p_can_write boolean,
  p_valid_until timestamptz, p_active boolean, p_expected_revision bigint
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  account helmut_authz.accounts%rowtype;
begin
  select * into account from helmut_authz.accounts where account_id = p_account_id for update;
  if not found or account.revision is distinct from p_expected_revision or account.status = 'legacy' then
    raise exception using errcode = 'PT409', message = 'Kontostand hat sich geändert';
  end if;
  insert into helmut_authz.memberships (account_id, mandate_id, role, can_write, valid_until, active)
    values (p_account_id, p_mandate_id, p_role, p_can_write, p_valid_until, p_active)
    on conflict (account_id, mandate_id) do update
      set role = excluded.role, can_write = excluded.can_write,
          valid_until = excluded.valid_until, active = excluded.active;
  update helmut_authz.accounts set revision = revision + 1, updated_at = clock_timestamp()
    where account_id = p_account_id returning * into account;
  return to_jsonb(account);
end;
$$;

-- Vor Ausgabe echter authenticated-Tokens den geerbten öffentlichen Zugang
-- zu alten Tabellen und Views schließen. Vorherige effektive Service-Rechte
-- bleiben erhalten, auch wenn sie bisher allein über PUBLIC bestanden.
do $$
declare
  rel record;
  col record;
  privilege text;
  func record;
begin
  for rel in select c.oid, c.relname, c.relkind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege('service_role', rel.oid, privilege) then
        execute format('grant %s on table public.%I to service_role', privilege, rel.relname);
      end if;
    end loop;
    execute format('revoke all privileges on table public.%I from public, anon, authenticated', rel.relname);

    for col in select a.attname, a.attnum, a.attacl from pg_attribute a
      where a.attrelid = rel.oid and a.attnum > 0 and not a.attisdropped and a.attacl is not null
    loop
      foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] loop
        if has_column_privilege('service_role', rel.oid, col.attnum, privilege) then
          execute format('grant %s (%I) on table public.%I to service_role', privilege, col.attname, rel.relname);
        end if;
      end loop;
      execute format('revoke all privileges (%I) on table public.%I from public, anon, authenticated', col.attname, rel.relname);
    end loop;
  end loop;

  -- SECURITY DEFINER kann die Tabellenrechte sonst umgehen. Vorherige
  -- service_role-Aufrufe bleiben weiterhin möglich.
  for func in select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as signature
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.prokind = 'f'
      and p.proname not in ('op03_session_context', 'op03_revoke_session', 'op03_notification_settings', 'op03_write_user_notes')
  loop
    if has_function_privilege('service_role', func.oid, 'EXECUTE') then
      execute format('grant execute on function public.%I(%s) to service_role', func.proname, func.signature);
    end if;
    execute format('revoke execute on function public.%I(%s) from public, anon, authenticated', func.proname, func.signature);
  end loop;
end
$$;

revoke all on function public.op03_session_context(), public.op03_revoke_session(), public.op03_notification_settings(jsonb),
  public.op03_write_user_notes(text, jsonb, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.op03_session_context(), public.op03_revoke_session(), public.op03_notification_settings(jsonb),
  public.op03_write_user_notes(text, jsonb, boolean, text) to authenticated;
revoke all on function public.op03_account_get(text), public.op03_memberships_get(text),
  public.op03_account_transition(text, uuid, bigint, text),
  public.op03_membership_set(text, text, text, boolean, timestamptz, boolean, bigint)
  from public, anon, authenticated;
grant execute on function public.op03_account_get(text), public.op03_memberships_get(text),
  public.op03_account_transition(text, uuid, bigint, text),
  public.op03_membership_set(text, text, text, boolean, timestamptz, boolean, bigint)
  to service_role;

-- Nur fachlich aufgerufene Lesepfade und für den Kundenpfad benötigte
-- Schreibtabellen freigeben. Restriktive Regeln bleiben auch neben alten
-- permissiven Policies verbindlich.
do $$
declare
  target record;
  allowed_read text;
  allowed_write text;
begin
  for target in select * from (values
    ('profiles', 'id', false),
    ('mandate_profiles', 'user_id', false),
    ('decisions', 'user_id', false),
    ('matching_results', 'user_id', false),
    ('office_outputs', 'user_id', true),
    ('briefings', 'user_id', true),
    ('helmut_store', 'case when left(id, 7) = ''main-p-'' then substr(id, 8) end', false)
  ) config(table_name, subject, writable)
  loop
    allowed_read := format('helmut_authz.can_access(%s, false)', target.subject);
    allowed_write := format('helmut_authz.can_access(%s, true)', target.subject);
    if target.table_name = 'office_outputs' then
      allowed_write := allowed_write || ' and (decision_id is null or exists ('
        || 'select 1 from public.decisions d where d.id = office_outputs.decision_id and d.user_id = office_outputs.user_id))';
    end if;

    execute format('alter table public.%I enable row level security', target.table_name);
    execute format('drop policy if exists op03_read on public.%I', target.table_name);
    execute format('drop policy if exists op03_read_scope on public.%I', target.table_name);
    execute format('create policy op03_read on public.%I for select to authenticated using (true)', target.table_name);
    execute format('create policy op03_read_scope on public.%I as restrictive for select to authenticated using (%s)',
      target.table_name, allowed_read);
    if target.table_name = 'helmut_store' then
      execute 'grant select (id, data, updated_at) on public.helmut_store to authenticated';
    else
      execute format('grant select on public.%I to authenticated', target.table_name);
    end if;

    if target.writable then
      execute format('drop trigger if exists op03_guard_output_owner on public.%I', target.table_name);
      execute format('create trigger op03_guard_output_owner before update of user_id on public.%I '
        || 'for each row execute function helmut_authz.guard_output_owner()', target.table_name);
      execute format('drop policy if exists op03_insert on public.%I', target.table_name);
      execute format('drop policy if exists op03_insert_scope on public.%I', target.table_name);
      execute format('drop policy if exists op03_update on public.%I', target.table_name);
      execute format('drop policy if exists op03_update_scope on public.%I', target.table_name);
      execute format('create policy op03_insert on public.%I for insert to authenticated with check (true)', target.table_name);
      execute format('create policy op03_insert_scope on public.%I as restrictive for insert to authenticated with check (%s)',
        target.table_name, allowed_write);
      execute format('create policy op03_update on public.%I for update to authenticated using (true) with check (true)', target.table_name);
      execute format('create policy op03_update_scope on public.%I as restrictive for update to authenticated using (%s) with check (%s)',
        target.table_name, allowed_write, allowed_write);
      execute format('grant insert, update on public.%I to authenticated', target.table_name);
    end if;
  end loop;
end
$$;

commit;
