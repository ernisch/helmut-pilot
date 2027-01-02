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

// Nach einem unklaren Ausgang zählt nur, was die Datenbank gespeichert hat. Die Abfrage der Warteschlange ändert nichts, nimmt aber
// dieselbe Sperre wie Löschsperre und Vollzug. Sie antwortet also erst, wenn ein noch laufender Versuch beendet ist.
// "offen" heißt: bis jetzt nicht gesperrt. Eine noch nicht begonnene Anfrage könnte danach trotzdem wirken.
const KLAERUNG = { dauerMs: 15000, pauseMs: 1000 };
const pause = () => new Promise(weiter => setTimeout(weiter, KLAERUNG.pauseMs));
async function gespeicherterStand(mandat, rpc, fristMs) {
  for (const ende = Date.now() + KLAERUNG.dauerMs; ;) {
    try {
      const [stand] = await rpc("helmut_mandatsloeschung_warteschlange", { p_mandat: mandat }, fristMs);
      if (stand?.status === "nicht-gesperrt") return "offen";
      return ["wartet", "bereit"].includes(stand?.status) ? "gesperrt" : "unbekannt";
    } catch {
      if (Date.now() + KLAERUNG.pauseMs >= ende) return "unbekannt";
      await pause();
    }
  }
}

const istFrist = error => /"mandatsloeschung-frist"/.test(String(error?.message));

// Der Vollzug ist wiederholbar: War er schon gespeichert, bestätigt ihn der nächste Aufruf nur noch.
async function vollziehe(args, rpc, fristMs) {
  const schreibversuch = Symbol();
  for (const ende = Date.now() + KLAERUNG.dauerMs; ;) {
    try {
      const antwort = await rpc("helmut_mandatsloeschung_vollzug", args, fristMs, schreibversuch);
      require("./release-wartung").wirkungBestaetigt(schreibversuch);
      return antwort;
    }
    catch (error) {
      if (!(error?.wirkungUnklar || error?.nichtGesendet || istFrist(error)) || Date.now() + KLAERUNG.pauseMs >= ende) throw error;
      await pause();
    }
  }
}

const DB_VERTRAG = "helmut-mandatsloeschung-vertrag-v1";

async function altpfadVerfuegbar(storeId, request) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(storeId || "") || storeId === DB_VERTRAG) return false;
  // Read the contract marker and the known shared row in the same response.
  // An absent RPC, a stale PostgREST schema cache or an HTTP error never
  // count as evidence that the database is still on the legacy contract.
  const zeilen = await request("/rest/v1/helmut_store?id=in.(" + storeId + "," + DB_VERTRAG + ")&select=id", {
    method: "GET", cache: "no-store", timeoutMs: 5000
  });
  return Array.isArray(zeilen) && zeilen.length === 1 && zeilen[0]?.id === storeId;
}

module.exports = { aktiv, auftragsmandat, mitAusfuehrungsnachweis, gesperrte, altpfadVerfuegbar, KLAERUNG, gespeicherterStand, istFrist, vollziehe };
