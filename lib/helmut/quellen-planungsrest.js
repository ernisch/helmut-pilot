"use strict";

// Unveraenderlicher Tagesplan und monotoner Enqueue-Cursor im vorhandenen Store.
// Kein eigener Scheduler, keine zweite Queue und kein Upsert. Nach jedem unbekannten
// Schreibausgang entscheidet ausschliesslich die bestaetigte erneute Lesung.
const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { istVerbindungsabbruch } = require("./storage-transport");
const MAX_BYTES = 1024 * 1024;
const TAG_MS = 86400000;
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])]));
  return v;
}
function digest(v) { return crypto.createHash("sha256").update(JSON.stringify(canonical(v))).digest("hex"); }
function tagOk(tag) {
  return typeof tag === "string" && /^\d{4}-\d{2}-\d{2}$/.test(tag)
    && Number.isFinite(Date.parse(tag)) && new Date(tag).toISOString().slice(0, 10) === tag;
}
function pruefe(tag, data) {
  if (!tagOk(tag) || !data || !isDeepStrictEqual(Object.keys(data).sort(),
    ["auftraege", "cursor", "manifestHash", "tag", "tagesplan", "version", "zustand"].sort())
    || data.version !== 1 || data.tag !== tag || !Array.isArray(data.auftraege)
    || data.auftraege.some(j => !j || typeof j !== "object" || Array.isArray(j)
      || typeof j.idempotencyKey !== "string" || !j.idempotencyKey)
    || new Set(data.auftraege.map(j => j.idempotencyKey)).size !== data.auftraege.length
    || !Number.isSafeInteger(data.cursor) || data.cursor < 0 || data.cursor > data.auftraege.length
    || data.zustand !== (data.cursor === data.auftraege.length ? "fertig" : "offen")
    || data.manifestHash !== digest([tag, data.auftraege, data.tagesplan])
    || Buffer.byteLength(JSON.stringify(data)) > MAX_BYTES) throw Error("planungsrest-stand-ungueltig");
  return structuredClone(data);
}

function archivStart(auftrag) {
  return Date.parse(auftrag.freshnessWindow?.replace(/Z$/, ":00:00Z"));
}

function archivfehlerBindung({ tag, manifestHash, cursor }) {
  return tagOk(tag) && /^[a-f0-9]{64}$/.test(manifestHash) && Number.isSafeInteger(cursor) && cursor >= 0
    ? digest([tag, manifestHash, cursor]) : null;
}

function gleicherArchivursprung(ursprung, auftrag) {
  const { archivQuelleZumVergleich } = require("./source-demand");
  return ursprung.jobType === auftrag.jobType && ursprung.tenantId === auftrag.tenantId
    && ursprung.priority === auftrag.priority && ursprung.maxAttempts === auftrag.maxAttempts
    && ursprung.freshnessWindow === auftrag.freshnessWindow && ursprung.payload?.art === auftrag.payload?.art
    && isDeepStrictEqual(archivQuelleZumVergleich(ursprung.payload.quelle), archivQuelleZumVergleich(auftrag.payload.quelle))
    && Date.parse(ursprung.dueAt) >= archivStart(auftrag) && Date.parse(ursprung.dueAt) <= Date.parse(auftrag.dueAt);
}

// Nur Fehler des lesenden Manifestabrufs. Schreibausgänge und ungültige Inhalte
// haben ihren eigenen, weiterhin gesperrten Fehlerpfad.
const KATALOG_NICHT_BESTAETIGT = "quellenplan-relational-nicht-bestaetigt";
const KATALOG_503 = "quellenplan-abrufwege-http-503";
const ARCHIVLESEFEHLER = "planung-archivtransport-fortsetzbar";
function archivlesefehler(error) {
  const code = error?.cause?.code || error?.code;
  return ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"].includes(code)
    || istVerbindungsabbruch(error)
    || /^Supabase storage (?:failed \(50[234]\):|timed out after \d+ms: \/rest\/v1\/helmut_store$)/.test(error?.message || "");
}

async function leseArchivUrspruenge(plan, journal) {
  const heute = Date.parse(plan?.tag);
  const aktuell = new Map((plan?.auftraege || [])
    .filter(j => j.jobType === "source_fetch" && j.payload?.art === "person-archiv")
    .map(j => [j.idempotencyKey, j]));
  const tage = new Set();
  for (const job of aktuell.values()) {
    const start = Math.floor(archivStart(job) / TAG_MS) * TAG_MS;
    for (let ms = Math.max(start, heute - 7 * TAG_MS); ms < heute; ms += TAG_MS)
      tage.add(new Date(ms).toISOString().slice(0, 10));
  }
  const urspruenge = new Map();
  const weitere = await Promise.allSettled([...tage].sort().map(async tag => journal.lesen(tag)));
  const fehler = weitere.filter(r => r.status === "rejected");
  // Ein harter Fehler eines Manifests darf durch eine schnellere Netzstörung
  // eines anderen nicht als Fortsetzungsrecht erscheinen.
  if (fehler.length) throw (fehler.find(r => !archivlesefehler(r.reason)) || fehler[0]).reason;
  for (const { value: alt } of weitere) {
    for (const job of alt?.auftraege || []) {
      if (aktuell.has(job.idempotencyKey) && !urspruenge.has(job.idempotencyKey))
        urspruenge.set(job.idempotencyKey, job);
    }
  }
  return urspruenge;
}

function erzeugePlanungsrest({ request, storeId }) {
  if (typeof request !== "function" || typeof storeId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(storeId)
    || storeId.includes("-p-")) throw Error("planungsrest-konfiguration");
  const prefix = storeId + "-quellenplan-";
  const id = tag => { if (!tagOk(tag)) throw Error("planungsrest-tag"); return prefix + tag; };
  async function lesen(tag) {
    const rowId = id(tag), rows = await request(`/rest/v1/helmut_store?id=eq.${encodeURIComponent(rowId)}&select=id,data`);
    if (!Array.isArray(rows) || rows.length > 1 || (rows.length && rows[0]?.id !== rowId)) throw Error("planungsrest-leseantwort");
    return rows.length ? pruefe(tag, rows[0].data) : null;
  }
  return {
    lesen,
    async offene({ bisTag, limit = 7 } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 31) throw Error("planungsrest-leselimit");
      const rows = await request(`/rest/v1/helmut_store?id=like.${encodeURIComponent(prefix)}*`
        + `&id=lte.${encodeURIComponent(id(bisTag))}&data-%3E%3Ezustand=eq.offen&order=id.asc&limit=${limit + 1}&select=id,data`);
      if (!Array.isArray(rows) || rows.length > limit + 1) throw Error("planungsrest-leseantwort");
      const plaene = rows.map(r => {
        const d = pruefe(r?.data?.tag, r?.data);
        if (r.id !== id(d.tag) || d.tag > bisTag || d.zustand !== "offen") throw Error("planungsrest-leseantwort");
        return d;
      });
      if (new Set(plaene.map(p => p.tag)).size !== plaene.length) throw Error("planungsrest-leseantwort");
      return { plaene: plaene.slice(0, limit), weitereVorhanden: plaene.length > limit };
    },
    async sichereManifest(tag, { auftraege, tagesplan = null }) {
      const rowId = id(tag), existing = await lesen(tag);
      if (existing) return existing; // Der erste bestaetigte Tagesplan bleibt verbindlich.
      const baue = wert => structuredClone({ version: 1, tag, auftraege, tagesplan: wert, cursor: 0,
        manifestHash: digest([tag, auftraege, wert]), zustand: auftraege?.length ? "offen" : "fertig" });
      let data = baue(tagesplan);
      // Der Planstand ist ein optionaler Beleg. Reißt das bestehende
      // Gesamtlimit mit ihm, wird nur er vor Hash und Persistieren weggelassen;
      // die Einreihung des Tagesplans darf daran nie scheitern.
      if (Buffer.byteLength(JSON.stringify(data)) > MAX_BYTES - 32
          && tagesplan && typeof tagesplan === "object" && !Array.isArray(tagesplan)
          && Object.hasOwn(tagesplan, "quellenstand")) {
        const ohne = { ...tagesplan };
        delete ohne.quellenstand;
        const kandidat = baue(ohne);
        if (Buffer.byteLength(JSON.stringify(kandidat)) <= MAX_BYTES - 32) data = kandidat;
      }
      pruefe(tag, data);
      // Cursorwachstum darf den maximalen Speichervertrag spaeter nicht sprengen.
      if (Buffer.byteLength(JSON.stringify(data)) > MAX_BYTES - 32) throw Error("planungsrest-manifest-zu-gross");
      try {
        await request("/rest/v1/helmut_store?select=id", { method: "POST", headers: { Prefer: "return=representation" },
          body: JSON.stringify({ id: rowId, data }) });
      } catch { /* Readback entscheidet auch bei konkurrierendem ersten Schreiber. */ }
      const known = await lesen(tag);
      if (!known) throw Error("planungsrest-manifest-unbestaetigt");
      return known;
    },
    async bewegeCursor(tag, vorwert, nextCursor) {
      const old = pruefe(tag, vorwert);
      if (nextCursor !== old.cursor + 1 || nextCursor > old.auftraege.length) throw Error("planungsrest-cursor-sprung");
      try {
        // Der volle exakte Vorwert gehoert in den Body, nicht in die URL.
        // Der service-only RPC prueft +1 atomar und aendert nur Cursor/Zustand.
        await request("/rest/v1/rpc/helmut_quellenplan_cursor_cas", { method: "POST",
          body: JSON.stringify({ p_id: id(tag), p_expected: JSON.stringify(old), p_next_cursor: nextCursor }) });
      } catch { /* Weder ein Timeout noch eine positive Schreibantwort beweist den Fortschritt. */ }
      const known = await lesen(tag);
      if (!known || known.manifestHash !== old.manifestHash || known.cursor < nextCursor)
        throw Error("planungsrest-fortschritt-unbestaetigt");
      return known;
    }
  };
}
module.exports = { MAX_BYTES, erzeugePlanungsrest, archivStart, leseArchivUrspruenge, gleicherArchivursprung,
  KATALOG_NICHT_BESTAETIGT, KATALOG_503, ARCHIVLESEFEHLER, archivlesefehler, archivfehlerBindung };
