"use strict";

// Ein endgültig gescheiterter Quellenabruf ist erledigt, sobald dieselbe Quelle später vollständig gelesen wurde.
// Die gescheiterte Auftragszeile bleibt unverändert als Historie stehen. Sie zählt nur nicht mehr als offene Störung.
// „Dieselbe Quelle“ heißt: gleiches Mandat, gleiche Kennung und gleiche Adressen. Archivaufträge holen einen festen
// Zeitraum nach, den ein späterer Abruf nicht ersetzt. Sie bleiben offen, ebenso jeder unklare Fall.
const F = require("./quellen-faelligkeit");

const MAX_FEHLER = 200, MAX_ERFOLGE = 500, STAPEL = 40;
const technisch = job => ({ id: job.id, tenantId: job.tenant_id ?? null, firstDueAt: job.first_due_at, payload: job.payload });

function identitaet(job) {
  return job?.payload?.quelle?.id && job.payload.art !== "person-archiv" ? F.abrufIdentitaet(technisch(job)) : null;
}

// Neuester erledigter Abruf je Quelle. Nur er zählt: Ist er unvollständig belegt, ist auch der Ausfall nicht erledigt.
function neuesteErfolge(jobs) {
  const je = new Map();
  for (const job of jobs) {
    const art = job.status === "erledigt" && Number.isFinite(Date.parse(job.finished_at)) ? identitaet(job) : null;
    if (art && !(Date.parse(je.get(art)?.finished_at) >= Date.parse(job.finished_at))) je.set(art, job);
  }
  return je;
}

function aufgeholt(job, erfolge, beleg) {
  const art = identitaet(job), erfolg = art && erfolge.get(art);
  if (!erfolg || !(Date.parse(erfolg.first_due_at) > Date.parse(job.first_due_at))
    || !(Date.parse(erfolg.finished_at) > Date.parse(job.finished_at))) return false;
  const b = beleg(erfolg.id);
  return F.belegGueltig(b, technisch(erfolg)) && Date.parse(b.bestaetigtAm) <= Date.parse(erfolg.finished_at)
    && b.ergebnis.quellenkonflikt !== true && !["teilweise", "abruf-unbestaetigt"].includes(b.ergebnis.art);
}

// Rein lesend. Liefert die Kennungen der erledigten Ausfälle aus `ids`. Jeder Lesefehler bricht ab, dann gilt nichts als erledigt.
async function leseAufgeholte(ids, { request, storeId = process.env.HELMUT_SUPABASE_STORE_ID || "main", timeoutMs = 3000 }) {
  if (!ids.length || ids.length > MAX_FEHLER) return new Set();
  const ende = Date.now() + timeoutMs;
  const lies = async (tabelle, felder, limit) => {
    const restMs = ende - Date.now();
    if (restMs <= 0) throw Error("quellenausfall-zeitbudget");
    const rows = await request(`/rest/v1/${tabelle}?` + new URLSearchParams({ ...felder, limit: String(limit) }), { timeoutMs: restMs });
    if (!Array.isArray(rows) || rows.length > limit) throw Error("quellenausfall-leseantwort");
    return rows;
  };
  const inStapeln = async (werte, lade) => {
    const alle = [];
    for (let i = 0; i < werte.length; i += STAPEL) alle.push(...await lade(werte.slice(i, i + STAPEL)));
    return alle;
  };
  const spalten = "id,tenant_id,status,first_due_at,finished_at,payload";
  const gescheitert = (await inStapeln(ids, teil => lies("helmut_jobs",
    { select: spalten, job_type: "eq.source_fetch", status: "eq.fehlgeschlagen", id: `in.(${teil.join(",")})` }, teil.length)))
    .filter(job => identitaet(job) && Number.isFinite(Date.parse(job.finished_at)));
  if (!gescheitert.length) return new Set();
  const seit = new Date(Math.min(...gescheitert.map(job => Date.parse(job.finished_at)))).toISOString();
  const quellen = [...new Set(gescheitert.map(job => job.payload.quelle.id))];
  const erfolge = neuesteErfolge(await inStapeln(quellen, teil => lies("helmut_jobs",
    { select: spalten, job_type: "eq.source_fetch", status: "eq.erledigt", finished_at: "gt." + seit,
      "payload->quelle->>id": `in.(${teil.map(id => JSON.stringify(id)).join(",")})`, order: "finished_at.desc" }, MAX_ERFOLGE)));
  const gesucht = new Set(gescheitert.map(identitaet)), praefix = storeId + "-quellenfaelligkeit-";
  const belegIds = [...erfolge].filter(([art]) => gesucht.has(art)).map(([, job]) => praefix + job.id);
  const belege = new Map((await inStapeln(belegIds, teil => lies("helmut_store",
    { select: "id,data", id: `in.(${teil.join(",")})` }, teil.length))).map(row => [row.id, row.data]));
  return new Set(gescheitert.filter(job => aufgeholt(job, erfolge, id => belege.get(praefix + id))).map(job => job.id));
}

module.exports = { neuesteErfolge, aufgeholt, leseAufgeholte };
