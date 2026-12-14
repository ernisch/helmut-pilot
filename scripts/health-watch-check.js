"use strict";

const { VERSION, BEFUNDE, HTTP_ANTWORT_LIMIT, leseAntwort } = require("../lib/helmut/betriebsmonitor");
const APP_ORIGIN = "https://helmut-pilot.vercel.app";
const bekannteBefunde = new Set(Object.values(BEFUNDE));

async function run({ baseUrl = APP_ORIGIN, cronSecret = "", fetch = globalThis.fetch } = {}) {
  const fehler = code => ({ ok: false, befunde: [code] });
  let origin;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" || url.href !== url.origin + "/") throw new Error("ungueltige-herkunft");
    origin = url.origin;
  } catch {
    return fehler("monitor-herkunft-ungueltig");
  }
  if (!cronSecret || cronSecret.length > 2048) return fehler("monitor-zugang-fehlt");
  try {
    const response = await fetch(origin + "/api/cron/betriebsmonitor?morgen=1", {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(25000),
      headers: { Accept: "application/json", Authorization: "Bearer " + cronSecret }
    });
    if (response.status === 429) {
      await response.body?.cancel();
      return fehler("monitor-kontingent-erreicht");
    }
    const daten = await leseAntwort(response, HTTP_ANTWORT_LIMIT);
    if (daten?.version !== VERSION || daten.modus !== "morgen" || daten.morgen !== "geprueft"
        || !Array.isArray(daten.befunde) || !daten.befunde.every(code => bekannteBefunde.has(code))
        || daten.ok !== (daten.befunde.length === 0)) return fehler("monitor-antwort-unbestimmt");
    return { ok: daten.ok, befunde: [...new Set(daten.befunde)].sort() };
  } catch {
    return fehler("monitor-nicht-erreichbar");
  }
}

module.exports = { run };

if (require.main === module) {
  run({ baseUrl: process.env.BASE_URL || APP_ORIGIN, cronSecret: process.env.CRON_SECRET })
    .then(({ ok, befunde }) => {
      if (ok) console.log("[health-watch] Gelesene Betriebsnachweise in Ordnung.");
      else console.error("::error::[health-watch] " + befunde.join(", "));
      process.exitCode = ok ? 0 : 1;
    })
    .catch(() => {
      console.error("::error::[health-watch] Monitor nicht auswertbar.");
      process.exitCode = 1;
    });
}
