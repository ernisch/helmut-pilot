"use strict";

const assert = require("node:assert/strict");
const B = require("../lib/helmut/betriebskosten-budget");
const A = require("../lib/helmut/betriebskosten-abgleich");

const CONTRACT = { version: 1, profileId: "pilot-offline", startsAt: "2026-11-05T00:00:00.000Z",
  dailyLimitUsd: 1, totalLimitUsd: 30,
  route: { provider: "azure", responsesUrl: "https://offline.openai.azure.com/openai/v1/responses", model: "gpt-5-mini" } };
const ARGS = { model: CONTRACT.route.model, maxOutputTokens: 3000, actualRequestHash: "a".repeat(64),
  runtimeRouteSnapshot: { ...CONTRACT.route, authMode: "api-key" },
  meta: { callType: "understanding", pipelineStep: "understanding", politicianId: null,
    runId: "cron-offline", betriebskostenProfileId: CONTRACT.profileId } };

function fixture(nowIso = "2026-11-05T12:00:00.000Z") {
  let now = new Date(nowIso);
  const auth = { users: [], llmUsage: [] };
  let queue = Promise.resolve();
  const storage = {
    listFullProfiles: async () => [{ id: CONTRACT.profileId }],
    mutateAuthStore(change) {
      const p = queue.then(async () => {
        const copy = structuredClone(auth);
        const result = await change(copy);
        Object.keys(auth).forEach(k => delete auth[k]);
        Object.assign(auth, copy);
        return result;
      });
      queue = p.catch(() => {});
      return p;
    }
  };
  const deps = { storage, env: { [B.ENV]: JSON.stringify(CONTRACT) },
    now: () => new Date(+now) };
  return { auth, storage, deps, advance: ms => { now = new Date(+now + ms); },
    read: () => structuredClone(auth) };
}

let count = 0;
async function test(name, fn) { await fn(); count += 1; console.log(`PASS ${name}`); }

(async () => {
  await test("eindeutiger Beleg rechnet ab und gibt die Reserve frei", async () => {
    const f = fixture();
    const ticket = await B.reserviere(ARGS, f.deps);
    assert.equal(f.read()[B.KEY].calls[ticket.id].status, "reserviert");
    const beleg = { id: "usage-1", createdAt: new Date(+new Date("2026-11-05T12:00:01.000Z")).toISOString(),
      model: ticket.model, runId: ticket.runId, callType: ticket.callType, politicianId: ticket.politicianId,
      promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(beleg); });

    const jetzt = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const { aktionen } = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs: jetzt });
    assert.equal(aktionen.length, 1);
    assert.equal(aktionen[0].art, "abrechnen");

    const ergebnis = await A.wendeAn(f.storage, aktionen);
    assert.equal(ergebnis.abgerechnet, 1);
    const call = f.read()[B.KEY].calls[ticket.id];
    assert.equal(call.status, "abgerechnet");
    assert.equal(call.cost, 130); // 100/2 + 20*4 Mikro-USD
    assert.equal(call.usageReceiptId, "usage-1");
    assert.doesNotThrow(() => B.pruefeBuch(f.read()[B.KEY], f.read()[B.KEY].contract));
  });

  await test("Abgleich ist idempotent", async () => {
    const f = fixture();
    const ticket = await B.reserviere(ARGS, f.deps);
    const beleg = { id: "usage-1", createdAt: "2026-11-05T12:00:01.000Z", model: ticket.model,
      runId: ticket.runId, callType: ticket.callType, politicianId: ticket.politicianId,
      promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(beleg); });
    const jetzt = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const erste = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs: jetzt }).aktionen;
    await A.wendeAn(f.storage, erste);
    const zweite = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs: jetzt }).aktionen;
    assert.equal(zweite.length, 0);
    const erneut = await A.wendeAn(f.storage, erste);
    assert.deepEqual(erneut, { abgerechnet: 0, ungeklaert: 0 });
  });

  await test("mehrdeutiger Beleg wird ehrlich ungeklaert statt geraten", async () => {
    const f = fixture();
    const ticket = await B.reserviere(ARGS, f.deps);
    const basis = { model: ticket.model, runId: ticket.runId, callType: ticket.callType,
      politicianId: ticket.politicianId, promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => {
      a.llmUsage.push({ ...basis, id: "usage-a", createdAt: "2026-11-05T12:00:01.000Z" });
      a.llmUsage.push({ ...basis, id: "usage-b", createdAt: "2026-11-05T12:00:02.000Z" });
    });
    const jetzt = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const { aktionen } = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs: jetzt });
    assert.equal(aktionen[0].art, "ungeklaert");
    const ergebnis = await A.wendeAn(f.storage, aktionen);
    assert.equal(ergebnis.ungeklaert, 1);
    assert.equal(f.read()[B.KEY].calls[ticket.id].status, "ungeklaert");
    assert.doesNotThrow(() => B.pruefeBuch(f.read()[B.KEY], f.read()[B.KEY].contract));
  });

  await test("Ein Nutzungsbeleg zu zwei offenen Altbuchungen gibt keine Reserve frei", async () => {
    const f = fixture();
    const first = await B.reserviere(ARGS, f.deps);
    const second = await B.reserviere(ARGS, f.deps);
    const beleg = { id: "usage-1", createdAt: "2026-11-05T12:00:01.000Z", model: first.model,
      runId: first.runId, callType: first.callType, politicianId: first.politicianId,
      promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(beleg); });
    const jetztMs = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const { aktionen } = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs });
    assert.deepEqual(aktionen.map(a => a.art), ["ungeklaert", "ungeklaert"]);
    assert.equal((await A.wendeAn(f.storage, [{ art: "abrechnen", callId: first.id, beleg }])).abgerechnet, 0);
    await A.wendeAn(f.storage, aktionen);
    assert.equal(f.read()[B.KEY].bound, first.reserved + second.reserved);
  });

  await test("Neue Reserve gleicht nur den eigenen archivierten Nutzungsbeleg ab", async () => {
    const f = fixture();
    const alt = await B.reserviere(ARGS, f.deps);
    f.deps.simuliereAnfragereserve = true;
    const requestBody = JSON.stringify({ model: ARGS.model, input: "offline", max_output_tokens: 3000 });
    const ticket = await B.reserviere({ ...ARGS, requestBody,
      actualRequestHash: require("../lib/helmut/synthetik-500-kosten-admission").requestHash(requestBody) }, f.deps);
    const diag = { id: B.nutzungsId(ticket), createdAt: "2026-11-05T12:00:01.000Z", model: ticket.model,
      runId: ticket.runId, callType: ticket.callType, politicianId: ticket.politicianId,
      promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(diag); });
    const jetztMs = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const { aktionen } = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs });
    await A.wendeAn(f.storage, aktionen);
    const book = f.read()[B.KEY];
    assert.equal(book.calls[alt.id].status, "ungeklaert");
    assert.equal(book.calls[ticket.id].status, "abgerechnet");
    assert.equal(book.bound, alt.reserved + 130);
  });

  await test("Doppelte Nutzungs-ID bleibt auch bei abweichender zweiter Laufkennung gebunden", async () => {
    const f = fixture();
    const ticket = await B.reserviere(ARGS, f.deps);
    const beleg = { id: "usage-1", createdAt: "2026-11-05T12:00:01.000Z", model: ticket.model,
      runId: ticket.runId, callType: ticket.callType, politicianId: ticket.politicianId,
      promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(beleg, { ...beleg, runId: "anderer-lauf" }); });
    const jetztMs = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const { aktionen } = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs });
    assert.equal(aktionen[0].art, "ungeklaert");
    assert.equal((await A.wendeAn(f.storage, [{ art: "abrechnen", callId: ticket.id, beleg }])).abgerechnet, 0);
    await A.wendeAn(f.storage, aktionen);
    assert.equal(f.read()[B.KEY].bound, ticket.reserved);
    assert.equal(f.read()[B.KEY].calls[ticket.id].status, "ungeklaert");
  });

  await test("Eine doppelte ID verschwindet nicht aus der fachlichen Konkurrenzprüfung", async () => {
    const f = fixture();
    const ticket = await B.reserviere(ARGS, f.deps);
    const beleg = { id: "usage-eindeutig", createdAt: "2026-11-05T12:00:01.000Z", model: ticket.model,
      runId: ticket.runId, callType: ticket.callType, politicianId: ticket.politicianId,
      promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(beleg); });
    const jetztMs = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const vorher = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs });
    assert.equal(vorher.aktionen[0].art, "abrechnen");
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(
      { ...beleg, id: "usage-doppelt" }, { ...beleg, id: "usage-doppelt", runId: "anderer-lauf" }
    ); });
    assert.equal((await A.wendeAn(f.storage, vorher.aktionen)).abgerechnet, 0,
      "Die atomare Schreibprüfung sieht auch den seit der Planung eingegangenen Konflikt");
    const nachher = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs });
    assert.equal(nachher.aktionen[0].art, "ungeklaert");
    await A.wendeAn(f.storage, nachher.aktionen);
    assert.equal(f.read()[B.KEY].bound, ticket.reserved);
    assert.equal(f.read()[B.KEY].calls[ticket.id].status, "ungeklaert");
  });

  await test("Bestätigte Überschreitung friert das Buch auch bei nachträglichem Abgleich ein", async () => {
    const f = fixture();
    f.deps.simuliereAnfragereserve = true;
    const requestBody = JSON.stringify({ model: ARGS.model, input: "offline", max_output_tokens: 3000 });
    const ticket = await B.reserviere({ ...ARGS, requestBody,
      actualRequestHash: require("../lib/helmut/synthetik-500-kosten-admission").requestHash(requestBody) }, f.deps);
    const beleg = { id: B.nutzungsId(ticket), createdAt: "2026-11-05T12:00:01.000Z", model: ticket.model,
      runId: ticket.runId, callType: ticket.callType, politicianId: ticket.politicianId,
      promptTokens: 10000, completionTokens: 0, totalTokens: 10000 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(beleg); });
    const jetztMs = Date.parse("2026-11-05T12:00:00.000Z") + A.DEFAULT_STALENESS_MS + 1;
    const { aktionen } = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs });
    assert.deepEqual(await A.wendeAn(f.storage, aktionen), { abgerechnet: 0, ungeklaert: 1 });
    const book = f.read()[B.KEY];
    assert.equal(book.frozen, "beleg-obergrenze-verletzt");
    assert.equal(book.bound, ticket.reserved);
    assert.equal(book.calls[ticket.id].status, "ungeklaert");
  });

  await test("frische Reservierung wird nicht angefasst", async () => {
    const f = fixture();
    const ticket = await B.reserviere(ARGS, f.deps);
    const beleg = { id: "usage-1", createdAt: "2026-11-05T12:00:01.000Z", model: ticket.model,
      runId: ticket.runId, callType: ticket.callType, politicianId: ticket.politicianId,
      promptTokens: 100, completionTokens: 20, totalTokens: 120 };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(beleg); });
    const jetzt = Date.parse("2026-11-05T12:00:00.000Z") + 60 * 1000; // erst 1 Minute alt
    const { aktionen } = A.bewerteOffene(f.read()[B.KEY], f.read().llmUsage, { jetztMs: jetzt });
    assert.equal(aktionen.length, 0);
  });

  await test("Modusschalter ist fail-safe: unbekannt bedeutet aus", () => {
    assert.equal(A.modus({}), "aus");
    assert.equal(A.modus({ HELMUT_BETRIEBSKOSTEN_ABGLEICH: "" }), "aus");
    assert.equal(A.modus({ HELMUT_BETRIEBSKOSTEN_ABGLEICH: "trocken" }), "trocken");
    assert.equal(A.modus({ HELMUT_BETRIEBSKOSTEN_ABGLEICH: "AN" }), "an");
    assert.equal(A.modus({ HELMUT_BETRIEBSKOSTEN_ABGLEICH: "quatsch" }), "aus");
  });

  console.log(`\n${count} Abgleich-Gruppen bestanden. Ausschliesslich offline.`);
})();
