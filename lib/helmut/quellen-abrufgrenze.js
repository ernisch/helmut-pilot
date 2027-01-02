"use strict";

// Abrufgrenzen für erlaubte Quellen. Bis zum 02.01.2027 hieß das Modul google-news-hardening.js; die Google-Teile sind mit
// Abbauplan Schritt D entfernt. Geblieben ist, was andere Anbieter mitbenutzen:
//   1. Abrufgrenze: höchstens n Abrufe zugleich und ein Mindestabstand (Abrufabstand je Host, crawler.fetchUrl),
//   2. Gedächtnis geteilter Pressesuchen: dieselbe GDELT-Suche mehrerer Mandate läuft je Durchlauf nur einmal,
//   3. Lesen des Retry-After-Headers.
// Reine Logik mit injizierbarer Uhr und Wartefunktion, offline prüfbar.

// ── Gedächtnis geteilter Pressesuchen ───────────────────────────────────────────
// Der Dokumentenkorpus ist global. Holt ein Durchlauf für ein zweites Mandat dieselbe Suche, entstehen keine neuen
// Dokumente. Der Weg gilt dann als 'skipped-shared', weder Erfolg noch Fehler.
// HELMUT_SHARED_PATH_DEDUP=off schaltet das Gedächtnis aus, HELMUT_SHARED_PATH_WINDOW_MS ändert das Zeitfenster.
function sharedPathDedupEnabled(env = process.env) {
  const v = String(env.HELMUT_SHARED_PATH_DEDUP || "").trim().toLowerCase();
  return !(v === "off" || v === "0" || v === "false" || v === "aus");
}

const FENSTER_STANDARD_MS = 15 * 60 * 1000;
// Ein ungültiger Wert fällt auf den Standard zurück, nie auf "unbegrenzt".
function sharedPathWindowMs(env = process.env) {
  const n = Number(String(env.HELMUT_SHARED_PATH_WINDOW_MS ?? "").trim());
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : FENSTER_STANDARD_MS;
}

// Alle Suchadressen einer Quelle als stabiler, sortierter Schlüssel. null = kein Suchweg, dann greift das Gedächtnis nie.
function sharedFetchKey(source = {}) {
  const { istGdeltQuelle } = require("./gdelt-suche");
  const urls = [source.rssUrl, source.url, ...(Array.isArray(source.rssUrls) ? source.rssUrls : [])]
    .map((u) => String(u || "").trim())
    .filter((u) => istGdeltQuelle({ rssUrl: u }));
  if (!urls.length) return null;
  return Array.from(new Set(urls)).sort().join("\n");
}

// `maxEntries` verhindert unbegrenztes Wachstum in einem langlebigen Prozess.
function createSharedFetchLedger({ windowMs = FENSTER_STANDARD_MS, maxEntries = 1000, now = () => Date.now() } = {}) {
  const seen = new Map(); // key -> letzter Abrufzeitpunkt (ms)
  const prune = (nowMs) => {
    for (const [key, at] of seen) if (nowMs - at >= windowMs) seen.delete(key);
    while (seen.size > maxEntries) seen.delete(seen.keys().next().value);
  };
  return {
    seenRecently(source) {
      const key = sharedFetchKey(source);
      if (!key) return false;
      const nowMs = now();
      const at = seen.get(key);
      if (at == null) return false;
      if (nowMs - at >= windowMs) { seen.delete(key); return false; }
      return true;
    },
    // Nur für tatsächlich ausgeführte Abrufe vermerken.
    note(source) {
      const key = sharedFetchKey(source);
      if (!key) return false;
      const nowMs = now();
      seen.set(key, nowMs);
      prune(nowMs);
      return true;
    },
    size() { return seen.size; }
  };
}

// Prozessweites Gedächtnis, null = ausgeschaltet. Bei geänderter Fensterbreite entsteht es neu.
let processLedger = null;
let processLedgerWindowMs = null;
function sharedFetchLedger(env = process.env) {
  if (!sharedPathDedupEnabled(env)) return null;
  const windowMs = sharedPathWindowMs(env);
  if (!processLedger || processLedgerWindowMs !== windowMs) {
    processLedger = createSharedFetchLedger({ windowMs });
    processLedgerWindowMs = windowMs;
  }
  return processLedger;
}

// Nur für Tests: prozessweites Gedächtnis zurücksetzen.
function resetSharedFetchLedger() {
  processLedger = null;
  processLedgerWindowMs = null;
}

// Retry-After-Header (Sekunden ODER HTTP-Datum) -> Millisekunden. null = fehlt/unbrauchbar. Negativ wird auf 0 geklemmt.
function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  const raw = String(headerValue ?? "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const asDate = Date.parse(raw);
  if (!Number.isNaN(asDate)) return Math.max(0, asDate - nowMs);
  return null;
}

// ── Abrufgrenze: Parallelität und Mindestabstand ────────────────────────────────
// `spacingAfterEnd` zählt den Abstand ab dem ENDE des vorigen Abrufs, `schedule(fn, { sleep })` wartet abbrechbar.
function createAbrufgrenze({ concurrency: gleichzeitig = 1, minSpacingMs: abstandMs = 0, spacingAfterEnd = false } = {}, deps = {}) {
  const concurrency = Math.max(1, Math.floor(gleichzeitig || 1));
  const minSpacingMs = Math.max(0, Math.floor(abstandMs || 0));
  const now = deps.now || Date.now;
  const sleep = deps.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let active = 0;
  const queue = [];
  let nextAllowedStart = 0;
  let spacingChain = Promise.resolve();

  function acquire() {
    if (active < concurrency) { active += 1; return Promise.resolve(); }
    return new Promise((resolve) => queue.push(resolve)).then(() => { active += 1; });
  }
  function release() {
    active -= 1;
    const next = queue.shift();
    if (next) next();
  }

  // Serialisiert die Start-Reservierung: jeder Start liegt >= minSpacingMs nach dem vorherigen.
  function reserveStart(warte = sleep) {
    const step = spacingChain.then(async () => {
      const waitMs = Math.max(0, nextAllowedStart - now());
      nextAllowedStart = now() + waitMs + minSpacingMs;
      if (waitMs > 0) await warte(waitMs);
    });
    spacingChain = step.catch(() => {});
    return step;
  }

  async function schedule(fn, optionen = {}) {
    await acquire();
    try {
      if (minSpacingMs > 0) await reserveStart(optionen.sleep);
      return await fn();
    } finally {
      if (spacingAfterEnd === true) nextAllowedStart = now() + minSpacingMs;
      release();
    }
  }

  return { schedule };
}

module.exports = {
  sharedPathDedupEnabled,
  sharedPathWindowMs,
  sharedFetchKey,
  createSharedFetchLedger,
  sharedFetchLedger,
  resetSharedFetchLedger,
  parseRetryAfterMs,
  createAbrufgrenze
};
