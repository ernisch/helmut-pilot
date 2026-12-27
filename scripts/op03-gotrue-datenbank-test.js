"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const http = require("node:http");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtempSync, rmSync, realpathSync, readFileSync } = require("node:fs");
const { dirname, join, isAbsolute } = require("node:path");
const { starteDatenbankTor } = require("./fixtures/z3-plattform");
const authPatch = require("./fixtures/auth-store-partial-datenbank");
const { bereiteOp03RlsVor, pruefeOp03Rls, pruefeOp03RlsRueckweg } = require("./op03-rls-datenbank-test");

const host = "127.0.0.1";
const password = "Fiktiver-Einmalzugang-2026!";
const newPassword = "Fiktives-neues-Passwort-2026!";

async function localPort() {
  const reserve = net.createServer().listen(0, host);
  await once(reserve, "listening");
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  return port;
}

async function waitReady(url, child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(400) });
      await response.text();
      if (response.ok) return;
    } catch { /* Startet innerhalb der Prüfzeit */ }
    await new Promise(resolve => setTimeout(resolve, 125));
  }
  throw new Error("Lokaler Prüfdienst nicht bereit: " + new URL(url).pathname);
}

function start(binary, args, env) {
  return spawn(binary, args, { env, stdio: process.env.HELMUT_OP03_DIAG === "1" ? ["ignore", "inherit", "inherit"] : "ignore" });
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill();
  const watchdog = setTimeout(() => child.kill("SIGKILL"), 3000);
  try { await exited; } finally { clearTimeout(watchdog); }
}

function verifyRecoveryArchive({ db, pgUser, psql }) {
  const script = process.env.HELMUT_TEST_OP01_SCRIPT;
  if (!script) return;
  const cluster = process.env.HELMUT_TEST_PG_CLUSTER;
  const pgBin = process.env.HELMUT_TEST_PG_BIN;
  const expectedCommit = process.env.HELMUT_TEST_OP01_COMMIT;
  assert(isAbsolute(script) && isAbsolute(cluster) && isAbsolute(pgBin));
  assert.equal(realpathSync(cluster), realpathSync(psql("show data_directory")));
  assert.match(expectedCommit, /^[0-9a-f]{40}$/);
  const op01 = dirname(dirname(script));
  const git = (...args) => execFileSync("git", args, { cwd: op01, encoding: "utf8", timeout: 5000 }).trim();
  assert.equal(git("rev-parse", "HEAD"), expectedCommit);
  assert.equal(git("status", "--short", "--", script), "");

  const directory = mkdtempSync("/private/tmp/helmut-op03-restore.");
  const archive = join(directory, "op03.archive");
  const key = join(directory, "op03.key");
  const run = (action, ...args) => {
    try {
      return JSON.parse(execFileSync(process.execPath, [
        join(process.cwd(), "scripts/lokal.js"), "--", process.execPath, script, action, ...args
      ], {
        cwd: process.cwd(), env: { PATH: process.env.PATH, LANG: "C" },
        encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"]
      }));
    } catch (error) {
      const diagnostic = String(error.stderr || "").split("\n").find(line => line.startsWith("OP 01:"));
      if (diagnostic) console.error(diagnostic);
      throw new Error("Lokale OP-01-Prüfung fehlgeschlagen: " + action);
    }
  };
  try {
    const expected = psql("select count(*) from pg_namespace where nspname in ('auth','helmut_authz','public')");
    assert.equal(expected, "3");
    run("schluessel", "--schluessel", key);
    const saved = run("sichern", "--cluster", cluster, "--db", db, "--user", pgUser,
      "--pg-bin", pgBin, "--archiv", archive, "--schluessel", key);
    const restored = run("wiederherstellen", "--pg-bin", pgBin, "--archiv", archive, "--schluessel", key);
    assert.equal(restored.sha256, saved.sha256);
    assert.equal(restored.wiederhergestellt, true);
    assert(restored.tabellenGeprueft >= 10);
    console.log("PASS OP 01 / OP 03: verschlüsselter gemeinsamer Snapshot von App-Auth, GoTrue und Mandatsregister in getrennten Cluster wiederhergestellt.");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  assert.equal(process.env.HELMUT_TEST_PG_HOST, host);
  const pgPort = process.env.HELMUT_TEST_PG_PORT;
  const pgUser = process.env.HELMUT_TEST_PG_USER;
  const pgPassword = process.env.PGPASSWORD;
  const goTrue = process.env.HELMUT_TEST_GOTRUE_BIN;
  const postgrest = process.env.HELMUT_TEST_POSTGREST_BIN;
  assert.match(pgPort || "", /^\d{1,5}$/);
  assert.match(pgUser || "", /^[a-z_][a-z0-9_]*$/);
  assert(pgPassword && goTrue && postgrest);
  execFileSync(goTrue, ["version"], { timeout: 5000, stdio: "ignore" });
  const db = "helmut_test_op03_" + crypto.randomBytes(6).toString("hex");
  const toolEnv = { PATH: process.env.PATH, LANG: "C" };
  const psql = (sql, name = db) => execFileSync("psql",
    ["-X", "-h", host, "-p", pgPort, "-U", pgUser, "-d", name, "-tA", "-v", "ON_ERROR_STOP=1"], {
      input: sql, encoding: "utf8", timeout: 20000,
      env: { ...toolEnv, PGPASSWORD: pgPassword, PGCONNECT_TIMEOUT: "3" }
    }).trim();
  assert.match(psql("show server_version", "postgres"), /^17\./);
  psql("create database " + db, "postgres");

  let authProcess;
  let restProcess;
  let gateway;
  let app;
  try {
    const authPort = await localPort();
    const restPort = await localPort();
    const secret = crypto.randomBytes(32).toString("hex");
    const pgUri = "postgres://" + pgUser + ":" + encodeURIComponent(pgPassword) + "@" + host + ":" + pgPort + "/" + db;
    const authBase = "http://" + host + ":" + authPort;
    const restBase = "http://" + host + ":" + restPort;
    const authEnv = {
      ...toolEnv, GOTRUE_DB_DRIVER: "postgres", DATABASE_URL: pgUri + "?search_path=auth,public", DB_NAMESPACE: "auth",
      GOTRUE_API_HOST: host, PORT: String(authPort), API_EXTERNAL_URL: authBase, GOTRUE_SITE_URL: authBase,
      GOTRUE_JWT_SECRET: secret, GOTRUE_JWT_EXP: "3600", GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated", GOTRUE_JWT_ADMIN_ROLES: "service_role",
      GOTRUE_DISABLE_SIGNUP: "true", GOTRUE_EXTERNAL_EMAIL_ENABLED: "true", GOTRUE_MAILER_AUTOCONFIRM: "true"
    };
    const authenticatorPassword = crypto.randomBytes(24).toString("hex");
    psql(`create schema auth;
      create role authenticated nologin;
      create role anon nologin;
      create role service_role nologin bypassrls;
      create role authenticator login noinherit password '${authenticatorPassword}';
      grant anon, authenticated, service_role to authenticator;
      grant usage on schema auth to authenticated, service_role;`);
    execFileSync(goTrue, ["migrate"], { env: authEnv, timeout: 30000, stdio: "pipe" });
    authProcess = start(goTrue, ["serve"], authEnv);
    await waitReady(authBase + "/health", authProcess);
    psql("create table public.matching_runs (id text primary key, user_id text not null, marker text not null);"
      + " create table public.profile_embeddings (user_id text primary key, marker text not null);"
      + " create table public.matching_weights (user_id text primary key, marker text not null);"
      + " create table public.llm_usage (id text primary key, tenant_id text, profile_id text, politician_id text, user_id text,"
      + " model text, call_type text, success boolean, error text, created_at timestamptz not null default now());");
    await bereiteOp03RlsVor({ psql });
    psql("alter table public.mandate_profiles add foreign key(user_id) references public.profiles(id)");
    authPatch.bereiteVor({ psql });
    psql(`insert into public.helmut_store (id, data) values ('main-auth','{"users":[],"sessions":[],"passwordTokens":[],"assignments":[]}') on conflict (id) do nothing`);
    restProcess = start(postgrest, [], {
      ...toolEnv, PGRST_DB_URI: "postgres://authenticator:" + authenticatorPassword + "@" + host + ":" + pgPort + "/" + db, PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: secret, PGRST_SERVER_HOST: host, PGRST_SERVER_PORT: String(restPort), PGRST_LOG_LEVEL: "crit"
    });
    await waitReady(restBase, restProcess);
    gateway = await starteDatenbankTor({ postgrestPort: restPort });

    // Nur der lokale Service-Zugang wird wie im vorhandenen nativen Test eingerichtet.
    // Jede geprüfte Benutzeridentität und jedes Benutzer-Token stammen aus GoTrue.
    const claims = [{ alg: "HS256", typ: "JWT" }, { role: "service_role", exp: Math.floor(Date.now() / 1000) + 3600 }]
      .map(value => Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
    const serviceKey = claims + "." + crypto.createHmac("sha256", secret).update(claims).digest("base64url");
    const publishableKey = "local-op03-fixture";
    Object.assign(process.env, {
      HELMUT_AUTH_MODE: "accounts", HELMUT_OP03_LOCAL: "1",
      HELMUT_OP03_AUTH_URL: authBase, HELMUT_OP03_COOKIE_KEY: crypto.randomBytes(32).toString("base64url"),
      HELMUT_STORAGE_BACKEND: "supabase", HELMUT_V3_STORE: "on", HELMUT_V3_OFFICE: "on",
      HELMUT_PROFILE_DB_MODE: "on", HELMUT_PROFILE_DB_EXCLUSIVE: "on", SUPABASE_URL: gateway.url,
      SUPABASE_ANON_KEY: publishableKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      HELMUT_SUPABASE_AUTH_STORE_ID: "main-auth"
    });
    const runtime = require("../lib/helmut/op03-runtime").createRuntime();
    const { auth } = runtime;
    async function createTestIdentity({ email, accountId, password: initialPassword }) {
      const { authUserId } = await auth.provision({ email, accountId });
      const { tokenHash } = await auth.issueRecovery({ email, authUserId });
      await auth.redeemRecoveryAndSetPassword({ email, authUserId, tokenHash, password: initialPassword });
      return { authUserId };
    }
    await pruefeOp03Rls({ psql, auth, restBase, publishableKey, serviceKey, createTestIdentity });

    const accounts = require("../lib/helmut/accounts");
    const first = await accounts.createUser({ email: "bestand-a@example.invalid", name: "Bestand A",
      politicianId: "op03-bestand-a", role: "abgeordneter", active: true, password });
    const second = await accounts.createUser({ email: "bestand-b@example.invalid", name: "Bestand B",
      politicianId: "op03-bestand-b", role: "abgeordneter", active: true, password });
    const oldA = await accounts.createSession(first.id);
    const oldB = await accounts.createSession(second.id);
    await accounts.recordAudit({
      action: "OP03-fixture-own-account", userId: first.id, politicianId: "op03-bestand-a",
      actorEmail: "drittperson@example.invalid", detail: "internes-pruefdetail"
    });
    await accounts.recordAudit({ action: "OP03-fixture-second-account", userId: second.id });
    await accounts.addDailyInput({ politicianId: "op03-bestand-a", title: "Mandat A Tagesinput", createdBy: "drittperson@example.invalid" });
    const eigenesSystemproblem = { createdAt: "2026-11-28T07:26:24.026Z", scope: "system", errorType: "unknown" };
    const eigenesPipelineproblem = { createdAt: "2026-11-28T07:27:24.026Z", scope: "pipeline", errorType: "timeout" };
    const systemErrors = [
      { ...eigenesSystemproblem, accountId: first.id, scope: "intern-scope", errorType: "intern-klasse",
        message: "intern-fehlertext", path: "intern-pfad", ip: "192.0.2.203", id: "intern-fehler-id" },
      { ...eigenesPipelineproblem, mandateId: "op03-bestand-a", count: 40, retry: 30,
        lastAt: "2026-12-01T22:42:44.429Z", fingerprint: "gemeinsamer-fingerprint" },
      { ...eigenesPipelineproblem, accountId: second.id },
      { ...eigenesPipelineproblem, accountId: first.id, politicianId: "op03-bestand-b" },
      { ...eigenesPipelineproblem, mandateId: "op03-bestand-a", accountId: second.id },
      { ...eigenesPipelineproblem, accountId: first.id, profileId: { id: "op03-bestand-a" } },
      { ...eigenesPipelineproblem },
      { ...eigenesPipelineproblem, accountId: first.id, createdAt: "2026-02-31T12:00:00.000Z" }
    ];
    psql(`update public.helmut_store set data = jsonb_set(data, '{systemErrors}', $test$${JSON.stringify(systemErrors)}$test$::jsonb)
      where id = 'main-auth';`);
    psql(`insert into public.matching_runs values
      ('export-a', 'op03-bestand-a', 'Mandat A Verlauf'), ('export-b', 'op03-bestand-b', 'Mandat B Verlauf');
      insert into public.profile_embeddings values ('op03-bestand-a','Profil A'), ('op03-bestand-b','Profil B');
      insert into public.matching_weights values ('op03-bestand-a','Gewichtung A'), ('op03-bestand-b','Gewichtung B');
      insert into public.llm_usage(id,tenant_id,profile_id,politician_id,user_id,model,call_type,success,error) values
        ('usage-a','op03-bestand-a','op03-bestand-a','op03-bestand-a',null,'lokal','fixture',true,'internes-logdetail'),
        ('usage-b','op03-bestand-b',null,'op03-bestand-b',null,'lokal','fixture',true,null),
        ('usage-konflikt','op03-bestand-b',null,'op03-bestand-a',null,'lokal','fixture',true,null);
      insert into public.helmut_store (id, data) values ('main', '{"rawItems":[
        {"id":"roh-a","politicianId":"op03-bestand-a"}, {"id":"roh-b","politicianId":"op03-bestand-b"},
        {"id":"gemeinsam"}, {"id":"uneindeutig","politicianId":"op03-bestand-a","profileId":"op03-bestand-b"}
      ]}') on conflict (id) do update set data = excluded.data;`);
    psql("insert into public.profiles(id, name) values ('op03-bestand-a', 'Bestand A'), ('op03-bestand-b', 'Bestand B');"
      + " insert into public.mandate_profiles(user_id, aktiv) values ('op03-bestand-a', true), ('op03-bestand-b', true);");
    const operator = await accounts.createUser({ email: "betreiber@example.invalid", name: "Betreiber-Testkonto",
      role: "admin", active: true, password });
    const handler = require("../server");
    app = http.createServer(handler).listen(0, host);
    await once(app, "listening");
    const appBase = "http://" + host + ":" + app.address().port;

    async function appLogin(email = first.email, userPassword = newPassword) {
      const login = await fetch(appBase + "/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: userPassword })
      });
      assert.equal(login.status, 200);
      const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
      assert.match(cookie, email === operator.email ? /^helmut_session=(?!op03\.)/ : /^helmut_session=op03\./);
      return cookie;
    }

    const adminCookie = await appLogin(operator.email, password);
    const csrfReplyAdmin = await fetch(appBase + "/api/security/csrf", { headers: { Cookie: adminCookie } });
    assert.equal(csrfReplyAdmin.status, 200);
    const adminCsrf = (await csrfReplyAdmin.json()).token;
    async function adminAction(action, extra = {}) {
      const response = await fetch(appBase + "/api/admin/op03-transition", {
        method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json", "X-CSRF-Token": adminCsrf },
        body: JSON.stringify({ action, accountId: first.id, ...extra })
      });
      assert.equal(response.status, 200, action);
      return response.json();
    }
    const plan = await adminAction("plan", { confirmedEmail: first.email });
    await adminAction("prepare", { confirmedEmail: first.email, expectedVersion: plan.version });
    const link = await adminAction("issue");
    const invitation = new URL(link.inviteUrl);
    assert.equal(invitation.origin, appBase);
    assert.equal(invitation.search, "");
    const enrollmentToken = new URLSearchParams(invitation.hash.slice(1)).get("token");
    assert.match(enrollmentToken, /^op03-start\./);
    const checkEnrollment = () => fetch(appBase + "/api/auth/password-token", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: enrollmentToken })
    });
    assert.deepEqual(await (await checkEnrollment()).json(), { valid: true, purpose: "invite" });
    const activate = await fetch(appBase + "/api/auth/set-password", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: enrollmentToken, password: newPassword })
    });
    assert.equal(activate.status, 200);
    assert.equal((await activate.json()).authenticated, true);
    assert.deepEqual(await (await checkEnrollment()).json(), { valid: false, purpose: null });
    const unready = await accounts.createUser({ email: "op03-vorbereitung@example.invalid", name: "Vorbereitung",
      politicianId: "op03-vorbereitung", role: "abgeordneter", active: false }, { op03Enrollment: true });
    await accounts.updateUser(unready.id, { active: true });
    await assert.rejects(() => accounts.createSession(unready.id), error => error.statusCode === 401);
    await assert.rejects(() => accounts.createPasswordToken(unready.id), error => error.statusCode === 409);
    const unreadyInvite = await fetch(appBase + "/api/admin/users/" + unready.id + "/invite", {
      method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json", "X-CSRF-Token": adminCsrf }, body: "{}"
    });
    assert.equal(unreadyInvite.status, 409);
    assert.equal((await accounts.getUserByIdRaw(unready.id)).op03Transition, undefined);
    console.log("PASS OP 03: versiegelter Ersteinrichtungslink über den Produktpfad, erneuter Zugriff gesperrt und ungeprüfte Neukundenaufnahme geschlossen.");
    assert.equal(await accounts.resolveSession(oldA.token), null);
    assert.equal((await accounts.resolveSession(oldB.token))?.user.id, second.id);
    const originalCookie = await appLogin();
    const state = await fetch(appBase + "/api/auth/session", { headers: { Cookie: originalCookie } });
    assert.equal(state.status, 200);
    const session = await state.json();
    assert.equal(session.authenticated, true);
    assert.deepEqual(session.allowedPoliticians, ["op03-bestand-a"]);
    const profile = await fetch(appBase + "/api/profile/current", { headers: { Cookie: originalCookie } });
    assert.equal(profile.status, 200);
    const beforeProfile = await profile.json();
    assert.equal(beforeProfile.fullName, "Bestand A");
    const exported = await fetch(appBase + "/api/privacy/export", { headers: { Cookie: originalCookie } });
    assert.equal(exported.status, 200);
    const ownExport = await exported.json();
    assert.equal(ownExport.profile.id, "op03-bestand-a");
    assert.equal(ownExport.vollstaendig, true);
    assert.match(ownExport.quittung, /^[0-9a-f-]{36}$/);
    assert.deepEqual(ownExport.v3Tabellen.tabellen.llm_usage.map(row => row.id), ["usage-a"]);
    assert.equal(psql(`select count(*) from helmut_authz.export_receipts
      where id = '${ownExport.quittung}' and mandate_id = 'op03-bestand-a'`), "1");
    assert.deepEqual(ownExport.authDaten.konten.map(row => row.id), [first.id]);
    assert(ownExport.authDaten.sitzungen.some(row => row.createdAt));
    assert.deepEqual(ownExport.authDaten.tagesinputs.map(row => row.title), ["Mandat A Tagesinput"]);
    assert(ownExport.authDaten.auditEreignisse.some(row => row.action === "OP03-fixture-own-account"));
    assert.deepEqual(ownExport.authDaten.systemfehler, [eigenesSystemproblem, eigenesPipelineproblem]);
    const exportSystemErrors = (mandat, systemErrors) => JSON.parse(psql(
      `select helmut_authz.export_system_errors($test$${JSON.stringify({ systemErrors })}$test$::jsonb,
        '${mandat}', '${first.id}');`
    ));
    const marker = { ...eigenesPipelineproblem, createdAt: "2026-11-28T07:28:24.026Z" };
    assert.deepEqual(exportSystemErrors("op03-bestand-a", [
      { ...eigenesSystemproblem, userId: first.id },
      { ...eigenesPipelineproblem, user_id: "op03-bestand-a" },
      { ...eigenesPipelineproblem, userId: first.id, mandateId: "op03-bestand-a" },
      { ...marker, mandateId: "op03-bestand-a" }
    ]), [marker]);
    assert.deepEqual(exportSystemErrors(second.id, [
      { ...eigenesPipelineproblem, userId: second.id },
      { ...marker, mandateId: second.id }
    ]), [marker]);
    const longMandate = "mandat-" + "x".repeat(73);
    assert.deepEqual(exportSystemErrors(longMandate, [
      { ...eigenesPipelineproblem, userId: longMandate },
      { ...marker, mandateId: longMandate }
    ]), [marker]);
    assert.equal(psql(`select count(*) from unnest(array['anon', 'authenticated', 'service_role']) r
      where has_function_privilege(r, 'helmut_authz.export_system_errors(jsonb,text,text)', 'execute');`), "0");
    assert.deepEqual(ownExport.v3Tabellen.tabellen.matching_runs.map(row => row.id), ["export-a"]);
    for (const table of ["profile_embeddings", "matching_weights"]) {
      assert.deepEqual(ownExport.v3Tabellen.tabellen[table].map(row => row.user_id), ["op03-bestand-a"]);
    }
    assert.deepEqual(ownExport.rawItems.map(row => row.id), ["roh-a"]);
    const serialized = JSON.stringify(ownExport);
    for (const privateValue of ["drittperson@example.invalid", "internes-pruefdetail", "export-b",
      "roh-b", "uneindeutig", "usage-konflikt", "internes-logdetail", "passwordHash", "passwordSalt", "tokenHash", second.email,
      "intern-scope", "intern-klasse", "intern-fehlertext", "intern-pfad", "192.0.2.203", "intern-fehler-id",
      "2026-12-01T22:42:44.429Z", "gemeinsamer-fingerprint"]) {
      assert(!serialized.includes(privateValue), "Auskunft weist nur den vorgesehenen Datenumfang aus");
    }
    console.log("PASS OP 03: Konto-, Audit-, Fehler-, Rohdaten- und relationaler Export bleiben in der bestätigten Inhaberschaft.");
    const csrfReply = await fetch(appBase + "/api/security/csrf", { headers: { Cookie: originalCookie } });
    assert.equal(csrfReply.status, 200);
    const csrf = await csrfReply.json();
    const preferenceHeaders = { Cookie: originalCookie, "Content-Type": "application/json", "X-CSRF-Token": csrf.token };
    const preferences = await fetch(appBase + "/api/profile/current", {
      method: "PATCH", headers: preferenceHeaders,
      body: JSON.stringify({ focusTopics: ["Verkehr"], regionalInterests: ["Berlin"], updatedAt: beforeProfile.updatedAt })
    });
    assert.equal(preferences.status, 200);
    const updatedProfile = await preferences.json();
    assert.deepEqual(updatedProfile.focusTopics, ["Verkehr"]);
    assert.deepEqual(updatedProfile.regionalInterests, ["Berlin"]);
    const storedProfile = await fetch(appBase + "/api/profile/current", { headers: { Cookie: originalCookie } });
    assert.deepEqual((await storedProfile.json()).focusTopics, ["Verkehr"]);
    const operatorField = await fetch(appBase + "/api/profile/current", {
      method: "PATCH", headers: preferenceHeaders, body: JSON.stringify({ party: "SPD" })
    });
    assert.equal(operatorField.status, 409);
    const oldPreference = await fetch(appBase + "/api/profile/current", {
      method: "PATCH", headers: preferenceHeaders,
      body: JSON.stringify({ focusTopics: ["Haushalt"], updatedAt: beforeProfile.updatedAt })
    });
    assert.equal(oldPreference.status, 409);
    console.log("PASS OP 03: eigene fachliche Präferenzen versionsgebunden ändern; Betreiberfelder bleiben geschützt.");
    const settings = await fetch(appBase + "/api/user/notification-settings", {
      method: "PATCH",
      headers: { Cookie: originalCookie, "Content-Type": "application/json", "X-CSRF-Token": csrf.token },
      body: JSON.stringify({ briefing: false })
    });
    assert.equal(settings.status, 200);
    assert.equal((await settings.json()).notificationSettings.briefing, false);
    assert.equal((await accounts.getUserByIdRaw(first.id)).notificationSettings.briefing, false);
    assert.equal((await accounts.getUserByIdRaw(second.id)).notificationSettings.briefing, true);
    const note = await fetch(appBase + "/api/notes", {
      method: "POST",
      headers: { Cookie: originalCookie, "Content-Type": "application/json", "X-CSRF-Token": csrf.token },
      body: JSON.stringify({ text: "Synthetische OP-03-Notiz" })
    });
    assert.equal(note.status, 200);
    assert.equal((await note.json()).user_id, "op03-bestand-a");
    const notes = await fetch(appBase + "/api/notes", { headers: { Cookie: originalCookie } });
    assert.equal(notes.status, 200);
    assert.equal((await notes.json()).length, 1);
    const headers = { Cookie: originalCookie, "Content-Type": "application/json", "X-CSRF-Token": csrf.token };
    const task = await fetch(appBase + "/api/tasks", {
      method: "POST", headers, body: JSON.stringify({ title: "Eigenen Vorgang vorbereiten" })
    });
    assert.equal(task.status, 200);
    const taskBody = await task.json();
    assert.equal(taskBody.politicianId, "op03-bestand-a");
    const updatedTask = await fetch(appBase + "/api/tasks/" + encodeURIComponent(taskBody.id), {
      method: "PATCH", headers, body: JSON.stringify({ status: "done" })
    });
    assert.equal(updatedTask.status, 200);
    assert.equal((await updatedTask.json()).status, "done");
    const savedTasks = await fetch(appBase + "/api/tasks", { headers: { Cookie: originalCookie } });
    assert.deepEqual((await savedTasks.json()).map(entry => entry.title), ["Eigenen Vorgang vorbereiten"]);

    const channel = require("../lib/helmut/office").OFFICE_CHANNELS[0];
    const outputId = require("../lib/helmut/storage").officeOutputId("op03-bestand-a", "op03-vorgang", channel);
    assert.match(outputId, /^[a-zA-Z0-9_-]+$/);
    psql(`insert into public.office_outputs (id, user_id, knowledge_object_id, channel, content) values
      ('${outputId}', 'op03-bestand-a', 'ko-op03-vorgang', '${channel}', 'Gespeicherte Testausgabe für Mandat A')`);
    const officeReply = await fetch(appBase + "/api/office/generate", {
      method: "POST", headers, body: JSON.stringify({ vorgangId: "op03-vorgang", outputType: channel })
    });
    assert.equal(officeReply.status, 200);
    assert.deepEqual(await officeReply.json(), { skipped: true, reason: "ko-not-ready" });
    const archiveReply = await fetch(appBase + "/api/privacy/export", { headers: { Cookie: originalCookie } });
    assert.equal(archiveReply.status, 200);
    assert.deepEqual((await archiveReply.json()).v3Tabellen.tabellen.office_outputs.map(row => row.id), [outputId]);
    const officeSession = await auth.signIn({ email: first.email, password: newPassword });
    await require("./fixtures/op03-buero-datenbank").pruefeOp03Buero({
      psql, appBase, headers, accessToken: officeSession.accessToken, restBase, publishableKey
    });
    await pruefeDipOriginale({ psql, cookie: originalCookie });
    await require("./fixtures/op03-landesdatenbank").pruefeOp03Landesfakten({ psql, cookie: originalCookie });
    console.log("PASS OP 03: eigene Aufgaben revisionsgebunden ändern und ungebundene Büroaltstände nur im Mandatsarchiv ausgeben.");
    const deleteReply = await fetch(appBase + "/api/privacy/delete", {
      method: "POST",
      headers: { Cookie: originalCookie, "Content-Type": "application/json", "X-CSRF-Token": csrf.token },
      body: JSON.stringify({ confirm: "DELETE" })
    });
    assert.equal(deleteReply.status, 409);
    assert.equal(psql("select count(*) from public.profiles where id='op03-bestand-a'"), "1");
    const secondCookie = await appLogin();
    const resetRequest = await fetch(appBase + "/api/auth/request-reset", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: first.email })
    });
    assert.equal(resetRequest.status, 200);
    const resetNotice = await resetRequest.json();
    assert.equal(resetNotice.ok, true);
    assert.equal(Object.hasOwn(resetNotice, "resetUrl"), false);

    async function issueActiveAppReset() {
      const issue = await fetch(appBase + "/api/admin/users/" + encodeURIComponent(first.id) + "/invite", {
        method: "POST", headers: { Cookie: adminCookie, "Content-Type": "application/json", "X-CSRF-Token": adminCsrf },
        body: "{}"
      });
      assert.equal(issue.status, 200);
      const resetLink = new URL((await issue.json()).inviteUrl);
      assert.equal(resetLink.origin, appBase);
      assert.equal(resetLink.search, "");
      const token = new URLSearchParams(resetLink.hash.slice(1)).get("token");
      assert.match(token, /^op03-reset\./);
      return token;
    }
    const resetHeaders = { "Content-Type": "application/json" };
    const tryToken = token => fetch(appBase + "/api/auth/password-token", {
      method: "POST", headers: resetHeaders, body: JSON.stringify({ token })
    });
    const firstReset = await issueActiveAppReset();
    const lengthRejected = await fetch(appBase + "/api/auth/set-password", {
      method: "POST", headers: resetHeaders, body: JSON.stringify({ token: firstReset, password: "ä".repeat(37) })
    });
    assert.equal(lengthRejected.status, 400);
    assert.deepEqual(await (await tryToken(firstReset)).json(), { valid: true, purpose: "reset" });
    const stillActive = await fetch(appBase + "/api/auth/session", { headers: { Cookie: originalCookie } });
    assert.equal((await stillActive.json()).authenticated, true);

    const reuseRejected = await fetch(appBase + "/api/auth/set-password", {
      method: "POST", headers: resetHeaders, body: JSON.stringify({ token: firstReset, password: newPassword })
    });
    assert.equal(reuseRejected.status, 409);
    assert.deepEqual(await (await tryToken(firstReset)).json(), { valid: false, purpose: null });
    const unchangedCookie = await appLogin();

    const token = await issueActiveAppReset();
    assert.deepEqual(await (await tryToken(token)).json(), { valid: true, purpose: "reset" });
    const resetPassword = "Neues-lokales-GoTrue-Passwort!";
    const confirmReset = await fetch(appBase + "/api/auth/set-password", {
      method: "POST", headers: resetHeaders, body: JSON.stringify({ token, password: resetPassword })
    });
    assert.equal(confirmReset.status, 200);
    assert.deepEqual(await confirmReset.json(), { ok: true, authenticated: true });
    const resetCookie = (confirmReset.headers.get("set-cookie") || "").split(";")[0];
    assert.match(resetCookie, /^helmut_session=op03\./);
    for (const oldCookie of [originalCookie, secondCookie, unchangedCookie]) {
      const afterReset = await fetch(appBase + "/api/auth/session", { headers: { Cookie: oldCookie } });
      assert.equal((await afterReset.json()).authenticated, false);
    }
    const logout = await fetch(appBase + "/api/auth/logout", { method: "POST", headers: { Cookie: resetCookie } });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(appBase + "/api/auth/session", { headers: { Cookie: resetCookie } });
    assert.equal((await afterLogout.json()).authenticated, false);
    const cookie = await appLogin(first.email, resetPassword);
    console.log("PASS OP 03: aktiver GoTrue-Reset verwirft Überlänge vor Tokenverbrauch, bleibt nach bestätigter Ablehnung nutzbar und widerruft alte Sitzungen.");
    verifyRecoveryArchive({ db, pgUser, psql });
    await adminAction("rollback");
    const after = await fetch(appBase + "/api/auth/session", { headers: { Cookie: cookie } });
    assert.equal((await after.json()).authenticated, false);
    assert.equal(await accounts.resolveSession(oldA.token), null);
    assert.equal((await accounts.resolveSession(oldB.token))?.user.id, second.id);
    const legacy = await accounts.createPasswordToken(first.id, "reset");
    await accounts.setPasswordWithToken(legacy.token, "Erneut-verifiziertes-Passwort!");
    const returned = await accounts.createSession(first.id);
    assert.equal((await accounts.resolveSession(returned.token))?.user.id, first.id);
    console.log("PASS Bestandswechsel über GoTrue mit echter Produktanmeldung, Rückweg und erhaltener zweiter Legacy-Sitzung.");
    await pruefeOp03RlsRueckweg({ psql });
  } finally {
    if (app) await new Promise(resolve => app.close(resolve));
    if (gateway) await gateway.stoppe();
    await Promise.all([stopChild(restProcess), stopChild(authProcess)]);
    psql("drop database " + db, "postgres");
  }
}

async function pruefeDipOriginale({ psql, cookie }) {
  const { normalizeDrucksache } = require("../lib/helmut/dip");
  const { dipDocToRawItem } = require("../lib/helmut/scheduler");
  const { toRawDocumentRow } = require("../lib/helmut/dedup");
  const storage = require("../lib/helmut/storage");
  const auth = require("../lib/helmut/auth");
  const runtime = require("../lib/helmut/op03-runtime");
  const { ergaenzeAusgabe } = require("../lib/helmut/parlamentsbelege-produkt");
  const B = require("../lib/helmut/bundestag-abstimmungslisten");
  const { bundestag: bt } = require("./fixtures/amtliche-serien");
  const migration = "20261212171000_bundestag_abstimmungslesepfad.sql";
  const migrations = join(__dirname, "..", "supabase", "migrations");
  const verkuendungenMigration = "20261212200500_dip_verkuendungen.sql";
  psql(readFileSync(join(migrations, migration), "utf8"));
  psql(readFileSync(join(migrations, verkuendungenMigration), "utf8"));
  psql("notify pgrst, 'reload schema';");
  const originalPosition = require("./fixtures/dip-vorgangsfakten-amtlich.json").documents[0];
  const ref = { id: originalPosition.vorgang_id, titel: originalPosition.titel, vorgangstyp: "Gesetzgebung" };
  const procedure = require("../lib/helmut/dip-vorgangsfakten");
  const readAt = Date.parse("2026-09-20T12:00:00.000Z");
  const originalVerkuendung = "https://www.recht.bund.de/eli/bund/BGBl_1/2026/228";
  const publication = { verkuendungsdatum: "2026-07-29", jahrgang: "2026", heftnummer: "228", originalUrl: originalVerkuendung };
  const verified = await procedure.lese({ vorgangId: ref.id, tag: "2026-09-20" }, {
    env: { DIP_API_KEY: "offline-dip", HELMUT_ANBIETER_STEUERUNG: "on" },
    now: () => readAt, deadlineMs: readAt + 30000,
    fetch: async url => Response.json(new URL(url).pathname.endsWith("/vorgangsposition")
      ? { documents: [originalPosition], numFound: 1, cursor: "" }
      : { ...ref, typ: "Vorgang", wahlperiode: 21, beratungsstand: "Überwiesen",
        datum: originalPosition.datum, aktualisiert: "2026-09-20T09:00:00+02:00",
        verkuendung: [{ verkuendungsblatt_kuerzel: "BGBl I", verkuendungsdatum: publication.verkuendungsdatum,
          jahrgang: publication.jahrgang, heftnummer: publication.heftnummer, pdf_url: originalVerkuendung }] })
  });
  const dipSpeicher = require("../lib/helmut/dip-beratungsstand").speicher({ request: storage.supabaseRequest, storeId: "main" });
  assert.deepEqual((await dipSpeicher.speichern(verified)).vorgang.verkuendungen, [publication]);
  const basis = await dipSpeicher.lesen(ref.id);
  assert.equal(basis.vorgang.verkuendungen, undefined);
  assert.deepEqual((await dipSpeicher.leseMehrere([ref.id])).get(ref.id).vorgang.verkuendungen, [publication]);
  const sponsors = [{ titel: "Fraktion der SPD", einbringer: true, rolle: "U" },
    { titel: "Fraktion der CDU/CSU", einbringer: true, rolle: "U" }];
  const makeDocument = (id, number, original = {}) => ({ ...toRawDocumentRow(dipDocToRawItem(normalizeDrucksache({
    id, titel: "Synthetische DIP-Drucksache", datum: "2026-11-10", drucksachetyp: "Antrag", dokumentart: "Drucksache",
    wahlperiode: 21, fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/081/21${number}.pdf` },
    urheber: sponsors, ...original
  }))), published_at: (original.datum || "2026-11-10") + "T00:00:00.000Z", finding_count: 1 });
  const own = makeDocument("99008119", "08119");
  const foreign = makeDocument("99008120", "08120", { datum: originalPosition.datum, vorgangsbezug: [ref] });
  const other = makeDocument("99008121", "08121", { datum: originalPosition.datum, urheber: [], vorgangsbezug: [ref] });
  const literal = value => "'" + String(value).replaceAll("'", "''") + "'";
  // Die synthetische Abstimmung vom 9. Dezember soll im echten Frischefenster liegen.
  const ausgabezeit = Date.parse("2026-12-10T12:00:00.000Z");
  const abstimmungen = toRawDocumentRow(await B.abstimmungsRohdokument({
    url: B.LISTEN_URL, html: bt.liste, abgerufenAm: new Date(ausgabezeit - 3_600_000).toISOString(),
    originale: [{ url: bt.url, bytes: bt.pdf("21/8119 und 21/8120") }]
  }));
  const gespeichert = await storage.persistiereRohdokumenteWarteschlange([abstimmungen]);
  assert(gespeichert.ok && gespeichert.fundstellenBestaetigt && gespeichert.bestaetigteIds.includes(abstimmungen.id));
  psql(`update public.mandate_profiles set politische_ebene='bundestag' where user_id='op03-bestand-a';
    insert into public.raw_documents select * from jsonb_populate_recordset(null::public.raw_documents,
      ${literal(JSON.stringify([own, foreign, other]))}::jsonb);
    insert into public.decisions (id, user_id, knowledge_object_id, vorgang_id) values
      ('dip-eigen','op03-bestand-a','ko-dip-eigen','dip-eigen'), ('dip-fremd','op03-bestand-b','ko-dip-fremd','dip-fremd'),
      ('dip-bezugsfall','op03-bestand-a','ko-dip-bezugsfall','dip-bezugsfall');
    insert into public.ko_document_links values ('ko-dip-eigen',${literal(own.id)}), ('ko-dip-fremd',${literal(foreign.id)}),
      ('ko-dip-bezugsfall',${literal(other.id)});`);
  const checked = await auth.getAuthContext({ headers: { cookie } });
  await runtime.withRequest(async () => {
    runtime.bindRequest(checked.op03);
    const mandate = "op03-bestand-a";
    const rows = await storage.getDipOriginalverweise(mandate, ["dip-eigen", "dip-fremd", "dip-bezugsfall"]);
    if (!rows["dip-eigen"]) {
      const diagnose = psql(`select jsonb_build_object('gate', (select aktiv and politische_ebene='bundestag' and geloescht_at is null
        from public.mandate_profiles where user_id='op03-bestand-a'), 'type', source_type,
        'urlExact', url=canonical_url, 'dateBound', raw->'helmutDipQuellfelder'->'bindung'->>'publikation'
          = to_char(published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        from public.raw_documents where id=${literal(own.id)};`);
      console.error("DIP-Projektionsfixture", diagnose);
    }
    assert.deepEqual(Object.keys(rows).sort(), ["dip-bezugsfall", "dip-eigen"]);
    assert.equal(rows["dip-eigen"].length, 1);
    assert.deepEqual(Object.keys(rows["dip-eigen"][0]).sort(),
      ["canonical_url", "dip_fraktionen", "dip_hash", "dip_tag", "id", "source_id", "url"]);
    const source = d => ({ name: "DIP", documentId: d.id, url: d.url });
    const vorlage = { lageBriefing: { vorgaenge: [
      { vorgangId: "dip-eigen", sources: [source(own)] }, { vorgangId: "dip-fremd", sources: [
        { ...source(foreign), dipBeratungsstaende: [{ stand: "Fremder Altstand" }] }] },
      { vorgangId: "dip-bezugsfall", sources: [source(other)] }
    ] } };
    const ausgabe = () => ergaenzeAusgabe(vorlage, { id: mandate, parliamentType: "Bundestag" }, { now: () => ausgabezeit });
    const stand = await ausgabe();
    const [eigener, fremder, bezugsfall] = stand.lageBriefing.vorgaenge;
    assert.deepEqual(eigener.sources[0].dipFraktionsaktivitaet?.fraktionen.map(f => f.name), ["CDU/CSU", "SPD"]);
    assert.equal(fremder.sources[0].dipFraktionsaktivitaet, undefined);
    assert.equal(fremder.sources[0].dipBeratungsstaende, undefined);
    const [abstimmung] = eigener.sources[0].dipAbstimmungen;
    assert.equal(abstimmung.originalUrl, bt.url);
    assert.equal(abstimmung.dokumentnummer, "21/8119");
    assert.equal(abstimmung.stimmen.ja, 356);
    assert.equal(fremder.sources[0].dipAbstimmungen, undefined);
    const abstimmungsRpc = id => storage.supabaseRequest("/rest/v1/rpc/op03_bundestag_abstimmungsstaende", {
      method: "POST", body: JSON.stringify({ p_mandate_id: id })
    });
    assert.deepEqual(await abstimmungsRpc("op03-bestand-b"), []);
    assert.equal(B.leseAbstimmungsstand((await abstimmungsRpc(mandate))[0]).abstimmungen.length, 1);
    const altbeleg = structuredClone(vorlage);
    altbeleg.lageBriefing.vorgaenge[0].sources[0].dipDokumentbeleg = {
      documentId: own.id, url: own.url, quellfelderHash: "7".repeat(64)
    };
    const alteAusgabe = await ergaenzeAusgabe(altbeleg, { id: mandate, parliamentType: "Bundestag" });
    assert.equal(alteAusgabe.lageBriefing.vorgaenge[0].sources[0].dipAbstimmungen, undefined);
    const schadstand = { ...abstimmungen, id: "rd-" + "8".repeat(64), content_hash: "8".repeat(64), finding_count: 1,
      title: "Synthetischer neuer Stand mit falscher Signatur", retrieved_at: new Date(ausgabezeit - 60000).toISOString() };
    psql(`insert into public.raw_documents select * from jsonb_populate_record(null::public.raw_documents,
      ${literal(JSON.stringify(schadstand))}::jsonb);`);
    assert.deepEqual(await abstimmungsRpc(mandate), []);
    psql(`delete from public.raw_documents where id=${literal(schadstand.id)};`);
    assert.equal(bezugsfall.sources[0].dipFraktionsaktivitaet, undefined);
    const [beratung] = bezugsfall.sources[0].dipBeratungsstaende;
    assert.equal(beratung.stand, "Überwiesen");
    assert.deepEqual(beratung.verkuendungen, [publication]);
    psql(readFileSync(join(migrations, "rollback_" + verkuendungenMigration), "utf8"));
    const rueckweg = (await ausgabe()).lageBriefing.vorgaenge[2].sources[0].dipBeratungsstaende[0];
    assert.equal(rueckweg.stand, beratung.stand);
    assert.deepEqual(rueckweg.schritte, beratung.schritte);
    assert.equal(rueckweg.verkuendungen, undefined);
    psql(readFileSync(join(migrations, verkuendungenMigration), "utf8"));
    const addonId = "main-dipverkuendung-" + ref.id + "-" + basis.hash;
    psql(`update public.helmut_store set data = data || '{"hash":"falsch"}'::jsonb where id = ${literal(addonId)};`);
    const fehler = (await ausgabe()).lageBriefing.vorgaenge[2].sources[0].dipBeratungsstaende[0];
    assert.equal(fehler.stand, beratung.stand);
    assert.equal(fehler.verkuendungen, undefined);
    assert.deepEqual(beratung.schritte.map(step => [step.datum, step.dokumentart, step.phase, step.originalUrl]),
      [[originalPosition.datum, "Plenarprotokoll", "1. Beratung", originalPosition.fundstelle.pdf_url]]);
    for (const rawField of ["abstract", "mitberaten", "fundstelle", "beschlusstenor"]) {
      assert(!JSON.stringify(rows["dip-bezugsfall"]).includes('"' + rawField + '"'));
    }
    const unconfirmed = { ...verified, gelesenAm: "2026-09-21T12:00:00.000Z", hash: "a".repeat(64) };
    psql(`insert into public.helmut_store (id, data) values
      (${literal("main-dipstand-" + ref.id + "-" + unconfirmed.hash)}, ${literal(JSON.stringify(unconfirmed))}::jsonb);`);
    const unknown = (await ausgabe()).lageBriefing.vorgaenge[2].sources[0].dipBeratungsstaende[0];
    assert.equal(unknown.stand, "unbekannt");
    assert.deepEqual(unknown.schritte, []);
    psql(`update public.raw_documents set raw = jsonb_set(raw,
      '{helmutDipQuellfelder,vorgangsbezug,0,id}', '"998811"'::jsonb) where id = ${literal(other.id)};`);
    assert.deepEqual(await storage.getDipOriginalverweise(mandate, ["dip-bezugsfall"]), {});
    let fallbackReads = 0;
    const failed = await ergaenzeAusgabe(vorlage, { id: mandate, parliamentType: "Bundestag" }, { storage: {
      ...storage,
      getDipOriginalverweise: async () => { throw new Error("synthetische Lesestörung"); },
      getPruefSourcesByVorgaenge: async () => { fallbackReads++; return {}; }
    } });
    assert.equal(fallbackReads, 0);
    assert.equal(failed.lageBriefing.vorgaenge[1].sources[0].dipBeratungsstaende, undefined);
    const bulk = Array.from({ length: 25 }, (_, index) => makeDocument(String(99008122 + index), String(8122 + index).padStart(5, "0"),
      { datum: originalPosition.datum, urheber: [], vorgangsbezug: [ref] }));
    psql(`insert into public.raw_documents select * from jsonb_populate_recordset(null::public.raw_documents,
      ${literal(JSON.stringify(bulk))}::jsonb);
      insert into public.decisions (id, user_id, knowledge_object_id, vorgang_id) values
        ('dip-budget','op03-bestand-a','ko-dip-budget','dip-budget');
      insert into public.ko_document_links select 'ko-dip-budget', id from public.raw_documents
        where id in (${bulk.map(d => literal(d.id)).join(",")});`);
    const limited = (await storage.getDipOriginalverweise(mandate, ["dip-budget"]))["dip-budget"];
    assert.equal(limited.length, 25);
    assert.equal(limited.filter(d => d.dip_beratungsstaende?.length).length, 24);
  });
  psql(readFileSync(join(migrations, "rollback_" + verkuendungenMigration), "utf8"));
  psql(readFileSync(join(migrations, "rollback_" + migration), "utf8"));
  assert.equal(psql("select to_regprocedure('public.op03_bundestag_abstimmungsstaende(text)') is null"), "t");
  console.log("PASS OP 03: DIP-Fraktionsurheberschaft, Beratungsstand und amtliche Abstimmung im eigenen Vorgang, Fremd- und Altbelege gesperrt.");
}

main().catch(error => {
  // Behauptungen und feste Fehlerklassen enthalten keine OAuth-Tokens.
  const source = String(error.stack || "").split("\n").find(line => line.includes("op03-"));
  console.error("OP-03-Prüfung fehlgeschlagen", error.code || error.name, error.status || "", source || "");
  process.exitCode = 1;
});
