"use strict";
// Lokale Push-Abnahme mit synthetischem Mandat und Transport-/Browser-Double.
// Kein Netz, kein echter Push-Dienst, keine Produktion: fetch, Speicher,
// Notification, PushManager, ServiceWorker und Clients sind Attrappen.
const A = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test, after } = require("node:test");

const ROOT = path.join(__dirname, "..");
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
process.env.VAPID_SUBJECT = "mailto:push-abnahme@example.invalid";

let events = [], subscriptions = [], fetchCalls = [], fetchStatus = 201, eventNr = 0, completeFailure = null;
let settings = { briefing: true, lage: true, radar: true, crisis: true, opportunity: true, statement: true };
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
  const entry = { id: `push-event-abnahme-${++eventNr}`, createdAt: new Date().toISOString(), ...event };
  events.unshift(entry);
  return entry;
};
storage.recordPushSkipEvent = async event => {
  const vorhanden = event.dedupeKey ? autoritativer(event.politicianId, event.dedupeKey) : null;
  if (vorhanden) return { vorhanden: true, event: structuredClone(vorhanden) };
  const now = new Date().toISOString();
  const entry = { id: `push-event-abnahme-${++eventNr}`, createdAt: now, politicianId: event.politicianId,
    dedupeKey: event.dedupeKey || "", type: event.type || "push", title: event.title, body: event.body,
    delivered: 0, failed: 0, skipped: true,
    reason: event.reason || "Keine Push-Abonnements vorhanden.", results: [] };
  events.unshift(entry);
  return { vorhanden: false, event: structuredClone(entry) };
};
storage.reservePushEvent = async event => {
  const vorhanden = event.dedupeKey ? autoritativer(event.politicianId, event.dedupeKey) : null;
  if (vorhanden && (Number(vorhanden.delivered) > 0 || Number(vorhanden.failed) > 0 || vorhanden.skipped !== true))
    return { ok: false, event: structuredClone(vorhanden) };
  const id = vorhanden?.id || `push-event-abnahme-${++eventNr}`;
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
  const before = subscriptions.length;
  subscriptions = subscriptions.filter(s => !(s.politicianId === politicianId && s.endpoint === endpoint));
  return { removed: before - subscriptions.length };
};
accounts.getNotificationSettings = async () => settings;
globalThis.fetch = async (url, init = {}) => {
  fetchCalls.push({ url: String(url), init, body: init.body ? Buffer.from(init.body) : null });
  return { ok: fetchStatus >= 200 && fetchStatus < 300, status: fetchStatus,
    text: async () => "stub-antwort" };
};

function abo(politicianId, endpoint = "https://push.example.test/sub/" + politicianId) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const subscription = { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: auth.toString("base64url") } };
  return { privateKey: ecdh.getPrivateKey(), publicKey: ecdh.getPublicKey(), auth, subscription,
    entry: { politicianId, endpoint, active: true, subscription } };
}

function hkdfExtract(salt, ikm) {
  return crypto.createHmac("sha256", salt).update(ikm).digest();
}
function hkdfExpand(prk, info, length) {
  const blocks = [];
  let previous = Buffer.alloc(0);
  let counter = 1;
  while (Buffer.concat(blocks).length < length) {
    previous = crypto.createHmac("sha256", prk).update(previous).update(info)
      .update(Buffer.from([counter])).digest();
    blocks.push(previous);
    counter += 1;
  }
  return Buffer.concat(blocks).subarray(0, length);
}
function entschluesseln(body, sub) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const idlen = buf[20];
  const localPublic = buf.subarray(21, 21 + idlen);
  const rest = buf.subarray(21 + idlen);
  const tag = rest.subarray(rest.length - 16);
  const ciphertext = rest.subarray(0, rest.length - 16);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(sub.privateKey);
  const sharedSecret = ecdh.computeSecret(localPublic);
  const context = Buffer.concat([Buffer.from("WebPush: info\0"), sub.publicKey, localPublic]);
  const ikm = hkdfExpand(hkdfExtract(sub.auth, sharedSecret), context, 32);
  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdfExpand(prk, Buffer.from("Content-Encoding: nonce\0"), 12);
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString("utf8"));
}

function zuruecksetzen() {
  events = []; subscriptions = []; fetchCalls = []; fetchStatus = 201; eventNr = 0;
  completeFailure = null;
  settings = { briefing: true, lage: true, radar: true, crisis: true, opportunity: true, statement: true };
}

const push = require("../lib/helmut/push");

function dienstWerkzeug() {
  const listeners = {};
  const shown = [], navigated = [], opened = [];
  let clients = [], focused = 0, closed = 0;
  const cacheEntries = new Map();
  const cache = {
    async match(key) { return cacheEntries.get(String(key)); },
    async put(key, value) { cacheEntries.set(String(key), value); },
    async keys() { return []; },
    async delete(key) { cacheEntries.delete(String(key)); }
  };
  const self = {
    location: new URL("https://app.example.test/"),
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    registration: { showNotification: async (title, options) => { shown.push({ title, options }); } },
    clients: {
      matchAll: async () => [...clients],
      claim: async () => {},
      openWindow: async url => { opened.push(url); }
    },
    skipWaiting: async () => {},
    navigator: {}
  };
  const sandbox = { self, caches: { open: async () => cache, keys: async () => [] },
    URL, URLSearchParams, Response, console, setTimeout, clearTimeout, Promise };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"), sandbox);
  async function feuerPush(payload) {
    const waits = [];
    const event = { data: { json: () => payload }, waitUntil: promise => waits.push(promise) };
    for (const fn of listeners.push || []) fn(event);
    await Promise.all(waits);
  }
  async function klick(url) {
    const waits = [];
    const event = { notification: { data: { url }, close: () => { closed += 1; } },
      waitUntil: promise => waits.push(promise) };
    for (const fn of listeners.notificationclick || []) fn(event);
    await Promise.all(waits);
  }
  return { feuerPush, klick, shown, navigated, opened,
    setClients: list => { clients = list; },
    zaehler: () => ({ focused, closed }) };
}

test("Reguläres Briefing sendet einmal; Klick aus offenem Tab und Kaltstart öffnen das passende Briefing", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-01";
  const sub = abo(politikerId);
  subscriptions.push(sub.entry);
  const briefing = { available: true, items: [{ id: "vg-synthetisch", title: "Synthetischer Vorgang" }],
    personalizedRecommendations: [{ id: "vg-synthetisch", title: "Synthetischer Vorgang",
      relevance_score: 90, recommended_action: "Synthetische Linie prüfen" }] };
  const erste = await push.sendBriefingReadyPush(briefing, { id: politikerId });
  A.equal(erste.ok, true);
  A.equal(erste.event.delivered, 1);
  A.equal(fetchCalls.length, 1, "genau ein Transportaufruf");
  const anfrage = fetchCalls[0];
  A.equal(anfrage.url, sub.entry.endpoint);
  A.equal(anfrage.init.method, "POST");
  A.match(anfrage.init.headers.Authorization, /^vapid t=/);
  A.equal(anfrage.init.headers["Content-Encoding"], "aes128gcm");
  const payload = entschluesseln(anfrage.body, sub);
  A.equal(payload.type, "reaction_recommended");
  A.match(payload.title, /Reaktion empfohlen/);
  A.equal(payload.url, `/?politicianId=${politikerId}&view=helmut`);
  const ziel = new URL(payload.url, "https://app.example.test/");
  A.equal(ziel.pathname, "/");
  A.equal(ziel.searchParams.get("politicianId"), politikerId);
  A.equal(ziel.searchParams.get("view"), "helmut");

  const zweite = await push.sendBriefingReadyPush(briefing, { id: politikerId });
  A.deepEqual([zweite.ok, zweite.skipped], [true, true]);
  A.equal(zweite.reason, "Push wurde bereits versendet.");
  A.equal(fetchCalls.length, 1, "Dedupe verhindert den zweiten Versand");
  A.equal(events.length, 1);

  // Echter Service Worker (sw.js) im Browser-Double: Push anzeigen, Klick oeffnet
  // exakt das passende Mandatsbriefing; ohne offenes Fenster neues Fenster.
  const sw = dienstWerkzeug();
  await sw.feuerPush(payload);
  A.equal(sw.shown.length, 1);
  A.equal(sw.shown[0].title, payload.title);
  A.equal(sw.shown[0].options.body, payload.body);
  A.equal(sw.shown[0].options.tag, payload.tag);
  A.equal(sw.shown[0].options.data.url, payload.url);
  A.equal(sw.shown[0].options.data.type, payload.type);
  sw.setClients([{ focus: async () => {}, navigate: async url => { sw.navigated.push(url); } }]);
  await sw.klick(payload.url);
  A.deepEqual(sw.navigated, [ziel.href]);
  A.equal(sw.opened.length, 0);
  A.equal(sw.zaehler().closed, 1);
  sw.setClients([]);
  await sw.klick(payload.url);
  A.deepEqual(sw.opened, [ziel.href]);
});

test("Lage- und generische Push-Ziele behalten ihr bisheriges Verhalten", async () => {
  zuruecksetzen();
  const politikerId = "real-mandat-01";
  const sub = abo(politikerId);
  subscriptions.push(sub.entry);
  const lage = await push.sendLageChangePush({
    status: "changed", topChange: { title: "Synthetische Lageänderung", url: "https://example.test/lage/1" }
  }, { id: politikerId });
  A.equal(lage.ok, true);
  A.equal(fetchCalls.length, 1);
  const lagePayload = entschluesseln(fetchCalls[0].body, sub);
  A.equal(lagePayload.url, "/", "Lage-Push verspricht keine vom Client ignorierte Ansicht");
  A.equal(lagePayload.type, "reaction_recommended");

  const vorher = fetchCalls.length;
  const generisch = await push.sendPushToPolitician(politikerId,
    { type: "daily_briefing_ready", title: "Synthetischer Test-Push", body: "Text", url: "/" },
    { dedupeKey: "briefing-push:real-mandat-01:2026-12-30:daily_briefing_ready:generic" });
  A.equal(generisch.ok, true);
  A.equal(fetchCalls.length, vorher + 1);
  const generischPayload = entschluesseln(fetchCalls.at(-1).body, sub);
  A.equal(generischPayload.url, "/", "generisches Push-Ziel bleibt unveraendert");
});

test("Teilstand löst keinen Push aus; vollständiges Paket sendet auch bei Wiederholung nur einmal", async () => {
  zuruecksetzen();
  const S = require("../lib/helmut/storage");
  const F = require("../lib/helmut/cron-fairness");
  const B = require("../lib/helmut/briefing-speicher");
  const L = require("../lib/helmut/briefing-lauf");
  const E = require("../lib/helmut/lage-quellenbeleg");
  const Q = require("../lib/helmut/lage-textqualitaet");
  const T = require("../lib/helmut/tenant-context");
  const day = "2026-09-17", startMs = Date.parse(day + "T05:00:00Z");
  const serverPath = path.join(ROOT, "server.js"), source = fs.readFileSync(serverPath, "utf8");
  const start = source.indexOf('  if (url.pathname === "/api/cron/morning-briefing") {');
  const end = source.indexOf('  if (url.pathname === "/api/cron/pipeline") {', start);
  const ws = source.indexOf("async function runCronForTenants("), we = source.indexOf("\n}\n", ws) + 3;
  const ks = source.indexOf("function paketKandidateneingang(");
  const ke = source.indexOf("\nconst AUSSAGEN_DATEN", ks);
  A.ok(start > 0 && end > start && ws > 0 && ks > 0 && ke > ks);
  const script = new vm.Script(source.slice(ws, we) + source.slice(ks, ke)
    + "\n(async () => {\n" + source.slice(start, end) + "\n})()");
  const clone = value => structuredClone(value);
  const clean = value => JSON.parse(JSON.stringify(value));
  const primaryItem = { id: "vg-test", sourceIds: ["rd-fixture"], sourceUrl: "https://example.org/kita" };
  const briefing = { available: true, items: [{ title: "Kita Beratung" }],
    currentHelmutState: { profileId: "", status: "fresh", qualityStatus: "valid",
      items: [primaryItem], primaryVorgangId: primaryItem.id, primaryItem,
      tagesAnlass: { art: "neue-quelle", documentIds: ["rd-fixture"],
        text: "Synthetischer Tagesanlass nur für den Speichertest." } }, currentRadarState: {} };
  function lage(id) {
    const quellen = [{ vorgang_id: "vg-test", quellenbelege: [
      { quelle_id: "q-test", titel: "Das Kabinett beraet ueber Kita Standards.", auszug: "", url: "https://example.org/kita" },
      { quelle_id: "q-other", titel: "Ein Verband legt einen Vorschlag zur Lehrerausbildung vor.", auszug: "", url: "https://example.org/lehrer" }
    ] }];
    const paragraphs = quellen[0].quellenbelege.map(q => ({ text: q.titel, vorgang_ids: ["vg-test"] }));
    const review = { vergleiche: [{ erster_absatz: 0, zweiter_absatz: 1, eigenstaendige_sachverhalte: true,
      pruefbegruendung: "Kita Standards und Lehrerausbildung sind eigenstaendige Sachverhalte." }],
      pruefungen: paragraphs.map((_, absatz) => ({ absatz, quelle_id: quellen[0].quellenbelege[absatz].quelle_id,
        belegfeld: "titel", vollstaendig_belegt: true, themenrein: true, profilbezug: true,
        textart: "konkreter_sachverhalt", pruefbegruendung: "Konkrete Beratung mit Bezug zum Bildungsausschuss." })) };
    const checked = Q.pruefe(paragraphs, quellen, review);
    A.equal(checked.ok, true);
    return { id: `bf-${id}-lage-${day}`, user_id: id, slot: "lage", generated_at: day + "T06:00:00Z",
      payload: { ...checked, paragraphs: checked.paragraphs, qualitaet: checked.qualitaet, quellen,
        quellenVersion: E.VERSION, quellenHash: E.hashEingabe(quellen), koSetHash: "a".repeat(32) } };
  }
  function zustand() { return { rows: new Map(), fairness: {}, writes: [], telemetry: [], starts: [] }; }
  async function morgen(profile, options = {}) {
    const saved = options.saved || zustand();
    let now = options.nowMs || startMs;
    const st = {
      assertTenant: S.assertTenant,
      getBriefingFenstergrundlage: async (id, tag) => {
        const row = saved.rows.get(`bf-${id}-${B.SLOT}-${tag}`);
        return row ? { id: row.id, user_id: row.user_id, slot: row.slot, generated_at: row.generated_at,
          briefing: clone(row.payload.briefing), inhaltHash: row.payload.inhaltHash,
          profilHash: row.payload.profilHash, erzeugtAm: row.payload.erzeugtAm } : null;
      },
      listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (id, slot, tag) => clone(saved.rows.get(`bf-${id}-${slot}-${tag}`) || null),
      insertRenderedBriefingV3: async row => {
        if (saved.rows.has(row.id)) return { saved: false, reason: "existing-result" };
        saved.rows.set(row.id, clone(row)); saved.writes.push(row.slot); return { saved: true };
      },
      ergaenzeUnvollstaendigesBriefing: async (before, after) => {
        A.deepEqual(saved.rows.get(before.id), before);
        saved.rows.set(after.id, clone(after)); saved.writes.push(after.slot); return { saved: true };
      },
      saveRenderedBriefingV3: async row => { saved.writes.push(row.slot); saved.rows.set(row.id, clone(row)); return { saved: true }; }
    };
    class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
    const context = vm.createContext({ ...require("../lib/helmut/redact"),
      require: createRequire(serverPath), Date: Clock, console: { log() {}, warn() {}, error() {} },
      releaseWartung: require("../lib/helmut/release-wartung"),
      request: {}, response: {}, url: new URL("http://localhost/api/cron/morning-briefing"),
      authorizeCron: () => true, handleAsync: (_r, fn) => fn(), storageModul: st,
      koScanLimit: 500, listKnowledgeObjects: async () => A.fail("Kandidatenbau ist hier ersetzt"),
      briefingFrische: { ...require("../lib/helmut/briefing-frische"), vertragAktiv: () => true }, briefingLauf: L,
      quellenTagesbetrieb: require("../lib/helmut/quellen-tagesbetrieb"),
      withTimeout: p => p,
      sendBriefingReadyPush: (b, p) => push.sendBriefingReadyPush(b, p),
      istPushPersistenzfehler: push.istPushPersistenzfehler,
      tenantContext: { resolveCronTenants: () => T.resolveCronTenants({ listProfiles: async () => [profile] }) },
      activeProfile: async () => profile,
      validateProfile: p => ({ disabled: !T.isActiveMandate(p) }),
      buildV3Briefing: async p => { now += 1000; const b = clone(briefing); b.currentHelmutState.profileId = p.id; return b; },
      buildLageBriefing: async p => B.lageAusgabe(saved.rows.get(`bf-${p.id}-lage-${day}`)?.payload)
        || { available: false, paragraphs: [], vorgaenge: [] },
      cronFairness: { ...F, fairnessEnabled: () => true,
        runTenantsFairly: args => F.runTenantsFairly({ ...args, now: () => now }) },
      readCronFairnessState: async () => ({ ok: true, state: clone(saved.fairness) }),
      saveCronFairnessState: async patch => { saved.fairness = F.mergeState(saved.fairness, clean(patch), { nowMs: now });
        return { ok: true, state: clone(saved.fairness) }; },
      accounts: { recordSystemError: async () => {} }, helmutRunId: () => "morgen-push-abnahme",
      speicherSchutz: { VERTAGUNGSGRUND: "speicherdruck", pruefe: () => ({ erlaubt: true, vertagen: false, grund: "speicher-frei" }) },
      helmutExecLocation: () => "local",
      recordProcessRun: async entry => S.recordProcessRun(entry, { relationalAktiv: true,
        readAuth: async () => ({ processRuns: [] }), writeAuth: async () => {},
        insertRelational: async row => { saved.telemetry.push(clone(row)); } }),
      recordProcessRunStart: async entry => S.recordProcessRunStart(entry, { relationalAktiv: true,
        readAuth: async () => ({ processRuns: [] }), writeAuth: async () => {},
        insertRelational: async row => { saved.starts.push(clone(row)); } })
    });
    return { response: clean(await script.runInContext(context)), saved };
  }

  const voll = { id: "real-mandat-voll", committees: ["Bildung"] };
  const teil = { id: "real-mandat-teil", committees: ["Bildung"] };
  const aboVoll = abo(voll.id), aboTeil = abo(teil.id);
  subscriptions.push(aboVoll.entry, aboTeil.entry);
  const savedVoll = zustand();
  const lageVoll = lage(voll.id);
  savedVoll.rows.set(lageVoll.id, lageVoll);
  const rVoll = await morgen(voll, { saved: savedVoll });
  A.equal(rVoll.response.versorgung.vollstaendig, true);
  A.equal(rVoll.response.ok, true);
  A.equal(fetchCalls.length, 1, "vollständiges freigegebenes Briefing löst genau einen Push aus");
  A.equal(events.length, 1);
  A.equal(events[0].delivered, 1);
  A.equal(events[0].politicianId, voll.id);
  const payloadVoll = entschluesseln(fetchCalls[0].body, aboVoll);
  A.equal(new URL(payloadVoll.url, "https://app.example.test/").searchParams.get("politicianId"), voll.id);
  A.equal(new URL(payloadVoll.url, "https://app.example.test/").searchParams.get("view"), "helmut");

  // Wiederholung desselben Tages/Pakets: kein zweiter Push und kein zweiter Netzaufruf.
  const rWiederholung = await morgen(voll, { saved: savedVoll, nowMs: startMs + 3600000 });
  A.equal(rWiederholung.response.versorgung.versorgt, 1);
  A.equal(fetchCalls.length, 1, "Wiederholung sendet keinen zweiten Push");
  A.equal(events.length, 1);

  // Teilstand (Lage fehlt): Paket wird gespeichert, aber kein Push.
  const savedTeil = zustand();
  const vorherPush = fetchCalls.length, vorherEvents = events.length;
  const rTeil = await morgen(teil, { saved: savedTeil });
  A.equal(rTeil.response.versorgung.paketeGespeichert, 1);
  A.equal(rTeil.response.versorgung.vollstaendigePakete, 0);
  A.equal(rTeil.response.ok, false);
  A.equal(fetchCalls.length, vorherPush, "Teilstand löst keinen Push aus");
  A.equal(events.length, vorherEvents);
  A.equal(rTeil.response.results[0].pushSkipped, true);
  A.equal(rTeil.response.results[0].pushReason, "morgenpaket-unvollstaendig");
});

test("Lage-Cron bucht Push-Persistenzfehler als Fehlschlag und nennt den echten Grund", async () => {
  zuruecksetzen();
  const F = require("../lib/helmut/cron-fairness");
  const T = require("../lib/helmut/tenant-context");
  const serverPath = path.join(ROOT, "server.js"), source = fs.readFileSync(serverPath, "utf8");
  const start = source.indexOf('  if (url.pathname === "/api/cron/lage-check") {');
  const end = source.indexOf('  if (url.pathname === "/api/cron/lage-briefing") {', start);
  const ws = source.indexOf("async function runCronForTenants("), we = source.indexOf("\n}\n", ws) + 3;
  A.ok(start > 0 && end > start && ws > 0 && we > ws);
  const script = new vm.Script(source.slice(ws, we) + "\n(async () => {\n" + source.slice(start, end) + "\n})()");
  const clone = value => structuredClone(value);
  const clean = value => JSON.parse(JSON.stringify(value));
  const profile = { id: "real-mandat-lage", committees: ["Bildung"] };
  subscriptions.push(abo(profile.id).entry);
  completeFailure = "STORE_WRITE_CONFLICT";
  let now = Date.parse("2026-09-17T08:00:00Z");
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const saved = { fairness: {} };
  const context = vm.createContext({ ...require("../lib/helmut/redact"),
    require: createRequire(serverPath), Date: Clock, console: { log() {}, warn() {}, error() {} },
    releaseWartung: require("../lib/helmut/release-wartung"),
    request: {}, response: {}, url: new URL("http://localhost/api/cron/lage-check"),
    authorizeCron: () => true, handleAsync: (_r, fn) => fn(), withTimeout: p => p,
    helmutRunId: () => "lage-push-persistenz",
    istPushPersistenzfehler: push.istPushPersistenzfehler,
    tenantContext: { resolveCronTenants: () => T.resolveCronTenants({ listProfiles: async () => [profile] }) },
    activeProfile: async () => profile,
    validateProfile: p => ({ disabled: !T.isActiveMandate(p) }),
    runLageCheck: async () => ({ status: "changed", topChange: { title: "Synthetische Lage", url: "https://example.test/lage" } }),
    runGeteilteLageErfassung: async () => null,
    sendLageChangePush: (lageCheck, p) => push.sendLageChangePush(lageCheck, p),
    markiereAeusseresCronTimeout: async () => ({ ok: true }),
    cronFairness: { ...F, fairnessEnabled: () => true,
      runTenantsFairly: args => F.runTenantsFairly({ ...args, now: () => now }) },
    readCronFairnessState: async () => ({ ok: true, state: clone(saved.fairness) }),
    saveCronFairnessState: async patch => { saved.fairness = F.mergeState(saved.fairness, clean(patch), { nowMs: now });
      return { ok: true, state: clone(saved.fairness) }; },
    accounts: { recordSystemError: async () => {} },
    speicherSchutz: { VERTAGUNGSGRUND: "speicherdruck", pruefe: () => ({ erlaubt: true, vertagen: false, grund: "speicher-frei" }) },
    helmutExecLocation: () => "local"
  });
  const antwort = clean(await script.runInContext(context));
  completeFailure = null;
  A.equal(fetchCalls.length, 1, "genau ein Transportversuch");
  A.equal(antwort.results.length, 1);
  A.equal(antwort.results[0].ok, false);
  A.equal(antwort.results[0].bounded, true);
  A.equal(antwort.results[0].reason, "push-quittung-nicht-persistiert");
  A.notEqual(antwort.results[0].reason, "push-timeout");
  const eintrag = F.entryOf(saved.fairness, "lage-check", profile.id);
  A.equal(eintrag.status, F.STATUS_FEHLER, "Fairness bucht das Mandat als fehlgeschlagen");
  A.equal(eintrag.erfolge, 0);
  A.equal(eintrag.letzterErfolgAt, null);
  A.equal(eintrag.fehlerSerie, 1);
});

function ladeClientDouble() {
  let code = fs.readFileSync(path.join(ROOT, "client.js"), "utf8");
  code = code.replace(/^\s*loadBriefing\(\)[\s\S]*$/m, "");
  code += `\n;globalThis.__pushAbnahme = {
    setState: (s) => {
      currentUser = s.user || null;
      allowedProfiles = s.profiles || [];
      authState = s.user ? { authenticated: true, user: s.user, profiles: s.profiles,
        allowedPoliticians: s.allowed || [] } : null;
      profile = s.mandateId ? { id: s.mandateId, fullName: "Synthetisches Mandat" } : null;
      activePoliticianId = s.mandateId || "";
      privateAccess = Boolean(s.mandateId);
      privateAccessGeneration += 1;
      pushConfig = null;
      pushAutoSyncStarted = false;
    },
    setSearch: s => { window.location.search = s; },
    setHash: h => { window.location.hash = h; },
    search: () => window.location.search,
    hash: () => window.location.hash,
    historyState: () => window.history.state,
    restoreView: () => restorePersistedView(),
    view: () => currentView,
    resolveAllowed: q => resolveAllowedActiveId(new URLSearchParams(q)),
    ensurePush: opts => ensurePushSubscription(opts),
    supported: () => browserPushSupported(),
    permission: () => pushPermissionState(),
    config: () => pushConfig,
    sendTestPush: async () => {
      const toasts = [];
      const vorher = showToast;
      showToast = (message) => toasts.push(String(message));
      try {
        await sendTestPush();
        return { ok: true, toasts };
      } catch (error) {
        return { ok: false, toasts, error: error?.message || String(error) };
      } finally {
        showToast = vorher;
      }
    },
    boot: async (cfg) => {
      const result = { fetched: [], renders: [], login: 0, noMandate: 0 };
      fetchAuthState = async () => cfg.auth;
      renderLogin = () => { result.login += 1; };
      renderNoMandateState = () => { result.noMandate += 1; };
      fetchWithTimeout = async (url, options) => {
        result.fetched.push({ url: String(url), method: options?.method || "GET" });
        if (String(url).startsWith("/api/app/start"))
          return { ok: true, status: 200, json: async () => cfg.start };
        throw new Error("unerwarteter Abruf " + url);
      };
      render = () => { result.renders.push({ id: profile?.id || null, view: currentView }); };
      ensureViewData = async () => {};
      showToast = () => {};
      clearCachedStartPayload = () => {};
      await loadBriefing({ readOnly: true });
      result.state = { activePoliticianId, currentView, privateAccess, profileId: profile?.id || null };
      return result;
    }
  };`;
  const calls = [], storageMap = new Map();
  let notificationPermission = "granted", requestPermissionResult = "granted", permissionRequests = 0;
  let registerCalls = [], subscribeCalls = 0, subscriptionOptions = null;
  const subscriptionPayload = { endpoint: "https://push.example.test/sub/client-1",
    keys: { p256dh: "c3ludGhldGlzY2hlLXAyNTZkaA", auth: "c3ludGhldGlzY2hlLWF1dGg" } };
  const registration = {
    update: async () => {},
    active: { postMessage() {} },
    pushManager: {
      getSubscription: async () => null,
      subscribe: async options => {
        subscribeCalls += 1; subscriptionOptions = options;
        return subscriptionPayload;
      }
    }
  };
  const reply = (body, status = 200) => ({
    ok: status >= 200 && status < 300, status,
    json: async () => body, text: async () => JSON.stringify(body),
    clone: () => reply(body, status)
  });
  let testPushBody = { ok: true, event: { delivered: 1, createdAt: "2026-12-30T08:00:00Z" } };
  let testPushStatus = 200;
  const fetchStub = async (url, options = {}) => {
    const u = new URL(url, "https://app.example.test/");
    calls.push({ path: u.pathname, search: u.search, method: options.method || "GET",
      body: options.body ? JSON.parse(options.body) : null, headers: options.headers });
    if (u.pathname === "/api/push/public-key") return reply({ enabled: true,
      publicKey: Buffer.from([4, ...Array(64).fill(7)]).toString("base64url") });
    if (u.pathname === "/api/security/csrf") return reply({ token: "synthetischer-csrf" });
    if (u.pathname === "/api/push/subscribe") return reply({ id: "synthetisches-abo-1" });
    if (u.pathname === "/api/push/test") return reply(testPushBody, testPushStatus);
    return reply({ error: "unbekannte Route" }, 404);
  };
  const noop = () => {};
  const fakeNode = () => ({
    classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    style: {}, dataset: {}, addEventListener: noop, removeEventListener: noop,
    querySelector: () => null, querySelectorAll: () => [], appendChild: noop,
    setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
    focus: noop, blur: noop, click: noop, closest: () => null, contains: () => false,
    insertAdjacentHTML: noop, scrollIntoView: noop, getBoundingClientRect: () => ({ top: 0, left: 0 }),
    set innerHTML(_v) {}, get innerHTML() { return ""; }, textContent: "", value: "", offsetParent: null
  });
  const localStorage = {
    get length() { return storageMap.size; },
    key: index => [...storageMap.keys()][index] ?? null,
    getItem: key => storageMap.has(String(key)) ? storageMap.get(String(key)) : null,
    setItem: (key, value) => { storageMap.set(String(key), String(value)); },
    removeItem: key => { storageMap.delete(String(key)); },
    clear: () => storageMap.clear()
  };
  const Notification = {
    get permission() { return notificationPermission; },
    requestPermission: async () => { permissionRequests += 1; notificationPermission = requestPermissionResult; return notificationPermission; }
  };
  const navigator = {
    userAgent: "node-test", language: "de-DE", onLine: true, sendBeacon: noop,
    serviceWorker: {
      register: async path => { registerCalls.push(path); return registration; },
      ready: Promise.resolve(registration),
      addEventListener: noop
    }
  };
  const document = {
    querySelector: () => fakeNode(), querySelectorAll: () => [], getElementById: () => fakeNode(),
    createElement: () => fakeNode(), createDocumentFragment: () => fakeNode(),
    body: fakeNode(), documentElement: fakeNode(), addEventListener: noop, removeEventListener: noop,
    cookie: "", visibilityState: "visible", hidden: false, readyState: "complete"
  };
  const locationState = { search: "", href: "https://app.example.test/", pathname: "/", hash: "", origin: "https://app.example.test" };
  const historyState = {
    state: { synthetisch: "history-state" },
    replaceState(state, _title, nextUrl) {
      this.state = state;
      const resolved = new URL(nextUrl, "https://app.example.test/");
      locationState.pathname = resolved.pathname;
      locationState.search = resolved.search;
      locationState.hash = resolved.hash;
      locationState.href = resolved.href;
    }
  };
  const sandbox = {
    console, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, RegExp, Set, Map, Promise,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, URL, URLSearchParams,
    Headers: globalThis.Headers, AbortController: globalThis.AbortController,
    setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
    requestAnimationFrame: () => 0, cancelAnimationFrame: noop, queueMicrotask: f => Promise.resolve().then(f),
    document, navigator, Notification, PushManager: function PushManager() {},
    localStorage, sessionStorage: localStorage,
    location: locationState, history: historyState,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }),
    fetch: fetchStub, getComputedStyle: () => ({ getPropertyValue: () => "" }), performance: { now: () => 0 },
    atob: s => Buffer.from(s, "base64").toString("binary"),
    btoa: s => Buffer.from(s, "binary").toString("base64")
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
  sandbox.window.addEventListener = noop; sandbox.window.removeEventListener = noop; sandbox.window.scrollTo = noop;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "client.js" });
  A.ok(sandbox.__pushAbnahme, "Client-Test-Hook geladen");
  return { api: sandbox.__pushAbnahme, calls, storageMap,
    setTestPushResponse: (body, status = 200) => { testPushBody = body; testPushStatus = status; },
    setPermission: (permission, result = permission) => { notificationPermission = permission; requestPermissionResult = result; },
    zaehler: () => ({ registerCalls: [...registerCalls], subscribeCalls, subscriptionOptions,
      paymentRequests: permissionRequests, subscriptionPayload }) };
}

test("Browser-Double: Permission, Service Worker und Abo-Anmeldung am Mandat; kein Abo ohne Freigabe", async () => {
  const client = ladeClientDouble();
  const api = client.api;
  const mandateId = "real-mandat-client";
  api.setState({ user: { id: "u-client", role: "referent", politicianId: mandateId },
    profiles: [{ id: mandateId, name: "Synthetisches Mandat" }], allowed: [mandateId], mandateId });
  api.setSearch(`?politicianId=${mandateId}&view=helmut`);
  A.equal(api.supported(), true);
  const ergebnis = await api.ensurePush({ prompt: true });
  A.ok(ergebnis === "synthetisches-abo-1" || ergebnis?.id === "synthetisches-abo-1");
  const z = client.zaehler();
  A.ok(z.registerCalls.length >= 1 && z.registerCalls.every(p => p === "/sw.js"));
  A.equal(z.subscribeCalls, 1);
  A.equal(z.subscriptionOptions.userVisibleOnly, true);
  A.equal(Buffer.from(z.subscriptionOptions.applicationServerKey).toString("base64url"),
    Buffer.from([4, ...Array(64).fill(7)]).toString("base64url"));
  const aboAufruf = client.calls.find(c => c.path === "/api/push/subscribe");
  A.ok(aboAufruf, "POST /api/push/subscribe fehlt");
  A.equal(aboAufruf.method, "POST");
  A.equal(new URLSearchParams(aboAufruf.search).get("politicianId"), mandateId);
  A.equal(aboAufruf.headers.get("X-CSRF-Token"), "synthetischer-csrf");
  A.equal(aboAufruf.body.subscription.endpoint, z.subscriptionPayload.endpoint);
  A.equal(client.storageMap.get(`helmut:pushEnabled:${mandateId}:live`), "1");

  // Verweigerte Berechtigung: keine Registrierung, kein Abo, kein Serveraufruf.
  const verweigert = ladeClientDouble();
  verweigert.api.setState({ user: { id: "u-client", role: "referent", politicianId: mandateId },
    profiles: [{ id: mandateId, name: "Synthetisches Mandat" }], allowed: [mandateId], mandateId });
  verweigert.setPermission("default", "denied");
  await A.rejects(() => verweigert.api.ensurePush({ prompt: true }), /Benachrichtigungen nicht aktiviert/);
  A.equal(verweigert.zaehler().subscribeCalls, 0);
  A.equal(verweigert.calls.some(c => c.path === "/api/push/subscribe"), false);
  const blockiert = ladeClientDouble();
  blockiert.api.setState({ user: { id: "u-client", role: "referent", politicianId: mandateId },
    profiles: [{ id: mandateId, name: "Synthetisches Mandat" }], allowed: [mandateId], mandateId });
  blockiert.setPermission("denied", "denied");
  A.equal(blockiert.api.permission(), "denied");
  await A.rejects(() => blockiert.api.ensurePush({ prompt: true }), /Benachrichtigungen nicht aktiviert/);
  A.equal(blockiert.zaehler().subscribeCalls, 0);
});

test("Klickziel bindet Mandat und Ansicht: nur freigegebenes Mandat, Briefing-Tab sicher", () => {
  const client = ladeClientDouble();
  const api = client.api;
  api.setState({ user: { id: "u-referent", role: "referent" },
    profiles: [{ id: "mandat-a", name: "A" }, { id: "mandat-b", name: "B" }],
    allowed: ["mandat-a", "mandat-b"], mandateId: "mandat-a" });
  A.equal(api.resolveAllowed("politicianId=mandat-b&view=helmut"), "mandat-b");
  A.equal(api.resolveAllowed("politicianId=fremd&view=helmut"), "mandat-a");
  api.setState({ user: { id: "u-abg", role: "abgeordneter", politicianId: "mandat-a" },
    profiles: [{ id: "mandat-a", name: "A" }], allowed: ["mandat-a"], mandateId: "mandat-a" });
  A.equal(api.resolveAllowed("politicianId=mandat-b"), "mandat-a");

  api.setState({ user: { id: "u-referent", role: "referent" },
    profiles: [{ id: "mandat-a", name: "A" }, { id: "mandat-b", name: "B" }],
    allowed: ["mandat-a", "mandat-b"], mandateId: "mandat-a" });
  client.storageMap.set("helmut:view", "radar");
  api.setSearch("?politicianId=mandat-b&view=helmut");
  api.setState({ user: { id: "u-referent", role: "referent" },
    profiles: [{ id: "mandat-a", name: "A" }, { id: "mandat-b", name: "B" }],
    allowed: ["mandat-a", "mandat-b"], mandateId: "mandat-b" });
  client.storageMap.set("helmut:view", "radar");
  api.restoreView();
  A.equal(api.view(), "helmut");
  A.equal(client.storageMap.get("helmut:view"), "helmut");

  // Nicht erlaubte Ansichten und fremde Rollen bleiben ausgeschlossen.
  api.setSearch("?politicianId=mandat-b&view=admin");
  client.storageMap.set("helmut:view", "radar");
  api.restoreView();
  A.equal(api.view(), "radar");
  api.setSearch("?politicianId=mandat-b&view=radar");
  client.storageMap.set("helmut:view", "office");
  api.restoreView();
  A.equal(api.view(), "office", "keine allgemeine View-Freischaltung ueber ?view=");
});

test("Push-Link: Kaltstart ohne Sitzung oeffnet keinen Zugriff; fremdes Mandat bleibt gesperrt", async () => {
  const ohneSitzung = ladeClientDouble();
  ohneSitzung.api.setSearch("?politicianId=mandat-b&view=helmut");
  const anonym = await ohneSitzung.api.boot({ auth: { authenticated: false }, start: null });
  A.equal(anonym.login, 1, "Loginansicht statt Briefing");
  A.equal(anonym.fetched.some(f => f.url.includes("/api/app/start")), false);
  A.equal(anonym.state.privateAccess, false);
  A.equal(anonym.state.profileId, null);
  A.equal(anonym.renders.length, 0, "kein Briefing gerendert");

  const fremd = ladeClientDouble();
  fremd.api.setSearch("?politicianId=mandat-b&view=helmut");
  const startA = { profile: { id: "mandat-a", fullName: "Mandat A" },
    briefing: { items: [], currentHelmutState: {} }, tasks: [], notes: [] };
  const antwort = await fremd.api.boot({
    auth: { authenticated: true, user: { id: "u-referent", role: "referent" },
      profiles: [{ id: "mandat-a", name: "Mandat A" }], allowedPoliticians: ["mandat-a"] },
    start: startA
  });
  const startAufruf = antwort.fetched.find(f => f.url.startsWith("/api/app/start"));
  A.ok(startAufruf, "Startabruf fehlt");
  const scope = new URL(startAufruf.url, "https://app.example.test").searchParams;
  A.equal(scope.get("politicianId"), "mandat-a", "fremdes Mandat wird nicht angefragt");
  A.equal(scope.get("politicianId") === "mandat-b", false);
  A.equal(antwort.state.profileId, "mandat-a");
  A.equal(antwort.state.privateAccess, true);
  A.equal(antwort.state.currentView, "helmut", "Deep-Link oeffnet den Briefing-Tab");
  A.equal(antwort.renders.at(-1).id, "mandat-a");
  A.equal(antwort.renders.at(-1).view, "helmut");
});

test("Test-Push meldet nur bei result.ok===true Erfolg; Persistenzfehler liefert keinen HTTP-200-Erfolg", async () => {
  const source = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  const start = source.indexOf('  if (url.pathname === "/api/push/test" && request.method === "POST") {');
  const end = source.indexOf('  if (url.pathname === "/api/user/notification-settings"', start);
  A.ok(start > 0 && end > start, "Push-Test-Route gefunden");
  const route = source.slice(start, end);
  async function callRoute(ergebnis) {
    const antwort = { status: null, body: null };
    const response = { headersSent: false,
      writeHead(status) { antwort.status = status; this.headersSent = true; },
      end(text) { antwort.body = JSON.parse(text); } };
    const sandbox = {
      URL, url: new URL("http://localhost/api/push/test"), request: { method: "POST" },
      response, previewMode: false, sendPreviewReadOnly: () => { throw new Error("preview"); },
      politicianId: "real-mandat-test", sendPushToPolitician: async () => ergebnis,
      handleAsync: (res, handler) => Promise.resolve().then(handler).then(payload => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      }).catch(error => {
        res.writeHead(Number(error?.statusCode) || 500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: error?.message || "fehler" }));
      }),
      console, Error, Promise
    };
    await vm.runInNewContext(`(async () => {\n${route}\n})()`, sandbox);
    return antwort;
  }
  const erfolg = await callRoute({ ok: true, event: { delivered: 1 } });
  A.equal(erfolg.status, 200);
  A.equal(erfolg.body.ok, true);
  const persistenz = await callRoute({ ok: false, skipped: false, reason: "push-quittung-nicht-persistiert" });
  A.equal(persistenz.status, 502, "kein HTTP-200-Erfolg bei fehlender Quittung");
  A.notEqual(persistenz.body.ok, true);
  const skip = await callRoute({ ok: false, skipped: true, reason: "Keine Push-Abonnements vorhanden." });
  A.equal(skip.status, 200);
  A.equal(skip.body.skipped, true);
});

test("Push-Klickziel wird nach Einstieg aus der URL entfernt; Ansichtswechsel und Foreground-Refresh springen nicht zurueck", async () => {
  const client = ladeClientDouble();
  const api = client.api;
  const mandateId = "mandat-b";
  const cfg = {
    auth: { authenticated: true, user: { id: "u-referent", role: "referent" },
      profiles: [{ id: "mandat-a", name: "A" }, { id: "mandat-b", name: "B" }],
      allowedPoliticians: ["mandat-a", "mandat-b"] },
    start: { profile: { id: mandateId, fullName: "Mandat B" },
      briefing: { items: [], currentHelmutState: {} }, tasks: [], notes: [] }
  };
  api.setState({ user: cfg.auth.user, profiles: cfg.auth.profiles,
    allowed: ["mandat-a", "mandat-b"], mandateId });
  api.setSearch("?politicianId=mandat-b&view=helmut&foo=bar");
  api.setHash("#briefing");
  client.storageMap.set("helmut:view", "radar");
  const erste = await api.boot(cfg);
  A.equal(erste.state.currentView, "helmut", "Push-Link oeffnet das Briefing");
  const ersteQuery = new URLSearchParams(api.search());
  A.equal(ersteQuery.get("politicianId"), "mandat-b", "Mandat bleibt in der URL");
  A.equal(ersteQuery.get("foo"), "bar", "uebrige Abfrage bleibt");
  A.equal(ersteQuery.get("view"), null, "Push-Parameter wurde aus der URL entfernt");
  A.equal(api.hash(), "#briefing", "Fragment bleibt erhalten");
  A.equal(api.historyState().synthetisch, "history-state", "history.state bleibt erhalten");

  // Nutzer wechselt die Ansicht; ein spaeterer Foreground-Refresh ruft
  // loadBriefing() und restorePersistedView() erneut auf.
  client.storageMap.set("helmut:view", "office");
  const zweite = await api.boot(cfg);
  A.equal(zweite.state.currentView, "office", "gewaehlte Ansicht bleibt beim Refresh");
  A.equal(client.storageMap.get("helmut:view"), "office");
  A.equal(new URLSearchParams(api.search()).get("politicianId"), "mandat-b");
  A.equal(api.historyState().synthetisch, "history-state");
});

test("Test-Push zeigt ok:false mit und ohne skipped ehrlich als Fehler, Erfolg nur bei result.ok===true", async () => {
  const client = ladeClientDouble();
  const api = client.api;
  const mandateId = "mandat-push-test";
  api.setState({ user: { id: "u-client", role: "referent", politicianId: mandateId },
    profiles: [{ id: mandateId, name: "Synthetisches Mandat" }], allowed: [mandateId], mandateId });

  client.setTestPushResponse({ ok: false, skipped: false, reason: "push-quittung-nicht-persistiert" }, 200);
  const persistenz = await api.sendTestPush();
  A.equal(persistenz.ok, false, "ok:false ohne skipped ist kein Erfolg");
  A.equal(persistenz.toasts.includes("Test-Push gesendet"), false);
  A.match(persistenz.error, /push-quittung-nicht-persistiert/);

  client.setTestPushResponse({ ok: false, skipped: true, reason: "push-versuch-nicht-reserviert" }, 200);
  const skipFehler = await api.sendTestPush();
  A.equal(skipFehler.ok, false, "ok:false mit skipped:true ist ebenfalls kein Erfolg");
  A.equal(skipFehler.toasts.includes("Test-Push gesendet"), false);
  A.match(skipFehler.error, /push-versuch-nicht-reserviert/);

  client.setTestPushResponse({ ok: true, event: { delivered: 1, createdAt: "2026-12-30T08:00:00Z" } }, 200);
  const erfolg = await api.sendTestPush();
  A.equal(erfolg.ok, true, "nur result.ok===true meldet Erfolg");
  A.equal(erfolg.toasts.includes("Test-Push gesendet"), true);
});

after(() => {
  Object.assign(storage, original.storage);
  Object.assign(accounts, original.accounts);
  globalThis.fetch = original.fetch;
  for (const [key, value] of Object.entries(original.env)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
