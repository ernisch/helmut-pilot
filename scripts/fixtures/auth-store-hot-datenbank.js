"use strict";

// Nur auf dem isolierten PostgreSQL-Testserver. Die Werte werden deterministisch
// erzeugt und enthalten keine Produktionsdaten. EXPLAIN führt den Patch aus.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const budget = require("../../lib/helmut/betriebskosten-budget");
const dir = path.join(__dirname, "../../supabase/migrations");
const migration = "20261208021707_auth_store_hot_columns.sql";
const transportMigration = "20261217103000_auth_cas_raw_request.sql";
const sql = name => fs.readFileSync(path.join(dir, name), "utf8");
const quote = value => `'${String(value).replace(/'/g, "''")}'`;
const json = value => `${quote(JSON.stringify(value))}::json`;
const guard = { reason: "betriebskosten-auftragsausgang-ungeklaert", kiNichtGesendet: true };

function walProbe(psql) {
  const alt = "lastprobe-v1-auth", neu = "lastprobe-v2-auth";
  psql(`with fixture as (
    select jsonb_build_object(
      'llmUsage', (select jsonb_agg(jsonb_build_object('id', g, 'history', (
        select string_agg(md5('usage:' || g || '/' || x), '' order by x) from generate_series(1,28) x
      )) order by g) from generate_series(1,5000) g),
      'betriebskostenBudget', jsonb_build_object('journal', (select string_agg(md5('budget:' || x), '' order by x)
        from generate_series(1,50000) x)),
      'archiv', (select string_agg(md5('cold:' || x), '' order by x) from generate_series(1,58000) x)
    ) as data
  ) insert into public.helmut_store(id, data) select ids.id, fixture.data
  from fixture cross join (values (${quote(alt)}),(${quote(neu)})) ids(id)`);
  const bytes = Number(psql(`select octet_length(data::text) from public.helmut_store where id=${quote(alt)}`));
  assert.ok(bytes > 7_900_000 && bytes < 8_500_000, `Fixture muss ungefähr 8 MB groß sein: ${bytes}`);
  const splitWal = JSON.parse(psql(`explain (analyze, wal, format json) select id
    from public.helmut_auth_cas_patch_v2(${quote(neu)}, null, ${quote(randomUUID())}, '{}'::jsonb, '{}'::text[])`))[0].Plan["WAL Bytes"];
  assert.ok(splitWal > 0);
  const coldHash = psql(`select md5(data::text) from public.helmut_store where id=${quote(neu)}`);
  const metrics = [];
  for (const [field, column, jsonPath] of [["llmUsage", "llm_usage", "{0,testSeq}"],
    ["betriebskostenBudget", "betriebskosten_budget", "{testSeq}"]]) {
    const result = [];
    for (const [version, id] of [["v1", alt], ["v2", neu]]) {
      const writes = [];
      for (let step = 1; step <= 3; step++) {
        const statement = `with stand as materialized (select auth_revision, ${column}
            from public.helmut_auth_store_v2 where id=${quote(id)})
          select r.id from stand cross join lateral public.helmut_auth_cas_patch_${version}(
            ${quote(id)}, stand.auth_revision, ${quote(randomUUID())},
            jsonb_build_object(${quote(field)}, jsonb_set(stand.${column}, ${quote(jsonPath)}, '${step}'::jsonb)),
            '{}'::text[]) r`;
        const plan = JSON.parse(psql(`explain (analyze, wal, format json) ${statement}`))[0].Plan;
        assert.equal(plan["Actual Rows"], 1);
        assert.ok(plan["WAL Bytes"] > 0);
        writes.push(plan["WAL Bytes"]);
      }
      result.push(Math.round(writes.reduce((sum, n) => sum + n, 0) / writes.length));
    }
    const [vorher, nachher] = result;
    assert.ok(nachher < vorher * 0.8, `${field}: WAL vorher ${vorher}, nachher ${nachher}`);
    metrics.push({ feld: field, vorher, nachher });
    assert.equal(psql(`select md5(data::text) from public.helmut_store where id=${quote(neu)}`), coldHash);
  }
  assert.equal(psql(`select (a.data - '_authStoreRevision') = (b.data - '_authStoreRevision')
    from public.helmut_auth_store_v2 a, public.helmut_auth_store_v2 b where a.id=${quote(alt)} and b.id=${quote(neu)}`), "t");
  console.log(`PASS PostgreSQL-WAL: ${JSON.stringify({ fixtureBytes: bytes, erstmaligeTrennung: splitWal, mittelwertAusDrei: metrics })}`);
  return neu;
}

async function pruefeKostenbuch(psql) {
  const id = "kostenprobe-auth";
  const read = () => JSON.parse(psql(`select data::text from public.helmut_auth_store_v2 where id=${quote(id)}`));
  psql(`insert into public.helmut_store(id,data) values (${quote(id)}, '{"llmUsage":[], "anderesFeld":{"bleibt":true}}')`);
  let antwortVerloren = false;
  const store = {
    listFullProfiles: async () => [{ id: "synthetisch" }],
    async mutateAuthStore(change) {
      const before = read(), next = structuredClone(before);
      const result = await change(next);
      const delta = Object.fromEntries(Object.entries(next).filter(([field, value]) => field !== "_authStoreRevision"
        && JSON.stringify(value) !== JSON.stringify(before[field])));
      const patch = { p_id: id, p_expected_revision: before._authStoreRevision ?? null,
        p_new_revision: randomUUID(), p_set: delta, p_remove: [] };
      assert.equal(psql(`select count(*) from public.helmut_auth_cas_patch_v3(${json(patch)})`), "1");
      if (antwortVerloren) { antwortVerloren = false; throw Error("synthetischer Antwortverlust nach Commit"); }
      return result;
    }
  };
  const vertrag = { version: 1, profileId: "synthetisch", startsAt: "2026-01-01T00:00:00.000Z",
    dailyLimitUsd: 1, totalLimitUsd: 1,
    route: { provider: "azure", responsesUrl: "https://offline.openai.azure.com/openai/v1/responses", model: "gpt-5-mini" } };
  let now = new Date("2026-02-13T12:00:00Z");
  const providerUsage = { input_tokens: 100, output_tokens: 20, total_tokens: 120 };
  const deps = { storage: store, now: () => now, providerUsage, env: { [budget.ENV]: JSON.stringify(vertrag) } };
  const args = runId => ({ model: vertrag.route.model, maxOutputTokens: 3000, actualRequestHash: "a".repeat(64),
    runtimeRouteSnapshot: { ...vertrag.route, authMode: "api-key" },
    meta: { politicianId: null, callType: "understanding", pipelineStep: "understanding",
      betriebskostenProfileId: vertrag.profileId, runId } });
  const lauf = args(randomUUID());
  const offen = await budget.reserviere(lauf, deps); // simulierter Modellstart, danach Prozessabbruch
  await assert.rejects(budget.reserviere({ ...lauf, actualRequestHash: "b".repeat(64) }, deps), guard);
  assert.equal(read()[budget.KEY].calls[offen.id].status, "reserviert");
  const unbestaetigt = args(randomUUID());
  antwortVerloren = true;
  await assert.rejects(budget.reserviere(unbestaetigt, deps), { reason: "betriebskosten-reservierung-unbestaetigt" });
  await assert.rejects(budget.reserviere(unbestaetigt, deps), guard);
  const fertig = await budget.reserviere(args(randomUUID()), deps);
  await budget.reserviere(args(randomUUID()), deps);
  assert.equal(Object.keys(read()[budget.KEY].calls).length, 4);
  await assert.rejects(budget.reserviere(args(randomUUID()), deps), { reason: "betriebskosten-grenze-erreicht" });
  now = new Date("2026-02-14T12:00:00Z");
  await assert.rejects(budget.reserviere(args(randomUUID()), deps), { reason: "betriebskosten-grenze-erreicht" });
  const beleg = { id: "synthetischer-nutzungsbeleg", model: fertig.model, createdAt: fertig.createdAt,
    promptTokens: 100, completionTokens: 20, totalTokens: 120, runId: fertig.runId, callType: fertig.callType,
    politicianId: fertig.politicianId };
  const bound = read()[budget.KEY].bound;
  await store.mutateAuthStore(auth => { auth.llmUsage.push(beleg); });
  await budget.abschliessen(fertig, { ...beleg, _ablage: { blob: true } }, deps);
  const nachAbrechnung = read();
  await budget.abschliessen(fertig, { ...beleg, _ablage: { blob: true } }, deps);
  const stand = read();
  assert.deepEqual(stand[budget.KEY], nachAbrechnung[budget.KEY]);
  assert.equal(stand[budget.KEY].bound, bound - fertig.reserved + budget.kosten(100, 20));
  assert.equal(stand[budget.KEY].calls[fertig.id].usageReceiptId, beleg.id);
  assert.equal(stand[budget.KEY].calls[offen.id].reserved, offen.reserved);
  assert.deepEqual(stand.llmUsage, [beleg]);
  assert.deepEqual(stand.anderesFeld, { bleibt: true });
  console.log("PASS Budget über v3-Transport und unveränderten atomaren v2-CAS: Tages- und Gesamtgrenze, einmalige Abrechnung, Abbruch und Antwortverlust ohne zweite Reservierung");
}

async function pruefeErstanlage({ base, storage }) {
  const { attachSnapshot, writeConditional } = require("../../lib/helmut/auth-store-cas");
  const rowId = "op03-erstschreiben-auth";
  const target = `${base}|${rowId}`;
  const absent = () => attachSnapshot({ users: [] }, { exists: false, revision: null, target });
  const a = absent(), b = absent();
  const options = { request: storage.supabaseRequest, rowId, target };
  const winner = await writeConditional(a, options);
  await assert.rejects(writeConditional(b, options), { code: "AUTH_STORE_CONFLICT" });
  const persisted = await storage.supabaseRequest(`/rest/v1/helmut_store?id=eq.${rowId}&select=id,revision:data-%3E%3E_authStoreRevision`);
  assert.deepEqual(persisted, [{ id: rowId, revision: winner._authStoreRevision }]);
  console.log("PASS Auth-Erstanlage über PostgREST: bestätigte Dublette bewahrt den gespeicherten Stand");
}

async function pruefeSitzungstrennung() {
  const accounts = require("../../lib/helmut/accounts");
  const fixture = id => ({ email: `${id}@op03.fixture.invalid`, name: `Lokales Mandat ${id}`,
    politicianId: `synthetik-${id}`, role: "abgeordneter", active: true });
  const [a, b] = await Promise.all(["op03-a", "op03-b"].map(id => accounts.createUser(fixture(id))));
  const [sessionA, sessionB] = await Promise.all([a, b].map(account => accounts.createSession(account.id)));
  const beforeA = await accounts.resolveSession(sessionA.token);
  const beforeB = await accounts.resolveSession(sessionB.token);
  assert.equal(beforeA?.user.politicianId, a.politicianId);
  assert.equal(beforeB?.user.politicianId, b.politicianId);
  assert.notEqual(beforeA.user.id, beforeB.user.id);
  await accounts.destroyUserSessions(a.id);
  assert.equal(await accounts.resolveSession(sessionA.token), null);
  const afterB = await accounts.resolveSession(sessionB.token);
  assert.deepEqual(afterB, beforeB);
  console.log("PASS Zwei v2-Konten: kontoweiter Sitzungswiderruf erhält die Sitzung und Zuordnung des anderen Mandats");
}

async function pruefeRest({ base }) {
  const storagePath = require.resolve("../../lib/helmut/storage");
  const previous = require.cache[storagePath], flag = process.env.HELMUT_AUTH_PATCH_V1;
  delete require.cache[storagePath];
  process.env.HELMUT_AUTH_PATCH_V1 = "on";
  const storage = require(storagePath), transport = globalThis.fetch;
  let loseReply = false, v3Writes = 0, schreibversuche = 0;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, new URL(base).origin);
    if (["POST", "PATCH"].includes(options?.method)) schreibversuche++;
    const result = await transport(input, options);
    if (url.pathname === "/rest/v1/rpc/helmut_auth_cas_patch_v3") {
      v3Writes++;
      if (loseReply) { assert.equal(result.status, 200); await result.text(); throw Error("Antwortverlust nach v3-Commit"); }
    }
    return result;
  };
  try {
    const start = await storage.readAuthStore();
    await storage.mutateAuthStoreScoped(["llmUsage", "testKostenAuftrag"], s => { s.llmUsage.unshift({ id: "v2-rest" }); });
    assert.equal(v3Writes, 1);
    assert.equal((await storage.readAuthStore({ fields: ["llmUsage"] })).llmUsage[0].id, "v2-rest");
    assert.deepEqual((await storage.readAuthStore()).users, start.users);
    delete process.env.HELMUT_AUTH_PATCH_V1;
    assert.equal((await storage.readAuthStore({ fields: ["llmUsage"] })).llmUsage[0].id, "v2-rest");
    process.env.HELMUT_AUTH_PATCH_V1 = "on";
    loseReply = true;
    const vorher = schreibversuche;
    await assert.rejects(storage.mutateAuthStoreScoped(["llmUsage", "testKostenAuftrag"], s => {
      s.llmUsage.unshift({ id: "v2-rest-antwortverlust" });
    }), /Antwortverlust/);
    assert.equal(v3Writes, 2);
    assert.equal(schreibversuche, vorher + 1, "Unklarer Ausgang darf keinen zweiten Schreibweg versuchen");
    assert.equal((await storage.readAuthStore({ fields: ["llmUsage"] })).llmUsage
      .filter(x => x.id === "v2-rest-antwortverlust").length, 1);
    loseReply = false;
    const [a, b] = await Promise.all([storage.readAuthStore(), storage.readAuthStore()]);
    a.llmUsage.unshift({ id: "v2-nutzung-konkurrierend" });
    b.adminSettings = { ...(b.adminSettings || {}), v2Konkurrierend: true };
    const outcomes = await Promise.allSettled([storage.writeAuthStore(a), storage.writeAuthStore(b)]);
    assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(outcomes.find(r => r.status === "rejected").reason.code, "AUTH_STORE_CONFLICT");
    await pruefeErstanlage({ base, storage });
    const v3Vorher = v3Writes;
    await pruefeSitzungstrennung();
    assert.ok(v3Writes > v3Vorher, "Sitzungstrennung muss den echten v3-Schreibweg nutzen");
  } finally {
    globalThis.fetch = transport;
    if (flag === undefined) delete process.env.HELMUT_AUTH_PATCH_V1; else process.env.HELMUT_AUTH_PATCH_V1 = flag;
    if (previous) require.cache[storagePath] = previous; else delete require.cache[storagePath];
  }
  console.log("PASS Echtes PostgREST: v2-Projektion, direkter v3-JSON-Transport, disjunkte CAS-Konkurrenz und Antwortverlust ohne erneuten Write");
}

async function pruefe({ psql, base }) {
  psql(sql(migration));
  try {
    psql(sql(transportMigration));
    assert.equal(psql(`select count(*) from (values ('anon'),('authenticated')) role(n)
      where has_table_privilege(n,'public.helmut_auth_store_v2','SELECT')
        or has_function_privilege(n,'public.helmut_auth_cas_patch_v2(text,text,uuid,jsonb,text[])','EXECUTE')
        or has_function_privilege(n,'public.helmut_auth_cas_patch_v3(json)','EXECUTE')
        or has_type_privilege(n,'public.helmut_auth_patch_argumente','USAGE')`), "0");
    assert.equal(psql(`select has_table_privilege('service_role','public.helmut_auth_store_v2','SELECT')
      and not has_table_privilege('service_role','public.helmut_auth_store_v2','UPDATE')
      and has_function_privilege('service_role','public.helmut_auth_cas_patch_v2(text,text,uuid,jsonb,text[])','EXECUTE')
      and has_function_privilege('service_role','public.helmut_auth_cas_patch_v3(json)','EXECUTE')
      and has_type_privilege('service_role','public.helmut_auth_patch_argumente','USAGE')`), "t");
    const row = walProbe(psql);
    const snapshot = () => psql(`select md5(data::text) from public.helmut_auth_store_v2 where id=${quote(row)}`);
    const before = snapshot();
    assert.equal(psql(`select count(*) from public.helmut_auth_cas_patch_v1(${quote(row)},null,
      ${quote(randomUUID())},'{"llmUsage":[]}', '{}'::text[])`), "0");
    assert.throws(() => psql(`update public.helmut_store set data='{}' where id=${quote(row)}`));
    assert.equal(psql(`select count(*) from public.helmut_auth_cas_patch_v2(${quote(row)},null,
      ${quote(randomUUID())},'{"archiv":"stale"}', '{}'::text[])`), "0");
    assert.equal(snapshot(), before);
    await pruefeKostenbuch(psql);
    psql(`insert into public.helmut_store(id, data) values ('nullprobe-auth', '{"llmUsage":[], "betriebskostenBudget":{}}')`);
    const probe = { p_id: "nullprobe-auth", p_expected_revision: null, p_new_revision: randomUUID(),
      p_set: { betriebskostenBudget: null }, p_remove: ["llmUsage"] };
    for (const invalid of [{ ...probe, p_remove: [null] }, { ...probe, p_remove: ["betriebskostenBudget"] },
      { ...probe, p_set: { _authStoreRevision: null } }, { ...probe, p_id: "fremde-zeile" }]) {
      assert.throws(() => psql(`select id from public.helmut_auth_cas_patch_v3(${json(invalid)})`));
    }
    const doppelt = JSON.stringify(probe).replace('"p_expected_revision":null', '"p_id":"nullprobe-auth"');
    assert.throws(() => psql(`select id from public.helmut_auth_cas_patch_v3(${quote(doppelt)}::json)`));
    assert.throws(() => psql(`select id from public.helmut_auth_cas_patch_v3(${json({ ...probe, p_expected_revision: 0 })})`));
    assert.equal(psql(`select id from public.helmut_auth_cas_patch_v3(${json(probe)})`), probe.p_id);
    assert.equal(psql(`select count(*) from public.helmut_auth_cas_patch_v3(${json(probe)})`), "0");
    const nullable = JSON.parse(psql("select data::text from public.helmut_auth_store_v2 where id='nullprobe-auth'"));
    assert.equal(Object.hasOwn(nullable, "llmUsage"), false);
    assert.equal(nullable.betriebskostenBudget, null);
    if (base) await pruefeRest({ base });
    const kostenHash = psql("select md5(data::text) from public.helmut_auth_store_v2 where id='kostenprobe-auth'");
    psql(sql(`rollback_${transportMigration}`));
    assert.equal(psql("select to_regprocedure('public.helmut_auth_cas_patch_v3(json)') is null"), "t");
    assert.equal(psql("select to_regtype('public.helmut_auth_patch_argumente') is null"), "t");
    assert.equal(psql("select md5(data::text) from public.helmut_auth_store_v2 where id='kostenprobe-auth'"), kostenHash);
    psql(sql(`rollback_${migration}`));
    assert.equal(psql(`select md5(data::text) from public.helmut_store where id=${quote(row)}`), before);
    assert.equal(psql("select md5(data::text) from public.helmut_store where id='kostenprobe-auth'"), kostenHash);
    assert.equal(psql(`select count(*) from public.helmut_auth_cas_patch_v1(${quote(row)},
      (select data->>'_authStoreRevision' from public.helmut_store where id=${quote(row)}),
      ${quote(randomUUID())},'{}','{}'::text[])`), "1");
  } finally {
    if (psql("select to_regprocedure('public.helmut_auth_cas_patch_v3(json)') is not null") === "t")
      psql(sql(`rollback_${transportMigration}`));
    if (psql("select to_regclass('public.helmut_auth_store_v2') is not null") === "t") psql(sql(`rollback_${migration}`));
  }
  console.log("PASS SQL-Rechte, veraltete Revision, Altpfad-Sperre und hashgleicher Rückweg auf v1");
  return base ? 6 : 3;
}

module.exports = { pruefe };
