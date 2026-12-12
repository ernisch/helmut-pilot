"use strict";

const { createHash, randomUUID } = require("node:crypto");
const { validRecoveryPassword } = require("./op03-supabase-auth");

const ID = /^[a-z0-9][a-z0-9-]{0,119}$/;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const LEGACY_PHASES = new Set(["preparing", "pending", "legacy"]);
const ACCOUNT_FIELDS = ["users", "assignments"];
const MUTATION_FIELDS = [...ACCOUNT_FIELDS, "auditEvents"];
const FENCE_FIELDS = [...MUTATION_FIELDS, "sessions", "passwordTokens"];
const ACTIVE_RESET_TTL_MS = 30 * 60 * 1000;
const ACTIVE_RESET_ISSUE_TIMEOUT_MS = 30 * 1000;

function phase(user) {
  return user?.op03Transition?.phase;
}

function legacyAccessBlocked(user) {
  return user?.op03Transition != null && !LEGACY_PHASES.has(phase(user));
}

function canIssueLegacyReset(user) {
  return phase(user) === "legacy-reset" && Number.isFinite(Date.parse(user.op03Transition.resetAfter));
}

function legacyPasswordTokenAllowed(user, entry) {
  if (user?.op03Enrollment === true) return false;
  if (!legacyAccessBlocked(user)) return true;
  return canIssueLegacyReset(user) && entry?.purpose === "reset"
    && Date.parse(entry.createdAt) >= Date.parse(user.op03Transition.resetAfter);
}

// Wird ausschließlich nach erfolgreichem Tokenverbrauch im selben Account-CAS aufgerufen.
function completeLegacyPasswordReset(user) {
  if (canIssueLegacyReset(user)) user.op03Transition.phase = "legacy";
}

function canUseGoTrue(user) {
  return phase(user) === "gotrue" && user?.active === true
    && ["aktiv", "testphase", "pausiert", "eingeladen"].includes(user.status);
}

function stop(code, statusCode = 409) {
  const err = new Error("OP 03: Der bestätigte Kontowechsel kann nicht fortgesetzt werden.");
  err.code = code;
  err.statusCode = statusCode;
  throw err;
}

function legacyUser(store, accountId) {
  if (typeof accountId !== "string" || !ID.test(accountId)) stop("OP03_ACCOUNT_ID", 400);
  const matches = (store.users || []).filter(user => user.id === accountId);
  if (matches.length !== 1) stop("OP03_LEGACY_ACCOUNT");
  return matches[0];
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function delegatedMemberships(assignments, delegations, now) {
  if (!Array.isArray(delegations) || !assignments.length || assignments.length !== delegations.length) {
    stop("OP03_DELEGATION_CONFIRMATION");
  }
  const supplied = new Map(delegations.map(item => [item?.mandateId, item]));
  const ids = new Set(assignments.map(item => item.politicianId));
  if (supplied.size !== assignments.length || ids.size !== assignments.length) stop("OP03_DELEGATION_CONFIRMATION");
  return [...ids].sort().map(mandateId => {
    const item = supplied.get(mandateId);
    const expiry = Date.parse(item?.validUntil);
    if (!ID.test(mandateId) || !Number.isFinite(expiry) || expiry <= now || typeof item?.canWrite !== "boolean") {
      stop("OP03_DELEGATION_CONFIRMATION");
    }
    return { mandateId, role: "delegate", canWrite: item.canWrite, validUntil: new Date(expiry).toISOString() };
  });
}

// Das Manifest bindet die für die Umschaltung relevanten Vorwerte. Der Hash
// verlässt nur diesen administrativen Ablauf. Passwörter werden nie übertragen.
function manifest(store, { accountId, confirmedEmail, delegations = [] }, now) {
  const user = legacyUser(store, accountId);
  const email = normalizeEmail(user.email);
  const sameEmail = (store.users || []).filter(item => normalizeEmail(item.email) === email);
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || email !== normalizeEmail(confirmedEmail) || sameEmail.length !== 1) {
    stop("OP03_CONTACT");
  }
  if (user.active !== true || !["aktiv", "testphase", "pausiert", "eingeladen"].includes(user.status)
      || !Number.isFinite(Date.parse(user.updatedAt))) stop("OP03_LEGACY_STATE");

  let memberships;
  if (user.role === "abgeordneter" && ID.test(user.politicianId || "") && !delegations.length) {
    memberships = [{ mandateId: user.politicianId, role: "owner", canWrite: true, validUntil: null }];
  } else if (user.role === "referent") {
    memberships = delegatedMemberships(
      (store.assignments || []).filter(item => item.userId === accountId), delegations, now
    );
  } else {
    stop("OP03_ROLE_OR_MANDATE");
  }

  const version = createHash("sha256").update(JSON.stringify([
    user.id, email, user.role, user.active, user.status, user.updatedAt,
    user.passwordHash || null, user.passwordSalt || null, memberships
  ])).digest("hex");
  return { accountId, email, memberships, version };
}

function transition(store, user, next, now, details = {}) {
  const prior = phase(user);
  user.op03Transition = { ...user.op03Transition, ...details, phase: next };
  if (prior === next) return;
  store.auditEvents ||= [];
  store.auditEvents.unshift({
    id: randomUUID(), createdAt: new Date(now()).toISOString(), action: "auth.op03.transition",
    userId: user.id, detail: { from: prior || "legacy", to: next }
  });
}

function revokeLegacyArtifacts(store, accountId) {
  store.sessions = (store.sessions || []).filter(entry => entry.userId !== accountId);
  store.passwordTokens = (store.passwordTokens || []).filter(entry => entry.userId !== accountId);
}

function recoveryDigest(tokenHash) {
  return createHash("sha256").update(tokenHash).digest("hex");
}

function requireRecoveryInput(tokenHash, password) {
  if (typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512
      || !validRecoveryPassword(password)) {
    stop("OP03_RECOVERY_INPUT", 400);
  }
}

function checkAccount(row, accountId) {
  if (!row || row.account_id !== accountId || !UUID.test(row.auth_user_id || "")
      || !Number.isSafeInteger(row.revision) || row.revision < 1
      || !["pending", "active", "suspended", "legacy"].includes(row.status)) stop("OP03_DATABASE_READBACK", 503);
  return row;
}

function checkMembership(rows, wanted) {
  const row = rows.find(item => item.mandate_id === wanted.mandateId);
  return row?.active === true && row.role === wanted.role && row.can_write === wanted.canWrite
    && (wanted.validUntil === null ? row.valid_until === null : Date.parse(row.valid_until) === Date.parse(wanted.validUntil));
}

function createAccountTransition({ readAuthStore, mutateAuthStore, requestAdmin, supabaseAuth, confirmEnrollment, now = Date.now }) {
  const readStore = () => readAuthStore({ strict: true, fields: ACCOUNT_FIELDS });
  const change = (fn, fields = MUTATION_FIELDS) => mutateAuthStore(fn, { fields });

  async function databaseAccount(accountId) {
    const row = await requestAdmin("op03_account_get", { p_account_id: accountId });
    return row === null ? null : checkAccount(row, accountId);
  }

  async function membershipsFor(accountId) {
    const rows = await requestAdmin("op03_memberships_get", { p_account_id: accountId });
    if (!Array.isArray(rows) || rows.some(row => !row || !ID.test(row.mandate_id || ""))
        || new Set(rows.map(row => row.mandate_id)).size !== rows.length) stop("OP03_MEMBERSHIP_READBACK", 503);
    return rows;
  }

  // Nach unklarem Ausgang findet ausschließlich ein Readback statt.
  // Nur der fest gebundene gewünschte Zustand erlaubt die Fortsetzung.
  async function writeAndConfirm(operation, readback, matches) {
    try { await operation(); } catch { /* Auswirkung ausschließlich lesend auflösen. */ }
    const proof = await readback();
    if (!matches(proof)) stop("OP03_DATABASE_UNCONFIRMED", 503);
    return proof;
  }

  async function setStatus(accountId, authUserId, prior, status) {
    if (prior?.auth_user_id === authUserId && prior.status === status) return prior;
    return writeAndConfirm(
      () => requestAdmin("op03_account_transition", {
        p_account_id: accountId, p_auth_user_id: authUserId,
        p_expected_revision: prior?.revision ?? null, p_status: status
      }),
      () => databaseAccount(accountId),
      row => row?.auth_user_id === authUserId && row?.status === status
        && row.revision > (prior?.revision || 0)
    );
  }

  async function setMembership(account, member, active) {
    const { account_id: accountId, auth_user_id: authUserId, revision } = account;
    const proof = await writeAndConfirm(
      () => requestAdmin("op03_membership_set", {
        p_account_id: accountId, p_mandate_id: member.mandateId, p_role: member.role,
        p_can_write: member.canWrite, p_valid_until: member.validUntil,
        p_active: active, p_expected_revision: revision
      }),
      async () => ({ account: await databaseAccount(accountId), rows: await membershipsFor(accountId) }),
      next => next.account?.auth_user_id === authUserId && next.account?.status === "pending"
        && next.account.revision > revision && (active
          ? checkMembership(next.rows, member)
          : next.rows.some(row => row.mandate_id === member.mandateId && row.active === false))
    );
    return proof.account;
  }

  async function requireMemberships(accountId, wanted) {
    const active = (await membershipsFor(accountId)).filter(row => row.active === true);
    if (active.length !== wanted.length || !wanted.every(item => checkMembership(active, item))) {
      stop("OP03_MEMBERSHIP_UNCONFIRMED", 503);
    }
  }

  function requireManifest(store, accountId, phases) {
    const user = legacyUser(store, accountId);
    const stamp = user.op03Transition;
    if (!stamp || !phases.includes(stamp.phase)) stop("OP03_TRANSITION_PHASE");
    const delegations = stamp.memberships.filter(item => item.role === "delegate");
    const current = manifest(store, { accountId, confirmedEmail: stamp.email, delegations }, now());
    if (current.version !== stamp.version) stop("OP03_LEGACY_CHANGED");
    return { user, stamp };
  }

  async function plan(input) {
    return manifest(await readStore(), input, now());
  }

  async function prepare(input) {
    const desired = await change(store => {
      const current = manifest(store, input, now());
      if (current.version !== input.expectedVersion) stop("OP03_LEGACY_CHANGED");
      const user = legacyUser(store, input.accountId);
      if (["preparing", "pending"].includes(phase(user))) {
        if (user.op03Transition.version !== current.version) stop("OP03_LEGACY_CHANGED");
      } else {
        if (user.op03Transition && phase(user) !== "legacy") stop("OP03_TRANSITION_PHASE");
        transition(store, user, "preparing", now, current);
      }
      return { ...current, knownAuthUserId: user.op03Transition.authUserId };
    });

    const { accountId, email, memberships, version, knownAuthUserId } = desired;
    let account = await databaseAccount(accountId);
    if ((knownAuthUserId && account?.auth_user_id !== knownAuthUserId)
        || (account && !["legacy", "pending"].includes(account.status))) stop("OP03_DATABASE_PHASE");
    requireManifest(await readStore(), accountId, ["preparing", "pending"]);
    const provisioned = await supabaseAuth.provision({ email, accountId, authUserId: account?.auth_user_id });
    const authUserId = provisioned?.authUserId;
    if (!UUID.test(authUserId || "") || (account && account.auth_user_id !== authUserId)) stop("OP03_AUTH_BINDING");
    account = await setStatus(accountId, authUserId, account, "pending");

    const existing = (await membershipsFor(accountId)).filter(row => row.active === true);
    for (const row of existing) {
      if (memberships.some(item => item.mandateId === row.mandate_id)) continue;
      account = await setMembership(account, {
        mandateId: row.mandate_id, role: row.role, canWrite: row.can_write, validUntil: row.valid_until
      }, false);
    }
    for (const membership of memberships) {
      if (!checkMembership(existing, membership)) account = await setMembership(account, membership, true);
    }
    await requireMemberships(accountId, memberships);

    await change(store => {
      const { user, stamp } = requireManifest(store, accountId, ["preparing", "pending"]);
      if (stamp.version !== version || (stamp.authUserId && stamp.authUserId !== authUserId)) stop("OP03_LEGACY_CHANGED");
      transition(store, user, "pending", now, { authUserId });
    });
    return account;
  }

  async function requirePending(accountId) {
    const { stamp } = requireManifest(await readStore(), accountId, ["pending"]);
    const account = await databaseAccount(accountId);
    if (account?.status !== "pending" || account.auth_user_id !== stamp.authUserId) stop("OP03_DATABASE_PHASE");
    await requireMemberships(accountId, stamp.memberships);
    return stamp;
  }

  async function issueRecovery({ accountId }) {
    const { email, authUserId } = await requirePending(accountId);
    return supabaseAuth.issueRecovery({ email, authUserId, accountId });
  }

  async function enrollmentProof(user) {
    if (user.op03Enrollment !== true) return null;
    const proof = await confirmEnrollment?.(user);
    if (typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof)) stop("OP03_ENROLLMENT_OUTPUT");
    return proof;
  }

  function enrollmentChallenge(stamp, tokenHash) {
    const challenge = stamp.enrollment;
    if (typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512
        || !(Date.parse(challenge?.expiresAt) > now()) || challenge.digest !== recoveryDigest(tokenHash)) {
      stop("OP03_ENROLLMENT_EXPIRED", 410);
    }
    return challenge;
  }

  async function issueEnrollment({ accountId, renewExpired = false }) {
    const { user, stamp } = requireManifest(await readStore(), accountId, ["pending"]);
    const proof = await enrollmentProof(user);
    await requirePending(accountId);
    const requestId = randomUUID();
    await change(store => {
      const { stamp: latest } = requireManifest(store, accountId, ["pending"]);
      if (latest.authUserId !== stamp.authUserId || latest.version !== stamp.version
          || latest.enrollment?.pendingUntil > now()) stop("OP03_ENROLLMENT_BUSY");
      if (renewExpired && Date.parse(latest.enrollment?.expiresAt) > now()) stop("OP03_ENROLLMENT_EXISTS");
      latest.enrollment = { requestId, pendingUntil: now() + ACTIVE_RESET_ISSUE_TIMEOUT_MS };
    });
    const { tokenHash } = await issueRecovery({ accountId });
    if (typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512) stop("OP03_ENROLLMENT_UNCONFIRMED", 503);
    const expiresAt = new Date(now() + ACTIVE_RESET_TTL_MS).toISOString();
    await change(store => {
      const { stamp: latest } = requireManifest(store, accountId, ["pending"]);
      if (latest.enrollment?.requestId !== requestId || latest.enrollment.pendingUntil <= now()) stop("OP03_ENROLLMENT_BUSY");
      latest.enrollment = { digest: recoveryDigest(tokenHash), expiresAt, proof };
    });
    return { accountId, tokenHash, expiresAt };
  }

  async function inspectEnrollment({ accountId, tokenHash }) {
    const { user, stamp } = requireManifest(await readStore(), accountId, ["pending"]);
    const challenge = enrollmentChallenge(stamp, tokenHash);
    if (challenge.proof !== await enrollmentProof(user)) stop("OP03_ENROLLMENT_OUTPUT");
    await requirePending(accountId);
    return { valid: true, purpose: "invite" };
  }

  function activeRecoveryAccount(store, accountId) {
    const user = legacyUser(store, accountId);
    const stamp = user.op03Transition;
    if (!canUseGoTrue(user) || !UUID.test(stamp?.authUserId || "") || !Array.isArray(stamp.memberships)) {
      stop("OP03_ACTIVE_RECOVERY_BINDING");
    }
    const delegations = stamp.memberships.filter(item => item.role === "delegate");
    const current = manifest(store, { accountId, confirmedEmail: stamp.email, delegations }, now());
    return { user, stamp, current };
  }

  async function activeRecoveryDb(accountId, authUserId) {
    const row = await databaseAccount(accountId);
    if (row?.status !== "active" || row.auth_user_id !== authUserId) stop("OP03_DATABASE_PHASE");
    return row;
  }

  function requireActiveChallenge(store, accountId, tokenHash) {
    const binding = activeRecoveryAccount(store, accountId);
    const challenge = binding.stamp.activeRecovery;
    if (typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512
        || !challenge || Date.parse(challenge.expiresAt) <= now()
        || !Number.isFinite(Date.parse(challenge.expiresAt))
        || challenge.digest !== recoveryDigest(tokenHash)) stop("OP03_ACTIVE_RECOVERY_EXPIRED", 410);
    return binding;
  }

  async function issueActiveRecovery({ accountId, renewExpired = false }) {
    const requestId = randomUUID();
    const { stamp } = await change(store => {
      const current = activeRecoveryAccount(store, accountId);
      if (current.stamp.activeRecovery?.pendingUntil > now()) stop("OP03_ACTIVE_RECOVERY_BUSY");
      if (renewExpired && Date.parse(current.stamp.activeRecovery?.expiresAt) > now()) stop("OP03_ACTIVE_RECOVERY_EXISTS");
      current.stamp.activeRecovery = { requestId, pendingUntil: now() + ACTIVE_RESET_ISSUE_TIMEOUT_MS };
      return { stamp: current.stamp };
    });
    const row = await activeRecoveryDb(accountId, stamp.authUserId);
    await requireMemberships(accountId, stamp.memberships);
    const issued = await supabaseAuth.issueRecovery({ email: stamp.email, authUserId: stamp.authUserId, accountId });
    const tokenHash = issued?.tokenHash;
    if (typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512) stop("OP03_ACTIVE_RECOVERY_UNCONFIRMED", 503);
    if ((await activeRecoveryDb(accountId, stamp.authUserId)).revision !== row.revision) {
      stop("OP03_ACTIVE_RECOVERY_BINDING");
    }
    const expiresAt = new Date(now() + ACTIVE_RESET_TTL_MS).toISOString();
    await change(store => {
      const latest = activeRecoveryAccount(store, accountId).stamp;
      if (latest.authUserId !== stamp.authUserId || latest.email !== stamp.email
          || latest.activeRecovery?.requestId !== requestId
          || latest.activeRecovery.pendingUntil <= now()) stop("OP03_ACTIVE_RECOVERY_BINDING");
      latest.activeRecovery = { digest: recoveryDigest(tokenHash), expiresAt };
    });
    return { accountId, tokenHash, expiresAt };
  }

  async function inspectActiveRecovery({ accountId, tokenHash }) {
    const { stamp } = requireActiveChallenge(await readStore(), accountId, tokenHash);
    await activeRecoveryDb(accountId, stamp.authUserId);
    return { valid: true, purpose: "reset" };
  }

  async function completeActiveRecovery({ accountId, tokenHash, password }) {
    requireRecoveryInput(tokenHash, password);
    const { stamp, current } = requireActiveChallenge(await readStore(), accountId, tokenHash);
    const { email, authUserId } = stamp;
    const row = await activeRecoveryDb(accountId, authUserId);
    await requireMemberships(accountId, stamp.memberships);
    const recovery = await supabaseAuth.redeemRecovery({ email, tokenHash, authUserId });
    if (recovery?.authUserId !== authUserId) stop("OP03_AUTH_BINDING");

    await change(store => {
      const latest = requireActiveChallenge(store, accountId, tokenHash);
      if (latest.stamp.authUserId !== authUserId || latest.current.version !== current.version) {
        stop("OP03_ACTIVE_RECOVERY_BINDING");
      }
      transition(store, latest.user, "reset-writing", now, { version: current.version, activeRecovery: null });
      revokeLegacyArtifacts(store, accountId);
    }, FENCE_FIELDS);
    await setStatus(accountId, authUserId, row, "suspended");

    const changed = await supabaseAuth.setRecoveryPassword({
      session: recovery, password, authUserId, revokeAllSessions: true
    });
    if (changed?.authUserId !== authUserId) stop("OP03_CREDENTIAL_UNCONFIRMED", 503);
    // Der Adapter bestätigt "unchanged" nur bei der eindeutigen GoTrue-Ablehnung
    // vor dem Schreibvorgang und einem bestätigten globalen Sitzungswiderruf.
    await change(store => {
      const { user, stamp: latest } = requireManifest(store, accountId, ["reset-writing"]);
      if (latest.authUserId !== authUserId) stop("OP03_AUTH_BINDING");
      transition(store, user, changed.unchanged === true ? "reset-unchanged-ready" : "reset-ready", now);
    });
    const confirmed = await resume({ accountId });
    if (changed.unchanged === true) {
      const error = new Error("OP03_RECOVERY_PASSWORD_UNCHANGED");
      error.code = "OP03_RECOVERY_PASSWORD_UNCHANGED";
      error.statusCode = 409;
      error.publicMessage = "Bitte fordern Sie einen neuen Link an und wählen Sie ein anderes Passwort.";
      throw error;
    }
    return confirmed;
  }

  // Nur intern administrativ wiederaufnehmbar, nachdem der Passwortschreibbeleg
  // im Legacy-CAS bestätigt ist. Ein erneuter Provider-Schreibaufruf entfällt.
  async function resume({ accountId }) {
    const phases = ["password-ready", "reset-ready", "reset-unchanged-ready", "gotrue"];
    const { user, stamp } = requireManifest(await readStore(), accountId, phases);
    if (stamp.phase === "password-ready" && user.op03Enrollment === true
        && stamp.enrollmentProof !== await enrollmentProof(user)) stop("OP03_ENROLLMENT_OUTPUT");
    let row = await databaseAccount(accountId);
    if (!row || row.auth_user_id !== stamp.authUserId) stop("OP03_DATABASE_PHASE");
    if (stamp.phase === "gotrue" && row.status !== "active") stop("OP03_DATABASE_PHASE");
    await requireMemberships(accountId, stamp.memberships);
    if (["reset-ready", "reset-unchanged-ready"].includes(stamp.phase) && row.status === "suspended") {
      row = await setStatus(accountId, stamp.authUserId, row, "pending");
    }
    if (!["pending", "active"].includes(row.status)) stop("OP03_DATABASE_PHASE");
    const confirmed = await setStatus(accountId, stamp.authUserId, row, "active");
    await change(store => {
      const { user, stamp: latest } = requireManifest(store, accountId, phases);
      if (latest.authUserId !== stamp.authUserId) stop("OP03_AUTH_BINDING");
      if (user.op03Enrollment === true && user.status === "eingeladen") {
        user.status = "aktiv";
        user.updatedAt = new Date(now()).toISOString();
        const delegations = latest.memberships.filter(item => item.role === "delegate");
        const { version } = manifest(store, { accountId, confirmedEmail: latest.email, delegations }, now());
        transition(store, user, "gotrue", now, { version });
      } else {
        transition(store, user, "gotrue", now);
      }
    });
    return confirmed;
  }

  async function complete({ accountId, tokenHash, password, sealedEnrollment = false }) {
    requireRecoveryInput(tokenHash, password);
    const { user, stamp } = requireManifest(await readStore(), accountId, ["pending"]);
    const needsChallenge = sealedEnrollment || user.op03Enrollment === true;
    if (user.op03Enrollment === true && !sealedEnrollment) stop("OP03_ENROLLMENT_EXPIRED", 410);
    const proof = needsChallenge ? enrollmentChallenge(stamp, tokenHash).proof : null;
    if (needsChallenge && proof !== await enrollmentProof(user)) stop("OP03_ENROLLMENT_OUTPUT");
    const { email, authUserId } = await requirePending(accountId);
    const recovery = await supabaseAuth.redeemRecovery({ email, tokenHash, authUserId });
    if (recovery?.authUserId !== authUserId) stop("OP03_AUTH_BINDING");

    await change(store => {
      const { user, stamp } = requireManifest(store, accountId, ["pending"]);
      if (stamp.authUserId !== authUserId) stop("OP03_AUTH_BINDING");
      if (needsChallenge && enrollmentChallenge(stamp, tokenHash).proof !== proof) stop("OP03_ENROLLMENT_EXPIRED", 410);
      transition(store, user, "password-writing", now, { enrollment: null, enrollmentProof: proof });
      revokeLegacyArtifacts(store, accountId);
    }, FENCE_FIELDS);

    // Nach einer unklaren Provider-Antwort bleibt der Account gesperrt.
    // Es gibt weder Passwortpersistenz noch automatischen Wiederholungsversuch.
    const changed = await supabaseAuth.setRecoveryPassword({ session: recovery, password, authUserId });
    if (changed?.authUserId !== authUserId) stop("OP03_CREDENTIAL_UNCONFIRMED", 503);
    await change(store => {
      const { user, stamp } = requireManifest(store, accountId, ["password-writing"]);
      if (stamp.authUserId !== authUserId) stop("OP03_AUTH_BINDING");
      transition(store, user, "password-ready", now);
    });
    return resume({ accountId });
  }

  async function rollback({ accountId }) {
    const current = await databaseAccount(accountId);
    if (!current) stop("OP03_DATABASE_PHASE");
    const authUserId = current.auth_user_id;
    const alreadyClosed = legacyUser(await readStore(), accountId);
    if (alreadyClosed.op03Enrollment === true && phase(alreadyClosed) === "legacy" && current.status === "legacy"
        && alreadyClosed.op03Transition?.authUserId === authUserId) return current;
    await change(store => {
      const user = legacyUser(store, accountId);
      const stamp = user.op03Transition;
      if (!stamp || (stamp.authUserId && stamp.authUserId !== authUserId)
          || ["legacy", "reset-ready", "reset-unchanged-ready"].includes(phase(user))) {
        stop("OP03_ROLLBACK_STATE");
      }
      if (stamp.phase !== "legacy-reset") {
        transition(store, user, "returning", now, { authUserId, activeRecovery: null, enrollment: null, enrollmentProof: null });
        revokeLegacyArtifacts(store, accountId);
      }
    }, FENCE_FIELDS);

    let latest = await databaseAccount(accountId);
    if (!latest || latest.auth_user_id !== authUserId) stop("OP03_AUTH_BINDING");
    if (latest.status !== "legacy") latest = await setStatus(accountId, authUserId, latest, "suspended");
    const closed = await setStatus(accountId, authUserId, latest, "legacy");

    await change(store => {
      const user = legacyUser(store, accountId);
      const stamp = user.op03Transition;
      if (!stamp || stamp.authUserId !== authUserId || !["returning", "legacy-reset"].includes(stamp.phase)) {
        stop("OP03_ROLLBACK_STATE");
      }
      if (stamp.phase !== "legacy-reset") {
        revokeLegacyArtifacts(store, accountId);
        if (user.op03Enrollment === true) transition(store, user, "legacy", now, { resetAfter: null });
        else transition(store, user, "legacy-reset", now, { resetAfter: new Date(now()).toISOString() });
      }
    }, FENCE_FIELDS);
    return closed;
  }

  async function read(accountId) {
    const user = legacyUser(await readStore(), accountId);
    return { account: await databaseAccount(accountId), phase: phase(user) ?? "legacy" };
  }

  return {
    plan, prepare, issueRecovery, issueEnrollment, inspectEnrollment, complete, resume, rollback, read,
    issueActiveRecovery, inspectActiveRecovery, completeActiveRecovery
  };
}

module.exports = {
  createAccountTransition, legacyAccessBlocked, canUseGoTrue, canIssueLegacyReset,
  legacyPasswordTokenAllowed, completeLegacyPasswordReset
};
