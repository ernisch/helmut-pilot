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

create table if not exists helmut_authz.export_receipts (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  mandate_id text not null,
  created_at timestamptz not null default clock_timestamp()
);
alter table helmut_authz.export_receipts enable row level security;

alter table helmut_authz.accounts enable row level security;
alter table helmut_authz.memberships enable row level security;
alter table helmut_authz.revoked_sessions enable row level security;
revoke all on all tables in schema helmut_authz from public, anon, authenticated;
grant select, insert, update on helmut_authz.accounts, helmut_authz.memberships to service_role;
grant select on helmut_authz.revoked_sessions, helmut_authz.export_receipts to service_role;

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

-- Erhält bestehende Aufgabenbelege. Der Benutzer ändert nur die schon im
-- Aufgabenformular vorgesehenen editierbaren Felder.
create or replace function public.op03_write_task(
  p_mandate_id text, p_patch jsonb, p_create boolean, p_expected_exists boolean, p_expected_revision text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  allowed constant text[] := array['id', 'title', 'description', 'priority', 'dueDate', 'assignee', 'status'];
  account_key text := helmut_authz.session_account_id();
  row_key text := 'main-p-' || p_mandate_id;
  new_revision text := gen_random_uuid()::text;
  stamp text := to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  current_data jsonb;
  task_rows jsonb;
  task_row jsonb;
  matches integer;
  position integer;
  saved_key text;
  row_exists boolean;
begin
  if p_mandate_id is null or p_mandate_id <> btrim(p_mandate_id) or length(p_mandate_id) not between 1 and 200
      or p_create is null or p_expected_exists is null or (not p_expected_exists and p_expected_revision is not null)
      or (p_expected_revision is not null and p_expected_revision !~* '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$')
      or jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception using errcode = 'PT400', message = 'Aufgabenänderung ungültig';
  end if;
  if p_patch - allowed <> '{}'::jsonb or not (p_patch ?& array['id', 'status'])
      or (p_create and not (p_patch ?& allowed))
      or length(btrim(p_patch->>'id')) not between 1 and 200
      or p_patch->>'status' not in ('open', 'in_progress', 'done')
      or (p_patch ? 'priority' and p_patch->>'priority' not in ('high', 'medium', 'low'))
      or exists (select 1 from jsonb_each(p_patch) p
        where jsonb_typeof(p.value) <> 'string'
          or length(p_patch->>p.key) > (case p.key when 'description' then 4000 else 250 end)) then
    raise exception using errcode = 'PT400', message = 'Aufgabenänderung ungültig';
  end if;

  perform 1 from helmut_authz.accounts a
    where a.account_id = account_key and a.auth_user_id = auth.uid() and a.status = 'active' for share;
  if not found then
    raise exception using errcode = 'PT403', message = 'Aufgabenzugang geschlossen';
  end if;
  perform 1 from public.mandate_profiles p
    where p.user_id = p_mandate_id and p.aktiv is true and p.geloescht_at is null for share;
  if not found or not helmut_authz.can_access(p_mandate_id, true) then
    raise exception using errcode = 'PT403', message = 'Aufgabenzugang geschlossen';
  end if;

  select s.data into current_data from public.helmut_store s where s.id = row_key for update;
  row_exists := found;
  if row_exists is distinct from p_expected_exists
      or (current_data->>'_storeRevision') is distinct from p_expected_revision then
    raise exception using errcode = 'PT409', message = 'Aufgabenstand hat sich geändert';
  end if;
  current_data := coalesce(current_data, '{}'::jsonb);
  task_rows := coalesce(current_data->'tasks', '[]'::jsonb);
  if jsonb_typeof(current_data) <> 'object' or jsonb_typeof(task_rows) <> 'array' then
    raise exception using errcode = 'PT409', message = 'Aufgabenstand ist nicht eindeutig';
  end if;

  select count(*), min(i)::integer into matches, position from jsonb_array_elements(task_rows)
    with ordinality as tasks(item, i) where item->>'id' = p_patch->>'id';
  if matches > 1 then
    raise exception using errcode = 'PT409', message = 'Aufgabenkennung ist nicht eindeutig';
  elsif matches = 0 then
    if not p_create then return null; end if;
    task_row := jsonb_build_object('politicianId', p_mandate_id, 'createdAt', stamp,
      'sources', '[]'::jsonb, 'primarySource', null) || p_patch || jsonb_build_object('updatedAt', stamp);
    task_rows := jsonb_build_array(task_row) || task_rows;
  else
    task_row := task_rows->(position - 1);
    if task_row->>'politicianId' is distinct from p_mandate_id then
      raise exception using errcode = 'PT409', message = 'Aufgabenbindung unbestätigt';
    end if;
    task_row := task_row || p_patch || jsonb_build_object('updatedAt', stamp);
    task_rows := jsonb_set(task_rows, array[(position - 1)::text], task_row, false);
  end if;

  if row_exists then
    update public.helmut_store s set data = s.data || jsonb_build_object('tasks', task_rows, '_storeRevision', new_revision)
      where s.id = row_key returning s.id into saved_key;
  else
    insert into public.helmut_store(id, data) values (row_key, jsonb_build_object('tasks', task_rows, '_storeRevision', new_revision))
      on conflict (id) do nothing returning id into saved_key;
  end if;
  if saved_key is distinct from row_key then
    raise exception using errcode = 'PT409', message = 'Aufgabenstand hat sich geändert';
  end if;
  return jsonb_build_object('id', saved_key, 'revision', new_revision, 'task', task_row);
end
$$;

-- Auskunft nur für die bestätigte eigene Mandatsinhaberschaft. Die App
-- bekommt weder den globalen Kontenspeicher noch frei wählbare Tabellen.
create or replace function helmut_authz.export_owner(p_mandate_id text)
returns text language plpgsql stable security definer set search_path = ''
as $$
declare
  account_key text := helmut_authz.session_account_id();
begin
  if account_key is null or not helmut_authz.can_access(p_mandate_id, false)
    or not exists (select 1 from helmut_authz.memberships
      where account_id = account_key and mandate_id = p_mandate_id and role = 'owner' and active
        and (valid_until is null or valid_until > statement_timestamp())) then
    raise exception using errcode = 'PT403', message = 'Auskunft benötigt eine bestätigte Mandatsinhaberschaft';
  end if;
  return account_key;
end
$$;
revoke all on function helmut_authz.export_owner(text) from public, anon, authenticated;

-- Verschiedene Schlüssel aus Alt- und Neubestand können denselben Inhaber
-- bezeichnen. Eine einzige passende Angabe reicht bei Widerspruch nicht.
create or replace function helmut_authz.export_belongs(
  p_item jsonb, p_mandate_id text, p_account_id text, p_fields text[]
)
returns boolean language sql immutable set search_path = ''
as $$
  select count(*) > 0 and bool_and(value = p_mandate_id
    or (field in ('user_id', 'userId') and value = p_account_id))
  from (select field, nullif(p_item->>field, '') as value from unnest(p_fields) field) subjects
  where value is not null;
$$;
revoke all on function helmut_authz.export_belongs(jsonb, text, text, text[]) from public, anon, authenticated;

create or replace function helmut_authz.export_system_errors(p_source jsonb, p_mandate_id text, p_account_id text)
returns jsonb language sql stable set search_path = ''
as $$
  -- Pipeline-Deduplizierung kann fremde Wiederholungen mitzählen. Nur die
  -- unveränderlichen Metadaten des ersten eindeutig gebundenen Ereignisses ausgeben.
  select coalesce(jsonb_agg(jsonb_build_object(
    'createdAt', v.stamp,
    'scope', case when v.scope = 'pipeline' then 'pipeline' else 'system' end,
    'errorType', case when v.scope = 'pipeline' and v.kind in (
      'llm-provider', 'rate-limit', 'timeout', 'db', 'schema-invalid', 'dns', 'connection',
      'tls', 'empty-feed', 'http-5xx', 'http-4xx', 'parse', 'unknown')
      then v.kind else 'unknown' end) order by v.stamp, e.ordinality), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_source->'systemErrors', '[]'::jsonb)) with ordinality as e(item, ordinality)
  cross join lateral (select e.item->>'createdAt' stamp, e.item->>'scope' scope, e.item->>'errorType' kind) v
  cross join lateral (
    select count(*) > 0 and bool_and(jsonb_typeof(e.item->field) = 'string'
      and e.item->>field = case when field in ('accountId', 'account_id') then p_account_id else p_mandate_id end) as owned
    from unnest(array['accountId', 'account_id', 'politicianId', 'politician_id', 'profileId', 'profile_id',
      'tenantId', 'tenant_id', 'mandateId', 'mandate_id']) as subject(field)
    where e.item->field is not null and e.item->field <> 'null'::jsonb
  ) binding
  where jsonb_typeof(e.item) = 'object'
    and binding.owned
    -- Die Altkennung vermischt Konten und Mandate, wird in der Pipeline
    -- gekürzt und bleibt nach Löschung eines Kontos ggf. mehrdeutig.
    and coalesce(e.item->'userId', 'null'::jsonb) = 'null'::jsonb
    and coalesce(e.item->'user_id', 'null'::jsonb) = 'null'::jsonb
    and case when v.stamp ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
        and pg_input_is_valid(v.stamp, 'timestamp with time zone')
      then to_char(v.stamp::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') = v.stamp
      else false end;
$$;
revoke all on function helmut_authz.export_system_errors(jsonb, text, text) from public, anon, authenticated, service_role;

create or replace function public.op03_export_rows(
  p_mandate_id text, p_table text, p_offset integer, p_limit integer
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  predicate text;
  output_row text := 'to_jsonb(r)';
  account_key text := helmut_authz.export_owner(p_mandate_id);
  page jsonb;
begin
  if p_limit is null or p_limit not between 1 and 1000 or p_offset is null
      or p_offset not between 0 and 200000 or p_table is null then
    raise exception using errcode = 'PT400', message = 'Auskunftsbereich ungültig';
  end if;

  if p_table = 'profiles' then
    predicate := 'id = $1';
  elsif p_table = 'llm_usage' then
    predicate := 'helmut_authz.export_belongs(to_jsonb(t), $1, $4, array[''tenant_id'', ''profile_id'', ''politician_id'', ''user_id''])';
    output_row := 'jsonb_build_object(''id'', r.id, ''model'', r.model, ''call_type'', r.call_type,'
      || '''success'', r.success, ''created_at'', r.created_at)';
  elsif p_table in (
    'mandate_profiles', 'briefings', 'decisions', 'matching_results', 'matching_runs',
    'profile_embeddings', 'office_outputs', 'matching_weights', 'topic_memory', 'interactions',
    'user_notes', 'daily_tasks', 'communication_drafts', 'political_items',
    'personalized_recommendations', 'priority_changes'
  ) then
    predicate := 'user_id = $1';
  else
    raise exception using errcode = 'PT400', message = 'Auskunftsbereich ungültig';
  end if;

  if not exists (select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = p_table and c.relkind in ('r', 'p')) then
    return jsonb_build_object('angelegt', false, 'zeilen', '[]'::jsonb);
  end if;
  execute format('select coalesce(jsonb_agg(%s), ''[]''::jsonb) from ('
    || 'select t.* from public.%I t where %s order by %I limit $2 offset $3) r',
    output_row, p_table, predicate,
    case when p_table in ('mandate_profiles', 'profile_embeddings', 'matching_weights') then 'user_id' else 'id' end)
    into page using p_mandate_id, p_limit, p_offset, account_key;
  return jsonb_build_object('angelegt', true, 'zeilen', page);
end
$$;

create or replace function public.op03_export_account(p_mandate_id text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  account_key text := helmut_authz.export_owner(p_mandate_id);
  uid uuid := auth.uid();
  source jsonb;
  shared_rows jsonb;
  own_user jsonb;
  binding_count integer;
  key text;
  result jsonb;
  receipt uuid;
begin
  if to_regclass('public.helmut_auth_store_v2') is not null then
    select s.data into source from public.helmut_auth_store_v2 s where s.id = 'main-auth';
  else
    -- Eine teilweise installierte Aufteilung ist kein belegter Leerstand.
    if exists (select 1 from pg_catalog.pg_attribute
      where attrelid = 'public.helmut_store'::regclass and not attisdropped
      and attname in ('auth_cas_revision', 'auth_llm_usage', 'auth_betriebskosten_budget')) then
      raise exception using errcode = 'PT503', message = 'Kontenspeicherlayout unbestätigt';
    end if;
    select data into source from public.helmut_store where id = 'main-auth';
  end if;
  if jsonb_typeof(source) is distinct from 'object' or jsonb_typeof(source->'users') is distinct from 'array' then
    raise exception using errcode = 'PT503', message = 'Kontenspeicher unbestätigt';
  end if;
  foreach key in array array['sessions', 'passwordTokens', 'assignments', 'dailyInputs', 'auditEvents', 'llmUsage', 'systemErrors'] loop
    if source ? key and jsonb_typeof(source->key) is distinct from 'array' then
      raise exception using errcode = 'PT503', message = 'Kontenspeicher unbestätigt';
    end if;
  end loop;

  select count(*) into binding_count from jsonb_array_elements(source->'users') item
    where item->>'id' = account_key;
  select item into own_user from jsonb_array_elements(source->'users') item where item->>'id' = account_key limit 1;
  if binding_count <> 1 or own_user->>'role' is distinct from 'abgeordneter'
     or own_user->>'politicianId' is distinct from p_mandate_id
     or own_user->'active' is distinct from 'true'::jsonb
     or own_user->'op03Transition'->>'authUserId' is distinct from uid::text
     or own_user->'op03Transition'->>'phase' is distinct from 'gotrue' then
    raise exception using errcode = 'PT403', message = 'Auskunftsbindung unbestätigt';
  end if;

  select data->'rawItems' into shared_rows from public.helmut_store where id = 'main';
  if shared_rows is not null and jsonb_typeof(shared_rows) is distinct from 'array' then
    raise exception using errcode = 'PT503', message = 'Rohdatenbestand unbestätigt';
  end if;

  -- Explizite Projektion für Identität, Sitzungen und Audit. Passwortdaten,
  -- Einmalwerte, IPs, Fremdidentitäten und frei geformte Audit-Details bleiben verborgen.
  result := jsonb_build_object(
    'vollstaendig', true,
    'konten', jsonb_build_array(jsonb_build_object(
      'id', account_key, 'email', own_user->'email', 'name', own_user->'name',
      'role', own_user->'role', 'politicianId', p_mandate_id, 'active', true,
      'status', own_user->'status', 'createdAt', own_user->'createdAt',
      'updatedAt', own_user->'updatedAt', 'lastLoginAt', own_user->'lastLoginAt',
      'notificationSettings', own_user->'notificationSettings')),
    'sitzungen', coalesce((select jsonb_agg(jsonb_build_object(
      'createdAt', s.created_at, 'expiresAt', s.not_after, 'lastSeenAt', s.updated_at,
      'widerrufen', r.session_id is not null) order by s.created_at)
      from auth.sessions s left join helmut_authz.revoked_sessions r
        on r.session_id = s.id and r.auth_user_id = s.user_id where s.user_id = uid), '[]'::jsonb)
      || coalesce((select jsonb_agg(jsonb_build_object(
        'createdAt', item->'createdAt', 'expiresAt', item->'expiresAt', 'lastSeenAt', item->'lastSeenAt'))
        from jsonb_array_elements(coalesce(source->'sessions', '[]'::jsonb)) item
        where item->>'userId' = account_key), '[]'::jsonb),
    'passwortLinks', coalesce((select jsonb_agg(jsonb_build_object(
      'purpose', item->'purpose', 'createdAt', item->'createdAt', 'expiresAt', item->'expiresAt', 'usedAt', item->'usedAt'))
      from jsonb_array_elements(coalesce(source->'passwordTokens', '[]'::jsonb)) item
      where item->>'userId' = account_key), '[]'::jsonb),
    'zuweisungen', coalesce((select jsonb_agg(jsonb_build_object(
      'politicianId', m.mandate_id, 'role', m.role, 'active', m.active, 'validUntil', m.valid_until))
      from helmut_authz.memberships m where m.account_id = account_key), '[]'::jsonb),
    'tagesinputs', coalesce((select jsonb_agg(jsonb_build_object(
      'id', item->'id', 'politicianId', p_mandate_id, 'day', item->'day', 'title', item->'title',
      'datetime', item->'datetime', 'context', item->'context', 'goal', item->'goal',
      'desiredPrep', item->'desiredPrep', 'createdAt', item->'createdAt', 'updatedAt', item->'updatedAt'))
      from jsonb_array_elements(coalesce(source->'dailyInputs', '[]'::jsonb)) item
      where item->>'politicianId' = p_mandate_id), '[]'::jsonb),
    'auditEreignisse', coalesce((select jsonb_agg(jsonb_build_object(
      'action', item->'action', 'createdAt', item->'createdAt',
      'politicianId', case when item->>'politicianId' = p_mandate_id then p_mandate_id end,
      'akteur', case when item->>'userId' = account_key then 'eigenes Konto' else '[dritte Person – redigiert]' end))
      from jsonb_array_elements(coalesce(source->'auditEvents', '[]'::jsonb)) item
      where item->>'userId' = account_key or item->>'politicianId' = p_mandate_id), '[]'::jsonb),
    'systemfehler', helmut_authz.export_system_errors(source, p_mandate_id, account_key),
    'kiNutzung', coalesce((select jsonb_agg(jsonb_build_object(
      'createdAt', item->'createdAt', 'model', item->'model', 'callType', item->'callType',
      'success', item->'success'))
      from jsonb_array_elements(coalesce(source->'llmUsage', '[]'::jsonb)) item
      where helmut_authz.export_belongs(item, p_mandate_id, account_key,
        array['tenantId', 'profileId', 'politicianId', 'userId'])), '[]'::jsonb)
  );
  insert into helmut_authz.export_receipts(account_id, mandate_id) values (account_key, p_mandate_id)
    returning id into receipt;
  return jsonb_build_object('konto', result, 'quittung', receipt, 'rawItems', coalesce((
    select jsonb_agg(item)
    from jsonb_array_elements(coalesce(shared_rows, '[]'::jsonb)) item
    where jsonb_typeof(item) = 'object'
      and (item->>'politicianId' = p_mandate_id or item->>'profileId' = p_mandate_id or item->>'user_id' = p_mandate_id)
      and coalesce(item->>'politicianId', p_mandate_id) = p_mandate_id
      and coalesce(item->>'profileId', p_mandate_id) = p_mandate_id
      and coalesce(item->>'user_id', p_mandate_id) = p_mandate_id
  ), '[]'::jsonb));
end
$$;

-- Der Inhaber pflegt seine fachlichen Präferenzen. Amt, Zugehörigkeit,
-- Berechtigungen und Lebenszyklus bleiben im Betreiberpfad.
create or replace function public.op03_update_profile_preferences(
  p_mandate_id text, p_patch jsonb, p_expected_update timestamptz
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  allowed constant text[] := array[
    'fachpolitische_schwerpunkte', 'regionale_interessen', 'bevorzugte_kanaele', 'kommunikationsstil'];
  account_key text := helmut_authz.export_owner(p_mandate_id);
  current_row public.mandate_profiles%rowtype;
  desired public.mandate_profiles%rowtype;
  field record;
begin
  if jsonb_typeof(p_patch) is distinct from 'object' or p_patch = '{}'::jsonb
      or p_patch - allowed <> '{}'::jsonb or octet_length(p_patch::text) > 16000 then
    raise exception using errcode = 'PT400', message = 'Profilpräferenzen ungültig';
  end if;
  for field in select key, value from jsonb_each(p_patch)
  loop
    if field.key = 'kommunikationsstil' then
      if jsonb_typeof(field.value) not in ('string', 'null') or length(field.value #>> '{}') > 2000 then
        raise exception using errcode = 'PT400', message = 'Kommunikationsstil ungültig';
      end if;
    else
      if jsonb_typeof(field.value) <> 'array' then
        raise exception using errcode = 'PT400', message = 'Profilpräferenzen ungültig';
      end if;
      if jsonb_array_length(field.value) > 80 or exists (
        select 1 from jsonb_array_elements(field.value) entry
        where jsonb_typeof(entry) <> 'string' or length(entry #>> '{}') > 250
      ) then
        raise exception using errcode = 'PT400', message = 'Profilpräferenzen überschreiten die Größe';
      end if;
    end if;
  end loop;

  perform 1 from helmut_authz.accounts a
    where a.account_id = account_key and a.auth_user_id = auth.uid() and a.status = 'active' for share;
  if not found or helmut_authz.export_owner(p_mandate_id) is distinct from account_key
      or not helmut_authz.can_access(p_mandate_id, true) then
    raise exception using errcode = 'PT403', message = 'Profilzugang geschlossen';
  end if;
  select * into current_row from public.mandate_profiles
    where user_id = p_mandate_id and aktiv is true and geloescht_at is null for update;
  if not found or current_row.updated_at is distinct from p_expected_update then
    raise exception using errcode = 'PT409', message = 'Profilstand hat sich geändert';
  end if;

  desired := jsonb_populate_record(current_row, p_patch);
  if row(desired.fachpolitische_schwerpunkte, desired.regionale_interessen,
      desired.bevorzugte_kanaele, desired.kommunikationsstil)
      is distinct from row(current_row.fachpolitische_schwerpunkte, current_row.regionale_interessen,
        current_row.bevorzugte_kanaele, current_row.kommunikationsstil) then
    update public.mandate_profiles
      set fachpolitische_schwerpunkte = desired.fachpolitische_schwerpunkte,
        regionale_interessen = desired.regionale_interessen,
        bevorzugte_kanaele = desired.bevorzugte_kanaele,
        kommunikationsstil = desired.kommunikationsstil, updated_at = clock_timestamp()
      where user_id = p_mandate_id returning * into current_row;
  end if;
  return to_jsonb(current_row);
end
$$;

-- Das amtliche Gesetzesverzeichnis hat ausdrücklich paginierte Original-URLs.
create or replace function helmut_authz.bb_beschluss_seite(p_url text)
returns text language sql immutable security invoker set search_path = ''
as $$
  select case when p_url ~ '^https://(www[.])?landtag[.]brandenburg[.]de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8[.]_wahlperiode/39257([?]skip=(0|[1-9][0-9]{0,5}))?$'
    and coalesce(substring(p_url from '[?]skip=([0-9]{1,6})$')::integer % 12 = 0, true)
    then split_part(replace(p_url, 'https://www.', 'https://'), '?', 1)
      || '?skip=' || coalesce(substring(p_url from '[?]skip=([0-9]{1,6})$'), '0') end
$$;
revoke all on function helmut_authz.bb_beschluss_seite(text) from public, anon, authenticated;

-- Projektion des amtlichen Formularbestands ohne Titel, Freitexte, Urheber
-- oder die vollständige Eingabe. Die App prüft die Bindung an ID und Digest.
create or replace function helmut_authz.land_facts(p_source text, p_url text, p_wahlperiode text,
  p_content_hash text, p_retrieved_at timestamptz, p_raw jsonb)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  p jsonb := p_raw->'helmutPardokBeleg';
  w jsonb := p_raw->'helmutBrandenburgSitzungsstand';
  f jsonb := p_raw->'helmutBrandenburgVorgangsfristen';
  b jsonb := p_raw->'helmutBrandenburgBeschlussstand';
  v jsonb := p_raw->'helmutBrandenburgVerkuendungsstand';
  verkuendungen jsonb;
  termine jsonb;
begin
  if p_source in ('be-landtag-pardok-wp20', 'be-plenum', 'bb-plenum')
    and p->>'land' in ('berlin', 'brandenburg') and p->>'herkunft' in ('BLN', 'BRA')
    and p_wahlperiode in ('8', '19', '20') and p_wahlperiode = p->>'wahlperiode'
    and p_content_hash ~ '^[a-f0-9]{64}$' and p->>'fingerabdruck' ~ '^pardok-[a-f0-9]{40}$'
    and p->>'externe_id' ~ '^(D-[0-9]{1,12}|V-[0-9]{1,12}#[A-Za-z0-9]{1,12})$'
    and p->>'dokumentart' in ('Drucksache', 'Plenarprotokoll', 'Ausschussprotokoll')
  then return jsonb_build_object('content_hash', p_content_hash, 'wahlperiode', p_wahlperiode, 'landes_pardok',
    jsonb_build_object('land', p->>'land', 'herkunft', p->>'herkunft', 'wahlperiode', p_wahlperiode,
      'fingerabdruck', p->>'fingerabdruck', 'externe_id', p->>'externe_id', 'dokumentart', p->>'dokumentart',
      'vorgangsnummer', case when p->>'vorgangsnummer' ~ '^V-[0-9]{1,12}$' then p->>'vorgangsnummer' end,
      'vorgangstyp', case when p->>'vorgangstyp' in ('Anfrage', 'Antrag', 'Debatte', 'Gesetzgebung', 'Sonstiges') then p->>'vorgangstyp' end,
      'dokumentdatum', case when p->>'dokumentdatum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then p->>'dokumentdatum' end,
      'dokumenttyp', case when p->>'dokumenttyp' in ('Behandlung im Ausschuss', 'Behandlung im Plenum') then p->>'dokumenttyp' end));
  end if;
  if p_source = 'bb-landtag-beschlossene-gesetze' and helmut_authz.bb_beschluss_seite(p_url) is not null
    and b->'version' = '1'::jsonb and b->>'originalUrl' = p_url and b->>'belegHash' = p_content_hash
    and p_content_hash ~ '^[a-f0-9]{64}$'
    and b->>'abgerufenAm' = to_char(p_retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    and jsonb_typeof(b->'beschluesse') = 'array'
  then
    if jsonb_array_length(b->'beschluesse') > 12 then return '{}'::jsonb; end if;
    select coalesce(jsonb_agg(jsonb_build_object('laufendeNummer', t->>'laufendeNummer',
      'art', 'gesetz-beschlossen', 'tag', t->>'tag', 'drucksachen', drs.belege) order by ordinal), '[]'::jsonb)
      into termine from jsonb_array_elements(b->'beschluesse') with ordinality as list(t, ordinal)
      cross join lateral (
        select coalesce(jsonb_agg(jsonb_build_object('nummer', d->>'nummer', 'url', d->>'url')
          order by d_ord), '[]'::jsonb) as belege
        from jsonb_array_elements(case when jsonb_typeof(t->'drucksachen') = 'array'
          then t->'drucksachen' else '[]'::jsonb end) with ordinality as docs(d, d_ord)
        where d->>'nummer' ~ '^8/[0-9]{1,8}$'
          and d->>'url' ~ '^https://(www[.])?parlamentsdokumentation[.]brandenburg[.]de/starweb/LBB/ELVIS/parladoku/w8/drs/(ab_[0-9]+/)?[0-9]+[.]pdf$'
      ) drs
      where t->>'art' = 'gesetz-beschlossen' and t->>'laufendeNummer' ~ '^[0-9]{1,4}$'
        and t->>'tag' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and jsonb_array_length(drs.belege) between 1 and 12
        and jsonb_array_length(drs.belege) = (case when jsonb_typeof(t->'drucksachen') = 'array'
          then jsonb_array_length(t->'drucksachen') else -1 end);
    if jsonb_array_length(termine) <> jsonb_array_length(b->'beschluesse') then return '{}'::jsonb; end if;
    if v->'version' = '1'::jsonb and v->>'beschlussHash' = p_content_hash
      and v->>'belegHash' ~ '^[a-f0-9]{64}$' and jsonb_typeof(v->'verkuendungen') = 'array' then
      if jsonb_array_length(v->'verkuendungen') between 1 and jsonb_array_length(termine) then
        select coalesce(jsonb_agg(jsonb_build_object('laufendeNummer', t->>'laufendeNummer',
          'verkuendungsdatum', t->>'verkuendungsdatum', 'gvbl', jsonb_build_object('teil', t->'gvbl'->>'teil',
          'jahr', t->'gvbl'->>'jahr', 'nummer', t->'gvbl'->>'nummer')) order by ordinal), '[]'::jsonb)
          into verkuendungen from jsonb_array_elements(v->'verkuendungen') with ordinality as list(t, ordinal)
          where t->>'laufendeNummer' ~ '^[0-9]{1,5}$' and t->>'verkuendungsdatum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            and t->'gvbl'->>'teil' in ('I', 'II') and t->'gvbl'->>'jahr' ~ '^[0-9]{4}$'
            and t->'gvbl'->>'nummer' ~ '^[1-9][0-9]{0,3}$';
        if jsonb_array_length(verkuendungen) <> jsonb_array_length(v->'verkuendungen') then verkuendungen := null; end if;
      end if;
    end if;
    return jsonb_build_object('content_hash', p_content_hash, 'landes_beschluesse', jsonb_build_object(
      'version', 1, 'beschluesse', termine, 'abgerufenAm', b->>'abgerufenAm', 'originalUrl', p_url, 'belegHash', p_content_hash))
      || case when verkuendungen is null then '{}'::jsonb else jsonb_build_object('landes_verkuendungen',
        jsonb_build_object('version', 1, 'beschlussHash', p_content_hash, 'belegHash', v->>'belegHash', 'verkuendungen', verkuendungen)) end;
  end if;
  if p_source = 'bb-landtag-ausschuesse'
    and p_url ~ '^https://(www[.])?landtag[.]brandenburg[.]de/de/termine/([A-Za-z0-9._()-]|%2[89]){1,220}/[0-9]{1,10}$'
    and f->'version' = '1'::jsonb and f->>'originalUrl' = p_url and f->>'belegHash' = p_content_hash
    and p_content_hash ~ '^[a-f0-9]{64}$'
    and f->>'abgerufenAm' = to_char(p_retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    and jsonb_typeof(f->'fristen') = 'array'
  then
    if jsonb_array_length(f->'fristen') > 40 then return '{}'::jsonb; end if;
    select coalesce(jsonb_agg(jsonb_build_object('nummer', t->>'nummer', 'top', t->>'top',
      'art', 'einreichung-aenderungsantraege', 'tag', t->>'tag', 'uhrzeit', t->>'uhrzeit',
      'zeitzone', 'Europe/Berlin', 'originalUrl', p_url, 'drucksacheUrl', t->>'drucksacheUrl',
      'fassung', 'entwurf') order by ordinal), '[]'::jsonb) into termine
      from jsonb_array_elements(f->'fristen') with ordinality as list(t, ordinal)
      where t->>'art' = 'einreichung-aenderungsantraege' and t->>'originalUrl' = p_url
        and t->>'fassung' = 'entwurf' and t->>'zeitzone' = 'Europe/Berlin' and t->>'nummer' ~ '^8/[0-9]{1,8}$'
        and t->>'drucksacheUrl' ~ '^https://(www[.])?parlamentsdokumentation[.]brandenburg[.]de/starweb/LBB/ELVIS/parladoku/w8/drs/(ab_[0-9]+/)?[0-9]+[.]pdf$'
        and t->>'top' ~ '^[0-9]{1,2}$' and t->>'tag' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and (t->'uhrzeit' = 'null'::jsonb or t->>'uhrzeit' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
    if jsonb_array_length(termine) <> jsonb_array_length(f->'fristen') then return '{}'::jsonb; end if;
    return jsonb_build_object('content_hash', p_content_hash, 'landes_fristen', jsonb_build_object(
      'version', 1, 'fristen', termine, 'abgerufenAm', f->>'abgerufenAm', 'originalUrl', p_url, 'belegHash', p_content_hash));
  end if;
  if p_source not in ('bb-landesparlament', 'bb-landtag-presse')
    or p_url !~ '^https://(www[.])?landtag[.]brandenburg[.]de/de/meldungen/termine_des_landtages_brandenburg_[^/?#[:space:]]+/[0-9]{1,10}$'
    or w->'version' is distinct from '1'::jsonb or jsonb_typeof(w->'termine') is distinct from 'array'
    or not coalesce(w->>'artikelstandHash' ~ '^[a-f0-9]{64}$' and w->>'belegHash' ~ '^[a-f0-9]{64}$'
      and w->>'fundstelleUrl' = replace(p_url, 'https://www.', 'https://')
      and w->>'publikationszeitpunktUtc' ~ '^[0-9T:.-]{20,23}Z$', false)
  then return '{}'::jsonb; end if;
  if jsonb_array_length(w->'termine') not between 1 and 40 then return '{}'::jsonb; end if;

  select jsonb_agg(jsonb_build_object('typ', 'sitzungsbeginn', 'tag', t->>'tag', 'uhrzeit', t->>'uhrzeit',
      'originalUrl', t->>'originalUrl', 'stand', t->>'stand') order by ordinal) into termine
    from jsonb_array_elements(w->'termine') with ordinality as list(t, ordinal)
    where t->>'typ' = 'sitzungsbeginn'
      and t->>'originalUrl' ~ '^https://(www[.])?landtag[.]brandenburg[.]de/de/termine/[A-Za-z0-9._()-]+/[0-9]{1,10}$'
      and ((t->>'stand' = 'angekuendigt' and t->>'tag' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and t->>'uhrzeit' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
        or (t->>'stand' in ('abgesagt','unklar') and t->'tag' = 'null'::jsonb and t->'uhrzeit' = 'null'::jsonb));
  if termine is null or jsonb_array_length(termine) <> jsonb_array_length(w->'termine') then return '{}'::jsonb; end if;
  return jsonb_build_object('landes_termine', jsonb_build_object('version', 1, 'termine', termine,
    'artikelstandHash', w->>'artikelstandHash', 'belegHash', w->>'belegHash', 'fundstelleUrl', w->>'fundstelleUrl',
    'publikationszeitpunktUtc', w->>'publikationszeitpunktUtc'));
end
$$;
revoke all on function helmut_authz.land_facts(text, text, text, text, timestamptz, jsonb) from public, anon, authenticated;

-- Enger Leseweg für amtliche Originalverweise bereits zugeordneter Vorgänge.
-- Die Anzeige bindet diese Metadaten erneut an die sichtbare Quellen-ID/URL.
create or replace function public.op03_land_original_refs(p_mandate_id text, p_vorgang_ids text[])
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  land text;
  allowed_sources text[];
  official_url text;
  response jsonb;
begin
  if p_vorgang_ids is null or cardinality(p_vorgang_ids) > 50
     or exists (select 1 from unnest(p_vorgang_ids) id where id is null or id !~ '^[[:alnum:]_-]{1,200}$') then
    raise exception using errcode = 'PT400', message = 'Landesbeleganfrage ungültig';
  end if;
  if not helmut_authz.can_access(p_mandate_id, false) then
    raise exception using errcode = 'PT403', message = 'Mandatsbeleg nicht verfügbar';
  end if;
  select lower(btrim(p.bundesland)) into land from public.mandate_profiles p
    where p.user_id = p_mandate_id and lower(p.politische_ebene) = 'landtag'
      and p.aktiv is true and p.geloescht_at is null;
  if land in ('berlin', 'be') then
    allowed_sources := array['be-landesregierung', 'be-landtag-presse', 'be-landtag-anfragen', 'be-landtag-pardok-wp20', 'be-plenum'];
    official_url := '^https://(www[.])?(berlin[.]de|parlament-berlin[.]de|pardok[.]parlament-berlin[.]de)/[^?#[:space:]]+$';
  elsif land in ('brandenburg', 'bb') then
    allowed_sources := array['bb-landesparlament', 'bb-landtag-presse', 'bb-landtag-plenum',
      'bb-landtag-ausschuesse', 'bb-plenum', 'bb-landtag-beschlossene-gesetze'];
    official_url := '^https://(www[.])?(landtag[.]brandenburg[.]de|parlamentsdokumentation[.]brandenburg[.]de)/[^?#[:space:]]+$';
  else
    return '{}'::jsonb;
  end if;

  with binding as (
    select distinct d.vorgang_id, r.id, r.url, r.source_id, beschluss.seite
      from public.decisions d
      join public.ko_document_links l on l.knowledge_object_id = d.knowledge_object_id
      join public.raw_documents r on r.id = l.raw_document_id
      cross join lateral (select case when r.source_id = 'bb-landtag-beschlossene-gesetze'
        then helmut_authz.bb_beschluss_seite(r.url) end as seite) beschluss
      where d.user_id = p_mandate_id and d.vorgang_id = any(p_vorgang_ids)
        and d.knowledge_object_id = 'ko-' || d.vorgang_id
        and r.source_id = any(allowed_sources)
        and r.source_type in ('parliament', 'government')
        and ((r.source_id = 'bb-landtag-beschlossene-gesetze' and beschluss.seite is not null
            and (r.canonical_url is null or helmut_authz.bb_beschluss_seite(r.canonical_url) = beschluss.seite))
          or (r.source_id <> 'bb-landtag-beschlossene-gesetze'
            and coalesce(r.url, r.canonical_url) ~ official_url and (r.url is null or r.url ~ official_url)
            and (r.canonical_url is null or r.canonical_url ~ official_url)))
        and length(coalesce(r.url, r.canonical_url)) <= 700
        and length(coalesce(r.canonical_url, '')) <= 700
  ), beschlussverzeichnis as (
    select r.id, r.raw->'helmutBrandenburgBeschlussstand' as stand from public.raw_documents r
    where land in ('brandenburg', 'bb') and r.source_id = 'bb-landtag-beschlossene-gesetze'
      and r.source_type = 'parliament' and r.retrieved_at <= statement_timestamp()
      and helmut_authz.bb_beschluss_seite(r.url) =
        'https://landtag.brandenburg.de/de/parlament/plenum_und_gesetze/beschlossene_gesetze/beschlossene_gesetze_der_8._wahlperiode/39257?skip=0'
    order by r.retrieved_at desc, r.id desc limit 2
  ), identities as (
    select vorgang_id, id from binding
    union
    select b.vorgang_id, r.id from binding b cross join beschlussverzeichnis r
    where b.source_id = 'bb-plenum' and b.url ~
      '^https://(www[.])?parlamentsdokumentation[.]brandenburg[.]de/starweb/LBB/ELVIS/parladoku/w8/drs/(ab_[0-9]+/)?[0-9]+[.]pdf$'
      and exists (select 1 from beschlussverzeichnis belegt where jsonb_path_exists(belegt.stand,
        '$.beschluesse[*].drucksachen[*] ? (@.url == $url || @.url == $www)',
        jsonb_build_object('url', replace(b.url, 'https://www.', 'https://'),
          'www', replace(replace(b.url, 'https://www.', 'https://'), 'https://', 'https://www.'))))
    union
    select b.vorgang_id, current_version.id from binding b
      cross join lateral (select r.id from public.raw_documents r
        where r.source_id = b.source_id and r.source_type = 'parliament'
          and r.retrieved_at <= statement_timestamp()
          and case when b.seite is not null then helmut_authz.bb_beschluss_seite(r.url) = b.seite
            else replace(r.url, 'https://www.', 'https://') = replace(b.url, 'https://www.', 'https://')
              and (r.canonical_url is null or r.canonical_url ~ official_url) end
        order by r.retrieved_at desc, r.id desc limit 2) current_version
      where (b.source_id = 'bb-landtag-ausschuesse'
          and replace(b.url, 'https://www.', 'https://') like 'https://landtag.brandenburg.de/de/termine/%')
        or b.seite is not null
  ), complete_bindings as (
    -- Eine abgeschnittene Menge kann eine neuere Fassung oder die sichtbare Bindung verlieren.
    select vorgang_id from identities group by vorgang_id having count(*) <= 40
  ), linked as (
    select i.vorgang_id, r.id, r.url, r.source_id, r.source_type,
      case when r.source_id <> 'bb-landtag-beschlossene-gesetze' or
        helmut_authz.bb_beschluss_seite(r.canonical_url) = helmut_authz.bb_beschluss_seite(r.url)
        then r.canonical_url end as canonical_url,
      helmut_authz.land_facts(r.source_id, coalesce(r.url, r.canonical_url), r.wahlperiode, r.content_hash, r.retrieved_at, r.raw) as facts
      from complete_bindings c join identities i using (vorgang_id)
      join public.raw_documents r on r.id = i.id
  )
  select coalesce(jsonb_object_agg(vorgang_id, originals), '{}'::jsonb) into response
  from (select vorgang_id,
      jsonb_agg(jsonb_build_object('id', id, 'url', url, 'canonical_url', canonical_url,
        'source_id', source_id, 'source_type', source_type) || facts order by id) originals
    from linked group by vorgang_id) grouped;
  return response;
end
$$;

-- Die Berliner XML-Terminbestände liefern nur redigierte amtliche Kalenderdaten.
-- Neueste bestätigte Beobachtung je genauem Original; gleichzeitige Fassungen
-- werden wie ein fehlender Bestand behandelt.
create or replace function helmut_authz.berlin_sitzungsstaende(p_mandate_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  response jsonb;
begin
  if not helmut_authz.can_access(p_mandate_id, false) or not exists (
    select 1 from public.mandate_profiles p where p.user_id = p_mandate_id
      and lower(p.politische_ebene) = 'landtag' and lower(btrim(p.bundesland)) in ('berlin','be')
  ) then return '[]'::jsonb; end if;
  with newest as (
    select r.id,r.url,r.canonical_url,r.source_id,r.source_type,r.content_hash,r.retrieved_at,
      r.raw->'helmutBerlinSitzungsstand' as stand,
      dense_rank() over (partition by r.source_id order by r.retrieved_at desc) as rank,
      count(*) over (partition by r.source_id,r.retrieved_at) as versions
    from public.raw_documents r
    where r.source_type = 'parliament' and r.retrieved_at <= statement_timestamp()
      and ((r.source_id = 'be-landtag-termine-plenum' and r.url = 'https://www.parlament-berlin.de/appointments_plen_utf8.xml')
        or (r.source_id = 'be-landtag-termine-ausschuesse' and r.url = 'https://www.parlament-berlin.de/appointments_com_utf8.xml'))
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'url', n.url, 'canonical_url', n.canonical_url,
    'source_id', n.source_id, 'source_type', n.source_type, 'content_hash', n.content_hash,
    'landes_berlin_termine', jsonb_build_object('version', 1, 'fundstelleUrl', n.url,
      'belegHash', n.content_hash, 'abgerufenAm', n.stand->>'abgerufenAm', 'terminart', n.stand->>'terminart',
      'termine', kalender.termine)) order by n.source_id), '[]'::jsonb) into response
  from newest n
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('id', t->>'id', 'ausschuss', t->>'ausschuss',
      'geaendertAm', t->>'geaendertAm', 'stand', t->>'stand', 'tag', t->>'tag', 'uhrzeit', t->>'uhrzeit')
      order by ordinal), '[]'::jsonb) as termine
    from jsonb_array_elements(case when jsonb_typeof(n.stand->'termine') = 'array'
      and (case when jsonb_typeof(n.stand->'termine') = 'array' then jsonb_array_length(n.stand->'termine') else 201 end) <= 200
      then n.stand->'termine' else '[]'::jsonb end) with ordinality as tt(t, ordinal)
    where t->>'id' ~ '^[0-9]{1,10}$'
      and t->>'ausschuss' ~ '^[[:alpha:]0-9 ()/.,&-]{1,130}$'
      and t->>'geaendertAm' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$'
      and ((t->>'stand' = 'angekuendigt' and t->>'tag' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and t->>'uhrzeit' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
        or (t->>'stand' in ('abgesagt','unklar') and t->'tag' = 'null'::jsonb and t->'uhrzeit' = 'null'::jsonb))
  ) kalender
  where n.rank = 1 and n.versions = 1 and n.stand->'version' = '1'::jsonb
    and n.stand->>'fundstelleUrl' = n.url
    and (n.canonical_url is null or replace(n.canonical_url, 'https://www.', 'https://')
      = replace(n.url, 'https://www.', 'https://'))
    and n.content_hash ~ '^[a-f0-9]{64}$' and n.content_hash = n.stand->>'belegHash' and n.id = 'rd-' || n.content_hash
    and n.stand->>'abgerufenAm' = to_char(n.retrieved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    and n.source_id = 'be-landtag-termine-' || case n.stand->>'terminart' when 'plenum' then 'plenum' when 'ausschuss' then 'ausschuesse' end
    and jsonb_array_length(kalender.termine) = (case when jsonb_typeof(n.stand->'termine') = 'array'
      then jsonb_array_length(n.stand->'termine') else -1 end);
  return response;
end
$$;

create or replace function public.op03_berlin_sitzungsstaende(p_mandate_id text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select helmut_authz.berlin_sitzungsstaende(p_mandate_id) $$;
revoke all on function helmut_authz.berlin_sitzungsstaende(text), public.op03_berlin_sitzungsstaende(text)
  from public, anon, authenticated, service_role;
grant execute on function helmut_authz.berlin_sitzungsstaende(text), public.op03_berlin_sitzungsstaende(text) to authenticated;

-- Öffentliches DIP-Metadatum bleibt an die eigene Entscheidung und den
-- bereits verknüpften Originalstand gebunden. Geschützte Wissensobjekte
-- benötigen zusätzlich denselben Beleg im bestätigten aktuellen Manifest.
create or replace function helmut_authz.dip_original_matches_archive(p_ko text, p_document jsonb)
returns boolean language plpgsql stable security invoker set search_path = ''
as $$
declare
  protected boolean;
  archived jsonb;
begin
  if to_regclass('public.helmut_ko_quellenfassungen') is null then return true; end if;
  execute 'select exists (select 1 from public.helmut_ko_quellenfassungen where knowledge_object_id = $1)'
    into protected using p_ko;
  if not protected then return true; end if;
  if to_regclass('public.helmut_ko_quellen') is null then return false; end if;
  execute 'select public.helmut_quellenfassung_dokument(q.raw_document_id,
      q.raw_source_version_id, q.raw_source_version_sha256, q.source_archive)
    from public.helmut_ko_quellen q
    where q.knowledge_object_id = $1 and q.raw_document_id = $2 and q.geschuetzt and q.manifest_vollstaendig'
    into archived using p_ko, p_document->>'id';
  if archived is null then return false; end if;
  return jsonb_build_object('id', archived->>'id', 'url', archived->>'url', 'canonical_url', archived->>'canonical_url',
    'title', archived->>'title', 'published_at', (archived->>'published_at')::timestamptz,
    'document_type', archived->>'document_type', 'source_id', archived->>'source_id',
    'dip_quellfelder', archived->'raw'->'helmutDipQuellfelder') = p_document
    and archived->>'source_type' = 'bundestag';
end
$$;
revoke all on function helmut_authz.dip_original_matches_archive(text, jsonb) from public, anon, authenticated, service_role;

-- dip-quellfelder.js hasht in seiner festen Feldreihenfolge, während jsonb
-- die Objektfelder umsortiert. Die V2-Reihenfolge bindet auch die Bezugsnummern.
create or replace function helmut_authz.dip_fields_hash_v2(p_fields jsonb)
returns text language sql immutable strict set search_path = ''
as $$
  with keys as (
    select * from unnest(array['version', 'herkunft', 'dokumentId', 'originaltitel', 'dokumenttyp',
      'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung']) with ordinality as x(key, n)
  ), serialized as (
    select k.key, k.n, case
      when k.key = 'bindung' then wrap.ordered
      when jsonb_typeof(p_fields->k.key) = 'array' then leaf.items
      else (p_fields->k.key)::text end as value
    from keys k
    cross join lateral (
      select '{' || string_agg(to_jsonb(f)::text || ':' || (p_fields->'bindung'->f)::text, ',' order by i) || '}' as ordered
      from unnest(array['titel', 'url', 'publikation', 'typ']) with ordinality as b(f, i)
      where k.key = 'bindung'
    ) wrap
    cross join lateral (
      select '[' || coalesce(string_agg(obj.value, ',' order by r.i), '') || ']' as items
      from jsonb_array_elements(case when jsonb_typeof(p_fields->k.key) = 'array'
        then p_fields->k.key else '[]'::jsonb end) with ordinality as r(item, i)
      cross join lateral (
        select '{' || string_agg(to_jsonb(f)::text || ':' || (r.item->f)::text, ',' order by j) || '}' as value
        from unnest(case k.key when 'urheber' then array['titel', 'bezeichnung', 'einbringer', 'rolle']
          when 'ressort' then array['titel', 'federfuehrend']
          when 'vorgangsbezug' then array['id', 'titel', 'vorgangstyp']
          else array[]::text[] end) with ordinality as members(f, j)
      ) obj
    ) leaf
  )
  select encode(sha256(convert_to('{' || string_agg(to_jsonb(key)::text || ':' || value, ',' order by n) || '}', 'UTF8')), 'hex')
  from serialized where (select count(value) from serialized) = 11;
$$;
revoke all on function helmut_authz.dip_fields_hash_v2(jsonb) from public, anon, authenticated, service_role;

-- Ein veralteter, aber gültiger Vorgänger ersetzt keinen defekten neueren
-- Stand. Der bestehende Worker speichert den verifizierten Inhalt mit seinem Hash.
create or replace function helmut_authz.dip_procedure_state(p_id text, p_type text)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  prefix text := 'main-dipstand-' || p_id || '-';
  value jsonb;
  root jsonb;
  row_id text;
  read_at text;
  steps jsonb;
  total integer;
begin
  if p_id is null or p_id !~ '^[1-9][0-9]{0,11}$' then return null; end if;
  select s.id, s.data into row_id, value from public.helmut_store s
    where s.id like prefix || '%' order by s.data->>'gelesenAm' desc nulls first, s.id desc limit 1;
  if value is null or octet_length(value::text) > 160000
    or value->'version' is distinct from '1'::jsonb
    or row_id is distinct from prefix || (value->>'hash')
    or value->>'hash' is distinct from encode(sha256(convert_to(public.helmut_quellenfassung_json(value - 'hash'), 'UTF8')), 'hex')
    or jsonb_typeof(value->'positionen') is distinct from 'array'
    or jsonb_typeof(value->'positionenVollstaendig') is distinct from 'boolean' then return null;
  end if;
  root := value->'vorgang';
  read_at := value->>'gelesenAm';
  if root->>'id' is distinct from p_id or root->>'vorgangstyp' is distinct from p_type
    or root->'wahlperiode' is distinct from '21'::jsonb or root->>'typ' is distinct from 'Vorgang'
    or jsonb_typeof(root->'titel') is distinct from 'string' or length(root->>'titel') not between 1 and 2400
    or not (root ? 'beratungsstand')
    or jsonb_typeof(root->'beratungsstand') not in ('string', 'null') or length(root->>'beratungsstand') > 2400
    or coalesce(read_at, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    or not coalesce(pg_input_is_valid(read_at, 'timestamp with time zone'), false)
    or not coalesce(pg_input_is_valid(root->>'aktualisiert', 'timestamp with time zone'), false)
    or length(root->>'aktualisiert') > 60 or root->>'aktualisiert' !~ 'T'
    or jsonb_array_length(value->'positionen') > 12 then return null;
  end if;
  if to_char(read_at::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') <> read_at
    or read_at::timestamptz > statement_timestamp() or (root->>'aktualisiert')::timestamptz > read_at::timestamptz
    or (root->>'dokumentdatum' is not null and (not pg_input_is_valid(root->>'dokumentdatum', 'date')
      or root->>'dokumentdatum' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or root->>'dokumentdatum' > left(read_at, 10))) then return null;
  end if;
  select count(distinct step->>'id'), coalesce(jsonb_agg(jsonb_build_object(
    'id', step->'id', 'datum', step->'dokumentdatum', 'phase', step->'vorgangsposition',
    'zuordnung', step->'zuordnung', 'dokumentart', step->'dokumentart',
    'fortsetzung', step->'fortsetzung', 'nachtrag', step->'nachtrag',
    'originalUrl', fundstelle->'pdf_url', 'dokumentnummer', fundstelle->'dokumentnummer',
    'beschluesse', '[]'::jsonb, 'ueberweisungen', '[]'::jsonb) order by n), '[]'::jsonb)
    into total, steps
    from jsonb_array_elements(value->'positionen') with ordinality as p(step, n)
    cross join lateral (select step->'fundstelle' as fundstelle) f
    where step->>'id' ~ '^[1-9][0-9]{0,11}$' and step->>'vorgang_id' = p_id
      and step->>'zuordnung' in ('BT', 'BR') and step->>'dokumentart' in ('Drucksache', 'Plenarprotokoll')
      and step->>'dokumentdatum' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and pg_input_is_valid(step->>'dokumentdatum', 'date')
      and step->>'dokumentdatum' <= coalesce(root->>'dokumentdatum', left(read_at, 10))
      and jsonb_typeof(step->'vorgangsposition') = 'string' and length(step->>'vorgangsposition') between 1 and 500
      and jsonb_typeof(step->'fortsetzung') = 'boolean' and jsonb_typeof(step->'nachtrag') = 'boolean'
      and fundstelle->>'herausgeber' = step->>'zuordnung' and fundstelle->>'dokumentart' = step->>'dokumentart'
      and fundstelle->>'datum' = step->>'dokumentdatum'
      and jsonb_typeof(fundstelle->'dokumentnummer') = 'string' and length(fundstelle->>'dokumentnummer') between 1 and 80
      and length(fundstelle->>'pdf_url') <= 500
      and fundstelle->>'pdf_url' ~ '^https://dserver[.]bundestag[.]de/(bt[dp]|br[dp])/[0-9]{2}/[A-Za-z0-9_./-]+[.]pdf(#[A-Za-z0-9._=~-]+)?$'
      and fundstelle->>'pdf_url' !~ '/[.]{1,2}/'
      and split_part(fundstelle->>'pdf_url', '/', 4) = lower(step->>'zuordnung') ||
        case when step->>'dokumentart' = 'Plenarprotokoll' then 'p' else 'd' end;
  if total <> jsonb_array_length(value->'positionen') or total <> jsonb_array_length(steps)
    or octet_length(steps::text) > 46000
    or (value->'positionenVollstaendig' = 'true'::jsonb and value->'anzahlPositionen' is distinct from to_jsonb(total))
    or (value->'positionenVollstaendig' = 'false'::jsonb and total <> 0) then return null;
  end if;
  return jsonb_build_object('titel', root->'titel', 'stand', coalesce(root->>'beratungsstand', 'unbekannt'),
    'dokumentdatum', root->'dokumentdatum', 'aktualisiert', root->'aktualisiert', 'gelesenAm', read_at,
    'positionenVollstaendig', value->'positionenVollstaendig', 'schritte', steps);
end
$$;
revoke all on function helmut_authz.dip_procedure_state(text, text) from public, anon, authenticated, service_role;

create or replace function helmut_authz.dip_original_refs(p_mandate_id text, p_vorgang_ids text[])
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  response jsonb;
begin
  if p_vorgang_ids is null or cardinality(p_vorgang_ids) > 50
    or exists (select 1 from unnest(p_vorgang_ids) id where id is null or id !~ '^[[:alnum:]_-]{1,200}$') then
    raise exception using errcode = 'PT400', message = 'DIP-Beleganfrage ungültig';
  end if;
  if not helmut_authz.can_access(p_mandate_id, false) or not exists (
    select 1 from public.mandate_profiles p where p.user_id = p_mandate_id
      and p.politische_ebene = 'bundestag' and p.aktiv is true and p.geloescht_at is null) then
    return '{}'::jsonb;
  end if;

  with binding as (
    select distinct d.vorgang_id, d.knowledge_object_id, r.id
    from public.decisions d
    join public.ko_document_links l on l.knowledge_object_id = d.knowledge_object_id
    join public.raw_documents r on r.id = l.raw_document_id
    where d.user_id = p_mandate_id and d.vorgang_id = any(p_vorgang_ids)
      and d.knowledge_object_id = 'ko-' || d.vorgang_id
      and r.source_id = 'dip' and r.source_type = 'bundestag'
      and r.id ~ '^rd-[a-f0-9]{64}$'
      and r.url ~ '^https://dserver[.]bundestag[.]de/btd/21/[0-9]{3}/21[0-9]{5,7}[.]pdf$'
      and substring(split_part(r.url, '/', 7) from 3 for 3) = split_part(r.url, '/', 6)
      and split_part(r.url, '/', 7) !~ '^210{5,7}[.]pdf$'
      and (r.canonical_url is null or r.canonical_url = r.url)
  ), complete_bindings as (
    select vorgang_id from binding group by vorgang_id having count(*) <= 40
  ), typed as (
    select b.vorgang_id, b.knowledge_object_id, r.id, jsonb_build_object(
      'id', r.id, 'url', r.url, 'canonical_url', r.canonical_url, 'title', r.title,
      'published_at', r.published_at, 'document_type', r.document_type, 'source_id', r.source_id,
      'dip_quellfelder', f.fields) document, f.fields->'vorgangsbezug' as refs,
      jsonb_build_object('id', r.id, 'url', r.url, 'canonical_url', r.canonical_url, 'source_id', 'dip',
        'dip_fraktionen', einbringer.keys, 'dip_tag', f.fields->>'datum', 'dip_hash', f.fields->>'hash') display
    from complete_bindings c join binding b using (vorgang_id)
    join public.raw_documents r on r.id = b.id
    cross join lateral (select r.raw->'helmutDipQuellfelder' fields) f
    cross join lateral (
      select jsonb_agg(fr.actor_key order by fr.sort_key) keys
      from (values (1, 'cdu-csu', 'cdu/csu'), (2, 'spd', 'spd'), (3, 'gruene', 'bündnis 90/die grünen'),
        (4, 'linke', 'die linke'), (5, 'afd', 'afd')) fr(sort_key, actor_key, titel)
      where exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(f.fields->'urheber') = 'array'
          then f.fields->'urheber' else '[]'::jsonb end) u
        where u->'einbringer' = 'true'::jsonb
          -- Dieselben Fraktionsnamen wie im Bundestagskatalog, auch unter C-Locale.
          and translate(normalize(btrim(u->>'titel'), NFC), 'ABCDEFGHIJKLMNOPQRSTUVWXYZÜ', 'abcdefghijklmnopqrstuvwxyzü')
            in ('fraktion ' || fr.titel, 'fraktion der ' || fr.titel))
    ) einbringer
    where length(r.title) between 1 and 16000 and length(r.document_type) between 1 and 80
      -- DIP-Kalendertag und UTC-Speicheranker müssen denselben Originaltag tragen.
      and r.published_at <= statement_timestamp() and r.published_at = date_trunc('day', r.published_at, 'UTC')
      and f.fields->>'datum' = to_char(r.published_at at time zone 'UTC', 'YYYY-MM-DD')
      and (einbringer.keys is not null or f.fields->'version' = '2'::jsonb)
      and jsonb_typeof(f.fields) = 'object' and octet_length(f.fields::text) <= 65536
      and f.fields->'version' in ('1'::jsonb, '2'::jsonb)
      and f.fields->>'herkunft' = 'dip-api-drucksache'
      and f.fields->>'dokumentId' ~ '^[0-9]{1,20}$' and f.fields->>'hash' ~ '^[a-f0-9]{64}$'
      and f.fields->'bindung' = jsonb_build_object('titel', r.title, 'url', r.url, 'typ', r.document_type,
        'publikation', to_char(r.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      and jsonb_typeof(f.fields->'originaltitel') = 'string'
      and jsonb_typeof(f.fields->'dokumenttyp') = 'string' and length(f.fields->>'dokumenttyp') between 1 and 80
      and f.fields->'dokumentart' = '"Drucksache"'::jsonb and jsonb_typeof(f.fields->'datum') = 'string'
      and case when jsonb_typeof(f.fields->'urheber') = 'array' then
        jsonb_array_length(f.fields->'urheber') <= 20 and not exists (
          select 1 from jsonb_array_elements(f.fields->'urheber') u
          where u <> jsonb_build_object('titel', u->'titel', 'bezeichnung', u->'bezeichnung',
            'einbringer', u->'einbringer', 'rolle', u->'rolle')
          or jsonb_typeof(u->'titel') not in ('string', 'null') or jsonb_typeof(u->'bezeichnung') not in ('string', 'null')
          or jsonb_typeof(u->'einbringer') not in ('boolean', 'null') or jsonb_typeof(u->'rolle') not in ('string', 'null'))
        else f.fields->'urheber' = 'null'::jsonb end
      and case when jsonb_typeof(f.fields->'ressort') = 'array' then
        jsonb_array_length(f.fields->'ressort') <= 20 and not exists (
          select 1 from jsonb_array_elements(f.fields->'ressort') rr
          where rr <> jsonb_build_object('titel', rr->'titel', 'federfuehrend', rr->'federfuehrend')
          or jsonb_typeof(rr->'titel') <> 'string' or jsonb_typeof(rr->'federfuehrend') not in ('boolean', 'null'))
        else f.fields->'ressort' = 'null'::jsonb end
      and case when f.fields->'version' = '1'::jsonb then not (f.fields ? 'vorgangsbezug')
        when jsonb_typeof(f.fields->'vorgangsbezug') = 'array' then
          jsonb_array_length(f.fields->'vorgangsbezug') <= 20 and not exists (
            select 1 from jsonb_array_elements(f.fields->'vorgangsbezug') v
            where v <> jsonb_build_object('id', v->'id', 'titel', v->'titel', 'vorgangstyp', v->'vorgangstyp')
            or jsonb_typeof(v->'id') <> 'string' or v->>'id' !~ '^[1-9][0-9]{0,11}$'
            or jsonb_typeof(v->'titel') <> 'string' or length(v->>'titel') = 0
            or jsonb_typeof(v->'vorgangstyp') <> 'string' or length(v->>'vorgangstyp') not between 1 and 120)
          and jsonb_array_length(f.fields->'vorgangsbezug') = (
            select count(distinct v->>'id') from jsonb_array_elements(f.fields->'vorgangsbezug') v)
        else false end
      and not exists (select 1 from jsonb_object_keys(case when jsonb_typeof(f.fields) = 'object'
        then f.fields else '{}'::jsonb end) key where key not in ('version', 'herkunft', 'dokumentId', 'originaltitel',
          'dokumenttyp', 'dokumentart', 'urheber', 'ressort', 'datum', 'vorgangsbezug', 'bindung', 'hash'))
  ), verified as materialized (
    select vorgang_id, id, refs, display from typed where (refs is null or document->'dip_quellfelder'->>'hash'
      = helmut_authz.dip_fields_hash_v2(document->'dip_quellfelder'))
      and helmut_authz.dip_original_matches_archive(knowledge_object_id, document)
  ), bounded as materialized (
    -- Die Stände können sich in mehreren Drucksachen wiederholen. Vor dem
    -- Auflösen begrenzen, wie viele Referenzen die Antwort insgesamt einbettet.
    select vorgang_id, id, refs from (
      select vorgang_id, id, refs, sum(jsonb_array_length(refs)) over (
        order by display->>'dip_tag' desc, vorgang_id, id rows unbounded preceding) as ref_count
      from verified where refs is not null and not exists (
        select 1 from jsonb_array_elements(refs) r where length(r->>'titel') > 2400)
    ) ranked where ref_count <= 24
  ), requested as (
    select distinct ref->>'id' as id, ref->>'vorgangstyp' as kind
    from bounded cross join lateral jsonb_array_elements(refs) as r(ref)
    order by id, kind limit 12
  ), states as materialized (
    select id, kind, helmut_authz.dip_procedure_state(id, kind) as state from requested
  )
  select coalesce(jsonb_object_agg(vorgang_id, originals), '{}'::jsonb) into response
  from (select v.vorgang_id, jsonb_agg(v.display ||
    case when b.refs is null then '{}'::jsonb
      else jsonb_build_object('dip_beratungsstaende', legal_refs.value) end
    order by v.id) originals
    from verified v left join bounded b using (vorgang_id, id)
    cross join lateral (
      select coalesce(jsonb_agg(jsonb_build_object('vorgangId', ref->'id', 'titel', ref->'titel',
        'stand', s.state) order by n), '[]'::jsonb) as value
      from jsonb_array_elements(coalesce(b.refs, '[]'::jsonb)) with ordinality as r(ref, n)
      left join states s on s.id = ref->>'id' and s.kind = ref->>'vorgangstyp'
    ) legal_refs
    group by v.vorgang_id) grouped;
  if octet_length(response::text) > 2097152 then return '{}'::jsonb; end if;
  return response;
end
$$;

create or replace function public.op03_dip_original_refs(p_mandate_id text, p_vorgang_ids text[])
returns jsonb language sql stable security invoker set search_path = ''
as $$ select helmut_authz.dip_original_refs(p_mandate_id, p_vorgang_ids) $$;
revoke all on function helmut_authz.dip_original_refs(text, text[]), public.op03_dip_original_refs(text, text[])
  from public, anon, authenticated, service_role;
grant execute on function helmut_authz.dip_original_refs(text, text[]), public.op03_dip_original_refs(text, text[]) to authenticated;

-- Büro erhält über die Sitzung nur Prüfdaten eines aktuellen, bereits
-- zugeordneten Originalauszugs. Weder der Inhalt noch die interne Rohzeile
-- verlassen die Datenbank. Die Zweckfreigabe wird im Kundenpfad erneut geprüft.
create or replace function helmut_authz.office_original_proof(
  p_mandate_id text, p_vorgang_id text, p_document_id text, p_original_url text, p_profile_update timestamptz
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  current_document jsonb;
  archived_document jsonb;
  protected boolean;
begin
  if p_profile_update is null or p_vorgang_id is null or p_vorgang_id !~ '^[[:alnum:]_-]{1,197}$'
    or p_document_id is null or p_document_id !~ '^rd-[a-f0-9]{64}$'
    or p_original_url is null or length(p_original_url) > 500
    or p_original_url !~ '^https://www[.]destatis[.]de/DE/Presse/Pressemitteilungen/[^?#[:space:]]+[.]html$'
  then return null; end if;
  if not helmut_authz.can_access(p_mandate_id, true) then
    raise exception using errcode = 'PT403', message = 'Bürobeleg nicht verfügbar';
  end if;

  select jsonb_build_object(
    'mandateId', p_mandate_id, 'vorgangId', p_vorgang_id, 'knowledgeObjectId', k.id,
    'id', r.id, 'source_id', r.source_id, 'source_type', r.source_type, 'source_name', r.source_name,
    'url', r.url, 'canonical_url', r.canonical_url, 'title', r.title, 'published_at', r.published_at,
    'content_hash', r.content_hash, 'raw', jsonb_build_object('parlamentsdatenHerkunft', proof.entry),
    'excerptSha256', encode(sha256(convert_to(r.summary, 'UTF8')), 'hex')
  ) into current_document
  from public.raw_documents r
  join public.ko_document_links l on l.raw_document_id = r.id
  join public.knowledge_objects k on k.id = l.knowledge_object_id
  cross join lateral (select r.raw->'parlamentsdatenHerkunft' as entry) proof
  where r.id = p_document_id and k.id = 'ko-' || p_vorgang_id and k.vorgang_id = p_vorgang_id
    and k.understanding_status = 'complete' and r.source_id = 'fach-destatis-aktuell-rss'
    and r.source_type = 'official' and r.link_type = 'direct'
    and r.url = p_original_url
    and r.canonical_url in (r.url, replace(r.url, 'https://www.destatis.de/', 'https://destatis.de/'))
    and r.retrieved_at <= statement_timestamp() and r.published_at <= r.retrieved_at
    and length(r.title) between 1 and 300 and length(r.summary) between 60 and 480
    and r.id = 'rd-' || r.content_hash
    and proof.entry->>'standHash' = r.content_hash
    and proof.entry->>'scope' = 'licensed_rss_excerpt' and proof.entry->>'articleUrl' = r.url
    and length(proof.entry::text) <= 2400
    and proof.entry = jsonb_build_object(
      'version', 1, 'sourceId', r.source_id, 'scope', 'licensed_rss_excerpt',
      'feedUrl', 'https://www.destatis.de/SiteGlobals/Functions/RSSFeed/DE/RSSNewsfeed/Aktuell.xml',
      'licenseUrl', 'https://www.destatis.de/DE/Service/Impressum/_inhalt.html',
      'publisher', 'Statistisches Bundesamt (Destatis)', 'articleUrl', r.url, 'title', r.title,
      'publishedAt', proof.entry->'publishedAt', 'excerptHash', proof.entry->'excerptHash',
      'rights', proof.entry->'rights', 'standHash', r.content_hash,
      'provenanceHash', proof.entry->'provenanceHash')
    and proof.entry->>'excerptHash' ~ '^[a-f0-9]{64}$'
    and proof.entry->>'provenanceHash' ~ '^[a-f0-9]{64}$'
    and (proof.entry->>'publishedAt') = to_char(r.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    and case when jsonb_typeof(proof.entry->'rights') = 'array' then
      not exists (select 1 from jsonb_array_elements_text(proof.entry->'rights') notice
        where notice is null or notice !~ '^(© )?Statistisches Bundesamt [(]Destatis[)],? 20[0-9]{2}[.]?$'
          and notice <> 'Statistisches Bundesamt, Wiesbaden 2019')
      else false end
    and exists (select 1 from public.mandate_profiles p
      where p.user_id = p_mandate_id and p.updated_at = p_profile_update)
    and exists (select 1 from public.decisions d
      where d.user_id = p_mandate_id and d.knowledge_object_id = k.id and d.vorgang_id = k.vorgang_id
        and d.decision in ('Sofort reagieren', 'Beobachten'))
    and not exists (select 1 from public.raw_documents newer where newer.id <> r.id
      and newer.source_id = r.source_id
      and (newer.canonical_url in (r.url, r.canonical_url) or newer.url in (r.url, r.canonical_url))
      and (newer.retrieved_at is null or newer.retrieved_at >= r.retrieved_at));

  if current_document is null then return null; end if;
  -- Für bereits geschützte Wissensobjekte darf eine alte Linkkante allein
  -- keine Freigabe tragen. Archiv und aktuelle kanonische Zeile müssen passen.
  if to_regclass('public.helmut_ko_quellenfassungen') is not null then
    execute 'select exists (select 1 from public.helmut_ko_quellenfassungen where knowledge_object_id = $1)'
      into protected using 'ko-' || p_vorgang_id;
    if protected then
      if to_regclass('public.helmut_ko_quellen') is null then return null; end if;
      execute 'select public.helmut_quellenfassung_dokument(q.raw_document_id,
        q.raw_source_version_id, q.raw_source_version_sha256, q.source_archive)
        from public.helmut_ko_quellen q
        where q.knowledge_object_id = $1 and q.raw_document_id = $2
          and q.geschuetzt and q.manifest_vollstaendig'
        into archived_document using 'ko-' || p_vorgang_id, p_document_id;
      if archived_document is null
        or archived_document->'raw'->'parlamentsdatenHerkunft'
          is distinct from current_document->'raw'->'parlamentsdatenHerkunft'
        or encode(sha256(convert_to(archived_document->>'summary', 'UTF8')), 'hex')
          is distinct from current_document->>'excerptSha256' then return null;
      end if;
    end if;
  end if;
  return current_document;
end
$$;

create or replace function public.op03_office_original_proof(
  p_mandate_id text, p_vorgang_id text, p_document_id text, p_original_url text, p_profile_update timestamptz
)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select helmut_authz.office_original_proof(p_mandate_id, p_vorgang_id, p_document_id, p_original_url, p_profile_update)
$$;

revoke all on function helmut_authz.office_original_proof(text, text, text, text, timestamptz),
  public.op03_office_original_proof(text, text, text, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function helmut_authz.office_original_proof(text, text, text, text, timestamptz),
  public.op03_office_original_proof(text, text, text, text, timestamptz) to authenticated;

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
      and p.proname not in ('op03_session_context', 'op03_revoke_session', 'op03_notification_settings', 'op03_write_user_notes', 'op03_write_task', 'op03_export_rows', 'op03_export_account', 'op03_update_profile_preferences', 'op03_land_original_refs')
  loop
    if has_function_privilege('service_role', func.oid, 'EXECUTE') then
      execute format('grant execute on function public.%I(%s) to service_role', func.proname, func.signature);
    end if;
    execute format('revoke execute on function public.%I(%s) from public, anon, authenticated', func.proname, func.signature);
  end loop;
end
$$;

revoke all on function public.op03_session_context(), public.op03_revoke_session(), public.op03_notification_settings(jsonb),
  public.op03_write_user_notes(text, jsonb, boolean, text),
  public.op03_write_task(text, jsonb, boolean, boolean, text),
  public.op03_export_rows(text, text, integer, integer), public.op03_export_account(text),
  public.op03_update_profile_preferences(text, jsonb, timestamptz), public.op03_land_original_refs(text, text[])
  from public, anon, authenticated, service_role;
grant execute on function public.op03_session_context(), public.op03_revoke_session(), public.op03_notification_settings(jsonb),
  public.op03_write_user_notes(text, jsonb, boolean, text),
  public.op03_write_task(text, jsonb, boolean, boolean, text),
  public.op03_export_rows(text, text, integer, integer), public.op03_export_account(text),
  public.op03_update_profile_preferences(text, jsonb, timestamptz), public.op03_land_original_refs(text, text[]) to authenticated;
revoke all on function public.op03_account_get(text), public.op03_memberships_get(text),
  public.op03_account_transition(text, uuid, bigint, text),
  public.op03_membership_set(text, text, text, boolean, timestamptz, boolean, bigint)
  from public, anon, authenticated;
grant execute on function public.op03_account_get(text), public.op03_memberships_get(text),
  public.op03_account_transition(text, uuid, bigint, text),
  public.op03_membership_set(text, text, text, boolean, timestamptz, boolean, bigint)
  to service_role;

-- Kunden lesen nur mandatsgebundene Daten. Gespeicherte Ausgaben und
-- redaktionelle Belege werden ausschließlich im getrennten Betriebspfad
-- geschrieben. Kontoeinstellungen, Präferenzen, Aufgaben und Notizen
-- verwenden die jeweils gebundenen RPCs.
do $$
declare
  target record;
  allowed_read text;
begin
  for target in select * from (values
    ('profiles', 'id'),
    ('mandate_profiles', 'user_id'),
    ('decisions', 'user_id'),
    ('matching_results', 'user_id'),
    ('office_outputs', 'user_id'),
    ('briefings', 'user_id'),
    ('helmut_store', 'case when left(id, 7) = ''main-p-'' then substr(id, 8) end')
  ) config(table_name, subject)
  loop
    allowed_read := format('helmut_authz.can_access(%s, false)', target.subject);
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
  end loop;
end
$$;

commit;
