"use strict";

const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_PREFIX = "op03.";
const COOKIE_AAD = Buffer.from("helmut-op03-session-v1");

class Op03AuthError extends Error {
  constructor(code, status = 0) {
    super(code);
    this.name = "Op03AuthError";
    this.code = code;
    this.status = status;
  }
}

function localBase(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port
      || url.username || url.password || url.search || url.hash) {
    throw new Op03AuthError("op03-local-endpoint-required");
  }
  return url.href.replace(/\/$/, "");
}

function accountEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!email || email.length > 254 || !email.includes("@")) throw new Op03AuthError("op03-email-invalid");
  return email;
}

function readAccessClaims(token) {
  let payload;
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || token.length > 4096) throw new Error();
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new Op03AuthError("op03-session-invalid", 401);
  }
  if (!UUID.test(payload?.sub) || !UUID.test(payload?.session_id)
      || payload.role !== "authenticated" || !Number.isSafeInteger(payload.exp)) {
    throw new Op03AuthError("op03-session-invalid", 401);
  }
  return { authUserId: payload.sub, sessionId: payload.session_id, expiresAt: payload.exp };
}

function createSupabaseAuth({ baseUrl, publishableKey, serviceKey, fetchImpl = globalThis.fetch } = {}) {
  const base = localBase(baseUrl);
  if (!publishableKey || typeof fetchImpl !== "function") throw new Op03AuthError("op03-auth-config");

  async function request(path, { method = "GET", body, token, admin = false } = {}) {
    if (admin && !serviceKey) throw new Op03AuthError("op03-admin-credential-missing");
    const headers = { apikey: admin ? serviceKey : publishableKey };
    if (admin || token) headers.Authorization = "Bearer " + (admin ? serviceKey : token);
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await fetchImpl(base + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error", signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new Op03AuthError("op03-auth-unavailable");
    }
    if (!response.ok) throw new Op03AuthError("op03-auth-request-rejected", response.status);
    if (response.status === 204 || path.startsWith("/logout")) return null;
    try {
      return await response.json();
    } catch {
      throw new Op03AuthError("op03-auth-response-invalid");
    }
  }

  function verifiedSession(response) {
    const accessToken = response?.access_token;
    if (typeof accessToken !== "string" || typeof response?.refresh_token !== "string" || !response.refresh_token) {
      throw new Op03AuthError("op03-session-invalid", 401);
    }
    const claims = readAccessClaims(accessToken);
    if (response.user?.id !== claims.authUserId || claims.expiresAt <= Math.floor(Date.now() / 1000)) {
      throw new Op03AuthError("op03-session-invalid", 401);
    }
    return { accessToken, refreshToken: response.refresh_token, ...claims };
  }

  async function verifySession(accessToken) {
    const claims = readAccessClaims(accessToken);
    if (claims.expiresAt <= Math.floor(Date.now() / 1000)) throw new Op03AuthError("op03-session-expired", 401);
    const user = await request("/user", { token: accessToken });
    if (user?.id !== claims.authUserId) throw new Op03AuthError("op03-session-invalid", 401);
    return { accessToken, ...claims };
  }

  async function findProvisioned(email, accountId) {
    const rows = await request("/admin/users?filter=" + encodeURIComponent(email) + "&per_page=20", { admin: true });
    if (!Array.isArray(rows?.users) || rows.users.length >= 20) throw new Op03AuthError("op03-account-readback-ambiguous");
    const matches = rows.users.filter((user) => String(user.email || "").toLowerCase() === email);
    if (!matches.length) return null;
    if (matches.length !== 1 || matches[0].app_metadata?.helmut_account_id !== accountId || !UUID.test(matches[0].id)) {
      throw new Op03AuthError("op03-account-binding-conflict", 409);
    }
    return { authUserId: matches[0].id };
  }

  async function provision({ email: rawEmail, accountId, authUserId } = {}) {
    const email = accountEmail(rawEmail);
    if (typeof accountId !== "string" || !accountId || accountId.length > 150) throw new Op03AuthError("op03-account-invalid");
    if (authUserId) {
      if (!UUID.test(authUserId)) throw new Op03AuthError("op03-account-invalid");
      const user = await request("/admin/users/" + authUserId, { admin: true });
      if (user?.id !== authUserId || user?.email?.toLowerCase() !== email || user.app_metadata?.helmut_account_id !== accountId) {
        throw new Op03AuthError("op03-account-binding-conflict", 409);
      }
      return { authUserId };
    }
    const existing = await findProvisioned(email, accountId);
    if (existing) return existing;
    let user;
    try {
      user = await request("/admin/users", {
        admin: true, method: "POST",
        body: { email, email_confirm: true, app_metadata: { helmut_account_id: accountId } }
      });
    } catch (error) {
      const confirmed = await findProvisioned(email, accountId);
      if (confirmed) return confirmed;
      throw error;
    }
    if (!UUID.test(user?.id) || user?.email?.toLowerCase() !== email || user.app_metadata?.helmut_account_id !== accountId) {
      throw new Op03AuthError("op03-account-readback-invalid");
    }
    return { authUserId: user.id };
  }

  async function issueRecovery({ email: rawEmail, authUserId } = {}) {
    const email = accountEmail(rawEmail);
    const response = await request("/admin/generate_link", { admin: true, method: "POST", body: { email, type: "recovery" } });
    if (!response?.hashed_token || !UUID.test(response.id) || response.email?.toLowerCase() !== email
        || (authUserId && response.id !== authUserId)) {
      throw new Op03AuthError("op03-recovery-binding-invalid");
    }
    return { tokenHash: response.hashed_token };
  }

  async function redeemRecovery({ email: rawEmail, tokenHash, authUserId } = {}) {
    const email = accountEmail(rawEmail);
    if (!UUID.test(authUserId) || typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512) {
      throw new Op03AuthError("op03-recovery-invalid", 401);
    }
    const response = await request("/verify", { method: "POST", body: { type: "recovery", token_hash: tokenHash } });
    const session = verifiedSession(response);
    if (session.authUserId !== authUserId || response.user.email?.toLowerCase() !== email) {
      throw new Op03AuthError("op03-recovery-binding-invalid", 401);
    }
    return session;
  }

  async function logout(accessToken) {
    return request("/logout?scope=local", { method: "POST", token: accessToken });
  }

  async function setRecoveryPassword({ session, password, authUserId } = {}) {
    if (session?.authUserId !== authUserId || typeof password !== "string" || password.length < 12 || password.length > 1024) {
      throw new Op03AuthError("op03-recovery-password-invalid", 400);
    }
    const user = await request("/user", { method: "PUT", token: session.accessToken, body: { password } });
    if (user?.id !== authUserId) throw new Op03AuthError("op03-recovery-binding-invalid");
    await logout(session.accessToken);
    return { authUserId };
  }

  async function redeemRecoveryAndSetPassword({ email, tokenHash, password, authUserId }) {
    const session = await redeemRecovery({ email, tokenHash, authUserId });
    return setRecoveryPassword({ session, password, authUserId });
  }

  return {
    provision, issueRecovery, redeemRecovery, setRecoveryPassword, redeemRecoveryAndSetPassword, verifySession, logout,
    async signIn({ email, password }) {
      return verifiedSession(await request("/token?grant_type=password", {
        method: "POST", body: { email: accountEmail(email), password }
      }));
    },
    async refresh(refreshToken) {
      return verifiedSession(await request("/token?grant_type=refresh_token", {
        method: "POST", body: { refresh_token: refreshToken }
      }));
    }
  };
}

function cookieKey(value) {
  const key = Buffer.from(String(value || ""), "base64url");
  if (key.length !== 32) throw new Op03AuthError("op03-cookie-key-invalid");
  return key;
}

function sealSession(session, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cookieKey(value), iv);
  cipher.setAAD(COOKIE_AAD);
  const body = Buffer.from(JSON.stringify({ accessToken: session.accessToken, refreshToken: session.refreshToken }));
  const encoded = Buffer.concat([iv, cipher.update(body), cipher.final(), cipher.getAuthTag()]).toString("base64url");
  if (encoded.length > 3800) throw new Op03AuthError("op03-cookie-too-long");
  return SESSION_PREFIX + encoded;
}

function openSession(cookie, value) {
  if (typeof cookie !== "string" || !cookie.startsWith(SESSION_PREFIX) || cookie.length > 3810) return null;
  try {
    const encoded = Buffer.from(cookie.slice(SESSION_PREFIX.length), "base64url");
    const reader = createDecipheriv("aes-256-gcm", cookieKey(value), encoded.subarray(0, 12));
    reader.setAAD(COOKIE_AAD);
    reader.setAuthTag(encoded.subarray(-16));
    const tokens = JSON.parse(Buffer.concat([reader.update(encoded.subarray(12, -16)), reader.final()]).toString("utf8"));
    return typeof tokens.accessToken === "string" && typeof tokens.refreshToken === "string" ? tokens : null;
  } catch {
    return null;
  }
}

module.exports = { createSupabaseAuth, localBase, Op03AuthError, sealSession, openSession, SESSION_PREFIX };
