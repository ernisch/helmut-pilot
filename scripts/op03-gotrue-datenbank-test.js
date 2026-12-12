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
    assert.deepEqual(ownExport.v3Tabellen.tabellen.matching_runs.map(row => row.id), ["export-a"]);
    for (const table of ["profile_embeddings", "matching_weights"]) {
      assert.deepEqual(ownExport.v3Tabellen.tabellen[table].map(row => row.user_id), ["op03-bestand-a"]);
    }
    assert.deepEqual(ownExport.rawItems.map(row => row.id), ["roh-a"]);
    const serialized = JSON.stringify(ownExport);
    for (const privateValue of ["drittperson@example.invalid", "internes-pruefdetail", "export-b",
      "roh-b", "uneindeutig", "usage-konflikt", "internes-logdetail", "passwordHash", "passwordSalt", "tokenHash", second.email]) {
      assert(!serialized.includes(privateValue), "Auskunft weist nur den vorgesehenen Datenumfang aus");
    }
    console.log("PASS OP 03: Konto-, Audit-, Rohdaten- und relationaler Export bleiben in der bestätigten Inhaberschaft.");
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
    const berlinOriginal = require("../lib/helmut/quellenarchitektur/pardok-parser")
      .parsePardokDocumentsFromString(readFileSync(join(__dirname, "fixtures/landesmodule-20261106/berlin-wp20.xml"), "utf8"),
        { land: "berlin" }).documents
      .map(row => require("../lib/helmut/quellenarchitektur/pardok-dokumentklassen").zuRohdokument(row,
        { sourceId: "be-landtag-pardok-wp20" }))
      .find(row => row.url.includes("/DruckSachen/")).url;
    const bbOriginal = "https://www.landtag.brandenburg.de/de/termine/28._(oeffentliche)_sitzung_des_hauptausschusses/46786";
    assert(readFileSync(join(__dirname, "fixtures/brandenburg-landtag-termine-50253-20261002.html"), "utf8").includes(bbOriginal));
    const literal = (value) => "'" + value.replaceAll("'", "''") + "'";
    psql(`insert into public.raw_documents (id, marker, url, source_id, source_type) values
        ('original-be', 'Kein Kundentext', ${literal(berlinOriginal)}, 'be-landtag-pardok-wp20', 'parliament'),
        ('original-bb', 'Kein Kundentext', ${literal(bbOriginal)}, 'bb-landtag-ausschuesse', 'parliament');
      insert into public.decisions (id, user_id, knowledge_object_id, vorgang_id) values
        ('be-entscheidung', 'op03-bestand-a', 'ko-land-be', 'land-be'),
        ('bb-entscheidung', 'op03-bestand-a', 'ko-land-bb', 'land-bb');
      insert into public.ko_document_links values ('ko-land-be', 'original-be'), ('ko-land-bb', 'original-bb');`);
    const productRuntime = require("../lib/helmut/op03-runtime");
    const storage = require("../lib/helmut/storage");
    const productAuth = require("../lib/helmut/auth");
    for (const [land, id, alternative, original] of [
      ["Berlin", "land-be", "land-bb", berlinOriginal],
      ["Brandenburg", "land-bb", "land-be", bbOriginal]
    ]) {
      psql(`update public.mandate_profiles set politische_ebene='landtag', bundesland=${literal(land)}
        where user_id='op03-bestand-a'`);
      const checked = await productAuth.getAuthContext({ headers: { cookie: originalCookie } });
      await productRuntime.withRequest(async () => {
        productRuntime.bindRequest(checked.op03);
        const sourceRows = await storage.getLandesOriginalverweise("op03-bestand-a", [id, alternative]);
        assert.deepEqual(Object.keys(sourceRows), [id]);
        assert.deepEqual(Object.keys(sourceRows[id][0]).sort(), ["canonical_url", "id", "source_id", "source_type", "url"]);
        const profileNow = await storage.getProfile("op03-bestand-a");
        const visible = { lageBriefing: { vorgaenge: [{ vorgangId: id, sources: [{ url: original }] }] } };
        const prepared = await require("../lib/helmut/parlamentsbelege-produkt").ergaenzeAusgabe(visible, profileNow);
        assert.equal(prepared.lageBriefing.parlamentsKontext.land, land.toLowerCase());
        assert.deepEqual(prepared.lageBriefing.parlamentsKontext.belege.map(row => row.originalUrl), [original]);
      });
    }
    console.log("PASS OP 03: Berliner und Brandenburger Originalverweise bleiben im zugeordneten Mandat und enthalten keine Dokumenttexte.");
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

main().catch(error => {
  // Behauptungen und feste Fehlerklassen enthalten keine OAuth-Tokens.
  const source = String(error.stack || "").split("\n").find(line => line.includes("op03-"));
  console.error("OP-03-Prüfung fehlgeschlagen", error.code || error.name, error.status || "", source || "");
  process.exitCode = 1;
});
