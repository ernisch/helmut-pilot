"use strict";

const assert = require("node:assert/strict");
const { randomBytes, randomUUID, generateKeyPairSync, sign, verify } = require("node:crypto");
const test = require("node:test");
const runtime = require("../lib/helmut/op03-runtime");
const {
  createHostedSupabaseAuth,
  isActiveRecoveryToken, sealActiveRecovery, openActiveRecovery,
  isPendingEnrollmentToken, sealPendingEnrollment, openPendingEnrollment
} = require("../lib/helmut/op03-supabase-auth");

const project = "https://" + "x".repeat(20) + ".supabase.co";
const claims = { sub: randomUUID(), session_id: randomUUID(), aud: "authenticated", role: "authenticated",
  is_anonymous: false, iss: project + "/auth/v1", exp: Math.floor(Date.now() / 1000) + 3600 };
const keyPair = generateKeyPairSync("ed25519");
const hosted = {
  HELMUT_OP03_HOSTED: "1", HELMUT_AUTH_MODE: "accounts", NODE_ENV: "production", SUPABASE_URL: project + "/",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_" + randomBytes(24).toString("base64url"),
  SUPABASE_SECRET_KEY: "sb_secret_" + randomBytes(24).toString("base64url"),
  HELMUT_OP03_COOKIE_KEY: randomBytes(32).toString("base64url")
};

function issuedToken(fields = {}) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const data = encode({ alg: "EdDSA" }) + "." + encode({ ...claims, ...fields });
  return data + "." + sign(null, Buffer.from(data), keyPair.privateKey).toString("base64url");
}

function fixtureProvider({ access = issuedToken(), providerUserId = claims.sub } = {}) {
  const calls = [];
  const fetch = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, project);
    assert.equal(options.redirect, "error");
    assert(options.signal instanceof AbortSignal);
    const headers = new Headers(options.headers);
    const apiKey = headers.get("apikey");
    const authorization = headers.get("authorization");
    const path = url.pathname;
    calls.push(path + url.search);

    if (path === "/rest/v1/rpc/op03_account_get" || path.startsWith("/auth/v1/admin/users/")) {
      assert.equal(apiKey, hosted.SUPABASE_SECRET_KEY);
      assert.equal(authorization, null);
      return Response.json({ id: claims.sub, email: "fixture@example.invalid", app_metadata: { helmut_account_id: "fixture" } });
    }
    assert.equal(apiKey, hosted.SUPABASE_PUBLISHABLE_KEY);
    if (path === "/auth/v1/token" || path === "/auth/v1/verify") {
      assert.equal(authorization, null);
      return Response.json({ access_token: access, refresh_token: "synthetic-refresh", user: { id: claims.sub, email: "fixture@example.invalid" } });
    }
    if (!authorization?.startsWith("Bearer ")) return new Response(null, { status: 401 });
    const [header, payload, signature] = authorization.slice(7).split(".");
    if (!verify(null, Buffer.from(header + "." + payload), keyPair.publicKey, Buffer.from(signature, "base64url"))) {
      return new Response(null, { status: 401 });
    }
    if (path === "/auth/v1/user") return Response.json({ id: providerUserId, is_anonymous: false });
    if (path === "/auth/v1/logout" || path === "/rest/v1/rpc/op03_revoke_session") return new Response(null, { status: 204 });
    assert.equal(path, "/rest/v1/rpc/op03_session_context");
    return Response.json({ account_id: "fixture", mandates: [] });
  };
  return { calls, fetch };
}

test("Hosted-Transport bleibt ohne Opt-in, in Preview und im lokalen Schutz geschlossen", () => {
  const noNetwork = () => assert.fail("Kein Netz bei gesperrtem Profil");
  for (const change of [{ HELMUT_OP03_HOSTED: "" }, { HELMUT_OP03_LOCAL: "1" }, { NODE_ENV: "test" },
    { HELMUT_LOKALER_SCHUTZ: "aktiv" }, { VERCEL: "1" }, { VERCEL_ENV: "preview" },
    { VERCEL_ENV: "production", VERCEL_TARGET_ENV: "preview" }, { HELMUT_AUTH_MODE: "off" }]) {
    const env = { ...hosted, ...change };
    assert.equal(runtime.configured(env), false);
    assert.throws(() => runtime.createRuntime(env, noNetwork), /op03-transport-disabled/);
    assert.throws(() => createHostedSupabaseAuth(env, noNetwork), /op03-transport-disabled/);
  }
  assert.equal(runtime.hostedConfigured({ ...hosted, VERCEL: "1", VERCEL_ENV: "production" }), true);
});

test("Hosted-Transport prüft Ursprung, Schlüsseltypen und vollständige Konfiguration vor Netz", () => {
  const noNetwork = () => assert.fail("Kein Netz bei ungültiger Konfiguration");
  for (const url of [project + "/rest/v1", project + "?unsafe=1", project + "#unzulässig", project + "\n",
    project + ":443", project + ".example.invalid", project.replace("https:", "http:"),
    "https://account@" + "x".repeat(20) + ".supabase.co", "http://127.0.0.1:8899"]) {
    assert.throws(() => runtime.createRuntime({ ...hosted, SUPABASE_URL: url }, noNetwork), /op03-hosted-project-invalid/);
  }
  for (const change of [{ SUPABASE_PUBLISHABLE_KEY: hosted.SUPABASE_SECRET_KEY },
    { SUPABASE_SECRET_KEY: hosted.SUPABASE_PUBLISHABLE_KEY }, { SUPABASE_SECRET_KEY: "" }]) {
    assert.throws(() => runtime.createRuntime({ ...hosted, ...change }, noNetwork), /op03-hosted-key-config/);
  }
  assert.throws(() => runtime.createRuntime({ ...hosted, HELMUT_OP03_AUTH_URL: "http://127.0.0.1:9999" }, noNetwork), /op03-hosted-auth-origin-conflict/);
  assert.throws(() => runtime.createRuntime({ ...hosted, HELMUT_OP03_COOKIE_KEY: "" }, noNetwork), /op03-cookie-key-invalid/);
  assert.equal(runtime.scopedStorageBase("/rest/v1/decisions?select=id", hosted), project);
  for (const path of ["/auth/v1/user", "//anderer-host.invalid/", "/rest/v1/../admin", "/rest/v1/decisions\n"]) {
    assert.throws(() => runtime.scopedStorageBase(path, hosted), /op03-hosted-storage-path-invalid/);
  }
});

test("Hosted-Anmeldung, Refresh und Rücksetzung bestätigen Identität beim Anbieter und trennen Dienstrechte", async () => {
  const { calls, fetch } = fixtureProvider();
  const client = runtime.createRuntime(hosted, fetch);
  const session = await client.auth.signIn({ email: "fixture@example.invalid", password: "synthetic-password" });
  assert.equal(session.authUserId, claims.sub);
  assert.equal(session.sessionId, claims.session_id);
  assert.deepEqual(await client.sessionContext(session.accessToken), { account_id: "fixture", mandates: [] });
  await client.auth.refresh(session.refreshToken);
  await client.auth.redeemRecovery({ email: "fixture@example.invalid", tokenHash: "synthetic-recovery", authUserId: claims.sub });
  await client.auth.provision({ email: "fixture@example.invalid", accountId: "fixture", authUserId: claims.sub });
  await client.requestAdmin("op03_account_get", { p_account_id: "fixture" });
  await client.revokeSession(session.accessToken);
  await client.auth.logout(session.accessToken);
  assert.deepEqual(calls, ["/auth/v1/token?grant_type=password", "/auth/v1/user", "/rest/v1/rpc/op03_session_context",
    "/auth/v1/token?grant_type=refresh_token", "/auth/v1/user", "/auth/v1/verify", "/auth/v1/user",
    "/auth/v1/admin/users/" + claims.sub, "/rest/v1/rpc/op03_account_get", "/rest/v1/rpc/op03_revoke_session",
    "/auth/v1/logout?scope=local"]);
});

test("Hosted verwehrt fremde Claims vor Netz und verwirft nicht bestätigte Anbieterantworten", async () => {
  const { calls, fetch } = fixtureProvider();
  const client = runtime.createRuntime(hosted, fetch);
  for (const fields of [{ iss: "https://anderes-projekt.invalid/auth/v1" }, { aud: "andere-app" },
    { is_anonymous: true }, { role: "service_role" }]) {
    await assert.rejects(() => client.auth.verifySession(issuedToken(fields)), /op03-session-invalid/);
  }
  await assert.rejects(() => client.sessionContext(hosted.SUPABASE_SECRET_KEY), /op03-session-invalid/);
  assert.deepEqual(calls, []);
  const token = issuedToken();
  const otherProvider = fixtureProvider({ providerUserId: randomUUID() });
  await assert.rejects(() => runtime.createRuntime(hosted, otherProvider.fetch).auth.verifySession(token), /op03-session-invalid/);
  const [header, payload] = token.split(".");
  const unreadable = [header, payload, randomBytes(64).toString("base64url")].join(".");
  await assert.rejects(() => client.auth.verifySession(unreadable), (error) => error.status === 401);
  assert.deepEqual(calls, ["/auth/v1/user"]);
  const redirect = runtime.createRuntime(hosted, async () => Response.redirect("https://weiterleitung.invalid/"));
  await assert.rejects(() => redirect.auth.verifySession(token), (error) => error.status === 302);
  await assert.rejects(() => redirect.sessionContext(token), (error) => error.status === 302);
});

test("Hosted-Mandatsanfragen erhalten ausschließlich Publishable-Key und Benutzer-JWT", () => {
  const accessToken = issuedToken();
  runtime.withRequest(() => {
    runtime.bindRequest({ accessToken, mandates: [] });
    const headers = new Headers(runtime.requestHeaders({ "X-Internal": "synthetic" }, {
      apikey: hosted.SUPABASE_SECRET_KEY, Authorization: "Bearer " + hosted.SUPABASE_SECRET_KEY,
      Host: "fremd.invalid", Cookie: "synthetic", Prefer: "return=representation"
    }, hosted));
    assert.equal(headers.get("apikey"), hosted.SUPABASE_PUBLISHABLE_KEY);
    assert.equal(headers.get("authorization"), "Bearer " + accessToken);
    assert.equal(headers.get("prefer"), "return=representation");
    for (const name of ["host", "cookie", "x-internal"]) assert.equal(headers.get(name), null);
  });
});

test("Lokaler Transport bleibt auf Loopback und nutzt sein bestehendes GoTrue-Protokoll", async () => {
  const env = { HELMUT_OP03_LOCAL: "1", HELMUT_AUTH_MODE: "accounts", NODE_ENV: "test", SUPABASE_URL: "http://127.0.0.1:3000",
    HELMUT_OP03_AUTH_URL: "http://127.0.0.1:9999", SUPABASE_ANON_KEY: "synthetic-local-anon",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-local-service" };
  const requests = [];
  const client = runtime.createRuntime(env, async (url, options) => {
    assert.equal(options.redirect, "error");
    requests.push(url);
    if (url.startsWith(env.SUPABASE_URL)) {
      assert.equal(options.headers.Authorization, "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY);
      return new Response(null, { status: 204 });
    }
    return Response.json({ access_token: issuedToken({ iss: env.HELMUT_OP03_AUTH_URL }),
      refresh_token: "local-refresh", user: { id: claims.sub } });
  });
  assert.equal(runtime.localConfigured(env), true);
  assert.equal(runtime.hostedConfigured(env), false);
  await client.auth.signIn({ email: "fixture@example.invalid", password: "synthetic-password" });
  await client.requestAdmin("op03_account_get", {});
  assert.deepEqual(requests, [env.HELMUT_OP03_AUTH_URL + "/token?grant_type=password", env.SUPABASE_URL + "/rest/v1/rpc/op03_account_get"]);
  assert.throws(() => runtime.createRuntime({ ...env, HELMUT_OP03_AUTH_URL: project }), /op03-local-endpoint-required/);
  assert.throws(() => runtime.createRuntime({ ...env, SUPABASE_URL: project }), /op03-local-endpoint-required/);
});

test("Einrichtungs-Envelope ist an ihren eigenen Zweck und Schlüssel gebunden", () => {
  const key = hosted.HELMUT_OP03_COOKIE_KEY;
  const data = { accountId: "fixture-saas", tokenHash: randomBytes(28).toString("hex") };
  const start = sealPendingEnrollment(data, key);
  const recovery = sealActiveRecovery(data, key);
  assert(isPendingEnrollmentToken(start));
  assert(!isPendingEnrollmentToken(recovery));
  assert(!isActiveRecoveryToken(start));
  assert(!start.includes(data.tokenHash));
  assert.deepEqual(openPendingEnrollment(start, key), data);
  assert.equal(openActiveRecovery(start.replace("op03-start.", "op03-reset."), key), null);
  assert.equal(openPendingEnrollment(recovery.replace("op03-reset.", "op03-start."), key), null);
  assert.equal(openPendingEnrollment(start, randomBytes(32).toString("base64url")), null);
  assert.throws(() => sealPendingEnrollment({ ...data, tokenHash: "ungültig " }, key), /op03-enrollment-invalid/);
});
