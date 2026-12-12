"use strict";

const { randomUUID } = require("node:crypto");

function aktiv(env = process.env) {
  return env.HELMUT_MANDATSLOESCHUNG_V1 === "true";
}

function auftragsmandat(auftrag) {
  const tenant = auftrag.tenant_id ?? auftrag.tenantId;
  const payload = auftrag.payload?.mandatsId;
  if (tenant && payload && tenant !== payload) throw Error("mandatsbindung-abweichend");
  return tenant || payload || null;
}

// This function owns the actual handler promise. The caller's timeout must
// never close the execution record while the original work can still write.
async function mitAusfuehrungsnachweis({ auftrag, besitzer, deps }, handler) {
  if (!aktiv(deps.env)) return handler();
  const mandat = auftragsmandat(auftrag);
  const typ = auftrag.job_type ?? auftrag.jobType;
  if (!mandat && typ !== "document_understanding") return handler();
  const ausfuehrung = randomUUID();
  const beleg = { p_job: auftrag.id, p_besitzer: besitzer, p_ausfuehrung: ausfuehrung };
  const rpc = deps.mandatsloeschungRpc;
  if (typeof rpc !== "function") throw Error("mandatsarbeit-vorflug-unbestaetigt");
  const [start] = await rpc("helmut_mandatsarbeit_start", { ...beleg, p_mandat: mandat, p_versuch: auftrag.attempts });
  if (start === "geteilt" && !mandat) return handler();
  if (start === "gesperrt" && mandat) return { ok: true, uebersprungen: true, grund: "mandatsloeschung-gesperrt" };
  if (start !== "begonnen") throw Error("mandatsarbeit-vorflug-unbestaetigt");
  try {
    return await handler();
  } finally {
    const [fertig] = await rpc("helmut_mandatsarbeit_ende", beleg);
    if (fertig !== true) throw Error("mandatsarbeit-ende-unbestaetigt");
  }
}

async function gesperrte(mandate, rpc) {
  if (!mandate.length) return new Set();
  const antwort = await rpc("helmut_mandatsloeschung_gesperrte", { p_mandate: mandate });
  // PostgREST returns text[] directly. Validate the response before skipping
  // work, so that a transport error is never a confirmed deletion.
  if (!antwort.every(id => typeof id === "string" && mandate.includes(id))) {
    throw Error("mandatsloeschung-leseantwort-ungueltig");
  }
  return new Set(antwort);
}

module.exports = { aktiv, auftragsmandat, mitAusfuehrungsnachweis, gesperrte };
