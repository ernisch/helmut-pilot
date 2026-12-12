"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const http = require("node:http");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtempSync, rmSync, realpathSync } = require("node:fs");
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
      HELMUT_STORAGE_BACKEND: "supabase", HELMUT_V3_STORE: "on",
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
    const activate = await fetch(appBase + "/api/auth/op03-password", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: first.id, tokenHash: link.tokenHash, password: newPassword })
    });
    assert.equal(activate.status, 200);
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
    assert.equal((await profile.json()).fullName, "Bestand A");
    const exported = await fetch(appBase + "/api/privacy/export", { headers: { Cookie: originalCookie } });
    assert.equal(exported.status, 200);
    const ownExport = await exported.json();
    assert.equal(ownExport.profile.id, "op03-bestand-a");
    assert.equal(ownExport.vollstaendig, false);
    const csrfReply = await fetch(appBase + "/api/security/csrf", { headers: { Cookie: originalCookie } });
    assert.equal(csrfReply.status, 200);
    const csrf = await csrfReply.json();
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
    const deleteReply = await fetch(appBase + "/api/privacy/delete", {
      method: "POST",
      headers: { Cookie: originalCookie, "Content-Type": "application/json", "X-CSRF-Token": csrf.token },
      body: JSON.stringify({ confirm: "DELETE" })
    });
    assert.equal(deleteReply.status, 409);
    assert.equal(psql("select count(*) from public.profiles where id='op03-bestand-a'"), "1");
    const logout = await fetch(appBase + "/api/auth/logout", { method: "POST", headers: { Cookie: originalCookie } });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(appBase + "/api/auth/session", { headers: { Cookie: originalCookie } });
    assert.equal((await afterLogout.json()).authenticated, false);
    const cookie = await appLogin();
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

main().catch(error => {
  // Behauptungen und feste Fehlerklassen enthalten keine OAuth-Tokens.
  const source = String(error.stack || "").split("\n").find(line => line.includes("op03-"));
  console.error("OP-03-Prüfung fehlgeschlagen", error.code || error.name, error.status || "", source || "");
  process.exitCode = 1;
});
