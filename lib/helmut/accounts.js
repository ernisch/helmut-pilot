"use strict";

// Accounts-/Auth-Datenschicht fuer Helmut.
//
// Bewusste MVP-Entscheidung: Nutzer, Sessions und Assignments liegen in denselben
// JSON-Store-Collections wie der Rest der App (lokal ODER Supabase, ohne manuelle
// Migration). Diese Datei ist der EINZIGE Ort, der diese Collections liest/schreibt,
// damit ein spaeterer relationaler Umzug ein Drop-in-Swap bleibt.
//
// Sicherheit:
// - Passwoerter werden nur als scrypt-Hash + Salt gespeichert (kein Klartext).
// - Session-Cookies enthalten ein Zufallstoken; gespeichert wird nur dessen SHA-256-Hash.
// - Identitaet/Rollen werden ausschliesslich serverseitig aus diesen Daten abgeleitet.

const crypto = require("crypto");
// Auth-Daten liegen im separaten, kleinen Auth-Store (siehe storage.js) — nicht im
// grossen Content-Blob. Innerhalb dieses Moduls heissen die Helfer bewusst weiterhin
// readStore. Geschrieben wird nur ueber wiederholbare Aenderungen mit mutateAuthStore.
const { readAuthStore: readStore, mutateAuthStore, getStorageStatus, mandatsspurVorhanden, mandatsresteOhneProfil } = require("./storage");
const { legacyAccessBlocked, canIssueLegacyReset, legacyPasswordTokenAllowed, completeLegacyPasswordReset } = require("./op03-kontowechsel");
const { classifyPipelineError } = require("./redact");

// Jede Kontoaenderung liest und schreibt nur ihre eigenen Felder, nie die mehrere MB grosse
// Kostenhistorie. Bedingung bleibt die Version der GANZEN Zeile. Wer hier ein Feld anfasst, das
// nicht in seiner Liste steht, scheitert vor dem Schreiben (auth-store-projection.assertNurFelder).
const KONTO = Object.freeze({ fields: ["users"] });
const KONTO_ZUGANG = Object.freeze({ fields: ["users", "sessions", "passwordTokens"] });
const KONTO_ZUGANG_ZUWEISUNG = Object.freeze({ fields: ["users", "sessions", "passwordTokens", "assignments"] });
const KONTO_ZUWEISUNG = Object.freeze({ fields: ["users", "assignments"] });


const ROLES = Object.freeze(["admin", "abgeordneter", "referent", "demo"]);
// Mehrstufiger Kundenstatus. Fuehrend fuer die Verwaltung; steuert zusaetzlich den
// Login (siehe activeFromStatus): gekuendigt/deaktiviert sperren, alle anderen erlauben.
// "eingeladen": admin-seitig ohne Passwort angelegt — der Login ist implizit gesperrt,
// weil verifyPassword ohne passwordHash immer false liefert, bis die Person ihr
// Passwort ueber den Invite-Link selbst gesetzt hat (dann -> "aktiv").
const USER_STATUSES = Object.freeze(["aktiv", "eingeladen", "testphase", "pausiert", "gekuendigt", "deaktiviert"]);
const PAYMENT_STATUSES = Object.freeze(["none", "open", "paid", "overdue"]);

function isValidStatus(status) {
  return USER_STATUSES.includes(String(status || "").trim().toLowerCase());
}

function isValidPaymentStatus(status) {
  return PAYMENT_STATUSES.includes(String(status || "").trim().toLowerCase());
}

// Login-Gate aus dem Status ableiten: nur gekuendigt/deaktiviert sperren.
function activeFromStatus(status) {
  const value = String(status || "").trim().toLowerCase();
  return value !== "gekuendigt" && value !== "deaktiviert";
}

function defaultCustomer() {
  return {
    pricePerMonth: null,
    startDate: null,
    trialUntil: null,
    nextInvoice: null,
    paymentStatus: "none",
    internalNote: ""
  };
}

function normalizeDateOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  return String(value).slice(0, 10);
}
// Lange Sitzungsdauer, damit man nach App-Schliessen angemeldet bleibt. In
// Kombination mit der rollenden Verlaengerung bei jedem App-Start (extendSession)
// bleibt man praktisch angemeldet, bis man sich aktiv abmeldet.
const SESSION_TTL_MS = Number(process.env.HELMUT_SESSION_TTL_MS || 30 * 24 * 60 * 60 * 1000);
const MAX_DAILY_INPUTS_PER_DAY = Number(process.env.HELMUT_MAX_DAILY_INPUTS || 3);

function isValidRole(role) {
  return ROLES.includes(String(role || "").trim().toLowerCase());
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function generateId(prefix) {
  return `${prefix}-${crypto.randomBytes(9).toString("hex")}`;
}

function slugify(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// ---------------------------------------------------------------------------
// Passwort-Hashing (Node-eigenes scrypt, keine externen Pakete)
// ---------------------------------------------------------------------------

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { passwordHash: hash, passwordSalt: salt };
}

// Fester Dummy-Salt NUR fuer den "kein Nutzer/kein Hash"-Fall unten — niemals fuer
// echte Nutzer verwendet. Zweck: siehe Kommentar in verifyPassword.
const DUMMY_PASSWORD_SALT = "0".repeat(32);

function verifyPassword(password, user) {
  // SICHERHEIT: scrypt IMMER ausfuehren, auch wenn kein Nutzer/Hash existiert — sonst
  // ist "kein Nutzer" messbar schneller als "Nutzer existiert, Passwort falsch" (Timing-
  // Seitenkanal), obwohl die HTTP-Antwort bewusst identisch gehalten wird (kein
  // User-Enumeration ueber den Response-Inhalt). Das Ergebnis der Dummy-Berechnung wird
  // nie verwendet, nur ihre Laufzeit gleicht sich der echten Pruefung an.
  const hasRealUser = Boolean(user && user.passwordHash && user.passwordSalt);
  const salt = hasRealUser ? user.passwordSalt : DUMMY_PASSWORD_SALT;
  let derived;
  try {
    derived = crypto.scryptSync(String(password), salt, 64);
  } catch {
    derived = null;
  }
  if (!hasRealUser || !derived || legacyAccessBlocked(user)) return false;
  const expected = Buffer.from(user.passwordHash, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function isStrongEnough(password) {
  return typeof password === "string" && password.length >= 8;
}

// ---------------------------------------------------------------------------
// Nutzer
// ---------------------------------------------------------------------------

// Entfernt Geheimnisse, bevor ein Nutzer das Backend verlaesst. Backfillt zugleich
// neue Felder (status, customer) fuer Altbestand, ohne den Store zu mutieren.
function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash, passwordSalt, op03Transition, ...safe } = user;
  if (!safe.status) safe.status = safe.active === false ? "deaktiviert" : "aktiv";
  safe.customer = { ...defaultCustomer(), ...(safe.customer || {}) };
  safe.loginCount = Number(safe.loginCount) || 0;
  safe.openCount = Number(safe.openCount) || 0;
  if (safe.lastSeenAt === undefined) safe.lastSeenAt = safe.lastLoginAt || null;
  return safe;
}

async function listUsers() {
  const store = await readStore({ fields: ["users"] });
  return (store.users || []).map(sanitizeUser);
}

async function getUserByIdRaw(id) {
  if (!id) return null;
  const store = await readStore({ fields: ["users"] });
  return (store.users || []).find((user) => user.id === id) || null;
}

async function getUserByEmailRaw(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const store = await readStore({ fields: ["users"] });
  return (store.users || []).find((user) => normalizeEmail(user.email) === normalized) || null;
}

async function createUser({ email, name, role, password, politicianId, active = true } = {}, { op03Enrollment = false } = {}) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) throw httpError(400, "E-Mail ist erforderlich.");
  if (!isValidRole(role)) throw httpError(400, "Ungueltige Rolle.");
  // Passwort ist optional: ohne Passwort entsteht ein eingeladener Nutzer
  // (passwordHash=null, Status "eingeladen"), der es per Invite-Link selbst setzt.
  // Der Admin fasst nie ein Passwort an; der Admin-Seed (mit Passwort) bleibt unveraendert.
  const hasPassword = password !== undefined && password !== null && password !== "";
  if (op03Enrollment && (active !== false || hasPassword)) {
    throw httpError(400, "Das neue Konto muss ohne Passwort und gesperrt vorbereitet werden.");
  }
  if (hasPassword && !isStrongEnough(password)) throw httpError(400, "Passwort muss mindestens 8 Zeichen haben.");

  // Eine aus dem Namen abgeleitete Kennung darf nie auf Daten eines früheren Mandats treffen.
  // Wer ein bestehendes Mandat weiterführt, nennt seine Kennung ausdrücklich.
  const kennungAbgeleitet = String(role).trim().toLowerCase() === "abgeordneter" && !slugify(politicianId);
  const abgeleitet = kennungAbgeleitet ? await freieMandatskennung(slugify(name) || slugify(normalizedEmail.split("@")[0])) : null;
  if (String(role).trim().toLowerCase() === "abgeordneter" && !kennungAbgeleitet && await mandatsresteOhneProfil(slugify(politicianId))) {
    throw httpError(409, "Zu dieser Kennung gibt es noch Reste eines gelöschten Mandats. Bitte die Löschung zuerst abschließen.");
  }

  return mutateAuthStore((store) => {
    store.users = store.users || [];
    if (store.users.some((user) => normalizeEmail(user.email) === normalizedEmail)) {
      throw httpError(409, "Diese E-Mail wird bereits verwendet.");
    }

    const roleValue = String(role).trim().toLowerCase();
    // Ein Abgeordneter ist fest an genau ein Mandatsprofil gebunden. Fehlt eine
    // explizite politicianId, leiten wir sie aus dem Namen ab und stellen Eindeutigkeit her.
    let resolvedPoliticianId = null;
    if (roleValue === "abgeordneter") {
      resolvedPoliticianId = uniquePoliticianId(store, abgeleitet || slugify(politicianId));
      if (abgeleitet && resolvedPoliticianId !== abgeleitet) {
        throw httpError(409, "Ein Konto mit diesem Namen entstand gerade eben. Bitte erneut anlegen.");
      }
    }

    const now = new Date().toISOString();
    const { passwordHash, passwordSalt } = hasPassword
      ? hashPassword(password)
      : { passwordHash: null, passwordSalt: null };
    const user = {
      id: generateId("user"),
      email: normalizedEmail,
      name: String(name || "").trim() || normalizedEmail,
      role: roleValue,
      politicianId: resolvedPoliticianId,
      active: active !== false,
      status: hasPassword ? "aktiv" : "eingeladen",
      paidUntil: null,
      customer: defaultCustomer(),
      notificationSettings: defaultNotificationSettings(),
      passwordHash,
      passwordSalt,
      ...(op03Enrollment ? { op03Enrollment: true } : {}),
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null
    };
    store.users.push(user);
    return sanitizeUser(user);
  }, KONTO);
}

async function freieMandatskennung(base) {
  const grund = base || generateId("mandat");
  const store = await readStore({ fields: ["users", "assignments", "dailyInputs"] });
  const vergeben = new Set(["assignments", "dailyInputs"].flatMap((feld) => (store[feld] || []).map((entry) => entry.politicianId)));
  for (;;) {
    const kennung = uniquePoliticianId(store, grund, vergeben);
    if (!(await mandatsspurVorhanden(kennung))) return kennung;
    vergeben.add(kennung);
  }
}

// Konten, die das Mandat gerade sehen dürfen.
async function kontenMitZugang(politicianId) {
  const store = await readStore({ fields: ["users", "assignments"] });
  const zugewiesen = new Set((store.assignments || []).filter((entry) => entry.politicianId === politicianId).map((entry) => entry.userId));
  return new Set((store.users || []).filter((user) => user.active !== false && activeFromStatus(user.status)
    && (user.role === "admin" || user.politicianId === politicianId || zugewiesen.has(user.id))).map((user) => user.id));
}

function uniquePoliticianId(store, base, vergeben = []) {
  const candidateBase = base || generateId("mandat");
  const taken = new Set([...vergeben, ...(store.users || []).map((user) => user.politicianId)].filter(Boolean));
  if (!taken.has(candidateBase)) return candidateBase;
  let counter = 2;
  while (taken.has(`${candidateBase}-${counter}`)) counter += 1;
  return `${candidateBase}-${counter}`;
}

function defaultNotificationSettings() {
  return {
    briefing: true,
    lage: true,
    radar: true,
    crisis: true,
    opportunity: true,
    statement: true
  };
}

function getNotificationSettingsForPolitician(store, politicianId) {
  const user = (store.users || []).find((u) => u.role === "abgeordneter" && u.politicianId === politicianId);
  if (!user) return defaultNotificationSettings();
  return { ...defaultNotificationSettings(), ...(user.notificationSettings || {}) };
}

async function getNotificationSettings(politicianId) {
  const store = await readStore({ fields: ["users"] });
  return getNotificationSettingsForPolitician(store, politicianId);
}

async function updateUser(id, patch = {}, { op03Only = false } = {}) {
  return mutateUser(id, patch, null, op03Only);
}

// Eigener enger Vertrag: bestehende Aufrufer von updateUser bleiben unveraendert.
// Der kopierte Erwartungsstand wird bei JEDEM CAS-Wiederholungsversuch geprueft.
async function restoreUserAccess(id, expected, actor) {
  const keys = ["role", "status", "active", "updatedAt"];
  const snapshot = expected && Object.getPrototypeOf(expected) === Object.prototype ? { ...expected } : null;
  if (typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,119}$/i.test(id)
      || !snapshot || Object.keys(snapshot).length !== keys.length || keys.some((key) => !Object.hasOwn(snapshot, key))
      || !["abgeordneter", "referent", "demo"].includes(snapshot.role)
      || !["aktiv", "eingeladen", "testphase", "pausiert"].includes(snapshot.status)
      || snapshot.active !== false || typeof snapshot.updatedAt !== "string"
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(snapshot.updatedAt)
      || !Number.isFinite(Date.parse(snapshot.updatedAt)) || new Date(snapshot.updatedAt).toISOString() !== snapshot.updatedAt) {
    throw httpError(400, "Bestaetigter gesperrter Nicht-Admin-Kontostand ist erforderlich.");
  }
  if (!actor || typeof actor.userId !== "string" || typeof actor.sessionToken !== "string" || !actor.sessionToken) {
    throw httpError(401, "Anmeldung erforderlich.");
  }
  return mutateUser(id, { active: true }, { expected: snapshot, actorId: actor.userId, sessionHash: hashToken(actor.sessionToken) });
}

function mutateUser(id, patch, restoreContext = null, op03Only = false) {
  return mutateAuthStore((store) => {
    if (restoreContext) {
      const actor = (store.users || []).find((entry) => entry.id === restoreContext.actorId);
      const session = (store.sessions || []).find((entry) => entry.userId === restoreContext.actorId && entry.tokenHash === restoreContext.sessionHash);
      const expiresAt = typeof session?.expiresAt === "string" ? Date.parse(session.expiresAt) : NaN;
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() || new Date(expiresAt).toISOString() !== session.expiresAt) {
        throw httpError(401, "Anmeldung ist nicht mehr gueltig.");
      }
      if (!actor || actor.role !== "admin" || actor.active !== true
          || !["aktiv", "testphase", "pausiert"].includes(actor.status) || !actor.passwordHash || !actor.passwordSalt) {
        throw httpError(403, "Administratorberechtigung ist nicht mehr bestaetigt.");
      }
    }
    const user = (store.users || []).find((entry) => entry.id === id);
    if (!user) throw httpError(404, "Nutzer nicht gefunden.");

    const newRole = patch.role === undefined ? user.role : String(patch.role).trim().toLowerCase();
    if (op03Only && (newRole !== user.role
        || (newRole === "abgeordneter" && patch.politicianId !== undefined && slugify(patch.politicianId) !== user.politicianId))) {
      throw httpError(409, "Eine neue Mandatsbindung benötigt die kontrollierte OP-03-Aufnahme.");
    }

    if (legacyAccessBlocked(user) && ["email", "role", "politicianId", "active", "status", "password"]
        .some((key) => Object.hasOwn(patch, key))) {
      throw httpError(409, "Die Zugangsänderung muss über den OP-03-Kontowechsel erfolgen.");
    }

    const restoreExpected = restoreContext?.expected;
    if (restoreExpected && (user.active !== false || user.role !== restoreExpected.role
        || user.status !== restoreExpected.status || user.updatedAt !== restoreExpected.updatedAt)) {
      throw httpError(409, "Kontostand wurde geaendert. Bitte vor der Freigabe neu laden.");
    }

    const hadAccess = user.active !== false && activeFromStatus(user.status);
    const wasUsableAdmin = user.role === "admin" && hadAccess && Boolean(user.passwordHash && user.passwordSalt);
    if (patch.email !== undefined) {
      const normalizedEmail = normalizeEmail(patch.email);
      if (!normalizedEmail) throw httpError(400, "E-Mail ist erforderlich.");
      if (store.users.some((entry) => entry.id !== id && normalizeEmail(entry.email) === normalizedEmail)) {
        throw httpError(409, "Diese E-Mail wird bereits verwendet.");
      }
      // Offene Links und Sitzungen gehören zur alten Adresse.
      if (normalizedEmail !== normalizeEmail(user.email)) revokeUserAccessInStore(store, user.id);
      user.email = normalizedEmail;
    }
    if (patch.name !== undefined) user.name = String(patch.name || "").trim() || user.name;
    if (patch.role !== undefined) {
      if (!isValidRole(patch.role)) throw httpError(400, "Ungueltige Rolle.");
      user.role = String(patch.role).trim().toLowerCase();
      if (user.role !== "abgeordneter") user.politicianId = null;
    }
    if (patch.status !== undefined) {
      const statusValue = String(patch.status).trim().toLowerCase();
      if (!isValidStatus(statusValue)) throw httpError(400, "Ungueltiger Status.");
      // "eingeladen" verwaltet ausschliesslich der Invite-Flow (createUser ohne
      // Passwort -> setPasswordWithToken setzt "aktiv"). Manuell gesetzt wuerde er
      // die Invariante "eingeladen = kein Passwort" brechen (Anzeige-Luege im Admin).
      if (statusValue === "eingeladen" && user.status !== "eingeladen") {
        throw httpError(400, "Status 'eingeladen' wird vom Einladungs-Flow verwaltet.");
      }
      user.status = statusValue;
      // Status ist fuehrend fuer den Login: gekuendigt/deaktiviert sperren automatisch.
      user.active = activeFromStatus(statusValue);
    }
    if (patch.active !== undefined) {
      const nextActive = patch.active !== false;
      if (nextActive && !activeFromStatus(user.status)) {
        throw httpError(400, "Gekuendigte oder deaktivierte Konten zuerst ueber den Status aktivieren.");
      }
      user.active = nextActive;
    }
    if (patch.paidUntil !== undefined) user.paidUntil = patch.paidUntil ? String(patch.paidUntil).slice(0, 10) : null;
    if (patch.customer !== undefined && typeof patch.customer === "object") {
      const current = { ...defaultCustomer(), ...(user.customer || {}) };
      const c = patch.customer;
      if (c.pricePerMonth !== undefined) {
        const num = Number(c.pricePerMonth);
        current.pricePerMonth = c.pricePerMonth === null || c.pricePerMonth === "" || Number.isNaN(num) ? null : num;
      }
      if (c.startDate !== undefined) current.startDate = normalizeDateOrNull(c.startDate);
      if (c.trialUntil !== undefined) current.trialUntil = normalizeDateOrNull(c.trialUntil);
      if (c.nextInvoice !== undefined) current.nextInvoice = normalizeDateOrNull(c.nextInvoice);
      if (c.paymentStatus !== undefined) {
        const ps = String(c.paymentStatus).trim().toLowerCase();
        if (!isValidPaymentStatus(ps)) throw httpError(400, "Ungueltiger Zahlungsstatus.");
        current.paymentStatus = ps;
      }
      if (c.internalNote !== undefined) current.internalNote = String(c.internalNote || "").slice(0, 2000);
      user.customer = current;
    }
    if (patch.politicianId !== undefined && user.role === "abgeordneter") {
      const slug = slugify(patch.politicianId);
      if (slug) user.politicianId = slug;
    }
    if (patch.notificationSettings !== undefined && typeof patch.notificationSettings === "object") {
      const defaults = defaultNotificationSettings();
      const merged = { ...(user.notificationSettings || defaults) };
      for (const key of Object.keys(defaults)) {
        if (patch.notificationSettings[key] !== undefined) merged[key] = !!patch.notificationSettings[key];
      }
      user.notificationSettings = merged;
    }
    if (patch.password !== undefined && patch.password !== "") {
      if (!isStrongEnough(patch.password)) throw httpError(400, "Passwort muss mindestens 8 Zeichen haben.");
      const { passwordHash, passwordSalt } = hashPassword(patch.password);
      user.passwordHash = passwordHash;
      user.passwordSalt = passwordSalt;
    }
    // Im wiederholbaren Auth-Schreibvorgang gegen genau den neuen Stand pruefen.
    // Eingeladene/gesperrte Konten ersetzen keinen noch anmeldbaren Administrator.
    if (wasUsableAdmin && !(store.users || []).some((entry) =>
      entry.role === "admin" && entry.active !== false && activeFromStatus(entry.status) &&
      entry.passwordHash && entry.passwordSalt)) {
      throw httpError(409, "Der letzte anmeldbare Administrator muss erhalten bleiben.");
    }
    // Auch vor der Freigabe alter gesperrter Konten moegliche Reste widerrufen.
    if (!hadAccess || user.active === false || !activeFromStatus(user.status)) {
      revokeUserAccessInStore(store, id);
    }
    user.updatedAt = new Date().toISOString();
    return sanitizeUser(user);
  }, KONTO_ZUGANG);
}

// ---------------------------------------------------------------------------
// Ein einzelnes Konto loeschen (Admin-Aktion) — NICHT zu verwechseln mit
// deleteAuthDataForPolitician (loescht ein ganzes MANDAT samt Inhalten). Hier
// wird ausschliesslich das eine Konto entfernt: der Nutzereintrag selbst sowie
// seine eigenen Auth-Nebendaten (Sessions, Passwort-Tokens, Zuweisungen).
// Mandatsinhalte (Profile, Tagesinputs, KI-Nutzung) und Audit-Log bleiben
// unangetastet, ebenso Konten/Daten anderer Nutzer desselben Mandats.
// ---------------------------------------------------------------------------

function userSideRows(store, userId) {
  return {
    sessions: (store.sessions || []).filter((entry) => entry.userId === userId),
    passwordTokens: (store.passwordTokens || []).filter((entry) => entry.userId === userId),
    assignments: (store.assignments || []).filter((entry) => entry.userId === userId)
  };
}

function stripUserAndSideRows(store, userId) {
  store.users = (store.users || []).filter((entry) => entry.id !== userId);
  store.sessions = (store.sessions || []).filter((entry) => entry.userId !== userId);
  store.passwordTokens = (store.passwordTokens || []).filter((entry) => entry.userId !== userId);
  store.assignments = (store.assignments || []).filter((entry) => entry.userId !== userId);
  return store;
}

// Prueft die Schutzregeln (Selbstloeschung, Administrator) gegen einen KONKRETEN
// Store-Stand und gibt den Zieleintrag zurueck (oder null, wenn er dort nicht mehr
// existiert — kein Fehler, das ist der normale "bereits geloescht"-Fall). Wird an
// MEHREREN Stellen aufgerufen (siehe deleteUser), damit ein zwischenzeitlich
// resultierender anderer Stand (z. B. eine parallele Rollen-Befoerderung) die
// Regeln nicht umgehen kann.
function assertUserDeletable(store, userId, actingUserId) {
  const target = (store.users || []).find((entry) => entry.id === userId);
  if (!target) return null;
  if (actingUserId && target.id === actingUserId) {
    throw httpError(400, "Der eigene Account kann nicht über diese Funktion gelöscht werden.");
  }
  if (target.role === "admin") {
    const adminCount = (store.users || []).filter((entry) => entry.role === "admin").length;
    if (adminCount <= 1) {
      throw httpError(403, "Der letzte verbleibende Administrator kann nicht gelöscht werden.");
    }
    throw httpError(403, "Administratoren können derzeit nicht über diese Funktion gelöscht werden.");
  }
  if (legacyAccessBlocked(target)) throw httpError(409, "Vor der Löschung muss der OP-03-Zugang kontrolliert zurückgenommen werden.");
  return target;
}

// Historisch war der Auth-Store ein Voll-Upsert-JSON-Blob ohne Schreibschutz (siehe
// Kommentar bei deleteAuthDataForPolitician). Der heutige CAS Schutz verweigert
// veraltete Supabase Schreibstaende; die nachfolgende Verifikation bleibt als
// Zusatzschutz erhalten. Historischer Anlass: ein paralleler Schreiber (Session-
// Verlaengerung, Aktivitaets-Tracking, aber auch eine Rollen-Aenderung durch einen
// ANDEREN Admin) kann zwischen unserem Read und Write einen aelteren Stand
// zurueckschreiben und die Loeschung scheinbar rueckgaengig machen. Deshalb
// dasselbe Verifikations-/Wiederholungsmuster: nach dem Schreiben erneut lesen,
// Reste pruefen, bei Bedarf einmal wiederholen. Nur ein VERIFIZIERT vollstaendiges
// Ergebnis gilt als Erfolg — sonst Fehler statt stiller Teil-Loeschung. WICHTIG
// (Review-Fix): die Schutzregeln werden bei JEDEM Schreibversuch erneut gegen den
// dann aktuellen Stand geprueft, nicht nur einmal am Anfang — sonst koennte eine
// zwischenzeitliche Befoerderung zum Administrator (paralleler Schreiber) die
// "Administratoren nicht loeschbar"-Schranke umgehen, wenn die Wiederherstellung
// erst in der Verifikationsschleife sichtbar wird.
async function deleteUser(userId, actingUserId) {
  if (!userId) throw httpError(400, "Nutzer-ID ist erforderlich.");
  // Ein paralleler Schreiber darf die Löschung nicht abbrechen: Die Mutation prüft die Schutzregeln
  // bei jedem Versuch am frischen Stand.
  const { target, before } = await mutateAuthStore((store) => {
    const gefunden = assertUserDeletable(store, userId, actingUserId);
    if (!gefunden) throw httpError(404, "Nutzer nicht gefunden.");
    const zeilen = userSideRows(store, userId);
    stripUserAndSideRows(store, userId);
    return { target: gefunden, before: zeilen };
  }, KONTO_ZUGANG_ZUWEISUNG);

  for (let attempt = 0; attempt < 2; attempt++) {
    const check = await readStore(KONTO_ZUGANG_ZUWEISUNG);
    const rest = userSideRows(check, userId);
    const stillThere = (check.users || []).some((entry) => entry.id === userId);
    const remaining = (stillThere ? 1 : 0) + rest.sessions.length + rest.passwordTokens.length + rest.assignments.length;
    if (remaining === 0) {
      return {
        ok: true,
        deletedUserId: userId,
        deletedEmail: target.email,
        removed: { sessions: before.sessions.length, passwordTokens: before.passwordTokens.length, assignments: before.assignments.length }
      };
    }
    // Wiederherstellungs-Race erkannt: die Schutzregeln gelten hier ERNEUT, gegen
    // den GERADE gelesenen Stand — nicht das urspruengliche `target` von oben
    // wiederverwenden. Wurde der Nutzer zwischenzeitlich zum Administrator
    // befoerdert, bricht dies mit einem Fehler ab statt ihn stillschweigend doch
    // zu loeschen.
    await mutateAuthStore((frisch) => {
      assertUserDeletable(frisch, userId, actingUserId);
      stripUserAndSideRows(frisch, userId);
    }, KONTO_ZUGANG_ZUWEISUNG);
  }
  const finalCheck = await readStore(KONTO_ZUGANG_ZUWEISUNG);
  const finalRest = userSideRows(finalCheck, userId);
  const finalStillThere = (finalCheck.users || []).some((entry) => entry.id === userId);
  const finalRemaining = (finalStillThere ? 1 : 0) + finalRest.sessions.length + finalRest.passwordTokens.length + finalRest.assignments.length;
  if (finalRemaining > 0) {
    throw httpError(409, "Löschung konnte nicht eindeutig bestätigt werden (paralleler Schreibvorgang) — bitte erneut versuchen.");
  }
  return {
    ok: true,
    deletedUserId: userId,
    deletedEmail: target.email,
    removed: { sessions: before.sessions.length, passwordTokens: before.passwordTokens.length, assignments: before.assignments.length }
  };
}

// ---------------------------------------------------------------------------
// Sessions (Cookie traegt Rohtoken, Store nur dessen Hash)
// ---------------------------------------------------------------------------

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token || "")).digest("hex");
}

// Reiner In-Store-Anteil der Session-Anlage: kryptografisch zufaelliges Rohtoken,
// gespeichert wird ausschliesslich dessen SHA-256-Hash. Das Rohtoken wird nur an
// den Aufrufer zurueckgegeben und gelangt nie in den Store.
function pushSession(store, userId, meta = {}) {
  const user = (store.users || []).find((entry) => entry.id === userId);
  if (!user || user.active === false || user.op03Enrollment === true || legacyAccessBlocked(user)) {
    throw httpError(401, "Anmeldung erforderlich.");
  }
  store.sessions = pruneSessionList(store.sessions || []);
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  store.sessions.push({
    id: generateId("session"),
    tokenHash: hashToken(token),
    userId,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    ip: String(meta.ip || ""),
    userAgent: String(meta.userAgent || "").slice(0, 200)
  });
  return { token, ttlSeconds: Math.floor(SESSION_TTL_MS / 1000) };
}

async function createSession(userId, meta = {}) {
  return mutateAuthStore((store) => pushSession(store, userId, meta), { fields: SESSION_AUTH_FIELDS });
}

// Loest ein Rohtoken serverseitig zu (Session, Nutzer) auf. Gibt nur fuer
// aktive Nutzer mit gueltiger, nicht abgelaufener Session ein Ergebnis zurueck.
const SESSION_AUTH_FIELDS = ["users", "sessions"];

function findValidSession(store, tokenHash, now) {
  const session = (store.sessions || []).find((entry) => entry.tokenHash === tokenHash);
  const expiresAt = Date.parse(session?.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  const user = (store.users || []).find((entry) => entry.id === session.userId);
  if (!user || user.active === false || user.op03Enrollment === true || legacyAccessBlocked(user)) return null;
  return { session, user };
}

async function resolveSession(token) {
  if (!token) return null;
  const store = await readStore({ fields: SESSION_AUTH_FIELDS });
  return findValidSession(store, hashToken(token), Date.now());
}

function requireCurrentOp03Admin(store, { userId, token }) {
  const resolved = token ? findValidSession(store, hashToken(token), Date.now()) : null;
  if (!resolved || resolved.user.id !== userId || resolved.user.role !== "admin"
      || !activeFromStatus(resolved.user.status)) {
    throw httpError(403, "Administratorberechtigung ist nicht mehr bestaetigt.");
  }
}

async function confirmOp03Admin(actor) {
  return requireCurrentOp03Admin(await readStore({ fields: SESSION_AUTH_FIELDS }), actor);
}


// Rollende Verlaengerung: setzt die Ablaufzeit auf jetzt+TTL. Wird beim App-Start
// aufgerufen, damit aktive Nutzer angemeldet bleiben. Schreibt nur, wenn sich der
// Ablauf um mehr als eine Stunde verschiebt (vermeidet Schreiblast pro Aufruf).
async function extendSession(token) {
  if (!token) return null;
  const tokenHash = hashToken(token);
  const store = await readStore({ fields: SESSION_AUTH_FIELDS });
  const now = Date.now();
  const current = findValidSession(store, tokenHash, now);
  if (!current) return null;
  const ttlSeconds = Math.floor(SESSION_TTL_MS / 1000);
  const hourMs = 60 * 60 * 1000;
  if (now + SESSION_TTL_MS - Date.parse(current.session.expiresAt) <= hourMs) return ttlSeconds;
  // Bei bestätigtem CAS-Konflikt werden auch Widerruf und Kontostatus erneut geprüft.
  return mutateAuthStore(fresh => {
    const now = Date.now();
    const valid = findValidSession(fresh, tokenHash, now);
    if (!valid) return null;
    const newExpiry = now + SESSION_TTL_MS;
    if (newExpiry - Date.parse(valid.session.expiresAt) > hourMs)
      valid.session.expiresAt = new Date(newExpiry).toISOString();
    return ttlSeconds;
  }, { fields: SESSION_AUTH_FIELDS });
}

async function revokeSessions(matches) {
  const fields = ["sessions"];
  const store = await readStore({ fields });
  if (!(store.sessions || []).some(matches)) return;
  // Auch wenn zuerst eine Verlängerung schreibt, gilt der Widerruf auf dem frischen Stand.
  await mutateAuthStore(fresh => {
    fresh.sessions = (fresh.sessions || []).filter(entry => !matches(entry));
  }, { fields });
}

async function destroySession(token) {
  if (!token) return;
  const tokenHash = hashToken(token);
  return revokeSessions(entry => entry.tokenHash === tokenHash);
}

async function destroyUserSessions(userId) {
  return revokeSessions(entry => entry.userId === userId);
}

function revokeUserAccessInStore(store, userId) {
  store.sessions = (store.sessions || []).filter(entry => entry.userId !== userId);
  store.passwordTokens = (store.passwordTokens || []).filter(entry => entry.userId !== userId || entry.usedAt);
}

function pruneSessionList(sessions) {
  const now = Date.now();
  return sessions.filter((entry) => new Date(entry.expiresAt).getTime() > now);
}

// Aktive (nicht abgelaufene) Sessions zaehlen — AUSSCHLIESSLICH Zaehler.
// Es verlassen weder Session-Objekte noch tokenHash/ip/userAgent diese Funktion;
// der Admin zeigt Sessions nur als reine Anzahl (Datensparsamkeit wie beim
// Art.-15-Export, der Sessions ebenfalls nur als Metadaten kennt).
async function countActiveSessions() {
  const store = await readStore({ fields: ["sessions"] });
  const active = pruneSessionList(store.sessions || []);
  const byUserId = {};
  for (const entry of active) {
    const key = String(entry.userId || "unbekannt");
    byUserId[key] = (byUserId[key] || 0) + 1;
  }
  return { total: active.length, byUserId };
}

// ---------------------------------------------------------------------------
// Passwort-Tokens (Invite / Reset) — Link traegt Rohtoken, Store nur SHA-256-Hash
// ---------------------------------------------------------------------------

const TOKEN_PURPOSES = Object.freeze(["invite", "reset"]);
// Ablaufzeiten laut Umsetzungsnotiz §6: Einladung 7 Tage, Reset 1 Stunde.
const INVITE_TOKEN_TTL_MS = Number(process.env.HELMUT_INVITE_TOKEN_TTL_MS || 7 * 24 * 60 * 60 * 1000);
const RESET_TOKEN_TTL_MS = Number(process.env.HELMUT_RESET_TOKEN_TTL_MS || 60 * 60 * 1000);

function passwordTokenTtl(purpose) {
  return purpose === "reset" ? RESET_TOKEN_TTL_MS : INVITE_TOKEN_TTL_MS;
}

function prunePasswordTokenList(tokens) {
  const now = Date.now();
  // Abgelaufene Tokens raus; benutzte bleiben bis zum Ablauf stehen, damit ein
  // zweiter Klick auf denselben Link deterministisch als "abgelaufen" endet.
  return (tokens || []).filter((entry) => new Date(entry.expiresAt).getTime() > now);
}

async function createPasswordToken(userId, purpose = "invite") {
  if (!TOKEN_PURPOSES.includes(purpose)) throw httpError(400, "Ungueltiger Token-Zweck.");
  return mutateAuthStore((store) => {
    const user = (store.users || []).find((entry) => entry.id === userId);
    if (!user) throw httpError(404, "Nutzer nicht gefunden.");
    if (user.active === false || !activeFromStatus(user.status)) throw httpError(409, "Nutzer ist gesperrt.");
    if (user.op03Enrollment === true) throw httpError(409, "Dieses Konto benötigt die OP-03-Ersteinrichtung.");
    if (legacyAccessBlocked(user) && (purpose !== "reset" || !canIssueLegacyReset(user))) {
      throw httpError(409, "Der bisherige Passwortweg ist gesperrt.");
    }
    store.passwordTokens = prunePasswordTokenList(store.passwordTokens);
    // Einmaligkeit pro Zweck: ein neuer Link invalidiert alle offenen alten desselben Nutzers.
    store.passwordTokens = store.passwordTokens.filter(
      (entry) => !(entry.userId === userId && entry.purpose === purpose && !entry.usedAt)
    );
    const token = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    const expiresAt = new Date(now + passwordTokenTtl(purpose)).toISOString();
    store.passwordTokens.push({
      id: generateId("ptoken"),
      userId,
      tokenHash: hashToken(token),
      purpose,
      createdAt: new Date(now).toISOString(),
      expiresAt,
      usedAt: null
    });
    return { token, purpose, expiresAt, user: sanitizeUser(user) };
  }, { fields: ["users", "passwordTokens"] });
}

// Prueft ein Rohtoken, ohne es zu verbrauchen (fuer die /passwort-setzen-Seite).
// Bewusst kein Fehler-Throw: die Seite unterscheidet nur gueltig/abgelaufen.
async function inspectPasswordToken(token) {
  if (!token) return { valid: false, reason: "fehlt" };
  const tokenHash = hashToken(token);
  const store = await readStore({ fields: ["passwordTokens", "users"] });
  const entry = (store.passwordTokens || []).find((item) => item.tokenHash === tokenHash);
  if (!entry) return { valid: false, reason: "unbekannt" };
  if (entry.usedAt) return { valid: false, reason: "verwendet" };
  if (new Date(entry.expiresAt).getTime() <= Date.now()) return { valid: false, reason: "abgelaufen" };
  const user = (store.users || []).find((item) => item.id === entry.userId);
  if (!user || user.active === false || !activeFromStatus(user.status)) return { valid: false, reason: "gesperrt" };
  if (!legacyPasswordTokenAllowed(user, entry)) return { valid: false, reason: "gesperrt" };
  return { valid: true, purpose: entry.purpose, user: sanitizeUser(user) };
}

// Passwortwechsel und Widerruf teilen sich dieselbe Transaktion.
function changePasswordWithToken(token, password, finish) {
  if (!isStrongEnough(password)) throw httpError(400, "Passwort muss mindestens 8 Zeichen haben.");
  const tokenHash = hashToken(String(token || ""));
  return mutateAuthStore((store) => {
    const entry = (store.passwordTokens || []).find((item) => item.tokenHash === tokenHash);
    const unusable = !entry || Boolean(entry.usedAt) || new Date(entry.expiresAt).getTime() <= Date.now();
    // Ein gesperrter Nutzer bekommt dieselbe generische Antwort wie ein totes Token —
    // die oeffentliche Seite darf Kontostatus nicht verraten.
    if (unusable) throw httpError(410, "Der Link ist abgelaufen oder wurde bereits verwendet.");
    const user = (store.users || []).find((item) => item.id === entry.userId);
    if (!user || user.active === false || !activeFromStatus(user.status) || !legacyPasswordTokenAllowed(user, entry)) {
      throw httpError(410, "Der Link ist abgelaufen oder wurde bereits verwendet.");
    }
    const { passwordHash, passwordSalt } = hashPassword(password);
    user.passwordHash = passwordHash;
    user.passwordSalt = passwordSalt;
    if (user.status === "eingeladen") user.status = "aktiv";
    user.active = activeFromStatus(user.status);
    user.updatedAt = new Date().toISOString();
    entry.usedAt = new Date().toISOString();
    completeLegacyPasswordReset(user);
    revokeUserAccessInStore(store, user.id);
    return finish(store, user);
  }, { fields: [...KONTO_ZUGANG.fields, "auditEvents"] });
}

function setPasswordWithToken(token, password) {
  return changePasswordWithToken(token, password, (_store, user) => sanitizeUser(user));
}

function setPasswordAndCreateSession(token, password, meta) {
  return changePasswordWithToken(token, password, (store, user) => {
    const session = pushSession(store, user.id, meta);
    markLoginInStore(store, user.id);
    pushAuditEvent(store, { action: "password.set", userId: user.id, actorEmail: user.email, ip: meta.ip });
    return { user: sanitizeUser(user), ...session };
  });
}

// Offene Einladungen je Nutzer-ID — fuer die Admin-Ansicht ("Einladung ausstehend",
// laeuft ab am …). Es verlassen nur Metadaten die Funktion, nie Token-Hashes.
async function listPendingInvites() {
  const store = await readStore({ fields: ["passwordTokens"] });
  const now = Date.now();
  const invites = {};
  for (const entry of store.passwordTokens || []) {
    if (entry.purpose !== "invite" || entry.usedAt) continue;
    if (new Date(entry.expiresAt).getTime() <= now) continue;
    invites[entry.userId] = { createdAt: entry.createdAt, expiresAt: entry.expiresAt };
  }
  return invites;
}

// Reiner In-Store-Anteil der Login-Statistik: lastLoginAt/lastSeenAt setzen,
// loginCount und openCount genau einmal erhoehen.
function markLoginInStore(store, userId) {
  const user = (store.users || []).find((entry) => entry.id === userId);
  if (!user) return;
  const now = new Date().toISOString();
  user.lastLoginAt = now;
  user.lastSeenAt = now;
  user.loginCount = (Number(user.loginCount) || 0) + 1;
  // Ein Login ist zugleich eine App-Oeffnung.
  user.openCount = (Number(user.openCount) || 0) + 1;
}

async function markLogin(userId) {
  return mutateAuthStore((store) => markLoginInStore(store, userId), KONTO);
}

// Nutzungs-Tracking: erfasst App-Aktivitaet (Zuletzt-aktiv + Oeffnungen). Gedrosselt,
// damit haeufige Refreshes keine Schreib-Last erzeugen. Als distinkte "Oeffnung"
// zaehlt ein Abstand von mind. 20 Minuten zur letzten Aktivitaet.
async function recordUserActivity(userId) {
  if (!userId) return;
  const faellig = (store, now) => {
    const user = (store.users || []).find((entry) => entry.id === userId);
    if (!user) return null;
    const elapsed = now - (user.lastSeenAt ? new Date(user.lastSeenAt).getTime() : 0);
    // Innerhalb von 5 Minuten nichts schreiben (kein Nutzen, nur Last).
    return user.lastSeenAt && elapsed < 5 * 60 * 1000 ? null : { user, elapsed };
  };
  // Nur das Nutzerfeld: Der volle Kontenspeicher belegte bei jedem App-Start rund 0,45 s lang einen
  // der zwei Datenbankplaetze (gemessen 30.12.2026).
  if (!faellig(await readStore({ fields: ["users"] }), Date.now())) return;
  await mutateAuthStore(store => {
    const now = Date.now(), stand = faellig(store, now);
    if (!stand) return;
    if (!stand.user.lastSeenAt || stand.elapsed > 20 * 60 * 1000) {
      stand.user.openCount = (Number(stand.user.openCount) || 0) + 1;
    }
    stand.user.lastSeenAt = new Date(now).toISOString();
  }, { fields: ["users"] });
}

// ---------------------------------------------------------------------------
// Assignments (Referent/Admin -> Mandatsprofil)
// ---------------------------------------------------------------------------

async function listAssignments() {
  const store = await readStore({ fields: ["assignments"] });
  return store.assignments || [];
}

async function assignmentsForUser(userId) {
  const store = await readStore({ fields: ["assignments"] });
  return (store.assignments || []).filter((entry) => entry.userId === userId);
}

async function addAssignment(userId, politicianId, { op03Only = false } = {}) {
  const slug = slugify(politicianId);
  if (!userId || !slug) throw httpError(400, "userId und politicianId sind erforderlich.");
  return mutateAuthStore(store => {
    const user = (store.users || []).find(entry => entry.id === userId);
    if (!user) throw httpError(404, "Nutzer nicht gefunden.");
    if (legacyAccessBlocked(user)) throw httpError(409, "Eine OP-03-Zuweisung benötigt den Datenbankpfad.");
    store.assignments ||= [];
    if (store.assignments.some(entry => entry.userId === userId && entry.politicianId === slug)) return store.assignments;
    if (op03Only && user.op03Enrollment !== true && user.role !== "admin") {
      throw httpError(409, "Eine neue Mandatszuweisung benötigt die kontrollierte OP-03-Aufnahme.");
    }
    store.assignments.push({ id: generateId("assignment"), userId, politicianId: slug, createdAt: new Date().toISOString() });
    return store.assignments;
  }, KONTO_ZUWEISUNG);
}

async function removeAssignment(userId, politicianId) {
  const slug = slugify(politicianId);
  return mutateAuthStore((store) => {
    if ((store.users || []).some((user) => user.id === userId && legacyAccessBlocked(user))) {
      throw httpError(409, "Eine OP-03-Zuweisung benötigt den Datenbankpfad.");
    }
    store.assignments = (store.assignments || []).filter((entry) => !(entry.userId === userId && entry.politicianId === slug));
    return store.assignments;
  }, KONTO_ZUWEISUNG);
}

// ---------------------------------------------------------------------------
// Audit-Log & interne Fehlerprotokolle (intern loggbar, oeffentlich generisch)
// ---------------------------------------------------------------------------

// ── DSGVO-Vollstaendigkeit (Audit-Fix 2026-07) ───────────────────────────────
// Der Auth-Store war bewusst NICHT Teil der /api/privacy-Kaskade — Konto,
// Sessions, Zuweisungen, Tagesinputs, Audit-Eintraege und KI-Nutzungslog eines
// Mandats blieben bei "Daten loeschen" vollstaendig erhalten. Diese beiden
// Funktionen schliessen die Luecke; Orchestrierung in storage.export/
// deleteProfileData. Konten anderer Rollen (Admin, Referenten) bleiben
// unberuehrt — nur ihre ZUWEISUNGEN auf das geloeschte Mandat entfallen.

const AUTH_PRIVACY_COUNTS = {
  users: "konten",
  sessions: "sitzungen",
  assignments: "zuweisungen",
  dailyInputs: "tagesinputs",
  auditEvents: "auditEreignisse",
  llmUsage: "kiNutzung",
  passwordTokens: "passwortLinks",
  systemErrors: "systemFehler"
};
const AUTH_PRIVACY_FIELDS = Object.freeze(Object.keys(AUTH_PRIVACY_COUNTS));

function authRowsForPolitician(store, politicianId, bekannt = {}) {
  if (typeof politicianId !== "string" || !politicianId.trim()) throw httpError(400, "Mandatskennung fehlt.");
  const users = (store.users || []).filter((u) => u.politicianId === politicianId);
  const userIds = new Set([...(bekannt.userIds || []), ...users.map((u) => u.id)]);
  const emails = new Set([...(bekannt.emails || []), ...users.map((u) => normalizeEmail(u.email)).filter(Boolean)]);
  const belongsToUser = (value) => Boolean(value && userIds.has(value));
  // Kontoanlage, Zugangslink und abgewiesene Anmeldung tragen nur die Adresse, keine Mandatskennung.
  const nenntAdresse = (e) => emails.has(normalizeEmail(e.actorEmail)) || emails.has(normalizeEmail(String(e.detail || "").split(" ")[0]));
  return {
    users,
    userIds,
    emails,
    sessions: (store.sessions || []).filter((s) => belongsToUser(s.userId)),
    assignments: (store.assignments || []).filter((a) => belongsToUser(a.userId) || a.politicianId === politicianId),
    dailyInputs: (store.dailyInputs || []).filter((d) => d.politicianId === politicianId),
    auditEvents: (store.auditEvents || []).filter((e) => belongsToUser(e.userId) || e.politicianId === politicianId || nenntAdresse(e)),
    llmUsage: (store.llmUsage || []).filter((e) => [e.politicianId,e.userId,e.profileId,e.tenantId].includes(politicianId)),
    passwordTokens: (store.passwordTokens || []).filter((t) => belongsToUser(t.userId)),
    // Kontofehler verwenden die Konto-ID. Die Pipeline speichert die
    // pseudonyme Mandatskennung im selben Feld.
    systemErrors: (store.systemErrors || []).filter((e) => belongsToUser(e.userId) || e.userId === politicianId)
  };
}

async function exportAuthDataForPolitician(politicianId) {
  const store = await readStore({ strict: true, fields: AUTH_PRIVACY_FIELDS });
  const rows = authRowsForPolitician(store, politicianId);
  // DSGVO-Sauberkeit (Review-Fix): Der Art.-15-Export gehört dem Mandatsträger.
  // Audit-/Zuweisungszeilen können Aktionen DRITTER (Admin/Referent) auf dem
  // Mandat enthalten — deren Fremd-Identifikatoren (actorEmail, IP, fremde userId)
  // dürfen im Auskunftsexport des Mandatsträgers nicht mitgeliefert werden. Sie
  // werden pseudonymisiert; Ereignistyp und Zeitpunkt (die den Betroffenen
  // legitim betreffen) bleiben erhalten.
  const own = rows.userIds;
  const redactAudit = (e) => {
    const fremd = e.userId ? !own.has(e.userId) : true;
    return fremd
      ? { action: e.action, createdAt: e.createdAt, politicianId: e.politicianId, akteur: "[dritte Person – redigiert]" }
      : e;
  };
  const redactAssignment = (a) => (own.has(a.userId)
    ? a
    : { politicianId: a.politicianId, role: a.role || null, userId: "[dritte Person – redigiert]" });
  return {
    vollstaendig: true,
    // Konten OHNE Passwort-Hash/-Salt (sanitizeUser).
    konten: rows.users.map(sanitizeUser),
    // Sitzungen nur als Metadaten — NIE Token-Hashes exportieren.
    sitzungen: rows.sessions.map((s) => ({ createdAt: s.createdAt || null, expiresAt: s.expiresAt || null, lastSeenAt: s.lastSeenAt || null })),
    // Invite-/Reset-Links ebenfalls nur als Metadaten (Zweck + Zeiten), nie Hashes.
    passwortLinks: rows.passwordTokens.map((t) => ({ purpose: t.purpose, createdAt: t.createdAt || null, expiresAt: t.expiresAt || null, usedAt: t.usedAt || null })),
    zuweisungen: rows.assignments.map(redactAssignment),
    tagesinputs: rows.dailyInputs,
    auditEreignisse: rows.auditEvents.map(redactAudit),
    kiNutzung: rows.llmUsage,
    // Deduplizierte Pipeline-Zähler und letzte Wiederholungszeitpunkte können
    // mandatsübergreifend sein. Nur Erstzeitpunkt und Fehlerklasse ausgeben.
    systemFehler: rows.systemErrors.map((e) => ({
      createdAt: e.createdAt || null,
      fehlerTyp: systemErrorTypeForExport(e)
    }))
  };
}

function systemErrorTypeForExport(error) {
  if (error.scope === "pipeline" || error.errorType) {
    // Der Pipeline-Schreiber speichert bereits eine inhaltsfreie Fehlerklasse.
    return typeof error.errorType === "string"
      && /^(unknown|llm-provider|rate-limit|timeout|db|schema-invalid|dns|connection|tls|empty-feed|http-5xx|http-4xx|parse)$/.test(error.errorType)
      ? error.errorType : "unknown";
  }
  return classifyPipelineError(error.message);
}

function requireUnboundMandate(store, politicianId, bekannt) {
  const rows = authRowsForPolitician(store, politicianId, bekannt);
  if (rows.users.some(legacyAccessBlocked)) {
    throw httpError(409, "Vor der Löschung muss der OP-03-Zugang kontrolliert zurückgenommen werden.");
  }
  return rows;
}

async function ensureMandateDeletable(politicianId) {
  requireUnboundMandate(await readStore({ strict: true, fields: ["users"] }), politicianId);
}

function authPrivacyCounts(rows) {
  return Object.fromEntries(Object.entries(AUTH_PRIVACY_COUNTS)
    .map(([field, label]) => [label, rows[field].length]));
}

async function deleteAuthDataForPolitician(politicianId, { kostenErhalten = false } = {}) {
  await ensureMandateDeletable(politicianId);
  function remove(bekannt) {
    return mutateAuthStore((store) => {
      const rows = requireUnboundMandate(store, politicianId, bekannt);
      for (const field of Object.keys(AUTH_PRIVACY_COUNTS)) {
        const selected = new Set(rows[field]);
        if (!selected.size) continue;
        if (kostenErhalten && field === "llmUsage") {
          const felder = ["id", "createdAt", "model", "callType", "promptTokens", "completionTokens", "totalTokens",
            "estimatedCost", "durationMs", "success", "keinAufruf", "serviceContractHash", "tariffId",
            "budgetTicketId", "costIntentId", "costPlanHash", "costRequestHash", "costPhase", "costBasis"];
          store[field] = store[field].map(row => selected.has(row)
            ? Object.fromEntries(felder.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]))
            : row);
        } else {
          store[field] = store[field].filter((row) => !selected.has(row));
        }
      }
      return { counts: authPrivacyCounts(rows), bekannt: { userIds: rows.userIds, emails: rows.emails } };
      // Der Auftragsstand entscheidet beim Schreiben ueber die Nutzungshistorie anderer Mandate.
    }, { fields: [...AUTH_PRIVACY_FIELDS, "testKostenAuftrag"] });
  }

  const first = await remove();
  const before = first.counts;
  let bekannt = first.bekannt;
  // Bestätigte CAS-Konflikte werden durch mutateAuthStore frisch gelesen.
  // Beim Gegenlesen bleiben auch verwaiste Zeilen zu schon entfernten
  // Konto-IDs zuordenbar, falls ein paralleler Schreiber sie nachträglich schreibt.
  for (let attempt = 0; ; attempt++) {
    const rest = requireUnboundMandate(await readStore({ strict: true, fields: AUTH_PRIVACY_FIELDS }), politicianId, bekannt);
    const verified = authPrivacyCounts(rest);
    const remaining = Object.values(verified).reduce((s, n) => s + n, 0);
    if (remaining === 0) return { ok: true, before, verifiziert: verified };
    if (attempt === 2) {
      return {
        ok: false,
        before,
        verifiziert: verified,
        fehler: `Nach dem Gegenlesen verbleiben ${remaining} Konto-Datenzeilen (paralleler Schreiber) — Löschung wiederholen.`
      };
    }
    bekannt = (await remove(rest)).bekannt;
  }
}

// `ki.text` entsteht je Entwurf und darf seltene Eintraege (privacy.*) nicht aus dem Protokoll draengen.
const KI_TEXT_MAX = 400;

// Reiner In-Store-Anteil des Audit-Events (neuestes zuerst).
// Mit fester Kennung schreibt eine Wiederholung nach einem Konflikt denselben Eintrag nicht noch einmal.
function pushAuditEvent(store, event = {}, id = generateId("audit")) {
  store.auditEvents = store.auditEvents || [];
  if (store.auditEvents.some((e) => e.id === id)) return;
  store.auditEvents.unshift({
    id,
    createdAt: new Date().toISOString(),
    action: String(event.action || "unknown"),
    userId: event.userId || null,
    actorEmail: event.actorEmail || null,
    politicianId: event.politicianId || null,
    detail: event.detail || null,
    ip: event.ip || null
  });
  if (event.action !== "ki.text") return;
  let kiTexte = 0;
  store.auditEvents = store.auditEvents.filter((e) => e.action !== "ki.text" || ++kiTexte <= KI_TEXT_MAX);
}

async function recordAudit(event = {}) {
  const id = generateId("audit");
  return mutateAuthStore((store) => pushAuditEvent(store, event, id), { fields: ["auditEvents"] });
}

// Ein erfolgreicher Login ist EINE einzige atomare Kontospeicher-Mutation:
// Session anlegen + Login-Statistik + Audit-Event. Vorher waren es drei getrennte
// CAS-Lese-Schreib-Zyklen gegen denselben (inzwischen ~800 KB grossen) Blob —
// drei Konfliktfenster und bis zu dreimal die Eingangsfrist. createSession/
// markLogin/recordAudit bleiben fuer alle uebrigen Aufrufer unveraendert.
async function loginUser(userId, meta = {}, verifiedCredentials = null) {
  return mutateAuthStore((store) => {
    if (verifiedCredentials) {
      // Bei jedem CAS-Versuch muss das zuvor geprüfte Passwort noch gelten.
      const current = (store.users || []).find(entry => entry.id === userId);
      if (!current || current.active === false || !activeFromStatus(current.status)
          || current.email !== verifiedCredentials.email
          || current.passwordHash !== verifiedCredentials.passwordHash
          || current.passwordSalt !== verifiedCredentials.passwordSalt) {
        throw httpError(401, "E-Mail oder Passwort ist nicht korrekt.");
      }
    }
    const session = pushSession(store, userId, meta);
    markLoginInStore(store, userId);
    pushAuditEvent(store, {
      action: "auth.login",
      userId,
      actorEmail: meta.email || null,
      ip: meta.ip || null
    });
    return session;
  }, { fields: [...SESSION_AUTH_FIELDS, "auditEvents"] });
}

const SYSTEM_ERROR_SCOPES = new Set(["api", "server", "bootstrap", "account", "health-report", "pipeline",
  "cron-crawl", "cron-pipeline", "cron-morning-briefing", "cron-lage-check", "cron-lage-briefing"]);
const systemErrorScope = scope => SYSTEM_ERROR_SCOPES.has(scope) ? scope : "server";

async function recordSystemError(error = {}) {
  const id = generateId("err");
  return mutateAuthStore((store) => {
    store.systemErrors = store.systemErrors || [];
    if (store.systemErrors.some((e) => e.id === id)) return;
    const errorType = systemErrorTypeForExport(error);
    store.systemErrors.unshift({
      id,
      createdAt: new Date().toISOString(),
      scope: systemErrorScope(error.scope),
      errorType,
      message: errorType,
      userId: error.userId || null
    });
  }, { fields: ["systemErrors"] });
}

async function listAuditEvents(limit = 100) {
  const store = await readStore({ fields: ["auditEvents"] });
  return (store.auditEvents || []).slice(0, limit);
}

async function listSystemErrors(limit = 100) {
  const store = await readStore({ fields: ["systemErrors"] });
  return (store.systemErrors || []).slice(0, limit).map(({ path, message, ...error }) => {
    const errorType = systemErrorTypeForExport({ ...error, message });
    return { ...error, scope: systemErrorScope(error.scope), errorType, message: errorType };
  });
}

// ---------------------------------------------------------------------------
// Tagesinput des Referenten (max. N Termine/Themen pro Mandat pro Tag)
// ---------------------------------------------------------------------------

function dayKey(date = new Date()) {
  return new Date(date).toISOString().slice(0, 10);
}

async function listDailyInputs(politicianId, { day } = {}) {
  const store = await readStore({ fields: ["dailyInputs"] });
  return (store.dailyInputs || []).filter((entry) => {
    if (politicianId && entry.politicianId !== politicianId) return false;
    if (day && entry.day !== day) return false;
    return true;
  });
}

async function addDailyInput(input = {}) {
  const politicianId = slugify(input.politicianId);
  if (!politicianId) throw httpError(400, "politicianId ist erforderlich.");
  const title = String(input.title || "").trim();
  if (!title) throw httpError(400, "Titel ist erforderlich.");
  const day = input.day || dayKey();

  const now = new Date().toISOString();
  const entry = {
    id: generateId("input"),
    politicianId,
    day,
    title,
    datetime: String(input.datetime || "").trim(),
    context: String(input.context || "").trim(),
    goal: String(input.goal || "").trim(),
    desiredPrep: String(input.desiredPrep || "").trim(),
    createdBy: input.createdBy || null,
    createdAt: now,
    updatedAt: now
  };
  return mutateAuthStore((store) => {
    store.dailyInputs = store.dailyInputs || [];
    if (store.dailyInputs.some((item) => item.id === entry.id)) return entry;
    const todays = store.dailyInputs.filter((item) => item.politicianId === politicianId && item.day === day);
    if (todays.length >= MAX_DAILY_INPUTS_PER_DAY) {
      throw httpError(409, `Maximal ${MAX_DAILY_INPUTS_PER_DAY} Termine/Themen pro Tag.`);
    }
    store.dailyInputs.unshift(entry);
    return entry;
  }, { fields: ["dailyInputs"] });
}

async function removeDailyInput(id, politicianId) {
  const trifft = (entry) => entry.id === id && (!politicianId || entry.politicianId === politicianId);
  const stand = (await readStore({ fields: ["dailyInputs"] })).dailyInputs || [];
  const inputs = stand.some(trifft) ? await mutateAuthStore((store) => {
    store.dailyInputs = (store.dailyInputs || []).filter((entry) => !trifft(entry));
    return store.dailyInputs;
  }, { fields: ["dailyInputs"] }) : stand;
  // SICHERHEIT: nur die Eintraege des aufrufenden Mandats zurueckgeben — sonst leakt
  // die Antwort die Termine/Themen ALLER Mandate (Mandantenbruch).
  return politicianId ? inputs.filter((entry) => entry.politicianId === politicianId) : inputs;
}

// ---------------------------------------------------------------------------
// Bootstrap: ersten Admin aus Env seeden (idempotent)
// ---------------------------------------------------------------------------

let seedPromise = null;
let lastSeedResult = { seeded: false, reason: "not-run" };

async function ensureAdminSeed() {
  // Nur einmal pro Prozess; verhindert doppelte Seeds bei parallelen Requests.
  // Ein fehlgeschlagener Abruf ist kein fertiger Seed. Ein spaeterer expliziter
  // Login darf nach Erholung erneut lesen; keine automatische Wiederholung.
  if (!seedPromise) seedPromise = seedAdminOnce().catch(error => {
    seedPromise = null;
    throw error;
  });
  return seedPromise;
}

async function adminExists() {
  const store = await readStore(KONTO);
  return (store.users || []).some((user) => user.role === "admin");
}

// Setup-Diagnose. DSGVO: oeffentlich nur unkritische Statusbits (keine E-Mails).
// Personenbezogene/sensible Felder (E-Mail, Passwort-Flags) NUR mit includeSensitive
// (im Server nur fuer eingeloggte Admins gesetzt).
async function getSetupStatus({ includeSensitive = false } = {}) {
  const store = await readStore(KONTO);
  const admins = (store.users || []).filter((user) => user.role === "admin");
  const rawPassword = process.env.HELMUT_ADMIN_PASSWORD || "";
  const base = {
    accountMode: true,
    adminExists: admins.length > 0,
    storageBackend: getStorageStatus().backend,
    envAdminConfigured: Boolean(normalizeEmail(process.env.HELMUT_ADMIN_EMAIL) && rawPassword),
    seed: lastSeedResult,
    resetRequested: isResetRequested()
  };
  if (!includeSensitive) return base;
  return {
    ...base,
    userCount: store.users?.length || 0,
    envAdminEmail: normalizeEmail(process.env.HELMUT_ADMIN_EMAIL),
    storedAdminEmails: admins.map((user) => user.email),
    envEmailMatchesAdmin: admins.some((user) => normalizeEmail(user.email) === normalizeEmail(process.env.HELMUT_ADMIN_EMAIL)),
    envPasswordLength: rawPassword.length,
    envPasswordHasQuotes: /^['"]|['"]$/.test(rawPassword),
    envPasswordHasWhitespace: rawPassword !== rawPassword.trim()
  };
}

function isResetRequested() {
  return ["1", "true", "yes"].includes(String(process.env.HELMUT_ADMIN_RESET || "").trim().toLowerCase());
}

async function seedAdminOnce() {
  const result = await runAdminSeed();
  lastSeedResult = result;
  return result;
}

async function runAdminSeed() {
  const email = normalizeEmail(process.env.HELMUT_ADMIN_EMAIL);
  const password = process.env.HELMUT_ADMIN_PASSWORD || "";
  if (!email || !password) return { seeded: false, reason: "env-missing" };

  const store = await readStore(KONTO);
  const existingAdmin = (store.users || []).find((user) => user.role === "admin");

  // HELMUT_ADMIN_RESET=1: setzt E-Mail + Passwort des bestehenden Admins zwangsweise
  // auf die Env-Werte (gegen Tippfehler/geaenderte Variablen). Nach erfolgreichem
  // Login wieder entfernen.
  if (existingAdmin) {
    if (!isResetRequested()) return { seeded: false, reason: "admin-exists" };
    if (!isStrongEnough(password)) return { seeded: false, reason: "Passwort muss mindestens 8 Zeichen haben." };
    try {
      const { passwordHash, passwordSalt } = hashPassword(password);
      await mutateAuthStore((frisch) => {
        const admin = (frisch.users || []).find((user) => user.id === existingAdmin.id && user.role === "admin");
        if (!admin) throw httpError(409, "Der Administrator wurde gerade geaendert.");
        admin.email = email;
        admin.passwordHash = passwordHash;
        admin.passwordSalt = passwordSalt;
        admin.active = true;
        admin.updatedAt = new Date().toISOString();
      }, KONTO);
      await recordAudit({ action: "admin.reset", actorEmail: email });
      return { seeded: true, reason: "reset" };
    } catch (error) {
      await recordSystemError({ scope: "bootstrap", message: error.message });
      return { seeded: false, reason: error.message };
    }
  }

  try {
    await createUser({
      email,
      name: process.env.HELMUT_ADMIN_NAME || "Administrator",
      role: "admin",
      password
    });
    await recordAudit({ action: "admin.seeded", actorEmail: email });
    return { seeded: true, reason: "seeded" };
  } catch (error) {
    await recordSystemError({ scope: "bootstrap", message: error.message });
    return { seeded: false, reason: error.message };
  }
}

function httpError(status, message) {
  const error = new Error(message);
  error.statusCode = status;
  error.publicMessage = message;
  return error;
}

module.exports = {
  kontenMitZugang,
  ROLES,
  USER_STATUSES,
  PAYMENT_STATUSES,
  isValidRole,
  isValidStatus,
  isValidPaymentStatus,
  defaultCustomer,
  normalizeEmail,
  slugify,
  hashPassword,
  verifyPassword,
  sanitizeUser,
  listUsers,
  getUserByIdRaw,
  getUserByEmailRaw,
  createUser,
  updateUser,
  restoreUserAccess,
  deleteUser,
  loginUser,
  createSession,
  resolveSession,
  requireCurrentOp03Admin,
  confirmOp03Admin,
  extendSession,
  destroySession,
  destroyUserSessions,
  countActiveSessions,
  createPasswordToken,
  inspectPasswordToken,
  setPasswordWithToken,
  setPasswordAndCreateSession,
  listPendingInvites,
  markLogin,
  recordUserActivity,
  listAssignments,
  assignmentsForUser,
  addAssignment,
  removeAssignment,
  recordAudit,
  recordSystemError,
  exportAuthDataForPolitician,
  deleteAuthDataForPolitician,
  ensureMandateDeletable,
  listAuditEvents,
  listSystemErrors,
  listDailyInputs,
  addDailyInput,
  removeDailyInput,
  ensureAdminSeed,
  adminExists,
  getSetupStatus,
  httpError,
  defaultNotificationSettings,
  getNotificationSettings,
  MAX_DAILY_INPUTS_PER_DAY,
  SESSION_TTL_MS
};
