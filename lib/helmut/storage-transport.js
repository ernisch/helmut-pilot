"use strict";

const wartung = require("./release-wartung");

// Die drei Monitor-RPCs lesen laut SQL-Vertrag ausschließlich Kennzahlen, die beiden Abfragen des Löschschutzes nur seinen Stand.
const LESENDE_POST_RPC = new Set([
  "/rest/v1/rpc/helmut_job_metrics",
  "/rest/v1/rpc/helmut_jobs_blockiert",
  "/rest/v1/rpc/helmut_verstehen_kennzahlen",
  "/rest/v1/rpc/helmut_mandatsloeschung_gesperrte",
  "/rest/v1/rpc/helmut_mandatsloeschung_warteschlange"
]);

// Ab Node 26 handelt das eingebaute fetch HTTP/2 aus (undici 8). Eine abgerissene
// Verbindung trägt dort andere Kennungen als unter HTTP/1.1. Fachlich ist es derselbe
// Zustand: Die Anfrage ging hinaus, die Antwort kam nicht an.
function istVerbindungsabbruch(error) {
  const ursache = error?.cause;
  return ["ECONNRESET", "UND_ERR_SOCKET", "ERR_HTTP2_STREAM_ERROR", "ERR_HTTP2_SESSION_ERROR"].includes(ursache?.code)
    || (ursache?.code === "UND_ERR_INFO" && /^HTTP\/2: /.test(ursache.message || ""));
}

// Der Löschschutz der Datenbank (Migration 20261212144000) weist Schreibvorgänge eines Mandats mit dieser Kennung sofort ab,
// solange eine Löschung desselben Mandats prüft oder wartet. Gewöhnliche Schreibvorgänge stören sich gegenseitig nicht.
// Die Abweisung ist vorläufig: Lehnt die Prüfung die Löschung ab, bleibt das Mandat, und sein Morgenpaket darf nicht fehlen.
// Gespeichert ist bis dahin nichts, deshalb wird genau diese Abweisung kurz wiederholt. Ist die Löschsperre gesetzt, antwortet
// die Datenbank mit `mandatsloeschung-gesperrt`. Das und alles andere bleibt beim ersten Versuch endgültig.
const SPERRKONFLIKT_PAUSEN_MS = Object.freeze([50, 150, 300, 600, 1200]);
function istSperrkonflikt(rawBody) {
  try {
    const fehler = JSON.parse(rawBody);
    return fehler.code === "55P03" && fehler.message === "mandatsloeschung-sperrkonflikt";
  } catch { return false; }
}

// IN ALLER REGEL NICHT AUSGEFÜHRT. Bei diesen vier Antworten hat die Anfrage die Datenbank nach der Bedeutung des Codes nicht erreicht:
//   521       Cloudflare: Der Ursprung hat die Verbindung abgelehnt. Das ist kein Beweis: Ein Proxy kann eine Anfrage nach einer
//             abgebrochenen wiederverwendeten Verbindung neu senden und erst dann 521 melden. Dieses Restrisiko tragen wir bewusst:
//             Bedingte Schreibvorgänge treffen kein zweites Mal, der Kontenspeicher erkennt seinen eigenen Stand, und ein doppelt
//             gezähltes Quellenfenster hält die Automatik an.
//   PGRST000  PostgREST bekam keine Verbindung zur Datenbank.
//   PGRST002  PostgREST hat seinen Schema-Cache noch nicht und führt deshalb nichts aus.
//   PGRST003  PostgREST wartete vergeblich auf eine freie Verbindung.
// PGRST001 gehört ausdrücklich NICHT dazu: PostgREST meldet so auch eine Verbindung, die mitten in der Abfrage abriss.
// Ebenso unklar bleiben 520, 522, 524, 502, jede 503/504 ohne diese Kennung und jeder Abbruch nach dem Senden.
// Belege: developers.cloudflare.com (Fehler 521), docs.postgrest.org (Errors, Gruppe 0), PostgREST src/PostgREST/Error.hs.
function nichtAusgefuehrt(status, rawBody) {
  if (status === 521) return "521";
  if (status !== 503 && status !== 504) return null;
  try {
    const { code } = JSON.parse(rawBody);
    return ["PGRST000", "PGRST002", "PGRST003"].includes(code) ? code : null;
  } catch { return null; }
}

// Ein Neustart der Datenbank dauert Sekunden. Genau diese Antworten werden mit Abstand wiederholt. Ausgenommen ist PGRST003:
// Das ist Überlast, die Anfrage hat schon gewartet, und jede Wiederholung vergrößert den Stau. Das Fenster gilt für den
// Ausfall und nicht je Anfrage: Dauert er länger, scheitert danach wieder jede Anfrage sofort und kein Lauf verliert weitere Zeit.
const AUSFALL_PAUSEN_MS = Object.freeze([500, 1000, 2000, 3000]);
const AUSFALL_FENSTER_MS = 20000;
// Ohne Antwort dazwischen gilt ein später Fehler als neuer Ausfall.
const AUSFALL_NEU_NACH_MS = 60000;

// Storage bindet den Transport einmal pro eigener Modulinstanz. Dadurch werden
// das Zeitbudget und die zwei Slots gemeinsam genutzt und bei einem erneuten
// Laden von Storage neu angelegt, auch wenn dieses Modul im Cache bleibt.
function bindeSupabaseTransport({ briefingLeseDiagnose }) {
  const SUPABASE_MAX_REQUEST_TIMEOUT_MS = 20000;
  const configuredSupabaseTimeoutMs = Number(process.env.HELMUT_SUPABASE_TIMEOUT_MS);
  const SUPABASE_REQUEST_TIMEOUT_MS = Number.isFinite(configuredSupabaseTimeoutMs) && configuredSupabaseTimeoutMs > 0
    ? Math.min(configuredSupabaseTimeoutMs, SUPABASE_MAX_REQUEST_TIMEOUT_MS)
    : 10000;

  // Prozesslokaler Rueckstau statt paralleler Speicherlast pro Aufrufer. Das ist
  // KEINE instanzuebergreifende Grenze. Der Platz umfasst Fetch UND Antwortinhalt;
  // ein Timeout allein beweist bei ignoriertem Abort noch keinen Fetch-Abschluss.
  const SUPABASE_REQUEST_PARALLEL = 2;
  let supabaseRequestsActive = 0;
  let ausfall = null;
  function wiederholpause(versuch, fristEnde) {
    const jetzt = performance.now();
    if (!ausfall || jetzt - ausfall.zuletzt > AUSFALL_NEU_NACH_MS) ausfall = { seit: jetzt };
    ausfall.zuletzt = jetzt;
    const pause = AUSFALL_PAUSEN_MS[versuch];
    // Reicht die Frist des Aufrufers nicht mehr, bleibt die genaue Antwort stehen statt einer Zeitüberschreitung.
    return pause && jetzt + pause - ausfall.seit <= AUSFALL_FENSTER_MS && jetzt + pause < fristEnde ? pause : null;
  }
  const supabaseRequestQueue = [];

  function acquireSupabaseRequest(signal) {
    return new Promise((resolve, reject) => {
      const entry = {
        start() {
          signal.removeEventListener("abort", cancel);
          supabaseRequestsActive += 1;
          resolve(() => {
            supabaseRequestsActive -= 1;
            drainSupabaseRequests();
          });
        }
      };
      function cancel() {
        const index = supabaseRequestQueue.indexOf(entry);
        if (index !== -1) supabaseRequestQueue.splice(index, 1);
        reject(signal.reason);
      }
      if (signal.aborted) { reject(signal.reason); return; }
      signal.addEventListener("abort", cancel, { once: true });
      supabaseRequestQueue.push(entry);
      drainSupabaseRequests();
    });
  }

  function drainSupabaseRequests() {
    while (supabaseRequestsActive < SUPABASE_REQUEST_PARALLEL && supabaseRequestQueue.length) {
      supabaseRequestQueue.shift().start();
    }
  }

  // Kein Timeout hier bedeutete: ein einzelner haengender Supabase-Call (Netz-Hänger,
  // Cold-Start, DNS) blockiert den kompletten aufrufenden Request unbegrenzt (bis zum
  // Plattformlimit im früheren Betrieb) -> z.B. /api/app/start liefert nie eine Antwort und die App
  // startet scheinbar nicht. Die Frist umfasst auch den Antwortinhalt: fetch ist
  // schon nach den Headern erfuellt, response.text() kann danach noch haengen.
  //
  // Gemeinsamer Fetch-Kern fuer BEIDE Identitaeten (service_role UND tenant-JWT,
  // P0-2-Folgearbeit "Sprint 3"). Reines Refactoring der vorherigen supabaseRequest-
  // Funktion. Die öffentliche Timeout-Meldung enthält nur den REST-Pfad; timeoutMs darf
  // die konfigurierte Frist nur verkuerzen. Die Warteschlange verbraucht dieselbe
  // Frist: kein Aufrufer wartet laenger als 20 Sekunden.
  const dbZaehler = require("./db-zaehler");
  async function performSupabaseFetch(endpoint, headers, options = {}, scopedBase) {
    if (typeof fetch !== "function") {
      throw new Error("Supabase storage needs Node.js with global fetch.");
    }
    const { timeoutMs: requestedTimeoutMs, antwortErforderlich = false, antwortForm = null, schreibversuch = Symbol(), ...fetchOptions } = options;
    const explicitTimeoutMs = Number(requestedTimeoutMs);
    const timeoutMs = Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0
      ? Math.min(explicitTimeoutMs, SUPABASE_REQUEST_TIMEOUT_MS)
      : SUPABASE_REQUEST_TIMEOUT_MS;
    const leseBeobachtung = briefingLeseDiagnose.beginne(endpoint, fetchOptions.method, timeoutMs);
    const baseUrl = scopedBase ?? String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
    const controller = new AbortController();
    let timeoutId;
    const methode = String(fetchOptions.method || "GET").toUpperCase();
    const schreibend = !["GET", "HEAD"].includes(methode)
      && !(methode === "POST" && LESENDE_POST_RPC.has(endpoint));
    let abgeschickt = false, antwortBekannt = false;
    const fristEnde = performance.now() + timeoutMs;
    const deadline = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        const error = new Error("Supabase request deadline exceeded");
        error.name = "AbortError";
        reject(error);
        controller.abort();
      }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, wartung.verfolge((async () => {
        const zaehler = dbZaehler.aktuell(), warteStart = performance.now();
        const release = await acquireSupabaseRequest(controller.signal);
        const netzStart = performance.now();
        try {
          let response, rawBody, ausfallversuch = 0;
          for (let versuch = 0; ;) {
            controller.signal.throwIfAborted();
            abgeschickt = true;
            antwortBekannt = false;
            response = await fetch(`${baseUrl}${endpoint}`, { ...fetchOptions, signal: controller.signal, headers });
            antwortBekannt = !response.ok && response.status < 500 && response.status !== 408;
            briefingLeseDiagnose.antwort(leseBeobachtung, response);
            if (response.status < 500) ausfall = null;
            if (response.ok) break;
            rawBody = await response.text().catch((error) => {
              // Ein Timeout beim Fehlerinhalt muss den gleichen begrenzten Fehlerpfad
              // nehmen wie ein Timeout beim erfolgreichen Inhalt.
              if (error && error.name === "AbortError") throw error;
              return "";
            });
            const abgewiesen = nichtAusgefuehrt(response.status, rawBody);
            if (abgewiesen) {
              abgeschickt = false;
              const pause = abgewiesen === "PGRST003" ? null : wiederholpause(ausfallversuch++, fristEnde);
              if (pause === null) break;
              await new Promise(weiter => setTimeout(weiter, pause));
              continue;
            }
            if (!istSperrkonflikt(rawBody)) break;
            antwortBekannt = true;
            if (versuch >= SPERRKONFLIKT_PAUSEN_MS.length) break;
            await new Promise(weiter => setTimeout(weiter, SPERRKONFLIKT_PAUSEN_MS[versuch++]));
          }
          if (!response.ok) {
            // SICHERHEIT: PostgREST/Postgres-Fehlertexte koennen bei NOT-NULL-/CHECK-Verletzungen
            // "Failing row contains (spalte1, spalte2, ...)" mit dem KOMPLETTEN Zeileninhalt
            // enthalten (nicht nur der verletzten Spalte) — das landet sonst ungefiltert in ~20
            // console.error-Aufrufen und teils im Rueckgabewert. Betroffene Tabellen koennen
            // besondere Kategorien nach Art. 9 DSGVO enthalten (politische Inhalte). Daher hier
            // am zentralen Punkt kappen + die bekannten Muster entfernen, bevor der Fehler ueberhaupt
            // entsteht.
            const body = String(rawBody || "")
              .replace(/Failing row contains \([^)]*\)/gi, "Failing row contains (redacted)")
              .replace(/Key \([^)]*\)=\([^)]*\)/gi, "Key (redacted)")
              .slice(0, 200);
            throw Object.assign(new Error(`Supabase storage failed (${response.status}): ${body || response.statusText}`),
              abgeschickt ? {} : { nichtGesendet: true });
          }

          const text = response.status === 204 ? "" : await response.text();
          const ergebnis = text ? JSON.parse(text) : null;
          if (antwortErforderlich && ergebnis === null) throw Error("Supabase storage response missing");
          if (antwortForm === "array" && !Array.isArray(ergebnis)) throw Error("Supabase storage response invalid");
          antwortBekannt = true;
          return ergebnis;
        } finally { dbZaehler.buche(zaehler, netzStart - warteStart, performance.now() - netzStart); release(); }
      })())]);
    } catch (error) {
      const wirkungUnklar = schreibend && abgeschickt && !antwortBekannt;
      if (wirkungUnklar) wartung.wirkungUnklar("datenbank-schreibantwort", schreibversuch);
      if (error && error.name === "AbortError") {
        const resource = /^\/rest\/v1\/(?:rpc\/)?[a-z_][a-z0-9_]*(?=\?|$)/i.exec(endpoint)?.[0];
        const timeoutError = new Error(`Supabase storage timed out after ${timeoutMs}ms: ${resource || "Supabase API"}`);
        briefingLeseDiagnose.bindeTimeout(timeoutError, leseBeobachtung);
        throw Object.assign(timeoutError, { wirkungUnklar, nichtGesendet: !abgeschickt });
      }
      if (wirkungUnklar && error && typeof error === "object") error.wirkungUnklar = true;
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // service_role — unveraendertes Verhalten, weiterhin der Default fuer ALLE
  // Backend-/Cron-Pfade (Crawl, Understanding, Matching-/Decision-Shadow,
  // Profil-Embeddings) und fuer jeden Aufrufer ohne Tenant-JWT-Modus.
  const op03Runtime = require("./op03-runtime");
  async function supabaseRequest(endpoint, options = {}) {
    if (op03Runtime.currentSession()) {
      const base = op03Runtime.scopedStorageBase(endpoint);
      const headers = op03Runtime.requestHeaders({}, options.headers);
      return performSupabaseFetch(endpoint, headers, { ...options, redirect: "error" }, base);
    }
    const serviceRoleKey = supabaseServiceRoleKey();
    const headers = {
      apikey: serviceRoleKey,
      "Content-Type": "application/json",
      ...options.headers
    };
    if (op03Runtime.hostedConfigured() && serviceRoleKey.startsWith("sb_secret_")) {
      const dienstHeader = new Headers(headers);
      dienstHeader.set("apikey", serviceRoleKey);
      dienstHeader.delete("authorization");
      return performSupabaseFetch(endpoint, dienstHeader, { ...options, redirect: "error" }, op03Runtime.scopedStorageBase(endpoint));
    }
    return performSupabaseFetch(endpoint, { Authorization: `Bearer ${serviceRoleKey}`, ...headers }, options);
  }

  function supabaseServiceRoleKey(env = process.env) {
    return env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || env.SUPABASE_SECRET_KEY || "";
  }

  return {
    SUPABASE_REQUEST_TIMEOUT_MS,
    performSupabaseFetch,
    supabaseRequest,
    supabaseServiceRoleKey,
    op03Runtime
  };
}

module.exports = { bindeSupabaseTransport, istVerbindungsabbruch };
