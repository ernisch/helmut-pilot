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
const KLAERUNG = "/api/cron/ausgabe-klaerung?seit=", KLAERUNG_ZIEL = /^\/api\/cron\/ausgabe-klaerung\?seit=\d{13}$/;
// Ein Auslöser endet spätestens nach 305 Sekunden, systemd beendet ihn nach 310. Jünger gilt ein Vorgang immer als laufend.
const LAUF_FRIST_MS = 305000, VERWAIST_NACH_MS = 420000, KLAERUNG_FRIST_MS = 30000;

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
  // Ein Auslöser kann enden, während seine Ausgabe hier weiterarbeitet. Gezählt wird bis zum Ende der letzten Arbeit.
  let laufend = 0;
  return http.createServer((request, response) => {
    const target = request.url || "/";
    if (request.headers.host?.toLowerCase() !== host || !/^\/(?![\/\\])/.test(target)) {
      return stoppe(response, 400, "Ungültige App-Anfrage.");
    }
    const pathname = new URL(target, "http://" + host).pathname;
    // Der öffentliche VHost besitzt keine Cronrouten. Der getrennte private
    // Listener hat exakt zwei Ausgaben und das Nachlesen als GET-Ziele. Danach entscheidet der Originalhandler
    // über Cron-Bearer, Berliner Zeitfenster und den bestehenden Arbeitsvertrag.
    if (briefingBetrieb
      ? request.method !== "GET" || !PRIVATE_ROUTES.has(target) && !KLAERUNG_ZIEL.test(target)
      : pathname.startsWith("/api/cron/")) {
      return stoppe(response, 404, "Nicht gefunden.");
    }
    if (probe && (request.method !== "GET" || !["/", "/client.js", "/styles.css"].includes(pathname))) {
      return stoppe(response, 404, "Nicht gefunden.");
    }
    if (!briefingBetrieb) return handler(request, response);
    if (!PRIVATE_ROUTES.has(target)) return laufend ? stoppe(response, 409, "Eine Ausgabe läuft noch.") : handler(request, response);
    laufend++;
    const fertig = () => { laufend--; };
    Promise.resolve(handler(request, response)).then(fertig, fertig);
  }).listen(port, LOOPBACK);
}

function ausgabeAntwort(httpStatus, body) {
  if (httpStatus === 503 && body.grund === "release-wartung") return { wartung: true };
  const zeitfensterSkip = body.ok === true && body.uebersprungen === true;
  const belegt = body.lauftelemetrie?.gespeichert === true;
  return { httpStatus, anfrageBestaetigt: httpStatus === 200, ausgabefensterUebersprungen: zeitfensterSkip,
    ausgabeAbgeschlossen: belegt && body.ausgabeAbgeschlossen === true,
    ...(!zeitfensterSkip && (!belegt || body.ok === false || body.vollstaendig !== true) ? { teilOderFehler: true } : {}) };
}

function ausgangBestaetigt(result) {
  return result.anfrageBestaetigt === true
    && (result.ausgabefensterUebersprungen === true || result.ausgabeAbgeschlossen === true);
}

function briefingLauf(art, fristMs = LAUF_FRIST_MS, env = process.env) {
  if (!Object.hasOwn(BRIEFING, art)) throw Error("Genau ein autorisierter Lage- oder Morgenlauf ist erforderlich.");
  return frage(BRIEFING[art], fristMs, env).then(({ status, body }) => ausgabeAntwort(status, body));
}

function frage(ziel, fristMs, env) {
  if (!env.CRON_SECRET) throw Error("Genau ein autorisierter Lage- oder Morgenlauf ist erforderlich.");
  const port = listenPort(env);
  return new Promise((resolve, reject) => {
    const unklar = () => reject(Error("Ausgang des Ausgabelaufs unklar. Gespeicherte Betriebsquittung vor Wiederholung prüfen."));
    const request = http.get({ hostname: LOOPBACK, port, path: ziel,
      headers: { Authorization: "Bearer " + env.CRON_SECRET }, signal: AbortSignal.timeout(fristMs) }, response => {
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
          resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch { unklar(); }
      });
    });
    request.on("error", unklar);
  });
}

async function klaereVorgang(seitMs, env = process.env) {
  const { status, body } = await frage(KLAERUNG + Math.floor(seitMs), KLAERUNG_FRIST_MS, env);
  return status === 200 && body.geklaert === true ? body.stand : null;
}

async function briefingLaufGesperrt(art, stateDirectory, ausfuehren = briefingLauf, klaere = klaereVorgang) {
  try {
    return await wartung.arbeiten("briefing-trigger", () => briefingAusgeben(art, stateDirectory, ausfuehren, klaere));
  } catch (error) {
    if (error instanceof wartung.Gesperrt) return { wartung: true };
    throw error;
  }
}

// „ausgabe-offen“ gehört dem jüngsten Vorgang. Der erste ist das Verzeichnis selbst, jede Übernahme legt darin die nächste Nummer an.
// Eine Nummer lässt sich nur einmal anlegen, deshalb übernimmt von zwei Auslösern genau einer.
function juengsterVorgang(offen) {
  const nummer = Math.max(0, ...fs.readdirSync(offen).map(Number).filter(Number.isInteger));
  return { nummer, kennung: kennung(offen), seitMs: fs.statSync(nummer ? path.join(offen, String(nummer)) : offen).mtimeMs };
}

const kennung = offen => { const s = fs.statSync(offen); return `${s.ino}-${s.birthtimeMs}`; };

// Jeder Lauf schließt nur seinen eigenen Vorgang. Hat inzwischen ein anderer übernommen, bleibt dessen Sperre stehen.
function schliesse(offen, eigen) {
  try {
    const juengster = juengsterVorgang(offen);
    if (juengster.nummer !== eigen.nummer || juengster.kennung !== eigen.kennung) return;
    // Älteste Nummer zuerst: Nach einem Absturz mittendrin gilt der Rest weiter als junger Vorgang.
    for (const nummer of fs.readdirSync(offen).map(Number).filter(n => n <= eigen.nummer).sort((a, b) => a - b)) fs.unlinkSync(path.join(offen, String(nummer)));
    fs.rmdirSync(offen);
  } catch (error) { if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error; }
}

async function uebernimm(offen, klaere) {
  const gesperrt = grund => Error(`Ein Ausgabelauf ist aktiv oder sein Ausgang unklar (${grund}). Betriebsquittung vor Freigabe prüfen.`);
  let vorgang, stand, eigen;
  try { vorgang = juengsterVorgang(offen); }
  catch (error) { if (error.code === "ENOENT") throw gesperrt("gerade beendet"); throw error; }
  if (!(Date.now() - vorgang.seitMs >= VERWAIST_NACH_MS)) throw gesperrt("läuft");
  try { stand = await klaere(vorgang.seitMs); } catch { /* Ohne Antwort bleibt gesperrt. */ }
  if (!stand) throw gesperrt("Stand nicht lesbar");
  try {
    eigen = path.join(offen, String(vorgang.nummer + 1));
    fs.closeSync(fs.openSync(eigen, "wx", 0o600));
    // Wurde das Verzeichnis während des Nachlesens entfernt und neu angelegt, gehört es einem anderen Lauf.
    if (kennung(offen) !== vorgang.kennung) { fs.unlinkSync(eigen); throw gesperrt("anderer Lauf war schneller"); }
  } catch (error) {
    if (["EEXIST", "ENOENT"].includes(error.code)) throw gesperrt("anderer Lauf war schneller");
    throw error;
  }
  console.log(JSON.stringify({ ereignis: "ausgabe-nachgelesen", stand, seit: new Date(vorgang.seitMs).toISOString() }));
  return { nummer: vorgang.nummer + 1, kennung: vorgang.kennung };
}

function syncVerzeichnis(pfad) {
  const verzeichnis = fs.openSync(pfad, "r");
  try { fs.fsyncSync(verzeichnis); }
  finally { fs.closeSync(verzeichnis); }
}

async function briefingAusgeben(art, stateDirectory, ausfuehren, klaere) {
  if (!stateDirectory) throw Error("Geschütztes systemd-Zustandsverzeichnis fehlt.");
  const offen = path.join(stateDirectory, "ausgabe-offen"), beginn = performance.now();
  let eigen;
  try { fs.mkdirSync(offen, { mode: 0o700 }); eigen = { nummer: 0, kennung: kennung(offen) }; }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    eigen = await uebernimm(offen, klaere);
    syncVerzeichnis(offen);
  }
  syncVerzeichnis(stateDirectory);

  // Nachlesen und Ausgabe teilen sich die Frist, damit systemd den Auslöser nicht vorher beendet.
  const result = await ausfuehren(art, LAUF_FRIST_MS - Math.ceil(performance.now() - beginn));
  // Nur diese 503 stammt von der Zulassung vor dem Handler. Ein verlorener
  // HTTP-Ausgang bleibt gesperrt. Der nächste reguläre Lauf liest ihn nach.
  if (ausgangBestaetigt(result) || result.wartung === true) schliesse(offen, eigen);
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
