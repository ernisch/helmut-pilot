"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { parseEnv } = require("node:util");

const SERIES = Object.freeze({
  ram: "node_memory_MemTotal_bytes",
  available: "node_memory_MemAvailable_bytes",
  commit: "node_memory_Committed_AS_bytes",
  commitLimit: "node_memory_CommitLimit_bytes",
  swap: "node_memory_SwapTotal_bytes",
  swapFree: "node_memory_SwapFree_bytes",
  swapIn: "node_vmstat_pswpin",
  swapOut: "node_vmstat_pswpout",
  oom: "node_vmstat_oom_kill",
  connections: "pg_stat_database_num_backends",
  connectionLimit: "max_connections_connection_count",
  poolWait: "pgbouncer_pools_client_waiting_connections",
  transactionSeconds: "pg_stat_activity_xact_runtime",
  tempBytes: "pg_stat_database_temp_bytes_total",
  statements: "pg_stat_statements_total_queries",
  statementSeconds: "pg_stat_statements_total_time_seconds"
});
const MIB = 1024 * 1024;
const MAX_RESPONSE_BYTES = MIB;
const BY_METRIC = new Map(Object.entries(SERIES).map(([field, metric]) => [metric, field]));

function parseMetrics(text) {
  const values = {};
  for (const line of text.split("\n")) {
    const match = /^([a-zA-Z0-9_:]+)(?:\{.*\})?[ \t]+([+\-\d.eE]+)(?:[ \t]+\d+)?\r?$/.exec(line.trim());
    if (!match) continue;
    const field = BY_METRIC.get(match[1]);
    if (!field) continue;
    const value = Number(match[2]);
    if (!Number.isFinite(value) || value < 0) continue;
    if (Object.hasOwn(values, field) && field !== "poolWait") throw Error("mehrdeutige-metrik");
    values[field] = field === "poolWait" ? Math.max(values[field] ?? 0, value) : value;
  }
  if (Object.keys(SERIES).some(field => !Object.hasOwn(values, field))
    || values.ram <= 0 || values.available > values.ram || values.commitLimit <= 0
    || values.swapFree > values.swap || values.connectionLimit <= 0) {
    throw Error("fehlende-oder-ungueltige-metrik");
  }
  return values;
}

async function leseMetriken(env, fetch = globalThis.fetch) {
  const origin = new URL(env.SUPABASE_URL);
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(origin.origin)
    || origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password
    || typeof key !== "string" || !key || /\s/.test(key)) throw Error("ungueltiger-metrikzugang");

  const endpoint = new URL("/customer/v1/privileged/metrics", origin);
  const credentials = Buffer.from("service_role:" + key).toString("base64");
  const response = await fetch(endpoint, {
    method: "GET", headers: { Authorization: "Basic " + credentials },
    redirect: "error", signal: AbortSignal.timeout(6000)
  });
  if (!response.ok || response.redirected || !response.body) {
    throw Error("metriken-nicht-lesbar");
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > MAX_RESPONSE_BYTES) throw Error("metrikantwort-zu-gross");
    chunks.push(chunk);
  }
  return parseMetrics(Buffer.concat(chunks).toString("utf8"));
}

function bilanz(aktuell, vorher, now) {
  const befunde = [];
  const dauer = (now - vorher?.at) / 1000;
  const differenz = field => {
    const alt = vorher?.sample?.[field];
    return Number.isFinite(alt) && alt >= 0 && aktuell[field] >= alt ? aktuell[field] - alt : null;
  };
  if (aktuell.available / aktuell.ram < 0.15) befunde.push("wenig-verfuegbarer-speicher");
  if (aktuell.commit / aktuell.commitLimit >= 0.9) befunde.push("speicherzusage-nahe-grenze");
  if (aktuell.swap > 0 && aktuell.swapFree / aktuell.swap < 0.1) befunde.push("swap-reserve-niedrig");
  if (aktuell.connections / aktuell.connectionLimit >= 0.7) befunde.push("datenbankverbindungen-hoch");
  if (aktuell.poolWait > 0) befunde.push("verbindungspool-wartet");
  if (aktuell.transactionSeconds >= 30) befunde.push("lange-transaktion");

  if (!vorher) return { phase: "basis", befunde, delta: null };
  const oom = differenz("oom");
  if (oom > 0) befunde.push("speicher-prozessabbruch");
  if (dauer < 60 || dauer > 900 || !Number.isFinite(dauer)) {
    return { phase: "luecke", befunde: [...befunde, "metrikintervall-fehlt"], delta: null };
  }
  const ein = differenz("swapIn"), aus = differenz("swapOut");
  const temporaer = differenz("tempBytes"), anfragen = differenz("statements"), sekunden = differenz("statementSeconds");
  if ([ein, aus, oom, temporaer, anfragen, sekunden].some(v => v === null)) befunde.push("metrikzaehler-neu");
  if (ein !== null && aus !== null && (ein + aus) / dauer >= 2) befunde.push("swap-aktivitaet-hoch");
  if (temporaer !== null && (temporaer * 300 / dauer) >= 32 * MIB) befunde.push("temporaere-sql-auslagerung");
  if (anfragen >= 20 && sekunden !== null && sekunden / anfragen >= 0.25) befunde.push("sql-laufzeit-hoch");
  return { phase: "vergleich", befunde, delta: { dauer, ein, aus, oom, temporaer, anfragen, sekunden } };
}

async function ladeZugang(env) {
  const credentialDir = env.CREDENTIALS_DIRECTORY;
  if (!credentialDir || !path.isAbsolute(credentialDir)) throw Error("metrikzugang-fehlt");
  const config = parseEnv(await fs.readFile(path.join(credentialDir, "app.env"), "utf8"));
  return {
    STATE_DIRECTORY: env.STATE_DIRECTORY,
    SUPABASE_URL: config.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: config.SUPABASE_SERVICE_ROLE_KEY
  };
}

async function lauf({ env = process.env, fetch, now = Date.now } = {}) {
  const dir = env.STATE_DIRECTORY;
  if (!dir || !path.isAbsolute(dir) || dir.includes(":")) throw Error("statuspfad-fehlt");
  const file = path.join(dir, "letzte-metriken.json");
  const stand = await fs.readFile(file, "utf8").catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  let vorher = null, basisUngueltig = false;
  if (stand !== null) {
    try {
      vorher = JSON.parse(stand);
      basisUngueltig = !Number.isSafeInteger(vorher?.at) || vorher.at < 0
        || Object.keys(SERIES).some(field => !Number.isFinite(vorher?.sample?.[field]) || vorher.sample[field] < 0);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      basisUngueltig = true;
    }
  }
  const sample = await leseMetriken(env, fetch);
  const at = now();
  const result = bilanz(sample, basisUngueltig ? null : vorher, at);
  if (basisUngueltig) result.befunde.push("metrikbasis-ungueltig");
  const tmp = file + ".neu";
  await fs.writeFile(tmp, JSON.stringify({ at, sample }) + "\n", { mode: 0o600 });
  await fs.rename(tmp, file);
  return { ...result, sample };
}

module.exports = { SERIES, parseMetrics, leseMetriken, bilanz, lauf, ladeZugang };

if (require.main === module) {
  ladeZugang(process.env).then(env => lauf({ env })).then(result => {
    console.log(JSON.stringify({ monitor: "supabase", ...result }));
    if (result.befunde.length) {
      console.error("<4>[health-watch-supabase] " + result.befunde.join(", "));
      process.exitCode = 1;
    }
  }).catch(() => {
    console.error("<3>[health-watch-supabase] metriken-nicht-auswertbar");
    process.exitCode = 1;
  });
}
