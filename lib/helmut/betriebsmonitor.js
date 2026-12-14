"use strict";

const VERSION = 2;
const HTTP_ANTWORT_LIMIT = 4096;
// 45 Minuten redaktionelle Ruhe, Starttoleranz und ein Reservefenster.
const QUITTUNG_MAX_ALTER_MS = 75 * 60000;
// Fünf Minuten reguläre Slotdauer plus Reserve für die Abschlussquittung.
const LAUF_MAX_DAUER_MS = 7 * 60000;
const BEFUNDE = Object.freeze({
  queueUnbekannt: "warteschlange-unbestimmt",
  queueKritisch: "warteschlange-kritisch",
  lease: "lease-abgelaufen",
  terminal: "auftraege-terminal-offen",
  casUnbekannt: "analyse-status-unbestimmt",
  casOffen: "analyse-ausgang-ungeklaert",
  laufUnbekannt: "quellenlauf-unbestimmt",
  laufFehler: "quellenlauf-fehlgeschlagen",
  laufAlt: "quellenlauf-veraltet",
  laufHaengt: "quellenlauf-ohne-abschluss",
  laufTeil: "quellenlauf-abschluss-offen",
  pipelineUnbekannt: "pipelinelauf-unbestimmt",
  pipelineFehler: "pipelinelauf-fehlgeschlagen",
  pipelineHaengt: "pipelinelauf-ohne-abschluss",
  pipelineTeil: "pipelinelauf-abschluss-offen",
  serverUnbekannt: "serverfehlerstatus-unbestimmt",
  serverFehler: "serverfehler-seit-vorigem-morgenfenster",
  mandatUnbekannt: "aktive-mandate-unbestimmt",
  ausgabeFehlt: "briefing-zur-frist-fehlt",
  ausgabeSpaet: "briefing-erst-nach-frist-belegt",
  ausgabeUnbekannt: "briefing-frist-unbestimmt",
  paketTeilweise: "briefing-paket-unvollstaendig",
  quellenOffen: "pflichtquellen-unvollstaendig",
  quellenUnbekannt: "pflichtquellen-unbestimmt"
});

function laufBefund(lauf, jetztMs, manuell) {
  if (manuell && lauf === null) return null;
  const unbekannt = manuell ? BEFUNDE.pipelineUnbekannt : BEFUNDE.laufUnbekannt;
  const start = Date.parse(lauf?.startedAt);
  if (!Number.isFinite(start) || start > jetztMs) return unbekannt;
  const alter = jetztMs - start;
  // Für den manuellen Rückweg wird nur ein Störungsbefund im aktuellen Beobachtungsfenster erwartet.
  if (alter > QUITTUNG_MAX_ALTER_MS) return manuell ? null : BEFUNDE.laufAlt;
  if (lauf.status === "running") {
    if (lauf.createdAt !== null) return unbekannt;
    return alter > LAUF_MAX_DAUER_MS ? (manuell ? BEFUNDE.pipelineHaengt : BEFUNDE.laufHaengt) : null;
  }
  const ende = Date.parse(lauf.createdAt);
  if (!Number.isFinite(ende) || ende < start || ende > jetztMs) return unbekannt;
  if (["failed", "error"].includes(lauf.status)) return manuell ? BEFUNDE.pipelineFehler : BEFUNDE.laufFehler;
  if (lauf.status === "success" && lauf.abschlussUnauffaellig === true) return null;
  if (lauf.status === "partial" && lauf.planungsrestFortsetzbar === true) return null;
  if (["success", "partial"].includes(lauf.status)) return manuell ? BEFUNDE.pipelineTeil : BEFUNDE.laufTeil;
  return unbekannt;
}

async function leseAntwort(response, limit) {
  if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "application/json"
      || !response.body || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new Error("monitor-antwort-ungueltig");
  }
  const bytes = Buffer.alloc(limit);
  let position = 0;
  for await (const chunk of response.body) {
    if (chunk.byteLength > limit - position) throw new Error("monitor-antwortlimit");
    bytes.set(chunk, position);
    position += chunk.byteLength;
  }
  return JSON.parse(bytes.toString("utf8", 0, position));
}

module.exports = { VERSION, BEFUNDE, HTTP_ANTWORT_LIMIT, laufBefund, leseAntwort };
