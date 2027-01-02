"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");
const {
  createSupabaseAuth, createHostedSupabaseAuth, hostedConfigured, hostedTransportConfig, activeAccessClaims,
  localBase, openSession, sealSession, Op03AuthError
} = require("./op03-supabase-auth");

const wartung = require("./release-wartung");
const requests = new AsyncLocalStorage();
// Diese Routinen lesen laut SQL-Vertrag. PostgREST ruft auch sie mit POST auf.
const LESE_RPC = new Set(["op03_session_context", "op03_office_original_proof",
  "op03_account_get", "op03_memberships_get"]);

function localConfigured(env = process.env) {
  return env.HELMUT_OP03_LOCAL === "1" && env.HELMUT_OP03_HOSTED !== "1" && env.NODE_ENV !== "production"
    && !env.VERCEL && !env.VERCEL_ENV && env.HELMUT_AUTH_MODE === "accounts";
}

function configured(env = process.env) {
  return localConfigured(env) || hostedConfigured(env);
}

function transportConfig(env) {
  if (hostedConfigured(env)) return hostedTransportConfig(env);
  if (!localConfigured(env)) throw new Op03AuthError("op03-transport-disabled");
  return { base: localBase(env.SUPABASE_URL), publishableKey: env.SUPABASE_ANON_KEY, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY };
}

function createRuntime(env = process.env, fetchImpl = globalThis.fetch) {
  const { base, issuer, publishableKey, serviceKey } = transportConfig(env);
  const auth = issuer
    ? createHostedSupabaseAuth(env, fetchImpl)
    : createSupabaseAuth({ baseUrl: env.HELMUT_OP03_AUTH_URL, publishableKey, serviceKey, fetchImpl });

  async function rpc(name, token, body, admin = false) {
    if (!/^op03_[a-z_]+$/.test(name)) throw new Op03AuthError("op03-rpc-invalid");
    const apiKey = admin ? serviceKey : publishableKey;
    if (!apiKey || (!admin && !token)) throw new Op03AuthError("op03-rpc-credential-missing");
    if (issuer && !admin) activeAccessClaims(token, issuer);
    const headers = { apikey: apiKey, "Content-Type": "application/json" };
    if (!admin || !issuer) headers.Authorization = "Bearer " + (admin ? serviceKey : token);
    const schreibend = !LESE_RPC.has(name);
    const payload = JSON.stringify(body ?? {});
    const unklar = () => { if (schreibend) wartung.wirkungUnklar("op03-rpc-schreibantwort"); };
    let response;
    try {
      response = await fetchImpl(base + "/rest/v1/rpc/" + name, {
        method: "POST",
        headers,
        body: payload,
        redirect: "error", signal: AbortSignal.timeout(8000)
      });
    } catch {
      unklar();
      throw new Op03AuthError("op03-database-unavailable");
    }
    if (response.redirected || response.status >= 500 || response.status === 408) unklar();
    if (response.redirected || !response.ok) throw new Op03AuthError("op03-database-request-rejected", response.status);
    if (response.status === 204) return null;
    try { return await response.json(); }
    catch {
      unklar();
      throw new Op03AuthError("op03-database-response-invalid");
    }
  }

  return {
    auth,
    requestAdmin: (name, body) => rpc(name, null, body, true),
    sessionContext: (accessToken) => rpc("op03_session_context", accessToken),
    revokeSession: (accessToken) => rpc("op03_revoke_session", accessToken),
    officeOriginal: (accessToken, body) => rpc("op03_office_original_proof", accessToken, body),
    notificationSettings: (accessToken, patch) => rpc("op03_notification_settings", accessToken, { p_patch: patch }),
    open: (cookie) => openSession(cookie, env.HELMUT_OP03_COOKIE_KEY),
    seal: (session) => sealSession(session, env.HELMUT_OP03_COOKIE_KEY)
  };
}

function withRequest(callback) {
  return requests.run({ session: null }, callback);
}

function bindRequest(session) {
  const request = requests.getStore();
  if (!request || request.session || !session?.accessToken || !Array.isArray(session.mandates)) {
    throw new Op03AuthError("op03-request-binding-invalid");
  }
  request.session = Object.freeze({ ...session, mandates: Object.freeze([...session.mandates]) });
}

function currentSession() {
  return requests.getStore()?.session ?? null;
}

// Die Quellenabfrage ist zu diesem Zeitpunkt bereits mit dem Benutzer-JWT
// bestätigt. Der innere Dienstkontext läuft ausschließlich für die drei
// bestehenden Budget-/Protokolloperationen des gebundenen Mandats.
function withApprovedOffice(mandateId, recheck, callback) {
  const request = requests.getStore();
  if (!request?.session?.mandates.includes(mandateId) || !configured())
    throw new Op03AuthError("op03-office-binding-invalid", 403);
  return requests.run({ ...request, officeMandateId: mandateId, officeRecheck: recheck }, callback);
}

function officeBilling(mandateId) {
  const request = requests.getStore();
  if (!request?.session || request.officeMandateId !== mandateId || !configured())
    throw new Op03AuthError("op03-office-billing-closed", 403);
  const storage = require("./storage");
  const geldwache = betrieb => betrieb ? require("./betriebskosten-budget") : require("./testkosten-budget");
  return {
    recheck: request.officeRecheck,
    reserveProviderRate: (bereich) => withRequest(() => require("./anbieter-steuerung").reserviere(bereich)),
    recordProviderRate: (bereich) => withRequest(() => require("./anbieter-steuerung").melde(bereich)),
    reserveProvider: (betrieb, args) => withRequest(() => geldwache(betrieb).reserviere(args)),
    providerNotSent: (betrieb, ticket, error) => withRequest(() => geldwache(betrieb).nichtGesendet(ticket, error)),
    closeProvider: (betrieb, ticket, result, beleg) => withRequest(() => geldwache(betrieb).abschliessen(ticket, result, beleg)),
    check: (budgets) => withRequest(() => storage.canSpendLlmForTenant(mandateId, budgets)),
    plaetzeFrei: (args) => withRequest(() => storage.bueroPlaetzeFrei({ ...args, politicianId: mandateId, mitMandatsdeckel: true })),
    reserve: () => withRequest(() => storage.reserveLlmCall({ politicianId: mandateId, callType: "communicationDraft", requireAtomic: true })),
    record: (info, serviceTicket) => withRequest(() => storage.recordLlmUsage({ ...info, politicianId: mandateId }, { serviceTicket }))
  };
}

function requestHeaders(serviceHeaders, optionsHeaders = {}, env = process.env) {
  const session = currentSession();
  if (!session) return { ...serviceHeaders, ...optionsHeaders };
  const { issuer, publishableKey } = transportConfig(env);
  if (!publishableKey) throw new Op03AuthError("op03-request-closed");
  const headers = new Headers(optionsHeaders);
  if (issuer) {
    activeAccessClaims(session.accessToken, issuer);
    for (const name of [...headers.keys()]) {
      if (!["prefer", "accept", "range", "range-unit", "if-match", "if-none-match"].includes(name)) headers.delete(name);
    }
  }
  headers.set("Content-Type", "application/json");
  headers.set("apikey", publishableKey);
  headers.set("Authorization", "Bearer " + session.accessToken);
  return Object.fromEntries(headers);
}

function scopedStorageBase(endpoint, env = process.env) {
  const { base, issuer } = transportConfig(env);
  if (issuer && (typeof endpoint !== "string" || endpoint !== endpoint.trim()
      || !/^\/rest\/v1\/(?:rpc\/)?[a-z][a-z0-9_]*(?:\?[^#\\\s]*)?$/.test(endpoint))) {
    throw new Op03AuthError("op03-hosted-storage-path-invalid");
  }
  return base;
}

module.exports = {
  configured, localConfigured, hostedConfigured, createRuntime, scopedStorageBase,
  withRequest, bindRequest, currentSession, requestHeaders, withApprovedOffice, officeBilling
};
