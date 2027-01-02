"use strict";

// HTTP-/Policy-Schicht der Helmut-Authentifizierung.
//
// Kernregel der Mandantentrennung:
// Die Identitaet eines Requests stammt AUSSCHLIESSLICH aus dem serverseitig
// aufgeloesten Session-Cookie. Ein in der URL uebergebenes `politicianId` ist nur
// eine AUSWAHL innerhalb der fuer den Nutzer freigegebenen Mandate, niemals eine
// Berechtigung. Ein manipuliertes URL-Param kann daher keine fremden Daten oeffnen.

const accounts = require("./accounts");
const op03 = require("./op03-runtime");
const { Op03AuthError, SESSION_PREFIX } = require("./op03-supabase-auth");
const { canUseGoTrue } = require("./op03-kontowechsel");

const SESSION_COOKIE = "helmut_session";

function authMode() {
  return String(process.env.HELMUT_AUTH_MODE || "").trim().toLowerCase() === "accounts";
}

function readCookie(request, name) {
  const cookies = String(request.headers.cookie || "").split(";").map((entry) => entry.trim());
  const prefix = `${name}=`;
  const match = cookies.find((entry) => entry.startsWith(prefix));
  if (!match) return "";
  try {
    return decodeURIComponent(match.slice(prefix.length));
  } catch {
    return match.slice(prefix.length);
  }
}

// SICHERHEIT: Secure-Flag NICHT allein von NODE_ENV=production abhaengig machen — das
// ist ein von Hand gesetzter Wert und damit ein klassisches Fehlkonfigurations-Risiko
// (fehlt er auf einem echten Deployment, ginge das Session-Cookie auch ueber Klartext-
// HTTP raus). Auch alte Hostingmarker zählen als Deployment-Kennung. Secure bleibt
// im lokalen Entwicklungsbetrieb ohne solche Merkmale aus.
function isHttpsDeployment() {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NODE_ENV === "production");
}

function sessionCookieHeader(token, maxAgeSeconds) {
  const secure = isHttpsDeployment() ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token || "")}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.max(0, maxAgeSeconds)}${secure}`;
}

function clearSessionCookieHeader() {
  return sessionCookieHeader("", 0);
}

// SICHERHEIT: letzter Hop von X-Forwarded-For (der vertrauenswuerdige Proxy haengt
// diesen an), nicht der erste — sonst koennte ein Client seine eigene IP im Audit-Log
// durch einen frei gewaehlten X-Forwarded-For-Wert ersetzen (Spoofing).
function clientIp(request) {
  const hops = String(request.headers["x-forwarded-for"] || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (hops.length) return hops[hops.length - 1];
  return request.socket?.remoteAddress || "";
}

// Loest den aktuellen Nutzer aus dem Session-Cookie auf. Gibt null zurueck,
// wenn keine gueltige Session existiert oder der Nutzer deaktiviert ist.
async function op03Context(runtime, session) {
  const binding = await runtime.sessionContext(session.accessToken);
  if (typeof binding?.account_id !== "string" || !Array.isArray(binding.mandates)) return null;
  const user = await accounts.getUserByIdRaw(binding.account_id);
  if (!user || user.active === false || user.role === "admin" || !canUseGoTrue(user)) return null;
  if (user.op03Transition?.authUserId !== session.authUserId) return null;
  const mandates = binding.mandates.map((row) => row.mandate_id)
    .filter((id) => typeof id === "string" && sanitizePoliticianId(id) === id && id);
  return { user, op03: { ...session, accountId: user.id, mandates } };
}

async function signInOp03(user, password) {
  if (!op03.configured() || !canUseGoTrue(user)) return null;
  const runtime = op03.createRuntime();
  const session = await runtime.auth.signIn({ email: user.email, password });
  const result = await op03Context(runtime, session);
  return result?.user.id === user.id ? { ...result, cookie: runtime.seal(session) } : null;
}

async function resolveOp03Cookie(cookie, { refresh = false } = {}) {
  if (!op03.configured()) return null;
  const runtime = op03.createRuntime();
  const tokens = runtime.open(cookie);
  if (!tokens) return null;
  let session;
  let refreshed = false;
  try {
    session = await runtime.auth.verifySession(tokens.accessToken);
  } catch (error) {
    if (error.code === "op03-session-expired" && refresh) {
      session = await runtime.auth.refresh(tokens.refreshToken);
      refreshed = true;
    } else {
      throw error;
    }
  }
  const result = await op03Context(runtime, session);
  return result && { ...result, cookie: refreshed ? runtime.seal(session) : null };
}

async function logoutOp03(cookie) {
  const runtime = op03.createRuntime();
  const tokens = runtime.open(cookie);
  if (!tokens) return;
  let session;
  try {
    session = await runtime.auth.verifySession(tokens.accessToken);
  } catch (error) {
    if (error.code !== "op03-session-expired") {
      if (error.status === 401 || error.status === 403) return;
      throw error;
    }
    try {
      session = await runtime.auth.refresh(tokens.refreshToken);
    } catch (refreshError) {
      if ([400, 401, 403].includes(refreshError.status)) return;
      throw refreshError;
    }
  }
  await runtime.revokeSession(session.accessToken);
  await runtime.auth.logout(session.accessToken);
}

async function getAuthContext(request, options) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  if (token.startsWith(SESSION_PREFIX)) {
    try {
      return await resolveOp03Cookie(token, options);
    } catch (error) {
      if (error instanceof Op03AuthError && [400, 401, 403].includes(error.status)) return null;
      throw error;
    }
  }
  const resolved = await accounts.resolveSession(token);
  if (!resolved) return null;
  return { user: resolved.user, session: resolved.session, token };
}

function requireRole(user, roles) {
  if (!user) return false;
  const allowed = Array.isArray(roles) ? roles : [roles];
  return allowed.includes(user.role);
}

// Liefert die fuer einen Nutzer freigegebenen Mandate.
// Admin -> Sentinel "all" (jedes existierende Mandat). Abgeordneter -> nur das eigene.
// Referent -> nur explizit zugewiesene Mandate.
async function getAllowedPoliticianIds(user) {
  if (!user) return [];
  const session = op03.currentSession();
  if (session) return session.accountId === user.id ? session.mandates : [];
  if (user.role === "admin") return "all";
  if (user.role === "abgeordneter") return user.politicianId ? [user.politicianId] : [];
  if (user.role === "referent" || user.role === "demo") {
    const assignments = await accounts.assignmentsForUser(user.id);
    return assignments.map((entry) => entry.politicianId);
  }
  return [];
}

function isAllowedPolitician(allowed, politicianId) {
  if (allowed === "all") return true;
  return Array.isArray(allowed) && politicianId && allowed.includes(politicianId);
}

// Lesbare Mandatsangabe aus der URL: leer, gueltig oder ungueltig. Bereinigt wird nur Gross/Klein
// und Leerraum am Rand; eine Angabe, die erst durch Ersetzen passend wuerde, meint kein Mandat.
function mandatsangabe(value) {
  const roh = String(value || "").trim().toLowerCase();
  if (!roh) return { genannt: false, gueltig: false, id: "" };
  const gueltig = /[a-z0-9]/.test(roh) && sanitizePoliticianId(roh) === roh;
  return { genannt: true, gueltig, id: gueltig ? roh : "" };
}

// Bestimmt das fuer diesen Request autorisierte Mandat. Es gibt KEINEN Ersatz fuer eine genannte,
// aber ungueltige oder nicht erlaubte Angabe und keine stille Wahl unter mehreren Mandaten.
// grund: eigen | genannt | einzig | auswahl-noetig | ungueltig | nicht-erlaubt | kein-mandat
// abweichend: ein Abgeordneter bleibt an sein Mandat gebunden, hat aber ein anderes genannt.
function waehleMandat(user, requestedId, allowed) {
  const angabe = mandatsangabe(requestedId);
  if (user.role === "abgeordneter") {
    const own = user.politicianId || null;
    const id = !op03.currentSession() || isAllowedPolitician(allowed, own) ? own : null;
    return { id, grund: id ? "eigen" : "kein-mandat", abweichend: angabe.genannt && angabe.id !== id };
  }
  const liste = Array.isArray(allowed) ? allowed.filter(Boolean) : [];
  const keins = (grund) => ({ id: null, grund, abweichend: false });
  if (allowed !== "all" && !liste.length) return keins("kein-mandat");
  if (angabe.genannt) {
    if (!angabe.gueltig) return keins("ungueltig");
    return isAllowedPolitician(allowed, angabe.id) ? { id: angabe.id, grund: "genannt", abweichend: false } : keins("nicht-erlaubt");
  }
  return liste.length === 1 ? { id: liste[0], grund: "einzig", abweichend: false } : keins("auswahl-noetig");
}

function pickPoliticianId(user, requestedId, allowed) {
  return waehleMandat(user, requestedId, allowed).id;
}

function sanitizePoliticianId(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-|-$/g, "");
}

module.exports = {
  SESSION_COOKIE,
  authMode,
  readCookie,
  sessionCookieHeader,
  clearSessionCookieHeader,
  clientIp,
  getAuthContext,
  signInOp03,
  logoutOp03,
  requireRole,
  getAllowedPoliticianIds,
  isAllowedPolitician,
  mandatsangabe,
  waehleMandat,
  pickPoliticianId,
  sanitizePoliticianId
};
