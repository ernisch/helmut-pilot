"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");
const { createSupabaseAuth, localBase, openSession, sealSession, Op03AuthError } = require("./op03-supabase-auth");

const requests = new AsyncLocalStorage();

function configured(env = process.env) {
  return env.HELMUT_OP03_LOCAL === "1" && env.NODE_ENV !== "production"
    && !env.VERCEL && !env.VERCEL_ENV && env.HELMUT_AUTH_MODE === "accounts";
}

function createRuntime(env = process.env, fetchImpl = globalThis.fetch) {
  if (!configured(env)) throw new Op03AuthError("op03-local-disabled");
  const base = localBase(env.SUPABASE_URL);
  const auth = createSupabaseAuth({
    baseUrl: env.HELMUT_OP03_AUTH_URL,
    publishableKey: env.SUPABASE_ANON_KEY,
    serviceKey: env.SUPABASE_SERVICE_ROLE_KEY,
    fetchImpl
  });

  async function rpc(name, token, body, admin = false) {
    if (!/^op03_[a-z_]+$/.test(name)) throw new Op03AuthError("op03-rpc-invalid");
    const apiKey = admin ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_ANON_KEY;
    if (!token || !apiKey) throw new Op03AuthError("op03-rpc-credential-missing");
    let response;
    try {
      response = await fetchImpl(base + "/rest/v1/rpc/" + name, {
        method: "POST",
        headers: { apikey: apiKey, Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
        redirect: "error", signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new Op03AuthError("op03-database-unavailable");
    }
    if (!response.ok) throw new Op03AuthError("op03-database-request-rejected", response.status);
    return response.status === 204 ? null : response.json();
  }

  return {
    auth,
    requestAdmin: (name, body) => rpc(name, env.SUPABASE_SERVICE_ROLE_KEY, body, true),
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
    reserve: () => withRequest(() => storage.reserveLlmCall({ politicianId: mandateId, callType: "communicationDraft", requireAtomic: true })),
    record: (info, serviceTicket) => withRequest(() => storage.recordLlmUsage({ ...info, politicianId: mandateId }, { serviceTicket }))
  };
}

function requestHeaders(serviceHeaders, optionsHeaders = {}, env = process.env) {
  const session = currentSession();
  if (!session) return { ...serviceHeaders, ...optionsHeaders };
  if (!configured(env) || !env.SUPABASE_ANON_KEY) throw new Op03AuthError("op03-request-closed");
  localBase(env.SUPABASE_URL);
  const headers = new Headers(optionsHeaders);
  headers.set("Content-Type", "application/json");
  headers.set("apikey", env.SUPABASE_ANON_KEY);
  headers.set("Authorization", "Bearer " + session.accessToken);
  return Object.fromEntries(headers);
}

module.exports = { configured, createRuntime, withRequest, bindRequest, currentSession, requestHeaders, withApprovedOffice, officeBilling };
