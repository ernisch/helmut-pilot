-- Rückweg nach Schließen des neuen Kundentransports. Konto-/Mandatsbindung,
-- Sperren und alle Fachdaten erhalten. Altzugang separat verifizieren.
begin;

lock table helmut_authz.accounts in share row exclusive mode;
update helmut_authz.accounts
  set status = 'suspended', revision = revision + 1, updated_at = clock_timestamp(),
      sessions_valid_after = greatest(sessions_valid_after, clock_timestamp())
  where status in ('pending', 'active');

revoke all on function public.op03_session_context(), public.op03_revoke_session(), public.op03_notification_settings(jsonb),
  public.op03_write_user_notes(text, jsonb, boolean, text),
  public.op03_write_task(text, jsonb, boolean, boolean, text),
  public.op03_export_rows(text, text, integer, integer), public.op03_export_account(text),
  public.op03_update_profile_preferences(text, jsonb, timestamptz), public.op03_land_original_refs(text, text[])
  from public, anon, authenticated;
revoke all on function helmut_authz.can_access(text, boolean) from public, anon, authenticated;
revoke all on function helmut_authz.berlin_sitzungsstaende(text), public.op03_berlin_sitzungsstaende(text)
  from public, anon, authenticated;
revoke all on function helmut_authz.dip_original_matches_archive(text, jsonb),
  helmut_authz.dip_original_refs(text, text[]), public.op03_dip_original_refs(text, text[])
  from public, anon, authenticated, service_role;
revoke all on function helmut_authz.office_original_proof(text, text, text, text, timestamptz),
  public.op03_office_original_proof(text, text, text, text, timestamptz) from public, anon, authenticated;

do $$
declare
  table_name text;
  policy_name text;
begin
  foreach table_name in array array[
    'profiles', 'mandate_profiles', 'decisions', 'matching_results', 'office_outputs', 'briefings', 'helmut_store'
  ] loop
    execute format('revoke all privileges on table public.%I from public, anon, authenticated', table_name);
    foreach policy_name in array array[
      'op03_read', 'op03_read_scope', 'op03_insert', 'op03_insert_scope', 'op03_update', 'op03_update_scope'
    ] loop
      execute format('drop policy if exists %I on public.%I', policy_name, table_name);
    end loop;
  end loop;
end
$$;
drop trigger if exists op03_guard_output_owner on public.office_outputs;
drop trigger if exists op03_guard_output_owner on public.briefings;
revoke all privileges (id, data, updated_at) on table public.helmut_store from public, anon, authenticated;
revoke all on schema helmut_authz from public, anon, authenticated;

-- Alte Browser-Grants und breite Lese-Policies werden nicht wieder geöffnet.
-- Der dienstgebundene Transport und die bestehende Auth-Ablage bleiben erhalten.
commit;
