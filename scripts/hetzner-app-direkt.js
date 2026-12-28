"use strict";

// Eigenständiger Node-Prozess neben dem bestehenden Worker. Der HTTP-Handler
// bleibt der gemeinsame Produkteinstieg.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const wartung = require("../lib/helmut/release-wartung");

const LOOPBACK = "127.0.0.1";
const BRIEFING = Object.freeze({
  lage: "/api/cron/lage-briefing?betrieb=24h",
  morgen: "/api/cron/morning-briefing?betrieb=24h"
});
const PRIVATE_ROUTES = new Set(Object.values(BRIEFING));

function listenPort(env) {
  const port = Number(env.PORT);
  if (!/^\d{1,5}$/.test(env.PORT || "") || !Number.isInteger(port) || port < 1024 || port > 65535) {
    throw Error("Ein eigener privater Port zwischen 1024 und 65535 ist erforderlich.");
  }
  return port;
}

function konfiguration(env, briefingBetrieb = false) {
  if (env.OPENAI_API_KEY) throw Error("Der direkte OpenAI-Zugang ist für den Direktbetrieb nicht freigegeben.");
  if (env.NODE_ENV !== "production" || env.HELMUT_AUTH_MODE !== "accounts"
      || env.HELMUT_CRAWL_EXECUTOR !== "hetzner"
      || Boolean(env.CRON_SECRET) !== briefingBetrieb
      || env.HELMUT_OP03_LOCAL === "1" || env.VERCEL || env.VERCEL_ENV || env.VERCEL_URL) {
    throw Error("Direktbetrieb verlangt production, accounts, Hetzner-Quellenbetrieb und ein Cron-Secret ausschließlich in der privaten Ausgabeeinheit.");
  }
  const port = listenPort(env);
  if (briefingBetrieb) {
    // Die Lage-Warteschlange liefert keinen vollständigen Abschlussbeleg für die Ausgabesperre.
    const { narrativUeberWarteschlange } = require("../lib/helmut/scalable-pipeline");
    if (narrativUeberWarteschlange(env)) {
      throw Error("Der private Briefing-Dienst verlangt den Lage-Direktpfad ohne Narrativ-Warteschlange.");
    }
    return { host: `${LOOPBACK}:${port}`, port };
  }
  let origin;
  try { origin = new URL(env.HELMUT_PUBLIC_URL); }
  catch { throw Error("Eine feste HTTPS-App-Herkunft ist erforderlich."); }
  if (origin.protocol !== "https:" || origin.username || origin.password
      || origin.href !== origin.origin + "/" || origin.hostname !== env.HELMUT_CANONICAL_HOST
      || origin.hostname === "vercel.app" || origin.hostname.endsWith(".vercel.app")) {
    throw Error("App-URL und kanonischer Host stimmen nicht eindeutig überein.");
  }
  return { host: origin.host, port };
}

function stoppe(response, status, message) {
  response.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" });
  response.end(message);
}

function starte(handler, env = process.env, briefingBetrieb = false, probe = false) {
  const { host, port } = konfiguration(env, briefingBetrieb);
  return http.createServer((request, response) => {
    const target = request.url || "/";
    if (request.headers.host?.toLowerCase() !== host || !/^\/(?![\/\\])/.test(target)) {
      return stoppe(response, 400, "Ungültige App-Anfrage.");
    }
    const pathname = new URL(target, "http://" + host).pathname;
    // Der öffentliche VHost besitzt keine Cronrouten. Der getrennte private
    // Listener hat exakt zwei GET-Ziele. Danach entscheidet der Originalhandler
    // über Cron-Bearer, Berliner Zeitfenster und den bestehenden Arbeitsvertrag.
    if (briefingBetrieb
      ? request.method !== "GET" || !PRIVATE_ROUTES.has(target)
      : pathname.startsWith("/api/cron/")) {
      return stoppe(response, 404, "Nicht gefunden.");
    }
    if (probe && (request.method !== "GET" || !["/", "/client.js", "/styles.css"].includes(pathname))) {
      return stoppe(response, 404, "Nicht gefunden.");
    }
    handler(request, response);
  }).listen(port, LOOPBACK);
}

function ausgabeAntwort(httpStatus, body) {
  if (httpStatus === 503 && body.grund === "release-wartung") return { wartung: true };
  const zeitfensterSkip = body.ok === true && body.uebersprungen === true;
  const belegt = body.lauftelemetrie?.gespeichert === true;
  return { httpStatus, anfrageBestaetigt: httpStatus === 200, ausgabefensterUebersprungen: zeitfensterSkip,
    ausgabeAbgeschlossen: belegt && body.ausgabeAbgeschlossen === true,
    ...(httpStatus === 503 && body.ok === false && body.arbeitsstart === false
      && body.grund === "betriebsarbeit-nicht-begonnen" ? { startSicherAbgewiesen: true } : {}),
    ...(!zeitfensterSkip && (!belegt || body.ok === false || body.vollstaendig !== true) ? { teilOderFehler: true } : {}) };
}

function ausgangBestaetigt(result) {
  return result.anfrageBestaetigt === true
    && (result.ausgabefensterUebersprungen === true || result.ausgabeAbgeschlossen === true);
}

function briefingLauf(art, env = process.env) {
  if (!Object.hasOwn(BRIEFING, art) || !env.CRON_SECRET) throw Error("Genau ein autorisierter Lage- oder Morgenlauf ist erforderlich.");
  const port = listenPort(env);
  return new Promise((resolve, reject) => {
    const unklar = () => reject(Error("Ausgang des Ausgabelaufs unklar. Gespeicherte Betriebsquittung vor Wiederholung prüfen."));
    const request = http.get({ hostname: LOOPBACK, port, path: BRIEFING[art],
      headers: { Authorization: "Bearer " + env.CRON_SECRET }, signal: AbortSignal.timeout(305000) }, response => {
      const chunks = [];
      let size = 0;
      response.on("error", unklar);
      response.on("data", chunk => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) {
          unklar();
          response.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        try {
          resolve(ausgabeAntwort(response.statusCode, JSON.parse(Buffer.concat(chunks).toString("utf8"))));
        } catch { unklar(); }
      });
    });
    request.on("error", unklar);
  });
}

async function briefingLaufGesperrt(art, stateDirectory, ausfuehren = briefingLauf) {
  try {
    return await wartung.arbeiten("briefing-trigger", () => briefingAusgeben(art, stateDirectory, ausfuehren));
  } catch (error) {
    if (error instanceof wartung.Gesperrt) return { wartung: true };
    throw error;
  }
}

async function briefingAusgeben(art, stateDirectory, ausfuehren) {
  if (!stateDirectory) throw Error("Geschütztes systemd-Zustandsverzeichnis fehlt.");
  const offen = path.join(stateDirectory, "ausgabe-offen");
  try { fs.mkdirSync(offen, { mode: 0o700 }); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw Error("Ein Ausgabelauf ist aktiv oder sein Ausgang unklar. Betriebsquittung vor Freigabe prüfen.");
  }
  const verzeichnis = fs.openSync(stateDirectory, "r");
  try { fs.fsyncSync(verzeichnis); }
  finally { fs.closeSync(verzeichnis); }

  const result = await ausfuehren(art);
  // Nur diese 503 stammen von der Zulassung vor dem Handler (Wartung oder
  // fehlende Betriebsarbeitsreserve). Ein verlorener HTTP-Ausgang bleibt wie
  // bisher gesperrt und muss fachlich geklärt werden.
  if (ausgangBestaetigt(result) || result.wartung === true
      || result.startSicherAbgewiesen === true) fs.rmdirSync(offen);
  return result;
}

module.exports = { konfiguration, starte, briefingLauf, briefingLaufGesperrt, ausgabeAntwort };

if (require.main === module) {
  async function main() {
    const args = process.argv.slice(2);
    if (args[0] === "--briefing-lauf" && args.length === 2) {
      const result = await briefingLaufGesperrt(args[1], process.env.STATE_DIRECTORY);
      console.log(JSON.stringify(result));
      // Fachliche Teilversorgung bleibt in der Quittung sichtbar. Für systemd
      // zählt, ob die Ausgabeeinheit ihren Lauf nachweislich beendet hat.
      if (!ausgangBestaetigt(result) && result.wartung !== true) process.exitCode = 1;
      return;
    }
    const briefingBetrieb = args.length === 1 && args[0] === "--briefing-betrieb";
    const probe = args.length === 1 && args[0] === "--release-probe";
    if (args.length && !briefingBetrieb && !probe) throw Error("Unbekannter App-Startmodus.");
    // Der gemeinsame Handler lädt sonst lokale Entwicklerdateien. Ein eigener
    // Dienst übernimmt Werte ausschließlich aus seiner Betreiber-Umgebung.
    const root = path.resolve(__dirname, "..");
    if ([".env.local", ".env", "env.local", "env.local.html"].some(file => fs.existsSync(path.join(root, file)))) {
      throw Error("Der App-Checkout enthält eine lokale Umgebungsdatei.");
    }
    konfiguration(process.env, briefingBetrieb);
    if (!wartung.pruefe()) throw Error("Wartungsprotokoll des Hosts fehlt");
    const server = starte(require("../server"), process.env, briefingBetrieb, probe);
    server.once("listening", () => console.log("HELMUT-Dienst lauscht ausschließlich auf IPv4-Loopback."));
    server.on("error", (error) => { console.error("HELMUT-Dienst konnte nicht starten:", error.code || "server-error"); process.exitCode = 1; });
    for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
  }
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
