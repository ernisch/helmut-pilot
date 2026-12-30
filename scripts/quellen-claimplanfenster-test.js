"use strict";

// Isolierter Nachweis des planfenster-bevorzugten DB-Claims (04:30 Berlin mit
// 00:15-Plan): kein Netz, keine Production, kein Schemawechsel. Die Ersatzablage
// bildet die tatsaechlich gesendeten PostgREST-Filter und Conditional-PATCHs nach.
const assert = require("node:assert/strict");
process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_SERVICE_ROLE_KEY = "lokale-claim-attrappe";
const S = require("../lib/helmut/storage");

function ablage(rows, { wartung = null } = {}) {
  const daten = rows.map(r => ({ attempts: 0, max_attempts: 5, status: "wartend",
    created_at: "2026-11-12T16:00:00.000Z", first_claimed_at: null, ...r }));
  const gesehen = { gets: [], patches: [], rpcs: [], order: [] };
  const request = async (url, options = {}) => {
    const u = new URL(url, "http://127.0.0.1:9");
    if (options.method === "PATCH") {
      gesehen.order.push({ art: "patch", id: (u.searchParams.get("id") || "").replace(/^eq\./, "") });
      gesehen.patches.push({ url: u, body: JSON.parse(options.body) });
      const id = (u.searchParams.get("id") || "").replace(/^eq\./, "");
      const row = daten.find(r => r.id === id);
      const bedingung = u.searchParams.get("attempts");
      const marker = u.searchParams.get("payload->>morgenplanTag");
      if (!row || row.status !== "wartend" || bedingung !== `eq.${row.attempts}`) return [];
      if (marker && marker !== `eq.${row.payload.morgenplanTag}`) return [];
      Object.assign(row, JSON.parse(options.body));
      return [{ ...row }];
    }
    gesehen.order.push({ art: "get" });
    gesehen.gets.push(u);
    assert.equal(u.searchParams.get("status"), "eq.wartend");
    assert.equal(u.searchParams.get("order"), "priority.asc,due_at.asc,created_at.asc,id.asc");
    const or = u.searchParams.get("or") || "";
    const teile = (text) => {
      const out = [];
      let tiefe = 0, start = 0;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === "(") tiefe++;
        else if (text[i] === ")") tiefe--;
        else if (text[i] === "," && tiefe === 0) {
          out.push(text.slice(start, i));
          start = i + 1;
        }
      }
      out.push(text.slice(start));
      return out.map(x => x.trim()).filter(Boolean);
    };
    const bedingungPasst = (text, r) => {
      const s = String(text || "").trim();
      if (s.startsWith("and(") && s.endsWith(")"))
        return teile(s.slice(4, -1)).every(t => bedingungPasst(t, r));
      if (s.startsWith("or(") && s.endsWith(")"))
        return teile(s.slice(3, -1)).some(t => bedingungPasst(t, r));
      if (s.startsWith("(") && s.endsWith(")"))
        return teile(s.slice(1, -1)).some(t => bedingungPasst(t, r));
      const wert = (feld) => r[feld] == null ? null : String(r[feld]);
      let m;
      if ((m = /^([a-z_][a-z0-9_]*)\.like\.(.*)\*$/.exec(s)))
        return String(wert(m[1]) ?? "").startsWith(m[2]);
      if ((m = /^([a-z_][a-z0-9_]*)\.is\.null$/.exec(s))) return wert(m[1]) == null;
      if ((m = /^([a-z_][a-z0-9_]*)\.(?:eq|neq)\.(.*)$/.exec(s))) {
        const istGleich = wert(m[1]) === m[2];
        return s.includes(".neq.") ? !istGleich : istGleich;
      }
      assert.fail(`Unbekannte PostgREST-Bedingung im Testtreiber: ${s}`);
    };
    const typen = /^in\.\((.*)\)$/.exec(u.searchParams.get("job_type") || "")?.[1]
      ?.split(",").map(x => x.replace(/^"|"$/g, ""));
    const prioritaeten = /^in\.\((.*)\)$/.exec(u.searchParams.get("priority") || "")?.[1]
      ?.split(",").map(Number);
    const due = u.searchParams.get("due_at");
    const marker = u.searchParams.get("payload->>morgenplanTag");
    return daten.filter(r => r.status === "wartend"
      && r.attempts < r.max_attempts
      && (!due?.startsWith("lte.") || Date.parse(r.due_at) <= Date.parse(due.slice(4)))
      && (!typen || typen.includes(r.job_type))
      && (!prioritaeten || prioritaeten.includes(Number(r.priority)))
      && (!marker || marker === `eq.${r.payload.morgenplanTag}`)
      && (!or || bedingungPasst(or, r)))
      .sort((a, b) => (a.priority - b.priority) || (Date.parse(a.due_at) - Date.parse(b.due_at))
        || a.id.localeCompare(b.id))
      .slice(0, Number(u.searchParams.get("limit")) || 1)
      .map(r => ({ ...r }));
  };
  const rpc = async (name, params) => {
    gesehen.order.push({ art: "rpc", name, params });
    gesehen.rpcs.push({ name, params });
    if (params.p_limit === 0) {
      if (wartung instanceof Error) throw wartung;
      if (typeof wartung === "function") wartung(daten);
      return [];
    }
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
    assert.equal(a.gesehen.rpcs.length, 1);
    assert.equal(a.gesehen.rpcs[0].params.p_limit, 0);
    assert.deepEqual(a.gesehen.order.map(x => x.art), ["rpc", "get", "patch"],
      "Wartung laeuft immer vor Kandidatenlesen und Claim");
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
    const a = ablage([plan], { wartung: Error("wartung-kaputt") });
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 1, leaseMs: 300000,
      types: ["document_understanding"], fensterTag: "2026-11-12", request: a.request, rpc: a.rpc });
    assert.equal(r.verfuegbar, false);
    assert.equal(r.auftraege.length, 0);
    assert.match(r.grund, /wartung-kaputt/);
    assert.equal(a.gesehen.gets.length, 0, "Wartungsfehler stoppt vor jedem Kandidatenlesen");
    assert.equal(a.gesehen.patches.length, 0);
  }
  {
    const abgelaufen = { ...plan, id: "00000000-0000-4000-8000-000000000015", priority: 60,
      freshness_window: "2026-11-12T00Z", status: "laeuft",
      lease_expires_at: "2026-11-13T03:00:00.000Z" };
    const a = ablage([plan, abgelaufen], { wartung: daten => {
      for (const row of daten) {
        if (row.status === "laeuft" && Date.parse(row.lease_expires_at) < Date.parse("2026-11-13T03:30:00.000Z")) {
          row.status = "wartend"; row.lease_owner = null; row.lease_expires_at = null;
        }
      }
    } });
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 1, leaseMs: 300000,
      types: ["document_understanding"], fensterTag: "2026-11-12", request: a.request, rpc: a.rpc });
    assert.equal(r.verfuegbar, true);
    assert.equal(r.auftraege.length, 1);
    assert.equal(r.auftraege[0].id, plan.id);
    assert.equal(a.daten.find(x => x.id === abgelaufen.id).status, "wartend",
      "abgelaufene Lease wird auch bei vorhandenem Kandidaten bereinigt");
    assert.equal(a.gesehen.order[0].art, "rpc");
  }
  {
    const zweiter = { ...plan, id: "00000000-0000-4000-8000-000000000016", priority: 50,
      due_at: "2026-11-13T00:30:00.000Z", payload: { dokumentIds: ["rd-plan-2"] } };
    const a = ablage([plan, zweiter]);
    let patches = 0;
    const request = async (url, options = {}) => {
      const antwort = await a.request(url, options);
      if (options.method === "PATCH" && ++patches === 2) throw Error("zweiter-patch-antwort-verloren");
      return antwort;
    };
    const P = require("../lib/helmut/scalable-pipeline");
    const bearbeitet = [];
    let claims = 0;
    const bilanz = await P.arbeite({ env: { HELMUT_SCALABLE_PIPELINE: "on" },
      owner: "worker-0430", types: ["document_understanding"], stapel: 2,
      deps: { klassen: { belege: async () => ({ erlaubt: true, slot: "isoliert" }), gebeFrei: async () => {} },
        claim: async args => {
          claims++;
          const r = await S.jobQueueClaimPlanfenster({ ...args, fensterTag: "2026-11-12", request, rpc: a.rpc });
          assert.equal(r.verfuegbar, true, "Teilerfolg darf nicht verworfen werden");
          assert.deepEqual(r.auftraege.map(x => x.id), [plan.id]);
          assert.match(r.warnung, /zweiter-patch-antwort-verloren/);
          return r;
        },
        handler: { document_understanding: async job => { bearbeitet.push(job.id); return { ok: true }; } },
        finish: async ({ id }) => {
          a.daten.find(row => row.id === id).status = "erledigt";
          return { verfuegbar: true, uebernommen: true, neuerStatus: "erledigt" };
        } }
    });
    assert.deepEqual(bearbeitet, [plan.id]);
    assert.equal(claims, 1, "kein neuer Claim nach unbestätigter Antwort");
    assert.equal(bilanz.verfuegbar, false);
    assert.equal(bilanz.claimAusgangUnbestaetigt, 1);
    assert.equal(bilanz.grund, "claim-ausgang-unbestaetigt");
    assert.equal(bilanz.reserviert, 1);
    assert.equal(bilanz.erledigt, 1);
    assert.equal(a.daten.find(x => x.id === zweiter.id).status, "laeuft");
    assert.equal(a.daten.find(x => x.id === zweiter.id).attempts, 1);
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
  {
    const wiederfund = { ...plan, id: "00000000-0000-4000-8000-000000000017",
      payload: { ...plan.payload, morgenplanTag: "2026-11-13" } };
    const altSelbesFenster = { ...plan, priority: 35, quellen_prioritaet_tag: "2026-11-12",
      due_at: "2026-11-12T08:00:00.000Z" };
    const a = ablage([altSelbesFenster, wiederfund]);
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 1, types: ["document_understanding"],
      fensterTag: "2026-11-12", morgenplanTag: "2026-11-13", request: a.request, rpc: a.rpc });
    assert.deepEqual(r.auftraege.map(x => x.id), [wiederfund.id]);
    assert.equal(a.daten.find(x => x.id === altSelbesFenster.id).attempts, 0);
    assert.equal(a.gesehen.patches[0].url.searchParams.get("payload->>morgenplanTag"), "eq.2026-11-13");
  }
  {
    // Belegter Störfall 30.12.2026: Das Beobachtungsfenster liegt im Planfenster
    // (29.12UTC), der Prioritätstag und der Morgenplan zeigen aber auf den
    // Folgetag (30.12). Der Handler verweigert diesen gebundenen Pflichtauftrag
    // wegen prioritaetTag !== fenster.slice(0,10); der Claim darf ihn deshalb
    // nicht im Pflichtanalysefenster ziehen und alle 15 Minuten erneut
    // zurückstellen lassen. Erst der normale Tagespfad bearbeitet ihn.
    const gestoert = { ...plan, id: "00000000-0000-4000-8000-000000000018",
      freshness_window: "2026-12-28T16Z", last_seen_window: "2026-12-29T16Z",
      priority: 50, due_at: "2026-12-30T00:15:34.000Z", last_error: null,
      payload: { dokumentIds: ["rd-gestoert"], morgenplanTag: "2026-12-30" },
      quellen_prioritaet_tag: "2026-12-30",
      created_at: "2026-12-29T00:15:34.000Z", first_due_at: "2026-12-29T00:15:34.000Z" };
    const gueltig = { ...gestoert, id: "00000000-0000-4000-8000-000000000019",
      payload: { dokumentIds: ["rd-gueltig"], morgenplanTag: "2026-12-30" },
      quellen_prioritaet_tag: "2026-12-29" };
    const jetzt = Date.parse("2026-12-30T00:20:00.000Z");
    const a = ablage([gestoert, gueltig]);
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0115", limit: 2, leaseMs: 300000,
      types: ["document_understanding"], fensterTag: "2026-12-29", morgenplanTag: "2026-12-30",
      now: () => jetzt, request: a.request, rpc: a.rpc });
    assert.equal(r.verfuegbar, true);
    assert.deepEqual(r.auftraege.map(x => x.id), [gueltig.id],
      "Altfenster mit heutigem Prioritätstag wird nicht erneut im Pflichtanalysefenster gezogen");
    const gestoertNachher = a.daten.find(x => x.id === gestoert.id);
    assert.equal(gestoertNachher.status, "wartend");
    assert.equal(gestoertNachher.attempts, 0);
    assert.equal(gestoertNachher.last_error, null);
    assert.equal(gestoertNachher.due_at, gestoert.due_at,
      "Der Claim verändert weder Fälligkeit noch Versuch des nicht gebundenen Altfensters");
    assert.deepEqual(a.gesehen.patches.map(p => p.url.searchParams.get("id")),
      ["eq." + gueltig.id]);
    const get = a.gesehen.gets[0];
    assert.match(decodeURIComponent(get.toString()), /quellen_prioritaet_tag\.eq\.2026-12-29/);
    assert.match(decodeURIComponent(get.toString()), /priority=in\.\(35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,55\)/);
  }
  {
    // Wartung und Auswahl benötigen je 2 s. Vor dem Schnitt bleiben höchstens
    // drei der zehn erfolgreichen PATCHes möglich. Die bestätigten Zeilen
    // gehen zurück, ohne einen vierten PATCH oder eine weitere Lease zu starten.
    let zeit = Date.parse("2026-11-13T03:30:00Z");
    const a = ablage(Array.from({ length: 10 }, (_, n) => ({ ...plan,
      id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` })));
    const deadlineMs = zeit + 10050;
    const langsam = fn => async (...args) => {
      const optionen = args.at(-1);
      assert(optionen.timeoutMs >= 2000 && optionen.timeoutMs <= deadlineMs - zeit);
      zeit += 2000;
      return fn(...args);
    };
    const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 10, types: ["document_understanding"],
      fensterTag: "2026-11-12", now: () => zeit, deadlineMs, request: langsam(a.request), rpc: langsam(a.rpc) });
    assert.equal(r.verfuegbar, true);
    assert.equal(r.auftraege.length, 3);
    assert.equal(a.gesehen.patches.length, 3);
    assert.equal(r.warnung, undefined);
    assert.equal(deadlineMs - zeit, 50);
  }
  {
    for (const [restMs, aufrufe] of [[1950, []], [5950, ["rpc"]], [6050, ["rpc", "get"]]]) {
      let zeit = Date.parse("2026-11-13T03:30:00Z");
      const a = ablage([plan]);
      const r = await S.jobQueueClaimPlanfenster({ owner: "worker-0430", limit: 1, types: ["document_understanding"],
        fensterTag: "2026-11-12", now: () => zeit, deadlineMs: zeit + restMs,
        rpc: async (name, args, { timeoutMs }) => {
          assert.equal(timeoutMs, 2000);
          zeit += 2000;
          return a.rpc(name, args);
        },
        request: async (url, opts) => {
          assert.equal(opts.method, undefined, "Bei 50 ms Restzeit darf kein PATCH beginnen");
          assert.equal(opts.timeoutMs, 4000);
          zeit += 4000;
          return a.request(url, opts);
        } });
      assert.deepEqual(r, { verfuegbar: true, auftraege: [] });
      assert.deepEqual(a.gesehen.order.map(x => x.art), aufrufe);
      assert.equal(a.daten[0].attempts, 0);
    }
  }
  console.log("PASS 9 Planfenster-Claim-Gruppen, einschließlich Berliner Plannachweis, Restzeit und Teilerfolg.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
