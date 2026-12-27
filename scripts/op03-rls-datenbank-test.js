"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const migrations = path.join(__dirname, "..", "supabase", "migrations");
const migration = "20261212103000_op03_authz.sql";

async function bereiteOp03RlsVor({ psql }) {
  // GoTrue hat seine Tabellen bereits über die echten Auth-Migrationen angelegt.
  // Nur die Supabase-Helfer sind im lokalen Standalone-Stack separat nötig.
  await psql(`
    do $bootstrap$ begin
      if to_regprocedure('auth.uid()') is null then
        execute $sql$ create function auth.uid() returns uuid language sql stable set search_path = ''
          as 'select (nullif(current_setting(''request.jwt.claims'', true), '''')::jsonb ->> ''sub'')::uuid' $sql$;
      end if;
      if to_regprocedure('auth.jwt()') is null then
        execute $sql$ create function auth.jwt() returns jsonb language sql stable set search_path = ''
          as 'select nullif(current_setting(''request.jwt.claims'', true), '''')::jsonb' $sql$;
      end if;
    end $bootstrap$;

    create table if not exists public.profiles (id text primary key, name text not null);
    create table if not exists public.mandate_profiles (
      user_id text primary key, aktiv boolean not null default false, geloescht_at timestamptz,
      updated_at timestamptz not null default now(), fachpolitische_schwerpunkte text[] not null default '{}',
      regionale_interessen text[] not null default '{}', bevorzugte_kanaele text[] not null default '{}',
      kommunikationsstil text, politische_ebene text, bundesland text, wahlkreis text,
      profil_extras jsonb not null default '{}'::jsonb);
    create table if not exists public.decisions (
      id text primary key, user_id text not null, knowledge_object_id text, vorgang_id text, decision text);
    create table if not exists public.knowledge_objects (
      id text primary key, vorgang_id text not null, understanding_status text not null, ko_version integer not null default 1);
    create table if not exists public.matching_results (id text primary key, user_id text not null);
    create table if not exists public.office_outputs (
      id text primary key, user_id text not null, decision_id text, knowledge_object_id text, channel text, content text not null);
    create table if not exists public.briefings (
      id text primary key, user_id text not null, payload jsonb not null, slot text,
      generated_at timestamptz, created_at timestamptz not null default now());
    create table if not exists public.helmut_store (
      id text primary key, data jsonb not null, updated_at timestamptz not null default now());
    create table if not exists public.raw_documents (
      id text primary key, marker text, url text, canonical_url text, source_id text, source_type text,
      source_name text, title text, summary text, content_hash text, link_type text,
      cluster_id text, confidence text, document_type text,
      published_at timestamptz, retrieved_at timestamptz, wahlperiode text, raw jsonb not null default '{}');
    create table if not exists public.ko_document_links (
      knowledge_object_id text not null, raw_document_id text not null, created_at timestamptz not null default now(),
      primary key (knowledge_object_id, raw_document_id));
    alter table public.raw_documents enable row level security;
    drop policy if exists op03_legacy_shared_fixture on public.raw_documents;
    create policy op03_legacy_shared_fixture on public.raw_documents for select to authenticated using (true);
    grant select on public.raw_documents to public;
    grant select (id) on public.raw_documents to authenticated;
    grant select, insert, update on public.profiles, public.mandate_profiles, public.decisions,
      public.matching_results, public.office_outputs, public.briefings, public.helmut_store to service_role;
  `);
  await psql(fs.readFileSync(path.join(migrations, "20260715_dedup_findings.sql"), "utf8"));
  await psql("grant select,insert on public.raw_documents, public.document_findings to service_role;");
  await psql(fs.readFileSync(path.join(migrations, "20260717_llm_budget_reservation.sql"), "utf8"));
  await psql("grant select,insert,update on public.llm_budget_counters to service_role;"
    + " grant execute on function public.helmut_reserve_llm_call(text,text,integer) to service_role;");
  // Die DIP-Migration ersetzt auch die Queue-Metrik und setzt deren Nur-Titel-Rückgabetyp voraus.
  for (const datei of ["20260808_scalable_job_queue.sql", "20260813090000_jobqueue_outbox.sql",
    "20260813090100_verteilte_grenzen.sql", "20260814090000_queue_verbraucher.sql", "20260814090100_anbieter_steuerung.sql",
    "20261127131039_ko_quellenfassungen.sql", "20261202120000_ko_quellenfassung_standhash_inhalt.sql",
    "20261202140000_ko_abschlussklassen.sql", "20261203120000_titel_only.sql",
    "20261206213500_metrics_ein_pass.sql", migration,
    "20261214235500_speicherentlastung.sql"])
    await psql(fs.readFileSync(path.join(migrations, datei), "utf8"));

  assert.equal(await psql(`select not prosecdef
    and not has_function_privilege('anon', oid, 'execute')
    and not has_function_privilege('authenticated', oid, 'execute')
    and has_function_privilege('service_role', oid, 'execute')
    from pg_proc where oid = to_regprocedure('public.helmut_dip_juengste_staende(text,text[])')`),
    "t", "Die echte DIP-Sammelfunktion muss im lokalen Test nur für die Dienstrolle ausführbar sein.");
}

function makeRequest(restBase, publishableKey) {
  const base = new URL(restBase);
  assert.equal(base.protocol, "http:");
  assert.equal(base.hostname, "127.0.0.1");
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  const prefix = base.href.replace(/\/$/, "");
  return async (token, endpoint, data) => {
    const response = await fetch(prefix + endpoint, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(6000)
    });
    assert.equal(response.ok, true, `OP-03-Prüfabfrage ${endpoint} (HTTP ${response.status})`);
    return response.status === 204 ? null : response.json();
  };
}

async function pruefeOp03Rls({ psql, auth, restBase, publishableKey, serviceKey, createTestIdentity }) {
  assert.equal(typeof createTestIdentity, "function", "Für den RLS-Prüflauf wird eine echte GoTrue-Testidentität benötigt");
  const request = makeRequest(restBase, publishableKey);
  const admin = (rpc, data) => request(serviceKey, `/rpc/${rpc}`, data);
  const uidFor = async (label, accountId) => {
    const email = `op03-rls-${label}@fixture.invalid`;
    const password = `Lokal-Op03-${label}-NurFixture-37!`;
    await createTestIdentity({ email, password, accountId });
    const signIn = () => auth.signIn({ email, password });
    return { signed: await signIn(), signIn };
  };

  const a = await uidFor("a", "op03-rls-a");
  const b = await uidFor("b", "op03-rls-b");
  const d = await uidFor("delegiert", "op03-rls-d");
  const bind = (identity, accountId) => admin("op03_account_transition", {
    p_account_id: accountId, p_auth_user_id: identity.signed.authUserId,
    p_expected_revision: null, p_status: "pending"
  });
  const switchStatus = (row, status) => admin("op03_account_transition", {
    p_account_id: row.account_id, p_auth_user_id: row.auth_user_id,
    p_expected_revision: row.revision, p_status: status
  });
  const member = (row, mandate, options = {}) => admin("op03_membership_set", {
    p_account_id: row.account_id, p_mandate_id: mandate,
    p_role: options.delegated ? "delegate" : "owner", p_can_write: !options.delegated,
    p_valid_until: options.delegated ? new Date(Date.now() + 600000).toISOString() : null,
    p_active: options.active ?? true, p_expected_revision: row.revision
  });

  await psql(`
    insert into public.profiles(id,name) values
      ('op03-mandat-a','synthetisches Mandat A'),('op03-mandat-b','synthetisches Mandat B');
    insert into public.mandate_profiles(user_id,aktiv) values ('op03-mandat-a',true),('op03-mandat-b',true);
    insert into public.decisions(id,user_id) values
      ('entscheidung-a','op03-mandat-a'),('entscheidung-b','op03-mandat-b');
    insert into public.matching_results(id,user_id) values
      ('matching-a','op03-mandat-a'),('matching-b','op03-mandat-b');
    insert into public.helmut_store(id,data) values
      ('main-p-op03-mandat-a','{"tasks":[]}'),('main-p-op03-mandat-b','{"tasks":[]}'),
      ('main','{}'),('main-auth','{}') on conflict (id) do nothing;
  `);
  const aAccount = await switchStatus(await member(await bind(a, "op03-rls-a"), "op03-mandat-a"), "active");
  const bAccount = await switchStatus(await member(await bind(b, "op03-rls-b"), "op03-mandat-b"), "active");
  let dAccount = await switchStatus(await bind(d, "op03-rls-d"), "active");
  const context = (token) => request(token, "/rpc/op03_session_context", {});
  assert.equal(await context(a.signed.accessToken), null, "Die vor der Umschaltung angelegte Sitzung bleibt geschlossen");
  const aa = (await a.signIn()).accessToken;
  const bb = (await b.signIn()).accessToken;
  const dd = (await d.signIn()).accessToken;
  assert.deepEqual((await context(aa)).mandates.map((item) => item.mandate_id), ["op03-mandat-a"]);
  assert.deepEqual((await context(bb)).mandates.map((item) => item.mandate_id), ["op03-mandat-b"]);
  assert.deepEqual((await context(dd)).mandates, []);
  assert.equal((await context(aa)).account_id, aAccount.account_id);
  assert.equal((await context(bb)).account_id, bAccount.account_id);


  for (const [table, column, prefix] of [
    ["profiles", "id", "op03-mandat-"],
    ["mandate_profiles", "user_id", "op03-mandat-"],
    ["decisions", "id", "entscheidung-"],
    ["matching_results", "id", "matching-"],
    ["helmut_store", "id", "main-p-op03-mandat-"]
  ]) {
    assert.deepEqual(await request(aa, `/${table}?select=${column}`), [{ [column]: `${prefix}a` }]);
    assert.deepEqual(await request(bb, `/${table}?select=${column}`), [{ [column]: `${prefix}b` }]);
  }

  for (const [suffix, token] of [["a", aa], ["b", bb]]) {
    const body = { id: `buero-${suffix}`, user_id: `op03-mandat-${suffix}`,
      decision_id: `entscheidung-${suffix}`, content: "Fiktiver Büroentwurf" };
    assert.deepEqual(await request(serviceKey, "/office_outputs?select=id", body), [{ id: body.id }]);
    assert.deepEqual(await request(token, "/office_outputs?select=id"), [{ id: body.id }]);
    const briefing = { id: `briefing-${suffix}`, user_id: `op03-mandat-${suffix}`, payload: { test: true } };
    assert.deepEqual(await request(serviceKey, "/briefings?select=id", briefing), [{ id: briefing.id }]);
    assert.deepEqual(await request(token, "/briefings?select=id"), [{ id: briefing.id }]);
  }

  dAccount = await member(dAccount, "op03-mandat-a", { delegated: true });
  assert.equal((await context(dd)).mandates[0].can_write, false);
  assert.deepEqual(await request(dd, "/office_outputs?select=id"), [{ id: "buero-a" }]);
  await member(dAccount, "op03-mandat-a", { delegated: true, active: false });
  assert.deepEqual((await context(dd)).mandates, []);

  await psql("update public.mandate_profiles set aktiv=false where user_id='op03-mandat-a'");
  assert.deepEqual((await context(aa)).mandates, []);
  assert.deepEqual(await request(aa, "/office_outputs?select=id"), []);
  assert.deepEqual(await request(bb, "/office_outputs?select=id"), [{ id: "buero-b" }]);
  await psql("update public.mandate_profiles set aktiv=true, geloescht_at=now() where user_id='op03-mandat-a'");
  assert.deepEqual((await context(aa)).mandates, []);
  assert.deepEqual(await request(aa, "/briefings?select=id"), []);
  await psql("delete from public.mandate_profiles where user_id='op03-mandat-a'");
  assert.deepEqual((await context(aa)).mandates, []);
  assert.deepEqual(await request(aa, "/decisions?select=id"), []);
  assert.deepEqual((await context(bb)).mandates.map((item) => item.mandate_id), ["op03-mandat-b"]);
  await psql("insert into public.mandate_profiles(user_id,aktiv) values ('op03-mandat-a',true)");
  assert.deepEqual(await request(aa, "/office_outputs?select=id"), [{ id: "buero-a" }]);

  assert.equal(await request(aa, "/rpc/op03_revoke_session", {}), true);
  assert.equal(await request(aa, "/rpc/op03_revoke_session", {}), true);
  assert.equal(await context(aa), null);
  assert.deepEqual(await request(bb, "/office_outputs?select=id"), [{ id: "buero-b" }]);
  assert.deepEqual(await request(bb, "/briefings?select=id"), [{ id: "briefing-b" }]);
  const privileges = await psql(`
    select jsonb_build_object(
      'corpus', has_any_column_privilege('authenticated','public.raw_documents','SELECT'),
      'anon', has_table_privilege('anon','public.profiles','SELECT'),
      'blobWrite', has_any_column_privilege('authenticated','public.helmut_store','UPDATE'),
      'officeWrite', has_any_column_privilege('authenticated','public.office_outputs','INSERT')
        or has_any_column_privilege('authenticated','public.office_outputs','UPDATE'),
      'briefingWrite', has_any_column_privilege('authenticated','public.briefings','INSERT')
        or has_any_column_privilege('authenticated','public.briefings','UPDATE'),
      'notesRpc', has_function_privilege('authenticated',
        'public.op03_write_user_notes(text,jsonb,boolean,text)','EXECUTE'),
      'admin', has_function_privilege('authenticated',
        'public.op03_account_transition(text,uuid,bigint,text)','EXECUTE'),
      'service', has_table_privilege('service_role','public.raw_documents','SELECT'));
  `);
  assert.deepEqual(JSON.parse(privileges), { corpus: false, anon: false, blobWrite: false, officeWrite: false, briefingWrite: false, notesRpc: true, admin: false, service: true });
  console.log("PASS OP 03: echte GoTrue-Sitzungen, getrennte Mandatsdaten, geprüfte Schreibrechte, Delegation, Sitzungswiderruf und geschlossene gemeinsame Daten");
}

async function pruefeOp03RlsRueckweg({ psql }) {
  const snapshot = await psql(`
    select jsonb_build_object(
      'memberships', (select count(*) from helmut_authz.memberships),
      'revocations', (select count(*) from helmut_authz.revoked_sessions),
      'office', (select count(*) from public.office_outputs));
  `);
  await psql(fs.readFileSync(path.join(migrations, `rollback_${migration}`), "utf8"));
  const retained = await psql(`
    select jsonb_build_object(
      'memberships', (select count(*) from helmut_authz.memberships),
      'revocations', (select count(*) from helmut_authz.revoked_sessions),
      'office', (select count(*) from public.office_outputs));
  `);
  assert.deepEqual(JSON.parse(retained), JSON.parse(snapshot));
  const result = await psql(`
    select jsonb_build_object(
      'active', (select count(*) from helmut_authz.accounts where status in ('pending','active')),
      'browser', has_any_column_privilege('authenticated','public.helmut_store','SELECT'),
      'session', has_function_privilege('authenticated','public.op03_session_context()','EXECUTE'),
      'notesRpc', has_function_privilege('authenticated',
        'public.op03_write_user_notes(text,jsonb,boolean,text)','EXECUTE'),
      'officeProof', has_function_privilege('authenticated',
        'public.op03_office_original_proof(text,text,text,text,timestamptz)','EXECUTE'),
      'service', has_table_privilege('service_role','public.office_outputs','SELECT'));
  `);
  assert.deepEqual(JSON.parse(result), { active: 0, browser: false, session: false, notesRpc: false, officeProof: false, service: true });
  console.log("PASS OP 03: Rückweg schließt Kundenregeln und erhält Mitgliedschaften, Widerrufe und Fachdaten");
}

module.exports = { bereiteOp03RlsVor, pruefeOp03Rls, pruefeOp03RlsRueckweg };
