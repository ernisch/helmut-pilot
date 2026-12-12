"use strict";

const { isDeepStrictEqual } = require("node:util");
const B = require("./briefing-speicher");
const { berlinTagKey } = require("./briefing-frische");
const { isActiveMandate } = require("./tenant-context");
const { fordereZulassung } = require("./profil-zulassung");
const { assertTenant, tenantRequest } = require("./storage");

const PROJEKTION = "mandate_projection";
const BRIEFING = "briefing_materialization";
// Die Belege des eingefrorenen Plans gelten für den ursprünglichen Bedarf.
const VERSORGUNG = Object.freeze({ version: 1, zustand: "unbekannt" });
const hashOk = wert => typeof wert === "string" && /^[a-f0-9]{64}$/.test(wert);
const tagOk = wert => typeof wert === "string" && /^\d{4}-\d{2}-\d{2}$/.test(wert);

function paketStand({ profilHash, profilwechsel }) {
  if (!hashOk(profilHash) || (profilwechsel != null && !hashOk(profilwechsel)))
    throw Error("profilnachlauf-paketbindung-ungueltig");
  return B.hash([profilHash, profilwechsel ?? null]);
}

async function lesePaket(userId, tag, timeoutMs) {
  assertTenant(userId, "profilnachlauf-paket");
  if (!tagOk(tag)) throw Error("profilnachlauf-tag-ungueltig");
  const id = `bf-${userId}-${B.SLOT}-${tag}`;
  const query = new URLSearchParams({ id: "eq." + id, user_id: "eq." + userId, slot: "eq." + B.SLOT,
    select: "id,user_id,slot,tag:payload->>tag,mandat:payload->>mandat,profilHash:payload->>profilHash,profilwechsel:payload->>profilwechsel",
    limit: "2" });
  const rows = await tenantRequest("/rest/v1/briefings?" + query, userId, { timeoutMs });
  if (!Array.isArray(rows) || rows.length > 1) throw Error("profilnachlauf-paket-nicht-lesbar");
  const [row] = rows;
  if (!row) return null;
  if (row.id !== id || row.user_id !== userId || row.mandat !== userId || row.slot !== B.SLOT || row.tag !== tag)
    throw Error("profilnachlauf-paketbindung-ungueltig");
  paketStand(row);
  return row;
}

const schluessel = (typ, id, fenster, wechsel) => `${typ}|${id}|${fenster}|profil|${B.hash(wechsel)}`;

async function* kandidaten(plan, { deps, now, deadlineMs, mandate = null }) {
  const basis = new Map(), projektionen = new Map();
  for (const job of plan.auftraege) {
    if (job.jobType === PROJEKTION) projektionen.set(job.tenantId, job);
    if (job.jobType === BRIEFING && job.payload?.tagesbetrieb === true) basis.set(job.tenantId, job);
  }
  if (!basis.size) return;
  const storage = require("./storage");
  const profile = await (deps.listFullProfiles || (() => storage.listFullProfiles({
    request: (url, opts) => storage.supabaseRequest(url, { ...opts, timeoutMs: Math.max(1, deadlineMs - now()) })
  })))();
  if (!Array.isArray(profile)) throw Error("profilnachlauf-profile-nicht-lesbar");
  const lesen = deps.leseProfilnachlaufPaket || lesePaket;
  const { __mergeProfileDefaults } = require("../../server");
  for (const profil of profile) {
    const b = basis.get(profil?.id), p = projektionen.get(profil?.id);
    if (!b || !p || (mandate && !mandate.includes(profil.id)) || !isActiveMandate(profil)) continue;
    if (now() >= deadlineMs) { yield { grund: "zeitbudget" }; return; }
    let auftraege;
    try {
      const tag = berlinTagKey(now());
      if (tag !== berlinTagKey(b.dueAt) || p.freshnessWindow !== b.freshnessWindow) continue;
      const bearbeitetAm = berlinTagKey(profil.updatedAt ?? null);
      if (bearbeitetAm && bearbeitetAm < tag) continue;
      const vor = await lesen(profil.id, tag, Math.max(1, Math.min(3000, deadlineMs - now())));
      const zu = B.profilHash(__mergeProfileDefaults(profil));
      if (!vor || vor.profilHash === zu) continue;
      fordereZulassung(profil);
      const wechsel = { tag, von: paketStand(vor), zu };
      auftraege = [p, b].map(job => ({ ...job,
        idempotencyKey: schluessel(job.jobType, profil.id, job.freshnessWindow, wechsel),
        payload: { ...job.payload, profilnachlauf: wechsel } }));
    } catch { yield { grund: "profilstand-unbestaetigt" }; }
    if (auftraege) yield { mandate: profil.id, auftraege };
  }
}

async function einreihen(plan, optionen) {
  const { enqueue, now, deadlineMs } = optionen;
  const bilan = { neu: 0, vorhanden: 0, offen: 0 };
  for await (const { auftraege, grund } of kandidaten(plan, optionen)) {
    if (grund === "zeitbudget") return { ...bilan, grund };
    if (!auftraege) { bilan.offen++; continue; }
    try {
      for (const job of auftraege) {
        if (now() >= deadlineMs) return { ...bilan, grund: "zeitbudget" };
        const ausgang = await enqueue(job);
        if (ausgang?.verfuegbar !== true || typeof ausgang.neu !== "boolean")
          throw Error("profilnachlauf-einreihung-unbestaetigt");
        if (ausgang.neu) bilan.neu++; else bilan.vorhanden++;
      }
    } catch { bilan.offen++; }
  }
  return bilan;
}

async function findeFehlendenNachlauf(plan, optionen) {
  for await (const { mandate, auftraege } of kandidaten(plan, optionen)) {
    if (!auftraege) continue;
    for (const job of auftraege) {
      if (optionen.now() >= optionen.deadlineMs) return null;
      const { payload: { profilnachlauf }, jobType, idempotencyKey } = job;
      if (!await leseJob(mandate, jobType, idempotencyKey, profilnachlauf, optionen.deps)) return mandate;
    }
  }
  return null;
}

async function pruefeAuftrag(auftrag, deps, profil) {
  const { profilnachlauf: wechsel, mandatsId } = auftrag.payload;
  const fenster = auftrag.freshnessWindow;
  const jetzt = (deps.now || Date.now)();
  if (!wechsel || !tagOk(wechsel.tag) || !hashOk(wechsel.von) || !hashOk(wechsel.zu)
    || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}Z$/.test(fenster || "")
    || auftrag.tenantId !== mandatsId || ![PROJEKTION, BRIEFING].includes(auftrag.jobType)
    || auftrag.idempotencyKey !== schluessel(auftrag.jobType, mandatsId, fenster, wechsel))
    throw Error("profilnachlauf-auftrag-ungueltig");
  const beendet = { ok: true, uebersprungen: true, grund: "profilnachlauf-ueberholt" };
  if (berlinTagKey(jetzt) !== wechsel.tag || !isActiveMandate(profil)) return beendet;
  if (profil.id !== mandatsId) throw Error("profilnachlauf-mandat-abweichend");
  fordereZulassung(profil);
  const vor = await (deps.leseProfilnachlaufPaket || lesePaket)(mandatsId, wechsel.tag, 3000);
  if (!vor || paketStand(vor) !== wechsel.von) return beendet;
  if (B.profilHash(profil) !== wechsel.zu)
    return { zurueckgestellt: true, grund: "profilnachlauf-profilstand-geaendert" };
  return null;
}

async function leseJob(id, typ, key, profilnachlauf, deps) {
  assertTenant(id, "profilnachlauf-auftrag");
  const query = new URLSearchParams({ tenant_id: "eq." + id, job_type: "eq." + typ,
    idempotency_key: "eq." + key, limit: "2", select: "tenant_id,job_type,idempotency_key,status,payload" });
  const rows = await (deps.profilnachlaufQueueRequest || ((url, opts) => require("./storage").supabaseRequest(url, opts)))
    ("/rest/v1/helmut_jobs?" + query, { timeoutMs: 3000 });
  if (!Array.isArray(rows) || rows.length > 1) throw Error("profilnachlauf-auftrag-nicht-lesbar");
  const [job] = rows;
  if (!job) return null;
  if (job.tenant_id !== id || job.job_type !== typ || job.idempotency_key !== key || job.payload?.mandatsId !== id
    || !isDeepStrictEqual(job.payload.profilnachlauf, profilnachlauf)) throw Error("profilnachlauf-projektion-abweichend");
  return job;
}

async function projektionErledigt(auftrag, deps) {
  const { mandatsId: id, profilnachlauf } = auftrag.payload;
  const key = schluessel(PROJEKTION, id, auftrag.freshnessWindow, profilnachlauf);
  const job = await leseJob(id, PROJEKTION, key, profilnachlauf, deps);
  if (job?.status === "fehlgeschlagen") throw Error("profilnachlauf-projektion-fehlgeschlagen");
  return job?.status === "erledigt";
}

async function ladeProfil(id, deps) {
  const profil = await (deps.getProfilnachlaufProfil || require("./storage").getProfile)(id);
  return profil && require("../../server").__mergeProfileDefaults(profil);
}

function istNachlaufjob(job) {
  return [PROJEKTION, BRIEFING].includes(job.job_type) && typeof job.tenant_id === "string"
    && typeof job.idempotency_key === "string" && /\|profil\|[a-f0-9]{64}$/.test(job.idempotency_key);
}

module.exports = { einreihen, findeFehlendenNachlauf, istNachlaufjob, paketStand, projektionErledigt, pruefeAuftrag, ladeProfil,
  VERSORGUNG };
