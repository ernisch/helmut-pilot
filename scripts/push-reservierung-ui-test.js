"use strict";
// Atomare Push-Reservierung mit echtem lokalem CAS-Speicher (.helmut-data),
// synthetischem Abo und Transport-Stub. Kein Netz, keine Produktion.
process.env.HELMUT_STORAGE_BACKEND = "local";
process.env.HELMUT_STORE_CACHE_MS = "0";
process.env.HELMUT_V3_STORE = "";
const A = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");

const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, ".helmut-data");
const ids = ["real-push-reserve-a", "real-push-reserve-b", "real-push-reserve-c", "real-push-reserve-d"];
const dateien = ids.map(id => path.join(DATA, `p-${id}.json`));
const sicherung = new Map(dateien.map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));
after(() => {
  for (const [file, inhalt] of sicherung) {
    try {
      if (inhalt === null) fs.rmSync(file, { force: true });
      else { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(file, inhalt); }
    } catch { /* Aufraeumen best effort */ }
  }
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.VAPID_SUBJECT;
});

const vapid = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const jwk = vapid.privateKey.export({ format: "jwk" });
process.env.VAPID_PUBLIC_KEY = Buffer.concat([Buffer.from([4]),
  Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
process.env.VAPID_PRIVATE_KEY = jwk.d;
process.env.VAPID_SUBJECT = "mailto:push-reserve@example.invalid";

function abo(politicianId) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint: `https://push.example.test/sub/${politicianId}`,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: crypto.randomBytes(16).toString("base64url") } };
}

let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  return { ok: true, status: 201, text: async () => "ok" };
};

const storage = require("../lib/helmut/storage");

test("Reservierung ist atomar: gleichzeitige Aufrufe erzeugen genau einen Versuchsbeleg", async () => {
  const id = ids[0];
  const event = { politicianId: id, dedupeKey: "briefing-push:atomic:2026-12-30:x:y",
    type: "daily_briefing_ready", title: "Synthetisch", body: "Text" };
  const [a, b] = await Promise.all([storage.reservePushEvent(event), storage.reservePushEvent(event)]);
  const erfolge = [a, b].filter(r => r.ok);
  const abgelehnt = [a, b].filter(r => !r.ok);
  A.equal(erfolge.length, 1, "genau ein Aufruf erhaelt die Reservierung");
  A.equal(abgelehnt.length, 1);
  A.equal(erfolge[0].event.id, abgelehnt[0].event.id, "beide sehen denselben dauerhaften Beleg");
  const store = await storage.readStore(`p-${id}`, { fresh: true });
  A.equal((store.pushEvents || []).length, 1);
  A.equal(store.pushEvents[0].reserved, true);
  A.equal(store.pushEvents[0].delivered, 0);
  A.equal(store.pushEvents[0].skipped, false);
});

test("Vorhandener Skip ohne Abo wird atomar in denselben Versuchsbeleg ueberfuehrt und quittiert", async () => {
  const id = ids[1];
  const dedupeKey = "briefing-push:skip-upgrade:2026-12-30:x:y";
  const skip = await storage.savePushEvent({ politicianId: id, dedupeKey, type: "daily_briefing_ready",
    title: "Synthetisch", body: "Text", delivered: 0, failed: 0, skipped: true,
    reason: "Keine Push-Abonnements vorhanden.", results: [] });
  const reservierung = await storage.reservePushEvent({ politicianId: id, dedupeKey,
    type: "daily_briefing_ready", title: "Synthetisch", body: "Text" });
  A.equal(reservierung.ok, true);
  A.equal(reservierung.event.id, skip.id, "gleicher Beleg statt einer zweiten Skip-Zeile");
  A.equal(reservierung.event.skipped, false);
  A.equal(reservierung.event.reserved, true);
  const zweite = await storage.reservePushEvent({ politicianId: id, dedupeKey,
    type: "daily_briefing_ready", title: "Synthetisch", body: "Text" });
  A.equal(zweite.ok, false, "laufender Versuch ist bereits reserviert");
  A.equal(zweite.event.id, skip.id);
  const abgeschlossen = await storage.completePushEvent(id, skip.id, {
    delivered: 1, failed: 0, skipped: false, results: [{ ok: true, status: 201, error: "" }] });
  A.equal(abgeschlossen.id, skip.id);
  A.equal(abgeschlossen.reserved, false);
  A.equal(abgeschlossen.delivered, 1);
  A.equal(typeof abgeschlossen.completedAt, "string");
  const store = await storage.readStore(`p-${id}`, { fresh: true });
  A.equal((store.pushEvents || []).length, 1);
  A.equal(store.pushEvents[0].delivered, 1);
  await A.rejects(() => storage.completePushEvent(id, "fehlt", {}), /nicht gefunden/);
  await A.rejects(() => storage.reservePushEvent({ politicianId: null, dedupeKey: "x" }), /TENANT_CONTEXT_REQUIRED|Mandant/);
});

test("Transport angenommen, Abschlussquittung fehlgeschlagen, Neustart: kein Doppelversand", async () => {
  const id = ids[2];
  const politikerId = id;
  const dedupeKey = "briefing-push:restart:2026-12-30:x:y";
  const payload = { type: "daily_briefing_ready", title: "Synthetisch", body: "Text", url: "/" };
  // Reale Subscription und realer Skip im persistenten lokalen Speicher.
  await storage.savePushSubscription(id, abo(id), { userAgent: "synthetic-test" });
  await storage.savePushEvent({ politicianId: id, dedupeKey, type: payload.type,
    title: payload.title, body: payload.body, delivered: 0, failed: 0, skipped: true,
    reason: "Keine Push-Abonnements vorhanden.", results: [] });
  // Abschlussquittung scheitert synthetisch (wie STORE_WRITE_CONFLICT), die
  // Reservierung selbst bleibt real und dauerhaft im Speicher.
  const originalComplete = storage.completePushEvent;
  storage.completePushEvent = async () => {
    const error = new Error("synthetischer Abschlusskonflikt");
    error.code = "STORE_WRITE_CONFLICT";
    throw error;
  };
  delete require.cache[require.resolve("../lib/helmut/push")];
  const push = require("../lib/helmut/push");
  fetchCalls = 0;
  const erster = await push.sendPushToPolitician(politikerId, payload, { dedupeKey });
  A.equal(fetchCalls, 1, "genau ein Netzaufruf");
  A.equal(erster.ok, false);
  A.equal(erster.reason, "push-quittung-nicht-persistiert");
  A.equal(erster.transportOk, true);
  const zwischen = await storage.readStore(`p-${id}`, { fresh: true });
  A.equal((zwischen.pushEvents || []).length, 1);
  A.equal(zwischen.pushEvents[0].reserved, true);
  A.equal(zwischen.pushEvents[0].delivered, 0);
  A.equal(zwischen.pushEvents[0].skipped, false);
  storage.completePushEvent = originalComplete;

  // Neustart: frische Module lesen denselben persistenten Speicher.
  delete require.cache[require.resolve("../lib/helmut/storage")];
  delete require.cache[require.resolve("../lib/helmut/push")];
  const freshPush = require("../lib/helmut/push");
  const nachNeustart = await freshPush.sendPushToPolitician(politikerId, payload, { dedupeKey });
  A.equal(fetchCalls, 1, "nach Neustart kein zweiter Netzaufruf");
  A.deepEqual([nachNeustart.ok, nachNeustart.skipped], [false, true]);
  A.match(nachNeustart.reason, /bereits versucht.*nicht bestaetigt/);
  const nachher = await storage.readStore(`p-${id}`, { fresh: true });
  A.equal((nachher.pushEvents || []).length, 1);
  A.equal(nachher.pushEvents[0].reserved, true);
});

test("Zwei parallele Push-Aufrufe erzeugen genau einen Netzaufruf und einen Versuchsbeleg", async () => {
  const id = ids[3];
  delete require.cache[require.resolve("../lib/helmut/storage")];
  delete require.cache[require.resolve("../lib/helmut/push")];
  const freshStorage = require("../lib/helmut/storage");
  const freshPush = require("../lib/helmut/push");
  await freshStorage.savePushSubscription(id, abo(id), { userAgent: "synthetic-parallel" });
  const payload = { type: "daily_briefing_ready", title: "Synthetisch parallel", body: "Text", url: "/" };
  const dedupeKey = "briefing-push:parallel:2026-12-30:x:y";
  fetchCalls = 0;
  const [eins, zwei] = await Promise.all([
    freshPush.sendPushToPolitician(id, payload, { dedupeKey }),
    freshPush.sendPushToPolitician(id, payload, { dedupeKey })
  ]);
  A.equal(fetchCalls, 1, "genau ein paralleler Netzaufruf");
  A.equal([eins, zwei].filter(r => r.ok).length, 1);
  A.equal([eins, zwei].filter(r => r.skipped).length, 1);
  const store = await freshStorage.readStore(`p-${id}`, { fresh: true });
  A.equal((store.pushEvents || []).length, 1);
  A.equal(store.pushEvents[0].delivered, 1);
  A.equal(store.pushEvents[0].reserved, false);
});
