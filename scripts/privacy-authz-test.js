"use strict";

// H1-Regression (Review-Fix): /api/privacy/delete + /api/privacy/export dürfen
// im Account-Modus NUR vom Mandatsinhaber (abgeordneter mit diesem politicianId)
// oder einem Admin ausgeführt werden. Ein zugewiesener REFERENT darf NICHT — sonst
// könnte er via Auth-Löschkaskade das Konto des MdB entfernen und ihn aussperren.
// Treibt den ECHTEN In-Process-Handler über HTTP (kein Netz nach außen, lokaler
// Datei-Store mit Snapshot/Restore). Die Löschprüfung verwendet nur synthetische
// Mandate, die Teilfehler-Gegenprobe injiziert ein unvollständiges Ergebnis.

const http = require("http");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");

process.env.HELMUT_AUTH_MODE = "accounts";
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

// Store-Hermetik.
const dataDir = path.join(root, ".helmut-data");
const GUARDED = ["auth.json", "store.json", "p-mdb-h1.json", "p-mdb-h1-zwei.json"];
const snap = new Map(GUARDED.map((n) => [n, fs.existsSync(path.join(dataDir, n)) ? fs.readFileSync(path.join(dataDir, n)) : null]));
process.on("exit", () => {
  for (const [n, c] of snap) {
    const f = path.join(dataDir, n);
    try { if (c === null) { if (fs.existsSync(f)) fs.rmSync(f); } else fs.writeFileSync(f, c); } catch (_) {}
  }
});

const storage = require("../lib/helmut/storage");
const realDelete = storage.deleteProfileData;
let simulatePartial = false;
storage.deleteProfileData = (id) => simulatePartial
  ? Promise.resolve({ ok: false, v3Tabellen: { ok: false }, authDaten: { ok: true } })
  : realDelete(id);
const handler = require("../server.js");
storage.deleteProfileData = realDelete;
const accounts = require("../lib/helmut/accounts");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`PASS  ${name}`); }
  else { failed += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

function req(server, { method = "GET", pathname, headers = {}, body = null }) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: pathname, headers, timeout: 20000 }, (res) => {
      let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    });
    r.on("timeout", () => r.destroy(new Error("timeout")));
    r.on("error", reject);
    if (body != null) r.write(body);
    r.end();
  });
}

async function login(server, email, password) {
  const body = JSON.stringify({ email, password });
  const res = await req(server, { method: "POST", pathname: "/api/auth/login", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }, body });
  const cookie = ((res.headers["set-cookie"] || [])[0] || "").split(";")[0];
  return { status: res.status, cookie };
}

(async () => {
  // Fixtures (idempotent).
  await accounts.deleteAuthDataForPolitician("mdb-h1").catch(() => {});
  await accounts.deleteAuthDataForPolitician("mdb-h1-zwei").catch(() => {});
  await accounts.createUser({ email: "mdb-h1@test.local", name: "MdB H1", role: "abgeordneter", password: "mdb-h1-pass-123", politicianId: "mdb-h1" });
  await accounts.createUser({ email: "mdb-h1-zwei@test.local", name: "MdB H1 Zwei", role: "abgeordneter", password: "mdb-h1-pass-zwei", politicianId: "mdb-h1-zwei" });
  await accounts.createUser({ email: "ref-h1@test.local", name: "Ref H1", role: "referent", password: "ref-h1-pass-123" });
  const refUser = await accounts.getUserByEmailRaw("ref-h1@test.local");
  const mdb = await accounts.getUserByEmailRaw("mdb-h1@test.local");
  await accounts.addAssignment(refUser.id, "mdb-h1"); // Referent dem Mandat zuweisen

  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    // 1) Referent (dem Mandat zugewiesen) -> DELETE muss 403 sein, kein Löschen.
    const ref = await login(server, "ref-h1@test.local", "ref-h1-pass-123");
    check("Referent-Login liefert Session", ref.status === 200 && Boolean(ref.cookie));
    // CSRF-Token ist nur mit Session beziehbar (der /api/-Gate blockt anonym).
    const csrf = JSON.parse((await req(server, { pathname: "/api/security/csrf", headers: { Cookie: ref.cookie } })).body).token;
    check("CSRF-Token beziehbar (mit Session)", Boolean(csrf));
    const delBody = JSON.stringify({ confirm: "DELETE" });
    const refDel = await req(server, {
      method: "POST", pathname: "/api/privacy/delete?politicianId=mdb-h1",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(delBody), "x-csrf-token": csrf, Cookie: ref.cookie }, body: delBody
    });
    check("Referent darf Mandat NICHT löschen -> 403 privacy-delete-forbidden",
      refDel.status === 403 && /privacy-delete-forbidden/.test(refDel.body), `status=${refDel.status} body=${refDel.body.slice(0, 90)}`);
    const refExp = await req(server, { pathname: "/api/privacy/export?politicianId=mdb-h1", headers: { Cookie: ref.cookie } });
    check("Referent darf Mandat NICHT exportieren -> 403",
      refExp.status === 403 && /privacy-export-forbidden/.test(refExp.body), `status=${refExp.status}`);

    // 2) MdB-Konto existiert nach dem Referent-Versuch weiterhin (nichts gelöscht).
    const mdbStill = await accounts.getUserByEmailRaw("mdb-h1@test.local");
    check("MdB-Konto nach Referent-Löschversuch UNVERSEHRT", Boolean(mdbStill && mdbStill.id === mdb.id));

    // 3) Mandatsinhaber passiert das Rollen-Gate. Ohne Bestätigung bleibt das Konto erhalten.
    const owner = await login(server, "mdb-h1@test.local", "mdb-h1-pass-123");
    const ownerCsrf = JSON.parse((await req(server, { pathname: "/api/security/csrf", headers: { Cookie: owner.cookie } })).body).token;
    const deletionHeaders = { "Content-Type": "application/json", "x-csrf-token": ownerCsrf, Cookie: owner.cookie };
    const ownerNoConfirm = await req(server, {
      method: "POST", pathname: "/api/privacy/delete?politicianId=mdb-h1",
      headers: { ...deletionHeaders, "Content-Length": 2 }, body: "{}"
    });
    check("Mandatsinhaber passiert das Rollen-Gate (kein 403; 400 mangels confirm)",
      ownerNoConfirm.status === 400, `status=${ownerNoConfirm.status}`);

    const deleteAsOwner = () => req(server, {
      method: "POST", pathname: "/api/privacy/delete?politicianId=mdb-h1",
      headers: { ...deletionHeaders, "Content-Length": Buffer.byteLength(delBody) }, body: delBody
    });
    simulatePartial = true;
    const partial = await deleteAsOwner();
    simulatePartial = false;
    const partialEvent = (await accounts.listAuditEvents()).find((e) => e.action === "privacy.delete");
    check("Teilfehler bleibt ok=false, Audit meldet keinen Löschabschluss",
      partial.status === 200 && JSON.parse(partial.body).ok === false &&
      partialEvent?.detail === "TEILWEISE FEHLGESCHLAGEN — Nacharbeit noetig");
    check("Teilfehler-Audit speichert keine Mandatskennung oder IP",
      partialEvent && partialEvent.politicianId === null && partialEvent.ip === null);

    const deleted = await deleteAsOwner();
    check("Bestätigte Löschung entfernt das Konto und lässt das zweite Mandat bestehen",
      deleted.status === 200 && JSON.parse(deleted.body).ok === true &&
      !await accounts.getUserByEmailRaw("mdb-h1@test.local") && Boolean(await accounts.getUserByEmailRaw("mdb-h1-zwei@test.local")));
    const successEvent = (await accounts.listAuditEvents()).find((e) => e.action === "privacy.delete");
    check("Löscherfolg speichert nur den technischen Status ohne Mandat, Konto, IP und E-Mail",
      successEvent?.detail === "vollstaendig" && successEvent.politicianId === null &&
      successEvent.userId === null && successEvent.actorEmail === null && successEvent.ip === null);
    check("Löschung hinterlässt kein Audit des entfernten Mandats",
      !(await accounts.listAuditEvents()).some((e) => e.politicianId === "mdb-h1" || e.userId === mdb.id));
  } finally {
    await new Promise((r) => server.close(r));
  }

  console.log(`\n${passed} PASS, ${failed} FAIL`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("TESTFEHLER", e); process.exit(1); });
