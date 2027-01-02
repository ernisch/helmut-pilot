"use strict";

const fs = require("node:fs");
const os = require("node:os");
const { performance } = require("node:perf_hooks");
const { quellenslot } = require("./quellen-tagesbetrieb");
const { quellenAusfuehrungAusgelagert } = require("./quellen-ausfuehrung");
const { executionLocation } = require("./source-telemetry");

const ORT = "hetzner-de";
const SHA = /^[a-f0-9]{40}$/;
const INSTANZ = /^[a-f0-9]{12}$/;
const WORKER_BELEG = "/run/helmut-quellenworker-aktiv.json";
// Observer :10/:25/:40/:55, einschließlich einer Minute Timer-Toleranz.
const MAX_BELEGALTER_MS = 16 * 60000;
const SLOT_MS = 15 * 60000;
const TIMEOUT_MS = 2000;
// Beides ist Ruhe ohne fällige Arbeit: Entweder ist alles fertig, oder die restlichen Aufträge sind erst später dran.
// Den genannten Bedarf prüft `bestaetigt` selbst nach, auch dass kein Auftrag fällig ist oder läuft.
const RUHE = Object.freeze(["automatik-erledigt", "automatik-wartet"]);
const slotVon = zeit => Math.floor(zeit / SLOT_MS) * SLOT_MS;
const iso = zeit => new Date(zeit).toISOString();
const storePfad = "/rest/v1/helmut_store";

function zeile(env) {
  const store = env.HELMUT_SUPABASE_STORE_ID || "main";
  return /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(store) ? store + "-quellen-leerlauf-hetzner" : null;
}

function workerBeleg() {
  let fd;
  try {
    fd = fs.openSync(WORKER_BELEG, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== 0 || (stat.mode & 0o022) || stat.nlink !== 1 || stat.size > 512) return null;
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function gueltigerWorker(beleg, jetztMs) {
  return beleg?.version === 1 && SHA.test(beleg.commit) && INSTANZ.test(beleg.instanz)
    && Number.isSafeInteger(beleg.gestartetMs) && Number.isSafeInteger(beleg.beobachtetMs)
    && beleg.gestartetMs > 0 && beleg.gestartetMs <= beleg.beobachtetMs
    && beleg.beobachtetMs <= jetztMs && jetztMs - beleg.beobachtetMs <= MAX_BELEGALTER_MS;
}

async function schreibe({ startMs, jetztMs, ergebnis, env = process.env, instanz = os.hostname(),
  prozessStartMs = Math.floor(performance.timeOrigin), request = require("./storage").supabaseRequest } = {}) {
  const id = zeile(env), commit = env.HELMUT_COMMIT_SHA;
  if (!id || !INSTANZ.test(instanz) || !quellenAusfuehrungAusgelagert(env) || executionLocation(env) !== ORT || !SHA.test(commit || "")
      || !Number.isSafeInteger(prozessStartMs) || prozessStartMs <= 0 || prozessStartMs > startMs
      || !quellenslot(startMs) || !quellenslot(jetztMs) || slotVon(startMs) !== slotVon(jetztMs) || jetztMs < startMs) return null;
  const ruhe = ergebnis?.uebersprungen === true && ergebnis.verarbeitet === false && !ergebnis.arbeitsfenster
    && RUHE.includes(ergebnis.grund) && !require("./worker-betrieb").quellenmodusAus(env);
  const data = { version: 2, ort: ORT, commit, instanz, slot: iso(slotVon(startMs)), beobachtetAm: iso(jetztMs),
    entscheidung: ruhe ? ergebnis.grund : "unbestaetigt" };
  // Nur ein nachweislich später gestarteter Prozess darf einen positiven
  // Beleg desselben Slots ersetzen. Derselbe Prozess und verspätete Vorgänger
  // scheitern am Startzeitvergleich. Einen entkräfteten Slot öffnet niemand neu.
  const nachNeustart = ruhe ? ",data->>beobachtetAm.lt." + iso(prozessStartMs) : "";
  // PostgREST 12.2 filtert die PATCH-Rückgabe erneut mit dem logischen Filter.
  // Dazu braucht es data und den eq-Zweig, den der äußere lt-Filter beim UPDATE ausschließt.
  const filter = new URLSearchParams({ id: "eq." + id, "data->>beobachtetAm": "lt." + data.beobachtetAm, select: "id,data",
    or: "(data->>slot.lt." + data.slot
      + ",and(data->>slot.eq." + data.slot + ",data->>entscheidung.in.(" + RUHE.join(",") + ")" + nachNeustart + ")"
      + ",data->>beobachtetAm.eq." + data.beobachtetAm + ")" });
  try {
    // Atomarer Zeitvergleich für dieselbe Zeile. Eine verspätete Antwort oder
    // ein älteres Fenster darf den jüngeren Entscheid nie überschreiben.
    const rows = await request(storePfad + "?" + filter, { method: "PATCH", timeoutMs: TIMEOUT_MS,
      headers: { Prefer: "return=representation" }, body: JSON.stringify({ data }) });
    if (Array.isArray(rows) && rows.length === 0) {
      // Kaltstart; ein bereits vorhandener gleichzeitiger/jüngerer Stand gewinnt.
      await request(storePfad, { method: "POST", timeoutMs: TIMEOUT_MS,
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" }, body: JSON.stringify({ id, data }) });
      return true;
    }
    return Array.isArray(rows) && rows.length === 1 && rows[0]?.id === id;
  } catch {
    return false;
  }
}

function liestAutomatik({ env, request, now }) {
  // Der Produzent bestätigt den Quellenmodus. Der Watch prüft den Bedarf
  // desselben Ganztagsvertrags; er übernimmt keinen lokalen Abrufmodus.
  return require("./quellen-automatik").pruefe({ ganztags: true, now, env: { ...env, HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SOURCE_MODE: "" },
    deps: { request: (ziel, opts) => request(ziel, { ...opts, timeoutMs: TIMEOUT_MS }) } });
}

async function bestaetigt({ jetztMs, leseWorker = workerBeleg, leseZeit = Date.now, env = process.env,
  request = require("./storage").supabaseRequest, pruefe = liestAutomatik } = {}) {
  const id = zeile(env);
  if (!id || !quellenAusfuehrungAusgelagert(env)) return false;
  try {
    const worker = leseWorker();
    if (!gueltigerWorker(worker, leseZeit())) return false;
    const query = new URLSearchParams({ id: "eq." + id, select: "id,data,updated_at", limit: "2" });
    const rows = await request(storePfad + "?" + query, { method: "GET", timeoutMs: TIMEOUT_MS });
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.id !== id) return false;
    const { data, updated_at: gespeichertAm } = rows[0];
    const beobachtet = Date.parse(data?.beobachtetAm), gespeichert = Date.parse(gespeichertAm);
    const slot = slotVon(jetztMs);
    if (data?.version !== 2 || data.ort !== ORT || data.commit !== worker.commit || data.instanz !== worker.instanz
        || !RUHE.includes(data.entscheidung) || beobachtet < worker.gestartetMs
        || !quellenslot(beobachtet) || data.slot !== iso(slot) || slotVon(beobachtet) !== slot
        || beobachtet > jetztMs || !(gespeichert >= slot && gespeichert <= jetztMs)) return false;
    // Ein aktuell fälliger Planrest, ein unklarer Zustand oder eine geänderte
    // Zuständigkeit überstimmt den historischen Istwert dieses Slots.
    // Maßgeblich ist, was bei der Prüfung des Workers fällig war. Was erst danach fällig wird, holt sein nächster Slot.
    // Lässt er es dort liegen, fehlt für jenen Slot der Beleg und die Warnung kommt.
    const bedarf = await pruefe({ env, request, now: () => beobachtet });
    if (!RUHE.includes(bedarf?.grund) || bedarf.erlaubt !== false) return false;
    const offen = new URLSearchParams({ select: "id", limit: "1",
      job_type: "in.(" + require("./worker-betrieb").ALLE_TYPEN.join(",") + ")",
      or: "(and(status.eq.wartend,due_at.lte." + iso(beobachtet) + "),status.eq.laeuft)" });
    const jobs = await request("/rest/v1/helmut_jobs?" + offen, { method: "GET", timeoutMs: TIMEOUT_MS });
    if (!Array.isArray(jobs) || jobs.length !== 0) return false;
    const danach = leseWorker();
    return gueltigerWorker(danach, leseZeit()) && danach.commit === worker.commit
      && danach.instanz === worker.instanz && danach.gestartetMs === worker.gestartetMs;
  } catch {
    return false;
  }
}

module.exports = { schreibe, bestaetigt };
