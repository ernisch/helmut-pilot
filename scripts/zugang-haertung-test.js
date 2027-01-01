"use strict";

// Kontowechsel, Betreiberfelder, offene Links, Push nach Entzug und Löschung ohne Auswahl. Nur erfundene Konten, kein Netz.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");

for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "HELMUT_V3_STORE"]) delete process.env[name];
Object.assign(process.env, { HELMUT_AUTH_MODE: "accounts", HELMUT_STORAGE_BACKEND: "local", HELMUT_STORE_CACHE_MS: "0",
  HELMUT_VAPID_PUBLIC_KEY: "test", HELMUT_VAPID_PRIVATE_KEY: "test", HELMUT_VAPID_SUBJECT: "mailto:test@example.com" });
const daten = path.join(__dirname, "../.helmut-data");
const dateien = ["auth.json", "store.json", ...["haertung-person", "haertung-person-2", "haertung-zweite", "gibt-es-nicht"].map(id => `p-${id}.json`)];
const vorher = dateien.map(name => { try { return fs.readFileSync(path.join(daten, name)); } catch { return null; } });
process.on("exit", () => dateien.forEach((name, i) => vorher[i] ? fs.writeFileSync(path.join(daten, name), vorher[i])
  : fs.rmSync(path.join(daten, name), { force: true })));
dateien.forEach(name => fs.rmSync(path.join(daten, name), { force: true }));

const accounts = require("../lib/helmut/accounts"), storage = require("../lib/helmut/storage");
const passwort = "nur-synthetisch-1";

(async () => {
  const server = http.createServer(require("../api/index")).listen(0, "127.0.0.1");
  await once(server, "listening");
  const basis = `http://127.0.0.1:${server.address().port}`;
  const geraet = () => {
    let cookie = "", csrf = "";
    return async function ruf(methode, pfad, body) {
      if (methode !== "GET" && cookie && !csrf) csrf = (await ruf("GET", "/api/security/csrf")).data.token;
      const r = await fetch(basis + pfad, { method: methode, headers: { "content-type": "application/json", cookie, "x-csrf-token": csrf },
        body: body && JSON.stringify(body) });
      if (r.headers.get("set-cookie")) { cookie = r.headers.get("set-cookie").split(";")[0]; csrf = ""; }
      const text = await r.text();
      return { status: r.status, text, data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null };
    };
  };
  const konto = (name, email, role = "abgeordneter") => accounts.createUser({ name, email, role, password: passwort });
  const anmelden = async email => { const g = geraet(); assert.equal((await g("POST", "/api/auth/login", { email, password: passwort })).status, 200); return g; };
  let n = 0;
  const fall = async (name, pruefe) => {
    try { await pruefe(); n += 1; console.log(`PASS ${name}`); }
    catch (error) { process.exitCode = 1; console.error(`FAIL ${name}: ${String(error.message).split("\n")[0]}`); }
  };
  try {
    await konto("Verwaltung", "verwaltung@example.com", "admin");
    const person = await konto("Haertung Person", "person@example.com"), zweite = await konto("Haertung Zweite", "zweite@example.com");
    const buero = await konto("Haertung Buero", "buero@example.com", "referent");
    const admin = await anmelden("verwaltung@example.com"), kunde = await anmelden("person@example.com");
    await kunde("POST", "/api/tasks", { title: "VERTRAULICH" });

    await fall("Kunde setzt weder Betriebsfelder noch Zweitkennungen, die Verwaltung schon Betriebsfelder", async () => {
      const r = await kunde("PATCH", "/api/profile/current", { aiBudgetDailyCents: 99999, aiBudgetMonthlyCents: 99999, profileActive: false,
        onboardingStatus: "abgeschlossen", politicianId: zweite.politicianId, user_id: zweite.politicianId, focusTopics: ["Pflege"] });
      assert.equal(r.status, 200);
      const p = await storage.getProfile(person.politicianId);
      assert.deepEqual([p.focusTopics, p.profileActive, p.politicianId, p.user_id], [["Pflege"], true, undefined, undefined]);
      assert.notEqual(p.aiBudgetDailyCents, 99999);
      assert.notEqual(p.onboardingStatus, "abgeschlossen");
      await admin("PATCH", `/api/admin/profile/${person.politicianId}`, { aiBudgetDailyCents: 77 });
      assert.equal((await storage.getProfile(person.politicianId)).aiBudgetDailyCents, 77);
    });
    await fall("Kunde und Büro setzen nur freigegebene Profilfelder", async () => {
      const g = await anmelden("zweite@example.com"), tenant = require("../lib/helmut/tenant-context");
      for (const feld of ["deleted_at", "deletedAt", "geloescht_at", "aktiv", "ProfileActive", "provisionedBy", "email", "privacyConfirmedAt", "neuesFeld"]) {
        assert.equal((await g("PATCH", "/api/profile/current", { [feld]: "2027-01-01T00:00:00Z", focusTopics: [feld] })).status, 200);
        const p = await storage.getProfile(zweite.politicianId);
        assert.notEqual(p[feld], "2027-01-01T00:00:00Z", feld);
        assert.deepEqual([p.focusTopics, tenant.isActiveMandate(p)], [[feld], true]);
      }
      await g("PATCH", "/api/profile/current", { onboardedAt: "2027-01-01T00:00:00Z", parliamentType: "Landtag", officeFormats: ["rede"] });
      const p = await storage.getProfile(zweite.politicianId);
      assert.deepEqual([p.onboardedAt, p.parliamentType, p.officeFormats], ["2027-01-01T00:00:00Z", "Landtag", ["rede"]]);
    });
    await fall("Entzogenes Konto bekommt keinen Push mehr", async () => {
      await accounts.addAssignment(buero.id, person.politicianId);
      const g = await anmelden("buero@example.com");
      assert.equal((await g("POST", "/api/push/subscribe", { endpoint: "https://push.example.invalid/1", keys: { p256dh: "a", auth: "b" } })).status, 200);
      assert.equal((await storage.getPushSubscriptions(person.politicianId)).length, 1);
      await accounts.removeAssignment(buero.id, person.politicianId);
      const r = await require("../lib/helmut/push").sendPushToPolitician(person.politicianId, { type: "daily_briefing_ready", title: "t", body: "b" });
      assert.equal(r.skipped, true);
      assert.match(r.reason, /Keine Push-Abonnements/);
      await storage.savePushSubscription(person.politicianId, { endpoint: "https://push.example.invalid/alt", keys: { p256dh: "a", auth: "b" } });
      const alt = await require("../lib/helmut/push").sendPushToPolitician(person.politicianId, { type: "daily_briefing_ready", title: "t2", body: "b" });
      assert.deepEqual([alt.skipped, /erneut einschalten/.test(alt.reason)], [true, true], "Ein Abo ohne Konto ruht");
    });
    await fall("Neue E-Mail-Adresse beendet offene Links und Sitzungen der alten", async () => {
      const { token } = await accounts.createPasswordToken(person.id, "reset");
      await accounts.updateUser(person.id, { name: "Haertung Person" });
      assert.equal((await accounts.inspectPasswordToken(token)).valid, true);
      await accounts.updateUser(person.id, { email: "neu@example.com" });
      assert.equal((await accounts.inspectPasswordToken(token)).valid, false);
      assert.equal((await kunde("GET", "/api/tasks")).status, 401);
    });
    await fall("Gleicher Name nach einer Kontolöschung erbt das alte Mandat nicht", async () => {
      await accounts.deleteUser(person.id, "andere");
      const neu = await konto("Haertung Person", "namensvetter@example.com");
      assert.equal(neu.politicianId, `${person.politicianId}-2`);
      assert(!(await (await anmelden("namensvetter@example.com"))("GET", "/api/tasks")).text.includes("VERTRAULICH"));
      await accounts.deleteUser(neu.id, "andere");
      const weiter = await accounts.createUser({ name: "Haertung Person", email: "weiter@example.com", role: "abgeordneter", password: passwort, politicianId: person.politicianId });
      assert.equal(weiter.politicianId, person.politicianId, "Ausdrückliche Weiterführung bleibt möglich");
    });
    await fall("Genanntes Mandat wird nie ersetzt, ohne Angabe wird nur der App-Start vorbelegt", async () => {
      const g = await anmelden("zweite@example.com"), da = async () => (await g("GET", "/api/notes")).text.includes("UNVERSEHRT");
      await g("POST", "/api/notes", { text: "UNVERSEHRT" });
      const wege = [["GET", "/api/privacy/export"], ["POST", "/api/privacy/delete", { confirm: "DELETE" }], ["PATCH", "/api/profile/current", { focusTopics: ["falsch"] }],
        ["GET", "/api/profile/current"], ["POST", "/api/notes", { text: "falsch" }], ["GET", "/api/tasks"], ["GET", "/api/app/start"], ["POST", "/api/feedback", { type: "falsch" }]];
      for (const angabe of ["!!!", "%C3%A4%C3%B6", "---", "haertung_zweite", "haertung-zweite!"]) for (const [methode, weg, body] of wege) {
        assert.equal((await admin(methode, `${weg}?politicianId=${angabe}`, body)).status, 400, `${methode} ${weg} ${angabe}`);
      }
      for (const [methode, weg, body] of wege.slice(0, 6)) assert.equal((await admin(methode, weg, body)).status, 400, `${methode} ${weg} ohne Angabe`);
      const start = await admin("GET", "/api/app/start"), genannt = await admin("GET", `/api/app/start?politicianId=${zweite.politicianId}`);
      assert.deepEqual([start.status, start.data.mandatVorausgewaehlt, genannt.data.profile.id, genannt.data.mandatVorausgewaehlt], [200, true, zweite.politicianId, undefined]);
      assert.equal((await admin("GET", "/api/admin/users")).status, 200);
      await accounts.addAssignment(buero.id, zweite.politicianId);
      const b = await anmelden("buero@example.com");
      assert.equal((await b("GET", "/api/profile/current")).data.id, zweite.politicianId, "Genau eine Zuweisung ist eindeutig");
      assert.equal((await b("GET", "/api/profile/current?politicianId=fremd")).status, 403);
      assert.equal((await g("POST", "/api/privacy/delete?politicianId=!!!", { confirm: "DELETE" })).status, 400);
      assert(await da(), "Kein Versuch hat ein Mandat gelöscht");
    });
    await fall("Auskunft und Löschung durch die Verwaltung verlangen ein ausdrückliches Mandat", async () => {
      const zweites = await anmelden("zweite@example.com"), drittes = await anmelden("weiter@example.com");
      for (const g of [zweites, drittes]) await g("POST", "/api/notes", { text: "bleibt" });
      assert.equal((await admin("POST", "/api/privacy/delete", { confirm: "DELETE" })).status, 400);
      assert.equal((await admin("GET", "/api/privacy/export")).status, 400);
      for (const g of [zweites, drittes]) assert((await g("GET", "/api/notes")).text.includes("bleibt"), "Kein Mandat wurde ersatzweise gelöscht");
      assert.equal((await admin("GET", `/api/privacy/export?politicianId=${zweite.politicianId}`)).data.politicianId, zweite.politicianId);
    });
    console.log(`${n} PASS`);
  } finally { server.closeAllConnections(); server.close(); }
})().catch(error => { console.error("FAIL", error); process.exitCode = 1; });
