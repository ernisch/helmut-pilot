"use strict";
// Briefing-Push mit synthetischem Transport-Stub: Quittung, Idempotenz und
// Schutz vor unzulaessigem Versand. Kein Netz, keine Produktion, keine echten
// Zugangsdaten. Der Stub ersetzt Speicher und fetch vollstaendig.
const A = require("node:assert/strict");
const crypto = require("node:crypto");
const { test, after } = require("node:test");

const storage = require("../lib/helmut/storage");
const accounts = require("../lib/helmut/accounts");
const original = {
  storage: {
    getPushEventByDedupeKey: storage.getPushEventByDedupeKey,
    savePushEvent: storage.savePushEvent,
    recordPushSkipEvent: storage.recordPushSkipEvent,
    reservePushEvent: storage.reservePushEvent,
    completePushEvent: storage.completePushEvent,
    getPushSubscriptions: storage.getPushSubscriptions,
    removePushSubscription: storage.removePushSubscription
  },
  accounts: { getNotificationSettings: accounts.getNotificationSettings },
  fetch: globalThis.fetch,
  env: { VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT }
};

const vapid = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const vapidJwk = vapid.privateKey.export({ format: "jwk" });
process.env.VAPID_PUBLIC_KEY = Buffer.concat([Buffer.from([4]),
  Buffer.from(vapidJwk.x, "base64url"), Buffer.from(vapidJwk.y, "base64url")]).toString("base64url");
process.env.VAPID_PRIVATE_KEY = vapidJwk.d;
process.env.VAPID_SUBJECT = "mailto:push-test@example.invalid";

let events = [], subscriptions = [], fetchCalls = 0, fetchStatus = 201, eventNr = 0, completeFailure = null, reserveFailure = null;
let fetchStatusByEndpoint = new Map(), removeFailure = null;
function autoritativer(politicianId, dedupeKey) {
  const passend = events.filter(event => event.politicianId === politicianId && event.dedupeKey === dedupeKey);
  if (!passend.length) return null;
  const versuche = passend.filter(event =>
    Number(event.delivered) > 0 || Number(event.failed) > 0 || event.skipped !== true || event.reserved === true);
  if (!versuche.length) return passend[0];
  return versuche.find(event => Number(event.delivered) > 0) || versuche[0];
}
storage.getPushEventByDedupeKey = async (politicianId, dedupeKey) => autoritativer(politicianId, dedupeKey);
storage.savePushEvent = async event => {
  const entry = { id: `push-event-test-${++eventNr}`, createdAt: new Date().toISOString(), ...event };
  events.unshift(entry);
  return entry;
};
storage.recordPushSkipEvent = async event => {
  const vorhanden = event.dedupeKey ? autoritativer(event.politicianId, event.dedupeKey) : null;
  if (vorhanden) return { vorhanden: true, event: structuredClone(vorhanden) };
  const now = new Date().toISOString();
  const entry = { id: `push-event-test-${++eventNr}`, createdAt: now, politicianId: event.politicianId,
    dedupeKey: event.dedupeKey || "", type: event.type || "push", title: event.title, body: event.body,
    delivered: 0, failed: 0, skipped: true,
    reason: event.reason || "Keine Push-Abonnements vorhanden.", results: [] };
  events.unshift(entry);
  return { vorhanden: false, event: structuredClone(entry) };
};
storage.reservePushEvent = async event => {
  if (reserveFailure) {
    const error = new Error("synthetischer Reservierungsfehler");
    error.code = reserveFailure;
    throw error;
  }
  const vorhanden = event.dedupeKey ? autoritativer(event.politicianId, event.dedupeKey) : null;
  if (vorhanden && (Number(vorhanden.delivered) > 0 || Number(vorhanden.failed) > 0 || vorhanden.skipped !== true))
    return { ok: false, event: structuredClone(vorhanden) };
  const id = vorhanden?.id || `push-event-test-${++eventNr}`;
  const now = new Date().toISOString();
  const beleg = { ...(vorhanden || {}), id, politicianId: event.politicianId,
    dedupeKey: event.dedupeKey || "", type: event.type || "push", title: event.title, body: event.body,
    createdAt: vorhanden?.createdAt || now, attemptedAt: now, delivered: 0, failed: 0,
    skipped: false, reserved: true, reason: "", results: [] };
  events = [beleg, ...events.filter(item => item.id !== id)];
  return { ok: true, event: structuredClone(beleg) };
};
storage.completePushEvent = async (politicianId, eventId, patch = {}) => {
  if (completeFailure) {
    const error = new Error("synthetischer Abschlussfehler");
    error.code = completeFailure;
    throw error;
  }
  const index = events.findIndex(item => item.politicianId === politicianId && item.id === eventId);
  if (index < 0) {
    const error = new Error("Push-Versuchsbeleg nicht gefunden.");
    error.code = "PUSH_EVENT_MISSING";
    throw error;
  }
  events[index] = { ...events[index], ...patch, reserved: false, completedAt: new Date().toISOString() };
  return structuredClone(events[index]);
};
storage.getPushSubscriptions = async politicianId => subscriptions.filter(s => s.politicianId === politicianId);
storage.removePushSubscription = async (politicianId, endpoint) => {
  if (removeFailure) {
    const error = new Error("synthetischer Bereinigungsfehler");
    error.code = removeFailure;
    throw error;
  }
  const before = subscriptions.length;
  subscriptions = subscriptions.filter(s => !(s.politicianId === politicianId && s.endpoint === endpoint));
  return { removed: before - subscriptions.length };
};
let settings = { briefing: true, lage: true, radar: true, crisis: true, opportunity: true, statement: true };
accounts.getNotificationSettings = async () => settings;
globalThis.fetch = async (url) => {
  fetchCalls += 1;
  const status = fetchStatusByEndpoint.has(String(url)) ? fetchStatusByEndpoint.get(String(url)) : fetchStatus;
  return { ok: status >= 200 && status < 300, status, text: async () => "stub-fehler" };
};

function abo(politicianId, endpoint) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return { politicianId, endpoint, active: true, subscription: { endpoint,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") } } };
}

const push = require("../lib/helmut/push");

function zuruecksetzen() {
  events = []; subscriptions = []; fetchCalls = 0; fetchStatus = 201; eventNr = 0;
  completeFailure = null;
  reserveFailure = null;
  fetchStatusByEndpoint = new Map();
  removeFailure = null;
  settings = { briefing: true, lage: true, radar: true, crisis: true, opportunity: true, statement: true };
}

after(() => {
  Object.assign(storage, original.storage);
  Object.assign(accounts, original.accounts);
  globalThis.fetch = original.fetch;
  for (const [key, value] of Object.entries(original.env)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

test("Erfolgreicher Versand erzeugt genau eine Quittung und genau einen Netzaufruf", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-01";
  subscriptions.push(abo(politikerId, "https://push.example.org/sub-01"));
  const payload = { type: "reaction_recommended", title: "Synthetisch", body: "Synthetischer Text", url: "/" };
  const opts = { dedupeKey: "briefing-push:real-mandat-01:2026-12-30:reaction_recommended:abc" };
  const erste = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(erste.ok, true);
  A.equal(erste.event.delivered, 1);
  A.equal(erste.event.failed, 0);
  A.equal(fetchCalls, 1);
  const zweite = await push.sendPushToPolitician(politikerId, payload, opts);
  A.deepEqual([zweite.ok, zweite.skipped], [true, true]);
  A.equal(zweite.reason, "Push wurde bereits versendet.");
  A.equal(fetchCalls, 1, "Wiederholung darf nicht erneut senden");
  A.equal(events.length, 1);
});

test("Fehlgeschlagener Versand wird nicht als versendet quittiert und nicht doppelt gesendet", async () => {
  zuruecksetzen();
  fetchStatus = 500;
  const politikerId = "real-mandat-02";
  subscriptions.push(abo(politikerId, "https://push.example.org/sub-02"));
  const payload = { type: "daily_briefing_ready", title: "Synthetisch", body: "Synthetischer Text", url: "/" };
  const opts = { dedupeKey: "briefing-push:real-mandat-02:2026-12-30:daily_briefing_ready:abc" };
  const erste = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(erste.ok, false);
  A.equal(erste.event.delivered, 0);
  A.equal(erste.event.failed, 1);
  const zweite = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(zweite.ok, false, "ein Fehlversuch ist kein Erfolg");
  A.equal(zweite.skipped, true);
  A.match(zweite.reason, /bereits versucht.*nicht bestaetigt/);
  A.doesNotMatch(zweite.reason, /bereits versendet/);
  A.equal(fetchCalls, 1, "kein automatischer zweiter Versuch bei unklarem Ausgang");
  A.equal(events.length, 1);
});

test("Skip ohne Abo erzeugt keine doppelte Zeile und blockiert einen spaeteren echten Versand nicht", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-03";
  const payload = { type: "daily_briefing_ready", title: "Synthetisch", body: "Synthetischer Text", url: "/" };
  const opts = { dedupeKey: "briefing-push:real-mandat-03:2026-12-30:daily_briefing_ready:abc" };
  const leer1 = await push.sendPushToPolitician(politikerId, payload, opts);
  const leer2 = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(leer1.skipped, true);
  A.equal(leer2.skipped, true);
  A.equal(leer2.reason, "Keine Push-Abonnements vorhanden.");
  A.equal(events.length, 1, "wiederholter Skip ohne Versuch legt keine zweite Zeile an");
  A.equal(fetchCalls, 0);
  subscriptions.push(abo(politikerId, "https://push.example.org/sub-03"));
  const echt = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(echt.ok, true);
  A.equal(echt.event.delivered, 1);
  A.equal(fetchCalls, 1, "der erste echte Versuch wird nicht als Wiederholung verworfen");
  const danach = await push.sendPushToPolitician(politikerId, payload, opts);
  A.deepEqual([danach.ok, danach.skipped], [true, true]);
  A.equal(danach.reason, "Push wurde bereits versendet.");
  A.equal(fetchCalls, 1);
});

test("Briefing-Push respektiert deaktivierte Benachrichtigungen und sendet je Tag einmal", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-04";
  subscriptions.push(abo(politikerId, "https://push.example.org/sub-04"));
  const briefing = { available: true, items: [{ id: "vg-synthetisch", title: "Synthetischer Vorgang" }] };
  settings.briefing = false;
  const aus = await push.sendBriefingReadyPush(briefing, { id: politikerId });
  A.equal(aus.skipped, true);
  A.match(aus.reason, /deaktiviert/);
  A.equal(fetchCalls, 0);
  settings.briefing = true;
  const erste = await push.sendBriefingReadyPush(briefing, { id: politikerId });
  A.equal(erste.ok, true);
  A.equal(erste.event.delivered, 1);
  const zweite = await push.sendBriefingReadyPush(briefing, { id: politikerId });
  A.deepEqual([zweite.ok, zweite.skipped], [true, true]);
  A.equal(zweite.reason, "Push wurde bereits versendet.");
  A.equal(fetchCalls, 1);
});

test("Synthetische Kohorte und ungueltige Ziele bleiben vor jedem Netzaufruf gesperrt", async () => {
  zuruecksetzen();
  const gesperrt = await push.sendPushToPolitician("test-mdb-synthetisch",
    { type: "daily_briefing_ready", title: "Synthetisch", body: "Synthetischer Text" },
    { dedupeKey: "briefing-push:test-mdb-synthetisch:2026-12-30:daily_briefing_ready:abc" });
  A.deepEqual([gesperrt.ok, gesperrt.skipped, gesperrt.gesperrt], [false, true, true]);
  A.equal(gesperrt.reason, "synthetische-kohorte-gesperrt");
  A.equal(fetchCalls, 0);
  const politikerId = "real-mandat-05";
  subscriptions.push(abo(politikerId, "https://push.invalid/sub-05"));
  const zielGesperrt = await push.sendPushToPolitician(politikerId,
    { type: "daily_briefing_ready", title: "Synthetisch", body: "Synthetischer Text" }, {});
  A.equal(zielGesperrt.ok, false);
  A.equal(fetchCalls, 0, "reserviertes Push-Ziel erreicht kein Netz");
});

test("Transport angenommen, Abschlussquittung fehlgeschlagen: naechster Aufruf sendet nicht erneut", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-06";
  const payload = { type: "daily_briefing_ready", title: "Synthetisch", body: "Synthetischer Text", url: "/" };
  const opts = { dedupeKey: "briefing-push:real-mandat-06:2026-12-30:daily_briefing_ready:abc" };
  // Zuerst entsteht ein reiner Skip ohne Abo; danach wird ein Abo angelegt.
  const skip = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(skip.skipped, true);
  const skipId = skip.event.id;
  A.equal(events.length, 1);
  subscriptions.push(abo(politikerId, "https://push.example.org/sub-06"));
  completeFailure = "STORE_WRITE_CONFLICT";
  const versand = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(fetchCalls, 1, "genau ein Transportversuch");
  A.equal(versand.ok, false, "nicht persistierte Quittung ist kein gemeldeter Erfolg");
  A.equal(versand.reason, "push-quittung-nicht-persistiert");
  A.equal(versand.transportOk, true);
  A.equal(events.length, 1, "derselbe Beleg wird atomar vom Skip zum Versuch");
  A.equal(events[0].id, skipId);
  A.equal(events[0].skipped, false);
  A.equal(events[0].reserved, true);
  A.equal(events[0].delivered, 0);
  // Neustart-/Folgeaufruf mit demselben Schluessel: kein zweiter Netzaufruf.
  completeFailure = null;
  const danach = await push.sendPushToPolitician(politikerId, payload, opts);
  A.deepEqual([danach.ok, danach.skipped], [false, true]);
  A.match(danach.reason, /bereits versucht.*nicht bestaetigt/);
  A.doesNotMatch(danach.reason, /bereits versendet/);
  A.equal(fetchCalls, 1);
  A.equal(events.length, 1);
});

test("Speicherausfall bei der Reservierung verhindert den Netzaufruf", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-07";
  subscriptions.push(abo(politikerId, "https://push.example.org/sub-07"));
  reserveFailure = "STORE_WRITE_CONFLICT";
  const payload = { type: "daily_briefing_ready", title: "Synthetisch", body: "Synthetischer Text", url: "/" };
  const opts = { dedupeKey: "briefing-push:real-mandat-07:2026-12-30:daily_briefing_ready:abc" };
  const ergebnis = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(ergebnis.ok, false);
  A.equal(ergebnis.skipped, true);
  A.equal(ergebnis.reason, "push-versuch-nicht-reserviert");
  A.equal(ergebnis.grund, "STORE_WRITE_CONFLICT");
  A.equal(fetchCalls, 0, "ohne dauerhafte Reservierung kein Netzaufruf");
  A.equal(events.length, 0);
});

test("Bereinigungsfehler bei einem abgelaufenen Abo bricht die uebrigen Abos nicht ab", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-08";
  const abgelaufen = abo(politikerId, "https://push.example.org/sub-08-alt");
  const gueltig = abo(politikerId, "https://push.example.org/sub-08-neu");
  subscriptions.push(abgelaufen, gueltig);
  fetchStatusByEndpoint.set(abgelaufen.endpoint, 410);
  fetchStatusByEndpoint.set(gueltig.endpoint, 201);
  removeFailure = "STORE_WRITE_CONFLICT";
  const payload = { type: "daily_briefing_ready", title: "Synthetisch", body: "Synthetischer Text", url: "/" };
  const opts = { dedupeKey: "briefing-push:real-mandat-08:2026-12-30:daily_briefing_ready:abc" };
  const ergebnis = await push.sendPushToPolitician(politikerId, payload, opts);
  A.equal(fetchCalls, 2, "beide Abos werden abgefragt");
  A.equal(ergebnis.ok, true, "das gueltige zweite Abo wurde zugestellt");
  A.equal(ergebnis.results.length, 2);
  A.equal(ergebnis.results[0].status, 410);
  A.equal(ergebnis.results[0].cleanupError, "STORE_WRITE_CONFLICT");
  A.equal(ergebnis.results[1].status, 201);
  A.equal(ergebnis.event.reserved, false, "Reservierung wird trotz Bereinigungsfehler abgeschlossen");
  A.equal(ergebnis.event.delivered, 1);
  A.equal(ergebnis.event.failed, 1);
  A.equal(ergebnis.event.results[0].cleanupError, "STORE_WRITE_CONFLICT");
  const danach = await push.sendPushToPolitician(politikerId, payload, opts);
  A.deepEqual([danach.ok, danach.skipped], [true, true]);
  A.equal(danach.reason, "Push wurde bereits versendet.");
  A.equal(fetchCalls, 2, "kein neuer Netzaufruf nach abgeschlossenem Versuch");
});
