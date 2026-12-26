"use strict";

// Automatischer belegter KO-Abschluss: periodischer, begrenzter Worker-Lauf.
// Default AUS (HELMUT_KO_ABSCHLUSS_AUTO=on), nur im Nachtfenster 01:30-04:00
// Berlin und nie waehrend eines Quellen-Slots. Standard der DB-RPC ist der
// Trockenlauf; ausgefuehrt wird nur mit Schalter. Fehler brechen fail closed ab;
// nur nachweisliche Timeouts am Zeitbudget sind ein Teil-Stopp. Kein Modell,
// kein Netz, keine Rueckdatierung.

const { berlinZeitpunkt } = require("./briefing-frische");
const { istNachweislicherTimeout } = require("./retention-lauf");

const REGEL = "dip-amtlich-endbeleg-v1";
const STANDARD_MAX_VORGAENGE = 25;
const MAX_VORGAENGE = 100;
const MAX_BATCHES_JE_LAUF = 4;

function flagOn(value) {
  return ["1", "true", "on", "yes", "ja"].includes(String(value || "").trim().toLowerCase());
}

function autoEnabled(env = process.env) {
  return flagOn(env && env.HELMUT_KO_ABSCHLUSS_AUTO);
}

// Nachtfenster 01:30-04:00 Berlin; ohne Schalter inaktiv.
function fenster(nowMs = Date.now(), env = process.env) {
  if (!(env === undefined || env === null || autoEnabled(env))) {
    return { aktiv: false, tag: null, endeMs: null, grund: "auto-aus" };
  }
  const teile = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
  }).formatToParts(new Date(nowMs));
  const wert = (typ) => teile.find((p) => p.type === typ)?.value;
  const tag = `${wert("year")}-${wert("month")}-${wert("day")}`;
  const stunde = Number(wert("hour")), minute = Number(wert("minute"));
  if (!Number.isFinite(stunde) || !Number.isFinite(minute) || !tag) {
    return { aktiv: false, tag: null, endeMs: null, grund: "zeit-unbestimmt" };
  }
  const aktiv = (stunde === 1 && minute >= 30) || stunde === 2 || stunde === 3;
  const ende = aktiv ? berlinZeitpunkt(tag, 4, 0) : null;
  return { aktiv, tag, endeMs: ende ? ende.getTime() : null, grund: aktiv ? "nachtfenster" : "ausserhalb-nachtfenster" };
}

function normalisiereMaxVorgaenge(wert) {
  if (wert == null) return STANDARD_MAX_VORGAENGE;
  const n = Number(wert);
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_VORGAENGE) {
    throw Error("ko-abschluss-ungueltige-batchgroesse");
  }
  return n;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

function validiereAntwort(r, { trockenlauf, maxVorgaenge }) {
  if (!r || typeof r !== "object" || Array.isArray(r)
      || r.trockenlauf !== trockenlauf
      || !Array.isArray(r.vorgaenge) || r.vorgaenge.length > maxVorgaenge) {
    throw Error("ko-abschluss-unerwartet");
  }
  const gesehen = new Set();
  let summe = 0;
  const vorgaenge = r.vorgaenge.map((v) => {
    if (!v || typeof v !== "object"
        || typeof v.vorgangId !== "string" || !v.vorgangId.trim()
        || gesehen.has(v.vorgangId)
        || !Number.isSafeInteger(v.geaenderteZeilen) || v.geaenderteZeilen < 0
        || v.regel !== REGEL
        || typeof v.abschlussBeleg !== "string" || !v.abschlussBeleg.trim()
        || v.abschlussBeleg.length > 500
        || /[\u0000-\u001f\u007f]/.test(v.abschlussBeleg)
        || (trockenlauf && v.geaenderteZeilen !== 0)
        || (!trockenlauf && v.geaenderteZeilen < 1)) {
      throw Error("ko-abschluss-unerwartet");
    }
    gesehen.add(v.vorgangId);
    if (!trockenlauf) summe += v.geaenderteZeilen;
    return { ...v };
  });
  if (r.kandidaten !== vorgaenge.length || r.abgeschlossen !== (trockenlauf ? 0 : summe)) {
    throw Error("ko-abschluss-unerwartet");
  }
  return { ...r, vorgaenge };
}

// Batchweise; Zeitgrenze = fertig:false, echte Fehler werden geworfen.
async function fuehreAus({
  trockenlauf: trocken = true,
  maxVorgaenge = STANDARD_MAX_VORGAENGE,
  deadlineMs = Infinity,
  jetztMs = Date.now(),
  env = process.env,
  deps = {}
} = {}) {
  const istTrocken = trocken !== false;
  if (!istTrocken && !autoEnabled(env)) {
    return {
      dryRun: false, trockenlauf: false, skipped: true, reason: "disabled",
      fertig: false, kandidaten: 0, abgeschlossen: 0, vorgaenge: []
    };
  }
  const groesse = normalisiereMaxVorgaenge(maxVorgaenge);
  if (deadlineMs !== Infinity && !Number.isFinite(deadlineMs)) throw Error("ko-abschluss-ungueltige-frist");
  const storage = deps.storage || require("./storage");
  if (typeof storage.helmutKoAutomatischAbschliessen !== "function") {
    throw Error("ko-abschluss-rpc-fehlt");
  }
  const jetzt = () => (typeof deps.now === "function" ? deps.now() : Date.now());
  const start = jetztMs;
  const budgetEnde = Number.isFinite(deadlineMs) ? deadlineMs : Infinity;
  const restBudget = () => (budgetEnde === Infinity ? Infinity : budgetEnde - jetzt());
  const budgetTimeout = () => Math.max(1, Math.min(20000, Math.floor(restBudget())));
  let batches = 0;
  let kandidaten = 0;
  let abgeschlossen = 0;
  const vorgaenge = [];
  let fertig = istTrocken;
  let stoppGrund = null;

  while (batches < MAX_BATCHES_JE_LAUF) {
    if (jetzt() >= budgetEnde) {
      fertig = false;
      stoppGrund = "zeit-oder-batchgrenze";
      break;
    }
    try {
      const r = validiereAntwort(await storage.helmutKoAutomatischAbschliessen({
        trockenlauf: istTrocken,
        maxVorgaenge: groesse,
        ...(budgetEnde === Infinity ? {} : { timeoutMs: budgetTimeout() })
      }), { trockenlauf: istTrocken, maxVorgaenge: groesse });
      kandidaten += r.kandidaten;
      vorgaenge.push(...r.vorgaenge);
      if (!istTrocken) abgeschlossen += r.abgeschlossen;
      if (istTrocken) break;
      batches += 1;
      if (r.vorgaenge.length < groesse) {
        fertig = true;
        break;
      }
      if (r.abgeschlossen === 0) {
        stoppGrund = "nicht-fortschritt";
        break;
      }
    } catch (error) {
      if (budgetEnde !== Infinity
          && istNachweislicherTimeout(error)
          && budgetEnde - jetzt() <= 250) {
        fertig = false;
        stoppGrund = "zeit-oder-batchgrenze";
        break;
      }
      throw error;
    }
  }
  if (!istTrocken && !fertig && !stoppGrund) stoppGrund = "zeit-oder-batchgrenze";
  return {
    dryRun: istTrocken, trockenlauf: istTrocken, fertig,
    jetzt: iso(start), maxVorgaenge: groesse, batches,
    kandidaten, abgeschlossen, vorgaenge,
    ...(fertig ? {} : { grund: stoppGrund || "zeit-oder-batchgrenze" })
  };
}

function fehlerklasse(error) {
  return String((error && (error.name || error.code)) || "unbekannt")
    .replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) || "unbekannt";
}

async function meldeFehler(error, { deps = {}, deadlineMs = Infinity, jetzt = Date.now } = {}) {
  const f = fehlerklasse(error);
  const grund = `ko-abschluss-fehlgeschlagen:${f}`.slice(0, 120);
  const rest = Number.isFinite(deadlineMs) ? deadlineMs - jetzt() : Infinity;
  if (rest <= 0) {
    return { gemeldet: grund, systemError: { ok: false, fehlerklasse: "zeitbudget" } };
  }
  let systemError = { ok: false };
  try {
    const recorder = deps.recordSystemError
      || ((wert) => require("./accounts").recordSystemError(wert));
    const aufnahme = Promise.resolve().then(() =>
      recorder({ scope: "server", message: grund, path: "worker/ko-abschluss" }));
    if (Number.isFinite(rest)) {
      const ergebnis = await new Promise((resolve) => {
        let fertig = false;
        const timer = setTimeout(() => {
          if (fertig) return;
          fertig = true;
          resolve({ zeitbudget: true });
        }, Math.max(1, rest));
        aufnahme.then(
          () => { if (fertig) return; fertig = true; clearTimeout(timer); resolve({ ok: true }); },
          (e) => { if (fertig) return; fertig = true; clearTimeout(timer); resolve({ fehler: e }); }
        );
      });
      if (ergebnis.zeitbudget) systemError = { ok: false, fehlerklasse: "zeitbudget" };
      else if (ergebnis.fehler) systemError = { ok: false, fehlerklasse: fehlerklasse(ergebnis.fehler) };
      else systemError = { ok: true };
    } else {
      await aufnahme;
      systemError = { ok: true };
    }
  } catch (e) {
    systemError = { ok: false, fehlerklasse: fehlerklasse(e) };
  }
  return { gemeldet: grund, systemError };
}

function autoErlaubt(env = process.env, jetztMs = Date.now()) {
  const f = fenster(jetztMs, env);
  return autoEnabled(env) && f.aktiv;
}

// Automatikaufruf im Worker: Default AUS, nur mit Schalter im Nachtfenster.
async function autoLauf({
  jetztMs = Date.now(),
  deadlineMs = jetztMs + 60000,
  maxVorgaenge = STANDARD_MAX_VORGAENGE,
  env = process.env,
  deps = {},
  log = console.log
} = {}) {
  const f = fenster(jetztMs, env);
  if (!autoEnabled(env)) return { versucht: false, grund: "auto-aus" };
  if (!f.aktiv) return { versucht: false, grund: f.grund, tag: f.tag };
  try {
    const ergebnis = await fuehreAus({
      trockenlauf: false, maxVorgaenge, deadlineMs, jetztMs, env, deps
    });
    if (typeof log === "function") {
      log(JSON.stringify({ dienst: "quellenworker", ereignis: "ko-abschluss",
        tag: f.tag, fertig: ergebnis.fertig === true,
        abgeschlossen: ergebnis.abgeschlossen ?? 0,
        kandidaten: ergebnis.kandidaten ?? 0,
        regel: REGEL }));
    }
    return { versucht: true, ok: true, tag: f.tag, ergebnis };
  } catch (error) {
    const jetzt = () => (typeof deps.now === "function" ? deps.now() : Date.now());
    const meldungsLog = (gemeldet) => {
      if (typeof log === "function") {
        log(JSON.stringify({ dienst: "quellenworker", ereignis: "ko-abschluss-fehler",
          tag: f.tag, fehlerklasse: fehlerklasse(error), gemeldet }));
      }
    };
    meldungsLog(false);
    const meldung = await meldeFehler(error, { deps, deadlineMs, jetzt });
    if (meldung.systemError?.ok === true) meldungsLog(true);
    return { versucht: true, ok: false, tag: f.tag, fehlerklasse: fehlerklasse(error), meldung };
  }
}

module.exports = {
  REGEL, STANDARD_MAX_VORGAENGE, MAX_VORGAENGE, MAX_BATCHES_JE_LAUF,
  flagOn, autoEnabled, autoErlaubt, fenster, normalisiereMaxVorgaenge,
  fuehreAus, autoLauf, meldeFehler, fehlerklasse
};
