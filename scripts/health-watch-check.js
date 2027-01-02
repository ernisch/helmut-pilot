"use strict";

const wartung = require("../lib/helmut/release-wartung");
const { VERSION, BEFUNDE } = require("../lib/helmut/betriebsmonitor");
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

async function run({ baseUrl, cronSecret = "", morgen = false, nurOeffentlich = false, fetch = globalThis.fetch } = {}) {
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
    ...(nurOeffentlich ? [] : [pruefeBetrieb(fetch, origin, { morgen, cronSecret })])
  ])).flat();
  return { ok: !befunde.length, befunde: [...new Set(befunde)].sort() };
}

// PostgREST uses POST for these existing read-only aggregate RPCs.
const LESENDE_RPC = new Set(["helmut_job_metrics", "helmut_jobs_blockiert", "helmut_verstehen_kennzahlen"]);
function supabaseNurLesen(baseUrl, transport) {
  const basis = new URL(baseUrl);
  if (basis.href !== basis.origin + "/" || basis.protocol !== "https:")
    throw Error("monitor-speicherherkunft-ungueltig");
  return async (ziel, opts = {}) => {
    const url = new URL(ziel), method = opts.method || "GET";
    const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (url.origin !== basis.origin || url.username || url.password
      || !(rpc ? method === "POST" && LESENDE_RPC.has(rpc[1])
        : ["GET", "HEAD"].includes(method) && /^\/rest\/v1\/\w+$/.test(url.pathname)))
      throw Error("monitor-speicherzugriff-gesperrt");
    return transport(url, { ...opts, redirect: "error" });
  };
}

async function privat(morgen) {
  // Eigener Systemd-Prozess ohne HTTP-Listener. Selbst ein fehlerhafter
  // Monitor kann über fetch weder Quellen holen noch Daten ändern.
  // Nur die Alarmzustellung erhält den ursprünglichen Transport.
  const transport = globalThis.fetch;
  globalThis.fetch = supabaseNurLesen(process.env.SUPABASE_URL, transport);
  const { warn, error } = console;
  // Untergeordnete Datenbankleser können Rohfehler protokollieren.
  // Nur die festen Befundcodes verlassen diesen kurzen Prozess.
  console.warn = console.error = () => {};
  const alarm = require("../lib/helmut/betriebsalarm");
  let ergebnis, zustellung;
  try {
    // Vor dem Abbruch durch systemd bleibt Zeit, die ausgefallene Prüfung selbst zu melden.
    const zeitgrenze = new Promise((_, abbruch) => setTimeout(() => abbruch(Error("zeitgrenze")), 45000).unref());
    ergebnis = await Promise.race([require("../lib/helmut/betriebsmonitor").lese({ morgen }), zeitgrenze])
      .catch(() => ({ ok: false, befunde: [alarm.NICHT_AUSWERTBAR] }));
    if (ergebnis.morgen === "vor-frist") return { ok: false, befunde: ["monitor-morgen-vor-frist"] };
    zustellung = await alarm.lauf({ modus: morgen ? "morgen" : "betrieb", befunde: ergebnis.befunde, fetch: transport })
      .catch(() => ({ zugestellt: false, grund: "alarmstand-nicht-gespeichert" }));
  } finally { Object.assign(console, { warn, error }); }
  return { ...ergebnis, zustellung };
}

module.exports = { run, supabaseNurLesen };

if (require.main === module) {
  const [modus, ...rest] = process.argv.slice(2);
  if (!["oeffentlich", "betrieb", "morgen"].includes(modus) || rest.length) {
    console.error("[health-watch] Ungültiger Prüfmodus.");
    process.exitCode = 1;
  } else {
    const ausfuehrung = wartung.arbeiten("betriebsmonitor", () => modus === "oeffentlich"
      ? run({ baseUrl: process.env.BASE_URL, nurOeffentlich: true })
      : privat(modus === "morgen"));
    ausfuehrung.catch(async error => {
      // Ein Release dauert Minuten. Ist das Tor länger zu, blieb es nach einem Abbruch geschlossen: Dann ruht alles,
      // auch diese Prüfung. Genau das wird einmal gemeldet, ohne Lesung und ohne Arbeit an den Daten.
      if (!(error instanceof wartung.Gesperrt) || modus !== "betrieb" || !wartung.torSeitLangemZu(Date.now())) throw error;
      const alarm = require("../lib/helmut/betriebsalarm");
      const befunde = [alarm.NICHT_AUSWERTBAR];
      return { ok: false, befunde, zustellung: await alarm.lauf({ modus, befunde, fetch: globalThis.fetch })
        .catch(() => ({ zugestellt: false, grund: "alarmstand-nicht-gespeichert" })) };
    }).then(({ ok, befunde, zustellung }) => {
      if (ok) console.log("[health-watch] " + modus + " in Ordnung.");
      else console.error("[health-watch] " + modus + " · " + befunde.join(", "));
      if (zustellung?.zugestellt)
        console.log("[health-watch] " + modus + " · " + zustellung.art + " zugestellt.");
      if (zustellung?.neu?.length) console.error("[health-watch] " + modus + " · neu: " + zustellung.neu.join(", "));
      if (zustellung?.standUngueltig) console.error("[health-watch] " + modus + " · alarmstand-ungueltig");
      if (zustellung?.grund) console.error("[health-watch] " + modus + " · " + zustellung.grund);
      // Nach der Zeitgrenze laufen alte Lesungen weiter. Ihre Rohfehler dürfen nicht mehr ins Journal.
      process.exit(ok && !zustellung?.grund ? 0 : 1);
    }).catch(error => {
      if (error instanceof wartung.Gesperrt) {
        console.log("[health-watch] Release-Wartung · Prüfung vertagt.");
        return;
      }
      console.error("[health-watch] " + modus + " nicht auswertbar.");
      process.exit(1);
    });
  }
}
