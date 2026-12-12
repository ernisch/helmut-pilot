"use strict";

// Betriebsmetadaten des aktiven Motors. Ausschliesslich GET, kein Blob,
// kein Modellaufruf und kein Ersatzlauf bei unbekanntem Datenbankzustand.
const SPALTEN = "run_id,process,status,started_at,finished_at,processed_count,failed_count,deferred_count,duration_ms";
const PROZESSE = ["warteschlange-crawl", "warteschlange-pipeline"];
const REGULAERER_CRAWL = /^cron-crawl-\d{14}-[a-z0-9]{1,16}$/;

function pfadFuer(prozess, nurHetznerCrawl) {
  const spalten = nurHetznerCrawl ? SPALTEN + ",reason,error_class" : SPALTEN;
  const regelbetrieb = nurHetznerCrawl && prozess === "warteschlange-crawl"
    ? "&location=eq.hetzner-de&run_id=like.cron-crawl-*" : "";
  return `/rest/v1/process_runs?select=${spalten}&process=eq.${prozess}`
    + regelbetrieb + "&order=started_at.desc,run_id.desc&limit=1";
}

async function leseWarteschlangenLaeufe({
  request = require("./storage").supabaseRequest, nurHetznerCrawl = false
} = {}) {
  try {
    // Zwei einfache, unabhaengige Gleichheitsfilter verkleinern die Fehlerflaeche
    // gegenueber dem zusammengesetzten PostgREST-in-Filter. Production lieferte
    // fuer diesen kombinierten Lesepfad einmal fail closed, obwohl beide juengsten
    // Laufklassen in der Datenbank einzeln vollstaendig lesbar waren.
    // Beide Abrufe bleiben reine GETs und muessen gelingen; ein Teilergebnis ist
    // kein belegter Systemzustand und bleibt deshalb fail closed.
    const laeufe = await Promise.all(PROZESSE.map(async prozess => {
      const rows = await request(pfadFuer(prozess, nurHetznerCrawl), { method: "GET" });
      if (!Array.isArray(rows) || rows.length > 1) throw new Error("ungueltige-laufantwort");
      if (!rows.length) return [prozess, null];
      const [r] = rows;
      if (!r || r.process !== prozess || !Number.isFinite(Date.parse(r.started_at))) {
        throw new Error("ungueltige-laufzeile");
      }
      if (nurHetznerCrawl && prozess === "warteschlange-crawl" && !REGULAERER_CRAWL.test(r.run_id || "")) {
        throw new Error("kein-regulaerer-quellenlauf");
      }
      return [prozess, {
        mode: "warteschlange", runId: r.run_id, process: r.process, status: r.status,
        startedAt: r.started_at, createdAt: r.finished_at,
        processedCount: r.processed_count, failedCount: r.failed_count,
        deferredCount: r.deferred_count, durationMs: r.duration_ms,
        ...(nurHetznerCrawl ? {
          abschlussUnauffaellig: r.failed_count === 0 && r.reason === null && r.error_class === null,
          planungsrestFortsetzbar: r.failed_count === 0 && r.reason === "planung-zeitbudget-fortsetzbar"
            && r.error_class === "planung-zeitbudget"
        } : {})
      }];
    }));
    return { ok: true, quelle: "process_runs", laeufe: Object.fromEntries(laeufe) };
  } catch {
    return { ok: false, quelle: "process_runs", reason: "laufstatus-nicht-lesbar" };
  }
}

async function leseWarteschlangenStatus(options) {
  const { laeufe, ...status } = await leseWarteschlangenLaeufe(options);
  const rows = Object.values(laeufe || {}).filter(Boolean);
  rows.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)
    || String(b.runId || "").localeCompare(String(a.runId || "")));
  return { ...status, latestRun: rows[0] || null };
}

// Nur bestaetigter Fortschritt ersetzt den schweren Watchdoglauf. Das ist
// keine Abnahme der gesamten Warteschlange oder der fachlichen Briefingqualitaet.
function pruefeWarteschlangenLauf(latest, { seitMs, jetztMs, toleranzMs = 0 }) {
  const start = Date.parse(latest?.startedAt);
  const ende = Date.parse(latest?.createdAt);
  const typ = latest?.process === "warteschlange-crawl" ? "crawl"
    : latest?.process === "warteschlange-pipeline" ? "pipeline" : null;
  if (latest?.mode !== "warteschlange" || !typ
    || !new RegExp(`^cron-${typ}-\\d{14}-[a-z0-9]{1,16}$`).test(latest.runId || "")
    || !Number.isFinite(start) || !Number.isFinite(ende) || ende < start || ende > jetztMs + toleranzMs
    || !Number.isSafeInteger(latest.processedCount) || latest.processedCount < 0
    || !Number.isSafeInteger(latest.failedCount) || latest.failedCount < 0
    || !["success", "partial", "error", "failed", "skipped", "running"].includes(latest.status)) {
    return { ausgang: "lesefehler", grund: "Warteschlangenlauf unvollstaendig oder widerspruechlich" };
  }
  if (start < seitMs - toleranzMs) return { ausgang: "veraltet", grund: "Warteschlangenlauf begann vor dem erwarteten Slot" };
  if (latest.status !== "success" || latest.processedCount === 0 || latest.failedCount !== 0) {
    return { ausgang: "unbrauchbar", grund: "Warteschlangenlauf ohne bestaetigten fehlerfreien Fortschritt" };
  }
  return { ausgang: "vorhanden", grund: `Warteschlangenlauf ${latest.runId}: ${latest.processedCount} verarbeitet, keine endgueltigen Fehler` };
}

module.exports = { leseWarteschlangenLaeufe, leseWarteschlangenStatus, pruefeWarteschlangenLauf };
