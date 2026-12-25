"use strict";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const B = require("../lib/helmut/betriebskosten-budget");
const CONTRACT = { version: 1, profileId: "pilot-offline", startsAt: "2026-11-05T00:00:00.000Z",
  dailyLimitUsd: 1, totalLimitUsd: 30,
  route: { provider: "azure", responsesUrl: "https://offline.openai.azure.com/openai/v1/responses", model: "gpt-5-mini" } };
const META = { politicianId: CONTRACT.profileId, callType: "lageBriefing", runId: "cron-offline" };
const ARGS = { meta: META, model: CONTRACT.route.model, maxOutputTokens: 3000,
  actualRequestHash: "a".repeat(64), runtimeRouteSnapshot: { ...CONTRACT.route, authMode: "api-key" } };
const USAGE = { input_tokens: 100, output_tokens: 20, total_tokens: 120 };
// PostgreSQL JSONB erhaelt Objekt-Schluesselreihenfolgen nicht. Jede bestaetigte
// Fixture-Mutation durchlaeuft dieselbe Laengen-/Byteordnung, auch verschachtelt.
function jsonbRoundtrip(value) {
  if (Array.isArray(value)) return value.map(jsonbRoundtrip);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b)
    || Buffer.compare(Buffer.from(a), Buffer.from(b))).map(key => [key, jsonbRoundtrip(value[key])]));
}
function fixture(contract = CONTRACT, persisted = null) {
  let auth = jsonbRoundtrip(persisted || { users: [{ id: "historisch" }], llmUsage: [], synthetik500KostenAdmission: { expired: true },
    testKostenTage: { alt: { reserved: 123456 } } }), queue = Promise.resolve(), now = new Date("2026-11-05T12:00:00.000Z");
  const f = { fail: false, profiles: [{ id: contract.profileId }], read: () => structuredClone(auth),
    advance: ms => { now = new Date(+now + ms); }, storage: {
      listFullProfiles: async () => f.profiles,
      mutateAuthStore(change) {
        const p = queue.then(async () => {
          const copy = structuredClone(auth), result = await change(copy);
          if (f.fail) throw new Error("CAS unknown");
          auth = jsonbRoundtrip(copy); return result;
        });
        queue = p.catch(() => {}); return p;
      }
    } };
  f.deps = { storage: f.storage, env: { [B.ENV]: JSON.stringify(contract) }, now: () => now, providerUsage: USAGE };
  f.receipt = async (ticket, patch = {}) => {
    const receipt = { id: `usage-${ticket.id}`, createdAt: now.toISOString(), model: ticket.model,
      promptTokens: 100, completionTokens: 20, totalTokens: 120, runId: ticket.runId,
      callType: ticket.callType, politicianId: ticket.politicianId, ...patch };
    await f.storage.mutateAuthStore(a => { a.llmUsage.push(receipt); });
    return { ...receipt, _ablage: { blob: true } };
  };
  return f;
}
let count = 0;
async function test(name, fn) { await fn(); count++; console.log(`PASS ${name}`); }
(async () => {
  await test("Einmalfreigabe gilt fuer genau einen UTC-Tag und den gebundenen Vertrag", () => {
    const andererVertrag = B.vertrag(fixture().deps.env);
    const freigegeben = { ...andererVertrag,
      contractHash: "8c98b2e18ee5dc21c73561bbf5bad2d8cb6c76f8ccd533b3153270bbd7d9a348" };
    assert.equal(B.tagesgrenzeMicroUsd(freigegeben, "2026-11-19"), 1000000);
    assert.equal(B.tagesgrenzeMicroUsd(freigegeben, "2026-11-20"), 2000000);
    assert.equal(B.tagesgrenzeMicroUsd(freigegeben, "2026-11-21"), 1000000);
    assert.equal(B.tagesgrenzeMicroUsd(andererVertrag, "2026-11-20"), 1000000);
    assert.equal(freigegeben.totalLimitUsd, 30);
  });
  await test("Vertrag ist explizit, endlich, Azure-only; Aenderung setzt Buch nicht zurueck", async () => {
    assert.equal(B.aktiv({}), false); assert.equal(B.aktiv({ [B.ENV]: "" }), true);
    assert.equal(B.aktiv({ [B.ZULASSUNG_ENV]: "{}" }), true);
    await assert.rejects(B.reserviere(ARGS, { env: { [B.ZULASSUNG_ENV]: "{}" } }), { reason: "betriebskosten-vertrag-ungueltig" });
    for (const c of [{ ...CONTRACT, dailyLimitUsd: 2.01 }, { ...CONTRACT, totalLimitUsd: 61 },
      { ...CONTRACT, startsAt: "ungueltig" }, { ...CONTRACT, route: { ...CONTRACT.route, model: "gpt-4.1" } },
      { ...CONTRACT, route: { ...CONTRACT.route, provider: "openai" } }])
      assert.throws(() => B.vertrag({ [B.ENV]: JSON.stringify(c) }));
    const f = fixture(); await B.reserviere(ARGS, f.deps);
    await assert.rejects(B.reserviere(ARGS, { ...f.deps,
      env: { [B.ENV]: JSON.stringify({ ...CONTRACT, totalLimitUsd: 29 }) } }));
    assert.equal(Object.keys(f.read()[B.KEY].calls).length, 1);
  });
  await test("Deckel 2 USD/Tag und 60 USD gesamt sind freigegeben; hoehere Werte bleiben gesperrt", () => {
    const neu = { ...CONTRACT, dailyLimitUsd: 2, totalLimitUsd: 60 };
    const c = B.vertrag({ [B.ENV]: JSON.stringify(neu) });
    assert.equal(c.dailyLimitUsd, 2); assert.equal(c.totalLimitUsd, 60);
    assert.equal(B.DAILY_LIMIT_MAX_USD, 2); assert.equal(B.TOTAL_LIMIT_MAX_USD, 60);
    for (const hoeher of [{ ...neu, dailyLimitUsd: 2.01 }, { ...neu, totalLimitUsd: 61 }])
      assert.throws(() => B.vertrag({ [B.ENV]: JSON.stringify(hoeher) }));
  });
  await test("Deckelerhoehung schreibt nur den Vertragskopf um und laesst jede Buchung unangetastet", async () => {
    const D = require("../lib/helmut/betriebskosten-deckel");
    const f = fixture(), ticket = await B.reserviere(ARGS, f.deps);
    await B.abschliessen(ticket, await f.receipt(ticket), f.deps);
    const alt = f.read()[B.KEY];
    const neu = D.vertragMitDeckeln(alt.contract, { dailyLimitUsd: 2, totalLimitUsd: 60 });
    assert.notEqual(neu.contractHash, alt.contractHash);
    const { book, bericht } = D.revisioniere(alt, neu);
    assert.equal(book.contractHash, neu.contractHash);
    assert.equal(book.bound, alt.bound);
    assert.deepEqual(book.calls, alt.calls, "Keine Buchung wird umgeschrieben");
    assert.equal(B.pruefeBuch(book, neu).total, alt.bound);
    assert.equal(bericht.neuerTagesdeckel, 2); assert.equal(bericht.neuerGesamtdeckel, 60);
    assert.equal(book.contract.profileId, alt.contract.profileId);
    assert.equal(book.contract.startsAt, alt.contract.startsAt);
    assert.deepEqual(book.contract.route, alt.contract.route);
    // Herabsetzen, fremde Route und eine laufende Reservierung bleiben gesperrt.
    assert.throws(() => D.revisioniere(alt, D.vertragMitDeckeln(alt.contract,
      { dailyLimitUsd: 0.5, totalLimitUsd: 60 })), { reason: "betriebskosten-revision-tagesdeckel-waere-kleiner" });
    assert.throws(() => D.revisioniere(alt, D.vertragMitDeckeln(alt.contract,
      { dailyLimitUsd: 2, totalLimitUsd: 29 })), { reason: "betriebskosten-revision-gesamtdeckel-waere-kleiner" });
    assert.throws(() => D.revisioniere(alt, { ...neu, route: { ...neu.route, model: "gpt-5-mini-eu" } }),
      { reason: "betriebskosten-revision-route-geaendert" });
    const laufend = fixture(); await B.reserviere(ARGS, laufend.deps);
    const mitFlug = laufend.read()[B.KEY];
    assert.throws(() => D.revisioniere(mitFlug, D.vertragMitDeckeln(mitFlug.contract,
      { dailyLimitUsd: 2, totalLimitUsd: 60 })), { reason: "betriebskosten-revision-reservierung-in-flug" });
    // Der Rueckweg ist ein eigener Vorgang und niemals ein Nebeneffekt.
    const zurueck = D.vertragMitDeckeln(alt.contract, { dailyLimitUsd: 1, totalLimitUsd: 30 });
    assert.throws(() => D.revisioniere(book, zurueck), { reason: "betriebskosten-revision-tagesdeckel-waere-kleiner" });
    const gesenkt = D.revisioniere(book, zurueck, { heruntersetzen: true });
    assert.equal(gesenkt.bericht.richtung, "herabgesetzt");
    assert.deepEqual(gesenkt.book.calls, alt.calls);
    assert.equal(B.pruefeBuch(gesenkt.book, zurueck).total, alt.bound);
  });
  await test("Deckel-Skript trocknet ohne Schreiben und schreibt mit --apply genau die freigegebenen Grenzen", async () => {
    const S = require("../scripts/ops/betriebskosten-deckel-20261129");
    const f = fixture(), ticket = await B.reserviere(ARGS, f.deps);
    await B.abschliessen(ticket, await f.receipt(ticket), f.deps);
    let store = structuredClone(f.read());
    const storage = { readAuthStore: async () => structuredClone(store),
      mutateAuthStore: async change => { const copy = structuredClone(store); const r = await change(copy); store = copy; return r; } };
    assert.deepEqual(S.parse(["--daily", "2", "--total", "60"]),
      { apply: false, heruntersetzen: false, dailyLimitUsd: 2, totalLimitUsd: 60 });
    assert.equal(S.parse(["--daily", "1", "--total", "30", "--allow-lower"]).heruntersetzen, true);
    assert.throws(() => S.parse(["--daily", "2"]), /argument-fehlt/);
    assert.throws(() => S.parse(["--daily", "3", "--total", "2"]), /gesamt-kleiner-als-tag/);
    const altHash = store[B.KEY].contractHash;
    const trocken = await S.lauf({ dailyLimitUsd: 2, totalLimitUsd: 60, deps: { storage } });
    assert.equal(trocken.geschrieben, false); assert.equal(store[B.KEY].contractHash, altHash);
    const echt = await S.lauf({ dailyLimitUsd: 2, totalLimitUsd: 60, apply: true, deps: { storage } });
    assert.equal(echt.geschrieben, true); assert.equal(echt.rueckgelesen, true);
    assert.equal(store[B.KEY].contract.dailyLimitUsd, 2);
    assert.equal(store[B.KEY].contract.totalLimitUsd, 60);
    assert.deepEqual(store[B.KEY].calls, f.read()[B.KEY].calls);
    // Ausdruecklicher Rueckweg: Senkung nur mit eigener Freigabe, nie unter den
    // bereits gebuchten Tagesverbrauch.
    const zurueck = await S.lauf({ dailyLimitUsd: 1, totalLimitUsd: 30,
      heruntersetzen: true, apply: true, deps: { storage } });
    assert.equal(zurueck.geschrieben, true); assert.equal(zurueck.richtung, "herabgesetzt");
    assert.equal(store[B.KEY].contract.dailyLimitUsd, 1);
    await assert.rejects(S.lauf({ dailyLimitUsd: 1, totalLimitUsd: 30, apply: true, deps: { storage } }),
      { reason: "betriebskosten-revision-keine-erhoehung" });
  });
  await test("JSONB-Schluesselordnung erhaelt Vertragshash, native Abrechnung und Reserven nach Neustart", async () => {
    const legacyHash = value => require("node:crypto").createHash("sha256").update(JSON.stringify(value)).digest("hex");
    const f = fixture(), contract = B.vertrag(f.deps.env);
    assert.equal(contract.contractHash, legacyHash(CONTRACT), "Bestehendes Hashformat bleibt unveraendert");
    assert.equal(B.vertrag({ [B.ENV]: JSON.stringify(jsonbRoundtrip(CONTRACT)) }).contractHash, contract.contractHash);
    const args = { ...ARGS, meta: { callType: "understanding", pipelineStep: "understanding", politicianId: null,
      runId: "cron-offline", betriebskostenProfileId: CONTRACT.profileId } };
    const ticket = await B.reserviere(args, f.deps), receipt = await f.receipt(ticket);
    const { contractHash, ...storedContract } = f.read()[B.KEY].contract;
    assert.notEqual(legacyHash(storedContract), contractHash, "Fixture reproduziert den bisherigen JSONB-Hashfehler");
    await B.abschliessen(ticket, receipt, f.deps);
    await B.abschliessen(ticket, receipt, f.deps);
    assert.equal(f.read()[B.KEY].calls[ticket.id].cost, 130);
    const pending = await B.reserviere(args, f.deps), missing = await f.receipt(pending);
    await assert.rejects(B.abschliessen(pending, missing, { ...f.deps,
      providerUsage: { input_tokens: null, output_tokens: 20 } }),
    { code: "BETRIEBSKOSTEN_UNKNOWN", reserveGebunden: true });
    const restarted = fixture(CONTRACT, f.read());
    assert.equal(B.pruefeBuch(restarted.read()[B.KEY], restarted.read()[B.KEY].contract).total, 212130);
    const next = await B.reserviere(args, restarted.deps);
    await B.abschliessen(next, await restarted.receipt(next), restarted.deps);
    assert.equal(restarted.read()[B.KEY].calls[pending.id].status, "ungeklaert");
    assert.equal(B.pruefeBuch(restarted.read()[B.KEY], restarted.read()[B.KEY].contract).total, 212260);
  });
  await test("Gespeicherte Vertragsinhalte und exakte Felder bleiben bei Reserve und Abschluss gebunden", async () => {
    for (const change of [c => { c.totalLimitUsd = 29; }, c => { c.additional = true; },
      c => { c.route.additional = true; }, c => { c.route.model = "gpt-5-mini-eu"; },
      c => { delete c.startsAt; }, c => { c.contractHash = "f".repeat(64); }]) {
      const f = fixture(), ticket = await B.reserviere(ARGS, f.deps), receipt = await f.receipt(ticket);
      await f.storage.mutateAuthStore(a => { change(a[B.KEY].contract); });
      const before = f.read();
      await assert.rejects(B.reserviere(ARGS, f.deps));
      await assert.rejects(B.abschliessen(ticket, receipt, f.deps), { code: "BETRIEBSKOSTEN_UNKNOWN" });
      assert.deepEqual(f.read(), before, "Manipulierte Vertraege erzeugen weder Reserve noch Geldfreigabe");
    }
  });
  await test("Jede Reserve bindet Profilbestand, Aufgabe und exakten Route/Request", async () => {
    const f = fixture();
    for (const meta of [{ ...META, politicianId: "fremd" }, { ...META, callType: "communicationDraft" },
      { ...META, costAdmission: {} }, { ...META, budgetExempt: true }, { ...META, runId: "nachlauf500-123456" },
      { callType: "understanding", pipelineStep: "understanding", politicianId: null }])
      await assert.rejects(B.reserviere({ ...ARGS, meta }, f.deps), { kiNichtGesendet: true });
    for (const profiles of [[], [{ id: CONTRACT.profileId }, { id: "fremd" }], [{ id: CONTRACT.profileId, aktiv: false }]]) {
      f.profiles = profiles; await assert.rejects(B.reserviere(ARGS, f.deps));
    }
    f.profiles = [{ id: CONTRACT.profileId }, { id: "fremd", profileActive: false }, { id: "geloescht", deletedAt: "alt" }];
    const ticket = await B.reserviere({ ...ARGS, meta: { callType: "understanding", pipelineStep: "understanding",
      politicianId: null, betriebskostenProfileId: CONTRACT.profileId } }, f.deps);
    assert.equal(ticket.reserved, 212000);
    assert.throws(() => B.pruefeSendung(ticket, { ...ARGS, actualRequestHash: "b".repeat(64) }, f.deps));
  });
  await test("Parallele CAS Reserven halten 1USD/UTC-Tag; alte Belege bleiben identisch", async () => {
    const f = fixture(), before = f.read();
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => B.reserviere(ARGS, f.deps)));
    assert.equal(results.filter(x => x.status === "fulfilled").length, 4);
    const after = f.read();
    for (const k of ["users", "synthetik500KostenAdmission", "testKostenTage"]) assert.deepEqual(after[k], before[k]);
    assert.equal(B.pruefeBuch(after[B.KEY], after[B.KEY].contract).total, 848000);
  });
  await test("Quellengebundene Bueroentwuerfe nutzen denselben Tages- und Gesamtdeckel", async () => {
    const f = fixture(), before = f.read();
    const args = { ...ARGS, meta: { callType: "communicationDraft", politicianId: CONTRACT.profileId, office: true } };
    for (const meta of [{ ...args.meta, office: false }, { ...args.meta, office: "true" },
      { ...args.meta, politicianId: "fremd" }, { ...args.meta, callType: "unbekannt" }])
      await assert.rejects(B.reserviere({ ...args, meta }, f.deps), { reason: "betriebskosten-profil-oder-aufgabe-gesperrt" });
    assert.deepEqual(f.read(), before, "Abgelehnte Aufgaben buchen und veraendern nichts");
    const ticket = await B.reserviere(args, f.deps);
    B.pruefeSendung(ticket, args, f.deps);
    await B.abschliessen(ticket, await f.receipt(ticket), f.deps);
    assert.equal(f.read()[B.KEY].calls[ticket.id].cost, 130);
    assert.equal(f.read()[B.KEY].contractHash, B.vertrag(f.deps.env).contractHash);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => B.reserviere(args, f.deps)));
    assert.equal(results.filter(x => x.status === "fulfilled").length, 4);
    assert(results.filter(x => x.status === "rejected").every(x => x.reason.reason === "betriebskosten-grenze-erreicht"));
    assert.equal(B.pruefeBuch(f.read()[B.KEY], f.read()[B.KEY].contract).total, 848130);
    for (const k of ["users", "synthetik500KostenAdmission", "testKostenTage"]) assert.deepEqual(f.read()[k], before[k]);
    const limited = fixture({ ...CONTRACT, totalLimitUsd: 1 });
    for (let i = 0; i < 4; i++) await B.reserviere(args, limited.deps);
    limited.advance(24 * 60 * 60 * 1000);
    const full = limited.read();
    await assert.rejects(B.reserviere(args, limited.deps), { reason: "betriebskosten-grenze-erreicht" });
    assert.deepEqual(limited.read(), full, "Ein Tageswechsel setzt das Gesamtbudget nicht zurueck");
  });
  await test("Bekannte native Tokens werden einmal abgerechnet, doppelte Quittung gesperrt", async () => {
    const f = fixture(), t = await B.reserviere(ARGS, f.deps), r = await f.receipt(t);
    await B.abschliessen(t, r, f.deps); await B.abschliessen(t, r, f.deps);
    assert.equal(f.read()[B.KEY].calls[t.id].cost, 130);
    const second = await B.reserviere(ARGS, f.deps);
    await assert.rejects(B.abschliessen(second, r, f.deps), { code: "BETRIEBSKOSTEN_UNKNOWN" });
    assert.equal(f.read()[B.KEY].calls[second.id].status, "ungeklaert");
  });
  await test("Fehlende, NULL, string oder unbestaetigte Usage haelt die volle Reserve", async () => {
    for (const usage of [undefined, { input_tokens: null, output_tokens: 20 },
      { input_tokens: "100", output_tokens: 20 }, { input_tokens: 100, output_tokens: 20, total_tokens: 999 }]) {
      const f = fixture(), t = await B.reserviere(ARGS, f.deps), r = await f.receipt(t);
      await assert.rejects(B.abschliessen(t, r, { ...f.deps, providerUsage: usage }));
      await B.nichtGesendet(t, { kiNichtGesendet: true }, f.deps);
      assert.equal(f.read()[B.KEY].calls[t.id].status, "ungeklaert");
      assert.equal(B.pruefeBuch(f.read()[B.KEY], f.read()[B.KEY].contract).total, 212000);
    }
  });
  await test("Nur belegt nicht Gesendetes gibt Reserve frei; CAS Unknown niemals", async () => {
    const f = fixture(), t = await B.reserviere(ARGS, f.deps);
    await B.nichtGesendet(t, Error("transport unknown"), f.deps);
    assert.equal(f.read()[B.KEY].calls[t.id].status, "reserviert");
    f.fail = true; await assert.rejects(B.abschliessen(t, null, f.deps),
      { code: "BETRIEBSKOSTEN_UNKNOWN", reserveGebunden: false });
    assert.equal(f.read()[B.KEY].calls[t.id].status, "reserviert");
    await assert.rejects(B.reserviere(ARGS, f.deps), { kiNichtGesendet: true });
    f.fail = false; await B.nichtGesendet(t, { kiNichtGesendet: true }, f.deps);
    assert.equal(f.read()[B.KEY].calls[t.id].cost, 0);
  });
  await test("Native Obergrenzenverletzung friert das Buch ein, Rueckdatierung ist gesperrt", async () => {
    const f = fixture(), t = await B.reserviere(ARGS, f.deps);
    const r = await f.receipt(t, { completionTokens: 3001, totalTokens: 3101 });
    await assert.rejects(B.abschliessen(t, r, { ...f.deps,
      providerUsage: { input_tokens: 100, output_tokens: 3001, total_tokens: 3101 } }));
    assert.equal(f.read()[B.KEY].frozen, "beleg-obergrenze-verletzt");
    await assert.rejects(B.reserviere(ARGS, f.deps));
    const fresh = fixture();
    await fresh.storage.mutateAuthStore(a => { a.llmUsage.push({ createdAt: CONTRACT.startsAt, model: "gpt-5-mini" }); });
    await assert.rejects(B.reserviere(ARGS, fresh.deps), { reason: "betriebskosten-start-hat-ungebuchte-nutzung" });
    assert.equal(fresh.read()[B.KEY], undefined);
  });
  await test("30USD Gesamtgrenze erhaelt alle offenen Reserven ueber UTC-Tage/Neustart", async () => {
    const f = fixture();
    for (let i = 0; i < 141; i++) {
      if (i && i % 4 === 0) f.advance(86400000);
      await B.reserviere(ARGS, f.deps);
    }
    f.advance(86400000);
    await assert.rejects(B.reserviere(ARGS, f.deps), { reason: "betriebskosten-grenze-erreicht" });
    const book = f.read()[B.KEY]; assert.equal(B.pruefeBuch(book, book.contract).total, 29892000);
  });
  const syntheticProfile = id => ({ id, fullName: `Isoliertes Profil ${id}`, party: "SPD", faction: "SPD",
    parliamentType: "Bundestag", state: "Berlin", constituency: "Synthetischer Wahlkreis",
    committees: ["Ausschuss fuer Arbeit"], profileActive: true });
  function admit(f, ids = [CONTRACT.profileId, "synthetisch-zwei"]) {
    const c = B.vertrag(f.deps.env);
    f.deps.env[B.ZULASSUNG_ENV] = JSON.stringify({ version: 1, budgetContractHash: c.contractHash, profileIds: ids });
    f.profiles = ids.map(syntheticProfile);
    return B.zulassung(c, f.deps.env);
  }
  await test("Getrennte Zulassung behaelt Geldvertrag, Altbelege, offene Reserven und UTC-Verbrauch", async () => {
    const f = fixture(), settled = await B.reserviere(ARGS, f.deps);
    await B.abschliessen(settled, await f.receipt(settled), f.deps);
    const unknown = await B.reserviere(ARGS, f.deps);
    await assert.rejects(B.abschliessen(unknown, null, f.deps));
    const before = f.read()[B.KEY], c = B.vertrag(f.deps.env);
    const a = admit(f);
    assert.equal(B.vertrag(f.deps.env).contractHash, before.contractHash);
    assert.equal(B.pruefeBuch(f.read()[B.KEY], c).total, before.bound);
    const next = await B.reserviere({ ...ARGS, meta: { ...META, politicianId: "synthetisch-zwei" } }, f.deps);
    const after = f.read()[B.KEY];
    assert.deepEqual(after.calls[settled.id], before.calls[settled.id]);
    assert.deepEqual(after.calls[unknown.id], before.calls[unknown.id]);
    assert.deepEqual(after.contract, before.contract);
    assert.equal(next.zulassungHash, a.contractHash);
    assert.equal(after.bound, before.bound + next.reserved);
    await B.abschliessen(next, await f.receipt(next), f.deps);
    assert.equal(f.read()[B.KEY].bound, before.bound + 130);
  });
  await test("Mehrere Profile und globale Lektuere teilen atomar EIN unveraendertes Tagesbudget", async () => {
    const f = fixture(); admit(f);
    const global = { ...ARGS, meta: { politicianId: null, callType: "understanding", pipelineStep: "understanding",
      betriebskostenProfileId: CONTRACT.profileId, runId: "cron-offline" } };
    const attempts = Array.from({ length: 12 }, (_, i) => B.reserviere(i % 3 === 0 ? global
      : { ...ARGS, meta: { ...META, politicianId: i % 2 ? CONTRACT.profileId : "synthetisch-zwei" } }, f.deps));
    const outcomes = await Promise.allSettled(attempts);
    assert.equal(outcomes.filter(x => x.status === "fulfilled").length, 4);
    assert.equal(f.read()[B.KEY].bound, 848000);
    assert.equal(Object.keys(f.read()[B.KEY].calls).length, 4);
    assert.equal(Object.keys(f.read()).filter(k => k === B.KEY).length, 1);
  });
  await test("Zulassung verlangt echten aktiven nutzbaren Bestand und lehnt fremde oder ausgeschlossene Profile ab", async () => {
    const f = fixture(); admit(f);
    const baseline = f.read();
    for (const profiles of [f.profiles.slice(0, 1), [...f.profiles, syntheticProfile("nicht-freigegeben")],
      f.profiles.map((p, i) => i ? { ...p, profileActive: false } : p),
      f.profiles.map((p, i) => i ? { ...p, party: "AfD", faction: "AfD" } : p),
      f.profiles.map((p, i) => i ? { id: p.id, profileActive: true } : p), null]) {
      f.profiles = profiles;
      await assert.rejects(B.reserviere(ARGS, f.deps), { kiNichtGesendet: true });
      assert.deepEqual(f.read(), baseline, "Abgelehnte Zulassung schreibt keine Reserve");
    }
    f.profiles = [syntheticProfile(CONTRACT.profileId), syntheticProfile("synthetisch-zwei")];
    await assert.rejects(B.reserviere({ ...ARGS, meta: { ...META, politicianId: "nicht-freigegeben" } }, f.deps));
    await assert.rejects(B.reserviere({ ...ARGS, meta: { ...META, tenantId: "synthetisch-zwei" } }, f.deps));
    const globalMeta = { politicianId: null, callType: "understanding", pipelineStep: "understanding",
      betriebskostenProfileId: CONTRACT.profileId, profileId: CONTRACT.profileId };
    await assert.rejects(B.reserviere({ ...ARGS, meta: globalMeta }, f.deps), { reason: "betriebskosten-profilbezug-abweichend" });
  });
  await test("Zulassungswechsel braucht keinen neuen Geldvertrag und bindet Sender an denselben Freigabestand", async () => {
    const f = fixture(), c = B.vertrag(f.deps.env); admit(f);
    const ticket = await B.reserviere(ARGS, f.deps);
    B.pruefeSendung(ticket, ARGS, f.deps);
    assert.throws(() => B.pruefeSendung(ticket,
      { ...ARGS, meta: { ...META, politicianId: "synthetisch-zwei" } }, f.deps), { reason: "betriebskosten-sender-abweichend" });
    admit(f, [CONTRACT.profileId]);
    assert.equal(B.vertrag(f.deps.env).contractHash, c.contractHash);
    assert.throws(() => B.pruefeSendung(ticket, ARGS, f.deps), { reason: "betriebskosten-sender-abweichend" });
    // Ein alter bereits gestarteter Versuch bleibt auch nach neuem Zulassungsstand abrechenbar.
    await B.abschliessen(ticket, await f.receipt(ticket), f.deps);
    assert.equal(f.read()[B.KEY].bound, 130);
    const before = f.read();
    for (const a of [{ version: 1, budgetContractHash: "f".repeat(64), profileIds: [CONTRACT.profileId] },
      { version: 1, budgetContractHash: c.contractHash, profileIds: [] },
      { version: 1, budgetContractHash: c.contractHash, profileIds: [CONTRACT.profileId, CONTRACT.profileId] },
      { version: 1, budgetContractHash: c.contractHash, profileIds: [CONTRACT.profileId], dailyLimitUsd: 2 }]) {
      f.deps.env[B.ZULASSUNG_ENV] = JSON.stringify(a);
      await assert.rejects(B.reserviere(ARGS, f.deps));
      assert.deepEqual(f.read(), before);
    }
  });
  function anfrage(fields = {}) {
    const requestBody = JSON.stringify({ model: ARGS.model, input: "Übung ⚖️", max_output_tokens: 3000,
      text: { format: { type: "json_schema", name: "test", schema: { type: "object" }, strict: true } },
      ...fields });
    return { ...ARGS, requestBody,
      actualRequestHash: require("../lib/helmut/synthetik-500-kosten-admission").requestHash(requestBody) };
  }

  await test("Gemischtes Buch erhält offene Altreserve und bindet neue Reserve an Text und Schema", async () => {
    const f = fixture();
    const alt = await B.reserviere(ARGS, f.deps);
    await assert.rejects(B.abschliessen(alt, null, f.deps), { code: "BETRIEBSKOSTEN_UNKNOWN" });
    const altzeile = f.read()[B.KEY].calls[alt.id];
    f.deps.simuliereAnfragereserve = true;
    const args = anfrage(), fresh = await B.reserviere(args, f.deps);
    const bytes = Buffer.byteLength(args.requestBody);
    assert.deepEqual(fresh.anfragereserve, { version: 1, bytes });
    assert.equal(B.nutzungsIdFuerProtokoll(fresh, USAGE), B.nutzungsId(fresh));
    for (const invalid of [null, { input_tokens: "10", output_tokens: 0 }, { ...USAGE, total_tokens: 3 }])
      assert.equal(B.nutzungsIdFuerProtokoll(fresh, invalid), B.nutzungsId(fresh) + "-ohne-usage");
    assert.equal(fresh.reserved, B.kosten(2 * bytes + 4096, args.maxOutputTokens));
    assert.ok(fresh.reserved < alt.reserved / 2);
    assert.doesNotThrow(() => B.pruefeSendung(fresh, args, f.deps));
    assert.throws(() => B.pruefeSendung(fresh, { ...args, requestBody: anfrage({ input: "anderer Text" }).requestBody }, f.deps),
      { reason: "betriebskosten-anfrage-payload-abweichend" });
    assert.throws(() => B.pruefeSendung(fresh, { ...args, requestBody: " " + args.requestBody }, f.deps),
      { reason: "betriebskosten-sender-abweichend" });
    assert.throws(() => B.pruefeSendung(fresh, args, { ...f.deps,
      now: () => new Date("2026-11-06T00:00:00.000Z") }), { reason: "betriebskosten-sender-abweichend" });
    delete f.deps.simuliereAnfragereserve;
    const beleg = await f.receipt(fresh, { id: B.nutzungsId(fresh) });
    await B.abschliessen(fresh, beleg, f.deps);
    await B.abschliessen(fresh, beleg, f.deps);
    assert.equal(f.read()[B.KEY].bound, alt.reserved + 130);
    assert.deepEqual(f.read()[B.KEY].calls[alt.id], altzeile);
    assert.doesNotThrow(() => B.pruefeBuch(f.read()[B.KEY], B.vertrag(f.deps.env)));
  });

  await test("Unbekannte oder sehr große Eingabe behält Vollreserve, ungültige Bindung bucht nichts", async () => {
    const f = fixture();
    f.deps.simuliereAnfragereserve = true;
    const unsupported = await B.reserviere(anfrage({ previous_response_id: "resp-offline" }), f.deps);
    const large = await B.reserviere(anfrage({ input: "Ä".repeat(100000) }), f.deps);
    for (const ticket of [unsupported, large]) {
      assert.equal(ticket.reserved, 212000);
      assert.equal(ticket.anfragereserve, undefined);
    }
    const before = f.read();
    await assert.rejects(B.reserviere({ ...anfrage(), actualRequestHash: ARGS.actualRequestHash }, f.deps),
      { reason: "betriebskosten-anfrage-payload-abweichend" });
    assert.deepEqual(f.read(), before);
  });

  await test("Native Eingabe oberhalb der neuen Reserve friert das Buch auch ohne Nutzungszeile ein", async () => {
    const f = fixture();
    f.deps.simuliereAnfragereserve = true;
    const ticket = await B.reserviere(anfrage(), f.deps);
    const input_tokens = 4096 + 2 * ticket.anfragereserve.bytes + 1;
    await assert.rejects(B.abschliessen(ticket, null, { ...f.deps, providerUsage: { input_tokens, output_tokens: 0 } }),
      { code: "BETRIEBSKOSTEN_UNKNOWN" });
    const book = f.read()[B.KEY];
    assert.equal(book.frozen, "beleg-obergrenze-verletzt");
    assert.equal(book.bound, ticket.reserved);
    assert.equal(book.calls[ticket.id].status, "ungeklaert");
    await assert.rejects(B.reserviere(anfrage(), f.deps), { reason: "betriebskosten-buch-oder-vertrag-ungueltig" });
  });

  await test("Echter AI-Einstieg reserviert vor HTTPS und verarbeitet native Usage fail closed", async () => {
    const https = require("node:https"), storage = require("../lib/helmut/storage");
    const control = require("../lib/helmut/anbieter-steuerung"), ai = require("../lib/helmut/ai");
    const oldEnv = { ...process.env }, old = { request: https.request, mutate: storage.mutateAuthStore,
      profiles: storage.listFullProfiles, reserve: storage.reserveLlmCall, record: storage.recordLlmUsage,
      control: control.steuerungAktiv, rate: control.reserviere, sendCheck: B.pruefeSendung,
      canSpend: storage.canSpendLlmForTenant, geldreserve: B.reserviere };
    const f = fixture({ ...CONTRACT, dailyLimitUsd: 2, startsAt: new Date(Date.now() - 60000).toISOString() });
    let requests = 0, native = USAGE, transportError = false, modelResponse = '{"ok":true}';
    let antwort503 = false, nachAntwort = () => {};
    const sentTickets = [], vorgefundeneReservierungen = new Set();
    try {
      Object.assign(process.env, f.deps.env, { AZURE_OPENAI_KEY: "offline", AZURE_OPENAI_ENDPOINT: "https://offline.openai.azure.com",
        AZURE_OPENAI_DEPLOYMENT: "gpt-5-mini", AZURE_OPENAI_UNDERSTANDING_DEPLOYMENT: "gpt-5-mini" });
      storage.mutateAuthStore = f.storage.mutateAuthStore; storage.listFullProfiles = f.storage.listFullProfiles;
      storage.reserveLlmCall = async () => ({ allowed: true }); control.steuerungAktiv = () => false;
      storage.canSpendLlmForTenant = async () => ({ allowed: true });
      storage.recordLlmUsage = async (info, { serviceTicket } = {}) => {
        const r = storage.buildLlmUsageRecord(info, { id: B.nutzungsIdFuerProtokoll(serviceTicket, info.usage) });
        await f.storage.mutateAuthStore(a => { a.llmUsage.push(r); });
        return { ...r, _ablage: { blob: true } };
      };
      https.request = (_url, _options, callback) => {
        requests++;
        const pending = Object.values(f.read()[B.KEY].calls)
          .filter(t => t.status === "reserviert" && !vorgefundeneReservierungen.has(t.id));
        assert.equal(pending.length, 1); sentTickets.push(pending[0].id);
        const req = new EventEmitter(); req.write = body => {
          if (pending[0].anfragereserve) assert.equal(pending[0].anfragereserve.bytes, Buffer.byteLength(body));
        }; req.destroy = () => {};
        req.end = () => setImmediate(() => {
          if (transportError) { req.emit("error", Object.assign(new Error("offline"), { code: "ETIMEDOUT" })); return; }
          const res = new EventEmitter(); res.statusCode = antwort503 ? 503 : 200;
          res.complete = antwort503 === "vollständig"; res.setEncoding = () => {};
          nachAntwort();
          callback(res); res.emit("data", JSON.stringify({ status: "completed", usage: native,
            output: [{ content: [{ type: "output_text", text: modelResponse }] }] })); res.emit("end");
        }); return req;
      };
      B.reserviere = args => old.geldreserve(args, { storage, env: process.env, simuliereAnfragereserve: true });
      assert.deepEqual(await ai.requestStructuredJson("offline", {}, META), { ok: true });
      const first = f.read()[B.KEY].calls[sentTickets[0]];
      assert.ok(first.reserved < 106000);
      assert.equal(first.usageReceiptId, B.nutzungsId(first));
      B.reserviere = old.geldreserve;
      native = { input_tokens: null, output_tokens: 20 };
      await assert.rejects(ai.requestStructuredJson("offline", {}, META), { code: "BETRIEBSKOSTEN_UNKNOWN" });
      for (const meta of [{ ...META, politicianId: "fremd" }, { ...META, costAdmission: {} },
        { callType: "communicationDraft", politicianId: CONTRACT.profileId }])
        await assert.rejects(ai.requestStructuredJson("blocked", {}, meta));
      assert.equal(requests, 2);
      native = USAGE; transportError = true;
      await assert.rejects(ai.requestStructuredJson("offline timeout", {}, META), { code: "BETRIEBSKOSTEN_UNKNOWN" });
      transportError = false;
      assert.deepEqual(await ai.requestStructuredJson("expliziter neuer Versuch", {}, META), { ok: true });
      assert.equal(requests, 4, "Jeder tatsaechliche Versuch hat eine eigene Vollreserve, kein Auto-Retry");
      const calls = sentTickets.map(id => f.read()[B.KEY].calls[id]);
      assert.equal(calls[0].cost, 130); assert.equal(calls[1].status, "ungeklaert");
      assert.equal(calls[2].status, "ungeklaert"); assert.equal(calls[3].cost, 130);
      assert.equal(calls[3].reserved, 212000, "Der reguläre Sender verwendet weiterhin die Vollreserve");
      modelResponse = '{"text":"Synthetischer quellengebundener Bueroauftrag.","rationale":"Offlinepruefung"}';
      const original = { url: "https://example.test/original",
        summary: "Synthetischer Originalauszug als Grundlage fuer diesen Bueroauftrag." };
      const decision = { title: "Synthetischer Anlass", sources: [original], bueroQuellenbindung: "a".repeat(64) };
      const input = { office: true, decision, profile: { id: CONTRACT.profileId }, channel: "internal_line" };
      const draft = await ai.generateCommunicationDraft(input);
      assert.equal(draft.aiEnabled, true); assert.match(draft.text, /Synthetischer quellengebundener/);
      assert.equal(requests, 5);
      const officeCall = f.read()[B.KEY].calls[sentTickets[4]];
      assert.equal(officeCall.callType, "communicationDraft");
      assert.equal(officeCall.politicianId, CONTRACT.profileId); assert.equal(officeCall.cost, 130);
      const blocked = await ai.generateCommunicationDraft({ ...input, office: false });
      assert.equal(blocked.fallbackReason, "entwurf-nicht-freigegeben");
      const sourceless = await ai.generateCommunicationDraft({ ...input, decision: { title: decision.title, bueroQuellenbindung: decision.bueroQuellenbindung } });
      assert.equal(sourceless.fallbackReason, "quellenbasis-fehlt");
      assert.equal(requests, 5, "Freier Prompt und unbelegter Anlass erreichen keinen Anbieter");

      const job = { callType: "understanding", pipelineStep: "understanding", politicianId: null,
        betriebskostenProfileId: CONTRACT.profileId, runId: "00000000-0000-4000-8000-000000000001" };
      const alt = await B.reserviere({ ...ARGS, meta: job }, { ...f.deps, now: () => new Date() });
      vorgefundeneReservierungen.add(alt.id);
      const buchVorher = f.read()[B.KEY];
      const anfrage = { ...job, vorgangId: "anderer-vorgang-nach-reclaim" };
      for (const prompt of ["neuer Prompt nach DB-Ausfall", "neuer Prompt nach zweitem Reclaim"]) {
        await assert.rejects(ai.requestStructuredJson(prompt, {}, anfrage),
          { reason: "betriebskosten-auftragsausgang-ungeklaert", kiNichtGesendet: true });
      }
      assert.deepEqual(f.read()[B.KEY], buchVorher, "Alte Buchung und Reserve bleiben erhalten");
      assert.equal(requests, 5, "Kein zweiter Provider-Aufruf mit derselben Queue-ID");
      modelResponse = '{"ok":true}';
      const rest = { ...anfrage, runId: "00000000-0000-4000-8000-000000000002" };
      assert.deepEqual(await ai.requestStructuredJson("sichere Restarbeit", {}, rest), { ok: true });
      assert.deepEqual(await ai.requestStructuredJson("weiterer belegter Abschnitt", {}, rest), { ok: true });
      assert.equal(requests, 7, "Andere Aufträge und abgerechnete Vorbuchungen werden nicht blockiert");
      const Abgleich = require("../lib/helmut/betriebskosten-abgleich");
      await Abgleich.wendeAn(f.storage, [{ art: "ungeklaert", callId: alt.id }]);
      await assert.rejects(ai.requestStructuredJson("nochmals nach Abgleich", {}, anfrage),
        { reason: "betriebskosten-auftragsausgang-ungeklaert" });
      assert.equal(requests, 7, "Auch eine als ungeklärt markierte Buchung sperrt den Anbieter");
      assert.equal(f.read()[B.KEY].calls[alt.id].reserved, buchVorher.calls[alt.id].reserved);

      const reserveVorher = f.read()[B.KEY].bound;
      const vorherigeEintraege = Object.keys(f.read()[B.KEY].calls);
      control.steuerungAktiv = () => true;
      control.reserviere = async () => { throw Error("offline-ratenpruefung"); };
      await assert.rejects(ai.requestStructuredJson("Rate nicht prüfbar", {}, rest),
        { message: "offline-ratenpruefung", kiNichtGesendet: true });
      control.steuerungAktiv = () => false;
      B.pruefeSendung = () => { throw Error("offline-senderpruefung"); };
      await assert.rejects(ai.requestStructuredJson("Route nicht prüfbar", {}, rest),
        { message: "offline-senderpruefung", kiNichtGesendet: true });
      B.pruefeSendung = old.sendCheck;
      const buchDanach = f.read()[B.KEY];
      const neueEintraege = Object.values(buchDanach.calls).filter(t => !vorherigeEintraege.includes(t.id));
      assert.equal(neueEintraege.length, 2);
      assert(neueEintraege.every(t => t.status === "nicht-gesendet" && t.cost === 0));
      assert.equal(buchDanach.bound, reserveVorher);
      assert.equal(buchDanach.calls[alt.id].status, "ungeklaert");
      assert.equal(requests, 7);

      const quellen = [{ vorgang_id: "vg-test", quellenbelege: [{ quelle_id: "q-test" }] }];
      const profil = { id: CONTRACT.profileId, committees: ["Arbeit und Soziales"] };
      const now = Date.now;
      try {
        for (const [antwort, zeitVerbraucht] of [["gekürzt", false], ["vollständig", true]]) {
          antwort503 = antwort;
          const frist = now() + 60_000;
          nachAntwort = () => { if (zeitVerbraucht) Date.now = () => frist; };
          const vorher = requests;
          await assert.rejects(ai.generateLageBriefing(quellen, profil,
            { politicianId: profil.id, narrativFristMs: frist }),
          { code: "LAGE_AI_FAILURE", grund: zeitVerbraucht ? "ai-provider-http-503" : "ai-provider-unavailable" });
          assert.equal(requests, vorher + 1, "Kein Retry bei gekürzter Antwort oder abgelaufener Frist");
          assert.equal(f.read()[B.KEY].calls[sentTickets.at(-1)].status, "ungeklaert");
          Date.now = now;
        }
      } finally { Date.now = now; }
    } finally {
      https.request = old.request; storage.mutateAuthStore = old.mutate; storage.listFullProfiles = old.profiles;
      storage.reserveLlmCall = old.reserve; storage.recordLlmUsage = old.record; control.steuerungAktiv = old.control;
      control.reserviere = old.rate; B.pruefeSendung = old.sendCheck;
      storage.canSpendLlmForTenant = old.canSpend; B.reserviere = old.geldreserve;
      for (const k of Object.keys(process.env)) if (!(k in oldEnv)) delete process.env[k]; Object.assign(process.env, oldEnv);
    }
  });
  await test("Erstanlage ohne Buch faellt genau einmal auf den vollen Pfad zurueck", async () => {
    // Feldbezogener Stand kennt das Buch noch nicht und traegt keine Nutzungshistorie.
    // Die Rueckdatierungspruefung braucht den vollen Stand; der Rueckfall darf genau
    // einmal und ohne Teilstand-Anlage passieren.
    const f = fixture(), aufrufe = [];
    let vollerStand = null;
    const storage = {
      listFullProfiles: async () => f.profiles,
      mutateAuthStore(change, options = {}) {
        aufrufe.push(options.fields || null);
        const stand = options.fields ? {} : structuredClone(f.read());
        return Promise.resolve(change(stand)).then((result) => {
          if (!options.fields) vollerStand = stand;
          return result;
        });
      }
    };
    const ticket = await B.reserviere(ARGS, { ...f.deps, storage });
    assert.equal(aufrufe.length, 2, "genau ein Rueckfall auf den vollen Stand");
    assert.deepEqual(aufrufe[0], [B.KEY]);
    assert.equal(aufrufe[1], null);
    assert.ok(ticket && ticket.id);
    assert.equal(vollerStand[B.KEY].calls[ticket.id].status, "reserviert");
  });
  await test("Luna-Kopf erhält Mini-Historie, ungeklärte Bindungen und den gemeinsamen Tagesverbrauch", async () => {
    const alt = { ...CONTRACT, dailyLimitUsd: 2, totalLimitUsd: 60,
      route: { ...CONTRACT.route, model: "gpt-5-mini-eu" } };
    const args = { ...ARGS, model: alt.route.model, runtimeRouteSnapshot: { ...alt.route, authMode: "api-key" } };
    const f = fixture(alt);
    const bezahlt = await B.reserviere(args, f.deps);
    await B.abschliessen(bezahlt, await f.receipt(bezahlt), f.deps);
    const offen = await B.reserviere({ ...args, actualRequestHash: "b".repeat(64) }, f.deps);
    f.advance(1000);
    const seit = f.deps.now().toISOString();
    assert.throws(() => B.lunaBuchVorbereiten(f.read()[B.KEY], seit),
      { reason: "betriebskosten-luna-altbuchung-offen-oder-zeit" });
    await assert.rejects(B.abschliessen(offen, null, f.deps), { code: "BETRIEBSKOSTEN_UNKNOWN" });
    const vorher = f.read();
    const neu = B.lunaBuchVorbereiten(vorher[B.KEY], seit);
    assert.deepEqual(neu.calls, vorher[B.KEY].calls);
    assert.equal(neu.calls[offen.id].status, "ungeklaert");
    assert.equal(neu.bound, vorher[B.KEY].bound);
    assert.equal(neu.contract.dailyLimitUsd, 2);
    assert.equal(neu.contract.totalLimitUsd, 60);
    const { contractHash, ...lunaContract } = neu.contract;
    const report = await require("../scripts/ops/luna-vorpruefung").pruefe({
      storage: { readAuthStore: async () => vorher }, now: f.deps.now
    });
    assert.equal(report.lunaVertrag, contractHash);
    assert.equal(report.geschrieben, false);
    assert.equal(report.ungeklaert, 1);
    assert.equal(report.reserveBei8000AusgabetokenMicroUsd, 228480);
    assert.deepEqual(B.tagesstand(jsonbRoundtrip(neu), "2026-11-05", { [B.ENV]: JSON.stringify(lunaContract) }),
      { verfuegbar: true, abgerechnetUsd: 0.00013, offenUsd: 0.212, offeneBuchungen: 1 });
    assert.throws(() => B.pruefeBuch(neu, vorher[B.KEY].contract));
    const falscherOrt = { ...lunaContract, route: { ...lunaContract.route, responsesUrl: alt.route.responsesUrl } };
    assert.throws(() => B.vertrag({ [B.ENV]: JSON.stringify(falscherOrt) }));
    const luna = require("../lib/helmut/azure-luna");
    const requestBody = JSON.stringify({ model: luna.DEPLOYMENT, input: "synthetisch", max_output_tokens: 3000,
      store: false, prompt_cache_options: { mode: "explicit" }, reasoning: { effort: "low" } });
    const lunaArgs = { ...ARGS, model: luna.DEPLOYMENT, runtimeRouteSnapshot: { ...lunaContract.route, authMode: "api-key" },
      requestBody, actualRequestHash: require("../lib/helmut/synthetik-500-kosten-admission").requestHash(requestBody) };
    const n = fixture(lunaContract, { [B.KEY]: neu });
    await assert.rejects(B.reserviere(lunaArgs, n.deps), { reason: "betriebskosten-luna-umschaltung-noch-nicht-wirksam" });
    assert.deepEqual(n.read()[B.KEY], jsonbRoundtrip(neu));
  });
  await test("Echter Luna-Aufruf bindet Payload, eindeutige Nutzungsquittung und Rückfall ans Geldbuch", async () => {
    const luna = require("../lib/helmut/azure-luna");
    const ai = require("../lib/helmut/ai");
    const storage = require("../lib/helmut/storage"), https = require("node:https");
    const control = require("../lib/helmut/anbieter-steuerung");
    const oldEnv = { ...process.env };
    const alteFunktionen = [storage.mutateAuthStore, storage.listFullProfiles, storage.reserveLlmCall,
      storage.recordLlmUsage, control.steuerungAktiv, https.request];
    const alt = { ...CONTRACT, dailyLimitUsd: 2, totalLimitUsd: 60,
      route: { ...CONTRACT.route, model: "gpt-5-mini-eu" } };
    const c = B.vertrag({ [B.ENV]: JSON.stringify(alt) });
    const seit = new Date(Date.now() - 1000).toISOString();
    const vorLuna = { version: 1, contract: c, contractHash: c.contractHash, bound: 0, calls: {}, frozen: null };
    const book = B.lunaBuchVorbereiten(vorLuna, seit);
    const { contractHash, ...contract } = book.contract;
    const f = fixture(contract, { [B.KEY]: book, llmUsage: [] });
    const native = { ...USAGE, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } };
    let responses = 0, statusCode = 200, model = luna.DEPLOYMENT, bedienteVersion = luna.VERSION;
    let usage = native, status = "completed";
    const gesendet = [];
    try {
      Object.assign(process.env, f.deps.env, { AZURE_OPENAI_KEY: "offline",
        AZURE_OPENAI_ENDPOINT: new URL(luna.RESPONSES_URL).origin, AZURE_OPENAI_DEPLOYMENT: luna.DEPLOYMENT });
      delete process.env[B.ZULASSUNG_ENV];
      storage.mutateAuthStore = f.storage.mutateAuthStore;
      storage.listFullProfiles = f.storage.listFullProfiles;
      storage.reserveLlmCall = async () => ({ allowed: true });
      storage.recordLlmUsage = async (info, { serviceTicket } = {}) => {
        const row = storage.buildLlmUsageRecord(info, { serviceTicket,
          id: B.nutzungsIdFuerProtokoll(serviceTicket, info.usage, info.providerResponseId) });
        await f.storage.mutateAuthStore(auth => { auth.llmUsage.push(row); });
        return { ...row, _ablage: { blob: true } };
      };
      control.steuerungAktiv = () => false;
      https.request = (url, options, callback) => {
        responses++;
        assert.equal(url, luna.RESPONSES_URL);
        assert.equal(options.headers["api-key"], "offline");
        const pending = Object.values(f.read()[B.KEY].calls).filter(x => x.status === "reserviert");
        assert.equal(pending.length, 1);
        const ticket = pending[0], req = new EventEmitter();
        gesendet.push(ticket.id);
        req.write = body => {
          const payload = JSON.parse(body);
          assert.equal(payload.model, luna.DEPLOYMENT);
          assert.equal(payload.store, false);
          assert.deepEqual(payload.prompt_cache_options, { mode: "explicit" });
          assert.ok(["low", "medium"].includes(payload.reasoning.effort));
          assert.equal(payload.temperature, undefined);
          assert.equal(ticket.reserved, luna.kostenMicroUsd(luna.MAX_INPUT_TOKENS, payload.max_output_tokens));
          assert.equal(ticket.requestHash, require("../lib/helmut/synthetik-500-kosten-admission").requestHash(body));
        };
        req.destroy = () => {};
        req.end = () => setImmediate(() => {
          const res = new EventEmitter();
          res.statusCode = statusCode; res.complete = true; res.setEncoding = () => {};
          res.headers = bedienteVersion === undefined ? {} : { "x-ms-served-model": bedienteVersion };
          callback(res);
          res.emit("data", JSON.stringify({ id: `resp_luna_test_${responses}`, status, model, usage,
            output: [{ content: [{ type: "output_text", text: '{"ok":true}' }] }] }));
          res.emit("end");
        });
        return req;
      };
      const request = () => ai.requestStructuredJson("synthetische Eingabe", {}, META);
      assert.deepEqual(await request(), { ok: true });
      const erste = f.read()[B.KEY].calls[gesendet[0]];
      assert.equal(erste.cost, 24);
      assert.equal(erste.usageReceiptId, B.nutzungsId(erste));
      assert.equal(erste.providerResponseId, "resp_luna_test_1");
      status = "incomplete"; model = luna.VERSION; bedienteVersion = undefined;
      await assert.rejects(request(), { code: "AI_RESPONSE_NOT_COMPLETED" });
      assert.equal(f.read()[B.KEY].calls[gesendet[1]].cost, 24);
      status = "completed"; model = luna.DEPLOYMENT;
      await assert.rejects(request(), { code: "BETRIEBSKOSTEN_UNKNOWN" });
      assert.equal(f.read()[B.KEY].calls[gesendet[2]].status, "ungeklaert");
      model = luna.VERSION; usage = USAGE;
      await assert.rejects(request(), { code: "BETRIEBSKOSTEN_UNKNOWN" });
      const abgleich = require("../lib/helmut/betriebskosten-abgleich");
      const archiv = f.read();
      const plan = abgleich.bewerteOffene(archiv[B.KEY], archiv.llmUsage, { jetztMs: Date.now() + 8 * 3600000 });
      assert(plan.aktionen.every(a => a.art === "ungeklaert"), "Beleglose Antworten dürfen auch durch den Abgleich nicht abgerechnet werden");
      assert.equal(plan.aktionen.length, 2);
      // Prozessabbruch nach Nutzungsjournal, bevor das Geldbuch bestätigt wurde.
      const wiederanlauf = structuredClone(archiv);
      const vorAbschluss = wiederanlauf[B.KEY].calls[erste.id];
      vorAbschluss.status = "reserviert";
      delete vorAbschluss.usageReceiptId;
      delete vorAbschluss.providerResponseId;
      delete vorAbschluss.cost;
      wiederanlauf[B.KEY].bound += erste.reserved - erste.cost;
      const recovery = fixture(contract, wiederanlauf);
      const nachzug = abgleich.bewerteOffene(wiederanlauf[B.KEY], wiederanlauf.llmUsage,
        { jetztMs: Date.now() + 8 * 3600000 });
      assert.equal(nachzug.aktionen.filter(a => a.art === "abrechnen").length, 1);
      await abgleich.wendeAn(recovery.storage, nachzug.aktionen);
      assert.deepEqual(recovery.read()[B.KEY].calls[erste.id], erste);
      await assert.rejects(ai.requestStructuredJson("fremdes Modell", {}, META, "gpt-5-mini-eu"),
        { reason: "luna-kostenvertrag-oder-modell-abweichend" });
      delete process.env[B.ENV];
      await assert.rejects(request(), { reason: "luna-kostenvertrag-oder-modell-abweichend" });
      Object.assign(process.env, f.deps.env);
      assert.equal(responses, 4);
      usage = native; statusCode = 503;
      await assert.rejects(ai.generateLageBriefing(
        [{ vorgang_id: "vg-test", quellenbelege: [{ quelle_id: "q-test" }] }],
        { id: CONTRACT.profileId, committees: ["Arbeit und Soziales"] },
        { politicianId: CONTRACT.profileId, narrativFristMs: Date.now() + 60000 }),
      { code: "LAGE_AI_FAILURE", grund: "ai-provider-unavailable" });
      assert.equal(responses, 5, "Luna bleibt bei unklarem Providerstatus bei genau einem Versuch");
      statusCode = 200; model = luna.VERSION; bedienteVersion = "gpt-6-luna-2027-01-01";
      await assert.rejects(request(), { code: "BETRIEBSKOSTEN_UNKNOWN" });
      assert.equal(f.read()[B.KEY].frozen, "beleg-obergrenze-verletzt");
      await assert.rejects(request(), { reason: "betriebskosten-buch-oder-vertrag-ungueltig" });
      assert.equal(responses, 6);
      assert.equal(luna.gueltigeAntwort({ id: "resp_luna_test_7", model: "gpt-6-luna", usage: native }, luna.VERSION), false);
      assert.equal(luna.providerVerstoss({ model: "gpt-6-luna-2027-01-01", usage: native }, luna.VERSION), true);
      assert.equal(luna.providerVerstoss({ model: luna.VERSION,
        usage: { ...native, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 1 } } }), true);
      assert.equal(luna.kostenMicroUsd(272001, 8000), 72481);
    } finally {
      [storage.mutateAuthStore, storage.listFullProfiles, storage.reserveLlmCall, storage.recordLlmUsage,
        control.steuerungAktiv, https.request] = alteFunktionen;
      for (const k of Object.keys(process.env)) if (!(k in oldEnv)) delete process.env[k];
      Object.assign(process.env, oldEnv);
    }
  });
  await test("Redaktionsreserve zählt atomar gegen beide Grenzen und hält Bestandsbuchungen unverändert", async () => {
    const azure = { ...CONTRACT, dailyLimitUsd: 2, totalLimitUsd: 60, route: { ...CONTRACT.route, model: "gpt-5-mini-eu" } };
    const f = fixture(azure);
    const args = { ...ARGS, model: azure.route.model, runtimeRouteSnapshot: { ...azure.route, authMode: "api-key" } };
    const erste = await B.reserviere(args, f.deps);
    const alt = f.read();
    const auftrag = { id: "00000000-0000-4000-8000-000000000001", commit: "a".repeat(40),
      datenSha256: "b".repeat(64), betragMicroUsd: 500000, bis: "2026-11-05T13:00:00.000Z" };
    const reserve = await B.redaktionsreserveBuchen(auftrag, f.deps);
    assert.equal(reserve.id, auftrag.id);
    assert.deepEqual(f.read()[B.KEY].calls, alt[B.KEY].calls);
    assert.deepEqual(f.read().testKostenTage, alt.testKostenTage);
    const c = B.vertrag(f.deps.env);
    const stand = B.pruefeBuch(f.read()[B.KEY], c);
    assert.equal(stand.total, 500000 + erste.reserved);
    assert.equal(stand.days["2026-11-05"], stand.total);
    assert.equal(B.tagesstand(f.read()[B.KEY], "2026-11-05", f.deps.env).offenUsd, stand.total / 1e6);
    assert.deepEqual(await B.redaktionsreserveBuchen(auftrag, f.deps), reserve);
    await assert.rejects(B.redaktionsreserveBuchen({ ...auftrag, betragMicroUsd: 1 }, f.deps), /redaktionsreserve-existiert/);
    for (let n = 0; n < 6; n++) await B.reserviere(args, f.deps);
    await assert.rejects(B.reserviere(args, f.deps), /grenze-erreicht/);
    f.advance(24 * 60 * 60 * 1000);
    await B.reserviere(args, f.deps);
    const folgetag = B.pruefeBuch(f.read()[B.KEY], c);
    assert.equal(folgetag.days["2026-11-05"], 500000 + 7 * erste.reserved);
    assert.equal(folgetag.days["2026-11-06"], erste.reserved);
    assert.equal(folgetag.total, 500000 + 8 * erste.reserved);
  });
  await test("Redaktionsreserve ohne bestätigten Schreibausgang und ohne Betriebspuffer stoppt", async () => {
    const azure = { ...CONTRACT, dailyLimitUsd: 2, totalLimitUsd: 60, route: { ...CONTRACT.route, model: "gpt-5-mini-eu" } };
    const f = fixture(azure);
    const args = { ...ARGS, model: azure.route.model, runtimeRouteSnapshot: { ...azure.route, authMode: "api-key" } };
    const auftrag = { id: "00000000-0000-4000-8000-000000000001", commit: "a".repeat(40),
      datenSha256: "b".repeat(64), betragMicroUsd: 500000, bis: "2026-11-05T13:00:00.000Z" };
    await B.reserviere(args, f.deps);
    const alt = f.read();
    f.fail = true;
    await assert.rejects(B.redaktionsreserveBuchen(auftrag, f.deps), /CAS unknown/);
    assert.deepEqual(f.read(), alt);
    f.fail = false;
    await assert.rejects(B.redaktionsreserveBuchen({ ...auftrag, id: [auftrag.id] }, f.deps), /redaktionsreserve-ungueltig/);
    const spaeter = { ...f.deps, storage: { mutateAuthStore(change) {
      f.advance(60 * 60 * 1000 - 20_000);
      return f.storage.mutateAuthStore(change);
    } } };
    await assert.rejects(B.redaktionsreserveBuchen(auftrag, spaeter), /redaktionsreserve-ablauf-zu-nah/);
    assert.deepEqual(f.read(), alt);
    f.advance(-60 * 60 * 1000 + 20_000);
    for (let n = 0; n < 5; n++) await B.reserviere(args, f.deps);
    await assert.rejects(B.redaktionsreserveBuchen(auftrag, f.deps), /redaktionsreserve-betriebspuffer/);
    assert.equal(f.read()[B.KEY].redaktionsAbnahme, undefined);
    await assert.rejects(B.redaktionsreserveBuchen({ ...auftrag, betragMicroUsd: 500001 }, f.deps), /redaktionsreserve-ungueltig/);
    const op = require("./ops/redaktionsreserve");
    await assert.rejects(op.lauf({ schreiben: true, env: f.deps.env, storage: f.storage }), /supabase/);
  });
  await test("Deckel-Rückweg nach Ablauf erhält historische Reserve und ursprünglichen Vertragshash", async () => {
    const D = require("../lib/helmut/betriebskosten-deckel");
    const azure = { ...CONTRACT, dailyLimitUsd: 2, totalLimitUsd: 60,
      route: { ...CONTRACT.route, model: "gpt-5-mini-eu" } };
    const f = fixture(azure);
    const args = { ...ARGS, model: azure.route.model, runtimeRouteSnapshot: { ...azure.route, authMode: "api-key" } };
    const ticket = await B.reserviere(args, f.deps);
    await B.abschliessen(ticket, await f.receipt(ticket), f.deps);
    await B.redaktionsreserveBuchen({ id: "00000000-0000-4000-8000-000000000001", commit: "a".repeat(40),
      datenSha256: "b".repeat(64), betragMicroUsd: 500000, bis: "2026-11-05T13:00:00.000Z" }, f.deps);
    const alt = f.read()[B.KEY];
    const kleiner = D.vertragMitDeckeln(alt.contract, { dailyLimitUsd: 1, totalLimitUsd: 30 });
    assert.throws(() => D.revisioniere(alt, kleiner, { heruntersetzen: true, jetzt: +f.deps.now() }),
      /redaktionsabnahme-in-flug/);
    f.advance(60 * 60 * 1000);
    const neu = D.revisioniere(alt, kleiner, { heruntersetzen: true, jetzt: +f.deps.now() }).book;
    assert.deepEqual(neu.redaktionsAbnahme, alt.redaktionsAbnahme);
    assert.deepEqual(neu.calls, alt.calls);
    assert.equal(B.pruefeBuch(neu, kleiner).total, alt.bound);
  });
  await test("Belegter Anbieter-HTTP-Fehler bleibt als Ursache erhalten; Reserve bleibt gebunden", async () => {
    const ai = require("../lib/helmut/ai"), storage = require("../lib/helmut/storage");
    const https = require("node:https"), control = require("../lib/helmut/anbieter-steuerung");
    const oldEnv = { ...process.env };
    const old = { mutate: storage.mutateAuthStore, profiles: storage.listFullProfiles,
      reserve: storage.reserveLlmCall, canSpend: storage.canSpendLlmForTenant,
      record: storage.recordLlmUsage, control: control.steuerungAktiv, request: https.request };
    const f = fixture();
    try {
      Object.assign(process.env, f.deps.env, { AZURE_OPENAI_KEY: "offline",
        AZURE_OPENAI_ENDPOINT: "https://offline.openai.azure.com",
        AZURE_OPENAI_DEPLOYMENT: CONTRACT.route.model });
      storage.mutateAuthStore = f.storage.mutateAuthStore;
      storage.listFullProfiles = f.storage.listFullProfiles;
      storage.reserveLlmCall = async () => ({ allowed: true });
      storage.canSpendLlmForTenant = async () => ({ allowed: true });
      control.steuerungAktiv = () => false;
      storage.recordLlmUsage = async (info, { serviceTicket } = {}) => {
        const row = storage.buildLlmUsageRecord(info, { serviceTicket,
          id: B.nutzungsIdFuerProtokoll(serviceTicket, info.usage, info.providerResponseId) });
        await f.storage.mutateAuthStore(auth => { auth.llmUsage.push(row); });
        return { ...row, _ablage: { blob: true } };
      };
      https.request = (_url, _options, callback) => {
        const req = new EventEmitter();
        req.write = () => {};
        req.destroy = () => {};
        req.end = () => setImmediate(() => {
          const res = new EventEmitter();
          res.statusCode = 500;
          res.complete = true;
          res.setEncoding = () => {};
          callback(res);
          res.emit("data", "synthetische Anbieterstoerung");
          res.emit("end");
        });
        return req;
      };
      let gefangen = null;
      try { await ai.requestStructuredJson("synthetische Eingabe", {}, META); }
      catch (error) { gefangen = error; }
      assert.equal(gefangen?.code, "BETRIEBSKOSTEN_UNKNOWN");
      assert.equal(gefangen?.anbieterHttp, "Azure HTTP 500");
      const buch = f.read();
      const call = Object.values(buch[B.KEY].calls)[0];
      assert.equal(call.status, "ungeklaert");
      assert.equal(buch[B.KEY].bound, call.reserved, "Volle Reserve bleibt gebunden");
      const beleg = buch.llmUsage.find(e => e.callType === "lageBriefing");
      assert.equal(beleg.error, "Azure HTTP 500");
      assert.equal(beleg.promptTokens, "unknown");
    } finally {
      storage.mutateAuthStore = old.mutate;
      storage.listFullProfiles = old.profiles;
      storage.reserveLlmCall = old.reserve;
      storage.canSpendLlmForTenant = old.canSpend;
      storage.recordLlmUsage = old.record;
      control.steuerungAktiv = old.control;
      https.request = old.request;
      for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
      Object.assign(process.env, oldEnv);
    }
  });
  await test("Ohne bestaetigten Kostenstand bleibt ein HTTP-Fehler eine unklare Buchung", async () => {
    const ai = require("../lib/helmut/ai"), storage = require("../lib/helmut/storage");
    const https = require("node:https"), control = require("../lib/helmut/anbieter-steuerung");
    const oldEnv = { ...process.env };
    const old = { mutate: storage.mutateAuthStore, profiles: storage.listFullProfiles,
      reserve: storage.reserveLlmCall, canSpend: storage.canSpendLlmForTenant,
      record: storage.recordLlmUsage, control: control.steuerungAktiv, request: https.request };
    const f = fixture();
    const originalMutate = f.storage.mutateAuthStore;
    let mutationen = 0;
    f.storage.mutateAuthStore = (change, options) => {
      mutationen += 1;
      if (mutationen === 3) return Promise.reject(new Error("CAS unknown"));
      return originalMutate(change, options);
    };
    try {
      Object.assign(process.env, f.deps.env, { AZURE_OPENAI_KEY: "offline",
        AZURE_OPENAI_ENDPOINT: "https://offline.openai.azure.com",
        AZURE_OPENAI_DEPLOYMENT: CONTRACT.route.model });
      storage.mutateAuthStore = f.storage.mutateAuthStore;
      storage.listFullProfiles = f.storage.listFullProfiles;
      storage.reserveLlmCall = async () => ({ allowed: true });
      storage.canSpendLlmForTenant = async () => ({ allowed: true });
      control.steuerungAktiv = () => false;
      storage.recordLlmUsage = async (info, { serviceTicket } = {}) => {
        const row = storage.buildLlmUsageRecord(info, { serviceTicket,
          id: B.nutzungsIdFuerProtokoll(serviceTicket, info.usage, info.providerResponseId) });
        await f.storage.mutateAuthStore(auth => { auth.llmUsage.push(row); });
        return { ...row, _ablage: { blob: true } };
      };
      https.request = (_url, _options, callback) => {
        const req = new EventEmitter();
        req.write = () => {};
        req.destroy = () => {};
        req.end = () => setImmediate(() => {
          const res = new EventEmitter();
          res.statusCode = 500;
          res.complete = true;
          res.setEncoding = () => {};
          callback(res);
          res.emit("data", "synthetische Anbieterstoerung");
          res.emit("end");
        });
        return req;
      };
      let gefangen = null;
      try { await ai.requestStructuredJson("synthetische Eingabe", {}, META); }
      catch (error) { gefangen = error; }
      assert.equal(gefangen?.code, "BETRIEBSKOSTEN_UNKNOWN");
      assert.equal(gefangen?.reserveGebunden, false);
      assert.equal(gefangen?.anbieterHttp, undefined);
      const buch = f.read();
      const call = Object.values(buch[B.KEY].calls)[0];
      assert.equal(mutationen, 3);
      assert.equal(call.status, "reserviert", "Unbestaetigter Kostenstand bleibt ungeklaert/reserviert");
      assert.equal(buch[B.KEY].bound, call.reserved);
    } finally {
      storage.mutateAuthStore = old.mutate;
      storage.listFullProfiles = old.profiles;
      storage.reserveLlmCall = old.reserve;
      storage.canSpendLlmForTenant = old.canSpend;
      storage.recordLlmUsage = old.record;
      control.steuerungAktiv = old.control;
      https.request = old.request;
      for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
      Object.assign(process.env, oldEnv);
    }
  });
  console.log(`${count}/${count} Betriebskosten-Gruppen bestanden. Ausschliesslich offline.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
