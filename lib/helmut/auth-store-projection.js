"use strict";

// Ausschliesslich lesende Ansichten. Niemals als vollstaendigen Kontenstand
// zurueckschreiben: weder lokal noch ueber den CAS Schreiber.
const READ_ONLY = Symbol("auth-store-read-only");
// Alias der Revisionsspalte in einer Mutationsprojektion. Bewusst kurz und von
// keinem Feldnamen belegt, damit PostgREST die Auswahl eindeutig liefert.
const REVISION_ALIAS = "authRevision";
const HOT_COLUMNS = Object.freeze({ llmUsage: "llm_usage", betriebskostenBudget: "betriebskosten_budget" });
const TYPES = Object.freeze({
  users: "array", sessions: "array", assignments: "array", dailyInputs: "array",
  llmUsage: "array", auditEvents: "array", systemErrors: "array", passwordTokens: "array", processRuns: "array",
  pipelineLocks: "object", understandingRetries: "object", updateRetries: "object",
  sourceModeShadowLastRun: "nullable", adminRecoveryLastRun: "nullable",
  monitoringWebhookDelivery: "nullable", betriebskostenBudget: "nullable",
  // Nur fuer den Mutationspfad relevant: `retainUsage` entscheidet anhand des
  // gebundenen EU-Auftrags, ob die Nutzungshistorie gekuerzt werden darf.
  testKostenAuftrag: "nullable",
  // Nur fuer `nutzungsring`: offene Testbuchungen schuetzen ihre Belege.
  testKostenTage: "nullable"
});

function fieldsFor(fields) {
  if (!Array.isArray(fields) || !fields.length || fields.some(f => typeof f !== "string" || !Object.hasOwn(TYPES, f))) {
    throw new Error("Ungueltige Feldauswahl des Kontenspeichers");
  }
  return [...new Set(fields)];
}

function select(fields, hot = false) {
  return ["id", ...fieldsFor(fields).map(f => {
    const column = hot ? (HOT_COLUMNS[f] || `cold_data->${f}`) : `data->${f}`;
    return `${f}:${column}`;
  })].join(",");
}

// Dieselben Felder plus die Zeilenrevision. CAS-Schreiber brauchen sie zur
// Vorwertbindung, Leser der KI-Felder zur Erkennung des v2-Layouts im Altpfad.
function mutationSelect(fields, hot = false) {
  return `${select(fields, hot)},${REVISION_ALIAS}:${hot ? "auth_revision" : "data->_authStoreRevision"}`;
}

function typeOf(field) {
  return Object.hasOwn(TYPES, field) ? TYPES[field] : null;
}

function project(store, fields) {
  const out = {};
  for (const field of fieldsFor(fields)) {
    const type = TYPES[field], value = store[field];
    if (value == null) out[field] = type === "array" ? [] : type === "object" ? {} : null;
    else if (type === "array" ? !Array.isArray(value) : typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Ungueltiger Inhalt der Kontenspeicheransicht");
    } else out[field] = value;
  }
  // Enumerable: auch {...ansicht} behaelt den Schutz. Keine CAS Lesemarke.
  Object.defineProperty(out, READ_ONLY, { value: true, enumerable: true });
  return out;
}

function fromRows(rows, rowId, fields) {
  const chosen = fieldsFor(fields);
  if (!Array.isArray(rows) || rows.length > 1) throw new Error("Ungueltige Antwort der Kontenspeicheransicht");
  const row = rows[0];
  if (rows.length && (!row || row.id !== rowId || chosen.some(f => !Object.hasOwn(row, f)))) {
    throw new Error("Unvollstaendige Antwort der Kontenspeicheransicht");
  }
  return project(row || {}, chosen);
}

function assertWritable(store) {
  if (store?.[READ_ONLY]) {
    const error = new Error("Eine Kontenspeicheransicht darf nicht zurueckgeschrieben werden");
    error.code = "AUTH_STORE_READ_ONLY";
    throw error;
  }
}

// Ein Feldstand enthaelt nur die gelesenen Felder. Setzt eine Aenderung ein anderes, kennt sie dessen
// Bestand nicht und wuerde ihn ersetzen. Das ist ein Programmfehler und wird nie geschrieben.
function assertNurFelder(store, fields) {
  const erlaubt = fieldsFor(fields);
  const fremd = Object.keys(store).filter(key => !erlaubt.includes(key));
  if (!fremd.length) return;
  const error = new Error(`Kontenspeicher-Mutation setzt ein nicht gelesenes Feld: ${fremd.join(", ")}`);
  error.code = "AUTH_STORE_FIELD_UNDECLARED";
  throw error;
}

module.exports = { assertNurFelder, select, mutationSelect, HOT_COLUMNS, typeOf, fieldsFor, project, fromRows, assertWritable, REVISION_ALIAS };
