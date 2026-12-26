"use strict";

// Isolierter Nachweis des planfenster-bevorzugten DB-Claims (04:30 Berlin mit
// 00:15-Plan): kein Netz, keine Production, kein Schemawechsel. Die Ersatzablage
// bildet die tatsaechlich gesendeten PostgREST-Filter und Conditional-PATCHs nach.
const assert = require("node:assert/strict");
process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_ROLE_KEY = "lokale-claim-attrappe";
const S = require("../lib/helmut/storage");

function ablage(rows) {
  const daten = rows.map(r => ({ attempts: 0, max_attempts: 5, status: "wartend",
    created_at: "2026-11-12T16:00:00.000Z", first_claimed_at: null, ...r }));
  const gesehen = { gets: [], patches: [], rpcs: [] };
  const request = async (url, options = {}) => {
    const u = new URL(url, "http://127.0.0.1:9");
    if (options.method === "PATCH") {
      gesehen.patches.push({ url: u, body: JSON.parse(options.body) });
      const id = (u.searchParams.get("id") || "").replace(/^eq\./, "");
      const row = daten.find(r => r.id === id);
      const bedingung = u.searchParams.get("attempts");
      if (!row || row.status !== "wartend" || bedingung !== `eq.${row.attempts}`) return [];
      Object.assign(row, JSON.parse(options.body));
      return [{ ...row }];
    }
    gesehen.gets.push(u);
    assert.equal(u.searchParams.get("status"), "eq.wartend");
    assert.equal(u.searchParams.get("order"), "priority.asc,due_at.asc,created_at.asc,id.asc");
    const or = u.searchParams.get("or") || "";
    const tag = /freshness_window\.like\.(\d{4}-\d{2}-\d{2})\*/.exec(or)?.[1];
    const typen = /^in\.\((.*)\)$/.exec(u.searchParams.get("job_type") || "")?.[1]
      ?.split(",").map(x => x.replace(/^"|"$/g, ""));
    const due = u.searchParams.get("due_at");
    return daten.filter(r => r.status === "wartend"
      && r.attempts < r.max_attempts
      && (!due?.startsWith("lte.") || Date.parse(r.due_at) <= Date.parse(due.slice(4)))
      && (!typen || typen.includes(r.job_type))
      && (!tag || String(r.freshness_window || "").startsWith(tag) || String(r.last_seen_window || "").startsWith(tag)))
      .sort((a, b) => (a.priority - b.priority) || (Date.parse(a.due_at) - Date.parse(b.due_at))
        || a.id.localeCompare(b.id))
      .slice(0, Number(u.searchParams.get("limit")) || 1)
      .map(r => ({ ...r }));
  };
  const rpc = async (name, params) => {
    gesehen.rpcs.push({ name, params });
    if (params.p_limit === 0) return [];
    assert.fail("Planfenster-Claim darf keinen allgemeinen Claim-RPC ziehen");
  };
  return { request, rpc, gesehen, daten };
}

async function main() {
  const plan = { id: "00000000-0000-4000-8000-000000000011", job_type: "document_understanding",
    freshness_window: "2026-11-12T16Z", priority: 40, due_at: "2026-11-13T00:00:00.000Z",
    payload: { dokumentIds: ["rd-plan"] }, tenant_id: null };
  const utcTag = { id: "00000000-0000-4000-8000-000000000012", job_type: "document_understanding",
    freshness_window: "2026-11-13T16Z", priority: 35, due_at: "2026-11-13T01:00:00.000Z",
    payload: { dokumentIds: ["rd-utc"] }, tenant_id: null };
  const alt = { id: "00000000-0000-4000-8000-000000000013", job_type: "document_understanding",
    freshness_window: "2026-11-11T16Z", priority: 35, due_at: "2026-11-12T00:00:00.000Z",
    payload: { dokumentIds: ["rd-alt"] }, tenant_id: null };
  {
    const a = ablage([alt, utcTag, plan]);
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 1, leaseMs: 300000,
      types: ["document_understanding"], fensterTag: "2026-11-12", request: a.request, rpc: a.rpc });
    assert.equal(r.verfuegbar, true);
    assert.equal(r.auftraege.length, 1);
    assert.equal(r.auftraege[0].id, plan.id,
      "Planfenster (D-1) vor UTC-Tag- und Altjob trotz hoeherer Alarmprioritaet");
    assert.equal(a.daten.find(x => x.id === plan.id).status, "laeuft");
    assert.equal(a.daten.find(x => x.id === plan.id).attempts, 1);
    assert.equal(a.daten.find(x => x.id === utcTag.id).status, "wartend");
    assert.equal(a.daten.find(x => x.id === alt.id).status, "wartend");
    assert.equal(a.gesehen.rpcs.length, 0, "kein Fallback-RPC solange Planfensterkandidaten da sind");
    const patch = a.gesehen.patches[0];
    assert.match(patch.url.searchParams.get("id"), /^eq\./);
    assert.equal(patch.url.searchParams.get("attempts"), "eq.0");
    assert.equal(patch.body.status, "laeuft");
    assert.equal(patch.body.attempts, 1);
    const get = a.gesehen.gets[0];
    assert.match(decodeURIComponent(get.toString()), /freshness_window\.like\.2026-11-12\*/);
    assert.match(decodeURIComponent(get.toString()), /job_type=in\.\("document_understanding"\)/);
  }
  {
    const a = ablage([alt, utcTag]);
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 1, leaseMs: 300000,
      types: ["document_understanding"], fensterTag: "2026-11-12", request: a.request, rpc: a.rpc });
    assert.equal(r.verfuegbar, true);
    assert.equal(r.auftraege.length, 0, "weder UTC-Tag- noch Altjob werden im Planfenster-Claim gezogen");
    assert.equal(a.gesehen.rpcs.length, 1);
    assert.equal(a.gesehen.rpcs[0].name, "helmut_claim_tagesarbeit");
    assert.equal(a.gesehen.rpcs[0].params.p_limit, 0);
    assert.equal(a.gesehen.patches.length, 0);
  }
  {
    const zweiter = { ...plan, id: "00000000-0000-4000-8000-000000000014", priority: 50,
      due_at: "2026-11-13T00:30:00.000Z", payload: { dokumentIds: ["rd-plan-2"] } };
    const a = ablage([plan, zweiter]);
    const original = a.request;
    let ersterPatch = true;
    const request = async (url, options = {}) => {
      if (options.method === "PATCH" && ersterPatch) {
        ersterPatch = false;
        a.gesehen.patches.push({ url: new URL(url, "http://127.0.0.1:9"), body: JSON.parse(options.body) });
        return [];
      }
      return original(url, options);
    };
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 1, leaseMs: 300000,
      types: ["document_understanding"], fensterTag: "2026-11-12", request, rpc: a.rpc });
    assert.equal(r.verfuegbar, true);
    assert.equal(r.auftraege.length, 1);
    assert.equal(r.auftraege[0].id, zweiter.id, "Concurrency-Konflikt ueberspringt belegten Kandidaten");
    assert.equal(a.daten.find(x => x.id === plan.id).status, "wartend");
    assert.equal(a.daten.find(x => x.id === zweiter.id).status, "laeuft");
  }
  console.log("PASS 3 Planfenster-Claim-Gruppen (04:30 Berlin, Planfenster D-1, atomarer PATCH); kein Netz.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
