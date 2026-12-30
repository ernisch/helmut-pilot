"use strict";
// Der App-Start notiert „zuletzt aktiv“, ohne dafür den ganzen Kontenspeicher zu lesen und ohne den
// Startabfragen einen der zwei Datenbankplätze wegzunehmen. Rein offline, echter Kontenspeicher-CAS.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
Object.assign(process.env, { HELMUT_STORAGE_BACKEND: "supabase", SUPABASE_URL: "https://synthetisch.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "synthetisch", HELMUT_AUTH_PATCH_V1: "on" });
const REVISION = "11111111-1111-4111-8111-111111111111", MINUTE = 60000, vor = min => new Date(Date.now() - min * MINUTE).toISOString();
let konten, lesungen, schreibungen, konflikte;
const antwort = (status, body) => ({ ok: status < 400, status, statusText: "", headers: { get: () => null }, text: async () => JSON.stringify(body) });
global.fetch = async (url, options = {}) => {
  const u = new URL(url), select = u.searchParams.get("select");
  if ((options.method || "GET") === "GET") {
    lesungen.push(select);
    if (select === "data") return antwort(200, [{ data: { ...konten, _authStoreRevision: REVISION } }]);
    const zeile = { id: u.searchParams.get("id").slice(3) };
    for (const teil of select.split(",").filter(t => t !== "id")) {
      const name = teil.split(":")[0];
      zeile[name] = name === "authRevision" ? REVISION : structuredClone(konten[name] ?? null);
    }
    return antwort(200, [zeile]);
  }
  schreibungen.push(JSON.parse(options.body));
  return konflikte-- > 0 ? antwort(200, []) : antwort(200, [{ id: JSON.parse(options.body).p_id }]);
};
const accounts = require("../lib/helmut/accounts");
const lauf = async (user, konfliktzahl = 0) => {
  konten = { users: [user, { id: "anderes-konto", lastSeenAt: vor(1), openCount: 9 }], sessions: [], llmUsage: [{ id: "u" }] };
  lesungen = []; schreibungen = []; konflikte = konfliktzahl;
  await accounts.recordUserActivity("konto");
};
let ok = 0;
async function test(name, fn) { await fn(); ok++; console.log("PASS " + name); }

(async () => {
  await test("Innerhalb von fünf Minuten: ein kleiner Lesevorgang, kein Schreiben", async () => {
    await lauf({ id: "konto", lastSeenAt: vor(2), openCount: 3 });
    assert.equal(lesungen.length, 1); assert(!lesungen.includes("data"), "kein voller Kontenspeicher"); assert.equal(schreibungen.length, 0);
  });
  await test("Nach einer Pause wird nur das Nutzerfeld geändert, nie der ganze Speicher gelesen", async () => {
    await lauf({ id: "konto", lastSeenAt: vor(60), openCount: 3 });
    assert(!lesungen.includes("data"), "kein voller Kontenspeicher: " + lesungen.join(" | ")); assert.equal(schreibungen.length, 1);
    const text = JSON.stringify(schreibungen[0]);
    assert.match(text, /"openCount":4/); assert.match(text, /"openCount":9/); assert(!text.includes("llmUsage"));
  });
  await test("Zwischen 5 und 20 Minuten zählt keine neue Öffnung", async () => {
    await lauf({ id: "konto", lastSeenAt: vor(10), openCount: 3 });
    assert.equal(schreibungen.length, 1); assert.match(JSON.stringify(schreibungen[0]), /"openCount":3/);
  });
  await test("Unbekanntes Konto schreibt nichts", async () => {
    await lauf({ id: "fremd" }); assert.equal(schreibungen.length, 0);
  });
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const von = server.indexOf('  if (url.pathname === "/api/app/start") {'), bis = server.indexOf('\n  if (url.pathname === "/api/profile/current")', von);
  assert(von > 0 && bis > von);
  await test("Die Notiz beginnt erst nach den Startabfragen, auch wenn der Start scheitert", async () => {
    for (const scheitert of [false, true]) {
      const ablauf = [];
      const start = vm.runInNewContext(`(() => {${server.slice(von, bis)}})`, {
        url: new URL("http://localhost/api/app/start"), accountAuth: true, authUser: { id: "konto" }, politicianId: "synthetisch", previewMode: false,
        releaseWartung: { verfolge: p => p }, accounts: { recordUserActivity: async id => { ablauf.push("notiz " + id); } },
        response: { setHeader() {} }, handleAsync: (_r, fn) => fn(), activeProfile: async id => ({ id }),
        dbZaehler: { neu: () => ({}), mitZaehler: (_z, fn) => fn(), serverTiming: () => [] },
        latestBriefingPayload: async () => { await new Promise(setImmediate); ablauf.push("briefing"); if (scheitert) throw Error("offline"); return {}; },
        getTasks: async () => [], getUserNotes: async () => [], validateProfile: () => ({}), isAiEnabled: () => false, activeModelName: () => "", ASSET_VERSION: "t"
      });
      const ergebnis = await start().then(() => "ok", () => "fehler");
      assert.equal(ergebnis, scheitert ? "fehler" : "ok"); assert.deepEqual(ablauf, ["briefing", "notiz konto"]);
    }
  });
  await test("Die Sperrprüfung liest Gruppen zu zweit, vollständig und mit unverändertem Abbruch", async () => {
    const storage = require("../lib/helmut/storage");
    const kos = Array.from({ length: 120 }, (_, i) => ({ id: "ko-" + i }));
    let offen = 0, hoechstens = 0;
    const request = fehlerBei => async endpoint => {
      hoechstens = Math.max(hoechstens, ++offen); await new Promise(setImmediate); offen--;
      if (endpoint.includes(`"${fehlerBei}"`) || endpoint.includes(encodeURIComponent(`"${fehlerBei}"`))) throw Error("Zeitgrenze");
      if (!endpoint.endsWith("offset=0")) return [];
      return [...decodeURIComponent(endpoint).matchAll(/"(ko-\d+)"/g)].map(([, id]) => ({ knowledge_object_id: id, raw_document_id: "rd-" + id,
        raw_documents: { id: "rd-" + id, url: "https://example.invalid/" + id, canonical_url: null } }));
    };
    const docs = await storage.getPublicationSourceIdentities(kos, { request: request("keins") });
    assert.equal(Object.keys(docs).length, 120); assert(kos.every(k => docs[k.id].length === 1)); assert.equal(hoechstens, 2);
    await assert.rejects(storage.getPublicationSourceIdentities(kos, { request: request("ko-110") }), /source-read-unavailable/);
  });
  console.log(`${ok}/6 Fälle zur Kontenlast beim App-Start bestanden; offline.`);
})().catch(error => { console.error(error); process.exit(1); });
