"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { quellenslot } = require("./quellen-tagesbetrieb");
const { quellenAusfuehrungAusgelagert } = require("./quellen-ausfuehrung");
const { executionLocation } = require("./source-telemetry");

const ORT = "hetzner-de";
const SHA = /^[a-f0-9]{40}$/;
const SLOT_MS = 15 * 60000;
const TIMEOUT_MS = 2000;
const slotVon = zeit => Math.floor(zeit / SLOT_MS) * SLOT_MS;
const iso = zeit => new Date(zeit).toISOString();
const storePfad = "/rest/v1/helmut_store";

function zeile(env) {
  const store = env.HELMUT_SUPABASE_STORE_ID || "main";
  return /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(store) ? store + "-quellen-leerlauf-hetzner" : null;
}

function appRelease() {
  // Relativ zum wirklich geladenen App-Release. Der private Systemd-Watch
  // erbt im Unterschied zur App keine Release-Kennung aus seiner Umgebung.
  try {
    const roh = fs.readFileSync(path.join(__dirname, "../../release.env"), "utf8");
    const treffer = roh.match(/^HELMUT_COMMIT_SHA=[a-f0-9]{40}$/gm);
    return treffer?.length === 1 ? treffer[0].slice("HELMUT_COMMIT_SHA=".length) : null;
  } catch {
    return null;
  }
}

async function schreibe({ startMs, jetztMs, ergebnis, env = process.env,
  request = require("./storage").supabaseRequest } = {}) {
  const id = zeile(env), commit = env.HELMUT_COMMIT_SHA;
  if (!id || !quellenAusfuehrungAusgelagert(env) || executionLocation(env) !== ORT || !SHA.test(commit || "")
      || !quellenslot(startMs) || !quellenslot(jetztMs) || slotVon(startMs) !== slotVon(jetztMs) || jetztMs < startMs) return null;
  const erledigt = ergebnis?.uebersprungen === true && ergebnis.verarbeitet === false && !ergebnis.arbeitsfenster
    && ergebnis.grund === "automatik-erledigt" && !require("./worker-betrieb").quellenmodusAus(env);
  const data = { version: 1, ort: ORT, commit, slot: iso(slotVon(startMs)), beobachtetAm: iso(jetztMs),
    entscheidung: erledigt ? "automatik-erledigt" : "unbestaetigt" };
  const filter = new URLSearchParams({ id: "eq." + id, "data->>beobachtetAm": "lt." + data.beobachtetAm, select: "id" });
  const aeltererSlot = "data->>slot.lt." + data.slot;
  // Ein Slot darf positiv bestätigt und danach höchstens noch entkräftet
  // werden. Ein erneuter Start im selben Slot macht einen Fehler nicht grün.
  filter.set("or", erledigt ? "(" + aeltererSlot + ")"
    : "(" + aeltererSlot + ",and(data->>slot.eq." + data.slot + ",data->>entscheidung.eq.automatik-erledigt))");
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

function liestAutomatik({ env, request }) {
  // Der Produzent bestätigt den Quellenmodus. Der Watch prüft den Bedarf
  // desselben Ganztagsvertrags; er übernimmt keinen lokalen Abrufmodus.
  return require("./quellen-automatik").pruefe({ ganztags: true, env: { ...env, HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SOURCE_MODE: "" },
    deps: { request: (ziel, opts) => request(ziel, { ...opts, timeoutMs: TIMEOUT_MS }) } });
}

async function bestaetigt({ jetztMs, release = appRelease(), env = process.env,
  request = require("./storage").supabaseRequest, pruefe = liestAutomatik } = {}) {
  const id = zeile(env);
  if (!id || !SHA.test(release || "") || !quellenAusfuehrungAusgelagert(env)) return false;
  try {
    const query = new URLSearchParams({ id: "eq." + id, select: "id,data,updated_at", limit: "2" });
    const rows = await request(storePfad + "?" + query, { method: "GET", timeoutMs: TIMEOUT_MS });
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.id !== id) return false;
    const { data, updated_at: gespeichertAm } = rows[0];
    const beobachtet = Date.parse(data?.beobachtetAm), gespeichert = Date.parse(gespeichertAm);
    const slot = slotVon(jetztMs);
    if (data?.version !== 1 || data.ort !== ORT || data.commit !== release || data.entscheidung !== "automatik-erledigt"
        || !quellenslot(beobachtet) || data.slot !== iso(slot) || slotVon(beobachtet) !== slot
        || beobachtet > jetztMs || !(gespeichert >= slot && gespeichert <= jetztMs)) return false;
    // Ein aktuell fälliger Planrest, ein unklarer Zustand oder eine geänderte
    // Zuständigkeit überstimmt den historischen Istwert dieses Slots.
    const bedarf = await pruefe({ env, request });
    if (bedarf?.grund !== "automatik-erledigt" || bedarf.erlaubt !== false) return false;
    const offen = new URLSearchParams({ select: "id", limit: "1",
      job_type: "in.(" + require("./worker-betrieb").ALLE_TYPEN.join(",") + ")",
      or: "(and(status.eq.wartend,due_at.lte." + iso(jetztMs) + "),status.eq.laeuft)" });
    const jobs = await request("/rest/v1/helmut_jobs?" + offen, { method: "GET", timeoutMs: TIMEOUT_MS });
    return Array.isArray(jobs) && jobs.length === 0;
  } catch {
    return false;
  }
}

module.exports = { schreibe, bestaetigt };
