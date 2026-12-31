"use strict";

// Retention-Ausführung: Vorschau rein lesend; atomare SQL-Batches nur mit
// HELMUT_RETENTION_EXECUTE=on. Automatik hat einen eigenen, begrenzten DB-Pfad.

const R = require("./retention");

const STANDARD_MAX_ZEILEN = 500;
const MAX_BATCHES_JE_LAUF = 200;
const AUTH_LOG_KLASSE = "helmut_store_auth_logs";
const AUTH_LOG_FELDER = Object.freeze(["systemErrors", "processRuns", "llmUsage", "testKostenAuftrag"]);
const KLASSEN = Object.freeze([...R.RETENTION_KLASSEN, AUTH_LOG_KLASSE]);

function eintragZeit(eintrag, fallbackFeld) {
  if (!eintrag || typeof eintrag !== "object") return null;
  const t = Date.parse(eintrag.createdAt || (fallbackFeld ? eintrag[fallbackFeld] : "") || "");
  return Number.isFinite(t) ? t : null;
}

// Auth-Logs: systemErrors 7 T, processRuns 30 T, llmUsage 365 T (CAS); ohne
// Zeitstempel bleibt erhalten, testKostenAuftrag bleibt unverändert.
function planeAuthLogs(store, jetztMs) {
  const fehler = Array.isArray(store?.systemErrors) ? store.systemErrors : [];
  const laeufe = Array.isArray(store?.processRuns) ? store.processRuns : [];
  const kosten = Array.isArray(store?.llmUsage) ? store.llmUsage : [];
  const systemErrors = fehler.filter((e) => {
    const t = eintragZeit(e, "createdAt");
    return t === null || t >= jetztMs - R.RETENTION_FRISTEN.FEHLER_TAGE * 86400000;
  });
  const processRuns = laeufe.filter((e) => {
    const t = eintragZeit(e, "startedAt");
    return t === null || t >= jetztMs - R.RETENTION_FRISTEN.TECHNIK_TAGE * 86400000;
  });
  const llmUsage = kosten.filter((e) => {
    const t = eintragZeit(e, "createdAt");
    return t === null || t >= jetztMs - R.RETENTION_FRISTEN.KOSTEN_TAGE * 86400000;
  });
  return {
    systemErrors, processRuns, llmUsage,
    anzahl: (fehler.length - systemErrors.length) + (laeufe.length - processRuns.length)
      + (kosten.length - llmUsage.length)
  };
}

function normalisiereMaxZeilen(wert) {
  if (wert == null) return STANDARD_MAX_ZEILEN;
  const n = Number(wert);
  if (!Number.isSafeInteger(n) || n < 1 || n > 5000) {
    throw Error("retention-ungueltige-batchgroesse");
  }
  return n;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

// Nur nachweislicher Budget-Timeout ist Teil-Stopp; SQL-/Constraint-Fehler nie.
function istNachweislicherTimeout(error) {
  if (!error || typeof error !== "object") return false;
  const name = String(error.name || "");
  const code = String(error.code || "");
  const text = String(error.message || "");
  if (name === "AbortError" || name === "TimeoutError") return true;
  if (["ETIMEDOUT", "ABORT_ERR", "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(code)) return true;
  return /^Supabase storage timed out after [1-9]\d*ms(?::|$)/.test(text);
}

// Rein lesend; wirft bei unklarer Ablage (nie still "0 Kandidaten").
async function trockenlauf({ jetztMs = Date.now(), deps = {} } = {}) {
  const storage = deps.storage || require("./storage");
  if (typeof storage.helmutRetentionUebersicht !== "function"
      || typeof storage.helmutJobsBereinigungVorschau !== "function") {
    throw Error("retention-rpc-nicht-verfuegbar");
  }
  const zeit = iso(jetztMs);
  const [uebersicht, jobs] = await Promise.all([
    storage.helmutRetentionUebersicht({ jetzt: zeit }),
    storage.helmutJobsBereinigungVorschau(14)
  ]);
  if (!Array.isArray(uebersicht)) throw Error("retention-uebersicht-unlesbar");
  const klassen = uebersicht
    .map((eintrag) => {
      if (!eintrag || typeof eintrag.klasse !== "string"
          || !Number.isSafeInteger(eintrag.kandidaten) || eintrag.kandidaten < 0) {
        throw Error("retention-uebersicht-unerwartet");
      }
      return { klasse: eintrag.klasse, kandidaten: eintrag.kandidaten, alterTage: eintrag.alterTage ?? null };
    })
    .sort((a, b) => a.klasse.localeCompare(b.klasse));
  klassen.push({ klasse: "erledigte_auftraege", kandidaten: jobs.loeschbar, alterTage: 14,
    geschuetztWartend: jobs.geschuetztWartend, geschuetztLaufend: jobs.geschuetztLaufend,
    geschuetztFehler: jobs.geschuetztFehler, zuJung: jobs.zuJung, gesamt: jobs.gesamt });
  if (typeof storage.readAuthStore === "function") {
    const auth = await storage.readAuthStore({ strict: true, fields: AUTH_LOG_FELDER });
    const plan = planeAuthLogs(auth, jetztMs);
    klassen.push({ klasse: AUTH_LOG_KLASSE, kandidaten: plan.anzahl, alterTage: null });
  }
  const summeKandidaten = klassen.reduce((sum, e) => sum + e.kandidaten, 0);
  return {
    dryRun: true, trockenlauf: true, jetzt: zeit,
    klassen, summe: { kandidaten: summeKandidaten, geloescht: 0 },
    hinweis: "Trockenlauf: keine Daten gelöscht."
  };
}

async function einBatch(storage, klasse, { trockenlauf, maxZeilen, zeit, jetztMs, timeoutMs }) {
  if (klasse === "erledigte_auftraege") {
    if (typeof storage.helmutJobsBereinigen !== "function") throw Error("retention-jobs-rpc-fehlt");
    const r = await storage.helmutJobsBereinigen({ tage: 14, trockenlauf, maxZeilen, timeoutMs });
    return {
      klasse,
      // "betroffen" ist Gesamtbestand; Fortschritt zählt maximaler Batchanteil.
      kandidaten: trockenlauf ? r.betroffen : Math.min(r.betroffen, maxZeilen),
      geloescht: trockenlauf ? 0 : r.geloescht,
      geschuetzt: r.geschuetzt ?? 0,
      grenze: r.grenze || null,
      trockenlauf: r.trockenlauf === true
    };
  }
  if (klasse === AUTH_LOG_KLASSE) {
    if (typeof storage.readAuthStore !== "function" || typeof storage.mutateAuthStore !== "function") {
      throw Error("retention-auth-log-rpc-fehlt");
    }
    const store = await storage.readAuthStore({ strict: true, fields: AUTH_LOG_FELDER });
    if (!store || typeof store !== "object") throw Error("retention-auth-log-unlesbar");
    const geplant = planeAuthLogs(store, jetztMs);
    if (trockenlauf) {
      return { klasse, kandidaten: geplant.anzahl, geloescht: 0, geschuetzt: 0, grenze: null, trockenlauf: true };
    }
    if (geplant.anzahl === 0) {
      return { klasse, kandidaten: 0, geloescht: 0, geschuetzt: 0, grenze: null, trockenlauf: false };
    }
    let entfernt = 0;
    await storage.mutateAuthStore((aktuell) => {
      const plan = planeAuthLogs(aktuell, jetztMs);
      aktuell.systemErrors = plan.systemErrors;
      aktuell.processRuns = plan.processRuns;
      aktuell.llmUsage = plan.llmUsage;
      entfernt = plan.anzahl;
    }, { fields: AUTH_LOG_FELDER });
    return { klasse, kandidaten: geplant.anzahl, geloescht: entfernt,
      geschuetzt: 0, grenze: null, trockenlauf: false };
  }
  if (typeof storage.helmutRetentionBereinigen !== "function") throw Error("retention-rpc-fehlt");
  const r = await storage.helmutRetentionBereinigen({ klasse, trockenlauf, maxZeilen, jetzt: zeit, timeoutMs });
  return {
    klasse,
    kandidaten: r.kandidaten,
    geloescht: trockenlauf ? 0 : r.geloescht,
    geschuetzt: 0,
    grenze: r.grenze || null,
    trockenlauf: r.trockenlauf === true
  };
}

// Batchweise; Zeitgrenze = fertig:false, Fehler brechen ab (Aufrufer alarmiert).
async function fuehreAus({
  trockenlauf: trocken = true,
  maxZeilen = STANDARD_MAX_ZEILEN,
  deadlineMs = Infinity,
  klassen = null,
  jetztMs = Date.now(),
  env = process.env,
  deps = {}
} = {}) {
  const istTrocken = trocken !== false;
  if (!istTrocken && !R.retentionExecuteEnabled(env)) {
    return {
      dryRun: false, trockenlauf: false, skipped: true, reason: "disabled",
      klassen: [], summe: { kandidaten: 0, geloescht: 0 }, fertig: false
    };
  }
  const groesse = normalisiereMaxZeilen(maxZeilen);
  const storage = deps.storage || require("./storage");
  const jetzt = () => (typeof deps.now === "function" ? deps.now() : Date.now());
  const start = jetztMs;
  const liste = Array.isArray(klassen) && klassen.length ? [...klassen] : [...KLASSEN];
  if (liste.some((k) => !KLASSEN.includes(k))) throw Error("retention-unbekannte-klasse");
  if (deadlineMs !== Infinity && !Number.isFinite(deadlineMs)) throw Error("retention-ungueltige-frist");
  const budgetEnde = Number.isFinite(deadlineMs) ? deadlineMs : Infinity;
  const restBudget = () => (budgetEnde === Infinity ? Infinity : budgetEnde - jetzt());
  const budgetTimeout = () => Math.max(1, Math.min(20000, Math.floor(restBudget())));
  const zeitIso = iso(start);
  const ergebnisse = [];
  let summeKandidaten = 0;
  let summeGeloescht = 0;
  let fertig = true;
  let stoppGrund = null;

  for (const klasse of liste) {
    if (jetzt() >= budgetEnde) { fertig = false; break; }
    try {
      if (istTrocken) {
        const r = await einBatch(storage, klasse, {
          trockenlauf: true, maxZeilen: groesse, zeit: zeitIso, jetztMs: start,
          ...(budgetEnde === Infinity ? {} : { timeoutMs: budgetTimeout() })
        });
        ergebnisse.push(r);
        summeKandidaten += r.kandidaten;
        continue;
      }
      let kandidatenKlasse = 0;
      let geloeschtKlasse = 0;
      let batches = 0;
      let klasseFertig = false;
      while (batches < MAX_BATCHES_JE_LAUF) {
        if (jetzt() >= budgetEnde) { stoppGrund = "zeit-oder-batchgrenze"; break; }
        const r = await einBatch(storage, klasse, {
          trockenlauf: false, maxZeilen: groesse, zeit: zeitIso, jetztMs: start,
          ...(budgetEnde === Infinity ? {} : { timeoutMs: budgetTimeout() })
        });
        kandidatenKlasse += r.kandidaten;
        geloeschtKlasse += r.geloescht;
        batches += 1;
        // 0 Kandidaten = fertig; gesperrte = nicht fertig; erschöpft nur Batch < Grenze.
        if (r.kandidaten === 0) {
          klasseFertig = true;
          break;
        }
        if (r.geloescht === 0 || r.geloescht < r.kandidaten) {
          stoppGrund = "nicht-fortschritt";
          break;
        }
        if (r.geloescht < groesse) {
          klasseFertig = true;
          break;
        }
      }
      ergebnisse.push({
        klasse,
        kandidaten: kandidatenKlasse,
        geloescht: geloeschtKlasse,
        batches,
        trockenlauf: false
      });
      summeKandidaten += kandidatenKlasse;
      summeGeloescht += geloeschtKlasse;
      if (!klasseFertig) {
        if (batches >= MAX_BATCHES_JE_LAUF) {
          fertig = false;
          stoppGrund = stoppGrund || "zeit-oder-batchgrenze";
          break;
        }
        fertig = false;
        stoppGrund = stoppGrund || "zeit-oder-batchgrenze";
        break;
      }
    } catch (error) {
      // Nur nachweislicher Timeout am Budgetende ist Teil-Stopp; Fehler werfen.
      if (budgetEnde !== Infinity
          && istNachweislicherTimeout(error)
          && budgetEnde - jetzt() <= 250) {
        fertig = false;
        break;
      }
      const e = error instanceof Error ? error : Error(String(error));
      e.klasse = klasse;
      throw e;
    }
  }
  return {
    dryRun: istTrocken, trockenlauf: istTrocken, fertig,
    jetzt: zeitIso, maxZeilen: groesse,
    klassen: ergebnisse,
    summe: { kandidaten: summeKandidaten, geloescht: summeGeloescht },
    ...(fertig ? {} : { grund: stoppGrund || "zeit-oder-batchgrenze" })
  };
}

function fehlerklasse(error) {
  return String((error && (error.name || error.code)) || "unbekannt")
    .replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) || "unbekannt";
}

function bereinigterGrund(error, klasse) {
  const k = /^[a-z_]{3,60}$/.test(String(klasse || "")) ? String(klasse) : "unbekannt";
  const f = fehlerklasse(error);
  return `speicher-retention-fehlgeschlagen:${k}:${f}`.slice(0, 120);
}

// Meldet über Serverfehler-Eintrag (Telegram-Health-Watch) und Monitoring-Webhook.
async function meldeFehler(error, { jetztMs = Date.now(), klasse = null, deps = {}, env = process.env } = {}) {
  const grund = bereinigterGrund(error, klasse || error?.klasse);
  const bericht = {
    ok: false,
    state: "speicher-retention-fehler",
    severity: "alarm",
    text: "HELMUT Technik: Die automatische Speicherbereinigung wurde sicher abgebrochen. "
      + "Es wurden keine geschützten Daten gelöscht. Bitte die Retention-Prüfung ansehen.",
    healthBlockers: ["speicher-retention-fehler"],
    ereignis: `${grund}:${R.retentionFenster(jetztMs, { HELMUT_RETENTION_AUTO: "on", HELMUT_RETENTION_EXECUTE: "on" }).tag}`
  };
  let systemError = { ok: false };
  try {
    const recorder = deps.recordSystemError
      || ((wert) => require("./accounts").recordSystemError(wert));
    await recorder({ scope: "server", message: grund, path: "worker/retention" });
    systemError = { ok: true };
  } catch (e) {
    systemError = { ok: false, fehlerklasse: fehlerklasse(e) };
  }
  let webhook = { sent: false, skipped: true };
  try {
    const zustellen = deps.deliverWebhook
      || require("./monitoring-webhook").deliverMonitoringWebhook;
    const storage = deps.storage || require("./storage");
    webhook = await zustellen(bericht, {
      env,
      ...(typeof deps.deliverWebhook === "function" ? {} : {
        loadState: () => storage.getMonitoringDeliveryState(),
        saveState: (eintrag) => storage.saveMonitoringDeliveryState(eintrag)
      }),
      ...(typeof deps.now === "function" ? { now: deps.now } : {})
    });
  } catch (e) {
    webhook = { sent: false, skipped: true, reason: fehlerklasse(e) };
  }
  return { gemeldet: grund, systemError, webhook: { sent: webhook?.sent === true, skipped: webhook?.skipped === true,
    reason: webhook?.reason || null } };
}

function autoErlaubt(env = process.env, jetztMs = Date.now()) {
  const f = R.retentionFenster(jetztMs, env);
  return R.retentionAutoEnabled(env) && f.aktiv;
}

const AUTO_STOPPS = new Set(["deckung-unbestaetigt", "ausserhalb-fenster", "bereits-reserviert",
  "verarbeitung-aktiv", "ticket-unwirksam", "kein-sicherer-kandidat"]);

// Genau eine dauerhaft quittierte Reservierung und höchstens eine Ausführung.
// Unklare Antwort wird niemals wiederholt oder in einen manuellen Lauf umgeleitet.
async function autoLauf({
  jetztMs = Date.now(),
  deadlineMs = jetztMs + 5000,
  env = process.env,
  deps = {},
  log = console.log
} = {}) {
  const f = R.retentionFenster(jetztMs, env);
  if (!R.retentionAutoEnabled(env)) return { versucht: false, grund: "auto-aus" };
  if (!f.aktiv) return { versucht: false, grund: f.grund, tag: f.tag };
  try {
    const storage = deps.storage || require("./storage");
    const jetzt = deps.now || Date.now;
    const rpc = async (name, args) => {
      const rest = deadlineMs - jetzt();
      if (!(rest > 0) || !Number.isFinite(rest)) throw Error("retention-auto-frist");
      const rows = await storage.supabaseRequest("/rest/v1/rpc/" + name, {
        method: "POST", body: JSON.stringify(args), timeoutMs: Math.min(5000, rest)
      });
      if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0]?.grund !== "string") {
        throw Error("retention-auto-unerwartet");
      }
      return rows[0];
    };
    const reservierung = await rpc("helmut_telemetrie_retention_reserviere", {});
    let geloescht = 0;
    let grund = reservierung.grund;
    if (grund === "reserviert") {
      if (typeof reservierung.ticket !== "string"
          || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(reservierung.ticket)) {
        throw Error("retention-auto-ticket");
      }
      const antwort = await rpc("helmut_telemetrie_retention_ausfuehren", { p_ticket: reservierung.ticket });
      grund = antwort.grund;
      if (antwort.geloescht !== (grund === "geloescht" ? 1 : 0)) throw Error("retention-auto-anzahl");
      geloescht = antwort.geloescht;
    } else if (!AUTO_STOPPS.has(grund) || reservierung.ticket !== null) {
      throw Error("retention-auto-reservierung");
    }
    if (grund !== "geloescht" && !AUTO_STOPPS.has(grund)) throw Error("retention-auto-unerwartet");
    const fertig = grund !== "verarbeitung-aktiv" || reservierung.grund === "reserviert";
    const ergebnis = { trockenlauf: false, fertig, grund, summe: { geloescht } };
    if (typeof log === "function") {
      log(JSON.stringify({ dienst: "quellenworker", ereignis: "speicher-retention",
        tag: f.tag, fertig, geloescht, grund }));
    }
    return { versucht: true, ok: true, tag: f.tag, ergebnis };
  } catch (error) {
    const meldung = await meldeFehler(error, { jetztMs, klasse: error?.klasse, deps, env });
    if (typeof log === "function") {
      log(JSON.stringify({ dienst: "quellenworker", ereignis: "speicher-retention-fehler",
        tag: f.tag, fehlerklasse: fehlerklasse(error), klasse: /^[a-z_]{3,60}$/.test(String(error?.klasse || "")) ? error.klasse : "unbekannt",
        gemeldet: meldung.systemError?.ok === true || meldung.webhook?.sent === true }));
    }
    return { versucht: true, ok: false, tag: f.tag, fehlerklasse: fehlerklasse(error), meldung };
  }
}

module.exports = {
  STANDARD_MAX_ZEILEN, MAX_BATCHES_JE_LAUF, KLASSEN, AUTH_LOG_KLASSE, planeAuthLogs,
  trockenlauf, fuehreAus, autoLauf, autoErlaubt, meldeFehler,
  normalisiereMaxZeilen, bereinigterGrund, istNachweislicherTimeout
};
