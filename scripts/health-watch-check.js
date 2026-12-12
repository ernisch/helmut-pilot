"use strict";

const { VERSION, BEFUNDE } = require("../lib/helmut/betriebsmonitor");
const APP_ORIGIN = "https://helmut-pilot.vercel.app";
const bekannteBefunde = new Set(Object.values(BEFUNDE));

async function leseAntwort(fetch, url, { typ, limit, timeoutMs, bearer }) {
  const res = await fetch(url, {
    method: "GET", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: typ, ...(bearer ? { Authorization: "Bearer " + bearer } : {}) }
  });
  const contentType = res.headers.get("content-type")?.split(";")[0].trim();
  if (!res.ok || contentType !== typ || !res.body) {
    await res.body?.cancel();
    return null;
  }
  const decoder = new TextDecoder();
  let text = "", bytes = 0;
  for await (const chunk of res.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw new Error("antwort-zu-gross");
    text += decoder.decode(chunk, { stream: true });
  }
  text += decoder.decode();
  return typ === "application/json" ? JSON.parse(text) : text;
}

async function pruefeAppShell(fetch, origin) {
  try {
    const html = await leseAntwort(fetch, origin + "/", { typ: "text/html", limit: 128 * 1024, timeoutMs: 8000 });
    return typeof html === "string" && html.includes('id="app"') && /<script\b[^>]+src="\/?client\.js(?:\?[^"]*)?"/.test(html)
      ? [] : ["app-shell-fehlt"];
  } catch {
    return ["app-shell-nicht-erreichbar"];
  }
}

async function pruefeBereitschaft(fetch, origin) {
  try {
    const daten = await leseAntwort(fetch, origin + "/api/release/public",
      { typ: "application/json", limit: 1024, timeoutMs: 8000 });
    if (daten?.ok !== true || typeof daten.ready !== "boolean" || typeof daten.storage !== "boolean")
      return ["app-bereitschaft-unbestimmt"];
    return daten.ready && daten.storage ? [] : ["app-nicht-bereit"];
  } catch {
    return ["app-bereitschaft-nicht-erreichbar"];
  }
}

async function pruefeBetrieb(fetch, origin, { morgen, cronSecret }) {
  if (!cronSecret) return ["monitor-zugang-fehlt"];
  try {
    const modus = morgen ? "morgen" : "betrieb";
    const daten = await leseAntwort(fetch, origin + "/api/cron/betriebsmonitor" + (morgen ? "?morgen=1" : ""),
      { typ: "application/json", limit: 4096, timeoutMs: 25000, bearer: cronSecret });
    if (daten?.version !== VERSION || daten.modus !== modus
        || !Array.isArray(daten.befunde) || !daten.befunde.every(code => bekannteBefunde.has(code))
        || daten.ok !== (daten.befunde.length === 0)
        || (morgen ? !["geprueft", "vor-frist"].includes(daten.morgen) : daten.morgen !== "nicht-geprueft"))
      return ["monitor-antwort-unbestimmt"];
    return daten.morgen === "vor-frist" ? ["monitor-morgen-vor-frist", ...daten.befunde] : daten.befunde;
  } catch {
    return ["monitor-nicht-erreichbar"];
  }
}

async function run({ baseUrl = APP_ORIGIN, cronSecret = "", morgen = false, fetch = globalThis.fetch } = {}) {
  let origin;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" || url.href !== url.origin + "/") throw new Error("ungueltige-herkunft");
    origin = url.origin;
  } catch {
    return { ok: false, befunde: ["monitor-herkunft-ungueltig"] };
  }
  const befunde = (await Promise.all([
    pruefeAppShell(fetch, origin),
    pruefeBereitschaft(fetch, origin),
    pruefeBetrieb(fetch, origin, { morgen, cronSecret })
  ])).flat();
  return { ok: !befunde.length, befunde: [...new Set(befunde)].sort() };
}

module.exports = { run };

if (require.main === module) {
  const [modus, ...rest] = process.argv.slice(2);
  if (!["betrieb", "morgen"].includes(modus) || rest.length) {
    console.error("::error::[health-watch] Ungültiger Prüfmodus.");
    process.exitCode = 1;
  } else {
    run({ baseUrl: process.env.BASE_URL || APP_ORIGIN, cronSecret: process.env.CRON_SECRET,
      morgen: modus === "morgen" })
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
}
