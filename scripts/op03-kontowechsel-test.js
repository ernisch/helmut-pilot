"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  createAccountTransition, legacyAccessBlocked, canUseGoTrue, canIssueLegacyReset,
  legacyPasswordTokenAllowed, completeLegacyPasswordReset
} = require("../lib/helmut/op03-kontowechsel");
const {
  sealActiveRecovery, openActiveRecovery, sealSession, openSession, createSupabaseAuth
} = require("../lib/helmut/op03-supabase-auth");

const FIRST_ACCOUNT = "test-a";
const SECOND_ACCOUNT = "test-b";
const FIRST_AUTH = "8e86c55b-2b89-41d9-9126-f2ad3f428001";
const SECOND_AUTH = "9fcfd265-62ab-4deb-84bc-8182ee73d002";
const FIRST_EMAIL = "test-a@example.invalid";
const NOW = Date.parse("2026-12-12T12:00:00Z");
const CREATED = new Date(NOW - 1).toISOString();
const EXPIRES = new Date(NOW + 3600000).toISOString();

function fixture() {
  const account = (id, politicianId) => ({
    id, politicianId, email: `${id}@example.invalid`, active: true, role: "abgeordneter",
    status: "aktiv", updatedAt: CREATED, passwordHash: `hash-${id}`, passwordSalt: `salt-${id}`
  });
  const store = {
    users: [account(FIRST_ACCOUNT, "mandat-a"), account(SECOND_ACCOUNT, "mandat-b")],
    sessions: [{ userId: FIRST_ACCOUNT, id: "s-a" }, { userId: SECOND_ACCOUNT, id: "s-b" }],
    passwordTokens: [{ userId: FIRST_ACCOUNT, id: "t-a" }, { userId: SECOND_ACCOUNT, id: "t-b" }],
    assignments: [], auditEvents: [], llmUsage: [{ userId: SECOND_ACCOUNT }]
  };
  const db = new Map(), membership = new Map(), calls = [], fault = {};
  const transitions = [];
  let issuedRecovery, recoverySerial = 0, currentTime = NOW;
  const providerIds = new Map([[FIRST_ACCOUNT, FIRST_AUTH], [SECOND_ACCOUNT, SECOND_AUTH]]);
  const flow = createAccountTransition({
    confirmEnrollment: async () => fault.enrollmentProof ?? null,
    readAuthStore: async () => structuredClone(store),
    mutateAuthStore: async fn => {
      const current = structuredClone(store);
      const result = await fn(current);
      Object.assign(store, current);
      return result;
    },
    requestAdmin: async (method, p) => {
      calls.push(method);
      const id = p.p_account_id;
      const row = db.get(id);
      if (method === "op03_account_get") return structuredClone(row || null);
      if (method === "op03_memberships_get") return structuredClone(membership.get(id) || []);
      if (fault.before === method) throw new Error("Unbestätigter Ausgang");
      assert.equal(p.p_expected_revision, row?.revision ?? null);
      if (method === "op03_account_transition") {
        if (fault.confirmedStatus === p.p_status) throw new Error("Statuswechsel unbestätigt");
        transitions.push(p.p_status);
        db.set(id, { account_id: id, auth_user_id: p.p_auth_user_id, status: p.p_status, revision: (row?.revision || 0) + 1 });
      } else {
        const updated = {
          mandate_id: p.p_mandate_id, role: p.p_role, can_write: p.p_can_write,
          valid_until: p.p_valid_until, active: p.p_active
        };
        membership.set(id, [...(membership.get(id) || []).filter(r => r.mandate_id !== updated.mandate_id), updated]);
        row.revision++;
      }
      if (fault.after === method) throw new Error("Antwort verloren");
      return structuredClone(db.get(id));
    },
    supabaseAuth: {
      provision: async ({ accountId }) => ({ authUserId: providerIds.get(accountId) }),
      issueRecovery: async ({ authUserId }) => {
        issuedRecovery = { authUserId, tokenHash: "lokale-fixture-" + ++recoverySerial };
        delete fault.consumed;
        return issuedRecovery;
      },
      redeemRecovery: async ({ tokenHash, authUserId }) => {
        if (tokenHash !== issuedRecovery?.tokenHash || authUserId !== issuedRecovery?.authUserId || fault.consumed) {
          throw new Error("Einmalzugang ungeeignet");
        }
        fault.consumed = true;
        return { authUserId };
      },
      setRecoveryPassword: async ({ authUserId, revokeAllSessions }) => {
        if (fault.prePassword) throw new Error("Provider verweigert Schreibfreigabe");
        calls.push("password-write");
        if (revokeAllSessions) {
          assert.equal([...db.values()].find(row => row.auth_user_id === authUserId)?.status, "suspended");
          calls.push("global-logout");
        }
        if (fault.password) throw new Error("Passwortschreibstand unbestätigt");
        return { authUserId };
      }
    },
    now: () => currentTime
  });
  return {
    flow, store, db, membership, calls, fault, transitions,
    advance: ms => { currentTime += ms; },
    firstUser: () => store.users[0]
  };
}

async function prepare(f, accountId = FIRST_ACCOUNT, delegations = []) {
  const confirmedEmail = `${accountId}@example.invalid`;
  const plan = await f.flow.plan({ accountId, confirmedEmail, delegations });
  return f.flow.prepare({ accountId, confirmedEmail, delegations, expectedVersion: plan.version });
}

async function complete(f) {
  const { tokenHash } = await f.flow.issueRecovery({ accountId: FIRST_ACCOUNT });
  return f.flow.complete({ accountId: FIRST_ACCOUNT, tokenHash, password: "Neue lokale Testphrase" });
}

test("Bestandsübergang bindet GoTrue, Mandat und bestätigten Vorwert", async () => {
  const f = fixture();
  const second = structuredClone(f.store.users[1]);
  await prepare(f);
  assert.equal(legacyAccessBlocked(f.firstUser()), false);
  assert.deepEqual(f.membership.get(FIRST_ACCOUNT), [{
    mandate_id: "mandat-a", role: "owner", can_write: true, valid_until: null, active: true
  }]);
  assert.equal((await complete(f)).status, "active");
  assert.equal(canUseGoTrue(f.firstUser()), true);
  assert.equal(legacyAccessBlocked(f.firstUser()), true);
  assert.deepEqual(f.store.users[1], second);
  assert.deepEqual(f.store.sessions, [{ userId: SECOND_ACCOUNT, id: "s-b" }]);
  assert.deepEqual(f.store.passwordTokens, [{ userId: SECOND_ACCOUNT, id: "t-b" }]);
  assert.equal(f.firstUser().passwordHash, "hash-test-a");
  assert.equal(f.store.auditEvents[0].detail.to, "gotrue");
  assert.equal(JSON.stringify(f.store).includes("Neue lokale Testphrase"), false);
  assert.equal(JSON.stringify(f.store).includes("lokale-fixture"), false);
});

test("Neue OP-03-Konten brauchen belegte Ausgabe, versiegelten Einmallink und geschlossenen Rückweg", async () => {
  const f = fixture();
  f.firstUser().op03Enrollment = true;
  f.firstUser().status = "eingeladen";
  await prepare(f);
  const input = { accountId: FIRST_ACCOUNT };
  await assert.rejects(() => f.flow.issueEnrollment(input), { code: "OP03_ENROLLMENT_OUTPUT" });
  f.fault.enrollmentProof = "a".repeat(64);
  const first = await f.flow.issueEnrollment(input);
  await assert.rejects(() => f.flow.issueEnrollment({ ...input, renewExpired: true }), { code: "OP03_ENROLLMENT_EXISTS" });
  assert.deepEqual(await f.flow.inspectEnrollment(first), { valid: true, purpose: "invite" });
  f.advance(31 * 60 * 1000);
  await assert.rejects(() => f.flow.inspectEnrollment(first), { code: "OP03_ENROLLMENT_EXPIRED" });
  const next = await f.flow.issueEnrollment(input);
  const setPassword = { ...next, password: "Neue lokale Testphrase", sealedEnrollment: true };
  await assert.rejects(() => f.flow.complete({ ...setPassword, sealedEnrollment: false }), { code: "OP03_ENROLLMENT_EXPIRED" });
  f.fault.enrollmentProof = "b".repeat(64);
  await assert.rejects(() => f.flow.complete(setPassword), { code: "OP03_ENROLLMENT_OUTPUT" });
  assert.equal(f.calls.includes("password-write"), false);
  f.fault.enrollmentProof = "a".repeat(64);
  assert.equal((await f.flow.complete(setPassword)).status, "active");
  assert.equal(f.firstUser().status, "aktiv");
  assert.equal((await f.flow.resume(input)).status, "active");
  await assert.rejects(() => f.flow.inspectEnrollment(next), { code: "OP03_TRANSITION_PHASE" });
  assert.equal((await f.flow.rollback(input)).status, "legacy");
  assert.equal((await f.flow.rollback(input)).status, "legacy");
  assert.equal(canIssueLegacyReset(f.firstUser()), false);
  assert.equal(legacyPasswordTokenAllowed(f.firstUser(), { purpose: "reset", createdAt: EXPIRES }), false);
  assert.equal(canUseGoTrue(f.firstUser()), false);
});

test("Rückweg sperrt GoTrue und lässt nur einen neuen verifizierten Legacy-Reset zu", async () => {
  const f = fixture();
  await prepare(f);
  await complete(f);
  f.firstUser().passwordHash = "neuerer-hash";
  f.firstUser().status = "deaktiviert";
  f.firstUser().active = false;
  assert.equal((await f.flow.rollback({ accountId: FIRST_ACCOUNT })).status, "legacy");
  assert.equal(f.firstUser().passwordHash, "neuerer-hash");
  assert.equal(f.firstUser().active, false);
  assert.equal(canUseGoTrue(f.firstUser()), false);
  assert.equal(legacyAccessBlocked(f.firstUser()), true);
  assert.equal(legacyPasswordTokenAllowed(f.firstUser(), { purpose: "reset", createdAt: CREATED }), false);
  assert.equal(legacyPasswordTokenAllowed(f.firstUser(), { purpose: "invite", createdAt: EXPIRES }), false);
  assert.equal(canIssueLegacyReset(f.firstUser()), true);
  assert.equal(legacyPasswordTokenAllowed(f.firstUser(), { purpose: "reset", createdAt: EXPIRES }), true);
  completeLegacyPasswordReset(f.firstUser());
  assert.equal(legacyAccessBlocked(f.firstUser()), false);
  assert.equal(f.firstUser().active, false);
  assert.equal(f.store.passwordTokens[0].userId, SECOND_ACCOUNT);
});

test("Unbestätigter Passwortschreibausgang bleibt geschlossen und wiederholt den Schreibaufruf nicht", async () => {
  const f = fixture();
  await prepare(f);
  f.fault.password = true;
  await assert.rejects(complete(f), /Passwortschreibstand unbestätigt/);
  assert.equal((await f.flow.read(FIRST_ACCOUNT)).phase, "password-writing");
  assert.equal(f.db.get(FIRST_ACCOUNT).status, "pending");
  assert.equal(legacyAccessBlocked(f.firstUser()), true);
  await assert.rejects(f.flow.resume({ accountId: FIRST_ACCOUNT }), { code: "OP03_TRANSITION_PHASE" });
  assert.equal(f.calls.filter(call => call === "password-write").length, 1);
  assert.equal((await f.flow.rollback({ accountId: FIRST_ACCOUNT })).status, "legacy");
  assert.equal(legacyAccessBlocked(f.firstUser()), true);
});

test("Die gemeinsame Passwortgrenze greift vor OTP und Fencing", async () => {
  const f = fixture();
  await prepare(f);
  const { tokenHash } = await f.flow.issueRecovery({ accountId: FIRST_ACCOUNT });
  for (const password of ["zu-kurz", "a".repeat(1025)]) {
    await assert.rejects(f.flow.complete({ accountId: FIRST_ACCOUNT, tokenHash, password }), { code: "OP03_RECOVERY_INPUT" });
  }
  assert.equal(f.fault.consumed, undefined);
  assert.equal(legacyAccessBlocked(f.firstUser()), false);
  assert.equal(f.db.get(FIRST_ACCOUNT).status, "pending");
});

test("Ablehnung vor dem Passwortschreiben nach bestätigter OTP hält den Rückweg geschlossen", async () => {
  const f = fixture();
  await prepare(f);
  f.fault.prePassword = true;
  await assert.rejects(complete(f), /Provider verweigert Schreibfreigabe/);
  assert.equal(f.fault.consumed, true);
  assert.equal(f.calls.includes("password-write"), false);
  assert.equal(f.db.get(FIRST_ACCOUNT).status, "pending");
  assert.equal(legacyAccessBlocked(f.firstUser()), true);
});

test("Bestätigte Passwortänderung mit fehlendem Datenbank-Readback wird nachlesbar fortgesetzt", async () => {
  const f = fixture();
  await prepare(f);
  f.fault.before = "op03_account_transition";
  await assert.rejects(complete(f), { code: "OP03_DATABASE_UNCONFIRMED" });
  assert.equal((await f.flow.read(FIRST_ACCOUNT)).phase, "password-ready");
  delete f.fault.before;
  assert.equal((await f.flow.resume({ accountId: FIRST_ACCOUNT })).status, "active");
  assert.equal(f.calls.filter(call => call === "password-write").length, 1);
});

test("Verlorene RPC-Antworten werden aus dem gebundenen Stand bestätigt", async () => {
  const f = fixture();
  f.fault.after = "op03_account_transition";
  await prepare(f);
  assert.equal(f.calls.filter(call => call === "op03_account_transition").length, 1);
  f.fault.after = "op03_membership_set";
  const delegated = f.store.users[1];
  delegated.role = "referent";
  f.store.assignments.push({ userId: SECOND_ACCOUNT, politicianId: "mandat-a" });
  const confirmations = [{ mandateId: "mandat-a", validUntil: EXPIRES, canWrite: false }];
  await prepare(f, SECOND_ACCOUNT, confirmations);
  assert.deepEqual(f.membership.get(SECOND_ACCOUNT), [{
    mandate_id: "mandat-a", role: "delegate", can_write: false, valid_until: EXPIRES, active: true
  }]);
  assert.equal(f.calls.filter(call => call === "op03_membership_set").length, 2);
});

test("Geänderter Bestandsstand und fehlende Delegationsfrist verhindern Umschaltung", async () => {
  const f = fixture();
  const plan = await f.flow.plan({ accountId: FIRST_ACCOUNT, confirmedEmail: FIRST_EMAIL });
  f.firstUser().passwordHash = "neuerer-hash";
  await assert.rejects(f.flow.prepare({
    accountId: FIRST_ACCOUNT, confirmedEmail: FIRST_EMAIL, expectedVersion: plan.version
  }), { code: "OP03_LEGACY_CHANGED" });
  f.store.users[1].role = "referent";
  f.store.assignments.push({ userId: SECOND_ACCOUNT, politicianId: "mandat-b" });
  await assert.rejects(f.flow.plan({
    accountId: SECOND_ACCOUNT, confirmedEmail: "test-b@example.invalid"
  }), { code: "OP03_DELEGATION_CONFIRMATION" });
  assert.equal(f.db.size, 0);
});

test("Datenbankverlust nach bestätigter Bindung erzeugt keine neue Auth-Identität", async () => {
  const f = fixture();
  await prepare(f);
  f.db.delete(FIRST_ACCOUNT);
  await assert.rejects(prepare(f), { code: "OP03_DATABASE_PHASE" });
  assert.equal(f.db.size, 0);
});

async function activeRecoveryFixture() {
  const f = fixture();
  await prepare(f);
  await complete(f);
  f.transitions.length = 0;
  f.calls.length = 0;
  return f;
}

test("Aktiver Reset sperrt die Datenbanksitzungen vor dem Passwortschritt und fordert neuen Login", async () => {
  const f = await activeRecoveryFixture();
  const second = structuredClone(f.store.users[1]);
  const issued = await f.flow.issueActiveRecovery({ accountId: FIRST_ACCOUNT });
  assert.equal(f.db.get(FIRST_ACCOUNT).status, "active");
  assert.equal(canUseGoTrue(f.firstUser()), true);
  assert.deepEqual(await f.flow.inspectActiveRecovery(issued), { valid: true, purpose: "reset" });
  assert.equal(JSON.stringify(f.store).includes(issued.tokenHash), false);
  assert.equal((await f.flow.completeActiveRecovery({ ...issued, password: "Neue aktive lokale Testphrase" })).status, "active");
  assert.deepEqual(f.transitions, ["suspended", "pending", "active"]);
  assert.deepEqual(f.calls.filter(call => call === "password-write" || call === "global-logout"),
    ["password-write", "global-logout"]);
  assert.deepEqual(f.store.users[1], second);
  assert.equal(canUseGoTrue(f.firstUser()), true);
  assert.equal(legacyAccessBlocked(f.firstUser()), true);
  await assert.rejects(f.flow.inspectActiveRecovery(issued), { code: "OP03_ACTIVE_RECOVERY_EXPIRED" });
  assert.equal(JSON.stringify(f.store).includes("Neue aktive lokale Testphrase"), false);
});

test("Ersetzter oder abgelaufener Reset-Link lässt die gültige GoTrue-Sitzung unverändert", async () => {
  const f = await activeRecoveryFixture();
  const old = await f.flow.issueActiveRecovery({ accountId: FIRST_ACCOUNT });
  const next = await f.flow.issueActiveRecovery({ accountId: FIRST_ACCOUNT });
  await assert.rejects(f.flow.completeActiveRecovery({ ...old, password: "Neue aktive lokale Testphrase" }),
    { code: "OP03_ACTIVE_RECOVERY_EXPIRED" });
  f.advance(31 * 60 * 1000);
  await assert.rejects(f.flow.inspectActiveRecovery(next), { code: "OP03_ACTIVE_RECOVERY_EXPIRED" });
  assert.equal(f.db.get(FIRST_ACCOUNT).status, "active");
  assert.equal(f.fault.consumed, undefined);
  assert.equal(f.calls.includes("password-write"), false);
});

test("Unbestätigter aktiver Passwortwechsel bleibt in GoTrue und in Legacy geschlossen", async () => {
  const f = await activeRecoveryFixture();
  const issued = await f.flow.issueActiveRecovery({ accountId: FIRST_ACCOUNT });
  f.fault.password = true;
  await assert.rejects(f.flow.completeActiveRecovery({ ...issued, password: "Neue aktive lokale Testphrase" }),
    /Passwortschreibstand unbestätigt/);
  assert.equal(f.db.get(FIRST_ACCOUNT).status, "suspended");
  assert.equal((await f.flow.read(FIRST_ACCOUNT)).phase, "reset-writing");
  assert.equal(canUseGoTrue(f.firstUser()), false);
  assert.equal(legacyAccessBlocked(f.firstUser()), true);
  await assert.rejects(f.flow.resume({ accountId: FIRST_ACCOUNT }), { code: "OP03_TRANSITION_PHASE" });
  assert.equal(f.calls.filter(call => call === "password-write").length, 1);
});

test("Bestätigter aktiver Passwortwechsel wird nach Datenbankfehler ohne erneutes Passwortschreiben fertiggestellt", async () => {
  const f = await activeRecoveryFixture();
  const issued = await f.flow.issueActiveRecovery({ accountId: FIRST_ACCOUNT });
  f.fault.confirmedStatus = "pending";
  await assert.rejects(f.flow.completeActiveRecovery({ ...issued, password: "Neue aktive lokale Testphrase" }),
    { code: "OP03_DATABASE_UNCONFIRMED" });
  assert.equal(f.db.get(FIRST_ACCOUNT).status, "suspended");
  assert.equal((await f.flow.read(FIRST_ACCOUNT)).phase, "reset-ready");
  delete f.fault.confirmedStatus;
  assert.equal((await f.flow.resume({ accountId: FIRST_ACCOUNT })).status, "active");
  assert.equal(f.calls.filter(call => call === "password-write").length, 1);
});

test("Lokaler Reset-Link und Sitzungscookie sind getrennt versiegelt", () => {
  const key = Buffer.alloc(32, 1).toString("base64url");
  const payload = { accountId: FIRST_ACCOUNT, tokenHash: "native-once-token" };
  const reset = sealActiveRecovery(payload, key);
  const cookie = sealSession({ accessToken: "fixture-access", refreshToken: "fixture-refresh" }, key);
  assert.deepEqual(openActiveRecovery(reset, key), payload);
  assert.equal(reset.includes(payload.tokenHash), false);
  assert.equal(openActiveRecovery(cookie.replace(/^op03\./, "op03-reset."), key), null);
  assert.equal(openSession(reset.replace(/^op03-reset\./, "op03."), key), null);
});

test("GoTrue stellt Recovery nur nach bestätigter UUID und E-Mail aus", async () => {
  const calls = [];
  const auth = createSupabaseAuth({
    baseUrl: "http://127.0.0.1:8888",
    publishableKey: "fixture-anon",
    serviceKey: "fixture-service",
    fetchImpl: async (target) => {
      calls.push(new URL(target).pathname);
      return Response.json({ id: FIRST_AUTH, email: "andere@example.invalid", app_metadata: { helmut_account_id: FIRST_ACCOUNT } });
    }
  });
  await assert.rejects(auth.issueRecovery({ email: FIRST_EMAIL, authUserId: FIRST_AUTH, accountId: FIRST_ACCOUNT }),
    { code: "op03-recovery-binding-invalid" });
  assert.deepEqual(calls, ["/admin/users/" + FIRST_AUTH]);
});
